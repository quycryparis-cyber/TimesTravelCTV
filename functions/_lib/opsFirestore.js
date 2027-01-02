/**
 * Times Travel CTV v6.8.1 — Firestore REST Transaction, Sharded Index & RBAC Helper for Khu lam viec (ops_*)
 * Enforces:
 *   - RS256 Firebase ID Token verification + server-side portal_admins/{email} RBAC
 *   - Single-source-of-truth syncOrderAndIndexInTx (immutable indexMonthShard & indexActiveBucket)
 *   - 3-Layer Pilot Firewall (pilot orders NEVER touch live portal_orders/voucher_grants/loyalty/live-gmail)
 *   - Hard Order Lock enforcement (409 ORDER_LOCKED)
 *   - Atomic counter increments with 3x retry on 409 ABORTED
 */
import { buildStrictPersonaActor, computeRealActorTechnicalAdmin } from './personaAllowlist.js';
import {
  verifyFirebaseIdTokenEdge,
  assertNotLoginLockedEdge,
  resolveActiveDataEnvCachedEdge,
  getCachedGoogleSaAccessToken,
  parseFirestoreDoc,
  toFirestoreValue,
  isAllowedPilotPersona,
  isAutoRevokeProtectedEmail,
  FOUNDER_PAIR_EMAILS,
  readPilotPersonaHeader,
  readPilotTestModeHeader,
  PILOT_TEST_MODES
} from './edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_CONSTANTS,
  OPS_ITEM_STATUSES,
  CEO_EMAIL,
  CEO_STAFF_ID,
  LAN_ANH_STAFF_ID,
  TAX_ACCOUNTANT_STAFF_ID,
  PAYMENT_ACCOUNTANT_STAFF_ID,
  PHAN_QUYEN_LIVE_SYNC_DEFAULT_LOCKED,
  PHAN_QUYEN_91_COL_COUNT,
  STAFF_IDENTITY_FAST_MAP_DOC_ID,
  NV007_ATTENDANCE_PAYROLL_MIRROR_FIELDS,
  buildDeterministicNotificationId,
  canReceiveDepositReminder,
  encodeOrderIndexEntry,
  formatBookingOrderCode,
  formatCanonicalBranchCode,
  formatShortProfileCode,
  isLanAnhInternalAccountant,
  isLanAnhGeneralAccountant,
  canActorActAsFounder,
  canActorCreateOutsideVoucher,
  canActorApproveOutsidePaymentVoucher,
  canActorDisburseApprovedPc,
  canActorLockCtvOrderLoyalty,
  canActorAccessCrm,
  buildCtvAccountLockDocId,
  CTV_LOCKED_MESSAGE_VI,
  isCheckboxRbacSource,
  isTimesCompanyDomainEmail,
  normalizeAttendanceViewScope,
  normalizeAttendanceOfficeCode,
  normalizeAttendanceMarkOfficeCode,
  normalizeCostCenterOfficeCode,
  normalizeCustomerTypeV6812,
  normalizeNotificationThresholds,
  resolveLiveSafetyGates,
  resolvePayrollFallbackPermissions,
  canAccessAttendanceModuleStrict,
  canEditDutyScheduleStrict,
  canMarkOfficeAttendanceStrict,
  canReconcileAttendanceStrict,
  canCloseAttendanceStrict,
  canAdjustAnnualLeaveStrict,
  canViewCompanyPayrollStrict,
  canManagePayrollRulesStrict,
  canDraftPayrollStrict,
  canClosePayrollStrict,
  canViewPersonalPayslipStrict,
  canViewOwnPayslipStrict,
  resolveAttendanceTabsForActor,
  getVnDateParts,
  hashOrderCode,
  cleanOpsDocId,
  sanitizeOpsText
} from './opsSchema.js';
import {
  resolveOrderCrmLinkDocName,
  applyOrderDeltaToCustomerLinkInTx
} from './crmSyncHelper.js';

export {
  OPS_COLLECTIONS,
  NV007_ATTENDANCE_PAYROLL_MIRROR_FIELDS,
  isLanAnhGeneralAccountant,
  canActorActAsFounder,
  canActorCreateOutsideVoucher,
  canActorApproveOutsidePaymentVoucher,
  canActorDisburseApprovedPc,
  canActorLockCtvOrderLoyalty,
  canActorAccessCrm,
  buildCtvAccountLockDocId,
  CTV_LOCKED_MESSAGE_VI,
  canAccessAttendanceModuleStrict,
  canEditDutyScheduleStrict,
  canMarkOfficeAttendanceStrict,
  canReconcileAttendanceStrict,
  canCloseAttendanceStrict,
  canAdjustAnnualLeaveStrict,
  canViewCompanyPayrollStrict,
  canManagePayrollRulesStrict,
  canDraftPayrollStrict,
  canClosePayrollStrict,
  canViewPersonalPayslipStrict,
  canViewOwnPayslipStrict,
  resolveAttendanceTabsForActor
};

// v6.11.92 (KT37.03A): Strictly non-bypassable Attendance / Duty Schedule / Payroll write permissions.
// NEVER bypassed by isSuperAdmin / Founder / CEO.
const NON_BYPASSABLE_STRICT_PERM_KEYS = new Set([
  'canManageDutySchedule', 'col_BS',
  'canMarkAttendance', 'col_CB',
  'canReconcileAttendance', 'col_CD',
  'canCloseCompanyAttendance', 'col_CE',
  'canAdjustAnnualLeave', 'col_CF',
  'canManagePayrollRules', 'col_CI',
  'canDraftPayroll', 'col_CJ',
  'canClosePayroll', 'col_CK',
  'canCancelRefundOrder', 'col_CM'
]);

/**
 * Hydrate the 17 Attendance / Duty Schedule / Payroll RBAC fields (CA:CG, CH:CL, BB, BS,
 * attendanceOffice, costCenterOffice, payrollRbacSource/payrollPermissionSource) from portal_admins
 * without EVER allowing isSuperAdmin / Founder / CEO to bypass BS/CB/CC/CD/CE/CF/CI/CJ/CK.
 */
function hydrateAttendanceAndPayrollRbacFields(rec = null, perms = {}, opts = {}) {
  const p = perms && typeof perms === 'object' ? perms : {};
  const r = rec && typeof rec === 'object' ? rec : null;
  const staffId = String(opts.staffId || r?.staffId || '').trim().toUpperCase();
  const email = String(opts.email || r?.email || '').trim().toLowerCase();
  const branchCode = String(opts.branchCode || r?.branchCode || r?.branch || '').trim();
  const active = opts.active !== false;
  const isPilotFallbackLanAnh = opts.isPilotFallbackLanAnh === true;
  const isTaxAccountant = opts.isTaxAccountant === true || staffId === TAX_ACCOUNTANT_STAFF_ID;

  const readExplicitBool = (prop, colKey = '', aliasKey = '') => {
    if (r && typeof r[prop] === 'boolean') return r[prop];
    if (aliasKey && r && typeof r[aliasKey] === 'boolean') return r[aliasKey];
    if (typeof p[prop] === 'boolean') return p[prop];
    if (colKey && typeof p[colKey] === 'boolean') return p[colKey];
    if (aliasKey && typeof p[aliasKey] === 'boolean') return p[aliasKey];
    return undefined;
  };
  const readExplicitStr = (prop, colKey = '') => {
    if (r && r[prop] !== undefined && r[prop] !== null && String(r[prop]).trim() !== '') return String(r[prop]);
    if (p[prop] !== undefined && p[prop] !== null && String(p[prop]).trim() !== '') return String(p[prop]);
    if (colKey && p[colKey] !== undefined && p[colKey] !== null && String(p[colKey]).trim() !== '') return String(p[colKey]);
    return undefined;
  };

  const rawViewScope = readExplicitStr('attendanceViewScope', 'col_CA');
  const rawOfficeCg = readExplicitStr('attendanceOffice', 'col_CG');
  const rawMarkOffice = readExplicitStr('attendanceMarkOffice', 'col_CC');
  const rawBb = readExplicitBool('canViewDutySchedule', 'col_BB');
  const rawBs = readExplicitBool('canManageDutySchedule', 'col_BS');
  const rawCb = readExplicitBool('canMarkAttendance', 'col_CB');
  const rawCd = readExplicitBool('canReconcileAttendance', 'col_CD');
  const rawCe = readExplicitBool('canCloseCompanyAttendance', 'col_CE');
  const rawCf = readExplicitBool('canAdjustAnnualLeave', 'col_CF');

  const attendanceViewScope = !active || isTaxAccountant
    ? 'none'
    : (rawViewScope !== undefined
      ? normalizeAttendanceViewScope(rawViewScope)
      : (isPilotFallbackLanAnh ? 'all' : 'none'));

  // STRICT NON-BYPASSABLE: never grant BS / CB / CC / CD / CE / CF via isSuperAdmin!
  const canViewDutySchedule = !active || isTaxAccountant
    ? false
    : (rawBb !== undefined ? rawBb : (isPilotFallbackLanAnh ? true : false));
  const canManageDutySchedule = !active || isTaxAccountant ? false : Boolean(rawBs === true);
  const canMarkAttendance = !active || isTaxAccountant ? false : Boolean(rawCb === true);
  const attendanceMarkOffice = (active && !isTaxAccountant && canMarkAttendance)
    ? normalizeAttendanceMarkOfficeCode(rawMarkOffice || '')
    : '';
  const canReconcileAttendance = !active || isTaxAccountant
    ? false
    : (rawCd !== undefined ? rawCd : (isPilotFallbackLanAnh ? true : false));
  const canCloseCompanyAttendance = !active || isTaxAccountant
    ? false
    : (rawCe !== undefined ? rawCe : (isPilotFallbackLanAnh ? true : false));
  const canAdjustAnnualLeave = !active || isTaxAccountant
    ? false
    : (rawCf !== undefined ? rawCf : (isPilotFallbackLanAnh ? true : false));
  const attendanceOffice = !active || isTaxAccountant
    ? 'NONE'
    : (rawOfficeCg !== undefined ? normalizeAttendanceOfficeCode(rawOfficeCg) : 'NONE');
  const costCenterOffice = normalizeCostCenterOfficeCode(
    r?.costCenterOffice ?? p.costCenterOffice ?? branchCode
  );

  // Payroll CH:CL: prefer stored live Sheet CH:CL flags when present; otherwise safe fallback_1254
  const storedPayrollSource = String(
    r?.payrollRbacSource || r?.payrollPermissionSource || p.payrollRbacSource || p.payrollPermissionSource || ''
  ).trim();
  const rawCh = readExplicitBool('canViewCompanyPayroll', 'col_CH');
  const rawCi = readExplicitBool('canManagePayrollRules', 'col_CI');
  const rawCj = readExplicitBool('canDraftPayroll', 'col_CJ');
  const rawCk = readExplicitBool('canClosePayroll', 'col_CK');
  const rawCl = readExplicitBool('canViewPersonalPayslip', 'col_CL', 'canViewOwnPayslip');
  const hasStoredPayroll = Boolean(
    storedPayrollSource
    || rawCh !== undefined
    || rawCi !== undefined
    || rawCj !== undefined
    || rawCk !== undefined
    || rawCl !== undefined
  );

  let payrollRbacSource = 'fallback_1254';
  let canViewCompanyPayroll = false;
  let canManagePayrollRules = false;
  let canDraftPayroll = false;
  let canClosePayroll = false;
  let canViewPersonalPayslip = false;

  if (hasStoredPayroll) {
    payrollRbacSource = storedPayrollSource || 'sheet_ch_cl';
    canViewCompanyPayroll = Boolean(active && rawCh === true);
    canManagePayrollRules = Boolean(active && rawCi === true);
    canDraftPayroll = Boolean(active && rawCj === true);
    canClosePayroll = Boolean(active && rawCk === true);
    canViewPersonalPayslip = Boolean(active && rawCl === true);
  } else {
    const fb = resolvePayrollFallbackPermissions({
      staffId,
      klvEmail: email,
      baseEligible: active
    });
    payrollRbacSource = fb.payrollRbacSource;
    canViewCompanyPayroll = fb.canViewCompanyPayroll;
    canManagePayrollRules = fb.canManagePayrollRules;
    canDraftPayroll = fb.canDraftPayroll;
    canClosePayroll = fb.canClosePayroll;
    canViewPersonalPayslip = fb.canViewPersonalPayslip;
  }

  const rawCm = readExplicitBool('canCancelRefundOrder', 'col_CM');
  const hasLiveCmHeader = Boolean(
    r?.hasLiveCmHeader === true
    || p.hasLiveCmHeader === true
    || Number(r?.rbacColumnCount || p.rbacColumnCount || 0) >= PHAN_QUYEN_91_COL_COUNT
  );
  const hasExplicitCm = hasLiveCmHeader || rawCm !== undefined;
  const canCancelRefundOrder = hasExplicitCm
    ? Boolean(active && rawCm === true)
    : undefined;

  const hydratedFields = {
    attendanceViewScope,
    canMarkAttendance,
    attendanceMarkOffice,
    canReconcileAttendance,
    canCloseCompanyAttendance,
    canAdjustAnnualLeave,
    attendanceOffice,
    costCenterOffice,
    canViewDutySchedule,
    canManageDutySchedule,
    payrollRbacSource,
    payrollPermissionSource: payrollRbacSource,
    canViewCompanyPayroll,
    canManagePayrollRules,
    canDraftPayroll,
    canClosePayroll,
    canViewPersonalPayslip,
    canViewOwnPayslip: canViewPersonalPayslip,
    hasLiveCmHeader,
    ...(hasExplicitCm ? { canCancelRefundOrder, canApproveCancel: canCancelRefundOrder } : {})
  };

  const hydratedPerms = {
    ...p,
    attendanceViewScope,
    col_CA: attendanceViewScope,
    canMarkAttendance,
    col_CB: canMarkAttendance,
    attendanceMarkOffice,
    col_CC: attendanceMarkOffice,
    canReconcileAttendance,
    col_CD: canReconcileAttendance,
    canCloseCompanyAttendance,
    col_CE: canCloseCompanyAttendance,
    canAdjustAnnualLeave,
    col_CF: canAdjustAnnualLeave,
    attendanceOffice,
    col_CG: attendanceOffice,
    costCenterOffice,
    canViewDutySchedule,
    col_BB: canViewDutySchedule,
    canManageDutySchedule,
    col_BS: canManageDutySchedule,
    payrollRbacSource,
    payrollPermissionSource: payrollRbacSource,
    canViewCompanyPayroll,
    col_CH: canViewCompanyPayroll,
    canManagePayrollRules,
    col_CI: canManagePayrollRules,
    canDraftPayroll,
    col_CJ: canDraftPayroll,
    canClosePayroll,
    col_CK: canClosePayroll,
    canViewPersonalPayslip,
    canViewOwnPayslip: canViewPersonalPayslip,
    col_CL: canViewPersonalPayslip,
    hasLiveCmHeader,
    ...(hasExplicitCm ? { canCancelRefundOrder, col_CM: canCancelRefundOrder, canApproveCancel: canCancelRefundOrder } : {})
  };

  return { hydratedFields, hydratedPerms };
}

