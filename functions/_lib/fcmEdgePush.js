/**
 * Times Travel CTV v6.11.12 — Zero-Token Cloudflare Edge FCM HTTP v1 Web Push Engine
 * (Thẻ 29 Đợt 2 — Hạng mục #1 [T29-M01] Thông báo đẩy Web Push tiền vào qua QR Tingee)
 *
 * Design invariants:
 * - Pure WebCrypto RS256 OAuth via getCachedGoogleSaAccessToken (scope: firebase.messaging)
 * - Keyed by ops_push_devices/{tokenHash} (SHA-256 hex) so shared devices auto-overwrite ownership
 * - Strict Idempotency in ops_push_deliveries/{PUSH_TINGEE__<ptNo>__<ownerUid>} (2x callback = 0 duplicate push)
 * - Fail-Closed when FCM_WEB_PUSH_VAPID_KEY is missing or FCM errors/timeouts (4000ms/device) -> NEVER breaks PT commit or Tingee HTTP 200
 * - Auto-cleans UNREGISTERED / INVALID_ARGUMENT tokens from ops_push_devices
 * - Zero customer PII (0 guest name, 0 phone) and Zero MB bank balance in push & bell payloads
 */
import { getCachedGoogleSaAccessToken, sha256HexEdge } from './edgeAuth.js';
import {
  OPS_COLLECTIONS,
  PUSH_NOTIFICATION_GROUP_PAYMENT,
  buildPushTingeeNotificationId,
  buildSalesCtvEventPushCopy,
  buildSalesReceiptPushCopy,
  cleanOpsDocId,
  normalizeCanonicalStaffId,
  sanitizeOpsText
} from './opsSchema.js';
import {
  fsDocName,
  fsGetDoc,
  getProjectId,
  listCollectionBounded,
  runFirestoreTransaction,
  SUPER_ADMIN_EMAIL
} from './opsFirestore.js';
import { bumpNotifStamp } from './opsCtvNotificationBridge.js';

export const FCM_MESSAGING_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
export const FCM_SEND_TIMEOUT_MS = 4000;
export const TINGEE_PAYMENT_NOTIFICATION_TYPE = 'tingee_payment_received';
export const CTV_REQUEST_PUSH_EVENT_KINDS = Object.freeze(['created', 'confirmed', 'replied']);
export const CTV_REQUEST_NOTIFICATION_GROUP = 'ctv_requests';
export const SANDBOX_CROSS_ENV_DEVICE_SYMBOL = Symbol('TT_SANDBOX_ALLOW_CROSS_ENV_DEVICES');

const CTV_REQUEST_BELL_PREFIXES = Object.freeze({
  created: 'YÊU CẦU ĐƠN MỚI',
  confirmed: 'KHÁCH CHỐT ĐƠN',
  replied: 'PHẢN HỒI MỚI'
});
const FOUNDER_PUSH_EMAILS = new Set([SUPER_ADMIN_EMAIL, 'founder@timestravel.vn']);
const SYSTEM_ACTOR_PLACEHOLDERS = new Set(['cong ctv', 'he thong', 'system', 'portal', 'bot']);
const BANK_TRANSFER_RECEIPT_SOURCES = new Set([
  'bank_transfer',
  'receipt_bank_transfer',
  'bank',
  'chuyen_khoan',
  'ck',
  'manual_reconcile',
  'reconciled',
  'ptc_allocation',
  'voucher_create_pt',
  'reconcile_sheet_import',
  'reconcile_allocate',
  'reconcile_yellow_cell'
]);
const DIRECT_PUSH_SOURCE_TOKENS = new Set(['retail', 'guest', 'direct', 'customer', 'khach_le', 'quote_share']);

function foldPushToken(raw = '') {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .trim();
}

function cleanPushActorCandidate(raw = '') {
  const s = String(raw || '').trim();
  if (!s) return '';
  const folded = foldPushToken(s).replace(/_/g, ' ');
  if (SYSTEM_ACTOR_PLACEHOLDERS.has(folded)) return '';
  return s;
}

export function resolveReceiptPushSource(receiptSource = '', source = '') {
  const explicitToken = foldPushToken(receiptSource);
  if (explicitToken) {
    return BANK_TRANSFER_RECEIPT_SOURCES.has(explicitToken) ? 'bank_transfer' : 'qr';
  }
  const sourceToken = foldPushToken(source);
  if (sourceToken && BANK_TRANSFER_RECEIPT_SOURCES.has(sourceToken)) {
    return 'bank_transfer';
  }
  return 'qr';
}

function normalizePushSourceType(sourceType = '') {
  const tok = foldPushToken(sourceType);
  if (!tok) return '';
  if (DIRECT_PUSH_SOURCE_TOKENS.has(tok)) return 'guest';
  if (tok === 'ctv') return 'ctv';
  return tok;
}

export function normalizeCtvRequestPushEventKind(rawKind = '') {
  const norm = String(rawKind || '').trim().toLowerCase();
  if (norm === 'confirmed' || norm === 'confirm' || norm === 'confirm_booking' || norm === 'ctv_request_confirmed') {
    return 'confirmed';
  }
  if (norm === 'replied' || norm === 'reply' || norm === 'ctv_request_replied') {
    return 'replied';
  }
  return 'created';
}

export function buildCtvRequestPushCopy(eventKindOrInput = 'created', meta = {}) {
  const isObjInput = Boolean(eventKindOrInput && typeof eventKindOrInput === 'object');
  const rawInput = isObjInput ? eventKindOrInput : (meta && typeof meta === 'object' ? meta : {});
  const normKind = normalizeCtvRequestPushEventKind(
    isObjInput ? (rawInput.eventKind || rawInput.eventType || 'created') : eventKindOrInput
  );
  const normSource = normalizePushSourceType(rawInput.pushSourceType || rawInput.sourceType || '');
  const isDirect = normSource === 'guest';

  let resolvedActorName = '';
  let resolvedGuestName = '';
  if (normKind === 'confirmed') {
    resolvedGuestName = cleanPushActorCandidate(rawInput.customerName || rawInput.guestName || '');
    resolvedActorName = cleanPushActorCandidate(rawInput.customerName || rawInput.guestName || rawInput.actorName || '');
  } else if (normKind === 'replied') {
    resolvedActorName = cleanPushActorCandidate(
      rawInput.actorName || rawInput.ctvName || rawInput.customerName || rawInput.guestName || ''
    );
  } else if (isDirect) {
    resolvedActorName = cleanPushActorCandidate(
      rawInput.customerName || rawInput.actorName || rawInput.guestName || ''
    );
  } else {
    resolvedActorName = cleanPushActorCandidate(rawInput.ctvName || rawInput.actorName || '');
  }

  return buildSalesCtvEventPushCopy({
    eventKind: normKind,
    actorName: resolvedActorName,
    guestName: resolvedGuestName,
    sourceType: normSource,
    hotelName: rawInput.hotelName || rawInput.serviceTitle || '',
    dateRange: rawInput.dateRange || '',
    checkIn: rawInput.checkIn || '',
    checkOut: rawInput.checkOut || '',
    roomCount: rawInput.roomCount ?? rawInput.roomsCount ?? '',
    orderCode: rawInput.orderCode || rawInput.linkedOrderCode || '',
    requestCode: rawInput.requestCode || rawInput.shortCode || ''
  });
}

const COMPANY_SALES_EMAIL_DOMAIN = '@timestravel.vn';

function normalizeValidSalesEmailCandidate(raw) {
  const s = sanitizeOpsText(raw || '', 160).toLowerCase();
  if (!s || !s.includes('@') || /\s|,|;/.test(s)) return '';
  return s;
}

/**
 * Prefer verified company email (@timestravel.vn) from workEmail / companyEmail / verifiedWorkEmail
 * or linkedEmails before falling back to klvEmail || loginEmail || email.
 */
