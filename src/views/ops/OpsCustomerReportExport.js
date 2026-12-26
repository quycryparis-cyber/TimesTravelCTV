/**
 * Times Travel CTV v6.10.8 (Đợt 3 — #1 T25-M01 + T26-M01)
 * LAZY-ONLY Founder CRM Monthly Report .xlsx Exporter (src/views/ops/OpsCustomerReportExport.js)
 * - NEVER statically imported into CTV portal bundles (0 KB CTV isolation).
 * - Reuses 100% src/utils/OpsXlsxBuilder.js (buildOpsWorkbookXlsx, sanitizeXlsxFormulaString, triggerXlsxDownload) — ZERO PKZIP re-implementation.
 * - Strictly 2 sheets ONLY: "Hiệu quả" and "Công nợ".
 * - Strictly 0-PII: explicitly strips phone, email, birthDate, guestName, address, cccd, taxCode, bankAccount (and all aliases)
 *   plus secondary pattern scrubbing + OWASP Formula Injection neutralization (=, +, -, @, \t, \r).
 * - Zero Unicode Emoji, Zero external CDN.
 */
import {
  buildOpsWorkbookXlsx,
  sanitizeXlsxFormulaString,
  triggerXlsxDownload
} from '../../utils/OpsXlsxBuilder.js';

export const CRM_REPORT_PII_FIELDS = Object.freeze([
  'phone',
  'phones',
  'phoneDigits',
  'rawPhone',
  'primaryPhone',
  'guestPhone',
  'ctvPhone',
  'mobile',
  'tel',
  'email',
  'guestEmail',
  'ctvEmail',
  'salesEmail',
  'ownerEmail',
  'birthDate',
  'dob',
  'birthday',
  'guestName',
  'guestRepName',
  'defaultGuestRepName',
  'fullName',
  'officialName',
  'customerName',
  'aliasName',
  'ctvName',
  'contactName',
  'address',
  'streetAddress',
  'homeAddress',
  'cccd',
  'cmnd',
  'idCard',
  'nationalId',
  'passport',
  'passportNo',
  'taxCode',
  'mst',
  'bankAccount',
  'bankNumber',
  'bankAccountNo',
  'iban',
  'notes',
  'privateNote',
  'careNote',
  'careLogs'
]);

const PII_KEY_SET = new Set(CRM_REPORT_PII_FIELDS.map((k) => k.toLowerCase()));

const EMAIL_PATTERN_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const VN_PHONE_OR_ID_RE = /(?:\+?84|0)(?:[\s.-]?\d){8,10}\b|\b\d{9,12}\b/g;

function toFiniteNumber(val) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function formatCustomerTypeLabel(raw) {
  const t = String(raw || '').trim().toUpperCase();
  if (t === 'CTV') return 'CTV';
  if (t === 'AGENCY' || t === 'DAI_LY' || t === 'ĐẠI LÝ') return 'Đại lý';
  if (t === 'RETAIL' || t === 'KHACH_LE' || t === 'KHÁCH LẺ') return 'Khách lẻ';
  if (t === 'ALL' || !t) return 'Khác';
  return String(raw).trim();
}

function formatActivationStatusLabel(raw) {
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'ACTIVATED' || s === 'APPROVED' || s === 'ACTIVE') return 'Đã kích hoạt';
  if (s === 'PENDING_ACTIVATION' || s === 'PENDING') return 'Chờ kích hoạt';
  if (s === 'UNREGISTERED' || s === 'NOT_ACTIVATED') return 'Chưa đăng ký';
  if (s === 'LOCKED' || s === 'DISABLED') return 'Đã khóa';
  return s ? String(raw).trim() : 'Chưa kích hoạt';
}

function scrubResidualPii(raw) {
  const str = String(raw ?? '').trim();
  if (!str) return '';
  return str
    .replace(EMAIL_PATTERN_RE, '[AN_DANH]')
    .replace(VN_PHONE_OR_ID_RE, '[AN_DANH]');
}

