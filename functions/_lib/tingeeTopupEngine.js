/**
 * Times Travel CTV v6.11.18 (Thẻ 30 — T30-M07: Mục 05 + 08 + 10)
 * Pure 0-Token Engine for:
 *  1. Canonical 3-Object Top-up Classification (AG29 | KKDAY | TINGEE only) & Payment-Service-Only Isolation
 *  2. Dual Independent Block Engine on tab "ĐỐI SOÁT QR TINGEE" (gid=192775602):
 *       - Block 1 (A:O): Customer QR collection (header row 1, data row >= 2, match by BankRef/billId)
 *       - Block 2 (Q:AE): Tingee / HENO Top-up & service packages (header row 6, data row >= 7)
 *  3. Supplier Credit Offset Opening Balance 2027 Source Reader (Fail-Closed on 401/403/404)
 *
 * Zero emojis, zero external CDNs, zero network calls.
 */

import {
  cleanOpsDocId,
  getVnDateParts,
  sanitizeOpsText
} from './opsSchema.js';
import {
  ACCOUNTING_SUBROLES,
  resolveAccountingSubrole
} from './opsFinanceSchema.js';

/* ============================================================================
 * 1. CANONICAL CONSTANTS & 3-OBJECT TOP-UP CLASSIFICATION (CHỐT 22:16 & 22:27)
 * ============================================================================ */

export const RECONCILE_2027_SHEET_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';

export const TINGEE_RECONCILE_SHEET_ID = RECONCILE_2027_SHEET_ID;
export const TINGEE_RECONCILE_TAB_NAME = 'ĐỐI SOÁT QR TINGEE';
export const TINGEE_RECONCILE_GID = 192775602;

export const TOPUP_SHEET_GIDS = Object.freeze({
  AG29: 2026122303,
  AG: 2026122303,
  KKDAY: 2026122304,
  KK: 2026122304,
  TINGEE: TINGEE_RECONCILE_GID
});

export const TOPUP_FUND_SUPPLIER_KEYS = Object.freeze(['AG29', 'KKDAY', 'TINGEE']);

export const TOPUP_FUND_SUPPLIER_DEFS = Object.freeze({
  AG29: Object.freeze({
    key: 'AG29',
    code: 'AG29',
    agKkCode: 'AG',
    name: 'Thế Giới Vé Rẻ (AG29)',
    shortLabel: 'AG29 · Thế Giới Vé Rẻ',
    legalName: 'CÔNG TY TNHH THẾ GIỚI VÉ RẺ',
    category: 'ticket_topup_fund',
    hasTopup: true,
    isPaymentServiceOnly: false,
    allowInOrderCreateDropdown: true,
    hasProductPriceNetTab: true,
    sections: Object.freeze(['fund_ledger', 'reconcile']),
    sectionLabels: Object.freeze(['Quỹ tiền', 'Đối soát NCC']),
    sheetId: RECONCILE_2027_SHEET_ID,
    tabName: 'ĐỐI SOÁT AG',
    gid: 2026122303,
    singleTabOnly: true
  }),
  KKDAY: Object.freeze({
    key: 'KKDAY',
    code: 'KKDAY',
    agKkCode: 'KK',
    name: 'KKday',
    shortLabel: 'KKDAY · KKday',
    legalName: 'KKDAY',
    category: 'ticket_topup_fund',
    hasTopup: true,
    isPaymentServiceOnly: false,
    allowInOrderCreateDropdown: true,
    hasProductPriceNetTab: true,
    sections: Object.freeze(['fund_ledger', 'reconcile']),
    sectionLabels: Object.freeze(['Quỹ tiền', 'Đối soát NCC']),
    sheetId: RECONCILE_2027_SHEET_ID,
    tabName: 'ĐỐI SOÁT KK',
    gid: 2026122304,
    singleTabOnly: true
  }),
  TINGEE: Object.freeze({
    key: 'TINGEE',
    code: 'TINGEE',
    agKkCode: null,
    name: 'Tingee',
    shortLabel: 'Tingee · Dịch vụ thanh toán QR',
    legalName: 'TINGEE / HENO',
    category: 'payment_service_only',
    hasTopup: true,
    isPaymentServiceOnly: true,
    allowInOrderCreateDropdown: false,
    hasProductPriceNetTab: false,
    sections: Object.freeze(['qr_collection', 'topup']),
    sectionLabels: Object.freeze(['Thu QR', 'Top-up']),
    sheetId: RECONCILE_2027_SHEET_ID,
    tabName: TINGEE_RECONCILE_TAB_NAME,
    gid: TINGEE_RECONCILE_GID,
    singleTabOnly: true
  })
});

export const NON_TOPUP_TICKET_SUPPLIERS = Object.freeze([
  Object.freeze({ key: 'VMB_EASY', name: 'VMB Easy', hasTopup: false, trackingMode: 'separate_payable_ledger' }),
  Object.freeze({ key: 'VMB_OTHER', name: 'VMB nguồn khác', hasTopup: false, trackingMode: 'separate_payable_ledger' }),
  Object.freeze({ key: 'KY_UC_HOI_AN', name: 'Ký ức Hội An', hasTopup: false, trackingMode: 'separate_payable_ledger' }),
  Object.freeze({ key: 'NUI_THAN_TAI', name: 'Núi Thần Tài', hasTopup: false, trackingMode: 'separate_payable_ledger' }),
  Object.freeze({ key: 'VE_TONG_HOP', name: 'Vé Tổng Hợp', hasTopup: false, trackingMode: 'separate_payable_ledger' })
]);

/* ============================================================================
 * 2. DUAL BLOCK METADATA ON TAB "ĐỐI SOÁT QR TINGEE" (gid=192775602)
 * ============================================================================ */

export const TINGEE_QR_BLOCK = Object.freeze({
  name: 'QR_COLLECTION',
  colStart: 'A',
  colEnd: 'O',
  colStartNum: 1,
  colEndNum: 15,
  headerRow: 1,
  dataStartRow: 2,
  rangeA1: 'A2:O',
  keyColOffsets: Object.freeze([0, 1, 2]),
  matchKeys: Object.freeze(['bankRef', 'billId'])
});

export const TINGEE_TOPUP_BLOCK = Object.freeze({
  name: 'TOPUP_PACKAGE',
  colStart: 'Q',
  colEnd: 'AE',
  colStartNum: 17,
  colEndNum: 31,
  colCount: 15,
  headerRow: 6,
  dataStartRow: 7,
  headerRangeA1: 'Q6:AE6',
  dataRangeA1: 'Q7:AE',
  // Columns Q (0 = Ngày chứng từ), S (2 = Mã phiếu/gói), W (6 = Mã dòng sao kê)
  keyColOffsets: Object.freeze([0, 2, 6])
});