export function pickPreferredCompanySalesEmail(record = null, fallbackEmail = '') {
  const rec = (record && typeof record === 'object') ? record : {};
  const companyPriorityFields = [
    rec.verifiedWorkEmail,
    rec.workEmail,
    rec.companyEmail,
    rec.klvEmail,
    rec.loginEmail,
    rec.email,
    rec.supportEmail,
    rec.googleEmail
  ];
  for (const raw of companyPriorityFields) {
    const em = normalizeValidSalesEmailCandidate(raw);
    if (em && em.endsWith(COMPANY_SALES_EMAIL_DOMAIN)) return em;
  }
  const arrayCandidates = [
    ...(Array.isArray(rec.linkedEmails) ? rec.linkedEmails : []),
    ...(Array.isArray(rec.allEmails) ? rec.allEmails : []),
    ...(Array.isArray(rec.emails) ? rec.emails : [])
  ];
  for (const raw of arrayCandidates) {
    const em = normalizeValidSalesEmailCandidate(raw);
    if (em && em.endsWith(COMPANY_SALES_EMAIL_DOMAIN)) return em;
  }
  const fb = normalizeValidSalesEmailCandidate(fallbackEmail);
  if (fb && fb.endsWith(COMPANY_SALES_EMAIL_DOMAIN)) return fb;

  const fallbackFields = [
    rec.klvEmail,
    rec.loginEmail,
    rec.email,
    rec.workEmail,
    rec.companyEmail,
    rec.verifiedWorkEmail,
    ...arrayCandidates,
    fb
  ];
  for (const raw of fallbackFields) {
    const em = normalizeValidSalesEmailCandidate(raw);
    if (em) return em;
  }
  return '';
}

export async function lookupCompanyEmailFromIdentityMapping(env, saToken, staffId, fetcher = fetch) {
  const cleanStaffId = normalizeCanonicalStaffId(staffId || '');
  if (!env || !saToken || !cleanStaffId) return '';
  try {
    const mapSnap = await fsGetDoc(
      env,
      saToken,
      OPS_COLLECTIONS.STAFF_IDENTITY_MAPPING,
      cleanStaffId,
      fetcher
    ).catch(() => null);
    const md = mapSnap?.data || null;
    if (!md || typeof md !== 'object') return '';
    if (md.readOnlyHistory === true || md.emailVerified === false) return '';
    const st = String(md.status || '').trim().toUpperCase();
    if (st && st.startsWith('LOCKED_HISTORICAL')) return '';
    const preferred = pickPreferredCompanySalesEmail(md);
    return preferred && preferred.endsWith(COMPANY_SALES_EMAIL_DOMAIN) ? preferred : '';
  } catch (_) {
    return '';
  }
}

/**
 * Resolve Sales owner identity for push/bell/email dispatch.
 * Fast-path: 0 Firestore reads when ownerUid is already known AND email is already @timestravel.vn (or no lookup keys exist).
 * Fallback: lookup STAFF_PROFILES/{staffId}, STAFF_IDENTITY_MAPPING/{staffId}, or bounded email scan to hydrate uid & verified @timestravel.vn company email.
 */
export async function resolveSalesOwnerIdentity(
  env,
  saToken,
  {
    order = null,
    ownerUid = '',
    ownerEmail = '',
    ownerStaffId = '',
    ownerName = '',
    branchCode = '',
    matchedStaff = null
  } = {},
  fetcher = fetch
) {
  let uid = String(
    ownerUid
    || order?.salesUid
    || order?.ownerUid
    || matchedStaff?.uid
    || (Array.isArray(matchedStaff?.linkedUids) ? matchedStaff.linkedUids[0] : '')
    || ''
  ).trim();
  const rawInputEmail = normalizeValidSalesEmailCandidate(
    ownerEmail
    || order?.salesEmail
    || order?.ownerEmail
    || ''
  );
  let email = pickPreferredCompanySalesEmail(matchedStaff, rawInputEmail);
  let staffId = normalizeCanonicalStaffId(
    ownerStaffId
    || order?.salesStaffId
    || order?.ownerStaffId
    || matchedStaff?.staffId
    || ''
  );
  let name = sanitizeOpsText(
    ownerName
    || order?.salesName
    || matchedStaff?.fullName
    || matchedStaff?.name
    || '',
    80
  );
  let branch = sanitizeOpsText(
    branchCode
    || order?.branchCode
    || order?.branch
    || matchedStaff?.branchCode
    || matchedStaff?.branch
    || '',
    24
  );

  // Fast-path 0-read when ownerUid is already present AND email is already @timestravel.vn (or no DB context)
  if (uid && (email.endsWith(COMPANY_SALES_EMAIL_DOMAIN) || !env || !saToken || (!staffId && !email))) {
    return {
      ownerUid: uid,
      ownerEmail: email,
      ownerStaffId: staffId,
      ownerName: name,
      branchCode: branch
    };
  }

  if (!env || !saToken || (!staffId && !email)) {
    return {
      ownerUid: uid,
      ownerEmail: email,
      ownerStaffId: staffId,
      ownerName: name,
      branchCode: branch
    };
  }

  try {
    if (staffId) {
      const staffSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, staffId, fetcher).catch(() => null);
      const sd = staffSnap?.data || null;
      if (sd && typeof sd === 'object') {
        const linkedUid = Array.isArray(sd.linkedUids) ? String(sd.linkedUids[0] || '').trim() : '';
        if (!uid) uid = String(sd.uid || linkedUid || '').trim();
        email = pickPreferredCompanySalesEmail(sd, email);
        if (!name) name = sanitizeOpsText(sd.fullName || sd.name || '', 80);
        if (!branch) branch = sanitizeOpsText(sd.branchCode || sd.branch || '', 24);
      }
      if (!email.endsWith(COMPANY_SALES_EMAIL_DOMAIN)) {
        const mappedCompanyEmail = await lookupCompanyEmailFromIdentityMapping(env, saToken, staffId, fetcher);
        if (mappedCompanyEmail) email = mappedCompanyEmail;
      }
      if (uid && (email.endsWith(COMPANY_SALES_EMAIL_DOMAIN) || !rawInputEmail)) {
        return {
          ownerUid: uid,
          ownerEmail: email,
          ownerStaffId: staffId,
          ownerName: name,
          branchCode: branch
        };
      }
    }

    const lookupEmail = rawInputEmail || email;
    if (lookupEmail && (!uid || !email.endsWith(COMPANY_SALES_EMAIL_DOMAIN))) {
      const allStaff = await listCollectionBounded(
        env,
        saToken,
        OPS_COLLECTIONS.STAFF_PROFILES,
        { pageSize: 200, maxPages: 2, maxDocs: 400 },
        fetcher
      ).catch(() => []);
      for (const row of allStaff) {
        const sd = row?.data || {};
        const candidateEmails = new Set([
          normalizeValidSalesEmailCandidate(sd.email),
          normalizeValidSalesEmailCandidate(sd.klvEmail),
          normalizeValidSalesEmailCandidate(sd.loginEmail),
          normalizeValidSalesEmailCandidate(sd.workEmail),
          normalizeValidSalesEmailCandidate(sd.companyEmail),
          normalizeValidSalesEmailCandidate(sd.verifiedWorkEmail),
          ...(Array.isArray(sd.linkedEmails) ? sd.linkedEmails.map(normalizeValidSalesEmailCandidate) : [])
        ].filter(Boolean));
        if (candidateEmails.has(lookupEmail)) {
          const linkedUid = Array.isArray(sd.linkedUids) ? String(sd.linkedUids[0] || '').trim() : '';
          if (!uid) uid = String(sd.uid || linkedUid || '').trim();
          if (!staffId) staffId = normalizeCanonicalStaffId(sd.staffId || row.id || '');
          email = pickPreferredCompanySalesEmail(sd, email);
          if (!name) name = sanitizeOpsText(sd.fullName || sd.name || '', 80);
          if (!branch) branch = sanitizeOpsText(sd.branchCode || sd.branch || '', 24);
          break;
        }
      }
      if (staffId && !email.endsWith(COMPANY_SALES_EMAIL_DOMAIN)) {
        const mappedCompanyEmail = await lookupCompanyEmailFromIdentityMapping(env, saToken, staffId, fetcher);
        if (mappedCompanyEmail) email = mappedCompanyEmail;
      }
    }
  } catch (_) {
    // Non-fatal fallback; never crash notification dispatch
  }

  return {
    ownerUid: uid,
    ownerEmail: email,
    ownerStaffId: staffId,
    ownerName: name,
    branchCode: branch
  };
}

