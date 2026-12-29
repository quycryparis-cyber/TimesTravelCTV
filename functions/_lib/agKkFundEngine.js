/**
 * Times Travel CTV v6.11.12 (Thẻ 29 Đợt 2 — #5 [T29-M05])
 * Pure 0-Token Supplier Fund & Reconciliation Engine for AG (Thế Giới Vé Rẻ) / KK (KKday)
 * File: functions/_lib/agKkFundEngine.js
 *
 * Design guarantees (100% aligned with Founder decision [5.1]):
 * - 7 canonical metrics matching File ĐỐI SOÁT 2027 A2:G3:
 *     closingBalance = openingBalance + topup - allocated + refundAllocation - supplierRefund + netAdjustment
 *   When no posted transactions exist up to selected period, returns hasData=false and null metrics
 *   (UI renders "—" / "Chưa có dữ liệu", NEVER falsely coerces missing data to 0).
 * - Opening Balance Rule: confirmed ONCE via business row "Số dư đầu kỳ" (row >= 7) per supplier;
 *   NEVER overwrites cell A3 (formula cell). >= 2 opening balance rows -> Fail-Closed 409 DUPLICATE_OPENING_BALANCE_ROW.
 * - Unverified Bank Gate (A4 = "CHƯA XÁC MINH"): Live write HARD-BLOCKED with 423 SUPPLIER_BANK_UNVERIFIED
 *   (read-only allowed); Pilot permits full testing while exposing warning metadata.
 * - Narrow 2-range disjoint Google Sheet write-back (row >= 7): Pre-write Anchor Check on A{r}:G{r},
 *   then writes ONLY H{r}:J{r} and L{r}:M{r}, strictly preserving A2:G3, A4, A6:M6, A:G, and K (Ghi chú).
 * - Idempotent accounting & report import: 1 topup split across N orders creates 1 bank debit only;
 *   allocation links PC once with 0 new bank row; refundAllocation increases fund with 0 bank credit;
 *   supplierRefund reduces fund and counts bank receipt ONLY when bank credit matches;
 *   adjustment requires reason + evidenceRef + approvedBy; re-importing the same supplier report produces 0 duplicates.
 */

import {
  AGKK_SHEET_TABS,
  AG_KK_SHEET_GIDS,
  AGKK_OPENING_BALANCE_LABEL,
  AGKK_SYSTEM_WRITE_RANGES,
  AGKK_PROTECTED_COLS,
  AGKK_MIN_DATA_ROW,
  AGKK_BANK_UNVERIFIED_MARKER,
  cleanOpsDocId,
  sanitizeOpsText,
  getVnDateParts,
  isRecordTestData
} from './opsSchema.js';
import {
  RECONCILE_2027_SHEET_ID,
  TOPUP_SHEET_GIDS,
  TOPUP_FUND_SUPPLIER_KEYS,
  TOPUP_FUND_SUPPLIER_DEFS,
  NON_TOPUP_TICKET_SUPPLIERS,
  TINGEE_RECONCILE_TAB_NAME,
  TINGEE_RECONCILE_GID,
  normalizeTopupSupplierKey,
  hasSupplierTopup,
  isPaymentServiceOnlySupplier,
  filterOrderCreateSuppliers
} from './tingeeTopupEngine.js';

export {
  RECONCILE_2027_SHEET_ID,
  TOPUP_SHEET_GIDS,
  TOPUP_FUND_SUPPLIER_KEYS,
  TOPUP_FUND_SUPPLIER_DEFS,
  NON_TOPUP_TICKET_SUPPLIERS,
  TINGEE_RECONCILE_TAB_NAME,
  TINGEE_RECONCILE_GID,
  normalizeTopupSupplierKey,
  hasSupplierTopup,
  isPaymentServiceOnlySupplier,
  filterOrderCreateSuppliers
};

export const AGKK_DEFAULT_SHEET_ID = RECONCILE_2027_SHEET_ID;

export const AGKK_SUPPLIERS = Object.freeze({
  AG: Object.freeze({
    code: 'AG',
    topupKey: 'AG29',
    shortLabel: 'AG · Thế Giới Vé Rẻ',
    name: 'Thế Giới Vé Rẻ',
    legalName: AGKK_SHEET_TABS.AG.legalName,
    tabName: AGKK_SHEET_TABS.AG.name,
    gid: AG_KK_SHEET_GIDS.AG
  }),
  KK: Object.freeze({
    code: 'KK',
    topupKey: 'KKDAY',
    shortLabel: 'KK · KKday',
    name: 'KKday',
    legalName: AGKK_SHEET_TABS.KK.legalName,
    tabName: AGKK_SHEET_TABS.KK.name,
    gid: AG_KK_SHEET_GIDS.KK
  })
});

export const AGKK_TX_TYPES = Object.freeze({
  OPENING_BALANCE: 'OPENING_BALANCE',
  TOPUP: 'TOPUP',
  ALLOCATE: 'ALLOCATE',
  REFUND_ALLOCATION: 'REFUND_ALLOCATION',
  SUPPLIER_REFUND: 'SUPPLIER_REFUND',
  ADJUSTMENT: 'ADJUSTMENT'
});

export const AGKK_TX_LABELS = Object.freeze({
  OPENING_BALANCE: AGKK_OPENING_BALANCE_LABEL,
  TOPUP: 'Nạp quỹ',
  ALLOCATE: 'Phân bổ quỹ',
  REFUND_ALLOCATION: 'Hoàn phân bổ',
  SUPPLIER_REFUND: 'NCC hoàn tiền',
  ADJUSTMENT: 'Điều chỉnh'
});

const ALLOWED_WRITE_COL_SET = new Set(AGKK_SYSTEM_WRITE_RANGES);
const PROTECTED_COL_SET = new Set(AGKK_PROTECTED_COLS);
const INACTIVE_TX_STATUSES = new Set(['cancelled', 'canceled', 'voided', 'rejected', 'draft', 'deleted']);

export const AGKK_PROTECTED_SUMMARY_RANGE = 'A3:G3';
export const AGKK_PROTECTED_ROWS = Object.freeze([1, 2, 3, 4, 5, 6]);
export const AGKK_WRITABLE_COLS = Object.freeze(['H', 'I', 'J', 'L', 'M']);

/**
 * Explicitly classify whether an AG/KK fund event generates a real bank cashflow entry.
 * Fund deduction (ALLOCATE / offset / cấn trừ), refund allocation (REFUND_ALLOCATION),
 * opening balance, and manual adjustments NEVER auto-create a bank cashflow line.
 */
export function doesAgKkTxGenerateBankCashflow(txType, { bankStatementCreditMatched = false } = {}) {
  const norm = normalizeAgKkTxType(txType);
  if (norm === AGKK_TX_TYPES.TOPUP) {
    return {
      txType: norm,
      generatesBankCashflow: true,
      createsBankDebit: true,
      createsBankCredit: false
    };
  }
  if (norm === AGKK_TX_TYPES.SUPPLIER_REFUND) {
    const matched = bankStatementCreditMatched === true;
    return {
      txType: norm,
      generatesBankCashflow: matched,
      createsBankDebit: false,
      createsBankCredit: matched
    };
  }
  return {
    txType: norm || String(txType || '').trim().toUpperCase(),
    generatesBankCashflow: false,
    createsBankDebit: false,
    createsBankCredit: false
  };
}

function foldViUpper(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeAgKkSupplierCode(raw) {
  const folded = foldViUpper(raw);
  if (!folded) return '';
  if (
    folded === 'AG'
    || folded === 'AG29'
    || folded === 'DOI SOAT AG'
    || folded.includes('THE GIOI VE RE')
    || folded.startsWith('AG29 ')
    || folded.startsWith('AG29·')
    || folded.startsWith('AG29-')
    || folded.startsWith('AG ')
    || folded.startsWith('AG·')
    || folded.startsWith('AG-')
  ) {
    return 'AG';
  }
  if (
    folded === 'KK'
    || folded === 'DOI SOAT KK'
    || folded.includes('KKDAY')
    || folded.startsWith('KK ')
    || folded.startsWith('KK·')
    || folded.startsWith('KK-')
  ) {
    return 'KK';
  }
  return '';
}

export function formatAgKkMetricOrDash(value) {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : '—';
}

export function buildAgKkSheetUrl(supplierCode, sheetId = AGKK_DEFAULT_SHEET_ID) {
  const code = normalizeAgKkSupplierCode(supplierCode);
  const meta = AGKK_SUPPLIERS[code] || AGKK_SUPPLIERS.AG;
  const cleanSheetId = sanitizeOpsText(sheetId || AGKK_DEFAULT_SHEET_ID, 128) || AGKK_DEFAULT_SHEET_ID;
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(cleanSheetId)}/edit#gid=${meta.gid}`;
}

