/**
 * (5) Anti-Spam Ticket, Room Inquiry & Confirm Booking Gateway (functions/api/submit-ticket.js)
 * - Protects Firebase Spark 20k writes/day quota (closes SEC-2)
 * - Rate limit: max 5 requests / 10 minutes per IP in TT_SEC_KV
 * - Strict payload size <= 8 KB + field schema validation
 * - v6.8.12 (#7): Strictly splits 2 independent CTV lanes:
 *     * intent='ROOM_INQUIRY' ('Hỏi phòng Sales'): writes portal_orders (status='Chờ kiểm phòng'),
 *       sends web bell notification (ops_notifications), NEVER generates TIMESBK.
 *     * intent='CONFIRM_BOOKING' ('Chốt đơn & gửi Sales'): writes portal_orders (status='Mới nhận', quoteCode='BG...'),
 *       writes deterministic Sales Bell notification across ALL 3 channels (web | email | zalo).
 * - v6.8.29 (#9): Unified 8-entry-point Booking Request API:
 *     * Accepts entryPoint (8 entries), channel (web|email|zalo), clientRequestId/idempotencyKey,
 *       manualEditDiverged, structuredSnapshot, quoteCode, totalVnd (null/<=0 => 'Nhờ Sales xác nhận').
 *     * Enforces 1 single Request ID idempotency across web/email/zalo (merges channelsUsed[], zero dup docs/notifs).
 *     * ALWAYS writes deterministic Sales Bell notification `notif_${requestId}_${salesKey}_ctv_booking_request`
 *       for web, email AND zalo (zero duplicate notifications, internalOnly=true so never leaks to CTV).
 *     * Channel 'email' dispatches work email without faking success; channel 'zalo' records
 *       zaloDeliveryStatus='opened_client_handoff' (never 'sent_verified').
 *     * Strips all NET/NCC cost fields & normalizes Unicode NFC.
 */
import {
  isAllowedOrigin,
  getClientIp,
  sha256HexEdge,
  b64uEncodeBytes,
  checkRateLimit,
  recordRateLimitHit,
  verifyTurnstile,
  getGoogleSaAccessToken,
  toFirestoreValue,
  normalizeVnPhone,
  normalizeStaffCodeInput,
  resolveStaffCodeAssignments,
  jsonResponse
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  BOOKING_REQUEST_ENTRY_POINTS,
  BOOKING_REQUEST_CHANNELS,
  CTV_REQUEST_CATEGORIES,
  buildBookingRequestIdempotencyId,
  buildCtvRequestStandardText,
  buildDeterministicNotificationId,
  resolveCtvRequestShortPrefix,
  formatCtvRequestShortCode,
  resolveCtvRequestAssignee,
  normalizeCanonicalStaffId,
  normalizeUnicodeNfc,
  cleanOpsDocId,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  SUPER_ADMIN_EMAIL,
  fsDocName,
  fsDrainCollection,
  fsGetDoc,
  fsListCollection,
  fsPatchDoc,
  loadOpsSystemConfig,
  runFirestoreTransaction,
  writeDeterministicNotificationInTx
} from '../_lib/opsFirestore.js';
import {
  verifyStrictFirebaseBearer,
  resolveSupportSlaAndOwner
} from '../_lib/opsPolicyGuards.js';
import {
  normalizeSupportRequestEnv,
  isSupportRequestInEnv,
  projectCtvSafeRequestRecord
} from '../_lib/ctvRequestSanitizer.js';
import {
  encryptSecretPayload,
  decryptSecretPayloadWithMeta
} from '../_lib/opsGmailAdapter.js';
import {
  dispatchCtvRequest3ChannelNotification,
  hashTrackToken,
  buildPublicTrackUrl
} from '../_lib/opsCtvNotificationBridge.js';
import {
  pickPreferredCompanySalesEmail,
  lookupCompanyEmailFromIdentityMapping
} from '../_lib/fcmEdgePush.js';
import {
  handleCtvConfirmRequest,
  handleCtvReplyRequest,
  handleGetPublicTrackRequest
} from '../_lib/ctvRequestsCore.js';
import {
  evaluateLandtourDateAndTetPricing,
  isLandtourDiscontinued,
  LANDTOUR_DISCONTINUED_IDS,
  LANDTOUR_DISCONTINUED_MESSAGE,
  LANDTOUR_TET_2027_BLACKOUT_MESSAGE
} from '../../src/utils/LandtourPricingSchema.js';

export function validateLandtourBookingServerGuard({
  body = {},
  entryPoint = '',
  cartLines = [],
  landtoursIndex = null
} = {}) {
  const isLtEntry = String(entryPoint || body?.entryPoint || '').trim().toLowerCase() === 'landtour';
  const ltLines = Array.isArray(cartLines)
    ? cartLines.filter((l) => String(l?.serviceType || '').trim().toLowerCase() === 'landtour')
    : [];
  if (!isLtEntry && !ltLines.length) {
    return { ok: true, isLandtour: false };
  }

  const indexById = new Map();
  if (Array.isArray(landtoursIndex)) {
    for (const item of landtoursIndex) {
      if (!item || typeof item !== 'object') continue;
      const k = String(item.id || item.tourId || '').trim().toLowerCase();
      if (k) indexById.set(k, item);
    }
  }

  // 1) Discontinued tour hard block (400 LANDTOUR_DISCONTINUED)
  const candidateIds = new Set();
  const pushId = (raw) => {
    const k = String(raw || '').trim().toLowerCase();
    if (k) candidateIds.add(k);
  };
  if (isLtEntry) {
    pushId(body?.tourId);
    pushId(body?.productId);
    pushId(body?.id);
    pushId(body?.hotelId);
    pushId(body?.hotelPublicId);
    pushId(body?.structuredSnapshot?.tourId);
    pushId(body?.structuredSnapshot?.productId);
  }
  for (const ln of ltLines) {
    pushId(ln?.productId);
    pushId(ln?.tourId);
  }

  if (
    body?.discontinued === true
    || body?.active === false
    || String(body?.status || '').trim().toUpperCase() === 'INACTIVE'
    || ltLines.some((ln) => isLandtourDiscontinued(ln))
  ) {
    return {
      ok: false,
      status: 400,
      error: 'LANDTOUR_DISCONTINUED',
      message: LANDTOUR_DISCONTINUED_MESSAGE,
      tourId: [...candidateIds][0] || ''
    };
  }

  let matchedTour = null;
  for (const cid of candidateIds) {
    const found = indexById.get(cid);
    if (found) {
      if (isLandtourDiscontinued(found)) {
        return {
          ok: false,
          status: 400,
          error: 'LANDTOUR_DISCONTINUED',
          message: LANDTOUR_DISCONTINUED_MESSAGE,
          tourId: cid
        };
      }
      if (!matchedTour) matchedTour = found;
    } else if (LANDTOUR_DISCONTINUED_IDS.includes(cid)) {
      return {
        ok: false,
        status: 400,
        error: 'LANDTOUR_DISCONTINUED',
        message: LANDTOUR_DISCONTINUED_MESSAGE,
        tourId: cid
      };
    }
  }

  // 2) Tet 2027 blackout dates hard block (400 TET_BLACKOUT_DATE)
  const dateProbes = [];
  if (isLtEntry) {
    dateProbes.push(
      body?.useDate,
      body?.departureDate,
      body?.checkIn,
      body?.fromDate,
      body?.stayDates,
      body?.structuredSnapshot?.useDate,
      body?.structuredSnapshot?.stayDates
    );
  }
  for (const ln of ltLines) {
    dateProbes.push(ln?.useDate, ln?.checkIn);
  }

  let tetSurchargeEval = null;
  for (const probe of dateProbes) {
    if (!probe) continue;
    const ev = evaluateLandtourDateAndTetPricing({
      tour: matchedTour,
      useDate: String(probe),
      adultCount: body?.adults !== undefined ? Number(body.adults) : null,
      childCount: body?.children !== undefined ? Number(body.children) : null,
      paidPaxCount: body?.tetChargeablePax !== undefined ? Number(body.tetChargeablePax) : null,
      baseTotalVnd: Number(body?.totalVnd) > 0 ? Number(body.totalVnd) : null,
      tetSurchargeAlreadyApplied: Boolean(body?.tetSurchargeApplied === true)
    });
    if (ev.blocked) {
      return {
        ok: false,
        status: 400,
        error: ev.errorCode || 'TET_BLACKOUT_DATE',
        message: ev.message || LANDTOUR_TET_2027_BLACKOUT_MESSAGE,
        blockedDate: ev.isoDate || ''
      };
    }
    if (ev.isTetSurcharge && !tetSurchargeEval) {
      tetSurchargeEval = ev;
    }
  }

  return {
    ok: true,
    isLandtour: true,
    matchedTourId: matchedTour?.id || [...candidateIds][0] || '',
    tetSurcharge: tetSurchargeEval
  };
}

const MAX_TICKET_BYTES = 8192;
const MAX_CART_TICKET_BYTES = 24576;
const TRACK_REPLAY_TTL_MS = 300_000;
const TRACK_REPLAY_TTL_SEC = 300;
const TRACK_REPLAY_RAM_MAX = 200;
const TRACK_REPLAY_RAM_MAP = new Map();
const DISPATCH_3CH_WAIT_TIMEOUT_MS = 6000;

export function clearTrackReplayCacheForTest() {
  TRACK_REPLAY_RAM_MAP.clear();
}

function generateRawPublicTrackToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return b64uEncodeBytes(bytes);
}

async function buildTrackReplayKvKey(orderId, clientRequestId) {
  const h = await sha256HexEdge(`${String(orderId || '').trim()}:${String(clientRequestId || '').trim()}`);
  return `track_replay:${h.slice(0, 32)}`;
}

function pruneTrackReplayRam(nowMs) {
  for (const [k, v] of TRACK_REPLAY_RAM_MAP.entries()) {
    if (!v || nowMs > v.expiresAtMs) TRACK_REPLAY_RAM_MAP.delete(k);
  }
  while (TRACK_REPLAY_RAM_MAP.size > TRACK_REPLAY_RAM_MAX) {
    const firstKey = TRACK_REPLAY_RAM_MAP.keys().next().value;
    if (firstKey === undefined) break;
    TRACK_REPLAY_RAM_MAP.delete(firstKey);
  }
}

async function storeTrackReplayToken(env, { orderId, clientRequestId, rawToken, requestCode, nowMs = Date.now() }) {
  const cleanCid = String(clientRequestId || '').trim();
  if (!rawToken || cleanCid.length < 16) return;
  const kvKey = await buildTrackReplayKvKey(orderId, cleanCid);
  const payload = {
    trackToken: rawToken,
    requestCode: String(requestCode || ''),
    createdAtMs: nowMs
  };
  pruneTrackReplayRam(nowMs);
  TRACK_REPLAY_RAM_MAP.set(kvKey, { ...payload, expiresAtMs: nowMs + TRACK_REPLAY_TTL_MS });
  if (env?.TT_SEC_KV && typeof env.TT_SEC_KV.put === 'function' && String(env?.OPS_OAUTH_MASTER_KEY || '').trim()) {
    try {
      const encrypted = await encryptSecretPayload(payload, env);
      await env.TT_SEC_KV.put(kvKey, encrypted, { expirationTtl: TRACK_REPLAY_TTL_SEC });
    } catch (_) {
      // Fail-closed: RAM fallback already populated in this isolate
    }
  }
}

async function loadTrackReplayToken(env, { orderId, clientRequestId, expectedHash, createdAtIso = '', nowMs = Date.now() }) {
  const cleanCid = String(clientRequestId || '').trim();
  if (cleanCid.length < 16 || !expectedHash) {
    return { hit: false, reason: 'REPLAY_INELIGIBLE' };
  }
  const createdAtParsed = Date.parse(String(createdAtIso || ''));
  if (Number.isFinite(createdAtParsed) && (nowMs - createdAtParsed) > TRACK_REPLAY_TTL_MS) {
    return { hit: false, reason: 'REPLAY_EXPIRED' };
  }
  const kvKey = await buildTrackReplayKvKey(orderId, cleanCid);
  let recovered = null;

  if (env?.TT_SEC_KV && typeof env.TT_SEC_KV.get === 'function' && String(env?.OPS_OAUTH_MASTER_KEY || '').trim()) {
    try {
      const rawEnc = await env.TT_SEC_KV.get(kvKey);
      if (rawEnc) {
        const dec = await decryptSecretPayloadWithMeta(rawEnc, env);
        if (dec?.payload && typeof dec.payload === 'object') {
          recovered = dec.payload;
        }
      }
    } catch (_) {
      recovered = null;
    }
  }

  if (!recovered) {
    pruneTrackReplayRam(nowMs);
    const ramHit = TRACK_REPLAY_RAM_MAP.get(kvKey);
    if (ramHit && nowMs <= ramHit.expiresAtMs) {
      recovered = ramHit;
    }
  }

  if (!recovered || !recovered.trackToken) {
    return { hit: false, reason: 'REPLAY_NOT_FOUND' };
  }
  const recCreated = Number(recovered.createdAtMs || 0);
  if (Number.isFinite(recCreated) && recCreated > 0 && (nowMs - recCreated) > TRACK_REPLAY_TTL_MS) {
    return { hit: false, reason: 'REPLAY_EXPIRED' };
  }
  const computedHash = await hashTrackToken(recovered.trackToken);
  if (!computedHash || computedHash !== String(expectedHash).trim().toLowerCase()) {
    return { hit: false, reason: 'REPLAY_HASH_MISMATCH' };
  }
  return {
    hit: true,
    trackToken: String(recovered.trackToken),
    requestCode: String(recovered.requestCode || '')
  };
}

function resolveRequestSourceType(body = {}, { hasAuthenticatedCtv = false } = {}) {
  const rawSrc = String(body?.sourceType || body?.customerSourceType || '').trim().toUpperCase();
  if (rawSrc === 'RETAIL' || rawSrc === 'GUEST' || rawSrc === 'KHACH_LE' || rawSrc === 'QUOTE_SHARE') {
    return { sourceType: 'RETAIL', sourceLabel: 'Khách lẻ' };
  }
  if (rawSrc === 'CTV') {
    return { sourceType: 'CTV', sourceLabel: 'CTV' };
  }
  if (hasAuthenticatedCtv) {
    return { sourceType: 'CTV', sourceLabel: 'CTV' };
  }
  return { sourceType: 'RETAIL', sourceLabel: 'Khách lẻ' };
}

