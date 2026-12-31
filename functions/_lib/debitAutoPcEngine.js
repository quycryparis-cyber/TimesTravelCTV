/**
 * Times Travel CTV v6.11.46 (Thẻ 32 — M07 Match-First & Rollback FIFO)
 * Pure 0-Token Bank Debit Statement -> Match-First Existing PC / Auto Payment Voucher (PC) Engine
 * File: functions/_lib/debitAutoPcEngine.js
 *
 * Design guarantees:
 * - Strictly separates 4 canonical real bank/cash sources (TK Công ty | TK PL | TK NTS | Nguồn khác)
 *   from Bù trừ Quỹ/NCC (SUPPLIER_FUND_OFFSET), which is an accounting offset operation, NOT a bank account.
 * - Match-First by canonical PC code `/\b(PC\d{4,})\b/i`: when a debit statement row carries a PCxxxx code,
 *   ALWAYS matches against the existing `approved_pending_transfer` / `partial_paid` PC by
 *   `(pcNo, fundAccountGroup, amount)` and NEVER spawns a duplicate 2nd PC:
 *     - Full match (`amount === remainingToPayVnd`) -> transitions PC & linked DNC to `paid`
 *     - Partial match (`amount < remainingToPayVnd`) -> transitions to `partial_paid` recording actualPaidVnd & remainingToPayVnd
 *     - Source mismatch or amount exceeding remaining -> holds in mismatch review queue for Lan Anh (0 auto-paid)
 * - Reusable `txdebit_use_{env}_{txFingerprint}` lock helper (blocks only when `status === 'active'`, allowing safe
 *   re-matching after `released_by_reversal` in 5-step Rollback).
 * - Deterministic idempotency key: `txalloc_out_{env}_{txKey}_{orderCode}` ensures each fallback bank debit
 *   statement row generates at most 1 PC and increments order `actualPaid` exactly once.
 * - Recomputes FIFO `paymentSchedules` statuses (both forward payment and reverse rollback) and derives
 *   `nextPaymentDueDate` (encoded into protected 14B `pd` field in `ops_order_index`).
 */
import {
  OPS_ITEM_STATUSES,
  DISBURSEMENT_PROPOSAL_STATUSES,
  DISBURSEMENT_PROPOSAL_STATUS_LABELS,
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
  OUTSIDE_PC_APPROVAL_STATUSES,
  OUTSIDE_PC_DISBURSEMENT_STATUSES,
  OUTSIDE_VOUCHER_STATUS_LABELS,
  VOUCHER_SCOPES,
  VOUCHER_TYPES,
  buildCanonicalTxLockId,
  normalizeReconcileTxRef
} from './opsFinanceSchema.js';

export const PC_VOUCHER_CODE_REGEX = /\b(PC\d{4,})\b/i;
const PC_VOUCHER_CODE_GLOBAL_REGEX = /\b(PC\d{4,})\b/gi;

/**
 * Shared CanonicalTxLockId helper (Wave 0 parity with tingee-webhook, ops-sheet-bridge & ops-reconcile).
 */
export function buildDebitCanonicalTxLockId(sourceGroup = 'COMPANY_BANK', txRef = '', dataEnv = 'live') {
  const norm = normalizeReconcileTxRef(txRef);
  if (!norm) return '';
  return buildCanonicalTxLockId(sourceGroup, norm, dataEnv);
}