export function getAgKkSupplierMeta(supplierCode, sheetId = AGKK_DEFAULT_SHEET_ID) {
  const code = normalizeAgKkSupplierCode(supplierCode);
  if (!code || !AGKK_SUPPLIERS[code]) return null;
  const base = AGKK_SUPPLIERS[code];
  return {
    ...base,
    sheetId: sanitizeOpsText(sheetId || AGKK_DEFAULT_SHEET_ID, 128) || AGKK_DEFAULT_SHEET_ID,
    sheetUrl: buildAgKkSheetUrl(code, sheetId)
  };
}

export function normalizeAgKkPeriod(raw, fallbackIso = '') {
  const s = String(raw || '').trim();
  const mIso = /^(\d{4})-(\d{1,2})/.exec(s);
  if (mIso) {
    const y = Number(mIso[1]);
    const mo = Number(mIso[2]);
    if (y >= 2020 && y <= 2099 && mo >= 1 && mo <= 12) {
      return `${y}-${String(mo).padStart(2, '0')}`;
    }
  }
  const mVi = /^(\d{1,2})\/(\d{4})$/.exec(s);
  if (mVi) {
    const mo = Number(mVi[1]);
    const y = Number(mVi[2]);
    if (y >= 2020 && y <= 2099 && mo >= 1 && mo <= 12) {
      return `${y}-${String(mo).padStart(2, '0')}`;
    }
  }
  const fb = String(fallbackIso || '').trim();
  if (/^\d{4}-\d{2}/.test(fb)) return fb.slice(0, 7);
  return getVnDateParts().ym;
}

export function formatAgKkPeriodLabel(period) {
  const norm = normalizeAgKkPeriod(period);
  const [y, m] = norm.split('-');
  return `Tháng ${Number(m)}/${y}`;
}

export function isOpeningBalanceLabel(raw) {
  const f = foldViUpper(raw);
  if (!f) return false;
  return (
    f === 'SO DU DAU KY'
    || f === 'OPENING_BALANCE'
    || f === 'OPENING BALANCE'
    || f.startsWith('SO DU DAU KY ')
    || f.startsWith('SO DU DAU KY:')
    || f.startsWith('SO DU DAU KY-')
  );
}

export function isBankUnverifiedMarker(raw) {
  const f = foldViUpper(raw);
  if (!f) return false;
  return f.includes('CHUA XAC MINH') || f.includes('UNVERIFIED') || f.includes('PENDING_ACCOUNTANT_VERIFY');
}

export function normalizeAgKkTxType(raw) {
  const f = foldViUpper(raw).replace(/[\s/-]+/g, '_');
  if (!f) return '';
  if (f === 'OPENING_BALANCE' || f === 'SO_DU_DAU_KY') return AGKK_TX_TYPES.OPENING_BALANCE;
  if (f === 'TOPUP' || f === 'TOP_UP' || f === 'NAP_QUY' || f === 'DEPOSIT') return AGKK_TX_TYPES.TOPUP;
  if (
    f === 'ALLOCATE'
    || f === 'ALLOCATION'
    || f === 'PHAN_BO'
    || f === 'PHAN_BO_QUY'
    || f === 'TRU_QUY'
    || f === 'DEDUCT'
    || f === 'CAN_TRU'
    || f === 'OFFSET'
    || f === 'CREDIT_OFFSET'
    || f === 'SUPPLIER_CREDIT_OFFSET'
    || f === 'BU_TRU'
    || f === 'BU_TRU_QUY'
  ) {
    return AGKK_TX_TYPES.ALLOCATE;
  }
  if (f === 'REFUND_ALLOCATION' || f === 'HOAN_PHAN_BO' || f === 'REVERSE_ALLOCATION') {
    return AGKK_TX_TYPES.REFUND_ALLOCATION;
  }
  if (f === 'SUPPLIER_REFUND' || f === 'NCC_HOAN_TIEN' || f === 'REFUND_FROM_SUPPLIER') {
    return AGKK_TX_TYPES.SUPPLIER_REFUND;
  }
  if (f === 'ADJUSTMENT' || f === 'DIEU_CHINH' || f === 'DIEU_CHINH_RONG') {
    return AGKK_TX_TYPES.ADJUSTMENT;
  }
  return '';
}

function parseNumericVnd(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw) : null;
  const s = String(raw).trim();
  if (!s || s === '-' || s === '—') return null;
  // Support Vietnamese formatted numbers like "20.000.000" or "-10,000,000"
  const negative = s.startsWith('-') || s.startsWith('−');
  const stripped = s.replace(/^[−+-]/, '').replace(/[đĐ\s]/g, '');
  let cleaned = stripped;
  if (/^\d{1,3}(\.\d{3})+$/.test(stripped)) {
    cleaned = stripped.replace(/\./g, '');
  } else if (/^\d{1,3}(,\d{3})+$/.test(stripped)) {
    cleaned = stripped.replace(/,/g, '');
  } else {
    cleaned = stripped.replace(/[^0-9.]/g, '');
  }
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  const val = Math.round(n);
  return negative ? -val : val;
}

/**
 * Evaluate the A4 / Bank Account Verification Fail-Closed gate.
 * - Live + unverified -> 423 SUPPLIER_BANK_UNVERIFIED (read-only allowed, writes blocked).
 * - Pilot + unverified -> allowedWrite=true (pilotBypass=true) so all business flows can be tested.
 */
export function evaluateAgKkBankVerificationGate({
  supplierCode = 'AG',
  dataEnv = 'pilot',
  sheetA4Text = '',
  bankProfile = null,
  config = null
} = {}) {
  const code = normalizeAgKkSupplierCode(supplierCode) || 'AG';
  const meta = AGKK_SUPPLIERS[code];
  const envMode = String(dataEnv || 'pilot').trim().toLowerCase() === 'live' ? 'live' : 'pilot';
  const a4Str = sanitizeOpsText(sheetA4Text || '', 240);
  const a4HasUnverified = isBankUnverifiedMarker(a4Str);

  const cfgMap = config?.agkkBankVerification && typeof config.agkkBankVerification === 'object'
    ? config.agkkBankVerification
    : (config?.financeLiveConfig?.agkkBankVerification && typeof config.financeLiveConfig.agkkBankVerification === 'object'
      ? config.financeLiveConfig.agkkBankVerification
      : {});
  const cfgEntry = cfgMap[code] && typeof cfgMap[code] === 'object' ? cfgMap[code] : null;

  const profileStatus = String(
    bankProfile?.bankAccountVerificationStatus
    || cfgEntry?.status
    || ''
  ).trim().toUpperCase();
  const hasExplicitVerified = (
    (profileStatus === 'VERIFIED' && (Boolean(bankProfile?.bankAccountNumber) || bankProfile?.verified === true || cfgEntry?.verified === true))
    || cfgEntry?.verified === true
  );

  // Fail-Closed: A4 containing "CHƯA XÁC MINH" ALWAYS forces unverified; otherwise require explicit VERIFIED.
  const isBankUnverified = a4HasUnverified || !hasExplicitVerified;
  const warningMessage = isBankUnverified
    ? `STK của ${meta.shortLabel} chưa được xác minh${a4HasUnverified ? ` (ô A4 đang ghi "${AGKK_BANK_UNVERIFIED_MARKER}")` : ''}. Trên Live hệ thống khóa ghi sổ thật (chỉ cho xem) cho tới khi Kế toán tổng hợp / Founder xác minh và duyệt riêng.`
    : '';

  if (envMode === 'live' && isBankUnverified) {
    return {
      ok: false,
      allowedWrite: false,
      autoTopupAllowed: false,
      blocked: true,
      liveWriteLocked: true,
      isBankUnverified: true,
      pilotBypass: false,
      status: 423,
      code: 'SUPPLIER_BANK_UNVERIFIED',
      supplierCode: code,
      sheetA4Text: a4Str,
      verificationStatus: 'UNVERIFIED',
      message: warningMessage,
      warningMessage
    };
  }

  return {
    ok: true,
    allowedWrite: true,
    autoTopupAllowed: !isBankUnverified,
    blocked: false,
    liveWriteLocked: false,
    isBankUnverified,
    pilotBypass: envMode !== 'live' && isBankUnverified,
    status: 200,
    code: isBankUnverified ? 'PILOT_UNVERIFIED_TEST_ALLOWED' : 'VERIFIED',
    supplierCode: code,
    sheetA4Text: a4Str,
    verificationStatus: isBankUnverified ? 'UNVERIFIED' : 'VERIFIED',
    message: '',
    warningMessage
  };
}