export function isFcmWebPushConfigured(env = {}) {
  const rawKey = typeof env?.FCM_WEB_PUSH_VAPID_KEY === 'string'
    ? env.FCM_WEB_PUSH_VAPID_KEY.trim()
    : '';
  return Boolean(
    rawKey
    && /^[A-Za-z0-9_=-]{8,256}$/.test(rawKey)
    && !/PRIVATE|BEGIN|SECRET/i.test(rawKey)
  );
}

export async function computePushDeviceDocId(token) {
  const clean = String(token || '').trim();
  if (!clean) return '';
  const hex = await sha256HexEdge(clean);
  return cleanOpsDocId(hex.slice(0, 40), 48);
}

export async function isOwnerAccountLocked(env, saToken, { dataEnv = 'pilot', uid = '', email = '' } = {}, fetcher = fetch) {
  const normEnv = dataEnv === 'live' ? 'live' : 'pilot';
  const cleanUid = String(uid || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanUid && !cleanEmail) return false;
  try {
    const regSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.ACCOUNT_LOCKS, `${normEnv}_registry`, fetcher);
    const reg = regSnap?.data || null;
    if (!reg || typeof reg !== 'object') return false;
    if (cleanUid && reg.byUid && reg.byUid[cleanUid]?.locked === true) return true;
    if (cleanEmail && reg.byEmail && reg.byEmail[cleanEmail]?.locked === true) return true;
  } catch (_) {
    // Non-fatal fallback; do not crash push delivery on transient lock registry miss
  }
  return false;
}

export async function revokeUidPushDevices(
  env,
  saToken,
  { uids = [], emails = [], staffId = '', reason = 'revoked', actorEmail = '' } = {},
  fetcher = fetch
) {
  const uidSet = new Set(
    (Array.isArray(uids) ? uids : [uids])
      .map((x) => String(x || '').trim())
      .filter(Boolean)
  );
  const emailSet = new Set(
    (Array.isArray(emails) ? emails : [emails])
      .map((x) => String(x || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const cleanStaffId = normalizeCanonicalStaffId(staffId || '');
  if (!uidSet.size && !emailSet.size && !cleanStaffId) {
    return { ok: true, deletedCount: 0, deletedDocIds: [], reason };
  }

  const allDocs = await listCollectionBounded(
    env,
    saToken,
    OPS_COLLECTIONS.PUSH_DEVICES,
    { pageSize: 200, maxPages: 3, maxDocs: 600 },
    fetcher
  ).catch(() => []);

  const toDelete = [];
  for (const row of allDocs) {
    const d = row?.data || {};
    const docUid = String(d.uid || '').trim();
    const docEmail = String(d.email || '').trim().toLowerCase();
    const docStaffId = normalizeCanonicalStaffId(d.staffId || '');
    const matched = (docUid && uidSet.has(docUid))
      || (docEmail && emailSet.has(docEmail))
      || (cleanStaffId && docStaffId === cleanStaffId);
    if (matched && row.id) {
      toDelete.push(row.id);
    }
  }

  if (!toDelete.length) {
    return { ok: true, deletedCount: 0, deletedDocIds: [], reason, actorEmail };
  }

  const deletedDocIds = [];
  const chunkSize = 100;
  for (let i = 0; i < toDelete.length; i += chunkSize) {
    const chunk = toDelete.slice(i, i + chunkSize);
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const docId of chunk) {
        tx.delete(OPS_COLLECTIONS.PUSH_DEVICES, docId);
      }
    }, { fetcher });
    deletedDocIds.push(...chunk);
  }

  return {
    ok: true,
    deletedCount: deletedDocIds.length,
    deletedDocIds,
    reason,
    actorEmail
  };
}

export function buildTingeePushNotificationDoc({
  dataEnv = 'pilot',
  ptNo = '',
  orderCode = '',
  ownerUid = '',
  ownerEmail = '',
  ownerStaffId = '',
  branchCode = '',
  amountReceived = 0,
  remainingReceivable = 0,
  paidFull,
  receiptSource = '',
  source = 'tingee_webhook',
  txCode = '',
  actorEmail = '',
  actorName = '',
  nowIso = new Date().toISOString()
} = {}) {
  const resolvedReceiptSource = resolveReceiptPushSource(receiptSource, source);
  const copy = buildSalesReceiptPushCopy({
    orderCode,
    amountReceived,
    receiptSource: resolvedReceiptSource
  });
  const remainingReceivableVnd = Math.max(0, Math.round(Number(remainingReceivable) || 0));
  const isPaidFull = typeof paidFull === 'boolean'
    ? paidFull
    : (remainingReceivableVnd === 0 && copy.amountReceivedVnd > 0);
  const cleanUid = String(ownerUid || '').trim();
  const cleanEmail = String(ownerEmail || '').trim().toLowerCase();
  const cleanStaffId = normalizeCanonicalStaffId(ownerStaffId || '');
  const ownerKey = cleanUid || cleanStaffId || cleanEmail || 'OWNER_UNKNOWN';
  const notificationId = buildPushTingeeNotificationId(ptNo, ownerKey);
  const cleanOrder = copy.orderCode;
  const cleanPt = cleanOpsDocId(String(ptNo || '').trim().toUpperCase(), 48);
  const deepLinkHash = `/#ops/order/${encodeURIComponent(cleanOrder)}`;

  return {
    notificationId,
    dataEnv: dataEnv === 'live' ? 'live' : 'pilot',
    eventId: cleanPt || cleanOrder,
    eventKind: copy.eventKind,
    receiptSource: copy.receiptSource,
    type: TINGEE_PAYMENT_NOTIFICATION_TYPE,
    kind: TINGEE_PAYMENT_NOTIFICATION_TYPE,
    group: PUSH_NOTIFICATION_GROUP_PAYMENT,
    groupLabel: 'Thanh toán',
    audience: 'internal',
    internalOnly: true,
    orderCode: cleanOrder,
    ptNo: cleanPt,
    txCode: sanitizeOpsText(txCode || '', 80),
    source: sanitizeOpsText(source || 'tingee_webhook', 48),
    amountReceivedVnd: copy.amountReceivedVnd,
    remainingReceivableVnd,
    paidFull: isPaidFull,
    title: copy.title,
    message: copy.body,
    targetUid: cleanUid,
    targetEmail: cleanEmail,
    targetStaffId: cleanStaffId,
    targetRole: '',
    branchCode: sanitizeOpsText(branchCode || '', 16),
    actorEmail: String(actorEmail || (resolvedReceiptSource === 'bank_transfer' ? '' : 'system:tingee_webhook')).trim().toLowerCase(),
    actorName: sanitizeOpsText(actorName || (resolvedReceiptSource === 'bank_transfer' ? 'Kế toán tổng hợp' : 'QR Tingee'), 80),
    isRead: false,
    readBy: [],
    linkUrl: deepLinkHash,
    klvLinkUrl: `/KLV?order=${encodeURIComponent(cleanOrder)}`,
    createdAt: nowIso
  };
}

function isInvalidFcmTokenError(httpStatus, errJson = null, errText = '') {
  const errObj = errJson?.error || {};
  const statusStr = String(errObj.status || '').toUpperCase();
  if (statusStr === 'UNREGISTERED' || statusStr === 'INVALID_ARGUMENT' || statusStr === 'NOT_FOUND') {
    return true;
  }
  const details = Array.isArray(errObj.details) ? errObj.details : [];
  for (const det of details) {
    const code = String(det?.errorCode || det?.reason || '').toUpperCase();
    if (code === 'UNREGISTERED' || code === 'INVALID_ARGUMENT' || code === 'SENDER_ID_MISMATCH') {
      return true;
    }
  }
  const rawCombined = `${String(errObj.message || '')} ${String(errText || '')}`.toUpperCase();
  if (rawCombined.includes('UNREGISTERED') || rawCombined.includes('NOT A VALID FCM REGISTRATION TOKEN')) {
    return true;
  }
  return httpStatus === 404;
}