function hydrateStrictPersonaAttendancePayrollFields(personaActor = {}) {
  const persona = String(personaActor?.pilotPersonaActive || '').trim().toLowerCase();
  const base = {
    attendanceViewScope: 'none',
    canMarkAttendance: false,
    attendanceMarkOffice: '',
    canReconcileAttendance: false,
    canCloseCompanyAttendance: false,
    canAdjustAnnualLeave: false,
    attendanceOffice: 'NONE',
    costCenterOffice: normalizeCostCenterOfficeCode(personaActor?.branchCode || 'HQ'),
    canViewDutySchedule: false,
    canManageDutySchedule: false,
    payrollRbacSource: 'fallback_1254',
    payrollPermissionSource: 'fallback_1254',
    canViewCompanyPayroll: false,
    canManagePayrollRules: false,
    canDraftPayroll: false,
    canClosePayroll: false,
    canViewPersonalPayslip: false,
    canViewOwnPayslip: false
  };
  if (persona === 'accountant' || persona === 'accountant_general') {
    Object.assign(base, {
      attendanceViewScope: 'all',
      canReconcileAttendance: true,
      canCloseCompanyAttendance: true,
      canAdjustAnnualLeave: true,
      attendanceOffice: 'NONE',
      costCenterOffice: 'HQ',
      canViewDutySchedule: true,
      canViewCompanyPayroll: true,
      canManagePayrollRules: true,
      canDraftPayroll: true,
      canClosePayroll: true,
      canViewPersonalPayslip: true,
      canViewOwnPayslip: true
    });
  } else if (persona === 'accountant_tax') {
    Object.assign(base, {
      costCenterOffice: 'HQ',
      canViewPersonalPayslip: true,
      canViewOwnPayslip: true
    });
  } else if (persona === 'accountant_payment') {
    Object.assign(base, {
      attendanceViewScope: 'all',
      canMarkAttendance: true,
      attendanceMarkOffice: 'VPPT',
      attendanceOffice: 'VPPT',
      costCenterOffice: 'HQ',
      canViewDutySchedule: true,
      canManageDutySchedule: true,
      canViewPersonalPayslip: true,
      canViewOwnPayslip: true
    });
  } else if (persona === 'founder') {
    Object.assign(base, {
      attendanceViewScope: 'all',
      attendanceOffice: 'NONE',
      costCenterOffice: 'HQ',
      canViewDutySchedule: true,
      canManageDutySchedule: false,
      canViewCompanyPayroll: true,
      canViewPersonalPayslip: true,
      canViewOwnPayslip: true
    });
  } else if (persona === 'ceo') {
    Object.assign(base, {
      attendanceViewScope: 'all',
      attendanceOffice: 'NONE',
      costCenterOffice: 'HQ',
      canViewDutySchedule: true,
      canViewPersonalPayslip: true,
      canViewOwnPayslip: true
    });
  } else if (persona === 'manager') {
    Object.assign(base, {
      attendanceViewScope: 'branch',
      attendanceOffice: normalizeAttendanceOfficeCode(personaActor?.branchCode || 'VPĐN'),
      canViewDutySchedule: true,
      canViewPersonalPayslip: true,
      canViewOwnPayslip: true
    });
  } else if (persona === 'sales' || persona === 'operator' || persona === 'product') {
    Object.assign(base, {
      attendanceViewScope: 'own',
      attendanceOffice: normalizeAttendanceOfficeCode(personaActor?.branchCode || 'VPĐN'),
      canViewDutySchedule: true,
      canViewPersonalPayslip: true,
      canViewOwnPayslip: true
    });
  }
  return {
    ...personaActor,
    ...base,
    permissions: {
      ...(personaActor.permissions || {}),
      ...base,
      col_CA: base.attendanceViewScope,
      col_CB: base.canMarkAttendance,
      col_CC: base.attendanceMarkOffice,
      col_CD: base.canReconcileAttendance,
      col_CE: base.canCloseCompanyAttendance,
      col_CF: base.canAdjustAnnualLeave,
      col_CG: base.attendanceOffice,
      col_BB: base.canViewDutySchedule,
      col_BS: base.canManageDutySchedule,
      col_CH: base.canViewCompanyPayroll,
      col_CI: base.canManagePayrollRules,
      col_CJ: base.canDraftPayroll,
      col_CK: base.canClosePayroll,
      col_CL: base.canViewPersonalPayslip
    }
  };
}

export const SUPER_ADMIN_EMAIL = 'book.timestravel@gmail.com';
export const PILOT_ONLY_ACCOUNTANT_EMAIL = 'dieuhanh.timestravel@gmail.com';
const FIRESTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';
const SHEETS_DRIVE_SCOPE = 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.file';

export function getProjectId(env = {}) {
  return String(env?.FIREBASE_PROJECT_ID || env?.FB_PROJECT_ID || 'timestravelctv').trim();
}

export function fsBaseUrl(env = {}) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(getProjectId(env))}/databases/(default)/documents`;
}

export function fsDocName(env, collection, docId) {
  return `projects/${getProjectId(env)}/databases/(default)/documents/${collection}/${docId}`;
}

export function fsDocUrl(env, collection, docId) {
  return `${fsBaseUrl(env)}/${collection}/${encodeURIComponent(docId)}`;
}

export function toFsFields(obj = {}) {
  const fields = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = toFirestoreValue(v);
  }
  return fields;
}

export async function getSaToken(env, fetcher = fetch) {
  return getCachedGoogleSaAccessToken(env, FIRESTORE_SCOPE, fetcher);
}

export async function getGoogleSheetsDriveSaToken(env, fetcher = fetch) {
  return getCachedGoogleSaAccessToken(env, SHEETS_DRIVE_SCOPE, fetcher);
}

export async function fsGetDoc(env, saToken, collection, docId, fetcher = fetch) {
  const res = await fetcher(fsDocUrl(env, collection, docId), {
    method: 'GET',
    headers: { Authorization: `Bearer ${saToken}` }
  });
  if (res.status === 404) return null;
  if (!res.ok) throw Object.assign(new Error(`FS_GET_FAILED_${res.status}`), { status: res.status });
  const raw = await res.json();
  return { id: docId, data: parseFirestoreDoc(raw) || {}, updateTime: raw.updateTime || '', name: raw.name || '' };
}

export async function fsBatchGetDocs(env, saToken, docNames = [], transaction = null, fetcher = fetch) {
  if (!docNames.length) return new Map();
  const url = `${fsBaseUrl(env)}:batchGet`;
  const payload = { documents: docNames };
  if (transaction) payload.transaction = transaction;
  const res = await fetcher(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw Object.assign(new Error(`FS_BATCH_GET_FAILED_${res.status}`), { status: res.status });
  const rows = await res.json();
  const map = new Map();
  for (const row of (Array.isArray(rows) ? rows : [])) {
    if (row?.found?.name) {
      map.set(row.found.name, {
        exists: true,
        data: parseFirestoreDoc(row.found) || {},
        updateTime: row.found.updateTime || ''
      });
    } else if (row?.missing) {
      map.set(row.missing, { exists: false, data: null, updateTime: '' });
    }
  }
  return map;
}

export async function fsPatchDoc(env, saToken, collection, docId, dataObj, updateMaskKeys = null, fetcher = fetch) {
  const keys = Array.isArray(updateMaskKeys) && updateMaskKeys.length ? updateMaskKeys : Object.keys(dataObj || {});
  const qs = keys.map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  const url = `${fsDocUrl(env, collection, docId)}${qs ? `?${qs}` : ''}`;
  const res = await fetcher(url, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: toFsFields(dataObj) })
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw Object.assign(new Error(`FS_PATCH_FAILED_${res.status}`), { status: res.status, detail: txt.slice(0, 240) });
  }
  return parseFirestoreDoc(await res.json().catch(() => null));
}

export async function fsListCollection(env, saToken, collection, { pageSize = 200, pageToken = '' } = {}, fetcher = fetch) {
  const qs = new URLSearchParams({ pageSize: String(Math.min(1000, Math.max(1, pageSize))) });
  if (pageToken) qs.set('pageToken', pageToken);
  const url = `${fsBaseUrl(env)}/${collection}?${qs.toString()}`;
  const res = await fetcher(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${saToken}` }
  });
  if (!res.ok) throw Object.assign(new Error(`FS_LIST_FAILED_${res.status}`), { status: res.status });
  const raw = await res.json();
  const docs = (raw.documents || []).map((d) => ({
    id: String(d.name || '').split('/').pop() || '',
    data: parseFirestoreDoc(d) || {},
    updateTime: d.updateTime || ''
  }));
  return { docs, nextPageToken: raw.nextPageToken || '' };
}

/**
 * Drain all pages of a Firestore collection safely (supports 328/328 suppliers without cutting at 300).
 */
export async function fsDrainCollection(env, saToken, collection, { pageSize = 250, maxDocs = 2000, maxPages = 12 } = {}, fetcher = fetch) {
  const all = [];
  let pageToken = '';
  let pages = 0;
  do {
    const res = await fsListCollection(env, saToken, collection, { pageSize, pageToken }, fetcher);
    if (Array.isArray(res.docs) && res.docs.length) {
      all.push(...res.docs);
    }
    pageToken = res.nextPageToken || '';
    pages += 1;
  } while (pageToken && all.length < maxDocs && pages < maxPages);
  return all.slice(0, maxDocs);
}

export async function listCollectionBounded(env, saToken, collection, { maxPages = 3, pageSize = 300, maxDocs = 1200 } = {}, fetcher = fetch) {
  return fsDrainCollection(env, saToken, collection, { pageSize, maxDocs, maxPages }, fetcher);
}

/**
 * Single-field Firestore REST :runQuery helper (v6.8.20 — #6 quota guard).
 * - Strictly single-field filter (ZERO orderBy -> 0 composite Firestore indexes required).
 * - Automatically chunks IN queries to <= 30 values per request (Firestore hard cap).
 * - Falls back cleanly to listCollectionBounded + in-memory match when `:runQuery` is unsupported by local test mocks.
 */
export async function fsRunQuery(
  env,
  saToken,
  collection,
  { fieldPath, op = 'IN', values = [], value = undefined, limit = 500, fallbackToBounded = true, maxFallbackDocs = 1200 } = {},
  fetcher = fetch
) {
  const cleanField = String(fieldPath || '').trim();
  const cleanOp = String(op || 'IN').trim().toUpperCase();
  const safeLimit = Math.max(1, Math.min(2000, Number(limit) || 500));

  const targetValues = cleanOp === 'IN'
    ? [...new Set((Array.isArray(values) ? values : []).filter((v) => v !== null && v !== undefined && v !== ''))]
    : [value];

  if (!cleanField || (cleanOp === 'IN' && targetValues.length === 0)) {
    return { docs: [], driver: 'empty_filter' };
  }

  const runChunk = async (chunkVals) => {
    const fieldFilter = cleanOp === 'IN'
      ? {
          field: { fieldPath: cleanField },
          op: 'IN',
          value: { arrayValue: { values: chunkVals.map((v) => toFirestoreValue(v)) } }
        }
      : {
          field: { fieldPath: cleanField },
          op: cleanOp,
          value: toFirestoreValue(chunkVals[0])
        };

    const structuredQuery = {
      from: [{ collectionId: collection }],
      where: { fieldFilter },
      limit: safeLimit
    };

    const res = await fetcher(`${fsBaseUrl(env)}:runQuery`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${saToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ structuredQuery })
    });
    if (!res || !res.ok) {
      throw Object.assign(new Error(`FS_RUN_QUERY_FAILED_${res?.status || 0}`), { status: res?.status || 0 });
    }
    const rows = await res.json();
    const out = [];
    for (const row of Array.isArray(rows) ? rows : []) {
      if (row && row.document && row.document.name) {
        out.push({
          id: String(row.document.name).split('/').pop() || '',
          data: parseFirestoreDoc(row.document) || {},
          updateTime: row.document.updateTime || ''
        });
      }
    }
    return out;
  };

  try {
    const byId = new Map();
    if (cleanOp === 'IN') {
      for (let i = 0; i < targetValues.length; i += 30) {
        const chunk = targetValues.slice(i, i + 30);
        const docs = await runChunk(chunk);
        for (const d of docs) {
          if (d.id && !byId.has(d.id)) byId.set(d.id, d);
        }
        if (byId.size >= safeLimit) break;
      }
    } else {
      const docs = await runChunk(targetValues);
      for (const d of docs) {
        if (d.id && !byId.has(d.id)) byId.set(d.id, d);
      }
    }
    const outDocs = Array.from(byId.values()).slice(0, safeLimit);
    return { docs: outDocs, driver: 'run_query', truncated: byId.size >= safeLimit };
  } catch (err) {
    if (!fallbackToBounded) throw err;
    const effectiveFallbackMaxDocs = Math.max(safeLimit, Number(maxFallbackDocs) || 1200);
    const fallbackPageSize = Math.min(500, Math.max(300, Math.ceil(effectiveFallbackMaxDocs / 4)));
    const fallbackMaxPages = Math.max(4, Math.min(8, Math.ceil(effectiveFallbackMaxDocs / fallbackPageSize) + 1));
    const allDocs = await listCollectionBounded(
      env,
      saToken,
      collection,
      { maxPages: fallbackMaxPages, pageSize: fallbackPageSize, maxDocs: effectiveFallbackMaxDocs },
      fetcher
    );
    const wantedSet = new Set(targetValues.map((v) => String(v)));
    const matched = allDocs.filter((doc) => {
      const actual = doc?.data?.[cleanField];
      if (cleanOp === 'IN') return actual !== undefined && actual !== null && wantedSet.has(String(actual));
      if (cleanOp === 'EQUAL') return String(actual ?? '') === String(targetValues[0] ?? '');
      return true;
    });
    const outDocs = matched.slice(0, safeLimit);
    return {
      docs: outDocs,
      driver: 'fallback_bounded',
      truncated: matched.length >= safeLimit || allDocs.length >= effectiveFallbackMaxDocs
    };
  }
}

/**
 * ACID Firestore REST transaction with automatic 3x retry on 409 ABORTED / contention.
 */
export async function runFirestoreTransaction(env, saToken, callback, { maxRetries = 3, fetcher = fetch } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const beginRes = await fetcher(`${fsBaseUrl(env)}:beginTransaction`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ options: { readWrite: {} } })
    });
    if (!beginRes.ok) {
      throw Object.assign(new Error(`FS_BEGIN_TX_FAILED_${beginRes.status}`), { status: beginRes.status });
    }
    const beginJson = await beginRes.json();
    const txId = beginJson?.transaction;
    if (!txId) throw new Error('FS_EMPTY_TX_ID');

    const writesByName = new Map();
    const txApi = {
      id: txId,
      batchGet: (docNames) => fsBatchGetDocs(env, saToken, docNames, txId, fetcher),
      set: (collection, docId, dataObj, { updateMask = null } = {}) => {
        const docName = fsDocName(env, collection, docId);
        const incomingFields = toFsFields(dataObj);
        const incomingMask = Array.isArray(updateMask) && updateMask.length
          ? Array.from(new Set(updateMask.map((p) => String(p || '').trim()).filter(Boolean)))
          : null;
        const prev = writesByName.get(docName);

        if (!prev || prev.delete) {
          const w = {
            update: {
              name: docName,
              fields: incomingFields
            }
          };
          if (incomingMask) {
            w.updateMask = { fieldPaths: incomingMask };
          }
          writesByName.set(docName, w);
          return;
        }

        // Case 1: Full overwrite replaces any earlier write (full or masked)
        if (!incomingMask) {
          writesByName.set(docName, {
            update: {
              name: docName,
              fields: incomingFields
            }
          });
          return;
        }

        // Case 2: Masked + Masked -> merge fields & union updateMask.fieldPaths
        if (prev.update && prev.updateMask && Array.isArray(prev.updateMask.fieldPaths)) {
          const mergedMask = Array.from(new Set([...prev.updateMask.fieldPaths, ...incomingMask]));
          writesByName.set(docName, {
            update: {
              name: docName,
              fields: {
                ...(prev.update.fields || {}),
                ...incomingFields
              }
            },
            updateMask: { fieldPaths: mergedMask }
          });
          return;
        }

        // Case 3: Full + Masked -> patch fields into the full write and keep full write (no updateMask)
        writesByName.set(docName, {
          update: {
            name: docName,
            fields: {
              ...(prev.update?.fields || {}),
              ...incomingFields
            }
          }
        });
      },
      delete: (collection, docId) => {
        const docName = fsDocName(env, collection, docId);
        writesByName.set(docName, { delete: docName });
      }
    };

    try {
      const result = await callback(txApi);
      const writes = Array.from(writesByName.values());
      if (!writes.length) {
        await fetcher(`${fsBaseUrl(env)}:rollback`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ transaction: txId })
        }).catch(() => null);
        return result;
      }
      const commitRes = await fetcher(`${fsBaseUrl(env)}:commit`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ transaction: txId, writes })
      });
      if (commitRes.ok) return result;
      if (commitRes.status === 409 && attempt + 1 < maxRetries) {
        lastErr = Object.assign(new Error('FS_TX_CONFLICT'), { status: 409 });
        continue;
      }
      const errTxt = await commitRes.text().catch(() => '');
      throw Object.assign(new Error(`FS_COMMIT_FAILED_${commitRes.status}`), { status: commitRes.status, detail: errTxt.slice(0, 300) });
    } catch (err) {
      await fetcher(`${fsBaseUrl(env)}:rollback`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${saToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ transaction: txId })
      }).catch(() => null);
      if (err?.status === 409 && err?.message === 'FS_TX_CONFLICT' && attempt + 1 < maxRetries) {
        lastErr = err;
        continue;
      }
      throw err;
    }
  }
  throw lastErr || Object.assign(new Error('FS_TX_RETRIES_EXHAUSTED'), { status: 409 });
}