/**
 * Parse raw Sheet rows (starting from row 1 = index 0) of tab "ĐỐI SOÁT AG" or "ĐỐI SOÁT KK".
 * - Checks cell A4 (row 4, index 3) for "CHƯA XÁC MINH".
 * - Scans data rows >= row 7 (index >= 6) for "Số dư đầu kỳ" rows and existing sync keys (col L, M).
 * - Flags Fail-Closed 409 DUPLICATE_OPENING_BALANCE_ROW when >= 2 opening balance rows exist.
 */
export function parseAgKkSheetSnapshot(rawRows = [], { supplierCode = 'AG' } = {}) {
  const code = normalizeAgKkSupplierCode(supplierCode) || 'AG';
  const rows = Array.isArray(rawRows) ? rawRows : [];
  const row4 = Array.isArray(rows[3]) ? rows[3] : [];
  const a4Text = sanitizeOpsText(row4[0] ?? '', 240);
  const a4Unverified = isBankUnverifiedMarker(a4Text);

  const dataRows = [];
  const openingBalanceRows = [];
  const existingSyncKeys = new Map();

  for (let idx = AGKK_MIN_DATA_ROW - 1; idx < rows.length; idx += 1) {
    const r = Array.isArray(rows[idx]) ? rows[idx] : [];
    const rowIndex = idx + 1;
    const colsAG = [0, 1, 2, 3, 4, 5, 6].map((i) => sanitizeOpsText(r[i] ?? '', 240));
    const hasContent = colsAG.some(Boolean) || Boolean(sanitizeOpsText(r[11] ?? '', 80)) || Boolean(sanitizeOpsText(r[12] ?? '', 80));
    if (!hasContent) continue;

    const colA = colsAG[0]; // Ngày
    const colB = colsAG[1]; // Loại nghiệp vụ / Diễn giải
    const colC = colsAG[2]; // Mã đơn nội bộ / Mô tả
    const colD = colsAG[3]; // Mã NCC / Số tiền / Nội dung
    const colE = colsAG[4];
    const colF = colsAG[5];
    const colG = colsAG[6];
    const colH = sanitizeOpsText(r[7] ?? '', 120); // Trạng thái web
    const colI = sanitizeOpsText(r[8] ?? '', 80);  // Mã phiếu chi
    const colJ = sanitizeOpsText(r[9] ?? '', 120); // Kiểm tra
    const colK = sanitizeOpsText(r[10] ?? '', 300); // Ghi chú (PROTECTED - NEVER WRITE)
    const colL = sanitizeOpsText(r[11] ?? '', 120); // ID phân bổ
    const colM = sanitizeOpsText(r[12] ?? '', 120); // Mã dòng sao kê

    const isOpening = [colB, colC, colD].some((cell) => isOpeningBalanceLabel(cell));
    const parsedRow = {
      rowIndex,
      supplierCode: code,
      colsAG,
      colA,
      colB,
      colC,
      colD,
      colE,
      colF,
      colG,
      colH,
      colI,
      colJ,
      colK,
      colL,
      colM,
      isOpeningBalance: isOpening
    };
    dataRows.push(parsedRow);
    if (isOpening) {
      openingBalanceRows.push(parsedRow);
    }
    if (colL || colM) {
      const syncKey = `${code}__${colL.toUpperCase()}__${colM.toUpperCase()}`;
      existingSyncKeys.set(syncKey, rowIndex);
    }
  }

  const duplicateOpeningBalance = openingBalanceRows.length >= 2;
  return {
    supplierCode: code,
    a4Text,
    a4Unverified,
    dataRows,
    openingBalanceRows,
    openingBalanceCount: openingBalanceRows.length,
    duplicateOpeningBalance,
    errorCode: duplicateOpeningBalance ? 'DUPLICATE_OPENING_BALANCE_ROW' : '',
    status: duplicateOpeningBalance ? 409 : 200,
    existingSyncKeys
  };
}

/**
 * Enforce single "Số dư đầu kỳ" row invariant per supplier (Fail-Closed 409 DUPLICATE_OPENING_BALANCE_ROW).
 */
export function validateAgKkOpeningBalanceUniqueness(transactions = [], { supplierCode = 'AG', incomingTxType = '', incomingIdemKey = '' } = {}) {
  const code = normalizeAgKkSupplierCode(supplierCode);
  const postedOpening = (Array.isArray(transactions) ? transactions : []).filter((tx) => {
    if (!tx || typeof tx !== 'object') return false;
    if (normalizeAgKkSupplierCode(tx.supplierCode) !== code) return false;
    const st = String(tx.status || 'posted').trim().toLowerCase();
    if (INACTIVE_TX_STATUSES.has(st)) return false;
    return normalizeAgKkTxType(tx.txType) === AGKK_TX_TYPES.OPENING_BALANCE;
  });

  const existingSameIdem = incomingIdemKey
    ? postedOpening.some((tx) => String(tx.idemKey || tx.id || '') === String(incomingIdemKey))
    : false;
  const totalCount = postedOpening.length + (incomingTxType === AGKK_TX_TYPES.OPENING_BALANCE && !existingSameIdem ? 1 : 0);

  if (totalCount >= 2) {
    return {
      ok: false,
      status: 409,
      code: 'DUPLICATE_OPENING_BALANCE_ROW',
      count: totalCount,
      supplierCode: code,
      message: `Phát hiện ${totalCount} dòng "${AGKK_OPENING_BALANCE_LABEL}" cho NCC ${code}. Mỗi NCC chỉ được có tối đa 1 dòng nghiệp vụ "${AGKK_OPENING_BALANCE_LABEL}" (tuyệt đối không ghi đè ô A3).`
    };
  }
  return {
    ok: true,
    status: 200,
    code: 'OK',
    count: totalCount,
    supplierCode: code
  };
}

/**
 * Deterministic idempotency key for AG/KK ledger transactions.
 * Uses NCC + Column L (allocationId) + Column M (statementRowId) when present,
 * otherwise clientRequestId or canonical business tuple.
 */
export function buildAgKkTransactionIdemKey({
  dataEnv = 'pilot',
  supplierCode = 'AG',
  txType = '',
  clientRequestId = '',
  allocationId = '',
  statementRowId = '',
  orderCode = '',
  amountVnd = 0,
  txDate = ''
} = {}) {
  const env = String(dataEnv || 'pilot').trim().toLowerCase() === 'live' ? 'live' : 'pilot';
  const code = normalizeAgKkSupplierCode(supplierCode) || 'AG';
  const type = normalizeAgKkTxType(txType) || 'TX';
  const alloc = cleanOpsDocId(String(allocationId || '').trim().toUpperCase(), 48);
  const stmt = cleanOpsDocId(String(statementRowId || '').trim().toUpperCase(), 48);
  if (alloc || stmt) {
    return cleanOpsDocId(`agkk_${env}_${code}_${alloc || 'NA'}_${stmt || 'NA'}`, 120);
  }
  const reqId = cleanOpsDocId(String(clientRequestId || '').trim(), 64);
  if (reqId) {
    return cleanOpsDocId(`agkk_${env}_${code}_${reqId}`, 120);
  }
  const ord = cleanOpsDocId(String(orderCode || '').trim().toUpperCase(), 32) || 'NOORD';
  const dt = cleanOpsDocId(String(txDate || '').trim(), 16) || 'NODATE';
  const amt = Math.abs(Math.round(Number(amountVnd) || 0));
  return cleanOpsDocId(`agkk_${env}_${code}_${type}_${dt}_${ord}_${amt}`, 120);
}