async function sendSingleFcmMessage({
  projectId,
  fcmAccessToken,
  deviceToken,
  fcmData,
  deepLinkUrl,
  timeoutMs = FCM_SEND_TIMEOUT_MS,
  fetcher = fetch
}) {
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  let timer = null;
  if (ctrl) {
    timer = setTimeout(() => {
      try { ctrl.abort(); } catch (_) {}
    }, timeoutMs);
  }
  try {
    const res = await fetcher(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${fcmAccessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        message: {
          token: deviceToken,
          data: fcmData,
          webpush: {
            headers: {
              Urgency: 'high',
              TTL: '300'
            },
            fcm_options: {
              link: deepLinkUrl
            }
          }
        }
      }),
      ...(ctrl ? { signal: ctrl.signal } : {})
    });
    if (res.ok) {
      const okJson = await res.json().catch(() => ({}));
      return { ok: true, status: res.status, messageName: String(okJson?.name || ''), invalidToken: false };
    }
    const errText = await res.text().catch(() => '');
    let errJson = null;
    try { errJson = JSON.parse(errText); } catch (_) {}
    const invalidToken = isInvalidFcmTokenError(res.status, errJson, errText);
    return {
      ok: false,
      status: res.status,
      invalidToken,
      error: String(errJson?.error?.status || `FCM_HTTP_${res.status}`),
      message: String(errJson?.error?.message || errText).slice(0, 200)
    };
  } catch (err) {
    const isAbort = err?.name === 'AbortError' || String(err?.message || '').toLowerCase().includes('abort');
    return {
      ok: false,
      status: 0,
      invalidToken: false,
      timeout: isAbort,
      error: isAbort ? 'FCM_SEND_TIMEOUT' : 'FCM_SEND_NETWORK_ERROR',
      message: String(err?.message || 'FCM_SEND_ERROR').slice(0, 200)
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Send FCM HTTP v1 Web Push for a committed Tingee / PTC payment receipt.
 * Guaranteed Fail-Closed: catches all errors internally and NEVER throws.
 */
export async function sendTingeePaymentWebPush(
  env,
  saToken,
  {
    dataEnv = 'pilot',
    ptNo = '',
    orderCode = '',
    ownerUid = '',
    ownerEmail = '',
    ownerStaffId = '',
    amountReceived = 0,
    remainingReceivable = 0,
    paidFull,
    receiptSource = '',
    source = 'tingee_webhook',
    allowCrossEnvDevices = false
  } = {},
  {
    fetcher = fetch,
    nowIso = new Date().toISOString(),
    timeoutMs = FCM_SEND_TIMEOUT_MS,
    forceAllowUnconfigured = false,
    allowCrossEnvDevices: optAllowCrossEnvDevices = false
  } = {}
) {
  const normEnv = dataEnv === 'live' ? 'live' : 'pilot';
  const effectiveAllowCrossEnv = Boolean(
    allowCrossEnvDevices === true
    || optAllowCrossEnvDevices === true
    || env?.[SANDBOX_CROSS_ENV_DEVICE_SYMBOL] === true
  );
  const cleanUid = String(ownerUid || '').trim();
  const cleanEmail = String(ownerEmail || '').trim().toLowerCase();
  const cleanStaffId = normalizeCanonicalStaffId(ownerStaffId || '');
  const ownerKey = cleanUid || cleanStaffId || cleanEmail || 'OWNER_UNKNOWN';
  const resolvedReceiptSource = resolveReceiptPushSource(receiptSource, source);
  const baseCopy = buildSalesReceiptPushCopy({
    orderCode,
    amountReceived,
    receiptSource: resolvedReceiptSource
  });
  const remainingReceivableVnd = Math.max(0, Math.round(Number(remainingReceivable) || 0));
  const isPaidFull = typeof paidFull === 'boolean'
    ? paidFull
    : (remainingReceivableVnd === 0 && baseCopy.amountReceivedVnd > 0);
  const copy = {
    ...baseCopy,
    remainingReceivableVnd,
    paidFull: isPaidFull
  };
  const deliveryId = buildPushTingeeNotificationId(ptNo, ownerKey);

  try {
    // 1. Fail-Closed when VAPID key is not configured (0 external FCM fetches, 0 error crash)
    if (!forceAllowUnconfigured && !isFcmWebPushConfigured(env)) {
      console.warn('[fcmEdgePush] PUSH_NOT_CONFIGURED', { deliveryId, orderCode: copy.orderCode, dataEnv: normEnv });
      return {
        ok: false,
        skipped: true,
        reason: 'PUSH_NOT_CONFIGURED',
        deliveryId,
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        copy
      };
    }

    if (!cleanUid && !cleanEmail && !cleanStaffId) {
      return {
        ok: true,
        skipped: true,
        reason: 'MISSING_OWNER_IDENTITY',
        deliveryId,
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        copy
      };
    }

    // 2. Atomic Idempotency Claim in ops_push_deliveries/{PUSH_TINGEE__<ptNo>__<ownerUid>}
    const claim = await runFirestoreTransaction(env, saToken, async (tx) => {
      const delName = fsDocName(env, OPS_COLLECTIONS.PUSH_DELIVERIES, deliveryId);
      const snapMap = await tx.batchGet([delName]);
      const existing = snapMap.get(delName);
      if (existing?.exists && existing.data) {
        return { alreadyExists: true, record: existing.data };
      }
      tx.set(OPS_COLLECTIONS.PUSH_DELIVERIES, deliveryId, {
        deliveryId,
        dataEnv: normEnv,
        ptNo: cleanOpsDocId(String(ptNo || '').trim().toUpperCase(), 48),
        orderCode: copy.orderCode,
        ownerUid: cleanUid,
        ownerEmail: cleanEmail,
        ownerStaffId: cleanStaffId,
        source: sanitizeOpsText(source || 'tingee_webhook', 48),
        title: copy.title,
        status: 'in_progress',
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        createdAt: nowIso,
        updatedAt: nowIso
      });
      return { alreadyExists: false, record: null };
    }, { fetcher });

    if (claim.alreadyExists) {
      return {
        ok: true,
        idempotent: true,
        skipped: true,
        reason: 'ALREADY_DELIVERED',
        deliveryId,
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        copy
      };
    }

    // 3. Respect account login lock (locked staff must NEVER receive push)
    let locked = await isOwnerAccountLocked(env, saToken, { dataEnv: normEnv, uid: cleanUid, email: cleanEmail }, fetcher);
    if (!locked && effectiveAllowCrossEnv && normEnv !== 'live') {
      locked = await isOwnerAccountLocked(env, saToken, { dataEnv: 'live', uid: cleanUid, email: cleanEmail }, fetcher);
    }
    if (locked) {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        tx.set(OPS_COLLECTIONS.PUSH_DELIVERIES, deliveryId, {
          status: 'skipped_locked',
          updatedAt: nowIso
        }, { updateMask: ['status', 'updatedAt'] });
      }, { fetcher }).catch(() => {});
      return {
        ok: true,
        skipped: true,
        reason: 'ACCOUNT_LOCKED',
        deliveryId,
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        copy
      };
    }

    // 4. Load active push devices owned strictly by this Sales owner
    const allDeviceDocs = await listCollectionBounded(
      env,
      saToken,
      OPS_COLLECTIONS.PUSH_DEVICES,
      { pageSize: 200, maxPages: 3, maxDocs: 600 },
      fetcher
    );
    const ownerDevices = [];
    for (const row of allDeviceDocs) {
      const d = row?.data || {};
      if (!d.token || d.active === false || d.revoked === true) continue;
      if (!effectiveAllowCrossEnv && d.dataEnv && d.dataEnv !== normEnv) continue;
      const devUid = String(d.uid || '').trim();
      const devEmail = String(d.email || '').trim().toLowerCase();
      const devStaffId = normalizeCanonicalStaffId(d.staffId || '');

      let isOwnerMatch = false;
      if (cleanUid) {
        // Strict UID match when ownerUid is known (shared device overwrite guarantees 0 cross-sales leak!)
        isOwnerMatch = devUid === cleanUid;
      } else if (cleanEmail) {
        isOwnerMatch = devEmail === cleanEmail;
      } else if (cleanStaffId) {
        isOwnerMatch = devStaffId === cleanStaffId;
      }
      if (!isOwnerMatch) continue;
      ownerDevices.push({ docId: row.id, ...d });
    }

    if (!ownerDevices.length) {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        tx.set(OPS_COLLECTIONS.PUSH_DELIVERIES, deliveryId, {
          status: 'no_devices',
          deviceCount: 0,
          updatedAt: nowIso
        }, { updateMask: ['status', 'deviceCount', 'updatedAt'] });
      }, { fetcher }).catch(() => {});
      return {
        ok: true,
        skipped: true,
        reason: 'NO_REGISTERED_DEVICES',
        deliveryId,
        deviceCount: 0,
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        copy
      };
    }

    // 5. Acquire FCM OAuth token via Cloudflare Edge WebCrypto (0-Token)
    const fcmAccessToken = await getCachedGoogleSaAccessToken(env, FCM_MESSAGING_SCOPE, fetcher);
    const projectId = getProjectId(env);
    const noticeId = await sha256HexEdge(deliveryId);
    const deepLinkUrl = `/#ops/order/${encodeURIComponent(copy.orderCode)}`;
    const fcmData = {
      ttPush: '1',
      ttView: 'ops_order',
      eventKind: copy.eventKind,
      receiptSource: copy.receiptSource,
      noticeId,
      deliveryId,
      orderCode: copy.orderCode,
      ptNo: cleanOpsDocId(String(ptNo || '').trim().toUpperCase(), 48),
      title: copy.title,
      body: copy.body,
      amountReceivedVnd: String(copy.amountReceivedVnd),
      remainingReceivableVnd: String(copy.remainingReceivableVnd),
      paidFull: copy.paidFull ? '1' : '0',
      group: PUSH_NOTIFICATION_GROUP_PAYMENT,
      url: deepLinkUrl
    };

    // 6. Fan-out FCM HTTP v1 to all active owner devices with 4000ms per-device timeout
    const results = await Promise.all(
      ownerDevices.map(async (dev) => {
        const res = await sendSingleFcmMessage({
          projectId,
          fcmAccessToken,
          deviceToken: dev.token,
          fcmData,
          deepLinkUrl,
          timeoutMs,
          fetcher
        });
        return { dev, res };
      })
    );

    let sentCount = 0;
    let failedCount = 0;
    const invalidDocIds = [];
    const errors = [];
    for (const { dev, res } of results) {
      if (res.ok) {
        sentCount += 1;
      } else {
        failedCount += 1;
        errors.push({ docId: dev.docId, error: res.error, status: res.status });
        if (res.invalidToken && dev.docId) {
          invalidDocIds.push(dev.docId);
        }
      }
    }

    // 7. Auto-clean UNREGISTERED / INVALID_ARGUMENT tokens
    if (invalidDocIds.length > 0) {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        for (const docId of invalidDocIds) {
          tx.delete(OPS_COLLECTIONS.PUSH_DEVICES, docId);
        }
      }, { fetcher }).catch(() => {});
    }

    // 8. Finalize delivery ledger
    const finalStatus = sentCount > 0 ? 'sent' : 'failed';
    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.PUSH_DELIVERIES, deliveryId, {
        status: finalStatus,
        deviceCount: ownerDevices.length,
        sentCount,
        failedCount,
        cleanedInvalidCount: invalidDocIds.length,
        updatedAt: nowIso
      }, { updateMask: ['status', 'deviceCount', 'sentCount', 'failedCount', 'cleanedInvalidCount', 'updatedAt'] });
    }, { fetcher }).catch(() => {});

    if (failedCount > 0 && sentCount === 0) {
      console.warn('[fcmEdgePush] PUSH_SEND_ERROR', { deliveryId, orderCode: copy.orderCode, failedCount, cleanedInvalidCount: invalidDocIds.length });
    }

    return {
      ok: sentCount > 0 || invalidDocIds.length > 0,
      deliveryId,
      deviceCount: ownerDevices.length,
      sentCount,
      failedCount,
      cleanedInvalidCount: invalidDocIds.length,
      cleanedDocIds: invalidDocIds,
      errors,
      copy
    };
  } catch (err) {
    console.warn('[fcmEdgePush] PUSH_SEND_ERROR', { deliveryId, orderCode: copy.orderCode, error: err?.message || 'UNKNOWN' });
    return {
      ok: false,
      error: 'PUSH_SEND_ERROR',
      message: String(err?.message || 'PUSH_SEND_ERROR').slice(0, 200),
      deliveryId,
      sentCount: 0,
      failedCount: 0,
      cleanedInvalidCount: 0,
      copy
    };
  }
}