export const TINGEE_TOPUP_COLUMNS = Object.freeze([
  Object.freeze({ offset: 0, col: 'Q', field: 'voucherDate', headerVi: 'Ngày chứng từ' }),
  Object.freeze({ offset: 1, col: 'R', field: 'entryType', headerVi: 'Loại khoản' }),
  Object.freeze({ offset: 2, col: 'S', field: 'packageCode', headerVi: 'Mã phiếu/gói Tingee/HENO' }),
  Object.freeze({ offset: 3, col: 'T', field: 'invoiceAmountVnd', headerVi: 'Tiền theo phiếu (VND)' }),
  Object.freeze({ offset: 4, col: 'U', field: 'actualPaidVnd', headerVi: 'Tiền thực chi (VND)' }),
  Object.freeze({ offset: 5, col: 'V', field: 'fundingSource', headerVi: 'Nguồn tiền' }),
  Object.freeze({ offset: 6, col: 'W', field: 'bankStatementRowId', headerVi: 'Mã dòng sao kê' }),
  Object.freeze({ offset: 7, col: 'X', field: 'pcVoucherNo', headerVi: 'Mã phiếu chi (PC)' }),
  Object.freeze({ offset: 8, col: 'Y', field: 'quotaGranted', headerVi: 'Lượt được cấp' }),
  Object.freeze({ offset: 9, col: 'Z', field: 'quotaUsed', headerVi: 'Lượt đã dùng' }),
  Object.freeze({ offset: 10, col: 'AA', field: 'remainingValidQuota', headerVi: 'Lượt còn hiệu lực' }),
  Object.freeze({ offset: 11, col: 'AB', field: 'expiryDate', headerVi: 'Hạn dùng' }),
  Object.freeze({ offset: 12, col: 'AC', field: 'reconcileStatus', headerVi: 'Trạng thái đối soát' }),
  Object.freeze({ offset: 13, col: 'AD', field: 'invoiceRef', headerVi: 'Hóa đơn/chứng từ' }),
  Object.freeze({ offset: 14, col: 'AE', field: 'note', headerVi: 'Ghi chú' })
]);

export const TINGEE_TOPUP_HEADER_ROW_VALUES = Object.freeze(
  TINGEE_TOPUP_COLUMNS.map((c) => c.headerVi)
);

/* ============================================================================
 * 3. SUPPLIER CREDIT OFFSET OPENING SOURCE CONSTANTS (MỤC 08 — FAIL-CLOSED)
 * ============================================================================ */

export const CREDIT_OFFSET_OPENING_SHEET_ID = '16EhguxB7H6duNHSt9_50t_wZXAKShW4Y7T5LCSupEtI';
export const CREDIT_OFFSET_OPENING_GID = '128990870';
export const CREDIT_OFFSET_OPENING_TAB_NAME = 'Số dư đầu kỳ';
export const CREDIT_OFFSET_OPENING_HEADER_ROW = 5;
export const CREDIT_OFFSET_OPENING_DATA_START_ROW = 6;
export const CREDIT_OFFSET_OPENING_RANGE_A1 = `'${CREDIT_OFFSET_OPENING_TAB_NAME}'!A5:M`;
export const CREDIT_OFFSET_EXPIRING_SOON_DAYS = 30;

export const CREDIT_OFFSET_OPENING_COLUMNS = Object.freeze([
  Object.freeze({ offset: 0, col: 'A', field: 'supplierCode', headerVi: 'Mã NCC' }),
  Object.freeze({ offset: 1, col: 'B', field: 'supplierName', headerVi: 'Tên NCC' }),
  Object.freeze({ offset: 2, col: 'C', field: 'creditType', headerVi: 'Loại' }),
  Object.freeze({ offset: 3, col: 'D', field: 'sourceRef', headerVi: 'Mã booking/chương trình gốc' }),
  Object.freeze({ offset: 4, col: 'E', field: 'openingBalance2027Vnd', headerVi: 'Số dư 01/01/2027' }),
  Object.freeze({ offset: 5, col: 'F', field: 'expiryDate', headerVi: 'Hạn' }),
  Object.freeze({ offset: 6, col: 'G', field: 'evidenceRef', headerVi: 'Chứng từ' }),
  Object.freeze({ offset: 7, col: 'H', field: 'note', headerVi: 'Ghi chú' }),
  Object.freeze({ offset: 8, col: 'I', field: 'confirmedByLanAnh', headerVi: 'Xác nhận Lan Anh' }),
  Object.freeze({ offset: 9, col: 'J', field: 'offsetUsed2027Vnd', headerVi: 'Đã cấn 2027' }),
  Object.freeze({ offset: 10, col: 'K', field: 'remainingVnd', headerVi: 'Còn dư' }),
  Object.freeze({ offset: 11, col: 'L', field: 'syncStatus', headerVi: 'Đồng bộ' }),
  Object.freeze({ offset: 12, col: 'M', field: 'webCreditCode', headerVi: 'Mã khoản Web' })
]);

/* ============================================================================
 * 4. INTERNAL PURE HELPERS
 * ============================================================================ */

const SUPER_ADMIN_EMAIL = 'book.timestravel@gmail.com';
const INACTIVE_STATUS_SET = new Set(['voided', 'cancelled', 'canceled', 'deleted', 'rejected', 'draft']);
const SECRET_KEY_RE = /(?:secret|api[_-]?key|private[_-]?key|x[_-]?signature|access[_-]?token|bearer|authorization|webhook[_-]?secret|client[_-]?secret)/i;
const SECRET_VALUE_RE = /(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|Bearer\s+[A-Za-z0-9._-]{12,}|tingee[_-]?secret[_-]?token\s*[:=]\s*\S+|client[_-]?secret\s*[:=]\s*\S+|secretToken\s*[:=]\s*\S+)/i;

function foldViUpper(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function colLetterToNumber(col) {
  let n = 0;
  const up = String(col || '').toUpperCase();
  for (let i = 0; i < up.length; i += 1) {
    n = n * 26 + (up.charCodeAt(i) - 64);
  }
  return n;
}

function sanitizeSheetTextCell(raw, maxLen = 240) {
  const clean = sanitizeOpsText(raw ?? '', maxLen);
  if (!clean) return '';
  if (/^\s*[=+\-@\t\r]/.test(clean)) {
    return `'${clean}`;
  }
  return clean;
}

function parseNullableNumber(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw) : null;
  const s = String(raw).trim();
  if (!s || s === '-' || s === '—' || s === 'N/A' || s === 'null') return null;
  const negative = s.startsWith('-') || s.startsWith('−');
  const stripped = s.replace(/^[−+-]/, '').replace(/[đĐvndVND\s]/g, '');
  let cleaned = stripped;
  if (/^\d{1,3}(\.\d{3})+$/.test(stripped)) {
    cleaned = stripped.replace(/\./g, '');
  } else if (/^\d{1,3}(,\d{3})+$/.test(stripped)) {
    cleaned = stripped.replace(/,/g, '');
  } else {
    cleaned = stripped.replace(/[^0-9.]/g, '');
  }
  if (!cleaned) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  return negative ? -rounded : rounded;
}

export function normalizeIsoDateStrict(raw) {
  if (raw === null || raw === undefined || raw === '') return '';
  const s = String(raw).trim();
  if (!s || s === '-' || s === '—') return '';
  // YYYY-MM-DD or YYYY/MM/DD
  const mIso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(s);
  if (mIso) {
    const y = Number(mIso[1]);
    const mo = Number(mIso[2]);
    const d = Number(mIso[3]);
    if (isValidCalendarDate(y, mo, d)) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return '';
  }
  // DD/MM/YYYY or DD-MM-YYYY
  const mVi = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s);
  if (mVi) {
    const d = Number(mVi[1]);
    const mo = Number(mVi[2]);
    const y = Number(mVi[3]);
    if (isValidCalendarDate(y, mo, d)) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return '';
  }
  return '';
}

function isValidCalendarDate(y, mo, d) {
  if (!Number.isInteger(y) || !Number.isInteger(mo) || !Number.isInteger(d)) return false;
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function diffCalendarDays(fromIso, toIso) {
  const a = normalizeIsoDateStrict(fromIso);
  const b = normalizeIsoDateStrict(toIso);
  if (!a || !b) return null;
  const aMs = Date.parse(`${a}T00:00:00Z`);
  const bMs = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(aMs) || !Number.isFinite(bMs)) return null;
  return Math.round((bMs - aMs) / 86_400_000);
}

