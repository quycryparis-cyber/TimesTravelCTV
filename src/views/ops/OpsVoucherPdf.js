/**
 * Times Travel CTV v6.8.6 — Read-Only Cash Voucher Print / PDF Builder (src/views/ops/OpsVoucherPdf.js)
 * Renders A4 portrait (default) / A5 formal Vietnamese accounting vouchers for PT (Phieu thu), PC (Phieu chi), ADJ (Phieu dieu chinh/dao).
 * Strictly 100% READ-ONLY: zero network calls, zero state mutations, zero external CDN, zero Emoji Unicode.
 * Customer receipt (PT) NEVER exposes internal notes (v.note), NET, profit, actualPaid, or commission.
 */

const DEFAULT_BRAND = Object.freeze({
  companyName: 'CÔNG TY TNHH THƯƠNG MẠI VÀ DỊCH VỤ DU LỊCH TIMES TRAVEL',
  shortName: 'TIMES TRAVEL',
  address: 'Hà Nội · Đà Nẵng · Phú Thọ · Hệ thống Times Travel',
  taxCode: '',
  hotline: '0348.191.188',
  email: 'ketoan@timestravel.vn',
  website: 'https://ctv.timestravel.vn',
  logoUrl: ''
});

const DEFAULT_VAT_DISCLAIMER = 'Phiếu thu này chỉ có giá trị xác nhận Times Travel đã nhận khoản thanh toán của Quý khách, không có giá trị thay thế hóa đơn GTGT (VAT).';

function buildTimesTravelInlineLogoSvg(shortName = 'TIMES TRAVEL') {
  const safeShort = escapeHtml(shortName || 'TIMES TRAVEL');
  return `<svg class="tt-vpdf-logo-svg" viewBox="0 0 184 48" width="146" height="38" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${safeShort}">
    <rect x="0" y="0" width="44" height="44" rx="10" fill="#A3164B"/>
    <circle cx="22" cy="22" r="13" fill="none" stroke="#FFFFFF" stroke-width="2"/>
    <path d="M12 22h20M22 9c3.8 3.6 5.5 8 5.5 13s-1.7 9.4-5.5 13c-3.8-3.6-5.5-8-5.5-13s1.7-9.4 5.5-13z" fill="none" stroke="#FFFFFF" stroke-width="1.6"/>
    <path d="M14 16h16M14 28h16" stroke="#FBCFE8" stroke-width="1.2"/>
    <text x="54" y="21" font-family="system-ui, -apple-system, Segoe UI, Arial, sans-serif" font-size="14" font-weight="900" letter-spacing="0.8" fill="#A3164B">TIMES TRAVEL</text>
    <text x="54" y="36" font-family="system-ui, -apple-system, Segoe UI, Arial, sans-serif" font-size="9.5" font-weight="700" letter-spacing="1.2" fill="#4B5563">PHIẾU XÁC NHẬN</text>
  </svg>`;
}

const VOUCHER_META = Object.freeze({
  PT: {
    title: 'PHIẾU THU',
    formCode: 'Mẫu số 01 - TT',
    formNote: '(Ban hành theo Thông tư 200/2014/TT-BTC)',
    counterpartyLabel: 'Họ và tên người nộp tiền',
    reasonLabel: 'Lý do nộp',
    amountLabel: 'Số tiền thu',
    signer4Title: 'Người nộp tiền',
    accent: '#047857'
  },
  PC: {
    title: 'PHIẾU CHI',
    formCode: 'Mẫu số 02 - TT',
    formNote: '(Ban hành theo Thông tư 200/2014/TT-BTC)',
    counterpartyLabel: 'Họ và tên người nhận tiền',
    reasonLabel: 'Lý do chi',
    amountLabel: 'Số tiền chi',
    signer4Title: 'Người nhận tiền',
    accent: '#A3164B'
  },
  ADJ: {
    title: 'PHIẾU ĐIỀU CHỈNH / ĐẢO BÚT TOÁN',
    formCode: 'Mẫu nội bộ ADJ - TT',
    formNote: '(Chứng từ điều chỉnh sổ kế toán nội bộ)',
    counterpartyLabel: 'Đối tượng liên quan',
    reasonLabel: 'Lý do điều chỉnh / đảo',
    amountLabel: 'Số tiền điều chỉnh',
    signer4Title: 'Người xác nhận',
    accent: '#B45309'
  }
});

const IMPACT_LABELS = Object.freeze({
  CASH_ONLY: 'Chỉ điều chỉnh tiền mặt / quỹ (CASH_ONLY)',
  REVENUE_ADJUST: 'Điều chỉnh doanh thu (REVENUE_ADJUST)',
  COST_ADJUST: 'Điều chỉnh chi phí / giá vốn (COST_ADJUST)'
});

const DIGITS = Object.freeze(['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín']);
const SCALES = Object.freeze(['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ']);

function readThreeDigits(num, hasHigherGroup) {
  const n = Math.floor(Math.abs(num)) % 1000;
  const hundreds = Math.floor(n / 100);
  const tens = Math.floor((n % 100) / 10);
  const ones = n % 10;
  const parts = [];

  if (hundreds > 0 || hasHigherGroup) {
    parts.push(`${DIGITS[hundreds]} trăm`);
  }

  if (tens === 0) {
    if (ones > 0 && (hundreds > 0 || hasHigherGroup)) {
      parts.push(`linh ${DIGITS[ones]}`);
    } else if (ones > 0) {
      parts.push(DIGITS[ones]);
    }
  } else if (tens === 1) {
    if (ones === 0) {
      parts.push('mười');
    } else if (ones === 5) {
      parts.push('mười lăm');
    } else {
      parts.push(`mười ${DIGITS[ones]}`);
    }
  } else {
    parts.push(`${DIGITS[tens]} mươi`);
    if (ones === 1) {
      parts.push('mốt');
    } else if (ones === 4) {
      parts.push('tư');
    } else if (ones === 5) {
      parts.push('lăm');
    } else if (ones > 0) {
      parts.push(DIGITS[ones]);
    }
  }

  return parts.join(' ').trim();
}

/**
 * Convert an integer VND amount into formal Vietnamese currency words.
 * Example: 1800000 -> "Một triệu tám trăm nghìn đồng chẵn."
 */
