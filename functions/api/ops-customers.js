/**
 * Times Travel CTV v6.10.8 — High-Security CRM Customer & CTV Profile API (functions/api/ops-customers.js)
 * T25-M01 + T26-M01 + ST-01:
 *   - Hard CRM Gate: Live blocked (403 CRM_LIVE_DISABLED_AWAITING_FOUNDER_SIGNOFF) until crmEnabledLive === true
 *   - Strict 5-Role Matrix via canActorAccessCrm:
 *       * Founder / SuperAdmin: scope='all', 0-PII monthly report, CTV 4-layer lock/unlock, ST-01 merge queue
 *       * Sales & Branch Manager: scope='self' ONLY (ZERO branch-wide sharing!)
 *       * 3 Accountant subroles (NV005, NV006, NV007), Product, IT, CTV -> 403 CRM_FORBIDDEN
 *       * Inactive / Departed / Locked staff -> 403 CRM_STAFF_INACTIVE_FORBIDDEN
 *   - Cache-Control: no-store, private, max-age=0 on 100% of responses
 *   - 3 Separate Collections (0 new composite indexes):
 *       * ops_customers (1 Root ID, multi-phone with verified flag, birthDate, no gender)
 *       * ops_customer_sales_links (${dataEnv}__${customerId}__${cleanSalesKey})
 *       * ops_customer_care_logs (per-Sales private CSKH reminders & history)
 *   - Zero-Leak Duplicate Handling (Cases 1-4) & Hybrid O(1) 4-Layer CTV Account Lock
 */
import {
  isAllowedOrigin,
  normalizeVnPhone,
  jsonResponse,
  verifyFirebaseIdTokenEdge,
  setFirebaseUserDisabledLiveOnly,
  invalidateAccountLockCache
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  CRM_CUSTOMER_SOURCES_T31,
  CRM_CUSTOMER_SOURCES_6_T35,
  CRM_CUSTOMER_SOURCE_LABELS,
  CTV_LOCKED_MESSAGE_VI,
  buildLookupIndexDocId,
  buildCtvAccountLockDocId,
  canActorAccessCrm,
  cleanOpsDocId,
  formatCustomerDisplayCode,
  formatCtvDisplayCode,
  formatOrderStatusVi,
  formatVndOps,
  getCrmCustomerSourceKey,
  getStrictOrderCustomerSourceKey,
  getVnDateParts,
  normalizeCrmCustomerSource,
  normalizeCustomerTypeV6812,
  computeCrmOrderContribution,
  aggregateCrmOrdersMetrics,
  computeCrm5ColDebtLedgerRow,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  appendCrmCashEvent,
  recomputeCustomerLinkFromOrders
} from '../_lib/crmSyncHelper.js';
import {
  formatCanonicalCdkCode,
  isCanonicalCdkCode,
  resolveTierForPointsV6813,
  DEFAULT_TIERS,
  buildPilotIsolatedDocId
} from '../_lib/loyaltyCore.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  getProjectId,
  getSaToken,
  fsGetDoc,
  fsPatchDoc,
  fsBatchGetDocs,
  fsDrainCollection,
  fsRunQuery,
  fsDocName,
  runFirestoreTransaction,
  appendOpsAuditInTx,
  assertNotReadOnlyPersona
} from '../_lib/opsFirestore.js';

const BACKFILL_CHUNK_SIZE = 100;
const BACKFILL_LIVE_MAX_CHUNK = 15;
const CRM_NO_STORE_HEADER = 'no-store, private, max-age=0';

const CRM_ACTIVATION_OPTIONS_J02 = Object.freeze([
  Object.freeze({ key: 'all', label: 'Tất cả' }),
  Object.freeze({ key: 'activated', label: 'Đã kích hoạt' }),
  Object.freeze({ key: 'not_activated', label: 'Chưa kích hoạt' }),
  Object.freeze({ key: 'unregistered', label: 'Chưa đăng ký' }),
  Object.freeze({ key: 'pending_activation', label: 'Chờ kích hoạt' }),
  Object.freeze({ key: 'locked', label: 'Đã khóa' })
]);

const CRM_ACTIVATION_LABELS_VI = Object.freeze({
  ACTIVATED: 'Đã kích hoạt',
  PENDING_ACTIVATION: 'Chờ kích hoạt',
  LOCKED: 'Đã khóa',
  UNREGISTERED: 'Chưa đăng ký',
  '': ''
});

const REPORT_PII_KEYS = new Set([
  'phone',
  'phones',
  'guestphone',
  'ctvphone',
  'phonenumber',
  'mobile',
  'zalophone',
  'email',
  'salesemail',
  'ctvemail',
  'owneremail',
  'createdby',
  'updatedby',
  'birthdate',
  'dob',
  'guestname',
  'guestrepname',
  'defaultguestrepname',
  'officialname',
  'aliasname',
  'ctvname',
  'fullname',
  'name',
  'salesname',
  'payername',
  'address',
  'cccd',
  'idnumber',
  'passport',
  'taxcode',
  'bankaccount',
  'banknumber',
  'notes',
  'note',
  'internalnote',
  'carelogs',
  'carenote',
  'carenotes',
  'cskhnote',
  'cskh',
  'companyname'
]);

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

function crmJson(data, status = 200, corsHeaders = {}, extraHeaders = {}) {
  return jsonResponse(data, status, {
    ...(corsHeaders || {}),
    ...(extraHeaders || {}),
    'Cache-Control': CRM_NO_STORE_HEADER
  });
}

async function assertCrmWritable(actor, crmAccess, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return crmJson(await roBlock.json(), roBlock.status, corsHeaders);
  if (crmAccess?.readOnly === true || crmAccess?.crmPermissionTier === 'BP_READ_ONLY') {
    return crmJson({
      ok: false,
      error: 'CRM_READ_ONLY_FORBIDDEN',
      message: 'Tài khoản chỉ có quyền xem CRM toàn công ty (BP), không được thêm, sửa, xóa hoặc gộp hồ sơ khách.'
    }, 403, corsHeaders);
  }
  return null;
}

export async function onRequestOptions(context) {
  const { request, env } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return crmJson({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  return new Response(null, {
    status: 204,
    headers: {
      ...buildCorsHeaders(origin),
      'Cache-Control': CRM_NO_STORE_HEADER
    }
  });
}

function foldVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function normalizeCustomerType(raw) {
  return normalizeCustomerTypeV6812(raw);
}

function extractPhoneDigits(raw) {
  return normalizeVnPhone(raw || '').replace(/\D/g, '');
}

function normalizeEmail(raw) {
  const s = sanitizeOpsText(raw || '', 200).toLowerCase();
  return s && s.includes('@') ? s : '';
}

function sanitizeBirthDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return '';
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function cleanSalesEmailKey(email) {
  return cleanOpsDocId(String(email || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'), 64);
}

function buildCustomerSalesLinkDocId(dataEnv, customerId, salesEmail) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const cid = cleanOpsDocId(customerId, 64);
  const sk = cleanSalesEmailKey(salesEmail);
  if (!cid || !sk) return '';
  return `${envTag}__${cid}__${sk}`;
}

function buildPhoneV2IndexId(dataEnv, digits) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const cleanDigits = String(digits || '').replace(/\D/g, '').slice(0, 20);
  if (cleanDigits.length < 8) return '';
  return `phone_v2__${envTag}__${cleanDigits}`;
}

function cdkPrefixForCustomerType(rawType) {
  const norm = normalizeCustomerType(rawType);
  if (norm === 'CTV') return 'C';
  if (norm === 'AGENCY') return 'D';
  return 'K';
}

function collectLegacyCustomerCodes(existingList = [], extraCandidates = []) {
  const out = [];
  const seen = new Set();
  const pushVal = (v) => {
    const clean = String(v || '').trim().toUpperCase();
    if (clean && !isCanonicalCdkCode(clean) && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  };
  for (const x of (Array.isArray(existingList) ? existingList : [])) pushVal(x);
  for (const x of (Array.isArray(extraCandidates) ? extraCandidates : [extraCandidates])) pushVal(x);
  return out;
}

function collectNormalizedSalesEmails(primaryEmail, emailsList) {
  const out = [];
  const seen = new Set();
  const add = (val) => {
    const clean = String(val || '').trim().toLowerCase();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  };
  if (Array.isArray(emailsList)) {
    for (const e of emailsList) add(e);
  }
  add(primaryEmail);
  return out;
}

function normalizeCustomerPhonesList(doc = {}) {
  const out = [];
  const byDigits = new Map();
  const pushPhone = (rawVal, meta = {}) => {
    const normRaw = normalizeVnPhone(rawVal || '');
    const digits = extractPhoneDigits(normRaw);
    if (digits.length < 8) return;
    const incomingPrimary = String(meta.addedBySalesEmail || '').trim().toLowerCase();
    const incomingEmails = collectNormalizedSalesEmails(incomingPrimary, meta.addedBySalesEmails);
    if (byDigits.has(digits)) {
      const prev = byDigits.get(digits);
      if (meta.verified === true) prev.verified = true;
      const mergedEmails = collectNormalizedSalesEmails(
        prev.addedBySalesEmail || incomingPrimary,
        [...(Array.isArray(prev.addedBySalesEmails) ? prev.addedBySalesEmails : []), ...incomingEmails]
      );
      if (!prev.addedBySalesEmail && incomingPrimary) {
        prev.addedBySalesEmail = incomingPrimary;
      } else if (!prev.addedBySalesEmail && mergedEmails.length) {
        prev.addedBySalesEmail = mergedEmails[0];
      }
      prev.addedBySalesEmails = mergedEmails;
      if (!prev.addedAt && meta.addedAt) prev.addedAt = String(meta.addedAt);
      return;
    }
    const primaryEmail = incomingPrimary || incomingEmails[0] || '';
    const entry = {
      digits,
      raw: normRaw,
      verified: Boolean(meta.verified === true),
      addedBySalesEmail: primaryEmail,
      addedBySalesEmails: incomingEmails,
      addedAt: String(meta.addedAt || doc.createdAt || '')
    };
    byDigits.set(digits, entry);
    out.push(entry);
  };

  if (Array.isArray(doc.phones)) {
    for (const p of doc.phones) {
      if (!p) continue;
      if (typeof p === 'string') {
        pushPhone(p, {
          verified: Boolean(doc.verified || doc.ctvUid),
          addedBySalesEmail: doc.createdBy || ''
        });
      } else if (typeof p === 'object') {
        const hasExplicitEmails = Array.isArray(p.addedBySalesEmails) && p.addedBySalesEmails.length > 0;
        const primaryMetaEmail = p.addedBySalesEmail || (hasExplicitEmails ? p.addedBySalesEmails[0] : (doc.createdBy || ''));
        pushPhone(p.raw || p.phone || p.digits || '', {
          verified: Boolean(p.verified === true),
          addedBySalesEmail: primaryMetaEmail,
          addedBySalesEmails: p.addedBySalesEmails,
          addedAt: p.addedAt || doc.createdAt || ''
        });
      }
    }
  }
  if (doc.phone) {
    const mainDigits = extractPhoneDigits(normalizeVnPhone(doc.phone));
    const existingForMain = byDigits.get(mainDigits);
    pushPhone(doc.phone, {
      verified: Boolean(doc.verified === true || doc.ctvUid),
      addedBySalesEmail: existingForMain ? '' : (doc.createdBy || ''),
      addedAt: doc.createdAt || ''
    });
  }
  return out;
}

function isCustomerVerifiedForPhone(doc = {}, phoneDigits = '') {
  if (!doc || typeof doc !== 'object') return false;
  if (doc.verified === true || Boolean(String(doc.ctvUid || '').trim())) return true;
  const normStatus = String(doc.activationStatus || '').trim().toUpperCase();
  if (normStatus === 'ACTIVATED' || normStatus === 'LOCKED') return true;
  if (phoneDigits) {
    const phones = normalizeCustomerPhonesList(doc);
    if (phones.some((p) => p.digits === phoneDigits && p.verified === true)) return true;
  }
  return false;
}

function normalizeCrmSourceFields(rawPrimary = '', rawFallback = '') {
  const cleanFirst = String(rawPrimary || '').trim();
  const cleanSecond = String(rawFallback || '').trim();
  const pick = (cleanFirst && cleanFirst.toLowerCase() !== 'outside_web' && cleanFirst.toLowerCase() !== 'all')
    ? cleanFirst
    : (cleanSecond && cleanSecond.toLowerCase() !== 'outside_web' && cleanSecond.toLowerCase() !== 'all' ? cleanSecond : '');
  const keyRaw = getCrmCustomerSourceKey(pick, 'personal');
  const key = keyRaw === 'all' ? 'personal' : keyRaw;
  return {
    key,
    label: normalizeCrmCustomerSource(key)
  };
}

function formatCrmProfitDisplayLabel(completeNetProfitVnd, ordersCount, completeNetOrdersCount, pendingNetCount) {
  const allPendingNet = ordersCount > 0 && completeNetOrdersCount === 0 && pendingNetCount > 0;
  if (allPendingNet) {
    return `Chờ NET (${pendingNetCount} đơn)`;
  }
  if (pendingNetCount > 0) {
    return `${formatVndOps(completeNetProfitVnd)} (+ ${pendingNetCount} đơn Chờ NET)`;
  }
  return formatVndOps(completeNetProfitVnd);
}

function resolveActivationStatus(doc = {}) {
  const custType = normalizeCustomerType(doc.customerType);
  const hasCtvAccount = Boolean(String(doc.ctvUid || '').trim());
  // Thẻ 31 M08: Khách lẻ (RETAIL) NEVER carries CTV activation status / 'Chưa đăng ký'
  if (custType === 'RETAIL' && !hasCtvAccount) {
    return '';
  }
  const explicit = String(doc.activationStatus || '').trim().toUpperCase();
  if (['ACTIVATED', 'UNREGISTERED', 'PENDING_ACTIVATION', 'LOCKED'].includes(explicit)) {
    return explicit;
  }
  const approval = String(doc.approvalStatus || '').trim().toUpperCase();
  if (doc.loginLocked === true || approval === 'LOCKED') return 'LOCKED';
  if (approval === 'PENDING_APPROVAL') return 'PENDING_ACTIVATION';
  if (doc.ctvUid && doc.verified !== false) return 'ACTIVATED';
  if (doc.verified === true) return 'ACTIVATED';
  return 'UNREGISTERED';
}

function filterPhonesForScope(phones = [], scope = 'self', actorEmail = '') {
  const list = Array.isArray(phones) ? phones : [];
  if (scope === 'all') {
    return list.map((p) => {
      const emails = collectNormalizedSalesEmails(p.addedBySalesEmail, p.addedBySalesEmails);
      return {
        digits: p.digits,
        raw: p.raw,
        verified: Boolean(p.verified),
        addedBySalesEmail: p.addedBySalesEmail || emails[0] || '',
        addedBySalesEmails: emails,
        addedAt: p.addedAt || ''
      };
    });
  }
  const selfLower = String(actorEmail || '').trim().toLowerCase();
  const visible = list.filter((p) => {
    if (p.verified === true) return true;
    const owners = collectNormalizedSalesEmails(p.addedBySalesEmail, p.addedBySalesEmails);
    if (owners.length === 0) return true;
    return Boolean(selfLower && owners.includes(selfLower));
  });
  return visible.map((p) => ({
    digits: p.digits,
    raw: p.raw,
    verified: Boolean(p.verified),
    addedAt: p.addedAt || ''
  }));
}

function sanitizeCustomerProfileForOutput(doc = {}, { scope = 'self', actorEmail = '', link = null } = {}) {
  const resolvedCode = String(doc.profileCode || doc.customerCode || '').trim().toUpperCase();
  const phones = filterPhonesForScope(normalizeCustomerPhonesList(doc), scope, actorEmail);
  const officialName = sanitizeOpsText(doc.officialName || doc.defaultGuestRepName || doc.ctvName || doc.name || '', 120);
  const aliasName = link ? sanitizeOpsText(link.aliasName || '', 120) : '';
  const customerType = normalizeCustomerType(doc.customerType);
  const activationStatus = resolveActivationStatus({ ...doc, customerType });
  const activationStatusLabel = CRM_ACTIVATION_LABELS_VI[activationStatus] || '';
  const srcNorm = normalizeCrmSourceFields(
    link?.customerSource || link?.sourceChannel || doc.customerSource || doc.sourceChannel || doc.sourceLabel || '',
    doc.sourceLabel || ''
  );
  const primaryPhone = scope === 'all'
    ? (phones[0]?.raw || doc.phone || '')
    : (phones[0]?.raw || '');
  const memberCode = String(doc.memberCode || doc.ctvCode || '').trim().toUpperCase();
  const savedInvoiceCompanies = Array.isArray(doc.savedInvoiceCompanies)
    ? doc.savedInvoiceCompanies
      .filter((item) => item && typeof item === 'object')
      .map((item) => ({
        ...(item.id ? { id: String(item.id) } : {}),
        ...(item.companyId ? { companyId: String(item.companyId) } : {}),
        taxCode: sanitizeOpsText(item.taxCode || '', 32),
        companyName: sanitizeOpsText(item.companyName || '', 160),
        companyAddress: sanitizeOpsText(item.companyAddress || item.invoiceAddress || '', 240),
        buyerEmail: sanitizeOpsText(item.buyerEmail || item.invoiceEmail || '', 200),
        ...(item.verificationStatus ? { verificationStatus: String(item.verificationStatus) } : {}),
        ...(item.verifiedGdt !== undefined ? { verifiedGdt: Boolean(item.verifiedGdt) } : {}),
        ...(item.savedAt ? { savedAt: String(item.savedAt) } : {}),
        ...(scope === 'all' && item.savedBy ? { savedBy: String(item.savedBy) } : {})
      }))
    : [];
  const savedVatProfiles = Array.isArray(doc.savedVatProfiles)
    ? doc.savedVatProfiles
      .filter((item) => item && typeof item === 'object')
      .map((item) => ({ ...item }))
    : null;

  // Strictly omit `gender`, strip legacy `'outside_web'`, and never leak other sales' metadata
  return {
    customerId: doc.customerId || '',
    masterId: doc.customerId || '',
    profileCode: resolvedCode,
    displayCode: resolvedCode,
    customerCode: String(doc.customerCode || resolvedCode || '').trim().toUpperCase(),
    ctvCode: memberCode,
    memberCode,
    legacyCustomerCodes: Array.isArray(doc.legacyCustomerCodes) ? doc.legacyCustomerCodes : [],
    customerType,
    officialName,
    aliasName: aliasName || officialName,
    displayName: scope === 'self' ? (aliasName || officialName) : officialName,
    defaultGuestRepName: scope === 'self' ? (aliasName || officialName) : officialName,
    phone: primaryPhone,
    phones,
    email: doc.email || '',
    birthDate: sanitizeBirthDate(doc.birthDate || doc.dob || ''),
    address: sanitizeOpsText(doc.address || '', 240),
    ctvUid: doc.ctvUid || '',
    ctvName: doc.ctvName || '',
    verified: isCustomerVerifiedForPhone(doc),
    activationStatus,
    activationStatusLabel,
    sourceLabel: srcNorm.label,
    sourceChannel: srcNorm.key,
    sourceChannelLabel: srcNorm.label,
    customerSource: srcNorm.key,
    customerSourceLabel: srcNorm.label,
    companyName: doc.companyName || '',
    taxCode: doc.taxCode || '',
    invoiceAddress: sanitizeOpsText(doc.invoiceAddress || doc.companyAddress || '', 240),
    invoiceEmail: sanitizeOpsText(doc.invoiceEmail || doc.buyerEmail || '', 200),
    savedInvoiceCompanies,
    ...(savedVatProfiles ? { savedVatProfiles } : {}),
    notes: scope === 'all' ? (doc.notes || '') : (doc.createdBy === actorEmail ? (doc.notes || '') : ''),
    quarantineStatus: scope === 'all' ? String(doc.quarantineStatus || '') : '',
    quarantineReason: scope === 'all' ? String(doc.quarantineReason || '') : '',
    dataEnv: doc.dataEnv === 'live' ? 'live' : 'pilot',
    createdAt: doc.createdAt || '',
    updatedAt: doc.updatedAt || ''
  };
}

function generateCustomerId() {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return cleanOpsDocId(`CUS_${ts}_${rand}`, 64);
}

function generateCareLogId() {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return cleanOpsDocId(`CARE_${ts}_${rand}`, 64);
}

const TX_CDK_SEQ_CACHE = new WeakMap();

async function allocateCanonicalCdkCodeInTx(tx, env, dataEnv, customerType, minFloorSeq = 0) {
  const normType = normalizeCustomerType(customerType);
  const pfxLetter = cdkPrefixForCustomerType(normType);
  const counterPrefix = `PROFILE_${pfxLetter}`;
  const counterId = `${dataEnv}_${counterPrefix}`;
  let txCache = TX_CDK_SEQ_CACHE.get(tx);
  if (!txCache) {
    txCache = new Map();
    TX_CDK_SEQ_CACHE.set(tx, txCache);
  }
  let state = txCache.get(counterId);
  if (!state) {
    const docName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
    const snap = await tx.batchGet([docName]);
    const cur = snap.get(docName)?.exists ? snap.get(docName).data : {};
    const startNum = Math.max(1, Number(cur.startNumber) || 1);
    const prevSeq = Number(cur.currentSeq);
    state = {
      startNum,
      seq: Number.isFinite(prevSeq) ? prevSeq : 0,
      isLockedByAccountant: Boolean(cur.isLockedByAccountant)
    };
    txCache.set(counterId, state);
  }
  const floor = Math.max(state.startNum - 1, state.seq, Math.max(0, Math.floor(Number(minFloorSeq) || 0)));
  const nextSeq = floor + 1;
  state.seq = nextSeq;
  const nowIso = new Date().toISOString();
  tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
    counterId,
    dataEnv,
    prefix: counterPrefix,
    startNumber: state.startNum,
    currentSeq: nextSeq,
    isLockedByAccountant: state.isLockedByAccountant,
    updatedAt: nowIso
  });
  return formatCanonicalCdkCode(normType, nextSeq);
}

async function upsertPhoneLookupIndexInTx(tx, env, dataEnv, customerDoc, nowIso, extraDigits = []) {
  const phonesList = normalizeCustomerPhonesList(customerDoc);
  const digitSet = new Set(phonesList.map((p) => p.digits));
  for (const d of (Array.isArray(extraDigits) ? extraDigits : [extraDigits])) {
    const clean = String(d || '').replace(/\D/g, '');
    if (clean.length >= 8) digitSet.add(clean);
  }
  if (!digitSet.size) return;

  const docNames = [];
  const phoneEntries = [];
  for (const digits of digitSet) {
    const normalizedPhone = normalizeVnPhone(digits);
    const phIdxId = buildLookupIndexDocId('ph', digits);
    const canonIdxId = `phone__${normalizedPhone}`;
    const v2IdxId = buildPhoneV2IndexId(dataEnv, digits);
    phoneEntries.push({ digits, normalizedPhone, phIdxId, canonIdxId, v2IdxId });
    docNames.push(
      fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, phIdxId),
      fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, canonIdxId),
      fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, v2IdxId)
    );
  }

  const snap = await tx.batchGet(docNames);
  const profileCode = customerDoc.profileCode || customerDoc.customerCode || '';
  const custType = normalizeCustomerTypeV6812(customerDoc.customerType);
  const actStatus = resolveActivationStatus(customerDoc);

  for (const pe of phoneEntries) {
    const phDocName = fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, pe.phIdxId);
    const canonDocName = fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, pe.canonIdxId);
    const v2DocName = fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, pe.v2IdxId);
    const existing = snap.get(phDocName)?.exists ? snap.get(phDocName).data : null;
    const existingCanon = snap.get(canonDocName)?.exists ? snap.get(canonDocName).data : null;
    const existingV2 = snap.get(v2DocName)?.exists ? snap.get(v2DocName).data : null;
    const isVerified = isCustomerVerifiedForPhone(customerDoc, pe.digits);

    const prevProfiles = Array.isArray(existing?.profiles) ? existing.profiles.slice(0, 19) : [];
    const entry = {
      customerId: customerDoc.customerId,
      ctvUid: customerDoc.ctvUid || '',
      profileCode,
      customerCode: customerDoc.customerCode || profileCode,
      customerType: custType,
      defaultGuestRepName: customerDoc.defaultGuestRepName || customerDoc.officialName || '',
      ctvName: customerDoc.ctvName || '',
      phone: pe.normalizedPhone,
      verified: isVerified,
      activationStatus: actStatus,
      ownerSalesEmail: String(customerDoc.createdBy || '').toLowerCase(),
      dataEnv
    };
    const nextProfiles = [
      ...prevProfiles.filter((p) => p && p.customerId !== customerDoc.customerId),
      entry
    ];
    const isDuplicate = nextProfiles.length > 1;

    tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, pe.phIdxId, {
      indexId: pe.phIdxId,
      kind: 'ph',
      phoneDigits: pe.digits,
      phone: pe.normalizedPhone,
      dataEnv,
      primaryCustomerId: existing?.primaryCustomerId || customerDoc.customerId,
      primaryProfileCode: existing?.primaryProfileCode || profileCode,
      customerIds: nextProfiles.map((p) => p.customerId),
      profiles: nextProfiles,
      updatedAt: nowIso
    });

    tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, pe.canonIdxId, {
      indexId: pe.canonIdxId,
      kind: 'phone',
      normalizedPhone: pe.normalizedPhone,
      phone: pe.normalizedPhone,
      dataEnv,
      customerId: existingCanon?.customerId || customerDoc.customerId,
      ctvUid: existingCanon?.ctvUid || customerDoc.ctvUid || '',
      profileCode: existingCanon?.profileCode || profileCode,
      customerCode: existingCanon?.customerCode || profileCode,
      customerType: custType,
      active: true,
      quarantineStatus: isDuplicate ? 'DUPLICATE_PHONE_REVIEW' : String(existingCanon?.quarantineStatus || ''),
      quarantineReason: isDuplicate ? 'DUPLICATE_PHONE' : String(existingCanon?.quarantineReason || ''),
      duplicateCount: nextProfiles.length,
      customerIds: nextProfiles.map((p) => p.customerId),
      profiles: nextProfiles,
      createdAt: existingCanon?.createdAt || nowIso,
      updatedAt: nowIso
    });

    const prevV2Profiles = Array.isArray(existingV2?.profiles) ? existingV2.profiles.slice(0, 29) : [];
    const nextV2Profiles = [
      ...prevV2Profiles.filter((p) => p && p.customerId !== customerDoc.customerId),
      {
        customerId: customerDoc.customerId,
        profileCode,
        customerType: custType,
        ctvUid: customerDoc.ctvUid || '',
        verified: isVerified,
        activationStatus: actStatus,
        ownerSalesEmail: String(customerDoc.createdBy || '').toLowerCase(),
        updatedAt: nowIso
      }
    ];

    tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, pe.v2IdxId, {
      indexId: pe.v2IdxId,
      kind: 'phone_v2',
      dataEnv,
      digits: pe.digits,
      phone: pe.normalizedPhone,
      verifiedCustomerId: isVerified ? customerDoc.customerId : String(existingV2?.verifiedCustomerId || ''),
      verifiedCtvUid: (isVerified && customerDoc.ctvUid) ? customerDoc.ctvUid : String(existingV2?.verifiedCtvUid || ''),
      customerIds: nextV2Profiles.map((p) => p.customerId),
      profiles: nextV2Profiles,
      createdAt: existingV2?.createdAt || nowIso,
      updatedAt: nowIso
    });
  }
}

async function batchGetDocsChunked(env, saToken, collection, docIds = [], fetcher = fetch) {
  const uniqueIds = Array.from(new Set((Array.isArray(docIds) ? docIds : []).map((x) => cleanOpsDocId(x, 128)).filter(Boolean)));
  const out = new Map();
  for (let i = 0; i < uniqueIds.length; i += 80) {
    const chunk = uniqueIds.slice(i, i + 80);
    const names = chunk.map((id) => fsDocName(env, collection, id));
    const snap = await fsBatchGetDocs(env, saToken, names, null, fetcher);
    for (const id of chunk) {
      const hit = snap.get(fsDocName(env, collection, id));
      if (hit?.exists && hit.data) {
        out.set(id, hit.data);
      }
    }
  }
  return out;
}

/**
 * Find candidate customerIds matching a normalized phone in `dataEnv` using O(1) lookup index + single-field query fallback.
 */
async function findCandidateCustomerIdsByPhone(env, saToken, dataEnv, normalizedPhone, phoneDigits, fetcher = fetch) {
  if (phoneDigits.length < 8) return [];
  const v2Id = buildPhoneV2IndexId(dataEnv, phoneDigits);
  const phId = buildLookupIndexDocId('ph', phoneDigits);
  const canonId = `phone__${normalizedPhone}`;

  const [v2Doc, phDoc, canonDoc, queryRes] = await Promise.all([
    fsGetDoc(env, saToken, OPS_COLLECTIONS.LOOKUP_INDEX, v2Id, fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.LOOKUP_INDEX, phId, fetcher).catch(() => null),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.LOOKUP_INDEX, canonId, fetcher).catch(() => null),
    fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.CUSTOMERS,
      { fieldPath: 'phone', op: 'EQUAL', value: normalizedPhone, limit: 50, fallbackToBounded: true, maxFallbackDocs: 1200 },
      fetcher
    ).catch(() => ({ docs: [] }))
  ]);

  const ids = new Set();
  const collectFromIdx = (idxData) => {
    if (!idxData || typeof idxData !== 'object') return;
    if (idxData.dataEnv && idxData.dataEnv !== dataEnv) return;
    if (idxData.verifiedCustomerId) ids.add(String(idxData.verifiedCustomerId));
    if (idxData.customerId) ids.add(String(idxData.customerId));
    if (Array.isArray(idxData.customerIds)) {
      for (const cid of idxData.customerIds) if (cid) ids.add(String(cid));
    }
    if (Array.isArray(idxData.profiles)) {
      for (const p of idxData.profiles) {
        if (p?.customerId && (!p.dataEnv || p.dataEnv === dataEnv)) ids.add(String(p.customerId));
      }
    }
  };
  collectFromIdx(v2Doc?.data);
  collectFromIdx(phDoc?.data);
  collectFromIdx(canonDoc?.data);
  for (const row of (queryRes?.docs || [])) {
    const d = row?.data || {};
    if (d.active === false) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : (d.dataEnv === 'pilot' ? 'pilot' : dataEnv);
    if (recEnv !== dataEnv) continue;
    const phones = normalizeCustomerPhonesList(d);
    if (phones.some((p) => p.digits === phoneDigits) || extractPhoneDigits(d.phone) === phoneDigits) {
      ids.add(String(d.customerId || row.id));
    }
  }
  return Array.from(ids);
}

