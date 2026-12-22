/**
 * Times Travel CTV v6.8.2 — Pure Accounting, Reconciliation, Commission, BI & Go-Live 7-Gate Schema
 * Zero-dependency ES module shared across Cloudflare Edge Functions & Node tests.
 */
import {
  OPS_LOYALTY_STATES,
  formatCanonicalBranchCode,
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

export const EXTENDED_VOUCHER_TYPES = Object.freeze({
  PENDING_RECEIPT: 'PTC',
  RECEIPT: 'PT',
  PAYMENT: 'PC',
  ADJUSTMENT: 'ADJ',
  FUND_TRANSFER: 'CQ'
});

export const ACCOUNT_GROUPS = Object.freeze({
  COMPANY: 'COMPANY_ACCOUNT',
  PERSONAL: 'PERSONAL_ACCOUNT',
  CASH: 'CASH',
  SUPPLIER_FUND_OFFSET: 'SUPPLIER_FUND_OFFSET'
});

export const ACCOUNT_GROUP_BITS = Object.freeze({
  COMPANY_ACCOUNT: 1,
  PERSONAL_ACCOUNT: 2,
  CASH: 4
});

export const BUSINESS_CATEGORIES = Object.freeze({
  ORDER_RECEIPT: 'ORDER_RECEIPT',
  SUPPLIER_REFUND: 'SUPPLIER_REFUND',
  OTHER_INCOME: 'OTHER_INCOME',
  ORDER_SUPPLIER_PAYMENT: 'ORDER_SUPPLIER_PAYMENT',
  OPEX_SALARY: 'OPEX_SALARY',
  OPEX_OFFICE: 'OPEX_OFFICE',
  OPEX_MARKETING: 'OPEX_MARKETING',
  OPEX_OTHER: 'OPEX_OTHER',
  CUSTOMER_REFUND: 'CUSTOMER_REFUND',
  FUND_COMMIT_ADVANCE: 'FUND_COMMIT_ADVANCE',
  PERSONAL_COLLECTION_REMIT: 'PERSONAL_COLLECTION_REMIT',
  PERSONAL_ADVANCE_REIMBURSE: 'PERSONAL_ADVANCE_REIMBURSE',
  INTERNAL_FUND_MOVE: 'INTERNAL_FUND_MOVE'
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
  if (u === 'PTC' || u === 'PENDING_RECEIPT') return EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT;
  if (u === 'CQ' || u === 'FUND_TRANSFER') return EXTENDED_VOUCHER_TYPES.FUND_TRANSFER;
  if (u === 'PT' || u === 'RECEIPT') return VOUCHER_TYPES.RECEIPT;
  if (u === 'PC' || u === 'PAYMENT') return VOUCHER_TYPES.PAYMENT;
  if (u === 'ADJ' || u === 'ADJUSTMENT') return VOUCHER_TYPES.ADJUSTMENT;
  return VOUCHER_TYPES.RECEIPT;
}

export function normalizeAccountGroup(raw) {
  const u = String(raw || '').trim().toUpperCase();
  if (u === 'COMPANY' || u === 'COMPANY_ACCOUNT' || u === 'TK_CONG_TY') return ACCOUNT_GROUPS.COMPANY;
  if (u === 'PERSONAL' || u === 'PERSONAL_ACCOUNT' || u === 'TK_CA_NHAN') return ACCOUNT_GROUPS.PERSONAL;
  if (u === 'CASH' || u === 'TIEN_MAT') return ACCOUNT_GROUPS.CASH;
  if (u === 'SUPPLIER_FUND_OFFSET' || u === 'BU_TRU_QUY') return ACCOUNT_GROUPS.SUPPLIER_FUND_OFFSET;
  return '';
}

export function computeConfirmedAccountMask(vouchers = []) {
  let mask = 0;
  for (const v of (Array.isArray(vouchers) ? vouchers : [])) {
    if (!v || v.status === 'voided' || v.status === 'pending' || v.status === 'cancelled') continue;
    const vt = normalizeVoucherType(v.voucherType);
    if (vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT || vt === EXTENDED_VOUCHER_TYPES.FUND_TRANSFER) continue;
    const grp = normalizeAccountGroup(v.accountGroup);
    const bit = ACCOUNT_GROUP_BITS[grp] || 0;
    if (!bit) continue;
    if (vt === VOUCHER_TYPES.RECEIPT) mask |= bit;
    else if (vt === VOUCHER_TYPES.PAYMENT) mask |= (bit << 3);
  }
  return mask;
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
    if (!v || v.status === 'voided' || v.status === 'pending') continue;
    const vt = normalizeVoucherType(v.voucherType);
    if (vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT || vt === EXTENDED_VOUCHER_TYPES.FUND_TRANSFER) {
      continue;
    }
    if (vt === VOUCHER_TYPES.ADJUSTMENT) {
      const amt = Math.round(Number(v.signedAmount ?? v.amount) || 0);
      if (v.accountingImpact === ACCOUNTING_IMPACTS.REVENUE_ADJUST) revenueAdjustments += amt;
      else if (v.accountingImpact === ACCOUNTING_IMPACTS.COST_ADJUST) costAdjustments += amt;
      continue;
    }
    // Strictly isolate Operating Expenses (voucherScope === 'operating_expense') from Supplier Order Payments ('order_payment')
    if (vt === VOUCHER_TYPES.PAYMENT && v.voucherScope === VOUCHER_SCOPES.OPERATING_EXPENSE && !v.orderCode) {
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

/**
 * v6.8.5: 3-tier GDxxxx canonical transaction deduplication fingerprints.
 * Prevents swallowing 2 genuine identical-price flight tickets in the same batch while detecting cross-source collisions.
 */
export function buildCanonicalTxFingerprints(row = {}, occurrenceIndex = 0) {
  const ref = String(row.bankTxRef || row.txRef || '').trim().toUpperCase().replace(/\s+/g, '');
  const sourceType = String(row.sourceType || 'bank_statement').trim().toLowerCase();
  const date = String(row.txDate || row.date || '').slice(0, 10);
  const dir = String(row.direction || 'IN').trim().toUpperCase() === 'OUT' ? 'OUT' : 'IN';
  const amount = Math.max(0, Math.round(Number(row.amount) || 0));
  const orderCode = String(row.orderCode || '').trim().toUpperCase();
  const idx = Math.max(0, Math.floor(Number(occurrenceIndex) || 0));
  return {
    tier1RefKey: ref ? `ref:${ref}` : '',
    tier2BatchKey: `batch:${sourceType}:${date}:${dir}:${amount}:${orderCode || 'NONE'}:#${idx}`,
    tier3CrossSourceKey: `xsrc:${date}:${dir}:${amount}:${orderCode || 'NONE'}`
  };
}

/**
 * v6.8.5: Fund/Supplier ledger delta convention from `Tình trạng` column (`AG 2027`, `Công nợ Linh Huy`, etc.):
 *   - Outflow / chi (`OUT`) => +amount (debit / increase ledger balance)
 *   - Inflow / thu (`IN`)  => -amount (credit / decrease ledger balance)
 * Does NOT invert order actualReceived / actualPaid.
 */
export function computeFundLedgerDelta({ direction = 'OUT', amount = 0, statusColumnLabel = '' } = {}) {
  const cleanLabel = sanitizeOpsText(statusColumnLabel || '', 120);
  const absAmount = Math.max(0, Math.round(Number(amount) || 0));
  const dir = String(direction || 'OUT').trim().toUpperCase() === 'IN' ? 'IN' : 'OUT';
  const signedDelta = dir === 'OUT' ? absAmount : -absAmount;
  const fundKey = cleanLabel
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return {
    fundKey,
    fundLabel: cleanLabel,
    direction: dir,
    amount: absAmount,
    signedDelta
  };
}

/**
 * v6.8.5: Versioned Commission / KPI / Mentorship policy payload normalizer.
 * Mentorship rules stay config-only (`calculationEnabled: false`) until the 4 threshold rules are finalized.
 */
export function normalizeCommissionPolicyPayload(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const tiers = (Array.isArray(src.profitTiers) ? src.profitTiers : []).map((t) => ({
    label: sanitizeOpsText(t?.label || '', 60),
    minProfitVnd: Math.max(0, Math.round(Number(t?.minProfitVnd) || 0)),
    maxProfitVnd: t?.maxProfitVnd === null || t?.maxProfitVnd === '' || t?.maxProfitVnd === undefined ? null : Math.max(0, Math.round(Number(t.maxProfitVnd) || 0)),
    ratePct: Math.max(0, Math.min(100, Number(t?.ratePct) || 0)),
    customerSource: sanitizeOpsText(t?.customerSource || 'all', 32)
  }));
  const mentorshipConfigs = (Array.isArray(src.mentorshipConfigs) ? src.mentorshipConfigs : []).map((m) => ({
    mentorStaffId: sanitizeOpsText(m?.mentorStaffId || '', 16).toUpperCase(),
    menteeStaffId: sanitizeOpsText(m?.menteeStaffId || '', 16).toUpperCase(),
    startDate: String(m?.startDate || '').slice(0, 10),
    firstYearRatePct: Math.max(0, Math.min(100, Number(m?.firstYearRatePct ?? 10) || 10)),
    minMonthlyProfitVnd: Math.max(0, Math.round(Number(m?.minMonthlyProfitVnd ?? 6000000) || 6000000)),
    calculationEnabled: false,
    note: sanitizeOpsText(m?.note || 'Cấu hình lưu thông số, chưa kích hoạt công thức tính tự động (chờ chốt 4 quy tắc ngưỡng).', 240)
  })).filter((m) => m.mentorStaffId && m.menteeStaffId);

  return {
    policyId: sanitizeOpsText(src.policyId || '', 48),
    version: Math.max(1, Math.floor(Number(src.version) || 1)),
    effectiveFrom: String(src.effectiveFrom || getVnDateParts().isoDate).slice(0, 10),
    effectiveTo: src.effectiveTo ? String(src.effectiveTo).slice(0, 10) : '',
    staffId: sanitizeOpsText(src.staffId || 'ALL', 16).toUpperCase(),
    kpiBonusPct: Math.max(0, Math.min(50, Number(src.kpiBonusPct ?? 5) || 0)),
    kpiPenaltyEnabled: src.kpiPenaltyEnabled === true,
    kpiPenaltyPct: Math.max(0, Math.min(50, Number(src.kpiPenaltyPct ?? 5) || 0)),
    profitTiers: tiers,
    mentorshipConfigs,
    calculationMode: 'config_ready_manual_approval',
    notes: sanitizeOpsText(src.notes || '', 500)
  };
}

/**
 * v6.8.6 (#22): Exact 23-column Kiều Giang template (`T11 EXPORT 2026`).
 * Sales view hard-strips column 18 (`Thực chi`, `requiresActualPaid: true`) -> exact 22 clean columns, 0 blank/hidden cols.
 */
export const KIEU_GIANG_EXPORT_COLUMNS_23 = Object.freeze([
  { key: 'sourceCtvRequestId', header: 'Mã yêu cầu', type: 'string', width: 16 },
  { key: 'combinedCodeCell', header: 'Mã Code', type: 'string', width: 28, wrapText: true },
  { key: 'serviceNames', header: 'Tên', type: 'string', width: 32, wrapText: true },
  { key: 'guestRepName', header: 'Tên KH', type: 'string', width: 22 },
  { key: 'customerSource', header: 'Nguồn khách', type: 'string', width: 16 },
  { key: 'customerGroup', header: 'Nhóm khách', type: 'string', width: 16 },
  { key: 'guestPhone', header: 'SĐT', type: 'string', width: 16 },
  { key: 'guestEmail', header: 'Email', type: 'string', width: 24 },
  { key: 'bookedDate', header: 'Ngày tạo đơn', type: 'date', width: 14 },
  { key: 'checkIn', header: 'Ngày check in', type: 'date', width: 14 },
  { key: 'checkOut', header: 'Ngày check Out', type: 'date', width: 14 },
  { key: 'marketGroup', header: 'Nhóm/Thị trường', type: 'string', width: 16 },
  { key: 'manualPrivateNote', header: 'Note', type: 'string', width: 28, wrapText: true },
  { key: 'quantity', header: 'Số lượng', type: 'number', width: 12 },
  { key: 'totalReceivable', header: 'Tổng thu', type: 'number', width: 16 },
  { key: 'actualReceived', header: 'Thực thu', type: 'number', width: 16 },
  { key: 'totalPayable', header: 'Tổng chi', type: 'number', width: 16 },
  { key: 'actualPaid', header: 'Thực chi', type: 'number', width: 16, requiresActualPaid: true },
  { key: 'orderProfit', header: 'Lợi nhuận', type: 'number', width: 16 },
  { key: 'remainingReceivable', header: 'Còn nợ', type: 'number', width: 16 },
  { key: 'salesName', header: 'Người tạo', type: 'string', width: 20 },
  { key: 'ctvName', header: 'CTV', type: 'string', width: 20 },
  { key: 'operatorName', header: 'Nhân viên Điều hành', type: 'string', width: 20 }
]);

export function formatCombinedOrderCodeCell(orderCode, items = [], fallbackSupplierCodeRef = '') {
  const oc = sanitizeOpsText(String(orderCode || '').trim().toUpperCase(), 32);
  const activeItems = (Array.isArray(items) ? items : []).filter((it) => it && it.itemStatus !== 'cancelled');
  const codeLines = [];
  for (const it of activeItems) {
    const ref = sanitizeOpsText(it.supplierCodeRef || '', 48);
    if (!ref) continue;
    const svcName = sanitizeOpsText(it.supplierName || it.title || 'Dịch vụ', 48);
    if (activeItems.length > 1) {
      codeLines.push(`CODE NCC (${svcName}): ${ref}`);
    } else {
      codeLines.push(`CODE NCC: ${ref}`);
    }
  }
  if (!codeLines.length && fallbackSupplierCodeRef) {
    const fb = sanitizeOpsText(fallbackSupplierCodeRef, 48);
    if (fb) codeLines.push(`CODE NCC: ${fb}`);
  }
  const lines = [];
  if (oc) lines.push(`Mã nội bộ: ${oc}`);
  lines.push(...codeLines);
  return lines.join('\n');
}

export function extractOrderCodeFromCodeCell(rawCell) {
  const s = String(rawCell || '').trim();
  if (!s) return '';
  const labeled = s.match(/M[ãa]\s*n[ộo]i\s*b[ộo]\s*:\s*(TIMES(?:BK|TD|DVL)[A-Z0-9]+)/i);
  if (labeled) return labeled[1].toUpperCase();
  const firstLine = s.split(/\r?\n/)[0].trim();
  const plain = firstLine.match(/^(TIMES(?:BK|TD|DVL)[A-Z0-9]+)/i);
  return plain ? plain[1].toUpperCase() : '';
}

function stripVietnameseForFilename(raw = '') {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
}

export function buildMonthlyExportFileNames({ staffName = '', staffId = '', ym = '' } = {}) {
  const cleanYm = /^\d{4}-\d{2}$/.test(String(ym || '').trim()) ? String(ym).trim() : getVnDateParts().ym;
  const yyyy = cleanYm.slice(0, 4);
  const mm = cleanYm.slice(5, 7);
  const displayStaff = sanitizeOpsText(staffName || staffId || 'NhanVien', 60) || 'NhanVien';
  const asciiStaff = stripVietnameseForFilename(displayStaff) || stripVietnameseForFilename(staffId) || 'NhanVien';
  return {
    yyyy,
    mm,
    ym: cleanYm,
    sheetBaseName: `Booking _ ${displayStaff} _ ${yyyy}`,
    xlsxFileName: `Booking_${asciiStaff}_${yyyy}_T${mm}.xlsx`,
    tabName: `T${mm} EXPORT ${yyyy}`
  };
}

/**
 * v6.8.6 (#22): Monthly "Xuất đơn của tôi" 23-column (full) / 22-column (Sales, hard-stripped Thực chi) Kiều Giang spec.
 * - Row 1: Full-month numeric summaryTopRow (+ missing NET count note)
 * - Row 2: Fixed 23/22 headers matching T11 EXPORT 2026
 * - Row 3+: 1 row per order; Column 2 `Mã Code` separates TIMESBK & CODE NCC; Column 13 `Note` preserves manual notes & empty-string deletes.
 */
export function buildMonthlyMyOrdersExportSpec({
  orders = [],
  itemsByOrder = new Map(),
  actor = {},
  ym = '',
  existingManualNotesByOrderCode = {}
} = {}) {
  const canSeeActualPaid = Boolean(actor && actor.canSeeActualPaid !== false && (actor.canSeeActualPaid === true || actor.isSuperAdmin || actor.isAccountant || actor.isManager));
  const targetYm = String(ym || getVnDateParts().ym).slice(0, 7);
  const notesMap = existingManualNotesByOrderCode && typeof existingManualNotesByOrderCode === 'object' ? existingManualNotesByOrderCode : {};

  const columns = canSeeActualPaid
    ? KIEU_GIANG_EXPORT_COLUMNS_23.map((c) => ({ ...c }))
    : KIEU_GIANG_EXPORT_COLUMNS_23.filter((c) => !c.requiresActualPaid).map((c) => ({ ...c }));

  const filteredOrders = (Array.isArray(orders) ? orders : []).filter((o) => {
    if (!o || o.isDeleted === true || o.status === 'deleted') return false;
    const bookedIso = o.bookedDate || getVnDateParts(Date.parse(o.bookedAt || o.createdAt || '') || Date.now()).isoDate;
    return !targetYm || bookedIso.slice(0, 7) === targetYm;
  }).sort((a, b) => String(a.orderCode || '').localeCompare(String(b.orderCode || '')));

  let sumQty = 0;
  let sumReceivable = 0;
  let sumActualReceived = 0;
  let sumPayable = 0;
  let sumActualPaid = 0;
  let sumProfit = 0;
  let sumRemaining = 0;
  let missingNetOrdersCount = 0;

  const rows = filteredOrders.map((o) => {
    const code = String(o.orderCode || '').toUpperCase();
    const orderItems = itemsByOrder instanceof Map
      ? (itemsByOrder.get(code) || [])
      : (Array.isArray(itemsByOrder?.[code]) ? itemsByOrder[code] : []);
    const activeItems = orderItems.filter((it) => it && it.itemStatus !== 'cancelled');
    const combinedCodeCell = formatCombinedOrderCodeCell(code, activeItems, o.primarySupplierCodeRef || '');
    const serviceNames = activeItems.length
      ? activeItems.map((it) => sanitizeOpsText(it.supplierName || it.title || '', 60)).filter(Boolean).join(' · ')
      : sanitizeOpsText(o.orderTitle || o.primaryServiceName || '', 80);

    const qty = Math.max(0, Number(o.totalRooms) || activeItems.length || 0);
    const tr = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
    const ar = Math.max(0, Math.round(Number(o.actualReceived) || 0));
    const hasMissingNet = Number(o.netMissingCount || 0) > 0 || o.orderProfit === null || o.orderProfit === undefined;
    const tp = hasMissingNet ? 'Chờ NET' : Math.max(0, Math.round(Number(o.totalPayable ?? o.totalNet) || 0));
    const profit = hasMissingNet ? 'Chờ NET' : Math.round(Number(o.orderProfit) || 0);
    const rem = Math.max(0, Math.round(Number(o.remainingReceivable ?? Math.max(0, tr - ar)) || 0));
    const ap = Math.max(0, Math.round(Number(o.actualPaid) || 0));

    sumQty += qty;
    sumReceivable += tr;
    sumActualReceived += ar;
    sumRemaining += rem;
    if (hasMissingNet) {
      missingNetOrdersCount += 1;
    } else {
      sumPayable += Number(tp);
      sumProfit += Number(profit);
    }
    if (canSeeActualPaid) sumActualPaid += ap;

    const bookedIso = o.bookedDate || getVnDateParts(Date.parse(o.bookedAt || o.createdAt || '') || Date.now()).isoDate;
    const hasManualNoteKey = Object.prototype.hasOwnProperty.call(notesMap, code);
    const manualPrivateNote = hasManualNoteKey ? sanitizeOpsText(notesMap[code] ?? '', 300) : '';

    const row = {
      orderCode: code,
      sourceCtvRequestId: sanitizeOpsText(o.sourceCtvRequestId || '', 32),
      combinedCodeCell,
      serviceNames,
      guestRepName: sanitizeOpsText(o.guestRepName || '', 80),
      customerSource: sanitizeOpsText(o.customerSource || o.source || '', 40),
      customerGroup: sanitizeOpsText(o.customerGroup || o.orderType || '', 40),
      guestPhone: sanitizeOpsText(o.guestPhone || '', 24),
      guestEmail: sanitizeOpsText(o.guestEmail || '', 80),
      bookedDate: bookedIso,
      checkIn: String(o.checkIn || '').slice(0, 10),
      checkOut: String(o.checkOut || '').slice(0, 10),
      marketGroup: sanitizeOpsText(o.branchCode || o.branch || '', 32),
      manualPrivateNote,
      quantity: qty,
      totalReceivable: tr,
      actualReceived: ar,
      totalPayable: tp,
      orderProfit: profit,
      remainingReceivable: rem,
      salesName: sanitizeOpsText(o.salesName || o.salesEmail || '', 60),
      ctvName: sanitizeOpsText(o.ctvName || '', 60),
      operatorName: sanitizeOpsText(o.operatorName || '', 60)
    };
    if (canSeeActualPaid) {
      row.actualPaid = ap;
    }
    return row;
  });

  const summaryTopRow = {
    sourceCtvRequestId: `TỔNG THÁNG ${targetYm}`,
    combinedCodeCell: `${rows.length} đơn`,
    serviceNames: missingNetOrdersCount > 0 ? `Còn ${missingNetOrdersCount} đơn Chờ NET` : 'Đủ giá NET 100%',
    quantity: sumQty,
    totalReceivable: sumReceivable,
    actualReceived: sumActualReceived,
    totalPayable: sumPayable,
    orderProfit: sumProfit,
    remainingReceivable: sumRemaining
  };
  if (canSeeActualPaid) {
    summaryTopRow.actualPaid = sumActualPaid;
  }

  return {
    ym: targetYm,
    canSeeActualPaid,
    columnCount: columns.length,
    columns,
    summaryTopRow,
    rows,
    missingNetOrdersCount,
    totals: {
      orderCount: rows.length,
      quantity: sumQty,
      totalReceivable: sumReceivable,
      actualReceived: sumActualReceived,
      totalPayable: sumPayable,
      ...(canSeeActualPaid ? { actualPaid: sumActualPaid } : {}),
      orderProfit: sumProfit,
      remainingReceivable: sumRemaining
    }
  };
}

/**
 * v6.8.6 (#7): Parse Accountant confirmed multi-order allocation cell (`TIMESBK0127: 3,000,000\nTIMESBK0227: 5,000,000`).
 */
export function parseMultiOrderAllocationCell(rawCell, opts = {}) {
  const text = String(rawCell ?? '').trim();
  if (!text) {
    return { ok: false, allocations: [], totalAllocated: 0, hasDuplicateOrder: false, invalidLines: [], errorCode: 'EMPTY_ALLOCATION_CELL' };
  }
  const lines = text.split(/\r?\n|;/).map((l) => l.trim()).filter(Boolean);
  const allocations = [];
  const invalidLines = [];
  const seen = new Set();
  let hasDuplicateOrder = false;
  let totalAllocated = 0;

  for (const line of lines) {
    const m = line.match(/^(TIMES(?:BK|TD|DVL)[A-Z0-9]+)\s*[:=-]\s*([0-9.,\s]+?)\s*(?:đ|vnd)?$/i);
    if (!m) {
      invalidLines.push(line);
      continue;
    }
    const orderCode = m[1].toUpperCase();
    const rawNum = m[2].replace(/\s+/g, '');
    if (/\d[.,]\d{1,2}$/.test(rawNum) && !/^\d{1,3}(?:[.,]\d{3})+$/.test(rawNum)) {
      invalidLines.push(line);
      continue;
    }
    const amount = Number(rawNum.replace(/[.,]/g, ''));
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      invalidLines.push(line);
      continue;
    }
    if (seen.has(orderCode)) {
      hasDuplicateOrder = true;
    }
    seen.add(orderCode);
    allocations.push({ orderCode, amount, rawLine: line });
    totalAllocated += amount;
  }

  if (invalidLines.length > 0) {
    return { ok: false, allocations, totalAllocated, hasDuplicateOrder, invalidLines, errorCode: 'INVALID_ALLOCATION_LINE' };
  }
  if (hasDuplicateOrder) {
    return { ok: false, allocations, totalAllocated, hasDuplicateOrder, invalidLines, errorCode: 'DUPLICATE_ORDER_IN_CELL' };
  }
  if (!allocations.length) {
    return { ok: false, allocations, totalAllocated, hasDuplicateOrder, invalidLines, errorCode: 'EMPTY_ALLOCATION_CELL' };
  }
  const expectedAmount = Number(opts.expectedAmount || 0);
  if (expectedAmount > 0 && Math.round(expectedAmount) !== totalAllocated) {
    return { ok: false, allocations, totalAllocated, hasDuplicateOrder, invalidLines, errorCode: 'ALLOCATION_SUM_MISMATCH' };
  }
  return { ok: true, allocations, totalAllocated, hasDuplicateOrder: false, invalidLines: [], errorCode: '' };
}

/**
 * v6.8.6 (#7): Convert integer VND amount into standard Vietnamese words for A4 Customer Receipt PDF.
 */
export function numberToVietnameseWords(amount) {
  const n = Math.max(0, Math.round(Number(amount) || 0));
  if (n === 0) return 'Không đồng';
  const digits = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
  const units = ['', ' nghìn', ' triệu', ' tỷ', ' nghìn tỷ'];
  const readTriple = (num, full) => {
    const h = Math.floor(num / 100);
    const t = Math.floor((num % 100) / 10);
    const u = num % 10;
    const parts = [];
    if (h > 0 || full) {
      parts.push(`${digits[h]} trăm`);
      if (t === 0 && u > 0) parts.push('lẻ');
    }
    if (t > 1) {
      parts.push(`${digits[t]} mươi`);
      if (u === 1) parts.push('mốt');
      else if (u === 4) parts.push('tư');
      else if (u === 5) parts.push('lăm');
      else if (u > 0) parts.push(digits[u]);
    } else if (t === 1) {
      parts.push('mười');
      if (u === 5) parts.push('lăm');
      else if (u > 0) parts.push(digits[u]);
    } else if (u > 0) {
      parts.push(digits[u]);
    }
    return parts.join(' ');
  };
  const groups = [];
  let rem = n;
  while (rem > 0) {
    groups.push(rem % 1000);
    rem = Math.floor(rem / 1000);
  }
  const out = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g > 0) {
      const full = i < groups.length - 1;
      out.push(`${readTriple(g, full)}${units[i] || ''}`);
    }
  }
  const sentence = `${out.join(' ').replace(/\s+/g, ' ').trim()} đồng chẵn`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}

/**
 * v6.8.6 (#7): Strict customer-safe whitelist for A4 Receipt PDF (`PT`).
 * Strips ALL internal fields (`note`, `internalNote`, `totalNet`, `totalPayable`, `actualPaid`, `orderProfit`, `commission`).
 */
export function sanitizeReceiptPdfPayload(voucher = {}, order = null, brand = {}) {
  const v = voucher && typeof voucher === 'object' ? voucher : {};
  const o = order && typeof order === 'object' ? order : null;
  const amount = Math.max(0, Math.round(Number(v.amount) || 0));
  const hasSnapshot = v.remainingReceivableAfter !== undefined && v.remainingReceivableAfter !== null && v.remainingReceivableAfter !== '';
  const fallbackRem = o ? Math.max(0, Math.round(Number(o.remainingReceivable ?? Math.max(0, (Number(o.totalReceivable) || 0) - (Number(o.actualReceived) || 0))) || 0)) : 0;
  const remainingReceivableAfter = hasSnapshot ? Math.max(0, Math.round(Number(v.remainingReceivableAfter) || 0)) : fallbackRem;
  const orderCode = sanitizeOpsText(v.orderCode || o?.orderCode || '', 32).toUpperCase();
  const safeReason = sanitizeOpsText(v.reason || (orderCode ? `Thanh toán cho đơn hàng ${orderCode}` : 'Thanh toán dịch vụ du lịch'), 240);
  return {
    voucherNo: sanitizeOpsText(v.voucherNo || '', 32).toUpperCase(),
    voucherType: sanitizeOpsText(v.voucherType || 'PT', 16).toUpperCase(),
    receiptDate: sanitizeOpsText(v.txDate || v.voucherDate || String(v.createdAt || '').slice(0, 10) || getVnDateParts().isoDate, 20),
    payerName: sanitizeOpsText(v.payerName || v.partyName || v.counterpartyName || o?.guestRepName || o?.ctvName || 'Quý khách hàng', 120),
    orderCode,
    paymentMethod: sanitizeOpsText(v.paymentMethod || 'Chuyển khoản ngân hàng', 60),
    amount,
    amountInWords: numberToVietnameseWords(amount),
    reason: safeReason,
    remainingReceivableAfter,
    remainingLabel: remainingReceivableAfter > 0 ? 'Còn phải thanh toán sau lần thu này' : 'Đã thanh toán đủ',
    orderTotalReceivable: o ? Math.max(0, Math.round(Number(o.totalReceivable) || 0)) : 0,
    isSnapshotRemaining: hasSnapshot,
    issuedByName: sanitizeOpsText(v.createdByName || 'Bộ phận Kế toán', 80),
    vatDisclaimer: 'Phiếu thu này dùng để xác nhận Times Travel đã nhận khoản thanh toán của Quý khách, không có giá trị thay thế Hóa đơn giá trị gia tăng (VAT).',
    brand: {
      companyName: sanitizeOpsText(brand?.companyName || 'CÔNG TY TNHH DU LỊCH TIMES TRAVEL', 120),
      address: sanitizeOpsText(brand?.address || 'Hà Nội · Đà Nẵng · Phú Thọ', 160),
      hotline: sanitizeOpsText(brand?.hotline || '0348.191.188', 40),
      website: sanitizeOpsText(brand?.website || 'https://ctv.timestravel.vn', 80)
    }
  };
}

/**
 * v6.8.6 (#31): Normalize 1 KPI target row while strictly preserving leading zeros in staffId (e.g. '003', 'NV001').
 */
export function normalizeKpiTargetRow(rawRow = {}) {
  const r = rawRow && typeof rawRow === 'object' ? rawRow : {};
  const ym = String(r.ym ?? r.period ?? r.month ?? '').trim().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) {
    return { ok: false, ym, staffId: '', branchCode: '', kpiTargetVnd: 0, targetProfitVnd: 0, reason: 'INVALID_YM' };
  }
  const staffId = String(r.staffId ?? r.staffCode ?? r.maNhanVien ?? '').trim().toUpperCase();
  if (!staffId || staffId.length > 32) {
    return { ok: false, ym, staffId, branchCode: '', kpiTargetVnd: 0, targetProfitVnd: 0, reason: 'MISSING_STAFF_ID' };
  }
  const branchRaw = sanitizeOpsText(r.branchCode || r.branch || r.office || '', 40);
  const branchCode = formatCanonicalBranchCode(branchRaw) || branchRaw.toUpperCase();

  const pickRawAmount = () => {
    if (r.kpiTargetVnd !== undefined && r.kpiTargetVnd !== null && String(r.kpiTargetVnd).trim() !== '') return r.kpiTargetVnd;
    if (r.targetProfitVnd !== undefined && r.targetProfitVnd !== null && String(r.targetProfitVnd).trim() !== '') return r.targetProfitVnd;
    const tp = Number(String(r.targetProfit ?? '').replace(/[.,\sđvnd]/gi, ''));
    if (Number.isFinite(tp) && tp > 0) return tp;
    return r.targetRevenue ?? r.kpiVnd ?? r.amount ?? '';
  };
  const rawAmt = pickRawAmount();
  const cleanedAmt = typeof rawAmt === 'number'
    ? rawAmt
    : Number(String(rawAmt ?? '').trim().replace(/[.,\s]/g, '').replace(/(?:đ|vnd)$/i, ''));
  if (!Number.isFinite(cleanedAmt) || cleanedAmt <= 0) {
    return { ok: false, ym, staffId, branchCode, kpiTargetVnd: 0, targetProfitVnd: 0, reason: 'INVALID_OR_NON_POSITIVE_KPI' };
  }
  const kpiTargetVnd = Math.round(cleanedAmt);
  return {
    ok: true,
    ym,
    staffId,
    branchCode,
    branch: branchRaw || branchCode,
    kpiTargetVnd,
    targetProfitVnd: kpiTargetVnd,
    reason: ''
  };
}

