/**
 * Times Travel CTV v6.8.6 (#7) — Zero-CDN Pure JS EMVCo VietQR + ISO/IEC 18004 QR Matrix (V1..10 ECC-M)
 * - Strictly Ops-only lazy module (0 KB in CTV public bundle, 0 external CDN, 0 Emoji)
 * - Pilot Firewall: dataEnv !== 'live' ALWAYS forces PILOT_MOCK_BANK_ACCOUNT with red warning banner
 * - Mathematical verification: CRC16-CCITT (0x1021/0xFFFF) + Reed-Solomon GF(256) zero-syndrome check
 */
import { bindVndMoneyInput, formatVndDot, formatVndNumberDots } from './CurrencyMarkupInput.js';

export const VIETQR_FUND_ACCOUNT_GROUPS = Object.freeze({
  COMPANY_BANK: Object.freeze({ key: 'COMPANY_BANK', label: 'TK Công ty', qrCtvAllowed: true }),
  PL_ACCOUNT: Object.freeze({ key: 'PL_ACCOUNT', label: 'TK PL', qrCtvAllowed: false }),
  NTS_ACCOUNT: Object.freeze({ key: 'NTS_ACCOUNT', label: 'TK NTS', qrCtvAllowed: false }),
  OTHER_SOURCE: Object.freeze({ key: 'OTHER_SOURCE', label: 'Nguồn khác', qrCtvAllowed: false })
});

export function normalizeVietQrAccountGroup(raw) {
  const s = String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
  if (!s || s === 'COMPANY_BANK' || s === 'COMPANY_ACCOUNT' || s === 'TK_CONG_TY' || s === 'CONGTY' || s === 'COMPANY') {
    return 'COMPANY_BANK';
  }
  if (s === 'PL_ACCOUNT' || s === 'TK_PL' || s === 'PL') return 'PL_ACCOUNT';
  if (s === 'NTS_ACCOUNT' || s === 'TK_NTS' || s === 'NTS') return 'NTS_ACCOUNT';
  return 'OTHER_SOURCE';
}

export function isQrCtvEligibleAccount(bankAccountOrGroup) {
  if (typeof bankAccountOrGroup === 'string') {
    return normalizeVietQrAccountGroup(bankAccountOrGroup) === 'COMPANY_BANK';
  }
  if (!bankAccountOrGroup || typeof bankAccountOrGroup !== 'object') return true;
  const raw = bankAccountOrGroup.fundAccountGroup ?? bankAccountOrGroup.accountGroup ?? '';
  return normalizeVietQrAccountGroup(raw) === 'COMPANY_BANK';
}

export function filterQrEligibleBankAccounts(bankAccounts = []) {
  return (Array.isArray(bankAccounts) ? bankAccounts : []).filter((acc) => acc && isQrCtvEligibleAccount(acc));
}

export const TINGEE_STATUS_LABELS_UI = Object.freeze({
  PENDING_PAYMENT: 'Chờ thanh toán',
  PARTIALLY_PAID: 'Đã thu một phần',
  PAID: 'Đủ thu',
  NEEDS_RECONCILE: 'Cần đối soát',
  EXPIRED: 'QR hết hạn',
  CANCELLED: 'Đã hủy',
  REPLACED: 'Đã hủy'
});

export function getTingeeStatusLabelUi(status) {
  return TINGEE_STATUS_LABELS_UI[String(status || 'PENDING_PAYMENT').trim().toUpperCase()] || 'Chờ thanh toán';
}

export const OFFICIAL_COMPANY_MB_ACCOUNT = Object.freeze({
  bankBin: '970422',
  bankName: 'MB Bank (Ngân hàng Quân đội)',
  accountNumber: '9991995119999',
  accountHolder: 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM',
  accountGroup: 'COMPANY_BANK'
});

export const PILOT_MOCK_BANK_ACCOUNT = Object.freeze({
  bankBin: '970400',
  bankName: 'NGÂN HÀNG MẪU TEST PILOT',
  accountNumber: '000000000000',
  accountHolder: 'MAU TEST PILOT TIMES TRAVEL',
  accountGroup: 'COMPANY_BANK'
});

/**
 * Checks whether the current browser session belongs to Sales / Internal Staff (NOT CTV / quick code).
 * Rule #2 & #4: CTV NEVER sees or triggers QR creation controls.
 */
export function isSalesQrCreatorSession(explicitRole = '') {
  const roleStr = String(explicitRole || '').trim().toLowerCase();
  if (roleStr) {
    if (roleStr === 'ctv' || roleStr === 'quick_code' || roleStr === 'guest') return false;
    return ['super_admin', 'admin', 'manager', 'sales', 'accountant', 'ops', 'product', 'staff'].includes(roleStr);
  }
  try {
    const win = globalThis?.window;
    if (!win) return false;
    if (win.__ttIsCtvSession === true) return false;
    const mode = String(win.__ttSessionRole || globalThis?.sessionStorage?.getItem('tt_access_mode') || '').trim().toLowerCase();
    if (mode === 'ctv' || mode === 'quick_code' || mode === 'access_code' || mode === 'guest') return false;
    if (['admin', 'super_admin', 'manager', 'sales', 'accountant', 'ops', 'product', 'staff'].includes(mode)) return true;
    const roleObj = win.__ttCurrentStaffRole || win.__ttOpsActor?.staffRole || '';
    const r = String(roleObj || '').trim().toLowerCase();
    if (r && r !== 'ctv') return ['super_admin', 'admin', 'manager', 'sales', 'accountant', 'ops', 'product'].includes(r);
  } catch (_) {}
  return false;
}

export function buildClientPayByBankDeeplinks({
  bankBin = OFFICIAL_COMPANY_MB_ACCOUNT.bankBin,
  accountNumber = OFFICIAL_COMPANY_MB_ACCOUNT.accountNumber,
  accountHolder = OFFICIAL_COMPANY_MB_ACCOUNT.accountHolder,
  amount = 0,
  memo = ''
} = {}) {
  const cleanBin = String(bankBin || OFFICIAL_COMPANY_MB_ACCOUNT.bankBin).replace(/\D/g, '');
  const cleanAcc = String(accountNumber || OFFICIAL_COMPANY_MB_ACCOUNT.accountNumber).replace(/\s+/g, '');
  const intAmt = Math.max(0, Math.round(Number(amount) || 0));
  const cleanMemo = normalizeMemoAscii(memo).replace(/\s+/g, '');
  const params = new URLSearchParams({
    ba: `${cleanAcc}@${cleanBin}`,
    am: String(intAmt),
    tn: cleanMemo,
    bn: String(accountHolder || OFFICIAL_COMPANY_MB_ACCOUNT.accountHolder).slice(0, 64)
  });
  const banks = [
    { id: 'mb', code: 'MBB', name: 'MB Bank' },
    { id: 'vcb', code: 'VCB', name: 'Vietcombank' },
    { id: 'tcb', code: 'TCB', name: 'Techcombank' },
    { id: 'acb', code: 'ACB', name: 'ACB ONE' },
    { id: 'bidv', code: 'BIDV', name: 'BIDV' },
    { id: 'vpb', code: 'VPB', name: 'VPBank' }
  ];
  return {
    universalUrl: `https://dl.vietqr.io/pay?app=mb&${params.toString()}`,
    apps: banks.map((b) => ({
      ...b,
      url: `https://dl.vietqr.io/pay?app=${encodeURIComponent(b.id)}&${params.toString()}`
    }))
  };
}

function tlv(id, value) {
  const s = String(value ?? '');
  const len = String(s.length).padStart(2, '0');
  return `${id}${len}${s}`;
}

export function computeCrc16Ccitt(str) {
  const bytes = new TextEncoder().encode(String(str ?? ''));
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let b = 0; b < 8; b++) {
      crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function normalizeMemoAscii(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'D')
    .replace(/[^A-Za-z0-9 _-]/g, '')
    .trim()
    .slice(0, 50);
}

export function hasValidOrderSellPriceForQr(order = {}) {
  if (!order || typeof order !== 'object') return false;
  const pricingStatus = String(order.pricingStatus || '').trim().toUpperCase();
  if (pricingStatus === 'PENDING_PRICE' || order.isPendingPrice === true) return false;
  const rawTotal = order.totalReceivable !== undefined
    ? order.totalReceivable
    : (order.totalSell !== undefined ? order.totalSell : order.sellPrice);
  if (rawTotal === null || (typeof rawTotal === 'string' && rawTotal.trim() === '')) return false;
  if (rawTotal === undefined) {
    const rawRem = order.remainingReceivable;
    if (rawRem === null || rawRem === undefined || String(rawRem).trim() === '') return false;
    return Number.isFinite(Number(rawRem)) && Number(rawRem) > 0;
  }
  const num = Number(rawTotal);
  return Number.isFinite(num) && num > 0;
}

/**
 * T30-M01: Shared UI eligibility helper across all 5 QR entry points.
 * - Missing NET cost (netMissingCount / totalNet === null / hasCompleteNet === false) NEVER blocks QR creation.
 * - Blocks PENDING_PRICE, missing/0đ sell price, cancelled/deleted order, pending-attach order, or remainingReceivable <= 0.
 */
export function canOpenOrderPaymentQrUi(order = {}, {
  amount = null,
  allowOverRemaining = false,
  pendingAttach = false
} = {}) {
  if (!order || typeof order !== 'object') {
    return {
      ok: false,
      allowed: false,
      error: 'ORDER_REQUIRED',
      reason: 'ORDER_REQUIRED',
      message: 'Thiếu thông tin đơn hàng để tạo QR.'
    };
  }
  const orderCode = String(order.orderCode || '').trim().toUpperCase();
  if (pendingAttach || order.pendingAttach === true || !orderCode || /^PENDING/i.test(orderCode)) {
    return {
      ok: false,
      allowed: false,
      error: 'ORDER_CODE_REQUIRED',
      reason: 'ORDER_CODE_REQUIRED',
      message: 'Gắn mã nội bộ để tạo QR.'
    };
  }
  const st = String(order.status || '').trim().toLowerCase();
  if (st === 'cancelled' || st === 'deleted' || order.isDeleted === true) {
    return {
      ok: false,
      allowed: false,
      error: 'ORDER_CANCELLED',
      reason: 'ORDER_CANCELLED',
      message: 'Đơn hàng đã hủy hoặc đã xóa, không thể tạo mã QR thanh toán.'
    };
  }

  const pricingStatus = String(order.pricingStatus || '').trim().toUpperCase();
  const rawTotal = order.totalReceivable !== undefined
    ? order.totalReceivable
    : (order.totalSell !== undefined ? order.totalSell : order.sellPrice);
  const hasNumericTotal = rawTotal !== null && rawTotal !== undefined && String(rawTotal).trim() !== '' && Number.isFinite(Number(rawTotal));
  const grossTotal = hasNumericTotal ? Math.max(0, Math.round(Number(rawTotal) || 0)) : 0;
  const voucherDiscountVnd = Math.max(0, Math.round(Number(order.voucherDiscountVnd) || 0));
  const netPayable = Math.max(0, grossTotal - voucherDiscountVnd);
  const actualReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const refundPaid = Math.max(0, Math.round(Number(order.customerRefundPaid) || 0));
  const netReceived = Math.max(0, actualReceived - refundPaid);
  const hasExplicitRem = order.remainingReceivable !== null && order.remainingReceivable !== undefined && String(order.remainingReceivable).trim() !== '' && Number.isFinite(Number(order.remainingReceivable));
  const remaining = hasExplicitRem
    ? Math.max(0, Math.round(Number(order.remainingReceivable) || 0))
    : Math.max(0, netPayable - netReceived);

  const isPendingPrice = pricingStatus === 'PENDING_PRICE'
    || order.isPendingPrice === true
    || rawTotal === null
    || (typeof rawTotal === 'string' && rawTotal.trim() === '')
    || (hasNumericTotal && grossTotal <= 0)
    || (!hasNumericTotal && remaining <= 0);

  if (isPendingPrice) {
    return {
      ok: false,
      allowed: false,
      error: 'ORDER_PENDING_PRICE',
      reason: 'ORDER_PENDING_PRICE',
      message: `Đơn ${orderCode} chưa có Tổng phải thu (Chờ giá bán / 0đ) — vui lòng cập nhật giá bán trước khi tạo mã QR.`,
      remainingReceivable: 0,
      totalReceivable: null
    };
  }

  const isAlreadyPaid = (hasNumericTotal ? netPayable > 0 : false) && remaining <= 0;
  if (isAlreadyPaid || (!allowOverRemaining && remaining <= 0)) {
    return {
      ok: false,
      allowed: false,
      error: 'ORDER_ALREADY_PAID',
      reason: 'ORDER_ALREADY_PAID',
      message: `Đơn ${orderCode} đã thu đủ tiền (còn phải thu 0đ). Không tạo mã QR thanh toán mới.`,
      remainingReceivable: 0,
      totalReceivable: hasNumericTotal ? grossTotal : remaining
    };
  }

  if (amount !== null && amount !== undefined && String(amount).trim() !== '') {
    const intAmount = Math.round(Number(amount) || 0);
    if (!Number.isSafeInteger(intAmount) || intAmount <= 0) {
      return {
        ok: false,
        allowed: false,
        error: 'INVALID_QR_AMOUNT',
        reason: 'INVALID_QR_AMOUNT',
        message: 'Số tiền tạo mã QR phải lớn hơn 0đ.',
        remainingReceivable: remaining
      };
    }
    if (!allowOverRemaining && intAmount > remaining) {
      return {
        ok: false,
        allowed: false,
        error: 'AMOUNT_EXCEEDS_REMAINING',
        reason: 'AMOUNT_EXCEEDS_REMAINING',
        message: `Số tiền tạo QR (${formatVndDot(intAmount)}) không được vượt quá số còn phải thu (${formatVndDot(remaining)}).`,
        remainingReceivable: remaining
      };
    }
    return {
      ok: true,
      allowed: true,
      error: '',
      reason: '',
      message: '',
      remainingReceivable: remaining,
      totalReceivable: hasNumericTotal ? grossTotal : remaining,
      amount: intAmount
    };
  }

  return {
    ok: true,
    allowed: true,
    error: '',
    reason: '',
    message: '',
    remainingReceivable: remaining,
    totalReceivable: hasNumericTotal ? grossTotal : remaining,
    amount: remaining
  };
}

/**
 * v6.8.41: Single client-side eligibility guard for displaying/creating customer VietQR.
 * Blocks when pricingStatus === 'PENDING_PRICE', !hasValidSellPrice, remainingReceivable <= 0,
 * amount <= 0, or amount > remainingReceivable.
 */