async function runBounded3ChannelDispatch(dispatchPromise, waitUntil = null, timeoutMs = DISPATCH_3CH_WAIT_TIMEOUT_MS) {
  if (typeof waitUntil === 'function') {
    try { waitUntil(dispatchPromise); } catch (_) {}
  }
  let timer = null;
  const timeoutRes = new Promise((resolve) => {
    timer = setTimeout(() => {
      resolve({
        ok: true,
        timedOut: true,
        deliveryLog: {
          email: { channel: 'email', status: 'dispatched_async', sent: false },
          bell: { channel: 'bell', status: 'written', written: true },
          webPush: { channel: 'webPush', status: 'dispatched_async', sentCount: 0 },
          stamp: { channel: 'stamp', status: 'dispatched_async', rev: 0 }
        }
      });
    }, timeoutMs);
  });
  try {
    return await Promise.race([dispatchPromise, timeoutRes]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function sanitizeCartLinesArray(rawLines) {
  if (!Array.isArray(rawLines)) return [];
  const out = [];
  for (const raw of rawLines.slice(0, 40)) {
    if (!raw || typeof raw !== 'object') continue;
    const cleanObj = sanitizeSnapshotNoNet(raw);
    const totalRaw = Number(cleanObj?.totalVnd);
    const hasPrice = cleanObj?.priceConfirmed !== false && Number.isFinite(totalRaw) && totalRaw > 0;
    out.push({
      cartLineId: cleanOpsDocId(cleanObj?.cartLineId || '', 64),
      serviceType: sanitizeOpsText(cleanObj?.serviceType || 'other', 32).toLowerCase(),
      serviceLabel: sanitizeNfcNoNetText(cleanObj?.serviceLabel || 'Dịch vụ', 80),
      productId: cleanOpsDocId(cleanObj?.productId || '', 96),
      productName: sanitizeNfcNoNetText(cleanObj?.productName || 'Dịch vụ', 200),
      roomOrVariant: sanitizeNfcNoNetText(cleanObj?.roomOrVariant || '', 200),
      useDate: sanitizeNfcNoNetText(cleanObj?.useDate || cleanObj?.checkIn || '', 24),
      checkIn: sanitizeNfcNoNetText(cleanObj?.checkIn || '', 24),
      checkOut: sanitizeNfcNoNetText(cleanObj?.checkOut || '', 24),
      ...(cleanObj?.discontinued === true ? { discontinued: true } : {}),
      ...(cleanObj?.active === false ? { active: false } : {}),
      ...(cleanObj?.status ? { status: sanitizeOpsText(cleanObj.status, 32) } : {}),
      nights: Math.max(0, Math.min(90, Math.floor(Number(cleanObj?.nights) || 0))),
      qty: Math.max(1, Math.min(99, Math.floor(Number(cleanObj?.qty) || 1))),
      paxSummary: sanitizeNfcNoNetText(cleanObj?.paxSummary || '', 160),
      totalVnd: hasPrice ? Math.round(totalRaw) : null,
      priceConfirmed: hasPrice,
      priceStatusLabel: hasPrice ? '' : sanitizeNfcNoNetText(cleanObj?.priceStatusLabel || 'Cần Sales kiểm', 80),
      quoteCode: cleanOpsDocId(cleanObj?.quoteCode || '', 48).toUpperCase(),
      notes: sanitizeNfcNoNetText(cleanObj?.notes || '', 400)
    });
  }
  return out;
}

const NET_LINE_RE =
  /(?:^|[\s\-|*;(])(gi[aá]\s*net|net\s*(?:ncc|nh[aà]\s*cung\s*c[aấ]p|price|cost|rate|total|ph[oò]ng|g[oố]c|đ[oơ]n\s*v[iị])|unitnet|itemnettotal|linenettotal|totalnet|net_price|unit_net|item_net|gi[aá]\s*g[oố]c\s*ncc|gi[aá]\s*nh[aậ]p(?:\s*ncc)?|chi\s*ph[ií]\s*ncc|gi[aá]\s*v[oố]n\s*ncc|l[oợ]i\s*nhu[aậ]n\s*n[oộ]i\s*b[oộ]|\bnet\s*[:=]\s*[\d.,]+)/i;

const INLINE_NET_RE =
  /\s*[\(\[]\s*(?:gi[aá]\s*net|net(?:\s*ncc|\s*price|\s*cost)?|unitnet|itemnettotal|gi[aá]\s*g[oố]c\s*ncc|gi[aá]\s*nh[aậ]p)\s*[:=]?\s*[^\)\]]*[\)\]]/gi;

const FORBIDDEN_NET_KEY_RE =
  /^(?:unitnet|itemnettotal|linenettotal|totalnet|netprice|netcost|suppliernet|nccnet|net_price|unit_net|item_net|profit|margin|internalnet|basecost|gianet)$/i;

function sanitizeNfcNoNetText(raw, maxLen = 2000) {
  const nfc = normalizeUnicodeNfc(raw ?? '');
  const stripped = nfc
    .split(/\r?\n/)
    .map((ln) => ln.replace(INLINE_NET_RE, '').trimEnd())
    .filter((ln) => !NET_LINE_RE.test(ln))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return sanitizeOpsText(stripped, maxLen);
}

function sanitizeSnapshotNoNet(value, depth = 0) {
  if (depth > 5 || value === null || value === undefined) return value ?? null;
  if (typeof value === 'string') return sanitizeNfcNoNetText(value, 600);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 40).map((it) => sanitizeSnapshotNoNet(it, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const compact = String(k || '').replace(/[^a-zA-Z0-9_]/g, '').toLowerCase();
      if (FORBIDDEN_NET_KEY_RE.test(compact) || /net(?:total|price|cost|ncc|rate)|unitnet/i.test(compact)) {
        continue;
      }
      out[k] = sanitizeSnapshotNoNet(v, depth + 1);
    }
    return out;
  }
  return null;
}

function formatVndSafe(rawTotal) {
  if (rawTotal === null || rawTotal === undefined || rawTotal === '') {
    return { totalVnd: null, priceDisplay: 'Nhờ Sales xác nhận' };
  }
  const n = Number(rawTotal);
  if (!Number.isFinite(n) || n <= 0) {
    return { totalVnd: null, priceDisplay: 'Nhờ Sales xác nhận' };
  }
  const rounded = Math.round(n);
  return {
    totalVnd: rounded,
    priceDisplay: `${String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`
  };
}

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-TT-Pilot-Persona',
    Vary: 'Origin'
  };
}

export async function onRequestOptions(context) {
  const { request, env } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  return new Response(null, { status: 204, headers: buildCorsHeaders(origin) });
}

function normalizeTicketIntent(body = {}) {
  const raw = String(body?.intent || body?.requestKind || body?.orderIntent || '').trim().toUpperCase();
  if (raw === 'ROOM_INQUIRY' || raw === 'INQUIRY' || raw === 'ASK_SALES') return 'ROOM_INQUIRY';
  if (raw === 'CONFIRM_BOOKING' || raw === 'BOOKING' || raw === 'CONFIRM') return 'CONFIRM_BOOKING';
  if (body?.entryPoint || body?.channel) return 'CONFIRM_BOOKING';
  return '';
}

function normalizeEntryPoint(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  return BOOKING_REQUEST_ENTRY_POINTS.includes(clean) ? clean : 'hotel';
}

function normalizeChannel(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  return BOOKING_REQUEST_CHANNELS.includes(clean) ? clean : 'web';
}

function isDepartedOrInactiveAdmin(rec) {
  if (!rec || typeof rec !== 'object') return false;
  if (
    rec.active === false
    || rec.departed === true
    || rec.isDeleted === true
    || rec.isHistoricalDeparted === true
    || rec.readOnlyHistory === true
  ) return true;
  const st = String(rec.status || rec.trangThai || rec.employmentStatus || '').trim().toUpperCase();
  return [
    'INACTIVE', 'DEPARTED', 'REVOKED', 'LEFT', 'PAUSED', 'RESIGNED', 'LOCKED',
    'ĐÃ NGHỈ', 'DA NGHI', 'NGHỈ VIỆC', 'NGHI VIEC', 'TẠM NGHỈ', 'TAM NGHI'
  ].includes(st);
}

async function lookupQuoteShareOwnerServerSide(env, saToken, rawQuoteToken, fetcher) {
  const token = cleanOpsDocId(rawQuoteToken || '', 96);
  if (!token || token.length < 16) return { found: false, isCustomBrand: false };
  const doc = await fsGetDoc(env, saToken, 'portal_shared_quotes', token, fetcher).catch(() => null);
  const d = doc?.data;
  if (!d || typeof d !== 'object') return { found: false, isCustomBrand: false };
  const statusLower = String(d.status || 'active').trim().toLowerCase();
  if (statusLower === 'disabled') return { found: false, isCustomBrand: false };
  const expMs = Date.parse(String(d.expiresAt || ''));
  if (Number.isFinite(expMs) && expMs < Date.now()) return { found: false, isCustomBrand: false };
  const isCustomBrand = String(d.snapshot?.brandMode || '').trim().toLowerCase() === 'custom';
  if (isCustomBrand) {
    return { found: true, isCustomBrand: true, quoteCode: cleanOpsDocId(d.quoteCode || '', 32).toUpperCase() };
  }
  const meta = d.internalMeta && typeof d.internalMeta === 'object' ? d.internalMeta : {};
  const ownerEmail = sanitizeOpsText(
    meta.assignedSalesEmail || meta.salesEmail || d.ownerEmail || '',
    160
  ).toLowerCase();
  const ownerStaffId = normalizeCanonicalStaffId(
    meta.assignedSalesStaffId || meta.salesStaffId || d.ownerStaffId || ''
  );
  const ownerName = sanitizeNfcNoNetText(
    meta.assignedSalesName || meta.salesName || d.ownerName || '',
    100
  );
  const ownerUid = cleanOpsDocId(d.ownerUid || '', 128);
  return {
    found: true,
    isCustomBrand: false,
    shareToken: token,
    quoteCode: cleanOpsDocId(d.quoteCode || '', 32).toUpperCase(),
    ownerEmail,
    ownerStaffId,
    ownerName,
    ownerUid
  };
}

async function lookupSalesByReferralStaffCode(env, saToken, rawRefCode, fetcher) {
  const normCode = normalizeStaffCodeInput(rawRefCode || '');
  if (!normCode || normCode.length < 2) return null;
  const canonicalIdGuess = normalizeCanonicalStaffId(normCode);

  const [staffRes, adminsRes] = await Promise.all([
    fsListCollection(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, { pageSize: 300 }, fetcher).catch(() => ({ docs: [] })),
    fsListCollection(env, saToken, 'portal_admins', { pageSize: 300 }, fetcher).catch(() => ({ docs: [] }))
  ]);

  const rawRecords = [];
  for (const doc of (staffRes?.docs || [])) {
    const d = doc?.data;
    if (!d || typeof d !== 'object') continue;
    rawRecords.push({
      ...d,
      staffId: normalizeCanonicalStaffId(d.staffId || doc.id || ''),
      email: pickPreferredCompanySalesEmail(d)
    });
  }
  for (const doc of (adminsRes?.docs || [])) {
    const d = doc?.data;
    if (!d || typeof d !== 'object') continue;
    const em = sanitizeOpsText(d.email || (String(doc.id || '').includes('@') ? doc.id : ''), 160).toLowerCase();
    rawRecords.push({
      ...d,
      staffId: normalizeCanonicalStaffId(d.staffId || ''),
      email: em
    });
  }
  if (!rawRecords.length) return null;

  const assigned = resolveStaffCodeAssignments(rawRecords);
  for (let i = 0; i < assigned.length; i += 1) {
    const rec = assigned[i];
    const src = rawRecords[i];
    const codeMatch = (
      (rec.staffCode && normalizeStaffCodeInput(rec.staffCode) === normCode)
      || (Array.isArray(rec.legacyStaffCodes) && rec.legacyStaffCodes.some((c) => normalizeStaffCodeInput(c) === normCode))
      || (Array.isArray(src.staffCodeAliases) && src.staffCodeAliases.some((c) => normalizeStaffCodeInput(c) === normCode))
      || (src.referralCode && normalizeStaffCodeInput(src.referralCode) === normCode)
      || (src.staffCodeOverride && normalizeStaffCodeInput(src.staffCodeOverride) === normCode)
      || (canonicalIdGuess && src.staffId && src.staffId === canonicalIdGuess)
    );
    if (!codeMatch) continue;
    if (isDepartedOrInactiveAdmin(src)) {
      return { departed: true, staffId: src.staffId || '', email: src.email || '', name: src.fullName || src.name || '' };
    }
    return {
      departed: false,
      email: pickPreferredCompanySalesEmail(src),
      name: sanitizeNfcNoNetText(src.fullName || src.name || src.displayName || src.email || '', 100),
      staffId: normalizeCanonicalStaffId(src.staffId || ''),
      uid: String(src.uid || (Array.isArray(src.linkedUids) ? src.linkedUids[0] : '') || '').trim(),
      branchCode: sanitizeOpsText(src.branchCode || src.branch || '', 16)
    };
  }
  return null;
}

async function lookupSalesOwnerFromOpsCustomers(env, saToken, { dataEnv = 'pilot', phone = '', email = '' } = {}, fetcher) {
  const normPhoneDigits = normalizeVnPhone(phone || '').replace(/\D/g, '');
  const normEmail = sanitizeOpsText(email || '', 160).toLowerCase();
  if (normPhoneDigits.length < 8 && (!normEmail || !normEmail.includes('@'))) return null;

  const custRes = await fsListCollection(env, saToken, OPS_COLLECTIONS.CUSTOMERS, { pageSize: 300 }, fetcher)
    .catch(() => ({ docs: [] }));
  const matchedCustomers = [];
  for (const doc of (custRes?.docs || [])) {
    const c = doc?.data;
    if (!c || typeof c !== 'object' || c.isDeleted === true) continue;
    if (c.dataEnv && String(c.dataEnv).toLowerCase() !== dataEnv) continue;

    let isMatch = false;
    if (normPhoneDigits.length >= 8) {
      const phoneCandidates = [c.phone, c.primaryPhone, c.guestPhone, c.zaloPhone];
      if (Array.isArray(c.phones)) {
        for (const p of c.phones) {
          phoneCandidates.push(typeof p === 'string' ? p : (p?.phone || p?.number || p?.digits || ''));
        }
      }
      if (phoneCandidates.some((cand) => normalizeVnPhone(cand || '').replace(/\D/g, '') === normPhoneDigits)) {
        isMatch = true;
      }
    }
    if (!isMatch && normEmail && normEmail.includes('@')) {
      const emailCandidates = [c.email, c.primaryEmail, c.guestEmail];
      if (emailCandidates.some((em) => String(em || '').trim().toLowerCase() === normEmail)) {
        isMatch = true;
      }
    }
    if (isMatch) {
      matchedCustomers.push({ id: doc.id, data: c });
    }
  }

  if (!matchedCustomers.length) return null;
  matchedCustomers.sort((a, b) => String(b.data?.updatedAt || b.data?.createdAt || '').localeCompare(String(a.data?.updatedAt || a.data?.createdAt || '')));
  const best = matchedCustomers[0];
  const cd = best.data;
  let salesEmail = sanitizeOpsText(
    cd.ownerSalesEmail || cd.assignedSalesEmail || cd.salesEmail || cd.primarySalesEmail || '',
    160
  ).toLowerCase();
  let salesStaffId = normalizeCanonicalStaffId(
    cd.ownerSalesStaffId || cd.assignedSalesStaffId || cd.salesStaffId || ''
  );
  let salesName = sanitizeNfcNoNetText(cd.ownerSalesName || cd.assignedSalesName || cd.salesName || '', 100);

  if (!salesEmail && !salesStaffId) {
    const linksRes = await fsListCollection(env, saToken, OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, { pageSize: 300 }, fetcher)
      .catch(() => ({ docs: [] }));
    const custLinks = [];
    for (const row of (linksRes?.docs || [])) {
      const l = row?.data;
      if (!l || typeof l !== 'object' || l.isDeleted === true) continue;
      if (l.dataEnv && String(l.dataEnv).toLowerCase() !== dataEnv) continue;
      if (String(l.customerId || '').trim() !== String(best.id || '').trim()) continue;
      if (l.salesEmail || l.salesStaffId) custLinks.push(l);
    }
    custLinks.sort((a, b) => String(b.lastOrderAt || b.updatedAt || b.createdAt || '').localeCompare(String(a.lastOrderAt || a.updatedAt || a.createdAt || '')));
    if (custLinks.length > 0) {
      salesEmail = sanitizeOpsText(custLinks[0].salesEmail || '', 160).toLowerCase();
      salesStaffId = normalizeCanonicalStaffId(custLinks[0].salesStaffId || '');
      salesName = sanitizeNfcNoNetText(custLinks[0].salesName || '', 100);
    }
  }

  if (!salesEmail && !salesStaffId) return null;
  return {
    email: salesEmail,
    staffId: salesStaffId,
    name: salesName,
    customerId: best.id
  };
}

