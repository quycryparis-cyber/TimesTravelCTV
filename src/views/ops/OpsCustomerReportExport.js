/**
 * Times Travel CTV v6.11.34 (Thẻ 31 — M12)
 * LAZY-ONLY Founder CRM Monthly Report .xlsx Exporter (src/views/ops/OpsCustomerReportExport.js)
 * - NEVER statically imported into CTV portal bundles (0 KB CTV isolation).
 * - Reuses 100% src/utils/OpsXlsxBuilder.js (buildOpsWorkbookXlsx, sanitizeXlsxFormulaString, triggerXlsxDownload) — ZERO PKZIP re-implementation.
 * - Strictly 2 sheets ONLY:
 *     1. "Hiệu quả" (Lợi nhuận theo khách — sắp giảm dần theo lợi nhuận + cột/chú thích đơn Chờ NET)
 *     2. "Công nợ" (Sổ công nợ 5 cột theo ngày đặt đơn chính thức: Đầu kỳ, Phát sinh, Đã thu đã đối soát, Điều chỉnh/Hoàn, Cuối kỳ + cảnh báo chưa đối soát)
 * - Strictly 0-PII: explicitly strips phone, email, birthDate, guestName, address, cccd, taxCode, bankAccount, CSKH notes (and all aliases)
 *   plus secondary pattern scrubbing + OWASP Formula Injection neutralization (=, +, -, @, \t, \r).
 * - Zero Unicode Emoji, Zero external CDN.
 */
import {
  buildOpsWorkbookXlsx,
  coerceAccountingNumberCell,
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
  'zaloPhone',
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
  'salesName',
  'payerName',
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
  'internalNote',
  'careNote',
  'careLogs',
  'careHistory',
  'careSchedules',
  'accountingNote'
]);

const PII_KEY_SET = new Set(CRM_REPORT_PII_FIELDS.map((k) => k.toLowerCase()));

const EMAIL_PATTERN_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const VN_PHONE_OR_ID_RE = /(?:\+?84|0)(?:[\s.-]?\d){8,10}\b|\b\d{9,12}\b/g;

function toFiniteNumber(val) {
  const coerced = coerceAccountingNumberCell(val);
  return coerced !== null ? coerced : 0;
}

function normalizeCustomerTypeCode(raw) {
  const t = String(raw || '').trim().toUpperCase();
  if (t === 'CTV') return 'CTV';
  if (t === 'AGENCY' || t === 'DAI_LY' || t === 'ĐẠI LÝ') return 'AGENCY';
  if (t === 'RETAIL' || t === 'KHACH_LE' || t === 'KHÁCH LẺ') return 'RETAIL';
  return t || 'OTHER';
}

function formatCustomerTypeLabel(raw) {
  const t = normalizeCustomerTypeCode(raw);
  if (t === 'CTV') return 'CTV';
  if (t === 'AGENCY') return 'Đại lý';
  if (t === 'RETAIL') return 'Khách lẻ';
  if (t === 'ALL' || t === 'OTHER') return 'Khác';
  return String(raw).trim();
}

function formatActivationStatusLabel(raw, customerTypeRaw = '') {
  if (normalizeCustomerTypeCode(customerTypeRaw) === 'RETAIL') {
    return 'Không áp dụng';
  }
  const s = String(raw || '').trim().toUpperCase();
  if (s === 'ACTIVATED' || s === 'APPROVED' || s === 'ACTIVE') return 'Đã kích hoạt';
  if (s === 'PENDING_ACTIVATION' || s === 'PENDING') return 'Chờ kích hoạt';
  if (s === 'UNREGISTERED' || s === 'NOT_ACTIVATED') return 'Chưa đăng ký';
  if (s === 'LOCKED' || s === 'DISABLED') return 'Đã khóa';
  return s ? String(raw).trim() : 'Chưa kích hoạt';
}