const STAFF_IDENTITY_FAST_MAP_CACHE = new Map();
const STAFF_IDENTITY_FAST_MAP_TTL_MS = 60_000;

export function clearStaffIdentityFastMapCacheForTest() {
  STAFF_IDENTITY_FAST_MAP_CACHE.clear();
}

export async function loadStaffIdentityFastMap(env, saToken, fetcher = fetch, { bypassCache = false } = {}) {
  const projectId = getProjectId(env);
  const now = Date.now();
  if (!bypassCache) {
    const cached = STAFF_IDENTITY_FAST_MAP_CACHE.get(projectId);
    if (cached && cached.expMs > now) {
      return cached.map;
    }
  }
  const doc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, STAFF_IDENTITY_FAST_MAP_DOC_ID, fetcher).catch(() => null);
  const data = doc?.data && typeof doc.data === 'object' ? doc.data : null;
  const normalized = data
    ? {
        version: Number(data.version) || 1,
        updatedAt: String(data.updatedAt || ''),
        byEmail: data.byEmail && typeof data.byEmail === 'object' ? data.byEmail : {},
        byUid: data.byUid && typeof data.byUid === 'object' ? data.byUid : {}
      }
    : null;
  STAFF_IDENTITY_FAST_MAP_CACHE.set(projectId, { map: normalized, expMs: now + STAFF_IDENTITY_FAST_MAP_TTL_MS });
  return normalized;
}

function buildNormalizedOpsSystemConfig(d = {}, env = {}) {
  const hasOauthMasterKey = Boolean(String(env?.OPS_OAUTH_MASTER_KEY || '').trim());
  const rawGmailMode = String(d.gmailSendMode || env?.OPS_GMAIL_SEND_MODE || 'preview_only').trim();
  const activeDataEnv = d.activeDataEnv === 'live' ? 'live' : 'pilot';
  // Pilot Firewall layer 3: pilot env can NEVER be in 'live' gmail send mode; missing master key forces preview_only
  let gmailSendMode = rawGmailMode;
  if (!hasOauthMasterKey) {
    gmailSendMode = 'preview_only';
  } else if (activeDataEnv === 'pilot' && gmailSendMode === 'live') {
    gmailSendMode = 'preview_only';
  }
  const phanQuyenLiveSyncApproved = d.phanQuyenLiveSyncApproved === true && !PHAN_QUYEN_LIVE_SYNC_DEFAULT_LOCKED
    ? true
    : d.phanQuyenLiveSyncApproved === true;
  const liveSafetyGates = resolveLiveSafetyGates(d, activeDataEnv);
  return {
    activeDataEnv,
    allowLiveQuoteShare: d.allowLiveQuoteShare !== false,
    supplierSyncLiveApproved: d.supplierSyncLiveApproved === true,
    phanQuyenLiveSyncApproved,
    phanQuyenLiveSyncLocked: !phanQuyenLiveSyncApproved,
    tingeeAutoReceiptLiveEnabled: d.tingeeAutoReceiptLiveEnabled === true || d.financeLiveConfig?.tingeeAutoReceiptLiveEnabled === true,
    mbAutoReceiptLiveEnabled: d.mbAutoReceiptLiveEnabled === true || d.financeLiveConfig?.mbAutoReceiptLiveEnabled === true,
    crmEnabledLive: d.crmEnabledLive === true,
    crmEnabledEffective: activeDataEnv === 'pilot' || d.crmEnabledLive === true,
    ...liveSafetyGates,
    liveSafetyGates,
    gmailSendMode,
    counterMode: activeDataEnv === 'live' && d.counterMode === 'live_locked' ? 'live_locked' : 'pilot_seeded',
    liveAccountingStartDate: String(d.liveAccountingStartDate || '2027-01-01').slice(0, 10),
    uncDriver: String(env?.OPS_UNC_DRIVER || d.uncDriver || 'gdrive_gas_private'),
    pilotEmailAllowlist: String(env?.OPS_PILOT_EMAIL_ALLOWLIST || d.pilotEmailAllowlist || '')
      .split(/[,;]/).map((x) => x.trim().toLowerCase()).filter(Boolean),
    hasOauthMasterKey,
    hasGoogleOauthClient: Boolean(env?.GOOGLE_OAUTH_CLIENT_ID && env?.GOOGLE_OAUTH_CLIENT_SECRET),
    hasUncWebhookSecret: Boolean(String(env?.OPS_UNC_WEBHOOK_SECRET || '').trim()),
    financeLiveConfig: d.financeLiveConfig && typeof d.financeLiveConfig === 'object' ? d.financeLiveConfig : {
      voucherPrefixPt: 'PT',
      voucherPrefixPc: 'PC',
      bankAccounts: [],
      vatRuleConfigured: false,
      commissionRuleConfigured: false,
      lockApproverEmails: [SUPER_ADMIN_EMAIL],
      expenseCategories: []
    },
    goLiveVerifiedAt: d.goLiveVerifiedAt || ''
  };
}

/**
 * Strict Fail-Closed ops_system_config/default loader (T29-M02):
 * NEVER silently falls back to 'pilot' when Firestore read fails or times out!
 * Throws HTTP 503 CONFIG_UNAVAILABLE_FAIL_CLOSED so Pilot Persona / Interactive Test cannot bypass Live guard.
 */
export async function loadOpsSystemConfigStrict(env, saToken, fetcher = fetch) {
  let doc = null;
  try {
    doc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher);
  } catch (err) {
    throw Object.assign(
      new Error('Không thể đọc cấu hình môi trường hệ thống (Fail-Closed). Vui lòng thử lại.'),
      {
        status: 503,
        code: 'CONFIG_UNAVAILABLE_FAIL_CLOSED',
        cause: err
      }
    );
  }
  return buildNormalizedOpsSystemConfig(doc?.data || {}, env);
}

/**
 * Load ops_system_config/default with fail-safe pilot defaults.
 */
export async function loadOpsSystemConfig(env, saToken, fetcher = fetch) {
  const doc = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, 'default', fetcher).catch(() => null);
  return buildNormalizedOpsSystemConfig(doc?.data || {}, env);
}

/**
 * Resolve & verify authenticated internal staff actor for /api/ops-* endpoints.
 * CTVs and unauthenticated callers are ALWAYS rejected with 401/403.
 */