/**
 * v6.8.6 (#31): Zero-Wipe KPI merger.
 * Duplicate keys `(ym, staffId)` in incoming batch or invalid/empty rows NEVER overwrite existing valid records.
 */
export function mergeKpiRowsPreservingValid(rawRows = [], existingDocsByYm = {}) {
  const existingMap = existingDocsByYm && typeof existingDocsByYm === 'object' ? existingDocsByYm : {};
  const rejectedRows = [];
  const countsByKey = new Map();
  const parsedRows = [];

  for (let i = 0; i < (Array.isArray(rawRows) ? rawRows.length : 0); i++) {
    const raw = rawRows[i];
    const norm = normalizeKpiTargetRow(raw);
    if (!norm.ok) {
      rejectedRows.push({ index: i, raw, reason: norm.reason });
      continue;
    }
    const key = `${norm.ym}__${norm.staffId}`;
    countsByKey.set(key, (countsByKey.get(key) || 0) + 1);
    parsedRows.push({ index: i, key, norm, raw });
  }

  const nextDocsByYm = {};
  const touchedMonths = new Set();
  const duplicateKeys = new Set();
  for (const [k, c] of countsByKey.entries()) {
    if (c > 1) duplicateKeys.add(k);
  }

  let totalValidRows = 0;
  const incomingByYm = new Map();
  for (const item of parsedRows) {
    if (duplicateKeys.has(item.key)) {
      rejectedRows.push({ index: item.index, raw: item.raw, reason: 'DUPLICATE_KEY_IN_BATCH', key: item.key });
      continue;
    }
    if (!incomingByYm.has(item.norm.ym)) incomingByYm.set(item.norm.ym, []);
    incomingByYm.get(item.norm.ym).push(item.norm);
    touchedMonths.add(item.norm.ym);
    totalValidRows += 1;
  }

  for (const ym of Array.from(touchedMonths).sort()) {
    const prevDoc = existingMap[ym] && typeof existingMap[ym] === 'object' ? existingMap[ym] : {};
    const prevTargets = Array.isArray(prevDoc.targets) ? prevDoc.targets : [];
    const byStaff = new Map();
    for (const pt of prevTargets) {
      const sid = String(pt?.staffId || '').trim().toUpperCase();
      if (sid && Number(pt?.kpiTargetVnd ?? pt?.targetProfitVnd ?? 0) > 0) {
        const val = Math.round(Number(pt.kpiTargetVnd ?? pt.targetProfitVnd) || 0);
        byStaff.set(sid, {
          ...pt,
          ym,
          staffId: sid,
          kpiTargetVnd: val,
          targetProfitVnd: val
        });
      }
    }
    for (const row of (incomingByYm.get(ym) || [])) {
      byStaff.set(row.staffId, {
        ym,
        staffId: row.staffId,
        branchCode: row.branchCode,
        branch: row.branch,
        kpiTargetVnd: row.kpiTargetVnd,
        targetProfitVnd: row.targetProfitVnd
      });
    }
    nextDocsByYm[ym] = {
      ...prevDoc,
      ym,
      targets: Array.from(byStaff.values()).sort((a, b) => a.staffId.localeCompare(b.staffId))
    };
  }

  return {
    nextDocsByYm,
    syncedMonths: Array.from(touchedMonths).sort(),
    totalValidRows,
    rejectedRows
  };
}

