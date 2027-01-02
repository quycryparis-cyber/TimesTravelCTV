/**
 * Times Travel CTV v6.8.2 — Pure Accounting, Reconciliation, Commission, BI & Go-Live 7-Gate Schema
 * Zero-dependency ES module shared across Cloudflare Edge Functions & Node tests.
 */
import {
  OPS_LOYALTY_STATES,
  cleanOpsDocId,
  formatCanonicalBranchCode,
  getVnDateParts,
  isRecordTestData,
  parseIsoDateParts,
  sanitizeOpsText
} from './opsSchema.js';

export { isRecordTestData };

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
  OFFICE_INCOME: 'OFFICE_INCOME',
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
  OPERATING_EXPENSE: 'operating_expense',
  SUPPLIER_FUND_TOPUP: 'supplier_fund_topup'
});

export function isSupplierFundTopupOrAdvanceVoucher(v) {
  if (!v || typeof v !== 'object') return false;
  const scope = String(v.voucherScope || '').trim().toLowerCase();
  if (scope === VOUCHER_SCOPES.SUPPLIER_FUND_TOPUP) return true;
  const biz = String(v.businessCategory || '').trim().toUpperCase();
  if (biz === BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE) return true;
  const cat = String(
    v.reconcileCategory30 || v.category30Id || v.category30 || v.categoryId || ''
  ).trim().toUpperCase();
  if (cat === 'NAP_QUY_NCC' || cat === 'COC_TRA_TRUOC_NCC') return true;
  return false;
}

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
  PENDING: 'pending',
  REQUESTED: 'requested',
  PROCESSING: 'processing',
  RETURNED: 'returned',
  VERIFIED: 'verified',
  ISSUED: 'issued',
  REJECTED: 'rejected',
  WITHDRAWN: 'withdrawn'
});

export const INVOICE_STATUS_VI_LABELS = Object.freeze({
  pending: 'Chờ tiếp nhận',
  requested: 'Chờ tiếp nhận',
  processing: 'Đang xử lý',
  returned: 'Trả lại yêu cầu',
  verified: 'Đã xác minh',
  issued: 'Đã xuất VAT',
  rejected: 'Từ chối',
  withdrawn: 'Đã thu hồi'
});

const VAT_SALES_EDITABLE_STATUSES = new Set(['pending', 'requested', 'returned']);

const VAT_ALLOWED_TRANSITIONS = Object.freeze({
  '': Object.freeze(['pending', 'requested']),
  pending: Object.freeze(['pending', 'requested', 'processing', 'verified', 'returned', 'rejected', 'withdrawn', 'issued']),
  requested: Object.freeze(['pending', 'requested', 'processing', 'verified', 'returned', 'rejected', 'withdrawn', 'issued']),
  processing: Object.freeze(['returned', 'verified', 'issued', 'rejected']),
  returned: Object.freeze(['pending', 'requested', 'processing', 'withdrawn']),
  verified: Object.freeze(['processing', 'returned', 'issued', 'rejected']),
  issued: Object.freeze([]),
  rejected: Object.freeze(['pending', 'requested', 'returned']),
  withdrawn: Object.freeze(['pending', 'requested'])
});

export function canEditVatRequestBySales(inv) {
  if (!inv || typeof inv !== 'object') return true;
  const st = String(inv.status || 'requested').trim().toLowerCase();
  return VAT_SALES_EDITABLE_STATUSES.has(st);
}

export function canTransitionVatStatus(from, to) {
  const fromNorm = String(from || '').trim().toLowerCase();
  const toNorm = String(to || '').trim().toLowerCase();
  if (!toNorm) return false;
  const allowed = VAT_ALLOWED_TRANSITIONS[fromNorm];
  if (!allowed) return false;
  return allowed.includes(toNorm);
}