function sanitizeSourceForReport(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return 'Nguồn cá nhân';
  const low = s.toLowerCase();
  if (low === 'outside_web' || low === 'ngoài web' || low === 'ngoai web') return 'Nguồn cá nhân';
  if (low === 'company') return 'Nguồn công ty';
  if (low === 'personal') return 'Nguồn cá nhân';
  if (low === 'online_web') return 'Nguồn online (từ Web)';
  if (low === 'tiktok') return 'Nguồn TikTok';
  if (low === 'fanpage') return 'Nguồn FanPage';
  if (low === 'zalo_oa') return 'Zalo OA';
  return s;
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
    if (/(?:phone|mobile|email|birth|dob|cccd|cmnd|passport|taxcode|mst|bankaccount|banknumber|address|guestname|officialname|aliasname|carenote|carelog|accountingnote)/i.test(kLower)) {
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
  { key: 'sourceLabel', header: 'Nguồn khách', type: 'string', width: 22 },
  { key: 'activationStatusLabel', header: 'Trạng thái kích hoạt', type: 'string', width: 20 },
  { key: 'salesCount', header: 'Số Sales phụ trách', type: 'number', width: 18 },
  { key: 'ordersCount', header: 'Số đơn hợp lệ', type: 'number', width: 14 },
  { key: 'roomNights', header: 'Đêm phòng', type: 'number', width: 12 },
  { key: 'totalRevenueVnd', header: 'Doanh thu (VND)', type: 'number', width: 20 },
  { key: 'totalProfitVnd', header: 'Lợi nhuận (VND)', type: 'number', width: 20 },
  { key: 'pendingNetCount', header: 'Đơn Chờ NET', type: 'number', width: 14 },
  { key: 'profitNote', header: 'Ghi chú NET', type: 'string', width: 24 },
  { key: 'periodLabel', header: 'Kỳ báo cáo', type: 'string', width: 14 }
]);

const DEBT_COLUMNS = Object.freeze([
  { key: 'stt', header: 'STT', type: 'number', width: 8 },
  { key: 'profileCode', header: 'Mã KH/CTV', type: 'string', width: 16 },
  { key: 'customerTypeLabel', header: 'Loại khách', type: 'string', width: 14 },
  { key: 'activationStatusLabel', header: 'Trạng thái kích hoạt', type: 'string', width: 20 },
  { key: 'ordersCount', header: 'Số đơn công nợ', type: 'number', width: 16 },
  { key: 'openingBalanceVnd', header: 'Đầu kỳ (VND)', type: 'number', width: 20 },
  { key: 'incurredVnd', header: 'Phát sinh (VND)', type: 'number', width: 20 },
  { key: 'receivedReconciledVnd', header: 'Đã thu đã đối soát (VND)', type: 'number', width: 24 },
  { key: 'adjustmentRefundVnd', header: 'Điều chỉnh/Hoàn (VND)', type: 'number', width: 22 },
  { key: 'endingBalanceVnd', header: 'Cuối kỳ (VND)', type: 'number', width: 20 },
  { key: 'endingStatusLabel', header: 'Trạng thái cuối kỳ', type: 'string', width: 18 },
  { key: 'reconciliationNote', header: 'Đối soát', type: 'string', width: 32 },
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
      const end = toFiniteNumber(r?.endingBalanceVnd ?? r?.remainingDebtVnd ?? r?.remainingReceivable ?? r?.debtVnd ?? 0);
      const inc = toFiniteNumber(r?.incurredVnd ?? r?.totalReceivableVnd ?? r?.totalRevenueVnd ?? 0);
      const op = toFiniteNumber(r?.openingBalanceVnd ?? 0);
      return end !== 0 || inc > 0 || op !== 0;
    })
    : [];
}

function buildProfitNoteText(ordersCount, pendingNetCount, allPendingNet) {
  if (allPendingNet || (ordersCount > 0 && pendingNetCount >= ordersCount)) {
    return pendingNetCount > 0 ? `Chờ NET (${pendingNetCount} đơn)` : 'Chờ NET';
  }
  if (pendingNetCount > 0) {
    return `Còn ${pendingNetCount} đơn Chờ NET`;
  }
  return 'Đủ NET';
}