/**
 * v6.8.23 (#4, #5 — Contract L1 & L4):
 * - Founder Emergency Kill-Switches (2 independent brakes: Finance Write & Real Email Send)
 * - Live All-Sales Access Policy (opens all authorized Sales on Live; keeps Accountant-only voucher authority)
 * - Reconcile Idempotency Key (L1 shared between #5 Pending Receipt & #3 2027 Reconciliation)
 */
export const DEFAULT_FOUNDER_KILL_SWITCHES = Object.freeze({
  killSwitchFinanceWrite: false,
  killSwitchRealEmailSend: false
});

export function normalizeFounderKillSwitches(config = {}) {
  const cfg = config && typeof config === 'object' ? config : {};
  return {
    killSwitchFinanceWrite: cfg.killSwitchFinanceWrite === true,
    killSwitchRealEmailSend: cfg.killSwitchRealEmailSend === true,
    killSwitchUpdatedAt: sanitizeOpsText(cfg.killSwitchUpdatedAt || '', 40),
    killSwitchUpdatedBy: sanitizeOpsText(cfg.killSwitchUpdatedBy || '', 120),
    killSwitchReason: sanitizeOpsText(cfg.killSwitchReason || '', 240)
  };
}

export function assertFinanceWriteAllowed(config = {}) {
  const ks = normalizeFounderKillSwitches(config);
  if (ks.killSwitchFinanceWrite) {
    return {
      ok: false,
      status: 423,
      error: 'FOUNDER_KILL_SWITCH_FINANCE_WRITE',
      message: 'Founder đang bật phanh khẩn cấp "Tạm khóa ghi thu/chi". Hiện chỉ cho phép xem và soạn nháp.'
    };
  }
  return { ok: true };
}