function safeReportTextCell(raw, { preserveFormulaProbe = true, maxLen = 160 } = {}) {
  const cleaned = scrubResidualPii(raw);
  const safe = sanitizeXlsxFormulaString(cleaned, maxLen);
  if (!preserveFormulaProbe) return safe;
  return safe;
}

/**
 * Strip all PII fields from a raw report row before allowlisted projection.
 */
export function stripCrmReportRowPii(rawRow) {
  if (!rawRow || typeof rawRow !== 'object') return {};
  const out = {};
  for (const [key, val] of Object.entries(rawRow)) {
    const kLower = String(key || '').toLowerCase();
    if (PII_KEY_SET.has(kLower)) continue;
    if (/(?:phone|mobile|email|birth|dob|cccd|cmnd|passport|taxcode|mst|bankaccount|banknumber|address|guestname|officialname|aliasname)/i.test(kLower)) {
      continue;
    }
    out[key] = val;
  }
  return out;
}

const PERFORMANCE_COLUMNS = Object.freeze([
  { key: 'stt', header: 'STT', type: 'number', width: 8 },
  { key: 'profileCode', header: 'Mã KH/CTV', type: 'string', width: 16 },
  { key: 'customerTypeLabel', header: 'Loại khách', type: 'string', width: 14 },
  { key: 'sourceLabel', header: 'Nguồn khách', type: 'string', width: 20 },
  { key: 'activationStatusLabel', header: 'Trạng thái kích hoạt', type: 'string', width: 20 },
  { key: 'salesCount', header: 'Số Sales phụ trách', type: 'number', width: 18 },
  { key: 'ordersCount', header: 'Số đơn', type: 'number', width: 12 },
  { key: 'roomNights', header: 'Đêm phòng', type: 'number', width: 12 },
  { key: 'totalRevenueVnd', header: 'Doanh thu (VND)', type: 'number', width: 20 },
  { key: 'totalProfitVnd', header: 'Lợi nhuận (VND)', type: 'number', width: 20 },
  { key: 'periodLabel', header: 'Kỳ báo cáo', type: 'string', width: 14 }
]);

const DEBT_COLUMNS = Object.freeze([
  { key: 'stt', header: 'STT', type: 'number', width: 8 },
  { key: 'profileCode', header: 'Mã KH/CTV', type: 'string', width: 16 },
  { key: 'customerTypeLabel', header: 'Loại khách', type: 'string', width: 14 },
  { key: 'activationStatusLabel', header: 'Trạng thái kích hoạt', type: 'string', width: 20 },
  { key: 'ordersCount', header: 'Số đơn công nợ', type: 'number', width: 16 },
  { key: 'totalReceivableVnd', header: 'Tổng phải thu (VND)', type: 'number', width: 20 },
  { key: 'totalReceivedVnd', header: 'Đã thu (VND)', type: 'number', width: 20 },
  { key: 'remainingDebtVnd', header: 'Còn phải thu (VND)', type: 'number', width: 20 },
  { key: 'overdueDebtVnd', header: 'Quá hạn (VND)', type: 'number', width: 20 },
  { key: 'periodLabel', header: 'Kỳ báo cáo', type: 'string', width: 14 }
]);

function extractRawPerformanceRows(payload) {
  if (!payload || typeof payload !== 'object') return [];
  const candidates = [
    payload.tabs?.performance?.rows,
    payload.performanceRows,
    payload.effectivenessRows,
    payload.hieuQuaRows,
    payload.sheets?.performance,
    payload.sheets?.hieuQua,
    payload.sheets?.['Hiệu quả'],
    payload.summaryRows,
    payload.rows,
    payload.customers
  ];
  for (const arr of candidates) {
    if (Array.isArray(arr)) return arr;
  }
  return [];
}

