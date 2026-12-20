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
  sanitizeOpsText
} from '../_lib/opsSchema.js';
import {
  resolveOpsActor,
  loadOpsSystemConfig,
  fsListCollection
} from '../_lib/opsFirestore.js';
import {
  VOUCHER_TYPES,
  ACCOUNTING_IMPACTS,
  UNRESOLVED_LOYALTY_STATES,
  sanitizeExcelCellValue,
  computeThreeFinancialMetrics,
  computeCommissionForOrder,
  aggregateHotelRoomNightsByMonth
} from '../_lib/opsFinanceSchema.js';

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
    if (o.status === OPS_ITEM_STATUSES.CANCELLED) continue;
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