/* ============================================================================
 * 5. TOP-UP CLASSIFICATION & PAYMENT-SERVICE-ONLY HELPERS
 * ============================================================================ */

export function normalizeTopupSupplierKey(raw) {
  const candidate = (raw && typeof raw === 'object')
    ? `${raw.topupKey || ''} ${raw.supplierCode || ''} ${raw.code || ''} ${raw.name || ''} ${raw.tabName || ''}`
    : String(raw ?? '');
  const f = foldViUpper(candidate);
  if (!f) return '';

  // Explicitly exclude the 5 non-topup ticket suppliers first
  if (
    f.includes('VMB EASY')
    || f.includes('VMB NGUON KHAC')
    || f.includes('KY UC HOI AN')
    || f.includes('NUI THAN TAI')
    || f.includes('VE TONG HOP')
  ) {
    return '';
  }

  if (
    f === 'TINGEE'
    || f === 'HENO'
    || f === 'DOI SOAT QR TINGEE'
    || f.includes('TINGEE')
    || f.includes('HENO')
  ) {
    return 'TINGEE';
  }
  if (
    f === 'AG29'
    || f === 'AG'
    || f === 'DOI SOAT AG'
    || f.includes('AG29')
    || f.includes('THE GIOI VE RE')
    || /\bAG\b/.test(f)
  ) {
    return 'AG29';
  }
  if (
    f === 'KKDAY'
    || f === 'KK'
    || f === 'DOI SOAT KK'
    || f.includes('KKDAY')
    || /\bKK\b/.test(f)
  ) {
    return 'KKDAY';
  }
  return '';
}

export function hasSupplierTopup(supplier) {
  return Boolean(normalizeTopupSupplierKey(supplier));
}

/**
 * Tingee is a payment-service-only supplier:
 * - Excluded from order creation supplier dropdown
 * - No Product Price & NET tab
 * - Only 2 sections: "Thu QR" and "Top-up"
 */
export function isPaymentServiceOnlySupplier(supplier) {
  if (!supplier) return false;
  if (typeof supplier === 'object') {
    if (supplier.isPaymentServiceOnly === true) return true;
    const cat = foldViUpper(supplier.category || supplier.supplierCategory || supplier.serviceType || supplier.supplierRole || '');
    if (
      cat === 'PAYMENT_SERVICE_ONLY'
      || cat === 'PAYMENT_SERVICE'
      || cat === 'PAYMENT_GATEWAY'
      || cat === 'QR_PAYMENT_SERVICE'
      || cat === 'DICH VU THANH TOAN'
    ) {
      return true;
    }
    const key = normalizeTopupSupplierKey(supplier);
    return key === 'TINGEE';
  }
  return normalizeTopupSupplierKey(supplier) === 'TINGEE';
}

export function filterOrderCreateSuppliers(suppliers = []) {
  if (!Array.isArray(suppliers)) return [];
  return suppliers.filter((s) => s && !isPaymentServiceOnlySupplier(s));
}

export function getTingeeSupplierUiContract() {
  return TOPUP_FUND_SUPPLIER_DEFS.TINGEE;
}

/* ============================================================================
 * 6. INDEPENDENT 2-BLOCK SHEET WRITER SAFETY (A:O vs Q:AE)
 * ============================================================================ */

/**
 * Determine the next empty row strictly inside one block, inspecting ONLY `keyColOffsets`.
 * NEVER uses sheet-wide getLastRow() and NEVER mixes block A:O with block Q:AE.
 *
 * @param {Array<Array<any>>} blockValues 2D values read starting from `startRow`
 * @param {Array<number>} keyColOffsets 0-based column offsets relative to the block start
 * @param {number} startRow 1-based sheet row index corresponding to blockValues[0]
 * @returns {number} 1-based next empty row index within this block
 */
export function findNextEmptyRowInBlock(blockValues = [], keyColOffsets = [0], startRow = 2) {
  const baseRow = Math.floor(Number(startRow));
  if (!Number.isFinite(baseRow) || baseRow < 1) {
    throw Object.assign(new Error(`Invalid startRow: ${startRow}`), {
      status: 400,
      code: 'INVALID_BLOCK_START_ROW'
    });
  }
  const offsets = (Array.isArray(keyColOffsets) && keyColOffsets.length > 0 ? keyColOffsets : [0])
    .map((o) => Math.floor(Number(o)))
    .filter((o) => Number.isFinite(o) && o >= 0);

  if (!Array.isArray(blockValues) || blockValues.length === 0) {
    return baseRow;
  }

  let lastOccupiedIdx = -1;
  for (let i = 0; i < blockValues.length; i += 1) {
    const row = Array.isArray(blockValues[i]) ? blockValues[i] : [];
    const hasKey = offsets.some((off) => {
      const cell = row[off];
      if (cell === null || cell === undefined) return false;
      return String(cell).trim() !== '';
    });
    if (hasKey) {
      lastOccupiedIdx = i;
    }
  }
  return lastOccupiedIdx >= 0 ? (baseRow + lastOccupiedIdx + 1) : baseRow;
}

export function findNextEmptyQrRow(qrBlockValues = [], keyColOffsets = TINGEE_QR_BLOCK.keyColOffsets) {
  return findNextEmptyRowInBlock(qrBlockValues, keyColOffsets, TINGEE_QR_BLOCK.dataStartRow);
}

export function findNextEmptyTingeeTopupRow(topupBlockValues = [], keyColOffsets = TINGEE_TOPUP_BLOCK.keyColOffsets) {
  return findNextEmptyRowInBlock(topupBlockValues, keyColOffsets, TINGEE_TOPUP_BLOCK.dataStartRow);
}

export function buildTingeeTopupRemainingFormula(rowIndex) {
  const r = Math.floor(Number(rowIndex));
  if (!Number.isFinite(r) || r < TINGEE_TOPUP_BLOCK.dataStartRow) {
    throw Object.assign(
      new Error(`Tingee Top-up formula row must be >= ${TINGEE_TOPUP_BLOCK.dataStartRow}, got ${rowIndex}`),
      { status: 400, code: 'FORBIDDEN_TINGEE_TOPUP_ROW' }
    );
  }
  return `=IF(AND(Y${r}<>"",Z${r}<>""),IF(AND(AB${r}<>"",AB${r}<TODAY()),0,MAX(0,Y${r}-Z${r})),"")`;
}

export function assertNoApiSecretInSheetData(payload) {
  if (!payload || typeof payload !== 'object') return { ok: true };
  const inspect = (obj, pathPrefix = '') => {
    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length; i += 1) {
        inspect(obj[i], `${pathPrefix}[${i}]`);
      }
      return;
    }
    if (obj && typeof obj === 'object') {
      for (const [k, v] of Object.entries(obj)) {
        if (SECRET_KEY_RE.test(k) && v !== undefined && v !== null && String(v).trim() !== '') {
          throw Object.assign(
            new Error(`Refused to write secret field "${k}" to Google Sheet.`),
            { status: 400, code: 'FORBIDDEN_API_SECRET_IN_SHEET', field: k }
          );
        }
        inspect(v, pathPrefix ? `${pathPrefix}.${k}` : k);
      }
      return;
    }
    if (typeof obj === 'string' && SECRET_VALUE_RE.test(obj)) {
      throw Object.assign(
        new Error(`Refused to write secret credential value at "${pathPrefix}" to Google Sheet.`),
        { status: 400, code: 'FORBIDDEN_API_SECRET_IN_SHEET', field: pathPrefix }
      );
    }
  };
  inspect(payload);
  return { ok: true };
}