export function buildPushCtvRequestDeliveryId(eventKind = 'created', eventId = '', recipientKey = '') {
  const normKind = normalizeCtvRequestPushEventKind(eventKind);
  const cleanEvent = cleanOpsDocId(String(eventId || '').trim(), 56) || 'EVT_UNKNOWN';
  const cleanRec = cleanOpsDocId(String(recipientKey || '').trim(), 48) || 'REC_UNKNOWN';
  return cleanOpsDocId(`PUSH_CTVREQ__${normKind}__${cleanEvent}__${cleanRec}`, 128);
}

/**
 * Build deterministic ops_notifications bell document for CTV/Guest request events.
 */
export function buildOpsCtvRequestNotificationDoc({
  dataEnv = 'pilot',
  eventKind = '',
  eventType = '',
  eventId = '',
  requestId = '',
  shortCode = '',
  requestCode = '',
  sourceType = '',
  serviceTitle = '',
  summaryText = '',
  linkedOrderCode = '',
  recipientUid = '',
  recipientEmail = '',
  recipientStaffId = '',
  targetRole = '',
  includeFounderRole = false,
  branchCode = '',
  actorEmail = '',
  actorName = '',
  nowIso = new Date().toISOString()
} = {}) {
  const normEnv = dataEnv === 'live' ? 'live' : 'pilot';
  const normKind = normalizeCtvRequestPushEventKind(eventKind || eventType);
  const cleanRequestId = cleanOpsDocId(String(requestId || '').trim(), 120);
  const cleanShortCode = cleanOpsDocId(String(shortCode || requestCode || cleanRequestId).trim().toUpperCase(), 48);
  const cleanOrderCode = cleanOpsDocId(String(linkedOrderCode || '').trim().toUpperCase(), 48);
  const cleanEventId = cleanOpsDocId(String(eventId || cleanRequestId || cleanShortCode || 'evt').trim(), 64);
  const cleanUid = String(recipientUid || '').trim();
  const cleanEmail = String(recipientEmail || '').trim().toLowerCase();
  const cleanStaffId = normalizeCanonicalStaffId(recipientStaffId || '');
  const cleanTargetRole = includeFounderRole
    ? 'founder'
    : String(targetRole || '').trim().toLowerCase();
  const recipientKey = cleanUid || cleanStaffId || cleanEmail || (includeFounderRole ? 'role_founder' : 'unknown');
  const notificationId = buildPushCtvRequestDeliveryId(normKind, cleanEventId, recipientKey);
  const prefix = CTV_REQUEST_BELL_PREFIXES[normKind] || CTV_REQUEST_BELL_PREFIXES.created;
  const title = cleanShortCode ? `${prefix} | ${cleanShortCode}` : prefix;
  const msgParts = [
    sanitizeOpsText(serviceTitle || '', 120),
    sanitizeOpsText(summaryText || '', 180)
  ].filter(Boolean);
  const message = sanitizeOpsText(msgParts.join(' — ') || buildCtvRequestPushCopy(normKind).body, 320);
  const klvLinkUrl = cleanRequestId
    ? `/KLV?tab=ctv_requests&requestId=${encodeURIComponent(cleanRequestId)}`
    : '/KLV?tab=ctv_requests';

  return {
    notificationId,
    dataEnv: normEnv,
    eventId: cleanEventId,
    eventKind: normKind,
    eventType: normKind,
    type: `ctv_request_${normKind}`,
    kind: `ctv_request_${normKind}`,
    group: CTV_REQUEST_NOTIFICATION_GROUP,
    groupLabel: 'Yêu cầu CTV',
    audience: 'internal',
    internalOnly: true,
    requestId: cleanRequestId,
    requestCode: cleanShortCode,
    shortCode: cleanShortCode,
    orderCode: cleanOrderCode,
    sourceType: sanitizeOpsText(sourceType || '', 32),
    title,
    message,
    targetUid: cleanUid,
    targetEmail: cleanEmail,
    targetStaffId: cleanStaffId,
    targetRole: cleanTargetRole,
    branchCode: sanitizeOpsText(branchCode || '', 24),
    actorEmail: String(actorEmail || 'system:ctv_request').trim().toLowerCase(),
    actorName: sanitizeOpsText(actorName || 'Cổng CTV', 80),
    isRead: false,
    readBy: [],
    linkUrl: klvLinkUrl,
    klvLinkUrl,
    createdAt: nowIso
  };
}