async function handleSearch(env, saToken, actor, crmAccess, body, dataEnv, fetcher, corsHeaders) {
  const limit = Math.min(200, Math.max(1, Math.floor(Number(body?.limit) || 50)));
  const typeFilterRaw = body?.customerType ? String(body.customerType).trim().toUpperCase() : '';
  const typeFilter = typeFilterRaw && typeFilterRaw !== 'ALL' ? normalizeCustomerType(typeFilterRaw) : typeFilterRaw;
  const qRaw = String(body?.q || '').trim();
  const qFold = foldVi(qRaw);
  const qDigits = extractPhoneDigits(qRaw);
  const qCode = qRaw.replace(/\s+/g, '').toUpperCase();

  let customerRows = [];
  const linkByCustId = new Map();

  if (crmAccess.scope === 'self') {
    const linkQuery = await fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.CUSTOMER_SALES_LINKS,
      { fieldPath: 'salesEmail', op: 'EQUAL', value: actor.email, limit: 2000, fallbackToBounded: true },
      fetcher
    );
    const linkedIds = [];
    for (const row of (linkQuery?.docs || [])) {
      const ld = row?.data || {};
      if (ld.active === false) continue;
      if ((ld.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
      if (String(ld.salesEmail || '').toLowerCase() !== actor.email) continue;
      const cid = cleanOpsDocId(ld.customerId || '', 64);
      if (cid) {
        linkedIds.push(cid);
        linkByCustId.set(cid, ld);
      }
    }
    const custMap = await batchGetDocsChunked(env, saToken, OPS_COLLECTIONS.CUSTOMERS, linkedIds, fetcher);
    for (const [cid, data] of custMap.entries()) {
      customerRows.push({ id: cid, data });
    }
  } else {
    customerRows = await fsDrainCollection(
      env,
      saToken,
      OPS_COLLECTIONS.CUSTOMERS,
      { pageSize: 300, maxDocs: 3000, maxPages: 12 },
      fetcher
    );
  }

  const matched = [];
  for (const row of customerRows) {
    const d = row?.data || {};
    if (d.active === false && body?.includeInactive !== true) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : (d.dataEnv === 'pilot' ? 'pilot' : dataEnv);
    if (recEnv !== dataEnv) continue;
    if (typeFilter && typeFilter !== 'ALL' && normalizeCustomerType(d.customerType) !== typeFilter) continue;

    const cid = d.customerId || row.id;
    const link = linkByCustId.get(cid) || null;
    const customer = sanitizeCustomerProfileForOutput({ ...d, customerId: cid }, {
      scope: crmAccess.scope,
      actorEmail: actor.email,
      link
    });

    if (qFold) {
      const nameHay = foldVi([
        customer.aliasName,
        customer.officialName,
        customer.ctvName,
        customer.companyName,
        customer.email,
        customer.customerId,
        customer.customerCode,
        customer.profileCode,
        customer.legacyCustomerCodes.join(' '),
        customer.ctvUid
      ].join(' '));
      const allDigits = customer.phones.map((p) => p.digits).join(' ');
      const textHit = nameHay.includes(qFold);
      const phoneHit = Boolean(qDigits.length >= 3 && allDigits.includes(qDigits));
      const codeHit = Boolean(
        qCode.length >= 2 && (
          (customer.profileCode && customer.profileCode.includes(qCode))
          || (customer.customerCode && customer.customerCode.includes(qCode))
          || customer.legacyCustomerCodes.some((lc) => String(lc || '').toUpperCase().includes(qCode))
        )
      );
      if (!textHit && !phoneHit && !codeHit) continue;
    }

    matched.push(customer);
  }

  matched.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
  const customers = matched.slice(0, limit);

  const nameCounts = new Map();
  for (const c of customers) {
    const k = foldVi(c.displayName || c.officialName);
    if (!k) continue;
    nameCounts.set(k, (nameCounts.get(k) || 0) + 1);
  }
  const hasDuplicateNames = Array.from(nameCounts.values()).some((n) => n > 1);

  return crmJson({
    ok: true,
    dataEnv,
    scope: crmAccess.scope,
    customers,
    total: matched.length,
    hasDuplicateNames
  }, 200, corsHeaders);
}

/**
 * Zero-Leak Customer Create (T26-M01 Cases 1-4):
 *   - Case 1: Phone already in actor's OWN list -> 409 CUSTOMER_ALREADY_IN_YOUR_LIST ("Khách hàng đã có trong danh sách") + existingCustomerId
 *   - Case 2: Phone matches verified customer of another Sales -> atomically link actor's ops_customer_sales_links to SAME root ID with actor's aliasName, NEVER modify officialName, ZERO leak of Sales A -> HTTP 200
 *   - Case 3: Phone matches unverified profile of another Sales -> do NOT merge, create separate unverified profile for actor + silently queue CRM_DUPLICATE_SUSPECT (targetRole: 'founder'), ZERO leak -> HTTP 200
 *   - Case 4: Multi-phone support (extra phones saved with verified: false until OTP verified)
 */
async function handleCreate(env, saToken, actor, crmAccess, body, dataEnv, fetcher, corsHeaders) {
  const roBlock = await assertCrmWritable(actor, crmAccess, corsHeaders);
  if (roBlock) return roBlock;
  const src = (body?.customer && typeof body.customer === 'object') ? body.customer : body;
  const explicitSourceProvided = Boolean(
    Object.prototype.hasOwnProperty.call(src || {}, 'customerSource')
    || Object.prototype.hasOwnProperty.call(body || {}, 'customerSource')
  );
  const strictRequired = Boolean(
    body?.strictRequired === true
    || src?.strictRequired === true
    || body?.fromOrderFlow === true
    || crmAccess?.orderCustomerSelfOnly === true
  );
  const rawCustomerType = sanitizeOpsText(src?.customerType ?? '', 40);
  if (strictRequired && !rawCustomerType) {
    return crmJson(
      { ok: false, error: 'CUSTOMER_TYPE_REQUIRED', message: 'Vui lòng chọn Loại khách hàng (Khách lẻ hoặc CTV/Đại lý).' },
      400,
      corsHeaders
    );
  }
  const customerType = normalizeCustomerType(rawCustomerType);
  const aliasInput = sanitizeOpsText(src?.aliasName || src?.defaultGuestRepName || src?.name || '', 120);
  const officialInput = sanitizeOpsText(src?.officialName || src?.defaultGuestRepName || src?.name || src?.ctvName || aliasInput, 120);
  const ctvName = sanitizeOpsText(src?.ctvName || '', 120);
  const ctvUid = cleanOpsDocId(src?.ctvUid || '', 128);
  const phone = normalizeVnPhone(src?.phone || '');
  const phoneDigits = extractPhoneDigits(phone);
  const birthDate = sanitizeBirthDate(src?.birthDate || src?.dob || '');
  const rawSourceInput = src?.customerSource ?? src?.sourceChannel ?? src?.sourceLabel ?? body?.customerSource ?? '';

  if (strictRequired) {
    if (!aliasInput && !officialInput && !ctvName) {
      return crmJson(
        { ok: false, error: 'CUSTOMER_NAME_REQUIRED', message: 'Vui lòng nhập tên khách hàng.' },
        400,
        corsHeaders
      );
    }
    if (phoneDigits.length < 8) {
      return crmJson(
        { ok: false, error: 'CUSTOMER_PHONE_REQUIRED', message: 'Vui lòng nhập số điện thoại hợp lệ (tối thiểu 8 chữ số).' },
        400,
        corsHeaders
      );
    }
    if (!String(rawSourceInput || '').trim()) {
      return crmJson(
        { ok: false, error: 'CUSTOMER_SOURCE_REQUIRED', message: 'Vui lòng chọn Nguồn khách hàng (bắt buộc).' },
        400,
        corsHeaders
      );
    }
    const strictSrcKey = getStrictOrderCustomerSourceKey(rawSourceInput);
    if (!strictSrcKey) {
      return crmJson(
        { ok: false, error: 'INVALID_CUSTOMER_SOURCE', message: 'Nguồn khách hàng không hợp lệ. Vui lòng chọn 1 trong 6 nguồn chuẩn.' },
        400,
        corsHeaders
      );
    }
  } else if (explicitSourceProvided && !String(rawSourceInput || '').trim()) {
    return crmJson(
      { ok: false, error: 'CUSTOMER_SOURCE_REQUIRED', message: 'Vui lòng chọn Nguồn khách hàng (bắt buộc).' },
      400,
      corsHeaders
    );
  }

  const normSrc = strictRequired
    ? (() => {
        const k = getStrictOrderCustomerSourceKey(rawSourceInput);
        return { key: k, label: CRM_CUSTOMER_SOURCE_LABELS[k] || normalizeCrmCustomerSource(k) };
      })()
    : normalizeCrmSourceFields(rawSourceInput, '');
  const sourceLabel = normSrc.label;
  const sourceChannel = normSrc.key;

  const emailRaw = sanitizeOpsText(src?.email || '', 200).toLowerCase();
  if (emailRaw && !emailRaw.includes('@')) {
    return crmJson({ ok: false, error: 'INVALID_EMAIL', message: 'Email khách hàng không hợp lệ.' }, 400, corsHeaders);
  }
  const email = normalizeEmail(emailRaw);

  if (!aliasInput && !officialInput && !ctvName) {
    return crmJson(
      { ok: false, error: 'CUSTOMER_NAME_REQUIRED', message: 'Vui lòng nhập tên khách hàng.' },
      400,
      corsHeaders
    );
  }

  const targetSalesEmail = (crmAccess.scope === 'all' && src?.salesEmail)
    ? String(src.salesEmail).trim().toLowerCase()
    : actor.email;
  const targetSalesName = (crmAccess.scope === 'all' && src?.salesName)
    ? sanitizeOpsText(src.salesName, 120)
    : actor.name;
  const salesKey = cleanSalesEmailKey(targetSalesEmail);

  const explicitCustomerId = cleanOpsDocId(src?.customerId || '', 64);
  const candidateIdsRaw = phoneDigits.length >= 8
    ? await findCandidateCustomerIdsByPhone(env, saToken, dataEnv, phone, phoneDigits, fetcher)
    : [];
  const candidateIds = Array.from(new Set([...(explicitCustomerId ? [explicitCustomerId] : []), ...candidateIdsRaw]));

  const nowIso = new Date().toISOString();
  const legacyCustomerCodes = collectLegacyCustomerCodes(
    src?.legacyCustomerCodes,
    [src?.legacyCode, src?.legacyCustomerCode, src?.oldCustomerCode]
  );

  // Build phones[] list (supports multi-phone input; extra phones start verified: false)
  const initialVerified = Boolean(
    (crmAccess.scope === 'all' && src?.verified === true)
    || ctvUid
  );
  const phonesArray = [];
  const seenPhoneDigits = new Set();
  const appendInputPhone = (rawP, isPrimary = false) => {
    const norm = normalizeVnPhone(rawP || '');
    const dig = extractPhoneDigits(norm);
    if (dig.length < 8 || seenPhoneDigits.has(dig)) return;
    seenPhoneDigits.add(dig);
    phonesArray.push({
      digits: dig,
      raw: norm,
      verified: Boolean(isPrimary && initialVerified),
      addedBySalesEmail: targetSalesEmail,
      addedBySalesEmails: targetSalesEmail ? [targetSalesEmail] : [],
      addedAt: nowIso
    });
  };
  if (phone) appendInputPhone(phone, true);
  if (Array.isArray(src?.phones)) {
    for (const p of src.phones) {
      const val = typeof p === 'string' ? p : (p?.raw || p?.phone || p?.digits || '');
      appendInputPhone(val, false);
    }
  }

  const txOutcome = await runFirestoreTransaction(env, saToken, async (tx) => {
    // Also read live phone_v2 index inside TX so concurrent creates retry cleanly with fresh candidateIds
    const txCandidateSet = new Set(candidateIds);
    const v2IdxId = phoneDigits.length >= 8 ? buildPhoneV2IndexId(dataEnv, phoneDigits) : '';
    if (v2IdxId) {
      const v2Name = fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, v2IdxId);
      const v2SnapMap = await tx.batchGet([v2Name]);
      const v2Data = v2SnapMap.get(v2Name)?.exists ? v2SnapMap.get(v2Name).data : null;
      if (v2Data && (!v2Data.dataEnv || v2Data.dataEnv === dataEnv)) {
        if (v2Data.verifiedCustomerId) txCandidateSet.add(String(v2Data.verifiedCustomerId));
        if (v2Data.customerId) txCandidateSet.add(String(v2Data.customerId));
        if (Array.isArray(v2Data.customerIds)) {
          for (const cid of v2Data.customerIds) if (cid) txCandidateSet.add(String(cid));
        }
      }
    }
    const effectiveCandidateIds = Array.from(txCandidateSet);

    // Load all candidate customer docs & actor's own link docs inside TX for atomic Zero-Leak evaluation
    const readNames = [];
    for (const cid of effectiveCandidateIds) {
      readNames.push(fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, cid));
      const lid = buildCustomerSalesLinkDocId(dataEnv, cid, targetSalesEmail);
      if (lid) readNames.push(fsDocName(env, OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, lid));
    }
    const snapMap = readNames.length ? await tx.batchGet(readNames) : new Map();

    const matchingCustomers = [];
    let ownExistingCustomer = null;
    let ownExistingLink = null;
    let verifiedExistingCustomer = null;
    const unverifiedOthers = [];

    for (const cid of effectiveCandidateIds) {
      const cSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, cid));
      if (!cSnap?.exists || !cSnap.data || cSnap.data.active === false) continue;
      const cData = { ...cSnap.data, customerId: cSnap.data.customerId || cid };
      const cEnv = cData.dataEnv === 'live' ? 'live' : (cData.dataEnv === 'pilot' ? 'pilot' : dataEnv);
      if (cEnv !== dataEnv) continue;

      const cPhones = normalizeCustomerPhonesList(cData);
      const hasIdMatch = Boolean(explicitCustomerId && cData.customerId === explicitCustomerId);
      const hasPhoneMatch = cPhones.some((p) => p.digits === phoneDigits) || extractPhoneDigits(cData.phone) === phoneDigits;
      if (!hasPhoneMatch && !hasIdMatch) continue;

      matchingCustomers.push(cData);
      const lid = buildCustomerSalesLinkDocId(dataEnv, cid, targetSalesEmail);
      const lSnap = lid ? snapMap.get(fsDocName(env, OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, lid)) : null;
      const hasOwnLink = Boolean(lSnap?.exists && lSnap.data && lSnap.data.active !== false);
      const isLegacyOwnCreator = Boolean(!lSnap?.exists && String(cData.createdBy || '').toLowerCase() === targetSalesEmail);

      if (hasOwnLink || isLegacyOwnCreator) {
        if (!ownExistingCustomer) {
          ownExistingCustomer = cData;
          ownExistingLink = hasOwnLink ? lSnap.data : null;
        }
      } else if (hasIdMatch || isCustomerVerifiedForPhone(cData, phoneDigits)) {
        if (!verifiedExistingCustomer) verifiedExistingCustomer = cData;
      } else {
        unverifiedOthers.push(cData);
      }
    }

    // CASE 1: Already in THIS actor's own list -> 409 CUSTOMER_ALREADY_IN_YOUR_LIST (+ sanitized existingCustomer for UI "Dùng hồ sơ này")
    if (ownExistingCustomer) {
      const existingCustomer = sanitizeCustomerProfileForOutput(ownExistingCustomer, {
        scope: 'self',
        actorEmail: targetSalesEmail,
        link: ownExistingLink
      });
      return {
        conflictOwn: true,
        existingCustomerId: ownExistingCustomer.customerId,
        existingProfileCode: String(ownExistingCustomer.profileCode || ownExistingCustomer.customerCode || ''),
        existingCustomer
      };
    }

    // CASE 2: Phone matches a VERIFIED customer owned by another Sales ->
    // Atomically link Sales B to SAME root customerId with Sales B's own aliasName.
    // NEVER touch officialName; ZERO leak of Sales A!
    if (verifiedExistingCustomer) {
      const rootId = verifiedExistingCustomer.customerId;
      const linkId = buildCustomerSalesLinkDocId(dataEnv, rootId, targetSalesEmail);
      const newLink = {
        linkId,
        dataEnv,
        customerId: rootId,
        salesEmail: targetSalesEmail,
        salesName: targetSalesName,
        aliasName: aliasInput || officialInput,
        sourceChannel,
        sourceChannelLabel: sourceLabel,
        ordersCount: 0,
        validOrdersCount: 0,
        totalRevenueVnd: 0,
        actualReceivedVnd: 0,
        customerRefundPaidVnd: 0,
        totalProfitVnd: 0,
        completeNetProfitVnd: 0,
        completeNetOrdersCount: 0,
        pendingNetCount: 0,
        pendingNetOrdersCount: 0,
        remainingDebtVnd: 0,
        pendingRefundVnd: 0,
        lastOrderAt: '',
        linkedAt: nowIso,
        updatedAt: nowIso,
        active: true
      };
      tx.set(OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, linkId, newLink);
      appendOpsAuditInTx(tx, {
        actor,
        action: 'link_sales_to_verified_customer',
        entityType: 'customer_sales_link',
        entityId: linkId,
        dataEnv,
        detail: {
          customerId: rootId,
          salesEmail: targetSalesEmail
        }
      });

      // Return completely neutral Zero-Leak payload indistinguishable from a brand-new create!
      const safeCustomer = {
        customerId: rootId,
        profileCode: String(verifiedExistingCustomer.profileCode || verifiedExistingCustomer.customerCode || ''),
        customerCode: String(verifiedExistingCustomer.customerCode || verifiedExistingCustomer.profileCode || ''),
        legacyCustomerCodes: Array.isArray(verifiedExistingCustomer.legacyCustomerCodes)
          ? verifiedExistingCustomer.legacyCustomerCodes
          : [],
        customerType: normalizeCustomerType(verifiedExistingCustomer.customerType),
        aliasName: newLink.aliasName,
        displayName: newLink.aliasName,
        defaultGuestRepName: newLink.aliasName,
        phone,
        phones: [{ digits: phoneDigits, raw: phone, verified: true, addedAt: nowIso }],
        birthDate: sanitizeBirthDate(verifiedExistingCustomer.birthDate || birthDate),
        activationStatus: resolveActivationStatus(verifiedExistingCustomer),
        activationStatusLabel: CRM_ACTIVATION_LABELS_VI[resolveActivationStatus(verifiedExistingCustomer)] || '',
        sourceLabel,
        sourceChannel,
        sourceChannelLabel: sourceLabel,
        customerSource: sourceChannel,
        customerSourceLabel: sourceLabel,
        dataEnv,
        createdAt: nowIso,
        updatedAt: nowIso
      };
      return {
        conflictOwn: false,
        linkedToExistingMaster: true,
        notice: 'Đã có hồ sơ khách trong hệ thống — đã tự động liên kết với tên riêng của bạn.',
        customer: safeCustomer,
        link: newLink
      };
    }

    // CASE 3 (unverified match on another Sales) OR Normal Brand-New Customer:
    // Create a brand-new root customer doc + Sales link (never merge blindly!)
    const customerId = generateCustomerId();
    const profileCode = await allocateCanonicalCdkCodeInTx(tx, env, dataEnv, customerType);
    const activationStatus = (customerType === 'RETAIL' && !ctvUid)
      ? ''
      : (initialVerified ? 'ACTIVATED' : 'UNREGISTERED');
    const address = sanitizeOpsText(src?.address || '', 240);
    const companyName = sanitizeOpsText(src?.companyName || '', 160);
    const taxCode = sanitizeOpsText(src?.taxCode || '', 32);
    const invoiceAddress = sanitizeOpsText(src?.invoiceAddress || src?.companyAddress || '', 240);
    const rawInvoiceEmail = sanitizeOpsText(src?.invoiceEmail || src?.buyerEmail || '', 200).toLowerCase();
    const invoiceEmail = rawInvoiceEmail && rawInvoiceEmail.includes('@') ? normalizeEmail(rawInvoiceEmail) : '';
    const initialSavedInvoiceCompanies = (companyName || taxCode)
      ? [{
        taxCode,
        companyName,
        companyAddress: invoiceAddress,
        buyerEmail: invoiceEmail,
        savedAt: nowIso,
        savedBy: actor.email
      }]
      : [];
    const doc = {
      customerId,
      masterId: customerId,
      profileCode,
      displayCode: profileCode,
      customerCode: profileCode,
      ctvCode: sanitizeOpsText(src?.ctvCode || src?.memberCode || '', 32).toUpperCase(),
      memberCode: sanitizeOpsText(src?.memberCode || src?.ctvCode || '', 32).toUpperCase(),
      legacyCustomerCodes,
      dataEnv,
      customerType,
      officialName: officialInput || aliasInput || ctvName,
      defaultGuestRepName: officialInput || aliasInput || ctvName,
      phone,
      phones: phonesArray,
      email,
      birthDate,
      address,
      ctvUid,
      ctvName,
      verified: initialVerified,
      activationStatus,
      sourceChannel,
      sourceLabel,
      customerSource: sourceChannel,
      customerSourceLabel: sourceLabel,
      companyName,
      taxCode,
      invoiceAddress,
      invoiceEmail,
      savedInvoiceCompanies: initialSavedInvoiceCompanies,
      notes: sanitizeOpsText(src?.notes || '', 1000),
      active: true,
      createdBy: targetSalesEmail,
      createdByName: targetSalesName,
      createdAt: nowIso,
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    const linkId = buildCustomerSalesLinkDocId(dataEnv, customerId, targetSalesEmail);
    const linkDoc = {
      linkId,
      dataEnv,
      customerId,
      salesEmail: targetSalesEmail,
      salesName: targetSalesName,
      aliasName: aliasInput || doc.officialName,
      sourceChannel,
      sourceChannelLabel: sourceLabel,
      ordersCount: 0,
      validOrdersCount: 0,
      totalRevenueVnd: 0,
      actualReceivedVnd: 0,
      customerRefundPaidVnd: 0,
      totalProfitVnd: 0,
      completeNetProfitVnd: 0,
      completeNetOrdersCount: 0,
      pendingNetCount: 0,
      pendingNetOrdersCount: 0,
      remainingDebtVnd: 0,
      pendingRefundVnd: 0,
      lastOrderAt: '',
      linkedAt: nowIso,
      updatedAt: nowIso,
      active: true
    };

    tx.set(OPS_COLLECTIONS.CUSTOMERS, customerId, doc);
    if (linkId) {
      tx.set(OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, linkId, linkDoc);
    }
    await upsertPhoneLookupIndexInTx(tx, env, dataEnv, doc, nowIso, phonesArray.map((p) => p.digits));

    // CASE 3 silent Founder ticket (0 leak to Sales B!)
    if (unverifiedOthers.length > 0 && phoneDigits.length >= 8) {
      const ticketId = cleanOpsDocId(`crm_dup_${dataEnv}_${phoneDigits}_${customerId}`, 96);
      tx.set(OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, ticketId, {
        id: ticketId,
        dataEnv,
        type: 'CRM_DUPLICATE_SUSPECT',
        status: 'OPEN',
        priority: 'MEDIUM',
        targetRole: 'founder',
        phoneDigits,
        phone,
        candidateCustomerIds: Array.from(new Set([...unverifiedOthers.map((c) => c.customerId), customerId])),
        newCustomerId: customerId,
        triggeredBySalesEmail: targetSalesEmail,
        createdAt: nowIso,
        updatedAt: nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: 'create_customer',
      entityType: 'customer',
      entityId: customerId,
      dataEnv,
      detail: {
        profileCode,
        customerCode: profileCode,
        customerType,
        hasPhone: Boolean(phone),
        hasEmail: Boolean(email),
        verified: initialVerified
      }
    });

    const outCustomer = sanitizeCustomerProfileForOutput(doc, {
      scope: crmAccess.scope,
      actorEmail: targetSalesEmail,
      link: linkDoc
    });
    return { conflictOwn: false, customer: outCustomer, link: linkDoc };
  }, { fetcher });

  if (txOutcome.conflictOwn) {
    return crmJson(
      {
        ok: false,
        error: 'CUSTOMER_ALREADY_IN_YOUR_LIST',
        message: 'Khách hàng đã có trong danh sách',
        existingCustomerId: txOutcome.existingCustomerId,
        existingProfileCode: txOutcome.existingProfileCode,
        existingCustomer: txOutcome.existingCustomer || null,
        existingCustomers: txOutcome.existingCustomer ? [txOutcome.existingCustomer] : []
      },
      409,
      corsHeaders
    );
  }

  return crmJson({
    ok: true,
    customer: txOutcome.customer,
    link: txOutcome.link,
    ...(txOutcome.linkedToExistingMaster ? { linkedToExistingMaster: true, notice: txOutcome.notice } : {})
  }, 200, corsHeaders);
}

/**
 * Hydrate an order's cash fields from `crmCashEvents` when present and non-truncated (< 60 events)
 * so both `handleCrmList` and `handleCrmDetail` compute from the exact same Single Source of Truth.
 */
function hydrateOrderWithCrmCashEvents(orderObj = {}) {
  if (!orderObj || typeof orderObj !== 'object') return orderObj;
  const events = Array.isArray(orderObj.crmCashEvents) ? orderObj.crmCashEvents : [];
  if (events.length === 0 || events.length >= 60) return orderObj;
  let sumRec = 0;
  let sumRef = 0;
  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue;
    const amt = Math.max(0, Math.round(Number(ev.amountVnd ?? ev.amount) || 0));
    if (amt <= 0) continue;
    if (String(ev.type || '').trim().toUpperCase() === 'REFUND') sumRef += amt;
    else sumRec += amt;
  }
  const hasExplicitRec = orderObj.actualReceived !== undefined && orderObj.actualReceived !== null;
  const hasExplicitRef = orderObj.customerRefundPaid !== undefined && orderObj.customerRefundPaid !== null;
  const curRec = hasExplicitRec ? Math.max(0, Math.round(Number(orderObj.actualReceived) || 0)) : 0;
  const curRef = hasExplicitRef ? Math.max(0, Math.round(Number(orderObj.customerRefundPaid) || 0)) : 0;
  if (!hasExplicitRec || (sumRec > 0 && curRec !== sumRec) || (!hasExplicitRef && sumRef > 0) || (sumRef > 0 && curRef !== sumRef)) {
    return {
      ...orderObj,
      actualReceived: (hasExplicitRec && sumRec === 0) ? curRec : sumRec,
      customerRefundPaid: (hasExplicitRef && sumRef === 0) ? curRef : sumRef
    };
  }
  return orderObj;
}

function extractOrderDisplayDatesAndService(o = {}) {
  const firstItem = Array.isArray(o?.items) && o.items.length > 0 && o.items[0] && typeof o.items[0] === 'object'
    ? o.items[0]
    : null;
  const bookingDate = String(
    o?.bookingDate || o?.bookedDate || o?.bookedAt || o?.createdDateVn || o?.createdAt || ''
  ).trim();
  const checkIn = String(
    o?.checkIn || o?.checkInDate || firstItem?.checkIn || firstItem?.checkInDate || firstItem?.departureDate || ''
  ).trim();
  const checkOut = String(
    o?.checkOut || o?.checkOutDate || firstItem?.checkOut || firstItem?.checkOutDate || firstItem?.returnDate || ''
  ).trim();
  const serviceName = sanitizeOpsText(
    o?.serviceName || o?.hotelName || firstItem?.serviceName || firstItem?.hotelName || firstItem?.itemName || '',
    160
  );
  return { bookingDate, checkIn, checkOut, serviceName };
}

function extractLinkFallbackMetrics(link = {}) {
  const ordersCount = Math.max(0, Number(link.validOrdersCount ?? link.ordersCount) || 0);
  const pendingNetCount = Math.max(0, Number(link.pendingNetCount ?? link.pendingNetOrdersCount) || 0);
  const completeNetOrdersCount = link.completeNetOrdersCount !== undefined
    ? Math.max(0, Number(link.completeNetOrdersCount) || 0)
    : Math.max(0, ordersCount - pendingNetCount);
  const completeNetProfitVnd = Math.round(Number(link.completeNetProfitVnd ?? link.totalProfitVnd) || 0);
  const allPendingNet = ordersCount > 0 && completeNetOrdersCount === 0 && pendingNetCount > 0;
  const remainingDebtVnd = Math.max(0, Math.round(Number(link.remainingDebtVnd) || 0));
  const pendingRefundVnd = Math.max(0, Math.round(Number(link.pendingRefundVnd) || 0));
  return {
    ordersCount,
    validOrdersCount: ordersCount,
    totalRevenueVnd: Math.max(0, Math.round(Number(link.totalRevenueVnd) || 0)),
    actualReceivedVnd: Math.max(0, Math.round(Number(link.actualReceivedVnd) || 0)),
    customerRefundPaidVnd: Math.max(0, Math.round(Number(link.customerRefundPaidVnd) || 0)),
    completeNetProfitVnd,
    completeNetOrdersCount,
    pendingNetCount,
    allPendingNet,
    remainingDebtVnd,
    pendingRefundVnd,
    lastOrderAt: String(link.lastOrderAt || '')
  };
}

/**
 * crm_list: paginated CRM list with 4 filter axes (customerType, sourceFilter, profitFilter, activationFilter)
 * and strict scope isolation (Sales/Manager = self via single-field salesEmail query; Founder/BP = all).
 * v6.11.41 M09 Single Source of Truth: computes live metrics directly from `ops_orders` + `crmCashEvents`
 * via `aggregateCrmOrdersMetrics` so List === Detail 100% at all times (0đ drift, 0 draft/cancelled leakage).
 */