export function assertTingeeTopupRangeSafety(rangeStr) {
  const s = String(rangeStr || '').trim();
  const re = /^(?:(?:'[^']+'|[A-Za-z0-9_ ]+)!)?([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/;
  const m = re.exec(s);
  if (!m) {
    throw Object.assign(new Error(`Invalid Tingee Top-up range: ${s}`), {
      status: 400,
      code: 'FORBIDDEN_TINGEE_TOPUP_RANGE'
    });
  }
  const startColNum = colLetterToNumber(m[1]);
  const startRow = Number(m[2]);
  const endColNum = colLetterToNumber(m[3] || m[1]);
  const endRow = Number(m[4] || startRow);

  if (startRow < TINGEE_TOPUP_BLOCK.dataStartRow || endRow < TINGEE_TOPUP_BLOCK.dataStartRow) {
    throw Object.assign(
      new Error(`Tingee Top-up write blocked on row < ${TINGEE_TOPUP_BLOCK.dataStartRow}: ${s}`),
      { status: 400, code: 'FORBIDDEN_TINGEE_TOPUP_ROW' }
    );
  }
  if (
    startColNum < TINGEE_TOPUP_BLOCK.colStartNum
    || endColNum > TINGEE_TOPUP_BLOCK.colEndNum
    || endColNum < startColNum
  ) {
    throw Object.assign(
      new Error(`Tingee Top-up write must stay strictly inside Q:AE (never A:P): ${s}`),
      { status: 400, code: 'FORBIDDEN_TINGEE_TOPUP_RANGE' }
    );
  }
  return { ok: true, startRow, endRow, startCol: m[1], endCol: m[3] || m[1] };
}

/**
 * Build a strictly scoped update payload for Block 2 (`Q{row}:AE{row}`) on "ĐỐI SOÁT QR TINGEE".
 * - Enforces rowIndex >= 7
 * - Never touches A:O or separator P
 * - Never defaults missing numeric evidence to 0 (uses empty string '')
 * - Embeds row-accurate AA formula
 * - Blocks any API secret from entering the Sheet
 */
export function buildTingeeTopupRowUpdateRange(rowIndex, entry = {}, opts = {}) {
  const r = Math.floor(Number(rowIndex));
  if (!Number.isFinite(r) || r < TINGEE_TOPUP_BLOCK.dataStartRow) {
    throw Object.assign(
      new Error(`Row index for Tingee Top-up must be >= ${TINGEE_TOPUP_BLOCK.dataStartRow}, got ${rowIndex}`),
      { status: 400, code: 'FORBIDDEN_TINGEE_TOPUP_ROW' }
    );
  }

  const raw = entry && typeof entry === 'object' ? entry : {};
  assertNoApiSecretInSheetData(raw);

  const tabName = sanitizeOpsText(opts.tabName || TINGEE_RECONCILE_TAB_NAME, 80) || TINGEE_RECONCILE_TAB_NAME;
  const shortRange = `Q${r}:AE${r}`;
  const fullRange = `'${tabName}'!${shortRange}`;
  assertTingeeTopupRangeSafety(fullRange);

  const voucherDate = normalizeIsoDateStrict(raw.voucherDate || raw.date || '') || sanitizeSheetTextCell(raw.voucherDate || raw.date || '', 32);
  const entryType = sanitizeSheetTextCell(raw.entryType || raw.type || '', 80);
  const packageCode = sanitizeSheetTextCell(String(raw.packageCode || raw.tingeeCode || '').trim().toUpperCase(), 80);
  const invoiceAmountNum = parseNullableNumber(raw.invoiceAmountVnd ?? raw.billAmountVnd);
  const actualPaidNum = parseNullableNumber(raw.actualPaidVnd);
  const fundingSource = sanitizeSheetTextCell(raw.fundingSource || raw.source || '', 120);
  const bankStatementRowId = sanitizeSheetTextCell(String(raw.bankStatementRowId || raw.statementRowId || '').trim().toUpperCase(), 80);
  const pcVoucherNo = sanitizeSheetTextCell(String(raw.pcVoucherNo || '').trim().toUpperCase(), 48);
  const quotaGrantedNum = parseNullableNumber(raw.quotaGranted);
  const quotaUsedNum = parseNullableNumber(raw.quotaUsed);
  const aaFormula = buildTingeeTopupRemainingFormula(r);
  const expiryDate = normalizeIsoDateStrict(raw.expiryDate || '') || sanitizeSheetTextCell(raw.expiryDate || '', 32);
  const reconcileStatus = sanitizeSheetTextCell(raw.reconcileStatus || '', 80);
  const invoiceRef = sanitizeSheetTextCell(raw.invoiceRef || raw.evidenceRef || '', 160);
  const note = sanitizeSheetTextCell(raw.note || '', 300);

  const rowValues = [
    voucherDate,                                      // Q
    entryType,                                        // R
    packageCode,                                      // S
    invoiceAmountNum === null ? '' : invoiceAmountNum, // T
    actualPaidNum === null ? '' : actualPaidNum,       // U
    fundingSource,                                    // V
    bankStatementRowId,                               // W
    pcVoucherNo,                                      // X
    quotaGrantedNum === null ? '' : quotaGrantedNum,   // Y
    quotaUsedNum === null ? '' : quotaUsedNum,         // Z
    aaFormula,                                        // AA
    expiryDate,                                       // AB
    reconcileStatus,                                  // AC
    invoiceRef,                                       // AD
    note                                              // AE
  ];

  const batchUpdatePayload = {
    valueInputOption: 'USER_ENTERED',
    data: [
      {
        range: fullRange,
        majorDimension: 'ROWS',
        values: [rowValues]
      }
    ]
  };

  return {
    ok: true,
    rowIndex: r,
    tabName,
    gid: TINGEE_RECONCILE_GID,
    range: fullRange,
    shortRange,
    aaFormula,
    valueInputOption: 'USER_ENTERED',
    values: [rowValues],
    batchUpdatePayload,
    touchesQrBlockAO: false,
    affectsQrPoints: false,
    affectsOrderReceiptPt: false,
    secretStoredInSheet: false
  };
}

/* ============================================================================
 * 7. TINGEE TOP-UP RECONCILIATION, DEDUP (S+W), 4 METRICS & RBAC
 * ============================================================================ */

function isUncOnlyIndicator(entry = {}) {
  if (!entry || typeof entry !== 'object') return false;
  if (entry.isUncOnly === true || entry.uncOnly === true || entry.isPaymentRequestOnly === true) return true;
  const docKind = foldViUpper(entry.documentType || entry.voucherKind || entry.proofType || '');
  if (docKind === 'UNC' || docKind === 'DE NGHI CHI' || docKind === 'PAYMENT_REQUEST') return true;
  const st = foldViUpper(entry.reconcileStatus || '');
  if (st === 'UNC_ONLY' || st === 'CHUA CHI - MOI CO UNC' || st === 'DE NGHI CHI') return true;
  return false;
}

export function buildTingeeTopupDedupKey(packageCode = '', bankStatementRowId = '') {
  const s = cleanOpsDocId(String(packageCode || '').trim().toUpperCase(), 80);
  const w = cleanOpsDocId(String(bankStatementRowId || '').trim().toUpperCase(), 80);
  if (!s || !w) return '';
  return `${s}__${w}`;
}

export function checkTingeeTopupDuplicate(existingEntries = [], incomingEntry = {}) {
  const incomingKey = buildTingeeTopupDedupKey(
    incomingEntry?.packageCode || incomingEntry?.tingeeCode || '',
    incomingEntry?.bankStatementRowId || incomingEntry?.statementRowId || ''
  );
  if (!incomingKey) {
    return {
      ok: true,
      isDuplicate: false,
      dedupKey: '',
      message: ''
    };
  }
  const list = Array.isArray(existingEntries) ? existingEntries : [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const st = String(item.status || 'active').trim().toLowerCase();
    if (INACTIVE_STATUS_SET.has(st)) continue;
    const k = buildTingeeTopupDedupKey(
      item.packageCode || item.tingeeCode || '',
      item.bankStatementRowId || item.statementRowId || ''
    );
    if (k && k === incomingKey) {
      return {
        ok: false,
        status: 409,
        isDuplicate: true,
        code: 'DUPLICATE_TINGEE_TOPUP_SW',
        dedupKey: incomingKey,
        existingRowIndex: item.rowIndex ?? null,
        message: `Khoản Top-up Tingee trùng cặp (Mã phiếu S + Mã dòng sao kê W): ${incomingKey}.`
      };
    }
  }
  return {
    ok: true,
    status: 200,
    isDuplicate: false,
    dedupKey: incomingKey,
    message: ''
  };
}

/**
 * Strictly match a Tingee Top-up payment against bank debit rows.
 * Rules:
 * - UNC / payment request is NOT proof of actual disbursement.
 * - MUST match BOTH packageCode (S) AND bankStatementRowId (W) on a DEBIT/OUT bank row.
 * - NEVER matches by amount alone!
 */
export function matchTingeeTopupPayment({ entry = {}, bankDebitRows = [] } = {}) {
  if (isUncOnlyIndicator(entry)) {
    return {
      ok: false,
      matched: false,
      code: 'UNC_NOT_PAYMENT_PROOF',
      message: 'UNC / đề nghị chi không phải chứng từ đã chi; chỉ đối soát khi có dòng sao kê Nợ thực tế.'
    };
  }

  const pkg = String(entry?.packageCode || entry?.tingeeCode || '').trim().toUpperCase();
  const stmtId = String(entry?.bankStatementRowId || entry?.statementRowId || '').trim().toUpperCase();
  const entryAmt = parseNullableNumber(entry?.actualPaidVnd ?? entry?.invoiceAmountVnd);

  const rows = Array.isArray(bankDebitRows) ? bankDebitRows : [];
  let amountOnlyCandidateFound = false;

  for (const b of rows) {
    if (!b || typeof b !== 'object') continue;
    const dir = foldViUpper(b.direction || b.txDirection || 'OUT');
    const isDebit = dir === 'OUT' || dir === 'DEBIT' || dir === 'NO' || dir === 'CHI';
    if (!isDebit) continue;

    const bStmtId = String(b.bankStatementRowId || b.statementRowId || b.rowId || b.id || '').trim().toUpperCase();
    const bRef = foldViUpper(`${b.packageCode || ''} ${b.description || ''} ${b.memo || ''} ${b.refCode || ''}`);
    const bAmt = parseNullableNumber(b.debitAmountVnd ?? b.amountVnd ?? b.amount);

    const hasSameStmt = Boolean(stmtId && bStmtId && bStmtId === stmtId);
    const hasSamePkg = Boolean(pkg && bRef.includes(foldViUpper(pkg)));

    if (hasSameStmt && hasSamePkg) {
      const amountDiffVnd = (entryAmt !== null && bAmt !== null) ? (entryAmt - bAmt) : null;
      return {
        ok: true,
        matched: true,
        code: 'MATCHED_BY_PACKAGE_AND_STATEMENT',
        packageCode: pkg,
        bankStatementRowId: stmtId,
        matchedBankRow: b,
        bankDebitAmountVnd: bAmt,
        amountMismatch: amountDiffVnd !== null && amountDiffVnd !== 0,
        amountDiffVnd
      };
    }

    if (entryAmt !== null && bAmt !== null && Math.abs(entryAmt) === Math.abs(bAmt)) {
      amountOnlyCandidateFound = true;
    }
  }

  if (!pkg || !stmtId) {
    return {
      ok: false,
      matched: false,
      code: amountOnlyCandidateFound ? 'AMOUNT_ONLY_MATCH_FORBIDDEN' : 'MISSING_PACKAGE_OR_STATEMENT_ID',
      message: 'Bắt buộc có cả Mã phiếu/gói (S) và Mã dòng sao kê Nợ (W); không khớp chỉ bằng số tiền.'
    };
  }

  return {
    ok: false,
    matched: false,
    code: amountOnlyCandidateFound ? 'AMOUNT_ONLY_MATCH_FORBIDDEN' : 'NO_MATCHING_DEBIT_ROW',
    message: amountOnlyCandidateFound
      ? 'Từ chối khớp chỉ bằng số tiền: không tìm thấy dòng sao kê Nợ khớp đồng thời Mã phiếu (S) và Mã dòng sao kê (W).'
      : 'Không tìm thấy dòng sao kê Nợ khớp đồng thời Mã phiếu (S) và Mã dòng sao kê (W).'
  };
}

/**
 * Parse raw 2D array read from Q7:AE on "ĐỐI SOÁT QR TINGEE".
 */
export function parseTingeeTopupBlockRows(rawRows = [], { startRow = TINGEE_TOPUP_BLOCK.dataStartRow } = {}) {
  const rows = Array.isArray(rawRows) ? rawRows : [];
  const baseRow = Math.floor(Number(startRow)) || TINGEE_TOPUP_BLOCK.dataStartRow;
  const parsed = [];

  for (let i = 0; i < rows.length; i += 1) {
    const r = Array.isArray(rows[i]) ? rows[i] : [];
    const hasAnyKey = TINGEE_TOPUP_BLOCK.keyColOffsets.some((off) => String(r[off] ?? '').trim() !== '');
    const hasAnyData = hasAnyKey || [3, 4, 8, 9].some((off) => String(r[off] ?? '').trim() !== '');
    if (!hasAnyData) continue;

    parsed.push({
      rowIndex: baseRow + i,
      voucherDate: normalizeIsoDateStrict(r[0]) || sanitizeOpsText(r[0] ?? '', 32),
      entryType: sanitizeOpsText(r[1] ?? '', 80),
      packageCode: sanitizeOpsText(String(r[2] ?? '').trim().toUpperCase(), 80),
      invoiceAmountVnd: parseNullableNumber(r[3]),
      actualPaidVnd: parseNullableNumber(r[4]),
      fundingSource: sanitizeOpsText(r[5] ?? '', 120),
      bankStatementRowId: sanitizeOpsText(String(r[6] ?? '').trim().toUpperCase(), 80),
      pcVoucherNo: sanitizeOpsText(String(r[7] ?? '').trim().toUpperCase(), 48),
      quotaGranted: parseNullableNumber(r[8]),
      quotaUsed: parseNullableNumber(r[9]),
      reportedRemainingQuota: parseNullableNumber(r[10]),
      expiryDate: normalizeIsoDateStrict(r[11]),
      reconcileStatus: sanitizeOpsText(r[12] ?? '', 80),
      invoiceRef: sanitizeOpsText(r[13] ?? '', 160),
      note: sanitizeOpsText(r[14] ?? '', 300)
    });
  }

  return parsed;
}

/**
 * Compute the 4 canonical Tingee Top-up totals + expiry handling + mismatch warnings.
 * - Missing evidence stays `null` (never coerced to 0 or inferred from QR collection).
 * - Expired packages (`expiryDate < todayICT`) yield `remainingValidQuota = 0`.
 * - UNC-only rows are NEVER counted in `reconciledSpendVnd`.
 * - Duplicate `(S, W)` entries are flagged and NOT double-counted.
 * - Unused quota is NEVER converted into cash.
 */
export function computeTingeeTopupSummary(entriesOrRawRows = [], opts = {}) {
  const todayICT = normalizeIsoDateStrict(opts.todayICT || '') || getVnDateParts(opts.nowMs).isoDate;
  const inputList = Array.isArray(entriesOrRawRows) ? entriesOrRawRows : [];
  const entries = (inputList.length > 0 && Array.isArray(inputList[0]))
    ? parseTingeeTopupBlockRows(inputList, opts)
    : inputList;

  let reconciledSpendVnd = 0;
  let hasReconciledSpend = false;
  let totalQuotaGranted = 0;
  let hasQuotaGranted = false;
  let totalQuotaUsed = 0;
  let hasQuotaUsed = false;
  let remainingValidQuota = 0;
  let hasRemainingQuota = false;

  const seenSW = new Set();
  const mismatchWarnings = [];
  const rowDetails = [];

  for (let idx = 0; idx < entries.length; idx += 1) {
    const raw = entries[idx];
    if (!raw || typeof raw !== 'object') continue;
    const statusLower = String(raw.status || 'active').trim().toLowerCase();
    if (INACTIVE_STATUS_SET.has(statusLower)) continue;

    const rowIndex = raw.rowIndex ?? (TINGEE_TOPUP_BLOCK.dataStartRow + idx);
    const packageCode = String(raw.packageCode || raw.tingeeCode || '').trim().toUpperCase();
    const bankStatementRowId = String(raw.bankStatementRowId || raw.statementRowId || '').trim().toUpperCase();
    const invoiceAmountVnd = parseNullableNumber(raw.invoiceAmountVnd ?? raw.billAmountVnd);
    const actualPaidVnd = parseNullableNumber(raw.actualPaidVnd);
    const quotaGranted = parseNullableNumber(raw.quotaGranted);
    const quotaUsed = parseNullableNumber(raw.quotaUsed);
    const reportedRemaining = parseNullableNumber(raw.reportedRemainingQuota ?? raw.sheetRemainingQuota);
    const expiryDate = normalizeIsoDateStrict(raw.expiryDate || '');
    const uncOnly = isUncOnlyIndicator(raw);
    const dedupKey = buildTingeeTopupDedupKey(packageCode, bankStatementRowId);

    if (dedupKey) {
      if (seenSW.has(dedupKey)) {
        mismatchWarnings.push({
          code: 'DUPLICATE_TINGEE_TOPUP_SW',
          rowIndex,
          packageCode,
          bankStatementRowId,
          message: `Bỏ qua dòng trùng cặp (S+W) ${dedupKey} ở hàng ${rowIndex}.`
        });
        continue;
      }
      seenSW.add(dedupKey);
    }

    const isPaymentReconciled = Boolean(
      !uncOnly
      && packageCode
      && bankStatementRowId
      && actualPaidVnd !== null
      && actualPaidVnd > 0
    );

    if (uncOnly && actualPaidVnd !== null && actualPaidVnd > 0) {
      mismatchWarnings.push({
        code: 'UNC_ONLY_NOT_RECONCILED',
        rowIndex,
        packageCode,
        message: `Hàng ${rowIndex} (${packageCode || 'chưa có mã phiếu'}) mới có UNC/đề nghị chi, chưa tính vào tiền chi đã đối soát.`
      });
    } else if (!uncOnly && actualPaidVnd !== null && actualPaidVnd > 0 && (!packageCode || !bankStatementRowId)) {
      mismatchWarnings.push({
        code: 'MISSING_PACKAGE_OR_STATEMENT_ID',
        rowIndex,
        packageCode,
        bankStatementRowId,
        message: `Hàng ${rowIndex} thiếu Mã phiếu (S) hoặc Mã dòng sao kê Nợ (W), chưa tính vào tiền chi đã đối soát.`
      });
    }

    if (isPaymentReconciled) {
      reconciledSpendVnd += actualPaidVnd;
      hasReconciledSpend = true;
    }

    if (invoiceAmountVnd !== null && actualPaidVnd !== null && invoiceAmountVnd !== actualPaidVnd) {
      mismatchWarnings.push({
        code: 'PAID_AMOUNT_MISMATCH',
        rowIndex,
        packageCode,
        invoiceAmountVnd,
        actualPaidVnd,
        diffVnd: actualPaidVnd - invoiceAmountVnd,
        message: `Hàng ${rowIndex} (${packageCode || 'N/A'}) lệch tiền thực chi (${actualPaidVnd}) so với tiền theo phiếu (${invoiceAmountVnd}).`
      });
    }

    if (quotaGranted !== null) {
      totalQuotaGranted += Math.max(0, quotaGranted);
      hasQuotaGranted = true;
    }
    if (quotaUsed !== null) {
      totalQuotaUsed += Math.max(0, quotaUsed);
      hasQuotaUsed = true;
    }

    const isExpired = Boolean(expiryDate && expiryDate < todayICT);
    let rowRemainingValidQuota = null;

    if (quotaGranted !== null && quotaUsed !== null) {
      if (quotaUsed > quotaGranted) {
        mismatchWarnings.push({
          code: 'QUOTA_USED_EXCEEDS_GRANTED',
          rowIndex,
          packageCode,
          quotaGranted,
          quotaUsed,
          message: `Hàng ${rowIndex} (${packageCode || 'N/A'}) có lượt đã dùng (${quotaUsed}) vượt lượt được cấp (${quotaGranted}).`
        });
      }
      rowRemainingValidQuota = isExpired ? 0 : Math.max(0, quotaGranted - quotaUsed);
      remainingValidQuota += rowRemainingValidQuota;
      hasRemainingQuota = true;

      if (reportedRemaining !== null && reportedRemaining !== rowRemainingValidQuota) {
        mismatchWarnings.push({
          code: 'REMAINING_QUOTA_MISMATCH',
          rowIndex,
          packageCode,
          computedRemaining: rowRemainingValidQuota,
          reportedRemaining,
          message: `Hàng ${rowIndex} (${packageCode || 'N/A'}) lệch lượt còn hiệu lực: tính toán=${rowRemainingValidQuota}, cột AA=${reportedRemaining}.`
        });
      }
    }

    rowDetails.push({
      rowIndex,
      packageCode,
      bankStatementRowId,
      invoiceAmountVnd,
      actualPaidVnd,
      isPaymentReconciled,
      uncOnly,
      quotaGranted,
      quotaUsed,
      expiryDate,
      isExpired,
      remainingValidQuota: rowRemainingValidQuota
    });
  }

  const hasMismatchWarning = mismatchWarnings.length > 0;

  return {
    ok: true,
    todayICT,
    reconciledSpendVnd: hasReconciledSpend ? reconciledSpendVnd : null,
    totalQuotaGranted: hasQuotaGranted ? totalQuotaGranted : null,
    totalQuotaUsed: hasQuotaUsed ? totalQuotaUsed : null,
    remainingValidQuota: hasRemainingQuota ? remainingValidQuota : null,
    mismatchWarning: hasMismatchWarning ? mismatchWarnings[0].message : null,
    mismatchWarnings,
    hasMismatchWarning,
    rowCount: rowDetails.length,
    rows: rowDetails,
    // Explicit domain invariants
    convertsUnusedQuotaToCash: false,
    unusedQuotaMonetaryValueVnd: null,
    affectsQrPoints: false,
    affectsOrderReceiptPt: false,
    secretStoredInSheet: false
  };
}

/**
 * RBAC helper: ONLY Founder / KTTH (accountant_general / NV005) can manage Tingee Top-up
 * (create PC / write ledger).
 * - KTTT (accountant_payment / NV007): scoped read-only (cannot create PC / write ledger).
 * - Sales / KTT (accountant_tax / NV006) / others: no management access.
 */
export function canManageTingeeTopup(actor = null) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.active === false) return false;
  if (actor.pilotPersonaReadOnly === true || actor.isReadOnlyPreview === true) return false;

  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona) {
    if (persona === ACCOUNTING_SUBROLES.GENERAL || persona === 'accountant') {
      return actor.pilotPersonaInteractive === true || actor.pilotPersonaReadOnly !== true;
    }
    return false;
  }

  const email = String(actor.email || '').trim().toLowerCase();
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const isFounder = (
    actor.isSuperAdmin === true
    || actor.isFounder === true
    || role === 'super_admin'
    || role === 'founder'
    || email === SUPER_ADMIN_EMAIL
  );
  if (isFounder) return true;

  const subrole = resolveAccountingSubrole(actor);
  return subrole === ACCOUNTING_SUBROLES.GENERAL;
}