export function canGenerateOrderPaymentQr(order = {}, { amount = null, allowOverRemaining = false } = {}) {
  if (!order || typeof order !== 'object') {
    return { ok: false, allowed: false, error: 'ORDER_REQUIRED', message: 'Thiếu thông tin đơn hàng để tạo QR.' };
  }
  const pricingStatus = String(order.pricingStatus || '').trim().toUpperCase();
  if (pricingStatus === 'PENDING_PRICE' || !hasValidOrderSellPriceForQr(order)) {
    return {
      ok: false,
      allowed: false,
      error: 'ORDER_PENDING_PRICE',
      message: 'Đơn hàng đang ở trạng thái Chờ giá bán, chưa thể tạo hoặc hiển thị mã QR thanh toán.'
    };
  }
  const hasExplicitRem = order.remainingReceivable !== null && order.remainingReceivable !== undefined && String(order.remainingReceivable).trim() !== '';
  const totalRec = Math.max(0, Math.round(Number(order.totalReceivable ?? order.totalSell ?? 0) || 0));
  const actualRec = Math.max(0, Math.round(Number(order.actualReceived ?? 0) || 0));
  const remaining = hasExplicitRem
    ? Math.max(0, Math.round(Number(order.remainingReceivable) || 0))
    : Math.max(0, totalRec - actualRec);

  if (!allowOverRemaining && remaining <= 0) {
    return {
      ok: false,
      allowed: false,
      error: 'ORDER_ALREADY_PAID',
      message: 'Đơn hàng đã thu đủ (còn phải thu 0đ), không tạo thêm mã QR.'
    };
  }

  if (amount !== null && amount !== undefined && String(amount).trim() !== '') {
    const intAmount = Math.round(Number(amount) || 0);
    if (!Number.isSafeInteger(intAmount) || intAmount <= 0) {
      return {
        ok: false,
        allowed: false,
        error: 'INVALID_QR_AMOUNT',
        message: 'Số tiền tạo mã QR phải lớn hơn 0đ.'
      };
    }
    if (!allowOverRemaining && intAmount > remaining) {
      return {
        ok: false,
        allowed: false,
        error: 'AMOUNT_EXCEEDS_REMAINING',
        message: `Số tiền tạo QR (${formatVndDot(intAmount)}) không được vượt quá số còn phải thu (${formatVndDot(remaining)}).`
      };
    }
    return { ok: true, allowed: true, error: '', message: '', remainingReceivable: remaining, amount: intAmount };
  }

  return { ok: true, allowed: true, error: '', message: '', remainingReceivable: remaining, amount: remaining };
}

export function buildVietQrPayload({
  dataEnv = 'pilot',
  bankAccount = null,
  accountGroup = '',
  amount = 0,
  orderCode = '',
  remainingReceivable = null,
  allowOverRemaining = false,
  pricingStatus = '',
  order = null
} = {}) {
  const cleanCode = String(orderCode || order?.orderCode || '').trim().toUpperCase();
  if (!cleanCode) {
    return { ok: false, error: 'ORDER_CODE_REQUIRED', message: 'Gắn mã nội bộ để tạo QR.' };
  }
  const resolvedPricingStatus = String(pricingStatus || order?.pricingStatus || '').trim().toUpperCase();
  if (resolvedPricingStatus === 'PENDING_PRICE' || (order && !hasValidOrderSellPriceForQr(order))) {
    return {
      ok: false,
      error: 'ORDER_PENDING_PRICE',
      message: 'Đơn hàng đang ở trạng thái Chờ giá bán, chưa thể tạo mã QR thanh toán.'
    };
  }
  // Strict 4-account-group policy: VietQR & CTV transfers ONLY permit COMPANY_BANK (TK Công ty)
  const rawGroup = accountGroup || bankAccount?.fundAccountGroup || bankAccount?.accountGroup || '';
  const resolvedAccountGroup = normalizeVietQrAccountGroup(rawGroup);
  if (resolvedAccountGroup !== 'COMPANY_BANK') {
    return {
      ok: false,
      error: 'QR_ACCOUNT_GROUP_NOT_COMPANY_BANK',
      accountGroup: resolvedAccountGroup,
      message: 'Mã VietQR và chuyển khoản CTV chỉ được phép dùng Tài khoản Công ty (TK Công ty). Không dùng TK PL, TK NTS hoặc Nguồn khác.'
    };
  }
  const intAmount = Math.round(Number(amount) || 0);
  const hasRemCheck = remainingReceivable !== null && remainingReceivable !== undefined && remainingReceivable !== '';
  const intRem = hasRemCheck ? Math.max(0, Math.round(Number(remainingReceivable) || 0)) : 0;
  if (!allowOverRemaining && hasRemCheck && intRem <= 0) {
    return {
      ok: false,
      error: 'ORDER_ALREADY_PAID',
      message: 'Đơn hàng đã thu đủ (còn phải thu 0đ), không tạo thêm mã QR.'
    };
  }
  if (!Number.isSafeInteger(intAmount) || intAmount <= 0) {
    return { ok: false, error: 'INVALID_QR_AMOUNT', message: 'Số tiền tạo mã QR phải lớn hơn 0đ.' };
  }
  if (!allowOverRemaining && hasRemCheck && intAmount > intRem) {
    return {
      ok: false,
      error: 'AMOUNT_EXCEEDS_REMAINING',
      message: `Số tiền tạo QR (${formatVndDot(intAmount)}) không được vượt quá số còn phải thu (${formatVndDot(intRem)}).`
    };
  }

  const isLive = String(dataEnv || 'pilot').trim().toLowerCase() === 'live';
  let bankUsed = PILOT_MOCK_BANK_ACCOUNT;
  let isPilotMock = true;

  if (isLive) {
    const resolvedSrc = (bankAccount && (bankAccount.bankBin || bankAccount.bin) && (bankAccount.accountNumber || bankAccount.accountNo))
      ? bankAccount
      : OFFICIAL_COMPANY_MB_ACCOUNT;
    const bin = String(resolvedSrc.bankBin || resolvedSrc.bin || '').replace(/\D/g, '').slice(0, 6);
    const acc = String(resolvedSrc.accountNumber || resolvedSrc.accountNo || '').replace(/\s+/g, '').slice(0, 24);
    const holder = String(resolvedSrc.accountHolder || resolvedSrc.ownerName || OFFICIAL_COMPANY_MB_ACCOUNT.accountHolder).trim().slice(0, 64);
    const bName = String(resolvedSrc.bankName || OFFICIAL_COMPANY_MB_ACCOUNT.bankName).trim().slice(0, 64);
    if (bin.length !== 6 || !acc) {
      return {
        ok: false,
        error: 'LIVE_BANK_ACCOUNT_NOT_CONFIGURED',
        message: 'Chưa cấu hình tài khoản ngân hàng công ty hợp lệ (BIN 6 số + STK) trong Cài đặt Tài chính.'
      };
    }
    bankUsed = { bankBin: bin, bankName: bName, accountNumber: acc, accountHolder: holder, accountGroup: 'COMPANY_BANK' };
    isPilotMock = false;
  }

  // #10: Transfer memo is STRICTLY the saved internal order code ONLY (NO "MAU TEST PILOT " prefix, NO extra words/spaces)
  const memo = normalizeMemoAscii(cleanCode).replace(/\s+/g, '');
  const beneficiary = tlv('00', bankUsed.bankBin) + tlv('01', bankUsed.accountNumber);
  const merchantAcc = tlv('00', 'A000000727') + tlv('01', beneficiary) + tlv('02', 'QRIBFTTA');
  const additionalData = tlv('08', memo);
  const body = [
    tlv('00', '01'),
    tlv('01', '12'),
    tlv('38', merchantAcc),
    tlv('53', '704'),
    tlv('54', String(intAmount)),
    tlv('58', 'VN'),
    tlv('62', additionalData),
    '6304'
  ].join('');
  const crc = computeCrc16Ccitt(body);
  const qrPayload = `${body}${crc}`;

  return {
    ok: true,
    isPilotMock,
    pilotBannerText: isPilotMock ? 'MẪU TEST PILOT — DỮ LIỆU GIẢ, KHÔNG CHUYỂN TIỀN THẬT' : '',
    accountGroup: 'COMPANY_BANK',
    isQrEligibleAccountGroup: true,
    bankAccountUsed: bankUsed,
    amount: intAmount,
    memo,
    qrPayload,
    error: '',
    message: ''
  };
}

/* ==================== ISO/IEC 18004 QR CODE ENCODER (V1..V10, BYTE MODE, ECC-M) ==================== */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEcc(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecLen - 1; j++) rem[j] = rem[j + 1];
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function rsVerifySyndromeZero(data, ecc) {
  const codeword = new Uint8Array(data.length + ecc.length);
  codeword.set(data, 0);
  codeword.set(ecc, data.length);
  for (let i = 0; i < ecc.length; i++) {
    const root = GF_EXP[i];
    let val = 0;
    for (let j = 0; j < codeword.length; j++) {
      val = gfMul(val, root) ^ codeword[j];
    }
    if (val !== 0) return false;
  }
  return true;
}

// ISO/IEC 18004 Version 1..10 ECC Level M specs:
// [version, totalDataCodewords, ecPerBlock, g1Blocks, g1DataCw, g2Blocks, g2DataCw, alignCenters]
const QR_M_SPECS = [
  null,
  [1, 16, 10, 1, 16, 0, 0, []],
  [2, 28, 16, 1, 28, 0, 0, [6, 18]],
  [3, 44, 26, 1, 44, 0, 0, [6, 22]],
  [4, 64, 18, 2, 32, 0, 0, [6, 26]],
  [5, 86, 24, 2, 43, 0, 0, [6, 30]],
  [6, 108, 16, 4, 27, 0, 0, [6, 34]],
  [7, 124, 18, 4, 31, 0, 0, [6, 22, 38]],
  [8, 154, 22, 2, 38, 2, 39, [6, 24, 42]],
  [9, 182, 22, 3, 36, 2, 37, [6, 26, 46]],
  [10, 216, 26, 4, 43, 1, 44, [6, 28, 50]]
];

// BCH(15,5) format bits for ECC-M (indicator 00) & masks 0..7, pre-XORed with 101010000010010 (0x5412)
const FORMAT_BITS_M = [0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0];

// BCH(18,6) version info for versions 7..10
const VERSION_BITS = { 7: 0x07c94, 8: 0x085bc, 9: 0x09a99, 10: 0x0a4d3 };

export const QR_V10_M_MAX_BYTES = 213;

function pickQrVersionM(byteLen) {
  if (byteLen > QR_V10_M_MAX_BYTES) {
    const err = new Error(`QR_PAYLOAD_TOO_LONG_FOR_V10_M: Chuỗi mã QR (${byteLen} byte) vượt giới hạn tối đa ${QR_V10_M_MAX_BYTES} byte của ma trận QR Version 10 ECC-M.`);
    err.code = 'QR_PAYLOAD_TOO_LONG_FOR_V10_M';
    throw err;
  }
  for (let v = 1; v <= 10; v++) {
    const totalData = QR_M_SPECS[v][1];
    const ccBits = v <= 9 ? 8 : 16;
    const neededBits = 4 + ccBits + byteLen * 8;
    if (neededBits <= totalData * 8) return v;
  }
  const err = new Error(`QR_PAYLOAD_TOO_LONG_FOR_V10_M: Chuỗi mã QR (${byteLen} byte) vượt giới hạn tối đa ${QR_V10_M_MAX_BYTES} byte của ma trận QR Version 10 ECC-M.`);
  err.code = 'QR_PAYLOAD_TOO_LONG_FOR_V10_M';
  throw err;
}

function buildBitStream(bytes, version) {
  const totalData = QR_M_SPECS[version][1];
  const capacityBits = totalData * 8;
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
  const term = Math.min(4, capacityBits - bits.length);
  pushBits(0, term);
  while (bits.length % 8 !== 0) bits.push(0);
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (bits.length < capacityBits) {
    pushBits(padBytes[padIdx & 1], 8);
    padIdx += 1;
  }
  const cw = new Uint8Array(totalData);
  for (let i = 0; i < totalData; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k];
    cw[i] = b;
  }
  return cw;
}

function createBaseMatrix(version) {
  const size = 17 + version * 4;
  const mod = Array.from({ length: size }, () => new Uint8Array(size));
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFn = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    mod[r][c] = dark ? 1 : 0;
    isFunc[r][c] = 1;
  };

  const drawFinder = (tr, tc) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr;
        const c = tc + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFn(r, c, inOuter && (onBorder || inCore));
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFn(6, i, (i & 1) === 0);
    setFn(i, 6, (i & 1) === 0);
  }

  // Alignment patterns
  const centers = QR_M_SPECS[version][7];
  for (const cr of centers) {
    for (const cc of centers) {
      if ((cr === 6 && cc === 6) || (cr === 6 && cc === size - 7) || (cr === size - 7 && cc === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFn(cr + dr, cc + dc, dist === 0 || dist === 2);
        }
      }
    }
  }

  // Reserve format info areas & dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      isFunc[8][i] = 1;
      isFunc[i][8] = 1;
    }
  }
  for (let i = size - 8; i < size; i++) {
    isFunc[8][i] = 1;
    isFunc[i][8] = 1;
  }
  setFn(size - 8, 8, true); // Dark module

  // Version info (V7..V10)
  if (version >= 7 && VERSION_BITS[version]) {
    const vBits = VERSION_BITS[version];
    for (let i = 0; i < 18; i++) {
      const bit = (vBits >>> i) & 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFn(a, b, bit === 1);
      setFn(b, a, bit === 1);
    }
  }

  return { size, mod, isFunc };
}

function applyFormatBits(mod, size, maskId) {
  const bits = FORMAT_BITS_M[maskId];
  const coordsA = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
  ];
  const coordsB = [
    [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
    [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1]
  ];
  for (let i = 0; i < 15; i++) {
    const bit = (bits >>> (14 - i)) & 1;
    mod[coordsA[i][0]][coordsA[i][1]] = bit;
    mod[coordsB[i][0]][coordsB[i][1]] = bit;
  }
}

function maskCond(maskId, r, c) {
  switch (maskId) {
    case 0: return ((r + c) % 2) === 0;
    case 1: return (r % 2) === 0;
    case 2: return (c % 3) === 0;
    case 3: return ((r + c) % 3) === 0;
    case 4: return ((Math.floor(r / 2) + Math.floor(c / 3)) % 2) === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return ((((r * c) % 2) + ((r * c) % 3)) % 2) === 0;
    default: return ((((r + c) % 2) + ((r * c) % 3)) % 2) === 0;
  }
}