async function handleCrmList(env, saToken, actor, crmAccess, body, dataEnv, fetcher, corsHeaders) {
  const rawLimit = body?.limit;
  const isAllLimit = String(rawLimit || '').trim().toLowerCase() === 'all';
  const limit = isAllLimit ? 5000 : Math.min(500, Math.max(1, Math.floor(Number(rawLimit) || 50)));
  const page = Math.max(1, Math.floor(Number(body?.page) || 1));

  const qRaw = String(body?.q || '').trim();
  const qFold = foldVi(qRaw);
  const qDigits = extractPhoneDigits(qRaw);
  const qCode = qRaw.replace(/\s+/g, '').toUpperCase();

  const typeFilterRaw = String(body?.customerType || 'all').trim().toUpperCase();
  const typeFilter = (typeFilterRaw && typeFilterRaw !== 'ALL') ? normalizeCustomerType(typeFilterRaw) : 'ALL';
  const rawSourceFilter = String(body?.sourceFilter || body?.source || 'all').trim();
  const sourceFilterKey = rawSourceFilter && foldVi(rawSourceFilter) !== 'all' && foldVi(rawSourceFilter) !== 'tat ca'
    ? getCrmCustomerSourceKey(rawSourceFilter, 'all')
    : 'all';
  const profitFilter = String(body?.profitFilter || body?.profitSort || 'all').trim().toLowerCase();
  const activationFilter = String(body?.activationFilter || 'all').trim().toLowerCase();
  const founderSalesFilter = crmAccess.scope === 'all'
    ? String(body?.salesEmail || '').trim().toLowerCase()
    : '';

  const rows = [];

  if (crmAccess.scope === 'self') {
    const [linkQuery, ordersQuery] = await Promise.all([
      fsRunQuery(
        env,
        saToken,
        OPS_COLLECTIONS.CUSTOMER_SALES_LINKS,
        { fieldPath: 'salesEmail', op: 'EQUAL', value: actor.email, limit: 2000, fallbackToBounded: true },
        fetcher
      ),
      fsRunQuery(
        env,
        saToken,
        OPS_COLLECTIONS.ORDERS,
        { fieldPath: 'salesEmail', op: 'EQUAL', value: actor.email, limit: 3000, fallbackToBounded: true },
        fetcher
      ).catch(() => ({ docs: [] }))
    ]);

    const ordersByCustId = new Map();
    let scopedOrdersCount = 0;
    for (const r of (ordersQuery?.docs || [])) {
      const o = r?.data || {};
      if (o.isDeleted === true || o.status === 'deleted') continue;
      if ((o.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
      const orderSalesEmail = String(o.salesEmail || '').trim().toLowerCase();
      if (orderSalesEmail !== actor.email) continue; // ZERO cross-Sales leakage!
      scopedOrdersCount += 1;
      const cid = cleanOpsDocId(o.customerId || '', 64);
      if (!cid) continue;
      const hydrated = hydrateOrderWithCrmCashEvents({ ...o, orderCode: o.orderCode || r.id });
      if (!ordersByCustId.has(cid)) ordersByCustId.set(cid, []);
      ordersByCustId.get(cid).push(hydrated);
    }
    const hasAnyScopedOrders = scopedOrdersCount > 0;

    const links = [];
    for (const r of (linkQuery?.docs || [])) {
      const ld = r?.data || {};
      if (ld.active === false) continue;
      if ((ld.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
      if (String(ld.salesEmail || '').toLowerCase() !== actor.email) continue;
      links.push(ld);
    }
    const custIds = links.map((l) => l.customerId).filter(Boolean);
    const custMap = await batchGetDocsChunked(env, saToken, OPS_COLLECTIONS.CUSTOMERS, custIds, fetcher);
    for (const link of links) {
      const cDoc = custMap.get(link.customerId);
      if (!cDoc || cDoc.active === false) continue;
      if ((cDoc.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
      const profile = sanitizeCustomerProfileForOutput({ ...cDoc, customerId: link.customerId }, {
        scope: 'self',
        actorEmail: actor.email,
        link
      });

      const custOrders = ordersByCustId.get(link.customerId) || [];
      const useLinkFallback = custOrders.length === 0 && (!hasAnyScopedOrders || link.metricsVersion === 't31_in_tx_v1');
      const m = useLinkFallback ? extractLinkFallbackMetrics(link) : aggregateCrmOrdersMetrics(custOrders);
      const lastOrderAt = m.lastOrderAt || (useLinkFallback ? (link.lastOrderAt || '') : '');

      rows.push({
        ...profile,
        ordersCount: m.ordersCount,
        validOrdersCount: m.ordersCount,
        totalRevenueVnd: m.totalRevenueVnd,
        actualReceivedVnd: m.actualReceivedVnd,
        customerRefundPaidVnd: m.customerRefundPaidVnd,
        totalProfitVnd: m.completeNetProfitVnd,
        completeNetProfitVnd: m.completeNetProfitVnd,
        completeNetOrdersCount: m.completeNetOrdersCount,
        pendingNetCount: m.pendingNetCount,
        pendingNetOrdersCount: m.pendingNetCount,
        allPendingNet: m.allPendingNet,
        displayProfitLabel: formatCrmProfitDisplayLabel(m.completeNetProfitVnd, m.ordersCount, m.completeNetOrdersCount, m.pendingNetCount),
        remainingDebtVnd: m.remainingDebtVnd,
        pendingRefundVnd: m.pendingRefundVnd,
        netBalanceVnd: m.remainingDebtVnd - m.pendingRefundVnd,
        lastOrderAt,
        linkedAt: link.linkedAt || ''
      });
    }
  } else {
    const [custDocs, linkDocs, orderDocs] = await Promise.all([
      fsDrainCollection(env, saToken, OPS_COLLECTIONS.CUSTOMERS, { pageSize: 300, maxDocs: 3000, maxPages: 10 }, fetcher),
      fsDrainCollection(env, saToken, OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, { pageSize: 300, maxDocs: 4500, maxPages: 15 }, fetcher),
      fsDrainCollection(env, saToken, OPS_COLLECTIONS.ORDERS, { pageSize: 300, maxDocs: 3000, maxPages: 10 }, fetcher).catch(() => [])
    ]);

    const ordersByCust = new Map();
    const ordersByCustSales = new Map();
    let envOrdersCount = 0;
    for (const or of orderDocs) {
      const o = or?.data || {};
      if (o.isDeleted === true || o.status === 'deleted') continue;
      if ((o.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
      const orderSalesEmail = String(o.salesEmail || '').trim().toLowerCase();
      if (founderSalesFilter && orderSalesEmail !== founderSalesFilter) continue;
      envOrdersCount += 1;
      const cid = cleanOpsDocId(o.customerId || '', 64);
      if (!cid) continue;
      const hydrated = hydrateOrderWithCrmCashEvents({ ...o, orderCode: o.orderCode || or.id });
      if (!ordersByCust.has(cid)) ordersByCust.set(cid, []);
      ordersByCust.get(cid).push(hydrated);
      if (orderSalesEmail) {
        const key = `${cid}__${orderSalesEmail}`;
        if (!ordersByCustSales.has(key)) ordersByCustSales.set(key, []);
        ordersByCustSales.get(key).push(hydrated);
      }
    }
    const hasAnyEnvOrders = envOrdersCount > 0;

    const linksByCust = new Map();
    for (const lr of linkDocs) {
      const ld = lr?.data || {};
      if (ld.active === false) continue;
      if ((ld.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
      if (founderSalesFilter && String(ld.salesEmail || '').toLowerCase() !== founderSalesFilter) continue;
      const cid = String(ld.customerId || '');
      if (!cid) continue;
      if (!linksByCust.has(cid)) linksByCust.set(cid, []);
      linksByCust.get(cid).push(ld);
    }

    for (const cr of custDocs) {
      const cDoc = cr?.data || {};
      if (cDoc.active === false && body?.includeInactive !== true) continue;
      if ((cDoc.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
      const cid = cDoc.customerId || cr.id;
      const links = linksByCust.get(cid) || [];
      const custOrders = ordersByCust.get(cid) || [];
      if (founderSalesFilter && links.length === 0 && custOrders.length === 0) continue;

      const allLinksVersioned = links.length > 0 && links.every((l) => l.metricsVersion === 't31_in_tx_v1');
      const useLinkFallback = custOrders.length === 0 && (!hasAnyEnvOrders || allLinksVersioned);

      let ordersCount = 0;
      let totalRevenueVnd = 0;
      let actualReceivedVnd = 0;
      let customerRefundPaidVnd = 0;
      let completeNetProfitVnd = 0;
      let completeNetOrdersCount = 0;
      let pendingNetCount = 0;
      let remainingDebtVnd = 0;
      let pendingRefundVnd = 0;
      let lastOrderAt = '';

      if (useLinkFallback) {
        for (const l of links) {
          const lm = extractLinkFallbackMetrics(l);
          ordersCount += lm.ordersCount;
          totalRevenueVnd += lm.totalRevenueVnd;
          actualReceivedVnd += lm.actualReceivedVnd;
          customerRefundPaidVnd += lm.customerRefundPaidVnd;
          completeNetProfitVnd += lm.completeNetProfitVnd;
          completeNetOrdersCount += lm.completeNetOrdersCount;
          pendingNetCount += lm.pendingNetCount;
          remainingDebtVnd += lm.remainingDebtVnd;
          pendingRefundVnd += lm.pendingRefundVnd;
          if (lm.lastOrderAt && lm.lastOrderAt > lastOrderAt) lastOrderAt = lm.lastOrderAt;
        }
      } else {
        const agg = aggregateCrmOrdersMetrics(custOrders);
        ordersCount = agg.ordersCount;
        totalRevenueVnd = agg.totalRevenueVnd;
        actualReceivedVnd = agg.actualReceivedVnd;
        customerRefundPaidVnd = agg.customerRefundPaidVnd;
        completeNetProfitVnd = agg.completeNetProfitVnd;
        completeNetOrdersCount = agg.completeNetOrdersCount;
        pendingNetCount = agg.pendingNetCount;
        remainingDebtVnd = agg.remainingDebtVnd;
        pendingRefundVnd = agg.pendingRefundVnd;
        lastOrderAt = agg.lastOrderAt || '';
      }
      const allPendingNet = ordersCount > 0 && completeNetOrdersCount === 0 && pendingNetCount > 0;

      const profile = sanitizeCustomerProfileForOutput({ ...cDoc, customerId: cid }, {
        scope: 'all',
        actorEmail: actor.email,
        link: links[0] || null
      });
      rows.push({
        ...profile,
        ordersCount,
        validOrdersCount: ordersCount,
        totalRevenueVnd,
        actualReceivedVnd,
        customerRefundPaidVnd,
        totalProfitVnd: completeNetProfitVnd,
        completeNetProfitVnd,
        completeNetOrdersCount,
        pendingNetCount,
        pendingNetOrdersCount: pendingNetCount,
        allPendingNet,
        displayProfitLabel: formatCrmProfitDisplayLabel(completeNetProfitVnd, ordersCount, completeNetOrdersCount, pendingNetCount),
        remainingDebtVnd,
        pendingRefundVnd,
        netBalanceVnd: remainingDebtVnd - pendingRefundVnd,
        lastOrderAt,
        salesCount: links.length,
        salesLinks: links.map((l) => {
          const lSrc = normalizeCrmSourceFields(l.sourceChannel || '', cDoc.sourceLabel || '');
          const lEmail = String(l.salesEmail || '').trim().toLowerCase();
          const lOrdersRaw = ordersByCustSales.get(`${cid}__${lEmail}`) || [];
          const lUseFallback = lOrdersRaw.length === 0 && (!hasAnyEnvOrders || l.metricsVersion === 't31_in_tx_v1');
          const lm = lUseFallback ? extractLinkFallbackMetrics(l) : aggregateCrmOrdersMetrics(lOrdersRaw);
          return {
            salesEmail: l.salesEmail || '',
            salesName: l.salesName || '',
            aliasName: l.aliasName || '',
            sourceChannel: lSrc.key,
            sourceChannelLabel: lSrc.label,
            ordersCount: lm.ordersCount,
            totalRevenueVnd: lm.totalRevenueVnd,
            actualReceivedVnd: lm.actualReceivedVnd,
            totalProfitVnd: lm.completeNetProfitVnd,
            completeNetProfitVnd: lm.completeNetProfitVnd,
            pendingNetCount: lm.pendingNetCount,
            remainingDebtVnd: lm.remainingDebtVnd,
            pendingRefundVnd: lm.pendingRefundVnd
          };
        })
      });
    }
  }

  // Apply 4 filter axes + search query (Thẻ 31 M08: 7 Sources, 3-level Profit, 6-item J02 Activation excluding RETAIL)
  const filtered = rows.filter((item) => {
    if (typeFilter !== 'ALL' && item.customerType !== typeFilter) return false;
    if (sourceFilterKey && sourceFilterKey !== 'all') {
      const itemSourceKey = normalizeCrmSourceFields(item.sourceChannel || item.sourceLabel || '', '').key;
      const salesLinksMatch = Array.isArray(item.salesLinks) && item.salesLinks.some(
        (sl) => normalizeCrmSourceFields(sl.sourceChannel || '', '').key === sourceFilterKey
      );
      if (itemSourceKey !== sourceFilterKey && !salesLinksMatch) return false;
    }
    if (profitFilter && profitFilter !== 'all' && profitFilter !== 'profit_desc' && profitFilter !== 'profit_asc') {
      if (profitFilter === 'pending_net' && !(item.pendingNetCount > 0)) return false;
      if (profitFilter === 'positive' && !(item.completeNetProfitVnd > 0)) return false;
      if (profitFilter === 'high_10m' && !(item.completeNetProfitVnd >= 10000000)) return false;
      if (profitFilter === 'high_50m' && !(item.completeNetProfitVnd >= 50000000)) return false;
      if (profitFilter === 'zero' && (item.allPendingNet || item.completeNetProfitVnd !== 0)) return false;
      if (profitFilter === 'negative' && !(item.completeNetProfitVnd < 0)) return false;
      if (profitFilter === 'has_debt' && !(item.remainingDebtVnd > 0)) return false;
      if (profitFilter === 'no_debt' && item.remainingDebtVnd > 0) return false;
    }
    if (activationFilter && activationFilter !== 'all') {
      // HARD RULE M08 J02: Khách lẻ (RETAIL) NEVER appears in ANY activation filter other than 'all'!
      if (item.customerType === 'RETAIL') return false;
      const act = String(item.activationStatus || 'UNREGISTERED').toLowerCase();
      if (activationFilter === 'not_activated') {
        // J02: 'Chưa kích hoạt' groups ONLY 'unregistered' + 'pending_activation' — NEVER 'locked'!
        if (act !== 'unregistered' && act !== 'pending_activation') return false;
      } else if (act !== activationFilter) {
        return false;
      }
    }
    if (qFold) {
      const hay = foldVi([
        item.aliasName,
        item.officialName,
        item.profileCode,
        item.customerCode,
        item.ctvCode,
        (item.legacyCustomerCodes || []).join(' '),
        item.email,
        item.companyName,
        item.customerId
      ].join(' '));
      const allDigits = (item.phones || []).map((p) => p.digits).join(' ');
      const textHit = hay.includes(qFold);
      const phoneHit = Boolean(qDigits.length >= 3 && allDigits.includes(qDigits));
      const codeHit = Boolean(
        qCode.length >= 2 && (
          (item.profileCode && item.profileCode.includes(qCode))
          || (item.ctvCode && item.ctvCode.includes(qCode))
          || (item.legacyCustomerCodes || []).some((lc) => String(lc).toUpperCase().includes(qCode))
        )
      );
      if (!textHit && !phoneHit && !codeHit) return false;
    }
    return true;
  });

  if (profitFilter === 'profit_desc' || profitFilter === 'profit_asc') {
    const dir = profitFilter === 'profit_desc' ? -1 : 1;
    filtered.sort((a, b) => {
      // Isolate customers whose orders are ALL Chờ NET at the bottom — NEVER coerce missing NET to 0đ!
      if (a.allPendingNet !== b.allPendingNet) return a.allPendingNet ? 1 : -1;
      if (a.allPendingNet && b.allPendingNet) {
        return (b.pendingNetCount - a.pendingNetCount) || (b.totalRevenueVnd - a.totalRevenueVnd);
      }
      if (a.completeNetProfitVnd !== b.completeNetProfitVnd) {
        return (a.completeNetProfitVnd - b.completeNetProfitVnd) * dir;
      }
      return (b.pendingNetCount - a.pendingNetCount) || (b.totalRevenueVnd - a.totalRevenueVnd);
    });
  } else {
    filtered.sort((a, b) => {
      const ta = String(a.lastOrderAt || a.updatedAt || a.createdAt || '');
      const tb = String(b.lastOrderAt || b.updatedAt || b.createdAt || '');
      return tb.localeCompare(ta);
    });
  }

  const total = filtered.length;
  const totalPages = isAllLimit ? 1 : Math.max(1, Math.ceil(total / limit));
  const startIdx = isAllLimit ? 0 : (page - 1) * limit;
  const items = isAllLimit ? filtered : filtered.slice(startIdx, startIdx + limit);

  return crmJson({
    ok: true,
    dataEnv,
    scope: crmAccess.scope,
    sourceOptions: CRM_CUSTOMER_SOURCES_T31,
    customerSourceOptions6: CRM_CUSTOMER_SOURCES_6_T35,
    activationOptions: CRM_ACTIVATION_OPTIONS_J02,
    customers: items,
    total,
    page: isAllLimit ? 1 : page,
    limit: isAllLimit ? 'all' : limit,
    totalPages
  }, 200, corsHeaders);
}

function buildInternalCareSuggestions({ profile, remainingDebtVnd, lastOrderAt, upcomingReminders, nowMs }) {
  const suggestions = [];
  const vnNow = getVnDateParts(nowMs);
  const todayUtcMs = Date.UTC(vnNow.yyyy, Number(vnNow.mm) - 1, Number(vnNow.dd));

  // 1. Upcoming birthday within 14 days
  const bday = sanitizeBirthDate(profile?.birthDate || '');
  if (bday) {
    const bm = Number(bday.slice(5, 7));
    const bd = Number(bday.slice(8, 10));
    let nextBdayMs = Date.UTC(vnNow.yyyy, bm - 1, bd);
    if (nextBdayMs < todayUtcMs) {
      nextBdayMs = Date.UTC(vnNow.yyyy + 1, bm - 1, bd);
    }
    const daysUntil = Math.round((nextBdayMs - todayUtcMs) / 86400000);
    if (daysUntil >= 0 && daysUntil <= 14) {
      suggestions.push({
        code: 'UPCOMING_BIRTHDAY',
        priority: 'HIGH',
        label: daysUntil === 0 ? 'Hôm nay là sinh nhật khách hàng' : `Sắp sinh nhật khách hàng (còn ${daysUntil} ngày)`,
        daysUntilBirthday: daysUntil,
        birthDate: bday,
        autoSend: false
      });
    }
  }

  // 2. Remaining debt reminder
  if (remainingDebtVnd > 0) {
    suggestions.push({
      code: 'OPEN_DEBT',
      priority: 'HIGH',
      label: 'Khách hàng còn công nợ chưa thu đủ — cần đối soát với kế toán / nhắc thanh toán thủ công',
      remainingDebtVnd,
      autoSend: false
    });
  }

  // 3. Long time since last order (> 45 days)
  if (lastOrderAt) {
    const lastMs = Date.parse(String(lastOrderAt));
    if (Number.isFinite(lastMs)) {
      const daysSince = Math.floor((nowMs - lastMs) / 86400000);
      if (daysSince >= 45) {
        suggestions.push({
          code: 'LONG_NO_ORDER',
          priority: 'MEDIUM',
          label: `Đã ${daysSince} ngày chưa phát sinh đơn mới — gợi ý hỏi thăm nhu cầu`,
          daysSinceLastOrder: daysSince,
          autoSend: false
        });
      }
    }
  }

  // 4. Unactivated CTV / Agency
  if (
    (profile?.customerType === 'CTV' || profile?.customerType === 'AGENCY')
    && profile?.activationStatus !== 'ACTIVATED'
    && profile?.activationStatus !== 'LOCKED'
  ) {
    suggestions.push({
      code: 'INVITE_CTV_ACTIVATION',
      priority: 'MEDIUM',
      label: 'CTV/Đại lý chưa kích hoạt tài khoản Web — gợi ý hướng dẫn kích hoạt để tự tra giá và tích điểm',
      autoSend: false
    });
  }

  // 5. Upcoming scheduled reminder within 3 days
  for (const rem of (Array.isArray(upcomingReminders) ? upcomingReminders : [])) {
    const rMs = Date.parse(String(rem.reminderAt || ''));
    if (Number.isFinite(rMs) && rMs <= nowMs + 3 * 86400000) {
      suggestions.push({
        code: 'REMINDER_DUE',
        priority: 'HIGH',
        label: `Lịch chăm sóc sắp đến hạn: ${sanitizeOpsText(rem.note || rem.careType || '', 120)}`,
        logId: rem.logId,
        reminderAt: rem.reminderAt,
        autoSend: false
      });
    }
  }

  return suggestions;
}

/**
 * crm_detail: 4 tabs (orders, debts, profile, careLogs + internal suggestions)
 * Strictly enforces per-Sales isolation: Sales A NEVER sees Sales B's orders, debts, or care logs on a shared root customerId!
 */
async function handleCrmDetail(env, saToken, actor, crmAccess, body, dataEnv, fetcher, corsHeaders, nowMs) {
  const customerId = cleanOpsDocId(body?.customerId || '', 64);
  if (!customerId) {
    return crmJson({ ok: false, error: 'CUSTOMER_ID_REQUIRED' }, 400, corsHeaders);
  }

  const custDocRes = await fsGetDoc(env, saToken, OPS_COLLECTIONS.CUSTOMERS, customerId, fetcher);
  if (!custDocRes?.data) {
    return crmJson({ ok: false, error: 'CUSTOMER_NOT_FOUND' }, 404, corsHeaders);
  }
  const cData = { ...custDocRes.data, customerId: custDocRes.data.customerId || customerId };
  const recEnv = cData.dataEnv === 'live' ? 'live' : (cData.dataEnv === 'pilot' ? 'pilot' : dataEnv);
  if (recEnv !== dataEnv) {
    return crmJson({ ok: false, error: 'CUSTOMER_NOT_FOUND' }, 404, corsHeaders);
  }

  let selfLink = null;
  let allLinks = [];
  if (crmAccess.scope === 'self') {
    const linkId = buildCustomerSalesLinkDocId(dataEnv, customerId, actor.email);
    const linkRes = linkId
      ? await fsGetDoc(env, saToken, OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, linkId, fetcher).catch(() => null)
      : null;
    if (!linkRes?.data || linkRes.data.active === false) {
      return crmJson(
        { ok: false, error: 'CRM_CUSTOMER_FORBIDDEN', message: 'Bạn không có quyền xem hồ sơ khách hàng này.' },
        403,
        corsHeaders
      );
    }
    selfLink = linkRes.data;
  } else {
    const linkQ = await fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.CUSTOMER_SALES_LINKS,
      { fieldPath: 'customerId', op: 'EQUAL', value: customerId, limit: 200, fallbackToBounded: true },
      fetcher
    );
    allLinks = (linkQ?.docs || [])
      .map((r) => r.data)
      .filter((l) => l && l.active !== false && (l.dataEnv === 'live' ? 'live' : 'pilot') === dataEnv);
  }

  // Parallel load: orders (single-field customerId), care logs (single-field customerId), optional CTV portal info
  const ctvUid = cleanOpsDocId(cData.ctvUid || '', 128);
  const rewardDocId = ctvUid ? buildPilotIsolatedDocId(ctvUid, dataEnv) : '';
  const [ordersQ, careQ, ctvAccDoc, ctvRewardDoc, ctvLiveRewardDoc] = await Promise.all([
    fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.ORDERS,
      { fieldPath: 'customerId', op: 'EQUAL', value: customerId, limit: 1000, fallbackToBounded: true },
      fetcher
    ).catch(() => ({ docs: [] })),
    fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.CUSTOMER_CARE_LOGS,
      { fieldPath: 'customerId', op: 'EQUAL', value: customerId, limit: 500, fallbackToBounded: true },
      fetcher
    ).catch(() => ({ docs: [] })),
    ctvUid ? fsGetDoc(env, saToken, 'portal_ctv_accounts', ctvUid, fetcher).catch(() => null) : Promise.resolve(null),
    rewardDocId ? fsGetDoc(env, saToken, 'portal_ctv_rewards', rewardDocId, fetcher).catch(() => null) : Promise.resolve(null),
    (ctvUid && rewardDocId !== ctvUid)
      ? fsGetDoc(env, saToken, 'portal_ctv_rewards', ctvUid, fetcher).catch(() => null)
      : Promise.resolve(null)
  ]);

  // Filter Orders & Debts strictly by scope using M09 Single Source of Truth!
  const scopedRawOrders = [];
  const orders = [];
  const debts = [];
  const ordersBySalesEmail = new Map();

  for (const r of (ordersQ?.docs || [])) {
    const o = r?.data || {};
    if (o.isDeleted === true || o.status === 'deleted') continue;
    if ((o.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
    const orderSalesEmail = String(o.salesEmail || '').trim().toLowerCase();
    if (crmAccess.scope === 'self' && orderSalesEmail !== actor.email) {
      continue; // ZERO cross-Sales order leak!
    }
    const orderObj = hydrateOrderWithCrmCashEvents({ ...o, orderCode: o.orderCode || r.id });
    scopedRawOrders.push(orderObj);
    if (orderSalesEmail) {
      if (!ordersBySalesEmail.has(orderSalesEmail)) ordersBySalesEmail.set(orderSalesEmail, []);
      ordersBySalesEmail.get(orderSalesEmail).push(orderObj);
    }

    const contrib = computeCrmOrderContribution(orderObj);
    const displayMeta = extractOrderDisplayDatesAndService(orderObj);
    const debtStatusLabel = contrib.pendingRefundVnd > 0
      ? 'Chờ hoàn'
      : (contrib.remainingDebtVnd > 0
          ? 'Còn phải thu'
          : (contrib.counted ? 'Đã tất toán' : contrib.statusVi));

    const summary = {
      orderCode: contrib.orderCode || orderObj.orderCode,
      orderType: o.orderType || '',
      serviceName: displayMeta.serviceName,
      hotelName: o.hotelName || displayMeta.serviceName,
      status: o.status || '',
      statusVi: contrib.statusVi || formatOrderStatusVi(o.status),
      counted: contrib.counted,
      excludedReason: contrib.excludedReason,
      guestRepName: o.guestRepName || '',
      bookingDate: displayMeta.bookingDate,
      checkIn: displayMeta.checkIn,
      checkOut: displayMeta.checkOut,
      totalReceivableVnd: contrib.totalRevenueVnd,
      originalReceivableVnd: Math.max(0, Math.round(Number(o.originalReceivableVnd ?? o.totalReceivable) || 0)),
      actualReceivedVnd: contrib.actualReceivedVnd,
      customerRefundPaidVnd: contrib.customerRefundPaidVnd,
      netCollectedVnd: contrib.netCollectedVnd,
      remainingDebtVnd: contrib.remainingDebtVnd,
      pendingRefundVnd: contrib.pendingRefundVnd,
      netBalanceVnd: contrib.netBalanceVnd,
      debtStatusLabel,
      hasCompleteNet: contrib.hasCompleteNet,
      pendingNetCount: contrib.pendingNetCount,
      orderProfitVnd: contrib.orderProfitVnd,
      completeNetProfitVnd: contrib.completeNetProfitVnd,
      salesEmail: crmAccess.scope === 'all' ? (o.salesEmail || '') : actor.email,
      salesName: crmAccess.scope === 'all' ? (o.salesName || '') : actor.name,
      createdAt: o.createdAt || ''
    };
    orders.push(summary);
    if (contrib.remainingDebtVnd > 0 || contrib.pendingRefundVnd > 0) debts.push(summary);
  }

  const agg = aggregateCrmOrdersMetrics(scopedRawOrders);
  const lastOrderAt = agg.lastOrderAt || selfLink?.lastOrderAt || '';
  orders.sort((a, b) => String(b.createdAt || b.bookingDate).localeCompare(String(a.createdAt || a.bookingDate)));
  debts.sort((a, b) => (b.remainingDebtVnd - a.remainingDebtVnd) || (b.pendingRefundVnd - a.pendingRefundVnd));

  // Thẻ 31 M09 Self-Healing: if cached ops_customer_sales_links drifts from live ops_orders,
  // auto-patch ops_customer_sales_links so Danh sách & Hồ sơ match 0đ (eliminates K0001 drift permanently)!
  let selfHealedLinksCount = 0;
  const linksToCheck = crmAccess.scope === 'self'
    ? (selfLink ? [{ linkId: buildCustomerSalesLinkDocId(dataEnv, customerId, actor.email), link: selfLink, salesEmail: actor.email }] : [])
    : allLinks.map((l) => ({
        linkId: l.linkId || buildCustomerSalesLinkDocId(dataEnv, customerId, l.salesEmail),
        link: l,
        salesEmail: String(l.salesEmail || '').trim().toLowerCase()
      }));

  const linkNeedsHeal = (prevL, healedL) => {
    if (!prevL || !healedL) return false;
    if (String(prevL.sourceChannel || '').trim().toLowerCase() === 'outside_web') return true;
    const prevOrders = Math.max(0, Number(prevL.validOrdersCount ?? prevL.ordersCount) || 0);
    const prevPendingNet = Math.max(0, Number(prevL.pendingNetCount ?? prevL.pendingNetOrdersCount) || 0);
    const prevProfit = Math.round(Number(prevL.completeNetProfitVnd ?? prevL.totalProfitVnd) || 0);
    return (
      prevOrders !== healedL.ordersCount
      || Math.max(0, Math.round(Number(prevL.totalRevenueVnd) || 0)) !== healedL.totalRevenueVnd
      || Math.max(0, Math.round(Number(prevL.actualReceivedVnd) || 0)) !== healedL.actualReceivedVnd
      || Math.max(0, Math.round(Number(prevL.customerRefundPaidVnd) || 0)) !== healedL.customerRefundPaidVnd
      || Math.max(0, Math.round(Number(prevL.remainingDebtVnd) || 0)) !== healedL.remainingDebtVnd
      || Math.max(0, Math.round(Number(prevL.pendingRefundVnd) || 0)) !== healedL.pendingRefundVnd
      || prevProfit !== healedL.completeNetProfitVnd
      || prevPendingNet !== healedL.pendingNetCount
    );
  };

  const healPatches = [];
  const nowIsoHeal = new Date(nowMs).toISOString();
  for (let i = 0; i < linksToCheck.length; i++) {
    const entry = linksToCheck[i];
    if (!entry.linkId || !entry.salesEmail) continue;
    const salesOrders = ordersBySalesEmail.get(entry.salesEmail) || [];
    const recomputed = recomputeCustomerLinkFromOrders(salesOrders, entry.link);
    if (linkNeedsHeal(entry.link, recomputed)) {
      const healFields = {
        sourceChannel: recomputed.sourceChannel,
        sourceChannelLabel: recomputed.sourceChannelLabel,
        ordersCount: recomputed.ordersCount,
        validOrdersCount: recomputed.validOrdersCount,
        totalRevenueVnd: recomputed.totalRevenueVnd,
        actualReceivedVnd: recomputed.actualReceivedVnd,
        customerRefundPaidVnd: recomputed.customerRefundPaidVnd,
        remainingDebtVnd: recomputed.remainingDebtVnd,
        pendingRefundVnd: recomputed.pendingRefundVnd,
        totalProfitVnd: recomputed.totalProfitVnd,
        completeNetProfitVnd: recomputed.completeNetProfitVnd,
        completeNetOrdersCount: recomputed.completeNetOrdersCount,
        pendingNetCount: recomputed.pendingNetCount,
        pendingNetOrdersCount: recomputed.pendingNetOrdersCount,
        lastOrderAt: recomputed.lastOrderAt,
        lastOrderCode: recomputed.lastOrderCode,
        metricsVersion: 't31_in_tx_v1',
        updatedAt: nowIsoHeal
      };
      if (crmAccess.scope === 'self') {
        selfLink = { ...selfLink, ...healFields };
      } else {
        allLinks[i] = { ...allLinks[i], ...healFields };
      }
      if (!actor.isPersonaReadOnly && !crmAccess.readOnly) {
        healPatches.push(
          fsPatchDoc(env, saToken, OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, entry.linkId, healFields, Object.keys(healFields), fetcher)
            .then(() => { selfHealedLinksCount += 1; })
            .catch(() => {})
        );
      }
    }
  }
  if (healPatches.length > 0) {
    await Promise.all(healPatches);
  }

  // Filter Care Logs strictly by scope (M11: sort Quá hạn -> Hôm nay -> Sắp tới + linkedOrderCode/linkedServiceLabel)
  const vnTodayIso = getVnDateParts(nowMs).isoDate;
  const startOfTodayVnMs = Date.UTC(Number(vnTodayIso.slice(0, 4)), Number(vnTodayIso.slice(5, 7)) - 1, Number(vnTodayIso.slice(8, 10))) - 7 * 3600_000;
  const endOfTodayVnMs = startOfTodayVnMs + 86_400_000 - 1;
  const classifyDueBucket = (remRaw) => {
    const s = String(remRaw || '').trim();
    if (!s) return { bucket: 'upcoming', rank: 2, ts: Number.MAX_SAFE_INTEGER };
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
      const ts = Date.parse(`${s}T00:00:00+07:00`);
      if (s < vnTodayIso) return { bucket: 'overdue', rank: 0, ts };
      if (s === vnTodayIso) return { bucket: 'today', rank: 1, ts };
      return { bucket: 'upcoming', rank: 2, ts };
    }
    const ts = Date.parse(s);
    if (!Number.isFinite(ts)) return { bucket: 'upcoming', rank: 2, ts: Number.MAX_SAFE_INTEGER };
    if (ts < startOfTodayVnMs || ts <= nowMs) {
      return { bucket: ts < startOfTodayVnMs ? 'overdue' : (ts <= endOfTodayVnMs ? 'today' : 'upcoming'), rank: ts < startOfTodayVnMs ? 0 : 1, ts };
    }
    if (ts <= endOfTodayVnMs) return { bucket: 'today', rank: 1, ts };
    return { bucket: 'upcoming', rank: 2, ts };
  };

  const careItems = [];
  for (const r of (careQ?.docs || [])) {
    const lg = r?.data || {};
    if ((lg.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
    if (crmAccess.scope === 'self' && String(lg.salesEmail || '').toLowerCase() !== actor.email) {
      continue; // ZERO cross-Sales care log leak!
    }
    const dueInfo = (lg.hasReminder && String(lg.status || '').toUpperCase() === 'SCHEDULED')
      ? classifyDueBucket(lg.reminderAt)
      : { bucket: '', rank: 9, ts: 0 };
    careItems.push({
      logId: lg.logId || r.id,
      customerId: lg.customerId || customerId,
      salesEmail: lg.salesEmail || '',
      salesName: lg.salesName || '',
      careType: lg.careType || 'note',
      note: lg.note || '',
      linkedOrderCode: lg.linkedOrderCode || '',
      linkedServiceLabel: lg.linkedServiceLabel || '',
      hasReminder: Boolean(lg.hasReminder),
      reminderAt: lg.reminderAt || '',
      dueBucket: dueInfo.bucket,
      _dueRank: dueInfo.rank,
      _dueTs: dueInfo.ts,
      bellNotifiedAt: lg.bellNotifiedAt || '',
      completedAt: lg.completedAt || '',
      rescheduledCount: Math.max(0, Number(lg.rescheduledCount) || 0),
      status: lg.status || 'DONE',
      createdAt: lg.createdAt || '',
      updatedAt: lg.updatedAt || ''
    });
  }
  careItems.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const upcomingReminders = careItems
    .filter((c) => c.hasReminder && c.status === 'SCHEDULED')
    .sort((a, b) => (a._dueRank - b._dueRank) || (a._dueTs - b._dueTs))
    .map(({ _dueRank, _dueTs, ...rest }) => rest);
  const careHistory = careItems
    .filter((c) => c.status === 'DONE' || !c.hasReminder)
    .sort((a, b) => String(b.completedAt || b.createdAt || '').localeCompare(String(a.completedAt || a.createdAt || '')))
    .map(({ _dueRank, _dueTs, ...rest }) => rest);
  const cleanCareItems = careItems.map(({ _dueRank, _dueTs, ...rest }) => rest);

  const profile = sanitizeCustomerProfileForOutput(cData, {
    scope: crmAccess.scope,
    actorEmail: actor.email,
    link: selfLink
  });

  const rwData = ctvRewardDoc?.data || ctvLiveRewardDoc?.data || null;
  // Thẻ 31 M10: Khách lẻ (RETAIL without ctvUid) NEVER exposes ctvBlock (null);
  // unregistered CTV/Agency does NOT fake 0 points (null + 'Chưa đăng ký').
  const ctvBlock = (profile.customerType === 'CTV' || profile.customerType === 'AGENCY' || ctvUid)
    ? {
        ctvUid,
        masterCode: profile.profileCode,
        ctvCode: String(ctvAccDoc?.data?.profileCode || ctvAccDoc?.data?.ctvCode || cData.ctvCode || cData.memberCode || profile.profileCode || ''),
        isRegistered: Boolean(ctvUid),
        activationStatus: profile.activationStatus,
        activationStatusLabel: profile.activationStatusLabel,
        approvalStatus: String(ctvAccDoc?.data?.approvalStatus || (profile.activationStatus === 'LOCKED' ? 'LOCKED' : (ctvUid ? 'APPROVED' : 'UNREGISTERED'))),
        tierKey: (ctvUid && rwData) ? resolveTierForPointsV6813(rwData.tierPoints || 0, DEFAULT_TIERS, { recognizedMinTierKey: rwData.recognizedMinTierKey }).key : '',
        usablePoints: (ctvUid && rwData) ? Math.max(0, Number(rwData.usablePoints) || 0) : null,
        tierPoints: (ctvUid && rwData) ? Math.max(0, Number(rwData.tierPoints) || 0) : null,
        pointsLabel: (ctvUid && rwData) ? `${Math.max(0, Number(rwData.usablePoints) || 0)} điểm` : 'Chưa đăng ký',
        canFounderLock: Boolean(crmAccess.canLockCtv && ctvUid)
      }
    : null;

  const suggestions = buildInternalCareSuggestions({
    profile,
    remainingDebtVnd: agg.remainingDebtVnd,
    lastOrderAt,
    upcomingReminders,
    nowMs
  });

  return crmJson({
    ok: true,
    dataEnv,
    scope: crmAccess.scope,
    customerId,
    selfHealedLinksCount,
    profile: { ...profile, ctvBlock },
    link: selfLink,
    ...(crmAccess.scope === 'all' ? { salesLinks: allLinks } : {}),
    orders,
    debts,
    debtSummary: {
      ordersCount: agg.ordersCount,
      validOrdersCount: agg.validOrdersCount,
      totalOrdersIncludingExcluded: orders.length,
      excludedDraftCount: agg.excludedDraftCount,
      excludedCancelledNoPenaltyCount: agg.excludedCancelledNoPenaltyCount,
      totalReceivableVnd: agg.totalRevenueVnd,
      totalRevenueVnd: agg.totalRevenueVnd,
      totalReceivedVnd: agg.actualReceivedVnd,
      actualReceivedVnd: agg.actualReceivedVnd,
      customerRefundPaidVnd: agg.customerRefundPaidVnd,
      netCollectedVnd: agg.netCollectedVnd,
      remainingDebtVnd: agg.remainingDebtVnd,
      pendingRefundVnd: agg.pendingRefundVnd,
      netBalanceVnd: agg.netBalanceVnd,
      totalProfitVnd: agg.completeNetProfitVnd,
      completeNetProfitVnd: agg.completeNetProfitVnd,
      completeNetOrdersCount: agg.completeNetOrdersCount,
      pendingNetCount: agg.pendingNetCount,
      pendingNetOrdersCount: agg.pendingNetCount,
      allPendingNet: agg.allPendingNet,
      displayProfitLabel: agg.displayProfitLabel
    },
    careLogs: {
      items: cleanCareItems,
      upcomingReminders,
      history: careHistory
    },
    suggestions
  }, 200, corsHeaders);
}

async function assertSalesOwnsCustomerOrFounder(env, saToken, actor, crmAccess, dataEnv, customerId, fetcher) {
  if (crmAccess.scope === 'all') return { ok: true, link: null };
  const linkId = buildCustomerSalesLinkDocId(dataEnv, customerId, actor.email);
  if (!linkId) return { ok: false, status: 403, error: 'CRM_CUSTOMER_FORBIDDEN' };
  const linkDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, linkId, fetcher).catch(() => null);
  if (!linkDoc?.data || linkDoc.data.active === false) {
    return { ok: false, status: 403, error: 'CRM_CUSTOMER_FORBIDDEN', message: 'Bạn chỉ có thể thao tác trên khách hàng thuộc danh sách của mình.' };
  }
  return { ok: true, link: linkDoc.data, linkId };
}

async function handleCrmUpdateAlias(env, saToken, actor, crmAccess, body, dataEnv, fetcher, corsHeaders) {
  const roBlock = await assertCrmWritable(actor, crmAccess, corsHeaders);
  if (roBlock) return roBlock;

  const customerId = cleanOpsDocId(body?.customerId || '', 64);
  if (!customerId) return crmJson({ ok: false, error: 'CUSTOMER_ID_REQUIRED' }, 400, corsHeaders);
  const aliasName = sanitizeOpsText(body?.aliasName || '', 120);
  if (!aliasName) return crmJson({ ok: false, error: 'ALIAS_NAME_REQUIRED' }, 400, corsHeaders);

  const targetSalesEmail = (crmAccess.scope === 'all' && body?.salesEmail)
    ? String(body.salesEmail).trim().toLowerCase()
    : actor.email;
  const linkId = buildCustomerSalesLinkDocId(dataEnv, customerId, targetSalesEmail);
  const nowIso = new Date().toISOString();

  const updatedLink = await runFirestoreTransaction(env, saToken, async (tx) => {
    const linkName = fsDocName(env, OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, linkId);
    const snap = await tx.batchGet([linkName]);
    const hit = snap.get(linkName);
    if (!hit?.exists || !hit.data || hit.data.active === false) {
      throw Object.assign(new Error('CRM_CUSTOMER_FORBIDDEN'), { status: 403, code: 'CRM_CUSTOMER_FORBIDDEN' });
    }
    const normSrc = body?.sourceChannel !== undefined
      ? normalizeCrmSourceFields(body.sourceChannel, hit.data.sourceChannel || '')
      : null;
    const next = {
      ...hit.data,
      aliasName,
      ...(normSrc ? { sourceChannel: normSrc.key, sourceChannelLabel: normSrc.label } : {}),
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, linkId, next);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'crm_update_alias',
      entityType: 'customer_sales_link',
      entityId: linkId,
      dataEnv,
      detail: { customerId, aliasName }
    });
    return next;
  }, { fetcher });

  return crmJson({ ok: true, link: updatedLink }, 200, corsHeaders);
}

async function handleCrmAddPhone(env, saToken, actor, crmAccess, body, dataEnv, fetcher, corsHeaders) {
  const roBlock = await assertCrmWritable(actor, crmAccess, corsHeaders);
  if (roBlock) return roBlock;

  const customerId = cleanOpsDocId(body?.customerId || '', 64);
  if (!customerId) return crmJson({ ok: false, error: 'CUSTOMER_ID_REQUIRED' }, 400, corsHeaders);
  const rawPhoneInput = String(body?.phone || '').trim();
  const phone = normalizeVnPhone(rawPhoneInput);
  const digits = extractPhoneDigits(phone);
  if (!rawPhoneInput || /[a-zA-Z]/.test(rawPhoneInput) || digits.length < 9 || digits.length > 15) {
    return crmJson({ ok: false, error: 'INVALID_PHONE', message: 'Số điện thoại không đúng định dạng hợp lệ.' }, 400, corsHeaders);
  }

  const ownCheck = await assertSalesOwnsCustomerOrFounder(env, saToken, actor, crmAccess, dataEnv, customerId, fetcher);
  if (!ownCheck.ok) {
    return crmJson({ ok: false, error: ownCheck.error, message: ownCheck.message }, ownCheck.status, corsHeaders);
  }

  // Rule #2 (Founder 27/12/2026): 1 normalized phone belongs to AT MOST 1 active Master customerId.
  // If phone already belongs to another active Master ID -> block duplicate (409) & route Founder (BW) review ticket!
  const existingOwners = await findCandidateCustomerIdsByPhone(env, saToken, dataEnv, phone, digits, fetcher);
  const foreignCandidates = existingOwners.filter((cid) => cid && cid !== customerId);

  const nowIso = new Date().toISOString();
  const txRes = await runFirestoreTransaction(env, saToken, async (tx) => {
    const custName = fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, customerId);
    const v2IdxId = buildPhoneV2IndexId(dataEnv, digits);
    const v2Name = fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, v2IdxId);
    const readNames = [custName, v2Name, ...foreignCandidates.map((cid) => fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, cid))];
    const snap = await tx.batchGet(readNames);
    const hit = snap.get(custName);
    if (!hit?.exists || !hit.data) {
      throw Object.assign(new Error('CUSTOMER_NOT_FOUND'), { status: 404, code: 'CUSTOMER_NOT_FOUND' });
    }
    const cur = { ...hit.data, customerId: hit.data.customerId || customerId };
    if ((cur.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) {
      throw Object.assign(new Error('CUSTOMER_NOT_FOUND'), { status: 404, code: 'CUSTOMER_NOT_FOUND' });
    }

    const v2Data = snap.get(v2Name)?.exists ? snap.get(v2Name).data : null;
    const txForeignIds = new Set(foreignCandidates);
    if (v2Data && (!v2Data.dataEnv || v2Data.dataEnv === dataEnv)) {
      if (v2Data.verifiedCustomerId && v2Data.verifiedCustomerId !== customerId) txForeignIds.add(String(v2Data.verifiedCustomerId));
      if (v2Data.customerId && v2Data.customerId !== customerId) txForeignIds.add(String(v2Data.customerId));
      if (Array.isArray(v2Data.customerIds)) {
        for (const cid of v2Data.customerIds) {
          if (cid && cid !== customerId) txForeignIds.add(String(cid));
        }
      }
    }

    let conflictOtherId = '';
    for (const fId of txForeignIds) {
      const fSnap = snap.get(fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, fId));
      if (!fSnap?.exists || !fSnap.data || fSnap.data.active === false) {
        if (v2Data && (v2Data.verifiedCustomerId === fId || v2Data.customerId === fId)) {
          conflictOtherId = fId;
          break;
        }
        continue;
      }
      const fEnv = fSnap.data.dataEnv === 'live' ? 'live' : (fSnap.data.dataEnv === 'pilot' ? 'pilot' : dataEnv);
      if (fEnv !== dataEnv) continue;
      const fPhones = normalizeCustomerPhonesList(fSnap.data);
      if (fPhones.some((p) => p.digits === digits) || extractPhoneDigits(fSnap.data.phone) === digits) {
        conflictOtherId = fId;
        break;
      }
    }

    if (conflictOtherId) {
      const ticketId = cleanOpsDocId(`crm_phone_conflict_${dataEnv}_${digits}_${customerId}`, 96);
      tx.set(OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, ticketId, {
        id: ticketId,
        dataEnv,
        type: 'CRM_DUPLICATE_SUSPECT',
        reason: 'PHONE_BELONGS_TO_OTHER_CUSTOMER',
        status: 'OPEN',
        priority: 'HIGH',
        targetRole: 'founder',
        requiredPermission: 'BW',
        phoneDigits: digits,
        phone,
        customerIds: Array.from(new Set([customerId, conflictOtherId])),
        requestedByEmail: actor.email,
        createdAt: nowIso,
        updatedAt: nowIso
      });
      appendOpsAuditInTx(tx, {
        actor,
        action: 'crm_add_phone_blocked_duplicate',
        entityType: 'customer',
        entityId: customerId,
        dataEnv,
        detail: { digitsLast4: digits.slice(-4), reviewTicketId: ticketId }
      });
      return { phoneConflict: true, reviewTicketId: ticketId };
    }

    const phones = normalizeCustomerPhonesList(cur);
    const existingPhone = phones.find((p) => p.digits === digits);
    const existsAlready = Boolean(existingPhone);
    const actorEmailLower = String(actor.email || '').trim().toLowerCase();
    if (!existsAlready) {
      phones.push({
        digits,
        raw: phone,
        verified: Boolean(crmAccess.canManageMasterCrm === true && body?.verified === true),
        addedBySalesEmail: actorEmailLower,
        addedBySalesEmails: actorEmailLower ? [actorEmailLower] : [],
        addedAt: nowIso
      });
    } else if (existingPhone && existingPhone.verified !== true) {
      existingPhone.addedBySalesEmails = collectNormalizedSalesEmails(
        existingPhone.addedBySalesEmail,
        [...(Array.isArray(existingPhone.addedBySalesEmails) ? existingPhone.addedBySalesEmails : []), actorEmailLower]
      );
      if (!existingPhone.addedBySalesEmail && actorEmailLower) {
        existingPhone.addedBySalesEmail = actorEmailLower;
      }
    }
    const next = {
      ...cur,
      phone: cur.phone || phone,
      phones,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.CUSTOMERS, customerId, next);
    await upsertPhoneLookupIndexInTx(tx, env, dataEnv, next, nowIso, [digits]);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'crm_add_phone',
      entityType: 'customer',
      entityId: customerId,
      dataEnv,
      detail: { digitsLast4: digits.slice(-4), verified: Boolean(crmAccess.canManageMasterCrm === true && body?.verified === true), addedNew: !existsAlready }
    });
    return { phoneConflict: false, updated: next };
  }, { fetcher });

  if (txRes?.phoneConflict) {
    return crmJson({
      ok: false,
      error: 'PHONE_BELONGS_TO_OTHER_CUSTOMER',
      message: 'Số điện thoại này đã thuộc một hồ sơ khách khác trong hệ thống. Hệ thống đã chặn tạo trùng và chuyển Founder kiểm tra ghép ID.'
    }, 409, corsHeaders);
  }
  const updated = txRes.updated;

  return crmJson({
    ok: true,
    customer: sanitizeCustomerProfileForOutput(updated, {
      scope: crmAccess.scope,
      actorEmail: actor.email,
      link: ownCheck.link
    })
  }, 200, corsHeaders);
}

async function handleCrmAddCareLog(env, saToken, actor, crmAccess, body, dataEnv, fetcher, corsHeaders) {
  const roBlock = await assertCrmWritable(actor, crmAccess, corsHeaders);
  if (roBlock) return roBlock;

  const customerId = cleanOpsDocId(body?.customerId || '', 64);
  if (!customerId) return crmJson({ ok: false, error: 'CUSTOMER_ID_REQUIRED' }, 400, corsHeaders);

  const ownCheck = await assertSalesOwnsCustomerOrFounder(env, saToken, actor, crmAccess, dataEnv, customerId, fetcher);
  if (!ownCheck.ok) {
    return crmJson({ ok: false, error: ownCheck.error, message: ownCheck.message }, ownCheck.status, corsHeaders);
  }

  const careTypeRaw = String(body?.careType || 'note').trim().toLowerCase();
  const careTypeViMap = {
    'gọi điện': 'call',
    'goi dien': 'call',
    'zalo': 'zalo',
    'nhắn zalo': 'zalo',
    'nhan zalo': 'zalo',
    'email': 'email',
    'gửi email': 'email',
    'gui email': 'email',
    'ghi chú': 'note',
    'ghi chu': 'note',
    'gặp trực tiếp': 'meeting',
    'gap truc tiep': 'meeting',
    'chúc sinh nhật': 'birthday',
    'chuc sinh nhat': 'birthday',
    'nhắc công nợ': 'debt_follow_up',
    'nhac cong no': 'debt_follow_up',
    'gửi ưu đãi': 'other',
    'hỏi thăm sau chuyến đi': 'call'
  };
  const mappedCareType = careTypeViMap[careTypeRaw] || careTypeRaw;
  const allowedTypes = new Set(['call', 'zalo', 'email', 'note', 'meeting', 'birthday', 'debt_follow_up', 'other']);
  const careType = allowedTypes.has(mappedCareType) ? mappedCareType : 'note';
  const note = sanitizeOpsText(body?.note || '', 1500);
  const linkedOrderCode = cleanOpsDocId(body?.linkedOrderCode || '', 48).toUpperCase();
  const linkedServiceLabel = sanitizeOpsText(body?.linkedServiceLabel || '', 160);
  const hasReminder = Boolean(body?.hasReminder === true || body?.reminderAt);
  const reminderAt = hasReminder ? sanitizeOpsText(body?.reminderAt || '', 40) : '';
  if (!note && !reminderAt) {
    return crmJson({ ok: false, error: 'CARE_NOTE_REQUIRED', message: 'Vui lòng nhập nội dung chăm sóc hoặc thời gian nhắc lịch.' }, 400, corsHeaders);
  }
  const statusRaw = String(body?.status || (hasReminder ? 'SCHEDULED' : 'DONE')).trim().toUpperCase();
  const status = ['SCHEDULED', 'DONE', 'CANCELLED'].includes(statusRaw) ? statusRaw : (hasReminder ? 'SCHEDULED' : 'DONE');
  const nowIso = new Date().toISOString();
  const logId = generateCareLogId();

  const careDoc = {
    logId,
    dataEnv,
    customerId,
    salesEmail: actor.email,
    salesName: actor.name,
    careType,
    note,
    linkedOrderCode,
    linkedServiceLabel,
    hasReminder,
    reminderAt,
    bellNotifiedAt: '',
    bellNotificationId: '',
    completedAt: status === 'DONE' ? nowIso : '',
    rescheduledCount: 0,
    status,
    autoSentToCustomer: false,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  await runFirestoreTransaction(env, saToken, async (tx) => {
    tx.set(OPS_COLLECTIONS.CUSTOMER_CARE_LOGS, logId, careDoc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'crm_add_care_log',
      entityType: 'customer_care_log',
      entityId: logId,
      dataEnv,
      detail: { customerId, careType, hasReminder, status, linkedOrderCode }
    });
  }, { fetcher });

  return crmJson({ ok: true, careLog: careDoc }, 200, corsHeaders);
}

async function handleCompleteCareLog(env, saToken, actor, crmAccess, body, dataEnv, fetcher, corsHeaders, nowMs) {
  const roBlock = await assertCrmWritable(actor, crmAccess, corsHeaders);
  if (roBlock) return roBlock;

  const logId = cleanOpsDocId(body?.logId || '', 64);
  if (!logId) {
    return crmJson({ ok: false, error: 'CARE_LOG_ID_REQUIRED', message: 'Thiếu mã lịch chăm sóc (logId).' }, 400, corsHeaders);
  }
  const completionNote = sanitizeOpsText(body?.completionNote || '', 500);
  const nowIso = new Date(nowMs || Date.now()).toISOString();

  const updatedLog = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, OPS_COLLECTIONS.CUSTOMER_CARE_LOGS, logId);
    const snap = await tx.batchGet([docName]);
    const hit = snap.get(docName);
    if (!hit?.exists || !hit.data) {
      throw Object.assign(new Error('CARE_LOG_NOT_FOUND'), { status: 404, code: 'CARE_LOG_NOT_FOUND' });
    }
    const cur = { ...hit.data, logId: hit.data.logId || logId };
    if ((cur.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) {
      throw Object.assign(new Error('CARE_LOG_NOT_FOUND'), { status: 404, code: 'CARE_LOG_NOT_FOUND' });
    }
    // Strict per-Sales isolation: Sales A CANNOT complete Sales B's CSKH log!
    if (crmAccess.scope === 'self' && String(cur.salesEmail || '').trim().toLowerCase() !== actor.email) {
      throw Object.assign(
        new Error('Bạn không có quyền hoàn tất lịch chăm sóc của nhân sự khác.'),
        { status: 403, code: 'CRM_CARE_LOG_FORBIDDEN' }
      );
    }

    const next = {
      ...cur,
      status: 'DONE',
      completedAt: cur.completedAt || nowIso,
      completedBy: actor.email,
      ...(completionNote ? { completionNote } : {}),
      autoSentToCustomer: false,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.CUSTOMER_CARE_LOGS, logId, next);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'crm_complete_care_log',
      entityType: 'customer_care_log',
      entityId: logId,
      dataEnv,
      detail: { customerId: cur.customerId || '', previousStatus: cur.status || '' }
    });
    return next;
  }, { fetcher });

  return crmJson({ ok: true, careLog: updatedLog }, 200, corsHeaders);
}