export function getTingeeTopupAccess(actor = null) {
  if (!actor || typeof actor !== 'object' || actor.active === false) {
    return {
      canRead: false,
      canManage: false,
      canCreatePc: false,
      canWriteLedger: false,
      scope: 'denied'
    };
  }
  if (canManageTingeeTopup(actor)) {
    return {
      canRead: true,
      canManage: true,
      canCreatePc: true,
      canWriteLedger: true,
      scope: 'full'
    };
  }
  const subrole = resolveAccountingSubrole(actor);
  if (subrole === ACCOUNTING_SUBROLES.PAYMENT) {
    return {
      canRead: true,
      canManage: false,
      canCreatePc: false,
      canWriteLedger: false,
      scope: 'read_only_scoped'
    };
  }
  if (subrole === ACCOUNTING_SUBROLES.GENERAL && (actor.pilotPersonaReadOnly === true || actor.isReadOnlyPreview === true)) {
    return {
      canRead: true,
      canManage: false,
      canCreatePc: false,
      canWriteLedger: false,
      scope: 'read_only_preview'
    };
  }
  return {
    canRead: false,
    canManage: false,
    canCreatePc: false,
    canWriteLedger: false,
    scope: 'denied'
  };
}

/* ============================================================================
 * 8. SUPPLIER CREDIT OFFSET OPENING BALANCE 2027 PARSER & FAIL-CLOSED (MỤC 08)
 * ============================================================================ */