export async function resolveOpsActor(request, env, fetcher = fetch) {
  const authHdr = request.headers.get('Authorization') || '';
  if (!authHdr.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'AUTH_REQUIRED' };
  }
  const token = authHdr.slice(7).trim();
  const verified = await verifyFirebaseIdTokenEdge(token, getProjectId(env), fetcher);
  if (!verified || !verified.email) {
    return { ok: false, status: 401, error: 'INVALID_TOKEN' };
  }
  const email = verified.email.toLowerCase();
  const isFounderPair = FOUNDER_PAIR_EMAILS.includes(email);
  const isSuperAdmin = verified.isSuperAdmin === true || isFounderPair || email === SUPER_ADMIN_EMAIL || email === 'quycryparis@gmail.com';
  const saToken = await getSaToken(env, fetcher);
  const resolvedLockEnv = await resolveActiveDataEnvCachedEdge(env, fetcher).catch(() => 'pilot');
  const lockCheck = await assertNotLoginLockedEdge(
    env,
    { email, uid: verified.uid, iatSec: verified.iat, dataEnv: resolvedLockEnv, bypassCache: true, failClosed: true },
    fetcher
  );
  if (lockCheck.unavailable) {
    return {
      ok: false,
      status: 503,
      error: 'AUTH_LOCK_CHECK_UNAVAILABLE',
      message: lockCheck.reason
    };
  }
  if (lockCheck.locked) {
    // v6.11.97 (Mục 12): Only exempt legacy auto-revoke/sheet-sync locks for protected Founder pair emails;
    // NEVER bypass manual admin security locks, minIatSec revocation, or CTV per-doc locks.
    const isStaleAutoRevokeLock = Boolean(
      isFounderPair
      && isAutoRevokeProtectedEmail(email)
      && !lockCheck.ctvUid
      && /(?:auto[_ -]?revoke|auto[_ -]?lock|email_changed_keep_staff_id|ph[aâ]n\s*quy[eề]n|t[uự]\s*[dđ][oộ]ng\s*thu\s*h[oồ]i)/i.test(String(lockCheck.reason || ''))
    );
    if (!isStaleAutoRevokeLock) {
      return {
        ok: false,
        status: 403,
        error: 'ACCOUNT_LOGIN_LOCKED',
        message: lockCheck.reason,
        clearCookieHeader: lockCheck.clearCookieHeader
      };
    }
  }
  const adminDoc = await fsGetDoc(env, saToken, 'portal_admins', email, fetcher).catch(() => null);
  let rec = adminDoc?.data || null;

  // v6.11.97 (Mục 12): Founder Pair Unified Merge (NV001: book.timestravel@gmail.com <-> founder@timestravel.vn)
  // Always compare both Founder pair docs and pick the newer / CM-capable RBAC snapshot so CA..CM flags
  // stay 100% consistent across book.timestravel@gmail.com and founder@timestravel.vn (zero stale drift).
  if (isFounderPair) {
    const pairEmail = FOUNDER_PAIR_EMAILS.find((em) => em !== email) || '';
    const pairDoc = pairEmail
      ? await fsGetDoc(env, saToken, 'portal_admins', pairEmail, fetcher).catch(() => null)
      : null;
    const pairData = pairDoc?.data && typeof pairDoc.data === 'object' ? pairDoc.data : null;
    if (pairData) {
      const hasCheckboxSrc = (d) => Boolean(d && isCheckboxRbacSource(d.rbacSource));
      const hasCmMeta = (d) => Boolean(
        d?.hasLiveCmHeader === true
        || d?.permissions?.hasLiveCmHeader === true
        || Number(d?.rbacColumnCount || d?.permissions?.rbacColumnCount || 0) >= PHAN_QUYEN_91_COL_COUNT
        || d?.permissions?.col_CM !== undefined
        || d?.canCancelRefundOrder !== undefined
      );
      const parseSyncMs = (d) => {
        const raw = d?.rbacSyncedFromSheetAt || d?.syncedFromSheetAt || d?.updatedAt || '';
        const ms = raw ? Date.parse(String(raw)) : NaN;
        return Number.isFinite(ms) ? ms : 0;
      };
      const ownHasSrc = hasCheckboxSrc(rec);
      const pairHasSrc = hasCheckboxSrc(pairData);
      const ownHasCm = hasCmMeta(rec);
      const pairHasCm = hasCmMeta(pairData);
      const ownSyncMs = parseSyncMs(rec);
      const pairSyncMs = parseSyncMs(pairData);
      const pairWins = !rec
        || (!ownHasSrc && pairHasSrc)
        || (ownHasSrc === pairHasSrc && !ownHasCm && pairHasCm)
        || (ownHasSrc === pairHasSrc && ownHasCm === pairHasCm && pairSyncMs > ownSyncMs);
      if (pairWins) {
        const ownPerms = rec?.permissions && typeof rec.permissions === 'object' ? rec.permissions : {};
        const pairPerms = pairData.permissions && typeof pairData.permissions === 'object' ? pairData.permissions : {};
        rec = {
          ...(rec && typeof rec === 'object' ? rec : {}),
          ...pairData,
          ...(rec && typeof rec === 'object' && rec.uid ? { uid: rec.uid } : {}),
          email,
          linkedKlvEmail: pairEmail,
          staffId: pairData.staffId || rec?.staffId || 'NV001',
          permissions: { ...ownPerms, ...pairPerms }
        };
      } else if (rec && typeof rec === 'object') {
        rec = {
          ...rec,
          linkedKlvEmail: rec.linkedKlvEmail || pairEmail,
          staffId: rec.staffId || pairData.staffId || 'NV001'
        };
      }
    }
  }

  // v6.8.6 (#32): Pilot-only Accountant role for Lan Anh (dieuhanh.timestravel@gmail.com)
  // Lazy-loads ops_system_config/default ONLY for this specific email (0 extra subrequests for other users).
  // Strictly isolated to activeDataEnv === 'pilot'; NEVER writes to portal_admins; NEVER elevates on 'live'.
  let pilotScopedAccountant = false;
  if (!isSuperAdmin && email === PILOT_ONLY_ACCOUNTANT_EMAIL) {
    if (rec && rec.active === false) {
      return { ok: false, status: 403, error: 'OPS_FORBIDDEN' };
    }
    const sysCfgForLanAnh = await loadOpsSystemConfig(env, saToken, fetcher);
    if (sysCfgForLanAnh.activeDataEnv === 'pilot') {
      pilotScopedAccountant = true;
    } else if (!rec || rec.active === false) {
      return { ok: false, status: 403, error: 'OPS_FORBIDDEN' };
    }
  } else if (!isSuperAdmin && (!rec || rec.active === false)) {
    return { ok: false, status: 403, error: 'OPS_FORBIDDEN' };
  }

  if (pilotScopedAccountant) {
    const laPerms = { ...(rec?.permissions && typeof rec.permissions === 'object' ? rec.permissions : {}) };
    const laBranchRaw = sanitizeOpsText(rec?.branch || rec?.office || 'Trụ sở', 40);
    const laBranchCode = formatCanonicalBranchCode(rec?.branchCode || laBranchRaw) || 'HQ';
    const rawLaName = sanitizeOpsText(rec?.name || rec?.displayName || '', 80);
    const laName = rawLaName && !rawLaName.includes('@') ? rawLaName : 'Nguyễn Thị Lan Anh';
    const rawLaStaffId = sanitizeOpsText(rec?.staffId || '', 16).toUpperCase();
    const laStaffId = (rawLaStaffId && rawLaStaffId !== 'NV_PILOT_LA') ? rawLaStaffId : LAN_ANH_STAFF_ID;
    const laStableKey = sanitizeOpsText(rec?.stableKey || laStaffId, 80);
    const { hydratedFields: laAttendPayroll, hydratedPerms: laHydratedPerms } = hydrateAttendanceAndPayrollRbacFields(
      rec,
      laPerms,
      {
        staffId: laStaffId,
        email,
        branchCode: laBranchCode,
        active: true,
        isPilotFallbackLanAnh: true,
        isTaxAccountant: false
      }
    );
    return {
      ok: true,
      saToken,
      actor: {
        uid: verified.uid,
        email,
        name: laName,
        staffId: laStaffId,
        stableKey: laStableKey,
        rbacSource: String(rec?.rbacSource || ''),
        rbacSchemaVersion: String(rec?.rbacSchemaVersion || ''),
        staffRole: 'ops_accountant',
        pilotScopedRole: 'ops_accountant',
        branch: laBranchRaw,
        branchCode: laBranchCode,
        isSuperAdmin: false,
        isFounderViewer: false,
        isManager: false,
        isAccountant: true,
        isStrictAccountant: true,
        accountingSubrole: 'accountant_general',
        isGeneralAccountant: true,
        isPaymentAccountant: false,
        isTaxAccountant: false,
        isPersonaPreview: false,
        isPersonaReadOnly: false,
        canMutateFinanceVouchers: true,
        canCreateOutsideVoucher: true,
        canApprovePaymentVoucher: false,
        canDisburseApprovedPayment: false,
        canCreateDisbursementProposal: Boolean(laPerms.col_BY === true || laPerms.canCreateDisbursementProposal === true),
        canClassifyCashflow: Boolean(laPerms.col_BZ === true || laPerms.canClassifyCashflow === true),
        canLockCtvOrderLoyalty: laPerms.canLockCtvOrderLoyalty !== false,
        canResolveAccountingEditRequest: true,
        canSeeActualPaid: true,
        isProduct: false,
        isOperator: false,
        canViewAllBranches: true,
        canViewFinancialColumns: true,
        canLockOrder: true,
        canApproveCommission: true,
        canDeleteOrder: false,
        canViewStaff: false,
        canViewStaffSensitive: false,
        canCreateEditOrder: true,
        canRequestVat: true,
        canRequestVatInvoice: true,
        ...laAttendPayroll,
        pilotPersonaActive: '',
        permissions: { ...laHydratedPerms, ops_access: true, ops_orders: true, ops_finance: true, ops_commissions: true }
      }
    };
  }

  const perms = { ...(rec?.permissions && typeof rec.permissions === 'object' ? rec.permissions : {}) };
  let staffRole = isSuperAdmin ? 'super_admin' : String(rec?.staffRole || rec?.role || 'sales').toLowerCase();
  let staffIdUpper = sanitizeOpsText(rec?.staffId || (isSuperAdmin ? 'NV001' : ''), 16).toUpperCase();
  let fastMapEntry = null;

  // T29-M02: Lightweight staff_identity_fast_map lookup (60s isolate cache, <8KB, 0 portal_admins mutation)
  // Recovers NV005 Lan Anh on Live, uniquely identifies NV002 CEO, and maps NV006/NV007 when portal_admins lacks staffId.
  const shouldCheckFastMap = !isSuperAdmin && (
    !staffIdUpper
    || email === PILOT_ONLY_ACCOUNTANT_EMAIL
    || email === CEO_EMAIL
    || staffIdUpper === LAN_ANH_STAFF_ID
    || staffIdUpper === CEO_STAFF_ID
    || staffIdUpper === TAX_ACCOUNTANT_STAFF_ID
    || staffIdUpper === PAYMENT_ACCOUNTANT_STAFF_ID
  );
  if (shouldCheckFastMap) {
    const fastMap = await loadStaffIdentityFastMap(env, saToken, fetcher);
    if (fastMap) {
      fastMapEntry = fastMap.byEmail?.[email] || fastMap.byUid?.[verified.uid] || null;
      const mappedSid = sanitizeOpsText(fastMapEntry?.staffId || '', 16).toUpperCase();
      if (!staffIdUpper && mappedSid) {
        staffIdUpper = mappedSid;
      }
    }
    if (!staffIdUpper && email === PILOT_ONLY_ACCOUNTANT_EMAIL && rec && rec.active !== false && perms.revokeGeneralAccountant !== true) {
      staffIdUpper = LAN_ANH_STAFF_ID;
    }
    if (!staffIdUpper && email === CEO_EMAIL && rec && rec.active !== false && perms.revokeCeo !== true) {
      staffIdUpper = CEO_STAFF_ID;
    }
  }

  const fastStatusLower = String(fastMapEntry?.status || '').trim().toLowerCase();
  const isFastInactive = ['departed', 'inactive', 'paused', 'revoked', 'da nghi', 'đã nghỉ', 'tam nghi', 'tạm nghỉ'].includes(fastStatusLower);
  // v6.11.65 (Item #13): Hard split between Phuong Linh's 2 emails:
  //   - agm.timestravel@gmail.com (or agm.*): accountant_payment (isPaymentAccountant=true, canViewAllOrders=false)
  //   - ados@timestravel.vn: sales own-only (dataScope='own', isPaymentAccountant=false, isAccountant=false, isManager=false, canViewAllBranches=false, canViewAllOrders=false)
  const isPhuongLinhAdosEmail = !isSuperAdmin && email === 'ados@timestravel.vn';
  const isPhuongLinhAgmEmail = !isSuperAdmin && (email === 'agm.timestravel@gmail.com' || email.startsWith('agm.'));
  if (isPhuongLinhAdosEmail) {
    staffRole = 'sales';
    // v6.11.68: Strip any payment-only permissions from ados@timestravel.vn while keeping NV007 (no double commission)
    delete perms.col_BL;
    delete perms.ops_payment_only;
    delete perms.payment_only;
    delete perms.canManagePaymentUnc;
    if (!staffIdUpper) {
      staffIdUpper = PAYMENT_ACCOUNTANT_STAFF_ID;
    }
  } else if (isPhuongLinhAgmEmail) {
    staffRole = 'accountant_payment';
    if (!staffIdUpper) {
      staffIdUpper = PAYMENT_ACCOUNTANT_STAFF_ID;
    }
  }

  const isTaxAccountant = !isSuperAdmin && !isPhuongLinhAdosEmail && !isPhuongLinhAgmEmail && (
    staffRole === 'accountant_tax'
    || staffRole === 'ops_vat_only'
    || staffRole === 'vat_accountant'
    || (staffIdUpper === TAX_ACCOUNTANT_STAFF_ID && !isFastInactive)
    || perms.ops_vat_only === true
    || perms.col_BK === true
  );
  const isPaymentAccountant = !isSuperAdmin && !isTaxAccountant && !isPhuongLinhAdosEmail && (
    isPhuongLinhAgmEmail
    || staffRole === 'accountant_payment'
    || staffRole === 'ops_payment_only'
    || staffRole === 'payment_accountant'
    || (staffIdUpper === PAYMENT_ACCOUNTANT_STAFF_ID && !isFastInactive)
    || perms.ops_payment_only === true
    || perms.col_BL === true
  );
  const isActiveNv005 = Boolean(
    !isSuperAdmin
    && !isTaxAccountant
    && !isPaymentAccountant
    && !isPhuongLinhAdosEmail
    && !isFastInactive
    && perms.revokeGeneralAccountant !== true
    && (staffIdUpper === LAN_ANH_STAFF_ID || email === PILOT_ONLY_ACCOUNTANT_EMAIL)
  );
  const isCeo = Boolean(
    !isSuperAdmin
    && !isTaxAccountant
    && !isPaymentAccountant
    && !isPhuongLinhAdosEmail
    && !isActiveNv005
    && !isFastInactive
    && perms.revokeCeo !== true
    && (email === CEO_EMAIL || (staffIdUpper === CEO_STAFF_ID && !['founder', 'product', 'ops_product', 'operator', 'ops_operator'].includes(staffRole)))
  );
  const isExplicitNonAccountantRole = ['manager', 'ops_manager', 'agm', 'director', 'founder', 'team_lead', 'ceo'].includes(staffRole);
  if (isActiveNv005 && isExplicitNonAccountantRole) {
    staffRole = 'accountant_general';
  } else if (isCeo && staffRole !== 'ceo') {
    staffRole = 'ceo';
  }
  const isGeneralAccountant = !isSuperAdmin && !isTaxAccountant && !isPaymentAccountant && !isPhuongLinhAdosEmail && !isCeo && (
    isActiveNv005
    || staffRole === 'accountant'
    || staffRole === 'ops_accountant'
    || staffRole === 'accountant_general'
    || (staffIdUpper === LAN_ANH_STAFF_ID && !isExplicitNonAccountantRole)
    || perms.ops_finance === true
  );
  const accountingSubrole = isTaxAccountant
    ? 'accountant_tax'
    : (isPaymentAccountant ? 'accountant_payment' : (isGeneralAccountant ? 'accountant_general' : ''));
  const isRealAccountantStaff = isGeneralAccountant || isTaxAccountant || isPaymentAccountant;
  const isFounderViewer = isSuperAdmin || (staffRole === 'founder' && !isRealAccountantStaff && !isCeo);
  const isManager = !isPhuongLinhAdosEmail && !isPaymentAccountant && (
    isSuperAdmin || isCeo || ['manager', 'ops_manager', 'agm', 'director', 'founder', 'team_lead'].includes(staffRole)
  );
  const isAccountant = isSuperAdmin || isRealAccountantStaff;
  const isStrictAccountant = Boolean(isGeneralAccountant && !isSuperAdmin);
  const isProduct = isSuperAdmin || staffRole === 'product' || staffRole === 'ops_product' || perms.ops_suppliers === true || perms.edit_hotel_sync === true;
  const isOperator = !isPhuongLinhAdosEmail && !isPaymentAccountant && (
    isSuperAdmin || staffRole === 'operator' || staffRole === 'ops_operator' || perms.manage_requests === true
  );
  const canAccessOps = isSuperAdmin || isCeo || isManager || isAccountant || isProduct || isOperator || perms.ops_access === true || perms.ops_orders === true || Boolean(rec);

  if (!canAccessOps) {
    return { ok: false, status: 403, error: 'OPS_ACCESS_DENIED' };
  }

  const defaultBranchForActor = (isSuperAdmin || isCeo) ? 'Trụ sở' : 'Đà Nẵng';
  const branchRaw = sanitizeOpsText(rec?.branch || rec?.office || fastMapEntry?.branchCode || defaultBranchForActor, 40);
  const branchCode = formatCanonicalBranchCode(rec?.branchCode || fastMapEntry?.branchCode || branchRaw) || (isCeo ? 'HQ' : 'VPĐN');
  const canApproveCommission = isSuperAdmin || isGeneralAccountant || (!isTaxAccountant && !isPaymentAccountant && perms.ops_commissions === true);
  const canDeleteOrder = isSuperAdmin || staffRole === 'admin' || staffRole === 'founder' || (isGeneralAccountant && (perms.ops_commissions === true || perms.ops_delete_orders === true));
  const canViewStaff = isSuperAdmin || perms.ops_staff_view === true || staffRole === 'founder';
  const canViewStaffSensitive = isSuperAdmin || perms.ops_staff_sensitive === true;
  const canSeeActualPaid = Boolean(
    !isCeo
    && !isTaxAccountant
    && (
      isSuperAdmin
      || isGeneralAccountant
      || isPaymentAccountant
      || perms.canCreatePaymentVoucher === true
      || perms.canManagePaymentUnc === true
      || perms.canApproveDisbursement === true
    )
  );
  const canViewProfitAndCommission = Boolean(!isTaxAccountant && !isPaymentAccountant && (isSuperAdmin || isGeneralAccountant || isManager || isFounderViewer || isCeo || staffRole === 'sales'));
  const canViewNetCost = Boolean(!isTaxAccountant && (isSuperAdmin || isGeneralAccountant || isManager || isFounderViewer || isCeo || isOperator || isProduct || staffRole === 'sales'));
  const canCreateEditOrder = Boolean(
    isSuperAdmin
    || isPhuongLinhAdosEmail
    || perms.canCreateEditOrder === true
    || (perms.canCreateEditOrder !== false && (
      perms.ops_orders === true
      || staffRole === 'sales'
      || isManager
      || isOperator
      || isGeneralAccountant
    ))
  );
  const canRequestVat = Boolean(
    isSuperAdmin
    || isPhuongLinhAdosEmail
    || isGeneralAccountant
    || perms.canRequestVatInvoice === true
    || perms.canRequestVat === true
    || (perms.canRequestVatInvoice !== false && canCreateEditOrder)
  );
  const canIssueVat = Boolean(!isPhuongLinhAdosEmail && (isSuperAdmin || isTaxAccountant || isGeneralAccountant));
  const canExecutePayment = Boolean(!isPhuongLinhAdosEmail && (isSuperAdmin || isPaymentAccountant || isGeneralAccountant));
  const canApproveAdvance = Boolean(isSuperAdmin || isFounderViewer || isGeneralAccountant);
  const resolvedDataEnv = resolvedLockEnv === 'live' ? 'live' : 'pilot';
  const draftActorForUnifiedRbac = {
    email,
    staffId: staffIdUpper,
    staffRole,
    accountingSubrole,
    dataEnv: resolvedDataEnv,
    isSuperAdmin,
    isFounderViewer,
    isCeo,
    isGeneralAccountant,
    isTaxAccountant,
    isPaymentAccountant,
    permissions: perms
  };
  const canCreateOutsideVoucher = Boolean(isActiveNv005 || canActorCreateOutsideVoucher(draftActorForUnifiedRbac, { dataEnv: resolvedDataEnv }));
  const canApprovePaymentVoucher = canActorApproveOutsidePaymentVoucher(draftActorForUnifiedRbac);
  const canDisburseApprovedPayment = canActorDisburseApprovedPc(draftActorForUnifiedRbac);
  const canLockCtvOrderLoyalty = canActorLockCtvOrderLoyalty(draftActorForUnifiedRbac, { dataEnv: resolvedDataEnv });
  const dashboardMode = isSuperAdmin || isFounderViewer || isCeo
    ? 'founder'
    : (isGeneralAccountant ? 'accountant_general' : (isPaymentAccountant ? 'accountant_payment' : (isTaxAccountant ? 'accountant_tax' : (staffRole || 'sales'))));
  const orderListMode = isSuperAdmin || isFounderViewer
    ? 'founder'
    : (isCeo ? 'sales' : (isGeneralAccountant ? 'accountant_general' : (isPaymentAccountant ? 'accountant_payment' : (isTaxAccountant ? 'accountant_tax' : 'sales'))));

  const {
    hydratedFields: baseAttendPayrollFields,
    hydratedPerms: baseAttendPayrollPerms
  } = hydrateAttendanceAndPayrollRbacFields(rec, perms, {
    staffId: staffIdUpper,
    email,
    branchCode,
    active: rec ? rec.active !== false : true,
    isPilotFallbackLanAnh: false,
    isTaxAccountant
  });

  const hasBaseCm = Boolean(baseAttendPayrollFields.hasLiveCmHeader || baseAttendPayrollPerms.col_CM !== undefined);
  const baseActive = rec ? rec.active !== false : true;

  let actor = {
    uid: verified.uid,
    email,
    name: sanitizeOpsText(rec?.name || rec?.displayName || email.split('@')[0], 80),
    staffId: staffIdUpper,
    stableKey: String(rec?.stableKey || staffIdUpper || ''),
    staffRole,
    accountingSubrole,
    dashboardMode,
    orderListMode,
    isTaxAccountant,
    isPaymentAccountant,
    isGeneralAccountant,
    isCeo,
    branch: branchRaw,
    branchCode,
    isSuperAdmin,
    isFounderViewer,
    isManager,
    isAccountant,
    isStrictAccountant,
    isPersonaPreview: false,
    isPersonaReadOnly: false,
    isPilotInteractiveTest: false,
    pilotTestMode: '',
    canMutateFinanceVouchers: isStrictAccountant,
    canCreateOutsideVoucher,
    canApprovePaymentVoucher,
    canDisburseApprovedPayment,
    canCreateDisbursementProposal: Boolean(
      isSuperAdmin
      || perms.col_BY === true
      || perms.canCreateDisbursementProposal === true
    ),
    canClassifyCashflow: Boolean(
      isSuperAdmin
      || perms.col_BZ === true
      || perms.canClassifyCashflow === true
    ),
    canLockCtvOrderLoyalty,
    canResolveAccountingEditRequest: isStrictAccountant,
    canSeeActualPaid,
    canViewProfitAndCommission,
    canViewNetCost,
    canCreateEditOrder,
    canRequestVat,
    canRequestVatInvoice: canRequestVat,
    canIssueVat,
    canManagePaymentUnc: Boolean(!isPhuongLinhAdosEmail && (isSuperAdmin || isPaymentAccountant || perms.canManagePaymentUnc === true)),
    canExecutePayment,
    canApproveAdvance,
    isProduct,
    isOperator,
    dataScope: isPhuongLinhAdosEmail ? 'own' : String(rec?.dataScope || '').trim().toLowerCase(),
    canViewAllBranches: !isPhuongLinhAdosEmail && !isPaymentAccountant && (
      isSuperAdmin || isGeneralAccountant || isTaxAccountant || isCeo || staffRole === 'agm' || staffRole === 'director' || staffRole === 'founder'
    ),
    canViewAllOrders: !isPhuongLinhAdosEmail && !isPaymentAccountant && (
      isSuperAdmin || isGeneralAccountant || isTaxAccountant || isCeo || isFounderViewer || staffRole === 'agm' || staffRole === 'director'
    ),
    canViewFinancialColumns: !isTaxAccountant && !isPaymentAccountant && (isSuperAdmin || isGeneralAccountant || isManager || isCeo),
    canLockOrder: isSuperAdmin || isGeneralAccountant || (!isTaxAccountant && !isPaymentAccountant && !isCeo && (perms.canLockOrder === true || perms.ops_commissions === true || canApproveCommission)) || (isCeo && perms.canLockOrder === true),
    canApproveCommission,
    canApproveCancel: hasBaseCm
      ? Boolean(baseActive && baseAttendPayrollPerms.col_CM === true)
      : (isSuperAdmin || isGeneralAccountant || (!isTaxAccountant && !isPaymentAccountant && perms.canApproveCancel === true)),
    canRequestCancel: isSuperAdmin || perms.canRequestCancel !== false,
    canSendSupplierEmail: Boolean(
      isSuperAdmin
      || perms.canSendSupplierEmail === true
      || (perms.canSendSupplierEmail !== false && (isManager || isOperator || staffRole === 'sales') && isTimesCompanyDomainEmail(email))
    ),
    preferredSenderMailbox: String(rec?.preferredSenderMailbox || '').trim().toLowerCase(),
    canManageSuppliers: Boolean(isSuperAdmin || perms.canManageSuppliers === true || (isProduct && perms.canManageSuppliers !== false)),
    canUseAiGmail: Boolean(
      (isRealAccountantStaff || perms.canUseAiGmail === false)
        ? false
        : (isSuperAdmin || perms.canUseAiGmail === true || staffRole === 'it' || staffRole === 'admin')
    ),
    canDisbursePayment: Boolean(
      isPhuongLinhAdosEmail || isLanAnhInternalAccountant(email) || isTaxAccountant || isCeo
        ? false
        : (isPaymentAccountant || perms.canDisbursePayment === true || (isStrictAccountant && perms.canDisbursePayment !== false))
    ),
    canCollectReconcile: Boolean(isSuperAdmin || isGeneralAccountant || (!isTaxAccountant && !isPaymentAccountant && perms.canCollectReconcile === true)),
    isInternalAccountantNoDeposit: isLanAnhInternalAccountant({ email, title: rec?.title || rec?.position || '' }),
    canDeleteOrder,
    canAdminSoftDelete: Boolean(isSuperAdmin || staffRole === 'admin' || staffRole === 'founder' || perms.canAdminSoftDelete === true),
    canViewStaff,
    canViewStaffSensitive,
    canPilotTestVatIssue: false,
    canViewTechnicalAdmin: computeRealActorTechnicalAdmin({
      isSuperAdmin,
      staffRole,
      isRealAccountantStaff,
      isPersonaPreview: false
    }),
    ...baseAttendPayrollFields,
    pilotPersonaActive: '',
    permissions: baseAttendPayrollPerms
  };

  // v6.11.21 / v6.11.34: 1:1 Checkbox-driven RBAC hydration when portal_admins record was synced from 75/76-column PHÂN QUYỀN (A:BW / A:BX).
  // Tick => TRUE, Untick => FALSE immediately with ZERO legacy 11-role hardcoded override!
  if (rec && isCheckboxRbacSource(rec.rbacSource)) {
    const isFounderRoot75 = FOUNDER_PAIR_EMAILS.includes(email);
    const isProtected = isAutoRevokeProtectedEmail(email);
    if (!isFounderRoot75 && (rec.active === false || rec.loginLocked === true || perms.canLoginKlv === false)) {
      return {
        ok: false,
        status: 403,
        error: 'OPS_ACCESS_DENIED',
        message: 'Tài khoản đã bị thu hồi hoặc tạm ngưng quyền truy cập theo Sheet PHÂN QUYỀN.'
      };
    }
    const p75 = perms;
    const scope75 = isPhuongLinhAdosEmail ? 'own' : String(rec.dataScope || 'own').trim().toLowerCase();
    const layoutFold75 = String(rec.layoutRole || '').trim().toLowerCase();
    const isSuperAdmin75 = Boolean(
      isFounderRoot75
      || (isProtected && (layoutFold75.includes('quản trị tối cao') || layoutFold75.includes('quan tri toi cao')))
    );
    const isGen75 = !isSuperAdmin75 && !isPhuongLinhAdosEmail && !isPhuongLinhAgmEmail && Boolean(
      p75.canCreateReceiptVoucher === true
      || p75.canCreatePaymentVoucher === true
      || p75.canReconcileBank === true
      || p75.canManageSupplierFundDeposit === true
    );
    const isTax75 = !isSuperAdmin75 && !isPhuongLinhAdosEmail && !isPhuongLinhAgmEmail && !isGen75 && Boolean(
      p75.canManageVatInvoice === true && p75.canCreateEditOrder !== true
    );
    // v6.11.65 (Item #13): agm.timestravel@gmail.com (or agm.*) is ALWAYS accountant_payment;
    // ados@timestravel.vn is NEVER accountant_payment (always sales own-only).
    const isPay75 = !isSuperAdmin75 && !isGen75 && !isTax75 && !isPhuongLinhAdosEmail && Boolean(
      isPhuongLinhAgmEmail || p75.canManagePaymentUnc === true
    );
    const isProd75 = Boolean(
      p75.canCreateEditSupplier === true
      || p75.canEditPriceMapping === true
      || p75.canEditVisualMedia === true
      || p75.canManagePromoStopSales === true
      || p75.canManageRoomFundLandtour === true
      || p75.canWriteEditTour === true
      || p75.canManageCommitCatalog === true
    );
    const isOp75 = !isPhuongLinhAdosEmail && !isPay75 && Boolean(p75.canApproveCtvAssignSales === true || p75.canReceiveCtvRequestsCskh === true);
    const isCeo75 = !isSuperAdmin75 && !isPhuongLinhAdosEmail && !isPay75 && Boolean(
      isCeo
      || staffIdUpper === CEO_STAFF_ID
      || email === CEO_EMAIL
      || String(rec.title || '').trim().toLowerCase() === 'ceo'
    );
    const isMgr75 = !isPhuongLinhAdosEmail && !isPay75 && Boolean(isSuperAdmin75 || (!isCeo75 && (scope75 === 'all' || scope75 === 'branch')));
    const isAcc75 = Boolean(isGen75 || isTax75 || isPay75);
    const accSub75 = isTax75 ? 'accountant_tax' : (isPay75 ? 'accountant_payment' : (isGen75 ? 'accountant_general' : ''));
    const resolvedRole75 = isPhuongLinhAdosEmail
      ? 'sales'
      : (isPhuongLinhAgmEmail ? 'accountant_payment' : actor.staffRole);
    const resolvedStaffId75 = staffIdUpper
      || String(rec.staffId || '').toUpperCase()
      || ((isPhuongLinhAdosEmail || isPhuongLinhAgmEmail) ? PAYMENT_ACCOUNTANT_STAFF_ID : '');
    const active75 = rec.active !== false && rec.loginLocked !== true && p75.canLoginKlv !== false;
    const {
      hydratedFields: attendPayroll75,
      hydratedPerms: hydratedPerms75
    } = hydrateAttendanceAndPayrollRbacFields(rec, p75, {
      staffId: resolvedStaffId75,
      email,
      branchCode: formatCanonicalBranchCode(rec.branchCode || rec.branch || branchCode || ''),
      active: active75,
      isPilotFallbackLanAnh: false,
      isTaxAccountant: isTax75
    });
    const hasCm75 = Boolean(attendPayroll75.hasLiveCmHeader || hydratedPerms75.col_CM !== undefined);

    actor = {
      ...actor,
      rbacSource: rec.rbacSource,
      rbacSchemaVersion: String(rec.rbacSchemaVersion || ''),
      rbacColumnCount: Number(rec.rbacColumnCount || 0) || undefined,
      staffId: resolvedStaffId75,
      staffRole: resolvedRole75,
      stableKey: String(rec.stableKey || resolvedStaffId75 || ''),
      title: sanitizeOpsText(rec.title || '', 120),
      department: sanitizeOpsText(rec.department || '', 80),
      layoutRole: sanitizeOpsText(rec.layoutRole || '', 60),
      dataScope: scope75,
      accountingSubrole: accSub75,
      isSuperAdmin: isSuperAdmin75,
      isFounderViewer: isFounderRoot75,
      isCeo: isCeo75,
      orderListMode: isSuperAdmin75
        ? 'founder'
        : (isCeo75 ? 'sales' : (isGen75 ? 'accountant_general' : (isPay75 ? 'accountant_payment' : (isTax75 ? 'accountant_tax' : 'sales')))),
      // Strictly re-derive ALL legacy role/capability flags from 75/76-col checkboxes (ZERO stale role override!)
      isGeneralAccountant: isGen75,
      isTaxAccountant: isTax75,
      isPaymentAccountant: isPay75,
      isAccountant: isAcc75,
      isStrictAccountant: Boolean(isGen75 && !isSuperAdmin75),
      isManager: isMgr75,
      isProduct: isProd75,
      isOperator: isOp75,
      canViewAllBranches: !isPhuongLinhAdosEmail && !isPay75 && scope75 === 'all',
      canViewAllOrders: !isPhuongLinhAdosEmail && !isPay75 && Boolean(
        isSuperAdmin75 || isGen75 || isTax75 || isCeo75 || scope75 === 'all'
      ),
      canCreateEditOrder: Boolean(
        isSuperAdmin75
        || isPhuongLinhAdosEmail
        || p75.canCreateEditOrder === true
        || (p75.canCreateEditOrder !== false && (
          p75.ops_orders === true
          || (resolvedRole75 === 'sales' && !isAcc75)
        ))
      ),
      canSendSupplierEmail: p75.canSendSupplierEmail === true,
      preferredSenderMailbox: String(rec?.preferredSenderMailbox || actor.preferredSenderMailbox || '').trim().toLowerCase(),
      canCreateReceiptVoucher: p75.canCreateReceiptVoucher === true,
      canCreatePaymentVoucher: p75.canCreatePaymentVoucher === true,
      canCreateOutsideVoucher: Boolean(p75.canCreatePaymentVoucher === true || p75.canCreateReceiptVoucher === true),
      canMutateFinanceVouchers: Boolean(p75.canCreateReceiptVoucher === true || p75.canCreatePaymentVoucher === true || p75.canReconcileBank === true),
      canCollectReconcile: p75.canReconcileBank === true,
      canLockOrder: p75.canLockUnlockOrder === true,
      canApproveCancel: hasCm75
        ? Boolean(active75 && hydratedPerms75.col_CM === true)
        : Boolean(isSuperAdmin75 || p75.canLockUnlockOrder === true),
      canDeleteOrder: Boolean(isSuperAdmin75),
      canApproveCommission: p75.canApproveCommission === true,
      canExportReports: p75.canExportReports === true,
      canViewPersonalReports: p75.canViewPersonalReports === true,
      canViewFinancialColumns: Boolean(!isCeo75 && !isTax75 && !isPay75 && (isSuperAdmin75 || isGen75 || scope75 === 'all' || scope75 === 'branch')),
      // Thẻ 31 M01 [1.3] & Thẻ 34 M34.05: canSeeActualPaid ONLY for Founder / KTTH / KTTT with disburse rights (AO/BL/BT); NEVER Sales, Sales Manager, CEO or Tax Accountant!
      canSeeActualPaid: Boolean(
        !isCeo75
        && !isTax75
        && (
          isSuperAdmin75
          || isGen75
          || isPay75
          || p75.canCreatePaymentVoucher === true
          || p75.canManagePaymentUnc === true
          || p75.canApproveDisbursement === true
        )
      ),
      canViewProfitAndCommission: Boolean(!isTax75 && !isPay75 && (isSuperAdmin75 || isGen75 || p75.canApproveCommission === true || p75.canCreateEditOrder === true || p75.canViewPersonalReports === true)),
      canViewNetCost: Boolean(!isTax75 && (isSuperAdmin75 || isGen75 || p75.canCreateEditOrder === true || p75.canEditPriceMapping === true || p75.canManagePaymentUnc === true)),
      canEditVisualMedia: p75.canEditVisualMedia === true,
      canManagePromoStopSales: p75.canManagePromoStopSales === true,
      canManageRoomFundLandtour: p75.canManageRoomFundLandtour === true,
      canWriteEditTour: p75.canWriteEditTour === true,
      canEditPriceMapping: p75.canEditPriceMapping === true,
      canApproveCtvAssignSales: p75.canApproveCtvAssignSales === true,
      canUseAiGmail: p75.canUseBusinessAiGmail === true,
      canManageConnectionSecrets: false,
      canReceiveCtvRequestsCskh: p75.canReceiveCtvRequestsCskh === true,
      canViewDutySchedule: p75.canViewDutySchedule === true,
      canViewCtvVoucherReport: p75.canViewCtvVoucherReport === true,
      canManageCommitCatalog: p75.canManageCommitCatalog === true,
      canManageVatInvoice: !isPhuongLinhAdosEmail && p75.canManageVatInvoice === true,
      canIssueVat: !isPhuongLinhAdosEmail && p75.canManageVatInvoice === true,
      canRequestVatInvoice: Boolean(isPhuongLinhAdosEmail || p75.canRequestVatInvoice === true || p75.canRequestVat === true || isSuperAdmin75),
      canRequestVat: Boolean(isPhuongLinhAdosEmail || p75.canRequestVatInvoice === true || p75.canRequestVat === true || isSuperAdmin75),
      canCreateDisbursementProposal: Boolean(
        isSuperAdmin75
        || p75.canCreateDisbursementProposal === true
        || p75.col_BY === true
      ),
      canClassifyCashflow: Boolean(
        isSuperAdmin75
        || p75.canClassifyCashflow === true
        || p75.col_BZ === true
      ),
      canManagePaymentUnc: !isPhuongLinhAdosEmail && (isPhuongLinhAgmEmail || p75.canManagePaymentUnc === true),
      canExecutePayment: !isPhuongLinhAdosEmail && (isPhuongLinhAgmEmail || p75.canManagePaymentUnc === true),
      canDisbursePayment: !isPhuongLinhAdosEmail && (isPhuongLinhAgmEmail || p75.canManagePaymentUnc === true),
      canManageSupplierVouchers: p75.canManageSupplierVouchers === true,
      canManageSupplierCreditOffset: p75.canManageSupplierCreditOffset === true,
      canUsePersonalCrm: p75.canUsePersonalCrm === true,
      canReadCompanyCrm: p75.canReadCompanyCrm === true,
      canManageSupplierFundDeposit: p75.canManageSupplierFundDeposit === true,
      canCreateEditSupplier: p75.canCreateEditSupplier === true,
      canManageSuppliers: p75.canCreateEditSupplier === true,
      canManageDutySchedule: p75.canManageDutySchedule === true,
      canApproveDisbursement: p75.canApproveDisbursement === true,
      canApprovePaymentVoucher: p75.canApproveDisbursement === true,
      canManageCtvPromotions: p75.canManageCtvPromotions === true,
      canLockUnlockCtvPoints: p75.canLockUnlockCtvPoints === true,
      canLockCtvOrderLoyalty: p75.canLockUnlockCtvPoints === true,
      canManageMasterCrm: Boolean(p75.canManageMasterCrm === true && p75.canReadCompanyCrm === true),
      canViewStaff: Boolean(isSuperAdmin75 || isProtected || layoutFold75.includes('quản trị tối cao') || layoutFold75.includes('quan tri toi cao')),
      ...attendPayroll75,
      permissions: hydratedPerms75
    };
  }

  // v6.8.5 / v6.8.6 (#7, #28) & v6.9.3 (T23-M03, T23-M08, T23-M16) & v6.11.11 (T29-M02 Dual-Header Pilot Sandbox):
  // Fail-Closed strict config read whenever X-TT-Pilot-Persona OR X-TT-Pilot-Test-Mode is present.
  // STRICT NON-SPREAD ALLOWLIST: Persona preview NEVER inherits SuperAdmin flags or permissions!
  const rawPersona = readPilotPersonaHeader(request);
  const rawTestMode = readPilotTestModeHeader(request);
  if (rawPersona || rawTestMode) {
    if (!isSuperAdmin) {
      return { ok: false, status: 403, error: 'PILOT_PERSONA_FORBIDDEN' };
    }
    let sysCfg;
    try {
      sysCfg = await loadOpsSystemConfigStrict(env, saToken, fetcher);
    } catch (cfgErr) {
      return {
        ok: false,
        status: cfgErr?.status || 503,
        error: cfgErr?.code || 'CONFIG_UNAVAILABLE_FAIL_CLOSED',
        message: cfgErr?.message || 'Không thể xác minh cấu hình môi trường hệ thống (Fail-Closed).'
      };
    }
    if (sysCfg.activeDataEnv === 'live') {
      return { ok: false, status: 403, error: 'PILOT_PERSONA_DISABLED_ON_LIVE' };
    }
    if (rawTestMode && rawTestMode !== PILOT_TEST_MODES.INTERACTIVE && rawTestMode !== PILOT_TEST_MODES.PREVIEW) {
      return { ok: false, status: 400, error: 'INVALID_PILOT_TEST_MODE' };
    }
    if (!rawPersona) {
      return { ok: false, status: 400, error: 'INVALID_PILOT_PERSONA' };
    }
    if (!isAllowedPilotPersona(rawPersona)) {
      return { ok: false, status: 400, error: 'INVALID_PILOT_PERSONA' };
    }
    if (rawPersona === 'ctv') {
      return { ok: false, status: 403, error: 'OPS_FORBIDDEN', pilotPersonaActive: 'ctv' };
    }
    actor = hydrateStrictPersonaAttendancePayrollFields(buildStrictPersonaActor(actor, rawPersona, {
      activeDataEnv: sysCfg.activeDataEnv,
      pilotTestMode: rawTestMode
    }));
  }

  return {
    ok: true,
    saToken,
    actor
  };
}