async function handleRescheduleCareLog(env, saToken, actor, crmAccess, body, dataEnv, fetcher, corsHeaders, nowMs) {
  const roBlock = await assertCrmWritable(actor, crmAccess, corsHeaders);
  if (roBlock) return roBlock;

  const logId = cleanOpsDocId(body?.logId || '', 64);
  if (!logId) {
    return crmJson({ ok: false, error: 'CARE_LOG_ID_REQUIRED', message: 'Thiếu mã lịch chăm sóc (logId).' }, 400, corsHeaders);
  }
  const newReminderAt = sanitizeOpsText(body?.reminderAt || body?.nextReminderAt || '', 40);
  if (!newReminderAt) {
    return crmJson({ ok: false, error: 'REMINDER_AT_REQUIRED', message: 'Vui lòng chọn ngày/giờ dời lịch nhắc mới.' }, 400, corsHeaders);
  }
  const nowIso = new Date(nowMs || Date.now()).toISOString();

  // In-place update prevents duplicate care logs and resets bellNotifiedAt so internal bell fires cleanly at new time!
  const updatedLog = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, OPS_COLLECTIONS.CUSTOMER_CARE_LOGS, logId);
    const snap = await tx.batchGet([docName]);
    const hit = snap.get(docName);
    if (!hit?.exists || !hit.data) {
      throw Object.assign(new Error('CARE_LOG_NOT_FOUND'), { status: 404, code: 'CARE_LOG_NOT_FOUND' });
    }
    const cur = { ...hit.data, logId: hit.data.logId || logId };
    if ((cur.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) {
      throw Object.assign(new Error('CARE_LOG_NOT_FOUND'), { status: 404, code: 'CARE_LOG_NOT_FOUND' });
    }
    // Strict per-Sales isolation
    if (crmAccess.scope === 'self' && String(cur.salesEmail || '').trim().toLowerCase() !== actor.email) {
      throw Object.assign(
        new Error('Bạn không có quyền dời lịch chăm sóc của nhân sự khác.'),
        { status: 403, code: 'CRM_CARE_LOG_FORBIDDEN' }
      );
    }

    const next = {
      ...cur,
      status: 'SCHEDULED',
      hasReminder: true,
      previousReminderAt: cur.reminderAt || '',
      reminderAt: newReminderAt,
      bellNotifiedAt: '',
      bellNotificationId: '',
      rescheduledCount: Math.max(0, Number(cur.rescheduledCount) || 0) + 1,
      rescheduledAt: nowIso,
      rescheduledBy: actor.email,
      ...(body?.note !== undefined ? { note: sanitizeOpsText(body.note, 1500) } : {}),
      ...(body?.linkedOrderCode !== undefined ? { linkedOrderCode: cleanOpsDocId(body.linkedOrderCode, 48).toUpperCase() } : {}),
      ...(body?.linkedServiceLabel !== undefined ? { linkedServiceLabel: sanitizeOpsText(body.linkedServiceLabel, 160) } : {}),
      autoSentToCustomer: false,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.CUSTOMER_CARE_LOGS, logId, next);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'crm_reschedule_care_log',
      entityType: 'customer_care_log',
      entityId: logId,
      dataEnv,
      detail: {
        customerId: cur.customerId || '',
        previousReminderAt: cur.reminderAt || '',
        reminderAt: newReminderAt,
        rescheduledCount: next.rescheduledCount
      }
    });
    return next;
  }, { fetcher });

  return crmJson({ ok: true, careLog: updatedLog }, 200, corsHeaders);
}

async function handleUpdate(env, saToken, actor, crmAccess, body, dataEnv, fetcher, corsHeaders) {
  const roBlock = await assertCrmWritable(actor, crmAccess, corsHeaders);
  if (roBlock) return roBlock;
  const customerId = cleanOpsDocId(body?.customerId || '', 96);
  if (!customerId) {
    return crmJson({ ok: false, error: 'CUSTOMER_ID_REQUIRED' }, 400, corsHeaders);
  }
  const ownCheck = await assertSalesOwnsCustomerOrFounder(env, saToken, actor, crmAccess, dataEnv, customerId, fetcher);
  if (!ownCheck.ok) {
    return crmJson({ ok: false, error: ownCheck.error, message: ownCheck.message }, ownCheck.status, corsHeaders);
  }

  const patch = (body?.patch && typeof body.patch === 'object') ? body.patch : (body || {});
  const nowIso = new Date().toISOString();

  const updated = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, customerId);
    const snapMap = await tx.batchGet([docName]);
    const existing = snapMap.get(docName);
    if (!existing?.exists || !existing.data) {
      throw Object.assign(new Error('CUSTOMER_NOT_FOUND'), { status: 404, code: 'CUSTOMER_NOT_FOUND' });
    }

    const cur = { ...existing.data, customerId: existing.data.customerId || customerId };
    if ((cur.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) {
      throw Object.assign(new Error('CUSTOMER_NOT_FOUND'), { status: 404, code: 'CUSTOMER_NOT_FOUND' });
    }
    const isVerifiedCtv = isCustomerVerifiedForPhone(cur);

    // Sales CANNOT modify officialName of an activated/verified CTV!
    if (
      crmAccess.scope === 'self'
      && isVerifiedCtv
      && patch.officialName !== undefined
      && sanitizeOpsText(patch.officialName, 120) !== sanitizeOpsText(cur.officialName || cur.defaultGuestRepName || '', 120)
    ) {
      throw Object.assign(
        new Error('Không thể sửa tên chính thức của CTV đã xác thực. Vui lòng dùng tên gợi nhớ riêng (aliasName).'),
        { status: 403, code: 'CANNOT_EDIT_VERIFIED_OFFICIAL_NAME' }
      );
    }

    const next = { ...cur };
    delete next.gender;

    if (patch.customerType !== undefined && (crmAccess.scope === 'all' || !isVerifiedCtv)) {
      const nextType = normalizeCustomerType(patch.customerType);
      next.customerType = nextType;
      // Thẻ 31 M10: NEVER alter masterId / original displayCode (C/D/K) when upgrading RETAIL -> CTV/AGENCY!
      if (nextType === 'RETAIL' && !next.ctvUid) {
        next.activationStatus = '';
      } else if ((nextType === 'CTV' || nextType === 'AGENCY') && !next.activationStatus) {
        next.activationStatus = next.ctvUid ? 'ACTIVATED' : 'UNREGISTERED';
      }
    }
    if (patch.ctvCode !== undefined || patch.memberCode !== undefined) {
      const mCode = sanitizeOpsText(patch.memberCode || patch.ctvCode || '', 32).toUpperCase();
      next.ctvCode = mCode;
      next.memberCode = mCode;
    }
    if (patch.officialName !== undefined && (crmAccess.scope === 'all' || !isVerifiedCtv)) {
      const cleanName = sanitizeOpsText(patch.officialName, 120);
      next.officialName = cleanName;
      next.defaultGuestRepName = cleanName;
    } else if (patch.defaultGuestRepName !== undefined && (crmAccess.scope === 'all' || !isVerifiedCtv)) {
      const cleanName = sanitizeOpsText(patch.defaultGuestRepName, 120);
      next.officialName = cleanName;
      next.defaultGuestRepName = cleanName;
    }
    if (patch.birthDate !== undefined) next.birthDate = sanitizeBirthDate(patch.birthDate);
    if (patch.sourceLabel !== undefined || patch.sourceChannel !== undefined || patch.customerSource !== undefined) {
      const normSrc = normalizeCrmSourceFields(
        patch.customerSource || patch.sourceChannel || patch.sourceLabel || '',
        cur.customerSource || cur.sourceChannel || ''
      );
      next.sourceChannel = normSrc.key;
      next.sourceLabel = normSrc.label;
      next.customerSource = normSrc.key;
      next.customerSourceLabel = normSrc.label;
    }
    if (patch.phone !== undefined && (crmAccess.scope === 'all' || !isVerifiedCtv)) {
      const normP = normalizeVnPhone(patch.phone);
      const phones = normalizeCustomerPhonesList(cur);
      const dig = extractPhoneDigits(normP);
      const actorEmailLower = String(actor.email || '').trim().toLowerCase();
      next.phone = normP;
      if (dig.length >= 8) {
        const matchedPhone = phones.find((p) => p.digits === dig);
        if (!matchedPhone) {
          phones.push({
            digits: dig,
            raw: normP,
            verified: false,
            addedBySalesEmail: actorEmailLower,
            addedBySalesEmails: actorEmailLower ? [actorEmailLower] : [],
            addedAt: nowIso
          });
        } else {
          matchedPhone.addedBySalesEmails = collectNormalizedSalesEmails(
            matchedPhone.addedBySalesEmail,
            matchedPhone.addedBySalesEmails
          );
        }
      }
      next.phones = phones;
    }
    if (patch.email !== undefined) {
      const rawMail = sanitizeOpsText(patch.email, 200).toLowerCase();
      if (rawMail && !rawMail.includes('@')) {
        throw Object.assign(new Error('INVALID_EMAIL'), { status: 400, code: 'INVALID_EMAIL' });
      }
      next.email = rawMail;
    }
    if (patch.ctvUid !== undefined && crmAccess.scope === 'all') next.ctvUid = cleanOpsDocId(patch.ctvUid, 128);
    if (patch.ctvName !== undefined && crmAccess.scope === 'all') next.ctvName = sanitizeOpsText(patch.ctvName, 120);
    if (patch.companyName !== undefined) next.companyName = sanitizeOpsText(patch.companyName, 160);
    if (patch.taxCode !== undefined) next.taxCode = sanitizeOpsText(patch.taxCode, 32);
    if (patch.notes !== undefined) next.notes = sanitizeOpsText(patch.notes, 1000);
    if (patch.active !== undefined && crmAccess.scope === 'all') next.active = Boolean(patch.active);

    // Preserve original masterId & displayCode (C/D/K) immutably on all updates
    next.customerId = cur.customerId || customerId;
    next.masterId = cur.masterId || cur.customerId || customerId;
    if (cur.profileCode) next.profileCode = cur.profileCode;
    if (cur.customerCode) next.customerCode = cur.customerCode;
    if (!next.profileCode && next.customerCode) next.profileCode = next.customerCode;
    next.displayCode = next.profileCode || next.customerCode || '';

    next.updatedBy = actor.email;
    next.updatedAt = nowIso;

    tx.set(OPS_COLLECTIONS.CUSTOMERS, customerId, next);

    // If aliasName passed on crm_update_profile, update actor's own link
    if (patch.aliasName !== undefined && ownCheck.linkId && ownCheck.link) {
      tx.set(OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, ownCheck.linkId, {
        ...ownCheck.link,
        aliasName: sanitizeOpsText(patch.aliasName, 120) || ownCheck.link.aliasName,
        updatedAt: nowIso
      });
    }

    if (patch.phone !== undefined || patch.officialName !== undefined || patch.defaultGuestRepName !== undefined) {
      await upsertPhoneLookupIndexInTx(tx, env, dataEnv, next, nowIso);
    }
    appendOpsAuditInTx(tx, {
      actor,
      action: 'update_customer',
      entityType: 'customer',
      entityId: customerId,
      dataEnv,
      detail: { changedKeys: Object.keys(patch).filter((k) => k !== 'action' && k !== 'customerId') }
    });

    return next;
  }, { fetcher });

  return crmJson({
    ok: true,
    customer: sanitizeCustomerProfileForOutput(updated, {
      scope: crmAccess.scope,
      actorEmail: actor.email,
      link: ownCheck.link
    })
  }, 200, corsHeaders);
}

/**
 * Founder-only 4-Layer Hybrid O(1) CTV Account Lock / Unlock:
 *   Layer 1: ops_account_locks/ctv_${dataEnv}__${ctvUid} (< 450B O(1) doc — NEVER bloats live_registry!)
 *   Layer 2: portal_ctv_accounts/${ctvUid} (approvalStatus: 'LOCKED'|'APPROVED', loginLocked: true|false)
 *   Layer 3: ops_customers/${customerId} (activationStatus: 'LOCKED'|'ACTIVATED')
 *   Layer 4: Identity Toolkit disableUser (Live ONLY via setFirebaseUserDisabledLiveOnly; Pilot Firewall skips!)
 */