function isMeaningfulEvidence(raw) {
  const f = foldViUpper(raw);
  if (!f) return false;
  if (
    f === '-'
    || f === '—'
    || f === 'NA'
    || f === 'N/A'
    || f === 'KHONG'
    || f === 'KHONG CO'
    || f === 'CHUA CO'
    || f === 'THIEU'
    || f === 'NONE'
    || f === 'NULL'
  ) {
    return false;
  }
  return true;
}

function isLanAnhOrFounderConfirmed(raw) {
  const f = foldViUpper(raw);
  if (!f) return false;
  if (
    f === '-'
    || f === '—'
    || f === '0'
    || f === 'FALSE'
    || f === 'NO'
    || f === 'KHONG'
    || f.includes('CHUA XAC NHAN')
    || f.includes('CHUA DUYET')
    || f.includes('CHO DUYET')
    || f.includes('CHO XAC NHAN')
    || f.includes('PENDING')
    || f.includes('TU CHOI')
    || f.includes('REJECT')
    || f.includes('KHONG DUYET')
  ) {
    return false;
  }
  return (
    f === 'TRUE'
    || f === 'YES'
    || f === 'CO'
    || f === 'OK'
    || f === 'X'
    || f === '1'
    || f.includes('DA XAC NHAN')
    || f.includes('XAC NHAN')
    || f.includes('DA DUYET')
    || f.includes('DUYET')
    || f.includes('LAN ANH')
    || f.includes('FOUNDER')
    || f.includes('NV005')
    || f.includes('NV001')
    || f.includes('APPROVED')
    || f.includes('CONFIRMED')
  );
}