export function assertRealEmailSendAllowed(config = {}) {
  const ks = normalizeFounderKillSwitches(config);
  if (ks.killSwitchRealEmailSend) {
    return {
      ok: false,
      status: 423,
      error: 'FOUNDER_KILL_SWITCH_REAL_EMAIL',
      message: 'Founder đang bật phanh khẩn cấp "Tạm khóa gửi thư thật". Vẫn cho phép xem trước và soạn nháp.'
    };
  }
  return { ok: true };
}

export function evaluateLiveAccessPolicy(config = {}) {
  const cfg = config && typeof config === 'object' ? config : {};
  const isLive = String(cfg.activeDataEnv || 'pilot').trim().toLowerCase() === 'live';
  return {
    activeDataEnv: isLive ? 'live' : 'pilot',
    allAuthorizedSalesAllowed: true,
    salesPilotCapDisabledOnLive: true,
    accountantOnlyVoucherApproval: true,
    founderReadOnlyOnVouchers: true,
    salesHiddenFromActualPaid: true,
    autoEmailNccEnabled: false,
    vatIncludedInSalePrice: true,
    separateCommissionToggleRemoved: true,
    killSwitches: normalizeFounderKillSwitches(cfg)
  };
}

export function normalizeReconcileTxRef(raw) {
  return String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
}