export function numberToVietnameseWords(amount) {
  const numeric = Number(amount);
  if (!Number.isFinite(numeric)) return 'Không đồng chẵn.';
  const rounded = Math.round(numeric);
  if (rounded === 0) return 'Không đồng chẵn.';

  const isNegative = rounded < 0;
  let remaining = Math.abs(rounded);
  const groups = [];
  while (remaining > 0) {
    groups.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }

  const chunks = [];
  for (let i = groups.length - 1; i >= 0; i -= 1) {
    const val = groups[i];
    if (val === 0) continue;
    const hasHigher = i < groups.length - 1;
    const text = readThreeDigits(val, hasHigher);
    const scale = SCALES[i] || '';
    if (text) {
      chunks.push(scale ? `${text} ${scale}` : text);
    }
  }

  const joined = chunks.join(' ').replace(/\s+/g, ' ').trim();
  const prefixed = isNegative ? `âm ${joined}` : joined;
  const capitalized = prefixed.charAt(0).toUpperCase() + prefixed.slice(1);
  return `${capitalized} đồng chẵn.`;
}

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatVnd(amount, { showPlus = false } = {}) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : (showPlus && rounded > 0 ? '+' : '');
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function parseVoucherDateParts(rawDate) {
  const s = String(rawDate || '').trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (isoMatch) {
    return { year: isoMatch[1], month: isoMatch[2], day: isoMatch[3] };
  }
  const dmyMatch = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(s);
  if (dmyMatch) {
    return {
      day: dmyMatch[1].padStart(2, '0'),
      month: dmyMatch[2].padStart(2, '0'),
      year: dmyMatch[3]
    };
  }
  const dt = s ? new Date(s) : new Date();
  const safe = Number.isNaN(dt.getTime()) ? new Date() : dt;
  return {
    day: String(safe.getDate()).padStart(2, '0'),
    month: String(safe.getMonth() + 1).padStart(2, '0'),
    year: String(safe.getFullYear())
  };
}

export const UNVERIFIED_RECEIPT_LABEL = 'CHƯA XÁC NHẬN THU TIỀN';
export const UNVERIFIED_RECEIPT_PDF_REASON = 'UNVERIFIED_OR_PENDING_RECEIPT';

const NON_EXPORTABLE_VOUCHER_STATUSES = Object.freeze(new Set([
  'pending',
  'pending_verify',
  'pending_confirm',
  'unverified',
  'waiting',
  'waiting_confirm',
  'draft',
  'void',
  'voided',
  'cancelled',
  'canceled',
  'deleted',
  'rejected'
]));

const BLOCKED_VERIFICATION_STATUSES = Object.freeze(new Set([
  'pending',
  'pending_verify',
  'pending_confirm',
  'unverified',
  'rejected'
]));

const FUND_ACCOUNT_GROUP_LABELS = Object.freeze({
  COMPANY_BANK: 'TK Công ty',
  PL_ACCOUNT: 'TK PL',
  NTS_ACCOUNT: 'TK NTS',
  OTHER_SOURCE: 'Nguồn khác',
  SUPPLIER_FUND_OFFSET: 'Bù trừ Quỹ/Công nợ NCC'
});

function normalizePdfFundAccountGroup(raw) {
  const s = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .trim()
    .toUpperCase()
    .replace(/[\s/-]+/g, '_')
    .replace(/[^A-Z0-9_]/g, '');
  if (!s) return '';
  if (s === 'COMPANY_BANK' || s === 'COMPANY_ACCOUNT' || s === 'TK_CONG_TY' || s === 'CONGTY' || s === 'COMPANY') return 'COMPANY_BANK';
  if (s === 'PL_ACCOUNT' || s === 'TK_PL' || s === 'PL') return 'PL_ACCOUNT';
  if (s === 'NTS_ACCOUNT' || s === 'TK_NTS' || s === 'NTS') return 'NTS_ACCOUNT';
  if (
    s === 'SUPPLIER_FUND_OFFSET'
    || s === 'BU_TRU_QUY'
    || s === 'BU_TRU_QUY_NCC'
    || s === 'BU_TRU_CONG_NO_NCC'
    || s === 'OFFSET_NCC'
    || s === 'SUPPLIER_OFFSET'
    || s === 'QUY_NCC_OFFSET'
  ) {
    return 'SUPPLIER_FUND_OFFSET';
  }
  if (s === 'OTHER_SOURCE' || s === 'NGUON_KHAC' || s === 'PERSONAL_ACCOUNT' || s === 'CASH') return 'OTHER_SOURCE';
  return '';
}

/**
 * Format technical payment method codes (bank_transfer / cash / card / supplier_fund / ...)
 * into formal Vietnamese labels aligned with the 4 standard fund sources + separated SUPPLIER_FUND_OFFSET.
 * Guarantees 0 raw technical strings like 'bank_transfer' appear on printed PDFs.
 */
export function formatPaymentMethodVi(paymentMethod, fundAccountGroup = '', bankAccount = '') {
  const rawMethod = String(paymentMethod || '').trim();
  const pm = rawMethod
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  const rawGroup = String(fundAccountGroup || '').trim();
  const group = rawGroup ? normalizePdfFundAccountGroup(rawGroup) : '';
  const bankLabel = String(bankAccount || '').trim().slice(0, 80);

  if (
    group === 'SUPPLIER_FUND_OFFSET'
    || pm === 'supplier_fund_offset'
    || pm === 'supplier_fund'
    || pm === 'bu_tru_quy'
    || pm === 'offset_ncc'
    || pm.includes('supplier_fund')
  ) {
    return 'Bù trừ Quỹ/Công nợ NCC';
  }
  if (pm === 'voucher_ncc' || pm === 'supplier_voucher') {
    return 'Voucher NCC';
  }
  if (pm === 'cash' || pm === 'tien_mat') {
    return 'Tiền mặt';
  }
  if (pm === 'card' || pm === 'the' || pm === 'credit_card') {
    return 'Thẻ';
  }
  if (pm === 'other') {
    return 'Nguồn khác';
  }
  if (
    !pm
    || pm === 'bank_transfer'
    || pm === 'transfer'
    || pm === 'chuyen_khoan'
    || pm === 'vietqr'
    || pm === 'qr'
    || pm.includes('bank_transfer')
  ) {
    const groupLabel = group && FUND_ACCOUNT_GROUP_LABELS[group]
      ? FUND_ACCOUNT_GROUP_LABELS[group]
      : '';
    if (groupLabel) {
      return `Chuyển khoản / ${groupLabel}`;
    }
    if (bankLabel) {
      return `Chuyển khoản (${bankLabel})`;
    }
    return 'Chuyển khoản ngân hàng';
  }
  return rawMethod.replace(/bank_transfer/gi, 'Chuyển khoản ngân hàng');
}

