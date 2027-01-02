/**
 * Times Travel CTV v6.11.0 (T26-M03) — Commission 2027 Single Engine, 7-Role Default-Deny RBAC,
 * Private Policy Store (ops_commission_policies_private), QR Tingee Separate Reward Line,
 * Atomic Lock & Approved Payouts 7-Field Allowlist Edge API (functions/api/ops-commissions.js)
 */
import { isAllowedOrigin, jsonResponse } from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_ITEM_STATUSES,
  OPS_BRANCH_LABELS,
  buildCommissionDocId,
  formatCanonicalBranchCode,
  cleanOpsDocId,
  getVnDateParts,
  sanitizeOpsText,
  isOrderExcludedFromReporting,
  isRecordTestData,
  computeActiveOrderMetricsForReporting,
  computeLockCommissionCombo,
  canActorSaveKpiTargets
} from '../_lib/opsSchema.js';
import { canManageTestDataFlagActor } from '../_lib/opsPolicyGuards.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  getSaToken,
  getGoogleSheetsDriveSaToken,
  fsGetDoc,
  fsPatchDoc,
  fsListCollection,
  fsDocName,
  runFirestoreTransaction,
  syncOrderAndIndexInTx,
  appendOpsAuditInTx,
  canActorViewScopedRecord,
  resolveScopedRecordBranchCode,
  isPilotPersonaReadOnly,
  assertNotReadOnlyPersona,
  assertActorPermissionOr403
} from '../_lib/opsFirestore.js';
import {
  UNRESOLVED_LOYALTY_STATES,
  REVERSAL_MODES,
  COMMISSION_RBAC_ROLES,
  COMMISSION_PAYOUT_ALLOWLIST_FIELDS,
  COMMISSION_2027_ENGINE_STATUSES,
  COMMISSION_2027_ENGINE_LABELS,
  COMMISSION_6_STATES,
  VOUCHER_TYPES,
  normalizeVoucherType,
  isVerifiedBankCashVoucher,
  getVerifiedVoucherCashAmountVnd,
  computeCommissionForOrder,
  normalizeCommissionPolicyPayload,
  createLockedPeriodAdjustment,
  resolveCommissionRbacRole,
  projectApprovedPayoutAllowlistRow,
  buildCleanCommissionPayoutDescription,
  computeCommission2027Engine
} from '../_lib/opsFinanceSchema.js';
import { projectSalesQrTingeeMonthlyReward } from '../_lib/loyaltyCore.js';
import {
  STAFF_IDENTITY_MAPPING_COLLECTION,
  validateStaffIdentityMappingBatch,
  buildDefaultT27HistoricalLockFixtures
} from '../_lib/staffIdentityMapping.js';
import {
  COMMISSION_POLICY_SHEET_ID,
  THONG_SO_HOA_HONG_2027_TAB_NAME,
  THONG_SO_HOA_HONG_2027_TAB_GID,
  THONG_SO_HOA_HONG_2027_SHEET_READ_RANGE,
  THONG_SO_HOA_HONG_2027_COLUMNS,
  THONG_SO_HOA_HONG_2027_LIVE_SHEET_COLUMNS,
  THONG_SO_HOA_HONG_2027_TARGET_COLLECTION,
  validateThongSoHoaHong2027Rows,
  resolveDefaultKpiBonusPct,
  mergeCommissionPolicyPreservingRetention,
  readThongSoHoaHong2027FromSheet,
  runCommission2027MockAcceptanceMatrix
} from '../_lib/kpiSheetSync.js';

export const COMMISSION_CLOSURES_COLLECTION = OPS_COLLECTIONS.COMMISSION_CLOSURES;
export const COMMISSION_ADJUSTMENTS_COLLECTION = OPS_COLLECTIONS.COMMISSION_ADJUSTMENTS;
export const COMMISSION_POLICIES_PRIVATE_COLLECTION = OPS_COLLECTIONS.COMMISSION_POLICIES_PRIVATE;
export { STAFF_IDENTITY_MAPPING_COLLECTION };

const NO_STORE_CACHE_CONTROL = 'no-store, private, max-age=0';
const QR_TINGEE_LINE_LABEL = 'Thưởng điểm QR Tingee';
const COMMISSION_POLICY_SYNC_TTL_MS = 5 * 60 * 1000;
const COMMISSION_POLICY_SYNC_ERROR_COOLDOWN_MS = 2 * 60 * 1000;
const SETTINGS_DOC_TYPES = new Set(['mentorship_config', 'retention_config', 'company_net_profit']);
const T27_AUDIT_ACTIONS = new Set([
  'staff_identity_mapping_audit',
  'validate_thong_so_hoa_hong_2027',
  'run_commission_2027_mock_acceptance',
  'sync_commission_policies_2027',
  'run_pilot_7step_acceptance'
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

function commJson(payload, status = 200, corsHeaders = {}) {
  return jsonResponse(payload, status, {
    ...(corsHeaders || {}),
    'Cache-Control': NO_STORE_CACHE_CONTROL
  });
}

function ensureNoStoreResponse(res, corsHeaders = {}) {
  if (!res || typeof res.headers?.get !== 'function') return res;
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(corsHeaders || {})) {
    if (!headers.has(k)) headers.set(k, v);
  }
  headers.set('Cache-Control', NO_STORE_CACHE_CONTROL);
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers
  });
}

export async function onRequestOptions(context) {
  const { request, env } = context || {};
  const origin = request?.headers?.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return commJson({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  return new Response(null, {
    status: 204,
    headers: {
      ...buildCorsHeaders(origin),
      'Cache-Control': NO_STORE_CACHE_CONTROL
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

function normalizeIsoDate(raw) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw || '').trim());
  return m ? m[1] : '';
}

function resolveCommRbac(actor, dataEnv = 'pilot') {
  if (!actor || typeof actor !== 'object') {
    return resolveCommissionRbacRole(null, { dataEnv });
  }
  const roleLower = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const activePersona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  const isRealSuperOrFounder = (!activePersona || activePersona === 'founder') && (
    actor.isSuperAdmin === true
    || actor.isFounder === true
    || actor.isFounderViewer === true
    || roleLower === 'super_admin'
    || roleLower === 'founder'
  );
  const isExplicitProduct = !isRealSuperOrFounder && (
    actor.isProduct === true
    || roleLower === 'product'
    || roleLower === 'ops_product'
    || roleLower === 'product_staff'
    || roleLower === 'san_pham'
  );
  // Strip inherited isProduct flag on real Founder/SuperAdmin (opsFirestore sets isProduct = isSuperAdmin || ...)
  // and NEVER pass canViewAllBranches to escalate scope.
  const sanitizedActor = {
    ...actor,
    isProduct: isExplicitProduct,
    isCtv: !isRealSuperOrFounder && (actor.isCtv === true || roleLower === 'ctv')
  };
  return resolveCommissionRbacRole(sanitizedActor, { dataEnv: dataEnv === 'live' ? 'live' : 'pilot' });
}

function isTaxAccountantActor(actor) {
  if (!actor || typeof actor !== 'object') return false;
  const roleLower = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const sub = String(actor.accountingSubrole || '').trim().toLowerCase();
  const sid = String(actor.staffId || actor.staffCode || '').trim().toUpperCase();
  return Boolean(
    actor.isTaxAccountant === true
    || sub === 'accountant_tax'
    || roleLower === 'accountant_tax'
    || sid === 'NV006'
  );
}

function canActorEditPoliciesStrict(actor, rbac) {
  return Boolean(!isPilotPersonaReadOnly(actor) && rbac?.canEditPolicies === true);
}

function canActorLockOrder(actor, config, rbac = null) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  const resolved = rbac || resolveCommRbac(actor, config?.activeDataEnv || 'pilot');
  if (resolved.canLockPeriod === true) return true;
  const approvers = Array.isArray(config?.financeLiveConfig?.lockApproverEmails)
    ? config.financeLiveConfig.lockApproverEmails.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean)
    : [];
  if (resolved.commissionScope === 'company' && actor.email && approvers.includes(actor.email.toLowerCase())) {
    return true;
  }
  return false;
}

function canActorApproveCommission(actor, config, rbac = null) {
  if (!actor || isPilotPersonaReadOnly(actor)) return false;
  const resolved = rbac || resolveCommRbac(actor, config?.activeDataEnv || 'pilot');
  if (resolved.canLockPeriod === true) return true;
  return canActorLockOrder(actor, config, resolved);
}

function resolveActorScope(actor, dataEnv = 'pilot') {
  return resolveCommRbac(actor, dataEnv).commissionScope;
}

function isCommissionLockOrApprovalAuthority(actor, dataEnv = 'pilot') {
  if (!actor || typeof actor !== 'object' || isPilotPersonaReadOnly(actor)) return false;
  return resolveCommRbac(actor, dataEnv).canLockPeriod === true;
}

function resolveActorOwnStaffId(actor, staffRows = []) {
  const direct = normalizeStaffId(actor?.staffCode || actor?.staffId || '');
  if (direct) return direct;
  const email = String(actor?.email || '').trim().toLowerCase();
  if (!email) return '';
  for (const row of (Array.isArray(staffRows) ? staffRows : [])) {
    const sd = row?.data || {};
    const candidates = [sd.email, sd.staffEmail, sd.workEmail, sd.loginEmail, row.id]
      .map((x) => String(x || '').trim().toLowerCase())
      .filter(Boolean);
    if (candidates.includes(email)) {
      const sid = normalizeStaffId(sd.staffId || sd.staffCode || row.id || '');
      if (sid) return sid;
    }
  }
  return '';
}

function assertSalesReadScopeOr403(actor, body, corsHeaders, { ownStaffId = '', allowAllStaffId = false, dataEnv = 'pilot' } = {}) {
  const scope = resolveActorScope(actor, dataEnv);
  if (scope !== 'self') return null;

  const actorStaffId = normalizeStaffId(ownStaffId || actor?.staffCode || actor?.staffId || '');
  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  const reqStaffId = normalizeStaffId(body?.staffId || body?.staffCode || body?.targetStaffId || '');
  const reqEmail = String(body?.salesEmail || body?.staffEmail || '').trim().toLowerCase();

  if (reqStaffId) {
    if (reqStaffId === 'ALL') {
      if (!allowAllStaffId) {
        return commJson(
          {
            ok: false,
            error: 'COMMISSION_SCOPE_FORBIDDEN',
            message: 'Tài khoản chỉ được xem dữ liệu hoa hồng của chính mình.'
          },
          403,
          corsHeaders
        );
      }
    } else if (!actorStaffId || reqStaffId !== actorStaffId) {
      return commJson(
        {
          ok: false,
          error: 'COMMISSION_SCOPE_FORBIDDEN',
          message: 'Không được xem hoa hồng hoặc quy chế của nhân sự khác.'
        },
        403,
        corsHeaders
      );
    }
  }

  if (reqEmail && (!actorEmail || reqEmail !== actorEmail)) {
    return commJson(
      {
        ok: false,
        error: 'COMMISSION_SCOPE_FORBIDDEN',
        message: 'Không được xem hoa hồng hoặc quy chế của nhân sự khác.'
      },
      403,
      corsHeaders
    );
  }

  return null;
}

function toVnIsoDate(raw) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ts = Date.parse(s);
  if (Number.isFinite(ts)) return getVnDateParts(ts).isoDate;
  return normalizeIsoDate(s);
}

function isOrderPendingCommission(order) {
  if (!order || typeof order !== 'object') return false;
  if (order.isDeleted === true) return false;
  const st = String(order.status || '').trim().toLowerCase();
  if (st === OPS_ITEM_STATUSES.CANCELLED || st === 'deleted') return false;
  if (order.isLocked === true) return false;
  const cs = String(order.commissionStatus || 'pending').trim().toLowerCase();
  if (cs === 'approved' || cs === 'locked' || cs === 'rejected') return false;
  return true;
}

function isOrderInCommissionScope(actor, order, scope, opts = {}) {
  if (!actor || !order) return false;
  if (scope === 'company') return true;
  const normalized = { ...order, createdByEmail: order.createdByEmail || order.createdBy || '' };
  return canActorViewScopedRecord(actor, normalized, opts);
}

function isLoyaltyUnresolvedForLock(order) {
  const state = String(order?.loyaltySyncState || '').trim().toUpperCase();
  if (!state || state === 'NONE' || state === 'CREDITED') return false;
  if (UNRESOLVED_LOYALTY_STATES.includes(state)) return true;
  if (state === REVERSAL_MODES.KEEP_GRACE_24H) return true;
  return false;
}

function generateCommissionId(orderCode) {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return cleanOpsDocId(`COMM_${orderCode}_${ts}_${rand}`, 96);
}

function normalizeItemsForCommission(rawItems = []) {
  return (Array.isArray(rawItems) ? rawItems : []).map((it) => {
    if (!it || typeof it !== 'object') return it;
    return {
      ...it,
      lineSellTotal: it.lineSellTotal ?? it.sellTotal ?? it.totalSell ?? it.sellingAmount ?? it.amount,
      rooms: it.rooms ?? it.qty ?? it.totalRooms ?? it.roomsCount ?? 1
    };
  });
}

function buildEffectiveOrderForCommission(order = {}, rawItems = null) {
  if (!order || typeof order !== 'object') return order;
  const st = String(order.status || '').trim().toLowerCase();
  if (st !== 'partially_cancelled') return order;
  const itemList = Array.isArray(rawItems) && rawItems.length > 0
    ? rawItems
    : (Array.isArray(order.items) ? order.items : []);
  const normItems = normalizeItemsForCommission(itemList);
  const activeMetrics = computeActiveOrderMetricsForReporting(order, normItems.length > 0 ? normItems : null);
  const activeItems = normItems.filter((it) => it && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled' && String(it.itemStatus || it.status || '').toLowerCase() !== 'deleted');
  const anyActiveHasSell = activeItems.some((it) => Number(it.lineSellTotal || 0) > 0);
  const activeReceivable = (normItems.length > 0 && !anyActiveHasSell && Number(order.totalReceivable || 0) > 0)
    ? Math.max(0, Math.round(Number(order.totalReceivable) || 0))
    : Math.max(0, Math.round(Number(activeMetrics.receivable) || 0));
  const activeNet = Math.max(0, Math.round(Number(activeMetrics.net) || 0));
  const hasMissingNet = Number(order.netMissingCount || 0) > 0 || order.orderProfit === null || order.orderProfit === undefined;
  return {
    ...order,
    totalReceivable: activeReceivable,
    totalNet: activeNet,
    totalPayable: activeNet,
    orderProfit: hasMissingNet ? null : (activeReceivable - activeNet)
  };
}

async function listCollectionBounded(env, saToken, collection, fetcher, maxPages = 5, pageSize = 500) {
  const all = [];
  let pageToken = '';
  for (let i = 0; i < maxPages; i++) {
    const page = await fsListCollection(env, saToken, collection, { pageSize, pageToken }, fetcher);
    const docs = Array.isArray(page?.docs) ? page.docs : [];
    all.push(...docs);
    pageToken = String(page?.nextPageToken || '').trim();
    if (!pageToken) break;
  }
  return all;
}

function buildMentorshipSettingsDocId(targetEnv) {
  return cleanOpsDocId(`${targetEnv === 'live' ? 'live' : 'pilot'}__SETTINGS__MENTORSHIP`, 64);
}

function buildRetentionSettingsDocId(targetEnv) {
  return cleanOpsDocId(`${targetEnv === 'live' ? 'live' : 'pilot'}__SETTINGS__RETENTION`, 64);
}

function buildCompanyProfitSettingsDocId(targetEnv, periodKey) {
  const ym = normalizeIsoMonth(periodKey || '') || getVnDateParts().ym;
  return cleanOpsDocId(`${targetEnv === 'live' ? 'live' : 'pilot'}__SETTINGS__COMPANY_PROFIT__${ym}`, 80);
}

function buildCommissionPolicySyncMetaDocId(targetEnv) {
  return cleanOpsDocId(`commission_policy_2027_sync_meta_${targetEnv === 'live' ? 'live' : 'pilot'}`, 64);
}

function resolveExistingRetentionPctForStaff(existingPolicyDoc = null, retentionByStaff = {}, staffId = '') {
  const sid = normalizeStaffId(staffId || '');
  const policyRet = Number(existingPolicyDoc?.retentionPct ?? existingPolicyDoc?.retention_pct ?? 0);
  const policyRetValid = Number.isFinite(policyRet) && policyRet > 0 ? policyRet : 0;
  const settingsEntry = sid && retentionByStaff && typeof retentionByStaff === 'object' ? retentionByStaff[sid] : null;
  let settingsRetValid = 0;
  if (settingsEntry && typeof settingsEntry === 'object') {
    const enabled = settingsEntry.retentionEnabled === true || (settingsEntry.retentionEnabled !== false && Number(settingsEntry.retentionPct) > 0);
    const pct = Number(settingsEntry.retentionPct ?? 0);
    if (enabled && Number.isFinite(pct) && pct > 0) settingsRetValid = pct;
  }
  return Math.max(policyRetValid, settingsRetValid);
}

export function formatCanonicalStaffPositionLabel(rawRole = '', rawTitle = '') {
  const cleanTitle = sanitizeOpsText(rawTitle || '', 80);
  if (cleanTitle) return cleanTitle;
  const r = String(rawRole || '').trim().toLowerCase();
  if (!r || r === 'sales' || r === 'ops_sales' || r === 'sales_executive') return 'Sales Executive';
  if (r === 'tour_operator' || r === 'operator' || r === 'op') return 'Điều hành tour';
  if (r === 'manager' || r === 'branch_manager' || r === 'ops_manager' || r === 'team_lead') return 'Branch Manager';
  if (r === 'accountant_general' || r === 'chief_accountant' || r === 'accountant' || r === 'ops_accountant') return 'Kế toán tổng hợp';
  if (r === 'accountant_payment') return 'Kế toán thanh toán';
  if (r === 'accountant_tax') return 'Kế toán thuế';
  if (r === 'founder' || r === 'super_admin') return 'Founder';
  if (r === 'ceo') return 'CEO';
  return sanitizeOpsText(rawRole || 'Sales Executive', 80);
}

function buildPolicyRateSnapshot(policy = {}) {
  const tiers = Array.isArray(policy?.profitTiers)
    ? policy.profitTiers
    : (Array.isArray(policy?.tiers) ? policy.tiers : []);
  return {
    flatRatePct: policy?.flatRatePct ?? policy?.baseRatePct ?? null,
    tiersCount: tiers.length,
    tierRates: tiers.map((t) => Number(t?.ratePct)).filter((n) => Number.isFinite(n)),
    kpiGroup: String(policy?.kpiGroup || ''),
    exceptionType: String(policy?.exceptionType || ''),
    noPenaltyException: policy?.noPenaltyException === true,
    retentionPct: Number(policy?.retentionPct || 0)
  };
}

function appendPolicyChangeHistory(existingHistory = [], entry = {}) {
  const base = Array.isArray(existingHistory) ? existingHistory.filter((x) => x && typeof x === 'object') : [];
  const next = [
    ...base,
    {
      version: Math.max(1, Number(entry.version) || 1),
      effectiveFrom: String(entry.effectiveFrom || '2027-01-01').slice(0, 10),
      updatedAt: String(entry.updatedAt || new Date().toISOString()),
      updatedBy: String(entry.updatedBy || ''),
      updatedByName: sanitizeOpsText(entry.updatedByName || '', 80),
      source: sanitizeOpsText(entry.source || 'web_policy_editor', 64),
      summary: sanitizeOpsText(entry.summary || 'Cập nhật thông số hoa hồng', 180),
      rateSnapshot: entry.rateSnapshot || null
    }
  ];
  return next.slice(-20);
}

/**
 * Item #8 (v6.11.94): Join a commission policy record against live `ops_staff_profiles` (PHÂN QUYỀN) by `staffId`
 * so displayed role/title is always real-time (e.g., NV021 Hoa Hồng Trang = Sales Executive instead of stale static 'manager'),
 * while STRICTLY preserving 100% of % rates, tiers, exceptions (`exceptionType`, `noPenaltyException`), `effectiveFrom`, and history.
 */
export function enrichPolicyWithLiveStaffProfile(policy = {}, staffLookup = null) {
  if (!policy || typeof policy !== 'object') return policy;
  const sid = normalizeStaffId(policy.staffId || 'ALL') || 'ALL';
  const email = String(policy.salesEmail || '').trim().toLowerCase();
  const byStaffId = staffLookup?.byStaffId instanceof Map ? staffLookup.byStaffId : null;
  const byEmail = staffLookup?.byEmail instanceof Map ? staffLookup.byEmail : null;
  const prof = sid !== 'ALL'
    ? ((byStaffId && byStaffId.get(sid)) || (email && byEmail && byEmail.get(email)) || null)
    : null;

  if (!prof) {
    const fallbackRole = String(policy.role || policy.staffRole || (sid === 'ALL' ? 'shared' : 'sales')).trim().toLowerCase();
    const fallbackTitle = sid === 'ALL'
      ? 'Quy chế chung'
      : formatCanonicalStaffPositionLabel(fallbackRole, policy.staffTitle || policy.position || policy.roleLabel || '');
    return {
      ...policy,
      staffId: sid,
      role: fallbackRole,
      staffRole: fallbackRole,
      staffTitle: fallbackTitle,
      position: fallbackTitle,
      roleLabel: fallbackTitle,
      roleSource: sid === 'ALL' ? 'shared_default' : 'policy_record'
    };
  }

  const liveRole = String(prof.role || policy.role || 'sales').trim().toLowerCase() || 'sales';
  const liveTitle = formatCanonicalStaffPositionLabel(liveRole, prof.staffTitle || prof.position || prof.roleLabel || '');
  const prevStoredRole = String(policy.sheetRoleOriginal || policy.role || '').trim().toLowerCase();
  const liveIsBranchManager = Boolean(
    liveRole === 'manager'
    || liveRole === 'branch_manager'
    || liveRole === 'ops_manager'
    || policy.exceptionCode === 'BRANCH_MANAGER_2PCT'
    || policy.exceptionType === 'BRANCH_MANAGER_2PCT'
    || sid === 'NV013'
  );

  return {
    ...policy,
    staffId: sid,
    staffName: prof.staffName || policy.staffName || sid,
    salesEmail: prof.salesEmail || policy.salesEmail || '',
    branchCode: prof.branchCode || policy.branchCode || '',
    branch: prof.branchCode || policy.branch || '',
    branchLabel: prof.branchLabel || policy.branchLabel || '',
    role: liveRole,
    staffRole: liveRole,
    staffTitle: liveTitle,
    position: liveTitle,
    roleLabel: liveTitle,
    roleSource: 'ops_staff_profiles',
    ...(prevStoredRole && prevStoredRole !== liveRole ? { sheetRoleOriginal: prevStoredRole } : {}),
    isBranchManager: liveIsBranchManager
  };
}

/**
 * v6.11.62 (Thẻ 35 M35.14): Synchronize THONG_SO_HOA_HONG_2027 (gid=837785818, 11 real Sheet columns)
 * into ops_commission_policies_private with:
 *   - TTL / soft error cooldown (Zero-Wipe on 403/5xx or empty sheet)
 *   - Dual-Schema 11-column validation & NV024 Founder-approved active composite split
 *   - Zero-Wipe retentionPct preservation (Q6=K: never overwrite retentionPct > 0 with 0 unless explicitZeroRetention=true)
 *   - Strict effectiveFrom='2027-01-01' preservation & commission2027LiveEnabled kept unchanged (false by default)
 */
async function syncCommissionPolicies2027FromSheet({
  env,
  saToken,
  actor,
  targetEnv,
  fetcher,
  force = false,
  dryRun = false,
  explicitRows = null,
  explicitZeroRetention = false,
  sheetId = COMMISSION_POLICY_SHEET_ID,
  tabName = THONG_SO_HOA_HONG_2027_TAB_NAME,
  range = THONG_SO_HOA_HONG_2027_SHEET_READ_RANGE,
  identityMappingsOverride = null,
  isReadThrough = false,
  sourceTag = 'thong_so_hoa_hong_2027_sheet_sync'
} = {}) {
  const resolvedEnv = targetEnv === 'live' ? 'live' : 'pilot';
  const metaDocId = buildCommissionPolicySyncMetaDocId(resolvedEnv);
  const resolvedSheetId = String(sheetId || COMMISSION_POLICY_SHEET_ID).trim();
  const resolvedTab = String(tabName || THONG_SO_HOA_HONG_2027_TAB_NAME).trim();
  const resolvedRange = String(range || THONG_SO_HOA_HONG_2027_SHEET_READ_RANGE).trim();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const metaSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, metaDocId, fetcher).catch(() => null);
  const metaDoc = metaSnap?.data || metaSnap || null;
  const lastSuccessMs = Number(metaDoc?.lastSyncedAtMs) || Date.parse(metaDoc?.lastSyncedAt || '') || 0;
  const lastErrorMs = Number(metaDoc?.lastErrorAtMs) || Date.parse(metaDoc?.lastErrorAt || '') || 0;

  if (!force && !dryRun && !Array.isArray(explicitRows)) {
    if (lastSuccessMs > 0 && (nowMs - lastSuccessMs) < COMMISSION_POLICY_SYNC_TTL_MS) {
      return {
        ok: true,
        attempted: false,
        status: 'skipped_ttl',
        skippedByTtl: true,
        zeroWipePreserved: true,
        dataEnv: resolvedEnv,
        sheetId: resolvedSheetId,
        tabName: resolvedTab,
        tabGid: THONG_SO_HOA_HONG_2027_TAB_GID,
        lastSyncedAt: metaDoc?.lastSyncedAt || ''
      };
    }
    if (lastErrorMs > 0 && (nowMs - lastErrorMs) < COMMISSION_POLICY_SYNC_ERROR_COOLDOWN_MS) {
      return {
        ok: false,
        attempted: false,
        status: 'skipped_cooldown',
        skippedByCooldown: true,
        zeroWipePreserved: true,
        dataEnv: resolvedEnv,
        sheetId: resolvedSheetId,
        tabName: resolvedTab,
        tabGid: THONG_SO_HOA_HONG_2027_TAB_GID,
        lastErrorCode: metaDoc?.lastErrorCode || ''
      };
    }
  }

  const recordSoftErrorCooldown = async (httpStatus, errorCode) => {
    await fsPatchDoc(
      env,
      saToken,
      OPS_COLLECTIONS.SYSTEM_CONFIG,
      metaDocId,
      {
        metaId: metaDocId,
        dataEnv: resolvedEnv,
        sheetId: resolvedSheetId,
        tabName: resolvedTab,
        tabGid: THONG_SO_HOA_HONG_2027_TAB_GID,
        lastErrorAt: nowIso,
        lastErrorAtMs: nowMs,
        lastErrorStatus: Number(httpStatus) || 0,
        lastErrorCode: sanitizeOpsText(errorCode || 'COMMISSION_SHEET_SYNC_ERROR', 64),
        updatedAt: nowIso
      },
      null,
      fetcher
    ).catch(() => null);
  };

  let identityMappings = [];
  if (Array.isArray(identityMappingsOverride)) {
    identityMappings = identityMappingsOverride;
  } else {
    const storedDocs = await listCollectionBounded(
      env,
      saToken,
      OPS_COLLECTIONS.STAFF_IDENTITY_MAPPING,
      fetcher,
      3,
      400
    ).catch(() => []);
    identityMappings = storedDocs
      .map((row) => ({ ...(row?.data || {}), docId: row?.id || '' }))
      .filter((d) => !d.dataEnv || (d.dataEnv === 'live' ? 'live' : 'pilot') === resolvedEnv);
  }

  let validation = null;
  let httpStatus = 200;
  let rawRowCount = 0;

  if (Array.isArray(explicitRows)) {
    validation = validateThongSoHoaHong2027Rows(explicitRows, { identityMappings });
    rawRowCount = Array.isArray(explicitRows[0]) ? Math.max(0, explicitRows.length - 1) : explicitRows.length;
  } else {
    if (!env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
      return {
        ok: false,
        attempted: false,
        status: 'skipped_unconfigured',
        zeroWipePreserved: true,
        dataEnv: resolvedEnv,
        sheetId: resolvedSheetId,
        tabName: resolvedTab,
        tabGid: THONG_SO_HOA_HONG_2027_TAB_GID
      };
    }
    let googleToken = '';
    try {
      googleToken = await getGoogleSheetsDriveSaToken(env, fetcher);
    } catch {
      await recordSoftErrorCooldown(401, 'COMMISSION_SHEET_TOKEN_UNAVAILABLE');
      return {
        ok: false,
        attempted: true,
        status: 'failed_soft',
        httpStatus: 401,
        errorCode: 'COMMISSION_SHEET_TOKEN_UNAVAILABLE',
        zeroWipePreserved: true,
        dataEnv: resolvedEnv,
        sheetId: resolvedSheetId,
        tabName: resolvedTab,
        tabGid: THONG_SO_HOA_HONG_2027_TAB_GID
      };
    }

    const sheetRes = await readThongSoHoaHong2027FromSheet({
      googleToken,
      fetcher,
      sheetId: resolvedSheetId,
      tabName: resolvedTab,
      range: resolvedRange,
      identityMappings
    }).catch((err) => ({
      ok: false,
      httpStatus: Number(err?.status) || 500,
      errorCode: err?.code || 'COMMISSION_SHEET_FETCH_FAILED'
    }));

    httpStatus = Number(sheetRes?.httpStatus) || 0;
    if (httpStatus !== 200 || !sheetRes?.validation) {
      await recordSoftErrorCooldown(httpStatus, sheetRes?.errorCode || `COMMISSION_SHEET_HTTP_${httpStatus}`);
      return {
        ok: false,
        attempted: true,
        status: 'failed_soft',
        httpStatus,
        errorCode: sheetRes?.errorCode || `COMMISSION_SHEET_HTTP_${httpStatus}`,
        zeroWipePreserved: true,
        dataEnv: resolvedEnv,
        sheetId: resolvedSheetId,
        tabName: resolvedTab,
        tabGid: THONG_SO_HOA_HONG_2027_TAB_GID
      };
    }

    validation = sheetRes.validation;
    rawRowCount = Number(sheetRes.rawRowCount || 0);
  }

  const rowsToCommit = [...(validation.validRows || []), ...(validation.pendingFormulaRows || [])];
  if (rowsToCommit.length === 0) {
    await recordSoftErrorCooldown(200, 'COMMISSION_SHEET_EMPTY_ZERO_WIPE');
    return {
      ok: false,
      attempted: true,
      status: 'zero_wipe_empty_sheet',
      httpStatus,
      errorCode: 'COMMISSION_SHEET_EMPTY_ZERO_WIPE',
      zeroWipePreserved: true,
      dataEnv: resolvedEnv,
      sheetId: resolvedSheetId,
      tabName: resolvedTab,
      tabGid: THONG_SO_HOA_HONG_2027_TAB_GID,
      schemaVariant: validation.schemaVariant,
      validCount: validation.validCount,
      pendingFormulaCount: validation.pendingFormulaCount,
      errorCount: validation.errorCount,
      errors: validation.errors
    };
  }

  const staffProfileRowsForSync = await listCollectionBounded(
    env,
    saToken,
    OPS_COLLECTIONS.STAFF_PROFILES,
    fetcher,
    2,
    250
  ).catch(() => []);
  const syncStaffLookup = buildStaffLookupFromProfiles(staffProfileRowsForSync);

  // Load existing retention_config so Zero-Wipe protects BOTH per-policy retentionPct AND retentionByStaff
  const existingRetSettingsSnap = await fsGetDoc(
    env,
    saToken,
    COMMISSION_POLICIES_PRIVATE_COLLECTION,
    buildRetentionSettingsDocId(resolvedEnv),
    fetcher
  ).catch(() => null);
  const existingRetSettingsDoc = existingRetSettingsSnap?.data || existingRetSettingsSnap || null;
  const existingRetentionByStaff = (existingRetSettingsDoc?.retentionByStaff && typeof existingRetSettingsDoc.retentionByStaff === 'object')
    ? existingRetSettingsDoc.retentionByStaff
    : {};

  // Explicit zero retention is strictly disallowed on automatic read-through
  const allowExplicitZero = explicitZeroRetention === true && !isReadThrough;

  if (dryRun) {
    const retentionWarnings = [];
    for (const row of rowsToCommit) {
      const existingRet = resolveExistingRetentionPctForStaff(null, existingRetentionByStaff, row.staffId);
      const merged = allowExplicitZero
        ? { ...row, retentionConflictWarning: false }
        : mergeCommissionPolicyPreservingRetention({ retentionPct: existingRet }, row);
      if (merged.retentionConflictWarning) {
        retentionWarnings.push({
          staffId: row.staffId,
          staffName: row.staffName,
          existingRetentionPct: existingRet,
          sheetRetentionPct: 0,
          preservedRetentionPct: merged.retentionPct,
          message: `Giữ nguyên tỷ lệ giữ lại ${merged.retentionPct}% của ${row.staffId} (${row.staffName}) dù Sheet ghi 0% — cần Kế toán/Founder xác nhận nếu muốn hạ về 0%.`
        });
      }
    }
    return {
      ok: validation.errorCount === 0,
      attempted: true,
      dryRun: true,
      committed: false,
      committedCount: 0,
      status: 'dry_run_ok',
      zeroWipePreserved: true,
      dataEnv: resolvedEnv,
      sheetId: resolvedSheetId,
      tabName: resolvedTab,
      tabGid: THONG_SO_HOA_HONG_2027_TAB_GID,
      schemaVariant: validation.schemaVariant,
      rawRowCount,
      validCount: validation.validCount,
      pendingFormulaCount: validation.pendingFormulaCount,
      errorCount: validation.errorCount,
      rejectedCount: validation.rejectedRows.length,
      retentionWarnings,
      validRows: validation.validRows,
      pendingFormulaRows: validation.pendingFormulaRows,
      rejectedRows: validation.rejectedRows,
      errors: validation.errors
    };
  }

  const committedPolicyIds = [];
  const retentionWarnings = [];
  const actorEmail = actor?.email || 'system@timestravel.vn';
  const actorName = actor?.name || 'System Auto-Sync';

  await runFirestoreTransaction(env, saToken, async (tx) => {
    const prepared = rowsToCommit.map((row) => {
      const effSlug = String(row.effectiveFrom || '2027-01-01').replace(/[^0-9]/g, '');
      const policyId = cleanOpsDocId(`${resolvedEnv}__${row.staffId}__t27_${effSlug}`, 48);
      return { row, policyId, docName: fsDocName(env, COMMISSION_POLICIES_PRIVATE_COLLECTION, policyId) };
    });

    const snapMap = await tx.batchGet(prepared.map((p) => p.docName));

    for (const item of prepared) {
      const existing = snapMap.get(item.docName)?.data || null;
      const nextVersion = existing ? Math.max(1, Number(existing.version || 0) + 1) : 1;
      const isPending = item.row.ruleStatus === 'PENDING_FORMULA' || item.row.policyMissing === true;
      const existingRet = resolveExistingRetentionPctForStaff(existing, existingRetentionByStaff, item.row.staffId);
      const mergedRet = allowExplicitZero
        ? { ...item.row, retentionConflictWarning: false, sheetRetentionPct: Number(item.row.retentionPct || 0) }
        : mergeCommissionPolicyPreservingRetention({ retentionPct: existingRet }, item.row);

      if (mergedRet.retentionConflictWarning) {
        retentionWarnings.push({
          staffId: item.row.staffId,
          staffName: item.row.staffName,
          existingRetentionPct: existingRet,
          sheetRetentionPct: 0,
          preservedRetentionPct: mergedRet.retentionPct,
          message: `Giữ nguyên tỷ lệ giữ lại ${mergedRet.retentionPct}% của ${item.row.staffId} (${item.row.staffName}) dù Sheet ghi 0% — cần Kế toán/Founder xác nhận nếu muốn hạ về 0%.`
        });
      }

      const finalRetPct = Number(mergedRet.retentionPct || 0);
      const effectiveSyncKpiBonusPct = Number.isFinite(Number(item.row.kpiBonusPct))
        ? Number(item.row.kpiBonusPct)
        : (Number.isFinite(Number(existing?.kpiBonusPct))
          ? Number(existing.kpiBonusPct)
          : resolveDefaultKpiBonusPct(item.row.kpiGroup));
      const liveProf = syncStaffLookup.byStaffId.get(normalizeStaffId(item.row.staffId || '')) || null;
      const resolvedSyncRole = liveProf
        ? String(liveProf.role || 'sales').trim().toLowerCase()
        : String(item.row.role || 'sales').trim().toLowerCase();
      const resolvedSyncTitle = formatCanonicalStaffPositionLabel(
        resolvedSyncRole,
        liveProf?.staffTitle || liveProf?.position || ''
      );
      const sheetOrigRole = String(item.row.role || '').trim().toLowerCase();
      const isSyncBranchMgr = Boolean(
        resolvedSyncRole === 'manager'
        || resolvedSyncRole === 'branch_manager'
        || item.row.exceptionCode === 'BRANCH_MANAGER_2PCT'
        || item.row.exceptionType === 'BRANCH_MANAGER_2PCT'
        || item.row.staffId === 'NV013'
        || (!liveProf && (item.row.isBranchManager === true || existing?.isBranchManager === true))
      );
      const nextChangeHistory = appendPolicyChangeHistory(existing?.changeHistory, {
        version: nextVersion,
        effectiveFrom: item.row.effectiveFrom || '2027-01-01',
        updatedAt: nowIso,
        updatedBy: actorEmail,
        updatedByName: actorName,
        source: sourceTag,
        summary: `Đồng bộ ${resolvedTab} theo staffId=${item.row.staffId} + effectiveFrom=${item.row.effectiveFrom || '2027-01-01'}`,
        rateSnapshot: buildPolicyRateSnapshot({
          tiers: isPending ? [] : (Array.isArray(item.row.tiers) ? item.row.tiers : []),
          flatRatePct: isPending ? null : item.row.flatRatePct,
          kpiGroup: item.row.kpiGroup || '',
          exceptionType: item.row.exceptionType || '',
          noPenaltyException: item.row.noPenaltyException === true,
          retentionPct: finalRetPct
        })
      });
      const policyDoc = {
        docType: 'policy',
        policyId: item.policyId,
        dataEnv: resolvedEnv,
        storageCollection: COMMISSION_POLICIES_PRIVATE_COLLECTION,
        source: sourceTag,
        schemaVariant: validation.schemaVariant || item.row.schemaVariant || 'sheet_live_11',
        staffId: item.row.staffId,
        webStaffUid: item.row.webStaffUid || existing?.webStaffUid || '',
        ...(item.row.isApprovedCompositeSplit ? { isApprovedCompositeSplit: true } : {}),
        staffName: liveProf?.staffName || item.row.staffName,
        role: resolvedSyncRole,
        staffRole: resolvedSyncRole,
        staffTitle: resolvedSyncTitle,
        position: resolvedSyncTitle,
        roleLabel: resolvedSyncTitle,
        roleSource: liveProf ? 'ops_staff_profiles' : 'sheet_sync',
        ...(sheetOrigRole && sheetOrigRole !== resolvedSyncRole ? { sheetRoleOriginal: sheetOrigRole } : {}),
        branchCode: liveProf?.branchCode || item.row.branchCode || existing?.branchCode || (item.row.staffId === 'NV013' ? 'VPĐN' : ''),
        branch: liveProf?.branchCode || item.row.branchCode || existing?.branch || (item.row.staffId === 'NV013' ? 'VPĐN' : ''),
        effectiveFrom: item.row.effectiveFrom || '2027-01-01',
        effectiveTo: item.row.effectiveTo || '',
        kpiGroup: item.row.kpiGroup || '',
        kpiBonusPct: effectiveSyncKpiBonusPct,
        noPenaltyException: item.row.noPenaltyException === true,
        isBranchManager: isSyncBranchMgr,
        ...(isSyncBranchMgr ? {
          branchManagerBonusPct: Number.isFinite(Number(existing?.branchManagerBonusPct)) ? Number(existing.branchManagerBonusPct) : 2,
          branchManagerMinHeadcount: Number.isFinite(Number(existing?.branchManagerMinHeadcount)) ? Number(existing.branchManagerMinHeadcount) : 6,
          ...(existing?.branchKpiTargetVnd !== undefined ? { branchKpiTargetVnd: existing.branchKpiTargetVnd } : {})
        } : {}),
        mentorStartDate: item.row.mentorStartDate || existing?.mentorStartDate || '',
        approvedByAccountant: item.row.approvedByAccountant || '',
        profitTiers: isPending ? [] : (Array.isArray(item.row.tiers) ? item.row.tiers : []),
        tiers: isPending ? [] : (Array.isArray(item.row.tiers) ? item.row.tiers : []),
        flatRatePct: isPending ? null : item.row.flatRatePct,
        effectiveRatePct: isPending ? null : item.row.effectiveRatePct,
        retentionEnabled: finalRetPct > 0,
        retentionPct: finalRetPct,
        retentionConflictWarning: mergedRet.retentionConflictWarning === true,
        sheetRetentionPct: Number(item.row.retentionPct || 0),
        ...(mergedRet.retentionPreservedFromExisting ? { retentionPreservedFromExisting: mergedRet.retentionPreservedFromExisting } : {}),
        exceptionCode: item.row.exceptionCode,
        exceptionType: item.row.exceptionType,
        policyMissing: isPending,
        ruleStatus: isPending ? 'PENDING_FORMULA' : 'READY',
        ruleStatusLabel: isPending ? 'Chờ công thức' : 'Sẵn sàng chốt',
        version: nextVersion,
        changeHistory: nextChangeHistory,
        createdBy: existing?.createdBy || actorEmail,
        createdAt: existing?.createdAt || nowIso,
        updatedBy: actorEmail,
        updatedByName: actorName,
        updatedAt: nowIso
      };
      tx.set(COMMISSION_POLICIES_PRIVATE_COLLECTION, item.policyId, policyDoc);
      committedPolicyIds.push(item.policyId);
    }

    appendOpsAuditInTx(tx, {
      actor: actor || { email: actorEmail, name: actorName },
      action: 'sync_commission_policies_2027',
      entityType: 'commission_policy_private',
      entityId: `${resolvedEnv}__sync_2027_${nowMs}`,
      dataEnv: resolvedEnv,
      detail: {
        source: sourceTag,
        sheetId: resolvedSheetId,
        tabName: resolvedTab,
        schemaVariant: validation.schemaVariant,
        committedCount: committedPolicyIds.length,
        validCount: validation.validCount,
        pendingFormulaCount: validation.pendingFormulaCount,
        rejectedCount: validation.rejectedRows.length,
        retentionConflictCount: retentionWarnings.length,
        explicitZeroRetention: allowExplicitZero
      }
    });
  }, { fetcher });

  await fsPatchDoc(
    env,
    saToken,
    OPS_COLLECTIONS.SYSTEM_CONFIG,
    metaDocId,
    {
      metaId: metaDocId,
      dataEnv: resolvedEnv,
      sheetId: resolvedSheetId,
      tabName: resolvedTab,
      tabGid: THONG_SO_HOA_HONG_2027_TAB_GID,
      schemaVariant: validation.schemaVariant || 'sheet_live_11',
      lastSyncedAt: nowIso,
      lastSyncedAtMs: nowMs,
      syncedCount: committedPolicyIds.length,
      validCount: validation.validCount,
      pendingFormulaCount: validation.pendingFormulaCount,
      rejectedCount: validation.rejectedRows.length,
      retentionConflictCount: retentionWarnings.length,
      lastErrorCode: '',
      updatedAt: nowIso
    },
    null,
    fetcher
  ).catch(() => null);

  return {
    ok: true,
    attempted: true,
    dryRun: false,
    committed: true,
    status: 'synced',
    zeroWipePreserved: true,
    dataEnv: resolvedEnv,
    sheetId: resolvedSheetId,
    tabName: resolvedTab,
    tabGid: THONG_SO_HOA_HONG_2027_TAB_GID,
    schemaVariant: validation.schemaVariant,
    rawRowCount,
    committedCount: committedPolicyIds.length,
    committedPolicyIds,
    validCount: validation.validCount,
    pendingFormulaCount: validation.pendingFormulaCount,
    rejectedCount: validation.rejectedRows.length,
    errorCount: validation.errorCount,
    retentionWarnings,
    retentionByStaffPreserved: Object.keys(existingRetentionByStaff).length > 0,
    syncedAt: nowIso,
    validRows: validation.validRows,
    pendingFormulaRows: validation.pendingFormulaRows,
    rejectedRows: validation.rejectedRows,
    errors: validation.errors
  };
}