export function isPilotPersonaReadOnly(actor) {
  if (!actor) return false;
  if (actor.isPilotInteractiveTest === true && actor.isPersonaReadOnly === false) {
    return false;
  }
  return Boolean(
    actor.isPersonaReadOnly === true
    || actor.pilotPersonaActive === 'accountant'
    || actor.pilotPersonaActive === 'accountant_general'
    || actor.pilotPersonaActive === 'accountant_tax'
    || actor.pilotPersonaActive === 'accountant_payment'
    || actor.pilotPersonaActive === 'founder'
    || actor.pilotPersonaActive === 'ceo'
  );
}

export function assertNotReadOnlyPersona(actor, corsHeaders = {}, opts = {}) {
  if (!isPilotPersonaReadOnly(actor)) return null;
  const errorCode = String(opts.errorCode || 'PERSONA_PREVIEW_READ_ONLY');
  const message = String(
    opts.message
    || 'Chế độ xem thử vai trò (Persona) chỉ cho phép xem giao diện, không trao quyền ghi/sửa/lập phiếu.'
  );
  return new Response(
    JSON.stringify({
      ok: false,
      error: errorCode,
      reason: 'PERSONA_PREVIEW_READ_ONLY',
      message
    }),
    {
      status: 403,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) }
    }
  );
}

