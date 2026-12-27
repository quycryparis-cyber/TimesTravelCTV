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
  CTV_LOCKED_MESSAGE_VI,
  buildLookupIndexDocId,
  buildCtvAccountLockDocId,
  canActorAccessCrm,
  cleanOpsDocId,
  formatCustomerDisplayCode,
  formatCtvDisplayCode,
  getVnDateParts,
  normalizeCustomerTypeV6812,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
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
  fsBatchGetDocs,
  fsDrainCollection,
  fsRunQuery,
  fsDocName,
  runFirestoreTransaction,
  appendOpsAuditInTx,
  assertNotReadOnlyPersona
} from '../_lib/opsFirestore.js';

const BACKFILL_CHUNK_SIZE = 100;
const CRM_NO_STORE_HEADER = 'no-store, private, max-age=0';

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
  'internalnote',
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

function resolveActivationStatus(doc = {}) {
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
  const activationStatus = resolveActivationStatus(doc);
  const primaryPhone = scope === 'all'
    ? (phones[0]?.raw || doc.phone || '')
    : (phones[0]?.raw || '');

  // Strictly omit `gender` and never leak other sales' metadata
  return {
    customerId: doc.customerId || '',
    profileCode: resolvedCode,
    customerCode: String(doc.customerCode || resolvedCode || '').trim().toUpperCase(),
    legacyCustomerCodes: Array.isArray(doc.legacyCustomerCodes) ? doc.legacyCustomerCodes : [],
    customerType: normalizeCustomerType(doc.customerType),
    officialName,
    aliasName: aliasName || officialName,
    displayName: scope === 'self' ? (aliasName || officialName) : officialName,
    defaultGuestRepName: scope === 'self' ? (aliasName || officialName) : officialName,
    phone: primaryPhone,
    phones,
    email: doc.email || '',
    birthDate: sanitizeBirthDate(doc.birthDate || doc.dob || ''),
    ctvUid: doc.ctvUid || '',
    ctvName: doc.ctvName || '',
    verified: isCustomerVerifiedForPhone(doc),
    activationStatus,
    sourceLabel: doc.sourceLabel || (link?.sourceChannel || ''),
    sourceChannel: link?.sourceChannel || doc.sourceLabel || '',
    companyName: doc.companyName || '',
    taxCode: doc.taxCode || '',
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

async function allocateCanonicalCdkCodeInTx(tx, env, dataEnv, customerType) {
  const normType = normalizeCustomerType(customerType);
  const pfxLetter = cdkPrefixForCustomerType(normType);
  const counterPrefix = `PROFILE_${pfxLetter}`;
  const counterId = `${dataEnv}_${counterPrefix}`;
  const docName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
  const snap = await tx.batchGet([docName]);
  const cur = snap.get(docName)?.exists ? snap.get(docName).data : {};
  const startNum = Math.max(1, Number(cur.startNumber) || 1);
  const prevSeq = Number(cur.currentSeq);
  const nextSeq = Number.isFinite(prevSeq) && prevSeq >= startNum ? prevSeq + 1 : startNum;
  const nowIso = new Date().toISOString();
  tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
    counterId,
    dataEnv,
    prefix: counterPrefix,
    startNumber: startNum,
    currentSeq: nextSeq,
    isLockedByAccountant: Boolean(cur.isLockedByAccountant),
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
  const customerType = normalizeCustomerType(src?.customerType);
  const aliasInput = sanitizeOpsText(src?.aliasName || src?.defaultGuestRepName || src?.name || '', 120);
  const officialInput = sanitizeOpsText(src?.officialName || src?.defaultGuestRepName || src?.name || src?.ctvName || aliasInput, 120);
  const ctvName = sanitizeOpsText(src?.ctvName || '', 120);
  const ctvUid = cleanOpsDocId(src?.ctvUid || '', 128);
  const phone = normalizeVnPhone(src?.phone || '');
  const phoneDigits = extractPhoneDigits(phone);
  const birthDate = sanitizeBirthDate(src?.birthDate || src?.dob || '');
  const sourceLabel = sanitizeOpsText(src?.sourceLabel || src?.sourceChannel || '', 80);
  const sourceChannel = sanitizeOpsText(src?.sourceChannel || src?.sourceLabel || '', 80);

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
        if (!ownExistingCustomer) ownExistingCustomer = cData;
      } else if (hasIdMatch || isCustomerVerifiedForPhone(cData, phoneDigits)) {
        if (!verifiedExistingCustomer) verifiedExistingCustomer = cData;
      } else {
        unverifiedOthers.push(cData);
      }
    }

    // CASE 1: Already in THIS actor's own list -> 409 CUSTOMER_ALREADY_IN_YOUR_LIST
    if (ownExistingCustomer) {
      return {
        conflictOwn: true,
        existingCustomerId: ownExistingCustomer.customerId,
        existingProfileCode: String(ownExistingCustomer.profileCode || ownExistingCustomer.customerCode || '')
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
        sourceChannel: sourceChannel || sourceLabel,
        ordersCount: 0,
        totalRevenueVnd: 0,
        totalProfitVnd: 0,
        remainingDebtVnd: 0,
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
        sourceLabel: sourceLabel || sourceChannel,
        sourceChannel: newLink.sourceChannel,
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
    const activationStatus = initialVerified ? 'ACTIVATED' : 'UNREGISTERED';
    const doc = {
      customerId,
      profileCode,
      customerCode: profileCode,
      legacyCustomerCodes,
      dataEnv,
      customerType,
      officialName: officialInput || aliasInput || ctvName,
      defaultGuestRepName: officialInput || aliasInput || ctvName,
      phone,
      phones: phonesArray,
      email,
      birthDate,
      ctvUid,
      ctvName,
      verified: initialVerified,
      activationStatus,
      sourceLabel,
      companyName: sanitizeOpsText(src?.companyName || '', 160),
      taxCode: sanitizeOpsText(src?.taxCode || '', 32),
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
      sourceChannel: sourceChannel || sourceLabel,
      ordersCount: 0,
      totalRevenueVnd: 0,
      totalProfitVnd: 0,
      remainingDebtVnd: 0,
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
        existingProfileCode: txOutcome.existingProfileCode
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
 * crm_list: paginated CRM list with 4 filter axes (customerType, sourceFilter, profitFilter, activationFilter)
 * and strict scope isolation (Sales/Manager = self via single-field salesEmail query; Founder = all).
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
  const sourceFilter = foldVi(body?.sourceFilter || body?.source || 'all');
  const profitFilter = String(body?.profitFilter || 'all').trim().toLowerCase();
  const activationFilter = String(body?.activationFilter || 'all').trim().toLowerCase();
  const founderSalesFilter = crmAccess.scope === 'all'
    ? String(body?.salesEmail || '').trim().toLowerCase()
    : '';

  const rows = [];

  if (crmAccess.scope === 'self') {
    const linkQuery = await fsRunQuery(
      env,
      saToken,
      OPS_COLLECTIONS.CUSTOMER_SALES_LINKS,
      { fieldPath: 'salesEmail', op: 'EQUAL', value: actor.email, limit: 2000, fallbackToBounded: true },
      fetcher
    );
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
      rows.push({
        ...profile,
        ordersCount: Math.max(0, Number(link.ordersCount) || 0),
        totalRevenueVnd: Math.round(Number(link.totalRevenueVnd) || 0),
        totalProfitVnd: Math.round(Number(link.totalProfitVnd) || 0),
        remainingDebtVnd: Math.round(Number(link.remainingDebtVnd) || 0),
        lastOrderAt: link.lastOrderAt || '',
        linkedAt: link.linkedAt || ''
      });
    }
  } else {
    const [custDocs, linkDocs] = await Promise.all([
      fsDrainCollection(env, saToken, OPS_COLLECTIONS.CUSTOMERS, { pageSize: 300, maxDocs: 3000, maxPages: 12 }, fetcher),
      fsDrainCollection(env, saToken, OPS_COLLECTIONS.CUSTOMER_SALES_LINKS, { pageSize: 300, maxDocs: 5000, maxPages: 20 }, fetcher)
    ]);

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
      if (founderSalesFilter && links.length === 0) continue;

      let ordersCount = 0;
      let totalRevenueVnd = 0;
      let totalProfitVnd = 0;
      let remainingDebtVnd = 0;
      let lastOrderAt = '';
      for (const l of links) {
        ordersCount += Math.max(0, Number(l.ordersCount) || 0);
        totalRevenueVnd += Math.round(Number(l.totalRevenueVnd) || 0);
        totalProfitVnd += Math.round(Number(l.totalProfitVnd) || 0);
        remainingDebtVnd += Math.round(Number(l.remainingDebtVnd) || 0);
        if (l.lastOrderAt && String(l.lastOrderAt) > lastOrderAt) lastOrderAt = String(l.lastOrderAt);
      }

      const profile = sanitizeCustomerProfileForOutput({ ...cDoc, customerId: cid }, {
        scope: 'all',
        actorEmail: actor.email,
        link: links[0] || null
      });
      rows.push({
        ...profile,
        ordersCount,
        totalRevenueVnd,
        totalProfitVnd,
        remainingDebtVnd,
        lastOrderAt,
        salesCount: links.length,
        salesLinks: links.map((l) => ({
          salesEmail: l.salesEmail || '',
          salesName: l.salesName || '',
          aliasName: l.aliasName || '',
          sourceChannel: l.sourceChannel || '',
          ordersCount: Math.max(0, Number(l.ordersCount) || 0),
          totalRevenueVnd: Math.round(Number(l.totalRevenueVnd) || 0),
          totalProfitVnd: Math.round(Number(l.totalProfitVnd) || 0),
          remainingDebtVnd: Math.round(Number(l.remainingDebtVnd) || 0)
        }))
      });
    }
  }

  // Apply 4 filter axes + search query
  const filtered = rows.filter((item) => {
    if (typeFilter !== 'ALL' && item.customerType !== typeFilter) return false;
    if (sourceFilter && sourceFilter !== 'all') {
      const itemSource = foldVi(`${item.sourceChannel || ''} ${item.sourceLabel || ''}`);
      if (!itemSource.includes(sourceFilter)) return false;
    }
    if (profitFilter && profitFilter !== 'all') {
      if (profitFilter === 'positive' && !(item.totalProfitVnd > 0)) return false;
      if (profitFilter === 'high_10m' && !(item.totalProfitVnd >= 10000000)) return false;
      if (profitFilter === 'high_50m' && !(item.totalProfitVnd >= 50000000)) return false;
      if (profitFilter === 'zero' && item.totalProfitVnd !== 0) return false;
      if (profitFilter === 'negative' && !(item.totalProfitVnd < 0)) return false;
      if (profitFilter === 'has_debt' && !(item.remainingDebtVnd > 0)) return false;
      if (profitFilter === 'no_debt' && item.remainingDebtVnd > 0) return false;
    }
    if (activationFilter && activationFilter !== 'all') {
      const act = String(item.activationStatus || 'UNREGISTERED').toLowerCase();
      if (activationFilter === 'not_activated') {
        if (act === 'activated') return false;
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
          || (item.legacyCustomerCodes || []).some((lc) => String(lc).toUpperCase().includes(qCode))
        )
      );
      if (!textHit && !phoneHit && !codeHit) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    const ta = String(a.lastOrderAt || a.updatedAt || a.createdAt || '');
    const tb = String(b.lastOrderAt || b.updatedAt || b.createdAt || '');
    return tb.localeCompare(ta);
  });

  const total = filtered.length;
  const totalPages = isAllLimit ? 1 : Math.max(1, Math.ceil(total / limit));
  const startIdx = isAllLimit ? 0 : (page - 1) * limit;
  const items = isAllLimit ? filtered : filtered.slice(startIdx, startIdx + limit);

  return crmJson({
    ok: true,
    dataEnv,
    scope: crmAccess.scope,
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

  // Filter Orders & Debts strictly by scope!
  const orders = [];
  const debts = [];
  let totalReceivableVnd = 0;
  let totalReceivedVnd = 0;
  let totalProfitVnd = 0;
  let remainingDebtVnd = 0;
  let lastOrderAt = selfLink?.lastOrderAt || '';

  for (const r of (ordersQ?.docs || [])) {
    const o = r?.data || {};
    if (o.isDeleted === true || o.status === 'deleted') continue;
    if ((o.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
    if (crmAccess.scope === 'self' && String(o.salesEmail || '').toLowerCase() !== actor.email) {
      continue; // ZERO cross-Sales order leak!
    }
    const receivable = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    const received = Math.max(0, Math.round(Number(o.actualReceived) || 0));
    const remaining = Math.max(0, Math.round(Number(o.remainingReceivable ?? (receivable - received)) || 0));
    const profit = Math.round(Number(o.orderProfit) || 0);

    totalReceivableVnd += receivable;
    totalReceivedVnd += received;
    totalProfitVnd += profit;
    remainingDebtVnd += remaining;

    const orderDate = String(o.createdAt || o.bookedAt || o.bookingDate || '');
    if (orderDate && orderDate > lastOrderAt) lastOrderAt = orderDate;

    const summary = {
      orderCode: o.orderCode || r.id,
      orderType: o.orderType || '',
      status: o.status || '',
      guestRepName: o.guestRepName || '',
      bookingDate: o.bookingDate || o.bookedDate || '',
      checkIn: o.checkIn || '',
      checkOut: o.checkOut || '',
      totalReceivableVnd: receivable,
      actualReceivedVnd: received,
      remainingDebtVnd: remaining,
      orderProfitVnd: profit,
      salesEmail: crmAccess.scope === 'all' ? (o.salesEmail || '') : actor.email,
      salesName: crmAccess.scope === 'all' ? (o.salesName || '') : actor.name,
      createdAt: o.createdAt || ''
    };
    orders.push(summary);
    if (remaining > 0) debts.push(summary);
  }
  orders.sort((a, b) => String(b.createdAt || b.bookingDate).localeCompare(String(a.createdAt || a.bookingDate)));
  debts.sort((a, b) => b.remainingDebtVnd - a.remainingDebtVnd);

  // Filter Care Logs strictly by scope!
  const careItems = [];
  for (const r of (careQ?.docs || [])) {
    const lg = r?.data || {};
    if ((lg.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
    if (crmAccess.scope === 'self' && String(lg.salesEmail || '').toLowerCase() !== actor.email) {
      continue; // ZERO cross-Sales care log leak!
    }
    careItems.push({
      logId: lg.logId || r.id,
      customerId: lg.customerId || customerId,
      salesEmail: lg.salesEmail || '',
      salesName: lg.salesName || '',
      careType: lg.careType || 'other',
      note: lg.note || '',
      hasReminder: Boolean(lg.hasReminder),
      reminderAt: lg.reminderAt || '',
      status: lg.status || 'DONE',
      createdAt: lg.createdAt || '',
      updatedAt: lg.updatedAt || ''
    });
  }
  careItems.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const upcomingReminders = careItems.filter((c) => c.hasReminder && c.status === 'SCHEDULED');

  const profile = sanitizeCustomerProfileForOutput(cData, {
    scope: crmAccess.scope,
    actorEmail: actor.email,
    link: selfLink
  });

  const rwData = ctvRewardDoc?.data || ctvLiveRewardDoc?.data || null;
  const ctvBlock = (profile.customerType === 'CTV' || profile.customerType === 'AGENCY' || ctvUid)
    ? {
        ctvUid,
        ctvCode: String(ctvAccDoc?.data?.profileCode || ctvAccDoc?.data?.ctvCode || profile.profileCode || ''),
        activationStatus: profile.activationStatus,
        approvalStatus: String(ctvAccDoc?.data?.approvalStatus || (profile.activationStatus === 'LOCKED' ? 'LOCKED' : (ctvUid ? 'APPROVED' : 'UNREGISTERED'))),
        tierKey: rwData ? resolveTierForPointsV6813(rwData.tierPoints || 0, DEFAULT_TIERS, { recognizedMinTierKey: rwData.recognizedMinTierKey }).key : '',
        usablePoints: rwData ? Math.max(0, Number(rwData.usablePoints) || 0) : 0,
        tierPoints: rwData ? Math.max(0, Number(rwData.tierPoints) || 0) : 0,
        canFounderLock: Boolean(crmAccess.canLockCtv && ctvUid)
      }
    : null;

  const suggestions = buildInternalCareSuggestions({
    profile,
    remainingDebtVnd,
    lastOrderAt,
    upcomingReminders,
    nowMs
  });

  return crmJson({
    ok: true,
    dataEnv,
    scope: crmAccess.scope,
    customerId,
    profile: { ...profile, ctvBlock },
    link: selfLink,
    ...(crmAccess.scope === 'all' ? { salesLinks: allLinks } : {}),
    orders,
    debts,
    debtSummary: {
      ordersCount: orders.length,
      totalReceivableVnd,
      totalReceivedVnd,
      totalProfitVnd,
      remainingDebtVnd
    },
    careLogs: {
      items: careItems,
      upcomingReminders,
      history: careItems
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
    const next = {
      ...hit.data,
      aliasName,
      ...(body?.sourceChannel !== undefined ? { sourceChannel: sanitizeOpsText(body.sourceChannel, 80) } : {}),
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

  const careTypeRaw = String(body?.careType || 'other').trim().toLowerCase();
  const careTypeViMap = {
    'gọi điện': 'call',
    'goi dien': 'call',
    'nhắn zalo': 'zalo',
    'nhan zalo': 'zalo',
    'gửi email': 'email',
    'gui email': 'email',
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
  const allowedTypes = new Set(['call', 'zalo', 'email', 'meeting', 'birthday', 'debt_follow_up', 'other']);
  const careType = allowedTypes.has(mappedCareType) ? mappedCareType : 'other';
  const note = sanitizeOpsText(body?.note || '', 1500);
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
    hasReminder,
    reminderAt,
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
      detail: { customerId, careType, hasReminder, status }
    });
  }, { fetcher });

  return crmJson({ ok: true, careLog: careDoc }, 200, corsHeaders);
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
      next.customerType = normalizeCustomerType(patch.customerType);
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
    if (patch.sourceLabel !== undefined) next.sourceLabel = sanitizeOpsText(patch.sourceLabel, 80);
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

    next.updatedBy = actor.email;
    next.updatedAt = nowIso;
    if (!next.profileCode && next.customerCode) next.profileCode = next.customerCode;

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

/**
 * Founder-only Monthly/Quarterly/Yearly CRM Report — 2 Tabs (performance & debts), STRICTLY 0 BYTE PII!
 */
async function handleFounderMonthlyReport(env, saToken, crmAccess, body, dataEnv, fetcher, corsHeaders, nowMs) {
  if (!crmAccess.canExportReport) {
    return crmJson(
      { ok: false, error: 'CRM_FOUNDER_ONLY', message: 'Chỉ Founder mới có quyền xuất báo cáo CRM tổng hợp.' },
      403,
      corsHeaders
    );
  }

  const vnNow = getVnDateParts(nowMs);
  const periodType = ['month', 'quarter', 'year', 'all'].includes(String(body?.periodType || 'month').toLowerCase())
    ? String(body?.periodType || 'month').toLowerCase()
    : 'month';
  const periodValue = sanitizeOpsText(
    body?.periodValue || (periodType === 'year' ? String(vnNow.yyyy) : (periodType === 'quarter' ? `${vnNow.yyyy}-Q${Math.ceil(Number(vnNow.mm) / 3)}` : vnNow.ym)),
    16
  );

  const [custDocs, orderDocs] = await Promise.all([
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.CUSTOMERS, { pageSize: 300, maxDocs: 3000, maxPages: 12 }, fetcher),
    fsDrainCollection(env, saToken, OPS_COLLECTIONS.ORDERS, { pageSize: 300, maxDocs: 5000, maxPages: 20 }, fetcher)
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
    const act = resolveActivationStatus(d);
    if (act === 'ACTIVATED') activatedCtvCount += 1;
    else if (act === 'PENDING_ACTIVATION') pendingActivationCount += 1;
    else if (act === 'LOCKED') lockedCount += 1;
    else unregisteredCount += 1;

    custById.set(cid, {
      customerId: cid,
      profileCode: String(d.profileCode || d.customerCode || '').trim().toUpperCase(),
      customerType: normalizeCustomerType(d.customerType),
      activationStatus: act,
      sourceLabel: sanitizeOpsText(d.sourceLabel || '', 60),
      ordersCount: 0,
      revenueVnd: 0,
      profitVnd: 0,
      receivedVnd: 0,
      remainingDebtVnd: 0,
      roomNights: 0
    });
  }

  const byTypePerf = {
    CTV: { customerType: 'CTV', ordersCount: 0, revenueVnd: 0, profitVnd: 0, remainingDebtVnd: 0 },
    AGENCY: { customerType: 'AGENCY', ordersCount: 0, revenueVnd: 0, profitVnd: 0, remainingDebtVnd: 0 },
    RETAIL: { customerType: 'RETAIL', ordersCount: 0, revenueVnd: 0, profitVnd: 0, remainingDebtVnd: 0 }
  };

  let totalOrders = 0;
  let totalRevenueVnd = 0;
  let totalProfitVnd = 0;
  let totalReceivedVnd = 0;
  let totalRemainingDebtVnd = 0;
  let totalRoomNights = 0;

  for (const r of orderDocs) {
    const o = r?.data || {};
    if (o.isDeleted === true || o.status === 'deleted' || o.status === 'cancelled') continue;
    if ((o.dataEnv === 'live' ? 'live' : 'pilot') !== dataEnv) continue;
    const orderDate = o.bookingDate || o.bookedDate || o.createdDateVn || o.createdAt || '';
    if (!matchesReportPeriod(orderDate, periodType, periodValue)) continue;

    const cid = cleanOpsDocId(o.customerId || '', 64);
    const cType = cid && custById.has(cid)
      ? custById.get(cid).customerType
      : normalizeCustomerType(o.customerType);
    const rev = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    const rec = Math.max(0, Math.round(Number(o.actualReceived) || 0));
    const debt = Math.max(0, Math.round(Number(o.remainingReceivable ?? (rev - rec)) || 0));
    const prof = Math.round(Number(o.orderProfit) || 0);
    const nights = Math.max(0, Math.floor(Number(o.totalRoomNights) || 0));

    totalOrders += 1;
    totalRevenueVnd += rev;
    totalProfitVnd += prof;
    totalReceivedVnd += rec;
    totalRemainingDebtVnd += debt;
    totalRoomNights += nights;

    const typeBucket = byTypePerf[cType] || byTypePerf.RETAIL;
    typeBucket.ordersCount += 1;
    typeBucket.revenueVnd += rev;
    typeBucket.profitVnd += prof;
    typeBucket.remainingDebtVnd += debt;

    if (cid && custById.has(cid)) {
      const agg = custById.get(cid);
      agg.ordersCount += 1;
      agg.revenueVnd += rev;
      agg.profitVnd += prof;
      agg.receivedVnd += rec;
      agg.remainingDebtVnd += debt;
      agg.roomNights += nights;
    }
  }

  const allAgg = Array.from(custById.values());
  const performanceRows = allAgg
    .map((x) => ({
      customerId: x.customerId,
      profileCode: x.profileCode,
      customerType: x.customerType,
      activationStatus: x.activationStatus,
      sourceLabel: x.sourceLabel,
      ordersCount: x.ordersCount,
      roomNights: x.roomNights,
      revenueVnd: x.revenueVnd,
      profitVnd: x.profitVnd
    }))
    .sort((a, b) => b.revenueVnd - a.revenueVnd);

  const debtRows = allAgg
    .filter((x) => x.remainingDebtVnd > 0)
    .map((x) => ({
      customerId: x.customerId,
      profileCode: x.profileCode,
      customerType: x.customerType,
      activationStatus: x.activationStatus,
      ordersCount: x.ordersCount,
      totalReceivableVnd: x.revenueVnd,
      totalReceivedVnd: x.receivedVnd,
      remainingDebtVnd: x.remainingDebtVnd
    }))
    .sort((a, b) => b.remainingDebtVnd - a.remainingDebtVnd);

  const reportPayload = stripAllPiiDeep({
    ok: true,
    piiStripped: true,
    dataEnv,
    periodType,
    periodValue,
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
          totalProfitVnd
        },
        byType: Object.values(byTypePerf),
        rows: performanceRows
      },
      debts: {
        summary: {
          debtorCustomersCount: debtRows.length,
          totalReceivableVnd: totalRevenueVnd,
          totalReceivedVnd,
          totalRemainingDebtVnd
        },
        byType: Object.values(byTypePerf).map((b) => ({
          customerType: b.customerType,
          remainingDebtVnd: b.remainingDebtVnd
        })),
        rows: debtRows
      }
    }
  });

  return crmJson(reportPayload, 200, corsHeaders);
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
    let crmActor = auth.actor;
    if (!auth.actor.isSuperAdmin && !auth.actor.pilotPersonaActive && auth.actor.email) {
      const adminSnap = await fsGetDoc(env, auth.saToken, 'portal_admins', auth.actor.email, fetcher).catch(() => null);
      if (adminSnap?.data) {
        crmActor = {
          ...auth.actor,
          active: adminSnap.data.active,
          departed: adminSnap.data.departed,
          isDeleted: adminSnap.data.isDeleted,
          loginLocked: adminSnap.data.loginLocked,
          status: adminSnap.data.status,
          trangThai: adminSnap.data.trangThai,
          permissions: {
            ...(auth.actor.permissions || {}),
            ...(adminSnap.data.permissions && typeof adminSnap.data.permissions === 'object' ? adminSnap.data.permissions : {})
          },
          ...(adminSnap.data.canUsePersonalCrm !== undefined ? { canUsePersonalCrm: adminSnap.data.canUsePersonalCrm } : {}),
          ...(adminSnap.data.canReadCompanyCrm !== undefined ? { canReadCompanyCrm: adminSnap.data.canReadCompanyCrm } : {}),
          ...(adminSnap.data.canManageMasterCrm !== undefined ? { canManageMasterCrm: adminSnap.data.canManageMasterCrm } : {})
        };
      }
    }

    // Hard Live Gate first (blocks ALL actions on Live when crmEnabledLive !== true, including Founder & Sales!)
    if (dataEnv === 'live' && config.crmEnabledLive !== true) {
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

    const crmAccess = canActorAccessCrm(crmActor, { dataEnv, crmEnabledLive: config.crmEnabledLive });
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