const EXPORTABLE_VOUCHER_TYPES = Object.freeze(new Set([
  'PT',
  'RECEIPT',
  'PC',
  'PAYMENT',
  'ADJ',
  'ADJUSTMENT'
]));

function resolveVoucherRecord(raw) {
  const payload = raw && typeof raw === 'object' ? raw : {};
  const receipt = payload.receipt && typeof payload.receipt === 'object'
    ? payload.receipt
    : (payload.receiptPdf && typeof payload.receiptPdf === 'object' ? payload.receiptPdf : null);
  const voucherObj = payload.voucher && typeof payload.voucher === 'object' ? payload.voucher : null;
  const v = receipt || voucherObj || payload;
  return { payload, receipt, voucherObj, v };
}

/**
 * Two-prong positive verification rule matching server canExportOfficialReceiptPdf():
 *   - Blocks PTC, pending/unverified/draft/void/cancelled/deleted/rejected,
 *     isVerified === false, exportablePdf === false, and unverified PT1000 (UNC without bank proof)
 *   - Preserves valid legacy PT with bankTxId / linkedBankTxId / reconcileTxId / reconcileIdemKey /
 *     sourcePtcVoucherNo / isVerifiedDynamicQr / QR_AUTO_RECEIPT / isVerified === true / approved cash with createdBy
 */
export function isVerifiedReceiptVoucher(raw) {
  if (!raw || typeof raw !== 'object') return false;
  const { payload, voucherObj, v } = resolveVoucherRecord(raw);
  if (v.exportablePdf === false || voucherObj?.exportablePdf === false || payload.exportablePdf === false) {
    return false;
  }
  if (v.isVerified === false || voucherObj?.isVerified === false || payload.isVerified === false) {
    return false;
  }
  if (
    v.isVoided === true || v.isCancelled === true || v.isDeleted === true
    || voucherObj?.isVoided === true || voucherObj?.isCancelled === true || voucherObj?.isDeleted === true
    || payload.isVoided === true || payload.isCancelled === true || payload.isDeleted === true
  ) {
    return false;
  }

  const statuses = [v.status, voucherObj?.status, payload.status]
    .map((s) => String(s || '').trim().toLowerCase())
    .filter(Boolean);
  if (statuses.some((s) => NON_EXPORTABLE_VOUCHER_STATUSES.has(s))) {
    return false;
  }
  const verifyStatuses = [v.verificationStatus, voucherObj?.verificationStatus, payload.verificationStatus]
    .map((s) => String(s || '').trim().toLowerCase())
    .filter(Boolean);
  if (verifyStatuses.some((s) => BLOCKED_VERIFICATION_STATUSES.has(s))) {
    return false;
  }
  const approvalStatuses = [v.approvalStatus, voucherObj?.approvalStatus, payload.approvalStatus]
    .map((s) => String(s || '').trim().toLowerCase())
    .filter(Boolean);
  if (approvalStatuses.some((s) => NON_EXPORTABLE_VOUCHER_STATUSES.has(s))) {
    return false;
  }

  const voucherNo = String(v.voucherNo || v.id || voucherObj?.voucherNo || payload.voucherNo || '').trim().toUpperCase();
  if (/^PTC/i.test(voucherNo)) return false;

  const rawType = String(
    v.voucherType || v.type || voucherObj?.voucherType || voucherObj?.type || payload.voucherType || payload.type || ''
  ).trim().toUpperCase();
  if (rawType !== 'PT' && rawType !== 'RECEIPT') return false;

  const pm = String(v.paymentMethod || voucherObj?.paymentMethod || '').trim().toLowerCase();
  const stLower = String(v.status || voucherObj?.status || '').trim().toLowerCase();
  const apprLower = String(v.approvalStatus || voucherObj?.approvalStatus || '').trim().toLowerCase();
  const sourceTagUpper = String(v.sourceTag || voucherObj?.sourceTag || '').trim().toUpperCase();
  const hasCreator = Boolean(String(
    v.createdBy || v.createdByEmail || v.approvedBy || voucherObj?.createdBy || voucherObj?.approvedBy || ''
  ).trim());
  const isCashApproved = (pm === 'cash' || pm === 'tien_mat')
    && hasCreator
    && (apprLower === 'approved' || apprLower === 'confirmed' || stLower === 'approved' || stLower === 'confirmed');

  const hasMoneyProof = Boolean(
    v.bankTxId || voucherObj?.bankTxId
    || v.linkedBankTxId || voucherObj?.linkedBankTxId
    || v.reconcileTxId || voucherObj?.reconcileTxId
    || v.reconcileIdemKey || voucherObj?.reconcileIdemKey
    || v.sourcePtcVoucherNo || voucherObj?.sourcePtcVoucherNo
    || v.isVerifiedDynamicQr === true || voucherObj?.isVerifiedDynamicQr === true
    || sourceTagUpper === 'QR_AUTO_RECEIPT'
    || v.isVerified === true || voucherObj?.isVerified === true || payload.isVerified === true
    || isCashApproved
  );
  if (!hasMoneyProof) return false;

  const hasOrderCode = Boolean(String(v.orderCode || voucherObj?.orderCode || '').trim());
  if (hasOrderCode) {
    const allocStatus = String(v.allocationStatus || voucherObj?.allocationStatus || '').trim().toLowerCase();
    if (allocStatus === 'unallocated' || allocStatus === 'pending_allocation') return false;
  }

  return true;
}

/**
 * Strictly determine whether a cash voucher is allowed to be exported as PDF.
 * - PT/RECEIPT: MUST pass 2-prong positive rule (isVerifiedReceiptVoucher); locks PT1000 fail-closed
 * - PC/PAYMENT/ADJ: Allowed when active and not voided/pending/unverified/deleted/exportablePdf=false
 * - PTC/CQ/missing type: Strictly FALSE
 */