export function canActorSeeActualPaid(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.canSeeActualPaid === false) return false;
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const sub = String(actor.accountingSubrole || '').trim().toLowerCase();
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  const isCeo = Boolean(actor.isCeo === true || role === 'ceo' || persona === 'ceo');
  const isTax = Boolean(
    actor.isTaxAccountant === true
    || sub === 'accountant_tax'
    || role === 'accountant_tax'
    || persona === 'accountant_tax'
  );
  if (isCeo || isTax) return false;
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  return Boolean(
    actor.canSeeActualPaid === true
    || actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isAccountant === true
    || actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || actor.isPaymentAccountant === true
    || sub === 'accountant_general'
    || sub === 'accountant_payment'
    || role === 'accountant_general'
    || role === 'accountant_payment'
    || role === 'ops_accountant'
    || role === 'accountant'
    || actor.canCreatePaymentVoucher === true
    || actor.canManagePaymentUnc === true
    || actor.canApproveDisbursement === true
    || perms.canCreatePaymentVoucher === true
    || perms.canManagePaymentUnc === true
    || perms.canApproveDisbursement === true
  );
}

export function canActorMutateVouchers(actor) {
  if (!actor || actor.isPersonaReadOnly || actor.isSuperAdmin || actor.isFounderViewer || actor.isCeo) return false;
  if (actor.pilotPersonaActive) {
    return Boolean(
      actor.isPilotInteractiveTest === true
      && actor.canMutateFinanceVouchers === true
      && actor.isStrictAccountant === true
    );
  }
  return Boolean(
    actor.canMutateFinanceVouchers === true
    && actor.isStrictAccountant === true
  );
}

export function resolveScopedRecordBranchCode(record, opts = {}) {
  if (!record || typeof record !== 'object') return '';
  const direct = formatCanonicalBranchCode(record.branchCode || record.branch || '');
  if (direct) return direct;
  const emailMap = opts && opts.staffBranchByEmail && typeof opts.staffBranchByEmail === 'object'
    ? opts.staffBranchByEmail
    : null;
  if (emailMap) {
    const ownerEmail = String(record.salesEmail || record.ownerEmail || record.createdByEmail || '').trim().toLowerCase();
    if (ownerEmail && emailMap[ownerEmail]) {
      return formatCanonicalBranchCode(emailMap[ownerEmail]);
    }
  }
  return '';
}

export function canActorViewScopedRecord(actor, record, opts = {}) {
  if (!actor || !record) return false;
  if (opts.allowDeleted !== true && (record.isDeleted === true || record.status === 'deleted')) return false;

  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const actorRole = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const actorSubrole = String(actor.accountingSubrole || '').trim().toLowerCase();
  const isAdosEmail = actorEmail === 'ados@timestravel.vn';
  const isPaymentOnlyActor = Boolean(
    actor.isSuperAdmin !== true
    && actor.isGeneralAccountant !== true
    && actor.isTaxAccountant !== true
    && (
      actor.isPaymentAccountant === true
      || actorRole === 'accountant_payment'
      || actorSubrole === 'accountant_payment'
      || actorEmail === 'agm.timestravel@gmail.com'
      || actorEmail.startsWith('agm.')
    )
  );

  // v6.11.65 (Item #13): Hard own-only isolation for ados@timestravel.vn across all scoped reads
  if (isAdosEmail && actor.isSuperAdmin !== true) {
    const ownerEmail = String(record.salesEmail || record.ownerEmail || record.createdByEmail || '').trim().toLowerCase();
    const actorUid = String(actor.uid || '').trim();
    const ownerUid = String(record.salesUid || record.ownerUid || record.createdByUid || '').trim();
    if (ownerEmail && ownerEmail === actorEmail) return true;
    if (actorUid && ownerUid && actorUid === ownerUid) return true;
    return false;
  }

  // v6.11.65 (Item #13): NEVER let blanket actor.isAccountant expose all Sales' orders to isPaymentAccountant!
  // Payment Accountant only sees authorized payment vouchers/disbursements or records explicitly assigned/owned.
  if (isPaymentOnlyActor) {
    if (opts.paymentOpsScope === true || opts.recordType === 'payment_voucher' || opts.recordType === 'disbursement_proposal') {
      return true;
    }
    const assignedEmail = String(record.paymentAssigneeEmail || record.assignedPaymentEmail || '').trim().toLowerCase();
    if (actorEmail && assignedEmail && assignedEmail === actorEmail) return true;
    const ownerEmail = String(record.salesEmail || record.ownerEmail || record.createdByEmail || '').trim().toLowerCase();
    return Boolean(actorEmail && ownerEmail && ownerEmail === actorEmail);
  }

  const canBroadAccountantView = Boolean(
    actor.isGeneralAccountant === true
    || actor.isTaxAccountant === true
    || (actor.isAccountant === true && actor.isPaymentAccountant !== true && actor.canViewAllOrders !== false)
  );
  // v6.11.97 (Mục 12): Under Checkbox RBAC, strictly enforce actor.dataScope (all / branch / own) —
  // NEVER let actor.isOperator (from AY/BA checkboxes) bypass dataScope !== 'all' to view other Sales' orders!
  if (isCheckboxRbacSource(actor.rbacSource)) {
    if (actor.isSuperAdmin || canBroadAccountantView) {
      return true;
    }
    const scope = String(actor.dataScope || 'own').trim().toLowerCase();
    if (scope === 'all') {
      return actor.canViewAllOrders !== false;
    }
    if (scope === 'branch') {
      const actorBranch = formatCanonicalBranchCode(actor.branchCode || actor.branch || '');
      const recordBranch = resolveScopedRecordBranchCode(record, opts);
      if (!actorBranch || !recordBranch) return false;
      return recordBranch === actorBranch;
    }
    if (!actorEmail) return false;
    const ownerEmail = String(record.salesEmail || record.ownerEmail || record.createdByEmail || '').trim().toLowerCase();
    const actorUid = String(actor.uid || '').trim();
    const ownerUid = String(record.salesUid || record.ownerUid || record.createdByUid || '').trim();
    if (ownerEmail && ownerEmail === actorEmail) return true;
    if (actorUid && ownerUid && actorUid === ownerUid) return true;
    return false;
  }
  if (actor.isSuperAdmin || canBroadAccountantView || (actor.canViewAllBranches && actor.canViewAllOrders !== false) || actor.isOperator) {
    return true;
  }
  if (actor.isManager) {
    const actorBranch = formatCanonicalBranchCode(actor.branchCode || actor.branch || '');
    const recordBranch = resolveScopedRecordBranchCode(record, opts);
    // FAIL-CLOSED (The 19 Pilot Fix A): NEVER allow a branch-scoped manager to view records with missing or mismatched branchCode.
    if (!actorBranch || !recordBranch) return false;
    return recordBranch === actorBranch;
  }
  if (!actorEmail) return false;
  const ownerEmail = String(record.salesEmail || record.ownerEmail || record.createdByEmail || '').trim().toLowerCase();
  return Boolean(ownerEmail && ownerEmail === actorEmail);
}

export function canActorViewOrder(actor, order, opts = {}) {
  return canActorViewScopedRecord(actor, order, opts);
}

export function buildOrderActivePtcHydration(orderDoc = {}, queriedPtcs = []) {
  const existing = Array.isArray(orderDoc?.activePendingPtcNos) ? orderDoc.activePendingPtcNos : [];
  const merged = new Set();
  for (const code of existing) {
    const c = String(code || '').trim().toUpperCase();
    if (/^PTC\d{3,}$/i.test(c)) merged.add(c);
  }
  const activeRecords = [];
  for (const v of (Array.isArray(queriedPtcs) ? queriedPtcs : [])) {
    if (!v || typeof v !== 'object') continue;
    const vt = String(v.voucherType || '').trim().toUpperCase();
    const st = String(v.status || '').trim().toLowerCase();
    const no = String(v.voucherNo || '').trim().toUpperCase();
    if (vt === 'PTC' && st !== 'voided' && st !== 'converted' && st !== 'cancelled' && st !== 'deleted') {
      if (no) merged.add(no);
      activeRecords.push(v);
    } else if (no && (st === 'voided' || st === 'converted' || st === 'cancelled' || st === 'deleted')) {
      merged.delete(no);
    }
  }
  return {
    activePendingPtcNos: Array.from(merged).sort().slice(0, 40),
    activeRecords
  };
}

export function stripActualPaidForActor(obj, actor) {
  if (!obj || typeof obj !== 'object') return obj;
  if (canActorSeeActualPaid(actor)) return obj;
  const clone = { ...obj };
  delete clone.actualPaid;
  if (typeof clone.confirmedAccountMask === 'number') {
    clone.confirmedAccountMask = clone.confirmedAccountMask & 7;
  }
  return clone;
}

/**
 * Thẻ 31 M01: Strip internal accountingNote & hasAccountingNote from any outbound/CTV/public object.
 */
export function stripAccountingNote(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map((item) => stripAccountingNote(item));
  const clone = { ...obj };
  delete clone.accountingNote;
  delete clone.hasAccountingNote;
  delete clone.accounting_note;
  delete clone.has_accounting_note;
  return clone;
}

/**
 * Thẻ 31 M01 / M07: Public / CTV order sanitizer — strictly removes accountingNote, hasAccountingNote,
 * internal notes, NET costs, actualPaid, profit, and commission fields.
 */
export function sanitizeOrderForPublicOrCtv(order) {
  if (!order || typeof order !== 'object') return order;
  const clone = stripAccountingNote(order);
  const forbiddenKeys = [
    'internalNote',
    'internalNotes',
    'totalNet',
    'totalPayable',
    'actualPaid',
    'orderProfit',
    'commissionAmount',
    'salesCommissionAmount',
    'companyRetainedAmount',
    'groupCommissionCostVnd',
    'opsAudit'
  ];
  for (const k of forbiddenKeys) {
    delete clone[k];
  }
  if (Array.isArray(clone.items)) {
    clone.items = clone.items.map((it) => {
      if (!it || typeof it !== 'object') return it;
      const cleanIt = stripAccountingNote(it);
      delete cleanIt.unitNet;
      delete cleanIt.netAmount;
      delete cleanIt.itemNetTotal;
      delete cleanIt.supplierNote;
      if (Array.isArray(cleanIt.roomLines)) {
        cleanIt.roomLines = cleanIt.roomLines.map((rl) => {
          if (!rl || typeof rl !== 'object') return rl;
          const cleanRl = { ...rl };
          delete cleanRl.unitNet;
          delete cleanRl.lineTotal;
          return cleanRl;
        });
      }
      if (Array.isArray(cleanIt.surcharges)) {
        cleanIt.surcharges = cleanIt.surcharges.map((sc) => {
          if (!sc || typeof sc !== 'object') return sc;
          const cleanSc = { ...sc };
          delete cleanSc.unitNet;
          delete cleanSc.lineTotal;
          return cleanSc;
        });
      }
      return cleanIt;
    });
  }
  return clone;
}

/**
 * Thẻ 31 M07: Ownership predicate separating own orders (NV007 / CEO / Sales) vs other Sales' orders.
 */
export function isOwnOrderForActor(actor, order) {
  if (!actor || !order || typeof actor !== 'object' || typeof order !== 'object') return false;
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const actorUid = String(actor.uid || '').trim();
  const actorStaffId = String(actor.staffId || '').trim().toUpperCase();
  const orderSalesEmail = String(order.salesEmail || '').trim().toLowerCase();
  const orderSalesUid = String(order.salesUid || '').trim();
  const orderSalesStaffId = String(order.salesStaffId || '').trim().toUpperCase();
  const orderCreatedBy = String(order.createdBy || order.createdByEmail || '').trim().toLowerCase();
  if (actorEmail && orderSalesEmail && actorEmail === orderSalesEmail) return true;
  if (actorUid && orderSalesUid && actorUid === orderSalesUid) return true;
  if (actorStaffId && orderSalesStaffId && actorStaffId === orderSalesStaffId) return true;
  if (!orderSalesEmail && !orderSalesUid && actorEmail && orderCreatedBy && actorEmail === orderCreatedBy) return true;
  return false;
}

/**
 * Thẻ 31 M07: Strict order edit guard without NV007 hardcode:
 * - SuperAdmin / Founder: allowed
 * - General Accountant (NV005): allowed (unlock/lock governance)
 * - Tax Accountant (NV006): NEVER edits order services
 * - Payment Accountant (NV007) & CEO (NV002): ONLY own orders (`isOwnOrderForActor`) when unlocked & permitted;
 *   NEVER cross-edits another Sales' order!
 * - 76-col checkbox RBAC: requires `canCreateEditOrder === true`, scoped by `dataScope` / ownership.
 */
export function canActorEditOrderStrict(actor, order) {
  if (!actor || !order || isPilotPersonaReadOnly(actor)) return false;
  if (order.isDeleted === true || order.status === 'deleted') return false;
  if (actor.isSuperAdmin === true) return true;

  const isGenAcc = Boolean(actor.isGeneralAccountant === true || actor.isStrictAccountant === true);
  if (order.isLocked === true) {
    return Boolean(isGenAcc || actor.canLockOrder === true || actor.permissions?.canLockUnlockOrder === true);
  }
  if (isGenAcc) return true;
  if (actor.isTaxAccountant === true) return false;

  const hasCreateEditFlag = Boolean(
    actor.canCreateEditOrder === true || actor.permissions?.canCreateEditOrder === true
  );
  const roleLower = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const isCeoActor = Boolean(actor.isCeo === true || roleLower === 'ceo');

  const isPayAccActor = Boolean(actor.isPaymentAccountant === true || roleLower === 'accountant_payment');
  // Payment Accountant (NV007): can edit ONLY own orders when G+AL (canCreateEditOrder) is granted
  if (isPayAccActor) {
    if (!hasCreateEditFlag) return false;
    return isOwnOrderForActor(actor, order);
  }

  // CEO: can edit ONLY own orders (never cross-edits another Sales' order)
  if (isCeoActor) {
    if (isCheckboxRbacSource(actor.rbacSource) && !hasCreateEditFlag) return false;
    return isOwnOrderForActor(actor, order);
  }

  if (isCheckboxRbacSource(actor.rbacSource)) {
    if (!hasCreateEditFlag) return false;
    const scope = String(actor.dataScope || 'own').trim().toLowerCase();
    if (scope === 'all') return true;
    if (scope === 'branch') {
      const actorBranch = formatCanonicalBranchCode(actor.branchCode || actor.branch || '');
      const orderBranch = formatCanonicalBranchCode(order.branchCode || order.branch || '');
      return Boolean(actorBranch && orderBranch && actorBranch === orderBranch);
    }
    return isOwnOrderForActor(actor, order);
  }

  if (actor.isManager || actor.canViewAllBranches) return true;
  return isOwnOrderForActor(actor, order);
}

/**
 * Thẻ 31 M07: Can actor view NET/Profit on a specific order?
 * - Payment Accountant (NV007) sees NET/Profit ONLY on their own orders (when canCreateEditOrder === true),
 *   NEVER on other Sales' orders!
 */