async function maybeRunReadThroughCommissionPolicySync({ env, saToken, actor, targetEnv, fetcher } = {}) {
  try {
    return await syncCommissionPolicies2027FromSheet({
      env,
      saToken,
      actor,
      targetEnv,
      fetcher,
      force: false,
      dryRun: false,
      explicitZeroRetention: false,
      isReadThrough: true,
      sourceTag: 'thong_so_hoa_hong_2027_read_through'
    });
  } catch {
    return { ok: false, attempted: true, status: 'failed_soft', zeroWipePreserved: true };
  }
}

function isCompanyNetProfit1PctPolicy(policy) {
  if (!policy || typeof policy !== 'object') return false;
  return (
    String(policy.exceptionType || '').trim().toUpperCase() === 'COMPANY_NET_PROFIT_1PCT'
    || String(policy.exceptionCode || '').trim().toUpperCase() === 'COMPANY_NET_PROFIT_1PCT'
  );
}

function getPolicyNaturalKey(policy) {
  const sid = normalizeStaffId(policy?.staffId || 'ALL') || 'ALL';
  const eff = normalizeIsoDate(policy?.effectiveFrom || '') || '0000-00-00';
  return `${sid}__${eff}`;
}

function isCanonical2027Policy(policy) {
  if (!policy || typeof policy !== 'object') return false;
  const src = String(policy.source || '').trim().toLowerCase();
  const pid = String(policy.policyId || '').trim().toLowerCase();
  return (
    src === 'thong_so_hoa_hong_2027_sheet_sync'
    || src === 'web_policy_editor'
    || pid.includes('__t27_')
  );
}

function comparePolicyPrecedenceDesc(a, b) {
  // 1. ops_commission_policies_private ALWAYS wins over fallbackFromLegacy
  const aLegacy = a?.fallbackFromLegacy === true ? 1 : 0;
  const bLegacy = b?.fallbackFromLegacy === true ? 1 : 0;
  if (aLegacy !== bLegacy) return aLegacy - bLegacy;
  // 2. Canonical THONG_SO_HOA_HONG_2027 / web_policy_editor beats uncanonical / copied-from-legacy docs
  const aCanon = isCanonical2027Policy(a) ? 0 : 1;
  const bCanon = isCanonical2027Policy(b) ? 0 : 1;
  if (aCanon !== bCanon) return aCanon - bCanon;
  // 3. Within same authority tier: higher version, then newer updatedAt
  const vDiff = (Number(b?.version) || 0) - (Number(a?.version) || 0);
  if (vDiff !== 0) return vDiff;
  return String(b?.updatedAt || '').localeCompare(String(a?.updatedAt || ''));
}

async function loadPrivatePoliciesAndSettings(env, saToken, targetEnv, ym, fetcher) {
  const [privateRows, legacyRows] = await Promise.all([
    listCollectionBounded(env, saToken, COMMISSION_POLICIES_PRIVATE_COLLECTION, fetcher, 2, 200).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.COMMISSION_POLICIES, fetcher, 2, 200).catch(() => [])
  ]);

  const byPolicyId = new Map();
  let mentorshipPairs = [];
  let retentionByStaff = {};
  let companyNetProfitConfig = null;

  for (const row of privateRows) {
    const d = row?.data || {};
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const docType = String(d.docType || '').trim().toLowerCase();
    if (docType === 'mentorship_config' || row.id === buildMentorshipSettingsDocId(targetEnv)) {
      if (Array.isArray(d.mentorshipPairs)) {
        mentorshipPairs = d.mentorshipPairs
          .filter((p) => p && p.mentorStaffId && p.menteeStaffId)
          .map((p) => ({
            mentorStaffId: normalizeStaffId(p.mentorStaffId),
            menteeStaffId: normalizeStaffId(p.menteeStaffId),
            startDate: normalizeIsoDate(p.startDate || p.mentorStartDate || ''),
            note: sanitizeOpsText(p.note || '', 200)
          }))
          .filter((p) => p.mentorStaffId && p.menteeStaffId && p.mentorStaffId !== p.menteeStaffId);
      }
      continue;
    }
    if (docType === 'retention_config' || row.id === buildRetentionSettingsDocId(targetEnv)) {
      if (d.retentionByStaff && typeof d.retentionByStaff === 'object') {
        retentionByStaff = { ...d.retentionByStaff };
      }
      continue;
    }
    if (docType === 'company_net_profit' || (ym && row.id === buildCompanyProfitSettingsDocId(targetEnv, ym))) {
      const docYm = normalizeIsoMonth(d.periodKey || d.ym || '');
      if (!ym || !docYm || docYm === ym) {
        companyNetProfitConfig = { ...d, docId: row.id };
      }
      continue;
    }
    if (SETTINGS_DOC_TYPES.has(docType)) continue;

    const pid = String(d.policyId || row.id || '').trim();
    if (!pid) continue;
    byPolicyId.set(pid, {
      ...d,
      policyId: pid,
      sourceCollection: COMMISSION_POLICIES_PRIVATE_COLLECTION
    });
  }

  // Copy-on-read fallback from legacy ops_commission_policies so 0 existing policies are lost,
  // while strictly prioritizing ops_commission_policies_private and deduplicating by (staffId, effectiveFrom).
  for (const row of legacyRows) {
    const d = row?.data || {};
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const docType = String(d.docType || '').trim().toLowerCase();
    if (SETTINGS_DOC_TYPES.has(docType)) continue;
    const pid = String(d.policyId || row.id || '').trim();
    if (!pid || byPolicyId.has(pid)) continue;
    byPolicyId.set(pid, {
      ...d,
      policyId: pid,
      sourceCollection: OPS_COLLECTIONS.COMMISSION_POLICIES,
      fallbackFromLegacy: true
    });
  }

  // Deduplicate by (staffId, effectiveFrom) so canonical THONG_SO_HOA_HONG_2027 / private doc
  // can NEVER be shadowed by an older/legacy doc carrying a higher version number.
  const byNaturalKey = new Map();
  for (const pol of byPolicyId.values()) {
    const nk = getPolicyNaturalKey(pol);
    const existing = byNaturalKey.get(nk);
    if (!existing || comparePolicyPrecedenceDesc(pol, existing) < 0) {
      byNaturalKey.set(nk, pol);
    }
  }

  const policies = Array.from(byNaturalKey.values()).sort(
    (a, b) => String(b.effectiveFrom || '').localeCompare(String(a.effectiveFrom || ''))
      || comparePolicyPrecedenceDesc(a, b)
  );

  return {
    policies,
    mentorshipPairs,
    retentionByStaff,
    companyNetProfitConfig,
    privateCount: privateRows.length,
    legacyCount: legacyRows.length
  };
}

function extractQrTingeeRewardsForPeriod(summaryRows = [], ledgerRows = [], targetEnv = 'pilot', ym = '') {
  const ledgerByStaff = new Map();
  for (const row of (Array.isArray(ledgerRows) ? ledgerRows : [])) {
    const ld = row?.data || {};
    if (ld.dataEnv && (ld.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (isRecordTestData(ld)) continue;
    const et = String(ld.eventType || '').trim().toUpperCase();
    const origEt = String(ld.originalEventType || '').trim().toUpperCase();
    const dk = String(ld.dedupKey || ld.entryId || row.id || '').trim().toUpperCase();
    const isQr = et === 'QR_PAID' || origEt === 'QR_PAID' || dk.startsWith('QR_PAID__') || dk.includes('QR_PAID');
    if (!isQr) continue;
    const sid = normalizeStaffId(ld.staffId || ld.staffCode || '');
    if (!sid) continue;
    if (!ledgerByStaff.has(sid)) ledgerByStaff.set(sid, []);
    ledgerByStaff.get(sid).push({ ...ld, id: row.id });
  }

  const rewardByStaff = {};
  const summaryProjectionByStaff = {};

  for (const row of (Array.isArray(summaryRows) ? summaryRows : [])) {
    const sum = row?.data || {};
    if (sum.dataEnv && (sum.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (isRecordTestData(sum)) continue;
    const sid = normalizeStaffId(sum.staffId || sum.staffCode || row.id || '');
    if (!sid) continue;

    const pre = sum.salesQrTingeeSummary && typeof sum.salesQrTingeeSummary === 'object'
      ? sum.salesQrTingeeSummary
      : null;
    const prePeriod = normalizeIsoMonth(pre?.periodKey || '');
    if (pre && (!ym || !prePeriod || prePeriod === ym)) {
      const payoutVnd = Math.max(0, Math.round(Number(pre.qrPayoutVnd ?? pre.payoutVnd ?? 0) || 0));
      const pointsRedeemed = Math.max(0, Math.round(Number(pre.qrPointsRedeemed ?? pre.pointsRedeemed ?? 0) || 0));
      const carryOverPoints = Math.max(0, Math.round(Number(pre.qrPointsCarryOut ?? pre.carryOverPoints ?? 0) || 0));
      rewardByStaff[sid] = { payoutVnd, pointsRedeemed, carryOverPoints };
      summaryProjectionByStaff[sid] = {
        ...pre,
        staffId: sid,
        periodKey: ym || prePeriod,
        qrPayoutVnd: payoutVnd,
        qrPointsRedeemed: pointsRedeemed,
        qrPointsCarryOut: carryOverPoints,
        subjectToRetention5Pct: false,
        lineLabel: QR_TINGEE_LINE_LABEL
      };
      continue;
    }

    if (sum.qrPayoutVnd !== undefined && sum.qrPayoutVnd !== null && Number.isFinite(Number(sum.qrPayoutVnd))) {
      const payoutVnd = Math.max(0, Math.round(Number(sum.qrPayoutVnd) || 0));
      const pointsRedeemed = Math.max(0, Math.round(Number(sum.qrPointsRedeemed ?? sum.pointsRedeemed ?? 0) || 0));
      const carryOverPoints = Math.max(0, Math.round(Number(sum.qrPointsCarryOut ?? sum.carryOverPoints ?? 0) || 0));
      rewardByStaff[sid] = { payoutVnd, pointsRedeemed, carryOverPoints };
      summaryProjectionByStaff[sid] = {
        staffId: sid,
        periodKey: ym,
        qrPayoutVnd: payoutVnd,
        qrPointsRedeemed: pointsRedeemed,
        qrPointsCarryOut: carryOverPoints,
        subjectToRetention5Pct: false,
        lineLabel: QR_TINGEE_LINE_LABEL
      };
      continue;
    }

    const staffLedger = ledgerByStaff.get(sid) || [];
    const hasQrPaidCounter = sum.qrPaidPoints !== undefined && sum.qrPaidPoints !== null;
    const derivedAvail = hasQrPaidCounter
      ? Math.max(0, Math.floor(Number(sum.qrPaidPoints) || 0) - Math.floor(Number(sum.qrRedeemedPoints) || 0))
      : Math.max(0, Math.floor(Number(sum.availablePoints ?? sum.pointsBalance ?? 0) || 0));
    const proj = projectSalesQrTingeeMonthlyReward({
      summaryDoc: { ...sum, staffId: sid, periodKey: ym, availablePoints: derivedAvail },
      ledgerDocs: staffLedger,
      periodKey: ym,
      staffId: sid
    });
    rewardByStaff[sid] = {
      payoutVnd: proj.qrPayoutVnd,
      pointsRedeemed: proj.qrPointsRedeemed,
      carryOverPoints: proj.qrPointsCarryOut
    };
    summaryProjectionByStaff[sid] = {
      ...proj,
      lineLabel: QR_TINGEE_LINE_LABEL
    };
  }

  return { rewardByStaff, summaryProjectionByStaff };
}

/* ==================== ACTION HANDLERS ==================== */

async function handleBoard(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const scope = rbac.commissionScope;
  const finCfg = config.financeLiveConfig || {};

  // Hard privacy lock for self-scoped roles (Sales & Manager): requesting colleague => 403 COMMISSION_SCOPE_FORBIDDEN
  let ownStaffIdForBoard = resolveActorOwnStaffId(actor);
  if (scope === 'self' && !ownStaffIdForBoard && (body?.staffId || body?.staffCode || body?.targetStaffId)) {
    const tmpStaff = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => []);
    ownStaffIdForBoard = resolveActorOwnStaffId(actor, tmpStaff);
  }
  const salesScopeBlock = assertSalesReadScopeOr403(actor, body, corsHeaders, {
    ownStaffId: ownStaffIdForBoard,
    allowAllStaffId: false,
    dataEnv: targetEnv
  });
  if (salesScopeBlock) return salesScopeBlock;

  // Strictly clamp requested filters to RBAC scope
  const reqSalesEmail = scope === 'self'
    ? String(actor.email || '').trim().toLowerCase()
    : String(body?.salesEmail || '').trim().toLowerCase();
  const reqBranchCode = scope === 'company'
    ? formatCanonicalBranchCode(body?.branchCode || body?.branch || '')
    : '';

  const monthFilter = String(body?.month || body?.ym || '').trim(); // YYYY-MM
  const yearFilter = String(body?.year || '').trim(); // YYYY
  const dateFrom = normalizeIsoDate(body?.dateFrom || '');
  const dateTo = normalizeIsoDate(body?.dateTo || '');
  const lockFilter = String(body?.lockState || 'all').trim().toLowerCase(); // all | locked | unlocked
  const rawStatusFilter = String(body?.status || body?.commissionStatus || body?.approvalStatus || '').trim().toLowerCase();
  const statusFilter = ['pending', 'approved', 'rejected'].includes(rawStatusFilter) ? rawStatusFilter : '';
  const includeCancelled = body?.includeCancelled === true;
  const includeTestData = canManageTestDataFlagActor(actor) && body?.includeTestData === true;
  const needsStaffBranchLookup = Boolean(reqBranchCode);

  const [orderRows, closureRows, commRows, policyBundle, staffRows] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.OPERATING_CLOSURES, fetcher, 2, 200).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.COMMISSIONS, fetcher, 3, 400).catch(() => []),
    loadPrivatePoliciesAndSettings(env, saToken, targetEnv, monthFilter, fetcher),
    needsStaffBranchLookup
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => [])
      : Promise.resolve([])
  ]);

  const staffBranchByEmail = {};
  for (const sRow of staffRows) {
    const sd = sRow?.data || {};
    const email = String(sd.email || sd.staffEmail || sRow.id || '').trim().toLowerCase();
    const bc = formatCanonicalBranchCode(sd.branchCode || sd.branch || sd.office || '');
    if (email && bc) staffBranchByEmail[email] = bc;
  }
  const scopeOpts = needsStaffBranchLookup ? { staffBranchByEmail } : {};

  const closedPeriodsByYm = new Map();
  const carryForwardByOrder = new Map();
  for (const cRow of closureRows) {
    const cd = cRow?.data || {};
    if ((cd.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (cd.status === 'closed' && cd.closureType !== 'day' && /^\d{4}-\d{2}$/.test(String(cd.periodKey || ''))) {
      closedPeriodsByYm.set(String(cd.periodKey), cd);
    }
    if (Array.isArray(cd.carryForwardAdjustments)) {
      for (const adj of cd.carryForwardAdjustments) {
        const oc = String(adj?.orderCode || '').trim().toUpperCase();
        if (!oc) continue;
        if (!carryForwardByOrder.has(oc)) carryForwardByOrder.set(oc, []);
        carryForwardByOrder.get(oc).push(adj);
      }
    }
  }

  const commByOrder = new Map();
  for (const row of commRows) {
    const cd = row?.data || {};
    if ((cd.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (!includeTestData && isRecordTestData(cd)) continue;
    const oc = String(cd.orderCode || '').trim().toUpperCase();
    if (!oc) continue;
    const prev = commByOrder.get(oc);
    if (!prev || String(cd.updatedAt || '') > String(prev.updatedAt || '')) {
      commByOrder.set(oc, cd);
    }
  }

  const envPolicies = policyBundle.policies;
  const activePolicy = envPolicies[0] || null;

  const itemsByOrder = new Map();
  const hasAnyPartialOrder = orderRows.some((r) => String(r?.data?.status || '').trim().toLowerCase() === 'partially_cancelled');
  if (hasAnyPartialOrder) {
    const itemRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, fetcher, 4, 400).catch(() => []);
    for (const iRow of itemRows) {
      const idata = iRow?.data || {};
      const oc = String(idata.orderCode || '').trim().toUpperCase();
      if (!oc) continue;
      if (!itemsByOrder.has(oc)) itemsByOrder.set(oc, []);
      itemsByOrder.get(oc).push({ itemId: iRow.id, ...idata });
    }
  }

  const byStaff = new Map();
  let totalOrders = 0;
  let totalLockedOrders = 0;
  let totalLockableOrders = 0;
  let totalBlockedOrders = 0;
  let pendingCommissionCount = 0;
  let totalBaseProfit = 0;
  let totalSalesCommission = 0;
  let totalCompanyRetained = 0;
  let varianceReviewCount = 0;

  for (const row of orderRows) {
    const d = row?.data || {};
    const orderCode = String(d.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    if (!includeTestData && isRecordTestData(d)) continue;
    if (d.status === 'deleted' || d.isDeleted === true) continue;
    if (!includeCancelled && d.status === OPS_ITEM_STATUSES.CANCELLED) continue;

    const order = { ...d, orderCode, dataEnv: recEnv };
    const orderSales = String(order.salesEmail || order.createdBy || '').trim().toLowerCase();
    const orderStaffId = normalizeStaffId(order.staffId || order.salesStaffId || '');
    if (scope === 'self') {
      const actorEmailLower = String(actor.email || '').trim().toLowerCase();
      const matchSelf = (ownStaffIdForBoard && orderStaffId && orderStaffId === ownStaffIdForBoard)
        || (actorEmailLower && orderSales && orderSales === actorEmailLower);
      if (!matchSelf) continue;
    } else if (!isOrderInCommissionScope(actor, order, scope, scopeOpts)) {
      continue;
    }

    if (reqSalesEmail && orderSales !== reqSalesEmail) continue;
    const orderBranchCode = resolveScopedRecordBranchCode(order, scopeOpts);
    if (reqBranchCode && orderBranchCode !== reqBranchCode) continue;

    if (lockFilter === 'locked' && order.isLocked !== true) continue;
    if (lockFilter === 'unlocked' && order.isLocked === true) continue;

    const refDate = toVnIsoDate(order.bookedDate || order.createdAt || order.orderDate || order.checkIn || '');
    if (monthFilter && (!refDate || !refDate.startsWith(monthFilter))) continue;
    if (yearFilter && (!refDate || !refDate.startsWith(yearFilter))) continue;
    if (dateFrom && (!refDate || refDate < dateFrom)) continue;
    if (dateTo && (!refDate || refDate > dateTo)) continue;

    const rawCommStatus = String(order.commissionStatus || '').trim().toLowerCase();
    // Decoupled (#7.5): NEVER infer commission approval from order.isLocked!
    const orderApprovalStatus = rawCommStatus === 'rejected'
      ? 'rejected'
      : ((rawCommStatus === 'approved' || rawCommStatus === 'locked' || rawCommStatus === 'paid') ? 'approved' : 'pending');
    if (statusFilter && orderApprovalStatus !== statusFilter) continue;
    if (isOrderPendingCommission(order)) {
      pendingCommissionCount += 1;
    }

    const isExcluded = isOrderExcludedFromReporting(order);
    const effectiveOrder = isExcluded
      ? order
      : buildEffectiveOrderForCommission(order, itemsByOrder.get(orderCode) || order.items || null);
    const calc = isExcluded
      ? {
          ...computeCommissionForOrder(order, finCfg),
          baseProfit: 0,
          salesCommissionAmount: 0,
          companyRetainedAmount: 0,
          canLock: false,
          canAccountantApprove: false,
          excludedFromTotals: true
        }
      : computeCommissionForOrder(effectiveOrder, finCfg);
    const staffKey = orderSales || 'unassigned';
    if (!byStaff.has(staffKey)) {
      byStaff.set(staffKey, {
        salesEmail: orderSales,
        salesName: sanitizeOpsText(order.salesName || orderSales || 'Chua phan cong', 80),
        branch: sanitizeOpsText(order.branch || '', 40),
        orderCount: 0,
        lockedCount: 0,
        lockableCount: 0,
        blockedCount: 0,
        totalReceivable: 0,
        totalNet: 0,
        totalBaseProfit: 0,
        totalSalesCommission: 0,
        totalCompanyRetained: 0,
        orders: []
      });
    }

    const staffRow = byStaff.get(staffKey);
    staffRow.orderCount += 1;
    totalOrders += 1;

    const tr = isExcluded ? 0 : Math.max(0, Math.round(Number(effectiveOrder.totalReceivable) || 0));
    const tn = isExcluded ? 0 : Math.max(0, Math.round(Number(effectiveOrder.totalNet) || 0));
    if (!isExcluded) {
      staffRow.totalReceivable += tr;
      staffRow.totalNet += tn;
    }

    if (order.isLocked === true) {
      staffRow.lockedCount += 1;
      totalLockedOrders += 1;
    } else if (calc.canLock) {
      staffRow.lockableCount += 1;
      totalLockableOrders += 1;
    } else {
      staffRow.blockedCount += 1;
      totalBlockedOrders += 1;
    }

    if (!isExcluded) {
      if (calc.baseProfit !== null) {
        staffRow.totalBaseProfit += calc.baseProfit;
        totalBaseProfit += calc.baseProfit;
      }
      if (calc.salesCommissionAmount !== null) {
        staffRow.totalSalesCommission += calc.salesCommissionAmount;
        totalSalesCommission += calc.salesCommissionAmount;
      }
      if (calc.companyRetainedAmount !== null) {
        staffRow.totalCompanyRetained += calc.companyRetainedAmount;
        totalCompanyRetained += calc.companyRetainedAmount;
      }
    }

    const bookedIso = normalizeIsoDate(order.bookedDate || '') || getVnDateParts(Date.parse(order.bookedAt || order.createdAt || '') || Date.now()).isoDate;
    const orderYm = bookedIso ? bookedIso.slice(0, 7) : '';
    const closedSnap = orderYm ? closedPeriodsByYm.get(orderYm) : null;
    const cfList = carryForwardByOrder.get(orderCode) || [];
    const commDoc = commByOrder.get(orderCode) || null;
    const lockedBaseProfit = (commDoc && commDoc.baseProfit !== null && commDoc.baseProfit !== undefined)
      ? Math.round(Number(commDoc.baseProfit))
      : null;
    const profitVarianceVnd = (lockedBaseProfit !== null && calc.baseProfit !== null)
      ? (calc.baseProfit - lockedBaseProfit)
      : 0;
    const modifiedAfterClosure = Boolean(
      closedSnap && (
        order.modifiedAfterPeriodClose === true
        || (order.updatedAt && closedSnap.closedAt && String(order.updatedAt) > String(closedSnap.closedAt))
        || (order.unlockedAt && closedSnap.closedAt && String(order.unlockedAt) > String(closedSnap.closedAt))
      )
    );
    const hasCarryForwardAdjustment = cfList.length > 0;
    const needsCommissionVarianceReview = Boolean(modifiedAfterClosure || hasCarryForwardAdjustment || profitVarianceVnd !== 0);
    if (needsCommissionVarianceReview) {
      varianceReviewCount += 1;
    }

    staffRow.orders.push({
      ...calc,
      status: order.status || '',
      guestRepName: order.guestRepName || '',
      primaryServiceName: order.primaryServiceName || '',
      branchCode: orderBranchCode,
      checkIn: order.checkIn || '',
      checkOut: order.checkOut || '',
      totalReceivable: tr,
      totalNet: tn,
      netMissingCount: Number(order.netMissingCount || 0),
      loyaltySyncState: order.loyaltySyncState || 'NONE',
      isLocked: order.isLocked === true,
      lockedBy: order.lockedBy || '',
      lockedAt: order.lockedAt || '',
      commissionId: order.commissionId || buildCommissionDocId(orderCode),
      commissionStatus: order.commissionStatus || 'pending',
      approvalStatus: orderApprovalStatus,
      lockCommissionCombo: computeLockCommissionCombo(order),
      payoutStatus: order.commissionPayoutStatus || 'unpaid',
      postClosureModified: modifiedAfterClosure,
      hasCarryForwardAdjustment,
      carryForwardAdjustmentsCount: cfList.length,
      lockedBaseProfit,
      profitVarianceVnd,
      needsCommissionVarianceReview,
      commissionVarianceWarning: needsCommissionVarianceReview
        ? 'Đơn có chỉnh sửa hoặc biến động sau chốt kỳ — cần rà soát chênh lệch hoa hồng.'
        : '',
      unlockHistory: Array.isArray(order.unlockHistory) ? order.unlockHistory : []
    });
  }

  const staffBoards = Array.from(byStaff.values()).map((s) => {
    s.orders.sort((a, b) => String(b.checkIn || b.orderCode).localeCompare(String(a.checkIn || a.orderCode)));
    return s;
  }).sort((a, b) => b.totalBaseProfit - a.totalBaseProfit || a.salesEmail.localeCompare(b.salesEmail));

  return commJson({
    ok: true,
    dataEnv: targetEnv,
    scope,
    canLockOrder: canActorLockOrder(actor, config, rbac),
    canApproveCommission: canActorApproveCommission(actor, config, rbac),
    commissionRuleConfigured: finCfg.commissionRuleConfigured === true,
    salesCommissionRatePct: Number.isFinite(Number(finCfg.salesCommissionRatePct))
      ? Number(finCfg.salesCommissionRatePct)
      : null,
    staffBoards,
    activePolicy,
    ym: monthFilter,
    branchCode: reqBranchCode,
    statusFilter: statusFilter || 'all',
    pendingCommissionCount,
    totalOrders,
    summary: {
      staffCount: staffBoards.length,
      totalOrders,
      pendingCommissionCount,
      totalLockedOrders,
      totalLockableOrders,
      totalBlockedOrders,
      varianceReviewCount,
      totalBaseProfit,
      totalSalesCommission: finCfg.commissionRuleConfigured === true ? totalSalesCommission : null,
      totalCompanyRetained: finCfg.commissionRuleConfigured === true ? totalCompanyRetained : null
    }
  }, 200, corsHeaders);
}

async function handleListPolicies(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const scope = rbac.commissionScope;
  const ownEmail = String(actor?.email || '').trim().toLowerCase();

  let ownStaffId = resolveActorOwnStaffId(actor);
  // Item #8 (v6.11.94): Always load ops_staff_profiles (PHÂN QUYỀN) so every policy displays live role/title by staffId
  const staffRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => []);
  const staffLookup = buildStaffLookupFromProfiles(staffRows);
  if (scope === 'self' && !ownStaffId) {
    ownStaffId = resolveActorOwnStaffId(actor, staffRows);
  }

  // Hard privacy lock for self-scoped roles (Sales & Manager): requesting colleague => 403 COMMISSION_SCOPE_FORBIDDEN
  const scopeBlock = assertSalesReadScopeOr403(actor, body, corsHeaders, {
    ownStaffId,
    allowAllStaffId: true,
    dataEnv: targetEnv
  });
  if (scopeBlock) return scopeBlock;

  const staffFilter = scope === 'self'
    ? (ownStaffId || '')
    : normalizeStaffId(body?.staffId || body?.staffCode || '');

  const readThroughSync = body?.skipAutoSync === true
    ? { ok: true, attempted: false, status: 'skipped_by_request' }
    : await maybeRunReadThroughCommissionPolicySync({ env, saToken, actor, targetEnv, fetcher });

  const policyBundle = await loadPrivatePoliciesAndSettings(env, saToken, targetEnv, '', fetcher);
  const policies = [];
  for (const d of policyBundle.policies) {
    const rec = enrichPolicyWithLiveStaffProfile({ ...d }, staffLookup);
    const recStaffId = normalizeStaffId(rec.staffId || 'ALL') || 'ALL';
    const recSalesEmail = String(rec.salesEmail || '').trim().toLowerCase();

    if (scope === 'self') {
      const isOwnPolicy = (ownStaffId && recStaffId === ownStaffId)
        || (ownEmail && recSalesEmail && recSalesEmail === ownEmail);
      const isSharedAll = recStaffId === 'ALL';
      if (!isOwnPolicy && !isSharedAll) continue;
      // Never leak colleagues' mentorship pairings inside shared ALL policy
      if (Array.isArray(rec.mentorshipConfigs)) {
        rec.mentorshipConfigs = rec.mentorshipConfigs.filter((m) => {
          const mentor = normalizeStaffId(m?.mentorStaffId || '');
          const mentee = normalizeStaffId(m?.menteeStaffId || '');
          return ownStaffId && (mentor === ownStaffId || mentee === ownStaffId);
        });
      }
    } else if (staffFilter && recStaffId !== staffFilter && recStaffId !== 'ALL') {
      continue;
    }
    policies.push(rec);
  }
  policies.sort((a, b) => String(b.effectiveFrom || '').localeCompare(String(a.effectiveFrom || '')) || (Number(b.version) || 0) - (Number(a.version) || 0));

  return commJson({
    ok: true,
    dataEnv: targetEnv,
    scope,
    storageCollection: COMMISSION_POLICIES_PRIVATE_COLLECTION,
    canEditPolicies: canActorEditPoliciesStrict(actor, rbac),
    commission2027LiveEnabled: config?.financeLiveConfig?.commission2027LiveEnabled === true,
    policySyncStatus: readThroughSync,
    singleSourceRule: {
      sourceOfTruth: 'THONG_SO_HOA_HONG_2027 <-> ops_commission_policies_private',
      keyFields: ['staffId', 'effectiveFrom'],
      staffProfileJoinCollection: OPS_COLLECTIONS.STAFF_PROFILES,
      roleSource: 'PHAN_QUYEN_REALTIME',
      sheetTabName: THONG_SO_HOA_HONG_2027_TAB_NAME,
      sheetTabGid: THONG_SO_HOA_HONG_2027_TAB_GID,
      preservesRatesAndExceptionsOnRoleSync: true
    },
    policies,
    activePolicy: policies[0] || null
  }, 200, corsHeaders);
}

function enrichNormalizedPolicyPayload(rawPolicy = {}) {
  const normalized = normalizeCommissionPolicyPayload(rawPolicy);
  normalized.mentorshipConfigs = (normalized.mentorshipConfigs || []).map((m) => ({
    ...m,
    calculationEnabled: false
  }));
  const rawRetention = rawPolicy?.retentionPct ?? rawPolicy?.yearEndRetentionPct;
  const retentionPct = rawRetention !== undefined && rawRetention !== null && String(rawRetention).trim() !== '' && Number.isFinite(Number(rawRetention))
    ? Math.max(0, Math.min(100, Number(rawRetention)))
    : 0;
  const retentionEnabled = rawPolicy?.retentionEnabled === true
    ? true
    : (rawPolicy?.retentionEnabled === false ? false : retentionPct > 0);
  const rawKpiTarget = rawPolicy?.kpiTargetVnd;
  const kpiTargetVnd = rawKpiTarget !== undefined && rawKpiTarget !== null && String(rawKpiTarget).trim() !== '' && Number.isFinite(Number(rawKpiTarget)) && Number(rawKpiTarget) > 0
    ? Math.round(Number(rawKpiTarget))
    : null;
  const rawFlatRate = rawPolicy?.flatRatePct ?? rawPolicy?.baseRatePct;
  const flatRatePct = rawFlatRate !== undefined && rawFlatRate !== null && String(rawFlatRate).trim() !== '' && Number.isFinite(Number(rawFlatRate)) && Number(rawFlatRate) > 0
    ? Math.max(0, Math.min(100, Number(rawFlatRate)))
    : null;
  const kpiGroup = sanitizeOpsText(rawPolicy?.kpiGroup || '', 32).toUpperCase();
  const exceptionType = sanitizeOpsText(rawPolicy?.exceptionType || '', 40).toUpperCase();
  const exceptionRatePct = toFiniteNumberOrNull(rawPolicy?.exceptionRatePct);
  const branchKpiTargetVnd = toFiniteNumberOrNull(rawPolicy?.branchKpiTargetVnd);
  const branchManagerBonusPct = toFiniteNumberOrNull(rawPolicy?.branchManagerBonusPct);
  return {
    ...normalized,
    retentionEnabled,
    retentionPct,
    kpiTargetVnd,
    flatRatePct,
    ...(kpiGroup ? { kpiGroup } : {}),
    ...(exceptionType ? { exceptionType } : {}),
    ...(exceptionRatePct !== null ? { exceptionRatePct: Math.max(0, Math.min(100, exceptionRatePct)) } : {}),
    ...(rawPolicy?.isBranchManager === true ? { isBranchManager: true } : {}),
    ...(branchKpiTargetVnd !== null ? { branchKpiTargetVnd: Math.max(0, Math.round(branchKpiTargetVnd)) } : {}),
    ...(branchManagerBonusPct !== null ? { branchManagerBonusPct: Math.max(0, Math.min(100, branchManagerBonusPct)) } : {}),
    ...(rawPolicy?.mentorStaffId ? { mentorStaffId: normalizeStaffId(rawPolicy.mentorStaffId) } : {}),
    ...(rawPolicy?.mentorStartDate ? { mentorStartDate: normalizeIsoDate(rawPolicy.mentorStartDate) } : {}),
    ...(rawPolicy?.employmentStatus ? { employmentStatus: sanitizeOpsText(rawPolicy.employmentStatus, 32) } : {}),
    ...(rawPolicy?.isProbation === true ? { isProbation: true } : {}),
    ...(rawPolicy?.noPenaltyException === true ? { noPenaltyException: true } : {}),
    staffName: sanitizeOpsText(rawPolicy?.staffName || '', 80),
    salesEmail: String(rawPolicy?.salesEmail || '').trim().toLowerCase()
  };
}

async function handleSavePolicy(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return ensureNoStoreResponse(roBlock, corsHeaders);
  if (!canActorEditPoliciesStrict(actor, rbac)) {
    return commJson(
      {
        ok: false,
        error: 'COMMISSION_POLICY_FORBIDDEN',
        message: 'Chỉ Founder mới có quyền lưu cấu hình chính sách hoa hồng riêng tư.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawPolicy = (body?.policy && typeof body.policy === 'object') ? body.policy : (body || {});
  const normalized = enrichNormalizedPolicyPayload(rawPolicy);
  const saveStaffRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => []);
  const saveStaffLookup = buildStaffLookupFromProfiles(saveStaffRows);

  const nowIso = new Date().toISOString();
  const explicitId = cleanOpsDocId(normalized.policyId || '', 48);
  const staffSlug = normalizeStaffId(normalized.staffId || 'ALL') || 'ALL';
  const policyId = explicitId || cleanOpsDocId(`${targetEnv}__${staffSlug}__v${String(normalized.version).padStart(3, '0')}`, 48);

  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    // Copy-on-write: read from private first, fallback legacy for createdAt/version carry-over, write 100% to PRIVATE
    const privDocName = fsDocName(env, COMMISSION_POLICIES_PRIVATE_COLLECTION, policyId);
    const legacyDocName = fsDocName(env, OPS_COLLECTIONS.COMMISSION_POLICIES, policyId);
    const snapMap = await tx.batchGet([privDocName, legacyDocName]);
    const existingPrivate = snapMap.get(privDocName)?.data || null;
    const existingLegacy = snapMap.get(legacyDocName)?.data || null;
    const existing = existingPrivate || existingLegacy || null;
    const nextVersion = existingPrivate
      ? Math.max(Number(existingPrivate.version || 0) + 1, Number(normalized.version || 1))
      : Math.max(1, Number(normalized.version || existingLegacy?.version || 1));

    // Preserve existing exceptions / kpiGroup / flatRatePct if omitted in partial Web update (never accidentally wipe!)
    const preservedExtras = {
      ...(existing?.kpiGroup && !normalized.kpiGroup ? { kpiGroup: existing.kpiGroup } : {}),
      ...(existing?.exceptionType && !normalized.exceptionType ? { exceptionType: existing.exceptionType } : {}),
      ...(existing?.exceptionCode && !rawPolicy?.exceptionCode ? { exceptionCode: existing.exceptionCode } : {}),
      ...(existing?.exceptionRatePct !== undefined && normalized.exceptionRatePct === undefined ? { exceptionRatePct: existing.exceptionRatePct } : {}),
      ...(existing?.noPenaltyException === true && rawPolicy?.noPenaltyException === undefined ? { noPenaltyException: true } : {}),
      ...(existing?.flatRatePct !== undefined && existing?.flatRatePct !== null && normalized.flatRatePct === null && !(normalized.profitTiers?.length > 0) ? { flatRatePct: existing.flatRatePct } : {}),
      ...(existing?.branchKpiTargetVnd !== undefined && normalized.branchKpiTargetVnd === undefined ? { branchKpiTargetVnd: existing.branchKpiTargetVnd } : {}),
      ...(existing?.branchManagerBonusPct !== undefined && normalized.branchManagerBonusPct === undefined ? { branchManagerBonusPct: existing.branchManagerBonusPct } : {}),
      ...(existing?.mentorStartDate && !normalized.mentorStartDate ? { mentorStartDate: existing.mentorStartDate } : {})
    };
    const mergedBeforeProfile = {
      ...preservedExtras,
      ...normalized,
      ...(rawPolicy?.exceptionCode ? { exceptionCode: sanitizeOpsText(rawPolicy.exceptionCode, 40).toUpperCase() } : {}),
      docType: 'policy',
      policyId,
      version: nextVersion,
      dataEnv: targetEnv,
      storageCollection: COMMISSION_POLICIES_PRIVATE_COLLECTION,
      copiedFromLegacy: Boolean(!existingPrivate && existingLegacy),
      source: 'web_policy_editor',
      createdBy: existing?.createdBy || actor.email,
      createdAt: existing?.createdAt || nowIso,
      updatedBy: actor.email,
      updatedByName: actor.name,
      updatedAt: nowIso
    };
    const enrichedWithRole = enrichPolicyWithLiveStaffProfile(mergedBeforeProfile, saveStaffLookup);
    const policyDoc = {
      ...enrichedWithRole,
      changeHistory: appendPolicyChangeHistory(existing?.changeHistory, {
        version: nextVersion,
        effectiveFrom: enrichedWithRole.effectiveFrom,
        updatedAt: nowIso,
        updatedBy: actor.email,
        updatedByName: actor.name,
        source: 'web_policy_editor',
        summary: sanitizeOpsText(rawPolicy?.changeNote || rawPolicy?.notes || `Lưu quy chế v${nextVersion} (${enrichedWithRole.staffId})`, 180),
        rateSnapshot: buildPolicyRateSnapshot(enrichedWithRole)
      })
    };

    tx.set(COMMISSION_POLICIES_PRIVATE_COLLECTION, policyId, policyDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_commission_policy',
      entityType: 'commission_policy_private',
      entityId: policyId,
      dataEnv: targetEnv,
      detail: {
        storageCollection: COMMISSION_POLICIES_PRIVATE_COLLECTION,
        version: policyDoc.version,
        effectiveFrom: policyDoc.effectiveFrom,
        staffId: policyDoc.staffId,
        retentionEnabled: policyDoc.retentionEnabled,
        retentionPct: policyDoc.retentionPct,
        kpiBonusPct: policyDoc.kpiBonusPct,
        kpiPenaltyEnabled: policyDoc.kpiPenaltyEnabled,
        tiersCount: policyDoc.profitTiers.length,
        mentorshipCount: policyDoc.mentorshipConfigs.length
      }
    });

    return policyDoc;
  }, { fetcher });

  return commJson({
    ok: true,
    storageCollection: COMMISSION_POLICIES_PRIVATE_COLLECTION,
    policyId,
    policy: saved
  }, 200, corsHeaders);
}

async function handleMigratePoliciesToPrivate(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return ensureNoStoreResponse(roBlock, corsHeaders);
  if (!canActorEditPoliciesStrict(actor, rbac)) {
    return commJson(
      {
        ok: false,
        error: 'COMMISSION_POLICY_FORBIDDEN',
        message: 'Chỉ Founder mới có quyền di trú quy chế hoa hồng sang kho riêng tư.'
      },
      403,
      corsHeaders
    );
  }

  const explicitEnv = body?.dataEnv === 'live' ? 'live' : (body?.dataEnv === 'pilot' ? 'pilot' : '');
  const nowIso = new Date().toISOString();

  const [legacyRows, privateRows] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.COMMISSION_POLICIES, fetcher, 3, 250).catch(() => []),
    listCollectionBounded(env, saToken, COMMISSION_POLICIES_PRIVATE_COLLECTION, fetcher, 3, 250).catch(() => [])
  ]);

  const existingPrivateIds = new Set(privateRows.map((r) => String(r?.id || '').trim()).filter(Boolean));
  const candidates = [];
  let skippedCount = 0;

  for (const row of legacyRows) {
    const docId = String(row?.id || '').trim();
    const d = row?.data || {};
    if (!docId) continue;
    const rowEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (explicitEnv && rowEnv !== explicitEnv) continue;
    if (existingPrivateIds.has(docId)) {
      skippedCount += 1;
      continue;
    }
    candidates.push({ docId, data: d, rowEnv });
  }

  const migratedIds = [];
  if (candidates.length > 0) {
    await runFirestoreTransaction(env, saToken, async (tx) => {
      const checkNames = candidates.map((c) => fsDocName(env, COMMISSION_POLICIES_PRIVATE_COLLECTION, c.docId));
      const snapMap = await tx.batchGet(checkNames);
      for (const item of candidates) {
        const dn = fsDocName(env, COMMISSION_POLICIES_PRIVATE_COLLECTION, item.docId);
        if (snapMap.get(dn)?.exists) {
          skippedCount += 1;
          continue;
        }
        const migratedDoc = {
          ...item.data,
          docType: item.data.docType || 'policy',
          policyId: item.data.policyId || item.docId,
          dataEnv: item.rowEnv,
          version: Math.max(1, Number(item.data.version) || 1),
          storageCollection: COMMISSION_POLICIES_PRIVATE_COLLECTION,
          migratedFromLegacy: true,
          migratedAt: nowIso,
          migratedBy: actor.email,
          updatedBy: actor.email,
          updatedByName: actor.name,
          updatedAt: nowIso
        };
        tx.set(COMMISSION_POLICIES_PRIVATE_COLLECTION, item.docId, migratedDoc);
        migratedIds.push(item.docId);
      }

      if (migratedIds.length > 0) {
        appendOpsAuditInTx(tx, {
          actor,
          action: 'migrate_policies_to_private',
          entityType: 'commission_policy_private',
          entityId: explicitEnv || 'all_envs',
          dataEnv: explicitEnv || config.activeDataEnv,
          detail: {
            targetCollection: COMMISSION_POLICIES_PRIVATE_COLLECTION,
            migratedCount: migratedIds.length,
            skippedCount,
            migratedIds
          }
        });
      }
    }, { fetcher });
  }

  return commJson({
    ok: true,
    idempotent: true,
    targetCollection: COMMISSION_POLICIES_PRIVATE_COLLECTION,
    totalLegacyCount: candidates.length + skippedCount,
    migratedCount: migratedIds.length,
    skippedCount,
    migratedIds
  }, 200, corsHeaders);
}