function penaltyScore(mod, size) {
  let score = 0;
  for (let r = 0; r < size; r++) {
    let run = 1;
    for (let c = 1; c < size; c++) {
      if (mod[r][c] === mod[r][c - 1]) {
        run += 1;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  for (let c = 0; c < size; c++) {
    let run = 1;
    for (let r = 1; r < size; r++) {
      if (mod[r][c] === mod[r - 1][c]) {
        run += 1;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = mod[r][c];
      if (v === mod[r][c + 1] && v === mod[r + 1][c] && v === mod[r + 1][c + 1]) score += 3;
    }
  }
  let dark = 0;
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) dark += mod[r][c];
  const pct = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

export function encodeQrMatrix(text, { eccLevel = 'M' } = {}) {
  const bytes = new TextEncoder().encode(String(text ?? ''));
  const version = pickQrVersionM(bytes.length);
  const spec = QR_M_SPECS[version];
  const [, , ecPerBlock, g1Blocks, g1DataCw, g2Blocks, g2DataCw] = spec;
  const dataCw = buildBitStream(bytes, version);

  const dataBlocks = [];
  const eccBlocks = [];
  let offset = 0;
  let allSyndromesZero = true;
  const addBlock = (len) => {
    const slice = dataCw.subarray(offset, offset + len);
    offset += len;
    const ecc = rsComputeEcc(slice, ecPerBlock);
    if (!rsVerifySyndromeZero(slice, ecc)) allSyndromesZero = false;
    dataBlocks.push(slice);
    eccBlocks.push(ecc);
  };
  for (let i = 0; i < g1Blocks; i++) addBlock(g1DataCw);
  for (let i = 0; i < g2Blocks; i++) addBlock(g2DataCw);

  // Interleave data codewords then ECC codewords
  const maxDataLen = Math.max(g1DataCw, g2DataCw);
  const interleaved = [];
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) if (i < blk.length) interleaved.push(blk[i]);
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const blk of eccBlocks) interleaved.push(blk[i]);
  }

  const allBits = [];
  for (const cw of interleaved) {
    for (let b = 7; b >= 0; b--) allBits.push((cw >>> b) & 1);
  }

  const { size, mod: baseMod, isFunc } = createBaseMatrix(version);
  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? (size - 1 - step) : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (!isFunc[r][c]) {
          baseMod[r][c] = bitIdx < allBits.length ? allBits[bitIdx] : 0;
          bitIdx += 1;
        }
      }
    }
    upward = !upward;
  }

  let bestMask = 0;
  let bestScore = Infinity;
  let bestModules = null;
  for (let m = 0; m < 8; m++) {
    const cand = baseMod.map((row) => new Uint8Array(row));
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && maskCond(m, r, c)) cand[r][c] ^= 1;
      }
    }
    applyFormatBits(cand, size, m);
    const sc = penaltyScore(cand, size);
    if (sc < bestScore) {
      bestScore = sc;
      bestMask = m;
      bestModules = cand;
    }
  }

  return {
    version,
    size,
    modules: bestModules.map((row) => Array.from(row)),
    eccLevel: String(eccLevel || 'M'),
    maskId: bestMask,
    blockCount: dataBlocks.length,
    verifySyndromesZero: allSyndromesZero
  };
}

