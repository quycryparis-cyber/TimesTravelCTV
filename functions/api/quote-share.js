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
  sha256HexEdge,
  timingSafeEqualStr,
  getClientIp,
  checkRateLimit,
  recordRateLimitHit,
  jsonResponse
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  buildLookupIndexDocId,
  cleanOpsDocId,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  resolveOpsActor,
  fsGetDoc,
  fsListCollection,
  fsDocName,
  loadOpsSystemConfig,
  runFirestoreTransaction,
  allocatePaddedCounterInTx,
  checkAndClaimIdempotencyInTx
} from '../_lib/opsFirestore.js';

export const SHARED_QUOTES_COLLECTION = 'portal_shared_quotes';
export const CTV_PROFILES_COLLECTION = 'portal_ctv_profiles';
export const UNAVAILABLE_QUOTE_MESSAGE = 'Báo giá không còn khả dụng. Vui lòng liên hệ người gửi.';
export const DEFAULT_QUOTE_TTL_DAYS = 7;
export const MAX_QUOTE_TTL_DAYS = 30;
const BRAND_LOGO_MAX_BYTES = 250 * 1024;
const ALLOWED_BRAND_LOGO_RE = /^data:image\/(png|webp|jpeg|jpg|svg\+xml);(base64|utf8|charset=utf-8),([\s\S]+)$/i;
const SVG_UNSAFE_RE = /<script\b|<iframe\b|<object\b|<embed\b|<foreignObject\b|\bon[a-z]+\s*=|javascript\s*:/i;

const FORBIDDEN_SENSITIVE_KEY_RE = /(?:ctv|unitnet|totalnet|profit|markup|actualpaid|commission|roomcost|basecost|internalnote|accountingnote|hasaccountingnote|accounting_note|has_accounting_note|purchase|wholesale|payable)|(?:^|_|(?=[A-Z]))(?:net|cost)(?:$|_|(?=[A-Z0-9]))/i;
const FORBIDDEN_SENSITIVE_TEXT_RE = /(?<![\p{L}\p{N}_])(?:giá\s*ctv|giá\s*vốn|giá\s*gốc|giá\s*net|tiền\s*lãi|cộng\s*lãi|hoa\s*hồng|thực\s*chi|nội\s*bộ|ghi\s*chú\s*(?:cho\s*)?kế\s*toán|accounting\s*note|accountingnote|chiết\s*khấu\s*ctv|commitment|commit\s*20\d\d|quỹ\s*ôm|quy\s*om|ctkm|markup|actual\s*paid|actualpaid|commission|profit|unit\s*net|unitnet|total\s*net|totalnet)(?![\p{L}\p{N}_])/iu;
const QUOTE_ADVISORY_LINE_RE = /^\s*(?:tư\s*vấn\s*(?:và|&)\s*đặt\s*dịch\s*vụ|liên\s*hệ\s*tư\s*vấn|hotline\s*(?:\/|&)?\s*zalo|zalo\s*\/\s*hotline|điện\s*thoại\s*liên\s*hệ|sđt\s*liên\s*hệ)\s*[:：\-]/iu;
const QUOTE_PHONE_INLINE_RE = /(?:\+?\s*84[\s.\-()]*(?:\(0\)[\s.\-]*)?[1-9](?:[\s.\-]*\d){7,9}|(?<![\d.,:/-])0[1-9](?:[\s.\-]*\d){8,9}(?![\dđ₫%])|(?<![\d.,:/-])1[89]00[\s.\-]*\d{4,6}(?![\dđ₫%]))/giu;
const QUOTE_CONTACT_PREFIX_RE = /(?:hotline|zalo|sđt|đt|tel|phone|liên\s*hệ|tư\s*vấn\s*(?:và|&)\s*đặt\s*dịch\s*vụ)\s*[:：\-]?\s*$/iu;

function stripTimesTravelIdentityServer(raw) {
  return String(raw ?? '')
    .replace(/https?:\/\/(?:[\w-]+\.)*timestravel\.vn\S*/gi, '')
    .replace(/\b(?:ctv\.)?timestravel\.vn\b/gi, '')
    .replace(/times\s*travel/gi, '')
    .replace(/du\s*lịch\s*nâng\s*tầm\s*trải\s*nghiệm/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s·\-–—|:,]+|[\s·\-–—|:,]+$/g, '')
    .trim();
}

export function sanitizeBrandLogoDataUrlServer(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = ALLOWED_BRAND_LOGO_RE.exec(s);
  if (!m) return '';
  const subtype = m[1].toLowerCase();
  const enc = m[2].toLowerCase();
  const payload = m[3];
  if (enc === 'base64') {
    const clean = payload.replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/=]+$/.test(clean)) return '';
    const pad = clean.endsWith('==') ? 2 : (clean.endsWith('=') ? 1 : 0);
    const bytes = Math.max(0, Math.floor((clean.length * 3) / 4) - pad);
    if (bytes <= 0 || bytes > BRAND_LOGO_MAX_BYTES) return '';
    if (subtype === 'svg+xml') {
      try {
        const decoded = atob(clean);
        if (!/<svg[\s>]/i.test(decoded) || SVG_UNSAFE_RE.test(decoded)) return '';
      } catch {
        return '';
      }
    }
    return `data:image/${subtype};base64,${clean}`;
  }
  if (subtype !== 'svg+xml') return '';
  let decoded = '';
  try { decoded = decodeURIComponent(payload); } catch { decoded = payload; }
  if (!/<svg[\s>]/i.test(decoded) || SVG_UNSAFE_RE.test(decoded)) return '';
  if (new TextEncoder().encode(decoded).length > BRAND_LOGO_MAX_BYTES) return '';
  return s;
}

function sanitizeCustomBrandContacts(rawContacts = null, fallbackContact = '') {
  const src = rawContacts && typeof rawContacts === 'object' ? rawContacts : {};
  const cleanField = (val, maxLen = 100) => {
    const s = stripTimesTravelIdentityServer(sanitizeOpsText(val || '', maxLen)).replace(/\n+/g, ' ').trim();
    if (!s || FORBIDDEN_SENSITIVE_TEXT_RE.test(s)) return '';
    return s;
  };
  const phone = cleanField(src.phone || src.contactPhone || '', 48);
  const zalo = cleanField(src.zalo || src.contactZalo || '', 64);
  const website = cleanField(src.website || src.contactWebsite || '', 120);
  const email = cleanField(src.email || src.contactEmail || '', 120);
  const out = {};
  if (phone) out.phone = phone;
  if (zalo) out.zalo = zalo;
  if (website) out.website = website;
  if (email) out.email = email;
  const legacyFooter = Object.keys(out).length === 0
    ? stripTimesTravelIdentityServer(scrubLineText(fallbackContact || '', 180))
    : '';
  return { contacts: out, legacyFooter };
}