/**
 * Build strictly 2-sheet ("Hiệu quả", "Công nợ"), 0-PII, formula-safe workbook specification
 * for buildOpsWorkbookXlsx():
 *  - Sheet 1 ("Hiệu quả"): Lợi nhuận theo khách — sorted DESC by profit + Chờ NET annotations.
 *  - Sheet 2 ("Công nợ"): Sổ công nợ 5 cột (Đầu kỳ, Phát sinh, Đã thu đã đối soát, Điều chỉnh/Hoàn, Cuối kỳ)
 *    with reconciliation warning banner at top when unreconciled data is flagged.
 */
export function buildFounderMonthlyReportWorkbookData(reportPayload = {}) {
  const payload = reportPayload && typeof reportPayload === 'object' ? reportPayload : {};
  const defaultPeriod = safeReportTextCell(
    payload.periodLabel || payload.periodValue || payload.period || payload.ym || payload.month || new Date().toISOString().slice(0, 7),
    { maxLen: 32 }
  );

  const rawPerf = extractRawPerformanceRows(payload);
  const rawDebt = extractRawDebtRows(payload, rawPerf);

  const mappedPerf = rawPerf.map((item, idx) => {
    const clean = stripCrmReportRowPii(item);
    const code = safeReportTextCell(
      clean.profileCode || clean.customerCode || clean.groupCode || clean.groupLabel || clean.customerId || `KH_${idx + 1}`,
      { maxLen: 48 }
    );
    const cType = clean.customerType || clean.customerTypeLabel || clean.groupType;
    const ordersCount = toFiniteNumber(clean.validOrdersCount ?? clean.ordersCount ?? clean.totalOrders ?? 0);
    const pendingNetCount = Math.max(0, toFiniteNumber(clean.pendingNetCount ?? clean.pendingNetOrdersCount ?? 0));
    const completeNetOrdersCount = clean.completeNetOrdersCount !== undefined
      ? Math.max(0, toFiniteNumber(clean.completeNetOrdersCount))
      : Math.max(0, ordersCount - pendingNetCount);
    const allPendingNet = clean.allPendingNet === true
      || (ordersCount > 0 && completeNetOrdersCount === 0 && pendingNetCount > 0)
      || (clean.totalProfitVnd === null && pendingNetCount > 0);
    const totalProfitVnd = toFiniteNumber(clean.completeNetProfitVnd ?? clean.totalProfitVnd ?? clean.realizedProfitVnd ?? clean.profitVnd ?? 0);
    const totalRevenueVnd = toFiniteNumber(clean.totalRevenueVnd ?? clean.totalReceivableVnd ?? clean.revenueVnd ?? 0);
    const profitNote = safeReportTextCell(
      clean.profitNote || buildProfitNoteText(ordersCount, pendingNetCount, allPendingNet),
      { maxLen: 80 }
    );
    return {
      _allPendingNet: allPendingNet,
      _origIdx: idx,
      stt: idx + 1,
      profileCode: code,
      customerTypeLabel: safeReportTextCell(formatCustomerTypeLabel(cType), { maxLen: 32 }),
      sourceLabel: safeReportTextCell(sanitizeSourceForReport(clean.sourceLabel || clean.sourceChannel || clean.source || 'Nguồn cá nhân'), { maxLen: 64 }),
      activationStatusLabel: safeReportTextCell(formatActivationStatusLabel(clean.activationStatus || clean.activationStatusLabel, cType), { maxLen: 32 }),
      salesCount: toFiniteNumber(clean.salesCount ?? clean.linkedSalesCount ?? 1),
      ordersCount,
      roomNights: toFiniteNumber(clean.roomNights ?? clean.totalRoomNights ?? 0),
      totalRevenueVnd,
      totalProfitVnd,
      pendingNetCount,
      profitNote,
      periodLabel: safeReportTextCell(clean.periodLabel || clean.period || defaultPeriod, { maxLen: 32 })
    };
  });

  // M12: Sort Sheet 1 descending by profit (rows with all orders pending NET placed after numeric profit rows)
  mappedPerf.sort((a, b) => {
    if (a._allPendingNet !== b._allPendingNet) return a._allPendingNet ? 1 : -1;
    if (b.totalProfitVnd !== a.totalProfitVnd) return b.totalProfitVnd - a.totalProfitVnd;
    if (b.totalRevenueVnd !== a.totalRevenueVnd) return b.totalRevenueVnd - a.totalRevenueVnd;
    return a._origIdx - b._origIdx;
  });

  const perfRows = mappedPerf.map((row, idx) => {
    const { _allPendingNet, _origIdx, ...rest } = row;
    return { ...rest, stt: idx + 1 };
  });

  let anyRowUnreconciled = false;
  const debtRows = rawDebt.map((item, idx) => {
    const clean = stripCrmReportRowPii(item);
    const code = safeReportTextCell(
      clean.profileCode || clean.customerCode || clean.groupCode || clean.groupLabel || clean.customerId || `KH_${idx + 1}`,
      { maxLen: 48 }
    );
    const cType = clean.customerType || clean.customerTypeLabel || clean.groupType;
    const has5ColFields = (
      clean.openingBalanceVnd !== undefined
      || clean.incurredVnd !== undefined
      || clean.receivedReconciledVnd !== undefined
      || clean.adjustmentRefundVnd !== undefined
      || clean.endingBalanceVnd !== undefined
      || clean.refundPaidVnd !== undefined
      || clean.cancelReductionVnd !== undefined
    );

    const openingBalanceVnd = has5ColFields
      ? toFiniteNumber(clean.openingBalanceVnd ?? clean.openingDebtVnd ?? 0)
      : 0;
    const incurredVnd = has5ColFields
      ? toFiniteNumber(clean.incurredVnd ?? clean.totalReceivableVnd ?? clean.totalRevenueVnd ?? clean.receivableVnd ?? 0)
      : toFiniteNumber(clean.totalReceivableVnd ?? clean.totalRevenueVnd ?? clean.receivableVnd ?? 0);
    const receivedReconciledVnd = has5ColFields
      ? toFiniteNumber(clean.receivedReconciledVnd ?? clean.totalReceivedVnd ?? clean.actualReceivedVnd ?? clean.receivedVnd ?? 0)
      : toFiniteNumber(clean.totalReceivedVnd ?? clean.actualReceivedVnd ?? clean.receivedVnd ?? 0);
    const adjustmentRefundVnd = has5ColFields
      ? (clean.adjustmentRefundVnd !== undefined
        ? toFiniteNumber(clean.adjustmentRefundVnd)
        : (toFiniteNumber(clean.refundPaidVnd ?? 0) - toFiniteNumber(clean.cancelReductionVnd ?? 0)))
      : 0;
    const endingBalanceVnd = has5ColFields
      ? (clean.endingBalanceVnd !== undefined
        ? toFiniteNumber(clean.endingBalanceVnd)
        : (openingBalanceVnd + incurredVnd - receivedReconciledVnd + adjustmentRefundVnd))
      : ((clean.remainingDebtVnd !== undefined || clean.remainingReceivable !== undefined || clean.debtVnd !== undefined)
        ? toFiniteNumber(clean.remainingDebtVnd ?? clean.remainingReceivable ?? clean.debtVnd ?? 0)
        : Math.max(0, incurredVnd - receivedReconciledVnd));

    const endingStatusLabel = safeReportTextCell(
      clean.endingStatusLabel
      || (endingBalanceVnd < 0 ? 'Chờ hoàn' : (endingBalanceVnd > 0 ? 'Còn phải thu' : 'Đã tất toán')),
      { maxLen: 32 }
    );
    const rowUnrec = Boolean(clean.hasUnreconciledData === true || clean.unreconciled === true || clean.reconciliationWarning);
    if (rowUnrec) anyRowUnreconciled = true;
    const reconciliationNote = safeReportTextCell(
      clean.reconciliationWarning || (rowUnrec ? 'Chưa đối soát' : 'Đã đối soát'),
      { maxLen: 96 }
    );

    return {
      stt: idx + 1,
      profileCode: code,
      customerTypeLabel: safeReportTextCell(formatCustomerTypeLabel(cType), { maxLen: 32 }),
      activationStatusLabel: safeReportTextCell(formatActivationStatusLabel(clean.activationStatus || clean.activationStatusLabel, cType), { maxLen: 32 }),
      ordersCount: toFiniteNumber(clean.debtOrdersCount ?? clean.ordersCount ?? 0),
      openingBalanceVnd,
      incurredVnd,
      receivedReconciledVnd,
      adjustmentRefundVnd,
      endingBalanceVnd,
      endingStatusLabel,
      reconciliationNote,
      periodLabel: safeReportTextCell(clean.periodLabel || clean.period || defaultPeriod, { maxLen: 32 })
    };
  });

  const rawWarning = String(
    payload.reconciliationWarning
    || payload.tabs?.debts?.reconciliationWarning
    || ((payload.hasUnreconciledData === true || payload.unreconciled === true || anyRowUnreconciled)
      ? 'Kỳ số liệu chưa đối soát đầy đủ'
      : '')
  ).trim();
  const reconciliationWarning = rawWarning ? safeReportTextCell(rawWarning, { maxLen: 160 }) : '';

  const totalPendingNetCount = perfRows.reduce((s, r) => s + r.pendingNetCount, 0);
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
    pendingNetCount: totalPendingNetCount,
    profitNote: totalPendingNetCount > 0 ? `Tổng ${totalPendingNetCount} đơn Chờ NET` : 'Đủ NET',
    periodLabel: defaultPeriod
  };

  const totalEndingVnd = debtRows.reduce((s, r) => s + r.endingBalanceVnd, 0);
  const debtSummary = {
    stt: '',
    profileCode: sanitizeXlsxFormulaString('TỔNG CỘNG'),
    customerTypeLabel: `${debtRows.length} dòng`,
    activationStatusLabel: '',
    ordersCount: debtRows.reduce((s, r) => s + r.ordersCount, 0),
    openingBalanceVnd: debtRows.reduce((s, r) => s + r.openingBalanceVnd, 0),
    incurredVnd: debtRows.reduce((s, r) => s + r.incurredVnd, 0),
    receivedReconciledVnd: debtRows.reduce((s, r) => s + r.receivedReconciledVnd, 0),
    adjustmentRefundVnd: debtRows.reduce((s, r) => s + r.adjustmentRefundVnd, 0),
    endingBalanceVnd: totalEndingVnd,
    endingStatusLabel: totalEndingVnd < 0 ? 'Chờ hoàn' : (totalEndingVnd > 0 ? 'Còn phải thu' : 'Đã tất toán'),
    reconciliationNote: reconciliationWarning
      ? sanitizeXlsxFormulaString(`CẢNH BÁO: ${reconciliationWarning}`, 160)
      : 'Đã đối soát',
    periodLabel: defaultPeriod
  };

  return {
    periodLabel: defaultPeriod,
    piiStripped: true,
    hasUnreconciledData: Boolean(reconciliationWarning),
    reconciliationWarning,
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
export function exportFounderCrmMonthlyXlsx(reportPayload = {}, { filename = '', download = true } = {}) {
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
  const downloaded = download === false ? false : triggerXlsxDownload(bytes, safeName);
  return {
    ok: true,
    filename: safeName,
    bytes,
    sheets: wbData.sheets,
    hasUnreconciledData: wbData.hasUnreconciledData,
    reconciliationWarning: wbData.reconciliationWarning,
    downloaded
  };
}
