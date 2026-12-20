/**
 * Times Travel CTV v6.8.2 — Pure Accounting, Reconciliation, Commission, BI & Go-Live 7-Gate Schema
 * Zero-dependency ES module shared across Cloudflare Edge Functions & Node tests.
 */
import {
  OPS_LOYALTY_STATES,
  getVnDateParts,
  parseIsoDateParts,
  sanitizeOpsText,
  splitRoomNightsByMonth
} from './opsSchema.js';

export const VOUCHER_TYPES = Object.freeze({
  RECEIPT: 'PT',
  PAYMENT: 'PC',
  ADJUSTMENT: 'ADJ'
});

export const VOUCHER_SCOPES = Object.freeze({
  ORDER_PAYMENT: 'order_payment',
  OPERATING_EXPENSE: 'operating_expense'
});

export const OPEX_GROUPS = Object.freeze({
  SALARY: 'OPEX_SALARY',
  OFFICE: 'OPEX_OFFICE',
  MARKETING: 'OPEX_MARKETING',
  OTHER: 'OPEX_OTHER'
});

export const OPEX_GROUP_LABELS = Object.freeze({
  OPEX_SALARY: 'Lương & nhân sự',
  OPEX_OFFICE: 'Văn phòng & cố định',
  OPEX_MARKETING: 'Marketing & quảng cáo',
  OPEX_OTHER: 'Chi phí vận hành khác'
});

export const ACCOUNTING_IMPACTS = Object.freeze({
  CASH_ONLY: 'CASH_ONLY',
  REVENUE_ADJUST: 'REVENUE_ADJUST',
  COST_ADJUST: 'COST_ADJUST'
});

export const BANK_TX_DIRECTIONS = Object.freeze({
  IN: 'IN',
  OUT: 'OUT'
});

export const ALLOCATION_STATUSES = Object.freeze({
  ACTIVE: 'ACTIVE',
  REVERSED: 'REVERSED'
});

export const REVERSAL_MODES = Object.freeze({
  KEEP_GRACE_24H: 'KEEP_GRACE_24H',
  REVERSE_NOW: 'REVERSE_NOW'
});

export const INVOICE_STATUSES = Object.freeze({
  REQUESTED: 'requested',
  VERIFIED: 'verified',
  ISSUED: 'issued',
  REJECTED: 'rejected'
});

export const UNRESOLVED_LOYALTY_STATES = Object.freeze([
  OPS_LOYALTY_STATES.PENDING_CREDIT,
  OPS_LOYALTY_STATES.REVERSAL_PENDING_REVIEW,
  OPS_LOYALTY_STATES.ADJUSTMENT_PENDING
]);