async function handleCrmLockUnlockCtvAccount(env, saToken, actor, crmAccess, body, dataEnv, isLock, fetcher, corsHeaders, nowMs) {
  if (!crmAccess.canLockCtv) {
    return crmJson(
      { ok: false, error: 'CRM_FOUNDER_ONLY', message: 'Chỉ Founder mới có quyền khóa hoặc mở khóa tài khoản CTV.' },
      403,
      corsHeaders
    );
  }
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return crmJson(await roBlock.json(), roBlock.status, corsHeaders);

  let ctvUid = cleanOpsDocId(body?.ctvUid || '', 128);
  let customerId = cleanOpsDocId(body?.customerId || '', 64);
  if (!ctvUid && customerId) {
    const cDoc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.CUSTOMERS, customerId, fetcher).catch(() => null);
    ctvUid = cleanOpsDocId(cDoc?.data?.ctvUid || '', 128);
  }
  if (!ctvUid) {
    return crmJson({ ok: false, error: 'CTV_UID_REQUIRED', message: 'Thiếu ctvUid để khóa/mở khóa tài khoản CTV.' }, 400, corsHeaders);
  }

  const matchedCustomerIds = [];
  if (customerId) {
    matchedCustomerIds.push(customerId);
  } else {
    const custQ = await fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.CUSTOMERS,
      { fieldPath: 'ctvUid', op: 'EQUAL', value: ctvUid, limit: 20, fallbackToBounded: true },
      fetcher
    ).catch(() => ({ docs: [] }));
    for (const r of (custQ?.docs || [])) {
      const d = r?.data || {};
      if ((d.dataEnv === 'live' ? 'live' : 'pilot') === dataEnv) {
        matchedCustomerIds.push(d.customerId || r.id);
      }
    }
    if (matchedCustomerIds.length) customerId = matchedCustomerIds[0];
  }

  const lockDocId = buildCtvAccountLockDocId(dataEnv, ctvUid);
  const nowIso = new Date(nowMs).toISOString();
  const minIatSec = Math.floor(nowMs / 1000);
  const internalReason = sanitizeOpsText(body?.reason || '', 200);

  const lockPayload = isLock
    ? {
        docId: lockDocId,
        accountType: 'ctv',
        ctvUid,
        dataEnv,
        locked: true,
        reason: CTV_LOCKED_MESSAGE_VI,
        internalReason,
        minIatSec,
        lockedBy: actor.email,
        lockedAt: nowIso,
        updatedAt: nowIso
      }
    : {
        docId: lockDocId,
        accountType: 'ctv',
        ctvUid,
        dataEnv,
        locked: false,
        reason: '',
        internalReason,
        minIatSec,
        unlockedBy: actor.email,
        unlockedAt: nowIso,
        updatedAt: nowIso
      };

  await runFirestoreTransaction(env, saToken, async (tx) => {
    const readNames = [
      fsDocName(env, 'portal_ctv_accounts', ctvUid),
      ...matchedCustomerIds.map((cid) => fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, cid))
    ];
    const snap = await tx.batchGet(readNames);

    // Layer 1: O(1) Per-CTV Lock Doc
    tx.set(OPS_COLLECTIONS.ACCOUNT_LOCKS, lockDocId, lockPayload);

    // Layer 2: portal_ctv_accounts/{ctvUid} — Pilot Firewall: NEVER overwrite Live global CTV doc from Pilot!
    const accSnap = snap.get(fsDocName(env, 'portal_ctv_accounts', ctvUid));
    const accBase = accSnap?.exists && accSnap.data ? accSnap.data : null;
    const isPilotOwnedAcc = Boolean(accBase && String(accBase.dataEnv || '').toLowerCase() === 'pilot');
    if (dataEnv === 'live' || isPilotOwnedAcc) {
      tx.set('portal_ctv_accounts', ctvUid, {
        ...(accBase || { uid: ctvUid }),
        uid: ctvUid,
        approvalStatus: isLock ? 'LOCKED' : 'APPROVED',
        ctvApproved: !isLock,
        loginLocked: isLock,
        ...(isLock ? { lockedBy: actor.email, lockedAt: nowIso, lockReason: internalReason } : { unlockedBy: actor.email, unlockedAt: nowIso }),
        updatedAt: nowIso
      });
    }

    // Layer 3: ops_customers/{customerId}
    for (const cid of matchedCustomerIds) {
      const cSnap = snap.get(fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, cid));
      if (!cSnap?.exists || !cSnap.data) continue;
      tx.set(OPS_COLLECTIONS.CUSTOMERS, cid, {
        ...cSnap.data,
        activationStatus: isLock ? 'LOCKED' : 'ACTIVATED',
        updatedBy: actor.email,
        updatedAt: nowIso
      });
    }

    appendOpsAuditInTx(tx, {
      actor,
      action: isLock ? 'crm_lock_ctv_account' : 'crm_unlock_ctv_account',
      entityType: 'ctv_account',
      entityId: ctvUid,
      dataEnv,
      detail: {
        lockDocId,
        customerIds: matchedCustomerIds,
        locked: isLock,
        internalReason
      }
    });
  }, { fetcher });

  // Layer 4: Live-Only Identity Toolkit (strict Pilot Firewall!) + immediate edge cache invalidation
  const identityToolkit = await setFirebaseUserDisabledLiveOnly(
    env,
    { uid: ctvUid, disabled: isLock, dataEnv },
    fetcher
  );
  invalidateAccountLockCache(dataEnv, ctvUid);

  return crmJson({
    ok: true,
    dataEnv,
    ctvUid,
    customerId,
    lockDocId,
    locked: isLock,
    lockPayloadBytes: new TextEncoder().encode(JSON.stringify(lockPayload)).length,
    message: isLock ? CTV_LOCKED_MESSAGE_VI : 'Đã mở khóa tài khoản CTV thành công.',
    identityToolkit
  }, 200, corsHeaders);
}

function matchesReportPeriod(dateStr, periodType, periodValue) {
  if (!periodType || periodType === 'all' || !periodValue) return true;
  const iso = String(dateStr || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const y = iso.slice(0, 4);
  const m = Number(iso.slice(5, 7));
  if (periodType === 'year') return y === String(periodValue).slice(0, 4);
  if (periodType === 'month') return iso.slice(0, 7) === String(periodValue).slice(0, 7);
  if (periodType === 'quarter') {
    const qMatch = /^(\d{4})-Q([1-4])$/i.exec(String(periodValue).trim());
    if (!qMatch) return true;
    const qNum = Math.ceil(m / 3);
    return y === qMatch[1] && qNum === Number(qMatch[2]);
  }
  return true;
}

function stripAllPiiDeep(val) {
  if (Array.isArray(val)) return val.map(stripAllPiiDeep);
  if (!val || typeof val !== 'object') return val;
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (REPORT_PII_KEYS.has(String(k).toLowerCase())) continue;
    out[k] = stripAllPiiDeep(v);
  }
  return out;
}