/**
 * Validate and normalize an incoming AG/KK ledger transaction.
 * Enforces:
 * - No write to A3 or rowIndex < 7 (400 FORBIDDEN_PROTECTED_ROW_WRITE)
 * - No duplicate OPENING_BALANCE row (409 DUPLICATE_OPENING_BALANCE_ROW)
 * - Adjustment requires reason + evidenceRef + approvedBy (400 ADJUSTMENT_REQUIRES_REASON_EVIDENCE_APPROVER)
 * - Exact accounting flags for TOPUP, ALLOCATE (single or multi-order), REFUND_ALLOCATION, SUPPLIER_REFUND, ADJUSTMENT.
 */
export function validateAgKkTransactionInput(input = {}, { existingTransactions = [], dataEnv = 'pilot' } = {}) {
  const raw = input && typeof input === 'object' ? input : {};
  const supplierCode = normalizeAgKkSupplierCode(raw.supplierCode || raw.supplier || '');
  if (!supplierCode) {
    return { ok: false, status: 400, code: 'INVALID_AGKK_SUPPLIER', message: 'Mã NCC quỹ tiền chỉ hỗ trợ AG hoặc KK.' };
  }

  // Strictly forbid targeting A3:G3 or any protected header/formula row (< 7)
  const rawTargetRef = String(raw.targetCell || raw.targetRange || raw.cell || raw.range || '').trim();
  if (rawTargetRef) {
    const strippedTarget = rawTargetRef.includes('!') ? rawTargetRef.split('!').pop().trim() : rawTargetRef;
    const upperTarget = foldViUpper(strippedTarget).replace(/\s+/g, '');
    const cellRangeMatch = /^([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?$/.exec(upperTarget);
    if (cellRangeMatch) {
      const startRowNum = cellRangeMatch[2] ? Number(cellRangeMatch[2]) : 1;
      const endRowNum = cellRangeMatch[4] ? Number(cellRangeMatch[4]) : (cellRangeMatch[2] ? Number(cellRangeMatch[2]) : 1);
      if (startRowNum < AGKK_MIN_DATA_ROW || endRowNum < AGKK_MIN_DATA_ROW) {
        return {
          ok: false,
          status: 400,
          code: 'FORBIDDEN_PROTECTED_ROW_WRITE',
          message: `Cấm ghi đè vùng tổng hợp/tiêu đề được bảo vệ "${rawTargetRef}" (bảo vệ tuyệt đối ${AGKK_PROTECTED_SUMMARY_RANGE} và hàng 1..6). Số dư đầu kỳ phải đi qua dòng nghiệp vụ "${AGKK_OPENING_BALANCE_LABEL}" từ hàng >= ${AGKK_MIN_DATA_ROW}.`
        };
      }
      const c1 = colLetterToNumber(cellRangeMatch[1]);
      const c2 = colLetterToNumber(cellRangeMatch[3] || cellRangeMatch[1]);
      for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c += 1) {
        const col = numberToColLetter(c);
        if (PROTECTED_COL_SET.has(col) || !ALLOWED_WRITE_COL_SET.has(col)) {
          return {
            ok: false,
            status: 400,
            code: 'FORBIDDEN_PROTECTED_COLUMN_WRITE',
            message: `Cấm ghi cột "${col}" trong vùng "${rawTargetRef}". Chỉ được ghi kết quả Web vào H:J và L:M từ hàng >= ${AGKK_MIN_DATA_ROW}.`
          };
        }
      }
    }
  }
  if (raw.sheetRowIndex !== undefined && raw.sheetRowIndex !== null && raw.sheetRowIndex !== '') {
    const rowIdx = Math.floor(Number(raw.sheetRowIndex));
    if (!Number.isFinite(rowIdx) || rowIdx < AGKK_MIN_DATA_ROW) {
      return {
        ok: false,
        status: 400,
        code: 'FORBIDDEN_PROTECTED_ROW_WRITE',
        message: `Chỉ được ghi/tham chiếu từ hàng ${AGKK_MIN_DATA_ROW} trở đi (bảo toàn A2:G3, A4 và tiêu đề hàng 6).`
      };
    }
  }

  const txType = normalizeAgKkTxType(raw.txType || raw.type || raw.label || '');
  if (!txType) {
    return { ok: false, status: 400, code: 'INVALID_AGKK_TX_TYPE', message: 'Loại giao dịch quỹ AG/KK không hợp lệ.' };
  }

  const vnToday = getVnDateParts().isoDate;
  const txDate = /^\d{4}-\d{2}-\d{2}/.test(String(raw.txDate || '').trim())
    ? String(raw.txDate).trim().slice(0, 10)
    : (raw.period ? `${normalizeAgKkPeriod(raw.period)}-01` : vnToday);
  const period = normalizeAgKkPeriod(raw.period || txDate, txDate);

  // Support multi-order allocations array for ALLOCATE (e.g. 20tr + 15tr = 35tr)
  const rawAllocations = Array.isArray(raw.allocations) ? raw.allocations : [];
  const normalizedAllocations = [];
  if (txType === AGKK_TX_TYPES.ALLOCATE && rawAllocations.length > 0) {
    for (const a of rawAllocations) {
      if (!a || typeof a !== 'object') continue;
      const ordCode = sanitizeOpsText(String(a.orderCode || '').trim().toUpperCase(), 40);
      const aAmt = parseNumericVnd(a.amountVnd ?? a.amount);
      if (!ordCode || !aAmt || aAmt <= 0) {
        return {
          ok: false,
          status: 400,
          code: 'INVALID_ALLOCATION_ITEM',
          message: 'Mỗi dòng phân bổ phải có mã đơn hợp lệ và số tiền > 0.'
        };
      }
      normalizedAllocations.push({
        orderCode: ordCode,
        amountVnd: Math.abs(aAmt),
        pcVoucherNo: sanitizeOpsText(String(a.pcVoucherNo || raw.pcVoucherNo || '').trim().toUpperCase(), 40),
        allocationId: sanitizeOpsText(String(a.allocationId || '').trim(), 64),
        approved: a.approved !== false
      });
    }
  }

  const parsedAmount = normalizedAllocations.length > 0
    ? normalizedAllocations.reduce((sum, x) => sum + x.amountVnd, 0)
    : parseNumericVnd(raw.amountVnd ?? raw.amount);

  if (parsedAmount === null) {
    return { ok: false, status: 400, code: 'INVALID_AMOUNT', message: 'Số tiền giao dịch không hợp lệ.' };
  }

  let amountVnd = Math.abs(parsedAmount);
  let signedAmountVnd = 0;

  if (txType === AGKK_TX_TYPES.ADJUSTMENT) {
    const dir = foldViUpper(raw.adjustmentDirection || raw.direction || '');
    if (parsedAmount === 0) {
      return { ok: false, status: 400, code: 'INVALID_ADJUSTMENT_AMOUNT', message: 'Số tiền điều chỉnh phải khác 0.' };
    }
    if (dir === 'DECREASE' || dir === 'MINUS' || dir === 'OUT' || dir === 'GIAM') {
      signedAmountVnd = -Math.abs(parsedAmount);
    } else if (dir === 'INCREASE' || dir === 'PLUS' || dir === 'IN' || dir === 'TANG') {
      signedAmountVnd = Math.abs(parsedAmount);
    } else {
      signedAmountVnd = parsedAmount;
    }
    amountVnd = Math.abs(signedAmountVnd);
    const reason = sanitizeOpsText(raw.reason || '', 400);
    const evidenceRef = sanitizeOpsText(raw.evidenceRef || raw.evidence || raw.documentRef || '', 240);
    const approvedBy = sanitizeOpsText(raw.approvedBy || raw.approver || '', 120);
    if (!reason || !evidenceRef || !approvedBy) {
      return {
        ok: false,
        status: 400,
        code: 'ADJUSTMENT_REQUIRES_REASON_EVIDENCE_APPROVER',
        message: 'Điều chỉnh tăng/giảm quỹ bắt buộc có đầy đủ Lý do, Chứng từ và Người duyệt.'
      };
    }
  } else if (txType === AGKK_TX_TYPES.OPENING_BALANCE) {
    // Opening balance can be 0 or positive (or negative if overdrawn prior period)
    signedAmountVnd = parsedAmount;
    amountVnd = Math.abs(parsedAmount);
  } else {
    if (parsedAmount <= 0) {
      return { ok: false, status: 400, code: 'INVALID_AMOUNT', message: 'Số tiền nghiệp vụ phải lớn hơn 0.' };
    }
    if (txType === AGKK_TX_TYPES.TOPUP || txType === AGKK_TX_TYPES.REFUND_ALLOCATION) {
      signedAmountVnd = Math.abs(parsedAmount);
    } else {
      // ALLOCATE & SUPPLIER_REFUND reduce fund balance
      signedAmountVnd = -Math.abs(parsedAmount);
    }
  }

  const orderCode = sanitizeOpsText(
    String(raw.orderCode || normalizedAllocations[0]?.orderCode || '').trim().toUpperCase(),
    40
  );
  const allocationId = sanitizeOpsText(String(raw.allocationId || '').trim(), 64);
  const statementRowId = sanitizeOpsText(String(raw.statementRowId || '').trim(), 64);
  const pcVoucherNo = sanitizeOpsText(String(raw.pcVoucherNo || normalizedAllocations[0]?.pcVoucherNo || '').trim().toUpperCase(), 40);
  const bankStatementCreditMatched = Boolean(raw.bankStatementCreditMatched === true || raw.bankCreditMatched === true);
  const bankStatementDebitMatched = txType === AGKK_TX_TYPES.TOPUP
    ? (raw.bankStatementDebitMatched !== false)
    : false;

  const idemKey = buildAgKkTransactionIdemKey({
    dataEnv,
    supplierCode,
    txType,
    clientRequestId: raw.clientRequestId || '',
    allocationId,
    statementRowId,
    orderCode,
    amountVnd,
    txDate
  });

  // Fail-Closed duplicate opening balance guard
  const openingCheck = validateAgKkOpeningBalanceUniqueness(existingTransactions, {
    supplierCode,
    incomingTxType: txType,
    incomingIdemKey: idemKey
  });
  if (!openingCheck.ok) {
    return openingCheck;
  }

  const cashflowRule = doesAgKkTxGenerateBankCashflow(txType, { bankStatementCreditMatched });
  const createsBankDebit = cashflowRule.createsBankDebit;
  const createsBankCredit = cashflowRule.createsBankCredit;
  const linksPcOnce = txType === AGKK_TX_TYPES.ALLOCATE;
  const bankCashflowImpactVnd = createsBankDebit
    ? -amountVnd
    : (createsBankCredit ? amountVnd : 0);

  return {
    ok: true,
    idemKey,
    normalized: {
      recordType: 'tx',
      idemKey,
      dataEnv: String(dataEnv || 'pilot').trim().toLowerCase() === 'live' ? 'live' : 'pilot',
      supplierCode,
      txType,
      txLabel: AGKK_TX_LABELS[txType] || txType,
      txDate,
      period,
      amountVnd,
      signedAmountVnd,
      orderCode,
      orderCodes: normalizedAllocations.length > 0
        ? normalizedAllocations.map((x) => x.orderCode)
        : (orderCode ? [orderCode] : []),
      allocations: normalizedAllocations,
      allocationId,
      statementRowId,
      pcVoucherNo,
      sheetRowIndex: raw.sheetRowIndex ? Math.floor(Number(raw.sheetRowIndex)) : null,
      bankStatementDebitMatched,
      bankStatementCreditMatched,
      createsBankDebit,
      createsBankCredit,
      linksPcOnce,
      bankCashflowImpactVnd,
      reason: sanitizeOpsText(raw.reason || '', 400),
      evidenceRef: sanitizeOpsText(raw.evidenceRef || raw.evidence || raw.documentRef || '', 240),
      approvedBy: sanitizeOpsText(raw.approvedBy || raw.approver || '', 120),
      note: sanitizeOpsText(raw.note || raw.subtitle || '', 300),
      status: 'posted'
    }
  };
}

/**
 * Compute the 7 canonical AG/KK metrics matching File ĐỐI SOÁT 2027 A2:G3.
 * - Strictly isolates by supplierCode (AG vs KK) and period (carries forward < period, ignores > period).
 * - Throws/returns Fail-Closed 409 DUPLICATE_OPENING_BALANCE_ROW if >= 2 opening balance rows exist.
 * - Returns hasData=false and null metrics when no posted transactions exist up to period.
 */
export function computeAgKkLedgerSummary({
  supplierCode = 'AG',
  period = '',
  transactions = [],
  supplierReport = null,
  strictOpeningNull = false,
  includeTestData = false
} = {}) {
  const code = normalizeAgKkSupplierCode(supplierCode);
  if (!code) {
    return { ok: false, status: 400, code: 'INVALID_AGKK_SUPPLIER', message: 'Mã NCC quỹ tiền không hợp lệ.' };
  }
  const targetPeriod = normalizeAgKkPeriod(period);

  const filteredTransactions = (Array.isArray(transactions) ? transactions : []).filter((tx) => {
    if (!tx || typeof tx !== 'object') return false;
    if (includeTestData !== true && isRecordTestData(tx)) return false;
    return true;
  });

  const dupCheck = validateAgKkOpeningBalanceUniqueness(filteredTransactions, { supplierCode: code });
  if (!dupCheck.ok) {
    return dupCheck;
  }

  const supplierPosted = filteredTransactions.filter((tx) => {
    if (!tx || typeof tx !== 'object') return false;
    if (normalizeAgKkSupplierCode(tx.supplierCode) !== code) return false;
    const st = String(tx.status || 'posted').trim().toLowerCase();
    if (INACTIVE_TX_STATUSES.has(st)) return false;
    return Boolean(normalizeAgKkTxType(tx.txType));
  });

  const upToPeriod = [];
  const inPeriod = [];
  let carryForwardVnd = 0;
  let hasPriorPeriodTx = false;
  let periodOpeningRowVnd = 0;
  let hasExplicitOpeningRow = false;
  let topupVnd = 0;
  let allocatedVnd = 0;
  let refundAllocationVnd = 0;
  let supplierRefundVnd = 0;
  let netAdjustmentVnd = 0;
  let bankDebitTotalVnd = 0;
  let bankCreditTotalVnd = 0;
  let bankDebitCount = 0;
  let bankCreditCount = 0;

  for (const tx of supplierPosted) {
    const txPeriod = normalizeAgKkPeriod(tx.period || tx.txDate || '');
    if (txPeriod > targetPeriod) continue; // Strictly exclude future periods
    upToPeriod.push(tx);

    const type = normalizeAgKkTxType(tx.txType);
    const absAmt = Math.abs(Math.round(Number(tx.amountVnd ?? tx.amount ?? 0) || 0));
    const signedAmt = tx.signedAmountVnd !== undefined && tx.signedAmountVnd !== null
      ? Math.round(Number(tx.signedAmountVnd) || 0)
      : (
        type === AGKK_TX_TYPES.ALLOCATE || type === AGKK_TX_TYPES.SUPPLIER_REFUND
          ? -absAmt
          : (type === AGKK_TX_TYPES.ADJUSTMENT || type === AGKK_TX_TYPES.OPENING_BALANCE
            ? Math.round(Number(tx.amountVnd ?? tx.amount ?? 0) || 0)
            : absAmt)
      );

    if (txPeriod < targetPeriod) {
      // Carry forward prior period balance into selected month's opening balance
      carryForwardVnd += signedAmt;
      hasPriorPeriodTx = true;
      continue;
    }

    // txPeriod === targetPeriod
    inPeriod.push(tx);
    if (type === AGKK_TX_TYPES.OPENING_BALANCE) {
      periodOpeningRowVnd += signedAmt;
      hasExplicitOpeningRow = true;
    } else if (type === AGKK_TX_TYPES.TOPUP) {
      topupVnd += absAmt;
      bankDebitTotalVnd += absAmt;
      bankDebitCount += 1;
    } else if (type === AGKK_TX_TYPES.ALLOCATE) {
      allocatedVnd += absAmt;
    } else if (type === AGKK_TX_TYPES.REFUND_ALLOCATION) {
      refundAllocationVnd += absAmt;
    } else if (type === AGKK_TX_TYPES.SUPPLIER_REFUND) {
      supplierRefundVnd += absAmt;
      if (tx.bankStatementCreditMatched === true || tx.createsBankCredit === true) {
        bankCreditTotalVnd += absAmt;
        bankCreditCount += 1;
      }
    } else if (type === AGKK_TX_TYPES.ADJUSTMENT) {
      netAdjustmentVnd += signedAmt;
    }
  }

  const hasData = upToPeriod.length > 0;
  const hasConfirmedOpeningBalance = hasPriorPeriodTx || hasExplicitOpeningRow;
  const reportedRaw = supplierReport && typeof supplierReport === 'object'
    ? (supplierReport.reportedBalanceVnd ?? supplierReport.supplierReportedBalanceVnd ?? null)
    : null;
  const hasSupplierReport = reportedRaw !== null && reportedRaw !== undefined && reportedRaw !== '' && Number.isFinite(Number(reportedRaw));
  const supplierReportedBalanceVnd = hasSupplierReport ? Math.round(Number(reportedRaw)) : null;

  if (!hasData) {
    return {
      ok: true,
      supplierCode: code,
      period: targetPeriod,
      hasData: false,
      hasConfirmedOpeningBalance: false,
      emptyStateLabel: 'Chưa có dữ liệu',
      summary: {
        openingBalanceVnd: null,
        openingDisplayLabel: '—',
        topupVnd: null,
        allocatedVnd: null,
        refundAllocationVnd: null,
        supplierRefundVnd: null,
        netAdjustmentVnd: null,
        closingBalanceVnd: null,
        bankDebitTotalVnd: 0,
        bankCreditTotalVnd: 0,
        bankDebitCount: 0,
        bankCreditCount: 0,
        supplierReportedBalanceVnd,
        balanceDiffVnd: null,
        balanceDiffLabel: supplierReportedBalanceVnd === null ? 'Chưa nhập báo cáo' : 'Chưa có dữ liệu'
      },
      periodTransactions: []
    };
  }

  const rawOpeningVnd = carryForwardVnd + periodOpeningRowVnd;
  const openingBalanceVnd = (strictOpeningNull && !hasConfirmedOpeningBalance) ? null : rawOpeningVnd;
  const effectiveOpeningForClosing = openingBalanceVnd ?? 0;
  const closingBalanceVnd = effectiveOpeningForClosing + topupVnd - allocatedVnd + refundAllocationVnd - supplierRefundVnd + netAdjustmentVnd;
  const balanceDiffVnd = supplierReportedBalanceVnd === null
    ? null
    : (closingBalanceVnd - supplierReportedBalanceVnd);

  // Sort period transactions newest-first for UI display
  const sortedPeriodTx = [...inPeriod].sort((a, b) => {
    const da = String(a.txDate || '');
    const db = String(b.txDate || '');
    if (db !== da) return db.localeCompare(da);
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });

  return {
    ok: true,
    supplierCode: code,
    period: targetPeriod,
    hasData: true,
    hasConfirmedOpeningBalance,
    emptyStateLabel: '',
    summary: {
      openingBalanceVnd,
      openingDisplayLabel: openingBalanceVnd === null ? '—' : String(openingBalanceVnd),
      topupVnd,
      allocatedVnd,
      refundAllocationVnd,
      supplierRefundVnd,
      netAdjustmentVnd,
      closingBalanceVnd,
      bankDebitTotalVnd,
      bankCreditTotalVnd,
      bankDebitCount,
      bankCreditCount,
      supplierReportedBalanceVnd,
      balanceDiffVnd,
      balanceDiffLabel: balanceDiffVnd === null ? 'Chưa nhập báo cáo' : ''
    },
    periodTransactions: sortedPeriodTx
  };
}

/**
 * Deterministic deduplication key for imported supplier report rows so re-importing the same report
 * twice produces 0 duplicates.
 */
export function buildAgKkReportRowDedupKey({
  supplierCode = 'AG',
  period = '',
  orderCode = '',
  supplierRefCode = '',
  txDate = '',
  amountVnd = 0,
  direction = 'DEDUCT'
} = {}) {
  const code = normalizeAgKkSupplierCode(supplierCode) || 'AG';
  const per = normalizeAgKkPeriod(period);
  const ord = cleanOpsDocId(String(orderCode || '').trim().toUpperCase(), 40) || 'NOORD';
  const ref = cleanOpsDocId(String(supplierRefCode || '').trim().toUpperCase(), 48) || 'NOREF';
  const dt = cleanOpsDocId(String(txDate || '').trim().slice(0, 10), 16) || 'NODATE';
  const dir = foldViUpper(direction || 'DEDUCT').replace(/[^A-Z0-9]/g, '') || 'DEDUCT';
  const amt = Math.abs(Math.round(Number(amountVnd) || 0));
  return `${code}__${per}__${ord}__${ref}__${dt}__${dir}__${amt}`;
}

export function deduplicateAgKkSupplierReportRows({
  supplierCode = 'AG',
  period = '',
  existingRows = [],
  incomingRows = []
} = {}) {
  const code = normalizeAgKkSupplierCode(supplierCode) || 'AG';
  const per = normalizeAgKkPeriod(period);
  const existingList = Array.isArray(existingRows) ? existingRows : [];
  const seen = new Set();
  const merged = [];

  for (const row of existingList) {
    if (!row || typeof row !== 'object') continue;
    const key = row.dedupKey || buildAgKkReportRowDedupKey({ ...row, supplierCode: code, period: per });
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push({ ...row, dedupKey: key });
  }

  let importedCount = 0;
  let skippedDuplicates = 0;
  const newlyAdded = [];

  for (const raw of (Array.isArray(incomingRows) ? incomingRows : [])) {
    if (!raw || typeof raw !== 'object') continue;
    const orderCode = sanitizeOpsText(String(raw.orderCode || raw.internalOrderCode || '').trim().toUpperCase(), 40);
    const supplierRefCode = sanitizeOpsText(String(raw.supplierRefCode || raw.supplierCodeRef || raw.refCode || '').trim().toUpperCase(), 48);
    const amountVnd = Math.abs(parseNumericVnd(raw.amountVnd ?? raw.supplierReportedVnd ?? raw.amount) || 0);
    const txDate = sanitizeOpsText(String(raw.txDate || '').trim().slice(0, 10), 16);
    const direction = foldViUpper(raw.direction || 'DEDUCT') || 'DEDUCT';
    if (!orderCode && !supplierRefCode) continue;

    const dedupKey = buildAgKkReportRowDedupKey({
      supplierCode: code,
      period: per,
      orderCode,
      supplierRefCode,
      txDate,
      amountVnd,
      direction
    });
    if (seen.has(dedupKey)) {
      skippedDuplicates += 1;
      continue;
    }
    seen.add(dedupKey);
    const item = {
      dedupKey,
      supplierCode: code,
      period: per,
      orderCode,
      supplierRefCode,
      txDate,
      amountVnd,
      direction,
      sheetRowIndex: raw.sheetRowIndex ? Math.floor(Number(raw.sheetRowIndex)) : null,
      note: sanitizeOpsText(raw.note || '', 240)
    };
    merged.push(item);
    newlyAdded.push(item);
    importedCount += 1;
  }

  return {
    rows: merged,
    newlyAdded,
    importedCount,
    skippedDuplicates,
    totalCount: merged.length
  };
}

/**
 * Reconcile Times Web allocations against imported NCC report rows (Tab M05-02).
 * Unmatched discrepancies remain PENDING_REVIEW ("Chờ xử lý") and are NEVER auto-posted to ledger.
 */
export function reconcileAgKkOrdersWithReport({
  supplierCode = 'AG',
  period = '',
  transactions = [],
  reportRows = []
} = {}) {
  const code = normalizeAgKkSupplierCode(supplierCode) || 'AG';
  const targetPeriod = normalizeAgKkPeriod(period);

  // Aggregate Times recorded allocation amounts per orderCode in period
  const timesByOrder = new Map();
  for (const tx of (Array.isArray(transactions) ? transactions : [])) {
    if (!tx || typeof tx !== 'object') continue;
    if (normalizeAgKkSupplierCode(tx.supplierCode) !== code) continue;
    const st = String(tx.status || 'posted').trim().toLowerCase();
    if (INACTIVE_TX_STATUSES.has(st)) continue;
    if (normalizeAgKkPeriod(tx.period || tx.txDate || '') !== targetPeriod) continue;
    const type = normalizeAgKkTxType(tx.txType);
    if (type !== AGKK_TX_TYPES.ALLOCATE && type !== AGKK_TX_TYPES.REFUND_ALLOCATION) continue;

    const sign = type === AGKK_TX_TYPES.ALLOCATE ? 1 : -1;
    if (type === AGKK_TX_TYPES.ALLOCATE && Array.isArray(tx.allocations) && tx.allocations.length > 0) {
      for (const al of tx.allocations) {
        const ord = String(al.orderCode || '').trim().toUpperCase();
        if (!ord) continue;
        const prev = timesByOrder.get(ord) || {
          orderCode: ord,
          timesRecordedVnd: 0,
          pcVoucherNo: '',
          allocationId: '',
          statementRowId: '',
          sheetRowIndex: null,
          txIds: []
        };
        prev.timesRecordedVnd += Math.abs(Math.round(Number(al.amountVnd) || 0));
        if (!prev.pcVoucherNo && (al.pcVoucherNo || tx.pcVoucherNo)) prev.pcVoucherNo = al.pcVoucherNo || tx.pcVoucherNo;
        if (!prev.allocationId && (al.allocationId || tx.allocationId)) prev.allocationId = al.allocationId || tx.allocationId;
        if (!prev.statementRowId && tx.statementRowId) prev.statementRowId = tx.statementRowId;
        if (!prev.sheetRowIndex && tx.sheetRowIndex) prev.sheetRowIndex = tx.sheetRowIndex;
        prev.txIds.push(tx.id || tx.idemKey || '');
        timesByOrder.set(ord, prev);
      }
    } else if (tx.orderCode) {
      const ord = String(tx.orderCode).trim().toUpperCase();
      const prev = timesByOrder.get(ord) || {
        orderCode: ord,
        timesRecordedVnd: 0,
        pcVoucherNo: '',
        allocationId: '',
        statementRowId: '',
        sheetRowIndex: null,
        txIds: []
      };
      prev.timesRecordedVnd += sign * Math.abs(Math.round(Number(tx.amountVnd) || 0));
      if (!prev.pcVoucherNo && tx.pcVoucherNo) prev.pcVoucherNo = tx.pcVoucherNo;
      if (!prev.allocationId && tx.allocationId) prev.allocationId = tx.allocationId;
      if (!prev.statementRowId && tx.statementRowId) prev.statementRowId = tx.statementRowId;
      if (!prev.sheetRowIndex && tx.sheetRowIndex) prev.sheetRowIndex = tx.sheetRowIndex;
      prev.txIds.push(tx.id || tx.idemKey || '');
      timesByOrder.set(ord, prev);
    }
  }

  // Aggregate NCC report rows per orderCode / supplierRefCode
  const reportByKey = new Map();
  for (const row of (Array.isArray(reportRows) ? reportRows : [])) {
    if (!row || typeof row !== 'object') continue;
    const key = String(row.orderCode || row.supplierRefCode || '').trim().toUpperCase();
    if (!key) continue;
    const prev = reportByKey.get(key) || {
      orderCode: String(row.orderCode || '').trim().toUpperCase(),
      supplierRefCode: String(row.supplierRefCode || '').trim().toUpperCase(),
      supplierReportedVnd: 0,
      txDate: row.txDate || '',
      sheetRowIndex: row.sheetRowIndex || null,
      note: row.note || ''
    };
    prev.supplierReportedVnd += Math.abs(Math.round(Number(row.amountVnd) || 0));
    if (!prev.sheetRowIndex && row.sheetRowIndex) prev.sheetRowIndex = row.sheetRowIndex;
    if (!prev.note && row.note) prev.note = row.note;
    reportByKey.set(key, prev);
  }

  const allKeys = new Set([...timesByOrder.keys(), ...reportByKey.keys()]);
  const items = [];
  for (const key of allKeys) {
    const tRec = timesByOrder.get(key) || null;
    const rRec = reportByKey.get(key) || null;
    const timesRecordedVnd = tRec ? tRec.timesRecordedVnd : null;
    const supplierReportedVnd = rRec ? rRec.supplierReportedVnd : null;
    const matched = timesRecordedVnd !== null
      && supplierReportedVnd !== null
      && timesRecordedVnd === supplierReportedVnd;
    const diffVnd = (timesRecordedVnd ?? 0) - (supplierReportedVnd ?? 0);

    items.push({
      orderCode: tRec?.orderCode || rRec?.orderCode || key,
      supplierRefCode: rRec?.supplierRefCode || '',
      supplierCode: code,
      period: targetPeriod,
      timesRecordedVnd,
      supplierReportedVnd,
      diffVnd,
      status: matched ? 'MATCHED' : 'PENDING_REVIEW',
      statusLabel: matched ? 'Đã khớp' : 'Chờ xử lý',
      pcVoucherNo: tRec?.pcVoucherNo || '',
      allocationId: tRec?.allocationId || '',
      statementRowId: tRec?.statementRowId || '',
      sheetRowIndex: tRec?.sheetRowIndex || rRec?.sheetRowIndex || null,
      txDate: rRec?.txDate || '',
      note: rRec?.note || ''
    });
  }

  // Sort PENDING_REVIEW first so accountant spots discrepancies immediately (matching M05-02)
  items.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'PENDING_REVIEW' ? -1 : 1;
    return String(b.orderCode).localeCompare(String(a.orderCode));
  });

  const pendingCount = items.filter((i) => i.status === 'PENDING_REVIEW').length;
  const matchedCount = items.filter((i) => i.status === 'MATCHED').length;

  return {
    items,
    totalCount: items.length,
    matchedCount,
    pendingCount
  };
}

