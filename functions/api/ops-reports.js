/**
 * Times Travel CTV v6.8.2 — Finance BI Dashboard, Hotel Room-Nights & RBAC Excel Export Edge API (functions/api/ops-reports.js)
 * Guards:
 *   - resolveOpsActor + loadOpsSystemConfig
 *   - Recursive FORBIDDEN_PRICE_SHEET_ID rejection (403) on every input field
 *   - Strict RBAC scope clamping (Sales own, Manager branch, Accountant/SuperAdmin company)
 *   - Zero financial column leak (totalNet/orderProfit/commission) for Sales without canViewFinancialColumns
 * Actions:
 *   - finance_dashboard: 3-metric separation (orderProfitOperational, netCashFlow, accountingGrossProfit), expense categories & debt/NET alerts
 *   - hotel_room_nights: Room-nights strictly split by actual stayed calendar month (YYYY-MM)
 *   - excel_export_data: RBAC-scoped sheets + permissions + sanitizeExcelCellValue on all string cells
 */
import {
  FORBIDDEN_PRICE_SHEET_ID,
  isForbiddenTargetSheetId,
  isAllowedOrigin,
  jsonResponse
} from '../_lib/edgeAuth.js';
import {
  OPS_COLLECTIONS,
  OPS_ITEM_STATUSES,
  cleanOpsDocId,
  formatCanonicalBranchCode,
  getVnDateParts,
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsGetDoc,
  listCollectionBounded as listCollectionBoundedFs,
  runFirestoreTransaction,
  appendOpsAuditInTx
} from '../_lib/opsFirestore.js';
import {
  VOUCHER_TYPES,
  VOUCHER_SCOPES,
  OPEX_GROUPS,
  OPEX_GROUP_LABELS,
  ACCOUNTING_IMPACTS,
  UNRESOLVED_LOYALTY_STATES,
  sanitizeExcelCellValue,
  computeThreeFinancialMetrics,
  computeCommissionForOrder,
  aggregateHotelRoomNightsByMonth,
  resolveDashboardPeriodsVn,
  computePeriodDelta
} from '../_lib/opsFinanceSchema.js';

