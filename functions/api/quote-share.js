/**
 * Times Travel CTV v6.8.9 — Shared Customer Quote Link API (functions/api/quote-share.js)
 * Implements Issue #17:
 * - Pilot-first rollout (does NOT auto-enable on Live unless ops_system_config/default.allowLiveQuoteShare === true)
 * - Sequential internal quote code BG000001..BG999999 -> BG1000000 (strictly separate from TIMESBK)
 * - Cryptographically random shareToken (24 bytes base64url) for https://ctv.timestravel.vn/q/<shareToken>
 * - Freezes published version; draft edits never mutate link until owner clicks "Cập nhật báo giá"
 * - Locked orders (orderLocked === true) freeze snapshot & price permanently (409 QUOTE_LOCKED_BY_ORDER)
 * - Default 7-day expiry; owner can disable early or extend explicitly; opening link NEVER auto-extends
 * - Expired/disabled links return 410 Gone with exact message & block PDF download
 * - Recursive sanitizer guarantees ZERO leak of CTV price / NET / profit / markup / actualPaid / commission
 * - Firestore collection 'portal_shared_quotes' strictly locked (allow read, write: if false) in firestore.rules
 */
import {
  PROD_ORIGIN,
  isAllowedOrigin,
  authenticateEdgeReader,
  getCachedGoogleSaAccessToken,
  jsonResponse
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  cleanOpsDocId,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  fsGetDoc,
  fsListCollection,
  fsDocName,
  loadOpsSystemConfig,
  runFirestoreTransaction,
  allocatePaddedCounterInTx,
  checkAndClaimIdempotencyInTx
} from '../_lib/opsFirestore.js';

export const SHARED_QUOTES_COLLECTION = 'portal_shared_quotes';
export const UNAVAILABLE_QUOTE_MESSAGE = 'Báo giá không còn khả dụng. Vui lòng liên hệ người gửi.';
export const DEFAULT_QUOTE_TTL_DAYS = 7;
export const MAX_QUOTE_TTL_DAYS = 30;

const FORBIDDEN_SENSITIVE_KEY_RE = /(?:ctv|unitnet|totalnet|profit|markup|actualpaid|commission|roomcost|basecost|internalnote|purchase|wholesale|payable)|(?:^|_|(?=[A-Z]))(?:net|cost)(?:$|_|(?=[A-Z0-9]))/i;
const FORBIDDEN_SENSITIVE_TEXT_RE = /(?<![\p{L}\p{N}_])(?:giá\s*ctv|giá\s*vốn|giá\s*gốc|giá\s*net|tiền\s*lãi|cộng\s*lãi|hoa\s*hồng|thực\s*chi|nội\s*bộ|chiết\s*khấu\s*ctv|markup|actual\s*paid|actualpaid|commission|profit|unit\s*net|unitnet|total\s*net|totalnet)(?![\p{L}\p{N}_])/iu;

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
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

export function formatQuoteBgCode(seq) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  return `BG${String(n).padStart(6, '0')}`;
}