export const MATCHABLE_EXISTING_PC_STATUSES = Object.freeze([
  DISBURSEMENT_PROPOSAL_STATUSES.APPROVED_PENDING_TRANSFER,
  DISBURSEMENT_PROPOSAL_STATUSES.PARTIAL_PAID,
  OUTSIDE_PC_APPROVAL_STATUSES.APPROVED_WAITING_PAYMENT,
  OUTSIDE_PC_DISBURSEMENT_STATUSES.TRANSFERRED_WAITING_STATEMENT
]);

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
      } else if (remainingPayable > 0 && s.status === 'paid') {
        s.status = 'pending';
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
  const bankPayerName = sanitizeOpsText(row.bankPayerName || row.partnerName || '', 160);
  const receiverName = sanitizeOpsText(
    bankPayerName || row.receiverName || row.supplierName || order.primarySupplierName || order.primaryServiceName || 'Nhà cung cấp',
    160
  );
  const fundAccountGroup = evalResult.fundAccountGroup || row.fundAccountGroup || 'COMPANY_BANK';
  const canonicalTxLockId = evalResult.canonicalTxLockId
    || buildDebitCanonicalTxLockId(fundAccountGroup, row.bankTxRef || row.txRef || txKey || '', targetEnv);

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
    canonicalTxLockId,
    txAllocOutKey: evalResult.txAllocOutKey || '',
    orderTotalPayableAtIssue: Math.max(0, Math.round(Number(evalResult.totalPayable ?? order.totalPayable) || 0)),
    actualPaidBefore: Math.max(0, Math.round(Number(evalResult.actualPaidBefore) || 0)),
    actualPaidAfter: Math.max(0, Math.round(Number(evalResult.actualPaidAfter) || 0)),
    remainingPayableAfter: Math.max(0, Math.round(Number(evalResult.remainingPayableAfter) || 0)),
    amount,
    signedAmount: -amount,
    partyName: receiverName,
    bankPayerName,
    payerName: '',
    receiverName,
    webVoucherLink: `https://ctv.timestravel.vn/?opsView=reconcile&voucher=${encodeURIComponent(pcNo)}`,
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

/**
 * Extract all canonical PC voucher codes matching `/\b(PC\d{4,})\b/i` from arbitrary memo/text.
 */
export function extractPcVoucherCodesFromText(rawText = '') {
  const str = String(rawText || '');
  if (!str) return [];
  const seen = new Set();
  const out = [];
  PC_VOUCHER_CODE_GLOBAL_REGEX.lastIndex = 0;
  let m;
  while ((m = PC_VOUCHER_CODE_GLOBAL_REGEX.exec(str)) !== null) {
    const code = String(m[1] || '').trim().toUpperCase();
    if (code && !seen.has(code)) {
      seen.add(code);
      out.push(code);
    }
  }
  return out;
}

/**
 * Extract canonical PC voucher code from a debit statement row.
 * Checks explicit voucher columns first, then memo/description/content/note fields.
 */
export function extractPcVoucherCodeFromRow(row = {}) {
  if (!row || typeof row !== 'object') {
    return { pcNo: '', candidates: [], ambiguous: false, source: '' };
  }
  const explicitFields = [
    row.pcVoucherNo,
    row.confirmedVoucherNo,
    row.confirmedCodeCell,
    row.confirmedCode,
    row.voucherNo,
    row.linkedVoucherNo
  ];
  const explicitSet = new Set();
  const explicitCodes = [];
  for (const val of explicitFields) {
    for (const code of extractPcVoucherCodesFromText(val)) {
      if (!explicitSet.has(code)) {
        explicitSet.add(code);
        explicitCodes.push(code);
      }
    }
  }
  if (explicitCodes.length > 0) {
    return {
      pcNo: explicitCodes.length === 1 ? explicitCodes[0] : '',
      candidates: explicitCodes,
      ambiguous: explicitCodes.length > 1,
      source: 'explicit_field'
    };
  }

  const textFields = [
    row.description,
    row.memo,
    row.content,
    row.bankNote,
    row.note,
    row.reason
  ];
  const memoSet = new Set();
  const memoCodes = [];
  for (const val of textFields) {
    for (const code of extractPcVoucherCodesFromText(val)) {
      if (!memoSet.has(code)) {
        memoSet.add(code);
        memoCodes.push(code);
      }
    }
  }
  return {
    pcNo: memoCodes.length === 1 ? memoCodes[0] : '',
    candidates: memoCodes,
    ambiguous: memoCodes.length > 1,
    source: memoCodes.length > 0 ? 'statement_memo' : ''
  };
}

/**
 * Deterministic single-use bank debit statement lock key:
 * `txdebit_use_{env}_{txFingerprint}` — prevents 1 debit statement row from reconciling 2 PCs.
 */
export function buildDebitTxUseIdemKey(dataEnv = 'pilot', txFingerprint = '') {
  const cleanEnv = String(dataEnv || 'pilot').trim().toLowerCase() === 'live' ? 'live' : 'pilot';
  const cleanFp = cleanOpsDocId(String(txFingerprint || '').trim().toUpperCase(), 80);
  if (!cleanFp) return '';
  return cleanOpsDocId(`txdebit_use_${cleanEnv}_${cleanFp}`, 120);
}

/**
 * Returns true ONLY when the `txdebit_use_*` lock document is actively consuming the statement row.
 * Locks marked `status: 'released_by_reversal'` during 5-step Rollback do NOT block re-matching.
 */
export function isDebitTxUseLockActive(lockDoc = null) {
  if (!lockDoc || typeof lockDoc !== 'object') return false;
  const st = String(lockDoc.status || 'active').trim().toLowerCase();
  return st === 'active';
}

function lookupMapOrObject(container, key) {
  if (!container || !key) return null;
  if (container instanceof Map) {
    return container.get(key) || container.get(String(key).toUpperCase()) || null;
  }
  if (typeof container === 'object') {
    return container[key] || container[String(key).toUpperCase()] || null;
  }
  return null;
}

function resolveExistingPcState(pc) {
  if (!pc || typeof pc !== 'object') {
    return { matchable: false, reason: 'PC_NOT_FOUND' };
  }
  const st = String(pc.status || '').trim().toLowerCase();
  const approval = String(pc.approvalStatus || '').trim().toLowerCase();
  const disb = String(pc.disbursementStatus || '').trim().toLowerCase();

  if (pc.isDeleted === true || st === 'voided' || st === 'cancelled' || st === 'canceled' || st === 'rejected' || approval === 'rejected') {
    return { matchable: false, reason: 'PC_VOIDED_OR_CANCELLED' };
  }

  const totalAmountVnd = Math.max(0, Math.round(Number(pc.approvedAmountVnd ?? pc.amount) || 0));
  const paidBeforeVnd = Math.max(
    0,
    Math.round(Number(pc.actualPaidVnd ?? pc.reconciledPaidVnd ?? (st === 'paid' || disb === 'matched_paid' ? totalAmountVnd : 0)) || 0)
  );
  const remainingBeforeVnd = (pc.remainingToPayVnd !== undefined && pc.remainingToPayVnd !== null)
    ? Math.max(0, Math.round(Number(pc.remainingToPayVnd) || 0))
    : Math.max(0, totalAmountVnd - paidBeforeVnd);

  if (
    st === DISBURSEMENT_PROPOSAL_STATUSES.PAID
    || disb === OUTSIDE_PC_DISBURSEMENT_STATUSES.MATCHED_PAID
    || disb === 'paid'
    || (totalAmountVnd > 0 && remainingBeforeVnd === 0 && pc.waitingBankStatement === false)
  ) {
    return {
      matchable: false,
      reason: 'PC_ALREADY_PAID',
      totalAmountVnd,
      paidBeforeVnd,
      remainingBeforeVnd: 0
    };
  }

  const isExplicitlyMatchable = Boolean(
    st === DISBURSEMENT_PROPOSAL_STATUSES.APPROVED_PENDING_TRANSFER
    || st === DISBURSEMENT_PROPOSAL_STATUSES.PARTIAL_PAID
    || disb === DISBURSEMENT_PROPOSAL_STATUSES.APPROVED_PENDING_TRANSFER
    || disb === DISBURSEMENT_PROPOSAL_STATUSES.PARTIAL_PAID
    || disb === OUTSIDE_PC_DISBURSEMENT_STATUSES.TRANSFERRED_WAITING_STATEMENT
    || (approval === OUTSIDE_PC_APPROVAL_STATUSES.APPROVED_WAITING_PAYMENT && (st === 'active' || !st))
    || (pc.waitingBankStatement === true && st !== 'pending_approval' && st !== 'draft' && st !== 'returned')
  );

  if (!isExplicitlyMatchable) {
    return {
      matchable: false,
      reason: 'PC_NOT_APPROVED_FOR_TRANSFER',
      totalAmountVnd,
      paidBeforeVnd,
      remainingBeforeVnd
    };
  }

  if (totalAmountVnd <= 0 || remainingBeforeVnd <= 0) {
    return {
      matchable: false,
      reason: 'PC_NO_REMAINING_AMOUNT',
      totalAmountVnd,
      paidBeforeVnd,
      remainingBeforeVnd: 0
    };
  }

  return {
    matchable: true,
    reason: '',
    totalAmountVnd,
    paidBeforeVnd,
    remainingBeforeVnd
  };
}

/**
 * Thẻ 32 (M07) Match-First Debit Statement Evaluator:
 * - Priority 1: Extract `/\b(PC\d{4,})\b/i` from debit statement row and match existing PC
 *   (`approved_pending_transfer` or `partial_paid`) on `(pcNo, fundAccountGroup, amount)`.
 *   - NEVER creates a 2nd PC when a PC code is present!
 *   - Exact match (`amount === remainingBeforeVnd`) -> `MATCH_EXISTING_PC_FULL` (`paid`)
 *   - Underpayment (`amount < remainingBeforeVnd`) -> `MATCH_EXISTING_PC_PARTIAL` (`partial_paid`)
 *   - Source mismatch or overpayment (`amount > remainingBeforeVnd`) -> `EXISTING_PC_MISMATCH` (held for Lan Anh)
 * - Priority 2 (only when NO PCxxxx code exists & `allowFallbackAutoCreate === true`):
 *   falls back to `evaluateDebitStatementRowForAutoPc` for legacy order-based auto-PC.
 */
export function evaluateDebitStatementRowMatchFirst(
  row = {},
  {
    existingPcMap = new Map(),
    orderMap = new Map(),
    claimedIdemKeys = new Set(),
    activeTxUseLocks = new Map(),
    dataEnv = 'pilot',
    strictSource = false,
    requirePositivePayable = true,
    allowFallbackAutoCreate = true,
    enforceTargetYear = 0
  } = {}
) {
  const targetEnv = String(dataEnv || 'pilot').trim().toLowerCase() === 'live' ? 'live' : 'pilot';
  const dir = String(row?.direction || 'OUT').trim().toUpperCase();
  if (dir !== BANK_TX_DIRECTIONS.OUT && dir !== 'DEBIT' && dir !== 'CHI') {
    return {
      matchMode: 'HOLD_REVIEW',
      matched: false,
      matchedExistingPc: false,
      shouldCreateNewPc: false,
      holdInReviewQueue: true,
      reviewReason: 'INVALID_DIRECTION',
      statusLabel: 'Chờ đối soát'
    };
  }

  const reqYear = Math.floor(Number(enforceTargetYear) || 0);
  if (reqYear >= 2020 && reqYear <= 2100) {
    const rawDateStr = String(row?.txDate || row?.txDateIso || '').trim();
    const yrMatch = /^(\d{4})-\d{2}-\d{2}/.exec(rawDateStr);
    if (!yrMatch || Number(yrMatch[1]) !== reqYear) {
      return {
        matchMode: 'HOLD_REVIEW',
        matched: false,
        matchedExistingPc: false,
        shouldCreateNewPc: false,
        holdInReviewQueue: true,
        reviewReason: !yrMatch ? 'INVALID_TX_DATE' : 'WRONG_YEAR_NOT_2027',
        statusLabel: !yrMatch ? 'Sai định dạng ngày' : `Sai năm đối soát (không phải ${reqYear})`
      };
    }
  }

  const amount = Math.round(Math.abs(Number(row?.amount) || 0));
  if (!Number.isFinite(amount) || amount <= 0) {
    return {
      matchMode: 'HOLD_REVIEW',
      matched: false,
      matchedExistingPc: false,
      shouldCreateNewPc: false,
      holdInReviewQueue: true,
      reviewReason: 'INVALID_AMOUNT',
      statusLabel: 'Chờ đối soát'
    };
  }

  const srcCheck = normalizeDebitBankSource(row?.fundAccountGroup || row?.accountGroup || '', { strict: strictSource });
  if (!srcCheck.ok) {
    return {
      matchMode: 'HOLD_REVIEW',
      matched: false,
      matchedExistingPc: false,
      shouldCreateNewPc: false,
      holdInReviewQueue: true,
      reviewReason: srcCheck.reason || 'INVALID_BANK_SOURCE',
      statusLabel: 'Chờ đối soát'
    };
  }

  const txFp = String(row?.txFingerprint || row?.txKey || row?.bankTxRef || row?.txRef || '').trim();
  const txUseIdemKey = buildDebitTxUseIdemKey(targetEnv, txFp);
  const existingUseLock = txUseIdemKey ? lookupMapOrObject(activeTxUseLocks, txUseIdemKey) : null;
  if (existingUseLock && isDebitTxUseLockActive(existingUseLock)) {
    return {
      matchMode: 'SKIP_LOCKED',
      matched: false,
      matchedExistingPc: false,
      shouldCreateNewPc: false,
      holdInReviewQueue: true,
      idempotentSkip: true,
      reviewReason: 'BANK_TX_ALREADY_CONSUMED_BY_PC',
      consumedByVoucherNo: String(existingUseLock.voucherNo || existingUseLock.linkedPcVoucherNo || ''),
      txUseIdemKey,
      statusLabel: 'Sao kê đã khớp phiếu khác'
    };
  }

  const pcExtract = extractPcVoucherCodeFromRow(row);
  if (pcExtract.ambiguous) {
    return {
      matchMode: 'EXISTING_PC_MISMATCH',
      matched: false,
      matchedExistingPc: false,
      shouldCreateNewPc: false,
      holdInReviewQueue: true,
      mismatchType: 'ambiguous_pc_code',
      candidatePcCodes: pcExtract.candidates,
      reviewReason: 'AMBIGUOUS_PC_CODE',
      txUseIdemKey,
      statusLabel: 'Trùng nhiều mã PC (chờ Lan Anh)'
    };
  }

  if (pcExtract.pcNo) {
    const pcNo = pcExtract.pcNo;
    const pc = lookupMapOrObject(existingPcMap, pcNo);
    if (!pc) {
      return {
        matchMode: 'EXISTING_PC_MISMATCH',
        matched: false,
        matchedExistingPc: false,
        shouldCreateNewPc: false,
        holdInReviewQueue: true,
        mismatchType: 'pc_not_found',
        pcNo,
        reviewReason: 'PC_NOT_FOUND',
        txUseIdemKey,
        statusLabel: 'Không tìm thấy phiếu chi (chờ Lan Anh)'
      };
    }

    const pcEnv = pc.dataEnv === 'live' ? 'live' : 'pilot';
    if (pcEnv !== targetEnv) {
      return {
        matchMode: 'EXISTING_PC_MISMATCH',
        matched: false,
        matchedExistingPc: false,
        shouldCreateNewPc: false,
        holdInReviewQueue: true,
        mismatchType: 'env_mismatch',
        pcNo,
        linkedDncNo: String(pc.linkedDncNo || pc.proposalNo || ''),
        reviewReason: 'DATA_ENV_MISMATCH',
        txUseIdemKey,
        statusLabel: 'Sai môi trường dữ liệu'
      };
    }

    const pcState = resolveExistingPcState(pc);
    const linkedDncNo = String(pc.linkedDncNo || pc.proposalNo || '').trim().toUpperCase();
    if (!pcState.matchable) {
      return {
        matchMode: 'EXISTING_PC_MISMATCH',
        matched: false,
        matchedExistingPc: false,
        shouldCreateNewPc: false,
        holdInReviewQueue: true,
        mismatchType: pcState.reason.toLowerCase(),
        pcNo,
        linkedDncNo,
        reviewReason: pcState.reason,
        txUseIdemKey,
        statusLabel: pcState.reason === 'PC_ALREADY_PAID' ? 'Phiếu chi đã chi đủ' : 'Phiếu chi không hợp lệ (chờ Lan Anh)'
      };
    }

    // Check bank source match (4 canonical sources)
    const pcSrcCheck = normalizeDebitBankSource(pc.fundAccountGroup || pc.accountGroup || '', { strict: false });
    if (pcSrcCheck.ok && pcSrcCheck.fundAccountGroup && pcSrcCheck.fundAccountGroup !== srcCheck.fundAccountGroup) {
      return {
        matchMode: 'EXISTING_PC_MISMATCH',
        matched: false,
        matchedExistingPc: false,
        shouldCreateNewPc: false,
        holdInReviewQueue: true,
        mismatchType: 'source_mismatch',
        pcNo,
        linkedDncNo,
        expectedFundAccountGroup: pcSrcCheck.fundAccountGroup,
        actualFundAccountGroup: srcCheck.fundAccountGroup,
        reviewReason: 'SOURCE_ACCOUNT_MISMATCH',
        txUseIdemKey,
        statusLabel: 'Lệch nguồn tiền (chờ Lan Anh)'
      };
    }

    // Check overpayment against remaining PC balance
    if (amount > pcState.remainingBeforeVnd) {
      return {
        matchMode: 'EXISTING_PC_MISMATCH',
        matched: false,
        matchedExistingPc: false,
        shouldCreateNewPc: false,
        holdInReviewQueue: true,
        mismatchType: 'amount_exceeds',
        pcNo,
        linkedDncNo,
        expectedRemainingVnd: pcState.remainingBeforeVnd,
        actualAmountVnd: amount,
        diffVnd: amount - pcState.remainingBeforeVnd,
        reviewReason: 'EXCEEDS_PC_REMAINING_AMOUNT',
        txUseIdemKey,
        statusLabel: 'Vượt số tiền phiếu chi (chờ Lan Anh)'
      };
    }

    // Check linked order lock / cancellation if PC belongs to an order
    const linkedOrderCode = cleanOpsDocId(String(pc.orderCode || '').trim().toUpperCase(), 48);
    let orderCheck = {
      orderCode: linkedOrderCode,
      hasOrder: false,
      totalPayable: 0,
      actualPaidBefore: 0,
      actualPaidAfter: 0,
      remainingPayableBefore: 0,
      remainingPayableAfter: 0
    };
    if (linkedOrderCode) {
      const ord = lookupMapOrObject(orderMap, linkedOrderCode);
      if (ord) {
        if (ord.isLocked === true) {
          return {
            matchMode: 'EXISTING_PC_MISMATCH',
            matched: false,
            matchedExistingPc: false,
            shouldCreateNewPc: false,
            holdInReviewQueue: true,
            mismatchType: 'order_locked',
            pcNo,
            linkedDncNo,
            orderCode: linkedOrderCode,
            reviewReason: 'ORDER_LOCKED',
            txUseIdemKey,
            statusLabel: 'Đơn hàng đang khóa (chờ Lan Anh)'
          };
        }
        const totalPayable = Math.max(0, Math.round(Number(ord.totalPayable ?? ord.totalNet) || 0));
        const actualPaidBefore = Math.max(0, Math.round(Number(ord.actualPaid) || 0));
        const creditOffset = Math.max(
          0,
          Math.round(Number(ord.supplierCreditOffsetApprovedVnd ?? ord.supplierCreditOffsetVnd ?? ord.creditOffsetVnd) || 0)
        );
        const remainingPayableBefore = Math.max(0, totalPayable - actualPaidBefore - creditOffset);
        const actualPaidAfter = actualPaidBefore + amount;
        const remainingPayableAfter = Math.max(0, totalPayable - actualPaidAfter - creditOffset);
        orderCheck = {
          orderCode: ord.orderCode || linkedOrderCode,
          hasOrder: true,
          totalPayable,
          actualPaidBefore,
          actualPaidAfter,
          remainingPayableBefore,
          remainingPayableAfter
        };
      }
    }

    const actualPaidVndAfter = pcState.paidBeforeVnd + amount;
    const remainingToPayVndAfter = Math.max(0, pcState.remainingBeforeVnd - amount);
    const isFullMatch = remainingToPayVndAfter === 0;
    const nextStatus = isFullMatch
      ? DISBURSEMENT_PROPOSAL_STATUSES.PAID
      : DISBURSEMENT_PROPOSAL_STATUSES.PARTIAL_PAID;
    const nextStatusLabel = DISBURSEMENT_PROPOSAL_STATUS_LABELS[nextStatus] || nextStatus;

    const isCustomerRefund = pc.businessCategory === BUSINESS_CATEGORIES.CUSTOMER_REFUND;
    const canonicalTxLockId = buildDebitCanonicalTxLockId(
      srcCheck.fundAccountGroup,
      row?.bankTxRef || row?.txRef || txFp,
      targetEnv
    );
    const webVoucherLink = `https://ctv.timestravel.vn/?opsView=reconcile&voucher=${encodeURIComponent(pcNo)}`;

    return {
      matchMode: isFullMatch ? 'MATCH_EXISTING_PC_FULL' : 'MATCH_EXISTING_PC_PARTIAL',
      matched: true,
      matchedExistingPc: true,
      shouldCreateNewPc: false,
      isPartialPayment: !isFullMatch,
      isCustomerRefund,
      holdInReviewQueue: false,
      reviewReason: '',
      pcNo,
      webVoucherLink,
      canonicalTxLockId,
      bankPayerName: sanitizeOpsText(row?.bankPayerName || row?.partnerName || '', 160),
      linkedDncNo,
      orderCode: orderCheck.orderCode,
      amount,
      totalPcAmountVnd: pcState.totalAmountVnd,
      actualPaidVndBefore: pcState.paidBeforeVnd,
      actualPaidVndAfter,
      remainingToPayVndBefore: pcState.remainingBeforeVnd,
      remainingToPayVndAfter,
      nextPcStatus: nextStatus,
      nextDncStatus: nextStatus,
      nextDisbursementStatus: isFullMatch
        ? OUTSIDE_PC_DISBURSEMENT_STATUSES.MATCHED_PAID
        : DISBURSEMENT_PROPOSAL_STATUSES.PARTIAL_PAID,
      waitingBankStatement: !isFullMatch,
      statusLabel: nextStatusLabel,
      fundAccountGroup: srcCheck.fundAccountGroup,
      accountGroup: srcCheck.accountGroup,
      accountGroupBit: srcCheck.bit,
      sourceLabel: srcCheck.label,
      txUseIdemKey,
      ...orderCheck
    };
  }

  // No PC code in statement row -> fallback to legacy order-based auto-PC only if explicitly enabled
  if (!allowFallbackAutoCreate) {
    return {
      matchMode: 'HOLD_REVIEW',
      matched: false,
      matchedExistingPc: false,
      shouldCreateNewPc: false,
      holdInReviewQueue: true,
      reviewReason: 'MISSING_PC_CODE',
      txUseIdemKey,
      statusLabel: 'Chờ đối soát'
    };
  }

  const fallback = evaluateDebitStatementRowForAutoPc(row, orderMap, claimedIdemKeys, {
    dataEnv: targetEnv,
    strictSource,
    requirePositivePayable
  });
  return {
    ...fallback,
    matchMode: fallback.matched ? 'FALLBACK_AUTO_CREATE_PC' : 'HOLD_REVIEW',
    matchedExistingPc: false,
    shouldCreateNewPc: fallback.matched === true,
    txUseIdemKey
  };
}

/**
 * Pure state-transition builder applying a Match-First debit statement row to an existing
 * PC voucher (`ops_vouchers_cash`) and linked DNC proposal (`ops_disbursement_proposals`).
 * Produces updated PC doc, updated DNC doc (if provided), and active `txdebit_use_*` lock doc.
 */
export function applyMatchedDebitToExistingPcDoc({
  pcDoc = {},
  dncDoc = null,
  gdCode = '',
  txKey = '',
  txFingerprint = '',
  row = {},
  matchResult = {},
  actor = {},
  nowIso = new Date().toISOString()
} = {}) {
  const targetEnv = (pcDoc.dataEnv || matchResult.dataEnv || 'pilot') === 'live' ? 'live' : 'pilot';
  const rawTxDate = String(row.txDate || '').trim().slice(0, 10);
  const statementDate = /^\d{4}-\d{2}-\d{2}$/.test(rawTxDate) ? rawTxDate : nowIso.slice(0, 10);
  const isFull = matchResult.nextPcStatus === DISBURSEMENT_PROPOSAL_STATUSES.PAID;
  const nextStatus = isFull
    ? DISBURSEMENT_PROPOSAL_STATUSES.PAID
    : DISBURSEMENT_PROPOSAL_STATUSES.PARTIAL_PAID;
  const nextStatusLabel = DISBURSEMENT_PROPOSAL_STATUS_LABELS[nextStatus] || nextStatus;
  const nextDisbStatus = isFull
    ? OUTSIDE_PC_DISBURSEMENT_STATUSES.MATCHED_PAID
    : DISBURSEMENT_PROPOSAL_STATUSES.PARTIAL_PAID;
  const actualPaidVnd = Math.max(0, Math.round(Number(matchResult.actualPaidVndAfter) || 0));
  const remainingToPayVnd = Math.max(0, Math.round(Number(matchResult.remainingToPayVndAfter) || 0));

  const prevTxIds = Array.isArray(pcDoc.linkedBankTxIds) ? pcDoc.linkedBankTxIds.filter(Boolean) : [];
  const linkedBankTxIds = gdCode && !prevTxIds.includes(gdCode) ? [...prevTxIds, gdCode] : prevTxIds;
  const voucherNoUpper = String(pcDoc.voucherNo || matchResult.pcNo || '').trim().toUpperCase();
  const bankPayerName = sanitizeOpsText(row.bankPayerName || row.partnerName || matchResult.bankPayerName || pcDoc.bankPayerName || '', 160);
  const canonicalTxLockId = matchResult.canonicalTxLockId
    || buildDebitCanonicalTxLockId(
      matchResult.fundAccountGroup || pcDoc.fundAccountGroup || 'COMPANY_BANK',
      row.bankTxRef || row.txRef || txKey || '',
      targetEnv
    );
  const webVoucherLink = matchResult.webVoucherLink
    || `https://ctv.timestravel.vn/?opsView=reconcile&voucher=${encodeURIComponent(voucherNoUpper)}`;

  const updatedPcDoc = {
    ...pcDoc,
    voucherNo: voucherNoUpper,
    webVoucherLink,
    canonicalTxLockId: canonicalTxLockId || pcDoc.canonicalTxLockId || '',
    ...(bankPayerName ? { bankPayerName } : {}),
    status: nextStatus,
    statusLabel: nextStatusLabel,
    disbursementStatus: nextDisbStatus,
    disbursementStatusLabel: nextStatusLabel,
    waitingBankStatement: !isFull,
    actualPaidVnd,
    remainingToPayVnd,
    statementDate,
    statementDateLabel: statementDate,
    txDate: statementDate,
    bankTxId: gdCode || pcDoc.bankTxId || '',
    linkedBankTxId: gdCode || pcDoc.linkedBankTxId || '',
    reconciledBankTxId: gdCode || pcDoc.reconciledBankTxId || '',
    linkedBankTxIds,
    bankTxKey: String(txKey || row.txKey || pcDoc.bankTxKey || '').trim(),
    bankTxRef: sanitizeOpsText(row.bankTxRef || row.txRef || pcDoc.bankTxRef || '', 120),
    statementMemo: sanitizeOpsText(row.description || row.memo || row.content || pcDoc.statementMemo || '', 400),
    autoReconciledMatchFirst: true,
    appliedToOrderCash: Boolean(pcDoc.orderCode),
    isVerified: isFull,
    verificationStatus: isFull ? 'verified' : 'partial',
    reconciledAt: nowIso,
    reconciledBy: String(actor.email || ''),
    updatedAt: nowIso
  };

  const updatedDncDoc = dncDoc && typeof dncDoc === 'object'
    ? {
        ...dncDoc,
        status: nextStatus,
        statusLabel: nextStatusLabel,
        actualPaidVnd,
        remainingToPayVnd,
        statementDate,
        linkedBankTxId: gdCode || dncDoc.linkedBankTxId || '',
        linkedBankTxIds,
        reconciledAt: nowIso,
        reconciledBy: String(actor.email || ''),
        updatedAt: nowIso
      }
    : null;

  const fp = String(txFingerprint || txKey || row.txFingerprint || row.txKey || row.bankTxRef || row.txRef || '').trim();
  const txUseIdemKey = matchResult.txUseIdemKey || buildDebitTxUseIdemKey(targetEnv, fp);
  const txUseLockDoc = txUseIdemKey
    ? {
        idempotencyKey: txUseIdemKey,
        action: 'txdebit_use_match_first',
        status: 'active',
        dataEnv: targetEnv,
        voucherNo: updatedPcDoc.voucherNo,
        linkedDncNo: String(updatedPcDoc.linkedDncNo || updatedDncDoc?.proposalNo || ''),
        txId: gdCode,
        txFingerprint: fp,
        amount: Math.max(0, Math.round(Number(matchResult.amount ?? row.amount) || 0)),
        fundAccountGroup: matchResult.fundAccountGroup || updatedPcDoc.fundAccountGroup || '',
        matchedAt: nowIso,
        matchedBy: String(actor.email || ''),
        updatedAt: nowIso
      }
    : null;

  return {
    updatedPcDoc,
    updatedDncDoc,
    txUseIdemKey,
    txUseLockDoc
  };
}