function looksLikeOpeningHeaderRow(row) {
  if (!Array.isArray(row)) return false;
  const a = foldViUpper(row[0] ?? '');
  const b = foldViUpper(row[1] ?? '');
  const e = foldViUpper(row[4] ?? '');
  const g = foldViUpper(row[6] ?? '');
  return (
    (a.includes('MA NCC') || a === 'NCC' || a.includes('SUPPLIER'))
    && (b.includes('TEN') || e.includes('SO DU') || g.includes('CHUNG TU'))
  );
}

/**
 * Parse rows from "Số dư đầu kỳ" (gid=128990870, header row 5, columns A..M).
 * - Filters rows missing evidence (col G) or Lan Anh/Founder confirmation (col I)
 *   into `skippedPendingVerification` (NEVER auto-imports unverified rows).
 * - Marks every eligible opening row with `generatesBankTransaction: false` (0 fake cashflow).
 * - Computes `daysUntilExpiry`, `isExpired`, and `isExpiringSoon` (<= 30 days).
 */
export function parseSupplierCreditOpeningRows(values = [], opts = {}) {
  const rows = Array.isArray(values) ? values : [];
  const todayICT = normalizeIsoDateStrict(opts.todayICT || '') || getVnDateParts(opts.nowMs).isoDate;
  const expiringSoonDays = Math.max(1, Math.floor(Number(opts.expiringSoonDays) || CREDIT_OFFSET_EXPIRING_SOON_DAYS));

  // Locate header row (supports A5:M starting at index 0, A1:M with header at index 4, or pure data rows)
  let dataStartIdx = 0;
  let sheetRowOffset = CREDIT_OFFSET_OPENING_DATA_START_ROW;

  if (Number.isInteger(opts.headerRowIndex) && opts.headerRowIndex >= 0) {
    dataStartIdx = opts.headerRowIndex + 1;
    sheetRowOffset = opts.headerRowIndex === 4
      ? (dataStartIdx + 1)
      : (CREDIT_OFFSET_OPENING_HEADER_ROW + 1);
  } else if (opts.includesHeader === false) {
    dataStartIdx = 0;
    sheetRowOffset = Math.floor(Number(opts.dataStartRow) || CREDIT_OFFSET_OPENING_DATA_START_ROW);
  } else {
    let foundHeaderIdx = -1;
    const scanLimit = Math.min(rows.length, 6);
    for (let i = 0; i < scanLimit; i += 1) {
      if (looksLikeOpeningHeaderRow(rows[i])) {
        foundHeaderIdx = i;
        break;
      }
    }
    if (foundHeaderIdx >= 0) {
      dataStartIdx = foundHeaderIdx + 1;
      sheetRowOffset = foundHeaderIdx === 4
        ? (foundHeaderIdx + 2) // 1-based row 6 when input started at row 1
        : (CREDIT_OFFSET_OPENING_HEADER_ROW + 1); // row 6 when input started at header row 5
    } else {
      dataStartIdx = 0;
      sheetRowOffset = Math.floor(Number(opts.dataStartRow) || CREDIT_OFFSET_OPENING_DATA_START_ROW);
    }
  }

  const eligibleRows = [];
  const skippedPendingVerification = [];
  const skippedInvalid = [];

  for (let i = dataStartIdx; i < rows.length; i += 1) {
    const r = Array.isArray(rows[i]) ? rows[i] : [];
    const rowNumber = sheetRowOffset + (i - dataStartIdx);

    const supplierCode = sanitizeOpsText(String(r[0] ?? '').trim().toUpperCase(), 48);
    const supplierName = sanitizeOpsText(r[1] ?? '', 180);
    const creditType = sanitizeOpsText(r[2] ?? '', 100);
    const sourceRef = sanitizeOpsText(r[3] ?? '', 120);
    const openingBalance2027Vnd = parseNullableNumber(r[4]);
    const expiryDate = normalizeIsoDateStrict(r[5]);
    const evidenceRef = sanitizeOpsText(r[6] ?? '', 240);
    const note = sanitizeOpsText(r[7] ?? '', 300);
    const confirmedByLanAnh = sanitizeOpsText(r[8] ?? '', 120);
    const offsetUsed2027Vnd = parseNullableNumber(r[9]) ?? 0;
    const remainingFromSheet = parseNullableNumber(r[10]);
    const syncStatus = sanitizeOpsText(r[11] ?? '', 80);
    const webCreditCode = sanitizeOpsText(String(r[12] ?? '').trim().toUpperCase(), 48);

    // Skip completely empty rows
    if (!supplierCode && !supplierName && openingBalance2027Vnd === null) continue;

    if (!supplierCode || openingBalance2027Vnd === null || openingBalance2027Vnd <= 0) {
      skippedInvalid.push({
        rowNumber,
        supplierCode,
        supplierName,
        openingBalance2027Vnd,
        reason: !supplierCode ? 'MISSING_SUPPLIER_CODE' : 'INVALID_OPENING_BALANCE'
      });
      continue;
    }

    const daysUntilExpiry = expiryDate ? diffCalendarDays(todayICT, expiryDate) : null;
    const isExpired = daysUntilExpiry !== null && daysUntilExpiry < 0;
    const isExpiringSoon = daysUntilExpiry !== null && daysUntilExpiry >= 0 && daysUntilExpiry <= expiringSoonDays;
    const remainingVnd = remainingFromSheet !== null
      ? remainingFromSheet
      : Math.max(0, openingBalance2027Vnd - Math.max(0, offsetUsed2027Vnd));

    const missingReasons = [];
    if (!isMeaningfulEvidence(evidenceRef)) {
      missingReasons.push('MISSING_EVIDENCE');
    }
    if (!isLanAnhOrFounderConfirmed(confirmedByLanAnh)) {
      missingReasons.push('MISSING_LAN_ANH_CONFIRMATION');
    }

    const baseRecord = {
      rowNumber,
      supplierCode,
      supplierName: supplierName || supplierCode,
      creditType,
      sourceRef,
      openingBalance2027Vnd,
      expiryDate,
      daysUntilExpiry,
      isExpired,
      isExpiringSoon,
      evidenceRef,
      note,
      confirmedByLanAnh,
      offsetUsed2027Vnd: Math.max(0, offsetUsed2027Vnd),
      remainingVnd,
      syncStatus,
      webCreditCode,
      isOpeningBalance2027: true,
      generatesBankTransaction: false,
      affectsBankCashflow: false
    };

    if (missingReasons.length > 0) {
      skippedPendingVerification.push({
        ...baseRecord,
        verificationStatus: 'PENDING_VERIFICATION',
        missingReasons
      });
      continue;
    }

    eligibleRows.push({
      ...baseRecord,
      verificationStatus: 'VERIFIED'
    });
  }

  const totalEligibleOpeningVnd = eligibleRows.reduce((sum, x) => sum + x.openingBalance2027Vnd, 0);
  const expiringSoonCount = eligibleRows.filter((x) => x.isExpiringSoon).length;
  const expiredCount = eligibleRows.filter((x) => x.isExpired).length;

  return {
    ok: true,
    sheetId: CREDIT_OFFSET_OPENING_SHEET_ID,
    gid: CREDIT_OFFSET_OPENING_GID,
    tabName: CREDIT_OFFSET_OPENING_TAB_NAME,
    headerRow: CREDIT_OFFSET_OPENING_HEADER_ROW,
    todayICT,
    rows: eligibleRows,
    eligibleRows,
    skippedPendingVerification,
    skippedInvalid,
    summary: {
      totalRead: eligibleRows.length + skippedPendingVerification.length + skippedInvalid.length,
      eligibleCount: eligibleRows.length,
      skippedPendingCount: skippedPendingVerification.length,
      skippedInvalidCount: skippedInvalid.length,
      expiringSoonCount,
      expiredCount,
      totalEligibleOpeningVnd,
      generatesBankTransaction: false
    }
  };
}