async function resolveAssignedSalesRouting(env, saToken, body, ctvUid, fetcher, opts = {}) {
  const quoteShareMeta = opts.quoteShareMeta || null;
  const dataEnv = opts.dataEnv === 'live' ? 'live' : 'pilot';
  const lookupPhone = opts.phone || body?.phone || body?.ctvPhone || '';
  const lookupEmail = opts.customerEmail || body?.customerEmail || body?.guestEmail || body?.email || body?.ctvEmail || '';

  let candidateEmail = sanitizeOpsText(
    body?.assignedSalesEmail || body?.supporterEmail || body?.supportSalesEmail || '',
    160
  ).toLowerCase();
  let candidateName = sanitizeNfcNoNetText(body?.assignedSalesName || body?.supporterName || '', 100);
  let candidateStaffId = normalizeCanonicalStaffId(
    body?.assignedSalesStaffId || body?.referredBySalesStaffId || body?.salesStaffId || ''
  );
  let candidateUid = '';
  let branchCode = '';
  let routingSource = candidateEmail || candidateStaffId ? 'explicit' : '';

  const explicitAdminQueue = body?.routeToAdminQueue === true || candidateEmail === '__admin_queue__';
  if (explicitAdminQueue) {
    candidateEmail = '';
    candidateName = '';
    candidateStaffId = '';
    routingSource = 'admin_queue';
  }

  // Server-side truth from /q/<token> (anti-spoofing: overrides any unauthenticated client-supplied Sales email!)
  if (!explicitAdminQueue && quoteShareMeta?.found && !quoteShareMeta.isCustomBrand) {
    if (quoteShareMeta.ownerEmail || quoteShareMeta.ownerStaffId) {
      candidateEmail = quoteShareMeta.ownerEmail || '';
      candidateStaffId = quoteShareMeta.ownerStaffId || '';
      candidateName = quoteShareMeta.ownerName || candidateName;
      candidateUid = quoteShareMeta.ownerUid || '';
      routingSource = 'quote_share';
    }
  }

  if ((!candidateEmail || !candidateStaffId) && ctvUid && !explicitAdminQueue) {
    const userDoc = await fsGetDoc(env, saToken, 'portal_users', ctvUid, fetcher).catch(() => null);
    if (userDoc?.data) {
      if (!candidateEmail) {
        candidateEmail = sanitizeOpsText(
          userDoc.data.assignedSalesEmail
          || userDoc.data.supporterEmail
          || userDoc.data.supportSalesEmail
          || userDoc.data.referredBySalesEmail
          || userDoc.data.referredByEmail
          || '',
          160
        ).toLowerCase();
      }
      if (!candidateName && (userDoc.data.assignedSalesName || userDoc.data.supporterName || userDoc.data.referredBySalesName)) {
        candidateName = sanitizeNfcNoNetText(
          userDoc.data.assignedSalesName || userDoc.data.supporterName || userDoc.data.referredBySalesName,
          100
        );
      }
      if (!candidateStaffId) {
        candidateStaffId = normalizeCanonicalStaffId(
          userDoc.data.assignedSalesStaffId
          || userDoc.data.referredBySalesStaffId
          || userDoc.data.salesStaffId
          || ''
        );
      }
      if ((candidateEmail || candidateStaffId) && !routingSource) routingSource = 'ctv_profile';
    }
    if (!candidateEmail || !candidateStaffId) {
      const ctvDoc = await fsGetDoc(env, saToken, 'portal_ctv_accounts', ctvUid, fetcher).catch(() => null);
      if (ctvDoc?.data) {
        if (!candidateEmail) {
          candidateEmail = sanitizeOpsText(
            ctvDoc.data.assignedSalesEmail
            || ctvDoc.data.supporterEmail
            || ctvDoc.data.supportSalesEmail
            || ctvDoc.data.referredBySalesEmail
            || ctvDoc.data.referredByEmail
            || '',
            160
          ).toLowerCase();
        }
        if (!candidateName && (ctvDoc.data.assignedSalesName || ctvDoc.data.supporterName || ctvDoc.data.referredBySalesName)) {
          candidateName = sanitizeNfcNoNetText(
            ctvDoc.data.assignedSalesName || ctvDoc.data.supporterName || ctvDoc.data.referredBySalesName,
            100
          );
        }
        if (!candidateStaffId) {
          candidateStaffId = normalizeCanonicalStaffId(
            ctvDoc.data.assignedSalesStaffId
            || ctvDoc.data.referredBySalesStaffId
            || ctvDoc.data.salesStaffId
            || ''
          );
        }
        if ((candidateEmail || candidateStaffId) && !routingSource) routingSource = 'ctv_account';
      }
    }
  }

  // M34.01: Referral staff code (?ref= / referralStaffCode) lookup for retail / quick-access guests
  const rawRefCode = sanitizeOpsText(
    body?.referralStaffCode || body?.refCode || body?.ref || body?.staffReferralCode || '',
    48
  );
  if (!candidateEmail && !candidateStaffId && !explicitAdminQueue && rawRefCode) {
    const refHit = await lookupSalesByReferralStaffCode(env, saToken, rawRefCode, fetcher);
    if (refHit?.departed) {
      const founderRoute = resolveCtvRequestAssignee(null, { founderEmail: SUPER_ADMIN_EMAIL });
      return {
        assignedSalesEmail: '',
        assignedSalesName: founderRoute.ownerLabel,
        assignedSalesStaffId: '',
        assignedSalesUid: '',
        assignmentStatus: 'UNASSIGNED',
        salesOverrideMode: 'SALES_DEPARTED_FOUNDER_REASSIGN',
        ownerTeam: 'founder',
        ownerLabel: founderRoute.ownerLabel,
        routedToFounder: true,
        targetEmail: founderRoute.assignedOwnerEmail,
        targetRole: 'founder',
        emailTarget: founderRoute.assignedOwnerEmail,
        branchCode: '',
        routingSource: 'referral_code_departed'
      };
    }
    if (refHit && (refHit.email || refHit.staffId)) {
      candidateEmail = refHit.email || '';
      candidateStaffId = refHit.staffId || '';
      candidateName = refHit.name || candidateName;
      candidateUid = refHit.uid || '';
      branchCode = refHit.branchCode || branchCode;
      routingSource = 'referral_code';
    }
  }

  // M34.01: CRM ops_customers ownership lookup by phone / email for retail / unattached requests
  if (!candidateEmail && !candidateStaffId && !explicitAdminQueue) {
    const custOwner = await lookupSalesOwnerFromOpsCustomers(
      env,
      saToken,
      { dataEnv, phone: lookupPhone, email: lookupEmail },
      fetcher
    );
    if (custOwner && (custOwner.email || custOwner.staffId)) {
      candidateEmail = custOwner.email || '';
      candidateStaffId = custOwner.staffId || '';
      candidateName = custOwner.name || candidateName;
      routingSource = 'ops_customers';
    }
  }

  // If bound to fixed staff ID (NVxxx), hydrate latest active email/name from ops_staff_profiles/{NVxxx}
  if (candidateStaffId) {
    const staffProf = await fsGetDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, candidateStaffId, fetcher).catch(() => null);
    if (staffProf?.data) {
      if (isDepartedOrInactiveAdmin(staffProf.data)) {
        const founderRoute = resolveCtvRequestAssignee(null, { founderEmail: SUPER_ADMIN_EMAIL });
        return {
          assignedSalesEmail: '',
          assignedSalesName: founderRoute.ownerLabel,
          assignedSalesStaffId: '',
          assignedSalesUid: '',
          assignmentStatus: 'UNASSIGNED',
          salesOverrideMode: 'SALES_DEPARTED_FOUNDER_REASSIGN',
          ownerTeam: 'founder',
          ownerLabel: founderRoute.ownerLabel,
          routedToFounder: true,
          targetEmail: founderRoute.assignedOwnerEmail,
          targetRole: 'founder',
          emailTarget: founderRoute.assignedOwnerEmail,
          branchCode: sanitizeOpsText(staffProf.data.branchCode || '', 16),
          routingSource: routingSource || 'staff_profile_departed'
        };
      }
      let latestEmail = pickPreferredCompanySalesEmail(staffProf.data, candidateEmail);
      if ((!latestEmail || !latestEmail.endsWith('@timestravel.vn')) && candidateStaffId) {
        const mappedCompanyEmail = await lookupCompanyEmailFromIdentityMapping(env, saToken, candidateStaffId, fetcher);
        if (mappedCompanyEmail) latestEmail = mappedCompanyEmail;
      }
      if (latestEmail && latestEmail.includes('@')) {
        candidateEmail = latestEmail;
      }
      const latestName = sanitizeNfcNoNetText(
        staffProf.data.fullName || staffProf.data.name || staffProf.data.displayName || '',
        100
      );
      if (latestName) {
        candidateName = latestName;
      }
      if (!candidateUid) {
        candidateUid = String(staffProf.data.uid || (Array.isArray(staffProf.data.linkedUids) ? staffProf.data.linkedUids[0] : '') || '').trim();
      }
      if (staffProf.data.branchCode) {
        branchCode = sanitizeOpsText(staffProf.data.branchCode, 16);
      }
    }
  }

  if (candidateEmail && candidateEmail.includes('@')) {
    const adminDoc = await fsGetDoc(env, saToken, 'portal_admins', candidateEmail, fetcher).catch(() => null);
    if (adminDoc?.data) {
      if (isDepartedOrInactiveAdmin(adminDoc.data)) {
        const founderRoute = resolveCtvRequestAssignee(null, { founderEmail: SUPER_ADMIN_EMAIL });
        return {
          assignedSalesEmail: '',
          assignedSalesName: founderRoute.ownerLabel,
          assignedSalesStaffId: '',
          assignedSalesUid: '',
          assignmentStatus: 'UNASSIGNED',
          salesOverrideMode: 'SALES_DEPARTED_FOUNDER_REASSIGN',
          ownerTeam: 'founder',
          ownerLabel: founderRoute.ownerLabel,
          routedToFounder: true,
          targetEmail: founderRoute.assignedOwnerEmail,
          targetRole: 'founder',
          emailTarget: founderRoute.assignedOwnerEmail,
          branchCode: sanitizeOpsText(adminDoc.data.branchCode || '', 16),
          routingSource: routingSource || 'admin_departed'
        };
      }
      if (!branchCode) {
        branchCode = sanitizeOpsText(adminDoc.data.branchCode || '', 16);
      }
      if (!candidateName) {
        candidateName = sanitizeNfcNoNetText(adminDoc.data.name || adminDoc.data.displayName || candidateEmail, 100);
      }
      if (!candidateStaffId) {
        candidateStaffId = normalizeCanonicalStaffId(adminDoc.data.staffId || '');
      }
      if (!candidateUid && adminDoc.data.uid) {
        candidateUid = String(adminDoc.data.uid || '').trim();
      }
      if (!candidateEmail.endsWith('@timestravel.vn')) {
        const adminPreferred = pickPreferredCompanySalesEmail(adminDoc.data, candidateEmail);
        if (adminPreferred && adminPreferred.endsWith('@timestravel.vn')) {
          candidateEmail = adminPreferred;
        }
      }
    }
    if (!candidateEmail.endsWith('@timestravel.vn') && candidateStaffId) {
      const profForEmail = await fsGetDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, candidateStaffId, fetcher).catch(() => null);
      if (profForEmail?.data && !isDepartedOrInactiveAdmin(profForEmail.data)) {
        const profPreferred = pickPreferredCompanySalesEmail(profForEmail.data, candidateEmail);
        if (profPreferred && profPreferred.endsWith('@timestravel.vn')) {
          candidateEmail = profPreferred;
        }
      }
      if (!candidateEmail.endsWith('@timestravel.vn')) {
        const mappedEmail = await lookupCompanyEmailFromIdentityMapping(env, saToken, candidateStaffId, fetcher);
        if (mappedEmail) candidateEmail = mappedEmail;
      }
    }
    return {
      assignedSalesEmail: candidateEmail,
      assignedSalesName: candidateName || candidateEmail,
      assignedSalesStaffId: candidateStaffId,
      assignedSalesUid: candidateUid,
      assignmentStatus: 'ASSIGNED',
      salesOverrideMode: 'ASSIGNED',
      ownerTeam: 'sales',
      ownerLabel: 'Người hỗ trợ CTV',
      routedToFounder: false,
      targetEmail: candidateEmail,
      targetRole: '',
      emailTarget: candidateEmail,
      branchCode,
      routingSource: routingSource || 'assigned'
    };
  }

  if (candidateStaffId) {
    return {
      assignedSalesEmail: '',
      assignedSalesName: candidateName || candidateStaffId,
      assignedSalesStaffId: candidateStaffId,
      assignedSalesUid: candidateUid,
      assignmentStatus: 'ASSIGNED',
      salesOverrideMode: 'ASSIGNED',
      ownerTeam: 'sales',
      ownerLabel: 'Người hỗ trợ CTV',
      routedToFounder: false,
      targetEmail: '',
      targetRole: '',
      emailTarget: SUPER_ADMIN_EMAIL,
      branchCode,
      routingSource: routingSource || 'assigned_staff_id'
    };
  }

  // Thẻ 31 M04.3 [4.4] + M34.01: Unassigned requests ALWAYS route to Founder queue (0 broadcast to all Sales)
  const founderRoute = resolveCtvRequestAssignee(null, { founderEmail: SUPER_ADMIN_EMAIL });
  return {
    assignedSalesEmail: '',
    assignedSalesName: founderRoute.ownerLabel,
    assignedSalesStaffId: '',
    assignedSalesUid: '',
    assignmentStatus: 'UNASSIGNED',
    salesOverrideMode: 'DEFAULT_FOUNDER_ASSIGN',
    ownerTeam: 'founder',
    ownerLabel: founderRoute.ownerLabel,
    routedToFounder: true,
    targetEmail: founderRoute.assignedOwnerEmail,
    targetRole: 'founder',
    emailTarget: founderRoute.assignedOwnerEmail,
    branchCode: '',
    routingSource: 'unassigned_founder_queue'
  };
}

function resolveConfirmEmailWebhookUrl(env) {
  const candidates = [
    env?.OPS_BOOKING_ALERT_WEBHOOK_URL,
    env?.GAS_WEB_APP_URL,
    env?.WEB_APP_URL
  ];
  for (const raw of candidates) {
    const s = String(raw || '').trim();
    if (s && /^https?:\/\//i.test(s)) return s;
  }
  return '';
}

async function dispatchConfirmBookingEmail(env, payload, fetcher) {
  const webhookUrl = resolveConfirmEmailWebhookUrl(env);
  if (!webhookUrl) {
    return { sent: false, reason: 'EMAIL_NOT_CONFIGURED' };
  }
  try {
    const res = await fetcher(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'notifySalesConfirmBooking',
        ...payload
      })
    });
    return { sent: Boolean(res?.ok), reason: res?.ok ? '' : `EMAIL_HTTP_${res?.status || 0}` };
  } catch (err) {
    return { sent: false, reason: err?.message || 'EMAIL_NETWORK_ERROR' };
  }
}

function mergeChannelsUsed(existingList, channel) {
  const out = [];
  for (const item of Array.isArray(existingList) ? existingList : []) {
    const c = String(item || '').trim().toLowerCase();
    if (BOOKING_REQUEST_CHANNELS.includes(c) && !out.includes(c)) out.push(c);
  }
  if (BOOKING_REQUEST_CHANNELS.includes(channel) && !out.includes(channel)) {
    out.push(channel);
  }
  return out;
}

function generateSupportRequestCode(nowMs = Date.now()) {
  const n = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const tail = String(Math.floor(n % 1000000)).padStart(6, '0');
  const rand = String(Math.floor(Math.random() * 100)).padStart(2, '0');
  return `TT-${tail.slice(-4)}${rand}`;
}

const CTV_SHORT_CODE_RE = /^(GIA|HT|BS)\d{4,}$/;

function isValidShortRequestCode(raw) {
  return CTV_SHORT_CODE_RE.test(String(raw || '').trim().toUpperCase());
}

function shortCodeCounterDocId(dataEnv, prefixOrType) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const pfx = resolveCtvRequestShortPrefix(prefixOrType);
  return `ctv_req_seq_${envTag}_${pfx}`;
}

function submitIdemDocId(dataEnv, key) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  return cleanOpsDocId(`ctv_submit_idem__${envTag}__${cleanOpsDocId(key, 80)}`, 120);
}

function allocateShortCodeFromCounterSnap(tx, dataEnv, prefixOrType, counterSnap, nowIso) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const pfx = resolveCtvRequestShortPrefix(prefixOrType);
  const counterId = shortCodeCounterDocId(envTag, pfx);
  const cur = counterSnap?.exists && counterSnap.data ? counterSnap.data : {};
  const prevSeq = Number(cur.currentSeq);
  const nextSeq = Number.isFinite(prevSeq) && prevSeq >= 1 ? prevSeq + 1 : 1;
  const shortCode = formatCtvRequestShortCode(pfx, nextSeq);
  tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
    counterId,
    dataEnv: envTag,
    prefix: pfx,
    startNumber: 1,
    currentSeq: nextSeq,
    neverResetYearly: true,
    updatedAt: nowIso
  });
  return { shortCode, shortPrefix: pfx, seq: nextSeq };
}

async function allocateShortCodeFallback(env, saToken, dataEnv, prefixOrType, nowIso, fetcher) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const pfx = resolveCtvRequestShortPrefix(prefixOrType);
  const counterId = shortCodeCounterDocId(envTag, pfx);
  const curDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.COUNTERS, counterId, fetcher).catch(() => null);
  const cur = curDoc?.data && typeof curDoc.data === 'object' ? curDoc.data : {};
  const prevSeq = Number(cur.currentSeq);
  const nextSeq = Number.isFinite(prevSeq) && prevSeq >= 1 ? prevSeq + 1 : 1;
  const shortCode = formatCtvRequestShortCode(pfx, nextSeq);
  await fsPatchDoc(env, saToken, OPS_COLLECTIONS.COUNTERS, counterId, {
    counterId,
    dataEnv: envTag,
    prefix: pfx,
    startNumber: 1,
    currentSeq: nextSeq,
    neverResetYearly: true,
    updatedAt: nowIso
  }, null, fetcher).catch(() => null);
  return { shortCode, shortPrefix: pfx, seq: nextSeq };
}

function sanitizePilotRequestForCtv(reqObj) {
  if (!reqObj || typeof reqObj !== 'object') return null;
  return projectCtvSafeRequestRecord(reqObj);
}