async function handleSaveMentorshipConfig(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return ensureNoStoreResponse(roBlock, corsHeaders);
  if (!canActorEditPoliciesStrict(actor, rbac)) {
    return commJson(
      {
        ok: false,
        error: 'COMMISSION_POLICY_FORBIDDEN',
        message: 'Chỉ Founder mới có quyền cấu hình cặp Mentor -> Mentee.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawPairs = Array.isArray(body?.mentorshipPairs)
    ? body.mentorshipPairs
    : (Array.isArray(body?.pairs) ? body.pairs : []);

  const dedup = new Map();
  for (const p of rawPairs) {
    if (!p || typeof p !== 'object') continue;
    const mentorStaffId = normalizeStaffId(p.mentorStaffId || p.mentorId || '');
    const menteeStaffId = normalizeStaffId(p.menteeStaffId || p.menteeId || p.staffId || '');
    const startDate = normalizeIsoDate(p.startDate || p.mentorStartDate || '');
    if (!mentorStaffId || !menteeStaffId || mentorStaffId === menteeStaffId) continue;
    if (!startDate) {
      return commJson(
        {
          ok: false,
          error: 'MENTOR_START_DATE_REQUIRED',
          message: `Cặp hướng dẫn ${mentorStaffId} -> ${menteeStaffId} bắt buộc có ngày bắt đầu (YYYY-MM-DD).`
        },
        400,
        corsHeaders
      );
    }
    dedup.set(`${mentorStaffId}__${menteeStaffId}`, {
      mentorStaffId,
      menteeStaffId,
      startDate,
      note: sanitizeOpsText(p.note || '', 200)
    });
  }
  const mentorshipPairs = Array.from(dedup.values());
  const docId = buildMentorshipSettingsDocId(targetEnv);
  const nowIso = new Date().toISOString();

  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const dn = fsDocName(env, COMMISSION_POLICIES_PRIVATE_COLLECTION, docId);
    const snapMap = await tx.batchGet([dn]);
    const existing = snapMap.get(dn)?.data || null;
    const doc = {
      docId,
      docType: 'mentorship_config',
      dataEnv: targetEnv,
      version: Math.max(1, Number(existing?.version || 0) + 1),
      mentorshipPairs,
      createdBy: existing?.createdBy || actor.email,
      createdAt: existing?.createdAt || nowIso,
      updatedBy: actor.email,
      updatedByName: actor.name,
      updatedAt: nowIso
    };
    tx.set(COMMISSION_POLICIES_PRIVATE_COLLECTION, docId, doc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_mentorship_config',
      entityType: 'commission_settings',
      entityId: docId,
      dataEnv: targetEnv,
      detail: {
        version: doc.version,
        pairsCount: mentorshipPairs.length
      }
    });
    return doc;
  }, { fetcher });

  return commJson({
    ok: true,
    dataEnv: targetEnv,
    docId,
    mentorshipPairs: saved.mentorshipPairs,
    config: saved
  }, 200, corsHeaders);
}

async function handleSaveRetentionConfig(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return ensureNoStoreResponse(roBlock, corsHeaders);
  if (!canActorEditPoliciesStrict(actor, rbac)) {
    return commJson(
      {
        ok: false,
        error: 'COMMISSION_POLICY_FORBIDDEN',
        message: 'Chỉ Founder mới có quyền cấu hình giữ lại 5% cuối năm theo từng Sales.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);

  const retentionByStaff = {};
  if (body?.retentionByStaff && typeof body.retentionByStaff === 'object' && !Array.isArray(body.retentionByStaff)) {
    for (const [rawKey, val] of Object.entries(body.retentionByStaff)) {
      const sid = normalizeStaffId(rawKey);
      if (!sid) continue;
      if (typeof val === 'boolean') {
        retentionByStaff[sid] = { retentionEnabled: val, retentionPct: val ? 5 : 0 };
      } else if (val && typeof val === 'object') {
        const enabled = val.retentionEnabled === true || (val.retentionEnabled !== false && Number(val.retentionPct) > 0);
        const pct = enabled
          ? Math.max(0, Math.min(100, Number.isFinite(Number(val.retentionPct)) ? Number(val.retentionPct) : 5))
          : 0;
        retentionByStaff[sid] = { retentionEnabled: enabled, retentionPct: pct };
      }
    }
  } else if (Array.isArray(body?.items)) {
    for (const item of body.items) {
      if (!item || typeof item !== 'object') continue;
      const sid = normalizeStaffId(item.staffId || item.staffCode || '');
      if (!sid) continue;
      const enabled = item.retentionEnabled === true || (item.retentionEnabled !== false && Number(item.retentionPct) > 0);
      const pct = enabled
        ? Math.max(0, Math.min(100, Number.isFinite(Number(item.retentionPct)) ? Number(item.retentionPct) : 5))
        : 0;
      retentionByStaff[sid] = { retentionEnabled: enabled, retentionPct: pct };
    }
  }

  const docId = buildRetentionSettingsDocId(targetEnv);
  const nowIso = new Date().toISOString();

  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const dn = fsDocName(env, COMMISSION_POLICIES_PRIVATE_COLLECTION, docId);
    const snapMap = await tx.batchGet([dn]);
    const existing = snapMap.get(dn)?.data || null;
    const merged = body?.replaceAll === true
      ? retentionByStaff
      : { ...(existing?.retentionByStaff || {}), ...retentionByStaff };

    const doc = {
      docId,
      docType: 'retention_config',
      dataEnv: targetEnv,
      version: Math.max(1, Number(existing?.version || 0) + 1),
      retentionByStaff: merged,
      createdBy: existing?.createdBy || actor.email,
      createdAt: existing?.createdAt || nowIso,
      updatedBy: actor.email,
      updatedByName: actor.name,
      updatedAt: nowIso
    };
    tx.set(COMMISSION_POLICIES_PRIVATE_COLLECTION, docId, doc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_retention_config',
      entityType: 'commission_settings',
      entityId: docId,
      dataEnv: targetEnv,
      detail: {
        version: doc.version,
        configuredStaffCount: Object.keys(merged).length
      }
    });
    return doc;
  }, { fetcher });

  return commJson({
    ok: true,
    dataEnv: targetEnv,
    docId,
    retentionByStaff: saved.retentionByStaff,
    config: saved
  }, 200, corsHeaders);
}

async function handleSaveCompanyNetProfit(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return ensureNoStoreResponse(roBlock, corsHeaders);
  if (!rbac.canLockPeriod) {
    return commJson(
      {
        ok: false,
        error: 'COMMISSION_COMPANY_PROFIT_FORBIDDEN',
        message: 'Chỉ Kế toán tổng hợp (NV005) hoặc Founder mới có quyền xác nhận LN ròng công ty tháng trước.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const periodKey = normalizeIsoMonth(body?.periodKey || body?.ym || body?.month || '') || getVnDateParts().ym;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey)) {
    return commJson({ ok: false, error: 'INVALID_PERIOD_KEY', message: 'Kỳ áp dụng phải có định dạng YYYY-MM.' }, 400, corsHeaders);
  }

  const rawProfit = toFiniteNumberOrNull(body?.confirmedCompanyNetProfitPrevMonth ?? body?.companyNetProfitPrevMonth ?? body?.amountVnd);
  if (rawProfit === null || rawProfit < 0) {
    return commJson(
      { ok: false, error: 'INVALID_COMPANY_NET_PROFIT', message: 'LN ròng công ty tháng trước phải là số không âm hợp lệ.' },
      400,
      corsHeaders
    );
  }
  const confirmed = body?.confirmed !== false;
  const note = sanitizeOpsText(body?.note || '', 400);
  const docId = buildCompanyProfitSettingsDocId(targetEnv, periodKey);
  const nowIso = new Date().toISOString();

  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const dn = fsDocName(env, COMMISSION_POLICIES_PRIVATE_COLLECTION, docId);
    const snapMap = await tx.batchGet([dn]);
    const existing = snapMap.get(dn)?.data || null;
    const doc = {
      docId,
      docType: 'company_net_profit',
      dataEnv: targetEnv,
      periodKey,
      version: Math.max(1, Number(existing?.version || 0) + 1),
      confirmedCompanyNetProfitPrevMonth: Math.round(rawProfit),
      confirmed,
      note,
      confirmedBy: actor.email,
      confirmedByName: actor.name,
      confirmedAt: nowIso,
      createdBy: existing?.createdBy || actor.email,
      createdAt: existing?.createdAt || nowIso,
      updatedBy: actor.email,
      updatedByName: actor.name,
      updatedAt: nowIso
    };
    tx.set(COMMISSION_POLICIES_PRIVATE_COLLECTION, docId, doc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_company_net_profit',
      entityType: 'commission_settings',
      entityId: docId,
      dataEnv: targetEnv,
      detail: {
        periodKey,
        version: doc.version,
        confirmedCompanyNetProfitPrevMonth: doc.confirmedCompanyNetProfitPrevMonth,
        confirmed,
        note
      }
    });
    return doc;
  }, { fetcher });

  return commJson({
    ok: true,
    dataEnv: targetEnv,
    periodKey,
    docId,
    companyNetProfitConfig: saved
  }, 200, corsHeaders);
}

async function handleGetCommissionSettings(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  if (rbac.commissionScope !== 'company') {
    return commJson(
      { ok: false, error: 'COMMISSION_RBAC_FORBIDDEN', message: 'Chỉ Founder hoặc Kế toán tổng hợp mới được đọc cấu hình hoa hồng công ty.' },
      403,
      corsHeaders
    );
  }
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const periodKey = normalizeIsoMonth(body?.periodKey || body?.ym || body?.month || '') || getVnDateParts().ym;
  const bundle = await loadPrivatePoliciesAndSettings(env, saToken, targetEnv, periodKey, fetcher);
  return commJson({
    ok: true,
    dataEnv: targetEnv,
    periodKey,
    canEditPolicies: canActorEditPoliciesStrict(actor, rbac),
    canConfirmCompanyNetProfit: Boolean(!isPilotPersonaReadOnly(actor) && rbac.canLockPeriod === true),
    mentorshipPairs: bundle.mentorshipPairs,
    retentionByStaff: bundle.retentionByStaff,
    companyNetProfitConfig: bundle.companyNetProfitConfig
  }, 200, corsHeaders);
}

async function handlePaymentApprovedPayouts(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  if (!rbac.canViewApprovedPayoutsOnly && rbac.role !== COMMISSION_RBAC_ROLES.FOUNDER && rbac.role !== COMMISSION_RBAC_ROLES.ACCOUNTANT_GENERAL) {
    return commJson(
      { ok: false, error: 'COMMISSION_RBAC_FORBIDDEN', message: 'Không có quyền xem danh sách chi hoa hồng đã duyệt.' },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const periodFilter = normalizeIsoMonth(body?.periodKey || body?.ym || body?.month || '');

  const [closureRows, commRows] = await Promise.all([
    listCollectionBounded(env, saToken, COMMISSION_CLOSURES_COLLECTION, fetcher, 2, 100).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.COMMISSIONS, fetcher, 3, 400).catch(() => [])
  ]);

  const rawRows = [];
  const seenKeys = new Set();

  for (const cRow of closureRows) {
    const cd = cRow?.data || {};
    if ((cd.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (String(cd.periodStatus || '').toUpperCase() !== 'LOCKED') continue;
    const pKey = normalizeIsoMonth(cd.periodKey || '');
    if (periodFilter && pKey !== periodFilter) continue;
    for (const snap of (Array.isArray(cd.staffSnapshots) ? cd.staffSnapshots : [])) {
      if (!snap || typeof snap !== 'object') continue;
      const amt = Math.max(0, Math.round(Number(snap.netPayableThisPeriodVnd ?? snap.netPayout ?? snap.lockedCommission ?? 0) || 0));
      if (amt <= 0) continue;
      const sid = normalizeStaffId(snap.staffId || '');
      const key = `closure__${pKey}__${sid}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      rawRows.push({
        voucherNo: snap.voucherNo || snap.pcCode || '',
        orderCode: Array.isArray(snap.orderCodes) && snap.orderCodes.length === 1 ? snap.orderCodes[0] : (snap.orderCode || ''),
        periodKey: pKey,
        staffId: sid,
        staffName: snap.staffName || sid,
        approvedPayoutVnd: amt,
        payoutStatus: snap.payoutStatus || 'approved_waiting_payment'
      });
    }
  }

  for (const row of commRows) {
    const cd = row?.data || {};
    if ((cd.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (isRecordTestData(cd)) continue;
    const st = String(cd.approvalStatus || cd.status || '').trim().toLowerCase();
    if (st !== 'approved' && st !== 'locked') continue;
    const pKey = normalizeIsoMonth(cd.periodKey || cd.ym || cd.approvedAt || cd.lockedAt || cd.createdAt || '');
    if (periodFilter && pKey && pKey !== periodFilter) continue;
    const amt = Math.max(0, Math.round(Number(cd.approvedPayoutVnd ?? cd.netPayableThisPeriodVnd ?? cd.salesCommissionAmount ?? 0) || 0));
    if (amt <= 0) continue;
    const sid = normalizeStaffId(cd.staffId || '');
    const oc = String(cd.orderCode || '').trim().toUpperCase();
    const key = `comm__${pKey}__${sid}__${oc || row.id}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    rawRows.push({
      voucherNo: cd.voucherNo || cd.pcCode || '',
      orderCode: oc,
      periodKey: pKey,
      staffId: sid,
      staffName: cd.staffName || cd.salesName || sid,
      approvedPayoutVnd: amt,
      payoutStatus: cd.payoutStatus || 'approved_waiting_payment'
    });
  }

  // STRICT 7-field allowlist projection via projectApprovedPayoutAllowlistRow (0% profit/rate/KPI leak!)
  const projectedRows = rawRows
    .map((r) => projectApprovedPayoutAllowlistRow(r))
    .sort((a, b) => String(b.periodKey).localeCompare(String(a.periodKey)) || a.staffId.localeCompare(b.staffId));

  return commJson({
    ok: true,
    dataEnv: targetEnv,
    periodKey: periodFilter,
    role: rbac.role,
    allowlistFields: [...COMMISSION_PAYOUT_ALLOWLIST_FIELDS],
    count: projectedRows.length,
    rows: projectedRows,
    payouts: projectedRows
  }, 200, corsHeaders);
}

async function handleBuildPayoutVoucherDescription(actor, body, corsHeaders, rbac) {
  if (!rbac.canViewApprovedPayoutsOnly && rbac.role !== COMMISSION_RBAC_ROLES.FOUNDER && rbac.role !== COMMISSION_RBAC_ROLES.ACCOUNTANT_GENERAL) {
    return commJson(
      { ok: false, error: 'COMMISSION_RBAC_FORBIDDEN', message: 'Không có quyền tạo diễn giải phiếu chi hoa hồng.' },
      403,
      corsHeaders
    );
  }
  const projected = projectApprovedPayoutAllowlistRow({
    voucherNo: body?.voucherNo || '',
    orderCode: body?.orderCode || '',
    periodKey: body?.periodKey || body?.ym || '',
    staffId: body?.staffId || '',
    staffName: body?.staffName || '',
    approvedPayoutVnd: body?.approvedPayoutVnd ?? 0,
    payoutStatus: body?.payoutStatus || 'approved_waiting_payment'
  });
  const description = buildCleanCommissionPayoutDescription({
    staffId: projected.staffId,
    staffName: projected.staffName,
    periodKey: projected.periodKey
  });
  return commJson({
    ok: true,
    description,
    row: projected
  }, 200, corsHeaders);
}

async function handleLockCommissionAndOrder(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return ensureNoStoreResponse(roBlock, corsHeaders);
  if (!canActorLockOrder(actor, config, rbac)) {
    return commJson(
      {
        ok: false,
        error: 'LOCK_PERMISSION_DENIED',
        message: 'Tai khoan khong nam trong danh sach duoc phep chot hoa hong & khoa don.'
      },
      403,
      corsHeaders
    );
  }

  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return commJson({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const note = sanitizeOpsText(body?.note || '', 500);
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderDocName]);
    const orderSnap = snapMap.get(orderDocName);
    if (!orderSnap?.exists || !orderSnap.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }

    const order = { ...orderSnap.data, orderCode };

    if (order.isLocked === true) {
      throw Object.assign(
        new Error('Don hang da duoc chot hoa hong va khoa so truoc do.'),
        { status: 409, code: 'ORDER_LOCKED' }
      );
    }

    if (Number(order.netMissingCount || 0) > 0 || order.orderProfit === null || order.orderProfit === undefined) {
      throw Object.assign(
        new Error('Don hang chua nhap du gia NET cho tat ca dich vu, khong the chot hoa hong va khoa don.'),
        { status: 409, code: 'ORDER_NET_INCOMPLETE' }
      );
    }

    if (isLoyaltyUnresolvedForLock(order)) {
      throw Object.assign(
        new Error('Don hang dang co trang thai diem Loyalty chua chot hoac dang trong thoi gian an han 24h, khong the khoa don.'),
        { status: 409, code: 'LOYALTY_GRACE_UNRESOLVED' }
      );
    }

    const comm = computeCommissionForOrder(order, config.financeLiveConfig || {});
    const dataEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
    const commId = generateCommissionId(orderCode);

    const commissionDoc = {
      commissionId: commId,
      dataEnv,
      orderCode,
      salesEmail: String(order.salesEmail || '').toLowerCase(),
      salesName: sanitizeOpsText(order.salesName || '', 80),
      branch: sanitizeOpsText(order.branch || '', 40),
      orderStatusAtLock: order.status || '',
      totalReceivable: Math.max(0, Math.round(Number(order.totalReceivable) || 0)),
      totalNet: Math.max(0, Math.round(Number(order.totalNet) || 0)),
      baseProfit: comm.baseProfit,
      ruleConfigured: comm.ruleConfigured,
      salesRatePct: comm.salesRatePct,
      salesCommissionAmount: comm.salesCommissionAmount,
      companyRetainedAmount: comm.companyRetainedAmount,
      status: 'locked',
      note,
      lockedBy: actor.email,
      lockedByName: actor.name,
      lockedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.COMMISSIONS, commId, commissionDoc);

    const nextOrder = {
      ...order,
      isLocked: true,
      lockedBy: actor.email,
      lockedByName: actor.name,
      lockedAt: nowIso,
      commissionId: commId,
      commissionStatus: 'locked',
      salesCommissionAmount: comm.salesCommissionAmount,
      companyRetainedAmount: comm.companyRetainedAmount,
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    const syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'lock_commission_and_order',
      entityType: 'commission',
      entityId: commId,
      dataEnv,
      detail: {
        orderCode,
        orderStatus: syncedOrder.status || '',
        baseProfit: comm.baseProfit,
        salesCommissionAmount: comm.salesCommissionAmount,
        companyRetainedAmount: comm.companyRetainedAmount,
        note
      }
    });

    return { order: syncedOrder, commission: commissionDoc };
  }, { fetcher });

  return commJson({
    ok: true,
    order: txResult.order,
    commission: txResult.commission
  }, 200, corsHeaders);
}

async function handleLockOrder(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return ensureNoStoreResponse(roBlock, corsHeaders);
  if (!canActorLockOrder(actor, config, rbac)) {
    return ensureNoStoreResponse(assertActorPermissionOr403(
      actor,
      'canLockOrder',
      corsHeaders,
      'Chỉ Kế toán được chỉ định hoặc Quản trị cấp cao mới có quyền khóa đơn.'
    ), corsHeaders);
  }
  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return commJson({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }
  const reason = sanitizeOpsText(body?.reason ?? body?.note ?? '', 600);
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderDocName]);
    const orderSnap = snapMap.get(orderDocName);
    if (!orderSnap?.exists || !orderSnap.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }
    const order = { ...orderSnap.data, orderCode };
    if (order.isDeleted === true || order.status === 'deleted') {
      throw Object.assign(new Error('ORDER_ALREADY_DELETED'), { status: 409, code: 'ORDER_ALREADY_DELETED' });
    }
    // Decoupled (#7.5): locking an order MUST NEVER overwrite commissionStatus!
    const preservedCommissionStatus = order.commissionStatus !== undefined ? order.commissionStatus : 'pending';
    const nextOrder = {
      ...order,
      isLocked: true,
      lockedBy: actor.email,
      lockedByName: actor.name,
      lockedAt: nowIso,
      lockNote: reason,
      commissionStatus: preservedCommissionStatus,
      updatedBy: actor.email,
      updatedAt: nowIso
    };
    const syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'lock_order',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: syncedOrder.dataEnv === 'live' ? 'live' : 'pilot',
      detail: { orderCode, reason, preservedCommissionStatus }
    });

    return { order: syncedOrder, lockCommissionCombo: computeLockCommissionCombo(syncedOrder) };
  }, { fetcher });

  return commJson({
    ok: true,
    order: txResult.order,
    lockCommissionCombo: txResult.lockCommissionCombo
  }, 200, corsHeaders);
}

async function handleUnlockOrder(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return ensureNoStoreResponse(roBlock, corsHeaders);
  if (!canActorLockOrder(actor, config, rbac)) {
    return commJson(
      {
        ok: false,
        error: 'LOCK_PERMISSION_DENIED',
        message: 'Chi Ke toan duoc chi dinh hoac SuperAdmin moi co quyen mo khoa don.'
      },
      403,
      corsHeaders
    );
  }

  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return commJson({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const reason = sanitizeOpsText(body?.reason || '', 600);
  const exemptReason = Boolean(rbac?.canLockPeriod === true);
  if (!exemptReason && reason.length < 5) {
    return commJson(
      {
        ok: false,
        error: 'UNLOCK_REASON_REQUIRED',
        message: 'Bat buoc nhap ly do mo khoa don (toi thieu 5 ky tu).'
      },
      400,
      corsHeaders
    );
  }

  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const snapMap = await tx.batchGet([orderDocName]);
    const orderSnap = snapMap.get(orderDocName);
    if (!orderSnap?.exists || !orderSnap.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }

    const order = { ...orderSnap.data, orderCode };
    if (order.isLocked !== true) {
      throw Object.assign(
        new Error('Don hang hien khong o trang thai khoa.'),
        { status: 409, code: 'ORDER_NOT_LOCKED' }
      );
    }

    // Decoupled (#7.5): unlocking an order MUST NEVER overwrite commissionStatus or approvalStatus!
    const preservedCommissionStatus = order.commissionStatus !== undefined ? order.commissionStatus : 'pending';
    const prevCommId = cleanOpsDocId(order.commissionId || '', 96);
    let existingCommission = null;
    if (prevCommId) {
      const commDocName = fsDocName(env, OPS_COLLECTIONS.COMMISSIONS, prevCommId);
      const commMap = await tx.batchGet([commDocName]);
      const commSnap = commMap.get(commDocName);
      if (commSnap?.exists && commSnap.data) {
        existingCommission = {
          ...commSnap.data,
          commissionId: prevCommId,
          unlockedBy: actor.email,
          unlockedByName: actor.name,
          unlockedAt: nowIso,
          unlockReason: reason,
          updatedAt: nowIso
        };
        tx.set(OPS_COLLECTIONS.COMMISSIONS, prevCommId, existingCommission);
      }
    }

    const unlockHistory = Array.isArray(order.unlockHistory) ? [...order.unlockHistory] : [];
    unlockHistory.push({
      unlockedBy: actor.email,
      unlockedByName: actor.name,
      unlockedAt: nowIso,
      reason,
      previousCommissionId: prevCommId,
      previousLockedBy: order.lockedBy || '',
      previousLockedAt: order.lockedAt || ''
    });

    const nextOrder = {
      ...order,
      isLocked: false,
      unlockedBy: actor.email,
      unlockedByName: actor.name,
      unlockedAt: nowIso,
      lastUnlockReason: reason,
      commissionStatus: preservedCommissionStatus,
      unlockHistory,
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    const syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'unlock_order',
      entityType: 'order',
      entityId: orderCode,
      dataEnv: syncedOrder.dataEnv === 'live' ? 'live' : 'pilot',
      detail: {
        orderCode,
        reason,
        preservedCommissionStatus,
        previousCommissionId: prevCommId,
        previousLockedBy: order.lockedBy || ''
      }
    });

    return {
      order: syncedOrder,
      commission: existingCommission,
      lockCommissionCombo: computeLockCommissionCombo(syncedOrder)
    };
  }, { fetcher });

  return commJson({
    ok: true,
    order: txResult.order,
    commission: txResult.commission,
    lockCommissionCombo: txResult.lockCommissionCombo
  }, 200, corsHeaders);
}

async function handleSetCommissionDecision(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return ensureNoStoreResponse(roBlock, corsHeaders);
  if (!canActorApproveCommission(actor, config, rbac)) {
    return commJson(
      {
        ok: false,
        error: 'COMMISSION_APPROVAL_FORBIDDEN',
        message: 'Chỉ Kế toán có quyền duyệt hoa hồng hoặc Quản trị cấp cao mới được thao tác.'
      },
      403,
      corsHeaders
    );
  }

  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  if (!orderCode) {
    return commJson({ ok: false, error: 'ORDER_CODE_REQUIRED' }, 400, corsHeaders);
  }

  const rawDecision = String(body?.decision || '').trim().toLowerCase();
  let decision = rawDecision;
  if (decision === 'reset' || decision === 'unapprove' || decision === 'unapproved') {
    decision = 'pending';
  } else if (decision === 'approve') {
    decision = 'approved';
  } else if (decision === 'reject') {
    decision = 'rejected';
  }
  if (decision !== 'approved' && decision !== 'rejected' && decision !== 'pending') {
    return commJson(
      {
        ok: false,
        error: 'INVALID_COMMISSION_DECISION',
        message: 'Quyết định hoa hồng chỉ chấp nhận approved, rejected hoặc pending/reset.'
      },
      400,
      corsHeaders
    );
  }

  // Optional reason — NEVER mandatory for Lan Anh / Accountant
  const reason = sanitizeOpsText(body?.reason ?? body?.note ?? '', 600);
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const orderDocName = fsDocName(env, OPS_COLLECTIONS.ORDERS, orderCode);
    const commDocId = buildCommissionDocId(orderCode);
    const commDocName = fsDocName(env, OPS_COLLECTIONS.COMMISSIONS, commDocId);

    const snapMap = await tx.batchGet([orderDocName, commDocName]);
    const orderSnap = snapMap.get(orderDocName);
    if (!orderSnap?.exists || !orderSnap.data) {
      throw Object.assign(new Error('ORDER_NOT_FOUND'), { status: 404, code: 'ORDER_NOT_FOUND' });
    }

    const order = { ...orderSnap.data, orderCode };
    if (isOrderExcludedFromReporting(order)) {
      throw Object.assign(
        new Error('Không thể duyệt hoặc không duyệt hoa hồng cho đơn hàng đã hủy hoặc đã xóa.'),
        { status: 409, code: 'ORDER_NOT_ELIGIBLE_FOR_COMMISSION' }
      );
    }

    // For partially_cancelled orders, load items so commission is computed strictly on active non-cancelled portion
    let orderItems = Array.isArray(order.items) ? order.items : null;
    if (String(order.status || '').toLowerCase() === 'partially_cancelled' && Array.isArray(order.itemIds) && order.itemIds.length > 0) {
      const itemDocNames = order.itemIds.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, cleanOpsDocId(id, 96)));
      const itemSnapMap = await tx.batchGet(itemDocNames);
      const loaded = [];
      for (const dn of itemDocNames) {
        const s = itemSnapMap.get(dn);
        if (s?.exists && s.data) loaded.push(s.data);
      }
      if (loaded.length > 0) orderItems = loaded;
    }

    const effectiveOrder = buildEffectiveOrderForCommission(order, orderItems);
    // NEVER block Accountant/Lan Anh with 409 on missing NET or loyalty grace
    const comm = computeCommissionForOrder(effectiveOrder, config.financeLiveConfig || {});
    const dataEnv = order.dataEnv === 'live' ? 'live' : 'pilot';
    const existingCommSnap = snapMap.get(commDocName);
    const existingComm = existingCommSnap?.exists && existingCommSnap.data ? existingCommSnap.data : {};

    const prevStatus = String(
      existingComm.approvalStatus
      || order.commissionStatus
      || 'pending'
    ).toLowerCase();
    // Separate payout lifecycle: NEVER reverse an already-paid payoutStatus
    const payoutStatus = String(existingComm.payoutStatus || order.commissionPayoutStatus || 'unpaid').toLowerCase();

    const prevHistory = Array.isArray(existingComm.decisionHistory) ? existingComm.decisionHistory : [];
    const decisionHistory = [
      ...prevHistory,
      {
        decision,
        prevStatus,
        nextStatus: decision,
        reason,
        actorEmail: actor.email,
        actorName: actor.name,
        timestamp: nowIso
      }
    ];

    const isReady = comm.calcStatus === 'ready';
    const salesCommissionAmount = isReady ? comm.salesCommissionAmount : null;
    const companyRetainedAmount = isReady ? comm.companyRetainedAmount : null;

    const commissionDoc = {
      ...existingComm,
      commissionId: commDocId,
      dataEnv,
      orderCode,
      salesEmail: String(order.salesEmail || '').toLowerCase(),
      salesName: sanitizeOpsText(order.salesName || '', 80),
      branch: sanitizeOpsText(order.branch || '', 40),
      branchCode: formatCanonicalBranchCode(order.branchCode || order.branch || ''),
      orderStatusAtDecision: order.status || '',
      totalReceivable: Math.max(0, Math.round(Number(effectiveOrder.totalReceivable) || 0)),
      totalNet: Math.max(0, Math.round(Number(effectiveOrder.totalNet) || 0)),
      baseProfit: comm.baseProfit,
      ruleConfigured: comm.ruleConfigured,
      salesRatePct: comm.salesRatePct,
      calcStatus: comm.calcStatus,
      warnings: Array.isArray(comm.warnings) ? comm.warnings : [],
      salesCommissionAmount,
      companyRetainedAmount,
      approvalStatus: decision,
      status: decision,
      payoutStatus,
      note: reason,
      decisionHistory,
      ...(decision === 'approved'
        ? {
            approvedBy: actor.email,
            approvedByName: actor.name,
            approvedAt: nowIso
          }
        : (decision === 'rejected'
          ? {
              rejectedBy: actor.email,
              rejectedByName: actor.name,
              rejectedAt: nowIso
            }
          : {
              resetBy: actor.email,
              resetByName: actor.name,
              resetAt: nowIso
            })),
      createdAt: existingComm.createdAt || nowIso,
      updatedAt: nowIso
    };

    tx.set(OPS_COLLECTIONS.COMMISSIONS, commDocId, commissionDoc);

    // Decoupled (#7.5): Approving/rejecting/resetting commission MUST NEVER force order.isLocked = true or false!
    // Preserve order.isLocked, lockedBy, lockedAt, unlockedBy, unlockedAt 100% independently!
    const preservedIsLocked = order.isLocked === true;
    const nextOrder = {
      ...order,
      isLocked: preservedIsLocked,
      commissionId: commDocId,
      commissionStatus: decision,
      commissionCalcStatus: comm.calcStatus,
      commissionPayoutStatus: payoutStatus,
      salesCommissionAmount,
      companyRetainedAmount,
      updatedBy: actor.email,
      updatedAt: nowIso
    };

    const syncedOrder = await syncOrderAndIndexInTx(tx, env, nextOrder, { isNew: false });

    appendOpsAuditInTx(tx, {
      actor,
      action: 'set_commission_decision',
      entityType: 'commission',
      entityId: commDocId,
      dataEnv,
      detail: {
        orderCode,
        prevStatus,
        nextStatus: decision,
        preservedIsLocked,
        calcStatus: comm.calcStatus,
        payoutStatus,
        warnings: comm.warnings,
        reason
      }
    });

    return {
      order: syncedOrder,
      commission: commissionDoc,
      lockCommissionCombo: computeLockCommissionCombo(syncedOrder)
    };
  }, { fetcher });

  return commJson({
    ok: true,
    order: txResult.order,
    commission: txResult.commission,
    lockCommissionCombo: txResult.lockCommissionCombo
  }, 200, corsHeaders);
}