/**
 * Pre-write Anchor Check on columns A{r}:G{r} right before updating H{r}:J{r} and L{r}:M{r}.
 * Prevents writing to wrong/shifted row when someone inserted/sorted rows in Google Sheets.
 */
export function verifyAgKkPreWriteAnchor({
  rowIndex,
  actualRowAG = [],
  expectedAnchor = {}
} = {}) {
  const rIdx = Math.floor(Number(rowIndex));
  if (!Number.isFinite(rIdx) || rIdx < AGKK_MIN_DATA_ROW) {
    return {
      ok: false,
      status: 400,
      code: 'FORBIDDEN_PROTECTED_ROW_WRITE',
      message: `Hàng ${rowIndex} nằm trong vùng công thức/tiêu đề được bảo vệ (bắt buộc hàng >= ${AGKK_MIN_DATA_ROW}).`
    };
  }

  const actual = Array.isArray(actualRowAG) ? actualRowAG.slice(0, 7).map((v) => sanitizeOpsText(v ?? '', 240)) : [];
  const anchor = expectedAnchor && typeof expectedAnchor === 'object' ? expectedAnchor : {};
  const diffs = [];
  const joinedActualFold = foldViUpper(actual.join(' | '));

  if (anchor.date) {
    const expDate = foldViUpper(anchor.date);
    const actA = foldViUpper(actual[0] || '');
    if (!actA || (actA !== expDate && !joinedActualFold.includes(expDate))) {
      diffs.push({ field: 'date', expected: anchor.date, actual: actual[0] || '' });
    }
  }
  if (anchor.orderCode || anchor.internalOrderCode) {
    const expOrd = foldViUpper(anchor.orderCode || anchor.internalOrderCode);
    if (!joinedActualFold.includes(expOrd)) {
      diffs.push({ field: 'orderCode', expected: expOrd, actual: actual.join(' | ') });
    }
  }
  if (anchor.txLabel || anchor.description) {
    const expDesc = foldViUpper(anchor.txLabel || anchor.description);
    if (!joinedActualFold.includes(expDesc)) {
      diffs.push({ field: 'description', expected: expDesc, actual: actual.join(' | ') });
    }
  }
  if (anchor.amountVnd !== undefined && anchor.amountVnd !== null && anchor.amountVnd !== '') {
    const expAmt = Math.abs(Math.round(Number(anchor.amountVnd) || 0));
    const parsedNums = actual.map((c) => parseNumericVnd(c)).filter((n) => n !== null).map((n) => Math.abs(n));
    if (!parsedNums.includes(expAmt)) {
      diffs.push({ field: 'amountVnd', expected: expAmt, actual: actual.join(' | ') });
    }
  }
  if (Array.isArray(anchor.exactColsAG) && anchor.exactColsAG.length > 0) {
    for (let i = 0; i < Math.min(7, anchor.exactColsAG.length); i += 1) {
      if (anchor.exactColsAG[i] === undefined || anchor.exactColsAG[i] === null) continue;
      const expVal = foldViUpper(anchor.exactColsAG[i]);
      const actVal = foldViUpper(actual[i] || '');
      if (expVal !== actVal) {
        diffs.push({ field: `col_${String.fromCharCode(65 + i)}`, expected: anchor.exactColsAG[i], actual: actual[i] || '' });
      }
    }
  }

  if (diffs.length > 0) {
    return {
      ok: false,
      status: 409,
      code: 'SHEET_ANCHOR_MISMATCH',
      rowIndex: rIdx,
      diffs,
      message: `Hàng ${rIdx} trên Google Sheet đã thay đổi ở cột A:G — dừng ghi để bảo toàn dữ liệu.`
    };
  }

  return {
    ok: true,
    status: 200,
    code: 'ANCHOR_VERIFIED',
    rowIndex: rIdx,
    diffs: []
  };
}