export function getVatSalesEditLockError(inv, expectedLockVersion = null) {
  if (!inv || typeof inv !== 'object') return null;
  const st = String(inv.status || 'requested').trim().toLowerCase();
  if (st === INVOICE_STATUSES.PROCESSING) {
    return {
      status: 409,
      code: 'VAT_LOCKED_PROCESSING',
      message: 'Kế toán thuế đã tiếp nhận và đang xử lý yêu cầu VAT. Không thể chỉnh sửa.'
    };
  }
  if (st === INVOICE_STATUSES.ISSUED) {
    return {
      status: 409,
      code: 'VAT_LOCKED_PROCESSING',
      reason: 'VAT_ALREADY_ISSUED',
      message: 'Hóa đơn VAT đã được phát hành. Không thể chỉnh sửa.'
    };
  }
  if (!canEditVatRequestBySales(inv)) {
    return {
      status: 409,
      code: 'VAT_LOCKED_PROCESSING',
      message: 'Yêu cầu VAT đang bị khóa chỉnh sửa.'
    };
  }
  if (expectedLockVersion !== null && expectedLockVersion !== undefined && expectedLockVersion !== '') {
    const curVer = Math.max(0, Math.floor(Number(inv.lockVersion) || 0));
    const expVer = Math.max(0, Math.floor(Number(expectedLockVersion) || 0));
    if (curVer !== expVer) {
      return {
        status: 409,
        code: 'VAT_STALE_VERSION',
        currentLockVersion: curVer,
        message: 'Yêu cầu VAT đã được cập nhật bởi người khác. Vui lòng tải lại.'
      };
    }
  }
  return null;
}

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
  if (!u) return '';
  if (u === 'PTC' || u === 'PENDING_RECEIPT') return EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT;
  if (u === 'CQ' || u === 'FUND_TRANSFER') return EXTENDED_VOUCHER_TYPES.FUND_TRANSFER;
  if (u === 'PT' || u === 'RECEIPT') return VOUCHER_TYPES.RECEIPT;
  if (u === 'PC' || u === 'PAYMENT') return VOUCHER_TYPES.PAYMENT;
  if (u === 'ADJ' || u === 'ADJUSTMENT') return VOUCHER_TYPES.ADJUSTMENT;
  if (u === 'DNC' || u === 'DISBURSEMENT_PROPOSAL' || u === 'DE_NGHI_CHI') return 'DNC';
  return '';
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
    if (!v || v.status === 'voided' || v.status === 'pending' || v.status === 'cancelled' || v.isDeleted === true) continue;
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
    // and Supplier Fund Top-ups / Advances ('supplier_fund_topup' / NAP_QUY_NCC / COC_TRA_TRUOC_NCC / FUND_COMMIT_ADVANCE)
    // v6.11.68 Priority #1: ONLY bank-statement-reconciled PCs (or matched actualPaidVnd for partial_paid) count in OPEX!
    if (vt === VOUCHER_TYPES.PAYMENT && v.voucherScope === VOUCHER_SCOPES.OPERATING_EXPENSE && !v.orderCode) {
      if (isSupplierFundTopupOrAdvanceVoucher(v)) continue;
      if (!isVerifiedCashVoucher(v)) continue;
      const opAmt = getVerifiedVoucherCashAmountVnd(v);
      if (opAmt <= 0) continue;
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

const ACCOMMODATION_SERVICE_TYPES = new Set([
  'hotel',
  'room',
  'rooms',
  'resort',
  'villa',
  'combo',
  'hotel_combo',
  'homestay',
  'accommodation',
  'stay',
  'khach_san',
  'khách sạn',
  'luu_tru',
  'lưu trú',
  'package'
]);

const NON_ACCOMMODATION_SERVICE_TYPES = new Set([
  'flight',
  'air',
  'ticket',
  'visa',
  'car',
  'transfer',
  'transport',
  'tour_guide',
  'guide',
  'meal',
  'restaurant',
  'insurance',
  'other'
]);

const DRAFT_ORDER_STATUSES = new Set([
  'draft',
  'nhap',
  'nháp',
  'temp_draft'
]);

const OFFICIAL_CANCELLED_STATUSES = new Set([
  'cancelled',
  'canceled',
  'deleted',
  'voided',
  'huy',
  'đã hủy',
  'da_huy'
]);

const CANCEL_PENDING_STATUSES = new Set([
  'cancel_pending',
  'pending_cancel',
  'cancellation_pending',
  'cancel_requested',
  'cho_huy',
  'chờ hủy'
]);

function normalizeRoomNightIsoDate(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  const vnMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (vnMatch) {
    const d = Number(vnMatch[1]);
    const m = Number(vnMatch[2]);
    const y = Number(vnMatch[3]);
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return '';
}

function addDaysToIsoDate(isoDate, days) {
  const parts = parseIsoDateParts(isoDate);
  if (!parts || !Number.isFinite(days)) return '';
  const dt = new Date(parts.ms + Math.round(days) * 86400000);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function isDraftForRoomNights(rec) {
  if (!rec || typeof rec !== 'object') return false;
  if (rec.isDraft === true) return true;
  const st = String(rec.status || '').trim().toLowerCase();
  const itSt = String(rec.itemStatus || '').trim().toLowerCase();
  return DRAFT_ORDER_STATUSES.has(st) || DRAFT_ORDER_STATUSES.has(itSt);
}

function isOfficiallyCancelledForRoomNights(rec) {
  if (!rec || typeof rec !== 'object') return false;
  if (rec.isDeleted === true || rec.isCancelled === true) return true;
  const st = String(rec.status || '').trim().toLowerCase();
  const itSt = String(rec.itemStatus || '').trim().toLowerCase();
  return OFFICIAL_CANCELLED_STATUSES.has(st) || OFFICIAL_CANCELLED_STATUSES.has(itSt);
}

function isCancelPendingForRoomNights(rec) {
  if (!rec || typeof rec !== 'object') return false;
  if (
    rec.cancelPending === true
    || rec.isCancelPending === true
    || rec.hasPendingCancelRequest === true
    || rec.cancelRequested === true
    || String(rec.cancelRequestStatus || '').trim().toLowerCase() === 'pending_approval'
  ) {
    return true;
  }
  const st = String(rec.status || '').trim().toLowerCase();
  const itSt = String(rec.itemStatus || '').trim().toLowerCase();
  return CANCEL_PENDING_STATUSES.has(st) || CANCEL_PENDING_STATUSES.has(itSt);
}

function isAccommodationItemForRoomNights(it = {}, order = {}) {
  if (!it || typeof it !== 'object') return false;
  if (Array.isArray(it.roomLines) && it.roomLines.length > 0) return true;
  const rawType = String(it.serviceType || order.serviceType || '').trim().toLowerCase();
  if (rawType && ACCOMMODATION_SERVICE_TYPES.has(rawType)) return true;
  if (rawType && NON_ACCOMMODATION_SERVICE_TYPES.has(rawType)) return false;
  const ci = normalizeRoomNightIsoDate(it.checkIn || order.checkIn);
  const co = normalizeRoomNightIsoDate(it.checkOut || order.checkOut);
  const hasSupplier = Boolean(
    String(
      it.supplierCode || it.hotelCode || it.supplierName || it.hotelName
      || order.primarySupplierCode || order.supplierCode || order.primarySupplierName || order.supplierName
      || ''
    ).trim()
  );
  if (ci && co && hasSupplier) return true;
  const explicitRn = Number(it.roomNights ?? it.totalRoomNights ?? it.nights ?? 0) || 0;
  return explicitRn > 0 && hasSupplier;
}

function splitSoldAndStayedRoomNightsByMonth(checkIn, checkOut, roomsCount = 1, asOfDate = '') {
  const ci = normalizeRoomNightIsoDate(checkIn);
  const co = normalizeRoomNightIsoDate(checkOut);
  const a = parseIsoDateParts(ci);
  const b = parseIsoDateParts(co);
  const soldByMonth = {};
  const stayedByMonth = {};
  if (!a || !b || b.ms <= a.ms) return { soldByMonth, stayedByMonth };
  const rooms = Math.max(0, Math.floor(Number(roomsCount) || 0));
  if (rooms <= 0) return { soldByMonth, stayedByMonth };
  const cutoff = normalizeRoomNightIsoDate(asOfDate);
  const maxDays = 366;
  let cursor = a.ms;
  let steps = 0;
  while (cursor < b.ms && steps < maxDays) {
    const dt = new Date(cursor);
    const yyyy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    const nightIso = `${yyyy}-${mm}-${dd}`;
    const ym = `${yyyy}-${mm}`;
    soldByMonth[ym] = (soldByMonth[ym] || 0) + rooms;
    // A stay night is actually stayed once its check-out morning (nightIso + 1 day) <= asOfDate, i.e., nightIso < asOfDate
    if (cutoff && nightIso < cutoff) {
      stayedByMonth[ym] = (stayedByMonth[ym] || 0) + rooms;
    }
    cursor += 86400000;
    steps += 1;
  }
  return { soldByMonth, stayedByMonth };
}

/**
 * Aggregate supplier/hotel room-nights split by stayed calendar month YYYY-MM.
 * Business rules (Chị Linh v6.11.94):
 *   - Sold room-nights (`soldRoomNights` / `totalRoomNights`) count IMMEDIATELY when Sales saves a valid order
 *     (do NOT wait for supplier CODE, supplier confirmation, Check-out date, or payment).
 *   - Formula: rooms × stayed nights (excluding CO day), supporting roomLines[], direct roomsCount/qty + checkIn/checkOut,
 *     and direct roomNights/nights fallback, across hotel/room/resort/villa/combo items or order-level stay fields.
 *   - Draft orders/items are EXCLUDED; cancel_pending orders are KEPT; officially cancelled/deleted orders/items are SUBTRACTED.
 *   - Separately tracks `stayedRoomNights` / `actualStayedNights` (nights whose stay date / CO has passed `asOfDate`).
 */
export function aggregateHotelRoomNightsByMonth(
  orders = [],
  itemsByOrder = new Map(),
  { yearFilter = '', monthFilter = '', asOfDate = '' } = {}
) {
  const bySupplier = new Map();
  const monthTotals = {};
  const stayedMonthTotals = {};
  const resolvedAsOfDate = normalizeRoomNightIsoDate(asOfDate) || getVnDateParts().isoDate;

  const getOrderItems = (orderCode, order) => {
    let raw = null;
    if (itemsByOrder instanceof Map) {
      raw = itemsByOrder.get(orderCode) || itemsByOrder.get(String(order.orderCode || '').trim()) || null;
    } else if (itemsByOrder && typeof itemsByOrder === 'object') {
      raw = itemsByOrder[orderCode] || itemsByOrder[String(order.orderCode || '').trim()] || null;
    }
    if (Array.isArray(raw) && raw.length > 0) return raw;
    if (Array.isArray(order.items) && order.items.length > 0) return order.items;
    if (Array.isArray(order.services) && order.services.length > 0) return order.services;
    // Fallback: order stores stay & supplier directly without separate ops_order_items docs
    const hasOrderLevelStay = Boolean(
      (Array.isArray(order.roomLines) && order.roomLines.length > 0)
      || (normalizeRoomNightIsoDate(order.checkIn) && (normalizeRoomNightIsoDate(order.checkOut) || Number(order.nights || order.roomNights || order.totalRoomNights || 0) > 0))
    );
    const hasOrderLevelSupplier = Boolean(
      String(
        order.primarySupplierCode || order.supplierCode || order.hotelCode
        || order.primarySupplierName || order.supplierName || order.primaryServiceName || order.hotelName
        || ''
      ).trim()
    );
    if (hasOrderLevelStay && hasOrderLevelSupplier) {
      return [{
        serviceType: order.serviceType || 'hotel',
        supplierCode: order.primarySupplierCode || order.supplierCode || order.hotelCode || '',
        supplierName: order.primarySupplierName || order.supplierName || order.primaryServiceName || order.hotelName || '',
        title: order.primaryServiceName || order.supplierName || '',
        checkIn: order.checkIn,
        checkOut: order.checkOut,
        roomsCount: order.roomsCount ?? order.totalRooms ?? order.qty ?? 1,
        roomLines: Array.isArray(order.roomLines) ? order.roomLines : null,
        roomNights: order.totalRoomNights ?? order.roomNights ?? null,
        nights: order.nights ?? null
      }];
    }
    return [];
  };

  for (const order of (Array.isArray(orders) ? orders : [])) {
    if (!order || typeof order !== 'object') continue;
    if (isDraftForRoomNights(order)) continue;
    if (isOfficiallyCancelledForRoomNights(order)) continue;
    const orderIsCancelPending = isCancelPendingForRoomNights(order);
    const orderCode = String(order.orderCode || order.id || '').trim().toUpperCase();
    const items = getOrderItems(orderCode, order);

    for (const it of items) {
      if (!it || typeof it !== 'object') continue;
      if (isDraftForRoomNights(it)) continue;
      if (isOfficiallyCancelledForRoomNights(it)) continue;
      if (!isAccommodationItemForRoomNights(it, order)) continue;

      const itemIsCancelPending = orderIsCancelPending || isCancelPendingForRoomNights(it);
      const rawSupCode = String(
        it.supplierCode || it.hotelCode || order.primarySupplierCode || order.supplierCode || order.hotelCode || ''
      ).trim();
      const rawSupName = String(
        it.supplierName || it.hotelName || order.primarySupplierName || order.supplierName || it.title || order.primaryServiceName || rawSupCode || 'UNKNOWN'
      ).trim();
      const supKey = (rawSupCode || rawSupName || 'UNKNOWN').toUpperCase();
      const supDisplayCode = rawSupCode ? rawSupCode.toUpperCase() : supKey;
      const supName = sanitizeOpsText(rawSupName || supDisplayCode, 120);

      const roomLines = Array.isArray(it.roomLines) && it.roomLines.length > 0
        ? it.roomLines
        : [{
            qty: it.roomsCount ?? it.roomCount ?? it.qty ?? it.rooms ?? order.roomsCount ?? order.totalRooms ?? 1,
            checkIn: it.checkIn || order.checkIn,
            checkOut: it.checkOut || order.checkOut,
            nights: it.nights ?? order.nights ?? null,
            roomNights: it.roomNights ?? it.totalRoomNights ?? order.totalRoomNights ?? order.roomNights ?? null
          }];

      for (const rl of roomLines) {
        if (!rl || typeof rl !== 'object') continue;
        if (isDraftForRoomNights(rl) || isOfficiallyCancelledForRoomNights(rl)) continue;

        const ci = normalizeRoomNightIsoDate(rl.checkIn || it.checkIn || order.checkIn);
        let co = normalizeRoomNightIsoDate(rl.checkOut || it.checkOut || order.checkOut);
        const qty = Math.max(0, Math.floor(Number(rl.qty ?? rl.rooms ?? rl.roomsCount ?? rl.roomCount ?? rl.quantity ?? it.roomsCount ?? order.roomsCount ?? 1) || 0));
        const fallbackNights = Math.max(0, Math.floor(Number(rl.nights ?? it.nights ?? order.nights ?? 0) || 0));
        const fallbackRoomNights = Math.max(0, Math.floor(Number(rl.roomNights ?? rl.totalRoomNights ?? it.roomNights ?? it.totalRoomNights ?? 0) || 0));

        if (ci && !co && fallbackNights > 0) {
          co = addDaysToIsoDate(ci, fallbackNights);
        }

        let split = { soldByMonth: {}, stayedByMonth: {} };
        if (ci && co && qty > 0) {
          split = splitSoldAndStayedRoomNightsByMonth(ci, co, qty, resolvedAsOfDate);
        } else if (fallbackRoomNights > 0) {
          const refDate = ci || normalizeRoomNightIsoDate(order.bookingDate || order.createdAt || '');
          const ym = refDate ? refDate.slice(0, 7) : '';
          if (ym) {
            split.soldByMonth[ym] = fallbackRoomNights;
            const inferredEnd = co || (ci && fallbackNights > 0 ? addDaysToIsoDate(ci, fallbackNights) : '');
            if (inferredEnd && inferredEnd <= resolvedAsOfDate) {
              split.stayedByMonth[ym] = fallbackRoomNights;
            }
          }
        }

        const allYms = new Set([...Object.keys(split.soldByMonth), ...Object.keys(split.stayedByMonth)]);
        for (const ym of allYms) {
          if (yearFilter && !ym.startsWith(String(yearFilter))) continue;
          if (monthFilter && ym !== String(monthFilter)) continue;
          const soldRn = Number(split.soldByMonth[ym]) || 0;
          const stayedRn = Number(split.stayedByMonth[ym]) || 0;
          if (soldRn <= 0 && stayedRn <= 0) continue;

          if (!bySupplier.has(supKey)) {
            bySupplier.set(supKey, {
              supplierCode: supDisplayCode,
              supplierName: supName,
              totalRoomNights: 0,
              soldRoomNights: 0,
              stayedRoomNights: 0,
              actualStayedNights: 0,
              pendingCancelRoomNights: 0,
              orderCodes: new Set(),
              byMonth: {},
              soldByMonth: {},
              stayedByMonth: {}
            });
          }
          const rec = bySupplier.get(supKey);
          rec.totalRoomNights += soldRn;
          rec.soldRoomNights += soldRn;
          rec.stayedRoomNights += stayedRn;
          rec.actualStayedNights += stayedRn;
          if (itemIsCancelPending) rec.pendingCancelRoomNights += soldRn;
          if (orderCode) rec.orderCodes.add(orderCode);
          rec.byMonth[ym] = (rec.byMonth[ym] || 0) + soldRn;
          rec.soldByMonth[ym] = (rec.soldByMonth[ym] || 0) + soldRn;
          if (stayedRn > 0) {
            rec.stayedByMonth[ym] = (rec.stayedByMonth[ym] || 0) + stayedRn;
          }
          monthTotals[ym] = (monthTotals[ym] || 0) + soldRn;
          stayedMonthTotals[ym] = (stayedMonthTotals[ym] || 0) + stayedRn;
        }
      }
    }
  }

  const rows = Array.from(bySupplier.values())
    .map((rec) => ({
      supplierCode: rec.supplierCode,
      supplierName: rec.supplierName,
      totalRoomNights: rec.totalRoomNights,
      soldRoomNights: rec.soldRoomNights,
      stayedRoomNights: rec.stayedRoomNights,
      actualStayedNights: rec.actualStayedNights,
      pendingCancelRoomNights: rec.pendingCancelRoomNights,
      orderCount: rec.orderCodes.size,
      byMonth: rec.byMonth,
      soldByMonth: rec.soldByMonth,
      stayedByMonth: rec.stayedByMonth
    }))
    .sort((a, b) => (b.soldRoomNights - a.soldRoomNights) || a.supplierName.localeCompare(b.supplierName, 'vi'));
  const months = Object.keys(monthTotals).sort();
  const totalSoldRoomNights = rows.reduce((sum, r) => sum + (Number(r.soldRoomNights) || 0), 0);
  const totalStayedRoomNights = rows.reduce((sum, r) => sum + (Number(r.stayedRoomNights) || 0), 0);
  return {
    rows,
    months,
    monthTotals,
    soldMonthTotals: { ...monthTotals },
    stayedMonthTotals,
    totalRoomNights: totalSoldRoomNights,
    totalSoldRoomNights,
    totalStayedRoomNights,
    totalActualStayedNights: totalStayedRoomNights,
    asOfDate: resolvedAsOfDate,
    countingRule: 'IMMEDIATE_ON_VALID_SAVE_NO_WAIT_CODE_CO_PAYMENT'
  };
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
 * v6.11.62 (Thẻ 35 M35.11): Standard 3-color row palette for Reconcile 2027 4-tab sheets.
 */
export const RECONCILE_2027_ROW_COLORS = Object.freeze({
  WHITE: '#FFFFFF',
  RED: '#FCE8E6',
  GREEN: '#E6F4EA'
});

/**
 * v6.8.6 (#7) + v6.11.62 (Thẻ 35 M35.11):
 * Parse Accountant confirmed single-order or multi-order allocation cell:
 *   - Single bare code (`TIMESBK4126`) -> `singleCodeImplicit: true`; if `orderRemainingVnd` / `singleCodeRemainingVnd` /
 *     `remainingAmount` is supplied and `expectedAmount > remaining`, HARD BLOCKS with `SINGLE_CODE_EXCEEDS_REMAINING`
 *     (Q3=A: "không thay tiền và không tự xuất phiếu khi chưa khớp").
 *   - Multi-code (`TIMESBK0127: 3,000,000\nTIMESBK0227 = 5,000,000; TIMESBK0327 - 1,000,000`) -> supports `:`, `=`, `-`
 *     and `;` or newline separators.
 * Preserves 100% legacy behavior for `v6836` contract tests.
 */
export function parseMultiOrderAllocationCell(rawCell, opts = {}) {
  const allowPartialSurplus = opts && opts.allowPartialSurplus === true;
  const allowSingleCodeImplicit = !opts || opts.allowSingleCodeImplicit !== false;
  const text = String(rawCell ?? '').trim();
  if (!text) {
    return allowPartialSurplus
      ? { ok: false, allocations: [], totalAllocated: 0, hasDuplicateOrder: false, invalidLines: [], errorCode: 'EMPTY_ALLOCATION_CELL', isPartialSurplus: false, surplusAmount: 0, rowColorState: 'red' }
      : { ok: false, allocations: [], totalAllocated: 0, hasDuplicateOrder: false, invalidLines: [], errorCode: 'EMPTY_ALLOCATION_CELL' };
  }
  const lines = text.split(/\r?\n|;/).map((l) => l.trim()).filter(Boolean);

  // M35.11: Single bare order code (no explicit `:amount` / `=amount`) -> implicit full tx amount subject to remaining guard
  if (allowSingleCodeImplicit && lines.length === 1) {
    const bareMatch = lines[0].match(/^(TIMES(?:BK|TD|DVL)[A-Z0-9]+)$/i);
    if (bareMatch) {
      const orderCode = bareMatch[1].toUpperCase();
      const expectedAmount = Math.round(Number(opts.expectedAmount || 0));
      const rawRem = opts.orderRemainingVnd ?? opts.singleCodeRemainingVnd ?? opts.remainingAmount;
      const hasRemaining = rawRem !== undefined && rawRem !== null && rawRem !== '' && Number.isFinite(Number(rawRem));

      if (hasRemaining) {
        const remainingAmount = Math.max(0, Math.round(Number(rawRem)));
        if (expectedAmount > remainingAmount || (expectedAmount > 0 && remainingAmount <= 0)) {
          const baseErr = {
            ok: false,
            singleCodeImplicit: true,
            orderCode,
            allocations: [],
            totalAllocated: 0,
            expectedAmount,
            remainingAmount,
            excessAmount: Math.max(0, expectedAmount - remainingAmount),
            hasDuplicateOrder: false,
            invalidLines: [],
            errorCode: 'SINGLE_CODE_EXCEEDS_REMAINING',
            rowColorState: 'red'
          };
          return allowPartialSurplus
            ? { ...baseErr, isPartialSurplus: false, surplusAmount: 0 }
            : baseErr;
        }
        const matchedAmount = expectedAmount > 0 ? expectedAmount : remainingAmount;
        const baseOk = {
          ok: true,
          singleCodeImplicit: true,
          orderCode,
          allocations: [{ orderCode, amount: matchedAmount, rawLine: lines[0], implicitAmount: true }],
          totalAllocated: matchedAmount,
          remainingAmount,
          hasDuplicateOrder: false,
          invalidLines: [],
          errorCode: ''
        };
        return allowPartialSurplus
          ? { ...baseOk, isPartialSurplus: false, surplusAmount: 0, rowColorState: 'white' }
          : baseOk;
      }

      const implicitAmount = expectedAmount > 0 ? expectedAmount : null;
      const basePendingRem = {
        ok: true,
        singleCodeImplicit: true,
        needsOrderRemainingCheck: true,
        orderCode,
        allocations: [{ orderCode, amount: implicitAmount, rawLine: lines[0], implicitAmount: true }],
        totalAllocated: implicitAmount || 0,
        hasDuplicateOrder: false,
        invalidLines: [],
        errorCode: ''
      };
      return allowPartialSurplus
        ? { ...basePendingRem, isPartialSurplus: false, surplusAmount: 0, rowColorState: 'white' }
        : basePendingRem;
    }
  }

  const allocations = [];
  const invalidLines = [];
  const seen = new Set();
  let hasDuplicateOrder = false;
  let totalAllocated = 0;

  for (const line of lines) {
    const m = line.match(/^(TIMES(?:BK|TD|DVL)[A-Z0-9]+)\s*[:=\-\u2013\u2014]\s*([0-9.,\s]+?)\s*(?:đ|vnd)?$/i);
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
    return allowPartialSurplus
      ? { ok: false, allocations, totalAllocated, hasDuplicateOrder, invalidLines, errorCode: 'INVALID_ALLOCATION_LINE', isPartialSurplus: false, surplusAmount: 0, rowColorState: 'red' }
      : { ok: false, allocations, totalAllocated, hasDuplicateOrder, invalidLines, errorCode: 'INVALID_ALLOCATION_LINE' };
  }
  if (hasDuplicateOrder) {
    return allowPartialSurplus
      ? { ok: false, allocations, totalAllocated, hasDuplicateOrder, invalidLines, errorCode: 'DUPLICATE_ORDER_IN_CELL', isPartialSurplus: false, surplusAmount: 0, rowColorState: 'red' }
      : { ok: false, allocations, totalAllocated, hasDuplicateOrder, invalidLines, errorCode: 'DUPLICATE_ORDER_IN_CELL' };
  }
  if (!allocations.length) {
    return allowPartialSurplus
      ? { ok: false, allocations, totalAllocated, hasDuplicateOrder, invalidLines, errorCode: 'EMPTY_ALLOCATION_CELL', isPartialSurplus: false, surplusAmount: 0, rowColorState: 'red' }
      : { ok: false, allocations, totalAllocated, hasDuplicateOrder, invalidLines, errorCode: 'EMPTY_ALLOCATION_CELL' };
  }
  const expectedAmount = Number(opts.expectedAmount || 0);
  if (allowPartialSurplus) {
    if (expectedAmount > 0) {
      const expected = Math.round(expectedAmount);
      if (totalAllocated > expected) {
        return {
          ok: false,
          allocations,
          totalAllocated,
          hasDuplicateOrder: false,
          invalidLines: [],
          errorCode: 'ALLOCATION_EXCEEDS_AMOUNT',
          isPartialSurplus: false,
          surplusAmount: 0,
          excessAmount: totalAllocated - expected,
          rowColorState: 'red'
        };
      }
      if (totalAllocated < expected) {
        return {
          ok: true,
          allocations,
          totalAllocated,
          hasDuplicateOrder: false,
          invalidLines: [],
          errorCode: '',
          isPartialSurplus: true,
          surplusAmount: expected - totalAllocated,
          rowColorState: 'green_partial_surplus'
        };
      }
    }
    return {
      ok: true,
      allocations,
      totalAllocated,
      hasDuplicateOrder: false,
      invalidLines: [],
      errorCode: '',
      isPartialSurplus: false,
      surplusAmount: 0,
      rowColorState: 'white'
    };
  }
  if (expectedAmount > 0 && Math.round(expectedAmount) !== totalAllocated) {
    return { ok: false, allocations, totalAllocated, hasDuplicateOrder, invalidLines, errorCode: 'ALLOCATION_SUM_MISMATCH' };
  }
  return { ok: true, allocations, totalAllocated, hasDuplicateOrder: false, invalidLines: [], errorCode: '' };
}

/**
 * Convenience wrapper for Reconcile 2027 2-way sync (always enables singleCodeImplicit & allowPartialSurplus).
 */
export function parseReconcile2027AllocationCell(rawCell, opts = {}) {
  return parseMultiOrderAllocationCell(rawCell, {
    allowPartialSurplus: true,
    allowSingleCodeImplicit: true,
    ...(opts && typeof opts === 'object' ? opts : {})
  });
}

// ============================================================================
// KT37.05 (Batch 4/4): Booking 2026 Two-Way Schema Helpers (Cols AN:AO)
// ============================================================================

const BOOKING_2026_TRUE_TOKENS = new Set(['true', 'x', 'yes', 'co', '1', 'booking 2026', 'full']);
const BOOKING_2026_FALSE_TOKENS = new Set(['', 'false', '0', 'no', 'khong']);

/**
 * Parse two-way Booking 2026 columns AN (checkbox / pure flag) and AO (mixed VND amount).
 * Supports legacy numeric VND fallback placed directly in AN ONLY when AO is empty.
 * Never treats checkbox tokens '1' / '0' as 1 VND / 0 VND amounts.
 */
export function parseBooking2026Cell(rawAn, rawAo, txAmountVnd = 0) {
  const amount = Math.max(0, Math.round(Number(txAmountVnd) || 0));

  const aoNormalized = typeof rawAo === 'boolean' ? (rawAo ? 'invalid_bool' : '') : rawAo;
  const aoParsed = parseStrictBankAmountCell(aoNormalized);
  if (aoParsed.invalid) {
    return {
      ok: false,
      isBooking2026: false,
      isPureBooking2026: false,
      isMixedBooking2026: false,
      booking2026Flag: false,
      booking2026AmountVnd: 0,
      allocatable2027Vnd: amount,
      sourceFormat: 'none',
      errorCode: 'INVALID_BOOKING2026_AMOUNT',
      message: 'Số tiền Booking 2026 tại cột AO không hợp lệ (không được âm hoặc NaN).'
    };
  }

  let anBool = false;
  let legacyAnAmount = 0;
  let isLegacyAnAmount = false;

  if (typeof rawAn === 'boolean') {
    anBool = rawAn;
  } else if (typeof rawAn === 'number') {
    if (rawAn === 1) {
      anBool = true;
    } else if (rawAn === 0) {
      anBool = false;
    } else if (Number.isFinite(rawAn) && rawAn > 0 && !aoParsed.hasValue) {
      legacyAnAmount = Math.round(rawAn);
      isLegacyAnAmount = legacyAnAmount > 0;
    }
  } else if (rawAn !== null && rawAn !== undefined) {
    const rawAnStr = String(rawAn).trim();
    const foldedAn = normalizeAsciiLookupKey(rawAnStr);
    if (BOOKING_2026_TRUE_TOKENS.has(foldedAn)) {
      anBool = true;
    } else if (BOOKING_2026_FALSE_TOKENS.has(foldedAn) || rawAnStr === '-' || rawAnStr === '—') {
      anBool = false;
    } else if (!aoParsed.hasValue && /^[\d.,\s]+(?:vnđ|vnd|đ)?$/i.test(rawAnStr)) {
      const anAmountParsed = parseStrictBankAmountCell(rawAnStr);
      if (!anAmountParsed.invalid && anAmountParsed.hasValue && anAmountParsed.amount > 0) {
        legacyAnAmount = anAmountParsed.amount;
        isLegacyAnAmount = true;
      }
    }
  }

  const effectiveAoVal = aoParsed.hasValue ? aoParsed.amount : legacyAnAmount;

  if (amount > 0 && effectiveAoVal > amount) {
    return {
      ok: false,
      isBooking2026: false,
      isPureBooking2026: false,
      isMixedBooking2026: false,
      booking2026Flag: false,
      booking2026AmountVnd: 0,
      allocatable2027Vnd: amount,
      sourceFormat: isLegacyAnAmount ? 'legacy_amount_an' : 'mixed_amount_ao',
      errorCode: 'BOOKING2026_EXCEEDS_TX_AMOUNT',
      message: 'Số tiền Booking 2026 vượt quá tổng số tiền giao dịch sao kê.'
    };
  }

  if (anBool === true && aoParsed.hasValue && aoParsed.amount > 0 && amount > 0 && aoParsed.amount < amount) {
    return {
      ok: false,
      isBooking2026: false,
      isPureBooking2026: false,
      isMixedBooking2026: false,
      booking2026Flag: false,
      booking2026AmountVnd: 0,
      allocatable2027Vnd: amount,
      sourceFormat: 'none',
      errorCode: 'BOOKING2026_PURE_MIXED_CONFLICT',
      message: 'Xung đột dữ liệu: không thể vừa đánh dấu Booking 2026 thuần (AN) vừa ghi số tiền hỗn hợp nhỏ hơn giao dịch (AO).'
    };
  }

  if (anBool === true || (amount > 0 && effectiveAoVal === amount)) {
    const sourceFormat = isLegacyAnAmount
      ? 'legacy_amount_an'
      : (anBool === true ? 'pure_checkbox_an' : 'full_amount_ao');
    return {
      ok: true,
      isBooking2026: true,
      isPureBooking2026: true,
      isMixedBooking2026: false,
      booking2026Flag: true,
      booking2026AmountVnd: amount,
      allocatable2027Vnd: 0,
      sourceFormat,
      errorCode: ''
    };
  }

  if (effectiveAoVal > 0 && (amount === 0 || effectiveAoVal < amount)) {
    return {
      ok: true,
      isBooking2026: true,
      isPureBooking2026: false,
      isMixedBooking2026: true,
      booking2026Flag: false,
      booking2026AmountVnd: effectiveAoVal,
      allocatable2027Vnd: Math.max(0, amount - effectiveAoVal),
      sourceFormat: isLegacyAnAmount ? 'legacy_amount_an' : 'mixed_amount_ao',
      errorCode: ''
    };
  }

  return {
    ok: true,
    isBooking2026: false,
    isPureBooking2026: false,
    isMixedBooking2026: false,
    booking2026Flag: false,
    booking2026AmountVnd: 0,
    allocatable2027Vnd: amount,
    sourceFormat: 'none',
    errorCode: ''
  };
}

/**
 * Compute remaining 2027 allocatable amount for a mixed Booking 2026 + 2027 transaction.
 */
export function computeMixedBooking2026Remaining({
  txAmountVnd = 0,
  allocated2027Vnd = 0,
  booking2026AmountVnd = 0
} = {}) {
  const txAmount = Math.max(0, Math.round(Number(txAmountVnd) || 0));
  const b26Amount = Math.max(0, Math.round(Number(booking2026AmountVnd) || 0));
  const allocated = Math.max(0, Math.round(Number(allocated2027Vnd) || 0));
  const allocatable2027Vnd = Math.max(0, txAmount - b26Amount);
  const rawRemaining = allocatable2027Vnd - allocated;
  const isOverAllocated = rawRemaining < 0;
  const remainingAmount = Math.max(0, rawRemaining);
  const isFullyReconciled = !isOverAllocated && remainingAmount === 0;
  return {
    txAmountVnd: txAmount,
    booking2026AmountVnd: b26Amount,
    allocatable2027Vnd,
    allocated2027Vnd: allocated,
    remainingAmount,
    isFullyReconciled,
    isOverAllocated
  };
}

/**
 * Return true if the entire record must be excluded from 2027 P&L.
 */
export function isBooking2026ExcludedFrom2027Pnl(record) {
  if (!record || typeof record !== 'object') return false;
  return (
    record?.isPureBooking2026 === true
    || record?.booking2026Only === true
    || (record?.isBooking2026 === true && record?.isMixedBooking2026 !== true && Number(record?.allocatable2027Vnd ?? -1) <= 0)
    || Number(record?.bookingYear) === 2026
  );
}

/**
 * Return the 2027-attributable VND amount for a record (0 for pure Booking 2026).
 */
export function get2027OnlyAmountVnd(record) {
  if (!record || typeof record !== 'object') return 0;
  if (isBooking2026ExcludedFrom2027Pnl(record)) return 0;
  const base = Math.max(0, Math.round(Number(record?.amountVnd ?? record?.amount ?? 0) || 0));
  const b26 = Math.max(0, Math.round(Number(record?.booking2026AmountVnd) || 0));
  return Math.max(0, base - b26);
}

/**
 * Reject attaching a 2027 Reserve Fund code/category to a Booking 2026 transaction.
 */
export function validateBooking2026ReserveConflict({
  isBooking2026 = false,
  booking2026AmountVnd = 0,
  reserveFundCode = '',
  category30 = ''
} = {}) {
  const hasBooking2026 = isBooking2026 === true || (Number(booking2026AmountVnd) || 0) > 0;
  const catFold = normalizeAsciiLookupKey(category30);
  const hasReserveCategory = catFold.includes('quy du phong') || String(category30 || '').trim().toUpperCase().includes('QUY_DU_PHONG');
  const hasReserveCode = String(reserveFundCode || '').trim().length > 0;
  if (hasBooking2026 && (hasReserveCategory || hasReserveCode)) {
    return {
      ok: false,
      errorCode: 'BOOKING2026_RESERVE_FUND_CONFLICT',
      message: 'Giao dịch Booking 2026 không được gắn Quỹ dự phòng 2027.'
    };
  }
  return {
    ok: true,
    errorCode: ''
  };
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

// ============================================================================
// v6.8.36 (Thẻ 20 Batch 2 — Reconcile 2027 Core #1, #19, #21, #22, #23)
// ============================================================================

function normalizeAsciiLookupKey(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export const RECONCILE_2027_CATEGORIES_30 = Object.freeze([
  Object.freeze({ id: 'THANH_TOAN_NCC', label: 'Thanh toán NCC', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.ORDER_SUPPLIER_PAYMENT, opexGroup: null, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'HOAN_TIEN_KHACH', label: 'Hoàn tiền khách', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.CUSTOMER_REFUND, opexGroup: null, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'LUONG_BAO_HIEM', label: 'Lương & bảo hiểm', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.OPEX_SALARY, opexGroup: OPEX_GROUPS.SALARY, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'HOA_HONG_SALES_CTV', label: 'Hoa hồng Sales/CTV', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.OPEX_SALARY, opexGroup: OPEX_GROUPS.SALARY, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'THUONG_PHUC_LOI', label: 'Thưởng & phúc lợi nhân sự', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.OPEX_SALARY, opexGroup: OPEX_GROUPS.SALARY, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'MARKETING', label: 'Marketing', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.OPEX_MARKETING, opexGroup: OPEX_GROUPS.MARKETING, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'THUE_VAN_PHONG', label: 'Thuê văn phòng', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.OPEX_OFFICE, opexGroup: OPEX_GROUPS.OFFICE, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'VAN_PHONG_DICH_VU', label: 'Văn phòng & dịch vụ', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.OPEX_OFFICE, opexGroup: OPEX_GROUPS.OFFICE, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'CONG_TAC_KHAO_SAT', label: 'Công tác & khảo sát', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.OPEX_OTHER, opexGroup: OPEX_GROUPS.OTHER, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'TIEP_KHACH_DOI_TAC', label: 'Tiếp khách & đối tác', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.OPEX_OTHER, opexGroup: OPEX_GROUPS.OTHER, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'PHI_NGAN_HANG', label: 'Phí ngân hàng', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.OPEX_OTHER, opexGroup: OPEX_GROUPS.OTHER, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'THUE_NSNN', label: 'Thuế / NSNN', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.OPEX_OTHER, opexGroup: OPEX_GROUPS.OTHER, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'MUA_SAM_TAI_SAN', label: 'Mua sắm & tài sản', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.OPEX_OFFICE, opexGroup: OPEX_GROUPS.OFFICE, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'CHI_PHI_KHAC', label: 'Chi phí khác', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.OPEX_OTHER, opexGroup: OPEX_GROUPS.OTHER, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'COC_TRA_TRUOC_NCC', label: 'Cọc/trả trước NCC', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE, opexGroup: null, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'TAM_UNG', label: 'Tạm ứng', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.PERSONAL_ADVANCE_REIMBURSE, opexGroup: null, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'HOAN_UNG', label: 'Hoàn ứng', directions: Object.freeze(['IN']), legacyBusinessCategory: BUSINESS_CATEGORIES.PERSONAL_ADVANCE_REIMBURSE, opexGroup: null, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'CHUYEN_TIEN_NOI_BO', label: 'Chuyển tiền nội bộ', directions: Object.freeze(['IN', 'OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.INTERNAL_FUND_MOVE, opexGroup: null, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'BU_TRU_CONG_NO_QUY', label: 'Bù trừ công nợ/quỹ', directions: Object.freeze(['IN', 'OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.INTERNAL_FUND_MOVE, opexGroup: null, isOffset: true, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'KHOAN_CHUA_XAC_DINH', label: 'Khoản chưa xác định', directions: Object.freeze(['IN', 'OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.OTHER_INCOME, opexGroup: null, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'CONG_NO_GIAM_DOC', label: 'Công nợ Giám đốc', directions: Object.freeze(['IN', 'OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.PERSONAL_COLLECTION_REMIT, opexGroup: null, isOffset: false, isDirectorDebt: true, isReserveFund: false }),
  Object.freeze({ id: 'QUY_DU_PHONG', label: 'Quỹ dự phòng', directions: Object.freeze(['IN', 'OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.INTERNAL_FUND_MOVE, opexGroup: null, isOffset: false, isDirectorDebt: false, isReserveFund: true }),
  Object.freeze({ id: 'NAP_QUY_NCC', label: 'Nạp quỹ NCC', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE, opexGroup: null, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'HOAN_TIEN_NCC', label: 'Hoàn tiền NCC', directions: Object.freeze(['IN']), legacyBusinessCategory: BUSINESS_CATEGORIES.SUPPLIER_REFUND, opexGroup: null, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'INCENTIVE_CASHBACK_NCC', label: 'Incentive/Cashback NCC', directions: Object.freeze(['IN']), legacyBusinessCategory: BUSINESS_CATEGORIES.OTHER_INCOME, opexGroup: null, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'LAI_NGAN_HANG', label: 'Lãi ngân hàng', directions: Object.freeze(['IN']), legacyBusinessCategory: BUSINESS_CATEGORIES.OTHER_INCOME, opexGroup: null, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'THU_KHAC', label: 'Thu khác', directions: Object.freeze(['IN']), legacyBusinessCategory: BUSINESS_CATEGORIES.OTHER_INCOME, opexGroup: null, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'NHAN_COC_DOI_TAC_COMMIT', label: 'Nhận cọc đối tác Commit', directions: Object.freeze(['IN']), legacyBusinessCategory: BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE, opexGroup: null, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'HOAN_COC_DOI_TAC_COMMIT', label: 'Hoàn cọc đối tác Commit', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.FUND_COMMIT_ADVANCE, opexGroup: null, isOffset: false, isDirectorDebt: false, isReserveFund: false }),
  Object.freeze({ id: 'THANH_TOAN_LOI_NHUAN_DOI_TAC', label: 'Thanh toán lợi nhuận đối tác', directions: Object.freeze(['OUT']), legacyBusinessCategory: BUSINESS_CATEGORIES.ORDER_SUPPLIER_PAYMENT, opexGroup: null, isOffset: false, isDirectorDebt: false, isReserveFund: false })
]);

// v6.11.65 (Item #7): 4 Office Income categories (IN-only, businessCategory='OFFICE_INCOME',
// completely isolated from ORDER_RECEIPT so 0% double-counting with booking receipts).
// Kept alongside RECONCILE_2027_CATEGORIES_30 (length 30 preserved for legacy parity tests)
// and exposed via OFFICE_INCOME_CATEGORIES_4, RECONCILE_2027_CATEGORIES_34, RECONCILE_2027_CATEGORIES_ALL,
// and RECONCILE_2027_CATEGORY_LOOKUP.
export const OFFICE_INCOME_CATEGORIES_4 = Object.freeze([
  Object.freeze({
    id: 'THU_VAN_PHONG_TRU_SO',
    label: 'Thu văn phòng - Trụ sở',
    directions: Object.freeze(['IN']),
    businessCategory: BUSINESS_CATEGORIES.OFFICE_INCOME,
    legacyBusinessCategory: BUSINESS_CATEGORIES.OFFICE_INCOME,
    officeBranchCode: 'HQ',
    opexGroup: null,
    isOffset: false,
    isDirectorDebt: false,
    isReserveFund: false,
    isOfficeIncome: true
  }),
  Object.freeze({
    id: 'THU_VAN_PHONG_HA_NOI',
    label: 'Thu văn phòng - Hà Nội',
    directions: Object.freeze(['IN']),
    businessCategory: BUSINESS_CATEGORIES.OFFICE_INCOME,
    legacyBusinessCategory: BUSINESS_CATEGORIES.OFFICE_INCOME,
    officeBranchCode: 'VPHN',
    opexGroup: null,
    isOffset: false,
    isDirectorDebt: false,
    isReserveFund: false,
    isOfficeIncome: true
  }),
  Object.freeze({
    id: 'THU_VAN_PHONG_DA_NANG',
    label: 'Thu văn phòng - Đà Nẵng',
    directions: Object.freeze(['IN']),
    businessCategory: BUSINESS_CATEGORIES.OFFICE_INCOME,
    legacyBusinessCategory: BUSINESS_CATEGORIES.OFFICE_INCOME,
    officeBranchCode: 'VPDN',
    opexGroup: null,
    isOffset: false,
    isDirectorDebt: false,
    isReserveFund: false,
    isOfficeIncome: true
  }),
  Object.freeze({
    id: 'THU_VAN_PHONG_PHU_THO',
    label: 'Thu văn phòng - Phú Thọ',
    directions: Object.freeze(['IN']),
    businessCategory: BUSINESS_CATEGORIES.OFFICE_INCOME,
    legacyBusinessCategory: BUSINESS_CATEGORIES.OFFICE_INCOME,
    officeBranchCode: 'VPPT',
    opexGroup: null,
    isOffset: false,
    isDirectorDebt: false,
    isReserveFund: false,
    isOfficeIncome: true
  })
]);

export const RECONCILE_2027_CATEGORIES_34 = Object.freeze([
  ...RECONCILE_2027_CATEGORIES_30,
  ...OFFICE_INCOME_CATEGORIES_4
]);

export const RECONCILE_2027_CATEGORIES_ALL = RECONCILE_2027_CATEGORIES_34;

export const RECONCILE_2027_CATEGORY_LOOKUP = (() => {
  const map = new Map();
  for (const cat of RECONCILE_2027_CATEGORIES_34) {
    map.set(cat.id.toLowerCase(), cat);
    map.set(normalizeAsciiLookupKey(cat.id), cat);
    map.set(normalizeAsciiLookupKey(cat.label), cat);
  }
  const directorDebtCat = RECONCILE_2027_CATEGORIES_30.find((c) => c.id === 'CONG_NO_GIAM_DOC');
  if (directorDebtCat) {
    map.set('cong no linh huy', directorDebtCat);
    map.set('cong_no_linh_huy', directorDebtCat);
    map.set('linh huy', directorDebtCat);
  }
  const officeAliasMap = {
    THU_VAN_PHONG_TRU_SO: ['thu van phong - tru so', 'thu van phong tru so', 'thu van phong hq', 'thu vp tru so', 'thu vp hq'],
    THU_VAN_PHONG_HA_NOI: ['thu van phong - ha noi', 'thu van phong ha noi', 'thu van phong vphn', 'thu vp ha noi', 'thu vp hn'],
    THU_VAN_PHONG_DA_NANG: ['thu van phong - da nang', 'thu van phong da nang', 'thu van phong vpdn', 'thu vp da nang', 'thu vp dn'],
    THU_VAN_PHONG_PHU_THO: ['thu van phong - phu tho', 'thu van phong phu tho', 'thu van phong vppt', 'thu vp phu tho', 'thu vp pt']
  };
  for (const cat of OFFICE_INCOME_CATEGORIES_4) {
    const aliases = officeAliasMap[cat.id] || [];
    for (const alias of aliases) {
      map.set(alias, cat);
      map.set(normalizeAsciiLookupKey(alias), cat);
    }
  }
  return map;
})();

export function isOfficeIncomeCategory(raw) {
  const cat = normalizeReconcile2027Category(raw);
  return Boolean(cat && (cat.isOfficeIncome === true || cat.businessCategory === BUSINESS_CATEGORIES.OFFICE_INCOME));
}

export function normalizeReconcile2027Category(raw) {
  if (raw && typeof raw === 'object') {
    const candidate = raw.id || raw.label || '';
    return normalizeReconcile2027Category(candidate);
  }
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  const direct = RECONCILE_2027_CATEGORY_LOOKUP.get(trimmed.toLowerCase());
  if (direct) return direct;
  const norm = normalizeAsciiLookupKey(trimmed);
  return RECONCILE_2027_CATEGORY_LOOKUP.get(norm) || null;
}

export const VOUCHER_ORDER_RECEIPT_CATEGORY_ID = 'THU_TIEN_DON';
export const VOUCHER_ORDER_RECEIPT_CATEGORY_LABEL = 'Thu tiền đơn';

/**
 * v6.11.62 (Thẻ 35 M35.19): Classify any of the 30 Reconcile 2027 categories (plus 'Thu tiền đơn')
 * into direction bucket: 'IN' (Phiếu thu), 'OUT' (Phiếu chi), 'BOTH' (2 chiều), or ''.
 */
export function classifyReconcile2027CategoryDirection(rawCategory) {
  const normRaw = normalizeAsciiLookupKey(
    rawCategory && typeof rawCategory === 'object' ? (rawCategory.id || rawCategory.label || '') : rawCategory
  );
  if (normRaw === 'thu tien don' || normRaw === 'thu_tien_don' || normRaw === 'order_receipt') {
    return 'IN';
  }
  const cat = normalizeReconcile2027Category(rawCategory);
  if (!cat || !Array.isArray(cat.directions) || cat.directions.length === 0) return '';
  const hasIn = cat.directions.includes(BANK_TX_DIRECTIONS.IN);
  const hasOut = cat.directions.includes(BANK_TX_DIRECTIONS.OUT);
  if (hasIn && hasOut) return 'BOTH';
  if (hasIn) return 'IN';
  if (hasOut) return 'OUT';
  return '';
}

/**
 * v6.11.62 (Thẻ 35 M35.19): Build exact dropdown options for 'Loại thu' (PT) or 'Loại chi' (PC)
 * preserving the exact 30 original category labels.
 */
export function getVoucherCategoryFilterOptions(voucherType = 'PT') {
  const vt = String(voucherType || '').trim().toUpperCase();
  const isIn = vt === 'PT' || vt === 'IN' || vt === 'RECEIPT' || vt === 'THU';
  const isOut = vt === 'PC' || vt === 'OUT' || vt === 'PAYMENT' || vt === 'CHI';
  const out = [];
  if (isIn || (!isIn && !isOut)) {
    out.push({
      id: VOUCHER_ORDER_RECEIPT_CATEGORY_ID,
      label: VOUCHER_ORDER_RECEIPT_CATEGORY_LABEL,
      directionMode: 'IN',
      directions: ['IN'],
      isOrderReceipt: true
    });
  }
  for (const cat of RECONCILE_2027_CATEGORIES_34) {
    const dirMode = classifyReconcile2027CategoryDirection(cat);
    if (isIn && !cat.directions.includes(BANK_TX_DIRECTIONS.IN)) continue;
    if (isOut && !cat.directions.includes(BANK_TX_DIRECTIONS.OUT)) continue;
    out.push({
      id: cat.id,
      label: cat.label,
      directionMode: dirMode,
      directions: [...cat.directions],
      isOrderReceipt: false,
      ...(cat.officeBranchCode ? { officeBranchCode: cat.officeBranchCode } : {}),
      ...(cat.isOfficeIncome ? { isOfficeIncome: true, businessCategory: BUSINESS_CATEGORIES.OFFICE_INCOME } : {})
    });
  }
  return out;
}

/**
 * v6.11.62 (Thẻ 35 M35.19): Direction-aware voucher category filter matcher.
 * Ensures dual-direction categories (BOTH) strictly match IN on PT tab and OUT on PC tab.
 */
export function matchesVoucherCategoryFilter(voucher, filterValue, voucherType = '') {
  const rawFilter = String(filterValue || '').trim();
  if (!rawFilter || rawFilter.toUpperCase() === 'ALL' || normalizeAsciiLookupKey(rawFilter) === 'tat ca') {
    return true;
  }
  if (!voucher || typeof voucher !== 'object') return false;

  const vType = String(voucher.voucherType || voucher.type || voucherType || '').trim().toUpperCase();
  const vDir = String(voucher.direction || '').trim().toUpperCase()
    || (vType === 'PT' || vType === 'PTC' ? 'IN' : (vType === 'PC' ? 'OUT' : ''));
  const expectedDir = (() => {
    const vt = String(voucherType || '').trim().toUpperCase();
    if (vt === 'PT' || vt === 'IN') return 'IN';
    if (vt === 'PC' || vt === 'OUT') return 'OUT';
    return '';
  })();
  if (expectedDir && vDir && vDir !== expectedDir) return false;

  const normFilter = normalizeAsciiLookupKey(rawFilter);
  if (normFilter === 'thu tien don' || normFilter === 'thu_tien_don' || rawFilter.toUpperCase() === VOUCHER_ORDER_RECEIPT_CATEGORY_ID) {
    if (vDir && vDir !== 'IN') return false;
    const catCandidate = normalizeReconcile2027Category(
      voucher.reconcileCategory30 || voucher.category30 || voucher.categoryLabel || voucher.category || ''
    );
    if (catCandidate) return false;
    const hasOrder = Boolean(String(voucher.orderCode || '').trim())
      || (Array.isArray(voucher.orderAllocations) && voucher.orderAllocations.length > 0)
      || String(voucher.businessCategory || '').trim().toUpperCase() === BUSINESS_CATEGORIES.ORDER_RECEIPT
      || normalizeAsciiLookupKey(voucher.categoryLabel || voucher.category || '') === 'thu tien don';
    return hasOrder;
  }

  const targetCat = normalizeReconcile2027Category(rawFilter);
  if (!targetCat) return false;
  if (expectedDir && !targetCat.directions.includes(expectedDir)) return false;

  const voucherCat = normalizeReconcile2027Category(
    voucher.reconcileCategory30
    || voucher.category30
    || voucher.reconcile2027Category
    || voucher.categoryLabel
    || voucher.businessCategoryLabel
    || voucher.category
    || ''
  );
  if (!voucherCat) return false;
  return voucherCat.id === targetCat.id;
}

function normalizeReconcileDirection(raw) {
  const u = normalizeAsciiLookupKey(raw).toUpperCase();
  if (u === 'IN' || u === 'THU' || u === 'CREDIT') return BANK_TX_DIRECTIONS.IN;
  if (u === 'OUT' || u === 'CHI' || u === 'DEBIT') return BANK_TX_DIRECTIONS.OUT;
  return '';
}

export function validateReconcile2027CategoryDirection(rawCategory, direction) {
  const normDir = normalizeReconcileDirection(direction);
  const rawStr = typeof rawCategory === 'object' && rawCategory !== null
    ? String(rawCategory.id || rawCategory.label || '').trim()
    : String(rawCategory ?? '').trim();
  if (!rawStr) {
    return {
      ok: false,
      category: null,
      direction: normDir,
      errorCode: 'EMPTY_RECONCILE_2027_CATEGORY',
      rowColor: 'red'
    };
  }
  const category = normalizeReconcile2027Category(rawCategory);
  if (!category) {
    return {
      ok: false,
      category: null,
      direction: normDir,
      errorCode: 'UNKNOWN_RECONCILE_2027_CATEGORY',
      rowColor: 'red'
    };
  }
  if (!normDir) {
    return {
      ok: false,
      category,
      direction: '',
      errorCode: 'INVALID_DIRECTION',
      rowColor: 'red'
    };
  }
  if (!category.directions.includes(normDir)) {
    return {
      ok: false,
      category,
      direction: normDir,
      errorCode: 'CATEGORY_DIRECTION_MISMATCH',
      rowColor: 'red'
    };
  }
  return {
    ok: true,
    category,
    direction: normDir,
    errorCode: '',
    rowColor: 'white'
  };
}

export const RECONCILE_2027_V23_1_MAPPING = Object.freeze({
  version: '23.1',
  startDate: '2027-01-01',
  realSources: Object.freeze([
    Object.freeze({ id: 'COMPANY_BANK', label: 'TK Công ty', sheetTab: 'TK công ty', allowQrAndQuote: true, columnLayout: 'STANDARD' }),
    Object.freeze({ id: 'PL_ACCOUNT', label: 'TK PL', sheetTab: 'TK PL', allowQrAndQuote: false, columnLayout: 'PL' }),
    Object.freeze({ id: 'NTS_ACCOUNT', label: 'TK NTS', sheetTab: 'TK NTS', allowQrAndQuote: false, columnLayout: 'STANDARD' }),
    Object.freeze({ id: 'OTHER_SOURCE', label: 'Nguồn khác', sheetTab: 'Nguồn khác', allowQrAndQuote: false, columnLayout: 'STANDARD' })
  ]),
  realSourceIds: Object.freeze(['COMPANY_BANK', 'PL_ACCOUNT', 'NTS_ACCOUNT', 'OTHER_SOURCE']),
  qrAndQuoteAllowedSource: 'COMPANY_BANK',
  offsetSource: Object.freeze({
    id: 'SUPPLIER_FUND_OFFSET',
    label: 'Bù trừ Quỹ/Công nợ NCC',
    isBankSource: false,
    excludedFromBankBalance: true
  }),
  columns: Object.freeze({
    standard: Object.freeze({
      pasteRange: 'A2:J5000',
      confirmCol: 'L',
      suggestCol: 'M',
      categoryCol: 'N',
      noteCol: 'O'
    }),
    pl: Object.freeze({
      pasteRange: 'A2:U5000',
      confirmCol: 'W',
      suggestCol: 'X',
      categoryCol: 'Y',
      noteCol: 'Z',
      webVoucherCodeCol: 'AC',
      webSyncStatusCol: 'AD',
      acAdVerifiedEmpty20261225: true
    }),
    sharedRight: Object.freeze({
      reviewStatusCol: 'AF',
      allocationControlCol: 'AG',
      directorPartyCol: 'AI',
      reserveFundCodeCol: 'AJ',
      reserveFundFormulaRange: 'AK:AM',
      reserveFundFormulaCols: Object.freeze(['AK', 'AL', 'AM'])
    }),
    readonlySuggestCols: Object.freeze(['M', 'Q', 'X']),
    confirmCols: Object.freeze(['L', 'W'])
  }),
  maxRowsPerTab: 5000,
  summaryMaxRows: 10005,
  warnThresholdRatio: 0.8,
  warnRowsPerTab: 4000
});

export const DIRECTOR_DEBT_DEFAULT_PARTIES = Object.freeze([
  'Mai Khánh Linh',
  'Phạm Quang Huy'
]);

export const OPENING_BALANCE_STATUSES = Object.freeze({
  VERIFIED: 'VERIFIED',
  PENDING_VERIFICATION: 'PENDING_VERIFICATION'
});

export function computeDirectorDebtBalance({
  openingBalance = 0,
  totalPrincipalIn = 0,
  totalPrincipalOut = 0,
  totalInterestIn = 0,
  totalInterestOut = 0
} = {}) {
  const opening = Math.round(Number(openingBalance) || 0);
  const principalIn = Math.max(0, Math.round(Number(totalPrincipalIn) || 0));
  const principalOut = Math.max(0, Math.round(Number(totalPrincipalOut) || 0));
  const interestIn = Math.max(0, Math.round(Number(totalInterestIn) || 0));
  const interestOut = Math.max(0, Math.round(Number(totalInterestOut) || 0));
  const closingPrincipalBalance = opening + principalIn - principalOut;
  const netInterest = interestIn - interestOut;
  return {
    openingBalance: opening,
    totalPrincipalIn: principalIn,
    totalPrincipalOut: principalOut,
    netPrincipalChange: principalIn - principalOut,
    closingBalance: closingPrincipalBalance,
    closingPrincipalBalance,
    totalInterestIn: interestIn,
    totalInterestOut: interestOut,
    netInterest,
    interestSeparated: true
  };
}

export function formatDirectorLoanCode(seq) {
  const n = Math.floor(Number(seq));
  if (!Number.isFinite(n) || n < 1) return '';
  return `VAY${String(n).padStart(6, '0')}`;
}

function normalizeReconcile2027SourceGroup(raw) {
  const u = normalizeAsciiLookupKey(raw).toUpperCase().replace(/\s+/g, '_');
  if (!u) return '';
  if (u === 'COMPANY_BANK' || u === 'COMPANY_ACCOUNT' || u === 'TK_CONG_TY' || u === 'CONG_TY') return 'COMPANY_BANK';
  if (u === 'PL_ACCOUNT' || u === 'TK_PL' || u === 'PL') return 'PL_ACCOUNT';
  if (u === 'NTS_ACCOUNT' || u === 'TK_NTS' || u === 'NTS') return 'NTS_ACCOUNT';
  if (u === 'OTHER_SOURCE' || u === 'NGUON_KHAC' || u === 'OTHER') return 'OTHER_SOURCE';
  if (u === 'SUPPLIER_FUND_OFFSET' || u === 'BU_TRU_QUY' || u === 'BU_TRU_CONG_NO_QUY') return 'SUPPLIER_FUND_OFFSET';
  return u;
}

export function evaluateDirectorBookingReceiptException({
  accountGroup = '',
  category30 = '',
  directorParty = '',
  confirmedCodeCell = '',
  direction = '',
  amountVnd = 0
} = {}) {
  const normSource = normalizeReconcile2027SourceGroup(accountGroup);
  const category = normalizeReconcile2027Category(category30);
  const normDir = normalizeReconcileDirection(direction);
  const cleanParty = sanitizeOpsText(directorParty || '', 120);
  const amount = Math.max(0, Math.round(Number(amountVnd) || 0));
  const rawOrderMatches = String(confirmedCodeCell || '').toUpperCase().match(/\bTIMES(?:BK|TD|DVL)[A-Z0-9]+\b/g) || [];
  const orderCodes = Array.from(new Set(rawOrderMatches));
  const hasValidParty = cleanParty.length >= 2;
  const hasBookingCode = orderCodes.length > 0;

  if (!category || !category.isDirectorDebt) {
    return {
      isDirectorDebtTx: false,
      isDualPosting: false,
      recordBookingReceipt: false,
      increaseDirectorDebt: false,
      reduceDirectorDebt: false,
      directorDebtDelta: 0,
      accountGroup: normSource,
      category,
      direction: normDir,
      directorParty: cleanParty,
      orderCodes,
      reason: 'NOT_DIRECTOR_DEBT_CATEGORY'
    };
  }

  // Exception 21.5 Case A: Customer transfers booking payment into Director's account (OTHER_SOURCE + Công nợ Giám đốc + valid party + booking code + IN)
  if (normSource === 'OTHER_SOURCE' && normDir === BANK_TX_DIRECTIONS.IN && hasValidParty && hasBookingCode) {
    return {
      isDirectorDebtTx: true,
      isDualPosting: true,
      recordBookingReceipt: true,
      increaseDirectorDebt: true,
      reduceDirectorDebt: false,
      directorDebtDelta: amount,
      accountGroup: normSource,
      category,
      direction: normDir,
      directorParty: cleanParty,
      orderCodes,
      reason: 'EXCEPTION_21_5_DIRECTOR_BOOKING_RECEIPT'
    };
  }

  // Exception 21.5 Case B: Director remits money back to Company Bank (COMPANY_BANK + Công nợ Giám đốc + IN) -> ONLY reduce director debt, NEVER double-credit booking!
  if (normSource === 'COMPANY_BANK' && normDir === BANK_TX_DIRECTIONS.IN) {
    return {
      isDirectorDebtTx: true,
      isDualPosting: false,
      recordBookingReceipt: false,
      increaseDirectorDebt: false,
      reduceDirectorDebt: true,
      directorDebtDelta: -amount,
      accountGroup: normSource,
      category,
      direction: normDir,
      directorParty: cleanParty,
      orderCodes,
      reason: 'DIRECTOR_REMIT_TO_COMPANY_BANK'
    };
  }

  return {
    isDirectorDebtTx: true,
    isDualPosting: false,
    recordBookingReceipt: false,
    increaseDirectorDebt: false,
    reduceDirectorDebt: false,
    directorDebtDelta: 0,
    accountGroup: normSource,
    category,
    direction: normDir,
    directorParty: cleanParty,
    orderCodes,
    reason: !hasValidParty ? 'MISSING_DIRECTOR_PARTY' : 'STANDARD_DIRECTOR_DEBT_MOVEMENT'
  };
}

export const RESERVE_FUND_CODES_5 = Object.freeze([
  Object.freeze({ code: 'DP-DULICH', label: 'Du lịch nhân sự' }),
  Object.freeze({ code: 'DP-YEP', label: 'YEP / tổng kết năm' }),
  Object.freeze({ code: 'DP-THUONG', label: 'Thưởng dự kiến' }),
  Object.freeze({ code: 'DP-PHUCLOI', label: 'Phúc lợi nhân sự' }),
  Object.freeze({ code: 'DP-KHAC', label: 'Dự phòng khác' })
]);

const RESERVE_FUND_CODE_LOOKUP = (() => {
  const map = new Map();
  for (const item of RESERVE_FUND_CODES_5) {
    map.set(item.code.toLowerCase(), item.code);
    map.set(normalizeAsciiLookupKey(item.code), item.code);
    map.set(normalizeAsciiLookupKey(item.label), item.code);
  }
  map.set('yep', 'DP-YEP');
  map.set('du lich', 'DP-DULICH');
  map.set('thuong', 'DP-THUONG');
  map.set('phuc loi', 'DP-PHUCLOI');
  map.set('khac', 'DP-KHAC');
  return map;
})();

export const DYNAMIC_RESERVE_FUND_CODE_REGEX = /^DP-[A-Z0-9][A-Z0-9_-]{1,39}$/;

export function isValidDynamicReserveFundCode(raw) {
  const clean = String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '-');
  return DYNAMIC_RESERVE_FUND_CODE_REGEX.test(clean);
}

/**
 * v6.11.62 (Thẻ 35 M35.18): Generate a unique canonical `DP-<SLUG>` code from a Vietnamese/Latin fund name.
 */
export function generateReserveFundCodeFromName(name = '', existingCodes = []) {
  const existingSet = new Set(RESERVE_FUND_CODES_5.map((x) => x.code));
  for (const c of (Array.isArray(existingCodes) ? existingCodes : [])) {
    const norm = String(c && typeof c === 'object' ? (c.code || '') : (c || '')).trim().toUpperCase();
    if (norm) existingSet.add(norm);
  }
  let slug = String(name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
  if (slug.startsWith('DP-')) slug = slug.slice(3).replace(/^-+/, '');
  if (!slug || slug.length < 2) slug = 'QUY-MOI';
  if (slug.length > 28) slug = slug.slice(0, 28).replace(/-+$/, '');
  const baseCode = `DP-${slug}`;
  if (!existingSet.has(baseCode)) return baseCode;
  for (let i = 2; i <= 999; i += 1) {
    const suffix = `-${i}`;
    const candidate = `DP-${slug.slice(0, Math.max(2, 34 - suffix.length)).replace(/-+$/, '')}${suffix}`;
    if (!existingSet.has(candidate)) return candidate;
  }
  return `DP-QUY-${Date.now().toString(36).toUpperCase()}`;
}

/**
 * Normalize a reserve fund code.
 * - Default (1-arg legacy mode): strictly matches the 5 built-in codes (`DP-DULICH..DP-KHAC`), preserving 100% v6.8.36 contract.
 * - Opt-in dynamic mode (`opts.allowDynamic === true` or `Array.isArray(opts.allowedCodes)`):
 *   also accepts any valid dynamic `DP-[A-Z0-9_-]+` code (M35.18).
 */
export function normalizeReserveFundCode(raw, opts = {}) {
  if (raw && typeof raw === 'object') {
    return normalizeReserveFundCode(raw.code || raw.reserveFundCode || raw.fundCode || raw.label || '', opts);
  }
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  const direct = RESERVE_FUND_CODE_LOOKUP.get(trimmed.toLowerCase());
  if (direct) return direct;
  const norm = normalizeAsciiLookupKey(trimmed);
  const builtin = RESERVE_FUND_CODE_LOOKUP.get(norm);
  if (builtin) return builtin;

  const allowDynamic = Boolean(opts && opts.allowDynamic === true);
  const allowedList = Array.isArray(opts?.allowedCodes) ? opts.allowedCodes : null;
  if (!allowDynamic && !allowedList) return '';

  const candidate = trimmed.toUpperCase().replace(/\s+/g, '-');
  const canonicalDynamic = candidate.startsWith('DP_') ? `DP-${candidate.slice(3)}` : candidate;
  if (!DYNAMIC_RESERVE_FUND_CODE_REGEX.test(canonicalDynamic)) return '';
  if (allowDynamic) return canonicalDynamic;
  const allowedSet = new Set(allowedList.map((c) => String(c || '').trim().toUpperCase()));
  return allowedSet.has(canonicalDynamic) ? canonicalDynamic : '';
}

function parseTargetMonthParts(targetMonth = '', explicitMonth = null) {
  const clean = String(targetMonth || '').trim();
  const ymMatch = /^(\d{4})-(\d{1,2})/.exec(clean);
  let year = ymMatch ? Number(ymMatch[1]) : null;
  let month = ymMatch ? Number(ymMatch[2]) : null;
  if (explicitMonth !== null && explicitMonth !== undefined && explicitMonth !== '') {
    const mNum = Math.floor(Number(explicitMonth));
    if (Number.isFinite(mNum) && mNum >= 1 && mNum <= 12) month = mNum;
  }
  if (month !== null && (month < 1 || month > 12)) month = null;
  return { cleanTargetMonth: clean, targetYear: year, selectedMonth: month };
}

function parseTxYearMonth(rawPeriod = '') {
  const s = String(rawPeriod || '').trim();
  const m = /^(\d{4})-(\d{1,2})/.exec(s);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) return null;
  return { year, month, ym: `${year}-${String(month).padStart(2, '0')}` };
}

export function computeReserveFundSummary(budgets = [], actualTxRows = [], targetMonth = '', options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const explicitCatalogRaw = Array.isArray(opts.fundsCatalog)
    ? opts.fundsCatalog
    : (Array.isArray(opts.catalog) ? opts.catalog : null);
  const hasExplicitCatalog = Array.isArray(explicitCatalogRaw) && explicitCatalogRaw.length > 0;
  const disableDefaultSeed = opts.disableDefaultSeed === true || opts.activeOnly === true || hasExplicitCatalog;
  const allowDynamic = opts.allowDynamic === true || hasExplicitCatalog || disableDefaultSeed;
  const codeOpts = allowDynamic ? { allowDynamic: true } : {};
  const { cleanTargetMonth, targetYear, selectedMonth } = parseTargetMonthParts(targetMonth, opts.month);
  const catalogList = [];
  const catalogSeen = new Set();
  const excludedCodes = new Set();
  const archivedLabels = new Map();

  if (!disableDefaultSeed) {
    for (const def of RESERVE_FUND_CODES_5) {
      catalogList.push({ code: def.code, label: def.label });
      catalogSeen.add(def.code);
    }
  }
  if (Array.isArray(explicitCatalogRaw)) {
    for (const c of explicitCatalogRaw) {
      if (!c || typeof c !== 'object') continue;
      const code = normalizeReserveFundCode(c.code || c.fundCode || '', { allowDynamic: true });
      if (!code) continue;
      if (c.archived === true || c.deleted === true || c.isDeleted === true) {
        excludedCodes.add(code);
        archivedLabels.set(code, sanitizeOpsText(c.label || c.name || code, 80));
        continue;
      }
      if (catalogSeen.has(code)) {
        const hit = catalogList.find((x) => x.code === code);
        if (hit && (c.label || c.name)) hit.label = sanitizeOpsText(c.label || c.name, 80);
      } else {
        catalogList.push({ code, label: sanitizeOpsText(c.label || c.name || code, 80) });
        catalogSeen.add(code);
      }
    }
  }
  const byCode = {};
  const archivedByCode = {};
  const ensureCodeBucket = (code, label = '', allowAutoAdd = !disableDefaultSeed) => {
    if (!code) return null;
    if (excludedCodes.has(code)) return null;
    if (!byCode[code]) {
      const def = catalogList.find((x) => x.code === code);
      if (!def) {
        if (!allowDynamic || !allowAutoAdd) return null;
        catalogList.push({ code, label: sanitizeOpsText(label || code, 80) });
        catalogSeen.add(code);
      }
      byCode[code] = {
        code,
        label: sanitizeOpsText(label || def?.label || code, 80),
        budgetConfigured: false,
        annualBudget: null,
        monthlyAccrual: null,
        accruedYtd: null,
        accruedToDate: null,
        plannedBudget: 0,
        actualIn: 0,
        actualOut: 0,
        actualNetSpend: 0,
        remainingBudget: null
      };
    }
    return byCode[code];
  };
  const ensureArchivedBucket = (code) => {
    if (!code) return null;
    if (!archivedByCode[code]) {
      archivedByCode[code] = {
        code,
        label: archivedLabels.get(code) || code,
        archived: true,
        actualIn: 0,
        actualOut: 0,
        actualNetSpend: 0
      };
    }
    return archivedByCode[code];
  };
  for (const def of catalogList) {
    ensureCodeBucket(def.code, def.label, true);
  }

  let hasAnnualBudgetMode = opts.cumulative === true || opts.ytd === true;

  const matchesExactPeriod = (rawPeriod) => {
    if (!cleanTargetMonth) return true;
    const p = String(rawPeriod || '').trim();
    if (!p) return true;
    return p.slice(0, cleanTargetMonth.length) === cleanTargetMonth;
  };

  const ingestBudgetEntry = (code, rawAnnual, rawPlanned, period = '', label = '') => {
    const bucket = ensureCodeBucket(code, label);
    if (!bucket) return;
    if (rawAnnual !== null && rawAnnual !== undefined && String(rawAnnual).trim() !== '') {
      const annualAmt = Math.round(Number(rawAnnual) || 0);
      if (annualAmt > 0) {
        hasAnnualBudgetMode = true;
        bucket.budgetConfigured = true;
        bucket.annualBudget = (bucket.annualBudget || 0) + annualAmt;
        bucket.plannedBudget += annualAmt;
        return;
      }
    }
    if (cleanTargetMonth && period && !matchesExactPeriod(period)) return;
    if (rawPlanned === null || rawPlanned === undefined || String(rawPlanned).trim() === '') return;
    const amt = Math.max(0, Math.round(Number(rawPlanned) || 0));
    bucket.budgetConfigured = true;
    bucket.plannedBudget += amt;
  };

  if (Array.isArray(budgets)) {
    for (const b of budgets) {
      if (!b || typeof b !== 'object') continue;
      const code = normalizeReserveFundCode(b.code || b.reserveFundCode || b.fundCode || '', codeOpts);
      const period = b.ym || b.month || b.period || '';
      const rawAnnual = b.annualBudget ?? b.yearlyBudget ?? b.nganSachNam;
      const rawPlanned = b.plannedBudget ?? b.budgetAmount ?? b.accrualAmount ?? b.monthlyBudget ?? b.amount;
      ingestBudgetEntry(code, rawAnnual, rawPlanned, period, b.label || '');
    }
  } else if (budgets && typeof budgets === 'object') {
    for (const [k, v] of Object.entries(budgets)) {
      const code = normalizeReserveFundCode(k, codeOpts);
      const isObj = Boolean(v && typeof v === 'object');
      const rawAnnual = isObj ? (v.annualBudget ?? v.yearlyBudget ?? v.nganSachNam) : null;
      const rawPlanned = isObj
        ? (v.plannedBudget ?? v.budgetAmount ?? v.accrualAmount ?? v.monthlyBudget ?? v.amount)
        : v;
      ingestBudgetEntry(code, rawAnnual, rawPlanned, isObj ? (v.ym || v.month || v.period || '') : '', isObj ? (v.label || '') : '');
    }
  }

  const matchesTxPeriod = (rawPeriod) => {
    if (!cleanTargetMonth && !selectedMonth) return true;
    if (hasAnnualBudgetMode && selectedMonth) {
      const parsed = parseTxYearMonth(rawPeriod);
      if (!parsed) return false;
      if (targetYear && parsed.year !== targetYear) return false;
      return parsed.month <= selectedMonth;
    }
    return matchesExactPeriod(rawPeriod);
  };

  for (const tx of (Array.isArray(actualTxRows) ? actualTxRows : [])) {
    if (!tx || typeof tx !== 'object') continue;
    if (tx.status === 'voided' || tx.status === 'cancelled' || tx.isDeleted === true) continue;
    const txPeriod = tx.ym || tx.txDate || tx.date || '';
    if ((cleanTargetMonth || selectedMonth) && (!txPeriod || !matchesTxPeriod(txPeriod))) continue;
    const dir = normalizeReconcileDirection(tx.direction || 'OUT') || BANK_TX_DIRECTIONS.OUT;
    const splitList = Array.isArray(tx.splits) && tx.splits.length
      ? tx.splits
      : [{ code: tx.reserveFundCode || tx.fundCode || tx.code || '', amount: tx.amountVnd ?? tx.amount ?? 0 }];
    for (const sp of splitList) {
      const code = normalizeReserveFundCode(sp.code || sp.reserveFundCode || sp.fundCode || '', codeOpts);
      if (!code) continue;
      const amt = Math.max(0, Math.round(Number(sp.amountVnd ?? sp.amount) || 0));
      if (amt <= 0) continue;
      const bucket = ensureCodeBucket(code);
      if (bucket) {
        if (dir === BANK_TX_DIRECTIONS.IN) {
          bucket.actualIn += amt;
        } else {
          bucket.actualOut += amt;
        }
      } else if (excludedCodes.has(code) || disableDefaultSeed) {
        const archBucket = ensureArchivedBucket(code);
        if (archBucket) {
          if (dir === BANK_TX_DIRECTIONS.IN) archBucket.actualIn += amt;
          else archBucket.actualOut += amt;
          archBucket.actualNetSpend = archBucket.actualOut - archBucket.actualIn;
        }
      }
    }
  }

  let totalAnnualBudget = 0;
  let totalPlannedBudget = 0;
  let totalAccruedYtd = 0;
  let totalActualIn = 0;
  let totalActualOut = 0;
  let totalActualNetSpend = 0;
  let totalRemainingBudget = 0;
  let unbudgetedActualSpendVnd = 0;
  let archivedActualNetSpendVnd = 0;

  const items = catalogList.map((def) => {
    const rec = byCode[def.code];
    rec.actualNetSpend = rec.actualOut - rec.actualIn;
    if (rec.budgetConfigured) {
      const annualBase = rec.annualBudget !== null ? rec.annualBudget : rec.plannedBudget;
      if (rec.annualBudget !== null && rec.annualBudget > 0) {
        rec.monthlyAccrual = Math.round(rec.annualBudget / 12);
        rec.accruedYtd = selectedMonth ? Math.round((rec.annualBudget * selectedMonth) / 12) : rec.annualBudget;
        rec.accruedToDate = rec.accruedYtd;
      } else if (rec.plannedBudget > 0) {
        rec.accruedYtd = selectedMonth ? Math.round((rec.plannedBudget * selectedMonth) / 12) : rec.plannedBudget;
        rec.accruedToDate = rec.accruedYtd;
      } else {
        rec.accruedYtd = 0;
        rec.accruedToDate = 0;
      }
      rec.remainingBudget = annualBase - rec.actualNetSpend;
      totalAnnualBudget += annualBase;
      totalPlannedBudget += rec.plannedBudget;
      totalAccruedYtd += rec.accruedYtd || 0;
      totalRemainingBudget += rec.remainingBudget;
    } else {
      rec.annualBudget = null;
      rec.monthlyAccrual = null;
      rec.accruedYtd = null;
      rec.accruedToDate = null;
      rec.remainingBudget = null;
      unbudgetedActualSpendVnd += rec.actualNetSpend;
    }
    totalActualIn += rec.actualIn;
    totalActualOut += rec.actualOut;
    totalActualNetSpend += rec.actualNetSpend;
    return rec;
  });

  const archivedItems = Object.values(archivedByCode);
  for (const arch of archivedItems) {
    arch.actualNetSpend = arch.actualOut - arch.actualIn;
    totalActualIn += arch.actualIn;
    totalActualOut += arch.actualOut;
    totalActualNetSpend += arch.actualNetSpend;
    archivedActualNetSpendVnd += arch.actualNetSpend;
  }

  return {
    targetMonth: cleanTargetMonth,
    selectedMonth: selectedMonth || null,
    cumulativeYtd: hasAnnualBudgetMode,
    affectsAccountingProfit: false,
    affectsLanAnhCommission: false,
    virtualCostWhenEmpty: 0,
    items,
    byCode,
    archivedItems,
    archivedByCode,
    totals: {
      totalAnnualBudget,
      totalPlannedBudget,
      totalAccruedYtd,
      totalAccruedToDate: totalAccruedYtd,
      totalActualIn,
      totalActualOut,
      totalActualNetSpend,
      totalRemainingBudget,
      unbudgetedActualSpendVnd,
      archivedActualNetSpendVnd
    }
  };
}

export function validateReserveFundSplit(totalAmount, splits = [], options = {}) {
  const expectedTotal = Math.round(Number(totalAmount) || 0);
  if (!Number.isSafeInteger(expectedTotal) || expectedTotal <= 0) {
    return {
      ok: false,
      errorCode: 'INVALID_TOTAL_AMOUNT',
      totalAmount: expectedTotal,
      allocatedTotal: 0,
      difference: expectedTotal,
      splits: []
    };
  }
  if (!Array.isArray(splits) || splits.length === 0) {
    return {
      ok: false,
      errorCode: 'EMPTY_RESERVE_SPLITS',
      totalAmount: expectedTotal,
      allocatedTotal: 0,
      difference: expectedTotal,
      splits: []
    };
  }
  const normalizedSplits = [];
  const seen = new Set();
  let allocatedTotal = 0;

  for (const item of splits) {
    if (!item || typeof item !== 'object') {
      return {
        ok: false,
        errorCode: 'INVALID_RESERVE_FUND_CODE',
        totalAmount: expectedTotal,
        allocatedTotal,
        difference: expectedTotal - allocatedTotal,
        splits: normalizedSplits
      };
    }
    const code = normalizeReserveFundCode(item.code || item.reserveFundCode || item.fundCode || '', options);
    if (!code) {
      return {
        ok: false,
        errorCode: 'INVALID_RESERVE_FUND_CODE',
        totalAmount: expectedTotal,
        allocatedTotal,
        difference: expectedTotal - allocatedTotal,
        splits: normalizedSplits
      };
    }
    if (seen.has(code)) {
      return {
        ok: false,
        errorCode: 'DUPLICATE_RESERVE_FUND_CODE',
        totalAmount: expectedTotal,
        allocatedTotal,
        difference: expectedTotal - allocatedTotal,
        splits: normalizedSplits
      };
    }
    const amount = Math.round(Number(item.amount ?? item.amountVnd) || 0);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return {
        ok: false,
        errorCode: 'INVALID_SPLIT_AMOUNT',
        totalAmount: expectedTotal,
        allocatedTotal,
        difference: expectedTotal - allocatedTotal,
        splits: normalizedSplits
      };
    }
    seen.add(code);
    allocatedTotal += amount;
    normalizedSplits.push({
      code,
      amount,
      note: sanitizeOpsText(item.note || '', 200)
    });
  }

  if (allocatedTotal !== expectedTotal) {
    return {
      ok: false,
      errorCode: allocatedTotal > expectedTotal ? 'SPLIT_EXCEEDS_TOTAL' : 'SPLIT_SUM_MISMATCH',
      totalAmount: expectedTotal,
      allocatedTotal,
      difference: expectedTotal - allocatedTotal,
      splits: normalizedSplits
    };
  }

  return {
    ok: true,
    errorCode: '',
    totalAmount: expectedTotal,
    allocatedTotal,
    difference: 0,
    splits: normalizedSplits
  };
}

export const FINANCE_2027_FOUR_ZONES = Object.freeze({
  reconcile: Object.freeze({
    id: 'reconcile',
    label: 'Đối soát',
    readOnly: false,
    subTabs: Object.freeze([
      Object.freeze({ id: 'reconcile_2027', label: 'Đối soát 2027' }),
      Object.freeze({ id: 'vat_invoices', label: 'Hóa đơn VAT' })
    ]),
    legacyAliases: Object.freeze(['thuchi', 'invoices', 'reconcile'])
  }),
  debts: Object.freeze({
    id: 'debts',
    label: 'Công nợ',
    readOnly: false,
    subTabs: Object.freeze([
      Object.freeze({ id: 'customer_supplier_debt', label: 'Công nợ Khách & NCC' }),
      Object.freeze({ id: 'director_debt', label: 'Công nợ Giám đốc', restrictedRoles: Object.freeze(['accountant', 'founder']) })
    ]),
    legacyAliases: Object.freeze(['congno', 'debts'])
  }),
  payroll_commissions: Object.freeze({
    id: 'payroll_commissions',
    label: 'Lương & hoa hồng',
    readOnly: false,
    subTabs: Object.freeze([
      Object.freeze({ id: 'commissions', label: 'Hoa hồng Sales/CTV' }),
      Object.freeze({ id: 'payroll_insurance', label: 'Bảng lương & bảo hiểm' }),
      Object.freeze({ id: 'multi_period_cost', label: 'Phân bổ chi phí nhiều kỳ' })
    ]),
    legacyAliases: Object.freeze(['commissions', 'payroll'])
  }),
  reports: Object.freeze({
    id: 'reports',
    label: 'Báo cáo',
    readOnly: true,
    subTabs: Object.freeze([
      Object.freeze({ id: 'report_2027_7groups', label: 'Báo cáo 7 nhóm × 5 cột' }),
      Object.freeze({ id: 'reserve_funds', label: 'Quỹ dự phòng (5 mã DP)' }),
      Object.freeze({ id: 'bi_dashboard', label: 'Tổng quan tài chính' })
    ]),
    legacyAliases: Object.freeze(['reports'])
  })
});

export const REPORT_2027_7GROUPS_5COLS_SPEC = Object.freeze({
  version: '2027.1',
  readOnly: true,
  marketingExcludesCommissions: true,
  modes: Object.freeze(['PLANNED', 'ACTUAL']),
  modeLabels: Object.freeze({
    PLANNED: 'Kế hoạch',
    ACTUAL: 'Thực tế'
  }),
  columns: Object.freeze([
    Object.freeze({ key: 'VPPT', label: 'VPPT', isTotal: false }),
    Object.freeze({ key: 'VPDN', label: 'VPĐN', isTotal: false }),
    Object.freeze({ key: 'VPHN', label: 'VPHN', isTotal: false }),
    Object.freeze({ key: 'HQ', label: 'Trụ sở', isTotal: false }),
    Object.freeze({ key: 'TOTAL', label: 'Tổng cộng', isTotal: true })
  ]),
  groups: Object.freeze([
    Object.freeze({
      id: 'REVENUE_AND_GROSS_PROFIT',
      order: 1,
      label: 'Doanh thu & Lợi nhuận gộp',
      categoryIds: Object.freeze(['THANH_TOAN_NCC', 'HOAN_TIEN_KHACH', 'HOAN_TIEN_NCC'])
    }),
    Object.freeze({
      id: 'PAYROLL_AND_INSURANCE',
      order: 2,
      label: 'Lương & bảo hiểm',
      categoryIds: Object.freeze(['LUONG_BAO_HIEM', 'THUONG_PHUC_LOI'])
    }),
    Object.freeze({
      id: 'COMMISSIONS',
      order: 3,
      label: 'Hoa hồng Sales/CTV',
      categoryIds: Object.freeze(['HOA_HONG_SALES_CTV'])
    }),
    Object.freeze({
      id: 'MARKETING',
      order: 4,
      label: 'Marketing',
      categoryIds: Object.freeze(['MARKETING']),
      excludesCommissions: true
    }),
    Object.freeze({
      id: 'OFFICE_AND_OPERATIONS',
      order: 5,
      label: 'Văn phòng & Vận hành',
      categoryIds: Object.freeze(['THUE_VAN_PHONG', 'VAN_PHONG_DICH_VU', 'CONG_TAC_KHAO_SAT', 'TIEP_KHACH_DOI_TAC', 'MUA_SAM_TAI_SAN'])
    }),
    Object.freeze({
      id: 'FINANCE_TAX_AND_OTHER',
      order: 6,
      label: 'Tài chính, Thuế & Chi phí khác',
      categoryIds: Object.freeze(['PHI_NGAN_HANG', 'THUE_NSNN', 'CHI_PHI_KHAC', 'LAI_NGAN_HANG', 'INCENTIVE_CASHBACK_NCC', 'THU_KHAC'])
    }),
    Object.freeze({
      id: 'RESERVE_AND_PARTNER_SETTLEMENT',
      order: 7,
      label: 'Quỹ dự phòng & Đối tác Commit',
      categoryIds: Object.freeze(['QUY_DU_PHONG', 'NHAN_COC_DOI_TAC_COMMIT', 'HOAN_COC_DOI_TAC_COMMIT', 'THANH_TOAN_LOI_NHUAN_DOI_TAC']),
      reserveAffectsAccountingProfit: false
    })
  ])
});

// v6.11.65 (Item #6): Canonical 5 Unit Columns & 7-Group Lan Anh Unified Summary Report (I..VII)
export const REPORT_UNIT_COLUMNS = Object.freeze([
  Object.freeze({ key: 'VPPT', code: 'VPPT', label: 'VP Phú Thọ', shortLabel: 'VPPT', isTotal: false }),
  Object.freeze({ key: 'VPDN', code: 'VPDN', label: 'VP Đà Nẵng', shortLabel: 'VPĐN', isTotal: false }),
  Object.freeze({ key: 'VPHN', code: 'VPHN', label: 'VP Hà Nội', shortLabel: 'VPHN', isTotal: false }),
  Object.freeze({ key: 'HQ', code: 'HQ', label: 'Trụ sở', shortLabel: 'Trụ sở', isTotal: false }),
  Object.freeze({ key: 'TOTAL', code: 'TOTAL', label: 'Tổng cộng', shortLabel: 'Tổng', isTotal: true })
]);

export const LAN_ANH_SUMMARY_REPORT_7GROUPS = Object.freeze([
  Object.freeze({
    id: 'GROUP_I_REVENUE',
    roman: 'I',
    order: 1,
    key: 'revenue',
    label: 'I. Thu',
    unit: 'VND',
    subItems: Object.freeze([
      Object.freeze({ key: 'booking_received', label: 'Thu booking' }),
      Object.freeze({ key: 'office_income', label: 'Thu văn phòng' }),
      Object.freeze({ key: 'other_income', label: 'Thu khác' })
    ])
  }),
  Object.freeze({
    id: 'GROUP_II_COSTS',
    roman: 'II',
    order: 2,
    key: 'costs',
    label: 'II. Chi phí',
    unit: 'VND',
    subItems: Object.freeze([
      Object.freeze({ key: 'paid', label: 'Đã chi' }),
      Object.freeze({ key: 'remaining_payable', label: 'Còn phải chi' })
    ])
  }),
  Object.freeze({
    id: 'GROUP_III_BOOKING_PROFIT',
    roman: 'III',
    order: 3,
    key: 'booking_profit',
    label: 'III. Lợi nhuận booking',
    unit: 'VND',
    subItems: Object.freeze([
      Object.freeze({ key: 'prior_period_booking_profit', label: 'Lợi nhuận booking kỳ trước' }),
      Object.freeze({ key: 'profit_after_cost_before_other', label: 'Lợi nhuận sau chi phí (trước chi phí khác)' })
    ])
  }),
  Object.freeze({
    id: 'GROUP_IV_REMAINING_RECEIVABLE',
    roman: 'IV',
    order: 4,
    key: 'remaining_receivable',
    label: 'IV. Còn phải thu',
    unit: 'VND',
    subItems: Object.freeze([])
  }),
  Object.freeze({
    id: 'GROUP_V_TOTAL_ORDERS',
    roman: 'V',
    order: 5,
    key: 'total_orders',
    label: 'V. Tổng số đơn trong kỳ',
    unit: 'COUNT',
    subItems: Object.freeze([])
  }),
  Object.freeze({
    id: 'GROUP_VI_OTHER_COSTS',
    roman: 'VI',
    order: 6,
    key: 'other_costs',
    label: 'VI. Chi phí khác',
    unit: 'VND',
    subItems: Object.freeze([])
  }),
  Object.freeze({
    id: 'GROUP_VII_COMPANY_NET_PL',
    roman: 'VII',
    order: 7,
    key: 'company_net_profit_loss',
    label: 'VII. Lỗ / Lãi công ty',
    unit: 'VND',
    subItems: Object.freeze([])
  })
]);

export const COMMISSION_6_STATES = Object.freeze({
  projected: Object.freeze({
    key: 'projected',
    order: 1,
    label: 'Hoa hồng dự kiến',
    description: 'Ước tính hoa hồng trên các đơn phát sinh trong kỳ.'
  }),
  ineligible_unpaid_or_missing_net: Object.freeze({
    key: 'ineligible_unpaid_or_missing_net',
    order: 2,
    label: 'Chưa đủ điều kiện (chưa thu đủ / thiếu NET)',
    description: 'Đơn chưa thu đủ tiền khách hoặc chưa nhập đủ giá NET NCC.'
  }),
  eligible_pending_close: Object.freeze({
    key: 'eligible_pending_close',
    order: 3,
    label: 'Đủ điều kiện chờ chốt kỳ',
    description: 'Đơn đã thu đủ & đủ NET, sẵn sàng chốt kỳ (sau giữ lại 5% và cộng 100% thưởng QR Tingee).'
  }),
  closed_payable: Object.freeze({
    key: 'closed_payable',
    order: 4,
    label: 'Đã chốt - Phải trả kỳ này',
    description: 'Hoa hồng đã chốt kỳ, phải thanh toán sau khi trừ giữ lại 5% và cộng thưởng QR Tingee.'
  }),
  held_5pct_reserve: Object.freeze({
    key: 'held_5pct_reserve',
    order: 5,
    label: 'Giữ lại 5% cuối năm',
    description: 'Chỉ giữ 5% trên phần hoa hồng thuộc diện giữ; miễn giữ 5% trên thưởng QR Tingee.'
  }),
  paid_reconciled: Object.freeze({
    key: 'paid_reconciled',
    order: 6,
    label: 'Đã chi trả (đối soát)',
    description: 'Hoa hồng đã chi trả và đối soát xong.'
  })
});

/* ============================================================================
 * v6.8.41 (Đợt 1 — Wave 0 P0 Voucher Verification & Official Receipt PDF Lock)
 * Two-prong positive verification rule:
 *   - Hard-blocks PTC, pending/unverified/draft/void/cancelled/deleted/rejected,
 *     isVerified === false, exportablePdf === false, and unverified PT1000 (UNC without bank proof)
 *   - Preserves valid legacy PT with bankTxId / linkedBankTxId / reconcileIdemKey /
 *     sourcePtcVoucherNo / isVerifiedDynamicQr / isVerified === true / approved cash with createdBy
 * ============================================================================ */

export const UNVERIFIED_RECEIPT_PDF_REASON = 'UNVERIFIED_OR_PENDING_RECEIPT';

export const BLOCKED_CASH_VOUCHER_STATUSES = new Set([
  'pending',
  'pending_verify',
  'pending_confirm',
  'pending_approval',
  'pending_transfer',
  'pending_reconcile',
  'waiting_transfer',
  'waiting_reconcile',
  'waiting_statement',
  'approved_pending_transfer',
  'approved_waiting_payment',
  'transferred_waiting_statement',
  'transferred',
  'unverified',
  'unpaid',
  'unreconciled',
  'unmatched',
  'draft',
  'returned',
  'void',
  'voided',
  'cancelled',
  'canceled',
  'deleted',
  'rejected'
]);

const HARD_TERMINAL_OR_DRAFT_PC_STATUSES = new Set([
  'draft',
  'pending_approval',
  'returned',
  'void',
  'voided',
  'cancelled',
  'canceled',
  'deleted',
  'rejected'
]);

const NON_RECONCILED_PC_RECONCILE_STATUSES = new Set([
  'pending',
  'unreconciled',
  'unmatched',
  'waiting',
  'waiting_statement',
  'mismatch'
]);

const NON_PAID_PC_PAYMENT_STATUSES = new Set([
  'unpaid',
  'pending',
  'pending_transfer',
  'waiting_transfer',
  'waiting_statement',
  'waiting_reconcile',
  'transferred',
  'transferred_waiting_statement'
]);

const BLOCKED_VERIFICATION_STATUSES = new Set([
  'pending',
  'pending_verify',
  'pending_confirm',
  'unverified',
  'rejected'
]);

function unwrapVoucherRecord(raw) {
  if (!raw || typeof raw !== 'object') return { v: null, outerBlocked: true };
  const outerBlocked = raw.exportablePdf === false || raw.isVerified === false;
  const v = (raw.voucher && typeof raw.voucher === 'object' && !raw.voucherType && !raw.voucherNo)
    ? raw.voucher
    : raw;
  return { v, outerBlocked };
}

function isStrictBlockedVoucherBase(v, outerBlocked = false) {
  if (!v || typeof v !== 'object' || outerBlocked) return true;
  if (v.isDeleted === true || v.isCancelled === true || v.isVerified === false || v.exportablePdf === false) return true;
  const statusLower = String(v.status || '').trim().toLowerCase();
  if (statusLower && BLOCKED_CASH_VOUCHER_STATUSES.has(statusLower)) return true;
  const verifyLower = String(v.verificationStatus || '').trim().toLowerCase();
  if (verifyLower && BLOCKED_VERIFICATION_STATUSES.has(verifyLower)) return true;
  const approvalLower = String(v.approvalStatus || '').trim().toLowerCase();
  if (approvalLower && BLOCKED_CASH_VOUCHER_STATUSES.has(approvalLower)) return true;
  const voucherNo = String(v.voucherNo || '').trim().toUpperCase();
  if (/^PTC/i.test(voucherNo)) return true;
  const rawType = String(v.voucherType || '').trim().toUpperCase();
  if (!rawType || rawType === 'PTC' || rawType === 'PENDING_RECEIPT') return true;
  return false;
}

function hasPositivePaymentBankProof(v) {
  if (!v || typeof v !== 'object') return false;
  const disbLower = String(v.disbursementStatus || '').trim().toLowerCase();
  const reconcileLower = String(v.reconcileStatus || '').trim().toLowerCase();
  const hasMatchedPayments = Array.isArray(v.matchedPayments)
    && v.matchedPayments.some((mp) => (
      mp
      && typeof mp === 'object'
      && Math.round(Number(mp.amountVnd ?? mp.amount) || 0) > 0
      && Boolean(resolveStatementTxDateIso(mp) || mp.bankTxId || mp.txId || mp.txFingerprint)
    ));
  const hasMatchedBankTx = Boolean(
    v.bankTxId
    || v.linkedBankTxId
    || v.reconciledBankTxId
    || v.reconcileTxId
    || v.reconcileIdemKey
    || v.matchedStatementAt
    || (Array.isArray(v.matchedBankTxIds) && v.matchedBankTxIds.length > 0)
    || hasMatchedPayments
  );
  const hasStatementDate = Boolean(resolveStatementTxDateIso(v));
  const isMatchedReconcileFlag = Boolean(
    disbLower === 'matched_paid'
    || v.isReconciled === true
    || reconcileLower === 'reconciled'
    || reconcileLower === 'matched'
  );
  return hasMatchedBankTx || hasStatementDate || isMatchedReconcileFlag;
}

/**
 * True ONLY when a PC voucher is in `partial_paid` state with `actualPaidVnd > 0`
 * AND positive bank-statement proof for the matched portion.
 */
export function isPartialPaidPaymentVoucher(raw) {
  const { v, outerBlocked } = unwrapVoucherRecord(raw);
  if (!v || typeof v !== 'object' || outerBlocked) return false;
  if (v.isDeleted === true || v.isCancelled === true || v.isFundTransfer === true || v.isVerified === false) return false;
  const vt = normalizeVoucherType(v.voucherType);
  if (vt !== VOUCHER_TYPES.PAYMENT) return false;
  const statusLower = String(v.status || '').trim().toLowerCase();
  const disbLower = String(v.disbursementStatus || '').trim().toLowerCase();
  const payLower = String(v.paymentStatus || '').trim().toLowerCase();
  if (HARD_TERMINAL_OR_DRAFT_PC_STATUSES.has(statusLower) || HARD_TERMINAL_OR_DRAFT_PC_STATUSES.has(disbLower)) {
    return false;
  }
  const isPartialStatus = statusLower === 'partial_paid' || disbLower === 'partial_paid' || payLower === 'partial_paid';
  if (!isPartialStatus) return false;
  if (v.isReconciled === false) return false;
  const recLower = String(v.reconcileStatus || '').trim().toLowerCase();
  if (recLower && NON_RECONCILED_PC_RECONCILE_STATUSES.has(recLower)) return false;
  const actualPaid = Math.max(0, Math.round(Number(v.actualPaidVnd) || 0));
  if (actualPaid <= 0) return false;
  return hasPositivePaymentBankProof(v);
}

/**
 * Strict Reconciled-Only PC gate (v6.11.68 Priority #1):
 *   Chờ duyệt -> Chờ chuyển -> Chờ đối soát -> Đã chi ONLY when matched on bank statement!
 *   - `uncSent: true` is strictly tracking-only and NEVER counts as paid.
 *   - `partial_paid` passes ONLY when `actualPaidVnd > 0` with bank-statement proof (callers MUST use actualPaidVnd, never full amount).
 */
function isVerifiedPaymentVoucherCore(v, outerBlocked = false) {
  if (!v || typeof v !== 'object' || outerBlocked) return false;
  if (
    v.isDeleted === true
    || v.isCancelled === true
    || v.isFundTransfer === true
    || v.isVerified === false
    || v.isReconciled === false
    || v.isPaid === false
    || v.exportablePdf === false
  ) {
    return false;
  }
  const recordKind = String(v.recordKind || v.recordType || v.docKind || v.kind || '').trim().toLowerCase();
  if (recordKind && NON_BANK_CASH_RECORD_KINDS.has(recordKind)) return false;
  const voucherNo = String(v.voucherNo || v.voucherId || '').trim().toUpperCase();
  if (/^(?:PTC|CQ|DNC|PAYREQ|ADV)/i.test(voucherNo)) return false;

  const verifyLower = String(v.verificationStatus || '').trim().toLowerCase();
  if (verifyLower && BLOCKED_VERIFICATION_STATUSES.has(verifyLower)) return false;

  const recLower = String(v.reconcileStatus || '').trim().toLowerCase();
  if (recLower && NON_RECONCILED_PC_RECONCILE_STATUSES.has(recLower)) return false;

  const payLower = String(v.paymentStatus || '').trim().toLowerCase();
  if (payLower && NON_PAID_PC_PAYMENT_STATUSES.has(payLower)) return false;

  if (v.waitingReconcile === true || v.transferredWaitingStatement === true) return false;

  if (v.appliedToOrderCash === false && Boolean(String(v.orderCode || '').trim())) {
    return false;
  }

  // Partial-paid PC: allowed ONLY for its bank-matched actualPaidVnd > 0 (waitingBankStatement may remain true for remaining balance)
  if (isPartialPaidPaymentVoucher(v)) {
    return true;
  }

  if (v.waitingBankStatement === true) return false;

  const statusLower = String(v.status || '').trim().toLowerCase();
  if (statusLower && BLOCKED_CASH_VOUCHER_STATUSES.has(statusLower)) return false;

  const disbLower = String(v.disbursementStatus || '').trim().toLowerCase();
  if (disbLower && NON_BANK_DISBURSEMENT_STATUSES.has(disbLower)) return false;

  const approvalLower = String(v.approvalStatus || '').trim().toLowerCase();
  if (approvalLower && BLOCKED_CASH_VOUCHER_STATUSES.has(approvalLower)) return false;

  // Explicit 0 actualPaidVnd with remaining unpaid balance -> not paid!
  if (
    v.actualPaidVnd !== undefined
    && v.actualPaidVnd !== null
    && Math.round(Number(v.actualPaidVnd) || 0) <= 0
    && Math.round(Number(v.remainingToPayVnd ?? v.amountVnd ?? v.amount ?? 0) || 0) > 0
  ) {
    return false;
  }

  return hasPositivePaymentBankProof(v);
}

/**
 * Positive 2-prong verification for real cash vouchers (PT / PC).
 * - PT: Blocks unverified PT1000 (customer UNC without bank proof) while keeping valid legacy PT intact.
 * - PC: Strictly reconciled-only (bank-statement-matched `Đã chi` or `partial_paid` with `actualPaidVnd > 0`).
 */
export function isVerifiedCashVoucher(raw) {
  const { v, outerBlocked } = unwrapVoucherRecord(raw);
  if (!v || typeof v !== 'object' || outerBlocked) return false;

  const vt = normalizeVoucherType(v.voucherType);
  if (vt === EXTENDED_VOUCHER_TYPES.PENDING_RECEIPT || vt === EXTENDED_VOUCHER_TYPES.FUND_TRANSFER) {
    return false;
  }
  if (vt === VOUCHER_TYPES.PAYMENT) {
    return isVerifiedPaymentVoucherCore(v, outerBlocked);
  }
  if (isStrictBlockedVoucherBase(v, outerBlocked)) return false;
  if (vt !== VOUCHER_TYPES.RECEIPT) {
    return false;
  }

  // Prong A: Verified money-in proof (bank statement / Tingee QR / PTC conversion / verified flag / approved cash with creator)
  const pm = String(v.paymentMethod || '').trim().toLowerCase();
  const statusLower = String(v.status || '').trim().toLowerCase();
  const approvalLower = String(v.approvalStatus || '').trim().toLowerCase();
  const sourceTagUpper = String(v.sourceTag || '').trim().toUpperCase();
  const hasCreator = Boolean(String(v.createdBy || v.createdByEmail || v.approvedBy || '').trim());
  const isCashApproved = (pm === 'cash' || pm === 'tien_mat')
    && hasCreator
    && (
      approvalLower === 'approved'
      || approvalLower === 'confirmed'
      || statusLower === 'approved'
      || statusLower === 'confirmed'
    );

  const hasMoneyProof = Boolean(
    v.bankTxId
    || v.linkedBankTxId
    || v.reconcileTxId
    || v.reconcileIdemKey
    || v.sourcePtcVoucherNo
    || v.isVerifiedDynamicQr === true
    || sourceTagUpper === 'QR_AUTO_RECEIPT'
    || v.isVerified === true
    || isCashApproved
  );
  if (!hasMoneyProof) return false;

  // Prong B: Valid order allocation or confirmed state when attached to an order
  const hasOrderCode = Boolean(String(v.orderCode || '').trim());
  if (hasOrderCode) {
    const allocStatus = String(v.allocationStatus || '').trim().toLowerCase();
    if (allocStatus === 'unallocated' || allocStatus === 'pending_allocation') {
      return false;
    }
    const hasAllocationOrConfirmed = Boolean(
      v.appliedToOrderCash === true
      || Number(v.allocatedAmount) > 0
      || Number(v.actualReceivedAfter) > 0
      || v.isVerified === true
      || v.isVerifiedDynamicQr === true
      || sourceTagUpper === 'QR_AUTO_RECEIPT'
      || v.reconcileIdemKey
      || v.bankTxId
      || v.linkedBankTxId
      || v.reconcileTxId
      || v.sourcePtcVoucherNo
      || isCashApproved
    );
    if (!hasAllocationOrConfirmed) return false;
  }

  return true;
}

/**
 * Single source of truth for whether an official receipt/payment PDF may be exported.
 * - PT: MUST pass isVerifiedCashVoucher(v) (2-prong positive rule; locks PT1000 fail-closed)
 * - PC: Allowed when not voided/pending/unverified/deleted/exportablePdf=false
 * - PTC / CQ / ADJ / missing type: Strictly FALSE
 */
export function canExportOfficialReceiptPdf(raw) {
  const { v, outerBlocked } = unwrapVoucherRecord(raw);
  if (isStrictBlockedVoucherBase(v, outerBlocked)) return false;
  const rawType = String(v.voucherType || '').trim().toUpperCase();
  if (rawType === 'PT' || rawType === 'RECEIPT') {
    return isVerifiedCashVoucher(v);
  }
  if (rawType === 'PC' || rawType === 'PAYMENT') {
    return isVerifiedCashVoucher(v);
  }
  return false;
}

/* ============================================================================
 * v6.8.43 (Đợt 3/4 — Wave 0 Accounting 3-Role Isolation, VAT M01,
 * Payment/COD/Advance M03, Supplier Credit Offset M06 & M15B Controls)
 * ============================================================================ */

export const ACCOUNTING_SUBROLES = Object.freeze({
  GENERAL: 'accountant_general',
  TAX: 'accountant_tax',
  PAYMENT: 'accountant_payment'
});

export function resolveAccountingSubrole(actor = null) {
  if (!actor || typeof actor !== 'object') return '';
  const explicit = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (
    explicit === ACCOUNTING_SUBROLES.GENERAL
    || explicit === ACCOUNTING_SUBROLES.TAX
    || explicit === ACCOUNTING_SUBROLES.PAYMENT
  ) {
    return explicit;
  }
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === ACCOUNTING_SUBROLES.TAX) return ACCOUNTING_SUBROLES.TAX;
  if (persona === ACCOUNTING_SUBROLES.PAYMENT) return ACCOUNTING_SUBROLES.PAYMENT;
  if (persona === 'accountant') return ACCOUNTING_SUBROLES.GENERAL;
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return '';

  const email = String(actor.email || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};

  // v6.11.65 (Item #13): Hard separation between Phuong Linh ADOS (sales own) vs AGM (accountant_payment)
  if (email === 'ados@timestravel.vn') {
    return '';
  }

  if (
    actor.isTaxAccountant === true
    || role === 'accountant_tax'
    || role === 'ops_vat_only'
    || role === 'vat_accountant'
    || staffId === 'NV006'
    || perms.ops_vat_only === true
    || perms.col_BK === true
    || perms.vat_only === true
  ) {
    return ACCOUNTING_SUBROLES.TAX;
  }
  if (
    actor.isPaymentAccountant === true
    || email === 'agm.timestravel@gmail.com'
    || email.startsWith('agm.')
    || role === 'accountant_payment'
    || role === 'ops_payment_only'
    || role === 'payment_accountant'
    || staffId === 'NV007'
    || perms.ops_payment_only === true
    || perms.col_BL === true
    || perms.payment_only === true
  ) {
    return ACCOUNTING_SUBROLES.PAYMENT;
  }
  const isExplicitNonAccountantRole = ['manager', 'ops_manager', 'agm', 'director', 'founder', 'team_lead'].includes(role);
  if (
    actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || actor.isAccountant === true
    || role === 'accountant'
    || role === 'ops_accountant'
    || role === 'accountant_general'
    || (staffId === 'NV005' && !isExplicitNonAccountantRole)
    || perms.ops_finance === true
  ) {
    return ACCOUNTING_SUBROLES.GENERAL;
  }
  return '';
}

const TAX_ACCOUNTANT_RESTRICTED_KEYS = Object.freeze([
  'totalNet',
  'unitNet',
  'netPrice',
  'netPriceVnd',
  'netTotal',
  'netTotalVnd',
  'netAmount',
  'netCost',
  'netMissingCount',
  'netBreakdown',
  'orderProfit',
  'profitVnd',
  'profit',
  'grossProfit',
  'accountingGrossProfit',
  'commission',
  'commissionAmount',
  'commissionRatePct',
  'salesCommissionAmount',
  'companyRetainedAmount',
  'totalPayable',
  'actualPaid',
  'remainingPayable',
  'supplierPaid',
  'supplierFunds',
  'directorDebt',
  'reserveFunds',
  'cashflow',
  'netCashFlow',
  'kpiRank',
  'kpiTargetVnd',
  'operatingExpenseTotal',
  'paymentSchedules',
  'creditOffsetProposals',
  'pendingCreditOffsets',
  'hasPendingCreditOffset',
  'pendingCreditOffsetCount',
  'pendingCreditOffsetTotalVnd',
  'uncReminders',
  'disbursementRequests',
  'paymentVouchers',
  'crmCustomer',
  'rawBankTransactions',
  'bankStatement',
  'fundLedgers'
]);

const TAX_ACCOUNTANT_RESTRICTED_KEY_SET = new Set(TAX_ACCOUNTANT_RESTRICTED_KEYS);

const PAYMENT_ACCOUNTANT_RESTRICTED_KEYS = Object.freeze([
  'orderProfit',
  'profitVnd',
  'profit',
  'grossProfit',
  'accountingGrossProfit',
  'commission',
  'commissionAmount',
  'commissionRatePct',
  'salesCommissionAmount',
  'companyRetainedAmount',
  'totalNet',
  'unitNet',
  'netPrice',
  'netPriceVnd',
  'netTotal',
  'netTotalVnd',
  'netAmount',
  'netBreakdown',
  'kpiRank',
  'kpiTargetVnd'
]);

const PAYMENT_ACCOUNTANT_RESTRICTED_KEY_SET = new Set(PAYMENT_ACCOUNTANT_RESTRICTED_KEYS);
const DEEP_STRIP_CYCLE_SENTINEL = Symbol('DEEP_STRIP_CYCLE');

function deepStripRestrictedKeysInternal(root, blockedKeySet) {
  if (!root || typeof root !== 'object') return root;
  const active = new WeakSet();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return node;
    if (node instanceof Date) return new Date(node.getTime());
    if (active.has(node)) return DEEP_STRIP_CYCLE_SENTINEL;
    active.add(node);
    try {
      if (Array.isArray(node)) {
        const arrOut = [];
        for (let i = 0; i < node.length; i += 1) {
          const item = walk(node[i]);
          if (item !== DEEP_STRIP_CYCLE_SENTINEL) {
            arrOut.push(item);
          }
        }
        return arrOut;
      }
      const out = {};
      for (const [k, v] of Object.entries(node)) {
        if (blockedKeySet.has(k)) continue;
        const nextVal = walk(v);
        if (nextVal !== DEEP_STRIP_CYCLE_SENTINEL) {
          out[k] = nextVal;
        }
      }
      return out;
    } finally {
      active.delete(node);
    }
  };
  const result = walk(root);
  return result === DEEP_STRIP_CYCLE_SENTINEL ? {} : result;
}

/**
 * Recursively strips all Tax Accountant (accountant_tax) restricted fields across nested objects & arrays
 * (including services[], items[], roomLines[], summary, nested orders) using WeakSet cycle protection.
 * If actor is provided and is NOT accountant_tax, returns payload unchanged.
 * If actor is omitted/null, strips unconditionally using TAX_ACCOUNTANT_RESTRICTED_KEYS.
 */
export function deepStripRestrictedFieldsForTaxAccountant(payload, actor = null) {
  if (!payload || typeof payload !== 'object') return payload;
  if (actor !== null && actor !== undefined) {
    const subrole = resolveAccountingSubrole(actor);
    if (subrole !== ACCOUNTING_SUBROLES.TAX) return payload;
  }
  return deepStripRestrictedKeysInternal(payload, TAX_ACCOUNTANT_RESTRICTED_KEY_SET);
}

/**
 * Hard-strip sensitive accounting fields by subrole (recursive with WeakSet cycle protection):
 *   - accountant_tax: NEVER sees NET, cost, profit, commission, payable, supplier paid, payment schedules,
 *     credit offsets, UNC reminders, disbursement/payment vouchers, CRM customer, raw bank statements, fund ledgers
 *   - accountant_payment: NEVER sees profit, commission, NET breakdown, KPI ranking (still sees totalReceivable, actualReceived, totalPayable, actualPaid, creditOffset, remainingPayable)
 */
export function stripRestrictedFieldsForAccountingSubrole(record, actor = null) {
  if (!record || typeof record !== 'object') return record;
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.TAX) {
    return deepStripRestrictedKeysInternal(record, TAX_ACCOUNTANT_RESTRICTED_KEY_SET);
  }
  if (subrole === ACCOUNTING_SUBROLES.PAYMENT) {
    return deepStripRestrictedKeysInternal(record, PAYMENT_ACCOUNTANT_RESTRICTED_KEY_SET);
  }
  return record;
}

export const TAX_INPUT_INVOICE_DOC_STATUSES = Object.freeze({
  RECEIVED: 'received',
  MISSING: 'missing'
});

export const TAX_INPUT_INVOICE_DOC_STATUS_LABELS = Object.freeze({
  received: 'Đã nhận',
  missing: 'Thiếu chứng từ'
});

export const TAX_INPUT_INVOICE_COLLECTION = 'ops_tax_input_invoices';
export const MST_CACHE_COLLECTION = 'ops_mst_cache';
export const MST_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Strict Vietnam Tax Code (MST) validator for T21-M01:
 * - Accepts 10 digits (e.g. 0109123456) or 10-3 branch digits (e.g. 0109123456-001)
 * - Rejects fake/all-identical digits (0000000000, 1111111111...), sequential placeholders (0123456789, 1234567890)
 * - Verifies official Vietnam General Department of Taxation (GDT) weighted checksum on first 10 digits:
 *     w = [31, 29, 23, 19, 17, 13, 7, 5, 3], d10 === 10 - (sum % 11)
 */
const FAKE_MST_SEQUENCES = new Set([
  '0123456789',
  '1234567890',
  '9876543210',
  '0987654321'
]);

export function validateVietnamTaxCodeStrict(rawMst) {
  const normalized = String(rawMst ?? '').trim().replace(/\s+/g, '');
  if (!normalized) {
    return { ok: false, normalized: '', errorCode: 'EMPTY_TAX_CODE', message: 'Vui lòng nhập Mã số thuế.' };
  }
  const m = /^(\d{10})(?:-(\d{3}))?$/.exec(normalized);
  if (!m) {
    return {
      ok: false,
      normalized,
      errorCode: 'INVALID_TAX_CODE_FORMAT',
      message: 'Mã số thuế phải gồm 10 chữ số (hoặc 10 số + gạch ngang + 3 số chi nhánh, VD: 0101234567-001).'
    };
  }
  const base10 = m[1];
  const branch3 = m[2] || '';
  if (/^(\d)\1{9}$/.test(base10) || FAKE_MST_SEQUENCES.has(base10)) {
    return {
      ok: false,
      normalized,
      errorCode: 'FAKE_TAX_CODE_REJECTED',
      message: 'Mã số thuế không hợp lệ (mã giả/trùng ký tự như 0000000000 bị chặn cứng).'
    };
  }
  if (branch3 && branch3 === '000') {
    return {
      ok: false,
      normalized,
      errorCode: 'INVALID_TAX_BRANCH_CODE',
      message: 'Mã chi nhánh MST (-000) không hợp lệ.'
    };
  }
  const weights = [31, 29, 23, 19, 17, 13, 7, 5, 3];
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(base10[i]) * weights[i];
  }
  const expectedDigit = 10 - (sum % 11);
  const actualDigit = Number(base10[9]);
  if (expectedDigit < 0 || expectedDigit > 9 || actualDigit !== expectedDigit) {
    return {
      ok: false,
      normalized,
      errorCode: 'INVALID_TAX_CODE_CHECKSUM',
      message: 'Mã số thuế sai chữ số kiểm tra theo chuẩn Tổng cục Thuế Việt Nam.'
    };
  }
  return {
    ok: true,
    normalized: branch3 ? `${base10}-${branch3}` : base10,
    base10,
    branch3,
    errorCode: '',
    message: ''
  };
}

/**
 * T21-M01 / v6.11.65 (Item #15): 2-Tab VAT Excel Export Schema
 * Tab 1 includes 'Đã thu' (actualReceived) right after 'Tổng thu' (totalReceivable),
 * while strictly keeping NET / Profit / Commission / ActualPaid forbidden.
 */
export const VAT_EXCEL_2TABS_SCHEMA = Object.freeze({
  tab1: Object.freeze({
    name: 'DANH SÁCH BOOKING',
    columnCount: 15,
    forbiddenKeys: Object.freeze(['totalNet', 'orderProfit', 'profitVnd', 'commission', 'actualPaid']),
    columns: Object.freeze([
      Object.freeze({ key: 'stt', header: 'STT', type: 'number', width: 6 }),
      Object.freeze({ key: 'orderCode', header: 'Mã booking', type: 'string', width: 18 }),
      Object.freeze({ key: 'bookedDate', header: 'Ngày tạo', type: 'date', width: 14 }),
      Object.freeze({ key: 'checkIn', header: 'Check-in', type: 'date', width: 14 }),
      Object.freeze({ key: 'checkOut', header: 'Check-out', type: 'date', width: 14 }),
      Object.freeze({ key: 'serviceSummary', header: 'Dịch vụ / NCC', type: 'string', width: 30 }),
      Object.freeze({ key: 'guestRepName', header: 'Khách đại diện', type: 'string', width: 22 }),
      Object.freeze({ key: 'buyerName', header: 'Đơn vị mua hàng', type: 'string', width: 26 }),
      Object.freeze({ key: 'taxCode', header: 'MST', type: 'string', width: 16 }),
      Object.freeze({ key: 'totalReceivable', header: 'Tổng thu', type: 'number', width: 16 }),
      Object.freeze({ key: 'actualReceived', header: 'Đã thu', type: 'number', width: 16 }),
      Object.freeze({ key: 'vatStatusLabel', header: 'Trạng thái VAT', type: 'string', width: 18 }),
      Object.freeze({ key: 'invoiceNumber', header: 'Số hóa đơn', type: 'string', width: 16 }),
      Object.freeze({ key: 'payerAlert', header: 'Cảnh báo người CK', type: 'string', width: 24 }),
      Object.freeze({ key: 'salesName', header: 'Nhân viên phụ trách', type: 'string', width: 20 })
    ])
  }),
  tab2: Object.freeze({
    name: 'CHI TIẾT XUẤT HÓA ĐƠN',
    columnCount: 13,
    columns: Object.freeze([
      Object.freeze({ key: 'stt', header: 'STT', type: 'number', width: 6 }),
      Object.freeze({ key: 'orderCode', header: 'Mã booking', type: 'string', width: 18 }),
      Object.freeze({ key: 'companyName', header: 'Tên công ty xuất HĐ', type: 'string', width: 28 }),
      Object.freeze({ key: 'taxCode', header: 'MST', type: 'string', width: 16 }),
      Object.freeze({ key: 'companyAddress', header: 'Địa chỉ hóa đơn', type: 'string', width: 32 }),
      Object.freeze({ key: 'receiverEmail', header: 'Email nhận HĐĐT', type: 'string', width: 24 }),
      Object.freeze({ key: 'invoiceContent', header: 'Nội dung xuất hóa đơn', type: 'string', width: 32 }),
      Object.freeze({ key: 'amountPreTax', header: 'Tiền trước thuế', type: 'number', width: 16 }),
      Object.freeze({ key: 'vatRatePct', header: 'Thuế suất (%)', type: 'number', width: 12 }),
      Object.freeze({ key: 'vatAmount', header: 'Tiền thuế VAT', type: 'number', width: 16 }),
      Object.freeze({ key: 'totalAmount', header: 'Tổng cộng thanh toán', type: 'number', width: 18 }),
      Object.freeze({ key: 'invoiceSymbol', header: 'Ký hiệu HĐ', type: 'string', width: 14 }),
      Object.freeze({ key: 'invoiceNumber', header: 'Số hóa đơn', type: 'string', width: 16 })
    ])
  })
});

/**
 * T21-M03: Real-date COD priority classifier in Vietnam timezone (UTC+7).
 * Fixes bug where future-dated bookings (e.g. next month) were falsely tagged "Đến hạn".
 */
export function classifyCodPriorityBucketVn(dueDateIso, nowMs = Date.now()) {
  const raw = String(dueDateIso || '').trim().slice(0, 10);
  const dueParts = parseIsoDateParts(raw);
  if (!dueParts) {
    return { bucket: 'no_due', label: 'Chưa có hạn thanh toán', daysDiff: null, isDueOrOverdue: false };
  }
  const vnTodayIso = getVnDateParts(nowMs).isoDate;
  const todayParts = parseIsoDateParts(vnTodayIso);
  const daysDiff = Math.round((dueParts.ms - todayParts.ms) / 86400000);
  if (daysDiff < 0) {
    return { bucket: 'overdue', label: `Quá hạn ${Math.abs(daysDiff)} ngày`, daysDiff, isDueOrOverdue: true };
  }
  if (daysDiff === 0) {
    return { bucket: 'today', label: 'Hôm nay', daysDiff: 0, isDueOrOverdue: true };
  }
  if (daysDiff <= 7) {
    return { bucket: 'next_7_days', label: `Trong 7 ngày (còn ${daysDiff} ngày)`, daysDiff, isDueOrOverdue: false };
  }
  return { bucket: 'future', label: `Tương lai (còn ${daysDiff} ngày)`, daysDiff, isDueOrOverdue: false };
}

/**
 * T21-M03: Strict "Đủ thu mới chi" gate unless backed by an approved Advance (Ứng tiền).
 */
export function evaluateSufficientReceiptForDisbursement({
  totalReceivable = 0,
  actualReceived = 0,
  approvedAdvanceVnd = 0,
  requestedPayVnd = 0,
  creditOffsetVnd = 0
} = {}) {
  const tr = Math.max(0, Math.round(Number(totalReceivable) || 0));
  const ar = Math.max(0, Math.round(Number(actualReceived) || 0));
  const adv = Math.max(0, Math.round(Number(approvedAdvanceVnd) || 0));
  const reqPay = Math.max(0, Math.round(Number(requestedPayVnd) || 0));
  const offset = Math.max(0, Math.round(Number(creditOffsetVnd) || 0));
  const netBankPayNeeded = Math.max(0, reqPay - offset);
  const availableBacking = ar + adv;

  if (netBankPayNeeded <= 0) {
    return {
      ok: true,
      allowed: true,
      fundedBy: offset > 0 ? 'credit_offset' : 'zero_payment',
      netBankPayNeeded: 0,
      availableBacking,
      shortfallVnd: 0,
      errorCode: '',
      message: 'Khoản chi được cấn trừ hoàn toàn từ khoản dư NCC.'
    };
  }

  // Must have customer receipt covering the requested disbursement (or approved advance explicitly covering the shortfall)
  const hasFullCustomerReceipt = tr > 0 ? ar >= tr : ar >= netBankPayNeeded;
  const coveredByReceiptOrAdvance = availableBacking >= netBankPayNeeded && (ar > 0 || adv > 0);
  if (hasFullCustomerReceipt || coveredByReceiptOrAdvance) {
    return {
      ok: true,
      allowed: true,
      fundedBy: ar >= netBankPayNeeded ? 'customer_receipt' : 'approved_advance',
      netBankPayNeeded,
      availableBacking,
      shortfallVnd: 0,
      errorCode: '',
      message: ar >= netBankPayNeeded
        ? 'Đã đủ tiền khách thu — cho phép thực hiện thanh toán.'
        : 'Được bảo lãnh chi bởi khoản Ứng tiền đã duyệt.'
    };
  }

  const shortfallVnd = Math.max(0, netBankPayNeeded - availableBacking);
  return {
    ok: false,
    allowed: false,
    fundedBy: 'insufficient',
    netBankPayNeeded,
    availableBacking,
    shortfallVnd,
    errorCode: 'INSUFFICIENT_CUSTOMER_RECEIPT',
    message: `Chưa đủ thực thu của khách (thiếu ${shortfallVnd.toLocaleString('vi-VN')}đ). Phải thu đủ hoặc lập & được duyệt Ứng tiền trước khi chuyển khoản.`
  };
}

/**
 * T21-M06: Supplier Credit / Offset Ledger (Cấn trừ NCC — CT000001)
 */
export const SUPPLIER_CREDIT_TYPES = Object.freeze([
  'overpayment_cancel',
  'deposit_retention',
  'incentive',
  'kickback'
]);

export const SUPPLIER_CREDIT_2027_SHEET_ID = '16EhguxB7H6duNHSt9_50t_wZXAKShW4Y7T5LCSupEtI';

export const SUPPLIER_CREDIT_2027_SYNC_SPEC = Object.freeze({
  sheetId: SUPPLIER_CREDIT_2027_SHEET_ID,
  gid: '128990870',
  readRange: 'A:I',
  writeBackCols: Object.freeze({
    used2027: 'J',
    remaining: 'K',
    webSyncStatus: 'L',
    webCreditCode: 'M'
  }),
  preserveColE: true,
  affects2027BankCashflow: false
});

export function formatSupplierCreditCode(seq) {
  const n = Math.floor(Number(seq));
  if (!Number.isFinite(n) || n < 1) return '';
  return `CT${String(n).padStart(6, '0')}`;
}

export function computeSupplierCreditBalance({
  openingVnd = 0,
  additionsVnd = 0,
  allocationsVnd = 0,
  refundsVnd = 0,
  adjustmentsVnd = 0
} = {}) {
  const opening = Math.max(0, Math.round(Number(openingVnd) || 0));
  const additions = Math.max(0, Math.round(Number(additionsVnd) || 0));
  const allocations = Math.max(0, Math.round(Number(allocationsVnd) || 0));
  const refunds = Math.max(0, Math.round(Number(refundsVnd) || 0));
  const adjustments = Math.round(Number(adjustmentsVnd) || 0);
  const rawBalance = opening + additions + adjustments - allocations - refunds;
  const remainingVnd = Math.max(0, rawBalance);
  return {
    openingVnd: opening,
    additionsVnd: additions,
    allocationsVnd: allocations,
    refundsVnd: refunds,
    adjustmentsVnd: adjustments,
    remainingVnd,
    isOverdrawn: rawBalance < 0,
    overdrawnVnd: rawBalance < 0 ? Math.abs(rawBalance) : 0,
    affectsBankCashflow: false
  };
}

/**
 * T21-M15B Controls (#1 Duplicate Payment, #2 Beneficiary Bank Changed, #3 Invoice Controls, #4 Pre-Close Checklist)
 */
export function detectDuplicatePaymentRequest(existingList = [], incoming = {}) {
  const incOrder = String(incoming.orderCode || '').trim().toUpperCase();
  const incItem = String(incoming.itemId || '').trim();
  const incSupplier = String(incoming.supplierCode || '').trim().toUpperCase();
  const incAmount = Math.max(0, Math.round(Number(incoming.amountVnd ?? incoming.amount) || 0));
  if (!incOrder || incAmount <= 0) {
    return { isDuplicate: false, matchedId: '', reason: '' };
  }
  const activeStatuses = new Set(['pending', 'approved', 'transferred', 'reconciled', 'confirmed']);
  for (const row of (Array.isArray(existingList) ? existingList : [])) {
    if (!row || row.isDeleted === true) continue;
    const st = String(row.status || '').trim().toLowerCase();
    if (!activeStatuses.has(st)) continue;
    const rOrder = String(row.orderCode || '').trim().toUpperCase();
    const rItem = String(row.itemId || '').trim();
    const rSupplier = String(row.supplierCode || '').trim().toUpperCase();
    const rAmount = Math.max(0, Math.round(Number(row.amountVnd ?? row.amount) || 0));
    const sameTarget = rOrder === incOrder && (!incItem || !rItem || rItem === incItem) && (!incSupplier || !rSupplier || rSupplier === incSupplier);
    if (sameTarget && rAmount === incAmount) {
      return {
        isDuplicate: true,
        matchedId: String(row.id || row.voucherNo || row.requestId || ''),
        matchedStatus: st,
        errorCode: 'DUPLICATE_PAYMENT_REQUEST',
        reason: `Đã tồn tại yêu cầu/phiếu chi trùng mã đơn ${incOrder} và số tiền ${incAmount.toLocaleString('vi-VN')}đ.`
      };
    }
  }
  return { isDuplicate: false, matchedId: '', reason: '' };
}

export function checkBeneficiaryBankChanged(approvedProfile = null, incomingBank = null) {
  if (!approvedProfile || typeof approvedProfile !== 'object' || !incomingBank || typeof incomingBank !== 'object') {
    return { changed: false, requiresVerify: false, changes: [] };
  }
  const norm = (s) => String(s || '').trim().toUpperCase().replace(/\s+/g, '');
  const normText = (s) => normalizeAsciiLookupKey(s || '');
  const oldAcc = norm(approvedProfile.bankAccountNumber || approvedProfile.accountNumber || '');
  const newAcc = norm(incomingBank.bankAccountNumber || incomingBank.accountNumber || '');
  const oldBank = normText(approvedProfile.bankName || '');
  const newBank = normText(incomingBank.bankName || '');
  const oldHolder = normText(approvedProfile.bankAccountHolder || approvedProfile.accountHolder || '');
  const newHolder = normText(incomingBank.bankAccountHolder || incomingBank.accountHolder || '');

  const changes = [];
  if (oldAcc && newAcc && oldAcc !== newAcc) {
    changes.push({ field: 'bankAccountNumber', oldValue: approvedProfile.bankAccountNumber || approvedProfile.accountNumber, newValue: incomingBank.bankAccountNumber || incomingBank.accountNumber });
  }
  if (oldBank && newBank && oldBank !== newBank) {
    changes.push({ field: 'bankName', oldValue: approvedProfile.bankName, newValue: incomingBank.bankName });
  }
  if (oldHolder && newHolder && oldHolder !== newHolder) {
    changes.push({ field: 'bankAccountHolder', oldValue: approvedProfile.bankAccountHolder || approvedProfile.accountHolder, newValue: incomingBank.bankAccountHolder || incomingBank.accountHolder });
  }
  if (changes.length > 0) {
    return {
      changed: true,
      requiresVerify: true,
      errorCode: 'BENEFICIARY_BANK_CHANGED_VERIFY_REQUIRED',
      changes,
      message: 'Thông tin STK/Ngân hàng thụ hưởng NCC khác với hồ sơ đã duyệt — bắt buộc xác minh 2 bước trước khi chuyển tiền.'
    };
  }
  return { changed: false, requiresVerify: false, changes: [] };
}

export function validateInvoiceIssueControls({
  existingInvoices = [],
  orderTotalReceivable = 0,
  incomingInvoice = {}
} = {}) {
  const incNum = String(incomingInvoice.invoiceNumber || '').trim().toUpperCase();
  const incSym = String(incomingInvoice.invoiceSymbol || '').trim().toUpperCase();
  const incAmount = Math.max(0, Math.round(Number(incomingInvoice.totalAmount ?? incomingInvoice.amount) || 0));
  const incId = String(incomingInvoice.id || incomingInvoice.invoiceId || '').trim();
  const totalRec = Math.max(0, Math.round(Number(orderTotalReceivable) || 0));

  let issuedTotalOther = 0;
  for (const inv of (Array.isArray(existingInvoices) ? existingInvoices : [])) {
    if (!inv || inv.status === 'rejected' || inv.status === 'cancelled' || inv.status === 'voided' || inv.isDeleted === true) continue;
    const invId = String(inv.id || inv.invoiceId || '').trim();
    if (incId && invId && invId === incId) continue;
    const invNum = String(inv.invoiceNumber || '').trim().toUpperCase();
    const invSym = String(inv.invoiceSymbol || '').trim().toUpperCase();
    if (incNum && invNum && incNum === invNum && (!incSym || !invSym || incSym === invSym)) {
      return {
        ok: false,
        errorCode: 'DUPLICATE_INVOICE_NUMBER',
        message: `Số hóa đơn ${incSym ? `${incSym}-` : ''}${incNum} đã tồn tại trên hệ thống — chặn xuất trùng.`
      };
    }
    if (inv.status === 'issued') {
      issuedTotalOther += Math.max(0, Math.round(Number(inv.totalAmount ?? inv.amount) || 0));
    }
  }

  if (totalRec > 0 && incAmount > 0 && (issuedTotalOther + incAmount) > totalRec) {
    return {
      ok: false,
      errorCode: 'INVOICE_AMOUNT_EXCEEDS_ORDER_TOTAL',
      issuedTotalOther,
      incomingAmount: incAmount,
      orderTotalReceivable: totalRec,
      message: `Tổng giá trị hóa đơn (${(issuedTotalOther + incAmount).toLocaleString('vi-VN')}đ) vượt quá Tổng thu booking (${totalRec.toLocaleString('vi-VN')}đ).`
    };
  }

  return {
    ok: true,
    errorCode: '',
    issuedTotalOther,
    incomingAmount: incAmount,
    orderTotalReceivable: totalRec
  };
}

export const ACCOUNTING_PERIOD_CHECKLIST_ITEMS = Object.freeze([
  Object.freeze({ id: 'UNMATCHED_BANK_TX', label: 'Giao dịch sao kê chưa đối soát / chưa khớp mã đơn', material: true }),
  Object.freeze({ id: 'PENDING_TRANSFERRED_NO_STMT', label: 'Lệnh đã chuyển khoản nhưng chưa lên sao kê', material: true }),
  Object.freeze({ id: 'UNSETTLED_ADVANCES', label: 'Khoản Ứng tiền quá hạn chưa hoàn ứng / thanh toán bù trừ', material: true }),
  Object.freeze({ id: 'PENDING_CREDIT_OFFSETS', label: 'Đề xuất Cấn trừ NCC chờ Kế toán tổng hợp duyệt', material: true }),
  Object.freeze({ id: 'UNISSUED_VAT_DUE', label: 'Booking đã thu TK Công ty hoặc đến hạn xuất hóa đơn VAT', material: false }),
  Object.freeze({ id: 'MISSING_NET_ORDERS', label: 'Booking trong kỳ còn thiếu giá NET', material: true })
]);

/**
 * v6.9.5 (T23-M13 + [13.1]): Full progressive monthly tiered commission engine with catch-up delta.
 * - NEVER silently defaults to 15/20/25% when no policy is configured -> returns INSUFFICIENT_DATA ("Chưa đủ dữ liệu").
 * - Missing-NET orders are excluded from payout and flagged clearly ("Thiếu NET").
 * - Full progressive catch-up: e.g. 99M (20% = 19.8M already credited) -> 100M (25% = 25M total) => catchUpDelta = +5.2M (0 double payout).
 */
export function computeMonthlyTieredCommission({
  eligibleOrders = [],
  policy = null,
  previousPaidCommission = 0,
  alreadyCreditedCommission = null,
  kpiPct = null,
  bonusVnd = 0,
  penaltyVnd = 0,
  retentionPct = null
} = {}) {
  const orders = Array.isArray(eligibleOrders) ? eligibleOrders : [];
  const validOrders = [];
  const missingNetOrders = [];

  for (const ord of orders) {
    if (!ord || typeof ord !== 'object') continue;
    const isMissingNet = ord.missingNet === true
      || Number(ord.netMissingCount) > 0
      || ord.hasNet === false
      || (ord.totalPayable === null || ord.totalPayable === undefined || ord.totalPayable === '');
    if (isMissingNet) {
      missingNetOrders.push({
        orderCode: String(ord.orderCode || ''),
        reason: 'MISSING_NET'
      });
      continue;
    }
    const baseProfit = Number.isFinite(Number(ord.baseProfit))
      ? Math.round(Number(ord.baseProfit))
      : Math.round((Number(ord.totalReceivable) || 0) - (Number(ord.totalPayable) || 0));
    validOrders.push({
      ...ord,
      orderCode: String(ord.orderCode || ''),
      baseProfit: Math.max(0, baseProfit)
    });
  }

  const totalEligibleProfitVnd = validOrders.reduce((acc, o) => acc + o.baseProfit, 0);
  const rawTiers = Array.isArray(policy?.profitTiers)
    ? policy.profitTiers
    : (Array.isArray(policy?.tiers) ? policy.tiers : []);
  const tiers = rawTiers
    .filter((t) => t && Number.isFinite(Number(t.ratePct)) && Number(t.ratePct) >= 0)
    .map((t) => ({
      label: sanitizeOpsText(t.label || '', 60),
      minProfitVnd: Math.max(0, Math.round(Number(t.minProfitVnd) || 0)),
      maxProfitVnd: (t.maxProfitVnd === null || t.maxProfitVnd === '' || t.maxProfitVnd === undefined)
        ? null
        : Math.max(0, Math.round(Number(t.maxProfitVnd) || 0)),
      ratePct: Math.max(0, Math.min(100, Number(t.ratePct))),
      customerSource: sanitizeOpsText(t.customerSource || 'all', 32)
    }))
    .sort((a, b) => a.minProfitVnd - b.minProfitVnd);

  const hasFlatRate = policy && Number.isFinite(Number(policy.flatRatePct)) && Number(policy.flatRatePct) > 0;
  const hasConfiguredPolicy = Boolean(policy && (tiers.length > 0 || hasFlatRate));

  if (!hasConfiguredPolicy) {
    return {
      ok: false,
      status: 'INSUFFICIENT_DATA',
      statusLabel: 'Chưa đủ dữ liệu',
      reason: 'MISSING_COMMISSION_POLICY',
      totalEligibleProfitVnd,
      validOrdersCount: validOrders.length,
      missingNetCount: missingNetOrders.length,
      missingNetOrders,
      appliedTier: null,
      appliedRatePct: null,
      fullTierCommission: null,
      alreadyCreditedCommission: Math.max(0, Math.round(Number(alreadyCreditedCommission ?? previousPaidCommission) || 0)),
      catchUpDelta: null,
      bonusVnd: Math.round(Number(bonusVnd) || 0),
      penaltyVnd: Math.round(Number(penaltyVnd) || 0),
      retentionPct: null,
      retentionAmount: null,
      netPayout: null,
      kpiPct: (kpiPct !== null && kpiPct !== undefined && kpiPct !== '' && Number.isFinite(Number(kpiPct))) ? Number(kpiPct) : null
    };
  }

  if (validOrders.length === 0 && missingNetOrders.length > 0) {
    return {
      ok: false,
      status: 'MISSING_NET',
      statusLabel: 'Thiếu NET',
      reason: 'ALL_ORDERS_MISSING_NET',
      totalEligibleProfitVnd: 0,
      validOrdersCount: 0,
      missingNetCount: missingNetOrders.length,
      missingNetOrders,
      appliedTier: null,
      appliedRatePct: null,
      fullTierCommission: null,
      alreadyCreditedCommission: Math.max(0, Math.round(Number(alreadyCreditedCommission ?? previousPaidCommission) || 0)),
      catchUpDelta: null,
      bonusVnd: Math.round(Number(bonusVnd) || 0),
      penaltyVnd: Math.round(Number(penaltyVnd) || 0),
      retentionPct: null,
      retentionAmount: null,
      netPayout: null,
      kpiPct: (kpiPct !== null && kpiPct !== undefined && kpiPct !== '' && Number.isFinite(Number(kpiPct))) ? Number(kpiPct) : null
    };
  }

  // Full progressive tier resolution (luỹ tiến toàn phần theo tổng LN đủ ĐK trong tháng)
  let appliedTier = null;
  if (tiers.length > 0) {
    for (const t of tiers) {
      const aboveMin = totalEligibleProfitVnd >= t.minProfitVnd;
      const belowMax = t.maxProfitVnd === null || totalEligibleProfitVnd <= t.maxProfitVnd;
      if (aboveMin && belowMax) {
        appliedTier = t;
      } else if (aboveMin && t.maxProfitVnd === null) {
        appliedTier = t;
      }
    }
    if (!appliedTier && totalEligibleProfitVnd > 0) {
      const eligibleLower = tiers.filter((t) => totalEligibleProfitVnd >= t.minProfitVnd);
      appliedTier = eligibleLower.length > 0 ? eligibleLower[eligibleLower.length - 1] : tiers[0];
    }
  } else if (hasFlatRate) {
    appliedTier = {
      label: 'Tỷ lệ cố định',
      minProfitVnd: 0,
      maxProfitVnd: null,
      ratePct: Number(policy.flatRatePct),
      customerSource: 'all'
    };
  }

  const appliedRatePct = appliedTier ? Number(appliedTier.ratePct) : 0;
  const fullTierCommission = Math.round(totalEligibleProfitVnd * (appliedRatePct / 100));
  const priorCredited = Math.max(0, Math.round(Number(alreadyCreditedCommission ?? previousPaidCommission) || 0));
  const catchUpDelta = fullTierCommission - priorCredited;

  const cleanBonus = Math.max(0, Math.round(Number(bonusVnd) || 0));
  const cleanPenalty = Math.max(0, Math.round(Number(penaltyVnd) || 0));
  const hasExplicitRetention = retentionPct !== null && retentionPct !== undefined && retentionPct !== '' && Number.isFinite(Number(retentionPct));
  const hasPolicyRetention = policy?.retentionPct !== null && policy?.retentionPct !== undefined && policy?.retentionPct !== '' && Number.isFinite(Number(policy.retentionPct));
  const effectiveRetentionPct = hasExplicitRetention
    ? Math.max(0, Math.min(100, Number(retentionPct)))
    : (hasPolicyRetention
      ? Math.max(0, Math.min(100, Number(policy.retentionPct)))
      : 0);

  const grossAfterBonusPenalty = Math.max(0, fullTierCommission + cleanBonus - cleanPenalty);
  const retentionAmount = Math.round(grossAfterBonusPenalty * (effectiveRetentionPct / 100));
  const netPayout = Math.max(0, grossAfterBonusPenalty - retentionAmount);

  return {
    ok: true,
    status: missingNetOrders.length > 0 ? 'PARTIAL_MISSING_NET' : 'READY_TO_LOCK',
    statusLabel: missingNetOrders.length > 0 ? 'Thiếu NET (1 phần)' : 'Chờ chốt',
    reason: missingNetOrders.length > 0 ? 'SOME_ORDERS_MISSING_NET' : '',
    totalEligibleProfitVnd,
    validOrdersCount: validOrders.length,
    missingNetCount: missingNetOrders.length,
    missingNetOrders,
    appliedTier,
    appliedRatePct,
    fullTierCommission,
    alreadyCreditedCommission: priorCredited,
    catchUpDelta,
    bonusVnd: cleanBonus,
    penaltyVnd: cleanPenalty,
    retentionPct: effectiveRetentionPct,
    retentionAmount,
    netPayout,
    kpiPct: (kpiPct !== null && kpiPct !== undefined && kpiPct !== '' && Number.isFinite(Number(kpiPct))) ? Number(kpiPct) : null
  };
}

/**
 * v6.9.5 (T23-M13 [13.1]): Locked commission periods are STRICTLY IMMUTABLE (no retroactive edits).
 * Any later cancellation, refund, or late-collection variance creates a PENDING_APPROVAL adjustment line
 * awaiting General Accountant or Founder sign-off — NEVER auto-deducts or auto-creates payment vouchers.
 */
export function createLockedPeriodAdjustment({
  periodKey = '',
  staffId = '',
  orderCode = '',
  lockedSnapshot = null,
  recomputedCommission = 0,
  reason = '',
  actorEmail = '',
  nowIso = new Date().toISOString()
} = {}) {
  const cleanPeriod = String(periodKey || lockedSnapshot?.periodKey || '').trim().slice(0, 16);
  const lockedComm = Math.round(Number(lockedSnapshot?.lockedCommission ?? lockedSnapshot?.fullTierCommission ?? 0) || 0);
  const nextComm = Math.round(Number(recomputedCommission) || 0);
  const deltaVnd = nextComm - lockedComm;
  const cleanStaff = sanitizeOpsText(staffId || lockedSnapshot?.staffId || '', 24).toUpperCase();
  const cleanOrder = sanitizeOpsText(orderCode || '', 40).toUpperCase();
  const adjId = `adj_${cleanPeriod.replace(/[^0-9A-Za-z]/g, '') || 'period'}_${cleanStaff || 'STAFF'}_${cleanOrder || 'DELTA'}`;

  return {
    adjustmentId: adjId,
    periodKey: cleanPeriod,
    staffId: cleanStaff,
    orderCode: cleanOrder,
    lockedCommission: lockedComm,
    recomputedCommission: nextComm,
    deltaVnd,
    direction: deltaVnd >= 0 ? 'CREDIT_PENDING' : 'DEDUCT_PENDING',
    status: 'PENDING_APPROVAL',
    statusLabel: 'Chờ Kế toán / Founder duyệt',
    requiresApprovalBy: ['accountant_general', 'founder'],
    autoDeducted: false,
    autoPaid: false,
    lockedPeriodUntouched: true,
    reason: sanitizeOpsText(reason || 'Phát sinh chênh lệch sau khi kỳ hoa hồng đã chốt.', 300),
    createdBy: sanitizeOpsText(actorEmail || '', 120),
    createdAt: nowIso
  };
}

/* ============================================================================
 * v6.10.7 (Thẻ 25 #4 — Wave 0 Outside-Order Voucher Workflow + 3-Step Fail-Closed
 * Header Handshake & Formula-Cell Guard for 4 Tabs of 'Đối soát 2027')
 * ============================================================================ */

export const OUTSIDE_PC_APPROVAL_STATUSES = Object.freeze({
  PENDING_APPROVAL: 'pending_approval',
  APPROVED_WAITING_PAYMENT: 'approved_waiting_payment',
  REJECTED: 'rejected'
});

export const OUTSIDE_PC_DISBURSEMENT_STATUSES = Object.freeze({
  UNPAID: 'unpaid',
  TRANSFERRED_WAITING_STATEMENT: 'transferred_waiting_statement',
  MATCHED_PAID: 'matched_paid'
});

export const OUTSIDE_VOUCHER_STATUS_LABELS = Object.freeze({
  pending_approval: 'Chờ Founder duyệt',
  approved_waiting_payment: 'Chờ thanh toán',
  rejected: 'Từ chối duyệt',
  unpaid: 'Chưa chuyển tiền',
  transferred_waiting_statement: 'Đã chuyển – chờ sao kê',
  matched_paid: 'Đã chi (khớp sao kê)',
  waiting_statement: 'Chờ sao kê'
});

export function colIndexToLetter(zeroBasedIndex) {
  let n = Math.floor(Number(zeroBasedIndex));
  if (!Number.isFinite(n) || n < 0) return '';
  let out = '';
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

export function colLetterToIndex(colLetter) {
  const s = String(colLetter || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
  if (!s) return -1;
  let idx = 0;
  for (let i = 0; i < s.length; i++) {
    idx = idx * 26 + (s.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function foldSheetHeaderText(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Semantic header matcher specs for the 4 real tabs of 'Đối soát 2027':
 *   - TK công ty (standard): NỘI DUNG=I, BÚT TOÁN=J, confirm=L, suggest=M, category=N, note=O, webVoucherCode=U
 *   - TK PL (2-row merged header): confirm=W, suggest=X, category=Y, note=Z, webVoucherCode=AC, webSyncStatus=AD
 *   - TK NTS & Nguồn khác (standard layout)
 */
export const RECONCILE_2027_DYNAMIC_HEADER_SPECS = Object.freeze({
  confirmCol: Object.freeze({
    required: true,
    aliases: Object.freeze(['MA XAC NHAN', 'MA DON XAC NHAN', 'MA BOOKING XAC NHAN', 'MA XAC NHAN DON', 'XAC NHAN MA', 'MA DON CHOT']),
    defaultColByLayout: Object.freeze({ STANDARD: 'L', PL: 'W' })
  }),
  suggestCol: Object.freeze({
    required: false,
    readonly: true,
    aliases: Object.freeze(['GOI Y', 'MA GOI Y', 'GOI Y MA', 'GOI Y TU DONG']),
    defaultColByLayout: Object.freeze({ STANDARD: 'M', PL: 'X' })
  }),
  categoryCol: Object.freeze({
    required: true,
    aliases: Object.freeze(['MUC THU CHI', 'PHAN LOAI', 'PHAN LOAI THU CHI', 'HANG MUC', 'LOAI THU CHI', 'MUC']),
    defaultColByLayout: Object.freeze({ STANDARD: 'N', PL: 'Y' })
  }),
  noteCol: Object.freeze({
    required: true,
    aliases: Object.freeze(['GHI CHU', 'GHI CHU KE TOAN', 'DIEN GIAI BO SUNG', 'NOTE']),
    defaultColByLayout: Object.freeze({ STANDARD: 'O', PL: 'Z' })
  }),
  descriptionCol: Object.freeze({
    required: false,
    readonly: true,
    aliases: Object.freeze(['NOI DUNG', 'NOI DUNG CK', 'NOI DUNG GIAO DICH', 'DIEN GIAI']),
    defaultColByLayout: Object.freeze({ STANDARD: 'I', PL: 'K' })
  }),
  journalCol: Object.freeze({
    required: false,
    readonly: true,
    aliases: Object.freeze(['BUT TOAN', 'SO BUT TOAN', 'MA BUT TOAN', 'MA GD']),
    defaultColByLayout: Object.freeze({ STANDARD: 'J', PL: 'F' })
  }),
  webVoucherCodeCol: Object.freeze({
    required: false,
    aliases: Object.freeze(['MA PHIEU THU', 'MA PHIEU WEB', 'MA PHIEU (WEB)', 'MA PHIEU THU CHI', 'SO PHIEU WEB', 'MA PT PC']),
    defaultColByLayout: Object.freeze({ STANDARD: 'U', PL: 'AC' })
  }),
  webSyncStatusCol: Object.freeze({
    required: false,
    aliases: Object.freeze(['TRANG THAI PHIEU', 'TRANG THAI PHIEU WEB', 'TRANG THAI PHIEU (WEB)', 'TRANG THAI DONG BO', 'TRANG THAI WEB', 'DONG BO WEB']),
    defaultColByLayout: Object.freeze({ STANDARD: 'V', PL: 'AD' })
  }),
  booking2026Col: Object.freeze({
    required: false,
    aliases: Object.freeze(['BOOKING 2026', 'DON 2026', 'CO BOOKING 2026', 'BOOKING 2026 (THUAN)']),
    defaultColByLayout: Object.freeze({ STANDARD: 'AN', PL: 'AN' })
  }),
  booking2026AmountCol: Object.freeze({
    required: false,
    aliases: Object.freeze(['TIEN BOOKING 2026', 'TIEN BOOKING 2026 (VND)', 'SO TIEN BOOKING 2026', 'BOOKING 2026 VND', 'PHAN BO BOOKING 2026']),
    defaultColByLayout: Object.freeze({ STANDARD: 'AO', PL: 'AO' })
  })
});

export const BOOKING_2026_CLASSIFICATIONS = Object.freeze({
  NONE_2027: 'NONE_2027',
  PURE_2026: 'PURE_2026',
  MIXED_2026_2027: 'MIXED_2026_2027'
});

/**
 * KT37.05: Parse Google Sheet checkbox column AN ("BOOKING 2026") for 100% pure 2026 transactions.
 */
export function parseBooking2026FlagCell(rawCell) {
  if (rawCell === true) return { isPureBooking2026: true, invalid: false, normalizedRaw: 'TRUE' };
  if (rawCell === false || rawCell === null || rawCell === undefined) {
    return { isPureBooking2026: false, invalid: false, normalizedRaw: 'FALSE' };
  }
  const s = String(rawCell).trim().toUpperCase();
  if (!s || s === 'FALSE' || s === '0' || s === 'NO' || s === 'KHONG' || s === 'KHÔNG' || s === '—' || s === '-') {
    return { isPureBooking2026: false, invalid: false, normalizedRaw: s || 'FALSE' };
  }
  if (s === 'TRUE' || s === '1' || s === 'X' || s === 'YES' || s === 'CO' || s === 'CÓ' || s === 'FULL') {
    return { isPureBooking2026: true, invalid: false, normalizedRaw: 'TRUE' };
  }
  return { isPureBooking2026: false, invalid: true, normalizedRaw: s };
}

/**
 * KT37.05: Parse column AO ("TIỀN BOOKING 2026 (VND)") strictly for mixed 2026 + 2027 transactions.
 */
export function parseBooking2026AmountCell(rawCell, txAmountVnd = 0) {
  if (rawCell === null || rawCell === undefined || rawCell === '') {
    return { amountVnd: 0, invalid: false, errorCode: '' };
  }
  if (typeof rawCell === 'number') {
    if (!Number.isFinite(rawCell) || rawCell < 0) {
      return { amountVnd: 0, invalid: true, errorCode: 'INVALID_BOOKING_2026_AMOUNT' };
    }
    const amt = Math.round(rawCell);
    if (txAmountVnd > 0 && amt > txAmountVnd) {
      return { amountVnd: amt, invalid: true, errorCode: 'BOOKING_2026_EXCEEDS_TX_AMOUNT' };
    }
    return { amountVnd: amt, invalid: false, errorCode: '' };
  }
  const s = String(rawCell).trim();
  if (!s || s === '-' || s === '—') {
    return { amountVnd: 0, invalid: false, errorCode: '' };
  }
  if (/[a-zA-Z]/.test(s.replace(/(?:vnd|đ|₫)/gi, ''))) {
    return { amountVnd: 0, invalid: true, errorCode: 'INVALID_BOOKING_2026_AMOUNT' };
  }
  const parsed = parseStrictBankAmountCell(s);
  if (parsed.invalid || parsed.amount < 0) {
    return { amountVnd: 0, invalid: true, errorCode: 'INVALID_BOOKING_2026_AMOUNT' };
  }
  if (txAmountVnd > 0 && parsed.amount > txAmountVnd) {
    return { amountVnd: parsed.amount, invalid: true, errorCode: 'BOOKING_2026_EXCEEDS_TX_AMOUNT' };
  }
  return { amountVnd: parsed.amount, invalid: false, errorCode: '' };
}

/**
 * KT37.05: Unified conflict & allocation validator for pure (AN=TRUE) and mixed (AO>0) Booking 2026 rows.
 * Guarantees bank statement total is ALWAYS preserved while 2026 portion is isolated from 2027 PT/PC/P&L/Reserve Fund.
 */
export function evaluateBooking2026RowClassification({
  txAmountVnd = 0,
  rawAnCell = false,
  rawAoCell = '',
  reserveFundCode = '',
  categoryId = '',
  hasExisting2027Voucher = false,
  existing2027AllocatedVnd = 0
} = {}) {
  const txAmt = Math.max(0, Math.round(Number(txAmountVnd) || 0));
  const alloc2027 = Math.max(0, Math.round(Number(existing2027AllocatedVnd) || 0));
  const flag = parseBooking2026FlagCell(rawAnCell);
  const ao = parseBooking2026AmountCell(rawAoCell, txAmt);
  const catUpper = String(categoryId || '').trim().toUpperCase();
  const isReserveRow = Boolean(String(reserveFundCode || '').trim()) || catUpper === 'QUY_DU_PHONG';

  if (flag.invalid) {
    return {
      ok: false,
      errorCode: 'INVALID_BOOKING_2026_FLAG',
      classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
      isPureBooking2026: false,
      isMixedBooking2026: false,
      isBooking2026: false,
      booking2026AmountVnd: 0,
      allocatable2027Vnd: txAmt,
      message: 'Cot AN (BOOKING 2026) chi nhan checkbox TRUE/FALSE.'
    };
  }
  if (ao.invalid) {
    return {
      ok: false,
      errorCode: ao.errorCode || 'INVALID_BOOKING_2026_AMOUNT',
      classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
      isPureBooking2026: false,
      isMixedBooking2026: false,
      isBooking2026: false,
      booking2026AmountVnd: 0,
      allocatable2027Vnd: txAmt,
      message: ao.errorCode === 'BOOKING_2026_EXCEEDS_TX_AMOUNT'
        ? 'Tien Booking 2026 (cot AO) khong duoc vuot qua so tien sao ke thuc te.'
        : 'Tien Booking 2026 (cot AO) khong hop le.'
    };
  }

  if (flag.isPureBooking2026 && ao.amountVnd > 0) {
    return {
      ok: false,
      errorCode: 'CONFLICT_PURE_AND_MIXED_BOOKING_2026',
      classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
      isPureBooking2026: false,
      isMixedBooking2026: false,
      isBooking2026: false,
      booking2026AmountVnd: 0,
      allocatable2027Vnd: txAmt,
      message: 'Giao dich hon hop khong duoc tick AN ca dong; chi dien so tien Booking 2026 o cot AO.'
    };
  }

  if ((flag.isPureBooking2026 || ao.amountVnd > 0) && isReserveRow) {
    return {
      ok: false,
      errorCode: 'CONFLICT_RESERVE_FUND_AND_BOOKING_2026',
      classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
      isPureBooking2026: false,
      isMixedBooking2026: false,
      isBooking2026: false,
      booking2026AmountVnd: 0,
      allocatable2027Vnd: txAmt,
      message: 'Khong duoc danh dau Booking 2026 trung voi Quy du phong 2027.'
    };
  }

  if (flag.isPureBooking2026) {
    if (hasExisting2027Voucher || alloc2027 > 0) {
      return {
        ok: false,
        errorCode: 'BOOKING_2026_BLOCKED_EXISTING_VOUCHER',
        classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
        isPureBooking2026: false,
        isMixedBooking2026: false,
        isBooking2026: false,
        booking2026AmountVnd: 0,
        allocatable2027Vnd: txAmt,
        message: 'Giao dich da gan phieu hoac phan bo 2027 — phai xu ly chung tu truoc khi tick thuan Booking 2026.'
      };
    }
    return {
      ok: true,
      errorCode: '',
      classification: BOOKING_2026_CLASSIFICATIONS.PURE_2026,
      isPureBooking2026: true,
      isMixedBooking2026: false,
      isBooking2026: true,
      booking2026AmountVnd: txAmt,
      allocatable2027Vnd: 0,
      message: ''
    };
  }

  if (ao.amountVnd > 0) {
    if (txAmt > 0 && ao.amountVnd >= txAmt) {
      return {
        ok: false,
        errorCode: 'BOOKING_2026_MIXED_MUST_BE_LESS_THAN_TX',
        classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
        isPureBooking2026: false,
        isMixedBooking2026: false,
        isBooking2026: false,
        booking2026AmountVnd: ao.amountVnd,
        allocatable2027Vnd: 0,
        message: 'Neu 100% la Booking 2026, vui long tick checkbox cot AN thay vi nhap full so tien vao cot AO.'
      };
    }
    if (txAmt > 0 && (ao.amountVnd + alloc2027) > txAmt) {
      return {
        ok: false,
        errorCode: 'BOOKING_2026_EXCEEDS_TX_AMOUNT',
        classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
        isPureBooking2026: false,
        isMixedBooking2026: false,
        isBooking2026: false,
        booking2026AmountVnd: ao.amountVnd,
        allocatable2027Vnd: Math.max(0, txAmt - ao.amountVnd),
        message: 'Tong tien Booking 2026 (AO) + tien da phan bo 2027 vuot qua so tien sao ke.'
      };
    }
    return {
      ok: true,
      errorCode: '',
      classification: BOOKING_2026_CLASSIFICATIONS.MIXED_2026_2027,
      isPureBooking2026: false,
      isMixedBooking2026: true,
      isBooking2026: true,
      booking2026AmountVnd: ao.amountVnd,
      allocatable2027Vnd: Math.max(0, txAmt - ao.amountVnd),
      message: ''
    };
  }

  return {
    ok: true,
    errorCode: '',
    classification: BOOKING_2026_CLASSIFICATIONS.NONE_2027,
    isPureBooking2026: false,
    isMixedBooking2026: false,
    isBooking2026: false,
    booking2026AmountVnd: 0,
    allocatable2027Vnd: txAmt,
    message: ''
  };
}

/**
 * Step 1 & Step 2 of the 3-Step Fail-Closed Header Handshake for 'Đối soát 2027'.
 * Accepts 1 or 2 header rows (handles merged 2-row headers on 'TK PL').
 * Blocks with 409 SHEET_HEADER_DRIFT_BLOCKED whenever a required header is missing
 * or ambiguously duplicated across multiple columns.
 */
export function resolveReconcile2027DynamicHeaders(headerRows = [], {
  tabName = '',
  requiredKeys = ['confirmCol', 'categoryCol', 'noteCol']
} = {}) {
  const rows = Array.isArray(headerRows) && Array.isArray(headerRows[0])
    ? headerRows.slice(0, 3)
    : (Array.isArray(headerRows) ? [headerRows] : []);
  const maxCols = rows.reduce((mx, r) => Math.max(mx, Array.isArray(r) ? r.length : 0), 0);
  if (maxCols === 0) {
    return {
      ok: false,
      status: 409,
      errorCode: 'SHEET_HEADER_DRIFT_BLOCKED',
      tabName,
      missingHeaders: [...requiredKeys],
      duplicateHeaders: [],
      columns: {},
      message: `Không đọc được dòng tiêu đề của tab "${tabName || 'Đối soát 2027'}" — tạm khóa ghi để bảo vệ dữ liệu.`
    };
  }

  // Combine 1-2 header rows per column (keeping distinct row labels for merged headers like TK PL)
  const colHeaders = [];
  for (let c = 0; c < maxCols; c++) {
    const parts = [];
    for (const row of rows) {
      const val = foldSheetHeaderText(row?.[c] ?? '');
      if (val && !parts.includes(val)) parts.push(val);
    }
    colHeaders.push({
      index: c,
      letter: colIndexToLetter(c),
      parts,
      combined: parts.join(' ').trim()
    });
  }

  const matched = {};
  const duplicateHeaders = [];
  const missingHeaders = [];

  for (const [key, spec] of Object.entries(RECONCILE_2027_DYNAMIC_HEADER_SPECS)) {
    const foldedAliases = spec.aliases.map((alias) => foldSheetHeaderText(alias)).filter(Boolean);
    const exactHits = [];
    const fuzzyHits = [];
    for (const col of colHeaders) {
      if (!col.combined) continue;
      const isExact = foldedAliases.some((alias) => col.parts.includes(alias) || col.combined === alias);
      if (isExact) {
        exactHits.push(col);
      } else {
        const isFuzzy = foldedAliases.some((alias) => alias.length >= 6 && (col.combined.includes(alias) || col.parts.some((p) => p.includes(alias))));
        if (isFuzzy) fuzzyHits.push(col);
      }
    }
    const hits = exactHits.length > 0 ? exactHits : fuzzyHits;
    if (hits.length === 1) {
      matched[key] = hits[0].letter;
    } else if (hits.length > 1) {
      duplicateHeaders.push({
        key,
        columns: hits.map((h) => h.letter),
        labels: hits.map((h) => h.combined)
      });
    } else if (requiredKeys.includes(key)) {
      missingHeaders.push(key);
    }
  }

  if (missingHeaders.length > 0 || duplicateHeaders.length > 0) {
    return {
      ok: false,
      status: 409,
      errorCode: 'SHEET_HEADER_DRIFT_BLOCKED',
      tabName,
      missingHeaders,
      duplicateHeaders,
      columns: matched,
      message: `Tiêu đề tab "${tabName || 'Đối soát 2027'}" bị thiếu hoặc trùng cột (${missingHeaders.join(', ') || duplicateHeaders.map((d) => d.key).join(', ')}) — hệ thống chặn ghi Fail-Closed để tránh lệch cột.`
    };
  }

  return {
    ok: true,
    status: 200,
    errorCode: '',
    tabName,
    missingHeaders: [],
    duplicateHeaders: [],
    columns: matched,
    message: ''
  };
}

/**
 * Step 3 of the 3-Step Fail-Closed Header Handshake: Formula-Cell Guard.
 * Inspects sample data rows fetched with valueRenderOption=FORMULA.
 * Blocks writing to ANY target column that contains a cell starting with '='.
 */
export function guardReconcile2027FormulaCells(formulaSampleRows = [], targetCols = [], { tabName = '' } = {}) {
  const rows = Array.isArray(formulaSampleRows) ? formulaSampleRows : [];
  const cols = Array.isArray(targetCols) ? targetCols : Object.values(targetCols || {});
  const blockedColumns = [];

  for (const rawCol of cols) {
    const letter = String(rawCol || '').trim().toUpperCase();
    const idx = colLetterToIndex(letter);
    if (idx < 0) continue;
    for (let r = 0; r < rows.length; r++) {
      const cell = rows[r]?.[idx];
      if (typeof cell === 'string' && cell.trim().startsWith('=')) {
        blockedColumns.push({
          col: letter,
          sampleRowIndex: r,
          formulaPreview: cell.trim().slice(0, 60)
        });
        break;
      }
    }
  }

  if (blockedColumns.length > 0) {
    return {
      ok: false,
      status: 409,
      errorCode: 'SHEET_FORMULA_CELL_PROTECTED',
      tabName,
      blockedColumns,
      message: `Phát hiện cột công thức (${blockedColumns.map((b) => b.col).join(', ')}) trên tab "${tabName || 'Đối soát 2027'}" — chặn ghi đè để bảo vệ công thức bảng tính.`
    };
  }

  return {
    ok: true,
    status: 200,
    errorCode: '',
    tabName,
    blockedColumns: [],
    message: ''
  };
}

/**
 * v6.10.7 (T25-M04): 3-tier anti-duplicate guard when re-importing bank statement transactions
 * split across multiple orders (ops_payment_allocations).
 */
export function evaluateMultiOrderReimportSafety(txDoc = {}, existingAllocations = [], incomingAllocations = []) {
  const txAmount = Math.max(0, Math.round(Number(txDoc?.amount ?? txDoc?.amountVnd) || 0));
  const activeExisting = (Array.isArray(existingAllocations) ? existingAllocations : []).filter(
    (a) => a && a.status !== 'REVERSED' && a.isDeleted !== true
  );
  const existingTotal = activeExisting.reduce((sum, a) => sum + Math.max(0, Math.round(Number(a.amount) || 0)), 0);
  const existingByOrder = new Map();
  for (const a of activeExisting) {
    const code = String(a.orderCode || '').trim().toUpperCase();
    if (!code) continue;
    existingByOrder.set(code, (existingByOrder.get(code) || 0) + Math.max(0, Math.round(Number(a.amount) || 0)));
  }

  const incoming = Array.isArray(incomingAllocations) ? incomingAllocations : [];
  if (incoming.length === 0) {
    return {
      ok: true,
      action: existingTotal > 0 ? 'SKIP_ALREADY_ALLOCATED' : 'NO_INCOMING_ALLOCATIONS',
      txAmount,
      existingTotal,
      incomingTotal: 0,
      remainingAllocatable: Math.max(0, txAmount - existingTotal)
    };
  }

  const incomingTotal = incoming.reduce((sum, a) => sum + Math.max(0, Math.round(Number(a?.amount) || 0)), 0);
  // Check exact match with existing split -> idempotent skip
  const isExactSameSplit = incoming.length === existingByOrder.size
    && incomingTotal === existingTotal
    && incoming.every((a) => {
      const code = String(a?.orderCode || '').trim().toUpperCase();
      return code && existingByOrder.get(code) === Math.max(0, Math.round(Number(a?.amount) || 0));
    });
  if (isExactSameSplit) {
    return {
      ok: true,
      action: 'SKIP_IDEMPOTENT_SAME_SPLIT',
      txAmount,
      existingTotal,
      incomingTotal,
      remainingAllocatable: Math.max(0, txAmount - existingTotal)
    };
  }

  if (existingTotal + incomingTotal > txAmount) {
    return {
      ok: false,
      status: 409,
      errorCode: 'REIMPORT_OVER_ALLOCATION_BLOCKED',
      action: 'BLOCK_OVER_ALLOCATION',
      txAmount,
      existingTotal,
      incomingTotal,
      remainingAllocatable: Math.max(0, txAmount - existingTotal),
      message: `Tổng phân bổ (${(existingTotal + incomingTotal).toLocaleString('vi-VN')}đ) vượt quá số tiền giao dịch sao kê (${txAmount.toLocaleString('vi-VN')}đ).`
    };
  }

  return {
    ok: true,
    action: 'ALLOW_INCREMENTAL_ALLOCATION',
    txAmount,
    existingTotal,
    incomingTotal,
    remainingAllocatable: Math.max(0, txAmount - existingTotal - incomingTotal)
  };
}

/* ============================================================================
 * v6.11.0 (Thẻ 26 Đợt 2 — #3 T26-M03 Wave 0)
 * Single Source of Truth for:
 *   1. 7-Role Default-Deny RBAC Resolver (resolveCommissionRbacRole)
 *   2. NV007 Strict 7-Field Allowlist & Clean Payout Description (0% profit/rate/KPI leak)
 *   3. Single Calculation Engine 2027 (computeCommission2027Engine) shared by
 *      monthly_board, preview_policy, lock_period, and simulate_commission_2027
 * ============================================================================ */

export const COMMISSION_RBAC_ROLES = Object.freeze({
  FOUNDER: 'founder',
  ACCOUNTANT_GENERAL: 'accountant_general',
  MANAGER: 'manager',
  SALES: 'sales',
  ACCOUNTANT_PAYMENT: 'accountant_payment',
  IT_PILOT: 'it_pilot',
  DENIED: 'denied'
});

export const COMMISSION_PAYOUT_ALLOWLIST_FIELDS = Object.freeze([
  'voucherNo',
  'orderCode',
  'periodKey',
  'staffId',
  'staffName',
  'approvedPayoutVnd',
  'payoutStatus'
]);

export const COMMISSION_2027_ENGINE_STATUSES = Object.freeze({
  READY: 'READY',
  PENDING_FORMULA: 'PENDING_FORMULA',
  PENDING_CONFIRMATION: 'PENDING_CONFIRMATION',
  KPI_GATE_UNMET: 'KPI_GATE_UNMET',
  PENDING_DIRECTOR_DECISION: 'PENDING_DIRECTOR_DECISION',
  MISSING_NET: 'MISSING_NET'
});

export const COMMISSION_2027_ENGINE_LABELS = Object.freeze({
  READY: 'Sẵn sàng chốt',
  PENDING_FORMULA: 'Chờ công thức',
  PENDING_CONFIRMATION: 'Chờ KT chốt LN công ty',
  KPI_GATE_UNMET: 'Chưa đạt mốc KPI 100%',
  PENDING_DIRECTOR_DECISION: 'Chờ Founder quyết định (nghỉ giữa năm)',
  MISSING_NET: 'Thiếu NET'
});

/**
 * Default-Deny 7-Role RBAC Resolver for KPI & Commission APIs.
 * STRICT SECURITY INVARIANTS:
 *   - NEVER allows `canViewAllBranches` to escalate Manager / Product / IT / Sales into `'company'`!
 *   - Founder / SuperAdmin ONLY can mutate KPI targets (`canSaveKpiTargets`) and policies (`canEditPolicies`).
 *   - Manager gets `'branch'` on KPI (own office only) and `'self'` on Commission (0% other Sales visibility).
 *   - NV007 (Payment Accountant) gets DENIED on KPI & Commission boards; allowed ONLY `payment_approved_payouts`.
 *   - IT gets DENIED on `dataEnv === 'live'`; allowed ONLY `simulate_commission_2027` on `dataEnv === 'pilot'`.
 *   - NV006 (Tax Accountant), Product staff, CTV, and unknown roles -> `'denied'` (403 on everything).
 */
export function resolveCommissionRbacRole(actor = {}, { dataEnv = 'pilot' } = {}) {
  const deny = {
    role: COMMISSION_RBAC_ROLES.DENIED,
    kpiScope: 'none',
    commissionScope: 'none',
    canReadKpi: false,
    canSaveKpiTargets: false,
    canReadCommission: false,
    canEditPolicies: false,
    canLockPeriod: false,
    canViewApprovedPayoutsOnly: false,
    canRunPilotSimulation: false,
    canAccessLive: false
  };
  if (!actor || typeof actor !== 'object') return deny;

  const env = dataEnv === 'live' ? 'live' : 'pilot';
  const staffRole = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const subrole = String(actor.accountingSubrole || '').trim().toLowerCase();
  const staffId = String(actor.staffId || actor.staffCode || '').trim().toUpperCase();
  const email = String(actor.email || '').trim().toLowerCase();

  // Explicit CTV / Product / Tax Accountant hard-deny
  if (
    actor.isCtv === true
    || staffRole === 'ctv'
    || actor.isProduct === true
    || staffRole === 'product'
    || staffRole === 'product_staff'
    || staffRole === 'san_pham'
  ) {
    return deny;
  }

  // 1. Founder / SuperAdmin
  const isFounder = actor.isSuperAdmin === true
    || actor.isFounder === true
    || actor.isFounderViewer === true
    || staffRole === 'super_admin'
    || staffRole === 'founder';
  if (isFounder) {
    return {
      role: COMMISSION_RBAC_ROLES.FOUNDER,
      kpiScope: 'company',
      commissionScope: 'company',
      canReadKpi: true,
      canSaveKpiTargets: true,
      canReadCommission: true,
      canEditPolicies: true,
      canLockPeriod: true,
      canViewApprovedPayoutsOnly: false,
      canRunPilotSimulation: true,
      canAccessLive: true
    };
  }

  // 2. Tax Accountant (NV006) -> HARD DENY
  const isTaxAcc = actor.isTaxAccountant === true
    || subrole === 'accountant_tax'
    || staffRole === 'accountant_tax'
    || staffId === 'NV006';
  if (isTaxAcc) {
    return deny;
  }

  // 3. Payment Accountant (AGM agm.timestravel@gmail.com / NV007; NEVER ados@timestravel.vn) -> Approved Payouts 7-field allowlist ONLY
  const isPaymentAcc = email !== 'ados@timestravel.vn' && (
    actor.isPaymentAccountant === true
    || email === 'agm.timestravel@gmail.com'
    || email.startsWith('agm.')
    || subrole === 'accountant_payment'
    || staffRole === 'accountant_payment'
    || staffId === 'NV007'
  );
  if (isPaymentAcc) {
    return {
      role: COMMISSION_RBAC_ROLES.ACCOUNTANT_PAYMENT,
      kpiScope: 'none',
      commissionScope: 'approved_payouts_only',
      canReadKpi: false,
      canSaveKpiTargets: false,
      canReadCommission: false,
      canEditPolicies: false,
      canLockPeriod: false,
      canViewApprovedPayoutsOnly: true,
      canRunPilotSimulation: false,
      canAccessLive: true
    };
  }

  // 4. General Accountant (NV005 Lan Anh) -> Company read + save KPI targets + lock/approve; policy/config edits stay Founder-only
  const isGeneralAcc = actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || subrole === 'accountant_general'
    || staffRole === 'accountant_general'
    || staffId === 'NV005'
    || email === 'ketoan@timestravel.vn'
    || email === 'dieuhanh.timestravel@gmail.com'
    || (actor.isAccountant === true && !isTaxAcc && !isPaymentAcc);
  if (isGeneralAcc) {
    return {
      role: COMMISSION_RBAC_ROLES.ACCOUNTANT_GENERAL,
      kpiScope: 'company',
      commissionScope: 'company',
      canReadKpi: true,
      canSaveKpiTargets: true,
      canReadCommission: true,
      canEditPolicies: false,
      canLockPeriod: true,
      canViewApprovedPayoutsOnly: false,
      canRunPilotSimulation: true,
      canAccessLive: true
    };
  }

  // 5. IT / Technical role -> Pilot simulation ONLY; 403 on Live
  const isIt = actor.isIt === true
    || actor.isTech === true
    || staffRole === 'it'
    || staffRole === 'tech'
    || staffRole === 'it_admin'
    || staffRole === 'developer';
  if (isIt) {
    return {
      role: COMMISSION_RBAC_ROLES.IT_PILOT,
      kpiScope: 'none',
      commissionScope: 'none',
      canReadKpi: false,
      canSaveKpiTargets: false,
      canReadCommission: false,
      canEditPolicies: false,
      canLockPeriod: false,
      canViewApprovedPayoutsOnly: false,
      canRunPilotSimulation: env === 'pilot',
      canAccessLive: false
    };
  }

  // 6. Branch Manager (e.g. NV013) -> Own branch KPI ONLY, SELF Commission ONLY (NEVER escalated by canViewAllBranches!)
  const isManager = actor.isManager === true
    || staffRole === 'manager'
    || staffRole === 'branch_manager'
    || staffRole === 'team_lead';
  if (isManager) {
    return {
      role: COMMISSION_RBAC_ROLES.MANAGER,
      kpiScope: 'branch',
      commissionScope: 'self',
      canReadKpi: true,
      canSaveKpiTargets: false,
      canReadCommission: true,
      canEditPolicies: false,
      canLockPeriod: false,
      canViewApprovedPayoutsOnly: false,
      canRunPilotSimulation: false,
      canAccessLive: true
    };
  }

  // 7. Sales / Tour Operator -> Self KPI + Self Commission ONLY
  const isSales = actor.isSales === true
    || staffRole === 'sales'
    || staffRole === 'tour_operator'
    || staffRole === 'operator'
    || staffRole === 'ops_sales'
    || Boolean(staffId);
  if (isSales) {
    return {
      role: COMMISSION_RBAC_ROLES.SALES,
      kpiScope: 'self',
      commissionScope: 'self',
      canReadKpi: true,
      canSaveKpiTargets: false,
      canReadCommission: true,
      canEditPolicies: false,
      canLockPeriod: false,
      canViewApprovedPayoutsOnly: false,
      canRunPilotSimulation: false,
      canAccessLive: true
    };
  }

  return deny;
}

/**
 * Project a payout row down to the STRICT 7-field allowlist for NV007 (Payment Accountant).
 * Zero leakage of profit, commission rates, KPI %, mentor bonus, retention %, or other staff formulas.
 */
export function projectApprovedPayoutAllowlistRow(row = {}) {
  return {
    voucherNo: sanitizeOpsText(row?.voucherNo || row?.pcCode || '', 40),
    orderCode: sanitizeOpsText(row?.orderCode || '', 40),
    periodKey: sanitizeOpsText(row?.periodKey || row?.payoutPeriod || '', 16),
    staffId: sanitizeOpsText(row?.staffId || '', 24).toUpperCase(),
    staffName: sanitizeOpsText(row?.staffName || '', 80),
    approvedPayoutVnd: Math.max(0, Math.round(Number(row?.approvedPayoutVnd ?? row?.netPayableThisPeriodVnd ?? 0) || 0)),
    payoutStatus: sanitizeOpsText(row?.payoutStatus || 'approved_waiting_payment', 40)
  };
}

/**
 * Clean payout description template for commission disbursement vouchers (NV007).
 * Strictly contains NO profit figures, NO percentage rates, NO KPI numbers.
 */
export function buildCleanCommissionPayoutDescription({ staffId = '', staffName = '', periodKey = '' } = {}) {
  const sid = sanitizeOpsText(staffId, 24).toUpperCase();
  const sname = sanitizeOpsText(staffName, 80);
  const p = sanitizeOpsText(periodKey, 16);
  const who = [sid, sname].filter(Boolean).join(' - ') || 'Nhân sự';
  return `Chi hoa hồng đã duyệt kỳ ${p || '2027'} · ${who}`;
}

function normalizeIsoYmEngine(raw) {
  const m = /^(\d{4})-(\d{1,2})/.exec(String(raw || '').trim());
  if (!m) return '';
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return '';
  return `${m[1]}-${String(mo).padStart(2, '0')}`;
}

function normalizeIsoDayEngine(raw) {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw || '').trim());
  return m ? m[1] : '';
}

function computeElapsedMonthsEngine(startIsoDate, payoutPeriodYm) {
  const start = normalizeIsoDayEngine(startIsoDate);
  const ym = normalizeIsoYmEngine(payoutPeriodYm);
  if (!start || !ym) return null;
  const [sy, sm] = start.split('-').map(Number);
  const [py, pm] = ym.split('-').map(Number);
  if (!Number.isFinite(sy) || !Number.isFinite(sm) || !Number.isFinite(py) || !Number.isFinite(pm)) return null;
  return (py - sy) * 12 + (pm - sm);
}

function foldEngineText(s) {
  const canon = formatCanonicalBranchCode(s);
  if (canon) return canon.toLowerCase();
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function foldPlainAsciiEngine(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeCommissionCustomerSource(raw, { defaultSource = 'company' } = {}) {
  const folded = foldPlainAsciiEngine(raw);
  if (!folded || folded === 'all' || folded === 'tat ca') return defaultSource;
  const personalExact = new Set([
    'personal',
    'ca nhan',
    'khach ca nhan',
    'self',
    'self found',
    'ctv personal',
    'tu tim',
    'khach tu tim',
    'khach rieng',
    'canhan',
    'personal customer'
  ]);
  if (
    personalExact.has(folded)
    || folded.includes('ca nhan')
    || folded.includes('self found')
    || folded.includes('ctv personal')
    || folded.includes('tu tim')
  ) {
    return 'personal';
  }
  const companyExact = new Set([
    'company',
    'cong ty',
    'khach cong ty',
    'facebook',
    'fb',
    'page',
    'fanpage',
    'tiktok',
    'zalo',
    'zalo oa',
    'website',
    'web',
    'hotline',
    'marketing',
    'ads',
    'company lead'
  ]);
  if (
    companyExact.has(folded)
    || folded.includes('cong ty')
    || folded.includes('facebook')
    || folded.includes('zalo')
    || folded.includes('tiktok')
    || folded.includes('hotline')
    || folded.includes('website')
    || folded.includes('fanpage')
  ) {
    return 'company';
  }
  return defaultSource;
}

function normalizeTierCustomerSourceEngine(raw) {
  const folded = foldPlainAsciiEngine(raw);
  if (!folded || folded === 'all' || folded === 'tat ca') return 'all';
  return normalizeCommissionCustomerSource(folded, { defaultSource: 'all' });
}

function getRuleTiersEngine(rule = {}) {
  return Array.isArray(rule.tiers) && rule.tiers.length > 0
    ? rule.tiers
    : (Array.isArray(rule.profitTiers) ? rule.profitTiers : []);
}

function hasSplitCustomerSourceTiersEngine(rule = {}) {
  const tiers = getRuleTiersEngine(rule).filter((t) => t && Number.isFinite(Number(t.ratePct)));
  if (tiers.length < 2) return false;
  let hasPersonal = false;
  let hasCompany = false;
  for (const t of tiers) {
    const src = normalizeTierCustomerSourceEngine(t.customerSource ?? t.source ?? '');
    if (src === 'personal') hasPersonal = true;
    else if (src === 'company') hasCompany = true;
  }
  return hasPersonal && hasCompany;
}

function resolveFullProfitTierRateEngine(profitVnd, rule = {}, customerSource = null) {
  const rawTiers = getRuleTiersEngine(rule);
  let tiers = rawTiers;
  if (customerSource === 'personal' || customerSource === 'company') {
    const matched = rawTiers.filter(
      (t) => t && normalizeTierCustomerSourceEngine(t.customerSource ?? t.source ?? '') === customerSource
    );
    if (matched.length > 0) {
      tiers = matched;
    } else {
      const generic = rawTiers.filter(
        (t) => t && normalizeTierCustomerSourceEngine(t.customerSource ?? t.source ?? '') === 'all'
      );
      if (generic.length > 0) tiers = generic;
    }
  }
  if (tiers.length > 0) {
    const sorted = tiers
      .filter((t) => t && Number.isFinite(Number(t.ratePct)))
      .map((t) => ({
        minProfitVnd: Math.max(0, Math.round(Number(t.minProfitVnd ?? t.min ?? 0) || 0)),
        maxProfitVnd: (t.maxProfitVnd === null || t.maxProfitVnd === undefined || t.maxProfitVnd === '')
          ? null
          : Math.max(0, Math.round(Number(t.maxProfitVnd ?? t.max) || 0)),
        ratePct: Math.max(0, Math.min(100, Number(t.ratePct))),
        label: sanitizeOpsText(t.label || `${Number(t.ratePct)}%`, 60)
      }))
      .sort((a, b) => a.minProfitVnd - b.minProfitVnd);

    let chosen = null;
    for (const t of sorted) {
      const aboveMin = profitVnd >= t.minProfitVnd;
      const belowMax = t.maxProfitVnd === null || profitVnd < t.maxProfitVnd;
      if (aboveMin && belowMax) chosen = t;
      else if (aboveMin && t.maxProfitVnd === null) chosen = t;
    }
    if (!chosen && sorted.length > 0) {
      const lower = sorted.filter((t) => profitVnd >= t.minProfitVnd);
      chosen = lower.length > 0 ? lower[lower.length - 1] : sorted[0];
    }
    if (chosen) {
      return { ratePct: chosen.ratePct, tierLabel: chosen.label };
    }
  }
  const flat = Number(rule.flatRatePct ?? rule.ratePct);
  if (Number.isFinite(flat) && flat > 0) {
    return { ratePct: Math.min(100, flat), tierLabel: `${flat}%` };
  }
  return { ratePct: null, tierLabel: COMMISSION_2027_ENGINE_LABELS.PENDING_FORMULA };
}

function computeOrdersBaseCommissionEngine(ordersList = [], rule = {}) {
  const list = Array.isArray(ordersList) ? ordersList : [];
  if (!hasSplitCustomerSourceTiersEngine(rule)) {
    const profitVnd = list.reduce((s, o) => s + o.orderProfitVnd, 0);
    const tier = resolveFullProfitTierRateEngine(profitVnd, rule);
    const commissionVnd = profitVnd > 0 && tier.ratePct !== null
      ? Math.round((profitVnd * tier.ratePct) / 100)
      : 0;
    return {
      splitByCustomerSource: false,
      profitVnd,
      commissionVnd,
      ratePct: tier.ratePct,
      tierLabel: tier.tierLabel,
      sourceBreakdown: null
    };
  }

  const personalOrders = [];
  const companyOrders = [];
  for (const o of list) {
    const src = normalizeCommissionCustomerSource(o?.customerSource ?? o?.source ?? '', { defaultSource: 'company' });
    if (src === 'personal') personalOrders.push(o);
    else companyOrders.push(o);
  }

  const personalProfitVnd = personalOrders.reduce((s, o) => s + o.orderProfitVnd, 0);
  const companyProfitVnd = companyOrders.reduce((s, o) => s + o.orderProfitVnd, 0);
  const personalTier = resolveFullProfitTierRateEngine(personalProfitVnd, rule, 'personal');
  const companyTier = resolveFullProfitTierRateEngine(companyProfitVnd, rule, 'company');

  const personalCommissionVnd = personalProfitVnd > 0 && personalTier.ratePct !== null
    ? Math.round((personalProfitVnd * personalTier.ratePct) / 100)
    : 0;
  const companyCommissionVnd = companyProfitVnd > 0 && companyTier.ratePct !== null
    ? Math.round((companyProfitVnd * companyTier.ratePct) / 100)
    : 0;

  const profitVnd = personalProfitVnd + companyProfitVnd;
  const commissionVnd = personalCommissionVnd + companyCommissionVnd;

  let ratePct = null;
  if (personalProfitVnd > 0 && companyProfitVnd === 0) {
    ratePct = personalTier.ratePct;
  } else if (companyProfitVnd > 0 && personalProfitVnd === 0) {
    ratePct = companyTier.ratePct;
  } else if (profitVnd > 0) {
    ratePct = Number(((commissionVnd / profitVnd) * 100).toFixed(2));
  } else {
    ratePct = companyTier.ratePct ?? personalTier.ratePct;
  }

  const pRateStr = personalTier.ratePct !== null ? `${personalTier.ratePct}%` : '-';
  const cRateStr = companyTier.ratePct !== null ? `${companyTier.ratePct}%` : '-';
  const tierLabel = `Cá nhân ${pRateStr} / Công ty ${cRateStr}`;

  return {
    splitByCustomerSource: true,
    profitVnd,
    commissionVnd,
    ratePct,
    tierLabel,
    sourceBreakdown: {
      personal: {
        orderCount: personalOrders.length,
        profitVnd: personalProfitVnd,
        ratePct: personalTier.ratePct,
        commissionVnd: personalCommissionVnd
      },
      company: {
        orderCount: companyOrders.length,
        profitVnd: companyProfitVnd,
        ratePct: companyTier.ratePct,
        commissionVnd: companyCommissionVnd
      }
    }
  };
}

function evaluateKpiPenaltyOrGateEngine(baseCommissionVnd, eligibleProfitVnd, rule = {}) {
  const kpiTargetVnd = Number(rule.kpiTargetVnd);
  const hasKpi = Number.isFinite(kpiTargetVnd) && kpiTargetVnd > 0;
  const kpiGroup = String(rule.kpiGroup || '').trim().toUpperCase();

  if (!hasKpi || kpiGroup === 'NO_KPI') {
    return {
      kpiTargetVnd: hasKpi ? Math.round(kpiTargetVnd) : null,
      kpiPct: null,
      gatePassed: true,
      adjustedBaseCommissionVnd: baseCommissionVnd,
      kpiPenaltyVnd: 0,
      kpiBonusVnd: 0,
      evaluationNote: 'Không áp mốc phạt KPI'
    };
  }

  const kpiPct = Number(((eligibleProfitVnd / kpiTargetVnd) * 100).toFixed(2));
  const rawKpiBonusPct = (rule.kpiBonusPct === null || rule.kpiBonusPct === undefined || rule.kpiBonusPct === '')
    ? 0
    : Number(rule.kpiBonusPct);
  const kpiBonusPct = Number.isFinite(rawKpiBonusPct) && rawKpiBonusPct > 0
    ? Math.min(100, rawKpiBonusPct)
    : 0;
  const kpiBonusVnd = (eligibleProfitVnd > kpiTargetVnd && kpiBonusPct > 0)
    ? Math.round(((eligibleProfitVnd - kpiTargetVnd) * kpiBonusPct) / 100)
    : 0;

  // Rule [3.3] NV021 (HARD_GATE_100): < 100% KPI loses current-period order commission ONLY
  // (keeps retroactive catch-up, mentor bonus, and QR Tingee reward!)
  if (kpiGroup === 'HARD_GATE_100' || rule.hardKpiGate100 === true || String(rule.staffId || '').toUpperCase() === 'NV021') {
    if (eligibleProfitVnd < kpiTargetVnd) {
      return {
        kpiTargetVnd: Math.round(kpiTargetVnd),
        kpiPct,
        gatePassed: false,
        adjustedBaseCommissionVnd: 0,
        kpiPenaltyVnd: 0,
        kpiBonusVnd: 0,
        evaluationNote: `Chưa đạt 100% KPI (${kpiPct}%) — không tính hoa hồng đơn kỳ này (vẫn giữ truy lĩnh, mentor & QR Tingee)`
      };
    }
    return {
      kpiTargetVnd: Math.round(kpiTargetVnd),
      kpiPct,
      gatePassed: true,
      adjustedBaseCommissionVnd: baseCommissionVnd,
      kpiPenaltyVnd: 0,
      kpiBonusVnd,
      evaluationNote: kpiBonusVnd > 0
        ? `Đạt ${kpiPct}% KPI (+ thưởng vượt KPI ${kpiBonusPct}%)`
        : `Đạt ${kpiPct}% KPI`
    };
  }

  // Rule [3.3] NV016 / NV017 / NV018 (PENALTY_95):
  // < 95% KPI -> penalty = 5% * (95% KPI - eligibleProfitVnd); >= 95% -> 0 penalty
  const penaltyThresholdPct = Number.isFinite(Number(rule.kpiPenaltyThresholdPct))
    ? Number(rule.kpiPenaltyThresholdPct)
    : 95;
  const penaltyRatePct = Number.isFinite(Number(rule.kpiPenaltyRatePct))
    ? Number(rule.kpiPenaltyRatePct)
    : 5;
  const appliesPenalty95 = kpiGroup === 'PENALTY_95'
    || kpiGroup === 'KPI_PENALTY_95'
    || rule.applyKpi95Penalty === true
    || ['NV016', 'NV017', 'NV018'].includes(String(rule.staffId || '').toUpperCase());

  if (appliesPenalty95) {
    const thresholdVnd = (kpiTargetVnd * penaltyThresholdPct) / 100;
    if (eligibleProfitVnd < thresholdVnd) {
      const shortfall = thresholdVnd - eligibleProfitVnd;
      const penaltyVnd = Math.round((shortfall * penaltyRatePct) / 100);
      return {
        kpiTargetVnd: Math.round(kpiTargetVnd),
        kpiPct,
        gatePassed: true,
        adjustedBaseCommissionVnd: baseCommissionVnd,
        kpiPenaltyVnd: Math.max(0, penaltyVnd),
        kpiBonusVnd: 0,
        evaluationNote: `Dưới ${penaltyThresholdPct}% KPI (${kpiPct}%) — phạt ${penaltyRatePct}% phần thiếu hụt`
      };
    }
    return {
      kpiTargetVnd: Math.round(kpiTargetVnd),
      kpiPct,
      gatePassed: true,
      adjustedBaseCommissionVnd: baseCommissionVnd,
      kpiPenaltyVnd: 0,
      kpiBonusVnd,
      evaluationNote: kpiBonusVnd > 0
        ? `Đạt ${kpiPct}% KPI (>= ${penaltyThresholdPct}%, không phạt + thưởng vượt KPI ${kpiBonusPct}%)`
        : `Đạt ${kpiPct}% KPI (>= ${penaltyThresholdPct}%, không phạt)`
    };
  }

  return {
    kpiTargetVnd: Math.round(kpiTargetVnd),
    kpiPct,
    gatePassed: true,
    adjustedBaseCommissionVnd: baseCommissionVnd,
    kpiPenaltyVnd: 0,
    kpiBonusVnd,
    evaluationNote: kpiBonusVnd > 0
      ? `Đạt ${kpiPct}% KPI (+ thưởng vượt KPI ${kpiBonusPct}%)`
      : `Đạt ${kpiPct}% KPI`
  };
}

/**
 * Single Calculation Engine 2027 (T26-M03 Wave 0)
 * Shared 100% by monthly_board, preview_policy, lock_period, and simulate_commission_2027.
 *
 * Implements ALL 7 Founder-approved Mục I rules:
 *   1. NV016/017/018: <95% KPI -> penalty 5% * (95% KPI - eligibleProfit); >=95% -> 0 penalty
 *   2. NV021: <100% KPI -> loses current-period order commission ONLY (keeps retroactive catch-up, mentor & QR Tingee)
 *   3. NV019: >=100M applies 25% on FULL profit (<100M = 20%), anti-double-count via bookingMonthLedger[staffId][bookingMonth]
 *   4. Mentor -> Mentee: strict > 6,000,000đ (6,000,000 -> 0; 6,000,001 -> 10% yr1 / 5% yr2 / 0% >=24m)
 *   5. NV005 Lan Anh: +1% confirmed prior-month company net profit (0% retention; unconfirmed -> PENDING_CONFIRMATION)
 *   6. NV013 Kiều Giang: +2% TOTAL DN office profit when branchProfit > branchKpiTarget AND >= 6 official KPI-bearing staff
 *      (includes Tour Operator with kpiTargetVnd > 0, excludes probation & excludes branch manager herself)
 *   7. Per-Sales 5% year-end retention (ONLY configured group, NEVER retroactive, NEVER applied to QR Tingee reward);
 *      missing policy -> PENDING_FORMULA ('Chờ công thức', null — NEVER defaults to 0!);
 *      Live lock blocked (409 COMMISSION_2027_LIVE_LOCKED) when dataEnv === 'live' && commission2027LiveEnabled !== true.
 */
export function computeCommission2027Engine(input = {}) {
  const dataEnv = input.dataEnv === 'live' ? 'live' : 'pilot';
  const mode = String(input.mode || (dataEnv === 'live' ? 'live' : 'simulation')).trim().toLowerCase();
  const commission2027LiveEnabled = input.commission2027LiveEnabled === true;
  const payoutPeriod = normalizeIsoYmEngine(input.payoutPeriod || input.periodKey || '') || '2027-01';

  // Hard 2-layer Live lock for payout/lock execution
  if ((mode === 'lock' || mode === 'live_lock') && dataEnv === 'live' && !commission2027LiveEnabled) {
    return {
      ok: false,
      status: 409,
      error: 'COMMISSION_2027_LIVE_LOCKED',
      liveBlocked: true,
      message: 'Hoa hồng 2027 đang khóa trên Live (chờ Founder & Kế toán nghiệm thu Pilot — EXT-04).',
      payoutPeriod,
      rows: [],
      adjustments: [],
      nextBookingMonthLedger: input.bookingMonthLedger || {},
      summary: null,
      sixStatesSummary: null
    };
  }

  const rules = Array.isArray(input.rules) ? input.rules : [];
  const orders = Array.isArray(input.orders) ? input.orders : [];
  const mentorshipPairs = Array.isArray(input.mentorshipPairs) ? input.mentorshipPairs : [];
  const qrTingeeRewardByStaff = input.qrTingeeRewardByStaff && typeof input.qrTingeeRewardByStaff === 'object'
    ? input.qrTingeeRewardByStaff
    : {};
  const paidReconciledByStaff = (input.paidReconciledByStaff && typeof input.paidReconciledByStaff === 'object')
    ? input.paidReconciledByStaff
    : ((input.paidCommissionByStaff && typeof input.paidCommissionByStaff === 'object') ? input.paidCommissionByStaff : {});
  const priorLedger = input.bookingMonthLedger && typeof input.bookingMonthLedger === 'object'
    ? input.bookingMonthLedger
    : {};
  const nextBookingMonthLedger = JSON.parse(JSON.stringify(priorLedger || {}));

  const confirmedCompanyNetProfitPrevMonth = (
    input.confirmedCompanyNetProfitPrevMonth !== null
    && input.confirmedCompanyNetProfitPrevMonth !== undefined
    && input.confirmedCompanyNetProfitPrevMonth !== ''
    && Number.isFinite(Number(input.confirmedCompanyNetProfitPrevMonth))
  ) ? Number(input.confirmedCompanyNetProfitPrevMonth) : null;
  const companyNetProfitConfirmed = input.companyNetProfitPrevMonthConfirmed !== false && confirmedCompanyNetProfitPrevMonth !== null;

  const ruleByStaff = new Map();
  const staffIds = new Set();
  for (const r of rules) {
    if (!r || typeof r !== 'object') continue;
    const sid = sanitizeOpsText(r.staffId || r.staffCode || '', 24).toUpperCase();
    if (!sid) continue;
    staffIds.add(sid);
    ruleByStaff.set(sid, { ...r, staffId: sid });
  }
  for (const o of orders) {
    const sid = sanitizeOpsText(o?.staffId || o?.salesStaffId || '', 24).toUpperCase();
    if (sid) staffIds.add(sid);
  }
  for (const sid of Object.keys(qrTingeeRewardByStaff)) {
    const clean = sanitizeOpsText(sid, 24).toUpperCase();
    if (clean) staffIds.add(clean);
  }

  // Build mentorship links (deduplicated)
  const mentorLinks = [];
  const seenMentor = new Set();
  for (const pair of mentorshipPairs) {
    if (!pair || typeof pair !== 'object') continue;
    const mentorId = sanitizeOpsText(pair.mentorStaffId || '', 24).toUpperCase();
    const menteeId = sanitizeOpsText(pair.menteeStaffId || '', 24).toUpperCase();
    if (!mentorId || !menteeId || mentorId === menteeId) continue;
    const key = `${mentorId}__${menteeId}`;
    if (seenMentor.has(key)) continue;
    seenMentor.add(key);
    mentorLinks.push({
      mentorStaffId: mentorId,
      menteeStaffId: menteeId,
      startDate: normalizeIsoDayEngine(pair.startDate || pair.mentorStartDate || '')
    });
  }
  for (const r of ruleByStaff.values()) {
    if (r.mentorStaffId) {
      const mentorId = sanitizeOpsText(r.mentorStaffId, 24).toUpperCase();
      const key = `${mentorId}__${r.staffId}`;
      if (mentorId && mentorId !== r.staffId && !seenMentor.has(key)) {
        seenMentor.add(key);
        mentorLinks.push({
          mentorStaffId: mentorId,
          menteeStaffId: r.staffId,
          startDate: normalizeIsoDayEngine(r.mentorStartDate || '')
        });
      }
    }
  }

  // Classify orders & post-lock cancellations
  const eligibleOrders = [];
  const unpaidOrdersByStaff = new Map();
  const missingNetByStaff = new Map();
  const adjustments = [];

  for (const o of orders) {
    if (!o || typeof o !== 'object') continue;
    const staffId = sanitizeOpsText(o.staffId || o.salesStaffId || '', 24).toUpperCase();
    const bookingDate = normalizeIsoDayEngine(o.bookingDate || o.bookedDate || o.createdAt || '');
    const bookingMonth = normalizeIsoYmEngine(o.bookingMonth || bookingDate || payoutPeriod) || payoutPeriod;
    const eligibleDate = normalizeIsoDayEngine(o.eligibleDate || o.fullPaymentConfirmedAt || '');
    const eligibleMonth = normalizeIsoYmEngine(o.eligibleMonth || eligibleDate || payoutPeriod) || payoutPeriod;

    const isCancelled = o.cancelledAfterLock === true || o.status === 'cancelled' || o.status === 'deleted' || o.isDeleted === true;
    if (isCancelled) {
      if (o.wasLockedInClosedPeriod === true || o.settledInLockedPeriod === true) {
        adjustments.push(createLockedPeriodAdjustment({
          periodKey: bookingMonth,
          staffId,
          orderCode: o.orderCode || '',
          lockedSnapshot: { lockedCommission: Number(o.previouslyPaidCommissionVnd || 0), periodKey: bookingMonth, staffId },
          recomputedCommission: 0,
          reason: 'Đơn hủy sau khi chốt kỳ — tạo điều chỉnh chờ duyệt, giữ nguyên kỳ khóa.'
        }));
      }
      continue;
    }

    const isMissingNet = o.missingNet === true || Number(o.netMissingCount) > 0 || o.hasNet === false;
    const isFullyPaid = o.isFullyPaid === true || Boolean(eligibleDate) || o.paymentSettled === true;
    if (!isFullyPaid) {
      if (isMissingNet) {
        if (!missingNetByStaff.has(staffId)) missingNetByStaff.set(staffId, []);
        missingNetByStaff.get(staffId).push(String(o.orderCode || ''));
      } else {
        const unpaidProfitVnd = Number.isFinite(Number(o.orderProfitVnd ?? o.orderProfit ?? o.baseProfit))
          ? Math.max(0, Math.round(Number(o.orderProfitVnd ?? o.orderProfit ?? o.baseProfit)))
          : Math.max(0, Math.round((Number(o.totalReceivable) || 0) - (Number(o.totalPayable ?? o.totalNet) || 0)));
        if (!unpaidOrdersByStaff.has(staffId)) unpaidOrdersByStaff.set(staffId, []);
        unpaidOrdersByStaff.get(staffId).push({
          ...o,
          staffId,
          bookingDate,
          bookingMonth,
          orderProfitVnd: unpaidProfitVnd
        });
      }
      continue;
    }

    if (isMissingNet) {
      if (!missingNetByStaff.has(staffId)) missingNetByStaff.set(staffId, []);
      missingNetByStaff.get(staffId).push(String(o.orderCode || ''));
      continue;
    }

    const profitVnd = Number.isFinite(Number(o.orderProfitVnd ?? o.orderProfit ?? o.baseProfit))
      ? Math.round(Number(o.orderProfitVnd ?? o.orderProfit ?? o.baseProfit))
      : Math.round((Number(o.totalReceivable) || 0) - (Number(o.totalPayable ?? o.totalNet) || 0));

    eligibleOrders.push({
      ...o,
      staffId,
      branch: sanitizeOpsText(o.branch || o.branchCode || ruleByStaff.get(staffId)?.branch || '', 40),
      bookingDate,
      bookingMonth,
      eligibleDate,
      eligibleMonth,
      orderProfitVnd: Math.max(0, profitVnd)
    });
  }

  // Aggregate current-period profit per staff & per branch, and count official KPI-bearing branch headcount
  const currentPeriodProfitByStaff = new Map();
  const branchProfitMap = new Map();
  const branchOfficialKpiStaffMap = new Map(); // branchKey -> Set(staffId)

  for (const r of ruleByStaff.values()) {
    const bKey = foldEngineText(r.branchCode || r.branch || '');
    if (!bKey) continue;
    const isProbation = r.isProbation === true || String(r.employmentStatus || '').toLowerCase() === 'probation';
    const isBranchMgr = r.isBranchManager === true || r.staffId === 'NV013';
    const roleLower = String(r.role || r.staffRole || 'sales').toLowerCase();
    const isEligibleRoleForHeadcount = ['sales', 'tour_operator', 'operator', 'ops_sales'].includes(roleLower);
    const hasPositiveKpi = Number.isFinite(Number(r.kpiTargetVnd)) && Number(r.kpiTargetVnd) > 0;
    if (!isProbation && !isBranchMgr && isEligibleRoleForHeadcount && hasPositiveKpi) {
      if (!branchOfficialKpiStaffMap.has(bKey)) branchOfficialKpiStaffMap.set(bKey, new Set());
      branchOfficialKpiStaffMap.get(bKey).add(r.staffId);
    }
  }

  for (const o of eligibleOrders) {
    if (o.eligibleMonth === payoutPeriod) {
      currentPeriodProfitByStaff.set(o.staffId, (currentPeriodProfitByStaff.get(o.staffId) || 0) + o.orderProfitVnd);
      const bKey = foldEngineText(o.branch || '');
      if (bKey) {
        branchProfitMap.set(bKey, (branchProfitMap.get(bKey) || 0) + o.orderProfitVnd);
      }
    }
  }

  // Mentor Bonus (strict > 6,000,000đ: yr1 10%, yr2 5%, >=24m 0%)
  const mentorBonusByMentor = new Map();
  for (const rel of mentorLinks) {
    const menteeProfit = currentPeriodProfitByStaff.get(rel.menteeStaffId) || 0;
    if (menteeProfit <= 6000000) continue; // STRICT > 6,000,000đ (6,000,000 -> 0đ!)
    const elapsed = computeElapsedMonthsEngine(rel.startDate, payoutPeriod);
    if (elapsed === null || elapsed < 0) continue;
    let ratePct = 0;
    if (elapsed < 12) ratePct = 10;
    else if (elapsed < 24) ratePct = 5;
    else ratePct = 0;
    if (ratePct <= 0) continue;
    const bonusVnd = Math.round((menteeProfit * ratePct) / 100);
    if (!mentorBonusByMentor.has(rel.mentorStaffId)) {
      mentorBonusByMentor.set(rel.mentorStaffId, { totalVnd: 0, details: [] });
    }
    const entry = mentorBonusByMentor.get(rel.mentorStaffId);
    entry.totalVnd += bonusVnd;
    entry.details.push({
      menteeStaffId: rel.menteeStaffId,
      menteeProfitVnd: menteeProfit,
      startDate: rel.startDate,
      elapsedMonths: elapsed,
      ratePct,
      bonusVnd
    });
  }

  const rows = [];
  for (const sid of Array.from(staffIds).sort()) {
    const rule = ruleByStaff.get(sid) || null;
    const staffOrders = eligibleOrders.filter((o) => o.staffId === sid);
    const missingNetOrderCodes = missingNetByStaff.get(sid) || [];
    const staffAdj = adjustments.filter((a) => a.staffId === sid);
    const qrRewardObj = qrTingeeRewardByStaff[sid];
    const qrTingeeRewardVnd = Math.max(
      0,
      Math.round(Number(typeof qrRewardObj === 'object' ? (qrRewardObj?.payoutVnd ?? qrRewardObj?.rewardVnd ?? 0) : qrRewardObj) || 0)
    );
    const qrTingeePointsUsed = typeof qrRewardObj === 'object' ? Math.max(0, Math.round(Number(qrRewardObj?.pointsRedeemed || 0))) : 0;
    const qrTingeeCarryOverPoints = typeof qrRewardObj === 'object' ? Math.max(0, Math.round(Number(qrRewardObj?.carryOverPoints || 0))) : 0;

    // Missing / unconfigured policy -> PENDING_FORMULA ('Chờ công thức', null — NEVER defaults to 0!)
    const hasFormula = Boolean(
      rule
      && rule.policyMissing !== true
      && rule.ruleStatus !== 'RULE_MISSING'
      && rule.status !== 'PENDING_FORMULA'
      && (
        rule.exceptionType === 'COMPANY_NET_PROFIT_1PCT'
        || (Array.isArray(rule.tiers) && rule.tiers.length > 0)
        || (Array.isArray(rule.profitTiers) && rule.profitTiers.length > 0)
        || (Number.isFinite(Number(rule.flatRatePct ?? rule.ratePct)) && Number(rule.flatRatePct ?? rule.ratePct) > 0)
      )
    );

    if (!hasFormula) {
      const currentOrderProfit = staffOrders.filter((o) => o.eligibleMonth === payoutPeriod).reduce((s, o) => s + o.orderProfitVnd, 0);
      rows.push({
        staffId: sid,
        staffName: sanitizeOpsText(rule?.staffName || sid, 80),
        role: sanitizeOpsText(rule?.role || 'sales', 32),
        branch: sanitizeOpsText(rule?.branch || rule?.branchCode || '', 40),
        payoutPeriod,
        kpiTargetVnd: Number.isFinite(Number(rule?.kpiTargetVnd)) && Number(rule.kpiTargetVnd) > 0 ? Math.round(Number(rule.kpiTargetVnd)) : null,
        kpiPct: null,
        orderProfitVnd: currentOrderProfit,
        tierRatePct: null,
        tierLabel: COMMISSION_2027_ENGINE_LABELS.PENDING_FORMULA,
        baseCommissionVnd: null,
        kpiPenaltyVnd: null,
        kpiBonusVnd: null,
        retroactiveAdjustmentVnd: null,
        retroactiveDetails: [],
        mentorBonusVnd: null,
        mentorDetails: [],
        branchManagerBonusVnd: null,
        branchOfficialKpiHeadcount: 0,
        grossCommissionVnd: null,
        retentionPct: null,
        retained5PctVnd: null,
        qrTingeeRewardVnd,
        qrTingeeLineLabel: 'Thưởng điểm QR Tingee',
        qrTingeePointsUsed,
        qrTingeeCarryOverPoints,
        netPayableThisPeriodVnd: null,
        missingNetCount: missingNetOrderCodes.length,
        missingNetOrderCodes,
        pendingAdjustments: staffAdj,
        statusCode: COMMISSION_2027_ENGINE_STATUSES.PENDING_FORMULA,
        statusLabel: COMMISSION_2027_ENGINE_LABELS.PENDING_FORMULA,
        warnings: ['PENDING_FORMULA']
      });
      continue;
    }

    // Special Case: NV005 Lan Anh (+1% confirmed prior-month company net profit + any personal/company booking commission, 0% retention)
    if (rule.exceptionType === 'COMPANY_NET_PROFIT_1PCT') {
      const pct = Number.isFinite(Number(rule.exceptionRatePct)) ? Number(rule.exceptionRatePct) : 1;
      const hasBookingRate = getRuleTiersEngine(rule).some((t) => t && Number.isFinite(Number(t.ratePct)))
        || (Number.isFinite(Number(rule.flatRatePct ?? rule.ratePct)) && Number(rule.flatRatePct ?? rule.ratePct) > 0);
      const nv005EligibleOrders = staffOrders.filter((o) => o.eligibleMonth === payoutPeriod);
      const bookingCalc = (hasBookingRate && nv005EligibleOrders.length > 0)
        ? computeOrdersBaseCommissionEngine(nv005EligibleOrders, rule)
        : null;
      const bookingProfitVnd = bookingCalc ? bookingCalc.profitVnd : 0;
      const bookingCommissionVnd = bookingCalc ? bookingCalc.commissionVnd : 0;

      if (!companyNetProfitConfirmed) {
        rows.push({
          staffId: sid,
          staffName: sanitizeOpsText(rule.staffName || sid, 80),
          role: sanitizeOpsText(rule.role || 'accountant_general', 32),
          branch: sanitizeOpsText(rule.branch || rule.branchCode || '', 40),
          payoutPeriod,
          kpiTargetVnd: null,
          kpiPct: null,
          orderProfitVnd: null,
          bookingProfitVnd,
          bookingCommissionVnd,
          companyNetProfitBonusVnd: null,
          splitByCustomerSource: Boolean(bookingCalc?.splitByCustomerSource),
          sourceBreakdown: bookingCalc?.sourceBreakdown || null,
          tierRatePct: pct,
          tierLabel: `${pct}% LN ròng công ty tháng trước`,
          baseCommissionVnd: null,
          kpiPenaltyVnd: 0,
          kpiBonusVnd: 0,
          retroactiveAdjustmentVnd: 0,
          retroactiveDetails: [],
          mentorBonusVnd: 0,
          mentorDetails: [],
          branchManagerBonusVnd: 0,
          branchOfficialKpiHeadcount: 0,
          grossCommissionVnd: null,
          retentionPct: 0,
          retained5PctVnd: 0,
          qrTingeeRewardVnd,
          qrTingeeLineLabel: 'Thưởng điểm QR Tingee',
          qrTingeePointsUsed,
          qrTingeeCarryOverPoints,
          netPayableThisPeriodVnd: null,
          missingNetCount: missingNetOrderCodes.length,
          missingNetOrderCodes,
          pendingAdjustments: staffAdj,
          statusCode: COMMISSION_2027_ENGINE_STATUSES.PENDING_CONFIRMATION,
          statusLabel: COMMISSION_2027_ENGINE_LABELS.PENDING_CONFIRMATION,
          warnings: ['COMPANY_NET_PROFIT_PREV_MONTH_UNCONFIRMED']
        });
        continue;
      }
      const companyProfitBonusVnd = Math.round((Math.max(0, confirmedCompanyNetProfitPrevMonth) * pct) / 100);
      const totalBaseVnd = companyProfitBonusVnd + bookingCommissionVnd;
      rows.push({
        staffId: sid,
        staffName: sanitizeOpsText(rule.staffName || sid, 80),
        role: sanitizeOpsText(rule.role || 'accountant_general', 32),
        branch: sanitizeOpsText(rule.branch || rule.branchCode || '', 40),
        payoutPeriod,
        kpiTargetVnd: null,
        kpiPct: null,
        orderProfitVnd: confirmedCompanyNetProfitPrevMonth,
        bookingProfitVnd,
        bookingCommissionVnd,
        companyNetProfitBonusVnd: companyProfitBonusVnd,
        splitByCustomerSource: Boolean(bookingCalc?.splitByCustomerSource),
        sourceBreakdown: bookingCalc?.sourceBreakdown || null,
        tierRatePct: pct,
        tierLabel: bookingCommissionVnd > 0
          ? `${pct}% LN ròng công ty tháng trước + HH booking (${bookingCalc.tierLabel})`
          : `${pct}% LN ròng công ty tháng trước`,
        baseCommissionVnd: totalBaseVnd,
        kpiPenaltyVnd: 0,
        kpiBonusVnd: 0,
        retroactiveAdjustmentVnd: 0,
        retroactiveDetails: [],
        mentorBonusVnd: 0,
        mentorDetails: [],
        branchManagerBonusVnd: 0,
        branchOfficialKpiHeadcount: 0,
        grossCommissionVnd: totalBaseVnd,
        retentionPct: 0,
        retained5PctVnd: 0,
        qrTingeeRewardVnd,
        qrTingeeLineLabel: 'Thưởng điểm QR Tingee',
        qrTingeePointsUsed,
        qrTingeeCarryOverPoints,
        netPayableThisPeriodVnd: totalBaseVnd + qrTingeeRewardVnd,
        missingNetCount: missingNetOrderCodes.length,
        missingNetOrderCodes,
        pendingAdjustments: staffAdj,
        statusCode: COMMISSION_2027_ENGINE_STATUSES.READY,
        statusLabel: COMMISSION_2027_ENGINE_LABELS.READY,
        warnings: []
      });
      continue;
    }

    // Group orders for this staff by bookingMonth
    const byBookingMonth = new Map();
    for (const o of staffOrders) {
      const bm = o.bookingMonth || payoutPeriod;
      if (!byBookingMonth.has(bm)) byBookingMonth.set(bm, []);
      byBookingMonth.get(bm).push(o);
    }

    if (!nextBookingMonthLedger[sid]) nextBookingMonthLedger[sid] = {};
    const isSplitSourceRule = hasSplitCustomerSourceTiersEngine(rule);

    // Retroactive catch-up for prior bookingMonths with late payments eligible in payoutPeriod
    // Anti-double-count via bookingMonthLedger[staffId][bookingMonth]
    let totalRetroactiveDeltaVnd = 0;
    const retroactiveDetails = [];

    for (const [bm, bmOrders] of byBookingMonth.entries()) {
      if (bm >= payoutPeriod) continue;
      const lateOrders = bmOrders.filter((o) => o.eligibleMonth === payoutPeriod);
      if (lateOrders.length === 0) continue;

      const lateProfitVnd = lateOrders.reduce((s, o) => s + o.orderProfitVnd, 0);
      const ledgerEntry = nextBookingMonthLedger[sid][bm];

      let prevProfitVnd = 0;
      let prevCreditedVnd = 0;
      let newTotalProfitVnd = 0;
      let newTotalCreditedVnd = 0;
      let appliedRatePct = null;
      let deltaVnd = 0;
      let nextBySource = null;

      if (isSplitSourceRule) {
        const lateCalc = computeOrdersBaseCommissionEngine(lateOrders, rule);
        if (ledgerEntry?.bySource && typeof ledgerEntry.bySource === 'object') {
          const prevPersProfit = Math.max(0, Math.round(Number(ledgerEntry.bySource.personal?.cumulativeProfitVnd || 0)));
          const prevPersCredited = Math.max(0, Math.round(Number(ledgerEntry.bySource.personal?.cumulativeCreditedVnd || 0)));
          const prevCompProfit = Math.max(0, Math.round(Number(ledgerEntry.bySource.company?.cumulativeProfitVnd || 0)));
          const prevCompCredited = Math.max(0, Math.round(Number(ledgerEntry.bySource.company?.cumulativeCreditedVnd || 0)));

          const newPersProfit = prevPersProfit + lateCalc.sourceBreakdown.personal.profitVnd;
          const newCompProfit = prevCompProfit + lateCalc.sourceBreakdown.company.profitVnd;
          const newPersTier = resolveFullProfitTierRateEngine(newPersProfit, rule, 'personal');
          const newCompTier = resolveFullProfitTierRateEngine(newCompProfit, rule, 'company');
          const newPersCredited = newPersProfit > 0 && newPersTier.ratePct !== null
            ? Math.round((newPersProfit * newPersTier.ratePct) / 100)
            : 0;
          const newCompCredited = newCompProfit > 0 && newCompTier.ratePct !== null
            ? Math.round((newCompProfit * newCompTier.ratePct) / 100)
            : 0;

          prevProfitVnd = prevPersProfit + prevCompProfit;
          prevCreditedVnd = prevPersCredited + prevCompCredited;
          newTotalProfitVnd = newPersProfit + newCompProfit;
          newTotalCreditedVnd = newPersCredited + newCompCredited;
          deltaVnd = newTotalCreditedVnd - prevCreditedVnd;
          appliedRatePct = newTotalProfitVnd > 0
            ? Number(((newTotalCreditedVnd / newTotalProfitVnd) * 100).toFixed(2))
            : lateCalc.ratePct;
          nextBySource = {
            personal: {
              cumulativeProfitVnd: newPersProfit,
              cumulativeCreditedVnd: newPersCredited,
              appliedRatePct: newPersTier.ratePct
            },
            company: {
              cumulativeProfitVnd: newCompProfit,
              cumulativeCreditedVnd: newCompCredited,
              appliedRatePct: newCompTier.ratePct
            }
          };
        } else if (ledgerEntry && Number.isFinite(Number(ledgerEntry.cumulativeProfitVnd))) {
          prevProfitVnd = Math.max(0, Math.round(Number(ledgerEntry.cumulativeProfitVnd)));
          prevCreditedVnd = Math.max(0, Math.round(Number(ledgerEntry.cumulativeCreditedVnd || 0)));
          deltaVnd = lateCalc.commissionVnd;
          newTotalProfitVnd = prevProfitVnd + lateProfitVnd;
          newTotalCreditedVnd = prevCreditedVnd + deltaVnd;
          appliedRatePct = lateCalc.ratePct;
        } else {
          const earlierOrders = bmOrders.filter((o) => o.eligibleMonth && o.eligibleMonth < payoutPeriod);
          const earlierCalc = computeOrdersBaseCommissionEngine(earlierOrders, rule);
          const combinedCalc = computeOrdersBaseCommissionEngine([...earlierOrders, ...lateOrders], rule);
          prevProfitVnd = earlierCalc.profitVnd;
          prevCreditedVnd = earlierCalc.commissionVnd;
          newTotalProfitVnd = combinedCalc.profitVnd;
          newTotalCreditedVnd = combinedCalc.commissionVnd;
          deltaVnd = newTotalCreditedVnd - prevCreditedVnd;
          appliedRatePct = combinedCalc.ratePct;
          nextBySource = {
            personal: {
              cumulativeProfitVnd: combinedCalc.sourceBreakdown.personal.profitVnd,
              cumulativeCreditedVnd: combinedCalc.sourceBreakdown.personal.commissionVnd,
              appliedRatePct: combinedCalc.sourceBreakdown.personal.ratePct
            },
            company: {
              cumulativeProfitVnd: combinedCalc.sourceBreakdown.company.profitVnd,
              cumulativeCreditedVnd: combinedCalc.sourceBreakdown.company.commissionVnd,
              appliedRatePct: combinedCalc.sourceBreakdown.company.ratePct
            }
          };
        }
      } else {
        if (ledgerEntry && Number.isFinite(Number(ledgerEntry.cumulativeProfitVnd))) {
          prevProfitVnd = Math.max(0, Math.round(Number(ledgerEntry.cumulativeProfitVnd)));
          prevCreditedVnd = Math.max(0, Math.round(Number(ledgerEntry.cumulativeCreditedVnd || 0)));
        } else {
          const earlierOrders = bmOrders.filter((o) => o.eligibleMonth && o.eligibleMonth < payoutPeriod);
          prevProfitVnd = earlierOrders.reduce((s, o) => s + o.orderProfitVnd, 0);
          const prevTier = resolveFullProfitTierRateEngine(prevProfitVnd, rule);
          prevCreditedVnd = prevProfitVnd > 0 && prevTier.ratePct !== null
            ? Math.round((prevProfitVnd * prevTier.ratePct) / 100)
            : 0;
        }

        newTotalProfitVnd = prevProfitVnd + lateProfitVnd;
        const newTier = resolveFullProfitTierRateEngine(newTotalProfitVnd, rule);
        newTotalCreditedVnd = newTotalProfitVnd > 0 && newTier.ratePct !== null
          ? Math.round((newTotalProfitVnd * newTier.ratePct) / 100)
          : 0;
        appliedRatePct = newTier.ratePct;
        deltaVnd = newTotalCreditedVnd - prevCreditedVnd;
      }

      totalRetroactiveDeltaVnd += deltaVnd;
      nextBookingMonthLedger[sid][bm] = {
        bookingMonth: bm,
        cumulativeProfitVnd: newTotalProfitVnd,
        cumulativeCreditedVnd: newTotalCreditedVnd,
        appliedRatePct,
        ...(nextBySource ? { bySource: nextBySource } : {}),
        lastUpdatedPayoutPeriod: payoutPeriod
      };

      retroactiveDetails.push({
        bookingMonth: bm,
        payoutPeriod,
        prevProfitVnd,
        lateProfitVnd,
        newTotalProfitVnd,
        appliedRatePct,
        prevCreditedVnd,
        newTotalCreditedVnd,
        deltaVnd,
        lockedPeriodUntouched: true
      });
    }

    // Current payoutPeriod orders (bookingMonth === payoutPeriod && eligibleMonth === payoutPeriod)
    const currentOrders = (byBookingMonth.get(payoutPeriod) || []).filter((o) => o.eligibleMonth === payoutPeriod);
    const currentCalc = computeOrdersBaseCommissionEngine(currentOrders, rule);
    const currentProfitVnd = currentCalc.profitVnd;
    const currentTier = { ratePct: currentCalc.ratePct, tierLabel: currentCalc.tierLabel };
    const rawCurrentBaseVnd = currentCalc.commissionVnd;

    // Update current bookingMonth entry in ledger for future catch-ups
    if (currentProfitVnd > 0) {
      nextBookingMonthLedger[sid][payoutPeriod] = {
        bookingMonth: payoutPeriod,
        cumulativeProfitVnd: currentProfitVnd,
        cumulativeCreditedVnd: rawCurrentBaseVnd,
        appliedRatePct: currentTier.ratePct,
        ...(currentCalc.sourceBreakdown ? {
          bySource: {
            personal: {
              cumulativeProfitVnd: currentCalc.sourceBreakdown.personal.profitVnd,
              cumulativeCreditedVnd: currentCalc.sourceBreakdown.personal.commissionVnd,
              appliedRatePct: currentCalc.sourceBreakdown.personal.ratePct
            },
            company: {
              cumulativeProfitVnd: currentCalc.sourceBreakdown.company.profitVnd,
              cumulativeCreditedVnd: currentCalc.sourceBreakdown.company.commissionVnd,
              appliedRatePct: currentCalc.sourceBreakdown.company.ratePct
            }
          }
        } : {}),
        lastUpdatedPayoutPeriod: payoutPeriod
      };
    }

    const kpiEval = evaluateKpiPenaltyOrGateEngine(rawCurrentBaseVnd, currentProfitVnd, rule);
    const mentorInfo = mentorBonusByMentor.get(sid) || { totalVnd: 0, details: [] };

    // Branch Manager Bonus (Rule [3.5] NV013 Kiều Giang):
    // +2% of TOTAL branch profit when branchProfit > branchKpiTarget AND >= 6 official KPI-bearing staff
    // (includes Tour Operator with kpiTargetVnd > 0, excludes probation & excludes branch manager herself)
    let branchManagerBonusVnd = 0;
    let branchManagerEligible = false;
    let branchOfficialKpiHeadcount = 0;
    if (rule.isBranchManager === true || sid === 'NV013') {
      const bKey = foldEngineText(rule.branchCode || rule.branch || '');
      const bProfit = Number.isFinite(Number(rule.branchProfitOverrideVnd))
        ? Math.max(0, Math.round(Number(rule.branchProfitOverrideVnd)))
        : (branchProfitMap.get(bKey) || 0);
      const bTarget = Math.max(0, Math.round(Number(rule.branchKpiTargetVnd) || 0));
      branchOfficialKpiHeadcount = Number.isFinite(Number(rule.branchOfficialKpiHeadcountOverride))
        ? Math.max(0, Math.floor(Number(rule.branchOfficialKpiHeadcountOverride)))
        : (branchOfficialKpiStaffMap.get(bKey)?.size || 0);
      const minHeadcount = Number.isFinite(Number(rule.branchManagerMinHeadcount))
        ? Number(rule.branchManagerMinHeadcount)
        : 6;
      const mgrPct = Number.isFinite(Number(rule.branchManagerBonusPct))
        ? Number(rule.branchManagerBonusPct)
        : 2;

      if (bTarget > 0 && bProfit > bTarget && branchOfficialKpiHeadcount >= minHeadcount) {
        branchManagerEligible = true;
        branchManagerBonusVnd = Math.round((bProfit * mgrPct) / 100);
      }
    }

    // Gross commission subject to retention (EXCLUDES qrTingeeRewardVnd!)
    const grossCommissionVnd = Math.max(
      0,
      kpiEval.adjustedBaseCommissionVnd
        + kpiEval.kpiBonusVnd
        - kpiEval.kpiPenaltyVnd
        + totalRetroactiveDeltaVnd
        + mentorInfo.totalVnd
        + branchManagerBonusVnd
    );

    // Per-Sales 5% year-end retention (ONLY configured retention group; NEVER applied to QR Tingee reward!)
    const roleLower = String(rule.role || 'sales').toLowerCase();
    const isRetentionEnabled = rule.retentionEnabled === true
      || (rule.retentionEnabled !== false && Number(rule.retentionPct) > 0 && roleLower !== 'accountant' && roleLower !== 'accountant_general');
    const retentionPct = isRetentionEnabled
      ? Math.max(0, Math.min(100, Number.isFinite(Number(rule.retentionPct)) ? Number(rule.retentionPct) : 5))
      : 0;
    const retained5PctVnd = retentionPct > 0 ? Math.round((grossCommissionVnd * retentionPct) / 100) : 0;

    // QR Tingee reward added AFTER 5% retention (0% retention deducted from QR reward!)
    const netPayableThisPeriodVnd = Math.max(0, grossCommissionVnd - retained5PctVnd) + qrTingeeRewardVnd;

    const isAllMissingNet = missingNetOrderCodes.length > 0 && currentOrders.length === 0;
    let statusCode = COMMISSION_2027_ENGINE_STATUSES.READY;
    if (String(rule.employmentStatus || '').toLowerCase() === 'resigned_mid_year') {
      statusCode = COMMISSION_2027_ENGINE_STATUSES.PENDING_DIRECTOR_DECISION;
    } else if (!kpiEval.gatePassed && currentOrders.length > 0) {
      statusCode = COMMISSION_2027_ENGINE_STATUSES.KPI_GATE_UNMET;
    } else if (isAllMissingNet) {
      statusCode = COMMISSION_2027_ENGINE_STATUSES.MISSING_NET;
    }

    rows.push({
      staffId: sid,
      staffName: sanitizeOpsText(rule.staffName || sid, 80),
      role: sanitizeOpsText(rule.role || 'sales', 32),
      branch: sanitizeOpsText(rule.branch || rule.branchCode || '', 40),
      payoutPeriod,
      kpiTargetVnd: kpiEval.kpiTargetVnd,
      kpiPct: kpiEval.kpiPct,
      kpiGatePassed: kpiEval.gatePassed,
      kpiEvaluationNote: kpiEval.evaluationNote,
      orderProfitVnd: currentProfitVnd,
      splitByCustomerSource: currentCalc.splitByCustomerSource,
      sourceBreakdown: isAllMissingNet ? null : currentCalc.sourceBreakdown,
      tierRatePct: isAllMissingNet ? null : currentTier.ratePct,
      tierLabel: isAllMissingNet ? COMMISSION_2027_ENGINE_LABELS.MISSING_NET : currentTier.tierLabel,
      baseCommissionVnd: isAllMissingNet ? null : kpiEval.adjustedBaseCommissionVnd,
      kpiPenaltyVnd: isAllMissingNet ? null : kpiEval.kpiPenaltyVnd,
      kpiBonusVnd: isAllMissingNet ? null : kpiEval.kpiBonusVnd,
      retroactiveAdjustmentVnd: isAllMissingNet ? null : totalRetroactiveDeltaVnd,
      retroactiveDetails,
      mentorBonusVnd: isAllMissingNet ? null : mentorInfo.totalVnd,
      mentorDetails: mentorInfo.details,
      branchManagerBonusVnd: isAllMissingNet ? null : branchManagerBonusVnd,
      branchManagerEligible,
      branchOfficialKpiHeadcount,
      grossCommissionVnd: isAllMissingNet ? null : grossCommissionVnd,
      retentionPct: isAllMissingNet ? null : retentionPct,
      retained5PctVnd: isAllMissingNet ? null : retained5PctVnd,
      qrTingeeRewardVnd,
      qrTingeeLineLabel: 'Thưởng điểm QR Tingee',
      qrTingeePointsUsed,
      qrTingeeCarryOverPoints,
      netPayableThisPeriodVnd: isAllMissingNet ? null : netPayableThisPeriodVnd,
      missingNetCount: missingNetOrderCodes.length,
      missingNetOrderCodes,
      pendingAdjustments: staffAdj,
      lockedPeriodUntouched: true,
      statusCode,
      statusLabel: COMMISSION_2027_ENGINE_LABELS[statusCode],
      warnings: isAllMissingNet ? ['ALL_ORDERS_MISSING_NET'] : []
    });
  }

  const isPeriodClosed = Boolean(
    mode === 'lock'
    || mode === 'live_lock'
    || input.isPeriodClosed === true
    || ['LOCKED', 'CLOSED'].includes(String(input.periodStatus || '').trim().toUpperCase())
  );

  let totalUnpaidProjectedCommissionVnd = 0;
  let totalUnpaidOrdersCount = 0;
  let totalMissingNetOrdersCount = 0;
  let totalIneligibleStaffCount = 0;
  let totalPaidReconciledVnd = 0;
  let paidReconciledStaffCount = 0;
  let held5PctStaffCount = 0;
  let totalRetentionBaseVnd = 0;

  for (const r of rows) {
    const sid = r.staffId;
    const rule = ruleByStaff.get(sid) || null;
    const unpaidList = unpaidOrdersByStaff.get(sid) || [];
    const missingCount = Number(r.missingNetCount) || 0;
    let staffUnpaidProjectedVnd = 0;
    if (unpaidList.length > 0 && rule && r.statusCode !== COMMISSION_2027_ENGINE_STATUSES.PENDING_FORMULA) {
      const unpaidCalc = computeOrdersBaseCommissionEngine(unpaidList, rule);
      staffUnpaidProjectedVnd = Math.max(0, Math.round(Number(unpaidCalc?.commissionVnd) || 0));
    }
    totalUnpaidProjectedCommissionVnd += staffUnpaidProjectedVnd;
    totalUnpaidOrdersCount += unpaidList.length;
    totalMissingNetOrdersCount += missingCount;
    if (unpaidList.length > 0 || missingCount > 0) totalIneligibleStaffCount += 1;

    const paidRaw = paidReconciledByStaff[sid];
    const staffPaidVnd = Math.max(
      0,
      Math.round(Number(typeof paidRaw === 'object' ? (paidRaw?.amountVnd ?? paidRaw?.paidVnd ?? 0) : paidRaw) || 0)
    );
    totalPaidReconciledVnd += staffPaidVnd;
    if (staffPaidVnd > 0) paidReconciledStaffCount += 1;

    const staffGrossVnd = Number.isFinite(r.grossCommissionVnd) ? r.grossCommissionVnd : 0;
    const staffRetainedVnd = Number.isFinite(r.retained5PctVnd) ? r.retained5PctVnd : 0;
    const staffQrVnd = Number.isFinite(r.qrTingeeRewardVnd) ? r.qrTingeeRewardVnd : 0;
    const staffNetPayableVnd = Number.isFinite(r.netPayableThisPeriodVnd) ? r.netPayableThisPeriodVnd : 0;
    if (staffRetainedVnd > 0) {
      held5PctStaffCount += 1;
      totalRetentionBaseVnd += staffGrossVnd;
    }

    r.sixStates = {
      projected: staffGrossVnd + staffUnpaidProjectedVnd + staffQrVnd,
      ineligible_unpaid_or_missing_net: staffUnpaidProjectedVnd,
      eligible_pending_close: isPeriodClosed ? 0 : staffNetPayableVnd,
      closed_payable: isPeriodClosed ? Math.max(0, staffNetPayableVnd - staffPaidVnd) : 0,
      held_5pct_reserve: staffRetainedVnd,
      paid_reconciled: staffPaidVnd
    };
  }

  const summary = {
    payoutPeriod,
    dataEnv,
    mode,
    staffCount: rows.length,
    readyCount: rows.filter((r) => r.statusCode === COMMISSION_2027_ENGINE_STATUSES.READY).length,
    pendingFormulaCount: rows.filter((r) => r.statusCode === COMMISSION_2027_ENGINE_STATUSES.PENDING_FORMULA).length,
    pendingConfirmationCount: rows.filter((r) => r.statusCode === COMMISSION_2027_ENGINE_STATUSES.PENDING_CONFIRMATION).length,
    totalGrossCommissionVnd: rows.reduce((s, r) => s + (Number.isFinite(r.grossCommissionVnd) ? r.grossCommissionVnd : 0), 0),
    totalRetained5PctVnd: rows.reduce((s, r) => s + (Number.isFinite(r.retained5PctVnd) ? r.retained5PctVnd : 0), 0),
    totalQrTingeeRewardVnd: rows.reduce((s, r) => s + (Number.isFinite(r.qrTingeeRewardVnd) ? r.qrTingeeRewardVnd : 0), 0),
    totalNetPayableVnd: rows.reduce((s, r) => s + (Number.isFinite(r.netPayableThisPeriodVnd) ? r.netPayableThisPeriodVnd : 0), 0)
  };

  const projectedAmountVnd = summary.totalGrossCommissionVnd + totalUnpaidProjectedCommissionVnd + summary.totalQrTingeeRewardVnd;
  const closedPayableRemainingVnd = isPeriodClosed ? Math.max(0, summary.totalNetPayableVnd - totalPaidReconciledVnd) : 0;
  const eligiblePendingCloseVnd = isPeriodClosed ? 0 : summary.totalNetPayableVnd;

  const stateObjects = {
    projected: {
      key: COMMISSION_6_STATES.projected.key,
      label: COMMISSION_6_STATES.projected.label,
      amountVnd: projectedAmountVnd,
      grossCommissionVnd: summary.totalGrossCommissionVnd,
      unpaidProjectedCommissionVnd: totalUnpaidProjectedCommissionVnd,
      qrTingeeRewardVnd: summary.totalQrTingeeRewardVnd,
      staffCount: rows.length
    },
    ineligible_unpaid_or_missing_net: {
      key: COMMISSION_6_STATES.ineligible_unpaid_or_missing_net.key,
      label: COMMISSION_6_STATES.ineligible_unpaid_or_missing_net.label,
      amountVnd: totalUnpaidProjectedCommissionVnd,
      unpaidOrderCount: totalUnpaidOrdersCount,
      missingNetOrderCount: totalMissingNetOrdersCount,
      orderCount: totalUnpaidOrdersCount + totalMissingNetOrdersCount,
      staffCount: totalIneligibleStaffCount
    },
    eligible_pending_close: {
      key: COMMISSION_6_STATES.eligible_pending_close.key,
      label: COMMISSION_6_STATES.eligible_pending_close.label,
      amountVnd: eligiblePendingCloseVnd,
      grossCommissionVnd: isPeriodClosed ? 0 : summary.totalGrossCommissionVnd,
      qrTingeeRewardVnd: isPeriodClosed ? 0 : summary.totalQrTingeeRewardVnd,
      staffCount: isPeriodClosed ? 0 : summary.readyCount
    },
    closed_payable: {
      key: COMMISSION_6_STATES.closed_payable.key,
      label: COMMISSION_6_STATES.closed_payable.label,
      amountVnd: closedPayableRemainingVnd,
      estimatedPayableIfClosedVnd: summary.totalNetPayableVnd,
      grossCommissionVnd: isPeriodClosed ? summary.totalGrossCommissionVnd : 0,
      qrTingeeRewardVnd: isPeriodClosed ? summary.totalQrTingeeRewardVnd : 0,
      staffCount: isPeriodClosed ? summary.readyCount : 0
    },
    held_5pct_reserve: {
      key: COMMISSION_6_STATES.held_5pct_reserve.key,
      label: COMMISSION_6_STATES.held_5pct_reserve.label,
      amountVnd: summary.totalRetained5PctVnd,
      retentionBaseVnd: totalRetentionBaseVnd,
      retentionExemptQrVnd: summary.totalQrTingeeRewardVnd,
      staffCount: held5PctStaffCount
    },
    paid_reconciled: {
      key: COMMISSION_6_STATES.paid_reconciled.key,
      label: COMMISSION_6_STATES.paid_reconciled.label,
      amountVnd: totalPaidReconciledVnd,
      staffCount: paidReconciledStaffCount
    }
  };

  const sixStatesSummary = {
    payoutPeriod,
    isPeriodClosed,
    totalGrossCommissionVnd: summary.totalGrossCommissionVnd,
    totalRetained5PctVnd: summary.totalRetained5PctVnd,
    totalQrTingeeRewardVnd: summary.totalQrTingeeRewardVnd,
    totalNetPayableVnd: summary.totalNetPayableVnd,
    totalPaidReconciledVnd,
    ...stateObjects,
    states: stateObjects
  };

  return {
    ok: true,
    status: 200,
    liveBlocked: false,
    payoutPeriod,
    dataEnv,
    mode,
    rows,
    adjustments,
    nextBookingMonthLedger,
    summary,
    sixStatesSummary
  };
}

/* ============================================================================
 * v6.11.46 (Thẻ 32 — Prompt 1/3 Wave 0 Helpers: M05, M07, M08)
 *   - normalizeFundAccountGroupFilter: ALL | COMPANY_BANK | PL_ACCOUNT | NTS_ACCOUNT | OTHER_SOURCE
 *   - resolveStatementTxDateIso: statementDate || bankTxDate || txDate || reconciledAt (NEVER checkIn/bookedDate)
 *   - isVerifiedBankCashVoucher: strict real bank cashflow filter excluding PTC/CQ/OFFSET/DNC/requests/pending/test
 * ============================================================================ */

export const FUND_ACCOUNT_GROUP_FILTER_VALUES = Object.freeze([
  'ALL',
  'COMPANY_BANK',
  'PL_ACCOUNT',
  'NTS_ACCOUNT',
  'OTHER_SOURCE'
]);

export function normalizeFundAccountGroupFilter(raw) {
  const s = String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .trim()
    .toUpperCase()
    .replace(/[\s/-]+/g, '_')
    .replace(/[^A-Z0-9_*]/g, '');
  if (!s || s === 'ALL' || s === 'ALL_SOURCES' || s === 'TAT_CA' || s === 'TAT_CA_NGUON' || s === '*') {
    return 'ALL';
  }
  if (
    s === 'COMPANY_BANK'
    || s === 'COMPANY_ACCOUNT'
    || s === 'COMPANY'
    || s === 'TK_CONG_TY'
    || s === 'CONG_TY'
    || s === 'CONGTY'
  ) {
    return 'COMPANY_BANK';
  }
  if (s === 'PL_ACCOUNT' || s === 'TK_PL' || s === 'PL') {
    return 'PL_ACCOUNT';
  }
  if (s === 'NTS_ACCOUNT' || s === 'TK_NTS' || s === 'NTS') {
    return 'NTS_ACCOUNT';
  }
  if (
    s === 'OTHER_SOURCE'
    || s === 'NGUON_KHAC'
    || s === 'OTHER'
    || s === 'CASH'
    || s === 'TIEN_MAT'
  ) {
    return 'OTHER_SOURCE';
  }
  return 'ALL';
}

function parseSingleDateTokenToVnIso(rawVal) {
  if (rawVal === null || rawVal === undefined) return '';
  if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0) {
    return getVnDateParts(rawVal).isoDate;
  }
  const s = String(rawVal).trim();
  if (!s) return '';

  // Pure ISO date YYYY-MM-DD (keep exact calendar date without timezone shift)
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const p = parseIsoDateParts(s);
    return p ? p.iso : '';
  }

  // ISO timestamp with time/timezone (e.g. 2027-01-15T18:30:00Z -> VN GMT+7 date)
  if (/^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}/.test(s)) {
    const ts = Date.parse(s);
    if (Number.isFinite(ts)) return getVnDateParts(ts).isoDate;
    const p = parseIsoDateParts(s.slice(0, 10));
    return p ? p.iso : '';
  }

  // Vietnamese DD/MM/YYYY (optionally followed by time)
  const dm = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/.exec(s);
  if (dm) {
    const dd = String(Number(dm[1])).padStart(2, '0');
    const mm = String(Number(dm[2])).padStart(2, '0');
    const yyyy = dm[3];
    const p = parseIsoDateParts(`${yyyy}-${mm}-${dd}`);
    return p ? p.iso : '';
  }

  return '';
}

/**
 * Resolve real cashflow transaction date (Vietnam ISO YYYY-MM-DD) for actual receipts/payments:
 * Priority: statementDate || bankTxDate || txDate || transactionDate || reconciledAt.
 * NEVER falls back to checkIn, checkOut, bookedDate, or bookingDate!
 */
export function resolveStatementTxDateIso(rec, { allowVoucherDateFallback = false } = {}) {
  if (!rec || typeof rec !== 'object') return '';
  const candidates = [
    rec.statementDate,
    rec.bankTxDate,
    rec.txDate,
    rec.transactionDate,
    rec.reconciledAt
  ];
  if (allowVoucherDateFallback === true) {
    candidates.push(rec.voucherDate, rec.date);
  }
  for (const cand of candidates) {
    const iso = parseSingleDateTokenToVnIso(cand);
    if (iso) return iso;
  }
  return '';
}

const NON_BANK_CASH_RECORD_KINDS = new Set([
  'payment_request',
  'advance_request',
  'disbursement_proposal',
  'dnc',
  'supplier_credit_offset',
  'fund_transfer',
  'pending_receipt',
  'period_adjustment'
]);

const NON_BANK_CASH_STATUSES = new Set([
  'void',
  'voided',
  'cancelled',
  'canceled',
  'deleted',
  'pending',
  'pending_verify',
  'pending_confirm',
  'pending_approval',
  'pending_transfer',
  'pending_reconcile',
  'waiting_transfer',
  'waiting_reconcile',
  'unverified',
  'unpaid',
  'unreconciled',
  'unmatched',
  'draft',
  'returned',
  'rejected',
  'approved_pending_transfer',
  'approved_waiting_payment',
  'waiting_statement',
  'transferred_waiting_statement',
  'transferred'
]);

const NON_BANK_DISBURSEMENT_STATUSES = new Set([
  'unpaid',
  'pending',
  'pending_approval',
  'pending_transfer',
  'pending_reconcile',
  'waiting_transfer',
  'waiting_reconcile',
  'returned',
  'approved_pending_transfer',
  'approved_waiting_payment',
  'waiting_statement',
  'transferred_waiting_statement',
  'transferred',
  'cancelled',
  'canceled',
  'rejected',
  'voided'
]);

const NON_BANK_OFFSET_TOKENS = new Set([
  'SUPPLIER_FUND_OFFSET',
  'BU_TRU_QUY',
  'BU_TRU_CONG_NO_QUY',
  'SUPPLIER_FUND',
  'SUPPLIER_VOUCHER',
  'VOUCHER_NCC',
  'OFFSET_NCC'
]);

const NON_BANK_INTERNAL_CATEGORIES = new Set([
  'INTERNAL_FUND_MOVE',
  'PERSONAL_COLLECTION_REMIT',
  'PERSONAL_ADVANCE_REIMBURSE'
]);

/**
 * Strict real bank/cashflow voucher guard for Báo cáo Mẫu 6 & Cashflow 2027 (Thẻ 32 M05/M07/M08 + v6.11.68 Priority #1).
 * Excludes: PTC, CQ, DNC, ADJ, SUPPLIER_FUND_OFFSET, payment_request, advance_request,
 * voided, cancelled, pending, unreconciled PCs (Chờ chuyển / Chờ đối soát / uncSent-only),
 * waitingBankStatement === true (except partial_paid with actualPaidVnd > 0 + bank proof), and isRecordTestData(v).
 */
export function isVerifiedBankCashVoucher(raw) {
  if (!raw || typeof raw !== 'object') return false;
  if (isRecordTestData(raw)) return false;

  const { v, outerBlocked } = unwrapVoucherRecord(raw);
  if (!v || typeof v !== 'object' || outerBlocked) return false;
  if (isRecordTestData(v)) return false;
  if (
    v.isDeleted === true
    || v.isCancelled === true
    || v.isVerified === false
    || v.isFundTransfer === true
  ) {
    return false;
  }

  const recordKind = String(v.recordKind || v.recordType || v.docKind || v.kind || '').trim().toLowerCase();
  if (recordKind && NON_BANK_CASH_RECORD_KINDS.has(recordKind)) return false;

  const voucherNo = String(v.voucherNo || v.voucherId || '').trim().toUpperCase();
  if (/^(?:PTC|CQ|DNC|PAYREQ|ADV)/i.test(voucherNo)) return false;

  const vt = normalizeVoucherType(v.voucherType);
  if (vt !== VOUCHER_TYPES.RECEIPT && vt !== VOUCHER_TYPES.PAYMENT) return false;

  const acctNorm = String(v.fundAccountGroup || v.accountGroup || '')
    .trim()
    .toUpperCase()
    .replace(/[\s/-]+/g, '_');
  if (acctNorm && NON_BANK_OFFSET_TOKENS.has(acctNorm)) return false;

  const pmNorm = String(v.paymentMethod || '').trim().toUpperCase().replace(/[\s/-]+/g, '_');
  if (pmNorm && NON_BANK_OFFSET_TOKENS.has(pmNorm)) return false;

  const dmNorm = String(v.disbursementMethod || '').trim().toUpperCase().replace(/[\s/-]+/g, '_');
  if (dmNorm && NON_BANK_OFFSET_TOKENS.has(dmNorm)) return false;

  const catNorm = String(v.businessCategory || '').trim().toUpperCase();
  if (catNorm && NON_BANK_INTERNAL_CATEGORIES.has(catNorm)) return false;

  if (vt === VOUCHER_TYPES.RECEIPT) {
    if (v.waitingBankStatement === true) return false;
    const statusLower = String(v.status || '').trim().toLowerCase();
    if (statusLower && NON_BANK_CASH_STATUSES.has(statusLower)) return false;
    const approvalLower = String(v.approvalStatus || '').trim().toLowerCase();
    if (approvalLower && NON_BANK_CASH_STATUSES.has(approvalLower)) return false;
    const verifyLower = String(v.verificationStatus || '').trim().toLowerCase();
    if (verifyLower && NON_BANK_CASH_STATUSES.has(verifyLower)) return false;
    return isVerifiedCashVoucher(v);
  }

  // Payment voucher (PC): strictly bank-statement-matched `Đã chi` (or `partial_paid` with actualPaidVnd > 0 + bank proof)
  return isVerifiedPaymentVoucherCore(v, outerBlocked);
}

/**
 * Returns the verified cash amount (VND) for a PT/PC voucher:
 * - Unreconciled / blocked voucher -> 0
 * - partial_paid PC -> ONLY actualPaidVnd (never full amount)
 * - Fully matched PC / verified PT -> full amountVnd (or actualPaidVnd when explicitly capped)
 */
export function getVerifiedVoucherCashAmountVnd(raw) {
  const { v, outerBlocked } = unwrapVoucherRecord(raw);
  if (!v || typeof v !== 'object' || outerBlocked) return 0;
  if (!isVerifiedCashVoucher(v)) return 0;
  const fullAmt = Math.max(0, Math.round(Number(v.amountVnd ?? v.amount ?? 0) || 0));
  const vt = normalizeVoucherType(v.voucherType);
  if (vt === VOUCHER_TYPES.PAYMENT) {
    if (isPartialPaidPaymentVoucher(v)) {
      const paid = Math.max(0, Math.round(Number(v.actualPaidVnd) || 0));
      return fullAmt > 0 ? Math.min(fullAmt, paid) : paid;
    }
    if (
      v.actualPaidVnd !== undefined
      && v.actualPaidVnd !== null
      && Math.round(Number(v.actualPaidVnd) || 0) > 0
      && Math.round(Number(v.remainingToPayVnd || 0)) > 0
    ) {
      const paid = Math.max(0, Math.round(Number(v.actualPaidVnd) || 0));
      return fullAmt > 0 ? Math.min(fullAmt, paid) : paid;
    }
  }
  return fullAmt;
}

/**
 * Returns the unpaid remaining obligation (VND) of an approved/issued PC voucher that should stay in `Còn phải chi`.
 * Returns 0 for drafts, pending_approval, returned, rejected, voided, cancelled, offsets, internal transfers, or fully-paid PCs.
 */
export function getUnpaidPaymentAmountVnd(raw) {
  if (!raw || typeof raw !== 'object') return 0;
  const v = (raw.voucher && typeof raw.voucher === 'object' && !raw.voucherType && !raw.voucherNo) ? raw.voucher : raw;
  if (!v || typeof v !== 'object') return 0;
  if (v.isDeleted === true || v.isCancelled === true || v.isFundTransfer === true) return 0;
  const vt = normalizeVoucherType(v.voucherType);
  if (vt !== VOUCHER_TYPES.PAYMENT) return 0;
  const recordKind = String(v.recordKind || v.recordType || v.docKind || v.kind || '').trim().toLowerCase();
  if (recordKind && NON_BANK_CASH_RECORD_KINDS.has(recordKind)) return 0;
  const voucherNo = String(v.voucherNo || v.voucherId || '').trim().toUpperCase();
  if (/^(?:PTC|CQ|DNC|PAYREQ|ADV)/i.test(voucherNo)) return 0;
  const statusLower = String(v.status || '').trim().toLowerCase();
  const disbLower = String(v.disbursementStatus || '').trim().toLowerCase();
  const approvalLower = String(v.approvalStatus || '').trim().toLowerCase();
  if (
    HARD_TERMINAL_OR_DRAFT_PC_STATUSES.has(statusLower)
    || HARD_TERMINAL_OR_DRAFT_PC_STATUSES.has(disbLower)
    || HARD_TERMINAL_OR_DRAFT_PC_STATUSES.has(approvalLower)
  ) {
    return 0;
  }
  const acctNorm = String(v.fundAccountGroup || v.accountGroup || '').trim().toUpperCase().replace(/[\s/-]+/g, '_');
  if (acctNorm && NON_BANK_OFFSET_TOKENS.has(acctNorm)) return 0;
  const catNorm = String(v.businessCategory || '').trim().toUpperCase();
  if (catNorm && NON_BANK_INTERNAL_CATEGORIES.has(catNorm)) return 0;

  const fullAmt = Math.max(0, Math.round(Number(v.approvedAmountVnd ?? v.amountVnd ?? v.amount ?? 0) || 0));
  if (fullAmt <= 0) return 0;

  if (isVerifiedBankCashVoucher({ ...v, isTestData: false, isAcceptanceTest: false })) {
    if (isPartialPaidPaymentVoucher(v)) {
      const paid = getVerifiedVoucherCashAmountVnd(v);
      const explicitRem = v.remainingToPayVnd !== undefined && v.remainingToPayVnd !== null
        ? Math.max(0, Math.round(Number(v.remainingToPayVnd) || 0))
        : Math.max(0, fullAmt - paid);
      return Math.min(Math.max(0, fullAmt - paid), explicitRem);
    }
    return 0;
  }

  const explicitRem = v.remainingToPayVnd !== undefined && v.remainingToPayVnd !== null
    ? Math.max(0, Math.round(Number(v.remainingToPayVnd) || 0))
    : fullAmt;
  return Math.min(fullAmt, explicitRem);
}

/**
 * Resolve verified, deduplicated (1x idempotent on bank-statement re-import) bank cash outflow events for a PC voucher.
 * - Strictly attributes each outflow event to its real bank statement date (`statementDate || bankTxDate || txDate || transactionDate || reconciledAt`).
 * - NEVER falls back to `voucherDate` or `createdAt`!
 * - Supports `partial_paid` per-tx splits via `ops_payment_allocations` or `v.matchedPayments[]`, capped strictly to verified paid amount.
 */
export function resolveVerifiedPaymentOutflowEvents(raw, {
  allocations = [],
  bankTxById = null,
  allowTestData = false
} = {}) {
  if (!raw || typeof raw !== 'object') return [];
  const v = (raw.voucher && typeof raw.voucher === 'object' && !raw.voucherType && !raw.voucherNo) ? raw.voucher : raw;
  if (!v || typeof v !== 'object') return [];

  const checkObj = allowTestData ? { ...v, isTestData: false, isAcceptanceTest: false } : v;
  if (!isVerifiedBankCashVoucher(checkObj)) return [];
  if (normalizeVoucherType(v.voucherType) !== VOUCHER_TYPES.PAYMENT) return [];

  const voucherNo = String(v.voucherNo || v.voucherId || v.id || '').trim().toUpperCase();
  const fullAmt = Math.max(0, Math.round(Number(v.approvedAmountVnd ?? v.amountVnd ?? v.amount ?? 0) || 0));
  const verifiedCap = getVerifiedVoucherCashAmountVnd(checkObj);
  if (verifiedCap <= 0) return [];

  const lookupBankTx = (txId) => {
    const clean = String(txId || '').trim();
    if (!clean || !bankTxById) return null;
    if (bankTxById instanceof Map) return bankTxById.get(clean) || null;
    if (typeof bankTxById === 'object') return bankTxById[clean] || null;
    return null;
  };

  const defaultAccountGroup = v.fundAccountGroup || v.accountGroup || 'COMPANY_BANK';
  const rawSources = [];

  // Priority 1: Active ops_payment_allocations for this voucherNo (per-tx statement date + amount)
  if (Array.isArray(allocations) && allocations.length > 0 && voucherNo) {
    for (const rawAlloc of allocations) {
      const a = rawAlloc?.data && typeof rawAlloc.data === 'object' ? { allocationId: rawAlloc.id, ...rawAlloc.data } : rawAlloc;
      if (!a || typeof a !== 'object') continue;
      if (a.isDeleted === true) continue;
      const aSt = String(a.status || 'ACTIVE').trim().toUpperCase();
      if (aSt === 'REVERSED' || aSt === 'VOIDED' || aSt === 'CANCELLED') continue;
      const aDir = String(a.direction || 'OUT').trim().toUpperCase();
      if (aDir !== 'OUT') continue;
      const aVoucher = String(a.voucherNo || a.pcVoucherNo || '').trim().toUpperCase();
      if (aVoucher !== voucherNo) continue;
      const amt = Math.max(0, Math.round(Number(a.amountVnd ?? a.amount) || 0));
      if (amt <= 0) continue;
      const linkedTx = lookupBankTx(a.txId || a.bankTxId || a.linkedBankTxId);
      const stmtDate = resolveStatementTxDateIso(a) || (linkedTx ? resolveStatementTxDateIso(linkedTx) : '') || resolveStatementTxDateIso(v);
      const dedupKey = String(a.txFingerprint || a.txId || a.bankTxId || a.reconcileIdemKey || a.allocationId || '').trim().toUpperCase();
      rawSources.push({
        voucherNo,
        amountVnd: amt,
        statementDate: stmtDate,
        accountGroup: a.fundAccountGroup || a.accountGroup || linkedTx?.fundAccountGroup || defaultAccountGroup,
        txKey: dedupKey || `${voucherNo}__${stmtDate}__${amt}`
      });
    }
  }

  // Priority 2: Inline v.matchedPayments[] (per-tx statement date + amount)
  if (rawSources.length === 0 && Array.isArray(v.matchedPayments) && v.matchedPayments.length > 0) {
    for (const mp of v.matchedPayments) {
      if (!mp || typeof mp !== 'object') continue;
      const mpSt = String(mp.status || 'ACTIVE').trim().toUpperCase();
      if (mpSt === 'REVERSED' || mpSt === 'VOIDED' || mpSt === 'CANCELLED') continue;
      const amt = Math.max(0, Math.round(Number(mp.amountVnd ?? mp.amount) || 0));
      if (amt <= 0) continue;
      const linkedTx = lookupBankTx(mp.txId || mp.bankTxId || mp.linkedBankTxId);
      const stmtDate = resolveStatementTxDateIso(mp) || (linkedTx ? resolveStatementTxDateIso(linkedTx) : '') || resolveStatementTxDateIso(v);
      const dedupKey = String(mp.txFingerprint || mp.txId || mp.bankTxId || mp.reconcileIdemKey || mp.id || '').trim().toUpperCase();
      rawSources.push({
        voucherNo,
        amountVnd: amt,
        statementDate: stmtDate,
        accountGroup: mp.fundAccountGroup || mp.accountGroup || linkedTx?.fundAccountGroup || defaultAccountGroup,
        txKey: dedupKey || `${voucherNo}__${stmtDate}__${amt}`
      });
    }
  }

  // Priority 3: Single matched voucher event
  if (rawSources.length === 0) {
    const linkedTxId = String(v.bankTxId || v.linkedBankTxId || v.reconciledBankTxId || v.reconcileTxId || '').trim();
    const linkedTx = lookupBankTx(linkedTxId);
    const stmtDate = resolveStatementTxDateIso(v) || (linkedTx ? resolveStatementTxDateIso(linkedTx) : '');
    const dedupKey = String(v.txFingerprint || v.reconcileIdemKey || linkedTxId || voucherNo).trim().toUpperCase();
    rawSources.push({
      voucherNo,
      amountVnd: verifiedCap,
      statementDate: stmtDate,
      accountGroup: v.fundAccountGroup || v.accountGroup || linkedTx?.fundAccountGroup || defaultAccountGroup,
      txKey: dedupKey || `${voucherNo}__${stmtDate}__${verifiedCap}`
    });
  }

  // Deduplicate by txKey (idempotent 1x even on bank statement re-import) & cap strictly to verifiedCap / fullAmt
  const seenKeys = new Set();
  const maxCap = fullAmt > 0 ? Math.min(fullAmt, verifiedCap) : verifiedCap;
  let runningTotal = 0;
  const events = [];
  for (const ev of rawSources) {
    if (seenKeys.has(ev.txKey)) continue;
    seenKeys.add(ev.txKey);
    const remainingRoom = Math.max(0, maxCap - runningTotal);
    if (remainingRoom <= 0) break;
    const clampedAmt = Math.min(ev.amountVnd, remainingRoom);
    if (clampedAmt <= 0) continue;
    runningTotal += clampedAmt;
    events.push({
      voucherNo: ev.voucherNo,
      amountVnd: clampedAmt,
      statementDate: ev.statementDate,
      accountGroup: ev.accountGroup,
      txKey: ev.txKey
    });
  }
  return events;
}

/* ============================================================================
 * v6.11.77 (Thẻ 36 — Wave 0 Shared Contracts: M01–M09, M13, M16, M17)
 *   1. Unified Canonical Transaction Lock ID (Tingee <-> Sheet Bridge <-> Reconcile)
 *   2. RECONCILE_2027_SOURCE_TABS (4 real sources, C..AM vs TK PL D..AM preserving U:W)
 *   3. validateReconcile2027Row (structured error reasons, never silently drops rows)
 *   4. CEO Debt 2-way helpers (CNGD-2027-001, scoped opening-balance gate ONLY to CEO Debt)
 *   5. M17 4-date-axis normalizer + year-2001 placeholder guard + M16/M17 3-layer non-double-deduction
 * ============================================================================ */

/**
 * Unified canonical lock document ID shared across `tingee-webhook.js`, `ops-sheet-bridge.js`,
 * and `ops-reconcile.js` to prevent Dual-PT creation when Tingee QR and bank statements overlap.
 *
 * Accepts either:
 *   buildCanonicalTxLockId(accountSource, bankTxRef, dataEnvOrOpts)
 *   buildCanonicalTxLockId({ dataEnv, accountSource, sourceGroup, bankTxRef, bankStatementCode, txRef })
 */
export function buildCanonicalTxLockId(accountSource, bankTxRef, dataEnvOrOpts = 'live') {
  let rawSource = accountSource;
  let rawRef = bankTxRef;
  let rawEnv = dataEnvOrOpts;

  if (accountSource && typeof accountSource === 'object' && !Array.isArray(accountSource)) {
    rawSource = accountSource.accountSource ?? accountSource.sourceGroup ?? accountSource.sheetTab ?? accountSource.accountGroup ?? '';
    rawRef = accountSource.bankStatementCode ?? accountSource.bankTxRef ?? accountSource.txRef ?? accountSource.txCode ?? '';
    rawEnv = accountSource.dataEnv ?? bankTxRef ?? 'live';
  }

  const normRef = normalizeReconcileTxRef(rawRef);
  if (!normRef) return '';

  const envStr = (rawEnv && typeof rawEnv === 'object')
    ? String(rawEnv.dataEnv || 'live').trim().toLowerCase()
    : String(rawEnv || 'live').trim().toLowerCase();
  const dataEnv = envStr === 'pilot' ? 'pilot' : 'live';

  const sourceGroup = normalizeReconcile2027SourceGroup(rawSource) || 'COMPANY_BANK';
  return cleanOpsDocId(`${dataEnv}__${sourceGroup}__${normRef}`, 120);
}

/**
 * Canonical 4-source tab mapping for ĐỐI SOÁT 2027 (`A2:AM5000`).
 * - Standard 3 tabs (`TK công ty`, `TK NTS`, `Nguồn khác`): data cols `C..AM`, write `U:V` + `AF:AG`.
 * - `TK PL`: data cols `D..AM`, STRICTLY preserves `U:W` untouched and writes `AC:AD` + `AE:AG`.
 */
export const RECONCILE_2027_SOURCE_TABS = Object.freeze([
  Object.freeze({
    id: 'COMPANY_BANK',
    sourceGroup: 'COMPANY_BANK',
    label: 'TK Công ty',
    sheetTab: 'TK công ty',
    tabName: 'TK công ty',
    gid: 1503,
    layout: 'STANDARD',
    allowQrAndQuote: true,
    readRange: 'A2:AM5000',
    dataColRange: 'C:AM',
    startCol: 'C',
    endCol: 'AM',
    preserveUWUntouched: false,
    protectedCols: Object.freeze(['M', 'Q', 'AK', 'AL', 'AM']),
    writeCols: Object.freeze(['U', 'V', 'AF', 'AG']),
    columns: Object.freeze({
      txDateCol: 'C',
      debitCol: 'E',
      creditCol: 'F',
      partnerCol: 'H',
      bankPayerNameCol: 'H',
      contentCol: 'I',
      txCodeCol: 'J',
      txRefCol: 'J',
      confirmCol: 'L',
      confirmedOrderCol: 'L',
      suggestCol: 'M',
      categoryCol: 'N',
      noteCol: 'O',
      voucherCodeCol: 'U',
      webVoucherCodeCol: 'U',
      voucherStatusCol: 'V',
      webSyncStatusCol: 'V',
      rowIdCol: 'AC',
      reviewStatusCol: 'AF',
      allocationControlCol: 'AG',
      directorPartyCol: 'AI',
      reserveFundCodeCol: 'AJ',
      reserveFundFormulaCols: Object.freeze(['AK', 'AL', 'AM'])
    })
  }),
  Object.freeze({
    id: 'PL_ACCOUNT',
    sourceGroup: 'PL_ACCOUNT',
    label: 'TK PL',
    sheetTab: 'TK PL',
    tabName: 'TK PL',
    gid: 1504,
    layout: 'PL',
    allowQrAndQuote: false,
    readRange: 'A2:AM5000',
    dataColRange: 'D:AM',
    startCol: 'D',
    endCol: 'AM',
    preserveUWUntouched: true,
    protectedRange: 'U:W',
    protectedCols: Object.freeze(['U', 'V', 'W', 'X', 'AK', 'AL', 'AM']),
    writeCols: Object.freeze(['AC', 'AD', 'AE', 'AF', 'AG']),
    columns: Object.freeze({
      txDateCol: 'D',
      txCodeCol: 'F',
      txRefCol: 'F',
      debitCol: 'I',
      creditCol: 'J',
      contentCol: 'K',
      partnerCol: 'O',
      bankPayerNameCol: 'O',
      confirmCol: 'W',
      confirmedOrderCol: 'W',
      suggestCol: 'X',
      categoryCol: 'Y',
      noteCol: 'Z',
      voucherCodeCol: 'AC',
      webVoucherCodeCol: 'AC',
      voucherStatusCol: 'AD',
      webSyncStatusCol: 'AD',
      reviewStatusCol: 'AF',
      allocationControlCol: 'AG',
      directorPartyCol: 'AI',
      reserveFundCodeCol: 'AJ',
      reserveFundFormulaCols: Object.freeze(['AK', 'AL', 'AM'])
    })
  }),
  Object.freeze({
    id: 'NTS_ACCOUNT',
    sourceGroup: 'NTS_ACCOUNT',
    label: 'TK NTS',
    sheetTab: 'TK NTS',
    tabName: 'TK NTS',
    gid: 2026122301,
    layout: 'STANDARD',
    allowQrAndQuote: false,
    readRange: 'A2:AM5000',
    dataColRange: 'C:AM',
    startCol: 'C',
    endCol: 'AM',
    preserveUWUntouched: false,
    protectedCols: Object.freeze(['M', 'Q', 'AK', 'AL', 'AM']),
    writeCols: Object.freeze(['U', 'V', 'AF', 'AG']),
    columns: Object.freeze({
      txDateCol: 'C',
      debitCol: 'E',
      creditCol: 'F',
      partnerCol: 'H',
      bankPayerNameCol: 'H',
      contentCol: 'I',
      txCodeCol: 'J',
      txRefCol: 'J',
      confirmCol: 'L',
      confirmedOrderCol: 'L',
      suggestCol: 'M',
      categoryCol: 'N',
      noteCol: 'O',
      voucherCodeCol: 'U',
      webVoucherCodeCol: 'U',
      voucherStatusCol: 'V',
      webSyncStatusCol: 'V',
      rowIdCol: 'AC',
      reviewStatusCol: 'AF',
      allocationControlCol: 'AG',
      directorPartyCol: 'AI',
      reserveFundCodeCol: 'AJ',
      reserveFundFormulaCols: Object.freeze(['AK', 'AL', 'AM'])
    })
  }),
  Object.freeze({
    id: 'OTHER_SOURCE',
    sourceGroup: 'OTHER_SOURCE',
    label: 'Nguồn khác',
    sheetTab: 'Nguồn khác',
    tabName: 'Nguồn khác',
    gid: 2026122302,
    layout: 'STANDARD',
    allowQrAndQuote: false,
    readRange: 'A2:AM5000',
    dataColRange: 'C:AM',
    startCol: 'C',
    endCol: 'AM',
    preserveUWUntouched: false,
    protectedCols: Object.freeze(['M', 'Q', 'AK', 'AL', 'AM']),
    writeCols: Object.freeze(['U', 'V', 'AF', 'AG']),
    columns: Object.freeze({
      txDateCol: 'C',
      debitCol: 'E',
      creditCol: 'F',
      partnerCol: 'H',
      bankPayerNameCol: 'H',
      contentCol: 'I',
      txCodeCol: 'J',
      txRefCol: 'J',
      confirmCol: 'L',
      confirmedOrderCol: 'L',
      suggestCol: 'M',
      categoryCol: 'N',
      noteCol: 'O',
      voucherCodeCol: 'U',
      webVoucherCodeCol: 'U',
      voucherStatusCol: 'V',
      webSyncStatusCol: 'V',
      rowIdCol: 'AC',
      reviewStatusCol: 'AF',
      allocationControlCol: 'AG',
      directorPartyCol: 'AI',
      reserveFundCodeCol: 'AJ',
      reserveFundFormulaCols: Object.freeze(['AK', 'AL', 'AM'])
    })
  })
]);

export const RECONCILE_2027_SOURCE_TABS_BY_KEY = Object.freeze((() => {
  const out = {};
  for (const tab of RECONCILE_2027_SOURCE_TABS) {
    out[tab.sourceGroup] = tab;
    out[tab.sheetTab] = tab;
    out[String(tab.gid)] = tab;
  }
  return out;
})());

export function getReconcile2027SourceTabSpec(tabOrSource) {
  if (!tabOrSource) return null;
  if (typeof tabOrSource === 'object' && tabOrSource.sourceGroup && tabOrSource.columns) {
    return tabOrSource;
  }
  const raw = String(tabOrSource).trim();
  if (!raw) return null;
  if (RECONCILE_2027_SOURCE_TABS_BY_KEY[raw]) return RECONCILE_2027_SOURCE_TABS_BY_KEY[raw];
  const norm = normalizeReconcile2027SourceGroup(raw);
  return RECONCILE_2027_SOURCE_TABS_BY_KEY[norm] || null;
}

export const RECONCILE_2027_ROW_ERROR_REASONS = Object.freeze({
  MISSING_TX_REF: 'missing_tx_ref',
  INVALID_DATE: 'invalid_date',
  WRONG_YEAR_NOT_2027: 'wrong_year_not_2027',
  INVALID_AMOUNT: 'invalid_amount',
  MISSING_CODE: 'missing_code',
  DUPLICATE_TX_REF: 'duplicate_tx_ref'
});

function parseStrictBankAmountCell(raw) {
  if (raw === null || raw === undefined || raw === '') return { hasValue: false, amount: 0, invalid: false };
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { hasValue: true, amount: 0, invalid: true };
    if (raw < 0) return { hasValue: true, amount: raw, invalid: true };
    return { hasValue: raw > 0, amount: Math.round(raw), invalid: false };
  }
  const s = String(raw).trim();
  if (!s || s === '-' || s === '—') return { hasValue: false, amount: 0, invalid: false };
  if (/^-/.test(s) || /^\(.*\)$/.test(s)) return { hasValue: true, amount: -1, invalid: true };
  const stripped = s.replace(/(?:vnđ|vnd|đ|\s)/gi, '');
  if (!stripped || /[^0-9.,]/.test(stripped)) return { hasValue: true, amount: 0, invalid: true };
  // Handle decimal .00 / ,00 vs thousand separators
  let numStr = stripped;
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(stripped)) {
    numStr = stripped.replace(/[.,]/g, '');
  } else if (/^\d+[.,]\d{1,2}$/.test(stripped)) {
    numStr = stripped.replace(',', '.');
  } else {
    numStr = stripped.replace(/[.,]/g, '');
  }
  const val = Number(numStr);
  if (!Number.isFinite(val) || val < 0) return { hasValue: true, amount: 0, invalid: true };
  return { hasValue: val > 0, amount: Math.round(val), invalid: false };
}

function parseStrictReconcileBankDate(raw) {
  if (raw === null || raw === undefined || raw === '') return { ok: false, iso: '', year: null };
  // Reject corrupted huge numeric serials (e.g. 4630039647) while accepting valid Excel serials (~37257..73050 => 2002..2099)
  if (typeof raw === 'number' || (typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw.trim()))) {
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 37257 || num > 73050) {
      return { ok: false, iso: '', year: null };
    }
    const utcMs = Date.UTC(1899, 11, 30) + Math.floor(num) * 86400000;
    const d = new Date(utcMs);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    return { ok: true, iso: `${yyyy}-${mm}-${dd}`, year: yyyy };
  }

  const s = String(raw).trim();
  if (!s) return { ok: false, iso: '', year: null };

  // ISO YYYY-MM-DD (optionally with timestamp)
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(s);
  if (isoMatch) {
    const yyyy = Number(isoMatch[1]);
    const mm = Number(isoMatch[2]);
    const dd = Number(isoMatch[3]);
    const dt = new Date(Date.UTC(yyyy, mm - 1, dd));
    if (dt.getUTCFullYear() !== yyyy || dt.getUTCMonth() + 1 !== mm || dt.getUTCDate() !== dd) {
      return { ok: false, iso: '', year: null };
    }
    if (yyyy <= 2001 || yyyy > 2100) return { ok: false, iso: '', year: yyyy };
    return { ok: true, iso: `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`, year: yyyy };
  }

  // VN DD/MM/YYYY or DD-MM-YYYY (optionally followed by HH:MM:SS)
  const vnMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?$/.exec(s);
  if (vnMatch) {
    const dd = Number(vnMatch[1]);
    const mm = Number(vnMatch[2]);
    const yyyy = Number(vnMatch[3]);
    const dt = new Date(Date.UTC(yyyy, mm - 1, dd));
    if (dt.getUTCFullYear() !== yyyy || dt.getUTCMonth() + 1 !== mm || dt.getUTCDate() !== dd) {
      return { ok: false, iso: '', year: null };
    }
    if (yyyy <= 2001 || yyyy > 2100) return { ok: false, iso: '', year: yyyy };
    return {
      ok: true,
      iso: `${String(yyyy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`,
      year: yyyy
    };
  }

  return { ok: false, iso: '', year: null };
}

/**
 * Validates a single row from any of the 4 Reconcile 2027 source tabs.
 * NEVER silently drops invalid rows — always returns structured error reasons:
 *   - `missing_tx_ref`
 *   - `invalid_date`
 *   - `wrong_year_not_2027`
 *   - `invalid_amount`
 *   - `missing_code`
 *   - `duplicate_tx_ref`
 */
export function validateReconcile2027Row(row, sourceTab = 'TK công ty', opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const tabSpec = getReconcile2027SourceTabSpec(sourceTab) || RECONCILE_2027_SOURCE_TABS[0];
  const targetYear = Math.floor(Number(options.targetYear) || 2027);
  const dataEnv = options.dataEnv === 'pilot' ? 'pilot' : 'live';

  let rawDate = '';
  let rawTxRef = '';
  let rawDebit = '';
  let rawCredit = '';
  let rawAmount = undefined;
  let rawDirection = '';
  let rawPartner = '';
  let rawContent = '';
  let rawConfirm = '';
  let rawCategory = '';
  let rawNote = '';
  let rawDirectorParty = '';
  let rawReserveFundCode = '';
  let rawBooking2026AN = false;
  let rawBooking2026AO = '';
  let isExplicitDuplicate = false;

  if (Array.isArray(row)) {
    const c = tabSpec.columns;
    const at = (colLetter) => {
      const idx = colLetterToIndex(colLetter);
      return idx >= 0 && idx < row.length ? row[idx] : '';
    };
    rawDate = at(c.txDateCol);
    rawTxRef = at(c.txRefCol);
    rawDebit = at(c.debitCol);
    rawCredit = at(c.creditCol);
    rawPartner = at(c.partnerCol);
    rawContent = at(c.contentCol);
    rawConfirm = at(c.confirmCol);
    rawCategory = at(c.categoryCol);
    rawNote = at(c.noteCol);
    rawDirectorParty = at(c.directorPartyCol);
    rawReserveFundCode = at(c.reserveFundCodeCol);
    rawBooking2026AN = at('AN');
    rawBooking2026AO = at('AO');
  } else if (row && typeof row === 'object') {
    rawDate = row.txDate ?? row.statementDate ?? row.bankTxDate ?? row.date ?? '';
    rawTxRef = row.txRef ?? row.bankTxRef ?? row.bankStatementCode ?? row.txCode ?? '';
    rawDebit = row.debit ?? row.debitAmount ?? row.outAmount ?? '';
    rawCredit = row.credit ?? row.creditAmount ?? row.inAmount ?? '';
    rawAmount = row.amount ?? row.amountVnd;
    rawDirection = row.direction ?? '';
    rawPartner = row.bankPayerName ?? row.partnerName ?? row.payerName ?? '';
    rawContent = row.content ?? row.description ?? '';
    rawConfirm = row.confirmedCode ?? row.confirmedOrderCode ?? row.confirmCell ?? row.orderCode ?? '';
    rawCategory = row.category ?? row.category30 ?? row.reconcileCategory30 ?? '';
    rawNote = row.note ?? '';
    rawDirectorParty = row.directorParty ?? '';
    rawReserveFundCode = row.reserveFundCode ?? '';
    rawBooking2026AN = row.AN ?? row.colAN ?? row.isPureBooking2026 ?? row.booking2026Flag ?? false;
    rawBooking2026AO = row.AO ?? row.colAO ?? row.booking2026AmountVnd ?? row.booking2026Amount ?? '';
    isExplicitDuplicate = row.isDuplicateTxRef === true || row.duplicateTxRef === true;
  }

  const errors = [];
  const reasons = [];
  const pushErr = (code, upperCode, message) => {
    if (!reasons.includes(code)) {
      reasons.push(code);
      errors.push({ code, upperCode, message });
    }
  };

  // 1. txRef
  const txRef = normalizeReconcileTxRef(rawTxRef);
  if (!txRef) {
    pushErr(RECONCILE_2027_ROW_ERROR_REASONS.MISSING_TX_REF, 'MISSING_TX_REF', 'Thiếu mã bút toán / số giao dịch sao kê.');
  }

  // 2. Date & Year 2027 guard
  const parsedDate = parseStrictReconcileBankDate(rawDate);
  if (!parsedDate.ok) {
    pushErr(RECONCILE_2027_ROW_ERROR_REASONS.INVALID_DATE, 'INVALID_TX_DATE', 'Ngày giao dịch không hợp lệ hoặc bị trống.');
  } else if (parsedDate.year !== targetYear) {
    pushErr(
      RECONCILE_2027_ROW_ERROR_REASONS.WRONG_YEAR_NOT_2027,
      'WRONG_YEAR_NOT_2027',
      `Giao dịch năm ${parsedDate.year} không thuộc kỳ đối soát ${targetYear}.`
    );
  }

  // 3. Amount & direction
  const deb = parseStrictBankAmountCell(rawDebit);
  const cred = parseStrictBankAmountCell(rawCredit);
  let direction = normalizeReconcileDirection(rawDirection);
  let amountVnd = 0;

  if (deb.invalid || cred.invalid) {
    pushErr(RECONCILE_2027_ROW_ERROR_REASONS.INVALID_AMOUNT, 'INVALID_AMOUNT', 'Số tiền giao dịch không hợp lệ.');
  } else if (deb.amount > 0 && cred.amount > 0) {
    pushErr(RECONCILE_2027_ROW_ERROR_REASONS.INVALID_AMOUNT, 'INVALID_AMOUNT', 'Dòng sao kê đồng thời có cả cột Chi và cột Thu.');
  } else if (cred.amount > 0) {
    direction = BANK_TX_DIRECTIONS.IN;
    amountVnd = cred.amount;
  } else if (deb.amount > 0) {
    direction = BANK_TX_DIRECTIONS.OUT;
    amountVnd = deb.amount;
  } else if (rawAmount !== undefined && rawAmount !== null && rawAmount !== '') {
    const amt = parseStrictBankAmountCell(rawAmount);
    if (amt.invalid || amt.amount <= 0) {
      pushErr(RECONCILE_2027_ROW_ERROR_REASONS.INVALID_AMOUNT, 'INVALID_AMOUNT', 'Số tiền giao dịch phải lớn hơn 0.');
    } else {
      amountVnd = amt.amount;
      if (!direction) direction = BANK_TX_DIRECTIONS.IN;
    }
  } else {
    pushErr(RECONCILE_2027_ROW_ERROR_REASONS.INVALID_AMOUNT, 'INVALID_AMOUNT', 'Thiếu số tiền giao dịch (<= 0).');
  }

  // 4. Duplicate txRef check
  const canonicalTxLockId = txRef ? buildCanonicalTxLockId(tabSpec.sourceGroup, txRef, dataEnv) : '';
  let isDup = isExplicitDuplicate;
  if (!isDup && txRef && options.seenTxRefs) {
    if (options.seenTxRefs instanceof Set) {
      isDup = options.seenTxRefs.has(txRef) || (canonicalTxLockId && options.seenTxRefs.has(canonicalTxLockId));
    } else if (options.seenTxRefs instanceof Map) {
      isDup = options.seenTxRefs.has(txRef) || (canonicalTxLockId && options.seenTxRefs.has(canonicalTxLockId));
    } else if (Array.isArray(options.seenTxRefs)) {
      const normalizedList = options.seenTxRefs.map((x) => normalizeReconcileTxRef(x));
      isDup = normalizedList.includes(txRef);
    }
  }
  if (isDup) {
    pushErr(RECONCILE_2027_ROW_ERROR_REASONS.DUPLICATE_TX_REF, 'DUPLICATE_TX_REF', `Trùng mã bút toán sao kê (${txRef}).`);
  }

  // 5. Missing confirmed code check (distinguishes valid 2027 IN rows eligible for PTC from hard errors)
  const confirmedCode = sanitizeOpsText(rawConfirm, 200);
  const categoryText = sanitizeOpsText(rawCategory, 120);
  const normalizedCategory = categoryText ? normalizeReconcile2027Category(categoryText) : null;
  const b26Check = evaluateBooking2026RowClassification({
    txAmountVnd: amountVnd,
    rawAnCell: rawBooking2026AN,
    rawAoCell: rawBooking2026AO,
    reserveFundCode: rawReserveFundCode,
    categoryId: normalizedCategory ? normalizedCategory.id : categoryText
  });
  if (!b26Check.ok) {
    pushErr(b26Check.errorCode.toLowerCase(), b26Check.errorCode, b26Check.message);
  }
  const hasConfirmedCode = Boolean(confirmedCode);
  const hasValidNonOrderCategory = Boolean(normalizedCategory);
  if (!b26Check.isPureBooking2026 && !hasConfirmedCode && (options.requireCode === true || (!hasValidNonOrderCategory && options.allowEmptyCodeAsPtc !== true))) {
    pushErr(
      RECONCILE_2027_ROW_ERROR_REASONS.MISSING_CODE,
      'MISSING_CODE',
      'Chưa có mã đơn xác nhận (cột L/W) hoặc mục thu/chi.'
    );
  }

  const hardErrors = reasons.filter((r) => r !== RECONCILE_2027_ROW_ERROR_REASONS.MISSING_CODE);
  const canAutoCreatePtc = hardErrors.length === 0
    && !b26Check.isPureBooking2026
    && direction === BANK_TX_DIRECTIONS.IN
    && !hasConfirmedCode
    && !hasValidNonOrderCategory;

  const ok = reasons.length === 0;
  const rowColorState = hardErrors.length > 0 ? 'red' : (b26Check.isPureBooking2026 ? 'booking_2026' : (ok ? 'white' : 'pending_ptc'));

  return {
    ok,
    dropped: false,
    reasons,
    errorCodes: reasons,
    errors,
    primaryError: reasons[0] || '',
    hardErrors,
    canAutoCreatePtc,
    rowColorState,
    sourceTab: tabSpec.sheetTab,
    sourceGroup: tabSpec.sourceGroup,
    txRef,
    canonicalTxLockId,
    txDate: parsedDate.ok ? parsedDate.iso : '',
    direction,
    amountVnd,
    bankPayerName: sanitizeOpsText(rawPartner, 160),
    content: sanitizeOpsText(rawContent, 500),
    confirmedCode,
    category: normalizedCategory ? normalizedCategory.label : categoryText,
    categoryId: normalizedCategory ? normalizedCategory.id : '',
    note: sanitizeOpsText(rawNote, 300),
    directorParty: sanitizeOpsText(rawDirectorParty, 120),
    reserveFundCode: sanitizeOpsText(rawReserveFundCode, 48),
    booking2026Classification: b26Check.classification,
    isBooking2026: b26Check.isBooking2026,
    isPureBooking2026: b26Check.isPureBooking2026,
    isMixedBooking2026: b26Check.isMixedBooking2026,
    booking2026AmountVnd: b26Check.booking2026AmountVnd,
    allocatable2027Vnd: b26Check.allocatable2027Vnd
  };
}

/**
 * M13 — CEO Debt 2-way helpers (`CNGD-2027-001`, immutable code, strictly scoped opening-balance guard).
 * Opening balance lock applies ONLY to CEO Debt writes — NEVER blocks other finance operations!
 */
export const CEO_DEBT_DIRECTIONS = Object.freeze({
  COMPANY_BORROWS_CEO: 'COMPANY_BORROWS_CEO', // Phải trả GĐ (Công ty vay / nợ GĐ)
  CEO_BORROWS_COMPANY: 'CEO_BORROWS_COMPANY'  // Phải thu GĐ (GĐ vay / tạm ứng công ty)
});

export function formatCeoDebtCode(seq, year = 2027) {
  const n = Math.floor(Number(seq));
  if (!Number.isFinite(n) || n < 1) return '';
  const yNum = Math.floor(Number(year) || 2027);
  const safeYear = (yNum >= 2020 && yNum <= 2100) ? yNum : 2027;
  return `CNGD-${safeYear}-${String(n).padStart(3, '0')}`;
}

export function isInvalidPlaceholderDate(raw) {
  if (raw === null || raw === undefined || raw === '') return true;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0 || raw > 200000) return true;
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(raw) * 86400000);
    const y = d.getUTCFullYear();
    return y <= 2001 || y > 2100;
  }
  const s = String(raw).trim();
  if (!s) return true;
  const isoM = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (isoM) {
    const y = Number(isoM[1]);
    const m = Number(isoM[2]);
    const d = Number(isoM[3]);
    if (y <= 2001 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return true;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d;
  }
  const vnM = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(s);
  if (vnM) {
    const d = Number(vnM[1]);
    const m = Number(vnM[2]);
    const y = Number(vnM[3]);
    if (y <= 2001 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return true;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d;
  }
  return true;
}

function normalizeCeoDebtDirectionToken(raw) {
  const f = normalizeAsciiLookupKey(raw).replace(/\s+/g, '_');
  if (
    f === 'ceo_borrows_company'
    || f === 'phai_thu'
    || f === 'receivable'
    || f === 'gd_no_cty'
    || f === 'giam_doc_no_cong_ty'
    || f === 'company_lends_ceo'
  ) {
    return {
      debtDirection: CEO_DEBT_DIRECTIONS.CEO_BORROWS_COMPANY,
      side: 'PHAI_THU',
      sideLabel: 'Phải thu Giám đốc'
    };
  }
  return {
    debtDirection: CEO_DEBT_DIRECTIONS.COMPANY_BORROWS_CEO,
    side: 'PHAI_TRA',
    sideLabel: 'Phải trả Giám đốc'
  };
}

export function normalizeCeoDebtAgreement(raw = {}, opts = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const year = Math.floor(Number(src.year || opts.year || 2027));
  const safeYear = (year >= 2020 && year <= 2100) ? year : 2027;
  const existingCode = String(src.agreementCode || src.code || src.ceoDebtCode || '').trim().toUpperCase();
  const hasCanonicalCode = /^CNGD-\d{4}-\d{3,}$/.test(existingCode);
  const agreementCode = hasCanonicalCode
    ? existingCode
    : (Number(src.seq ?? opts.seq) >= 1 ? formatCeoDebtCode(src.seq ?? opts.seq, safeYear) : '');

  const dirInfo = normalizeCeoDebtDirectionToken(src.debtDirection ?? src.side ?? src.directionType ?? 'PHAI_TRA');
  const rawStart = parseSingleDateTokenToVnIso(src.startDate || src.agreementDate || src.txDate || '');
  const rawDue = parseSingleDateTokenToVnIso(src.dueDate || src.maturityDate || '');
  const startDate = rawStart && !isInvalidPlaceholderDate(rawStart) ? rawStart : '';
  const dueDate = rawDue && !isInvalidPlaceholderDate(rawDue) ? rawDue : '';

  const principalVnd = Math.max(0, Math.round(Number(src.principalVnd ?? src.principal ?? src.amountVnd ?? src.amount) || 0));
  const interestVnd = Math.max(0, Math.round(Number(src.interestVnd ?? src.interest) || 0));
  const rawRate = Number(src.interestRatePct ?? src.interestRate ?? 0);
  const interestRatePct = Number.isFinite(rawRate) && rawRate >= 0 ? Math.min(100, rawRate) : 0;

  const statusLower = String(src.status || 'active').trim().toLowerCase();
  const status = ['active', 'settled', 'cancelled'].includes(statusLower) ? statusLower : 'active';

  return {
    agreementCode,
    year: safeYear,
    directorParty: sanitizeOpsText(src.directorParty || src.party || src.partyName || '', 120),
    debtDirection: dirInfo.debtDirection,
    side: dirInfo.side,
    sideLabel: dirInfo.sideLabel,
    principalVnd,
    interestVnd,
    interestRatePct,
    interestSeparated: true,
    immutableCode: true,
    startDate,
    dueDate,
    status,
    note: sanitizeOpsText(src.note || src.reason || '', 500)
  };
}

export function isCeoDebtOpeningVerified(metaOrConfig = null) {
  if (!metaOrConfig || typeof metaOrConfig !== 'object') return false;
  const meta = (metaOrConfig.directorDebtMeta && typeof metaOrConfig.directorDebtMeta === 'object')
    ? metaOrConfig.directorDebtMeta
    : ((metaOrConfig.ceoDebtMeta && typeof metaOrConfig.ceoDebtMeta === 'object')
      ? metaOrConfig.ceoDebtMeta
      : metaOrConfig);
  const statusUpper = String(meta.openingBalanceStatus || meta.status || '').trim().toUpperCase();
  if (statusUpper === OPENING_BALANCE_STATUSES.VERIFIED) return true;
  if (statusUpper === OPENING_BALANCE_STATUSES.PENDING_VERIFICATION || statusUpper === 'UNVERIFIED' || statusUpper === 'DRAFT') {
    return false;
  }
  return meta.openingVerified === true || meta.isOpeningVerified === true;
}

/**
 * Guard for CEO Debt mutations (M13).
 * STRICT SCOPE: applies ONLY to CEO Debt (`scope: 'ceo_debt_only'`, `blocksOtherFinanceOps: false`).
 * - RBAC: Founder or General Accountant (NV005) only; all other roles -> 403.
 * - Opening Balance Lock: returns 423 ONLY when `!isCeoDebtOpeningVerified(openingMeta)` and not setting/verifying opening balance.
 */
export function canMutateCeoDebt(actor = null, openingMeta = null, opts = {}) {
  const options = opts && typeof opts === 'object' ? opts : {};
  const isFounder = Boolean(
    actor && typeof actor === 'object' && (
      actor.isSuperAdmin === true
      || actor.isFounder === true
      || actor.isFounderViewer === true
      || ['super_admin', 'founder'].includes(String(actor.staffRole || actor.role || '').trim().toLowerCase())
    )
  );
  const subrole = resolveAccountingSubrole(actor);
  const isGeneralAcc = subrole === ACCOUNTING_SUBROLES.GENERAL;

  if (!isFounder && !isGeneralAcc) {
    return {
      ok: false,
      allowed: false,
      status: 403,
      errorCode: 'CEO_DEBT_FORBIDDEN',
      scope: 'ceo_debt_only',
      blocksOtherFinanceOps: false,
      openingVerified: isCeoDebtOpeningVerified(openingMeta),
      message: 'Chỉ Founder hoặc Kế toán tổng hợp (NV005) mới có quyền thao tác Công nợ Giám đốc.'
    };
  }

  const actionLower = String(options.action || '').trim().toLowerCase();
  const isOpeningSetup = options.isOpeningSetup === true
    || actionLower === 'set_opening_balance'
    || actionLower === 'verify_opening_balance'
    || actionLower === 'set_director_opening_balance';

  const openingVerified = isCeoDebtOpeningVerified(openingMeta);
  if (!isOpeningSetup && !openingVerified) {
    return {
      ok: false,
      allowed: false,
      status: 423,
      errorCode: 'CEO_DEBT_OPENING_UNVERIFIED',
      scope: 'ceo_debt_only',
      blocksOtherFinanceOps: false,
      openingVerified: false,
      message: 'Chưa xác minh số dư đầu kỳ Công nợ Giám đốc 01/01/2027 — chỉ tạm khóa ghi Công nợ Giám đốc, không chặn các nghiệp vụ thu/chi khác.'
    };
  }

  return {
    ok: true,
    allowed: true,
    status: 200,
    errorCode: '',
    scope: 'ceo_debt_only',
    blocksOtherFinanceOps: false,
    openingVerified,
    message: ''
  };
}

/**
 * M17 — Extract 4 independent reporting date axes for an order:
 *   1. bookingDate  (Ngày tạo / chốt đơn)
 *   2. checkInDate  (Ngày check-in / bắt đầu dịch vụ)
 *   3. checkOutDate (Ngày check-out / hoàn thành dịch vụ — strictly guards placeholder year <= 2001!)
 *   4. cashDate     (Ngày dòng tiền sao kê thực tế — NEVER falls back to booking/check-in!)
 */
export function extractOrderFourDateAxes(order = {}, opts = {}) {
  const o = order && typeof order === 'object' ? order : {};
  const options = opts && typeof opts === 'object' ? opts : {};

  const pickSafeDate = (candidates = []) => {
    for (const c of candidates) {
      if (c === null || c === undefined || c === '') continue;
      const iso = parseSingleDateTokenToVnIso(c);
      if (iso && !isInvalidPlaceholderDate(iso)) return iso;
    }
    return '';
  };

  const bookingDate = pickSafeDate([o.bookedDate, o.bookingDate, o.bookedAt, o.createdAt]);
  const checkInDate = pickSafeDate([o.checkIn, o.serviceStartDate]);

  const rawCheckOutVal = o.checkOut ?? o.serviceEndDate ?? '';
  const rawCheckOutIso = parseSingleDateTokenToVnIso(rawCheckOutVal);
  const hasInvalidCheckOutPlaceholder = Boolean(
    String(rawCheckOutVal || '').trim() && (isInvalidPlaceholderDate(rawCheckOutVal) || (rawCheckOutIso && isInvalidPlaceholderDate(rawCheckOutIso)))
  );
  const checkOutDate = (!hasInvalidCheckOutPlaceholder && rawCheckOutIso) ? rawCheckOutIso : '';

  const cashDate = pickSafeDate([
    options.statementDate,
    resolveStatementTxDateIso(o),
    o.lastReceiptDate,
    o.fullPaymentConfirmedAt
  ]);

  return {
    bookingDate,
    checkInDate,
    checkOutDate,
    cashDate,
    bookingYm: bookingDate ? bookingDate.slice(0, 7) : '',
    checkInYm: checkInDate ? checkInDate.slice(0, 7) : '',
    checkOutYm: checkOutDate ? checkOutDate.slice(0, 7) : '',
    cashYm: cashDate ? cashDate.slice(0, 7) : '',
    hasInvalidCheckOutPlaceholder,
    rawCheckOutInvalid: hasInvalidCheckOutPlaceholder ? sanitizeOpsText(rawCheckOutVal, 40) : ''
  };
}

/**
 * M16 & M17 — 3-Layer Reserve Fund Accounting & Non-Double-Deduction Helper:
 *   - Planned P&L (`Dự kiến`): deducts `RF_plan` (`plannedReserveVnd` from `_QUY_DP_PHAN_BO_2027`).
 *   - Actual P&L (`Thực tế`): deducts `RF_actual` (`actualReserveOutVnd - actualReserveInVnd`) ONCE.
 *   - Cashflow: when `cashflowAlreadyIncludesReserveActual === true`, adds 0 extra deduction (0% double-deduction!).
 *   - Year-end variance: `plannedReserveVnd - actualReserveNetVnd` shown cleanly at T12 settlement.
 *   - Lan Anh 1% bonus: computed strictly on `VII. Lỗ/Lãi công ty Thực tế` (`actualNetProfitVnd`), 0% double-deduction!
 */
export function computeReserveFund3LayerAccounting({
  plannedReserveVnd = 0,
  actualReserveOutVnd = 0,
  actualReserveInVnd = 0,
  operatingProfitBeforeReservePlannedVnd = 0,
  operatingProfitBeforeReserveActualVnd = 0,
  cashflowAlreadyIncludesReserveActual = true,
  lanAnhRatePct = 1
} = {}) {
  const rfPlan = Math.max(0, Math.round(Number(plannedReserveVnd) || 0));
  const rfActualOut = Math.max(0, Math.round(Number(actualReserveOutVnd) || 0));
  const rfActualIn = Math.max(0, Math.round(Number(actualReserveInVnd) || 0));
  const rfActualNet = rfActualOut - rfActualIn;

  const opPlanned = Math.round(Number(operatingProfitBeforeReservePlannedVnd) || 0);
  const opActual = Math.round(Number(operatingProfitBeforeReserveActualVnd) || 0);

  const plannedNetProfitVnd = opPlanned - rfPlan;
  const actualNetProfitVnd = opActual - rfActualNet;
  const additionalCashflowReserveDeltaVnd = cashflowAlreadyIncludesReserveActual ? 0 : -rfActualNet;
  const yearEndReserveVarianceVnd = rfPlan - rfActualNet;

  const rate = Number.isFinite(Number(lanAnhRatePct)) ? Math.max(0, Number(lanAnhRatePct)) : 1;
  const lanAnhBonusBaseVnd = Math.max(0, actualNetProfitVnd);
  const lanAnhBonusVnd = Math.round((lanAnhBonusBaseVnd * rate) / 100);

  return {
    plannedReserveVnd: rfPlan,
    actualReserveOutVnd: rfActualOut,
    actualReserveInVnd: rfActualIn,
    actualReserveNetVnd: rfActualNet,
    plannedNetProfitVnd,
    actualNetProfitVnd,
    cashflowAlreadyIncludesReserveActual: Boolean(cashflowAlreadyIncludesReserveActual),
    additionalCashflowReserveDeltaVnd,
    yearEndReserveVarianceVnd,
    lanAnhRatePct: rate,
    lanAnhBonusBaseVnd,
    lanAnhBonusVnd,
    doubleDeductionPrevented: true
  };
}

/**
 * M17 — Algebraic identity verifier for Group V order counters across Month / Quarter / Year:
 *   V6 = V3 - V4
 *   V7 = V3 - V4 - V5
 *   V8 = V9 + V10
 */
export function reconcileReportV5OrderCounters({
  v3 = 0,
  v4 = 0,
  v5 = 0,
  v9 = 0,
  v10 = 0
} = {}) {
  const nV3 = Math.max(0, Math.round(Number(v3) || 0));
  const nV4 = Math.max(0, Math.round(Number(v4) || 0));
  const nV5 = Math.max(0, Math.round(Number(v5) || 0));
  const nV9 = Math.max(0, Math.round(Number(v9) || 0));
  const nV10 = Math.max(0, Math.round(Number(v10) || 0));
  const v6 = nV3 - nV4;
  const v7 = nV3 - nV4 - nV5;
  const v8 = nV9 + nV10;
  return {
    v3: nV3,
    v4: nV4,
    v5: nV5,
    v6,
    v7,
    v8,
    v9: nV9,
    v10: nV10,
    identitiesHold: (v6 === nV3 - nV4) && (v7 === nV3 - nV4 - nV5) && (v8 === nV9 + nV10)
  };
}