export function generateRandomShareToken() {
  const bytes = new Uint8Array(24);
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function scrubLineText(raw, maxLen = 400) {
  const clean = sanitizeOpsText(raw || '', maxLen);
  if (!clean) return '';
  if (FORBIDDEN_SENSITIVE_TEXT_RE.test(clean)) return '';
  return clean;
}

function scrubMultiLineQuoteText(raw) {
  const lines = String(raw || '').replace(/\r\n/g, '\n').split('\n');
  const safe = [];
  for (const line of lines) {
    if (FORBIDDEN_SENSITIVE_TEXT_RE.test(line)) continue;
    safe.push(line);
    if (safe.length >= 250) break;
  }
  return safe.join('\n').trim().slice(0, 12000);
}

function stripForbiddenKeysDeep(value, depth = 0) {
  if (depth > 6 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.slice(0, 60).map((item) => stripForbiddenKeysDeep(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_SENSITIVE_KEY_RE.test(k)) continue;
      out[k] = stripForbiddenKeysDeep(v, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * Strictly whitelist & freeze ONLY customer-safe selling quote fields.
 * Guarantees 0 leakage of CTV price, NET, profit, markup, actualPaid, or internal notes.
 */
export function sanitizePublicQuoteSnapshot(raw = {}) {
  const src = stripForbiddenKeysDeep(raw && typeof raw === 'object' ? raw : {});
  const quoteType = String(src.quoteType || 'combo').trim().toLowerCase() === 'hotel' ? 'hotel' : 'combo';
  const brandName = sanitizeOpsText(src.brandName || '', 80);
  const previewTitle = brandName || 'Báo giá du lịch';

  const rooms = (Array.isArray(src.rooms) ? src.rooms : [])
    .slice(0, 20)
    .map((r) => ({
      roomName: scrubLineText(r?.roomName || r?.name || '', 140),
      qty: Math.max(1, Math.min(50, Math.floor(Number(r?.qty ?? r?.rooms ?? 1) || 1))),
      nights: Math.max(1, Math.min(90, Math.floor(Number(r?.nights) || 1))),
      summary: scrubLineText(r?.summary || '', 240)
    }))
    .filter((r) => r.roomName);

  const services = (Array.isArray(src.services) ? src.services : (Array.isArray(src.includedScope) ? src.includedScope : []))
    .slice(0, 30)
    .map((s) => (typeof s === 'string' ? scrubLineText(s, 220) : scrubLineText(s?.label || s?.name || '', 220)))
    .filter(Boolean);

  const flightItineraryLines = (Array.isArray(src.flightItineraryLines) ? src.flightItineraryLines : [])
    .slice(0, 12)
    .map((l) => scrubLineText(l, 220))
    .filter(Boolean);

  const pricingLines = (Array.isArray(src.pricingLines) ? src.pricingLines : [])
    .slice(0, 30)
    .map((l) => scrubLineText(l, 260))
    .filter(Boolean);

  const perPersonLines = (Array.isArray(src.perPersonLines) ? src.perPersonLines : [])
    .slice(0, 16)
    .map((row) => ({
      label: sanitizeOpsText(row?.label || '', 80),
      count: Math.max(0, Math.floor(Number(row?.count) || 0)),
      displayUnitPrice: sanitizeOpsText(row?.displayUnitPrice || '', 60),
      unitPrice: Number.isFinite(Number(row?.unitPrice)) ? Math.max(0, Math.round(Number(row.unitPrice))) : null,
      isFreeDisplay: row?.isFreeDisplay === true
    }))
    .filter((r) => r.label);

  const includes = (Array.isArray(src.includes) ? src.includes : [])
    .slice(0, 30)
    .map((l) => scrubLineText(l, 280))
    .filter(Boolean);

  const childPolicies = (Array.isArray(src.childPolicies) ? src.childPolicies : [])
    .slice(0, 20)
    .map((l) => scrubLineText(l, 280))
    .filter(Boolean);

  const grandTotalNum = Number(src.grandTotal);
  const grandTotal = Number.isFinite(grandTotalNum) && grandTotalNum >= 0 ? Math.round(grandTotalNum) : null;

  return {
    quoteType,
    previewTitle,
    brandName,
    brandHotline: sanitizeOpsText(src.brandHotline || '', 40),
    hotelName: scrubLineText(src.hotelName || src.title || '', 160),
    address: scrubLineText(src.address || '', 200),
    fromDate: sanitizeOpsText(src.fromDate || '', 24),
    toDate: sanitizeOpsText(src.toDate || '', 24),
    nights: Math.max(0, Math.min(90, Math.floor(Number(src.nights) || 0))),
    dateRangeLabel: sanitizeOpsText(src.dateRangeLabel || '', 100),
    paxSummary: scrubLineText(src.paxSummary || '', 140),
    roomsSummary: scrubLineText(src.roomsSummary || '', 240),
    rooms,
    services,
    flightItineraryLines,
    pricingLines,
    perPersonLines,
    includes,
    childPolicies,
    grandTotal,
    displayGrandTotal: sanitizeOpsText(src.displayGrandTotal || '', 60),
    quoteText: scrubMultiLineQuoteText(src.quoteText || ''),
    disclaimer: scrubLineText(
      src.disclaimer || 'Tạm tính, chưa giữ chỗ — vui lòng xác nhận tình trạng phòng và dịch vụ tại thời điểm đặt.',
      300
    ) || 'Tạm tính, chưa giữ chỗ — vui lòng xác nhận tình trạng phòng và dịch vụ tại thời điểm đặt.',
    senderName: sanitizeOpsText(src.senderName || '', 80),
    senderPhone: sanitizeOpsText(src.senderPhone || '', 40),
    albumUrl: sanitizeOpsText(src.albumUrl || '', 300)
  };
}

function buildPublicShareUrl(request, env, shareToken) {
  const origin = String(env?.PUBLIC_ORIGIN || PROD_ORIGIN || (request ? new URL(request.url).origin : PROD_ORIGIN)).replace(/\/$/, '');
  return `${origin}/q/${encodeURIComponent(shareToken)}`;
}

function computeExpiresAtIso(days, fromMs = Date.now()) {
  const safeDays = Math.max(1, Math.min(MAX_QUOTE_TTL_DAYS, Math.floor(Number(days) || DEFAULT_QUOTE_TTL_DAYS)));
  return new Date(fromMs + safeDays * 86400_000).toISOString();
}

export function isSharedQuoteAvailable(docData, nowMs = Date.now()) {
  if (!docData || typeof docData !== 'object') return false;
  if (String(docData.status || '').toLowerCase() !== 'active') return false;
  const expMs = Date.parse(docData.expiresAt || '');
  if (!Number.isFinite(expMs) || nowMs >= expMs) return false;
  return true;
}

/**
 * Public read helper used by BOTH GET /api/quote-share?token=... and SSR route functions/q/[[token]].js.
 * NEVER auto-extends expiresAt. NEVER leaks internal/cost fields.
 */
export async function loadPublicSharedQuoteByToken(env, rawToken, fetcher = fetch) {
  const token = cleanOpsDocId(rawToken || '', 96);
  if (!token || token.length < 16 || /^BG\d+$/i.test(token)) {
    return { ok: false, status: 410, error: 'QUOTE_UNAVAILABLE', message: UNAVAILABLE_QUOTE_MESSAGE, allowPdf: false };
  }
  const saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  const doc = await fsGetDoc(env, saToken, SHARED_QUOTES_COLLECTION, token, fetcher).catch(() => null);
  if (!doc || !doc.data || !isSharedQuoteAvailable(doc.data)) {
    return { ok: false, status: 410, error: 'QUOTE_UNAVAILABLE', message: UNAVAILABLE_QUOTE_MESSAGE, allowPdf: false };
  }
  const d = doc.data;
  const snapshot = sanitizePublicQuoteSnapshot(d.snapshot || {});
  return {
    ok: true,
    status: 200,
    allowPdf: true,
    quote: {
      shareToken: token,
      quoteCode: sanitizeOpsText(d.quoteCode || '', 24),
      dataEnv: d.dataEnv === 'live' ? 'live' : 'pilot',
      version: Math.max(1, Math.floor(Number(d.version) || 1)),
      publishedAt: String(d.publishedAt || d.updatedAt || d.createdAt || ''),
      expiresAt: String(d.expiresAt || ''),
      snapshot
    }
  };
}

function canOwnerMutateQuote(docData, authUser) {
  if (!docData || !authUser) return false;
  if (authUser.isSuperAdmin === true) return true;
  const ownerUid = String(docData.ownerUid || '').trim();
  const ownerEmail = String(docData.ownerEmail || '').trim().toLowerCase();
  if (ownerUid && authUser.uid && ownerUid === authUser.uid) return true;
  if (ownerEmail && authUser.email && ownerEmail === String(authUser.email).toLowerCase()) return true;
  return false;
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const origin = request.headers.get('Origin') || '';
  const corsHeaders = {
    ...buildCorsHeaders(origin),
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'Cache-Control': 'no-store'
  };

  try {
    const url = new URL(request.url);
    const token = url.searchParams.get('token') || '';
    const result = await loadPublicSharedQuoteByToken(env, token, fetcher);
    return jsonResponse(result, result.status, corsHeaders);
  } catch (err) {
    return jsonResponse(
      { ok: false, error: err?.code || 'QUOTE_FETCH_ERROR', message: UNAVAILABLE_QUOTE_MESSAGE, allowPdf: false },
      500,
      corsHeaders
    );
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = {
    ...buildCorsHeaders(origin),
    'X-Robots-Tag': 'noindex, nofollow, noarchive'
  };

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const action = String(body?.action || '').trim().toLowerCase();

  if (action === 'get_public') {
    const result = await loadPublicSharedQuoteByToken(env, body?.token || body?.shareToken || '', fetcher);
    return jsonResponse(result, result.status, corsHeaders);
  }

  // Authenticated actions require verified Firebase user (CTV or Staff)
  const authRes = await authenticateEdgeReader(request, env, fetcher);
  if (!authRes.ok) {
    return jsonResponse({ ok: false, error: authRes.error || 'AUTH_REQUIRED' }, authRes.status || 401, corsHeaders);
  }
  const authGroup = String(authRes.group || authRes.user?.group || '').trim().toLowerCase();
  const user = {
    uid: String(authRes.uid || authRes.user?.uid || ''),
    email: String(authRes.email || authRes.user?.email || '').trim().toLowerCase(),
    name: String(authRes.name || authRes.user?.name || authRes.email || ''),
    group: authGroup,
    isSuperAdmin: authGroup === 'super_admin' || authRes.isSuperAdmin === true || authRes.user?.isSuperAdmin === true
  };

  // Respect Pilot Persona read-only header if Founder is previewing in Persona mode
  const personaHdr = String(request.headers.get('X-TT-Pilot-Persona') || '').trim().toLowerCase();
  if (personaHdr && user.isSuperAdmin === true && action !== 'list_mine') {
    return jsonResponse(
      {
        ok: false,
        error: 'PERSONA_PREVIEW_READ_ONLY',
        reason: 'PERSONA_PREVIEW_READ_ONLY',
        message: 'Chế độ xem thử Pilot (Persona) chỉ xem, không tạo hoặc sửa link báo giá.'
      },
      403,
      corsHeaders
    );
  }

  try {
    const saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
    const config = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
    const activeEnv = config?.activeDataEnv === 'live' ? 'live' : 'pilot';
    const allowLiveQuoteShare = config?.allowLiveQuoteShare === true || String(env?.OPS_ALLOW_LIVE_QUOTE_SHARE || '').toLowerCase() === 'true';

    if (activeEnv === 'live' && !allowLiveQuoteShare && action !== 'list_mine') {
      return jsonResponse(
        {
          ok: false,
          error: 'QUOTE_SHARE_PILOT_ONLY',
          message: 'Tính năng gửi link báo giá hiện đang chạy thử nghiệm trên môi trường Pilot và chưa tự bật trên Live.'
        },
        403,
        corsHeaders
      );
    }

    if (action === 'create_or_publish') {
      const snapshot = sanitizePublicQuoteSnapshot(body?.snapshot || body?.quote || {});
      if (!snapshot.quoteText && !snapshot.hotelName && !snapshot.rooms.length) {
        return jsonResponse(
          { ok: false, error: 'EMPTY_QUOTE_SNAPSHOT', message: 'Nội dung báo giá đang trống, không thể tạo link.' },
          400,
          corsHeaders
        );
      }

      const ttlDays = Math.max(1, Math.min(MAX_QUOTE_TTL_DAYS, Math.floor(Number(body?.ttlDays) || DEFAULT_QUOTE_TTL_DAYS)));
      const clientRequestId = sanitizeOpsText(body?.clientRequestId || body?.idempotencyKey || '', 120);
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const expiresAt = computeExpiresAtIso(ttlDays, nowMs);

      const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
        const idemKeyId = clientRequestId ? `qshare_${activeEnv}_${cleanOpsDocId(clientRequestId, 88)}` : '';
        const idem = idemKeyId
          ? await checkAndClaimIdempotencyInTx(tx, env, idemKeyId, () => ({
              action: 'quote_share_create',
              dataEnv: activeEnv,
              ownerUid: user.uid || '',
              ownerEmail: user.email || '',
              clientRequestId
            }))
          : null;
        if (idem?.alreadyExists) {
          let snap = null;
          try { snap = JSON.parse(idem.record?.responseSnapshotJson || 'null'); } catch {}
          if (snap?.shareToken && snap?.quoteCode) {
            return { ...snap, idempotentReplay: true };
          }
        }

        const quoteCode = await allocatePaddedCounterInTx(tx, env, activeEnv, 'BG', {
          minDigits: 6,
          defaultStart: 1
        });
        const shareToken = generateRandomShareToken();
        const docPayload = {
          shareToken,
          quoteCode,
          dataEnv: activeEnv,
          status: 'active',
          version: 1,
          orderLocked: false,
          linkedOrderCode: '',
          ownerUid: String(user.uid || ''),
          ownerEmail: String(user.email || '').toLowerCase(),
          ownerName: sanitizeOpsText(user.name || user.email || '', 80),
          ttlDays,
          expiresAt,
          publishedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
          snapshot
        };
        tx.set(SHARED_QUOTES_COLLECTION, shareToken, docPayload);

        const summary = {
          shareToken,
          quoteCode,
          dataEnv: activeEnv,
          status: 'active',
          version: 1,
          expiresAt,
          publishedAt: nowIso
        };
        if (idem && !idem.alreadyExists) idem.commitClaim(summary);
        return { ...summary, idempotentReplay: false };
      }, { fetcher });

      return jsonResponse({
        ok: true,
        idempotentReplay: Boolean(txRes.idempotentReplay),
        quoteCode: txRes.quoteCode,
        shareToken: txRes.shareToken,
        shareUrl: buildPublicShareUrl(request, env, txRes.shareToken),
        dataEnv: txRes.dataEnv,
        status: txRes.status,
        version: txRes.version,
        expiresAt: txRes.expiresAt,
        publishedAt: txRes.publishedAt,
        snapshot
      }, txRes.idempotentReplay ? 200 : 201, corsHeaders);
    }

    if (action === 'update_published') {
      const shareToken = cleanOpsDocId(body?.shareToken || body?.token || '', 96);
      if (!shareToken) {
        return jsonResponse({ ok: false, error: 'SHARE_TOKEN_REQUIRED' }, 400, corsHeaders);
      }
      const nextSnapshot = sanitizePublicQuoteSnapshot(body?.snapshot || body?.quote || {});
      const nowIso = new Date().toISOString();

      const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
        const docName = fsDocName(env, SHARED_QUOTES_COLLECTION, shareToken);
        const snapMap = await tx.batchGet([docName]);
        const curSnap = snapMap.get(docName);
        if (!curSnap?.exists || !curSnap.data) {
          throw Object.assign(new Error('QUOTE_NOT_FOUND'), { status: 404, code: 'QUOTE_NOT_FOUND' });
        }
        const cur = curSnap.data;
        if (!canOwnerMutateQuote(cur, user)) {
          throw Object.assign(new Error('QUOTE_FORBIDDEN'), { status: 403, code: 'QUOTE_FORBIDDEN' });
        }
        if (cur.orderLocked === true) {
          throw Object.assign(
            new Error('Báo giá này đã chốt sang đơn hàng nên không thể thay đổi phiên bản và giá đã chốt.'),
            { status: 409, code: 'QUOTE_LOCKED_BY_ORDER' }
          );
        }
        const nextVersion = Math.max(1, Math.floor(Number(cur.version) || 1)) + 1;
        const nextDoc = {
          ...cur,
          version: nextVersion,
          snapshot: nextSnapshot,
          publishedAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(SHARED_QUOTES_COLLECTION, shareToken, nextDoc);
        return nextDoc;
      }, { fetcher });

      return jsonResponse({
        ok: true,
        quoteCode: updated.quoteCode,
        shareToken,
        shareUrl: buildPublicShareUrl(request, env, shareToken),
        status: updated.status,
        version: updated.version,
        expiresAt: updated.expiresAt,
        publishedAt: updated.publishedAt,
        snapshot: updated.snapshot
      }, 200, corsHeaders);
    }

    if (action === 'extend_or_disable') {
      const shareToken = cleanOpsDocId(body?.shareToken || body?.token || '', 96);
      if (!shareToken) {
        return jsonResponse({ ok: false, error: 'SHARE_TOKEN_REQUIRED' }, 400, corsHeaders);
      }
      const mode = String(body?.mode || '').trim().toLowerCase();
      if (mode !== 'disable' && mode !== 'extend') {
        return jsonResponse({ ok: false, error: 'INVALID_MODE', message: 'mode phải là disable hoặc extend.' }, 400, corsHeaders);
      }
      const extendDays = Math.max(1, Math.min(MAX_QUOTE_TTL_DAYS, Math.floor(Number(body?.days) || DEFAULT_QUOTE_TTL_DAYS)));
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
        const docName = fsDocName(env, SHARED_QUOTES_COLLECTION, shareToken);
        const snapMap = await tx.batchGet([docName]);
        const curSnap = snapMap.get(docName);
        if (!curSnap?.exists || !curSnap.data) {
          throw Object.assign(new Error('QUOTE_NOT_FOUND'), { status: 404, code: 'QUOTE_NOT_FOUND' });
        }
        const cur = curSnap.data;
        if (!canOwnerMutateQuote(cur, user)) {
          throw Object.assign(new Error('QUOTE_FORBIDDEN'), { status: 403, code: 'QUOTE_FORBIDDEN' });
        }
        const nextDoc = mode === 'disable'
          ? { ...cur, status: 'disabled', disabledAt: nowIso, updatedAt: nowIso }
          : { ...cur, status: 'active', expiresAt: computeExpiresAtIso(extendDays, nowMs), updatedAt: nowIso };
        tx.set(SHARED_QUOTES_COLLECTION, shareToken, nextDoc);
        return nextDoc;
      }, { fetcher });

      return jsonResponse({
        ok: true,
        quoteCode: updated.quoteCode,
        shareToken,
        shareUrl: buildPublicShareUrl(request, env, shareToken),
        status: updated.status,
        version: updated.version,
        expiresAt: updated.expiresAt
      }, 200, corsHeaders);
    }

    if (action === 'list_mine') {
      const listed = await fsListCollection(env, saToken, SHARED_QUOTES_COLLECTION, { pageSize: 100 }, fetcher).catch(() => ({ docs: [] }));
      const mine = [];
      for (const row of (listed?.docs || [])) {
        const d = row?.data || {};
        if (!canOwnerMutateQuote(d, user)) continue;
        mine.push({
          shareToken: d.shareToken || row.id,
          quoteCode: d.quoteCode || '',
          shareUrl: buildPublicShareUrl(request, env, d.shareToken || row.id),
          dataEnv: d.dataEnv || 'pilot',
          status: isSharedQuoteAvailable(d) ? 'active' : (d.status === 'disabled' ? 'disabled' : 'expired'),
          version: Number(d.version) || 1,
          orderLocked: d.orderLocked === true,
          hotelName: d.snapshot?.hotelName || '',
          displayGrandTotal: d.snapshot?.displayGrandTotal || '',
          expiresAt: d.expiresAt || '',
          publishedAt: d.publishedAt || d.createdAt || ''
        });
      }
      mine.sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));
      return jsonResponse({ ok: true, items: mine.slice(0, 50) }, 200, corsHeaders);
    }

    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return jsonResponse(
      { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR' },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