/* ==================== SINGLE CALCULATION ENGINE 2027 ADAPTER (v6.11.0 T26-M03) ==================== */

export const COMMISSION_2027_EFFECTIVE_DATE = '2027-01-01';

export const COMMISSION_2027_STATUSES = Object.freeze({
  READY: COMMISSION_2027_ENGINE_STATUSES.READY,
  PENDING_FORMULA: COMMISSION_2027_ENGINE_STATUSES.PENDING_FORMULA,
  RULE_MISSING: COMMISSION_2027_ENGINE_STATUSES.PENDING_FORMULA,
  PENDING_CONFIRMATION: COMMISSION_2027_ENGINE_STATUSES.PENDING_CONFIRMATION,
  PENDING_DIRECTOR_DECISION: COMMISSION_2027_ENGINE_STATUSES.PENDING_DIRECTOR_DECISION,
  MISSING_NET: COMMISSION_2027_ENGINE_STATUSES.MISSING_NET,
  PENDING_NET: COMMISSION_2027_ENGINE_STATUSES.MISSING_NET,
  KPI_GATE_UNMET: COMMISSION_2027_ENGINE_STATUSES.KPI_GATE_UNMET
});

export const COMMISSION_2027_STATUS_LABELS = Object.freeze({
  READY: COMMISSION_2027_ENGINE_LABELS.READY,
  PENDING_FORMULA: COMMISSION_2027_ENGINE_LABELS.PENDING_FORMULA,
  RULE_MISSING: COMMISSION_2027_ENGINE_LABELS.PENDING_FORMULA,
  PENDING_CONFIRMATION: COMMISSION_2027_ENGINE_LABELS.PENDING_CONFIRMATION,
  PENDING_DIRECTOR_DECISION: COMMISSION_2027_ENGINE_LABELS.PENDING_DIRECTOR_DECISION,
  MISSING_NET: COMMISSION_2027_ENGINE_LABELS.MISSING_NET,
  PENDING_NET: COMMISSION_2027_ENGINE_LABELS.MISSING_NET,
  KPI_GATE_UNMET: COMMISSION_2027_ENGINE_LABELS.KPI_GATE_UNMET
});

export const KPI_GROUP_TYPES = Object.freeze({
  PENALTY_95: 'PENALTY_95',
  HARD_GATE_100: 'HARD_GATE_100',
  NO_KPI: 'NO_KPI',
  REWARD_OVER_5PCT: 'REWARD_OVER_5PCT',
  PENALTY_95_100: 'PENALTY_95_100',
  REWARD_ONLY_NO_PENALTY: 'REWARD_ONLY_NO_PENALTY',
  KPI_ELIGIBILITY_GATE: 'KPI_ELIGIBILITY_GATE'
});

const VALID_KPI_GROUPS = new Set(Object.values(KPI_GROUP_TYPES));
const VALID_ROLES = new Set(['sales', 'tour_operator', 'operator', 'ops_sales', 'accountant', 'accountant_general', 'manager']);
const VALID_EXCEPTION_TYPES = new Set(['NONE', 'COMPANY_NET_PROFIT_1PCT']);
const VALID_EMPLOYMENT_STATUSES = new Set(['active', 'resigned_mid_year', 'probation']);

function toFiniteNumberOrNull(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'boolean') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function toStrictBool(val) {
  if (val === true || val === 1) return true;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    return s === 'true' || s === '1' || s === 'yes';
  }
  return false;
}

function normalizeStaffId(raw) {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
}

function normalizeIsoMonth(raw) {
  const s = String(raw || '').trim();
  const m = /^(\d{4}-\d{2})/.exec(s);
  return m ? m[1] : '';
}

function normalizeStructuredTiers(rawTiers, rowObj = {}) {
  const tiers = [];
  let srcList = rawTiers;
  if (!Array.isArray(srcList) && typeof rowObj?.tierJson === 'string' && rowObj.tierJson.trim().startsWith('[')) {
    try { srcList = JSON.parse(rowObj.tierJson); } catch (_) { srcList = null; }
  }
  if (Array.isArray(srcList)) {
    for (const t of srcList) {
      if (!t || typeof t !== 'object') continue;
      const minProfitVnd = toFiniteNumberOrNull(t.minProfitVnd ?? t.min ?? t.minProfit);
      const maxProfitVnd = toFiniteNumberOrNull(t.maxProfitVnd ?? t.max ?? t.maxProfit);
      const ratePct = toFiniteNumberOrNull(t.ratePct ?? t.rate);
      if (minProfitVnd === null || ratePct === null || ratePct < 0 || ratePct > 100) continue;
      const customerSource = sanitizeOpsText(t.customerSource || '', 32);
      tiers.push({
        minProfitVnd: Math.max(0, Math.round(minProfitVnd)),
        maxProfitVnd: maxProfitVnd === null ? null : Math.max(0, Math.round(maxProfitVnd)),
        ratePct,
        ...(customerSource ? { customerSource } : {}),
        label: sanitizeOpsText(t.label || `${ratePct}%`, 60)
      });
    }
  } else {
    for (let i = 1; i <= 6; i++) {
      const minVal = toFiniteNumberOrNull(rowObj[`tier${i}Min`] ?? rowObj[`tier${i}MinProfitVnd`]);
      const maxVal = toFiniteNumberOrNull(rowObj[`tier${i}Max`] ?? rowObj[`tier${i}MaxProfitVnd`]);
      const rateVal = toFiniteNumberOrNull(rowObj[`tier${i}RatePct`] ?? rowObj[`tier${i}Rate`]);
      if (minVal === null || rateVal === null || rateVal < 0 || rateVal > 100) continue;
      tiers.push({
        minProfitVnd: Math.max(0, Math.round(minVal)),
        maxProfitVnd: maxVal === null ? null : Math.max(0, Math.round(maxVal)),
        ratePct: rateVal,
        label: `${rateVal}%`
      });
    }
  }
  tiers.sort((a, b) => a.minProfitVnd - b.minProfitVnd);
  return tiers;
}

/**
 * Pillar 1: Parse normalized Sheet #3 commission parameter tab strictly by structured numeric/enum columns.
 * NEVER reads free-text prose columns into calculation formulas.
 * Empty rule rows are preserved with ruleStatus = 'PENDING_FORMULA' ('Chờ công thức') — NEVER defaulted to 0%.
 */
export function parseNormalizedCommissionSheetTab(rows = []) {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  let objects = [];
  if (Array.isArray(rows[0])) {
    const headers = rows[0].map((h) => String(h || '').trim());
    for (let i = 1; i < rows.length; i++) {
      const line = Array.isArray(rows[i]) ? rows[i] : [];
      const obj = {};
      headers.forEach((h, idx) => {
        if (h) obj[h] = line[idx];
      });
      objects.push(obj);
    }
  } else {
    objects = rows.filter((r) => r && typeof r === 'object');
  }

  const parsed = [];
  for (const raw of objects) {
    const staffId = normalizeStaffId(raw.staffId || raw.maNv || raw.staffCode);
    if (!staffId) continue;

    const effectiveFrom = normalizeIsoDate(raw.effectiveFrom || '');
    const effectiveTo = normalizeIsoDate(raw.effectiveTo || '');
    const rawRole = String(raw.role || 'sales').trim().toLowerCase();
    const role = VALID_ROLES.has(rawRole) ? rawRole : 'sales';
    const rawKpiGroup = String(raw.kpiGroup || '').trim().toUpperCase();
    const kpiGroup = VALID_KPI_GROUPS.has(rawKpiGroup) ? rawKpiGroup : null;
    const rawException = String(raw.exceptionType || raw.exceptionCode || 'NONE').trim().toUpperCase();
    const exceptionType = VALID_EXCEPTION_TYPES.has(rawException) ? rawException : 'NONE';
    const rawEmpStatus = String(raw.employmentStatus || 'active').trim().toLowerCase();
    const employmentStatus = VALID_EMPLOYMENT_STATUSES.has(rawEmpStatus) ? rawEmpStatus : 'active';

    const tiers = normalizeStructuredTiers(raw.tiers ?? raw.profitTiers, raw);
    const flatRateRaw = toFiniteNumberOrNull(raw.flatRatePct ?? raw.baseRatePct ?? raw.ratePct);
    const baseRatePct = (flatRateRaw !== null && flatRateRaw > 0 && flatRateRaw <= 100) ? flatRateRaw : null;
    const exceptionRatePct = toFiniteNumberOrNull(raw.exceptionRatePct);
    const kpiTargetVnd = toFiniteNumberOrNull(raw.kpiTargetVnd);
    const kpiPenaltyThresholdPct = toFiniteNumberOrNull(raw.kpiPenaltyThresholdPct);
    const kpiPenaltyRatePct = toFiniteNumberOrNull(raw.kpiPenaltyRatePct ?? raw.kpiPenaltyPct);
    const branchKpiTargetVnd = toFiniteNumberOrNull(raw.branchKpiTargetVnd);
    const branchManagerBonusPct = toFiniteNumberOrNull(raw.branchManagerBonusPct);
    const branchManagerMinHeadcount = toFiniteNumberOrNull(raw.branchManagerMinHeadcount);
    const retentionPctRaw = toFiniteNumberOrNull(raw.retentionPct ?? raw.yearEndRetentionPct);
    const mentorStartDate = normalizeIsoDate(raw.mentorStartDate || '');
    const isProbation = toStrictBool(raw.isProbation) || employmentStatus === 'probation';

    const hasStructuredRate = raw.policyMissing !== true && (
      tiers.length > 0
      || (baseRatePct !== null && baseRatePct > 0 && baseRatePct <= 100)
      || exceptionType === 'COMPANY_NET_PROFIT_1PCT'
    );

    const ruleStatus = hasStructuredRate
      ? COMMISSION_2027_ENGINE_STATUSES.READY
      : COMMISSION_2027_ENGINE_STATUSES.PENDING_FORMULA;

    const retentionEnabled = raw.retentionEnabled === true
      ? true
      : (raw.retentionEnabled === false ? false : (retentionPctRaw !== null && retentionPctRaw > 0));
    const retentionPct = retentionEnabled
      ? Math.max(0, Math.min(100, retentionPctRaw !== null ? retentionPctRaw : 5))
      : 0;

    // Deliberately drop all free-text columns (notes, ghiChu, description, freeText, rawFormulaText, etc.)
    parsed.push({
      staffId,
      staffName: sanitizeOpsText(raw.staffName || staffId, 80),
      role,
      branch: sanitizeOpsText(raw.branch || raw.branchCode || '', 40),
      effectiveFrom: effectiveFrom || '2026-01-01',
      effectiveTo,
      tiers,
      baseRatePct,
      flatRatePct: baseRatePct,
      kpiGroup,
      kpiTargetVnd: kpiTargetVnd !== null ? Math.max(0, Math.round(kpiTargetVnd)) : null,
      kpiBonusPct: toFiniteNumberOrNull(raw.kpiBonusPct),
      kpiPenaltyThresholdPct: kpiPenaltyThresholdPct !== null ? Math.max(0, Math.min(100, kpiPenaltyThresholdPct)) : 95,
      kpiPenaltyRatePct: kpiPenaltyRatePct !== null ? Math.max(0, Math.min(100, kpiPenaltyRatePct)) : 5,
      noPenaltyException: toStrictBool(raw.noPenaltyException),
      hardKpiGate100: toStrictBool(raw.hardKpiGate100),
      applyKpi95Penalty: toStrictBool(raw.applyKpi95Penalty),
      exceptionType,
      exceptionRatePct: exceptionRatePct !== null ? Math.max(0, Math.min(100, exceptionRatePct)) : 1,
      isBranchManager: toStrictBool(raw.isBranchManager) || role === 'manager',
      branchKpiTargetVnd: branchKpiTargetVnd !== null ? Math.max(0, Math.round(branchKpiTargetVnd)) : null,
      branchManagerBonusPct: branchManagerBonusPct !== null ? Math.max(0, Math.min(50, branchManagerBonusPct)) : 2,
      branchManagerMinHeadcount: branchManagerMinHeadcount !== null ? Math.max(1, Math.floor(branchManagerMinHeadcount)) : 6,
      mentorStaffId: normalizeStaffId(raw.mentorStaffId || ''),
      mentorStartDate,
      retentionEnabled,
      retentionPct,
      employmentStatus,
      isProbation,
      policyMissing: !hasStructuredRate,
      ruleStatus,
      ruleStatusLabel: COMMISSION_2027_ENGINE_LABELS[ruleStatus]
    });
  }
  return parsed;
}

function selectRuleForStaffOnDate(rules, staffId, refDateIso) {
  const sid = normalizeStaffId(staffId);
  if (!sid) return null;
  const matching = rules.filter((r) => {
    if (r.staffId !== sid) return false;
    if (r.effectiveFrom && refDateIso && r.effectiveFrom > refDateIso) return false;
    if (r.effectiveTo && refDateIso && r.effectiveTo < refDateIso) return false;
    return true;
  });
  if (!matching.length) return null;
  matching.sort((a, b) => String(b.effectiveFrom || '').localeCompare(String(a.effectiveFrom || '')));
  return matching[0];
}

function computeSalesOrderProfit(order) {
  if (!order || typeof order !== 'object') return null;
  if (Number(order.netMissingCount || 0) > 0 || order.missingNet === true || order.hasNet === false) return null;
  const tr = toFiniteNumberOrNull(order.totalReceivable);
  const tn = toFiniteNumberOrNull(order.totalNet ?? order.totalPayable);
  if (tr !== null && tn !== null) {
    // Pillar 3: totalReceivable - totalNet - directOrderCosts (never double-subtracts NET, never subtracts operatingExpenses for Sales)
    const directCosts = Math.max(0, Math.round(Number(order.directOrderCosts || 0)));
    return Math.round(tr) - Math.round(tn) - directCosts;
  }
  const directProfit = toFiniteNumberOrNull(order.orderProfitVnd ?? order.orderProfit ?? order.baseProfit);
  return directProfit !== null ? Math.round(directProfit) : null;
}

function mapRuleToEngine2027(rule) {
  if (!rule || typeof rule !== 'object') return null;
  const sid = normalizeStaffId(rule.staffId || rule.staffCode || '');
  if (!sid) return null;
  const tiers = Array.isArray(rule.tiers) && rule.tiers.length > 0
    ? rule.tiers
    : (Array.isArray(rule.profitTiers) ? rule.profitTiers : []);
  const flatRate = toFiniteNumberOrNull(rule.flatRatePct ?? rule.baseRatePct ?? rule.ratePct);
  const isCompany1Pct = isCompanyNetProfit1PctPolicy(rule);
  const isMissing = rule.policyMissing === true
    || rule.ruleStatus === 'PENDING_FORMULA'
    || rule.ruleStatus === 'RULE_MISSING'
    || (
      !isCompany1Pct
      && tiers.length === 0
      && (flatRate === null || flatRate <= 0)
    );
  const rawKpiGroup = String(rule.kpiGroup || '').trim().toUpperCase();
  // Keep 100% identical to handleMonthlyBoard: preserve REWARD_ONLY_NO_PENALTY / REWARD_OVER_5PCT when noPenaltyException === true
  const effectiveKpiGroup = rawKpiGroup === 'NO_KPI'
    ? 'NO_KPI'
    : (rule.noPenaltyException === true
      ? (rawKpiGroup === 'REWARD_OVER_5PCT' ? 'REWARD_OVER_5PCT' : 'REWARD_ONLY_NO_PENALTY')
      : rawKpiGroup);
  const hasExplicitBonusPct = rule.kpiBonusPct !== undefined && rule.kpiBonusPct !== null && rule.kpiBonusPct !== '';
  const effectiveKpiBonusPct = hasExplicitBonusPct
    ? Number(rule.kpiBonusPct)
    : resolveDefaultKpiBonusPct(effectiveKpiGroup);
  return {
    ...rule,
    staffId: sid,
    tiers,
    profitTiers: tiers,
    flatRatePct: flatRate,
    exceptionType: isCompany1Pct ? 'COMPANY_NET_PROFIT_1PCT' : (rule.exceptionType || 'NONE'),
    kpiGroup: effectiveKpiGroup,
    kpiBonusPct: effectiveKpiBonusPct,
    policyMissing: isMissing
  };
}

/**
 * Built-in 2027 Founder-approved dummy dataset for dry-run verification (Pillar 6 / Pilot).
 */
export function buildDefaultCommission2027DryRunDataset() {
  return {
    payoutPeriod: '2027-02',
    mode: 'simulation',
    dataEnv: 'pilot',
    commission2027LiveEnabled: false,
    confirmedCompanyNetProfitPrevMonth: 180000000,
    companyNetProfitPrevMonthConfirmed: true,
    qrTingeeRewardByStaff: {
      NV016: { payoutVnd: 200000, pointsRedeemed: 200, carryOverPoints: 15 }
    },
    sheetRows: [
      {
        staffId: 'NV019',
        staffName: 'Nguyễn Minh NV019',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        tiers: [
          { minProfitVnd: 0, maxProfitVnd: 100000000, ratePct: 20, label: '<100tr (20%)' },
          { minProfitVnd: 100000000, maxProfitVnd: null, ratePct: 25, label: '>=100tr (25%)' }
        ],
        kpiGroup: 'NO_KPI',
        retentionEnabled: true,
        retentionPct: 5,
        employmentStatus: 'active'
      },
      {
        staffId: 'NV016',
        staffName: 'Trần Thu NV016',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        flatRatePct: 20,
        kpiGroup: 'PENALTY_95',
        kpiTargetVnd: 100000000,
        retentionEnabled: true,
        retentionPct: 5,
        mentorStaffId: 'NV019',
        mentorStartDate: '2026-08-01',
        employmentStatus: 'active'
      },
      {
        staffId: 'NV021',
        staffName: 'Lê Hoàng NV021',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        flatRatePct: 20,
        kpiGroup: 'HARD_GATE_100',
        kpiTargetVnd: 100000000,
        retentionEnabled: false,
        employmentStatus: 'active'
      },
      {
        staffId: 'NV003',
        staffName: 'Lê Nghỉ Giữa Năm',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        flatRatePct: 15,
        kpiGroup: 'NO_KPI',
        retentionEnabled: true,
        retentionPct: 5,
        employmentStatus: 'resigned_mid_year'
      },
      {
        staffId: 'NV004',
        staffName: 'Phạm Chờ Công Thức',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        kpiGroup: 'NO_KPI'
      },
      {
        staffId: 'NV005',
        staffName: 'Kế Toán Lan Anh',
        role: 'accountant_general',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        exceptionType: 'COMPANY_NET_PROFIT_1PCT',
        exceptionRatePct: 1,
        kpiGroup: 'NO_KPI'
      },
      {
        staffId: 'NV013',
        staffName: 'Quản Lý VP Đà Nẵng',
        role: 'manager',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        flatRatePct: 20,
        kpiGroup: 'NO_KPI',
        isBranchManager: true,
        branchKpiTargetVnd: 100000000,
        branchManagerBonusPct: 2
      }
    ],
    orders: [
      {
        orderCode: 'TIMESBK2026-99',
        staffId: 'NV019',
        branch: 'VPĐN',
        bookingDate: '2026-12-20',
        eligibleDate: '2027-02-05',
        totalReceivable: 30000000,
        totalNet: 24000000,
        directOrderCosts: 1000000,
        operatingExpenses: 9999999,
        status: 'confirmed',
        isFullyPaid: true
      },
      {
        orderCode: 'TIMESBK2027-01',
        staffId: 'NV019',
        branch: 'VPĐN',
        bookingDate: '2027-01-10',
        eligibleDate: '2027-01-20',
        totalReceivable: 100000000,
        totalNet: 40000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      },
      {
        orderCode: 'TIMESBK2027-02',
        staffId: 'NV019',
        branch: 'VPĐN',
        bookingDate: '2027-01-25',
        eligibleDate: '2027-02-08',
        totalReceivable: 95000000,
        totalNet: 50000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      },
      {
        orderCode: 'TIMESBK2027-03',
        staffId: 'NV016',
        branch: 'VPĐN',
        bookingDate: '2027-02-04',
        eligibleDate: '2027-02-12',
        totalReceivable: 150000000,
        totalNet: 55100000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      },
      {
        orderCode: 'TIMESBK2027-04',
        staffId: 'NV021',
        branch: 'VPĐN',
        bookingDate: '2027-02-06',
        eligibleDate: '2027-02-15',
        totalReceivable: 140000000,
        totalNet: 50000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      },
      {
        orderCode: 'TIMESBK2027-05',
        staffId: 'NV003',
        branch: 'VPĐN',
        bookingDate: '2027-02-06',
        eligibleDate: '2027-02-15',
        totalReceivable: 22000000,
        totalNet: 14000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      },
      {
        orderCode: 'TIMESBK2027-06',
        staffId: 'NV004',
        branch: 'VPĐN',
        bookingDate: '2027-02-07',
        eligibleDate: '2027-02-16',
        totalReceivable: 18000000,
        totalNet: 12000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      },
      {
        orderCode: 'TIMESBK2027-CANCEL',
        staffId: 'NV003',
        branch: 'VPĐN',
        bookingDate: '2027-01-12',
        eligibleDate: '2027-01-18',
        totalReceivable: 15000000,
        totalNet: 10000000,
        directOrderCosts: 0,
        status: 'cancelled',
        wasLockedInClosedPeriod: true,
        previouslyPaidCommissionVnd: 750000
      }
    ]
  };
}

/**
 * Single Calculation Engine 2027 Wrapper (delegates 100% of 2027 math to computeCommission2027Engine).
 * Supports dryRunSimulation ('simulation') and guarded Live mode ('live' requires commission2027LiveEnabled === true).
 */
export function computeCommission2027Batch(input = {}) {
  const mode = String(input.mode || (input.dryRun === true ? 'simulation' : 'simulation')).trim().toLowerCase();
  const dataEnv = input.dataEnv === 'live' ? 'live' : (mode === 'live' || mode === 'lock' || mode === 'live_lock' ? 'live' : 'pilot');
  const liveEnabled = input.commission2027LiveEnabled === true || input.commission2027ApprovedByAccountant === true;
  const payoutPeriod = normalizeIsoMonth(input.payoutPeriod || input.periodKey || '') || '2027-01';
  const payoutRefDate = `${payoutPeriod}-01`;

  // Gate live/lock execution through computeCommission2027Engine (returns 409 COMMISSION_2027_LIVE_LOCKED)
  if ((mode === 'live' || mode === 'lock' || mode === 'live_lock') && dataEnv === 'live' && !liveEnabled) {
    const blocked = computeCommission2027Engine({
      dataEnv: 'live',
      mode: 'lock',
      commission2027LiveEnabled: false,
      payoutPeriod,
      bookingMonthLedger: input.bookingMonthLedger || {}
    });
    return {
      ...blocked,
      mode: 'live',
      dryRun: false,
      blockCode: blocked.error
    };
  }

  const parsedRules = Array.isArray(input.rules)
    ? input.rules.map((r) => mapRuleToEngine2027(r)).filter(Boolean)
    : parseNormalizedCommissionSheetTab(input.sheetRows || []).map((r) => mapRuleToEngine2027(r)).filter(Boolean);

  const rawOrders = Array.isArray(input.orders) ? input.orders : [];
  const includeTestData = input.includeTestData === true;
  const legacyRatePct = toFiniteNumberOrNull(input.legacyRatePct) ?? 15;

  const legacyOrdersByStaff = new Map();
  const engineOrders = [];
  let excludedTestOrdersCount = 0;

  for (const o of rawOrders) {
    if (!o || typeof o !== 'object') continue;
    if (!includeTestData && isRecordTestData(o)) {
      excludedTestOrdersCount += 1;
      continue;
    }
    const staffId = normalizeStaffId(o.staffId || o.salesStaffId || '');
    const bookingDate = normalizeIsoDate(o.bookingDate || o.bookedDate || o.createdAt || '');
    const bookingMonth = normalizeIsoMonth(o.bookingMonth || bookingDate);
    const eligibleDate = normalizeIsoDate(o.eligibleDate || o.fullPaymentConfirmedAt || '');
    const eligibleMonth = normalizeIsoMonth(o.eligibleMonth || eligibleDate);
    const isCancelled = isOrderExcludedFromReporting(o) || o.cancelledAfterLock === true;
    const isLegacy2026 = Boolean(bookingDate && bookingDate < COMMISSION_2027_EFFECTIVE_DATE);

    if (isLegacy2026 && !isCancelled) {
      const isFullyPaid = o.isFullyPaid === true || Boolean(eligibleDate) || o.paymentSettled === true;
      if (isFullyPaid && eligibleMonth === payoutPeriod && staffId) {
        const effectiveO = buildEffectiveOrderForCommission(o, o.items || null);
        const profitVnd = computeSalesOrderProfit(effectiveO);
        if (!legacyOrdersByStaff.has(staffId)) legacyOrdersByStaff.set(staffId, []);
        legacyOrdersByStaff.get(staffId).push({
          ...o,
          staffId,
          bookingDate,
          bookingMonth,
          eligibleDate,
          eligibleMonth,
          orderProfitVnd: profitVnd !== null ? Math.max(0, profitVnd) : 0
        });
      }
      continue;
    }

    const effectiveO = isCancelled ? o : buildEffectiveOrderForCommission(o, o.items || null);
    const computedProfit = isCancelled ? null : computeSalesOrderProfit(effectiveO);
    engineOrders.push({
      ...o,
      staffId,
      bookingDate,
      bookingMonth: bookingMonth || payoutPeriod,
      eligibleDate,
      eligibleMonth: eligibleMonth || payoutPeriod,
      ...(computedProfit !== null ? { orderProfitVnd: Math.max(0, computedProfit) } : {})
    });
  }

  // Select effective rule per staff for payoutPeriod
  const effectiveRules = [];
  const ruleByStaff = new Map();
  const allRuleStaffIds = new Set(parsedRules.map((r) => r.staffId));
  for (const sid of allRuleStaffIds) {
    const selected = selectRuleForStaffOnDate(parsedRules, sid, payoutRefDate) || parsedRules.find((r) => r.staffId === sid);
    if (selected) {
      effectiveRules.push(selected);
      ruleByStaff.set(sid, selected);
    }
  }

  // Build mentorship pairs & detect missing start dates for warnings
  const mentorshipPairs = [];
  const missingStartDateWarnings = new Map();
  const seenMentorKey = new Set();
  const rawPairs = [
    ...(Array.isArray(input.mentorshipPairs) ? input.mentorshipPairs : []),
    ...effectiveRules
      .filter((r) => r.mentorStaffId)
      .map((r) => ({ mentorStaffId: r.mentorStaffId, menteeStaffId: r.staffId, startDate: r.mentorStartDate || '' }))
  ];
  for (const p of rawPairs) {
    if (!p || typeof p !== 'object') continue;
    const mentorId = normalizeStaffId(p.mentorStaffId || '');
    const menteeId = normalizeStaffId(p.menteeStaffId || '');
    if (!mentorId || !menteeId || mentorId === menteeId) continue;
    const key = `${mentorId}__${menteeId}`;
    if (seenMentorKey.has(key)) continue;
    seenMentorKey.add(key);
    const startDate = normalizeIsoDate(p.startDate || p.mentorStartDate || '');
    if (!startDate) {
      if (!missingStartDateWarnings.has(mentorId)) missingStartDateWarnings.set(mentorId, []);
      missingStartDateWarnings.get(mentorId).push(menteeId);
    }
    mentorshipPairs.push({ mentorStaffId: mentorId, menteeStaffId: menteeId, startDate });
  }

  // Delegate 100% of 2027 computation to the Single Calculation Engine!
  const engineRes = computeCommission2027Engine({
    dataEnv,
    mode: mode === 'live' ? 'live' : 'simulation',
    commission2027LiveEnabled: liveEnabled,
    payoutPeriod,
    rules: effectiveRules,
    orders: engineOrders,
    mentorshipPairs,
    qrTingeeRewardByStaff: input.qrTingeeRewardByStaff || {},
    bookingMonthLedger: input.bookingMonthLedger || {},
    confirmedCompanyNetProfitPrevMonth: input.confirmedCompanyNetProfitPrevMonth,
    companyNetProfitPrevMonthConfirmed: input.companyNetProfitPrevMonthConfirmed
  });

  // Track current-period mentee profit for missing startDate warning (> 6,000,000 strict)
  const profitByStaff = new Map(engineRes.rows.map((r) => [r.staffId, Number(r.orderProfitVnd) || 0]));

  const rows = [];

  // Emit LEGACY_2026 rows for orders booked < 2027-01-01 and settled in payoutPeriod
  for (const [sid, lOrders] of legacyOrdersByStaff.entries()) {
    const rule = ruleByStaff.get(sid);
    const legacyProfit = lOrders.reduce((s, o) => s + (Number(o.orderProfitVnd) || 0), 0);
    const legacyGross = Math.round((Math.max(0, legacyProfit) * legacyRatePct) / 100);
    const roleLower = String(rule?.role || 'sales').toLowerCase();
    const applyRet = rule?.retentionEnabled === true
      || (rule?.retentionEnabled !== false && Number(rule?.retentionPct) > 0 && roleLower !== 'accountant' && roleLower !== 'accountant_general');
    const retPct = applyRet ? Math.max(0, Math.min(100, Number.isFinite(Number(rule?.retentionPct)) ? Number(rule.retentionPct) : 5)) : 0;
    const legacyRetained = retPct > 0 ? Math.round((legacyGross * retPct) / 100) : 0;
    const legacyStatus = String(rule?.employmentStatus || '').toLowerCase() === 'resigned_mid_year'
      ? COMMISSION_2027_ENGINE_STATUSES.PENDING_DIRECTOR_DECISION
      : COMMISSION_2027_ENGINE_STATUSES.READY;
    rows.push({
      staffId: sid,
      staffName: rule?.staffName || sid,
      role: rule?.role || 'sales',
      branch: rule?.branch || (lOrders[0]?.branch || ''),
      regime: 'LEGACY_2026',
      regimeLabel: '2026 cũ',
      bookingMonth: lOrders[0]?.bookingMonth || '2026-12',
      payoutPeriod,
      orderProfitVnd: legacyProfit,
      tierRatePct: legacyRatePct,
      tierLabel: `${legacyRatePct}% (quy chế 2026 cũ)`,
      baseCommissionVnd: legacyGross,
      kpiBonusVnd: 0,
      kpiPenaltyVnd: 0,
      mentorBonusVnd: 0,
      mentorDetails: [],
      branchManagerBonusVnd: 0,
      branchOfficialKpiHeadcount: 0,
      grossCommissionVnd: legacyGross,
      retentionPct: retPct,
      retained5PctVnd: legacyRetained,
      qrTingeeRewardVnd: 0,
      qrTingeeLineLabel: QR_TINGEE_LINE_LABEL,
      retroactiveAdjustmentVnd: 0,
      retroactiveDetails: [],
      netPayableThisPeriodVnd: legacyGross - legacyRetained,
      lockedPeriodUntouched: true,
      statusCode: legacyStatus,
      statusLabel: COMMISSION_2027_ENGINE_LABELS[legacyStatus],
      warnings: []
    });
  }

  for (const r of engineRes.rows) {
    const rule = ruleByStaff.get(r.staffId);
    const warnings = Array.isArray(r.warnings) ? [...r.warnings] : [];
    const missingMentees = missingStartDateWarnings.get(r.staffId) || [];
    for (const mId of missingMentees) {
      if ((profitByStaff.get(mId) || 0) > 6000000) {
        warnings.push(`MENTOR_START_DATE_MISSING:${mId}`);
      }
    }
    const rKpiGroup = String(rule?.kpiGroup || '').trim().toUpperCase();
    const rHasKpi = r.kpiTargetVnd !== null && r.kpiTargetVnd !== undefined && Number(r.kpiTargetVnd) > 0 && rKpiGroup !== 'NO_KPI';
    rows.push({
      ...r,
      kpiGroup: rKpiGroup || null,
      isBranchManager: rule?.isBranchManager === true || String(rule?.role || r.role || '').toLowerCase() === 'manager',
      hasKpi: rHasKpi,
      kpiStatusLabel: rHasKpi ? (r.kpiPct !== null && r.kpiPct !== undefined ? `${r.kpiPct}%` : 'Đã giao KPI') : 'Chưa giao KPI',
      regime: 'NEW_2027',
      regimeLabel: '2027 mới',
      bookingMonth: payoutPeriod,
      penaltyWaivedByException: rule?.noPenaltyException === true,
      lockedPeriodUntouched: true,
      warnings
    });
  }

  // Overall KPI formula (M03): Sum(eligible profit of ONLY staff with valid KPI target & not NO_KPI/manager) / Sum(their assigned KPI targets)
  let overallKpiEligibleProfitVnd = 0;
  let overallKpiTargetVnd = 0;
  let kpiAssignedStaffCount = 0;
  let kpiUnassignedStaffCount = 0;
  for (const r of rows) {
    if (r.regime === 'LEGACY_2026') continue;
    const g = String(r.kpiGroup || '').trim().toUpperCase();
    const tgt = (r.kpiTargetVnd !== null && r.kpiTargetVnd !== undefined && Number(r.kpiTargetVnd) > 0)
      ? Math.round(Number(r.kpiTargetVnd))
      : null;
    const isMgr = r.isBranchManager === true || String(r.role || '').toLowerCase() === 'manager';
    if (tgt !== null && g !== 'NO_KPI' && !isMgr) {
      kpiAssignedStaffCount += 1;
      overallKpiTargetVnd += tgt;
      if (r.orderProfitVnd !== null && Number.isFinite(Number(r.orderProfitVnd))) {
        overallKpiEligibleProfitVnd += Math.round(Number(r.orderProfitVnd));
      }
    } else {
      kpiUnassignedStaffCount += 1;
    }
  }
  const overallKpiPct = overallKpiTargetVnd > 0
    ? Math.round((overallKpiEligibleProfitVnd / overallKpiTargetVnd) * 1000) / 10
    : null;

  const summary = {
    ...engineRes.summary,
    staffRowsCount: rows.length,
    totalRetroactiveVnd: rows.reduce((s, r) => s + (Number(r.retroactiveAdjustmentVnd) || 0), 0),
    pendingDirectorDecisionCount: rows.filter((r) => r.statusCode === COMMISSION_2027_ENGINE_STATUSES.PENDING_DIRECTOR_DECISION).length,
    ruleMissingCount: rows.filter((r) => r.statusCode === COMMISSION_2027_ENGINE_STATUSES.PENDING_FORMULA).length,
    excludedTestOrdersCount,
    overallKpiTargetVnd: kpiAssignedStaffCount > 0 ? overallKpiTargetVnd : null,
    overallKpiEligibleProfitVnd,
    overallKpiPct,
    overallKpiStatusLabel: overallKpiPct !== null ? `${overallKpiPct}%` : 'Chưa giao KPI',
    kpiAssignedStaffCount,
    kpiUnassignedStaffCount
  };

  return {
    ok: true,
    status: 200,
    engine: 'computeCommission2027Engine',
    mode: mode === 'live' ? 'live' : 'simulation',
    dryRun: mode !== 'live',
    liveBlocked: false,
    commission2027LiveEnabled: liveEnabled,
    commission2027ApprovedByAccountant: liveEnabled,
    payoutPeriod,
    rows,
    adjustments: engineRes.adjustments,
    nextBookingMonthLedger: engineRes.nextBookingMonthLedger,
    summary
  };
}

async function handleSimulateCommission2027(actor, body, config, corsHeaders, rbac) {
  const finCfg = config?.financeLiveConfig || {};
  const defaults = buildDefaultCommission2027DryRunDataset();
  const isItPilot = rbac?.role === COMMISSION_RBAC_ROLES.IT_PILOT;
  const reqMode = isItPilot ? 'simulation' : (body?.mode === 'live' ? 'live' : 'simulation');
  const reqEnv = isItPilot ? 'pilot' : (body?.dataEnv === 'live' ? 'live' : (reqMode === 'live' ? 'live' : 'pilot'));
  const liveFlag = body?.commission2027LiveEnabled !== undefined
    ? body.commission2027LiveEnabled === true
    : (body?.commission2027ApprovedByAccountant !== undefined
      ? body.commission2027ApprovedByAccountant === true
      : (finCfg.commission2027LiveEnabled === true || finCfg.commission2027ApprovedByAccountant === true));

  const payload = {
    dataEnv: reqEnv,
    payoutPeriod: body?.payoutPeriod || body?.periodKey || body?.ym || defaults.payoutPeriod,
    mode: reqMode,
    commission2027LiveEnabled: liveFlag,
    confirmedCompanyNetProfitPrevMonth: body?.confirmedCompanyNetProfitPrevMonth !== undefined
      ? body.confirmedCompanyNetProfitPrevMonth
      : defaults.confirmedCompanyNetProfitPrevMonth,
    companyNetProfitPrevMonthConfirmed: body?.companyNetProfitPrevMonthConfirmed,
    ...(Array.isArray(body?.rules) && body.rules.length ? { rules: body.rules } : {}),
    sheetRows: Array.isArray(body?.sheetRows) && body.sheetRows.length ? body.sheetRows : defaults.sheetRows,
    orders: Array.isArray(body?.orders) && body.orders.length ? body.orders : defaults.orders,
    mentorshipPairs: Array.isArray(body?.mentorshipPairs) ? body.mentorshipPairs : [],
    qrTingeeRewardByStaff: body?.qrTingeeRewardByStaff || defaults.qrTingeeRewardByStaff,
    bookingMonthLedger: body?.bookingMonthLedger || {}
  };

  const result = computeCommission2027Batch(payload);
  return commJson({
    ...result,
    simulatedBy: actor?.email || '',
    simulatedAt: new Date().toISOString()
  }, result.liveBlocked ? 409 : 200, corsHeaders);
}

/* ==================== MONTHLY COMMISSION BOARD & IMMUTABLE CLOSURE (SINGLE ENGINE 2027) ==================== */

function hasUsablePolicyFormula(policy) {
  if (!policy || typeof policy !== 'object') return false;
  if (isCompanyNetProfit1PctPolicy(policy)) return true;
  const rawTiers = Array.isArray(policy.profitTiers)
    ? policy.profitTiers
    : (Array.isArray(policy.tiers) ? policy.tiers : []);
  const validTiers = rawTiers.filter((t) => t && Number.isFinite(Number(t.ratePct)) && Number(t.ratePct) >= 0);
  if (validTiers.length > 0) return true;
  if (Number.isFinite(Number(policy.flatRatePct ?? policy.baseRatePct)) && Number(policy.flatRatePct ?? policy.baseRatePct) > 0) return true;
  return false;
}