function isFounderPushDevice(deviceDoc = {}) {
  const devEmail = String(deviceDoc.email || '').trim().toLowerCase();
  const devRole = String(deviceDoc.staffRole || deviceDoc.role || '').trim().toLowerCase();
  const devStaffId = normalizeCanonicalStaffId(deviceDoc.staffId || '');
  return Boolean(
    deviceDoc.isSuperAdmin === true
    || deviceDoc.isFounderViewer === true
    || devRole === 'super_admin'
    || devRole === 'founder'
    || devStaffId === 'NV001'
    || (devEmail && FOUNDER_PUSH_EMAILS.has(devEmail))
  );
}

/**
 * Send ZERO-PII FCM HTTP v1 Web Push for CTV/Guest request events (created | confirmed | replied).
 * - Strictly 0 guest name, 0 phone, 0 email, 0 price, 0 NET on lock screen.
 * - Atomic idempotency at ops_push_deliveries/PUSH_CTVREQ__<eventKind>__<eventId>__<recipientKey>.
 * - Fail-Closed (returns PUSH_NOT_CONFIGURED when FCM_WEB_PUSH_VAPID_KEY missing, never throws).
 * - Respects account_locks and Pilot Firewall device isolation.
 */
export async function sendOpsCtvRequestWebPush(
  env,
  saToken,
  {
    dataEnv = 'pilot',
    eventKind = '',
    eventType = '',
    eventId = '',
    requestId = '',
    shortCode = '',
    requestCode = '',
    actorName = '',
    ctvName = '',
    customerName = '',
    guestName = '',
    sourceType = '',
    pushSourceType = '',
    hotelName = '',
    serviceTitle = '',
    dateRange = '',
    checkIn = '',
    checkOut = '',
    roomCount = '',
    roomsCount = '',
    orderCode = '',
    linkedOrderCode = '',
    recipientUid = '',
    recipientEmail = '',
    recipientStaffId = '',
    includeFounderRole = false,
    allowCrossEnvDevices = false
  } = {},
  {
    fetcher = fetch,
    nowIso = new Date().toISOString(),
    timeoutMs = FCM_SEND_TIMEOUT_MS,
    forceAllowUnconfigured = false,
    allowCrossEnvDevices: optAllowCrossEnvDevices = false
  } = {}
) {
  const normEnv = dataEnv === 'live' ? 'live' : 'pilot';
  const effectiveAllowCrossEnv = Boolean(
    allowCrossEnvDevices === true
    || optAllowCrossEnvDevices === true
    || env?.[SANDBOX_CROSS_ENV_DEVICE_SYMBOL] === true
  );
  const cleanRequestId = cleanOpsDocId(String(requestId || '').trim(), 120);
  const cleanShortCode = cleanOpsDocId(String(shortCode || requestCode || '').trim().toUpperCase(), 48);
  const cleanOrderCode = cleanOpsDocId(String(orderCode || linkedOrderCode || '').trim().toUpperCase(), 48);
  const copy = buildCtvRequestPushCopy(eventKind || eventType, {
    actorName,
    ctvName,
    customerName,
    guestName,
    sourceType: pushSourceType || sourceType,
    hotelName: hotelName || serviceTitle,
    dateRange,
    checkIn,
    checkOut,
    roomCount: roomCount !== '' && roomCount !== undefined && roomCount !== null ? roomCount : roomsCount,
    orderCode: cleanOrderCode,
    requestCode: cleanShortCode
  });
  const cleanEventId = cleanOpsDocId(String(eventId || cleanRequestId || cleanShortCode || 'evt').trim(), 56);
  const cleanUid = String(recipientUid || '').trim();
  const cleanEmail = String(recipientEmail || '').trim().toLowerCase();
  const cleanStaffId = normalizeCanonicalStaffId(recipientStaffId || '');
  const emailHashKey = cleanEmail ? `e_${(await sha256HexEdge(cleanEmail)).slice(0, 12)}` : '';
  const recipientKey = cleanUid || cleanStaffId || emailHashKey || (includeFounderRole ? 'role_founder' : 'unknown');
  const deliveryId = buildPushCtvRequestDeliveryId(copy.eventKind, cleanEventId, recipientKey);

  try {
    // 1. Fail-Closed when VAPID key is not configured
    if (!forceAllowUnconfigured && !isFcmWebPushConfigured(env)) {
      console.warn('[fcmEdgePush] PUSH_NOT_CONFIGURED', { deliveryId, eventKind: copy.eventKind, dataEnv: normEnv });
      return {
        ok: false,
        skipped: true,
        idempotent: false,
        reason: 'PUSH_NOT_CONFIGURED',
        deliveryId,
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        copy
      };
    }

    if (!cleanUid && !cleanEmail && !cleanStaffId && !includeFounderRole) {
      return {
        ok: true,
        skipped: true,
        idempotent: false,
        reason: 'MISSING_RECIPIENT_IDENTITY',
        deliveryId,
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        copy
      };
    }

    // 2. Atomic Idempotency Claim in ops_push_deliveries/{deliveryId}
    const claim = await runFirestoreTransaction(env, saToken, async (tx) => {
      const delName = fsDocName(env, OPS_COLLECTIONS.PUSH_DELIVERIES, deliveryId);
      const snapMap = await tx.batchGet([delName]);
      const existing = snapMap.get(delName);
      if (existing?.exists && existing.data) {
        return { alreadyExists: true, record: existing.data };
      }
      tx.set(OPS_COLLECTIONS.PUSH_DELIVERIES, deliveryId, {
        deliveryId,
        dataEnv: normEnv,
        ttView: 'ctv_request',
        eventKind: copy.eventKind,
        eventId: cleanEventId,
        requestId: cleanRequestId,
        requestCode: cleanShortCode,
        recipientUid: cleanUid,
        recipientStaffId: cleanStaffId,
        includeFounderRole: Boolean(includeFounderRole),
        title: copy.title,
        status: 'in_progress',
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        createdAt: nowIso,
        updatedAt: nowIso
      });
      return { alreadyExists: false, record: null };
    }, { fetcher });

    if (claim.alreadyExists) {
      return {
        ok: true,
        skipped: true,
        idempotent: true,
        reason: 'ALREADY_DELIVERED',
        deliveryId,
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        copy
      };
    }

    // 3. Respect account login lock for direct recipient (when not founder-role-only)
    if (cleanUid || cleanEmail) {
      let locked = await isOwnerAccountLocked(env, saToken, { dataEnv: normEnv, uid: cleanUid, email: cleanEmail }, fetcher);
      if (!locked && effectiveAllowCrossEnv && normEnv !== 'live') {
        locked = await isOwnerAccountLocked(env, saToken, { dataEnv: 'live', uid: cleanUid, email: cleanEmail }, fetcher);
      }
      if (locked && !includeFounderRole) {
        await runFirestoreTransaction(env, saToken, async (tx) => {
          tx.set(OPS_COLLECTIONS.PUSH_DELIVERIES, deliveryId, {
            status: 'skipped_locked',
            updatedAt: nowIso
          }, { updateMask: ['status', 'updatedAt'] });
        }, { fetcher }).catch(() => {});
        return {
          ok: true,
          skipped: true,
          idempotent: false,
          reason: 'ACCOUNT_LOCKED',
          deliveryId,
          sentCount: 0,
          failedCount: 0,
          cleanedInvalidCount: 0,
          copy
        };
      }
    }

    // 4. Load active push devices matching recipient and/or Founder role, honoring Pilot Firewall & locks
    const allDeviceDocs = await listCollectionBounded(
      env,
      saToken,
      OPS_COLLECTIONS.PUSH_DEVICES,
      { pageSize: 200, maxPages: 3, maxDocs: 600 },
      fetcher
    );
    const lockCache = new Map();
    const checkDeviceOwnerLocked = async (devUid, devEmail) => {
      const key = `${devUid}|${devEmail}`;
      if (lockCache.has(key)) return lockCache.get(key);
      let isLocked = await isOwnerAccountLocked(env, saToken, { dataEnv: normEnv, uid: devUid, email: devEmail }, fetcher);
      if (!isLocked && effectiveAllowCrossEnv && normEnv !== 'live') {
        isLocked = await isOwnerAccountLocked(env, saToken, { dataEnv: 'live', uid: devUid, email: devEmail }, fetcher);
      }
      lockCache.set(key, isLocked);
      return isLocked;
    };

    const matchedDevices = [];
    const seenDocIds = new Set();
    for (const row of allDeviceDocs) {
      const d = row?.data || {};
      if (!row?.id || seenDocIds.has(row.id)) continue;
      if (!d.token || d.active === false || d.revoked === true) continue;
      // Pilot Firewall isolation: never cross-deliver to a device pinned to the opposite environment
      // unless explicitly authorized by Founder Pilot Sandbox (allowCrossEnvDevices === true).
      if (!effectiveAllowCrossEnv && d.dataEnv && d.dataEnv !== normEnv) continue;

      const devUid = String(d.uid || '').trim();
      const devEmail = String(d.email || '').trim().toLowerCase();
      const devStaffId = normalizeCanonicalStaffId(d.staffId || '');

      let isDirectMatch = false;
      if (cleanUid) {
        isDirectMatch = devUid === cleanUid;
      } else if (cleanEmail) {
        isDirectMatch = devEmail === cleanEmail;
      } else if (cleanStaffId) {
        isDirectMatch = devStaffId === cleanStaffId;
      }

      const isFounderMatch = Boolean(includeFounderRole && isFounderPushDevice(d));
      if (!isDirectMatch && !isFounderMatch) continue;

      if (await checkDeviceOwnerLocked(devUid, devEmail)) continue;
      seenDocIds.add(row.id);
      matchedDevices.push({ docId: row.id, ...d });
    }

    if (!matchedDevices.length) {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        tx.set(OPS_COLLECTIONS.PUSH_DELIVERIES, deliveryId, {
          status: 'no_devices',
          deviceCount: 0,
          updatedAt: nowIso
        }, { updateMask: ['status', 'deviceCount', 'updatedAt'] });
      }, { fetcher }).catch(() => {});
      return {
        ok: true,
        skipped: true,
        idempotent: false,
        reason: 'NO_REGISTERED_DEVICES',
        deliveryId,
        deviceCount: 0,
        sentCount: 0,
        failedCount: 0,
        cleanedInvalidCount: 0,
        copy
      };
    }

    // 5. Acquire FCM OAuth token & construct STRICT 0-PII data payload
    const fcmAccessToken = await getCachedGoogleSaAccessToken(env, FCM_MESSAGING_SCOPE, fetcher);
    const projectId = getProjectId(env);
    const noticeId = await sha256HexEdge(deliveryId);
    const deepLinkUrl = cleanRequestId
      ? `/KLV?tab=ctv_requests&requestId=${encodeURIComponent(cleanRequestId)}`
      : '/KLV?tab=ctv_requests';
    const fcmData = {
      ttPush: '1',
      ttView: 'ctv_request',
      eventKind: copy.eventKind,
      eventType: copy.eventKind,
      noticeId,
      deliveryId,
      requestId: cleanRequestId,
      requestCode: cleanShortCode,
      shortCode: cleanShortCode,
      title: copy.title,
      body: copy.body,
      url: deepLinkUrl
    };

    // 6. Fan-out FCM HTTP v1 with per-device timeout
    const results = await Promise.all(
      matchedDevices.map(async (dev) => {
        const res = await sendSingleFcmMessage({
          projectId,
          fcmAccessToken,
          deviceToken: dev.token,
          fcmData,
          deepLinkUrl,
          timeoutMs,
          fetcher
        });
        return { dev, res };
      })
    );

    let sentCount = 0;
    let failedCount = 0;
    const invalidDocIds = [];
    const errors = [];
    for (const { dev, res } of results) {
      if (res.ok) {
        sentCount += 1;
      } else {
        failedCount += 1;
        errors.push({ docId: dev.docId, error: res.error, status: res.status });
        if (res.invalidToken && dev.docId) {
          invalidDocIds.push(dev.docId);
        }
      }
    }

    // 7. Auto-clean invalid FCM tokens
    if (invalidDocIds.length > 0) {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        for (const docId of invalidDocIds) {
          tx.delete(OPS_COLLECTIONS.PUSH_DEVICES, docId);
        }
      }, { fetcher }).catch(() => {});
    }

    // 8. Finalize delivery ledger
    const finalStatus = sentCount > 0 ? 'sent' : 'failed';
    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.PUSH_DELIVERIES, deliveryId, {
        status: finalStatus,
        deviceCount: matchedDevices.length,
        sentCount,
        failedCount,
        cleanedInvalidCount: invalidDocIds.length,
        updatedAt: nowIso
      }, { updateMask: ['status', 'deviceCount', 'sentCount', 'failedCount', 'cleanedInvalidCount', 'updatedAt'] });
    }, { fetcher }).catch(() => {});

    return {
      ok: sentCount > 0 || invalidDocIds.length > 0,
      skipped: false,
      idempotent: false,
      reason: sentCount > 0 ? 'SENT' : 'FCM_SEND_FAILED',
      deliveryId,
      deviceCount: matchedDevices.length,
      sentCount,
      failedCount,
      cleanedInvalidCount: invalidDocIds.length,
      cleanedDocIds: invalidDocIds,
      errors,
      copy
    };
  } catch (err) {
    console.warn('[fcmEdgePush] CTV_PUSH_SEND_ERROR', { deliveryId, eventKind: copy.eventKind, error: err?.message || 'UNKNOWN' });
    return {
      ok: false,
      skipped: false,
      idempotent: false,
      reason: 'PUSH_SEND_ERROR',
      error: 'PUSH_SEND_ERROR',
      message: String(err?.message || 'PUSH_SEND_ERROR').slice(0, 200),
      deliveryId,
      sentCount: 0,
      failedCount: 0,
      cleanedInvalidCount: 0,
      copy
    };
  }
}