export function stripPhonesFromQuoteText(raw) {
  const input = String(raw ?? '').replace(/\r\n/g, '\n');
  if (!input) return '';
  const out = [];
  for (const rawLine of input.split('\n')) {
    if (QUOTE_ADVISORY_LINE_RE.test(rawLine)) continue;
    let line = rawLine.replace(QUOTE_PHONE_INLINE_RE, ' ');
    if (line !== rawLine) {
      line = line
        .replace(/\b(?:hotline|zalo|sđt|điện\s*thoại|tel|phone|tư\s*vấn\s*(?:và|&)\s*đặt\s*dịch\s*vụ)\s*[:：\-]?\s*(?:[·|•/\-]\s*)*/giu, '')
        .replace(/\s*[·|•\-]\s*(?=$)/gu, '')
        .replace(/^\s*[·|•\-:/]+\s*/gu, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      if (!line || QUOTE_CONTACT_PREFIX_RE.test(line)) continue;
    }
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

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
  const clean = stripPhonesFromQuoteText(sanitizeOpsText(raw || '', maxLen)).replace(/\n+/g, ' ').trim();
  if (!clean) return '';
  if (FORBIDDEN_SENSITIVE_TEXT_RE.test(clean)) return '';
  return clean;
}

function scrubMultiLineQuoteText(raw) {
  const noPhones = stripPhonesFromQuoteText(raw || '');
  const lines = noPhones.replace(/\r\n/g, '\n').split('\n');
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

function sanitizePaymentQrBlock(rawQr, allowPaymentQr = false) {
  if (!allowPaymentQr || !rawQr || typeof rawQr !== 'object' || rawQr.enabled !== true) return null;
  const amount = Math.round(Number(rawQr.amount) || 0);
  const qrCode = sanitizeOpsText(rawQr.qrCode || rawQr.qrPayload || '', 600);
  if (amount <= 0 || !qrCode) return null;
  const rawImg = String(rawQr.qrCodeImage || '').trim();
  const safeImg = (/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]{16,160000}$/.test(rawImg) || /^https:\/\/[^\s"'<>]{8,400}$/i.test(rawImg))
    ? rawImg
    : '';
  const safeApps = (Array.isArray(rawQr.deeplinks?.apps) ? rawQr.deeplinks.apps : [])
    .slice(0, 10)
    .map((app) => ({
      id: sanitizeOpsText(app?.id || '', 24),
      code: sanitizeOpsText(app?.code || '', 16),
      name: sanitizeOpsText(app?.name || '', 40),
      url: /^https:\/\/[^\s"'<>]{8,1200}$/i.test(String(app?.url || '').trim()) ? String(app.url).trim() : ''
    }))
    .filter((a) => a.name && a.url);
  const universalUrl = /^https:\/\/[^\s"'<>]{8,1200}$/i.test(String(rawQr.deeplinks?.universalUrl || '').trim())
    ? String(rawQr.deeplinks.universalUrl).trim()
    : '';

  return {
    enabled: true,
    provider: 'TINGEE',
    paymentIntentId: sanitizeOpsText(rawQr.paymentIntentId || '', 96),
    orderCode: sanitizeOpsText(rawQr.orderCode || '', 48).toUpperCase(),
    quoteCode: sanitizeOpsText(rawQr.quoteCode || '', 48).toUpperCase(),
    amount,
    displayAmount: sanitizeOpsText(rawQr.displayAmount || `${amount.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`, 60),
    memo: sanitizeOpsText(rawQr.memo || '', 60),
    bankName: sanitizeOpsText(rawQr.bankName || 'MB Bank (Ngân hàng Quân đội)', 64),
    bankBin: sanitizeOpsText(rawQr.bankBin || '970422', 16),
    accountNumber: sanitizeOpsText(rawQr.accountNumber || '9991995119999', 32),
    accountHolder: sanitizeOpsText(rawQr.accountHolder || 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM', 80),
    qrCode,
    qrCodeImage: safeImg,
    expiresAt: sanitizeOpsText(rawQr.expiresAt || '', 40),
    simulatedUat: rawQr.simulatedUat === true,
    deeplinks: (universalUrl || safeApps.length) ? { universalUrl, apps: safeApps } : null
  };
}

function canUserAttachPaymentQr(user = null) {
  if (!user || user.isQuickCode === true || user.isCtv === true) return false;
  const role = String(user.staffRole || user.role || '').trim().toLowerCase();
  if (role === 'ctv') return false;
  return Boolean(
    user.isSuperAdmin === true
    || user.isAdmin === true
    || user.canAccessOps === true
    || ['super_admin', 'admin', 'manager', 'sales', 'accountant', 'ops', 'product'].includes(role)
  );
}

/**
 * Strictly whitelist & freeze ONLY customer-safe selling quote fields.
 * Guarantees 0 leakage of CTV price, NET, profit, markup, actualPaid, or internal notes.
 */
export function sanitizePublicQuoteSnapshot(raw = {}, { allowPaymentQr = false } = {}) {
  const src = stripForbiddenKeysDeep(raw && typeof raw === 'object' ? raw : {});
  const rawType = String(src.quoteType || 'combo').trim().toLowerCase();
  const quoteType = (rawType === 'hotel' || rawType === 'stay') ? 'hotel' : 'combo';
  const brandMode = String(src.brandMode || src.branding?.mode || '').trim().toLowerCase() === 'custom' ? 'custom' : 'times';
  const isCustomBrand = brandMode === 'custom';
  const cleanCustomText = (txt) => (isCustomBrand ? stripTimesTravelIdentityServer(txt) : txt);

  const rawBrandName = scrubLineText(src.brandName || src.branding?.brandName || '', 80);
  const brandName = isCustomBrand ? stripTimesTravelIdentityServer(rawBrandName) : rawBrandName;
  const brandLogoDataUrl = isCustomBrand
    ? sanitizeBrandLogoDataUrlServer(src.brandLogoDataUrl || src.branding?.logoDataUrl || '')
    : '';
  const { contacts: brandContacts, legacyFooter: brandContact } = isCustomBrand
    ? sanitizeCustomBrandContacts(
        src.brandContacts || src.branding || null,
        src.brandContact || src.contactFooter || src.branding?.contactFooter || ''
      )
    : { contacts: {}, legacyFooter: '' };
  const previewTitle = brandName || 'Báo giá du lịch';

  const rooms = (Array.isArray(src.rooms) ? src.rooms : [])
    .slice(0, 20)
    .map((r) => ({
      roomName: cleanCustomText(scrubLineText(r?.roomName || r?.name || '', 140)),
      qty: Math.max(1, Math.min(50, Math.floor(Number(r?.qty ?? r?.rooms ?? 1) || 1))),
      nights: Math.max(1, Math.min(90, Math.floor(Number(r?.nights) || 1))),
      summary: cleanCustomText(scrubLineText(r?.summary || '', 240))
    }))
    .filter((r) => r.roomName);

  const costRows = (Array.isArray(src.costRows) ? src.costRows : [])
    .slice(0, 40)
    .map((r) => {
      if (!r || typeof r !== 'object') return null;
      const item = cleanCustomText(scrubLineText(r.item || r.label || r.roomName || '', 180));
      if (!item) return null;
      const qty = cleanCustomText(scrubLineText(r.qty || r.quantity || '', 80));
      const unitNum = Number(r.unitPrice);
      const totalNum = Number(r.lineTotal ?? r.total);
      return {
        item,
        qty,
        unitPrice: Number.isFinite(unitNum) && unitNum >= 0 ? Math.round(unitNum) : null,
        lineTotal: Number.isFinite(totalNum) && totalNum >= 0 ? Math.round(totalNum) : null,
        displayUnitPrice: sanitizeOpsText(r.displayUnitPrice || '', 60),
        displayLineTotal: sanitizeOpsText(r.displayLineTotal || '', 60),
        isFree: r.isFree === true
      };
    })
    .filter(Boolean);

  const upgradeOptions = (Array.isArray(src.upgradeOptions) ? src.upgradeOptions : [])
    .slice(0, 20)
    .map((u) => {
      if (!u || typeof u !== 'object') return null;
      const roomName = cleanCustomText(scrubLineText(u.roomName || u.name || u.label || '', 160));
      if (!roomName) return null;
      const unitNum = Number(u.unitPricePerNight ?? u.unitPrice ?? u.roomPerNight);
      const totalNum = Number(u.totalPrice ?? u.grandTotal ?? u.roomTotal ?? u.total);
      const diffNum = Number(u.diffPerNight);
      const validUnit = Number.isFinite(unitNum) && unitNum > 0 ? Math.round(unitNum) : null;
      const validTotal = Number.isFinite(totalNum) && totalNum > 0 ? Math.round(totalNum) : null;
      if (validUnit === null && validTotal === null) return null;
      return {
        roomName,
        unitPricePerNight: validUnit,
        totalPrice: validTotal,
        diffPerNight: Number.isFinite(diffNum) ? Math.round(diffNum) : null,
        nights: Math.max(0, Math.min(90, Math.floor(Number(u.nights || src.nights || 0) || 0)))
      };
    })
    .filter(Boolean);

  const services = (Array.isArray(src.services) ? src.services : (Array.isArray(src.includedScope) ? src.includedScope : []))
    .slice(0, 30)
    .map((s) => cleanCustomText(typeof s === 'string' ? scrubLineText(s, 220) : scrubLineText(s?.label || s?.name || '', 220)))
    .filter(Boolean);

  const flightItineraryLines = (Array.isArray(src.flightItineraryLines) ? src.flightItineraryLines : [])
    .slice(0, 12)
    .map((l) => cleanCustomText(scrubLineText(l, 220)))
    .filter(Boolean);

  const pricingLines = (Array.isArray(src.pricingLines) ? src.pricingLines : [])
    .slice(0, 30)
    .map((l) => cleanCustomText(scrubLineText(l, 260)))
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
    .map((l) => cleanCustomText(scrubLineText(l, 280)))
    .filter(Boolean);

  const childPolicies = (Array.isArray(src.childPolicies) ? src.childPolicies : [])
    .slice(0, 20)
    .map((l) => cleanCustomText(scrubLineText(l, 280)))
    .filter(Boolean);

  const galaNotes = (Array.isArray(src.galaNotes) ? src.galaNotes : [])
    .slice(0, 12)
    .map((g) => {
      if (typeof g === 'string') {
        const noteText = cleanCustomText(scrubLineText(g, 320));
        return noteText ? { label: '', dates: [], includedInPackage: false, noteText } : null;
      }
      if (!g || typeof g !== 'object') return null;
      const noteText = cleanCustomText(scrubLineText(g.noteText || g.text || g.summary || '', 320));
      const label = cleanCustomText(scrubLineText(g.label || g.name || '', 160));
      if (!noteText && !label) return null;
      return {
        label,
        dates: Array.isArray(g.dates) ? g.dates.slice(0, 12).map((d) => sanitizeOpsText(d, 24)).filter(Boolean) : [],
        adultAmount: Number.isFinite(Number(g.adultAmount)) ? Math.max(0, Math.round(Number(g.adultAmount))) : null,
        adultsCount: Number.isFinite(Number(g.adultsCount)) ? Math.max(0, Math.floor(Number(g.adultsCount))) : null,
        adultTotalForStay: Number.isFinite(Number(g.adultTotalForStay)) ? Math.max(0, Math.round(Number(g.adultTotalForStay))) : null,
        childPolicySummary: cleanCustomText(scrubLineText(g.childPolicySummary || '', 240)),
        includedInPackage: g.includedInPackage === true,
        noteText
      };
    })
    .filter(Boolean);

  const grandTotalRaw = src.grandTotal;
  const grandTotalNum = (grandTotalRaw === null || grandTotalRaw === undefined || grandTotalRaw === '')
    ? NaN
    : Number(grandTotalRaw);
  const grandTotal = Number.isFinite(grandTotalNum) && grandTotalNum >= 0 ? Math.round(grandTotalNum) : null;

  const starsNum = Math.floor(Number(src.stars || 0));
  const stars = starsNum >= 1 && starsNum <= 5 ? starsNum : null;
  const vatIncluded = Boolean(
    src.vatIncluded === true
    || src.taxAndServiceIncluded === true
    || src.sourceVatIncluded === true
  );
  const rawQuoteText = scrubMultiLineQuoteText(src.quoteText || '');
  const quoteText = isCustomBrand ? stripTimesTravelIdentityServer(rawQuoteText) : rawQuoteText;
  const rawDisclaimer = scrubLineText(
    src.disclaimer || 'Tạm tính, chưa giữ chỗ — vui lòng xác nhận tình trạng phòng và dịch vụ tại thời điểm đặt.',
    300
  ) || 'Tạm tính, chưa giữ chỗ — vui lòng xác nhận tình trạng phòng và dịch vụ tại thời điểm đặt.';

  return {
    quoteType,
    brandMode,
    brandLogoDataUrl,
    brandContacts,
    brandContact,
    previewTitle,
    brandName,
    brandHotline: '',
    hotelName: cleanCustomText(scrubLineText(src.hotelName || src.title || '', 160)),
    stars,
    address: cleanCustomText(scrubLineText(src.address || '', 200)),
    fromDate: sanitizeOpsText(src.fromDate || '', 24),
    toDate: sanitizeOpsText(src.toDate || '', 24),
    nights: Math.max(0, Math.min(90, Math.floor(Number(src.nights) || 0))),
    dateRangeLabel: sanitizeOpsText(src.dateRangeLabel || '', 100),
    reportDate: sanitizeOpsText(src.reportDate || '', 24),
    roomName: cleanCustomText(scrubLineText(src.roomName || rooms[0]?.roomName || '', 160)),
    roomsCount: Math.max(1, Math.min(50, Math.floor(Number(src.roomsCount ?? src.rooms?.[0]?.qty ?? 1) || 1))),
    paxSummary: cleanCustomText(scrubLineText(src.paxSummary || '', 140)),
    roomsSummary: cleanCustomText(scrubLineText(src.roomsSummary || '', 240)),
    rooms,
    costRows,
    upgradeOptions,
    vatIncluded,
    services,
    flightItineraryLines,
    pricingLines,
    perPersonLines,
    includes,
    childPolicies,
    galaNotes,
    grandTotal,
    displayGrandTotal: sanitizeOpsText(src.displayGrandTotal || '', 60),
    quoteText,
    disclaimer: cleanCustomText(rawDisclaimer) || 'Tạm tính, chưa giữ chỗ — vui lòng xác nhận tình trạng phòng và dịch vụ tại thời điểm đặt.',
    senderName: isCustomBrand ? '' : scrubLineText(src.senderName || '', 80),
    senderPhone: '',
    albumUrl: sanitizeOpsText(src.albumUrl || '', 300),
    paymentQr: sanitizePaymentQrBlock(raw?.paymentQr, allowPaymentQr)
  };
}

function parsePositiveVndFromText(text) {
  const s = String(text || '');
  const matches = s.match(/\b\d{1,3}(?:[.,]\d{3})+\s*(?:đ|₫|vnd|vnđ)?\b|\b\d{4,}\s*(?:đ|₫|vnd|vnđ)\b/giu);
  if (!matches) return 0;
  for (const m of matches) {
    const digits = m.replace(/[^\d]/g, '');
    const n = Number(digits);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

export function validateSnapshotPricingComplete(snapshot = {}, rawInput = {}) {
  const raw = rawInput && typeof rawInput === 'object' ? rawInput : {};
  if (raw.canFinalizeClientQuote === false || snapshot.canFinalizeClientQuote === false) {
    return {
      ok: false,
      error: 'QUOTE_PRICE_INCOMPLETE',
      message: 'Thiếu giá phòng/dịch vụ bắt buộc — không thể tạo link báo giá.'
    };
  }
  if (raw.grandTotal !== undefined && raw.grandTotal !== null && raw.grandTotal !== '') {
    const gt = Number(raw.grandTotal);
    if (!Number.isFinite(gt) || gt <= 0) {
      return {
        ok: false,
        error: 'QUOTE_PRICE_INCOMPLETE',
        message: 'Tổng giá báo giá không hợp lệ (<= 0đ hoặc NaN) — không thể tạo link báo giá.'
      };
    }
  }
  if (Array.isArray(raw.costRows) && raw.costRows.length > 0) {
    for (const row of raw.costRows) {
      if (!row || typeof row !== 'object' || row.isFree === true) continue;
      const lt = row.lineTotal ?? row.total;
      const up = row.unitPrice;
      const ltNum = (lt === null || lt === undefined || lt === '') ? NaN : Number(lt);
      const upNum = (up === null || up === undefined || up === '') ? NaN : Number(up);
      if ((!Number.isFinite(ltNum) || ltNum <= 0) && (!Number.isFinite(upNum) || upNum <= 0)) {
        return {
          ok: false,
          error: 'QUOTE_PRICE_INCOMPLETE',
          message: 'Có dòng dịch vụ thiếu đơn giá/thành tiền hợp lệ (> 0đ) — không thể tạo link báo giá.'
        };
      }
    }
  }
  if (Number.isFinite(snapshot.grandTotal) && snapshot.grandTotal > 0) return { ok: true };
  if (Array.isArray(snapshot.costRows) && snapshot.costRows.some((r) => (r.lineTotal > 0 || r.unitPrice > 0))) return { ok: true };
  if (Array.isArray(snapshot.perPersonLines) && snapshot.perPersonLines.some((r) => Number(r?.count || 0) > 0 && Number(r?.unitPrice || 0) > 0)) {
    return { ok: true };
  }
  if (parsePositiveVndFromText(snapshot.displayGrandTotal) > 0) return { ok: true };
  if (Array.isArray(snapshot.pricingLines) && snapshot.pricingLines.some((ln) => parsePositiveVndFromText(ln) > 0)) {
    return { ok: true };
  }
  if (parsePositiveVndFromText(snapshot.quoteText) > 0) return { ok: true };
  return {
    ok: false,
    error: 'QUOTE_PRICE_INCOMPLETE',
    message: 'Thiếu giá phòng/dịch vụ hợp lệ (> 0đ) — không thể tạo link báo giá.'
  };
}

function toNullableNonNegInt(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

function normalizeInternalRooms(rawRooms, fallbackRooms = [], defaultNights = 1) {
  const src = Array.isArray(rawRooms) && rawRooms.length ? rawRooms : (Array.isArray(fallbackRooms) ? fallbackRooms : []);
  return src
    .slice(0, 30)
    .map((r) => ({
      roomName: sanitizeOpsText(r?.roomName || r?.name || '', 140),
      qty: Math.max(1, Math.min(50, Math.floor(Number(r?.qty ?? r?.rooms ?? r?.roomsCount ?? 1) || 1))),
      nights: Math.max(1, Math.min(90, Math.floor(Number(r?.nights) || defaultNights || 1))),
      programTitle: sanitizeOpsText(r?.programTitle || r?.program || '', 160),
      unitCtvCost: toNullableNonNegInt(r?.unitCtvCost ?? r?.unitRoomCost),
      roomCtvTotal: toNullableNonNegInt(r?.roomCtvTotal ?? r?.ctvTotal ?? r?.roomCost),
      summary: sanitizeOpsText(r?.summary || '', 240)
    }))
    .filter((r) => r.roomName);
}

function sanitizeInternalQuoteMeta(rawMeta = {}, body = {}, snapshot = {}, user = {}, existingMeta = null) {
  const m = rawMeta && typeof rawMeta === 'object' ? rawMeta : {};
  const prev = existingMeta && typeof existingMeta === 'object' ? existingMeta : {};
  const nightsDefault = Math.max(0, Math.min(90, Math.floor(Number(m.nights ?? snapshot.nights ?? prev.nights ?? 0) || 0)));
  const baseCtvTotal = toNullableNonNegInt(
    m.baseCtvTotal !== undefined ? m.baseCtvTotal
      : (body?.baseCtvTotal !== undefined ? body.baseCtvTotal : prev.baseCtvTotal)
  );
  const clientSellingTotal = toNullableNonNegInt(
    m.clientSellingTotal !== undefined ? m.clientSellingTotal
      : (body?.clientSellingTotal !== undefined ? body.clientSellingTotal
        : (snapshot.grandTotal !== null && snapshot.grandTotal !== undefined ? snapshot.grandTotal : prev.clientSellingTotal))
  );
  const rooms = normalizeInternalRooms(m.rooms || body?.rooms, snapshot.rooms || prev.rooms, nightsDefault || 1);
  const rawHotels = Array.isArray(m.hotels) && m.hotels.length
    ? m.hotels
    : (Array.isArray(body?.hotels) && body.hotels.length ? body.hotels : (Array.isArray(prev.hotels) ? prev.hotels : []));
  let hotels = rawHotels
    .slice(0, 12)
    .map((h) => ({
      hotelId: sanitizeOpsText(h?.hotelId || h?.id || '', 96),
      hotelName: sanitizeOpsText(h?.hotelName || h?.name || '', 160),
      fromDate: sanitizeOpsText(h?.fromDate || h?.checkIn || snapshot.fromDate || '', 24),
      toDate: sanitizeOpsText(h?.toDate || h?.checkOut || snapshot.toDate || '', 24),
      nights: Math.max(0, Math.min(90, Math.floor(Number(h?.nights ?? nightsDefault) || 0))),
      baseCtvTotal: toNullableNonNegInt(h?.baseCtvTotal),
      clientSellingTotal: toNullableNonNegInt(h?.clientSellingTotal),
      rooms: normalizeInternalRooms(h?.rooms, [], Number(h?.nights ?? nightsDefault) || 1)
    }))
    .filter((h) => h.hotelName || h.hotelId || h.rooms.length);

  const hotelId = sanitizeOpsText(m.hotelId || body?.hotelId || prev.hotelId || hotels[0]?.hotelId || '', 96);
  if (!hotels.length && (snapshot.hotelName || hotelId)) {
    hotels = [{
      hotelId,
      hotelName: sanitizeOpsText(snapshot.hotelName || '', 160),
      fromDate: sanitizeOpsText(snapshot.fromDate || '', 24),
      toDate: sanitizeOpsText(snapshot.toDate || '', 24),
      nights: nightsDefault,
      baseCtvTotal,
      clientSellingTotal,
      rooms
    }];
  }

  const rawChildAges = m.childAges !== undefined ? m.childAges : (body?.childAges !== undefined ? body.childAges : prev.childAges);
  const childAgesTokens = (Array.isArray(rawChildAges) ? rawChildAges : String(rawChildAges ?? '').split(/[,;\r\n]+/))
    .map((x) => String(x ?? '').trim())
    .filter((x) => /^\d{1,2}$/.test(x) && Number(x) >= 0 && Number(x) <= 17);
  const childAges = sanitizeOpsText(childAgesTokens.join(','), 80);
  const isQuickCode = user?.isQuickCode === true;

  return {
    hotelId,
    baseCtvTotal,
    clientSellingTotal,
    sourceMode: isQuickCode ? 'quick_code' : (String(prev.sourceMode || 'authenticated')),
    loyaltyEligible: isQuickCode ? false : (prev.loyaltyEligible !== false),
    ctvUid: isQuickCode ? '' : sanitizeOpsText(m.ctvUid || body?.ctvUid || prev.ctvUid || user.uid || '', 128),
    ctvName: isQuickCode ? '' : sanitizeOpsText(m.ctvName || body?.ctvName || prev.ctvName || user.name || '', 120),
    ctvEmail: isQuickCode ? '' : sanitizeOpsText(m.ctvEmail || body?.ctvEmail || prev.ctvEmail || user.email || '', 160).toLowerCase(),
    ctvProfileCode: isQuickCode ? '' : sanitizeOpsText(m.ctvProfileCode || body?.ctvProfileCode || prev.ctvProfileCode || '', 32).toUpperCase(),
    adults: Math.max(0, Math.min(200, Math.floor(Number(m.adults ?? body?.adults ?? prev.adults ?? 0) || 0))),
    children: Math.max(0, Math.min(100, Math.floor(Number(m.children ?? body?.children ?? prev.children ?? 0) || 0))),
    childAges,
    rooms,
    hotels
  };
}

function writeQuoteLookupIndexInTx(tx, docPayload, nowIso) {
  const quoteCode = cleanOpsDocId(docPayload?.quoteCode || '', 32).toUpperCase();
  if (!quoteCode) return;
  const idxId = buildLookupIndexDocId('bg', quoteCode);
  const snap = docPayload.snapshot || {};
  const meta = docPayload.internalMeta || {};
  tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, idxId, {
    indexId: idxId,
    kind: 'bg',
    quoteCode,
    shareToken: String(docPayload.shareToken || ''),
    dataEnv: docPayload.dataEnv === 'live' ? 'live' : 'pilot',
    quoteVersion: Math.max(1, Math.floor(Number(docPayload.version) || 1)),
    status: String(docPayload.status || 'code_only'),
    hotelName: sanitizeOpsText(snap.hotelName || '', 160),
    fromDate: sanitizeOpsText(snap.fromDate || '', 24),
    toDate: sanitizeOpsText(snap.toDate || '', 24),
    baseCtvTotal: meta.baseCtvTotal ?? null,
    clientSellingTotal: meta.clientSellingTotal ?? snap.grandTotal ?? null,
    ctvUid: String(meta.ctvUid || docPayload.ownerUid || ''),
    ctvName: String(meta.ctvName || docPayload.ownerName || ''),
    ctvProfileCode: String(meta.ctvProfileCode || ''),
    linkedOrderCode: String(docPayload.linkedOrderCode || ''),
    expiresAt: String(docPayload.expiresAt || ''),
    publishedAt: String(docPayload.publishedAt || docPayload.updatedAt || nowIso),
    updatedAt: nowIso
  });
}

function buildLookupQuoteResponsePayload(docData, fallbackShareToken = '', nowMs = Date.now()) {
  const d = docData && typeof docData === 'object' ? docData : {};
  const snap = sanitizePublicQuoteSnapshot(d.snapshot || {});
  const meta = d.internalMeta && typeof d.internalMeta === 'object' ? d.internalMeta : {};
  const quoteVersion = Math.max(1, Math.floor(Number(d.version) || 1));
  const rooms = Array.isArray(meta.rooms) && meta.rooms.length ? meta.rooms : snap.rooms;
  const hotels = Array.isArray(meta.hotels) && meta.hotels.length
    ? meta.hotels
    : (snap.hotelName
      ? [{
          hotelId: String(meta.hotelId || ''),
          hotelName: snap.hotelName,
          fromDate: snap.fromDate || '',
          toDate: snap.toDate || '',
          nights: Number(snap.nights) || 0,
          baseCtvTotal: meta.baseCtvTotal ?? null,
          clientSellingTotal: meta.clientSellingTotal ?? snap.grandTotal ?? null,
          rooms
        }]
      : []);

  const publishedAt = String(d.publishedAt || d.updatedAt || d.createdAt || '');
  const expiresAt = String(d.expiresAt || '');
  const publishedMs = Date.parse(publishedAt);
  const expiresMs = Date.parse(expiresAt);
  const ageHours = Number.isFinite(publishedMs) ? (nowMs - publishedMs) / 3600_000 : 0;
  const isDisabled = String(d.status || '').toLowerCase() === 'disabled';
  const isExpired = isDisabled || (Number.isFinite(expiresMs) && nowMs >= expiresMs);
  const isStale = Boolean(isExpired || ageHours > 24);
  let staleReason = '';
  if (isDisabled) staleReason = 'Báo giá đã bị tắt sớm.';
  else if (isExpired) staleReason = 'Báo giá đã hết hạn hiệu lực.';
  else if (ageHours > 24) staleReason = 'Báo giá đã tạo hơn 24 giờ, cần kiểm tra lại quỹ phòng và giá trước khi tạo đơn.';

  return {
    quoteCode: sanitizeOpsText(d.quoteCode || '', 32).toUpperCase(),
    shareToken: String(d.shareToken || fallbackShareToken || ''),
    quoteVersion,
    version: quoteVersion,
    quoteType: snap.quoteType || 'hotel',
    status: String(d.status || 'code_only'),
    dataEnv: d.dataEnv === 'live' ? 'live' : 'pilot',
    hotelId: String(meta.hotelId || hotels[0]?.hotelId || ''),
    hotelName: snap.hotelName || hotels[0]?.hotelName || '',
    hotels,
    rooms,
    fromDate: snap.fromDate || hotels[0]?.fromDate || '',
    toDate: snap.toDate || hotels[0]?.toDate || '',
    nights: Math.max(0, Number(snap.nights || hotels[0]?.nights || 0) || 0),
    adults: Math.max(0, Number(meta.adults || 0) || 0),
    children: Math.max(0, Number(meta.children || 0) || 0),
    childAges: String(meta.childAges || ''),
    baseCtvTotal: meta.baseCtvTotal !== undefined ? meta.baseCtvTotal : null,
    clientSellingTotal: meta.clientSellingTotal !== undefined
      ? meta.clientSellingTotal
      : (snap.grandTotal !== undefined ? snap.grandTotal : null),
    ctvUid: String(meta.ctvUid || d.ownerUid || ''),
    ctvName: String(meta.ctvName || d.ownerName || ''),
    ctvEmail: String(meta.ctvEmail || d.ownerEmail || ''),
    ctvProfileCode: String(meta.ctvProfileCode || ''),
    linkedOrderCode: String(d.linkedOrderCode || ''),
    orderLocked: d.orderLocked === true,
    publishedAt,
    expiresAt,
    isExpired,
    isStale,
    staleReason,
    quoteText: snap.quoteText || ''
  };
}

function buildPublicShareUrl(request, env, shareToken) {
  const candidate = String(env?.PUBLIC_ORIGIN || PROD_ORIGIN || (request ? new URL(request.url).origin : PROD_ORIGIN)).replace(/\/$/, '');
  const safeOrigin = /github\.io/i.test(candidate) ? String(PROD_ORIGIN || 'https://ctv.timestravel.vn').replace(/\/$/, '') : candidate;
  return `${safeOrigin}/q/${encodeURIComponent(shareToken)}`;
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
    return {
      ok: false,
      status: 410,
      error: 'QUOTE_UNAVAILABLE',
      reason: 'invalid_token',
      message: UNAVAILABLE_QUOTE_MESSAGE,
      allowPdf: false
    };
  }
  const saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
  const doc = await fsGetDoc(env, saToken, SHARED_QUOTES_COLLECTION, token, fetcher).catch(() => null);
  if (!doc || !doc.data || !isSharedQuoteAvailable(doc.data)) {
    const reason = !doc || !doc.data
      ? 'not_found'
      : (String(doc.data.status || '').toLowerCase() === 'disabled' ? 'disabled' : 'expired');
    return {
      ok: false,
      status: 410,
      error: 'QUOTE_UNAVAILABLE',
      reason,
      message: UNAVAILABLE_QUOTE_MESSAGE,
      allowPdf: false
    };
  }
  const d = doc.data;
  const snapshot = sanitizePublicQuoteSnapshot(d.snapshot || {});
  let companyBrandLogoDataUrl = '';
  if (snapshot.brandMode !== 'custom') {
    const cfgDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
    const rawLogo = String(
      cfgDoc?.data?.companyBrandLogoDataUrl
      || cfgDoc?.data?.companyBrandLogo?.logoDataUrl
      || ''
    ).trim();
    companyBrandLogoDataUrl = sanitizeBrandLogoDataUrlServer(rawLogo);
  }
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
      companyBrandLogoDataUrl,
      snapshot
    }
  };
}

function canOwnerMutateQuote(docData, authUser) {
  if (!docData || !authUser) return false;
  if (authUser.isSuperAdmin === true) return true;
  if (authUser.isQuickCode === true || docData.sourceMode === 'quick_code') {
    const docHash = String(docData.ownerSessionHash || '').trim();
    const userHash = String(authUser.ownerSessionHash || '').trim();
    return Boolean(docHash && userHash && timingSafeEqualStr(docHash, userHash));
  }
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

  // Staff-only lookup by BG quote code for Quick/Detailed Order creation (Issue #4)
  if (action === 'lookup_by_code') {
    const opsAuth = await resolveOpsActor(request, env, fetcher);
    if (!opsAuth.ok) {
      return jsonResponse(
        { ok: false, error: opsAuth.error || 'OPS_FORBIDDEN', message: opsAuth.message || 'Chỉ nhân sự nội bộ mới được tra cứu mã báo giá.' },
        opsAuth.status || 403,
        corsHeaders
      );
    }
    const rawCode = cleanOpsDocId(body?.quoteCode || body?.code || '', 32).toUpperCase();
    if (!/^BG\d{6,}$/.test(rawCode)) {
      return jsonResponse(
        { ok: false, error: 'INVALID_QUOTE_CODE', message: 'Mã báo giá không đúng định dạng (VD: BG000001).' },
        400,
        corsHeaders
      );
    }
    try {
      const saToken = opsAuth.saToken;
      let targetDoc = null;
      let targetToken = '';

      const idxId = buildLookupIndexDocId('bg', rawCode);
      const idxDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.LOOKUP_INDEX, idxId, fetcher).catch(() => null);
      if (idxDoc?.data?.shareToken) {
        targetToken = cleanOpsDocId(idxDoc.data.shareToken, 96);
        const qDoc = await fsGetDoc(env, saToken, SHARED_QUOTES_COLLECTION, targetToken, fetcher).catch(() => null);
        if (qDoc?.data) targetDoc = qDoc.data;
      }

      if (!targetDoc) {
        const listed = await fsListCollection(env, saToken, SHARED_QUOTES_COLLECTION, { pageSize: 200 }, fetcher).catch(() => ({ docs: [] }));
        for (const row of (listed?.docs || [])) {
          const d = row?.data || {};
          if (String(d.quoteCode || '').trim().toUpperCase() === rawCode) {
            targetDoc = d;
            targetToken = d.shareToken || row.id;
            break;
          }
        }
      }

      if (!targetDoc) {
        return jsonResponse(
          { ok: false, error: 'QUOTE_NOT_FOUND', message: `Không tìm thấy mã báo giá ${rawCode}.` },
          404,
          corsHeaders
        );
      }

      const quoteData = buildLookupQuoteResponsePayload(
        {
          ...targetDoc,
          linkedOrderCode: String(targetDoc.linkedOrderCode || idxDoc?.data?.linkedOrderCode || '')
        },
        targetToken
      );
      return jsonResponse({ ok: true, ...quoteData, quote: quoteData }, 200, corsHeaders);
    } catch (err) {
      const status = Number(err?.status) || 500;
      return jsonResponse(
        { ok: false, error: err?.code || 'LOOKUP_ERROR', message: err?.message || 'Không thể tra cứu mã báo giá.' },
        status >= 400 && status < 600 ? status : 500,
        corsHeaders
      );
    }
  }

  // Authenticated actions require verified Firebase user (CTV or Staff)
  const authRes = await authenticateEdgeReader(request, env, fetcher);
  if (!authRes.ok) {
    return jsonResponse({ ok: false, error: authRes.error || 'AUTH_REQUIRED' }, authRes.status || 401, corsHeaders);
  }
  const authGroup = String(authRes.group || authRes.user?.group || '').trim().toLowerCase();
  const isQuickCode = authRes.isQuickCode === true || authGroup === 'quick' || String(authRes.uid || '') === 'ctv_code_quick';
  const quickSessionId = isQuickCode ? String(authRes.quickSessionId || '').trim() : '';
  const ownerSessionHash = isQuickCode && quickSessionId
    ? (await sha256HexEdge(`qsid:${quickSessionId}`)).slice(0, 32)
    : '';
  const user = {
    uid: isQuickCode ? '' : String(authRes.uid || authRes.user?.uid || ''),
    email: isQuickCode ? '' : String(authRes.email || authRes.user?.email || '').trim().toLowerCase(),
    name: isQuickCode ? '' : String(authRes.name || authRes.user?.name || authRes.email || ''),
    group: authGroup,
    isQuickCode,
    ownerSessionHash,
    isSuperAdmin: !isQuickCode && (authGroup === 'super_admin' || authRes.isSuperAdmin === true || authRes.user?.isSuperAdmin === true)
  };

  // Respect Pilot Persona read-only header if Founder is previewing in Persona mode
  const personaHdr = String(request.headers.get('X-TT-Pilot-Persona') || '').trim().toLowerCase();

  try {
    const saToken = await getCachedGoogleSaAccessToken(env, 'https://www.googleapis.com/auth/datastore', fetcher);
    const config = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'pilot' }));
    const activeEnv = config?.activeDataEnv === 'live' ? 'live' : 'pilot';
    const isPilotCtvPersonaIssueAllowed = Boolean(
      personaHdr === 'ctv'
      && user.isSuperAdmin === true
      && activeEnv === 'pilot'
      && action === 'issue_code'
    );
    if (personaHdr && user.isSuperAdmin === true && action !== 'list_mine' && !isPilotCtvPersonaIssueAllowed) {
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
    const allowLiveQuoteShare = config?.allowLiveQuoteShare === true || String(env?.OPS_ALLOW_LIVE_QUOTE_SHARE || '').toLowerCase() === 'true';

    const enforceQuickCodeRateLimitBeforeNewAlloc = async () => {
      if (!user.isQuickCode || !env?.TT_SEC_KV) return { allowed: true };
      const ip = getClientIp(request);
      const ipHash = (await sha256HexEdge(`qip:${ip}`)).slice(0, 24);
      const sessKey = `rl:qbg:s:${user.ownerSessionHash || ipHash}`;
      const ipKey = `rl:qbg:ip:${ipHash}`;
      const [rlSess, rlIp] = await Promise.all([
        checkRateLimit(env.TT_SEC_KV, sessKey, { maxAttempts: 20, windowSec: 900 }),
        checkRateLimit(env.TT_SEC_KV, ipKey, { maxAttempts: 40, windowSec: 3600 })
      ]);
      if (!rlSess.allowed || !rlIp.allowed) {
        return {
          allowed: false,
          retryAfterSec: Math.max(rlSess.retryAfterSec || 0, rlIp.retryAfterSec || 0, 60)
        };
      }
      return { allowed: true, sessKey, ipKey };
    };
    const recordQuickCodeRateLimitHit = async (rlInfo) => {
      if (!user.isQuickCode || !env?.TT_SEC_KV || !rlInfo?.sessKey) return;
      await Promise.all([
        recordRateLimitHit(env.TT_SEC_KV, rlInfo.sessKey, { windowSec: 900 }).catch(() => {}),
        recordRateLimitHit(env.TT_SEC_KV, rlInfo.ipKey, { windowSec: 3600 }).catch(() => {})
      ]);
    };

    const isPublicShareMutation = action === 'create_or_publish' || action === 'update_published' || action === 'extend_or_disable';
    if (activeEnv === 'live' && !allowLiveQuoteShare && isPublicShareMutation) {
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

    if (action === 'get_my_branding') {
      if (user.isQuickCode || !user.uid) {
        return jsonResponse(
          { ok: false, error: 'CTV_AUTH_REQUIRED', message: 'Vui lòng đăng nhập tài khoản CTV để xem cấu hình thương hiệu riêng.' },
          401,
          corsHeaders
        );
      }
      const requestedUid = String(body?.ctvUid || body?.ownerUid || '').trim();
      if (requestedUid && requestedUid !== user.uid) {
        return jsonResponse(
          { ok: false, error: 'BRAND_OWNER_MISMATCH', message: 'Không được phép truy cập cấu hình thương hiệu của CTV khác.' },
          403,
          corsHeaders
        );
      }
      const profileDoc = await fsGetDoc(env, saToken, CTV_PROFILES_COLLECTION, user.uid, fetcher).catch(() => null);
      const rawBranding = profileDoc?.data?.quoteBranding && typeof profileDoc.data.quoteBranding === 'object'
        ? profileDoc.data.quoteBranding
        : null;
      const mode = rawBranding?.mode === 'custom' ? 'custom' : 'times';
      const { contacts, legacyFooter } = sanitizeCustomBrandContacts(rawBranding, rawBranding?.contactFooter || '');
      const branding = {
        mode,
        ownerUid: user.uid,
        brandName: mode === 'custom' ? stripTimesTravelIdentityServer(scrubLineText(rawBranding?.brandName || '', 80)) : '',
        logoDataUrl: mode === 'custom' ? sanitizeBrandLogoDataUrlServer(rawBranding?.logoDataUrl || '') : '',
        phone: contacts.phone || '',
        zalo: contacts.zalo || '',
        website: contacts.website || '',
        email: contacts.email || '',
        contactFooter: legacyFooter,
        updatedAt: String(rawBranding?.updatedAt || '')
      };
      return jsonResponse({ ok: true, ownerUid: user.uid, branding }, 200, corsHeaders);
    }

    if (action === 'save_my_branding') {
      if (user.isQuickCode || !user.uid) {
        return jsonResponse(
          { ok: false, error: 'CTV_AUTH_REQUIRED', message: 'Vui lòng đăng nhập tài khoản CTV để lưu cấu hình thương hiệu riêng.' },
          401,
          corsHeaders
        );
      }
      const requestedUid = String(body?.ctvUid || body?.ownerUid || body?.branding?.ownerUid || '').trim();
      if (requestedUid && requestedUid !== user.uid) {
        return jsonResponse(
          { ok: false, error: 'BRAND_OWNER_MISMATCH', message: 'Không được phép chỉnh sửa thương hiệu của CTV khác.' },
          403,
          corsHeaders
        );
      }
      const rawB = body?.branding && typeof body.branding === 'object' ? body.branding : body;
      const mode = rawB?.mode === 'custom' ? 'custom' : 'times';
      const rawLogo = String(rawB?.logoDataUrl || '').trim();
      const safeLogo = rawLogo ? sanitizeBrandLogoDataUrlServer(rawLogo) : '';
      if (rawLogo && !safeLogo) {
        return jsonResponse(
          { ok: false, error: 'INVALID_BRAND_LOGO', message: 'Logo thương hiệu không hợp lệ hoặc vượt quá 250KB.' },
          400,
          corsHeaders
        );
      }
      const { contacts, legacyFooter } = sanitizeCustomBrandContacts(rawB, rawB?.contactFooter || '');
      const nowIso = new Date().toISOString();
      const cleanBranding = {
        mode,
        ownerUid: user.uid,
        brandName: mode === 'custom' ? stripTimesTravelIdentityServer(scrubLineText(rawB?.brandName || '', 80)) : '',
        logoDataUrl: mode === 'custom' ? safeLogo : '',
        phone: mode === 'custom' ? (contacts.phone || '') : '',
        zalo: mode === 'custom' ? (contacts.zalo || '') : '',
        website: mode === 'custom' ? (contacts.website || '') : '',
        email: mode === 'custom' ? (contacts.email || '') : '',
        contactFooter: mode === 'custom' ? legacyFooter : '',
        updatedAt: nowIso
      };
      await runFirestoreTransaction(env, saToken, async (tx) => {
        const pName = fsDocName(env, CTV_PROFILES_COLLECTION, user.uid);
        const snapMap = await tx.batchGet([pName]);
        const existing = snapMap.get(pName)?.data || {};
        tx.set(CTV_PROFILES_COLLECTION, user.uid, {
          ...existing,
          uid: user.uid,
          quoteBranding: cleanBranding,
          updatedAt: nowIso
        });
      }, { fetcher });
      return jsonResponse({ ok: true, ownerUid: user.uid, branding: cleanBranding }, 200, corsHeaders);
    }

    if (action === 'issue_code') {
      const snapshot = sanitizePublicQuoteSnapshot(body?.snapshot || body?.quote || {}, { allowPaymentQr: canUserAttachPaymentQr(user) });
      const internalMeta = sanitizeInternalQuoteMeta(body?.internalMeta || body?.meta, body, snapshot, user);
      if (!snapshot.quoteText && !snapshot.hotelName && !snapshot.rooms.length && !internalMeta.hotels.length) {
        return jsonResponse(
          { ok: false, error: 'EMPTY_QUOTE_SNAPSHOT', message: 'Nội dung báo giá đang trống, không thể cấp mã.' },
          400,
          corsHeaders
        );
      }

      const ttlDays = Math.max(1, Math.min(MAX_QUOTE_TTL_DAYS, Math.floor(Number(body?.ttlDays) || DEFAULT_QUOTE_TTL_DAYS)));
      const idempotencyKey = sanitizeOpsText(body?.idempotencyKey || body?.clientRequestId || '', 120);
      const draftFingerprint = sanitizeOpsText(body?.draftFingerprint || '', 160);
      const existingShareToken = cleanOpsDocId(body?.existingShareToken || '', 96);
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const expiresAt = computeExpiresAtIso(ttlDays, nowMs);

      const rlCheck = await enforceQuickCodeRateLimitBeforeNewAlloc();
      if (!rlCheck.allowed) {
        return jsonResponse(
          { ok: false, error: 'QUOTE_RATE_LIMITED', message: 'Bạn vừa tạo quá nhiều mã báo giá trong thời gian ngắn. Vui lòng thử lại sau ít phút.', retryAfterSec: rlCheck.retryAfterSec },
          429,
          { ...corsHeaders, 'Retry-After': String(rlCheck.retryAfterSec) }
        );
      }

      const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
        const idemScope = user.isQuickCode ? (user.ownerSessionHash || 'quick') : (user.uid || 'auth');
        const idemKeyId = idempotencyKey ? `qcode_${activeEnv}_${cleanOpsDocId(`${idemScope}_${idempotencyKey}`, 88)}` : '';
        const idem = idemKeyId
          ? await checkAndClaimIdempotencyInTx(tx, env, idemKeyId, () => ({
              action: 'quote_issue_code',
              dataEnv: activeEnv,
              ownerUid: user.uid || '',
              ownerEmail: user.email || '',
              idempotencyKey
            }))
          : null;
        if (idem?.alreadyExists) {
          let snap = null;
          try { snap = JSON.parse(idem.record?.responseSnapshotJson || 'null'); } catch {}
          if (snap?.quoteCode) {
            return { ...snap, idempotentReplay: true };
          }
        }

        if (existingShareToken) {
          const curName = fsDocName(env, SHARED_QUOTES_COLLECTION, existingShareToken);
          const curMap = await tx.batchGet([curName]);
          const curSnap = curMap.get(curName);
          const cur = curSnap?.exists ? curSnap.data : null;
          if (cur && canOwnerMutateQuote(cur, user) && cur.orderLocked !== true && cur.quoteCode) {
            if (draftFingerprint && cur.draftFingerprint && cur.draftFingerprint === draftFingerprint) {
              const unchangedSummary = {
                quoteCode: cur.quoteCode,
                shareToken: existingShareToken,
                quoteVersion: Math.max(1, Math.floor(Number(cur.version) || 1)),
                dataEnv: cur.dataEnv || activeEnv,
                status: cur.status || 'code_only',
                expiresAt: cur.expiresAt || expiresAt,
                publishedAt: cur.publishedAt || cur.updatedAt || nowIso
              };
              if (idem && !idem.alreadyExists) idem.commitClaim(unchangedSummary);
              return { ...unchangedSummary, idempotentReplay: true };
            }
            const nextVersion = Math.max(1, Math.floor(Number(cur.version) || 1)) + 1;
            const mergedMeta = sanitizeInternalQuoteMeta(body?.internalMeta || body?.meta, body, snapshot, user, cur.internalMeta);
            const nextDoc = {
              ...cur,
              version: nextVersion,
              quoteVersion: nextVersion,
              draftFingerprint: draftFingerprint || cur.draftFingerprint || '',
              snapshot,
              internalMeta: mergedMeta,
              updatedAt: nowIso
            };
            tx.set(SHARED_QUOTES_COLLECTION, existingShareToken, nextDoc);
            writeQuoteLookupIndexInTx(tx, nextDoc, nowIso);
            const updSummary = {
              quoteCode: cur.quoteCode,
              shareToken: existingShareToken,
              quoteVersion: nextVersion,
              dataEnv: cur.dataEnv || activeEnv,
              status: cur.status || 'code_only',
              expiresAt: cur.expiresAt || expiresAt,
              publishedAt: cur.publishedAt || nowIso
            };
            if (idem && !idem.alreadyExists) idem.commitClaim(updSummary);
            return { ...updSummary, idempotentReplay: false };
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
          dataEnv: isPilotCtvPersonaIssueAllowed ? 'pilot' : activeEnv,
          ...(isPilotCtvPersonaIssueAllowed ? { isPilotTest: true } : {}),
          sourceMode: user.isQuickCode ? 'quick_code' : 'authenticated',
          loyaltyEligible: (user.isQuickCode || isPilotCtvPersonaIssueAllowed) ? false : true,
          status: 'code_only',
          version: 1,
          quoteVersion: 1,
          draftFingerprint,
          orderLocked: false,
          linkedOrderCode: '',
          ownerUid: user.isQuickCode ? '' : String(user.uid || ''),
          ownerEmail: user.isQuickCode ? '' : String(user.email || '').toLowerCase(),
          ownerName: user.isQuickCode ? '' : sanitizeOpsText(user.name || user.email || '', 80),
          ...(user.isQuickCode ? { ownerSessionHash: user.ownerSessionHash } : {}),
          ttlDays,
          expiresAt,
          publishedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
          snapshot,
          internalMeta: isPilotCtvPersonaIssueAllowed ? { ...internalMeta, loyaltyEligible: false, isPilotTest: true } : internalMeta
        };
        tx.set(SHARED_QUOTES_COLLECTION, shareToken, docPayload);
        writeQuoteLookupIndexInTx(tx, docPayload, nowIso);

        const summary = {
          quoteCode,
          shareToken,
          quoteVersion: 1,
          dataEnv: docPayload.dataEnv,
          sourceMode: docPayload.sourceMode,
          loyaltyEligible: docPayload.loyaltyEligible,
          status: 'code_only',
          expiresAt,
          publishedAt: nowIso,
          newlyAllocated: true
        };
        if (idem && !idem.alreadyExists) idem.commitClaim(summary);
        return { ...summary, idempotentReplay: false };
      }, { fetcher });

      if (txRes.newlyAllocated && !txRes.idempotentReplay) {
        await recordQuickCodeRateLimitHit(rlCheck);
      }

      return jsonResponse({
        ok: true,
        idempotentReplay: Boolean(txRes.idempotentReplay),
        quoteCode: txRes.quoteCode,
        shareToken: txRes.shareToken,
        quoteVersion: txRes.quoteVersion || 1,
        version: txRes.quoteVersion || 1,
        dataEnv: txRes.dataEnv,
        sourceMode: txRes.sourceMode || (user.isQuickCode ? 'quick_code' : 'authenticated'),
        loyaltyEligible: txRes.loyaltyEligible !== false,
        status: txRes.status,
        expiresAt: txRes.expiresAt,
        publishedAt: txRes.publishedAt
      }, txRes.idempotentReplay ? 200 : 201, corsHeaders);
    }

    if (action === 'create_or_publish') {
      const rawSnapshotInput = body?.snapshot || body?.quote || {};
      const requestedBrandOwner = String(body?.brandOwnerUid || rawSnapshotInput?.brandOwnerUid || rawSnapshotInput?.branding?.ownerUid || '').trim();
      if (requestedBrandOwner && !user.isSuperAdmin && requestedBrandOwner !== user.uid) {
        return jsonResponse(
          { ok: false, error: 'BRAND_OWNER_MISMATCH', message: 'Không được phép sử dụng thương hiệu của CTV khác.' },
          403,
          corsHeaders
        );
      }
      const snapshot = sanitizePublicQuoteSnapshot(rawSnapshotInput, { allowPaymentQr: canUserAttachPaymentQr(user) });
      const internalMeta = sanitizeInternalQuoteMeta(body?.internalMeta || body?.meta, body, snapshot, user);
      if (!snapshot.quoteText && !snapshot.hotelName && !snapshot.rooms.length && !snapshot.costRows.length) {
        return jsonResponse(
          { ok: false, error: 'EMPTY_QUOTE_SNAPSHOT', message: 'Nội dung báo giá đang trống, không thể tạo link.' },
          400,
          corsHeaders
        );
      }
      const priceCheck = validateSnapshotPricingComplete(snapshot, rawSnapshotInput);
      if (!priceCheck.ok) {
        return jsonResponse(
          { ok: false, error: priceCheck.error, message: priceCheck.message },
          400,
          corsHeaders
        );
      }

      const ttlDays = Math.max(1, Math.min(MAX_QUOTE_TTL_DAYS, Math.floor(Number(body?.ttlDays) || DEFAULT_QUOTE_TTL_DAYS)));
      const clientRequestId = sanitizeOpsText(body?.clientRequestId || body?.idempotencyKey || '', 120);
      const existingShareToken = cleanOpsDocId(body?.existingShareToken || '', 96);
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const expiresAt = computeExpiresAtIso(ttlDays, nowMs);

      const rlShare = await enforceQuickCodeRateLimitBeforeNewAlloc();
      if (!rlShare.allowed) {
        return jsonResponse(
          { ok: false, error: 'QUOTE_RATE_LIMITED', message: 'Bạn vừa tạo quá nhiều link báo giá trong thời gian ngắn. Vui lòng thử lại sau ít phút.', retryAfterSec: rlShare.retryAfterSec },
          429,
          { ...corsHeaders, 'Retry-After': String(rlShare.retryAfterSec) }
        );
      }

      const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
        const idemScope = user.isQuickCode ? (user.ownerSessionHash || 'quick') : (user.uid || 'auth');
        const idemKeyId = clientRequestId ? `qshare_${activeEnv}_${cleanOpsDocId(`${idemScope}_${clientRequestId}`, 88)}` : '';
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

        // Reuse already-issued BG code if upgrading a code_only draft into a live share link
        if (existingShareToken) {
          const exName = fsDocName(env, SHARED_QUOTES_COLLECTION, existingShareToken);
          const exMap = await tx.batchGet([exName]);
          const exSnap = exMap.get(exName);
          const exDoc = exSnap?.exists ? exSnap.data : null;
          if (exDoc && canOwnerMutateQuote(exDoc, user) && exDoc.orderLocked !== true && exDoc.quoteCode) {
            const ver = Math.max(1, Math.floor(Number(exDoc.version) || 1));
            const mergedMeta = sanitizeInternalQuoteMeta(body?.internalMeta || body?.meta, body, snapshot, user, exDoc.internalMeta);
            const promotedDoc = {
              ...exDoc,
              status: 'active',
              version: ver,
              quoteVersion: ver,
              ttlDays,
              expiresAt,
              publishedAt: nowIso,
              updatedAt: nowIso,
              snapshot,
              internalMeta: mergedMeta
            };
            tx.set(SHARED_QUOTES_COLLECTION, existingShareToken, promotedDoc);
            writeQuoteLookupIndexInTx(tx, promotedDoc, nowIso);
            const summary = {
              shareToken: existingShareToken,
              quoteCode: exDoc.quoteCode,
              dataEnv: activeEnv,
              status: 'active',
              version: ver,
              expiresAt,
              publishedAt: nowIso
            };
            if (idem && !idem.alreadyExists) idem.commitClaim(summary);
            return { ...summary, idempotentReplay: false };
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
          sourceMode: user.isQuickCode ? 'quick_code' : 'authenticated',
          loyaltyEligible: user.isQuickCode ? false : true,
          status: 'active',
          version: 1,
          quoteVersion: 1,
          orderLocked: false,
          linkedOrderCode: '',
          ownerUid: user.isQuickCode ? '' : String(user.uid || ''),
          ownerEmail: user.isQuickCode ? '' : String(user.email || '').toLowerCase(),
          ownerName: user.isQuickCode ? '' : sanitizeOpsText(user.name || user.email || '', 80),
          ...(user.isQuickCode ? { ownerSessionHash: user.ownerSessionHash } : {}),
          ttlDays,
          expiresAt,
          publishedAt: nowIso,
          createdAt: nowIso,
          updatedAt: nowIso,
          snapshot,
          internalMeta
        };
        tx.set(SHARED_QUOTES_COLLECTION, shareToken, docPayload);
        writeQuoteLookupIndexInTx(tx, docPayload, nowIso);

        const summary = {
          shareToken,
          quoteCode,
          dataEnv: activeEnv,
          status: 'active',
          version: 1,
          expiresAt,
          publishedAt: nowIso,
          newlyAllocated: true
        };
        if (idem && !idem.alreadyExists) idem.commitClaim(summary);
        return { ...summary, idempotentReplay: false };
      }, { fetcher });

      if (txRes.newlyAllocated && !txRes.idempotentReplay) {
        await recordQuickCodeRateLimitHit(rlShare);
      }

      return jsonResponse({
        ok: true,
        idempotentReplay: Boolean(txRes.idempotentReplay),
        quoteCode: txRes.quoteCode,
        shareToken: txRes.shareToken,
        shareUrl: buildPublicShareUrl(request, env, txRes.shareToken),
        dataEnv: txRes.dataEnv,
        status: txRes.status,
        version: txRes.version,
        quoteVersion: txRes.version,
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
      const rawUpdateInput = body?.snapshot || body?.quote || {};
      const requestedBrandOwner = String(body?.brandOwnerUid || rawUpdateInput?.brandOwnerUid || rawUpdateInput?.branding?.ownerUid || '').trim();
      if (requestedBrandOwner && !user.isSuperAdmin && requestedBrandOwner !== user.uid) {
        return jsonResponse(
          { ok: false, error: 'BRAND_OWNER_MISMATCH', message: 'Không được phép sử dụng thương hiệu của CTV khác.' },
          403,
          corsHeaders
        );
      }
      const nextSnapshot = sanitizePublicQuoteSnapshot(rawUpdateInput, { allowPaymentQr: canUserAttachPaymentQr(user) });
      const updatePriceCheck = validateSnapshotPricingComplete(nextSnapshot, rawUpdateInput);
      if (!updatePriceCheck.ok) {
        return jsonResponse(
          { ok: false, error: updatePriceCheck.error, message: updatePriceCheck.message },
          400,
          corsHeaders
        );
      }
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
        const nextInternalMeta = sanitizeInternalQuoteMeta(body?.internalMeta || body?.meta, body, nextSnapshot, user, cur.internalMeta);
        const nextDoc = {
          ...cur,
          version: nextVersion,
          quoteVersion: nextVersion,
          snapshot: nextSnapshot,
          internalMeta: nextInternalMeta,
          publishedAt: nowIso,
          updatedAt: nowIso
        };
        tx.set(SHARED_QUOTES_COLLECTION, shareToken, nextDoc);
        writeQuoteLookupIndexInTx(tx, nextDoc, nowIso);
        return nextDoc;
      }, { fetcher });

      return jsonResponse({
        ok: true,
        quoteCode: updated.quoteCode,
        shareToken,
        shareUrl: buildPublicShareUrl(request, env, shareToken),
        status: updated.status,
        version: updated.version,
        quoteVersion: updated.version,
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
        writeQuoteLookupIndexInTx(tx, nextDoc, nowIso);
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