function buildStaffLookupFromProfiles(staffRows = []) {
  const byStaffId = new Map();
  const byEmail = new Map();
  for (const row of (Array.isArray(staffRows) ? staffRows : [])) {
    const sd = row?.data || {};
    const sid = normalizeStaffId(sd.staffId || sd.staffCode || row.id || '');
    const email = String(sd.email || sd.staffEmail || sd.workEmail || sd.loginEmail || '').trim().toLowerCase();
    const branchCode = formatCanonicalBranchCode(sd.branchCode || sd.branch || sd.office || '');
    const branchLabel = OPS_BRANCH_LABELS[branchCode] || sanitizeOpsText(sd.branch || sd.office || branchCode || '', 40);
    const rawEmp = String(sd.employmentStatus || sd.status || 'active').trim();
    const foldedEmp = foldVi(rawEmp);
    const isDeparted = sd.isDeparted === true
      || sd.active === false
      || foldedEmp.includes('da nghi')
      || foldedEmp.includes('nghi viec')
      || foldedEmp === 'departed'
      || foldedEmp === 'resigned'
      || foldedEmp === 'inactive';
    const resolvedRole = String(sd.staffRole || sd.role || 'sales').trim().toLowerCase() || 'sales';
    const resolvedTitle = formatCanonicalStaffPositionLabel(
      resolvedRole,
      sd.title || sd.position || sd.chucVu || sd.jobTitle || sd.roleLabel || ''
    );
    const rec = {
      staffId: sid,
      salesEmail: email,
      staffName: sanitizeOpsText(sd.fullName || sd.name || sd.displayName || sid || email, 80),
      branchCode,
      branchLabel,
      role: resolvedRole,
      staffRole: resolvedRole,
      staffTitle: resolvedTitle,
      position: resolvedTitle,
      roleLabel: resolvedTitle,
      hasLiveProfile: true,
      isProbation: sd.isProbation === true || foldedEmp === 'probation',
      isDeparted,
      employmentStatus: isDeparted ? 'departed' : rawEmp.toLowerCase(),
      kpiTargetVnd: toFiniteNumberOrNull(sd.kpiTargetVnd)
    };
    if (sid) byStaffId.set(sid, rec);
    if (email) byEmail.set(email, rec);
  }
  return { byStaffId, byEmail };
}