function extractRawDebtRows(payload, fallbackPerfRows) {
  if (!payload || typeof payload !== 'object') return [];
  const candidates = [
    payload.tabs?.debts?.rows,
    payload.tabs?.debt?.rows,
    payload.debtRows,
    payload.congNoRows,
    payload.sheets?.debt,
    payload.sheets?.congNo,
    payload.sheets?.['Công nợ'],
    payload.debts
  ];
  for (const arr of candidates) {
    if (Array.isArray(arr)) return arr;
  }
  return Array.isArray(fallbackPerfRows)
    ? fallbackPerfRows.filter((r) => {
      const rem = toFiniteNumber(r?.remainingDebtVnd ?? r?.remainingReceivable ?? r?.debtVnd ?? 0);
      const recv = toFiniteNumber(r?.totalReceivableVnd ?? r?.totalRevenueVnd ?? 0);
      return rem > 0 || recv > 0;
    })
    : [];
}

/**
 * Build strictly 2-sheet ("Hiệu quả", "Công nợ"), 0-PII, formula-safe workbook specification
 * for buildOpsWorkbookXlsx().
 */
export function buildFounderMonthlyReportWorkbookData(reportPayload = {}) {
  const payload = reportPayload && typeof reportPayload === 'object' ? reportPayload : {};
  const defaultPeriod = safeReportTextCell(
    payload.periodLabel || payload.periodValue || payload.period || payload.ym || payload.month || new Date().toISOString().slice(0, 7),
    { maxLen: 32 }
  );

  const rawPerf = extractRawPerformanceRows(payload);
  const rawDebt = extractRawDebtRows(payload, rawPerf);

  const perfRows = rawPerf.map((item, idx) => {
    const clean = stripCrmReportRowPii(item);
    const code = safeReportTextCell(
      clean.profileCode || clean.customerCode || clean.groupCode || clean.groupLabel || clean.customerId || `KH_${idx + 1}`,
      { maxLen: 48 }
    );
    return {
      stt: idx + 1,
      profileCode: code,
      customerTypeLabel: safeReportTextCell(formatCustomerTypeLabel(clean.customerType || clean.customerTypeLabel || clean.groupType), { maxLen: 32 }),
      sourceLabel: safeReportTextCell(clean.sourceLabel || clean.sourceChannel || clean.source || 'Khác', { maxLen: 64 }),
      activationStatusLabel: safeReportTextCell(formatActivationStatusLabel(clean.activationStatus || clean.activationStatusLabel), { maxLen: 32 }),
      salesCount: toFiniteNumber(clean.salesCount ?? clean.linkedSalesCount ?? 1),
      ordersCount: toFiniteNumber(clean.ordersCount ?? clean.totalOrders ?? 0),
      roomNights: toFiniteNumber(clean.roomNights ?? clean.totalRoomNights ?? 0),
      totalRevenueVnd: toFiniteNumber(clean.totalRevenueVnd ?? clean.totalReceivableVnd ?? clean.revenueVnd ?? 0),
      totalProfitVnd: toFiniteNumber(clean.totalProfitVnd ?? clean.realizedProfitVnd ?? clean.profitVnd ?? 0),
      periodLabel: safeReportTextCell(clean.periodLabel || clean.period || defaultPeriod, { maxLen: 32 })
    };
  });

  const debtRows = rawDebt.map((item, idx) => {
    const clean = stripCrmReportRowPii(item);
    const code = safeReportTextCell(
      clean.profileCode || clean.customerCode || clean.groupCode || clean.groupLabel || clean.customerId || `KH_${idx + 1}`,
      { maxLen: 48 }
    );
    const totalReceivableVnd = toFiniteNumber(clean.totalReceivableVnd ?? clean.totalRevenueVnd ?? clean.receivableVnd ?? 0);
    const totalReceivedVnd = toFiniteNumber(clean.totalReceivedVnd ?? clean.actualReceivedVnd ?? clean.receivedVnd ?? 0);
    const remainingDebtVnd = clean.remainingDebtVnd !== undefined || clean.remainingReceivable !== undefined || clean.debtVnd !== undefined
      ? toFiniteNumber(clean.remainingDebtVnd ?? clean.remainingReceivable ?? clean.debtVnd ?? 0)
      : Math.max(0, totalReceivableVnd - totalReceivedVnd);
    const overdueDebtVnd = toFiniteNumber(clean.overdueDebtVnd ?? clean.overdueVnd ?? 0);
    return {
      stt: idx + 1,
      profileCode: code,
      customerTypeLabel: safeReportTextCell(formatCustomerTypeLabel(clean.customerType || clean.customerTypeLabel || clean.groupType), { maxLen: 32 }),
      activationStatusLabel: safeReportTextCell(formatActivationStatusLabel(clean.activationStatus || clean.activationStatusLabel), { maxLen: 32 }),
      ordersCount: toFiniteNumber(clean.debtOrdersCount ?? clean.ordersCount ?? 0),
      totalReceivableVnd,
      totalReceivedVnd,
      remainingDebtVnd,
      overdueDebtVnd,
      periodLabel: safeReportTextCell(clean.periodLabel || clean.period || defaultPeriod, { maxLen: 32 })
    };
  });

  const perfSummary = {
    stt: '',
    profileCode: sanitizeXlsxFormulaString('TỔNG CỘNG'),
    customerTypeLabel: `${perfRows.length} dòng`,
    sourceLabel: '',
    activationStatusLabel: '',
    salesCount: perfRows.reduce((s, r) => s + r.salesCount, 0),
    ordersCount: perfRows.reduce((s, r) => s + r.ordersCount, 0),
    roomNights: perfRows.reduce((s, r) => s + r.roomNights, 0),
    totalRevenueVnd: perfRows.reduce((s, r) => s + r.totalRevenueVnd, 0),
    totalProfitVnd: perfRows.reduce((s, r) => s + r.totalProfitVnd, 0),
    periodLabel: defaultPeriod
  };

  const debtSummary = {
    stt: '',
    profileCode: sanitizeXlsxFormulaString('TỔNG CỘNG'),
    customerTypeLabel: `${debtRows.length} dòng`,
    activationStatusLabel: '',
    ordersCount: debtRows.reduce((s, r) => s + r.ordersCount, 0),
    totalReceivableVnd: debtRows.reduce((s, r) => s + r.totalReceivableVnd, 0),
    totalReceivedVnd: debtRows.reduce((s, r) => s + r.totalReceivedVnd, 0),
    remainingDebtVnd: debtRows.reduce((s, r) => s + r.remainingDebtVnd, 0),
    overdueDebtVnd: debtRows.reduce((s, r) => s + r.overdueDebtVnd, 0),
    periodLabel: defaultPeriod
  };

  return {
    periodLabel: defaultPeriod,
    piiStripped: true,
    sheets: [
      {
        name: 'Hiệu quả',
        columns: PERFORMANCE_COLUMNS,
        rows: perfRows,
        summaryTopRow: perfSummary,
        freezeRows: 2
      },
      {
        name: 'Công nợ',
        columns: DEBT_COLUMNS,
        rows: debtRows,
        summaryTopRow: debtSummary,
        freezeRows: 2
      }
    ]
  };
}

/**
 * Build valid PKZIP .xlsx via OpsXlsxBuilder.js and trigger browser download.
 */
export function exportFounderCrmMonthlyXlsx(reportPayload = {}, { filename = '' } = {}) {
  const wbData = buildFounderMonthlyReportWorkbookData(reportPayload);
  const bytes = buildOpsWorkbookXlsx({
    sheets: wbData.sheets,
    canViewFinancialColumns: true,
    canViewNet: true,
    canViewCommission: true,
    canViewActualPaid: true
  });
  const periodSlug = String(wbData.periodLabel || 'Thang')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'Thang';
  const rawName = String(filename || `TimesTravel_CRM_BaoCao_${periodSlug}.xlsx`).trim();
  const safeName = rawName.toLowerCase().endsWith('.xlsx') ? rawName : `${rawName}.xlsx`;
  const downloaded = triggerXlsxDownload(bytes, safeName);
  return {
    ok: true,
    filename: safeName,
    bytes,
    sheets: wbData.sheets,
    downloaded
  };
}