/**
 * One-touch Fail-Closed helper for M34.04 receipt endpoints (tingee-webhook, mb-vietqr-webhook,
 * ops-vouchers, ops-reconcile) after committing a real PT receipt:
 *   1) Resolves Sales owner identity (0-read fast-path when ownerUid is already present)
 *   2) Optionally writes idempotent payment bell doc (when writeBellDoc === true)
 *   3) Sends Web Push via sendTingeePaymentWebPush
 *   4) Bumps per-recipient notif_stamp (unless skipStampBump === true for batch callers)
 * Guaranteed Fail-Closed: NEVER throws and supports Cloudflare waitUntil().
 */
export function dispatchReceiptNotificationAfterCommit(
  env,
  saToken,
  payload = {},
  {
    fetcher = fetch,
    nowIso = new Date().toISOString(),
    waitUntil = null,
    timeoutMs = FCM_SEND_TIMEOUT_MS,
    forceAllowUnconfigured = false,
    allowCrossEnvDevices = false
  } = {}
) {
  const run = async () => {
    const normEnv = payload.dataEnv === 'live' ? 'live' : 'pilot';
    const effectiveAllowCrossEnv = Boolean(
      payload.allowCrossEnvDevices === true
      || allowCrossEnvDevices === true
      || env?.[SANDBOX_CROSS_ENV_DEVICE_SYMBOL] === true
    );
    const effectivePtNo = String(payload.ptNo || payload.voucherNo || payload.dedupKey || '').trim().toUpperCase();
    const orderCode = String(payload.orderCode || payload.order?.orderCode || '').trim().toUpperCase();

    const owner = await resolveSalesOwnerIdentity(
      env,
      saToken,
      {
        order: payload.order || null,
        ownerUid: payload.ownerUid || '',
        ownerEmail: payload.ownerEmail || '',
        ownerStaffId: payload.ownerStaffId || '',
        ownerName: payload.ownerName || '',
        branchCode: payload.branchCode || '',
        matchedStaff: payload.matchedStaff || null
      },
      fetcher
    );

    const resolvedReceiptSource = resolveReceiptPushSource(payload.receiptSource, payload.source);

    let bellResult = { skipped: true, reason: 'SKIP_BELL_WRITE' };
    if (payload.writeBellDoc === true && (owner.ownerUid || owner.ownerEmail || owner.ownerStaffId)) {
      try {
        const bellDoc = buildTingeePushNotificationDoc({
          dataEnv: normEnv,
          ptNo: effectivePtNo,
          orderCode,
          ownerUid: owner.ownerUid,
          ownerEmail: owner.ownerEmail,
          ownerStaffId: owner.ownerStaffId,
          branchCode: owner.branchCode,
          amountReceived: payload.amountReceived,
          remainingReceivable: payload.remainingReceivable,
          paidFull: payload.paidFull,
          receiptSource: resolvedReceiptSource,
          source: payload.source || 'receipt_commit',
          txCode: payload.txCode || '',
          actorEmail: payload.actorEmail || '',
          actorName: payload.actorName || '',
          nowIso
        });
        if (payload.isSandboxTest === true) {
          bellDoc.isSandboxTest = true;
          bellDoc.isTestData = true;
        }
        const writeRes = await runFirestoreTransaction(env, saToken, async (tx) => {
          const docName = fsDocName(env, OPS_COLLECTIONS.NOTIFICATIONS, bellDoc.notificationId);
          const snap = await tx.batchGet([docName]);
          if (snap.get(docName)?.exists) {
            return { ok: true, idempotent: true, notificationId: bellDoc.notificationId };
          }
          tx.set(OPS_COLLECTIONS.NOTIFICATIONS, bellDoc.notificationId, bellDoc);
          return { ok: true, idempotent: false, notificationId: bellDoc.notificationId };
        }, { fetcher });
        bellResult = { skipped: false, ...writeRes };
      } catch (err) {
        bellResult = { ok: false, skipped: false, error: String(err?.message || 'BELL_WRITE_ERROR').slice(0, 160) };
      }
    }

    const webPush = await sendTingeePaymentWebPush(
      env,
      saToken,
      {
        dataEnv: normEnv,
        ptNo: effectivePtNo,
        orderCode,
        ownerUid: owner.ownerUid,
        ownerEmail: owner.ownerEmail,
        ownerStaffId: owner.ownerStaffId,
        amountReceived: payload.amountReceived,
        remainingReceivable: payload.remainingReceivable,
        paidFull: payload.paidFull,
        receiptSource: resolvedReceiptSource,
        source: payload.source || 'receipt_commit',
        allowCrossEnvDevices: effectiveAllowCrossEnv
      },
      { fetcher, nowIso, timeoutMs, forceAllowUnconfigured, allowCrossEnvDevices: effectiveAllowCrossEnv }
    );

    let stamp = { skipped: true, reason: 'SKIP_STAMP_BUMP' };
    if (payload.skipStampBump !== true && (owner.ownerUid || owner.ownerEmail || owner.ownerStaffId)) {
      stamp = await bumpNotifStamp(
        env,
        saToken,
        {
          dataEnv: normEnv,
          recipientIdentities: [{
            uid: owner.ownerUid,
            email: owner.ownerEmail,
            staffId: owner.ownerStaffId
          }],
          eventType: TINGEE_PAYMENT_NOTIFICATION_TYPE
        },
        fetcher
      );
    }

    return {
      ok: true,
      dataEnv: normEnv,
      ptNo: effectivePtNo,
      orderCode,
      owner,
      bell: bellResult,
      webPush,
      stamp
    };
  };

  const task = run().catch((err) => ({
    ok: false,
    error: String(err?.message || 'RECEIPT_NOTIFICATION_ERROR').slice(0, 200)
  }));
  if (typeof waitUntil === 'function') {
    try { waitUntil(task); } catch (_) {}
  }
  return task;
}

