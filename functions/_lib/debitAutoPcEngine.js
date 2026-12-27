/**
 * Times Travel CTV v6.11.11 (Thẻ 29 Đợt 1 — #6)
 * Pure 0-Token Bank Debit Statement -> Auto Payment Voucher (PC) Engine
 * File: functions/_lib/debitAutoPcEngine.js
 *
 * Design guarantees:
 * - Strictly separates 4 canonical real bank/cash sources (TK Công ty | TK PL | TK NTS | Nguồn khác)
 *   from Bù trừ Quỹ/NCC (SUPPLIER_FUND_OFFSET), which is an accounting offset operation, NOT a bank account.
 * - Deterministic idempotency key: `txalloc_out_{env}_{txKey}_{orderCode}` ensures each bank debit
 *   statement row generates at most 1 PC and increments order `actualPaid` exactly once.
 * - Unmatched rows (missing/ambiguous order code, invalid/offset source, amount <= 0, order not found/
 *   cancelled/locked, or allocAmount > remainingPayable) stay in `Chờ đối soát` (RCQ) and NEVER
 *   auto-create PC or mutate order `actualPaid`.
 * - Recomputes FIFO `paymentSchedules` statuses and derives `nextPaymentDueDate` (encoded into protected
 *   14B `pd` field in `ops_order_index`).
 */
import {
  OPS_ITEM_STATUSES,
  cleanOpsDocId,
  sanitizeOpsText,
  computeNextPaymentDueDate
} from './opsSchema.js';
import {
  ACCOUNT_GROUPS,
  ACCOUNT_GROUP_BITS,
  ACCOUNTING_IMPACTS,
  BANK_TX_DIRECTIONS,
  BUSINESS_CATEGORIES,
  OUTSIDE_PC_DISBURSEMENT_STATUSES,
  OUTSIDE_VOUCHER_STATUS_LABELS,
  VOUCHER_SCOPES,
  VOUCHER_TYPES
} from './opsFinanceSchema.js';

export const DEBIT_AUTO_PC_REAL_SOURCES_4 = Object.freeze([
  Object.freeze({ id: 'COMPANY_BANK', label: 'TK Công ty', legacyGroup: ACCOUNT_GROUPS.COMPANY, bit: ACCOUNT_GROUP_BITS.COMPANY_ACCOUNT }),
  Object.freeze({ id: 'PL_ACCOUNT', label: 'TK PL', legacyGroup: ACCOUNT_GROUPS.PERSONAL, bit: ACCOUNT_GROUP_BITS.PERSONAL_ACCOUNT }),
  Object.freeze({ id: 'NTS_ACCOUNT', label: 'TK NTS', legacyGroup: ACCOUNT_GROUPS.PERSONAL, bit: ACCOUNT_GROUP_BITS.PERSONAL_ACCOUNT }),
  Object.freeze({ id: 'OTHER_SOURCE', label: 'Nguồn khác', legacyGroup: ACCOUNT_GROUPS.CASH, bit: ACCOUNT_GROUP_BITS.CASH })
]);

export const DEBIT_AUTO_PC_OFFSET_OPERATION = Object.freeze({
  id: 'SUPPLIER_FUND_OFFSET',
  label: 'Bù trừ Quỹ/Công nợ NCC',
  isBankAccount: false
});

const REAL_SOURCE_MAP = new Map(DEBIT_AUTO_PC_REAL_SOURCES_4.map((s) => [s.id, s]));