export function buildReconcileIdempotencySeed({
  bankAccountKey = '',
  txRefNormalized = '',
  txDateIso = '',
  amountVnd = 0
} = {}) {
  const acct = String(bankAccountKey || '').trim().toUpperCase().replace(/\s+/g, '');
  const ref = normalizeReconcileTxRef(txRefNormalized);
  const dt = String(txDateIso || '').trim().slice(0, 10);
  const amt = Math.max(0, Math.round(Number(amountVnd) || 0));
  return `${acct}|${ref}|${dt}|${amt}`;
}

export async function computeReconcileIdempotencyKeyAsync(input = {}) {
  const seed = buildReconcileIdempotencySeed(input);
  const data = new TextEncoder().encode(seed);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  const hex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `rec_${hex.slice(0, 32)}`;
}

export function evaluatePendingReceiptAction({
  order = null,
  amountVnd = 0,
  existingVoucher = null
} = {}) {
  const amt = Math.round(Number(amountVnd) || 0);
  if (existingVoucher && existingVoucher.status !== 'voided' && existingVoucher.status !== 'cancelled' && existingVoucher.voucherNo) {
    return {
      action: 'REOPEN_EXISTING',
      voucherNo: String(existingVoucher.voucherNo).trim().toUpperCase(),
      voucherId: String(existingVoucher.id || existingVoucher.voucherId || ''),
      amountVnd: amt,
      remainingBefore: null,
      remainingAfter: null,
      diffVnd: 0,
      message: 'Bút toán đã được lập phiếu thu trước đó — mở lại phiếu cũ để tránh sinh trùng.'
    };
  }
  if (!order || !order.orderCode) {
    return {
      action: 'HOLD_PENDING',
      reason: 'MISSING_ORDER',
      amountVnd: amt,
      remainingBefore: 0,
      remainingAfter: 0,
      diffVnd: amt,
      message: 'Chưa chọn đúng mã đơn hàng — giữ trạng thái chờ, chưa sinh phiếu thu.'
    };
  }
  if (!Number.isFinite(amt) || amt <= 0) {
    return {
      action: 'HOLD_PENDING',
      reason: 'INVALID_AMOUNT',
      amountVnd: 0,
      remainingBefore: Math.max(0, Math.round(Number(order.remainingReceivable ?? ((Number(order.totalReceivable) || 0) - (Number(order.actualReceived) || 0))) || 0)),
      remainingAfter: Math.max(0, Math.round(Number(order.remainingReceivable ?? ((Number(order.totalReceivable) || 0) - (Number(order.actualReceived) || 0))) || 0)),
      diffVnd: 0,
      message: 'Số tiền thu chưa hợp lệ — giữ trạng thái chờ.'
    };
  }
  const totalReceivable = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
  const actualReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const remainingBefore = order.remainingReceivable !== undefined && order.remainingReceivable !== null
    ? Math.max(0, Math.round(Number(order.remainingReceivable) || 0))
    : Math.max(0, totalReceivable - actualReceived);
  const diffVnd = amt - remainingBefore;
  if (remainingBefore <= 0 || diffVnd > 0) {
    return {
      action: 'HOLD_PENDING',
      reason: 'OVERPAID_OR_MISMATCH',
      amountVnd: amt,
      remainingBefore,
      remainingAfter: remainingBefore,
      diffVnd,
      message: `Số tiền vượt quá số còn phải thu (${remainingBefore.toLocaleString('vi-VN')}đ) — giữ trạng thái chờ đối soát, chưa sinh phiếu.`
    };
  }
  const remainingAfter = Math.max(0, remainingBefore - amt);
  return {
    action: 'ISSUE_RECEIPT',
    status: remainingAfter === 0 ? 'EXACT' : 'PARTIAL',
    amountVnd: amt,
    remainingBefore,
    remainingAfter,
    diffVnd,
    message: remainingAfter === 0
      ? 'Khớp đủ số còn phải thu — sẵn sàng xác nhận & lập phiếu thu.'
      : `Thu một phần — còn phải thu sau phiếu này: ${remainingAfter.toLocaleString('vi-VN')}đ.`
  };
}