export function isVoucherPdfExportable(raw) {
  if (!raw || typeof raw !== 'object') return false;
  const { payload, voucherObj, v } = resolveVoucherRecord(raw);
  if (v.exportablePdf === false || voucherObj?.exportablePdf === false || payload.exportablePdf === false) {
    return false;
  }
  if (v.isVerified === false || voucherObj?.isVerified === false || payload.isVerified === false) {
    return false;
  }
  if (
    v.isVoided === true || v.isCancelled === true || v.isDeleted === true
    || voucherObj?.isVoided === true || voucherObj?.isCancelled === true || voucherObj?.isDeleted === true
    || payload.isVoided === true || payload.isCancelled === true || payload.isDeleted === true
  ) {
    return false;
  }

  const statuses = [v.status, voucherObj?.status, payload.status]
    .map((s) => String(s || '').trim().toLowerCase())
    .filter(Boolean);
  if (statuses.some((s) => NON_EXPORTABLE_VOUCHER_STATUSES.has(s))) {
    return false;
  }
  const verifyStatuses = [v.verificationStatus, voucherObj?.verificationStatus, payload.verificationStatus]
    .map((s) => String(s || '').trim().toLowerCase())
    .filter(Boolean);
  if (verifyStatuses.some((s) => BLOCKED_VERIFICATION_STATUSES.has(s))) {
    return false;
  }

  const voucherNo = String(v.voucherNo || v.id || voucherObj?.voucherNo || payload.voucherNo || '').trim().toUpperCase();
  if (/^PTC/i.test(voucherNo)) return false;

  const rawType = String(
    v.voucherType || v.type || voucherObj?.voucherType || voucherObj?.type || payload.voucherType || payload.type || ''
  ).trim().toUpperCase();
  if (!rawType || rawType === 'PTC' || rawType === 'PENDING_RECEIPT') return false;
  if (rawType === 'PT' || rawType === 'RECEIPT') {
    return isVerifiedReceiptVoucher(raw);
  }
  return EXPORTABLE_VOUCHER_TYPES.has(rawType);
}

function stripAccountingNoteFromPdfObject(obj) {
  if (!obj || typeof obj !== 'object') return {};
  const clone = { ...obj };
  delete clone.accountingNote;
  delete clone.hasAccountingNote;
  delete clone.accounting_note;
  delete clone.has_accounting_note;
  return clone;
}

function scrubAccountingNoteFromPdfText(raw, leakedNote = '') {
  let text = String(raw || '');
  if (!text) return '';
  const needle = String(leakedNote || '').trim();
  if (needle && needle.length >= 3) {
    text = text.split(needle).join('');
  }
  text = text
    .split(/\r?\n/)
    .filter((ln) => !/^\s*(?:[-*•]\s*)?(?:ghi\s*ch[uú]\s*(?:cho\s*)?k[eế]\s*to[aá]n|accounting\s*note|accountingNote)\s*[:：\-]?/iu.test(ln))
    .join('\n')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return text;
}

function normalizeVoucherInput(raw) {
  if (!isVoucherPdfExportable(raw)) {
    throw Object.assign(
      new Error('VOUCHER_NOT_EXPORTABLE: Không thể xuất PDF cho phiếu thu chưa xác nhận tiền về, phiếu thu chờ (PTC) hoặc phiếu đã hủy.'),
      { code: 'VOUCHER_NOT_EXPORTABLE', reason: UNVERIFIED_RECEIPT_PDF_REASON }
    );
  }
  const { payload, voucherObj, v: rawV } = resolveVoucherRecord(raw);
  const rawOrder = payload.order && typeof payload.order === 'object' ? payload.order : {};
  const leakedAccountingNote = String(
    rawOrder.accountingNote || rawOrder.accounting_note || rawV?.accountingNote || rawV?.accounting_note || payload?.accountingNote || ''
  ).trim();
  const v = stripAccountingNoteFromPdfObject(rawV);
  const order = stripAccountingNoteFromPdfObject(rawOrder);
  const rawType = String(
    v.voucherType || v.type || voucherObj?.voucherType || voucherObj?.type || payload.voucherType || payload.type || ''
  ).trim().toUpperCase();
  const voucherType = (rawType === 'PC' || rawType === 'PAYMENT')
    ? 'PC'
    : ((rawType === 'ADJ' || rawType === 'ADJUSTMENT')
      ? 'ADJ'
      : ((rawType === 'PT' || rawType === 'RECEIPT') ? 'PT' : ''));
  if (!voucherType) {
    throw Object.assign(
      new Error('VOUCHER_NOT_EXPORTABLE: Loại chứng từ không được phép xuất PDF.'),
      { code: 'VOUCHER_NOT_EXPORTABLE' }
    );
  }

  const rawAmount = voucherType === 'ADJ'
    ? Number(v.signedAmount ?? v.amount ?? 0)
    : Number(v.amount ?? v.signedAmount ?? 0);
  const amount = Number.isFinite(rawAmount) ? Math.round(rawAmount) : 0;

  const counterpartyName = String(
    v.payerName
      || v.partyName
      || v.counterpartyName
      || v.receiverName
      || v.payeeName
      || (voucherType === 'PT' ? order.guestRepName : order.primaryServiceName)
      || order.guestRepName
      || ''
  ).trim();

  const counterpartyAddress = String(
    v.counterpartyAddress || v.address || v.counterpartyPhone || order.guestPhone || ''
  ).trim();

  const orderCode = String(v.orderCode || order.orderCode || '').trim().toUpperCase();
  // STRICTLY NEVER fall back to internal v.note / v.internalNote / v.reconcileNote / accountingNote!
  const rawReason = voucherType === 'PT'
    ? String(v.reason || (orderCode ? `Thanh toán cho đơn hàng ${orderCode}` : 'Thanh toán dịch vụ du lịch')).trim()
    : String(v.reason || v.description || '').trim();
  const reason = scrubAccountingNoteFromPdfText(rawReason, leakedAccountingNote)
    || (voucherType === 'PT' ? (orderCode ? `Thanh toán cho đơn hàng ${orderCode}` : 'Thanh toán dịch vụ du lịch') : '');

  const voucherNo = String(v.voucherNo || v.id || 'CHƯA CẤP SỐ').trim();
  const voucherDate = v.receiptDate || v.voucherDate || v.txDate || v.issuedAt || v.createdAt || new Date().toISOString().slice(0, 10);
  const paymentMethod = String(v.paymentMethodLabel || v.paymentMethod || v.fundName || '').trim();
  const fundAccountGroup = String(
    v.fundAccountGroup || v.accountGroup || voucherObj?.fundAccountGroup || voucherObj?.accountGroup || payload.fundAccountGroup || ''
  ).trim();
  const bankAccount = String(v.bankAccount || '').trim();
  const refVoucherNo = String(v.refVoucherNo || v.txRef || v.attachedDocs || '').trim();
  const accountingImpact = String(v.accountingImpact || 'CASH_ONLY').trim().toUpperCase();
  const createdByName = String(v.issuedByName || v.createdByName || v.createdBy || 'Bộ phận Kế toán').trim();
  const dataEnv = String(v.dataEnv || payload.dataEnv || '').trim().toLowerCase();

  // Historical snapshot remainingReceivableAfter for PT (fallback to order.remainingReceivable for legacy pre-v6.8.6 PT)
  const hasSnapshotRemaining = v.remainingReceivableAfter !== undefined
    && v.remainingReceivableAfter !== null
    && v.remainingReceivableAfter !== '';
  let remainingReceivableAfter = null;
  if (hasSnapshotRemaining && Number.isFinite(Number(v.remainingReceivableAfter))) {
    remainingReceivableAfter = Math.max(0, Math.round(Number(v.remainingReceivableAfter)));
  } else if (voucherType === 'PT' && order && (order.remainingReceivable !== undefined || order.totalReceivable !== undefined)) {
    const fallbackVal = order.remainingReceivable !== undefined
      ? Number(order.remainingReceivable)
      : Math.max(0, (Number(order.totalReceivable) || 0) - (Number(order.actualReceived) || 0));
    if (Number.isFinite(fallbackVal)) {
      remainingReceivableAfter = Math.max(0, Math.round(fallbackVal));
    }
  }
  const isSnapshotRemaining = v.isSnapshotRemaining === true || hasSnapshotRemaining;
  const remainingLabel = String(
    v.remainingLabel
      || (isSnapshotRemaining ? 'Còn phải thu sau lần thu' : 'Còn phải thu hiện tại')
  ).trim();
  const amountInWords = String(v.amountInWords || '').trim();
  const vatDisclaimer = String(v.vatDisclaimer || DEFAULT_VAT_DISCLAIMER).trim();
  const payloadBrand = (v.brand && typeof v.brand === 'object')
    ? v.brand
    : ((payload.brand && typeof payload.brand === 'object') ? payload.brand : {});

  return {
    voucherType,
    voucherNo,
    voucherDate,
    orderCode,
    amount,
    amountInWords,
    counterpartyName,
    counterpartyAddress,
    reason,
    paymentMethod,
    fundAccountGroup,
    bankAccount,
    refVoucherNo,
    accountingImpact,
    createdByName,
    dataEnv,
    remainingReceivableAfter,
    isSnapshotRemaining,
    remainingLabel,
    vatDisclaimer,
    payloadBrand,
    guestRepName: String(order.guestRepName || '').trim(),
    primaryServiceName: String(order.primaryServiceName || '').trim()
  };
}