/**
 * Fail-Closed error builder when Google Sheets API returns 401/403/404 for the Credit Offset Opening sheet.
 * Guarantees structured non-crashing response and NEVER overwrites existing data with empty state.
 */
export function buildCreditOpeningSheetFailClosedError(httpStatus = 403, detail = '') {
  const statusNum = Number(httpStatus) || 403;
  const detailObj = (detail && typeof detail === 'object') ? detail : {};
  const sheetId = sanitizeOpsText(detailObj.sheetId || CREDIT_OFFSET_OPENING_SHEET_ID, 128) || CREDIT_OFFSET_OPENING_SHEET_ID;
  const gid = sanitizeOpsText(String(detailObj.gid ?? CREDIT_OFFSET_OPENING_GID), 40) || CREDIT_OFFSET_OPENING_GID;
  const saEmail = sanitizeOpsText(detailObj.serviceAccountEmail || '', 160);
  const rawDetailText = typeof detail === 'string'
    ? detail
    : (detailObj.detail || detailObj.message || '');
  const cleanDetail = sanitizeOpsText(rawDetailText, 300);

  let reasonVi = `Không thể đọc nguồn Số dư đầu kỳ Cấn trừ NCC (HTTP ${statusNum})`;
  if (statusNum === 401) {
    reasonVi = 'Token xác thực Google Sheets API đã hết hạn hoặc không hợp lệ (HTTP 401)';
  } else if (statusNum === 403) {
    reasonVi = 'Service Account chưa được cấp quyền truy cập Google Sheet nguồn Số dư đầu kỳ Cấn trừ NCC (HTTP 403)';
  } else if (statusNum === 404) {
    reasonVi = 'Không tìm thấy file hoặc tab "Số dư đầu kỳ" trên Google Sheet Cấn trừ NCC (HTTP 404)';
  }

  const saPart = saEmail ? ` (Service Account: ${saEmail})` : '';
  const detailPart = cleanDetail ? ` Chi tiết: ${cleanDetail}.` : '';
  const messageVi = `${reasonVi}${saPart}. File ID: ${sheetId} (tab "${CREDIT_OFFSET_OPENING_TAB_NAME}", gid=${gid}). Hệ thống dừng an toàn (Fail-Closed) và giữ nguyên dữ liệu hiện có, không ghi đè rỗng.${detailPart}`;

  return {
    ok: false,
    failClosed: true,
    code: 'SHEET_PERMISSION_REQUIRED',
    error: 'SHEET_PERMISSION_REQUIRED',
    httpStatus: statusNum,
    sheetId,
    gid,
    tabName: CREDIT_OFFSET_OPENING_TAB_NAME,
    sheetUrl: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/edit#gid=${encodeURIComponent(gid)}`,
    preserveExistingData: true,
    overwriteExistingWithEmpty: false,
    ...(saEmail ? { serviceAccountEmail: saEmail } : {}),
    ...(cleanDetail ? { detail: cleanDetail } : {}),
    messageVi
  };
}