const CANONICAL_BRANCH_META = Object.freeze([
  { code: 'VPĐN', label: 'VP Đà Nẵng (VPĐN)' },
  { code: 'VPPT', label: 'VP Phú Thọ (VPPT)' },
  { code: 'VPHN', label: 'VP Hà Nội (VPHN)' },
  { code: 'ONLINE', label: 'Kênh Online (ONLINE)' }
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
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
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

function resolveActorScope(actor) {
  if (actor?.isSuperAdmin || actor?.isAccountant || actor?.canViewAllBranches) return 'company';
  if (actor?.isManager) return 'branch';
  return 'self';
}

function resolveFinancialPermissions(actor) {
  const canViewFinancialColumns = Boolean(
    actor?.isSuperAdmin
    || actor?.isAccountant
    || actor?.isManager
    || actor?.canViewFinancialColumns === true
  );
  return {
    canViewFinancialColumns,
    canViewNet: canViewFinancialColumns,
    canViewCommission: canViewFinancialColumns
  };
}

function resolveClampedFilters(actor, body) {
  const scope = resolveActorScope(actor);
  if (scope === 'self') {
    return {
      scope,
      branchFilter: '',
      branchFold: '',
      salesEmailFilter: String(actor?.email || '').trim().toLowerCase()
    };
  }
  if (scope === 'branch') {
    const forcedBranch = sanitizeOpsText(actor?.branch || '', 40);
    return {
      scope,
      branchFilter: forcedBranch,
      branchFold: foldVi(forcedBranch),
      salesEmailFilter: String(body?.salesEmail || '').trim().toLowerCase()
    };
  }
  const reqBranch = sanitizeOpsText(body?.branch || '', 40);
  return {
    scope,
    branchFilter: reqBranch,
    branchFold: foldVi(reqBranch),
    salesEmailFilter: String(body?.salesEmail || '').trim().toLowerCase()
  };
}

function matchesActorAndFilters(actor, rec, clamped) {
  const recSales = String(rec?.salesEmail || rec?.createdBy || '').trim().toLowerCase();
  const recBranchFold = foldVi(rec?.branch || '');

  if (clamped.scope === 'self') {
    return Boolean(recSales && recSales === actor.email);
  }
  if (clamped.scope === 'branch') {
    const isOwn = Boolean(recSales && recSales === actor.email);
    const branchMatch = !clamped.branchFold || !recBranchFold || recBranchFold === clamped.branchFold;
    if (!isOwn && !branchMatch) return false;
    if (clamped.salesEmailFilter && recSales !== clamped.salesEmailFilter) return false;
    return true;
  }
  // company scope
  if (clamped.branchFold && recBranchFold && recBranchFold !== clamped.branchFold) return false;
  if (clamped.branchFold && !recBranchFold) return false;
  if (clamped.salesEmailFilter && recSales !== clamped.salesEmailFilter) return false;
  return true;
}

function parsePeriodFilter(body = {}) {
  const rawType = String(body?.periodType || '').trim().toLowerCase();
  const rawYear = String(body?.year ?? '').trim();
  const rawMonth = String(body?.month ?? '').trim();
  const rawQuarter = String(body?.quarter ?? '').trim().toUpperCase().replace(/^Q/, '');

  const hasExplicitPeriod = Boolean(rawType || rawYear || rawMonth || rawQuarter);
  if (!hasExplicitPeriod) {
    return { periodType: 'all', year: null, month: null, quarter: null, label: 'all' };
  }

  let periodType = rawType;
  if (!['month', 'quarter', 'year'].includes(periodType)) {
    if (rawMonth) periodType = 'month';
    else if (rawQuarter) periodType = 'quarter';
    else periodType = 'year';
  }

  const now = new Date();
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

  if (!year) year = now.getUTCFullYear();
  if (periodType === 'month' && !month) month = now.getUTCMonth() + 1;
  if (periodType === 'quarter' && !quarter) quarter = Math.floor(now.getUTCMonth() / 3) + 1;

  let label = String(year);
  if (periodType === 'month') label = `${year}-${String(month).padStart(2, '0')}`;
  else if (periodType === 'quarter') label = `${year}-Q${quarter}`;

  return { periodType, year, month, quarter, label };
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
  if (!order) return true;
  return order.status === OPS_ITEM_STATUSES.CANCELLED
    || order.status === 'deleted'
    || order.isDeleted === true;
}

function resolveOrderBranchCode(order) {
  const bc = formatCanonicalBranchCode(order?.branchCode || order?.branch || '');
  return bc || 'VPĐN';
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

/* ==================== ACTION HANDLERS ==================== */

async function handleFinanceDashboard(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const clamped = resolveClampedFilters(actor, body);
  const perms = resolveFinancialPermissions(actor);
  const period = parsePeriodFilter(body);
  const finCfg = config.financeLiveConfig || {};

  const [orderRows, voucherRows] = await Promise.all([
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.VOUCHERS_CASH, fetcher)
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
    const refDate = normalizeIsoDate(order.checkIn || order.createdAt || '');
    if (!matchesPeriod(refDate, period)) continue;
    filteredOrders.push(order);
  }

  const orderCodeSet = new Set(filteredOrders.map((o) => o.orderCode));
  const filteredVouchers = [];
  for (const row of voucherRows) {
    const d = row?.data || {};
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const refDate = normalizeIsoDate(d.voucherDate || d.createdAt || '');
    if (!matchesPeriod(refDate, period)) continue;
    const linkedOrder = String(d.orderCode || '').trim().toUpperCase();
    const inOrderScope = linkedOrder ? orderCodeSet.has(linkedOrder) : matchesActorAndFilters(actor, d, clamped);
    if (!inOrderScope) continue;
    filteredVouchers.push({ voucherId: d.voucherId || row.id, ...d, dataEnv: recEnv });
  }

  const rawMetrics = computeThreeFinancialMetrics(filteredOrders, filteredVouchers, finCfg);

  // Build expense category breakdown from non-voided PC & COST_ADJUST vouchers
  const expenseMap = new Map();
  const configuredCats = Array.isArray(finCfg.expenseCategories) ? finCfg.expenseCategories : [];
  for (const cat of configuredCats) {
    const name = sanitizeOpsText(typeof cat === 'string' ? cat : (cat?.name || cat?.label || ''), 80);
    if (name && !expenseMap.has(name)) {
      expenseMap.set(name, { category: name, totalAmount: 0, count: 0 });
    }
  }
  for (const v of filteredVouchers) {
    if (!v || v.status === 'voided') continue;
    const isExpense = v.voucherType === VOUCHER_TYPES.PAYMENT
      || (v.voucherType === VOUCHER_TYPES.ADJUSTMENT && v.accountingImpact === ACCOUNTING_IMPACTS.COST_ADJUST);
    if (!isExpense) continue;
    const catName = sanitizeOpsText(v.expenseCategory || v.category || 'Chi phi khac', 80) || 'Chi phi khac';
    if (!expenseMap.has(catName)) {
      expenseMap.set(catName, { category: catName, totalAmount: 0, count: 0 });
    }
    const entry = expenseMap.get(catName);
    entry.totalAmount += Math.abs(Math.round(Number(v.signedAmount ?? v.amount) || 0));
    entry.count += 1;
  }
  const expenseBreakdown = perms.canViewFinancialColumns
    ? Array.from(expenseMap.values()).sort((a, b) => b.totalAmount - a.totalAmount)
    : [];

  // Build alerts: missing NET, debt / overdue receivable, unresolved loyalty
  const todayIso = new Date().toISOString().slice(0, 10);
  const debtThreshold = Math.max(0, Number(finCfg.debtAlertThresholdVnd) || 0);
  const missingNetOrders = [];
  const debtWarningOrders = [];
  const unresolvedLoyaltyOrders = [];
  let lockedOrdersCount = 0;
  let activeOrdersCount = 0;

  for (const o of filteredOrders) {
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

    const tr = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    const ar = Math.max(0, Math.round(Number(o.actualReceived) || 0));
    const remaining = Math.max(0, tr - ar);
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

  const metrics = perms.canViewFinancialColumns
    ? rawMetrics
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

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    scope: clamped.scope,
    permissions: perms,
    period,
    filters: {
      branch: clamped.branchFilter,
      salesEmail: clamped.salesEmailFilter
    },
    counts: {
      totalOrders: filteredOrders.length,
      activeOrders: activeOrdersCount,
      lockedOrders: lockedOrdersCount,
      vouchersCount: filteredVouchers.length
    },
    orderProfitOperational: metrics.orderProfitOperational,
    netCashFlow: metrics.netCashFlow,
    accountingGrossProfit: metrics.accountingGrossProfit,
    metrics,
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
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDERS, fetcher),
    listCollectionBounded(env, saToken, OPS_COLLECTIONS.ORDER_ITEMS, fetcher)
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
  const aggregated = aggregateHotelRoomNightsByMonth(filteredOrders, itemsByOrder, {
    yearFilter,
    monthFilter
  });

  const totalRoomNights = aggregated.rows.reduce((sum, r) => sum + (Number(r.totalRoomNights) || 0), 0);

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    scope: clamped.scope,
    filters: {
      yearFilter,
      monthFilter,
      branch: clamped.branchFilter,
      salesEmail: clamped.salesEmailFilter
    },
    rows: aggregated.rows,
    months: aggregated.months,
    monthTotals: aggregated.monthTotals,
    totalRoomNights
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
      makeCol('actualPaid', 'Thuc chi NCC', { type: 'number', width: 18, requiresFinance: true }),
      makeCol('orderProfit', 'Lai don hang', { type: 'number', width: 18, requiresFinance: true, requiresNet: true }),
      makeCol('netMissingCount', 'Dong thieu NET', { type: 'number', width: 14, requiresFinance: true, requiresNet: true }),
      makeCol('commission', 'Hoa hong Sales', { type: 'number', width: 18, requiresFinance: true, requiresCommission: true }),
      makeCol('companyRetainedAmount', 'Cong ty giu lai', { type: 'number', width: 18, requiresFinance: true, requiresCommission: true })
    );
  }

  const orderExportRows = filteredOrders.map((o) => {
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
      baseRow.actualPaid = Math.max(0, Math.round(Number(o.actualPaid) || 0));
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
  const itemsByOrder = collectItemsByOrder(itemRows);
  const yearFilter = period.year ? String(period.year) : '';
  const monthFilter = period.periodType === 'month' && period.year && period.month
    ? `${period.year}-${String(period.month).padStart(2, '0')}`
    : '';
  const rnAgg = aggregateHotelRoomNightsByMonth(filteredOrders, itemsByOrder, { yearFilter, monthFilter });

  const rnColumns = [
    makeCol('supplierCode', 'Ma NCC', { width: 16 }),
    makeCol('supplierName', 'Ten khach san', { width: 30 }),
    ...rnAgg.months.map((ym) => makeCol(ym, ym, { type: 'number', width: 12 })),
    makeCol('totalRoomNights', 'Tong Room night', { type: 'number', width: 16 })
  ];
  const rnRows = rnAgg.rows.map((r) => {
    const out = {
      supplierCode: sanitizeExcelCellValue(r.supplierCode || ''),
      supplierName: sanitizeExcelCellValue(r.supplierName || '')
    };
    for (const ym of rnAgg.months) {
      out[ym] = Number(r.byMonth?.[ym] || 0);
    }
    out.totalRoomNights = Number(r.totalRoomNights || 0);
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
      if (recEnv !== targetEnv) continue;
      const refDate = normalizeIsoDate(d.voucherDate || d.createdAt || '');
      if (!matchesPeriod(refDate, period)) continue;
      const linkedOrder = String(d.orderCode || '').trim().toUpperCase();
      const inScope = linkedOrder ? orderCodeSet.has(linkedOrder) : matchesActorAndFilters(actor, d, clamped);
      if (!inScope) continue;
      filteredVouchers.push({ voucherId: d.voucherId || row.id, ...d });
    }

    const finMetrics = computeThreeFinancialMetrics(filteredOrders, filteredVouchers, finCfg);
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
    sheets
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

async function handleListKpiTargets(env, saToken, actor, body, config, fetcher, corsHeaders) {
  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const ym = normalizeYm(body?.ym || body?.month);
  const docId = `${targetEnv}_${ym}`;
  const isManagerView = Boolean(actor.isSuperAdmin || actor.isManager || actor.isAccountant);

  const [kpiSnap, staffRows] = await Promise.all([
    fsGetDoc(env, saToken, OPS_COLLECTIONS.KPI_TARGETS, docId, fetcher).catch(() => null),
    isManagerView
      ? listCollectionBounded(env, saToken, OPS_COLLECTIONS.STAFF_PROFILES, fetcher, 2, 250).catch(() => [])
      : Promise.resolve([])
  ]);

  const rawTargets = (kpiSnap?.data?.targets && typeof kpiSnap.data.targets === 'object')
    ? kpiSnap.data.targets
    : {};
  const staff = buildStaffLookups(staffRows);

  if (!isManagerView) {
    const mySid = sanitizeOpsText(actor.staffId || '', 16).toUpperCase();
    const myTarget = (mySid && rawTargets[mySid]) ? { [mySid]: rawTargets[mySid] } : {};
    return jsonResponse({
      ok: true,
      dataEnv: targetEnv,
      ym,
      docId,
      canEdit: false,
      targets: myTarget,
      staffList: [],
      updatedAt: kpiSnap?.data?.updatedAt || '',
      updatedBy: kpiSnap?.data?.updatedBy || ''
    }, 200, corsHeaders);
  }

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    ym,
    docId,
    canEdit: true,
    targets: rawTargets,
    staffList: staff.list,
    updatedAt: kpiSnap?.data?.updatedAt || '',
    updatedBy: kpiSnap?.data?.updatedBy || ''
  }, 200, corsHeaders);
}

async function handleSaveKpiTargets(env, saToken, actor, body, config, fetcher, corsHeaders) {
  if (!actor.isSuperAdmin && !actor.isManager && !actor.isAccountant) {
    return jsonResponse(
      { ok: false, error: 'KPI_FORBIDDEN', message: 'Chi Quan ly, Ke toan hoac SuperAdmin moi duoc giao chi tieu KPI.' },
      403,
      corsHeaders
    );
  }

  const targetEnv = body?.dataEnv === 'live'
    ? 'live'
    : (body?.dataEnv === 'pilot' ? 'pilot' : config.activeDataEnv);
  const ym = normalizeYm(body?.ym || body?.month);
  const docId = cleanOpsDocId(`${targetEnv}_${ym}`, 48);

  const rawInput = body?.targets;
  const normalizedTargets = {};
  const entries = Array.isArray(rawInput)
    ? rawInput
    : (rawInput && typeof rawInput === 'object'
      ? Object.entries(rawInput).map(([k, v]) => ({ staffId: k, ...(v && typeof v === 'object' ? v : { targetProfitVnd: v }) }))
      : []);

  for (const item of entries) {
    const staffId = sanitizeOpsText(item?.staffId || '', 16).toUpperCase();
    if (!staffId) continue;
    const rawProfit = item?.targetProfitVnd;
    const hasProfit = rawProfit !== '' && rawProfit !== null && rawProfit !== undefined;
    const targetProfitVnd = hasProfit ? Math.max(0, Math.round(Number(rawProfit) || 0)) : null;
    const rawOrders = item?.targetOrdersCount;
    const hasOrders = rawOrders !== '' && rawOrders !== null && rawOrders !== undefined;
    const targetOrdersCount = hasOrders ? Math.max(0, Math.round(Number(rawOrders) || 0)) : null;

    if (targetProfitVnd === null && targetOrdersCount === null) continue;
    normalizedTargets[staffId] = {
      staffId,
      staffName: sanitizeOpsText(item?.staffName || '', 80),
      staffEmail: sanitizeOpsText(item?.staffEmail || '', 120).toLowerCase(),
      branchCode: formatCanonicalBranchCode(item?.branchCode || item?.branch || '') || '',
      targetProfitVnd,
      targetOrdersCount,
      note: sanitizeOpsText(item?.note || '', 200)
    };
  }

  const nowIso = new Date().toISOString();
  const saved = await runFirestoreTransaction(env, saToken, async (tx) => {
    const doc = {
      docId,
      dataEnv: targetEnv,
      ym,
      targets: normalizedTargets,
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
      detail: { ym, staffCount: Object.keys(normalizedTargets).length }
    });
    return doc;
  }, { fetcher });

  return jsonResponse({
    ok: true,
    dataEnv: targetEnv,
    ym,
    docId,
    targets: saved.targets,
    updatedAt: saved.updatedAt,
    updatedBy: saved.updatedBy
  }, 200, corsHeaders);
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
  const kpiTargets = (kpiSnap?.data?.targets && typeof kpiSnap.data.targets === 'object')
    ? kpiSnap.data.targets
    : {};

  // Collect all active (non-cancelled, non-deleted) orders in targetEnv
  const activeOrders = [];
  for (const row of orderRows) {
    const d = row?.data || {};
    const orderCode = String(d.orderCode || row.id || '').trim().toUpperCase();
    if (!orderCode) continue;
    const recEnv = d.dataEnv === 'live' ? 'live' : 'pilot';
    if (recEnv !== targetEnv) continue;
    const order = { ...d, orderCode, dataEnv: recEnv };
    if (isOrderInactive(order)) continue;
    order._dateIso = toVnIsoDate(order.createdAt || order.orderDate || order.checkIn || '');
    order._branchCode = resolveOrderBranchCode(order);
    activeOrders.push(order);
  }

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
      } else if (hasCode && st === OPS_ITEM_STATUSES.CONFIRMED && o.codeReturnedToCustomer !== true && o.guestNotified !== true) {
        hasCodeUnreturnedCount += 1;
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

    const myCurrFin = computeThreeFinancialMetrics(myOrdersCurr, [], finCfg);
    const myPrevFin = computeThreeFinancialMetrics(myOrdersPrev, [], finCfg);

    const myKpiRec = (actorStaffId && kpiTargets[actorStaffId])
      || Object.values(kpiTargets).find((t) => actorEmail && String(t?.staffEmail || '').toLowerCase() === actorEmail)
      || null;
    const myKpiTargetVnd = myKpiRec && Number(myKpiRec.targetProfitVnd) > 0 ? Math.round(Number(myKpiRec.targetProfitVnd)) : null;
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
      } else {
        commissionPendingCount += 1;
      }
      if (estimatedCommissionVnd !== null) {
        const c = computeCommissionForOrder(o, finCfg);
        if (c.salesCommissionAmount !== null) estimatedCommissionVnd += c.salesCommissionAmount;
      }
    }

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
        hasCodeUnreturnedCount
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
      }
    }, 200, corsHeaders);
  }

  /* ---------- CASE B: MANAGER / SUPERADMIN / ACCOUNTANT VIEW ---------- */
  const clamped = resolveClampedFilters(actor, body);
  const clampedBranchCode = clamped.branchFilter ? formatCanonicalBranchCode(clamped.branchFilter) : '';

  const scopedOrdersAll = activeOrders.filter((o) => {
    if (clampedBranchCode && o._branchCode !== clampedBranchCode) return false;
    return true;
  });

  const ordersCurr = scopedOrdersAll.filter((o) => o._dateIso && o._dateIso >= periods.currStart && o._dateIso <= periods.currEnd);
  const ordersPrev = scopedOrdersAll.filter((o) => o._dateIso && o._dateIso >= periods.prevStart && o._dateIso <= periods.prevEnd);

  const vouchersCurr = [];
  const vouchersPrev = [];
  for (const row of voucherRows) {
    const v = row?.data || {};
    if (v.status === 'voided') continue;
    const vEnv = v.dataEnv === 'live' ? 'live' : 'pilot';
    if (vEnv !== targetEnv) continue;
    if (clampedBranchCode && v.branch) {
      const vb = formatCanonicalBranchCode(v.branch);
      if (vb && vb !== clampedBranchCode) continue;
    }
    const vDate = toVnIsoDate(v.voucherDate || v.createdAt || '');
    if (!vDate) continue;
    const rec = { voucherNo: v.voucherNo || row.id, ...v };
    if (vDate >= periods.currStart && vDate <= periods.currEnd) vouchersCurr.push(rec);
    else if (vDate >= periods.prevStart && vDate <= periods.prevEnd) vouchersPrev.push(rec);
  }

  const currFin = computeThreeFinancialMetrics(ordersCurr, vouchersCurr, finCfg);
  const prevFin = computeThreeFinancialMetrics(ordersPrev, vouchersPrev, finCfg);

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
  let unsentOrdersCount = 0;
  let pendingCommissionCount = 0;
  let pendingDeleteRequestsCount = 0;
  let allUnresolvedLoyalty = 0;
  for (const o of scopedOrdersAll) {
    if (Number(o.netMissingCount || 0) > 0 || o.orderProfit === null || o.orderProfit === undefined) {
      missingNetCount += 1;
    }
    const tr = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    const ar = Math.max(0, Math.round(Number(o.actualReceived) || 0));
    const ci = normalizeIsoDate(o.checkIn || '');
    if (tr > ar && ci && ci <= todayIso) overdueDebtCount += 1;
    const st = String(o.status || '').toLowerCase();
    if (st === OPS_ITEM_STATUSES.WAITING_SUPPLIER) waitingCodeCount += 1;
    if (st === OPS_ITEM_STATUSES.DRAFT_UNSENT || st === OPS_ITEM_STATUSES.SEND_ERROR) unsentOrdersCount += 1;
    if (o.isLocked !== true && String(o.commissionStatus || '').toLowerCase() !== 'approved') pendingCommissionCount += 1;
    if (o.deleteRequested === true) pendingDeleteRequestsCount += 1;
    if (UNRESOLVED_LOYALTY_STATES.includes(o.loyaltySyncState)) allUnresolvedLoyalty += 1;
  }

  const attentionPoints = {
    missingNetCount,
    overdueDebtCount,
    waitingCodeCount,
    unsentOrdersCount,
    pendingCommissionCount,
    pendingDeleteRequestsCount,
    unresolvedLoyaltyCount: allUnresolvedLoyalty,
    items: [
      { key: 'missing_net', label: 'Đơn thiếu giá NET', count: missingNetCount, tone: missingNetCount > 0 ? 'warn' : 'ok', targetRoute: 'orders', filterParams: {} },
      { key: 'overdue_debt', label: 'Công nợ quá hạn check-in', count: overdueDebtCount, tone: overdueDebtCount > 0 ? 'danger' : 'ok', targetRoute: 'orders', filterParams: {} },
      { key: 'waiting_code', label: 'Chờ NCC trả CODE', count: waitingCodeCount, tone: waitingCodeCount > 0 ? 'warn' : 'ok', targetRoute: 'orders', filterParams: { status: 'waiting_supplier' } },
      { key: 'unsent_orders', label: 'Đơn nháp chưa gửi / lỗi gửi', count: unsentOrdersCount, tone: unsentOrdersCount > 0 ? 'warn' : 'ok', targetRoute: 'orders', filterParams: { status: 'draft_unsent' } },
      { key: 'pending_commission', label: 'Chờ chốt hoa hồng', count: pendingCommissionCount, tone: pendingCommissionCount > 0 ? 'neutral' : 'ok', targetRoute: 'finance', filterParams: { subTab: 'commissions' } },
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
        staffName: sanitizeOpsText(o.salesName || profile?.staffName || email.split('@')[0] || staffId || 'Nhân viên', 80),
        staffEmail: email || profile?.staffEmail || '',
        branchCode: o._branchCode || profile?.branchCode || 'VPĐN',
        orderProfit: 0,
        totalReceivable: 0,
        ordersCount: 0,
        incompleteNetCount: 0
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
    const targetProfitVnd = kpiRec && Number(kpiRec.targetProfitVnd) > 0
      ? Math.round(Number(kpiRec.targetProfitVnd))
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
    topCustomers
  }, 200, corsHeaders);
}

/* ==================== ENTRYPOINT ==================== */

export async function onRequestPost(context) {
  const { request, env } = context;
  const fetcher = context.fetcher || fetch;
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

  const auth = await resolveOpsActor(request, env, fetcher);
  if (!auth.ok) {
    return jsonResponse({ ok: false, error: auth.error }, auth.status, corsHeaders);
  }

  // Hard guard: reject any reference to FORBIDDEN_PRICE_SHEET_ID across all input fields
  if (await containsForbiddenPriceSheet(body)) {
    return jsonResponse(
      {
        ok: false,
        error: 'FORBIDDEN_PRICE_SHEET_ID',
        message: 'Cam tuyet doi truy cap hoac xuat du lieu lien quan den Sheet Gia goc.'
      },
      403,
      corsHeaders
    );
  }

  const action = String(body?.action || '').trim().toLowerCase();
  try {
    const config = await loadOpsSystemConfig(env, auth.saToken, fetcher);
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
    if (action === 'list_kpi_targets') {
      return await handleListKpiTargets(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
    }
    if (action === 'save_kpi_targets') {
      return await handleSaveKpiTargets(env, auth.saToken, auth.actor, body, config, fetcher, corsHeaders);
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