function resolveReportPeriodBounds(body = {}, nowMs = Date.now()) {
  const vnNow = getVnDateParts(nowMs);
  const explicitYear = Number(body?.year) || 0;
  const explicitMonthRaw = body?.month;
  const hasExplicitYear = explicitYear >= 2000 && explicitYear <= 2100;

  let periodType = ['month', 'quarter', 'year', 'all'].includes(String(body?.periodType || '').toLowerCase())
    ? String(body?.periodType || '').toLowerCase()
    : (hasExplicitYear
        ? (explicitMonthRaw !== undefined && explicitMonthRaw !== null && explicitMonthRaw !== '' && String(explicitMonthRaw).toLowerCase() !== 'all' ? 'month' : 'year')
        : 'month');

  let periodValue = sanitizeOpsText(body?.periodValue || '', 16);
  if (!periodValue) {
    if (hasExplicitYear) {
      const mNum = Number(explicitMonthRaw);
      if (periodType === 'month' && mNum >= 1 && mNum <= 12) {
        periodValue = `${explicitYear}-${String(mNum).padStart(2, '0')}`;
      } else {
        periodType = 'year';
        periodValue = String(explicitYear);
      }
    } else if (periodType === 'year') {
      periodValue = String(vnNow.yyyy);
    } else if (periodType === 'quarter') {
      periodValue = `${vnNow.yyyy}-Q${Math.ceil(Number(vnNow.mm) / 3)}`;
    } else if (periodType === 'all') {
      periodValue = 'all';
    } else {
      periodValue = vnNow.ym;
    }
  }

  let periodStart = `${vnNow.yyyy}-01-01`;
  let periodEnd = `${vnNow.yyyy}-12-31`;
  if (periodType === 'month' && /^\d{4}-\d{2}$/.test(periodValue)) {
    const y = Number(periodValue.slice(0, 4));
    const m = Number(periodValue.slice(5, 7));
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    periodStart = `${periodValue}-01`;
    periodEnd = `${periodValue}-${String(lastDay).padStart(2, '0')}`;
  } else if (periodType === 'quarter' && /^(\d{4})-Q([1-4])$/i.test(periodValue)) {
    const m = /^(\d{4})-Q([1-4])$/i.exec(periodValue);
    const y = Number(m[1]);
    const q = Number(m[2]);
    const startM = (q - 1) * 3 + 1;
    const endM = q * 3;
    const lastDay = new Date(Date.UTC(y, endM, 0)).getUTCDate();
    periodStart = `${y}-${String(startM).padStart(2, '0')}-01`;
    periodEnd = `${y}-${String(endM).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  } else if (periodType === 'year' && /^\d{4}/.test(periodValue)) {
    const y = periodValue.slice(0, 4);
    periodStart = `${y}-01-01`;
    periodEnd = `${y}-12-31`;
  } else if (periodType === 'all') {
    periodStart = '2000-01-01';
    periodEnd = '2099-12-31';
  }

  return { periodType, periodValue, periodStart, periodEnd };
}

function orderNeedsCashEventsFallback(o = {}) {
  const rawSt = String(o.status || '').trim().toLowerCase();
  if (o.isDeleted === true || rawSt === 'deleted' || rawSt === 'draft_unsent' || rawSt === 'draft') return false;
  const ar = Math.max(0, Math.round(Number(o.actualReceived) || 0));
  const rf = Math.max(0, Math.round(Number(o.customerRefundPaid) || 0));
  if (ar === 0 && rf === 0) return false;
  const events = Array.isArray(o.crmCashEvents) ? o.crmCashEvents : [];
  if (events.length === 0) return true;
  let sumRec = 0;
  let sumRef = 0;
  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue;
    const amt = Math.max(0, Math.round(Number(ev.amountVnd ?? ev.amount) || 0));
    if (String(ev.type || '').toUpperCase() === 'REFUND') sumRef += amt;
    else sumRec += amt;
  }
  return sumRec !== ar || sumRef !== rf;
}

function buildFallbackCashEventsFromVouchers(voucherDocs = [], dataEnv = 'pilot') {
  const eventsByOrder = new Map();
  for (const r of (Array.isArray(voucherDocs) ? voucherDocs : [])) {
    const v = r?.data || {};
    if ((v.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
    const st = String(v.status || '').trim().toLowerCase();
    if (st && st !== 'active' && st !== 'approved' && st !== 'paid') continue;
    const orderCode = cleanOpsDocId(v.orderCode || '', 48).toUpperCase();
    if (!orderCode) continue;
    const amt = Math.max(0, Math.round(Number(v.amount) || 0));
    if (amt <= 0) continue;
    const vType = String(v.voucherType || '').trim().toUpperCase();
    const bCat = String(v.businessCategory || '').trim().toLowerCase();
    const evDate = String(v.voucherDate || v.txDate || v.createdAt || '').trim();
    const evId = cleanOpsDocId(v.voucherNo || r.id || '', 80);
    if (!evId) continue;

    let evType = '';
    if (bCat === 'customer_refund' || v.isCustomerRefund === true) {
      evType = 'REFUND';
    } else if (
      (vType === 'PT' || vType === 'RECEIPT')
      && v.appliedToOrderCash !== false
    ) {
      evType = 'RECEIPT';
    }
    if (!evType) continue;

    const prev = eventsByOrder.get(orderCode) || [];
    eventsByOrder.set(orderCode, appendCrmCashEvent(prev, {
      id: evId,
      type: evType,
      date: evDate,
      amountVnd: amt
    }));
  }
  return eventsByOrder;
}

function resolveOfficialOrderDateIso(o = {}) {
  const candidates = [o.bookedDate, o.bookingDate, o.bookedAt, o.createdDateVn, o.createdAt];
  for (const raw of candidates) {
    const s = String(raw || '').trim();
    if (!s) continue;
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const ms = Date.parse(s);
    if (Number.isFinite(ms)) return getVnDateParts(ms).isoDate;
  }
  return '';
}

/**
 * Founder-only Monthly/Quarterly/Yearly CRM Report (Thẻ 31 M12):
 *   - Strictly Founder (BW) ONLY (403 CRM_FOUNDER_ONLY for Lan Anh BP and all non-Founders)
 *   - Hybrid crmCashEvents: drains ONLY CUSTOMERS (<= 10p) + ORDERS (<= 15p) => <= 26 subrequests by default;
 *     bounded VOUCHERS_CASH fallback (maxPages: 6 => <= 32 / 50 total) ONLY for legacy orders missing crmCashEvents.
 *   - Sets reconciliationWarning = 'Kỳ số liệu chưa đối soát đầy đủ' when fallback caps out or cash mismatches remain.
 *   - Tab 1 (performance): Single Source of Truth, sorted descending by profitVnd (+ pendingNetCount).
 *   - Tab 2 (debts): 5-column ledger (Đầu kỳ / Phát sinh [official booking date] / Đã thu đã đối soát / Điều chỉnh-Hoàn / Cuối kỳ).
 *   - STRICTLY 0 BYTE PII (no phone, email, birthDate, names, CSKH notes, taxCode, address).
 */
async function handleFounderMonthlyReport(env, saToken, crmAccess, body, dataEnv, fetcher, corsHeaders, nowMs) {
  if (
    !crmAccess.canExportReport
    || crmAccess.crmPermissionTier === 'BP_READ_ONLY'
    || (crmAccess.crmPermissionTier !== 'BW_MASTER' && crmAccess.crmPermissionTier !== 'FOUNDER_PREVIEW')
  ) {
    return crmJson(
      { ok: false, error: 'CRM_FOUNDER_ONLY', requiredPermission: 'BW', message: 'Chỉ Founder (quyền BW) mới có quyền xuất báo cáo CRM tổng hợp.' },
      403,
      corsHeaders
    );
  }

  const { periodType, periodValue, periodStart, periodEnd } = resolveReportPeriodBounds(body, nowMs);

  const [custDocs, orderDocs] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.CUSTOMERS, { pageSize: 300, maxDocs: 3000, maxPages: 10 }, fetcher),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.ORDERS, { pageSize: 300, maxDocs: 4500, maxPages: 15 }, fetcher)
  ]);

  const custById = new Map();
  let activatedCtvCount = 0;
  let unregisteredCount = 0;
  let pendingActivationCount = 0;
  let lockedCount = 0;

  for (const r of custDocs) {
    const d = r?.data || {};
    if (d.active === false) continue;
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
    const cid = d.customerId || r.id;
    const custType = normalizeCustomerType(d.customerType);
    const act = resolveActivationStatus({ ...d, customerType: custType });
    if (act === 'ACTIVATED') activatedCtvCount += 1;
    else if (act === 'PENDING_ACTIVATION') pendingActivationCount += 1;
    else if (act === 'LOCKED') lockedCount += 1;
    else if (act === 'UNREGISTERED') unregisteredCount += 1;
    const srcNorm = normalizeCrmSourceFields(d.sourceChannel || d.sourceLabel || '', '');

    custById.set(cid, {
      customerId: cid,
      profileCode: String(d.profileCode || d.customerCode || '').trim().toUpperCase(),
      customerType: custType,
      activationStatus: act,
      sourceChannel: srcNorm.key,
      sourceLabel: srcNorm.label,
      periodOrders: [],
      allEnvOrders: []
    });
  }

  const envOrders = [];
  let legacyOrdersNeedingFallback = 0;
  for (const r of orderDocs) {
    const o = r?.data || {};
    if (o.isDeleted === true || o.status === 'deleted') continue;
    if ((o.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
    const ordObj = { ...o, orderCode: o.orderCode || r.id };
    envOrders.push(ordObj);
    if (orderNeedsCashEventsFallback(ordObj)) {
      legacyOrdersNeedingFallback += 1;
    }
  }

  // Bounded VOUCHERS_CASH fallback (maxPages: 6 => grand total <= 32 / 50 subrequests!)
  let usedVoucherFallback = false;
  let voucherFallbackCapped = false;
  let fallbackCashEventsByOrder = new Map();
  if (legacyOrdersNeedingFallback > 0) {
    usedVoucherFallback = true;
    const fallbackVouchers = await fsDrainCollection(
      env,
      saToken,
      OPS_COLLECTIONS.VOUCHERS_CASH,
      { pageSize: 300, maxDocs: 1800, maxPages: 6 },
      fetcher
    ).catch(() => []);
    if (fallbackVouchers.length >= 1800) {
      voucherFallbackCapped = true;
    }
    fallbackCashEventsByOrder = buildFallbackCashEventsFromVouchers(fallbackVouchers, dataEnv);
  }

  const unlinkedPeriodOrdersByType = { CTV: [], AGENCY: [], RETAIL: [] };
  const unlinkedAllEnvOrders = [];
  for (const rawOrd of envOrders) {
    let ord = rawOrd;
    if (orderNeedsCashEventsFallback(rawOrd)) {
      const synthesized = fallbackCashEventsByOrder.get(String(rawOrd.orderCode || '').toUpperCase());
      if (synthesized && synthesized.length > 0) {
        ord = { ...rawOrd, crmCashEvents: synthesized };
      }
    }
    const cid = cleanOpsDocId(ord.customerId || '', 64);
    const officialDate = resolveOfficialOrderDateIso(ord);
    const inPeriod = periodType === 'all' || (officialDate && officialDate >= periodStart && officialDate <= periodEnd);

    if (cid && custById.has(cid)) {
      const bucket = custById.get(cid);
      bucket.allEnvOrders.push(ord);
      if (inPeriod) bucket.periodOrders.push(ord);
    } else {
      unlinkedAllEnvOrders.push(ord);
      if (inPeriod) {
        const cType = normalizeCustomerType(ord.customerType);
        (unlinkedPeriodOrdersByType[cType] || unlinkedPeriodOrdersByType.RETAIL).push(ord);
      }
    }
  }

  const byTypePerf = {
    CTV: { customerType: 'CTV', ordersCount: 0, revenueVnd: 0, profitVnd: 0, pendingNetCount: 0, remainingDebtVnd: 0, endingBalanceVnd: 0 },
    AGENCY: { customerType: 'AGENCY', ordersCount: 0, revenueVnd: 0, profitVnd: 0, pendingNetCount: 0, remainingDebtVnd: 0, endingBalanceVnd: 0 },
    RETAIL: { customerType: 'RETAIL', ordersCount: 0, revenueVnd: 0, profitVnd: 0, pendingNetCount: 0, remainingDebtVnd: 0, endingBalanceVnd: 0 }
  };

  let totalOrders = 0;
  let totalRevenueVnd = 0;
  let totalProfitVnd = 0;
  let totalPendingNetCount = 0;
  let totalRoomNights = 0;

  let totalOpeningBalanceVnd = 0;
  let totalIncurredVnd = 0;
  let totalReceivedReconciledVnd = 0;
  let totalRefundPaidVnd = 0;
  let totalCancelReductionVnd = 0;
  let totalAdjustmentRefundVnd = 0;
  let totalEndingBalanceVnd = 0;
  let totalRemainingDebtVnd = 0;
  let totalPendingRefundVnd = 0;
  let hasUnreconciledData = Boolean(voucherFallbackCapped);

  const performanceRows = [];
  const debtRows = [];

  for (const cust of custById.values()) {
    const perfAgg = aggregateCrmOrdersMetrics(cust.periodOrders);
    let custRoomNights = 0;
    for (const o of cust.periodOrders) {
      const c = computeCrmOrderContribution(o);
      if (c.counted) custRoomNights += Math.max(0, Math.floor(Number(o.totalRoomNights) || 0));
    }

    const ledger = computeCrm5ColDebtLedgerRow(cust.allEnvOrders, {
      fromDate: periodStart,
      toDate: periodEnd
    });
    if (ledger.hasUnreconciledData) {
      hasUnreconciledData = true;
    }

    totalOrders += perfAgg.ordersCount;
    totalRevenueVnd += perfAgg.totalRevenueVnd;
    totalProfitVnd += perfAgg.completeNetProfitVnd;
    totalPendingNetCount += perfAgg.pendingNetCount;
    totalRoomNights += custRoomNights;

    totalOpeningBalanceVnd += ledger.openingBalanceVnd;
    totalIncurredVnd += ledger.incurredVnd;
    totalReceivedReconciledVnd += ledger.receivedReconciledVnd;
    totalRefundPaidVnd += ledger.refundPaidVnd;
    totalCancelReductionVnd += ledger.cancelReductionVnd;
    totalAdjustmentRefundVnd += ledger.adjustmentRefundVnd;
    totalEndingBalanceVnd += ledger.endingBalanceVnd;
    totalRemainingDebtVnd += ledger.receivableAtEndVnd;
    totalPendingRefundVnd += ledger.pendingRefundAtEndVnd;

    const tb = byTypePerf[cust.customerType] || byTypePerf.RETAIL;
    tb.ordersCount += perfAgg.ordersCount;
    tb.revenueVnd += perfAgg.totalRevenueVnd;
    tb.profitVnd += perfAgg.completeNetProfitVnd;
    tb.pendingNetCount += perfAgg.pendingNetCount;
    tb.remainingDebtVnd += ledger.receivableAtEndVnd;
    tb.endingBalanceVnd += ledger.endingBalanceVnd;

    performanceRows.push({
      customerId: cust.customerId,
      profileCode: cust.profileCode,
      customerType: cust.customerType,
      activationStatus: cust.activationStatus,
      sourceChannel: cust.sourceChannel,
      sourceLabel: cust.sourceLabel,
      ordersCount: perfAgg.ordersCount,
      roomNights: custRoomNights,
      revenueVnd: perfAgg.totalRevenueVnd,
      profitVnd: perfAgg.completeNetProfitVnd,
      completeNetProfitVnd: perfAgg.completeNetProfitVnd,
      completeNetOrdersCount: perfAgg.completeNetOrdersCount,
      pendingNetCount: perfAgg.pendingNetCount,
      allPendingNet: perfAgg.allPendingNet,
      displayProfitLabel: perfAgg.displayProfitLabel
    });

    const hasAnyLedgerActivity = (
      ledger.openingBalanceVnd !== 0
      || ledger.incurredVnd !== 0
      || ledger.receivedReconciledVnd !== 0
      || ledger.adjustmentRefundVnd !== 0
      || ledger.endingBalanceVnd !== 0
    );
    if (hasAnyLedgerActivity) {
      debtRows.push({
        customerId: cust.customerId,
        profileCode: cust.profileCode,
        customerType: cust.customerType,
        activationStatus: cust.activationStatus,
        ordersCount: perfAgg.ordersCount,
        openingBalanceVnd: ledger.openingBalanceVnd,
        incurredVnd: ledger.incurredVnd,
        receivedReconciledVnd: ledger.receivedReconciledVnd,
        refundPaidVnd: ledger.refundPaidVnd,
        cancelReductionVnd: ledger.cancelReductionVnd,
        adjustmentRefundVnd: ledger.adjustmentRefundVnd,
        endingBalanceVnd: ledger.endingBalanceVnd,
        endingStatusLabel: ledger.endingStatusLabel,
        pendingRefundAtEndVnd: ledger.pendingRefundAtEndVnd,
        receivableAtEndVnd: ledger.receivableAtEndVnd,
        hasUnreconciledData: ledger.hasUnreconciledData,
        reconciliationWarning: ledger.reconciliationWarning,
        // Backward-compatible summary aliases
        totalReceivableVnd: ledger.incurredVnd,
        totalReceivedVnd: ledger.receivedReconciledVnd,
        remainingDebtVnd: ledger.receivableAtEndVnd
      });
    }
  }

  // Include orders that have no linked customerId yet in summary totals so totals never silently drop money
  for (const [cType, list] of Object.entries(unlinkedPeriodOrdersByType)) {
    if (!list.length) continue;
    const uAgg = aggregateCrmOrdersMetrics(list);
    let uNights = 0;
    for (const o of list) {
      if (computeCrmOrderContribution(o).counted) uNights += Math.max(0, Math.floor(Number(o.totalRoomNights) || 0));
    }
    totalOrders += uAgg.ordersCount;
    totalRevenueVnd += uAgg.totalRevenueVnd;
    totalProfitVnd += uAgg.completeNetProfitVnd;
    totalPendingNetCount += uAgg.pendingNetCount;
    totalRoomNights += uNights;
    const tb = byTypePerf[cType] || byTypePerf.RETAIL;
    tb.ordersCount += uAgg.ordersCount;
    tb.revenueVnd += uAgg.totalRevenueVnd;
    tb.profitVnd += uAgg.completeNetProfitVnd;
    tb.pendingNetCount += uAgg.pendingNetCount;
  }
  if (unlinkedAllEnvOrders.length > 0) {
    const uLedger = computeCrm5ColDebtLedgerRow(unlinkedAllEnvOrders, { fromDate: periodStart, toDate: periodEnd });
    if (uLedger.hasUnreconciledData) hasUnreconciledData = true;
    totalOpeningBalanceVnd += uLedger.openingBalanceVnd;
    totalIncurredVnd += uLedger.incurredVnd;
    totalReceivedReconciledVnd += uLedger.receivedReconciledVnd;
    totalRefundPaidVnd += uLedger.refundPaidVnd;
    totalCancelReductionVnd += uLedger.cancelReductionVnd;
    totalAdjustmentRefundVnd += uLedger.adjustmentRefundVnd;
    totalEndingBalanceVnd += uLedger.endingBalanceVnd;
    totalRemainingDebtVnd += uLedger.receivableAtEndVnd;
    totalPendingRefundVnd += uLedger.pendingRefundAtEndVnd;
  }

  // Tab 1 M12: Sort descending by profitVnd (completeNetProfitVnd), keeping allPendingNet separated cleanly
  performanceRows.sort((a, b) => {
    if (a.allPendingNet !== b.allPendingNet) return a.allPendingNet ? 1 : -1;
    if (b.profitVnd !== a.profitVnd) return b.profitVnd - a.profitVnd;
    return (b.revenueVnd - a.revenueVnd) || (b.ordersCount - a.ordersCount);
  });

  // Tab 2 M12: Sort descending by endingBalanceVnd (highest receivable first, pending refund at end)
  debtRows.sort((a, b) => (b.endingBalanceVnd - a.endingBalanceVnd) || (b.incurredVnd - a.incurredVnd));

  const reconciliationWarning = hasUnreconciledData ? 'Kỳ số liệu chưa đối soát đầy đủ' : '';

  const reportPayload = stripAllPiiDeep({
    ok: true,
    piiStripped: true,
    dataEnv,
    periodType,
    periodValue,
    periodStart,
    periodEnd,
    usedVoucherFallback,
    voucherFallbackCapped,
    hasUnreconciledData,
    reconciliationWarning,
    tabs: {
      performance: {
        summary: {
          totalCustomers: custById.size,
          activatedCtvCount,
          unregisteredCount,
          pendingActivationCount,
          lockedCount,
          totalOrders,
          totalRoomNights,
          totalRevenueVnd,
          totalProfitVnd,
          totalPendingNetCount
        },
        byType: Object.values(byTypePerf),
        rows: performanceRows
      },
      debts: {
        summary: {
          debtorCustomersCount: debtRows.filter((x) => x.endingBalanceVnd > 0).length,
          pendingRefundCustomersCount: debtRows.filter((x) => x.endingBalanceVnd < 0).length,
          totalOpeningBalanceVnd,
          totalIncurredVnd,
          totalReceivedReconciledVnd,
          totalRefundPaidVnd,
          totalCancelReductionVnd,
          totalAdjustmentRefundVnd,
          totalEndingBalanceVnd,
          totalReceivableVnd: totalIncurredVnd,
          totalReceivedVnd: totalReceivedReconciledVnd,
          totalRemainingDebtVnd,
          totalPendingRefundVnd,
          hasUnreconciledData,
          reconciliationWarning
        },
        byType: Object.values(byTypePerf).map((b) => ({
          customerType: b.customerType,
          remainingDebtVnd: b.remainingDebtVnd,
          endingBalanceVnd: b.endingBalanceVnd
        })),
        rows: debtRows
      }
    }
  });

  return crmJson(reportPayload, 200, corsHeaders);
}

/**
 * Pure 0-Token Near-Match Suggestion Detector (Thẻ 31 M10):
 * Detects active customers with same normalized name but different/missing phones so Founder decides manually.
 * NEVER auto-merges!
 */
function buildNearMatchSuggestionsFromCustomers(activeCustomers = [], openDuplicateTickets = []) {
  const byNameKey = new Map();
  for (const c of (Array.isArray(activeCustomers) ? activeCustomers : [])) {
    if (!c || c.active === false) continue;
    const rawName = sanitizeOpsText(c.officialName || c.defaultGuestRepName || c.ctvName || c.name || '', 120);
    const normName = foldVi(rawName).replace(/\s+/g, ' ').trim();
    if (!normName || normName.length < 2) continue;
    if (!byNameKey.has(normName)) byNameKey.set(normName, []);
    byNameKey.get(normName).push(c);
  }

  const suggestions = [];
  for (const [normName, group] of byNameKey.entries()) {
    if (group.length < 2) continue;
    const uniqueCusts = [];
    const seenIds = new Set();
    for (const c of group) {
      const cid = String(c.customerId || '').trim();
      if (!cid || seenIds.has(cid)) continue;
      seenIds.add(cid);
      uniqueCusts.push(c);
    }
    if (uniqueCusts.length < 2) continue;

    const phoneDigitSets = uniqueCusts.map((c) => new Set(normalizeCustomerPhonesList(c).map((p) => p.digits)));
    const hasMissingPhone = phoneDigitSets.some((s) => s.size === 0);
    const allDistinctDigits = new Set();
    for (const s of phoneDigitSets) for (const d of s) allDistinctDigits.add(d);
    const hasDifferentPhones = allDistinctDigits.size >= 2 || hasMissingPhone;

    suggestions.push({
      suggestionId: cleanOpsDocId(`near_name_${normName.replace(/[^a-z0-9]+/g, '_')}`, 80),
      matchType: hasDifferentPhones ? 'SAME_NAME_DIFF_OR_MISSING_PHONE' : 'SAME_NAME_UNVERIFIED_PHONE',
      normalizedName: normName,
      reason: hasMissingPhone
        ? 'Trùng tên nhưng thiếu SĐT ở ít nhất 1 hồ sơ — chờ Founder kiểm tra ghép/tách thủ công.'
        : 'Trùng tên nhưng khác SĐT hoặc chưa xác minh — chờ Founder kiểm tra ghép/tách thủ công.',
      recommendedAction: 'FOUNDER_MANUAL_REVIEW',
      autoMerged: false,
      customers: uniqueCusts.map((c) => {
        const phones = normalizeCustomerPhonesList(c);
        return {
          customerId: c.customerId || '',
          profileCode: String(c.profileCode || c.customerCode || '').trim().toUpperCase(),
          customerType: normalizeCustomerType(c.customerType),
          officialName: sanitizeOpsText(c.officialName || c.defaultGuestRepName || c.ctvName || '', 120),
          phone: phones[0]?.raw || c.phone || '',
          phonesCount: phones.length,
          verified: isCustomerVerifiedForPhone(c),
          activationStatus: resolveActivationStatus(c),
          createdAt: c.createdAt || ''
        };
      })
    });
  }

  for (const t of (Array.isArray(openDuplicateTickets) ? openDuplicateTickets : [])) {
    if (!t || String(t.status || '').toUpperCase() !== 'OPEN') continue;
    suggestions.push({
      suggestionId: cleanOpsDocId(t.id || '', 80),
      matchType: 'DUPLICATE_PHONE_REVIEW',
      normalizedName: '',
      reason: 'Trùng SĐT giữa các hồ sơ chưa xác minh — chờ Founder duyệt ghép/tách.',
      recommendedAction: 'FOUNDER_MANUAL_REVIEW',
      autoMerged: false,
      ticketId: t.id || '',
      phone: t.phone || '',
      candidateCustomerIds: Array.isArray(t.candidateCustomerIds) ? t.candidateCustomerIds : (Array.isArray(t.customerIds) ? t.customerIds : [])
    });
  }

  return suggestions;
}

async function handleGetNearMatchSuggestions(env, saToken, crmAccess, dataEnv, fetcher, corsHeaders) {
  if (!crmAccess.canManageMasterCrm || crmAccess.crmPermissionTier !== 'BW_MASTER') {
    return crmJson(
      { ok: false, error: 'CRM_FOUNDER_ONLY', requiredPermission: 'BW', message: 'Chỉ Founder (quyền BW) mới có quyền xem gợi ý hồ sơ gần giống.' },
      403,
      corsHeaders
    );
  }

  const [custDocs, queueDocs] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.CUSTOMERS, { pageSize: 300, maxDocs: 3000, maxPages: 10 }, fetcher).catch(() => []),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, { pageSize: 200, maxDocs: 600, maxPages: 3 }, fetcher).catch(() => [])
  ]);

  const activeCustomers = [];
  for (const r of custDocs) {
    const d = r?.data || {};
    if (d.active === false) continue;
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
    activeCustomers.push({ ...d, customerId: d.customerId || r.id });
  }
  const openTickets = [];
  for (const r of queueDocs) {
    const d = r?.data || {};
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
    if (String(d.type || '') === 'CRM_DUPLICATE_SUSPECT' && String(d.status || '').toUpperCase() === 'OPEN') {
      openTickets.push({ ...d, id: d.id || r.id });
    }
  }

  const suggestions = buildNearMatchSuggestionsFromCustomers(activeCustomers, openTickets);
  return crmJson({
    ok: true,
    dataEnv,
    autoMerged: false,
    totalSuggestions: suggestions.length,
    suggestions
  }, 200, corsHeaders);
}

/**
 * M08.3 + M09 + M10 + M12: Idempotent, Zero-Wipe Live CRM Backfill (Founder BW ONLY).
 *   - dryRun: true (default) -> returns full stats + K0001 order-by-order reconciliation audit + nearMatchSuggestions
 *   - dryRun: false -> applies up to chunkSize (<= 15) pending items atomically in 1 TX:
 *       1) Links portal_ctv_accounts into ops_customers (preserving original C/D/K master code if verified phone matches)
 *       2) Links historical ops_orders to ops_customers + recomputes ops_customer_sales_links (0đ drift, 0 'outside_web')
 *       3) Backfills ops_orders.crmCashEvents from ops_vouchers_cash so M12 stays <= 26 subrequests
 *   - Zero-Wipe: NEVER deletes or wipes any existing customer, link, or order!
 */
async function handleBackfillCrmLive(env, saToken, actor, crmAccess, body, dataEnv, fetcher, corsHeaders, nowMs) {
  if (!crmAccess.canManageMasterCrm || crmAccess.crmPermissionTier !== 'BW_MASTER') {
    return crmJson(
      { ok: false, error: 'CRM_FOUNDER_ONLY', requiredPermission: 'BW', message: 'Chỉ Founder (quyền BW) mới có quyền chạy Backfill CRM Live.' },
      403,
      corsHeaders
    );
  }
  const roBlock = await assertCrmWritable(actor, crmAccess, corsHeaders);
  if (roBlock) return roBlock;

  const dryRun = body?.dryRun === false ? false : true;
  const chunkSize = Math.min(BACKFILL_LIVE_MAX_CHUNK, Math.max(1, Math.floor(Number(body?.chunkSize) || BACKFILL_LIVE_MAX_CHUNK)));
  const targetProfileCode = sanitizeOpsText(body?.targetProfileCode || 'K0001', 24).toUpperCase();
  const nowIso = new Date(nowMs || Date.now()).toISOString();

  const [custDocs, linkDocs, ctvDocs, orderDocs, voucherDocs] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.CUSTOMERS, { pageSize: 300, maxDocs: 3000, maxPages: 10 }, fetcher).catch(() => []),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, { pageSize: 300, maxDocs: 4000, maxPages: 12 }, fetcher).catch(() => []),
    fsDrainCollection(env, saToken, 'portal_ctv_accounts', { pageSize: 250, maxDocs: 2000, maxPages: 8 }, fetcher).catch(() => []),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.ORDERS, { pageSize: 300, maxDocs: 4000, maxPages: 12 }, fetcher).catch(() => []),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, { pageSize: 300, maxDocs: 2400, maxPages: 8 }, fetcher).catch(() => [])
  ]);

  const customersById = new Map();
  const customerIdByCtvUid = new Map();
  const customerIdByVerifiedPhone = new Map();
  const customerIdsByAnyPhone = new Map();
  const customerIdByProfileCode = new Map();
  const activeCustomers = [];

  for (const r of custDocs) {
    const d = r?.data || {};
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
    const cid = d.customerId || r.id;
    const obj = { ...d, customerId: cid };
    customersById.set(cid, obj);
    if (d.active === false) continue;
    activeCustomers.push(obj);
    const pCode = String(d.profileCode || d.customerCode || '').trim().toUpperCase();
    if (pCode) customerIdByProfileCode.set(pCode, cid);
    if (d.ctvUid) customerIdByCtvUid.set(String(d.ctvUid), cid);
    for (const p of normalizeCustomerPhonesList(obj)) {
      if (!customerIdsByAnyPhone.has(p.digits)) customerIdsByAnyPhone.set(p.digits, []);
      if (!customerIdsByAnyPhone.get(p.digits).includes(cid)) {
        customerIdsByAnyPhone.get(p.digits).push(cid);
      }
      if (p.verified === true || isCustomerVerifiedForPhone(obj, p.digits)) {
        if (!customerIdByVerifiedPhone.has(p.digits)) customerIdByVerifiedPhone.set(p.digits, cid);
      }
    }
  }

  const existingLinksById = new Map();
  const linksByCustId = new Map();
  for (const r of linkDocs) {
    const ld = r?.data || {};
    if ((ld.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
    const lid = ld.linkId || r.id;
    existingLinksById.set(lid, { ...ld, linkId: lid });
    if (ld.active !== false && ld.customerId) {
      if (!linksByCustId.has(ld.customerId)) linksByCustId.set(ld.customerId, []);
      linksByCustId.get(ld.customerId).push(ld);
    }
  }

  const envOrders = [];
  for (const r of orderDocs) {
    const o = r?.data || {};
    if (o.isDeleted === true || o.status === 'deleted') continue;
    if ((o.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
    envOrders.push(hydrateOrderWithCrmCashEvents({ ...o, orderCode: o.orderCode || r.id }));
  }

  // 1) Plan CTV/Agency account linkages from `portal_ctv_accounts` (preserve existing C/D/K master code if verified phone matches!)
  const activeCtvAccounts = [];
  const plannedCtvUpdates = [];
  const plannedCtvCreates = [];
  const plannedCtvCreateByUid = new Map();
  const plannedCtvCreateByPhone = new Map();
  for (const r of ctvDocs) {
    const ctv = r?.data || {};
    if (ctv.dataEnv && ctv.dataEnv !== dataEnv) continue;
    if (ctv.active === false || String(ctv.approvalStatus || '').toUpperCase() === 'REJECTED') continue;
    const ctvUid = cleanOpsDocId(ctv.uid || r.id || '', 128);
    if (!ctvUid) continue;
    activeCtvAccounts.push({ ...ctv, uid: ctvUid });
    if (customerIdByCtvUid.has(ctvUid)) continue;

    const normPhone = normalizeVnPhone(ctv.phone || '');
    const digits = extractPhoneDigits(normPhone);
    const matchedCustId = digits.length >= 8 ? customerIdByVerifiedPhone.get(digits) : '';
    const ctvCode = String(ctv.profileCode || ctv.ctvCode || '').trim().toUpperCase();
    const rawType = ctv.customerType || ctv.accountType || 'CTV';
    const ctvCustomerType = normalizeCustomerType(rawType) === 'AGENCY' ? 'AGENCY' : 'CTV';
    const actStatus = (ctv.loginLocked === true || String(ctv.approvalStatus || '').toUpperCase() === 'LOCKED')
      ? 'LOCKED'
      : (String(ctv.approvalStatus || '').toUpperCase() === 'PENDING_APPROVAL' ? 'PENDING_ACTIVATION' : 'ACTIVATED');

    if (matchedCustId && customersById.has(matchedCustId)) {
      plannedCtvUpdates.push({
        kind: 'link_ctv_to_existing_master',
        customerId: matchedCustId,
        ctvUid,
        ctvCode,
        customerType: ctvCustomerType,
        ctvName: sanitizeOpsText(ctv.fullName || ctv.name || '', 120),
        activationStatus: actStatus,
        assignedSalesEmail: String(ctv.assignedSalesEmail || ctv.salesEmail || '').trim().toLowerCase(),
        assignedSalesName: sanitizeOpsText(ctv.assignedSalesName || ctv.salesName || '', 80)
      });
    } else if (digits.length >= 8 && plannedCtvCreateByPhone.has(digits)) {
      // Another CTV account already queued for the exact same phone -> leave for duplicateGroups review, do not create 2 masters!
      const dupTarget = plannedCtvCreateByPhone.get(digits);
      if (ctv.assignedSalesEmail) {
        dupTarget.extraSalesLinks.push({
          salesEmail: String(ctv.assignedSalesEmail || ctv.salesEmail || '').trim().toLowerCase(),
          salesName: sanitizeOpsText(ctv.assignedSalesName || ctv.salesName || '', 80),
          aliasName: sanitizeOpsText(ctv.fullName || ctv.name || '', 120)
        });
      }
    } else {
      const createItem = {
        kind: 'create_customer_from_ctv',
        ctvUid,
        ctvCode,
        customerType: ctvCustomerType,
        officialName: sanitizeOpsText(ctv.fullName || ctv.name || ctv.email || ctvUid, 120),
        phone: normPhone,
        phoneDigits: digits,
        email: normalizeEmail(ctv.email || ''),
        activationStatus: actStatus,
        assignedSalesEmail: String(ctv.assignedSalesEmail || ctv.salesEmail || '').trim().toLowerCase(),
        assignedSalesName: sanitizeOpsText(ctv.assignedSalesName || ctv.salesName || '', 80),
        extraSalesLinks: [],
        createdAt: ctv.createdAt || nowIso
      };
      plannedCtvCreates.push(createItem);
      plannedCtvCreateByUid.set(ctvUid, createItem);
      if (digits.length >= 8) plannedCtvCreateByPhone.set(digits, createItem);
    }
  }

  // 2) Scan `ops_orders`: discover all order customers, backfill crmCashEvents, attach verified customerId, and queue brand-new order customers
  const voucherEventsByOrder = buildFallbackCashEventsFromVouchers(voucherDocs, dataEnv);
  const plannedOrderCashBackfills = [];
  const plannedOrderCustomerLinks = [];
  const newOrderCustomersByPhone = new Map();
  const orderCustomerKeys = new Set();
  const ambiguousOrderMap = new Map();

  for (const o of envOrders) {
    const existingEvs = Array.isArray(o.crmCashEvents) ? o.crmCashEvents : [];
    const fromVouchers = voucherEventsByOrder.get(o.orderCode) || [];
    if (fromVouchers.length > 0) {
      let merged = existingEvs;
      for (const ev of fromVouchers) {
        merged = appendCrmCashEvent(merged, ev);
      }
      if (JSON.stringify(merged) !== JSON.stringify(existingEvs)) {
        plannedOrderCashBackfills.push({
          kind: 'backfill_order_cash_events',
          orderCode: o.orderCode,
          crmCashEvents: merged
        });
      }
    }

    const sEmail = String(o.salesEmail || '').trim().toLowerCase();
    const sName = sanitizeOpsText(o.salesName || '', 80);
    const oName = sanitizeOpsText(o.ctvName || o.guestRepName || o.customerName || '', 120);
    const oPhoneNorm = normalizeVnPhone(o.ctvPhone || o.guestPhone || o.customerPhone || o.phone || '');
    const oDigits = extractPhoneDigits(oPhoneNorm);
    const oType = normalizeCustomerType(o.customerType || (o.ctvUid ? 'CTV' : 'RETAIL'));
    const oSrc = normalizeCrmSourceFields(o.customerSource || o.sourceChannel || '', o.sourceCtvRequestId ? 'online_web' : 'personal');

    if (o.customerId) {
      orderCustomerKeys.add(`cid:${cleanOpsDocId(o.customerId, 64)}`);
      continue;
    }

    let resolvedCid = '';
    if (o.ctvUid && customerIdByCtvUid.has(String(o.ctvUid))) {
      resolvedCid = customerIdByCtvUid.get(String(o.ctvUid));
    }
    if (!resolvedCid && oDigits.length >= 8 && customerIdByVerifiedPhone.has(oDigits)) {
      resolvedCid = customerIdByVerifiedPhone.get(oDigits);
    }

    if (resolvedCid) {
      orderCustomerKeys.add(`cid:${resolvedCid}`);
      plannedOrderCustomerLinks.push({
        kind: 'attach_order_customer_id',
        orderCode: o.orderCode,
        customerId: resolvedCid,
        salesEmail: sEmail,
        salesName: sName,
        aliasName: oName,
        sourceChannel: oSrc.key
      });
    } else if (o.ctvUid && plannedCtvCreateByUid.has(String(o.ctvUid))) {
      orderCustomerKeys.add(`ctv_uid:${String(o.ctvUid)}`);
    } else if (oDigits.length >= 8 && plannedCtvCreateByPhone.has(oDigits)) {
      orderCustomerKeys.add(`ctv_phone:${oDigits}`);
      const ctvItem = plannedCtvCreateByPhone.get(oDigits);
      if (sEmail && sEmail !== ctvItem.assignedSalesEmail) {
        ctvItem.extraSalesLinks.push({ salesEmail: sEmail, salesName: sName, aliasName: oName || ctvItem.officialName, sourceChannel: oSrc.key });
      }
    } else if (oDigits.length >= 8) {
      const unverifiedMatches = customerIdsByAnyPhone.get(oDigits) || [];
      if (unverifiedMatches.length === 1) {
        const onlyCid = unverifiedMatches[0];
        const existingSameSales = sEmail && existingLinksById.has(buildCustomerSalesLinkDocId(dataEnv, onlyCid, sEmail));
        if (existingSameSales) {
          orderCustomerKeys.add(`cid:${onlyCid}`);
          plannedOrderCustomerLinks.push({
            kind: 'attach_order_customer_id',
            orderCode: o.orderCode,
            customerId: onlyCid,
            salesEmail: sEmail,
            salesName: sName,
            aliasName: oName,
            sourceChannel: oSrc.key
          });
        } else {
          // Unverified phone owned by another Sales -> mark ambiguous for Founder review (NEVER auto-merge!)
          orderCustomerKeys.add(`ambig_phone:${oDigits}`);
          const aKey = `phone:${oDigits}`;
          if (!ambiguousOrderMap.has(aKey)) {
            ambiguousOrderMap.set(aKey, {
              suggestionId: cleanOpsDocId(`backfill_ambig_${oDigits}`, 80),
              matchType: 'UNVERIFIED_PHONE_ORDER_MATCH',
              phone: oPhoneNorm,
              candidateCustomerIds: unverifiedMatches.slice(),
              orderCodes: [],
              reason: 'Đơn hàng khớp SĐT hồ sơ chưa xác minh của Sales khác — chờ Founder duyệt, không tự gộp.',
              autoMerged: false
            });
          }
          ambiguousOrderMap.get(aKey).orderCodes.push(o.orderCode);
        }
      } else if (unverifiedMatches.length >= 2) {
        orderCustomerKeys.add(`ambig_phone:${oDigits}`);
        const aKey = `phone:${oDigits}`;
        if (!ambiguousOrderMap.has(aKey)) {
          ambiguousOrderMap.set(aKey, {
            suggestionId: cleanOpsDocId(`backfill_ambig_${oDigits}`, 80),
            matchType: 'MULTI_CUSTOMER_PHONE_CONFLICT',
            phone: oPhoneNorm,
            candidateCustomerIds: unverifiedMatches.slice(),
            orderCodes: [],
            reason: 'Đơn hàng khớp nhiều hồ sơ trùng SĐT — chờ Founder duyệt, không tự gộp.',
            autoMerged: false
          });
        }
        ambiguousOrderMap.get(aKey).orderCodes.push(o.orderCode);
      } else {
        orderCustomerKeys.add(`order_phone:${oDigits}`);
        if (!newOrderCustomersByPhone.has(oDigits)) {
          newOrderCustomersByPhone.set(oDigits, {
            kind: 'create_customer_from_orders',
            phoneDigits: oDigits,
            phone: oPhoneNorm,
            customerType: oType,
            officialName: oName || oPhoneNorm,
            sourceChannel: oSrc.key,
            orderCodes: [],
            salesLinksByEmail: new Map(),
            createdAt: o.createdAt || nowIso
          });
        }
        const bucket = newOrderCustomersByPhone.get(oDigits);
        bucket.orderCodes.push(o.orderCode);
        if (oType === 'AGENCY') bucket.customerType = 'AGENCY';
        else if (oType === 'CTV' && bucket.customerType === 'RETAIL') bucket.customerType = 'CTV';
        if (sEmail && !bucket.salesLinksByEmail.has(sEmail)) {
          bucket.salesLinksByEmail.set(sEmail, {
            salesEmail: sEmail,
            salesName: sName,
            aliasName: oName || bucket.officialName,
            sourceChannel: oSrc.key
          });
        }
      }
    } else if (oName) {
      const normKey = foldVi(oName);
      orderCustomerKeys.add(`order_nophone:${normKey}:${sEmail}`);
      const aKey = `nophone:${normKey}`;
      if (!ambiguousOrderMap.has(aKey)) {
        ambiguousOrderMap.set(aKey, {
          suggestionId: cleanOpsDocId(`backfill_nophone_${normKey.replace(/[^a-z0-9]+/g, '_')}`, 80),
          matchType: 'ORDER_MISSING_PHONE',
          normalizedName: normKey,
          officialName: oName,
          orderCodes: [],
          reason: 'Đơn hàng thiếu SĐT & chưa gắn customerId — chờ Founder kiểm tra, không tự gộp.',
          autoMerged: false
        });
      }
      ambiguousOrderMap.get(aKey).orderCodes.push(o.orderCode);
    }
  }
  const plannedOrderCustomerCreates = Array.from(newOrderCustomersByPhone.values()).map((b) => ({
    ...b,
    salesLinks: Array.from(b.salesLinksByEmail.values())
  }));

  // 3) Plan ops_customer_sales_links recompute (detects any drift or legacy 'outside_web') + build detailed preview
  const ordersByLinkId = new Map();
  for (const o of envOrders) {
    const cid = cleanOpsDocId(o.customerId || '', 64);
    const sEmail = String(o.salesEmail || '').trim().toLowerCase();
    if (!cid || !sEmail) continue;
    const lid = buildCustomerSalesLinkDocId(dataEnv, cid, sEmail);
    if (!lid) continue;
    if (!ordersByLinkId.has(lid)) ordersByLinkId.set(lid, { customerId: cid, salesEmail: sEmail, salesName: o.salesName || '', orders: [] });
    ordersByLinkId.get(lid).orders.push(o);
  }
  for (const [lid, exLink] of existingLinksById.entries()) {
    if (exLink.active === false) continue;
    if (!ordersByLinkId.has(lid) && exLink.customerId && exLink.salesEmail) {
      ordersByLinkId.set(lid, { customerId: exLink.customerId, salesEmail: String(exLink.salesEmail).toLowerCase(), salesName: exLink.salesName || '', orders: [] });
    }
  }

  const plannedLinkSyncs = [];
  const reconcileMetricsPreview = [];
  for (const [lid, group] of ordersByLinkId.entries()) {
    const prevLink = existingLinksById.get(lid) || null;
    const custRec = customersById.get(group.customerId) || {};
    const baseLink = prevLink || {
      linkId: lid,
      dataEnv,
      customerId: group.customerId,
      salesEmail: group.salesEmail,
      salesName: sanitizeOpsText(group.salesName || '', 80),
      aliasName: sanitizeOpsText(custRec.officialName || '', 120),
      sourceChannel: 'personal',
      linkedAt: nowIso,
      active: true
    };
    const groupAgg = aggregateCrmOrdersMetrics(group.orders);
    const desired = recomputeCustomerLinkFromOrders(group.orders, baseLink);
    const prevRemainingDebtVnd = prevLink ? Math.max(0, Math.round(Number(prevLink.remainingDebtVnd) || 0)) : 0;
    const hasDrift = !prevLink
      || String(prevLink.sourceChannel || '').toLowerCase() === 'outside_web'
      || Math.max(0, Number(prevLink.validOrdersCount ?? prevLink.ordersCount) || 0) !== desired.ordersCount
      || Math.max(0, Math.round(Number(prevLink.totalRevenueVnd) || 0)) !== desired.totalRevenueVnd
      || Math.max(0, Math.round(Number(prevLink.actualReceivedVnd) || 0)) !== desired.actualReceivedVnd
      || Math.max(0, Math.round(Number(prevLink.customerRefundPaidVnd) || 0)) !== desired.customerRefundPaidVnd
      || prevRemainingDebtVnd !== desired.remainingDebtVnd
      || Math.max(0, Math.round(Number(prevLink.pendingRefundVnd) || 0)) !== desired.pendingRefundVnd
      || Math.round(Number(prevLink.completeNetProfitVnd ?? prevLink.totalProfitVnd) || 0) !== desired.completeNetProfitVnd
      || Math.max(0, Number(prevLink.pendingNetCount ?? prevLink.pendingNetOrdersCount) || 0) !== desired.pendingNetCount;
    if (hasDrift) {
      plannedLinkSyncs.push({
        kind: 'sync_customer_sales_link',
        linkId: lid,
        customerId: group.customerId,
        salesEmail: group.salesEmail,
        doc: {
          ...desired,
          linkId: lid,
          dataEnv,
          customerId: group.customerId,
          salesEmail: group.salesEmail,
          metricsVersion: 't31_in_tx_v1',
          active: true,
          updatedAt: nowIso
        }
      });
      reconcileMetricsPreview.push({
        linkId: lid,
        customerId: group.customerId,
        profileCode: String(custRec.profileCode || custRec.customerCode || '').trim().toUpperCase(),
        officialName: sanitizeOpsText(custRec.officialName || custRec.defaultGuestRepName || '', 120),
        salesEmail: group.salesEmail,
        beforeRemainingDebtVnd: prevRemainingDebtVnd,
        afterRemainingDebtVnd: desired.remainingDebtVnd,
        driftVnd: prevRemainingDebtVnd - desired.remainingDebtVnd,
        totalRevenueVnd: desired.totalRevenueVnd,
        actualReceivedVnd: desired.actualReceivedVnd,
        pendingRefundVnd: desired.pendingRefundVnd,
        validOrdersCount: groupAgg.validOrdersCount,
        draftExcludedCount: groupAgg.excludedDraftCount,
        cancelledExcludedCount: groupAgg.excludedCancelledNoPenaltyCount,
        pendingNetCount: groupAgg.pendingNetCount,
        completeNetProfitVnd: groupAgg.completeNetProfitVnd,
        displayProfitLabel: groupAgg.displayProfitLabel
      });
    }
  }

  // 4) Detailed K0001 (or targetProfileCode) audit report
  const targetCid = customerIdByProfileCode.get(targetProfileCode) || '';
  let targetAudit = null;
  if (targetCid) {
    const targetCust = customersById.get(targetCid);
    const targetOrders = envOrders.filter((o) => String(o.customerId || '') === targetCid);
    const targetLinks = linksByCustId.get(targetCid) || [];
    const cachedRemainingDebtVnd = targetLinks.reduce((s, l) => s + Math.max(0, Math.round(Number(l.remainingDebtVnd) || 0)), 0);
    const cachedRevenueVnd = targetLinks.reduce((s, l) => s + Math.max(0, Math.round(Number(l.totalRevenueVnd) || 0)), 0);
    const cachedProfitVnd = targetLinks.reduce((s, l) => s + Math.round(Number(l.completeNetProfitVnd ?? l.totalProfitVnd) || 0), 0);
    const liveAgg = aggregateCrmOrdersMetrics(targetOrders);
    targetAudit = {
      profileCode: targetProfileCode,
      customerId: targetCid,
      officialName: sanitizeOpsText(targetCust?.officialName || targetCust?.defaultGuestRepName || '', 120),
      cachedLinkTotals: {
        linksCount: targetLinks.length,
        totalRevenueVnd: cachedRevenueVnd,
        remainingDebtVnd: cachedRemainingDebtVnd,
        totalProfitVnd: cachedProfitVnd
      },
      liveComputedTotals: {
        ordersCount: liveAgg.ordersCount,
        excludedDraftCount: liveAgg.excludedDraftCount,
        excludedCancelledNoPenaltyCount: liveAgg.excludedCancelledNoPenaltyCount,
        totalRevenueVnd: liveAgg.totalRevenueVnd,
        actualReceivedVnd: liveAgg.actualReceivedVnd,
        customerRefundPaidVnd: liveAgg.customerRefundPaidVnd,
        remainingDebtVnd: liveAgg.remainingDebtVnd,
        pendingRefundVnd: liveAgg.pendingRefundVnd,
        completeNetProfitVnd: liveAgg.completeNetProfitVnd,
        pendingNetCount: liveAgg.pendingNetCount
      },
      driftVnd: cachedRemainingDebtVnd - liveAgg.remainingDebtVnd,
      ordersBreakdown: targetOrders.map((o) => {
        const c = computeCrmOrderContribution(o);
        return {
          orderCode: o.orderCode,
          status: o.status || '',
          statusVi: c.statusVi,
          counted: c.counted,
          excludedReason: c.excludedReason,
          totalRevenueVnd: c.totalRevenueVnd,
          actualReceivedVnd: c.actualReceivedVnd,
          customerRefundPaidVnd: c.customerRefundPaidVnd,
          remainingDebtVnd: c.remainingDebtVnd,
          pendingRefundVnd: c.pendingRefundVnd,
          hasCompleteNet: c.hasCompleteNet,
          orderProfitVnd: c.orderProfitVnd
        };
      })
    };
  }

  // 5) Duplicate phone groups & near-match/ambiguous suggestions (NEVER auto-merge!)
  const duplicatePhoneGroups = [];
  for (const [digits, cids] of customerIdsByAnyPhone.entries()) {
    if (cids.length >= 2) {
      duplicatePhoneGroups.push({
        phoneDigits: digits,
        phone: normalizeVnPhone(digits),
        customerIds: cids,
        profiles: cids.map((cid) => {
          const c = customersById.get(cid) || {};
          return {
            customerId: cid,
            profileCode: String(c.profileCode || c.customerCode || '').trim().toUpperCase(),
            officialName: sanitizeOpsText(c.officialName || c.defaultGuestRepName || '', 120),
            verified: isCustomerVerifiedForPhone(c, digits)
          };
        })
      });
    }
  }
  const nearMatchSuggestions = [
    ...buildNearMatchSuggestionsFromCustomers(activeCustomers, []),
    ...Array.from(ambiguousOrderMap.values())
  ];

  // Pre-write snapshot for safe JSON backup on dryRun (Zero-Wipe guarantee!)
  const backupSnapshot = dryRun
    ? [
        ...Array.from(customersById.values()).map((c) => ({
          collection: OPS_COLLECTIONS.CUSTOMERS,
          docId: c.customerId,
          data: c
        })),
        ...Array.from(existingLinksById.values()).map((l) => ({
          collection: OPS_COLLECTIONS.CUSTOMER_SALES_LINKS,
          docId: l.linkId,
          data: l
        }))
      ]
    : [];

  // 5b) Compute max existing C/D/K sequence & detect duplicate profileCode collisions for safe self-heal
  const maxExistingSeqByPrefix = { C: 0, D: 0, K: 0 };
  const recordCodeSeq = (rawCode) => {
    const m = /^([CDK])(\d+)$/i.exec(String(rawCode || '').trim().toUpperCase());
    if (!m) return;
    const pfx = m[1].toUpperCase();
    const num = Number(m[2]);
    if (Number.isFinite(num) && num > (maxExistingSeqByPrefix[pfx] || 0)) {
      maxExistingSeqByPrefix[pfx] = num;
    }
  };
  const customersByProfileCodeAll = new Map();
  for (const c of activeCustomers) {
    const pCode = String(c.profileCode || c.customerCode || '').trim().toUpperCase();
    recordCodeSeq(pCode);
    recordCodeSeq(c.ctvCode);
    if (isCanonicalCdkCode(pCode)) {
      if (!customersByProfileCodeAll.has(pCode)) customersByProfileCodeAll.set(pCode, []);
      customersByProfileCodeAll.get(pCode).push(c);
    }
  }
  for (const acc of activeCtvAccounts) {
    recordCodeSeq(acc.memberCode || acc.ctvCode || acc.profileCode);
  }
  const plannedDuplicateCodeRepairs = [];
  for (const [dupCode, list] of customersByProfileCodeAll.entries()) {
    if (list.length < 2) continue;
    const sorted = list.slice().sort((a, b) => {
      const aCanon = String(a.ctvCode || '').trim().toUpperCase() === dupCode && !String(a.createdBy || '').includes('backfill') ? 0 : 1;
      const bCanon = String(b.ctvCode || '').trim().toUpperCase() === dupCode && !String(b.createdBy || '').includes('backfill') ? 0 : 1;
      if (aCanon !== bCanon) return aCanon - bCanon;
      const ca = String(a.createdAt || '');
      const cb = String(b.createdAt || '');
      if (ca !== cb) return ca.localeCompare(cb);
      return String(a.customerId || '').localeCompare(String(b.customerId || ''));
    });
    for (let idx = 1; idx < sorted.length; idx += 1) {
      const target = sorted[idx];
      plannedDuplicateCodeRepairs.push({
        kind: 'repair_duplicate_profile_code',
        customerId: target.customerId,
        customerType: normalizeCustomerType(target.customerType || 'CTV'),
        oldCode: dupCode
      });
    }
  }

  // Build unified work queue (strictly capped at chunkSize <= 15 per invocation for Cloudflare safety)
  const allWorkItems = [
    ...plannedDuplicateCodeRepairs,
    ...plannedCtvUpdates,
    ...plannedCtvCreates,
    ...plannedOrderCustomerCreates,
    ...plannedOrderCustomerLinks,
    ...plannedOrderCashBackfills,
    ...plannedLinkSyncs
  ];
  const chunkToApply = allWorkItems.slice(0, chunkSize);
  let appliedCount = 0;

  if (!dryRun && chunkToApply.length > 0) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const work of chunkToApply) {
        if (work.kind === 'repair_duplicate_profile_code') {
          const cur = customersById.get(work.customerId);
          if (!cur) continue;
          const cType = normalizeCustomerType(cur.customerType || work.customerType || 'CTV');
          const pfx = cdkPrefixForCustomerType(cType);
          const freshCode = await allocateCanonicalCdkCodeInTx(tx, env, dataEnv, cType, maxExistingSeqByPrefix[pfx] || 0);
          const codePatch = {
            profileCode: freshCode,
            displayCode: freshCode,
            customerCode: freshCode,
            updatedBy: actor.email,
            updatedAt: nowIso
          };
          if (String(cur.ctvCode || '').trim().toUpperCase() === work.oldCode) {
            codePatch.ctvCode = freshCode;
          }
          if (String(cur.memberCode || '').trim().toUpperCase() === work.oldCode) {
            codePatch.memberCode = freshCode;
          }
          tx.set(OPS_COLLECTIONS.CUSTOMERS, work.customerId, codePatch, { updateMask: Object.keys(codePatch) });
          appliedCount += 1;
        } else if (work.kind === 'link_ctv_to_existing_master') {
          const cur = customersById.get(work.customerId);
          if (!cur) continue;
          const nextMaster = {
            ...cur,
            // M10 invariant: NEVER overwrite existing masterId / profileCode / customerCode (C/D/K)!
            customerType: normalizeCustomerType(cur.customerType) === 'AGENCY' ? 'AGENCY' : (work.customerType || 'CTV'),
            ctvUid: work.ctvUid,
            ctvCode: work.ctvCode || cur.ctvCode || '',
            memberCode: work.ctvCode || cur.memberCode || '',
            ctvName: work.ctvName || cur.ctvName || '',
            verified: true,
            activationStatus: work.activationStatus,
            updatedBy: actor.email,
            updatedAt: nowIso
          };
          tx.set(OPS_COLLECTIONS.CUSTOMERS, work.customerId, nextMaster);
          if (work.assignedSalesEmail) {
            const lid = buildCustomerSalesLinkDocId(dataEnv, work.customerId, work.assignedSalesEmail);
            if (lid && !existingLinksById.has(lid)) {
              tx.set(OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, lid, {
                linkId: lid,
                dataEnv,
                customerId: work.customerId,
                salesEmail: work.assignedSalesEmail,
                salesName: work.assignedSalesName || '',
                aliasName: cur.officialName || work.ctvName || '',
                sourceChannel: 'online_web',
                sourceChannelLabel: normalizeCrmCustomerSource('online_web'),
                ordersCount: 0,
                validOrdersCount: 0,
                totalRevenueVnd: 0,
                actualReceivedVnd: 0,
                customerRefundPaidVnd: 0,
                remainingDebtVnd: 0,
                pendingRefundVnd: 0,
                totalProfitVnd: 0,
                completeNetProfitVnd: 0,
                completeNetOrdersCount: 0,
                pendingNetCount: 0,
                pendingNetOrdersCount: 0,
                metricsVersion: 't31_in_tx_v1',
                linkedAt: nowIso,
                updatedAt: nowIso,
                active: true
              });
            }
          }
          appliedCount += 1;
        } else if (work.kind === 'create_customer_from_ctv') {
          const newCustId = generateCustomerId();
          const ctvType = work.customerType || 'CTV';
          const ctvPfx = cdkPrefixForCustomerType(ctvType);
          const assignedCode = isCanonicalCdkCode(work.ctvCode)
            ? work.ctvCode
            : await allocateCanonicalCdkCodeInTx(tx, env, dataEnv, ctvType, maxExistingSeqByPrefix[ctvPfx] || 0);
          const phonesArr = work.phoneDigits.length >= 8
            ? [{ digits: work.phoneDigits, raw: work.phone, verified: true, addedBySalesEmail: work.assignedSalesEmail || actor.email, addedBySalesEmails: [work.assignedSalesEmail || actor.email], addedAt: nowIso }]
            : [];
          const newDoc = {
            customerId: newCustId,
            masterId: newCustId,
            profileCode: assignedCode,
            displayCode: assignedCode,
            customerCode: assignedCode,
            ctvCode: work.ctvCode || assignedCode,
            memberCode: work.ctvCode || assignedCode,
            legacyCustomerCodes: collectLegacyCustomerCodes([], [work.ctvCode]),
            dataEnv,
            customerType: ctvType,
            officialName: work.officialName,
            defaultGuestRepName: work.officialName,
            phone: work.phone,
            phones: phonesArr,
            email: work.email,
            birthDate: '',
            ctvUid: work.ctvUid,
            ctvName: work.officialName,
            verified: true,
            activationStatus: work.activationStatus,
            sourceChannel: 'online_web',
            sourceLabel: normalizeCrmCustomerSource('online_web'),
            active: true,
            createdBy: work.assignedSalesEmail || actor.email,
            createdAt: work.createdAt || nowIso,
            updatedBy: actor.email,
            updatedAt: nowIso
          };
          tx.set(OPS_COLLECTIONS.CUSTOMERS, newCustId, newDoc);
          if (work.phoneDigits.length >= 8) {
            await upsertPhoneLookupIndexInTx(tx, env, dataEnv, newDoc, nowIso, [work.phoneDigits]);
          }
          const ctvLinksToWrite = [];
          if (work.assignedSalesEmail) {
            ctvLinksToWrite.push({
              salesEmail: work.assignedSalesEmail,
              salesName: work.assignedSalesName || '',
              aliasName: work.officialName,
              sourceChannel: 'online_web'
            });
          }
          for (const ex of (work.extraSalesLinks || [])) {
            if (ex.salesEmail && !ctvLinksToWrite.some((x) => x.salesEmail === ex.salesEmail)) {
              ctvLinksToWrite.push(ex);
            }
          }
          for (const sl of ctvLinksToWrite) {
            const lid = buildCustomerSalesLinkDocId(dataEnv, newCustId, sl.salesEmail);
            if (!lid) continue;
            const normS = normalizeCrmSourceFields(sl.sourceChannel || 'online_web', 'online_web');
            tx.set(OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, lid, {
              linkId: lid,
              dataEnv,
              customerId: newCustId,
              salesEmail: sl.salesEmail,
              salesName: sl.salesName || '',
              aliasName: sl.aliasName || work.officialName,
              sourceChannel: normS.key,
              sourceChannelLabel: normS.label,
              ordersCount: 0,
              validOrdersCount: 0,
              totalRevenueVnd: 0,
              actualReceivedVnd: 0,
              customerRefundPaidVnd: 0,
              remainingDebtVnd: 0,
              pendingRefundVnd: 0,
              totalProfitVnd: 0,
              completeNetProfitVnd: 0,
              completeNetOrdersCount: 0,
              pendingNetCount: 0,
              pendingNetOrdersCount: 0,
              metricsVersion: 't31_in_tx_v1',
              linkedAt: nowIso,
              updatedAt: nowIso,
              active: true
            });
          }
          appliedCount += 1;
        } else if (work.kind === 'create_customer_from_orders') {
          const newCustId = generateCustomerId();
          const cType = normalizeCustomerType(work.customerType || 'RETAIL');
          const ordPfx = cdkPrefixForCustomerType(cType);
          const assignedCode = await allocateCanonicalCdkCodeInTx(tx, env, dataEnv, cType, maxExistingSeqByPrefix[ordPfx] || 0);
          const normSrc = normalizeCrmSourceFields(work.sourceChannel || 'personal', 'personal');
          const allSalesEmails = (work.salesLinks || []).map((sl) => sl.salesEmail).filter(Boolean);
          const primarySales = allSalesEmails[0] || actor.email;
          const phonesArr = work.phoneDigits.length >= 8
            ? [{ digits: work.phoneDigits, raw: work.phone, verified: false, addedBySalesEmail: primarySales, addedBySalesEmails: allSalesEmails.length ? allSalesEmails : [primarySales], addedAt: nowIso }]
            : [];
          const newDoc = {
            customerId: newCustId,
            masterId: newCustId,
            profileCode: assignedCode,
            displayCode: assignedCode,
            customerCode: assignedCode,
            ctvCode: '',
            memberCode: '',
            legacyCustomerCodes: [],
            dataEnv,
            customerType: cType,
            officialName: work.officialName,
            defaultGuestRepName: work.officialName,
            phone: work.phone,
            phones: phonesArr,
            email: '',
            birthDate: '',
            ctvUid: '',
            ctvName: '',
            verified: false,
            activationStatus: cType === 'RETAIL' ? '' : 'UNREGISTERED',
            sourceChannel: normSrc.key,
            sourceLabel: normSrc.label,
            active: true,
            createdBy: primarySales,
            createdAt: work.createdAt || nowIso,
            updatedBy: actor.email,
            updatedAt: nowIso
          };
          tx.set(OPS_COLLECTIONS.CUSTOMERS, newCustId, newDoc);
          if (work.phoneDigits.length >= 8) {
            await upsertPhoneLookupIndexInTx(tx, env, dataEnv, newDoc, nowIso, [work.phoneDigits]);
          }
          for (const sl of (work.salesLinks || [])) {
            const lid = buildCustomerSalesLinkDocId(dataEnv, newCustId, sl.salesEmail);
            if (!lid) continue;
            const sNorm = normalizeCrmSourceFields(sl.sourceChannel || normSrc.key, normSrc.key);
            tx.set(OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, lid, {
              linkId: lid,
              dataEnv,
              customerId: newCustId,
              salesEmail: sl.salesEmail,
              salesName: sl.salesName || '',
              aliasName: sl.aliasName || work.officialName,
              sourceChannel: sNorm.key,
              sourceChannelLabel: sNorm.label,
              ordersCount: 0,
              validOrdersCount: 0,
              totalRevenueVnd: 0,
              actualReceivedVnd: 0,
              customerRefundPaidVnd: 0,
              remainingDebtVnd: 0,
              pendingRefundVnd: 0,
              totalProfitVnd: 0,
              completeNetProfitVnd: 0,
              completeNetOrdersCount: 0,
              pendingNetCount: 0,
              pendingNetOrdersCount: 0,
              metricsVersion: 't31_in_tx_v1',
              linkedAt: nowIso,
              updatedAt: nowIso,
              active: true
            });
          }
          for (const ordCode of (work.orderCodes || [])) {
            tx.set(
              OPS_COLLECTIONS.ORDERS,
              ordCode,
              { customerId: newCustId, updatedAt: nowIso },
              { updateMask: ['customerId', 'updatedAt'] }
            );
          }
          appliedCount += 1;
        } else if (work.kind === 'attach_order_customer_id') {
          tx.set(
            OPS_COLLECTIONS.ORDERS,
            work.orderCode,
            { customerId: work.customerId, updatedAt: nowIso },
            { updateMask: ['customerId', 'updatedAt'] }
          );
          if (work.salesEmail) {
            const lid = buildCustomerSalesLinkDocId(dataEnv, work.customerId, work.salesEmail);
            if (lid && !existingLinksById.has(lid)) {
              const normS = normalizeCrmSourceFields(work.sourceChannel || 'personal', 'personal');
              const rootCust = customersById.get(work.customerId) || {};
              tx.set(OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, lid, {
                linkId: lid,
                dataEnv,
                customerId: work.customerId,
                salesEmail: work.salesEmail,
                salesName: work.salesName || '',
                aliasName: work.aliasName || rootCust.officialName || '',
                sourceChannel: normS.key,
                sourceChannelLabel: normS.label,
                ordersCount: 0,
                validOrdersCount: 0,
                totalRevenueVnd: 0,
                actualReceivedVnd: 0,
                customerRefundPaidVnd: 0,
                remainingDebtVnd: 0,
                pendingRefundVnd: 0,
                totalProfitVnd: 0,
                completeNetProfitVnd: 0,
                completeNetOrdersCount: 0,
                pendingNetCount: 0,
                pendingNetOrdersCount: 0,
                metricsVersion: 't31_in_tx_v1',
                linkedAt: nowIso,
                updatedAt: nowIso,
                active: true
              });
            }
          }
          appliedCount += 1;
        } else if (work.kind === 'backfill_order_cash_events') {
          tx.set(
            OPS_COLLECTIONS.ORDERS,
            work.orderCode,
            { crmCashEvents: work.crmCashEvents, updatedAt: nowIso },
            { updateMask: ['crmCashEvents', 'updatedAt'] }
          );
          appliedCount += 1;
        } else if (work.kind === 'sync_customer_sales_link') {
          tx.set(OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, work.linkId, work.doc);
          appliedCount += 1;
        }
      }

      if (appliedCount > 0) {
        appendOpsAuditInTx(tx, {
          actor,
          action: 'backfill_crm_live',
          entityType: 'crm_backfill',
          entityId: `${dataEnv}_crm_backfill_${nowMs}`,
          dataEnv,
          detail: { chunkSize, appliedCount, totalPendingBefore: allWorkItems.length }
        });
      }
    }, { fetcher });
  }

  const remainingCount = dryRun ? allWorkItems.length : Math.max(0, allWorkItems.length - appliedCount);
  const idempotentNoOp = !dryRun && appliedCount === 0 && allWorkItems.length === 0;
  const toAddCount = plannedCtvCreates.length + plannedOrderCustomerCreates.length;
  const summary = {
    ctvAccountsCount: activeCtvAccounts.length,
    orderCustomersCount: orderCustomerKeys.size,
    existingCustomersCount: activeCustomers.length,
    toAddCount,
    toReconcileMetricsCount: plannedLinkSyncs.length,
    duplicateGroupsCount: duplicatePhoneGroups.length,
    ambiguousCount: nearMatchSuggestions.length,
    reconcileMetricsPreview,
    duplicateGroups: duplicatePhoneGroups,
    backupSnapshot
  };

  return crmJson({
    ok: true,
    dataEnv,
    dryRun,
    chunkSize,
    zeroWipeGuaranteed: true,
    idempotentNoOp,
    summary,
    backupSnapshot,
    stats: {
      ctvAccountsCount: activeCtvAccounts.length,
      orderCustomersCount: orderCustomerKeys.size,
      existingCustomersCount: activeCustomers.length,
      existingLinksCount: existingLinksById.size,
      totalEnvOrdersCount: envOrders.length,
      toAddCount,
      toReconcileMetricsCount: plannedLinkSyncs.length,
      duplicateGroupsCount: duplicatePhoneGroups.length,
      ambiguousCount: nearMatchSuggestions.length,
      ctvToLinkExistingMasterCount: plannedCtvUpdates.length,
      ctvToCreateCustomerCount: plannedCtvCreates.length,
      orderCustomersToCreateCount: plannedOrderCustomerCreates.length,
      ordersMissingCustomerIdCount: plannedOrderCustomerLinks.length,
      ordersNeedingCashEventsCount: plannedOrderCashBackfills.length,
      linksNeedingSyncCount: plannedLinkSyncs.length,
      totalPendingCount: allWorkItems.length,
      appliedCount: dryRun ? 0 : appliedCount,
      plannedChunkCount: chunkToApply.length,
      remainingCount,
      hasMore: remainingCount > 0
    },
    targetAudit,
    nearMatchSuggestions
  }, 200, corsHeaders);
}

/**
 * Founder-only Merge Claim handler for ST-01 (CRM_MULTI_UNVERIFIED_CLAIM_CONFLICT) & CRM_DUPLICATE_SUSPECT.
 */
async function handleFounderMergeClaim(env, saToken, actor, crmAccess, body, dataEnv, fetcher, corsHeaders) {
  if (!crmAccess.canManageMergeQueue || crmAccess.canManageMasterCrm === false) {
    return crmJson(
      { ok: false, error: 'CRM_FOUNDER_ONLY', requiredPermission: 'BW', message: 'Chỉ Founder (quyền BW) mới có quyền xử lý gộp hồ sơ trùng lặp.' },
      403,
      corsHeaders
    );
  }
  const roBlock = await assertCrmWritable(actor, crmAccess, corsHeaders);
  if (roBlock) return roBlock;

  const ticketId = cleanOpsDocId(body?.ticketId || '', 96);
  const targetCustomerId = cleanOpsDocId(body?.targetCustomerId || '', 64);
  const sourceCustomerIds = Array.from(
    new Set((Array.isArray(body?.sourceCustomerIds) ? body.sourceCustomerIds : []).map((id) => cleanOpsDocId(id, 64)).filter((id) => id && id !== targetCustomerId))
  );
  const decision = String(body?.decision || 'MERGE').trim().toUpperCase();
  const note = sanitizeOpsText(body?.note || '', 500);
  if (!ticketId || !targetCustomerId) {
    return crmJson({ ok: false, error: 'TICKET_AND_TARGET_REQUIRED' }, 400, corsHeaders);
  }

  // Pre-query sales links of sourceCustomerIds (single-field customerId IN) + unclaimed loyalty docs
  const [sourceLinksRes, ticketDocRes] = await Promise.all([
    sourceCustomerIds.length
      ? fsRunQuery(
          env,
          saToken,
          OPS_COLLECTIONS.CUSTOMER_SALES_LINKS,
          { fieldPath: 'customerId', op: 'IN', values: sourceCustomerIds, limit: 500, fallbackToBounded: true },
          fetcher
        ).catch(() => ({ docs: [] }))
      : Promise.resolve({ docs: [] }),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, ticketId, fetcher).catch(() => null)
  ]);

  const ticketData = ticketDocRes?.data || null;
  if (!ticketData) {
    return crmJson({ ok: false, error: 'REVIEW_TICKET_NOT_FOUND' }, 404, corsHeaders);
  }

  const unclaimedIds = Array.from(new Set([
    ...(Array.isArray(body?.unclaimedDocIds) ? body.unclaimedDocIds : []),
    ...(Array.isArray(ticketData.pendingUnclaimedDocIds) ? ticketData.pendingUnclaimedDocIds : [])
  ].map((x) => cleanOpsDocId(x, 128)).filter(Boolean)));

  const nowIso = new Date().toISOString();
  const result = await runFirestoreTransaction(env, saToken, async (tx) => {
    const readNames = [
      fsDocName(env, OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, ticketId),
      fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, targetCustomerId),
      ...sourceCustomerIds.map((cid) => fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, cid)),
      ...unclaimedIds.map((uidDoc) => fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, uidDoc))
    ];
    const snap = await tx.batchGet(readNames);
    const targetSnap = snap.get(fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, targetCustomerId));
    if (!targetSnap?.exists || !targetSnap.data) {
      throw Object.assign(new Error('TARGET_CUSTOMER_NOT_FOUND'), { status: 404, code: 'TARGET_CUSTOMER_NOT_FOUND' });
    }
    const targetCust = { ...targetSnap.data, customerId: targetSnap.data.customerId || targetCustomerId };
    const mergedLegacy = new Set(Array.isArray(targetCust.legacyCustomerCodes) ? targetCust.legacyCustomerCodes : []);
    const mergedPhones = normalizeCustomerPhonesList(targetCust);
    const mergedByDigits = new Map(mergedPhones.map((p) => [p.digits, p]));

    let repointedLinks = 0;
    let releasedUnclaimedCount = 0;

    if (decision === 'MERGE') {
      for (const sid of sourceCustomerIds) {
        const sSnap = snap.get(fsDocName(env, OPS_COLLECTIONS.CUSTOMERS, sid));
        if (!sSnap?.exists || !sSnap.data) continue;
        const sCust = sSnap.data;
        for (const lc of collectLegacyCustomerCodes(sCust.legacyCustomerCodes, [sCust.profileCode, sCust.customerCode])) {
          mergedLegacy.add(lc);
        }
        for (const p of normalizeCustomerPhonesList(sCust)) {
          if (!mergedByDigits.has(p.digits)) {
            mergedByDigits.set(p.digits, p);
            mergedPhones.push(p);
          } else {
            const existingPhone = mergedByDigits.get(p.digits);
            if (p.verified === true) existingPhone.verified = true;
            const unionEmails = collectNormalizedSalesEmails(
              existingPhone.addedBySalesEmail || p.addedBySalesEmail,
              [
                ...(Array.isArray(existingPhone.addedBySalesEmails) ? existingPhone.addedBySalesEmails : []),
                ...(Array.isArray(p.addedBySalesEmails) ? p.addedBySalesEmails : [])
              ]
            );
            if (!existingPhone.addedBySalesEmail && unionEmails.length) {
              existingPhone.addedBySalesEmail = unionEmails[0];
            }
            existingPhone.addedBySalesEmails = unionEmails;
          }
        }
        tx.set(OPS_COLLECTIONS.CUSTOMERS, sid, {
          ...sCust,
          active: false,
          mergedIntoCustomerId: targetCustomerId,
          mergedAt: nowIso,
          updatedBy: actor.email,
          updatedAt: nowIso
        });
      }

      tx.set(OPS_COLLECTIONS.CUSTOMERS, targetCustomerId, {
        ...targetCust,
        legacyCustomerCodes: Array.from(mergedLegacy),
        phones: mergedPhones,
        updatedBy: actor.email,
        updatedAt: nowIso
      });

      for (const lr of (sourceLinksRes?.docs || [])) {
        const ld = lr?.data || {};
        if (ld.active === false) continue;
        if ((ld.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
        const newLinkId = buildCustomerSalesLinkDocId(dataEnv, targetCustomerId, ld.salesEmail);
        if (newLinkId && newLinkId !== lr.id) {
          tx.set(OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, newLinkId, {
            ...ld,
            linkId: newLinkId,
            customerId: targetCustomerId,
            mergedFromLinkId: lr.id,
            updatedAt: nowIso,
            active: true
          });
          tx.set(OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, lr.id, {
            ...ld,
            active: false,
            mergedIntoLinkId: newLinkId,
            updatedAt: nowIso
          });
          repointedLinks += 1;
        }
      }

      // Release preserved PENDING_FOUNDER_MERGE_CLAIM loyalty points idempotently if target has ctvUid
      const ctvUid = cleanOpsDocId(targetCust.ctvUid || '', 128);
      if (ctvUid && unclaimedIds.length > 0) {
        const rwDocId = dataEnv === 'pilot' ? buildPilotIsolatedDocId(ctvUid, 'pilot') : ctvUid;
        const rwName = fsDocName(env, 'portal_ctv_rewards', rwDocId);
        const rwSnapMap = await tx.batchGet([rwName]);
        const rwData = rwSnapMap.get(rwName)?.data || { uid: ctvUid, ctvUid, dataEnv, usablePoints: 0, tierPoints: 0, pointDebt: 0 };
        let usable = Math.max(0, Number(rwData.usablePoints) || 0);
        let tierPts = Math.max(0, Number(rwData.tierPoints) || 0);

        for (const uId of unclaimedIds) {
          const uSnap = snap.get(fsDocName(env, OPS_COLLECTIONS.LOOKUP_INDEX, uId));
          if (!uSnap?.exists || !uSnap.data) continue;
          const uData = uSnap.data;
          if (!['PENDING_FOUNDER_MERGE_CLAIM', 'PENDING_CTV_ACTIVATION'].includes(String(uData.status || ''))) continue;
          const addUsable = Math.max(0, Math.round(Number(uData.usablePoints) || 0));
          const addTier = Math.max(0, Math.round(Number(uData.tierPoints ?? addUsable) || 0));
          usable += addUsable;
          tierPts += addTier;
          const ledId = cleanOpsDocId(buildPilotIsolatedDocId(`claim_${uId}`, dataEnv), 128);
          tx.set('portal_loyalty_ledger', ledId, {
            entryId: ledId,
            ctvUid,
            dataEnv,
            orderCode: uData.orderCode || '',
            type: 'UNCLAIMED_MERGE_RELEASE',
            pointsDelta: addUsable,
            tierPointsDelta: addTier,
            sourceUnclaimedDocId: uId,
            actorEmail: actor.email,
            createdAt: nowIso
          });
          tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, uId, {
            ...uData,
            status: 'CLAIMED',
            claimedByUid: ctvUid,
            claimedCustomerId: targetCustomerId,
            claimedAt: nowIso,
            updatedAt: nowIso
          });
          releasedUnclaimedCount += 1;
        }
        if (releasedUnclaimedCount > 0) {
          const tier = resolveTierForPointsV6813(tierPts, DEFAULT_TIERS, { recognizedMinTierKey: rwData.recognizedMinTierKey });
          tx.set('portal_ctv_rewards', rwDocId, {
            ...rwData,
            uid: ctvUid,
            ctvUid,
            dataEnv,
            usablePoints: usable,
            tierPoints: tierPts,
            tierKey: tier.key,
            tierLabel: tier.label,
            updatedAt: nowIso
          });
        }
      }
    }

    tx.set(OPS_COLLECTIONS.RECONCILE_REVIEW_QUEUE, ticketId, {
      ...ticketData,
      status: 'RESOLVED',
      decision,
      targetCustomerId,
      mergedSourceCustomerIds: decision === 'MERGE' ? sourceCustomerIds : [],
      repointedLinks,
      releasedUnclaimedCount,
      resolutionNote: note,
      resolvedBy: actor.email,
      resolvedAt: nowIso,
      updatedAt: nowIso
    });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'crm_founder_merge_claim',
      entityType: 'reconcile_review',
      entityId: ticketId,
      dataEnv,
      detail: { decision, targetCustomerId, sourceCustomerIds, repointedLinks, releasedUnclaimedCount, note }
    });

    return { ticketId, decision, targetCustomerId, mergedCount: decision === 'MERGE' ? sourceCustomerIds.length : 0, repointedLinks, releasedUnclaimedCount };
  }, { fetcher });

  return crmJson({ ok: true, ...result }, 200, corsHeaders);
}

function parseCodeSeq(raw, prefix) {
  const re = new RegExp(`^${prefix}(\\d{4,})$`, 'i');
  const m = re.exec(String(raw || '').trim());
  return m ? Number(m[1]) : 0;
}

async function handleBackfillDisplayCodes(env, saToken, actor, body, dataEnv, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return crmJson(await roBlock.json(), roBlock.status, corsHeaders);
  if (!actor.isSuperAdmin && !actor.isFounderViewer) {
    return crmJson(
      { ok: false, error: 'BACKFILL_FORBIDDEN', message: 'Chỉ Founder / SuperAdmin mới được chạy chuẩn hóa mã KH/CTV.' },
      403,
      corsHeaders
    );
  }

  const targetEnv = dataEnv;
  const chunkSize = Math.min(BACKFILL_CHUNK_SIZE, Math.max(1, Math.floor(Number(body?.chunkSize) || BACKFILL_CHUNK_SIZE)));
  const dryRun = body?.dryRun === true;
  const includeCustomers = body?.includeCustomers !== false;
  const includeCtvs = body?.includeCtvs !== false;

  const [customerDocs, ctvDocs] = await Promise.all([
    includeCustomers
      ? fsDrainCollection(env, saToken, OPS_COLLECTIONS.CUSTOMERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => [])
      : Promise.resolve([]),
    includeCtvs
      ? fsDrainCollection(env, saToken, 'portal_ctv_accounts', { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => [])
      : Promise.resolve([])
  ]);

  let maxKhSeq = 0;
  let skippedCustomers = 0;
  const missingCustomers = [];
  for (const row of customerDocs) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const rawCode = String(d.profileCode || d.customerCode || '').trim().toUpperCase();
    const seq = parseCodeSeq(d.customerCode, 'KH');
    const hasShortCode = /^[CDK]\d{4,}$/.test(rawCode);
    if (seq > 0 || hasShortCode) {
      if (seq > maxKhSeq) maxKhSeq = seq;
      skippedCustomers += 1;
    } else {
      missingCustomers.push({ id: row.id, createdAt: d.createdAt || '', customerId: d.customerId || row.id });
    }
  }
  missingCustomers.sort((a, b) => String(a.createdAt || a.id).localeCompare(String(b.createdAt || b.id)));

  let maxCtvSeq = 0;
  let skippedCtvs = 0;
  const missingCtvs = [];
  for (const row of ctvDocs) {
    const d = row?.data || {};
    const seq = parseCodeSeq(d.ctvCode, 'CTV');
    if (seq > 0) {
      if (seq > maxCtvSeq) maxCtvSeq = seq;
      skippedCtvs += 1;
    } else {
      missingCtvs.push({ id: row.id, createdAt: d.createdAt || '', uid: d.uid || row.id });
    }
  }
  missingCtvs.sort((a, b) => String(a.createdAt || a.id).localeCompare(String(b.createdAt || b.id)));

  const custChunk = missingCustomers.slice(0, chunkSize);
  const ctvChunk = missingCtvs.slice(0, chunkSize);
  const sampleCustomers = [];
  const sampleCtvs = [];
  const nowIso = new Date().toISOString();

  if (!dryRun && custChunk.length > 0) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      const counterId = `${targetEnv}_KH`;
      const counterName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
      const cMap = await tx.batchGet([counterName]);
      const cur = cMap.get(counterName)?.exists ? cMap.get(counterName).data : {};
      let seq = Math.max(Number(cur.currentSeq) || 0, maxKhSeq);
      for (const item of custChunk) {
        seq += 1;
        const code = formatCustomerDisplayCode(seq);
        tx.set(
          OPS_COLLECTIONS.CUSTOMERS,
          item.id,
          { customerCode: code, updatedAt: nowIso },
          { updateMask: ['customerCode', 'updatedAt'] }
        );
        if (sampleCustomers.length < 10) {
          sampleCustomers.push({ customerId: item.customerId, customerCode: code });
        }
      }
      tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
        counterId,
        dataEnv: targetEnv,
        prefix: 'KH',
        startNumber: Math.max(1, Number(cur.startNumber) || 1),
        currentSeq: seq,
        isLockedByAccountant: Boolean(cur.isLockedByAccountant),
        updatedAt: nowIso
      });
      appendOpsAuditInTx(tx, {
        actor,
        action: 'backfill_customer_codes',
        entityType: 'customer',
        entityId: counterId,
        dataEnv: targetEnv,
        detail: { updatedCount: custChunk.length, lastSeq: seq }
      });
    }, { fetcher });
  } else if (dryRun) {
    let seq = maxKhSeq;
    for (const item of custChunk.slice(0, 10)) {
      seq += 1;
      sampleCustomers.push({ customerId: item.customerId, customerCode: formatCustomerDisplayCode(seq) });
    }
  }

  if (!dryRun && ctvChunk.length > 0) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      const counterId = 'global_CTV';
      const counterName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
      const cMap = await tx.batchGet([counterName]);
      const cur = cMap.get(counterName)?.exists ? cMap.get(counterName).data : {};
      let seq = Math.max(Number(cur.currentSeq) || 0, maxCtvSeq);
      for (const item of ctvChunk) {
        seq += 1;
        const code = formatCtvDisplayCode(seq);
        tx.set(
          'portal_ctv_accounts',
          item.id,
          { ctvCode: code, updatedAt: nowIso },
          { updateMask: ['ctvCode', 'updatedAt'] }
        );
        if (sampleCtvs.length < 10) {
          sampleCtvs.push({ uid: item.uid, ctvCode: code });
        }
      }
      tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
        counterId,
        dataEnv: 'global',
        prefix: 'CTV',
        startNumber: Math.max(1, Number(cur.startNumber) || 1),
        currentSeq: seq,
        isLockedByAccountant: Boolean(cur.isLockedByAccountant),
        updatedAt: nowIso
      });
      appendOpsAuditInTx(tx, {
        actor,
        action: 'backfill_ctv_codes',
        entityType: 'ctv_account',
        entityId: counterId,
        dataEnv: targetEnv,
        detail: { updatedCount: ctvChunk.length, lastSeq: seq }
      });
    }, { fetcher });
  } else if (dryRun) {
    let seq = maxCtvSeq;
    for (const item of ctvChunk.slice(0, 10)) {
      seq += 1;
      sampleCtvs.push({ uid: item.uid, ctvCode: formatCtvDisplayCode(seq) });
    }
  }

  const remainingCustomers = Math.max(0, missingCustomers.length - custChunk.length);
  const remainingCtvs = Math.max(0, missingCtvs.length - ctvChunk.length);

  return crmJson({
    ok: true,
    dataEnv: targetEnv,
    dryRun,
    chunkSize,
    updatedCustomers: custChunk.length,
    updatedCtvs: ctvChunk.length,
    skippedCustomers,
    skippedCtvs,
    remainingCustomers,
    remainingCtvs,
    hasMore: remainingCustomers > 0 || remainingCtvs > 0,
    sampleCustomers,
    sampleCtvs
  }, 200, corsHeaders);
}

function parseCdkSeq(raw) {
  const m = /^([CDK])(\d{4,})$/i.exec(String(raw || '').trim().toUpperCase());
  if (!m) return null;
  return { prefix: m[1], seq: Number(m[2]) };
}

async function handleMigrateCdkCodes(env, saToken, actor, body, dataEnv, fetcher, corsHeaders) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return crmJson(await roBlock.json(), roBlock.status, corsHeaders);
  if (!actor.isSuperAdmin && !actor.isFounderViewer) {
    return crmJson(
      { ok: false, error: 'MIGRATE_FORBIDDEN', message: 'Chỉ Founder / SuperAdmin mới được chạy chuẩn hóa mã C/D/K.' },
      403,
      corsHeaders
    );
  }

  const targetEnv = dataEnv;
  const dryRun = body?.dryRun === true
    ? true
    : (body?.apply === true ? false : (body?.dryRun === false ? false : true));
  const chunkSize = Math.min(BACKFILL_CHUNK_SIZE, Math.max(1, Math.floor(Number(body?.chunkSize) || BACKFILL_CHUNK_SIZE)));
  const includeCustomers = body?.includeCustomers !== false;
  const includeCtvs = body?.includeCtvs !== false;

  const [customerDocs, ctvDocs, existingLookupDocs] = await Promise.all([
    includeCustomers
      ? fsDrainCollection(env, saToken, OPS_COLLECTIONS.CUSTOMERS, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => [])
      : Promise.resolve([]),
    includeCtvs
      ? fsDrainCollection(env, saToken, 'portal_ctv_accounts', { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => [])
      : Promise.resolve([]),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.LOOKUP_INDEX, { pageSize: 250, maxDocs: 2000, maxPages: 12 }, fetcher).catch(() => [])
  ]);

  const existingPhoneIndexMap = new Map();
  for (const row of existingLookupDocs) {
    if (String(row?.id || '').startsWith('phone__')) {
      existingPhoneIndexMap.set(row.id, row.data || {});
    }
  }

  const maxSeq = { C: 0, D: 0, K: 0 };
  const recordMaxCode = (raw) => {
    const parsed = parseCdkSeq(raw);
    if (parsed && parsed.seq > maxSeq[parsed.prefix]) {
      maxSeq[parsed.prefix] = parsed.seq;
    }
  };

  const activeCustomers = [];
  for (const row of customerDocs) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : (d.dataEnv === 'pilot' ? 'pilot' : targetEnv);
    if (recEnv !== targetEnv) continue;
    recordMaxCode(d.profileCode);
    recordMaxCode(d.customerCode);
    if (d.active === false) continue;
    activeCustomers.push({ id: row.id, data: d });
  }

  const activeCtvs = [];
  for (const row of ctvDocs) {
    const d = row?.data || {};
    if (d.dataEnv && d.dataEnv !== targetEnv) continue;
    recordMaxCode(d.profileCode);
    recordMaxCode(d.ctvCode);
    recordMaxCode(d.customerCode);
    if (d.active === false) continue;
    if (String(d.approvalStatus || '').trim().toUpperCase() === 'REJECTED') continue;
    activeCtvs.push({ id: row.id, data: d });
  }

  let skippedAlreadyCanonical = 0;
  const missingCustomers = [];
  const resolvedCustomerState = new Map();
  for (const row of activeCustomers) {
    const d = row.data;
    const customerType = normalizeCustomerType(d.customerType);
    const prefix = cdkPrefixForCustomerType(customerType);
    const candProfile = String(d.profileCode || '').trim().toUpperCase();
    const candCust = String(d.customerCode || '').trim().toUpperCase();
    const existingCanonical = isCanonicalCdkCode(candProfile)
      ? candProfile
      : (isCanonicalCdkCode(candCust) ? candCust : '');
    if (existingCanonical) {
      skippedAlreadyCanonical += 1;
      resolvedCustomerState.set(row.id, {
        id: row.id,
        customerId: d.customerId || row.id,
        ctvUid: String(d.ctvUid || '').trim(),
        customerType,
        prefix,
        canonicalCode: existingCanonical,
        legacyCustomerCodes: collectLegacyCustomerCodes(d.legacyCustomerCodes, [candProfile, candCust]),
        phone: normalizeVnPhone(d.phone || ''),
        email: String(d.email || '').trim().toLowerCase(),
        displayName: String(d.officialName || d.defaultGuestRepName || d.ctvName || d.name || '').trim(),
        quarantineStatus: String(d.quarantineStatus || ''),
        quarantineReason: String(d.quarantineReason || ''),
        needsCodeMigration: false,
        data: d
      });
    } else {
      const legacyList = collectLegacyCustomerCodes(d.legacyCustomerCodes, [candProfile, candCust, d.legacyCode]);
      const item = {
        id: row.id,
        customerId: d.customerId || row.id,
        ctvUid: String(d.ctvUid || '').trim(),
        customerType,
        prefix,
        canonicalCode: '',
        legacyCustomerCodes: legacyList,
        phone: normalizeVnPhone(d.phone || ''),
        email: String(d.email || '').trim().toLowerCase(),
        displayName: String(d.officialName || d.defaultGuestRepName || d.ctvName || d.name || '').trim(),
        quarantineStatus: String(d.quarantineStatus || ''),
        quarantineReason: String(d.quarantineReason || ''),
        createdAt: String(d.createdAt || ''),
        needsCodeMigration: true,
        data: d
      };
      missingCustomers.push(item);
      resolvedCustomerState.set(row.id, item);
    }
  }
  missingCustomers.sort((a, b) => String(a.createdAt || a.id).localeCompare(String(b.createdAt || b.id)));

  const missingCtvs = [];
  const resolvedCtvState = new Map();
  for (const row of activeCtvs) {
    const d = row.data;
    const candProfile = String(d.profileCode || '').trim().toUpperCase();
    const candCtv = String(d.ctvCode || '').trim().toUpperCase();
    const existingCanonical = isCanonicalCdkCode(candProfile)
      ? candProfile
      : (isCanonicalCdkCode(candCtv) ? candCtv : '');
    if (existingCanonical) {
      skippedAlreadyCanonical += 1;
      resolvedCtvState.set(row.id, {
        id: row.id,
        uid: String(d.uid || row.id).trim(),
        customerType: 'CTV',
        prefix: 'C',
        canonicalCode: existingCanonical,
        legacyCustomerCodes: collectLegacyCustomerCodes(d.legacyCustomerCodes, [candProfile, candCtv]),
        phone: normalizeVnPhone(d.phone || ''),
        email: String(d.email || '').trim().toLowerCase(),
        displayName: String(d.fullName || d.name || '').trim(),
        quarantineStatus: String(d.quarantineStatus || ''),
        quarantineReason: String(d.quarantineReason || ''),
        needsCodeMigration: false,
        data: d
      });
    } else {
      const legacyList = collectLegacyCustomerCodes(d.legacyCustomerCodes, [candProfile, candCtv, d.legacyCode]);
      const item = {
        id: row.id,
        uid: String(d.uid || row.id).trim(),
        customerType: 'CTV',
        prefix: 'C',
        canonicalCode: '',
        legacyCustomerCodes: legacyList,
        phone: normalizeVnPhone(d.phone || ''),
        email: String(d.email || '').trim().toLowerCase(),
        displayName: String(d.fullName || d.name || '').trim(),
        quarantineStatus: String(d.quarantineStatus || ''),
        quarantineReason: String(d.quarantineReason || ''),
        createdAt: String(d.createdAt || ''),
        needsCodeMigration: true,
        data: d
      };
      missingCtvs.push(item);
      resolvedCtvState.set(row.id, item);
    }
  }
  missingCtvs.sort((a, b) => String(a.createdAt || a.id).localeCompare(String(b.createdAt || b.id)));

  const custChunk = missingCustomers.slice(0, chunkSize);
  const ctvChunk = missingCtvs.slice(0, chunkSize);

  const simSeq = { C: maxSeq.C, D: maxSeq.D, K: maxSeq.K };
  const plannedCustomerMigrations = [];
  for (const item of custChunk) {
    simSeq[item.prefix] += 1;
    const code = formatCanonicalCdkCode(item.customerType, simSeq[item.prefix]);
    item.plannedCode = code;
    if (dryRun) item.canonicalCode = code;
    plannedCustomerMigrations.push({
      customerId: item.customerId,
      customerType: item.customerType,
      profileCode: code,
      legacyCustomerCodes: item.legacyCustomerCodes
    });
  }
  const plannedCtvMigrations = [];
  for (const item of ctvChunk) {
    simSeq.C += 1;
    const code = formatCanonicalCdkCode('CTV', simSeq.C);
    item.plannedCode = code;
    if (dryRun) item.canonicalCode = code;
    plannedCtvMigrations.push({
      uid: item.uid,
      ctvCode: code,
      legacyCustomerCodes: item.legacyCustomerCodes
    });
  }

  const buildPhoneGroups = () => {
    const groups = new Map();
    const addEntry = (normalizedPhone, entry) => {
      if (extractPhoneDigits(normalizedPhone).length < 8) return;
      if (!groups.has(normalizedPhone)) {
        groups.set(normalizedPhone, { normalizedPhone, entries: [], entityKeys: new Set() });
      }
      const grp = groups.get(normalizedPhone);
      grp.entries.push(entry);
      grp.entityKeys.add(entry.entityKey);
    };
    for (const item of resolvedCustomerState.values()) {
      addEntry(item.phone, {
        collection: OPS_COLLECTIONS.CUSTOMERS,
        docId: item.id,
        entityKey: item.ctvUid ? `ctv:${item.ctvUid}` : `cust:${item.customerId}`,
        customerId: item.customerId,
        ctvUid: item.ctvUid,
        profileCode: item.canonicalCode || item.plannedCode || '',
        customerType: item.customerType,
        displayName: item.displayName,
        email: item.email,
        legacyCustomerCodes: item.legacyCustomerCodes,
        item
      });
    }
    for (const item of resolvedCtvState.values()) {
      addEntry(item.phone, {
        collection: 'portal_ctv_accounts',
        docId: item.id,
        entityKey: `ctv:${item.uid}`,
        customerId: '',
        ctvUid: item.uid,
        profileCode: item.canonicalCode || item.plannedCode || '',
        customerType: 'CTV',
        displayName: item.displayName,
        email: item.email,
        legacyCustomerCodes: item.legacyCustomerCodes,
        item
      });
    }
    return groups;
  };

  const nowIso = new Date().toISOString();
  let migratedCustomers = 0;
  let migratedCtvs = 0;
  let newlyQuarantinedCount = 0;
  let phoneIndexesWritten = 0;
  const appliedCustomerMigrations = [];
  const appliedCtvMigrations = [];

  if (!dryRun) {
    const hasAnyCodeToAllocate = custChunk.length > 0 || ctvChunk.length > 0;
    const preGroups = buildPhoneGroups();
    const needsAnyQuarantine = [];
    for (const grp of preGroups.values()) {
      if (grp.entityKeys.size >= 2) {
        for (const e of grp.entries) {
          if (e.item.quarantineStatus !== 'DUPLICATE_PHONE_REVIEW' || e.item.quarantineReason !== 'DUPLICATE_PHONE') {
            needsAnyQuarantine.push(e);
          }
        }
      }
    }

    const computePhoneIndexPayload = (grp) => {
      const isDup = grp.entityKeys.size >= 2;
      const primary = grp.entries[0] || {};
      const profilesSummary = grp.entries.map((e) => ({
        collection: e.collection,
        docId: e.docId,
        customerId: e.customerId,
        ctvUid: e.ctvUid,
        profileCode: e.item.canonicalCode || e.profileCode || '',
        customerType: e.customerType,
        displayName: e.displayName,
        email: e.email,
        legacyCustomerCodes: e.legacyCustomerCodes
      }));
      return {
        indexId: `phone__${grp.normalizedPhone}`,
        kind: 'phone',
        normalizedPhone: grp.normalizedPhone,
        phone: grp.normalizedPhone,
        dataEnv: targetEnv,
        customerId: primary.customerId || '',
        ctvUid: primary.ctvUid || '',
        profileCode: primary.item?.canonicalCode || primary.profileCode || '',
        customerCode: primary.item?.canonicalCode || primary.profileCode || '',
        ctvCode: grp.entries.find((e) => e.ctvUid)?.item?.canonicalCode || '',
        customerType: primary.customerType || 'RETAIL',
        active: true,
        quarantineStatus: isDup ? 'DUPLICATE_PHONE_REVIEW' : '',
        quarantineReason: isDup ? 'DUPLICATE_PHONE' : '',
        duplicateCount: grp.entityKeys.size,
        profiles: profilesSummary
      };
    };

    const isSamePhoneIndex = (existing, next) => {
      if (!existing || typeof existing !== 'object') return false;
      if (existing.indexId !== next.indexId) return false;
      if (existing.normalizedPhone !== next.normalizedPhone) return false;
      if (String(existing.profileCode || '') !== String(next.profileCode || '')) return false;
      if (String(existing.ctvUid || '') !== String(next.ctvUid || '')) return false;
      if (String(existing.customerId || '') !== String(next.customerId || '')) return false;
      if (String(existing.quarantineStatus || '') !== String(next.quarantineStatus || '')) return false;
      if (String(existing.quarantineReason || '') !== String(next.quarantineReason || '')) return false;
      if (Number(existing.duplicateCount || 0) !== Number(next.duplicateCount || 0)) return false;
      const prevList = Array.isArray(existing.profiles) ? existing.profiles : [];
      if (prevList.length !== next.profiles.length) return false;
      for (let i = 0; i < next.profiles.length; i++) {
        if (prevList[i]?.docId !== next.profiles[i]?.docId) return false;
        if (prevList[i]?.profileCode !== next.profiles[i]?.profileCode) return false;
      }
      return true;
    };

    const dirtyPhoneIndexesPreCheck = [];
    for (const grp of preGroups.values()) {
      const payload = computePhoneIndexPayload(grp);
      if (!isSamePhoneIndex(existingPhoneIndexMap.get(payload.indexId), payload)) {
        dirtyPhoneIndexesPreCheck.push(grp.normalizedPhone);
      }
    }

    const dupDocKeySet = new Set();
    for (const grp of preGroups.values()) {
      if (grp.entityKeys.size >= 2) {
        for (const e of grp.entries) {
          dupDocKeySet.add(`${e.collection}/${e.docId}`);
        }
      }
    }

    if (hasAnyCodeToAllocate || needsAnyQuarantine.length > 0 || dirtyPhoneIndexesPreCheck.length > 0) {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        if (hasAnyCodeToAllocate) {
          const neededPrefixes = new Set();
          for (const item of custChunk) neededPrefixes.add(item.prefix);
          if (ctvChunk.length > 0) neededPrefixes.add('C');

          const counterIds = {};
          const counterDocNames = [];
          for (const pfx of neededPrefixes) {
            const cid = `${targetEnv}_PROFILE_${pfx}`;
            counterIds[pfx] = cid;
            counterDocNames.push(fsDocName(env, OPS_COLLECTIONS.COUNTERS, cid));
          }
          const cMap = await tx.batchGet(counterDocNames);
          const seqState = {};
          const counterCur = {};
          for (const pfx of neededPrefixes) {
            const name = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterIds[pfx]);
            const cur = cMap.get(name)?.exists ? cMap.get(name).data : {};
            counterCur[pfx] = cur;
            seqState[pfx] = Math.max(Number(cur.currentSeq) || 0, maxSeq[pfx]);
          }

          for (const item of custChunk) {
            seqState[item.prefix] += 1;
            const code = formatCanonicalCdkCode(item.customerType, seqState[item.prefix]);
            item.canonicalCode = code;
            const isDupItem = dupDocKeySet.has(`${OPS_COLLECTIONS.CUSTOMERS}/${item.id}`);
            const needsQ = isDupItem && (item.quarantineStatus !== 'DUPLICATE_PHONE_REVIEW' || item.quarantineReason !== 'DUPLICATE_PHONE');
            const patchObj = {
              profileCode: code,
              customerCode: code,
              legacyCustomerCodes: item.legacyCustomerCodes,
              ...(needsQ ? { quarantineStatus: 'DUPLICATE_PHONE_REVIEW', quarantineReason: 'DUPLICATE_PHONE' } : {}),
              updatedBy: actor.email,
              updatedAt: nowIso
            };
            tx.set(OPS_COLLECTIONS.CUSTOMERS, item.id, patchObj, { updateMask: Object.keys(patchObj) });
            if (needsQ) {
              item.quarantineStatus = 'DUPLICATE_PHONE_REVIEW';
              item.quarantineReason = 'DUPLICATE_PHONE';
              newlyQuarantinedCount += 1;
            }
            migratedCustomers += 1;
            appliedCustomerMigrations.push({
              customerId: item.customerId,
              customerType: item.customerType,
              profileCode: code,
              legacyCustomerCodes: item.legacyCustomerCodes
            });
          }

          for (const item of ctvChunk) {
            seqState.C += 1;
            const code = formatCanonicalCdkCode('CTV', seqState.C);
            item.canonicalCode = code;
            const isDupItem = dupDocKeySet.has(`portal_ctv_accounts/${item.id}`);
            const needsQ = isDupItem && (item.quarantineStatus !== 'DUPLICATE_PHONE_REVIEW' || item.quarantineReason !== 'DUPLICATE_PHONE');
            const patchObj = {
              ctvCode: code,
              profileCode: code,
              customerCode: code,
              legacyCustomerCodes: item.legacyCustomerCodes,
              ...(needsQ ? { quarantineStatus: 'DUPLICATE_PHONE_REVIEW', quarantineReason: 'DUPLICATE_PHONE' } : {}),
              updatedAt: nowIso
            };
            tx.set('portal_ctv_accounts', item.id, patchObj, { updateMask: Object.keys(patchObj) });
            if (needsQ) {
              item.quarantineStatus = 'DUPLICATE_PHONE_REVIEW';
              item.quarantineReason = 'DUPLICATE_PHONE';
              newlyQuarantinedCount += 1;
            }
            migratedCtvs += 1;
            appliedCtvMigrations.push({
              uid: item.uid,
              ctvCode: code,
              legacyCustomerCodes: item.legacyCustomerCodes
            });
          }

          for (const pfx of neededPrefixes) {
            const cur = counterCur[pfx] || {};
            tx.set(OPS_COLLECTIONS.COUNTERS, counterIds[pfx], {
              counterId: counterIds[pfx],
              dataEnv: targetEnv,
              prefix: `PROFILE_${pfx}`,
              startNumber: Math.max(1, Number(cur.startNumber) || 1),
              currentSeq: seqState[pfx],
              isLockedByAccountant: Boolean(cur.isLockedByAccountant),
              updatedAt: nowIso
            });
          }
        }

        const postGroups = buildPhoneGroups();
        for (const grp of postGroups.values()) {
          const isDup = grp.entityKeys.size >= 2;
          if (isDup) {
            for (const e of grp.entries) {
              if (e.item.quarantineStatus !== 'DUPLICATE_PHONE_REVIEW' || e.item.quarantineReason !== 'DUPLICATE_PHONE') {
                const qPatch = {
                  quarantineStatus: 'DUPLICATE_PHONE_REVIEW',
                  quarantineReason: 'DUPLICATE_PHONE',
                  updatedAt: nowIso
                };
                tx.set(e.collection, e.docId, qPatch, { updateMask: Object.keys(qPatch) });
                e.item.quarantineStatus = 'DUPLICATE_PHONE_REVIEW';
                e.item.quarantineReason = 'DUPLICATE_PHONE';
                newlyQuarantinedCount += 1;
              }
            }
          }

          const nextIdx = computePhoneIndexPayload(grp);
          const prevIdx = existingPhoneIndexMap.get(nextIdx.indexId);
          if (!isSamePhoneIndex(prevIdx, nextIdx)) {
            tx.set(OPS_COLLECTIONS.LOOKUP_INDEX, nextIdx.indexId, {
              ...nextIdx,
              createdAt: String(prevIdx?.createdAt || nowIso),
              updatedAt: nowIso
            });
            phoneIndexesWritten += 1;
          }
        }

        if (migratedCustomers > 0 || migratedCtvs > 0 || newlyQuarantinedCount > 0 || phoneIndexesWritten > 0) {
          appendOpsAuditInTx(tx, {
            actor,
            action: 'migrate_cdk_codes',
            entityType: 'customer',
            entityId: `${targetEnv}_cdk_migration`,
            dataEnv: targetEnv,
            detail: {
              migratedCustomers,
              migratedCtvs,
              newlyQuarantinedCount,
              phoneIndexesWritten
            }
          });
        }
      }, { fetcher });
    }
  }

  const finalGroups = buildPhoneGroups();
  const duplicatePhones = [];
  const quarantinedProfiles = [];
  for (const grp of finalGroups.values()) {
    if (grp.entityKeys.size >= 2) {
      duplicatePhones.push(grp.normalizedPhone);
      for (const e of grp.entries) {
        quarantinedProfiles.push({
          collection: e.collection,
          docId: e.docId,
          customerId: e.customerId,
          ctvUid: e.ctvUid,
          profileCode: e.item.canonicalCode || e.profileCode || '',
          legacyCustomerCodes: e.legacyCustomerCodes,
          normalizedPhone: grp.normalizedPhone,
          quarantineStatus: 'DUPLICATE_PHONE_REVIEW',
          quarantineReason: 'DUPLICATE_PHONE'
        });
      }
    }
  }

  const remainingCustomers = Math.max(0, missingCustomers.length - custChunk.length);
  const remainingCtvs = Math.max(0, missingCtvs.length - ctvChunk.length);
  const idempotentNoOp = Boolean(
    !dryRun
    && migratedCustomers === 0
    && migratedCtvs === 0
    && newlyQuarantinedCount === 0
    && phoneIndexesWritten === 0
  );

  return crmJson({
    ok: true,
    dataEnv: targetEnv,
    dryRun,
    applied: !dryRun,
    idempotentNoOp,
    migratedCustomers: dryRun ? plannedCustomerMigrations.length : migratedCustomers,
    migratedCtvs: dryRun ? plannedCtvMigrations.length : migratedCtvs,
    skippedAlreadyCanonical,
    remainingCustomers,
    remainingCtvs,
    hasMore: remainingCustomers > 0 || remainingCtvs > 0,
    phoneIndexesChecked: finalGroups.size,
    phoneIndexesWritten: dryRun ? 0 : phoneIndexesWritten,
    duplicatePhones,
    quarantinedPhoneCount: duplicatePhones.length,
    quarantinedCount: quarantinedProfiles.length,
    newlyQuarantinedCount,
    quarantinedProfiles,
    migrations: {
      customers: dryRun ? plannedCustomerMigrations : appliedCustomerMigrations,
      ctvs: dryRun ? plannedCtvMigrations : appliedCtvMigrations
    }
  }, 200, corsHeaders);
}

/**
 * Resolve precise CRM denial error when resolveOpsActor returned OPS_FORBIDDEN:
 * distinguishes CRM_LIVE_DISABLED_AWAITING_FOUNDER_SIGNOFF, CRM_STAFF_INACTIVE_FORBIDDEN, and CRM_FORBIDDEN (CTV).
 */
async function classifyOpsForbiddenForCrm(request, env, body, fetcher, corsHeaders) {
  try {
    const authHdr = request.headers.get('Authorization') || '';
    const token = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
    const verified = token ? await verifyFirebaseIdTokenEdge(token, getProjectId(env), fetcher) : null;
    const saToken = await getSaToken(env, fetcher);
    const config = await loadOpsSystemConfig(env, saToken, fetcher);
    const dataEnv = config.activeDataEnv === 'live'
      ? 'live'
      : (body?.dataEnv === 'live' ? 'live' : 'pilot');
    if (dataEnv === 'live' && config.crmEnabledLive !== true) {
      return crmJson({
        ok: false,
        error: 'CRM_LIVE_DISABLED_AWAITING_FOUNDER_SIGNOFF',
        message: 'Phân hệ Khách hàng (CRM) đang tạm khóa trên Live để chờ Founder duyệt bằng chứng bảo mật 5 vai trên Pilot.'
      }, 403, corsHeaders);
    }
    if (verified?.email) {
      const adminDoc = await fsGetDoc(env, saToken, 'portal_admins', verified.email.toLowerCase(), fetcher).catch(() => null);
      if (adminDoc?.data) {
        return crmJson({
          ok: false,
          error: 'CRM_STAFF_INACTIVE_FORBIDDEN',
          message: 'Tài khoản nhân sự đã khóa hoặc nghỉ việc — thu hồi quyền truy cập CRM ngay lập tức.'
        }, 403, corsHeaders);
      }
    }
  } catch {
    // Fail closed with CRM_FORBIDDEN
  }
  return crmJson({
    ok: false,
    error: 'CRM_FORBIDDEN',
    message: 'Vai trò hiện tại không có quyền truy cập phân hệ Khách hàng (CRM).'
  }, 403, corsHeaders);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const nowMs = Number(context.nowMs || Date.now());
  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return crmJson({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  let body;
  try {
    body = await request.json();
  } catch {
    return crmJson({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    if (auth.status === 403 && (auth.error === 'OPS_FORBIDDEN' || auth.error === 'OPS_ACCESS_DENIED')) {
      return await classifyOpsForbiddenForCrm(request, env, body, fetcher, corsHeaders);
    }
    return crmJson(
      { ok: false, error: auth.error, message: auth.message || auth.error },
      auth.status,
      corsHeaders,
      auth.clearCookieHeader ? { 'Set-Cookie': auth.clearCookieHeader } : {}
    );
  }

  const action = String(body?.action || '').trim().toLowerCase();
  try {
    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
    const dataEnv = config.activeDataEnv === 'live'
      ? 'live'
      : (body?.dataEnv === 'live' ? 'live' : 'pilot');

    // Enrich actor with active/departed/status from portal_admins so departed staff are always caught by canActorAccessCrm
    const isAdosSelf = String(auth.actor.email || '').trim().toLowerCase() === 'ados@timestravel.vn'
      && !auth.actor.pilotPersonaActive;
    let crmActor = auth.actor;
    if (!auth.actor.isSuperAdmin && !auth.actor.pilotPersonaActive && auth.actor.email) {
      const adminSnap = await fsGetDoc(
        env,
        auth.saToken,
        'portal_admins',
        String(auth.actor.email || '').trim().toLowerCase(),
        fetcher
      ).catch(() => null);
      if (adminSnap?.data) {
        const mergedPerms = {
          ...(auth.actor.permissions || {}),
          ...(adminSnap.data.permissions && typeof adminSnap.data.permissions === 'object' ? adminSnap.data.permissions : {})
        };
        if (isAdosSelf) {
          delete mergedPerms.col_BL;
          delete mergedPerms.ops_payment_only;
          delete mergedPerms.payment_only;
          delete mergedPerms.canManagePaymentUnc;
        }
        const resolvedCanCreateEditOrder = isAdosSelf
          ? true
          : (
            auth.actor.canCreateEditOrder === true
            || adminSnap.data.canCreateEditOrder === true
            || mergedPerms.canCreateEditOrder === true
            || mergedPerms.col_G === true
              ? true
              : (adminSnap.data.canCreateEditOrder !== undefined ? adminSnap.data.canCreateEditOrder : auth.actor.canCreateEditOrder)
          );
        crmActor = {
          ...auth.actor,
          active: adminSnap.data.active,
          departed: adminSnap.data.departed,
          isDeleted: adminSnap.data.isDeleted,
          loginLocked: adminSnap.data.loginLocked,
          status: adminSnap.data.status,
          trangThai: adminSnap.data.trangThai,
          ...(adminSnap.data.rbacSource !== undefined ? { rbacSource: adminSnap.data.rbacSource } : {}),
          permissions: mergedPerms,
          ...(adminSnap.data.canUsePersonalCrm !== undefined ? { canUsePersonalCrm: adminSnap.data.canUsePersonalCrm } : {}),
          ...(adminSnap.data.canReadCompanyCrm !== undefined ? { canReadCompanyCrm: adminSnap.data.canReadCompanyCrm } : {}),
          ...(adminSnap.data.canManageMasterCrm !== undefined ? { canManageMasterCrm: adminSnap.data.canManageMasterCrm } : {}),
          ...(resolvedCanCreateEditOrder !== undefined ? { canCreateEditOrder: resolvedCanCreateEditOrder } : {})
        };
      }
    }
    if (isAdosSelf) {
      const adosPerms = { ...(crmActor.permissions && typeof crmActor.permissions === 'object' ? crmActor.permissions : {}) };
      delete adosPerms.col_BL;
      delete adosPerms.ops_payment_only;
      delete adosPerms.payment_only;
      delete adosPerms.canManagePaymentUnc;
      crmActor = {
        ...crmActor,
        staffRole: 'sales',
        accountingSubrole: '',
        isSales: true,
        isPaymentAccountant: false,
        isAccountant: false,
        dataScope: 'own',
        canCreateEditOrder: true,
        canManagePaymentUnc: false,
        permissions: adosPerms
      };
    }

    // v6.11.65 (Item #14), v6.11.68 & v6.11.70: On Live while crmEnabledLive !== true, allow ONLY order-flow quick customer
    // search/create (action === 'search' || action === 'create') in strict scope='self' for ANY active order-capable
    // staff (canCreateEditOrder, ops_orders, col_G, sales, ados@timestravel.vn, managers/founders).
    // NEVER opens crm_list or company-wide CRM on Live!
    const isOrderQuickCustomerAction = action === 'search' || action === 'create';
    const actorPerms = (crmActor.permissions && typeof crmActor.permissions === 'object') ? crmActor.permissions : {};
    const actorEmailLowerLive = String(crmActor.email || '').trim().toLowerCase();
    const roleLowerLive = String(crmActor.staffRole || crmActor.role || '').trim().toLowerCase();
    const hasExplicitOrderCreateEditPerm = Boolean(
      crmActor.canCreateEditOrder === true
      || actorEmailLowerLive === 'ados@timestravel.vn'
      || crmActor.isSuperAdmin === true
      || crmActor.isFounderViewer === true
      || (crmActor.canCreateEditOrder !== false && (
        actorPerms.canCreateEditOrder === true
        || actorPerms.col_G === true
        || actorPerms.ops_orders === true
        || crmActor.isSales === true
        || ['sales', 'ops_sales', 'sale'].includes(roleLowerLive)
        || crmActor.isManager === true
        || crmActor.isCeo === true
        || crmActor.isOperator === true
        || crmActor.isGeneralAccountant === true
        || ['manager', 'ops_manager', 'director', 'founder', 'super_admin', 'admin', 'team_lead', 'ceo', 'operator', 'ops_operator'].includes(roleLowerLive)
      ))
    );
    const statusLowerLive = String(crmActor.status || crmActor.trangThai || '').trim().toLowerCase();
    const isInactiveStaffLive = Boolean(
      crmActor.active === false
      || crmActor.departed === true
      || crmActor.isDeleted === true
      || crmActor.loginLocked === true
      || ['inactive', 'departed', 'resigned', 'locked', 'deleted', 'disabled', 'nghi viec', 'nghỉ việc'].includes(statusLowerLive)
    );
    const isNonStaffExternalLive = Boolean(
      crmActor.isCtv === true
      || ['ctv', 'guest', 'quick_code', 'access_code'].includes(roleLowerLive)
      || String(crmActor.pilotPersonaActive || '').trim().toLowerCase() === 'ctv'
    );
    const allowOrderFlowSelfOnLive = Boolean(
      dataEnv === 'live'
      && config.crmEnabledLive !== true
      && isOrderQuickCustomerAction
      && hasExplicitOrderCreateEditPerm
      && !isInactiveStaffLive
      && !isNonStaffExternalLive
    );

    // Hard Live Gate first (blocks ALL company CRM actions on Live when crmEnabledLive !== true)
    if (dataEnv === 'live' && config.crmEnabledLive !== true && !allowOrderFlowSelfOnLive) {
      return crmJson({
        ok: false,
        error: 'CRM_LIVE_DISABLED_AWAITING_FOUNDER_SIGNOFF',
        message: 'Phân hệ Khách hàng (CRM) đang tạm khóa trên Live để chờ Founder duyệt bằng chứng bảo mật 5 vai trên Pilot.'
      }, 403, corsHeaders);
    }

    // Preserve PERSONA_PREVIEW_READ_ONLY on Pilot for legacy maintenance actions
    if (action === 'backfill_display_codes' && auth.actor.isPersonaReadOnly) {
      const roBlock = assertNotReadOnlyPersona(auth.actor, corsHeaders);
      if (roBlock) return crmJson(await roBlock.json(), roBlock.status, corsHeaders);
    }

    const crmAccessAction = action === 'create_crm_customer' ? 'create' : action;
    const crmAccess = allowOrderFlowSelfOnLive
      ? {
        allowed: true,
        scope: 'self',
        status: 200,
        error: '',
        readOnly: crmActor.isPersonaReadOnly === true,
        crmPermissionTier: 'ORDER_CUSTOMER_SELF_ONLY',
        canManageMasterCrm: false,
        canExportReport: false,
        canLockCtv: false,
        canManageMergeQueue: false,
        canListCrm: false,
        orderCustomerSelfOnly: true
      }
      : canActorAccessCrm(crmActor, { dataEnv, crmEnabledLive: config.crmEnabledLive, action: crmAccessAction });
    if (!crmAccess.allowed) {
      return crmJson(
        { ok: false, error: crmAccess.error, message: crmAccess.message },
        crmAccess.status || 403,
        corsHeaders
      );
    }

    if (action === 'search') {
      return await handleSearch(env, auth.saToken, auth.actor, crmAccess, body, dataEnv, fetcher, corsHeaders);
    }
    if (action === 'create' || action === 'create_crm_customer') {
      return await handleCreate(env, auth.saToken, auth.actor, crmAccess, body, dataEnv, fetcher, corsHeaders);
    }
    if (action === 'crm_list') {
      if (crmAccess.canListCrm === false || crmAccess.orderCustomerSelfOnly === true) {
        return crmJson(
          { ok: false, error: 'CRM_FORBIDDEN', message: 'Tài khoản chỉ được tìm/tạo khách hàng trong luồng tạo đơn, không có quyền mở danh sách CRM.' },
          403,
          corsHeaders
        );
      }
      return await handleCrmList(env, auth.saToken, auth.actor, crmAccess, body, dataEnv, fetcher, corsHeaders);
    }
    if (action === 'crm_detail') {
      return await handleCrmDetail(env, auth.saToken, auth.actor, crmAccess, body, dataEnv, fetcher, corsHeaders, nowMs);
    }
    if (action === 'crm_update_alias') {
      return await handleCrmUpdateAlias(env, auth.saToken, auth.actor, crmAccess, body, dataEnv, fetcher, corsHeaders);
    }
    if (action === 'crm_add_phone') {
      return await handleCrmAddPhone(env, auth.saToken, auth.actor, crmAccess, body, dataEnv, fetcher, corsHeaders);
    }
    if (action === 'crm_add_care_log') {
      return await handleCrmAddCareLog(env, auth.saToken, auth.actor, crmAccess, body, dataEnv, fetcher, corsHeaders);
    }
    if (action === 'complete_care_log' || action === 'crm_complete_care_log') {
      return await handleCompleteCareLog(env, auth.saToken, auth.actor, crmAccess, body, dataEnv, fetcher, corsHeaders, nowMs);
    }
    if (action === 'reschedule_care_log' || action === 'crm_reschedule_care_log') {
      return await handleRescheduleCareLog(env, auth.saToken, auth.actor, crmAccess, body, dataEnv, fetcher, corsHeaders, nowMs);
    }
    if (action === 'update' || action === 'crm_update_profile') {
      return await handleUpdate(env, auth.saToken, auth.actor, crmAccess, body, dataEnv, fetcher, corsHeaders);
    }
    if (action === 'crm_lock_ctv_account') {
      return await handleCrmLockUnlockCtvAccount(env, auth.saToken, auth.actor, crmAccess, body, dataEnv, true, fetcher, corsHeaders, nowMs);
    }
    if (action === 'crm_unlock_ctv_account') {
      return await handleCrmLockUnlockCtvAccount(env, auth.saToken, auth.actor, crmAccess, body, dataEnv, false, fetcher, corsHeaders, nowMs);
    }
    if (action === 'crm_founder_monthly_report') {
      return await handleFounderMonthlyReport(env, auth.saToken, crmAccess, body, dataEnv, fetcher, corsHeaders, nowMs);
    }
    if (action === 'get_near_match_suggestions' || action === 'crm_near_match_suggestions') {
      return await handleGetNearMatchSuggestions(env, auth.saToken, crmAccess, dataEnv, fetcher, corsHeaders);
    }
    if (action === 'backfill_crm_live' || action === 'crm_backfill_live') {
      return await handleBackfillCrmLive(env, auth.saToken, auth.actor, crmAccess, body, dataEnv, fetcher, corsHeaders, nowMs);
    }
    if (action === 'crm_founder_merge_claim') {
      return await handleFounderMergeClaim(env, auth.saToken, auth.actor, crmAccess, body, dataEnv, fetcher, corsHeaders);
    }
    if (action === 'backfill_display_codes') {
      return await handleBackfillDisplayCodes(env, auth.saToken, auth.actor, body, dataEnv, fetcher, corsHeaders);
    }
    if (action === 'migrate_cdk_codes') {
      return await handleMigrateCdkCodes(env, auth.saToken, auth.actor, body, dataEnv, fetcher, corsHeaders);
    }
    return crmJson({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return crmJson(
      { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR' },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