export function canActorViewOrderProfit(actor, order) {
  if (!actor || !order) return false;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true || actor.isGeneralAccountant === true) return true;
  if (actor.isTaxAccountant === true) return false;
  const roleLower = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  if (actor.isPaymentAccountant === true || roleLower === 'accountant_payment') {
    const hasCreateEditFlag = Boolean(actor.canCreateEditOrder === true || actor.permissions?.canCreateEditOrder === true);
    return Boolean(hasCreateEditFlag && isOwnOrderForActor(actor, order));
  }
  return Boolean(actor.canViewProfitAndCommission !== false);
}

export async function acquireOpsLeaseLockInTx(tx, env, lockKey, ownerEmail = '', ttlMs = 45_000) {
  const cleanKey = `lease_${cleanOpsDocId(String(lockKey || ''), 80)}`;
  const docName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, cleanKey);
  const snap = await tx.batchGet([docName]);
  const existing = snap.get(docName)?.data || null;
  const nowMs = Date.now();
  if (existing && Number(existing.expiresAtMs || 0) > nowMs && existing.released !== true) {
    return { acquired: false, lockId: cleanKey, holder: existing.ownerEmail || '', expiresAtMs: Number(existing.expiresAtMs) };
  }
  const expiresAtMs = nowMs + Math.max(5000, Math.min(120_000, Number(ttlMs) || 45_000));
  tx.set(OPS_COLLECTIONS.IDEMPOTENCY, cleanKey, {
    lockId: cleanKey,
    ownerEmail: String(ownerEmail || '').toLowerCase(),
    acquiredAt: new Date(nowMs).toISOString(),
    expiresAtMs,
    released: false
  });
  return { acquired: true, lockId: cleanKey, expiresAtMs };
}

export function canActorEditOrder(actor, order) {
  if (!actor || !order || isPilotPersonaReadOnly(actor)) return false;
  if (order.isDeleted === true || order.status === 'deleted') return false;
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  if (actorEmail === 'ados@timestravel.vn' && actor.isSuperAdmin !== true) {
    if (order.isLocked === true) return false;
    return String(order.salesEmail || '').toLowerCase() === actorEmail;
  }
  if (actor.isSuperAdmin || actor.isGeneralAccountant || (actor.isAccountant && !actor.isPaymentAccountant && !actor.isTaxAccountant)) return true;
  if (order.isLocked === true) return false;
  if (actor.isPaymentAccountant || actor.isTaxAccountant) {
    return String(order.salesEmail || '').toLowerCase() === actorEmail;
  }
  if (actor.isManager || (actor.canViewAllBranches && actor.canViewAllOrders !== false)) return true;
  return String(order.salesEmail || '').toLowerCase() === actorEmail;
}

export function canActorDeleteOrder(actor) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  return Boolean(actor.isSuperAdmin || actor.canAdminSoftDelete === true || actor.canDeleteOrder === true);
}

export function assertActorPermissionOr403(actor, permKey, corsHeaders = {}, message = '') {
  if (!actor) {
    return new Response(JSON.stringify({ ok: false, error: 'AUTH_REQUIRED' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) }
    });
  }
  const isNonBypassable = NON_BYPASSABLE_STRICT_PERM_KEYS.has(String(permKey || ''));
  const hasPerm = isNonBypassable
    ? (actor.isPersonaReadOnly !== true && (actor[permKey] === true || actor.permissions?.[permKey] === true))
    : (actor.isSuperAdmin === true || actor[permKey] === true || actor.permissions?.[permKey] === true);
  if (hasPerm) return null;
  return new Response(
    JSON.stringify({
      ok: false,
      error: 'RBAC_PERMISSIONS_UPDATED',
      missingPermission: String(permKey || ''),
      preserveDraft: true,
      message: message || 'Quyền tài khoản của bạn đã thay đổi hoặc chưa được cấp thao tác này. Nháp đang nhập vẫn được giữ an toàn.'
    }),
    {
      status: 403,
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...(corsHeaders || {}) }
    }
  );
}

export function writeDeterministicNotificationInTx(tx, {
  dataEnv = 'pilot',
  eventId,
  recipientKey,
  eventType,
  targetEmail = '',
  targetRole = '',
  audience = 'internal',
  internalOnly = true,
  orderCode = '',
  requestId = '',
  commentId = '',
  channel = '',
  title = '',
  message = '',
  linkUrl = '',
  branchCode = '',
  actor = null,
  recipientActor = null,
  nowIso = new Date().toISOString()
} = {}) {
  const normType = String(eventType || 'generic').trim().toLowerCase();
  const isDepositLike = normType === 'deposit_reminder' || normType === 'payment_reminder';
  if (isDepositLike) {
    const checkTarget = recipientActor || { email: targetEmail, staffRole: targetRole };
    if (!canReceiveDepositReminder(checkTarget) && targetRole !== 'payment_accountant') {
      return null;
    }
  }
  if (normType === 'qr_auto_match' && isLanAnhInternalAccountant(targetEmail)) {
    return null;
  }
  const notificationId = buildDeterministicNotificationId(eventId, recipientKey || targetEmail || targetRole, normType);
  const doc = {
    notificationId,
    dataEnv,
    eventId: sanitizeOpsText(eventId || '', 64),
    type: sanitizeOpsText(normType, 48),
    kind: sanitizeOpsText(normType, 48),
    audience: audience === 'ctv' ? 'ctv' : 'internal',
    internalOnly: audience === 'ctv' ? false : internalOnly !== false,
    orderCode: sanitizeOpsText(orderCode || '', 48),
    requestId: sanitizeOpsText(requestId || '', 64),
    commentId: sanitizeOpsText(commentId || '', 64),
    channel: sanitizeOpsText(channel || '', 24),
    title: sanitizeOpsText(title || '', 140),
    message: sanitizeOpsText(message || '', 320),
    targetEmail: String(targetEmail || '').trim().toLowerCase(),
    targetRole: String(targetRole || '').trim().toLowerCase(),
    branchCode: sanitizeOpsText(branchCode || '', 16),
    actorEmail: String(actor?.email || '').trim().toLowerCase(),
    actorName: sanitizeOpsText(actor?.name || actor?.email || '', 80),
    isRead: false,
    readBy: [],
    linkUrl: sanitizeOpsText(linkUrl || (orderCode ? `/KLV?order=${encodeURIComponent(orderCode)}` : ''), 240),
    createdAt: nowIso
  };
  tx.set(OPS_COLLECTIONS.NOTIFICATIONS, notificationId, doc);
  return doc;
}

export { normalizeNotificationThresholds };

/**
 * 3-Layer Pilot Firewall enforcement.
 */
export function enforcePilotFirewall(dataEnv, actionKind) {
  if (String(dataEnv || 'pilot') !== 'pilot') return;
  const blocked = new Set(['write_live_portal_orders', 'consume_live_voucher', 'credit_live_loyalty', 'send_live_gmail']);
  if (blocked.has(actionKind)) {
    throw Object.assign(new Error(`PILOT_FIREWALL_BLOCKED:${actionKind}`), {
      status: 403,
      code: 'PILOT_FIREWALL_BLOCKED'
    });
  }
}

/**
 * Hard Order Lock enforcement (409 ORDER_LOCKED).
 */
export function enforceOrderNotLocked(order) {
  if (order && order.isLocked === true) {
    throw Object.assign(new Error('ORDER_LOCKED'), {
      status: 409,
      code: 'ORDER_LOCKED',
      message: 'Đơn hàng đã được Kế toán chốt hoa hồng & khóa sổ. Cần Kế toán có quyền Mở khóa mới được chỉnh sửa.'
    });
  }
}

/**
 * Append immutable audit log entry inside a transaction.
 */
export function appendOpsAuditInTx(tx, { actor, action, entityType, entityId, dataEnv = 'pilot', detail = {} } = {}) {
  const nowIso = new Date().toISOString();
  const rand = Math.random().toString(36).slice(2, 8);
  const logId = cleanOpsDocId(`${Date.now()}_${action}_${rand}`, 96);
  tx.set(OPS_COLLECTIONS.AUDIT_LOGS, logId, {
    logId,
    dataEnv,
    action: sanitizeOpsText(action, 64),
    entityType: sanitizeOpsText(entityType, 32),
    entityId: sanitizeOpsText(entityId, 64),
    actorEmail: actor?.email || '',
    actorName: actor?.name || '',
    actorRole: actor?.staffRole || '',
    detailJson: JSON.stringify(detail || {}).slice(0, 4000),
    createdAt: nowIso
  });
  return logId;
}

/**
 * Allocate next atomic sequential number inside a Firestore transaction.
 */
export async function nextOpsCounterInTx(tx, env, dataEnv, prefix, { defaultStart = 1001, padWidth = 0, formatFn = null } = {}) {
  const batch = await allocateCounterBatchInTx(tx, env, dataEnv, prefix, 1, { defaultStart, padWidth, formatFn });
  return batch[0];
}

/**
 * Unified canonical PC counter allocator (Thẻ 32 M07):
 *   - Uses single monotonic counter doc `${dataEnv}_${cleanPrefix}` (defaultStart: 1, padWidth: 4, NEVER resets yearly).
 *   - Formats PC0001..PC9999 -> PC10000 automatically when exceeding 9999.
 *   - Single tx.batchGet + tx.set for count >= 1 (0 extra subrequests).
 */
export async function allocateCanonicalPcBatchInTx(tx, env, dataEnv, prefixPc = 'PC', count = 1) {
  const cleanPrefix = String(prefixPc || 'PC')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8) || 'PC';
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n <= 0) return [];
  if (n === 1) {
    const single = await nextOpsCounterInTx(tx, env, dataEnv, cleanPrefix, { defaultStart: 1, padWidth: 4 });
    return [single];
  }
  return allocateCounterBatchInTx(tx, env, dataEnv, cleanPrefix, n, { defaultStart: 1, padWidth: 4 });
}

/**
 * Unified canonical DNC (Disbursement Proposal) counter allocator (Thẻ 32 M07):
 *   - Formats DNC0001..DNC9999 -> DNC10000 (defaultStart: 1, padWidth: 4, NEVER resets yearly).
 */
export async function allocateCanonicalDncInTx(tx, env, dataEnv, prefixDnc = 'DNC') {
  const cleanPrefix = String(prefixDnc || 'DNC')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8) || 'DNC';
  return nextOpsCounterInTx(tx, env, dataEnv, cleanPrefix, { defaultStart: 1, padWidth: 4 });
}

/**
 * Allocate N sequential counter codes in ONE single tx.batchGet + ONE tx.set (prevents 50-subrequest exhaustion).
 */
export async function allocateCounterBatchInTx(tx, env, dataEnv, prefix, count = 1, { defaultStart = 1001, padWidth = 0, formatFn = null } = {}) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n <= 0) return [];
  const counterId = `${dataEnv}_${prefix}`;
  const docName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
  const map = await tx.batchGet([docName]);
  const existing = map.get(docName);
  const cur = existing?.exists ? existing.data : {};
  const startNum = Math.max(1, Number(cur.startNumber) || defaultStart);
  const prevSeq = Number(cur.currentSeq);
  const firstSeq = Number.isFinite(prevSeq) && prevSeq >= startNum ? prevSeq + 1 : startNum;
  const lastSeq = firstSeq + n - 1;
  const nowIso = new Date().toISOString();
  tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
    counterId,
    dataEnv,
    prefix,
    startNumber: startNum,
    currentSeq: lastSeq,
    isLockedByAccountant: Boolean(cur.isLockedByAccountant),
    updatedAt: nowIso
  });
  const out = [];
  for (let seq = firstSeq; seq <= lastSeq; seq++) {
    if (typeof formatFn === 'function') {
      out.push(formatFn(seq, prefix));
    } else if (padWidth > 0) {
      out.push(`${prefix}${String(seq).padStart(padWidth, '0')}`);
    } else {
      out.push(`${prefix}${seq}`);
    }
  }
  return out;
}

/**
 * Allocate continuous monotonic short profile code (C0001..C9999..C10000, D0001.., K0001..).
 * Shared 1-ID contract across CTV Portal & Khu lam viec (#14). Never resets at new year.
 */
export async function allocateShortProfileCodeInTx(tx, env, dataEnv, profileType) {
  const normType = normalizeCustomerTypeV6812(profileType);
  const pfx = normType === 'CTV' ? 'PROFILE_C' : (normType === 'AGENCY' ? 'PROFILE_D' : 'PROFILE_K');
  const [code] = await allocateCounterBatchInTx(tx, env, dataEnv, pfx, 1, {
    defaultStart: 1,
    formatFn: (seq) => formatShortProfileCode(normType, seq)
  });
  return code;
}

/**
 * Check & claim an atomic idempotency key inside a Firestore transaction BEFORE incrementing any counter.
 */
export async function checkAndClaimIdempotencyInTx(tx, env, keyId, payloadBuilder = null) {
  const cleanKey = cleanOpsDocId(String(keyId || ''), 120);
  if (!cleanKey) {
    return { alreadyExists: false, keyId: '', record: null, commitClaim: () => {} };
  }
  const docName = fsDocName(env, OPS_COLLECTIONS.IDEMPOTENCY, cleanKey);
  const map = await tx.batchGet([docName]);
  const snap = map.get(docName);
  if (snap?.exists) {
    return {
      alreadyExists: true,
      keyId: cleanKey,
      record: snap.data || {},
      commitClaim: () => {}
    };
  }
  const commitClaim = (responseSnapshot = {}) => {
    const base = typeof payloadBuilder === 'function' ? (payloadBuilder(responseSnapshot) || {}) : {};
    tx.set(OPS_COLLECTIONS.IDEMPOTENCY, cleanKey, {
      idempotencyKey: cleanKey,
      ...base,
      responseSnapshotJson: JSON.stringify(responseSnapshot || {}).slice(0, 6000),
      createdAt: new Date().toISOString()
    });
  };
  return { alreadyExists: false, keyId: cleanKey, record: null, commitClaim };
}

/**
 * Allocate next zero-padded sequential code (KS0001..KHAC0001, NV001..NV1000, CTV0001, KH0001).
 */
export async function allocatePaddedCounterInTx(
  tx,
  env,
  dataEnv,
  prefix,
  { minDigits = 4, defaultStart = 1, globalScope = false, scopeKey = '' } = {}
) {
  const cleanPrefix = String(prefix || '').trim().toUpperCase();
  const counterId = scopeKey || `${globalScope ? 'global' : dataEnv}_${cleanPrefix}`;
  const docName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
  const map = await tx.batchGet([docName]);
  const existing = map.get(docName);
  const cur = existing?.exists ? existing.data : {};
  const startNum = Math.max(1, Number(cur.startNumber) || defaultStart);
  const prevSeq = Number(cur.currentSeq);
  const nextSeq = Number.isFinite(prevSeq) && prevSeq >= startNum ? prevSeq + 1 : startNum;
  const nowIso = new Date().toISOString();
  tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
    counterId,
    dataEnv: globalScope ? 'global' : dataEnv,
    prefix: cleanPrefix,
    startNumber: startNum,
    currentSeq: nextSeq,
    isLockedByAccountant: Boolean(cur.isLockedByAccountant),
    updatedAt: nowIso
  });
  return `${cleanPrefix}${String(nextSeq).padStart(minDigits, '0')}`;
}

/**
 * Allocate next Booking orderCode (TIMESBK + STT >= 2 digits + YY in Vietnam GMT+7, reset 01 yearly).
 * Probes 3 windows x 10 candidates via tx.batchGet to skip any existing or soft-deleted orderCode.
 */
export async function allocateBookingOrderCodeInTx(tx, env, dataEnv, nowMs = Date.now()) {
  const { yy } = getVnDateParts(nowMs);
  const counterId = `${dataEnv}_TIMESBK_${yy}`;
  const counterName = fsDocName(env, OPS_COLLECTIONS.COUNTERS, counterId);
  const cMap = await tx.batchGet([counterName]);
  const existing = cMap.get(counterName);
  const cur = existing?.exists ? existing.data : {};
  const startNum = Math.max(1, Number(cur.startNumber) || 1);
  const prevSeq = Number(cur.currentSeq);
  let candidateStart = Number.isFinite(prevSeq) && prevSeq >= startNum ? prevSeq + 1 : startNum;

  let chosenSeq = null;
  let chosenCode = '';
  for (let windowIdx = 0; windowIdx < 3 && !chosenCode; windowIdx++) {
    const batchSeqs = [];
    const batchCodes = [];
    const docNames = [];
    for (let i = 0; i < 10; i++) {
      const seq = candidateStart + i;
      const code = formatBookingOrderCode(seq, yy);
      batchSeqs.push(seq);
      batchCodes.push(code);
      docNames.push(fsDocName(env, OPS_COLLECTIONS.ORDERS, code));
    }
    const snap = await tx.batchGet(docNames);
    for (let i = 0; i < docNames.length; i++) {
      const hit = snap.get(docNames[i]);
      if (!hit || hit.exists !== true) {
        chosenSeq = batchSeqs[i];
        chosenCode = batchCodes[i];
        break;
      }
    }
    candidateStart += 10;
  }

  if (!chosenCode) {
    throw Object.assign(new Error('BOOKING_CODE_ALLOCATION_EXHAUSTED'), { status: 409 });
  }

  const nowIso = new Date().toISOString();
  tx.set(OPS_COLLECTIONS.COUNTERS, counterId, {
    counterId,
    dataEnv,
    prefix: 'TIMESBK',
    yearSuffix: yy,
    startNumber: startNum,
    currentSeq: chosenSeq,
    isLockedByAccountant: Boolean(cur.isLockedByAccountant),
    updatedAt: nowIso
  });
  return chosenCode;
}