function resolveSupportRequestTypeFromBody(body = {}, rawTypeId = '') {
  const explicitType = String(body?.requestType || body?.type || '').trim().toLowerCase();
  const urgency = String(body?.priority || body?.urgency || '').trim().toLowerCase();
  const t = String(rawTypeId || '').trim().toLowerCase();
  if (
    explicitType === 'urgent_support'
    || explicitType === 'urgent'
    || urgency === 'urgent'
    || urgency === 'high'
    || t === 'urgent'
    || t === 'urgent_support'
    || t === 'urgent_checkin'
    || t === 'checkin_support'
    || t === 'emergency'
  ) {
    return { requestType: 'urgent_support', priority: 'urgent' };
  }
  return { requestType: 'feedback_support', priority: 'normal' };
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const nowMs = Number.isFinite(Number(context?.nowMs)) ? Number(context.nowMs) : Date.now();
  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  const rawText = await request.text();
  if (rawText.length > MAX_CART_TICKET_BYTES) {
    return jsonResponse({ ok: false, error: 'TICKET_TOO_LARGE', maxBytes: MAX_CART_TICKET_BYTES }, 413, corsHeaders);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }
  const hasCartLinesPayload = Array.isArray(body?.cartLines) && body.cartLines.length > 0;
  if (!hasCartLinesPayload && rawText.length > MAX_TICKET_BYTES) {
    return jsonResponse({ ok: false, error: 'TICKET_TOO_LARGE', maxBytes: MAX_TICKET_BYTES }, 413, corsHeaders);
  }

  const action = String(body?.action || '').trim().toLowerCase();
  const waitUntil = typeof context?.waitUntil === 'function' ? context.waitUntil.bind(context) : null;

  // M34.01: Dual-Auth public tracking / confirm / 2-way reply routes (own rate-limits, before rl:ticket)
  if (action === 'get_public_track_request' || action === 'ctv_confirm_request' || action === 'ctv_reply_request') {
    try {
      if (action === 'get_public_track_request') {
        return await handleGetPublicTrackRequest(request, env, body, fetcher, corsHeaders, { nowMs });
      }
      if (action === 'ctv_confirm_request') {
        return await handleCtvConfirmRequest(request, env, body, fetcher, corsHeaders, { nowMs, waitUntil });
      }
      return await handleCtvReplyRequest(request, env, body, fetcher, corsHeaders, { nowMs, waitUntil });
    } catch (err) {
      const status = Number(err?.status) || 500;
      return jsonResponse(
        {
          ok: false,
          error: err?.code || err?.message || 'INTERNAL_ERROR',
          message: err?.message || 'INTERNAL_ERROR'
        },
        status >= 400 && status < 600 ? status : 500,
        corsHeaders
      );
    }
  }

  const isPilotReadAction = action === 'list_my_pilot_requests';
  const isCtvReadAction = isPilotReadAction || action === 'list_my_requests' || action === 'get_my_request_detail';
  const isPilotSampleAction = action === 'create_pilot_sample_request' || body?.isPilotTest === true;
  const isSupportIntakeAction = action === 'submit_support_intake';

  // v6.8.33 (#13.1) & v6.9.4 (T23-M06): CTV self-service reads run BEFORE rl:ticket (own READ limit 60 req/10m/uid),
  // enforce REAL RS256 signature verification, strict 2-way env isolation, and 100% whitelist projectCtvSafeRequestRecord.
  if (isCtvReadAction) {
    const auth = await verifyStrictFirebaseBearer(request, env, { fetcher, bypassLockCache: true });
    if (!auth.ok) {
      const errHeaders = auth.clearCookieHeader ? { ...corsHeaders, 'Set-Cookie': auth.clearCookieHeader } : corsHeaders;
      return jsonResponse({ ok: false, error: auth.error, message: auth.message || auth.error }, auth.status, errHeaders);
    }
    const uidKey = (await sha256HexEdge(auth.uid || auth.email || 'uid')).slice(0, 24);
    const readRlKey = `rl:pilot_read:${uidKey}`;
    const readRl = await checkRateLimit(env.TT_SEC_KV, readRlKey, { maxAttempts: 60, windowSec: 600 });
    if (!readRl.allowed) {
      return jsonResponse(
        { ok: false, error: 'RATE_LIMITED', message: 'Bạn tải danh sách quá nhanh. Vui lòng thử lại sau ít phút.' },
        429,
        { ...corsHeaders, 'Retry-After': '600' }
      );
    }
    await recordRateLimitHit(env.TT_SEC_KV, readRlKey, { windowSec: 600 });

    const saToken = await getGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
    const sysCfg = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
    const activeDataEnv = sysCfg?.activeDataEnv === 'live' ? 'live' : 'pilot';
    if (isPilotReadAction && activeDataEnv !== 'pilot') {
      return jsonResponse({ ok: true, dataEnv: 'live', requests: [], total: 0 }, 200, corsHeaders);
    }

    const primaryCollection = activeDataEnv === 'pilot'
      ? OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS
      : 'portal_orders';
    const [primaryDocs, supportDocs] = await Promise.all([
      fsDrainCollection(
        env,
        saToken,
        primaryCollection,
        { pageSize: 200, maxDocs: 500, maxPages: 3 },
        fetcher
      ).catch(() => []),
      fsDrainCollection(
        env,
        saToken,
        'portal_support_requests',
        { pageSize: 200, maxDocs: 500, maxPages: 3 },
        fetcher
      ).catch(() => [])
    ]);

    const myUid = String(auth.uid || '').trim();
    const myEmail = String(auth.email || '').trim().toLowerCase();
    const limit = Math.min(200, Math.max(1, Math.floor(Number(body?.limit) || 100)));
    const targetReqId = cleanOpsDocId(body?.requestId || body?.requestCode || '', 128);

    const combined = [];
    for (const d of primaryDocs) {
      const raw = d?.data && typeof d.data === 'object' ? d.data : {};
      if (raw.isDeleted === true) continue;
      if (activeDataEnv === 'live' && (raw.dataEnv === 'pilot' || raw.isPilotTest === true)) continue;
      if (activeDataEnv === 'pilot' && raw.dataEnv && !isSupportRequestInEnv(raw, 'pilot')) continue;
      const rUid = String(raw.ctvUid || '').trim();
      const rEmail = String(raw.ctvEmail || raw.email || '').trim().toLowerCase();
      if (!((myUid && rUid && rUid === myUid) || (myEmail && rEmail && rEmail === myEmail))) continue;
      const safe = projectCtvSafeRequestRecord({
        ...raw,
        id: d.id,
        requestId: raw.requestId || d.id,
        requestCode: raw.shortCode || raw.requestCode || d.id,
        dataEnv: activeDataEnv
      });
      if (safe) combined.push(safe);
    }
    for (const d of supportDocs) {
      const raw = d?.data && typeof d.data === 'object' ? d.data : {};
      if (raw.isDeleted === true) continue;
      if (!isSupportRequestInEnv(raw, activeDataEnv)) continue;
      const rUid = String(raw.ctvUid || '').trim();
      const rEmail = String(raw.ctvEmail || raw.email || '').trim().toLowerCase();
      if (!((myUid && rUid && rUid === myUid) || (myEmail && rEmail && rEmail === myEmail))) continue;
      const safe = projectCtvSafeRequestRecord({
        ...raw,
        id: d.id,
        requestId: raw.requestId || d.id,
        requestCode: raw.shortCode || raw.requestCode || d.id,
        dataEnv: normalizeSupportRequestEnv(raw)
      });
      if (safe) combined.push(safe);
    }

    combined.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || String(b.requestId || '').localeCompare(String(a.requestId || '')));

    if (action === 'get_my_request_detail') {
      const targetUpper = targetReqId.toUpperCase();
      const found = combined.find((r) => (
        r.requestId === targetReqId
        || r.id === targetReqId
        || String(r.requestCode || '').toUpperCase() === targetUpper
      ));
      if (!found) {
        return jsonResponse({ ok: false, error: 'REQUEST_NOT_FOUND' }, 404, corsHeaders);
      }
      return jsonResponse({
        ok: true,
        dataEnv: activeDataEnv,
        request: found
      }, 200, corsHeaders);
    }

    const requests = combined.slice(0, limit);
    return jsonResponse({
      ok: true,
      dataEnv: activeDataEnv,
      requests,
      total: requests.length
    }, 200, corsHeaders);
  }

  const ip = getClientIp(request);
  const ipHash = (await sha256HexEdge(ip)).slice(0, 24);
  const rlKey = `rl:ticket:${ipHash}`;

  // 1. KV rate-limit: 5 write tickets per 10 minutes per IP
  const rl = await checkRateLimit(env.TT_SEC_KV, rlKey, { maxAttempts: 5, windowSec: 600 });
  if (!rl.allowed) {
    return jsonResponse(
      { ok: false, error: 'RATE_LIMITED', message: 'Bạn gửi quá nhanh (tối đa 5 yêu cầu / 10 phút). Vui lòng đợi ít phút.' },
      429,
      { ...corsHeaders, 'Retry-After': '600' }
    );
  }

  // v6.8.33 (#13.1): Pilot Sample Request -> strict RS256, 403 on Live, physical ops_pilot_ctv_requests
  if (isPilotSampleAction) {
    const auth = await verifyStrictFirebaseBearer(request, env, { fetcher, bypassLockCache: true });
    if (!auth.ok) {
      const errHeaders = auth.clearCookieHeader ? { ...corsHeaders, 'Set-Cookie': auth.clearCookieHeader } : corsHeaders;
      return jsonResponse({ ok: false, error: auth.error, message: auth.message || auth.error }, auth.status, errHeaders);
    }

    const saToken = await getGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
    const sysCfg = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
    if (sysCfg?.activeDataEnv === 'live') {
      return jsonResponse(
        {
          ok: false,
          error: 'PILOT_ONLY_BLOCKED',
          message: 'Không thể tạo yêu cầu mẫu TEST khi hệ thống đang chạy dữ liệu Live.'
        },
        403,
        corsHeaders
      );
    }

    const nowIso = new Date(nowMs).toISOString();
    const ctvUid = cleanOpsDocId(auth.uid, 128);
    const ctvEmail = auth.email;
    const ctvName = sanitizeNfcNoNetText(body?.ctvName || body?.name || auth.verified?.name || ctvEmail, 100);
    const phone = normalizeVnPhone(body?.phone || body?.ctvPhone || '0900000000');
    const hotelName = sanitizeNfcNoNetText(body?.hotelName || body?.productTitle || body?.title || 'Khách sạn mẫu Pilot (TEST)', 160);
    const roomName = sanitizeNfcNoNetText(body?.roomName || 'Deluxe Twin', 160);
    const guestName = sanitizeNfcNoNetText(body?.guestName || body?.guestRepName || 'Khách mẫu Pilot', 120);
    const checkIn = sanitizeNfcNoNetText(body?.checkIn || body?.fromDate || '', 24);
    const checkOut = sanitizeNfcNoNetText(body?.checkOut || body?.toDate || '', 24);
    const roomsCount = Math.max(1, Math.min(50, Math.floor(Number(body?.roomsCount ?? body?.roomCount ?? body?.rooms ?? 1) || 1)));
    const adults = Math.max(1, Math.min(200, Math.floor(Number(body?.adults || 2) || 2)));
    const children = Math.max(0, Math.min(100, Math.floor(Number(body?.children || 0) || 0)));
    const intentVal = normalizeTicketIntent(body) || 'CONFIRM_BOOKING';
    const isInquiry = intentVal === 'ROOM_INQUIRY';
    const entryPoint = normalizeEntryPoint(body?.entryPoint || 'ctv_corner');
    const channel = normalizeChannel(body?.channel || 'web');
    const { totalVnd, priceDisplay } = formatVndSafe(body?.totalVnd ?? body?.totalReceivable ?? 3500000);
    const summaryText = sanitizeNfcNoNetText(
      body?.summary || body?.notes || body?.bodyText || `Yêu cầu mẫu Pilot TEST · ${hotelName}`,
      1500
    );

    const providedPilotIdemKey = cleanOpsDocId(body?.idempotencyKey || body?.clientRequestId || '', 80);
    const requestId = providedPilotIdemKey || cleanOpsDocId(
      `PILOTREQ_${nowMs}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      80
    );

    // M04.3 [4.4]: Route ONLY to CTV's assigned supporter if present, else Founder (0 auto-route IT/Product/Manager)
    const wantUnassigned = body?.unassigned === true
      || body?.routeToAdminQueue === true
      || (Object.prototype.hasOwnProperty.call(body || {}, 'assignedSalesEmail') && !String(body?.assignedSalesEmail || '').trim());
    const routingInput = wantUnassigned ? { ...body, assignedSalesEmail: '', supporterEmail: '', routeToAdminQueue: true } : body;
    const routing = await resolveAssignedSalesRouting(env, saToken, routingInput, wantUnassigned ? '' : ctvUid, fetcher);
    const salesKey = routing.targetEmail || SUPER_ADMIN_EMAIL;
    const targetRole = routing.routedToFounder ? 'founder' : '';
    const notificationId = buildDeterministicNotificationId(requestId, salesKey, 'ctv_booking_request');
    const linkUrl = `/KLV?tab=ctv_requests&requestId=${encodeURIComponent(requestId)}`;
    const category = isInquiry ? CTV_REQUEST_CATEGORIES.ROOM_INQUIRY : CTV_REQUEST_CATEGORIES.BOOKING_REQUEST;
    const shortPrefix = resolveCtvRequestShortPrefix({
      typeId: body?.typeId,
      requestType: body?.requestType,
      category,
      requestKind: intentVal
    });

    const ctvZalo = sanitizeOpsText(body?.ctvZalo || body?.zalo || phone, 32);
    const pilotDocBase = {
      orderId: requestId,
      requestId,
      legacyRequestId: requestId,
      shortPrefix,
      shortCode: '',
      requestCode: requestId,
      requestCategory: category,
      category,
      requestKind: intentVal,
      intent: intentVal,
      entryPoint,
      channel,
      lastChannel: channel,
      channelsUsed: [channel],
      status: isInquiry ? 'Chờ kiểm phòng' : 'Mới nhận',
      isPilotTest: true,
      dataEnv: 'pilot',
      ctvType: 'REGISTERED',
      ctvId: ctvUid || ctvEmail,
      ctvUid,
      ctvEmail,
      ctvName,
      ctvPhone: phone,
      ctvZalo,
      guestRepName: guestName,
      guestName,
      name: ctvName,
      phone,
      hotelName,
      productTitle: hotelName,
      roomName,
      roomsCount,
      adults,
      children,
      checkIn,
      checkOut,
      totalVnd,
      totalReceivable: totalVnd || 0,
      priceDisplay,
      summary: summaryText,
      notes: summaryText,
      ownerTeam: routing.ownerTeam,
      ownerLabel: routing.ownerLabel,
      routedToFounder: routing.routedToFounder,
      assignedSalesEmail: routing.assignedSalesEmail,
      assignedSalesName: routing.assignedSalesName,
      assignedSalesStaffId: routing.assignedSalesStaffId || '',
      assignmentStatus: routing.assignmentStatus,
      salesOverrideMode: routing.salesOverrideMode,
      branchCode: routing.branchCode || '',
      linkedOpsOrderCode: '',
      linkedOrderCode: '',
      claimedBySalesEmail: '',
      publicReplies: [],
      internalNotes: [],
      notificationId,
      createdAt: nowIso,
      updatedAt: nowIso,
      ipHash
    };

    let pilotDoc = { ...pilotDocBase };
    let pilotReplay = false;
    const shortCounterName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, shortCodeCounterDocId('pilot', shortPrefix));
    const pilotDocName = fsDocName(env, OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId);

    try {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        const snapMap = await tx.batchGet([pilotDocName, shortCounterName]);
        const existingPilot = snapMap.get(pilotDocName)?.exists ? snapMap.get(pilotDocName).data : null;
        let allocatedCode = '';
        if (isValidShortRequestCode(existingPilot?.shortCode || existingPilot?.requestCode)) {
          allocatedCode = String(existingPilot.shortCode || existingPilot.requestCode).trim().toUpperCase();
          pilotReplay = true;
        } else {
          allocatedCode = allocateShortCodeFromCounterSnap(
            tx,
            'pilot',
            shortPrefix,
            snapMap.get(shortCounterName),
            nowIso
          ).shortCode;
        }

        pilotDoc = {
          ...(existingPilot && typeof existingPilot === 'object' ? existingPilot : {}),
          ...pilotDocBase,
          shortCode: allocatedCode,
          shortPrefix,
          requestCode: allocatedCode,
          createdAt: existingPilot?.createdAt || nowIso,
          updatedAt: nowIso
        };

        tx.set(OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, pilotDoc);
        let capturedPilotNotif = null;
        writeDeterministicNotificationInTx({ set: (_c, _id, doc) => { capturedPilotNotif = doc; } }, {
          dataEnv: 'pilot',
          eventId: requestId,
          recipientKey: salesKey,
          eventType: 'ctv_booking_request',
          targetEmail: routing.targetEmail,
          targetRole,
          audience: 'internal',
          internalOnly: true,
          requestId,
          channel,
          title: `[PILOT TEST] ${allocatedCode} · ${isInquiry ? 'Hỏi phòng' : 'Yêu cầu đặt dịch vụ'} · ${hotelName}`,
          message: `${ctvName} gửi yêu cầu mẫu Pilot (${allocatedCode})${routing.assignedSalesEmail ? ` tới ${routing.assignedSalesName}` : ' (Mặc định Founder)'} · ${priceDisplay}.`,
          linkUrl,
          branchCode: routing.branchCode || '',
          actor: { email: ctvEmail, name: ctvName },
          nowIso
        });
        if (capturedPilotNotif) {
          tx.set(OPS_COLLECTIONS.NOTIFICATIONS, notificationId, {
            ...capturedPilotNotif,
            shortCode: allocatedCode,
            requestCode: allocatedCode,
            assignedSalesStaffId: routing.assignedSalesStaffId || ''
          });
        }
      }, { fetcher });
    } catch (txErr) {
      if (txErr?.status === 404 && String(txErr?.message || '').startsWith('FS_BEGIN_TX_FAILED')) {
        const existingPilotDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, fetcher).catch(() => null);
        let allocatedCode = '';
        if (isValidShortRequestCode(existingPilotDoc?.data?.shortCode || existingPilotDoc?.data?.requestCode)) {
          allocatedCode = String(existingPilotDoc.data.shortCode || existingPilotDoc.data.requestCode).trim().toUpperCase();
          pilotReplay = true;
        } else {
          allocatedCode = (await allocateShortCodeFallback(env, saToken, 'pilot', shortPrefix, nowIso, fetcher)).shortCode;
        }
        pilotDoc = { ...pilotDocBase, shortCode: allocatedCode, shortPrefix, requestCode: allocatedCode };
        await fsPatchDoc(env, saToken, OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS, requestId, pilotDoc, null, fetcher);
        await fsPatchDoc(env, saToken, OPS_COLLECTIONS.NOTIFICATIONS, notificationId, {
          notificationId,
          dataEnv: 'pilot',
          eventId: requestId,
          type: 'ctv_booking_request',
          kind: 'ctv_booking_request',
          audience: 'internal',
          internalOnly: true,
          requestId,
          shortCode: allocatedCode,
          requestCode: allocatedCode,
          channel,
          title: `[PILOT TEST] ${allocatedCode} · ${isInquiry ? 'Hỏi phòng' : 'Yêu cầu đặt dịch vụ'} · ${hotelName}`,
          message: `${ctvName} gửi yêu cầu mẫu Pilot (${allocatedCode})${routing.assignedSalesEmail ? ` tới ${routing.assignedSalesName}` : ' (Mặc định Founder)'} · ${priceDisplay}.`,
          targetEmail: routing.targetEmail,
          targetRole,
          assignedSalesStaffId: routing.assignedSalesStaffId || '',
          branchCode: routing.branchCode || '',
          actorEmail: ctvEmail,
          actorName: ctvName,
          isRead: false,
          readBy: [],
          linkUrl,
          createdAt: nowIso
        }, null, fetcher).catch(() => null);
      } else {
        return jsonResponse({ ok: false, error: 'FIRESTORE_WRITE_FAILED' }, 502, corsHeaders);
      }
    }

    if (!pilotReplay) {
      await recordRateLimitHit(env.TT_SEC_KV, rlKey, { windowSec: 600 });
    }

    let pilotDeliveryLog = null;
    if (!pilotReplay) {
      const pilotPushActorName = sanitizeNfcNoNetText(body?.ctvName || body?.name || auth.verified?.name || '', 100);
      const dispatchRes = await runBounded3ChannelDispatch(
        dispatchCtvRequest3ChannelNotification(
          env,
          saToken,
          {
            dataEnv: 'pilot',
            config: sysCfg,
            eventKind: 'created',
            eventId: requestId,
            requestId,
            shortCode: pilotDoc.shortCode,
            sourceType: 'ctv',
            pushSourceType: 'ctv',
            serviceTitle: hotelName,
            hotelName,
            checkIn,
            checkOut,
            roomCount: roomsCount,
            summaryText,
            linkedOrderCode: '',
            recipient: {
              uid: routing.assignedSalesUid || '',
              email: routing.targetEmail || '',
              staffId: routing.assignedSalesStaffId || '',
              name: routing.assignedSalesName || '',
              branchCode: routing.branchCode || ''
            },
            includeFounderRole: routing.routedToFounder === true,
            actorEmail: ctvEmail,
            actorName: ctvName,
            pushActorName: pilotPushActorName,
            ctvName: pilotPushActorName,
            nowIso,
            skipBellWrite: true
          },
          { fetcher }
        ),
        waitUntil
      );
      pilotDeliveryLog = {
        ...(dispatchRes?.deliveryLog || {}),
        bell: { channel: 'bell', status: 'written', written: true, idempotent: false, notificationId, at: nowIso }
      };
      await fsPatchDoc(
        env,
        saToken,
        OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS,
        requestId,
        { deliveryLog: pilotDeliveryLog, lastDeliveryLog: pilotDeliveryLog, sourceType: 'CTV', sourceLabel: 'CTV' },
        ['deliveryLog', 'lastDeliveryLog', 'sourceType', 'sourceLabel'],
        fetcher
      ).catch(() => null);
    }

    return jsonResponse({
      ok: true,
      id: requestId,
      requestId,
      legacyRequestId: requestId,
      shortCode: pilotDoc.shortCode,
      shortPrefix: pilotDoc.shortPrefix,
      requestCode: pilotDoc.shortCode,
      idempotentReplay: pilotReplay,
      dataEnv: 'pilot',
      collection: OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS,
      isPilotTest: true,
      sourceType: 'CTV',
      sourceLabel: 'CTV',
      requestKind: intentVal,
      requestCategory: category,
      status: pilotDoc.status,
      ownerTeam: routing.ownerTeam,
      routedToFounder: routing.routedToFounder,
      assignedSalesEmail: routing.assignedSalesEmail,
      assignedSalesName: routing.assignedSalesName,
      assignedSalesStaffId: routing.assignedSalesStaffId || '',
      assignmentStatus: routing.assignmentStatus,
      notificationId,
      bellNotified: true,
      ...(pilotDeliveryLog ? { deliveryLog: pilotDeliveryLog } : {}),
      linkUrl,
      request: sanitizePilotRequestForCtv(pilotDoc),
      createdAt: pilotDoc.createdAt || nowIso
    }, pilotReplay ? 200 : 201, corsHeaders);
  }

  // v6.8.33 (#16): Support Intake ('Muốn Times làm gì cho bạn?') -> TT-XXXXXX + 4 standard fields + 1 bell to 1 owner + SLA
  if (isSupportIntakeAction) {
    const authHdrSup = request.headers.get('Authorization') || '';
    let verifiedUser = null;
    if (authHdrSup.startsWith('Bearer ')) {
      const auth = await verifyStrictFirebaseBearer(request, env, { fetcher, bypassLockCache: true });
      if (!auth.ok) {
        const errHeaders = auth.clearCookieHeader ? { ...corsHeaders, 'Set-Cookie': auth.clearCookieHeader } : corsHeaders;
        return jsonResponse({ ok: false, error: auth.error, message: auth.message || auth.error }, auth.status, errHeaders);
      }
      verifiedUser = auth;
    } else {
      const ts = await verifyTurnstile(body?.turnstileToken, ip, env.TURNSTILE_SECRET_KEY, fetcher);
      if (!ts.ok) {
        return jsonResponse({ ok: false, error: 'TURNSTILE_FAILED' }, 403, corsHeaders);
      }
    }

    const ctvUid = cleanOpsDocId(verifiedUser?.uid || '', 128);
    const ctvEmail = sanitizeOpsText(verifiedUser?.email || body?.ctvEmail || body?.email || '', 160).toLowerCase();
    const senderName = sanitizeNfcNoNetText(body?.name || body?.ctvName || verifiedUser?.verified?.name || ctvEmail || '', 100);
    const senderPhone = normalizeVnPhone(body?.phone || body?.ctvPhone || '');
    const title = sanitizeNfcNoNetText(body?.title || body?.subject || body?.hotelName || '', 160);
    const messageText = sanitizeNfcNoNetText(body?.message || body?.description || body?.notes || body?.summary || '', 2000);
    if (!messageText && !title) {
      return jsonResponse(
        { ok: false, error: 'SUPPORT_MESSAGE_REQUIRED', message: 'Vui lòng nhập nội dung góp ý hoặc yêu cầu hỗ trợ.' },
        400,
        corsHeaders
      );
    }
    if (!verifiedUser && (!senderName || senderPhone.length < 8)) {
      return jsonResponse(
        { ok: false, error: 'INVALID_CONTACT', message: 'Vui lòng nhập tên và số điện thoại hợp lệ.' },
        400,
        corsHeaders
      );
    }

    const saToken = await getGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
    const sysCfg = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
    const dataEnv = sysCfg?.activeDataEnv === 'live' ? 'live' : 'pilot';
    const nowIso = new Date(nowMs).toISOString();

    const supRouting = await resolveAssignedSalesRouting(env, saToken, body, ctvUid, fetcher);
    const ctvAssignedSalesInput = !supRouting.routedToFounder
      ? {
          assignedSalesEmail: supRouting.assignedSalesEmail,
          assignedSalesName: supRouting.assignedSalesName,
          assignedSalesStaffId: supRouting.assignedSalesStaffId
        }
      : '';

    const rawTypeInput = String(body?.typeId || body?.supportType || body?.topic || 'other_support').trim().toLowerCase();
    const rawTypeId = rawTypeInput === 'best_price'
      ? 'better_price'
      : (rawTypeInput === 'web_bug' ? 'report_bug' : (rawTypeInput === 'other' ? 'other_support' : rawTypeInput));
    // M04.3 [4.4]: Strictly route to CTV's assigned supporter if present, else Founder (0 auto-route IT/Product!)
    const slaPlan = resolveSupportSlaAndOwner(rawTypeId, ctvAssignedSalesInput, nowMs);
    const resolvedSupportStaffId = slaPlan.ownerTeam === 'sales'
      ? (slaPlan.assignedSalesStaffId || supRouting.assignedSalesStaffId || '')
      : '';
    const { requestType: supportRequestType, priority: supportPriority } = resolveSupportRequestTypeFromBody(body, rawTypeId);
    // M04.1: 3 independent short prefixes (better_price -> GIA, add_price -> BS, urgent_support / feedback / bug / support -> HT)
    const shortPrefix = resolveCtvRequestShortPrefix({
      typeId: rawTypeId,
      requestType: body?.requestType || supportRequestType,
      topic: body?.topic,
      sourceCollection: 'portal_support_requests'
    });

    const providedSupIdem = cleanOpsDocId(body?.idempotencyKey || body?.clientRequestId || '', 80);
    const legacyCode = cleanOpsDocId(body?.requestCode || '', 24).toUpperCase().startsWith('TT-')
      ? cleanOpsDocId(body.requestCode, 24).toUpperCase()
      : (providedSupIdem || generateSupportRequestCode(nowMs));
    let docId = legacyCode;
    const category = shortPrefix === 'GIA'
      ? CTV_REQUEST_CATEGORIES.ROOM_INQUIRY
      : CTV_REQUEST_CATEGORIES.SUPPORT_FEEDBACK;
    const routedToFounder = slaPlan.ownerTeam === 'founder';
    const counterId = shortCodeCounterDocId(dataEnv, shortPrefix);
    const counterDocName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
    const idemId = providedSupIdem ? submitIdemDocId(dataEnv, providedSupIdem) : '';
    const idemDocName = idemId ? fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, idemId) : '';
    const supDocName = fsDocName(env, 'portal_support_requests', docId);

    let allocatedShortCode = '';
    let idempotentReplay = false;
    let savedSupportDoc = null;
    let notificationId = buildDeterministicNotificationId(docId, slaPlan.recipientKey, 'support_intake');
    let linkUrl = `/KLV?tab=ctv_requests&category=support_feedback&requestId=${encodeURIComponent(docId)}`;

    const buildSupportDocPayload = (targetDocId, shortCodeVal, existingPrev = null) => {
      const notifId = buildDeterministicNotificationId(targetDocId, slaPlan.recipientKey, 'support_intake');
      const lUrl = `/KLV?tab=ctv_requests&category=support_feedback&requestId=${encodeURIComponent(targetDocId)}`;
      notificationId = notifId;
      linkUrl = lUrl;
      return {
        ...(existingPrev && typeof existingPrev === 'object' ? existingPrev : {}),
        id: targetDocId,
        orderId: targetDocId,
        requestId: targetDocId,
        legacyRequestId: existingPrev?.legacyRequestId || targetDocId,
        shortCode: shortCodeVal,
        shortPrefix,
        requestCode: shortCodeVal,
        idempotencyKey: providedSupIdem || targetDocId,
        requestCategory: shortPrefix === 'GIA' ? 'BOOKING' : 'SUPPORT',
        category,
        requestType: shortPrefix === 'GIA' ? 'booking_inquiry' : supportRequestType,
        priority: supportPriority,
        kind: 'support',
        typeId: slaPlan.typeId,
        status: existingPrev?.status || 'NEW',
        statusLabel: existingPrev?.statusLabel || 'Mới nhận',
        dataEnv,
        isPilotTest: dataEnv === 'pilot',
        title: title || `Yêu cầu hỗ trợ (${slaPlan.typeId})`,
        subject: title || `Yêu cầu hỗ trợ (${slaPlan.typeId})`,
        name: senderName,
        ctvName: senderName,
        ctvUid,
        ctvEmail,
        email: ctvEmail,
        phone: senderPhone,
        ctvPhone: senderPhone,
        zalo: sanitizeOpsText(body?.zalo || '', 32),
        hotelName: sanitizeNfcNoNetText(body?.hotelName || '', 160),
        relatedOrderCode: cleanOpsDocId(body?.relatedOrderCode || body?.orderCode || '', 40).toUpperCase(),
        message: messageText,
        notes: messageText,
        summary: messageText,
        pageUrl: sanitizeOpsText(body?.pageUrl || '', 240),
        ownerTeam: slaPlan.ownerTeam,
        ownerLabel: slaPlan.ownerLabel,
        routedToFounder,
        assignedOwnerEmail: slaPlan.assignedOwnerEmail,
        assignedSalesEmail: slaPlan.ownerTeam === 'sales' ? slaPlan.assignedOwnerEmail : '',
        assignedSalesStaffId: resolvedSupportStaffId,
        targetRole: slaPlan.targetRole,
        recipientKey: slaPlan.recipientKey,
        slaMinutes: slaPlan.slaMinutes,
        slaDueAt: slaPlan.slaDueAt,
        claimedByEmail: existingPrev?.claimedByEmail || '',
        claimedByName: existingPrev?.claimedByName || '',
        claimedAt: existingPrev?.claimedAt || '',
        publicReplies: Array.isArray(existingPrev?.publicReplies) ? existingPrev.publicReplies : [],
        internalNotes: Array.isArray(existingPrev?.internalNotes) ? existingPrev.internalNotes : [],
        notificationId: notifId,
        createdAt: existingPrev?.createdAt || nowIso,
        updatedAt: nowIso,
        ipHash
      };
    };

    try {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        const reads = [supDocName, counterDocName];
        if (idemDocName) reads.push(idemDocName);
        const snapMap = await tx.batchGet(reads);
        const existingSup = snapMap.get(supDocName)?.exists ? snapMap.get(supDocName).data : null;
        const existingIdem = idemDocName && snapMap.get(idemDocName)?.exists ? snapMap.get(idemDocName).data : null;

        if (existingIdem && isValidShortRequestCode(existingIdem.shortCode)) {
          idempotentReplay = true;
          allocatedShortCode = String(existingIdem.shortCode).trim().toUpperCase();
          docId = cleanOpsDocId(existingIdem.requestId || docId, 128);
          savedSupportDoc = buildSupportDocPayload(docId, allocatedShortCode, existingSup);
          return;
        }
        if (existingSup && isValidShortRequestCode(existingSup.shortCode || existingSup.requestCode)) {
          idempotentReplay = true;
          allocatedShortCode = String(existingSup.shortCode || existingSup.requestCode).trim().toUpperCase();
          savedSupportDoc = buildSupportDocPayload(docId, allocatedShortCode, existingSup);
          return;
        }

        allocatedShortCode = allocateShortCodeFromCounterSnap(
          tx,
          dataEnv,
          shortPrefix,
          snapMap.get(counterDocName),
          nowIso
        ).shortCode;

        const supportDoc = buildSupportDocPayload(docId, allocatedShortCode, existingSup);
        savedSupportDoc = supportDoc;
        tx.set('portal_support_requests', docId, supportDoc);

        if (idemId) {
          tx.set(OPS_COLLECTIONS.IDEMPOTENCY, idemId, {
            idempotencyKey: providedSupIdem,
            dataEnv,
            requestId: docId,
            shortCode: allocatedShortCode,
            shortPrefix,
            action: 'submit_support_intake',
            createdAt: nowIso
          });
        }

        // Strictly ONE bell notification to ONE single owner (CTV supporter if assigned, else Founder)
        let capturedSupNotif = null;
        writeDeterministicNotificationInTx({ set: (_c, _id, doc) => { capturedSupNotif = doc; } }, {
          dataEnv,
          eventId: docId,
          recipientKey: slaPlan.recipientKey,
          eventType: 'support_intake',
          targetEmail: slaPlan.assignedOwnerEmail,
          targetRole: routedToFounder ? 'founder' : '',
          audience: 'internal',
          internalOnly: true,
          requestId: docId,
          channel: 'web',
          title: `${shortPrefix === 'BS' ? 'Bổ sung bảng giá' : (shortPrefix === 'GIA' ? 'Hỏi giá / Booking' : 'Góp ý & hỗ trợ')} · ${allocatedShortCode}`,
          message: sanitizeNfcNoNetText(`${senderName || 'CTV'}: ${title || messageText}`, 240),
          linkUrl,
          actor: { email: ctvEmail, name: senderName },
          nowIso
        });
        if (capturedSupNotif) {
          tx.set(OPS_COLLECTIONS.NOTIFICATIONS, notificationId, {
            ...capturedSupNotif,
            shortCode: allocatedShortCode,
            requestCode: allocatedShortCode,
            assignedSalesStaffId: resolvedSupportStaffId
          });
        }
      }, { fetcher });
    } catch (txErr) {
      if (txErr?.status === 404 && String(txErr?.message || '').startsWith('FS_BEGIN_TX_FAILED')) {
        const prevIdem = idemId ? await fsGetDoc(env, saToken, OPS_COLLECTIONS.IDEMPOTENCY, idemId, fetcher).catch(() => null) : null;
        const prevSup = await fsGetDoc(env, saToken, 'portal_support_requests', docId, fetcher).catch(() => null);
        if (prevIdem?.data && isValidShortRequestCode(prevIdem.data.shortCode)) {
          idempotentReplay = true;
          allocatedShortCode = String(prevIdem.data.shortCode).trim().toUpperCase();
          docId = cleanOpsDocId(prevIdem.data.requestId || docId, 128);
          savedSupportDoc = buildSupportDocPayload(docId, allocatedShortCode, prevSup?.data || null);
        } else if (prevSup?.data && isValidShortRequestCode(prevSup.data.shortCode || prevSup.data.requestCode)) {
          idempotentReplay = true;
          allocatedShortCode = String(prevSup.data.shortCode || prevSup.data.requestCode).trim().toUpperCase();
          savedSupportDoc = buildSupportDocPayload(docId, allocatedShortCode, prevSup.data);
        } else {
          allocatedShortCode = (await allocateShortCodeFallback(env, saToken, dataEnv, shortPrefix, nowIso, fetcher)).shortCode;
          const supportDoc = buildSupportDocPayload(docId, allocatedShortCode, prevSup?.data || null);
          savedSupportDoc = supportDoc;
          await fsPatchDoc(env, saToken, 'portal_support_requests', docId, supportDoc, null, fetcher);
          if (idemId) {
            await fsPatchDoc(env, saToken, OPS_COLLECTIONS.IDEMPOTENCY, idemId, {
              idempotencyKey: providedSupIdem,
              dataEnv,
              requestId: docId,
              shortCode: allocatedShortCode,
              shortPrefix,
              action: 'submit_support_intake',
              createdAt: nowIso
            }, null, fetcher).catch(() => null);
          }
          await fsPatchDoc(env, saToken, OPS_COLLECTIONS.NOTIFICATIONS, notificationId, {
            notificationId,
            dataEnv,
            eventId: docId,
            type: 'support_intake',
            kind: 'support_intake',
            audience: 'internal',
            internalOnly: true,
            requestId: docId,
            shortCode: allocatedShortCode,
            requestCode: allocatedShortCode,
            channel: 'web',
            title: `${shortPrefix === 'BS' ? 'Bổ sung bảng giá' : (shortPrefix === 'GIA' ? 'Hỏi giá / Booking' : 'Góp ý & hỗ trợ')} · ${allocatedShortCode}`,
            message: sanitizeNfcNoNetText(`${senderName || 'CTV'}: ${title || messageText}`, 240),
            targetEmail: slaPlan.assignedOwnerEmail,
            targetRole: routedToFounder ? 'founder' : '',
            assignedSalesStaffId: resolvedSupportStaffId,
            actorEmail: ctvEmail,
            actorName: senderName,
            isRead: false,
            readBy: [],
            linkUrl,
            createdAt: nowIso
          }, null, fetcher).catch(() => null);
        }
      } else {
        return jsonResponse({ ok: false, error: 'FIRESTORE_WRITE_FAILED' }, 502, corsHeaders);
      }
    }

    if (!idempotentReplay) {
      await recordRateLimitHit(env.TT_SEC_KV, rlKey, { windowSec: 600 });
    }

    const supSource = resolveRequestSourceType(body, { hasAuthenticatedCtv: Boolean(verifiedUser) });
    let supDeliveryLog = null;
    if (!idempotentReplay) {
      const realSupActorName = sanitizeNfcNoNetText(
        supSource.sourceType === 'CTV'
          ? (body?.ctvName || verifiedUser?.verified?.name || body?.name || '')
          : (body?.name || body?.guestName || ''),
        100
      );
      const supHotelName = sanitizeNfcNoNetText(body?.hotelName || title || '', 160);
      const supCheckIn = sanitizeNfcNoNetText(body?.checkIn || body?.fromDate || '', 24);
      const supCheckOut = sanitizeNfcNoNetText(body?.checkOut || body?.toDate || '', 24);
      const supRoomCount = body?.roomsCount ?? body?.roomCount ?? body?.rooms ?? '';
      const dispatchRes = await runBounded3ChannelDispatch(
        dispatchCtvRequest3ChannelNotification(
          env,
          saToken,
          {
            dataEnv,
            config: sysCfg,
            eventKind: 'created',
            eventId: docId,
            requestId: docId,
            shortCode: allocatedShortCode,
            sourceType: supSource.sourceType === 'RETAIL' ? 'guest' : 'ctv',
            pushSourceType: supSource.sourceType === 'RETAIL' ? 'guest' : 'ctv',
            serviceTitle: title || `Yêu cầu hỗ trợ (${slaPlan.typeId})`,
            hotelName: supHotelName,
            checkIn: supCheckIn,
            checkOut: supCheckOut,
            roomCount: supRoomCount,
            summaryText: messageText,
            linkedOrderCode: cleanOpsDocId(body?.relatedOrderCode || body?.orderCode || '', 40).toUpperCase(),
            recipient: {
              uid: supRouting.assignedSalesUid || '',
              email: slaPlan.assignedOwnerEmail || '',
              staffId: resolvedSupportStaffId,
              name: slaPlan.ownerLabel || '',
              branchCode: supRouting.branchCode || ''
            },
            includeFounderRole: routedToFounder,
            actorEmail: ctvEmail,
            actorName: senderName,
            pushActorName: realSupActorName,
            ctvName: supSource.sourceType === 'CTV' ? realSupActorName : '',
            customerName: supSource.sourceType === 'RETAIL' ? realSupActorName : '',
            nowIso,
            skipBellWrite: true
          },
          { fetcher }
        ),
        waitUntil
      );
      supDeliveryLog = {
        ...(dispatchRes?.deliveryLog || {}),
        bell: { channel: 'bell', status: 'written', written: true, idempotent: false, notificationId, at: nowIso }
      };
      await fsPatchDoc(
        env,
        saToken,
        'portal_support_requests',
        docId,
        { deliveryLog: supDeliveryLog, lastDeliveryLog: supDeliveryLog, sourceType: supSource.sourceType, sourceLabel: supSource.sourceLabel },
        ['deliveryLog', 'lastDeliveryLog', 'sourceType', 'sourceLabel'],
        fetcher
      ).catch(() => null);
    }

    return jsonResponse({
      ok: true,
      id: docId,
      requestId: docId,
      legacyRequestId: savedSupportDoc?.legacyRequestId || docId,
      shortCode: allocatedShortCode,
      shortPrefix,
      requestCode: allocatedShortCode,
      idempotentReplay,
      sourceType: supSource.sourceType,
      sourceLabel: supSource.sourceLabel,
      requestCategory: shortPrefix === 'GIA' ? 'BOOKING' : 'SUPPORT',
      requestType: shortPrefix === 'GIA' ? 'booking_inquiry' : supportRequestType,
      category,
      typeId: slaPlan.typeId,
      dataEnv,
      ownerTeam: slaPlan.ownerTeam,
      ownerLabel: slaPlan.ownerLabel,
      routedToFounder,
      assignedOwnerEmail: slaPlan.assignedOwnerEmail,
      assignedSalesStaffId: resolvedSupportStaffId,
      targetRole: slaPlan.targetRole,
      slaMinutes: slaPlan.slaMinutes,
      slaDueAt: slaPlan.slaDueAt,
      notificationId,
      bellNotified: true,
      ...(supDeliveryLog ? { deliveryLog: supDeliveryLog } : {}),
      linkUrl,
      request: projectCtvSafeRequestRecord(savedSupportDoc || {}),
      createdAt: savedSupportDoc?.createdAt || nowIso
    }, idempotentReplay ? 200 : 201, corsHeaders);
  }

  // 2. Verify Turnstile unless caller presents a valid Bearer ID token (or valid active quoteShareToken verified below)
  const authHdr = request.headers.get('Authorization') || '';
  const rawQuoteShareToken = cleanOpsDocId(body?.quoteShareToken || body?.quoteToken || '', 96);
  let jwtPayload = null;
  let preVerifiedQuoteSaToken = '';
  let quoteShareMeta = null;

  if (!authHdr.startsWith('Bearer ')) {
    let bypassTurnstileViaQuote = false;
    if (rawQuoteShareToken && rawQuoteShareToken.length >= 16 && env?.TURNSTILE_SECRET_KEY) {
      try {
        preVerifiedQuoteSaToken = await getGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
        quoteShareMeta = await lookupQuoteShareOwnerServerSide(env, preVerifiedQuoteSaToken, rawQuoteShareToken, fetcher);
        if (quoteShareMeta?.found && !quoteShareMeta.isCustomBrand) {
          bypassTurnstileViaQuote = true;
        }
      } catch (_) {}
    }
    if (!bypassTurnstileViaQuote) {
      const ts = await verifyTurnstile(body?.turnstileToken, ip, env.TURNSTILE_SECRET_KEY, fetcher);
      if (!ts.ok) {
        return jsonResponse({ ok: false, error: 'TURNSTILE_FAILED' }, 403, corsHeaders);
      }
    }
  } else {
    const bearer = authHdr.slice(7).trim();
    if (bearer.split('.').length === 3 && env?.FB_SA_CLIENT_EMAIL && env?.FB_SA_PRIVATE_KEY) {
      const strictRes = await verifyStrictFirebaseBearer(request, env, { fetcher, bypassLockCache: true });
      if (strictRes.ok) {
        jwtPayload = strictRes.verified;
      } else if (strictRes.error === 'ACCOUNT_LOGIN_LOCKED') {
        return jsonResponse(
          { ok: false, error: 'ACCOUNT_LOGIN_LOCKED', message: strictRes.message },
          403,
          strictRes.clearCookieHeader ? { ...corsHeaders, 'Set-Cookie': strictRes.clearCookieHeader } : corsHeaders
        );
      } else {
        // Reject forged 3-part JWTs cleanly with 401
        return jsonResponse({ ok: false, error: strictRes.error || 'INVALID_AUTH_TOKEN', message: strictRes.message || 'Phiên đăng nhập không hợp lệ.' }, 401, corsHeaders);
      }
    }
  }

  const intent = normalizeTicketIntent(body);
  const contactName = sanitizeNfcNoNetText(body?.name || body?.ctvName || body?.guestName || jwtPayload?.name || '', 80);
  const phone = normalizeVnPhone(body?.phone || body?.ctvPhone || '');
  const notes = sanitizeNfcNoNetText(body?.notes || body?.bodyText || body?.description || body?.summary || '', 1500);

  if (intent === 'ROOM_INQUIRY' || intent === 'CONFIRM_BOOKING') {
    const entryPoint = normalizeEntryPoint(body?.entryPoint);
    const channel = normalizeChannel(body?.channel);
    const hotelName = sanitizeNfcNoNetText(body?.hotelName || body?.productTitle || body?.title || '', 160);
    const guestName = sanitizeNfcNoNetText(body?.guestName || '', 120);
    const hasBearer = authHdr.startsWith('Bearer ');

    if (!contactName && !hotelName) {
      return jsonResponse(
        { ok: false, error: 'INVALID_REQUEST', message: 'Vui lòng cung cấp tên liên hệ hoặc thông tin sản phẩm.' },
        400,
        corsHeaders
      );
    }
    if (!hasBearer && phone.length < 8) {
      return jsonResponse(
        { ok: false, error: 'INVALID_CONTACT', message: 'Vui lòng nhập tên và số điện thoại hợp lệ.' },
        400,
        corsHeaders
      );
    }

    const saToken = preVerifiedQuoteSaToken || await getGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
    const sysCfg = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
    const dataEnv = sysCfg?.activeDataEnv === 'live' ? 'live' : 'pilot';

    if (rawQuoteShareToken && !quoteShareMeta) {
      quoteShareMeta = await lookupQuoteShareOwnerServerSide(env, saToken, rawQuoteShareToken, fetcher);
    }

    const nowIso = new Date(nowMs).toISOString();
    const ctvUid = cleanOpsDocId(body?.ctvUid || jwtPayload?.uid || jwtPayload?.sub || '', 128);
    const ctvEmail = sanitizeOpsText(body?.ctvEmail || body?.email || jwtPayload?.email || '', 160).toLowerCase();
    const ctvName = sanitizeNfcNoNetText(body?.ctvName || contactName || ctvEmail, 100);
    const hasAuthenticatedCtv = Boolean(hasBearer || jwtPayload?.uid || jwtPayload?.sub || ctvUid);
    const { sourceType, sourceLabel } = resolveRequestSourceType(body, { hasAuthenticatedCtv });

    const rawBg = cleanOpsDocId(body?.quoteCode || body?.sourceQuoteCode || quoteShareMeta?.quoteCode || '', 32).toUpperCase();
    const quoteCode = /^BG\d{6,}$/.test(rawBg) ? rawBg : '';
    const sourceQuoteCode = cleanOpsDocId(body?.sourceQuoteCode || quoteCode || '', 48).toUpperCase();
    const quoteVersion = Math.max(1, Math.floor(Number(body?.quoteVersion || 1) || 1));
    const cartLines = sanitizeCartLinesArray(body?.cartLines);
    const isLandtourRequest = entryPoint === 'landtour'
      || cartLines.some((l) => String(l?.serviceType || '').toLowerCase() === 'landtour');
    if (isLandtourRequest) {
      let landtoursIndex = null;
      const ltIndexDoc = await fsGetDoc(env, saToken, 'portal_public', 'landtours_index', fetcher).catch(() => null);
      if (ltIndexDoc?.data && typeof ltIndexDoc.data.json === 'string') {
        try {
          const parsedLt = JSON.parse(ltIndexDoc.data.json);
          if (Array.isArray(parsedLt)) landtoursIndex = parsedLt;
        } catch {
          landtoursIndex = null;
        }
      }
      const ltGuard = validateLandtourBookingServerGuard({
        body,
        entryPoint,
        cartLines,
        landtoursIndex
      });
      if (!ltGuard.ok) {
        return jsonResponse(
          {
            ok: false,
            error: ltGuard.error,
            message: ltGuard.message,
            ...(ltGuard.tourId ? { tourId: ltGuard.tourId } : {}),
            ...(ltGuard.blockedDate ? { blockedDate: ltGuard.blockedDate } : {})
          },
          ltGuard.status || 400,
          corsHeaders
        );
      }
    }
    const serviceCount = Math.max(
      cartLines.length,
      Math.min(40, Math.floor(Number(body?.serviceCount ?? (cartLines.length || (hotelName ? 1 : 0))) || 0))
    );

    const providedClientId = cleanOpsDocId(body?.clientRequestId || body?.idempotencyKey || '', 80);
    const orderId = providedClientId || (
      body?.entryPoint || body?.channel || quoteCode
        ? buildBookingRequestIdempotencyId({
            entryPoint,
            quoteCode,
            senderKey: ctvUid || ctvEmail || phone || ipHash,
            itemKey: body?.hotelPublicId || body?.hotelId || hotelName || entryPoint
          })
        : `req_${nowMs}_${Math.random().toString(36).slice(2, 8)}`
    );

    const roomName = sanitizeNfcNoNetText(body?.roomName || '', 160);
    const checkIn = sanitizeNfcNoNetText(body?.checkIn || body?.fromDate || '', 24);
    const checkOut = sanitizeNfcNoNetText(body?.checkOut || body?.toDate || '', 24);
    const useDate = sanitizeNfcNoNetText(body?.useDate || '', 32);
    const stayDates = sanitizeNfcNoNetText(body?.stayDates || '', 64);
    const roomsCount = Math.max(1, Math.min(50, Math.floor(Number(body?.roomsCount ?? body?.roomCount ?? body?.rooms ?? 1) || 1)));
    const nightsCount = Math.max(0, Math.min(90, Math.floor(Number(body?.nightsCount ?? body?.nights ?? 0) || 0)));
    const quotedRoomNights = Math.max(0, Math.floor(Number(body?.quotedRoomNights ?? (roomsCount * nightsCount)) || 0));
    const adults = Math.max(1, Math.min(200, Math.floor(Number(body?.adults || 2) || 2)));
    const children = Math.max(0, Math.min(100, Math.floor(Number(body?.children || 0) || 0)));
    const childAges = sanitizeOpsText(
      Array.isArray(body?.childAges || body?.childrenAges)
        ? (body.childAges || body.childrenAges).join(',')
        : (body?.childAges || ''),
      80
    );

    const { totalVnd, priceDisplay } = formatVndSafe(body?.totalVnd);
    const manualEditDiverged = Boolean(body?.manualEditDiverged === true);
    const structuredSnapshot = body?.structuredSnapshot && typeof body.structuredSnapshot === 'object'
      ? sanitizeSnapshotNoNet(body.structuredSnapshot)
      : null;

    const cleanSummary = sanitizeNfcNoNetText(body?.summary || body?.bodyText || notes || body?.quoteText || '', 2000);
    const cleanQuoteText = sanitizeNfcNoNetText(body?.quoteText || body?.bodyText || '', 3000);
    const ctvCodeVal = sanitizeOpsText(body?.ctvCode || '', 32).toUpperCase();

    const routing = await resolveAssignedSalesRouting(env, saToken, body, ctvUid, fetcher, {
      dataEnv,
      phone,
      customerEmail: ctvEmail || body?.customerEmail || body?.guestEmail || '',
      quoteShareMeta,
      hasAuthenticatedCtv
    });
    const rawStdText = sanitizeNfcNoNetText(body?.standardBodyText || '', 3500);
    const standardBodyText = rawStdText || buildCtvRequestStandardText({
      bodyText: cleanSummary || hotelName || 'Yêu cầu dịch vụ',
      requestId: orderId,
      ctvName: ctvName || contactName,
      ctvCode: ctvCodeVal,
      ctvPhone: phone,
      salesLabel: routing.assignedSalesName || '',
      guestName,
      quoteCode: sourceQuoteCode || quoteCode
    });
    const isInquiry = intent === 'ROOM_INQUIRY';
    const statusLabel = isInquiry ? 'Chờ kiểm phòng' : 'Mới nhận';
    const salesKey = routing.targetEmail || SUPER_ADMIN_EMAIL;
    const notificationId = buildDeterministicNotificationId(orderId, salesKey, 'ctv_booking_request');
    const linkUrl = `/KLV?tab=ctv_requests&requestId=${encodeURIComponent(orderId)}`;
    const ctvId = ctvUid || ctvEmail || phone || '';
    const shortPrefix = resolveCtvRequestShortPrefix({
      typeId: body?.typeId,
      requestType: body?.requestType,
      requestKind: intent,
      entryPoint
    });

    // M34.01: Secure publicTrackToken for RETAIL guests (ONLY SHA-256 hash persisted in Firestore!)
    const freshRawTrackToken = sourceType === 'RETAIL' ? generateRawPublicTrackToken() : '';
    const freshTrackTokenHash = freshRawTrackToken ? await hashTrackToken(freshRawTrackToken) : '';

    const notifTitle = isInquiry
      ? `Hỏi phòng Sales · ${hotelName || 'Dịch vụ'}`
      : `Yêu cầu đặt dịch vụ${quoteCode ? ` · ${quoteCode}` : ''}${hotelName ? ` · ${hotelName}` : ''}`;

    const buildNotifMessage = (channelsArr) => {
      const chLabel = channelsArr.map((c) => c.toUpperCase()).join('/');
      const senderTag = sourceType === 'RETAIL' ? (contactName || 'Khách lẻ') : (ctvName || 'CTV');
      return isInquiry
        ? `${senderTag} hỏi quỹ phòng ${hotelName || ''}${roomName ? ` (${roomName})` : ''}${checkIn && checkOut ? ` · ${checkIn} - ${checkOut}` : ''} [${chLabel}].`
        : `${senderTag} gửi yêu cầu (${entryPoint}) qua ${chLabel}${quoteCode ? ` · mã ${quoteCode}` : ''}${hotelName ? ` · ${hotelName}` : ''} · ${priceDisplay}.`;
    };

    let existingOrder = null;
    let existingNotif = null;
    let allocatedRequestCode = '';
    let channelsUsed = [channel];
    let zaloDeliveryStatus = channel === 'zalo' ? 'opened_client_handoff' : '';
    let persistedCreatedAt = nowIso;
    const ctvZalo = sanitizeOpsText(body?.ctvZalo || body?.zalo || phone, 32);

    const buildOrderAndNotifPayload = (prevOrder, prevNotif, reqCode) => {
      channelsUsed = mergeChannelsUsed(prevOrder?.channelsUsed, channel);
      persistedCreatedAt = prevOrder?.createdAt || nowIso;
      zaloDeliveryStatus = channel === 'zalo'
        ? 'opened_client_handoff'
        : (prevOrder?.zaloDeliveryStatus || '');
      const resolvedRequestCode = reqCode || prevOrder?.shortCode || prevOrder?.requestCode || orderId;
      allocatedRequestCode = resolvedRequestCode;
      const persistedTrackTokenHash = prevOrder?.publicTrackTokenHash || freshTrackTokenHash || '';

      const orderDoc = {
        ...(prevOrder && typeof prevOrder === 'object' ? prevOrder : {}),
        orderId,
        requestId: orderId,
        legacyRequestId: prevOrder?.legacyRequestId || orderId,
        shortCode: resolvedRequestCode,
        shortPrefix,
        requestCode: resolvedRequestCode,
        clientRequestId: providedClientId || orderId,
        idempotencyKey: orderId,
        sourceType: prevOrder?.sourceType || sourceType,
        sourceLabel: prevOrder?.sourceLabel || sourceLabel,
        referralStaffCode: sanitizeOpsText(body?.referralStaffCode || body?.refCode || body?.ref || prevOrder?.referralStaffCode || '', 48),
        quoteShareToken: (quoteShareMeta?.found && !quoteShareMeta.isCustomBrand)
          ? quoteShareMeta.shareToken
          : (prevOrder?.quoteShareToken || ''),
        routingSource: routing.routingSource || prevOrder?.routingSource || '',
        ...(persistedTrackTokenHash ? { publicTrackTokenHash: persistedTrackTokenHash } : {}),
        requestKind: intent,
        intent,
        entryPoint,
        channel,
        lastChannel: channel,
        channelsUsed,
        status: prevOrder?.status || statusLabel,
        quoteCode: quoteCode || prevOrder?.quoteCode || '',
        sourceQuoteCode: sourceQuoteCode || prevOrder?.sourceQuoteCode || quoteCode || prevOrder?.quoteCode || '',
        quoteVersion,
        cartLines: cartLines.length ? cartLines : (Array.isArray(prevOrder?.cartLines) ? prevOrder.cartLines : []),
        serviceCount: serviceCount || Number(prevOrder?.serviceCount || 0) || (cartLines.length || 0),
        standardBodyText: standardBodyText || prevOrder?.standardBodyText || '',
        orderCode: prevOrder?.orderCode || '',
        linkedOpsOrderCode: prevOrder?.linkedOpsOrderCode || '',
        linkedOrderCode: prevOrder?.linkedOrderCode || prevOrder?.linkedOpsOrderCode || '',
        ctvType: sourceType === 'RETAIL' ? 'RETAIL_GUEST' : (ctvUid ? 'REGISTERED' : 'ACCESS_CODE'),
        ctvId,
        ctvUid,
        ctvEmail,
        ctvName,
        ctvPhone: phone,
        ctvZalo: ctvZalo || prevOrder?.ctvZalo || '',
        guestName: guestName || prevOrder?.guestName || '',
        name: contactName || ctvName,
        phone,
        hotelId: sanitizeOpsText(body?.hotelId || body?.hotelPublicId || prevOrder?.hotelId || '', 96),
        hotelPublicId: sanitizeOpsText(body?.hotelPublicId || body?.hotelId || prevOrder?.hotelPublicId || '', 96),
        hotelName: hotelName || prevOrder?.hotelName || '',
        productTitle: hotelName || prevOrder?.productTitle || '',
        roomName: roomName || prevOrder?.roomName || '',
        roomsCount,
        nightsCount,
        quotedRoomNights,
        checkIn: checkIn || prevOrder?.checkIn || '',
        checkOut: checkOut || prevOrder?.checkOut || '',
        useDate: useDate || prevOrder?.useDate || '',
        stayDates: stayDates || prevOrder?.stayDates || '',
        adults,
        children,
        childAges,
        totalVnd,
        priceDisplay,
        manualEditDiverged,
        structuredSnapshot: structuredSnapshot || prevOrder?.structuredSnapshot || null,
        summary: cleanSummary || prevOrder?.summary || '',
        notes: notes || prevOrder?.notes || '',
        quoteText: cleanQuoteText || prevOrder?.quoteText || '',
        ownerTeam: routing.ownerTeam,
        ownerLabel: routing.ownerLabel,
        routedToFounder: routing.routedToFounder,
        assignedSalesEmail: routing.assignedSalesEmail,
        assignedSalesName: routing.assignedSalesName,
        assignedSalesStaffId: routing.assignedSalesStaffId || '',
        assignedSalesUid: routing.assignedSalesUid || '',
        assignmentStatus: routing.assignmentStatus,
        salesOverrideMode: routing.salesOverrideMode,
        branchCode: routing.branchCode || prevOrder?.branchCode || '',
        zaloDeliveryStatus,
        publicReplies: Array.isArray(prevOrder?.publicReplies) ? prevOrder.publicReplies : [],
        internalNotes: Array.isArray(prevOrder?.internalNotes) ? prevOrder.internalNotes : [],
        notificationId,
        requestType: 'booking_inquiry',
        dataEnv,
        isPilotTest: dataEnv === 'pilot',
        createdAt: persistedCreatedAt,
        updatedAt: nowIso,
        ipHash
      };

      const notifExtra = {
        shortCode: resolvedRequestCode,
        requestCode: resolvedRequestCode,
        sourceType: orderDoc.sourceType,
        sourceLabel: orderDoc.sourceLabel,
        eventKind: 'created',
        requestKind: intent,
        entryPoint,
        quoteCode: orderDoc.quoteCode,
        ctvId,
        assignedSalesStaffId: routing.assignedSalesStaffId || '',
        targetStaffId: routing.assignedSalesStaffId || '',
        channelsUsed,
        manualEditDiverged,
        isRead: prevNotif?.isRead === true,
        readBy: Array.isArray(prevNotif?.readBy) ? prevNotif.readBy : [],
        createdAt: prevNotif?.createdAt || nowIso,
        updatedAt: nowIso
      };

      return { orderDoc, notifExtra };
    };

    const shortCounterName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, shortCodeCounterDocId(dataEnv, shortPrefix));

    try {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        const orderName = fsDocName(env, 'portal_orders', orderId);
        const notifName = fsDocName(env, OPS_COLLECTIONS.NOTIFICATIONS, notificationId);
        const snapMap = await tx.batchGet([orderName, notifName, shortCounterName]);
        existingOrder = snapMap.get(orderName)?.exists ? snapMap.get(orderName).data : null;
        existingNotif = snapMap.get(notifName)?.exists ? snapMap.get(notifName).data : null;

        const reqCode = isValidShortRequestCode(existingOrder?.shortCode || existingOrder?.requestCode)
          ? String(existingOrder.shortCode || existingOrder.requestCode).trim().toUpperCase()
          : allocateShortCodeFromCounterSnap(
              tx,
              dataEnv,
              shortPrefix,
              snapMap.get(shortCounterName),
              nowIso
            ).shortCode;

        const { orderDoc, notifExtra } = buildOrderAndNotifPayload(existingOrder, existingNotif, reqCode);
        tx.set('portal_orders', orderId, orderDoc);

        let baseNotif = null;
        writeDeterministicNotificationInTx({ set: (_c, _id, doc) => { baseNotif = doc; } }, {
          dataEnv,
          eventId: orderId,
          recipientKey: salesKey,
          eventType: 'ctv_booking_request',
          targetEmail: routing.targetEmail,
          targetRole: routing.routedToFounder ? 'founder' : '',
          audience: 'internal',
          internalOnly: true,
          orderCode: orderDoc.orderCode || '',
          requestId: orderId,
          channel,
          title: sanitizeNfcNoNetText(notifTitle, 120),
          message: sanitizeNfcNoNetText(buildNotifMessage(channelsUsed), 280),
          linkUrl,
          branchCode: routing.branchCode,
          actor: { email: ctvEmail, name: ctvName || contactName },
          nowIso: notifExtra.createdAt
        });

        if (baseNotif) {
          tx.set(OPS_COLLECTIONS.NOTIFICATIONS, notificationId, {
            ...baseNotif,
            ...notifExtra
          });
        }
      }, { fetcher });
    } catch (txErr) {
      // Graceful fallback ONLY when minimal test mocks do not stub :beginTransaction (HTTP 404)
      if (txErr?.status === 404 && String(txErr?.message || '').startsWith('FS_BEGIN_TX_FAILED')) {
        const prevOrderDoc = await fsGetDoc(env, saToken, 'portal_orders', orderId, fetcher).catch(() => null);
        const prevNotifDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.NOTIFICATIONS, notificationId, fetcher).catch(() => null);
        existingOrder = prevOrderDoc?.data || null;
        existingNotif = prevNotifDoc?.data || null;
        const reqCode = isValidShortRequestCode(existingOrder?.shortCode || existingOrder?.requestCode)
          ? String(existingOrder.shortCode || existingOrder.requestCode).trim().toUpperCase()
          : (await allocateShortCodeFallback(env, saToken, dataEnv, shortPrefix, nowIso, fetcher)).shortCode;
        const { orderDoc, notifExtra } = buildOrderAndNotifPayload(existingOrder, existingNotif, reqCode);
        try {
          await fsPatchDoc(env, saToken, 'portal_orders', orderId, orderDoc, null, fetcher);
        } catch {
          return jsonResponse({ ok: false, error: 'FIRESTORE_WRITE_FAILED' }, 502, corsHeaders);
        }
        const fallbackNotif = {
          notificationId,
          dataEnv,
          eventId: orderId,
          type: 'ctv_booking_request',
          kind: 'ctv_booking_request',
          audience: 'internal',
          internalOnly: true,
          requestId: orderId,
          orderCode: orderDoc.orderCode || '',
          channel,
          title: sanitizeNfcNoNetText(notifTitle, 120),
          message: sanitizeNfcNoNetText(buildNotifMessage(channelsUsed), 280),
          targetEmail: routing.targetEmail,
          targetRole: routing.routedToFounder ? 'founder' : '',
          branchCode: routing.branchCode,
          actorEmail: ctvEmail,
          actorName: ctvName || contactName,
          linkUrl,
          ...notifExtra
        };
        await fsPatchDoc(env, saToken, OPS_COLLECTIONS.NOTIFICATIONS, notificationId, fallbackNotif, null, fetcher).catch(() => null);
      } else {
        return jsonResponse({ ok: false, error: 'FIRESTORE_WRITE_FAILED' }, 502, corsHeaders);
      }
    }

    const idempotentReplay = Boolean(existingOrder);
    const finalShortCode = allocatedRequestCode || existingOrder?.shortCode || existingOrder?.requestCode || orderId;
    if (!idempotentReplay) {
      await recordRateLimitHit(env.TT_SEC_KV, rlKey, { windowSec: 600 });
    }

    // M34.01: Resolve stable publicTrackUrl for RETAIL guests (300s encrypted replay in TT_SEC_KV, 0 plaintext in Firestore!)
    let publicTrackUrl = '';
    let trackLinkAlreadyIssued = false;
    const effectiveSourceType = existingOrder?.sourceType || sourceType;
    const effectiveSourceLabel = existingOrder?.sourceLabel || sourceLabel;
    if (effectiveSourceType === 'RETAIL') {
      if (!idempotentReplay && freshRawTrackToken) {
        publicTrackUrl = buildPublicTrackUrl(finalShortCode, freshRawTrackToken);
        await storeTrackReplayToken(env, {
          orderId,
          clientRequestId: providedClientId || orderId,
          rawToken: freshRawTrackToken,
          requestCode: finalShortCode,
          nowMs
        });
      } else if (idempotentReplay && existingOrder?.publicTrackTokenHash) {
        const replayed = await loadTrackReplayToken(env, {
          orderId,
          clientRequestId: providedClientId,
          expectedHash: existingOrder.publicTrackTokenHash,
          createdAtIso: persistedCreatedAt,
          nowMs
        });
        if (replayed.hit && replayed.trackToken) {
          publicTrackUrl = buildPublicTrackUrl(finalShortCode, replayed.trackToken);
          trackLinkAlreadyIssued = false;
        } else {
          publicTrackUrl = '';
          trackLinkAlreadyIssued = true;
        }
      }
    }

    // M34.01: ALWAYS dispatch 3-channel notification (Email 0-Cc + Bell/Stamp + 0-PII Web Push)
    // for ALL new requests including channel === 'web' and ROOM_INQUIRY (removed CHANNEL_WEB_BELL_ONLY / ROOM_INQUIRY_NO_EMAIL skips!)
    const bridgeSourceType = (quoteShareMeta?.found && !quoteShareMeta.isCustomBrand)
      ? 'quote_share'
      : (effectiveSourceType === 'RETAIL' ? 'guest' : 'ctv');
    const pushSourceType = effectiveSourceType === 'RETAIL' ? 'guest' : 'ctv';
    const realCtvPushName = effectiveSourceType === 'CTV'
      ? sanitizeNfcNoNetText(
          body?.ctvName
          || jwtPayload?.name
          || (body?.name && body.name !== guestName ? body.name : '')
          || '',
          100
        )
      : '';
    const realGuestPushName = effectiveSourceType === 'RETAIL'
      ? sanitizeNfcNoNetText(body?.name || body?.guestName || '', 100)
      : '';
    const hasExplicitRoomCount = body?.roomsCount !== undefined || body?.roomCount !== undefined || body?.rooms !== undefined;
    const pushRoomCount = entryPoint !== 'ticket' && (hasExplicitRoomCount || (checkIn && checkOut))
      ? roomsCount
      : '';
    const pushHotelName = hotelName || (cartLines[0]?.productName || '') || '';
    let deliveryLog = existingOrder?.deliveryLog || null;
    if (!idempotentReplay) {
      const dispatchRes = await runBounded3ChannelDispatch(
        dispatchCtvRequest3ChannelNotification(
          env,
          saToken,
          {
            dataEnv,
            config: sysCfg,
            eventKind: 'created',
            eventId: orderId,
            requestId: orderId,
            shortCode: finalShortCode,
            sourceType: bridgeSourceType,
            pushSourceType,
            serviceTitle: hotelName || roomName || 'Yêu cầu dịch vụ',
            hotelName: pushHotelName,
            checkIn: checkIn || useDate || '',
            checkOut,
            dateRange: (!checkIn && !checkOut) ? stayDates : '',
            roomCount: pushRoomCount,
            summaryText: cleanSummary || buildNotifMessage(channelsUsed),
            linkedOrderCode: existingOrder?.linkedOrderCode || '',
            recipient: {
              uid: routing.assignedSalesUid || '',
              email: routing.targetEmail || '',
              staffId: routing.assignedSalesStaffId || '',
              name: routing.assignedSalesName || '',
              branchCode: routing.branchCode || ''
            },
            includeFounderRole: routing.routedToFounder === true,
            actorEmail: ctvEmail,
            actorName: ctvName || contactName,
            pushActorName: effectiveSourceType === 'RETAIL' ? realGuestPushName : realCtvPushName,
            ctvName: realCtvPushName,
            customerName: realGuestPushName,
            nowIso,
            skipBellWrite: true
          },
          { fetcher }
        ),
        waitUntil
      );
      deliveryLog = {
        ...(dispatchRes?.deliveryLog || {}),
        bell: {
          channel: 'bell',
          status: 'written',
          written: true,
          idempotent: false,
          notificationId,
          at: nowIso
        }
      };
      await fsPatchDoc(
        env,
        saToken,
        'portal_orders',
        orderId,
        { deliveryLog, lastDeliveryLog: deliveryLog, updatedAt: nowIso },
        ['deliveryLog', 'lastDeliveryLog', 'updatedAt'],
        fetcher
      ).catch(() => null);
    }

    let emailDelivery = {
      sent: Boolean(deliveryLog?.email?.sent),
      reason: deliveryLog?.email?.sent ? '' : String(deliveryLog?.email?.status || 'EMAIL_NOT_CONFIGURED'),
      target: deliveryLog?.email?.sent ? String(deliveryLog?.email?.to || routing.emailTarget || '') : ''
    };

    // Preserve legacy GAS/webhook email dispatch fallback ONLY when caller explicitly uses channel='email'
    // and Gmail bridge did not send (e.g., webhook-only test harness)
    if (!emailDelivery.sent && channel === 'email' && resolveConfirmEmailWebhookUrl(env)) {
      const emailRes = await dispatchConfirmBookingEmail(env, {
        to: routing.emailTarget,
        requestId: orderId,
        requestKind: intent,
        entryPoint,
        channel,
        quoteCode,
        quoteVersion,
        hotelName,
        roomName,
        checkIn,
        checkOut,
        useDate,
        roomsCount,
        nightsCount,
        quotedRoomNights,
        totalVnd,
        priceDisplay,
        manualEditDiverged,
        guestName,
        ctvId,
        ctvName,
        ctvEmail,
        ctvPhone: phone,
        assignmentStatus: routing.assignmentStatus,
        assignedSalesEmail: routing.assignedSalesEmail,
        assignedSalesStaffId: routing.assignedSalesStaffId || '',
        subject: `[TimesTravel] Yêu cầu đặt dịch vụ${quoteCode ? ` ${quoteCode}` : ''} - ${hotelName || entryPoint}`,
        textBody: cleanSummary || buildNotifMessage(channelsUsed)
      }, fetcher);
      emailDelivery = {
        sent: Boolean(emailRes.sent),
        reason: emailRes.reason || '',
        target: emailRes.sent ? routing.emailTarget : ''
      };
    }

    return jsonResponse({
      ok: true,
      id: orderId,
      requestId: orderId,
      legacyRequestId: existingOrder?.legacyRequestId || orderId,
      shortCode: finalShortCode,
      shortPrefix,
      requestCode: finalShortCode,
      idempotencyKey: orderId,
      idempotentReplay,
      sourceType: effectiveSourceType,
      sourceLabel: effectiveSourceLabel,
      routingSource: routing.routingSource || '',
      ...(effectiveSourceType === 'RETAIL' ? {
        publicTrackUrl,
        trackUrl: publicTrackUrl,
        trackLinkAlreadyIssued
      } : {}),
      requestKind: intent,
      entryPoint,
      channel,
      channelsUsed,
      status: existingOrder?.status || statusLabel,
      quoteCode: quoteCode || existingOrder?.quoteCode || '',
      sourceQuoteCode: sourceQuoteCode || existingOrder?.sourceQuoteCode || quoteCode || existingOrder?.quoteCode || '',
      cartLines: cartLines.length ? cartLines : (Array.isArray(existingOrder?.cartLines) ? existingOrder.cartLines : []),
      serviceCount: serviceCount || Number(existingOrder?.serviceCount || 0) || 0,
      standardBodyText: standardBodyText || existingOrder?.standardBodyText || '',
      totalVnd,
      priceDisplay,
      manualEditDiverged,
      orderCode: existingOrder?.orderCode || '',
      linkedOpsOrderCode: existingOrder?.linkedOpsOrderCode || '',
      ownerTeam: routing.ownerTeam,
      routedToFounder: routing.routedToFounder,
      assignedSalesEmail: routing.assignedSalesEmail,
      assignedSalesName: routing.assignedSalesName,
      assignedSalesStaffId: routing.assignedSalesStaffId || '',
      assignmentStatus: routing.assignmentStatus,
      notificationId,
      bellNotified: true,
      deliveryLog,
      linkUrl,
      emailDelivery,
      emailSent: emailDelivery.sent,
      emailTarget: emailDelivery.target || '',
      emailReason: emailDelivery.reason,
      zaloDeliveryStatus,
      createdAt: persistedCreatedAt,
      updatedAt: nowIso
    }, idempotentReplay ? 200 : 201, corsHeaders);
  }

  // 3. Legacy support/room_check ticket path (portal_support_requests) — preserved 100% backward compatible
  // v6.11.34 (M04.1 + M04.3 [4.4]): allocates atomic shortCode GIA/HT/BS & routes to supporter or Founder.
  const kind = ['room_check', 'support', 'ctv_enroll'].includes(body?.kind) ? body.kind : 'room_check';
  if (!contactName || phone.length < 8) {
    return jsonResponse({ ok: false, error: 'INVALID_CONTACT', message: 'Vui lòng nhập tên và số điện thoại hợp lệ.' }, 400, corsHeaders);
  }

  await recordRateLimitHit(env.TT_SEC_KV, rlKey, { windowSec: 600 });

  const projectId = env.FB_PROJECT_ID || env.FIREBASE_PROJECT_ID || 'timestravelctv';
  const saToken = await getGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  const legacySysCfg = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
  const activeDataEnv = legacySysCfg?.activeDataEnv === 'live' ? 'live' : 'pilot';
  const docId = cleanOpsDocId(body?.idempotencyKey || body?.clientRequestId || '', 80)
    || `tk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const nowIso = new Date().toISOString();
  const { requestType: legacyReqType, priority: legacyPriority } = kind === 'support'
    ? resolveSupportRequestTypeFromBody(body, body?.typeId || '')
    : { requestType: kind === 'ctv_enroll' ? 'feedback_support' : 'booking_inquiry', priority: 'normal' };
  const legacyShortPrefix = resolveCtvRequestShortPrefix({
    typeId: body?.typeId,
    requestType: legacyReqType,
    topic: body?.topic,
    sourceCollection: 'portal_support_requests'
  });
  const legacyAlloc = await allocateShortCodeFallback(env, saToken, activeDataEnv, legacyShortPrefix, nowIso, fetcher);
  const legacyRouting = resolveCtvRequestAssignee(
    {
      assignedSalesEmail: body?.assignedSalesEmail || body?.supporterEmail || '',
      assignedSalesStaffId: body?.assignedSalesStaffId || body?.referredBySalesStaffId || ''
    },
    { founderEmail: SUPER_ADMIN_EMAIL }
  );

  const record = {
    id: docId,
    orderId: docId,
    requestId: docId,
    legacyRequestId: docId,
    shortCode: legacyAlloc.shortCode,
    shortPrefix: legacyAlloc.shortPrefix,
    requestCode: legacyAlloc.shortCode,
    kind,
    requestType: legacyReqType,
    priority: legacyPriority,
    status: 'NEW',
    dataEnv: activeDataEnv,
    isPilotTest: activeDataEnv === 'pilot',
    ownerTeam: legacyRouting.ownerTeam,
    ownerLabel: legacyRouting.ownerLabel,
    routedToFounder: legacyRouting.routedToFounder,
    assignedOwnerEmail: legacyRouting.assignedOwnerEmail,
    assignedSalesEmail: legacyRouting.ownerTeam === 'sales' ? legacyRouting.assignedOwnerEmail : '',
    assignedSalesStaffId: legacyRouting.ownerTeam === 'sales' ? (legacyRouting.assignedSalesStaffId || '') : '',
    name: contactName,
    ctvName: contactName,
    phone,
    ctvPhone: phone,
    zalo: String(body?.zalo || '').trim().slice(0, 24),
    email: String(body?.email || '').trim().slice(0, 160),
    ctvEmail: String(body?.email || jwtPayload?.email || '').trim().toLowerCase().slice(0, 160),
    ctvUid: cleanOpsDocId(jwtPayload?.uid || jwtPayload?.sub || '', 128),
    hotelPublicId: String(body?.hotelPublicId || '').trim().slice(0, 80),
    hotelName: sanitizeNfcNoNetText(body?.hotelName || '', 160),
    roomName: sanitizeNfcNoNetText(body?.roomName || '', 160),
    checkIn: String(body?.checkIn || '').trim().slice(0, 20),
    checkOut: String(body?.checkOut || '').trim().slice(0, 20),
    rooms: Math.max(1, Math.min(50, Number(body?.rooms || 1) || 1)),
    adults: Math.max(1, Math.min(100, Number(body?.adults || 2) || 2)),
    notes,
    message: notes,
    publicReplies: [],
    internalNotes: [],
    createdAt: nowIso,
    updatedAt: nowIso,
    ipHash
  };

  const fields = {};
  for (const [k, v] of Object.entries(record)) fields[k] = toFirestoreValue(v);

  const fsRes = await fetcher(
    `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/portal_support_requests?documentId=${encodeURIComponent(docId)}`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields })
    }
  );
  if (!fsRes.ok) {
    return jsonResponse({ ok: false, error: 'FIRESTORE_WRITE_FAILED' }, 502, corsHeaders);
  }

  let deliveryLog = null;
  try {
    const legacyRecipientEmail = legacyRouting.ownerTeam === 'sales'
      ? (legacyRouting.assignedOwnerEmail || '')
      : SUPER_ADMIN_EMAIL;
    const legacyServiceTitle = record.hotelName || (kind === 'support' ? 'Yêu cầu hỗ trợ' : 'Yêu cầu kiểm phòng');
    const dispatchRes = await runBounded3ChannelDispatch(
      dispatchCtvRequest3ChannelNotification(
        env,
        saToken,
        {
          dataEnv: activeDataEnv,
          config: legacySysCfg,
          eventKind: 'created',
          eventId: cleanOpsDocId(`${docId}_created`, 64),
          requestId: docId,
          shortCode: legacyAlloc.shortCode,
          sourceType: record.ctvUid ? 'ctv' : 'guest',
          pushSourceType: record.ctvUid ? 'ctv' : 'guest',
          serviceTitle: legacyServiceTitle,
          hotelName: record.hotelName || legacyServiceTitle,
          checkIn: record.checkIn || '',
          checkOut: record.checkOut || '',
          roomCount: record.rooms,
          summaryText: notes || `${contactName} gửi yêu cầu ${legacyServiceTitle}`,
          recipient: {
            email: legacyRecipientEmail,
            staffId: legacyRouting.ownerTeam === 'sales' ? (legacyRouting.assignedSalesStaffId || '') : '',
            name: legacyRouting.ownerLabel || ''
          },
          includeFounderRole: Boolean(legacyRouting.routedToFounder || !legacyRecipientEmail),
          actorEmail: record.ctvEmail || '',
          actorName: contactName,
          pushActorName: contactName,
          ctvName: record.ctvUid ? contactName : '',
          customerName: record.ctvUid ? '' : contactName,
          nowIso
        },
        { fetcher, waitUntil }
      ),
      waitUntil
    );
    deliveryLog = dispatchRes?.deliveryLog || null;
  } catch (_) {}

  return jsonResponse({
    ok: true,
    id: docId,
    requestId: docId,
    legacyRequestId: docId,
    shortCode: legacyAlloc.shortCode,
    shortPrefix: legacyAlloc.shortPrefix,
    requestCode: legacyAlloc.shortCode,
    ownerTeam: legacyRouting.ownerTeam,
    routedToFounder: legacyRouting.routedToFounder,
    assignedSalesStaffId: legacyRouting.ownerTeam === 'sales' ? (legacyRouting.assignedSalesStaffId || '') : '',
    bellNotified: Boolean(deliveryLog?.bell?.written || deliveryLog?.bell?.idempotent || deliveryLog?.stamp?.rev),
    ...(deliveryLog ? { deliveryLog } : {}),
    dataEnv: activeDataEnv,
    request: projectCtvSafeRequestRecord(record),
    createdAt: nowIso
  }, 201, corsHeaders);
}