/**
 * Safe Live/Pilot self-test push to the authenticated staff member's own registered device(s).
 * ZERO writes to orders, vouchers, notifications, or push_deliveries (zero test garbage on Live).
 * Auto-cleans UNREGISTERED / INVALID_ARGUMENT tokens from ops_push_devices.
 */
export async function sendSelfTestWebPush(
  env,
  saToken,
  {
    uid = '',
    email = '',
    deviceToken = '',
    dataEnv = 'live'
  } = {},
  {
    fetcher = fetch,
    nowMs = Date.now(),
    timeoutMs = FCM_SEND_TIMEOUT_MS
  } = {}
) {
  const cleanUid = String(uid || '').trim();
  const cleanToken = String(deviceToken || '').trim();
  if (!cleanUid) {
    return { ok: false, error: 'MISSING_UID', sentCount: 0, failedCount: 0, cleanedInvalidCount: 0 };
  }
  if (!isFcmWebPushConfigured(env)) {
    return {
      ok: false,
      error: 'PUSH_NOT_CONFIGURED',
      message: 'Máy chủ chưa cấu hình khóa thông báo đẩy (FCM_WEB_PUSH_VAPID_KEY).',
      sentCount: 0,
      failedCount: 0,
      cleanedInvalidCount: 0
    };
  }

  const allDevices = await listCollectionBounded(
    env,
    saToken,
    OPS_COLLECTIONS.PUSH_DEVICES,
    { pageSize: 200, maxPages: 3, maxDocs: 600 },
    fetcher
  ).catch(() => []);

  let targets = allDevices
    .filter((row) => {
      const d = row?.data || {};
      return d.active !== false && d.revoked !== true && String(d.uid || '').trim() === cleanUid && Boolean(d.token);
    })
    .map((row) => ({ docId: row.id, ...row.data }));

  if (cleanToken) {
    const exact = targets.filter((d) => String(d.token || '').trim() === cleanToken);
    if (exact.length) targets = exact;
  }

  if (!targets.length) {
    return {
      ok: false,
      error: 'NO_REGISTERED_DEVICES',
      message: 'Chưa có thiết bị nào đăng ký thông báo cho tài khoản này. Vui lòng bấm Bật thông báo điện thoại trước.',
      sentCount: 0,
      failedCount: 0,
      cleanedInvalidCount: 0
    };
  }

  const fcmAccessToken = await getCachedGoogleSaAccessToken(env, FCM_MESSAGING_SCOPE, fetcher);
  const projectId = getProjectId(env);
  const deliveryId = `SELF_TEST_${nowMs}`;
  const fcmData = {
    ttPush: '1',
    ttView: 'self_test',
    deliveryId,
    dataEnv: dataEnv === 'live' ? 'live' : 'pilot',
    title: 'Kiểm tra thông báo điện thoại',
    body: 'Thông báo đẩy Times Travel đang hoạt động bình thường trên máy này.',
    url: '/KLV'
  };

  const results = await Promise.all(
    targets.map(async (dev) => {
      const res = await sendSingleFcmMessage({
        projectId,
        fcmAccessToken,
        deviceToken: dev.token,
        fcmData,
        deepLinkUrl: '/KLV',
        timeoutMs,
        fetcher
      });
      return { docId: dev.docId, ...res };
    })
  );

  const invalidDocIds = results.filter((r) => !r.ok && r.invalidToken && r.docId).map((r) => r.docId);
  if (invalidDocIds.length) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const docId of invalidDocIds) {
        tx.delete(OPS_COLLECTIONS.PUSH_DEVICES, docId);
      }
    }, { fetcher }).catch(() => {});
  }

  const sentCount = results.filter((r) => r.ok).length;
  const failedCount = results.length - sentCount;
  return {
    ok: sentCount > 0,
    sentCount,
    failedCount,
    cleanedInvalidCount: invalidDocIds.length,
    targetCount: targets.length,
    message: sentCount > 0
      ? 'Đã gửi thông báo thử thành công. Hãy kiểm tra pop-up trên điện thoại của bạn.'
      : 'Không thể gửi thông báo tới thiết bị đã lưu. Vui lòng tắt rồi bật lại thông báo trên máy này.'
  };
}
