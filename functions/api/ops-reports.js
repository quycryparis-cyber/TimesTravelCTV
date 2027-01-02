/**
 * Times Travel CTV v6.8.5 — Finance BI Dashboard, Mẫu 6 Reports, Hotel Room-Nights, RBAC Excel Export & Monthly My Orders Dual-Driver Export (functions/api/ops-reports.js)
 * Guards:
 *   - resolveOpsActor + loadOpsSystemConfig
 *   - Recursive FORBIDDEN_PRICE_SHEET_ID rejection (403) on every input field & Drive target
 *   - Strict RBAC scope clamping (Sales own, Manager branch, Accountant/SuperAdmin company)
 *   - Zero financial / actualPaid column leak for Sales (!canActorSeeActualPaid)
 *   - Distributed 45s Lease Lock (409 EXPORT_IN_PROGRESS) + Search-Before-Create + 100% manual note preservation
 * Actions:
 *   - finance_dashboard: Mẫu 6 Tháng/Quý/Năm, confirmedCashFlow vs businessPnl, CQ exclusion, carryForwardAdjustments
 *   - hotel_room_nights: Room-nights strictly split by actual stayed calendar month (YYYY-MM)
 *   - excel_export_data: RBAC-scoped sheets + permissions + sanitizeExcelCellValue on all string cells
 *   - workspace_dashboard: 4-mockup Sales (zero-peer-leak) & Manager/Admin/Accountant dashboard
 *   - list_kpi_targets / save_kpi_targets: Monthly KPI targets by staffId (NVxxx)
 *   - export_my_orders_monthly: Full-month GMT+7 orders (xlsx_data + Dual-Driver gsheet / pilot_sheet_mirror)
 */
import {
  FORBIDDEN_PRICE_SHEET_ID,
  isForbiddenTargetSheetId,
  isAllowedOrigin,
  jsonResponse,
  sha256HexEdge,
  getCachedGoogleSaAccessToken
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_CONSTANTS,
  OPS_ITEM_STATUSES,
  CEO_STAFF_ID,
  CEO_EMAIL,
  OPS_CANONICAL_BRANCH_CODES,
  OPS_BRANCH_LABELS,
  OPS_FUND_ACCOUNT_GROUPS,
  OPS_SUPPLIER_FUND_OFFSET_GROUP,
  ORDER_PRICING_STATUSES,
  normalizeFundAccountGroup,
  cleanOpsDocId,
  decodeOrderIndexEntry,
  formatCanonicalBranchCode,
  formatBranchDisplayLabel,
  hasValidSellPrice,
  computeOrderPricingStatus,
  getVnDateParts,
  sanitizeOpsText,
  isOrderExcludedFromReporting,
  isRecordTestData,
  computeOrderNetAndProfit,
  computeActiveOrderMetricsForReporting,
  DASHBOARD_SMART_ROLES,
  DASHBOARD_MULTI_PERIOD_DEFAULTS,
  resolveSmartDashboardRole,
  formatKpiStatusLabel,
  RECONCILE_SPECIAL_SCENARIOS,
  classifyReconcileSpecialScenario,
  COMMIT_POOL_CONTRIBUTION_MODES,
  COMMIT_POOL_SHEET_PLAN_B,
  SUPPLIER_FUND_RECORD_KINDS,
  computeCommitPoolCashflowImpact,
  SALES_EXPORT_14_COLUMNS,
  SALES_EXPORT_FORBIDDEN_COLUMNS,
  formatSupplierCodesDisplay,
  canActorSaveKpiTargets
} from '../_lib/opsSchema.js';
import { SALES_POINTS_RULES } from '../_lib/loyaltyCore.js';
import {
  isOrderHasCodeUnreturned,
  assertAccountingSubroleAllowed,
  canManageTestDataFlagActor
} from '../_lib/opsPolicyGuards.js';
import {
  resolveOpsActor,
  isPilotPersonaReadOnly,
  assertNotReadOnlyPersona,
  loadOpsSystemConfig,
  fsDocName,
  fsGetDoc,
  fsBatchGetDocs,
  fsPatchDoc,
  fsRunQuery,
  listCollectionBounded as listCollectionBoundedFs,
  runFirestoreTransaction,
  appendOpsAuditInTx,
  canActorSeeActualPaid,
  canActorViewOrder,
  canActorViewScopedRecord,
  resolveScopedRecordBranchCode,
  stripActualPaidForActor,
  getGoogleSheetsDriveSaToken,
  acquireOpsLeaseLockInTx,
  FORBIDDEN_TEMPLATE_SHEET_IDS,
  ALWAYS_FORBIDDEN_SHEET_IDS,
  RECONCILE_2027_BRIDGE_SHEET_ID,
  assertNotForbiddenTemplateSheet,
  resolveSalesExportRootFolderId
} from '../_lib/opsFirestore.js';
import {
  ACCOUNTING_SUBROLES,
  resolveAccountingSubrole,
  COMMISSION_RBAC_ROLES,
  resolveCommissionRbacRole,
  VOUCHER_TYPES,
  EXTENDED_VOUCHER_TYPES,
  VOUCHER_SCOPES,
  OPEX_GROUPS,
  OPEX_GROUP_LABELS,
  ACCOUNTING_IMPACTS,
  UNRESOLVED_LOYALTY_STATES,
  RECONCILE_2027_V23_1_MAPPING,
  DIRECTOR_DEBT_DEFAULT_PARTIES,
  OPENING_BALANCE_STATUSES,
  RESERVE_FUND_CODES_5,
  REPORT_2027_7GROUPS_5COLS_SPEC,
  BUSINESS_CATEGORIES,
  OFFICE_INCOME_CATEGORIES_4,
  isOfficeIncomeCategory,
  isSupplierFundTopupOrAdvanceVoucher,
  REPORT_UNIT_COLUMNS,
  LAN_ANH_SUMMARY_REPORT_7GROUPS,
  normalizeVoucherType,
  normalizeReconcile2027Category,
  computeDirectorDebtBalance,
  computeReserveFundSummary,
  sanitizeExcelCellValue,
  computeThreeFinancialMetrics,
  computeCommissionForOrder,
  aggregateHotelRoomNightsByMonth,
  resolveDashboardPeriodsVn,
  computePeriodDelta,
  buildMonthlyExportFileNames,
  extractOrderCodeFromCodeCell,
  buildMonthlyMyOrdersExportSpec,
  normalizeKpiTargetRow,
  mergeKpiRowsPreservingValid,
  isVerifiedCashVoucher,
  classifyCodPriorityBucketVn,
  FUND_ACCOUNT_GROUP_FILTER_VALUES,
  normalizeFundAccountGroupFilter,
  resolveStatementTxDateIso,
  isVerifiedBankCashVoucher,
  isPartialPaidPaymentVoucher,
  getVerifiedVoucherCashAmountVnd,
  getUnpaidPaymentAmountVnd,
  resolveVerifiedPaymentOutflowEvents,
  deepStripRestrictedFieldsForTaxAccountant,
  normalizeReserveFundCode,
  generateReserveFundCodeFromName,
  isValidDynamicReserveFundCode,
  isInvalidPlaceholderDate,
  extractOrderFourDateAxes,
  computeReserveFund3LayerAccounting,
  reconcileReportV5OrderCounters
} from '../_lib/opsFinanceSchema.js';
import { buildTaxDashboardOverview } from '../_lib/opsTaxReportCore.js';
import {
  buildPayrollAccrualForReportPeriod,
  normalizePayrollCostUnitKeyAscii
} from '../_lib/opsPayrollCore.js';
import {
  CASHFLOW_2026_2027_SHEET_ID,
  CASHFLOW_KPI_TAB_GID,
  CASHFLOW_KPI_TAB_NAME,
  CASHFLOW_KPI_ROW68_HEADER_ROW,
  CASHFLOW_KPI_ROW68_FIRST_DATA_ROW,
  CASHFLOW_KPI_ROW68_READ_RANGE,
  CASHFLOW_KPI_ROW68_CANONICAL_AY_RANGE,
  CASHFLOW_KPI_CACHE_VERSION,
  FORBIDDEN_CASHFLOW_MUTATION_COLS,
  WEB_KPI_SYNC_TAB_NAME,
  buildKpiCompositeKey,
  shouldUseCashflowKpiSource,
  shouldUseCashflowKpiReadSource,
  isLegacyKpiOverwriteBlocked,
  parseCashflowKpiSheetRows,
  mergeKpiTargetsPreservingFounderEdits,
  buildIdempotentWebKpiSyncPayload,
  resolveEligibleKpiStaffForPeriod,
  reconcileCashflowRow68TwoWay,
  buildCashflowRow68WritebackPayloads
} from '../_lib/kpiSheetSync.js';
import { normalizeCanonicalStaffId } from '../_lib/staffIdentityMapping.js';
import {
  RESERVE_FUND_2027_COLLECTION,
  RESERVE_FUND_2027_SHEET_SCOPE,
  RESERVE_FUND_2027_SHEET_WRITE_SCOPE,
  clearReserveFund2027CacheForTest,
  computeReserveFund2027Report,
  computeReserveFundAccrualForPeriod,
  computeReserveFundMonthlySchedule,
  isDefaultReserveFundCode,
  loadReserveFund2027BudgetsReadThrough,
  resolveReserveFundSheetDrift,
  syncReserveFund2027ToGoogleSheet
} from '../_lib/reserveFund2027Engine.js';

const KPI_NO_STORE_HEADERS = Object.freeze({
  'Cache-Control': 'no-store, private, max-age=0'
});

const KPI_ACTIONS = new Set([
  'list_kpi_targets',
  'kpi',
  'save_kpi_targets',
  'dry_run_kpi_sheet_sync'
]);

function withKpiNoStoreHeaders(corsHeaders = {}) {
  return {
    ...(corsHeaders && typeof corsHeaders === 'object' ? corsHeaders : {}),
    ...KPI_NO_STORE_HEADERS
  };
}

function kpiJson(payload, status = 200, corsHeaders = {}) {
  return jsonResponse(payload, status, withKpiNoStoreHeaders(corsHeaders));
}

export function resolveKpiRbacForActor(actor, dataEnv = 'pilot') {
  if (!actor || typeof actor !== 'object') {
    return resolveCommissionRbacRole(null, { dataEnv });
  }
  const staffRole = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const isFounderOrSuperAdmin = Boolean(
    actor.isSuperAdmin === true
    || actor.isFounder === true
    || actor.isFounderViewer === true
    || staffRole === 'super_admin'
    || staffRole === 'founder'
  );
  const isExplicitManagerRole = ['manager', 'ops_manager', 'branch_manager', 'team_lead'].includes(staffRole);
  const isProductRole = !isFounderOrSuperAdmin && (
    actor.isProduct === true
    || staffRole === 'product'
    || staffRole === 'ops_product'
    || staffRole === 'product_staff'
    || staffRole === 'san_pham'
  );
  const normalizedActor = {
    ...actor,
    // Guard against opsFirestore.js setting isProduct=true on SuperAdmin
    isProduct: isProductRole,
    // Strictly neutralize canViewAllBranches so Manager/Product/IT/Sales can NEVER escalate to company
    canViewAllBranches: false,
    // Mirror opsFirestore.js: explicit manager role without accountant flags is NEVER NV005 General Accountant
    staffId: (
      isExplicitManagerRole
      && !actor.isAccountant
      && !actor.isGeneralAccountant
      && !actor.isStrictAccountant
      && String(actor.staffId || '').trim().toUpperCase() === 'NV005'
    )
      ? ''
      : actor.staffId
  };
  const baseRbac = resolveCommissionRbacRole(normalizedActor, { dataEnv });
  // M10 (Chốt A): Open monthly KPI target edit/copy/save for BOTH Founder AND NV005 Lan Anh (KTTH),
  // while keeping commission policy configuration strictly Founder-only (`canEditPolicies` untouched).
  const canSaveKpi = Boolean(baseRbac.canSaveKpiTargets || canActorSaveKpiTargets(normalizedActor, { dataEnv }));
  return {
    ...baseRbac,
    canSaveKpiTargets: canSaveKpi
  };
}

function parseServerPageSize(rawPageSize) {
  if (rawPageSize === undefined || rawPageSize === null || rawPageSize === '') {
    return 'all';
  }
  const str = String(rawPageSize).trim().toLowerCase();
  if (str === 'all' || str === 'tat_ca' || str === 'tất cả' || str === '0') {
    return 'all';
  }
  const num = Number(str);
  if (num === 10 || num === 50) return num;
  if (Number.isFinite(num) && num <= 0) return 'all';
  if (Number.isFinite(num) && num > 0) {
    return num <= 10 ? 10 : (num <= 50 ? 50 : Math.min(500, Math.floor(num)));
  }
  return 10;
}

function paginateServerList(allItems = [], body = {}) {
  const list = Array.isArray(allItems) ? allItems : [];
  const totalItems = list.length;
  const requestedPageSize = parseServerPageSize(body?.pageSize ?? body?.limit);
  const rawPage = Math.floor(Number(body?.page) || 1);

  if (requestedPageSize === 'all') {
    return {
      items: list,
      pagination: {
        page: 1,
        pageSize: 'all',
        totalItems,
        totalPages: 1
      }
    };
  }

  const pageSize = requestedPageSize;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const page = Math.max(1, Math.min(totalPages, rawPage));
  const start = (page - 1) * pageSize;
  return {
    items: list.slice(start, start + pageSize),
    pagination: {
      page,
      pageSize,
      totalItems,
      totalPages
    }
  };
}

const CANONICAL_BRANCH_META = Object.freeze([
  { code: 'HQ', label: 'Trụ sở (HQ)' },
  { code: 'VPHN', label: 'VP Hà Nội (VPHN)' },
  { code: 'VPĐN', label: 'VP Đà Nẵng (VPĐN)' },
  { code: 'VPPT', label: 'VP Phú Thọ (VPPT)' },
  { code: 'ONLINE', label: 'Online (ONLINE)' }
]);

const OPEX_GROUP_ORDER = Object.freeze([
  OPEX_GROUPS.SALARY,
  OPEX_GROUPS.OFFICE,
  OPEX_GROUPS.MARKETING,
  OPEX_GROUPS.OTHER
]);

function buildCorsHeaders(origin) {
  if (!origin) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-TT-Pilot-Persona, X-TT-Pilot-Test-Mode',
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

function foldVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function isPureBooking2026Record(r) {
  if (!r || typeof r !== 'object') return false;
  if (r.booking2026Classification === 'PURE_2026') return true;
  if (r.isPureBooking2026 === true) return true;
  if (Number(r.bookingYear) === 2026) return true;
  return r.isBooking2026 === true
    && r.isMixedBooking2026 !== true
    && r.booking2026Classification !== 'MIXED_2026_2027';
}

function getBooking2026SliceVnd(r, totalAmt = 0) {
  const total = Math.max(0, Math.round(Number(totalAmt) || 0));
  if (!r || typeof r !== 'object') return 0;
  if (isPureBooking2026Record(r)) return total;
  const rawSlice = Math.max(0, Math.round(Number(r.booking2026AmountVnd ?? r.booking2026Amount ?? 0) || 0));
  return total > 0 ? Math.min(total, rawSlice) : rawSlice;
}

/**
 * v6.11.65 (Item #10b): Authoritative staff display name picker.
 * Always prioritizes hydrated STAFF_PROFILES / portal_admins staffName over order index salesName
 * (which historically truncated 14-char Vietnamese names like "Nguyễn Thị Ngọc" -> "Nguyễn Thị Ngọ").
 * When falling back to order.salesName, upgrades to any longer salesName seen on subsequent orders
 * for the same staff key so a short/truncated name is never pinned permanently.
 */
export function pickBestStaffDisplayName({
  profile = null,
  orderSalesName = '',
  email = '',
  staffId = '',
  prevName = '',
  fallback = 'Nhân viên'
} = {}) {
  const profileName = sanitizeOpsText(
    profile?.staffName || profile?.fullName || profile?.name || '',
    80
  );
  if (profileName) return profileName;
  const ordName = sanitizeOpsText(orderSalesName || '', 80);
  const existing = sanitizeOpsText(prevName || '', 80);
  if (ordName && existing) {
    return ordName.length > existing.length ? ordName : existing;
  }
  if (ordName) return ordName;
  if (existing) return existing;
  const emailPart = String(email || '').trim().split('@')[0] || '';
  return sanitizeOpsText(emailPart || staffId || fallback, 80);
}

function normalizeIsoDate(raw) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw || '').trim());
  return m ? m[1] : '';
}

async function containsForbiddenPriceSheet(value, depth = 0) {
  if (value === null || value === undefined || depth > 6) return false;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return false;
    if (trimmed.includes(FORBIDDEN_PRICE_SHEET_ID)) return true;
    if (await isForbiddenTargetSheetId(trimmed)) return true;
    return false;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (await containsForbiddenPriceSheet(item, depth + 1)) return true;
    }
    return false;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (await containsForbiddenPriceSheet(k, depth + 1)) return true;
      if (await containsForbiddenPriceSheet(v, depth + 1)) return true;
    }
  }
  return false;
}

function containsForbiddenTemplateSheet(value, depth = 0, env = null, allowBridgeSheet = false) {
  if (value === null || value === undefined || depth > 6) return false;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return false;
    if (ALWAYS_FORBIDDEN_SHEET_IDS.some((id) => trimmed.includes(id))) return true;
    const bridgeAllowed = allowBridgeSheet === true
      && String(env?.RECONCILE_2027_SHEET_ID || '').trim() === RECONCILE_2027_BRIDGE_SHEET_ID;
    return FORBIDDEN_TEMPLATE_SHEET_IDS.some((id) => {
      if (bridgeAllowed && id === RECONCILE_2027_BRIDGE_SHEET_ID) return false;
      return trimmed.includes(id);
    });
  }
  if (Array.isArray(value)) {
    return value.some((item) => containsForbiddenTemplateSheet(item, depth + 1, env, allowBridgeSheet));
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (containsForbiddenTemplateSheet(k, depth + 1, env, allowBridgeSheet)) return true;
      if (containsForbiddenTemplateSheet(v, depth + 1, env, allowBridgeSheet)) return true;
    }
  }
  return false;
}

export function resolveActorScope(actor) {
  if (!actor || typeof actor !== 'object') return 'self';
  const staffRole = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const isFounderOrSa = Boolean(
    actor.isSuperAdmin === true
    || actor.isFounder === true
    || actor.isFounderViewer === true
    || staffRole === 'super_admin'
    || staffRole === 'founder'
  );
  if (isFounderOrSa) return 'company';
  const subrole = resolveAccountingSubrole(actor);
  const isTaxOrPay = subrole === ACCOUNTING_SUBROLES.TAX || subrole === ACCOUNTING_SUBROLES.PAYMENT;
  if (actor.isAccountant === true && !isTaxOrPay) return 'company';
  if (actor.isManager === true || ['manager', 'ops_manager', 'branch_manager', 'team_lead'].includes(staffRole)) {
    return 'branch';
  }
  return 'self';
}

function resolveFinancialPermissions(actor) {
  const canViewFinancialColumns = Boolean(
    actor?.isSuperAdmin
    || actor?.isAccountant
    || actor?.isManager
    || actor?.canViewFinancialColumns === true
  );
  const canSeeActualPaid = canActorSeeActualPaid(actor);
  return {
    canViewFinancialColumns,
    canViewNet: canViewFinancialColumns,
    canViewCommission: canViewFinancialColumns,
    canSeeActualPaid
  };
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

function resolveClampedFilters(actor, body) {
  const scope = resolveActorScope(actor);
  if (scope === 'self') {
    return {
      scope,
      branchFilter: '',
      branchCode: '',
      branchFold: '',
      salesEmailFilter: String(actor?.email || '').trim().toLowerCase()
    };
  }
  if (scope === 'branch') {
    const forcedBranch = sanitizeOpsText(actor?.branchCode || actor?.branch || '', 40);
    const forcedCode = formatCanonicalBranchCode(forcedBranch);
    return {
      scope,
      branchFilter: forcedCode || forcedBranch,
      branchCode: forcedCode,
      branchFold: foldVi(forcedBranch),
      salesEmailFilter: String(body?.salesEmail || '').trim().toLowerCase()
    };
  }
  const reqBranch = sanitizeOpsText(body?.branchCode || body?.branch || '', 40);
  const reqCode = formatCanonicalBranchCode(reqBranch);
  return {
    scope,
    branchFilter: reqCode || reqBranch,
    branchCode: reqCode,
    branchFold: foldVi(reqBranch),
    salesEmailFilter: String(body?.salesEmail || '').trim().toLowerCase()
  };
}

function matchesActorAndFilters(actor, rec, clamped, opts = {}) {
  if (!actor || !rec) return false;
  const normalizedRec = { ...rec, createdByEmail: rec.createdByEmail || rec.createdBy || '' };
  const recSales = String(normalizedRec.salesEmail || normalizedRec.createdByEmail || '').trim().toLowerCase();

  if (!canActorViewScopedRecord(actor, normalizedRec, opts)) {
    return false;
  }
  if (clamped.scope === 'self') {
    return Boolean(recSales && recSales === String(actor.email || '').trim().toLowerCase());
  }
  const recBranchCode = resolveScopedRecordBranchCode(normalizedRec, opts);
  if (clamped.scope === 'branch') {
    if (!clamped.branchCode || !recBranchCode || recBranchCode !== clamped.branchCode) return false;
    if (clamped.salesEmailFilter && recSales !== clamped.salesEmailFilter) return false;
    return true;
  }
  // company scope with explicit branch filter (Fail-Closed when branch is requested)
  if (clamped.branchCode && recBranchCode !== clamped.branchCode) return false;
  if (clamped.salesEmailFilter && recSales !== clamped.salesEmailFilter) return false;
  return true;
}

function parsePeriodFilter(body = {}) {
  const rawType = String(body?.periodMode || body?.periodType || '').trim().toLowerCase();
  const rawYear = String(body?.year ?? '').trim();
  const rawMonth = String(body?.month ?? body?.ym ?? '').trim();
  const rawQuarter = String(body?.quarter ?? '').trim().toUpperCase().replace(/^Q/, '');

  const hasExplicitPeriod = Boolean(rawType || rawYear || rawMonth || rawQuarter);
  if (!hasExplicitPeriod || rawType === 'all') {
    return { periodType: 'all', periodMode: 'all', year: null, month: null, quarter: null, label: 'all' };
  }

  let periodType = rawType;
  if (!['month', 'quarter', 'year'].includes(periodType)) {
    if (rawMonth) periodType = 'month';
    else if (rawQuarter) periodType = 'quarter';
    else periodType = 'year';
  }

  const vnNow = getVnDateParts();
  let year = /^\d{4}$/.test(rawYear) ? Number(rawYear) : null;
  let month = null;
  let quarter = null;

  if (/^(\d{4})-(\d{2})$/.test(rawMonth)) {
    const m = /^(\d{4})-(\d{2})$/.exec(rawMonth);
    year = year || Number(m[1]);
    month = Number(m[2]);
  } else if (/^\d{1,2}$/.test(rawMonth)) {
    const num = Number(rawMonth);
    if (num >= 1 && num <= 12) month = num;
  }

  if (/^[1-4]$/.test(rawQuarter)) {
    quarter = Number(rawQuarter);
  }

  if (!year) year = vnNow.yyyy;
  if (periodType === 'month' && !month) month = Number(vnNow.mm);
  if (periodType === 'quarter' && !quarter) quarter = Math.floor((Number(vnNow.mm) - 1) / 3) + 1;

  let label = String(year);
  if (periodType === 'month') label = `${year}-${String(month).padStart(2, '0')}`;
  else if (periodType === 'quarter') label = `${year}-Q${quarter}`;

  return { periodType, periodMode: periodType, year, month, quarter, label };
}

function matchesPeriod(isoDate, period) {
  if (!period || period.periodType === 'all') return true;
  const clean = normalizeIsoDate(isoDate);
  if (!clean) return false;
  const y = Number(clean.slice(0, 4));
  const m = Number(clean.slice(5, 7));
  if (y !== period.year) return false;
  if (period.periodType === 'year') return true;
  if (period.periodType === 'month') return m === period.month;
  if (period.periodType === 'quarter') {
    const q = Math.floor((m - 1) / 3) + 1;
    return q === period.quarter;
  }
  return true;
}

async function listCollectionBounded(env, saToken, collection, fetcher, maxPages = 3, pageSize = 300) {
  return listCollectionBoundedFs(
    env,
    saToken,
    collection,
    { maxPages, pageSize, maxDocs: maxPages * pageSize },
    fetcher
  );
}

function toVnIsoDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (s.includes('T')) {
    const ms = Date.parse(s);
    if (Number.isFinite(ms)) return getVnDateParts(ms).isoDate;
  }
  return normalizeIsoDate(s);
}

function addDaysIso(isoDate, deltaDays) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (!m) return '';
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + deltaDays * 86400000;
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function isOrderInactive(order) {
  return isOrderExcludedFromReporting(order);
}

/**
 * Shared canonical missing-NET predicate (T21-M14/M18A parity between ops-reports.js & ops-orders.js).
 * Excludes cancelled/deleted orders; checks active items when provided.
 */
export function isOrderMissingNetForParity(order = {}, rawItems = null) {
  if (!order || typeof order !== 'object') return false;
  if (isOrderExcludedFromReporting(order)) return false;
  if (Number(order.netMissingCount || 0) > 0) return true;
  if (String(order.netStatus || '').trim().toLowerCase() === 'missing') return true;
  const items = Array.isArray(rawItems) ? rawItems : (Array.isArray(order.items) ? order.items : []);
  if (items.length > 0) {
    const activeItems = items.filter((it) => {
      if (!it || typeof it !== 'object') return false;
      if (it.isCancelled === true || it.isDeleted === true) return false;
      const itSt = String(it.itemStatus || it.status || '').trim().toLowerCase();
      return itSt !== 'cancelled' && itSt !== 'deleted';
    });
    if (activeItems.length > 0) {
      const anyItemMissing = activeItems.some((it) => {
        if (Number(it.netMissingCount || 0) > 0) return true;
        if (String(it.netStatus || '').trim().toLowerCase() === 'missing') return true;
        if (it.unitNet === null) return true;
        return false;
      });
      if (anyItemMissing) return true;
    }
  }
  if (order.orderProfit === null) return true;
  const rawNet = order.totalNet ?? order.totalPayable;
  if (rawNet === null || rawNet === undefined || String(rawNet).trim() === '') return true;
  return false;
}

function normalizeItemsForReporting(rawItems = []) {
  return (Array.isArray(rawItems) ? rawItems : []).map((it) => {
    if (!it || typeof it !== 'object') return it;
    return {
      ...it,
      lineSellTotal: it.lineSellTotal ?? it.sellTotal ?? it.totalSell ?? it.sellingAmount ?? it.amount,
      rooms: it.rooms ?? it.qty ?? it.totalRooms ?? it.roomsCount ?? 1
    };
  });
}

function normalizeReportItemForNet(it) {
  if (!it || typeof it !== 'object') return it;
  const hasRoomLines = Array.isArray(it.roomLines) && it.roomLines.length > 0;
  const hasSurcharges = Array.isArray(it.surcharges) && it.surcharges.length > 0;
  if (!hasRoomLines && !hasSurcharges && it.netAmount === undefined && it.unitNet === undefined && it.netStatus !== 'missing') {
    const fallbackNet = it.itemNetTotal ?? it.lineNetTotal ?? it.totalNet ?? it.netTotal;
    if (fallbackNet !== undefined && fallbackNet !== null && String(fallbackNet).trim() !== '' && Number.isFinite(Number(fallbackNet))) {
      return { ...it, netAmount: Math.max(0, Math.round(Number(fallbackNet))) };
    }
  }
  return it;
}

function isOrderExplicitZeroNet(order) {
  if (!order || typeof order !== 'object') return false;
  if (order.explicitZeroNet === true || order.zeroNetConfirmed === true || order.isFreeService === true || order.isZeroNet === true) {
    return true;
  }
  const ns = String(order.netStatus || '').trim().toLowerCase();
  return ns === 'zero_confirmed' || ns === 'explicit_zero' || ns === 'free';
}

function isSuspectStaleZeroNetOrder(order) {
  if (!order || typeof order !== 'object') return false;
  if (isOrderExcludedFromReporting(order)) return false;
  if (order.isDeleted === true || order.isCancelled === true) return false;
  const st = String(order.status || '').trim().toLowerCase();
  if (st === 'cancelled' || st === 'canceled' || st === 'deleted') return false;
  if (isOrderExplicitZeroNet(order)) return false;
  const rawSale = order.totalReceivable ?? order.salePrice ?? order.totalPrice ?? order.revenueVnd;
  const sale = Number(rawSale);
  if (!Number.isFinite(sale) || sale <= 0) return false;
  const rawNet = order.totalNet ?? order.totalPayable ?? order.netPrice;
  const net = (rawNet === null || rawNet === undefined || String(rawNet).trim() === '') ? NaN : Number(rawNet);
  return !Number.isFinite(net) || net <= 0;
}

function hasExplicitNetFieldsOnItems(items = []) {
  if (!Array.isArray(items) || items.length === 0) return false;
  return items.some((it) => {
    if (!it || typeof it !== 'object') return false;
    if (it.isCancelled === true || it.isDeleted === true) return false;
    const itSt = String(it.itemStatus || it.status || '').trim().toLowerCase();
    if (itSt === OPS_ITEM_STATUSES.CANCELLED || itSt === 'deleted') return false;
    if (Array.isArray(it.roomLines) && it.roomLines.length > 0) return true;
    if (Array.isArray(it.surcharges) && it.surcharges.length > 0) return true;
    if (String(it.netStatus || '').trim().toLowerCase() === 'missing' || Number(it.netMissingCount || 0) > 0) return true;
    const netCandidates = [it.netAmount, it.unitNet, it.itemNetTotal, it.lineNetTotal, it.totalNet, it.netTotal];
    return netCandidates.some((v) => v !== undefined);
  });
}

export function reconcileReportOrderFromItems(order, rawItems = null) {
  if (!order || typeof order !== 'object') return order;
  const items = Array.isArray(rawItems) && rawItems.length > 0
    ? rawItems
    : (Array.isArray(order.items) && order.items.length > 0 ? order.items : []);
  if (items.length === 0) return order;
  const normItems = items.map(normalizeReportItemForNet);
  const fin = computeOrderNetAndProfit(order, normItems);
  const activeItems = fin.computedItems.filter((it) => it && it.itemStatus !== OPS_ITEM_STATUSES.CANCELLED);
  const codedItem = activeItems.find((it) => String(it.supplierCodeRef || '').trim());
  const reconciledCode = codedItem
    ? String(codedItem.supplierCodeRef || '').trim()
    : String(order.primarySupplierCodeRef || '').trim();
  const hasValidSale = hasValidSellPrice(order);
  const resolvedProfit = (!hasValidSale || !fin.hasCompleteNet) ? null : fin.orderProfit;
  const actualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0));
  const creditOffset = Math.max(0, Math.round(Number(order.creditOffsetVnd) || 0));
  const reconciledPayable = Math.max(0, Math.round(Number(fin.totalPayable ?? fin.totalNet) || 0));
  const resolvedRemainingPayable = fin.hasCompleteNet
    ? Math.max(0, reconciledPayable - actualPaid - creditOffset)
    : 0;
  const prevNetStatus = String(order.netStatus || '').trim().toLowerCase();
  const nextNetStatus = fin.hasCompleteNet
    ? (prevNetStatus === 'missing' ? '' : (order.netStatus || ''))
    : 'missing';
  return {
    ...order,
    items: normItems,
    totalNet: fin.totalNet,
    totalPayable: fin.totalPayable,
    remainingPayable: resolvedRemainingPayable,
    hasCompleteNet: fin.hasCompleteNet,
    netMissingCount: fin.netMissingCount,
    netStatus: nextNetStatus,
    orderProfit: resolvedProfit,
    ...(reconciledCode && !String(order.primarySupplierCodeRef || '').trim()
      ? { primarySupplierCodeRef: reconciledCode }
      : {})
  };
}

function reconcileOrderForExportOrReport(order, rawItems = null) {
  if (!order || typeof order !== 'object') return order;
  if (isOrderExcludedFromReporting(order)) return order;
  const items = Array.isArray(rawItems) && rawItems.length > 0
    ? rawItems
    : (Array.isArray(order.items) && order.items.length > 0 ? order.items : []);
  if (items.length > 0 && (isSuspectStaleZeroNetOrder(order) || hasExplicitNetFieldsOnItems(items))) {
    return reconcileReportOrderFromItems(order, items);
  }
  if (isSuspectStaleZeroNetOrder(order)) {
    return {
      ...order,
      hasCompleteNet: false,
      netMissingCount: Math.max(1, Number(order.netMissingCount) || 1),
      orderProfit: null
    };
  }
  return order;
}

async function batchLoadReportItemsForOrders(env, saToken, targetOrders = [], fetcher = fetch) {
  const itemsByOrder = new Map();
  if (!env || !saToken || !Array.isArray(targetOrders) || targetOrders.length === 0) {
    return itemsByOrder;
  }
  const seenOrders = new Set();
  const docIdsByOrder = new Map();
  const allDocNames = [];
  const seenDocNames = new Set();
  const fallbackQueryCodes = [];

  for (const o of targetOrders.slice(0, 300)) {
    const oc = cleanOpsDocId(o?.orderCode || '', 40).toUpperCase();
    if (!oc || seenOrders.has(oc)) continue;
    seenOrders.add(oc);
    const explicitIds = Array.isArray(o.itemIds) && o.itemIds.length > 0
      ? o.itemIds.map((id) => cleanOpsDocId(id, 96)).filter(Boolean)
      : [];
    const ids = explicitIds.length > 0
      ? explicitIds
      : (() => {
        const cnt = Math.min(30, Math.max(1, Number(o.itemCount) || 1));
        const arr = [];
        for (let i = 1; i <= cnt; i += 1) arr.push(`${oc}_i${i}`);
        return arr;
      })();
    docIdsByOrder.set(oc, ids);
    for (const id of ids) {
      const name = fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id);
      if (!seenDocNames.has(name)) {
        seenDocNames.add(name);
        allDocNames.push(name);
      }
    }
  }

  if (allDocNames.length > 0) {
    try {
      const itemMap = new Map();
      for (let i = 0; i < allDocNames.length; i += 200) {
        const chunkRes = await fsBatchGetDocs(env, saToken, allDocNames.slice(i, i + 200), null, fetcher);
        for (const [k, v] of chunkRes.entries()) itemMap.set(k, v);
      }
      for (const [oc, ids] of docIdsByOrder.entries()) {
        const found = [];
        for (const id of ids) {
          const snap = itemMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
          if (snap?.exists && snap.data) {
            found.push({ itemId: id, ...snap.data });
          }
        }
        if (found.length > 0) itemsByOrder.set(oc, found);
        else fallbackQueryCodes.push(oc);
      }
    } catch {
      // Non-fatal
    }
  }

  if (fallbackQueryCodes.length > 0 && fallbackQueryCodes.length <= 60) {
    try {
      const qRes = await fsRunQuery(
        env,
        saToken,
        OPS_COLLECTIONS.ORDER_ITEMS,
        { fieldPath: 'orderCode', op: 'IN', values: fallbackQueryCodes, limit: 400, fallbackToBounded: true, maxFallbackDocs: 400 },
        fetcher
      );
      const codeSet = new Set(fallbackQueryCodes);
      for (const row of (qRes?.docs || [])) {
        const d = row?.data || {};
        const oc = cleanOpsDocId(d.orderCode || '', 40).toUpperCase();
        if (!oc || !codeSet.has(oc)) continue;
        const arr = itemsByOrder.get(oc) || [];
        arr.push({ itemId: row.id || d.itemId || '', ...d });
        itemsByOrder.set(oc, arr);
      }
    } catch {
      // Non-fatal
    }
  }

  return itemsByOrder;
}

function buildReportingDataset(orders = [], itemsByOrder = null, canSeeActualPaid = false) {
  const activeReportingOrders = [];
  const summaryOrders = [];
  let cancelledCount = 0;
  let partiallyCancelledCount = 0;
  let totalActualReceived = 0;
  let totalActualPaid = 0;
  let totalCancelFeeSupplierVnd = 0;
  let totalCancelFeeCustomerVnd = 0;
  let totalCustomerRefundRequired = 0;

  for (const order of (Array.isArray(orders) ? orders : [])) {
    if (!order || typeof order !== 'object') continue;
    if (order.isDeleted === true || String(order.status || '').trim().toLowerCase() === 'deleted') {
      continue;
    }

    if (isOrderExcludedFromReporting(order)) {
      const m = computeActiveOrderMetricsForReporting(order);
      cancelledCount += 1;
      totalActualReceived += Math.max(0, Math.round(Number(m.actualReceived) || 0));
      if (canSeeActualPaid) {
        totalActualPaid += Math.max(0, Math.round(Number(m.actualPaid) || 0));
      }
      totalCancelFeeSupplierVnd += Math.max(0, Math.round(Number(m.cancelFeeSupplierVnd) || 0));
      totalCancelFeeCustomerVnd += Math.max(0, Math.round(Number(m.cancelFeeCustomerVnd) || 0));
      totalCustomerRefundRequired += Math.max(0, Math.round(Number(m.customerRefundRequired) || 0));
      summaryOrders.push({
        orderCode: String(order.orderCode || ''),
        status: 'cancelled',
        actualReceived: Math.max(0, Math.round(Number(m.actualReceived) || 0)),
        ...(canSeeActualPaid ? { actualPaid: Math.max(0, Math.round(Number(m.actualPaid) || 0)) } : {}),
        cancelFeeSupplierVnd: Math.max(0, Math.round(Number(m.cancelFeeSupplierVnd) || 0)),
        cancelFeeCustomerVnd: Math.max(0, Math.round(Number(m.cancelFeeCustomerVnd) || 0)),
        customerRefundRequired: Math.max(0, Math.round(Number(m.customerRefundRequired) || 0)),
        refundTaskStatus: order.refundTaskStatus || (m.customerRefundRequired > 0 ? 'pending_disbursement' : 'not_required')
      });
      continue;
    }

    const st = String(order.status || '').trim().toLowerCase();
    if (st === 'partially_cancelled') {
      const rawItems = (itemsByOrder && itemsByOrder.get(order.orderCode)) || order.items || [];
      const normItems = normalizeItemsForReporting(rawItems);
      const m = computeActiveOrderMetricsForReporting(order, normItems.length > 0 ? normItems : null);
      const activeItems = normItems.filter((it) => {
        if (!it || typeof it !== 'object') return false;
        const itSt = String(it.itemStatus || it.status || '').trim().toLowerCase();
        return itSt !== 'cancelled' && itSt !== 'deleted';
      });
      const anyActiveSell = activeItems.some((it) => Number(it.lineSellTotal || 0) > 0);
      const activeReceivable = (normItems.length > 0 && !anyActiveSell && Number(order.totalReceivable || 0) > 0)
        ? Math.max(0, Math.round(Number(order.totalReceivable) || 0))
        : Math.max(0, Math.round(Number(m.receivable) || 0));
      const activeNet = Math.max(0, Math.round(Number(m.net) || 0));
      const activePayable = Math.max(0, Math.round(Number(m.payable) || 0));
      const activeNights = Math.max(0, Number(m.nights || 0));
      const hasMissingNet = Number(order.netMissingCount || 0) > 0 || (order.orderProfit === null && normItems.length === 0);

      activeReportingOrders.push({
        ...order,
        totalReceivable: activeReceivable,
        totalNet: activeNet,
        totalPayable: activePayable,
        orderProfit: hasMissingNet ? null : (activeReceivable - activeNet),
        totalRoomNights: activeNights
      });

      partiallyCancelledCount += 1;
      totalActualReceived += Math.max(0, Math.round(Number(m.actualReceived) || 0));
      if (canSeeActualPaid) {
        totalActualPaid += Math.max(0, Math.round(Number(m.actualPaid) || 0));
      }
      totalCancelFeeSupplierVnd += Math.max(0, Math.round(Number(m.cancelFeeSupplierVnd) || 0));
      totalCancelFeeCustomerVnd += Math.max(0, Math.round(Number(m.cancelFeeCustomerVnd) || 0));
      totalCustomerRefundRequired += Math.max(0, Math.round(Number(m.customerRefundRequired) || 0));
      summaryOrders.push({
        orderCode: String(order.orderCode || ''),
        status: 'partially_cancelled',
        actualReceived: Math.max(0, Math.round(Number(m.actualReceived) || 0)),
        ...(canSeeActualPaid ? { actualPaid: Math.max(0, Math.round(Number(m.actualPaid) || 0)) } : {}),
        cancelFeeSupplierVnd: Math.max(0, Math.round(Number(m.cancelFeeSupplierVnd) || 0)),
        cancelFeeCustomerVnd: Math.max(0, Math.round(Number(m.cancelFeeCustomerVnd) || 0)),
        customerRefundRequired: Math.max(0, Math.round(Number(m.customerRefundRequired) || 0)),
        refundTaskStatus: order.refundTaskStatus || (m.customerRefundRequired > 0 ? 'pending_disbursement' : 'not_required')
      });
      continue;
    }

    if (isSuspectStaleZeroNetOrder(order)) {
      const rawItems = (itemsByOrder instanceof Map && itemsByOrder.get(order.orderCode))
        || (Array.isArray(order.items) && order.items.length > 0 ? order.items : null);
      if (rawItems && rawItems.length > 0) {
        activeReportingOrders.push(reconcileReportOrderFromItems(order, rawItems));
      } else {
        activeReportingOrders.push({
          ...order,
          hasCompleteNet: false,
          netMissingCount: Math.max(1, Number(order.netMissingCount) || 1),
          orderProfit: null
        });
      }
      continue;
    }

    activeReportingOrders.push(order);
  }

  return {
    activeReportingOrders,
    cancelledOrdersSummary: {
      cancelledCount,
      partiallyCancelledCount,
      totalActualReceived,
      ...(canSeeActualPaid ? { totalActualPaid } : {}),
      totalCancelFeeSupplierVnd,
      totalCancelFeeCustomerVnd,
      totalCustomerRefundRequired,
      orders: summaryOrders
    }
  };
}

function resolveOrderBranchCode(order, staffBranchByEmail = null) {
  return resolveScopedRecordBranchCode(order, staffBranchByEmail ? { staffBranchByEmail } : {});
}

function collectItemsByOrder(itemRows = []) {
  const map = new Map();
  for (const row of itemRows) {
    const d = row?.data || {};
    const orderCode = String(d.orderCode || '').trim().toUpperCase();
    if (!orderCode) continue;
    if (!map.has(orderCode)) map.set(orderCode, []);
    map.get(orderCode).push({ itemId: row.id, ...d });
  }
  return map;
}

function isFundTransferVoucher(v) {
  if (!v) return false;
  const vt = normalizeVoucherType(v.voucherType);
  if (vt === EXTENDED_VOUCHER_TYPES.FUND_TRANSFER) return true;
  const code = String(v.voucherNo || v.voucherId || '').trim().toUpperCase();
  if (code.startsWith('CQ')) return true;
  const cat = String(v.businessCategory || '').trim().toUpperCase();
  return cat === 'INTERNAL_FUND_MOVE'
    || cat === 'PERSONAL_COLLECTION_REMIT'
    || cat === 'PERSONAL_ADVANCE_REIMBURSE';
}

function isPendingReceiptVoucher(v) {
  if (!v) return false;
  const vt = normalizeVoucherType(v.voucherType);
  if (vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT) return true;
  if (String(v.status || '').trim().toLowerCase() === 'pending') return true;
  const code = String(v.voucherNo || v.voucherId || '').trim().toUpperCase();
  return code.startsWith('PTC');
}

function canActorViewDirectorDebt(actor) {
  if (!actor) return false;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.staffRole === 'founder'
    || actor.isAccountant === true
    || actor.isStrictAccountant === true
  );
}

const REPORT_2027_REAL_SOURCE_IDS = Object.freeze(['COMPANY_BANK', 'PL_ACCOUNT', 'NTS_ACCOUNT', 'OTHER_SOURCE']);

function resolveReportAccountGroupKey(record = {}) {
  const raw = String(record.fundAccountGroup || record.accountGroup || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  if (raw === OPS_SUPPLIER_FUND_OFFSET_GROUP.key || raw === 'BU_TRU_QUY' || raw === 'BU_TRU_CONG_NO_QUY') {
    return OPS_SUPPLIER_FUND_OFFSET_GROUP.key;
  }
  const cat30 = normalizeReconcile2027Category(record.category30 || '');
  if (!raw && cat30?.isOffset) return OPS_SUPPLIER_FUND_OFFSET_GROUP.key;
  const pmLower = String(record.paymentMethod || '').trim().toLowerCase();
  if (pmLower === 'supplier_fund' || pmLower === 'supplier_fund_offset' || pmLower === 'bu_tru_quy') {
    return OPS_SUPPLIER_FUND_OFFSET_GROUP.key;
  }
  if (REPORT_2027_REAL_SOURCE_IDS.includes(raw)) return raw;
  if (!raw || raw === 'COMPANY_ACCOUNT' || raw === 'COMPANY' || raw === 'TK_CONG_TY') {
    return pmLower === 'cash' ? 'OTHER_SOURCE' : 'COMPANY_BANK';
  }
  if (raw === 'PL' || raw === 'TK_PL') return 'PL_ACCOUNT';
  if (raw === 'NTS' || raw === 'TK_NTS') return 'NTS_ACCOUNT';
  const norm = normalizeFundAccountGroup(raw);
  return REPORT_2027_REAL_SOURCE_IDS.includes(norm) ? norm : 'OTHER_SOURCE';
}

function buildAccountGroupBreakdown(vouchers = []) {
  const realSources = {};
  for (const src of RECONCILE_2027_V23_1_MAPPING.realSources) {
    realSources[src.id] = {
      id: src.id,
      label: src.label,
      allowQrAndQuote: src.allowQrAndQuote === true,
      totalIn: 0,
      totalOut: 0,
      netFlow: 0,
      count: 0
    };
  }
  const supplierFundOffset = {
    id: OPS_SUPPLIER_FUND_OFFSET_GROUP.key,
    label: OPS_SUPPLIER_FUND_OFFSET_GROUP.label,
    isBankSource: false,
    excludedFromBankBalance: true,
    totalIn: 0,
    totalOut: 0,
    netFlow: 0,
    count: 0
  };

  for (const v of (Array.isArray(vouchers) ? vouchers : [])) {
    if (!v || v.status === 'voided' || isFundTransferVoucher(v) || isPendingReceiptVoucher(v)) continue;
    const vt = normalizeVoucherType(v.voucherType);
    if (vt !== VOUCHER_TYPES.RECEIPT && vt !== VOUCHER_TYPES.PAYMENT) continue;
    const amt = Math.max(0, Math.round(Number(v.amount) || 0));
    if (amt <= 0) continue;
    const grpKey = resolveReportAccountGroupKey(v);
    const bucket = grpKey === OPS_SUPPLIER_FUND_OFFSET_GROUP.key
      ? supplierFundOffset
      : (realSources[grpKey] || realSources.OTHER_SOURCE);
    if (vt === VOUCHER_TYPES.RECEIPT) bucket.totalIn += amt;
    else bucket.totalOut += amt;
    bucket.netFlow = bucket.totalIn - bucket.totalOut;
    bucket.count += 1;
  }

  let realTotalIn = 0;
  let realTotalOut = 0;
  let realCount = 0;
  for (const id of REPORT_2027_REAL_SOURCE_IDS) {
    realTotalIn += realSources[id].totalIn;
    realTotalOut += realSources[id].totalOut;
    realCount += realSources[id].count;
  }

  return {
    realSourceIds: [...REPORT_2027_REAL_SOURCE_IDS],
    realSources,
    realSourcesTotal: {
      totalIn: realTotalIn,
      totalOut: realTotalOut,
      netFlow: realTotalIn - realTotalOut,
      count: realCount
    },
    supplierFundOffset,
    offsetSeparatedFromRealSources: true
  };
}

function mapBranchTo2027Col(rawBranch) {
  const s = String(rawBranch || '').trim();
  if (!s) return 'HQ';
  const f = foldVi(s).replace(/[^a-z0-9]+/g, ' ').trim();
  const canon = formatCanonicalBranchCode(s);
  if (canon === 'ONLINE' || f === 'online' || f === 'kenh online') return 'ONLINE';
  if (canon === 'HQ' || f === 'hq' || f === 'tru so' || f === 'truso' || f === 'tru so chinh') return 'HQ';
  if (canon === 'VPPT') return 'VPPT';
  if (canon === 'VPĐN') return 'VPDN';
  if (canon === 'VPHN') return 'VPHN';
  if (f.includes('phu tho') || f === 'vppt') return 'VPPT';
  if (f.includes('da nang') || f === 'vpdn') return 'VPDN';
  if (f.includes('ha noi') || f === 'vphn') return 'VPHN';
  return 'HQ';
}

function makeEmptyFiveColRow() {
  return { VPPT: 0, VPDN: 0, VPHN: 0, HQ: 0, ONLINE: 0, TOTAL: 0 };
}

function addToFiveColRow(row, colKey, amount) {
  const key = (colKey === 'VPPT' || colKey === 'VPDN' || colKey === 'VPHN' || colKey === 'HQ' || colKey === 'ONLINE')
    ? colKey
    : 'HQ';
  const amt = Math.round(Number(amount) || 0);
  row[key] = (row[key] || 0) + amt;
  row.TOTAL = (row.VPPT || 0) + (row.VPDN || 0) + (row.VPHN || 0) + (row.HQ || 0) + (row.ONLINE || 0);
}

function resolveVoucherAmountForPeriod2027(v, period) {
  const amt = Math.max(0, Math.round(Number(v.amount) || 0));
  if (amt <= 0) return 0;
  const schedule = Array.isArray(v.allocationSchedule) && v.allocationSchedule.length > 1
    ? v.allocationSchedule
    : null;
  if (schedule && period && period.periodType !== 'all') {
    let sliceTotal = 0;
    for (const item of schedule) {
      const ym = String(item?.ym || '').trim();
      if (!ym) continue;
      if (matchesPeriod(`${ym}-01`, period)) {
        sliceTotal += Math.max(0, Math.round(Number(item.amount) || 0));
      }
    }
    return sliceTotal;
  }
  const refDate = toVnIsoDate(v.benefitMonth ? `${String(v.benefitMonth).slice(0, 7)}-01` : (v.voucherDate || v.createdAt || ''));
  return matchesPeriod(refDate, period) ? amt : 0;
}

function resolveCategory30IdForReport(v) {
  const explicit = normalizeReconcile2027Category(v.category30 || '');
  if (explicit) return explicit.id;
  const bc = String(v.businessCategory || '').trim().toUpperCase();
  const og = String(v.opexGroup || '').trim().toUpperCase();
  if (bc === 'OPEX_MARKETING' || og === OPEX_GROUPS.MARKETING) return 'MARKETING';
  if (bc === 'OPEX_SALARY' || og === OPEX_GROUPS.SALARY) return 'LUONG_BAO_HIEM';
  if (bc === 'OPEX_OFFICE' || og === OPEX_GROUPS.OFFICE) return 'VAN_PHONG_DICH_VU';
  if (bc === 'OPEX_OTHER' || og === OPEX_GROUPS.OTHER) return 'CHI_PHI_KHAC';
  if (bc === 'CUSTOMER_REFUND') return 'HOAN_TIEN_KHACH';
  if (bc === 'ORDER_SUPPLIER_PAYMENT') return 'THANH_TOAN_NCC';
  if (bc === 'SUPPLIER_REFUND') return 'HOAN_TIEN_NCC';
  return '';
}

function normalizeDirectorPartyKeyReport(raw) {
  return foldVi(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
}

function periodKeyMatchesFilter(rawPeriodKey, period) {
  if (!period || period.periodType === 'all') return true;
  const key = String(rawPeriodKey || '').trim().toUpperCase();
  if (!key) return false;
  if (key === String(period.label || '').toUpperCase()) return true;
  const mIso = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(key);
  if (mIso) {
    const y = Number(mIso[1]);
    const m = Number(mIso[2]);
    if (y !== period.year) return false;
    if (period.periodType === 'year') return true;
    if (period.periodType === 'month') return m === period.month;
    if (period.periodType === 'quarter') return Math.floor((m - 1) / 3) + 1 === period.quarter;
  }
  const mQ = /^(\d{4})-Q([1-4])$/.exec(key);
  if (mQ) {
    const y = Number(mQ[1]);
    const q = Number(mQ[2]);
    if (y !== period.year) return false;
    if (period.periodType === 'year') return true;
    if (period.periodType === 'quarter') return q === period.quarter;
  }
  return false;
}

/* ==================== ACTION HANDLERS ==================== */

const FUND_GROUP_VI_LABELS = Object.freeze({
  ALL: 'Tất cả nguồn tiền',
  COMPANY_BANK: 'TK Công ty',
  PL_ACCOUNT: 'TK PL',
  NTS_ACCOUNT: 'TK NTS',
  OTHER_SOURCE: 'Nguồn khác'
});

function resolveRealFundSourceKey(record = {}, fallbackRecord = null) {
  const resolveOne = (rec) => {
    if (!rec || typeof rec !== 'object') return '';
    const rawKey = resolveReportAccountGroupKey(rec);
    if (rawKey === OPS_SUPPLIER_FUND_OFFSET_GROUP.key) return OPS_SUPPLIER_FUND_OFFSET_GROUP.key;
    const rawExplicit = rec.fundAccountGroup || rec.accountGroup || rec.bankAccountGroup || rec.fundSource || '';
    if (String(rawExplicit).trim()) {
      const normalized = normalizeFundAccountGroupFilter(rawExplicit);
      if (normalized && normalized !== 'ALL') return normalized;
    }
    if (REPORT_2027_REAL_SOURCE_IDS.includes(rawKey)) return rawKey;
    return '';
  };
  return resolveOne(record) || (fallbackRecord ? resolveOne(fallbackRecord) : '') || 'COMPANY_BANK';
}

async function handleFinanceDashboard(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const clamped = resolveClampedFilters(actor, body);
  const perms = resolveFinancialPermissions(actor);
  const period = parsePeriodFilter(body);
  const finCfg = config.financeLiveConfig || {};
  const fundAccountGroup = normalizeFundAccountGroupFilter(
    body?.fundAccountGroup ?? body?.accountGroup ?? body?.fundSource ?? ''
  );

  // M05: Test-data toggle strictly restricted to real Founder / SuperAdmin (0-bypass for Pilot Persona or other roles)
  const canToggleTestData = canManageTestDataFlagActor(actor);
  const rawTestMode = String(body?.testDataMode || '').trim().toLowerCase();
  const testDataMode = canToggleTestData
    ? (
      rawTestMode === 'only_test'
        ? 'only_test'
        : ((body?.includeTestData === true || rawTestMode === 'include_test' || rawTestMode === 'include_all') ? 'include_test' : 'exclude_test')
    )
    : 'exclude_test';
  const includeTestData = testDataMode === 'include_test' || testDataMode === 'only_test';
  const matchesTestDataFilter = (rec) => {
    const isTest = isRecordTestData(rec);
    if (testDataMode === 'only_test') return isTest;
    if (testDataMode === 'include_test') return true;
    return !isTest;
  };

  // M08: Single-field fsRunQuery(dataEnv === targetEnv, limit: 2000) keeps 5-6/50 subrequests + Zero-Silent-Truncation
  const DASHBOARD_QUERY_LIMIT = 2000;
  const queryOpts = {
    fieldPath: 'dataEnv',
    op: 'EQUAL',
    value: targetEnv,
    limit: DASHBOARD_QUERY_LIMIT,
    fallbackToBounded: true,
    maxFallbackDocs: DASHBOARD_QUERY_LIMIT
  };

  const [ordersQ, vouchersQ, closuresQ, bankTxsQ, payAllocsQ] = await Promise.all([
    fsRunQuery(env, saToken, OPS_COLLECTIONS.ORDERS, queryOpts, fetcher),
    fsRunQuery(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, queryOpts, fetcher),
    fsRunQuery(env, saToken, OPS_COLLECTIONS.OPERATING_CLOSURES, queryOpts, fetcher)
      .catch(() => ({ docs: [], driver: 'error_empty', truncated: false })),
    perms.canViewFinancialColumns
      ? fsRunQuery(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, queryOpts, fetcher)
        .catch(() => ({ docs: [], driver: 'error_empty', truncated: false }))
      : Promise.resolve({ docs: [], driver: 'skipped', truncated: false }),
    perms.canViewFinancialColumns
      ? fsRunQuery(env, saToken, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, queryOpts, fetcher)
        .catch(() => ({ docs: [], driver: 'error_empty', truncated: false }))
      : Promise.resolve({ docs: [], driver: 'skipped', truncated: false })
  ]);

  const orderRows = Array.isArray(ordersQ?.docs) ? ordersQ.docs : [];
  const voucherRows = Array.isArray(vouchersQ?.docs) ? vouchersQ.docs : [];
  const closureRows = Array.isArray(closuresQ?.docs) ? closuresQ.docs : [];
  const bankTxRows = Array.isArray(bankTxsQ?.docs) ? bankTxsQ.docs : [];
  const payAllocRows = Array.isArray(payAllocsQ?.docs) ? payAllocsQ.docs : [];
  const payAllocsByVoucher = new Map();
  for (const row of payAllocRows) {
    const a = row?.data || {};
    if ((a.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    const vNo = String(a.voucherNo || a.pcVoucherNo || '').trim().toUpperCase();
    if (!vNo) continue;
    if (!payAllocsByVoucher.has(vNo)) payAllocsByVoucher.set(vNo, []);
    payAllocsByVoucher.get(vNo).push({ allocationId: a.allocationId || row.id, ...a });
  }

  const truncatedCollections = [];
  if (ordersQ?.truncated || orderRows.length >= DASHBOARD_QUERY_LIMIT) truncatedCollections.push(OPS_COLLECTIONS.ORDERS);
  if (vouchersQ?.truncated || voucherRows.length >= DASHBOARD_QUERY_LIMIT) truncatedCollections.push(OPS_COLLECTIONS.VOUCHERS_CASH);
  if (closuresQ?.truncated || closureRows.length >= DASHBOARD_QUERY_LIMIT) truncatedCollections.push(OPS_COLLECTIONS.OPERATING_CLOSURES);
  if (bankTxsQ?.truncated || bankTxRows.length >= DASHBOARD_QUERY_LIMIT) truncatedCollections.push(OPS_COLLECTIONS.BANK_TRANSACTIONS);
  const dataTruncatedWarning = truncatedCollections.length > 0;

  // Build full env order lookup (independent of checkIn period) so bank cashflow vouchers are scoped by statementDate, NEVER checkIn
  const allEnvOrderByCode = new Map();
  const allScopedOrderByCode = new Map();
  const filteredOrders = [];
  let excludedTestOrdersCount = 0;

  for (const row of orderRows) {
    const d = row?.data || {};
    const orderCode = String(d.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const order = { ...d, orderCode, dataEnv: recEnv };
    if (isPureBooking2026Record(order)) continue;
    allEnvOrderByCode.set(orderCode, order);

    if (!matchesTestDataFilter(order)) {
      if (isRecordTestData(order)) excludedTestOrdersCount += 1;
      continue;
    }
    if (!matchesActorAndFilters(actor, order, clamped)) continue;
    allScopedOrderByCode.set(orderCode, order);

    // Order P&L and customer/supplier debt stay strictly on period + branch/scope (NEVER split by fundAccountGroup)
    const refDate = toVnIsoDate(order.checkIn || order.bookedDate || order.createdAt || '');
    if (!matchesPeriod(refDate, period)) continue;
    filteredOrders.push(order);
  }

  // Index verified bank transactions by ID so vouchers can fall back to linked bankTx statementDate / fundAccountGroup
  const bankTxById = new Map();
  for (const row of bankTxRows) {
    const tx = row?.data || {};
    const recEnv = tx.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const txId = String(tx.txId || tx.bankTxId || row.id || '').trim();
    if (txId) bankTxById.set(txId, { ...tx, txId, dataEnv: recEnv });
    if (row.id && row.id !== txId) bankTxById.set(row.id, { ...tx, txId: txId || row.id, dataEnv: recEnv });
  }

  const orderCodeSet = new Set(filteredOrders.map((o) => o.orderCode));
  const filteredVouchers = [];
  const verifiedBankVouchers = [];
  const voucherTotalByBankTxId = new Map();
  const booking2026CountedByBankTxId = new Map();

  let excludedFundTransferCount = 0;
  let excludedFundTransferTotal = 0;
  let excludedPendingReceiptCount = 0;
  let excludedUnverifiedBankCashCount = 0;
  let excludedTestVouchersCount = 0;
  let nonOrderReceiptTotal = 0;
  let nonOrderPaymentTotal = 0;

  let verifiedOrderCashIn = 0;
  let verifiedNonOrderCashIn = 0;
  let verifiedOrderCashOut = 0;
  let verifiedOpexCashOut = 0;
  let verifiedNonOrderOtherCashOut = 0;
  let booking2026InVnd = 0;
  let booking2026OutVnd = 0;
  let booking2026Count = 0;

  const verifiedCashflowBySource = {};
  for (const src of RECONCILE_2027_V23_1_MAPPING.realSources) {
    verifiedCashflowBySource[src.id] = {
      id: src.id,
      label: src.label,
      totalIn: 0,
      totalOut: 0,
      netFlow: 0,
      count: 0
    };
  }

  for (const row of voucherRows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;

    const vObj = { voucherId: d.voucherId || row.id, ...d, dataEnv: recEnv };
    const linkedOrder = String(vObj.orderCode || '').trim().toUpperCase();
    const linkedOrderDoc = linkedOrder ? allEnvOrderByCode.get(linkedOrder) : null;
    const isLinkedOrderTest = Boolean(linkedOrderDoc && isRecordTestData(linkedOrderDoc));

    if (!matchesTestDataFilter(vObj) || (testDataMode === 'exclude_test' && isLinkedOrderTest)) {
      if (isRecordTestData(vObj) || isLinkedOrderTest) excludedTestVouchersCount += 1;
      continue;
    }

    if (vObj.status === 'voided' || vObj.status === 'cancelled' || vObj.isDeleted === true) continue;

    const rk = String(vObj.recordKind || vObj.recordType || vObj.docKind || '').trim().toLowerCase();
    if (rk === 'disbursement_proposal' || rk === 'dnc' || normalizeVoucherType(vObj.voucherType) === 'DNC') {
      continue;
    }

    // Strictly exclude CQxxxx (internal fund moves / personal collection remit / advance reimbursements) from revenue & expense
    if (isFundTransferVoucher(vObj)) {
      const cqDate = resolveStatementTxDateIso(vObj) || toVnIsoDate(vObj.voucherDate || vObj.createdAt || '');
      if (matchesPeriod(cqDate, period)) {
        excludedFundTransferCount += 1;
        excludedFundTransferTotal += Math.abs(Math.round(Number(vObj.amount ?? vObj.signedAmount) || 0));
      }
      continue;
    }
    // Strictly exclude PTCxxxx (pending receipts) from confirmed cash flow & PnL
    if (isPendingReceiptVoucher(vObj)) {
      const ptcDate = resolveStatementTxDateIso(vObj) || toVnIsoDate(vObj.voucherDate || vObj.createdAt || '');
      if (matchesPeriod(ptcDate, period)) {
        excludedPendingReceiptCount += 1;
      }
      continue;
    }

    const vt = normalizeVoucherType(vObj.voucherType);
    const amt = Math.max(0, Math.round(Number(vObj.amount) || 0));
    const isPure2026Voucher = String(vObj.status || '').trim().toLowerCase() === 'classified_booking_2026'
      || isPureBooking2026Record(vObj);
    const vBooking2026SliceFull = isPure2026Voucher ? amt : getBooking2026SliceVnd(vObj, amt);
    const v2027FullAmt = isPure2026Voucher ? 0 : Math.max(0, amt - vBooking2026SliceFull);

    // Path A: PnL, Expense Breakdown & Account Group Breakdown
    // v6.11.68 Priority #1: For PC (PAYMENT), ONLY bank-statement-reconciled outflows attributed strictly to statementDate
    // (never voucherDate/createdAt, never unreconciled PC0001 / uncSent) may enter filteredVouchers or nonOrderPaymentTotal!
    // KT37.05: Exclude 100% of pure Booking 2026 AND subtract booking2026AmountVnd from mixed records.
    const bankCheckInput = includeTestData
      ? { ...vObj, isTestData: false, isAcceptanceTest: false }
      : vObj;
    const isVerifiedBankCash = isVerifiedBankCashVoucher(bankCheckInput);
    const linkedBankTxId = String(
      vObj.bankTxId || vObj.linkedBankTxId || vObj.reconciledBankTxId || vObj.reconcileTxId || ''
    ).trim();
    const linkedBankTx = linkedBankTxId ? (bankTxById.get(linkedBankTxId) || null) : null;
    const vNoUpper = String(vObj.voucherNo || vObj.voucherId || '').trim().toUpperCase();
    const pcOutflowEvents = vt === VOUCHER_TYPES.PAYMENT
      ? resolveVerifiedPaymentOutflowEvents(vObj, {
          allocations: payAllocsByVoucher.get(vNoUpper) || [],
          bankTxById,
          allowTestData: includeTestData
        })
      : [];

    const pnlRefDate = vt === VOUCHER_TYPES.PAYMENT
      ? (resolveStatementTxDateIso(vObj) || (linkedBankTx ? resolveStatementTxDateIso(linkedBankTx) : ''))
      : toVnIsoDate(vObj.voucherDate || resolveStatementTxDateIso(vObj) || vObj.createdAt || '');
    const inPnlOrderScope = linkedOrder ? orderCodeSet.has(linkedOrder) : matchesActorAndFilters(actor, vObj, clamped);
    if (!isPure2026Voucher) {
      if (vt === VOUCHER_TYPES.PAYMENT) {
        if (isVerifiedBankCash && inPnlOrderScope && rk !== 'payment_request' && rk !== 'advance_request') {
          const periodEvents = pcOutflowEvents.filter((ev) => matchesPeriod(ev.statementDate, period));
          const periodPaidAmt = periodEvents.reduce((s, ev) => s + ev.amountVnd, 0);
          const period2027PaidAmt = Math.max(0, periodPaidAmt - Math.min(periodPaidAmt, vBooking2026SliceFull));
          if (period2027PaidAmt > 0) {
            filteredVouchers.push({
              ...vObj,
              amount: period2027PaidAmt,
              actualPaidVnd: period2027PaidAmt,
              signedAmount: -period2027PaidAmt,
              statementDate: periodEvents[0]?.statementDate || vObj.statementDate || ''
            });
            if (!linkedOrder && vObj.voucherScope !== VOUCHER_SCOPES.OPERATING_EXPENSE && !isSupplierFundTopupOrAdvanceVoucher(vObj)) {
              nonOrderPaymentTotal += period2027PaidAmt;
            }
          }
        }
      } else if (v2027FullAmt > 0 && matchesPeriod(pnlRefDate, period) && inPnlOrderScope && rk !== 'payment_request' && rk !== 'advance_request') {
        filteredVouchers.push(
          vBooking2026SliceFull > 0
            ? { ...vObj, amount: v2027FullAmt, signedAmount: v2027FullAmt }
            : vObj
        );
        if (!linkedOrder && vt === VOUCHER_TYPES.RECEIPT) {
          nonOrderReceiptTotal += v2027FullAmt;
        }
      }
    }

    // Path B (M08): Verified Bank Cashflow strictly by statement transaction date & 4 real fundAccountGroups
    if (!isVerifiedBankCash) {
      const diagDate = toVnIsoDate(vObj.voucherDate || vObj.createdAt || '');
      if ((vt === VOUCHER_TYPES.RECEIPT || vt === VOUCHER_TYPES.PAYMENT) && matchesPeriod(diagDate, period)) {
        excludedUnverifiedBankCashCount += 1;
      }
      continue;
    }

    // Actor/branch scope check without tying voucher to order.checkIn month
    const inCashScope = linkedOrder
      ? (allScopedOrderByCode.has(linkedOrder) || (!linkedOrderDoc && matchesActorAndFilters(actor, vObj, clamped)))
      : matchesActorAndFilters(actor, vObj, clamped);
    if (!inCashScope) continue;

    if (vt === VOUCHER_TYPES.PAYMENT) {
      let remainingPc2026Slice = isPure2026Voucher ? Infinity : vBooking2026SliceFull;
      let countedB26Voucher = false;
      for (const ev of pcOutflowEvents) {
        if (!matchesPeriod(ev.statementDate, period)) continue;
        const evFundGroup = resolveRealFundSourceKey({ ...vObj, fundAccountGroup: ev.accountGroup }, linkedBankTx);
        if (evFundGroup === OPS_SUPPLIER_FUND_OFFSET_GROUP.key) continue;
        const ev2026Amt = isPure2026Voucher ? ev.amountVnd : Math.min(ev.amountVnd, remainingPc2026Slice);
        if (!isPure2026Voucher) remainingPc2026Slice -= ev2026Amt;
        const ev2027Amt = Math.max(0, ev.amountVnd - ev2026Amt);

        const srcBucket = verifiedCashflowBySource[evFundGroup] || verifiedCashflowBySource.OTHER_SOURCE;
        if (ev.amountVnd > 0) {
          srcBucket.totalOut += ev.amountVnd;
          srcBucket.netFlow = srcBucket.totalIn - srcBucket.totalOut;
          srcBucket.count += 1;
        }
        const evTxId = String(ev.txKey || linkedBankTxId || '').trim();
        if (evTxId && ev2027Amt > 0) {
          voucherTotalByBankTxId.set(evTxId, (voucherTotalByBankTxId.get(evTxId) || 0) + ev2027Amt);
        }
        if (linkedBankTxId && evTxId !== linkedBankTxId && ev2027Amt > 0) {
          voucherTotalByBankTxId.set(linkedBankTxId, (voucherTotalByBankTxId.get(linkedBankTxId) || 0) + ev2027Amt);
        }
        if (evTxId && ev2026Amt > 0) {
          booking2026CountedByBankTxId.set(evTxId, (booking2026CountedByBankTxId.get(evTxId) || 0) + ev2026Amt);
        }
        if (linkedBankTxId && evTxId !== linkedBankTxId && ev2026Amt > 0) {
          booking2026CountedByBankTxId.set(linkedBankTxId, (booking2026CountedByBankTxId.get(linkedBankTxId) || 0) + ev2026Amt);
        }
        if (fundAccountGroup !== 'ALL' && evFundGroup !== fundAccountGroup) continue;
        if (ev2026Amt > 0) {
          booking2026OutVnd += ev2026Amt;
          if (!countedB26Voucher) {
            booking2026Count += 1;
            countedB26Voucher = true;
          }
        }
        if (ev2027Amt > 0) {
          verifiedBankVouchers.push({
            ...vObj,
            amount: ev2027Amt,
            actualPaidVnd: ev2027Amt,
            _statementDateIso: ev.statementDate,
            _fundAccountGroup: evFundGroup
          });
          if (linkedOrder) verifiedOrderCashOut += ev2027Amt;
          else if (vObj.voucherScope === VOUCHER_SCOPES.OPERATING_EXPENSE && !isSupplierFundTopupOrAdvanceVoucher(vObj)) verifiedOpexCashOut += ev2027Amt;
          else verifiedNonOrderOtherCashOut += ev2027Amt;
        }
      }
      continue;
    }

    // Strictly use statement/bank tx date (NEVER checkIn or bookedDate)
    const stmtDateIso = resolveStatementTxDateIso(vObj) || (linkedBankTx ? resolveStatementTxDateIso(linkedBankTx) : '');
    if (!matchesPeriod(stmtDateIso, period)) continue;

    const vFundGroup = resolveRealFundSourceKey(vObj, linkedBankTx);
    if (vFundGroup === OPS_SUPPLIER_FUND_OFFSET_GROUP.key) continue;

    const srcBucket = verifiedCashflowBySource[vFundGroup] || verifiedCashflowBySource.OTHER_SOURCE;
    if (amt > 0) {
      if (vt === VOUCHER_TYPES.RECEIPT) srcBucket.totalIn += amt;
      srcBucket.netFlow = srcBucket.totalIn - srcBucket.totalOut;
      srcBucket.count += 1;
    }

    if (linkedBankTxId && v2027FullAmt > 0) {
      voucherTotalByBankTxId.set(linkedBankTxId, (voucherTotalByBankTxId.get(linkedBankTxId) || 0) + v2027FullAmt);
    }
    if (linkedBankTxId && vBooking2026SliceFull > 0) {
      booking2026CountedByBankTxId.set(linkedBankTxId, (booking2026CountedByBankTxId.get(linkedBankTxId) || 0) + vBooking2026SliceFull);
    }

    if (fundAccountGroup !== 'ALL' && vFundGroup !== fundAccountGroup) continue;

    if (vBooking2026SliceFull > 0 && vt === VOUCHER_TYPES.RECEIPT) {
      booking2026InVnd += vBooking2026SliceFull;
      booking2026Count += 1;
    }
    if (v2027FullAmt > 0) {
      verifiedBankVouchers.push({
        ...(vBooking2026SliceFull > 0 ? { ...vObj, amount: v2027FullAmt, signedAmount: v2027FullAmt } : vObj),
        _statementDateIso: stmtDateIso,
        _fundAccountGroup: vFundGroup
      });
      if (vt === VOUCHER_TYPES.RECEIPT) {
        if (linkedOrder) verifiedOrderCashIn += v2027FullAmt;
        else verifiedNonOrderCashIn += v2027FullAmt;
      }
    }
  }

  const hasAnyPartial = filteredOrders.some((o) => String(o.status || '').trim().toLowerCase() === 'partially_cancelled');
  const finSuspectOrders = filteredOrders.filter(isSuspectStaleZeroNetOrder);
  const finItemsByOrder = hasAnyPartial
    ? collectItemsByOrder(await listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, fetcher, 3, 300).catch(() => []))
    : (finSuspectOrders.length > 0
      ? await batchLoadReportItemsForOrders(env, saToken, finSuspectOrders, fetcher)
      : null);
  const { activeReportingOrders, cancelledOrdersSummary } = buildReportingDataset(
    filteredOrders,
    finItemsByOrder,
    perms.canSeeActualPaid
  );

  const rawMetrics = computeThreeFinancialMetrics(activeReportingOrders, filteredVouchers, finCfg);

  // Confirmed but unallocated bank/fund transactions (filtered by statementDate + fundAccountGroup + testData, 0 double-count with vouchers)
  let unallocatedConfirmedIn = 0;
  let unallocatedConfirmedOut = 0;
  let unallocatedConfirmedInCount = 0;
  let unallocatedConfirmedOutCount = 0;
  let unallocatedConfirmedCount = 0;
  let excludedTestBankTxCount = 0;

  if (perms.canViewFinancialColumns) {
    for (const row of bankTxRows) {
      const tx = row?.data || {};
      const recEnv = tx.dataEnv === 'live' ? 'live' : 'pilot';
      if (recEnv !== targetEnv) continue;
      if (!matchesTestDataFilter(tx)) {
        if (isRecordTestData(tx)) excludedTestBankTxCount += 1;
        continue;
      }
      const txStatus = String(tx.status || '').trim().toLowerCase();
      if (
        tx.isDeleted === true
        || tx.isFundTransfer === true
        || txStatus === 'voided'
        || txStatus === 'ignored'
        || txStatus === 'cancelled'
        || txStatus === 'pending'
      ) {
        continue;
      }
      if (isFundTransferVoucher(tx)) continue;

      const txStmtDate = resolveStatementTxDateIso(tx);
      if (!matchesPeriod(txStmtDate, period)) continue;

      if (clamped.branchCode) {
        const txBranch = formatCanonicalBranchCode(tx.branchCode || tx.branch || '');
        if (txBranch && txBranch !== clamped.branchCode) continue;
        if (clamped.scope === 'branch' && !txBranch) continue;
      }

      const txFundGroup = resolveRealFundSourceKey(tx);
      if (txFundGroup === OPS_SUPPLIER_FUND_OFFSET_GROUP.key) continue;

      const txId = String(tx.txId || tx.bankTxId || row.id || '').trim();
      const txTotalAmt = Math.max(0, Math.round(Number(tx.amount) || 0));
      const isPure2026Tx = txStatus === 'classified_booking_2026' || isPureBooking2026Record(tx);
      const tx2026Slice = isPure2026Tx ? txTotalAmt : getBooking2026SliceVnd(tx, txTotalAmt);
      const dir = String(tx.direction || 'IN').trim().toUpperCase();

      if (tx2026Slice > 0) {
        const alreadyCounted2026 = (txId ? (booking2026CountedByBankTxId.get(txId) || 0) : 0)
          || (row.id && row.id !== txId ? (booking2026CountedByBankTxId.get(row.id) || 0) : 0);
        const effective2026 = Math.max(0, tx2026Slice - alreadyCounted2026);
        if (effective2026 > 0) {
          const srcBucket = verifiedCashflowBySource[txFundGroup] || verifiedCashflowBySource.OTHER_SOURCE;
          if (dir === 'OUT') srcBucket.totalOut += effective2026;
          else srcBucket.totalIn += effective2026;
          srcBucket.netFlow = srcBucket.totalIn - srcBucket.totalOut;
          srcBucket.count += 1;
          if (fundAccountGroup === 'ALL' || txFundGroup === fundAccountGroup) {
            booking2026Count += 1;
            if (dir === 'OUT') booking2026OutVnd += effective2026;
            else booking2026InVnd += effective2026;
          }
        }
      }

      if (isPure2026Tx) continue;

      const txAllocatable2027 = Math.max(0, txTotalAmt - tx2026Slice);
      const hasExplicitRem = tx.remainingAmount !== undefined || tx.unallocatedAmount !== undefined;
      const rawRem = hasExplicitRem
        ? Math.max(0, Math.round(Number(tx.remainingAmount ?? tx.unallocatedAmount ?? 0) || 0))
        : Math.max(0, Math.round(txAllocatable2027 - (Number(tx.allocatedAmount) || 0)));
      if (rawRem <= 0) continue;

      const alreadyCountedViaVouchers = (txId ? (voucherTotalByBankTxId.get(txId) || 0) : 0)
        || (row.id && row.id !== txId ? (voucherTotalByBankTxId.get(row.id) || 0) : 0);
      const effectiveRem = txTotalAmt > 0
        ? Math.min(rawRem, Math.max(0, txAllocatable2027 - alreadyCountedViaVouchers))
        : rawRem;
      if (effectiveRem <= 0) continue;

      const srcBucket = verifiedCashflowBySource[txFundGroup] || verifiedCashflowBySource.OTHER_SOURCE;
      if (dir === 'OUT') srcBucket.totalOut += effectiveRem;
      else srcBucket.totalIn += effectiveRem;
      srcBucket.netFlow = srcBucket.totalIn - srcBucket.totalOut;
      srcBucket.count += 1;

      if (fundAccountGroup !== 'ALL' && txFundGroup !== fundAccountGroup) continue;

      unallocatedConfirmedCount += 1;
      if (dir === 'OUT') {
        unallocatedConfirmedOutCount += 1;
        unallocatedConfirmedOut += effectiveRem;
      } else {
        unallocatedConfirmedInCount += 1;
        unallocatedConfirmedIn += effectiveRem;
      }
    }
  }

  // Operating closures & carry-forward adjustments from closed periods
  const envClosures = [];
  for (const row of closureRows) {
    const cd = row?.data || {};
    const cEnv = cd.dataEnv === 'live' ? 'live' : 'pilot';
    if (cEnv !== targetEnv) continue;
    envClosures.push({ closureId: cd.closureId || row.id, ...cd });
  }
  envClosures.sort((a, b) => String(b.closedAt || b.periodKey || '').localeCompare(String(a.closedAt || a.periodKey || '')));

  const matchedClosures = envClosures.filter((cd) => periodKeyMatchesFilter(cd.periodKey, period));
  const primaryClosure = matchedClosures.find((cd) => String(cd.periodKey || '').toUpperCase() === String(period.label || '').toUpperCase())
    || matchedClosures[0]
    || null;

  const closureStatus = {
    isClosed: Boolean(primaryClosure),
    periodKey: primaryClosure?.periodKey || (period.periodType === 'all' ? getVnDateParts().ym : period.label),
    closureType: primaryClosure?.closureType || '',
    closedAt: primaryClosure?.closedAt || '',
    closedBy: primaryClosure?.closedBy || '',
    closedByName: primaryClosure?.closedByName || '',
    snapshotFrozen: Boolean(primaryClosure),
    closedPeriodsCount: matchedClosures.length,
    closedPeriodKeys: matchedClosures.map((c) => c.periodKey).filter(Boolean)
  };

  const carryForwardMap = new Map();
  if (perms.canViewFinancialColumns) {
    for (const cd of envClosures) {
      const list = Array.isArray(cd.carryForwardAdjustments) ? cd.carryForwardAdjustments : [];
      for (let i = 0; i < list.length; i++) {
        const adj = list[i];
        if (!adj || typeof adj !== 'object') continue;
        const srcPeriod = String(adj.sourceClosedPeriod || cd.periodKey || '').trim();
        const tgtPeriod = String(adj.targetPeriod || '').trim();
        const createdIso = toVnIsoDate(adj.createdAt || '');
        const relevant = period.periodType === 'all'
          || periodKeyMatchesFilter(srcPeriod, period)
          || periodKeyMatchesFilter(tgtPeriod, period)
          || matchesPeriod(createdIso, period);
        if (!relevant) continue;
        const adjId = String(adj.adjustmentId || adj.voucherNo || `${cd.closureId}_cf_${i + 1}`);
        if (!carryForwardMap.has(adjId)) {
          carryForwardMap.set(adjId, {
            adjustmentId: adjId,
            sourceClosedPeriod: srcPeriod,
            targetPeriod: tgtPeriod,
            orderCode: String(adj.orderCode || '').trim().toUpperCase(),
            voucherNo: String(adj.voucherNo || '').trim().toUpperCase(),
            accountingImpact: String(adj.accountingImpact || ACCOUNTING_IMPACTS.CASH_ONLY),
            signedAmount: Math.round(Number(adj.signedAmount ?? adj.amount) || 0),
            reason: sanitizeOpsText(adj.reason || adj.note || 'Điều chỉnh chuyển kỳ từ tháng đã chốt', 240),
            commissionReviewRequired: adj.commissionReviewRequired === true,
            createdAt: adj.createdAt || cd.closedAt || '',
            createdBy: adj.createdBy || cd.closedBy || ''
          });
        }
      }
    }

    // Also include explicit carry-forward ADJ vouchers stored in ops_vouchers_cash
    for (const row of voucherRows) {
      const d = row?.data || {};
      const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
      if (recEnv !== targetEnv || d.status === 'voided' || d.status === 'classified_booking_2026') continue;
      if (isPureBooking2026Record(d)) continue;
      if (!matchesTestDataFilter(d)) continue;
      if (d.isCarryForward !== true && !d.carryForwardFromPeriod && !d.closedPeriodKey) continue;
      const srcPeriod = String(d.carryForwardFromPeriod || d.closedPeriodKey || '').trim();
      const tgtPeriod = String(d.targetPeriod || toVnIsoDate(d.voucherDate || d.createdAt || '').slice(0, 7)).trim();
      const refDate = toVnIsoDate(d.voucherDate || d.createdAt || '');
      const relevant = period.periodType === 'all'
        || periodKeyMatchesFilter(srcPeriod, period)
        || periodKeyMatchesFilter(tgtPeriod, period)
        || matchesPeriod(refDate, period);
      if (!relevant) continue;
      const adjId = String(d.voucherNo || d.voucherId || row.id);
      if (!carryForwardMap.has(adjId)) {
        carryForwardMap.set(adjId, {
          adjustmentId: adjId,
          sourceClosedPeriod: srcPeriod,
          targetPeriod: tgtPeriod,
          orderCode: String(d.orderCode || '').trim().toUpperCase(),
          voucherNo: String(d.voucherNo || d.voucherId || '').trim().toUpperCase(),
          accountingImpact: String(d.accountingImpact || ACCOUNTING_IMPACTS.CASH_ONLY),
          signedAmount: Math.round(Number(d.signedAmount ?? d.amount) || 0),
          reason: sanitizeOpsText(d.reason || d.note || 'Bút toán điều chỉnh chuyển kỳ', 240),
          commissionReviewRequired: d.commissionReviewRequired === true || Boolean(d.orderCode),
          createdAt: d.createdAt || d.voucherDate || '',
          createdBy: d.createdBy || ''
        });
      }
    }
  }
  const carryForwardAdjustments = Array.from(carryForwardMap.values())
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));

  // Build expense category breakdown from confirmed non-voided, non-CQ PC & COST_ADJUST vouchers
  const expenseMap = new Map();
  const configuredCats = Array.isArray(finCfg.expenseCategories) ? finCfg.expenseCategories : [];
  for (const cat of configuredCats) {
    const name = sanitizeOpsText(typeof cat === 'string' ? cat : (cat?.name || cat?.label || ''), 80);
    if (name && !expenseMap.has(name)) {
      expenseMap.set(name, { category: name, totalAmount: 0, count: 0 });
    }
  }
  for (const v of filteredVouchers) {
    if (!v || v.status === 'voided' || v.status === 'pending') continue;
    if (isFundTransferVoucher(v) || isPendingReceiptVoucher(v)) continue;
    const vt = normalizeVoucherType(v.voucherType);
    const isExpense = vt === VOUCHER_TYPES.PAYMENT
      || (vt === VOUCHER_TYPES.ADJUSTMENT && v.accountingImpact === ACCOUNTING_IMPACTS.COST_ADJUST);
    if (!isExpense) continue;
    const catName = sanitizeOpsText(v.expenseCategory || v.category || OPEX_GROUP_LABELS[v.opexGroup] || 'Chi phi khac', 80) || 'Chi phi khac';
    if (!expenseMap.has(catName)) {
      expenseMap.set(catName, { category: catName, totalAmount: 0, count: 0 });
    }
    const entry = expenseMap.get(catName);
    const rawExpenseVal = vt === VOUCHER_TYPES.PAYMENT
      ? (v.actualPaidVnd ?? v.amount ?? v.signedAmount)
      : (v.signedAmount ?? v.amount);
    entry.totalAmount += Math.abs(Math.round(Number(rawExpenseVal) || 0));
    entry.count += 1;
  }
  const expenseBreakdown = perms.canViewFinancialColumns
    ? Array.from(expenseMap.values()).sort((a, b) => b.totalAmount - a.totalAmount)
    : [];

  // Build alerts & order-obligation debts (strictly by period/VP, NEVER split by bank account group)
  const todayIso = getVnDateParts().isoDate;
  const debtThreshold = Math.max(0, Number(finCfg.debtAlertThresholdVnd) || 0);
  const missingNetOrders = [];
  const debtWarningOrders = [];
  const unresolvedLoyaltyOrders = [];
  let lockedOrdersCount = 0;
  let activeOrdersCount = 0;
  let customerDebtReceivableVnd = 0;
  let supplierDebtPayableVnd = 0;
  let debtOrdersCount = 0;

  for (const o of activeReportingOrders) {
    if (isOrderInactive(o)) continue;
    activeOrdersCount += 1;
    if (o.isLocked === true) lockedOrdersCount += 1;

    if (Number(o.netMissingCount || 0) > 0 || o.orderProfit === null || o.orderProfit === undefined) {
      missingNetOrders.push({
        orderCode: o.orderCode,
        guestRepName: o.guestRepName || '',
        salesEmail: o.salesEmail || '',
        branch: o.branch || '',
        netMissingCount: Number(o.netMissingCount || 0) || 1
      });
    }

    const orderStatusLower = String(o.status || '').trim().toLowerCase();
    const tr = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    const ar = Math.max(0, Math.round(Number(o.actualReceived) || 0));
    const tp = Math.max(0, Math.round(Number(o.totalPayable ?? o.totalNet) || 0));
    const ap = Math.max(0, Math.round(Number(o.actualPaid) || 0));
    const remaining = Math.max(0, tr - ar);

    if (orderStatusLower !== 'draft' && orderStatusLower !== 'draft_unsent') {
      debtOrdersCount += 1;
      customerDebtReceivableVnd += remaining;
      supplierDebtPayableVnd += Math.max(0, tp - ap);
    }

    const checkIn = normalizeIsoDate(o.checkIn || '');
    const isOverdue = Boolean(checkIn && checkIn <= todayIso && remaining > 0);
    if (remaining > 0 && (isOverdue || (debtThreshold > 0 && remaining >= debtThreshold))) {
      debtWarningOrders.push({
        orderCode: o.orderCode,
        guestRepName: o.guestRepName || '',
        salesEmail: o.salesEmail || '',
        branch: o.branch || '',
        checkIn,
        remainingReceivable: remaining,
        isOverdue
      });
    }

    if (UNRESOLVED_LOYALTY_STATES.includes(o.loyaltySyncState)) {
      unresolvedLoyaltyOrders.push({
        orderCode: o.orderCode,
        loyaltySyncState: o.loyaltySyncState
      });
    }
  }

  debtWarningOrders.sort((a, b) => b.remainingReceivable - a.remainingReceivable);

  const isSingleFundFiltered = fundAccountGroup !== 'ALL';
  const debtScopeNote = isSingleFundFiltered
    ? `Công nợ khách hàng và công nợ NCC được tính theo nghĩa vụ đơn hàng hợp lệ trong kỳ/văn phòng, không chia theo tài khoản nguồn tiền (${FUND_GROUP_VI_LABELS[fundAccountGroup] || fundAccountGroup}).`
    : 'Công nợ khách hàng và công nợ NCC được tính theo nghĩa vụ đơn hàng hợp lệ trong kỳ/văn phòng.';

  const business2027CashIn = verifiedOrderCashIn + verifiedNonOrderCashIn + unallocatedConfirmedIn;
  const business2027CashOut = verifiedOrderCashOut + verifiedOpexCashOut + verifiedNonOrderOtherCashOut + unallocatedConfirmedOut;
  const booking2026NetVnd = booking2026InVnd - booking2026OutVnd;
  const confirmedCashIn = business2027CashIn + booking2026InVnd;
  const confirmedCashOut = business2027CashOut + booking2026OutVnd;
  const confirmedNetCashFlow = confirmedCashIn - confirmedCashOut;

  const metrics = perms.canViewFinancialColumns
    ? {
      ...rawMetrics,
      netCashFlow: perms.canSeeActualPaid ? confirmedNetCashFlow : rawMetrics.netCashFlow
    }
    : {
      totalReceivable: rawMetrics.totalReceivable,
      actualReceived: rawMetrics.actualReceived,
      remainingReceivable: rawMetrics.remainingReceivable,
      incompleteNetOrdersCount: rawMetrics.incompleteNetOrdersCount,
      orderProfitOperational: null,
      netCashFlow: null,
      accountingGrossProfit: null,
      vatConfigured: rawMetrics.vatConfigured,
      vatAmountEstimated: null
    };

  const confirmedCashFlow = (perms.canViewFinancialColumns && perms.canSeeActualPaid)
    ? {
      actualReceived: confirmedCashIn,
      confirmedCashIn,
      orderActualReceived: verifiedOrderCashIn,
      nonOrderReceiptTotal: verifiedNonOrderCashIn,
      unallocatedConfirmedIn,
      unallocatedConfirmedInCount,
      unallocatedConfirmedInAmount: unallocatedConfirmedIn,
      actualPaid: confirmedCashOut,
      confirmedCashOut,
      orderActualPaid: verifiedOrderCashOut,
      operatingExpensePaid: verifiedOpexCashOut,
      nonOrderPaymentTotal: verifiedNonOrderOtherCashOut,
      unallocatedConfirmedOut,
      unallocatedConfirmedOutCount,
      unallocatedConfirmedOutAmount: unallocatedConfirmedOut,
      booking2026InVnd,
      booking2026OutVnd,
      booking2026NetVnd,
      booking2026Count,
      business2027CashIn,
      business2027CashOut,
      netCashFlow: confirmedNetCashFlow,
      fundAccountGroup,
      fundAccountGroupLabel: FUND_GROUP_VI_LABELS[fundAccountGroup] || fundAccountGroup,
      dateBasis: 'statement_tx_date',
      verifiedVouchersCount: verifiedBankVouchers.length,
      byFundAccountGroup: verifiedCashflowBySource,
      unallocatedConfirmedCount,
      unallocatedConfirmedNetAmount: unallocatedConfirmedIn - unallocatedConfirmedOut,
      unallocatedConfirmedAmount: unallocatedConfirmedIn - unallocatedConfirmedOut,
      excludedFundTransferCount,
      excludedFundTransferTotal,
      excludedPendingReceiptCount,
      excludedUnverifiedBankCashCount,
      excludedTestDataCount: excludedTestVouchersCount + excludedTestBankTxCount
    }
    : {
      actualReceived: verifiedOrderCashIn,
      confirmedCashIn: verifiedOrderCashIn,
      netCashFlow: null,
      fundAccountGroup,
      dateBasis: 'statement_tx_date',
      unallocatedConfirmedIn: 0,
      unallocatedConfirmedInCount: 0,
      unallocatedConfirmedInAmount: 0,
      unallocatedConfirmedOut: 0,
      unallocatedConfirmedOutCount: 0,
      unallocatedConfirmedOutAmount: 0,
      unallocatedConfirmedCount: 0,
      unallocatedConfirmedNetAmount: 0,
      unallocatedConfirmedAmount: 0,
      excludedFundTransferCount: 0,
      excludedPendingReceiptCount: 0
    };

  const businessDebt = {
    customerReceivableVnd: customerDebtReceivableVnd,
    supplierPayableVnd: perms.canViewFinancialColumns ? supplierDebtPayableVnd : null,
    ordersCount: debtOrdersCount,
    filteredByFundAccountGroup: false,
    fundAccountGroupApplied: 'ALL_ORDERS_SCOPE',
    debtScopeNote
  };

  const businessPnl = perms.canViewFinancialColumns
    ? {
      totalReceivable: rawMetrics.totalReceivable,
      totalPayable: rawMetrics.totalPayable,
      verifiedOrderProfit: rawMetrics.orderProfitOperational,
      orderProfitOperational: rawMetrics.orderProfitOperational,
      incompleteNetOrdersCount: rawMetrics.incompleteNetOrdersCount,
      operatingExpenseTotal: rawMetrics.operatingExpenseTotal,
      operatingExpensesByGroup: OPEX_GROUP_ORDER.map((grp) => ({
        group: grp,
        label: OPEX_GROUP_LABELS[grp],
        amount: Number(rawMetrics.operatingExpensesByGroup?.[grp] || 0)
      })),
      profitAfterOperatingExpenses: rawMetrics.profitAfterOperatingExpenses,
      revenueAdjustments: rawMetrics.revenueAdjustments,
      costAdjustments: rawMetrics.costAdjustments,
      vatConfigured: rawMetrics.vatConfigured,
      vatMethod: rawMetrics.vatMethod,
      vatAmountEstimated: rawMetrics.vatAmountEstimated,
      accountingGrossProfit: rawMetrics.accountingGrossProfit
    }
    : {
      totalReceivable: rawMetrics.totalReceivable,
      verifiedOrderProfit: null,
      orderProfitOperational: null,
      incompleteNetOrdersCount: rawMetrics.incompleteNetOrdersCount,
      operatingExpenseTotal: null,
      operatingExpensesByGroup: [],
      profitAfterOperatingExpenses: null,
      vatConfigured: rawMetrics.vatConfigured,
      accountingGrossProfit: null
    };

  const accountGroupBreakdown = (perms.canViewFinancialColumns && perms.canSeeActualPaid)
    ? buildAccountGroupBreakdown(filteredVouchers)
    : null;

  const testDataRecords = [];
  if (canToggleTestData && includeTestData) {
    for (const o of allEnvOrderByCode.values()) {
      if (isRecordTestData(o) && testDataRecords.length < 100) {
        testDataRecords.push({
          recordType: 'order',
          id: o.orderCode,
          orderCode: o.orderCode,
          label: sanitizeOpsText(o.guestRepName || o.primaryServiceName || o.orderCode, 80),
          amountVnd: Math.max(0, Math.round(Number(o.totalReceivable) || 0)),
          dateIso: toVnIsoDate(o.checkIn || o.bookedDate || o.createdAt || ''),
          branchCode: formatCanonicalBranchCode(o.branchCode || o.branch || ''),
          isTestData: true
        });
      }
    }
    for (const row of voucherRows) {
      const vd = row?.data || {};
      const vEnv = vd.dataEnv === 'live' ? 'live' : 'pilot';
      if (vEnv !== targetEnv || !isRecordTestData(vd)) continue;
      if (testDataRecords.length >= 100) break;
      const vid = String(vd.voucherNo || vd.voucherId || row.id || '').trim();
      testDataRecords.push({
        recordType: 'voucher',
        id: vid,
        voucherNo: vid,
        orderCode: String(vd.orderCode || '').trim().toUpperCase(),
        voucherType: normalizeVoucherType(vd.voucherType),
        fundAccountGroup: resolveRealFundSourceKey(vd),
        amountVnd: Math.max(0, Math.round(Number(vd.amount) || 0)),
        dateIso: resolveStatementTxDateIso(vd) || toVnIsoDate(vd.voucherDate || vd.createdAt || ''),
        isTestData: true
      });
    }
  }

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    scope: clamped.scope,
    permissions: perms,
    period,
    fundAccountGroup,
    supportedFundAccountGroups: [...FUND_ACCOUNT_GROUP_FILTER_VALUES],
    dataTruncatedWarning,
    truncatedCollections,
    queryLimit: DASHBOARD_QUERY_LIMIT,
    debtScopeNote,
    canToggleTestData,
    includeTestData,
    testDataMode,
    testDataRecords,
    filters: {
      branch: clamped.branchFilter,
      salesEmail: clamped.salesEmailFilter,
      fundAccountGroup,
      includeTestData,
      testDataMode
    },
    counts: {
      totalOrders: filteredOrders.length,
      activeOrders: activeOrdersCount,
      lockedOrders: lockedOrdersCount,
      vouchersCount: filteredVouchers.length,
      verifiedBankVouchersCount: verifiedBankVouchers.length,
      excludedFundTransferCount,
      excludedPendingReceiptCount,
      excludedUnverifiedBankCashCount,
      excludedTestOrdersCount,
      excludedTestVouchersCount,
      excludedTestBankTxCount
    },
    orderProfitOperational: metrics.orderProfitOperational,
    netCashFlow: metrics.netCashFlow,
    accountingGrossProfit: metrics.accountingGrossProfit,
    metrics,
    confirmedCashFlow,
    businessDebt,
    businessPnl,
    accountGroupBreakdown,
    cancelledOrdersSummary,
    closureStatus,
    carryForwardAdjustments,
    expenseCategories: configuredCats,
    expenseBreakdown,
    alerts: {
      debtAlertThresholdVnd: debtThreshold,
      incompleteNetOrdersCount: missingNetOrders.length,
      missingNetOrders: missingNetOrders.slice(0, 50),
      debtWarningOrdersCount: debtWarningOrders.length,
      debtWarningOrders: debtWarningOrders.slice(0, 50),
      unresolvedLoyaltyOrdersCount: unresolvedLoyaltyOrders.length,
      unresolvedLoyaltyOrders: unresolvedLoyaltyOrders.slice(0, 50)
    }
  }, 200, corsHeaders);
}

async function handleHotelRoomNights(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const clamped = resolveClampedFilters(actor, body);

  const yearFilter = String(body?.yearFilter ?? body?.year ?? '').trim();
  let monthFilter = String(body?.monthFilter ?? '').trim();
  if (!monthFilter && body?.month) {
    const rawM = String(body.month).trim();
    if (/^\d{4}-\d{2}$/.test(rawM)) {
      monthFilter = rawM;
    } else if (/^\d{1,2}$/.test(rawM) && /^\d{4}$/.test(yearFilter)) {
      monthFilter = `${yearFilter}-${String(Number(rawM)).padStart(2, '0')}`;
    }
  }

  const [orderRows, itemRows] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher, 8, 500),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, fetcher, 8, 500)
  ]);

  const filteredOrders = [];
  for (const row of orderRows) {
    const d = row?.data || {};
    const orderCode = String(d.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const order = { ...d, orderCode, dataEnv: recEnv };
    if (!matchesActorAndFilters(actor, order, clamped)) continue;
    filteredOrders.push(order);
  }

  const itemsByOrder = collectItemsByOrder(itemRows);
  for (const ord of filteredOrders) {
    if (!itemsByOrder.has(ord.orderCode) && Array.isArray(ord.items) && ord.items.length > 0) {
      itemsByOrder.set(ord.orderCode, ord.items);
    }
  }
  const missingItemOrders = filteredOrders.filter(
    (o) => !isOrderExcludedFromReporting(o)
      && String(o.status || '').trim().toLowerCase() !== 'draft'
      && o.isDraft !== true
      && !(itemsByOrder.get(o.orderCode)?.length > 0)
  );
  if (missingItemOrders.length > 0) {
    const extraItems = await batchLoadReportItemsForOrders(env, saToken, missingItemOrders, fetcher);
    for (const [oc, its] of extraItems.entries()) {
      if (its && its.length > 0) itemsByOrder.set(oc, its);
    }
  }
  const { activeReportingOrders, cancelledOrdersSummary } = buildReportingDataset(
    filteredOrders,
    itemsByOrder,
    canActorSeeActualPaid(actor)
  );
  const asOfDate = normalizeIsoDate(body?.asOfDate || '') || getVnDateParts().isoDate;
  const aggregated = aggregateHotelRoomNightsByMonth(activeReportingOrders, itemsByOrder, {
    yearFilter,
    monthFilter,
    asOfDate
  });

  const totalSoldRoomNights = Number(aggregated.totalSoldRoomNights ?? aggregated.totalRoomNights)
    || aggregated.rows.reduce((sum, r) => sum + (Number(r.soldRoomNights ?? r.totalRoomNights) || 0), 0);
  const totalStayedRoomNights = Number(aggregated.totalStayedRoomNights)
    || aggregated.rows.reduce((sum, r) => sum + (Number(r.stayedRoomNights) || 0), 0);

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    scope: clamped.scope,
    asOfDate: aggregated.asOfDate || asOfDate,
    countingRule: aggregated.countingRule || 'IMMEDIATE_ON_VALID_SAVE_NO_WAIT_CODE_CO_PAYMENT',
    filters: {
      yearFilter,
      monthFilter,
      branch: clamped.branchFilter,
      salesEmail: clamped.salesEmailFilter
    },
    rows: aggregated.rows,
    months: aggregated.months,
    monthTotals: aggregated.monthTotals,
    soldMonthTotals: aggregated.soldMonthTotals || aggregated.monthTotals,
    stayedMonthTotals: aggregated.stayedMonthTotals || {},
    totalRoomNights: totalSoldRoomNights,
    totalSoldRoomNights,
    totalStayedRoomNights,
    totalActualStayedNights: totalStayedRoomNights,
    cancelledOrdersSummary
  }, 200, corsHeaders);
}

async function handleExcelExportData(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const clamped = resolveClampedFilters(actor, body);
  const perms = resolveFinancialPermissions(actor);
  const period = parsePeriodFilter(body);
  const finCfg = config.financeLiveConfig || {};

  const reads = [
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, fetcher)
  ];
  if (perms.canViewFinancialColumns) {
    reads.push(listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher));
  }
  const [orderRows, itemRows, voucherRows = []] = await Promise.all(reads);

  const filteredOrders = [];
  for (const row of orderRows) {
    const d = row?.data || {};
    const orderCode = String(d.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const order = { ...d, orderCode, dataEnv: recEnv };
    if (isPureBooking2026Record(order)) continue;
    if (!matchesActorAndFilters(actor, order, clamped)) continue;
    const refDate = normalizeIsoDate(order.checkIn || order.createdAt || '');
    if (!matchesPeriod(refDate, period)) continue;
    filteredOrders.push(order);
  }

  filteredOrders.sort((a, b) => String(b.checkIn || b.createdAt || '').localeCompare(String(a.checkIn || a.createdAt || '')));

  // Sheet 1: Orders (strictly omitting totalNet / orderProfit / commission for Sales without financial permissions)
  const makeCol = (key, title, opts = {}) => {
    const safeTitle = sanitizeExcelCellValue(title);
    return { key, header: safeTitle, label: safeTitle, ...opts };
  };

  const orderColumns = [
    makeCol('orderCode', 'Ma don', { width: 16 }),
    makeCol('orderType', 'Loai don', { width: 14 }),
    makeCol('status', 'Trang thai', { width: 16 }),
    makeCol('createdAt', 'Ngay tao', { width: 14 }),
    makeCol('checkIn', 'Check-in', { width: 14 }),
    makeCol('checkOut', 'Check-out', { width: 14 }),
    makeCol('guestRepName', 'Khach dai dien', { width: 24 }),
    makeCol('guestPhone', 'So dien thoai', { width: 16 }),
    makeCol('ctvName', 'CTV', { width: 20 }),
    makeCol('salesName', 'Sales phu trach', { width: 20 }),
    makeCol('salesEmail', 'Email Sales', { width: 26 }),
    makeCol('branch', 'Chi nhanh', { width: 16 }),
    makeCol('primaryServiceName', 'Dich vu chinh', { width: 28 }),
    makeCol('primarySupplierCodeRef', 'Code NCC', { width: 16 }),
    makeCol('totalRooms', 'So phong', { type: 'number', width: 12 }),
    makeCol('totalRoomNights', 'Room night', { type: 'number', width: 12 }),
    makeCol('totalReceivable', 'Tong phai thu', { type: 'number', width: 18 }),
    makeCol('actualReceived', 'Thuc thu', { type: 'number', width: 18 }),
    makeCol('remainingReceivable', 'Con phai thu', { type: 'number', width: 18 }),
    makeCol('needsInvoice', 'Can hoa don', { width: 14 }),
    makeCol('invoiceStatus', 'Trang thai hoa don', { width: 16 }),
    makeCol('isLocked', 'Da khoa so', { width: 14 })
  ];

  if (perms.canViewFinancialColumns && perms.canViewNet && perms.canViewCommission) {
    orderColumns.push(
      makeCol('totalNet', 'Tong chi phi NET', { type: 'number', width: 18, requiresFinance: true, requiresNet: true }),
      makeCol('totalPayable', 'Phai tra NCC', { type: 'number', width: 18, requiresFinance: true, requiresNet: true }),
      ...(perms.canSeeActualPaid ? [makeCol('actualPaid', 'Thuc chi NCC', { type: 'number', width: 18, requiresFinance: true, requiresActualPaid: true })] : []),
      makeCol('orderProfit', 'Lai don hang', { type: 'number', width: 18, requiresFinance: true, requiresNet: true }),
      makeCol('netMissingCount', 'Dong thieu NET', { type: 'number', width: 14, requiresFinance: true, requiresNet: true }),
      makeCol('commission', 'Hoa hong Sales', { type: 'number', width: 18, requiresFinance: true, requiresCommission: true }),
      makeCol('companyRetainedAmount', 'Cong ty giu lai', { type: 'number', width: 18, requiresFinance: true, requiresCommission: true })
    );
  }

  const itemsByOrder = collectItemsByOrder(itemRows);
  for (const ord of filteredOrders) {
    if (!itemsByOrder.has(ord.orderCode) && Array.isArray(ord.items) && ord.items.length > 0) {
      itemsByOrder.set(ord.orderCode, ord.items);
    }
  }
  const suspectExcelOrders = filteredOrders.filter(
    (o) => isSuspectStaleZeroNetOrder(o) && !(itemsByOrder.get(o.orderCode)?.length > 0)
  );
  if (suspectExcelOrders.length > 0) {
    const extraItems = await batchLoadReportItemsForOrders(env, saToken, suspectExcelOrders, fetcher);
    for (const [oc, its] of extraItems.entries()) {
      if (its && its.length > 0) itemsByOrder.set(oc, its);
    }
  }
  const reconciledOrders = filteredOrders.map((o) => reconcileOrderForExportOrReport(o, itemsByOrder.get(o.orderCode) || []));

  const orderExportRows = reconciledOrders.map((o) => {
    const tr = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    const ar = Math.max(0, Math.round(Number(o.actualReceived) || 0));
    const baseRow = {
      orderCode: sanitizeExcelCellValue(o.orderCode || ''),
      orderType: sanitizeExcelCellValue(o.orderType || ''),
      status: sanitizeExcelCellValue(o.status || ''),
      createdAt: sanitizeExcelCellValue(String(o.createdAt || '').slice(0, 10)),
      checkIn: sanitizeExcelCellValue(o.checkIn || ''),
      checkOut: sanitizeExcelCellValue(o.checkOut || ''),
      guestRepName: sanitizeExcelCellValue(o.guestRepName || ''),
      guestPhone: sanitizeExcelCellValue(o.guestPhone || ''),
      ctvName: sanitizeExcelCellValue(o.ctvName || ''),
      salesName: sanitizeExcelCellValue(o.salesName || ''),
      salesEmail: sanitizeExcelCellValue(o.salesEmail || ''),
      branch: sanitizeExcelCellValue(o.branch || ''),
      primaryServiceName: sanitizeExcelCellValue(o.primaryServiceName || ''),
      primarySupplierCodeRef: sanitizeExcelCellValue(o.primarySupplierCodeRef || ''),
      totalRooms: Math.max(0, Number(o.totalRooms) || 0),
      totalRoomNights: Math.max(0, Number(o.totalRoomNights) || 0),
      totalReceivable: tr,
      actualReceived: ar,
      remainingReceivable: Math.max(0, tr - ar),
      needsInvoice: sanitizeExcelCellValue(o.needsInvoice === true ? 'Co' : 'Khong'),
      invoiceStatus: sanitizeExcelCellValue(o.invoiceStatus || ''),
      isLocked: sanitizeExcelCellValue(o.isLocked === true ? 'Da khoa' : 'Dang mo')
    };

    if (perms.canViewFinancialColumns && perms.canViewNet && perms.canViewCommission) {
      const comm = computeCommissionForOrder(o, finCfg);
      baseRow.totalNet = Math.max(0, Math.round(Number(o.totalNet) || 0));
      baseRow.totalPayable = Math.max(0, Math.round(Number(o.totalPayable ?? o.totalNet) || 0));
      if (perms.canSeeActualPaid) {
        baseRow.actualPaid = Math.max(0, Math.round(Number(o.actualPaid) || 0));
      }
      baseRow.orderProfit = o.orderProfit !== null && o.orderProfit !== undefined
        ? Math.round(Number(o.orderProfit) || 0)
        : '';
      baseRow.netMissingCount = Math.max(0, Number(o.netMissingCount) || 0);
      baseRow.commission = comm.salesCommissionAmount !== null ? comm.salesCommissionAmount : '';
      baseRow.companyRetainedAmount = comm.companyRetainedAmount !== null ? comm.companyRetainedAmount : '';
    }
    return baseRow;
  });

  // Sheet 2: Hotel Room-Nights by actual stayed month
  const { activeReportingOrders: activeExcelOrders, cancelledOrdersSummary } = buildReportingDataset(
    reconciledOrders,
    itemsByOrder,
    perms.canSeeActualPaid
  );
  const yearFilter = period.year ? String(period.year) : '';
  const monthFilter = period.periodType === 'month' && period.year && period.month
    ? `${period.year}-${String(period.month).padStart(2, '0')}`
    : '';
  const rnAgg = aggregateHotelRoomNightsByMonth(activeExcelOrders, itemsByOrder, { yearFilter, monthFilter });

  const rnColumns = [
    makeCol('supplierCode', 'Ma NCC', { width: 16 }),
    makeCol('supplierName', 'Ten khach san', { width: 30 }),
    ...rnAgg.months.map((ym) => makeCol(ym, ym, { type: 'number', width: 12 })),
    makeCol('totalRoomNights', 'So dem da ban', { type: 'number', width: 16 }),
    makeCol('stayedRoomNights', 'So dem thuc o', { type: 'number', width: 16 })
  ];
  const rnRows = rnAgg.rows.map((r) => {
    const out = {
      supplierCode: sanitizeExcelCellValue(r.supplierCode || ''),
      supplierName: sanitizeExcelCellValue(r.supplierName || '')
    };
    for (const ym of rnAgg.months) {
      out[ym] = Number(r.byMonth?.[ym] || 0);
    }
    out.totalRoomNights = Number(r.soldRoomNights ?? r.totalRoomNights ?? 0);
    out.stayedRoomNights = Number(r.stayedRoomNights ?? r.actualStayedNights ?? 0);
    return out;
  });

  const sheets = [
    {
      name: 'DonHang',
      columns: orderColumns,
      rows: orderExportRows
    },
    {
      name: 'SanLuongKhachSan',
      columns: rnColumns,
      rows: rnRows
    }
  ];

  // Sheet 3: Finance Summary & Vouchers (ONLY when canViewFinancialColumns === true)
  if (perms.canViewFinancialColumns) {
    const orderCodeSet = new Set(filteredOrders.map((o) => o.orderCode));
    const filteredVouchers = [];
    for (const row of voucherRows) {
      const d = row?.data || {};
      const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
      if (recEnv !== targetEnv || d.status === 'voided' || d.status === 'cancelled' || d.status === 'classified_booking_2026' || d.isDeleted === true) continue;
      if (isPureBooking2026Record(d)) continue;
      if (isFundTransferVoucher(d) || isPendingReceiptVoucher(d)) continue;
      const vt = normalizeVoucherType(d.voucherType);
      const linkedOrder = String(d.orderCode || '').trim().toUpperCase();
      const inScope = linkedOrder ? orderCodeSet.has(linkedOrder) : matchesActorAndFilters(actor, d, clamped);
      if (!inScope) continue;
      if (vt === VOUCHER_TYPES.PAYMENT) {
        if (!isVerifiedBankCashVoucher(d)) continue;
        const evs = resolveVerifiedPaymentOutflowEvents(d).filter((ev) => matchesPeriod(ev.statementDate, period));
        const rawPaidAmt = evs.reduce((s, ev) => s + ev.amountVnd, 0);
        const paidAmt = Math.max(0, rawPaidAmt - getBooking2026SliceVnd(d, rawPaidAmt));
        if (paidAmt <= 0) continue;
        filteredVouchers.push({ voucherId: d.voucherId || row.id, ...d, amount: paidAmt, actualPaidVnd: paidAmt, signedAmount: -paidAmt });
        continue;
      }
      if (vt === VOUCHER_TYPES.RECEIPT && !isVerifiedCashVoucher(d)) continue;
      const refDate = resolveStatementTxDateIso(d) || toVnIsoDate(d.voucherDate || d.createdAt || '');
      if (!matchesPeriod(refDate, period)) continue;
      const rawAmt = Math.max(0, Math.round(Number(d.amount) || 0));
      const b26Slice = getBooking2026SliceVnd(d, rawAmt);
      if (b26Slice > 0) {
        const bizAmt = Math.max(0, rawAmt - b26Slice);
        if (bizAmt <= 0) continue;
        filteredVouchers.push({ voucherId: d.voucherId || row.id, ...d, amount: bizAmt, signedAmount: bizAmt });
      } else {
        filteredVouchers.push({ voucherId: d.voucherId || row.id, ...d });
      }
    }

    const finMetrics = computeThreeFinancialMetrics(activeExcelOrders, filteredVouchers, finCfg);
    sheets.push({
      name: 'TongHopTaiChinh',
      columns: [
        makeCol('metric', 'Chi tieu', { width: 32, requiresFinance: true }),
        makeCol('value', 'Gia tri (VND)', { type: 'number', width: 20, requiresFinance: true }),
        makeCol('note', 'Ghi chu', { width: 32, requiresFinance: true })
      ],
      rows: [
        {
          metric: sanitizeExcelCellValue('Tong phai thu'),
          value: finMetrics.totalReceivable,
          note: sanitizeExcelCellValue('Don khong huy')
        },
        {
          metric: sanitizeExcelCellValue('Thuc thu'),
          value: finMetrics.actualReceived,
          note: sanitizeExcelCellValue('Theo phieu thu / doi soat')
        },
        {
          metric: sanitizeExcelCellValue('Thuc chi'),
          value: finMetrics.actualPaid,
          note: sanitizeExcelCellValue('Theo phieu chi NCC')
        },
        {
          metric: sanitizeExcelCellValue('Lai don hang (van hanh)'),
          value: finMetrics.orderProfitOperational,
          note: sanitizeExcelCellValue(`Bo qua ${finMetrics.incompleteNetOrdersCount} don thieu NET`)
        },
        {
          metric: sanitizeExcelCellValue('Dong tien rong'),
          value: finMetrics.netCashFlow,
          note: sanitizeExcelCellValue('Thuc thu tru thuc chi')
        },
        {
          metric: sanitizeExcelCellValue('Lai gop ke toan (chuan VAT & ADJ)'),
          value: finMetrics.accountingGrossProfit !== null ? finMetrics.accountingGrossProfit : '',
          note: sanitizeExcelCellValue(finMetrics.vatConfigured ? `VAT ${finMetrics.vatMethod}` : 'Chua cau hinh quy tac VAT')
        }
      ]
    });
  }

  const scopeTag = clamped.scope === 'company' ? 'ToanCongTy' : (clamped.scope === 'branch' ? 'ChiNhanh' : 'CaNhan');
  const periodTag = String(period.label || 'all').replace(/[^a-zA-Z0-9_-]/g, '');
  const fileName = sanitizeExcelCellValue(`TimesTravel_BaoCao_${scopeTag}_${periodTag}_${targetEnv}.xlsx`, 120);

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    scope: clamped.scope,
    permissions: perms,
    fileName,
    sheets,
    cancelledOrdersSummary
  }, 200, corsHeaders);
}

function normalizeYm(raw) {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  return getVnDateParts().ym;
}

function buildStaffLookups(staffRows = []) {
  const byEmail = new Map();
  const byId = new Map();
  const list = [];
  for (const row of staffRows) {
    const d = row?.data || {};
    const staffId = sanitizeOpsText(d.staffId || row.id || '', 16).toUpperCase();
    const email = String(d.email || d.staffEmail || '').trim().toLowerCase();
    const name = sanitizeOpsText(d.fullName || d.name || d.displayName || email.split('@')[0] || staffId, 80);
    const branchCode = formatCanonicalBranchCode(d.branchCode || d.branch || '') || 'VPĐN';
    const active = d.active !== false && d.status !== 'inactive' && d.status !== 'resigned';
    const rec = {
      staffId,
      staffName: name,
      staffEmail: email,
      branchCode,
      staffRole: String(d.staffRole || d.role || 'sales').toLowerCase(),
      active
    };
    if (staffId) byId.set(staffId, rec);
    if (email) byEmail.set(email, rec);
    list.push(rec);
  }
  list.sort((a, b) => String(a.staffId || a.staffName).localeCompare(String(b.staffId || b.staffName)));
  return { byEmail, byId, list };
}

const DEFAULT_KPI_SHEET_ID = '1LmMi5qyHJkoZUDf1hsTeUXoEObHyZfpjHT3XgjrSzj0';
const KPI_SHEET_READ_RANGE = "'KPI giao theo tháng'!A1:D1000";
const KPI_BG_SYNC_TTL_MS = 30 * 60 * 1000;
const KPI_BG_SYNC_ERROR_COOLDOWN_MS = 10 * 60 * 1000;

function extractKpiTargetsArray(docData) {
  const raw = docData?.targets;
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    return Object.entries(raw).map(([sid, val]) => {
      const cleanSid = String(val?.staffId ?? sid ?? '').trim().toUpperCase();
      if (val && typeof val === 'object') {
        return { ...val, staffId: cleanSid };
      }
      return { staffId: cleanSid, kpiTargetVnd: val, targetProfitVnd: val };
    });
  }
  return [];
}

function normalizeKpiTargetsToMap(rawTargets, fallbackYm = '') {
  const out = {};
  const entries = Array.isArray(rawTargets)
    ? rawTargets.map((item) => [String(item?.staffId ?? '').trim().toUpperCase(), item])
    : (rawTargets && typeof rawTargets === 'object'
      ? Object.entries(rawTargets).map(([k, v]) => [String(v?.staffId ?? k ?? '').trim().toUpperCase(), v])
      : []);

  for (const [sid, rawVal] of entries) {
    if (!sid) continue;
    const rec = rawVal && typeof rawVal === 'object' ? rawVal : { kpiTargetVnd: rawVal, targetProfitVnd: rawVal };
    const pickKpi = () => {
      if (rec.kpiTargetVnd !== undefined && rec.kpiTargetVnd !== null && String(rec.kpiTargetVnd).trim() !== '') return rec.kpiTargetVnd;
      if (rec.targetVnd !== undefined && rec.targetVnd !== null && String(rec.targetVnd).trim() !== '') return rec.targetVnd;
      if (rec.targetProfitVnd !== undefined && rec.targetProfitVnd !== null && String(rec.targetProfitVnd).trim() !== '') return rec.targetProfitVnd;
      if (Number(rec.targetProfit) > 0) return rec.targetProfit;
      if (Number(rec.targetRevenue) > 0) return rec.targetRevenue;
      return null;
    };
    const picked = pickKpi();
    const numKpi = picked !== null ? Number(String(picked).replace(/[.,\sđvnd]/gi, '')) : NaN;
    const kpiVal = Number.isFinite(numKpi) && numKpi > 0 ? Math.round(numKpi) : null;
    const rawOrders = rec.targetOrdersCount ?? rec.targetOrders;
    const hasOrders = rawOrders !== '' && rawOrders !== null && rawOrders !== undefined && Number.isFinite(Number(rawOrders));
    const targetOrdersCount = hasOrders ? Math.max(0, Math.round(Number(rawOrders))) : null;
    if (kpiVal === null && targetOrdersCount === null) continue;
    const branchCode = formatCanonicalBranchCode(rec.branchCode || rec.branch || '') || sanitizeOpsText(rec.branchCode || '', 24).toUpperCase();
    const resolvedYm = String(rec.periodYm || rec.ym || fallbackYm || '').trim();
    const compositeKey = buildKpiCompositeKey(sid, branchCode);
    const hasBaseline = Object.prototype.hasOwnProperty.call(rec, 'lastSyncedSheetTargetVnd');
    const rawBaseline = hasBaseline ? Number(rec.lastSyncedSheetTargetVnd) : NaN;
    const baselineVal = hasBaseline
      ? (rec.lastSyncedSheetTargetVnd === null || rec.lastSyncedSheetTargetVnd === '' ? null : (Number.isFinite(rawBaseline) && rawBaseline > 0 ? Math.round(rawBaseline) : null))
      : undefined;
    out[sid] = {
      ym: resolvedYm,
      periodYm: resolvedYm,
      staffId: sid,
      staffName: sanitizeOpsText(rec.staffName || '', 80),
      staffEmail: sanitizeOpsText(rec.staffEmail || '', 120).toLowerCase(),
      branchCode,
      branch: sanitizeOpsText(rec.branch || branchCode || '', 40),
      compositeKey,
      kpiTargetVnd: kpiVal,
      targetVnd: kpiVal,
      targetProfitVnd: kpiVal,
      hasKpi: kpiVal !== null && kpiVal > 0,
      kpiStatusLabel: kpiVal !== null && kpiVal > 0 ? 'Đã giao KPI' : 'Chưa giao KPI',
      targetOrdersCount,
      manualOverride: rec.manualOverride === true,
      editedByFounder: rec.editedByFounder === true,
      ...(hasBaseline ? { lastSyncedSheetTargetVnd: baselineVal } : {}),
      ...(rec.lastSyncedSheetAt ? { lastSyncedSheetAt: sanitizeOpsText(rec.lastSyncedSheetAt, 40) } : {}),
      ...(rec.sheetSyncState ? { sheetSyncState: sanitizeOpsText(rec.sheetSyncState, 32) } : {}),
      ...(rec.sourceRowNumber ? { sourceRowNumber: Number(rec.sourceRowNumber) || null } : {}),
      ...(rec.rowExistsOnSheet !== undefined ? { rowExistsOnSheet: rec.rowExistsOnSheet === true } : {}),
      ...(Object.prototype.hasOwnProperty.call(rec, 'conflictSheetTargetVnd') ? { conflictSheetTargetVnd: rec.conflictSheetTargetVnd } : {}),
      source: sanitizeOpsText(rec.source || '', 48),
      sourceSheetId: sanitizeOpsText(rec.sourceSheetId || '', 80),
      sourceGid: sanitizeOpsText(rec.sourceGid || '', 32),
      updatedAt: sanitizeOpsText(rec.updatedAt || '', 40),
      updatedBy: sanitizeOpsText(rec.updatedBy || '', 120),
      note: sanitizeOpsText(rec.note || '', 200)
    };
  }
  return out;
}

function normalizeKpiTargetsByCompositeKey(docData, fallbackYm = '') {
  const out = {};
  const addEntry = (rawKey, rawVal) => {
    if (!rawVal || typeof rawVal !== 'object') return;
    const sid = sanitizeOpsText(rawVal.staffId || String(rawKey || '').split('__')[0] || '', 32).toUpperCase();
    if (!sid) return;
    const rawBr = rawVal.branchCode || rawVal.branch || (String(rawKey || '').includes('__') ? String(rawKey).split('__')[1] : '');
    const branchCode = rawBr === 'ALL'
      ? ''
      : (formatCanonicalBranchCode(rawBr) || sanitizeOpsText(rawBr, 24).toUpperCase());
    const compositeKey = buildKpiCompositeKey(sid, branchCode);
    if (!compositeKey) return;
    const picked = rawVal.kpiTargetVnd !== undefined
      ? rawVal.kpiTargetVnd
      : (rawVal.targetVnd !== undefined ? rawVal.targetVnd : rawVal.targetProfitVnd);
    const numKpi = (picked !== null && picked !== undefined && String(picked).trim() !== '')
      ? Number(String(picked).replace(/[.,\sđvnd]/gi, ''))
      : NaN;
    const kpiVal = Number.isFinite(numKpi) && numKpi > 0 ? Math.round(numKpi) : null;
    const resolvedYm = String(rawVal.periodYm || rawVal.ym || fallbackYm || '').trim();
    const hasBaseline = Object.prototype.hasOwnProperty.call(rawVal, 'lastSyncedSheetTargetVnd');
    const rawBaseline = hasBaseline ? Number(rawVal.lastSyncedSheetTargetVnd) : NaN;
    const baselineVal = hasBaseline
      ? (rawVal.lastSyncedSheetTargetVnd === null || rawVal.lastSyncedSheetTargetVnd === '' ? null : (Number.isFinite(rawBaseline) && rawBaseline > 0 ? Math.round(rawBaseline) : null))
      : undefined;
    out[compositeKey] = {
      ym: resolvedYm,
      periodYm: resolvedYm,
      staffId: sid,
      staffName: sanitizeOpsText(rawVal.staffName || '', 80),
      staffEmail: sanitizeOpsText(rawVal.staffEmail || '', 120).toLowerCase(),
      branchCode,
      branch: sanitizeOpsText(rawVal.branch || branchCode || '', 40),
      compositeKey,
      kpiTargetVnd: kpiVal,
      targetVnd: kpiVal,
      targetProfitVnd: kpiVal,
      hasKpi: kpiVal !== null && kpiVal > 0,
      kpiStatusLabel: kpiVal !== null && kpiVal > 0 ? 'Đã giao KPI' : 'Chưa giao KPI',
      targetOrdersCount: rawVal.targetOrdersCount ?? null,
      manualOverride: rawVal.manualOverride === true,
      editedByFounder: rawVal.editedByFounder === true,
      ...(hasBaseline ? { lastSyncedSheetTargetVnd: baselineVal } : {}),
      ...(rawVal.lastSyncedSheetAt ? { lastSyncedSheetAt: sanitizeOpsText(rawVal.lastSyncedSheetAt, 40) } : {}),
      ...(rawVal.sheetSyncState ? { sheetSyncState: sanitizeOpsText(rawVal.sheetSyncState, 32) } : {}),
      ...(rawVal.sourceRowNumber ? { sourceRowNumber: Number(rawVal.sourceRowNumber) || null } : {}),
      ...(rawVal.rowExistsOnSheet !== undefined ? { rowExistsOnSheet: rawVal.rowExistsOnSheet === true } : {}),
      ...(Object.prototype.hasOwnProperty.call(rawVal, 'conflictSheetTargetVnd') ? { conflictSheetTargetVnd: rawVal.conflictSheetTargetVnd } : {}),
      source: sanitizeOpsText(rawVal.source || '', 48),
      sourceSheetId: sanitizeOpsText(rawVal.sourceSheetId || '', 80),
      sourceGid: sanitizeOpsText(rawVal.sourceGid || '', 32),
      updatedAt: sanitizeOpsText(rawVal.updatedAt || '', 40),
      updatedBy: sanitizeOpsText(rawVal.updatedBy || '', 120),
      note: sanitizeOpsText(rawVal.note || '', 200)
    };
  };

  if (docData?.targetsByCompositeKey && typeof docData.targetsByCompositeKey === 'object') {
    for (const [k, v] of Object.entries(docData.targetsByCompositeKey)) {
      addEntry(k, v);
    }
  }
  const legacyMap = normalizeKpiTargetsToMap(docData?.targets, fallbackYm);
  for (const [sid, rec] of Object.entries(legacyMap)) {
    const ck = rec.compositeKey || buildKpiCompositeKey(sid, rec.branchCode);
    if (ck && !out[ck]) {
      out[ck] = { ...rec, compositeKey: ck };
    }
  }
  return out;
}

function extractPositiveTargetsMapFromComposite(targetsByCompositeKey = {}) {
  const out = {};
  for (const rec of Object.values(targetsByCompositeKey || {})) {
    if (!rec || typeof rec !== 'object' || !rec.staffId) continue;
    const hasPosKpi = rec.kpiTargetVnd !== null && rec.kpiTargetVnd !== undefined && Number(rec.kpiTargetVnd) > 0;
    const hasOrders = rec.targetOrdersCount !== null && rec.targetOrdersCount !== undefined;
    if (!hasPosKpi && !hasOrders) continue;
    out[rec.staffId] = rec;
  }
  return out;
}

function convertSheetSerialToYmIfNeeded(rawCell) {
  if (typeof rawCell === 'number' && Number.isFinite(rawCell) && rawCell >= 40000 && rawCell <= 65000) {
    const utcMs = Math.round((rawCell - 25569) * 86400000);
    const d = new Date(utcMs);
    if (Number.isFinite(d.getTime())) {
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    }
  }
  return rawCell;
}

async function readCashflowRow68LiveSheet({
  googleToken,
  fetcher,
  targetYear = 2027,
  valueRenderOption = 'FORMATTED_VALUE'
}) {
  const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(CASHFLOW_2026_2027_SHEET_ID)}?fields=sheets.properties(sheetId,title)`;
  const metaRes = await fetcher(metaUrl, {
    method: 'GET',
    headers: { Authorization: `Bearer ${googleToken}` }
  });
  if (!metaRes.ok) {
    return { ok: false, httpStatus: metaRes.status, errorCode: `CASHFLOW_META_${metaRes.status}` };
  }
  const metaJson = await metaRes.json().catch(() => ({}));
  const sheetList = Array.isArray(metaJson?.sheets) ? metaJson.sheets : [];
  const targetSheet = sheetList.find(
    (s) => String(s?.properties?.sheetId ?? '') === String(CASHFLOW_KPI_TAB_GID)
  );
  if (!targetSheet?.properties?.title) {
    return { ok: false, httpStatus: 404, errorCode: 'CASHFLOW_KPI_GID_NOT_FOUND' };
  }

  const tabTitle = String(targetSheet.properties.title);
  const safeTabPrefix = `'${tabTitle.replace(/'/g, "''")}'`;
  const readRange = `${safeTabPrefix}!${CASHFLOW_KPI_ROW68_READ_RANGE}`;
  const ayRange = `${safeTabPrefix}!${CASHFLOW_KPI_ROW68_CANONICAL_AY_RANGE}`;

  // M35.13: Prefer values:batchGet for 6 columns (A68:E2500 + AY68:AY2500), with safe fallback to single-range GET
  let rawValues = [];
  let rawAyValues = null;
  let usedBatchGet = false;

  const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(CASHFLOW_2026_2027_SHEET_ID)}/values:batchGet`
    + `?ranges=${encodeURIComponent(readRange)}&ranges=${encodeURIComponent(ayRange)}&valueRenderOption=${encodeURIComponent(valueRenderOption)}`;
  const batchRes = await fetcher(batchUrl, {
    method: 'GET',
    headers: { Authorization: `Bearer ${googleToken}` }
  });
  if (batchRes && batchRes.ok) {
    const batchJson = await batchRes.json().catch(() => ({}));
    if (Array.isArray(batchJson?.valueRanges)) {
      usedBatchGet = true;
      rawValues = Array.isArray(batchJson.valueRanges[0]?.values) ? batchJson.valueRanges[0].values : [];
      rawAyValues = Array.isArray(batchJson.valueRanges[1]?.values) ? batchJson.valueRanges[1].values : [];
    }
  }

  if (!usedBatchGet) {
    const readUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(CASHFLOW_2026_2027_SHEET_ID)}/values/${encodeURIComponent(readRange)}?valueRenderOption=${encodeURIComponent(valueRenderOption)}`;
    const res = await fetcher(readUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${googleToken}` }
    });
    if (!res.ok) {
      return { ok: false, httpStatus: res.status, errorCode: `CASHFLOW_READ_${res.status}`, tabTitle };
    }
    const valJson = await res.json().catch(() => ({}));
    rawValues = Array.isArray(valJson?.values) ? valJson.values : [];
  }

  const normalizedValues = rawValues.map((row) => {
    if (!Array.isArray(row) || row.length === 0) return row;
    const copy = [...row];
    copy[0] = convertSheetSerialToYmIfNeeded(copy[0]);
    return copy;
  });

  const parsed = parseCashflowKpiSheetRows(normalizedValues, {
    targetYear,
    headerHintRow: CASHFLOW_KPI_ROW68_HEADER_ROW,
    startRowNumber: CASHFLOW_KPI_ROW68_HEADER_ROW,
    sheetId: CASHFLOW_2026_2027_SHEET_ID,
    gid: CASHFLOW_KPI_TAB_GID,
    includeDec2026: true,
    canonicalStaffIdColValues: rawAyValues
  });

  return {
    ok: true,
    tabTitle,
    readRange,
    ayRange,
    usedBatchGet,
    rawValues,
    rawAyValues,
    parsed
  };
}

function isFounderManualKpiEntry(rec) {
  if (!rec || typeof rec !== 'object') return false;
  return Boolean(
    rec.manualOverride === true
    || rec.editedByFounder === true
    || String(rec.source || '').trim().toLowerCase() === 'founder_manual'
  );
}

export async function maybeRunLazyBackgroundKpiSync({
  env,
  saToken,
  targetEnv,
  requestedYm,
  initialKpiDoc,
  metaDoc,
  config,
  fetcher,
  sheetIdOverride = ''
}) {
  const useCashflow2027 = shouldUseCashflowKpiReadSource(requestedYm);
  const metaDocId = cleanOpsDocId(
    useCashflow2027 ? `kpi_bg_sync_meta_cf2027_${targetEnv}` : `kpi_bg_sync_meta_${targetEnv}`,
    64
  );
  const configuredLegacySheetId = String(env?.OPS_KPI_SHEET_ID || config?.financeLiveConfig?.kpiSheetId || DEFAULT_KPI_SHEET_ID).trim();
  const kpiSheetId = String(
    sheetIdOverride || (useCashflow2027 ? CASHFLOW_2026_2027_SHEET_ID : configuredLegacySheetId)
  ).trim();
  const bgSync = {
    attempted: false,
    status: 'skipped',
    source: useCashflow2027 ? 'cashflow_sheet_2026_2027' : 'legacy_kpi_sheet_2026',
    sheetId: kpiSheetId,
    gid: useCashflow2027 ? CASHFLOW_KPI_TAB_GID : '',
    readRange: useCashflow2027 ? CASHFLOW_KPI_ROW68_READ_RANGE : KPI_SHEET_READ_RANGE,
    canonicalAyRange: useCashflow2027 ? CASHFLOW_KPI_ROW68_CANONICAL_AY_RANGE : '',
    cacheVersion: useCashflow2027 ? CASHFLOW_KPI_CACHE_VERSION : '',
    syncedMonthsCount: 0,
    rejectedCount: 0,
    blockedLegacy2027Count: 0,
    skippedManualOverridesCount: 0,
    conflictsCount: 0,
    duplicateCompositeKeys: [],
    skippedByTtl: false,
    skippedByHash: false,
    skippedByCooldown: false
  };

  if (!kpiSheetId || !env?.FB_SA_CLIENT_EMAIL || !env?.FB_SA_PRIVATE_KEY) {
    bgSync.status = 'skipped_unconfigured';
    return { kpiDoc: initialKpiDoc, bgSync };
  }

  // Hard Write-Collision Guard: NEVER allow legacy sheet to overwrite >= 2027-01
  if (isLegacyKpiOverwriteBlocked(requestedYm, kpiSheetId, DEFAULT_KPI_SHEET_ID)) {
    bgSync.status = 'blocked_legacy_overwrite';
    bgSync.blockedByGuard = true;
    bgSync.blockedReason = 'LEGACY_KPI_OVERWRITE_BLOCKED';
    return { kpiDoc: initialKpiDoc, bgSync };
  }

  // Absolute Firewall: NEVER read from FORBIDDEN_PRICE_SHEET_ID
  if (await containsForbiddenPriceSheet(kpiSheetId)) {
    bgSync.status = 'blocked_forbidden_sheet';
    return { kpiDoc: initialKpiDoc, bgSync };
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const lastSuccessMs = Number(metaDoc?.lastSyncedAtMs) || Date.parse(metaDoc?.lastSyncedAt || '') || 0;
  const lastErrorMs = Number(metaDoc?.lastErrorAtMs) || Date.parse(metaDoc?.lastErrorAt || '') || 0;
  const needsDec2026AyCacheRefresh = useCashflow2027
    && requestedYm === '2026-12'
    && String(metaDoc?.cacheVersion || '') !== CASHFLOW_KPI_CACHE_VERSION;

  if (!needsDec2026AyCacheRefresh && lastSuccessMs > 0 && (nowMs - lastSuccessMs) < KPI_BG_SYNC_TTL_MS) {
    bgSync.status = 'skipped_ttl';
    bgSync.skippedByTtl = true;
    return { kpiDoc: initialKpiDoc, bgSync };
  }
  if (!needsDec2026AyCacheRefresh && lastErrorMs > 0 && (nowMs - lastErrorMs) < KPI_BG_SYNC_ERROR_COOLDOWN_MS) {
    bgSync.status = 'skipped_cooldown';
    bgSync.skippedByCooldown = true;
    return { kpiDoc: initialKpiDoc, bgSync };
  }

  bgSync.attempted = true;

  const recordSoftErrorCooldown = async (httpStatus, code) => {
    await fsPatchDoc(
      env,
      saToken,
      OPS_COLLECTIONS.SYSTEM_CONFIG,
      metaDocId,
      {
        metaId: metaDocId,
        dataEnv: targetEnv,
        sheetId: kpiSheetId,
        gid: useCashflow2027 ? CASHFLOW_KPI_TAB_GID : '',
        lastErrorAt: nowIso,
        lastErrorAtMs: nowMs,
        lastErrorStatus: Number(httpStatus) || 0,
        lastErrorCode: sanitizeOpsText(code || 'BG_SYNC_ERROR', 64),
        updatedAt: nowIso
      },
      null,
      fetcher
    ).catch(() => null);
  };

  try {
    const googleToken = await getGoogleSheetsDriveSaToken(env, fetcher);

    /* ---------- BRANCH 1: >= 2026-12 CASHFLOW 2026-2027 SHEET (gid=2026102601, A68:E2500 + AY68:AY2500) ---------- */
    if (useCashflow2027) {
      const targetYear = Math.max(2026, Number(String(requestedYm || '').slice(0, 4)) || 2027);
      const liveSheet = await readCashflowRow68LiveSheet({
        googleToken,
        fetcher,
        targetYear,
        valueRenderOption: 'FORMATTED_VALUE'
      });
      if (!liveSheet.ok) {
        await recordSoftErrorCooldown(liveSheet.httpStatus, liveSheet.errorCode);
        bgSync.status = 'failed_soft';
        bgSync.httpStatus = liveSheet.httpStatus;
        bgSync.errorCode = liveSheet.errorCode;
        return { kpiDoc: initialKpiDoc, bgSync };
      }

      const rawValues = liveSheet.rawValues;
      const contentSha256 = await sha256HexEdge(JSON.stringify({
        v: CASHFLOW_KPI_CACHE_VERSION,
        ae: rawValues,
        ay: liveSheet.rawAyValues || []
      }));

      if (metaDoc?.lastContentSha256 && metaDoc.lastContentSha256 === contentSha256) {
        await fsPatchDoc(
          env,
          saToken,
          OPS_COLLECTIONS.SYSTEM_CONFIG,
          metaDocId,
          {
            metaId: metaDocId,
            dataEnv: targetEnv,
            sheetId: CASHFLOW_2026_2027_SHEET_ID,
            gid: CASHFLOW_KPI_TAB_GID,
            tabTitle: liveSheet.tabTitle,
            cacheVersion: CASHFLOW_KPI_CACHE_VERSION,
            lastSyncedAt: nowIso,
            lastSyncedAtMs: nowMs,
            lastContentSha256: contentSha256,
            lastErrorAt: '',
            lastErrorAtMs: 0,
            updatedAt: nowIso
          },
          null,
          fetcher
        ).catch(() => null);
        bgSync.status = 'skipped_unchanged_hash';
        bgSync.skippedByHash = true;
        return { kpiDoc: initialKpiDoc, bgSync };
      }

      const parsed = liveSheet.parsed;
      if (!parsed.ok) {
        await recordSoftErrorCooldown(422, parsed.errorCode || 'CASHFLOW_KPI_PARSE_FAILED');
        bgSync.status = 'failed_soft';
        bgSync.errorCode = parsed.errorCode || 'CASHFLOW_KPI_PARSE_FAILED';
        return { kpiDoc: initialKpiDoc, bgSync };
      }

      const candidateMonthsSet = new Set([
        ...Object.keys(parsed.monthsByYm || {}),
        ...Object.keys(parsed.monthsByCompositeKey || {})
      ].filter((m) => shouldUseCashflowKpiReadSource(m)));
      const candidateMonths = Array.from(candidateMonthsSet).sort();

      const existingRawDocsByYm = {};
      if (candidateMonths.length > 0) {
        const monthDocNames = candidateMonths.map((m) =>
          fsDocName(env, OPS_COLLECTIONS.KPI_TARGETS, cleanOpsDocId(`${targetEnv}_${m}`, 48))
        );
        const existingSnapMap = await fsBatchGetDocs(env, saToken, monthDocNames, null, fetcher);
        for (const m of candidateMonths) {
          const mDocId = cleanOpsDocId(`${targetEnv}_${m}`, 48);
          const snap = existingSnapMap.get(fsDocName(env, OPS_COLLECTIONS.KPI_TARGETS, mDocId));
          existingRawDocsByYm[m] = snap?.exists && snap.data ? snap.data : {};
        }
      }

      const docsToWrite = new Map();
      const syncedMonths = [];
      const skippedManualOverrides = [];
      const allConflicts = [];
      const allDuplicateKeys = [];
      const skippedPre2027 = (parsed.skippedPre2027Rows || []).map((r) => r.ym);

      for (const m of candidateMonths) {
        if (!shouldUseCashflowKpiReadSource(m)) continue;
        const prevDoc = existingRawDocsByYm[m] || {};
        if (prevDoc.manualOverride === true || prevDoc.editedByFounder === true) {
          skippedManualOverrides.push({ ym: m, staffId: '*', reason: 'MONTH_MANUAL_OVERRIDE' });
          continue;
        }

        const localTargetsByCompositeKey = normalizeKpiTargetsByCompositeKey(prevDoc, m);
        const localTargets = normalizeKpiTargetsToMap(prevDoc.targets, m);
        const recResult = reconcileCashflowRow68TwoWay(
          { targets: localTargets, targetsByCompositeKey: localTargetsByCompositeKey },
          parsed,
          m,
          { nowIso, includeDec2026: true }
        );

        if (recResult.errorCode === 'KPI_SHEET_DUPLICATE_KEY') {
          allDuplicateKeys.push(...(recResult.duplicateCompositeKeys || []));
          continue;
        }

        for (const c of (recResult.conflicts || [])) {
          allConflicts.push(c);
          const prevEntry = localTargetsByCompositeKey[c.compositeKey] || localTargets[c.staffId];
          if (isFounderManualKpiEntry(prevEntry)) {
            skippedManualOverrides.push({ ym: m, staffId: c.staffId, reason: 'STAFF_MANUAL_OVERRIDE' });
          }
        }

        const nextTargetsByComposite = recResult.targetsByCompositeKey || {};
        const nextTargetsMap = extractPositiveTargetsMapFromComposite(nextTargetsByComposite);
        const mDocId = cleanOpsDocId(`${targetEnv}_${m}`, 48);
        const hasManualStaff = Object.values(nextTargetsByComposite).some((t) => isFounderManualKpiEntry(t));
        const monthSyncState = (recResult.conflicts || []).length > 0
          ? 'conflict'
          : ((recResult.pendingWebWritebacks || []).length > 0 ? 'pending_writeback' : 'synced');

        docsToWrite.set(m, {
          ...prevDoc,
          docId: mDocId,
          dataEnv: targetEnv,
          ym: m,
          periodYm: m,
          targets: nextTargetsMap,
          targetsByCompositeKey: nextTargetsByComposite,
          targetCount: Object.keys(nextTargetsMap).length,
          conflicts: recResult.conflicts || [],
          pendingWebWritebacks: recResult.pendingWebWritebacks || [],
          sheetSyncState: monthSyncState,
          tableFormat: parsed.tableFormat,
          sourceSheetId: CASHFLOW_2026_2027_SHEET_ID,
          sourceGid: CASHFLOW_KPI_TAB_GID,
          sourceTabTitle: liveSheet.tabTitle,
          source: 'cashflow_sheet_2026_2027',
          hasFounderManualOverrides: hasManualStaff,
          lastSyncedSheetAt: nowIso,
          updatedBy: 'system:kpi_bg_sync_cf2027',
          updatedAt: nowIso
        });
        syncedMonths.push(m);
      }

      await runFirestoreTransaction(env, saToken, async (tx) => {
        for (const [, docPayload] of docsToWrite.entries()) {
          tx.set(OPS_COLLECTIONS.KPI_TARGETS, docPayload.docId, docPayload);
        }
        tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, metaDocId, {
          metaId: metaDocId,
          dataEnv: targetEnv,
          sheetId: CASHFLOW_2026_2027_SHEET_ID,
          gid: CASHFLOW_KPI_TAB_GID,
          tabTitle: liveSheet.tabTitle,
          tableFormat: parsed.tableFormat,
          cacheVersion: CASHFLOW_KPI_CACHE_VERSION,
          lastSyncedAt: nowIso,
          lastSyncedAtMs: nowMs,
          lastContentSha256: contentSha256,
          syncedMonths,
          skippedManualOverridesCount: skippedManualOverrides.length,
          conflictsCount: allConflicts.length,
          duplicateCompositeKeysCount: allDuplicateKeys.length,
          skippedPre2027Count: skippedPre2027.length,
          warnings: parsed.warnings || [],
          lastErrorAt: '',
          lastErrorAtMs: 0,
          updatedAt: nowIso
        });
      }, { maxRetries: 1, fetcher });

      bgSync.status = allDuplicateKeys.length > 0 ? 'duplicate_key_warning' : 'synced';
      bgSync.tableFormat = parsed.tableFormat;
      bgSync.syncedMonthsCount = syncedMonths.length;
      bgSync.skippedManualOverridesCount = skippedManualOverrides.length;
      bgSync.skippedManualOverrides = skippedManualOverrides;
      bgSync.conflictsCount = allConflicts.length;
      bgSync.conflicts = allConflicts;
      bgSync.duplicateCompositeKeys = allDuplicateKeys;
      bgSync.skippedPre2027 = skippedPre2027;
      bgSync.warnings = parsed.warnings || [];

      const updatedDocForYm = docsToWrite.has(requestedYm) ? docsToWrite.get(requestedYm) : initialKpiDoc;
      return { kpiDoc: updatedDocForYm, bgSync };
    }

    /* ---------- BRANCH 2: < 2027-01 LEGACY 2026 SHEET (STRICTLY BLOCKS >= 2027-01) ---------- */
    const readUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(kpiSheetId)}/values/${encodeURIComponent(KPI_SHEET_READ_RANGE)}?valueRenderOption=FORMATTED_VALUE`;
    const res = await fetcher(readUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${googleToken}` }
    });

    if (!res.ok) {
      await recordSoftErrorCooldown(res.status, `SHEETS_READ_${res.status}`);
      bgSync.status = 'failed_soft';
      bgSync.httpStatus = res.status;
      return { kpiDoc: initialKpiDoc, bgSync };
    }

    const valJson = await res.json().catch(() => ({}));
    const rawValues = Array.isArray(valJson?.values) ? valJson.values : [];
    const contentSha256 = await sha256HexEdge(JSON.stringify(rawValues));

    // SHA-256 skip-write when source sheet content has not changed
    if (metaDoc?.lastContentSha256 && metaDoc.lastContentSha256 === contentSha256) {
      await fsPatchDoc(
        env,
        saToken,
        OPS_COLLECTIONS.SYSTEM_CONFIG,
        metaDocId,
        {
          metaId: metaDocId,
          dataEnv: targetEnv,
          sheetId: kpiSheetId,
          lastSyncedAt: nowIso,
          lastSyncedAtMs: nowMs,
          lastContentSha256: contentSha256,
          lastErrorAt: '',
          lastErrorAtMs: 0,
          updatedAt: nowIso
        },
        null,
        fetcher
      ).catch(() => null);
      bgSync.status = 'skipped_unchanged_hash';
      bgSync.skippedByHash = true;
      return { kpiDoc: initialKpiDoc, bgSync };
    }

    // Parse FORMATTED_VALUE rows (preserves leading zeros like '003', '012', 'NV003')
    const hasHeader = rawValues.length > 0 && !/^\d{4}[-/]?(0[1-9]|1[0-2])$/.test(String(rawValues[0]?.[0] || '').trim());
    const startIdx = hasHeader ? 1 : 0;
    const sheetRows = [];
    const candidateMonthsSet = new Set();

    for (let i = startIdx; i < rawValues.length; i++) {
      const row = Array.isArray(rawValues[i]) ? rawValues[i] : [];
      const rawYm = String(row[0] ?? '').trim();
      const ymMatch = /^(\d{4})[-/]?(\d{2})$/.exec(rawYm);
      const ymVal = ymMatch ? `${ymMatch[1]}-${ymMatch[2]}` : rawYm;
      const staffId = String(row[1] ?? '').trim();
      const branchCode = String(row[2] ?? '').trim();
      const rawKpi = String(row[3] ?? '').trim();
      if (!ymVal && !staffId && !branchCode && !rawKpi) continue;
      const candidate = { ym: ymVal, staffId, branchCode, kpiTargetVnd: rawKpi };
      const probe = normalizeKpiTargetRow(candidate);
      if (probe.ok) {
        // Hard guard: legacy sheet MUST NEVER write or overwrite any >= 2027-01 period
        if (isLegacyKpiOverwriteBlocked(probe.ym, kpiSheetId, DEFAULT_KPI_SHEET_ID)) {
          bgSync.blockedLegacy2027Count += 1;
          continue;
        }
        candidateMonthsSet.add(probe.ym);
      }
      sheetRows.push(candidate);
    }

    const candidateMonths = Array.from(candidateMonthsSet).sort();
    const existingDocsByYm = {};
    const existingRawDocsByYm = {};
    const existingTargetsMetaByYm = {};

    if (candidateMonths.length > 0) {
      const monthDocNames = candidateMonths.map((m) =>
        fsDocName(env, OPS_COLLECTIONS.KPI_TARGETS, cleanOpsDocId(`${targetEnv}_${m}`, 48))
      );
      const existingSnapMap = await fsBatchGetDocs(env, saToken, monthDocNames, null, fetcher);
      for (const m of candidateMonths) {
        const mDocId = cleanOpsDocId(`${targetEnv}_${m}`, 48);
        const snap = existingSnapMap.get(fsDocName(env, OPS_COLLECTIONS.KPI_TARGETS, mDocId));
        const prevData = snap?.exists && snap.data ? snap.data : {};
        existingRawDocsByYm[m] = prevData;
        const arr = extractKpiTargetsArray(prevData);
        existingDocsByYm[m] = { ...prevData, ym: m, targets: arr };
        const metaByStaff = {};
        for (const item of arr) {
          const sid = String(item?.staffId || '').trim().toUpperCase();
          if (sid) metaByStaff[sid] = item;
        }
        existingTargetsMetaByYm[m] = metaByStaff;
      }
    }

    const merged = mergeKpiRowsPreservingValid(sheetRows, existingDocsByYm);
    const docsToWrite = new Map();
    const writtenMonths = [];
    for (const m of merged.syncedMonths) {
      if (isLegacyKpiOverwriteBlocked(m, kpiSheetId, DEFAULT_KPI_SHEET_ID)) {
        bgSync.blockedLegacy2027Count += 1;
        continue;
      }
      const mDocId = cleanOpsDocId(`${targetEnv}_${m}`, 48);
      const prevDoc = existingRawDocsByYm[m] || {};
      if (prevDoc.manualOverride === true || prevDoc.editedByFounder === true) {
        bgSync.skippedManualOverridesCount += 1;
        continue;
      }
      const prevMeta = existingTargetsMetaByYm[m] || {};
      const nextArr = Array.isArray(merged.nextDocsByYm[m]?.targets) ? merged.nextDocsByYm[m].targets : [];
      const targetsMap = {};
      for (const t of nextArr) {
        const prevRec = prevMeta[t.staffId] || {};
        if (isFounderManualKpiEntry(prevRec)) {
          targetsMap[t.staffId] = { ...prevRec, ym: m, periodYm: m, staffId: t.staffId };
          bgSync.skippedManualOverridesCount += 1;
          continue;
        }
        targetsMap[t.staffId] = {
          ym: m,
          periodYm: m,
          staffId: t.staffId,
          staffName: prevRec.staffName || '',
          staffEmail: prevRec.staffEmail || '',
          branchCode: t.branchCode || prevRec.branchCode || '',
          branch: t.branch || prevRec.branch || t.branchCode || '',
          kpiTargetVnd: t.kpiTargetVnd,
          targetVnd: t.kpiTargetVnd,
          targetProfitVnd: t.targetProfitVnd,
          targetOrdersCount: prevRec.targetOrdersCount ?? null,
          manualOverride: false,
          source: 'lazy_bg_kpi_sync',
          note: prevRec.note || '',
          updatedAt: nowIso
        };
      }
      // Preserve any Founder-manual staff entries that were not present in sheet rows
      for (const [prevSid, prevRec] of Object.entries(prevMeta)) {
        if (!targetsMap[prevSid] && isFounderManualKpiEntry(prevRec)) {
          targetsMap[prevSid] = { ...prevRec, ym: m, periodYm: m, staffId: prevSid };
        }
      }
      docsToWrite.set(m, {
        ...prevDoc,
        docId: mDocId,
        dataEnv: targetEnv,
        ym: m,
        periodYm: m,
        targets: targetsMap,
        targetCount: Object.keys(targetsMap).length,
        sourceSheetId: kpiSheetId,
        source: 'lazy_bg_kpi_sync',
        updatedBy: 'system:kpi_bg_sync',
        updatedAt: nowIso
      });
      writtenMonths.push(m);
    }

    // Write all synced months + sync meta in 1 atomic transaction (maxRetries: 1 keeps subrequests <= 13 even on 409)
    await runFirestoreTransaction(env, saToken, async (tx) => {
      for (const [, docPayload] of docsToWrite.entries()) {
        tx.set(OPS_COLLECTIONS.KPI_TARGETS, docPayload.docId, docPayload);
      }
      tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, metaDocId, {
        metaId: metaDocId,
        dataEnv: targetEnv,
        sheetId: kpiSheetId,
        lastSyncedAt: nowIso,
        lastSyncedAtMs: nowMs,
        lastContentSha256: contentSha256,
        syncedMonths: writtenMonths,
        totalValidRows: merged.totalValidRows,
        rejectedCount: merged.rejectedRows.length,
        blockedLegacy2027Count: bgSync.blockedLegacy2027Count,
        lastErrorAt: '',
        lastErrorAtMs: 0,
        updatedAt: nowIso
      });
    }, { maxRetries: 1, fetcher });

    bgSync.status = 'synced';
    bgSync.syncedMonthsCount = writtenMonths.length;
    bgSync.totalValidRows = merged.totalValidRows;
    bgSync.rejectedCount = merged.rejectedRows.length;

    const updatedDocForYm = docsToWrite.has(requestedYm) ? docsToWrite.get(requestedYm) : initialKpiDoc;
    return { kpiDoc: updatedDocForYm, bgSync };
  } catch (err) {
    // Graceful 409 ABORTED concurrent re-read: NEVER fail the user request
    if (err?.status === 409) {
      const reqDocId = cleanOpsDocId(`${targetEnv}_${requestedYm}`, 48);
      const reread = await fsGetDoc(env, saToken, OPS_COLLECTIONS.KPI_TARGETS, reqDocId, fetcher).catch(() => null);
      bgSync.status = 'conflict_reread';
      return { kpiDoc: reread?.data || initialKpiDoc, bgSync };
    }
    await recordSoftErrorCooldown(err?.status || 500, err?.code || err?.message || 'BG_SYNC_EXCEPTION');
    bgSync.status = 'failed_soft';
    return { kpiDoc: initialKpiDoc, bgSync };
  }
}

function buildKpiResponseRows(scopedTargets = {}, scopedStaffList = [], ym = '', fallbackSource = '', scopedTargetsByCompositeKey = null) {
  const byKey = new Map();
  const staffById = new Map();
  for (const s of (Array.isArray(scopedStaffList) ? scopedStaffList : [])) {
    if (s?.staffId) staffById.set(String(s.staffId).toUpperCase(), s);
  }

  const sourceEntries = (scopedTargetsByCompositeKey && Object.keys(scopedTargetsByCompositeKey).length > 0)
    ? Object.values(scopedTargetsByCompositeKey)
    : Object.entries(scopedTargets || {}).map(([sid, t]) => ({ staffId: sid, ...(t || {}) }));

  for (const t of sourceEntries) {
    const cleanSid = String(t?.staffId || '').trim().toUpperCase();
    if (!cleanSid) continue;
    const staffRec = staffById.get(cleanSid);
    const branchCode = formatCanonicalBranchCode(t?.branchCode || t?.branch || staffRec?.branchCode || '')
      || sanitizeOpsText(t?.branchCode || staffRec?.branchCode || '', 24).toUpperCase();
    const compositeKey = t?.compositeKey || buildKpiCompositeKey(cleanSid, branchCode);
    const rawVal = t?.kpiTargetVnd ?? t?.targetVnd ?? t?.targetProfitVnd ?? null;
    const numVal = (rawVal !== null && rawVal !== undefined && String(rawVal).trim() !== '') ? Number(rawVal) : NaN;
    const val = Number.isFinite(numVal) && numVal > 0 ? Math.round(numVal) : null;
    const hasKpi = val !== null;
    byKey.set(compositeKey, {
      ym,
      periodYm: ym,
      staffId: cleanSid,
      staffName: t?.staffName || staffRec?.staffName || cleanSid,
      staffEmail: t?.staffEmail || staffRec?.staffEmail || '',
      branchCode,
      branch: t?.branch || branchCode || '',
      compositeKey,
      kpiTargetVnd: val,
      targetVnd: val,
      targetProfitVnd: val,
      targetOrdersCount: t?.targetOrdersCount ?? null,
      manualOverride: t?.manualOverride === true,
      editedByFounder: t?.editedByFounder === true,
      sheetSyncState: t?.sheetSyncState || (hasKpi ? 'synced' : 'unassigned'),
      lastSyncedSheetTargetVnd: Object.prototype.hasOwnProperty.call(t || {}, 'lastSyncedSheetTargetVnd')
        ? t.lastSyncedSheetTargetVnd
        : null,
      lastSyncedSheetAt: t?.lastSyncedSheetAt || '',
      ...(Object.prototype.hasOwnProperty.call(t || {}, 'conflictSheetTargetVnd')
        ? { conflictSheetTargetVnd: t.conflictSheetTargetVnd }
        : {}),
      sourceRowNumber: t?.sourceRowNumber || null,
      source: t?.source || fallbackSource || '',
      note: t?.note || '',
      hasKpi,
      kpiStatusLabel: hasKpi ? 'Đã giao KPI' : 'Chưa giao KPI'
    });
  }

  return Array.from(byKey.values()).sort(
    (a, b) => String(a.staffId).localeCompare(String(b.staffId))
      || String(a.branchCode || '').localeCompare(String(b.branchCode || ''))
  );
}

const KPI_POLICY_SETTINGS_DOC_TYPES = new Set(['mentorship_config', 'retention_config', 'company_net_profit']);

function buildRawStaffProfilesForKpiEligibility(staffRows = [], targetEnv = '') {
  const out = [];
  for (const row of (Array.isArray(staffRows) ? staffRows : [])) {
    const d = row?.data || {};
    if (d.isDeleted === true || String(d.status || '').trim().toLowerCase() === 'deleted') continue;
    if (targetEnv && d.dataEnv) {
      const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
      if (recEnv !== targetEnv) continue;
    }
    const staffId = sanitizeOpsText(d.staffId || d.T || row.id || '', 48).toUpperCase();
    if (!staffId) continue;
    const branchCode = formatCanonicalBranchCode(d.branchCode || d.branch || d.office || d.V || '')
      || sanitizeOpsText(d.branchCode || d.branch || '', 24).toUpperCase();
    out.push({
      ...d,
      staffId,
      fullName: sanitizeOpsText(d.fullName || d.staffName || d.name || d.displayName || d.U || staffId, 80),
      staffName: sanitizeOpsText(d.fullName || d.staffName || d.name || d.displayName || d.U || staffId, 80),
      staffEmail: sanitizeOpsText(d.email || d.staffEmail || d.klvEmail || '', 120).toLowerCase(),
      branchCode,
      role: String(d.staffRole || d.role || '').trim().toLowerCase(),
      staffRole: String(d.staffRole || d.role || '').trim().toLowerCase()
    });
  }
  return out;
}

async function handleListKpiTargets(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rbac = resolveKpiRbacForActor(actor, targetEnv);

  // Strict 7-role Default-Deny gate: NV007, NV006, Product, CTV, IT -> 403
  if (!rbac.canReadKpi || rbac.kpiScope === 'none') {
    return kpiJson(
      {
        ok: false,
        error: 'KPI_READ_FORBIDDEN',
        rbacRole: rbac.role,
        kpiScope: rbac.kpiScope,
        message: 'Tai khoan nay khong co quyen xem du lieu KPI.'
      },
      403,
      corsHeaders
    );
  }

  const ym = normalizeYm(body?.periodYm || body?.ym || body?.month);
  const useCashflowRead = shouldUseCashflowKpiReadSource(ym);
  const useCashflow2027 = shouldUseCashflowKpiSource(ym);
  const docId = cleanOpsDocId(`${targetEnv}_${ym}`, 48);
  const metaDocId = cleanOpsDocId(
    useCashflowRead ? `kpi_bg_sync_meta_cf2027_${targetEnv}` : `kpi_bg_sync_meta_${targetEnv}`,
    64
  );
  const isCompanyScope = rbac.kpiScope === 'company';
  const isBranchScope = rbac.kpiScope === 'branch';
  const isStaffListReadable = isCompanyScope || isBranchScope;

  const kpiDocName = fsDocName(env, OPS_COLLECTIONS.KPI_TARGETS, docId);
  const metaDocName = fsDocName(env, OPS_COLLECTIONS.SYSTEM_CONFIG, metaDocId);

  const [initialBatchMap, staffRows, privatePolicyRows, identityMappingRows] = await Promise.all([
    fsBatchGetDocs(env, saToken, [kpiDocName, metaDocName], null, fetcher).catch(() => new Map()),
    isStaffListReadable
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => [])
      : Promise.resolve([]),
    (isStaffListReadable && useCashflow2027)
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.COMMISSION_POLICIES_PRIVATE, fetcher, 2, 250).catch(() => [])
      : Promise.resolve([]),
    (isStaffListReadable && useCashflow2027)
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_IDENTITY_MAPPING, fetcher, 2, 250).catch(() => [])
      : Promise.resolve([])
  ]);

  let envPolicies = [];
  if (isStaffListReadable && useCashflow2027) {
    const pickPerStaffPolicies = (rows) => (Array.isArray(rows) ? rows : [])
      .map((r) => r?.data || {})
      .filter((d) => {
        if (d.isDeleted === true) return false;
        if (d.dataEnv && (d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) return false;
        const dt = String(d.docType || '').trim().toLowerCase();
        if (KPI_POLICY_SETTINGS_DOC_TYPES.has(dt)) return false;
        const rawSid = String(d.staffId || d.staff_id || '').trim().toUpperCase();
        if (!rawSid || rawSid === 'ALL') return false;
        return Boolean(normalizeCanonicalStaffId(rawSid));
      });
    envPolicies = pickPerStaffPolicies(privatePolicyRows);
    if (envPolicies.length === 0) {
      const legacyPolicyRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.COMMISSION_POLICIES, fetcher, 2, 250).catch(() => []);
      envPolicies = pickPerStaffPolicies(legacyPolicyRows);
    }
  }
  const envIdentityMappings = (Array.isArray(identityMappingRows) ? identityMappingRows : [])
    .map((r) => r?.data || {})
    .filter((d) => !d.dataEnv || (d.dataEnv === 'live' ? 'live' : 'pilot') === targetEnv);

  const initialKpiDoc = initialBatchMap.get(kpiDocName)?.exists ? (initialBatchMap.get(kpiDocName).data || {}) : null;
  const metaDoc = initialBatchMap.get(metaDocName)?.exists ? (initialBatchMap.get(metaDocName).data || {}) : null;

  // Lazy Background KPI Read-Through (0 UI buttons per [31.1] B, fail-soft 100%, TTL 30m / cooldown 10m)
  const { kpiDoc: effectiveKpiDoc, bgSync } = await maybeRunLazyBackgroundKpiSync({
    env,
    saToken,
    targetEnv,
    requestedYm: ym,
    initialKpiDoc,
    metaDoc,
    config,
    fetcher
  });

  const allTargetsByCompositeKey = normalizeKpiTargetsByCompositeKey(effectiveKpiDoc, ym);
  const allTargets = extractPositiveTargetsMapFromComposite(allTargetsByCompositeKey);
  const staff = buildStaffLookups(staffRows);
  const periodHasData = Object.keys(allTargets).length > 0;
  const periodMessage = periodHasData ? '' : 'Chưa có dữ liệu KPI kỳ này';
  const canEdit = Boolean(!isPilotPersonaReadOnly(actor) && rbac.canSaveKpiTargets);
  const canDryRunSync = Boolean(
    rbac.role === COMMISSION_RBAC_ROLES.FOUNDER || rbac.role === COMMISSION_RBAC_ROLES.ACCOUNTANT_GENERAL
  );
  const sourceSheetId = useCashflowRead ? CASHFLOW_2026_2027_SHEET_ID : DEFAULT_KPI_SHEET_ID;
  const sourceGid = useCashflowRead ? CASHFLOW_KPI_TAB_GID : '';
  const docConflicts = Array.isArray(effectiveKpiDoc?.conflicts) ? effectiveKpiDoc.conflicts : [];
  const docPendingWritebacks = Array.isArray(effectiveKpiDoc?.pendingWebWritebacks) ? effectiveKpiDoc.pendingWebWritebacks : [];
  const docSyncState = effectiveKpiDoc?.sheetSyncState
    || (docConflicts.length > 0 ? 'conflict' : (docPendingWritebacks.length > 0 ? 'pending_writeback' : (periodHasData ? 'synced' : 'unassigned')));

  if (rbac.kpiScope === 'self') {
    const mySid = String(actor.staffId || '').trim().toUpperCase();
    const myEmail = String(actor.email || '').trim().toLowerCase();
    const myTarget = {};
    const myTargetsByCompositeKey = {};
    for (const [ck, rec] of Object.entries(allTargetsByCompositeKey)) {
      const matchSid = mySid && rec.staffId === mySid;
      const matchEmail = myEmail && rec.staffEmail && rec.staffEmail === myEmail;
      if (matchSid || matchEmail) {
        myTargetsByCompositeKey[ck] = rec;
        if (rec.kpiTargetVnd !== null && rec.kpiTargetVnd > 0) {
          myTarget[rec.staffId] = rec;
        }
      }
    }
    const allSelfRows = buildKpiResponseRows(myTarget, [], ym, effectiveKpiDoc?.source || '', myTargetsByCompositeKey);
    const pagedSelf = paginateServerList(allSelfRows, body);
    return kpiJson({
      ok: true,
      dataEnv: targetEnv,
      ym,
      periodYm: ym,
      docId,
      rbacRole: rbac.role,
      kpiScope: rbac.kpiScope,
      canEdit: false,
      canDryRunSync: false,
      periodHasData,
      periodMessage,
      missingKpiLabel: 'Chưa giao KPI',
      sourceSheetId,
      sourceGid,
      webKpiSyncTabName: WEB_KPI_SYNC_TAB_NAME,
      targets: myTarget,
      targetsByCompositeKey: myTargetsByCompositeKey,
      targetCount: Object.keys(myTarget).length,
      staffList: [],
      salesKpiRows: allSelfRows,
      managerKpiRows: [],
      excludedConflictStaff: [],
      excludedStaffCount: 0,
      eligibleSalesCount: allSelfRows.length,
      assignedSalesCount: allSelfRows.filter((r) => r.hasKpi).length,
      unassignedSalesCount: allSelfRows.filter((r) => !r.hasKpi).length,
      managerCount: 0,
      conflictCount: 0,
      sheetSyncState: docSyncState,
      conflicts: docConflicts.filter((c) => mySid && c.staffId === mySid),
      pendingWebWritebacks: [],
      duplicateCompositeKeys: [],
      items: pagedSelf.items,
      rows: pagedSelf.items,
      staffRows: pagedSelf.items,
      kpiRows: pagedSelf.items,
      pagination: pagedSelf.pagination,
      branchFilter: '',
      bgSync,
      updatedAt: effectiveKpiDoc?.updatedAt || '',
      updatedBy: effectiveKpiDoc?.updatedBy || ''
    }, 200, corsHeaders);
  }

  let scopedStaffList = staff.list;
  let scopedTargets = allTargets;
  let scopedTargetsByCompositeKey = allTargetsByCompositeKey;
  let branchFilter = '';

  const filterTargetsForBranch = (targetBr) => {
    const branchStaffIds = new Set(
      staff.list
        .filter((s) => formatCanonicalBranchCode(s.branchCode || '') === targetBr)
        .map((s) => s.staffId)
        .filter(Boolean)
    );
    const outComp = {};
    for (const [ck, rec] of Object.entries(allTargetsByCompositeKey)) {
      const tBranch = formatCanonicalBranchCode(rec?.branchCode || rec?.branch || '');
      const staffRec = staff.byId.get(rec.staffId);
      const resolvedBranch = tBranch || formatCanonicalBranchCode(staffRec?.branchCode || '');
      if (tBranch) {
        if (tBranch === targetBr) outComp[ck] = rec;
      } else if ((resolvedBranch && resolvedBranch === targetBr) || branchStaffIds.has(rec.staffId)) {
        outComp[ck] = rec;
      }
    }
    return {
      comp: outComp,
      pos: extractPositiveTargetsMapFromComposite(outComp)
    };
  };

  // Fail-closed branch isolation for Branch Managers (NEVER bypassed by canViewAllBranches!)
  if (isBranchScope) {
    const mgrBranch = formatCanonicalBranchCode(actor.branchCode || actor.branch || '');
    branchFilter = mgrBranch;
    if (!mgrBranch) {
      scopedStaffList = [];
      scopedTargets = {};
      scopedTargetsByCompositeKey = {};
    } else {
      scopedStaffList = staff.list.filter((s) => formatCanonicalBranchCode(s.branchCode || '') === mgrBranch);
      const filtered = filterTargetsForBranch(mgrBranch);
      scopedTargetsByCompositeKey = filtered.comp;
      scopedTargets = filtered.pos;
    }
  } else if (isCompanyScope) {
    const reqBranch = formatCanonicalBranchCode(body?.branchCode || body?.branch || '');
    if (reqBranch) {
      branchFilter = reqBranch;
      scopedStaffList = staff.list.filter((s) => formatCanonicalBranchCode(s.branchCode || '') === reqBranch);
      const filtered = filterTargetsForBranch(reqBranch);
      scopedTargetsByCompositeKey = filtered.comp;
      scopedTargets = filtered.pos;
    }
  }

  // M03: 4-Gate Dynamic Eligibility (0% hardcoded staff IDs/names; removes blind active-staff stuffing!)
  const rawStaffProfiles = buildRawStaffProfilesForKpiEligibility(staffRows, targetEnv);
  const eligibility = resolveEligibleKpiStaffForPeriod({
    periodYm: ym,
    branchCode: branchFilter,
    staffProfiles: rawStaffProfiles,
    commissionPolicies: envPolicies,
    identityMappings: envIdentityMappings,
    kpiTargetsByStaff: scopedTargets,
    kpiTargetsByCompositeKey: scopedTargetsByCompositeKey
  });

  const excludedStaffIds = new Set(
    [...(eligibility.excludedStaff || []), ...(eligibility.excludedConflictStaff || [])]
      .map((x) => String(x?.staffId || '').trim().toUpperCase())
      .filter(Boolean)
  );
  const managerStaffIds = new Set(
    (eligibility.managerKpiRows || [])
      .map((x) => String(x?.staffId || '').trim().toUpperCase())
      .filter(Boolean)
  );

  // Merge eligible dynamic sales rows with any additional Dual-Key / target-only rows (never re-adding excluded/manager staff)
  const salesRowByKey = new Map();
  for (const r of (eligibility.salesKpiRows || [])) {
    const ck = r.compositeKey || buildKpiCompositeKey(r.staffId, r.branchCode);
    const matchedTarget = scopedTargetsByCompositeKey[ck] || scopedTargets[r.staffId] || null;
    salesRowByKey.set(ck, {
      ...r,
      compositeKey: ck,
      manualOverride: matchedTarget?.manualOverride === true,
      editedByFounder: matchedTarget?.editedByFounder === true,
      source: matchedTarget?.source || effectiveKpiDoc?.source || '',
      sourceRowNumber: matchedTarget?.sourceRowNumber || null,
      note: matchedTarget?.note || '',
      ...(matchedTarget && Object.prototype.hasOwnProperty.call(matchedTarget, 'conflictSheetTargetVnd')
        ? { conflictSheetTargetVnd: matchedTarget.conflictSheetTargetVnd }
        : {})
    });
  }

  const targetOnlyRows = buildKpiResponseRows(
    scopedTargets,
    scopedStaffList,
    ym,
    effectiveKpiDoc?.source || '',
    scopedTargetsByCompositeKey
  );
  for (const tRow of targetOnlyRows) {
    const sid = String(tRow.staffId || '').trim().toUpperCase();
    // M35.13: For 2026-12 Cashflow targets, preserve assigned Sheet KPI rows (e.g. NV021 Hoa Hong Trang 40tr)
    // even if the staff departed in 2027; for >= 2027-01 keep strict 4-gate exclusion intact.
    const keepHistoricalAssigned = useCashflowRead && !useCashflow2027 && tRow.hasKpi === true;
    if (!sid || (!keepHistoricalAssigned && (excludedStaffIds.has(sid) || managerStaffIds.has(sid)))) continue;
    const ck = tRow.compositeKey || buildKpiCompositeKey(sid, tRow.branchCode);
    if (!salesRowByKey.has(ck)) {
      salesRowByKey.set(ck, {
        ...tRow,
        compositeKey: ck,
        isBranchManager: false
      });
    }
  }

  const salesKpiRows = Array.from(salesRowByKey.values()).sort(
    (a, b) => String(a.staffId).localeCompare(String(b.staffId))
      || String(a.branchCode || '').localeCompare(String(b.branchCode || ''))
  );
  const managerKpiRows = (eligibility.managerKpiRows || []).map((r) => {
    const ck = r.compositeKey || buildKpiCompositeKey(r.staffId, r.branchCode);
    const matchedTarget = scopedTargetsByCompositeKey[ck] || scopedTargets[r.staffId] || null;
    return {
      ...r,
      compositeKey: ck,
      manualOverride: matchedTarget?.manualOverride === true,
      editedByFounder: matchedTarget?.editedByFounder === true,
      source: matchedTarget?.source || effectiveKpiDoc?.source || '',
      sourceRowNumber: matchedTarget?.sourceRowNumber || null,
      note: matchedTarget?.note || ''
    };
  });
  const excludedConflictStaff = eligibility.excludedConflictStaff || [];
  const paged = paginateServerList(salesKpiRows, body);

  return kpiJson({
    ok: true,
    dataEnv: targetEnv,
    ym,
    periodYm: ym,
    docId,
    rbacRole: rbac.role,
    kpiScope: rbac.kpiScope,
    canEdit,
    canDryRunSync,
    periodHasData,
    periodMessage,
    missingKpiLabel: 'Chưa giao KPI',
    sourceSheetId,
    sourceGid,
    webKpiSyncTabName: WEB_KPI_SYNC_TAB_NAME,
    targets: scopedTargets,
    targetsByCompositeKey: scopedTargetsByCompositeKey,
    targetCount: Object.keys(scopedTargets).length,
    staffList: scopedStaffList,
    salesKpiRows,
    managerKpiRows,
    excludedConflictStaff,
    excludedStaffCount: (eligibility.excludedStaff || []).length,
    eligibleSalesCount: salesKpiRows.length,
    assignedSalesCount: salesKpiRows.filter((r) => r.hasKpi).length,
    unassignedSalesCount: salesKpiRows.filter((r) => !r.hasKpi).length,
    managerCount: managerKpiRows.length,
    conflictCount: excludedConflictStaff.length,
    sheetSyncState: docSyncState,
    conflicts: docConflicts,
    pendingWebWritebacks: docPendingWritebacks,
    duplicateCompositeKeys: bgSync.duplicateCompositeKeys || [],
    items: paged.items,
    rows: paged.items,
    staffRows: paged.items,
    kpiRows: paged.items,
    pagination: paged.pagination,
    branchFilter,
    bgSync,
    kpiVersion: Math.max(0, Math.floor(Number(effectiveKpiDoc?.kpiVersion) || 0)),
    snapshotHistory: Array.isArray(effectiveKpiDoc?.snapshotHistory) ? effectiveKpiDoc.snapshotHistory : [],
    updatedAt: effectiveKpiDoc?.updatedAt || '',
    updatedBy: effectiveKpiDoc?.updatedBy || ''
  }, 200, corsHeaders);
}

async function handleSaveKpiTargets(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const personaBlock = assertNotReadOnlyPersona(actor, withKpiNoStoreHeaders(corsHeaders));
  if (personaBlock) return personaBlock;

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rbac = resolveKpiRbacForActor(actor, targetEnv);

  // M10 (Chốt A): Founder / SuperAdmin AND NV005 Lan Anh (General Accountant) may edit/copy/save monthly KPI targets
  if (!rbac.canSaveKpiTargets) {
    return kpiJson(
      {
        ok: false,
        error: 'KPI_TARGET_WRITE_FORBIDDEN',
        rbacRole: rbac.role,
        message: 'Chi Founder/SuperAdmin hoac Ke toan tong hop (NV005) moi duoc giao hoac chinh sua chi tieu KPI.'
      },
      403,
      corsHeaders
    );
  }
  const isFounderKpiEditor = rbac.role === COMMISSION_RBAC_ROLES.FOUNDER;

  const ym = normalizeYm(body?.periodYm || body?.ym || body?.month);
  const useCashflow2027 = shouldUseCashflowKpiSource(ym);
  const docId = cleanOpsDocId(`${targetEnv}_${ym}`, 48);
  const forceOverwriteStaffIds = Array.isArray(body?.forceOverwriteStaffIds)
    ? body.forceOverwriteStaffIds.map((x) => String(x || '').trim().toUpperCase()).filter(Boolean)
    : [];
  const skipConflictStaffIds = Array.isArray(body?.skipConflictStaffIds)
    ? body.skipConflictStaffIds.map((x) => String(x || '').trim().toUpperCase()).filter(Boolean)
    : [];
  const forceSet = new Set(forceOverwriteStaffIds);
  const skipSet = new Set(skipConflictStaffIds);

  const rawInput = body?.targets;
  let entries = [];
  if (Array.isArray(rawInput)) {
    entries = rawInput;
  } else if (rawInput && typeof rawInput === 'object') {
    entries = Object.entries(rawInput).map(([k, v]) => ({
      staffId: k,
      ...(v && typeof v === 'object' ? v : { kpiTargetVnd: v, targetVnd: v, targetProfitVnd: v })
    }));
  } else if (body?.staffId) {
    entries = [{
      staffId: body.staffId,
      staffName: body.staffName || '',
      staffEmail: body.staffEmail || '',
      branch: body.branch || '',
      branchCode: body.branchCode || body.branch || '',
      periodYm: ym,
      targetVnd: body.targetVnd,
      kpiTargetVnd: body.kpiTargetVnd,
      targetProfitVnd: body.targetProfitVnd,
      clearTarget: body.clearTarget === true,
      targetOrdersCount: body.targetOrdersCount,
      expectedLastSyncedSheetTargetVnd: body.expectedLastSyncedSheetTargetVnd,
      note: body.note || ''
    }];
  }

  // Load existing KPI doc up-front for retry support and optimistic-lock baseline check
  const existingDocSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.KPI_TARGETS, docId, fetcher).catch(() => null);
  const existingDocPre = existingDocSnap?.data && typeof existingDocSnap.data === 'object' ? existingDocSnap.data : {};
  const existingCompPre = normalizeKpiTargetsByCompositeKey(existingDocPre, ym);
  const existingTargetsPre = normalizeKpiTargetsToMap(existingDocPre.targets, ym);

  // Support explicit copyFromYm / copyFromPeriodYm (ONLY when explicitly requested — NEVER auto-copy!)
  const rawCopyFromYm = String(body?.copyFromYm || body?.copyFromPeriodYm || '').trim();
  const explicitCopyFromYm = /^\d{4}-\d{2}$/.test(rawCopyFromYm) ? rawCopyFromYm : '';
  if (entries.length === 0 && explicitCopyFromYm && explicitCopyFromYm !== ym) {
    const srcDocId = cleanOpsDocId(`${targetEnv}_${explicitCopyFromYm}`, 48);
    const srcSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.KPI_TARGETS, srcDocId, fetcher).catch(() => null);
    const srcData = srcSnap?.data && typeof srcSnap.data === 'object' ? srcSnap.data : {};
    const srcComp = normalizeKpiTargetsByCompositeKey(srcData, explicitCopyFromYm);
    entries = Object.values(srcComp)
      .filter((r) => r && r.kpiTargetVnd !== null && Number(r.kpiTargetVnd) > 0)
      .map((r) => ({
        staffId: r.staffId,
        staffName: r.staffName || '',
        staffEmail: r.staffEmail || '',
        branchCode: r.branchCode || r.branch || '',
        branch: r.branch || r.branchCode || '',
        kpiTargetVnd: r.kpiTargetVnd,
        targetOrdersCount: r.targetOrdersCount ?? null,
        note: `Sao chép từ kỳ ${explicitCopyFromYm}`
      }));
  }

  // Support retrySheetWriteback / retryPendingWriteback: true to flush pending_writeback / web_dirty entries to Sheet
  const isRetryWriteback = body?.retrySheetWriteback === true || body?.retryPendingWriteback === true;
  if (entries.length === 0 && isRetryWriteback) {
    entries = Object.values(existingCompPre)
      .filter((r) => r && (r.sheetSyncState === 'pending_writeback' || r.sheetSyncState === 'web_dirty'))
      .map((r) => ({
        ...r,
        clearTarget: r.kpiTargetVnd === null
      }));
  }

  const nowIso = new Date().toISOString();
  const normalizedByCompositeKey = {};

  for (const item of entries) {
    // Strictly preserve leading zeros in staffId (e.g. '003', '012', 'NV001')
    const staffId = String(item?.staffId ?? '').trim().toUpperCase().slice(0, 32);
    if (!staffId) continue;

    // Formula injection guard on outgoing payload
    const rawOutgoingCandidate = item?.kpiTargetVnd !== undefined
      ? item.kpiTargetVnd
      : (item?.targetVnd !== undefined ? item.targetVnd : item?.targetProfitVnd);
    if (
      (typeof rawOutgoingCandidate === 'string' && rawOutgoingCandidate.trim().startsWith('='))
      || (typeof item?.staffName === 'string' && item.staffName.trim().startsWith('='))
    ) {
      return kpiJson(
        {
          ok: false,
          error: 'FORMULA_IN_PAYLOAD_FORBIDDEN',
          errorCode: 'FORMULA_IN_PAYLOAD_FORBIDDEN',
          staffId,
          message: `Cam ghi cong thuc '=' vao o chi tieu KPI cho ${staffId}.`
        },
        409,
        corsHeaders
      );
    }

    const hasExplicitClear = Boolean(
      item?.clearTarget === true
      || item?.clearToNull === true
      || item?.kpiTargetVnd === null
      || item?.kpiTargetVnd === ''
      || item?.targetVnd === null
      || item?.targetVnd === ''
    );
    const rawKpi = item?.kpiTargetVnd !== undefined && item?.kpiTargetVnd !== null && String(item.kpiTargetVnd).trim() !== ''
      ? item.kpiTargetVnd
      : (item?.targetVnd !== undefined && item?.targetVnd !== null && String(item.targetVnd).trim() !== ''
        ? item.targetVnd
        : item?.targetProfitVnd);
    const hasKpi = rawKpi !== '' && rawKpi !== null && rawKpi !== undefined;
    const parsedKpi = hasKpi ? Number(String(rawKpi).replace(/[.,\sđvnd]/gi, '')) : NaN;
    const kpiVal = hasKpi && Number.isFinite(parsedKpi) && parsedKpi > 0 ? Math.round(parsedKpi) : null;
    const rawOrders = item?.targetOrdersCount;
    const hasOrders = rawOrders !== '' && rawOrders !== null && rawOrders !== undefined;
    const targetOrdersCount = hasOrders ? Math.max(0, Math.round(Number(rawOrders) || 0)) : null;

    if (kpiVal === null && targetOrdersCount === null && !hasExplicitClear) continue;
    const prevBySid = existingTargetsPre[staffId] || null;
    const itemBranch = formatCanonicalBranchCode(item?.branchCode || item?.branch || prevBySid?.branchCode || '') || '';
    const compositeKey = buildKpiCompositeKey(staffId, itemBranch);
    const prevRec = existingCompPre[compositeKey] || prevBySid || null;

    const hasExpectedFromReq = Object.prototype.hasOwnProperty.call(item || {}, 'expectedLastSyncedSheetTargetVnd')
      && item.expectedLastSyncedSheetTargetVnd !== undefined;
    const hasBaselineFromPrev = prevRec && Object.prototype.hasOwnProperty.call(prevRec, 'lastSyncedSheetTargetVnd');
    const baselineVal = hasExpectedFromReq
      ? (item.expectedLastSyncedSheetTargetVnd === null || item.expectedLastSyncedSheetTargetVnd === ''
        ? null
        : (Number.isFinite(Number(item.expectedLastSyncedSheetTargetVnd)) && Number(item.expectedLastSyncedSheetTargetVnd) > 0
          ? Math.round(Number(item.expectedLastSyncedSheetTargetVnd))
          : null))
      : (hasBaselineFromPrev ? prevRec.lastSyncedSheetTargetVnd : undefined);

    normalizedByCompositeKey[compositeKey] = {
      ym,
      periodYm: ym,
      staffId,
      staffName: sanitizeOpsText(item?.staffName || prevRec?.staffName || '', 80),
      staffEmail: sanitizeOpsText(item?.staffEmail || prevRec?.staffEmail || '', 120).toLowerCase(),
      branchCode: itemBranch,
      branch: sanitizeOpsText(item?.branch || itemBranch || prevRec?.branch || '', 40),
      compositeKey,
      kpiTargetVnd: kpiVal,
      targetVnd: kpiVal,
      targetProfitVnd: kpiVal,
      hasKpi: kpiVal !== null && kpiVal > 0,
      kpiStatusLabel: kpiVal !== null && kpiVal > 0 ? 'Đã giao KPI' : 'Chưa giao KPI',
      targetOrdersCount,
      manualOverride: true,
      editedByFounder: isFounderKpiEditor,
      editedByAccountantGeneral: !isFounderKpiEditor && rbac.role === COMMISSION_RBAC_ROLES.ACCOUNTANT_GENERAL,
      sheetSyncState: (useCashflow2027 && body?.skipSheetWriteback !== true && config?.financeLiveConfig?.kpiSheetWriteExt03Enabled === true && String(env?.OPS_KPI_SHEET_WRITE_EXT03_ENABLED || '').trim().toLowerCase() === 'true') ? 'pending_writeback' : 'local_only',
      ...(baselineVal !== undefined ? { lastSyncedSheetTargetVnd: baselineVal } : {}),
      ...(prevRec?.lastSyncedSheetAt ? { lastSyncedSheetAt: prevRec.lastSyncedSheetAt } : {}),
      ...(prevRec?.sourceRowNumber ? { sourceRowNumber: prevRec.sourceRowNumber } : {}),
      source: isFounderKpiEditor ? 'founder_manual' : 'accountant_general_manual',
      updatedBy: actor.email || '',
      updatedAt: nowIso,
      note: sanitizeOpsText(item?.note ?? prevRec?.note ?? '', 200)
    };
  }

  // Fail-Closed Dual Gate (aligns with handleDryRunKpiSheetSync): NEVER write back to live Google Sheet
  // unless EXT-03 is explicitly enabled in BOTH Firestore financeLiveConfig AND Cloudflare env.
  const kpiSheetWritebackEnabled = Boolean(
    config?.financeLiveConfig?.kpiSheetWriteExt03Enabled === true
    && String(env?.OPS_KPI_SHEET_WRITE_EXT03_ENABLED || '').trim().toLowerCase() === 'true'
  );
  const canAttemptSheetWriteback = Boolean(
    useCashflow2027
    && kpiSheetWritebackEnabled
    && body?.skipSheetWriteback !== true
    && Object.keys(normalizedByCompositeKey).length > 0
    && env?.FB_SA_CLIENT_EMAIL
    && env?.FB_SA_PRIVATE_KEY
  );

  let googleToken = '';
  let liveSheetCheck = null;
  let writePlan = null;
  let sheetWriteWarning = '';
  const liveSheetRowsByKey = new Map();

  if (canAttemptSheetWriteback) {
    try {
      googleToken = await getGoogleSheetsDriveSaToken(env, fetcher);
      const targetYear = Math.max(2027, Number(String(ym || '').slice(0, 4)) || 2027);
      liveSheetCheck = await readCashflowRow68LiveSheet({
        googleToken,
        fetcher,
        targetYear,
        valueRenderOption: 'FORMULA'
      });

      if (!liveSheetCheck.ok) {
        sheetWriteWarning = `Đã lưu KPI lên Web/Firestore (pending_writeback), chưa đọc kiểm được Sheet Dòng tiền 2026-2027 (${liveSheetCheck.errorCode || `HTTP ${liveSheetCheck.httpStatus || 0}`}).`;
      } else {
        const parsedLive = liveSheetCheck.parsed;
        const liveMonthMap = parsedLive?.monthsByCompositeKey?.[ym] || {};
        for (const [ck, rec] of Object.entries(liveMonthMap)) {
          if (rec) liveSheetRowsByKey.set(ck, rec);
        }

        const planEntries = Object.values(normalizedByCompositeKey).map((e) => {
          const out = {
            staffId: e.staffId,
            staffName: e.staffName || e.staffId,
            branchCode: e.branchCode,
            branch: e.branch,
            kpiTargetVnd: e.kpiTargetVnd
          };
          if (Object.prototype.hasOwnProperty.call(e, 'lastSyncedSheetTargetVnd')) {
            out.expectedLastSyncedSheetTargetVnd = e.lastSyncedSheetTargetVnd;
          }
          return out;
        });

        writePlan = buildCashflowRow68WritebackPayloads({
          periodYm: ym,
          entries: planEntries,
          existingSheetParsed: parsedLive,
          tabName: liveSheetCheck.tabTitle || CASHFLOW_KPI_TAB_NAME,
          forceOverwriteStaffIds,
          skipConflictStaffIds
        });

        if (!writePlan.ok) {
          return kpiJson(
            {
              ok: false,
              error: writePlan.errorCode || 'KPI_SHEET_CONFLICT',
              errorCode: writePlan.errorCode || 'KPI_SHEET_CONFLICT',
              dataEnv: targetEnv,
              ym,
              periodYm: ym,
              sheetId: CASHFLOW_2026_2027_SHEET_ID,
              gid: CASHFLOW_KPI_TAB_GID,
              conflicts: writePlan.conflicts || [],
              duplicateCompositeKeys: writePlan.duplicateCompositeKeys || [],
              blockedReasons: writePlan.blockedReasons || [],
              protectedColumns: [...FORBIDDEN_CASHFLOW_MUTATION_COLS],
              allOrNothingAborted: true,
              message: writePlan.errorCode === 'KPI_SHEET_DUPLICATE_KEY'
                ? 'Phát hiện trùng khóa (Kỳ, Mã NV, Văn phòng) trên Sheet Dòng tiền 2026-2027 — đã chặn ghi để bảo vệ dữ liệu.'
                : (writePlan.errorCode === 'KPI_SHEET_CONFLICT'
                  ? 'Phát hiện xung đột đồng bộ 2 chiều ô E trên Sheet Dòng tiền 2026-2027 — chọn ghi đè (forceOverwriteStaffIds) hoặc bỏ qua (skipConflictStaffIds).'
                  : `Chặn ghi Sheet Dòng tiền 2026-2027: ${writePlan.errorCode}`)
            },
            writePlan.status || 409,
            corsHeaders
          );
        }
      }
    } catch (err) {
      sheetWriteWarning = `Đã lưu KPI lên Web/Firestore (pending_writeback), chưa kết nối được Google Sheets (${sanitizeOpsText(err?.message || 'NETWORK_ERROR', 80)}).`;
    }
  }

  // Apply skipConflictStaffIds resolution (keep live Sheet value for skipped staff while writing non-skipped/forced staff)
  const effectiveEntriesByKey = {};
  const skippedLiveEntriesByKey = {};
  for (const [ck, entry] of Object.entries(normalizedByCompositeKey)) {
    const isSkipped = skipSet.has(entry.staffId) || skipSet.has(ck.toUpperCase());
    const liveRow = liveSheetRowsByKey.get(ck);
    if (isSkipped && liveRow && !forceSet.has(entry.staffId) && !forceSet.has(ck.toUpperCase())) {
      const liveVal = liveRow.kpiTargetVnd ?? null;
      skippedLiveEntriesByKey[ck] = {
        ...entry,
        kpiTargetVnd: liveVal,
        targetVnd: liveVal,
        targetProfitVnd: liveVal,
        hasKpi: liveVal !== null && liveVal > 0,
        kpiStatusLabel: liveVal !== null && liveVal > 0 ? 'Đã giao KPI' : 'Chưa giao KPI',
        lastSyncedSheetTargetVnd: liveVal,
        lastSyncedSheetAt: nowIso,
        sheetSyncState: 'synced',
        sourceRowNumber: liveRow.sourceRowNumber || entry.sourceRowNumber || null,
        source: 'cashflow_sheet_2026_2027'
      };
    } else {
      effectiveEntriesByKey[ck] = entry;
    }
  }

  // STEP 2 (Firestore-First: Commit with sheetSyncState: 'pending_writeback' BEFORE mutating Google Sheets)
  const shouldMerge = (!rawInput && Boolean(body?.staffId)) || body?.merge === true || isRetryWriteback;
  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const docName = fsDocName(env, OPS_COLLECTIONS.KPI_TARGETS, docId);
    const snapMap = await tx.batchGet([docName]);
    const prevDoc = snapMap.get(docName)?.exists ? (snapMap.get(docName).data || {}) : {};
    const prevComp = normalizeKpiTargetsByCompositeKey(prevDoc, ym);

    const finalComp = shouldMerge
      ? { ...prevComp, ...effectiveEntriesByKey, ...skippedLiveEntriesByKey }
      : { ...effectiveEntriesByKey, ...skippedLiveEntriesByKey };

    const finalTargets = extractPositiveTargetsMapFromComposite(finalComp);
    const lockWholeMonth = body?.lockWholeMonth === true;
    const hasPending = Object.values(finalComp).some((e) => e?.sheetSyncState === 'pending_writeback');
    const prevVersion = Math.max(0, Math.floor(Number(prevDoc.kpiVersion) || 0));
    const nextKpiVersion = prevVersion + 1;
    const prevSnapshots = Array.isArray(prevDoc.snapshotHistory) ? prevDoc.snapshotHistory : [];
    const newSnapshotEntry = {
      kpiVersion: nextKpiVersion,
      savedAt: nowIso,
      savedBy: actor.email || '',
      savedByName: actor.name || '',
      savedByStaffId: String(actor.staffId || '').trim().toUpperCase(),
      savedByRole: rbac.role,
      ym,
      targetCount: Object.keys(finalTargets).length,
      copiedFromYm: explicitCopyFromYm || '',
      targetsSnapshot: finalTargets,
      note: sanitizeOpsText(body?.snapshotNote || body?.note || '', 200)
    };
    const nextSnapshotHistory = [...prevSnapshots, newSnapshotEntry].slice(-50);
    const docSource = isFounderKpiEditor ? 'founder_manual' : 'accountant_general_manual';
    const doc = {
      ...prevDoc,
      docId,
      dataEnv: targetEnv,
      ym,
      periodYm: ym,
      kpiVersion: nextKpiVersion,
      snapshotHistory: nextSnapshotHistory,
      targets: finalTargets,
      targetsByCompositeKey: finalComp,
      targetCount: Object.keys(finalTargets).length,
      sheetSyncState: (useCashflow2027 && kpiSheetWritebackEnabled && body?.skipSheetWriteback !== true) ? (hasPending ? 'pending_writeback' : 'synced') : 'local_only',
      source: docSource,
      hasFounderManualOverrides: prevDoc.hasFounderManualOverrides === true || isFounderKpiEditor,
      ...(lockWholeMonth ? { manualOverride: true, editedByFounder: isFounderKpiEditor } : {}),
      updatedBy: actor.email,
      updatedByName: actor.name,
      updatedAt: nowIso
    };
    tx.set(OPS_COLLECTIONS.KPI_TARGETS, docId, doc);
    appendOpsAuditInTx(tx, {
      actor,
      action: 'save_kpi_targets',
      entityType: 'kpi_targets',
      entityId: docId,
      dataEnv: targetEnv,
      detail: {
        ym,
        periodYm: ym,
        kpiVersion: nextKpiVersion,
        copiedFromYm: explicitCopyFromYm || '',
        staffCount: Object.keys(finalTargets).length,
        compositeKeyCount: Object.keys(finalComp).length,
        sheetSyncState: doc.sheetSyncState,
        manualOverride: true,
        editedByFounder: isFounderKpiEditor,
        source: docSource
      }
    });
    return doc;
  }, { fetcher });

  // STEP 3 (Idempotent Sheet-Second: 1 values:batchUpdate ONLY col E on row>=69 + optional 1 :append A69:E)
  let sheetWriteSucceeded = false;
  let updatedColECellsCount = 0;
  let appendedRowsCount = 0;
  let finalSheetSyncState = saved.sheetSyncState;
  let finalTargetsOut = saved.targets || {};
  let finalCompOut = saved.targetsByCompositeKey || {};

  if (canAttemptSheetWriteback && writePlan && writePlan.ok && googleToken) {
    try {
      // Final hard column/row firewall before ANY Sheets write: ONLY col E on row >= 69 and A69:E append!
      if (writePlan.batchUpdatePayload && Array.isArray(writePlan.batchUpdatePayload.data) && writePlan.batchUpdatePayload.data.length > 0) {
        for (const dItem of writePlan.batchUpdatePayload.data) {
          if (!/!E(?:69|[7-9]\d|[1-9]\d{2,})$/.test(String(dItem?.range || ''))) {
            throw Object.assign(new Error(`FORBIDDEN_SHEET_RANGE:${dItem?.range}`), { status: 409 });
          }
        }
        const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(CASHFLOW_2026_2027_SHEET_ID)}/values:batchUpdate`;
        const batchRes = await fetcher(batchUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${googleToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(writePlan.batchUpdatePayload)
        });
        if (!batchRes.ok) {
          throw Object.assign(new Error(`SHEETS_BATCH_UPDATE_${batchRes.status}`), { status: batchRes.status });
        }
        updatedColECellsCount = writePlan.batchUpdatePayload.data.length;
      }

      if (writePlan.appendPayload && Array.isArray(writePlan.appendPayload.values) && writePlan.appendPayload.values.length > 0) {
        if (!/!A69:E$/.test(String(writePlan.appendRange || ''))) {
          throw Object.assign(new Error(`FORBIDDEN_APPEND_RANGE:${writePlan.appendRange}`), { status: 409 });
        }
        const appendUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(CASHFLOW_2026_2027_SHEET_ID)}/values/${encodeURIComponent(writePlan.appendRange)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
        const appendRes = await fetcher(appendUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${googleToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            majorDimension: 'ROWS',
            values: writePlan.appendPayload.values
          })
        });
        if (!appendRes.ok) {
          throw Object.assign(new Error(`SHEETS_APPEND_${appendRes.status}`), { status: appendRes.status });
        }
        appendedRowsCount = writePlan.appendPayload.values.length;
      }

      sheetWriteSucceeded = true;

      // STEP 4: Patch Firestore from 'pending_writeback' -> 'synced' with updated lastSyncedSheetTargetVnd baseline
      const syncedComp = { ...finalCompOut };
      for (const ck of Object.keys(effectiveEntriesByKey)) {
        if (!syncedComp[ck]) continue;
        syncedComp[ck] = {
          ...syncedComp[ck],
          lastSyncedSheetTargetVnd: syncedComp[ck].kpiTargetVnd,
          lastSyncedSheetAt: nowIso,
          sheetSyncState: 'synced',
          rowExistsOnSheet: true
        };
      }
      const syncedTargets = extractPositiveTargetsMapFromComposite(syncedComp);
      const remainingPending = Object.values(syncedComp).some((e) => e?.sheetSyncState === 'pending_writeback');
      finalSheetSyncState = remainingPending ? 'pending_writeback' : 'synced';
      finalCompOut = syncedComp;
      finalTargetsOut = syncedTargets;

      await fsPatchDoc(
        env,
        saToken,
        OPS_COLLECTIONS.KPI_TARGETS,
        docId,
        {
          targets: syncedTargets,
          targetsByCompositeKey: syncedComp,
          targetCount: Object.keys(syncedTargets).length,
          sheetSyncState: finalSheetSyncState,
          lastSyncedSheetAt: nowIso,
          conflicts: [],
          pendingWebWritebacks: [],
          updatedAt: nowIso
        },
        ['targets', 'targetsByCompositeKey', 'targetCount', 'sheetSyncState', 'lastSyncedSheetAt', 'conflicts', 'pendingWebWritebacks', 'updatedAt'],
        fetcher
      ).catch(() => null);
    } catch (err) {
      // Zero-Wipe: Firestore keeps committed targets with sheetSyncState: 'pending_writeback' for retry
      sheetWriteSucceeded = false;
      finalSheetSyncState = 'pending_writeback';
      const errStatus = Number(err?.status) || 500;
      sheetWriteWarning = `Đã lưu KPI lên Web/Firestore nhưng ghi ra Google Sheet Dòng tiền 2026-2027 thất bại (HTTP ${errStatus}: ${sanitizeOpsText(err?.message || 'SHEETS_ERROR', 80)}). Dữ liệu được bảo toàn ở trạng thái pending_writeback để đồng bộ lại.`;
    }
  }

  return kpiJson({
    ok: true,
    dataEnv: targetEnv,
    ym,
    periodYm: ym,
    docId,
    kpiVersion: saved.kpiVersion || 1,
    snapshotHistory: Array.isArray(saved.snapshotHistory) ? saved.snapshotHistory : [],
    copiedFromYm: explicitCopyFromYm || '',
    source: saved.source || (isFounderKpiEditor ? 'founder_manual' : 'accountant_general_manual'),
    manualOverride: true,
    editedByFounder: isFounderKpiEditor,
    editedByAccountantGeneral: !isFounderKpiEditor && rbac.role === COMMISSION_RBAC_ROLES.ACCOUNTANT_GENERAL,
    sheetSyncState: finalSheetSyncState,
    sheetWriteSucceeded,
    sheetWriteWarning,
    sheetWriteSummary: {
      sheetId: useCashflow2027 ? CASHFLOW_2026_2027_SHEET_ID : '',
      gid: useCashflow2027 ? CASHFLOW_KPI_TAB_GID : '',
      updatedColECellsCount,
      appendedRowsCount,
      skippedConflictStaffIds: Object.keys(skippedLiveEntriesByKey)
    },
    protectedColumns: [...FORBIDDEN_CASHFLOW_MUTATION_COLS],
    targets: finalTargetsOut,
    targetsByCompositeKey: finalCompOut,
    targetCount: Object.keys(finalTargetsOut || {}).length,
    updatedAt: saved.updatedAt,
    updatedBy: saved.updatedBy
  }, 200, corsHeaders);
}

async function handleDryRunKpiSheetSync(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rbac = resolveKpiRbacForActor(actor, targetEnv);

  const canDryRun = rbac.role === COMMISSION_RBAC_ROLES.FOUNDER || rbac.role === COMMISSION_RBAC_ROLES.ACCOUNTANT_GENERAL;
  if (!canDryRun) {
    return kpiJson(
      {
        ok: false,
        error: 'KPI_SYNC_DRY_RUN_FORBIDDEN',
        rbacRole: rbac.role,
        message: 'Chi Founder hoac Ke toan tong hop (NV005) moi duoc chay Dry-Run dong bo KPI Sheet.'
      },
      403,
      corsHeaders
    );
  }

  const ym = normalizeYm(body?.periodYm || body?.ym || body?.month);
  const tabName = String(body?.tabName || WEB_KPI_SYNC_TAB_NAME).trim();
  const ext03Approved = Boolean(
    config?.financeLiveConfig?.kpiSheetWriteExt03Enabled === true
    && String(env?.OPS_KPI_SHEET_WRITE_EXT03_ENABLED || '').trim().toLowerCase() === 'true'
  );
  const commission2027LiveEnabled = Boolean(
    config?.financeLiveConfig?.commission2027LiveEnabled === true
  );
  // Dual Fail-Closed Gate: writeEnabled stays false until EXT-03 is explicitly approved in BOTH config & env,
  // AND canWrite additionally requires commission2027LiveEnabled === true and tab === '_WEB_KPI_SYNC_2027'.
  const writeEnabled = Boolean(body?.writeEnabled === true && ext03Approved && rbac.canSaveKpiTargets);

  let rowsForPlan = Array.isArray(body?.rows) ? body.rows : null;
  if (!rowsForPlan) {
    const kpiDocId = cleanOpsDocId(`${targetEnv}_${ym}`, 48);
    const [kpiSnap, staffRows, orderRows] = await Promise.all([
      fsGetDoc(env, saToken, OPS_COLLECTIONS.KPI_TARGETS, kpiDocId, fetcher).catch(() => null),
      listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => []),
      listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher, 3, 300).catch(() => [])
    ]);
    const targetsMap = normalizeKpiTargetsToMap(kpiSnap?.data?.targets, ym);
    const staff = buildStaffLookups(staffRows);
    const profitByStaff = new Map();

    for (const row of orderRows) {
      const o = row?.data || {};
      const recEnv = o.dataEnv === 'live' ? 'live' : 'pilot';
      if (recEnv !== targetEnv) continue;
      if (isRecordTestData(o)) continue;
      if (isOrderExcludedFromReporting(o)) continue;
      const refDate = toVnIsoDate(o.bookedDate || o.createdAt || o.orderDate || o.checkIn || '');
      if (!refDate || refDate.slice(0, 7) !== ym) continue;
      if (isOrderMissingNetForParity(o)) continue;
      const oEmail = String(o.salesEmail || o.createdBy || '').trim().toLowerCase();
      const sid = sanitizeOpsText(o.salesStaffId || staff.byEmail.get(oEmail)?.staffId || '', 24).toUpperCase();
      if (!sid) continue;
      const profit = Math.max(0, Math.round(Number(o.orderProfit) || 0));
      profitByStaff.set(sid, (profitByStaff.get(sid) || 0) + profit);
    }

    const allSids = new Set([...Object.keys(targetsMap), ...profitByStaff.keys()]);
    rowsForPlan = Array.from(allSids).sort().map((sid) => {
      const t = targetsMap[sid] || null;
      const sp = staff.byId.get(sid) || null;
      const kpiTargetVnd = t?.kpiTargetVnd ?? null;
      const eligibleProfitVnd = profitByStaff.get(sid) || 0;
      const kpiPct = kpiTargetVnd && kpiTargetVnd > 0
        ? Math.round((eligibleProfitVnd / kpiTargetVnd) * 10000) / 100
        : null;
      return {
        staffId: sid,
        staffName: t?.staffName || sp?.staffName || sid,
        branchCode: t?.branchCode || sp?.branchCode || '',
        kpiTargetVnd,
        eligibleProfitVnd,
        kpiPct
      };
    });
  }

  let existingSyncedKeys = Array.isArray(body?.existingSyncedKeys)
    ? body.existingSyncedKeys.map((k) => String(k || '').trim()).filter(Boolean)
    : [];
  if (!Array.isArray(body?.existingSyncedKeys)) {
    const priorSyncLogs = await listCollectionBounded(
      env,
      saToken,
      OPS_COLLECTIONS.KPI_SHEET_SYNC_LOGS,
      fetcher,
      2,
      200
    ).catch(() => []);
    const committedKeySet = new Set();
    for (const logRow of priorSyncLogs) {
      const ld = logRow?.data || {};
      if ((ld.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      if (String(ld.periodYm || '') !== ym) continue;
      if (ld.dryRun === false && ld.canWrite === true && Array.isArray(ld.syncedKeys)) {
        for (const k of ld.syncedKeys) {
          const clean = String(k || '').trim();
          if (clean) committedKeySet.add(clean);
        }
      }
    }
    existingSyncedKeys = Array.from(committedKeySet);
  }

  const idempotentPlan = buildIdempotentWebKpiSyncPayload({
    periodYm: ym,
    rows: rowsForPlan,
    existingSyncedKeys,
    writeEnabled,
    commission2027LiveEnabled,
    tabName,
    existingTargetSampleRows: Array.isArray(body?.existingTargetSampleRows) ? body.existingTargetSampleRows : [],
    targetColumns: Array.isArray(body?.targetColumns) ? body.targetColumns : [],
    targetRange: String(body?.targetRange || '').trim(),
    forbiddenColumnsTouched: Array.isArray(body?.forbiddenColumnsTouched) ? body.forbiddenColumnsTouched : []
  });

  // Preserve legacy EXT_03_WRITE_LOCKED_DRY_RUN token alongside T27 dual-gate reasons for 100% backward compatibility
  const blockedReasons = Array.from(new Set([
    ...idempotentPlan.blockedReasons,
    ...(writeEnabled !== true ? ['EXT_03_WRITE_LOCKED_DRY_RUN'] : [])
  ]));
  const idempotencyKeys = idempotentPlan.previewRows.map((r) => r.idempotencyKey).filter(Boolean);
  const plan = {
    ...idempotentPlan,
    blockedReasons,
    idempotencyKeys
  };

  const nowIso = new Date().toISOString();
  const logId = cleanOpsDocId(`dryrun_${targetEnv}_${ym}_${Date.now()}`, 64);
  const logDoc = {
    logId,
    action: 'dry_run_kpi_sheet_sync',
    dataEnv: targetEnv,
    periodYm: ym,
    sheetId: plan.sheetId,
    targetTabName: plan.targetTabName,
    ok: plan.ok,
    dryRun: plan.dryRun,
    canWrite: plan.canWrite,
    writeEnabled: plan.writeEnabled,
    commission2027LiveEnabled: plan.commission2027LiveEnabled,
    rowCount: plan.rowCount,
    newRowCount: plan.newRowCount,
    dedupedCount: plan.dedupedCount,
    idempotencyKeys,
    syncedKeys: (plan.canWrite && !plan.dryRun) ? plan.nextSyncedKeys : [],
    skippedDuplicateKeys: plan.skippedDuplicateKeys,
    blockedReasons,
    protectedColumns: plan.protectedColumns,
    actorEmail: actor.email || '',
    actorStaffId: actor.staffId || '',
    actorRole: rbac.role,
    createdAt: nowIso
  };

  const logSkippedReadOnlyPersona = isPilotPersonaReadOnly(actor);
  if (!logSkippedReadOnlyPersona) {
    await fsPatchDoc(
      env,
      saToken,
      OPS_COLLECTIONS.KPI_SHEET_SYNC_LOGS,
      logId,
      logDoc,
      null,
      fetcher
    );
  }

  const paged = paginateServerList(plan.previewRows, body);
  return kpiJson(
    {
      ok: plan.ok,
      ...(plan.ok ? {} : { error: blockedReasons[0] || 'KPI_SYNC_DRY_RUN_BLOCKED' }),
      dataEnv: targetEnv,
      ym,
      periodYm: ym,
      logId,
      logCollection: OPS_COLLECTIONS.KPI_SHEET_SYNC_LOGS,
      logSkippedReadOnlyPersona,
      dryRun: plan.dryRun,
      canWrite: plan.canWrite,
      writeEnabled: plan.writeEnabled,
      commission2027LiveEnabled: plan.commission2027LiveEnabled,
      sheetId: plan.sheetId,
      targetTabName: plan.targetTabName,
      protectedColumns: plan.protectedColumns,
      blockedReasons,
      rowCount: plan.rowCount,
      newRowCount: plan.newRowCount,
      idempotencyKeys,
      newRows: plan.newRows,
      skippedDuplicateKeys: plan.skippedDuplicateKeys,
      dedupedCount: plan.dedupedCount,
      nextSyncedKeys: plan.nextSyncedKeys,
      previewRows: plan.previewRows,
      items: paged.items,
      pagination: paged.pagination,
      plan,
      syncedAt: nowIso
    },
    plan.ok ? 200 : 400,
    corsHeaders
  );
}

async function handleWorkspaceDashboard(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const finCfg = config.financeLiveConfig || {};
  const mode = String(body?.mode || 'this_month').trim().toLowerCase();
  const fromIso = String(body?.fromIso || body?.fromDate || '').trim();
  const toIso = String(body?.toIso || body?.toDate || '').trim();
  const periods = resolveDashboardPeriodsVn(mode, fromIso, toIso);
  const ym = periods.currEnd.slice(0, 7);
  const todayIso = getVnDateParts().isoDate;
  const next7Iso = addDaysIso(todayIso, 7);

  const isManagerView = Boolean(actor.isSuperAdmin || actor.isManager || actor.isAccountant);
  const kpiDocId = `${targetEnv}_${ym}`;

  const reads = [
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher, 3, 300),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher, 3, 300),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.KPI_TARGETS, kpiDocId, fetcher).catch(() => null),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.OPERATING_CLOSURES, fetcher, 2, 200).catch(() => [])
  ];
  if (isManagerView) {
    reads.push(
      listCollectionBounded(env, saToken, OPS_COLLECTIONS.CUSTOMERS, fetcher, 2, 300).catch(() => []),
      listCollectionBounded(env, saToken, 'portal_ctv_accounts', fetcher, 2, 300).catch(() => [])
    );
  }
  const [orderRows, voucherRows, kpiSnap, staffRows, closureRows, customerRows = [], ctvRows = []] = await Promise.all(reads);

  const staffLookup = buildStaffLookups(staffRows);
  const staffBranchByEmail = {};
  for (const [emailKey, sp] of staffLookup.byEmail.entries()) {
    const bc = formatCanonicalBranchCode(sp?.branchCode || sp?.branch || '');
    if (emailKey && bc) staffBranchByEmail[emailKey] = bc;
  }
  const scopeOpts = { staffBranchByEmail };
  const kpiTargets = normalizeKpiTargetsToMap(kpiSnap?.data?.targets, ym);

  // Collect all non-deleted orders in targetEnv (keeping cancelled for cancelledOrdersSummary, excluding them from all active KPIs)
  const allEnvOrders = [];
  const orderBranchByCode = new Map();
  let hasAnyPartialInDash = false;
  for (const row of orderRows) {
    const d = row?.data || {};
    const orderCode = String(d.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    if (d.isDeleted === true || String(d.status || '').trim().toLowerCase() === 'deleted') continue;
    const order = { ...d, orderCode, dataEnv: recEnv };
    order._dateIso = toVnIsoDate(order.bookedDate || order.createdAt || order.orderDate || order.checkIn || '');
    order._branchCode = resolveOrderBranchCode(order, staffBranchByEmail);
    if (order._branchCode) orderBranchByCode.set(orderCode, order._branchCode);
    if (String(order.status || '').trim().toLowerCase() === 'partially_cancelled') {
      hasAnyPartialInDash = true;
    }
    allEnvOrders.push(order);
  }

  const dashSuspectOrders = allEnvOrders.filter(isSuspectStaleZeroNetOrder);
  const dashItemsByOrder = hasAnyPartialInDash
    ? collectItemsByOrder(await listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, fetcher, 3, 300).catch(() => []))
    : (dashSuspectOrders.length > 0
      ? await batchLoadReportItemsForOrders(env, saToken, dashSuspectOrders, fetcher)
      : null);
  const { activeReportingOrders: activeOrders } = buildReportingDataset(
    allEnvOrders,
    dashItemsByOrder,
    canActorSeeActualPaid(actor)
  );

  /* ---------- CASE A: SALES PRIVACY-GUARDED VIEW ---------- */
  if (!isManagerView) {
    const actorEmail = String(actor.email || '').trim().toLowerCase();
    const actorStaffId = sanitizeOpsText(
      actor.staffId || staffLookup.byEmail.get(actorEmail)?.staffId || '',
      16
    ).toUpperCase();
    const myBranchCode = formatCanonicalBranchCode(
      actor.branchCode || actor.branch || staffLookup.byEmail.get(actorEmail)?.branchCode || 'VPĐN'
    ) || 'VPĐN';

    const isMyOrder = (o) => {
      const oEmail = String(o.salesEmail || o.createdBy || '').trim().toLowerCase();
      const oSid = sanitizeOpsText(o.salesStaffId || '', 16).toUpperCase();
      return (actorEmail && oEmail === actorEmail) || (actorStaffId && oSid && oSid === actorStaffId);
    };

    const myOrdersAll = activeOrders.filter(isMyOrder);
    const myOrdersCurr = myOrdersAll.filter((o) => o._dateIso && o._dateIso >= periods.currStart && o._dateIso <= periods.currEnd);
    const myOrdersPrev = myOrdersAll.filter((o) => o._dateIso && o._dateIso >= periods.prevStart && o._dateIso <= periods.prevEnd);

    let unsentCount = 0;
    let waitingCodeCount = 0;
    let hasCodeUnreturnedCount = 0;
    let missingNetCount = 0;
    let unpaidOrdersCount = 0;
    let totalRemainingReceivable = 0;
    let overdueOrdersCount = 0;
    const pendingPaymentOrders = [];
    const upcomingOrders = [];

    for (const o of myOrdersAll) {
      const st = String(o.status || '').toLowerCase();
      const hasCode = Boolean(String(o.primarySupplierCodeRef || '').trim());
      if (st === OPS_ITEM_STATUSES.DRAFT_UNSENT || st === OPS_ITEM_STATUSES.SEND_ERROR) {
        unsentCount += 1;
      } else if (st === OPS_ITEM_STATUSES.WAITING_SUPPLIER || (!hasCode && st !== OPS_ITEM_STATUSES.COMPLETED)) {
        waitingCodeCount += 1;
      }
      if (isOrderHasCodeUnreturned(o)) {
        hasCodeUnreturnedCount += 1;
      }
      if (isOrderMissingNetForParity(o, dashItemsByOrder?.get(o.orderCode) || null)) {
        missingNetCount += 1;
      }

      const tr = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
      const ar = Math.max(0, Math.round(Number(o.actualReceived) || 0));
      const rem = Math.max(0, tr - ar);
      const ci = normalizeIsoDate(o.checkIn || '');
      if (rem > 0) {
        unpaidOrdersCount += 1;
        totalRemainingReceivable += rem;
        const isOverdue = Boolean(ci && ci <= todayIso);
        if (isOverdue) overdueOrdersCount += 1;
        pendingPaymentOrders.push({
          orderCode: o.orderCode,
          guestRepName: sanitizeOpsText(o.guestRepName || '', 80),
          primaryServiceName: sanitizeOpsText(o.primaryServiceName || '', 80),
          checkIn: ci,
          totalReceivable: tr,
          actualReceived: ar,
          remainingReceivable: rem,
          isOverdue,
          status: st
        });
      }

      if (ci && ci >= todayIso && ci <= next7Iso) {
        upcomingOrders.push({
          orderCode: o.orderCode,
          guestRepName: sanitizeOpsText(o.guestRepName || '', 80),
          primaryServiceName: sanitizeOpsText(o.primaryServiceName || '', 80),
          checkIn: ci,
          checkOut: normalizeIsoDate(o.checkOut || ''),
          primarySupplierCodeRef: sanitizeOpsText(o.primarySupplierCodeRef || '', 32),
          status: st
        });
      }
    }

    pendingPaymentOrders.sort((a, b) => b.remainingReceivable - a.remainingReceivable);
    upcomingOrders.sort((a, b) => String(a.checkIn).localeCompare(String(b.checkIn)));

    const myCurrCanonical = computeCanonicalPeriodMetrics({
      orders: myOrdersAll,
      vouchers: [],
      filters: { dateFrom: periods.currStart, dateTo: periods.currEnd },
      scope: { mode: 'sales', salesEmail: actorEmail, salesStaffId: actorStaffId },
      staffBranchByEmail,
      itemsByOrder: dashItemsByOrder
    });
    const myPrevCanonical = computeCanonicalPeriodMetrics({
      orders: myOrdersAll,
      vouchers: [],
      filters: { dateFrom: periods.prevStart, dateTo: periods.prevEnd },
      scope: { mode: 'sales', salesEmail: actorEmail, salesStaffId: actorStaffId },
      staffBranchByEmail,
      itemsByOrder: dashItemsByOrder
    });
    const myCurrFin = {
      orderProfitOperational: myCurrCanonical.orderProfitVnd,
      totalReceivable: myCurrCanonical.revenueVnd,
      actualReceived: myCurrCanonical.actualReceivedVnd,
      remainingReceivable: myCurrCanonical.businessDebt?.customerReceivableVnd || 0,
      incompleteNetOrdersCount: myCurrCanonical.incompleteNetOrdersCount
    };
    const myPrevFin = {
      orderProfitOperational: myPrevCanonical.orderProfitVnd,
      totalReceivable: myPrevCanonical.revenueVnd
    };

    const myKpiRec = (actorStaffId && kpiTargets[actorStaffId])
      || Object.values(kpiTargets).find((t) => actorEmail && String(t?.staffEmail || '').toLowerCase() === actorEmail)
      || null;
    const rawMyKpi = myKpiRec ? (myKpiRec.kpiTargetVnd ?? myKpiRec.targetProfitVnd) : null;
    const myKpiTargetVnd = Number(rawMyKpi) > 0 ? Math.round(Number(rawMyKpi)) : null;
    const myKpiPercent = myKpiTargetVnd
      ? Math.round((myCurrFin.orderProfitOperational / myKpiTargetVnd) * 1000) / 10
      : null;

    // SALES PRIVACY GUARD: compute ONLY { myRank, branchPeerCount, branchCode } — zero peer names/emails/revenue returned!
    const peerScores = new Map();
    peerScores.set(actorEmail || actorStaffId || 'self', { revenue: 0, profit: 0 });
    for (const sp of staffLookup.list) {
      if (sp.active && sp.branchCode === myBranchCode && (sp.staffEmail || sp.staffId)) {
        const key = sp.staffEmail || sp.staffId;
        if (!peerScores.has(key)) peerScores.set(key, { revenue: 0, profit: 0 });
      }
    }
    for (const o of activeOrders) {
      if (!o._dateIso || o._dateIso < periods.currStart || o._dateIso > periods.currEnd) continue;
      if (o._branchCode !== myBranchCode) continue;
      const key = String(o.salesEmail || o.createdBy || o.salesStaffId || '').trim().toLowerCase();
      if (!key) continue;
      if (!peerScores.has(key)) peerScores.set(key, { revenue: 0, profit: 0 });
      const sc = peerScores.get(key);
      sc.revenue += Math.max(0, Math.round(Number(o.totalReceivable) || 0));
      if (Number(o.netMissingCount || 0) === 0 && o.orderProfit !== null && o.orderProfit !== undefined) {
        sc.profit += Math.round(Number(o.orderProfit) || 0);
      }
    }
    const myKey = actorEmail || actorStaffId || 'self';
    const sortedKeys = Array.from(peerScores.entries())
      .sort((a, b) => (b[1].revenue - a[1].revenue) || (b[1].profit - a[1].profit))
      .map(([k]) => k);
    const rankIdx = sortedKeys.indexOf(myKey);
    const myRank = rankIdx >= 0 ? rankIdx + 1 : sortedKeys.length;
    const branchPeerCount = Math.max(1, sortedKeys.length);

    let commissionApprovedCount = 0;
    let commissionPendingCount = 0;
    let estimatedCommissionVnd = finCfg.commissionRuleConfigured === true ? 0 : null;
    for (const o of myOrdersCurr) {
      if (o.isLocked === true || String(o.commissionStatus || '').toLowerCase() === 'approved') {
        commissionApprovedCount += 1;
      } else if (isOrderPendingCommission(o)) {
        commissionPendingCount += 1;
      }
      if (estimatedCommissionVnd !== null) {
        const c = computeCommissionForOrder(o, finCfg);
        if (c.salesCommissionAmount !== null) estimatedCommissionVnd += c.salesCommissionAmount;
      }
    }

    const myAllEnvCurr = allEnvOrders.filter((o) => isMyOrder(o) && o._dateIso && o._dateIso >= periods.currStart && o._dateIso <= periods.currEnd);
    const { cancelledOrdersSummary: myCancelledOrdersSummary } = buildReportingDataset(
      myAllEnvCurr,
      dashItemsByOrder,
      false
    );

    return jsonResponse({
      ok: true,
      viewMode: 'sales',
      dataEnv: targetEnv,
      periods,
      ym,
      actorSummary: {
        name: actor.name,
        staffId: actorStaffId,
        branchCode: myBranchCode
      },
      todoCounts: {
        unsentCount,
        waitingCodeCount,
        hasCodeUnreturnedCount,
        missingNetCount
      },
      myMetrics: {
        orderProfit: myCurrFin.orderProfitOperational,
        orderProfitDelta: computePeriodDelta(myCurrFin.orderProfitOperational, myPrevFin.orderProfitOperational),
        newOrdersCount: myOrdersCurr.length,
        newOrdersDelta: computePeriodDelta(myOrdersCurr.length, myOrdersPrev.length),
        totalReceivable: myCurrFin.totalReceivable,
        totalReceivableDelta: computePeriodDelta(myCurrFin.totalReceivable, myPrevFin.totalReceivable),
        actualReceived: myCurrFin.actualReceived,
        remainingReceivable: myCurrFin.remainingReceivable,
        incompleteNetCount: myCurrFin.incompleteNetOrdersCount,
        myKpiTargetVnd,
        myKpiPercent,
        myKpiLabel: myKpiPercent !== null ? `${myKpiPercent}%` : 'Chưa giao KPI'
      },
      myBranchRank: {
        myRank,
        branchPeerCount,
        branchCode: myBranchCode
      },
      paymentTracking: {
        unpaidOrdersCount,
        totalRemainingReceivable,
        overdueOrdersCount,
        pendingPaymentOrders: pendingPaymentOrders.slice(0, 5)
      },
      scheduleAndCommission: {
        upcomingCheckInsCount: upcomingOrders.length,
        upcomingOrders: upcomingOrders.slice(0, 5),
        commissionApprovedCount,
        commissionPendingCount,
        estimatedCommissionVnd,
        commissionRuleConfigured: finCfg.commissionRuleConfigured === true
      },
      cancelledOrdersSummary: myCancelledOrdersSummary
    }, 200, corsHeaders);
  }

  /* ---------- CASE B: MANAGER / SUPERADMIN / ACCOUNTANT VIEW ---------- */
  const clamped = resolveClampedFilters(actor, body);
  const clampedBranchCode = clamped.branchCode || (clamped.branchFilter ? formatCanonicalBranchCode(clamped.branchFilter) : '');

  const scopedOrdersAll = activeOrders.filter((o) => {
    const normalized = { ...o, createdByEmail: o.createdByEmail || o.createdBy || '' };
    if (!canActorViewScopedRecord(actor, normalized, scopeOpts)) return false;
    if (clampedBranchCode && o._branchCode !== clampedBranchCode) return false;
    return true;
  });

  const ordersCurr = scopedOrdersAll.filter((o) => o._dateIso && o._dateIso >= periods.currStart && o._dateIso <= periods.currEnd);
  const ordersPrev = scopedOrdersAll.filter((o) => o._dateIso && o._dateIso >= periods.prevStart && o._dateIso <= periods.prevEnd);

  const vouchersCurr = [];
  const vouchersPrev = [];
  for (const row of voucherRows) {
    const v = row?.data || {};
    if (v.status === 'voided' || v.status === 'cancelled' || v.isDeleted === true) continue;
    const vEnv = v.dataEnv === 'live' ? 'live' : 'pilot';
    if (vEnv !== targetEnv) continue;
    const linkedOrderCode = String(v.orderCode || '').trim().toUpperCase();
    const inheritedBranch = linkedOrderCode ? (orderBranchByCode.get(linkedOrderCode) || '') : '';
    const vForScope = {
      ...v,
      branchCode: v.branchCode || formatCanonicalBranchCode(v.branch || '') || inheritedBranch,
      createdByEmail: v.createdByEmail || v.createdBy || ''
    };
    if (!canActorViewScopedRecord(actor, vForScope, scopeOpts)) continue;
    if (clampedBranchCode) {
      const vb = resolveScopedRecordBranchCode(vForScope, scopeOpts);
      if (!vb || vb !== clampedBranchCode) continue;
    }
    const vt = normalizeVoucherType(v.voucherType);
    if (vt === VOUCHER_TYPES.PAYMENT) {
      if (!isVerifiedBankCashVoucher(v)) continue;
      const evs = resolveVerifiedPaymentOutflowEvents(v);
      for (const ev of evs) {
        if (!ev.statementDate) continue;
        const rec = { voucherNo: v.voucherNo || row.id, ...v, amount: ev.amountVnd, actualPaidVnd: ev.amountVnd, statementDate: ev.statementDate };
        if (ev.statementDate >= periods.currStart && ev.statementDate <= periods.currEnd) vouchersCurr.push(rec);
        else if (ev.statementDate >= periods.prevStart && ev.statementDate <= periods.prevEnd) vouchersPrev.push(rec);
      }
      continue;
    }
    const vDate = resolveStatementTxDateIso(v) || toVnIsoDate(v.voucherDate || v.createdAt || '');
    if (!vDate) continue;
    const rec = { voucherNo: v.voucherNo || row.id, ...v };
    if (vDate >= periods.currStart && vDate <= periods.currEnd) vouchersCurr.push(rec);
    else if (vDate >= periods.prevStart && vDate <= periods.prevEnd) vouchersPrev.push(rec);
  }

  const rawCurrFin = computeThreeFinancialMetrics(ordersCurr, vouchersCurr.filter((v) => isVerifiedCashVoucher(v)), finCfg);
  const rawPrevFin = computeThreeFinancialMetrics(ordersPrev, vouchersPrev.filter((v) => isVerifiedCashVoucher(v)), finCfg);
  const currCanonical = computeCanonicalPeriodMetrics({
    orders: scopedOrdersAll,
    vouchers: vouchersCurr,
    filters: { dateFrom: periods.currStart, dateTo: periods.currEnd, branch: clampedBranchCode },
    scope: { mode: 'company' },
    staffBranchByEmail,
    itemsByOrder: dashItemsByOrder
  });
  const prevCanonical = computeCanonicalPeriodMetrics({
    orders: scopedOrdersAll,
    vouchers: vouchersPrev,
    filters: { dateFrom: periods.prevStart, dateTo: periods.prevEnd, branch: clampedBranchCode },
    scope: { mode: 'company' },
    staffBranchByEmail,
    itemsByOrder: dashItemsByOrder
  });
  const currFin = {
    ...rawCurrFin,
    totalReceivable: currCanonical.revenueVnd,
    totalPayable: currCanonical.orderCostVnd ?? rawCurrFin.totalPayable,
    orderProfitOperational: currCanonical.orderProfitVnd,
    incompleteNetOrdersCount: currCanonical.incompleteNetOrdersCount,
    actualReceived: currCanonical.actualReceivedVnd,
    actualPaid: currCanonical.actualPaidVnd ?? rawCurrFin.actualPaid,
    remainingReceivable: currCanonical.businessDebt?.customerReceivableVnd ?? rawCurrFin.remainingReceivable,
    netCashFlow: currCanonical.netCashFlowVnd ?? rawCurrFin.netCashFlow,
    operatingExpenseTotal: currCanonical.operatingExpenseVnd ?? rawCurrFin.operatingExpenseTotal,
    profitAfterOperatingExpenses: currCanonical.profitVnd
  };
  const prevFin = {
    ...rawPrevFin,
    totalReceivable: prevCanonical.revenueVnd,
    orderProfitOperational: prevCanonical.orderProfitVnd,
    actualReceived: prevCanonical.actualReceivedVnd,
    operatingExpenseTotal: prevCanonical.operatingExpenseVnd ?? rawPrevFin.operatingExpenseTotal,
    profitAfterOperatingExpenses: prevCanonical.profitVnd
  };

  // Closure status lookup (day closure for today/currEnd or period closure for ym)
  let matchedClosure = null;
  for (const row of closureRows) {
    const cd = row?.data || {};
    const cEnv = cd.dataEnv === 'live' ? 'live' : 'pilot';
    if (cEnv !== targetEnv) continue;
    if (cd.periodKey === periods.currEnd || cd.periodKey === ym) {
      if (!matchedClosure || String(cd.closedAt || '') > String(matchedClosure.closedAt || '')) {
        matchedClosure = { closureId: cd.closureId || row.id, ...cd };
      }
    }
  }
  const closureStatus = {
    isClosed: Boolean(matchedClosure),
    closureType: matchedClosure?.closureType || '',
    periodKey: matchedClosure?.periodKey || ym,
    closedAt: matchedClosure?.closedAt || '',
    closedBy: matchedClosure?.closedBy || '',
    closedByName: matchedClosure?.closedByName || '',
    totalOpex: matchedClosure ? Number(matchedClosure.totalOpex || 0) : currFin.operatingExpenseTotal
  };

  let lockedOrdersCount = 0;
  let unresolvedLoyaltyCount = 0;
  for (const o of ordersCurr) {
    if (o.isLocked === true) lockedOrdersCount += 1;
    if (UNRESOLVED_LOYALTY_STATES.includes(o.loyaltySyncState)) unresolvedLoyaltyCount += 1;
  }

  const heroOrderProfit = {
    value: currFin.orderProfitOperational,
    prevValue: prevFin.orderProfitOperational,
    delta: computePeriodDelta(currFin.orderProfitOperational, prevFin.orderProfitOperational),
    incompleteNetOrdersCount: currFin.incompleteNetOrdersCount,
    completeNetOrdersCount: Math.max(0, ordersCurr.length - currFin.incompleteNetOrdersCount),
    totalOrdersCount: ordersCurr.length,
    note: 'Chưa trừ chi phí vận hành (chỉ tính các đơn đã đủ giá NET).'
  };

  const finance4Groups = {
    group1OnOrders: {
      title: '1. Trên đơn',
      totalReceivable: currFin.totalReceivable,
      totalReceivableDelta: computePeriodDelta(currFin.totalReceivable, prevFin.totalReceivable),
      totalPayable: currFin.totalPayable,
      orderProfitOperational: currFin.orderProfitOperational,
      incompleteNetOrdersCount: currFin.incompleteNetOrdersCount,
      ordersCount: ordersCurr.length,
      ordersCountDelta: computePeriodDelta(ordersCurr.length, ordersPrev.length)
    },
    group2CashAndDebt: {
      title: '2. Dòng tiền & công nợ',
      actualReceived: currFin.actualReceived,
      actualReceivedDelta: computePeriodDelta(currFin.actualReceived, prevFin.actualReceived),
      actualPaid: currFin.actualPaid,
      remainingReceivable: currFin.remainingReceivable,
      remainingPayable: Math.max(0, currFin.totalPayable - currFin.actualPaid),
      netCashFlow: currFin.netCashFlow
    },
    group3OperatingExpenses: {
      title: '3. Chi phí vận hành',
      totalOpex: currFin.operatingExpenseTotal,
      totalOpexDelta: computePeriodDelta(currFin.operatingExpenseTotal, prevFin.operatingExpenseTotal),
      byGroup: OPEX_GROUP_ORDER.map((grp) => ({
        group: grp,
        label: OPEX_GROUP_LABELS[grp],
        amount: Number(currFin.operatingExpensesByGroup?.[grp] || 0)
      })),
      profitAfterOperatingExpenses: currFin.profitAfterOperatingExpenses,
      profitAfterOpexDelta: computePeriodDelta(currFin.profitAfterOperatingExpenses, prevFin.profitAfterOperatingExpenses),
      closureStatus
    },
    group4ReconcileAndExport: {
      title: '4. Đối soát & Xuất Excel',
      vatConfigured: currFin.vatConfigured,
      accountingGrossProfit: currFin.accountingGrossProfit,
      lockedOrdersCount,
      unlockedOrdersCount: Math.max(0, ordersCurr.length - lockedOrdersCount),
      unresolvedLoyaltyCount
    }
  };

  // Branch profit breakdown (VPĐN, VPPT, VPHN, ONLINE)
  const branchMap = new Map();
  for (const bm of CANONICAL_BRANCH_META) {
    branchMap.set(bm.code, {
      branchCode: bm.code,
      branchLabel: bm.label,
      orderProfit: 0,
      totalReceivable: 0,
      ordersCount: 0,
      incompleteNetCount: 0
    });
  }
  for (const o of ordersCurr) {
    const bc = o._branchCode || 'VPĐN';
    if (!branchMap.has(bc)) {
      branchMap.set(bc, {
        branchCode: bc,
        branchLabel: bc,
        orderProfit: 0,
        totalReceivable: 0,
        ordersCount: 0,
        incompleteNetCount: 0
      });
    }
    const bRec = branchMap.get(bc);
    bRec.ordersCount += 1;
    bRec.totalReceivable += Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    if (Number(o.netMissingCount || 0) === 0 && o.orderProfit !== null && o.orderProfit !== undefined) {
      bRec.orderProfit += Math.round(Number(o.orderProfit) || 0);
    } else {
      bRec.incompleteNetCount += 1;
    }
  }
  const positiveProfitSum = Array.from(branchMap.values()).reduce((s, b) => s + Math.max(0, b.orderProfit), 0);
  const branchProfitBreakdown = Array.from(branchMap.values()).map((b) => ({
    ...b,
    sharePct: positiveProfitSum > 0 ? Math.round((Math.max(0, b.orderProfit) / positiveProfitSum) * 1000) / 10 : 0
  }));

  // Attention points across active scoped orders
  let missingNetCount = 0;
  let overdueDebtCount = 0;
  let waitingCodeCount = 0;
  let hasCodeUnreturnedCount = 0;
  let unsentOrdersCount = 0;
  let pendingCommissionCount = 0;
  let pendingDeleteRequestsCount = 0;
  let allUnresolvedLoyalty = 0;
  for (const o of scopedOrdersAll) {
    if (isOrderMissingNetForParity(o, dashItemsByOrder?.get(o.orderCode) || null)) {
      missingNetCount += 1;
    }
    const tr = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    const ar = Math.max(0, Math.round(Number(o.actualReceived) || 0));
    const ci = normalizeIsoDate(o.checkIn || '');
    if (tr > ar && ci && ci <= todayIso) overdueDebtCount += 1;
    const st = String(o.status || '').toLowerCase();
    if (st === OPS_ITEM_STATUSES.WAITING_SUPPLIER) waitingCodeCount += 1;
    if (isOrderHasCodeUnreturned(o)) hasCodeUnreturnedCount += 1;
    if (st === OPS_ITEM_STATUSES.DRAFT_UNSENT || st === OPS_ITEM_STATUSES.SEND_ERROR) unsentOrdersCount += 1;
    if (o.deleteRequested === true) pendingDeleteRequestsCount += 1;
    if (UNRESOLVED_LOYALTY_STATES.includes(o.loyaltySyncState)) allUnresolvedLoyalty += 1;
  }

  // Pilot Bug C fix: unify pendingCommissionCount strictly to current selected period (ordersCurr / ym) + Fail-Closed branch + pending status
  for (const o of ordersCurr) {
    if (isOrderPendingCommission(o)) pendingCommissionCount += 1;
  }

  const pendingCommissionFilterParams = {
    subTab: 'commissions',
    tab: 'pending',
    commissionTab: 'pending',
    status: 'pending',
    ym,
    month: ym,
    branchCode: clampedBranchCode,
    branch: clampedBranchCode
  };

  const attentionPoints = {
    missingNetCount,
    overdueDebtCount,
    waitingCodeCount,
    hasCodeUnreturnedCount,
    unsentOrdersCount,
    pendingCommissionCount,
    pendingDeleteRequestsCount,
    unresolvedLoyaltyCount: allUnresolvedLoyalty,
    items: [
      { key: 'missing_net', label: 'Đơn thiếu giá NET', count: missingNetCount, tone: missingNetCount > 0 ? 'warn' : 'ok', targetRoute: 'orders', filterParams: { netFilter: 'missing_net', excludeCancelled: true, ...(clampedBranchCode ? { branch: clampedBranchCode } : {}) } },
      { key: 'overdue_debt', label: 'Công nợ quá hạn check-in', count: overdueDebtCount, tone: overdueDebtCount > 0 ? 'danger' : 'ok', targetRoute: 'orders', filterParams: { debtFilter: 'overdue_debt', excludeCancelled: true, ...(clampedBranchCode ? { branch: clampedBranchCode } : {}) } },
      { key: 'waiting_code', label: 'Chờ NCC trả CODE', count: waitingCodeCount, tone: waitingCodeCount > 0 ? 'warn' : 'ok', targetRoute: 'orders', filterParams: { status: 'waiting_supplier', excludeCancelled: true, ...(clampedBranchCode ? { branch: clampedBranchCode } : {}) } },
      { key: 'has_code_unreturned', label: 'Có code chưa trả khách', count: hasCodeUnreturnedCount, tone: hasCodeUnreturnedCount > 0 ? 'warn' : 'ok', targetRoute: 'orders', filterParams: { todoFilter: 'has_code_unreturned', excludeCancelled: true, ...(clampedBranchCode ? { branch: clampedBranchCode } : {}) } },
      { key: 'unsent_orders', label: 'Đơn nháp chưa gửi / lỗi gửi', count: unsentOrdersCount, tone: unsentOrdersCount > 0 ? 'warn' : 'ok', targetRoute: 'orders', filterParams: { todoFilter: 'unsent_orders', excludeCancelled: true, ...(clampedBranchCode ? { branch: clampedBranchCode } : {}) } },
      { key: 'pending_commission', label: 'Chờ chốt hoa hồng', count: pendingCommissionCount, tone: pendingCommissionCount > 0 ? 'neutral' : 'ok', targetRoute: 'finance', filterParams: pendingCommissionFilterParams },
      { key: 'pending_delete', label: 'Yêu cầu xóa đơn chờ duyệt', count: pendingDeleteRequestsCount, tone: pendingDeleteRequestsCount > 0 ? 'danger' : 'ok', targetRoute: 'orders', filterParams: {} }
    ]
  };

  // Top Staff (default sorted by % KPI achievement keyed by NVxxx; missing KPI -> null & 'Chưa giao KPI', NEVER 0%)
  const staffAgg = new Map();
  for (const o of ordersCurr) {
    const email = String(o.salesEmail || o.createdBy || '').trim().toLowerCase();
    const rawSid = sanitizeOpsText(o.salesStaffId || '', 16).toUpperCase();
    const profile = (rawSid && staffLookup.byId.get(rawSid)) || (email && staffLookup.byEmail.get(email)) || null;
    const staffId = rawSid || profile?.staffId || '';
    const key = staffId || email || sanitizeOpsText(o.salesName || 'unknown', 60);
    if (!staffAgg.has(key)) {
      staffAgg.set(key, {
        staffId,
        staffName: pickBestStaffDisplayName({
          profile,
          orderSalesName: o.salesName,
          email,
          staffId,
          fallback: 'Nhân viên'
        }),
        staffEmail: email || profile?.staffEmail || '',
        branchCode: o._branchCode || profile?.branchCode || 'VPĐN',
        orderProfit: 0,
        totalReceivable: 0,
        ordersCount: 0,
        incompleteNetCount: 0
      });
    } else {
      const existingRec = staffAgg.get(key);
      existingRec.staffName = pickBestStaffDisplayName({
        profile,
        orderSalesName: o.salesName,
        email,
        staffId,
        prevName: existingRec.staffName,
        fallback: 'Nhân viên'
      });
    }
    const rec = staffAgg.get(key);
    rec.ordersCount += 1;
    rec.totalReceivable += Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    if (Number(o.netMissingCount || 0) === 0 && o.orderProfit !== null && o.orderProfit !== undefined) {
      rec.orderProfit += Math.round(Number(o.orderProfit) || 0);
    } else {
      rec.incompleteNetCount += 1;
    }
  }

  const topStaff = Array.from(staffAgg.values()).map((s) => {
    const kpiRec = (s.staffId && kpiTargets[s.staffId])
      || Object.values(kpiTargets).find((t) => s.staffEmail && String(t?.staffEmail || '').toLowerCase() === s.staffEmail)
      || null;
    const rawStaffKpi = kpiRec ? (kpiRec.kpiTargetVnd ?? kpiRec.targetProfitVnd) : null;
    const targetProfitVnd = Number(rawStaffKpi) > 0
      ? Math.round(Number(rawStaffKpi))
      : null;
    const kpiPercent = targetProfitVnd !== null
      ? Math.round((s.orderProfit / targetProfitVnd) * 1000) / 10
      : null;
    return {
      ...s,
      kpiTargetVnd: targetProfitVnd,
      kpiPercent,
      kpiLabel: kpiPercent !== null ? `${kpiPercent}%` : 'Chưa giao KPI'
    };
  });

  topStaff.sort((a, b) => {
    const aHas = a.kpiPercent !== null;
    const bHas = b.kpiPercent !== null;
    if (aHas && bHas && b.kpiPercent !== a.kpiPercent) return b.kpiPercent - a.kpiPercent;
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (b.orderProfit !== a.orderProfit) return b.orderProfit - a.orderProfit;
    return b.ordersCount - a.ordersCount;
  });

  // Top Customers: completed non-cancelled orders only, multi-service order counted ONCE, retail KHxxxx + CTV CTVxxxx, ZERO phone numbers!
  const custCodeById = new Map();
  for (const row of customerRows) {
    const d = row?.data || {};
    const id = d.customerId || row.id;
    if (id && d.customerCode) custCodeById.set(id, sanitizeOpsText(d.customerCode, 24).toUpperCase());
  }
  const ctvCodeByUid = new Map();
  for (const row of ctvRows) {
    const d = row?.data || {};
    const uid = d.uid || row.id;
    if (uid && d.ctvCode) ctvCodeByUid.set(uid, sanitizeOpsText(d.ctvCode, 24).toUpperCase());
  }

  const custAgg = new Map();
  for (const o of ordersCurr) {
    if (o.status !== OPS_ITEM_STATUSES.COMPLETED) continue;
    const isCtv = Boolean(o.ctvUid || o.ctvCode || o.ctvName || String(o.customerType || '').toUpperCase() === 'CTV');
    const customerType = isCtv ? 'CTV' : 'RETAIL';
    const displayCode = isCtv
      ? sanitizeOpsText(o.ctvCode || (o.ctvUid ? ctvCodeByUid.get(o.ctvUid) : '') || '', 24).toUpperCase() || 'CTV'
      : sanitizeOpsText(o.customerCode || (o.customerId ? custCodeById.get(o.customerId) : '') || '', 24).toUpperCase() || 'KH';
    const customerName = isCtv
      ? sanitizeOpsText(o.ctvName || o.guestRepName || 'CTV', 120)
      : sanitizeOpsText(o.guestRepName || 'Khách lẻ', 120);
    const key = isCtv
      ? `CTV:${o.ctvUid || (displayCode !== 'CTV' ? displayCode : foldVi(customerName))}`
      : `RETAIL:${o.customerId || (displayCode !== 'KH' ? displayCode : foldVi(customerName))}`;

    if (!custAgg.has(key)) {
      custAgg.set(key, {
        customerKey: key,
        customerType,
        displayCode,
        customerName,
        completedOrdersCount: 0,
        totalSpend: 0,
        totalProfit: 0
      });
    }
    const cRec = custAgg.get(key);
    cRec.completedOrdersCount += 1; // Multi-service order is 1 doc -> counted ONCE
    cRec.totalSpend += Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    if (Number(o.netMissingCount || 0) === 0 && o.orderProfit !== null && o.orderProfit !== undefined) {
      cRec.totalProfit += Math.round(Number(o.orderProfit) || 0);
    }
  }

  const topCustomers = Array.from(custAgg.values())
    .sort((a, b) => (b.totalSpend - a.totalSpend) || (b.completedOrdersCount - a.completedOrdersCount));

  const scopedAllEnvCurr = allEnvOrders.filter((o) => {
    const normalized = { ...o, createdByEmail: o.createdByEmail || o.createdBy || '' };
    if (!canActorViewScopedRecord(actor, normalized, scopeOpts)) return false;
    if (clampedBranchCode && o._branchCode !== clampedBranchCode) return false;
    return Boolean(o._dateIso && o._dateIso >= periods.currStart && o._dateIso <= periods.currEnd);
  });
  const { cancelledOrdersSummary: mgrCancelledOrdersSummary } = buildReportingDataset(
    scopedAllEnvCurr,
    dashItemsByOrder,
    canActorSeeActualPaid(actor)
  );

  return jsonResponse({
    ok: true,
    viewMode: 'manager',
    dataEnv: targetEnv,
    scope: clamped.scope,
    periods,
    ym,
    branchFilter: clampedBranchCode,
    heroOrderProfit,
    finance4Groups,
    branchProfitBreakdown,
    attentionPoints,
    topStaff,
    topCustomers,
    cancelledOrdersSummary: mgrCancelledOrdersSummary
  }, 200, corsHeaders);
}

/* ==================== ISSUE #7: MONTHLY MY ORDERS EXPORT (XLSX & DUAL-DRIVER GSHEET) ==================== */

const MONTHLY_CURRENCY_KEYS = new Set([
  'totalReceivable',
  'actualReceived',
  'totalPayable',
  'totalNet',
  'actualPaid',
  'remainingPayable',
  'orderProfit',
  'remainingReceivable'
]);

export const KIEU_GIANG_23_COLUMNS = Object.freeze([
  { key: 'stt', header: 'STT', type: 'number', width: 8 },
  { key: 'orderCode', header: 'Mã yêu cầu', type: 'string', width: 16 },
  { key: 'bookingDate', header: 'Ngày đặt', type: 'date', width: 14 },
  { key: 'checkIn', header: 'Ngày đi', type: 'date', width: 14 },
  { key: 'checkOut', header: 'Ngày về', type: 'date', width: 14 },
  { key: 'guestRepName', header: 'Khách hàng', type: 'string', width: 24, wrapText: true },
  { key: 'guestPhone', header: 'Số điện thoại', type: 'string', width: 16 },
  { key: 'ctvName', header: 'CTV / Nguồn', type: 'string', width: 20 },
  { key: 'serviceName', header: 'Dịch vụ / Khách sạn', type: 'string', width: 30, wrapText: true },
  { key: 'roomSummary', header: 'Hạng phòng / Chi tiết', type: 'string', width: 28, wrapText: true },
  { key: 'supplierCodeRef', header: 'CODE NCC', type: 'string', width: 16 },
  { key: 'qty', header: 'SL', type: 'number', width: 8 },
  { key: 'roomNights', header: 'Đêm phòng', type: 'number', width: 12 },
  { key: 'totalReceivable', header: 'Tổng thu', type: 'number', width: 18, sumFormula: true },
  { key: 'actualReceived', header: 'Thực thu', type: 'number', width: 18, sumFormula: true },
  { key: 'remainingReceivable', header: 'Còn phải thu', type: 'number', width: 18, sumFormula: true },
  { key: 'totalNet', header: 'Tổng chi (NET)', type: 'number', width: 18, sumFormula: true },
  { key: 'actualPaid', header: 'Thực chi', type: 'number', width: 18, sumFormula: true },
  { key: 'remainingPayable', header: 'Còn phải chi', type: 'number', width: 18, sumFormula: true },
  { key: 'orderProfit', header: 'Lợi nhuận', type: 'number', width: 18, sumFormula: true },
  { key: 'creatorName', header: 'Người tạo', type: 'string', width: 20 },
  { key: 'note', header: 'Ghi chú', type: 'string', width: 28, wrapText: true },
  { key: 'operatorName', header: 'Nhân viên Điều hành', type: 'string', width: 20 }
]);

function normalizePureOrderCode(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const exact = s.match(/(TIMES(?:BK|TD|DVL)[A-Z0-9]+)/i);
  if (exact) return exact[1].toUpperCase();
  const firstLine = s.split(/\r?\n/)[0].replace(/^[^:]*:\s*/, '').trim();
  return firstLine.toUpperCase();
}

function normalizeLeadingZeroPhoneText(raw) {
  const s = String(raw ?? '').trim().replace(/^'+/, '');
  return sanitizeOpsText(s, 32);
}

function computeOrderRoomNights(order = {}, activeItems = [], qty = 0) {
  const direct = Number(order.roomNights ?? order.totalRoomNights);
  if (Number.isFinite(direct) && direct >= 0) return Math.round(direct);
  let fromItems = 0;
  for (const it of activeItems) {
    const rn = Number(it?.roomNights ?? it?.nights);
    if (Number.isFinite(rn) && rn > 0) {
      fromItems += Math.round(rn);
    } else if (it?.checkIn && it?.checkOut) {
      const a = Date.parse(String(it.checkIn).slice(0, 10));
      const b = Date.parse(String(it.checkOut).slice(0, 10));
      if (Number.isFinite(a) && Number.isFinite(b) && b > a) {
        const nights = Math.round((b - a) / 86400000);
        const itemQty = Math.max(1, Number(it.quantity ?? it.qty ?? it.rooms) || 1);
        fromItems += nights * itemQty;
      }
    }
  }
  if (fromItems > 0) return fromItems;
  const ci = Date.parse(String(order.checkIn || '').slice(0, 10));
  const co = Date.parse(String(order.checkOut || '').slice(0, 10));
  if (Number.isFinite(ci) && Number.isFinite(co) && co > ci) {
    const nights = Math.round((co - ci) / 86400000);
    return nights * Math.max(1, qty || 1);
  }
  return 0;
}

function stripViToFileSlug(raw = '') {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
}

export function buildSalesYearExportFileName({ staffId = '', staffName = '', year = '', month = '', ym = '' } = {}) {
  const vnNow = getVnDateParts();
  let yyyy = String(year || '').trim();
  let mm = String(month || '').trim();
  const cleanYm = String(ym || '').trim();
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(cleanYm)) {
    yyyy = cleanYm.slice(0, 4);
    mm = cleanYm.slice(5, 7);
  } else {
    yyyy = /^\d{4}$/.test(yyyy) ? yyyy : String(vnNow.yyyy);
    const mNum = Number(mm);
    mm = (Number.isInteger(mNum) && mNum >= 1 && mNum <= 12) ? String(mNum).padStart(2, '0') : String(vnNow.mm).padStart(2, '0');
  }
  const cleanStaffId = cleanOpsDocId(String(staffId || 'NV000').trim().toUpperCase(), 16).replace(/[^A-Z0-9_-]/g, '') || 'NV000';
  const asciiName = stripViToFileSlug(staffName || cleanStaffId) || cleanStaffId;
  const sheetBaseName = `TimesTravel_DonHang_${cleanStaffId}_${asciiName}_${yyyy}`;
  return {
    yyyy,
    mm,
    ym: `${yyyy}-${mm}`,
    staffId: cleanStaffId,
    sheetBaseName,
    xlsxFileName: `${sheetBaseName}_T${mm}.xlsx`,
    tabName: `T${mm} EXPORT ${yyyy}`
  };
}

const SALES_14_NUMERIC_KEYS = new Set([
  'totalReceivableVnd',
  'totalPayableVnd',
  'profitVnd',
  'estimatedCommissionDisplay',
  'remainingReceivableVnd'
]);

const SALES_14_DATE_KEYS = new Set([
  'checkIn',
  'checkOut',
  'bookingDate'
]);

function escapeCsvCell(val) {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildSalesExport14SheetValuesMatrix({ columns = SALES_EXPORT_14_COLUMNS, rows = [] } = {}) {
  const cols = (Array.isArray(columns) && columns.length === SALES_EXPORT_14_COLUMNS.length
    ? columns
    : SALES_EXPORT_14_COLUMNS);
  const headerValues = cols.map((col) => sanitizeExcelCellValue(col.header || col.key, 120));
  const dataValues = (Array.isArray(rows) ? rows : []).map((row) => cols.map((col) => {
    const rawVal = row?.[col.key];
    if (rawVal === '' || rawVal === null || rawVal === undefined) return '';
    if (SALES_14_NUMERIC_KEYS.has(col.key) && typeof rawVal === 'number' && Number.isFinite(rawVal)) {
      return Math.round(rawVal);
    }
    return sanitizeExcelCellValue(rawVal, 400);
  }));
  return [headerValues, ...dataValues];
}

export function buildSalesExport14Csv({ columns = SALES_EXPORT_14_COLUMNS, rows = [] } = {}) {
  const matrix = buildSalesExport14SheetValuesMatrix({ columns, rows });
  return matrix.map((rowArr) => rowArr.map(escapeCsvCell).join(',')).join('\r\n');
}

/**
 * T21-M08: Canonical 14-column Sales/SEO Order Export model (JSON + Excel/CSV + Google Sheets values matrix).
 * - Uses SALES_EXPORT_14_COLUMNS in exact order (14 cols).
 * - HARD-STRIPS all 13 dropped columns (SĐT, Email, Nhóm khách, Nhóm/Thị trường, Ghi chú, Người tạo,
 *   Nhân viên Điều hành, Thực thu, Thực chi, Còn phải chi, Số lượng, Đêm phòng, Hạng phòng) — ZERO blank/hidden/formula leak.
 * - Single row per order (multi-room orders NEVER double-count totals).
 * - CODE strictly in its own column (comma-separated if multiple CODEs, never concatenated with Mã nội bộ).
 * - Hoa hồng dự kiến computed read-only from approved commission rule; missing NET/data -> 'Chờ NET' / 'Chờ đủ dữ liệu' (NEVER fake 0).
 */
export function buildSalesExport14Model(orders = [], {
  year = '',
  month = '',
  ym = '',
  itemsByOrder = new Map(),
  financeLiveConfig = {}
} = {}) {
  const vnNow = getVnDateParts();
  let yyyy = String(year || '').trim();
  let mm = String(month || '').trim();
  const hasExplicitYm = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym || '').trim());
  const hasExplicitYearMonth = /^\d{4}$/.test(yyyy) && Number(mm) >= 1 && Number(mm) <= 12;

  if (hasExplicitYm) {
    yyyy = String(ym).trim().slice(0, 4);
    mm = String(ym).trim().slice(5, 7);
  } else if (hasExplicitYearMonth) {
    mm = String(Number(mm)).padStart(2, '0');
  } else {
    yyyy = /^\d{4}$/.test(yyyy) ? yyyy : String(vnNow.yyyy);
    const mNum = Number(mm);
    mm = (Number.isInteger(mNum) && mNum >= 1 && mNum <= 12) ? String(mNum).padStart(2, '0') : String(vnNow.mm).padStart(2, '0');
  }
  const targetYm = `${yyyy}-${mm}`;
  const tabName = `T${mm} EXPORT ${yyyy}`;
  const filterByTargetYm = hasExplicitYm || hasExplicitYearMonth;

  // Idempotent single-row deduplication per pure orderCode (multi-room orders NEVER double-count)
  const dedupedMap = new Map();
  for (const raw of (Array.isArray(orders) ? orders : [])) {
    if (!raw || raw.isDeleted === true || raw.status === 'deleted') continue;
    const pureCode = normalizePureOrderCode(raw.orderCode || raw.code || '');
    if (!pureCode) continue;
    const bookedIso = extractOrderBookedIsoVn({
      bookedDate: raw.bookedDate || raw.bookingDate || '',
      bookedAt: raw.bookedAt || '',
      createdAt: raw.createdAt || ''
    });
    if (filterByTargetYm && bookedIso && bookedIso.slice(0, 7) !== targetYm) continue;
    if (!dedupedMap.has(pureCode)) {
      dedupedMap.set(pureCode, { ...raw, _pureCode: pureCode, _bookedIso: bookedIso });
    }
  }

  const sortedOrders = Array.from(dedupedMap.values())
    .sort((a, b) => a._pureCode.localeCompare(b._pureCode));

  let sumReceivableVnd = 0;
  let sumPayableVnd = 0;
  let sumProfitVnd = 0;
  let sumRemainingReceivableVnd = 0;
  let sumCommissionReadyVnd = 0;
  let missingNetOrdersCount = 0;
  let pendingCommissionOrdersCount = 0;

  const columns = SALES_EXPORT_14_COLUMNS.map((c) => ({
    ...c,
    type: SALES_14_NUMERIC_KEYS.has(c.key)
      ? 'number'
      : (SALES_14_DATE_KEYS.has(c.key) ? 'date' : 'string')
  }));

  const rows = sortedOrders.map((rawOrder) => {
    const code = rawOrder._pureCode;
    const orderItems = itemsByOrder instanceof Map
      ? (itemsByOrder.get(code) || [])
      : (Array.isArray(itemsByOrder?.[code]) ? itemsByOrder[code] : (Array.isArray(rawOrder.items) ? rawOrder.items : []));
    const o = reconcileOrderForExportOrReport(rawOrder, orderItems);
    const activeItems = orderItems.filter((it) => it && it.itemStatus !== 'cancelled' && it.status !== 'cancelled');

    const supplierNames = Array.from(new Set(
      activeItems
        .map((it) => sanitizeOpsText(it.supplierName || it.serviceName || it.title || '', 100))
        .filter(Boolean)
    ));
    const isCancelledOrder = isCancelledOrderForExport(o);
    const rawSupplierSummary = supplierNames.length > 0
      ? supplierNames.join(' · ')
      : sanitizeOpsText(o.primaryServiceName || o.serviceName || o.orderTitle || '', 140);
    const supplierSummary = isCancelledOrder && !/\[ĐÃ HỦY\]/i.test(rawSupplierSummary)
      ? sanitizeOpsText(rawSupplierSummary ? `[ĐÃ HỦY] ${rawSupplierSummary}` : '[ĐÃ HỦY]', 160)
      : rawSupplierSummary;

    const rawCodeCandidates = [];
    for (const it of activeItems) {
      if (Array.isArray(it.supplierCodes)) rawCodeCandidates.push(...it.supplierCodes);
      if (it.supplierCodeRef) rawCodeCandidates.push(it.supplierCodeRef);
    }
    if (rawCodeCandidates.length === 0) {
      if (Array.isArray(o.supplierCodes)) rawCodeCandidates.push(...o.supplierCodes);
      if (o.primarySupplierCodeRef) rawCodeCandidates.push(o.primarySupplierCodeRef);
      if (o.supplierCodeRef) rawCodeCandidates.push(o.supplierCodeRef);
    }
    const supplierCodeRef = formatSupplierCodesDisplay(rawCodeCandidates.join(','));

    const guestRepName = sanitizeOpsText(o.guestRepName || o.guestName || '', 120);

    const itemCheckIns = activeItems.map((it) => String(it.checkIn || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    const itemCheckOuts = activeItems.map((it) => String(it.checkOut || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    const checkIn = String(o.checkIn || '').slice(0, 10) || itemCheckIns[0] || '';
    const checkOut = String(o.checkOut || '').slice(0, 10) || itemCheckOuts[itemCheckOuts.length - 1] || '';

    const totalReceivableVnd = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    const actualReceivedInternal = Math.max(0, Math.round(Number(o.actualReceived) || 0));
    const remainingReceivableVnd = Math.max(
      0,
      Math.round(Number(o.remainingReceivable ?? Math.max(0, totalReceivableVnd - actualReceivedInternal)) || 0)
    );

    const hasMissingNet = isOrderMissingNetForParity(o, orderItems);
    const totalPayableVnd = hasMissingNet
      ? 'Chờ NET'
      : Math.max(0, Math.round(Number(o.totalPayable ?? o.totalNet) || 0));
    const profitVnd = hasMissingNet
      ? 'Chờ NET'
      : Math.round(Number(o.orderProfit !== undefined && o.orderProfit !== null ? o.orderProfit : (totalReceivableVnd - Number(totalPayableVnd))) || 0);

    let estimatedCommissionDisplay;
    if (isCancelledOrder) {
      estimatedCommissionDisplay = 0;
    } else if (hasMissingNet) {
      estimatedCommissionDisplay = 'Chờ NET';
      pendingCommissionOrdersCount += 1;
    } else if (!hasValidSellPrice(o)) {
      estimatedCommissionDisplay = 'Chờ đủ dữ liệu';
      pendingCommissionOrdersCount += 1;
    } else {
      const comm = computeCommissionForOrder(
        { ...o, orderProfit: profitVnd, netMissingCount: 0 },
        financeLiveConfig
      );
      if (comm.calcStatus === 'ready' && comm.salesCommissionAmount !== null) {
        estimatedCommissionDisplay = comm.salesCommissionAmount;
        sumCommissionReadyVnd += comm.salesCommissionAmount;
      } else if (Array.isArray(comm.blockers) && comm.blockers.includes('ORDER_NET_INCOMPLETE')) {
        estimatedCommissionDisplay = 'Chờ NET';
        pendingCommissionOrdersCount += 1;
      } else {
        estimatedCommissionDisplay = 'Chờ đủ dữ liệu';
        pendingCommissionOrdersCount += 1;
      }
    }

    const buyerDisplayName = sanitizeOpsText(
      o.buyerDisplayName || o.buyerName || o.ctvName || o.agencyName || o.guestRepName || o.guestName || 'Khách lẻ',
      120
    );
    const customerSource = sanitizeOpsText(o.customerSource || o.source || o.leadSource || '', 80);
    const bookingDate = o._bookedIso || String(o.bookingDate || o.bookedDate || '').slice(0, 10);

    if (!isCancelledOrder) {
      sumReceivableVnd += totalReceivableVnd;
      sumRemainingReceivableVnd += remainingReceivableVnd;
      if (hasMissingNet) {
        missingNetOrdersCount += 1;
      } else {
        sumPayableVnd += Number(totalPayableVnd);
        sumProfitVnd += Number(profitVnd);
      }
    }

    // Strictly emit ONLY the 14 canonical keys (ZERO forbidden columns!)
    return {
      orderCode: code,
      supplierSummary,
      supplierCodeRef,
      guestRepName,
      checkIn,
      checkOut,
      totalReceivableVnd,
      totalPayableVnd,
      profitVnd,
      estimatedCommissionDisplay,
      remainingReceivableVnd,
      buyerDisplayName,
      customerSource,
      bookingDate
    };
  });

  const sheetValuesMatrix = buildSalesExport14SheetValuesMatrix({ columns, rows });
  const csvPayload = buildSalesExport14Csv({ columns, rows });

  return {
    format: 'sales_14',
    ym: targetYm,
    year: yyyy,
    month: mm,
    tabName,
    canSeeActualPaid: false,
    columnCount: columns.length,
    columns,
    headers: columns.map((c) => c.header),
    forbiddenColumnsStripped: [...SALES_EXPORT_FORBIDDEN_COLUMNS],
    rows,
    sheetValuesMatrix,
    csvPayload,
    missingNetOrdersCount,
    pendingCommissionOrdersCount,
    totals: {
      orderCount: rows.length,
      totalReceivableVnd: sumReceivableVnd,
      totalPayableVnd: sumPayableVnd,
      profitVnd: sumProfitVnd,
      remainingReceivableVnd: sumRemainingReceivableVnd,
      estimatedCommissionReadyVnd: sumCommissionReadyVnd
    }
  };
}

function isCancelledOrderForExport(o) {
  if (!o || typeof o !== 'object') return false;
  if (o.isCancelled === true || o.isDeleted === true) return true;
  const st = String(o.status ?? o.orderStatus ?? '').trim().toLowerCase();
  if (st === OPS_ITEM_STATUSES.CANCELLED || st === 'cancelled' || st === 'deleted') return true;
  return /\[ĐÃ HỦY\]/i.test(String(o.note || ''));
}

const SAFE_REPORT_SUMMARY_FORMULA_RE = /^(?:SUM\([A-Z]+\d+:[A-Z]+\d+\)|SUMIF\([A-Z]+\d+:[A-Z]+\d+,"<>\*\[ĐÃ HỦY\]\*",[A-Z]+\d+:[A-Z]+\d+\))$/i;

export function buildKieuGiang23SheetValuesMatrix({ columns = KIEU_GIANG_23_COLUMNS, summaryTopRow = {}, rows = [] } = {}) {
  const summaryValues = columns.map((col) => {
    const rawVal = summaryTopRow?.[col.key];
    if (rawVal && typeof rawVal === 'object' && typeof rawVal.formula === 'string' && SAFE_REPORT_SUMMARY_FORMULA_RE.test(rawVal.formula.trim())) {
      return `=${rawVal.formula.trim()}`;
    }
    return '';
  });
  const headerValues = columns.map((col) => sanitizeExcelCellValue(col.header || col.key, 120));
  const dataValues = (Array.isArray(rows) ? rows : []).map((row) => columns.map((col) => {
    const rawVal = row?.[col.key];
    if (rawVal === '' || rawVal === null || rawVal === undefined) return '';
    if (col.type === 'number' && Number.isFinite(Number(rawVal))) {
      return Number(rawVal);
    }
    const cleanStr = sanitizeExcelCellValue(rawVal, 400);
    if (col.type === 'string' && /^0\d+$/.test(cleanStr)) {
      return `'${cleanStr}`;
    }
    return cleanStr;
  }));
  return [summaryValues, headerValues, ...dataValues];
}

function formatRoomLinesBedConfigsForExport(roomLines = []) {
  if (!Array.isArray(roomLines) || !roomLines.length) return '';
  const hasAnyBedConfigs = roomLines.some((rl) => Array.isArray(rl?.bedConfigs) && rl.bedConfigs.length > 0);
  if (!hasAnyBedConfigs) return '';
  return roomLines.map((rl) => {
    if (!rl || typeof rl !== 'object') return '';
    const rName = sanitizeOpsText(rl.roomName || rl.label || '', 80);
    if (Array.isArray(rl.bedConfigs) && rl.bedConfigs.length > 0) {
      const cfgTxt = rl.bedConfigs
        .filter((c) => c && typeof c === 'object')
        .map((c) => {
          const q = Math.max(1, Math.floor(Number(c.qty ?? c.rooms ?? 1) || 1));
          const bt = sanitizeOpsText(c.bedType || c.bedPreference || 'Double', 24) || 'Double';
          const hasEb = c.extraBed === true || Number(c.extraBedCount || 0) > 0;
          return `${q} ${bt}${hasEb ? ' (có giường phụ)' : ''}`;
        })
        .join(' + ');
      if (rName && cfgTxt) return `${rName} (${cfgTxt})`;
      return rName || cfgTxt;
    }
    const q = Math.max(1, Math.floor(Number(rl.qty ?? rl.rooms ?? 1) || 1));
    const bt = sanitizeOpsText(rl.bedType || rl.bedPreference || '', 24);
    const hasEb = rl.hasExtraBed === true || rl.extraBed === true || Number(rl.extraBedQty || 0) > 0;
    const suffix = bt ? `${q} ${bt}${hasEb ? ' (có giường phụ)' : ''}` : (q > 1 ? `x${q}` : '');
    return rName && suffix ? `${rName} (${suffix})` : (rName || suffix);
  }).filter(Boolean).join(', ');
}

function formatItemRoomSummaryForExport(it) {
  if (!it || typeof it !== 'object') return '';
  const fromBedConfigs = formatRoomLinesBedConfigsForExport(it.roomLines);
  if (fromBedConfigs) return sanitizeOpsText(fromBedConfigs, 180);
  return sanitizeOpsText(it.roomSummary || it.roomType || it.roomName || it.detail || '', 120);
}

/**
 * v6.8.25 (#17): Shared 23-column A-W Kiều Giang export model for BOTH .xlsx & Google Sheets.
 * - Row 1: ONLY =SUM(...) formulas for money columns (0 'Còn X đơn Chờ NET' banner).
 * - Row 2: Exact 23 headers A-W matching T11 EXPORT 2026.
 * - Row 3+: Pure TIMESBKxxxx in Col B, leading-zero phone text in Col G, creatorName in Col U, operatorName in Col W ('' if unassigned).
 * - RBAC Sales invariant: when !canSeeActualPaid, actualPaid (Col R) and remainingPayable (Col S) are strictly '' in both Row 1 and all data rows.
 */
export function buildKieuGiang23ExportModel(orders = [], {
  actor = {},
  year = '',
  month = '',
  ym = '',
  itemsByOrder = new Map(),
  existingManualNotesByOrderCode = {}
} = {}) {
  const vnNow = getVnDateParts();
  let yyyy = String(year || '').trim();
  let mm = String(month || '').trim();
  const hasExplicitYm = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym || '').trim());
  const hasExplicitYearMonth = /^\d{4}$/.test(yyyy) && Number(mm) >= 1 && Number(mm) <= 12;

  if (hasExplicitYm) {
    yyyy = String(ym).trim().slice(0, 4);
    mm = String(ym).trim().slice(5, 7);
  } else if (hasExplicitYearMonth) {
    mm = String(Number(mm)).padStart(2, '0');
  } else {
    yyyy = /^\d{4}$/.test(yyyy) ? yyyy : String(vnNow.yyyy);
    const mNum = Number(mm);
    mm = (Number.isInteger(mNum) && mNum >= 1 && mNum <= 12) ? String(mNum).padStart(2, '0') : String(vnNow.mm).padStart(2, '0');
  }
  const targetYm = `${yyyy}-${mm}`;
  const tabName = `T${mm} EXPORT ${yyyy}`;
  const filterByTargetYm = hasExplicitYm || hasExplicitYearMonth;

  const canSeeActualPaid = Boolean(
    actor
    && actor.canSeeActualPaid !== false
    && (canActorSeeActualPaid(actor) || actor.canSeeActualPaid === true)
  );
  const notesMap = existingManualNotesByOrderCode && typeof existingManualNotesByOrderCode === 'object'
    ? existingManualNotesByOrderCode
    : {};

  // Idempotent deduplication by pure orderCode (prevents duplicate rows on re-export)
  const dedupedMap = new Map();
  for (const raw of (Array.isArray(orders) ? orders : [])) {
    if (!raw || raw.isDeleted === true || raw.status === 'deleted') continue;
    const pureCode = normalizePureOrderCode(raw.orderCode || raw.code || '');
    if (!pureCode) continue;
    const bookedIso = extractOrderBookedIsoVn({
      bookedDate: raw.bookedDate || raw.bookingDate || '',
      bookedAt: raw.bookedAt || '',
      createdAt: raw.createdAt || ''
    });
    if (filterByTargetYm && bookedIso && bookedIso.slice(0, 7) !== targetYm) continue;
    if (!dedupedMap.has(pureCode)) {
      dedupedMap.set(pureCode, { ...raw, _pureCode: pureCode, _bookedIso: bookedIso });
    }
  }

  const sortedOrders = Array.from(dedupedMap.values())
    .sort((a, b) => a._pureCode.localeCompare(b._pureCode));

  let sumReceivable = 0;
  let sumActualReceived = 0;
  let sumRemainingReceivable = 0;
  let sumNet = 0;
  let sumActualPaid = 0;
  let sumRemainingPayable = 0;
  let sumProfit = 0;
  let missingNetOrdersCount = 0;

  const rows = sortedOrders.map((rawOrder, idx) => {
    const code = rawOrder._pureCode;
    const orderItems = itemsByOrder instanceof Map
      ? (itemsByOrder.get(code) || [])
      : (Array.isArray(itemsByOrder?.[code]) ? itemsByOrder[code] : (Array.isArray(rawOrder.items) ? rawOrder.items : []));
    const o = reconcileOrderForExportOrReport(rawOrder, orderItems);
    const activeItems = orderItems.filter((it) => it && it.itemStatus !== 'cancelled' && it.status !== 'cancelled');

    const serviceName = activeItems.length
      ? activeItems.map((it) => sanitizeOpsText(it.supplierName || it.serviceName || it.title || '', 80)).filter(Boolean).join(' · ')
      : sanitizeOpsText(o.serviceName || o.primaryServiceName || o.orderTitle || '', 120);

    const roomSummary = activeItems.length
      ? activeItems.map((it) => formatItemRoomSummaryForExport(it)).filter(Boolean).join(' · ')
      : sanitizeOpsText(
        formatRoomLinesBedConfigsForExport(o.roomLines) || o.roomSummary || o.roomType || '',
        180
      );

    const itemCodes = Array.from(new Set(
      activeItems.map((it) => sanitizeOpsText(it.supplierCodeRef || '', 40)).filter(Boolean)
    ));
    const supplierCodeRef = itemCodes.length
      ? itemCodes.join(', ')
      : sanitizeOpsText(o.supplierCodeRef || o.primarySupplierCodeRef || '', 80);

    const derivedItemsQty = activeItems.reduce((sum, it) => {
      if (Array.isArray(it?.roomLines) && it.roomLines.length > 0) {
        return sum + it.roomLines.reduce((rs, rl) => rs + Math.max(0, Number(rl?.qty ?? rl?.rooms ?? 0) || 0), 0);
      }
      return sum + Math.max(0, Number(it?.roomsCount ?? it?.qty ?? it?.quantity ?? 1) || 0);
    }, 0);
    const qty = Math.max(0, Number(o.qty ?? o.totalRooms ?? o.quantity) || derivedItemsQty || activeItems.length || 0);
    const roomNights = computeOrderRoomNights(o, activeItems, qty);

    const tr = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    const ar = Math.max(0, Math.round(Number(o.actualReceived) || 0));
    const remRec = Math.max(0, Math.round(Number(o.remainingReceivable ?? Math.max(0, tr - ar)) || 0));

    const isCancelledOrder = isCancelledOrderForExport(o);
    const hasMissingNet = !isCancelledOrder && (
      o.hasCompleteNet === false
      || Number(o.netMissingCount || 0) > 0
      || String(o.netStatus || '').trim().toLowerCase() === 'missing'
      || o.orderProfit === null
      || (o.totalPayable === undefined && o.totalNet === undefined && (o.orderProfit === null || o.orderProfit === undefined))
    );
    const netNum = hasMissingNet ? '' : Math.max(0, Math.round(Number(o.totalNet ?? o.totalPayable) || 0));
    const apNum = Math.max(0, Math.round(Number(o.actualPaid) || 0));
    const creditOffsetNum = Math.max(0, Math.round(Number(o.creditOffsetVnd) || 0));
    const actualPaid = canSeeActualPaid ? apNum : '';
    const remainingPayable = canSeeActualPaid
      ? (hasMissingNet ? '' : Math.max(0, Math.round(Number(o.remainingPayable ?? Math.max(0, Number(netNum) - apNum - creditOffsetNum)) || 0)))
      : '';
    const orderProfit = hasMissingNet
      ? ''
      : Math.round(Number(o.orderProfit !== undefined && o.orderProfit !== null ? o.orderProfit : (tr - Number(netNum))) || 0);
    const hasManualNoteKey = Object.prototype.hasOwnProperty.call(notesMap, code);
    const rawNote = hasManualNoteKey
      ? sanitizeOpsText(notesMap[code] ?? '', 300)
      : sanitizeOpsText(o.manualPrivateNote ?? o.note ?? '', 300);
    const note = isCancelledOrder && !/\[ĐÃ HỦY\]/i.test(rawNote)
      ? sanitizeOpsText(rawNote ? `[ĐÃ HỦY] ${rawNote}` : '[ĐÃ HỦY]', 300)
      : rawNote;

    if (!isCancelledOrder) {
      sumReceivable += tr;
      sumActualReceived += ar;
      sumRemainingReceivable += remRec;
      if (hasMissingNet) {
        missingNetOrdersCount += 1;
      } else {
        sumNet += Number(netNum);
        sumProfit += Number(orderProfit);
        if (canSeeActualPaid && typeof remainingPayable === 'number') {
          sumRemainingPayable += remainingPayable;
        }
      }
      if (canSeeActualPaid) {
        sumActualPaid += apNum;
      }
    }

    const creatorName = sanitizeOpsText(
      o.creatorName || o.createdByName || o.salesStaffName || o.salesName || '',
      80
    );
    const operatorName = sanitizeOpsText(
      o.operatorName || o.assignedOperatorName || '',
      80
    );

    return {
      stt: idx + 1,
      orderCode: code,
      bookingDate: o._bookedIso || String(o.bookingDate || o.bookedDate || '').slice(0, 10),
      checkIn: String(o.checkIn || '').slice(0, 10),
      checkOut: String(o.checkOut || '').slice(0, 10),
      guestRepName: sanitizeOpsText(o.guestRepName || o.guestName || '', 80),
      guestPhone: normalizeLeadingZeroPhoneText(o.guestPhone || ''),
      ctvName: sanitizeOpsText(o.ctvName || o.customerSource || o.source || '', 60),
      serviceName,
      roomSummary,
      supplierCodeRef,
      qty,
      roomNights,
      totalReceivable: tr,
      actualReceived: ar,
      remainingReceivable: remRec,
      totalNet: netNum,
      actualPaid,
      remainingPayable,
      orderProfit,
      creatorName,
      note,
      operatorName,
      isCancelled: isCancelledOrder,
      orderStatus: isCancelledOrder ? 'cancelled' : String(o.status || 'confirmed').trim().toLowerCase()
    };
  });

  const lastRow = Math.max(3, rows.length + 2);
  const summaryTopRow = {};
  KIEU_GIANG_23_COLUMNS.forEach((col, cIdx) => {
    if (!col.sumFormula) {
      summaryTopRow[col.key] = '';
      return;
    }
    if (!canSeeActualPaid && (col.key === 'actualPaid' || col.key === 'remainingPayable')) {
      summaryTopRow[col.key] = '';
      return;
    }
    const letter = colIndexToSheetLetter(cIdx);
    const sumVal = rows.reduce((acc, r) => {
      if (isCancelledOrderForExport(r)) return acc;
      const n = Number(r?.[col.key]);
      return acc + (r?.[col.key] !== '' && Number.isFinite(n) ? n : 0);
    }, 0);
    summaryTopRow[col.key] = {
      formula: `SUMIF(V3:V${lastRow},"<>*[ĐÃ HỦY]*",${letter}3:${letter}${lastRow})`,
      value: Math.round(sumVal)
    };
  });

  const columns = KIEU_GIANG_23_COLUMNS.map((c) => ({ ...c }));
  const sheetValuesMatrix = buildKieuGiang23SheetValuesMatrix({ columns, summaryTopRow, rows });

  return {
    format: 'kieu_giang_23',
    ym: targetYm,
    year: yyyy,
    month: mm,
    tabName,
    canSeeActualPaid,
    columnCount: columns.length,
    columns,
    headers: columns.map((c) => c.header),
    summaryTopRow,
    rows,
    sheetValuesMatrix,
    missingNetOrdersCount,
    totals: {
      orderCount: rows.length,
      totalReceivable: sumReceivable,
      actualReceived: sumActualReceived,
      remainingReceivable: sumRemainingReceivable,
      totalNet: sumNet,
      ...(canSeeActualPaid ? { actualPaid: sumActualPaid, remainingPayable: sumRemainingPayable } : {}),
      orderProfit: sumProfit
    }
  };
}

function colIndexToSheetLetter(idx) {
  let n = idx + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out || 'A';
}

function normalizeManualNotesPatch(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const key of Object.keys(raw)) {
    if (!Object.prototype.hasOwnProperty.call(raw, key)) continue;
    const code = cleanOpsDocId(String(key || '').trim().toUpperCase(), 48);
    if (!code) continue;
    out[code] = sanitizeOpsText(raw[key] ?? '', 300);
  }
  return out;
}

function toSheetRawCellValue(col, rawVal) {
  if (col?.type === 'number' && rawVal !== null && rawVal !== undefined && rawVal !== '' && Number.isFinite(Number(rawVal))) {
    return Number(rawVal);
  }
  return sanitizeExcelCellValue(rawVal ?? '', 400);
}

function extractOrderBookedIsoVn(order = {}) {
  const rawBd = String(order.bookedDate || '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(rawBd)) return rawBd;
  const ts = Date.parse(order.bookedAt || order.createdAt || '');
  if (Number.isFinite(ts)) return getVnDateParts(ts).isoDate;
  return '';
}

function chunkArray(arr = [], size = 100) {
  const chunks = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

async function releaseOpsLeaseLock(env, saToken, lockId, fetcher) {
  if (!lockId) return;
  await fsPatchDoc(
    env,
    saToken,
    OPS_COLLECTIONS.IDEMPOTENCY,
    lockId,
    { released: true, releasedAt: new Date().toISOString() },
    ['released', 'releasedAt'],
    fetcher
  ).catch(() => null);
}

async function syncMonthlyOrdersToGoogleSheetsDriverA({
  env,
  saToken,
  fetcher,
  driveFolderId,
  sheetBaseName,
  tabName,
  yyyy,
  effectiveStaffId,
  targetStaffEmail = '',
  targetSpreadsheetId = '',
  isKieuGiang23 = false,
  isSales14 = false,
  financeLiveConfig = {},
  staffProfileSnap,
  matchedOrders,
  itemsByOrder,
  exportActor,
  ym,
  manualNotesPatch
}) {
  assertNotForbiddenTemplateSheet(driveFolderId);
  if (targetSpreadsheetId) {
    assertNotForbiddenTemplateSheet(targetSpreadsheetId);
  }
  if (await containsForbiddenPriceSheet(driveFolderId)) {
    throw Object.assign(new Error('FORBIDDEN_PRICE_SHEET_ID'), { status: 403, code: 'FORBIDDEN_PRICE_SHEET_ID' });
  }

  const googleToken = await getGoogleSheetsDriveSaToken(env, fetcher);
  const authHeaders = { Authorization: `Bearer ${googleToken}`, 'Content-Type': 'application/json' };
  const existingSheetsCache = (staffProfileSnap?.exists && staffProfileSnap.data?.monthlyExportSheets && typeof staffProfileSnap.data.monthlyExportSheets === 'object')
    ? staffProfileSnap.data.monthlyExportSheets
    : {};
  const cachedEntry = existingSheetsCache[yyyy] || null;

  let spreadsheetId = sanitizeOpsText(targetSpreadsheetId || cachedEntry?.spreadsheetId || '', 120);
  let spreadsheetUrl = sanitizeOpsText(cachedEntry?.webViewLink || cachedEntry?.spreadsheetUrl || '', 300);
  let metaJson = null;

  // 1. Verify cached spreadsheetId if present
  if (spreadsheetId) {
    assertNotForbiddenTemplateSheet(spreadsheetId);
    if (await isForbiddenTargetSheetId(spreadsheetId)) {
      throw Object.assign(new Error('FORBIDDEN_PRICE_SHEET_ID'), { status: 403, code: 'FORBIDDEN_PRICE_SHEET_ID' });
    }
    const metaRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,sheets.properties(sheetId,title)`,
      { method: 'GET', headers: { Authorization: `Bearer ${googleToken}` } }
    );
    if (metaRes.ok) {
      metaJson = await metaRes.json();
      spreadsheetUrl = metaJson?.spreadsheetUrl || spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
    } else {
      spreadsheetId = '';
      spreadsheetUrl = '';
    }
  }

  // 2. Search-Before-Create inside internal Sales Export Root Folder (0 anyoneWithLink, 0 cross-Sales sharing!)
  if (!spreadsheetId) {
    const safeName = sheetBaseName.replace(/'/g, '');
    const safeFolder = driveFolderId.replace(/'/g, '');
    const q = `name='${safeName}' and '${safeFolder}' in parents and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`;
    const listUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true`;
    const listRes = await fetcher(listUrl, { method: 'GET', headers: { Authorization: `Bearer ${googleToken}` } });
    if (!listRes.ok) {
      throw Object.assign(new Error(`DRIVE_SEARCH_FAILED_${listRes.status}`), { status: 502, code: 'DRIVE_SEARCH_FAILED' });
    }
    const listJson = await listRes.json().catch(() => ({}));
    const hit = Array.isArray(listJson?.files) && listJson.files.length ? listJson.files[0] : null;
    if (hit?.id) {
      spreadsheetId = String(hit.id);
      spreadsheetUrl = String(hit.webViewLink || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`);
    } else {
      const createRes = await fetcher(
        'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink&supportsAllDrives=true',
        {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            name: sheetBaseName,
            mimeType: 'application/vnd.google-apps.spreadsheet',
            parents: [driveFolderId]
          })
        }
      );
      if (!createRes.ok) {
        throw Object.assign(new Error(`DRIVE_CREATE_FAILED_${createRes.status}`), { status: 502, code: 'DRIVE_CREATE_FAILED' });
      }
      const created = await createRes.json().catch(() => ({}));
      spreadsheetId = String(created?.id || '');
      spreadsheetUrl = String(created?.webViewLink || (spreadsheetId ? `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit` : ''));

      // Grant private per-Sales writer permission ONLY to this Sales's own email (0 anyoneWithLink, 0 peer Sales)
      const ownEmail = String(targetStaffEmail || '').trim().toLowerCase();
      if ((isKieuGiang23 || isSales14) && spreadsheetId && ownEmail && ownEmail.includes('@')) {
        await fetcher(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}/permissions?sendNotificationEmail=false&supportsAllDrives=true`,
          {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              type: 'user',
              role: 'writer',
              emailAddress: ownEmail
            })
          }
        ).catch(() => null);
      }
    }
  }

  if (!spreadsheetId) {
    throw Object.assign(new Error('MISSING_SPREADSHEET_ID'), { status: 502, code: 'DRIVE_CREATE_FAILED' });
  }
  assertNotForbiddenTemplateSheet(spreadsheetId);
  if (await isForbiddenTargetSheetId(spreadsheetId)) {
    throw Object.assign(new Error('FORBIDDEN_PRICE_SHEET_ID'), { status: 403, code: 'FORBIDDEN_PRICE_SHEET_ID' });
  }

  // 3. Load spreadsheet metadata & find or create tab T<MM> EXPORT <YYYY>
  if (!metaJson) {
    const metaRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,sheets.properties(sheetId,title)`,
      { method: 'GET', headers: { Authorization: `Bearer ${googleToken}` } }
    );
    if (!metaRes.ok) {
      throw Object.assign(new Error(`SHEETS_META_FAILED_${metaRes.status}`), { status: 502, code: 'SHEETS_META_FAILED' });
    }
    metaJson = await metaRes.json().catch(() => ({}));
    if (metaJson?.spreadsheetUrl) spreadsheetUrl = metaJson.spreadsheetUrl;
  }

  const sheetsList = Array.isArray(metaJson?.sheets) ? metaJson.sheets : [];
  const existingTab = sheetsList.find((s) => String(s?.properties?.title || '') === tabName);
  let targetSheetId = existingTab?.properties?.sheetId ?? null;
  let tabExisted = Boolean(existingTab);

  if (!tabExisted) {
    const addRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          requests: [{ addSheet: { properties: { title: tabName } } }]
        })
      }
    );
    if (!addRes.ok) {
      throw Object.assign(new Error(`SHEETS_ADD_TAB_FAILED_${addRes.status}`), { status: 502, code: 'SHEETS_ADD_TAB_FAILED' });
    }
    const addJson = await addRes.json().catch(() => ({}));
    targetSheetId = addJson?.replies?.[0]?.addSheet?.properties?.sheetId ?? null;
  }

  // 4. Read existing Column 13 'Note' (or legacy 'Ghi chú riêng (Nhập tay)') by Column 2 'Mã Code' BEFORE writing
  // Strictly NEVER fallback noteIdx to headerRow.length - 1 (which is 'Nhân viên Điều hành' in Kiều Giang 23-col template!)
  const existingSheetNotes = {};
  let previousTotalRows = 0;
  if (tabExisted) {
    const readRange = encodeURIComponent(`'${tabName}'!A2:Z2000`);
    const valRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${readRange}?valueRenderOption=UNFORMATTED_VALUE`,
      { method: 'GET', headers: { Authorization: `Bearer ${googleToken}` } }
    );
    if (valRes.ok) {
      const valJson = await valRes.json().catch(() => ({}));
      const rawValues = Array.isArray(valJson?.values) ? valJson.values : [];
      if (rawValues.length > 0) {
        previousTotalRows = rawValues.length + 1; // +1 for Row 1 summary
        const headerRow = Array.isArray(rawValues[0]) ? rawValues[0] : [];
        let codeIdx = headerRow.findIndex((h) => {
          const fh = foldVi(h);
          return fh === 'ma yeu cau' || fh === 'ma code' || fh === 'ma noi bo';
        });
        if (codeIdx < 0) codeIdx = 1; // Column B fallback
        const noteIdx = headerRow.findIndex((h) => {
          const fh = foldVi(h);
          return fh === 'ghi chu' || fh === 'note' || fh.includes('ghi chu rieng');
        });
        for (let r = 1; r < rawValues.length; r++) {
          const rowArr = Array.isArray(rawValues[r]) ? rawValues[r] : [];
          const code = extractOrderCodeFromCodeCell(rowArr[codeIdx]);
          if (!code) continue;
          if (noteIdx >= 0) {
            const rawNote = String(rowArr[noteIdx] ?? '').trim();
            existingSheetNotes[code] = sanitizeOpsText(rawNote, 300);
          }
        }
      }
    }
  }

  // Merge existing sheet manual notes + explicit patch (preserves unpatched notes AND honors explicit '' deletes)
  const mergedNotes = { ...existingSheetNotes, ...manualNotesPatch };
  const spec = isSales14
    ? buildSalesExport14Model(matchedOrders, {
      ym,
      itemsByOrder,
      financeLiveConfig
    })
    : (isKieuGiang23
      ? buildKieuGiang23ExportModel(matchedOrders, {
        actor: exportActor,
        ym,
        itemsByOrder,
        existingManualNotesByOrderCode: mergedNotes
      })
      : buildMonthlyMyOrdersExportSpec({
        orders: matchedOrders,
        itemsByOrder,
        actor: exportActor,
        ym,
        existingManualNotesByOrderCode: mergedNotes
      }));

  const preservedManualNotesCount = isSales14
    ? 0
    : spec.rows.reduce(
      (cnt, r) => cnt + (String(r.note ?? r.manualPrivateNote ?? '').trim() ? 1 : 0),
      0
    );

  // 5. Build 2D values matrix
  //    - sales_14: Row 1 = Exact 14 Headers, Row 2+ = 14-column Data Rows (ZERO dropped cols, RAW input)
  //    - kieu_giang_23 / legacy: Row 1 = Summary Top Row, Row 2 = Headers, Row 3+ = Data Rows
  let valuesMatrix;
  let valueInputOption = 'RAW';
  if (isSales14) {
    valuesMatrix = spec.sheetValuesMatrix;
    valueInputOption = 'RAW';
  } else if (isKieuGiang23) {
    valuesMatrix = spec.sheetValuesMatrix;
    valueInputOption = 'USER_ENTERED';
  } else {
    const summaryValues = spec.columns.map((col) => toSheetRawCellValue(col, spec.summaryTopRow?.[col.key] ?? ''));
    const headerValues = spec.columns.map((col) => sanitizeExcelCellValue(col.header || col.key, 120));
    const dataValues = spec.rows.map((row) => spec.columns.map((col) => toSheetRawCellValue(col, row?.[col.key] ?? '')));
    valuesMatrix = [summaryValues, headerValues, ...dataValues];
  }
  const endColLetter = colIndexToSheetLetter(Math.max(0, spec.columns.length - 1));
  const writtenRange = `'${tabName}'!A1:${endColLetter}${valuesMatrix.length}`;

  const writeRes = await fetcher(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        valueInputOption,
        data: [
          {
            range: writtenRange,
            majorDimension: 'ROWS',
            values: valuesMatrix
          }
        ]
      })
    }
  );
  if (!writeRes.ok) {
    throw Object.assign(new Error(`SHEETS_WRITE_FAILED_${writeRes.status}`), { status: 502, code: 'SHEETS_WRITE_FAILED' });
  }

  // 5b. T21-M08 Live readback verification for sales_14 (never claims success without verifying written headers & rows)
  let verifiedReadback = false;
  let readbackRowCount = valuesMatrix.length;
  if (isSales14) {
    const verifyRes = await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(writtenRange)}?valueRenderOption=UNFORMATTED_VALUE`,
      { method: 'GET', headers: { Authorization: `Bearer ${googleToken}` } }
    );
    if (!verifyRes || !verifyRes.ok) {
      throw Object.assign(
        new Error(`SHEETS_READBACK_VERIFY_FAILED_${verifyRes?.status || 0}`),
        { status: 502, code: 'SHEETS_READBACK_VERIFY_FAILED' }
      );
    }
    const verifyJson = await verifyRes.json().catch(() => ({}));
    const readValues = Array.isArray(verifyJson?.values) ? verifyJson.values : [];
    const readHeaders = Array.isArray(readValues[0]) ? readValues[0].map((v) => String(v ?? '').trim()) : [];
    const expectedHeaders = spec.headers;
    const headersMatch = readHeaders.length === expectedHeaders.length
      && expectedHeaders.every((h, idx) => readHeaders[idx] === h);
    if (!headersMatch || readValues.length < valuesMatrix.length) {
      throw Object.assign(
        new Error('SHEETS_READBACK_HEADER_OR_ROW_MISMATCH'),
        { status: 502, code: 'SHEETS_READBACK_VERIFY_FAILED' }
      );
    }
    verifiedReadback = true;
    readbackRowCount = readValues.length;
  }

  // 6. Sheet formatting & stale cell cleanup
  if (targetSheetId !== null && targetSheetId !== undefined) {
    const rowEnd = Math.max(isSales14 ? 2 : 3, valuesMatrix.length);
    const colEnd = spec.columns.length;
    const thinGrayBorder = { style: 'SOLID', width: 1, color: { red: 0.82, green: 0.835, blue: 0.859 } };
    const formatRequests = [
      // M35.12: Enforce en_US spreadsheet locale so comma thousands (1,000,000) display identically across vi_VN/en_US accounts
      {
        updateSpreadsheetProperties: {
          properties: { locale: 'en_US' },
          fields: 'locale'
        }
      },
      ...(isSales14
        ? [
          {
            updateSheetProperties: {
              properties: { sheetId: targetSheetId, gridProperties: { frozenRowCount: 1 } },
              fields: 'gridProperties.frozenRowCount'
            }
          },
          {
            repeatCell: {
              range: { sheetId: targetSheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: colEnd },
              cell: {
                userEnteredFormat: {
                  backgroundColor: { red: 0.639, green: 0.086, blue: 0.294 },
                  textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } },
                  wrapStrategy: 'WRAP',
                  horizontalAlignment: 'CENTER',
                  verticalAlignment: 'MIDDLE'
                }
              },
              fields: 'userEnteredFormat(backgroundColor,textFormat,wrapStrategy,horizontalAlignment,verticalAlignment)'
            }
          },
          {
            updateBorders: {
              range: { sheetId: targetSheetId, startRowIndex: 0, endRowIndex: rowEnd, startColumnIndex: 0, endColumnIndex: colEnd },
              top: thinGrayBorder,
              bottom: thinGrayBorder,
              left: thinGrayBorder,
              right: thinGrayBorder,
              innerHorizontal: thinGrayBorder,
              innerVertical: thinGrayBorder
            }
          },
          // Hard-clear any legacy columns O..Z so dropped columns never linger on an existing tab
          {
            updateCells: {
              range: {
                sheetId: targetSheetId,
                startRowIndex: 0,
                endRowIndex: Math.max(rowEnd, previousTotalRows + 5),
                startColumnIndex: colEnd,
                endColumnIndex: 26
              },
              fields: 'userEnteredValue'
            }
          }
        ]
        : [
          {
            updateSheetProperties: {
              properties: { sheetId: targetSheetId, gridProperties: { frozenRowCount: 2 } },
              fields: 'gridProperties.frozenRowCount'
            }
          },
          {
            repeatCell: {
              range: { sheetId: targetSheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: colEnd },
              cell: {
                userEnteredFormat: {
                  backgroundColor: { red: 0.996, green: 0.953, blue: 0.78 },
                  textFormat: { bold: true, foregroundColor: { red: 0.067, green: 0.094, blue: 0.153 } },
                  wrapStrategy: 'WRAP',
                  verticalAlignment: 'MIDDLE'
                }
              },
              fields: 'userEnteredFormat(backgroundColor,textFormat,wrapStrategy,verticalAlignment)'
            }
          },
          {
            repeatCell: {
              range: { sheetId: targetSheetId, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 0, endColumnIndex: colEnd },
              cell: {
                userEnteredFormat: {
                  backgroundColor: { red: 0.639, green: 0.086, blue: 0.294 },
                  textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } },
                  wrapStrategy: 'WRAP',
                  horizontalAlignment: 'CENTER',
                  verticalAlignment: 'MIDDLE'
                }
              },
              fields: 'userEnteredFormat(backgroundColor,textFormat,wrapStrategy,horizontalAlignment,verticalAlignment)'
            }
          },
          {
            updateBorders: {
              range: { sheetId: targetSheetId, startRowIndex: 0, endRowIndex: rowEnd, startColumnIndex: 0, endColumnIndex: colEnd },
              top: thinGrayBorder,
              bottom: thinGrayBorder,
              left: thinGrayBorder,
              right: thinGrayBorder,
              innerHorizontal: thinGrayBorder,
              innerVertical: thinGrayBorder
            }
          }
        ])
    ];

    const numStartRow = isSales14 ? 1 : 0;
    const dataStartRow = isSales14 ? 1 : 2;
    spec.columns.forEach((col, colIdx) => {
      if (col.type === 'number' || MONTHLY_CURRENCY_KEYS.has(col.key)) {
        formatRequests.push({
          repeatCell: {
            range: {
              sheetId: targetSheetId,
              startRowIndex: numStartRow,
              endRowIndex: rowEnd,
              startColumnIndex: colIdx,
              endColumnIndex: colIdx + 1
            },
            cell: {
              userEnteredFormat: {
                numberFormat: { type: 'NUMBER', pattern: '#,##0;-#,##0;0' },
                horizontalAlignment: 'RIGHT'
              }
            },
            fields: 'userEnteredFormat(numberFormat,horizontalAlignment)'
          }
        });
      } else if (col.type === 'date') {
        formatRequests.push({
          repeatCell: {
            range: {
              sheetId: targetSheetId,
              startRowIndex: dataStartRow,
              endRowIndex: rowEnd,
              startColumnIndex: colIdx,
              endColumnIndex: colIdx + 1
            },
            cell: {
              userEnteredFormat: {
                numberFormat: { type: 'DATE', pattern: 'dd/mm/yyyy' },
                horizontalAlignment: 'CENTER'
              }
            },
            fields: 'userEnteredFormat(numberFormat,horizontalAlignment)'
          }
        });
      } else if (col.wrapText === true) {
        formatRequests.push({
          repeatCell: {
            range: {
              sheetId: targetSheetId,
              startRowIndex: dataStartRow,
              endRowIndex: rowEnd,
              startColumnIndex: colIdx,
              endColumnIndex: colIdx + 1
            },
            cell: {
              userEnteredFormat: {
                wrapStrategy: 'WRAP',
                verticalAlignment: 'TOP'
              }
            },
            fields: 'userEnteredFormat(wrapStrategy,verticalAlignment)'
          }
        });
      }
    });

    if (previousTotalRows > valuesMatrix.length) {
      formatRequests.push({
        updateCells: {
          range: {
            sheetId: targetSheetId,
            startRowIndex: valuesMatrix.length,
            endRowIndex: previousTotalRows + 5,
            startColumnIndex: 0,
            endColumnIndex: Math.max(26, spec.columns.length)
          },
          fields: 'userEnteredValue'
        }
      });
    }

    await fetcher(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ requests: formatRequests })
      }
    ).catch(() => null);
  }

  const tabUrl = (targetSheetId !== null && targetSheetId !== undefined && spreadsheetUrl)
    ? `${spreadsheetUrl.replace(/#gid=\d+$/, '')}#gid=${targetSheetId}`
    : spreadsheetUrl;
  const persistedAt = new Date().toISOString();

  // 7. Cache spreadsheetId & tabUrl onto ops_staff_profiles/{staffId} AND ops_system_config/sales_export_workbook_{staffId}_{yyyy}
  if (staffProfileSnap?.exists && effectiveStaffId) {
    const nextCache = {
      ...existingSheetsCache,
      [yyyy]: {
        spreadsheetId,
        fileName: sheetBaseName,
        webViewLink: spreadsheetUrl,
        tabUrl,
        lastTabName: tabName,
        sheetId: targetSheetId,
        updatedAt: persistedAt
      }
    };
    await fsPatchDoc(
      env,
      saToken,
      OPS_COLLECTIONS.STAFF_PROFILES,
      effectiveStaffId,
      { monthlyExportSheets: nextCache },
      ['monthlyExportSheets'],
      fetcher
    ).catch(() => null);
  }
  if (isSales14 && effectiveStaffId) {
    const workbookCfgDocId = cleanOpsDocId(`sales_export_workbook_${effectiveStaffId}_${yyyy}`, 96);
    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.SYSTEM_CONFIG, workbookCfgDocId, {
        docId: workbookCfgDocId,
        staffId: effectiveStaffId,
        staffEmail: String(targetStaffEmail || '').trim().toLowerCase(),
        year: yyyy,
        fileName: sheetBaseName,
        spreadsheetId,
        spreadsheetUrl,
        tabUrl,
        lastTabName: tabName,
        sheetId: targetSheetId,
        updatedAt: persistedAt
      });
    }, { fetcher }).catch(() => null);
  }

  return {
    driver: 'google_sheets_api',
    spreadsheetId,
    spreadsheetUrl,
    tabUrl,
    sheetId: targetSheetId,
    verifiedReadback,
    readbackRowCount,
    spec,
    preservedManualNotesCount
  };
}

async function handleExportMyOrdersMonthly(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawYm = String(body?.ym ?? body?.month ?? '').trim();
  const ym = rawYm ? rawYm : getVnDateParts().ym;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) {
    return jsonResponse({ ok: false, error: 'INVALID_MONTH', message: 'Tháng xuất phải đúng định dạng YYYY-MM.' }, 400, corsHeaders);
  }
  const mode = String(body?.mode || 'xlsx_data').trim().toLowerCase();
  if (mode !== 'xlsx_data' && mode !== 'gsheet') {
    return jsonResponse({ ok: false, error: 'INVALID_EXPORT_MODE', message: 'Chế độ xuất phải là xlsx_data hoặc gsheet.' }, 400, corsHeaders);
  }

  const manualNotesPatch = normalizeManualNotesPatch(body?.manualNotesPatch);
  if (Object.keys(manualNotesPatch).length > 0 || mode === 'gsheet') {
    const personaBlock = assertNotReadOnlyPersona(actor, corsHeaders);
    if (personaBlock) return personaBlock;
  }
  const requestedStaffId = sanitizeOpsText(body?.staffIdOverride || '', 16).toUpperCase();
  const actorStaffId = sanitizeOpsText(actor?.staffId || '', 16).toUpperCase();
  const isPrivileged = Boolean(actor?.isSuperAdmin || actor?.isFounder || actor?.isFounderViewer || actor?.isAccountant || actor?.isManager);

  if (requestedStaffId && requestedStaffId !== actorStaffId && !isPrivileged) {
    return jsonResponse(
      { ok: false, error: 'EXPORT_STAFF_FORBIDDEN', message: 'Sales chỉ được xuất dữ liệu đơn hàng của chính mình.' },
      403,
      corsHeaders
    );
  }

  const effectiveStaffIdRaw = requestedStaffId || actorStaffId || 'NV000';
  const effectiveStaffId = cleanOpsDocId(effectiveStaffIdRaw, 16).toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'NV000';
  const [yyyy, mm] = ym.split('-');
  const ymCompact = `${yyyy}${mm}`;

  const reqFormat = String(body?.format || body?.template || '').trim().toLowerCase();
  const isSales14 = reqFormat === 'sales_14' || reqFormat === 'sales14' || reqFormat === 't21_m08_14' || reqFormat === 'sales_export_14';
  const isKieuGiang23 = !isSales14 && reqFormat === 'kieu_giang_23';
  const targetSpreadsheetId = sanitizeOpsText(body?.targetSpreadsheetId || body?.spreadsheetId || '', 120);
  if (targetSpreadsheetId) {
    assertNotForbiddenTemplateSheet(targetSpreadsheetId);
  }

  // Live fail-closed check before heavy reads if mode === 'gsheet'
  const driveFolderId = resolveSalesExportRootFolderId(env, config);
  if (mode === 'gsheet' && targetEnv === 'live' && !driveFolderId) {
    return jsonResponse(
      {
        ok: false,
        error: 'EXPORT_DRIVE_FOLDER_NOT_CONFIGURED',
        code: 'EXPORT_DRIVE_FOLDER_NOT_CONFIGURED',
        message: 'Chưa cấu hình biến môi trường OPS_SALES_EXPORT_ROOT_FOLDER_ID (EXT6) để lưu Google Trang tính riêng theo từng Sales. Vui lòng nạp OPS_SALES_EXPORT_ROOT_FOLDER_ID trên Cloudflare Pages hoặc tiếp tục dùng nút Xuất Excel (.xlsx) 23 cột.'
      },
      503,
      corsHeaders
    );
  }

  // Step 1 (1 subrequest): Batch-read manifest, active buckets 0..3, month shard p1, and staff profile
  const manifestName = fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${targetEnv}_manifest`);
  const activeNames = [];
  for (let i = 0; i < OPS_CONSTANTS.ACTIVE_BUCKETS_COUNT; i++) {
    activeNames.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${targetEnv}_active_${i}`));
  }
  const firstMonthShardName = fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${targetEnv}_m_${ymCompact}_p1`);
  const staffDocName = effectiveStaffId !== 'NV000'
    ? fsDocName(env, OPS_COLLECTIONS.STAFF_PROFILES, effectiveStaffId)
    : '';
  const initialDocs = [manifestName, firstMonthShardName, ...activeNames];
  if (staffDocName) initialDocs.push(staffDocName);

  const initialMap = await fsBatchGetDocs(env, saToken, initialDocs, null, fetcher);
  const staffProfileSnap = staffDocName ? initialMap.get(staffDocName) : null;
  const targetStaffProfile = staffProfileSnap?.exists ? (staffProfileSnap.data || {}) : null;

  const effectiveStaffName = requestedStaffId
    ? (targetStaffProfile?.fullName || targetStaffProfile?.name || targetStaffProfile?.displayName || (requestedStaffId === actorStaffId ? actor?.name : '') || effectiveStaffId)
    : (targetStaffProfile?.fullName || targetStaffProfile?.name || targetStaffProfile?.displayName || actor?.name || effectiveStaffId);
  const { sheetBaseName, xlsxFileName, tabName } = (isKieuGiang23 || isSales14)
    ? buildSalesYearExportFileName({
      staffId: effectiveStaffId,
      staffName: effectiveStaffName,
      ym
    })
    : buildMonthlyExportFileNames({
      staffName: effectiveStaffName,
      staffId: effectiveStaffId,
      ym
    });

  // Enforce Manager branch clamping if staffIdOverride targets another branch
  let targetStaffEmail = String(
    targetStaffProfile?.email || targetStaffProfile?.staffEmail || (!requestedStaffId ? actor?.email : '') || ''
  ).trim().toLowerCase();
  if (requestedStaffId) {
    targetStaffEmail = String(targetStaffProfile?.email || targetStaffProfile?.staffEmail || '').trim().toLowerCase();
    if (actor.isManager && !actor.isSuperAdmin && !actor.isFounder && !actor.isFounderViewer && !actor.isAccountant && targetStaffProfile) {
      const targetBranch = formatCanonicalBranchCode(targetStaffProfile.branchCode || targetStaffProfile.branch || '');
      if (targetBranch && actor.branchCode && targetBranch !== actor.branchCode) {
        return jsonResponse(
          { ok: false, error: 'EXPORT_BRANCH_FORBIDDEN', message: 'Quản lý chỉ được xuất đơn nhân sự trong chi nhánh phụ trách.' },
          403,
          corsHeaders
        );
      }
    }
  }

  // Step 2 (0 or 1 subrequest): Read additional month shard parts p2..pN if manifest reports totalParts > 1
  const manifestSnap = initialMap.get(manifestName);
  const manifestData = manifestSnap?.exists ? (manifestSnap.data || {}) : {};
  const monthParts = manifestData.monthParts && typeof manifestData.monthParts === 'object' ? manifestData.monthParts : {};
  const totalParts = Math.min(16, Math.max(1, Number(monthParts[ymCompact]?.totalParts) || 1));

  const indexDocNames = [firstMonthShardName, ...activeNames];
  const combinedIndexMap = new Map(initialMap.entries());
  if (totalParts > 1) {
    const extraShardNames = [];
    for (let p = 2; p <= totalParts; p++) {
      extraShardNames.push(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, `${targetEnv}_m_${ymCompact}_p${p}`));
    }
    const extraMap = await fsBatchGetDocs(env, saToken, extraShardNames, null, fetcher);
    for (const [k, v] of extraMap.entries()) combinedIndexMap.set(k, v);
    indexDocNames.push(...extraShardNames);
  }

  let hasAnyIndexDoc = Boolean(manifestSnap?.exists);
  const candidateEntries = new Map();
  for (const name of indexDocNames) {
    const snap = combinedIndexMap.get(name);
    if (!snap?.exists || !snap.data) continue;
    hasAnyIndexDoc = true;
    const isMonthShard = name.includes(`_m_${ymCompact}_p`);
    const entries = snap.data.entries && typeof snap.data.entries === 'object' ? snap.data.entries : {};
    for (const rawVal of Object.values(entries)) {
      const decoded = decodeOrderIndexEntry(rawVal);
      if (!decoded || !decoded.orderCode) continue;
      if (decoded.isDeleted === true || decoded.status === 'deleted') continue;
      if (!canActorViewOrder(actor, decoded)) continue;
      if (!isMonthShard && decoded.bookedDate && decoded.bookedDate.slice(0, 7) !== ym) continue;
      if (requestedStaffId) {
        const eSid = sanitizeOpsText(decoded.salesStaffId || '', 16).toUpperCase();
        const eMail = String(decoded.salesEmail || '').trim().toLowerCase();
        const sidMatch = eSid && eSid === requestedStaffId;
        const mailMatch = targetStaffEmail && eMail === targetStaffEmail;
        if (eSid && !sidMatch && !mailMatch) continue;
      }
      const prev = candidateEntries.get(decoded.orderCode);
      if (!prev || decoded.updatedAtEpoch >= prev.updatedAtEpoch) {
        candidateEntries.set(decoded.orderCode, decoded);
      }
    }
  }

  // Step 3: Batch-load full order docs (100 docs/batch) or fallback if index has not been initialized yet
  const matchedOrders = [];
  let usedCollectionFallback = false;

  if (candidateEntries.size > 0) {
    const candidateCodes = Array.from(candidateEntries.keys()).sort();
    const orderChunks = chunkArray(candidateCodes, 100).slice(0, 5);
    for (const codes of orderChunks) {
      const docNames = codes.map((c) => fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
      const snapMap = await fsBatchGetDocs(env, saToken, docNames, null, fetcher);
      for (const c of codes) {
        const snap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDERS, c));
        if (!snap?.exists || !snap.data) continue;
        const raw = { ...snap.data, orderCode: c };
        const recEnv = raw.dataEnv === 'live' ? 'live' : 'pilot';
        if (recEnv !== targetEnv) continue;
        if (raw.isDeleted === true || raw.status === 'deleted') continue;
        if (!canActorViewOrder(actor, raw)) continue;
        if (requestedStaffId) {
          const oSid = sanitizeOpsText(raw.salesStaffId || '', 16).toUpperCase();
          const oMail = String(raw.salesEmail || raw.createdBy || '').trim().toLowerCase();
          const okStaff = (oSid && oSid === requestedStaffId) || (targetStaffEmail && oMail === targetStaffEmail);
          if (!okStaff) continue;
        }
        const bookedIso = extractOrderBookedIsoVn(raw);
        if (!bookedIso || bookedIso.slice(0, 7) !== ym) continue;
        const safeOrder = stripActualPaidForActor({ ...raw, dataEnv: recEnv, bookedDate: bookedIso }, actor);
        matchedOrders.push(safeOrder);
      }
    }
  } else if (!hasAnyIndexDoc) {
    usedCollectionFallback = true;
    const rawOrderRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher, 2, 300);
    for (const row of rawOrderRows) {
      const d = row?.data || {};
      const c = String(d.orderCode || row.id || '').trim().toUpperCase();
      if (!c) continue;
      const raw = { ...d, orderCode: c };
      const recEnv = raw.dataEnv === 'live' ? 'live' : 'pilot';
      if (recEnv !== targetEnv) continue;
      if (raw.isDeleted === true || raw.status === 'deleted') continue;
      if (!canActorViewOrder(actor, raw)) continue;
      if (requestedStaffId) {
        const oSid = sanitizeOpsText(raw.salesStaffId || '', 16).toUpperCase();
        const oMail = String(raw.salesEmail || raw.createdBy || '').trim().toLowerCase();
        const okStaff = (oSid && oSid === requestedStaffId) || (targetStaffEmail && oMail === targetStaffEmail);
        if (!okStaff) continue;
      }
      const bookedIso = extractOrderBookedIsoVn(raw);
      if (!bookedIso || bookedIso.slice(0, 7) !== ym) continue;
      const safeOrder = stripActualPaidForActor({ ...raw, dataEnv: recEnv, bookedDate: bookedIso }, actor);
      matchedOrders.push(safeOrder);
    }
  }

  // Step 4: Batch-load all order items for matchedOrders (100 docs/batch)
  const itemsByOrder = new Map();
  const allItemIds = [];
  for (const o of matchedOrders) {
    const ids = Array.isArray(o.itemIds) && o.itemIds.length
      ? o.itemIds.map((id) => cleanOpsDocId(id, 96)).filter(Boolean)
      : [];
    if (!ids.length) {
      const count = Math.min(20, Math.max(0, Number(o.itemCount) || 0));
      for (let i = 1; i <= count; i++) ids.push(`${o.orderCode}_i${i}`);
    }
    for (const id of ids) allItemIds.push({ orderCode: o.orderCode, itemId: id });
  }

  const uniqueItemIds = Array.from(new Set(allItemIds.map((x) => x.itemId)));
  if (uniqueItemIds.length > 0) {
    const itemChunks = chunkArray(uniqueItemIds, 100).slice(0, 6);
    for (const chunk of itemChunks) {
      const docNames = chunk.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
      const snapMap = await fsBatchGetDocs(env, saToken, docNames, null, fetcher);
      for (const id of chunk) {
        const snap = snapMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_ITEMS, id));
        if (!snap?.exists || !snap.data) continue;
        const oc = String(snap.data.orderCode || '').trim().toUpperCase();
        if (!oc) continue;
        if (!itemsByOrder.has(oc)) itemsByOrder.set(oc, []);
        itemsByOrder.get(oc).push({ itemId: id, ...snap.data });
      }
    }
  }
  if (matchedOrders.length > 0 && (uniqueItemIds.length === 0 || itemsByOrder.size === 0 || usedCollectionFallback)) {
    const rawItemRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, fetcher, 2, 300);
    const matchedCodeSet = new Set(matchedOrders.map((o) => o.orderCode));
    for (const row of rawItemRows) {
      const d = row?.data || {};
      const oc = String(d.orderCode || '').trim().toUpperCase();
      if (!oc || !matchedCodeSet.has(oc)) continue;
      if (!itemsByOrder.has(oc)) itemsByOrder.set(oc, []);
      const existing = itemsByOrder.get(oc);
      const itemKey = String(d.itemId || row.id || '');
      if (!existing.some((it) => String(it.itemId || '') === itemKey)) {
        existing.push({ itemId: row.id, ...d });
      }
    }
  }

  const reconciledMatchedOrders = matchedOrders.map((o) => {
    const orderItems = itemsByOrder.get(o.orderCode) || [];
    const reconciled = reconcileOrderForExportOrReport(o, orderItems);
    return stripActualPaidForActor(reconciled, actor);
  });

  const exportActor = { ...actor, canSeeActualPaid: canActorSeeActualPaid(actor) };

  // Mode 1: xlsx_data (returns spec for OpsXlsxBuilder with strict RBAC columns)
  if (mode === 'xlsx_data') {
    const spec = isSales14
      ? buildSalesExport14Model(reconciledMatchedOrders, {
        ym,
        itemsByOrder,
        financeLiveConfig: config.financeLiveConfig || {}
      })
      : (isKieuGiang23
        ? buildKieuGiang23ExportModel(reconciledMatchedOrders, {
          actor: exportActor,
          ym,
          itemsByOrder,
          existingManualNotesByOrderCode: manualNotesPatch
        })
        : buildMonthlyMyOrdersExportSpec({
          orders: reconciledMatchedOrders,
          itemsByOrder,
          actor: exportActor,
          ym,
          existingManualNotesByOrderCode: manualNotesPatch
        }));
    return jsonResponse({
      ok: true,
      mode: 'xlsx_data',
      format: isSales14 ? 'sales_14' : (isKieuGiang23 ? 'kieu_giang_23' : 'legacy_monthly'),
      dataEnv: targetEnv,
      ym,
      staffId: effectiveStaffId,
      fileName: xlsxFileName,
      xlsxFileName,
      sheetName: sheetBaseName,
      tabName,
      canSeeActualPaid: spec.canSeeActualPaid,
      spec
    }, 200, corsHeaders);
  }

  // Mode 2: gsheet Dual-Driver with Distributed 45s Lease Lock
  const lockKey = `gsheet_${targetEnv}_${effectiveStaffId}_${yyyy}`;
  const lockResult = await runFirestoreTransaction(env, saToken, async (tx) => {
    return acquireOpsLeaseLockInTx(tx, env, lockKey, actor.email, 45_000);
  }, { fetcher });

  if (!lockResult?.acquired) {
    return jsonResponse(
      {
        ok: false,
        error: 'EXPORT_IN_PROGRESS',
        message: 'Đang có phiên xuất Google Trang tính cho nhân sự này. Vui lòng thử lại sau ít giây.',
        lockHolder: lockResult?.holder || '',
        expiresAtMs: lockResult?.expiresAtMs || 0
      },
      409,
      corsHeaders
    );
  }

  try {
    // Hard Pilot Firewall: Driver A (real Google Drive & Sheets API) ONLY runs on Live!
    // Pilot ALWAYS uses Driver B (pilot_sheet_mirror, isPreviewOnly: true, 0 Google Drive writes).
    if (driveFolderId && targetEnv === 'live') {
      const resA = await syncMonthlyOrdersToGoogleSheetsDriverA({
        env,
        saToken,
        fetcher,
        driveFolderId,
        sheetBaseName,
        tabName,
        yyyy,
        effectiveStaffId,
        targetStaffEmail,
        targetSpreadsheetId,
        isKieuGiang23,
        isSales14,
        financeLiveConfig: config.financeLiveConfig || {},
        staffProfileSnap,
        matchedOrders: reconciledMatchedOrders,
        itemsByOrder,
        exportActor,
        ym,
        manualNotesPatch
      });
      return jsonResponse({
        ok: true,
        mode: 'gsheet',
        format: isSales14 ? 'sales_14' : (isKieuGiang23 ? 'kieu_giang_23' : 'legacy_monthly'),
        driver: resA.driver,
        isPreviewOnly: false,
        verifiedReadback: resA.verifiedReadback,
        readbackRowCount: resA.readbackRowCount,
        dataEnv: targetEnv,
        ym,
        staffId: effectiveStaffId,
        fileName: sheetBaseName,
        xlsxFileName,
        tabName,
        spreadsheetId: resA.spreadsheetId,
        spreadsheetUrl: resA.spreadsheetUrl,
        tabUrl: resA.tabUrl,
        sheetId: resA.sheetId,
        canSeeActualPaid: resA.spec.canSeeActualPaid,
        preservedManualNotesCount: resA.preservedManualNotesCount,
        spec: resA.spec
      }, 200, corsHeaders);
    }

    // Driver B: Pilot Sheet Mirror (always used on Pilot — fixed docId by staffId + yyyy)
    const mirrorDocId = cleanOpsDocId(`pilot_${effectiveStaffId}_${yyyy}`, 96);
    const existingMirrorSnap = await fsGetDoc(env, saToken, OPS_COLLECTIONS.PILOT_SHEET_MIRRORS, mirrorDocId, fetcher).catch(() => null);
    const existingMirror = existingMirrorSnap?.data || {};
    const existingTabs = existingMirror.tabs && typeof existingMirror.tabs === 'object' ? existingMirror.tabs : {};
    const prevTab = existingTabs[tabName] && typeof existingTabs[tabName] === 'object' ? existingTabs[tabName] : {};

    // Collect previously saved manual notes (100% preserved AND honors explicit '' deletions via hasOwnProperty)
    const prevNotes = {};
    if (existingMirror.manualNotesByOrderCode && typeof existingMirror.manualNotesByOrderCode === 'object') {
      for (const [k, v] of Object.entries(existingMirror.manualNotesByOrderCode)) {
        const oc = cleanOpsDocId(String(k || '').trim().toUpperCase(), 48);
        if (oc) prevNotes[oc] = sanitizeOpsText(v ?? '', 300);
      }
    }
    if (prevTab.manualNotesByOrderCode && typeof prevTab.manualNotesByOrderCode === 'object') {
      for (const [k, v] of Object.entries(prevTab.manualNotesByOrderCode)) {
        const oc = cleanOpsDocId(String(k || '').trim().toUpperCase(), 48);
        if (oc) prevNotes[oc] = sanitizeOpsText(v ?? '', 300);
      }
    }
    if (Array.isArray(prevTab.rows)) {
      for (const r of prevTab.rows) {
        const oc = cleanOpsDocId(String(r?.orderCode || '').trim().toUpperCase(), 48);
        const note = sanitizeOpsText(r?.manualPrivateNote || '', 300);
        if (oc && note && !Object.prototype.hasOwnProperty.call(prevNotes, oc)) {
          prevNotes[oc] = note;
        }
      }
    }

    const mergedNotes = { ...prevNotes, ...manualNotesPatch };
    const spec = isSales14
      ? buildSalesExport14Model(reconciledMatchedOrders, {
        ym,
        itemsByOrder,
        financeLiveConfig: config.financeLiveConfig || {}
      })
      : (isKieuGiang23
        ? buildKieuGiang23ExportModel(reconciledMatchedOrders, {
          actor: exportActor,
          ym,
          itemsByOrder,
          existingManualNotesByOrderCode: mergedNotes
        })
        : buildMonthlyMyOrdersExportSpec({
          orders: reconciledMatchedOrders,
          itemsByOrder,
          actor: exportActor,
          ym,
          existingManualNotesByOrderCode: mergedNotes
        }));

    const nextTabNotes = { ...mergedNotes };
    let preservedManualNotesCount = 0;
    if (!isSales14) {
      for (const r of spec.rows) {
        const oc = String(r.orderCode || '').toUpperCase();
        const note = sanitizeOpsText(r.note ?? r.manualPrivateNote ?? '', 300);
        if (oc) {
          if (note || Object.prototype.hasOwnProperty.call(mergedNotes, oc)) {
            nextTabNotes[oc] = note;
          }
          if (note) preservedManualNotesCount += 1;
        }
      }
    }

    const nowIso = new Date().toISOString();
    const nextTabs = {
      ...existingTabs,
      [tabName]: {
        tabName,
        ym,
        format: isSales14 ? 'sales_14' : (isKieuGiang23 ? 'kieu_giang_23' : 'legacy_monthly'),
        exportedAt: nowIso,
        exportedBy: actor.email,
        canSeeActualPaid: spec.canSeeActualPaid,
        columnCount: spec.columnCount,
        columns: spec.columns,
        headers: spec.headers || spec.columns.map((c) => c.header),
        ...(spec.summaryTopRow ? { summaryTopRow: spec.summaryTopRow } : {}),
        rows: spec.rows,
        totals: spec.totals,
        missingNetOrdersCount: spec.missingNetOrdersCount,
        ...(isSales14 ? {} : { manualNotesByOrderCode: nextTabNotes })
      }
    };

    await runFirestoreTransaction(env, saToken, async (tx) => {
      tx.set(OPS_COLLECTIONS.PILOT_SHEET_MIRRORS, mirrorDocId, {
        mirrorDocId,
        dataEnv: targetEnv,
        staffId: effectiveStaffId,
        year: yyyy,
        fileName: sheetBaseName,
        privateOnly: true,
        anyoneWithLink: false,
        tabs: nextTabs,
        manualNotesByOrderCode: nextTabNotes,
        updatedBy: actor.email,
        updatedAt: nowIso
      });
      appendOpsAuditInTx(tx, {
        actor,
        action: 'export_my_orders_monthly_pilot_mirror',
        entityType: 'pilot_sheet_mirror',
        entityId: mirrorDocId,
        dataEnv: targetEnv,
        detail: {
          ym,
          tabName,
          format: isSales14 ? 'sales_14' : (isKieuGiang23 ? 'kieu_giang_23' : 'legacy_monthly'),
          ordersCount: spec.rows.length,
          canSeeActualPaid: spec.canSeeActualPaid,
          preservedManualNotesCount
        }
      });
    }, { fetcher });

    return jsonResponse({
      ok: true,
      mode: isSales14 ? 'pilot_mirror_preview' : 'gsheet',
      format: isSales14 ? 'sales_14' : (isKieuGiang23 ? 'kieu_giang_23' : 'legacy_monthly'),
      driver: 'pilot_sheet_mirror',
      isPreviewOnly: true,
      dataEnv: targetEnv,
      ym,
      staffId: effectiveStaffId,
      fileName: sheetBaseName,
      xlsxFileName,
      tabName,
      mirrorDocId,
      canSeeActualPaid: spec.canSeeActualPaid,
      preservedManualNotesCount,
      availableTabs: Object.keys(nextTabs).sort(),
      spec
    }, 200, corsHeaders);
  } finally {
    await releaseOpsLeaseLock(env, saToken, lockResult.lockId, fetcher);
  }
}

/**
 * v6.8.36 (Batch 2): Read-only 7-group x 5-office (VPPT, VPĐN, VPHN, Trụ sở, Tổng cộng) x planned/actual 2027 Report.
 * Rules:
 *   - Marketing aggregates Voucher + CTV/Sales points + MARKETING vouchers and EXPLICITLY excludes commissions.
 *   - Reserve Fund accruals shown in separate read-only reserveFundsSummary and STRICTLY excluded from accounting profit & 1% Lan Anh commission.
 *   - Marks formulaStatus: 'PENDING_LAN_ANH_CONFIRMATION' (awaiting EXT6 sign-off).
 *   - RBAC: Sales/CTV receive 403 when requesting Director Debt details and stripped directorDebtSummary: null.
 */
async function handleReport2027SevenGroups(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const canViewDirectorDebt = canActorViewDirectorDebt(actor);
  if (
    !canViewDirectorDebt
    && (
      body?.includeDirectorDebtDetails === true
      || String(body?.section || '').trim().toLowerCase() === 'director_debt'
    )
  ) {
    return jsonResponse(
      {
        ok: false,
        error: 'DIRECTOR_DEBT_FORBIDDEN',
        message: 'Vai trò Sales/CTV không có quyền xem chi tiết Công nợ Giám đốc.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const clamped = resolveClampedFilters(actor, body);
  const perms = resolveFinancialPermissions(actor);
  const period = parsePeriodFilter(body);
  const yearStr = period.year ? String(period.year) : '2027';
  const monthFilterStr = (period.periodType === 'month' && period.year && period.month)
    ? `${period.year}-${String(period.month).padStart(2, '0')}`
    : '';

  const reserveCfgDocId = cleanOpsDocId(`reserve_fund_2027_${targetEnv}`, 64);
  const directorMetaDocId = cleanOpsDocId(`director_debt_meta_${targetEnv}`, 64);

  const [
    orderRows,
    voucherRows,
    fundLedgerRows,
    salesPointsRows,
    supplierCommitRows,
    reserveCfgSnap,
    reserveFundRows,
    directorMetaSnap
  ] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher),
    perms.canViewFinancialColumns
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher)
      : Promise.resolve([]),
    perms.canViewFinancialColumns
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.FUND_LEDGERS, fetcher, 3, 300).catch(() => [])
      : Promise.resolve([]),
    perms.canViewFinancialColumns
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.SALES_POINTS_LEDGER, fetcher, 3, 300).catch(() => [])
      : Promise.resolve([]),
    perms.canViewFinancialColumns
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.SUPPLIER_COMMITS, fetcher, 2, 200).catch(() => [])
      : Promise.resolve([]),
    perms.canViewFinancialColumns
      ? fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, reserveCfgDocId, fetcher).catch(() => null)
      : Promise.resolve(null),
    perms.canViewFinancialColumns
      ? listCollectionBounded(env, saToken, RESERVE_FUND_2027_COLLECTION, fetcher, 1, 200).catch(() => [])
      : Promise.resolve([]),
    canViewDirectorDebt
      ? fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, directorMetaDocId, fetcher).catch(() => null)
      : Promise.resolve(null)
  ]);

  const groupRowsMap = new Map();
  const categoryToGroupId = new Map();
  for (const g of REPORT_2027_7GROUPS_5COLS_SPEC.groups) {
    groupRowsMap.set(g.id, {
      id: g.id,
      order: g.order,
      label: g.label,
      categoryIds: [...g.categoryIds],
      ...(g.excludesCommissions ? { excludesCommissions: true } : {}),
      ...(g.reserveAffectsAccountingProfit === false ? { reserveAffectsAccountingProfit: false } : {}),
      planned: makeEmptyFiveColRow(),
      actual: makeEmptyFiveColRow()
    });
    for (const cid of g.categoryIds) {
      categoryToGroupId.set(cid, g.id);
    }
  }

  // Optional planned numbers from body.plannedByGroup or config
  const plannedInput = (body?.plannedByGroup && typeof body.plannedByGroup === 'object')
    ? body.plannedByGroup
    : (config?.financeLiveConfig?.report2027PlannedByGroup || {});
  for (const [gId, colMap] of Object.entries(plannedInput)) {
    const gRec = groupRowsMap.get(gId);
    if (!gRec || !colMap || typeof colMap !== 'object') continue;
    for (const colKey of ['VPPT', 'VPDN', 'VPHN', 'HQ']) {
      if (colMap[colKey] !== undefined && colMap[colKey] !== null) {
        addToFiveColRow(gRec.planned, colKey, Math.max(0, Math.round(Number(colMap[colKey]) || 0)));
      }
    }
  }

  // 1. Orders: Revenue & Gross Profit + Voucher/CTV discounts (Marketing)
  const rawFilteredOrders = [];
  let voucherDiscountVnd = 0;
  let ctvLoyaltyPointsVnd = 0;
  let totalOrderGrossProfit = 0;

  for (const row of orderRows) {
    const d = row?.data || {};
    const orderCode = String(d.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    if (isRecordTestData(d)) continue;
    const order = { ...d, orderCode, dataEnv: recEnv };
    if (isPureBooking2026Record(order)) continue;
    if (!matchesActorAndFilters(actor, order, clamped)) continue;
    if (isOrderInactive(order)) continue;
    const refDate = toVnIsoDate(order.checkIn || order.bookedDate || order.createdAt || '');
    if (!matchesPeriod(refDate, period)) continue;
    rawFilteredOrders.push(order);
  }

  const suspect2027Orders = rawFilteredOrders.filter(isSuspectStaleZeroNetOrder);
  const itemsByOrder2027 = suspect2027Orders.length > 0
    ? await batchLoadReportItemsForOrders(env, saToken, suspect2027Orders, fetcher)
    : null;
  const filteredOrders = rawFilteredOrders.map((order) => reconcileOrderForExportOrReport(
    order,
    itemsByOrder2027 ? (itemsByOrder2027.get(order.orderCode) || null) : null
  ));

  for (const order of filteredOrders) {
    const colKey = mapBranchTo2027Col(order.branchCode || order.branch || '');
    const gp = (Number(order.netMissingCount || 0) === 0 && order.orderProfit !== null && order.orderProfit !== undefined)
      ? Math.round(Number(order.orderProfit) || 0)
      : 0;
    if (perms.canViewFinancialColumns) {
      addToFiveColRow(groupRowsMap.get('REVENUE_AND_GROSS_PROFIT').actual, colKey, gp);
      totalOrderGrossProfit += gp;
    }

    const vDisc = Math.max(0, Math.round(Number(order.voucherDiscountVnd ?? order.voucherDiscount ?? 0) || 0));
    if (perms.canViewFinancialColumns && vDisc > 0) {
      voucherDiscountVnd += vDisc;
      addToFiveColRow(groupRowsMap.get('MARKETING').actual, colKey, vDisc);
    }
    const ctvPtsVnd = Math.max(0, Math.round(Number(order.ctvPointsValueVnd ?? order.loyaltyPointsCostVnd ?? 0) || 0));
    if (perms.canViewFinancialColumns && ctvPtsVnd > 0) {
      ctvLoyaltyPointsVnd += ctvPtsVnd;
      addToFiveColRow(groupRowsMap.get('MARKETING').actual, colKey, ctvPtsVnd);
    }
  }

  // 2. Sales QR / CTV points ledger -> Group 4 MARKETING (never commissions)
  let salesQrPointsVnd = 0;
  if (perms.canViewFinancialColumns) {
    for (const row of salesPointsRows) {
      const e = row?.data || {};
      if (e.dataEnv && (e.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      if (isRecordTestData(e)) continue;
      const refDate = toVnIsoDate(e.periodKey ? `${String(e.periodKey).slice(0, 7)}-01` : (e.createdAt || ''));
      if (!matchesPeriod(refDate, period)) continue;
      const ptsDelta = Math.round(Number(e.pointsDelta) || 0);
      if (ptsDelta === 0) continue;
      const valVnd = ptsDelta * SALES_POINTS_RULES.POINT_VALUE_VND;
      salesQrPointsVnd += valVnd;
      const colKey = mapBranchTo2027Col(e.branchCode || e.branch || '');
      addToFiveColRow(groupRowsMap.get('MARKETING').actual, colKey, valVnd);
    }
  }

  // 3. Vouchers -> Groups 2..7 + accountGroupBreakdown + 5 Special Scenarios (v6.8.38)
  const confirmedVouchersInPeriod = [];
  let marketingVouchersVnd = 0;
  let commissionsTotalVnd = 0;
  let operatingExpenseExclReserve = 0;

  const specialScenarioBuckets = {};
  const specialScenarioDefs = [
    RECONCILE_SPECIAL_SCENARIOS.BANK_INTEREST,
    RECONCILE_SPECIAL_SCENARIOS.SUPPLIER_REFUND,
    RECONCILE_SPECIAL_SCENARIOS.OVERPAYMENT_MISDIRECTED_REFUND,
    RECONCILE_SPECIAL_SCENARIOS.CASH_INTERNAL_TRANSFER,
    RECONCILE_SPECIAL_SCENARIOS.NON_ORDER_SERVICE_FEE
  ];
  for (const scCode of specialScenarioDefs) {
    const meta = classifyReconcileSpecialScenario(scCode);
    specialScenarioBuckets[scCode] = {
      code: scCode,
      label: meta?.label || scCode,
      accountingBucket: meta?.accountingBucket || '',
      accountingBucketLabel: meta?.accountingBucketLabel || '',
      isPendingSettlement: scCode === RECONCILE_SPECIAL_SCENARIOS.OVERPAYMENT_MISDIRECTED_REFUND,
      isCashflowNeutral: scCode === RECONCILE_SPECIAL_SCENARIOS.CASH_INTERNAL_TRANSFER,
      totalInVnd: 0,
      totalOutVnd: 0,
      netVnd: 0,
      count: 0,
      byOffice: makeEmptyFiveColRow()
    };
  }

  const recordSpecialScenario = (scenarioMeta, direction, amount, colKey) => {
    if (!scenarioMeta || !specialScenarioBuckets[scenarioMeta.code]) return;
    const amt = Math.max(0, Math.round(Number(amount) || 0));
    if (amt <= 0) return;
    const bucket = specialScenarioBuckets[scenarioMeta.code];
    const isOut = String(direction || 'IN').trim().toUpperCase() === 'OUT';
    if (isOut) bucket.totalOutVnd += amt;
    else bucket.totalInVnd += amt;
    bucket.netVnd = bucket.totalInVnd - bucket.totalOutVnd;
    bucket.count += 1;
    addToFiveColRow(bucket.byOffice, colKey, isOut ? -amt : amt);
  };

  if (perms.canViewFinancialColumns) {
    for (const row of voucherRows) {
      const v = { voucherId: row.id, ...(row?.data || {}) };
      const recEnv = v.dataEnv === 'live' ? 'live' : 'pilot';
      if (recEnv !== targetEnv || v.status === 'voided' || v.status === 'cancelled' || v.status === 'classified_booking_2026' || v.isCancelled === true || v.isDeleted === true) continue;
      if (isPureBooking2026Record(v)) continue;
      if (isRecordTestData(v)) continue;
      if (isPendingReceiptVoucher(v)) continue;
      if (v.adjustmentKind === 'PERIOD_ADJUSTMENT' && v.status !== 'APPROVED') continue;

      const vt = normalizeVoucherType(v.voucherType);
      let effectiveAmt = 0;
      if (vt === VOUCHER_TYPES.PAYMENT) {
        if (!isVerifiedBankCashVoucher(v)) continue;
        const pcEvents = resolveVerifiedPaymentOutflowEvents(v, { allowTestData: false });
        if (Array.isArray(v.allocationSchedule) && v.allocationSchedule.length > 1 && period && period.periodType !== 'all') {
          const verifiedTotal = pcEvents.reduce((s, ev) => s + ev.amountVnd, 0);
          effectiveAmt = Math.min(verifiedTotal, resolveVoucherAmountForPeriod2027(v, period));
        } else {
          effectiveAmt = pcEvents
            .filter((ev) => matchesPeriod(ev.statementDate, period))
            .reduce((s, ev) => s + ev.amountVnd, 0);
        }
      } else {
        if (vt === VOUCHER_TYPES.RECEIPT && !isVerifiedCashVoucher(v)) continue;
        effectiveAmt = resolveVoucherAmountForPeriod2027(v, period);
      }
      const b26Slice7g = getBooking2026SliceVnd(v, effectiveAmt);
      if (b26Slice7g > 0) {
        effectiveAmt = Math.max(0, effectiveAmt - b26Slice7g);
      }
      if (effectiveAmt <= 0) continue;

      const colKey = mapBranchTo2027Col(v.branchOffice || v.branchCode || v.branch || '');
      const vDirection = vt === VOUCHER_TYPES.PAYMENT ? 'OUT' : 'IN';

      // Internal fund moves (CQ / cash internal transfer) are recorded in CASH_INTERNAL_TRANSFER (cashflow-neutral) and excluded from PnL
      if (isFundTransferVoucher(v)) {
        recordSpecialScenario(
          classifyReconcileSpecialScenario(RECONCILE_SPECIAL_SCENARIOS.CASH_INTERNAL_TRANSFER),
          vDirection,
          effectiveAmt,
          colKey
        );
        continue;
      }

      // Direct-to-supplier Commit Pool contributions NEVER create company bank statement cashflow
      if (String(v.contributionMode || '').trim().toUpperCase() === COMMIT_POOL_CONTRIBUTION_MODES.DIRECT_TO_SUPPLIER) {
        continue;
      }

      const rawScenarioInput = v.specialScenario
        || v.reconcileScenario
        || v.specialScenarioCode
        || v.category30
        || v.businessCategory
        || '';
      const scenarioMeta = classifyReconcileSpecialScenario(rawScenarioInput)
        || (v.note ? classifyReconcileSpecialScenario(v.note) : null);

      if (scenarioMeta) {
        recordSpecialScenario(scenarioMeta, vDirection, effectiveAmt, colKey);
        // OVERPAYMENT_MISDIRECTED_REFUND stays strictly isolated in PENDING_SETTLEMENT ('Tiền chờ xử lý')
        if (scenarioMeta.code === RECONCILE_SPECIAL_SCENARIOS.OVERPAYMENT_MISDIRECTED_REFUND) {
          continue;
        }
        if (scenarioMeta.code === RECONCILE_SPECIAL_SCENARIOS.CASH_INTERNAL_TRANSFER) {
          continue;
        }
      }

      confirmedVouchersInPeriod.push(
        b26Slice7g > 0
          ? { ...v, amount: effectiveAmt, signedAmount: vDirection === 'OUT' ? -effectiveAmt : effectiveAmt }
          : v
      );

      const cat30Id = resolveCategory30IdForReport(v);
      if (!cat30Id) continue;
      // Reserve fund & Supplier fund top-up/advance vouchers NEVER count as P&L OpEx (top-up is Bank Cashflow OUT only)
      if (cat30Id === 'QUY_DU_PHONG' || isSupplierFundTopupOrAdvanceVoucher(v)) continue;

      if (cat30Id === 'HOA_HONG_SALES_CTV') {
        commissionsTotalVnd += effectiveAmt;
        addToFiveColRow(groupRowsMap.get('COMMISSIONS').actual, colKey, effectiveAmt);
        operatingExpenseExclReserve += effectiveAmt;
        continue;
      }
      if (cat30Id === 'MARKETING') {
        marketingVouchersVnd += effectiveAmt;
        addToFiveColRow(groupRowsMap.get('MARKETING').actual, colKey, effectiveAmt);
        operatingExpenseExclReserve += effectiveAmt;
        continue;
      }

      const targetGroupId = categoryToGroupId.get(cat30Id);
      if (targetGroupId && targetGroupId !== 'REVENUE_AND_GROSS_PROFIT') {
        addToFiveColRow(groupRowsMap.get(targetGroupId).actual, colKey, effectiveAmt);
        if (['PAYROLL_AND_INSURANCE', 'OFFICE_AND_OPERATIONS', 'FINANCE_TAX_AND_OTHER'].includes(targetGroupId)) {
          if (vt === VOUCHER_TYPES.PAYMENT) {
            operatingExpenseExclReserve += effectiveAmt;
          }
        }
      }
    }
  }

  // 3b. Shared Commit Pool Plan B summary (DIRECT_TO_SUPPLIER produces 0 virtual company cashflow; AJ:AM preserved)
  let commitPoolPlanBSummary = null;
  if (perms.canViewFinancialColumns) {
    let contractsCount = 0;
    let contributionsCount = 0;
    let viaCompanyBankVnd = 0;
    let viaCompanyBankCount = 0;
    let directToSupplierVnd = 0;
    let directToSupplierCount = 0;
    let companyCashflowVnd = 0;
    let supplierLedgerVnd = 0;
    const seenContributionIds = new Set();

    const ingestCommitContribution = (c, fallbackDate = '') => {
      if (!c || typeof c !== 'object') return;
      if (c.status === 'voided' || c.status === 'cancelled' || c.isDeleted === true) return;
      const cid = String(c.contributionId || c.ledgerEntryId || c.id || '').trim();
      if (cid) {
        if (seenContributionIds.has(cid)) return;
        seenContributionIds.add(cid);
      }
      const cDate = toVnIsoDate(c.contributionDate || c.entryDate || c.txDate || c.createdAt || fallbackDate || '');
      if (period && period.periodType !== 'all' && cDate && !matchesPeriod(cDate, period)) return;
      const amt = Math.max(0, Math.round(Number(c.amountVnd ?? c.amount) || 0));
      if (amt <= 0) return;
      const mode = String(c.contributionMode || COMMIT_POOL_CONTRIBUTION_MODES.VIA_COMPANY_BANK).trim().toUpperCase();
      const impact = computeCommitPoolCashflowImpact(mode, amt);
      contributionsCount += 1;
      companyCashflowVnd += impact.companyCashflowVnd;
      supplierLedgerVnd += impact.supplierLedgerVnd;
      if (mode === COMMIT_POOL_CONTRIBUTION_MODES.DIRECT_TO_SUPPLIER) {
        directToSupplierVnd += amt;
        directToSupplierCount += 1;
      } else {
        viaCompanyBankVnd += amt;
        viaCompanyBankCount += 1;
      }
    };

    for (const row of supplierCommitRows) {
      const d = row?.data || {};
      const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
      if (recEnv !== targetEnv || d.isDeleted === true || d.status === 'voided') continue;
      if (d.recordKind === SUPPLIER_FUND_RECORD_KINDS.COMMIT_CONTRIBUTION) {
        ingestCommitContribution({ contributionId: d.contributionId || row.id, ...d }, d.txDate || d.createdAt || '');
        continue;
      }
      const isPool = d.recordKind === SUPPLIER_FUND_RECORD_KINDS.COMMIT_CONTRACT
        || d.contractKind === 'SHARED_COMMIT_POOL'
        || Array.isArray(d.contributions);
      if (!isPool) continue;
      contractsCount += 1;
      for (const c of (Array.isArray(d.contributions) ? d.contributions : [])) {
        ingestCommitContribution(c, d.contractDate || d.createdAt || '');
      }
    }

    for (const row of fundLedgerRows) {
      const d = row?.data || {};
      const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
      if (recEnv !== targetEnv || d.isDeleted === true || String(d.status || 'active').toLowerCase() === 'voided') continue;
      const isContrib = d.recordKind === SUPPLIER_FUND_RECORD_KINDS.COMMIT_CONTRIBUTION
        || String(d.ledgerType || '').toUpperCase() === 'COMMIT_POOL_CONTRIBUTION';
      if (!isContrib) continue;
      ingestCommitContribution({ contributionId: d.contributionId || d.ledgerEntryId || row.id, ...d });
    }

    commitPoolPlanBSummary = {
      sheetPlan: COMMIT_POOL_SHEET_PLAN_B,
      mode: COMMIT_POOL_SHEET_PLAN_B.mode,
      reserveFundColumnsPreserved: COMMIT_POOL_SHEET_PLAN_B.reserveFundColumnsPreserved,
      contractsCount,
      contributionsCount,
      viaCompanyBankVnd,
      viaCompanyBankCount,
      directToSupplierVnd,
      directToSupplierCount,
      companyCashflowVnd,
      supplierLedgerVnd,
      directToSupplierVirtualCashflowVnd: 0
    };
  }

  // 4. Reserve Fund (dynamic persisted catalog or legacy 5 DP codes) — strictly read-only management block, EXCLUDED from accounting profit & 1% Lan Anh commission
  let reserveFundsSummary = null;
  if (perms.canViewFinancialColumns) {
    const persistedReserveFunds = extractEnvYearReserveFundDocs(reserveFundRows, targetEnv, Number(yearStr) || 2027, { includeArchived: true });
    const rawBudgets = reserveCfgSnap?.data?.budgets && typeof reserveCfgSnap.data.budgets === 'object'
      ? reserveCfgSnap.data.budgets
      : {};
    const annualBudgets = {};
    if (persistedReserveFunds.length > 0) {
      for (const f of persistedReserveFunds) {
        if (f.archived === true || f.deleted === true) continue;
        const val = f.annualBudget ?? rawBudgets[f.code];
        annualBudgets[f.code] = (val === null || val === undefined || val === '') ? null : Math.max(0, Math.round(Number(val) || 0));
      }
    } else {
      for (const def of RESERVE_FUND_CODES_5) {
        const val = rawBudgets[def.code];
        annualBudgets[def.code] = (val === null || val === undefined || val === '') ? null : Math.max(0, Math.round(Number(val) || 0));
      }
    }
    const reserveTxRows = [];
    for (const row of fundLedgerRows) {
      const d = row?.data || {};
      const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
      if (recEnv !== targetEnv) continue;
      if (String(d.ledgerType || '').toUpperCase() !== 'RESERVE_FUND_DP') continue;
      if (String(d.status || 'active').toLowerCase() === 'voided' || String(d.status || '').toLowerCase() === 'classified_booking_2026') continue;
      if (isPureBooking2026Record(d) || d.isBooking2026 === true || Number(d.booking2026AmountVnd || 0) > 0) continue;
      reserveTxRows.push({ ledgerEntryId: String(d.ledgerEntryId || row.id || ''), ...d });
    }
    reserveFundsSummary = computeReserveFundSummary(
      annualBudgets,
      reserveTxRows,
      monthFilterStr || yearStr,
      persistedReserveFunds.length > 0 ? { fundsCatalog: persistedReserveFunds } : {}
    );
    // Reflect actual reserve spend in Group 7 management display ONLY (never deducted from accounting profit!)
    if (reserveFundsSummary.totals.totalActualNetSpend > 0) {
      addToFiveColRow(
        groupRowsMap.get('RESERVE_AND_PARTNER_SETTLEMENT').actual,
        'HQ',
        reserveFundsSummary.totals.totalActualNetSpend
      );
    }
  }

  // 5. Director Debt summary — strictly Accountant & Founder ONLY; NULL for Sales/Manager/CTV
  let directorDebtSummary = null;
  if (canViewDirectorDebt) {
    const metaPartiesRaw = Array.isArray(directorMetaSnap?.data?.parties) ? directorMetaSnap.data.parties : [];
    const partyMetaByKey = new Map();
    for (const p of metaPartiesRaw) {
      if (!p || typeof p !== 'object') continue;
      const key = normalizeDirectorPartyKeyReport(p.partyKey || p.name || '');
      if (key) partyMetaByKey.set(key, p);
    }
    for (const defName of DIRECTOR_DEBT_DEFAULT_PARTIES) {
      const key = normalizeDirectorPartyKeyReport(defName);
      if (!partyMetaByKey.has(key)) {
        partyMetaByKey.set(key, {
          partyKey: key,
          name: defName,
          hidden: false,
          openingBalance: 0,
          openingBalanceStatus: OPENING_BALANCE_STATUSES.PENDING_VERIFICATION
        });
      }
    }

    let totalOpening = 0;
    let totalPrincipalIn = 0;
    let totalPrincipalOut = 0;
    let totalInterestIn = 0;
    let totalInterestOut = 0;
    for (const p of partyMetaByKey.values()) {
      totalOpening += Math.round(Number(p.openingBalance) || 0);
    }
    for (const row of fundLedgerRows) {
      const d = row?.data || {};
      const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
      if (recEnv !== targetEnv || String(d.status || 'active').toLowerCase() === 'voided') continue;
      const isDir = String(d.ledgerType || '').toUpperCase() === 'DIRECTOR_DEBT'
        || foldVi(d.fundLabel || '').includes('cong no linh huy');
      if (!isDir) continue;
      const amt = Math.max(0, Math.round(Number(d.amount) || 0));
      const dir = String(d.direction || 'IN').trim().toUpperCase() === 'OUT' ? 'OUT' : 'IN';
      if (d.isInterest === true) {
        if (dir === 'IN') totalInterestIn += amt;
        else totalInterestOut += amt;
      } else {
        if (dir === 'IN') totalPrincipalIn += amt;
        else totalPrincipalOut += amt;
      }
    }
    const bal = computeDirectorDebtBalance({
      openingBalance: totalOpening,
      totalPrincipalIn,
      totalPrincipalOut,
      totalInterestIn,
      totalInterestOut
    });
    directorDebtSummary = {
      partyCount: partyMetaByKey.size,
      ...bal
    };
  }

  const groups = REPORT_2027_7GROUPS_5COLS_SPEC.groups.map((g) => {
    const rec = groupRowsMap.get(g.id);
    const variance = {
      VPPT: rec.actual.VPPT - rec.planned.VPPT,
      VPDN: rec.actual.VPDN - rec.planned.VPDN,
      VPHN: rec.actual.VPHN - rec.planned.VPHN,
      HQ: rec.actual.HQ - rec.planned.HQ,
      TOTAL: rec.actual.TOTAL - rec.planned.TOTAL
    };
    return { ...rec, variance };
  });

  const totalMarketingVnd = marketingVouchersVnd + voucherDiscountVnd + salesQrPointsVnd + ctvLoyaltyPointsVnd;
  const operatingProfitBeforeReserve = perms.canViewFinancialColumns
    ? (totalOrderGrossProfit - operatingExpenseExclReserve - voucherDiscountVnd - salesQrPointsVnd - ctvLoyaltyPointsVnd)
    : null;
  const accountingProfitSummary = perms.canViewFinancialColumns
    ? {
        orderGrossProfit: totalOrderGrossProfit,
        operatingExpenseExclReserve: operatingExpenseExclReserve + voucherDiscountVnd + salesQrPointsVnd + ctvLoyaltyPointsVnd,
        operatingProfitBeforeReserve,
        reservePlannedAccrualExcluded: reserveFundsSummary?.totals?.totalPlannedBudget || 0,
        reserveActualSpendExcluded: reserveFundsSummary?.totals?.totalActualNetSpend || 0,
        accountingProfit: operatingProfitBeforeReserve,
        lanAnhCommissionBase: operatingProfitBeforeReserve,
        lanAnhCommissionRatePct: 1,
        lanAnhCommissionEstimated: operatingProfitBeforeReserve > 0 ? Math.round(operatingProfitBeforeReserve * 0.01) : 0,
        reserveExcludedFromProfitAndLanAnh: true
      }
    : null;

  const accountGroupBreakdown = (perms.canViewFinancialColumns && perms.canSeeActualPaid)
    ? buildAccountGroupBreakdown(confirmedVouchersInPeriod)
    : null;

  const specialScenariosSummary = perms.canViewFinancialColumns
    ? {
        byScenario: specialScenarioBuckets,
        pendingSettlementVnd: specialScenarioBuckets[RECONCILE_SPECIAL_SCENARIOS.OVERPAYMENT_MISDIRECTED_REFUND].netVnd,
        pendingSettlementLabel: 'Tiền chờ xử lý',
        internalTransferExcludedFromPnl: true,
        overpaymentSeparatedFromSupplierRefund: true
      }
    : null;

  return jsonResponse({
    ok: true,
    readOnly: true,
    dataEnv: targetEnv,
    scope: clamped.scope,
    permissions: perms,
    period,
    specVersion: REPORT_2027_7GROUPS_5COLS_SPEC.version,
    formulaStatus: 'PENDING_LAN_ANH_CONFIRMATION',
    formulaApprovalStatus: 'PENDING_ACCOUNTANT_SIGN_OFF',
    marketingExcludesCommissions: true,
    reserveExcludedFromProfitAndLanAnh: true,
    columns: REPORT_2027_7GROUPS_5COLS_SPEC.columns,
    modes: REPORT_2027_7GROUPS_5COLS_SPEC.modes,
    modeLabels: REPORT_2027_7GROUPS_5COLS_SPEC.modeLabels,
    groups,
    marketingBreakdown: perms.canViewFinancialColumns
      ? {
          marketingVouchersVnd,
          voucherDiscountVnd,
          salesQrPointsVnd,
          ctvLoyaltyPointsVnd,
          totalMarketingVnd,
          commissionsExcludedVnd: commissionsTotalVnd,
          marketingExcludesCommissions: true
        }
      : null,
    accountingProfitSummary,
    reserveFundsSummary,
    directorDebtSummary,
    accountGroupBreakdown,
    specialScenariosSummary,
    commitPoolPlanBSummary
  }, 200, corsHeaders);
}

/* ==================== v6.11.65 (Item #6): UNIFIED SUMMARY REPORT (7 GROUPS LAN ANH + CARRYOVER) ==================== */

const UNIFIED_OFFICE_KEYS = Object.freeze(['VPPT', 'VPDN', 'VPHN', 'HQ']);
const UNIFIED_ALL_COLS = Object.freeze(['VPPT', 'VPDN', 'VPHN', 'HQ', 'TOTAL']);

const OTHER_COST_CATEGORIES_SET = new Set([
  'CHI_PHI_KHAC',
  'PHI_NGAN_HANG',
  'THUE_PHI',
  'THUE_TNDN',
  'THUE_GTGT',
  'CHI_KHAC',
  'LAI_VAY',
  'PHAT_CHAM_NOP',
  'FINANCE_TAX_AND_OTHER',
  'NON_ORDER_SERVICE_FEE'
]);

const SUPPLIER_PAYMENT_CATEGORIES_SET = new Set([
  'THANH_TOAN_NCC',
  'CHI_TRA_NCC',
  'TRA_TIEN_NCC',
  'COC_NCC',
  'CHI_COC_NCC'
]);

function normalizeUnifiedOfficeFilter(raw) {
  const s = foldVi(raw || 'ALL').toUpperCase().replace(/[\s_-]+/g, '');
  if (!s || s === 'ALL' || s === 'TATCA' || s === 'TATCADONVI') return 'ALL';
  if (s === 'VPPT' || s === 'PHUTHO' || s === 'VPPHUTHO') return 'VPPT';
  if (s === 'VPDN' || s === 'DANANG' || s === 'VPDANANG') return 'VPDN';
  if (s === 'VPHN' || s === 'HANOI' || s === 'VPHANOI') return 'VPHN';
  if (s === 'HQ' || s === 'TRUSO' || s === 'TRUSOCHINH' || s === 'VANPHONGCHINH') return 'HQ';
  return 'ALL';
}

function normalizeUnifiedMode(raw) {
  const s = String(raw || 'actual').trim().toLowerCase();
  if (s === 'projected' || s === 'planned' || s === 'dukien' || s === 'du_kien') return 'projected';
  if (s === 'compare' || s === 'sosanh' || s === 'so_sanh') return 'compare';
  return 'actual';
}

function resolveUnifiedPeriodRange(periodTypeRaw, periodKeyRaw, body = {}) {
  const rawType = String(periodTypeRaw || body?.periodType || '').trim().toLowerCase();
  const rawKey = String(periodKeyRaw || body?.periodKey || body?.ym || '').trim().toUpperCase();
  const vnNow = getVnDateParts();

  let periodType = (rawType === 'quarter' || rawType === 'year' || rawType === 'month') ? rawType : '';
  if (!periodType) {
    if (/^\d{4}-Q[1-4]$/.test(rawKey)) periodType = 'quarter';
    else if (/^\d{4}$/.test(rawKey)) periodType = 'year';
    else periodType = 'month';
  }

  if (periodType === 'year') {
    const yMatch = /^(\d{4})/.exec(rawKey);
    const year = yMatch ? Number(yMatch[1]) : (Number(body?.year) || Number(vnNow.year) || 2026);
    return {
      periodType: 'year',
      periodKey: String(year),
      year,
      month: null,
      quarter: null,
      start: `${year}-01-01`,
      end: `${year}-12-31`,
      label: `Năm ${year}`
    };
  }

  if (periodType === 'quarter') {
    const qMatch = /^(\d{4})-?Q([1-4])$/.exec(rawKey);
    const year = qMatch ? Number(qMatch[1]) : (Number(body?.year) || Number(vnNow.year) || 2026);
    const quarter = qMatch ? Number(qMatch[2]) : Math.max(1, Math.min(4, Number(body?.quarter) || Math.ceil((Number(vnNow.month) || 1) / 3)));
    const startMonth = (quarter - 1) * 3 + 1;
    const endMonth = startMonth + 2;
    return {
      periodType: 'quarter',
      periodKey: `${year}-Q${quarter}`,
      year,
      month: null,
      quarter,
      start: `${year}-${String(startMonth).padStart(2, '0')}-01`,
      end: lastDayOfMonthIso(year, endMonth),
      label: `Quý ${quarter}/${year}`
    };
  }

  const mMatch = /^(\d{4})-(\d{2})/.exec(rawKey);
  const year = mMatch ? Number(mMatch[1]) : (Number(body?.year) || Number(vnNow.year) || 2026);
  const month = mMatch ? Math.max(1, Math.min(12, Number(mMatch[2]))) : Math.max(1, Math.min(12, Number(body?.month) || Number(vnNow.month) || 1));
  const mmStr = String(month).padStart(2, '0');
  return {
    periodType: 'month',
    periodKey: `${year}-${mmStr}`,
    year,
    month,
    quarter: null,
    start: `${year}-${mmStr}-01`,
    end: lastDayOfMonthIso(year, month),
    label: `Tháng ${month}/${year}`
  };
}

function classifyIsoDateVsRange(isoDate, range) {
  const d = normalizeIsoDate(isoDate);
  if (!d || !range?.start || !range?.end) return 'UNKNOWN';
  if (d < range.start) return 'BEFORE';
  if (d > range.end) return 'AFTER';
  return 'IN';
}

function makeNullFiveColRow() {
  return { VPPT: null, VPDN: null, VPHN: null, HQ: null, TOTAL: null };
}

function makeZeroFiveColRow() {
  return { VPPT: 0, VPDN: 0, VPHN: 0, HQ: 0, TOTAL: 0 };
}

function addUnifiedCol(row, colKey, delta) {
  const v = Math.round(Number(delta) || 0);
  if (!v) return;
  const k = UNIFIED_OFFICE_KEYS.includes(colKey) ? colKey : 'HQ';
  row[k] = (row[k] || 0) + v;
  row.TOTAL = (row.TOTAL || 0) + v;
}

function resolveOfficeIncomeCol(catObj, voucher) {
  if (catObj?.officeBranchCode && UNIFIED_OFFICE_KEYS.includes(catObj.officeBranchCode)) {
    return catObj.officeBranchCode;
  }
  const rawId = String(catObj?.id || voucher?.reconcileCategory30 || voucher?.category30 || '').trim().toUpperCase();
  if (rawId === 'THU_VAN_PHONG_PHU_THO') return 'VPPT';
  if (rawId === 'THU_VAN_PHONG_DA_NANG') return 'VPDN';
  if (rawId === 'THU_VAN_PHONG_HA_NOI') return 'VPHN';
  if (rawId === 'THU_VAN_PHONG_TRU_SO') return 'HQ';
  return mapBranchTo2027Col(voucher?.branchOffice || voucher?.branchCode || voucher?.branch || '');
}

export function resolveUnifiedOrderSaleAndNet(order, rawItems = null) {
  const attachedItems = Array.isArray(rawItems) && rawItems.length > 0
    ? rawItems
    : (Array.isArray(order?.items) && order.items.length > 0 ? order.items : null);
  const effectiveOrder = (attachedItems && isSuspectStaleZeroNetOrder(order))
    ? reconcileReportOrderFromItems(order, attachedItems)
    : order;

  const rawSale = effectiveOrder.totalReceivable ?? effectiveOrder.salePrice ?? effectiveOrder.totalPrice ?? effectiveOrder.revenueVnd;
  const parsedSale = (rawSale === null || rawSale === undefined || String(rawSale).trim() === '')
    ? null
    : Number(rawSale);
  const missingPrice = effectiveOrder.missingPrice === true
    || parsedSale === null
    || !Number.isFinite(parsedSale)
    || parsedSale < 0
    || (parsedSale === 0 && !hasValidSellPrice(effectiveOrder));
  const salePrice = missingPrice ? null : Math.round(parsedSale);

  const rawNet = effectiveOrder.totalNet ?? effectiveOrder.totalPayable ?? effectiveOrder.netPrice;
  const parsedNet = (rawNet === null || rawNet === undefined || String(rawNet).trim() === '')
    ? null
    : Number(rawNet);
  const isUnconfirmedZeroNet = !missingPrice
    && salePrice > 0
    && parsedNet === 0
    && !isOrderExplicitZeroNet(effectiveOrder);
  const hasMissingNet = effectiveOrder.missingNet === true
    || Number(effectiveOrder.netMissingCount || 0) > 0
    || String(effectiveOrder.netStatus || '').trim().toLowerCase() === 'missing'
    || parsedNet === null
    || !Number.isFinite(parsedNet)
    || (parsedNet < 0)
    || isUnconfirmedZeroNet
    || isOrderMissingNetForParity(effectiveOrder);

  const directCosts = Math.max(0, Math.round(Number(effectiveOrder.directOrderCosts ?? effectiveOrder.directCost ?? 0) || 0));
  const netCost = hasMissingNet ? null : Math.max(0, Math.round(parsedNet) + directCosts);
  const expectedProfit = (!missingPrice && !hasMissingNet) ? (salePrice - netCost) : null;

  return {
    salePrice,
    netCost,
    directCosts,
    missingPrice,
    hasMissingNet,
    expectedProfit
  };
}

/**
 * Pure engine for v6.11.65 Item #6: Unified Summary Report (7 Groups Lan Anh I..VII x 5 Unit Columns)
 * with exact Booking Carryover accounting, Office Income isolation, Reconciled Cashflow by 4 accounts,
 * Data Checks, and Empty-Period null (em-dash '—') semantics.
 */
export function computeUnifiedSummaryReport({
  periodType = 'month',
  periodKey = '',
  year = null,
  month = null,
  quarter = null,
  office = 'ALL',
  branch = '',
  mode = 'actual',
  orders = [],
  itemsByOrder = null,
  vouchers = [],
  bankTransactions = [],
  paymentAllocations = [],
  reserveFunds = [],
  reserveFundBudgets = {},
  openingBalances = null,
  payrollRuns = [],
  payrollObligations = [],
  dataEnv = 'live',
  canViewFinancialColumns = true
} = {}) {
  const range = resolveUnifiedPeriodRange(periodType, periodKey, { year, month, quarter });
  const officeFilter = normalizeUnifiedOfficeFilter(office || branch || 'ALL');
  const resolvedMode = normalizeUnifiedMode(mode);

  const matchesOffice = (colKey) => officeFilter === 'ALL' || colKey === officeFilter;

  // KT37.03B: Payroll accrual & verified bank cash outflow (strictly additive; empty inputs leave all numbers 100% unchanged)
  const hasPayrollInput = (Array.isArray(payrollRuns) && payrollRuns.length > 0)
    || (Array.isArray(payrollObligations) && payrollObligations.length > 0);
  const payrollAccrual = hasPayrollInput
    ? buildPayrollAccrualForReportPeriod({
        payrollRuns,
        payrollObligations,
        periodRange: {
          startDate: range.start,
          endDate: range.end,
          startYm: String(range.start || '').slice(0, 7),
          endYm: String(range.end || '').slice(0, 7)
        },
        officeFilter
      })
    : {
        periodRange: {
          startYm: String(range.start || '').slice(0, 7),
          endYm: String(range.end || '').slice(0, 7),
          startDate: range.start,
          endDate: range.end
        },
        officeFilter,
        closedRunsCount: 0,
        closedRunIds: [],
        closedRunYms: [],
        draftRunsCount: 0,
        draftRunYms: [],
        accrualByCostUnit: {
          VPPT: { grossSalaryVnd: 0, companyInsuranceExpenseVnd: 0, employeeInsuranceVnd: 0, agencyInsurancePayableVnd: 0, pitTaxVnd: 0, netPayVnd: 0, totalCostVnd: 0 },
          VPDN: { grossSalaryVnd: 0, companyInsuranceExpenseVnd: 0, employeeInsuranceVnd: 0, agencyInsurancePayableVnd: 0, pitTaxVnd: 0, netPayVnd: 0, totalCostVnd: 0 },
          VPHN: { grossSalaryVnd: 0, companyInsuranceExpenseVnd: 0, employeeInsuranceVnd: 0, agencyInsurancePayableVnd: 0, pitTaxVnd: 0, netPayVnd: 0, totalCostVnd: 0 },
          HQ: { grossSalaryVnd: 0, companyInsuranceExpenseVnd: 0, employeeInsuranceVnd: 0, agencyInsurancePayableVnd: 0, pitTaxVnd: 0, netPayVnd: 0, totalCostVnd: 0 },
          TOTAL: { grossSalaryVnd: 0, companyInsuranceExpenseVnd: 0, employeeInsuranceVnd: 0, agencyInsurancePayableVnd: 0, pitTaxVnd: 0, netPayVnd: 0, totalCostVnd: 0 }
        },
        accrualTotals: { grossSalaryVnd: 0, companyInsuranceExpenseVnd: 0, employeeInsuranceVnd: 0, agencyInsurancePayableVnd: 0, pitTaxVnd: 0, netPayVnd: 0, totalCostVnd: 0 },
        filteredAccrualTotals: { grossSalaryVnd: 0, companyInsuranceExpenseVnd: 0, employeeInsuranceVnd: 0, agencyInsurancePayableVnd: 0, pitTaxVnd: 0, netPayVnd: 0, totalCostVnd: 0 },
        cashOutflowByType: { salary: 0, insurance: 0, pit_tax: 0, total: 0 },
        cashOutflowByCostUnit: { VPPT: 0, VPDN: 0, VPHN: 0, HQ: 0, TOTAL: 0 },
        cashOutflowTotalVnd: 0,
        unverifiedPaymentsIgnoredCount: 0,
        linkedVoucherNos: [],
        linkedObligationIds: []
      };
  const payrollLinkedVoucherNoSet = new Set(
    (Array.isArray(payrollAccrual.linkedVoucherNos) ? payrollAccrual.linkedVoucherNos : [])
      .map((s) => String(s || '').trim().toUpperCase())
      .filter(Boolean)
  );
  const payrollLinkedObligationIdSet = new Set(
    (Array.isArray(payrollAccrual.linkedObligationIds) ? payrollAccrual.linkedObligationIds : [])
      .map((s) => String(s || '').trim())
      .filter(Boolean)
  );
  const payrollLinkedProposalIdSet = new Set();
  if (hasPayrollInput) {
    for (const rawOb of (Array.isArray(payrollObligations) ? payrollObligations : [])) {
      const ob = rawOb?.data && typeof rawOb.data === 'object' ? { docId: rawOb.id, ...rawOb.data } : rawOb;
      if (!ob || typeof ob !== 'object') continue;
      for (const pid of [ob.proposalDocId, ob.proposalNo, ob.linkedDncNo]) {
        const cleanPid = String(pid || '').trim().toUpperCase();
        if (cleanPid) payrollLinkedProposalIdSet.add(cleanPid);
      }
    }
  }

  // Build bankTx lookup & active OUT payment allocations lookup for strict statement-date & partial-paid attribution
  const bankTxById = new Map();
  for (const rawTx of (Array.isArray(bankTransactions) ? bankTransactions : [])) {
    const tx = rawTx?.data && typeof rawTx.data === 'object' ? { id: rawTx.id, ...rawTx.data } : rawTx;
    if (!tx || typeof tx !== 'object') continue;
    const txId = String(tx.txId || tx.bankTxId || tx.id || '').trim();
    if (txId) bankTxById.set(txId, tx);
    if (tx.id && tx.id !== txId) bankTxById.set(String(tx.id).trim(), tx);
  }
  const allocationsByVoucherNo = new Map();
  for (const rawAlloc of (Array.isArray(paymentAllocations) ? paymentAllocations : [])) {
    const a = rawAlloc?.data && typeof rawAlloc.data === 'object' ? { allocationId: rawAlloc.id, ...rawAlloc.data } : rawAlloc;
    if (!a || typeof a !== 'object') continue;
    const vNo = String(a.voucherNo || a.pcVoucherNo || '').trim().toUpperCase();
    if (!vNo) continue;
    if (!allocationsByVoucherNo.has(vNo)) allocationsByVoucherNo.set(vNo, []);
    allocationsByVoucherNo.get(vNo).push(a);
  }

  // 1. Index reconciled vouchers (excluding voided, cancelled, deleted, test, PTC pending, CQ internal, reserve fund, direct-to-supplier)
  // KT37.05: Bank cashflow preserves 100% real bank money (including Booking 2026 separated into booking2026InVnd/OutVnd/NetVnd),
  // while 2027 business P&L, g1..g7, nonOrderVouchersInPeriod, and Reserve Fund strictly exclude pure 2026 & subtract mixed booking2026AmountVnd.
  const linkedReceiptsByOrder = new Map();
  const linkedPaymentsByOrder = new Map();
  const nonOrderVouchersInPeriod = [];
  const allReconciledCashInPeriod = [];
  let unallocatedBankTxCount = 0;
  let booking2026InVnd = 0;
  let booking2026OutVnd = 0;
  let booking2026Count = 0;
  const booking2026CountedByBankTxId = new Map();

  // M16: Track verified Reserve Fund actual cash outflows/inflows ONCE (already recorded in cashflowByAccount — 0% double-count!)
  const hasPersistedReserveCatalog = Array.isArray(reserveFunds) && reserveFunds.length > 0;
  const isDpKhacArchivedOrDeleted = hasPersistedReserveCatalog && (
    reserveFunds.some((f) => normalizeReserveFundCode(f?.code || f?.fundCode || '', { allowDynamic: true }) === 'DP-KHAC' && (f.archived === true || f.deleted === true || f.isDeleted === true))
    || !reserveFunds.some((f) => normalizeReserveFundCode(f?.code || f?.fundCode || '', { allowDynamic: true }) === 'DP-KHAC' && f.archived !== true && f.deleted !== true && f.isDeleted !== true)
  );
  const resolveReserveFundActualCode = (rawInput) => {
    const trimmed = sanitizeOpsText(rawInput || '', 40);
    const norm = normalizeReserveFundCode(trimmed, { allowDynamic: true });
    if (norm) return norm;
    if (trimmed) return trimmed.toUpperCase();
    return isDpKhacArchivedOrDeleted ? 'UNMAPPED_DP' : 'DP-KHAC';
  };
  let reserveFundActualOutVnd = 0;
  let reserveFundActualInVnd = 0;
  const reserveFundActualByCode = new Map();
  const reserveFundActualTransactions = [];
  const recordReserveFundActualTx = (rawVoucher, direction, amountVnd, cashDate, accountGroup) => {
    const amt = Math.max(0, Math.round(Number(amountVnd) || 0));
    if (amt <= 0) return;
    if (direction === 'OUT') reserveFundActualOutVnd += amt;
    else reserveFundActualInVnd += amt;
    const rawCode = resolveReserveFundActualCode(
      rawVoucher?.reserveFundCode || rawVoucher?.dpCode || rawVoucher?.fundCode || rawVoucher?.dpFundCode || ''
    );
    if (!reserveFundActualByCode.has(rawCode)) {
      reserveFundActualByCode.set(rawCode, { code: rawCode, actualOutVnd: 0, actualInVnd: 0, actualNetSpendVnd: 0 });
    }
    const slot = reserveFundActualByCode.get(rawCode);
    if (direction === 'OUT') slot.actualOutVnd += amt;
    else slot.actualInVnd += amt;
    slot.actualNetSpendVnd = slot.actualOutVnd - slot.actualInVnd;
    reserveFundActualTransactions.push({
      voucherNo: String(rawVoucher?.voucherNo || rawVoucher?.voucherId || rawVoucher?.id || ''),
      reserveFundCode: rawCode,
      direction,
      amountVnd: amt,
      statementDate: cashDate,
      accountGroup: normalizeFundAccountGroup(accountGroup || 'COMPANY_BANK'),
      note: sanitizeOpsText(rawVoucher?.reason || rawVoucher?.note || '', 160)
    });
  };

  // M17: Track prepaid multi-period expense schedule allocations (`allocationSchedule`) independently of bank cash date
  const prepaidAllocatedExpensesInPeriod = [];
  let prepaidAllocatedTotalVnd = 0;
  const rangeStartYm = String(range.start || '').slice(0, 7);
  const rangeEndYm = String(range.end || '').slice(0, 7);

  const cashflowByAccount = {
    COMPANY_BANK: { key: 'COMPANY_BANK', label: 'TK Công ty', inVnd: 0, outVnd: 0, netVnd: 0, count: 0 },
    PL_ACCOUNT: { key: 'PL_ACCOUNT', label: 'TK PL', inVnd: 0, outVnd: 0, netVnd: 0, count: 0 },
    NTS_ACCOUNT: { key: 'NTS_ACCOUNT', label: 'TK NTS', inVnd: 0, outVnd: 0, netVnd: 0, count: 0 },
    OTHER_SOURCE: { key: 'OTHER_SOURCE', label: 'Nguồn khác', inVnd: 0, outVnd: 0, netVnd: 0, count: 0 },
    TOTAL: { key: 'TOTAL', label: 'Tổng dòng tiền thực', inVnd: 0, outVnd: 0, netVnd: 0, count: 0 }
  };

  const recordCashflowAccount = (accountGroupRaw, direction, amountVnd) => {
    const amt = Math.max(0, Math.round(Number(amountVnd) || 0));
    if (amt <= 0) return;
    const normAcc = normalizeFundAccountGroup(accountGroupRaw || 'COMPANY_BANK');
    const bucketKey = cashflowByAccount[normAcc] ? normAcc : 'OTHER_SOURCE';
    const b = cashflowByAccount[bucketKey];
    if (direction === 'OUT') {
      b.outVnd += amt;
      cashflowByAccount.TOTAL.outVnd += amt;
    } else {
      b.inVnd += amt;
      cashflowByAccount.TOTAL.inVnd += amt;
    }
    b.netVnd = b.inVnd - b.outVnd;
    b.count += 1;
    cashflowByAccount.TOTAL.netVnd = cashflowByAccount.TOTAL.inVnd - cashflowByAccount.TOTAL.outVnd;
    cashflowByAccount.TOTAL.count += 1;
  };

  const seenVoucherIds = new Set();
  const seenOutflowTxKeys = new Set();
  const voucherLinkedBankTxIds = new Set();
  const reserveFundCountedBankTxIds = new Set();
  const markBankTxKey = (targetSet, ...rawKeys) => {
    for (const rk of rawKeys) {
      const norm = String(rk || '').trim().toUpperCase();
      if (norm) targetSet.add(norm);
    }
  };
  for (const raw of (Array.isArray(vouchers) ? vouchers : [])) {
    if (!raw || typeof raw !== 'object') continue;
    const v = raw.data && typeof raw.data === 'object' ? { voucherId: raw.id, ...raw.data } : raw;
    if (v.status === 'voided' || v.status === 'cancelled' || v.isCancelled === true || v.isDeleted === true) continue;
    if (isRecordTestData(v)) continue;
    if (isPendingReceiptVoucher(v)) continue;
    if (v.adjustmentKind === 'PERIOD_ADJUSTMENT' && v.status !== 'APPROVED') continue;
    if (isFundTransferVoucher(v)) continue;
    if (String(v.contributionMode || '').trim().toUpperCase() === COMMIT_POOL_CONTRIBUTION_MODES.DIRECT_TO_SUPPLIER) continue;
    const rk = String(v.recordKind || v.recordType || v.docKind || '').trim().toLowerCase();
    if (rk === 'disbursement_proposal' || rk === 'dnc' || rk === 'payment_request' || rk === 'advance_request') continue;

    const vid = String(v.voucherId || v.voucherNo || v.id || '').trim().toUpperCase();
    if (vid) {
      if (seenVoucherIds.has(vid)) continue;
      seenVoucherIds.add(vid);
    }

    const rawScenarioInput = v.specialScenario || v.reconcileScenario || v.specialScenarioCode || v.category30 || v.businessCategory || '';
    const scenarioMeta = classifyReconcileSpecialScenario(rawScenarioInput) || (v.note ? classifyReconcileSpecialScenario(v.note) : null);
    if (scenarioMeta && (
      scenarioMeta.code === RECONCILE_SPECIAL_SCENARIOS.OVERPAYMENT_MISDIRECTED_REFUND
      || scenarioMeta.code === RECONCILE_SPECIAL_SCENARIOS.CASH_INTERNAL_TRANSFER
    )) {
      continue;
    }

    const fullAmt = Math.max(0, Math.round(Number(v.approvedAmountVnd ?? v.amountVnd ?? v.amount ?? 0) || 0));
    if (fullAmt <= 0) continue;

    const isPure2026Voucher = String(v.status || '').trim().toLowerCase() === 'classified_booking_2026'
      || isPureBooking2026Record(v);
    const vBooking2026SliceFull = isPure2026Voucher ? fullAmt : getBooking2026SliceVnd(v, fullAmt);
    const v2027FullAmt = isPure2026Voucher ? 0 : Math.max(0, fullAmt - vBooking2026SliceFull);

    const vt = normalizeVoucherType(v.voucherType || (String(v.direction || '').toUpperCase() === 'OUT' ? 'PC' : 'PT'));
    const direction = String(v.direction || '').trim().toUpperCase() === 'OUT' || vt === VOUCHER_TYPES.PAYMENT ? 'OUT' : 'IN';

    // KT37.03B: Skip double-counting any payroll PC voucher already governed by closed payroll runs / obligations
    if (direction === 'OUT' && hasPayrollInput) {
      const vNoUpper = String(v.voucherNo || vid || '').trim().toUpperCase();
      const vObligationId = String(v.payrollObligationId || v.obligationId || '').trim();
      const vLinkedDnc = String(v.linkedDncNo || v.proposalNo || '').trim().toUpperCase();
      const vSourceType = String(v.sourceType || '').trim().toLowerCase();
      const isLinkedPayrollPc = Boolean(
        (vNoUpper && payrollLinkedVoucherNoSet.has(vNoUpper))
        || (vObligationId && payrollLinkedObligationIdSet.has(vObligationId))
        || (vLinkedDnc && payrollLinkedProposalIdSet.has(vLinkedDnc))
        || (vSourceType.startsWith('payroll_') && payrollAccrual.closedRunsCount > 0)
      );
      if (isLinkedPayrollPc) continue;
    }

    const catInput = v.reconcileCategory30 || v.category30 || v.businessCategory || '';
    const catObj = normalizeReconcile2027Category(catInput);
    const catId = String(catObj?.id || catInput || '').trim().toUpperCase();
    const isOfficeInc = direction === 'IN' && (
      isOfficeIncomeCategory(catObj || catId)
      || String(v.businessCategory || '').trim().toUpperCase() === BUSINESS_CATEGORIES.OFFICE_INCOME
    );
    const colKey = isOfficeInc
      ? resolveOfficeIncomeCol(catObj, v)
      : mapBranchTo2027Col(v.branchOffice || v.branchCode || v.branch || '');

    // Exclude Reserve Fund & Supplier Fund Top-up/Advance vouchers from accounting P&L (still visible in cashflow if reconciled)
    const isReserveFund = catId === 'QUY_DU_PHONG'
      || Boolean(v.reserveFundCode || v.dpCode || v.fundCode || v.dpFundCode);
    const isSupplierFundTopup = isSupplierFundTopupOrAdvanceVoucher(v)
      || catId === 'NAP_QUY_NCC'
      || catId === 'COC_TRA_TRUOC_NCC';
    const linkedOrderCode = String(v.orderCode || v.linkedOrderCode || '').trim().toUpperCase();
    const isOrderCash = Boolean(linkedOrderCode) && !isOfficeInc && (
      direction === 'IN'
      || SUPPLIER_PAYMENT_CATEGORIES_SET.has(catId)
      || String(v.businessCategory || '').trim().toUpperCase() === 'SUPPLIER_PAYMENT'
      || String(v.businessCategory || '').trim().toUpperCase() === BUSINESS_CATEGORIES.ORDER_SUPPLIER_PAYMENT
      || !catId
    );
    const isOtherCost = direction === 'OUT' && !isSupplierFundTopup && (
      OTHER_COST_CATEGORIES_SET.has(catId)
      || String(v.opexGroup || '').trim().toUpperCase() === 'OPEX_OTHER'
      || String(v.costGroup || '').trim().toLowerCase() === 'other'
    );

    if (direction === 'OUT') {
      // v6.11.68 Priority #1: Strictly reconciled-only PC gate!
      // ONLY bank-statement-matched outflows (`Đã chi` or `partial_paid` actualPaidVnd) attributed strictly to statementDate
      // count in Thực chi / Đã chi, Dòng tiền, and Lỗ/Lãi thực tế.
      // Unreconciled PCs (Chờ chuyển / Chờ đối soát / uncSent: true) stay ONLY in Còn phải chi (0 thực chi, 0 P&L thực tế).
      const pcNormalized = { ...v, voucherType: VOUCHER_TYPES.PAYMENT, voucherNo: v.voucherNo || vid };
      const vAllocs = vid ? (allocationsByVoucherNo.get(vid) || []) : [];
      const rawOutflowEvents = resolveVerifiedPaymentOutflowEvents(pcNormalized, {
        allocations: vAllocs,
        bankTxById
      });

      const hasMultiPeriodAlloc = !isPure2026Voucher
        && v2027FullAmt > 0
        && !isOrderCash
        && !isReserveFund
        && !isSupplierFundTopup
        && Array.isArray(v.allocationSchedule)
        && v.allocationSchedule.length > 1;

      let paidUpToEnd = 0;
      let paidInPeriod = 0;
      let remainingPc2026Slice = isPure2026Voucher ? Infinity : vBooking2026SliceFull;
      let countedB26OutVoucher = false;
      for (const ev of rawOutflowEvents) {
        const globalTxKey = ev.txKey ? `${vid}__${ev.txKey}` : '';
        if (globalTxKey) {
          if (seenOutflowTxKeys.has(globalTxKey)) continue;
          seenOutflowTxKeys.add(globalTxKey);
        }
        markBankTxKey(voucherLinkedBankTxIds, ev.txKey, v.bankTxId, v.linkedBankTxId, v.reconciledBankTxId, v.reconcileTxId, v.txId);
        const ev2026Amt = isPure2026Voucher ? ev.amountVnd : Math.min(ev.amountVnd, remainingPc2026Slice);
        if (!isPure2026Voucher) remainingPc2026Slice -= ev2026Amt;
        const ev2027Amt = Math.max(0, ev.amountVnd - ev2026Amt);
        const cashDate = ev.statementDate || '';
        const cashPos = classifyIsoDateVsRange(cashDate, range);
        if (ev2027Amt > 0 && (cashPos === 'BEFORE' || cashPos === 'IN')) {
          paidUpToEnd += ev2027Amt;
        }
        if (ev2027Amt > 0 && cashPos === 'IN') {
          paidInPeriod += ev2027Amt;
        }

        if (cashPos === 'IN' && matchesOffice(colKey)) {
          recordCashflowAccount(ev.accountGroup || v.accountGroup || v.fundAccountGroup || 'COMPANY_BANK', 'OUT', ev.amountVnd);
          if (ev2026Amt > 0) {
            booking2026OutVnd += ev2026Amt;
            if (!countedB26OutVoucher) {
              booking2026Count += 1;
              countedB26OutVoucher = true;
            }
            const b26TxKey = String(ev.txKey || v.bankTxId || v.linkedBankTxId || '').trim();
            if (b26TxKey) {
              booking2026CountedByBankTxId.set(b26TxKey, (booking2026CountedByBankTxId.get(b26TxKey) || 0) + ev2026Amt);
            }
          }
          allReconciledCashInPeriod.push({
            voucherNo: v.voucherNo || vid,
            direction: 'OUT',
            amountVnd: ev.amountVnd,
            cashDate,
            office: colKey,
            accountGroup: normalizeFundAccountGroup(ev.accountGroup || v.accountGroup || v.fundAccountGroup || 'COMPANY_BANK'),
            categoryId: catId,
            isOfficeIncome: false,
            ...(ev2026Amt > 0 ? { isBooking2026: true, booking2026AmountVnd: ev2026Amt } : {}),
            orderCode: linkedOrderCode,
            note: sanitizeOpsText(v.reason || v.note || '', 120)
          });
        }

        if (isPure2026Voucher || ev2027Amt <= 0) {
          continue;
        }

        if (isReserveFund) {
          if (cashPos === 'IN' && matchesOffice(colKey)) {
            markBankTxKey(reserveFundCountedBankTxIds, ev.txKey, v.bankTxId, v.linkedBankTxId, v.reconciledBankTxId, v.reconcileTxId, v.txId);
            recordReserveFundActualTx(v, 'OUT', ev2027Amt, cashDate, ev.accountGroup || v.accountGroup || v.fundAccountGroup);
          }
          continue;
        }

        if (isSupplierFundTopup) {
          // Item #13: Supplier fund top-up / deposit (NAP_QUY_NCC, COC_TRA_TRUOC_NCC, FUND_COMMIT_ADVANCE)
          // already counted ONCE in Bank Cashflow OUT above; 0 P&L OpEx at top-up time!
          continue;
        }

        if (isOrderCash) {
          if (!linkedPaymentsByOrder.has(linkedOrderCode)) linkedPaymentsByOrder.set(linkedOrderCode, []);
          linkedPaymentsByOrder.get(linkedOrderCode).push({
            voucherNo: v.voucherNo || vid,
            amountVnd: ev2027Amt,
            cashDate,
            cashPos,
            office: colKey,
            accountGroup: normalizeFundAccountGroup(ev.accountGroup || v.accountGroup || v.fundAccountGroup || 'COMPANY_BANK'),
            note: sanitizeOpsText(v.reason || v.note || '', 120)
          });
        } else if (cashPos === 'IN' && matchesOffice(colKey)) {
          nonOrderVouchersInPeriod.push({
            voucherNo: v.voucherNo || vid,
            direction: 'OUT',
            amountVnd: ev2027Amt,
            cashDate,
            office: colKey,
            categoryId: catId,
            categoryLabel: catObj?.label || catId || 'Chi phí vận hành',
            isOfficeIncome: false,
            isUnpaidAccrual: false,
            isOtherCost,
            isMultiPeriodAllocated: hasMultiPeriodAlloc,
            note: sanitizeOpsText(v.reason || v.note || '', 120)
          });
        }
      }

      // M17: Track prepaid multi-period allocationSchedule (e.g. SMS/rent paid upfront, allocated across benefit months)
      if (hasMultiPeriodAlloc && matchesOffice(colKey)) {
        let allocInPeriod = 0;
        for (const step of v.allocationSchedule) {
          const stepYm = String(step?.ym || '').trim().slice(0, 7);
          if (stepYm && rangeStartYm && rangeEndYm && stepYm >= rangeStartYm && stepYm <= rangeEndYm) {
            allocInPeriod += Math.max(0, Math.round(Number(step?.amount ?? step?.amountVnd) || 0));
          }
        }
        if (allocInPeriod > 0) {
          prepaidAllocatedTotalVnd += allocInPeriod;
          prepaidAllocatedExpensesInPeriod.push({
            voucherNo: v.voucherNo || vid,
            office: colKey,
            categoryId: catId,
            categoryLabel: catObj?.label || catId || 'Chi phí phân bổ trả trước',
            allocatedInPeriodVnd: allocInPeriod,
            totalVoucherAmountVnd: v2027FullAmt,
            paidUpToEndVnd: paidUpToEnd,
            isOtherCost,
            benefitMonth: String(v.benefitMonth || v.allocationStartMonth || ''),
            statementDate: String(v.statementDate || ''),
            note: sanitizeOpsText(v.reason || v.note || '', 120)
          });
        }
      }

      // Unpaid / remaining portion of non-order approved PC -> strictly `Còn phải chi` ONLY (0 thực chi, 0 lỗ/lãi thực tế!)
      if (!isPure2026Voucher && v2027FullAmt > 0 && !isOrderCash && !isReserveFund && !isSupplierFundTopup && matchesOffice(colKey)) {
        const isVerifiedPc = rawOutflowEvents.length > 0;
        const unpaidAsOfEnd = isVerifiedPc
          ? Math.max(0, v2027FullAmt - paidUpToEnd)
          : Math.min(v2027FullAmt, getUnpaidPaymentAmountVnd(pcNormalized));
        if (unpaidAsOfEnd > 0) {
          const issueDate = toVnIsoDate(v.voucherDate || v.dueDate || v.createdAt || '');
          const issuePos = classifyIsoDateVsRange(issueDate, range);
          if (issuePos === 'IN' || (issuePos === 'BEFORE' && paidInPeriod > 0) || (!issueDate && paidInPeriod > 0)) {
            nonOrderVouchersInPeriod.push({
              voucherNo: v.voucherNo || vid,
              direction: 'OUT',
              amountVnd: unpaidAsOfEnd,
              cashDate: issueDate,
              office: colKey,
              categoryId: catId,
              categoryLabel: catObj?.label || catId || 'Chi phí vận hành',
              isOfficeIncome: false,
              isUnpaidAccrual: true,
              isOtherCost,
              isMultiPeriodAllocated: hasMultiPeriodAlloc,
              note: sanitizeOpsText(v.reason || v.note || '', 120)
            });
          }
        }
      }
      continue;
    }

    // Direction === 'IN' (Receipt / PT)
    if (v.isReconciled === false || v.isVerified === false || String(v.reconcileStatus || '').trim().toLowerCase() === 'pending') continue;
    const linkedTxId = String(v.bankTxId || v.linkedBankTxId || v.reconciledBankTxId || v.reconcileTxId || '').trim();
    const linkedTx = linkedTxId ? (bankTxById.get(linkedTxId) || null) : null;
    const cashDate = resolveStatementTxDateIso(v) || (linkedTx ? resolveStatementTxDateIso(linkedTx) : '');
    const cashPos = classifyIsoDateVsRange(cashDate, range);

    if (cashPos === 'IN' && matchesOffice(colKey)) {
      recordCashflowAccount(v.accountGroup || v.fundAccountGroup || 'COMPANY_BANK', 'IN', fullAmt);
      if (vBooking2026SliceFull > 0) {
        booking2026InVnd += vBooking2026SliceFull;
        booking2026Count += 1;
        if (linkedTxId) {
          booking2026CountedByBankTxId.set(linkedTxId, (booking2026CountedByBankTxId.get(linkedTxId) || 0) + vBooking2026SliceFull);
        }
      }
      allReconciledCashInPeriod.push({
        voucherNo: v.voucherNo || vid,
        direction: 'IN',
        amountVnd: fullAmt,
        cashDate,
        office: colKey,
        accountGroup: normalizeFundAccountGroup(v.accountGroup || v.fundAccountGroup || 'COMPANY_BANK'),
        categoryId: catId,
        isOfficeIncome: isOfficeInc,
        ...(vBooking2026SliceFull > 0 ? { isBooking2026: true, booking2026AmountVnd: vBooking2026SliceFull } : {}),
        orderCode: linkedOrderCode,
        note: sanitizeOpsText(v.reason || v.note || '', 120)
      });
    }

    if (isPure2026Voucher || v2027FullAmt <= 0) {
      continue;
    }

    if (isReserveFund) {
      if (cashPos === 'IN' && matchesOffice(colKey)) {
        markBankTxKey(voucherLinkedBankTxIds, linkedTxId, v.bankTxId, v.linkedBankTxId, v.txId);
        markBankTxKey(reserveFundCountedBankTxIds, linkedTxId, v.bankTxId, v.linkedBankTxId, v.txId);
        recordReserveFundActualTx(v, 'IN', v2027FullAmt, cashDate, v.accountGroup || v.fundAccountGroup);
      }
      continue;
    }

    if (isOrderCash) {
      if (!linkedReceiptsByOrder.has(linkedOrderCode)) linkedReceiptsByOrder.set(linkedOrderCode, []);
      linkedReceiptsByOrder.get(linkedOrderCode).push({
        voucherNo: v.voucherNo || vid,
        amountVnd: v2027FullAmt,
        cashDate,
        cashPos,
        office: colKey,
        accountGroup: normalizeFundAccountGroup(v.accountGroup || v.fundAccountGroup || 'COMPANY_BANK'),
        note: sanitizeOpsText(v.reason || v.note || '', 120)
      });
      continue;
    }

    if (cashPos === 'IN' && matchesOffice(colKey)) {
      nonOrderVouchersInPeriod.push({
        voucherNo: v.voucherNo || vid,
        direction: 'IN',
        amountVnd: v2027FullAmt,
        cashDate,
        office: colKey,
        categoryId: catId,
        categoryLabel: catObj?.label || catId || 'Thu khác',
        isOfficeIncome: isOfficeInc,
        isUnpaidAccrual: false,
        isOtherCost: false,
        note: sanitizeOpsText(v.reason || v.note || '', 120)
      });
    }
  }

  // Check bankTransactions for Booking 2026 cashflow preservation & unallocated statement lines in period
  for (const rawTx of (Array.isArray(bankTransactions) ? bankTransactions : [])) {
    const tx = rawTx?.data && typeof rawTx.data === 'object' ? { id: rawTx.id, ...rawTx.data } : rawTx;
    if (!tx || typeof tx !== 'object') continue;
    if (isRecordTestData(tx) || tx.isDeleted === true) continue;
    const st = String(tx.allocationStatus || tx.reconcileStatus || tx.status || '').trim().toLowerCase();
    if (st === 'voided' || st === 'ignored' || st === 'cancelled' || st === 'pending' || isFundTransferVoucher(tx)) continue;
    const txDate = toVnIsoDate(tx.statementDate || tx.txDate || tx.bankTxDate || tx.createdAt || '');
    if (classifyIsoDateVsRange(txDate, range) !== 'IN') continue;

    const txOffice = mapBranchTo2027Col(tx.branchOffice || tx.branchCode || tx.branch || '');
    const txId = String(tx.txId || tx.bankTxId || tx.id || '').trim();
    const txAmt = Math.max(0, Math.round(Number(tx.amountVnd ?? tx.amount ?? 0) || 0));
    const isPure2026Tx = st === 'classified_booking_2026' || isPureBooking2026Record(tx);
    const tx2026Slice = isPure2026Tx ? txAmt : getBooking2026SliceVnd(tx, txAmt);
    if (tx2026Slice > 0 && matchesOffice(txOffice)) {
      const already2026 = (txId ? (booking2026CountedByBankTxId.get(txId) || 0) : 0)
        || (tx.id && tx.id !== txId ? (booking2026CountedByBankTxId.get(String(tx.id).trim()) || 0) : 0);
      const rem2026 = Math.max(0, tx2026Slice - already2026);
      if (rem2026 > 0) {
        const txDir = String(tx.direction || 'IN').trim().toUpperCase() === 'OUT' ? 'OUT' : 'IN';
        const txAcc = tx.accountGroup || tx.fundAccountGroup || 'COMPANY_BANK';
        recordCashflowAccount(txAcc, txDir, rem2026);
        if (txDir === 'OUT') booking2026OutVnd += rem2026;
        else booking2026InVnd += rem2026;
        booking2026Count += 1;
        allReconciledCashInPeriod.push({
          voucherNo: '',
          bankTxId: txId,
          direction: txDir,
          amountVnd: rem2026,
          cashDate: txDate,
          office: txOffice,
          accountGroup: normalizeFundAccountGroup(txAcc),
          categoryId: 'BOOKING_2026',
          isBooking2026: true,
          booking2026AmountVnd: rem2026,
          isOfficeIncome: false,
          orderCode: String(tx.booking2026OrderRef || ''),
          note: sanitizeOpsText(tx.booking2026Note || tx.description || 'Booking 2026', 120)
        });
      }
    }

    if (isPure2026Tx) continue;

    // Mục 7 (v6.11.97): Include bankTransactions tagged with reserveFundCode (Sheet col AJ) that have NOT yet been linked to a PC in VOUCHERS_CASH
    // Strictly deduplicated by bankTxId / linkedVoucherNo to guarantee 0% double-count & 0% double-deduction!
    const txRawReserveCode = tx.reserveFundCode || tx.dpCode || tx.fundCode || tx.dpFundCode || '';
    const txCat30 = String(tx.reconcileCategory30 || tx.category30 || tx.categoryId || '').trim().toUpperCase();
    const isTxReserveFund = Boolean(txRawReserveCode || txCat30 === 'QUY_DU_PHONG');
    if (isTxReserveFund && matchesOffice(txOffice)) {
      const txKeyUpper = txId.toUpperCase();
      const txDocKeyUpper = String(tx.id || '').trim().toUpperCase();
      const txLinkedVNo = String(tx.linkedVoucherNo || tx.voucherNo || '').trim().toUpperCase();
      const alreadyHandledByVoucher = Boolean(
        (txKeyUpper && (reserveFundCountedBankTxIds.has(txKeyUpper) || voucherLinkedBankTxIds.has(txKeyUpper)))
        || (txDocKeyUpper && (reserveFundCountedBankTxIds.has(txDocKeyUpper) || voucherLinkedBankTxIds.has(txDocKeyUpper)))
        || (txLinkedVNo && seenVoucherIds.has(txLinkedVNo))
      );
      if (!alreadyHandledByVoucher) {
        const tx2027Amt = Math.max(0, txAmt - tx2026Slice);
        if (tx2027Amt > 0) {
          const txDir = String(tx.direction || 'OUT').trim().toUpperCase() === 'IN' ? 'IN' : 'OUT';
          const txAcc = tx.accountGroup || tx.fundAccountGroup || 'COMPANY_BANK';
          markBankTxKey(reserveFundCountedBankTxIds, txKeyUpper, txDocKeyUpper);
          recordCashflowAccount(txAcc, txDir, tx2027Amt);
          allReconciledCashInPeriod.push({
            voucherNo: txLinkedVNo || '',
            bankTxId: txId,
            direction: txDir,
            amountVnd: tx2027Amt,
            cashDate: txDate,
            office: txOffice,
            accountGroup: normalizeFundAccountGroup(txAcc),
            categoryId: 'QUY_DU_PHONG',
            reserveFundCode: resolveReserveFundActualCode(txRawReserveCode),
            isOfficeIncome: false,
            orderCode: '',
            note: sanitizeOpsText(tx.reason || tx.note || tx.description || 'Chi quỹ dự phòng (sao kê AJ)', 120)
          });
          recordReserveFundActualTx(tx, txDir, tx2027Amt, txDate, txAcc);
        }
      }
      continue;
    }

    if (tx2026Slice > 0 && txAmt > 0 && (Math.max(0, Math.round(Number(tx.allocatedAmount) || 0)) + tx2026Slice) >= txAmt) {
      continue;
    }
    const isUnallocated = tx.isAllocated === false
      || st === 'unallocated'
      || st === 'pending'
      || st === 'unmatched'
      || (!tx.linkedVoucherNo && !tx.voucherNo && !tx.orderCode && !tx.reconcileCategory30);
    if (isUnallocated) unallocatedBankTxCount += 1;
  }

  // 2. Accumulators for 7 Lan Anh groups (actual & projected)
  const g1Actual = makeZeroFiveColRow();
  const g1Proj = makeZeroFiveColRow();
  const g1BookingActual = makeZeroFiveColRow();
  const g1BookingProj = makeZeroFiveColRow();
  const g1OfficeActual = makeZeroFiveColRow();
  const g1OfficeProj = makeZeroFiveColRow();
  const g1OtherActual = makeZeroFiveColRow();
  const g1OtherProj = makeZeroFiveColRow();

  const g2PaidActual = makeZeroFiveColRow();
  const g2PaidProj = makeZeroFiveColRow();
  const g2RemPayActual = makeZeroFiveColRow();
  const g2RemPayProj = makeZeroFiveColRow();
  const g2TotalActual = makeZeroFiveColRow();
  const g2TotalProj = makeZeroFiveColRow();

  const g3Actual = makeZeroFiveColRow();
  const g3Proj = makeZeroFiveColRow();
  const g3PriorProfitActual = makeZeroFiveColRow();
  const g3PriorProfitProj = makeZeroFiveColRow();
  const g3AfterCostActual = makeZeroFiveColRow();
  const g3AfterCostProj = makeZeroFiveColRow();

  const g4Actual = makeZeroFiveColRow();
  const g4Proj = makeZeroFiveColRow();

  const g5Actual = makeZeroFiveColRow();
  const g5Proj = makeZeroFiveColRow();

  const g6Actual = makeZeroFiveColRow();
  const g6Proj = makeZeroFiveColRow();

  // Operating cost trackers (excluding supplier NET & excluding VI. Chi phí khác) for Lợi nhuận sau chi phí (trước chi phí khác)
  // Pending/unreconciled `chờ chuyển` PCs (`isUnpaidAccrual === true`) are disclosed separately in pendingDisbursementByCol
  // and NEVER subtracted from Projected Profit (`g3AfterCostProj` / `g7Proj`).
  const opexActualByCol = makeZeroFiveColRow();
  const opexProjByCol = makeZeroFiveColRow();
  const pendingDisbursementByCol = makeZeroFiveColRow();
  const pendingDisbursementItems = [];

  const drilldownByGroup = {
    GROUP_I_REVENUE: [],
    GROUP_II_COSTS: [],
    GROUP_II_COSTS_ACTUAL: [],
    GROUP_II_COSTS_PROJECTED: [],
    GROUP_II_COSTS_REMAINING_PAYABLE: [],
    GROUP_III_BOOKING_PROFIT: [],
    GROUP_IV_REMAINING_RECEIVABLE: [],
    GROUP_V_TOTAL_ORDERS: [],
    GROUP_VI_OTHER_COSTS: [],
    GROUP_VII_COMPANY_NET_PL: []
  };

  // M17: V3..V10 order counters per office + TOTAL (`V6=V3-V4`, `V7=V3-V4-V5`, `V8=V9+V10`)
  const v3ByCol = makeZeroFiveColRow();
  const v4ByCol = makeZeroFiveColRow();
  const v5ByCol = makeZeroFiveColRow();
  const v9ByCol = makeZeroFiveColRow();
  const v10ByCol = makeZeroFiveColRow();

  const missingNetOrders = [];
  const missingPriceOrders = [];
  const invalidPlaceholderCheckOutOrders = [];
  const carryoverOrders = [];
  let hasAnyActivity = reserveFundActualOutVnd > 0 || reserveFundActualInVnd > 0;

  // 3. Process active orders with strict Carryover semantics & M17 4-date-axis tracking
  for (const rawOrd of (Array.isArray(orders) ? orders : [])) {
    if (!rawOrd || typeof rawOrd !== 'object') continue;
    const o = rawOrd.data && typeof rawOrd.data === 'object' ? { orderCode: rawOrd.id, ...rawOrd.data } : rawOrd;
    const orderCode = String(o.orderCode || o.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    if (isRecordTestData(o) || isPureBooking2026Record(o)) continue;

    const colKey = mapBranchTo2027Col(o.branchCode || o.branch || '');
    if (!matchesOffice(colKey)) continue;

    // Booking origin period is strictly bookingDate / bookedDate / createdAt
    const originDate = toVnIsoDate(o.bookingDate || o.bookedDate || o.createdAt || '');
    const originPos = classifyIsoDateVsRange(originDate, range);

    // M17 V3 & V4: Track cancelled orders in period for exact V6 = V3 - V4 identity without polluting revenue/active counts!
    if (isOrderInactive(o)) {
      const isCancelledOnly = String(o.status || '').trim().toLowerCase() === 'cancelled' || o.isCancelled === true;
      if (isCancelledOnly && o.isDeleted !== true && originPos === 'IN') {
        addUnifiedCol(v3ByCol, colKey, 1);
        addUnifiedCol(v4ByCol, colKey, 1);
      }
      continue;
    }

    if (originPos === 'AFTER') continue;

    const orderItems = (itemsByOrder instanceof Map && itemsByOrder.get(orderCode))
      || (itemsByOrder && typeof itemsByOrder === 'object' && !Array.isArray(itemsByOrder) ? itemsByOrder[orderCode] : null)
      || null;
    const { salePrice, netCost, missingPrice, hasMissingNet, expectedProfit } = resolveUnifiedOrderSaleAndNet(o, orderItems);

    // Collect cashflow events for this order (from vouchers + optional inline order.receiptEvents / paymentEvents)
    const receipts = [...(linkedReceiptsByOrder.get(orderCode) || [])];
    const payments = [...(linkedPaymentsByOrder.get(orderCode) || [])];

    if (Array.isArray(o.receiptEvents)) {
      for (const ev of o.receiptEvents) {
        const amt = Math.max(0, Math.round(Number(ev?.amountVnd ?? ev?.amount ?? 0) || 0));
        if (amt <= 0) continue;
        const cDate = toVnIsoDate(ev.statementDate || ev.reconciledAt || ev.date || '');
        const cPos = classifyIsoDateVsRange(cDate, range);
        receipts.push({ voucherNo: ev.voucherNo || '', amountVnd: amt, cashDate: cDate, cashPos: cPos, office: colKey, accountGroup: ev.accountGroup || 'COMPANY_BANK' });
        if (cPos === 'IN') recordCashflowAccount(ev.accountGroup || 'COMPANY_BANK', 'IN', amt);
      }
    }
    if (Array.isArray(o.paymentEvents)) {
      for (const ev of o.paymentEvents) {
        const amt = Math.max(0, Math.round(Number(ev?.amountVnd ?? ev?.amount ?? 0) || 0));
        if (amt <= 0) continue;
        const cDate = toVnIsoDate(ev.statementDate || ev.reconciledAt || ev.date || '');
        const cPos = classifyIsoDateVsRange(cDate, range);
        payments.push({ voucherNo: ev.voucherNo || '', amountVnd: amt, cashDate: cDate, cashPos: cPos, office: colKey, accountGroup: ev.accountGroup || 'COMPANY_BANK' });
        if (cPos === 'IN') recordCashflowAccount(ev.accountGroup || 'COMPANY_BANK', 'OUT', amt);
      }
    }

    let receivedBefore = 0;
    let receivedIn = 0;
    let paidBefore = 0;
    let paidIn = 0;

    if (receipts.length > 0) {
      for (const r of receipts) {
        if (r.cashPos === 'BEFORE') receivedBefore += r.amountVnd;
        else if (r.cashPos === 'IN') receivedIn += r.amountVnd;
      }
    } else if (o.actualReceived !== undefined && o.actualReceived !== null) {
      const legacyRec = Math.max(0, Math.round(Number(o.actualReceived) || 0));
      if (originPos === 'IN') receivedIn = legacyRec;
      else if (originPos === 'BEFORE') receivedBefore = legacyRec;
    }

    if (payments.length > 0) {
      for (const p of payments) {
        if (p.cashPos === 'BEFORE') paidBefore += p.amountVnd;
        else if (p.cashPos === 'IN') paidIn += p.amountVnd;
      }
    } else if (o.actualPaid !== undefined && o.actualPaid !== null) {
      const legacyPaid = Math.max(0, Math.round(Number(o.actualPaid) || 0));
      if (originPos === 'IN') paidIn = legacyPaid;
      else if (originPos === 'BEFORE') paidBefore = legacyPaid;
    }

    const cumReceivedBefore = receivedBefore;
    const cumReceivedEnd = receivedBefore + receivedIn;
    const cumPaidBefore = paidBefore;
    const cumPaidEnd = paidBefore + paidIn;

    const openReceivableStart = salePrice !== null ? Math.max(0, salePrice - cumReceivedBefore) : 0;
    const openPayableStart = netCost !== null ? Math.max(0, netCost - cumPaidBefore) : 0;
    const remainingReceivableEnd = salePrice !== null ? Math.max(0, salePrice - cumReceivedEnd) : 0;
    const remainingPayableEnd = netCost !== null ? Math.max(0, netCost - cumPaidEnd) : 0;

    // Net verification timing (if netVerifiedDate is provided, NET wasn't verified before that date)
    const netVerifiedDate = toVnIsoDate(o.netVerifiedDate || '');
    const netVerifiedBeforeStart = !hasMissingNet && (
      !netVerifiedDate || classifyIsoDateVsRange(netVerifiedDate, range) === 'BEFORE'
    );
    const netVerifiedAsOfEnd = !hasMissingNet && (
      !netVerifiedDate || classifyIsoDateVsRange(netVerifiedDate, range) !== 'AFTER'
    );

    const isCollected100Before = !missingPrice && salePrice > 0 && cumReceivedBefore >= salePrice;
    const isCollected100AsOfEnd = !missingPrice && salePrice > 0 && cumReceivedEnd >= salePrice;

    // M17: Extract 4 independent date axes + guard year <= 2001 placeholder checkOut dates!
    const latestReceiptDate = receipts.reduce((acc, r) => (r.cashDate && r.cashDate > acc ? r.cashDate : acc), '');
    const fourDateAxes = extractOrderFourDateAxes(o, { statementDate: latestReceiptDate });
    const serviceCompletedInOrBeforePeriod = Boolean(
      !fourDateAxes.hasInvalidCheckOutPlaceholder
      && fourDateAxes.checkOutDate
      && classifyIsoDateVsRange(fourDateAxes.checkOutDate, range) !== 'AFTER'
    );

    const wasEligibleBeforeStart = isCollected100Before && netVerifiedBeforeStart;
    const isEligibleAsOfEnd = isCollected100AsOfEnd && netVerifiedAsOfEnd;
    const newlyEligibleInPeriod = !wasEligibleBeforeStart && isEligibleAsOfEnd;

    if (originPos === 'IN') {
      // CURRENT PERIOD ORDER
      hasAnyActivity = true;

      if (fourDateAxes.hasInvalidCheckOutPlaceholder) {
        invalidPlaceholderCheckOutOrders.push({
          orderCode,
          office: colKey,
          bookingDate: originDate,
          rawCheckOut: fourDateAxes.rawCheckOutInvalid,
          reason: 'Ngày check-out lỗi placeholder (năm <= 2001) — không tính là đã hoàn thành dịch vụ.'
        });
      }

      // Group V: Total orders in period & V3..V10 exact algebraic counters
      addUnifiedCol(g5Actual, colKey, 1);
      addUnifiedCol(g5Proj, colKey, 1);
      addUnifiedCol(v3ByCol, colKey, 1);
      const isPendingCompletionForV5 = Boolean(
        fourDateAxes.hasInvalidCheckOutPlaceholder
        || hasMissingNet
        || missingPrice
        || (fourDateAxes.checkOutDate ? !serviceCompletedInOrBeforePeriod : !isEligibleAsOfEnd)
      );
      if (isPendingCompletionForV5) addUnifiedCol(v5ByCol, colKey, 1);
      if (isCollected100AsOfEnd && remainingReceivableEnd === 0) addUnifiedCol(v9ByCol, colKey, 1);
      else addUnifiedCol(v10ByCol, colKey, 1);

      drilldownByGroup.GROUP_V_TOTAL_ORDERS.push({
        orderCode,
        office: colKey,
        bookingDate: originDate,
        dateAxes: {
          bookingDate: fourDateAxes.bookingDate || originDate,
          kpiPeriod: fourDateAxes.bookingYm || (originDate ? originDate.slice(0, 7) : ''),
          serviceCompletionDate: fourDateAxes.checkOutDate,
          checkInDate: fourDateAxes.checkInDate,
          bankTxDate: fourDateAxes.cashDate,
          expensePeriod: fourDateAxes.checkOutYm || fourDateAxes.bookingYm || '',
          hasInvalidCheckOutPlaceholder: fourDateAxes.hasInvalidCheckOutPlaceholder
        },
        guestRepName: sanitizeOpsText(o.guestRepName || '', 80),
        salePriceVnd: salePrice,
        netCostVnd: netCost,
        status: String(o.status || 'confirmed')
      });

      if (missingPrice) {
        missingPriceOrders.push({ orderCode, office: colKey, bookingDate: originDate, reason: 'Thiếu giá bán (chờ bổ sung)' });
      }
      if (hasMissingNet) {
        missingNetOrders.push({ orderCode, office: colKey, bookingDate: originDate, salePriceVnd: salePrice, reason: 'Thiếu giá NET (không tính lãi ảo)' });
      }

      if (canViewFinancialColumns) {
        // Group I: Thu (Actual = cash received in period; Projected = real sale price from booking)
        addUnifiedCol(g1BookingActual, colKey, receivedIn);
        addUnifiedCol(g1Actual, colKey, receivedIn);
        const projRevForOrder = salePrice !== null ? salePrice : receivedIn;
        addUnifiedCol(g1BookingProj, colKey, projRevForOrder);
        addUnifiedCol(g1Proj, colKey, projRevForOrder);
        if (receivedIn > 0 || projRevForOrder > 0) {
          drilldownByGroup.GROUP_I_REVENUE.push({
            kind: 'booking_current',
            orderCode,
            office: colKey,
            bookingDate: originDate,
            actualVnd: receivedIn,
            projectedVnd: projRevForOrder,
            note: 'Thu booking trong kỳ'
          });
        }

        // Group II: Chi phí (Đã chi = supplier paid in period; Còn phải chi = open supplier payable)
        addUnifiedCol(g2PaidActual, colKey, paidIn);
        addUnifiedCol(g2PaidProj, colKey, paidIn);
        addUnifiedCol(g2RemPayActual, colKey, remainingPayableEnd);
        addUnifiedCol(g2RemPayProj, colKey, remainingPayableEnd);
        addUnifiedCol(g2TotalActual, colKey, paidIn + remainingPayableEnd);
        addUnifiedCol(g2TotalProj, colKey, paidIn + remainingPayableEnd);
        if (paidIn > 0 || remainingPayableEnd > 0) {
          const itemProj = {
            kind: 'supplier_current',
            orderCode,
            office: colKey,
            paidVnd: paidIn,
            remainingPayableVnd: remainingPayableEnd,
            totalVnd: paidIn + remainingPayableEnd,
            isPaidReconciled: paidIn > 0,
            modeScope: paidIn > 0 && remainingPayableEnd === 0 ? 'actual_and_projected' : 'projected',
            note: 'Giá vốn / chi NCC booking trong kỳ'
          };
          drilldownByGroup.GROUP_II_COSTS_PROJECTED.push(itemProj);
          if (paidIn > 0) {
            drilldownByGroup.GROUP_II_COSTS_ACTUAL.push({
              ...itemProj,
              amountVnd: paidIn,
              remainingPayableVnd: 0,
              totalVnd: paidIn,
              isPaidReconciled: true,
              modeScope: 'actual'
            });
          }
          if (remainingPayableEnd > 0) {
            drilldownByGroup.GROUP_II_COSTS_REMAINING_PAYABLE.push({
              ...itemProj,
              amountVnd: remainingPayableEnd,
              modeScope: 'remaining_payable'
            });
          }
        }

        // Group III: Lợi nhuận booking
        // Projected = real booking profit (ONLY when both salePrice and NET exist — NEVER treat NET=0!)
        // Actual = ONLY when 100% collected AND NET verified!
        const projProfit = expectedProfit !== null ? expectedProfit : 0;
        const actualProfit = (newlyEligibleInPeriod && expectedProfit !== null) ? expectedProfit : 0;
        if (projProfit !== 0) addUnifiedCol(g3Proj, colKey, projProfit);
        if (actualProfit !== 0) addUnifiedCol(g3Actual, colKey, actualProfit);
        drilldownByGroup.GROUP_III_BOOKING_PROFIT.push({
          kind: 'current_period',
          orderCode,
          office: colKey,
          bookingDate: originDate,
          projectedProfitVnd: expectedProfit,
          actualEligibleProfitVnd: actualProfit,
          isPriorPeriod: false,
          missingNet: hasMissingNet,
          missingPrice,
          isFullyCollected: isCollected100AsOfEnd
        });

        // Group IV: Còn phải thu
        if (remainingReceivableEnd > 0) {
          addUnifiedCol(g4Actual, colKey, remainingReceivableEnd);
          addUnifiedCol(g4Proj, colKey, remainingReceivableEnd);
          drilldownByGroup.GROUP_IV_REMAINING_RECEIVABLE.push({
            orderCode,
            office: colKey,
            bookingDate: originDate,
            isCarryover: false,
            salePriceVnd: salePrice,
            receivedVnd: cumReceivedEnd,
            remainingReceivableVnd: remainingReceivableEnd
          });
        }
      }
    } else if (originPos === 'BEFORE') {
      // PRIOR PERIOD CARRYOVER ORDER
      // Relevant to this period ONLY if it had open balance at start, cash movement in period, or became newly eligible in period
      const isCarryoverActiveInPeriod = (
        openReceivableStart > 0
        || openPayableStart > 0
        || receivedIn > 0
        || paidIn > 0
        || newlyEligibleInPeriod
      );
      if (!isCarryoverActiveInPeriod) continue;

      hasAnyActivity = true;
      carryoverOrders.push({
        orderCode,
        office: colKey,
        originDate,
        openReceivableStartVnd: openReceivableStart,
        openPayableStartVnd: openPayableStart,
        receivedInPeriodVnd: receivedIn,
        paidInPeriodVnd: paidIn,
        remainingReceivableEndVnd: remainingReceivableEnd,
        remainingPayableEndVnd: remainingPayableEnd,
        newlyEligibleProfitVnd: (newlyEligibleInPeriod && expectedProfit !== null) ? expectedProfit : 0
      });

      if (hasMissingNet && (receivedIn > 0 || openReceivableStart > 0)) {
        missingNetOrders.push({ orderCode, office: colKey, bookingDate: originDate, salePriceVnd: salePrice, isCarryover: true, reason: 'Đơn kỳ trước còn thiếu giá NET' });
      }

      if (canViewFinancialColumns) {
        // Carryover Rule: ONLY record incremental cash received/paid in this period (NEVER re-record full original order value!)
        if (receivedIn > 0 || remainingReceivableEnd > 0) {
          addUnifiedCol(g1BookingActual, colKey, receivedIn);
          addUnifiedCol(g1Actual, colKey, receivedIn);
          // Projected inflow from prior-period carryover = open receivable at start (= receivedIn + remainingReceivableEnd)
          const carryoverProjInflow = receivedIn + remainingReceivableEnd;
          addUnifiedCol(g1BookingProj, colKey, carryoverProjInflow);
          addUnifiedCol(g1Proj, colKey, carryoverProjInflow);
          drilldownByGroup.GROUP_I_REVENUE.push({
            kind: 'booking_carryover',
            orderCode,
            office: colKey,
            bookingDate: originDate,
            actualVnd: receivedIn,
            projectedVnd: carryoverProjInflow,
            note: 'Thu công nợ booking kỳ trước (chỉ phần phát sinh trong kỳ)'
          });
        }

        if (paidIn > 0 || remainingPayableEnd > 0) {
          addUnifiedCol(g2PaidActual, colKey, paidIn);
          addUnifiedCol(g2PaidProj, colKey, paidIn);
          addUnifiedCol(g2RemPayActual, colKey, remainingPayableEnd);
          addUnifiedCol(g2RemPayProj, colKey, remainingPayableEnd);
          addUnifiedCol(g2TotalActual, colKey, paidIn + remainingPayableEnd);
          addUnifiedCol(g2TotalProj, colKey, paidIn + remainingPayableEnd);
          const itemCarryProj = {
            kind: 'supplier_carryover',
            orderCode,
            office: colKey,
            paidVnd: paidIn,
            remainingPayableVnd: remainingPayableEnd,
            totalVnd: paidIn + remainingPayableEnd,
            isPaidReconciled: paidIn > 0,
            modeScope: paidIn > 0 && remainingPayableEnd === 0 ? 'actual_and_projected' : 'projected',
            note: 'Chi trả NCC booking kỳ trước (chỉ phần phát sinh trong kỳ)'
          };
          drilldownByGroup.GROUP_II_COSTS_PROJECTED.push(itemCarryProj);
          if (paidIn > 0) {
            drilldownByGroup.GROUP_II_COSTS_ACTUAL.push({
              ...itemCarryProj,
              amountVnd: paidIn,
              remainingPayableVnd: 0,
              totalVnd: paidIn,
              isPaidReconciled: true,
              modeScope: 'actual'
            });
          }
          if (remainingPayableEnd > 0) {
            drilldownByGroup.GROUP_II_COSTS_REMAINING_PAYABLE.push({
              ...itemCarryProj,
              amountVnd: remainingPayableEnd,
              modeScope: 'remaining_payable'
            });
          }
        }

        // Group III sub-row: Lợi nhuận booking kỳ trước — counted EXACTLY ONCE when completing in this period!
        if (newlyEligibleInPeriod && expectedProfit !== null) {
          addUnifiedCol(g3PriorProfitActual, colKey, expectedProfit);
          addUnifiedCol(g3Actual, colKey, expectedProfit);
          addUnifiedCol(g3PriorProfitProj, colKey, expectedProfit);
          addUnifiedCol(g3Proj, colKey, expectedProfit);
          drilldownByGroup.GROUP_III_BOOKING_PROFIT.push({
            kind: 'prior_period_completed',
            orderCode,
            office: colKey,
            bookingDate: originDate,
            projectedProfitVnd: expectedProfit,
            actualEligibleProfitVnd: expectedProfit,
            isPriorPeriod: true,
            note: 'Đơn kỳ trước hoàn tất thu đủ 100% & đủ NET trong kỳ này (ghi nhận đúng 1 lần)'
          });
        } else if (!wasEligibleBeforeStart && expectedProfit !== null && (openReceivableStart > 0 || receivedIn > 0)) {
          // Still pending completion -> projected prior-period profit only, actual = 0!
          addUnifiedCol(g3PriorProfitProj, colKey, expectedProfit);
          addUnifiedCol(g3Proj, colKey, expectedProfit);
        }

        // Group IV: Open receivable carried into end of this period
        if (remainingReceivableEnd > 0) {
          addUnifiedCol(g4Actual, colKey, remainingReceivableEnd);
          addUnifiedCol(g4Proj, colKey, remainingReceivableEnd);
          drilldownByGroup.GROUP_IV_REMAINING_RECEIVABLE.push({
            orderCode,
            office: colKey,
            bookingDate: originDate,
            isCarryover: true,
            salePriceVnd: salePrice,
            receivedVnd: cumReceivedEnd,
            remainingReceivableVnd: remainingReceivableEnd
          });
        }
      }
    }
  }

  // 4. Process non-order vouchers (Thu văn phòng OFFICE_INCOME, Thu khác, Chi phí vận hành, Chi phí khác)
  if (canViewFinancialColumns) {
    for (const nv of nonOrderVouchersInPeriod) {
      hasAnyActivity = true;
      const colKey = nv.office;
      if (nv.direction === 'IN') {
        if (nv.isOfficeIncome) {
          // Isolated Thu văn phòng: added to I. Thu -> office_income ONLY (0% overlap with booking_received, 0% impact on Group V order count)
          addUnifiedCol(g1OfficeActual, colKey, nv.amountVnd);
          addUnifiedCol(g1OfficeProj, colKey, nv.amountVnd);
          addUnifiedCol(g1Actual, colKey, nv.amountVnd);
          addUnifiedCol(g1Proj, colKey, nv.amountVnd);
          drilldownByGroup.GROUP_I_REVENUE.push({
            kind: 'office_income',
            voucherNo: nv.voucherNo,
            office: colKey,
            cashDate: nv.cashDate,
            categoryId: nv.categoryId,
            categoryLabel: nv.categoryLabel,
            actualVnd: nv.amountVnd,
            projectedVnd: nv.amountVnd,
            note: nv.note || 'Thu văn phòng'
          });
        } else {
          addUnifiedCol(g1OtherActual, colKey, nv.amountVnd);
          addUnifiedCol(g1OtherProj, colKey, nv.amountVnd);
          addUnifiedCol(g1Actual, colKey, nv.amountVnd);
          addUnifiedCol(g1Proj, colKey, nv.amountVnd);
          drilldownByGroup.GROUP_I_REVENUE.push({
            kind: 'other_income',
            voucherNo: nv.voucherNo,
            office: colKey,
            cashDate: nv.cashDate,
            categoryId: nv.categoryId,
            categoryLabel: nv.categoryLabel,
            actualVnd: nv.amountVnd,
            projectedVnd: nv.amountVnd,
            note: nv.note || 'Thu khác'
          });
        }
      } else if (nv.isOtherCost) {
        // Group VI: Chi phí khác
        // M16/M17 + v6.11.68 Priority #1: Unreconciled/unpaid PC (`isUnpaidAccrual === true`) stays ONLY in Còn phải chi
        // & separate pendingDisbursement disclosure — NEVER subtracted from Actual OR Projected Profit (`g6Proj` / `g7Proj`)!
        if (nv.isUnpaidAccrual) {
          addUnifiedCol(g2RemPayActual, colKey, nv.amountVnd);
          addUnifiedCol(g2RemPayProj, colKey, nv.amountVnd);
          addUnifiedCol(g2TotalActual, colKey, nv.amountVnd);
          if (!nv.isMultiPeriodAllocated) {
            addUnifiedCol(g2TotalProj, colKey, nv.amountVnd);
          }
          addUnifiedCol(pendingDisbursementByCol, colKey, nv.amountVnd);
          const unpaidOtherItem = {
            kind: 'unpaid_other_cost',
            voucherNo: nv.voucherNo,
            office: colKey,
            cashDate: nv.cashDate,
            categoryId: nv.categoryId,
            categoryLabel: nv.categoryLabel,
            paidVnd: 0,
            remainingPayableVnd: nv.amountVnd,
            totalVnd: nv.amountVnd,
            isPaidReconciled: false,
            modeScope: 'remaining_payable',
            note: nv.note
          };
          pendingDisbursementItems.push({ ...unpaidOtherItem, amountVnd: nv.amountVnd });
          drilldownByGroup.GROUP_II_COSTS_PROJECTED.push(unpaidOtherItem);
          drilldownByGroup.GROUP_II_COSTS_REMAINING_PAYABLE.push({ ...unpaidOtherItem, amountVnd: nv.amountVnd });
        } else {
          addUnifiedCol(g6Actual, colKey, nv.amountVnd);
          if (!nv.isMultiPeriodAllocated) {
            addUnifiedCol(g6Proj, colKey, nv.amountVnd);
          }
          drilldownByGroup.GROUP_VI_OTHER_COSTS.push({
            voucherNo: nv.voucherNo,
            office: colKey,
            cashDate: nv.cashDate,
            categoryId: nv.categoryId,
            categoryLabel: nv.categoryLabel,
            amountVnd: nv.amountVnd,
            note: nv.note
          });
        }
      } else {
        // Operating cost -> Group II (Đã chi or Còn phải chi)
        // M16/M17 + v6.11.68 Priority #1: Unreconciled/unpaid PC (`isUnpaidAccrual === true`, e.g. PC0001-03 chờ chuyển)
        // stays ONLY in Còn phải chi & separate pendingDisbursement disclosure — NEVER subtracted from Actual OR Projected Profit!
        // v6.11.97 (Mục 7): Multi-period prepaid PC (`isMultiPeriodAllocated === true`) keeps 100% cash paid in Actual/Cashflow,
        // while Projected period cost (`opexProjByCol` / `g2TotalProj`) is attributed strictly by `allocationSchedule` below!
        if (nv.isUnpaidAccrual) {
          addUnifiedCol(g2RemPayActual, colKey, nv.amountVnd);
          addUnifiedCol(g2RemPayProj, colKey, nv.amountVnd);
          addUnifiedCol(g2TotalActual, colKey, nv.amountVnd);
          if (!nv.isMultiPeriodAllocated) {
            addUnifiedCol(g2TotalProj, colKey, nv.amountVnd);
          }
          addUnifiedCol(pendingDisbursementByCol, colKey, nv.amountVnd);
        } else {
          addUnifiedCol(g2PaidActual, colKey, nv.amountVnd);
          addUnifiedCol(g2TotalActual, colKey, nv.amountVnd);
          addUnifiedCol(opexActualByCol, colKey, nv.amountVnd);
          if (!nv.isMultiPeriodAllocated) {
            addUnifiedCol(g2PaidProj, colKey, nv.amountVnd);
            addUnifiedCol(g2TotalProj, colKey, nv.amountVnd);
            addUnifiedCol(opexProjByCol, colKey, nv.amountVnd);
          }
        }
        const opexItem = {
          kind: 'operating_cost',
          voucherNo: nv.voucherNo,
          office: colKey,
          cashDate: nv.cashDate,
          categoryId: nv.categoryId,
          categoryLabel: nv.categoryLabel,
          paidVnd: nv.isUnpaidAccrual ? 0 : nv.amountVnd,
          remainingPayableVnd: nv.isUnpaidAccrual ? nv.amountVnd : 0,
          totalVnd: nv.amountVnd,
          isPaidReconciled: !nv.isUnpaidAccrual,
          modeScope: nv.isUnpaidAccrual ? 'remaining_payable' : 'actual',
          note: nv.note
        };
        if (!nv.isMultiPeriodAllocated || nv.isUnpaidAccrual) {
          drilldownByGroup.GROUP_II_COSTS_PROJECTED.push(opexItem);
        }
        if (nv.isUnpaidAccrual) {
          pendingDisbursementItems.push({ ...opexItem, amountVnd: nv.amountVnd });
          drilldownByGroup.GROUP_II_COSTS_REMAINING_PAYABLE.push({ ...opexItem, amountVnd: nv.amountVnd });
        } else {
          drilldownByGroup.GROUP_II_COSTS_ACTUAL.push({ ...opexItem, amountVnd: nv.amountVnd, remainingPayableVnd: 0 });
        }
      }
    }
  }

  // 4a. v6.11.97 (Mục 7): Attribute prepaid multi-period `allocationSchedule` strictly to each benefit period's Projected OpEx
  // (while `cashflowByAccount` & `g2PaidActual` keep 100% of bank statement cash on statementDate!)
  if (canViewFinancialColumns && prepaidAllocatedExpensesInPeriod.length > 0) {
    for (const pe of prepaidAllocatedExpensesInPeriod) {
      const allocAmt = Math.max(0, Math.round(Number(pe.allocatedInPeriodVnd) || 0));
      if (allocAmt <= 0) continue;
      hasAnyActivity = true;
      const peCol = pe.office || 'HQ';
      if (pe.isOtherCost) {
        addUnifiedCol(g6Proj, peCol, allocAmt);
      } else {
        addUnifiedCol(opexProjByCol, peCol, allocAmt);
        addUnifiedCol(g2TotalProj, peCol, allocAmt);
        const paidPortion = Math.min(allocAmt, Math.max(0, Math.round(Number(pe.paidUpToEndVnd) || 0)));
        if (paidPortion > 0) {
          addUnifiedCol(g2PaidProj, peCol, paidPortion);
        }
        drilldownByGroup.GROUP_II_COSTS_PROJECTED.push({
          kind: 'prepaid_allocated_expense',
          voucherNo: pe.voucherNo,
          office: peCol,
          cashDate: pe.statementDate || range.start,
          categoryId: pe.categoryId,
          categoryLabel: pe.categoryLabel,
          paidVnd: paidPortion,
          remainingPayableVnd: Math.max(0, allocAmt - paidPortion),
          totalVnd: allocAmt,
          amountVnd: allocAmt,
          totalVoucherAmountVnd: pe.totalVoucherAmountVnd,
          isPaidReconciled: paidPortion >= allocAmt,
          modeScope: 'projected',
          note: pe.note || `Phân bổ chi phí trả trước kỳ ${range.periodKey}`
        });
      }
    }
  }

  // 4b. KT37.03B: Closed payroll accrual cost (gross + company-paid insurance; ZERO double-count of employeeInsuranceK),
  // remaining payable as of period end, and bank-verified cash outflows by statementDate in range.
  const payrollRemainingByUnit = { VPPT: 0, VPDN: 0, VPHN: 0, HQ: 0 };
  const payrollCashOutByUnit = { VPPT: 0, VPDN: 0, VPHN: 0, HQ: 0 };
  let payrollPayableRemainingTotalVnd = 0;
  let payrollCashOutVerifiedTotalVnd = 0;
  const payrollCashOutflowByTypeFiltered = { salary: 0, insurance: 0, pit_tax: 0, total: 0 };
  const payrollCostTotals = payrollAccrual.filteredAccrualTotals || {
    grossSalaryVnd: 0,
    companyInsuranceExpenseVnd: 0,
    employeeInsuranceVnd: 0,
    agencyInsurancePayableVnd: 0,
    pitTaxVnd: 0,
    netPayVnd: 0,
    totalCostVnd: 0
  };
  const hasClosedPayrollCost = Boolean(
    hasPayrollInput && payrollAccrual.closedRunsCount > 0 && payrollCostTotals.totalCostVnd > 0
  );

  if (hasPayrollInput && canViewFinancialColumns) {
    const unitKeys = ['VPPT', 'VPDN', 'VPHN', 'HQ'];
    const closedRunIdSet = new Set(
      (Array.isArray(payrollAccrual.closedRunIds) ? payrollAccrual.closedRunIds : [])
        .map((s) => String(s || '').trim())
        .filter(Boolean)
    );
    const closedRunYmSet = new Set(
      (Array.isArray(payrollAccrual.closedRunYms) ? payrollAccrual.closedRunYms : [])
        .map((s) => String(s || '').trim())
        .filter(Boolean)
    );
    const isIsoValid = (s) => /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(s || '').trim());

    // Accrual cost in period (strictly grossSalaryJ + companyInsuranceExpenseVnd, NEVER double-counting employeeInsuranceK)
    if (hasClosedPayrollCost) {
      hasAnyActivity = true;
      const periodYmLabel = Array.isArray(payrollAccrual.closedRunYms) && payrollAccrual.closedRunYms.length > 0
        ? Array.from(new Set(payrollAccrual.closedRunYms)).join(', ')
        : range.periodKey;
      for (const col of unitKeys) {
        if (!matchesOffice(col)) continue;
        const unitBucket = payrollAccrual.accrualByCostUnit[col];
        if (!unitBucket || !(unitBucket.totalCostVnd > 0)) continue;
        addUnifiedCol(opexActualByCol, col, unitBucket.totalCostVnd);
        addUnifiedCol(opexProjByCol, col, unitBucket.totalCostVnd);
        addUnifiedCol(g2TotalActual, col, unitBucket.totalCostVnd);
        addUnifiedCol(g2TotalProj, col, unitBucket.totalCostVnd);
        drilldownByGroup.GROUP_II_COSTS_PROJECTED.push({
          kind: 'payroll_accrual',
          voucherNo: `BL-${periodYmLabel}-${col}`,
          ym: periodYmLabel,
          office: col,
          cashDate: range.end,
          categoryId: 'LUONG_BAO_HIEM',
          categoryLabel: 'Lương & Bảo hiểm (Bảng lương đã chốt)',
          grossSalaryVnd: unitBucket.grossSalaryVnd,
          companyInsuranceExpenseVnd: unitBucket.companyInsuranceExpenseVnd,
          employeeInsuranceVnd: unitBucket.employeeInsuranceVnd,
          paidVnd: 0,
          remainingPayableVnd: 0,
          totalVnd: unitBucket.totalCostVnd,
          amountVnd: unitBucket.totalCostVnd,
          isPaidReconciled: false,
          modeScope: 'projected',
          note: `Chi phí lương gộp ${unitBucket.grossSalaryVnd} + BH DN chịu ${unitBucket.companyInsuranceExpenseVnd} (không cộng trùng BH NLĐ ${unitBucket.employeeInsuranceVnd})`
        });
      }
    }

    // Deduplicate obligations by docId/obligationId and compute remaining payable + verified bank cash outflows
    const seenObligationIds = new Set();
    for (const rawOb of (Array.isArray(payrollObligations) ? payrollObligations : [])) {
      const ob = rawOb?.data && typeof rawOb.data === 'object' ? { docId: rawOb.id, ...rawOb.data } : rawOb;
      if (!ob || typeof ob !== 'object') continue;
      const obId = String(ob.docId || ob.obligationId || '').trim();
      if (obId) {
        if (seenObligationIds.has(obId)) continue;
        seenObligationIds.add(obId);
      }
      const obRunId = String(ob.payrollRunId || '').trim();
      const obYm = String(ob.ym || '').trim();
      const obType = String(ob.obligationType || '').trim().toLowerCase();
      const obUnitAscii = normalizePayrollCostUnitKeyAscii(ob.costCenterOffice || 'HQ');
      const obAmountVnd = Math.max(0, Math.round(Number(ob.amountVnd) || 0));
      const payments = Array.isArray(ob.payments) ? ob.payments : [];

      let verifiedPaidAsOfEnd = 0;
      for (const p of payments) {
        if (!p || typeof p !== 'object') continue;
        const bankTxId = String(p.bankTxId || '').trim();
        const stmtDate = String(p.statementDate || '').trim();
        const amt = Math.round(Number(p.amountVnd) || 0);
        if (!bankTxId || !isIsoValid(stmtDate) || !(amt > 0)) continue;

        if (stmtDate <= range.end) {
          verifiedPaidAsOfEnd += amt;
        }
        const payPos = classifyIsoDateVsRange(stmtDate, range);
        if (payPos !== 'IN') continue;

        const payUnitAscii = p.costCenterOffice
          ? normalizePayrollCostUnitKeyAscii(p.costCenterOffice)
          : obUnitAscii;
        if (!matchesOffice(payUnitAscii)) continue;

        hasAnyActivity = true;
        payrollCashOutByUnit[payUnitAscii] = (payrollCashOutByUnit[payUnitAscii] || 0) + amt;
        payrollCashOutVerifiedTotalVnd += amt;
        if (obType === 'salary') payrollCashOutflowByTypeFiltered.salary += amt;
        else if (obType === 'insurance') payrollCashOutflowByTypeFiltered.insurance += amt;
        else if (obType === 'pit_tax') payrollCashOutflowByTypeFiltered.pit_tax += amt;
        payrollCashOutflowByTypeFiltered.total += amt;

        addUnifiedCol(g2PaidActual, payUnitAscii, amt);
        addUnifiedCol(g2PaidProj, payUnitAscii, amt);
        const payAccountGroup = normalizeFundAccountGroup(p.accountGroup || ob.accountGroup || 'COMPANY_BANK');
        recordCashflowAccount(payAccountGroup, 'OUT', amt);
        const payVoucherNo = String(p.voucherNo || p.pcVoucherNo || ob.voucherNo || ob.pcVoucherNo || obId || '').trim();
        allReconciledCashInPeriod.push({
          voucherNo: payVoucherNo,
          direction: 'OUT',
          amountVnd: amt,
          cashDate: stmtDate,
          office: payUnitAscii,
          accountGroup: payAccountGroup,
          categoryId: 'LUONG_BAO_HIEM',
          isOfficeIncome: false,
          orderCode: '',
          bankTxId,
          obligationId: obId,
          obligationType: obType,
          note: sanitizeOpsText(p.note || ob.title || `Thực chi ${obType || 'lương/BH/thuế'} kỳ ${obYm}`, 120)
        });
        drilldownByGroup.GROUP_II_COSTS_ACTUAL.push({
          kind: 'payroll_cash_out_verified',
          voucherNo: payVoucherNo,
          bankTxId,
          obligationId: obId,
          obligationKey: String(ob.obligationKey || ''),
          obligationType: obType,
          staffId: String(ob.staffId || ''),
          staffName: String(ob.staffName || ''),
          ym: obYm,
          office: payUnitAscii,
          cashDate: stmtDate,
          categoryId: 'LUONG_BAO_HIEM',
          categoryLabel: ob.title || 'Thực chi Lương / Bảo hiểm / Thuế TNCN',
          amountVnd: amt,
          paidVnd: amt,
          remainingPayableVnd: 0,
          totalVnd: amt,
          isPaidReconciled: true,
          modeScope: 'actual',
          note: sanitizeOpsText(p.note || `Sao kê ${stmtDate} - bankTxId: ${bankTxId}`, 160)
        });
      }

      // Remaining payable strictly for obligations tied to closed runs in this cost period
      const isTiedToClosedRunInPeriod = (obRunId && closedRunIdSet.has(obRunId)) || (obYm && closedRunYmSet.has(obYm));
      if (isTiedToClosedRunInPeriod && obAmountVnd > 0) {
        const remAmt = Math.max(0, obAmountVnd - verifiedPaidAsOfEnd);
        if (remAmt > 0) {
          const breakdown = ob.costBreakdownByUnit && typeof ob.costBreakdownByUnit === 'object' ? ob.costBreakdownByUnit : null;
          let allocatedShares = null;
          if (breakdown) {
            const entries = unitKeys
              .map((uk) => ({ uk, val: Math.max(0, Math.round(Number(breakdown[uk]) || 0)) }))
              .filter((e) => e.val > 0);
            const sumVal = entries.reduce((acc, e) => acc + e.val, 0);
            if (sumVal > 0) {
              allocatedShares = [];
              let running = 0;
              for (let i = 0; i < entries.length; i++) {
                const isLast = i === entries.length - 1;
                const share = isLast ? (remAmt - running) : Math.round((remAmt * entries[i].val) / sumVal);
                running += share;
                if (share > 0) allocatedShares.push({ uk: entries[i].uk, amt: share });
              }
            }
          }
          if (!allocatedShares) {
            allocatedShares = [{ uk: obUnitAscii, amt: remAmt }];
          }
          for (const share of allocatedShares) {
            if (!matchesOffice(share.uk) || !(share.amt > 0)) continue;
            hasAnyActivity = true;
            payrollRemainingByUnit[share.uk] = (payrollRemainingByUnit[share.uk] || 0) + share.amt;
            payrollPayableRemainingTotalVnd += share.amt;
            addUnifiedCol(g2RemPayActual, share.uk, share.amt);
            addUnifiedCol(g2RemPayProj, share.uk, share.amt);
            drilldownByGroup.GROUP_II_COSTS_REMAINING_PAYABLE.push({
              kind: 'payroll_remaining_payable',
              voucherNo: String(ob.voucherNo || ob.pcVoucherNo || ob.proposalNo || ob.proposalDocId || obId || ''),
              obligationId: obId,
              obligationKey: String(ob.obligationKey || ''),
              obligationType: obType,
              staffId: String(ob.staffId || ''),
              staffName: String(ob.staffName || ''),
              ym: obYm,
              office: share.uk,
              cashDate: range.end,
              categoryId: 'LUONG_BAO_HIEM',
              categoryLabel: ob.title || 'Nghĩa vụ lương / BH / thuế chưa đối soát NH',
              amountVnd: share.amt,
              paidVnd: 0,
              remainingPayableVnd: share.amt,
              totalVnd: share.amt,
              isPaidReconciled: false,
              modeScope: 'remaining_payable',
              note: sanitizeOpsText(`Phải trả bảng lương kỳ ${obYm} chưa xác nhận sao kê đến ${range.end}`, 160)
            });
          }
        }
      }
    }
  }

  // 5. Opening Balance 2027 (strictly from Lan Anh-confirmed 2026 closing — never fabricated or retroactively assigned!)
  const confirmedOpening = openingBalances && typeof openingBalances === 'object'
    ? (openingBalances[String(range.year)] || openingBalances[range.periodKey] || (openingBalances.confirmed === true ? openingBalances : null))
    : null;
  const openingBalanceMeta = confirmedOpening && confirmedOpening.confirmed === true
    ? {
        confirmed: true,
        status: 'CONFIRMED_BY_LAN_ANH',
        confirmedBy: String(confirmedOpening.confirmedBy || 'Nguyễn Thị Lan Anh'),
        confirmedAt: String(confirmedOpening.confirmedAt || ''),
        receivableVnd: Math.round(Number(confirmedOpening.receivableVnd || 0) || 0),
        payableVnd: Math.round(Number(confirmedOpening.payableVnd || 0) || 0),
        cashVnd: Math.round(Number(confirmedOpening.cashVnd || 0) || 0)
      }
    : {
        confirmed: false,
        status: 'NOT_CONFIRMED_YET',
        confirmedBy: '',
        confirmedAt: '',
        receivableVnd: null,
        payableVnd: null,
        cashVnd: null
      };

  // Compute Lợi nhuận sau chi phí (trước chi phí khác) & VII. Lỗ / Lãi công ty
  for (const col of UNIFIED_ALL_COLS) {
    g3AfterCostActual[col] = g3Actual[col] + g1OfficeActual[col] + g1OtherActual[col] - opexActualByCol[col];
    g3AfterCostProj[col] = g3Proj[col] + g1OfficeProj[col] + g1OtherProj[col] - opexProjByCol[col];
  }

  // M07 Drilldown Gate: In 'actual' (Thực tế) mode, GROUP_II_COSTS drilldown MUST contain ONLY bank-verified paid items (0 unpaid/pending PCs!)
  drilldownByGroup.GROUP_II_COSTS = resolvedMode === 'actual'
    ? drilldownByGroup.GROUP_II_COSTS_ACTUAL
    : drilldownByGroup.GROUP_II_COSTS_PROJECTED;

  // M16: Reserve Fund 3-Layer Accounting (single source _QUY_DP_PHAN_BO_2027, 0% double-deduction in Cashflow & P&L & Lan Anh 1% bonus!)
  const hasReserveConfigInput = (Array.isArray(reserveFunds) && reserveFunds.length > 0)
    || (reserveFundBudgets && typeof reserveFundBudgets === 'object' && Object.keys(reserveFundBudgets).length > 0);
  const rfPlanSummary = hasReserveConfigInput
    ? computeReserveFundAccrualForPeriod({
        annualBudgets: reserveFundBudgets,
        fundsCatalog: reserveFunds,
        periodType: range.periodType,
        year: range.year,
        month: range.month,
        quarter: range.quarter
      })
    : {
        singleSourceTabName: '_QUY_DP_PHAN_BO_2027',
        year: range.year,
        periodType: range.periodType,
        startMonth: range.month || 1,
        endMonth: range.month || 12,
        configuredFundsCount: 0,
        unconfiguredFundsCount: 0,
        totalAnnualBudgetVnd: 0,
        managementAccrualVnd: 0,
        byFund: []
      };

  const opBeforeReserveActualTotal = g3AfterCostActual.TOTAL - g6Actual.TOTAL;
  const opBeforeReserveProjTotal = g3AfterCostProj.TOTAL - g6Proj.TOTAL;
  const rf3Layer = computeReserveFund3LayerAccounting({
    plannedReserveVnd: rfPlanSummary.managementAccrualVnd,
    actualReserveOutVnd: reserveFundActualOutVnd,
    actualReserveInVnd: reserveFundActualInVnd,
    operatingProfitBeforeReservePlannedVnd: opBeforeReserveProjTotal,
    operatingProfitBeforeReserveActualVnd: opBeforeReserveActualTotal,
    cashflowAlreadyIncludesReserveActual: true,
    lanAnhRatePct: 1
  });

  // Group VII: Company-level net P&L (individual offices = null -> '—'; TOTAL uses 3-layer Reserve Fund math with 0% double-deduction!)
  const g7Actual = makeNullFiveColRow();
  const g7Proj = makeNullFiveColRow();
  const rfAccrualProjRow = makeNullFiveColRow();
  const rfActualSpendRow = makeNullFiveColRow();
  const rfVarianceRow = makeNullFiveColRow();
  if (hasAnyActivity && canViewFinancialColumns) {
    g7Actual.TOTAL = rf3Layer.actualNetProfitVnd;
    g7Proj.TOTAL = rf3Layer.plannedNetProfitVnd;
    rfAccrualProjRow.TOTAL = rf3Layer.plannedReserveVnd;
    rfActualSpendRow.TOTAL = rf3Layer.actualReserveNetVnd;
    rfVarianceRow.TOTAL = rf3Layer.yearEndReserveVarianceVnd;
    drilldownByGroup.GROUP_VII_COMPANY_NET_PL.push({
      label: 'Lợi nhuận sau chi phí (trước chi phí khác)',
      actualVnd: g3AfterCostActual.TOTAL,
      projectedVnd: g3AfterCostProj.TOTAL
    }, {
      label: 'Trừ: VI. Chi phí khác',
      actualVnd: -g6Actual.TOTAL,
      projectedVnd: -g6Proj.TOTAL
    });
    if (rf3Layer.plannedReserveVnd > 0 || rf3Layer.actualReserveNetVnd !== 0) {
      drilldownByGroup.GROUP_VII_COMPANY_NET_PL.push({
        label: 'Trừ: Trích dự phòng (Dự kiến — kế hoạch, không phải dòng tiền)',
        actualVnd: 0,
        projectedVnd: -rf3Layer.plannedReserveVnd
      }, {
        label: 'Trừ: Thực chi quỹ dự phòng (Thực tế — sao kê đã đối soát)',
        actualVnd: -rf3Layer.actualReserveNetVnd,
        projectedVnd: 0
      });
    }
    drilldownByGroup.GROUP_VII_COMPANY_NET_PL.push({
      label: 'VII. Lỗ / Lãi công ty',
      actualVnd: g7Actual.TOTAL,
      projectedVnd: g7Proj.TOTAL
    });
  }

  // M17: Compute unified V3..V10 counters across all 5 columns (Month / Quarter / Year)
  const v3ToV10ByOffice = {};
  const v3Row = makeZeroFiveColRow();
  const v4Row = makeZeroFiveColRow();
  const v5Row = makeZeroFiveColRow();
  const v6Row = makeZeroFiveColRow();
  const v7Row = makeZeroFiveColRow();
  const v8Row = makeZeroFiveColRow();
  const v9Row = makeZeroFiveColRow();
  const v10Row = makeZeroFiveColRow();
  for (const col of UNIFIED_ALL_COLS) {
    const c = reconcileReportV5OrderCounters({
      v3: v3ByCol[col],
      v4: v4ByCol[col],
      v5: v5ByCol[col],
      v9: v9ByCol[col],
      v10: v10ByCol[col]
    });
    v3ToV10ByOffice[col] = c;
    v3Row[col] = c.v3;
    v4Row[col] = c.v4;
    v5Row[col] = c.v5;
    v6Row[col] = c.v6;
    v7Row[col] = c.v7;
    v8Row[col] = c.v8;
    v9Row[col] = c.v9;
    v10Row[col] = c.v10;
  }
  const v3ToV10Total = v3ToV10ByOffice.TOTAL;

  // Merge per-fund Reserve Fund actuals into rfPlanSummary.byFund
  const reserveFundLinkByFund = [];
  const seenRfCodes = new Set();
  for (const f of rfPlanSummary.byFund) {
    seenRfCodes.add(f.code);
    const act = reserveFundActualByCode.get(f.code) || { actualOutVnd: 0, actualInVnd: 0, actualNetSpendVnd: 0 };
    reserveFundLinkByFund.push({
      ...f,
      actualOutVnd: act.actualOutVnd,
      actualInVnd: act.actualInVnd,
      actualNetSpendVnd: act.actualNetSpendVnd,
      varianceVnd: f.budgetConfigured ? (f.periodAccrualVnd - act.actualNetSpendVnd) : null
    });
  }
  for (const [code, act] of reserveFundActualByCode.entries()) {
    if (seenRfCodes.has(code)) continue;
    reserveFundLinkByFund.push({
      code,
      label: code,
      budgetConfigured: false,
      budgetStatusLabel: 'Chưa đặt ngân sách',
      annualBudgetVnd: null,
      periodAccrualVnd: null,
      actualOutVnd: act.actualOutVnd,
      actualInVnd: act.actualInVnd,
      actualNetSpendVnd: act.actualNetSpendVnd,
      varianceVnd: null
    });
  }

  // Empty period guard: when hasData === false, EVERY cell is null (UI renders '—', NEVER fake '0'!)
  const hasData = hasAnyActivity;
  const valOrNull = (row) => (hasData && canViewFinancialColumns ? { ...row } : makeNullFiveColRow());
  const countOrNull = (row) => (hasData ? { ...row } : makeNullFiveColRow());

  const hasMissingPayrollData = Boolean(canViewFinancialColumns && payrollAccrual.closedRunsCount === 0);
  const v5PendingTotal = hasData ? (Number(v5Row.TOTAL) || 0) : 0;
  const projectedNoteParts = ['Tạm tính'];
  if (v5PendingTotal > 0) projectedNoteParts.push(`còn ${v5PendingTotal} đơn Chờ NET`);
  if (hasMissingPayrollData) projectedNoteParts.push('Thiếu dữ liệu lương/BH');
  const projectedNoteText = projectedNoteParts.join(' · ');
  const projectedStatus = {
    isProvisional: true,
    label: 'Tạm tính',
    v5PendingCompletionCount: v5PendingTotal,
    missingNetOrdersCount: missingNetOrders.length,
    hasMissingPayrollData,
    byOffice: {
      VPPT: hasData ? (Number(v5Row.VPPT) || 0) : 0,
      VPDN: hasData ? (Number(v5Row.VPDN) || 0) : 0,
      VPHN: hasData ? (Number(v5Row.VPHN) || 0) : 0,
      HQ: hasData ? (Number(v5Row.HQ) || 0) : 0,
      TOTAL: v5PendingTotal
    },
    note: projectedNoteText
  };

  // Item #7 (v6.11.94): Place Trích dự phòng & Thực chi quỹ dự phòng BEFORE VII. Lỗ / Lãi công ty
  // so the deduction happens visibly between VI. Chi phí khác and VII. Lỗ / Lãi công ty, while keeping
  // g7.subRows backward-compatible with placement metadata ('before_vii' vs 'after_vii').
  const reserveAccrualRow = {
    key: 'reserve_fund_accrual',
    label: 'Trích dự phòng (kế hoạch Dự kiến — không phải dòng tiền)',
    placement: 'before_vii',
    actual: makeNullFiveColRow(),
    projected: hasData && canViewFinancialColumns ? { ...rfAccrualProjRow } : makeNullFiveColRow()
  };
  const reserveActualSpendRow = {
    key: 'reserve_fund_actual_spend',
    label: 'Thực chi quỹ dự phòng (sao kê đối soát)',
    placement: 'before_vii',
    actual: hasData && canViewFinancialColumns ? { ...rfActualSpendRow } : makeNullFiveColRow(),
    projected: makeNullFiveColRow()
  };
  const reserveVarianceRow = {
    key: 'reserve_fund_variance',
    label: 'Chênh lệch trích vs thực chi quỹ (quyết toán cuối năm)',
    placement: 'after_vii',
    actual: hasData && canViewFinancialColumns ? { ...rfVarianceRow } : makeNullFiveColRow(),
    projected: makeNullFiveColRow()
  };

  const groups = [
    {
      ...LAN_ANH_SUMMARY_REPORT_7GROUPS[0],
      actual: valOrNull(g1Actual),
      projected: valOrNull(g1Proj),
      subRows: [
        { key: 'booking_received', label: 'Thu booking', actual: valOrNull(g1BookingActual), projected: valOrNull(g1BookingProj) },
        { key: 'office_income', label: 'Thu văn phòng', actual: valOrNull(g1OfficeActual), projected: valOrNull(g1OfficeProj) },
        { key: 'other_income', label: 'Thu khác', actual: valOrNull(g1OtherActual), projected: valOrNull(g1OtherProj) }
      ]
    },
    {
      ...LAN_ANH_SUMMARY_REPORT_7GROUPS[1],
      actual: valOrNull(g2PaidActual),
      projected: valOrNull(g2TotalProj),
      subRows: [
        { key: 'paid', label: 'Đã chi', actual: valOrNull(g2PaidActual), projected: valOrNull(g2PaidProj) },
        { key: 'remaining_payable', label: 'Còn phải chi', actual: valOrNull(g2RemPayActual), projected: valOrNull(g2RemPayProj) }
      ]
    },
    {
      ...LAN_ANH_SUMMARY_REPORT_7GROUPS[2],
      actual: valOrNull(g3Actual),
      projected: valOrNull(g3Proj),
      subRows: [
        { key: 'prior_period_booking_profit', label: 'Lợi nhuận booking kỳ trước', actual: valOrNull(g3PriorProfitActual), projected: valOrNull(g3PriorProfitProj) },
        { key: 'profit_after_cost_before_other', label: 'Lợi nhuận sau chi phí (trước chi phí khác)', actual: valOrNull(g3AfterCostActual), projected: valOrNull(g3AfterCostProj) }
      ]
    },
    {
      ...LAN_ANH_SUMMARY_REPORT_7GROUPS[3],
      actual: valOrNull(g4Actual),
      projected: valOrNull(g4Proj),
      subRows: []
    },
    {
      ...LAN_ANH_SUMMARY_REPORT_7GROUPS[4],
      actual: countOrNull(g5Actual),
      projected: countOrNull(g5Proj),
      subRows: [
        { key: 'v3_total_booked', label: 'V3. Tổng đơn đặt trong kỳ', actual: countOrNull(v3Row), projected: countOrNull(v3Row) },
        { key: 'v4_cancelled', label: 'V4. Đơn hủy trong kỳ', actual: countOrNull(v4Row), projected: countOrNull(v4Row) },
        { key: 'v5_pending_completion', label: 'V5. Đơn chưa hoàn thành / chờ NET', actual: countOrNull(v5Row), projected: countOrNull(v5Row) },
        { key: 'v6_active_orders', label: 'V6. Đơn hoạt động (V3 - V4)', actual: countOrNull(v6Row), projected: countOrNull(v6Row) },
        { key: 'v7_completed_eligible', label: 'V7. Đơn hoàn thành đủ ĐK (V3 - V4 - V5)', actual: countOrNull(v7Row), projected: countOrNull(v7Row) },
        { key: 'v8_receivable_tracked', label: 'V8. Tổng đơn theo dõi thu (V9 + V10)', actual: countOrNull(v8Row), projected: countOrNull(v8Row) },
        { key: 'v9_fully_collected', label: 'V9. Đơn đã thu đủ 100%', actual: countOrNull(v9Row), projected: countOrNull(v9Row) },
        { key: 'v10_outstanding_receivable', label: 'V10. Đơn còn phải thu', actual: countOrNull(v10Row), projected: countOrNull(v10Row) }
      ]
    },
    {
      ...LAN_ANH_SUMMARY_REPORT_7GROUPS[5],
      actual: valOrNull(g6Actual),
      projected: valOrNull(g6Proj),
      subRows: []
    },
    {
      ...LAN_ANH_SUMMARY_REPORT_7GROUPS[6],
      actual: hasData && canViewFinancialColumns ? { ...g7Actual } : makeNullFiveColRow(),
      projected: hasData && canViewFinancialColumns ? { ...g7Proj } : makeNullFiveColRow(),
      projectedNote: projectedNoteText,
      preRows: [reserveAccrualRow, reserveActualSpendRow],
      postRows: [reserveVarianceRow],
      subRows: [reserveAccrualRow, reserveActualSpendRow, reserveVarianceRow]
    }
  ];

  // Canonical visual/accounting row sequence where Trích dự phòng appears STRICTLY BEFORE VII. Lỗ / Lãi công ty
  const displayRows = [];
  for (const grp of groups) {
    const preRows = Array.isArray(grp.preRows) ? grp.preRows : [];
    for (const pr of preRows) {
      displayRows.push({
        rowType: 'pre_group_subrow',
        groupId: grp.id,
        key: pr.key,
        label: pr.label,
        placement: pr.placement || 'before_vii',
        unit: grp.unit || 'VND',
        actual: pr.actual,
        projected: pr.projected
      });
    }
    displayRows.push({
      rowType: 'group',
      groupId: grp.id,
      key: grp.id,
      label: grp.label,
      unit: grp.unit || 'VND',
      actual: grp.actual,
      projected: grp.projected
    });
    const postList = Array.isArray(grp.postRows) ? grp.postRows : (Array.isArray(grp.subRows) ? grp.subRows : []);
    for (const sr of postList) {
      displayRows.push({
        rowType: 'subrow',
        groupId: grp.id,
        key: sr.key,
        label: sr.label,
        placement: sr.placement || 'after_group',
        unit: grp.unit || 'VND',
        actual: sr.actual,
        projected: sr.projected
      });
    }
  }

  const kpi = {
    actual: {
      receivedVnd: hasData && canViewFinancialColumns ? g1Actual.TOTAL : null,
      paidVnd: hasData && canViewFinancialColumns ? g2PaidActual.TOTAL : null,
      remainingReceivableVnd: hasData && canViewFinancialColumns ? g4Actual.TOTAL : null,
      companyNetProfitLossVnd: hasData && canViewFinancialColumns ? g7Actual.TOTAL : null
    },
    projected: {
      receivableProjectedVnd: hasData && canViewFinancialColumns ? g1Proj.TOTAL : null,
      costProjectedVnd: hasData && canViewFinancialColumns ? g2TotalProj.TOTAL : null,
      remainingReceivableVnd: hasData && canViewFinancialColumns ? g4Proj.TOTAL : null,
      companyNetProfitLossVnd: hasData && canViewFinancialColumns ? g7Proj.TOTAL : null,
      pendingDisbursementVnd: canViewFinancialColumns ? pendingDisbursementByCol.TOTAL : null
    }
  };

  const warnings = [];
  if (missingNetOrders.length > 0) {
    warnings.push({
      code: 'MISSING_NET',
      severity: 'warn',
      count: missingNetOrders.length,
      message: `${missingNetOrders.length} đơn thiếu giá NET — tạm đánh dấu chờ, không coi NET=0 làm lãi ảo.`
    });
  }
  if (missingPriceOrders.length > 0) {
    warnings.push({
      code: 'MISSING_PRICE',
      severity: 'warn',
      count: missingPriceOrders.length,
      message: `${missingPriceOrders.length} đơn thiếu giá bán — chưa ghi nhận doanh thu và lợi nhuận dự kiến.`
    });
  }
  if (unallocatedBankTxCount > 0) {
    warnings.push({
      code: 'UNALLOCATED_BANK_TX',
      severity: 'warn',
      count: unallocatedBankTxCount,
      message: `${unallocatedBankTxCount} giao dịch sao kê trong kỳ chưa phân bổ.`
    });
  }
  if (invalidPlaceholderCheckOutOrders.length > 0) {
    warnings.push({
      code: 'INVALID_PLACEHOLDER_CHECKOUT_DATE',
      severity: 'warn',
      count: invalidPlaceholderCheckOutOrders.length,
      message: `${invalidPlaceholderCheckOutOrders.length} đơn có ngày check-out placeholder (<= 2001) — đã chặn không tính hoàn thành dịch vụ.`
    });
  }
  if (carryoverOrders.length > 0) {
    warnings.push({
      code: 'CARRYOVER_ORDERS',
      severity: 'info',
      count: carryoverOrders.length,
      message: `${carryoverOrders.length} đơn kỳ trước có công nợ/thu-chi chuyển tiếp trong kỳ (chỉ ghi phần thực thu/chi phát sinh & cộng LN kỳ trước đúng 1 lần khi đủ ĐK).`
    });
  }
  if (hasMissingPayrollData) {
    warnings.push({
      code: 'MISSING_PAYROLL_DATA',
      severity: 'warn',
      count: 1,
      message: payrollAccrual.draftRunsCount > 0
        ? `Thiếu dữ liệu lương/BH đã chốt kỳ báo cáo (${payrollAccrual.draftRunsCount} bảng lương nháp chưa chốt — Lỗ/Lãi chưa bao gồm chi phí lương/BH, không coi là 0đ).`
        : 'Thiếu dữ liệu lương/BH kỳ báo cáo (chưa có bảng lương đã chốt — Lỗ/Lãi chưa bao gồm chi phí lương/BH, không coi là 0đ).'
    });
  }
  if (payrollAccrual.draftRunsCount > 0) {
    warnings.push({
      code: 'PAYROLL_DRAFT_PENDING',
      severity: 'info',
      count: payrollAccrual.draftRunsCount,
      message: `${payrollAccrual.draftRunsCount} bảng lương kỳ báo cáo chưa chốt — chưa ghi nhận vào chi phí kỳ.`
    });
  }

  const payrollSummaryByOffice = {};
  for (const col of ['VPPT', 'VPDN', 'VPHN', 'HQ', 'TOTAL']) {
    const b = payrollAccrual.accrualByCostUnit[col] || {
      grossSalaryVnd: 0,
      employeeInsuranceVnd: 0,
      netPayVnd: 0,
      companyInsuranceExpenseVnd: 0,
      agencyInsurancePayableVnd: 0,
      pitTaxVnd: 0,
      totalCostVnd: 0
    };
    const isTotal = col === 'TOTAL';
    const allowed = isTotal || matchesOffice(col);
    payrollSummaryByOffice[col] = {
      grossSalaryVnd: canViewFinancialColumns ? (allowed ? (isTotal ? payrollCostTotals.grossSalaryVnd : b.grossSalaryVnd) : 0) : null,
      employeeInsuranceVnd: canViewFinancialColumns ? (allowed ? (isTotal ? payrollCostTotals.employeeInsuranceVnd : b.employeeInsuranceVnd) : 0) : null,
      netPayVnd: canViewFinancialColumns ? (allowed ? (isTotal ? payrollCostTotals.netPayVnd : b.netPayVnd) : 0) : null,
      companyInsuranceExpenseVnd: canViewFinancialColumns ? (allowed ? (isTotal ? payrollCostTotals.companyInsuranceExpenseVnd : b.companyInsuranceExpenseVnd) : 0) : null,
      agencyInsurancePayableVnd: canViewFinancialColumns ? (allowed ? (isTotal ? payrollCostTotals.agencyInsurancePayableVnd : b.agencyInsurancePayableVnd) : 0) : null,
      pitTaxVnd: canViewFinancialColumns ? (allowed ? (isTotal ? payrollCostTotals.pitTaxVnd : b.pitTaxVnd) : 0) : null,
      totalCompanyCostVnd: canViewFinancialColumns ? (allowed ? (isTotal ? payrollCostTotals.totalCostVnd : b.totalCostVnd) : 0) : null,
      payableRemainingVnd: canViewFinancialColumns ? (allowed ? (isTotal ? payrollPayableRemainingTotalVnd : (payrollRemainingByUnit[col] || 0)) : 0) : null,
      cashOutVerifiedInPeriodVnd: canViewFinancialColumns ? (allowed ? (isTotal ? payrollCashOutVerifiedTotalVnd : (payrollCashOutByUnit[col] || 0)) : 0) : null
    };
  }
  const payrollSummary = {
    hasClosedPayrollCost,
    hasMissingPayrollData,
    closedRunsCount: payrollAccrual.closedRunsCount,
    draftRunsCount: payrollAccrual.draftRunsCount,
    unverifiedPaymentsIgnoredCount: payrollAccrual.unverifiedPaymentsIgnoredCount || 0,
    grossSalaryVnd: canViewFinancialColumns ? payrollCostTotals.grossSalaryVnd : null,
    employeeInsuranceVnd: canViewFinancialColumns ? payrollCostTotals.employeeInsuranceVnd : null,
    netPayVnd: canViewFinancialColumns ? payrollCostTotals.netPayVnd : null,
    companyInsuranceExpenseVnd: canViewFinancialColumns ? payrollCostTotals.companyInsuranceExpenseVnd : null,
    agencyInsurancePayableVnd: canViewFinancialColumns ? payrollCostTotals.agencyInsurancePayableVnd : null,
    pitTaxVnd: canViewFinancialColumns ? payrollCostTotals.pitTaxVnd : null,
    totalCompanyCostVnd: canViewFinancialColumns ? payrollCostTotals.totalCostVnd : null,
    byOffice: payrollSummaryByOffice,
    cashOutVerifiedInPeriodVnd: canViewFinancialColumns ? payrollCashOutVerifiedTotalVnd : null,
    cashOutflowByType: canViewFinancialColumns ? { ...payrollCashOutflowByTypeFiltered } : null,
    payableRemainingVnd: canViewFinancialColumns ? payrollPayableRemainingTotalVnd : null,
    reconciliationRows: canViewFinancialColumns && (hasClosedPayrollCost || payrollCashOutVerifiedTotalVnd > 0 || payrollPayableRemainingTotalVnd > 0)
      ? [
          {
            key: 'gross_salary',
            label: 'Tổng lương gộp (J)',
            amountVnd: payrollCostTotals.grossSalaryVnd,
            note: 'Lương theo công/cố định + phụ cấp + làm thêm'
          },
          {
            key: 'employee_insurance_deducted',
            label: 'BH NLĐ khấu trừ (K)',
            amountVnd: payrollCostTotals.employeeInsuranceVnd,
            note: 'Khấu trừ từ lương NLĐ — không cộng trùng vào chi phí'
          },
          {
            key: 'net_pay',
            label: 'Tiền lương thực lĩnh (M = J - K - L)',
            amountVnd: payrollCostTotals.netPayVnd,
            note: 'Nghĩa vụ chi trả nhân sự'
          },
          {
            key: 'company_insurance_expense',
            label: 'BH doanh nghiệp chịu',
            amountVnd: payrollCostTotals.companyInsuranceExpenseVnd,
            note: 'BH DN đóng (+ phần NLĐ nếu DN trả thay)'
          },
          {
            key: 'agency_insurance_payable',
            label: 'BH phải nộp (DN + NLĐ)',
            amountVnd: payrollCostTotals.agencyInsurancePayableVnd,
            note: 'Tổng nộp cơ quan BHXH'
          },
          {
            key: 'pit_tax_withheld',
            label: 'Thuế TNCN khấu trừ',
            amountVnd: payrollCostTotals.pitTaxVnd,
            note: 'Nhập tay — không tự tính biểu thuế'
          },
          {
            key: 'total_company_cost',
            label: 'Tổng chi phí lương kỳ báo cáo (J + BH DN)',
            amountVnd: payrollCostTotals.totalCostVnd,
            note: 'Không tính trùng BH NLĐ'
          },
          {
            key: 'payable_remaining',
            label: 'Phải trả lương/BH/thuế chưa đối soát NH',
            amountVnd: payrollPayableRemainingTotalVnd,
            note: `Chưa có sao kê xác nhận đến ${range.end}`
          },
          {
            key: 'cash_out_verified',
            label: 'Thực chi lương/BH/thuế qua sao kê trong kỳ',
            amountVnd: payrollCashOutVerifiedTotalVnd,
            note: 'Chỉ tính khoản có bankTxId và ngày sao kê trong kỳ'
          }
        ]
      : [],
    ruleNote: 'Chi phí lương = Tổng lương gộp (J) + BH DN chịu (không tính trùng BH NLĐ). Dòng tiền thực chi chỉ ghi nhận theo ngày sao kê (statementDate) có bankTxId.'
  };

  const emptyPeriodNote = !hasData
    ? `Chưa có số liệu ${range.label.toLowerCase()}. Dấu — là chưa có dữ liệu, không phải 0.`
    : '';

  const reserveFundLinkObj = {
      singleSourceTabName: rfPlanSummary.singleSourceTabName,
      managementAccrualVnd: rf3Layer.plannedReserveVnd,
      actualReserveOutVnd: rf3Layer.actualReserveOutVnd,
      actualReserveInVnd: rf3Layer.actualReserveInVnd,
      actualReserveNetVnd: rf3Layer.actualReserveNetVnd,
      operatingProfitBeforeReserveActualVnd: hasData && canViewFinancialColumns ? opBeforeReserveActualTotal : null,
      operatingProfitBeforeReservePlannedVnd: hasData && canViewFinancialColumns ? opBeforeReserveProjTotal : null,
      plannedNetProfitVnd: hasData && canViewFinancialColumns ? rf3Layer.plannedNetProfitVnd : null,
      actualNetProfitVnd: hasData && canViewFinancialColumns ? rf3Layer.actualNetProfitVnd : null,
      yearEndReserveVarianceVnd: rf3Layer.yearEndReserveVarianceVnd,
      cashflowAlreadyIncludesReserveActual: true,
      additionalCashflowReserveDeltaVnd: rf3Layer.additionalCashflowReserveDeltaVnd,
      doubleDeductionPrevented: rf3Layer.doubleDeductionPrevented,
      lanAnhBonus: {
        ratePct: rf3Layer.lanAnhRatePct,
        baseVnd: hasData && canViewFinancialColumns ? rf3Layer.lanAnhBonusBaseVnd : 0,
        bonusVnd: hasData && canViewFinancialColumns ? rf3Layer.lanAnhBonusVnd : 0,
        doubleDeductionPrevented: true
      },
      unconfiguredFundsLabel: 'Chưa đặt ngân sách',
      configuredFundsCount: rfPlanSummary.configuredFundsCount,
      unconfiguredFundsCount: rfPlanSummary.unconfiguredFundsCount,
      byFund: reserveFundLinkByFund,
      transactions: reserveFundActualTransactions.slice(0, 100)
  };

  return {
    ok: true,
    readOnly: true,
    dataEnv,
    hasData,
    emptyPeriodNote,
    formulaStatus: 'CONFIRMED_V3_V10',
    periodType: range.periodType,
    periodKey: range.periodKey,
    periodLabel: range.label,
    periodRange: { start: range.start, end: range.end },
    office: officeFilter,
    mode: resolvedMode,
    columns: REPORT_UNIT_COLUMNS,
    groups,
    displayRows,
    projectedStatus,
    projectedNote: projectedNoteText,
    kpi,
    pendingDisbursementVnd: canViewFinancialColumns ? pendingDisbursementByCol.TOTAL : null,
    pendingDisbursement: {
      label: 'Chi phí chờ chuyển (chưa đối soát — không trừ vào LN)',
      totalVnd: canViewFinancialColumns ? pendingDisbursementByCol.TOTAL : null,
      byOffice: valOrNull(pendingDisbursementByCol),
      count: pendingDisbursementItems.length,
      deductedFromProfit: false,
      items: pendingDisbursementItems.slice(0, 100)
    },
    v3ToV10: {
      total: v3ToV10Total,
      byOffice: v3ToV10ByOffice,
      identitiesHold: UNIFIED_ALL_COLS.every((c) => v3ToV10ByOffice[c].identitiesHold === true)
    },
    v5OrderCounters: v3ToV10Total,
    dateAxesModel: {
      axes: ['bookingDate/kpiPeriod', 'serviceCompletionDate', 'bankTxDate', 'expensePeriod'],
      placeholderCheckOutGuardYearMax: 2001,
      invalidPlaceholderCheckOutCount: invalidPlaceholderCheckOutOrders.length
    },
    expensePeriodSummary: {
      prepaidAllocatedTotalVnd,
      prepaidItemsCount: prepaidAllocatedExpensesInPeriod.length,
      prepaidItems: prepaidAllocatedExpensesInPeriod.slice(0, 100)
    },
    reserveFundLink: reserveFundLinkObj,
    reserveFund3Layer: reserveFundLinkObj,
    payrollSummary,
    openingBalance: openingBalanceMeta,
    drilldownByGroup,
    cashflowByAccount: {
      accounts: [
        cashflowByAccount.COMPANY_BANK,
        cashflowByAccount.PL_ACCOUNT,
        cashflowByAccount.NTS_ACCOUNT,
        cashflowByAccount.OTHER_SOURCE
      ],
      byAccount: cashflowByAccount,
      total: cashflowByAccount.TOTAL,
      officeIncomeVnd: g1OfficeActual.TOTAL,
      reserveFundActualOutVnd,
      reserveFundActualInVnd,
      booking2026InVnd,
      booking2026OutVnd,
      booking2026NetVnd: booking2026InVnd - booking2026OutVnd,
      booking2026Count,
      business2027InVnd: Math.max(0, cashflowByAccount.TOTAL.inVnd - booking2026InVnd),
      business2027OutVnd: Math.max(0, cashflowByAccount.TOTAL.outVnd - booking2026OutVnd),
      transactionsCount: allReconciledCashInPeriod.length,
      transactions: allReconciledCashInPeriod.slice(0, 200)
    },
    dataChecks: {
      missingNetCount: missingNetOrders.length,
      missingNetOrders: missingNetOrders.slice(0, 100),
      missingPriceCount: missingPriceOrders.length,
      missingPriceOrders: missingPriceOrders.slice(0, 100),
      invalidPlaceholderCheckOutCount: invalidPlaceholderCheckOutOrders.length,
      invalidPlaceholderCheckOutOrders: invalidPlaceholderCheckOutOrders.slice(0, 100),
      unallocatedBankTxCount,
      carryoverOrdersCount: carryoverOrders.length,
      carryoverOrders: carryoverOrders.slice(0, 100),
      openingBalanceConfirmed: openingBalanceMeta.confirmed,
      hasMissingPayrollData,
      warnings
    }
  };
}

async function handleUnifiedSummaryReport(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const rawReqOffice = normalizeUnifiedOfficeFilter(body?.office || body?.branch || 'ALL');
  const clampInput = {
    ...body,
    branch: rawReqOffice !== 'ALL' ? rawReqOffice : '',
    branchCode: rawReqOffice !== 'ALL' ? rawReqOffice : ''
  };
  const clamped = resolveClampedFilters(actor, clampInput);
  const perms = resolveFinancialPermissions(actor);
  const targetPeriodRange = resolveUnifiedPeriodRange(body?.periodType || '', body?.periodKey || body?.ym || '', {
    year: body?.year ?? null,
    month: body?.month ?? null,
    quarter: body?.quarter ?? null
  });
  const nowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : Date.now();

  const [orderRows, voucherRows, bankTxRows, paymentAllocRows, openingSnap, reserveFundRows, reserveCfgSnap, reserveSheetSnap, payrollRunRows, payrollObligationRows] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher),
    perms.canViewFinancialColumns
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher)
      : Promise.resolve([]),
    perms.canViewFinancialColumns
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, fetcher, 3, 300).catch(() => [])
      : Promise.resolve([]),
    perms.canViewFinancialColumns
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.PAYMENT_ALLOCATIONS, fetcher, 2, 300).catch(() => [])
      : Promise.resolve([]),
    perms.canViewFinancialColumns
      ? fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, cleanOpsDocId(`opening_balance_2027_${targetEnv}`, 64), fetcher).catch(() => null)
      : Promise.resolve(null),
    perms.canViewFinancialColumns
      ? listCollectionBounded(env, saToken, RESERVE_FUND_2027_COLLECTION, fetcher, 1, 200).catch(() => [])
      : Promise.resolve([]),
    perms.canViewFinancialColumns
      ? fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, cleanOpsDocId(`reserve_fund_2027_${targetEnv}`, 64), fetcher).catch(() => null)
      : Promise.resolve(null),
    perms.canViewFinancialColumns
      ? loadReserveFund2027BudgetsReadThrough({
          env,
          saToken,
          dataEnv: targetEnv,
          year: targetPeriodRange.year,
          sheetId: body?.sheetId || config?.financeLiveConfig?.reconcile2027SheetId || '',
          forceRefresh: body?.forceRefresh === true,
          nowMs,
          fetcher,
          getReadOnlyToken: (e, f, scope) => getCachedGoogleSaAccessToken(e, scope || RESERVE_FUND_2027_SHEET_SCOPE, f),
          fsGetDocFn: fsGetDoc,
          fsPatchDocFn: fsPatchDoc
        }).catch(() => ({ budgetsByCode: {} }))
      : Promise.resolve({ budgetsByCode: {} }),
    perms.canViewFinancialColumns
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.PAYROLL_RUNS, fetcher, 1, 100).catch(() => [])
      : Promise.resolve([]),
    perms.canViewFinancialColumns
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.PAYROLL_OBLIGATIONS, fetcher, 2, 300).catch(() => [])
      : Promise.resolve([])
  ]);

  const scopedOrders = [];
  for (const row of orderRows) {
    const d = row?.data || {};
    const orderCode = String(d.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const order = { ...d, orderCode, dataEnv: recEnv };
    if (!matchesActorAndFilters(actor, order, clamped)) continue;
    scopedOrders.push(order);
  }

  // M16/M17: Reconcile suspect stale zero-NET orders (totalReceivable > 0 && totalNet === 0 && !explicitZeroNet)
  // against canonical ops_order_items so Unified / Quick Report agrees 100% with Detail, List & Dashboard!
  const suspectZeroNetOrders = scopedOrders.filter(isSuspectStaleZeroNetOrder);
  const reconciledItemsByOrder = suspectZeroNetOrders.length > 0
    ? await batchLoadReportItemsForOrders(env, saToken, suspectZeroNetOrders, fetcher)
    : null;
  const reconciledScopedOrders = reconciledItemsByOrder && reconciledItemsByOrder.size > 0
    ? scopedOrders.map((o) => {
      const items = reconciledItemsByOrder.get(o.orderCode);
      return items && items.length > 0 ? reconcileReportOrderFromItems(o, items) : o;
    })
    : scopedOrders;

  const scopedVouchers = [];
  for (const row of voucherRows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    scopedVouchers.push({ voucherId: row.id, ...d });
  }

  const scopedBankTx = [];
  for (const row of bankTxRows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    scopedBankTx.push({ id: row.id, ...d });
  }

  const scopedPaymentAllocs = [];
  for (const row of paymentAllocRows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    scopedPaymentAllocs.push({ allocationId: row.id, ...d });
  }

  const scopedPayrollRuns = [];
  for (const row of (Array.isArray(payrollRunRows) ? payrollRunRows : [])) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    scopedPayrollRuns.push({ docId: d.docId || row.id, ...d, dataEnv: recEnv });
  }

  const scopedPayrollObligations = [];
  for (const row of (Array.isArray(payrollObligationRows) ? payrollObligationRows : [])) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    scopedPayrollObligations.push({ docId: d.docId || row.id, ...d, dataEnv: recEnv });
  }

  const effectiveOffice = (clamped.branchCode || clamped.branchFilter)
    ? normalizeUnifiedOfficeFilter(clamped.branchCode || clamped.branchFilter)
    : normalizeUnifiedOfficeFilter(body?.office || body?.branch || 'ALL');

  const rawScopedReserveFunds = extractEnvYearReserveFundDocs(reserveFundRows, targetEnv, targetPeriodRange.year, { includeArchived: true });
  const sheetBudgets = reserveSheetSnap?.budgetsByCode && typeof reserveSheetSnap.budgetsByCode === 'object'
    ? reserveSheetSnap.budgetsByCode
    : {};
  const hasAnySheetBudget = Object.values(sheetBudgets).some((v) => Number(v) > 0);
  let scopedReserveBudgets = {};
  if (hasAnySheetBudget) {
    scopedReserveBudgets = { ...sheetBudgets };
  } else if (reserveCfgSnap?.exists && reserveCfgSnap.data) {
    const legacyRaw = reserveCfgSnap.data.budgetsByCode || reserveCfgSnap.data.budgets || {};
    if (legacyRaw && typeof legacyRaw === 'object') {
      scopedReserveBudgets = { ...legacyRaw };
    }
  }
  const scopedReserveFunds = rawScopedReserveFunds.map((fsFund) => {
    if (fsFund.archived === true || fsFund.deleted === true) {
      return { ...fsFund, driftConflict: false, driftStatus: 'in_sync' };
    }
    const sheetBudget = scopedReserveBudgets[fsFund.code];
    const hasSheetOverride = sheetBudget !== undefined && sheetBudget !== null && Number(sheetBudget) > 0;
    if (hasSheetOverride) {
      const drift = resolveReserveFundSheetDrift({
        firestoreFund: fsFund,
        sheetAnnualBudget: sheetBudget
      });
      return {
        ...fsFund,
        annualBudget: drift.annualBudget,
        monthlyPlan: drift.monthlyPlan || fsFund.monthlyPlan,
        driftConflict: drift.driftConflict,
        driftStatus: drift.status
      };
    }
    return { ...fsFund, driftConflict: false, driftStatus: 'in_sync' };
  });

  const report = computeUnifiedSummaryReport({
    periodType: body?.periodType || '',
    periodKey: body?.periodKey || body?.ym || '',
    year: body?.year ?? null,
    month: body?.month ?? null,
    quarter: body?.quarter ?? null,
    office: effectiveOffice,
    mode: body?.mode || 'actual',
    orders: reconciledScopedOrders,
    itemsByOrder: reconciledItemsByOrder,
    vouchers: scopedVouchers,
    bankTransactions: scopedBankTx,
    paymentAllocations: scopedPaymentAllocs,
    reserveFunds: scopedReserveFunds,
    reserveFundBudgets: scopedReserveBudgets,
    openingBalances: openingSnap?.data || body?.openingBalances || null,
    payrollRuns: scopedPayrollRuns,
    payrollObligations: scopedPayrollObligations,
    dataEnv: targetEnv,
    canViewFinancialColumns: perms.canViewFinancialColumns
  });

  return jsonResponse({
    ...report,
    scope: clamped.scope,
    permissions: perms
  }, 200, corsHeaders);
}

/* ==================== v6.8.38 (#5): SMART DASHBOARD 3-ROLE + MULTI-PERIOD + SINGLE-SOURCE KPI ==================== */

function lastDayOfMonthIso(yyyy, mm) {
  const y = Number(yyyy);
  const m = Number(mm);
  const d = new Date(Date.UTC(y, m, 0));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function shiftMonthYm(yyyy, mm, deltaMonths) {
  const d = new Date(Date.UTC(Number(yyyy), Number(mm) - 1 + Number(deltaMonths), 1));
  const ny = d.getUTCFullYear();
  const nm = d.getUTCMonth() + 1;
  return {
    yyyy: ny,
    mm: nm,
    ym: `${ny}-${String(nm).padStart(2, '0')}`
  };
}

function isSmartOrderCancelledOrDeleted(order) {
  if (!order || typeof order !== 'object') return true;
  if (order.isDeleted === true) return true;
  if (order.isCancelled === true) return true;
  const st = String(order.status || '').trim().toLowerCase();
  return st === 'cancelled' || st === 'deleted';
}

function extractSmartOrderActiveFinancials(order, itemsByOrder = null) {
  const code = String(order.orderCode || '').trim().toUpperCase();
  const rawItems = (itemsByOrder instanceof Map && code && itemsByOrder.get(code))
    || (itemsByOrder && typeof itemsByOrder === 'object' && !Array.isArray(itemsByOrder) && code && itemsByOrder[code])
    || (Array.isArray(order.items) ? order.items : []);

  const hasCancelledItem = Array.isArray(rawItems) && rawItems.some((it) => {
    if (!it || typeof it !== 'object') return false;
    if (it.isCancelled === true || it.isDeleted === true) return true;
    const itSt = String(it.itemStatus || it.status || '').trim().toLowerCase();
    return itSt === 'cancelled' || itSt === 'deleted';
  });

  const isPartial = String(order.status || '').trim().toLowerCase() === 'partially_cancelled' || hasCancelledItem;

  if (isPartial && Array.isArray(rawItems) && rawItems.length > 0) {
    const activeItems = rawItems.filter((it) => {
      if (!it || typeof it !== 'object') return false;
      if (it.isCancelled === true || it.isDeleted === true) return false;
      const itSt = String(it.itemStatus || it.status || '').trim().toLowerCase();
      return itSt !== 'cancelled' && itSt !== 'deleted';
    });
    const normActive = normalizeItemsForReporting(activeItems);
    const hasSellOnItems = normActive.some((it) => Number(it.lineSellTotal || 0) > 0);
    // T22-M01B: Fix partially_cancelled NET check using .every() so missing NET on ANY active item blocks fake profit
    const allActiveItemsHaveNet = normActive.length > 0 && normActive.every((it) => {
      if (Number(it.netMissingCount) > 0 || String(it.netStatus || '').trim().toLowerCase() === 'missing') return false;
      const rawItemNet = it.itemNetTotal ?? it.lineNetTotal ?? it.netTotal;
      if (rawItemNet === null || rawItemNet === undefined || String(rawItemNet).trim() === '') return false;
      const numNet = Number(rawItemNet);
      return Number.isFinite(numNet) && numNet > 0;
    });
    const activeRev = hasSellOnItems
      ? normActive.reduce((s, it) => s + Math.max(0, Math.round(Number(it.lineSellTotal) || 0)), 0)
      : (hasValidSellPrice(order) ? Math.max(0, Math.round(Number(order.totalReceivable ?? order.revenueVnd ?? 0) || 0)) : 0);
    const isPendingPrice = activeRev <= 0 && !hasValidSellPrice(order);
    if (isPendingPrice) {
      return {
        revenueVnd: 0,
        netVnd: 0,
        payableVnd: 0,
        orderProfitVnd: null,
        hasMissingNet: false,
        pricingStatus: ORDER_PRICING_STATUSES.PENDING_PRICE,
        isPendingPrice: true
      };
    }
    const activeNet = allActiveItemsHaveNet
      ? normActive.reduce((s, it) => s + Math.max(0, Math.round(Number(it.itemNetTotal ?? it.lineNetTotal ?? it.netTotal) || 0)), 0)
      : 0;
    const hasMissingNet = !allActiveItemsHaveNet || Number(order.netMissingCount || 0) > 0;
    const activePayable = allActiveItemsHaveNet
      ? activeNet
      : Math.max(0, Math.round(Number(order.totalPayable ?? 0) || 0));
    const activeProfit = hasMissingNet ? null : (activeRev - activeNet);
    return {
      revenueVnd: activeRev,
      netVnd: activeNet,
      payableVnd: activePayable,
      orderProfitVnd: activeProfit,
      hasMissingNet,
      pricingStatus: hasMissingNet ? ORDER_PRICING_STATUSES.PARTIAL_PRICE : ORDER_PRICING_STATUSES.COMPLETE,
      isPendingPrice: false
    };
  }

  const explicitPricingStatus = String(order.pricingStatus || '').trim().toUpperCase();
  const isPendingPrice = explicitPricingStatus === ORDER_PRICING_STATUSES.PENDING_PRICE || !hasValidSellPrice(order);
  if (isPendingPrice) {
    return {
      revenueVnd: 0,
      netVnd: 0,
      payableVnd: 0,
      orderProfitVnd: null,
      hasMissingNet: false,
      pricingStatus: ORDER_PRICING_STATUSES.PENDING_PRICE,
      isPendingPrice: true
    };
  }

  const effectiveOrder = (Array.isArray(rawItems) && rawItems.length > 0 && isSuspectStaleZeroNetOrder(order))
    ? reconcileReportOrderFromItems(order, rawItems)
    : order;

  const revenueVnd = Math.max(0, Math.round(Number(effectiveOrder.totalReceivable ?? effectiveOrder.revenueVnd ?? effectiveOrder.totalSell ?? 0) || 0));
  const rawNet = (effectiveOrder.totalNet !== undefined && effectiveOrder.totalNet !== null && String(effectiveOrder.totalNet).trim() !== '')
    ? effectiveOrder.totalNet
    : ((effectiveOrder.costVnd !== undefined && effectiveOrder.costVnd !== null && String(effectiveOrder.costVnd).trim() !== '')
      ? effectiveOrder.costVnd
      : effectiveOrder.totalPayable);
  const netMissingByValue = rawNet === undefined || rawNet === null || String(rawNet).trim() === '' || Number(rawNet) <= 0;
  const isUnconfirmedZeroNet = revenueVnd > 0 && netMissingByValue && !isOrderExplicitZeroNet(effectiveOrder);
  const hasMissingNet = Number(effectiveOrder.netMissingCount || 0) > 0
    || isUnconfirmedZeroNet
    || (netMissingByValue && (effectiveOrder.orderProfit === null || effectiveOrder.orderProfit === undefined));
  const netVnd = hasMissingNet ? 0 : Math.max(0, Math.round(Number(rawNet) || 0));
  const payableVnd = Math.max(0, Math.round(Number(effectiveOrder.totalPayable ?? netVnd) || 0));
  let orderProfitVnd = null;
  if (!hasMissingNet) {
    orderProfitVnd = (effectiveOrder.orderProfit !== null && effectiveOrder.orderProfit !== undefined)
      ? Math.round(Number(effectiveOrder.orderProfit) || 0)
      : (revenueVnd - netVnd);
  }
  return {
    revenueVnd,
    netVnd,
    payableVnd,
    orderProfitVnd,
    hasMissingNet,
    pricingStatus: hasMissingNet ? ORDER_PRICING_STATUSES.PARTIAL_PRICE : computeOrderPricingStatus(effectiveOrder, rawItems),
    isPendingPrice: false
  };
}

function resolveSmartDashboardFilters(rawFilters = {}, nowMs = Date.now()) {
  const f = rawFilters && typeof rawFilters === 'object' ? rawFilters : {};
  const vnNow = getVnDateParts(nowMs);

  let dateFrom = normalizeIsoDate(f.dateFrom || f.fromIso || f.fromDate || '');
  let dateTo = normalizeIsoDate(f.dateTo || f.toIso || f.toDate || '');
  const rawPeriod = String(f.period || f.periodMode || f.mode || '').trim();
  const periodLower = rawPeriod.toLowerCase();
  const explicitYm = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(f.periodYm || f.ym || f.month || '').trim())
    ? String(f.periodYm || f.ym || f.month || '').trim()
    : '';

  let period = rawPeriod || (dateFrom && dateTo ? 'custom' : (explicitYm || 'this_month'));

  if (!dateFrom || !dateTo) {
    if (periodLower === 'all') {
      dateFrom = '';
      dateTo = '';
      period = 'all';
    } else if (/^\d{4}-(0[1-9]|1[0-2])$/.test(rawPeriod)) {
      const y = Number(rawPeriod.slice(0, 4));
      const m = Number(rawPeriod.slice(5, 7));
      dateFrom = `${rawPeriod}-01`;
      dateTo = lastDayOfMonthIso(y, m);
      period = rawPeriod;
    } else if (/^(\d{4})-Q([1-4])$/i.test(rawPeriod)) {
      const mq = /^(\d{4})-Q([1-4])$/i.exec(rawPeriod);
      const y = Number(mq[1]);
      const q = Number(mq[2]);
      const mStart = (q - 1) * 3 + 1;
      const mEnd = mStart + 2;
      dateFrom = `${y}-${String(mStart).padStart(2, '0')}-01`;
      dateTo = lastDayOfMonthIso(y, mEnd);
      period = `${y}-Q${q}`;
    } else if (/^\d{4}$/.test(rawPeriod)) {
      dateFrom = `${rawPeriod}-01-01`;
      dateTo = `${rawPeriod}-12-31`;
      period = rawPeriod;
    } else if (periodLower === 'today') {
      dateFrom = vnNow.isoDate;
      dateTo = vnNow.isoDate;
      period = 'today';
    } else if (periodLower === 'last_month') {
      const prev = shiftMonthYm(vnNow.yyyy, Number(vnNow.mm), -1);
      dateFrom = `${prev.ym}-01`;
      dateTo = lastDayOfMonthIso(prev.yyyy, prev.mm);
      period = 'last_month';
    } else if (periodLower === 'this_quarter') {
      const q = Math.floor((Number(vnNow.mm) - 1) / 3) + 1;
      const mStart = (q - 1) * 3 + 1;
      const mEnd = mStart + 2;
      dateFrom = `${vnNow.yyyy}-${String(mStart).padStart(2, '0')}-01`;
      dateTo = lastDayOfMonthIso(vnNow.yyyy, mEnd);
      period = 'this_quarter';
    } else if (periodLower === 'this_year') {
      dateFrom = `${vnNow.yyyy}-01-01`;
      dateTo = `${vnNow.yyyy}-12-31`;
      period = 'this_year';
    } else if (explicitYm) {
      const y = Number(explicitYm.slice(0, 4));
      const m = Number(explicitYm.slice(5, 7));
      dateFrom = `${explicitYm}-01`;
      dateTo = lastDayOfMonthIso(y, m);
      period = explicitYm;
    } else {
      dateFrom = `${vnNow.ym}-01`;
      dateTo = lastDayOfMonthIso(vnNow.yyyy, Number(vnNow.mm));
      period = 'this_month';
    }
  }

  if (dateFrom && dateTo && dateFrom > dateTo) {
    const tmp = dateFrom;
    dateFrom = dateTo;
    dateTo = tmp;
  }

  const periodYm = explicitYm || (dateTo ? dateTo.slice(0, 7) : vnNow.ym);
  const branch = formatCanonicalBranchCode(f.branch || f.branchCode || '');
  const rawFundGrp = String(f.fundAccountGroup || f.accountGroup || '').trim();
  const fundAccountGroup = rawFundGrp ? resolveReportAccountGroupKey({ fundAccountGroup: rawFundGrp }) : '';

  const rawGran = String(f.chartGranularity || DASHBOARD_MULTI_PERIOD_DEFAULTS.granularity).trim().toLowerCase();
  const chartGranularity = ['day', 'month', 'year'].includes(rawGran)
    ? rawGran
    : DASHBOARD_MULTI_PERIOD_DEFAULTS.granularity;
  const maxForGran = Number(DASHBOARD_MULTI_PERIOD_DEFAULTS.maxCount[chartGranularity]) || 12;
  const defaultForGran = chartGranularity === 'month'
    ? DASHBOARD_MULTI_PERIOD_DEFAULTS.count
    : (chartGranularity === 'day' ? 7 : 3);
  const parsedPeriods = Number(f.chartPeriods);
  const chartPeriods = Number.isFinite(parsedPeriods) && parsedPeriods >= 1
    ? Math.min(maxForGran, Math.max(1, Math.floor(parsedPeriods)))
    : defaultForGran;

  return {
    period,
    periodYm,
    dateFrom,
    dateTo,
    branch,
    fundAccountGroup,
    chartGranularity,
    chartPeriods,
    maxChartPeriods: maxForGran
  };
}

function isOrderOwnedBySalesActor(order, actorEmail, actorStaffId) {
  const oEmail = String(order.salesEmail || order.createdByEmail || order.createdBy || '').trim().toLowerCase();
  const oSid = sanitizeOpsText(order.salesStaffId || '', 24).toUpperCase();
  if (actorEmail && oEmail && oEmail === actorEmail) return true;
  if (actorStaffId && oSid && oSid === actorStaffId) return true;
  return false;
}

function normalizeSmartKpiLookupEntries(kpiTargets, periodYm) {
  const list = [];
  if (Array.isArray(kpiTargets)) {
    for (const item of kpiTargets) {
      if (!item || typeof item !== 'object') continue;
      const sid = String(item.staffId || '').trim().toUpperCase();
      if (!sid) continue;
      const rawVal = item.kpiTargetVnd ?? item.targetVnd ?? item.targetProfitVnd;
      const numVal = rawVal !== null && rawVal !== undefined && String(rawVal).trim() !== ''
        ? Number(String(rawVal).replace(/[.,\sđvnd]/gi, ''))
        : NaN;
      if (!Number.isFinite(numVal) || numVal <= 0) continue;
      list.push({
        staffId: sid,
        staffEmail: String(item.staffEmail || '').trim().toLowerCase(),
        branchCode: formatCanonicalBranchCode(item.branchCode || item.branch || ''),
        periodYm: String(item.periodYm || item.ym || periodYm || '').trim(),
        kpiTargetVnd: Math.round(numVal)
      });
    }
    return list;
  }
  if (kpiTargets && typeof kpiTargets === 'object') {
    const inner = (kpiTargets.targets && typeof kpiTargets.targets === 'object') ? kpiTargets.targets : kpiTargets;
    const docYm = String(kpiTargets.periodYm || kpiTargets.ym || periodYm || '').trim();
    if (Array.isArray(inner)) {
      return normalizeSmartKpiLookupEntries(inner, docYm);
    }
    for (const [k, v] of Object.entries(inner)) {
      if (!v || typeof v !== 'object') {
        const num = Number(v);
        if (Number.isFinite(num) && num > 0) {
          list.push({
            staffId: String(k || '').trim().toUpperCase(),
            staffEmail: '',
            branchCode: '',
            periodYm: docYm,
            kpiTargetVnd: Math.round(num)
          });
        }
        continue;
      }
      const sid = String(v.staffId || k || '').trim().toUpperCase();
      if (!sid) continue;
      const rawVal = v.kpiTargetVnd ?? v.targetVnd ?? v.targetProfitVnd;
      const numVal = rawVal !== null && rawVal !== undefined && String(rawVal).trim() !== ''
        ? Number(String(rawVal).replace(/[.,\sđvnd]/gi, ''))
        : NaN;
      if (!Number.isFinite(numVal) || numVal <= 0) continue;
      list.push({
        staffId: sid,
        staffEmail: String(v.staffEmail || '').trim().toLowerCase(),
        branchCode: formatCanonicalBranchCode(v.branchCode || v.branch || ''),
        periodYm: String(v.periodYm || v.ym || docYm || '').trim(),
        kpiTargetVnd: Math.round(numVal)
      });
    }
  }
  return list;
}

function findStrictKpiTargetVnd(kpiEntries, { staffId = '', branchCode = '', periodYm = '' } = {}) {
  const cleanSid = String(staffId || '').trim().toUpperCase();
  const cleanBranch = formatCanonicalBranchCode(branchCode || '');
  const cleanYm = String(periodYm || '').trim();
  if (!cleanSid) return null;

  for (const entry of kpiEntries) {
    if (entry.staffId !== cleanSid) continue;
    if (cleanYm && entry.periodYm && entry.periodYm !== cleanYm) continue;
    if (entry.branchCode && cleanBranch && entry.branchCode !== cleanBranch) continue;
    return entry.kpiTargetVnd;
  }
  return null;
}

function buildMultiPeriodBuckets({ granularity, count, anchorDateIso }) {
  const safeAnchor = normalizeIsoDate(anchorDateIso) || getVnDateParts().isoDate;
  const anchorYear = Number(safeAnchor.slice(0, 4));
  const anchorMonth = Number(safeAnchor.slice(5, 7));
  const buckets = [];

  if (granularity === 'day') {
    for (let i = count - 1; i >= 0; i -= 1) {
      const iso = addDaysIso(safeAnchor, -i);
      const dd = iso.slice(8, 10);
      const mm = iso.slice(5, 7);
      buckets.push({
        key: iso,
        label: `${dd}/${mm}`,
        dateFrom: iso,
        dateTo: iso
      });
    }
    return buckets;
  }

  if (granularity === 'year') {
    for (let i = count - 1; i >= 0; i -= 1) {
      const y = anchorYear - i;
      buckets.push({
        key: String(y),
        label: String(y),
        dateFrom: `${y}-01-01`,
        dateTo: `${y}-12-31`
      });
    }
    return buckets;
  }

  // Default: 'month' (consecutive calendar months ending at anchor month)
  for (let i = count - 1; i >= 0; i -= 1) {
    const shifted = shiftMonthYm(anchorYear, anchorMonth, -i);
    buckets.push({
      key: shifted.ym,
      label: `${String(shifted.mm).padStart(2, '0')}/${shifted.yyyy}`,
      dateFrom: `${shifted.ym}-01`,
      dateTo: lastDayOfMonthIso(shifted.yyyy, shifted.mm)
    });
  }
  return buckets;
}

function isDirectorDebtVoucherOrLedger(rec) {
  if (!rec || typeof rec !== 'object') return false;
  if (rec.isDirectorDebt === true) return true;
  if (String(rec.ledgerType || '').trim().toUpperCase() === 'DIRECTOR_DEBT') return true;
  const cat30 = normalizeReconcile2027Category(rec.category30 || '');
  if (cat30?.isDirectorDebt) return true;
  return foldVi(rec.fundLabel || '').includes('cong no linh huy');
}

function computeCanonicalDirectorDebtRow({ fundLedgers = [], directorMeta = null, dateTo = '' } = {}) {
  const metaPartiesRaw = Array.isArray(directorMeta?.parties) ? directorMeta.parties : [];
  const partyMap = new Map();

  for (const p of metaPartiesRaw) {
    if (!p || typeof p !== 'object') continue;
    const key = normalizeDirectorPartyKeyReport(p.partyKey || p.name || '');
    if (!key) continue;
    partyMap.set(key, {
      partyKey: key,
      name: sanitizeOpsText(p.name || key, 100),
      hidden: p.hidden === true,
      openingBalance: Math.round(Number(p.openingBalance) || 0),
      totalPrincipalIn: 0,
      totalPrincipalOut: 0,
      totalInterestIn: 0,
      totalInterestOut: 0
    });
  }

  for (const defName of DIRECTOR_DEBT_DEFAULT_PARTIES) {
    const key = normalizeDirectorPartyKeyReport(defName);
    if (!partyMap.has(key)) {
      partyMap.set(key, {
        partyKey: key,
        name: defName,
        hidden: false,
        openingBalance: 0,
        totalPrincipalIn: 0,
        totalPrincipalOut: 0,
        totalInterestIn: 0,
        totalInterestOut: 0
      });
    }
  }

  for (const raw of (Array.isArray(fundLedgers) ? fundLedgers : [])) {
    const d = raw?.data ? raw.data : raw;
    if (!d || typeof d !== 'object') continue;
    if (d.isDeleted === true || d.isCancelled === true || String(d.status || 'active').toLowerCase() === 'voided') continue;
    if (!isDirectorDebtVoucherOrLedger(d)) continue;
    const entryDate = toVnIsoDate(d.entryDate || d.txDate || d.voucherDate || d.createdAt || '');
    if (dateTo && entryDate && entryDate > dateTo) continue;

    const rawParty = d.partyKey || d.directorParty || d.partyName || DIRECTOR_DEBT_DEFAULT_PARTIES[0];
    const key = normalizeDirectorPartyKeyReport(rawParty) || normalizeDirectorPartyKeyReport(DIRECTOR_DEBT_DEFAULT_PARTIES[0]);
    if (!partyMap.has(key)) {
      partyMap.set(key, {
        partyKey: key,
        name: sanitizeOpsText(d.directorParty || d.partyName || rawParty, 100),
        hidden: false,
        openingBalance: 0,
        totalPrincipalIn: 0,
        totalPrincipalOut: 0,
        totalInterestIn: 0,
        totalInterestOut: 0
      });
    }
    const pRec = partyMap.get(key);
    const amt = Math.max(0, Math.round(Number(d.amountVnd ?? d.amount) || 0));
    if (amt <= 0) continue;
    const dir = String(d.direction || 'IN').trim().toUpperCase() === 'OUT' ? 'OUT' : 'IN';
    if (d.isInterest === true) {
      if (dir === 'IN') pRec.totalInterestIn += amt;
      else pRec.totalInterestOut += amt;
    } else {
      if (dir === 'IN') pRec.totalPrincipalIn += amt;
      else pRec.totalPrincipalOut += amt;
    }
  }

  let receivableFromDirectorVnd = 0;
  let payableToDirectorVnd = 0;
  let totalPrincipalIn = 0;
  let totalPrincipalOut = 0;
  let totalInterestIn = 0;
  let totalInterestOut = 0;
  let activePartiesCount = 0;

  for (const pRec of partyMap.values()) {
    const bal = computeDirectorDebtBalance(pRec);
    totalPrincipalIn += bal.totalPrincipalIn;
    totalPrincipalOut += bal.totalPrincipalOut;
    totalInterestIn += bal.totalInterestIn;
    totalInterestOut += bal.totalInterestOut;
    if (!pRec.hidden) activePartiesCount += 1;
    if (bal.closingBalance > 0) {
      receivableFromDirectorVnd += bal.closingBalance;
    } else if (bal.closingBalance < 0) {
      payableToDirectorVnd += Math.abs(bal.closingBalance);
    }
  }

  const netDirectorBalanceVnd = receivableFromDirectorVnd - payableToDirectorVnd;
  return {
    receivableFromDirectorVnd,
    payableToDirectorVnd,
    netDirectorBalanceVnd,
    partiesCount: activePartiesCount || partyMap.size,
    label: 'Công nợ Giám đốc (tách riêng)',
    totalPrincipalIn,
    totalPrincipalOut,
    totalInterestIn,
    totalInterestOut
  };
}

/**
 * Single canonical metric engine shared 100% identically by Founder & Accountant (and scoped cleanly for Sales).
 * Guarantees:
 *   - 100% cancelled order & cancelled item exclusion (tracked in cancelledExcludedCount)
 *   - Exact Founder === Accountant parity on the same filters (period, dateFrom, dateTo, branch, fundAccountGroup)
 *   - Director Debt strictly separated from businessDebt ({ customerReceivableVnd, supplierPayableVnd, staffAdvanceVnd })
 *   - Negative profitVnd / orderProfitVnd preserved authentically (never clamped to 0)
 */
export function computeCanonicalPeriodMetrics({
  orders = [],
  vouchers = [],
  fundLedgers = [],
  directorMeta = null,
  staffAdvances = [],
  filters = {},
  scope = { mode: 'company', salesEmail: '', salesStaffId: '' },
  staffBranchByEmail = null,
  itemsByOrder = null
} = {}) {
  const dateFrom = normalizeIsoDate(filters.dateFrom || '');
  const dateTo = normalizeIsoDate(filters.dateTo || '');
  const branchFilter = formatCanonicalBranchCode(filters.branch || filters.branchCode || '');
  const fundAccountGroup = String(filters.fundAccountGroup || '').trim().toUpperCase();
  const includeTestData = filters.includeTestData === true;
  const rawPeriodTestMode = String(filters.testDataMode || '').trim().toLowerCase();
  const periodTestDataMode = rawPeriodTestMode === 'only_test'
    ? 'only_test'
    : ((rawPeriodTestMode === 'include_test' || rawPeriodTestMode === 'include_all' || includeTestData) ? 'include_test' : 'exclude_test');
  const matchesPeriodTestFilter = (rec) => {
    const isTest = isRecordTestData(rec);
    if (periodTestDataMode === 'only_test') return isTest;
    if (periodTestDataMode === 'include_test') return true;
    return !isTest;
  };
  const isSalesScope = scope?.mode === 'sales';
  const salesEmail = String(scope?.salesEmail || '').trim().toLowerCase();
  const salesStaffId = String(scope?.salesStaffId || '').trim().toUpperCase();

  const matchesDateRange = (isoDate) => {
    if (!dateFrom && !dateTo) return true;
    if (!isoDate) return false;
    if (dateFrom && isoDate < dateFrom) return false;
    if (dateTo && isoDate > dateTo) return false;
    return true;
  };

  // Pre-index active vouchers by orderCode so fundAccountGroup filtering & cashflow stay deterministic
  const validVouchers = [];
  const voucherGroupsByOrder = new Map();
  const voucherInByOrder = new Map();
  const voucherOutByOrder = new Map();
  const allVoucherInOrders = new Set();
  const allVoucherOutOrders = new Set();

  // First pass on orders to identify ALL cancelled/deleted order codes (so their vouchers are also 100% excluded)
  const cancelledOrderCodes = new Set();
  const orderBranchByCode = new Map();
  const rawOrderList = (Array.isArray(orders) ? orders : []).map((raw) => (raw?.data ? { orderCode: raw.id, ...raw.data } : raw));

  for (const o of rawOrderList) {
    if (!o || typeof o !== 'object') continue;
    const code = String(o.orderCode || '').trim().toUpperCase();
    const oBranch = resolveOrderBranchCode(o, staffBranchByEmail);
    if (code && oBranch) orderBranchByCode.set(code, oBranch);
    if (isSmartOrderCancelledOrDeleted(o)) {
      if (code) cancelledOrderCodes.add(code);
    }
  }

  if (!isSalesScope) {
    const rawVoucherList = (Array.isArray(vouchers) ? vouchers : []).map((raw) => (raw?.data ? { voucherNo: raw.id, ...raw.data } : raw));
    for (const v of rawVoucherList) {
      if (!v || typeof v !== 'object') continue;
      if (!matchesPeriodTestFilter(v)) continue;
      if (v.status === 'voided' || v.status === 'cancelled' || v.isCancelled === true || v.isDeleted === true) continue;
      if (isFundTransferVoucher(v) || isPendingReceiptVoucher(v)) continue;
      if (isDirectorDebtVoucherOrLedger(v)) continue;
      const isApprovedPeriodAdj = v.adjustmentKind === 'PERIOD_ADJUSTMENT' && String(v.status || '').toUpperCase() === 'APPROVED';
      if (v.adjustmentKind === 'PERIOD_ADJUSTMENT' && !isApprovedPeriodAdj) continue;
      // T22-M01A / T22-M01B: Strictly filter cash vouchers through canonical isVerifiedCashVoucher()
      if (!isApprovedPeriodAdj && !isVerifiedCashVoucher(v)) continue;
      if (String(v.contributionMode || '').trim().toUpperCase() === COMMIT_POOL_CONTRIBUTION_MODES.DIRECT_TO_SUPPLIER) continue;
      const cat30Id = resolveCategory30IdForReport(v);
      if (cat30Id === 'QUY_DU_PHONG') continue;
      const scMeta = classifyReconcileSpecialScenario(v.specialScenario || v.reconcileScenario || v.category30 || v.businessCategory || '');
      if (scMeta && (scMeta.code === RECONCILE_SPECIAL_SCENARIOS.OVERPAYMENT_MISDIRECTED_REFUND || scMeta.code === RECONCILE_SPECIAL_SCENARIOS.CASH_INTERNAL_TRANSFER)) {
        continue;
      }

      const linkedOrder = String(v.orderCode || '').trim().toUpperCase();
      if (linkedOrder && cancelledOrderCodes.has(linkedOrder)) continue;

      const vBranch = formatCanonicalBranchCode(v.branchCode || v.branchOffice || v.branch || '')
        || (linkedOrder ? (orderBranchByCode.get(linkedOrder) || '') : '');
      if (branchFilter && vBranch !== branchFilter) continue;

      const vt = normalizeVoucherType(v.voucherType);

      // v6.11.68 Priority #1: For PC (PAYMENT), strictly use reconciled bank outflow events by statementDate (NEVER voucherDate/createdAt!)
      if (!isApprovedPeriodAdj && vt === VOUCHER_TYPES.PAYMENT) {
        const pcEvents = resolveVerifiedPaymentOutflowEvents(v, {
          allowTestData: periodTestDataMode !== 'exclude_test'
        });
        for (const ev of pcEvents) {
          if (!matchesDateRange(ev.statementDate)) continue;
          if (linkedOrder) allVoucherOutOrders.add(linkedOrder);
          const grpKey = resolveReportAccountGroupKey({ ...v, fundAccountGroup: ev.accountGroup });
          if (fundAccountGroup && grpKey !== fundAccountGroup) continue;
          validVouchers.push({
            ...v,
            amount: ev.amountVnd,
            actualPaidVnd: ev.amountVnd,
            _vt: vt,
            _amt: ev.amountVnd,
            _grpKey: grpKey,
            _linkedOrder: linkedOrder,
            _branch: vBranch
          });
          if (linkedOrder) {
            if (!voucherGroupsByOrder.has(linkedOrder)) voucherGroupsByOrder.set(linkedOrder, new Set());
            voucherGroupsByOrder.get(linkedOrder).add(grpKey);
            voucherOutByOrder.set(linkedOrder, (voucherOutByOrder.get(linkedOrder) || 0) + ev.amountVnd);
          }
        }
        continue;
      }

      const vDate = resolveStatementTxDateIso(v) || toVnIsoDate(v.voucherDate || v.txDate || v.entryDate || v.createdAt || '');
      if (!matchesDateRange(vDate)) continue;

      const amt = Math.max(0, Math.round(Number(v.amountVnd ?? v.amount) || 0));
      if (amt <= 0) continue;

      if (linkedOrder) {
        if (vt === VOUCHER_TYPES.RECEIPT) allVoucherInOrders.add(linkedOrder);
        else if (vt === VOUCHER_TYPES.PAYMENT) allVoucherOutOrders.add(linkedOrder);
      }

      const grpKey = resolveReportAccountGroupKey(v);
      if (fundAccountGroup && grpKey !== fundAccountGroup) continue;

      validVouchers.push({ ...v, _vt: vt, _amt: amt, _grpKey: grpKey, _linkedOrder: linkedOrder, _branch: vBranch });
      if (linkedOrder) {
        if (!voucherGroupsByOrder.has(linkedOrder)) voucherGroupsByOrder.set(linkedOrder, new Set());
        voucherGroupsByOrder.get(linkedOrder).add(grpKey);
        if (vt === VOUCHER_TYPES.RECEIPT) {
          voucherInByOrder.set(linkedOrder, (voucherInByOrder.get(linkedOrder) || 0) + amt);
        } else if (vt === VOUCHER_TYPES.PAYMENT) {
          voucherOutByOrder.set(linkedOrder, (voucherOutByOrder.get(linkedOrder) || 0) + amt);
        }
      }
    }
  }

  let revenueVnd = 0;
  let orderCostVnd = 0;
  let orderProfitVnd = 0;
  let ordersCount = 0;
  let incompleteNetOrdersCount = 0;
  let cancelledExcludedCount = 0;
  let actualReceivedVnd = 0;
  let actualPaidVnd = 0;
  let customerReceivableVnd = 0;
  let supplierPayableVnd = 0;
  const activeOrders = [];
  const countedOrderCodes = new Set();

  for (const o of rawOrderList) {
    if (!o || typeof o !== 'object') continue;
    if (!matchesPeriodTestFilter(o)) continue;
    if (o.isDeleted === true || String(o.status || '').trim().toLowerCase() === 'deleted') continue;

    const code = String(o.orderCode || '').trim().toUpperCase();
    const oDate = toVnIsoDate(o.bookedDate || o.orderDate || o.createdAt || o.checkIn || '');
    if (!matchesDateRange(oDate)) continue;

    const oBranch = resolveOrderBranchCode(o, staffBranchByEmail);
    if (branchFilter && oBranch !== branchFilter) continue;

    if (isSalesScope && !isOrderOwnedBySalesActor(o, salesEmail, salesStaffId)) continue;

    if (o.isCancelled === true || String(o.status || '').trim().toLowerCase() === 'cancelled') {
      cancelledExcludedCount += 1;
      continue;
    }

    const fin = extractSmartOrderActiveFinancials(o, itemsByOrder);
    const orderActualRec = Math.max(0, Math.round(Number(o.actualReceived) || 0));
    const customerRefundPaid = Math.max(0, Math.round(Number(o.customerRefundPaid) || 0));
    const netOrderReceived = Math.max(0, orderActualRec - customerRefundPaid);
    const orderActualPaid = Math.max(0, Math.round(Number(o.actualPaid) || 0));

    // Customer & Supplier debt obligations depend ONLY on period + branch + balance > 0;
    // NEVER filter remaining receivable/payable by bank account (fundAccountGroup)!
    if (!fin.isPendingPrice) {
      customerReceivableVnd += Math.max(0, fin.revenueVnd - netOrderReceived);
      if (!isSalesScope) {
        supplierPayableVnd += Math.max(0, fin.payableVnd - orderActualPaid);
      }
    }

    let matchedByExplicit = false;
    if (fundAccountGroup && !isSalesScope) {
      const explicitOrderGrp = (o.fundAccountGroup || o.accountGroup)
        ? resolveReportAccountGroupKey(o)
        : '';
      matchedByExplicit = Boolean(explicitOrderGrp && explicitOrderGrp === fundAccountGroup);
      const matchedByVoucher = code && voucherGroupsByOrder.has(code) && voucherGroupsByOrder.get(code).has(fundAccountGroup);
      if (!matchedByExplicit && !matchedByVoucher) continue;
    }

    if (code) countedOrderCodes.add(code);
    ordersCount += 1;
    revenueVnd += fin.revenueVnd;
    if (fin.isPendingPrice) {
      // PENDING_PRICE orders do not contribute fake revenue/profit/NET
    } else if (fin.hasMissingNet) {
      incompleteNetOrdersCount += 1;
    } else {
      orderCostVnd += fin.netVnd;
      orderProfitVnd += fin.orderProfitVnd;
    }

    const vIn = code ? (voucherInByOrder.get(code) || 0) : 0;
    const vOut = code ? (voucherOutByOrder.get(code) || 0) : 0;
    const hasAnyRecVoucher = Boolean(code && allVoucherInOrders.has(code));
    const hasAnyPayVoucher = Boolean(code && allVoucherOutOrders.has(code));

    const effectiveRec = fundAccountGroup && !isSalesScope
      ? (hasAnyRecVoucher ? (vIn > 0 ? Math.max(0, vIn - customerRefundPaid) : 0) : (matchedByExplicit ? netOrderReceived : 0))
      : (orderActualRec > 0 ? netOrderReceived : Math.max(0, vIn - customerRefundPaid));
    const effectivePaid = fundAccountGroup && !isSalesScope
      ? (hasAnyPayVoucher ? vOut : (matchedByExplicit ? orderActualPaid : 0))
      : (orderActualPaid > 0 ? orderActualPaid : vOut);

    actualReceivedVnd += effectiveRec;
    if (!isSalesScope) {
      actualPaidVnd += effectivePaid;
    }

    activeOrders.push({
      ...o,
      orderCode: code,
      _dateIso: oDate,
      _branchCode: oBranch,
      _pricingStatus: fin.pricingStatus,
      _isPendingPrice: fin.isPendingPrice,
      _revenueVnd: fin.revenueVnd,
      _netVnd: fin.netVnd,
      _orderProfitVnd: fin.orderProfitVnd,
      _hasMissingNet: fin.hasMissingNet,
      _netReceivedOnOrderVnd: netOrderReceived
    });
  }

  let operatingExpenseVnd = 0;
  let staffAdvanceVnd = 0;

  if (!isSalesScope) {
    for (const v of validVouchers) {
      const isOpex = v._vt === VOUCHER_TYPES.PAYMENT && !isSupplierFundTopupOrAdvanceVoucher(v) && (
        v.voucherScope === VOUCHER_SCOPES.OPERATING_EXPENSE
        || String(v.businessCategory || '').trim().toUpperCase().startsWith('OPEX_')
        || ['LUONG_BAO_HIEM', 'THUONG_PHUC_LOI', 'MARKETING', 'THUE_VAN_PHONG', 'VAN_PHONG_DICH_VU', 'CONG_TAC_KHAO_SAT', 'TIEP_KHACH_DOI_TAC', 'CHI_PHI_KHAC'].includes(resolveCategory30IdForReport(v))
      );
      if (isOpex) {
        operatingExpenseVnd += v._amt;
      }
      if (!v._linkedOrder || !countedOrderCodes.has(v._linkedOrder)) {
        if (v._vt === VOUCHER_TYPES.RECEIPT) {
          actualReceivedVnd += v._amt;
        } else if (v._vt === VOUCHER_TYPES.PAYMENT) {
          actualPaidVnd += v._amt;
        }
      }
      const isStaffAdv = String(v.businessCategory || '').trim().toUpperCase() === 'STAFF_ADVANCE'
        || String(v.category30 || '').trim().toUpperCase() === 'TAM_UNG_NHAN_SU';
      if (isStaffAdv) {
        if (v._vt === VOUCHER_TYPES.PAYMENT) staffAdvanceVnd += v._amt;
        else if (v._vt === VOUCHER_TYPES.RECEIPT) staffAdvanceVnd -= v._amt;
      }
    }

    for (const raw of (Array.isArray(fundLedgers) ? fundLedgers : [])) {
      const d = raw?.data ? raw.data : raw;
      if (!d || typeof d !== 'object') continue;
      if (d.isDeleted === true || d.isCancelled === true || String(d.status || 'active').toLowerCase() === 'voided') continue;
      if (isDirectorDebtVoucherOrLedger(d)) continue;
      if (String(d.ledgerType || '').trim().toUpperCase() !== 'STAFF_ADVANCE') continue;
      const entryDate = toVnIsoDate(d.entryDate || d.txDate || d.createdAt || '');
      if (dateTo && entryDate && entryDate > dateTo) continue;
      const advBranch = formatCanonicalBranchCode(d.branchCode || d.branch || '');
      if (branchFilter && advBranch && advBranch !== branchFilter) continue;
      const amt = Math.max(0, Math.round(Number(d.amountVnd ?? d.amount) || 0));
      const dir = String(d.direction || 'OUT').trim().toUpperCase();
      staffAdvanceVnd += dir === 'IN' ? -amt : amt;
    }

    for (const adv of (Array.isArray(staffAdvances) ? staffAdvances : [])) {
      if (!adv || typeof adv !== 'object') continue;
      if (adv.isDeleted === true || adv.status === 'voided' || adv.status === 'settled') continue;
      const advBranch = formatCanonicalBranchCode(adv.branchCode || adv.branch || '');
      if (branchFilter && advBranch && advBranch !== branchFilter) continue;
      staffAdvanceVnd += Math.max(0, Math.round(Number(adv.remainingVnd ?? adv.amountVnd ?? adv.amount) || 0));
    }
    staffAdvanceVnd = Math.max(0, staffAdvanceVnd);
  }

  const costVnd = isSalesScope ? null : (orderCostVnd + operatingExpenseVnd);
  const profitVnd = isSalesScope ? orderProfitVnd : (orderProfitVnd - operatingExpenseVnd);
  const netCashFlowVnd = isSalesScope ? null : (actualReceivedVnd - actualPaidVnd);

  const businessDebt = {
    customerReceivableVnd,
    supplierPayableVnd: isSalesScope ? null : supplierPayableVnd,
    staffAdvanceVnd: isSalesScope ? null : staffAdvanceVnd
  };

  const directorDebtRow = isSalesScope
    ? null
    : computeCanonicalDirectorDebtRow({ fundLedgers, directorMeta, dateTo });

  const verifiedPeriodReceiptsVnd = isSalesScope
    ? null
    : validVouchers.filter((v) => v._vt === VOUCHER_TYPES.RECEIPT).reduce((s, v) => s + v._amt, 0);
  const verifiedPeriodPaymentsVnd = isSalesScope
    ? null
    : validVouchers.filter((v) => v._vt === VOUCHER_TYPES.PAYMENT).reduce((s, v) => s + v._amt, 0);

  return {
    revenueVnd,
    costVnd,
    orderCostVnd: isSalesScope ? null : orderCostVnd,
    operatingExpenseVnd: isSalesScope ? null : operatingExpenseVnd,
    profitVnd,
    orderProfitVnd,
    actualReceivedVnd,
    actualPaidVnd: isSalesScope ? null : actualPaidVnd,
    netCashFlowVnd,
    periodCashflow: isSalesScope
      ? null
      : {
          verifiedReceiptsVnd: verifiedPeriodReceiptsVnd,
          verifiedPaymentsVnd: verifiedPeriodPaymentsVnd,
          netPeriodCashflowVnd: verifiedPeriodReceiptsVnd - verifiedPeriodPaymentsVnd,
          verifiedVouchersCount: validVouchers.length
        },
    ordersCount,
    incompleteNetOrdersCount,
    cancelledExcludedCount,
    businessDebt,
    directorDebtRow,
    activeOrders
  };
}

/**
 * Pure deterministic builder for Smart Dashboard 3-Role (`founder` / `accountant` / `sales`).
 * Exported for 100% deterministic unit testing & shared by handleSmartDashboard.
 */
export function buildSmartDashboardPayload({
  actor = {},
  roleView = '',
  filters = {},
  orders = [],
  vouchers = [],
  fundLedgers = [],
  supplierCommits = [],
  directorMeta = null,
  kpiTargets = {},
  staffProfiles = [],
  staffAdvances = [],
  itemsByOrder = null,
  meta = null,
  dataEnv = 'pilot',
  nowMs = Date.now()
} = {}) {
  const baseRole = resolveSmartDashboardRole(actor);
  const canSwitchRoleView = Boolean(
    baseRole === DASHBOARD_SMART_ROLES.FOUNDER
    || actor?.isSuperAdmin === true
    || actor?.isFounderViewer === true
    || actor?.isFounder === true
  );
  const reqRole = String(roleView || '').trim().toLowerCase();
  const validRoleViews = [
    DASHBOARD_SMART_ROLES.FOUNDER,
    DASHBOARD_SMART_ROLES.ACCOUNTANT,
    DASHBOARD_SMART_ROLES.SALES
  ];

  // Sales is strictly locked to 'sales'; Founder/SuperAdmin can preview any of the 3 roles
  let smartRole = baseRole;
  if (canSwitchRoleView && validRoleViews.includes(reqRole)) {
    smartRole = reqRole;
  } else if (baseRole === DASHBOARD_SMART_ROLES.SALES) {
    smartRole = DASHBOARD_SMART_ROLES.SALES;
  }
  const isRolePreview = smartRole !== baseRole;
  const isSalesView = smartRole === DASHBOARD_SMART_ROLES.SALES;

  const resolvedFilters = resolveSmartDashboardFilters(filters, nowMs);
  const canToggleTestData = canManageTestDataFlagActor(actor);
  const rawSmartTestMode = String(filters?.testDataMode || '').trim().toLowerCase();
  const smartTestDataMode = canToggleTestData
    ? (
      rawSmartTestMode === 'only_test'
        ? 'only_test'
        : ((filters?.includeTestData === true || rawSmartTestMode === 'include_test' || rawSmartTestMode === 'include_all') ? 'include_test' : 'exclude_test')
    )
    : 'exclude_test';
  const smartIncludeTestData = smartTestDataMode === 'include_test' || smartTestDataMode === 'only_test';
  resolvedFilters.includeTestData = smartIncludeTestData;
  resolvedFilters.testDataMode = smartTestDataMode;

  const smartFundGroupNorm = normalizeFundAccountGroupFilter(resolvedFilters.fundAccountGroup || '');
  const smartDebtScopeNote = smartFundGroupNorm !== 'ALL'
    ? `Công nợ khách hàng và công nợ NCC được tính theo nghĩa vụ đơn hàng hợp lệ trong kỳ/văn phòng, không chia theo tài khoản nguồn tiền (${FUND_GROUP_VI_LABELS[smartFundGroupNorm] || smartFundGroupNorm}).`
    : 'Công nợ khách hàng và công nợ NCC được tính theo nghĩa vụ đơn hàng hợp lệ trong kỳ/văn phòng.';
  const staffLookup = buildStaffLookups(
    (Array.isArray(staffProfiles) ? staffProfiles : []).map((sp) => (sp?.data ? sp : { id: sp?.staffId || '', data: sp || {} }))
  );
  const staffBranchByEmail = {};
  for (const [emailKey, sp] of staffLookup.byEmail.entries()) {
    const bc = formatCanonicalBranchCode(sp?.branchCode || sp?.branch || '');
    if (emailKey && bc) staffBranchByEmail[emailKey] = bc;
  }

  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  const actorStaffId = sanitizeOpsText(
    actor?.staffId || staffLookup.byEmail.get(actorEmail)?.staffId || '',
    24
  ).toUpperCase();
  const actorBranchCode = formatCanonicalBranchCode(
    actor?.branchCode || actor?.branch || staffLookup.byEmail.get(actorEmail)?.branchCode || ''
  );

  const metricScope = isSalesView
    ? { mode: 'sales', salesEmail: actorEmail, salesStaffId: actorStaffId }
    : { mode: 'company', salesEmail: '', salesStaffId: '' };

  // Canonical period metrics — Founder & Accountant execute the EXACT same call with identical inputs!
  const canonical = computeCanonicalPeriodMetrics({
    orders,
    vouchers,
    fundLedgers,
    directorMeta,
    staffAdvances,
    filters: resolvedFilters,
    scope: metricScope,
    staffBranchByEmail,
    itemsByOrder
  });

  // Multi-period grouped bar series (default: month x 3 most recent; supports day/month/year & profitVnd < 0)
  const anchorDateIso = resolvedFilters.dateTo || getVnDateParts(nowMs).isoDate;
  const buckets = buildMultiPeriodBuckets({
    granularity: resolvedFilters.chartGranularity,
    count: resolvedFilters.chartPeriods,
    anchorDateIso
  });

  const multiPeriodSeries = buckets.map((bucket) => {
    const m = computeCanonicalPeriodMetrics({
      orders,
      vouchers,
      fundLedgers: [],
      directorMeta: null,
      staffAdvances: [],
      filters: {
        ...resolvedFilters,
        dateFrom: bucket.dateFrom,
        dateTo: bucket.dateTo
      },
      scope: metricScope,
      staffBranchByEmail,
      itemsByOrder
    });
    return {
      key: bucket.key,
      label: bucket.label,
      dateFrom: bucket.dateFrom,
      dateTo: bucket.dateTo,
      revenueVnd: m.revenueVnd,
      costVnd: m.costVnd,
      profitVnd: m.profitVnd,
      actualReceivedVnd: m.actualReceivedVnd,
      actualPaidVnd: m.actualPaidVnd,
      orderProfitVnd: m.orderProfitVnd
    };
  });

  // Single-source KPI lookup from ops_kpi_targets matching (staffId, branch, periodYm) — NEVER inferred by title!
  const kpiEntries = normalizeSmartKpiLookupEntries(kpiTargets, resolvedFilters.periodYm);
  const staffMap = new Map();

  if (isSalesView) {
    const myKey = actorStaffId || actorEmail || 'SELF';
    staffMap.set(myKey, {
      staffId: actorStaffId,
      staffName: sanitizeOpsText(actor?.name || staffLookup.byId.get(actorStaffId)?.staffName || actorEmail || 'Sales', 80),
      staffEmail: actorEmail,
      branchCode: actorBranchCode,
      achievedVnd: canonical.orderProfitVnd,
      revenueVnd: canonical.revenueVnd,
      ordersCount: canonical.ordersCount
    });
  } else {
    // Seed known staff profiles matching branch filter
    for (const sp of staffLookup.list) {
      if (!sp.active) continue;
      if (resolvedFilters.branch && sp.branchCode !== resolvedFilters.branch) continue;
      const key = sp.staffId || sp.staffEmail;
      if (!key || staffMap.has(key)) continue;
      staffMap.set(key, {
        staffId: sp.staffId,
        staffName: sp.staffName,
        staffEmail: sp.staffEmail,
        branchCode: sp.branchCode,
        achievedVnd: 0,
        revenueVnd: 0,
        ordersCount: 0
      });
    }
    for (const o of canonical.activeOrders) {
      const oEmail = String(o.salesEmail || o.createdByEmail || o.createdBy || '').trim().toLowerCase();
      const rawSid = sanitizeOpsText(o.salesStaffId || '', 24).toUpperCase();
      const profile = (rawSid && staffLookup.byId.get(rawSid)) || (oEmail && staffLookup.byEmail.get(oEmail)) || null;
      const sid = rawSid || profile?.staffId || '';
      const key = sid || oEmail || sanitizeOpsText(o.salesName || 'UNKNOWN', 60);
      if (!staffMap.has(key)) {
        staffMap.set(key, {
          staffId: sid,
          staffName: pickBestStaffDisplayName({
            profile,
            orderSalesName: o.salesName,
            email: oEmail,
            staffId: sid,
            fallback: 'Nhân viên'
          }),
          staffEmail: oEmail || profile?.staffEmail || '',
          branchCode: o._branchCode || profile?.branchCode || '',
          achievedVnd: 0,
          revenueVnd: 0,
          ordersCount: 0
        });
      } else {
        const existingRec = staffMap.get(key);
        existingRec.staffName = pickBestStaffDisplayName({
          profile,
          orderSalesName: o.salesName,
          email: oEmail,
          staffId: sid,
          prevName: existingRec.staffName,
          fallback: 'Nhân viên'
        });
      }
      const sRec = staffMap.get(key);
      sRec.ordersCount += 1;
      sRec.revenueVnd += o._revenueVnd;
      if (!o._hasMissingNet && o._orderProfitVnd !== null) {
        sRec.achievedVnd += o._orderProfitVnd;
      }
    }
  }

  let totalKpiTargetVnd = 0;
  let totalKpiAchievedAssignedVnd = 0;
  let assignedStaffCount = 0;
  let unassignedStaffCount = 0;

  const staffKpiRows = Array.from(staffMap.values()).map((s) => {
    const kpiTargetVnd = findStrictKpiTargetVnd(kpiEntries, {
      staffId: s.staffId,
      branchCode: s.branchCode || resolvedFilters.branch,
      periodYm: resolvedFilters.periodYm
    });
    const status = formatKpiStatusLabel(kpiTargetVnd, s.achievedVnd);
    if (status.hasKpi) {
      totalKpiTargetVnd += kpiTargetVnd;
      totalKpiAchievedAssignedVnd += s.achievedVnd;
      assignedStaffCount += 1;
    } else {
      unassignedStaffCount += 1;
    }
    return {
      staffId: s.staffId,
      staffName: s.staffName,
      staffEmail: s.staffEmail,
      branchCode: s.branchCode,
      periodYm: resolvedFilters.periodYm,
      achievedVnd: s.achievedVnd,
      revenueVnd: s.revenueVnd,
      ordersCount: s.ordersCount,
      kpiTargetVnd: status.hasKpi ? kpiTargetVnd : null,
      kpiPercent: status.percent,
      kpiStatusLabel: status.label
    };
  });

  staffKpiRows.sort((a, b) => {
    const aHas = a.kpiPercent !== null;
    const bHas = b.kpiPercent !== null;
    if (aHas && bHas && b.kpiPercent !== a.kpiPercent) return b.kpiPercent - a.kpiPercent;
    if (aHas !== bHas) return aHas ? -1 : 1;
    return b.achievedVnd - a.achievedVnd;
  });

  const overallKpiTargetVnd = isSalesView
    ? (staffKpiRows[0]?.kpiTargetVnd ?? null)
    : (assignedStaffCount > 0 ? totalKpiTargetVnd : null);
  const overallKpiAchievedVnd = isSalesView
    ? (staffKpiRows[0]?.achievedVnd ?? canonical.orderProfitVnd)
    : (assignedStaffCount > 0 ? totalKpiAchievedAssignedVnd : 0);
  const overallKpiStatus = formatKpiStatusLabel(overallKpiTargetVnd, overallKpiAchievedVnd);

  // Strict Director Debt RBAC: ONLY Founder & Accountant; NULL for Sales (even on role preview as sales)
  const canSeeDirectorDebt = !isSalesView && (canActorViewDirectorDebt(actor) || smartRole === DASHBOARD_SMART_ROLES.FOUNDER || smartRole === DASHBOARD_SMART_ROLES.ACCOUNTANT);
  const directorDebtRow = canSeeDirectorDebt ? canonical.directorDebtRow : null;

  const baseOrderDrillParams = {
    dateFrom: resolvedFilters.dateFrom,
    dateTo: resolvedFilters.dateTo,
    periodYm: resolvedFilters.periodYm,
    branch: resolvedFilters.branch,
    excludeCancelled: true,
    ...(isSalesView ? { salesEmail: actorEmail, salesStaffId: actorStaffId } : {})
  };

  const drilldowns = {
    revenue: {
      targetRoute: 'orders',
      filterParams: { ...baseOrderDrillParams }
    },
    receivable: {
      targetRoute: 'orders',
      filterParams: { ...baseOrderDrillParams, debtFilter: 'remaining_receivable' }
    },
    payable: isSalesView
      ? null
      : {
          targetRoute: 'finance',
          filterParams: {
            subTab: 'debts',
            debtType: 'supplier_payable',
            dateFrom: resolvedFilters.dateFrom,
            dateTo: resolvedFilters.dateTo,
            periodYm: resolvedFilters.periodYm,
            branch: resolvedFilters.branch,
            fundAccountGroup: resolvedFilters.fundAccountGroup,
            excludeCancelled: true
          }
        },
    directorDebt: canSeeDirectorDebt
      ? {
          targetRoute: 'finance',
          filterParams: {
            subTab: 'director_debt',
            dateFrom: resolvedFilters.dateFrom,
            dateTo: resolvedFilters.dateTo,
            periodYm: resolvedFilters.periodYm
          }
        }
      : null,
    orders: {
      targetRoute: 'orders',
      filterParams: { ...baseOrderDrillParams }
    }
  };

  const roleLabels = {
    [DASHBOARD_SMART_ROLES.FOUNDER]: 'Founder / Điều hành',
    [DASHBOARD_SMART_ROLES.ACCOUNTANT]: 'Kế toán trưởng',
    [DASHBOARD_SMART_ROLES.SALES]: 'Sales cá nhân'
  };

  // T26-M03 RBAC lock: ONLY Founder/SuperAdmin has canEditKpi === true
  const canEditKpi = Boolean(
    !isPilotPersonaReadOnly(actor)
    && resolveKpiRbacForActor(actor, dataEnv).canSaveKpiTargets
  );

  const isSalesSmartView = smartRole === DASHBOARD_SMART_ROLES.SALES;
  const actorProfile = staffLookup.byEmail.get(actorEmail)
    || (actorStaffId ? staffLookup.byId.get(actorStaffId) : null)
    || null;
  const resolvedActorBranch = formatCanonicalBranchCode(
    actor?.branchCode || actor?.branch || actorProfile?.branchCode || actorProfile?.branch || ''
  );
  const actorSummary = {
    name: sanitizeOpsText(actor?.name || actorProfile?.fullName || actorProfile?.name || actorEmail || '', 80),
    email: actorEmail,
    staffId: actorStaffId,
    branchCode: resolvedActorBranch,
    branchLabel: resolvedActorBranch ? formatBranchDisplayLabel(resolvedActorBranch) : ''
  };

  // Block 2: attentionPoints (7 canonical operational items with full filterParams for 1:1 drill-down)
  const todayIso = getVnDateParts(nowMs).isoDate;
  const next7Iso = addDaysIso(todayIso, 7);
  let missingNetCount = 0;
  let pendingPriceCount = 0;
  let overdueDebtCount = 0;
  let waitingCodeCount = 0;
  let hasCodeUnreturnedCount = 0;
  let unsentOrdersCount = 0;
  let pendingCommissionCount = 0;
  const upcomingOrders = [];
  const pendingPaymentOrders = [];

  for (const o of canonical.activeOrders) {
    const st = String(o.status || '').trim().toLowerCase();
    const hasCode = Boolean(String(o.primarySupplierCodeRef || '').trim());
    if (o._isPendingPrice) pendingPriceCount += 1;
    if (o._hasMissingNet) missingNetCount += 1;
    if (st === OPS_ITEM_STATUSES.DRAFT_UNSENT || st === OPS_ITEM_STATUSES.SEND_ERROR) {
      unsentOrdersCount += 1;
    } else if (st === OPS_ITEM_STATUSES.WAITING_SUPPLIER || (!hasCode && st !== OPS_ITEM_STATUSES.COMPLETED)) {
      waitingCodeCount += 1;
    }
    if (isOrderHasCodeUnreturned(o)) {
      hasCodeUnreturnedCount += 1;
    }
    if (isOrderPendingCommission(o)) {
      pendingCommissionCount += 1;
    }
    const rem = o._isPendingPrice ? 0 : Math.max(0, o._revenueVnd - (o._netReceivedOnOrderVnd || 0));
    const ci = normalizeIsoDate(o.checkIn || '');
    const isOverdue = Boolean(rem > 0 && ci && ci <= todayIso);
    if (isOverdue) overdueDebtCount += 1;
    if (isSalesSmartView && rem > 0) {
      pendingPaymentOrders.push({
        orderCode: o.orderCode,
        guestRepName: sanitizeOpsText(o.guestRepName || '', 80),
        primaryServiceName: sanitizeOpsText(o.primaryServiceName || '', 80),
        checkIn: ci,
        totalReceivable: o._revenueVnd,
        actualReceived: o._netReceivedOnOrderVnd || 0,
        remainingReceivable: rem,
        isOverdue,
        status: st
      });
    }
    if (isSalesSmartView && ci && ci >= todayIso && ci <= next7Iso) {
      upcomingOrders.push({
        orderCode: o.orderCode,
        guestRepName: sanitizeOpsText(o.guestRepName || '', 80),
        primaryServiceName: sanitizeOpsText(o.primaryServiceName || '', 80),
        checkIn: ci,
        checkOut: normalizeIsoDate(o.checkOut || ''),
        primarySupplierCodeRef: sanitizeOpsText(o.primarySupplierCodeRef || '', 32),
        status: st
      });
    }
  }
  pendingPaymentOrders.sort((a, b) => b.remainingReceivable - a.remainingReceivable);
  upcomingOrders.sort((a, b) => String(a.checkIn).localeCompare(String(b.checkIn)));

  const attentionBaseFilter = {
    ym: resolvedFilters.periodYm,
    periodYm: resolvedFilters.periodYm,
    dateFrom: resolvedFilters.dateFrom,
    dateTo: resolvedFilters.dateTo,
    branch: resolvedFilters.branch,
    excludeCancelled: true,
    ...(isSalesSmartView ? { salesEmail: actorEmail, salesStaffId: actorStaffId } : {})
  };
  const attentionPoints = [
    {
      key: 'missing_net',
      label: 'Thiếu giá NET',
      count: missingNetCount,
      targetRoute: 'orders',
      filterParams: { ...attentionBaseFilter, netFilter: 'missing_net' }
    },
    {
      key: 'pending_price',
      label: 'Chờ giá bán',
      count: pendingPriceCount,
      targetRoute: 'orders',
      filterParams: { ...attentionBaseFilter, pricingStatus: ORDER_PRICING_STATUSES.PENDING_PRICE }
    },
    {
      key: 'overdue_debt',
      label: 'Quá hạn thu tiền',
      count: overdueDebtCount,
      targetRoute: 'orders',
      filterParams: { ...attentionBaseFilter, debtFilter: 'overdue_debt' }
    },
    {
      key: 'waiting_code',
      label: 'Chờ CODE NCC',
      count: waitingCodeCount,
      targetRoute: 'orders',
      filterParams: { ...attentionBaseFilter, status: OPS_ITEM_STATUSES.WAITING_SUPPLIER, todoFilter: 'waiting_code' }
    },
    {
      key: 'has_code_unreturned',
      label: 'Đã có CODE chưa trả khách',
      count: hasCodeUnreturnedCount,
      targetRoute: 'orders',
      filterParams: { ...attentionBaseFilter, todoFilter: 'has_code_unreturned' }
    },
    {
      key: 'unsent_orders',
      label: 'Đơn nháp / lỗi gửi',
      count: unsentOrdersCount,
      targetRoute: 'orders',
      filterParams: { ...attentionBaseFilter, status: OPS_ITEM_STATUSES.DRAFT_UNSENT, todoFilter: 'unsent_orders' }
    },
    {
      key: 'pending_commission',
      label: 'Chờ chốt hoa hồng',
      count: pendingCommissionCount,
      targetRoute: 'commissions',
      filterParams: {
        ym: resolvedFilters.periodYm,
        periodYm: resolvedFilters.periodYm,
        dateFrom: resolvedFilters.dateFrom,
        dateTo: resolvedFilters.dateTo,
        branch: resolvedFilters.branch,
        branchCode: resolvedFilters.branch,
        status: 'pending'
      }
    }
  ];

  // Block 3: branchProfitBreakdown — all 5 canonical branches (HQ separate from ONLINE)
  const branchBreakdownMap = new Map();
  for (const bCode of OPS_CANONICAL_BRANCH_CODES) {
    branchBreakdownMap.set(bCode, {
      branchCode: bCode,
      branchLabel: OPS_BRANCH_LABELS[bCode] || bCode,
      revenueVnd: 0,
      netVnd: 0,
      orderProfitVnd: 0,
      ordersCount: 0,
      incompleteNetCount: 0,
      pendingPriceCount: 0
    });
  }
  if (!isSalesSmartView) {
    for (const o of canonical.activeOrders) {
      const bc = formatCanonicalBranchCode(o._branchCode || '') || 'HQ';
      if (!branchBreakdownMap.has(bc)) {
        branchBreakdownMap.set(bc, {
          branchCode: bc,
          branchLabel: formatBranchDisplayLabel(bc) || bc,
          revenueVnd: 0,
          netVnd: 0,
          orderProfitVnd: 0,
          ordersCount: 0,
          incompleteNetCount: 0,
          pendingPriceCount: 0
        });
      }
      const bRec = branchBreakdownMap.get(bc);
      bRec.ordersCount += 1;
      bRec.revenueVnd += o._revenueVnd;
      if (o._isPendingPrice) {
        bRec.pendingPriceCount += 1;
      } else if (o._hasMissingNet) {
        bRec.incompleteNetCount += 1;
      } else {
        bRec.netVnd += o._netVnd;
        bRec.orderProfitVnd += o._orderProfitVnd;
      }
    }
  }
  const branchProfitSum = Array.from(branchBreakdownMap.values()).reduce((s, b) => s + Math.max(0, b.orderProfitVnd), 0);
  const branchProfitBreakdown = isSalesSmartView
    ? []
    : Array.from(branchBreakdownMap.values()).map((b) => ({
        ...b,
        sharePct: branchProfitSum > 0 ? Math.round((Math.max(0, b.orderProfitVnd) / branchProfitSum) * 1000) / 10 : 0
      }));

  // Block 4: salesTodo (for Sales role view)
  const salesTodo = isSalesSmartView
    ? {
        todoCounts: {
          unsentCount: unsentOrdersCount,
          waitingCodeCount,
          hasCodeUnreturnedCount,
          pendingPriceCount,
          missingNetCount,
          overdueDebtCount
        },
        upcomingOrders: upcomingOrders.slice(0, 5),
        pendingPaymentOrders: pendingPaymentOrders.slice(0, 5)
      }
    : null;

  // Block 5: orderBreakdown[] (max 500 active orders in period for 1:1 Founder === Accountant audit)
  const orderBreakdown = canonical.activeOrders.slice(0, 500).map((o) => ({
    orderCode: o.orderCode,
    dateIso: o._dateIso || '',
    branchCode: o._branchCode || '',
    branchLabel: o._branchCode ? formatBranchDisplayLabel(o._branchCode) : '',
    pricingStatus: o._pricingStatus || ORDER_PRICING_STATUSES.COMPLETE,
    revenueVnd: o._revenueVnd,
    netVnd: isSalesSmartView ? null : o._netVnd,
    orderProfitVnd: o._orderProfitVnd,
    hasMissingNet: o._hasMissingNet,
    netReceivedOnOrderVnd: o._netReceivedOnOrderVnd || 0
  }));

  // Block 6: meta truncation & fetch transparency
  const dashboardMeta = {
    truncatedOrders: Boolean(meta?.truncatedOrders),
    truncatedVouchers: Boolean(meta?.truncatedVouchers),
    fetchedOrdersCount: Number(meta?.fetchedOrdersCount ?? (Array.isArray(orders) ? orders.length : 0)),
    fetchedVouchersCount: Number(meta?.fetchedVouchersCount ?? (Array.isArray(vouchers) ? vouchers.length : 0)),
    orderBreakdownTruncated: canonical.activeOrders.length > 500
  };

  const unreconciledCount = isSalesSmartView
    ? 0
    : (Array.isArray(vouchers) ? vouchers : []).filter((v) => {
      if (!v || v.isDeleted === true) return false;
      const st = String(v.status || '').toLowerCase();
      const vType = String(v.voucherType || '').toUpperCase();
      return st === 'pending' || st === 'pending_reconcile' || vType === 'PTC' || (vType === 'PT' && !isVerifiedCashVoucher(v));
    }).length;
  const supplierFundAccounts = isSalesSmartView
    ? []
    : (Array.isArray(fundLedgers) ? fundLedgers : []).filter((fl) => (
      fl && fl.isDeleted !== true && String(fl.recordKind || '').toUpperCase() === SUPPLIER_FUND_RECORD_KINDS.ACCOUNT
    ));
  const supplierFundTotalBalanceVnd = supplierFundAccounts.reduce(
    (s, acc) => s + Math.max(0, Math.round(Number(acc.balanceVnd) || 0)),
    0
  );
  const availableVoucherCount = isSalesSmartView
    ? 0
    : (Array.isArray(supplierCommits) ? supplierCommits : []).filter((sc) => {
      if (!sc || sc.isDeleted === true) return false;
      const isVoucher = String(sc.recordKind || '').toUpperCase() === SUPPLIER_FUND_RECORD_KINDS.VOUCHER_ITEM;
      return isVoucher && String(sc.status || 'AVAILABLE').toUpperCase() === 'AVAILABLE';
    }).length;

  const smartTestDataRecords = [];
  if (canToggleTestData && smartIncludeTestData) {
    for (const raw of (Array.isArray(orders) ? orders : [])) {
      const o = raw?.data ? { orderCode: raw.id, ...raw.data } : raw;
      if (!o || typeof o !== 'object' || !isRecordTestData(o)) continue;
      if (smartTestDataRecords.length >= 100) break;
      const code = String(o.orderCode || '').trim().toUpperCase();
      if (!code) continue;
      smartTestDataRecords.push({
        recordType: 'order',
        targetType: 'order',
        id: code,
        orderCode: code,
        label: sanitizeOpsText(o.guestRepName || o.primaryServiceName || code, 80),
        amountVnd: Math.max(0, Math.round(Number(o.totalReceivable) || 0)),
        dateIso: toVnIsoDate(o.checkIn || o.bookedDate || o.createdAt || ''),
        branchCode: formatCanonicalBranchCode(o.branchCode || o.branch || ''),
        isTestData: true
      });
    }
    for (const raw of (Array.isArray(vouchers) ? vouchers : [])) {
      const vd = raw?.data ? { voucherNo: raw.id, ...raw.data } : raw;
      if (!vd || typeof vd !== 'object' || !isRecordTestData(vd)) continue;
      if (smartTestDataRecords.length >= 100) break;
      const vid = String(vd.voucherNo || vd.voucherId || raw?.id || '').trim().toUpperCase();
      if (!vid) continue;
      smartTestDataRecords.push({
        recordType: 'voucher',
        targetType: 'voucher',
        id: vid,
        voucherNo: vid,
        orderCode: String(vd.orderCode || '').trim().toUpperCase(),
        voucherType: normalizeVoucherType(vd.voucherType),
        fundAccountGroup: resolveRealFundSourceKey(vd),
        amountVnd: Math.max(0, Math.round(Number(vd.amountVnd ?? vd.amount) || 0)),
        dateIso: resolveStatementTxDateIso(vd) || toVnIsoDate(vd.voucherDate || vd.createdAt || ''),
        isTestData: true
      });
    }
  }

  return {
    ok: true,
    dataEnv,
    ym: resolvedFilters.periodYm,
    smartRole,
    baseRole,
    roleLabel: roleLabels[smartRole] || roleLabels[DASHBOARD_SMART_ROLES.SALES],
    isRolePreview,
    canSwitchRoleView,
    canEditKpi,
    actorSummary,
    attentionPoints,
    branchProfitBreakdown,
    salesTodo,
    orderBreakdown,
    periodCashflow: canonical.periodCashflow,
    meta: dashboardMeta,
    filters: {
      period: resolvedFilters.period,
      periodYm: resolvedFilters.periodYm,
      dateFrom: resolvedFilters.dateFrom,
      dateTo: resolvedFilters.dateTo,
      branch: resolvedFilters.branch,
      fundAccountGroup: resolvedFilters.fundAccountGroup,
      chartGranularity: resolvedFilters.chartGranularity,
      chartPeriods: resolvedFilters.chartPeriods
    },
    kpis: {
      revenueVnd: canonical.revenueVnd,
      costVnd: canonical.costVnd,
      orderCostVnd: canonical.orderCostVnd,
      operatingExpenseVnd: canonical.operatingExpenseVnd,
      profitVnd: canonical.profitVnd,
      orderProfitVnd: canonical.orderProfitVnd,
      actualReceivedVnd: canonical.actualReceivedVnd,
      actualPaidVnd: canonical.actualPaidVnd,
      netCashFlowVnd: canonical.netCashFlowVnd,
      remainingReceivableVnd: canonical.businessDebt?.customerReceivableVnd || 0,
      unreconciledCount,
      supplierFundBalanceVnd: supplierFundTotalBalanceVnd,
      supplierVoucherAvailableCount: availableVoucherCount,
      ordersCount: canonical.ordersCount,
      incompleteNetOrdersCount: canonical.incompleteNetOrdersCount,
      cancelledExcludedCount: canonical.cancelledExcludedCount,
      kpiTargetVnd: overallKpiStatus.hasKpi ? overallKpiTargetVnd : null,
      kpiAchievedVnd: overallKpiAchievedVnd,
      kpiPercent: overallKpiStatus.percent,
      kpiStatusLabel: overallKpiStatus.label
    },
    reconcileSummary: isSalesSmartView ? null : { unreconciledCount },
    supplierFundSummary: isSalesSmartView ? null : { totalBalanceVnd: supplierFundTotalBalanceVnd, availableVoucherCount },
    debtScopeNote: smartDebtScopeNote,
    canToggleTestData,
    includeTestData: smartIncludeTestData,
    testDataMode: smartTestDataMode,
    testDataRecords: smartTestDataRecords,
    businessDebt: canonical.businessDebt,
    directorDebtRow,
    multiPeriodSeries,
    chartConfig: {
      granularity: resolvedFilters.chartGranularity,
      periods: resolvedFilters.chartPeriods,
      maxPeriods: resolvedFilters.maxChartPeriods,
      hasNegativeProfit: multiPeriodSeries.some((p) => Number(p.profitVnd) < 0 || Number(p.orderProfitVnd) < 0)
    },
    kpiSummary: {
      periodYm: resolvedFilters.periodYm,
      source: OPS_COLLECTIONS.KPI_TARGETS,
      singleEntryWebOnly: true,
      missingKpiLabel: 'Chưa giao KPI',
      totalTargetVnd: overallKpiStatus.hasKpi ? overallKpiTargetVnd : null,
      totalAchievedVnd: overallKpiAchievedVnd,
      overallPercent: overallKpiStatus.percent,
      overallStatusLabel: overallKpiStatus.label,
      assignedStaffCount,
      unassignedStaffCount
    },
    staffKpiRows,
    drilldowns
  };
}

async function handleSmartDashboard(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : Date.now();
  const baseRole = resolveSmartDashboardRole(actor);
  const canSwitch = Boolean(
    baseRole === DASHBOARD_SMART_ROLES.FOUNDER
    || actor?.isSuperAdmin === true
    || actor?.isFounderViewer === true
    || actor?.isFounder === true
  );
  const reqRole = String(body?.roleView || '').trim().toLowerCase();
  const effectiveRole = (canSwitch && ['founder', 'accountant', 'sales'].includes(reqRole))
    ? reqRole
    : baseRole;
  const isSalesView = effectiveRole === DASHBOARD_SMART_ROLES.SALES;

  const resolvedFilters = resolveSmartDashboardFilters(body?.filters || body, nowMs);
  const kpiDocId = cleanOpsDocId(`${targetEnv}_${resolvedFilters.periodYm}`, 48);
  const directorMetaDocId = cleanOpsDocId(`director_debt_meta_${targetEnv}`, 64);

  const [
    orderRows,
    voucherRows,
    kpiSnap,
    staffRows,
    fundLedgerRows,
    directorMetaSnap,
    supplierCommitRows
  ] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher, 4, 300),
    isSalesView
      ? Promise.resolve([])
      : listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher, 4, 300),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.KPI_TARGETS, kpiDocId, fetcher).catch(() => null),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => []),
    isSalesView
      ? Promise.resolve([])
      : listCollectionBounded(env, saToken, OPS_COLLECTIONS.FUND_LEDGERS, fetcher, 3, 300).catch(() => []),
    isSalesView
      ? Promise.resolve(null)
      : fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, directorMetaDocId, fetcher).catch(() => null),
    isSalesView
      ? Promise.resolve([])
      : listCollectionBounded(env, saToken, OPS_COLLECTIONS.SUPPLIER_COMMITS, fetcher, 3, 300).catch(() => [])
  ]);

  const envOrders = [];
  let hasAnyPartial = false;
  for (const row of orderRows) {
    const d = row?.data || {};
    const orderCode = String(d.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    if (String(d.status || '').trim().toLowerCase() === 'partially_cancelled') hasAnyPartial = true;
    envOrders.push({ ...d, orderCode, dataEnv: recEnv });
  }

  const envVouchers = [];
  for (const row of voucherRows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    envVouchers.push({ voucherNo: d.voucherNo || row.id, ...d, dataEnv: recEnv });
  }

  const envFundLedgers = [];
  for (const row of fundLedgerRows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    envFundLedgers.push({ ledgerEntryId: d.ledgerEntryId || row.id, ...d, dataEnv: recEnv });
  }

  const envSupplierCommits = [];
  for (const row of supplierCommitRows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    envSupplierCommits.push({ voucherKey: d.voucherKey || row.id, ...d, dataEnv: recEnv });
  }

  const smartSuspectOrders = envOrders.filter(isSuspectStaleZeroNetOrder);
  const itemsByOrder = hasAnyPartial
    ? collectItemsByOrder(await listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, fetcher, 3, 300).catch(() => []))
    : (smartSuspectOrders.length > 0
      ? await batchLoadReportItemsForOrders(env, saToken, smartSuspectOrders, fetcher)
      : null);

  const smartFiltersMerged = body?.filters
    ? {
      ...body.filters,
      ...(body.includeTestData !== undefined ? { includeTestData: body.includeTestData } : {}),
      ...(body.testDataMode !== undefined ? { testDataMode: body.testDataMode } : {})
    }
    : body;

  const payload = buildSmartDashboardPayload({
    actor,
    roleView: body?.roleView || '',
    filters: smartFiltersMerged,
    orders: envOrders,
    vouchers: envVouchers,
    fundLedgers: envFundLedgers,
    supplierCommits: envSupplierCommits,
    directorMeta: directorMetaSnap?.data || null,
    kpiTargets: kpiSnap?.data || {},
    staffProfiles: staffRows,
    itemsByOrder,
    meta: {
      truncatedOrders: orderRows.length >= 1200,
      truncatedVouchers: voucherRows.length >= 1200,
      fetchedOrdersCount: orderRows.length,
      fetchedVouchersCount: voucherRows.length
    },
    dataEnv: targetEnv,
    nowMs
  });

  return jsonResponse(payload, 200, corsHeaders);
}

async function handleAccounting3RoleSummary(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const subrole = resolveAccountingSubrole(actor);
  const staffRoleLower = String(actor?.staffRole || actor?.role || '').trim().toLowerCase();
  const isFounderOrSuperAdmin = Boolean(
    actor?.isSuperAdmin === true
    || actor?.isFounderViewer === true
    || actor?.isFounder === true
    || staffRoleLower === 'founder'
  );
  if (!isFounderOrSuperAdmin && !subrole) {
    return jsonResponse(
      {
        ok: false,
        error: 'ACCOUNTING_SUMMARY_FORBIDDEN',
        message: 'Chỉ Founder, SuperAdmin và 3 vai trò Kế toán mới được xem báo cáo quản trị 3 tầng.'
      },
      403,
      corsHeaders
    );
  }

  const viewTier = subrole === ACCOUNTING_SUBROLES.TAX
    ? 'tax_vat_only'
    : (subrole === ACCOUNTING_SUBROLES.PAYMENT ? 'payment_unc_only' : 'general_management');

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const period = parsePeriodFilter(body);

  const [orderRows, voucherRows, invoiceRows] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher, 4, 300),
    viewTier === 'tax_vat_only'
      ? Promise.resolve([])
      : listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher, 4, 300),
    viewTier === 'payment_unc_only'
      ? Promise.resolve([])
      : listCollectionBounded(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher, 3, 300).catch(() => [])
  ]);

  const branchOrderMap = new Map();
  const makeUnitBucket = (meta) => {
    const base = {
      branchCode: meta.code,
      label: meta.label,
      isHq: meta.code === 'HQ',
      ordersCount: 0,
      totalReceivable: 0,
      actualReceived: 0
    };
    if (viewTier === 'tax_vat_only') {
      return {
        ...base,
        vatIssuedCount: 0,
        vatPendingCount: 0,
        vatTotalAmount: 0,
        companyBankPaidNeedsVatCount: 0
      };
    }
    if (viewTier === 'payment_unc_only') {
      return {
        ...base,
        totalPayable: 0,
        actualPaid: 0,
        remainingPayable: 0,
        paymentPendingCount: 0,
        paymentTransferredCount: 0,
        unsettledAdvancesCount: 0
      };
    }
    return {
      ...base,
      totalNet: 0,
      orderProfit: 0,
      totalPayable: 0,
      actualPaid: 0,
      remainingPayable: 0,
      cashInVnd: 0,
      cashOutVnd: 0,
      netCashFlowVnd: 0,
      vatIssuedCount: 0,
      vatPendingCount: 0
    };
  };

  const unitsByCode = {};
  for (const meta of CANONICAL_BRANCH_META) {
    unitsByCode[meta.code] = makeUnitBucket(meta);
  }

  const resolveUnitCode = (rawBranch) => {
    const code = formatCanonicalBranchCode(rawBranch || '');
    return unitsByCode[code] ? code : 'HQ';
  };

  // Index invoice requests by orderCode for tax_vat_only & general_management
  const issuedInvoiceOrders = new Set();
  const pendingInvoiceOrders = new Set();
  const invoiceAmountByOrder = new Map();
  if (viewTier !== 'payment_unc_only') {
    for (const row of invoiceRows) {
      const inv = row?.data || {};
      if ((inv.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      if (inv.isDeleted === true) continue;
      const oc = String(inv.orderCode || '').trim().toUpperCase();
      const st = String(inv.status || '').trim().toLowerCase();
      if (!oc) continue;
      if (st === 'issued') {
        issuedInvoiceOrders.add(oc);
        const amt = Math.max(0, Math.round(Number(inv.totalAmount ?? inv.amount) || 0));
        invoiceAmountByOrder.set(oc, (invoiceAmountByOrder.get(oc) || 0) + amt);
      } else if (st !== 'rejected' && st !== 'cancelled' && st !== 'voided') {
        pendingInvoiceOrders.add(oc);
      }
    }
  }

  // 7-group breakdown strictly for general_management (Founder & NV005 ONLY)
  const sevenGroupsMap = new Map();
  const catToGroupId = new Map();
  if (viewTier === 'general_management') {
    for (const g of REPORT_2027_7GROUPS_5COLS_SPEC.groups) {
      sevenGroupsMap.set(g.id, {
        id: g.id,
        order: g.order,
        label: g.label,
        byUnit: { HQ: 0, VPĐN: 0, VPHN: 0, VPPT: 0, ONLINE: 0, TOTAL: 0 }
      });
      for (const cid of g.categoryIds) {
        catToGroupId.set(cid, g.id);
      }
    }
  }

  // Aggregate active orders
  for (const row of orderRows) {
    const d = row?.data || {};
    const orderCode = String(d.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    if ((d.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (isOrderExcludedFromReporting(d)) continue;
    const refDate = toVnIsoDate(d.checkIn || d.bookedDate || d.createdAt || '');
    if (!matchesPeriod(refDate, period)) continue;

    const unitCode = resolveUnitCode(d.branchCode || d.branch || '');
    branchOrderMap.set(orderCode, unitCode);
    const bucket = unitsByCode[unitCode];

    const tr = Math.max(0, Math.round(Number(d.totalReceivable) || 0));
    const ar = Math.max(0, Math.round(Number(d.actualReceived) || 0));
    bucket.ordersCount += 1;
    bucket.totalReceivable += tr;
    bucket.actualReceived += ar;

    if (viewTier === 'tax_vat_only') {
      if (issuedInvoiceOrders.has(orderCode)) {
        bucket.vatIssuedCount += 1;
        bucket.vatTotalAmount += invoiceAmountByOrder.get(orderCode) || tr;
      } else if (pendingInvoiceOrders.has(orderCode) || d.vatRequired === true || d.needsVat === true) {
        bucket.vatPendingCount += 1;
      }
      const isCompanyBankPaid = ar > 0 && (d.hasCompanyBankReceipt === true || resolveReportAccountGroupKey(d) === 'COMPANY_BANK');
      if (isCompanyBankPaid && !issuedInvoiceOrders.has(orderCode)) {
        bucket.companyBankPaidNeedsVatCount += 1;
      }
    } else if (viewTier === 'payment_unc_only') {
      const tp = Math.max(0, Math.round(Number(d.totalPayable ?? d.totalNet) || 0));
      const ap = Math.max(0, Math.round(Number(d.actualPaid) || 0));
      bucket.totalPayable += tp;
      bucket.actualPaid += ap;
      bucket.remainingPayable += Math.max(0, tp - ap);
    } else {
      const tn = Math.max(0, Math.round(Number(d.totalNet ?? d.totalPayable) || 0));
      const tp = Math.max(0, Math.round(Number(d.totalPayable ?? d.totalNet) || 0));
      const ap = Math.max(0, Math.round(Number(d.actualPaid) || 0));
      const gp = (Number(d.netMissingCount || 0) === 0 && d.orderProfit !== null && d.orderProfit !== undefined)
        ? Math.round(Number(d.orderProfit) || 0)
        : 0;
      bucket.totalNet += tn;
      bucket.orderProfit += gp;
      bucket.totalPayable += tp;
      bucket.actualPaid += ap;
      bucket.remainingPayable += Math.max(0, tp - ap);
      if (issuedInvoiceOrders.has(orderCode)) bucket.vatIssuedCount += 1;
      else if (pendingInvoiceOrders.has(orderCode) || d.vatRequired === true || d.needsVat === true) bucket.vatPendingCount += 1;

      const revGrp = sevenGroupsMap.get('REVENUE_AND_GROSS_PROFIT');
      if (revGrp) {
        revGrp.byUnit[unitCode] = (revGrp.byUnit[unitCode] || 0) + gp;
        revGrp.byUnit.TOTAL += gp;
      }
    }
  }

  // Aggregate vouchers for payment_unc_only & general_management
  if (viewTier !== 'tax_vat_only') {
    for (const row of voucherRows) {
      const v = { voucherId: row.id, ...(row?.data || {}) };
      if ((v.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      if (v.isDeleted === true || v.status === 'voided' || v.status === 'cancelled' || v.isCancelled === true) continue;
      if (isFundTransferVoucher(v) || isPendingReceiptVoucher(v)) continue;

      const oc = String(v.orderCode || '').trim().toUpperCase();
      const unitCode = (oc && branchOrderMap.has(oc))
        ? branchOrderMap.get(oc)
        : resolveUnitCode(v.branchOffice || v.branchCode || v.branch || '');
      const bucket = unitsByCode[unitCode];

      if (viewTier === 'payment_unc_only') {
        const refDate = toVnIsoDate(v.voucherDate || v.transferredAt || v.createdAt || '');
        if (!matchesPeriod(refDate, period)) continue;
        const st = String(v.paymentStatus || v.status || '').trim().toLowerCase();
        const kind = String(v.recordType || v.kind || '').trim().toLowerCase();
        const cat = String(v.category30 || v.businessCategory || '').trim().toUpperCase();
        if (kind === 'advance_request' || kind === 'advance' || cat === 'TAM_UNG') {
          if (st !== 'settled' && st !== 'closed' && st !== 'rejected' && v.settled !== true) {
            bucket.unsettledAdvancesCount += 1;
          }
        } else if (st === 'transferred' || st === 'transferred_waiting_statement') {
          bucket.paymentTransferredCount += 1;
        } else if (st === 'pending' || st === 'approved' || st === 'waiting_transfer' || st === 'approved_pending_transfer') {
          bucket.paymentPendingCount += 1;
        }
      } else {
        const vt = normalizeVoucherType(v.voucherType);
        let amt = 0;
        if (vt === VOUCHER_TYPES.PAYMENT) {
          if (!isVerifiedBankCashVoucher(v)) continue;
          const pcEvents = resolveVerifiedPaymentOutflowEvents(v, { allowTestData: false });
          amt = pcEvents
            .filter((ev) => matchesPeriod(ev.statementDate, period))
            .reduce((s, ev) => s + ev.amountVnd, 0);
        } else if (vt === VOUCHER_TYPES.RECEIPT) {
          if (!isVerifiedCashVoucher(v)) continue;
          const refDate = toVnIsoDate(resolveStatementTxDateIso(v) || v.voucherDate || v.createdAt || '');
          if (!matchesPeriod(refDate, period)) continue;
          amt = Math.max(0, Math.round(Number(v.amount) || 0));
        } else {
          const refDate = toVnIsoDate(v.voucherDate || v.createdAt || '');
          if (!matchesPeriod(refDate, period)) continue;
          amt = Math.max(0, Math.round(Number(v.amount) || 0));
        }
        if (amt <= 0) continue;
        if (vt === VOUCHER_TYPES.RECEIPT) {
          bucket.cashInVnd += amt;
        } else if (vt === VOUCHER_TYPES.PAYMENT) {
          bucket.cashOutVnd += amt;
        }
        bucket.netCashFlowVnd = bucket.cashInVnd - bucket.cashOutVnd;

        const cat30Id = resolveCategory30IdForReport(v);
        if (cat30Id && cat30Id !== 'QUY_DU_PHONG') {
          const targetGrpId = catToGroupId.get(cat30Id);
          const grp = targetGrpId ? sevenGroupsMap.get(targetGrpId) : null;
          if (grp && targetGrpId !== 'REVENUE_AND_GROSS_PROFIT') {
            grp.byUnit[unitCode] = (grp.byUnit[unitCode] || 0) + amt;
            grp.byUnit.TOTAL += amt;
          }
        }
      }
    }
  }

  const hq = unitsByCode.HQ;
  const branches = ['VPĐN', 'VPHN', 'VPPT', 'ONLINE'].map((code) => unitsByCode[code]);
  const allUnits = [hq, ...branches];

  const sumField = (key) => allUnits.reduce((s, u) => s + (Number(u[key]) || 0), 0);
  let totals;
  if (viewTier === 'tax_vat_only') {
    totals = {
      ordersCount: sumField('ordersCount'),
      totalReceivable: sumField('totalReceivable'),
      actualReceived: sumField('actualReceived'),
      vatIssuedCount: sumField('vatIssuedCount'),
      vatPendingCount: sumField('vatPendingCount'),
      vatTotalAmount: sumField('vatTotalAmount'),
      companyBankPaidNeedsVatCount: sumField('companyBankPaidNeedsVatCount')
    };
  } else if (viewTier === 'payment_unc_only') {
    totals = {
      ordersCount: sumField('ordersCount'),
      totalReceivable: sumField('totalReceivable'),
      actualReceived: sumField('actualReceived'),
      totalPayable: sumField('totalPayable'),
      actualPaid: sumField('actualPaid'),
      remainingPayable: sumField('remainingPayable'),
      paymentPendingCount: sumField('paymentPendingCount'),
      paymentTransferredCount: sumField('paymentTransferredCount'),
      unsettledAdvancesCount: sumField('unsettledAdvancesCount')
    };
  } else {
    totals = {
      ordersCount: sumField('ordersCount'),
      totalReceivable: sumField('totalReceivable'),
      actualReceived: sumField('actualReceived'),
      totalNet: sumField('totalNet'),
      orderProfit: sumField('orderProfit'),
      totalPayable: sumField('totalPayable'),
      actualPaid: sumField('actualPaid'),
      remainingPayable: sumField('remainingPayable'),
      cashInVnd: sumField('cashInVnd'),
      cashOutVnd: sumField('cashOutVnd'),
      netCashFlowVnd: sumField('cashInVnd') - sumField('cashOutVnd'),
      vatIssuedCount: sumField('vatIssuedCount'),
      vatPendingCount: sumField('vatPendingCount')
    };
  }

  const responsePayload = {
    ok: true,
    dataEnv: targetEnv,
    period,
    viewTier,
    accountingSubrole: subrole || (isFounderOrSuperAdmin ? 'founder_or_admin' : ''),
    hq,
    branches,
    byBranch: unitsByCode,
    totals
  };

  if (viewTier === 'general_management') {
    responsePayload.cashflow = {
      totalInVnd: totals.cashInVnd,
      totalOutVnd: totals.cashOutVnd,
      netCashFlowVnd: totals.netCashFlowVnd
    };
    responsePayload.sevenGroups = Array.from(sevenGroupsMap.values());
  }

  return jsonResponse(responsePayload, 200, corsHeaders);
}

/* ==================== v6.9.6 ROLE-GATED 5-ROLE DASHBOARD (T23-M01 + [1.1] + [1.2]) ==================== */

const V696_MAX_SUBREQUESTS = 25;

const V696_BRANCH_UNITS_5 = Object.freeze([
  Object.freeze({ branchCode: 'HQ', label: 'Trụ sở' }),
  Object.freeze({ branchCode: 'VPHN', label: 'Hà Nội' }),
  Object.freeze({ branchCode: 'VPĐN', label: 'Đà Nẵng' }),
  Object.freeze({ branchCode: 'VPPT', label: 'Phú Thọ' }),
  Object.freeze({ branchCode: 'ONLINE', label: 'Online' })
]);

const V696_ROLE_LABELS = Object.freeze({
  founder: 'Founder / Điều hành',
  manager: 'Quản lý chi nhánh',
  accountant_tax: 'Kế toán Thuế / Hóa đơn VAT',
  accountant_general: 'Kế toán Tổng hợp',
  accountant_payment: 'Kế toán Thanh toán / UNC',
  sales: 'Sales cá nhân'
});

const V696_TAX_FORBIDDEN_KEYS = new Set([
  'totalNet', 'netCost', 'unitNet', 'netPrice', 'netPriceVnd', 'netTotal', 'netTotalVnd', 'netAmount', 'netMissingCount',
  'projectedProfit', 'realizedProfit', 'orderProfit', 'profit', 'profitVnd', 'grossProfit', 'accountingGrossProfit',
  'operatingExpense', 'operatingExpenseVnd', 'operatingExpenseTotal', 'realizedProfitAfterOpEx',
  'commission', 'salesCommission', 'salesCommissionAmount', 'commissionAmount', 'commissionRatePct',
  'directorDebt', 'directorDebtRow', 'hasDirectorDebtBook',
  'topSales', 'topSalesSort', 'kpiRank', 'kpiTargetVnd',
  'totalPayable', 'actualPaid', 'remainingPayable',
  'supplierFunds', 'fundSources', 'cashflow', 'netCashFlow', 'reserveFunds'
]);

const V696_PAYMENT_FORBIDDEN_KEYS = new Set([
  'projectedProfit', 'realizedProfit', 'orderProfit', 'profit', 'profitVnd', 'grossProfit', 'accountingGrossProfit',
  'operatingExpense', 'operatingExpenseVnd', 'operatingExpenseTotal', 'realizedProfitAfterOpEx',
  'commission', 'salesCommission', 'salesCommissionAmount', 'commissionAmount', 'commissionRatePct',
  'directorDebt', 'directorDebtRow', 'hasDirectorDebtBook',
  'topSales', 'topSalesSort', 'kpiRank', 'kpiTargetVnd',
  'totalNet', 'netCost', 'unitNet', 'netPrice', 'netTotal'
]);

const V696_SALES_FORBIDDEN_KEYS = new Set([
  'topSales', 'topSalesSort', 'staffKpiRows', 'peerSales',
  'directorDebt', 'directorDebtRow', 'hasDirectorDebtBook',
  'operatingExpense', 'operatingExpenseVnd', 'realizedProfitAfterOpEx',
  'supplierPayable', 'totalPayable', 'actualPaid', 'remainingPayable',
  'supplierFunds', 'fundSources', 'branchNetProfits'
]);

function deepStripKeysV696(value, forbiddenSet) {
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => deepStripKeysV696(item, forbiddenSet));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (forbiddenSet.has(k)) continue;
    out[k] = (v && typeof v === 'object') ? deepStripKeysV696(v, forbiddenSet) : v;
  }
  return out;
}

export function resolveRoleDashboardV696RoleKey(actor = null) {
  if (!actor || typeof actor !== 'object') return 'sales';
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona) {
    if (persona === 'founder' || persona === 'ceo') return 'founder';
    if (persona === 'manager') return 'manager';
    if (persona === 'accountant_tax') return 'accountant_tax';
    if (persona === 'accountant_payment') return 'accountant_payment';
    if (persona === 'accountant' || persona === 'accountant_general') return 'accountant_general';
    return 'sales';
  }
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.TAX) return 'accountant_tax';
  if (subrole === ACCOUNTING_SUBROLES.PAYMENT) return 'accountant_payment';
  if (subrole === ACCOUNTING_SUBROLES.GENERAL) return 'accountant_general';
  if (
    actor.canManageVatInvoice === true
    && actor.permissions?.col_AS !== true
    && !actor.isSuperAdmin
    && !actor.isFounderViewer
    && !actor.isFounder
    && !actor.isGeneralAccountant
    && !actor.isStrictAccountant
    && !actor.isAccountant
  ) {
    return 'accountant_tax';
  }

  const staffId = String(actor.staffId || '').trim().toUpperCase();
  const email = String(actor.email || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  // T29-M02: Verified CEO Phạm Quang Huy (NV002) gets Founder-layout dashboard ONLY (no CRM/accounting mutation grants)
  if (
    actor.isCeo === true
    || staffId === CEO_STAFF_ID
    || (email && email === CEO_EMAIL)
  ) {
    return 'founder';
  }
  if (
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || role === 'founder'
    || role === 'super_admin'
    || role === 'admin'
    || role === 'director'
  ) {
    return 'founder';
  }
  if (
    actor.isManager === true
    || role === 'manager'
    || role === 'ops_manager'
    || role === 'agm'
    || role === 'team_lead'
    || role === 'branch_manager'
  ) {
    return 'manager';
  }
  if (actor.isAccountant === true || actor.isGeneralAccountant === true || actor.isStrictAccountant === true) {
    return 'accountant_general';
  }
  return 'sales';
}

function normalizeV696FundSourceFilter(raw) {
  const s = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  if (!s || s === 'ALL' || s === 'TAT_CA') return '';
  if (s === 'COMPANY_BANK' || s === 'COMPANY_ACCOUNT' || s === 'COMPANY' || s === 'TK_CONG_TY') return 'COMPANY_BANK';
  if (s === 'PL_BANK' || s === 'PL_ACCOUNT' || s === 'PL' || s === 'TK_PL') return 'PL_ACCOUNT';
  if (s === 'NTS_BANK' || s === 'NTS_ACCOUNT' || s === 'NTS' || s === 'TK_NTS') return 'NTS_ACCOUNT';
  if (s === 'SUPPLIER_FUND_OFFSET' || s === 'SUPPLIER_OFFSET' || s === 'OFFSET' || s === 'QUY_NCC') return OPS_SUPPLIER_FUND_OFFSET_GROUP.key;
  if (s === 'OTHER_BANK' || s === 'OTHER_SOURCE' || s === 'OTHER' || s === 'CASH' || s === 'TIEN_MAT') return 'OTHER_SOURCE';
  return '';
}

function normalizeV696DateMode(raw, roleKey) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'booked_date' || s === 'booking_date' || s === 'booked') return 'booked_date';
  if (s === 'check_in' || s === 'checkin' || s === 'departure' || s === 'service_date') return 'check_in';
  if (s === 'invoice_period' || s === 'vat_period' || s === 'invoice_date') return 'invoice_period';
  if (s === 'payment_due' || s === 'due_date' || s === 'cod_due') return 'payment_due';
  if (roleKey === 'accountant_tax') return 'invoice_period';
  if (roleKey === 'accountant_payment') return 'payment_due';
  return 'booked_date';
}

export function resolveRoleDashboardV696Filters(body = {}, roleKey = 'sales', actor = {}, nowMs = Date.now()) {
  const f = (body?.filters && typeof body.filters === 'object') ? { ...body.filters, ...body } : (body || {});
  const vnNow = getVnDateParts(nowMs);
  const dateMode = normalizeV696DateMode(f.dateMode, roleKey);
  const rawPeriod = String(f.period || f.periodMode || '').trim().toLowerCase();
  const explicitYmRaw = String(f.ym || f.periodYm || f.month || '').trim();
  const explicitYm = /^\d{4}-(0[1-9]|1[0-2])$/.test(explicitYmRaw) ? explicitYmRaw : '';
  let dateFrom = normalizeIsoDate(f.dateFrom || f.fromIso || f.fromDate || '');
  let dateTo = normalizeIsoDate(f.dateTo || f.toIso || f.toDate || '');

  let period = rawPeriod || (dateFrom && dateTo ? 'custom' : 'this_month');
  let ym = explicitYm || vnNow.ym;

  if (period === 'custom' && dateFrom && dateTo) {
    if (dateFrom > dateTo) {
      const tmp = dateFrom;
      dateFrom = dateTo;
      dateTo = tmp;
    }
    ym = explicitYm || dateTo.slice(0, 7);
  } else if (period === 'all') {
    dateFrom = '';
    dateTo = '';
  } else if (period === 'last_month') {
    const baseY = explicitYm ? Number(explicitYm.slice(0, 4)) : vnNow.yyyy;
    const baseM = explicitYm ? Number(explicitYm.slice(5, 7)) : Number(vnNow.mm);
    const prev = shiftMonthYm(baseY, baseM, -1);
    ym = prev.ym;
    dateFrom = `${prev.ym}-01`;
    dateTo = lastDayOfMonthIso(prev.yyyy, prev.mm);
  } else if (period === 'this_year') {
    const targetYear = explicitYm ? Number(explicitYm.slice(0, 4)) : vnNow.yyyy;
    dateFrom = `${targetYear}-01-01`;
    dateTo = `${targetYear}-12-31`;
  } else {
    period = 'this_month';
    const targetYm = explicitYm || vnNow.ym;
    const y = Number(targetYm.slice(0, 4));
    const m = Number(targetYm.slice(5, 7));
    ym = targetYm;
    dateFrom = `${targetYm}-01`;
    dateTo = lastDayOfMonthIso(y, m);
  }

  const calYmRaw = String(f.calendarYm || '').trim();
  const calendarYm = /^\d{4}-(0[1-9]|1[0-2])$/.test(calYmRaw) ? calYmRaw : ym;

  const actorBranchCode = formatCanonicalBranchCode(actor?.branchCode || actor?.branch || '');
  const rawBranch = String(f.branch || f.branchCode || '').trim();
  const reqBranch = (rawBranch.toLowerCase() === 'all' || rawBranch === '')
    ? ''
    : formatCanonicalBranchCode(rawBranch);
  const branch = roleKey === 'manager'
    ? actorBranchCode
    : (roleKey === 'sales' ? '' : reqBranch);

  const fundSource = normalizeV696FundSourceFilter(f.fundSource || f.fundAccountGroup || f.accountGroup || '');
  const rawStatus = String(f.status || '').trim().toLowerCase();
  const status = (!rawStatus || rawStatus === 'all') ? '' : rawStatus;

  const rawTopSalesSort = String(f.topSalesSort || 'expected_profit').trim().toLowerCase();
  let topSalesSort = 'expected_profit';
  if (rawTopSalesSort === 'revenue' || rawTopSalesSort === 'doanh_thu') {
    topSalesSort = 'revenue';
  } else if (
    rawTopSalesSort === 'actual_profit'
    || rawTopSalesSort === 'actualprofit'
    || rawTopSalesSort === 'realized_profit'
    || rawTopSalesSort === 'realizedprofit'
    || rawTopSalesSort === 'lai_thuc_te'
  ) {
    topSalesSort = 'actual_profit';
  } else {
    topSalesSort = 'expected_profit';
  }

  const rawTopCustomersSort = String(f.topCustomersSort || 'orderCount').trim().toLowerCase();
  const topCustomersSort = (rawTopCustomersSort === 'revenue' || rawTopCustomersSort === 'doanh_thu')
    ? 'revenue'
    : 'orderCount';

  return {
    dateMode,
    period,
    ym,
    calendarYm,
    targetYear: Number(ym.slice(0, 4)) || vnNow.yyyy,
    dateFrom,
    dateTo,
    branch,
    fundSource,
    status,
    topSalesSort,
    topCustomersSort
  };
}

function normalizeV696IndexOrderEntry(entryKey, rawVal) {
  let rawObj = null;
  if (typeof rawVal === 'string') {
    try { rawObj = JSON.parse(rawVal); } catch { rawObj = null; }
  } else if (rawVal && typeof rawVal === 'object') {
    rawObj = rawVal;
  }
  if (!rawObj || typeof rawObj !== 'object') return null;

  const decoded = rawObj.c ? decodeOrderIndexEntry(rawObj) : null;
  if (decoded) {
    const hasExplicitNet = rawObj.totalNet !== undefined && rawObj.totalNet !== null && String(rawObj.totalNet).trim() !== '';
    const tp = Math.max(0, Math.round(Number(decoded.totalPayable) || 0));
    const totalNet = hasExplicitNet ? Math.max(0, Math.round(Number(rawObj.totalNet) || 0)) : tp;
    const maskHasCompany = (Number(decoded.confirmedAccountMask) & 1) !== 0;
    const explicitFund = rawObj.fundAccountGroup || rawObj.accountGroup || '';
    const derivedFund = explicitFund
      ? resolveReportAccountGroupKey(rawObj)
      : (maskHasCompany ? 'COMPANY_BANK' : '');
    return {
      ...decoded,
      totalNet,
      totalPayable: tp || totalNet,
      orderProfit: rawObj.orderProfit !== undefined ? rawObj.orderProfit : undefined,
      netStatus: rawObj.netStatus || '',
      pricingStatus: rawObj.pricingStatus || '',
      customerRefundPaid: Math.max(0, Math.round(Number(rawObj.customerRefundPaid) || 0)),
      creditOffsetVnd: Math.max(0, Math.round(Number(rawObj.creditOffsetVnd) || 0)),
      dueDate: normalizeIsoDate(
        rawObj.codDueDate
        || rawObj.paymentDueDate
        || rawObj.supplierPaymentDeadline
        || rawObj.paymentDeadline
        || rawObj.depositDeadline
        || rawObj.dueDate
        || ''
      ),
      supplierName: sanitizeOpsText(rawObj.supplierName || decoded.primaryServiceName || '', 160),
      customerName: sanitizeOpsText(rawObj.customerName || rawObj.agencyName || decoded.ctvName || decoded.guestRepName || '', 120),
      needsVat: rawObj.needsVat === true || rawObj.vatRequired === true || rawObj.needsInvoice === true,
      hasCompanyBankReceipt: rawObj.hasCompanyBankReceipt === true || maskHasCompany,
      fundAccountGroup: derivedFund
    };
  }

  const orderCode = String(rawObj.orderCode || entryKey || '').trim().toUpperCase();
  if (!orderCode) return null;
  const tr = Math.max(0, Math.round(Number(rawObj.totalReceivable ?? rawObj.revenueVnd ?? 0) || 0));
  const ar = Math.max(0, Math.round(Number(rawObj.actualReceived) || 0));
  const rawNet = rawObj.totalNet ?? rawObj.totalPayable;
  const hasExplicitNet = rawNet !== undefined && rawNet !== null && String(rawNet).trim() !== '';
  const tn = hasExplicitNet ? Math.max(0, Math.round(Number(rawNet) || 0)) : 0;
  const tp = Math.max(0, Math.round(Number(rawObj.totalPayable ?? tn) || 0));
  const ap = Math.max(0, Math.round(Number(rawObj.actualPaid) || 0));
  const maskHasCompany = (Number(rawObj.confirmedAccountMask) & 1) !== 0;
  const explicitFund = rawObj.fundAccountGroup || rawObj.accountGroup || '';
  const derivedFund = explicitFund
    ? resolveReportAccountGroupKey(rawObj)
    : (maskHasCompany ? 'COMPANY_BANK' : '');
  const st = String(rawObj.status || OPS_ITEM_STATUSES.DRAFT_UNSENT).trim().toLowerCase();
  const ci = normalizeIsoDate(rawObj.checkIn || '');
  return {
    ...rawObj,
    orderCode,
    status: st,
    isDeleted: rawObj.isDeleted === true || st === 'deleted',
    branchCode: formatCanonicalBranchCode(rawObj.branchCode || rawObj.branch || ''),
    salesEmail: String(rawObj.salesEmail || rawObj.createdByEmail || rawObj.createdBy || '').trim().toLowerCase(),
    salesName: sanitizeOpsText(rawObj.salesName || '', 80),
    salesStaffId: sanitizeOpsText(rawObj.salesStaffId || '', 24).toUpperCase(),
    guestRepName: sanitizeOpsText(rawObj.guestRepName || '', 120),
    ctvName: sanitizeOpsText(rawObj.ctvName || '', 120),
    customerName: sanitizeOpsText(rawObj.customerName || rawObj.agencyName || rawObj.ctvName || rawObj.guestRepName || '', 120),
    supplierName: sanitizeOpsText(rawObj.supplierName || rawObj.primaryServiceName || '', 160),
    primaryServiceName: sanitizeOpsText(rawObj.primaryServiceName || rawObj.supplierName || '', 120),
    primarySupplierCode: sanitizeOpsText(rawObj.primarySupplierCode || rawObj.supplierCode || '', 24).toUpperCase(),
    primarySupplierCodeRef: sanitizeOpsText(rawObj.primarySupplierCodeRef || '', 32),
    bookedDate: toVnIsoDate(rawObj.bookedDate || rawObj.orderDate || rawObj.createdAt || ''),
    checkIn: ci,
    checkOut: normalizeIsoDate(rawObj.checkOut || ''),
    activeHotelCheckIns: Array.isArray(rawObj.activeHotelCheckIns) && rawObj.activeHotelCheckIns.length
      ? rawObj.activeHotelCheckIns
      : (ci ? [ci] : []),
    dueDate: normalizeIsoDate(
      rawObj.codDueDate
      || rawObj.paymentDueDate
      || rawObj.supplierPaymentDeadline
      || rawObj.paymentDeadline
      || rawObj.depositDeadline
      || rawObj.dueDate
      || ''
    ),
    totalReceivable: tr,
    actualReceived: ar,
    customerRefundPaid: Math.max(0, Math.round(Number(rawObj.customerRefundPaid) || 0)),
    remainingReceivable: Math.max(0, tr - ar),
    totalNet: tn,
    totalPayable: tp,
    actualPaid: ap,
    creditOffsetVnd: Math.max(0, Math.round(Number(rawObj.creditOffsetVnd) || 0)),
    netMissingCount: Math.max(0, Number(rawObj.netMissingCount) || 0),
    hasCompanyBankReceipt: rawObj.hasCompanyBankReceipt === true || maskHasCompany || derivedFund === 'COMPANY_BANK',
    fundAccountGroup: derivedFund,
    updatedAtEpoch: Number(rawObj.updatedAtEpoch) || Math.floor((Date.parse(rawObj.updatedAt || '') || 0) / 1000)
  };
}

function collectV696ExtraShardIds(manifestData, dataEnv, filters, needFullYear) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const out = [];
  const seen = new Set();
  const pushId = (id) => {
    const clean = String(id || '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };

  const wantYearStr = String(filters.targetYear);
  const fromYmDigits = filters.dateFrom ? filters.dateFrom.slice(0, 7).replace('-', '') : '';
  const toYmDigits = filters.dateTo ? filters.dateTo.slice(0, 7).replace('-', '') : '';
  const calYmDigits = filters.calendarYm ? filters.calendarYm.replace('-', '') : '';
  const wideLookback = needFullYear || filters.dateMode !== 'booked_date' || filters.period === 'all' || filters.period === 'this_year';

  if (Array.isArray(manifestData?.activeBuckets)) {
    for (const bId of manifestData.activeBuckets) pushId(bId);
  }

  const monthParts = manifestData?.monthParts && typeof manifestData.monthParts === 'object'
    ? manifestData.monthParts
    : {};
  const monthKeys = Object.keys(monthParts).sort();
  for (const ymKey of monthKeys) {
    const digits = String(ymKey || '').replace(/[^0-9]/g, '');
    if (digits.length !== 6) continue;
    let include = false;
    if (needFullYear && digits.startsWith(wantYearStr)) include = true;
    else if (calYmDigits && digits === calYmDigits) include = true;
    else if (!fromYmDigits && !toYmDigits) include = true;
    else if (fromYmDigits && toYmDigits && digits >= fromYmDigits && digits <= toYmDigits) include = true;
    else if (wideLookback) {
      const prevYearStr = String(filters.targetYear - 1);
      if (digits.startsWith(wantYearStr) || digits.startsWith(prevYearStr)) include = true;
    }
    if (!include) continue;
    const totalParts = Math.min(8, Math.max(1, Number(monthParts[ymKey]?.totalParts) || Number(monthParts[ymKey]?.activePart) || 1));
    for (let p = 1; p <= totalParts; p += 1) {
      pushId(`${envTag}_m_${ymKey}_p${p}`);
    }
  }

  if (Array.isArray(manifestData?.shards)) {
    for (const sh of manifestData.shards) {
      const s = String(sh || '').trim();
      if (s.startsWith(`${envTag}_m_`)) pushId(s);
    }
  }

  if (calYmDigits) pushId(`${envTag}_m_${calYmDigits}_p1`);
  return out.slice(0, 60);
}

async function loadV696OrdersFromIndex({
  env,
  saToken,
  dataEnv,
  filters,
  needFullYear = false,
  allowOrdersFallback = false,
  reconcileSuspectZeroNet = true,
  fetcher
}) {
  const envTag = dataEnv === 'live' ? 'live' : 'pilot';
  const manifestId = `${envTag}_manifest`;
  const ymCompact = String(filters.ym || '').replace('-', '');
  const initialIds = [manifestId];
  for (let i = 0; i < OPS_CONSTANTS.ACTIVE_BUCKETS_COUNT; i += 1) {
    initialIds.push(`${envTag}_active_${i}`);
  }
  if (/^\d{6}$/.test(ymCompact)) {
    initialIds.push(`${envTag}_m_${ymCompact}_p1`);
  }

  const initialNames = initialIds.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, id));
  const initialMap = await fsBatchGetDocs(env, saToken, initialNames, null, fetcher).catch(() => new Map());

  const fetchedIdSet = new Set(initialIds);
  const combinedMap = new Map(initialMap.entries());
  const manifestSnap = initialMap.get(fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, manifestId));
  const manifestData = manifestSnap?.exists ? (manifestSnap.data || {}) : null;

  let hasAnyIndexDoc = false;
  for (const snap of initialMap.values()) {
    if (snap?.exists) {
      hasAnyIndexDoc = true;
      break;
    }
  }

  if (manifestData) {
    const candidateExtraIds = collectV696ExtraShardIds(manifestData, envTag, filters, needFullYear)
      .filter((id) => !fetchedIdSet.has(id));
    if (candidateExtraIds.length > 0) {
      const extraNames = candidateExtraIds.map((id) => fsDocName(env, OPS_COLLECTIONS.ORDER_INDEX, id));
      const extraMap = await fsBatchGetDocs(env, saToken, extraNames, null, fetcher).catch(() => new Map());
      for (const [k, v] of extraMap.entries()) {
        combinedMap.set(k, v);
        if (v?.exists) hasAnyIndexDoc = true;
      }
    }
  }

  const ordersByCode = new Map();
  for (const [docName, snap] of combinedMap.entries()) {
    if (!snap?.exists || !snap.data) continue;
    if (docName.endsWith(`/${manifestId}`)) continue;
    const entries = snap.data.entries && typeof snap.data.entries === 'object' ? snap.data.entries : null;
    if (!entries) continue;
    for (const [entryKey, rawVal] of Object.entries(entries)) {
      const row = normalizeV696IndexOrderEntry(entryKey, rawVal);
      if (!row || !row.orderCode) continue;
      const prev = ordersByCode.get(row.orderCode);
      if (!prev || row.updatedAtEpoch >= prev.updatedAtEpoch) {
        ordersByCode.set(row.orderCode, row);
      }
    }
  }

  if (!hasAnyIndexDoc && allowOrdersFallback) {
    const rawOrderRows = await listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher, 2, 300).catch(() => []);
    for (const r of rawOrderRows) {
      const d = r?.data || {};
      const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
      if (recEnv !== envTag) continue;
      const row = normalizeV696IndexOrderEntry(r.id, { ...d, orderCode: d.orderCode || r.id });
      if (row && row.orderCode) ordersByCode.set(row.orderCode, row);
    }
  }

  const orders = Array.from(ordersByCode.values());
  if (reconcileSuspectZeroNet && env && saToken && orders.length > 0) {
    const suspectOrders = orders.filter(isSuspectStaleZeroNetOrder);
    if (suspectOrders.length > 0) {
      const itemsByOrder = await batchLoadReportItemsForOrders(env, saToken, suspectOrders, fetcher);
      return orders.map((o) => {
        if (!isSuspectStaleZeroNetOrder(o)) return o;
        return reconcileOrderForExportOrReport(o, itemsByOrder.get(o.orderCode) || null);
      });
    }
  }
  return orders;
}

function evaluateV696OrderMetrics(order) {
  const tr = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
  const ar = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
  const netReceived = Math.max(0, ar - refundPaid);
  const explicitPendingPrice = String(order.pricingStatus || '').trim().toUpperCase() === ORDER_PRICING_STATUSES.PENDING_PRICE;
  const isPendingPrice = explicitPendingPrice || (tr <= 0 && !hasValidSellPrice(order));

  const rawNet = order.totalNet !== undefined && order.totalNet !== null
    ? Number(order.totalNet)
    : Number(order.totalPayable || 0);
  const netVal = Number.isFinite(rawNet) ? Math.max(0, Math.round(rawNet)) : 0;
  const explicitZeroNet = String(order.netStatus || '').trim().toLowerCase() === 'zero';
  const hasMissingNet = !isPendingPrice && (
    Number(order.netMissingCount || 0) > 0
    || String(order.netStatus || '').trim().toLowerCase() === 'missing'
    || order.orderProfit === null
    || (tr > 0 && netVal <= 0 && !explicitZeroNet && order.orderProfit === undefined)
  );

  const totalNet = hasMissingNet ? 0 : netVal;
  const totalPayable = Math.max(0, Math.round(Number(order.totalPayable ?? totalNet) || 0));
  const actualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0));
  const creditOffset = Math.max(0, Math.round(Number(order.creditOffsetVnd) || 0));
  const remainingReceivable = isPendingPrice ? 0 : Math.max(0, tr - netReceived);
  const remainingPayable = Math.max(0, totalPayable - actualPaid - creditOffset);
  const isFullyCollected = !isPendingPrice && tr > 0 && netReceived >= tr;

  let projectedProfit = 0;
  if (!isPendingPrice && !hasMissingNet) {
    projectedProfit = (order.orderProfit !== null && order.orderProfit !== undefined)
      ? Math.round(Number(order.orderProfit) || 0)
      : (tr - totalNet);
  }
  const realizedProfit = (!isPendingPrice && !hasMissingNet && isFullyCollected) ? projectedProfit : 0;

  return {
    totalReceivable: isPendingPrice ? 0 : tr,
    actualReceived: netReceived,
    remainingReceivable,
    totalNet,
    totalPayable,
    actualPaid,
    remainingPayable,
    isPendingPrice,
    hasMissingNet,
    isFullyCollected,
    projectedProfit,
    realizedProfit
  };
}

function resolveV696OrderDateForMode(order, dateMode) {
  if (dateMode === 'check_in') return normalizeIsoDate(order.checkIn || order.bookedDate || '');
  if (dateMode === 'invoice_period') return normalizeIsoDate(order.checkOut || order.checkIn || order.bookedDate || '');
  if (dateMode === 'payment_due') return normalizeIsoDate(order.dueDate || order.checkIn || order.bookedDate || '');
  return normalizeIsoDate(order.bookedDate || order.checkIn || '');
}

function matchesV696DateRange(isoDate, dateFrom, dateTo) {
  if (!dateFrom && !dateTo) return true;
  const clean = normalizeIsoDate(isoDate);
  if (!clean) return false;
  if (dateFrom && clean < dateFrom) return false;
  if (dateTo && clean > dateTo) return false;
  return true;
}

function buildV696Calendar(orders, calendarYm) {
  const dayMap = new Map();
  for (const o of orders) {
    const dates = Array.isArray(o.activeHotelCheckIns) && o.activeHotelCheckIns.length
      ? o.activeHotelCheckIns
      : (o.checkIn ? [o.checkIn] : []);
    const seenForOrder = new Set();
    for (const rawD of dates) {
      const iso = normalizeIsoDate(rawD);
      if (!iso || iso.slice(0, 7) !== calendarYm || seenForOrder.has(iso)) continue;
      seenForOrder.add(iso);
      if (!dayMap.has(iso)) {
        dayMap.set(iso, { date: iso, day: Number(iso.slice(8, 10)), count: 0, orderCodes: [] });
      }
      const entry = dayMap.get(iso);
      entry.count += 1;
      if (o.orderCode && entry.orderCodes.length < 25) {
        entry.orderCodes.push(o.orderCode);
      }
    }
  }
  const days = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  return { ym: calendarYm, days };
}

function buildV696TopCustomers(orders, sortBy = 'revenue', limit = 5) {
  const custMap = new Map();
  for (const o of orders) {
    const name = sanitizeOpsText(o.ctvName || o.customerName || o.guestRepName || '', 120);
    if (!name) continue;
    const key = foldVi(name);
    if (!custMap.has(key)) {
      custMap.set(key, { name, orderCount: 0, revenue: 0 });
    }
    const rec = custMap.get(key);
    rec.orderCount += 1;
    rec.revenue += Math.max(0, Math.round(Number(o._metrics?.totalReceivable ?? o.totalReceivable) || 0));
  }
  const rows = Array.from(custMap.values());
  rows.sort((a, b) => {
    if (sortBy === 'orderCount') {
      return (b.orderCount - a.orderCount) || (b.revenue - a.revenue) || a.name.localeCompare(b.name, 'vi');
    }
    return (b.revenue - a.revenue) || (b.orderCount - a.orderCount) || a.name.localeCompare(b.name, 'vi');
  });
  return rows.slice(0, limit);
}

function isV696OpexVoucher(v) {
  if (!v || typeof v !== 'object') return false;
  if (normalizeVoucherType(v.voucherType) !== VOUCHER_TYPES.PAYMENT) return false;
  if (isSupplierFundTopupOrAdvanceVoucher(v)) return false;
  const rk = String(v.recordKind || v.recordType || '').trim().toLowerCase();
  if (rk === 'payment_request' || rk === 'advance_request') return false;
  const cat30 = resolveCategory30IdForReport(v);
  return Boolean(
    v.voucherScope === VOUCHER_SCOPES.OPERATING_EXPENSE
    || String(v.businessCategory || '').trim().toUpperCase().startsWith('OPEX_')
    || ['LUONG_BAO_HIEM', 'THUONG_PHUC_LOI', 'MARKETING', 'THUE_VAN_PHONG', 'VAN_PHONG_DICH_VU', 'CONG_TAC_KHAO_SAT', 'TIEP_KHACH_DOI_TAC', 'CHI_PHI_KHAC'].includes(cat30)
  );
}

function mapToV696BranchUnitCode(rawBranch) {
  const canon = formatCanonicalBranchCode(rawBranch || '');
  if (canon === 'HQ' || canon === 'VPHN' || canon === 'VPĐN' || canon === 'VPPT' || canon === 'ONLINE') {
    return canon;
  }
  return 'HQ';
}

function isV696ActiveCtvRequest(d, targetEnv) {
  if (!d || typeof d !== 'object') return false;
  if (d.isDeleted === true) return false;
  const recEnv = d.dataEnv ? (d.dataEnv === 'live' ? 'live' : 'pilot') : targetEnv;
  if (recEnv !== targetEnv) return false;
  const st = String(d.status || 'new').trim().toLowerCase();
  if (['cancelled', 'deleted', 'converted', 'completed', 'closed', 'rejected', 'resolved'].includes(st)) {
    return false;
  }
  return true;
}

async function handleRoleDashboardV696(env, saToken, actor, body, config, fetcher, getSubrequestsUsed, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : Date.now();
  const roleKey = resolveRoleDashboardV696RoleKey(actor);
  const filters = resolveRoleDashboardV696Filters(body, roleKey, actor, nowMs);

  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  const actorStaffId = sanitizeOpsText(actor?.staffId || '', 24).toUpperCase();
  const actorBranchCode = formatCanonicalBranchCode(actor?.branchCode || actor?.branch || '');
  const actorSummary = {
    name: sanitizeOpsText(actor?.name || actorEmail || '', 80),
    email: actorEmail,
    staffId: actorStaffId,
    branchCode: actorBranchCode,
    branchLabel: actorBranchCode ? formatBranchDisplayLabel(actorBranchCode) : ''
  };

  const isCeoDashboard = Boolean(
    actor?.isCeo === true
    || actorStaffId === CEO_STAFF_ID
    || (actorEmail && actorEmail === CEO_EMAIL)
    || String(actor?.pilotPersonaActive || '').trim().toLowerCase() === 'ceo'
  );

  const baseEnvelope = () => ({
    ok: true,
    action: 'role_dashboard_v696',
    dataEnv: targetEnv,
    roleKey,
    dashboardRole: roleKey,
    isCeoDashboard,
    roleLabel: isCeoDashboard ? 'CEO' : (V696_ROLE_LABELS[roleKey] || V696_ROLE_LABELS.sales),
    subrequestsUsed: getSubrequestsUsed(),
    maxSubrequests: V696_MAX_SUBREQUESTS,
    filters: {
      dateMode: filters.dateMode,
      period: filters.period,
      ym: filters.ym,
      calendarYm: filters.calendarYm,
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
      branch: filters.branch,
      ...(roleKey !== 'accountant_tax' && roleKey !== 'sales' ? { fundSource: filters.fundSource } : {}),
      status: filters.status,
      ...(roleKey === 'founder' || roleKey === 'manager' ? { topSalesSort: filters.topSalesSort } : {}),
      ...(roleKey === 'founder' || roleKey === 'manager' || roleKey === 'sales' ? { topCustomersSort: filters.topCustomersSort } : {})
    },
    actorSummary
  });

  /* ---------- 1. ACCOUNTANT_TAX (NV006 — [1.2] STRICT 2-COLLECTION READ ONLY) ---------- */
  if (roleKey === 'accountant_tax') {
    const [indexOrders, invoiceRows] = await Promise.all([
      loadV696OrdersFromIndex({
        env,
        saToken,
        dataEnv: targetEnv,
        filters,
        needFullYear: false,
        allowOrdersFallback: false,
        reconcileSuspectZeroNet: false,
        fetcher
      }),
      listCollectionBounded(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher, 2, 400).catch(() => [])
    ]);

    const activeOrdersByCode = new Map();
    const excludedOrderCodes = new Set();
    const scopedOrders = [];
    for (const o of indexOrders) {
      if (isOrderExcludedFromReporting(o)) {
        if (o.orderCode) excludedOrderCodes.add(o.orderCode);
        continue;
      }
      const oBranch = formatCanonicalBranchCode(o.branchCode || o.branch || '');
      if (filters.branch && oBranch !== filters.branch) continue;
      activeOrdersByCode.set(o.orderCode, { ...o, branchCode: oBranch });
      const refDate = resolveV696OrderDateForMode(o, filters.dateMode);
      if (!matchesV696DateRange(refDate, filters.dateFrom, filters.dateTo)) continue;
      scopedOrders.push({ ...o, branchCode: oBranch });
    }

    let pendingVatRequests = 0;
    let issuedInvoices = 0;
    let missingSupplierInvoices = 0;
    let receivedSupplierInvoices = 0;
    let pendingDocChecks = 0;
    const missingVatInfoOrderSet = new Set();
    const outputRequiredOrderSet = new Set();
    const outputIssuedOrderSet = new Set();
    const invoicedOrderCodes = new Set();

    for (const row of invoiceRows) {
      const inv = row?.data || {};
      if ((inv.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      if (inv.isDeleted === true) continue;
      const st = String(inv.status || 'requested').trim().toLowerCase();
      if (st === 'voided' || st === 'withdrawn' || st === 'cancelled') continue;

      const orderCode = String(inv.orderCode || '').trim().toUpperCase();
      if (orderCode && excludedOrderCodes.has(orderCode) && st !== 'issued') continue;
      const linkedOrder = orderCode ? activeOrdersByCode.get(orderCode) : null;
      const invBranch = formatCanonicalBranchCode(inv.branchCode || inv.branch || linkedOrder?.branchCode || '');
      if (filters.branch && invBranch !== filters.branch) continue;

      const invDate = (filters.dateMode !== 'invoice_period' && linkedOrder)
        ? resolveV696OrderDateForMode(linkedOrder, filters.dateMode)
        : toVnIsoDate(
          inv.issuedDate
          || inv.invoiceDate
          || inv.requestedAt
          || inv.createdAt
          || (linkedOrder ? resolveV696OrderDateForMode(linkedOrder, filters.dateMode) : '')
        );
      if (!matchesV696DateRange(invDate, filters.dateFrom, filters.dateTo)) continue;

      if (orderCode) invoicedOrderCodes.add(orderCode);

      const hasCompleteFields = inv.fieldsComplete !== undefined
        ? Boolean(inv.fieldsComplete)
        : Boolean(
          String(inv.taxCode || '').trim()
          && String(inv.companyName || '').trim()
          && String(inv.companyAddress || '').trim()
          && String(inv.buyerEmail || inv.receiverEmail || '').trim()
        );

      const needsDocCheck = st === 'requested'
        || (st === 'verified' && String(inv.verificationStatus || '').toLowerCase() !== 'verified_gdt')
        || String(inv.docCheckStatus || '').toLowerCase() === 'pending'
        || inv.payerMismatchWarning === true;

      if (filters.status) {
        let statusMatched = false;
        if (filters.status === 'missing_info') {
          statusMatched = st !== 'rejected' && !hasCompleteFields;
        } else if (filters.status === 'pending_doc') {
          statusMatched = needsDocCheck;
        } else if (filters.status === 'requested' || filters.status === 'pending') {
          statusMatched = (st === 'requested' || st === 'verified');
        } else {
          statusMatched = (st === filters.status);
        }
        if (!statusMatched) continue;
      }

      const idKey = orderCode || String(inv.requestId || row.id || '');

      if (st === 'requested' || st === 'verified') {
        pendingVatRequests += 1;
        if (idKey) outputRequiredOrderSet.add(idKey);
      } else if (st === 'issued') {
        issuedInvoices += 1;
        if (idKey) {
          outputRequiredOrderSet.add(idKey);
          outputIssuedOrderSet.add(idKey);
        }
      }

      const hasInputInvNum = Boolean(String(inv.inputInvoiceNumber || inv.supplierInvoiceNumber || '').trim());
      const inputSt = String(inv.inputInvoiceStatus || inv.supplierInvoiceStatus || '').trim().toLowerCase();
      if (hasInputInvNum || inputSt === 'received') {
        receivedSupplierInvoices += 1;
      } else if (
        st !== 'rejected'
        && (
          inputSt === 'missing'
          || inputSt === 'pending'
          || inv.requiresSupplierInvoice === true
          || inv.needsSupplierInvoice === true
          || (st === 'issued' && inputSt !== 'not_required')
        )
      ) {
        missingSupplierInvoices += 1;
      }

      if (st !== 'rejected' && !hasCompleteFields && idKey) {
        missingVatInfoOrderSet.add(idKey);
      }

      if (needsDocCheck) {
        pendingDocChecks += 1;
      }
    }

    // Also include real company-bank-paid orders that still lack a VAT request (never fabricates issued/supplier invoices)
    if (!filters.status || filters.status === 'missing_info') {
      for (const o of scopedOrders) {
        if (invoicedOrderCodes.has(o.orderCode)) continue;
        if (o.hasCompanyBankReceipt === true) {
          outputRequiredOrderSet.add(o.orderCode);
          missingVatInfoOrderSet.add(o.orderCode);
        }
      }
    }

    const missingVatInfoOrders = missingVatInfoOrderSet.size;
    const activeOrdersForTaxOverview = Array.from(activeOrdersByCode.values());
    const envInvoicesForTaxOverview = [];
    for (const row of invoiceRows) {
      const inv = row?.data || {};
      if ((inv.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      if (inv.isDeleted === true) continue;
      envInvoicesForTaxOverview.push({ ...inv, requestId: inv.requestId || row.id });
    }
    const syntheticCompanyReceipts = [];
    for (const o of activeOrdersForTaxOverview) {
      if (o.hasCompanyBankReceipt === true) {
        syntheticCompanyReceipts.push({
          orderCode: o.orderCode,
          voucherType: VOUCHER_TYPES.RECEIPT,
          status: 'confirmed',
          isVerified: true,
          fundAccountGroup: 'COMPANY_BANK',
          payerName: sanitizeOpsText(o.lastPayerName || '', 140)
        });
      }
    }
    const taxOverviewFilters = {
      ...(filters.branch ? { branchCode: filters.branch } : {}),
      ...(filters.period !== 'all' && filters.ym ? { ym: filters.ym } : {}),
      ...(body?.q ? { q: String(body.q) } : {})
    };
    const taxOverview = buildTaxDashboardOverview({
      orders: activeOrdersForTaxOverview,
      invoiceRequests: envInvoicesForTaxOverview,
      confirmedVouchers: syntheticCompanyReceipts,
      filters: taxOverviewFilters,
      vnTodayIso: getVnDateParts(nowMs).isoDate
    });

    const taxPayload = deepStripKeysV696(
      deepStripRestrictedFieldsForTaxAccountant(
        {
          ...baseEnvelope(),
          invoiceOverview: {
            pendingVatRequests,
            issuedInvoices,
            missingSupplierInvoices,
            receivedSupplierInvoices,
            missingVatInfoOrders,
            pendingDocChecks,
            outputCoverageNumerator: outputIssuedOrderSet.size,
            outputCoverageDenominator: outputRequiredOrderSet.size
          },
          actionQueue: {
            missingCustomerInfo: missingVatInfoOrders,
            reconcileSupplierInvoices: missingSupplierInvoices
          },
          kpiCards: taxOverview.kpiCards,
          priorityToday: taxOverview.priorityToday,
          orderReconciliation: taxOverview.orderReconciliation
        },
        null
      ),
      V696_TAX_FORBIDDEN_KEYS
    );
    return jsonResponse(taxPayload, 200, corsHeaders);
  }

  /* ---------- 2. ACCOUNTANT_PAYMENT (NV007 — STRICT 4-COLLECTION READ ONLY) ---------- */
  if (roleKey === 'accountant_payment') {
    const [indexOrders, voucherRows, fundLedgerRows, supplierCommitRows] = await Promise.all([
      loadV696OrdersFromIndex({
        env,
        saToken,
        dataEnv: targetEnv,
        filters,
        needFullYear: false,
        allowOrdersFallback: false,
        fetcher
      }),
      listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher, 2, 400).catch(() => []),
      listCollectionBounded(env, saToken, OPS_COLLECTIONS.FUND_LEDGERS, fetcher, 2, 400).catch(() => []),
      listCollectionBounded(env, saToken, OPS_COLLECTIONS.SUPPLIER_COMMITS, fetcher, 2, 400).catch(() => [])
    ]);

    const orderBranchByCode = new Map();
    for (const o of indexOrders) {
      if (o.orderCode) orderBranchByCode.set(o.orderCode, formatCanonicalBranchCode(o.branchCode || o.branch || ''));
    }

    // Parse vouchers strictly excluding OPEX & Director Debt
    let confirmedReceived = 0;
    let confirmedPaid = 0;
    let pendingReconcileCash = 0;
    let pendingDisbursementCount = 0;
    let unreconciledUncCount = 0;
    const fundSources = { companyBank: 0, plBank: 0, ntsBank: 0, otherBank: 0 };
    const dueDateFromPayReqByOrder = new Map();
    const supplierFromPayReqByOrder = new Map();
    const missingDueOrderSet = new Set();

    for (const row of voucherRows) {
      const v = row?.data || {};
      if ((v.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      if (v.isDeleted === true || v.status === 'voided' || v.status === 'cancelled' || v.isCancelled === true) continue;
      if (isFundTransferVoucher(v) || isDirectorDebtVoucherOrLedger(v)) continue;
      if (isV696OpexVoucher(v)) continue;

      const linkedCode = String(v.orderCode || '').trim().toUpperCase();
      const vBranch = formatCanonicalBranchCode(v.branchCode || v.branchOffice || v.branch || '')
        || (linkedCode ? (orderBranchByCode.get(linkedCode) || '') : '');
      if (filters.branch && vBranch && vBranch !== filters.branch) continue;

      const grpKey = resolveReportAccountGroupKey(v);
      if (filters.fundSource && grpKey !== filters.fundSource) continue;

      const rk = String(v.recordKind || v.recordType || '').trim().toLowerCase();
      const amt = Math.max(0, Math.round(Number(v.amountVnd ?? v.amount) || 0));

      if (rk === 'payment_request') {
        const wf = String(v.workflowStatus || '').trim().toLowerCase();
        const st = String(v.paymentStatus || v.status || '').trim().toLowerCase();
        const prDue = normalizeIsoDate(v.dueDate || '');
        const prSup = sanitizeOpsText(v.supplierName || '', 120);
        const targetCodes = Array.isArray(v.orderCodes) && v.orderCodes.length
          ? v.orderCodes.map((c) => String(c || '').trim().toUpperCase()).filter(Boolean)
          : (linkedCode ? [linkedCode] : []);

        if (wf === 'reconciled_on_statement' || st === 'reconciled') {
          const prDate = toVnIsoDate(v.reconciledAt || v.transferredAt || v.voucherDate || v.updatedAt || v.createdAt || '');
          if (matchesV696DateRange(prDate, filters.dateFrom, filters.dateTo)) {
            confirmedPaid += amt;
            if (grpKey !== OPS_SUPPLIER_FUND_OFFSET_GROUP.key) {
              if (grpKey === 'COMPANY_BANK') fundSources.companyBank -= amt;
              else if (grpKey === 'PL_ACCOUNT') fundSources.plBank -= amt;
              else if (grpKey === 'NTS_ACCOUNT') fundSources.ntsBank -= amt;
              else fundSources.otherBank -= amt;
            }
          }
        } else if (wf === 'transferred_waiting_statement' || (st === 'transferred' && v.reconciled !== true)) {
          pendingReconcileCash += amt;
          unreconciledUncCount += 1;
        } else {
          pendingDisbursementCount += 1;
          for (const oc of targetCodes) {
            if (prDue && (!dueDateFromPayReqByOrder.has(oc) || prDue < dueDateFromPayReqByOrder.get(oc))) {
              dueDateFromPayReqByOrder.set(oc, prDue);
            }
            if (prSup && !supplierFromPayReqByOrder.has(oc)) {
              supplierFromPayReqByOrder.set(oc, prSup);
            }
          }
          if (!prDue) {
            missingDueOrderSet.add(linkedCode || String(v.requestId || v.voucherNo || row.id || ''));
          }
        }
        continue;
      }

      if (rk === 'advance_request') continue;

      const vt = normalizeVoucherType(v.voucherType);
      if (vt === VOUCHER_TYPES.PAYMENT) {
        const pcEvents = resolveVerifiedPaymentOutflowEvents(v);
        for (const ev of pcEvents) {
          if (!matchesV696DateRange(ev.statementDate, filters.dateFrom, filters.dateTo)) continue;
          const evGrp = resolveReportAccountGroupKey({ ...v, fundAccountGroup: ev.accountGroup });
          if (filters.fundSource && evGrp !== filters.fundSource) continue;
          confirmedPaid += ev.amountVnd;
          if (evGrp !== OPS_SUPPLIER_FUND_OFFSET_GROUP.key) {
            if (evGrp === 'COMPANY_BANK') fundSources.companyBank -= ev.amountVnd;
            else if (evGrp === 'PL_ACCOUNT') fundSources.plBank -= ev.amountVnd;
            else if (evGrp === 'NTS_ACCOUNT') fundSources.ntsBank -= ev.amountVnd;
            else fundSources.otherBank -= ev.amountVnd;
          }
        }
        continue;
      }

      const vDate = resolveStatementTxDateIso(v) || toVnIsoDate(v.voucherDate || v.transferredAt || v.txDate || v.createdAt || '');
      if (!matchesV696DateRange(vDate, filters.dateFrom, filters.dateTo)) {
        continue;
      }

      if (isPendingReceiptVoucher(v)) {
        pendingReconcileCash += amt;
        unreconciledUncCount += 1;
        continue;
      }

      if (vt === VOUCHER_TYPES.RECEIPT) {
        if (isVerifiedCashVoucher(v)) {
          confirmedReceived += amt;
          if (grpKey !== OPS_SUPPLIER_FUND_OFFSET_GROUP.key) {
            if (grpKey === 'COMPANY_BANK') fundSources.companyBank += amt;
            else if (grpKey === 'PL_ACCOUNT') fundSources.plBank += amt;
            else if (grpKey === 'NTS_ACCOUNT') fundSources.ntsBank += amt;
            else fundSources.otherBank += amt;
          }
        } else {
          pendingReconcileCash += amt;
          unreconciledUncCount += 1;
        }
      }
    }

    // Supplier payments & COD priorities from ops_order_index
    let remainingPayable = 0;
    let remainingCount = 0;
    let dueTodayAmount = 0;
    let dueTodayCount = 0;
    let overdueAmount = 0;
    let overdueCount = 0;
    let dueNext7DaysAmount = 0;
    let dueNext7DaysCount = 0;
    let laterOrNoDueCount = 0;
    const priorityCandidates = [];

    for (const o of indexOrders) {
      if (isOrderExcludedFromReporting(o)) continue;
      const oBranch = formatCanonicalBranchCode(o.branchCode || o.branch || '');
      if (filters.branch && oBranch !== filters.branch) continue;
      if (filters.status && String(o.status || '').toLowerCase() !== filters.status) continue;
      // Supplier debt (remainingPayable & COD priorities) depends ONLY on period + branch + balance > 0;
      // NEVER filter supplier payable obligations by bank account (filters.fundSource)!

      const m = evaluateV696OrderMetrics(o);
      if (m.remainingPayable <= 0) continue;

      const effectiveDueDate = dueDateFromPayReqByOrder.get(o.orderCode) || o.dueDate || o.checkIn || '';
      if (filters.dateMode !== 'payment_due' || filters.period === 'custom') {
        const refDate = filters.dateMode === 'payment_due'
          ? effectiveDueDate
          : resolveV696OrderDateForMode(o, filters.dateMode);
        if (refDate && !matchesV696DateRange(refDate, filters.dateFrom, filters.dateTo)) continue;
      }

      const codCls = classifyCodPriorityBucketVn(effectiveDueDate, nowMs);
      remainingPayable += m.remainingPayable;
      remainingCount += 1;

      if (codCls.bucket === 'overdue') {
        overdueAmount += m.remainingPayable;
        overdueCount += 1;
      } else if (codCls.bucket === 'today') {
        dueTodayAmount += m.remainingPayable;
        dueTodayCount += 1;
      } else if (codCls.bucket === 'next_7_days') {
        dueNext7DaysAmount += m.remainingPayable;
        dueNext7DaysCount += 1;
      } else {
        laterOrNoDueCount += 1;
        if (codCls.bucket === 'no_due') {
          missingDueOrderSet.add(o.orderCode);
        }
      }

      if (codCls.bucket === 'overdue' || codCls.bucket === 'today' || codCls.bucket === 'next_7_days') {
        priorityCandidates.push({
          supplierName: sanitizeOpsText(
            supplierFromPayReqByOrder.get(o.orderCode) || o.supplierName || o.primaryServiceName || o.primarySupplierCode || 'Nhà cung cấp',
            120
          ),
          orderCode: o.orderCode,
          dueDate: effectiveDueDate,
          dueLabel: codCls.label,
          amount: m.remainingPayable,
          isOverdue: codCls.bucket === 'overdue'
        });
      }
    }

    priorityCandidates.sort((a, b) => {
      if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;
      const dCmp = String(a.dueDate || '9999-99-99').localeCompare(String(b.dueDate || '9999-99-99'));
      if (dCmp !== 0) return dCmp;
      return b.amount - a.amount;
    });

    // Supplier funds (STRICTLY skip Director Debt & Staff Advances!)
    let prepaidBalance = 0;
    let incompleteAllocationsCount = 0;
    for (const row of fundLedgerRows) {
      const fl = row?.data || {};
      if ((fl.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      if (fl.isDeleted === true || fl.isCancelled === true || String(fl.status || '').toLowerCase() === 'voided') continue;
      if (isDirectorDebtVoucherOrLedger(fl)) continue;
      if (String(fl.ledgerType || '').trim().toUpperCase() === 'STAFF_ADVANCE') continue;

      const rk = String(fl.recordKind || fl.recordType || '').trim().toUpperCase();
      const st = String(fl.status || '').trim().toLowerCase();
      if (rk === SUPPLIER_FUND_RECORD_KINDS.ACCOUNT || rk === 'SUPPLIER_CREDIT') {
        prepaidBalance += Math.max(0, Math.round(Number(fl.balanceVnd ?? fl.remainingVnd) || 0));
      } else if (rk === SUPPLIER_FUND_RECORD_KINDS.ALLOCATION || rk === 'SUPPLIER_CREDIT_OFFSET') {
        const isIncomplete = ['pending', 'pending_approval', 'partial', 'unallocated', 'incomplete'].includes(st)
          || fl.bankVerified === false
          || Number(fl.remainingAmount || fl.unallocatedAmount || 0) > 0;
        if (isIncomplete) incompleteAllocationsCount += 1;
      }
    }

    let activeVouchersCount = 0;
    for (const row of supplierCommitRows) {
      const sc = row?.data || {};
      if ((sc.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      if (sc.isDeleted === true) continue;
      const rk = String(sc.recordKind || '').trim().toUpperCase();
      if (rk === SUPPLIER_FUND_RECORD_KINDS.VOUCHER_ITEM) {
        const st = String(sc.status || 'AVAILABLE').trim().toUpperCase();
        if (st === 'AVAILABLE' || st === 'HELD') activeVouchersCount += 1;
      }
    }

    const paymentPayload = deepStripKeysV696(
      {
        ...baseEnvelope(),
        supplierPayments: {
          remainingPayable,
          remainingCount,
          dueTodayAmount,
          dueTodayCount,
          overdueAmount,
          overdueCount,
          dueNext7DaysAmount,
          dueNext7DaysCount,
          laterOrNoDueCount
        },
        paymentPriorities: priorityCandidates.slice(0, 10),
        actualCashflow: {
          confirmedReceived,
          confirmedPaid,
          pendingReconcileCash,
          pendingDisbursementCount
        },
        fundSources,
        actionQueue: {
          paymentRequests: pendingDisbursementCount,
          unreconciledUnc: unreconciledUncCount,
          missingDueDate: missingDueOrderSet.size
        },
        supplierFunds: {
          prepaidBalance,
          activeVouchersCount,
          incompleteAllocationsCount
        }
      },
      V696_PAYMENT_FORBIDDEN_KEYS
    );
    return jsonResponse(paymentPayload, 200, corsHeaders);
  }

  /* ---------- 3. ACCOUNTANT_GENERAL (NV005) ---------- */
  if (roleKey === 'accountant_general') {
    const [indexOrders, voucherRows, bankTxRows, fundLedgerRows] = await Promise.all([
      loadV696OrdersFromIndex({
        env,
        saToken,
        dataEnv: targetEnv,
        filters,
        needFullYear: false,
        allowOrdersFallback: true,
        fetcher
      }),
      listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher, 2, 400).catch(() => []),
      listCollectionBounded(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, fetcher, 2, 400).catch(() => []),
      listCollectionBounded(env, saToken, OPS_COLLECTIONS.FUND_LEDGERS, fetcher, 2, 400).catch(() => [])
    ]);

    const cancelledCodes = new Set();
    const orderBranchByCode = new Map();
    for (const o of indexOrders) {
      if (o.orderCode) orderBranchByCode.set(o.orderCode, formatCanonicalBranchCode(o.branchCode || o.branch || ''));
      if (isOrderExcludedFromReporting(o) && o.orderCode) cancelledCodes.add(o.orderCode);
    }

    let operatingExpense = 0;
    let staffAdvance = 0;
    let pendingReconcileReceipts = 0;
    let unclassifiedExpenses = 0;
    const verifiedReceiptByOrder = new Map();
    const allVerifiedReceiptByOrder = new Map();
    const allVerifiedReceiptOrders = new Set();
    const verifiedPeriodReceiptEntries = [];
    const voucherGroupsByOrder = new Map();

    for (const row of voucherRows) {
      const v = row?.data || {};
      if ((v.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      if (v.isDeleted === true || v.status === 'voided' || v.status === 'cancelled' || v.isCancelled === true) continue;
      if (isFundTransferVoucher(v) || isDirectorDebtVoucherOrLedger(v)) continue;

      const linkedCode = String(v.orderCode || '').trim().toUpperCase();
      if (linkedCode && cancelledCodes.has(linkedCode)) continue;

      const vBranch = formatCanonicalBranchCode(v.branchCode || v.branchOffice || v.branch || '')
        || (linkedCode ? (orderBranchByCode.get(linkedCode) || '') : '');
      if (filters.branch && vBranch && vBranch !== filters.branch) continue;

      const vDate = resolveStatementTxDateIso(v) || toVnIsoDate(v.voucherDate || v.transferredAt || v.txDate || v.createdAt || '');
      const rk = String(v.recordKind || v.recordType || '').trim().toLowerCase();
      const amt = Math.max(0, Math.round(Number(v.amountVnd ?? v.amount) || 0));

      if (
        rk !== 'advance_request'
        && rk !== 'payment_request'
        && !isPendingReceiptVoucher(v)
        && normalizeVoucherType(v.voucherType) === VOUCHER_TYPES.RECEIPT
        && isVerifiedCashVoucher(v)
        && matchesV696DateRange(vDate, filters.dateFrom, filters.dateTo)
        && linkedCode
      ) {
        allVerifiedReceiptOrders.add(linkedCode);
        allVerifiedReceiptByOrder.set(linkedCode, (allVerifiedReceiptByOrder.get(linkedCode) || 0) + amt);
      }

      const grpKey = resolveReportAccountGroupKey(v);
      if (filters.fundSource && grpKey !== filters.fundSource) continue;

      if (rk === 'advance_request') {
        const st = String(v.status || '').trim().toLowerCase();
        if (st === 'approved' && v.settled !== true) {
          staffAdvance += amt;
        }
        continue;
      }

      if (rk === 'payment_request') {
        const wf = String(v.workflowStatus || '').trim().toLowerCase();
        const st = String(v.paymentStatus || v.status || '').trim().toLowerCase();
        if (wf === 'transferred_waiting_statement' || (st === 'transferred' && v.reconciled !== true)) {
          pendingReconcileReceipts += 1;
        }
        continue;
      }

      const vt = normalizeVoucherType(v.voucherType);
      if (vt === VOUCHER_TYPES.PAYMENT) {
        const pcEvents = resolveVerifiedPaymentOutflowEvents(v);
        for (const ev of pcEvents) {
          if (!matchesV696DateRange(ev.statementDate, filters.dateFrom, filters.dateTo)) continue;
          const evGrp = resolveReportAccountGroupKey({ ...v, fundAccountGroup: ev.accountGroup });
          if (filters.fundSource && evGrp !== filters.fundSource) continue;
          if (linkedCode) {
            if (!voucherGroupsByOrder.has(linkedCode)) voucherGroupsByOrder.set(linkedCode, new Set());
            voucherGroupsByOrder.get(linkedCode).add(evGrp);
          }
          const isStaffAdv = String(v.businessCategory || '').toUpperCase() === 'STAFF_ADVANCE'
            || String(v.category30 || '').toUpperCase() === 'TAM_UNG_NHAN_SU';
          if (isStaffAdv) {
            staffAdvance += ev.amountVnd;
          } else if (isV696OpexVoucher(v)) {
            operatingExpense += ev.amountVnd;
          }
          const isUnclassified = !linkedCode && (
            v.unclassified === true
            || String(v.category30 || '').trim().toUpperCase() === 'UNCLASSIFIED'
            || (!v.opexGroup && !v.category30 && !String(v.businessCategory || '').trim())
          );
          if (isUnclassified) {
            unclassifiedExpenses += 1;
          }
        }
        continue;
      }

      if (!matchesV696DateRange(vDate, filters.dateFrom, filters.dateTo)) continue;

      if (isPendingReceiptVoucher(v)) {
        pendingReconcileReceipts += 1;
        continue;
      }

      if (vt === VOUCHER_TYPES.RECEIPT) {
        if (isVerifiedCashVoucher(v)) {
          verifiedPeriodReceiptEntries.push({ linkedCode, amt });
          if (linkedCode) {
            verifiedReceiptByOrder.set(linkedCode, (verifiedReceiptByOrder.get(linkedCode) || 0) + amt);
            if (!voucherGroupsByOrder.has(linkedCode)) voucherGroupsByOrder.set(linkedCode, new Set());
            voucherGroupsByOrder.get(linkedCode).add(grpKey);
          }
          const isStaffAdvRepay = String(v.businessCategory || '').toUpperCase() === 'STAFF_ADVANCE'
            || String(v.category30 || '').toUpperCase() === 'TAM_UNG_NHAN_SU';
          if (isStaffAdvRepay) staffAdvance -= amt;
        } else {
          pendingReconcileReceipts += 1;
        }
      }
    }

    let pendingOffsetCount = 0;
    for (const row of fundLedgerRows) {
      const fl = row?.data || {};
      if ((fl.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      if (fl.isDeleted === true || fl.isCancelled === true || String(fl.status || '').toLowerCase() === 'voided') continue;
      if (isDirectorDebtVoucherOrLedger(fl)) continue;
      const lBranch = formatCanonicalBranchCode(fl.branchCode || fl.branch || '');
      if (filters.branch && lBranch && lBranch !== filters.branch) continue;

      if (String(fl.ledgerType || '').trim().toUpperCase() === 'STAFF_ADVANCE') {
        const amt = Math.max(0, Math.round(Number(fl.amountVnd ?? fl.amount) || 0));
        const dir = String(fl.direction || 'OUT').trim().toUpperCase();
        staffAdvance += dir === 'IN' ? -amt : amt;
      }
      if (
        String(fl.recordType || fl.recordKind || '').trim().toLowerCase() === 'supplier_credit_offset'
        && String(fl.status || '').trim().toLowerCase() === 'pending_approval'
      ) {
        pendingOffsetCount += 1;
      }
    }
    staffAdvance = Math.max(0, staffAdvance);

    let unallocatedCount = 0;
    for (const row of bankTxRows) {
      const tx = row?.data || {};
      if ((tx.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
      if (tx.isDeleted === true || String(tx.status || '').toLowerCase() === 'voided') continue;
      const txDate = toVnIsoDate(tx.txDate || tx.date || tx.createdAt || '');
      if (!matchesV696DateRange(txDate, filters.dateFrom, filters.dateTo)) continue;
      const grpKey = resolveReportAccountGroupKey(tx);
      if (filters.fundSource && grpKey !== filters.fundSource) continue;
      const st = String(tx.status || '').trim().toLowerCase();
      const amt = Math.max(0, Math.round(Number(tx.amount) || 0));
      const alloc = Math.max(0, Math.round(Number(tx.allocatedAmount) || 0));
      const rem = tx.remainingAmount !== undefined && tx.remainingAmount !== null
        ? Math.max(0, Math.round(Number(tx.remainingAmount) || 0))
        : Math.max(0, amt - alloc);
      if (['unallocated', 'partial', 'pending'].includes(st) || (rem > 0 && tx.reconciled !== true)) {
        unallocatedCount += 1;
      }
    }

    let totalReceivable = 0;
    let confirmedReceived = 0;
    let remainingReceivable = 0;
    let remainingPayable = 0;
    let projectedProfit = 0;
    let realizedProfit = 0;
    let missingNetOrdersCount = 0;
    let pendingCommissionApproval = 0;

    const periodOrderCodes = new Set();

    for (const o of indexOrders) {
      if (isOrderExcludedFromReporting(o)) continue;
      const oBranch = formatCanonicalBranchCode(o.branchCode || o.branch || '');
      if (filters.branch && oBranch !== filters.branch) continue;
      if (filters.status && String(o.status || '').toLowerCase() !== filters.status) continue;
      const refDate = resolveV696OrderDateForMode(o, filters.dateMode);
      if (!matchesV696DateRange(refDate, filters.dateFrom, filters.dateTo)) continue;

      const m = evaluateV696OrderMetrics(o);
      const totalOrderRec = m.actualReceived > 0
        ? m.actualReceived
        : (allVerifiedReceiptByOrder.get(o.orderCode) || 0);
      const orderRemRec = m.isPendingPrice ? 0 : Math.max(0, m.totalReceivable - totalOrderRec);

      // Debt obligations (remainingReceivable & remainingPayable) depend ONLY on period + branch + balance > 0;
      // NEVER filter them by bank account (filters.fundSource)!
      remainingReceivable += orderRemRec;
      remainingPayable += m.remainingPayable;

      let matchOrderGrp = false;
      if (filters.fundSource) {
        matchOrderGrp = Boolean(o.fundAccountGroup && o.fundAccountGroup === filters.fundSource);
        const matchVoucherGrp = voucherGroupsByOrder.get(o.orderCode)?.has(filters.fundSource);
        if (!matchOrderGrp && !matchVoucherGrp) continue;
      }

      if (o.orderCode) periodOrderCodes.add(o.orderCode);
      const effectiveRec = filters.fundSource
        ? (allVerifiedReceiptOrders.has(o.orderCode)
          ? (verifiedReceiptByOrder.get(o.orderCode) || 0)
          : (matchOrderGrp ? m.actualReceived : 0))
        : totalOrderRec;

      totalReceivable += m.totalReceivable;
      confirmedReceived += effectiveRec;
      if (m.hasMissingNet) {
        missingNetOrdersCount += 1;
      } else {
        projectedProfit += m.projectedProfit;
        const fullyCollected = !m.isPendingPrice && m.totalReceivable > 0 && totalOrderRec >= m.totalReceivable;
        if (fullyCollected) realizedProfit += m.projectedProfit;
      }
      if (isOrderPendingCommission(o)) {
        pendingCommissionApproval += 1;
      }
    }

    for (const entry of verifiedPeriodReceiptEntries) {
      if (!entry.linkedCode || !periodOrderCodes.has(entry.linkedCode)) {
        confirmedReceived += entry.amt;
      }
    }

    return jsonResponse(
      {
        ...baseEnvelope(),
        financialOverview: {
          totalReceivable,
          confirmedReceived,
          remainingReceivable,
          remainingPayable,
          projectedProfit,
          realizedProfit
        },
        costAndProfit: {
          operatingExpense,
          realizedProfitAfterOpEx: realizedProfit - operatingExpense,
          missingNetOrdersCount,
          unallocatedCount
        },
        debts: {
          customerReceivable: remainingReceivable,
          supplierPayable: remainingPayable,
          staffAdvance,
          hasDirectorDebtBook: true
        },
        periodEndTasks: {
          pendingReconcileReceipts,
          unallocatedItems: unallocatedCount + pendingOffsetCount,
          missingNetOrders: missingNetOrdersCount,
          pendingCommissionApproval,
          unclassifiedExpenses
        }
      },
      200,
      corsHeaders
    );
  }

  /* ---------- 4. SALES ([1.1] ACTUAL FULLY-COLLECTED RANKS + 100% ZERO-PEER-LEAK) ---------- */
  if (roleKey === 'sales') {
    const kpiDocId = cleanOpsDocId(`${targetEnv}_${filters.ym}`, 48);
    const ctvReqCollection = targetEnv === 'pilot' ? OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS : 'portal_orders';

    const [indexOrders, kpiSnap, ctvReqRows, staffRows] = await Promise.all([
      loadV696OrdersFromIndex({
        env,
        saToken,
        dataEnv: targetEnv,
        filters,
        needFullYear: false,
        allowOrdersFallback: true,
        fetcher
      }),
      fsGetDoc(env, saToken, OPS_COLLECTIONS.KPI_TARGETS, kpiDocId, fetcher).catch(() => null),
      listCollectionBounded(env, saToken, ctvReqCollection, fetcher, 1, 300).catch(() => []),
      listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 1, 250).catch(() => [])
    ]);

    const staffLookup = buildStaffLookups(staffRows);
    const actorProfile = (actorStaffId && staffLookup.byId.get(actorStaffId))
      || (actorEmail && staffLookup.byEmail.get(actorEmail))
      || null;
    const resolvedActorStaffId = actorStaffId || actorProfile?.staffId || '';
    const resolvedActorBranch = actorBranchCode || formatCanonicalBranchCode(actorProfile?.branchCode || '');
    const selfCanonicalKey = resolvedActorStaffId || actorEmail || 'SELF';

    // Ephemeral server-only ranking map — DESTROYED before JSON serialization!
    const ephemeralRankMap = new Map();
    ephemeralRankMap.set(selfCanonicalKey, {
      branchCode: resolvedActorBranch,
      actualCollectedRevenue: 0,
      actualCollectedProfit: 0
    });

    for (const sp of staffLookup.list) {
      if (!sp.active) continue;
      if (sp.staffRole !== 'sales' && sp.staffRole !== 'ops_sales') continue;
      const key = sp.staffId || sp.staffEmail;
      if (!key || ephemeralRankMap.has(key)) continue;
      ephemeralRankMap.set(key, {
        branchCode: formatCanonicalBranchCode(sp.branchCode || ''),
        actualCollectedRevenue: 0,
        actualCollectedProfit: 0
      });
    }

    let selfRevenue = 0;
    let selfReceived = 0;
    let selfRemainingReceivable = 0;
    let selfOrdersCount = 0;
    let selfProjectedProfit = 0;
    let selfRealizedProfit = 0;
    let pendingCodeOrders = 0;
    let missingNetOrders = 0;
    const ownPeriodOrders = [];
    const ownCalendarOrders = [];

    for (const o of indexOrders) {
      if (isOrderExcludedFromReporting(o)) continue;
      if (filters.status && String(o.status || '').toLowerCase() !== filters.status) continue;

      const isMine = isOrderOwnedBySalesActor(o, actorEmail, resolvedActorStaffId);
      if (isMine) ownCalendarOrders.push(o);

      const refDate = resolveV696OrderDateForMode(o, filters.dateMode);
      if (!matchesV696DateRange(refDate, filters.dateFrom, filters.dateTo)) continue;

      const m = evaluateV696OrderMetrics(o);

      // Update ephemeral company/branch ranking pool strictly on fully-collected, non-cancelled, complete-NET orders
      const oEmail = String(o.salesEmail || o.createdByEmail || '').trim().toLowerCase();
      const rawSid = sanitizeOpsText(o.salesStaffId || '', 24).toUpperCase();
      const oProfile = (rawSid && staffLookup.byId.get(rawSid)) || (oEmail && staffLookup.byEmail.get(oEmail)) || null;
      const ownerKey = isMine
        ? selfCanonicalKey
        : (rawSid || oProfile?.staffId || oEmail);
      const ownerBranch = formatCanonicalBranchCode(o.branchCode || o.branch || oProfile?.branchCode || '');
      if (ownerKey) {
        if (!ephemeralRankMap.has(ownerKey)) {
          ephemeralRankMap.set(ownerKey, {
            branchCode: ownerBranch,
            actualCollectedRevenue: 0,
            actualCollectedProfit: 0
          });
        }
        const rankRec = ephemeralRankMap.get(ownerKey);
        if (!rankRec.branchCode && ownerBranch) rankRec.branchCode = ownerBranch;
        if (!m.isPendingPrice && !m.hasMissingNet && m.isFullyCollected) {
          rankRec.actualCollectedRevenue += m.totalReceivable;
          rankRec.actualCollectedProfit += m.realizedProfit;
        }
      }

      if (!isMine) continue;

      selfRevenue += m.totalReceivable;
      selfReceived += m.actualReceived;
      selfRemainingReceivable += m.remainingReceivable;
      selfOrdersCount += 1;
      if (m.hasMissingNet) {
        missingNetOrders += 1;
      } else {
        selfProjectedProfit += m.projectedProfit;
        selfRealizedProfit += m.realizedProfit;
      }

      const st = String(o.status || '').trim().toLowerCase();
      const hasCode = Boolean(String(o.primarySupplierCodeRef || '').trim());
      if (st === OPS_ITEM_STATUSES.WAITING_SUPPLIER || (!hasCode && st !== OPS_ITEM_STATUSES.COMPLETED)) {
        pendingCodeOrders += 1;
      }

      ownPeriodOrders.push({ ...o, _metrics: m });
    }

    // Compute 4 independent scalar ranks and IMMEDIATELY destroy peer structures
    const selfRankRec = ephemeralRankMap.get(selfCanonicalKey) || {
      branchCode: resolvedActorBranch,
      actualCollectedRevenue: 0,
      actualCollectedProfit: 0
    };
    const allSalesMetrics = Array.from(ephemeralRankMap.values());
    const branchSalesMetrics = resolvedActorBranch
      ? allSalesMetrics.filter((r) => r.branchCode === resolvedActorBranch)
      : [selfRankRec];

    const computeRank = (pool, field) => {
      if (!pool.length) return null;
      const anyPositive = pool.some((r) => r[field] > 0);
      if (!anyPositive && selfRankRec[field] <= 0) return null;
      let betterCount = 0;
      for (const r of pool) {
        if (r[field] > selfRankRec[field]) betterCount += 1;
      }
      return 1 + betterCount;
    };

    const myRanks = {
      branchRevenueRank: computeRank(branchSalesMetrics, 'actualCollectedRevenue'),
      companyRevenueRank: computeRank(allSalesMetrics, 'actualCollectedRevenue'),
      branchProfitRank: computeRank(branchSalesMetrics, 'actualCollectedProfit'),
      companyProfitRank: computeRank(allSalesMetrics, 'actualCollectedProfit'),
      basis: 'actual_fully_collected',
      totalBranchSales: branchSalesMetrics.length,
      totalCompanySales: allSalesMetrics.length
    };
    ephemeralRankMap.clear();

    // KPI Progress strictly for THIS Sales
    const kpiEntries = normalizeSmartKpiLookupEntries(kpiSnap?.data || {}, filters.ym);
    let targetVnd = findStrictKpiTargetVnd(kpiEntries, {
      staffId: resolvedActorStaffId,
      branchCode: resolvedActorBranch,
      periodYm: filters.ym
    });
    if (targetVnd === null && actorEmail) {
      const emailHit = kpiEntries.find((e) => e.staffEmail && e.staffEmail === actorEmail && (!e.periodYm || e.periodYm === filters.ym));
      if (emailHit) targetVnd = emailHit.kpiTargetVnd;
    }
    const actualVnd = selfRealizedProfit;
    const pct = targetVnd && targetVnd > 0 ? Math.round((actualVnd / targetVnd) * 1000) / 10 : null;
    const kpiProgress = {
      pct,
      targetVnd,
      actualVnd,
      achieved: Boolean(targetVnd && targetVnd > 0 && actualVnd >= targetVnd)
    };

    // Unclaimed CTV requests count (no peer Sales PII)
    let unclaimedCtvRequests = 0;
    for (const row of ctvReqRows) {
      const d = row?.data || {};
      if (!isV696ActiveCtvRequest(d, targetEnv)) continue;
      const claimed = String(d.claimedBySalesEmail || '').trim();
      const assigned = String(d.assignedSalesEmail || '').trim();
      if (!claimed && !assigned) unclaimedCtvRequests += 1;
    }

    const salesPayload = deepStripKeysV696(
      {
        ...baseEnvelope(),
        actorSummary: {
          ...actorSummary,
          staffId: resolvedActorStaffId,
          branchCode: resolvedActorBranch,
          branchLabel: resolvedActorBranch ? formatBranchDisplayLabel(resolvedActorBranch) : ''
        },
        selfResults: {
          revenue: selfRevenue,
          received: selfReceived,
          remainingReceivable: selfRemainingReceivable,
          ordersCount: selfOrdersCount,
          projectedProfit: selfProjectedProfit,
          realizedProfit: selfRealizedProfit
        },
        kpiProgress,
        actionQueue: {
          unclaimedCtvRequests,
          pendingCodeOrders,
          missingNetOrders
        },
        departureCalendar: buildV696Calendar(ownCalendarOrders, filters.calendarYm),
        myRanks,
        myTopCustomers: buildV696TopCustomers(ownPeriodOrders, filters.topCustomersSort, 5)
      },
      V696_SALES_FORBIDDEN_KEYS
    );
    return jsonResponse(salesPayload, 200, corsHeaders);
  }

  /* ---------- 5. FOUNDER & MANAGER (MANAGER STRICTLY BRANCH-LOCKED) ---------- */
  const ctvReqCollection = targetEnv === 'pilot' ? OPS_COLLECTIONS.OPS_PILOT_CTV_REQUESTS : 'portal_orders';
  const [indexOrders, voucherRows, ctvReqRows, staffRows] = await Promise.all([
    loadV696OrdersFromIndex({
      env,
      saToken,
      dataEnv: targetEnv,
      filters,
      needFullYear: true,
      allowOrdersFallback: true,
      fetcher
    }),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher, 2, 400).catch(() => []),
    listCollectionBounded(env, saToken, ctvReqCollection, fetcher, 1, 300).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 1, 250).catch(() => [])
  ]);

  const staffLookup = buildStaffLookups(staffRows);
  const effectiveBranch = roleKey === 'manager' ? actorBranchCode : filters.branch;
  const isManagerLocked = roleKey === 'manager';

  const cancelledCodes = new Set();
  const orderBranchByCode = new Map();
  for (const o of indexOrders) {
    const oEmail = String(o.salesEmail || o.createdByEmail || '').trim().toLowerCase();
    const oSid = sanitizeOpsText(o.salesStaffId || '', 24).toUpperCase();
    const oProfile = (oSid && staffLookup.byId.get(oSid)) || (oEmail && staffLookup.byEmail.get(oEmail)) || null;
    const bCode = formatCanonicalBranchCode(o.branchCode || o.branch || oProfile?.branchCode || '');
    if (o.orderCode) orderBranchByCode.set(o.orderCode, bCode);
    if (isOrderExcludedFromReporting(o) && o.orderCode) cancelledCodes.add(o.orderCode);
  }

  // Monthly trend buckets (T1..T12) & 5-unit branch net profit map
  const trendBuckets = [];
  for (let m = 1; m <= 12; m += 1) {
    trendBuckets.push({ month: m, label: `T${m}`, revenue: 0, cost: 0, profit: 0 });
  }
  const branchNetMap = new Map();
  for (const unit of V696_BRANCH_UNITS_5) {
    branchNetMap.set(unit.branchCode, { branchCode: unit.branchCode, label: unit.label, netProfit: 0 });
  }

  // Process vouchers for OpEx, monthly trend opex, branch opex, fundSource cashflow & pending receipts
  let operatingExpense = 0;
  let pendingReconcileReceipts = 0;
  const voucherGroupsByOrder = new Map();
  const allVerifiedReceiptOrders = new Set();
  const allVerifiedPaymentOrders = new Set();
  const verifiedReceiptByOrder = new Map();
  const verifiedPaymentByOrder = new Map();
  const verifiedPeriodReceipts = [];
  const verifiedPeriodSupplierPayments = [];

  for (const row of voucherRows) {
    const v = row?.data || {};
    if ((v.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) continue;
    if (v.isDeleted === true || v.status === 'voided' || v.status === 'cancelled' || v.isCancelled === true) continue;
    if (isFundTransferVoucher(v) || isDirectorDebtVoucherOrLedger(v)) continue;

    const linkedCode = String(v.orderCode || '').trim().toUpperCase();
    if (linkedCode && cancelledCodes.has(linkedCode)) continue;

    const vBranch = formatCanonicalBranchCode(v.branchCode || v.branchOffice || v.branch || '')
      || (linkedCode ? (orderBranchByCode.get(linkedCode) || '') : '');
    if (isManagerLocked && (!effectiveBranch || vBranch !== effectiveBranch)) continue;
    if (!isManagerLocked && effectiveBranch && vBranch !== effectiveBranch) continue;

    const vDate = resolveStatementTxDateIso(v) || toVnIsoDate(v.voucherDate || v.transferredAt || v.txDate || v.createdAt || '');
    const rk = String(v.recordKind || v.recordType || '').trim().toLowerCase();
    const amt = Math.max(0, Math.round(Number(v.amountVnd ?? v.amount) || 0));
    const vt = normalizeVoucherType(v.voucherType);
    const isStaffAdv = String(v.businessCategory || '').toUpperCase() === 'STAFF_ADVANCE'
      || String(v.category30 || '').toUpperCase() === 'TAM_UNG_NHAN_SU';
    const isCashRecord = rk !== 'payment_request' && rk !== 'advance_request' && !isPendingReceiptVoucher(v);

    if (isCashRecord && vt === VOUCHER_TYPES.PAYMENT) {
      const pcEvents = resolveVerifiedPaymentOutflowEvents(v);
      for (const ev of pcEvents) {
        const evGrp = resolveReportAccountGroupKey({ ...v, fundAccountGroup: ev.accountGroup });
        if (filters.fundSource && evGrp !== filters.fundSource) continue;
        if (linkedCode && !isV696OpexVoucher(v) && !isStaffAdv) {
          allVerifiedPaymentOrders.add(linkedCode);
        }
        if (matchesV696DateRange(ev.statementDate, filters.dateFrom, filters.dateTo)) {
          if (linkedCode) {
            if (!voucherGroupsByOrder.has(linkedCode)) voucherGroupsByOrder.set(linkedCode, new Set());
            voucherGroupsByOrder.get(linkedCode).add(evGrp);
          }
          if (!isV696OpexVoucher(v) && !isStaffAdv) {
            verifiedPeriodSupplierPayments.push({ linkedCode, amt: ev.amountVnd });
            if (linkedCode) {
              verifiedPaymentByOrder.set(linkedCode, (verifiedPaymentByOrder.get(linkedCode) || 0) + ev.amountVnd);
            }
          }
        }
        if (isV696OpexVoucher(v)) {
          if (ev.statementDate && Number(ev.statementDate.slice(0, 4)) === filters.targetYear) {
            const mo = Number(ev.statementDate.slice(5, 7));
            if (mo >= 1 && mo <= 12) {
              trendBuckets[mo - 1].cost += ev.amountVnd;
              trendBuckets[mo - 1].profit -= ev.amountVnd;
            }
          }
          if (matchesV696DateRange(ev.statementDate, filters.dateFrom, filters.dateTo)) {
            operatingExpense += ev.amountVnd;
            const unitKey = mapToV696BranchUnitCode(vBranch);
            if (!isManagerLocked || unitKey === mapToV696BranchUnitCode(effectiveBranch)) {
              branchNetMap.get(unitKey).netProfit -= ev.amountVnd;
            }
          }
        }
      }
      continue;
    }

    if (isCashRecord && linkedCode && isVerifiedCashVoucher(v)) {
      if (vt === VOUCHER_TYPES.RECEIPT) {
        allVerifiedReceiptOrders.add(linkedCode);
      }
    }

    const grpKey = resolveReportAccountGroupKey(v);
    if (filters.fundSource && grpKey !== filters.fundSource) continue;

    if (isPendingReceiptVoucher(v)) {
      if (matchesV696DateRange(vDate, filters.dateFrom, filters.dateTo)) {
        pendingReconcileReceipts += 1;
      }
      continue;
    }

    if (vt === VOUCHER_TYPES.RECEIPT && !isVerifiedCashVoucher(v)) {
      if (matchesV696DateRange(vDate, filters.dateFrom, filters.dateTo)) {
        pendingReconcileReceipts += 1;
      }
      continue;
    }

    if (isCashRecord && isVerifiedCashVoucher(v) && matchesV696DateRange(vDate, filters.dateFrom, filters.dateTo)) {
      if (linkedCode) {
        if (!voucherGroupsByOrder.has(linkedCode)) voucherGroupsByOrder.set(linkedCode, new Set());
        voucherGroupsByOrder.get(linkedCode).add(grpKey);
      }
      if (vt === VOUCHER_TYPES.RECEIPT) {
        verifiedPeriodReceipts.push({ linkedCode, amt });
        if (linkedCode) {
          verifiedReceiptByOrder.set(linkedCode, (verifiedReceiptByOrder.get(linkedCode) || 0) + amt);
        }
      }
    }
  }

  // Aggregate scoped orders
  let totalReceivable = 0;
  let actualReceived = 0;
  let remainingReceivable = 0;
  let totalNet = 0;
  let actualPaid = 0;
  let remainingPayable = 0;
  let missingNetOrdersCount = 0;
  let projectedProfit = 0;
  let realizedProfit = 0;

  const periodOrders = [];
  const periodOrderCodes = new Set();
  const calendarOrders = [];
  const salesAggMap = new Map();

  for (const o of indexOrders) {
    if (isOrderExcludedFromReporting(o)) continue;
    if (filters.status && String(o.status || '').toLowerCase() !== filters.status) continue;

    const oEmail = String(o.salesEmail || o.createdByEmail || '').trim().toLowerCase();
    const rawSid = sanitizeOpsText(o.salesStaffId || '', 24).toUpperCase();
    const oProfile = (rawSid && staffLookup.byId.get(rawSid)) || (oEmail && staffLookup.byEmail.get(oEmail)) || null;
    const oBranch = formatCanonicalBranchCode(o.branchCode || o.branch || oProfile?.branchCode || '');

    // Fail-closed Manager branch lock
    if (isManagerLocked && (!effectiveBranch || oBranch !== effectiveBranch)) continue;
    if (!isManagerLocked && effectiveBranch && oBranch !== effectiveBranch) continue;

    const m = evaluateV696OrderMetrics(o);
    const refDate = resolveV696OrderDateForMode(o, filters.dateMode);
    const inPeriodRange = matchesV696DateRange(refDate, filters.dateFrom, filters.dateTo);

    // Debt obligations (remainingReceivable & remainingPayable) depend ONLY on period + branch + balance > 0;
    // NEVER filter them by bank account (filters.fundSource)!
    if (inPeriodRange) {
      remainingReceivable += m.remainingReceivable;
      remainingPayable += m.remainingPayable;
    }

    let matchOrderGrp = false;
    if (filters.fundSource) {
      matchOrderGrp = Boolean(o.fundAccountGroup && o.fundAccountGroup === filters.fundSource);
      const matchVoucherGrp = voucherGroupsByOrder.get(o.orderCode)?.has(filters.fundSource);
      if (!matchOrderGrp && !matchVoucherGrp) continue;
    }

    calendarOrders.push(o);

    // 12-month trend T1..T12 for targetYear
    if (refDate && Number(refDate.slice(0, 4)) === filters.targetYear) {
      const mo = Number(refDate.slice(5, 7));
      if (mo >= 1 && mo <= 12) {
        trendBuckets[mo - 1].revenue += m.totalReceivable;
        if (!m.hasMissingNet && !m.isPendingPrice) {
          trendBuckets[mo - 1].cost += m.totalNet;
          trendBuckets[mo - 1].profit += m.projectedProfit;
        }
      }
    }

    if (!inPeriodRange) continue;

    if (o.orderCode) periodOrderCodes.add(o.orderCode);
    const orderFundRec = filters.fundSource
      ? (allVerifiedReceiptOrders.has(o.orderCode)
        ? (verifiedReceiptByOrder.get(o.orderCode) || 0)
        : (matchOrderGrp ? m.actualReceived : 0))
      : (m.actualReceived > 0 ? m.actualReceived : (verifiedReceiptByOrder.get(o.orderCode) || 0));
    const orderFundPaid = filters.fundSource
      ? (allVerifiedPaymentOrders.has(o.orderCode)
        ? (verifiedPaymentByOrder.get(o.orderCode) || 0)
        : (matchOrderGrp ? m.actualPaid : 0))
      : (m.actualPaid > 0 ? m.actualPaid : (verifiedPaymentByOrder.get(o.orderCode) || 0));

    totalReceivable += m.totalReceivable;
    actualReceived += orderFundRec;
    actualPaid += orderFundPaid;

    if (m.hasMissingNet) {
      missingNetOrdersCount += 1;
    } else {
      totalNet += m.totalNet;
      projectedProfit += m.projectedProfit;
      realizedProfit += m.realizedProfit;
      const unitKey = mapToV696BranchUnitCode(oBranch);
      if (!isManagerLocked || unitKey === mapToV696BranchUnitCode(effectiveBranch)) {
        branchNetMap.get(unitKey).netProfit += m.realizedProfit;
      }
    }

    periodOrders.push({ ...o, _metrics: m });

    // Top Sales aggregation (Founder & Manager ONLY)
    const sid = rawSid || oProfile?.staffId || '';
    const sKey = sid || oEmail || sanitizeOpsText(o.salesName || '', 60);
    if (sKey) {
      if (!salesAggMap.has(sKey)) {
        const displayName = pickBestStaffDisplayName({
          profile: oProfile,
          orderSalesName: o.salesName,
          email: oEmail,
          staffId: sid,
          fallback: 'Sales'
        });
        salesAggMap.set(sKey, {
          staffId: sid,
          name: displayName,
          salesName: displayName,
          email: oEmail || oProfile?.staffEmail || '',
          branchCode: oBranch,
          branchLabel: oBranch ? formatBranchDisplayLabel(oBranch) : '',
          ordersCount: 0,
          missingNetOrdersCount: 0,
          revenue: 0,
          revenueVnd: 0,
          projectedProfit: 0,
          expectedProfitVnd: 0,
          realizedProfit: 0,
          actualProfitVnd: 0
        });
      } else {
        const existingRec = salesAggMap.get(sKey);
        const betterName = pickBestStaffDisplayName({
          profile: oProfile,
          orderSalesName: o.salesName,
          email: oEmail,
          staffId: sid,
          prevName: existingRec.name,
          fallback: 'Sales'
        });
        existingRec.name = betterName;
        existingRec.salesName = betterName;
      }
      const sRec = salesAggMap.get(sKey);
      sRec.ordersCount += 1;
      sRec.revenue += m.totalReceivable;
      sRec.revenueVnd += m.totalReceivable;
      if (m.hasMissingNet) {
        sRec.missingNetOrdersCount += 1;
      } else if (!m.isPendingPrice) {
        sRec.projectedProfit += m.projectedProfit;
        sRec.expectedProfitVnd += m.projectedProfit;
        sRec.realizedProfit += m.realizedProfit;
        sRec.actualProfitVnd += m.realizedProfit;
      }
    }
  }

  for (const entry of verifiedPeriodReceipts) {
    if (!entry.linkedCode || !periodOrderCodes.has(entry.linkedCode)) {
      actualReceived += entry.amt;
    }
  }
  for (const entry of verifiedPeriodSupplierPayments) {
    if (!entry.linkedCode || !periodOrderCodes.has(entry.linkedCode)) {
      actualPaid += entry.amt;
    }
  }

  const topSales = Array.from(salesAggMap.values())
    .sort((a, b) => {
      if (filters.topSalesSort === 'revenue') {
        return (b.revenue - a.revenue) || (b.realizedProfit - a.realizedProfit) || a.name.localeCompare(b.name, 'vi');
      }
      if (filters.topSalesSort === 'expected_profit') {
        return (b.projectedProfit - a.projectedProfit) || (b.realizedProfit - a.realizedProfit) || (b.revenue - a.revenue) || a.name.localeCompare(b.name, 'vi');
      }
      return (b.realizedProfit - a.realizedProfit) || (b.projectedProfit - a.projectedProfit) || (b.revenue - a.revenue) || a.name.localeCompare(b.name, 'vi');
    })
    .slice(0, 5);

  const overdueMinutes = Math.max(5, Number(config?.financeLiveConfig?.notificationThresholds?.unassignedRequestMinutes) || 30);
  const overdueCutoffMs = nowMs - overdueMinutes * 60_000;
  let overdueCtvRequests = 0;
  for (const row of ctvReqRows) {
    const d = row?.data || {};
    if (!isV696ActiveCtvRequest(d, targetEnv)) continue;
    if (isManagerLocked) {
      const reqBranch = formatCanonicalBranchCode(d.branchCode || d.branch || '');
      if (reqBranch && effectiveBranch && reqBranch !== effectiveBranch) continue;
    } else if (effectiveBranch) {
      const reqBranch = formatCanonicalBranchCode(d.branchCode || d.branch || '');
      if (reqBranch && reqBranch !== effectiveBranch) continue;
    }
    const isClaimed = Boolean(String(d.claimedBySalesEmail || d.assignedSalesEmail || '').trim());
    if (isClaimed) continue;
    const createdMs = Date.parse(d.createdAt || d.submittedAt || '');
    if (Number.isFinite(createdMs) && createdMs <= overdueCutoffMs) {
      overdueCtvRequests += 1;
    }
  }

  return jsonResponse(
    {
      ...baseEnvelope(),
      financialSummary: {
        totalReceivable,
        actualReceived,
        remainingReceivable,
        totalNet,
        actualPaid,
        remainingPayable,
        missingNetOrdersCount
      },
      profitSummary: {
        projectedProfit,
        realizedProfit,
        operatingExpense,
        realizedProfitAfterOpEx: realizedProfit - operatingExpense
      },
      monthlyTrend: trendBuckets,
      branchNetProfits: Array.from(branchNetMap.values()),
      actionQueue: {
        overdueCtvRequests,
        pendingReconcileReceipts,
        missingNetOrders: missingNetOrdersCount
      },
      serviceCalendar: buildV696Calendar(calendarOrders, filters.calendarYm),
      topSales,
      topLoyalCustomers: buildV696TopCustomers(periodOrders, filters.topCustomersSort, 5)
    },
    200,
    corsHeaders
  );
}

/* ==================== RESERVE FUND 2027 (T29-M02 + T35 M35.18 2-WAY DYNAMIC CATALOG) ==================== */

function canMutateReserveFund2027(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (isPilotPersonaReadOnly(actor)) return false;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.PAYMENT || subrole === ACCOUNTING_SUBROLES.TAX) return false;
  const role = String(actor?.staffRole || actor?.role || '').trim().toLowerCase();
  if (['sales', 'ctv', 'tour_operator', 'operator', 'product', 'it', 'manager', 'ceo', 'payment_accountant', 'tax_accountant'].includes(role)) {
    return false;
  }
  return Boolean(
    actor?.isSuperAdmin === true
    || actor?.isFounder === true
    || subrole === ACCOUNTING_SUBROLES.GENERAL
    || actor?.isGeneralAccountant === true
    || ['founder', 'super_admin', 'chief_accountant', 'accountant_general', 'accountant', 'ops_accountant'].includes(role)
  );
}

function buildReserveFundDocId(targetEnv, year, code) {
  return cleanOpsDocId(`${targetEnv}_${year}_${String(code || '').trim().toUpperCase()}`, 80);
}

function extractEnvYearReserveFundDocs(rows = [], targetEnv = 'pilot', year = 2027, { includeArchived = true } = {}) {
  const byCode = new Map();
  for (const r of (Array.isArray(rows) ? rows : [])) {
    const d = r?.data;
    if (!d || typeof d !== 'object' || d.isDeleted === true) continue;
    const dEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (dEnv !== targetEnv) continue;
    if (Number(d.year) !== Number(year)) continue;
    const code = normalizeReserveFundCode(d.code || '', { allowDynamic: true });
    if (!code) continue;
    const candidate = { ...d, code };
    const prev = byCode.get(code);
    if (!prev) {
      byCode.set(code, candidate);
    } else {
      // Deduplicate strictly 1 code = 1 row (prevent duplicate subtotal rows), preferring highest lockVersion / latest updatedAt
      const prevVer = Number(prev.lockVersion) || 0;
      const candVer = Number(candidate.lockVersion) || 0;
      const prevTs = String(prev.updatedAt || '');
      const candTs = String(candidate.updatedAt || '');
      if (candVer > prevVer || (candVer === prevVer && candTs >= prevTs)) {
        byCode.set(code, candidate);
      }
    }
  }
  const list = Array.from(byCode.values()).filter((f) => (
    includeArchived ? true : (f.archived !== true && f.deleted !== true)
  ));
  return list.sort((a, b) => (Number(a.sortOrder || 99) - Number(b.sortOrder || 99)) || a.code.localeCompare(b.code));
}

async function handleReserveFund2027(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const staffId = String(actor?.staffId || '').trim().toUpperCase();
  const email = String(actor?.email || '').trim().toLowerCase();
  const role = String(actor?.staffRole || actor?.role || '').trim().toLowerCase();
  const subrole = resolveAccountingSubrole(actor);
  const canViewReserve = Boolean(
    actor?.isSuperAdmin === true
    || actor?.isFounderViewer === true
    || actor?.isFounder === true
    || actor?.isCeo === true
    || staffId === CEO_STAFF_ID
    || (email && email === CEO_EMAIL)
    || subrole === ACCOUNTING_SUBROLES.GENERAL
    || actor?.isGeneralAccountant === true
    || actor?.isStrictAccountant === true
    || ['founder', 'super_admin', 'ceo', 'chief_accountant', 'accountant', 'ops_accountant', 'accountant_general'].includes(role)
  );
  if (!canViewReserve || subrole === ACCOUNTING_SUBROLES.TAX || subrole === ACCOUNTING_SUBROLES.PAYMENT) {
    return jsonResponse(
      { ok: false, error: 'RESERVE_FUND_FORBIDDEN', message: 'Chỉ Founder, CEO và Kế toán tổng hợp mới được xem Quỹ dự phòng.' },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : Date.now();
  const vnNow = getVnDateParts(nowMs);
  const rawYm = String(body?.ym || body?.targetMonth || '').trim();
  const ymMatch = /^(\d{4})-(\d{1,2})/.exec(rawYm);
  const year = Math.max(2026, Math.min(2099, Math.floor(Number(body?.year || (ymMatch ? ymMatch[1] : vnNow.yyyy)) || Number(vnNow.yyyy) || 2027)));
  const month = Math.max(1, Math.min(12, Math.floor(Number(body?.month || (ymMatch ? ymMatch[2] : vnNow.mm)) || Number(vnNow.mm) || 1)));

  const reserveCfgDocId = cleanOpsDocId(`reserve_fund_2027_${targetEnv}`, 64);
  const [sheetSnap, legacyCfgDoc, dynamicFundRows, bankTxRows, fundLedgerRows, voucherRows] = await Promise.all([
    loadReserveFund2027BudgetsReadThrough({
      env,
      saToken,
      dataEnv: targetEnv,
      year,
      sheetId: body?.sheetId || config?.financeLiveConfig?.reconcile2027SheetId || '',
      forceRefresh: body?.forceRefresh === true,
      nowMs,
      fetcher,
      getReadOnlyToken: (e, f, scope) => getCachedGoogleSaAccessToken(e, scope || RESERVE_FUND_2027_SHEET_SCOPE, f),
      fsGetDocFn: fsGetDoc,
      fsPatchDocFn: fsPatchDoc
    }),
    fsGetDoc(env, saToken, OPS_COLLECTIONS.SYSTEM_CONFIG, reserveCfgDocId, fetcher).catch(() => null),
    listCollectionBounded(env, saToken, RESERVE_FUND_2027_COLLECTION, fetcher, 1, 200).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, fetcher, 2, 300).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.FUND_LEDGERS, fetcher, 2, 300).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher, 2, 300).catch(() => [])
  ]);

  let effectiveBudgets = { ...(sheetSnap?.budgetsByCode || {}) };
  const hasAnySheetBudget = Object.values(effectiveBudgets).some((v) => Number(v) > 0);
  if (!hasAnySheetBudget && legacyCfgDoc?.exists && legacyCfgDoc.data) {
    const legacyRaw = legacyCfgDoc.data.budgetsByCode || legacyCfgDoc.data.budgets || legacyCfgDoc.data;
    if (legacyRaw && typeof legacyRaw === 'object') {
      effectiveBudgets = legacyRaw;
    }
  }

  // Merge Firestore dynamic funds & custom 12-month period allocations using Non-Destructive Drift Resolution
  // Tombstoned (archived/deleted) docs are preserved in fundsCatalog so buildEffectiveFundCatalog NEVER re-seeds them from Sheet!
  const firestoreFunds = extractEnvYearReserveFundDocs(dynamicFundRows, targetEnv, year, { includeArchived: true });
  const fundsCatalog = firestoreFunds.map((fsFund) => {
    if (fsFund.archived === true || fsFund.deleted === true) {
      return { ...fsFund, driftConflict: false, driftStatus: 'in_sync' };
    }
    const sheetBudget = effectiveBudgets[fsFund.code];
    const hasSheetOverride = sheetBudget !== undefined && sheetBudget !== null && Number(sheetBudget) > 0;
    if (hasSheetOverride) {
      const drift = resolveReserveFundSheetDrift({
        firestoreFund: fsFund,
        sheetAnnualBudget: sheetBudget
      });
      return {
        ...fsFund,
        annualBudget: drift.annualBudget,
        monthlyPlan: drift.monthlyPlan || fsFund.monthlyPlan,
        driftConflict: drift.driftConflict,
        driftStatus: drift.status
      };
    }
    return { ...fsFund, driftConflict: false, driftStatus: 'in_sync' };
  });

  // Collect actual reserve fund rows across bank statements, fund ledgers, and verified vouchers (deduplicated by txId/voucherNo)
  const actualTxRows = [];
  const seenKeys = new Set();
  const pushRowIfReserve = (raw, fallbackId = '') => {
    if (!raw || typeof raw !== 'object') return;
    if ((raw.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) return;
    const st = String(raw.status || '').trim().toLowerCase();
    if (raw.isDeleted === true || st === 'voided' || st === 'cancelled' || st === 'deleted' || st === 'pending' || st === 'classified_booking_2026') return;
    if (isPureBooking2026Record(raw) || raw.isBooking2026 === true || Number(raw.booking2026AmountVnd ?? raw.booking2026Amount ?? 0) > 0) return;
    const rawReserveCode = raw.reserveFundCode || raw.dpCode || raw.fundCode || raw.dpFundCode || '';
    const rawCat30 = String(raw.reconcileCategory30 || raw.category30 || raw.categoryId || '').trim().toUpperCase();
    const hasCode = Boolean(
      rawReserveCode
      || rawCat30 === 'QUY_DU_PHONG'
      || (Array.isArray(raw.splits) && raw.splits.length > 0)
      || String(raw.ledgerType || '').toUpperCase() === 'RESERVE_FUND_DP'
    );
    if (!hasCode) return;
    const dedupKey = String(raw.linkedBankTxId || raw.bankTxId || raw.txId || raw.voucherNo || raw.ledgerEntryId || fallbackId || '').trim().toUpperCase();
    if (dedupKey) {
      if (seenKeys.has(dedupKey)) return;
      seenKeys.add(dedupKey);
    }
    actualTxRows.push({
      ...raw,
      txDate: raw.txDate || raw.statementDate || raw.bankStatementDate || raw.voucherDate || raw.entryDate || raw.date || raw.createdAt || '',
      ...(rawReserveCode ? { reserveFundCode: normalizeReserveFundCode(rawReserveCode, { allowDynamic: true }) || rawReserveCode } : {}),
      txId: String(raw.txId || raw.voucherNo || raw.ledgerEntryId || fallbackId || '')
    });
  };

  for (const r of bankTxRows) pushRowIfReserve(r?.data, r?.id);
  for (const r of fundLedgerRows) pushRowIfReserve(r?.data, r?.id);
  for (const r of voucherRows) pushRowIfReserve(r?.data, r?.id);

  const report = computeReserveFund2027Report({
    annualBudgets: effectiveBudgets,
    fundsCatalog,
    actualTxRows,
    year,
    month
  });

  return jsonResponse(
    {
      ok: true,
      action: 'reserve_fund_2027',
      dataEnv: targetEnv,
      year: report.year,
      month: report.month,
      targetMonth: report.targetMonth,
      canEdit: canMutateReserveFund2027(actor),
      snapshot: {
        source: sheetSnap.source,
        stale: sheetSnap.stale === true,
        warning: sheetSnap.warning || '',
        fetchedAt: sheetSnap.fetchedAt || '',
        sheetId: sheetSnap.sheetId,
        tabGid: sheetSnap.tabGid,
        tabName: sheetSnap.tabName,
        range: sheetSnap.range,
        scope: sheetSnap.scope,
        mutatedSheetB2: false
      },
      summary: report,
      items: report.items,
      totals: report.totals
    },
    200,
    corsHeaders
  );
}

async function handleSaveReserveFund2027(env, saToken, actor, body, config, fetcher, corsHeaders) {
  if (!canMutateReserveFund2027(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'RESERVE_FUND_WRITE_FORBIDDEN',
        message: 'Chỉ Founder hoặc Kế toán tổng hợp mới được chỉnh sửa / phân bổ Quỹ dự phòng.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const year = Math.max(2026, Math.min(2099, Math.floor(Number(body?.year) || 2027)));
  const code = normalizeReserveFundCode(body?.code || body?.fundCode || '', { allowDynamic: true });
  if (!code) {
    return jsonResponse(
      { ok: false, error: 'INVALID_RESERVE_FUND_CODE', message: 'Mã quỹ dự phòng không hợp lệ (phải theo dạng DP-*).' },
      400,
      corsHeaders
    );
  }

  const docId = buildReserveFundDocId(targetEnv, year, code);
  const [existingSnap, allRows] = await Promise.all([
    fsGetDoc(env, saToken, RESERVE_FUND_2027_COLLECTION, docId, fetcher).catch(() => null),
    listCollectionBounded(env, saToken, RESERVE_FUND_2027_COLLECTION, fetcher, 1, 200).catch(() => [])
  ]);
  const existing = existingSnap?.data && typeof existingSnap.data === 'object' ? existingSnap.data : null;

  if (!existing && !isDefaultReserveFundCode(code)) {
    return jsonResponse(
      { ok: false, error: 'RESERVE_FUND_NOT_FOUND', message: `Không tìm thấy quỹ dự phòng ${code}.` },
      404,
      corsHeaders
    );
  }

  const currentLockVersion = Math.max(1, Math.floor(Number(existing?.lockVersion) || 1));
  if (body?.expectedLockVersion !== undefined && body?.expectedLockVersion !== null && body?.expectedLockVersion !== '') {
    const expected = Math.floor(Number(body.expectedLockVersion));
    if (Number.isFinite(expected) && expected !== currentLockVersion) {
      return jsonResponse(
        {
          ok: false,
          error: 'RESERVE_FUND_VERSION_CONFLICT',
          currentLockVersion,
          expectedLockVersion: expected,
          currentRecord: existing,
          message: 'Quỹ dự phòng vừa được người khác cập nhật. Vui lòng tải lại trước khi lưu.'
        },
        409,
        corsHeaders
      );
    }
  }

  const defaultDef = RESERVE_FUND_CODES_5.find((x) => x.code === code);
  const nextLabel = sanitizeOpsText(
    body?.label ?? body?.name ?? existing?.label ?? defaultDef?.label ?? code,
    80
  );
  if (!nextLabel) {
    return jsonResponse(
      { ok: false, error: 'EMPTY_RESERVE_FUND_LABEL', message: 'Tên quỹ dự phòng không được để trống.' },
      400,
      corsHeaders
    );
  }

  const fromMonth = Math.max(1, Math.min(12, Math.floor(Number(body?.fromMonth ?? existing?.fromMonth ?? 1) || 1)));
  const toMonth = Math.max(1, Math.min(12, Math.floor(Number(body?.toMonth ?? existing?.toMonth ?? 12) || 12)));
  const lockedMonths = body?.lockedMonths !== undefined ? body.lockedMonths : (existing?.lockedMonths || []);
  const rawAnnual = body?.annualBudget !== undefined ? body.annualBudget : (existing?.annualBudget ?? null);

  const schedule = computeReserveFundMonthlySchedule({
    annualBudget: rawAnnual,
    fromMonth,
    toMonth,
    lockedMonths,
    existingMonthlyPlan: existing?.monthlyPlan || null
  });
  if (!schedule.ok) {
    const status = schedule.errorCode === 'BUDGET_BELOW_LOCKED_MONTHS_SUM' || schedule.errorCode === 'NO_UNLOCKED_MONTHS_IN_RANGE' ? 409 : 400;
    return jsonResponse({ ok: false, error: schedule.errorCode, ...schedule }, status, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const nextLockVersion = existing ? (currentLockVersion + 1) : 2;
  const actorLabel = sanitizeOpsText(actor?.email || actor?.staffId || 'unknown', 120);
  const nextDoc = {
    docId,
    dataEnv: targetEnv,
    year,
    code,
    label: nextLabel,
    isDefault: isDefaultReserveFundCode(code),
    archived: false,
    deleted: false,
    annualBudget: schedule.annualBudget,
    budgetConfigured: schedule.budgetConfigured,
    fromMonth: schedule.fromMonth,
    toMonth: schedule.toMonth,
    lockedMonths: schedule.lockedMonths,
    monthlyPlan: schedule.monthlyPlan,
    lockVersion: nextLockVersion,
    sortOrder: Number.isFinite(Number(existing?.sortOrder))
      ? Number(existing.sortOrder)
      : (defaultDef ? (RESERVE_FUND_CODES_5.indexOf(defaultDef) + 1) : (extractEnvYearReserveFundDocs(allRows, targetEnv, year, { includeArchived: false }).length + 6)),
    createdAt: existing?.createdAt || nowIso,
    createdBy: existing?.createdBy || actorLabel,
    updatedAt: nowIso,
    updatedBy: actorLabel
  };

  await fsPatchDoc(env, saToken, RESERVE_FUND_2027_COLLECTION, docId, nextDoc, null, fetcher);

  // Audit trail
  const auditId = cleanOpsDocId(`audit_rf27_save_${Date.now()}_${code}`, 80);
  await fsPatchDoc(
    env,
    saToken,
    OPS_COLLECTIONS.AUDIT_LOGS,
    auditId,
    {
      auditId,
      dataEnv: targetEnv,
      action: 'save_reserve_fund_2027',
      entityType: 'reserve_fund_2027',
      entityId: code,
      actorEmail: actorLabel,
      actorStaffId: sanitizeOpsText(actor?.staffId || '', 32),
      before: existing ? { label: existing.label, annualBudget: existing.annualBudget, fromMonth: existing.fromMonth, toMonth: existing.toMonth, lockVersion: currentLockVersion } : null,
      after: { label: nextDoc.label, annualBudget: nextDoc.annualBudget, fromMonth: nextDoc.fromMonth, toMonth: nextDoc.toMonth, lockVersion: nextLockVersion },
      createdAt: nowIso
    },
    null,
    fetcher
  ).catch(() => null);

  clearReserveFund2027CacheForTest();

  // 2-Way Google Sheet sync (Fail-Closed if env unconfigured or lacking Editor permission)
  let sheetSync = { ok: false, synced: false, skipped: true, mutatedSheetB2: false, errorCode: 'SHEET_SYNC_SKIPPED' };
  if (body?.syncSheet !== false) {
    const mergedFunds = extractEnvYearReserveFundDocs(allRows, targetEnv, year, { includeArchived: false }).filter((f) => f.code !== code);
    mergedFunds.push(nextDoc);
    sheetSync = await syncReserveFund2027ToGoogleSheet({
      env,
      config,
      sheetId: body?.sheetId || '',
      funds: mergedFunds,
      year,
      isCreateNew: false,
      fetcher,
      getWriteToken: (e, f, scope) => getCachedGoogleSaAccessToken(e, scope || RESERVE_FUND_2027_SHEET_WRITE_SCOPE, f)
    });
    if (!sheetSync.ok && body?.requireSheetSync === true) {
      return jsonResponse(
        { ok: false, error: sheetSync.errorCode, message: sheetSync.message, fund: nextDoc, sheetSync },
        sheetSync.httpStatus === 403 ? 403 : 502,
        corsHeaders
      );
    }
  }

  return jsonResponse(
    {
      ok: true,
      action: 'save_reserve_fund_2027',
      dataEnv: targetEnv,
      year,
      fund: nextDoc,
      lockVersion: nextLockVersion,
      mutatedSheetB2: false,
      sheetSync
    },
    200,
    corsHeaders
  );
}

async function handleCreateReserveFund2027(env, saToken, actor, body, config, fetcher, corsHeaders) {
  if (!canMutateReserveFund2027(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'RESERVE_FUND_WRITE_FORBIDDEN',
        message: 'Chỉ Founder hoặc Kế toán tổng hợp mới được tạo Quỹ dự phòng mới.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const year = Math.max(2026, Math.min(2099, Math.floor(Number(body?.year) || 2027)));
  const label = sanitizeOpsText(body?.label ?? body?.name ?? '', 80);
  if (!label) {
    return jsonResponse(
      { ok: false, error: 'EMPTY_RESERVE_FUND_LABEL', message: 'Tên quỹ dự phòng không được để trống.' },
      400,
      corsHeaders
    );
  }

  const allRows = await listCollectionBounded(env, saToken, RESERVE_FUND_2027_COLLECTION, fetcher, 1, 200).catch(() => []);
  const allEnvYearFunds = extractEnvYearReserveFundDocs(allRows, targetEnv, year, { includeArchived: true });
  const existingFunds = allEnvYearFunds.filter((f) => f.archived !== true && f.deleted !== true);
  const existingCodes = existingFunds.map((f) => f.code);
  const existingSet = new Set(
    allEnvYearFunds.length > 0
      ? existingCodes
      : [...RESERVE_FUND_CODES_5.map((x) => x.code), ...existingCodes]
  );

  let code = '';
  const rawExplicitCode = String(body?.code || body?.fundCode || '').trim();
  if (rawExplicitCode) {
    const normalized = normalizeReserveFundCode(rawExplicitCode, { allowDynamic: true });
    if (!normalized || !isValidDynamicReserveFundCode(normalized)) {
      return jsonResponse(
        { ok: false, error: 'INVALID_RESERVE_FUND_CODE', message: 'Mã quỹ phải bắt đầu bằng DP- và chỉ gồm chữ không dấu, số, dấu gạch ngang.' },
        400,
        corsHeaders
      );
    }
    if (existingSet.has(normalized)) {
      return jsonResponse(
        { ok: false, error: 'RESERVE_FUND_CODE_EXISTS', code: normalized, message: `Mã quỹ ${normalized} đã tồn tại.` },
        409,
        corsHeaders
      );
    }
    code = normalized;
  } else {
    code = generateReserveFundCodeFromName(label, existingCodes);
  }

  const fromMonth = Math.max(1, Math.min(12, Math.floor(Number(body?.fromMonth ?? 1) || 1)));
  const toMonth = Math.max(1, Math.min(12, Math.floor(Number(body?.toMonth ?? 12) || 12)));
  const schedule = computeReserveFundMonthlySchedule({
    annualBudget: body?.annualBudget ?? null,
    fromMonth,
    toMonth,
    lockedMonths: []
  });
  if (!schedule.ok) {
    return jsonResponse({ ok: false, error: schedule.errorCode, ...schedule }, 400, corsHeaders);
  }

  const nowIso = new Date().toISOString();
  const actorLabel = sanitizeOpsText(actor?.email || actor?.staffId || 'unknown', 120);
  const docId = buildReserveFundDocId(targetEnv, year, code);
  const maxSortOrder = existingFunds.reduce((mx, f) => Math.max(mx, Number(f.sortOrder) || 0), RESERVE_FUND_CODES_5.length);
  const newDoc = {
    docId,
    dataEnv: targetEnv,
    year,
    code,
    label,
    isDefault: isDefaultReserveFundCode(code),
    archived: false,
    deleted: false,
    annualBudget: schedule.annualBudget,
    budgetConfigured: schedule.budgetConfigured,
    fromMonth: schedule.fromMonth,
    toMonth: schedule.toMonth,
    lockedMonths: [],
    monthlyPlan: schedule.monthlyPlan,
    lockVersion: 1,
    sortOrder: maxSortOrder + 1,
    createdAt: nowIso,
    createdBy: actorLabel,
    updatedAt: nowIso,
    updatedBy: actorLabel
  };

  await fsPatchDoc(env, saToken, RESERVE_FUND_2027_COLLECTION, docId, newDoc, null, fetcher);

  const auditId = cleanOpsDocId(`audit_rf27_create_${Date.now()}_${code}`, 80);
  await fsPatchDoc(
    env,
    saToken,
    OPS_COLLECTIONS.AUDIT_LOGS,
    auditId,
    {
      auditId,
      dataEnv: targetEnv,
      action: 'create_reserve_fund_2027',
      entityType: 'reserve_fund_2027',
      entityId: code,
      actorEmail: actorLabel,
      actorStaffId: sanitizeOpsText(actor?.staffId || '', 32),
      after: { code: newDoc.code, label: newDoc.label, annualBudget: newDoc.annualBudget, fromMonth: newDoc.fromMonth, toMonth: newDoc.toMonth },
      createdAt: nowIso
    },
    null,
    fetcher
  ).catch(() => null);

  clearReserveFund2027CacheForTest();

  let sheetSync = { ok: false, synced: false, skipped: true, mutatedSheetB2: false, errorCode: 'SHEET_SYNC_SKIPPED' };
  if (body?.syncSheet !== false) {
    const mergedFunds = [...existingFunds, newDoc];
    sheetSync = await syncReserveFund2027ToGoogleSheet({
      env,
      config,
      sheetId: body?.sheetId || '',
      funds: mergedFunds,
      year,
      isCreateNew: true,
      fetcher,
      getWriteToken: (e, f, scope) => getCachedGoogleSaAccessToken(e, scope || RESERVE_FUND_2027_SHEET_WRITE_SCOPE, f)
    });
    if (!sheetSync.ok && body?.requireSheetSync === true) {
      return jsonResponse(
        { ok: false, error: sheetSync.errorCode, message: sheetSync.message, fund: newDoc, sheetSync },
        sheetSync.httpStatus === 403 ? 403 : 502,
        corsHeaders
      );
    }
  }

  return jsonResponse(
    {
      ok: true,
      action: 'create_reserve_fund_2027',
      dataEnv: targetEnv,
      year,
      fund: newDoc,
      code: newDoc.code,
      lockVersion: 1,
      mutatedSheetB2: false,
      sheetSync
    },
    200,
    corsHeaders
  );
}

async function handleDeleteReserveFund2027(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const roResp = assertNotReadOnlyPersona(actor, corsHeaders, {
    errorCode: 'RESERVE_FUND_WRITE_FORBIDDEN',
    message: 'Chế độ xem thử vai trò (Persona) không được xóa hoặc lưu trữ Quỹ dự phòng.'
  });
  if (roResp) return roResp;
  if (!canMutateReserveFund2027(actor)) {
    return jsonResponse(
      {
        ok: false,
        error: 'RESERVE_FUND_WRITE_FORBIDDEN',
        message: 'Chỉ Founder hoặc Kế toán tổng hợp mới được xóa / lưu trữ Quỹ dự phòng.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const year = Math.max(2026, Math.min(2099, Math.floor(Number(body?.year) || 2027)));
  const code = normalizeReserveFundCode(body?.code || body?.fundCode || '', { allowDynamic: true });
  if (!code) {
    return jsonResponse(
      { ok: false, error: 'INVALID_RESERVE_FUND_CODE', message: 'Mã quỹ dự phòng không hợp lệ (phải theo dạng DP-*).' },
      400,
      corsHeaders
    );
  }

  const docId = buildReserveFundDocId(targetEnv, year, code);
  const [existingSnap, allRows, bankTxRows, fundLedgerRows, voucherRows] = await Promise.all([
    fsGetDoc(env, saToken, RESERVE_FUND_2027_COLLECTION, docId, fetcher).catch(() => null),
    listCollectionBounded(env, saToken, RESERVE_FUND_2027_COLLECTION, fetcher, 1, 200).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.BANK_TRANSACTIONS, fetcher, 2, 300).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.FUND_LEDGERS, fetcher, 2, 300).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher, 2, 300).catch(() => [])
  ]);

  const existing = existingSnap?.data && typeof existingSnap.data === 'object' ? existingSnap.data : null;
  if (!existing && !isDefaultReserveFundCode(code)) {
    return jsonResponse(
      { ok: false, error: 'RESERVE_FUND_NOT_FOUND', message: `Không tìm thấy quỹ dự phòng ${code}.` },
      404,
      corsHeaders
    );
  }

  // Check whether ANY historical transaction / voucher / ledger entry exists for this fund code in targetEnv
  let historyCount = 0;
  const checkHistoryRow = (raw) => {
    if (!raw || typeof raw !== 'object') return;
    if ((raw.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) return;
    const st = String(raw.status || '').trim().toLowerCase();
    if (raw.isDeleted === true || st === 'voided' || st === 'cancelled' || st === 'deleted') return;
    const directCode = normalizeReserveFundCode(
      raw.reserveFundCode || raw.dpCode || raw.fundCode || raw.dpFundCode || '',
      { allowDynamic: true }
    );
    if (directCode === code) {
      historyCount += 1;
      return;
    }
    if (Array.isArray(raw.splits)) {
      for (const sp of raw.splits) {
        const spCode = normalizeReserveFundCode(sp?.code || sp?.reserveFundCode || sp?.fundCode || '', { allowDynamic: true });
        if (spCode === code) {
          historyCount += 1;
          return;
        }
      }
    }
  };
  for (const r of bankTxRows) checkHistoryRow(r?.data);
  for (const r of fundLedgerRows) checkHistoryRow(r?.data);
  for (const r of voucherRows) checkHistoryRow(r?.data);

  const hasHistory = historyCount > 0;
  const nowIso = new Date().toISOString();
  const actorLabel = sanitizeOpsText(actor?.email || actor?.staffId || 'unknown', 120);
  const currentLockVersion = Math.max(1, Math.floor(Number(existing?.lockVersion) || 1));
  const nextLockVersion = existing ? (currentLockVersion + 1) : 2;
  const defaultDef = RESERVE_FUND_CODES_5.find((x) => x.code === code);
  const baseLabel = sanitizeOpsText(existing?.label || defaultDef?.label || code, 80);

  const nextDoc = hasHistory
    ? {
        ...(existing || {}),
        docId,
        dataEnv: targetEnv,
        year,
        code,
        label: baseLabel,
        isDefault: isDefaultReserveFundCode(code),
        archived: true,
        deleted: false,
        isDeleted: false,
        hasHistory: true,
        historyCount,
        archivedAt: nowIso,
        archivedBy: actorLabel,
        lockVersion: nextLockVersion,
        updatedAt: nowIso,
        updatedBy: actorLabel
      }
    : {
        ...(existing || {}),
        docId,
        dataEnv: targetEnv,
        year,
        code,
        label: baseLabel,
        isDefault: isDefaultReserveFundCode(code),
        archived: true,
        deleted: true,
        isDeleted: false,
        annualBudget: null,
        budgetConfigured: false,
        monthlyPlan: new Array(12).fill(null),
        hasHistory: false,
        historyCount: 0,
        deletedAt: nowIso,
        deletedBy: actorLabel,
        lockVersion: nextLockVersion,
        updatedAt: nowIso,
        updatedBy: actorLabel
      };

  await fsPatchDoc(env, saToken, RESERVE_FUND_2027_COLLECTION, docId, nextDoc, null, fetcher);

  const auditId = cleanOpsDocId(`audit_rf27_delete_${Date.now()}_${code}`, 80);
  await fsPatchDoc(
    env,
    saToken,
    OPS_COLLECTIONS.AUDIT_LOGS,
    auditId,
    {
      auditId,
      dataEnv: targetEnv,
      action: 'delete_reserve_fund_2027',
      entityType: 'reserve_fund_2027',
      entityId: code,
      actorEmail: actorLabel,
      actorStaffId: sanitizeOpsText(actor?.staffId || '', 32),
      mode: hasHistory ? 'archived' : 'deleted',
      hasHistory,
      historyCount,
      before: existing ? { label: existing.label, annualBudget: existing.annualBudget, archived: existing.archived === true, deleted: existing.deleted === true } : null,
      after: { code, label: nextDoc.label, archived: nextDoc.archived, deleted: nextDoc.deleted, annualBudget: nextDoc.annualBudget ?? null },
      createdAt: nowIso
    },
    null,
    fetcher
  ).catch(() => null);

  clearReserveFund2027CacheForTest();

  let sheetSync = { ok: false, synced: false, skipped: true, mutatedSheetB2: false, errorCode: 'SHEET_SYNC_SKIPPED' };
  if (body?.syncSheet === true) {
    const remainingActive = extractEnvYearReserveFundDocs(allRows, targetEnv, year, { includeArchived: false }).filter((f) => f.code !== code);
    if (remainingActive.length > 0) {
      sheetSync = await syncReserveFund2027ToGoogleSheet({
        env,
        config,
        sheetId: body?.sheetId || '',
        funds: remainingActive,
        year,
        isCreateNew: false,
        fetcher,
        getWriteToken: (e, f, scope) => getCachedGoogleSaAccessToken(e, scope || RESERVE_FUND_2027_SHEET_WRITE_SCOPE, f)
      });
    }
  }

  return jsonResponse(
    {
      ok: true,
      action: 'delete_reserve_fund_2027',
      dataEnv: targetEnv,
      year,
      code,
      mode: hasHistory ? 'archived' : 'deleted',
      hasHistory,
      historyCount,
      deleted: nextDoc.deleted === true,
      archived: nextDoc.archived === true,
      fund: nextDoc,
      lockVersion: nextLockVersion,
      mutatedSheetB2: false,
      sheetSync
    },
    200,
    corsHeaders
  );
}

/* ==================== M05: DEDICATED TAX DASHBOARD OVERVIEW (buildTaxDashboardOverview + 0 SENSITIVE FIELDS) ==================== */

async function handleTaxDashboardOverview(env, saToken, actor, body, config, fetcher, getSubrequestsUsed, corsHeaders) {
  const subrole = resolveAccountingSubrole(actor);
  const role = String(actor?.staffRole || actor?.role || '').trim().toLowerCase();
  const hasTaxPerm = Boolean(
    actor?.isSuperAdmin === true
    || actor?.isFounderViewer === true
    || actor?.isFounder === true
    || role === 'founder'
    || subrole === ACCOUNTING_SUBROLES.TAX
    || subrole === ACCOUNTING_SUBROLES.GENERAL
    || actor?.canManageVatInvoice === true
    || actor?.permissions?.canManageVatInvoice === true
    || actor?.permissions?.col_BK === true
  );
  if (!hasTaxPerm || subrole === ACCOUNTING_SUBROLES.PAYMENT) {
    return jsonResponse(
      {
        ok: false,
        error: 'TAX_DASHBOARD_FORBIDDEN',
        message: 'Chỉ Kế toán Thuế (BK), Kế toán Tổng hợp hoặc Founder mới được xem Dashboard Thuế.'
      },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const nowMs = Number.isFinite(Number(body?.nowMs)) ? Number(body.nowMs) : Date.now();
  const vnTodayIso = getVnDateParts(nowMs).isoDate;
  const rawFilters = body?.filters && typeof body.filters === 'object' ? body.filters : {};
  const filters = {
    ...rawFilters,
    ...(body?.branchCode || body?.branch ? { branchCode: formatCanonicalBranchCode(body.branchCode || body.branch) } : {}),
    ...(body?.ym && /^\d{4}-\d{2}$/.test(String(body.ym).trim()) ? { ym: String(body.ym).trim() } : {}),
    ...(body?.q ? { q: String(body.q) } : {})
  };

  const [orderRows, invRows, voucherRows] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher, 2, 400).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.INVOICE_REQUESTS, fetcher, 2, 400).catch(() => []),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher, 2, 400).catch(() => [])
  ]);

  const orders = orderRows
    .map((r) => ({ ...(r?.data || {}), orderCode: cleanOpsDocId(r?.data?.orderCode || r?.id || '', 40).toUpperCase() }))
    .filter((o) => (o.dataEnv === 'live' ? 'live' : 'pilot') === targetEnv);
  const invoiceRequests = invRows
    .map((r) => ({ ...(r?.data || {}), requestId: r?.data?.requestId || r?.id || '' }))
    .filter((r) => (r.dataEnv === 'live' ? 'live' : 'pilot') === targetEnv);
  const confirmedVouchers = voucherRows
    .map((r) => ({ ...(r?.data || {}), id: r?.id || '' }))
    .filter((v) => (v.dataEnv === 'live' ? 'live' : 'pilot') === targetEnv);

  const overview = buildTaxDashboardOverview({
    orders,
    invoiceRequests,
    confirmedVouchers,
    filters,
    vnTodayIso
  });

  const payload = deepStripKeysV696(
    deepStripRestrictedFieldsForTaxAccountant(
      {
        ok: true,
        action: 'tax_dashboard_overview',
        dataEnv: targetEnv,
        roleKey: resolveRoleDashboardV696RoleKey(actor),
        vnTodayIso,
        subrequestsUsed: getSubrequestsUsed(),
        filters,
        kpiCards: overview.kpiCards,
        priorityToday: overview.priorityToday,
        orderReconciliation: overview.orderReconciliation
      },
      null
    ),
    V696_TAX_FORBIDDEN_KEYS
  );
  return jsonResponse(payload, 200, corsHeaders);
}

/* ==================== ENTRYPOINT ==================== */

export async function onRequestPost(context) {
  const { request, env } = context;
  const rawFetcher = context.fetcher || fetch;
  let firestoreSubrequests = 0;
  const fetcher = (input, init) => {
    const u = typeof input === 'string' ? input : String(input?.url || '');
    if (u.includes('firestore.googleapis.com')) {
      firestoreSubrequests += 1;
    }
    return rawFetcher(input, init);
  };
  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ ok: false, error: 'INVALID_JSON' }, 400, corsHeaders);
  }

  const action = String(body?.action || '').trim().toLowerCase();
  const effectiveHeaders = KPI_ACTIONS.has(action) ? withKpiNoStoreHeaders(corsHeaders) : corsHeaders;

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status, effectiveHeaders);
  }

  // Hard guard: reject any reference to FORBIDDEN_PRICE_SHEET_ID or FORBIDDEN_TEMPLATE_SHEET_IDS across all input fields
  if (await containsForbiddenPriceSheet(body)) {
    return jsonResponse(
      {
        ok: false,
        error: 'FORBIDDEN_PRICE_SHEET_ID',
        message: 'Cam tuyet doi truy cap hoac xuat du lieu lien quan den Sheet Gia goc.'
      },
      403,
      effectiveHeaders
    );
  }
  const isReserveFundAction = action === 'reserve_fund_2027'
    || action === 'save_reserve_fund_2027'
    || action === 'create_reserve_fund_2027'
    || action === 'delete_reserve_fund_2027';
  if (containsForbiddenTemplateSheet(body, 0, env, isReserveFundAction)) {
    return jsonResponse(
      {
        ok: false,
        error: 'FORBIDDEN_TEMPLATE_SHEET_WRITE',
        message: 'Cam tuyet doi ghi hoac chinh sua file Google Trang tinh mau goc Kieu Giang.'
      },
      403,
      effectiveHeaders
    );
  }

  // v6.8.43 (3-Role Accounting Isolation): Block NV006 (Tax) & NV007 (Payment) from P&L / general finance / KPI read / 7-group reports & exports
  // (save_kpi_targets & dry_run_kpi_sheet_sync enforce stricter 7-role Default-Deny RBAC inside their handlers)
  if (
    action !== 'accounting_3role_summary'
    && action !== 'role_dashboard_v696'
    && action !== 'tax_dashboard_overview'
    && action !== 'tax_dashboard'
    && action !== 'save_kpi_targets'
    && action !== 'dry_run_kpi_sheet_sync'
  ) {
    const subroleDeny = assertAccountingSubroleAllowed(auth.actor, [ACCOUNTING_SUBROLES.GENERAL], effectiveHeaders);
    if (subroleDeny) return subroleDeny;
  }

  try {
    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
    if (action === 'role_dashboard_v696') {
      return await handleRoleDashboardV696(
        env,
        auth.saToken,
        auth.actor,
        body,
        config,
        fetcher,
        () => firestoreSubrequests,
        corsHeaders
      );
    }
    if (action === 'tax_dashboard_overview' || action === 'tax_dashboard') {
      return await handleTaxDashboardOverview(
        env,
        auth.saToken,
        auth.actor,
        body,
        config,
        fetcher,
        () => firestoreSubrequests,
        corsHeaders
      );
    }
    if (action === 'accounting_3role_summary') {
      return await handleAccounting3RoleSummary(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'finance_dashboard') {
      return await handleFinanceDashboard(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'hotel_room_nights') {
      return await handleHotelRoomNights(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'excel_export_data') {
      return await handleExcelExportData(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'workspace_dashboard') {
      return await handleWorkspaceDashboard(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'list_kpi_targets' || action === 'kpi') {
      return await handleListKpiTargets(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'save_kpi_targets') {
      return await handleSaveKpiTargets(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'dry_run_kpi_sheet_sync') {
      return await handleDryRunKpiSheetSync(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'export_my_orders_monthly') {
      return await handleExportMyOrdersMonthly(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'export_sales_orders_14') {
      return await handleExportMyOrdersMonthly(
        env,
        auth.saToken,
        auth.actor,
        { ...body, format: 'sales_14' },
        config,
        fetcher,
        corsHeaders
      );
    }
    if (action === 'export_my_orders_google_sheet' || action === 'save_orders_to_google_sheet') {
      return await handleExportMyOrdersMonthly(
        env,
        auth.saToken,
        auth.actor,
        { ...body, mode: 'gsheet', format: body?.format || 'kieu_giang_23' },
        config,
        fetcher,
        corsHeaders
      );
    }
    if (action === 'smart_dashboard') {
      return await handleSmartDashboard(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'unified_summary_report') {
      return await handleUnifiedSummaryReport(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'report_2027_seven_groups') {
      if (body?.unified === true) {
        return await handleUnifiedSummaryReport(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
      }
      return await handleReport2027SevenGroups(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'reserve_fund_2027') {
      return await handleReserveFund2027(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'save_reserve_fund_2027') {
      return await handleSaveReserveFund2027(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'create_reserve_fund_2027') {
      return await handleCreateReserveFund2027(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'delete_reserve_fund_2027') {
      return await handleDeleteReserveFund2027(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    return jsonResponse({ ok: false, error: 'UNKNOWN_ACTION', action }, 400, effectiveHeaders);
  } catch (err) {
    const status = Number(err?.status) || 500;
    return jsonResponse(
      { ok: false, error: err?.code || err?.message || 'INTERNAL_ERROR', message: err?.message || 'INTERNAL_ERROR' },
      status >= 400 && status < 600 ? status : 500,
      effectiveHeaders
    );
  }
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const rawFetcher = context.fetcher || fetch;
  const origin = request.headers.get('Origin') || '';
  if (origin && !isAllowedOrigin(origin, env)) {
    return jsonResponse({ ok: false, error: 'ORIGIN_FORBIDDEN' }, 403);
  }
  const corsHeaders = buildCorsHeaders(origin);
  const url = new URL(request.url);
  const sp = url.searchParams;
  const action = String(sp.get('action') || 'unified_summary_report').trim().toLowerCase();

  const auth = await resolveOpsActor(request, env, rawFetcher);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status, corsHeaders);
  }

  const subroleDeny = assertAccountingSubroleAllowed(auth.actor, [ACCOUNTING_SUBROLES.GENERAL], corsHeaders);
  if (subroleDeny) return subroleDeny;

  const rawOfficeParam = normalizeUnifiedOfficeFilter(sp.get('office') || sp.get('branch') || 'ALL');
  const queryBody = {
    action,
    periodType: sp.get('periodType') || '',
    periodKey: sp.get('periodKey') || sp.get('ym') || '',
    ym: sp.get('ym') || '',
    year: sp.get('year') ? Number(sp.get('year')) : null,
    month: sp.get('month') ? Number(sp.get('month')) : null,
    quarter: sp.get('quarter') ? Number(sp.get('quarter')) : null,
    office: rawOfficeParam,
    branch: rawOfficeParam !== 'ALL' ? rawOfficeParam : '',
    mode: sp.get('mode') || 'actual',
    dataEnv: sp.get('dataEnv') || ''
  };

  try {
    const config = await loadOpsSystemConfig(env, auth.saToken, rawFetcher);
    if (action === 'unified_summary_report') {
      return await handleUnifiedSummaryReport(env, auth.saToken, auth.actor, queryBody, config, rawFetcher, corsHeaders);
    }
    if (action === 'report_2027_seven_groups') {
      return await handleReport2027SevenGroups(env, auth.saToken, auth.actor, queryBody, config, rawFetcher, corsHeaders);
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