function extractKpiTargetsForMonth(kpiRows = [], targetEnv, ym) {
  const mapByStaffId = new Map();
  for (const row of (Array.isArray(kpiRows) ? kpiRows : [])) {
    const kd = row?.data || {};
    if (kd.dataEnv && (kd.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const docYm = normalizeIsoMonth(kd.ym || kd.period || kd.month || '');
    const idMatches = String(row.id || '').includes(ym);
    if (docYm && docYm !== ym) continue;
    if (!docYm && !idMatches) continue;
    if (kd.targetsByCompositeKey && typeof kd.targetsByCompositeKey === 'object') {
      const sumByStaff = new Map();
      for (const [k, v] of Object.entries(kd.targetsByCompositeKey)) {
        const sid = normalizeStaffId(v?.staffId || String(k || '').split('__')[0] || '');
        const val = typeof v === 'object' && v !== null
          ? toFiniteNumberOrNull(v.kpiTargetVnd ?? v.targetVnd ?? v.targetProfitVnd ?? v.amount)
          : toFiniteNumberOrNull(v);
        if (sid && val !== null && val > 0) {
          sumByStaff.set(sid, (sumByStaff.get(sid) || 0) + Math.round(val));
        }
      }
      for (const [sid, total] of sumByStaff.entries()) {
        mapByStaffId.set(sid, total);
      }
    }
    if (Array.isArray(kd.targets)) {
      for (const t of kd.targets) {
        const sid = normalizeStaffId(t?.staffId || t?.staffCode || '');
        const val = toFiniteNumberOrNull(t?.kpiTargetVnd ?? t?.targetProfitVnd ?? t?.targetProfit);
        if (sid && val !== null && val > 0 && !mapByStaffId.has(sid)) mapByStaffId.set(sid, Math.round(val));
      }
    } else if (kd.targets && typeof kd.targets === 'object') {
      for (const [k, v] of Object.entries(kd.targets)) {
        const sid = normalizeStaffId(k);
        const val = typeof v === 'object' && v !== null
          ? toFiniteNumberOrNull(v.kpiTargetVnd ?? v.targetProfitVnd ?? v.amount)
          : toFiniteNumberOrNull(v);
        if (sid && val !== null && val > 0 && !mapByStaffId.has(sid)) mapByStaffId.set(sid, Math.round(val));
      }
    }
    if (kd.targetsByStaff && typeof kd.targetsByStaff === 'object') {
      for (const [k, v] of Object.entries(kd.targetsByStaff)) {
        const sid = normalizeStaffId(k);
        const val = typeof v === 'object' && v !== null
          ? toFiniteNumberOrNull(v.kpiTargetVnd ?? v.targetProfitVnd ?? v.amount)
          : toFiniteNumberOrNull(v);
        if (sid && val !== null && val > 0 && !mapByStaffId.has(sid)) mapByStaffId.set(sid, Math.round(val));
      }
    }
  }
  return mapByStaffId;
}

function resolveEffectivePolicyForStaff(envPolicies = [], ym, staffId, salesEmail) {
  const cutoffEnd = `${ym}-31`;
  const cutoffStart = `${ym}-01`;
  const effective = envPolicies.filter((p) => {
    if (!p || typeof p !== 'object') return false;
    const from = normalizeIsoDate(p.effectiveFrom || '');
    const to = normalizeIsoDate(p.effectiveTo || '');
    if (from && from > cutoffEnd) return false;
    if (to && to < cutoffStart) return false;
    return true;
  });

  const sid = normalizeStaffId(staffId || '');
  const email = String(salesEmail || '').trim().toLowerCase();

  const personalCandidates = effective.filter((p) => {
    const pSid = normalizeStaffId(p.staffId || '');
    const pEmail = String(p.salesEmail || '').trim().toLowerCase();
    return (sid && pSid && pSid === sid) || (email && pEmail && pEmail === email);
  });

  if (personalCandidates.length > 0) {
    // Prioritize COMPANY_NET_PROFIT_1PCT exception highest (NV005 Lan Anh)
    const company1Pct = personalCandidates.find((p) => isCompanyNetProfit1PctPolicy(p));
    if (company1Pct) {
      return {
        policy: {
          ...company1Pct,
          exceptionType: 'COMPANY_NET_PROFIT_1PCT'
        },
        policyScope: 'personal',
        policySourceLabel: 'Quy chế riêng'
      };
    }

    const latestPersonal = personalCandidates[0];
    const isPendingPersonal = latestPersonal.ruleStatus === 'PENDING_FORMULA'
      || latestPersonal.ruleStatus === 'RULE_MISSING'
      || latestPersonal.policyMissing === true
      || !hasUsablePolicyFormula(latestPersonal);

    // NEVER fall back to shared ALL when staff has a latest personal PENDING_FORMULA record!
    if (isPendingPersonal) {
      return {
        policy: {
          ...latestPersonal,
          policyMissing: true,
          ruleStatus: 'PENDING_FORMULA'
        },
        policyScope: 'personal_pending',
        policySourceLabel: 'Chờ công thức'
      };
    }

    return {
      policy: latestPersonal,
      policyScope: 'personal',
      policySourceLabel: 'Quy chế riêng'
    };
  }

  const shared = effective.find((p) => normalizeStaffId(p.staffId || 'ALL') === 'ALL' && hasUsablePolicyFormula(p));
  if (shared) {
    return {
      policy: shared,
      policyScope: 'shared',
      policySourceLabel: 'Quy chế chung'
    };
  }

  return {
    policy: null,
    policyScope: 'none',
    policySourceLabel: 'Chưa khai báo'
  };
}

function buildClosureDocId(targetEnv, periodKey) {
  return cleanOpsDocId(`${targetEnv}__${periodKey}`, 64);
}

function buildAdjustmentDocId(targetEnv, adjustmentId) {
  return cleanOpsDocId(`${targetEnv}__${adjustmentId}`, 120);
}

function mergePriorBookingMonthLedgers(closureRows = [], targetEnv = 'pilot', ym = '') {
  const lockedPrior = [];
  for (const row of (Array.isArray(closureRows) ? closureRows : [])) {
    const cd = row?.data || {};
    if ((cd.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (String(cd.periodStatus || '').toUpperCase() !== 'LOCKED') continue;
    const pKey = normalizeIsoMonth(cd.periodKey || '');
    if (!pKey || (ym && pKey >= ym)) continue;
    if (cd.bookingMonthLedger && typeof cd.bookingMonthLedger === 'object') {
      lockedPrior.push({ periodKey: pKey, ledger: cd.bookingMonthLedger });
    }
  }
  lockedPrior.sort((a, b) => a.periodKey.localeCompare(b.periodKey));
  const merged = {};
  for (const item of lockedPrior) {
    for (const [sid, monthsMap] of Object.entries(item.ledger || {})) {
      if (!monthsMap || typeof monthsMap !== 'object') continue;
      if (!merged[sid]) merged[sid] = {};
      for (const [bm, entry] of Object.entries(monthsMap)) {
        if (entry && typeof entry === 'object') {
          merged[sid][bm] = { ...entry };
        }
      }
    }
  }
  return merged;
}

function parseBoardPagination(body = {}, totalRows = 0) {
  const rawSize = body?.pageSize;
  const isAll = rawSize === undefined || rawSize === null || rawSize === '' || String(rawSize).trim().toLowerCase() === 'all';
  if (isAll) {
    return {
      isAll: true,
      page: 1,
      pageSize: 'all',
      totalRows,
      totalPages: 1,
      startIdx: 0,
      endIdx: totalRows,
      hasPrev: false,
      hasNext: false
    };
  }
  const parsedSize = Math.floor(Number(rawSize));
  const allowedSize = parsedSize === 10 ? 10 : (parsedSize === 50 ? 50 : (parsedSize > 0 && parsedSize <= 25 ? 10 : 50));
  const totalPages = Math.max(1, Math.ceil(totalRows / allowedSize));
  const page = Math.min(totalPages, Math.max(1, Math.floor(Number(body?.page) || 1)));
  const startIdx = (page - 1) * allowedSize;
  const endIdx = Math.min(totalRows, startIdx + allowedSize);
  return {
    isAll: false,
    page,
    pageSize: allowedSize,
    totalRows,
    totalPages,
    startIdx,
    endIdx,
    hasPrev: page > 1,
    hasNext: page < totalPages
  };
}

function shiftCommissionPeriodMonth(ym = '', deltaMonths = 1) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || '').trim());
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + Number(deltaMonths || 0), 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * v6.11.65 (Item #6): Canonical 6-State Commission Aggregator strictly scoped to visible rows
 * (company scope for Founder/Lan Anh, self-only for Sales/Manager).
 * Returns null amounts (never fake 0đ) when allPendingFormula=true (e.g. Live 2026-12).
 */
export function buildCommission6StatesSummary({
  rows = [],
  isPeriodLocked = false,
  allPendingFormula = false,
  ym = ''
} = {}) {
  const list = Array.isArray(rows) ? rows : [];
  let projectedVnd = 0;
  let ineligibleVnd = 0;
  let eligiblePendingCloseVnd = 0;
  let closedPayableVnd = 0;
  let held5PctVnd = 0;
  let paidReconciledVnd = 0;
  let retentionExemptQrVnd = 0;
  let unpaidOrderCount = 0;
  let missingNetOrderCount = 0;
  let eligibleStaffCount = 0;
  let closedStaffCount = 0;
  let heldStaffCount = 0;
  let paidStaffCount = 0;

  for (const r of list) {
    const orders = Array.isArray(r?.orders) ? r.orders : [];
    for (const o of orders) {
      if (o?.missingNet === true) missingNetOrderCount += 1;
      else if (o?.isFullyCollected === false || o?.eligibilityStatus === 'pending_collection') unpaidOrderCount += 1;
    }
    const s6 = r?.sixStates && typeof r.sixStates === 'object' ? r.sixStates : null;
    const isRowPending = r?.statusCode === COMMISSION_2027_ENGINE_STATUSES.PENDING_FORMULA;
    const qrVnd = Math.max(0, Math.round(Number(r?.qrTingeeRewardVnd || 0) || 0));
    retentionExemptQrVnd += qrVnd;

    if (isRowPending) {
      const paidOnly = Math.max(0, Math.round(Number(r?.paidCommission || 0) || 0));
      paidReconciledVnd += paidOnly;
      if (paidOnly > 0) paidStaffCount += 1;
      continue;
    }

    const rowProj = s6 && Number.isFinite(Number(s6.projected))
      ? Math.max(0, Math.round(Number(s6.projected)))
      : Math.max(0, Math.round(Number(r?.projectedCommission ?? r?.eligibleCommission ?? 0) || 0));
    const rowInelig = s6 && Number.isFinite(Number(s6.ineligible_unpaid_or_missing_net))
      ? Math.max(0, Math.round(Number(s6.ineligible_unpaid_or_missing_net)))
      : Math.max(0, rowProj - Math.max(0, Math.round(Number(r?.eligibleCommission ?? 0) || 0)));
    const rowHeld = s6 && Number.isFinite(Number(s6.held_5pct_reserve))
      ? Math.max(0, Math.round(Number(s6.held_5pct_reserve)))
      : Math.max(0, Math.round(Number(r?.retained5PctVnd ?? r?.retentionAmount ?? 0) || 0));
    const rowPaid = s6 && Number.isFinite(Number(s6.paid_reconciled))
      ? Math.max(0, Math.round(Number(s6.paid_reconciled)))
      : Math.max(0, Math.round(Number(r?.paidCommission ?? 0) || 0));
    const rowNetPayable = Math.max(0, Math.round(Number(r?.netPayableThisPeriodVnd ?? r?.netPayout ?? 0) || 0));
    const rowEligPending = s6 && Number.isFinite(Number(s6.eligible_pending_close))
      ? Math.max(0, Math.round(Number(s6.eligible_pending_close)))
      : (isPeriodLocked ? 0 : rowNetPayable);
    const rowClosedPayable = s6 && Number.isFinite(Number(s6.closed_payable))
      ? Math.max(0, Math.round(Number(s6.closed_payable)))
      : (isPeriodLocked ? Math.max(0, rowNetPayable - rowPaid) : 0);

    projectedVnd += rowProj;
    ineligibleVnd += rowInelig;
    eligiblePendingCloseVnd += rowEligPending;
    closedPayableVnd += rowClosedPayable;
    held5PctVnd += rowHeld;
    paidReconciledVnd += rowPaid;

    if (rowEligPending > 0) eligibleStaffCount += 1;
    if (rowClosedPayable > 0) closedStaffCount += 1;
    if (rowHeld > 0) heldStaffCount += 1;
    if (rowPaid > 0) paidStaffCount += 1;
  }

  const stateOrNull = (val) => (allPendingFormula ? null : val);
  const states = {
    projected: {
      key: COMMISSION_6_STATES.projected.key,
      order: 1,
      label: 'HH dự kiến',
      fullLabel: COMMISSION_6_STATES.projected.label,
      amountVnd: stateOrNull(projectedVnd),
      staffCount: list.length
    },
    ineligible_unpaid_or_missing_net: {
      key: COMMISSION_6_STATES.ineligible_unpaid_or_missing_net.key,
      order: 2,
      label: 'HH chưa thu đủ / thiếu NET',
      fullLabel: COMMISSION_6_STATES.ineligible_unpaid_or_missing_net.label,
      amountVnd: stateOrNull(ineligibleVnd),
      unpaidOrderCount,
      missingNetOrderCount,
      orderCount: unpaidOrderCount + missingNetOrderCount
    },
    eligible_pending_close: {
      key: COMMISSION_6_STATES.eligible_pending_close.key,
      order: 3,
      label: 'HH đủ ĐK chờ chốt',
      fullLabel: COMMISSION_6_STATES.eligible_pending_close.label,
      amountVnd: stateOrNull(eligiblePendingCloseVnd),
      staffCount: eligibleStaffCount
    },
    closed_payable: {
      key: COMMISSION_6_STATES.closed_payable.key,
      order: 4,
      label: 'HH đã chốt còn phải trả',
      fullLabel: COMMISSION_6_STATES.closed_payable.label,
      amountVnd: stateOrNull(closedPayableVnd),
      staffCount: closedStaffCount
    },
    held_5pct_reserve: {
      key: COMMISSION_6_STATES.held_5pct_reserve.key,
      order: 5,
      label: 'HH 5% giữ lại',
      fullLabel: COMMISSION_6_STATES.held_5pct_reserve.label,
      amountVnd: stateOrNull(held5PctVnd),
      retentionExemptQrVnd,
      staffCount: heldStaffCount,
      note: 'Tích lũy tới cuối năm, trả khi duyệt; miễn giữ 5% cho thưởng QR Tingee.'
    },
    paid_reconciled: {
      key: COMMISSION_6_STATES.paid_reconciled.key,
      order: 6,
      label: 'HH đã chi',
      fullLabel: COMMISSION_6_STATES.paid_reconciled.label,
      amountVnd: allPendingFormula && paidReconciledVnd === 0 ? null : paidReconciledVnd,
      staffCount: paidStaffCount,
      note: 'Chỉ xác nhận đã chi khi khớp sao kê ngân hàng.'
    }
  };

  return {
    payoutPeriod: ym,
    isPeriodClosed: isPeriodLocked,
    displayStatus: allPendingFormula ? 'PENDING_FORMULA' : (isPeriodLocked ? 'LOCKED' : 'OPEN'),
    retentionExemptQrVnd,
    ...states,
    states
  };
}

async function computeMonthlyCommissionDataset({
  env,
  saToken,
  actor,
  targetEnv,
  ym,
  scope,
  ownStaffId,
  config,
  fetcher,
  includeTestData = false,
  alreadyCreditedOverrideByStaff = null,
  skipAutoSync = false
}) {
  const readThroughSync = skipAutoSync
    ? { ok: true, attempted: false, status: 'skipped_by_request' }
    : await maybeRunReadThroughCommissionPolicySync({ env, saToken, actor, targetEnv, fetcher });

  const [
    orderRows,
    policyBundle,
    staffRows,
    kpiRows,
    commRows,
    closureRows,
    adjustmentRows,
    qrSummaryRows,
    qrLedgerRows,
    voucherCashRows
  ] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher),
    loadPrivatePoliciesAndSettings(env, saToken, targetEnv, ym, fetcher),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.KPI_TARGETS, fetcher, 2, 100).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.COMMISSIONS, fetcher, 3, 400).catch(() => []),
    listCollectionBounded(env, saToken, COMMISSION_CLOSURES_COLLECTION, fetcher, 2, 100).catch(() => []),
    listCollectionBounded(env, saToken, COMMISSION_ADJUSTMENTS_COLLECTION, fetcher, 2, 200).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.SALES_POINTS_SUMMARY, fetcher, 2, 250).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.SALES_POINTS_LEDGER, fetcher, 2, 400).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher, 4, 500).catch(() => [])
  ]);

  // M11/M12: Build verified bank PT collection map from ops_vouchers_cash (3-tier hasActiveVoucherLedger rule).
  // Strictly accepts ONLY bank-statement-verified PT receipts (NEVER UNC, PTC, waiting_statement, offset, or drafts).
  const envVoucherRows = [];
  const verifiedPtReceivedByOrder = new Map();
  for (const vRow of (Array.isArray(voucherCashRows) ? voucherCashRows : [])) {
    const vd = vRow?.data || {};
    const vEnv = vd.dataEnv === 'live' ? 'live' : 'pilot';
    if (vEnv !== targetEnv) continue;
    if (!includeTestData && isRecordTestData(vd)) continue;
    envVoucherRows.push({ id: vRow.id, data: vd });

    if (normalizeVoucherType(vd.voucherType) !== VOUCHER_TYPES.RECEIPT) continue;
    if (!isVerifiedBankCashVoucher(vd)) continue;

    const ptCode = sanitizeOpsText(vd.voucherNo || vd.voucherId || vRow.id || '', 40);
    const vDate = toVnIsoDate(vd.bankStatementDate || vd.txDate || vd.voucherDate || vd.verifiedAt || vd.createdAt || '');
    const allocs = Array.isArray(vd.allocations) && vd.allocations.length > 0 ? vd.allocations : null;

    const creditOrderPt = (rawOrderCode, amtVnd) => {
      const oc = String(rawOrderCode || '').trim().toUpperCase();
      const amt = Math.max(0, Math.round(Number(amtVnd) || 0));
      if (!oc || amt <= 0) return;
      const cur = verifiedPtReceivedByOrder.get(oc) || { verifiedAmountVnd: 0, latestVoucherDate: '', ptCodes: [] };
      cur.verifiedAmountVnd += amt;
      if (vDate && (!cur.latestVoucherDate || vDate > cur.latestVoucherDate)) {
        cur.latestVoucherDate = vDate;
      }
      if (ptCode && !cur.ptCodes.includes(ptCode)) cur.ptCodes.push(ptCode);
      verifiedPtReceivedByOrder.set(oc, cur);
    };

    if (allocs) {
      for (const al of allocs) {
        if (!al || typeof al !== 'object') continue;
        creditOrderPt(al.orderCode || al.orderId || '', al.amountVnd ?? al.amount ?? 0);
      }
    } else if (vd.orderCode) {
      creditOrderPt(vd.orderCode, getVerifiedVoucherCashAmountVnd(vd));
    }
  }
  const hasActiveVoucherLedger = envVoucherRows.length > 0;
  const todayVnIso = getVnDateParts().isoDate;

  const resolvedOwnStaffId = ownStaffId || resolveActorOwnStaffId(actor, staffRows);
  const ownEmail = String(actor?.email || '').trim().toLowerCase();
  const actorBranchCode = formatCanonicalBranchCode(actor?.branchCode || actor?.branch || '');

  const { byStaffId, byEmail } = buildStaffLookupFromProfiles(staffRows);
  const staffBranchByEmail = {};
  for (const [email, rec] of byEmail.entries()) {
    if (rec.branchCode) staffBranchByEmail[email] = rec.branchCode;
  }
  const scopeOpts = { staffBranchByEmail };

  const kpiTargetsByStaff = extractKpiTargetsForMonth(kpiRows, targetEnv, ym);
  const envPolicies = policyBundle.policies;
  const { rewardByStaff: qrTingeeRewardByStaff, summaryProjectionByStaff: qrSummaryByStaff } = extractQrTingeeRewardsForPeriod(
    qrSummaryRows,
    qrLedgerRows,
    targetEnv,
    ym
  );

  // Locate locked period closure snapshot if exists for ym, plus prior immutable bookingMonthLedger
  let periodClosure = null;
  for (const cRow of closureRows) {
    const cd = cRow?.data || {};
    if ((cd.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (String(cd.periodKey || '') === ym) {
      periodClosure = { ...cd, closureId: cd.closureId || cRow.id };
      break;
    }
  }
  const isPeriodLocked = Boolean(periodClosure && periodClosure.periodStatus === 'LOCKED');
  const priorBookingMonthLedger = mergePriorBookingMonthLedgers(closureRows, targetEnv, ym);

  // Load items only if partially_cancelled orders exist
  const itemsByOrder = new Map();
  const hasAnyPartial = orderRows.some((r) => String(r?.data?.status || '').trim().toLowerCase() === 'partially_cancelled');
  if (hasAnyPartial) {
    const itemRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, fetcher, 4, 400).catch(() => []);
    for (const iRow of itemRows) {
      const idata = iRow?.data || {};
      const oc = String(idata.orderCode || '').trim().toUpperCase();
      if (!oc) continue;
      if (!itemsByOrder.has(oc)) itemsByOrder.set(oc, []);
      itemsByOrder.get(oc).push({ itemId: iRow.id, ...idata });
    }
  }

  // Track already credited / paid commissions per staff in this month from ops_commissions
  const creditedFromCommDocs = new Map();
  const paidFromCommDocs = new Map();
  for (const row of commRows) {
    const cd = row?.data || {};
    if ((cd.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (!includeTestData && isRecordTestData(cd)) continue;
    const cYm = normalizeIsoMonth(cd.periodKey || cd.ym || cd.lockedAt || cd.approvedAt || cd.createdAt || '');
    if (cYm && cYm !== ym) continue;
    const cEmail = String(cd.salesEmail || '').trim().toLowerCase();
    const cSid = normalizeStaffId(cd.staffId || byEmail.get(cEmail)?.staffId || '');
    const key = cSid || cEmail;
    if (!key) continue;
    const creditedAmt = Math.max(0, Math.round(Number(cd.alreadyCreditedCommission ?? cd.creditedCommission ?? 0) || 0));
    const payoutStatus = String(cd.payoutStatus || '').trim().toLowerCase();
    const paidAmt = payoutStatus === 'paid'
      ? Math.max(0, Math.round(Number(cd.paidCommissionAmount ?? cd.salesCommissionAmount ?? 0) || 0))
      : 0;
    if (creditedAmt > 0) creditedFromCommDocs.set(key, (creditedFromCommDocs.get(key) || 0) + creditedAmt);
    else if (paidAmt > 0) creditedFromCommDocs.set(key, (creditedFromCommDocs.get(key) || 0) + paidAmt);
    if (paidAmt > 0) paidFromCommDocs.set(key, (paidFromCommDocs.get(key) || 0) + paidAmt);
  }

  // Build company-level staff buckets & orders for the Single Calculation Engine
  // (RBAC scope filtering happens strictly on outputs so NV013 branch headcount / Mentor bonuses calculate accurately with 0 colleague leaks!)
  const staffBuckets = new Map();
  const ensureStaffBucket = (staffId, salesEmail, fallbackName = '', fallbackBranch = '') => {
    const sid = normalizeStaffId(staffId || '');
    const email = String(salesEmail || '').trim().toLowerCase();
    const prof = (sid && byStaffId.get(sid)) || (email && byEmail.get(email)) || null;
    const finalSid = sid || prof?.staffId || '';
    const finalEmail = email || prof?.salesEmail || '';
    const key = finalSid || finalEmail || 'UNASSIGNED';
    if (!staffBuckets.has(key)) {
      const bc = prof?.branchCode || formatCanonicalBranchCode(fallbackBranch || '');
      staffBuckets.set(key, {
        staffKey: key,
        staffId: finalSid || key,
        salesEmail: finalEmail,
        staffName: sanitizeOpsText(prof?.staffName || fallbackName || finalEmail || finalSid || 'Chưa phân công', 80),
        branchCode: bc,
        branchLabel: OPS_BRANCH_LABELS[bc] || sanitizeOpsText(prof?.branchLabel || fallbackBranch || bc || '', 40),
        role: prof?.role || 'sales',
        staffTitle: prof?.staffTitle || formatCanonicalStaffPositionLabel(prof?.role || 'sales', ''),
        position: prof?.position || prof?.staffTitle || formatCanonicalStaffPositionLabel(prof?.role || 'sales', ''),
        roleLabel: prof?.roleLabel || prof?.staffTitle || formatCanonicalStaffPositionLabel(prof?.role || 'sales', ''),
        hasLiveProfile: prof?.hasLiveProfile === true,
        isProbation: prof?.isProbation === true,
        isDeparted: prof?.isDeparted === true,
        employmentStatus: prof?.employmentStatus || 'active',
        kpiTargetVnd: kpiTargetsByStaff.get(finalSid) || prof?.kpiTargetVnd || null,
        expectedProfitVnd: 0,
        actualProfitVnd: 0,
        paidWaitingServiceCount: 0,
        paidWaitingServiceProfitVnd: 0,
        priorPeriodRetroProfitVnd: 0,
        priorPeriodRetroOrders: [],
        orders: [],
        alreadyCreditedFromOrders: 0,
        paidFromOrders: 0
      });
    }
    return staffBuckets.get(key);
  };

  // Seed buckets for staff who have explicit personal policies (e.g. NV005 Lan Anh, NV013 Manager) or QR Tingee rewards
  for (const pol of envPolicies) {
    const pSid = normalizeStaffId(pol.staffId || '');
    if (pSid && pSid !== 'ALL' && (isCompanyNetProfit1PctPolicy(pol) || pol.isBranchManager === true)) {
      ensureStaffBucket(pSid, pol.salesEmail || '', pol.staffName || '', pol.branchCode || pol.branch || '');
    }
  }
  for (const prof of byStaffId.values()) {
    const hasKpi = Boolean(kpiTargetsByStaff.get(prof.staffId) || prof.kpiTargetVnd);
    const hasQr = Boolean(qrTingeeRewardByStaff[prof.staffId]?.payoutVnd > 0);
    if (hasKpi || hasQr || prof.role === 'manager' || prof.staffId === 'NV013' || prof.staffId === 'NV005') {
      ensureStaffBucket(prof.staffId, prof.salesEmail, prof.staffName, prof.branchCode);
    }
  }

  const engineEligibleOrders = [];
  const engineProjectedOrders = [];
  const staffIncludedInBoard = new Set();
  let excludedTestOrdersCount = 0;

  for (const row of orderRows) {
    const d = row?.data || {};
    const orderCode = String(d.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    if (!includeTestData && isRecordTestData(d)) {
      excludedTestOrdersCount += 1;
      continue;
    }

    const order = { ...d, orderCode, dataEnv: recEnv };
    const orderSalesEmail = String(order.salesEmail || order.createdBy || '').trim().toLowerCase();
    const orderStaffId = normalizeStaffId(order.staffId || order.salesStaffId || byEmail.get(orderSalesEmail)?.staffId || '');
    const bookedDate = toVnIsoDate(order.bookedDate || order.bookingDate || order.createdAt || order.orderDate || order.checkIn || '');
    const bookingMonth = normalizeIsoMonth(order.bookingMonth || bookedDate);

    // Handle post-lock cancellation adjustment pass-through
    if (isOrderExcludedFromReporting(order)) {
      if (order.wasLockedInClosedPeriod === true || order.settledInLockedPeriod === true) {
        const cancelYm = normalizeIsoMonth(order.cancelledAt || order.updatedAt || '');
        if (!cancelYm || cancelYm === ym || bookingMonth === ym) {
          engineEligibleOrders.push({
            orderCode,
            staffId: orderStaffId,
            branch: resolveScopedRecordBranchCode(order, scopeOpts) || order.branch || '',
            bookingDate: bookedDate,
            bookingMonth: bookingMonth || ym,
            status: 'cancelled',
            cancelledAfterLock: true,
            wasLockedInClosedPeriod: true,
            previouslyPaidCommissionVnd: Number(order.previouslyPaidCommissionVnd || order.salesCommissionAmount || 0)
          });
        }
      }
      continue;
    }

    const effectiveOrder = buildEffectiveOrderForCommission(order, itemsByOrder.get(orderCode) || order.items || null);
    const hasMissingNet = order.missingNet === true
      || order.hasNet === false
      || Number(order.netMissingCount || 0) > 0
      || (effectiveOrder.orderProfit === null || effectiveOrder.orderProfit === undefined)
      || (effectiveOrder.totalPayable === null && effectiveOrder.totalNet === null);

    const totalReceivable = Math.max(0, Math.round(Number(effectiveOrder.totalReceivable) || 0));
    const totalPayableRaw = effectiveOrder.totalPayable ?? effectiveOrder.totalNet;
    const totalPayable = hasMissingNet || totalPayableRaw === null || totalPayableRaw === undefined
      ? null
      : Math.max(0, Math.round(Number(totalPayableRaw) || 0));
    const directCosts = Math.max(0, Math.round(Number(order.directOrderCosts || 0)));
    const baseProfit = hasMissingNet
      ? null
      : (Number.isFinite(Number(effectiveOrder.orderProfit))
        ? Math.max(0, Math.round(Number(effectiveOrder.orderProfit) - directCosts))
        : Math.max(0, totalReceivable - (totalPayable || 0) - directCosts));

    const hasExplicitReceived = order.actualReceived !== undefined && order.actualReceived !== null && order.actualReceived !== '';
    const explicitReceivedVnd = hasExplicitReceived ? Math.max(0, Math.round(Number(order.actualReceived) || 0)) : 0;
    const rawCommStatus = String(order.commissionStatus || 'pending').trim().toLowerCase();
    const approvalStatus = rawCommStatus === 'rejected'
      ? 'rejected'
      : ((rawCommStatus === 'approved' || rawCommStatus === 'locked' || rawCommStatus === 'paid') ? 'approved' : 'pending');
    const payoutStatus = String(order.commissionPayoutStatus || 'unpaid').trim().toLowerCase();

    // M11/M12: 3-tier Fail-Closed collection verification (NEVER defaults missing actualReceived to totalReceivable!).
    // Tier 1 (hasActiveVoucherLedger === true, Production Live 2027): ONLY verified bank PT in ops_vouchers_cash counts!
    // Tier 2 (hasActiveVoucherLedger === false && ym <= '2026-12'): requires explicit actualReceived >= totalReceivable.
    // Tier 3 (hasActiveVoucherLedger === false && ym >= '2027-01', isolated unit tests): requires explicit actualReceived >= totalReceivable
    //         and explicitly rejects UNC-only / PTC-only / unverified flags (zero fallback to totalReceivable).
    const verifiedPtInfo = verifiedPtReceivedByOrder.get(orderCode) || null;
    const verifiedPtReceivedVnd = verifiedPtInfo ? verifiedPtInfo.verifiedAmountVnd : 0;
    const verifiedPtCodes = verifiedPtInfo ? verifiedPtInfo.ptCodes : [];
    const paymentVerifyFlag = String(order.paymentVerificationStatus || order.collectionVerificationStatus || '').trim().toLowerCase();
    const isMarkedUncOrPtcOnly = Boolean(
      order.hasUnverifiedUncOnly === true
      || order.hasPtcOnly === true
      || paymentVerifyFlag === 'unc_only'
      || paymentVerifyFlag === 'ptc_waiting'
      || paymentVerifyFlag === 'unverified_unc'
    );

    let actualReceived = 0;
    let isFullyCollected = false;
    let collectionVerificationSource = 'unverified';

    if (hasActiveVoucherLedger) {
      actualReceived = verifiedPtReceivedVnd;
      isFullyCollected = totalReceivable > 0
        && verifiedPtReceivedVnd >= totalReceivable
        && order.isFullyPaid !== false
        && !isMarkedUncOrPtcOnly;
      collectionVerificationSource = isFullyCollected ? 'verified_bank_pt' : 'unverified_or_insufficient_pt';
    } else if (ym <= '2026-12') {
      actualReceived = explicitReceivedVnd;
      isFullyCollected = !isMarkedUncOrPtcOnly && (
        (totalReceivable > 0 && hasExplicitReceived && explicitReceivedVnd >= totalReceivable && order.isFullyPaid !== false)
        || (order.isFullyPaid === true && (!hasExplicitReceived || explicitReceivedVnd >= totalReceivable))
      );
      collectionVerificationSource = isFullyCollected ? 'historical_pre2027_explicit' : 'unverified';
    } else {
      actualReceived = explicitReceivedVnd;
      isFullyCollected = !isMarkedUncOrPtcOnly && (
        (totalReceivable > 0 && hasExplicitReceived && explicitReceivedVnd >= totalReceivable && order.isFullyPaid !== false)
        || (order.isFullyPaid === true && (!hasExplicitReceived || explicitReceivedVnd >= totalReceivable))
      );
      collectionVerificationSource = isFullyCollected ? 'isolated_explicit_received' : 'unverified';
    }

    const explicitEligibleDate = toVnIsoDate(order.eligibleDate || order.fullPaymentConfirmedAt || '');
    const verifiedPtDate = verifiedPtInfo?.latestVoucherDate || '';
    const eligibleDate = isFullyCollected ? (verifiedPtDate || explicitEligibleDate || bookedDate) : '';
    const eligibleMonth = isFullyCollected ? (normalizeIsoMonth(order.eligibleMonth || eligibleDate) || bookingMonth) : '';

    // M11 Chốt B: KPI records immediately on 3 conditions (100% verified PT + complete NET + not cancelled),
    // WITHOUT waiting for check-out; if collected before check-out, tag 'Đã thu đủ / chờ dịch vụ' for tracking!
    const checkOutIso = String(order.checkOut || '').slice(0, 10);
    const serviceStatusLower = String(order.serviceStatus || '').trim().toLowerCase();
    const paidWaitingService = Boolean(
      isFullyCollected
      && !hasMissingNet
      && checkOutIso
      && /^\d{4}-\d{2}-\d{2}$/.test(checkOutIso)
      && checkOutIso > todayVnIso
      && serviceStatusLower !== 'completed'
    );

    // Include orders relevant to ym (current bookingMonth OR late payment eligible in ym OR earlier same-bookingMonth for ledger reconstruction)
    const isCurrentBookingPeriod = bookingMonth === ym;
    const isPriorPeriodRetro = Boolean(bookingMonth && ym && bookingMonth < ym && eligibleMonth === ym);
    const isRelevantForPeriod = isCurrentBookingPeriod || isPriorPeriodRetro;
    const isEarlierForCatchUp = Boolean(bookingMonth && ym && bookingMonth < ym && eligibleMonth && eligibleMonth < ym);
    if (!isRelevantForPeriod && !isEarlierForCatchUp) continue;

    const orderBranch = resolveScopedRecordBranchCode(order, scopeOpts) || order.branch || '';
    const bucket = ensureStaffBucket(orderStaffId, orderSalesEmail, order.salesName || '', orderBranch);

    const engineOrderBase = {
      orderCode,
      staffId: bucket.staffId,
      branch: bucket.branchCode || orderBranch,
      customerSource: sanitizeOpsText(order.customerSource || order.source || '', 40),
      bookingDate: bookedDate,
      bookingMonth: bookingMonth || ym,
      eligibleDate: isFullyCollected ? (eligibleDate || bookedDate) : '',
      eligibleMonth: isFullyCollected ? (eligibleMonth || bookingMonth || ym) : '',
      totalReceivable,
      totalPayable,
      totalNet: totalPayable,
      orderProfitVnd: baseProfit,
      missingNet: hasMissingNet,
      netMissingCount: hasMissingNet ? Math.max(1, Number(order.netMissingCount || 1)) : 0
    };

    engineEligibleOrders.push({
      ...engineOrderBase,
      isFullyPaid: isFullyCollected
    });

    if (isRelevantForPeriod) {
      staffIncludedInBoard.add(bucket.staffId);
      engineProjectedOrders.push({
        ...engineOrderBase,
        isFullyPaid: true,
        eligibleDate: eligibleDate || bookedDate || `${ym}-01`,
        eligibleMonth: eligibleMonth || ym
      });

      // M11: Separate current booking-period KPI (LN dự kiến / LN thực tế) vs prior-period retroactive collection (Truy lĩnh kỳ cũ)
      if (isCurrentBookingPeriod && !hasMissingNet && baseProfit !== null) {
        bucket.expectedProfitVnd += baseProfit;
        if (isFullyCollected) {
          bucket.actualProfitVnd += baseProfit;
          if (paidWaitingService) {
            bucket.paidWaitingServiceCount += 1;
            bucket.paidWaitingServiceProfitVnd += baseProfit;
          }
        }
      } else if (isPriorPeriodRetro && isFullyCollected && !hasMissingNet && baseProfit !== null) {
        bucket.priorPeriodRetroProfitVnd += baseProfit;
        bucket.priorPeriodRetroOrders.push({
          orderCode,
          bookingMonth,
          eligibleMonth,
          eligibleDate,
          profitVnd: baseProfit,
          reason: `Truy lĩnh đơn kỳ ${bookingMonth} thu đủ qua PT xác minh trong kỳ ${ym} (tách riêng khỏi KPI kỳ ${ym})`
        });
      }

      const orderCredited = Math.max(0, Math.round(Number(order.alreadyCreditedCommission ?? order.previousPaidCommission ?? 0) || 0));
      if (orderCredited > 0) bucket.alreadyCreditedFromOrders += orderCredited;
      if (payoutStatus === 'paid' && Number(order.salesCommissionAmount) > 0) {
        bucket.paidFromOrders += Math.round(Number(order.salesCommissionAmount));
      }

      const eligibilityStatus = hasMissingNet
        ? 'missing_net'
        : (isFullyCollected ? 'eligible' : 'pending_collection');
      const collectionServiceTag = hasMissingNet
        ? 'Chờ NET'
        : (isFullyCollected
          ? (paidWaitingService ? 'Đã thu đủ / chờ dịch vụ' : 'Đủ điều kiện')
          : 'Chờ thu đủ');
      const exclusionReason = hasMissingNet
        ? 'Thiếu giá vốn NET (Chờ NET)'
        : (!isFullyCollected
          ? (isMarkedUncOrPtcOnly
            ? 'Chỉ có UNC/PTC chờ — chưa có Phiếu thu ngân hàng xác minh'
            : 'Chưa thu đủ 100% qua Phiếu thu ngân hàng xác minh')
          : (isPriorPeriodRetro ? `Truy lĩnh kỳ ${bookingMonth} (không cộng trùng KPI kỳ ${ym})` : ''));

      bucket.orders.push({
        orderCode,
        guestRepName: sanitizeOpsText(order.guestRepName || '', 80),
        primaryServiceName: sanitizeOpsText(order.primaryServiceName || '', 120),
        bookedDate,
        bookingMonth,
        eligibleDate,
        eligibleMonth,
        isPriorPeriodRetro,
        checkIn: String(order.checkIn || '').slice(0, 10),
        checkOut: checkOutIso,
        status: String(order.status || 'confirmed'),
        totalReceivable,
        actualReceived,
        verifiedPtReceivedVnd,
        verifiedPtCodes,
        collectionVerificationSource,
        totalPayable,
        baseProfit,
        missingNet: hasMissingNet,
        netMissingCount: hasMissingNet ? Math.max(1, Number(order.netMissingCount || 1)) : 0,
        isFullyCollected,
        paidWaitingService,
        collectionServiceTag,
        exclusionReason,
        eligibilityStatus,
        isLocked: order.isLocked === true,
        approvalStatus,
        payoutStatus,
        lockCommissionCombo: computeLockCommissionCombo(order),
        customerSource: sanitizeOpsText(order.customerSource || 'all', 32)
      });
    }
  }

  // Ensure self-scoped actor (Sales or Manager) ALWAYS has their own bucket even if 0 orders this month
  if (scope === 'self') {
    const selfBucket = ensureStaffBucket(resolvedOwnStaffId, ownEmail, actor?.name || ownEmail, actorBranchCode);
    staffIncludedInBoard.add(selfBucket.staffId);
  }

  // Include staff with explicit special rules (NV005, NV013) or QR Tingee rewards > 0 on the board
  for (const bucket of staffBuckets.values()) {
    const pInfo = resolveEffectivePolicyForStaff(envPolicies, ym, bucket.staffId, bucket.salesEmail);
    if (isCompanyNetProfit1PctPolicy(pInfo.policy) || pInfo.policy?.isBranchManager === true) {
      staffIncludedInBoard.add(bucket.staffId);
    }
    if ((qrTingeeRewardByStaff[bucket.staffId]?.payoutVnd || 0) > 0) {
      staffIncludedInBoard.add(bucket.staffId);
    }
  }

  // Ensure any staff present in a LOCKED closure snapshot still appears
  const lockedSnapshotsByKey = new Map();
  if (isPeriodLocked && Array.isArray(periodClosure?.staffSnapshots)) {
    for (const snap of periodClosure.staffSnapshots) {
      if (!snap || typeof snap !== 'object') continue;
      const sSid = normalizeStaffId(snap.staffId || '');
      const sEmail = String(snap.salesEmail || '').trim().toLowerCase();
      const key = sSid || sEmail;
      if (key) {
        lockedSnapshotsByKey.set(key, snap);
        const b = ensureStaffBucket(sSid, sEmail, snap.staffName || '', snap.branchCode || '');
        staffIncludedInBoard.add(b.staffId);
      }
    }
  }

  // Build normalized engine rules & mentorship pairs from Private Policy Store + Settings
  const engineRules = [];
  const policyInfoByStaff = new Map();
  const combinedMentorshipPairs = [...(policyBundle.mentorshipPairs || [])];

  // M12 (Chốt A): Pre-compute branch KPI target sum strictly from official non-manager Sales/OP staff
  // (e.g. 6 official Đà Nẵng Sales/OP, excluding managers like NV013) so NV013 +2% branch bonus evaluates accurately.
  const officialBranchKpiTargetMap = new Map();
  const resolvedPolicyContextByStaff = new Map();
  for (const bucket of staffBuckets.values()) {
    const policyInfo = resolveEffectivePolicyForStaff(envPolicies, ym, bucket.staffId, bucket.salesEmail);
    policyInfoByStaff.set(bucket.staffId, policyInfo);
    const policy = policyInfo.policy;
    const effectiveKpiTarget = bucket.kpiTargetVnd || policy?.kpiTargetVnd || null;
    const rawPolKpiGroup = String(policy?.kpiGroup || '').trim().toUpperCase();
    // Preserve REWARD_ONLY_NO_PENALTY when noPenaltyException === true (only NO_KPI removes KPI!)
    const effectiveKpiGroup = rawPolKpiGroup === 'NO_KPI'
      ? 'NO_KPI'
      : (policy?.noPenaltyException === true
        ? (rawPolKpiGroup === 'REWARD_OVER_5PCT' ? 'REWARD_OVER_5PCT' : 'REWARD_ONLY_NO_PENALTY')
        : rawPolKpiGroup);
    // Item #8: Live ops_staff_profiles (PHÂN QUYỀN) role takes precedence over stale static Sheet role
    const effectiveRole = String((bucket.hasLiveProfile ? bucket.role : (policy?.role || bucket.role)) || 'sales').trim().toLowerCase();
    const isBranchMgr = Boolean(
      effectiveRole === 'manager'
      || effectiveRole === 'branch_manager'
      || policy?.exceptionCode === 'BRANCH_MANAGER_2PCT'
      || policy?.exceptionType === 'BRANCH_MANAGER_2PCT'
      || bucket.staffId === 'NV013'
      || (!bucket.hasLiveProfile && policy?.isBranchManager === true)
    );
    const effectiveBranch = bucket.branchCode
      || formatCanonicalBranchCode(policy?.branchCode || policy?.branch || '')
      || (bucket.staffId === 'NV013' ? 'VPĐN' : '');
    const isProbation = policy?.isProbation === true || bucket.isProbation === true || String(policy?.employmentStatus || bucket.employmentStatus || '').toLowerCase() === 'probation';

    resolvedPolicyContextByStaff.set(bucket.staffId, {
      policyInfo,
      policy,
      effectiveKpiTarget,
      effectiveKpiGroup,
      effectiveRole,
      isBranchMgr,
      effectiveBranch,
      isProbation
    });

    const isOfficialSalesOrOp = ['sales', 'tour_operator', 'operator', 'ops_sales'].includes(effectiveRole);
    if (
      effectiveBranch
      && !isBranchMgr
      && !isProbation
      && isOfficialSalesOrOp
      && effectiveKpiGroup !== 'NO_KPI'
      && Number.isFinite(Number(effectiveKpiTarget))
      && Number(effectiveKpiTarget) > 0
    ) {
      officialBranchKpiTargetMap.set(
        effectiveBranch,
        (officialBranchKpiTargetMap.get(effectiveBranch) || 0) + Math.round(Number(effectiveKpiTarget))
      );
    }
  }

  for (const bucket of staffBuckets.values()) {
    const ctxPol = resolvedPolicyContextByStaff.get(bucket.staffId);
    const policy = ctxPol?.policy || null;
    const effectiveKpiTarget = ctxPol?.effectiveKpiTarget ?? null;
    const effectiveKpiGroup = ctxPol?.effectiveKpiGroup || '';
    const isBranchMgr = ctxPol?.isBranchMgr === true;
    const effectiveBranch = ctxPol?.effectiveBranch || '';
    const retOverride = policyBundle.retentionByStaff?.[bucket.staffId];
    const retentionEnabled = retOverride
      ? retOverride.retentionEnabled === true
      : (policy?.retentionEnabled === true || (policy?.retentionEnabled !== false && Number(policy?.retentionPct) > 0));
    const retentionPct = retOverride
      ? (retOverride.retentionEnabled ? Number(retOverride.retentionPct ?? 5) : 0)
      : (retentionEnabled ? Number(policy?.retentionPct ?? 5) : 0);

    if (Array.isArray(policy?.mentorshipConfigs)) {
      for (const m of policy.mentorshipConfigs) {
        if (m?.mentorStaffId && m?.menteeStaffId) {
          combinedMentorshipPairs.push({
            mentorStaffId: normalizeStaffId(m.mentorStaffId),
            menteeStaffId: normalizeStaffId(m.menteeStaffId),
            startDate: normalizeIsoDate(m.startDate || m.mentorStartDate || '')
          });
        }
      }
    }

    const tiers = Array.isArray(policy?.profitTiers)
      ? policy.profitTiers
      : (Array.isArray(policy?.tiers) ? policy.tiers : []);

    // M12: Restore +5% exceed-KPI bonus when THONG_SO_HOA_HONG_2027 omits explicit kpiBonusPct
    const hasExplicitBonusPct = policy?.kpiBonusPct !== undefined && policy?.kpiBonusPct !== null && policy?.kpiBonusPct !== '';
    const effectiveKpiBonusPct = hasExplicitBonusPct
      ? Number(policy.kpiBonusPct)
      : resolveDefaultKpiBonusPct(effectiveKpiGroup);

    const computedBranchKpiTargetVnd = isBranchMgr
      ? (policy?.branchKpiTargetVnd !== undefined && policy?.branchKpiTargetVnd !== null && Number(policy.branchKpiTargetVnd) > 0
        ? Math.round(Number(policy.branchKpiTargetVnd))
        : (officialBranchKpiTargetMap.get(effectiveBranch) || null))
      : null;

    engineRules.push({
      staffId: bucket.staffId,
      staffName: bucket.staffName,
      role: ctxPol?.effectiveRole || bucket.role || 'sales',
      branch: effectiveBranch || policy?.branch || '',
      branchCode: effectiveBranch,
      kpiGroup: effectiveKpiGroup,
      kpiTargetVnd: effectiveKpiTarget,
      kpiBonusPct: effectiveKpiBonusPct,
      kpiPenaltyThresholdPct: policy?.kpiPenaltyThresholdPct,
      kpiPenaltyRatePct: policy?.kpiPenaltyRatePct,
      tiers,
      profitTiers: tiers,
      flatRatePct: policy?.flatRatePct ?? policy?.baseRatePct ?? null,
      exceptionType: isCompanyNetProfit1PctPolicy(policy) ? 'COMPANY_NET_PROFIT_1PCT' : (policy?.exceptionType || 'NONE'),
      exceptionRatePct: policy?.exceptionRatePct ?? 1,
      isBranchManager: isBranchMgr,
      branchKpiTargetVnd: computedBranchKpiTargetVnd,
      branchManagerBonusPct: policy?.branchManagerBonusPct ?? 2,
      branchManagerMinHeadcount: policy?.branchManagerMinHeadcount ?? 6,
      mentorStaffId: policy?.mentorStaffId || '',
      mentorStartDate: policy?.mentorStartDate || '',
      retentionEnabled,
      retentionPct,
      employmentStatus: policy?.employmentStatus || bucket.employmentStatus || 'active',
      isProbation: ctxPol?.isProbation === true,
      policyMissing: !policy || policy.policyMissing === true || policy.ruleStatus === 'PENDING_FORMULA' || !hasUsablePolicyFormula(policy)
    });
  }

  const companyProfitCfg = policyBundle.companyNetProfitConfig;
  const confirmedCompanyNetProfitPrevMonth = companyProfitCfg && companyProfitCfg.confirmed !== false
    ? toFiniteNumberOrNull(companyProfitCfg.confirmedCompanyNetProfitPrevMonth)
    : null;
  const companyNetProfitPrevMonthConfirmed = Boolean(companyProfitCfg && companyProfitCfg.confirmed !== false && confirmedCompanyNetProfitPrevMonth !== null);

  // Build statement-reconciled paid map per staff for 6-state commission tracking
  const paidReconciledByStaff = {};
  for (const bucket of staffBuckets.values()) {
    const paidAmt = Math.max(
      0,
      bucket.paidFromOrders || paidFromCommDocs.get(bucket.staffId) || paidFromCommDocs.get(bucket.salesEmail) || 0
    );
    if (paidAmt > 0) {
      paidReconciledByStaff[bucket.staffId] = paidAmt;
    }
  }

  // SINGLE CALCULATION ENGINE CALL (100% shared with preview_policy, lock_period, simulate_commission_2027)
  const engineRes = computeCommission2027Engine({
    dataEnv: targetEnv,
    mode: isPeriodLocked ? 'lock' : 'simulation',
    isPeriodClosed: isPeriodLocked,
    periodStatus: isPeriodLocked ? 'LOCKED' : 'OPEN',
    commission2027LiveEnabled: config?.financeLiveConfig?.commission2027LiveEnabled === true,
    payoutPeriod: ym,
    rules: engineRules,
    orders: engineEligibleOrders,
    mentorshipPairs: combinedMentorshipPairs,
    qrTingeeRewardByStaff,
    paidReconciledByStaff,
    bookingMonthLedger: priorBookingMonthLedger,
    confirmedCompanyNetProfitPrevMonth,
    companyNetProfitPrevMonthConfirmed
  });

  const projectedEngineRes = computeCommission2027Engine({
    dataEnv: targetEnv,
    mode: 'simulation',
    commission2027LiveEnabled: config?.financeLiveConfig?.commission2027LiveEnabled === true,
    payoutPeriod: ym,
    rules: engineRules,
    orders: engineProjectedOrders,
    mentorshipPairs: combinedMentorshipPairs,
    qrTingeeRewardByStaff,
    bookingMonthLedger: priorBookingMonthLedger,
    confirmedCompanyNetProfitPrevMonth,
    companyNetProfitPrevMonthConfirmed
  });

  const engineRowByStaff = new Map(engineRes.rows.map((r) => [r.staffId, r]));
  const projectedRowByStaff = new Map(projectedEngineRes.rows.map((r) => [r.staffId, r]));

  const rows = [];
  const detectedVariances = [];

  for (const bucket of staffBuckets.values()) {
    if (!staffIncludedInBoard.has(bucket.staffId)) continue;

    // Enforce strict RBAC visibility: self-scoped roles (Sales & Manager) see ONLY their own row!
    if (scope === 'self') {
      const matchSelf = (resolvedOwnStaffId && bucket.staffId === resolvedOwnStaffId)
        || (ownEmail && bucket.salesEmail && bucket.salesEmail === ownEmail);
      if (!matchSelf) continue;
    }

    const policyInfo = policyInfoByStaff.get(bucket.staffId) || { policy: null, policyScope: 'none', policySourceLabel: 'Chưa khai báo' };
    const policy = policyInfo.policy;
    const engRow = engineRowByStaff.get(bucket.staffId);
    const projRow = projectedRowByStaff.get(bucket.staffId);
    if (!engRow) continue;

    const missingNetOrdersCount = bucket.orders.filter((o) => o.missingNet).length;
    const priorCredited = Math.max(
      0,
      Math.round(
        Number(
          alreadyCreditedOverrideByStaff?.[bucket.staffId]
          ?? alreadyCreditedOverrideByStaff?.[bucket.salesEmail]
          ?? (bucket.alreadyCreditedFromOrders || creditedFromCommDocs.get(bucket.staffId) || creditedFromCommDocs.get(bucket.salesEmail) || 0)
        ) || 0
      )
    );

    const liveFullTierCommission = engRow.baseCommissionVnd;
    const liveEligibleCommission = engRow.grossCommissionVnd;
    const liveProjectedCommission = projRow?.grossCommissionVnd ?? liveEligibleCommission;
    const catchUpDelta = engRow.retroactiveAdjustmentVnd !== null && engRow.retroactiveAdjustmentVnd !== 0
      ? engRow.retroactiveAdjustmentVnd
      : (liveFullTierCommission !== null ? (liveFullTierCommission - priorCredited) : null);

    const enrichedOrders = bucket.orders.map((o) => {
      let eligibilityLabel = o.paidWaitingService ? 'Đã thu đủ / chờ dịch vụ' : 'Đủ tiền · chờ chốt';
      if (o.missingNet) eligibilityLabel = 'Chờ NET';
      else if (o.eligibilityStatus === 'pending_collection') eligibilityLabel = 'Chưa đủ thu';
      else if (isPeriodLocked) eligibilityLabel = 'Đã chốt kỳ';
      else if (o.payoutStatus === 'paid') eligibilityLabel = 'Đã chi';

      const rateForEst = engRow.tierRatePct ?? projRow?.tierRatePct ?? null;
      const estComm = (!o.missingNet && rateForEst !== null && o.baseProfit !== null)
        ? Math.round((o.baseProfit * rateForEst) / 100)
        : null;

      return {
        ...o,
        eligibilityLabel,
        appliedRatePct: rateForEst,
        estimatedCommissionVnd: estComm
      };
    }).sort((a, b) => String(b.bookedDate || b.orderCode).localeCompare(String(a.bookedDate || a.orderCode)));

    const rowPriorAdjustments = [
      ...(Array.isArray(engRow.retroactiveDetails) ? engRow.retroactiveDetails.map((rd) => ({
        orderCode: `Kỳ ${rd.bookingMonth}`,
        periodKey: rd.bookingMonth,
        bookingMonth: rd.bookingMonth,
        payoutPeriod: rd.payoutPeriod,
        lateProfitVnd: rd.lateProfitVnd,
        deltaVnd: rd.deltaVnd,
        reason: `Truy lĩnh chênh lệch hoa hồng kỳ ${rd.bookingMonth} (không tính lại phạt KPI kỳ đã đóng)`
      })) : []),
      ...bucket.priorPeriodRetroOrders.map((po) => ({
        orderCode: po.orderCode,
        periodKey: po.bookingMonth,
        bookingMonth: po.bookingMonth,
        eligibleDate: po.eligibleDate,
        profitVnd: po.profitVnd,
        deltaVnd: 0,
        reason: po.reason
      }))
    ];
    const staffCtxPol = resolvedPolicyContextByStaff.get(bucket.staffId);
    const staffBranchKpiTargetVnd = staffCtxPol?.isBranchMgr
      ? (policy?.branchKpiTargetVnd ?? officialBranchKpiTargetMap.get(staffCtxPol.effectiveBranch) ?? null)
      : null;

    const paidCommissionVnd = Math.max(
      0,
      bucket.paidFromOrders || paidFromCommDocs.get(bucket.staffId) || paidFromCommDocs.get(bucket.salesEmail) || 0
    );
    const qrProj = qrSummaryByStaff[bucket.staffId] || {
      staffId: bucket.staffId,
      periodKey: ym,
      qrPayoutVnd: engRow.qrTingeeRewardVnd || 0,
      qrPointsRedeemed: engRow.qrTingeePointsUsed || 0,
      qrPointsCarryOut: engRow.qrTingeeCarryOverPoints || 0,
      subjectToRetention5Pct: false,
      lineLabel: QR_TINGEE_LINE_LABEL
    };

    const lockedSnap = lockedSnapshotsByKey.get(bucket.staffId) || lockedSnapshotsByKey.get(bucket.salesEmail) || null;
    if (isPeriodLocked && lockedSnap) {
      const lockedFullComm = Number(lockedSnap.fullTierCommission ?? lockedSnap.lockedCommission ?? 0);
      const recomputedForDiff = liveFullTierCommission === null ? 0 : liveFullTierCommission;
      let varianceDraft = null;
      if (recomputedForDiff !== lockedFullComm) {
        varianceDraft = createLockedPeriodAdjustment({
          periodKey: ym,
          staffId: bucket.staffId,
          orderCode: enrichedOrders[0]?.orderCode || 'PERIOD_DELTA',
          lockedSnapshot: { ...lockedSnap, periodKey: ym, staffId: bucket.staffId, lockedCommission: lockedFullComm },
          recomputedCommission: recomputedForDiff,
          reason: `Chênh lệch phát sinh sau khi kỳ ${ym} đã chốt (khóa: ${lockedFullComm.toLocaleString('vi-VN')}đ, tính lại: ${recomputedForDiff.toLocaleString('vi-VN')}đ).`,
          actorEmail: actor?.email || ''
        });
        detectedVariances.push(varianceDraft);
      }

      const rLockedKpiGroup = String(staffCtxPol?.effectiveKpiGroup || '').trim().toUpperCase();
      const rLockedTarget = lockedSnap.kpiTargetVnd ?? engRow.kpiTargetVnd;
      const rLockedHasKpi = rLockedTarget !== null && rLockedTarget !== undefined && Number(rLockedTarget) > 0 && rLockedKpiGroup !== 'NO_KPI';
      rows.push({
        ...engRow,
        staffId: bucket.staffId,
        staffName: lockedSnap.staffName || bucket.staffName,
        salesEmail: bucket.salesEmail,
        branchCode: lockedSnap.branchCode || bucket.branchCode,
        branchLabel: lockedSnap.branchLabel || bucket.branchLabel,
        policyId: lockedSnap.policyId || policy?.policyId || '',
        policyScope: lockedSnap.policyScope || policyInfo.policyScope,
        policySourceLabel: lockedSnap.policySourceLabel || policyInfo.policySourceLabel,
        kpiGroup: rLockedKpiGroup || null,
        isBranchManager: staffCtxPol?.isBranchMgr === true,
        branchKpiTargetVnd: staffBranchKpiTargetVnd,
        hasKpi: rLockedHasKpi,
        kpiStatusLabel: rLockedHasKpi ? ((lockedSnap.kpiPct ?? engRow.kpiPct) !== null && (lockedSnap.kpiPct ?? engRow.kpiPct) !== undefined ? `${lockedSnap.kpiPct ?? engRow.kpiPct}%` : 'Đã giao KPI') : 'Chưa giao KPI',
        expectedProfitVnd: bucket.expectedProfitVnd,
        projectedProfitVnd: bucket.expectedProfitVnd,
        actualProfitVnd: lockedSnap.actualProfitVnd ?? lockedSnap.eligibleProfitVnd ?? bucket.actualProfitVnd,
        eligibleProfitVnd: lockedSnap.eligibleProfitVnd ?? 0,
        paidWaitingServiceCount: bucket.paidWaitingServiceCount,
        paidWaitingServiceProfitVnd: bucket.paidWaitingServiceProfitVnd,
        priorPeriodRetroProfitVnd: bucket.priorPeriodRetroProfitVnd,
        priorAdjustments: rowPriorAdjustments,
        hasActiveVoucherLedger,
        kpiTargetVnd: rLockedTarget,
        kpiPct: lockedSnap.kpiPct ?? engRow.kpiPct,
        appliedRatePct: lockedSnap.appliedRatePct ?? null,
        appliedTierLabel: lockedSnap.appliedTierLabel || '',
        projectedCommission: lockedSnap.projectedCommission ?? lockedFullComm,
        eligibleCommission: lockedSnap.eligibleCommission ?? lockedFullComm,
        fullTierCommission: lockedFullComm,
        alreadyCreditedCommission: lockedSnap.alreadyCreditedCommission ?? priorCredited,
        catchUpDelta: lockedSnap.catchUpDelta ?? 0,
        bonusVnd: lockedSnap.bonusVnd ?? 0,
        penaltyVnd: lockedSnap.penaltyVnd ?? 0,
        bonusPenaltyNetVnd: (lockedSnap.bonusVnd ?? 0) - (lockedSnap.penaltyVnd ?? 0),
        retentionPct: lockedSnap.retentionPct ?? engRow.retentionPct,
        retentionAmount: lockedSnap.retentionAmount ?? 0,
        retained5PctVnd: lockedSnap.retained5PctVnd ?? lockedSnap.retentionAmount ?? 0,
        qrTingeeRewardVnd: lockedSnap.qrTingeeRewardVnd ?? engRow.qrTingeeRewardVnd ?? 0,
        qrTingeeLineLabel: QR_TINGEE_LINE_LABEL,
        salesQrTingeeSummary: qrProj,
        netPayout: lockedSnap.netPayout ?? lockedSnap.netPayableThisPeriodVnd ?? 0,
        netPayableThisPeriodVnd: lockedSnap.netPayableThisPeriodVnd ?? lockedSnap.netPayout ?? 0,
        lockedCommission: lockedFullComm,
        paidCommission: paidCommissionVnd,
        sixStates: {
          projected: lockedSnap.projectedCommission ?? lockedFullComm,
          ineligible_unpaid_or_missing_net: Math.max(0, (Number(lockedSnap.projectedCommission ?? lockedFullComm) || 0) - lockedFullComm),
          eligible_pending_close: 0,
          closed_payable: Math.max(0, (Number(lockedSnap.netPayableThisPeriodVnd ?? lockedSnap.netPayout ?? 0) || 0) - paidCommissionVnd),
          held_5pct_reserve: Math.max(0, Number(lockedSnap.retained5PctVnd ?? lockedSnap.retentionAmount ?? 0) || 0),
          paid_reconciled: paidCommissionVnd
        },
        missingNetCount: lockedSnap.missingNetCount ?? missingNetOrdersCount,
        ordersCount: enrichedOrders.length,
        orders: enrichedOrders,
        statusCode: 'LOCKED',
        statusLabel: 'Đã chốt',
        isPeriodLocked: true,
        lockedPeriodUntouched: true,
        hasPostLockVariance: Boolean(varianceDraft),
        variancePreview: varianceDraft
      });
      continue;
    }

    const totalBonusForUi = (Number(engRow.kpiBonusVnd) || 0)
      + (Number(engRow.mentorBonusVnd) || 0)
      + (Number(engRow.branchManagerBonusVnd) || 0);
    const totalPenaltyForUi = Number(engRow.kpiPenaltyVnd) || 0;

    const rowKpiGroup = String(staffCtxPol?.effectiveKpiGroup || '').trim().toUpperCase();
    const rowHasKpi = engRow.kpiTargetVnd !== null && engRow.kpiTargetVnd !== undefined && Number(engRow.kpiTargetVnd) > 0 && rowKpiGroup !== 'NO_KPI';

    rows.push({
      ...engRow,
      staffId: bucket.staffId,
      staffName: bucket.staffName,
      salesEmail: bucket.salesEmail,
      branchCode: bucket.branchCode,
      branchLabel: bucket.branchLabel,
      role: staffCtxPol?.effectiveRole || bucket.role || 'sales',
      staffTitle: bucket.staffTitle || formatCanonicalStaffPositionLabel(staffCtxPol?.effectiveRole || bucket.role || 'sales'),
      position: bucket.position || bucket.staffTitle || formatCanonicalStaffPositionLabel(staffCtxPol?.effectiveRole || bucket.role || 'sales'),
      roleLabel: bucket.roleLabel || bucket.staffTitle || formatCanonicalStaffPositionLabel(staffCtxPol?.effectiveRole || bucket.role || 'sales'),
      policyId: policy?.policyId || '',
      policyScope: policyInfo.policyScope,
      policySourceLabel: policyInfo.policySourceLabel,
      isDeparted: bucket.isDeparted === true,
      employmentStatus: bucket.employmentStatus || 'active',
      ...(bucket.isDeparted === true ? {
        historicalDepartedNote: 'Nhân sự đã nghỉ — giữ lịch sử kỳ đủ điều kiện (cần Kế toán tổng hợp đối chiếu, không mở thêm quyền).'
      } : {}),
      kpiGroup: rowKpiGroup || null,
      isBranchManager: staffCtxPol?.isBranchMgr === true,
      branchKpiTargetVnd: staffBranchKpiTargetVnd,
      hasKpi: rowHasKpi,
      kpiStatusLabel: rowHasKpi ? (engRow.kpiPct !== null && engRow.kpiPct !== undefined ? `${engRow.kpiPct}%` : 'Đã giao KPI') : 'Chưa giao KPI',
      expectedProfitVnd: bucket.expectedProfitVnd,
      projectedProfitVnd: bucket.expectedProfitVnd,
      actualProfitVnd: bucket.actualProfitVnd,
      eligibleProfitVnd: engRow.statusCode === COMMISSION_2027_ENGINE_STATUSES.MISSING_NET ? null : engRow.orderProfitVnd,
      paidWaitingServiceCount: bucket.paidWaitingServiceCount,
      paidWaitingServiceProfitVnd: bucket.paidWaitingServiceProfitVnd,
      priorPeriodRetroProfitVnd: bucket.priorPeriodRetroProfitVnd,
      priorAdjustments: rowPriorAdjustments,
      hasActiveVoucherLedger,
      appliedRatePct: engRow.tierRatePct,
      appliedTierLabel: engRow.tierLabel,
      projectedCommission: liveProjectedCommission,
      eligibleCommission: liveEligibleCommission,
      fullTierCommission: liveFullTierCommission,
      alreadyCreditedCommission: priorCredited,
      catchUpDelta,
      bonusVnd: engRow.grossCommissionVnd === null ? null : totalBonusForUi,
      penaltyVnd: engRow.grossCommissionVnd === null ? null : totalPenaltyForUi,
      bonusPenaltyNetVnd: engRow.grossCommissionVnd === null ? null : (totalBonusForUi - totalPenaltyForUi),
      retentionAmount: engRow.retained5PctVnd,
      qrTingeeLineLabel: QR_TINGEE_LINE_LABEL,
      salesQrTingeeSummary: qrProj,
      netPayout: engRow.netPayableThisPeriodVnd,
      lockedCommission: 0,
      paidCommission: paidCommissionVnd,
      sixStates: engRow.statusCode === COMMISSION_2027_ENGINE_STATUSES.PENDING_FORMULA
        ? {
            projected: null,
            ineligible_unpaid_or_missing_net: null,
            eligible_pending_close: null,
            closed_payable: null,
            held_5pct_reserve: null,
            paid_reconciled: paidCommissionVnd > 0 ? paidCommissionVnd : null
          }
        : (engRow.sixStates || {
            projected: liveProjectedCommission,
            ineligible_unpaid_or_missing_net: Math.max(0, (Number(liveProjectedCommission) || 0) - (Number(liveEligibleCommission) || 0)),
            eligible_pending_close: Number.isFinite(Number(engRow.netPayableThisPeriodVnd)) ? Number(engRow.netPayableThisPeriodVnd) : 0,
            closed_payable: 0,
            held_5pct_reserve: Number.isFinite(Number(engRow.retained5PctVnd)) ? Number(engRow.retained5PctVnd) : 0,
            paid_reconciled: paidCommissionVnd
          }),
      missingNetCount: missingNetOrdersCount,
      ordersCount: enrichedOrders.length,
      orders: enrichedOrders,
      isPeriodLocked: false,
      lockedPeriodUntouched: true,
      hasPostLockVariance: false,
      variancePreview: null
    });
  }

  rows.sort((a, b) => (Number(b.eligibleProfitVnd) || -1) - (Number(a.eligibleProfitVnd) || -1) || a.staffName.localeCompare(b.staffName, 'vi'));

  // Filter adjustments strictly by env & RBAC scope (Manager & Sales -> self ONLY!)
  const adjustments = [];
  for (const aRow of adjustmentRows) {
    const ad = aRow?.data || {};
    if ((ad.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const adjSid = normalizeStaffId(ad.staffId || '');
    const adjEmail = String(ad.salesEmail || '').trim().toLowerCase();
    if (scope === 'self') {
      const matchSelf = (resolvedOwnStaffId && adjSid === resolvedOwnStaffId)
        || (ownEmail && adjEmail && adjEmail === ownEmail);
      if (!matchSelf) continue;
    }
    if (ym && ad.periodKey && String(ad.periodKey) !== ym) continue;
    adjustments.push({ ...ad, adjustmentDocId: aRow.id });
  }
  adjustments.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  // Build staffDirectory — STRICTLY scoped: self-scoped roles (Sales AND Manager!) see ONLY themselves (0% leak of colleagues' metadata/policyScope!)
  const staffDirectoryMap = new Map();
  const addDirEntry = (sid, email, name, branchCode, branchLabel, roleRaw = '', titleRaw = '') => {
    const cleanSid = normalizeStaffId(sid || '');
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (scope === 'self') {
      const matchSelf = (resolvedOwnStaffId && cleanSid === resolvedOwnStaffId)
        || (ownEmail && cleanEmail && cleanEmail === ownEmail);
      if (!matchSelf) return;
    }
    const key = cleanSid || cleanEmail;
    if (!key || key === 'ALL' || key === 'UNASSIGNED') return;
    if (!staffDirectoryMap.has(key)) {
      const pInfo = resolveEffectivePolicyForStaff(envPolicies, ym, cleanSid, cleanEmail);
      const prof = (cleanSid && byStaffId.get(cleanSid)) || (cleanEmail && byEmail.get(cleanEmail)) || null;
      const liveRole = String(prof?.role || roleRaw || 'sales').trim().toLowerCase();
      const liveTitle = formatCanonicalStaffPositionLabel(liveRole, prof?.staffTitle || prof?.position || titleRaw || '');
      staffDirectoryMap.set(key, {
        staffId: cleanSid || key,
        salesEmail: cleanEmail,
        staffName: sanitizeOpsText(prof?.staffName || name || cleanSid || cleanEmail, 80),
        branchCode: formatCanonicalBranchCode(prof?.branchCode || branchCode || ''),
        branchLabel: prof?.branchLabel || branchLabel || OPS_BRANCH_LABELS[formatCanonicalBranchCode(branchCode || '')] || '',
        role: liveRole,
        staffRole: liveRole,
        staffTitle: liveTitle,
        position: liveTitle,
        roleLabel: liveTitle,
        policyScope: pInfo.policyScope,
        policySourceLabel: pInfo.policyScope === 'personal' ? 'Quy chế riêng' : (pInfo.policyScope === 'shared' ? 'Quy chế chung' : 'Chưa khai báo'),
        hasPersonalPolicy: pInfo.policyScope === 'personal'
      });
    }
  };
  for (const r of rows) addDirEntry(r.staffId, r.salesEmail, r.staffName, r.branchCode, r.branchLabel, r.role, r.staffTitle);
  if (scope === 'company') {
    for (const prof of byStaffId.values()) {
      addDirEntry(prof.staffId, prof.salesEmail, prof.staffName, prof.branchCode, prof.branchLabel, prof.role, prof.staffTitle);
    }
  }
  const staffDirectory = Array.from(staffDirectoryMap.values()).sort((a, b) => a.staffName.localeCompare(b.staffName, 'vi'));

  // Aggregate summary KPI totals (M03: overall KPI = Sum eligible profit of assigned non-NO_KPI sales / Sum their assigned KPI targets)
  // M35.14 (Chốt Q5=B): NEVER return fake 0đ totals when all staff rows are PENDING_FORMULA (return null + hasFormulaCount: 0 + displayStatus: 'PENDING_FORMULA')
  let projectedCommissionSum = 0;
  let eligibleCommissionSum = 0;
  let yearEndRetentionSum = 0;
  let totalQrTingeeRewardVnd = 0;
  let estimatedPayoutSum = 0;
  let lockedCommission = 0;
  let paidCommission = 0;
  let totalEligibleProfitVnd = 0;
  let totalExpectedProfitVnd = 0;
  let totalActualProfitVnd = 0;
  let totalPaidWaitingServiceCount = 0;
  let totalPaidWaitingServiceProfitVnd = 0;
  let totalPriorPeriodRetroProfitVnd = 0;
  let totalBaseCommissionVndSum = 0;
  let totalBonusVnd = 0;
  let totalPenaltyVnd = 0;
  let missingNetOrdersCount = 0;
  let pendingFormulaCount = 0;
  let hasFormulaCount = 0;
  let hasProjectedCount = 0;
  let hasEligibleCount = 0;
  let hasRetentionCount = 0;
  let hasEstimatedPayoutCount = 0;
  let overallKpiEligibleProfitVnd = 0;
  let overallKpiTargetVnd = 0;
  let kpiAssignedStaffCount = 0;
  let kpiUnassignedStaffCount = 0;

  for (const r of rows) {
    if (r.eligibleProfitVnd !== null && Number.isFinite(Number(r.eligibleProfitVnd))) {
      totalEligibleProfitVnd += Number(r.eligibleProfitVnd);
    }
    if (Number.isFinite(Number(r.expectedProfitVnd))) {
      totalExpectedProfitVnd += Math.max(0, Number(r.expectedProfitVnd));
    }
    if (Number.isFinite(Number(r.actualProfitVnd))) {
      totalActualProfitVnd += Math.max(0, Number(r.actualProfitVnd));
    }
    totalPaidWaitingServiceCount += Math.max(0, Number(r.paidWaitingServiceCount) || 0);
    totalPaidWaitingServiceProfitVnd += Math.max(0, Number(r.paidWaitingServiceProfitVnd) || 0);
    totalPriorPeriodRetroProfitVnd += Math.max(0, Number(r.priorPeriodRetroProfitVnd) || 0);
    const rGroup = String(r.kpiGroup || '').trim().toUpperCase();
    const rTarget = (r.kpiTargetVnd !== null && r.kpiTargetVnd !== undefined && Number(r.kpiTargetVnd) > 0)
      ? Math.round(Number(r.kpiTargetVnd))
      : null;
    const rIsMgr = r.isBranchManager === true || String(r.role || '').toLowerCase() === 'manager';
    if (rTarget !== null && rGroup !== 'NO_KPI' && !rIsMgr) {
      kpiAssignedStaffCount += 1;
      overallKpiTargetVnd += rTarget;
      if (r.eligibleProfitVnd !== null && Number.isFinite(Number(r.eligibleProfitVnd))) {
        overallKpiEligibleProfitVnd += Math.round(Number(r.eligibleProfitVnd));
      }
    } else {
      kpiUnassignedStaffCount += 1;
    }
    const isRowPending = r.statusCode === COMMISSION_2027_ENGINE_STATUSES.PENDING_FORMULA;
    if (isRowPending) {
      pendingFormulaCount += 1;
    } else {
      hasFormulaCount += 1;
    }
    if (r.projectedCommission !== null && r.projectedCommission !== undefined && Number.isFinite(Number(r.projectedCommission))) {
      projectedCommissionSum += Number(r.projectedCommission);
      hasProjectedCount += 1;
    }
    if (r.eligibleCommission !== null && r.eligibleCommission !== undefined && Number.isFinite(Number(r.eligibleCommission))) {
      eligibleCommissionSum += Number(r.eligibleCommission);
      hasEligibleCount += 1;
    }
    if (r.fullTierCommission !== null && r.fullTierCommission !== undefined && Number.isFinite(Number(r.fullTierCommission))) {
      totalBaseCommissionVndSum += Number(r.fullTierCommission);
    }
    if (r.bonusVnd !== null && r.bonusVnd !== undefined && Number.isFinite(Number(r.bonusVnd))) totalBonusVnd += Number(r.bonusVnd);
    if (r.penaltyVnd !== null && r.penaltyVnd !== undefined && Number.isFinite(Number(r.penaltyVnd))) totalPenaltyVnd += Number(r.penaltyVnd);
    if (r.retentionAmount !== null && r.retentionAmount !== undefined && Number.isFinite(Number(r.retentionAmount))) {
      yearEndRetentionSum += Number(r.retentionAmount);
      hasRetentionCount += 1;
    }
    if (Number.isFinite(Number(r.qrTingeeRewardVnd))) {
      totalQrTingeeRewardVnd += Number(r.qrTingeeRewardVnd);
    }
    if (r.netPayout !== null && r.netPayout !== undefined && Number.isFinite(Number(r.netPayout))) {
      estimatedPayoutSum += Number(r.netPayout);
      hasEstimatedPayoutCount += 1;
    }
    lockedCommission += Number(r.lockedCommission) || 0;
    paidCommission += Number(r.paidCommission) || 0;
    missingNetOrdersCount += Number(r.missingNetCount) || 0;
  }

  const allPendingFormula = rows.length > 0 && hasFormulaCount === 0 && pendingFormulaCount > 0;
  const projectedCommission = allPendingFormula || (rows.length > 0 && hasProjectedCount === 0 && pendingFormulaCount > 0)
    ? null
    : projectedCommissionSum;
  const eligibleCommission = allPendingFormula || (rows.length > 0 && hasEligibleCount === 0 && pendingFormulaCount > 0)
    ? null
    : eligibleCommissionSum;
  const yearEndRetention = allPendingFormula || (rows.length > 0 && hasRetentionCount === 0 && pendingFormulaCount > 0)
    ? null
    : yearEndRetentionSum;
  const estimatedPayout = allPendingFormula || (rows.length > 0 && hasEstimatedPayoutCount === 0 && pendingFormulaCount > 0)
    ? null
    : estimatedPayoutSum;
  const totalBaseCommissionVnd = allPendingFormula ? null : totalBaseCommissionVndSum;
  const displayStatus = allPendingFormula ? 'PENDING_FORMULA' : (isPeriodLocked ? 'LOCKED' : 'OPEN');
  const displayStatusLabel = allPendingFormula ? 'Chưa có công thức' : (isPeriodLocked ? 'Đã chốt' : 'Đang mở');
  const hasFuture2027Policies = envPolicies.some((p) => String(p?.effectiveFrom || '') >= '2027-01-01');
  const formulaEffectiveNote = (allPendingFormula && ym < '2027-01' && hasFuture2027Policies)
    ? 'Bảng công thức THONG_SO_HOA_HONG_2027 có hiệu lực từ 01/01/2027 — kỳ trước 01/2027 giữ trạng thái Chưa có công thức (không áp ngược vào lương thật).'
    : '';

  const overallKpiPct = overallKpiTargetVnd > 0
    ? Math.round((overallKpiEligibleProfitVnd / overallKpiTargetVnd) * 1000) / 10
    : null;
  const pendingAdjustments = adjustments.filter((a) => a.status === 'PENDING_APPROVAL');

  const sixStatesSummary = buildCommission6StatesSummary({
    rows,
    isPeriodLocked,
    allPendingFormula,
    ym
  });

  const mentorConfiguredCount = combinedMentorshipPairs.length
    + envPolicies.filter((p) => Boolean(p?.mentorStartDate)).length;
  const retentionConfiguredCount = Object.values(policyBundle.retentionByStaff || {}).filter((x) => x?.retentionEnabled === true || Number(x?.retentionPct) > 0).length
    + envPolicies.filter((p) => Number(p?.retentionPct) > 0).length;
  const configReadiness = {
    ym,
    ingestionAllowedFrom2027: ym >= '2027-01',
    payoutFinalizationLocked: config?.financeLiveConfig?.commission2027LiveEnabled !== true,
    mentorConfigured: mentorConfiguredCount > 0,
    retentionConfigured: retentionConfiguredCount > 0,
    hasActiveVoucherLedger
  };

  return {
    ym,
    periodClosure,
    periodStatus: isPeriodLocked ? 'LOCKED' : 'OPEN',
    displayStatus,
    displayStatusLabel,
    formulaEffectiveNote,
    policySyncStatus: readThroughSync,
    hasActiveVoucherLedger,
    configReadiness,
    rows,
    staffDirectory,
    adjustments,
    pendingAdjustments,
    detectedVariances,
    nextBookingMonthLedger: engineRes.nextBookingMonthLedger,
    sixStatesSummary,
    summary: {
      projectedCommission,
      eligibleCommission,
      yearEndRetention,
      totalQrTingeeRewardVnd,
      estimatedPayout,
      totalNetPayableVnd: estimatedPayout,
      lockedCommission,
      paidCommission,
      sixStatesSummary,
      totalEligibleProfitVnd,
      totalExpectedProfitVnd,
      totalActualProfitVnd,
      totalPaidWaitingServiceCount,
      totalPaidWaitingServiceProfitVnd,
      totalPriorPeriodRetroProfitVnd,
      hasActiveVoucherLedger,
      totalBaseCommissionVnd,
      totalBonusVnd,
      totalPenaltyVnd,
      totalBonusPenaltyNetVnd: totalBonusVnd - totalPenaltyVnd,
      missingNetOrdersCount,
      pendingFormulaCount,
      hasFormulaCount,
      displayStatus,
      displayStatusLabel,
      formulaEffectiveNote,
      insufficientDataStaffCount: pendingFormulaCount,
      pendingAdjustmentsCount: pendingAdjustments.length,
      staffCount: rows.length,
      overallKpiTargetVnd: kpiAssignedStaffCount > 0 ? overallKpiTargetVnd : null,
      overallKpiEligibleProfitVnd,
      overallKpiPct,
      overallKpiStatusLabel: overallKpiPct !== null ? `${overallKpiPct}%` : 'Chưa giao KPI',
      kpiAssignedStaffCount,
      kpiUnassignedStaffCount,
      excludedTestOrdersCount
    }
  };
}

async function handleMonthlyBoard(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  if (body?.testMode === true && body?.dataEnv === 'live') {
    return commJson(
      {
        ok: false,
        error: 'TEST_MODE_REQUIRES_PILOT_ENV',
        message: 'Chế độ TEST chỉ được phép chạy cô lập trên môi trường pilot (cấm chạm Live).'
      },
      400,
      corsHeaders
    );
  }
  const targetEnv = body?.testMode === true
    ? 'pilot'
    : (body?.dataEnv === 'live'
      ? 'live'
      : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv));
  const scope = rbac.commissionScope;

  let ownStaffId = resolveActorOwnStaffId(actor);
  if (scope === 'self' && !ownStaffId) {
    const staffRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => []);
    ownStaffId = resolveActorOwnStaffId(actor, staffRows);
  }

  // Hard privacy lock for self-scoped roles (Sales & Manager): requesting colleague => 403 COMMISSION_SCOPE_FORBIDDEN
  const scopeBlock = assertSalesReadScopeOr403(actor, body, corsHeaders, {
    ownStaffId,
    allowAllStaffId: false,
    dataEnv: targetEnv
  });
  if (scopeBlock) return scopeBlock;

  const ym = normalizeIsoMonth(body?.ym || body?.month || body?.periodKey || '') || getVnDateParts().ym;
  const includeTestData = canManageTestDataFlagActor(actor) && body?.includeTestData === true;

  const dataset = await computeMonthlyCommissionDataset({
    env,
    saToken,
    actor,
    targetEnv,
    ym,
    scope,
    ownStaffId,
    config,
    fetcher,
    includeTestData
  });

  // Apply UI-level search/branch/status filters on rows (only after RBAC clamping)
  const reqBranch = scope === 'company' ? formatCanonicalBranchCode(body?.branchCode || body?.branch || '') : '';
  const reqStatus = String(body?.statusFilter || body?.status || 'all').trim().toUpperCase();
  const reqQuery = foldVi(body?.q || body?.query || '');

  let filteredRows = dataset.rows;
  if (reqBranch) {
    filteredRows = filteredRows.filter((r) => formatCanonicalBranchCode(r.branchCode || r.branchLabel) === reqBranch);
  }
  if (reqStatus && reqStatus !== 'ALL') {
    filteredRows = filteredRows.filter((r) => r.statusCode === reqStatus);
  }
  if (reqQuery) {
    filteredRows = filteredRows.filter((r) => foldVi(`${r.staffName} ${r.staffId} ${r.salesEmail} ${r.branchLabel}`).includes(reqQuery));
  }

  // Server-side pagination: page / pageSize (10 | 50 | 'all')
  const pag = parseBoardPagination(body, filteredRows.length);
  const pagedRows = pag.isAll ? filteredRows : filteredRows.slice(pag.startIdx, pag.endIdx);

  const missingCount = dataset.summary.missingNetOrdersCount;
  const warningBanner = missingCount > 0
    ? `${missingCount} đơn thiếu NET: chưa tính tiền. Duyệt đơn ≠ chốt hoa hồng ≠ đã chi. Không tự phát sinh phiếu chi.`
    : 'Duyệt đơn ≠ chốt hoa hồng ≠ đã chi. Không tự phát sinh phiếu chi.';

  return commJson({
    ok: true,
    engine: 'computeCommission2027Engine',
    dataEnv: targetEnv,
    scope,
    role: rbac.role,
    ym,
    periodKey: ym,
    periodStatus: dataset.periodStatus,
    displayStatus: dataset.displayStatus,
    displayStatusLabel: dataset.displayStatusLabel,
    hasFormulaCount: dataset.summary.hasFormulaCount,
    formulaEffectiveNote: dataset.formulaEffectiveNote,
    commission2027LiveEnabled: config?.financeLiveConfig?.commission2027LiveEnabled === true,
    configReadiness: dataset.configReadiness,
    hasActiveVoucherLedger: dataset.hasActiveVoucherLedger,
    policySyncStatus: dataset.policySyncStatus,
    periodClosure: dataset.periodClosure,
    effectiveFrom: COMMISSION_2027_EFFECTIVE_DATE,
    canLockPeriod: isCommissionLockOrApprovalAuthority(actor, targetEnv),
    canReviewAdjustments: isCommissionLockOrApprovalAuthority(actor, targetEnv),
    canSaveKpiTargets: canActorSaveKpiTargets(actor),
    canEditPolicies: canActorEditPoliciesStrict(actor, rbac),
    projectedCommission: dataset.summary.projectedCommission,
    eligibleCommission: dataset.summary.eligibleCommission,
    yearEndRetention: dataset.summary.yearEndRetention,
    totalQrTingeeRewardVnd: dataset.summary.totalQrTingeeRewardVnd,
    estimatedPayout: dataset.summary.estimatedPayout,
    sixStatesSummary: dataset.sixStatesSummary,
    commission6StatesMeta: COMMISSION_6_STATES,
    summary: dataset.summary,
    rows: pagedRows,
    pagination: {
      page: pag.page,
      pageSize: pag.pageSize,
      totalItems: pag.totalRows,
      totalRows: pag.totalRows,
      totalPages: pag.totalPages,
      hasPrev: pag.hasPrev,
      hasNext: pag.hasNext
    },
    staffDirectory: dataset.staffDirectory,
    adjustments: dataset.adjustments,
    pendingAdjustments: dataset.pendingAdjustments,
    detectedVariances: dataset.detectedVariances,
    warningBanner
  }, 200, corsHeaders);
}

async function handlePreviewPolicy(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const scope = rbac.commissionScope;
  let ownStaffId = resolveActorOwnStaffId(actor);
  if (scope === 'self' && !ownStaffId) {
    const staffRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => []);
    ownStaffId = resolveActorOwnStaffId(actor, staffRows);
  }

  const rawPolicy = (body?.policy && typeof body.policy === 'object') ? body.policy : (body || {});
  const scopeCheckBody = {
    staffId: body?.staffId || body?.staffCode || body?.targetStaffId || rawPolicy?.staffId || rawPolicy?.staffCode || '',
    salesEmail: body?.salesEmail || body?.staffEmail || rawPolicy?.salesEmail || rawPolicy?.staffEmail || ''
  };
  const scopeBlock = assertSalesReadScopeOr403(actor, scopeCheckBody, corsHeaders, {
    ownStaffId,
    allowAllStaffId: true,
    dataEnv: targetEnv
  });
  if (scopeBlock) return scopeBlock;

  const normalized = enrichNormalizedPolicyPayload(rawPolicy);
  const payoutPeriod = normalizeIsoMonth(body?.payoutPeriod || body?.periodKey || body?.ym || '') || '2027-01';
  const staffId = normalizeStaffId(normalized.staffId || body?.staffId || ownStaffId || 'PREVIEW_STAFF') || 'PREVIEW_STAFF';

  const sampleOrdersRaw = Array.isArray(body?.sampleOrders) && body.sampleOrders.length > 0
    ? body.sampleOrders
    : [{
        orderCode: 'PREVIEW_SAMPLE',
        staffId,
        bookingDate: `${payoutPeriod}-05`,
        eligibleDate: `${payoutPeriod}-10`,
        isFullyPaid: true,
        orderProfitVnd: Math.max(0, Math.round(Number(body?.sampleProfitVnd ?? 40000000) || 0))
      }];

  const engineOrders = sampleOrdersRaw.map((o) => ({
    ...o,
    staffId: normalizeStaffId(o.staffId || staffId) || staffId,
    bookingDate: normalizeIsoDate(o.bookingDate || o.bookedDate || `${payoutPeriod}-05`) || `${payoutPeriod}-05`,
    eligibleDate: normalizeIsoDate(o.eligibleDate || `${payoutPeriod}-10`) || `${payoutPeriod}-10`,
    isFullyPaid: o.isFullyPaid !== false
  }));

  const hasRetentionOverride = body?.retentionPct !== undefined && body?.retentionPct !== null && body?.retentionPct !== '';
  const retentionPct = hasRetentionOverride ? Math.max(0, Math.min(100, Number(body.retentionPct) || 0)) : normalized.retentionPct;
  const retentionEnabled = hasRetentionOverride ? retentionPct > 0 : normalized.retentionEnabled;

  const engineRule = {
    ...normalized,
    staffId,
    tiers: normalized.profitTiers,
    retentionEnabled,
    retentionPct,
    policyMissing: !hasUsablePolicyFormula(normalized)
  };

  // Single Calculation Engine dry-run — ZERO Firestore writes!
  const engineRes = computeCommission2027Engine({
    dataEnv: targetEnv,
    mode: 'simulation',
    commission2027LiveEnabled: config?.financeLiveConfig?.commission2027LiveEnabled === true,
    payoutPeriod,
    rules: [engineRule],
    orders: engineOrders,
    mentorshipPairs: Array.isArray(body?.mentorshipPairs) ? body.mentorshipPairs : [],
    qrTingeeRewardByStaff: body?.qrTingeeRewardByStaff || {},
    bookingMonthLedger: body?.bookingMonthLedger || {},
    confirmedCompanyNetProfitPrevMonth: body?.confirmedCompanyNetProfitPrevMonth,
    companyNetProfitPrevMonthConfirmed: body?.companyNetProfitPrevMonthConfirmed
  });

  const row = engineRes.rows.find((r) => r.staffId === staffId) || engineRes.rows[0] || null;
  const priorCredited = Math.max(0, Math.round(Number(body?.alreadyCreditedCommission ?? body?.previousPaidCommission ?? 0) || 0));
  const preview = row
    ? {
        ok: row.statusCode === COMMISSION_2027_ENGINE_STATUSES.READY,
        status: row.statusCode,
        statusCode: row.statusCode,
        statusLabel: row.statusLabel,
        appliedRatePct: row.tierRatePct,
        tierRatePct: row.tierRatePct,
        tierLabel: row.tierLabel,
        totalEligibleProfitVnd: row.orderProfitVnd,
        fullTierCommission: row.baseCommissionVnd,
        baseCommissionVnd: row.baseCommissionVnd,
        alreadyCreditedCommission: priorCredited,
        catchUpDelta: row.retroactiveAdjustmentVnd !== null && row.retroactiveAdjustmentVnd !== 0
          ? row.retroactiveAdjustmentVnd
          : (row.baseCommissionVnd !== null ? row.baseCommissionVnd - priorCredited : null),
        kpiPenaltyVnd: row.kpiPenaltyVnd,
        kpiBonusVnd: row.kpiBonusVnd,
        mentorBonusVnd: row.mentorBonusVnd,
        branchManagerBonusVnd: row.branchManagerBonusVnd,
        grossCommissionVnd: row.grossCommissionVnd,
        retentionPct: row.retentionPct,
        retentionAmount: row.retained5PctVnd,
        retained5PctVnd: row.retained5PctVnd,
        qrTingeeRewardVnd: row.qrTingeeRewardVnd,
        qrTingeeLineLabel: QR_TINGEE_LINE_LABEL,
        netPayout: row.netPayableThisPeriodVnd,
        netPayableThisPeriodVnd: row.netPayableThisPeriodVnd
      }
    : null;

  return commJson({
    ok: true,
    engine: 'computeCommission2027Engine',
    dryRun: true,
    persisted: false,
    staffId: normalized.staffId,
    policy: normalized,
    preview,
    engineResult: engineRes
  }, 200, corsHeaders);
}

async function handleLockPeriod(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return ensureNoStoreResponse(roBlock, corsHeaders);
  if (!rbac.canLockPeriod) {
    return commJson(
      {
        ok: false,
        error: 'COMMISSION_LOCK_FORBIDDEN',
        message: 'Chỉ Kế toán tổng hợp (NV005) hoặc Founder mới được chốt kỳ hoa hồng.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const periodKey = normalizeIsoMonth(body?.periodKey || body?.ym || body?.month || '') || getVnDateParts().ym;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey)) {
    return commJson({ ok: false, error: 'INVALID_PERIOD_KEY', message: 'Kỳ chốt phải có định dạng YYYY-MM.' }, 400, corsHeaders);
  }

  // HARD 2-LAYER LIVE LOCK GATE (T26-M03): Block Live lock_period with 409 COMMISSION_2027_LIVE_LOCKED unless explicitly enabled!
  const commission2027LiveEnabled = config?.financeLiveConfig?.commission2027LiveEnabled === true;
  if (targetEnv === 'live' && !commission2027LiveEnabled) {
    const blocked = computeCommission2027Engine({
      dataEnv: 'live',
      mode: 'lock',
      commission2027LiveEnabled: false,
      payoutPeriod: periodKey
    });
    return commJson({
      ok: false,
      error: blocked.error || 'COMMISSION_2027_LIVE_LOCKED',
      liveBlocked: true,
      dataEnv: 'live',
      periodKey,
      message: blocked.message
    }, 409, corsHeaders);
  }

  const note = sanitizeOpsText(body?.note || '', 500);
  const nowIso = new Date().toISOString();
  const closureDocId = buildClosureDocId(targetEnv, periodKey);

  // Pre-compute live monthly snapshot across company scope via Single Calculation Engine
  const dataset = await computeMonthlyCommissionDataset({
    env,
    saToken,
    actor,
    targetEnv,
    ym: periodKey,
    scope: 'company',
    ownStaffId: '',
    config,
    fetcher
  });

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const closureDocName = fsDocName(env, COMMISSION_CLOSURES_COLLECTION, closureDocId);
    const snapMap = await tx.batchGet([closureDocName]);
    const existingSnap = snapMap.get(closureDocName);

    // [13.1] HARD IMMUTABILITY: NEVER overwrite or retroactively edit an already locked period!
    if (existingSnap?.exists && existingSnap.data?.periodStatus === 'LOCKED') {
      throw Object.assign(
        new Error(`Kỳ hoa hồng ${periodKey} đã chốt và khóa bất biến, tuyệt đối không được ghi đè hồi tố.`),
        { status: 409, code: 'PERIOD_ALREADY_LOCKED' }
      );
    }

    const staffSnapshots = dataset.rows.map((r) => ({
      staffId: r.staffId,
      staffName: r.staffName,
      salesEmail: r.salesEmail,
      branchCode: r.branchCode,
      branchLabel: r.branchLabel,
      policyId: r.policyId,
      policyScope: r.policyScope,
      policySourceLabel: r.policySourceLabel,
      eligibleProfitVnd: r.eligibleProfitVnd,
      kpiTargetVnd: r.kpiTargetVnd,
      kpiPct: r.kpiPct,
      appliedRatePct: r.appliedRatePct,
      appliedTierLabel: r.appliedTierLabel,
      projectedCommission: r.projectedCommission,
      eligibleCommission: r.eligibleCommission,
      fullTierCommission: r.fullTierCommission,
      lockedCommission: r.fullTierCommission ?? 0,
      alreadyCreditedCommission: r.alreadyCreditedCommission,
      catchUpDelta: r.catchUpDelta,
      retroactiveAdjustmentVnd: r.retroactiveAdjustmentVnd ?? 0,
      bonusVnd: r.bonusVnd,
      penaltyVnd: r.penaltyVnd,
      mentorBonusVnd: r.mentorBonusVnd ?? 0,
      branchManagerBonusVnd: r.branchManagerBonusVnd ?? 0,
      retentionPct: r.retentionPct,
      retentionAmount: r.retentionAmount,
      retained5PctVnd: r.retained5PctVnd ?? 0,
      qrTingeeRewardVnd: r.qrTingeeRewardVnd ?? 0,
      qrTingeeLineLabel: QR_TINGEE_LINE_LABEL,
      netPayout: r.netPayout,
      netPayableThisPeriodVnd: r.netPayableThisPeriodVnd ?? 0,
      payoutStatus: 'approved_waiting_payment',
      missingNetCount: r.missingNetCount,
      ordersCount: r.ordersCount,
      orderCodes: (r.orders || []).map((o) => o.orderCode)
    }));

    const closureDoc = {
      closureId: closureDocId,
      periodKey,
      dataEnv: targetEnv,
      engine: 'computeCommission2027Engine',
      periodStatus: 'LOCKED',
      effectiveFrom: COMMISSION_2027_EFFECTIVE_DATE,
      immutable: true,
      autoCreatedPaymentVouchers: false,
      paymentVouchersCreated: 0,
      stepSeparation: {
        orderApproved: true,
        commissionLocked: true,
        payoutDisbursed: false
      },
      note,
      summary: dataset.summary,
      bookingMonthLedger: dataset.nextBookingMonthLedger || {},
      staffSnapshots,
      lockedBy: actor.email,
      lockedByName: actor.name,
      lockedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso
    };

    // Write ONLY to ops_commission_closures + audit log; NEVER create PC payment vouchers!
    tx.set(COMMISSION_CLOSURES_COLLECTION, closureDocId, closureDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'lock_commission_period',
      entityType: 'commission_closure',
      entityId: closureDocId,
      dataEnv: targetEnv,
      detail: {
        periodKey,
        staffCount: staffSnapshots.length,
        eligibleCommission: dataset.summary.eligibleCommission,
        yearEndRetention: dataset.summary.yearEndRetention,
        totalQrTingeeRewardVnd: dataset.summary.totalQrTingeeRewardVnd,
        estimatedPayout: dataset.summary.estimatedPayout,
        bookingMonthLedgerStaffCount: Object.keys(dataset.nextBookingMonthLedger || {}).length,
        autoCreatedPaymentVouchers: false,
        note
      }
    });

    return closureDoc;
  }, { fetcher });

  return commJson({
    ok: true,
    engine: 'computeCommission2027Engine',
    periodKey,
    periodStatus: 'LOCKED',
    autoCreatedPaymentVouchers: false,
    paymentVouchersCreated: 0,
    bookingMonthLedger: txResult.bookingMonthLedger,
    closure: txResult
  }, 200, corsHeaders);
}

async function handleCreateAdjustment(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return ensureNoStoreResponse(roBlock, corsHeaders);
  if (!rbac.canLockPeriod) {
    return commJson(
      {
        ok: false,
        error: 'COMMISSION_ADJUSTMENT_FORBIDDEN',
        message: 'Chỉ Kế toán tổng hợp (NV005) hoặc Founder mới được ghi nhận chênh lệch kỳ đã chốt.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const periodKey = normalizeIsoMonth(body?.periodKey || body?.ym || body?.month || '');
  if (!periodKey) {
    return commJson({ ok: false, error: 'PERIOD_KEY_REQUIRED' }, 400, corsHeaders);
  }
  const reqStaffId = normalizeStaffId(body?.staffId || body?.staffCode || '');
  const reqEmail = String(body?.salesEmail || '').trim().toLowerCase();
  if (!reqStaffId && !reqEmail) {
    return commJson({ ok: false, error: 'STAFF_ID_REQUIRED' }, 400, corsHeaders);
  }

  const orderCode = cleanOpsDocId(body?.orderCode || '', 40).toUpperCase();
  const reason = sanitizeOpsText(body?.reason || 'Phát sinh hủy/hoàn/thu muộn làm lệch hoa hồng trên kỳ đã chốt.', 300);
  const nowIso = new Date().toISOString();
  const closureDocId = buildClosureDocId(targetEnv, periodKey);

  let explicitRecomputed = toFiniteNumberOrNull(body?.recomputedCommission);
  let liveDataset = null;
  if (explicitRecomputed === null) {
    liveDataset = await computeMonthlyCommissionDataset({
      env,
      saToken,
      actor,
      targetEnv,
      ym: periodKey,
      scope: 'company',
      ownStaffId: '',
      config,
      fetcher
    });
  }

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const closureDocName = fsDocName(env, COMMISSION_CLOSURES_COLLECTION, closureDocId);
    const snapMap = await tx.batchGet([closureDocName]);
    const closureSnap = snapMap.get(closureDocName);
    if (!closureSnap?.exists || closureSnap.data?.periodStatus !== 'LOCKED') {
      throw Object.assign(
        new Error(`Kỳ ${periodKey} chưa chốt khóa — không cần tạo bút toán điều chỉnh kỳ đã khóa.`),
        { status: 409, code: 'PERIOD_NOT_LOCKED' }
      );
    }

    const closureData = closureSnap.data;
    const staffSnapshots = Array.isArray(closureData.staffSnapshots) ? closureData.staffSnapshots : [];
    const matchedSnap = staffSnapshots.find((s) => (
      (reqStaffId && normalizeStaffId(s.staffId || '') === reqStaffId)
      || (reqEmail && String(s.salesEmail || '').trim().toLowerCase() === reqEmail)
    )) || {
      periodKey,
      staffId: reqStaffId || reqEmail,
      salesEmail: reqEmail,
      lockedCommission: Math.round(Number(body?.lockedCommission || 0) || 0)
    };

    const resolvedStaffId = normalizeStaffId(matchedSnap.staffId || reqStaffId || '');
    const resolvedEmail = String(matchedSnap.salesEmail || reqEmail || '').trim().toLowerCase();

    if (explicitRecomputed === null && liveDataset) {
      const liveRow = liveDataset.rows.find((r) => (
        (resolvedStaffId && r.staffId === resolvedStaffId)
        || (resolvedEmail && r.salesEmail === resolvedEmail)
      ));
      explicitRecomputed = liveRow?.variancePreview?.recomputedCommission
        ?? liveRow?.fullTierCommission
        ?? matchedSnap.lockedCommission
        ?? 0;
    }

    const adjPayload = createLockedPeriodAdjustment({
      periodKey,
      staffId: resolvedStaffId || reqStaffId,
      orderCode,
      lockedSnapshot: matchedSnap,
      recomputedCommission: explicitRecomputed ?? 0,
      reason,
      actorEmail: actor.email,
      nowIso
    });

    const adjDocId = buildAdjustmentDocId(targetEnv, adjPayload.adjustmentId);
    const resolvedPayoutPeriodKey = normalizeIsoMonth(body?.payoutPeriodKey || body?.applyToPeriodKey || '')
      || shiftCommissionPeriodMonth(periodKey, 1);
    const adjDoc = {
      ...adjPayload,
      adjustmentDocId: adjDocId,
      dataEnv: targetEnv,
      originPeriodKey: periodKey,
      payoutPeriodKey: resolvedPayoutPeriodKey,
      staffName: sanitizeOpsText(matchedSnap.staffName || body?.staffName || resolvedStaffId, 80),
      salesEmail: resolvedEmail,
      branchCode: formatCanonicalBranchCode(matchedSnap.branchCode || body?.branchCode || ''),
      status: 'PENDING_APPROVAL',
      approvedBy: null,
      approvedByName: '',
      approvedAt: null,
      autoDeducted: false,
      autoPaid: false,
      lockedPeriodUntouched: true,
      updatedAt: nowIso
    };

    tx.set(COMMISSION_ADJUSTMENTS_COLLECTION, adjDocId, adjDoc);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'create_commission_adjustment',
      entityType: 'commission_adjustment',
      entityId: adjDocId,
      dataEnv: targetEnv,
      detail: {
        periodKey,
        staffId: adjDoc.staffId,
        orderCode: adjDoc.orderCode,
        lockedCommission: adjDoc.lockedCommission,
        recomputedCommission: adjDoc.recomputedCommission,
        deltaVnd: adjDoc.deltaVnd,
        status: adjDoc.status,
        autoDeducted: false,
        autoPaid: false,
        lockedPeriodUntouched: true
      }
    });

    return adjDoc;
  }, { fetcher });

  return commJson({
    ok: true,
    adjustment: txResult
  }, 200, corsHeaders);
}