function normalizeAsciiToken(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Normalize & validate bank statement money source against the 4 canonical real sources.
 * Rejects SUPPLIER_FUND_OFFSET (offset operation, NOT a bank account).
 */
export function normalizeDebitBankSource(rawSource = '', { strict = false } = {}) {
  const token = normalizeAsciiToken(rawSource);
  if (!token) {
    if (strict) {
      return { ok: false, reason: 'MISSING_BANK_SOURCE', fundAccountGroup: '', accountGroup: '', bit: 0 };
    }
    const def = REAL_SOURCE_MAP.get('COMPANY_BANK');
    return { ok: true, reason: '', fundAccountGroup: def.id, accountGroup: def.id, bit: def.bit, label: def.label };
  }
  if (
    token === 'SUPPLIER_FUND_OFFSET'
    || token === 'BU_TRU_QUY'
    || token === 'BU_TRU_CONG_NO_QUY'
    || token === 'BU_TRU_NCC'
    || token === 'BU_TRU_QUY_NCC'
    || token === 'OFFSET'
  ) {
    return {
      ok: false,
      reason: 'OFFSET_NOT_BANK_SOURCE',
      fundAccountGroup: DEBIT_AUTO_PC_OFFSET_OPERATION.id,
      accountGroup: ACCOUNT_GROUPS.SUPPLIER_FUND_OFFSET,
      bit: 0
    };
  }
  if (
    token === 'COMPANY_BANK'
    || token === 'COMPANY_ACCOUNT'
    || token === 'COMPANY'
    || token === 'TK_CONG_TY'
    || token === 'CONG_TY'
  ) {
    const s = REAL_SOURCE_MAP.get('COMPANY_BANK');
    return { ok: true, reason: '', fundAccountGroup: s.id, accountGroup: s.id, bit: s.bit, label: s.label };
  }
  if (
    token === 'PL_ACCOUNT'
    || token === 'PL_BANK'
    || token === 'PL'
    || token === 'TK_PL'
    || token === 'PHUONG_LINH'
    || token === 'PERSONAL_ACCOUNT'
    || token === 'PERSONAL'
    || token === 'TK_CA_NHAN'
  ) {
    const s = REAL_SOURCE_MAP.get('PL_ACCOUNT');
    return { ok: true, reason: '', fundAccountGroup: s.id, accountGroup: s.id, bit: s.bit, label: s.label };
  }
  if (
    token === 'NTS_ACCOUNT'
    || token === 'NTS_BANK'
    || token === 'NTS'
    || token === 'TK_NTS'
  ) {
    const s = REAL_SOURCE_MAP.get('NTS_ACCOUNT');
    return { ok: true, reason: '', fundAccountGroup: s.id, accountGroup: s.id, bit: s.bit, label: s.label };
  }
  if (
    token === 'OTHER_SOURCE'
    || token === 'OTHER_BANK'
    || token === 'OTHER'
    || token === 'NGUON_KHAC'
    || token === 'CASH'
    || token === 'TIEN_MAT'
  ) {
    const s = REAL_SOURCE_MAP.get('OTHER_SOURCE');
    return { ok: true, reason: '', fundAccountGroup: s.id, accountGroup: s.id, bit: s.bit, label: s.label };
  }
  return { ok: false, reason: 'INVALID_BANK_SOURCE', fundAccountGroup: '', accountGroup: '', bit: 0 };
}

/**
 * Deterministic idempotency key for bank debit statement -> auto PC allocation:
 * `txalloc_out_{env}_{txKey}_{orderCode}`
 */
export function buildDebitTxAllocOutIdemKey(dataEnv = 'pilot', txKey = '', orderCode = '') {
  const cleanEnv = String(dataEnv || 'pilot').trim().toLowerCase() === 'live' ? 'live' : 'pilot';
  const cleanTx = cleanOpsDocId(String(txKey || '').trim().toUpperCase(), 56);
  const cleanOrd = cleanOpsDocId(String(orderCode || '').trim().toUpperCase(), 32);
  if (!cleanTx || !cleanOrd) return '';
  return cleanOpsDocId(`txalloc_out_${cleanEnv}_${cleanTx}_${cleanOrd}`, 120);
}

/**
 * Pure FIFO waterfall over order `paymentSchedules[]` after an actualPaid increase.
 * Recomputes per-installment paidAmountVnd/status and derives `nextPaymentDueDate` (encoded to `pd` in index).
 */
export function recomputeOrderPaymentSchedulesFifo(order = {}, nextActualPaidVnd = null) {
  const ord = order && typeof order === 'object' ? order : {};
  const totalPayable = Math.max(0, Math.round(Number(ord.totalPayable ?? ord.totalNet) || 0));
  const actualPaid = nextActualPaidVnd !== null && nextActualPaidVnd !== undefined
    ? Math.max(0, Math.round(Number(nextActualPaidVnd) || 0))
    : Math.max(0, Math.round(Number(ord.actualPaid) || 0));
  const creditOffset = Math.max(
    0,
    Math.round(Number(ord.supplierCreditOffsetApprovedVnd ?? ord.supplierCreditOffsetVnd ?? ord.creditOffsetVnd) || 0)
  );
  const coveredPaid = actualPaid + creditOffset;
  const remainingPayable = Math.max(0, totalPayable - coveredPaid);

  const rawSchedules = Array.isArray(ord.paymentSchedules) ? ord.paymentSchedules : [];
  if (!rawSchedules.length) {
    const nextDue = computeNextPaymentDueDate({
      ...ord,
      totalPayable,
      actualPaid,
      supplierCreditOffsetApprovedVnd: creditOffset
    });
    return {
      paymentSchedules: rawSchedules,
      nextPaymentDueDate: nextDue,
      actualPaid,
      remainingPayable,
      coveredPaid
    };
  }

  // Sort indices chronologically by dueDate while preserving non-active entries cleanly
  const indexed = rawSchedules.map((item, idx) => ({ item: item && typeof item === 'object' ? { ...item } : null, idx }));
  const activeSortable = indexed
    .filter(({ item }) => {
      if (!item) return false;
      const st = String(item.status || '').trim().toLowerCase();
      return st !== 'cancelled' && st !== 'voided';
    })
    .sort((a, b) => {
      const da = String(a.item.dueDate || a.item.date || '').slice(0, 10);
      const db = String(b.item.dueDate || b.item.date || '').slice(0, 10);
      return da.localeCompare(db) || (a.idx - b.idx);
    });

  let pool = coveredPaid;
  for (const entry of activeSortable) {
    const s = entry.item;
    const amt = Math.max(0, Math.round(Number(s.amountVnd ?? s.amount) || 0));
    if (amt <= 0) {
      if (totalPayable > 0 && remainingPayable === 0) {
        s.status = 'paid';
      }
      continue;
    }
    const paidForInstallment = Math.min(amt, Math.max(0, pool));
    pool = Math.max(0, pool - paidForInstallment);
    s.paidAmountVnd = paidForInstallment;
    s.remainingAmountVnd = Math.max(0, amt - paidForInstallment);
    if (paidForInstallment >= amt) {
      s.status = 'paid';
    } else if (paidForInstallment > 0) {
      s.status = 'partial';
    } else {
      s.status = 'pending';
    }
  }

  const updatedSchedules = indexed.map(({ item }) => item).filter(Boolean);
  const nextDue = computeNextPaymentDueDate({
    ...ord,
    totalPayable,
    actualPaid,
    supplierCreditOffsetApprovedVnd: creditOffset,
    paymentSchedules: updatedSchedules
  });

  return {
    paymentSchedules: updatedSchedules,
    nextPaymentDueDate: nextDue,
    actualPaid,
    remainingPayable,
    coveredPaid
  };
}

/**
 * Evaluate a single bank debit (OUT) row before Pass-2 transaction commit.
 * Strict fail-closed: any mismatch keeps the row in `Chờ đối soát` (RCQ) with 0 PC & 0 actualPaid mutation.
 */
export function evaluateDebitStatementRowForAutoPc(
  row = {},
  orderMap = new Map(),
  claimedIdemKeys = new Set(),
  { dataEnv = 'pilot', strictSource = false, requirePositivePayable = true } = {}
) {
  const dir = String(row?.direction || 'OUT').trim().toUpperCase();
  if (dir !== BANK_TX_DIRECTIONS.OUT && dir !== 'DEBIT' && dir !== 'CHI') {
    return { matched: false, holdInReviewQueue: true, reviewReason: 'INVALID_DIRECTION', statusLabel: 'Chờ đối soát' };
  }

  const amount = Math.round(Math.abs(Number(row?.amount) || 0));
  if (!Number.isFinite(amount) || amount <= 0) {
    return { matched: false, holdInReviewQueue: true, reviewReason: 'INVALID_AMOUNT', statusLabel: 'Chờ đối soát' };
  }

  const srcCheck = normalizeDebitBankSource(row?.fundAccountGroup || row?.accountGroup || '', { strict: strictSource });
  if (!srcCheck.ok) {
    return {
      matched: false,
      holdInReviewQueue: true,
      reviewReason: srcCheck.reason || 'INVALID_BANK_SOURCE',
      statusLabel: 'Chờ đối soát'
    };
  }

  if (row?.ambiguousOrderCode === true || (Array.isArray(row?.candidateCodes) && row.candidateCodes.length > 1)) {
    return { matched: false, holdInReviewQueue: true, reviewReason: 'AMBIGUOUS_ORDER_CODE', statusLabel: 'Chờ đối soát' };
  }

  const orderCode = cleanOpsDocId(String(row?.cleanOrderCode || row?.orderCode || '').trim().toUpperCase(), 48);
  if (!orderCode) {
    return {
      matched: false,
      holdInReviewQueue: !row?.statusColumnLabel,
      reviewReason: row?.statusColumnLabel ? '' : 'MISSING_ORDER_CODE',
      statusLabel: row?.statusColumnLabel ? 'Sổ quỹ' : 'Chờ đối soát'
    };
  }

  const ord = orderMap instanceof Map ? orderMap.get(orderCode) : null;
  if (!ord || ord.isDeleted === true || ord.status === 'deleted') {
    return { matched: false, holdInReviewQueue: true, reviewReason: 'ORDER_NOT_FOUND', statusLabel: 'Chờ đối soát' };
  }
  if (ord.status === OPS_ITEM_STATUSES.CANCELLED) {
    return { matched: false, holdInReviewQueue: true, reviewReason: 'ORDER_NOT_ELIGIBLE', statusLabel: 'Chờ đối soát' };
  }
  const targetEnv = String(dataEnv || 'pilot').trim().toLowerCase() === 'live' ? 'live' : 'pilot';
  if ((ord.dataEnv === 'live' ? 'live' : 'pilot') !== targetEnv) {
    return { matched: false, holdInReviewQueue: true, reviewReason: 'DATA_ENV_MISMATCH', statusLabel: 'Chờ đối soát' };
  }
  if (ord.isLocked === true) {
    return { matched: false, holdInReviewQueue: true, reviewReason: 'ORDER_LOCKED', statusLabel: 'Chờ đối soát' };
  }

  const txKey = String(row?.txKey || row?.bankTxRef || row?.txRef || '').trim();
  const txAllocOutKey = buildDebitTxAllocOutIdemKey(targetEnv, txKey, ord.orderCode || orderCode);
  if (txAllocOutKey && claimedIdemKeys && claimedIdemKeys.has(txAllocOutKey)) {
    return {
      matched: false,
      holdInReviewQueue: false,
      idempotentSkip: true,
      reviewReason: 'DUPLICATE_TX_OUT_ALLOCATION',
      txAllocOutKey,
      statusLabel: 'Đã đối soát (trùng khóa)'
    };
  }

  const totalPayable = Math.max(0, Math.round(Number(ord.totalPayable ?? ord.totalNet) || 0));
  const actualPaidBefore = Math.max(0, Math.round(Number(ord.actualPaid) || 0));
  const creditOffset = Math.max(
    0,
    Math.round(Number(ord.supplierCreditOffsetApprovedVnd ?? ord.supplierCreditOffsetVnd ?? ord.creditOffsetVnd) || 0)
  );
  const remainingPayableBefore = Math.max(0, totalPayable - actualPaidBefore - creditOffset);

  if (requirePositivePayable && totalPayable <= 0) {
    return {
      matched: false,
      holdInReviewQueue: true,
      reviewReason: 'NO_PAYABLE_CONFIGURED',
      statusLabel: 'Chờ đối soát'
    };
  }
  if (totalPayable > 0 && amount > remainingPayableBefore) {
    return {
      matched: false,
      holdInReviewQueue: true,
      reviewReason: 'EXCEEDS_REMAINING_PAYABLE',
      statusLabel: 'Chờ đối soát',
      remainingPayableBefore,
      requestedAmount: amount
    };
  }

  const actualPaidAfter = actualPaidBefore + amount;
  const remainingPayableAfter = Math.max(0, totalPayable - actualPaidAfter - creditOffset);

  return {
    matched: true,
    holdInReviewQueue: false,
    reviewReason: '',
    statusLabel: 'Đã tự xuất PC',
    orderCode: ord.orderCode || orderCode,
    amount,
    txAllocOutKey,
    fundAccountGroup: srcCheck.fundAccountGroup,
    accountGroup: srcCheck.accountGroup,
    accountGroupBit: srcCheck.bit,
    sourceLabel: srcCheck.label,
    totalPayable,
    actualPaidBefore,
    actualPaidAfter,
    remainingPayableBefore,
    remainingPayableAfter
  };
}

/**
 * Build the official PC voucher document emitted automatically from a verified bank debit (OUT) row.
 */
export function buildAutoPcVoucherDoc({
  pcNo,
  gdCode,
  txKey,
  dataEnv = 'pilot',
  order = {},
  row = {},
  evalResult = {},
  actor = {},
  nowIso = new Date().toISOString()
} = {}) {
  const targetEnv = String(dataEnv || 'pilot').trim().toLowerCase() === 'live' ? 'live' : 'pilot';
  const orderCode = String(order.orderCode || evalResult.orderCode || '').trim().toUpperCase();
  const amount = Math.max(0, Math.round(Number(evalResult.amount ?? row.amount) || 0));
  const rawTxDate = String(row.txDate || '').trim().slice(0, 10);
  const statementDate = /^\d{4}-\d{2}-\d{2}$/.test(rawTxDate) ? rawTxDate : nowIso.slice(0, 10);
  const receiverName = sanitizeOpsText(
    row.receiverName || row.supplierName || order.primarySupplierName || order.primaryServiceName || 'Nhà cung cấp',
    160
  );
  const fundAccountGroup = evalResult.fundAccountGroup || row.fundAccountGroup || 'COMPANY_BANK';

  return {
    voucherNo: pcNo,
    voucherType: VOUCHER_TYPES.PAYMENT,
    voucherScope: VOUCHER_SCOPES.ORDER_PAYMENT,
    businessCategory: BUSINESS_CATEGORIES.ORDER_SUPPLIER_PAYMENT,
    accountGroup: evalResult.accountGroup || fundAccountGroup,
    fundAccountGroup,
    accountingImpact: ACCOUNTING_IMPACTS.CASH_ONLY,
    dataEnv: targetEnv,
    orderCode,
    orderGuestRepName: sanitizeOpsText(order.guestRepName || '', 120),
    salesEmail: String(order.salesEmail || '').trim().toLowerCase(),
    branch: sanitizeOpsText(order.branch || actor.branch || '', 60),
    fundLabel: sanitizeOpsText(row.statusColumnLabel || '', 120),
    supplierCode: cleanOpsDocId(row.supplierCode || order.primarySupplierCode || '', 24).toUpperCase(),
    bankTxId: gdCode,
    linkedBankTxId: gdCode,
    bankTxKey: String(txKey || row.txKey || '').trim(),
    bankTxRef: sanitizeOpsText(row.bankTxRef || row.txRef || '', 120),
    txAllocOutKey: evalResult.txAllocOutKey || '',
    orderTotalPayableAtIssue: Math.max(0, Math.round(Number(evalResult.totalPayable ?? order.totalPayable) || 0)),
    actualPaidBefore: Math.max(0, Math.round(Number(evalResult.actualPaidBefore) || 0)),
    actualPaidAfter: Math.max(0, Math.round(Number(evalResult.actualPaidAfter) || 0)),
    remainingPayableAfter: Math.max(0, Math.round(Number(evalResult.remainingPayableAfter) || 0)),
    amount,
    signedAmount: -amount,
    partyName: receiverName,
    payerName: '',
    receiverName,
    reason: sanitizeOpsText(row.reason || `Chi thanh toán NCC cho đơn hàng ${orderCode}`, 240),
    paymentMethod: 'bank_transfer',
    bankAccount: sanitizeOpsText(row.bankAccount || '', 160),
    voucherDate: statementDate,
    txDate: statementDate,
    statementDate,
    statementDateLabel: statementDate,
    disbursementStatus: OUTSIDE_PC_DISBURSEMENT_STATUSES.MATCHED_PAID,
    disbursementStatusLabel: OUTSIDE_VOUCHER_STATUS_LABELS.matched_paid,
    waitingBankStatement: false,
    autoGeneratedFromBankDebit: true,
    note: sanitizeOpsText(row.description || `Tự động xuất PC từ sao kê Nợ (${gdCode})`, 400),
    status: 'active',
    isVerified: true,
    verificationStatus: 'verified',
    verifiedAt: nowIso,
    verifiedBy: String(actor.email || ''),
    exportablePdf: true,
    appliedToOrderCash: true,
    createdBy: String(actor.email || ''),
    createdByName: sanitizeOpsText(actor.name || actor.email || '', 120),
    createdAt: nowIso,
    updatedAt: nowIso
  };
}