export function stripXmlControlChars(raw) {
  return String(raw ?? '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}

export function sanitizeExcelCellValue(raw, maxLen = 400) {
  const clean = stripXmlControlChars(raw).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!clean) return '';
  const trimmed = clean.length > maxLen ? clean.slice(0, maxLen) : clean;
  if (/^\s*[=+\-@\t\r]/.test(trimmed)) {
    return `'${trimmed}`;
  }
  return trimmed;
}

export function normalizeVoucherType(raw) {
  const u = String(raw || '').trim().toUpperCase();
  if (u === 'PT' || u === 'RECEIPT') return VOUCHER_TYPES.RECEIPT;
  if (u === 'PC' || u === 'PAYMENT') return VOUCHER_TYPES.PAYMENT;
  if (u === 'ADJ' || u === 'ADJUSTMENT') return VOUCHER_TYPES.ADJUSTMENT;
  return VOUCHER_TYPES.RECEIPT;
}

export function normalizeAccountingImpact(voucherType, rawImpact) {
  const vt = normalizeVoucherType(voucherType);
  if (vt !== VOUCHER_TYPES.ADJUSTMENT) return ACCOUNTING_IMPACTS.CASH_ONLY;
  const u = String(rawImpact || '').trim().toUpperCase();
  if (u === ACCOUNTING_IMPACTS.REVENUE_ADJUST) return ACCOUNTING_IMPACTS.REVENUE_ADJUST;
  if (u === ACCOUNTING_IMPACTS.COST_ADJUST) return ACCOUNTING_IMPACTS.COST_ADJUST;
  return ACCOUNTING_IMPACTS.CASH_ONLY;
}

/**
 * Pure 3-metric separation required by Chị Linh (Questions 9 & 11):
 *   1. Order Profit (operational): Sum(totalReceivable - totalNet) ONLY across orders with complete NET
 *   2. Net Cash Flow (treasury): Sum(actualReceived) - Sum(actualPaid)
 *   3. Accounting Gross Profit (VAT & ADJ aware): computed ONLY when financeLiveConfig.vatRuleConfigured === true
 */
export function computeThreeFinancialMetrics(orders = [], vouchers = [], financeLiveConfig = {}) {
  let totalReceivable = 0;
  let actualReceived = 0;
  let remainingReceivable = 0;
  let totalNetComplete = 0;
  let totalReceivableComplete = 0;
  let totalPayable = 0;
  let actualPaid = 0;
  let incompleteNetOrdersCount = 0;

  for (const o of (Array.isArray(orders) ? orders : [])) {
    if (!o || o.status === 'cancelled' || o.status === 'deleted' || o.isDeleted === true) continue;
    const tr = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    const ar = Math.max(0, Math.round(Number(o.actualReceived) || 0));
    const tp = Math.max(0, Math.round(Number(o.totalPayable ?? o.totalNet) || 0));
    const ap = Math.max(0, Math.round(Number(o.actualPaid) || 0));
    totalReceivable += tr;
    actualReceived += ar;
    remainingReceivable += Math.max(0, tr - ar);
    totalPayable += tp;
    actualPaid += ap;
    if (Number(o.netMissingCount || 0) === 0 && o.orderProfit !== null && o.orderProfit !== undefined) {
      totalReceivableComplete += tr;
      totalNetComplete += Math.max(0, Math.round(Number(o.totalNet) || 0));
    } else {
      incompleteNetOrdersCount += 1;
    }
  }

  let revenueAdjustments = 0;
  let costAdjustments = 0;
  const operatingExpensesByGroup = {
    OPEX_SALARY: 0,
    OPEX_OFFICE: 0,
    OPEX_MARKETING: 0,
    OPEX_OTHER: 0
  };
  let operatingExpenseTotal = 0;
  for (const v of (Array.isArray(vouchers) ? vouchers : [])) {
    if (!v || v.status === 'voided') continue;
    if (v.voucherType === VOUCHER_TYPES.ADJUSTMENT) {
      const amt = Math.round(Number(v.signedAmount ?? v.amount) || 0);
      if (v.accountingImpact === ACCOUNTING_IMPACTS.REVENUE_ADJUST) revenueAdjustments += amt;
      else if (v.accountingImpact === ACCOUNTING_IMPACTS.COST_ADJUST) costAdjustments += amt;
      continue;
    }
    // Strictly isolate Operating Expenses (voucherScope === 'operating_expense') from Supplier Order Payments ('order_payment')
    if (v.voucherType === VOUCHER_TYPES.PAYMENT && v.voucherScope === VOUCHER_SCOPES.OPERATING_EXPENSE && !v.orderCode) {
      const opAmt = Math.max(0, Math.round(Number(v.amount) || 0));
      const grp = OPEX_GROUP_LABELS[v.opexGroup] ? v.opexGroup : OPEX_GROUPS.OTHER;
      operatingExpensesByGroup[grp] += opAmt;
      operatingExpenseTotal += opAmt;
    }
  }

  const orderProfitOperational = totalReceivableComplete - totalNetComplete;
  const profitAfterOperatingExpenses = orderProfitOperational - operatingExpenseTotal;
  const netCashFlow = actualReceived - actualPaid;

  const cfg = financeLiveConfig && typeof financeLiveConfig === 'object' ? financeLiveConfig : {};
  const vatConfigured = cfg.vatRuleConfigured === true;
  const vatRate = Math.max(0, Math.min(0.3, Number(cfg.vatRate) || 0));
  const vatMethod = String(cfg.vatMethod || 'margin_included').toLowerCase(); // 'margin_included' | 'gross_included' | 'excluded'

  let accountingGrossProfit = null;
  let vatAmountEstimated = null;
  const adjustedRevenue = totalReceivableComplete + revenueAdjustments;
  const adjustedCost = totalNetComplete + costAdjustments;

  if (vatConfigured) {
    const rawSpread = adjustedRevenue - adjustedCost;
    if (vatMethod === 'excluded' || vatRate === 0) {
      vatAmountEstimated = 0;
      accountingGrossProfit = rawSpread;
    } else if (vatMethod === 'gross_included') {
      const revExVat = Math.round(adjustedRevenue / (1 + vatRate));
      const costExVat = Math.round(adjustedCost / (1 + vatRate));
      vatAmountEstimated = (adjustedRevenue - revExVat) - (adjustedCost - costExVat);
      accountingGrossProfit = revExVat - costExVat;
    } else {
      // margin_included (Vietnam tour/agency margin VAT method)
      vatAmountEstimated = rawSpread > 0 ? Math.round(rawSpread - (rawSpread / (1 + vatRate))) : 0;
      accountingGrossProfit = rawSpread - vatAmountEstimated;
    }
  }

  return {
    totalReceivable,
    actualReceived,
    remainingReceivable,
    totalPayable,
    actualPaid,
    incompleteNetOrdersCount,
    orderProfitOperational,
    operatingExpenseTotal,
    operatingExpensesByGroup,
    profitAfterOperatingExpenses,
    netCashFlow,
    revenueAdjustments,
    costAdjustments,
    vatConfigured,
    vatRate,
    vatMethod,
    vatAmountEstimated,
    accountingGrossProfit
  };
}

/**
 * Evaluate dynamic commission for an order (NEVER hardcodes unapproved percentages).
 */
export function computeCommissionForOrder(order = {}, financeLiveConfig = {}) {
  const cfg = financeLiveConfig && typeof financeLiveConfig === 'object' ? financeLiveConfig : {};
  const missingReasons = [];
  if (Number(order.netMissingCount || 0) > 0 || order.orderProfit === null || order.orderProfit === undefined) {
    missingReasons.push('ORDER_NET_INCOMPLETE');
  }
  if (UNRESOLVED_LOYALTY_STATES.includes(order.loyaltySyncState)) {
    missingReasons.push('LOYALTY_GRACE_UNRESOLVED');
  }

  const ruleConfigured = cfg.commissionRuleConfigured === true;
  const baseProfit = order.orderProfit !== null && order.orderProfit !== undefined
    ? Math.round(Number(order.orderProfit) || 0)
    : null;
  const salesRatePct = Number(cfg.salesCommissionRatePct);
  const companyRetainPct = Number(cfg.companyRetainPct);

  let salesCommissionAmount = null;
  let companyRetainedAmount = null;
  if (ruleConfigured && baseProfit !== null && Number.isFinite(salesRatePct) && salesRatePct >= 0 && salesRatePct <= 100) {
    salesCommissionAmount = baseProfit > 0 ? Math.round((baseProfit * salesRatePct) / 100) : 0;
    const retainPct = Number.isFinite(companyRetainPct) ? companyRetainPct : (100 - salesRatePct);
    companyRetainedAmount = baseProfit > 0 ? Math.round((baseProfit * retainPct) / 100) : 0;
  }

  const canAccountantApprove = order.status !== 'cancelled' && order.status !== 'deleted' && order.isDeleted !== true;
  const calcStatus = (baseProfit !== null && ruleConfigured && salesCommissionAmount !== null) ? 'ready' : 'missing_data';

  return {
    orderCode: order.orderCode || '',
    salesEmail: order.salesEmail || '',
    salesName: order.salesName || '',
    branch: order.branch || '',
    baseProfit,
    ruleConfigured,
    salesRatePct: Number.isFinite(salesRatePct) ? salesRatePct : null,
    salesCommissionAmount,
    companyRetainedAmount,
    canLock: missingReasons.length === 0 && order.isLocked !== true,
    canAccountantApprove,
    calcStatus,
    warnings: missingReasons,
    blockers: missingReasons
  };
}

/**
 * Aggregate hotel room-nights strictly split by actual stayed calendar month YYYY-MM.
 */
export function aggregateHotelRoomNightsByMonth(orders = [], itemsByOrder = new Map(), { yearFilter = '', monthFilter = '' } = {}) {
  const bySupplier = new Map();
  const monthTotals = {};

  for (const order of (Array.isArray(orders) ? orders : [])) {
    if (!order || order.status === 'cancelled' || order.status === 'deleted' || order.isDeleted === true) continue;
    const items = itemsByOrder.get(order.orderCode) || [];
    for (const it of items) {
      if (!it || it.itemStatus === 'cancelled' || String(it.serviceType || '').toLowerCase() !== 'hotel') continue;
      const supKey = String(it.supplierCode || it.supplierName || 'UNKNOWN');
      const supName = sanitizeOpsText(it.supplierName || it.title || supKey, 120);
      const roomLines = Array.isArray(it.roomLines) && it.roomLines.length
        ? it.roomLines
        : [{ qty: it.roomsCount || 1, checkIn: it.checkIn, checkOut: it.checkOut }];

      for (const rl of roomLines) {
        const ci = rl.checkIn || it.checkIn;
        const co = rl.checkOut || it.checkOut;
        const qty = Math.max(0, Math.floor(Number(rl.qty ?? rl.rooms ?? 1) || 0));
        if (!ci || !co || qty <= 0) continue;
        const split = splitRoomNightsByMonth(ci, co, qty);
        for (const [ym, rn] of Object.entries(split)) {
          if (yearFilter && !ym.startsWith(String(yearFilter))) continue;
          if (monthFilter && ym !== String(monthFilter)) continue;
          if (!bySupplier.has(supKey)) {
            bySupplier.set(supKey, { supplierCode: supKey, supplierName: supName, totalRoomNights: 0, byMonth: {} });
          }
          const rec = bySupplier.get(supKey);
          rec.totalRoomNights += rn;
          rec.byMonth[ym] = (rec.byMonth[ym] || 0) + rn;
          monthTotals[ym] = (monthTotals[ym] || 0) + rn;
        }
      }
    }
  }

  const rows = Array.from(bySupplier.values()).sort((a, b) => b.totalRoomNights - a.totalRoomNights);
  const months = Object.keys(monthTotals).sort();
  return { rows, months, monthTotals };
}

/**
 * Evaluate the 7 mandatory Go-Live Gates before promoting pilot -> live.
 */
export function evaluateGoLive7Gates({
  counters = [],
  financeLiveConfig = {},
  suppliersCount = 0,
  verifiedSupplierEmailsCount = 0,
  hasOauthMasterKey = false,
  activeCompanyMailboxesCount = 0,
  allowPreviewOnlyOnGoLive = false
} = {}) {
  const cfg = financeLiveConfig && typeof financeLiveConfig === 'object' ? financeLiveConfig : {};
  const counterMap = new Map((Array.isArray(counters) ? counters : []).map((c) => [String(c.prefix || '').toUpperCase(), c]));
  const hasLockedCounters = ['TIMESBK', 'TIMESDVL', 'TIMESTD'].every((p) => {
    const c = counterMap.get(p);
    return Boolean(c && c.isLockedByAccountant === true && Number(c.startNumber) >= 1);
  });

  const gates = [
    {
      id: 'G1_COUNTERS_LOCKED',
      label: 'Kế toán khóa số bắt đầu 3 dãy mã (TIMESBK, TIMESDVL, TIMESTD)',
      passed: hasLockedCounters,
      owner: 'Kế toán'
    },
    {
      id: 'G2_VOUCHER_CONFIG',
      label: 'Chốt mẫu & đánh số Phiếu thu (PT) / Phiếu chi (PC)',
      passed: Boolean(cfg.voucherPrefixPt && cfg.voucherPrefixPc && cfg.voucherTemplateApproved === true),
      owner: 'Kế toán'
    },
    {
      id: 'G3_BANK_ACCOUNTS',
      label: 'Cấu hình danh sách Tài khoản ngân hàng & Quỹ đối soát',
      passed: Array.isArray(cfg.bankAccounts) && cfg.bankAccounts.length > 0,
      owner: 'Kế toán'
    },
    {
      id: 'G4_VAT_AND_LOCK_APPROVERS',
      label: 'Xác nhận quy tắc VAT/Lãi gộp & tài khoản được quyền Khóa/Mở khóa đơn',
      passed: cfg.vatRuleConfigured === true && Array.isArray(cfg.lockApproverEmails) && cfg.lockApproverEmails.length > 0,
      owner: 'Kế toán'
    },
    {
      id: 'G5_COMMISSION_FORMULA',
      label: 'Xác nhận công thức & tỷ lệ Hoa hồng (không hardcode mặc định)',
      passed: cfg.commissionRuleConfigured === true && Number.isFinite(Number(cfg.salesCommissionRatePct)),
      owner: 'Kế toán'
    },
    {
      id: 'G6_SUPPLIERS_MASTER',
      label: 'Khởi tạo danh mục NCC (328 cơ sở) & xác minh tối thiểu 1 email NCC',
      passed: Number(suppliersCount) >= 1 && Number(verifiedSupplierEmailsCount) >= 1,
      owner: 'Nguồn hàng'
    },
    {
      id: 'G7_MAIL_OR_PREVIEW_ACK',
      label: 'Kết nối OAuth @timestravel.vn (có OPS_OAUTH_MASTER_KEY + hộp thư ACTIVE) hoặc xác nhận giữ chế độ Xem trước',
      passed: (Boolean(hasOauthMasterKey) && Number(activeCompanyMailboxesCount) >= 1) || allowPreviewOnlyOnGoLive === true,
      owner: 'IT / Quản trị tên miền'
    }
  ];

  const failedGates = gates.filter((g) => !g.passed);
  return {
    allPassed: failedGates.length === 0,
    passedCount: gates.length - failedGates.length,
    totalGates: gates.length,
    gates,
    failedGates
  };
}

function isoFromUtcMs(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/**
 * Resolve current & exact same-day-count prior period in Vietnam timezone (GMT+7).
 * Guarantees dayCount(prev) === dayCount(curr) for apples-to-apples dashboard deltas.
 */
export function resolveDashboardPeriodsVn(mode = 'this_month', fromIso = '', toIso = '', nowMs = Date.now()) {
  const vn = getVnDateParts(nowMs);
  const todayUtc = parseIsoDateParts(vn.isoDate).ms;
  let currStartMs = todayUtc;
  let currEndMs = todayUtc;
  const m = String(mode || 'this_month').trim().toLowerCase();
  if (m === 'today') {
    currStartMs = todayUtc;
    currEndMs = todayUtc;
  } else if (m === 'custom' && parseIsoDateParts(fromIso) && parseIsoDateParts(toIso)) {
    const a = parseIsoDateParts(fromIso).ms;
    const b = parseIsoDateParts(toIso).ms;
    currStartMs = Math.min(a, b);
    currEndMs = Math.max(a, b);
  } else {
    currStartMs = Date.UTC(vn.yyyy, Number(vn.mm) - 1, 1);
    currEndMs = todayUtc;
  }
  const dayCount = Math.max(1, Math.round((currEndMs - currStartMs) / 86400000) + 1);
  const prevEndMs = currStartMs - 86400000;
  const prevStartMs = prevEndMs - (dayCount - 1) * 86400000;
  return {
    mode: m,
    currStart: isoFromUtcMs(currStartMs),
    currEnd: isoFromUtcMs(currEndMs),
    prevStart: isoFromUtcMs(prevStartMs),
    prevEnd: isoFromUtcMs(prevEndMs),
    dayCount,
    prevDayCount: dayCount
  };
}

export function computePeriodDelta(currVal, prevVal) {
  const c = Number(currVal);
  const p = Number(prevVal);
  if (!Number.isFinite(c)) {
    return { delta: 0, pct: null, direction: 'flat', tone: 'neutral', label: 'Chưa có dữ liệu' };
  }
  if (!Number.isFinite(p) || p <= 0) {
    if (c > 0) {
      return { delta: c, pct: null, direction: 'up', tone: 'positive', label: 'Mới phát sinh kỳ này' };
    }
    return { delta: 0, pct: null, direction: 'flat', tone: 'neutral', label: 'Kỳ trước chưa phát sinh' };
  }
  const delta = c - p;
  const pct = Math.round(((delta / p) * 100) * 10) / 10;
  const direction = delta > 0 ? 'up' : (delta < 0 ? 'down' : 'flat');
  const tone = delta > 0 ? 'positive' : (delta < 0 ? 'negative' : 'neutral');
  const sign = pct > 0 ? '+' : '';
  return { delta, pct, direction, tone, label: `${sign}${pct}% so với kỳ trước` };
}

function normRoomKey(raw) {
  return String(raw || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function enumerateStayNightDates(checkIn, checkOut) {
  const a = parseIsoDateParts(checkIn);
  const b = parseIsoDateParts(checkOut);
  if (!a || !b || b.ms <= a.ms) return [];
  const out = [];
  let cursor = a.ms;
  let guard = 0;
  while (cursor < b.ms && guard < 366) {
    out.push(isoFromUtcMs(cursor));
    cursor += 86400000;
    guard += 1;
  }
  return out;
}

/**
 * Automatic 3-Tier Commit & LOCK Reconciliation Engine (v6.8.4 Item #6 — zero manual checkboxes):
 *   - Only confirmed items WITH supplierCodeRef deduct Commit; unconfirmed items stay in pendingConfirmationNights.
 *   - Confirmed LOCK batches reserve commit capacity upfront; guest bookings sold out of LOCK match via:
 *       Tier 1: item.allocatedFromLockId === lock.lockId
 *       Tier 2: item.supplierCodeRef === lock.codeRef
 *       Tier 3: Per-night auto-absorption (same supplier + compatible roomType + overlapping night <= remaining LOCK capacity)
 *   - Prevents double-deducting Commit AND prevents counting unsold LOCK nights in actualSoldNights.
 *   - Non-commit hotels return hasCommitContract: false, remainingCommitNights: null (NEVER "Con lai: 0").
 */
export function reconcileSupplierCommitPool(commitContract = {}, orderItems = [], { monthFilter = '', yearFilter = '' } = {}) {
  const contract = commitContract && typeof commitContract === 'object' ? commitContract : {};
  const hasCommitContract = Boolean(
    contract.hasCommitContract === true
    || Number(contract.totalCommitQuota || 0) > 0
    || (Array.isArray(contract.lockBatches) && contract.lockBatches.length > 0)
  );
  const totalCommitQuota = hasCommitContract ? Math.max(0, Math.round(Number(contract.totalCommitQuota) || 0)) : null;
  const contractUnit = sanitizeOpsText(contract.unit || 'phòng', 24);
  const supCode = String(contract.supplierCode || '').trim().toUpperCase();

  const matchesMonth = (ym) => {
    if (monthFilter && ym !== String(monthFilter)) return false;
    if (yearFilter && !ym.startsWith(String(yearFilter))) return false;
    return true;
  };

  // Build LOCK capacity map by lockId & night date
  const lockBatchesRaw = Array.isArray(contract.lockBatches) ? contract.lockBatches : [];
  const locks = [];
  const lockById = new Map();
  const lockByCode = new Map();
  let lockReservedNights = 0;
  const byMonth = {};

  const ensureMonth = (ym) => {
    if (!byMonth[ym]) {
      byMonth[ym] = {
        ym,
        confirmedOrdersCount: 0,
        pendingOrdersCount: 0,
        lockReservedNights: 0,
        soldFromLockNights: 0,
        lockUnsoldNights: 0,
        directCommitConfirmedNights: 0,
        commitDeductedNights: 0,
        actualSoldNights: 0,
        pendingConfirmationNights: 0,
        orders: []
      };
    }
    return byMonth[ym];
  };

  for (const rawLock of lockBatchesRaw) {
    if (!rawLock || rawLock.status === 'cancelled' || rawLock.status === 'released') continue;
    const isConfirmedLock = Boolean(String(rawLock.codeRef || rawLock.supplierCodeRef || '').trim()) && rawLock.confirmed !== false;
    if (!isConfirmedLock) continue;
    const rooms = Math.max(0, Math.floor(Number(rawLock.rooms ?? rawLock.qty ?? 0) || 0));
    if (rooms <= 0) continue;
    const dates = enumerateStayNightDates(rawLock.checkIn, rawLock.checkOut).filter((d) => matchesMonth(d.slice(0, 7)));
    if (!dates.length) continue;
    const remainingByDate = new Map();
    for (const d of dates) {
      remainingByDate.set(d, rooms);
      lockReservedNights += rooms;
      ensureMonth(d.slice(0, 7)).lockReservedNights += rooms;
    }
    const lockRec = {
      lockId: String(rawLock.lockId || rawLock.id || `lock_${locks.length + 1}`),
      codeRef: String(rawLock.codeRef || rawLock.supplierCodeRef || '').trim().toUpperCase(),
      roomKey: normRoomKey(rawLock.roomName || rawLock.roomType || ''),
      remainingByDate
    };
    locks.push(lockRec);
    lockById.set(lockRec.lockId, lockRec);
    if (lockRec.codeRef) lockByCode.set(lockRec.codeRef, lockRec);
  }

  let soldFromLockNights = 0;
  let directCommitConfirmedNights = 0;
  let pendingConfirmationNights = 0;
  const confirmedOrderSet = new Set();
  const pendingOrderSet = new Set();

  for (const it of (Array.isArray(orderItems) ? orderItems : [])) {
    if (!it || it.isDeleted === true || it.status === 'deleted' || it.itemStatus === 'cancelled' || it.orderStatus === 'cancelled') continue;
    if (String(it.serviceType || 'hotel').toLowerCase() !== 'hotel') continue;
    if (supCode && it.supplierCode && String(it.supplierCode).trim().toUpperCase() !== supCode) continue;

    const codeRef = String(it.supplierCodeRef || '').trim().toUpperCase();
    const statusOk = it.itemStatus === 'confirmed' || it.itemStatus === 'completed' || Boolean(codeRef && it.confirmed !== false);
    const isConfirmed = Boolean(codeRef) && statusOk && it.itemStatus !== 'draft_unsent';

    const roomLines = Array.isArray(it.roomLines) && it.roomLines.length
      ? it.roomLines
      : [{ roomName: it.roomSummary || it.roomName || '', qty: it.roomsCount || 1, checkIn: it.checkIn, checkOut: it.checkOut }];

    const orderKey = String(it.orderCode || it.itemId || Math.random());
    const orderMonthSeen = new Set();

    for (const rl of roomLines) {
      const qty = Math.max(0, Math.floor(Number(rl.qty ?? rl.rooms ?? 1) || 0));
      if (qty <= 0) continue;
      const dates = enumerateStayNightDates(rl.checkIn || it.checkIn, rl.checkOut || it.checkOut).filter((d) => matchesMonth(d.slice(0, 7)));
      if (!dates.length) continue;

      const roomKey = normRoomKey(rl.roomName || rl.label || it.roomSummary || '');
      let lineLockedSold = 0;
      let lineDirectSold = 0;
      let linePending = 0;

      for (const d of dates) {
        const ym = d.slice(0, 7);
        const mRec = ensureMonth(ym);
        orderMonthSeen.add(ym);

        if (!isConfirmed) {
          pendingConfirmationNights += qty;
          mRec.pendingConfirmationNights += qty;
          linePending += qty;
          continue;
        }

        // 3-Tier LOCK Matching
        let need = qty;
        const candidateLocks = [];
        if (it.allocatedFromLockId && lockById.has(String(it.allocatedFromLockId))) {
          candidateLocks.push(lockById.get(String(it.allocatedFromLockId)));
        }
        if (codeRef && lockByCode.has(codeRef)) {
          const byC = lockByCode.get(codeRef);
          if (!candidateLocks.includes(byC)) candidateLocks.push(byC);
        }
        // Tier 3: Per-Night Auto-Absorption across compatible room types on same hotel & night
        for (const lk of locks) {
          if (candidateLocks.includes(lk)) continue;
          const roomCompatible = !lk.roomKey || !roomKey || lk.roomKey === roomKey || lk.roomKey.includes(roomKey) || roomKey.includes(lk.roomKey);
          if (roomCompatible && (lk.remainingByDate.get(d) || 0) > 0) {
            candidateLocks.push(lk);
          }
        }

        let absorbed = 0;
        for (const lk of candidateLocks) {
          if (need <= 0) break;
          const avail = lk.remainingByDate.get(d) || 0;
          if (avail <= 0) continue;
          const take = Math.min(need, avail);
          lk.remainingByDate.set(d, avail - take);
          absorbed += take;
          need -= take;
        }

        if (absorbed > 0) {
          soldFromLockNights += absorbed;
          mRec.soldFromLockNights += absorbed;
          lineLockedSold += absorbed;
        }
        if (need > 0) {
          directCommitConfirmedNights += need;
          mRec.directCommitConfirmedNights += need;
          lineDirectSold += need;
        }
      }

      for (const ym of orderMonthSeen) {
        const mRec = ensureMonth(ym);
        mRec.orders.push({
          orderCode: it.orderCode || '',
          itemId: it.itemId || '',
          guestRepName: it.guestRepName || '',
          roomName: rl.roomName || rl.label || it.roomSummary || '',
          rooms: qty,
          checkIn: rl.checkIn || it.checkIn || '',
          checkOut: rl.checkOut || it.checkOut || '',
          supplierCodeRef: codeRef,
          isConfirmed,
          soldFromLockNights: lineLockedSold,
          directCommitConfirmedNights: lineDirectSold,
          pendingConfirmationNights: linePending
        });
      }
    }

    if (orderMonthSeen.size > 0) {
      if (isConfirmed) {
        confirmedOrderSet.add(orderKey);
        for (const ym of orderMonthSeen) ensureMonth(ym).confirmedOrdersCount += 1;
      } else {
        pendingOrderSet.add(orderKey);
        for (const ym of orderMonthSeen) ensureMonth(ym).pendingOrdersCount += 1;
      }
    }
  }

  for (const mRec of Object.values(byMonth)) {
    mRec.lockUnsoldNights = Math.max(0, mRec.lockReservedNights - mRec.soldFromLockNights);
    mRec.actualSoldNights = mRec.soldFromLockNights + mRec.directCommitConfirmedNights;
    mRec.commitDeductedNights = mRec.lockReservedNights + mRec.directCommitConfirmedNights;
  }

  const lockUnsoldNights = Math.max(0, lockReservedNights - soldFromLockNights);
  const actualSoldNights = soldFromLockNights + directCommitConfirmedNights;
  const commitDeductedNights = lockReservedNights + directCommitConfirmedNights;
  const remainingCommitNights = hasCommitContract ? Math.max(0, totalCommitQuota - commitDeductedNights) : null;

  return {
    supplierCode: supCode,
    hasCommitContract,
    unit: contractUnit,
    totalCommitQuota,
    confirmedOrdersCount: confirmedOrderSet.size,
    pendingOrdersCount: pendingOrderSet.size,
    lockReservedNights,
    soldFromLockNights,
    lockUnsoldNights,
    directCommitConfirmedNights,
    commitDeductedNights,
    actualSoldNights,
    pendingConfirmationNights,
    remainingCommitNights,
    months: Object.keys(byMonth).sort(),
    byMonth
  };
}