/**
 * Build standalone HTML document for printing or saving voucher as A4 portrait (default) or A5 PDF.
 * Pure function — 0 side effects, 0 external CDN, 0 internal note/NET/profit leakage.
 */
export function buildOpsVoucherPrintHtml(voucherData, { brandConfig = {}, paperSize = 'A4' } = {}) {
  const v = normalizeVoucherInput(voucherData);
  const meta = VOUCHER_META[v.voucherType];
  if (!meta) {
    throw Object.assign(
      new Error('VOUCHER_NOT_EXPORTABLE: Loại chứng từ không có mẫu in hợp lệ.'),
      { code: 'VOUCHER_NOT_EXPORTABLE' }
    );
  }
  const apiProfile = voucherData?.companyProfile && typeof voucherData.companyProfile === 'object'
    ? voucherData.companyProfile
    : {};
  const profileDefaults = {
    ...(apiProfile.displayName || apiProfile.name ? { companyName: apiProfile.displayName || apiProfile.name } : {}),
    ...(apiProfile.shortName ? { shortName: apiProfile.shortName } : {}),
    ...(apiProfile.address ? { address: apiProfile.address } : {}),
    ...(apiProfile.hotline ? { hotline: apiProfile.hotline } : {})
  };
  const brand = {
    ...DEFAULT_BRAND,
    ...v.payloadBrand,
    ...profileDefaults,
    ...(brandConfig && typeof brandConfig === 'object' ? brandConfig : {})
  };
  const dateParts = parseVoucherDateParts(v.voucherDate);
  const amountWords = v.amountInWords || numberToVietnameseWords(v.amount);
  const formattedAmount = formatVnd(v.amount, { showPlus: v.voucherType === 'ADJ' });
  const initialSize = String(paperSize || 'A4').toUpperCase() === 'A5' ? 'A5' : 'A4';

  const formattedMethod = formatPaymentMethodVi(v.paymentMethod, v.fundAccountGroup, v.bankAccount);
  const paymentDisplay = (
    v.bankAccount
    && !formattedMethod.includes(v.bankAccount)
    && formattedMethod !== 'Bù trừ Quỹ/Công nợ NCC'
  )
    ? `${formattedMethod} · ${v.bankAccount}`
    : formattedMethod;
  const pilotWatermark = v.dataEnv === 'pilot'
    ? '<div class="tt-vpdf-pilot-badge">BẢN THỬ NGHIỆM (PILOT)</div>'
    : '';

  const hasSafeInlineLogoUrl = typeof brand.logoUrl === 'string' && brand.logoUrl.trim().startsWith('data:image/');
  const logoHtml = hasSafeInlineLogoUrl
    ? `<img class="tt-vpdf-logo" src="${escapeHtml(brand.logoUrl)}" alt="${escapeHtml(brand.shortName)}">`
    : buildTimesTravelInlineLogoSvg(brand.shortName);

  const impactRow = v.voucherType === 'ADJ'
    ? `<div class="tt-vpdf-row">
         <span class="tt-vpdf-k">Tác động sổ kế toán:</span>
         <span class="tt-vpdf-v">${escapeHtml(IMPACT_LABELS[v.accountingImpact] || v.accountingImpact)}</span>
       </div>`
    : '';

  const refRow = v.refVoucherNo && v.voucherType !== 'PT'
    ? `<div class="tt-vpdf-row">
         <span class="tt-vpdf-k">Kèm theo / Tham chiếu:</span>
         <span class="tt-vpdf-v">${escapeHtml(v.refVoucherNo)}</span>
       </div>`
    : '';

  const extraOrderRow = v.primaryServiceName && v.voucherType !== 'PT'
    ? `<div class="tt-vpdf-row">
         <span class="tt-vpdf-k">Dịch vụ / Đơn hàng:</span>
         <span class="tt-vpdf-v">${escapeHtml(v.orderCode ? `${v.orderCode} · ${v.primaryServiceName}` : v.primaryServiceName)}</span>
       </div>`
    : `<div class="tt-vpdf-row">
         <span class="tt-vpdf-k">Mã đơn nội bộ:</span>
         <span class="tt-vpdf-v">${escapeHtml(v.orderCode || '—')}</span>
       </div>`;

  const remainingHtml = v.voucherType === 'PT' && v.remainingReceivableAfter !== null
    ? `<div class="tt-vpdf-remaining-row" data-remaining-snapshot="${v.isSnapshotRemaining ? 'true' : 'false'}">
         <span class="tt-vpdf-remaining-lbl">${escapeHtml(v.isSnapshotRemaining ? 'Còn phải thu sau lần thu' : v.remainingLabel)}:</span>
         <strong class="tt-vpdf-remaining-val">${escapeHtml(v.remainingReceivableAfter > 0 ? formatVnd(v.remainingReceivableAfter) : '0đ (Đã thanh toán đủ)')}</strong>
       </div>`
    : '';

  const vatDisclaimerHtml = v.voucherType === 'PT'
    ? `<div class="tt-vpdf-vat-disclaimer" data-vat-disclaimer="true">${escapeHtml(v.vatDisclaimer)}</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(meta.title)} - ${escapeHtml(v.voucherNo)}</title>
  <style>
    :root {
      --vpdf-brand: #A3164B;
      --vpdf-accent: ${meta.accent};
      --vpdf-ink: #111827;
      --vpdf-muted: #4B5563;
      --vpdf-border: #D1D5DB;
      --vpdf-soft: #F9FAFB;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 18px;
      background: #E5E7EB;
      color: var(--vpdf-ink);
      font-family: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
      font-size: 13px;
      line-height: 1.48;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .tt-vpdf-toolbar {
      max-width: 210mm;
      margin: 0 auto 14px;
      background: #FFFFFF;
      border: 1px solid var(--vpdf-border);
      border-radius: 12px;
      padding: 10px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
      box-shadow: 0 2px 8px rgba(17, 24, 39, 0.08);
    }
    .tt-vpdf-tb-title {
      font-weight: 800;
      font-size: 13.5px;
      color: var(--vpdf-ink);
    }
    .tt-vpdf-tb-actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }
    .tt-vpdf-btn {
      border: 1px solid var(--vpdf-border);
      background: #FFFFFF;
      color: var(--vpdf-ink);
      border-radius: 8px;
      padding: 7px 12px;
      font-size: 12.5px;
      font-weight: 700;
      cursor: pointer;
    }
    .tt-vpdf-btn.is-primary {
      background: var(--vpdf-brand);
      border-color: var(--vpdf-brand);
      color: #FFFFFF;
    }
    .tt-vpdf-btn.is-active {
      background: #FFF1F5;
      border-color: var(--vpdf-brand);
      color: var(--vpdf-brand);
    }
    .tt-vpdf-sheet {
      position: relative;
      margin: 0 auto;
      background: #FFFFFF;
      border: 1px solid #D1D5DB;
      border-radius: 6px;
      padding: 18px 24px 16px;
      box-shadow: 0 12px 30px rgba(17, 24, 39, 0.12);
    }
    .tt-vpdf-sheet.size-A5 {
      width: 210mm;
      min-height: 146mm;
    }
    .tt-vpdf-sheet.size-A4 {
      width: 210mm;
      min-height: 280mm;
      padding: 26px 32px 24px;
    }
    .tt-vpdf-pilot-badge {
      position: absolute;
      top: 10px;
      right: 16px;
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid #F59E0B;
      background: #FEF3C7;
      color: #92400E;
      font-size: 10px;
      font-weight: 800;
      letter-spacing: 0.05em;
    }
    .tt-vpdf-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      border-bottom: 2px solid var(--vpdf-brand);
      padding-bottom: 10px;
      margin-bottom: 12px;
    }
    .tt-vpdf-brand-col {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      max-width: 66%;
    }
    .tt-vpdf-logo {
      max-height: 42px;
      max-width: 120px;
      object-fit: contain;
    }
    .tt-vpdf-logo-svg {
      display: block;
      flex-shrink: 0;
    }
    .tt-vpdf-remaining-row {
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px dashed #F9A8D4;
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      font-size: 13px;
    }
    .tt-vpdf-remaining-lbl {
      font-weight: 700;
      color: var(--vpdf-muted);
    }
    .tt-vpdf-remaining-val {
      font-size: 15px;
      font-weight: 800;
      color: var(--vpdf-ink);
      font-variant-numeric: tabular-nums;
    }
    .tt-vpdf-vat-disclaimer {
      margin-top: 14px;
      padding: 10px 14px;
      border-radius: 8px;
      background: #F9FAFB;
      border: 1px solid #D1D5DB;
      color: #374151;
      font-size: 12px;
      font-weight: 600;
      line-height: 1.45;
    }
    .tt-vpdf-logo-mark {
      background: var(--vpdf-brand);
      color: #FFFFFF;
      font-weight: 900;
      font-size: 12px;
      letter-spacing: 0.06em;
      padding: 7px 10px;
      border-radius: 8px;
      white-space: nowrap;
    }
    .tt-vpdf-company-name {
      font-size: 12px;
      font-weight: 800;
      color: var(--vpdf-ink);
      text-transform: uppercase;
      line-height: 1.3;
    }
    .tt-vpdf-company-sub {
      font-size: 11px;
      color: var(--vpdf-muted);
      margin-top: 2px;
    }
    .tt-vpdf-form-col {
      text-align: right;
      font-size: 11px;
      color: var(--vpdf-muted);
      min-width: 170px;
    }
    .tt-vpdf-form-code {
      font-weight: 800;
      color: var(--vpdf-ink);
      font-size: 11.5px;
    }
    .tt-vpdf-title-wrap {
      text-align: center;
      margin: 6px 0 12px;
      position: relative;
    }
    .tt-vpdf-title {
      margin: 0;
      font-size: 20px;
      font-weight: 900;
      letter-spacing: 0.04em;
      color: var(--vpdf-accent);
      text-transform: uppercase;
    }
    .tt-vpdf-date {
      font-size: 12.5px;
      font-style: italic;
      color: var(--vpdf-muted);
      margin-top: 2px;
    }
    .tt-vpdf-meta-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      background: var(--vpdf-soft);
      border: 1px solid var(--vpdf-border);
      border-radius: 8px;
      padding: 7px 12px;
      margin-bottom: 12px;
      font-size: 12.5px;
    }
    .tt-vpdf-meta-item strong {
      color: var(--vpdf-ink);
    }
    .tt-vpdf-body {
      display: flex;
      flex-direction: column;
      gap: 7px;
      margin-bottom: 14px;
    }
    .tt-vpdf-row {
      display: flex;
      align-items: baseline;
      gap: 8px;
      border-bottom: 1px dotted #D1D5DB;
      padding-bottom: 4px;
    }
    .tt-vpdf-k {
      font-weight: 700;
      color: var(--vpdf-muted);
      white-space: nowrap;
      min-width: 170px;
    }
    .tt-vpdf-v {
      flex: 1;
      color: var(--vpdf-ink);
      font-weight: 600;
      word-break: break-word;
    }
    .tt-vpdf-amount-box {
      background: #FFF1F5;
      border: 1px solid #FBCFE8;
      border-radius: 10px;
      padding: 10px 14px;
      margin: 6px 0 4px;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .tt-vpdf-amount-top {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }
    .tt-vpdf-amount-lbl {
      font-size: 12px;
      font-weight: 700;
      color: var(--vpdf-muted);
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }
    .tt-vpdf-amount-val {
      font-size: 20px;
      font-weight: 900;
      color: var(--vpdf-accent);
      font-variant-numeric: tabular-nums;
    }
    .tt-vpdf-amount-words {
      font-size: 12.5px;
      font-style: italic;
      color: var(--vpdf-ink);
    }
    .tt-vpdf-sigs {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 10px;
      margin-top: 16px;
      text-align: center;
    }
    .tt-vpdf-sig-box {
      display: flex;
      flex-direction: column;
      align-items: center;
      min-height: 92px;
    }
    .tt-vpdf-sig-role {
      font-size: 12px;
      font-weight: 800;
      color: var(--vpdf-ink);
    }
    .tt-vpdf-sig-hint {
      font-size: 10.5px;
      font-style: italic;
      color: var(--vpdf-muted);
      margin-top: 2px;
    }
    .tt-vpdf-sig-name {
      margin-top: auto;
      padding-top: 40px;
      font-size: 12px;
      font-weight: 700;
      color: var(--vpdf-ink);
    }
    .tt-vpdf-footer {
      margin-top: 14px;
      padding-top: 8px;
      border-top: 1px solid var(--vpdf-border);
      display: flex;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 10.5px;
      color: var(--vpdf-muted);
    }
    @page {
      size: A4 portrait;
      margin: 12mm;
    }
    @media print {
      body { background: #FFFFFF; padding: 0; }
      .tt-vpdf-toolbar { display: none !important; }
      .tt-vpdf-sheet {
        width: 100% !important;
        min-height: auto !important;
        border: 0 !important;
        border-radius: 0 !important;
        box-shadow: none !important;
        padding: 4mm 6mm !important;
      }
    }
  </style>
</head>
<body>
  <div class="tt-vpdf-toolbar">
    <span class="tt-vpdf-tb-title">Xem trước bản in · ${escapeHtml(v.voucherNo)}</span>
    <div class="tt-vpdf-tb-actions">
      <button type="button" class="tt-vpdf-btn${initialSize === 'A4' ? ' is-active' : ''}" data-size="A4">Khổ A4 dọc</button>
      <button type="button" class="tt-vpdf-btn${initialSize === 'A5' ? ' is-active' : ''}" data-size="A5">Khổ A5 ngang</button>
      <button type="button" class="tt-vpdf-btn is-primary" id="tt-vpdf-print-btn">In / Lưu PDF</button>
      <button type="button" class="tt-vpdf-btn" id="tt-vpdf-close-btn">Đóng</button>
    </div>
  </div>

  <article class="tt-vpdf-sheet size-${initialSize}" id="tt-vpdf-sheet">
    ${pilotWatermark}
    <header class="tt-vpdf-head">
      <div class="tt-vpdf-brand-col">
        ${logoHtml}
        <div>
          <div class="tt-vpdf-company-name">${escapeHtml(brand.companyName)}</div>
          <div class="tt-vpdf-company-sub">${escapeHtml(brand.address)}${brand.taxCode ? ` · MST: ${escapeHtml(brand.taxCode)}` : ''}</div>
          ${brand.hotline || brand.email ? `<div class="tt-vpdf-company-sub">${[brand.hotline ? `Hotline: ${escapeHtml(brand.hotline)}` : '', brand.email ? `Email: ${escapeHtml(brand.email)}` : ''].filter(Boolean).join(' · ')}</div>` : ''}
        </div>
      </div>
      <div class="tt-vpdf-form-col">
        <div class="tt-vpdf-form-code">${escapeHtml(meta.formCode)}</div>
        <div>${escapeHtml(meta.formNote)}</div>
      </div>
    </header>

    <div class="tt-vpdf-title-wrap">
      <h1 class="tt-vpdf-title">${escapeHtml(meta.title)}</h1>
      <div class="tt-vpdf-date">Ngày ${escapeHtml(dateParts.day)} tháng ${escapeHtml(dateParts.month)} năm ${escapeHtml(dateParts.year)}</div>
    </div>

    <div class="tt-vpdf-meta-bar">
      <span class="tt-vpdf-meta-item">Số phiếu: <strong>${escapeHtml(v.voucherNo)}</strong></span>
      <span class="tt-vpdf-meta-item">Mã đơn nội bộ: <strong>${escapeHtml(v.orderCode || '—')}</strong></span>
      <span class="tt-vpdf-meta-item">Hình thức / Quỹ: <strong>${escapeHtml(paymentDisplay)}</strong></span>
    </div>

    <section class="tt-vpdf-body">
      <div class="tt-vpdf-row">
        <span class="tt-vpdf-k">${escapeHtml(meta.counterpartyLabel)}:</span>
        <span class="tt-vpdf-v">${escapeHtml(v.counterpartyName || '—')}</span>
      </div>
      <div class="tt-vpdf-row">
        <span class="tt-vpdf-k">Địa chỉ / Liên hệ:</span>
        <span class="tt-vpdf-v">${escapeHtml(v.counterpartyAddress || '—')}</span>
      </div>
      ${extraOrderRow}
      <div class="tt-vpdf-row">
        <span class="tt-vpdf-k">${escapeHtml(meta.reasonLabel)}:</span>
        <span class="tt-vpdf-v">${escapeHtml(v.reason || '—')}</span>
      </div>
      ${impactRow}
      ${refRow}
      <div class="tt-vpdf-amount-box">
        <div class="tt-vpdf-amount-top">
          <span class="tt-vpdf-amount-lbl">${escapeHtml(meta.amountLabel)}</span>
          <span class="tt-vpdf-amount-val">${escapeHtml(formattedAmount)}</span>
        </div>
        <div class="tt-vpdf-amount-words">Bằng chữ: <strong>${escapeHtml(amountWords)}</strong></div>
        ${remainingHtml}
      </div>
    </section>

    <section class="tt-vpdf-sigs">
      <div class="tt-vpdf-sig-box">
        <div class="tt-vpdf-sig-role">Xác nhận đơn vị</div>
        <div class="tt-vpdf-sig-hint">(Ký, họ tên, đóng dấu)</div>
        <div class="tt-vpdf-sig-name"></div>
      </div>
      <div class="tt-vpdf-sig-box">
        <div class="tt-vpdf-sig-role">Kế toán</div>
        <div class="tt-vpdf-sig-hint">(Ký, họ tên)</div>
        <div class="tt-vpdf-sig-name"></div>
      </div>
      <div class="tt-vpdf-sig-box">
        <div class="tt-vpdf-sig-role">Người lập phiếu</div>
        <div class="tt-vpdf-sig-hint">(Ký, họ tên)</div>
        <div class="tt-vpdf-sig-name">${escapeHtml(v.createdByName)}</div>
      </div>
      <div class="tt-vpdf-sig-box">
        <div class="tt-vpdf-sig-role">${escapeHtml(meta.signer4Title)}</div>
        <div class="tt-vpdf-sig-hint">(Ký, họ tên)</div>
        <div class="tt-vpdf-sig-name">${escapeHtml(v.counterpartyName)}</div>
      </div>
    </section>

    ${vatDisclaimerHtml}

    <footer class="tt-vpdf-footer">
      <span>Chứng từ xuất từ Khu làm việc Times Travel · Chỉ đọc</span>
      <span>Xuất phiếu không thực hiện thu/chi tiền.</span>
    </footer>
  </article>

  <script>
    (function () {
      var sheet = document.getElementById('tt-vpdf-sheet');
      var sizeBtns = document.querySelectorAll('[data-size]');
      var pageStyle = document.createElement('style');
      document.head.appendChild(pageStyle);
      function applySize(sz) {
        if (!sheet) return;
        sheet.classList.remove('size-A5', 'size-A4');
        sheet.classList.add('size-' + sz);
        pageStyle.textContent = sz === 'A4'
          ? '@page { size: A4 portrait; margin: 12mm; }'
          : '@page { size: A5 landscape; margin: 8mm; }';
        for (var i = 0; i < sizeBtns.length; i++) {
          sizeBtns[i].classList.toggle('is-active', sizeBtns[i].getAttribute('data-size') === sz);
        }
      }
      for (var i = 0; i < sizeBtns.length; i++) {
        sizeBtns[i].addEventListener('click', function () {
          applySize(this.getAttribute('data-size') || 'A4');
        });
      }
      var pBtn = document.getElementById('tt-vpdf-print-btn');
      if (pBtn) pBtn.addEventListener('click', function () { window.print(); });
      var cBtn = document.getElementById('tt-vpdf-close-btn');
      if (cBtn) cBtn.addEventListener('click', function () { window.close(); });
    })();
  </script>
</body>
</html>`;
}