export function renderVietQrSvg(qrPayload, { sizePx = 240, quietModules = 4 } = {}) {
  const qr = encodeQrMatrix(qrPayload, { eccLevel: 'M' });
  const total = qr.size + quietModules * 2;
  const rects = [];
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r][c]) {
        rects.push(`M${c + quietModules},${r + quietModules}h1v1h-1z`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${sizePx}" height="${sizePx}" role="img" aria-label="Mã QR thanh toán VietQR" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#FFFFFF"/><path d="${rects.join('')}" fill="#111827"/></svg>`;
}

export const OFFICIAL_TRANSFER_COPY_ACCOUNT = Object.freeze({
  accountNumber: '9991995119999',
  accountHolder: 'CTY TNHH TIMES TRAVEL VIET NAM',
  bankBranch: 'MB Bank – Chi nhánh Việt Trì'
});

export function buildTransferCopyText({
  orderCode = '',
  amount = 0,
  bankAccount = null,
  remainingReceivable = null,
  isPendingPrice = false,
  isAlreadyPaid = false
} = {}) {
  const cleanCode = String(orderCode || '').trim().toUpperCase();
  if (!cleanCode || /^PENDING/i.test(cleanCode)) {
    return { ok: false, error: 'ORDER_CODE_REQUIRED', message: 'Chưa có mã đơn nội bộ hợp lệ để sao chép thông tin chuyển khoản.' };
  }
  if (isPendingPrice) {
    return { ok: false, error: 'ORDER_PENDING_PRICE', message: `Đơn ${cleanCode} chưa có Tổng phải thu — vui lòng cập nhật giá bán trước khi sao chép thông tin thanh toán.` };
  }
  if (isAlreadyPaid) {
    return { ok: false, error: 'ORDER_ALREADY_PAID', message: `Đơn ${cleanCode} đã thu đủ tiền (còn phải thu 0đ). Không sao chép yêu cầu thanh toán mới.` };
  }
  const intAmount = Math.round(Number(amount) || 0);
  if (!Number.isSafeInteger(intAmount) || intAmount <= 0) {
    return { ok: false, error: 'INVALID_AMOUNT', message: 'Số tiền thanh toán phải lớn hơn 0đ mới có thể sao chép nội dung chuyển khoản.' };
  }
  if (remainingReceivable !== null && remainingReceivable !== undefined) {
    const rem = Math.max(0, Math.round(Number(remainingReceivable) || 0));
    if (rem <= 0) {
      return { ok: false, error: 'ORDER_ALREADY_PAID', message: `Đơn ${cleanCode} đã thu đủ tiền (còn phải thu 0đ). Không sao chép yêu cầu thanh toán mới.` };
    }
    if (intAmount > rem) {
      return { ok: false, error: 'AMOUNT_EXCEEDS_REMAINING', message: `Số tiền thanh toán (${formatVndDot(intAmount)}) vượt quá số còn phải thu (${formatVndDot(rem)}).` };
    }
  }
  if (bankAccount && !isQrCtvEligibleAccount(bankAccount)) {
    return { ok: false, error: 'NON_COMPANY_ACCOUNT_FORBIDDEN', message: 'Chỉ được sao chép tài khoản công ty đã xác minh (MB Bank 9991995119999).' };
  }
  const accNo = OFFICIAL_TRANSFER_COPY_ACCOUNT.accountNumber;
  const holder = OFFICIAL_TRANSFER_COPY_ACCOUNT.accountHolder;
  const bankLine = OFFICIAL_TRANSFER_COPY_ACCOUNT.bankBranch;
  const amountStr = formatVndDot(intAmount);
  const text = [
    'Em gửi anh/chị thông tin chuyển khoản của Times Travel ạ:',
    '',
    `Số tài khoản: ${accNo}`,
    `Chủ tài khoản: ${holder}`,
    `Ngân hàng: ${bankLine}`,
    `Số tiền: ${amountStr}`,
    `Nội dung CK: ${cleanCode}`,
    '',
    'Lưu ý: Booking không hoàn, không hủy.',
    '',
    'Đối với booking có yêu cầu xuất hóa đơn, anh/chị vui lòng liên hệ Sales trước khi đặt phòng và thanh toán để được hỗ trợ ạ.'
  ].join('\n');
  return { ok: true, text, amount: intAmount, orderCode: cleanCode };
}

export function buildQrFooterLines({ amount = 0, orderCode = '', memo = '' } = {}) {
  const intAmount = Math.max(0, Math.round(Number(amount) || 0));
  const cleanCode = String(orderCode || '').trim().toUpperCase();
  const cleanMemo = String(memo || '').trim();
  const cleanMemoOrCode = cleanMemo || cleanCode;
  return {
    line1: `Số tiền: ${formatVndDot(intAmount)} | Nội dung CK: ${cleanMemoOrCode}`,
    line2: 'Vui lòng chuyển khoản theo mã QR, không tự ý thay đổi nội dung chuyển khoản.',
    line3: ''
  };
}

export function renderOrderQrPngCanvas({
  qrPayload = '',
  amount = 0,
  orderCode = '',
  memo = '',
  isPilotMock = false,
  canvasWidth = 760,
  doc = globalThis.document
} = {}) {
  if (!doc || !qrPayload) return null;
  const qr = encodeQrMatrix(qrPayload, { eccLevel: 'M' });
  const canvas = doc.createElement('canvas');
  const quiet = 4;
  const totalModules = qr.size + quiet * 2;
  const width = Math.max(600, Math.round(Number(canvasWidth) || 760));
  const scale = Math.max(8, Math.floor((width - 120) / totalModules));
  const qrPx = totalModules * scale;
  const bannerH = isPilotMock ? 52 : 0;
  const topPad = 28;
  const lines = buildQrFooterLines({ amount, orderCode, memo });
  const footerH = 112;
  canvas.width = Math.max(width, qrPx + 80);
  canvas.height = bannerH + topPad + qrPx + footerH;

  const ctx2d = canvas.getContext('2d');
  if (!ctx2d) return canvas;
  ctx2d.fillStyle = '#FFFFFF';
  ctx2d.fillRect(0, 0, canvas.width, canvas.height);

  if (isPilotMock) {
    ctx2d.fillStyle = '#DC2626';
    ctx2d.fillRect(0, 0, canvas.width, bannerH);
    ctx2d.fillStyle = '#FFFFFF';
    ctx2d.font = 'bold 18px sans-serif';
    ctx2d.textAlign = 'center';
    ctx2d.fillText('MAU TEST PILOT - DU LIEU GIA, KHONG CHUYEN TIEN THAT', canvas.width / 2, 33);
  }

  const xOff = Math.floor((canvas.width - qrPx) / 2);
  const yOff = bannerH + topPad;
  ctx2d.fillStyle = '#111827';
  for (let r = 0; r < qr.size; r++) {
    for (let c = 0; c < qr.size; c++) {
      if (qr.modules[r][c]) {
        ctx2d.fillRect(xOff + (c + quiet) * scale, yOff + (r + quiet) * scale, scale, scale);
      }
    }
  }

  const maxTextW = canvas.width - 48;
  ctx2d.textAlign = 'center';
  ctx2d.fillStyle = '#111827';
  ctx2d.font = 'bold 22px sans-serif';
  ctx2d.fillText(lines.line1, canvas.width / 2, yOff + qrPx + 34, maxTextW);

  ctx2d.fillStyle = '#4B5563';
  ctx2d.font = '16px sans-serif';
  ctx2d.fillText(lines.line2, canvas.width / 2, yOff + qrPx + 66, maxTextW);

  return canvas;
}

let activeQrModalCloser = null;

export function openOrderPaymentQrModal({
  order = {},
  dataEnv = 'pilot',
  bankAccounts = [],
  allowOverRemaining = false,
  opsClient = null,
  payerType = '',
  touchpoint = 'order_detail',
  doc = globalThis.document,
  onToast = null
} = {}) {
  if (!doc) return null;
  // Singleton modal guard: destroy any active QR controller & remove previous modal before opening a new order's QR
  if (typeof activeQrModalCloser === 'function') {
    try { activeQrModalCloser(); } catch (_) {}
    activeQrModalCloser = null;
  }
  try {
    doc.querySelectorAll?.('[data-tt-ops-qr-modal-backdrop="1"]')?.forEach?.((el) => el.remove());
  } catch (_) {}
  const orderCode = String(order.orderCode || '').trim().toUpperCase();
  const companyBanks = filterQrEligibleBankAccounts(bankAccounts);
  const defaultBank = companyBanks.length ? companyBanks[0] : OFFICIAL_COMPANY_MB_ACCOUNT;

  const backdrop = doc.createElement('div');
  backdrop.className = 'tt-ol-modal-backdrop';
  backdrop.setAttribute('data-tt-ops-qr-modal-backdrop', '1');
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', `Tạo QR ${orderCode}`);

  const modal = doc.createElement('div');
  modal.className = 'tt-ol-modal';
  modal.style.maxWidth = '500px';

  const head = doc.createElement('div');
  head.className = 'tt-ol-modal-head';
  const title = doc.createElement('h3');
  title.className = 'tt-ol-modal-title';
  const isCtvPricing = String(payerType || order.customerType || '').trim().toUpperCase() === 'CTV';
  title.textContent = isCtvPricing
    ? `QR Tingee (giá CTV) · ${orderCode || 'Chờ gắn mã'}`
    : `QR thanh toán Tingee · ${orderCode || 'Chờ gắn mã'}`;
  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'ops-btn ops-btn-ghost ops-btn-sm';
  closeBtn.textContent = 'Đóng';
  head.append(title, closeBtn);

  const body = doc.createElement('div');
  body.className = 'tt-ol-modal-body';
  body.style.display = 'flex';
  body.style.flexDirection = 'column';
  body.style.gap = '12px';

  const qrCtrl = mountInlineOrderPaymentQr({
    container: body,
    order,
    dataEnv,
    bankAccounts: defaultBank ? [defaultBank] : [OFFICIAL_COMPANY_MB_ACCOUNT],
    allowOverRemaining: Boolean(allowOverRemaining),
    hideHeader: true,
    autoGenerate: false,
    uiMode: 'modal',
    showCollapseButton: false,
    opsClient,
    payerType: isCtvPricing ? 'CTV' : 'CUSTOMER',
    touchpoint,
    doc,
    onToast
  });

  modal.append(head, body);
  backdrop.appendChild(modal);

  const closeModal = () => {
    if (activeQrModalCloser === closeModal) activeQrModalCloser = null;
    qrCtrl?.destroy?.();
    backdrop.remove();
  };
  activeQrModalCloser = closeModal;
  closeBtn.addEventListener('click', closeModal);
  backdrop.addEventListener('click', (ev) => { if (ev.target === backdrop) closeModal(); });

  doc.body.appendChild(backdrop);
  return { close: closeModal, getResult: () => qrCtrl?.getResult?.() || null };
}

/**
 * #10 / M35.06 Reusable inline QR payment card — shared across Detailed Order, Quick Order,
 * Order Detail, and Email Preview (Tab Gửi khách).
 * - uiMode === 'inline' (default, autoGenerate: true): matches approved Mobile/Desktop inline frame
 *   (Images 6-7 + chốt 17:17: auto-generate on open, pink amount box, explicit 'Cập nhật QR' on edit,
 *   'QR CHỜ CẬP NHẬT' stale overlay, hard-locks Copy QR + Copy CK + onStateChange while dirty/updating,
 *   bottom 'Thu gọn khung' button).
 * - uiMode === 'modal' (autoGenerate: false): preserves singleton modal layout for Order List popup.
 */
export function mountInlineOrderPaymentQr({
  container,
  order = {},
  dataEnv = 'pilot',
  bankAccounts = [],
  allowOverRemaining = false,
  pendingAttach = false,
  hideHeader = false,
  autoGenerate = true,
  uiMode = 'inline',
  showCollapseButton = true,
  onCollapse = null,
  onStateChange = null,
  opsClient = null,
  payerType = 'CUSTOMER',
  touchpoint = 'order_detail',
  doc = globalThis.document,
  onToast = null
} = {}) {
  if (!doc || !container) return null;
  const isInlineV60 = uiMode !== 'modal';
  const orderCode = String(order.orderCode || '').trim().toUpperCase();
  const isPendingAttach = Boolean(pendingAttach || order.pendingAttach || !orderCode || /^PENDING/i.test(orderCode));
  const rawTotalRec = order?.totalReceivable;
  const hasNumericTotal = rawTotalRec !== null && rawTotalRec !== undefined && rawTotalRec !== '' && Number.isFinite(Number(rawTotalRec));
  const grossTotal = hasNumericTotal ? Math.max(0, Math.round(Number(rawTotalRec) || 0)) : 0;
  const voucherDiscountVnd = Math.max(0, Math.round(Number(order?.voucherDiscountVnd) || 0));
  const netPayable = Math.max(0, grossTotal - voucherDiscountVnd);
  const actualReceived = Math.max(0, Math.round(Number(order?.actualReceived) || 0));
  const refundPaid = Math.max(0, Math.round(Number(order?.customerRefundPaid) || 0));
  const netReceived = Math.max(0, actualReceived - refundPaid);
  const explicitRemaining = order?.remainingReceivable !== undefined && order?.remainingReceivable !== null
    ? Math.max(0, Math.round(Number(order.remainingReceivable) || 0))
    : Math.max(0, netPayable - netReceived);
  const remaining = explicitRemaining;
  const hasServerQrClient = Boolean(opsClient && typeof opsClient.createTingeeDynamicQr === 'function');
  const companyBanks = filterQrEligibleBankAccounts(bankAccounts);
  const defaultBank = companyBanks.length ? companyBanks[0] : null;
  const isLive = String(dataEnv || 'pilot').toLowerCase() === 'live';

  const emitState = (st) => {
    if (typeof onStateChange === 'function') {
      try { onStateChange(st); } catch (_) { /* ignore consumer errors */ }
    }
  };

  const makeCollapseBtn = () => {
    if (!isInlineV60 || showCollapseButton === false) return null;
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'tt-ops-qr-v60-collapse-btn';
    btn.setAttribute('data-qr-collapse', '1');
    btn.textContent = 'Thu gọn khung';
    btn.addEventListener('click', () => {
      if (typeof onCollapse === 'function') onCollapse();
    });
    return btn;
  };

  const root = doc.createElement('div');
  root.className = isInlineV60 ? 'tt-ops-qr-inline-card tt-ops-qr-inline-v60' : 'tt-ops-qr-inline-card';
  root.dataset.qrBlock = 'order-payment-qr';
  if (!isInlineV60) {
    root.style.cssText = hideHeader
      ? 'display:flex;flex-direction:column;gap:12px;'
      : 'display:flex;flex-direction:column;gap:12px;margin-top:16px;padding:14px;border:1px solid #E5E7EB;border-radius:12px;background:#FAFAFA;';
  }

  if (!hideHeader) {
    if (isInlineV60) {
      const hd = doc.createElement('div');
      hd.className = 'tt-ops-qr-v60-head';
      const h4 = doc.createElement('h4');
      h4.className = 'tt-ops-qr-v60-title';
      h4.textContent = 'QR thanh toán';
      const remRow = doc.createElement('div');
      remRow.className = 'tt-ops-qr-v60-rem-row';
      const remLbl = doc.createElement('span');
      remLbl.className = 'tt-ops-qr-v60-rem-lbl';
      remLbl.textContent = 'Còn phải thu';
      const remVal = doc.createElement('strong');
      remVal.className = 'tt-ops-qr-v60-rem-val';
      remVal.setAttribute('data-qr-remaining-amount', '1');
      remVal.textContent = formatVndDot(remaining);
      remRow.append(remLbl, remVal);
      hd.append(h4, remRow);
      root.appendChild(hd);
    } else {
      const hd = doc.createElement('div');
      hd.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;';
      const h4 = doc.createElement('h4');
      h4.style.cssText = 'margin:0;font-size:15px;font-weight:700;color:#111827;';
      h4.textContent = 'QR thu tiền khách';
      const sub = doc.createElement('span');
      sub.className = 'ops-help';
      sub.textContent = isPendingAttach ? 'Chờ gắn mã nội bộ' : `Nội dung CK: ${orderCode}`;
      hd.append(h4, sub);
      root.appendChild(hd);
    }
  }

  if (!isLive) {
    const pilotWarn = doc.createElement('div');
    pilotWarn.dataset.qrPilotBanner = '1';
    pilotWarn.style.cssText = 'padding:10px 12px;border-radius:10px;background:#FEF2F2;border:1.5px solid #DC2626;color:#991B1B;font-size:12.5px;font-weight:700;text-align:center;';
    pilotWarn.textContent = 'MẪU TEST PILOT — DỮ LIỆU GIẢ, KHÔNG CHUYỂN TIỀN THẬT';
    root.appendChild(pilotWarn);
  }

  if (isPendingAttach) {
    root.dataset.qrState = 'BLOCKED_PENDING_ATTACH';
    const blocked = doc.createElement('div');
    blocked.dataset.qrPendingBlocked = '1';
    blocked.style.cssText = 'padding:12px;border-radius:10px;background:#FFFBEB;border:1px solid #F59E0B;color:#92400E;font-size:13px;font-weight:600;';
    blocked.textContent = 'Gắn mã nội bộ để tạo QR. Đơn đang ở trạng thái chờ gắn mã vẫn soạn và gửi email NCC bình thường.';
    root.appendChild(blocked);
    const colBtn = makeCollapseBtn();
    if (colBtn) root.appendChild(colBtn);
    container.appendChild(root);
    const blockedState = {
      orderCode,
      remainingReceivable: remaining,
      draftAmount: null,
      confirmedAmount: null,
      isDirty: false,
      isUpdating: false,
      hasConfirmedQr: false,
      canCopy: false,
      error: 'ORDER_CODE_REQUIRED',
      qrPayload: '',
      paymentIntentId: '',
      qrState: 'BLOCKED_PENDING_ATTACH'
    };
    emitState(blockedState);
    return {
      root,
      getState: () => ({ ...blockedState }),
      destroy: () => root.remove(),
      getResult: () => ({ ok: false, error: 'ORDER_CODE_REQUIRED', message: 'Gắn mã nội bộ để tạo QR.' })
    };
  }

  // [9.2] & T30-M01: Shared eligibility guard — strictly separates PENDING_PRICE (including totalReceivable <= 0 even with allowOverRemaining) from ALREADY_PAID; missing NET never blocks QR
  const qrElig = canOpenOrderPaymentQrUi(order, { allowOverRemaining: Boolean(allowOverRemaining), pendingAttach });
  const isPendingPrice = qrElig.error === 'ORDER_PENDING_PRICE';
  if (isPendingPrice) {
    root.dataset.qrState = 'BLOCKED_PENDING_PRICE';
    const blocked = doc.createElement('div');
    blocked.dataset.qrPendingPriceBlocked = '1';
    blocked.style.cssText = 'padding:12px;border-radius:10px;background:#FFFBEB;border:1px solid #F59E0B;color:#92400E;font-size:13px;font-weight:600;';
    blocked.textContent = `Đơn ${orderCode} chưa có Tổng phải thu (Chờ giá bán / 0đ) — vui lòng cập nhật giá bán trước khi tạo mã QR hoặc sao chép thông tin thanh toán.`;
    root.appendChild(blocked);
    const colBtn = makeCollapseBtn();
    if (colBtn) root.appendChild(colBtn);
    container.appendChild(root);
    const blockedState = {
      orderCode,
      remainingReceivable: 0,
      draftAmount: null,
      confirmedAmount: null,
      isDirty: false,
      isUpdating: false,
      hasConfirmedQr: false,
      canCopy: false,
      error: 'ORDER_PENDING_PRICE',
      qrPayload: '',
      paymentIntentId: '',
      qrState: 'BLOCKED_PENDING_PRICE'
    };
    emitState(blockedState);
    return {
      root,
      getState: () => ({ ...blockedState }),
      destroy: () => root.remove(),
      getResult: () => ({ ok: false, error: 'ORDER_PENDING_PRICE', message: blocked.textContent })
    };
  }

  const isAlreadyPaid = qrElig.error === 'ORDER_ALREADY_PAID' || (netPayable > 0 && remaining <= 0);
  if (isAlreadyPaid) {
    root.dataset.qrState = 'BLOCKED_ALREADY_PAID';
    const blocked = doc.createElement('div');
    blocked.dataset.qrAlreadyPaidBlocked = '1';
    blocked.style.cssText = 'padding:12px;border-radius:10px;background:#ECFDF5;border:1px solid #10B981;color:#065F46;font-size:13px;font-weight:600;';
    blocked.textContent = `Đơn ${orderCode} đã thu đủ tiền (còn phải thu 0đ). Không tạo QR hoặc sao chép yêu cầu thanh toán mới.`;
    root.appendChild(blocked);
    const colBtn = makeCollapseBtn();
    if (colBtn) root.appendChild(colBtn);
    container.appendChild(root);
    const blockedState = {
      orderCode,
      remainingReceivable: 0,
      draftAmount: null,
      confirmedAmount: null,
      isDirty: false,
      isUpdating: false,
      hasConfirmedQr: false,
      canCopy: false,
      error: 'ORDER_ALREADY_PAID',
      qrPayload: '',
      paymentIntentId: '',
      qrState: 'BLOCKED_ALREADY_PAID'
    };
    emitState(blockedState);
    return {
      root,
      getState: () => ({ ...blockedState }),
      destroy: () => root.remove(),
      getResult: () => ({ ok: false, error: 'ORDER_ALREADY_PAID', message: blocked.textContent })
    };
  }

  // =========================================================================
  // BRANCH A: M35.06 INLINE QR FRAME (Images 6-7 + chốt 17:17, default mode)
  // =========================================================================
  if (isInlineV60) {
    const panel = doc.createElement('div');
    panel.className = 'tt-ops-qr-v60-panel';

    const amtWrap = doc.createElement('div');
    amtWrap.className = 'tt-ops-qr-v60-amt-group';

    const amtLblRow = doc.createElement('div');
    amtLblRow.className = 'tt-ops-qr-v60-amt-lbl-row';
    amtLblRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;';

    const amtLbl = doc.createElement('label');
    amtLbl.className = 'tt-ops-qr-v60-amt-lbl';
    amtLbl.textContent = 'Số tiền thu đợt này';

    const editAmtBtn = doc.createElement('button');
    editAmtBtn.type = 'button';
    editAmtBtn.className = 'tt-ops-qr-v60-edit-amt-btn';
    editAmtBtn.dataset.qrEditAmountBtn = '1';
    editAmtBtn.textContent = 'Sửa số tiền';
    editAmtBtn.title = 'Sửa số tiền thu đợt này (không đổi Phải thu đơn, giữ đối soát QR cũ)';
    editAmtBtn.style.cssText = 'border:1px solid #C8D9D0;background:#FFFFFF;color:#134E3A;border-radius:7px;padding:3px 9px;font-size:12px;font-weight:700;cursor:pointer;line-height:1.3;';

    amtLblRow.append(amtLbl, editAmtBtn);

    const amtBox = doc.createElement('div');
    amtBox.className = 'tt-ops-qr-v60-amt-box';

    const amtInp = doc.createElement('input');
    amtInp.type = 'text';
    amtInp.inputMode = 'numeric';
    amtInp.className = 'tt-ops-qr-v60-amt-input';
    amtInp.dataset.qrAmountInput = '1';
    amtInp.placeholder = remaining > 0 ? formatVndNumberDots(remaining) : 'Nhập số tiền';
    amtInp.value = remaining > 0 ? formatVndNumberDots(remaining) : '';

    editAmtBtn.addEventListener('click', () => {
      if (destroyed) return;
      amtBox.classList.add('is-editing');
      if (typeof amtInp.focus === 'function') amtInp.focus();
      if (typeof amtInp.select === 'function') amtInp.select();
    });

    const amtUnit = doc.createElement('span');
    amtUnit.className = 'tt-ops-qr-v60-amt-unit';
    amtUnit.textContent = 'đ';

    const updateQrBtn = doc.createElement('button');
    updateQrBtn.type = 'button';
    updateQrBtn.className = 'tt-ops-qr-v60-update-btn';
    updateQrBtn.dataset.qrUpdateBtn = '1';
    updateQrBtn.dataset.tingeeCreateDynamicQr = '1';
    updateQrBtn.textContent = 'Cập nhật QR';
    updateQrBtn.hidden = true;

    amtBox.append(amtInp, amtUnit, updateQrBtn);

    const hintLine = doc.createElement('div');
    hintLine.className = 'tt-ops-qr-v60-hint';
    hintLine.dataset.qrHintLine = '1';
    hintLine.textContent = 'Có thể sửa số tiền thu đợt này.';

    const amtErr = doc.createElement('div');
    amtErr.className = 'tt-ops-qr-v60-error';
    amtErr.dataset.qrErrorLine = '1';
    amtErr.hidden = true;

    amtWrap.append(amtLblRow, amtBox, hintLine, amtErr);

    const qrStage = doc.createElement('div');
    qrStage.className = 'tt-ops-qr-v60-qr-stage';
    qrStage.dataset.qrBox = '1';

    const qrFrame = doc.createElement('div');
    qrFrame.className = 'tt-ops-qr-v60-qr-frame';

    const qrVisual = doc.createElement('div');
    qrVisual.className = 'tt-ops-qr-v60-qr-visual';
    qrVisual.dataset.qrVisual = '1';

    const staleOverlay = doc.createElement('div');
    staleOverlay.className = 'tt-ops-qr-v60-stale-overlay';
    staleOverlay.dataset.qrStaleOverlay = '1';
    staleOverlay.hidden = true;
    const staleTitle = doc.createElement('strong');
    staleTitle.className = 'tt-ops-qr-v60-stale-title';
    staleTitle.dataset.qrStaleTitle = '1';
    staleTitle.textContent = 'QR CHỜ CẬP NHẬT';
    const staleSub = doc.createElement('span');
    staleSub.className = 'tt-ops-qr-v60-stale-sub';
    staleSub.dataset.qrStaleSub = '1';
    staleSub.textContent = 'Chưa xác nhận số tiền mới';
    staleOverlay.append(staleTitle, staleSub);

    qrFrame.append(qrVisual, staleOverlay);

    const orderCodeLine = doc.createElement('div');
    orderCodeLine.className = 'tt-ops-qr-v60-order-code';
    orderCodeLine.dataset.qrOrderCodeLine = '1';
    orderCodeLine.textContent = orderCode;

    const tingeeStatusLine = doc.createElement('div');
    tingeeStatusLine.dataset.tingeeStatusLine = '1';
    tingeeStatusLine.className = 'ops-help tt-ops-qr-v60-status-line';
    tingeeStatusLine.hidden = true;

    qrStage.append(qrFrame, orderCodeLine, tingeeStatusLine);

    const actions = doc.createElement('div');
    actions.className = 'tt-ops-qr-v60-actions';

    const copyQrBtn = doc.createElement('button');
    copyQrBtn.type = 'button';
    copyQrBtn.className = 'tt-ops-qr-v60-btn-copy-qr';
    copyQrBtn.dataset.qrCopyImage = '1';
    copyQrBtn.textContent = 'Sao chép QR';
    copyQrBtn.disabled = true;

    const copyMemoBtn = doc.createElement('button');
    copyMemoBtn.type = 'button';
    copyMemoBtn.className = 'tt-ops-qr-v60-btn-copy-memo';
    copyMemoBtn.dataset.qrCopyMemo = '1';
    copyMemoBtn.textContent = 'Sao chép nội dung CK';
    copyMemoBtn.disabled = true;

    actions.append(copyQrBtn, copyMemoBtn);
    panel.append(amtWrap, qrStage, actions);
    root.appendChild(panel);

    const collapseBtn = makeCollapseBtn();
    if (collapseBtn) root.appendChild(collapseBtn);
    container.appendChild(root);

    let destroyed = false;
    let draftAmount = remaining > 0 ? remaining : null;
    let draftError = '';
    let apiError = '';
    let confirmedAmount = null;
    let isUpdating = false;
    let hasAttemptedGenerate = false;
    let currentResult = null;
    let activeTingeeIntent = null;
    let activeQrSnapshot = null;
    let activeReqSeq = 0;

    const validateDraftAmount = (val) => {
      if (val === null || val === undefined || val === '') {
        return { ok: false, amount: null, message: 'Vui lòng nhập số tiền thu đợt này (> 0đ).' };
      }
      const intAmt = Math.round(Number(val) || 0);
      if (!Number.isSafeInteger(intAmt) || intAmt <= 0) {
        return { ok: false, amount: intAmt, message: 'Số tiền tạo mã QR phải lớn hơn 0đ.' };
      }
      if (!allowOverRemaining && remaining > 0 && intAmt > remaining) {
        return {
          ok: false,
          amount: intAmt,
          message: `Số tiền tạo QR (${formatVndDot(intAmt)}) không được vượt quá số còn phải thu (${formatVndDot(remaining)}).`
        };
      }
      return { ok: true, amount: intAmt, message: '' };
    };

    const getValidatedSnapshot = () => {
      const snap = activeQrSnapshot;
      if (!snap || snap.boundOrderCode !== orderCode || !snap.qrPayload || snap.amount <= 0) return null;
      if (confirmedAmount === null || snap.amount !== confirmedAmount) return null;
      if (hasServerQrClient) {
        if (!activeTingeeIntent
          || activeTingeeIntent.boundOrderCode !== orderCode
          || activeTingeeIntent.boundAmount !== snap.amount
          || activeTingeeIntent.boundQrPayload !== snap.qrPayload) {
          return null;
        }
      }
      return snap;
    };

    const computeCurrentState = () => {
      const hasConfirmedQr = Boolean(getValidatedSnapshot() && confirmedAmount !== null && confirmedAmount > 0);
      const isDirty = Boolean(
        draftError
        || draftAmount === null
        || confirmedAmount === null
        || draftAmount !== confirmedAmount
      );
      const canCopy = Boolean(hasConfirmedQr && !isDirty && !isUpdating && !draftError && !apiError);
      const qrState = isUpdating
        ? 'UPDATING'
        : (canCopy ? 'QR_ACTIVE' : (isDirty ? 'DIRTY_WAIT_UPDATE' : 'READY_NO_QR'));
      return {
        orderCode,
        remainingReceivable: remaining,
        draftAmount,
        confirmedAmount,
        isDirty,
        isUpdating,
        hasConfirmedQr,
        canCopy,
        error: draftError || apiError || '',
        qrPayload: activeQrSnapshot?.qrPayload || '',
        paymentIntentId: activeTingeeIntent?.paymentIntentId || '',
        qrState
      };
    };

    const syncInlineUi = () => {
      if (destroyed) return;
      const st = computeCurrentState();
      root.dataset.qrState = st.qrState;
      root.dataset.qrDirty = st.isDirty ? '1' : '0';
      root.dataset.qrUpdating = st.isUpdating ? '1' : '0';
      root.dataset.qrCanCopy = st.canCopy ? '1' : '0';

      const showUpdateBtn = st.isDirty || st.isUpdating || !st.hasConfirmedQr;
      updateQrBtn.hidden = !showUpdateBtn;
      updateQrBtn.textContent = st.isUpdating ? 'Đang cập nhật...' : 'Cập nhật QR';
      updateQrBtn.disabled = Boolean(st.isUpdating || draftError || draftAmount === null || draftAmount <= 0);

      hintLine.textContent = showUpdateBtn
        ? 'Bấm Cập nhật QR sau khi sửa số tiền.'
        : 'Có thể sửa số tiền thu đợt này.';
      hintLine.classList.toggle('is-dirty', showUpdateBtn);

      const errMsg = draftError || apiError;
      amtErr.textContent = errMsg;
      amtErr.hidden = !errMsg;

      const showStale = Boolean(st.isUpdating || st.isDirty || (!st.hasConfirmedQr && hasAttemptedGenerate));
      qrVisual.classList.toggle('is-stale', showStale);
      staleOverlay.hidden = !showStale;
      if (st.isUpdating) {
        staleTitle.textContent = 'ĐANG CẬP NHẬT QR';
        staleSub.textContent = 'Chưa xác nhận số tiền mới';
      } else {
        staleTitle.textContent = 'QR CHỜ CẬP NHẬT';
        staleSub.textContent = 'Chưa xác nhận số tiền mới';
      }

      copyQrBtn.disabled = !st.canCopy;
      copyMemoBtn.disabled = !st.canCopy;
      emitState(st);
    };

    const triggerPngDownload = (explicitSnap = null) => {
      const snap = explicitSnap || getValidatedSnapshot();
      const currentOrderCode = String(orderCode || '').trim().toUpperCase();
      if (!snap || !currentOrderCode || snap.boundOrderCode !== currentOrderCode) return false;
      const payloadBytes = new TextEncoder().encode(String(snap.qrPayload || '')).length;
      if (payloadBytes > QR_V10_M_MAX_BYTES) {
        onToast?.(`Chuỗi mã QR (${payloadBytes} byte) vượt giới hạn ${QR_V10_M_MAX_BYTES} byte, không thể xuất ảnh PNG.`, 'error');
        return false;
      }
      const canvas = renderOrderQrPngCanvas({
        qrPayload: snap.qrPayload,
        amount: snap.amount,
        orderCode: currentOrderCode,
        memo: snap.memo,
        isPilotMock: snap.isPilotMock === true,
        doc
      });
      if (!canvas) return false;
      const url = canvas.toDataURL('image/png');
      const a = doc.createElement('a');
      a.href = url;
      a.download = `QR_${currentOrderCode}_${snap.amount}.png`;
      doc.body.appendChild(a);
      a.click();
      a.remove();
      return true;
    };

    const generateOrUpdateQr = async (targetAmount) => {
      if (destroyed) return null;
      const check = validateDraftAmount(targetAmount);
      if (!check.ok) {
        draftError = check.message;
        apiError = '';
        syncInlineUi();
        return null;
      }
      draftAmount = check.amount;
      draftError = '';
      apiError = '';
      hasAttemptedGenerate = true;

      const built = buildVietQrPayload({
        dataEnv,
        bankAccount: defaultBank || OFFICIAL_COMPANY_MB_ACCOUNT,
        amount: check.amount,
        orderCode,
        remainingReceivable: allowOverRemaining ? null : remaining,
        allowOverRemaining: Boolean(allowOverRemaining)
      });
      if (!built.ok) {
        draftError = built.message;
        currentResult = built;
        syncInlineUi();
        return null;
      }

      const reqSeq = ++activeReqSeq;
      if (!hasServerQrClient) {
        const payloadBytes = new TextEncoder().encode(String(built.qrPayload || '')).length;
        if (payloadBytes > QR_V10_M_MAX_BYTES) {
          apiError = `Chuỗi dữ liệu mã QR (${payloadBytes} byte) vượt giới hạn ${QR_V10_M_MAX_BYTES} byte của QR Version 10 ECC-M.`;
          confirmedAmount = null;
          activeQrSnapshot = null;
          currentResult = { ...built, ok: false, error: 'QR_PAYLOAD_TOO_LONG_FOR_V10_M', message: apiError };
          syncInlineUi();
          return null;
        }
        try {
          qrVisual.innerHTML = renderVietQrSvg(built.qrPayload, { sizePx: 210, quietModules: 4 });
        } catch (qrErr) {
          apiError = qrErr?.message || 'Không thể vẽ mã QR thanh toán.';
          confirmedAmount = null;
          activeQrSnapshot = null;
          currentResult = { ...built, ok: false, error: qrErr?.code || 'QR_ENCODE_FAILED', message: apiError };
          syncInlineUi();
          return null;
        }
        confirmedAmount = built.amount;
        activeQrSnapshot = Object.freeze({
          boundOrderCode: orderCode,
          amount: built.amount,
          memo: built.memo,
          qrPayload: built.qrPayload,
          isPilotMock: built.isPilotMock === true,
          paymentIntentId: ''
        });
        currentResult = built;
        isUpdating = false;
        syncInlineUi();
        return currentResult;
      }

      // Live/UAT Tingee dynamic QR request
      const prevIntentId = activeTingeeIntent?.boundOrderCode === orderCode ? activeTingeeIntent.paymentIntentId : '';
      isUpdating = true;
      syncInlineUi();

      try {
        const res = await opsClient.createTingeeDynamicQr({
          orderCode,
          amount: check.amount,
          payerType,
          touchpoint,
          dataEnv,
          ...(prevIntentId ? { replaceIntentId: prevIntentId } : {})
        });
        if (destroyed || reqSeq !== activeReqSeq) return null;
        const qrStr = String(res?.qrCode || '').trim();
        if (!qrStr) {
          throw new Error(res?.message || 'Tingee API không trả về chuỗi mã QR hợp lệ.');
        }
        const qrByteLen = new TextEncoder().encode(qrStr).length;
        if (!res.qrCodeImage && qrByteLen > QR_V10_M_MAX_BYTES) {
          const lenErr = new Error(`Chuỗi mã QR từ Tingee (${qrByteLen} byte) vượt giới hạn tối đa ${QR_V10_M_MAX_BYTES} byte (Version 10 ECC-M).`);
          lenErr.code = 'QR_PAYLOAD_TOO_LONG_FOR_V10_M';
          throw lenErr;
        }
        const svgMarkup = res.qrCodeImage
          ? `<img src="${res.qrCodeImage}" alt="Mã VietQR thanh toán" style="width:210px;height:210px;display:block;">`
          : renderVietQrSvg(qrStr, { sizePx: 210, quietModules: 4 });
        const confirmedAmt = Math.round(Number(res.amount) || check.amount);
        const confirmedMemo = String(res.memo || built.memo || orderCode).trim();

        activeTingeeIntent = {
          ...res,
          boundOrderCode: orderCode,
          boundAmount: confirmedAmt,
          boundQrPayload: qrStr
        };
        activeQrSnapshot = Object.freeze({
          boundOrderCode: orderCode,
          amount: confirmedAmt,
          memo: confirmedMemo,
          qrPayload: qrStr,
          isPilotMock: built.isPilotMock === true,
          paymentIntentId: res.paymentIntentId || ''
        });
        confirmedAmount = confirmedAmt;
        currentResult = {
          ...built,
          ok: true,
          qrPayload: qrStr,
          amount: confirmedAmt,
          memo: confirmedMemo,
          paymentIntentId: res.paymentIntentId || '',
          billId: res.billId || '',
          tingeeEnv: res.tingeeEnv || 'uat',
          simulatedUat: res.simulatedUat === true
        };
        qrVisual.innerHTML = svgMarkup;
        const statusText = res.statusLabel || getTingeeStatusLabelUi(res.status || 'PENDING_PAYMENT');
        tingeeStatusLine.textContent = `Trạng thái: ${statusText}${res.billId ? ` · ${res.billId}` : ''}`;
        tingeeStatusLine.hidden = false;
        apiError = '';
        isUpdating = false;
        syncInlineUi();
        return currentResult;
      } catch (err) {
        if (destroyed || reqSeq !== activeReqSeq) return null;
        // CRITICAL: Keep user's typed draftAmount, NEVER substitute old QR as new QR, keep Copy HARD-LOCKED!
        activeTingeeIntent = null;
        activeQrSnapshot = null;
        confirmedAmount = null;
        currentResult = { ok: false, error: err?.code || 'TINGEE_API_ERROR', message: err?.message || 'Không thể cập nhật mã QR.' };
        apiError = err?.message || 'Lỗi kết nối tạo mã QR — vui lòng bấm Cập nhật QR để thử lại.';
        tingeeStatusLine.hidden = true;
        isUpdating = false;
        syncInlineUi();
        onToast?.(apiError, 'error');
        return null;
      }
    };

    updateQrBtn.addEventListener('click', () => {
      if (destroyed || isUpdating) return;
      generateOrUpdateQr(draftAmount);
    });

    const vndCtrl = bindVndMoneyInput(amtInp, {
      allowEmpty: true,
      onValidChange: (val) => {
        if (destroyed) return;
        // Typing NEVER calls Tingee API automatically; cancel any stale in-flight update for an older amount
        if (isUpdating) {
          activeReqSeq += 1;
          isUpdating = false;
        }
        apiError = '';
        const check = validateDraftAmount(val);
        draftAmount = check.ok ? check.amount : val;
        draftError = check.ok ? '' : check.message;
        syncInlineUi();
      },
      onError: (msg) => {
        if (destroyed) return;
        if (isUpdating) {
          activeReqSeq += 1;
          isUpdating = false;
        }
        apiError = '';
        draftAmount = null;
        draftError = msg || 'Định dạng số tiền không hợp lệ.';
        syncInlineUi();
      }
    });

    // Dual-MIME Copy QR (image/png + text/plain=exact pure orderCode) with single-MIME & PNG download fallback
    copyQrBtn.addEventListener('click', () => {
      const st = computeCurrentState();
      const snap = getValidatedSnapshot();
      const currentOrderCode = String(orderCode || '').trim().toUpperCase();
      if (!st.canCopy || !snap || !currentOrderCode || snap.boundOrderCode !== currentOrderCode) {
        onToast?.('Vui lòng bấm "Cập nhật QR" để xác nhận số tiền mới trước khi sao chép QR.', 'warn');
        return;
      }
      const payloadBytes = new TextEncoder().encode(String(snap.qrPayload || '')).length;
      if (payloadBytes > QR_V10_M_MAX_BYTES) {
        onToast?.(`Chuỗi mã QR (${payloadBytes} byte) vượt giới hạn ${QR_V10_M_MAX_BYTES} byte, không thể sao chép ảnh PNG.`, 'error');
        return;
      }
      try {
        const canvas = renderOrderQrPngCanvas({
          qrPayload: snap.qrPayload,
          amount: snap.amount,
          orderCode: currentOrderCode,
          memo: snap.memo,
          isPilotMock: snap.isPilotMock === true,
          doc
        });
        const CItem = globalThis.ClipboardItem;
        const clip = globalThis.navigator?.clipboard;
        if (canvas && CItem && clip && typeof clip.write === 'function' && typeof canvas.toBlob === 'function') {
          const pngBlobPromise = new Promise((resolve, reject) => {
            canvas.toBlob((blob) => {
              if (blob) resolve(blob);
              else reject(new Error('CANVAS_TO_BLOB_EMPTY'));
            }, 'image/png');
          });
          const textBlobPromise = Promise.resolve(new Blob([currentOrderCode], { type: 'text/plain' }));

          const fallbackSingleMime = () => {
            let singleWrite;
            try {
              singleWrite = Promise.resolve(clip.write([new CItem({ 'image/png': pngBlobPromise })]));
            } catch (singleErr) {
              singleWrite = Promise.reject(singleErr);
            }
            return singleWrite
              .then(() => {
                if (destroyed) return;
                onToast?.(`Đã sao chép ảnh QR (${formatVndDot(snap.amount)} · ${currentOrderCode}).`, 'success');
              })
              .catch(() => {
                if (destroyed) return;
                if (triggerPngDownload(snap)) {
                  onToast?.('Trình duyệt không cho sao chép ảnh trực tiếp — đã tự tải ảnh QR (PNG) để bạn gửi khách.', 'info');
                } else {
                  onToast?.('Không thể sao chép ảnh QR trên trình duyệt này.', 'error');
                }
              });
          };

          let dualWrite;
          try {
            dualWrite = Promise.resolve(clip.write([
              new CItem({
                'image/png': pngBlobPromise,
                'text/plain': textBlobPromise
              })
            ]));
          } catch (_) {
            fallbackSingleMime();
            return;
          }
          dualWrite
            .then(() => {
              if (destroyed) return;
              onToast?.(`Đã sao chép ảnh QR (${formatVndDot(snap.amount)} · ${currentOrderCode}).`, 'success');
            })
            .catch(() => {
              if (destroyed) return;
              fallbackSingleMime();
            });
          return;
        }
        if (triggerPngDownload(snap)) {
          onToast?.('Trình duyệt không hỗ trợ Clipboard ảnh — đã tự tải ảnh QR (PNG) dự phòng.', 'info');
        } else {
          onToast?.('Không thể xuất ảnh QR trên trình duyệt này.', 'error');
        }
      } catch (_) {
        onToast?.('Không thể sao chép ảnh QR trên trình duyệt này.', 'error');
      }
    });

    // Hard-locked Copy Transfer Text — strictly uses confirmedAmount & locked company MB account (9991995119999)
    copyMemoBtn.addEventListener('click', async () => {
      const st = computeCurrentState();
      const snap = getValidatedSnapshot();
      if (!st.canCopy || !snap || !confirmedAmount) {
        onToast?.('Vui lòng bấm "Cập nhật QR" để xác nhận số tiền mới trước khi sao chép nội dung CK.', 'warn');
        return;
      }
      const builtCopy = buildTransferCopyText({
        orderCode,
        amount: confirmedAmount,
        bankAccount: OFFICIAL_COMPANY_MB_ACCOUNT,
        remainingReceivable: allowOverRemaining ? null : remaining,
        isPendingPrice,
        isAlreadyPaid
      });
      if (!builtCopy.ok) {
        onToast?.(builtCopy.message, 'error');
        return;
      }
      try {
        if (globalThis.navigator?.clipboard?.writeText) {
          await globalThis.navigator.clipboard.writeText(builtCopy.text);
        } else if (doc.body && typeof doc.execCommand === 'function') {
          const ta = doc.createElement('textarea');
          ta.value = builtCopy.text;
          ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
          doc.body.appendChild(ta);
          ta.select();
          doc.execCommand('copy');
          ta.remove();
        }
        onToast?.(`Đã sao chép nội dung chuyển khoản (${formatVndDot(builtCopy.amount)} · ${orderCode}).`, 'success');
      } catch (_) {
        onToast?.('Không thể sao chép tự động trên trình duyệt này.', 'error');
      }
    });

    if (autoGenerate !== false && remaining > 0) {
      generateOrUpdateQr(remaining);
    } else {
      syncInlineUi();
    }

    return {
      root,
      renderQr: (val) => {
        if (val !== undefined && val !== null) {
          amtInp.value = formatVndNumberDots(val);
          draftAmount = Math.round(Number(val) || 0);
        }
        return generateOrUpdateQr(draftAmount);
      },
      refresh: () => generateOrUpdateQr(draftAmount),
      getState: () => computeCurrentState(),
      destroy: () => {
        destroyed = true;
        activeReqSeq += 1;
        activeTingeeIntent = null;
        activeQrSnapshot = null;
        vndCtrl.destroy();
        root.remove();
      },
      getResult: () => currentResult,
      getActiveIntent: () => activeTingeeIntent,
      getActiveSnapshot: () => activeQrSnapshot
    };
  }

  // =========================================================================
  // BRANCH B: MODAL MODE (used by openOrderPaymentQrModal / OpsOrderListView)
  // =========================================================================
  const amtWrap = doc.createElement('div');
  const amtLbl = doc.createElement('label');
  amtLbl.className = 'ops-label';
  amtLbl.textContent = allowOverRemaining
    ? 'Số tiền thanh toán / đặt cọc (đ)'
    : `Số tiền thanh toán / đặt cọc (tối đa ${formatVndDot(remaining)})`;
  const amtInp = doc.createElement('input');
  amtInp.type = 'text';
  amtInp.className = 'ops-input';
  amtInp.dataset.qrAmountInput = '1';
  amtInp.placeholder = remaining > 0 ? `Gợi ý: ${formatVndDot(remaining)}` : 'Nhập số tiền cần thu (đ)';
  amtInp.value = remaining > 0 ? String(remaining) : '';
  const amtErr = doc.createElement('div');
  amtErr.className = 'ops-help';
  amtErr.style.color = '#DC2626';
  amtErr.hidden = true;
  amtWrap.append(amtLbl, amtInp, amtErr);

  const bankWrap = doc.createElement('div');
  const bankLbl = doc.createElement('label');
  bankLbl.className = 'ops-label';
  bankLbl.textContent = 'Tài khoản nhận (cố định theo cấu hình công ty)';
  const bankInp = doc.createElement('input');
  bankInp.type = 'text';
  bankInp.className = 'ops-input';
  bankInp.readOnly = true;
  bankInp.disabled = true;
  bankWrap.append(bankLbl, bankInp);

  const qrHost = doc.createElement('div');
  qrHost.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:8px;padding:14px;border:1px solid #E5E7EB;border-radius:12px;background:#FFFFFF;';

  const qrInfo = doc.createElement('div');
  qrInfo.dataset.qrInfoLine = '1';
  qrInfo.style.cssText = 'font-size:12.5px;color:#374151;text-align:center;line-height:1.5;';

  const tingeeStatusLine = doc.createElement('div');
  tingeeStatusLine.dataset.tingeeStatusLine = '1';
  tingeeStatusLine.className = 'ops-help';
  tingeeStatusLine.style.cssText = 'text-align:center;color:#0F766E;font-weight:600;';
  tingeeStatusLine.hidden = true;

  const deeplinkRow = doc.createElement('div');
  deeplinkRow.dataset.payByBankRow = '1';
  deeplinkRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;justify-content:center;';

  const actions = doc.createElement('div');
  actions.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;';
  const issueTingeeBtn = doc.createElement('button');
  issueTingeeBtn.type = 'button';
  issueTingeeBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
  issueTingeeBtn.style.cssText = 'background:#A3164B;color:#FFFFFF;border:1px solid #A3164B;';
  issueTingeeBtn.dataset.tingeeCreateDynamicQr = '1';
  issueTingeeBtn.textContent = 'Tạo QR';
  const copyQrBtn = doc.createElement('button');
  copyQrBtn.type = 'button';
  copyQrBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
  copyQrBtn.dataset.qrCopyImage = '1';
  copyQrBtn.textContent = 'Sao chép QR CODE';
  copyQrBtn.disabled = true;
  const copyOrderCodeBtn = doc.createElement('button');
  copyOrderCodeBtn.type = 'button';
  copyOrderCodeBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
  copyOrderCodeBtn.dataset.qrCopyOrderCode = '1';
  copyOrderCodeBtn.textContent = 'Sao chép mã đơn';
  copyOrderCodeBtn.disabled = !orderCode;
  const copyMemoBtn = doc.createElement('button');
  copyMemoBtn.type = 'button';
  copyMemoBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
  copyMemoBtn.dataset.qrCopyMemo = '1';
  copyMemoBtn.textContent = 'Sao chép nội dung CK';
  copyMemoBtn.disabled = true;
  const dlPngBtn = doc.createElement('button');
  dlPngBtn.type = 'button';
  dlPngBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
  dlPngBtn.dataset.qrDownloadPng = '1';
  dlPngBtn.textContent = 'Tải ảnh QR (PNG)';
  dlPngBtn.disabled = true;
  if (hasServerQrClient) {
    actions.append(issueTingeeBtn, copyQrBtn, copyOrderCodeBtn, copyMemoBtn, dlPngBtn);
  } else {
    actions.append(copyQrBtn, copyOrderCodeBtn, copyMemoBtn, dlPngBtn);
  }

  const note = doc.createElement('div');
  note.className = 'ops-help';
  note.textContent = 'Lưu ý: Tài khoản nhận cố định MB Bank 9991995119999 — CÔNG TY TNHH TIMES TRAVEL VIỆT NAM. Đổi số tiền sẽ tự hủy QR cũ và tạo QR mới (không làm thay đổi Tổng phải thu đơn). Không tự đính kèm QR này vào email gửi NCC.';

  root.append(amtWrap, bankWrap, qrHost, qrInfo, tingeeStatusLine, deeplinkRow, actions, note);
  container.appendChild(root);

  let destroyed = false;
  let currentResult = null;
  let activeTingeeIntent = null;
  let activeQrSnapshot = null;
  let activeReqSeq = 0;
  let copyOrderCodeTimer = null;

  const invalidateActiveQrState = () => {
    activeReqSeq += 1;
    activeTingeeIntent = null;
    activeQrSnapshot = null;
    tingeeStatusLine.hidden = true;
    qrHost.innerHTML = '';
    deeplinkRow.innerHTML = '';
    copyQrBtn.disabled = true;
    copyMemoBtn.disabled = true;
    dlPngBtn.disabled = true;
    root.dataset.qrState = 'READY_NO_QR';
  };

  const renderDeeplinks = (dlObj) => {
    deeplinkRow.innerHTML = '';
    const apps = Array.isArray(dlObj?.apps) ? dlObj.apps.slice(0, 6) : [];
    for (const app of apps) {
      const a = doc.createElement('a');
      a.href = app.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'ops-btn ops-btn-ghost ops-btn-sm';
      a.style.cssText = 'font-size:12px;padding:4px 9px;border:1px solid #D1D5DB;border-radius:8px;text-decoration:none;';
      a.textContent = `Mở ${app.name}`;
      deeplinkRow.appendChild(a);
    }
  };

  const renderQrFooterUi = (amountVal, codeStr) => {
    const currentOrderCode = String(orderCode || '').trim().toUpperCase();
    const lines = buildQrFooterLines({
      amount: amountVal,
      orderCode: currentOrderCode,
      memo: codeStr
    });
    qrInfo.replaceChildren();
    const l1 = doc.createElement('div');
    l1.style.cssText = 'font-weight:700;color:#111827;';
    l1.textContent = lines.line1;
    const l2 = doc.createElement('div');
    l2.style.cssText = 'font-size:12px;color:#4B5563;margin-top:2px;';
    l2.textContent = lines.line2;
    qrInfo.append(l1, l2);
    if (currentOrderCode) {
      const l3 = doc.createElement('div');
      l3.dataset.qrOrderCodeLine = '1';
      l3.style.cssText = 'font-size:14px;font-weight:800;color:#111827;margin-top:6px;letter-spacing:0.02em;';
      l3.textContent = currentOrderCode;
      qrInfo.appendChild(l3);
    }
  };

  const renderQr = (val) => {
    invalidateActiveQrState();
    const built = buildVietQrPayload({
      dataEnv,
      bankAccount: defaultBank || OFFICIAL_COMPANY_MB_ACCOUNT,
      amount: val ?? 0,
      orderCode,
      remainingReceivable: allowOverRemaining ? null : remaining,
      allowOverRemaining: Boolean(allowOverRemaining)
    });
    currentResult = built;
    if (!built.ok) {
      root.dataset.qrState = 'READY_NO_QR';
      amtErr.textContent = built.message;
      amtErr.hidden = false;
      qrHost.innerHTML = '';
      qrInfo.textContent = built.message;
      deeplinkRow.innerHTML = '';
      copyQrBtn.disabled = true;
      copyMemoBtn.disabled = true;
      dlPngBtn.disabled = true;
      issueTingeeBtn.disabled = true;
      return;
    }
    amtErr.hidden = true;
    bankInp.value = `${built.bankAccountUsed.bankName} · ${built.bankAccountUsed.accountNumber} (${built.bankAccountUsed.accountHolder})`;
    issueTingeeBtn.disabled = false;

    if (hasServerQrClient) {
      // [9.2] NEVER render a silent static QR when connected to live Tingee API; require explicit dynamic QR creation
      root.dataset.qrState = 'READY_NO_QR';
      qrHost.innerHTML = '';
      deeplinkRow.innerHTML = '';
      copyQrBtn.disabled = true;
      copyMemoBtn.disabled = true;
      dlPngBtn.disabled = true;
      qrInfo.textContent = `Số tiền: ${formatVndDot(built.amount)} · Nội dung CK: ${built.memo} — Bấm "Tạo QR" để sinh mã QR thanh toán.`;
      issueTingeeBtn.textContent = 'Tạo QR';
      return;
    }

    const payloadBytes = new TextEncoder().encode(String(built.qrPayload || '')).length;
    if (payloadBytes > QR_V10_M_MAX_BYTES) {
      const msg = `Chuỗi dữ liệu mã QR (${payloadBytes} byte) vượt giới hạn ${QR_V10_M_MAX_BYTES} byte của QR Version 10 ECC-M.`;
      amtErr.textContent = msg;
      amtErr.hidden = false;
      qrInfo.textContent = msg;
      currentResult = { ...built, ok: false, error: 'QR_PAYLOAD_TOO_LONG_FOR_V10_M', message: msg };
      return;
    }

    try {
      qrHost.innerHTML = renderVietQrSvg(built.qrPayload, { sizePx: 224, quietModules: 4 });
    } catch (qrErr) {
      const msg = qrErr?.message || 'Không thể vẽ mã QR (chuỗi dữ liệu không hợp lệ hoặc vượt 213 byte).';
      amtErr.textContent = msg;
      amtErr.hidden = false;
      qrInfo.textContent = msg;
      currentResult = { ...built, ok: false, error: qrErr?.code || 'QR_ENCODE_FAILED', message: msg };
      return;
    }
    activeQrSnapshot = Object.freeze({
      boundOrderCode: orderCode,
      amount: built.amount,
      memo: built.memo,
      qrPayload: built.qrPayload,
      isPilotMock: built.isPilotMock === true,
      paymentIntentId: ''
    });
    root.dataset.qrState = 'QR_ACTIVE';
    renderQrFooterUi(built.amount, built.memo);
    renderDeeplinks(buildClientPayByBankDeeplinks({
      bankBin: built.bankAccountUsed.bankBin,
      accountNumber: built.bankAccountUsed.accountNumber,
      accountHolder: built.bankAccountUsed.accountHolder,
      amount: built.amount,
      memo: built.memo
    }));
    copyQrBtn.disabled = false;
    copyMemoBtn.disabled = false;
    dlPngBtn.disabled = false;
  };

  issueTingeeBtn.addEventListener('click', async () => {
    if (destroyed || !currentResult?.ok || !hasServerQrClient) return;
    const reqSeq = ++activeReqSeq;
    const requestedAmount = currentResult.amount;
    const prevIntentId = activeTingeeIntent?.boundOrderCode === orderCode ? activeTingeeIntent.paymentIntentId : '';
    issueTingeeBtn.disabled = true;
    issueTingeeBtn.textContent = 'Đang tạo QR...';
    copyMemoBtn.disabled = true;
    try {
      const res = await opsClient.createTingeeDynamicQr({
        orderCode,
        amount: requestedAmount,
        payerType,
        touchpoint,
        dataEnv,
        ...(prevIntentId ? { replaceIntentId: prevIntentId } : {})
      });
      if (destroyed || reqSeq !== activeReqSeq) return;
      const qrStr = String(res?.qrCode || '').trim();
      if (!qrStr) {
        throw new Error(res?.message || 'Tingee API không trả về chuỗi mã QR hợp lệ.');
      }
      const qrByteLen = new TextEncoder().encode(qrStr).length;
      if (!res.qrCodeImage && qrByteLen > QR_V10_M_MAX_BYTES) {
        const lenErr = new Error(`Chuỗi mã QR từ Tingee (${qrByteLen} byte) vượt giới hạn tối đa ${QR_V10_M_MAX_BYTES} byte (Version 10 ECC-M).`);
        lenErr.code = 'QR_PAYLOAD_TOO_LONG_FOR_V10_M';
        throw lenErr;
      }
      const svgMarkup = res.qrCodeImage
        ? `<img src="${res.qrCodeImage}" alt="Mã VietQR Tingee" style="width:224px;height:224px;display:block;">`
        : renderVietQrSvg(qrStr, { sizePx: 224, quietModules: 4 });
      const confirmedAmt = Math.round(Number(res.amount) || requestedAmount);
      const confirmedMemo = String(res.memo || currentResult.memo || orderCode).trim();
      activeTingeeIntent = {
        ...res,
        boundOrderCode: orderCode,
        boundAmount: confirmedAmt,
        boundQrPayload: qrStr
      };
      activeQrSnapshot = Object.freeze({
        boundOrderCode: orderCode,
        amount: confirmedAmt,
        memo: confirmedMemo,
        qrPayload: qrStr,
        isPilotMock: currentResult.isPilotMock === true,
        paymentIntentId: res.paymentIntentId || ''
      });
      currentResult = {
        ...currentResult,
        ok: true,
        qrPayload: qrStr,
        amount: confirmedAmt,
        memo: confirmedMemo,
        paymentIntentId: res.paymentIntentId || '',
        billId: res.billId || '',
        tingeeEnv: res.tingeeEnv || 'uat',
        simulatedUat: res.simulatedUat === true
      };
      root.dataset.qrState = 'QR_ACTIVE';
      qrHost.innerHTML = svgMarkup;
      renderQrFooterUi(confirmedAmt, confirmedMemo);
      if (res.companyAccount) {
        bankInp.value = `${res.companyAccount.bankDisplayName || res.companyAccount.bankName || 'MB Bank'} · ${res.qrAccount || res.companyAccount.accountNumber} (${res.companyAccount.accountHolder || OFFICIAL_COMPANY_MB_ACCOUNT.accountHolder})`;
      }
      if (res.deeplinks) renderDeeplinks(res.deeplinks);
      const replacedNote = Array.isArray(res.replacedIntentIds) && res.replacedIntentIds.length
        ? ` · Đã hủy ${res.replacedIntentIds.length} mã QR cũ`
        : '';
      const statusText = res.statusLabel || getTingeeStatusLabelUi(res.status || 'PENDING_PAYMENT');
      amtErr.hidden = true;
      copyQrBtn.disabled = false;
      copyMemoBtn.disabled = false;
      dlPngBtn.disabled = false;
      tingeeStatusLine.textContent = `Trạng thái: ${statusText} · Tingee (${res.simulatedUat ? 'UAT mô phỏng' : String(res.tingeeEnv || 'UAT').toUpperCase()}) · Mã: ${res.billId || res.paymentIntentId}${replacedNote}`;
      tingeeStatusLine.hidden = false;
      onToast?.(`Đã tạo mã QR Tingee ${formatVndDot(confirmedAmt)} cho đơn ${orderCode}.`, 'success');
    } catch (err) {
      if (destroyed || reqSeq !== activeReqSeq) return;
      // M24.02 (L507): Clear error on API failure, NEVER substitute a silent static QR!
      root.dataset.qrState = 'READY_NO_QR';
      activeTingeeIntent = null;
      activeQrSnapshot = null;
      qrHost.innerHTML = '';
      deeplinkRow.innerHTML = '';
      copyQrBtn.disabled = true;
      copyMemoBtn.disabled = true;
      dlPngBtn.disabled = true;
      amtErr.textContent = err?.message || 'Lỗi kết nối API Tingee — không hiển thị QR tĩnh thay thế.';
      amtErr.hidden = false;
      onToast?.(amtErr.textContent, 'error');
    } finally {
      if (!destroyed && reqSeq === activeReqSeq) {
        issueTingeeBtn.disabled = false;
        issueTingeeBtn.textContent = 'Tạo QR';
      }
    }
  });

  const vndCtrl = bindVndMoneyInput(amtInp, {
    allowEmpty: allowOverRemaining,
    errorEl: amtErr,
    onValidChange: (val) => renderQr(val),
    onError: () => {
      invalidateActiveQrState();
      currentResult = null;
      copyMemoBtn.disabled = true;
      issueTingeeBtn.disabled = true;
    }
  });

  const getValidatedSnapshot = () => {
    const snap = activeQrSnapshot;
    if (!snap || snap.boundOrderCode !== orderCode || !snap.qrPayload || snap.amount <= 0) return null;
    if (hasServerQrClient) {
      if (!activeTingeeIntent
        || activeTingeeIntent.boundOrderCode !== orderCode
        || activeTingeeIntent.boundAmount !== snap.amount
        || activeTingeeIntent.boundQrPayload !== snap.qrPayload) {
        return null;
      }
    }
    return snap;
  };

  const triggerPngDownload = (explicitSnap = null) => {
    const snap = explicitSnap || getValidatedSnapshot();
    const currentOrderCode = String(orderCode || '').trim().toUpperCase();
    if (!snap || !currentOrderCode || snap.boundOrderCode !== currentOrderCode) return false;
    const payloadBytes = new TextEncoder().encode(String(snap.qrPayload || '')).length;
    if (payloadBytes > QR_V10_M_MAX_BYTES) {
      onToast?.(`Chuỗi mã QR (${payloadBytes} byte) vượt giới hạn ${QR_V10_M_MAX_BYTES} byte, không thể xuất ảnh PNG.`, 'error');
      return false;
    }
    const canvas = renderOrderQrPngCanvas({
      qrPayload: snap.qrPayload,
      amount: snap.amount,
      orderCode: currentOrderCode,
      memo: snap.memo,
      isPilotMock: snap.isPilotMock === true,
      doc
    });
    if (!canvas) return false;
    const url = canvas.toDataURL('image/png');
    const a = doc.createElement('a');
    a.href = url;
    a.download = `QR_${currentOrderCode}_${snap.amount}.png`;
    doc.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  };

  // [9.1 / v6.11.53 M07.5] Copy 2-line QR PNG + plain-text current orderCode via dual-MIME ClipboardItem, with automatic single-MIME image/png fallback for iOS Safari
  copyQrBtn.addEventListener('click', () => {
    const snap = getValidatedSnapshot();
    const currentOrderCode = String(orderCode || '').trim().toUpperCase();
    if (!snap || !currentOrderCode || snap.boundOrderCode !== currentOrderCode) {
      onToast?.('Vui lòng bấm "Tạo QR" trước khi sao chép QR CODE.', 'error');
      return;
    }
    const payloadBytes = new TextEncoder().encode(String(snap.qrPayload || '')).length;
    if (payloadBytes > QR_V10_M_MAX_BYTES) {
      onToast?.(`Chuỗi mã QR (${payloadBytes} byte) vượt giới hạn ${QR_V10_M_MAX_BYTES} byte, không thể sao chép ảnh PNG.`, 'error');
      return;
    }
    try {
      const canvas = renderOrderQrPngCanvas({
        qrPayload: snap.qrPayload,
        amount: snap.amount,
        orderCode: currentOrderCode,
        memo: snap.memo,
        isPilotMock: snap.isPilotMock === true,
        doc
      });
      const CItem = globalThis.ClipboardItem;
      const clip = globalThis.navigator?.clipboard;
      if (canvas && CItem && clip && typeof clip.write === 'function' && typeof canvas.toBlob === 'function') {
        const pngBlobPromise = new Promise((resolve, reject) => {
          canvas.toBlob((blob) => {
            if (blob) resolve(blob);
            else reject(new Error('CANVAS_TO_BLOB_EMPTY'));
          }, 'image/png');
        });
        const textBlobPromise = Promise.resolve(new Blob([currentOrderCode], { type: 'text/plain' }));

        const fallbackSingleMime = () => {
          let singleWrite;
          try {
            singleWrite = Promise.resolve(clip.write([new CItem({ 'image/png': pngBlobPromise })]));
          } catch (singleErr) {
            singleWrite = Promise.reject(singleErr);
          }
          return singleWrite
            .then(() => {
              if (destroyed) return;
              onToast?.(`Đã sao chép ảnh QR CODE (${formatVndDot(snap.amount)} · ${currentOrderCode}) — Dán ảnh vào Zalo, rồi bấm "Sao chép mã đơn" để dán vào ô chú thích trước khi gửi.`, 'success');
            })
            .catch(() => {
              if (destroyed) return;
              if (triggerPngDownload(snap)) {
                onToast?.('Trình duyệt không cho sao chép ảnh trực tiếp — đã tự tải ảnh QR (PNG) để bạn gửi khách.', 'info');
              } else {
                onToast?.('Không thể sao chép ảnh QR trên trình duyệt này.', 'error');
              }
            });
        };

        let dualWrite;
        try {
          dualWrite = Promise.resolve(clip.write([
            new CItem({
              'image/png': pngBlobPromise,
              'text/plain': textBlobPromise
            })
          ]));
        } catch (_) {
          fallbackSingleMime();
          return;
        }
        dualWrite
          .then(() => {
            if (destroyed) return;
            onToast?.(`Đã sao chép ảnh QR CODE (${formatVndDot(snap.amount)} · ${currentOrderCode}) — Dán ảnh vào Zalo, rồi bấm "Sao chép mã đơn" để dán vào ô chú thích trước khi gửi.`, 'success');
          })
          .catch(() => {
            if (destroyed) return;
            fallbackSingleMime();
          });
        return;
      }
      if (triggerPngDownload(snap)) {
        onToast?.('Trình duyệt không hỗ trợ Clipboard ảnh — đã tự tải ảnh QR (PNG) dự phòng.', 'info');
      } else {
        onToast?.('Không thể xuất ảnh QR trên trình duyệt này.', 'error');
      }
    } catch (_) {
      onToast?.('Không thể sao chép ảnh QR CODE trên trình duyệt này.', 'error');
    }
  });

  // [v6.11.54 M07.5 Opt-A] Copy pure internal orderCode for Zalo image caption
  copyOrderCodeBtn.addEventListener('click', async () => {
    const currentOrderCode = String(orderCode || '').trim().toUpperCase();
    if (!currentOrderCode) {
      copyOrderCodeBtn.disabled = true;
      onToast?.('Chưa có mã đơn nội bộ hợp lệ để sao chép.', 'error');
      return;
    }
    let copied = false;
    if (globalThis.navigator?.clipboard && typeof globalThis.navigator.clipboard.writeText === 'function') {
      try {
        await globalThis.navigator.clipboard.writeText(currentOrderCode);
        copied = true;
      } catch (_) {
        copied = false;
      }
    }
    if (!copied) {
      let ta = null;
      try {
        if (doc.body && typeof doc.execCommand === 'function') {
          ta = doc.createElement('textarea');
          ta.value = currentOrderCode;
          ta.setAttribute('readonly', '');
          ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;left:-9999px;top:0;';
          doc.body.appendChild(ta);
          ta.focus?.();
          ta.select();
          if (typeof ta.setSelectionRange === 'function') {
            ta.setSelectionRange(0, currentOrderCode.length);
          }
          copied = doc.execCommand('copy') !== false;
        }
      } catch (_) {
        copied = false;
      } finally {
        try { ta?.remove?.(); } catch (_) {}
      }
    }
    if (destroyed) return;
    if (copied) {
      if (copyOrderCodeTimer) {
        clearTimeout(copyOrderCodeTimer);
        copyOrderCodeTimer = null;
      }
      copyOrderCodeBtn.textContent = 'Đã chép mã đơn';
      copyOrderCodeTimer = setTimeout(() => {
        copyOrderCodeTimer = null;
        if (!destroyed) copyOrderCodeBtn.textContent = 'Sao chép mã đơn';
      }, 1800);
      onToast?.(`Đã sao chép mã đơn ${currentOrderCode}. Dán vào ô chú thích ảnh QR trên Zalo trước khi gửi.`, 'success');
    } else {
      onToast?.('Không thể sao chép mã đơn tự động trên trình duyệt này.', 'error');
    }
  });

  // [8.1] Copy full formatted bank transfer message for Zalo/Email
  copyMemoBtn.addEventListener('click', async () => {
    const snap = getValidatedSnapshot();
    if (!snap) {
      onToast?.('Vui lòng bấm "Tạo QR" để xác nhận số tiền trước khi sao chép nội dung CK.', 'warn');
      return;
    }
    const builtCopy = buildTransferCopyText({
      orderCode,
      amount: snap.amount,
      bankAccount: OFFICIAL_COMPANY_MB_ACCOUNT,
      remainingReceivable: allowOverRemaining ? null : remaining,
      isPendingPrice,
      isAlreadyPaid
    });
    if (!builtCopy.ok) {
      onToast?.(builtCopy.message, 'error');
      return;
    }
    try {
      if (globalThis.navigator?.clipboard?.writeText) {
        await globalThis.navigator.clipboard.writeText(builtCopy.text);
      } else if (doc.body && typeof doc.execCommand === 'function') {
        const ta = doc.createElement('textarea');
        ta.value = builtCopy.text;
        ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
        doc.body.appendChild(ta);
        ta.select();
        doc.execCommand('copy');
        ta.remove();
      }
      onToast?.(`Đã sao chép đầy đủ nội dung chuyển khoản (${formatVndDot(builtCopy.amount)} · ${orderCode}).`, 'success');
    } catch (_) {
      onToast?.('Không thể sao chép tự động trên trình duyệt này.', 'error');
    }
  });

  dlPngBtn.addEventListener('click', () => {
    try {
      const snap = getValidatedSnapshot();
      if (snap && triggerPngDownload(snap)) {
        onToast?.(`Đã tải ảnh QR cho đơn ${snap.boundOrderCode}.`, 'success');
      } else {
        onToast?.('Vui lòng bấm "Tạo QR" để tạo mã hợp lệ trước khi tải ảnh PNG.', 'error');
      }
    } catch (_) {
      onToast?.('Không thể xuất ảnh PNG trên trình duyệt này.', 'error');
    }
  });

  if (remaining > 0 || !allowOverRemaining) {
    renderQr(remaining);
  } else {
    root.dataset.qrState = 'READY_NO_QR';
    bankInp.value = `${(isLive && defaultBank?.bankName) || PILOT_MOCK_BANK_ACCOUNT.bankName} · ${(isLive && (defaultBank?.accountNumber || defaultBank?.accountNo)) || PILOT_MOCK_BANK_ACCOUNT.accountNumber}`;
    qrInfo.textContent = `Nhập số tiền (đ) để tạo mã QR · Nội dung CK: ${orderCode}`;
    copyQrBtn.disabled = true;
    copyMemoBtn.disabled = true;
    dlPngBtn.disabled = true;
  }

  return {
    root,
    renderQr,
    destroy: () => {
      destroyed = true;
      if (copyOrderCodeTimer) {
        clearTimeout(copyOrderCodeTimer);
        copyOrderCodeTimer = null;
      }
      invalidateActiveQrState();
      vndCtrl.destroy();
      root.remove();
    },
    getResult: () => currentResult,
    getActiveIntent: () => activeTingeeIntent,
    getActiveSnapshot: () => activeQrSnapshot
  };
}

/**
 * Reusable Sales-Only Opt-In Tingee QR Control for Quote / Combo / Share Link touchpoints.
 * Rule #2, #3, #4:
 *   - Hidden completely (returns null) when user is CTV / quick_code.
 *   - Default UNCHECKED (OFF) -> no QR shown on preview, PDF or share link.
 *   - When checked -> validates amount > 0 && <= maxAmount, renders Amount + VietQR AT THE TOP,
 *     supports editing deposit amount (replaces old QR cleanly without changing quote/order total).
 */
export function mountSalesOptInQrControl({
  container,
  doc = globalThis.document,
  staffRole = '',
  touchpoint = 'quote',
  getReferenceCode = () => '',
  getMaxAmount = () => 0,
  onCreateServerQr = null,
  onChange = null
} = {}) {
  if (!doc || !container) return null;
  if (!isSalesQrCreatorSession(staffRole)) return null;

  let enabled = false;
  let customAmount = null;
  let activePaymentQr = null;
  let lastIntentId = '';

  const wrap = doc.createElement('div');
  wrap.className = 'tt-sales-optin-qr-box';
  wrap.setAttribute('data-sales-optin-qr', '1');
  wrap.setAttribute('data-qr-touchpoint', touchpoint);
  wrap.style.cssText = 'margin:0 0 12px;padding:10px 12px;border-radius:12px;border:1px solid #E5E0D8;background:#FFFDF9;';

  const toggleLbl = doc.createElement('label');
  toggleLbl.style.cssText = 'display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;font-weight:700;color:#7A1638;';
  const chk = doc.createElement('input');
  chk.type = 'checkbox';
  chk.checked = false;
  chk.setAttribute('data-sales-qr-toggle', '1');
  const lblText = doc.createElement('span');
  lblText.textContent = 'Kèm mã VietQR thanh toán trên đầu báo giá / PDF / link (chỉ Sales — MB 9991995119999)';
  toggleLbl.append(chk, lblText);

  const panel = doc.createElement('div');
  panel.setAttribute('data-sales-qr-panel', '1');
  panel.hidden = true;
  panel.style.cssText = 'margin-top:10px;display:flex;flex-direction:column;gap:10px;';

  const amtRow = doc.createElement('div');
  amtRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;';
  const amtLbl = doc.createElement('label');
  amtLbl.style.cssText = 'font-size:12.5px;font-weight:600;color:#374151;';
  amtLbl.textContent = 'Số tiền QR (mặc định bằng số còn phải thu):';
  const amtInp = doc.createElement('input');
  amtInp.type = 'text';
  amtInp.setAttribute('data-sales-qr-amount', '1');
  amtInp.style.cssText = 'width:180px;padding:7px 10px;border:1px solid #D1D5DB;border-radius:8px;font-size:13px;font-weight:700;';
  const genBtn = doc.createElement('button');
  genBtn.type = 'button';
  genBtn.setAttribute('data-sales-qr-refresh', '1');
  genBtn.textContent = 'Tạo QR';
  genBtn.style.cssText = 'padding:7px 12px;border-radius:8px;border:1px solid #A3164B;background:#A3164B;color:#FFFFFF;font-size:12.5px;font-weight:700;cursor:pointer;';
  amtRow.append(amtLbl, amtInp, genBtn);

  const errEl = doc.createElement('div');
  errEl.setAttribute('data-sales-qr-error', '1');
  errEl.style.cssText = 'font-size:12px;color:#DC2626;font-weight:600;';
  errEl.hidden = true;

  const topPreview = doc.createElement('div');
  topPreview.setAttribute('data-top-payment-qr-preview', '1');
  topPreview.style.cssText = 'display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:10px 12px;border-radius:10px;border:1px solid #F59E0B;background:#FFFBEB;';

  panel.append(amtRow, errEl, topPreview);
  wrap.append(toggleLbl, panel);
  container.appendChild(wrap);

  function buildLocalQrSnapshot(amount, refCode) {
    const cleanRef = String(refCode || 'TIMESQUOTE').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'TIMESQUOTE';
    const built = buildVietQrPayload({
      dataEnv: 'live',
      bankAccount: OFFICIAL_COMPANY_MB_ACCOUNT,
      amount,
      orderCode: cleanRef,
      allowOverRemaining: true
    });
    if (!built.ok) return null;
    const dl = buildClientPayByBankDeeplinks({
      bankBin: OFFICIAL_COMPANY_MB_ACCOUNT.bankBin,
      accountNumber: OFFICIAL_COMPANY_MB_ACCOUNT.accountNumber,
      accountHolder: OFFICIAL_COMPANY_MB_ACCOUNT.accountHolder,
      amount: built.amount,
      memo: built.memo
    });
    return {
      enabled: true,
      provider: 'TINGEE',
      paymentIntentId: lastIntentId || '',
      orderCode: /^(?:TIMESBK|TIMESDVL|TIMESTD)/i.test(cleanRef) ? cleanRef : '',
      quoteCode: /^BG\d+/i.test(cleanRef) ? cleanRef : '',
      amount: built.amount,
      displayAmount: formatVndDot(built.amount),
      memo: built.memo,
      bankName: OFFICIAL_COMPANY_MB_ACCOUNT.bankName,
      bankBin: OFFICIAL_COMPANY_MB_ACCOUNT.bankBin,
      accountNumber: OFFICIAL_COMPANY_MB_ACCOUNT.accountNumber,
      accountHolder: OFFICIAL_COMPANY_MB_ACCOUNT.accountHolder,
      qrCode: built.qrPayload,
      qrSvg: renderVietQrSvg(built.qrPayload, { sizePx: 140, quietModules: 4 }),
      qrCodeImage: '',
      simulatedUat: true,
      deeplinks: dl
    };
  }

  function renderTopPreview(qrObj) {
    topPreview.innerHTML = '';
    if (!qrObj || !qrObj.qrCode) {
      topPreview.hidden = true;
      return;
    }
    topPreview.hidden = false;
    const svgWrap = doc.createElement('div');
    svgWrap.style.cssText = 'background:#FFFFFF;padding:6px;border-radius:8px;border:1px solid #E5E7EB;line-height:0;';
    svgWrap.innerHTML = qrObj.qrCodeImage
      ? `<img src="${qrObj.qrCodeImage}" alt="VietQR" style="width:116px;height:116px;display:block;">`
      : renderVietQrSvg(qrObj.qrCode, { sizePx: 116, quietModules: 4 });
    const info = doc.createElement('div');
    info.style.cssText = 'flex:1 1 200px;font-size:12.5px;line-height:1.5;color:#1F2937;';
    info.innerHTML = `<div style="font-size:11px;font-weight:800;color:#9A3412;letter-spacing:0.06em;">SỐ TIỀN & VIETQR (HIỆN TRÊN ĐẦU)</div>
      <div style="font-size:18px;font-weight:800;color:#7A1638;margin:2px 0 4px;">${qrObj.displayAmount}</div>
      <div><strong>${qrObj.bankName}</strong> · STK: <strong>${qrObj.accountNumber}</strong></div>
      <div>${qrObj.accountHolder}</div>
      <div>Nội dung CK: <strong>${qrObj.memo}</strong> · Trạng thái: <strong>${qrObj.statusLabel || getTingeeStatusLabelUi(qrObj.status)}</strong></div>`;
    topPreview.append(svgWrap, info);
  }

  async function refreshQr({ callServer = false } = {}) {
    if (!enabled) {
      activePaymentQr = null;
      topPreview.innerHTML = '';
      topPreview.hidden = true;
      errEl.hidden = true;
      onChange?.(null);
      return null;
    }
    const maxAmt = Math.max(0, Math.round(Number(getMaxAmount()) || 0));
    const parsedVal = customAmount !== null ? Math.round(Number(customAmount) || 0) : maxAmt;
    if (parsedVal <= 0) {
      activePaymentQr = null;
      errEl.textContent = 'Số tiền tạo mã QR phải lớn hơn 0đ.';
      errEl.hidden = false;
      renderTopPreview(null);
      onChange?.(null);
      return null;
    }
    if (maxAmt > 0 && parsedVal > maxAmt) {
      activePaymentQr = null;
      errEl.textContent = `Số tiền QR (${formatVndDot(parsedVal)}) không được vượt quá số còn phải thu (${formatVndDot(maxAmt)}).`;
      errEl.hidden = false;
      renderTopPreview(null);
      onChange?.(null);
      return null;
    }
    errEl.hidden = true;
    const refCode = String(getReferenceCode() || '').trim().toUpperCase();
    let qrObj = null;
    if (callServer && typeof onCreateServerQr === 'function' && refCode) {
      try {
        genBtn.disabled = true;
        const srv = await onCreateServerQr({
          amount: parsedVal,
          refCode,
          maxPayableAmount: maxAmt,
          replaceIntentId: lastIntentId,
          touchpoint
        });
        if (!srv || !srv.ok || !srv.qrCode) {
          // M24.02 (L507): Report Tingee API error explicitly, NEVER silently fall back to static QR!
          activePaymentQr = null;
          errEl.textContent = srv?.message || 'Lỗi API Tingee — không hiển thị QR tĩnh thay thế.';
          errEl.hidden = false;
          renderTopPreview(null);
          onChange?.(null);
          return null;
        }
        lastIntentId = srv.paymentIntentId || lastIntentId;
        qrObj = {
          enabled: true,
          provider: 'TINGEE',
          paymentIntentId: srv.paymentIntentId || '',
          orderCode: srv.orderCode || '',
          quoteCode: srv.quoteCode || '',
          amount: Math.round(Number(srv.amount) || parsedVal),
          displayAmount: formatVndDot(srv.amount || parsedVal),
          memo: srv.memo || refCode,
          bankName: srv.companyAccount?.bankDisplayName || OFFICIAL_COMPANY_MB_ACCOUNT.bankName,
          bankBin: srv.companyAccount?.bankBin || OFFICIAL_COMPANY_MB_ACCOUNT.bankBin,
          accountNumber: srv.companyAccount?.accountNumber || OFFICIAL_COMPANY_MB_ACCOUNT.accountNumber,
          accountHolder: srv.companyAccount?.accountHolder || OFFICIAL_COMPANY_MB_ACCOUNT.accountHolder,
          qrCode: srv.qrCode,
          qrSvg: renderVietQrSvg(srv.qrCode, { sizePx: 140, quietModules: 4 }),
          qrCodeImage: srv.qrCodeImage || '',
          expiresAt: srv.expiresAt || '',
          status: srv.status || 'PENDING_PAYMENT',
          statusLabel: srv.statusLabel || getTingeeStatusLabelUi(srv.status),
          simulatedUat: srv.simulatedUat === true,
          deeplinks: srv.deeplinks || null
        };
      } catch (err) {
        activePaymentQr = null;
        errEl.textContent = err?.message || 'Lỗi kết nối máy chủ Tingee — không hiển thị QR tĩnh thay thế.';
        errEl.hidden = false;
        renderTopPreview(null);
        onChange?.(null);
        return null;
      } finally {
        genBtn.disabled = false;
      }
    } else if (typeof onCreateServerQr === 'function') {
      // [9.2] When server Tingee callback is wired, NEVER silently substitute a static QR on amount change
      activePaymentQr = null;
      renderTopPreview(null);
      onChange?.(null);
      return null;
    } else {
      qrObj = buildLocalQrSnapshot(parsedVal, refCode);
      if (qrObj) {
        qrObj.status = 'PENDING_PAYMENT';
        qrObj.statusLabel = getTingeeStatusLabelUi('PENDING_PAYMENT');
      }
    }
    activePaymentQr = qrObj;
    renderTopPreview(qrObj);
    onChange?.(qrObj);
    return qrObj;
  }

  const vndCtrl = bindVndMoneyInput(amtInp, {
    allowEmpty: false,
    errorEl: errEl,
    onValidChange: (val) => {
      customAmount = val;
      refreshQr({ callServer: false });
    }
  });

  chk.addEventListener('change', () => {
    enabled = Boolean(chk.checked);
    panel.hidden = !enabled;
    if (enabled && customAmount === null) {
      const defAmt = Math.max(0, Math.round(Number(getMaxAmount()) || 0));
      if (defAmt > 0) amtInp.value = formatVndDot(defAmt).replace(/đ$/i, '').trim();
    }
    refreshQr({ callServer: enabled && typeof onCreateServerQr === 'function' });
  });

  genBtn.addEventListener('click', () => {
    refreshQr({ callServer: true });
  });

  return {
    root: wrap,
    isEnabled: () => enabled,
    getPaymentQr: () => (enabled ? activePaymentQr : null),
    syncDefaults: () => {
      if (enabled && customAmount === null) {
        const defAmt = Math.max(0, Math.round(Number(getMaxAmount()) || 0));
        if (defAmt > 0) amtInp.value = formatVndDot(defAmt).replace(/đ$/i, '').trim();
        refreshQr({ callServer: false });
      }
    },
    destroy: () => {
      vndCtrl.destroy();
      wrap.remove();
    }
  };
}