/**
 * Single-source-of-truth order + sharded ops_order_index sync inside a Firestore transaction.
 * Guarantees:
 *   - Immutable indexMonthShard & indexActiveBucket pinned on order creation
 *   - Auto-rollover _p1 -> _p2 when part reaches MAX_ORDERS_PER_SHARD_PART (1000)
 *   - Removing key from active bucket via updateMask when order is completed/cancelled AND locked
 *   - Updating ops_system_config/index_stamp for client cache invalidation
 */
export async function syncOrderAndIndexInTx(tx, env, orderObj, { isNew = false, prevOrder: explicitPrevOrder = undefined } = {}) {
  const dataEnv = orderObj.dataEnv === 'live' ? 'live' : 'pilot';
  const orderCode = String(orderObj.orderCode || '').trim().toUpperCase();
  if (!orderCode) throw new Error('MISSING_ORDER_CODE_FOR_SYNC');

  const nowIso = new Date().toISOString();
  const bookedTs = Date.parse(orderObj.bookedAt || orderObj.createdAt || nowIso);
  const vnBooked = getVnDateParts(Number.isFinite(bookedTs) ? bookedTs : Date.now());
  const bookedDate = /^\d{4}-\d{2}-\d{2}$/.test(String(orderObj.bookedDate || ''))
    ? String(orderObj.bookedDate).slice(0, 10)
    : vnBooked.isoDate;
  const ym = bookedDate.slice(0, 7).replace('-', '');
  const manifestId = `${dataEnv}_manifest`;
  const manifestName = fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, manifestId);

  let monthShard = orderObj.indexMonthShard || '';
  let activeBucket = orderObj.indexActiveBucket || `${dataEnv}_active_${hashOrderCode(orderCode)}`;

  // Thẻ 31 M09: Always bundle orderDocName & nextLinkDocName into the same tx.batchGet(toRead)
  // even when isNew === true -> 0 extra HTTP subrequests & 100% idempotent CRM delta on network retries!
  const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
  const nextLinkDocName = resolveOrderCrmLinkDocName({ ...orderObj, dataEnv }, env);

  const toRead = [manifestName, fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, activeBucket)];
  if (monthShard) toRead.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, monthShard));
  if (explicitPrevOrder === undefined) toRead.push(orderDocName);
  if (nextLinkDocName) toRead.push(nextLinkDocName);
  const snapMap = await tx.batchGet(Array.from(new Set(toRead)));

  const prevOrder = explicitPrevOrder !== undefined
    ? explicitPrevOrder
    : (snapMap.get(orderDocName)?.exists ? snapMap.get(orderDocName).data : null);

  const manifestDoc = snapMap.get(manifestName)?.data || { dataEnv, monthParts: {}, totalOrders: 0 };
  const monthParts = { ...(manifestDoc.monthParts && typeof manifestDoc.monthParts === 'object' ? manifestDoc.monthParts : {}) };

  if (!monthShard) {
    let part = Math.max(1, Number(monthParts[ym]?.activePart) || 1);
    let count = Math.max(0, Number(monthParts[ym]?.activeCount) || 0);
    if (count >= OPS_CONSTANTS.MAX_ORDERS_PER_SHARD_PART) {
      part += 1;
      count = 0;
    }
    monthShard = `${dataEnv}_m_${ym}_p${part}`;
    monthParts[ym] = { activePart: part, activeCount: count + 1, totalParts: Math.max(part, Number(monthParts[ym]?.totalParts) || part) };
    // P0 Fix: read the computed monthShard before merging entries so existing orders in the same month are NEVER overwritten!
    const monthDocName = fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, monthShard);
    if (!snapMap.has(monthDocName)) {
      const extraMap = await tx.batchGet([monthDocName]);
      for (const [k, v] of extraMap.entries()) snapMap.set(k, v);
    }
  }

  const hasAccountingNote = Boolean(String(orderObj.accountingNote || '').trim());
  const finalOrder = {
    ...orderObj,
    orderCode,
    dataEnv,
    bookedDate,
    hasAccountingNote,
    indexMonthShard: monthShard,
    indexActiveBucket: activeBucket,
    updatedAt: nowIso
  };

  // 1. Write ops_orders/{orderCode}
  tx.set(OPS_COLLECTIONS.ORDERS, orderCode, finalOrder);

  // 2. Write compact stringValue entry into ops_order_index/{monthShard} (stores boolean hasAccountingNote ONLY, never raw accountingNote)
  const encodedEntry = encodeOrderIndexEntry(finalOrder);
  const existingMonthSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, monthShard));
  const existingMonthData = existingMonthSnap?.data || {};
  const monthEntries = { ...(existingMonthData.entries && typeof existingMonthData.entries === 'object' ? existingMonthData.entries : {}) };
  monthEntries[orderCode] = encodedEntry;
  tx.set(OPS_COLLECTIONS.ORDER_INDEX, monthShard, {
    shardId: monthShard,
    dataEnv,
    ym,
    count: Object.keys(monthEntries).length,
    entries: monthEntries,
    updatedAt: nowIso
  });

  // 3. Update active bucket: remove deleted orders immediately; remove closed & locked orders
  const activeSnap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, activeBucket));
  const activeData = activeSnap?.data || {};
  const activeEntries = { ...(activeData.entries && typeof activeData.entries === 'object' ? activeData.entries : {}) };
  const isDeleted = finalOrder.isDeleted === true || finalOrder.status === 'deleted';
  const isArchived = isDeleted || (finalOrder.isLocked === true && (
    finalOrder.status === OPS_ITEM_STATUSES.COMPLETED || finalOrder.status === OPS_ITEM_STATUSES.CANCELLED
  ));
  if (isArchived) {
    delete activeEntries[orderCode];
  } else {
    activeEntries[orderCode] = encodedEntry;
  }
  tx.set(OPS_COLLECTIONS.ORDER_INDEX, activeBucket, {
    shardId: activeBucket,
    dataEnv,
    count: Object.keys(activeEntries).length,
    entries: activeEntries,
    updatedAt: nowIso
  }, { updateMask: ['shardId', 'dataEnv', 'count', 'entries', 'updatedAt'] });

  // 4. Update manifest on new order
  if (isNew || !orderObj.indexMonthShard) {
    tx.set(OPS_COLLECTIONS.ORDER_INDEX, manifestId, {
      dataEnv,
      monthParts,
      totalOrders: Math.max(0, Number(manifestDoc.totalOrders) || 0) + 1,
      updatedAt: nowIso
    });
  }

  // 5. Bump index_stamp for client cache invalidation
  tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, 'index_stamp', {
    [`${dataEnv}Rev`]: Date.now(),
    updatedAt: nowIso
  }, { updateMask: [`${dataEnv}Rev`, 'updatedAt'] });

  // 6. Thẻ 31 M09: Atomic In-Tx CRM customer-sales link delta sync (0 extra subrequest on common path)
  if (prevOrder?.customerId || finalOrder.customerId) {
    await applyOrderDeltaToCustomerLinkInTx(tx, {
      prevOrder,
      nextOrder: finalOrder,
      env,
      nowIso,
      snapMap
    });
  }

  return finalOrder;
}

export const ALWAYS_FORBIDDEN_SHEET_IDS = Object.freeze([
  '1Va-ROpyY1vH_UizSIiF3dku5yeMfdjwllgJ4Sd93JEI',
  '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY'
]);

export const RECONCILE_2027_BRIDGE_SHEET_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';

export const FORBIDDEN_TEMPLATE_SHEET_IDS = Object.freeze([
  '1Va-ROpyY1vH_UizSIiF3dku5yeMfdjwllgJ4Sd93JEI',
  '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc',
  '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY'
]);

export function assertNotForbiddenTemplateSheet(sheetId, env = null) {
  const clean = String(sheetId || '').trim();
  if (!clean) return '';
  if (ALWAYS_FORBIDDEN_SHEET_IDS.includes(clean)) {
    throw Object.assign(new Error('FORBIDDEN_TEMPLATE_SHEET_WRITE'), { status: 403 });
  }
  if (clean === RECONCILE_2027_BRIDGE_SHEET_ID) {
    const allowedReconcileId = String(env?.RECONCILE_2027_SHEET_ID || '').trim();
    if (allowedReconcileId && allowedReconcileId === clean) {
      return clean;
    }
    throw Object.assign(new Error('FORBIDDEN_TEMPLATE_SHEET_WRITE'), { status: 403 });
  }
  if (FORBIDDEN_TEMPLATE_SHEET_IDS.includes(clean)) {
    throw Object.assign(new Error('FORBIDDEN_TEMPLATE_SHEET_WRITE'), { status: 403 });
  }
  return clean;
}

export function resolveReconcile2027SheetId(env = {}, config = {}) {
  const candidate = String(
    env?.RECONCILE_2027_SHEET_ID
    || config?.reconcile2027SheetId
    || config?.financeLiveConfig?.reconcile2027SheetId
    || ''
  ).trim();
  if (!candidate) return '';
  if (ALWAYS_FORBIDDEN_SHEET_IDS.includes(candidate)) {
    throw Object.assign(new Error('FORBIDDEN_TEMPLATE_SHEET_WRITE'), { status: 403 });
  }
  return candidate;
}

/**
 * v6.11.62 (Thẻ 35 M35.11 / M35.18): Fail-Closed preflight check for writing to the Reconcile 2027 Google Sheet.
 * Requires explicit `env.RECONCILE_2027_SHEET_ID` matching the target sheet and NEVER allows ALWAYS_FORBIDDEN_SHEET_IDS.
 */
export function resolveReconcile2027WritableSheetId(env = {}, config = {}, explicitSheetId = '') {
  const envSheetId = String(env?.RECONCILE_2027_SHEET_ID || '').trim();
  const candidate = String(explicitSheetId || envSheetId || resolveReconcile2027SheetId(env, config) || '').trim();
  if (!candidate) {
    return {
      ok: false,
      sheetId: '',
      errorCode: 'RECONCILE_2027_SHEET_ENV_UNCONFIGURED',
      message: 'Chua cau hinh bien moi truong RECONCILE_2027_SHEET_ID de dong bo 2 chieu Google Sheet.'
    };
  }
  try {
    const allowed = assertNotForbiddenTemplateSheet(candidate, env);
    return { ok: true, sheetId: allowed, errorCode: '', message: '' };
  } catch (err) {
    return {
      ok: false,
      sheetId: '',
      errorCode: err?.message || 'FORBIDDEN_TEMPLATE_SHEET_WRITE',
      message: 'Chua mo chot RECONCILE_2027_SHEET_ID tren moi truong Live hoac ma Google Sheet nam trong danh sach cam ghi.'
    };
  }
}

/**
 * v6.11.63 (M35.11 & M35.18): Pure connection diagnostics for the Reconcile 2027 2-way Google Sheet bridge.
 * Preserves 100% of resolveReconcile2027WritableSheetId Fail-Closed checks while surfacing exact
 * configuration source, public Service Account email (NEVER private key/token), and actionable Vietnamese steps.
 */
export function getReconcile2027ConnectionDiagnostics(env = {}, config = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {};
  const safeConfig = config && typeof config === 'object' ? config : {};
  const envSheetId = String(safeEnv.RECONCILE_2027_SHEET_ID || '').trim();
  const configSheetId = String(
    safeConfig.reconcile2027SheetId
    || safeConfig.financeLiveConfig?.reconcile2027SheetId
    || ''
  ).trim();
  const source = envSheetId ? 'env' : (configSheetId ? 'config' : 'missing');
  const sheetId = envSheetId || configSheetId || '';
  const expectedSheetId = RECONCILE_2027_BRIDGE_SHEET_ID;
  const serviceAccountEmail = String(safeEnv.FB_SA_CLIENT_EMAIL || '').trim();
  const writableCheck = resolveReconcile2027WritableSheetId(safeEnv, safeConfig);
  const configured = writableCheck.ok === true;
  const isAlwaysForbidden = Boolean(sheetId && ALWAYS_FORBIDDEN_SHEET_IDS.includes(sheetId));

  const missingSteps = [];
  if (!configured) {
    if (isAlwaysForbidden) {
      missingSteps.push(
        `Mã Google Sheet (${sheetId}) nằm trong danh sách file gốc/bảng giá cấm ghi (Fail-Closed). Bắt buộc đổi biến môi trường RECONCILE_2027_SHEET_ID thành ${expectedSheetId}.`
      );
    } else if (source === 'missing') {
      missingSteps.push(
        `Khai báo biến môi trường RECONCILE_2027_SHEET_ID=${expectedSheetId} trên Cloudflare Pages (Production) rồi triển khai lại.`
      );
    } else if (source === 'config') {
      missingSteps.push(
        `Đã có mã Sheet trong cấu hình Firestore nhưng chốt Fail-Closed vẫn đang khóa: cần khai báo thêm biến môi trường RECONCILE_2027_SHEET_ID=${expectedSheetId} trên Cloudflare Pages.`
      );
    } else {
      missingSteps.push(
        `Kiểm tra lại biến môi trường RECONCILE_2027_SHEET_ID trên Cloudflare Pages (khuyến nghị: ${expectedSheetId}).`
      );
    }
  }

  if (!serviceAccountEmail) {
    missingSteps.push(
      `Cấu hình biến môi trường FB_SA_CLIENT_EMAIL trên Cloudflare Pages và chia sẻ quyền Chỉnh sửa (Editor) file Google Sheet Đối soát 2027 (${expectedSheetId}) cho tài khoản dịch vụ đó.`
    );
  } else if (!configured) {
    missingSteps.push(
      `Đảm bảo file Google Sheet Đối soát 2027 (${expectedSheetId}) đã chia sẻ quyền Chỉnh sửa (Editor) cho tài khoản dịch vụ ${serviceAccountEmail} và có đủ các tab đối soát (Tổng hợp, Chi phí, Quỹ dự phòng).`
    );
  }

  return {
    configured,
    writable: configured,
    source,
    sheetId,
    expectedSheetId,
    matchesExpectedSheetId: Boolean(sheetId && sheetId === expectedSheetId),
    serviceAccountEmail,
    errorCode: configured ? '' : (writableCheck.errorCode || 'RECONCILE_2027_SHEET_ENV_UNCONFIGURED'),
    message: configured
      ? 'Đã cấu hình đầy đủ biến môi trường RECONCILE_2027_SHEET_ID và mở chốt đồng bộ 2 chiều.'
      : (writableCheck.message || 'Chưa cấu hình biến môi trường RECONCILE_2027_SHEET_ID để đồng bộ 2 chiều Google Sheet.'),
    missingSteps
  };
}

export function resolveSupplierMasterSheetId(env = {}, config = {}) {
  const fallbackSheetId = typeof config === 'string'
    ? config
    : config?.supplierMasterSheetId;
  const candidate = String(
    env?.SUPPLIER_MASTER_SHEET_ID
    || fallbackSheetId
    || ''
  ).trim();
  if (!candidate) return '';
  if (ALWAYS_FORBIDDEN_SHEET_IDS.includes(candidate)) {
    throw Object.assign(new Error('FORBIDDEN_TEMPLATE_SHEET_WRITE'), { status: 403 });
  }
  return assertNotForbiddenTemplateSheet(candidate, env);
}

export function resolveSalesExportRootFolderId(env = {}, config = {}) {
  return String(
    env?.OPS_SALES_EXPORT_ROOT_FOLDER_ID
    || config?.salesExportRootFolderId
    || env?.OPS_EXPORT_DRIVE_FOLDER_ID
    || ''
  ).trim();
}