function colLetterToNumber(col) {
  let n = 0;
  const up = String(col || '').toUpperCase();
  for (let i = 0; i < up.length; i += 1) {
    n = n * 26 + (up.charCodeAt(i) - 64);
  }
  return n;
}

function numberToColLetter(num) {
  let n = num;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/**
 * Validate that a Google Sheets values:batchUpdate payload strictly writes ONLY to:
 * - rows >= 7
 * - columns H, I, J, L, M (disjoint H:J and L:M — NEVER touching A..G, K, A2:G3, A4, or A6:M6!)
 */
export function assertAgKkBatchUpdateSafety(batchUpdatePayload) {
  const data = Array.isArray(batchUpdatePayload?.data) ? batchUpdatePayload.data : [];
  if (data.length === 0) {
    throw Object.assign(new Error('Batch update payload has no ranges.'), {
      status: 400,
      code: 'EMPTY_BATCH_UPDATE'
    });
  }

  const rangeWithTabRe = /^(?:(?:'[^']+'|[^!]+)!)?([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?$/i;

  for (const item of data) {
    const rangeStr = String(item?.range || '').trim();
    const m = rangeWithTabRe.exec(rangeStr);
    if (!m) {
      throw Object.assign(new Error(`Invalid Sheet range: ${rangeStr}`), {
        status: 400,
        code: 'FORBIDDEN_SHEET_RANGE_WRITE'
      });
    }
    const startCol = m[1].toUpperCase();
    const hasStartRow = Boolean(m[2]);
    const endCol = (m[3] || m[1]).toUpperCase();
    const hasEndRow = Boolean(m[4]);

    // Unbounded column ranges (e.g. A:G or H:J without row index) would overlap protected rows 1..6 (A3:G3)
    if (!hasStartRow || (m[3] && !hasEndRow)) {
      throw Object.assign(
        new Error(`Unbounded row range "${rangeStr}" blocked to protect summary row ${AGKK_PROTECTED_SUMMARY_RANGE} and rows 1..6.`),
        {
          status: 400,
          code: 'FORBIDDEN_PROTECTED_ROW_WRITE'
        }
      );
    }
    const startRow = Number(m[2]);
    const endRow = Number(m[4] || startRow);

    if (startRow < AGKK_MIN_DATA_ROW || endRow < AGKK_MIN_DATA_ROW) {
      throw Object.assign(
        new Error(`Protected row write blocked (${rangeStr}). Summary row ${AGKK_PROTECTED_SUMMARY_RANGE} and rows 1..6 are read-only; must be >= row ${AGKK_MIN_DATA_ROW}.`),
        {
          status: 400,
          code: 'FORBIDDEN_PROTECTED_ROW_WRITE'
        }
      );
    }
    const cStart = colLetterToNumber(startCol);
    const cEnd = colLetterToNumber(endCol);
    if (cEnd < cStart) {
      throw Object.assign(new Error(`Invalid column span (${rangeStr}).`), {
        status: 400,
        code: 'FORBIDDEN_SHEET_RANGE_WRITE'
      });
    }
    for (let c = cStart; c <= cEnd; c += 1) {
      const col = numberToColLetter(c);
      if (PROTECTED_COL_SET.has(col) || !ALLOWED_WRITE_COL_SET.has(col)) {
        throw Object.assign(
          new Error(`Protected column "${col}" write blocked in range "${rangeStr}". Only H:J and L:M are writable.`),
          {
            status: 400,
            code: 'FORBIDDEN_PROTECTED_COLUMN_WRITE',
            payload: { forbiddenColumn: col, range: rangeStr }
          }
        );
      }
    }
  }
  return { ok: true, rangeCount: data.length };
}

/**
 * Build narrow 2-range disjoint values:batchUpdate payload for AG/KK reconciliation write-back:
 *   - H{r}:J{r}: [webStatus, pcVoucherNo, checkStatus]
 *   - L{r}:M{r}: [allocationId, statementRowId]
 * Strictly skips column K (Ghi chú) and all columns A:G / rows 1..6.
 */
export function buildAgKkSheetBatchUpdate({
  supplierCode = 'AG',
  sheetTab = '',
  rowWrites = []
} = {}) {
  const code = normalizeAgKkSupplierCode(supplierCode) || 'AG';
  const meta = AGKK_SUPPLIERS[code];
  const tabName = sanitizeOpsText(sheetTab || meta.tabName, 80) || meta.tabName;
  const list = Array.isArray(rowWrites) ? rowWrites : [];

  if (list.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'NO_SHEET_ROWS_TO_WRITE',
      message: 'Không có dòng đối soát nào để ghi trả lên Google Sheet.'
    };
  }

  const data = [];
  const verifiedAnchors = [];

  for (const w of list) {
    const rIdx = Math.floor(Number(w?.rowIndex));
    if (!Number.isFinite(rIdx) || rIdx < AGKK_MIN_DATA_ROW) {
      return {
        ok: false,
        status: 400,
        code: 'FORBIDDEN_PROTECTED_ROW_WRITE',
        message: `Cấm ghi đè hàng ${w?.rowIndex}. Chỉ được ghi từ hàng ${AGKK_MIN_DATA_ROW} trở đi.`
      };
    }

    if (w.expectedAnchor || w.actualRowAG) {
      const anchorRes = verifyAgKkPreWriteAnchor({
        rowIndex: rIdx,
        actualRowAG: w.actualRowAG || [],
        expectedAnchor: w.expectedAnchor || {}
      });
      if (!anchorRes.ok) return anchorRes;
      verifiedAnchors.push({ rowIndex: rIdx, verified: true });
    }

    const webStatus = sanitizeOpsText(w.webStatus ?? w.valuesHJ?.[0] ?? '', 120);
    const pcVoucherNo = sanitizeOpsText(w.pcVoucherNo ?? w.valuesHJ?.[1] ?? '', 80);
    const checkStatus = sanitizeOpsText(w.checkStatus ?? w.valuesHJ?.[2] ?? '', 120);
    const allocationId = sanitizeOpsText(w.allocationId ?? w.valuesLM?.[0] ?? '', 120);
    const statementRowId = sanitizeOpsText(w.statementRowId ?? w.valuesLM?.[1] ?? '', 120);

    // Strictly 2 disjoint ranges per row — NEVER merges across column K!
    data.push({
      range: `'${tabName}'!H${rIdx}:J${rIdx}`,
      majorDimension: 'ROWS',
      values: [[webStatus, pcVoucherNo, checkStatus]]
    });
    data.push({
      range: `'${tabName}'!L${rIdx}:M${rIdx}`,
      majorDimension: 'ROWS',
      values: [[allocationId, statementRowId]]
    });
  }

  const batchUpdatePayload = {
    valueInputOption: 'RAW',
    data
  };

  assertAgKkBatchUpdateSafety(batchUpdatePayload);

  return {
    ok: true,
    status: 200,
    supplierCode: code,
    tabName,
    gid: meta.gid,
    verifiedAnchors,
    batchUpdatePayload
  };
}