/**
 * Open clean print / PDF save window for a PT / PC / ADJ voucher.
 * Strictly 100% READ-ONLY — never triggers any network or state mutation.
 */
export function exportOpsVoucherPdf(voucherData, { brandConfig = {}, doc = null, paperSize = 'A4', autoPrint = true } = {}) {
  const html = buildOpsVoucherPrintHtml(voucherData, { brandConfig, paperSize });
  const normalized = normalizeVoucherInput(voucherData);
  const targetDoc = doc || (typeof document !== 'undefined' ? document : null);
  const targetWin = targetDoc?.defaultView || (typeof window !== 'undefined' ? window : null);

  if (targetWin && typeof targetWin.open === 'function') {
    try {
      const popup = targetWin.open('', '_blank', 'noopener=no,width=940,height=720');
      if (popup && popup.document) {
        popup.document.open();
        popup.document.write(html);
        popup.document.close();
        if (typeof popup.focus === 'function') popup.focus();
        if (autoPrint && typeof popup.print === 'function') {
          setTimeout(() => {
            try { popup.print(); } catch {}
          }, 180);
        }
        return { ok: true, mode: 'window', voucherNo: normalized.voucherNo, html };
      }
    } catch {}
  }

  // Fallback when popups are blocked: hidden print iframe inside current document
  if (targetDoc && targetDoc.body && typeof targetDoc.createElement === 'function') {
    try {
      const iframe = targetDoc.createElement('iframe');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '1px';
      iframe.style.height = '1px';
      iframe.style.border = '0';
      iframe.style.opacity = '0';
      targetDoc.body.appendChild(iframe);

      const frameWin = iframe.contentWindow;
      const frameDoc = iframe.contentDocument || frameWin?.document;
      if (frameDoc) {
        frameDoc.open();
        frameDoc.write(html);
        frameDoc.close();
        if (autoPrint && frameWin && typeof frameWin.print === 'function') {
          setTimeout(() => {
            try {
              frameWin.focus();
              frameWin.print();
            } catch {}
            setTimeout(() => {
              if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
            }, 1500);
          }, 160);
        } else {
          setTimeout(() => {
            if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
          }, 1500);
        }
        return { ok: true, mode: 'iframe', voucherNo: normalized.voucherNo, html };
      }
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    } catch {}
  }

  return { ok: true, mode: 'html_only', voucherNo: normalized.voucherNo, html };
}