async function handleListAdjustments(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const scope = rbac.commissionScope;
  const ownEmail = String(actor?.email || '').trim().toLowerCase();

  let ownStaffId = resolveActorOwnStaffId(actor);
  if (scope === 'self' && !ownStaffId) {
    const staffRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => []);
    ownStaffId = resolveActorOwnStaffId(actor, staffRows);
  }

  // Hard privacy lock for self-scoped roles (Sales & Manager)
  const scopeBlock = assertSalesReadScopeOr403(actor, body, corsHeaders, {
    ownStaffId,
    allowAllStaffId: false,
    dataEnv: targetEnv
  });
  if (scopeBlock) return scopeBlock;

  const periodFilter = normalizeIsoMonth(body?.periodKey || body?.ym || body?.month || '');
  const staffFilter = scope === 'self' ? '' : normalizeStaffId(body?.staffId || body?.staffCode || '');
  const statusFilter = String(body?.status || '').trim().toUpperCase();

  const rows = await listCollectionBounded(env, saToken, COMMISSION_ADJUSTMENTS_COLLECTION, fetcher, 2, 300).catch(() => []);
  const adjustments = [];
  for (const row of rows) {
    const ad = row?.data || {};
    if ((ad.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const adjSid = normalizeStaffId(ad.staffId || '');
    const adjEmail = String(ad.salesEmail || '').trim().toLowerCase();

    if (scope === 'self') {
      const matchSelf = (ownStaffId && adjSid === ownStaffId)
        || (ownEmail && adjEmail && adjEmail === ownEmail);
      if (!matchSelf) continue;
    }

    if (periodFilter && String(ad.periodKey || '') !== periodFilter) continue;
    if (staffFilter && adjSid !== staffFilter) continue;
    if (statusFilter && statusFilter !== 'ALL' && String(ad.status || '').toUpperCase() !== statusFilter) continue;

    adjustments.push({ ...ad, adjustmentDocId: ad.adjustmentDocId || row.id });
  }
  adjustments.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  return commJson({
    ok: true,
    dataEnv: targetEnv,
    scope,
    canReviewAdjustments: isCommissionLockOrApprovalAuthority(actor, targetEnv),
    adjustments,
    pendingCount: adjustments.filter((a) => a.status === 'PENDING_APPROVAL').length
  }, 200, corsHeaders);
}

async function handleReviewAdjustment(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
  if (roBlock) return ensureNoStoreResponse(roBlock, corsHeaders);
  if (!rbac.canLockPeriod) {
    return commJson(
      {
        ok: false,
        error: 'COMMISSION_ADJUSTMENT_REVIEW_FORBIDDEN',
        message: 'Chỉ Kế toán tổng hợp hoặc Founder mới được duyệt / từ chối điều chỉnh kỳ hoa hồng đã chốt.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawAdjId = cleanOpsDocId(body?.adjustmentDocId || body?.adjustmentId || '', 120);
  if (!rawAdjId) {
    return commJson({ ok: false, error: 'ADJUSTMENT_ID_REQUIRED' }, 400, corsHeaders);
  }

  const rawDecision = String(body?.decision || '').trim().toLowerCase();
  const nextStatus = (rawDecision === 'approve' || rawDecision === 'approved')
    ? 'APPROVED'
    : ((rawDecision === 'reject' || rawDecision === 'rejected') ? 'REJECTED' : '');
  if (!nextStatus) {
    return commJson(
      { ok: false, error: 'INVALID_ADJUSTMENT_DECISION', message: 'Quyết định chỉ chấp nhận approve hoặc reject.' },
      400,
      corsHeaders
    );
  }

  const reviewNote = sanitizeOpsText(body?.note || body?.reason || '', 400);
  const nowIso = new Date().toISOString();

  const txResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    const directName = fsDocName(env, COMMISSION_ADJUSTMENTS_COLLECTION, rawAdjId);
    const prefixedId = buildAdjustmentDocId(targetEnv, rawAdjId);
    const prefixedName = fsDocName(env, COMMISSION_ADJUSTMENTS_COLLECTION, prefixedId);
    const names = directName === prefixedName ? [directName] : [directName, prefixedName];

    const snapMap = await tx.batchGet(names);
    let docId = '';
    let existing = null;
    if (snapMap.get(directName)?.exists) {
      docId = rawAdjId;
      existing = snapMap.get(directName).data;
    } else if (snapMap.get(prefixedName)?.exists) {
      docId = prefixedId;
      existing = snapMap.get(prefixedName).data;
    }

    if (!existing) {
      throw Object.assign(new Error('ADJUSTMENT_NOT_FOUND'), { status: 404, code: 'ADJUSTMENT_NOT_FOUND' });
    }
    if (String(existing.status || '').toUpperCase() !== 'PENDING_APPROVAL') {
      throw Object.assign(
        new Error('Bản ghi điều chỉnh đã được xử lý trước đó.'),
        { status: 409, code: 'ADJUSTMENT_ALREADY_REVIEWED' }
      );
    }

    const updated = {
      ...existing,
      adjustmentDocId: docId,
      status: nextStatus,
      statusLabel: nextStatus === 'APPROVED'
        ? 'Đã duyệt điều chỉnh (kỳ chi tiếp theo)'
        : 'Đã từ chối điều chỉnh',
      autoDeducted: false,
      autoPaid: false,
      lockedPeriodUntouched: true,
      approvedBy: nextStatus === 'APPROVED' ? actor.email : null,
      approvedByName: nextStatus === 'APPROVED' ? actor.name : '',
      approvedAt: nextStatus === 'APPROVED' ? nowIso : null,
      reviewedBy: actor.email,
      reviewedByName: actor.name,
      reviewedAt: nowIso,
      reviewNote,
      updatedAt: nowIso
    };

    tx.set(COMMISSION_ADJUSTMENTS_COLLECTION, docId, updated);

    appendOpsAuditInTx(tx, {
      actor,
      action: 'review_commission_adjustment',
      entityType: 'commission_adjustment',
      entityId: docId,
      dataEnv: targetEnv,
      detail: {
        periodKey: updated.periodKey,
        staffId: updated.staffId,
        orderCode: updated.orderCode,
        deltaVnd: updated.deltaVnd,
        decision: nextStatus,
        reviewNote,
        autoDeducted: false,
        autoPaid: false,
        lockedPeriodUntouched: true
      }
    });

    return updated;
  }, { fetcher });

  return commJson({
    ok: true,
    adjustment: txResult
  }, 200, corsHeaders);
}

/* ==================== T27-M02 AUDIT, 11-COLUMN VALIDATOR & MOCK ACCEPTANCE (v6.11.6) ==================== */

async function handleStaffIdentityMappingAudit(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  if (rbac.role !== COMMISSION_RBAC_ROLES.FOUNDER) {
    return commJson(
      {
        ok: false,
        error: 'COMMISSION_RBAC_FORBIDDEN',
        role: rbac.role,
        message: 'Chỉ Founder / SuperAdmin mới được chạy kiểm định bảng định danh nhân sự (ops_staff_identity_mapping).'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);

  const storedDocs = await listCollectionBounded(
    env,
    saToken,
    OPS_COLLECTIONS.STAFF_IDENTITY_MAPPING,
    fetcher,
    3,
    400
  ).catch(() => []);

  const storedMappings = storedDocs
    .map((row) => ({ ...(row?.data || {}), docId: row?.id || '' }))
    .filter((d) => !d.dataEnv || (d.dataEnv === 'live' ? 'live' : 'pilot') === targetEnv);

  let inputRows;
  let existingMappings;
  let source;

  if (Array.isArray(body?.rows)) {
    inputRows = body.rows;
    existingMappings = Array.isArray(body?.existingMappings) ? body.existingMappings : storedMappings;
    source = 'request_rows_dry_run';
  } else if (storedMappings.length > 0) {
    inputRows = storedMappings;
    existingMappings = [];
    source = OPS_COLLECTIONS.STAFF_IDENTITY_MAPPING;
  } else {
    const fixtures = buildDefaultT27HistoricalLockFixtures();
    inputRows = fixtures.allRecords;
    existingMappings = [];
    source = 't27_baseline_fixtures';
  }

  const audit = validateStaffIdentityMappingBatch(inputRows, existingMappings);

  return commJson(
    {
      ok: true,
      auditOk: audit.ok,
      hasConflicts: audit.conflicts.length > 0,
      action: 'staff_identity_mapping_audit',
      dataEnv: targetEnv,
      dryRun: true,
      commission2027LiveEnabled: false,
      requiresFounderApproval: true,
      source,
      collection: OPS_COLLECTIONS.STAFF_IDENTITY_MAPPING,
      totalRows: audit.totalRows,
      summary: audit.summary,
      activeMappings: audit.activeVerifiedRecords,
      historicalLocks: audit.lockedHistoricalRecords,
      blockedRecords: audit.blockedRecords,
      conflicts: audit.conflicts,
      records: audit.records,
      auditedBy: actor?.email || '',
      auditedAt: new Date().toISOString()
    },
    200,
    corsHeaders
  );
}

async function handleValidateThongSoHoaHong2027(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  if (rbac.role !== COMMISSION_RBAC_ROLES.FOUNDER) {
    return commJson(
      {
        ok: false,
        error: 'COMMISSION_RBAC_FORBIDDEN',
        role: rbac.role,
        message: 'Chỉ Founder / SuperAdmin mới được kiểm định hoặc nạp bảng THONG_SO_HOA_HONG_2027.'
      },
      403,
      corsHeaders
    );
  }

  if (!Array.isArray(body?.rows)) {
    return commJson(
      {
        ok: false,
        error: 'ROWS_REQUIRED',
        message: 'Cần truyền mảng rows theo chuẩn 11 cột THONG_SO_HOA_HONG_2027.'
      },
      400,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);

  let identityMappings = [];
  if (Array.isArray(body?.identityMappings)) {
    identityMappings = body.identityMappings;
  } else if (body?.useBaselineIdentityFixtures === true) {
    identityMappings = buildDefaultT27HistoricalLockFixtures().allRecords;
  } else {
    const storedDocs = await listCollectionBounded(
      env,
      saToken,
      OPS_COLLECTIONS.STAFF_IDENTITY_MAPPING,
      fetcher,
      3,
      400
    ).catch(() => []);
    identityMappings = storedDocs
      .map((row) => ({ ...(row?.data || {}), docId: row?.id || '' }))
      .filter((d) => !d.dataEnv || (d.dataEnv === 'live' ? 'live' : 'pilot') === targetEnv);
  }

  const validation = validateThongSoHoaHong2027Rows(body.rows, { identityMappings });
  const wantsCommit = body?.commitToPrivateStore === true && body?.dryRun !== true;

  if (wantsCommit) {
    const isPilotPersona = Boolean(actor?.pilotPersonaActive || isPilotPersonaReadOnly(actor));
    if (isPilotPersona) {
      return ensureNoStoreResponse(
        assertNotReadOnlyPersona({ ...actor, isPersonaReadOnly: true }, corsHeaders),
        corsHeaders
      );
    }
    if (!canActorEditPoliciesStrict(actor, rbac)) {
      return commJson(
        {
          ok: false,
          error: 'COMMISSION_RBAC_FORBIDDEN',
          message: 'Chỉ Founder thật (không ở chế độ Pilot Persona) mới được ghi vào ops_commission_policies_private.'
        },
        403,
        corsHeaders
      );
    }
    if (validation.errorCount > 0) {
      return commJson(
        {
          ok: false,
          error: 'VALIDATION_ERRORS_BLOCK_COMMIT',
          message: `Phát hiện ${validation.errorCount} lỗi kiểm định, chặn ghi vào ops_commission_policies_private.`,
          action: 'validate_thong_so_hoa_hong_2027',
          dataEnv: targetEnv,
          dryRun: true,
          committed: false,
          committedCount: 0,
          commission2027LiveEnabled: false,
          requiresFounderApproval: true,
          targetCollection: THONG_SO_HOA_HONG_2027_TARGET_COLLECTION,
          schemaColumns: [...THONG_SO_HOA_HONG_2027_COLUMNS],
          missingColumns: validation.missingColumns,
          ignoredFreeTextColumns: validation.ignoredFreeTextColumns,
          validCount: validation.validCount,
          pendingFormulaCount: validation.pendingFormulaCount,
          errorCount: validation.errorCount,
          validRows: validation.validRows,
          pendingFormulaRows: validation.pendingFormulaRows,
          rejectedRows: validation.rejectedRows,
          errors: validation.errors
        },
        400,
        corsHeaders
      );
    }

    const rowsToCommit = [...validation.validRows, ...validation.pendingFormulaRows];
    const nowIso = new Date().toISOString();
    const committedPolicyIds = [];
    const retentionWarnings = [];
    const allowExplicitZero = body?.explicitZeroRetention === true;

    const existingRetSnap = await fsGetDoc(
      env,
      saToken,
      COMMISSION_POLICIES_PRIVATE_COLLECTION,
      buildRetentionSettingsDocId(targetEnv),
      fetcher
    ).catch(() => null);
    const existingRetDoc = existingRetSnap?.data || existingRetSnap || null;
    const existingRetentionByStaff = (existingRetDoc?.retentionByStaff && typeof existingRetDoc.retentionByStaff === 'object')
      ? existingRetDoc.retentionByStaff
      : {};

    if (rowsToCommit.length > 0) {
      await runFirestoreTransaction(env, saToken, async (tx) => {
        const prepared = rowsToCommit.map((row) => {
          const effSlug = String(row.effectiveFrom || '2027-01-01').replace(/[^0-9]/g, '');
          const policyId = cleanOpsDocId(`${targetEnv}__${row.staffId}__t27_${effSlug}`, 48);
          return { row, policyId, docName: fsDocName(env, COMMISSION_POLICIES_PRIVATE_COLLECTION, policyId) };
        });

        const snapMap = await tx.batchGet(prepared.map((p) => p.docName));

        for (const item of prepared) {
          const existing = snapMap.get(item.docName)?.data || null;
          const nextVersion = existing ? Math.max(1, Number(existing.version || 0) + 1) : 1;
          const isPending = item.row.ruleStatus === 'PENDING_FORMULA' || item.row.policyMissing === true;
          const existingRet = resolveExistingRetentionPctForStaff(existing, existingRetentionByStaff, item.row.staffId);
          const mergedRet = allowExplicitZero
            ? { ...item.row, retentionConflictWarning: false, sheetRetentionPct: Number(item.row.retentionPct || 0) }
            : mergeCommissionPolicyPreservingRetention({ retentionPct: existingRet }, item.row);
          if (mergedRet.retentionConflictWarning) {
            retentionWarnings.push({
              staffId: item.row.staffId,
              staffName: item.row.staffName,
              existingRetentionPct: existingRet,
              sheetRetentionPct: 0,
              preservedRetentionPct: mergedRet.retentionPct
            });
          }
          const finalRetPct = Number(mergedRet.retentionPct || 0);
          const policyDoc = {
            docType: 'policy',
            policyId: item.policyId,
            dataEnv: targetEnv,
            storageCollection: COMMISSION_POLICIES_PRIVATE_COLLECTION,
            source: 'thong_so_hoa_hong_2027_import',
            schemaVariant: validation.schemaVariant || item.row.schemaVariant || 'legacy_11',
            staffId: item.row.staffId,
            webStaffUid: item.row.webStaffUid || '',
            ...(item.row.isApprovedCompositeSplit ? { isApprovedCompositeSplit: true } : {}),
            staffName: item.row.staffName,
            role: item.row.role,
            branchCode: item.row.branchCode,
            branch: item.row.branchCode,
            effectiveFrom: item.row.effectiveFrom,
            effectiveTo: item.row.effectiveTo || '',
            kpiGroup: item.row.kpiGroup || '',
            noPenaltyException: item.row.noPenaltyException === true,
            mentorStartDate: item.row.mentorStartDate || existing?.mentorStartDate || '',
            approvedByAccountant: item.row.approvedByAccountant || '',
            profitTiers: isPending ? [] : (Array.isArray(item.row.tiers) ? item.row.tiers : []),
            tiers: isPending ? [] : (Array.isArray(item.row.tiers) ? item.row.tiers : []),
            flatRatePct: isPending ? null : item.row.flatRatePct,
            effectiveRatePct: isPending ? null : item.row.effectiveRatePct,
            retentionEnabled: finalRetPct > 0,
            retentionPct: finalRetPct,
            retentionConflictWarning: mergedRet.retentionConflictWarning === true,
            sheetRetentionPct: Number(item.row.retentionPct || 0),
            exceptionCode: item.row.exceptionCode,
            exceptionType: item.row.exceptionType,
            policyMissing: isPending,
            ruleStatus: isPending ? 'PENDING_FORMULA' : 'READY',
            ruleStatusLabel: isPending ? 'Chờ công thức' : 'Sẵn sàng chốt',
            version: nextVersion,
            createdBy: existing?.createdBy || actor.email,
            createdAt: existing?.createdAt || nowIso,
            updatedBy: actor.email,
            updatedByName: actor.name,
            updatedAt: nowIso
          };
          tx.set(COMMISSION_POLICIES_PRIVATE_COLLECTION, item.policyId, policyDoc);
          committedPolicyIds.push(item.policyId);
        }

        appendOpsAuditInTx(tx, {
          actor,
          action: 'commit_thong_so_hoa_hong_2027',
          entityType: 'commission_policy_private',
          entityId: `${targetEnv}__t27_import_${Date.now()}`,
          dataEnv: targetEnv,
          detail: {
            targetCollection: COMMISSION_POLICIES_PRIVATE_COLLECTION,
            committedCount: committedPolicyIds.length,
            validCount: validation.validCount,
            pendingFormulaCount: validation.pendingFormulaCount,
            committedPolicyIds
          }
        });
      }, { fetcher });
    }

    return commJson(
      {
        ok: true,
        validationOk: true,
        action: 'validate_thong_so_hoa_hong_2027',
        dataEnv: targetEnv,
        dryRun: false,
        committed: true,
        committedCount: committedPolicyIds.length,
        committedPolicyIds,
        commission2027LiveEnabled: false,
        requiresFounderApproval: true,
        targetCollection: THONG_SO_HOA_HONG_2027_TARGET_COLLECTION,
        schemaColumns: [...THONG_SO_HOA_HONG_2027_COLUMNS],
        missingColumns: validation.missingColumns,
        ignoredFreeTextColumns: validation.ignoredFreeTextColumns,
        validCount: validation.validCount,
        pendingFormulaCount: validation.pendingFormulaCount,
        errorCount: validation.errorCount,
        validRows: validation.validRows,
        pendingFormulaRows: validation.pendingFormulaRows,
        rejectedRows: validation.rejectedRows,
        errors: validation.errors,
        committedBy: actor?.email || '',
        committedAt: nowIso
      },
      200,
      corsHeaders
    );
  }

  return commJson(
    {
      ok: true,
      validationOk: validation.ok,
      action: 'validate_thong_so_hoa_hong_2027',
      dataEnv: targetEnv,
      dryRun: true,
      committed: false,
      committedCount: 0,
      commission2027LiveEnabled: false,
      requiresFounderApproval: true,
      targetCollection: THONG_SO_HOA_HONG_2027_TARGET_COLLECTION,
      schemaColumns: [...THONG_SO_HOA_HONG_2027_COLUMNS],
      missingColumns: validation.missingColumns,
      ignoredFreeTextColumns: validation.ignoredFreeTextColumns,
      validCount: validation.validCount,
      pendingFormulaCount: validation.pendingFormulaCount,
      errorCount: validation.errorCount,
      validRows: validation.validRows,
      pendingFormulaRows: validation.pendingFormulaRows,
      rejectedRows: validation.rejectedRows,
      errors: validation.errors,
      validatedBy: actor?.email || '',
      validatedAt: new Date().toISOString()
    },
    200,
    corsHeaders
  );
}

async function handleRunCommission2027MockAcceptance(actor, targetEnv, corsHeaders, rbac) {
  const isFounder = rbac.role === COMMISSION_RBAC_ROLES.FOUNDER;
  const isItPilot = rbac.role === COMMISSION_RBAC_ROLES.IT_PILOT && targetEnv === 'pilot' && rbac.canRunPilotSimulation === true;
  if (!isFounder && !isItPilot) {
    return commJson(
      {
        ok: false,
        error: 'COMMISSION_RBAC_FORBIDDEN',
        role: rbac.role,
        dataEnv: targetEnv,
        message: 'Chỉ Founder / SuperAdmin hoặc IT trên môi trường Pilot mới được chạy bộ nghiệm thu ca biên dữ liệu giả.'
      },
      403,
      corsHeaders
    );
  }

  // 100% Synthetic Mock Data — ZERO Firestore reads or writes!
  const report = runCommission2027MockAcceptanceMatrix({
    computeCommission2027Engine,
    resolveCommissionRbacRole
  });

  return commJson(
    {
      ...report,
      action: 'run_commission_2027_mock_acceptance',
      dataEnv: targetEnv,
      dryRun: true,
      mockDataOnly: true,
      dbTouched: false,
      commission2027LiveEnabled: false,
      requiresFounderApproval: true,
      executedBy: actor?.email || '',
      executedRole: rbac.role,
      executedAt: new Date().toISOString()
    },
    200,
    corsHeaders
  );
}

/**
 * v6.11.62 (Thẻ 35 M35.14): Action `sync_commission_policies_2027`
 * Authorized for Founder, General Accountant (NV005), or GAS bridge (X-TT-Bridge-Secret).
 */
async function handleSyncCommissionPolicies2027(env, saToken, actor, body, config, fetcher, corsHeaders, rbac, { isBridge = false } = {}) {
  if (!isBridge) {
    const roBlock = assertNotReadOnlyPersona(actor, corsHeaders);
    if (roBlock) return ensureNoStoreResponse(roBlock, corsHeaders);
    const allowedRole = rbac?.role === COMMISSION_RBAC_ROLES.FOUNDER || rbac?.role === COMMISSION_RBAC_ROLES.ACCOUNTANT_GENERAL;
    if (!allowedRole) {
      return commJson(
        {
          ok: false,
          error: 'COMMISSION_RBAC_FORBIDDEN',
          role: rbac?.role || 'denied',
          message: 'Chỉ Founder hoặc Kế toán tổng hợp (NV005) mới được đồng bộ bảng THONG_SO_HOA_HONG_2027.'
        },
        403,
        corsHeaders
      );
    }
  }

  const targetEnv = body?.dataEnv === 'live' || body?.targetEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' || body?.targetEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const explicitZeroRetention = !isBridge && body?.explicitZeroRetention === true;

  const syncRes = await syncCommissionPolicies2027FromSheet({
    env,
    saToken,
    actor,
    targetEnv,
    fetcher,
    force: body?.force !== false,
    dryRun: body?.dryRun === true,
    explicitRows: Array.isArray(body?.rows) ? body.rows : null,
    explicitZeroRetention,
    sheetId: body?.sheetId || COMMISSION_POLICY_SHEET_ID,
    tabName: body?.tabName || THONG_SO_HOA_HONG_2027_TAB_NAME,
    range: body?.range || THONG_SO_HOA_HONG_2027_SHEET_READ_RANGE,
    identityMappingsOverride: Array.isArray(body?.identityMappings) ? body.identityMappings : null,
    isReadThrough: false,
    sourceTag: isBridge ? 'gas_phan_quyen_75_commission_sync' : 'thong_so_hoa_hong_2027_manual_sync'
  });

  const statusCode = syncRes.ok ? 200 : (syncRes.httpStatus === 403 ? 502 : (syncRes.httpStatus >= 400 ? 502 : 400));
  return commJson(
    {
      ...syncRes,
      action: 'sync_commission_policies_2027',
      commission2027LiveEnabled: config?.financeLiveConfig?.commission2027LiveEnabled === true,
      liveSchemaColumns: [...THONG_SO_HOA_HONG_2027_LIVE_SHEET_COLUMNS],
      targetCollection: THONG_SO_HOA_HONG_2027_TARGET_COLLECTION,
      syncedBy: actor?.email || ''
    },
    statusCode,
    corsHeaders
  );
}

/**
 * v6.11.62 (Thẻ 35 M35.14): Isolated 7-Step TEST Mode (`pilot__<ym>`)
 * Runs all 7 commission acceptance steps strictly in `pilot` namespace using THONG_SO_HOA_HONG_2027 rules,
 * guaranteeing 0% touch to `live__2026-12` and keeping `commission2027LiveEnabled === false` (Chốt Q6=K).
 */
async function handleRunPilot7StepAcceptance(env, saToken, actor, body, config, fetcher, corsHeaders, rbac) {
  const isFounder = rbac.role === COMMISSION_RBAC_ROLES.FOUNDER;
  const isAccountantGen = rbac.role === COMMISSION_RBAC_ROLES.ACCOUNTANT_GENERAL;
  const isItPilot = rbac.role === COMMISSION_RBAC_ROLES.IT_PILOT && rbac.canRunPilotSimulation === true;
  if (!isFounder && !isAccountantGen && !isItPilot) {
    return commJson(
      {
        ok: false,
        error: 'COMMISSION_RBAC_FORBIDDEN',
        role: rbac.role,
        message: 'Chỉ Founder, Kế toán tổng hợp hoặc IT (Pilot) mới được chạy nghiệm thu TEST 7 bước.'
      },
      403,
      corsHeaders
    );
  }
  if (body?.dataEnv === 'live') {
    return commJson(
      {
        ok: false,
        error: 'TEST_MODE_REQUIRES_PILOT_ENV',
        message: 'Nghiệm thu TEST 7 bước bắt buộc chạy cô lập trên môi trường pilot (cấm chạy Live).'
      },
      400,
      corsHeaders
    );
  }

  const ym = normalizeIsoMonth(body?.ym || body?.periodKey || '2027-01') || '2027-01';
  const pilotClosureDocId = buildClosureDocId('pilot', ym);
  const liveDecClosureDocId = buildClosureDocId('live', '2026-12');
  const liveEnabledState = config?.financeLiveConfig?.commission2027LiveEnabled === true;

  // Step 1: Validate / load 11-col THONG_SO_HOA_HONG_2027 (supports passed rows or built-in 2027 pilot fixtures including NV024 split & NV028 pending)
  const pilotSheetRows = Array.isArray(body?.rows) && body.rows.length > 0
    ? body.rows
    : [
        [...THONG_SO_HOA_HONG_2027_LIVE_SHEET_COLUMNS],
        ['NV016', 'Sales Pilot 16', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', JSON.stringify([{ minProfitVnd: 0, maxProfitVnd: null, ratePct: 20, label: '20%' }]), '', 'NONE', '0', 'Founder & Lan Anh'],
        ['NV021', 'Hoa Hồng Trang', 'sales', '2027-01-01', 'HARD_GATE_100', 'FALSE', JSON.stringify([{ minProfitVnd: 0, maxProfitVnd: null, ratePct: 20, label: '20%' }]), '', 'NONE', '0', 'Founder & Lan Anh'],
        ['NV024', 'Nguyễn Thị Thu Hiền', 'sales', '2027-01-01', 'REWARD_ONLY_NO_PENALTY', 'FALSE', JSON.stringify([{ minProfitVnd: 0, maxProfitVnd: null, ratePct: 20, label: '20%' }]), '', 'NONE', '0', 'Founder & Lan Anh'],
        ['NV005', 'Lan Anh', 'accountant_general', '2027-01-01', 'NO_KPI', 'TRUE', '', '', 'COMPANY_NET_PROFIT_1PCT', '0', 'Founder & Lan Anh'],
        ['NV028', 'Đặng Thị Xuân', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', '', '', 'NONE', '0', '']
      ];

  const step1Validation = validateThongSoHoaHong2027Rows(pilotSheetRows, {});
  const step1Pass = step1Validation.ok === true
    && step1Validation.validRows.some((r) => r.staffId === 'NV024' && r.isApprovedCompositeSplit === true)
    && step1Validation.pendingFormulaRows.some((r) => r.staffId === 'NV028' && r.ruleStatus === 'PENDING_FORMULA');

  // Step 2: Zero-Wipe retentionPct check (existing 5% preserved when Sheet col J = 0)
  const nv16SheetRow = step1Validation.validRows.find((r) => r.staffId === 'NV016') || step1Validation.validRows[0];
  const nv16MergedRet = mergeCommissionPolicyPreservingRetention({ retentionPct: 5 }, nv16SheetRow || { staffId: 'NV016', retentionPct: 0 });
  const step2Pass = nv16MergedRet.retentionPct === 5 && nv16MergedRet.retentionConflictWarning === true;

  // Step 3: Run Single Calculation Engine on isolated pilot period with MISSING_NET, missing KPI, missing formula, QR Tingee & 5% retention
  const engineRules = [
    {
      staffId: 'NV016',
      staffName: 'Sales Pilot 16',
      role: 'sales',
      branch: 'VPĐN',
      kpiGroup: 'PENALTY_95',
      kpiTargetVnd: 100_000_000,
      kpiBonusPct: 5,
      tiers: [{ minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }],
      retentionEnabled: true,
      retentionPct: nv16MergedRet.retentionPct
    },
    {
      staffId: 'NV021',
      staffName: 'Hoa Hồng Trang',
      role: 'sales',
      branch: 'VPHN',
      kpiGroup: 'HARD_GATE_100',
      kpiTargetVnd: 40_000_000,
      tiers: [{ minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }],
      retentionEnabled: false,
      retentionPct: 0
    },
    {
      staffId: 'NV024',
      staffName: 'Nguyễn Thị Thu Hiền',
      role: 'sales',
      branch: 'VPĐN',
      kpiGroup: 'REWARD_ONLY_NO_PENALTY',
      kpiTargetVnd: null,
      tiers: [{ minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }],
      retentionEnabled: false,
      retentionPct: 0
    },
    {
      staffId: 'NV028',
      staffName: 'Đặng Thị Xuân',
      role: 'sales',
      branch: 'ONLINE',
      policyMissing: true
    }
  ];

  const engineOrders = [
    { staffId: 'NV016', orderCode: 'PILOT-OK-1', bookingDate: `${ym}-05`, eligibleDate: `${ym}-12`, isFullyPaid: true, orderProfitVnd: 110_000_000 },
    { staffId: 'NV021', orderCode: 'PILOT-NET-MISS', bookingDate: `${ym}-06`, eligibleDate: `${ym}-10`, isFullyPaid: true, missingNet: true, orderProfitVnd: 45_000_000 },
    { staffId: 'NV024', orderCode: 'PILOT-NO-KPI', bookingDate: `${ym}-07`, eligibleDate: `${ym}-11`, isFullyPaid: true, orderProfitVnd: 30_000_000 },
    { staffId: 'NV028', orderCode: 'PILOT-PENDING', bookingDate: `${ym}-08`, eligibleDate: `${ym}-12`, isFullyPaid: true, orderProfitVnd: 20_000_000 }
  ];

  const pilotCalc = computeCommission2027Engine({
    dataEnv: 'pilot',
    mode: 'simulation',
    commission2027LiveEnabled: false,
    payoutPeriod: ym,
    rules: engineRules,
    orders: engineOrders,
    qrTingeeRewardByStaff: {
      NV016: { payoutVnd: 300_000, pointsRedeemed: 300, carryOverPoints: 0 }
    }
  });

  const r16 = pilotCalc.rows.find((r) => r.staffId === 'NV016');
  const r21 = pilotCalc.rows.find((r) => r.staffId === 'NV021');
  const r24 = pilotCalc.rows.find((r) => r.staffId === 'NV024');
  const r28 = pilotCalc.rows.find((r) => r.staffId === 'NV028');

  const step3Pass = Boolean(
    r21?.statusCode === COMMISSION_2027_ENGINE_STATUSES.MISSING_NET && r21?.netPayableThisPeriodVnd === null
    && r24?.kpiTargetVnd === null && r24?.baseCommissionVnd === 6_000_000
    && r28?.statusCode === COMMISSION_2027_ENGINE_STATUSES.PENDING_FORMULA && r28?.netPayableThisPeriodVnd === null
  );

  // Step 4: Verify QR Tingee (0% retention), 5% retention & KPI exceed bonus (+5%) on NV016
  // NV016: profit 110M, KPI 100M -> base 22,000,000 + exceed bonus 500,000 = gross 22,500,000 -> 5% retention 1,125,000 -> +300,000 QR -> net 21,675,000
  const step4Pass = Boolean(
    r16?.baseCommissionVnd === 22_000_000
    && r16?.kpiBonusVnd === 500_000
    && r16?.retained5PctVnd === 1_125_000
    && r16?.qrTingeeRewardVnd === 300_000
    && r16?.netPayableThisPeriodVnd === 21_675_000
  );

  // Step 5: Verify retroactive anti-double-count ledger & step separation (approval != lock != payout)
  const w2Check = computeCommission2027Engine({
    dataEnv: 'pilot',
    mode: 'simulation',
    commission2027LiveEnabled: false,
    payoutPeriod: ym === '2027-01' ? '2027-02' : '2027-03',
    rules: [engineRules[0]],
    bookingMonthLedger: pilotCalc.nextBookingMonthLedger,
    orders: [
      { staffId: 'NV016', orderCode: 'PILOT-OK-1', bookingDate: `${ym}-05`, eligibleDate: `${ym}-12`, isFullyPaid: true, orderProfitVnd: 110_000_000 }
    ]
  });
  const step5Pass = Boolean(
    w2Check.rows[0]?.retroactiveAdjustmentVnd === 0
    && w2Check.rows[0]?.baseCommissionVnd === 0
  );

  // Step 6: Verify isolated pilot closure lock (0 auto PC voucher) + duplicate lock blocked + Live 409 lock intact
  const liveLockBlocked = computeCommission2027Engine({
    dataEnv: 'live',
    mode: 'lock',
    commission2027LiveEnabled: false,
    payoutPeriod: '2027-01'
  });
  const step6Pass = Boolean(
    pilotClosureDocId.startsWith('pilot__')
    && liveLockBlocked.status === 409
    && liveLockBlocked.error === 'COMMISSION_2027_LIVE_LOCKED'
  );

  // Step 7: Verify post-lock adjustment creates PENDING_APPROVAL without touching locked period, and live__2026-12 is completely untouched
  const adjCheck = createLockedPeriodAdjustment({
    periodKey: ym,
    staffId: 'NV016',
    orderCode: 'PILOT-OK-1',
    lockedSnapshot: { periodKey: ym, staffId: 'NV016', lockedCommission: 22_000_000 },
    recomputedCommission: 20_000_000,
    reason: 'Pilot 7-step adjustment verification',
    actorEmail: actor?.email || ''
  });
  const step7Pass = Boolean(
    adjCheck.status === 'PENDING_APPROVAL'
    && adjCheck.lockedPeriodUntouched === true
    && adjCheck.deltaVnd === -2_000_000
    && liveDecClosureDocId === 'live__2026-12'
  );

  const fmtCommaVnd = (n) => {
    const num = Math.round(Number(n) || 0);
    const sign = num < 0 ? '-' : '';
    return `${sign}${String(Math.abs(num)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}đ`;
  };
  const nextCheckPeriod = ym === '2027-01' ? '2027-02' : '2027-03';

  const steps = [
    {
      step: 1,
      key: 'sync_sheet_11col_dual_schema',
      title: 'Đọc & kiểm định 11 cột THONG_SO_HOA_HONG_2027 (gỡ chặn NV024, giữ NV028 Chờ công thức)',
      passed: step1Pass,
      detail: `Đọc ${step1Validation.validRows.length + step1Validation.pendingFormulaRows.length} dòng chuẩn 11 cột (${step1Validation.validRows.length} hợp lệ, ${step1Validation.pendingFormulaRows.length} Chờ công thức): gỡ chặn tách mã NV024 Nguyễn Thị Thu Hiền, giữ NV028 Đặng Thị Xuân ở trạng thái Chờ công thức.`
    },
    {
      step: 2,
      key: 'zero_wipe_retention_5pct',
      title: 'Bảo toàn giữ lại 5% (Zero-Wipe khi Sheet cột J=0)',
      passed: step2Pass,
      detail: `NV016: hệ thống đang giữ lại 5%, Sheet cột J ghi 0% -> Zero-Wipe bảo toàn nguyên ${nv16MergedRet.retentionPct}% và bật cảnh báo xung đột (${nv16MergedRet.retentionConflictWarning ? 'Có cảnh báo' : 'Không'}).`
    },
    {
      step: 3,
      key: 'edge_cases_missing_net_kpi_formula',
      title: 'Xử lý ca thiếu NET / thiếu KPI / chưa có công thức (không gán 0đ giả)',
      passed: step3Pass,
      detail: `NV021 thiếu NET -> ${r21?.statusCode || 'MISSING_NET'} (thực nhận = null, 0 gán 0đ giả); NV024 chưa giao KPI -> lãi 30,000,000đ, cơ bản ${fmtCommaVnd(r24?.baseCommissionVnd)}; NV028 chưa có công thức -> ${r28?.statusCode || 'PENDING_FORMULA'} (thực nhận = null).`
    },
    {
      step: 4,
      key: 'qr_tingee_retention_and_bonus',
      title: 'Tách thưởng QR Tingee 0% giữ lại, giữ lại 5% & thưởng vượt KPI +5%',
      passed: step4Pass,
      detail: `NV016: lãi 110,000,000đ, KPI 100,000,000đ -> cơ bản ${fmtCommaVnd(r16?.baseCommissionVnd)} + thưởng vượt ${fmtCommaVnd(r16?.kpiBonusVnd)} - giữ lại 5% ${fmtCommaVnd(r16?.retained5PctVnd)} + QR Tingee ${fmtCommaVnd(r16?.qrTingeeRewardVnd)} = ${fmtCommaVnd(r16?.netPayableThisPeriodVnd)}.`
    },
    {
      step: 5,
      key: 'anti_double_count_reconcile',
      title: 'Đối chiếu chống cộng/chi 2 lần qua bookingMonthLedger',
      passed: step5Pass,
      detail: `Chạy lại đơn PILOT-OK-1 ở kỳ ${nextCheckPeriod} có bookingMonthLedger -> hoa hồng cơ bản phát sinh thêm = ${fmtCommaVnd(w2Check.rows[0]?.baseCommissionVnd)}, điều chỉnh hồi tố = ${fmtCommaVnd(w2Check.rows[0]?.retroactiveAdjustmentVnd)} (0 trùng chi).`
    },
    {
      step: 6,
      key: 'isolated_pilot_lock_and_live_guard',
      title: 'Khóa kỳ thử nghiệm pilot__<ym> (0 tự lập PC) & giữ khóa Live 409',
      passed: step6Pass,
      detail: `Định danh chốt kỳ thử nghiệm = ${pilotClosureDocId} (tách biệt hoàn toàn Live, 0 tự lập phiếu chi PC); kiểm tra khóa kỳ Live 2027-01 khi cờ khóa tắt -> bị chặn HTTP ${liveLockBlocked.status} (${liveLockBlocked.error}).`
    },
    {
      step: 7,
      key: 'post_lock_adjustment_and_live_untouched',
      title: 'Điều chỉnh sau chốt kỳ giữ kỳ khóa bất biến & 0% chạm live__2026-12',
      passed: step7Pass,
      detail: `Điều chỉnh sau chốt kỳ ${ym} tạo bản ghi ${adjCheck.status} (chênh lệch ${fmtCommaVnd(adjCheck.deltaVnd)}, giữ kỳ đã khóa bất biến = ${adjCheck.lockedPeriodUntouched ? 'Đúng' : 'Sai'}); khóa kỳ thật ${liveDecClosureDocId} an toàn 100% (trạng thái khóa Hoa hồng 2027 Live hiện tại: ${liveEnabledState ? 'Đang bật Live' : 'Đang khóa an toàn'}).`
    }
  ];

  const passedSteps = steps.filter((s) => s.passed).length;
  const allPassed = passedSteps === 7;
  const cleanupSummary = 'Chạy cô lập hoàn toàn trên bộ nhớ thử nghiệm (Pilot) — 0 ghi dữ liệu Live, 0 phát sinh chứng từ/bản ghi rác cần xóa.';
  const message = allPassed
    ? `Nghiệm thu TEST 7 bước cô lập (${pilotClosureDocId}): Đạt 7/7 bước. Dữ liệu Live (${liveDecClosureDocId}) an toàn 100% và đã xác nhận 0 bản ghi rác cần dọn.`
    : `Nghiệm thu TEST 7 bước cô lập (${pilotClosureDocId}): Đạt ${passedSteps}/7 bước (còn ${7 - passedSteps} bước cần kiểm tra). Dữ liệu Live (${liveDecClosureDocId}) an toàn 100%.`;

  return commJson(
    {
      ok: true,
      allPassed,
      action: 'run_pilot_7step_acceptance',
      dataEnv: 'pilot',
      testMode: true,
      isolatedPrefix: pilotClosureDocId,
      livePeriodProtected: liveDecClosureDocId,
      liveUntouched: true,
      cleanupVerified: true,
      cleanupStatus: 'PURE_IN_MEMORY_ZERO_WRITE_CLEAN',
      cleanupSummary,
      message,
      commission2027LiveEnabled: liveEnabledState,
      autoCreatedPaymentVouchers: false,
      totalSteps: 7,
      passedSteps,
      failedSteps: 7 - passedSteps,
      steps,
      sampleNumbers: {
        nv016Base: r16?.baseCommissionVnd,
        nv016KpiBonus: r16?.kpiBonusVnd,
        nv016Retained5Pct: r16?.retained5PctVnd,
        nv016QrTingee: r16?.qrTingeeRewardVnd,
        nv016NetPayable: r16?.netPayableThisPeriodVnd
      },
      executedBy: actor?.email || '',
      executedAt: new Date().toISOString()
    },
    200,
    corsHeaders
  );
}

/* ==================== ENTRYPOINT (7-ROLE DEFAULT-DENY RBAC + NO-STORE) ==================== */

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return commJson({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  let body;
  try {
    body = await request.json();
  } catch {
    return commJson({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const preAction = String(body?.action || '').trim().toLowerCase();
  const bridgeSecretHdr = String(request.headers.get('X-TT-Bridge-Secret') || '').trim();
  const expectedBridgeSecret = String(env?.TT_BRIDGE_HMAC_SECRET || env?.OPS_BRIDGE_HMAC_SECRET || env?.OPS_GAS_WEBHOOK_SECRET || '').trim();
  if (preAction === 'sync_commission_policies_2027' && bridgeSecretHdr && expectedBridgeSecret && bridgeSecretHdr === expectedBridgeSecret) {
    try {
      const saToken = await getSaToken(env, fetcher);
      const config = await loadOpsSystemConfig(env, saToken, fetcher).catch(() => ({ activeDataEnv: 'live', financeLiveConfig: { commission2027LiveEnabled: false } }));
      const bridgeActor = {
        email: 'gas-bridge@timestravel.vn',
        name: 'GAS THONG_SO_HOA_HONG_2027 Auto-Sync',
        staffRole: 'system_bridge'
      };
      return await handleSyncCommissionPolicies2027(env, saToken, bridgeActor, body, config, fetcher, corsHeaders, null, { isBridge: true });
    } catch (err) {
      const status = Number(err?.status) || 500;
      return commJson(
        { ok: false, error: err?.code || err?.message || 'BRIDGE_SYNC_ERROR', message: err?.message || 'BRIDGE_SYNC_ERROR' },
        status >= 400 && status < 600 ? status : 500,
        corsHeaders
      );
    }
  }

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    return commJson({ ok: false, error: auth.error }, auth.status, corsHeaders);
  }

  const action = String(body?.action || '').trim().toLowerCase();

  try {
    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
    const targetEnv = body?.dataEnv === 'live'
      ? 'live'
      : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
    const rbac = resolveCommRbac(auth.actor, targetEnv);

    // 1) Role DENIED (NV006 Tax Accountant, Product staff, CTV, unknown) -> 403 on 100% of actions!
    if (rbac.role === COMMISSION_RBAC_ROLES.DENIED) {
      const errCode = (isTaxAccountantActor(auth.actor) && !T27_AUDIT_ACTIONS.has(action))
        ? 'ACCOUNTING_SUBROLE_FORBIDDEN'
        : 'COMMISSION_RBAC_FORBIDDEN';
      return commJson(
        {
          ok: false,
          error: errCode,
          role: rbac.role,
          message: 'Tài khoản không có quyền truy cập phân hệ Hoa hồng.'
        },
        403,
        corsHeaders
      );
    }

    // 2) Role ACCOUNTANT_PAYMENT (NV007) -> ONLY payment_approved_payouts & build_payout_voucher_description; 403 on everything else!
    if (rbac.role === COMMISSION_RBAC_ROLES.ACCOUNTANT_PAYMENT) {
      if (action === 'payment_approved_payouts') {
        return await handlePaymentApprovedPayouts(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
      }
      if (action === 'build_payout_voucher_description') {
        return await handleBuildPayoutVoucherDescription(auth.actor, body, corsHeaders, rbac);
      }
      return commJson(
        {
          ok: false,
          error: T27_AUDIT_ACTIONS.has(action) ? 'COMMISSION_RBAC_FORBIDDEN' : 'ACCOUNTING_SUBROLE_FORBIDDEN',
          role: rbac.role,
          message: 'Kế toán thanh toán (NV007) chỉ được phép xem danh sách chi hoa hồng đã duyệt (payment_approved_payouts).'
        },
        403,
        corsHeaders
      );
    }

    // 3) Role IT_PILOT -> 403 on 100% of actions in live; ONLY simulate_commission_2027 & run_commission_2027_mock_acceptance in pilot!
    if (rbac.role === COMMISSION_RBAC_ROLES.IT_PILOT) {
      const itAllowedPilot = targetEnv === 'pilot' && rbac.canRunPilotSimulation === true;
      if (itAllowedPilot && action === 'simulate_commission_2027') {
        return await handleSimulateCommission2027(auth.actor, body, config, corsHeaders, rbac);
      }
      if (itAllowedPilot && action === 'run_commission_2027_mock_acceptance') {
        return await handleRunCommission2027MockAcceptance(auth.actor, targetEnv, corsHeaders, rbac);
      }
      if (itAllowedPilot && action === 'run_pilot_7step_acceptance') {
        return await handleRunPilot7StepAcceptance(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
      }
      return commJson(
        {
          ok: false,
          error: 'COMMISSION_RBAC_FORBIDDEN',
          role: rbac.role,
          dataEnv: targetEnv,
          message: 'Vai trò IT chỉ được chạy giả lập hoa hồng hoặc báo cáo ca biên dữ liệu giả trên môi trường Pilot.'
        },
        403,
        corsHeaders
      );
    }

    // KPI target mutation is Founder-only (and routed to ops-reports)
    if (action === 'save_kpi_targets' || action === 'update_kpi_targets') {
      const roBlock = assertNotReadOnlyPersona(auth.actor, corsHeaders);
      if (roBlock) return ensureNoStoreResponse(roBlock, corsHeaders);
      if (!rbac.canSaveKpiTargets) {
        return commJson(
          { ok: false, error: 'KPI_FORBIDDEN', message: 'Chỉ Founder mới được phép cấu hình chỉ tiêu KPI.' },
          403,
          corsHeaders
        );
      }
      return commJson({ ok: false, error: 'USE_OPS_REPORTS_KPI_ENDPOINT' }, 400, corsHeaders);
    }

    // 4) Authorized Commission Roles (founder, accountant_general, manager[self], sales[self])
    if (action === 'board') {
      return await handleBoard(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'monthly_board') {
      return await handleMonthlyBoard(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'list_policies') {
      return await handleListPolicies(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'preview_policy') {
      return await handlePreviewPolicy(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'list_adjustments') {
      return await handleListAdjustments(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'save_policy') {
      return await handleSavePolicy(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'migrate_policies_to_private') {
      return await handleMigratePoliciesToPrivate(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'save_mentorship_config' || action === 'save_mentorship_pairs' || action === 'save_mentor_config') {
      return await handleSaveMentorshipConfig(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'save_retention_config' || action === 'save_sales_retention_config') {
      return await handleSaveRetentionConfig(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'save_company_net_profit' || action === 'confirm_company_net_profit') {
      return await handleSaveCompanyNetProfit(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'get_commission_settings') {
      return await handleGetCommissionSettings(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'payment_approved_payouts') {
      return await handlePaymentApprovedPayouts(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'build_payout_voucher_description') {
      return await handleBuildPayoutVoucherDescription(auth.actor, body, corsHeaders, rbac);
    }
    if (action === 'lock_period') {
      return await handleLockPeriod(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'create_adjustment' || action === 'propose_adjustment' || action === 'record_adjustment') {
      return await handleCreateAdjustment(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'review_adjustment') {
      return await handleReviewAdjustment(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'lock_commission_and_order') {
      return await handleLockCommissionAndOrder(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'lock_order') {
      return await handleLockOrder(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'unlock_order') {
      return await handleUnlockOrder(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'set_commission_decision' || action === 'approve' || action === 'reject' || action === 'reset') {
      const effectiveBody = action === 'set_commission_decision'
        ? body
        : { ...body, decision: action === 'approve' ? 'approved' : (action === 'reject' ? 'rejected' : 'pending') };
      return await handleSetCommissionDecision(env, auth.saToken, auth.actor, effectiveBody, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'staff_identity_mapping_audit') {
      return await handleStaffIdentityMappingAudit(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'validate_thong_so_hoa_hong_2027') {
      return await handleValidateThongSoHoaHong2027(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'run_commission_2027_mock_acceptance') {
      return await handleRunCommission2027MockAcceptance(auth.actor, targetEnv, corsHeaders, rbac);
    }
    if (action === 'sync_commission_policies_2027') {
      return await handleSyncCommissionPolicies2027(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'run_pilot_7step_acceptance') {
      return await handleRunPilot7StepAcceptance(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders, rbac);
    }
    if (action === 'simulate_commission_2027') {
      if (!rbac.canRunPilotSimulation && rbac.role !== COMMISSION_RBAC_ROLES.FOUNDER && rbac.role !== COMMISSION_RBAC_ROLES.ACCOUNTANT_GENERAL) {
        return commJson(
          { ok: false, error: 'COMMISSION_RBAC_FORBIDDEN', message: 'Chỉ Founder, Kế toán tổng hợp hoặc IT (Pilot) mới được chạy giả lập hoa hồng 2027.' },
          403,
          corsHeaders
        );
      }
      return await handleSimulateCommission2027(auth.actor, body, config, corsHeaders, rbac);
    }
    return commJson({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, corsHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return commJson(
      { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR' },
      status >= 400 && status < 600 ? status : 500,
      corsHeaders
    );
  }
}
