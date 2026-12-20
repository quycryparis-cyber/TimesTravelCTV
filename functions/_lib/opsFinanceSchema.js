/**
 * Times Travel CTV v6.8.2 — Pure Accounting, Reconciliation, Commission, BI & Go-Live 7-Gate Schema
 * Zero-dependency ES module shared across Cloudflare Edge Functions & Node tests.
 */
import {
  OPS_LOYALTY_STATES,
  sanitizeOpsText,
  splitRoomNightsByMonth
} from './opsSchema.js';

export const VOUCHER_TYPES = Object.freeze({
  RECEIPT: 'PT',
  PAYMENT: 'PC',
  ADJUSTMENT: 'ADJ'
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
    if (!o || o.status === 'cancelled') continue;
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
  for (const v of (Array.isArray(vouchers) ? vouchers : [])) {
    if (!v || v.status === 'voided' || v.voucherType !== VOUCHER_TYPES.ADJUSTMENT) continue;
    const amt = Math.round(Number(v.signedAmount ?? v.amount) || 0);
    if (v.accountingImpact === ACCOUNTING_IMPACTS.REVENUE_ADJUST) revenueAdjustments += amt;
    else if (v.accountingImpact === ACCOUNTING_IMPACTS.COST_ADJUST) costAdjustments += amt;
  }

  const orderProfitOperational = totalReceivableComplete - totalNetComplete;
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
    if (!order || order.status === 'cancelled') continue;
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
