/**
 * Times Travel CTV v6.8.4 — OpsSuppliersView (src/views/ops/OpsSuppliersView.js)
 * Manages the 328+ Supplier Directory (Scheme C KS/XE/VE/MB/LT/KHAC), Pilot 3-Col Email Importer,
 * Mobile 1-Line Header + Overflow Menu + 3 KPI Badges, and Hotel Commit/LOCK 3-Tier Tracking.
 *  - 0 Emoji / 0 Dingbat / 0 external CDN, inline SVG icons only
 *  - Strictly follows OPS_UI_CONTRACT_VER
 */

import { OPS_UI_CONTRACT_VER } from '../../utils/OpsClient.js';
import { mountDateRangePicker } from '../../utils/DateRangePicker.js';
import {
  createOpsPageSizeState,
  renderOpsPageSizeBar,
  renderOpsLoadMoreButton
} from '../../utils/OpsPaginationBar.js';
import {
  canonicalizeSupplierEmailStatus,
  isAutoFillEligibleSupplierEmailStatus,
  sanitizeSupplierBookingToAndCc
} from '../../utils/OpsSupplierPicker.js';
import { renderOpsCommit2027View } from './OpsCommit2027View.js';

export const OPS_SUPPLIERS_CONTRACT_VER = OPS_UI_CONTRACT_VER;

const SERVICE_TYPES = Object.freeze([
  { value: 'hotel', label: 'Khách sạn / Resort / Villa (KS)' },
  { value: 'ticket', label: 'Vé tham quan (VE)' },
  { value: 'flight', label: 'Vé máy bay (VMB)' },
  { value: 'car', label: 'Hãng xe (XE)' },
  { value: 'restaurant', label: 'Nhà hàng (NH)' },
  { value: 'landtour', label: 'Tour / Landtour (TOUR)' },
  { value: 'cruise', label: 'Du thuyền (DT)' },
  { value: 'payment_partner', label: 'Đối tác thanh toán (TT)' },
  { value: 'voucher', label: 'Voucher' },
  { value: 'ticket_series', label: 'Series vé (VE)' },
  { value: 'tour_guide', label: 'Hướng dẫn viên' },
  { value: 'water', label: 'Nước' },
  { value: 'mc', label: 'MC' },
  { value: 'team_building', label: 'Team Building' },
  { value: 'gala_dinner', label: 'Gala Dinner' },
  { value: 'group_commission', label: 'Hoa hồng cho đoàn' },
  { value: 'surcharge', label: 'Phụ thu' },
  { value: 'other', label: 'Dịch vụ khác' }
]);

const SERVICE_TYPE_MAP = Object.freeze(
  SERVICE_TYPES.reduce((acc, item) => {
    acc[item.value] = item.label;
    return acc;
  }, {})
);

export const SUPPLIER_DESKTOP_COL_WIDTHS = Object.freeze([
  Object.freeze({ key: 'code', label: 'Mã NCC', width: '8%', colClass: 'tt-sup-col-code', thClass: 'tt-sup-th-code' }),
  Object.freeze({ key: 'name', label: 'Tên cơ sở / NCC', width: '28.5%', colClass: 'tt-sup-col-name', thClass: 'tt-sup-th-name' }),
  Object.freeze({ key: 'serviceType', label: 'Loại DV', width: '8%', colClass: 'tt-sup-col-svc', thClass: 'tt-sup-th-svc' }),
  Object.freeze({ key: 'priceSheet', label: 'Bảng giá', width: '14%', colClass: 'tt-sup-col-price', thClass: 'tt-sup-th-price' }),
  Object.freeze({ key: 'email', label: 'Email nhận booking', width: '20%', colClass: 'tt-sup-col-email', thClass: 'tt-sup-th-email' }),
  Object.freeze({ key: 'status', label: 'Trạng thái', width: '10%', colClass: 'tt-sup-col-status', thClass: 'tt-sup-th-status' }),
  Object.freeze({ key: 'actions', label: 'Thao tác', width: '11.5%', colClass: 'tt-sup-col-actions', thClass: 'tt-sup-th-actions' })
]);

export const SUPPLIER_DESKTOP_SERVICE_SHORT_LABELS = Object.freeze({
  hotel: 'Khách sạn',
  ticket: 'Vé vui chơi',
  flight: 'Vé MB',
  car: 'Xe',
  vehicle: 'Xe',
  transport: 'Xe',
  landtour: 'Tour',
  tour: 'Tour',
  restaurant: 'Nhà hàng',
  cruise: 'Du thuyền',
  payment_partner: 'Thanh toán'
});

export function getSupplierDesktopServiceShortLabel(serviceType) {
  const raw = String(serviceType || '').trim();
  const key = raw.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(SUPPLIER_DESKTOP_SERVICE_SHORT_LABELS, key)) {
    return SUPPLIER_DESKTOP_SERVICE_SHORT_LABELS[key];
  }
  if (/khách sạn|resort|villa/i.test(raw)) return 'Khách sạn';
  if (/vé tham quan|vé vui chơi/i.test(raw)) return 'Vé vui chơi';
  if (/vé máy bay/i.test(raw)) return 'Vé MB';
  if (/hãng xe|^xe$/i.test(raw)) return 'Xe';
  if (/landtour|^tour\b/i.test(raw)) return 'Tour';
  if (/nhà hàng/i.test(raw)) return 'Nhà hàng';
  if (/du thuyền/i.test(raw)) return 'Du thuyền';
  if (/đối tác thanh toán|thanh toán/i.test(raw)) return 'Thanh toán';
  return SERVICE_TYPE_MAP[key] || 'Khác';
}

function appendEmailWithAtBreak(doc, targetEl, emailText, suffixText = '') {
  const text = String(emailText || '');
  const atIdx = text.indexOf('@');
  if (atIdx > 0 && atIdx < text.length - 1) {
    targetEl.appendChild(doc.createTextNode(text.slice(0, atIdx + 1)));
    targetEl.appendChild(doc.createElement('wbr'));
    targetEl.appendChild(doc.createTextNode(`${text.slice(atIdx + 1)}${suffixText}`));
  } else {
    targetEl.appendChild(doc.createTextNode(`${text}${suffixText}`));
  }
}

const COMMIT_UNIT_LABELS = Object.freeze({
  room: 'Phòng',
  villa: 'Villa',
  voucher: 'Voucher'
});

const VERIFY_FILTERS = Object.freeze([
  { value: 'all', label: 'Tất cả trạng thái email' },
  { value: 'verified', label: 'Đã xác minh email' },
  { value: 'sales_approved', label: 'Chốt theo Sales' },
  { value: 'eligible', label: 'Đủ điều kiện tự điền (Xác minh + Sales)' },
  { value: 'no_email', label: 'Chưa có email' },
  { value: 'unverified', label: 'Có email · Chờ xác minh / Cần rà' }
]);

const SUPPLIER_EMAIL_STATUS_OPTIONS = Object.freeze([
  { value: 'Đã xác minh', label: 'Đã xác minh (tự động điền TO/CC)' },
  { value: 'Chốt theo Sales', label: 'Chốt theo Sales (tự động điền TO/CC)' },
  { value: 'Chờ xác minh', label: 'Chờ xác minh (không tự điền)' },
  { value: 'Cần rà email', label: 'Cần rà email (không tự điền)' },
  { value: 'Chỉ xin giá', label: 'Chỉ xin giá (không tự điền)' },
  { value: 'Chưa có email', label: 'Chưa có email' }
]);

const FUND_GROUP_KEYS = Object.freeze(['commit', 'voucher', 'top_account', 'quy_om']);
const PUBLIC_FUND_GROUP_KEYS = Object.freeze(['commit', 'voucher', 'top_account']);

const FUND_GROUP_OPTIONS = Object.freeze([
  { value: 'all', label: 'Tất cả' },
  { value: 'commit', label: 'Commit' },
  { value: 'voucher', label: 'Voucher' },
  { value: 'top_account', label: 'Top Account' },
  { value: 'quy_om', label: 'Quỹ Ôm' }
]);

const FUND_GROUP_LABELS = Object.freeze({
  commit: 'Commit',
  voucher: 'Voucher',
  top_account: 'Top Account',
  quy_om: 'Quỹ Ôm',
  commit_voucher: 'Commit/Voucher'
});

const NIGHT_PERIOD_OPTIONS = Object.freeze([
  { value: 'month', label: 'Tháng' },
  { value: 'quarter', label: 'Quý' },
  { value: 'all_year', label: 'Năm' },
  { value: 'custom', label: 'Khoảng tùy chọn' }
]);

const NIGHT_DATE_BASIS_OPTIONS = Object.freeze([
  { value: 'check_in', label: 'Check-in', fullLabel: 'Ngày nhận phòng (check-in)' },
  { value: 'check_out', label: 'Check-out', fullLabel: 'Ngày trả phòng (check-out)' },
  { value: 'booking_date', label: 'Ngày đặt', fullLabel: 'Ngày đặt booking' }
]);

export const SUPPLIER_PRICE_SHEET_STATUSES = Object.freeze({
  HAS_PRICE_SHEET: 'HAS_PRICE_SHEET',
  NOT_PRICED_YET: 'NOT_PRICED_YET',
  PRICED_UNLINKED: 'PRICED_UNLINKED',
  PRICE_EXPIRED: 'PRICE_EXPIRED',
  PRICE_SOURCE_UNKNOWN: 'PRICE_SOURCE_UNKNOWN',
  NO_PRICE_NEEDED: 'NO_PRICE_NEEDED'
});

export const SUPPLIER_PRICE_SHEET_LABELS = Object.freeze({
  HAS_PRICE_SHEET: 'Có bảng giá',
  NOT_PRICED_YET: 'Chưa làm giá',
  PRICED_UNLINKED: 'Đã có giá nhưng chưa ghép mã',
  PRICE_EXPIRED: 'Giá đã hết hạn',
  PRICE_SOURCE_UNKNOWN: 'Chưa xác định nguồn giá (Cần kiểm)',
  NO_PRICE_NEEDED: 'Không cần bảng giá'
});

const PRICE_SHEET_BADGE_CLASSES = Object.freeze({
  HAS_PRICE_SHEET: 'tt-price-badge is-has-price',
  NOT_PRICED_YET: 'tt-price-badge is-not-priced',
  PRICED_UNLINKED: 'tt-price-badge is-unlinked',
  PRICE_EXPIRED: 'tt-price-badge is-expired',
  PRICE_SOURCE_UNKNOWN: 'tt-price-badge is-unknown',
  NO_PRICE_NEEDED: 'tt-price-badge is-no-price'
});

const SHORT_CODE_TYPE_PREFIXES = Object.freeze({
  hotel: 'KS',
  car: 'XE',
  vehicle: 'XE',
  ticket: 'VE',
  flight: 'MB',
  landtour: 'LT',
  tour: 'LT',
  restaurant: 'KHAC',
  other: 'KHAC'
});

const SHORT_SUPPLIER_CODE_RE = /^(?:KS\d{3,}|VE\d{3,}|VMB\d{2,}|XE\d{2,}|NH\d{2,}|TOUR\d{3,}|DT\d{2,}|TT\d{2,}|MB\d{3,}|LT\d{3,}|KHAC\d{3,})$/;

const CANONICAL_SUPPLIER_CODE_RULES_V61133 = Object.freeze({
  hotel: Object.freeze({ prefix: 'KS', minDigits: 4, example: 'KS0001' }),
  ticket: Object.freeze({ prefix: 'VE', minDigits: 3, example: 'VE001' }),
  ticket_series: Object.freeze({ prefix: 'VE', minDigits: 3, example: 'VE001' }),
  flight: Object.freeze({ prefix: 'VMB', minDigits: 2, example: 'VMB01' }),
  car: Object.freeze({ prefix: 'XE', minDigits: 2, example: 'XE01' }),
  transport: Object.freeze({ prefix: 'XE', minDigits: 2, example: 'XE01' }),
  restaurant: Object.freeze({ prefix: 'NH', minDigits: 2, example: 'NH01' }),
  landtour: Object.freeze({ prefix: 'TOUR', minDigits: 3, example: 'TOUR001' }),
  tour: Object.freeze({ prefix: 'TOUR', minDigits: 3, example: 'TOUR001' }),
  cruise: Object.freeze({ prefix: 'DT', minDigits: 2, example: 'DT01' }),
  payment_partner: Object.freeze({ prefix: 'TT', minDigits: 2, example: 'TT01' })
});

export const SUPPLIER_4TAB_TARGETS = Object.freeze([
  { key: 'KS_TOAN_QUOC', tabName: 'KS TOÀN QUỐC', gid: '1901000001' },
  { key: 'COMMIT_VOUCHER_TOP_ACCOUNT', tabName: 'COMMIT - VOUCHER - TOP ACCOUNT', gid: '1901000002' },
  { key: 'EMAIL_NHA_CUNG_CAP', tabName: 'EMAIL NHÀ CUNG CẤP', gid: '2026122007' },
  { key: 'NCC_CHUA_CO_GIA', tabName: 'NCC CHƯA CÓ GIÁ', gid: '2026122206' }
]);

export const SUPPLIER_FUND_DEFAULT_UNVERIFIED_PROFILES = Object.freeze([
  Object.freeze({
    code: 'AG',
    supplierCode: 'AG',
    supplierName: 'Thế Giới Vé Rẻ',
    sheetTab: 'ĐỐI SOÁT AG',
    bankAccountVerificationStatus: 'PENDING_ACCOUNTANT_VERIFY',
    bankAccountNumber: '',
    bankName: '',
    autoTopupAllowed: false
  }),
  Object.freeze({
    code: 'KK',
    supplierCode: 'KK',
    supplierName: 'KKday Việt Nam',
    sheetTab: 'ĐỐI SOÁT KK',
    bankAccountVerificationStatus: 'PENDING_ACCOUNTANT_VERIFY',
    bankAccountNumber: '',
    bankName: '',
    autoTopupAllowed: false
  })
]);

export const AGKK_FUND_UI_CONSTANTS = Object.freeze({
  sheetId: '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc',
  suppliers: Object.freeze({
    AG: Object.freeze({
      code: 'AG',
      shortLabel: 'AG · Thế Giới Vé Rẻ',
      name: 'Thế Giới Vé Rẻ',
      tabName: 'ĐỐI SOÁT AG',
      gid: 2026122303
    }),
    KK: Object.freeze({
      code: 'KK',
      shortLabel: 'KK · KKday',
      name: 'KKday',
      tabName: 'ĐỐI SOÁT KK',
      gid: 2026122304
    })
  })
});

export function buildAgKkSheetUrlUi(supplierCode = 'AG', sheetId = AGKK_FUND_UI_CONSTANTS.sheetId) {
  const code = String(supplierCode || 'AG').trim().toUpperCase() === 'KK' ? 'KK' : 'AG';
  const meta = AGKK_FUND_UI_CONSTANTS.suppliers[code];
  const cleanId = String(sheetId || AGKK_FUND_UI_CONSTANTS.sheetId).trim() || AGKK_FUND_UI_CONSTANTS.sheetId;
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(cleanId)}/edit#gid=${meta.gid}`;
}

export function formatAgKkSignedVndUi(amountVnd, signedAmountVnd = null) {
  const signed = signedAmountVnd !== null && signedAmountVnd !== undefined
    ? Math.round(Number(signedAmountVnd) || 0)
    : Math.round(Number(amountVnd) || 0);
  const absDigits = String(Math.abs(signed)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  if (signed > 0) return `+${absDigits}đ`;
  if (signed < 0) return `−${absDigits}đ`;
  return '0đ';
}

export function formatAgKkPeriodLabelUi(period = '2027-01') {
  const m = /^(\d{4})-(\d{1,2})/.exec(String(period || '').trim());
  if (!m) return String(period || 'Tháng 1/2027');
  return `Tháng ${Number(m[2])}/${m[1]}`;
}

function formatAgKkShortDayMonth(isoDate = '') {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoDate || '').trim());
  if (!m) return String(isoDate || '').trim();
  return `${m[3]}/${m[2]}`;
}

const SUPPLIER_VOUCHER_HOLD_WARN_MS_UI = 4 * 60 * 60 * 1000;

function isCheckboxRbacSourceUi(src) {
  const s = String(src || '').trim().toLowerCase();
  return s === 'phan_quyen_75col_a_bw' || s === 'phan_quyen_76col_a_bx' || s === 'phan_quyen_78col_a_bz';
}

export function canAccessSupplierFundFinance(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'sales' || persona === 'ctv') return false;
  if (persona === 'accountant' || persona === 'founder') return true;
  if (!persona && isCheckboxRbacSourceUi(actor.rbacSource)) {
    return Boolean(
      actor.isSuperAdmin === true
      || actor.canManageSupplierFundDeposit === true
      || actor.canManageSupplierVouchers === true
      || actor.canManageCommitCatalog === true
      || actor.canManagePaymentUnc === true
      || actor.canApproveDisbursement === true
      || actor.canCreatePaymentVoucher === true
      || actor.canSeeActualPaid === true
    );
  }
  const role = String(actor.staffRole || actor.role || actor.opsRole || '').trim().toLowerCase();
  if (role === 'sales' || role === 'ctv') return false;
  if (
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || actor.isStrictAccountant === true
    || actor.isAccountant === true
    || actor.isManager === true
    || actor.canSeeActualPaid === true
    || ['super_admin', 'founder', 'director', 'agm', 'accountant', 'ops_accountant', 'manager', 'ops_manager', 'ke_toan', 'ketoan'].includes(role)
  ) {
    return true;
  }
  return false;
}

export function formatSupplierVoucherLabel(v = {}) {
  if (!v || typeof v !== 'object') return '';
  if (v.displayLabel) return String(v.displayLabel).trim();
  const code = String(v.voucherCode ?? v.code ?? '').trim();
  const name = String(v.supplierName || v.supplierTitle || '').trim();
  if (code && name) return `${code} (${name})`;
  return code || String(v.voucherKey || v.key || v.id || '');
}

export function canReviewCancelledSupplierVoucher(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isCtv === true) return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'sales' || persona === 'ctv') return false;
  if (
    actor.isPilotPersonaReadOnly === true
    || actor.isPersonaReadOnly === true
    || Boolean(persona)
  ) {
    return false;
  }
  const role = String(actor.staffRole || actor.role || actor.opsRole || '').trim().toLowerCase();
  if (role === 'sales' || role === 'ctv') return false;
  return Boolean(
    canManageSuppliers(actor)
    || canAccessSupplierFundFinance(actor)
    || actor.isProduct === true
    || actor.isAccountant === true
    || actor.isStrictAccountant === true
    || ['product', 'ops_product', 'product_manager', 'phong_san_pham', 'accountant', 'ops_accountant', 'accountant_general', 'ke_toan', 'ketoan'].includes(role)
  );
}

export function getSupplierVoucherStatusMeta(v = {}, nowMs = Date.now()) {
  const st = String(v?.status || 'AVAILABLE').trim().toUpperCase();
  if (st === 'AVAILABLE') return { status: 'AVAILABLE', label: 'Còn dùng', cls: 'st-confirmed', tone: 'green' };
  if (st === 'HELD_24H') {
    const expMs = Number(v?.holdExpiresAtMs) || (v?.holdExpiresAt ? Date.parse(String(v.holdExpiresAt)) : 0);
    const remaining = Number.isFinite(expMs) && expMs > 0 ? expMs - nowMs : Infinity;
    const isSoon = v?.isHoldExpiringSoon === true || (remaining > 0 && remaining <= SUPPLIER_VOUCHER_HOLD_WARN_MS_UI);
    return isSoon
      ? { status: 'HELD_24H', label: 'Sắp hết hạn giữ', cls: 'st-waiting_supplier', expiringSoon: true, tone: 'amber' }
      : { status: 'HELD_24H', label: 'Đang giữ', cls: 'st-waiting_supplier', expiringSoon: false, tone: 'amber' };
  }
  if (st === 'CANCELLED_PENDING_REFUND_REVIEW') {
    return {
      status: 'CANCELLED_PENDING_REFUND_REVIEW',
      label: 'Đơn đã hủy – Chờ kiểm tra hoàn kho',
      cls: 'st-waiting_supplier is-refund-review',
      tone: 'amber'
    };
  }
  if (st === 'ISSUED') return { status: 'ISSUED', label: 'Đã cấp', cls: 'st-confirmed', tone: 'green' };
  if (st === 'USED') return { status: 'USED', label: 'Đã dùng', cls: 'st-draft_unsent', tone: 'gray' };
  if (st === 'EXPIRED') return { status: 'EXPIRED', label: 'Hết hạn', cls: 'st-draft_unsent', tone: 'gray' };
  if (st === 'CANCELLED') return { status: 'CANCELLED', label: 'Đã hủy', cls: 'st-draft_unsent', tone: 'gray' };
  return { status: st, label: 'Đang xử lý', cls: 'st-draft_unsent', tone: 'gray' };
}

function formatFundVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}${String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

export function formatNullableFundVnd(amount) {
  if (amount === null || amount === undefined || amount === '') return '—';
  const n = Number(amount);
  if (!Number.isFinite(n)) return '—';
  return formatFundVnd(n);
}

export function translateCommitDepositStatusVi(rawStatus = '', { targetVnd = 0, paidVnd = 0 } = {}) {
  const st = String(rawStatus || '').trim().toUpperCase();
  const target = Number(targetVnd) || 0;
  const paid = Number(paidVnd) || 0;
  if (st === 'FULLY_FUNDED' || st === 'PAID_FULL' || (target > 0 && paid >= target && (!st || st === 'ACTIVE'))) {
    return { label: 'Đã đủ cọc', tone: 'green' };
  }
  if (st === 'PARTIAL_REFUND') return { label: 'Đã hoàn một phần', tone: 'amber' };
  if (st === 'OFFSET_BOOKING') return { label: 'Đã cấn trừ booking', tone: 'green' };
  if (st === 'NON_REFUNDABLE_FORFEITED') return { label: 'Không hoàn lại', tone: 'red' };
  if (st === 'SETTLED' || st === 'COMPLETED' || st === 'CLOSED') return { label: 'Đã tất toán', tone: 'gray' };
  if (target > 0 && paid < target) return { label: 'Còn phải cọc', tone: 'amber' };
  return { label: 'Đang hoạt động', tone: 'green' };
}

export function translateCommitModeVi(rawMode = '') {
  const m = String(rawMode || '').trim().toUpperCase();
  if (m === 'DIRECT_TO_SUPPLIER') return 'Chuyển thẳng NCC';
  return 'Qua TK công ty';
}

export function translateCommitTxKindVi(rawKind = '') {
  const k = String(rawKind || '').trim().toUpperCase();
  if (k === 'PARTIAL_REFUND') return 'Hoàn cọc một phần';
  if (k === 'REFUND' || k === 'FULL_REFUND') return 'Hoàn cọc';
  if (k === 'OFFSET_BOOKING') return 'Cấn trừ booking';
  if (k === 'NON_REFUNDABLE_FORFEITED') return 'Không hoàn lại';
  return 'Góp cọc';
}

function isCreditExpiringSoonUi(credit = {}, nowMs = Date.now()) {
  const rem = Number(credit?.remainingVnd ?? credit?.availableRemainingVnd ?? 0);
  if (rem <= 0) return false;
  if (credit?.isExpiringSoon === true) return true;
  const raw = String(credit?.expiresAt || '').trim();
  if (!raw) return false;
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) return false;
  const diffDays = (ms - nowMs) / 86400000;
  return diffDays <= 30;
}

export const SUPPLIER_CREDIT_SHEET_2027_ID_UI = '16EhguxB7H6duNHSt9_50t_wZXAKShW4Y7T5LCSupEtI';

export const SUPPLIER_CREDIT_TYPE_OPTIONS = Object.freeze([
  { value: 'overpayment_cancel', label: 'Trả thừa / Hủy booking' },
  { value: 'deposit_retention', label: 'Giữ cọc NCC' },
  { value: 'incentive', label: 'Thưởng doanh số (Incentive)' },
  { value: 'kickback', label: 'Chiết khấu / Kickback' }
]);

export const SUPPLIER_CREDIT_TYPE_LABELS = Object.freeze(
  SUPPLIER_CREDIT_TYPE_OPTIONS.reduce((acc, item) => {
    acc[item.value] = item.label;
    return acc;
  }, {})
);

export function resolveClientAccountingSubrole(actor = {}) {
  if (!actor || typeof actor !== 'object') return '';
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'accountant_tax') return 'accountant_tax';
  if (persona === 'accountant_payment') return 'accountant_payment';
  if (persona === 'accountant') return 'accountant_general';
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return '';

  // 76-col checkbox RBAC drives accounting subrole strictly from capability flags (0 staffId NV007 hardcode)
  if (!persona && isCheckboxRbacSourceUi(actor.rbacSource)) {
    const isGen = Boolean(
      actor.canCreateReceiptVoucher === true
      || actor.canCreatePaymentVoucher === true
      || actor.canCollectReconcile === true
      || actor.canManageSupplierFundDeposit === true
    );
    if (isGen) return 'accountant_general';
    if (actor.canManageVatInvoice === true && actor.canCreateEditOrder !== true) return 'accountant_tax';
    if (actor.canManagePaymentUnc === true) return 'accountant_payment';
    return '';
  }

  const explicit = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (explicit === 'accountant_general' || explicit === 'accountant_tax' || explicit === 'accountant_payment') {
    return explicit;
  }

  const role = String(actor.staffRole || actor.role || actor.opsRole || '').trim().toLowerCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (
    actor.isTaxAccountant === true
    || role === 'accountant_tax'
    || role === 'ops_vat_only'
    || perms.ops_vat_only === true
    || perms.col_BK === true
  ) {
    return 'accountant_tax';
  }
  if (
    actor.isPaymentAccountant === true
    || actor.canManagePaymentUnc === true
    || role === 'accountant_payment'
    || role === 'ops_payment_only'
    || perms.ops_payment_only === true
    || perms.col_BL === true
  ) {
    return 'accountant_payment';
  }
  if (
    actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || actor.isAccountant === true
    || role === 'accountant_general'
    || role === 'ops_accountant'
    || role === 'accountant'
    || perms.ops_finance === true
  ) {
    return 'accountant_general';
  }
  return '';
}

export function canAccessSupplierCreditUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isCtv === true) return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (!persona && isCheckboxRbacSourceUi(actor.rbacSource)) {
    return Boolean(
      actor.isSuperAdmin === true
      || actor.canManageSupplierCreditOffset === true
      || actor.canManagePaymentUnc === true
      || actor.canManageSupplierFundDeposit === true
      || actor.canApproveDisbursement === true
    );
  }
  const subrole = resolveClientAccountingSubrole(actor);
  if (subrole === 'accountant_tax') return false;
  if (subrole === 'accountant_general' || subrole === 'accountant_payment') return true;
  if (persona === 'sales' || persona === 'ctv' || persona === 'accountant_tax') return false;
  if (persona === 'founder' || persona === 'accountant' || persona === 'accountant_payment') return true;
  const role = String(actor.staffRole || actor.role || actor.opsRole || '').trim().toLowerCase();
  if (role === 'sales' || role === 'ctv') return false;
  return Boolean(
    actor.isSuperAdmin === true
    || actor.isFounderViewer === true
    || actor.isFounder === true
    || actor.isManager === true
    || ['super_admin', 'founder', 'director', 'agm', 'manager', 'ops_manager'].includes(role)
  );
}

export function canProposeSupplierCreditOffsetUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const isRo = Boolean(
    actor.isPilotPersonaReadOnly === true
    || actor.isPersonaReadOnly === true
    || Boolean(actor.pilotPersonaActive)
  );
  if (isRo) return false;
  if (isCheckboxRbacSourceUi(actor.rbacSource)) {
    return Boolean(
      actor.isSuperAdmin === true
      || actor.canManageSupplierCreditOffset === true
      || actor.canManagePaymentUnc === true
    );
  }
  const subrole = resolveClientAccountingSubrole(actor);
  if (subrole === 'accountant_tax') return false;
  if (actor.isSuperAdmin === true) return true;
  return subrole === 'accountant_general' || subrole === 'accountant_payment';
}

export function canApproveSupplierCreditOffsetUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const isRo = Boolean(
    actor.isPilotPersonaReadOnly === true
    || actor.isPersonaReadOnly === true
    || Boolean(actor.pilotPersonaActive)
  );
  if (isRo) return false;
  if (isCheckboxRbacSourceUi(actor.rbacSource)) {
    return Boolean(
      actor.isSuperAdmin === true
      || actor.canApproveDisbursement === true
      || actor.canCreatePaymentVoucher === true
    );
  }
  const subrole = resolveClientAccountingSubrole(actor);
  if (subrole === 'accountant_tax' || subrole === 'accountant_payment') return false;
  if (actor.isSuperAdmin === true) return true;
  return subrole === 'accountant_general';
}

export function buildLocalSupplierPrefixAudit(list = []) {
  const items = Array.isArray(list) ? list : [];
  const byPrefix = new Map();
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const code = String(raw.shortSupplierCode || raw.supplierCode || raw.code || '').trim().toUpperCase();
    if (!code) continue;
    const m = /^([A-Z]+)(?:-)?(\d+)$/.exec(code);
    const prefix = m ? m[1] : 'KHAC';
    const isNoDash = Boolean(m && !code.includes('-'));
    if (!byPrefix.has(prefix)) {
      byPrefix.set(prefix, { prefix, count: 0, noDashCount: 0, sampleCodes: [], sampleNames: [] });
    }
    const bucket = byPrefix.get(prefix);
    bucket.count += 1;
    if (isNoDash) bucket.noDashCount += 1;
    if (bucket.sampleCodes.length < 5) {
      bucket.sampleCodes.push(code);
      bucket.sampleNames.push(String(raw.name || raw.supplierName || '').trim() || code);
    }
  }
  const prefixes = Array.from(byPrefix.values()).sort((a, b) => b.count - a.count || a.prefix.localeCompare(b.prefix));
  const summaryLines = [
    `Đối chiếu tiền tố Mã NCC (${items.length} cơ sở — giữ nguyên mã không gạch ngang như KS001 & toàn bộ mã đang chạy Live, không tự đánh số lại):`,
    ...prefixes.map((p) => `- ${p.prefix}: ${p.count} mã (${p.noDashCount} không gạch ngang) · Mẫu: ${p.sampleCodes.join(', ')}`)
  ];
  return {
    totalSuppliers: items.length,
    preserveNoDashCodes: true,
    prefixes,
    summaryText: summaryLines.join('\n')
  };
}

function isSafePriceSheetUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  return /^https?:\/\//i.test(s) || s.startsWith('/') || s.startsWith('./') || s.startsWith('#');
}

export function getDisplaySupplierCode(sup = {}) {
  const shortRaw = String(sup?.shortSupplierCode || '').trim().toUpperCase().replace(/[\s-]+/g, '');
  if (SHORT_SUPPLIER_CODE_RE.test(shortRaw)) return shortRaw;
  const codeRaw = String(sup?.supplierCode || sup?.code || '').trim().toUpperCase();
  if (codeRaw) return codeRaw;
  return '—';
}

export function resolveClientPriceSheetStatus(raw = {}) {
  const sup = raw && typeof raw === 'object' ? raw : {};
  const rawLink = String(sup.priceSheetUrl || sup.sheetUrl || '').trim();
  const link = isSafePriceSheetUrl(rawLink) ? rawLink : '';
  const statusRaw = String(sup.priceSheetStatus || '').trim().toUpperCase();
  const hasFac = Boolean(String(sup.facilityId || sup.catalogHotelId || sup.hotelId || '').trim());

  let status = '';
  if (sup.noPriceNeeded === true || statusRaw === SUPPLIER_PRICE_SHEET_STATUSES.NO_PRICE_NEEDED) {
    status = SUPPLIER_PRICE_SHEET_STATUSES.NO_PRICE_NEEDED;
  } else if (Object.prototype.hasOwnProperty.call(SUPPLIER_PRICE_SHEET_STATUSES, statusRaw)) {
    status = statusRaw;
  } else if (sup.hasPriceSheet === true || (link && hasFac)) {
    status = SUPPLIER_PRICE_SHEET_STATUSES.HAS_PRICE_SHEET;
  } else if (sup.hasUnlinkedPriceSheet === true || (link && !hasFac)) {
    status = SUPPLIER_PRICE_SHEET_STATUSES.PRICED_UNLINKED;
  } else {
    status = SUPPLIER_PRICE_SHEET_STATUSES.NOT_PRICED_YET;
  }

  return {
    status,
    label: SUPPLIER_PRICE_SHEET_LABELS[status] || SUPPLIER_PRICE_SHEET_LABELS.NOT_PRICED_YET,
    cls: PRICE_SHEET_BADGE_CLASSES[status] || PRICE_SHEET_BADGE_CLASSES.NOT_PRICED_YET,
    needsCheck: status === SUPPLIER_PRICE_SHEET_STATUSES.PRICED_UNLINKED
      || status === SUPPLIER_PRICE_SHEET_STATUSES.PRICE_EXPIRED
      || status === SUPPLIER_PRICE_SHEET_STATUSES.PRICE_SOURCE_UNKNOWN,
    link: status === SUPPLIER_PRICE_SHEET_STATUSES.NO_PRICE_NEEDED ? '' : link
  };
}

export function buildClientSupplierCodeMappingPreview(list = []) {
  const items = Array.isArray(list) ? list : [];
  const nextSeqByPrefix = new Map();
  const seenFacility = new Map();
  const rows = [];

  for (const s of items) {
    const cleanShort = String(s?.shortSupplierCode || s?.supplierCode || '').trim().toUpperCase().replace(/[\s-]+/g, '');
    if (SHORT_SUPPLIER_CODE_RE.test(cleanShort)) {
      const m = /^([A-Z]+)(\d+)$/.exec(cleanShort);
      if (m) {
        nextSeqByPrefix.set(m[1], Math.max(nextSeqByPrefix.get(m[1]) || 0, Number(m[2])));
      }
    }
  }

  for (const s of items) {
    if (!s || typeof s !== 'object') continue;
    const facId = String(s.facilityId || s.hotelId || '').trim();
    const legacyCode = String(s.legacySupplierCode || s.supplierCode || '').trim().toUpperCase();
    const existingRaw = String(s.shortSupplierCode || s.supplierCode || '').trim().toUpperCase().replace(/[\s-]+/g, '');
    const existingShort = SHORT_SUPPLIER_CODE_RE.test(existingRaw) ? existingRaw : '';
    const svcKey = String(s.serviceType || 'other').toLowerCase();
    const canonRule = CANONICAL_SUPPLIER_CODE_RULES_V61133[svcKey] || null;
    const prefix = canonRule ? canonRule.prefix : (SHORT_CODE_TYPE_PREFIXES[svcKey] || 'KHAC');
    const minDigits = canonRule ? canonRule.minDigits : 3;
    let proposedShortCode = existingShort;
    let status = existingShort ? 'ALREADY_MAPPED' : 'READY_TO_ASSIGN';
    if (!proposedShortCode) {
      let next = (nextSeqByPrefix.get(prefix) || 0) + 1;
      let cand = `${prefix}${String(next).padStart(minDigits, '0')}`;
      if (/^KS9\d{3}$/i.test(cand)) {
        next = 10000;
        cand = `${prefix}${String(next).padStart(minDigits, '0')}`;
      }
      nextSeqByPrefix.set(prefix, next);
      proposedShortCode = cand;
    }
    if (!facId) {
      status = 'MISSING_FACILITY';
    } else if (seenFacility.has(facId)) {
      status = 'DUPLICATE_FACILITY';
    } else {
      seenFacility.set(facId, proposedShortCode);
    }
    rows.push({
      supplierId: String(s.id || s.supplierCode || ''),
      supplierName: String(s.name || s.supplierName || '').trim(),
      facilityId: facId,
      legacyCode,
      proposedShortCode,
      status
    });
  }

  return {
    total: rows.length,
    duplicateCount: rows.filter((r) => r.status === 'DUPLICATE_FACILITY').length,
    missingFacilityCount: rows.filter((r) => r.status === 'MISSING_FACILITY').length,
    columnATouched: false,
    rows
  };
}

function parseIsoUtcMs(raw) {
  const s = String(raw || '').trim().slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return dt.getTime();
}

/**
 * Pure cross-period stay-night splitter matching functions/_lib/opsSchema.js splitSupplierOrderNightsByPeriod.
 * Counts each actual stayed night (checkIn <= night < checkOut); checkout night is NEVER counted.
 */
export function splitClientOrderNightsByPeriod(items = [], periodStartIso = '', periodEndIso = '') {
  const startMs = parseIsoUtcMs(periodStartIso);
  const endMs = parseIsoUtcMs(periodEndIso);
  if (startMs === null || endMs === null || endMs < startMs) {
    return { totalNightsInPeriod: 0, orderIds: [], perItem: [] };
  }
  const orderSet = new Set();
  const perItem = [];
  let totalNightsInPeriod = 0;

  for (const it of (Array.isArray(items) ? items : [])) {
    if (!it || it.isDeleted === true || it.status === 'cancelled' || it.itemStatus === 'cancelled' || it.orderStatus === 'cancelled') {
      continue;
    }
    const ciMs = parseIsoUtcMs(it.checkIn);
    const coMs = parseIsoUtcMs(it.checkOut);
    if (ciMs === null || coMs === null || coMs <= ciMs) continue;
    const rooms = Math.max(1, Math.floor(Number(it.rooms ?? it.qty ?? 1) || 1));
    let nightsIn = 0;
    let cursor = ciMs;
    let guard = 0;
    while (cursor < coMs && guard < 366) {
      if (cursor >= startMs && cursor <= endMs) nightsIn += 1;
      cursor += 86400000;
      guard += 1;
    }
    if (nightsIn > 0) {
      const roomNights = nightsIn * rooms;
      totalNightsInPeriod += roomNights;
      if (it.orderCode) orderSet.add(String(it.orderCode));
      perItem.push({
        orderCode: String(it.orderCode || ''),
        nightsInPeriod: nightsIn,
        roomNightsInPeriod: roomNights
      });
    }
  }
  return { totalNightsInPeriod, orderIds: Array.from(orderSet), perItem };
}

/**
 * Strictly strips NET prices, payment/bank info, and sensitive guest PII from supplier order previews.
 */
export function sanitizeSupplierOrderPreview(raw = {}) {
  const rooms = Math.max(0, Math.floor(Number(raw?.rooms ?? raw?.qty ?? 0) || 0));
  const checkIn = normalizeIsoDateClient(raw?.checkIn);
  const checkOut = normalizeIsoDateClient(raw?.checkOut);
  const nights = Math.max(0, Math.floor(Number(raw?.nights) || diffIsoNightsClient(checkIn, checkOut) || 0));
  const roomNights = Math.max(0, Math.round(Number(raw?.roomNights) || (rooms * nights) || 0));
  const supplierCodeRef = String(raw?.supplierCodeRef || '').trim().toUpperCase();
  const hasCode = Boolean(raw?.hasCode === true || supplierCodeRef);
  return {
    itemId: String(raw?.itemId || ''),
    orderCode: String(raw?.orderCode || ''),
    roomName: String(raw?.roomName || ''),
    checkIn,
    checkOut,
    bookingDate: normalizeIsoDateClient(raw?.bookingDate),
    rooms,
    nights,
    roomNights,
    supplierCodeRef,
    hasCode,
    status: String(raw?.status || ''),
    isLock: Boolean(raw?.isLock)
  };
}

export function computeClientFundPeriodSummary(boardData = {}, sup = {}, period = {}) {
  const contract = boardData?.contract && typeof boardData.contract === 'object' ? boardData.contract : {};
  const rec = boardData?.reconciliation && typeof boardData.reconciliation === 'object' ? boardData.reconciliation : {};
  const nightOrders = Array.isArray(boardData?.nightTrackingOrders) ? boardData.nightTrackingOrders : [];
  const lockBatches = Array.isArray(contract.lockBatches) ? contract.lockBatches : [];
  const activeLocks = lockBatches.filter((b) => b && b.status !== 'cancelled' && b.status !== 'released');

  const hasContractFlag = rec.hasCommitContract === true || contract.hasCommitContract === true;
  const rawQuota = contract.totalCommitQuota ?? rec.totalCommitQuota;
  const parsedQuota = rawQuota === null || rawQuota === undefined || rawQuota === '' ? null : Number(rawQuota);
  const hasValidQuota = Number.isFinite(parsedQuota) && parsedQuota > 0;
  const hasFundConfig = hasContractFlag || activeLocks.length > 0 || sup?.hasCommit === true || sup?.hasVoucher === true || sup?.hasQuyOm === true;

  if (!hasFundConfig) {
    return {
      fundState: 'hidden',
      hasFundBlock: false,
      showTopAccountVolumeOnly: sup?.hasTopAccount === true,
      topAccountSoldNights: Number(rec.actualSoldNights || 0),
      periodStart: '',
      periodEnd: '',
      periodLabel: '',
      soldNights: Number(rec.actualSoldNights || 0),
      holdingNights: 0,
      quota: null,
      remainingNights: null,
      remainingLabel: '',
      pools: []
    };
  }

  const now = new Date();
  const curYear = now.getFullYear();
  const curQuarter = Math.ceil((now.getMonth() + 1) / 3);
  const mode = ['contract', 'quarter', 'month', 'year'].includes(period?.mode) ? period.mode : 'contract';
  const pad2 = (n) => String(n).padStart(2, '0');
  const lastDay = (y, m) => new Date(Date.UTC(Number(y), Number(m), 0)).getUTCDate();
  const roman = ['', 'I', 'II', 'III', 'IV'];

  let periodStart = '';
  let periodEnd = '';
  let periodLabel = 'Kỳ hiệu lực hiện tại';

  if (mode === 'contract') {
    const vf = normalizeIsoDateClient(contract.validFrom);
    const vt = normalizeIsoDateClient(contract.validTo);
    if (vf && vt) {
      periodStart = vf;
      periodEnd = vt;
      periodLabel = `Kỳ hiệu lực (${formatShortDateVi(vf)} – ${formatShortDateVi(vt)})`;
    } else {
      periodLabel = 'Toàn kỳ hiệu lực hiện tại';
    }
  } else if (mode === 'quarter') {
    const y = /^\d{4}$/.test(String(period?.year || '')) ? String(period.year) : String(curYear);
    const q = Math.min(4, Math.max(1, Math.floor(Number(period?.quarter) || curQuarter)));
    const sM = (q - 1) * 3 + 1;
    const eM = sM + 2;
    periodStart = `${y}-${pad2(sM)}-01`;
    periodEnd = `${y}-${pad2(eM)}-${pad2(lastDay(y, eM))}`;
    periodLabel = `Quý ${roman[q]}/${y} (${formatShortDateVi(periodStart)} – ${formatShortDateVi(periodEnd)})`;
  } else if (mode === 'month') {
    const y = /^\d{4}$/.test(String(period?.year || '')) ? String(period.year) : String(curYear);
    const m = Math.min(12, Math.max(1, Math.floor(Number(period?.month) || (now.getMonth() + 1))));
    periodStart = `${y}-${pad2(m)}-01`;
    periodEnd = `${y}-${pad2(m)}-${pad2(lastDay(y, m))}`;
    periodLabel = `Tháng ${pad2(m)}/${y}`;
  } else if (mode === 'year') {
    const y = /^\d{4}$/.test(String(period?.year || '')) ? String(period.year) : String(curYear);
    periodStart = `${y}-01-01`;
    periodEnd = `${y}-12-31`;
    periodLabel = `Năm ${y}`;
  }

  const confirmedOrders = nightOrders.filter((o) => o && (o.hasCode === true || String(o.supplierCodeRef || '').trim()));
  let soldNights = 0;
  let soldFromLockNights = 0;
  let lockReservedNights = 0;
  let holdingNights = 0;

  if (periodStart && periodEnd) {
    soldNights = splitClientOrderNightsByPeriod(confirmedOrders, periodStart, periodEnd).totalNightsInPeriod;
    soldFromLockNights = splitClientOrderNightsByPeriod(confirmedOrders.filter((o) => o.isLock === true), periodStart, periodEnd).totalNightsInPeriod;
    lockReservedNights = splitClientOrderNightsByPeriod(activeLocks, periodStart, periodEnd).totalNightsInPeriod;
    holdingNights = Math.max(0, lockReservedNights - soldFromLockNights);
  } else {
    soldNights = Number(rec.actualSoldNights ?? splitClientOrderNightsByPeriod(confirmedOrders, '2000-01-01', '2099-12-31').totalNightsInPeriod);
    soldFromLockNights = Number(rec.soldFromLockNights || 0);
    lockReservedNights = Number(rec.lockReservedNights || 0);
    holdingNights = Number(rec.lockUnsoldNights ?? Math.max(0, lockReservedNights - soldFromLockNights));
  }

  const hasTarget = hasValidQuota && contract.quotaStatus !== 'no_target';
  const commitDeducted = soldNights + holdingNights;
  const remainingNights = hasTarget
    ? (mode === 'contract' && !periodStart && Number.isFinite(Number(rec.remainingCommitNights))
      ? Number(rec.remainingCommitNights)
      : Math.max(0, parsedQuota - commitDeducted))
    : null;

  const pools = [];
  if (hasContractFlag || sup?.hasCommit === true || sup?.hasVoucher === true) {
    pools.push({
      key: 'commit',
      label: sup?.hasVoucher && !sup?.hasCommit ? 'Quỹ Voucher' : 'Quỹ Commit',
      sold: Math.max(0, soldNights - soldFromLockNights),
      holding: 0,
      quota: hasTarget ? parsedQuota : null,
      remaining: hasTarget ? remainingNights : null,
      remainingLabel: hasTarget ? `${remainingNights} đêm` : 'Chưa có chỉ tiêu'
    });
  }
  if (activeLocks.length > 0 || sup?.hasQuyOm === true) {
    pools.push({
      key: 'lock',
      label: 'Quỹ LOCK / Quỹ Ôm',
      sold: soldFromLockNights,
      holding: holdingNights,
      quota: lockReservedNights > 0 ? lockReservedNights : null,
      remaining: lockReservedNights > 0 ? holdingNights : null,
      remainingLabel: lockReservedNights > 0 ? `${holdingNights} đêm` : 'Chưa có chỉ tiêu'
    });
  }

  return {
    fundState: hasTarget ? 'active' : 'no_target',
    hasFundBlock: true,
    showTopAccountVolumeOnly: false,
    topAccountSoldNights: soldNights,
    periodStart,
    periodEnd,
    periodLabel,
    soldNights,
    holdingNights,
    quota: hasTarget ? parsedQuota : null,
    remainingNights,
    remainingLabel: hasTarget ? `${remainingNights} đêm` : 'Chưa có chỉ tiêu',
    pools
  };
}

const STRICT_CLIENT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function parseClientCcList(rawCc, primaryTo = '') {
  const toNorm = String(primaryTo || '').trim().toLowerCase();
  const parts = Array.isArray(rawCc)
    ? rawCc.flatMap((v) => String(v ?? '').split(/[,;\r\n]+/))
    : String(rawCc ?? '').split(/[,;\r\n]+/);
  const ccList = [];
  const invalid = [];
  const seen = new Set();
  for (const part of parts) {
    const clean = String(part || '').trim().toLowerCase();
    if (!clean) continue;
    if (!STRICT_CLIENT_EMAIL_RE.test(clean)) {
      invalid.push(clean);
      continue;
    }
    if ((toNorm && clean === toNorm) || seen.has(clean)) continue;
    seen.add(clean);
    ccList.push(clean);
  }
  return { ccList, invalid };
}

function normalizeIsoDateClient(raw) {
  const s = String(raw || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function diffIsoNightsClient(checkIn, checkOut) {
  const a = normalizeIsoDateClient(checkIn);
  const b = normalizeIsoDateClient(checkOut);
  if (!a || !b) return 0;
  const msA = Date.UTC(Number(a.slice(0, 4)), Number(a.slice(5, 7)) - 1, Number(a.slice(8, 10)));
  const msB = Date.UTC(Number(b.slice(0, 4)), Number(b.slice(5, 7)) - 1, Number(b.slice(8, 10)));
  return msB > msA ? Math.round((msB - msA) / 86400000) : 0;
}

/**
 * Pure 100% client-side night tracking aggregator (#6 — 0 Firestore reads per filter change).
 * Strictly isolates orders missing the selected dateBasis into `missingDateOrders`
 * and NEVER modifies the Commit/LOCK stay-night ledger (`reconciliation`).
 */
export function computeClientNightStats(orders = [], opts = {}) {
  const rawBasis = String(opts.dateBasis || 'check_in').trim().toLowerCase();
  const dateBasis = ['check_in', 'check_out', 'booking_date'].includes(rawBasis) ? rawBasis : 'check_in';
  const rawPeriod = String(opts.periodMode || 'all_year').trim().toLowerCase();
  const periodMode = ['all_year', 'month', 'quarter', 'custom'].includes(rawPeriod) ? rawPeriod : 'all_year';
  const customFrom = normalizeIsoDateClient(opts.fromDate);
  const customTo = normalizeIsoDateClient(opts.toDate);

  const yearStr = /^\d{4}$/.test(String(opts.year || '').trim()) ? String(opts.year).trim() : '';
  const rawMonthStr = String(opts.month || '').trim();
  let effectiveYear = yearStr;
  let monthNum = 0;
  if (/^\d{4}-\d{2}$/.test(rawMonthStr)) {
    effectiveYear = rawMonthStr.slice(0, 4);
    monthNum = Number(rawMonthStr.slice(5, 7));
  } else {
    monthNum = Math.floor(Number(opts.month) || 0);
  }
  const quarterNum = Math.floor(Number(opts.quarter) || 0);

  const pad2 = (n) => String(n).padStart(2, '0');
  const lastDay = (y, m) => new Date(Date.UTC(Number(y), Number(m), 0)).getUTCDate();
  const roman = ['', 'I', 'II', 'III', 'IV'];

  let periodStart = '';
  let periodEnd = '';
  let periodLabel = 'Tất cả năm';
  let periodBoundsLabel = 'Tất cả thời gian';

  if (periodMode === 'custom') {
    const start = customFrom || customTo;
    const end = customTo || customFrom;
    if (start && end) {
      periodStart = start <= end ? start : end;
      periodEnd = start <= end ? end : start;
      periodLabel = periodStart === periodEnd
        ? formatShortDateVi(periodStart)
        : `${formatShortDateVi(periodStart)} – ${formatShortDateVi(periodEnd)}`;
      periodBoundsLabel = `Khoảng tùy chọn = ${periodLabel}`;
    } else {
      periodLabel = 'Khoảng tùy chọn';
      periodBoundsLabel = 'Khoảng tùy chọn (chưa chọn ngày)';
    }
  } else if (periodMode === 'month' && effectiveYear && monthNum >= 1 && monthNum <= 12) {
    const mm = pad2(monthNum);
    const ddEnd = pad2(lastDay(effectiveYear, monthNum));
    periodStart = `${effectiveYear}-${mm}-01`;
    periodEnd = `${effectiveYear}-${mm}-${ddEnd}`;
    periodLabel = `Tháng ${mm}/${effectiveYear}`;
    periodBoundsLabel = `Tháng ${mm}/${effectiveYear} = 01/${mm}–${ddEnd}/${mm}/${effectiveYear}`;
  } else if (periodMode === 'quarter' && effectiveYear && quarterNum >= 1 && quarterNum <= 4) {
    const startM = (quarterNum - 1) * 3 + 1;
    const endM = startM + 2;
    const sMm = pad2(startM);
    const eMm = pad2(endM);
    const eDd = pad2(lastDay(effectiveYear, endM));
    periodStart = `${effectiveYear}-${sMm}-01`;
    periodEnd = `${effectiveYear}-${eMm}-${eDd}`;
    periodLabel = `Quý ${roman[quarterNum]}/${effectiveYear}`;
    periodBoundsLabel = `Quý ${roman[quarterNum]}/${effectiveYear} = 01/${sMm}–${eDd}/${eMm}/${effectiveYear}`;
  } else if (effectiveYear) {
    periodStart = `${effectiveYear}-01-01`;
    periodEnd = `${effectiveYear}-12-31`;
    periodLabel = `Năm ${effectiveYear}`;
    periodBoundsLabel = `Năm ${effectiveYear} = 01/01–31/12/${effectiveYear}`;
  }

  const matchedOrders = [];
  const missingDateOrders = [];
  const byMonth = {};
  const confirmedSet = new Set();
  const pendingSet = new Set();
  const seenItemKeys = new Set();
  let confirmedCodeNights = 0;
  let pendingNights = 0;
  let missingDateNights = 0;

  const ensureBucket = (ym) => {
    if (!byMonth[ym]) {
      byMonth[ym] = {
        ym,
        confirmedOrdersCount: 0,
        pendingOrdersCount: 0,
        confirmedCodeNights: 0,
        pendingNights: 0,
        _cSet: new Set(),
        _pSet: new Set(),
        orders: []
      };
    }
    return byMonth[ym];
  };

  for (const raw of (Array.isArray(orders) ? orders : [])) {
    if (!raw || typeof raw !== 'object') continue;
    if (raw.isDeleted === true || raw.status === 'cancelled' || raw.orderStatus === 'cancelled') continue;
    const iKey = String(raw.itemId || raw.orderCode || '');
    if (iKey && seenItemKeys.has(iKey)) continue;
    if (iKey) seenItemKeys.add(iKey);

    const rooms = Math.max(0, Math.floor(Number(raw.rooms) || 0));
    const nights = Math.max(0, Math.floor(Number(raw.nights) || diffIsoNightsClient(raw.checkIn, raw.checkOut) || 0));
    const roomNights = Math.max(0, Math.round(Number(raw.roomNights) || (rooms * nights) || 0));
    const hasCode = Boolean(raw.hasCode === true || String(raw.supplierCodeRef || '').trim());

    let basisDate = '';
    if (dateBasis === 'check_in') basisDate = normalizeIsoDateClient(raw.checkIn);
    else if (dateBasis === 'check_out') basisDate = normalizeIsoDateClient(raw.checkOut);
    else if (dateBasis === 'booking_date') basisDate = normalizeIsoDateClient(raw.bookingDate);

    const entry = {
      itemId: String(raw.itemId || ''),
      orderCode: String(raw.orderCode || ''),
      guestRepName: String(raw.guestRepName || ''),
      roomName: String(raw.roomName || ''),
      checkIn: normalizeIsoDateClient(raw.checkIn),
      checkOut: normalizeIsoDateClient(raw.checkOut),
      bookingDate: normalizeIsoDateClient(raw.bookingDate),
      basisDate,
      rooms,
      nights,
      roomNights,
      supplierCodeRef: String(raw.supplierCodeRef || '').trim().toUpperCase(),
      hasCode,
      status: String(raw.status || ''),
      isLock: Boolean(raw.isLock)
    };

    if (!basisDate) {
      missingDateOrders.push(entry);
      missingDateNights += roomNights;
      continue;
    }
    if (periodStart && basisDate < periodStart) continue;
    if (periodEnd && basisDate > periodEnd) continue;

    matchedOrders.push(entry);
    const ordKey = entry.orderCode || entry.itemId || `row_${matchedOrders.length}`;
    const ym = basisDate.slice(0, 7);
    const bucket = ensureBucket(ym);
    bucket.orders.push(entry);
    if (hasCode) {
      confirmedSet.add(ordKey);
      confirmedCodeNights += roomNights;
      bucket._cSet.add(ordKey);
      bucket.confirmedCodeNights += roomNights;
    } else {
      pendingSet.add(ordKey);
      pendingNights += roomNights;
      bucket._pSet.add(ordKey);
      bucket.pendingNights += roomNights;
    }
  }

  const cleanByMonth = {};
  const months = Object.keys(byMonth).sort();
  for (const ym of months) {
    const b = byMonth[ym];
    cleanByMonth[ym] = {
      ym,
      confirmedOrdersCount: b._cSet.size,
      pendingOrdersCount: b._pSet.size,
      confirmedCodeNights: b.confirmedCodeNights,
      pendingNights: b.pendingNights,
      orders: b.orders
    };
  }

  return {
    periodMode,
    dateBasis,
    year: effectiveYear,
    month: monthNum >= 1 && monthNum <= 12 ? monthNum : 0,
    quarter: quarterNum >= 1 && quarterNum <= 4 ? quarterNum : 0,
    periodStart,
    periodEnd,
    periodLabel,
    periodBoundsLabel,
    confirmedOrdersCount: confirmedSet.size,
    pendingOrdersCount: pendingSet.size,
    confirmedCodeNights,
    pendingNights,
    missingDateOrdersCount: missingDateOrders.length,
    missingDateNights,
    months,
    byMonth: cleanByMonth,
    matchedOrders,
    missingDateOrders
  };
}

const SEED_CHUNK_SIZE = 100;
const SUPPLIERS_6GRID_INLINE_STYLE_ID = 'ops-suppliers-6grid-v695';

export const SUPPLIER_PAGE_SIZE_OPTIONS = Object.freeze([
  { value: '10', label: '10 dòng' },
  { value: '50', label: '50 dòng' },
  { value: 'all', label: 'Tất cả' }
]);

export function getDefaultSupplierPageSize(docOrWin = null) {
  const win = (docOrWin && docOrWin.defaultView)
    || (docOrWin && typeof docOrWin.innerWidth === 'number' ? docOrWin : null)
    || globalThis.window
    || null;
  if (win) {
    if (typeof win.innerWidth === 'number' && win.innerWidth > 0) {
      return win.innerWidth <= 768 ? '10' : '50';
    }
    if (typeof win.matchMedia === 'function') {
      try {
        return win.matchMedia('(max-width: 768px)').matches ? '10' : '50';
      } catch (_) {}
    }
  }
  return '10';
}

export function canSeeSupplierSyncTools(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isCtv === true) return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'sales' || persona === 'ctv') return false;
  if (
    persona === 'founder'
    || persona === 'manager'
    || persona === 'product'
    || persona === 'accountant'
    || persona === 'accountant_general'
    || persona === 'accountant_tax'
    || persona === 'accountant_payment'
  ) {
    return true;
  }
  const role = String(actor.staffRole || actor.role || actor.opsRole || '').trim().toLowerCase();
  if (role === 'sales' || role === 'ctv') return false;
  if (canManageSuppliers(actor)) return true;
  if (
    actor.isFounder === true
    || actor.isFounderViewer === true
    || actor.isManager === true
    || actor.isAccountant === true
    || actor.isStrictAccountant === true
    || actor.isGeneralAccountant === true
    || actor.isTaxAccountant === true
    || actor.isPaymentAccountant === true
    || [
      'super_admin', 'admin', 'founder', 'director', 'agm',
      'product', 'ops_product',
      'manager', 'ops_manager',
      'accountant', 'ops_accountant', 'accountant_general', 'accountant_tax', 'accountant_payment',
      'ops_vat_only', 'ops_payment_only', 'ke_toan', 'ketoan'
    ].includes(role)
  ) {
    return true;
  }
  if (actor.isSales === true) return false;
  return false;
}

export function computeSupplierReviewPendingCount(list = [], ambiguousList = []) {
  const items = Array.isArray(list) ? list : [];
  const seen = new Set();
  let count = 0;
  for (const sup of items) {
    if (!sup || typeof sup !== 'object') continue;
    const code = String(sup.supplierCode || sup.shortSupplierCode || '').trim().toUpperCase();
    if (code && seen.has(code)) continue;
    if (code) seen.add(code);
    const ps = sup.priceSheetInfo?.status || resolveClientPriceSheetStatus(sup).status;
    const missingEmail = !String(sup.bookingEmail || sup.email || '').trim();
    const unverifiedEmail = !missingEmail && sup.emailVerified !== true;
    const needsPriceCheck = (
      ps === SUPPLIER_PRICE_SHEET_STATUSES.NOT_PRICED_YET
      || ps === SUPPLIER_PRICE_SHEET_STATUSES.PRICED_UNLINKED
      || ps === SUPPLIER_PRICE_SHEET_STATUSES.PRICE_EXPIRED
      || ps === SUPPLIER_PRICE_SHEET_STATUSES.PRICE_SOURCE_UNKNOWN
    );
    const unlinkedHotel = sup.serviceType === 'hotel' && !sup.facilityId && !sup.catalogHotelId;
    if (
      missingEmail
      || unverifiedEmail
      || needsPriceCheck
      || unlinkedHotel
      || sup.isPendingAmbiguous === true
      || sup.legacyCommitVoucherPending === true
    ) {
      count += 1;
    }
  }
  count += Array.isArray(ambiguousList) ? ambiguousList.length : 0;
  return count;
}

const SUPPLIERS_6GRID_SCOPED_CSS = `
.tt-ops-ls-wrap.tt-sup-root .tt-ol-badge.st-sales_approved {
  background: #E0F2FE;
  color: #0369A1;
  border: 1px solid #7DD3FC;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-head-v2 {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
  min-width: 0;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-head-left {
  min-width: 0;
  flex: 1 1 auto;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-title-single {
  margin: 0;
  font-size: 22px;
  line-height: 1.2;
  font-weight: 800;
  color: var(--tt-ls-ink, #111827);
  letter-spacing: -0.02em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-live-pill-slot {
  display: none !important;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-live-pill-slot:empty {
  display: none !important;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-subtitle {
  margin: 3px 0 0;
  font-size: 13px;
  line-height: 1.35;
  color: var(--tt-ls-muted, #6B7280);
  font-weight: 500;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-head-actions-v2 {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-add-btn {
  min-height: 38px;
  padding: 0 15px;
  font-size: 13.5px;
  font-weight: 700;
  border-radius: 10px;
  white-space: nowrap;
  color: #FFFFFF !important;
  background: #A3164B;
  border-color: #A3164B;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-add-btn:hover {
  background: #88123E;
  border-color: #88123E;
  color: #FFFFFF !important;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-kpis.tt-sup-kpis-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0;
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 14px;
  margin-bottom: 12px;
  overflow: hidden;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-kpis.tt-sup-kpis-3 .tt-sup-kpi {
  border: 0;
  border-right: 1px solid #F1F5F9;
  border-radius: 0;
  background: transparent;
  padding: 10px 12px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  align-items: flex-start;
  text-align: left;
  gap: 4px;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-kpis.tt-sup-kpis-3 .tt-sup-kpi:last-child {
  border-right: 0;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-kpis.tt-sup-kpis-3 .tt-sup-kpi.is-clickable:hover {
  background: #FFF7FA;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-kpis.tt-sup-kpis-3 .tt-sup-kpi-label {
  font-size: 12px;
  line-height: 1.25;
  font-weight: 600;
  color: #4B5563;
  margin: 0;
  white-space: normal;
  word-break: break-word;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-kpis.tt-sup-kpis-3 .tt-sup-kpi-val {
  font-size: 20px;
  line-height: 1.15;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-mode-tabs.tt-sup-grid-2x3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  padding: 8px;
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 14px;
  margin-bottom: 12px;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-mode-tabs.tt-sup-grid-2x3 .tt-sup-mode-btn {
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 7px 6px;
  border-radius: 10px;
  border: 1px solid #F1F5F9;
  background: #FFFFFF;
  color: #1F2937;
  font-size: 13px;
  line-height: 1.25;
  font-weight: 700;
  text-align: center;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 4px;
  cursor: pointer;
  white-space: normal;
  word-break: break-word;
  overflow-wrap: anywhere;
  overflow: visible;
  text-overflow: clip;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-mode-tabs.tt-sup-grid-2x3 .tt-sup-mode-btn:hover:not(:disabled) {
  background: #FFF7FA;
  border-color: #FBCFE8;
  color: #A3164B;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-mode-tabs.tt-sup-grid-2x3 .tt-sup-mode-btn.is-active {
  background: #FFF1F5;
  border-color: #F9A8D4;
  color: #A3164B;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-mode-tabs.tt-sup-grid-2x3 .tt-sup-mode-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
  background: #F9FAFB;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-dir-meta-row {
  margin-bottom: 8px;
}
.tt-ops-ls-wrap.tt-sup-root .ops-page-size-bar.tt-sup-dir-head-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: nowrap;
  gap: 8px;
  width: 100%;
  margin: 0;
  padding: 0;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-dir-head-bar .ops-page-size-title {
  font-size: 16px;
  font-weight: 800;
  color: #111827;
  line-height: 1.25;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-dir-head-bar .ops-page-size-ctrl {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-dir-head-bar .ops-page-size-label {
  font-size: 12.5px;
  font-weight: 600;
  color: #6B7280;
  white-space: nowrap;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-dir-head-bar .ops-page-size-select {
  min-height: 34px;
  padding: 4px 10px;
  border-radius: 10px;
  border: 1px solid #E5E7EB;
  background: #FFFFFF;
  color: #111827;
  font-size: 13px;
  font-weight: 700;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-search-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  min-width: 0;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-search-bar .tt-ol-search-wrap {
  flex: 1 1 auto;
  min-width: 0;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-filter-toggle-btn {
  min-height: 40px;
  padding: 0 12px;
  border-radius: 11px;
  border: 1px solid #E5E7EB;
  background: #FFFFFF;
  color: #A3164B;
  font-size: 13px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
  cursor: pointer;
  white-space: nowrap;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-filter-toggle-btn:hover,
.tt-ops-ls-wrap.tt-sup-root .tt-sup-filter-toggle-btn.is-active {
  background: #FFF1F5;
  border-color: #F9A8D4;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-filter-panel {
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 12px;
  padding: 12px;
  margin-bottom: 10px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-filter-panel[hidden] {
  display: none;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-filter-panel-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 8px;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-sync-accordion {
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 12px;
  margin-bottom: 10px;
  overflow: hidden;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-sync-summary {
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  cursor: pointer;
  user-select: none;
  font-size: 13.5px;
  font-weight: 700;
  color: #111827;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-sync-summary::-webkit-details-marker {
  display: none;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-sync-summary-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-sync-badge {
  display: inline-flex;
  align-items: center;
  padding: 3px 9px;
  border-radius: 999px;
  background: #FFF1F5;
  color: #A3164B;
  font-size: 11.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-sync-badge.is-clean {
  background: #ECFDF5;
  color: #065F46;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-sync-chevron {
  display: inline-flex;
  align-items: center;
  color: #4B5563;
  transition: transform 0.16s ease;
  transform: rotate(90deg);
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-sync-accordion[open] .tt-sup-sync-chevron {
  transform: rotate(270deg);
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-sync-body {
  border-top: 1px solid #F1F5F9;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: #F8FAFC;
}
.tt-ops-ls-wrap.tt-sup-root .tt-sup-sync-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.tt-sup-unpriced-subtabs {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
  margin-bottom: 4px;
}
.tt-sup-unpriced-subtab {
  min-height: 32px;
  padding: 4px 8px;
  border-radius: 10px;
  border: 1px solid #E5E7EB;
  background: #FFFFFF;
  color: #1F2937;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 0;
  white-space: normal;
  word-break: break-word;
  overflow-wrap: anywhere;
  text-align: center;
}
.tt-sup-unpriced-subtab.is-active {
  background: #FFF1F5;
  border-color: #FBCFE8;
  color: #A3164B;
}
.tt-sup-unpriced-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 5px;
  padding: 5px 9px;
  border-radius: 11px;
  background: #F8FAFC;
  border: 1px solid #E5E7EB;
}
.tt-sup-unpriced-summary-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  align-items: center;
}
.tt-sup-email-subhead {
  font-size: 13.5px;
  font-weight: 800;
  color: #111827;
  margin: 4px 0 3px;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.tt-sup-tech-queue-box {
  margin-top: 6px;
  padding: 7px 9px;
  border-radius: 12px;
  border: 1px solid #FDE68A;
  background: #FFFBEB;
}
.tt-sup-unpriced-slot .tt-price-badge {
  white-space: normal;
  word-break: break-word;
  overflow: visible;
  text-overflow: clip;
  line-height: 1.3;
  max-width: 100%;
}
@media (min-width: 1024px) {
  .ops-view-host:has(.tt-sup-root) {
    max-width: 1360px !important;
    width: 100% !important;
  }
  .ops-main:has(.tt-sup-root) {
    padding: 10px 16px 18px !important;
  }
  .tt-ops-ls-wrap.tt-sup-root {
    max-width: 1360px;
    padding: 0 0 20px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-head-v2 {
    margin-bottom: 8px;
    gap: 10px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-head-left {
    display: flex;
    align-items: baseline;
    gap: 10px;
    flex-wrap: nowrap;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-title-single {
    font-size: 20px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-subtitle {
    margin: 0;
    font-size: 12px;
    white-space: nowrap;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-add-btn {
    min-height: 34px;
    height: 34px;
    padding: 0 13px;
    font-size: 13px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-kpis.tt-sup-kpis-3 {
    margin-bottom: 8px;
    border-radius: 11px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-kpis.tt-sup-kpis-3 .tt-sup-kpi {
    padding: 7px 12px;
    flex-direction: row;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-kpis.tt-sup-kpis-3 .tt-sup-kpi-label {
    font-size: 12px;
    white-space: nowrap;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-kpis.tt-sup-kpis-3 .tt-sup-kpi-val {
    font-size: 18px;
    line-height: 1.1;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-ol-surface {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    column-gap: 8px;
    row-gap: 8px;
    padding: 10px 12px;
    border-radius: 14px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-mode-tabs.tt-sup-grid-2x3 {
    grid-column: 1 / -1;
    grid-row: 1;
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 6px;
    padding: 6px;
    margin-bottom: 0;
    border-radius: 11px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-mode-tabs.tt-sup-grid-2x3 .tt-sup-mode-btn {
    min-height: 36px;
    padding: 5px 8px;
    font-size: 12.5px;
    white-space: nowrap;
    flex-wrap: nowrap;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-filter-slot {
    display: contents;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-search-bar {
    grid-column: 1 / 2;
    grid-row: 2;
    margin-bottom: 0;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-search-bar .tt-ol-search-input {
    height: 36px;
    border-radius: 10px;
    font-size: 13px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-filter-toggle-btn {
    min-height: 36px;
    height: 36px;
    padding: 0 12px;
    border-radius: 10px;
    font-size: 12.5px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-dir-meta-row {
    grid-column: 2 / 3;
    grid-row: 2;
    margin-bottom: 0;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-dir-head-bar .ops-page-size-title {
    display: none;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-dir-head-bar .ops-page-size-select {
    min-height: 36px;
    height: 36px;
    padding: 0 10px;
    border-radius: 10px;
    font-size: 12.5px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-sync-host {
    grid-column: 3 / 4;
    grid-row: 2;
    margin-bottom: 0;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-sync-host:has(.tt-sup-sync-accordion[open]) {
    grid-column: 1 / -1;
    grid-row: auto;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-sync-accordion {
    margin-bottom: 0;
    border-radius: 10px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-sync-summary {
    min-height: 36px;
    padding: 6px 10px;
    font-size: 12.5px;
    white-space: nowrap;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-filter-slot > .tt-ol-active-chips,
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-filter-slot > .tt-sup-filter-panel,
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-filter-slot > .tt-ol-head-actions {
    grid-column: 1 / -1;
    margin-bottom: 0;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-filter-panel {
    padding: 10px 12px;
    gap: 8px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-filter-panel-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-c27-slot,
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-unpriced-slot,
  .tt-ops-ls-wrap.tt-sup-root .tt-sfv-slot,
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-body-slot,
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-pager-slot {
    grid-column: 1 / -1;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-dir-table thead th {
    padding: 9px 8px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-dir-table tbody td {
    padding: 8px 8px;
  }
}
@media (max-width: 640px) {
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-title-single {
    font-size: 20px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-subtitle {
    font-size: 12px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-kpis.tt-sup-kpis-3 .tt-sup-kpi {
    padding: 9px 9px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-kpis.tt-sup-kpis-3 .tt-sup-kpi-label {
    font-size: 11px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-kpis.tt-sup-kpis-3 .tt-sup-kpi-val {
    font-size: 18px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-mode-tabs.tt-sup-grid-2x3 .tt-sup-mode-btn {
    font-size: 12px;
    padding: 7px 4px;
    min-height: 44px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-dir-head-bar .ops-page-size-title {
    font-size: 14.5px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-dir-head-bar .ops-page-size-label {
    font-size: 11.5px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-dir-head-bar .ops-page-size-select {
    font-size: 12px;
    padding: 3px 7px;
  }
  .tt-sup-unpriced-subtab {
    font-size: 11.5px;
    padding: 7px 5px;
  }
  .tt-sup-unpriced-slot .tt-sup-table-wrap {
    overflow-x: hidden !important;
    border: 0;
    background: transparent;
  }
  .tt-sup-unpriced-slot .tt-sup-unpriced-table,
  .tt-sup-unpriced-slot .tt-sup-unpriced-table tbody {
    display: block;
    width: 100%;
    min-width: 0 !important;
  }
  .tt-sup-unpriced-slot .tt-sup-unpriced-table thead {
    display: none;
  }
  .tt-sup-unpriced-slot .tt-sup-unpriced-table tbody tr {
    display: flex;
    flex-direction: column;
    gap: 6px;
    background: #FFFFFF;
    border: 1px solid #E5E7EB;
    border-radius: 12px;
    padding: 10px 12px;
    margin-bottom: 8px;
    width: 100%;
    box-sizing: border-box;
  }
  .tt-sup-unpriced-slot .tt-sup-unpriced-table tbody td {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    padding: 2px 0;
    border: 0;
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
    text-align: right;
    white-space: normal;
    word-break: break-word;
    overflow: visible;
  }
  .tt-sup-unpriced-slot .tt-sup-unpriced-table tbody td::before {
    content: attr(data-label);
    font-size: 11.5px;
    font-weight: 700;
    color: #6B7280;
    text-align: left;
    flex: 0 0 auto;
    max-width: 42%;
  }
  .tt-sup-unpriced-slot .tt-sup-unpriced-table .tt-price-badge {
    display: inline-flex;
    flex-wrap: wrap;
    white-space: normal !important;
    overflow: visible !important;
    text-overflow: clip !important;
    max-width: 100%;
    text-align: left;
  }
}
@media (max-width: 360px) {
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-dir-head-bar .ops-page-size-title {
    font-size: 13.5px;
  }
  .tt-ops-ls-wrap.tt-sup-root .tt-sup-mode-tabs.tt-sup-grid-2x3 .tt-sup-mode-btn {
    font-size: 11.5px;
    padding: 6px 3px;
  }
}
/* T30-M07 NET V4 (NET-01 / NET-02) & M06 Pricing/Email Audit Scoped Styles */
.tt-sup-detail-tabs {
  display: flex;
  align-items: center;
  gap: 18px;
  border-bottom: 1px solid #E5E7EB;
  margin: 10px 0 12px;
  padding: 0 2px;
  overflow-x: auto;
}
.tt-sup-detail-tab {
  position: relative;
  border: none;
  background: transparent;
  color: #4B5563;
  font-size: 13.5px;
  font-weight: 600;
  padding: 9px 4px;
  cursor: pointer;
  white-space: nowrap;
}
.tt-sup-detail-tab.is-active {
  color: #0D5A4D;
  font-weight: 700;
}
.tt-sup-detail-tab.is-active::after {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: -1px;
  height: 2.5px;
  background: #0D5A4D;
  border-radius: 2px;
}
.tt-netv4-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
}
.tt-netv4-sub {
  font-size: 12.5px;
  color: #4B5563;
}
.tt-netv4-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.tt-netv4-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 36px;
  padding: 6px 14px;
  border-radius: 9px;
  border: 1px solid #CBD5E1;
  background: #FFFFFF;
  color: #0D5A4D;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
.tt-netv4-btn.is-primary {
  background: #0D5A4D;
  border-color: #0D5A4D;
  color: #FFFFFF !important;
}
.tt-netv4-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.tt-netv4-filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.tt-netv4-filters .tt-netv4-search {
  flex: 1 1 200px;
  min-width: 160px;
}
.tt-netv4-filters .tt-netv4-source {
  flex: 1.5 1 240px;
  min-width: 180px;
}
.tt-netv4-wait-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 4px 11px;
  border-radius: 9px;
  border: 1px solid #CFE3DC;
  background: #EAF6F1;
  color: #0D5A4D;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}
.tt-netv4-table-wrap {
  border: 1px solid #E5E7EB;
  border-radius: 10px;
  overflow: hidden;
  background: #FFFFFF;
}
.tt-netv4-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.tt-netv4-table thead th {
  background: #EAF3F0;
  color: #0D5A4D;
  font-weight: 700;
  text-align: left;
  padding: 10px 12px;
  border-bottom: 1px solid #D8E7E1;
  font-size: 12.5px;
}
.tt-netv4-table thead th.is-num,
.tt-netv4-table tbody td.is-num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.tt-netv4-table tbody td {
  padding: 10px 12px;
  border-bottom: 1px solid #F1F5F9;
  vertical-align: middle;
}
.tt-netv4-table tbody tr:last-child td {
  border-bottom: none;
}
.tt-netv4-prod-main {
  font-weight: 700;
  color: #111827;
}
.tt-netv4-prod-sub {
  font-size: 12px;
  color: #6B7280;
  margin-top: 2px;
}
.tt-netv4-ctv-val {
  font-weight: 700;
  color: #111827;
  font-variant-numeric: tabular-nums;
}
.tt-netv4-input-net {
  width: 100%;
  min-width: 112px;
  max-width: 150px;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid #E6C97A;
  background: #FEF9E7;
  color: #0D5A4D;
  font-size: 13.5px;
  font-weight: 700;
  text-align: right;
  font-variant-numeric: tabular-nums;
  box-sizing: border-box;
}
.tt-netv4-input-net::placeholder {
  color: #B45309;
  font-weight: 600;
}
.tt-netv4-input-net.is-error {
  border-color: #DC2626;
  background: #FEF2F2;
  color: #B91C1C;
}
.tt-netv4-input-note {
  width: 100%;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid #E5E7EB;
  background: #FFFFFF;
  color: #1F2937;
  font-size: 12.5px;
  box-sizing: border-box;
}
.tt-netv4-info-banner {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 9px;
  background: #EEF7F3;
  color: #0D5A4D;
  font-size: 12.5px;
  font-weight: 500;
}
.tt-netv4-footer {
  margin-top: 12px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.tt-netv4-summary {
  font-size: 13px;
  font-weight: 700;
  color: #0D5A4D;
}
.tt-netv4-imp-steps {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  padding: 8px 0 12px;
  border-bottom: 1px solid #E5E7EB;
  margin-bottom: 12px;
}
.tt-netv4-imp-step {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
  color: #6B7280;
  font-weight: 600;
}
.tt-netv4-imp-step .tt-step-num {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: #E5E7EB;
  color: #374151;
  font-size: 12px;
  font-weight: 700;
}
.tt-netv4-imp-step.is-active {
  color: #0D5A4D;
  font-weight: 700;
}
.tt-netv4-imp-step.is-active .tt-step-num {
  background: #0D5A4D;
  color: #FFFFFF;
}
.tt-netv4-imp-cards {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
  margin: 10px 0 12px;
}
.tt-netv4-imp-card {
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid #E5E7EB;
  background: #F8FAFC;
}
.tt-netv4-imp-card.is-valid {
  background: #EAF6F1;
  border-color: #C7E6D8;
  color: #0D5A4D;
}
.tt-netv4-imp-card.is-skipped {
  background: #FEF9E7;
  border-color: #F3E0A8;
  color: #92400E;
}
.tt-netv4-imp-card.is-error {
  background: #FEF2F2;
  border-color: #FECACA;
  color: #B91C1C;
}
.tt-netv4-imp-card-lbl {
  font-size: 12px;
  font-weight: 600;
}
.tt-netv4-imp-card-val {
  font-size: 20px;
  font-weight: 800;
  margin-top: 2px;
  font-variant-numeric: tabular-nums;
}
.tt-netv4-imp-error-bar {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 9px;
  background: #FEE2E2;
  border: 1px solid #FECACA;
  color: #B91C1C;
  font-size: 12.5px;
  font-weight: 600;
}
.tt-m06-audit-box {
  background: #F8FAFC;
  border: 1px solid #E5E7EB;
  border-radius: 12px;
  padding: 8px 10px;
  margin-bottom: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tt-m06-audit-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.tt-m06-audit-card {
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 10px;
  padding: 7px 9px;
}
.tt-m06-audit-title {
  font-size: 12.5px;
  font-weight: 700;
  color: #111827;
  margin-bottom: 5px;
}
.tt-m06-group-pills {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}
.tt-m06-pill-btn {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 5px 8px;
  border-radius: 8px;
  border: 1px solid #E5E7EB;
  background: #FFFFFF;
  color: #1F2937;
  font-size: 11.5px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}
.tt-m06-pill-btn.is-active {
  border-color: #0D5A4D;
  background: #EAF6F1;
  color: #0D5A4D;
}
.tt-m06-pill-val {
  font-size: 16px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.tt-m06-scope-note {
  padding: 6px 9px;
  border-radius: 8px;
  background: #FFFBEB;
  border: 1px solid #FDE68A;
  color: #78350F;
  font-size: 12px;
  line-height: 1.4;
}
/* v6.11.78 Rev 2: Subtle vertical tightening strictly scoped to Quỹ & Voucher and Cấn trừ NCC (ZERO touch on Danh mục NCC or Commit/Top ACC) */
.tt-ops-ls-wrap.tt-sup-root [data-supplier-subview="fund_voucher"] .tt-m07-shell,
.tt-ops-ls-wrap.tt-sup-root [data-supplier-subview="credit_offset"] .tt-m07-shell {
  gap: 5px;
}
.tt-ops-ls-wrap.tt-sup-root [data-supplier-subview="fund_voucher"] .tt-m07-header-row,
.tt-ops-ls-wrap.tt-sup-root [data-supplier-subview="credit_offset"] .tt-m07-header-row {
  padding: 4px 8px;
  gap: 6px;
}
.tt-ops-ls-wrap.tt-sup-root [data-supplier-subview="fund_voucher"] .tt-m07-card,
.tt-ops-ls-wrap.tt-sup-root [data-supplier-subview="credit_offset"] .tt-m07-card {
  padding: 7px 10px;
}
.tt-ops-ls-wrap.tt-sup-root [data-supplier-subview="fund_voucher"] .tt-m07-divider,
.tt-ops-ls-wrap.tt-sup-root [data-supplier-subview="credit_offset"] .tt-m07-divider {
  margin: 5px 0;
}
.tt-ops-ls-wrap.tt-sup-root [data-supplier-subview="fund_voucher"] .tt-m07-status-pair,
.tt-ops-ls-wrap.tt-sup-root [data-supplier-subview="credit_offset"] .tt-m07-status-pair,
.tt-ops-ls-wrap.tt-sup-root [data-supplier-subview="fund_voucher"] .tt-m07-card-list,
.tt-ops-ls-wrap.tt-sup-root [data-supplier-subview="credit_offset"] .tt-m07-card-list {
  gap: 5px;
}
.tt-ops-ls-wrap.tt-sup-root [data-supplier-subview="fund_voucher"] .tt-m07-status-tile,
.tt-ops-ls-wrap.tt-sup-root [data-supplier-subview="credit_offset"] .tt-m07-status-tile {
  padding: 6px 9px;
}
.tt-ops-ls-wrap.tt-sup-root [data-supplier-subview="fund_voucher"] .tt-m07-filter-bar,
.tt-ops-ls-wrap.tt-sup-root [data-supplier-subview="credit_offset"] .tt-m07-filter-bar {
  padding: 5px 9px;
  gap: 5px;
}
@media (max-width: 640px) {
  .tt-m06-audit-grid {
    grid-template-columns: 1fr;
  }
  .tt-netv4-imp-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .tt-netv4-table thead {
    display: none;
  }
  .tt-netv4-table,
  .tt-netv4-table tbody,
  .tt-netv4-table tr,
  .tt-netv4-table td {
    display: block;
    width: 100%;
    box-sizing: border-box;
  }
  .tt-netv4-table tbody tr {
    padding: 10px 10px;
    border-bottom: 1px solid #E5E7EB;
  }
  .tt-netv4-table tbody td {
    padding: 4px 0;
    border-bottom: none;
    text-align: left !important;
  }
  .tt-netv4-input-net {
    max-width: 100%;
    text-align: left;
  }
}
`;

/**
 * T30-M07: Detect payment-service-only suppliers (e.g., Tingee QR/Top-up).
 * Tab Giá & NET is STRICTLY hidden for payment-service-only suppliers.
 */
export function isPaymentServiceOnlySupplierUi(sup = {}) {
  if (!sup || typeof sup !== 'object') return false;
  if (sup.isPaymentServiceOnly === true || sup.isPaymentServiceOnlySupplier === true) return true;
  const supType = String(sup.supplierType || sup.type || '').trim().toLowerCase();
  const svcType = String(sup.serviceType || '').trim().toLowerCase();
  if (supType === 'payment_service' || svcType === 'payment_service') return true;
  const code = String(sup.supplierCode || sup.shortSupplierCode || sup.code || '').trim().toUpperCase();
  const name = String(sup.name || sup.supplierName || '').trim();
  if (/^TINGEE\b/i.test(code) || /\btingee\b/i.test(name)) return true;
  return false;
}

/**
 * T30-M07 (NET-01 / NET-02): Strict RBAC gate for Tab Giá & NET inside Supplier Detail.
 * Allowed ONLY for Founder OR Product staff explicitly granted K + AX permissions.
 * NEVER shown to Sales, CTV, Payment Accountant (KTTT), Tax Accountant (KT thuế), or ungranted roles.
 */
export function canAccessSupplierNetV4Ui(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isCtv === true) return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona) {
    return persona === 'founder' || persona === 'super_admin';
  }
  const role = String(actor.staffRole || actor.role || actor.opsRole || '').trim().toLowerCase();
  if (
    actor.isSuperAdmin === true
    || actor.isFounder === true
    || role === 'super_admin'
    || role === 'founder'
  ) {
    return true;
  }
  if (!actor.pilotPersonaActive && isCheckboxRbacSourceUi(actor.rbacSource)) {
    return actor.canEditPriceMapping === true;
  }
  if (
    actor.isTaxAccountant === true
    || actor.isPaymentAccountant === true
    || actor.isGeneralAccountant === true
    || actor.isAccountant === true
    || actor.isCeo === true
    || ['sales', 'ctv', 'accountant_tax', 'accountant_payment', 'accountant_general', 'accountant', 'ceo'].includes(role)
  ) {
    return false;
  }
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  const hasKDenied = perms.grp_K === false || perms.K === false || actor.grp_K === false;
  if (hasKDenied) return false;
  const hasKExplicit = perms.grp_K === true || perms.K === true || actor.grp_K === true;
  const hasAX = Boolean(
    perms.col_AX === true
    || perms.AX === true
    || perms.canEditPriceMapping === true
    || actor.canEditPriceMapping === true
  );
  if (perms.grp_K !== undefined || perms.K !== undefined || actor.grp_K !== undefined) {
    return Boolean(hasKExplicit && hasAX);
  }
  return hasAX;
}

function formatNetV4Vnd(val, emptyLabel = 'Chờ NET') {
  if (val === null || val === undefined || val === '') return emptyLabel;
  const n = Number(val);
  if (!Number.isFinite(n)) return emptyLabel;
  return Math.round(n).toLocaleString('vi-VN');
}

function parseNetV4InlineInput(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { isBlank: true, value: null, isValid: true, isNegative: false };
  const compact = s.replace(/\s+/g, '');
  let num = NaN;
  if (/^-?\d+(?:\.\d+)?$/.test(compact)) {
    num = Number(compact);
  } else if (/^-?\d{1,3}(?:[.,]\d{3})+$/.test(compact)) {
    num = Number(compact.replace(/[.,]/g, ''));
  }
  if (!Number.isFinite(num)) {
    return { isBlank: false, value: null, isValid: false, isNegative: false };
  }
  const rounded = Math.round(num);
  return {
    isBlank: false,
    value: rounded,
    isValid: rounded >= 0,
    isNegative: rounded < 0
  };
}

/**
 * T30-M07 (M06) + T30-2 (v6.11.41): Local fallback pricing & booking-email audit matching backend.
 * Dynamically compares CTV catalog scope vs real KLV suppliers scope without stale hardcoded numbers.
 */
function isServiceSupplierUi(sup = {}) {
  if (!sup || typeof sup !== 'object') return false;
  const svc = String(sup.serviceType || 'hotel').trim().toLowerCase();
  if (svc && svc !== 'hotel' && svc !== 'resort' && svc !== 'villa') return true;
  const code = String(sup.supplierCode || sup.shortSupplierCode || '').trim().toUpperCase();
  return /^(?:VMB|VE|XE|NH|TOUR|DT|TT)\d+$/i.test(code);
}

export function buildLocalPricingEmailAuditFallback(list = [], { ctvCatalogCount = 332 } = {}) {
  const raw = Array.isArray(list) ? list : [];
  const realList = raw.filter((s) => s && typeof s === 'object' && s.isPilot !== true && s.isPilotTest !== true && s.active !== false);

  const missingPrice = [];
  const expiredPrice = [];
  const pendingTech = [];
  const activePrice = [];

  const missingTo = [];
  const unverifiedTo = [];
  const verifiedTo = [];
  let serviceCount = 0;

  for (const s of realList) {
    if (isServiceSupplierUi(s)) serviceCount += 1;
    const code = String(s.supplierCode || s.shortSupplierCode || '').trim().toUpperCase();
    const item = {
      supplierCode: code,
      shortSupplierCode: getDisplaySupplierCode(s),
      name: String(s.name || '').trim(),
      serviceType: s.serviceType || 'hotel',
      location: s.location || '',
      bookingEmail: String(s.bookingEmail || '').trim().toLowerCase(),
      emailVerified: Boolean(s.emailVerified),
      priceSheetInfo: s.priceSheetInfo || resolveClientPriceSheetStatus(s),
      raw: s
    };

    const status = item.priceSheetInfo.status;
    if (s.serviceType === 'hotel' && !s.noPriceNeeded && !isPaymentServiceOnlySupplierUi(s)) {
      if (status === SUPPLIER_PRICE_SHEET_STATUSES.PRICE_EXPIRED) expiredPrice.push(item);
      else if (status === SUPPLIER_PRICE_SHEET_STATUSES.PRICED_UNLINKED || status === SUPPLIER_PRICE_SHEET_STATUSES.PRICE_SOURCE_UNKNOWN) pendingTech.push(item);
      else if (status === SUPPLIER_PRICE_SHEET_STATUSES.NOT_PRICED_YET) missingPrice.push(item);
      else if (status === SUPPLIER_PRICE_SHEET_STATUSES.HAS_PRICE_SHEET) activePrice.push(item);
    }

    const email = item.bookingEmail;
    const isInternal = Boolean(email && /@timestravel\.vn$/i.test(email));
    const sanitizedEmail = sanitizeSupplierBookingToAndCc(
      isInternal ? '' : email,
      s.bookingCcEmails ?? s.bookingCcText ?? ''
    );
    const rawStatus = String(s.emailVerifiedStatus || s.emailStatus || '').trim();
    const validTo = sanitizedEmail.to;
    if (!validTo || isInternal) {
      missingTo.push({
        ...item,
        emailVerifiedStatus: canonicalizeSupplierEmailStatus(rawStatus, ''),
        reason: isInternal ? 'INTERNAL_SALES_EMAIL_IN_TO' : 'MISSING_BOOKING_TO_EMAIL'
      });
    } else {
      const isEligible = rawStatus
        ? isAutoFillEligibleSupplierEmailStatus(rawStatus)
        : s.emailVerified === true;
      const canonicalStatus = rawStatus
        ? canonicalizeSupplierEmailStatus(rawStatus, validTo)
        : (isEligible ? 'Đã xác minh' : 'Chờ xác minh');
      if (isEligible) {
        verifiedTo.push({ ...item, bookingEmail: validTo, emailVerified: true, emailVerifiedStatus: canonicalStatus });
      } else {
        unverifiedTo.push({ ...item, bookingEmail: validTo, emailVerified: false, emailVerifiedStatus: canonicalStatus });
      }
    }
  }

  const ctvScope = Number.isFinite(Number(ctvCatalogCount)) && Number(ctvCatalogCount) > 0 ? Math.floor(Number(ctvCatalogCount)) : 332;
  const realCount = realList.length;

  return {
    ok: true,
    pricing: {
      evaluatedHotelCount: activePrice.length + missingPrice.length + expiredPrice.length + pendingTech.length,
      activePriceCount: activePrice.length,
      missingPriceCount: missingPrice.length,
      expiredPriceCount: expiredPrice.length,
      pendingTechMappingCount: pendingTech.length,
      buckets: {
        active_price: activePrice,
        missing_price: missingPrice,
        expired_price: expiredPrice,
        pending_tech_mapping: pendingTech
      }
    },
    email: {
      totalEvaluatedCount: realCount,
      missingToCount: missingTo.length,
      unverifiedToCount: unverifiedTo.length,
      verifiedToCount: verifiedTo.length,
      missingTo,
      unverifiedTo,
      verifiedTo
    },
    scopeExplanation: {
      ctvCatalogScope: ctvScope,
      realSupplierScope: realCount,
      serviceSupplierCount: serviceCount,
      doNotSumScopes: true,
      combinedSumForbidden: true,
      explanationVi: `Danh mục Cổng CTV (${ctvScope} thẻ KS hiển thị) và Danh mục NCC trong KLV (${realCount} NCC, đã gồm ${serviceCount} NCC dịch vụ) là 2 nguồn độc lập — không cộng dồn và không coi các KS chưa ghép mã là lỗi giá.`
    }
  };
}

/**
 * v6.9.5 (T23-M11.09): Standardized email labels — "Email đặt phòng" for Hotel/Resort/Villa vs "Email đặt dịch vụ" for other services.
 */
export function getSupplierEmailFieldLabels(serviceType = '') {
  const norm = String(serviceType || '').trim().toLowerCase();
  const isHotel = !norm || /hotel|resort|villa|khach|khách|luu_tru|lưu trú|phong|phòng|stay|ks/.test(norm);
  return {
    isHotel,
    toLabel: isHotel ? 'Email đặt phòng (To)' : 'Email đặt dịch vụ (To)',
    ccLabel: isHotel ? 'Email đặt phòng (CC)' : 'Email đặt dịch vụ (CC)',
    shortLabel: isHotel ? 'Email đặt phòng' : 'Email đặt dịch vụ',
    emptyLabel: isHotel ? 'Chưa có email đặt phòng' : 'Chưa có email đặt dịch vụ'
  };
}

const CLIENT_PILOT_CODE_RE = /^KS9\d{3}$/i;

export function isPilotSupplierClient(sup = {}) {
  if (!sup || typeof sup !== 'object') return false;
  if (sup.isPilot === true || sup.pilotOnly === true || sup.isTest === true || sup.isTestRecord === true) return true;
  const codes = [sup.supplierCode, sup.shortSupplierCode, sup.id]
    .map((c) => String(c || '').trim().toUpperCase())
    .filter(Boolean);
  if (codes.some((c) => CLIENT_PILOT_CODE_RE.test(c) || /^(?:PILOT|TEST)[-_]?\d*/i.test(c))) return true;
  const srcStr = String(sup.source || '').trim().toLowerCase();
  if (srcStr === 'pilot_catalog_sync' && Boolean(String(sup.facilityId || sup.catalogHotelId || '').trim())) {
    return false;
  }
  const envStr = String(sup.dataEnv || '').trim().toLowerCase();
  if (envStr === 'pilot' && sup.allowInLiveDirectory !== true) return true;
  return false;
}

export function classifyClientSupplierEmailGroup(sup = {}) {
  if (!sup || typeof sup !== 'object') return 'missing_to';
  const sanitized = sanitizeSupplierBookingToAndCc(
    sup.bookingEmail || '',
    sup.bookingCcEmails ?? sup.bookingCcText ?? ''
  );
  if (!sanitized.to) return 'missing_to';
  const rawStatus = String(sup.emailVerifiedStatus || sup.emailStatus || '').trim();
  const isVerified = rawStatus
    ? isAutoFillEligibleSupplierEmailStatus(rawStatus)
    : sup.emailVerified === true;
  return isVerified ? 'verified' : 'needs_review';
}

export function buildSupplierFullDirectoryCsv(list = [], { includePilot = false } = {}) {
  const items = (Array.isArray(list) ? list : [])
    .filter((s) => s && typeof s === 'object' && s.isAliasRedirect !== true && s.active !== false)
    .filter((s) => includePilot || !isPilotSupplierClient(s));
  const header = ['facilityId', 'supplierCode', 'shortSupplierCode', 'serviceType', 'name', 'region', 'productLink', 'priceSheetStatus', 'emailGroup', 'isPilot'];
  const lines = [header.join(',')];
  for (const s of items) {
    const ps = s.priceSheetInfo?.status || resolveClientPriceSheetStatus(s).status;
    lines.push([
      String(s.facilityId || s.catalogHotelId || '').trim(),
      String(s.supplierCode || '').trim().toUpperCase(),
      getDisplaySupplierCode(s),
      String(s.serviceType || 'hotel'),
      String(s.name || s.supplierName || '').trim(),
      String(s.location || s.region || '').trim(),
      String(s.priceSheetUrl || s.productLink || s.productSheetUrl || '').trim(),
      ps,
      classifyClientSupplierEmailGroup(s),
      isPilotSupplierClient(s) ? 'PILOT' : 'LIVE'
    ].map(escapeCsvCell).join(','));
  }
  return {
    rowCount: items.length,
    csv: lines.join('\n')
  };
}

/**
 * v6.9.5 (T23-M10) + v6.11.18 (T30-M06):
 * Mutually exclusive classification for Tab "Chưa làm giá" (excluding Pilot KS9001..KS9005).
 * - Guarantees 0% overlap between expiredPrice (PRICE_EXPIRED) and noWebPrice
 * - Splits missing_email into 2 strict sub-buckets: missingEmailTo (missing_to) vs needsReviewEmail (needs_review), excluding verified
 * - Exposes technicalReviewQueue (PRICE_SOURCE_UNKNOWN + PRICED_UNLINKED) separately
 */
export function classifyUnpricedSupplierBuckets(list = []) {
  const items = Array.isArray(list) ? list : [];
  const expiredPrice = [];
  const noWebPrice = [];
  const notPricedYet = [];
  const technicalReviewQueue = [];
  const missingEmail = [];
  const missingEmailTo = [];
  const needsReviewEmail = [];
  const verifiedEmail = [];
  let pilotExcludedCount = 0;
  const seen = new Set();

  for (const sup of items) {
    if (!sup || typeof sup !== 'object') continue;
    if (isPilotSupplierClient(sup)) {
      pilotExcludedCount += 1;
      continue;
    }
    const code = String(sup.supplierCode || sup.shortSupplierCode || '').trim().toUpperCase();
    if (code && seen.has(code)) continue;
    if (code) seen.add(code);

    const status = sup.priceSheetInfo?.status || resolveClientPriceSheetStatus(sup).status;
    if (status === SUPPLIER_PRICE_SHEET_STATUSES.PRICE_EXPIRED) {
      expiredPrice.push(sup);
    } else if (
      status !== SUPPLIER_PRICE_SHEET_STATUSES.HAS_PRICE_SHEET
      && status !== SUPPLIER_PRICE_SHEET_STATUSES.NO_PRICE_NEEDED
    ) {
      noWebPrice.push(sup);
      if (status === SUPPLIER_PRICE_SHEET_STATUSES.NOT_PRICED_YET) {
        notPricedYet.push(sup);
      } else if (
        status === SUPPLIER_PRICE_SHEET_STATUSES.PRICE_SOURCE_UNKNOWN
        || status === SUPPLIER_PRICE_SHEET_STATUSES.PRICED_UNLINKED
      ) {
        technicalReviewQueue.push(sup);
      }
    }

    const emailGroup = classifyClientSupplierEmailGroup(sup);
    if (emailGroup === 'missing_to') {
      missingEmail.push(sup);
      missingEmailTo.push(sup);
    } else if (emailGroup === 'needs_review') {
      needsReviewEmail.push(sup);
    } else {
      verifiedEmail.push(sup);
    }
  }

  return {
    expiredPrice,
    noWebPrice,
    notPricedYet,
    technicalReviewQueue,
    missingEmail,
    missingEmailTo,
    needsReviewEmail,
    verifiedEmail,
    pilotExcludedCount
  };
}

function ensureCommitStylesheet(doc) {
  const head = doc?.head || doc?.getElementsByTagName?.('head')?.[0];
  if (!head) return;
  if (!head.querySelector('link[data-tt-ops-css="ops-suppliers-commit"]') && !head.querySelector('link[href="./assets/ops-suppliers-commit.css"]')) {
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = './assets/ops-suppliers-commit.css';
    link.setAttribute('data-tt-ops-css', 'ops-suppliers-commit');
    head.appendChild(link);
  }
  let st = head.querySelector(`style[data-tt-ops-inline-style="${SUPPLIERS_6GRID_INLINE_STYLE_ID}"]`);
  if (!st) {
    st = doc.createElement('style');
    st.setAttribute('data-tt-ops-inline-style', SUPPLIERS_6GRID_INLINE_STYLE_ID);
    st.textContent = SUPPLIERS_6GRID_SCOPED_CSS;
    head.appendChild(st);
  }
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

function normalizeFold(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function formatShortDateVi(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
  if (!m) return String(iso || '');
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function createSvgIcon(doc, kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'tt-ol-icon-svg');

  const addPath = (d) => {
    const p = doc.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };
  const addCircle = (cx, cy, r, fill = 'none') => {
    const c = doc.createElementNS(ns, 'circle');
    c.setAttribute('cx', String(cx));
    c.setAttribute('cy', String(cy));
    c.setAttribute('r', String(r));
    if (fill !== 'none') {
      c.setAttribute('fill', fill);
      c.setAttribute('stroke', 'none');
    }
    svg.appendChild(c);
  };

  if (kind === 'search') {
    addCircle(9, 9, 5.5);
    addPath('M13.5 13.5L17 17');
  } else if (kind === 'refresh') {
    addPath('M16.5 10a6.5 6.5 0 1 1-1.9-4.6L16.5 7M16.5 3.5V7H13');
  } else if (kind === 'close') {
    addPath('M5.5 5.5l9 9M14.5 5.5l-9 9');
  } else if (kind === 'plus') {
    addPath('M10 4.5v11M4.5 10h11');
  } else if (kind === 'sync') {
    addPath('M4 7.5A6 6 0 0 1 14.5 5.2L16 6.8M16 4v2.8h-2.8');
    addPath('M16 12.5A6 6 0 0 1 5.5 14.8L4 13.2M4 16v-2.8h2.8');
  } else if (kind === 'check') {
    addPath('M4.5 10.5l3.5 3.5L15.5 6.5');
  } else if (kind === 'dots') {
    addCircle(4.5, 10, 1.5, 'currentColor');
    addCircle(10, 10, 1.5, 'currentColor');
    addCircle(15.5, 10, 1.5, 'currentColor');
  } else if (kind === 'mail') {
    addPath('M3.5 5.5h13v9h-13z');
    addPath('M3.5 6l6.5 5 6.5-5');
  } else if (kind === 'tag') {
    addPath('M3.5 10.2V4.5h5.7l7.3 7.3-5.7 5.7-7.3-7.3z');
    addCircle(7, 7.5, 1, 'currentColor');
  } else if (kind === 'calendar') {
    addPath('M4 5.5h12v11H4zM7 3.5v3M13 3.5v3M4 9h12');
  } else if (kind === 'chevron') {
    addPath('M7.5 5.5L12.5 10l-5 4.5');
  }
  return svg;
}

function extractDialablePhonesUi(rawText = '') {
  const clean = String(rawText || '').trim();
  if (!clean) return [];
  const matches = clean.match(/(?:\+84|0)(?:[\s.-]?\d){7,12}/g) || [];
  const out = [];
  const seen = new Set();
  for (const m of matches) {
    const display = m.trim().replace(/[.-]+$/, '');
    const tel = display.replace(/[\s.-]+/g, '');
    const digitsOnly = tel.replace(/\D/g, '');
    if (digitsOnly.length < 8 || digitsOnly.length > 15) continue;
    if (seen.has(tel)) continue;
    seen.add(tel);
    out.push({ display, tel });
  }
  return out;
}

function getContentOwnerFilterKeyUi(sup = {}) {
  const st = String(sup?.contentOwnerStatus || '').trim();
  if (st === 'unassigned' || (!st && !sup?.contentOwnerRaw)) return '__unassigned__';
  if (st === 'pending_verification') return '__pending_verification__';
  const sid = String(sup?.contentOwnerStaffId || '').trim().toUpperCase();
  if (sid) return `staff:${sid}`;
  const rawName = normalizeFold(sup?.contentOwnerName || sup?.contentOwnerRaw || '');
  return rawName ? `name:${rawName}` : '__unassigned__';
}

function normalizeSupplier(raw = {}) {
  const serviceTypeRaw = String(raw.serviceType || 'hotel').toLowerCase().trim();
  const serviceType = SERVICE_TYPE_MAP[serviceTypeRaw] ? serviceTypeRaw : 'other';
  const bookingEmail = String(raw.bookingEmail || raw.email || '').trim().toLowerCase();
  const bookingCcEmails = Array.isArray(raw.bookingCcEmails)
    ? raw.bookingCcEmails.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
    : [];
  const rawFundGroups = Array.isArray(raw.fundGroups) ? raw.fundGroups : [];
  const fundGroupSet = new Set();
  let sawLegacyCombined = false;
  for (const fg of rawFundGroups) {
    const k = normalizeFold(fg).replace(/[\s/-]+/g, '_');
    if (k === 'commit' || k === 'voucher' || k === 'top_account' || k === 'quy_om') {
      fundGroupSet.add(k);
    } else if (k === 'top_acc' || k === 'topaccount') {
      fundGroupSet.add('top_account');
    } else if (k === 'commit_voucher') {
      sawLegacyCombined = true;
    }
  }
  if (raw.hasCommit === true) fundGroupSet.add('commit');
  if (raw.hasVoucher === true) fundGroupSet.add('voucher');
  if (raw.hasTopAccount === true) fundGroupSet.add('top_account');
  if (raw.hasQuyOm === true || raw.allotmentEnabled === true) fundGroupSet.add('quy_om');
  if (raw.legacyCommitVoucherPending === true) sawLegacyCombined = true;
  if (raw.hasCommitVoucher === true && !fundGroupSet.has('commit') && !fundGroupSet.has('voucher') && !fundGroupSet.has('top_account')) {
    sawLegacyCombined = true;
  }

  const isPendingAmbiguous = raw.isPendingAmbiguous === true || raw.ambiguousPending === true;
  const orderedFunds = isPendingAmbiguous ? [] : FUND_GROUP_KEYS.filter((g) => fundGroupSet.has(g));
  const hasExplicitPublic = PUBLIC_FUND_GROUP_KEYS.some((g) => orderedFunds.includes(g));
  const legacyCommitVoucherPending = !isPendingAmbiguous && sawLegacyCombined && !hasExplicitPublic;
  const facilityId = String(raw.facilityId || raw.hotelId || raw.sourceFacilityId || '').trim();
  const catalogHotelId = String(raw.catalogHotelId || '').trim();
  const facilityLinkStatus = raw.facilityLinkStatus === 'unlinked'
    ? 'unlinked'
    : ((facilityId || catalogHotelId) ? 'linked' : 'unlinked');
  const rawEmailStatus = String(raw.emailVerifiedStatus || raw.emailStatus || '').trim();
  const sanitizedEmail = sanitizeSupplierBookingToAndCc(bookingEmail, bookingCcEmails);
  const emailVerifiedStatus = rawEmailStatus
    ? canonicalizeSupplierEmailStatus(rawEmailStatus, sanitizedEmail.to || bookingEmail)
    : (sanitizedEmail.to && raw.emailVerified === true ? 'Đã xác minh' : (bookingEmail ? 'Chờ xác minh' : 'Chưa có email'));

  const priceSheetInfo = resolveClientPriceSheetStatus(raw);
  const shortSupplierCode = String(raw.shortSupplierCode || '').trim().toUpperCase().replace(/[\s-]+/g, '');
  const phoneRawText = String(raw.phoneRawText ?? raw.phone ?? '').trim();
  const commitContactPhone = String(raw.commitContactPhone || '').trim();
  const secondaryContactPhone = String(raw.secondaryContactPhone || '').trim();
  const contentOwnerRaw = String(raw.contentOwnerRaw || '').trim();
  const contentOwnerStaffId = String(raw.contentOwnerStaffId || '').trim().toUpperCase();
  const contentOwnerName = String(raw.contentOwnerName || '').trim();
  const contentOwnerStatus = String(
    raw.contentOwnerStatus || (contentOwnerRaw ? 'pending_verification' : 'unassigned')
  ).trim();
  const contentOwnerStaffStatus = String(raw.contentOwnerStaffStatus || '').trim();
  const contentOwnerWarning = String(raw.contentOwnerWarning || '').trim();
  const contentOwnerLabel = String(
    raw.contentOwnerLabel
    || (contentOwnerStatus === 'unassigned'
      ? 'Chưa phân công'
      : (contentOwnerStatus === 'pending_verification'
        ? 'Chờ đối chiếu'
        : (contentOwnerName || contentOwnerRaw || 'Chưa phân công')))
  ).trim();

  return {
    ...raw,
    supplierCode: String(raw.supplierCode || raw.code || raw.id || '').trim().toUpperCase(),
    shortSupplierCode: SHORT_SUPPLIER_CODE_RE.test(shortSupplierCode) ? shortSupplierCode : '',
    legacySupplierCode: String(raw.legacySupplierCode || '').trim().toUpperCase(),
    facilityId,
    catalogHotelId,
    catalogHotelName: String(raw.catalogHotelName || '').trim(),
    facilityLinkStatus,
    ttksId: String(raw.ttksId || '').trim(),
    name: String(raw.name || raw.supplierName || raw.facilityName || '').trim(),
    serviceType,
    location: String(raw.region || raw.location || raw.province || raw.area || raw.address || '').trim(),
    phone: phoneRawText,
    phoneRawText,
    commitContactPhone,
    secondaryContactPhone,
    phoneNeedsReview: Boolean(raw.phoneNeedsReview === true),
    phoneReviewReason: String(raw.phoneReviewReason || '').trim(),
    phoneSource: String(raw.phoneSource || '').trim(),
    contentOwnerRaw,
    contentOwnerStaffId,
    contentOwnerName,
    contentOwnerStatus,
    contentOwnerStaffStatus,
    contentOwnerLabel,
    contentOwnerWarning,
    bookingEmail,
    bookingCcEmails,
    emailVerifiedStatus,
    emailVerified: Boolean(
      sanitizedEmail.to
      && (rawEmailStatus
        ? isAutoFillEligibleSupplierEmailStatus(emailVerifiedStatus)
        : raw.emailVerified === true)
    ),
    noPriceNeeded: raw.noPriceNeeded === true || priceSheetInfo.status === SUPPLIER_PRICE_SHEET_STATUSES.NO_PRICE_NEEDED,
    priceSheetStatus: priceSheetInfo.status,
    priceSheetLabel: priceSheetInfo.label,
    priceSheetUrl: priceSheetInfo.link,
    priceSheetInfo,
    fundGroups: orderedFunds,
    hasCommit: orderedFunds.includes('commit'),
    hasVoucher: orderedFunds.includes('voucher'),
    hasTopAccount: orderedFunds.includes('top_account'),
    hasQuyOm: orderedFunds.includes('quy_om'),
    hasCommitVoucher: hasExplicitPublic || legacyCommitVoucherPending,
    legacyCommitVoucherPending,
    isPendingAmbiguous,
    catalogHidden: Boolean(raw.catalogHidden === true || raw.isHiddenOnMasterSheet === true || raw.hiddenOnCatalog === true),
    notes: String(raw.notes || '').trim(),
    updatedAt: String(raw.updatedAt || raw.createdAt || '').trim()
  };
}

function normalizeAmbiguousEntry(raw = {}, idx = 0) {
  return {
    ...raw,
    entryId: String(raw.entryId || raw.id || `amb_${idx}`).trim(),
    name: String(raw.name || raw.sourceName || raw.facilityName || 'Cơ sở chưa rõ tên').trim(),
    facilityId: String(raw.facilityId || raw.sourceFacilityId || '').trim(),
    location: String(raw.region || raw.location || raw.province || raw.area || '').trim(),
    reason: String(raw.reason || 'Khớp tên mơ hồ hoặc thiếu mã cơ sở — cần Phòng Sản phẩm chọn hồ sơ chính xác.').trim(),
    candidates: Array.isArray(raw.candidates)
      ? raw.candidates
      : (Array.isArray(raw.candidateIds) ? raw.candidateIds : []),
    detectedAt: String(raw.detectedAt || raw.createdAt || '').trim()
  };
}

function mapCatalogHotelToFacility(h = {}) {
  const facilityId = String(h.facilityId || h.id || h.hotelId || h.slug || '').trim();
  const name = String(h.name || h.title || h.hotelName || '').trim();
  const location = String(h.location || h.province || h.area || h.city || h.address || '').trim();
  const bookingEmail = String(h.bookingEmail || '').trim().toLowerCase();
  if (!name && !facilityId) return null;
  return {
    facilityId,
    name: name || facilityId,
    region: location,
    location,
    serviceType: 'hotel',
    bookingEmail
  };
}

function detectCatalogHotels(ctx, params) {
  const candidates = [
    globalThis?.window?.CATALOG?.hotels,
    globalThis.__ttPortalCatalogHotels,
    ctx?.catalogHotels,
    params?.hotels
  ];
  for (const list of candidates) {
    if (Array.isArray(list) && list.length > 0) {
      return list.map(mapCatalogHotelToFacility).filter(Boolean);
    }
  }
  return [];
}

export function getVerificationStatus(sup = {}) {
  const rawEmail = String(sup?.bookingEmail || '').trim().toLowerCase();
  const rawStatus = String(sup?.emailVerifiedStatus || sup?.emailStatus || '').trim();
  if (!rawEmail) {
    return {
      key: 'no_email',
      label: canonicalizeSupplierEmailStatus(rawStatus, ''),
      cls: 'st-draft_unsent',
      autoFillEligible: false
    };
  }
  const sanitized = sanitizeSupplierBookingToAndCc(rawEmail, sup?.bookingCcEmails ?? sup?.bookingCcText ?? '');
  const canonicalStatus = rawStatus
    ? canonicalizeSupplierEmailStatus(rawStatus, sanitized.to || rawEmail)
    : (sup?.emailVerified === true ? 'Đã xác minh' : 'Chờ xác minh');
  const isEligible = Boolean(
    sanitized.to
    && (rawStatus ? isAutoFillEligibleSupplierEmailStatus(canonicalStatus) : sup?.emailVerified === true)
  );
  if (isEligible) {
    if (canonicalStatus === 'Chốt theo Sales') {
      return {
        key: 'sales_approved',
        label: 'Chốt theo Sales',
        cls: 'st-sales_approved',
        autoFillEligible: true
      };
    }
    return {
      key: 'verified',
      label: 'Đã xác minh',
      cls: 'st-confirmed',
      autoFillEligible: true
    };
  }
  return {
    key: 'unverified',
    label: canonicalStatus || 'Chờ xác minh',
    cls: 'st-waiting_supplier',
    autoFillEligible: false
  };
}

export function canManageSuppliers(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isCtv === true) return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'sales' || persona === 'ctv' || persona === 'accountant' || persona === 'accountant_tax' || persona === 'accountant_payment') {
    return false;
  }
  if (!persona && isCheckboxRbacSourceUi(actor.rbacSource)) {
    return Boolean(
      actor.isSuperAdmin === true
      || actor.canCreateEditSupplier === true
      || actor.canManageSuppliers === true
    );
  }
  const role = String(actor.staffRole || actor.role || actor.opsRole || '').trim().toLowerCase();
  if (
    (role === 'sales' || role === 'ctv')
    && actor.isSuperAdmin !== true
    && actor.isAdmin !== true
    && actor.isProduct !== true
  ) {
    return false;
  }
  return Boolean(
    actor.isSuperAdmin === true ||
    actor.isAdmin === true ||
    actor.isFounder === true ||
    actor.isProduct === true ||
    ['super_admin', 'admin', 'founder', 'director', 'agm', 'product', 'ops_product', 'product_manager', 'phong_san_pham'].includes(role) ||
    actor.permissions?.ops_suppliers === true ||
    actor.permissions?.edit_hotel_sync === true
  );
}

function parsePilot3ColText(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  const rows = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let cols;
    if (trimmed.includes('\t')) cols = trimmed.split('\t');
    else if (trimmed.includes('|')) cols = trimmed.split('|');
    else if (trimmed.includes(';')) cols = trimmed.split(';');
    else cols = trimmed.split(',');
    const clean = cols.map((c) => c.trim().replace(/^["']|["']$/g, '').trim());
    const code = clean[0] || '';
    const name = clean.length >= 3 ? (clean[1] || '') : '';
    const email = clean.length >= 3 ? (clean[2] || '') : (clean[1] || '');
    const codeFold = normalizeFold(code);
    if ((codeFold === 'ma ncc' || codeFold === 'mancc' || codeFold === 'suppliercode') && normalizeFold(email).includes('email')) {
      continue;
    }
    rows.push({ supplierCode: code, name, bookingEmail: email });
  }
  return rows;
}

function parseIntegratedAToIText(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  const rows = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let cols;
    if (line.includes('\t')) cols = line.split('\t');
    else if (line.includes('|')) cols = line.split('|');
    else cols = line.split(',');
    // Strictly slice A..I (9 columns) — Column J (index 9+) is HARD DROPPED
    const c = cols.slice(0, 9).map((x) => x.trim().replace(/^["']|["']$/g, '').trim());
    const codeFold = normalizeFold(c[0] || '').replace(/[^a-z0-9]+/g, '');
    if ((codeFold === 'mancc' || codeFold === 'suppliercode') && normalizeFold(c[4] || '').includes('email')) {
      continue;
    }
    rows.push({
      supplierCode: c[0] || '',
      supplierName: c[1] || '',
      area: c[2] || '',
      serviceType: c[3] || '',
      bookingEmail: c[4] || '',
      bookingCcEmails: c[5] || '',
      emailVerifiedStatus: c[6] || '',
      ttksId: c[7] || '',
      facilityId: c[8] || ''
    });
  }
  return rows;
}

function escapeCsvCell(val) {
  const s = String(val ?? '');
  const guarded = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",\r\n]/.test(guarded)) return `"${guarded.replace(/"/g, '""')}"`;
  return guarded;
}

function parseInitialFundGroups(raw) {
  if (!raw || raw === 'all') return [];
  const arr = Array.isArray(raw) ? raw : String(raw).split(/[,;]/);
  const out = [];
  for (const x of arr) {
    const v = normalizeFold(x).replace(/[\s/-]+/g, '_');
    const tok = (v === 'top_acc' || v === 'topaccount') ? 'top_account' : v;
    if ((FUND_GROUP_KEYS.includes(tok) || tok === 'commit_voucher') && !out.includes(tok)) {
      out.push(tok);
    }
  }
  return out;
}

export async function renderOpsSuppliersView(hostEl, ctx = {}, params = {}) {
  if (!hostEl) return { destroy() {} };

  if (typeof hostEl.__ttSuppliersCleanup === 'function') {
    hostEl.__ttSuppliersCleanup();
    hostEl.__ttSuppliersCleanup = null;
  }

  const doc = ctx.doc || hostEl.ownerDocument || document;
  ensureCommitStylesheet(doc);
  const actor = ctx?.bootstrap?.actor || ctx?.actor || {};
  const client = ctx?.client || null;
  const isPersonaReadOnly = Boolean(
    actor.isPilotPersonaReadOnly === true
    || actor.isPersonaReadOnly === true
    || actor.pilotPersonaActive === 'accountant'
    || actor.pilotPersonaActive === 'accountant_tax'
    || actor.pilotPersonaActive === 'accountant_payment'
    || actor.pilotPersonaActive === 'founder'
    || actor.pilotPersonaActive === 'sales'
    || actor.pilotPersonaActive === 'ctv'
  );
  const canEdit = canManageSuppliers(actor);
  const canCreateSupplier = canEdit && !isPersonaReadOnly;
  const canSeeSyncTools = canSeeSupplierSyncTools(actor);
  const canSync4TabSheet = canEdit && !isPersonaReadOnly;
  const actorRoleLower = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const canSyncSupplierEmailsFromSheet = Boolean(
    !isPersonaReadOnly
    && actor.isCtv !== true
    && actorRoleLower !== 'sales'
    && actorRoleLower !== 'ctv'
    && (
      actor.isSuperAdmin === true
      || actor.isAdmin === true
      || actor.isFounder === true
      || actor.isFounderViewer === true
      || actor.isProduct === true
      || ['super_admin', 'admin', 'founder', 'director', 'agm', 'product', 'ops_product'].includes(actorRoleLower)
    )
  );
  const canViewSupplierPhoneInternal = Boolean(
    actor.isCtv !== true
    && actorRoleLower !== 'ctv'
    && actorRoleLower !== 'collaborator'
    && actor.pilotPersonaActive !== 'ctv'
  );
  const accountingSubrole = resolveClientAccountingSubrole(actor);
  const isCheckbox76 = isCheckboxRbacSourceUi(actor.rbacSource) && !actor.pilotPersonaActive;
  const isPaymentAccountant = accountingSubrole === 'accountant_payment';
  const canViewFundFinance = canAccessSupplierFundFinance(actor);
  const canMutateFundFinance = !isPersonaReadOnly && (
    isCheckbox76
      ? Boolean(actor.isSuperAdmin === true || actor.canManageSupplierFundDeposit === true || actor.canApproveDisbursement === true)
      : (canViewFundFinance && !isPaymentAccountant)
  );
  const canCreateCommitContract = !isPersonaReadOnly && (
    isCheckbox76
      ? Boolean(actor.isSuperAdmin === true || actor.canManageCommitCatalog === true || actor.canManageSupplierFundDeposit === true || canCreateSupplier)
      : (!isPaymentAccountant && (canMutateFundFinance || canCreateSupplier))
  );
  const canImportVoucherWarehouse = !isPersonaReadOnly && (
    isCheckbox76
      ? Boolean(actor.isSuperAdmin === true || actor.canManageSupplierVouchers === true || actor.canManageSupplierFundDeposit === true)
      : (!isPaymentAccountant && (
        actor.isSuperAdmin === true
        || actor.isFounder === true
        || accountingSubrole === 'accountant_general'
        || actor?.permissions?.col_BM === true
        || canMutateFundFinance
      ))
  );
  const canReviewVoucherRefund = canReviewCancelledSupplierVoucher(actor) && !isPersonaReadOnly;
  const canViewSupplierCredits = canAccessSupplierCreditUi(actor);
  const canCreateSupplierCredits = !isPersonaReadOnly && (
    isCheckbox76
      ? Boolean(actor.isSuperAdmin === true || actor.canManageSupplierCreditOffset === true || actor.canApproveDisbursement === true)
      : (
        actor.isSuperAdmin === true
        || actor.isFounder === true
        || accountingSubrole === 'accountant_general'
        || actor?.permissions?.col_BN === true
      )
  );
  const canProposeSupplierCredits = canProposeSupplierCreditOffsetUi(actor);
  const canApproveSupplierCredits = canApproveSupplierCreditOffsetUi(actor);
  const actorEmailLower = String(actor.email || '').trim().toLowerCase();

  const wantsCreditMode = (
    params?.mode === 'credit_offset'
    || params?.subview === 'credit_offset'
    || params?.mode === 'supplier_credits'
    || params?.subview === 'supplier_credits'
    || params?.tab === 'credits'
    || params?.subTab === 'supplier_credits'
  ) && canViewSupplierCredits;

  const initialMode = wantsCreditMode
    ? 'credit_offset'
    : ((params?.mode === 'fund_voucher' || params?.subview === 'fund_voucher')
      ? 'fund_voucher'
      : (params?.mode === 'unpriced' || params?.subview === 'unpriced'
        ? 'unpriced'
        : (params?.mode === 'commit_top_acc'
          ? 'commit_top_acc'
          : (params?.mode === 'ambiguous'
            ? 'ambiguous'
            : (params?.mode === 'commit_2027' || params?.mode === 'nights' ? 'commit_2027' : 'directory')))));

  const resolvedMoneyFundSubView = !canViewFundFinance
    ? 'overview'
    : (params?.fundSubView === 'tingee' || params?.subview === 'tingee' || params?.tingeeMode === true
      ? 'tingee'
      : (params?.fundSubView === 'commit_detail' || params?.subview === 'commit_detail' || params?.commitDetailMode === true
        ? 'commit_detail'
        : (params?.agkkMode === true || params?.fundSubView === 'agkk' || params?.subview === 'agkk' || Boolean(params?.agkkSupplier)
          ? 'agkk'
          : 'overview')));

  const state = {
    mode: initialMode,
    q: String(params?.q || ''),
    serviceType: String(params?.serviceType || 'all'),
    verifyFilter: String(params?.verifyFilter || 'all'),
    priceSheetFilter: String(params?.priceSheetFilter || 'all'),
    contentOwnerFilter: String(params?.contentOwnerFilter || 'all'),
    fundGroups: parseInitialFundGroups(params?.fundGroup ?? params?.fundGroups),
    commitTopAccFilter: 'all',
    unpricedSubTab: 'expired_price',
    commitSubTab: 'summary',
    commitYear: '2027',
    commitGroupFilter: 'all',
    commitRegionFilter: 'all',
    commitUnitFilter: 'all',
    commitQuery: '',
    fundVoucherTab: canViewFundFinance
      ? (params?.fundTab === 'voucher' ? 'voucher' : 'money_fund')
      : 'voucher',
    moneyFundSubView: resolvedMoneyFundSubView,
    agkkSupplier: String(params?.agkkSupplier || 'AG').trim().toUpperCase() === 'KK' ? 'KK' : 'AG',
    agkkTab: params?.agkkTab === 'reconcile' ? 'reconcile' : 'history',
    agkkPeriod: /^\d{4}-\d{2}$/.test(String(params?.agkkPeriod || '').trim())
      ? String(params.agkkPeriod).trim()
      : '2027-01',
    agkkHistoryQuery: '',
    agkkHistoryTypeFilter: 'all',
    agkkHistoryFilterOpen: false,
    agkkShowAllTx: false,
    agkkReconcileQuery: '',
    agkkReconcileStatusFilter: 'all',
    agkkReconcileFilterOpen: false,
    agkkShowAllMatched: false,
    tingeeTab: params?.tingeeTab === 'topup' ? 'topup' : 'qr_collection',
    tingeeQuery: '',
    commitDepositContractId: String(params?.commitContractId || ''),
    commitDepositTab: params?.commitDepositTab === 'self_deposit' ? 'self_deposit' : 'joint_deposit',
    sfvQuery: '',
    sfvFundType: 'all',
    sfvStatus: 'all',
    sfvFilterOpen: false,
    sfvVoucherQuery: '',
    sfvVoucherSupplier: 'all',
    sfvVoucherStatus: 'all',
    sfvVoucherFilterOpen: false,
    ctQuery: '',
    ctSupplierCode: 'all',
    ctTypeFilter: 'all',
    ctExpiringOnly: false,
    ctFilterOpen: false,
    ctDetailCreditCode: String(params?.creditCode || '').trim().toUpperCase(),
    ctShowPendingList: false,
    ctShowDetailAudit: false,
    filterOpen: false
  };

  let sfvState = {
    loading: false,
    loadedOnce: false,
    error: '',
    funds: [],
    unverifiedProfiles: SUPPLIER_FUND_DEFAULT_UNVERIFIED_PROFILES.map((p) => ({ ...p })),
    commitContracts: [],
    vouchers: [],
    sheetSyncPreview: null,
    sheetSyncLoading: false
  };

  let tingeeState = {
    loading: false,
    loadedOnce: false,
    error: '',
    hasData: false,
    reconcileLoading: false,
    reconcileBanner: null,
    summary: {
      reconciledPaidVnd: null,
      totalGrantedCount: null,
      usedCount: null,
      activeRemainingCount: null
    },
    qrItems: [],
    topupItems: []
  };

  let agkkState = {
    loading: false,
    loadedKey: '',
    error: '',
    dataEnv: 'pilot',
    hasData: false,
    emptyStateLabel: 'Chưa có dữ liệu',
    supplier: {
      ...AGKK_FUND_UI_CONSTANTS.suppliers.AG,
      sheetId: AGKK_FUND_UI_CONSTANTS.sheetId,
      sheetUrl: buildAgKkSheetUrlUi('AG')
    },
    summary: {
      openingBalanceVnd: null,
      topupVnd: null,
      allocatedVnd: null,
      refundAllocationVnd: null,
      supplierRefundVnd: null,
      netAdjustmentVnd: null,
      closingBalanceVnd: null,
      supplierReportedBalanceVnd: null,
      balanceDiffVnd: null,
      pendingReconcileCount: 0,
      matchedReconcileCount: 0
    },
    bankVerification: {
      isBankUnverified: true,
      liveWriteLocked: false,
      pilotBypass: false,
      verificationStatus: 'UNVERIFIED',
      warningMessage: ''
    },
    canMutate: canMutateFundFinance,
    canMutateRole: canMutateFundFinance,
    transactions: [],
    reconcileItems: [],
    reconcileCounts: { total: 0, matched: 0, pending: 0 },
    supplierReport: null
  };

  let creditState = {
    loading: false,
    loadedOnce: false,
    error: '',
    credits: [],
    proposals: [],
    bySupplier: [],
    companyWideSummary: {
      totalCreditsCount: 0,
      totalOpeningVnd: 0,
      totalAdditionsVnd: 0,
      totalAllocatedVnd: 0,
      totalRefundedVnd: 0,
      totalRemainingVnd: 0,
      totalPendingOffsetVnd: 0,
      pendingProposalsCount: 0,
      expiringSoonCount: 0
    },
    sheetSyncLoading: false,
    sheetSyncBanner: null
  };

  const pageState = createOpsPageSizeState({ defaultSize: getDefaultSupplierPageSize(doc), batchSize: 100 });

  let suppliers = [];
  let ambiguousQueue = [];
  let serverStats = {
    totalFacilities: 0,
    codedCount: 0,
    missingBookingEmailCount: 0,
    legacyCodeCount: 0
  };
  let isLoading = true;
  let errorMsg = '';
  let commit2027Board = null;
  let commit2027Loading = false;
  let commit2027Error = '';
  let commit2027LoadedOnce = false;
  let destroyed = false;
  let activeModal = null;
  let activeSubModal = null;
  let activeDetailDatePicker = null;
  let activeRowMenu = null;

  let m06AuditState = {
    loading: false,
    loaded: false,
    error: '',
    data: null,
    activeGroup: '' // '' | 'missing_price' | 'expired_price' | 'pending_tech_mapping' | 'missing_to' | 'unverified_to' | 'verified_to'
  };

  const toast = (msg, type = 'info') => {
    if (typeof ctx.onToast === 'function') ctx.onToast(msg, type);
  };

  const closeActiveRowMenu = () => {
    if (!activeRowMenu) return;
    try {
      if (activeRowMenu.menu) activeRowMenu.menu.hidden = true;
      if (activeRowMenu.trigger) activeRowMenu.trigger.setAttribute('aria-expanded', 'false');
      if (activeRowMenu.wrap) activeRowMenu.wrap.classList.remove('is-open');
      if (activeRowMenu.row) activeRowMenu.row.classList.remove('has-open-menu');
    } catch (_) {}
    activeRowMenu = null;
  };

  const destroyDetailDatePicker = () => {
    if (activeDetailDatePicker && typeof activeDetailDatePicker.destroy === 'function') {
      try { activeDetailDatePicker.destroy(); } catch (_) {}
    }
    activeDetailDatePicker = null;
  };

  const closeSubModal = () => {
    if (activeSubModal && activeSubModal.parentNode) {
      activeSubModal.parentNode.removeChild(activeSubModal);
    }
    activeSubModal = null;
  };

  const closeModal = () => {
    closeSubModal();
    destroyDetailDatePicker();
    if (activeModal && activeModal.parentNode) {
      activeModal.parentNode.removeChild(activeModal);
    }
    activeModal = null;
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      if (activeSubModal) closeSubModal();
      else if (activeModal) closeModal();
      else if (activeRowMenu) {
        const triggerBtn = activeRowMenu.trigger;
        closeActiveRowMenu();
        try {
          if (triggerBtn && typeof triggerBtn.focus === 'function') triggerBtn.focus();
        } catch (_) {}
      }
    }
  };
  doc.addEventListener('keydown', handleKeyDown);

  const handleDocClick = (e) => {
    if (!activeRowMenu) return;
    if (activeRowMenu.wrap && e?.target && activeRowMenu.wrap.contains(e.target)) return;
    closeActiveRowMenu();
  };
  doc.addEventListener('click', handleDocClick);

  const cleanup = () => {
    destroyed = true;
    closeActiveRowMenu();
    closeModal();
    doc.removeEventListener('keydown', handleKeyDown);
    doc.removeEventListener('click', handleDocClick);
  };
  hostEl.__ttSuppliersCleanup = cleanup;

  hostEl.innerHTML = '';
  const root = el(doc, 'section', 'tt-ops-ls-wrap tt-sup-root');
  root.setAttribute('data-ops-view', 'suppliers');
  root.setAttribute('data-ops-contract', OPS_SUPPLIERS_CONTRACT_VER);
  hostEl.appendChild(root);

  // T24-M07 (IMG_10): Compact Smart Header — Title + LIVE pill slot + Subtitle on left; ONLY '+ Tạo NCC' on right
  const head = el(doc, 'header', 'tt-sup-head-v2');
  const headLeft = el(doc, 'div', 'tt-sup-head-left');
  const titleRow = el(doc, 'div', 'tt-sup-title-row');
  titleRow.appendChild(el(doc, 'h1', 'tt-sup-title-single', 'Nhà cung cấp'));
  const livePillSlot = el(doc, 'span', 'tt-sup-live-pill-slot');
  livePillSlot.setAttribute('data-ops-live-pill-slot', '1');
  livePillSlot.hidden = true;
  livePillSlot.style.display = 'none';
  titleRow.appendChild(livePillSlot);
  headLeft.appendChild(titleRow);
  headLeft.appendChild(el(doc, 'p', 'tt-sup-subtitle', 'Quản lý sản phẩm & nguồn hàng'));
  head.appendChild(headLeft);

  const headActions = el(doc, 'div', 'tt-sup-head-actions-v2');
  const guideBtn = el(doc, 'button', 'tt-ol-help-btn', '?');
  guideBtn.type = 'button';
  guideBtn.setAttribute('data-action', 'open-role-guide');
  guideBtn.setAttribute('data-guide-trigger', 'suppliers');
  guideBtn.setAttribute('aria-label', 'Hướng dẫn màn Nhà cung cấp');
  guideBtn.setAttribute('title', 'Hướng dẫn màn Nhà cung cấp');
  guideBtn.addEventListener('click', (ev) => {
    if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
    if (typeof ctx.openRoleGuide === 'function') ctx.openRoleGuide();
  });
  headActions.appendChild(guideBtn);
  if (canCreateSupplier) {
    const createBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-sup-add-btn', '+ Tạo NCC');
    createBtn.type = 'button';
    createBtn.setAttribute('data-sup-action', 'create');
    createBtn.setAttribute('data-sup-create-outside-grid', 'true');
    createBtn.addEventListener('click', () => {
      openSupplierModal(null);
    });
    headActions.appendChild(createBtn);
  }
  head.appendChild(headActions);
  root.appendChild(head);

  // 3 Summary KPI badges slot (Tổng cơ sở | Đã có mã | Thiếu email — 100% dynamic)
  const kpiSlot = el(doc, 'div', 'tt-sup-kpis tt-sup-kpis-3');
  root.appendChild(kpiSlot);

  // Surface
  const surface = el(doc, 'div', 'tt-ol-surface');
  root.appendChild(surface);

  // 6-button Mode Bar: 2x3 Grid on Mobile (< 1024px), single 6x1 horizontal row on Desktop (>= 1024px) via responsive CSS
  const modeBar = el(doc, 'div', 'tt-sup-mode-tabs tt-sup-grid-2x3');
  modeBar.setAttribute('data-sup-6grid', '2x3');
  modeBar.setAttribute('data-sup-desktop-tabs', '6x1');
  surface.appendChild(modeBar);

  // Meta / Directory title + Page-size row (placed directly above Search + Filter per IMG_10)
  const metaRow = el(doc, 'div', 'tt-ol-meta-row tt-sup-dir-meta-row');
  surface.appendChild(metaRow);

  // Directory filters slot (Search + Bộ lọc row + collapsible Filter Panel)
  const filterSlot = el(doc, 'div', 'tt-sup-filter-slot');
  surface.appendChild(filterSlot);

  // T24-M07 [7.1 A]: Technical Sync & Audit Accordion ('Đồng bộ & kiểm tra')
  // Strictly OMITTED from DOM (=== null) for Sales / Pilot Persona Sales / CTV; closed by default with 0 auto-sync on open
  let syncAccordionHost = null;
  let syncAccordionEl = null;
  let syncPendingBadgeEl = null;
  let syncToolsSlot = null;
  let ambNoticeSlot = null;
  let prefixAuditSlot = null;
  let sync4TabSlot = null;

  if (canSeeSyncTools) {
    syncAccordionHost = el(doc, 'div', 'tt-sup-sync-host');
    syncAccordionEl = doc.createElement('details');
    syncAccordionEl.className = 'tt-sup-sync-accordion';
    syncAccordionEl.setAttribute('data-supplier-sync-accordion', '1');
    syncAccordionEl.open = false;

    const summaryEl = doc.createElement('summary');
    summaryEl.className = 'tt-sup-sync-summary';
    summaryEl.setAttribute('data-sup-sync-summary', '1');
    summaryEl.appendChild(el(doc, 'span', 'tt-sup-sync-title', 'Đồng bộ & kiểm tra'));

    const summaryRight = el(doc, 'span', 'tt-sup-sync-summary-right');
    syncPendingBadgeEl = el(doc, 'span', 'tt-sup-sync-badge', '0 chờ rà');
    syncPendingBadgeEl.setAttribute('data-sup-sync-pending-badge', '1');
    summaryRight.appendChild(syncPendingBadgeEl);

    const chevWrap = el(doc, 'span', 'tt-sup-sync-chevron');
    chevWrap.appendChild(createSvgIcon(doc, 'chevron'));
    summaryRight.appendChild(chevWrap);
    summaryEl.appendChild(summaryRight);
    syncAccordionEl.appendChild(summaryEl);

    const syncBody = el(doc, 'div', 'tt-sup-sync-body');
    syncBody.setAttribute('data-sup-sync-body', '1');

    syncToolsSlot = el(doc, 'div', 'tt-sup-sync-tools');
    syncBody.appendChild(syncToolsSlot);

    ambNoticeSlot = el(doc, 'div');
    ambNoticeSlot.hidden = true;
    syncBody.appendChild(ambNoticeSlot);

    prefixAuditSlot = el(doc, 'section', 'tt-ol-surface tt-sup-prefix-audit-panel');
    prefixAuditSlot.setAttribute('data-supplier-prefix-audit', '1');
    prefixAuditSlot.hidden = true;
    prefixAuditSlot.style.padding = '12px 14px';
    syncBody.appendChild(prefixAuditSlot);

    sync4TabSlot = el(doc, 'section', 'tt-ol-surface tt-sup-4tab-sync-panel');
    sync4TabSlot.setAttribute('data-supplier-4tab-sync', '1');
    sync4TabSlot.style.padding = '12px 14px';
    syncBody.appendChild(sync4TabSlot);

    syncAccordionEl.appendChild(syncBody);
    syncAccordionHost.appendChild(syncAccordionEl);
    surface.appendChild(syncAccordionHost);
  }

  // Body content slots
  const commit2027Slot = el(doc, 'div', 'tt-c27-slot');
  commit2027Slot.hidden = true;
  surface.appendChild(commit2027Slot);

  const unpricedSlot = el(doc, 'section', 'tt-sup-unpriced-slot');
  unpricedSlot.setAttribute('data-supplier-subview', 'unpriced');
  unpricedSlot.hidden = true;
  surface.appendChild(unpricedSlot);

  const fundVoucherSlot = el(doc, 'section', 'tt-sfv-slot');
  fundVoucherSlot.setAttribute('data-supplier-subview', 'fund_voucher');
  fundVoucherSlot.hidden = true;
  surface.appendChild(fundVoucherSlot);

  const creditOffsetSlot = el(doc, 'section', 'tt-sfv-slot');
  creditOffsetSlot.setAttribute('data-supplier-subview', 'credit_offset');
  creditOffsetSlot.hidden = true;
  surface.appendChild(creditOffsetSlot);

  const bodySlot = el(doc, 'div', 'tt-sup-body-slot');
  surface.appendChild(bodySlot);

  // Pager slot
  const pagerSlot = el(doc, 'div', 'tt-sup-pager-slot');
  surface.appendChild(pagerSlot);

  function renderSyncAccordionControls() {
    if (!canSeeSyncTools || !syncAccordionEl || !syncToolsSlot || !syncPendingBadgeEl) return;
    const pendingCount = computeSupplierReviewPendingCount(suppliers, ambiguousQueue);
    syncPendingBadgeEl.textContent = `${pendingCount} chờ rà`;
    syncPendingBadgeEl.setAttribute('data-pending-count', String(pendingCount));
    syncPendingBadgeEl.className = `tt-sup-sync-badge${pendingCount === 0 ? ' is-clean' : ''}`;
    syncPendingBadgeEl.setAttribute(
      'title',
      'Số hồ sơ thiếu/chờ xác minh email, chưa ghép cơ sở/bảng giá hoặc đang nằm trong hàng đợi mơ hồ'
    );

    syncToolsSlot.innerHTML = '';
    const addToolBtn = (iconKind, label, actionAttr, onClick, badgeCount = 0) => {
      const btn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm');
      btn.type = 'button';
      if (actionAttr) btn.setAttribute('data-sup-action', actionAttr);
      btn.appendChild(createSvgIcon(doc, iconKind));
      btn.appendChild(doc.createTextNode(label));
      if (badgeCount > 0) {
        btn.appendChild(el(doc, 'span', 'tt-sup-menu-pill', String(badgeCount)));
      }
      btn.addEventListener('click', onClick);
      syncToolsSlot.appendChild(btn);
    };

    addToolBtn('tag', 'Xem trước ánh xạ mã NCC', 'preview-code-mapping', () => openCodeMappingPreviewModal());
    addToolBtn('tag', 'Đối chiếu tiền tố Mã NCC', 'prefix-audit', () => openPrefixAuditPanel());
    addToolBtn('tag', 'Xuất bảng ánh xạ NCC', 'export-facility-mapping', () => openExportFacilityMappingModal());
    addToolBtn('sync', 'Đồng bộ 7 NCC Vé (NCC DỊCH VỤ & EMAIL)', 'preview-service-suppliers-sync', () => openServiceSuppliersSyncPreviewModal());
    if (canEdit && typeof client?.syncKsToanQuocColS === 'function') {
      addToolBtn('sync', 'Đồng bộ cột S (KS TOÀN QUỐC & Hoiana)', 'sync-ks-col-s', async () => {
        try {
          toast('Đang đối chiếu cột S (KS TOÀN QUỐC) & Hoiana Residences...', 'info');
          const res = await client.syncKsToanQuocColS({ dryRun: false });
          if (!res || res.ok === false) throw new Error(res?.message || res?.error || 'Đồng bộ cột S thất bại.');
          toast(`Đã ghi ${Number(res.matchedCount || 0)} mã vào cột S (KS TOÀN QUỐC), bổ sung ${Number(res.emailAppendedCount || 0)} hồ sơ vào EMAIL NCC, còn ${Number(res.unmatchedCount || 0)} dòng chưa khớp.`, 'success');
          await loadSuppliers();
        } catch (err) {
          toast(err?.message || 'Không thể đồng bộ cột S (KS TOÀN QUỐC).', 'error');
        }
      });
    }
    if (canEdit && typeof client?.syncEmailNccFromSheet === 'function') {
      addToolBtn('mail', 'Đồng bộ Email NCC từ Sheet (E/F/G)', 'sync-email-ncc-sheet', async () => {
        try {
          toast('Đang đọc cột E/F/G từ EMAIL NHÀ CUNG CẤP...', 'info');
          const res = await client.syncEmailNccFromSheet({ dryRun: false });
          if (!res || res.ok === false) throw new Error(res?.message || res?.error || 'Đồng bộ Email NCC thất bại.');
          toast(`Đã cập nhật Email/trạng thái cho ${Number(res.updatedCount || 0)} NCC từ Sheet (khớp A + I).`, 'success');
          await loadSuppliers();
        } catch (err) {
          toast(err?.message || 'Không thể đồng bộ Email NCC từ Sheet.', 'error');
        }
      });
    }
    addToolBtn('refresh', 'Tải lại danh mục', 'refresh-suppliers', () => loadSuppliers());

    const isPilotDataEnv = String(ctx?.activeDataEnv || ctx?.dataEnv || 'live').trim().toLowerCase() === 'pilot';
    if (canEdit) {
      addToolBtn('sync', 'Ghép danh mục bảng giá (1-1)', 'auto-link-catalog', () => openAutoLinkCatalogModal());
      addToolBtn('mail', 'Nhập Email tích hợp (Cột A..I)', 'import-email-a-i', () => openIntegratedEmailImportModal());
      if (isPilotDataEnv) {
        addToolBtn('sync', 'Đồng bộ thử NCC từ Danh mục (Pilot)', 'pilot-catalog-sync', () => openPilotCatalogSyncModal());
        addToolBtn('mail', 'Nhập Email NCC Pilot (3 cột)', 'import-email-3col', () => openPilotEmailImportModal());
        addToolBtn('tag', 'Chuẩn hóa mã NCC (KS..KHAC)', 'migrate-codes', () => openMigrateCodesModal(), serverStats.legacyCodeCount);
        addToolBtn('sync', 'Khởi tạo / Đồng bộ cơ sở', 'seed-suppliers', () => openSeedModal());
      }
    }
    if (ambiguousQueue.length > 0) {
      addToolBtn('tag', 'Hàng đợi khớp mơ hồ', 'open-ambiguous-queue', () => {
        state.mode = 'ambiguous';
        renderAll();
      }, ambiguousQueue.length);
    }
  }

  let prefixAuditState = { open: false, loading: false, error: '', data: null };
  let sync4TabState = { loading: false, mode: '', error: '', result: null };
  let sync11BlocksState = { loading: false, error: '', result: null };
  let priceAuditState = { running: false, progressText: '', error: '', lastResult: null };
  let syncEmailSheetState = { loading: false, error: '', bannerText: '', result: null };

  async function copyPlainText(text, successMsg) {
    const clean = String(text || '');
    if (!clean) return;
    try {
      if (globalThis.navigator?.clipboard && typeof globalThis.navigator.clipboard.writeText === 'function') {
        await globalThis.navigator.clipboard.writeText(clean);
        toast(successMsg, 'success');
        return;
      }
    } catch (_) {}
    try {
      const ta = doc.createElement('textarea');
      ta.value = clean;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      doc.body.appendChild(ta);
      ta.select();
      doc.execCommand?.('copy');
      if (ta.parentNode) ta.parentNode.removeChild(ta);
      toast(successMsg, 'success');
    } catch (_) {
      toast('Không thể sao chép tự động — vui lòng chọn thủ công.', 'warning');
    }
  }

  function renderPrefixAuditPanel() {
    if (!canSeeSyncTools || !prefixAuditSlot) return;
    prefixAuditSlot.innerHTML = '';
    prefixAuditSlot.hidden = !prefixAuditState.open;
    if (!prefixAuditState.open) return;

    const headRow = el(doc, 'div', 'tt-ol-head-actions');
    headRow.style.justifyContent = 'space-between';
    headRow.style.alignItems = 'center';
    headRow.style.marginBottom = '8px';

    const titleWrap = el(doc, 'div');
    titleWrap.appendChild(el(doc, 'strong', '', 'Đối chiếu tiền tố Mã NCC'));
    headRow.appendChild(titleWrap);

    const actionsWrap = el(doc, 'div', 'tt-ol-head-actions');
    if (prefixAuditState.data?.summaryText) {
      const copyBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Sao chép tóm tắt cho Chị Linh');
      copyBtn.type = 'button';
      copyBtn.setAttribute('data-action', 'copy-prefix-audit-summary');
      copyBtn.addEventListener('click', () => {
        copyPlainText(prefixAuditState.data.summaryText, 'Đã sao chép bảng đối chiếu tiền tố Mã NCC cho Chị Linh.');
      });
      actionsWrap.appendChild(copyBtn);
    }
    const closePanelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    closePanelBtn.type = 'button';
    closePanelBtn.setAttribute('data-action', 'close-prefix-audit');
    closePanelBtn.addEventListener('click', () => {
      prefixAuditState.open = false;
      renderPrefixAuditPanel();
    });
    actionsWrap.appendChild(closePanelBtn);
    headRow.appendChild(actionsWrap);
    prefixAuditSlot.appendChild(headRow);

    if (prefixAuditState.loading) {
      prefixAuditSlot.appendChild(el(doc, 'div', 'tt-ol-note-box', 'Đang đối chiếu tiền tố Mã NCC từ dữ liệu Live...'));
      return;
    }
    if (prefixAuditState.error) {
      const errBox = el(doc, 'div', 'tt-ol-note-box', prefixAuditState.error);
      errBox.style.color = '#B91C1C';
      prefixAuditSlot.appendChild(errBox);
      return;
    }

    const d = prefixAuditState.data || {};
    const prefixes = Array.isArray(d.prefixes) ? d.prefixes : [];
    const preserveNoDash = d.preserveNoDashCodes !== false;

    const proofBox = el(
      doc,
      'div',
      'tt-ol-note-box',
      `Tổng ${Number(d.totalSuppliers ?? suppliers.length)} NCC · ${preserveNoDash ? 'Bảo toàn 100% mã không gạch ngang (KS001...) & toàn bộ mã đang chạy Live — tuyệt đối không tự đánh số lại.' : 'Đang đối chiếu mã NCC.'}`
    );
    proofBox.setAttribute('data-prefix-audit-preserve-proof', preserveNoDash ? '1' : '0');
    proofBox.style.marginBottom = '8px';
    prefixAuditSlot.appendChild(proofBox);

    if (prefixes.length > 0) {
      const tblWrap = el(doc, 'div', 'tt-import-preview-wrap');
      const tbl = el(doc, 'table', 'tt-ol-table');
      tbl.setAttribute('data-prefix-audit-table', '1');
      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      for (const h of ['Tiền tố', 'Tổng số mã', 'Không gạch ngang (KS001)', 'Mã mẫu', 'Tên cơ sở mẫu']) {
        hr.appendChild(el(doc, 'th', '', h));
      }
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = doc.createElement('tbody');
      for (const p of prefixes) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-prefix-row', String(p.prefix || ''));
        tr.appendChild(el(doc, 'td', 'tt-sup-code', String(p.prefix || '—')));
        tr.appendChild(el(doc, 'td', '', String(Number(p.count) || 0)));
        tr.appendChild(el(doc, 'td', '', String(Number(p.noDashCount) || 0)));
        tr.appendChild(el(doc, 'td', '', Array.isArray(p.sampleCodes) && p.sampleCodes.length ? p.sampleCodes.join(', ') : '—'));
        tr.appendChild(el(doc, 'td', '', Array.isArray(p.sampleNames) && p.sampleNames.length ? p.sampleNames.join(', ') : '—'));
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      tblWrap.appendChild(tbl);
      prefixAuditSlot.appendChild(tblWrap);
    }

    if (d.summaryText) {
      const sumPre = el(doc, 'pre', 'tt-ol-note-box', String(d.summaryText));
      sumPre.setAttribute('data-prefix-audit-summary', '1');
      sumPre.style.whiteSpace = 'pre-wrap';
      sumPre.style.marginTop = '8px';
      sumPre.style.fontFamily = 'inherit';
      prefixAuditSlot.appendChild(sumPre);
    }
  }

  async function openPrefixAuditPanel() {
    if (!canSeeSyncTools || !prefixAuditSlot) return;
    if (syncAccordionEl) syncAccordionEl.open = true;
    prefixAuditState = { open: true, loading: true, error: '', data: null };
    renderPrefixAuditPanel();
    try {
      let res = null;
      if (client && typeof client.exportSupplierPrefixAudit === 'function') {
        res = await client.exportSupplierPrefixAudit({});
      } else {
        res = buildLocalSupplierPrefixAudit(suppliers);
      }
      if (destroyed) return;
      prefixAuditState = {
        open: true,
        loading: false,
        error: '',
        data: {
          totalSuppliers: Number(res?.totalSuppliers ?? suppliers.length),
          preserveNoDashCodes: res?.preserveNoDashCodes !== false,
          prefixes: Array.isArray(res?.prefixes) ? res.prefixes : [],
          summaryText: String(res?.summaryText || '')
        }
      };
      renderPrefixAuditPanel();
    } catch (err) {
      if (destroyed) return;
      prefixAuditState = {
        open: true,
        loading: false,
        error: err?.message || 'Không thể tải bảng đối chiếu tiền tố Mã NCC.',
        data: null
      };
      renderPrefixAuditPanel();
    }
  }

  function normalize4TabSyncResults(res) {
    const byName = new Map();
    const byGid = new Map();
    const rawTabs = res?.tabs || res?.tabResults || res?.results || [];
    if (Array.isArray(rawTabs)) {
      for (const t of rawTabs) {
        if (!t || typeof t !== 'object') continue;
        const name = String(t.sheetTab || t.tabName || t.name || t.title || t.key || '').trim();
        const keyStr = String(t.key || '').trim();
        const gidStr = String(t.gid || '').trim();
        const metrics = {
          tabName: name,
          matchedCount: Number(t.matchedCount ?? t.matched ?? 0) || 0,
          updateCount: Number(t.updateCount ?? t.updatedCount ?? t.updated ?? 0) || 0,
          skippedCount: Number(t.skippedCount ?? t.skipped ?? 0) || 0
        };
        if (name) byName.set(name.toUpperCase(), metrics);
        if (keyStr) byName.set(keyStr.toUpperCase(), metrics);
        if (gidStr) byGid.set(gidStr, metrics);
      }
    } else if (rawTabs && typeof rawTabs === 'object') {
      for (const [k, v] of Object.entries(rawTabs)) {
        if (!v || typeof v !== 'object') continue;
        const name = String(v.sheetTab || v.tabName || v.name || k).trim();
        const gidStr = String(v.gid || '').trim();
        const metrics = {
          tabName: name,
          matchedCount: Number(v.matchedCount ?? v.matched ?? 0) || 0,
          updateCount: Number(v.updateCount ?? v.updatedCount ?? v.updated ?? 0) || 0,
          skippedCount: Number(v.skippedCount ?? v.skipped ?? 0) || 0
        };
        if (name) byName.set(name.toUpperCase(), metrics);
        byName.set(String(k).toUpperCase(), metrics);
        if (gidStr) byGid.set(gidStr, metrics);
      }
    }
    return SUPPLIER_4TAB_TARGETS.map((spec) => {
      const hit = byGid.get(String(spec.gid || ''))
        || byName.get(spec.tabName.toUpperCase())
        || byName.get(spec.key.toUpperCase());
      return {
        key: spec.key,
        tabName: spec.tabName,
        gid: spec.gid,
        matchedCount: hit ? hit.matchedCount : 0,
        updateCount: hit ? hit.updateCount : 0,
        skippedCount: hit ? hit.skippedCount : 0,
        hasMetrics: Boolean(hit)
      };
    });
  }

  async function run4TabSyncAction(dryRun) {
    if (sync4TabState.loading) return;
    if (!dryRun && !canSync4TabSheet) {
      toast('Tài khoản chỉ xem / Sales không có quyền ghi đồng bộ lên Sheet 4 tab.', 'warning');
      return;
    }
    const fn = dryRun ? client?.previewSupplier4TabSync : client?.syncSupplier4TabToSheet;
    if (!client || typeof fn !== 'function') {
      sync4TabState = {
        loading: false,
        mode: dryRun ? 'preview' : 'sync',
        error: 'Chưa kết nối API đồng bộ Sheet 4 tab.',
        result: null
      };
      render4TabSyncPanel();
      return;
    }
    sync4TabState = { loading: true, mode: dryRun ? 'preview' : 'sync', error: '', result: sync4TabState.result };
    render4TabSyncPanel();
    try {
      const res = await fn.call(client, { dryRun: Boolean(dryRun) });
      if (destroyed) return;
      sync4TabState = {
        loading: false,
        mode: dryRun ? 'preview' : 'sync',
        error: '',
        result: res || { ok: true }
      };
      render4TabSyncPanel();
      toast(
        dryRun
          ? 'Đã hoàn tất xem trước đồng bộ 4 tab File Nguồn Hàng (chưa ghi Sheet).'
          : 'Đã đồng bộ dữ liệu NCC lên Sheet 4 tab thành công.',
        'success'
      );
    } catch (err) {
      if (destroyed) return;
      sync4TabState = {
        loading: false,
        mode: dryRun ? 'preview' : 'sync',
        error: err?.message || 'Không thể thực hiện đồng bộ Sheet 4 tab.',
        result: null
      };
      render4TabSyncPanel();
    }
  }

  async function runSyncSupplierEmailsFromSheet() {
    if (syncEmailSheetState.loading) return;
    if (!canSyncSupplierEmailsFromSheet) {
      toast('Chỉ Founder / Quản trị / Quản lý mới có quyền đồng bộ Email NCC từ Sheet.', 'warning');
      return;
    }
    if (!client || typeof client.syncSupplierEmailsFromSheet !== 'function') {
      syncEmailSheetState = {
        loading: false,
        error: 'Chưa kết nối API đồng bộ Email NCC từ Sheet.',
        bannerText: '',
        result: null
      };
      render4TabSyncPanel();
      return;
    }
    syncEmailSheetState = {
      loading: true,
      error: '',
      bannerText: '',
      result: syncEmailSheetState.result
    };
    render4TabSyncPanel();
    try {
      const res = await client.syncSupplierEmailsFromSheet({ dryRun: false });
      if (destroyed) return;
      const syncedCount = Number(res?.writtenCount ?? res?.matchedCount ?? 0);
      const verifiedCount = Number(res?.verifiedCount ?? 0);
      const ambiguousCount = Number(res?.ambiguousCount ?? 0);
      const summary = `Đã đồng bộ ${syncedCount} NCC, ${verifiedCount} email đã xác minh, ${ambiguousCount} dòng chờ kiểm`;
      syncEmailSheetState = {
        loading: false,
        error: '',
        bannerText: summary,
        result: res || { ok: true }
      };
      render4TabSyncPanel();
      toast(summary, 'success');
      if (typeof loadSuppliers === 'function') {
        loadSuppliers().catch(() => null);
      }
    } catch (err) {
      if (destroyed) return;
      const msg = err?.message || 'Không thể đồng bộ Email NCC từ Sheet.';
      syncEmailSheetState = {
        loading: false,
        error: msg,
        bannerText: '',
        result: null
      };
      render4TabSyncPanel();
      toast(msg, 'error');
    }
  }

  async function run11BlocksPreviewAction() {
    if (sync11BlocksState.loading) return;
    if (!client || typeof client.previewSupplier11BlocksSync !== 'function') {
      sync11BlocksState = { loading: false, error: 'Chưa kết nối API xem trước 11 khối IMG_16.', result: null };
      render4TabSyncPanel();
      return;
    }
    sync11BlocksState = { loading: true, error: '', result: sync11BlocksState.result };
    render4TabSyncPanel();
    try {
      const res = await client.previewSupplier11BlocksSync({ dryRun: true });
      if (destroyed) return;
      sync11BlocksState = { loading: false, error: '', result: res || { ok: true, blocks: [] } };
      render4TabSyncPanel();
      toast(`Đã xem trước ${Number(res?.totalBlocks || 11)} khối Nguồn hàng (Dry-run, chưa ghi Sheet).`, 'success');
    } catch (err) {
      if (destroyed) return;
      sync11BlocksState = { loading: false, error: err?.message || 'Không thể xem trước 11 khối.', result: null };
      render4TabSyncPanel();
    }
  }

  async function runChunkedPriceAuditAction() {
    if (priceAuditState.running) return;
    if (!canSync4TabSheet) {
      toast('Chỉ Founder / Quản lý / Phòng Sản phẩm mới được quét đối chiếu giá Catalog.', 'warning');
      return;
    }
    if (!client || typeof client.refreshSupplierPriceAudit !== 'function') {
      toast('Chưa kết nối API quét đối chiếu giá Catalog.', 'warning');
      return;
    }
    priceAuditState = { running: true, progressText: 'Đang khởi chạy quét đối chiếu giá Catalog...', error: '', lastResult: null };
    renderUnpricedPanel();
    let offset = 0;
    let totalProcessed = 0;
    let totalHotels = 0;
    try {
      for (let guard = 0; guard < 50; guard += 1) {
        const res = await client.refreshSupplierPriceAudit({ offset, chunkSize: 20 });
        if (destroyed) return;
        totalProcessed += Number(res?.processedCount || 0);
        totalHotels = Number(res?.totalHotels || totalProcessed);
        priceAuditState = {
          running: Boolean(res?.hasMore),
          progressText: `Đã quét ${Math.min(offset + Number(res?.chunkSize || 20), totalHotels)} / ${totalHotels} cơ sở...`,
          error: '',
          lastResult: res
        };
        renderUnpricedPanel();
        if (!res?.hasMore) break;
        offset = Number(res?.nextOffset ?? (offset + 20));
      }
      priceAuditState = {
        running: false,
        progressText: `Đã quét xong ${totalProcessed} cơ sở từ Catalog.`,
        error: '',
        lastResult: priceAuditState.lastResult
      };
      toast(`Đã cập nhật đối chiếu giá Catalog cho ${totalProcessed} cơ sở.`, 'success');
      await loadSuppliers();
    } catch (err) {
      if (destroyed) return;
      priceAuditState = {
        running: false,
        progressText: '',
        error: err?.message || 'Lỗi quét đối chiếu giá Catalog (đã giữ nguyên snapshot cũ).',
        lastResult: null
      };
      renderUnpricedPanel();
      toast(priceAuditState.error, 'error');
    }
  }

  function render4TabSyncPanel() {
    if (!canSeeSyncTools || !sync4TabSlot) return;
    sync4TabSlot.innerHTML = '';

    const topRow = el(doc, 'div', 'tt-ol-head-actions');
    topRow.style.justifyContent = 'space-between';
    topRow.style.alignItems = 'center';
    topRow.style.flexWrap = 'wrap';
    topRow.style.gap = '8px';

    const titleBlock = el(doc, 'div');
    const titleEl = el(doc, 'strong', '', 'Đồng bộ 2 chiều File Nguồn Hàng (4 tab · Bản đồ 11 khối)');
    titleBlock.appendChild(titleEl);
    topRow.appendChild(titleBlock);

    const btnRow = el(doc, 'div', 'tt-ol-head-actions');
    const preview4Btn = el(
      doc,
      'button',
      'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm',
      sync4TabState.loading && sync4TabState.mode === 'preview' ? 'Đang xem trước...' : 'Xem trước đồng bộ 4 tab'
    );
    preview4Btn.type = 'button';
    preview4Btn.disabled = sync4TabState.loading;
    preview4Btn.setAttribute('data-sup-action', 'preview-4tab-sync');
    preview4Btn.addEventListener('click', () => run4TabSyncAction(true));

    const preview11Btn = el(
      doc,
      'button',
      'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm',
      sync11BlocksState.loading ? 'Đang quét 11 khối...' : 'Xem trước 11 khối (IMG_16)'
    );
    preview11Btn.type = 'button';
    preview11Btn.disabled = sync11BlocksState.loading;
    preview11Btn.setAttribute('data-sup-action', 'preview-11blocks-sync');
    preview11Btn.addEventListener('click', () => run11BlocksPreviewAction());

    const sync4Btn = el(
      doc,
      'button',
      'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm',
      sync4TabState.loading && sync4TabState.mode === 'sync' ? 'Đang đồng bộ...' : 'Đồng bộ lên Sheet 4 tab'
    );
    sync4Btn.type = 'button';
    sync4Btn.disabled = !canSync4TabSheet || sync4TabState.loading;
    sync4Btn.setAttribute('data-sup-action', 'sync-4tab-sheet');
    if (!canSync4TabSheet) {
      sync4Btn.setAttribute('title', 'Chỉ tài khoản có quyền quản lý NCC (không phải chế độ chỉ xem / Sales) mới được ghi lên Sheet 4 tab.');
    }
    sync4Btn.addEventListener('click', () => run4TabSyncAction(false));

    btnRow.append(preview4Btn, preview11Btn, sync4Btn);
    if (canSyncSupplierEmailsFromSheet) {
      const syncEmailBtn = el(
        doc,
        'button',
        'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm',
        syncEmailSheetState.loading ? 'Đang đồng bộ Email NCC...' : 'Đồng bộ Email NCC từ Sheet'
      );
      syncEmailBtn.type = 'button';
      syncEmailBtn.disabled = syncEmailSheetState.loading;
      syncEmailBtn.setAttribute('data-action', 'sync-supplier-emails-sheet');
      syncEmailBtn.addEventListener('click', () => runSyncSupplierEmailsFromSheet());
      btnRow.appendChild(syncEmailBtn);

      if (typeof client?.syncSupplierPhonesFromSheet === 'function') {
        const syncPhoneBtn = el(
          doc,
          'button',
          'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm',
          'Đồng bộ SĐT NCC từ Sheet'
        );
        syncPhoneBtn.type = 'button';
        syncPhoneBtn.setAttribute('data-action', 'sync-supplier-phones-sheet');
        syncPhoneBtn.addEventListener('click', async () => {
          syncPhoneBtn.disabled = true;
          syncPhoneBtn.textContent = 'Đang đồng bộ SĐT...';
          try {
            const res = await client.syncSupplierPhonesFromSheet({ dryRun: false });
            if (!res || res.ok === false) {
              throw new Error(res?.message || res?.error || 'Đồng bộ SĐT NCC thất bại.');
            }
            const s = res.summary || {};
            toast(
              `Đã đồng bộ SĐT NCC: cập nhật ${Number(s.updatedCount || 0)} cơ sở, giữ nguyên ${Number(s.preservedWebPhoneCount || 0)} số Web cần rà.`,
              'success'
            );
            await loadSuppliers();
          } catch (err) {
            toast(err?.message || 'Không thể đồng bộ SĐT NCC từ Sheet.', 'error');
          } finally {
            syncPhoneBtn.disabled = false;
            syncPhoneBtn.textContent = 'Đồng bộ SĐT NCC từ Sheet';
          }
        });
        btnRow.appendChild(syncPhoneBtn);
      }
    }
    topRow.appendChild(btnRow);
    sync4TabSlot.appendChild(topRow);

    const safetyNotice = el(
      doc,
      'div',
      'tt-ol-note-box',
      'An toàn đồng bộ: Không ghi đè cột To/CC/Trạng thái, link hay công thức. Chỉ khớp theo facilityId ổn định và bổ sung cột cuối khi cần.'
    );
    safetyNotice.setAttribute('data-4tab-safety-notice', '1');
    safetyNotice.style.marginTop = '8px';
    sync4TabSlot.appendChild(safetyNotice);

    const tabGrid = el(doc, 'div', 'tt-ol-head-actions');
    tabGrid.setAttribute('data-4tab-target-list', '1');
    tabGrid.style.marginTop = '8px';
    tabGrid.style.flexWrap = 'wrap';
    tabGrid.style.gap = '6px';

    const parsedTabs = sync4TabState.result ? normalize4TabSyncResults(sync4TabState.result) : null;
    for (let i = 0; i < SUPPLIER_4TAB_TARGETS.length; i += 1) {
      const spec = SUPPLIER_4TAB_TARGETS[i];
      const metric = parsedTabs ? parsedTabs[i] : null;
      const chip = el(doc, 'div', 'tt-sup-svc-pill');
      chip.setAttribute('data-4tab-target', spec.tabName);
      chip.style.display = 'inline-flex';
      chip.style.alignItems = 'center';
      chip.style.gap = '6px';
      chip.style.padding = '4px 10px';
      chip.appendChild(el(doc, 'strong', '', spec.tabName));
      if (metric) {
        const mSpan = el(doc, 'span', '', `Khớp: ${metric.matchedCount} · Cập nhật: ${metric.updateCount}`);
        mSpan.setAttribute('data-tab-matched', String(metric.matchedCount));
        mSpan.setAttribute('data-tab-updated', String(metric.updateCount));
        chip.appendChild(mSpan);
      }
      tabGrid.appendChild(chip);
    }
    sync4TabSlot.appendChild(tabGrid);

    if (!canSync4TabSheet) {
      const roNote = el(
        doc,
        'div',
        'tt-ol-meta-hint',
        'Chế độ chỉ xem: có thể Xem trước đồng bộ 4 tab, nút Đồng bộ lên Sheet 4 tab đã khóa.'
      );
      roNote.style.marginTop = '6px';
      sync4TabSlot.appendChild(roNote);
    }

    if (syncEmailSheetState.error) {
      const emailErrEl = el(doc, 'div', 'tt-ol-note-box', syncEmailSheetState.error);
      emailErrEl.setAttribute('data-sync-email-sheet-status', 'error');
      emailErrEl.style.marginTop = '8px';
      emailErrEl.style.color = '#B91C1C';
      sync4TabSlot.appendChild(emailErrEl);
    } else if (syncEmailSheetState.bannerText) {
      const emailOkEl = el(doc, 'div', 'tt-ol-note-box', syncEmailSheetState.bannerText);
      emailOkEl.setAttribute('data-sync-email-sheet-status', 'success');
      emailOkEl.style.marginTop = '8px';
      emailOkEl.style.color = '#065F46';
      sync4TabSlot.appendChild(emailOkEl);
    }

    if (sync11BlocksState.error) {
      const b11Err = el(doc, 'div', 'tt-ol-note-box', sync11BlocksState.error);
      b11Err.style.marginTop = '8px';
      b11Err.style.color = '#B91C1C';
      sync4TabSlot.appendChild(b11Err);
    } else if (Array.isArray(sync11BlocksState.result?.blocks)) {
      const b11Box = el(doc, 'div', 'tt-ol-note-box');
      b11Box.setAttribute('data-11blocks-preview-panel', '1');
      b11Box.style.marginTop = '8px';
      b11Box.appendChild(
        el(
          doc,
          'div',
          '',
          `Bản đồ 11 khối (Dry-run, chưa ghi Sheet): Tổng khớp ${Number(sync11BlocksState.result.totalMatched || 0)} dòng · Dự kiến cập nhật ${Number(sync11BlocksState.result.totalPlannedUpdates || 0)} ô.`
        )
      );
      const chipWrap = el(doc, 'div', 'tt-ol-head-actions');
      chipWrap.style.flexWrap = 'wrap';
      chipWrap.style.gap = '6px';
      chipWrap.style.marginTop = '6px';
      for (const blk of sync11BlocksState.result.blocks) {
        const chip = el(
          doc,
          'span',
          'tt-sup-svc-pill',
          `${blk.tabName} (row ${blk.headerRow}, cột ${blk.codeCol || '—'}): khớp ${blk.matchedCount} · cập nhật ${blk.updateCount}`
        );
        chip.setAttribute('data-11block-key', String(blk.key || ''));
        chipWrap.appendChild(chip);
      }
      b11Box.appendChild(chipWrap);
      sync4TabSlot.appendChild(b11Box);
    }

    if (sync4TabState.error) {
      const errEl = el(doc, 'div', 'tt-ol-note-box', sync4TabState.error);
      errEl.style.marginTop = '8px';
      errEl.style.color = '#B91C1C';
      sync4TabSlot.appendChild(errEl);
    } else if (sync4TabState.result) {
      const resLabel = sync4TabState.mode === 'sync'
        ? 'Đã hoàn tất đồng bộ lên Sheet 4 tab.'
        : 'Kết quả Xem trước đồng bộ 4 tab (dryRun — chưa ghi thay đổi lên Sheet).';
      const resBox = el(doc, 'div', 'tt-ol-meta-hint', resLabel);
      resBox.setAttribute('data-4tab-sync-status', sync4TabState.mode || 'preview');
      resBox.style.marginTop = '6px';
      sync4TabSlot.appendChild(resBox);
    }
  }

  function getFilteredSuppliers() {
    const qFold = normalizeFold(state.q);
    const seen = new Set();
    return suppliers.filter((sup) => {
      if (!sup.supplierCode || seen.has(sup.supplierCode)) return false;
      seen.add(sup.supplierCode);
      if (state.mode === 'commit_top_acc') {
        if (sup.isPendingAmbiguous) return false;
        const isCommitGroup = sup.hasCommit || sup.hasVoucher || sup.hasTopAccount || sup.legacyCommitVoucherPending;
        if (!isCommitGroup) return false;
        if (state.commitTopAccFilter !== 'all') {
          if (state.commitTopAccFilter === 'commit' && !sup.hasCommit) return false;
          if (state.commitTopAccFilter === 'top_account' && !sup.hasTopAccount) return false;
          if (state.commitTopAccFilter === 'voucher' && !sup.hasVoucher) return false;
          if (state.commitTopAccFilter === 'pending_group' && !sup.legacyCommitVoucherPending) return false;
        }
      }
      if (state.serviceType !== 'all' && sup.serviceType !== state.serviceType) return false;
      if (state.fundGroups.length > 0) {
        if (sup.isPendingAmbiguous) return false;
        const matchesFund = state.fundGroups.some((fg) => {
          if (fg === 'commit_voucher') {
            return sup.hasCommit || sup.hasVoucher || sup.hasTopAccount || sup.legacyCommitVoucherPending;
          }
          return Array.isArray(sup.fundGroups) && sup.fundGroups.includes(fg);
        });
        if (!matchesFund) return false;
      }
      const verInfo = getVerificationStatus(sup);
      if (state.verifyFilter !== 'all') {
        if (state.verifyFilter === 'eligible') {
          if (!verInfo.autoFillEligible) return false;
        } else if (verInfo.key !== state.verifyFilter) {
          return false;
        }
      }
      const ps = sup.priceSheetInfo?.status || resolveClientPriceSheetStatus(sup).status;
      if (state.priceSheetFilter !== 'all' && ps !== state.priceSheetFilter) return false;
      if (state.contentOwnerFilter && state.contentOwnerFilter !== 'all') {
        const coSt = String(sup.contentOwnerStatus || 'unassigned');
        if (state.contentOwnerFilter === '__unassigned__') {
          if (coSt !== 'unassigned') return false;
        } else if (state.contentOwnerFilter === '__pending_verification__') {
          if (coSt !== 'pending_verification') return false;
        } else if (state.contentOwnerFilter === '__staff_inactive__') {
          if (coSt !== 'staff_inactive_warning') return false;
        } else if (getContentOwnerFilterKeyUi(sup) !== state.contentOwnerFilter) {
          return false;
        }
      }
      if (qFold) {
        const hay = normalizeFold([
          sup.shortSupplierCode,
          sup.supplierCode,
          sup.legacySupplierCode,
          sup.name,
          sup.ttksId,
          sup.location,
          sup.phoneRawText,
          sup.commitContactPhone,
          sup.contentOwnerName,
          sup.contentOwnerRaw,
          sup.contentOwnerStaffId,
          sup.bookingEmail,
          Array.isArray(sup.bookingCcEmails) ? sup.bookingCcEmails.join(' ') : '',
          SERVICE_TYPE_MAP[sup.serviceType] || '',
          sup.priceSheetLabel || ''
        ].join(' '));
        if (!hay.includes(qFold)) return false;
      }
      return true;
    });
  }

  function renderKpis() {
    kpiSlot.innerHTML = '';
    const totalFacilities = serverStats.totalFacilities || suppliers.length;
    const codedCount = serverStats.codedCount || suppliers.filter((s) => Boolean(s.supplierCode)).length;
    const missingBookingEmailCount = serverStats.missingBookingEmailCount ?? suppliers.filter((s) => !s.bookingEmail).length;

    const addKpi = (kpiKey, label, value, extraCls = '', onClick = null, tooltip = '') => {
      const box = el(doc, onClick ? 'button' : 'div', `tt-sup-kpi ${extraCls}${onClick ? ' is-clickable' : ''}`);
      box.setAttribute('data-sup-kpi', kpiKey);
      if (tooltip) {
        box.setAttribute('title', tooltip);
        box.setAttribute('aria-label', `${tooltip}: ${value}`);
      } else {
        box.setAttribute('aria-label', `${label}: ${value}`);
      }
      if (onClick) {
        box.type = 'button';
        box.addEventListener('click', onClick);
      }
      box.appendChild(el(doc, 'div', 'tt-sup-kpi-label', label));
      box.appendChild(el(doc, 'div', 'tt-sup-kpi-val', String(value)));
      kpiSlot.appendChild(box);
    };

    addKpi('total', 'Tổng cơ sở', totalFacilities, '', () => {
      state.mode = 'directory';
      state.verifyFilter = 'all';
      state.serviceType = 'all';
      state.priceSheetFilter = 'all';
      state.fundGroups = [];
      pageState.resetVisibleLimit();
      renderAll();
    });
    addKpi('coded', 'Đã có mã', codedCount, 'is-green', () => {
      state.mode = 'directory';
      state.verifyFilter = 'all';
      pageState.resetVisibleLimit();
      renderAll();
    });
    addKpi('missing_email', 'Thiếu email', missingBookingEmailCount, 'is-amber', () => {
      state.mode = 'directory';
      state.verifyFilter = 'no_email';
      pageState.resetVisibleLimit();
      renderAll();
    }, 'Thiếu email đặt phòng riêng');
  }

  function shouldShowCommit2027Panel() {
    return state.mode === 'commit_2027' || (
      state.mode === 'directory'
      && state.fundGroups.some((g) => g === 'commit' || g === 'voucher' || g === 'top_account' || g === 'commit_voucher')
    );
  }

  async function loadCommit2027Board({ forceRefresh = false, year = null } = {}) {
    if (!client || typeof client.getCommit2027Board !== 'function') {
      commit2027Loading = false;
      commit2027Error = 'OpsClient chưa hỗ trợ getCommit2027Board.';
      renderCommit2027Panel();
      return;
    }
    commit2027Loading = true;
    commit2027Error = '';
    renderCommit2027Panel();
    try {
      const reqFilter = {};
      if (forceRefresh) reqFilter.forceRefresh = true;
      if (year) reqFilter.year = Number(year);
      const res = await client.getCommit2027Board(reqFilter);
      if (destroyed) return;
      commit2027Board = res;
      commit2027LoadedOnce = true;
      commit2027Loading = false;
      commit2027Error = '';
      if (res?.canViewPerformanceAndMilestones !== true && state.commitSubTab === 'milestones') {
        state.commitSubTab = 'summary';
      }
      renderModeBar();
      renderCommit2027Panel();
    } catch (err) {
      if (destroyed) return;
      commit2027Loading = false;
      commit2027Error = err?.message || 'Không thể tải dữ liệu Commit / Voucher & Top ACC 2027.';
      renderCommit2027Panel();
    }
  }

  function renderCommit2027Panel() {
    if (!shouldShowCommit2027Panel()) {
      commit2027Slot.innerHTML = '';
      commit2027Slot.hidden = true;
      return;
    }
    commit2027Slot.hidden = false;
    renderOpsCommit2027View(commit2027Slot, {
      doc,
      board: commit2027Board,
      loading: commit2027Loading,
      loadedOnce: commit2027LoadedOnce,
      error: commit2027Error,
      suppliers,
      actor,
      state,
      onRefresh: (refreshOpts) => loadCommit2027Board(refreshOpts),
      onBackToDirectory: () => {
        state.mode = 'directory';
        renderAll();
      },
      onMapProduct: async ({ productCode, supplierCode }) => {
        try {
          await client.mapCommit2027Product({ productCode, supplierCode });
          toast(`Đã ghép ${productCode} vào ${supplierCode}.`, 'success');
          await Promise.all([loadCommit2027Board(), loadSuppliers()]);
        } catch (err) {
          toast(err?.message || 'Không thể ghép mã Commit 2027.', 'error');
          renderCommit2027Panel();
        }
      },
      onSaveOpening2026: async (payload) => {
        if (!client || typeof client.saveCommit2027OpeningBalance !== 'function') {
          throw new Error('OpsClient chưa hỗ trợ lưu Số dư 2026.');
        }
        const res = await client.saveCommit2027OpeningBalance(payload);
        toast('Đã lưu Số dư 2026.', 'success');
        await loadCommit2027Board({ year: Number(state.commitYear) || 2027 });
        return res;
      },
      onStateChange: () => renderCommit2027Panel(),
      onToast: toast
    });
  }

  async function loadM06PricingEmailAudit(force = false) {
    if (m06AuditState.loading) return;
    if (m06AuditState.loaded && !force) return;
    if (!client || typeof client.getSupplierPricingEmailAudit !== 'function') {
      m06AuditState = {
        ...m06AuditState,
        loading: false,
        loaded: true,
        error: '',
        data: buildLocalPricingEmailAuditFallback(suppliers, { ctvCatalogCount: serverStats.ctvCatalogCount || 332 })
      };
      if (state.mode === 'unpriced') renderUnpricedPanel();
      return;
    }
    m06AuditState = { ...m06AuditState, loading: true, error: '' };
    if (state.mode === 'unpriced') renderUnpricedPanel();
    try {
      const res = await client.getSupplierPricingEmailAudit({});
      if (destroyed) return;
      m06AuditState = {
        ...m06AuditState,
        loading: false,
        loaded: true,
        error: '',
        data: res && typeof res === 'object' ? res : buildLocalPricingEmailAuditFallback(suppliers, { ctvCatalogCount: serverStats.ctvCatalogCount || 332 })
      };
      if (state.mode === 'unpriced') renderUnpricedPanel();
    } catch (err) {
      if (destroyed) return;
      m06AuditState = {
        ...m06AuditState,
        loading: false,
        loaded: true,
        error: err?.message || '',
        data: buildLocalPricingEmailAuditFallback(suppliers, { ctvCatalogCount: serverStats.ctvCatalogCount || 332 })
      };
      if (state.mode === 'unpriced') renderUnpricedPanel();
    }
  }

  function renderUnpricedPanel() {
    unpricedSlot.innerHTML = '';
    if (state.mode !== 'unpriced') {
      unpricedSlot.hidden = true;
      return;
    }
    unpricedSlot.hidden = false;

    const buckets = classifyUnpricedSupplierBuckets(suppliers);
    const audit = m06AuditState.data || buildLocalPricingEmailAuditFallback(suppliers, { ctvCatalogCount: serverStats.ctvCatalogCount || 332 });
    const pAudit = audit.pricing || {};
    const eAudit = audit.email || {};
    const pBuckets = pAudit.buckets || {};

    // M06 Audit Overview Block: 3 Pricing Groups + 3 Email Groups + Dynamic Independent Scope Explanation
    const auditBox = el(doc, 'section', 'tt-m06-audit-box');
    auditBox.setAttribute('data-m06-audit-summary', 'true');

    const auditGrid = el(doc, 'div', 'tt-m06-audit-grid');

    // Left: 3 Pricing Groups (Chưa có giá | Hết hiệu lực | Chờ kỹ thuật / nguồn lỗi)
    const pricingCard = el(doc, 'div', 'tt-m06-audit-card');
    pricingCard.setAttribute('data-m06-pricing-groups', 'true');
    pricingCard.appendChild(el(doc, 'div', 'tt-m06-audit-title', 'Kiểm toán Giá Khách sạn (3 nhóm tách bạch)'));
    const pPills = el(doc, 'div', 'tt-m06-group-pills');
    const pricingDefs = [
      { key: 'missing_price', label: 'Chưa có giá', count: Number(pAudit.missingPriceCount ?? (Array.isArray(pBuckets.missing_price) ? pBuckets.missing_price.length : 0)) },
      { key: 'expired_price', label: 'Hết hiệu lực', count: Number(pAudit.expiredPriceCount ?? (Array.isArray(pBuckets.expired_price) ? pBuckets.expired_price.length : 0)) },
      { key: 'pending_tech_mapping', label: 'Chờ kỹ thuật / nguồn lỗi', count: Number(pAudit.pendingTechMappingCount ?? (Array.isArray(pBuckets.pending_tech_mapping) ? pBuckets.pending_tech_mapping.length : 0)) }
    ];
    for (const def of pricingDefs) {
      const btn = el(doc, 'button', `tt-m06-pill-btn${m06AuditState.activeGroup === def.key ? ' is-active' : ''}`);
      btn.type = 'button';
      btn.setAttribute('data-m06-pricing-group', def.key);
      btn.appendChild(el(doc, 'span', '', def.label));
      btn.appendChild(el(doc, 'span', 'tt-m06-pill-val', String(def.count)));
      btn.addEventListener('click', () => {
        m06AuditState.activeGroup = m06AuditState.activeGroup === def.key ? '' : def.key;
        renderUnpricedPanel();
      });
      pPills.appendChild(btn);
    }
    pricingCard.appendChild(pPills);
    auditGrid.appendChild(pricingCard);

    // Right: 3 Email Groups (Thiếu email To thật | Email To chưa xác minh | Email To đã xác minh)
    const emailCard = el(doc, 'div', 'tt-m06-audit-card');
    emailCard.setAttribute('data-m06-email-groups', 'true');
    emailCard.appendChild(el(doc, 'div', 'tt-m06-audit-title', 'Kiểm toán Email Booking To thật (3 nhóm tách bạch)'));
    const ePills = el(doc, 'div', 'tt-m06-group-pills');
    const emailDefs = [
      { key: 'missing_to', label: 'Thiếu email To thật', count: Number(eAudit.missingToCount ?? (Array.isArray(eAudit.missingTo) ? eAudit.missingTo.length : 0)) },
      { key: 'unverified_to', label: 'Email To chưa xác minh', count: Number(eAudit.unverifiedToCount ?? (Array.isArray(eAudit.unverifiedTo) ? eAudit.unverifiedTo.length : 0)) },
      { key: 'verified_to', label: 'Email To đã xác minh', count: Number(eAudit.verifiedToCount ?? (Array.isArray(eAudit.verifiedTo) ? eAudit.verifiedTo.length : 0)) }
    ];
    for (const def of emailDefs) {
      const btn = el(doc, 'button', `tt-m06-pill-btn${m06AuditState.activeGroup === def.key ? ' is-active' : ''}`);
      btn.type = 'button';
      btn.setAttribute('data-m06-email-group', def.key);
      btn.appendChild(el(doc, 'span', '', def.label));
      btn.appendChild(el(doc, 'span', 'tt-m06-pill-val', String(def.count)));
      btn.addEventListener('click', () => {
        m06AuditState.activeGroup = m06AuditState.activeGroup === def.key ? '' : def.key;
        renderUnpricedPanel();
      });
      ePills.appendChild(btn);
    }
    emailCard.appendChild(ePills);
    auditGrid.appendChild(emailCard);
    auditBox.appendChild(auditGrid);

    const scopeExp = audit.scopeExplanation || {};
    const ctvScopeNum = Number(scopeExp.ctvCatalogScope ?? serverStats.ctvCatalogCount ?? 332);
    const realSupNum = Number(scopeExp.realSupplierScope ?? (suppliers.length || 343));
    const serviceCountNum = Number(
      scopeExp.serviceSupplierCount
      ?? suppliers.filter((s) => isServiceSupplierUi(s)).length
    );
    const scopeText = String(
      scopeExp.explanationVi
      || `Danh mục Cổng CTV (${ctvScopeNum} thẻ KS hiển thị) và Danh mục NCC trong KLV (${realSupNum} NCC, đã gồm ${serviceCountNum} NCC dịch vụ) là 2 nguồn độc lập — không cộng dồn và không coi các KS chưa ghép mã là lỗi giá.`
    );
    const scopeNote = el(doc, 'div', 'tt-m06-scope-note', scopeText);
    scopeNote.setAttribute('data-m06-scope-note', 'true');
    auditBox.appendChild(scopeNote);

    unpricedSlot.appendChild(auditBox);

    const subTabs = [
      { key: 'expired_price', label: 'Giá hết hiệu lực', items: buckets.expiredPrice },
      { key: 'technical_review', label: 'Chờ đối chiếu kỹ thuật', items: buckets.technicalReviewQueue },
      { key: 'no_web_price', label: 'Chưa có giá', items: buckets.notPricedYet },
      { key: 'missing_email', label: 'Thiếu email booking', items: buckets.missingEmail }
    ];
    if (!subTabs.some((t) => t.key === state.unpricedSubTab)) {
      state.unpricedSubTab = 'expired_price';
    }

    // Compact T30 summary + chunked Catalog price audit trigger
    const toolbar = el(doc, 'div', 'tt-sup-unpriced-toolbar');
    toolbar.setAttribute('data-unpriced-t30-toolbar', 'true');
    const pillsWrap = el(doc, 'div', 'tt-sup-unpriced-summary-pills');
    const verifiedCnt = Number.isFinite(Number(serverStats.verifiedEmailCount))
      ? Number(serverStats.verifiedEmailCount)
      : buckets.verifiedEmail.length;
    const needsRevCnt = Number.isFinite(Number(serverStats.needsReviewEmailCount))
      ? Number(serverStats.needsReviewEmailCount)
      : buckets.needsReviewEmail.length;
    const missingToCnt = buckets.missingEmailTo.length;
    pillsWrap.appendChild(el(doc, 'span', 'tt-sup-svc-pill', `Email đã xác minh: ${verifiedCnt}`));
    pillsWrap.appendChild(el(doc, 'span', 'tt-sup-svc-pill', `Có To cần rà: ${needsRevCnt}`));
    pillsWrap.appendChild(el(doc, 'span', 'tt-sup-svc-pill', `Thiếu To: ${missingToCnt}`));
    if (buckets.technicalReviewQueue.length > 0) {
      const tqPill = el(doc, 'span', 'tt-sup-svc-pill', `Chờ đối chiếu kỹ thuật: ${buckets.technicalReviewQueue.length}`);
      tqPill.setAttribute('data-tech-queue-count', String(buckets.technicalReviewQueue.length));
      pillsWrap.appendChild(tqPill);
    }
    const pilotExcl = Number(serverStats.pilotExcludedCount || buckets.pilotExcludedCount || 0);
    if (pilotExcl > 0) {
      pillsWrap.appendChild(el(doc, 'span', 'tt-sup-svc-pill', `Đã loại ${pilotExcl} Pilot`));
    }
    toolbar.appendChild(pillsWrap);

    if (canSync4TabSheet) {
      const toolbarActs = el(doc, 'div', 'tt-ol-head-actions');
      const auditBtn = el(
        doc,
        'button',
        'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm',
        priceAuditState.running ? 'Đang quét giá Catalog...' : 'Quét đối chiếu giá Catalog'
      );
      auditBtn.type = 'button';
      auditBtn.disabled = priceAuditState.running;
      auditBtn.setAttribute('data-sup-action', 'refresh-price-audit');
      auditBtn.addEventListener('click', () => runChunkedPriceAuditAction());
      toolbarActs.appendChild(auditBtn);

      if (typeof client?.syncUnpricedSuppliersSheet === 'function') {
        const syncUnpBtn = el(
          doc,
          'button',
          'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm',
          'Đồng bộ tab NCC CHƯA CÓ GIÁ'
        );
        syncUnpBtn.type = 'button';
        syncUnpBtn.setAttribute('data-sup-action', 'sync-unpriced-sheet');
        syncUnpBtn.addEventListener('click', async () => {
          syncUnpBtn.disabled = true;
          syncUnpBtn.textContent = 'Đang đồng bộ Sheet...';
          try {
            const res = await client.syncUnpricedSuppliersSheet({});
            if (!res || res.ok === false) {
              throw new Error(res?.message || res?.error || 'Đồng bộ tab NCC CHƯA CÓ GIÁ thất bại.');
            }
            if (res.emptyQueueValid === true) {
              toast(res.message || 'Chưa có khách sạn thật sự thiếu giá — Sheet trống là đúng', 'success');
            } else {
              toast(`Đã đồng bộ ${Number(res.writtenRowsCount ?? res.pendingCount ?? 0)} dòng sang tab NCC CHƯA CÓ GIÁ (giữ nguyên cột G & J).`, 'success');
            }
          } catch (err) {
            toast(err?.message || 'Không thể đồng bộ tab NCC CHƯA CÓ GIÁ lên Sheet.', 'error');
          } finally {
            syncUnpBtn.disabled = false;
            syncUnpBtn.textContent = 'Đồng bộ tab NCC CHƯA CÓ GIÁ';
          }
        });
        toolbarActs.appendChild(syncUnpBtn);
      }
      toolbar.appendChild(toolbarActs);
    }
    unpricedSlot.appendChild(toolbar);

    if (priceAuditState.progressText || priceAuditState.error) {
      const pMsg = el(
        doc,
        'div',
        'tt-ol-note-box',
        priceAuditState.error || priceAuditState.progressText
      );
      pMsg.style.marginBottom = '10px';
      if (priceAuditState.error) pMsg.style.color = '#B91C1C';
      unpricedSlot.appendChild(pMsg);
    }

    const tabBar = el(doc, 'div', 'tt-sup-unpriced-subtabs');
    tabBar.setAttribute('data-unpriced-subtabs', 'true');
    tabBar.setAttribute('role', 'tablist');
    tabBar.style.display = 'grid';
    tabBar.style.gridTemplateColumns = 'repeat(auto-fit, minmax(150px, 1fr))';
    for (const st of subTabs) {
      const isAct = !m06AuditState.activeGroup && state.unpricedSubTab === st.key;
      const btn = el(
        doc,
        'button',
        `tt-sup-unpriced-subtab${isAct ? ' is-active' : ''}`
      );
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('data-unpriced-group', st.key);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
      btn.appendChild(doc.createTextNode(st.label));
      btn.appendChild(el(doc, 'span', 'tt-sup-menu-pill', String(st.items.length)));
      btn.addEventListener('click', () => {
        m06AuditState.activeGroup = '';
        state.unpricedSubTab = st.key;
        renderUnpricedPanel();
      });
      tabBar.appendChild(btn);
    }
    unpricedSlot.appendChild(tabBar);

    const supplierByCode = new Map(suppliers.map((s) => [s.supplierCode, s]));
    const resolveAuditItems = (groupKey) => {
      const mapRow = (row) => {
        const code = String(row?.supplierCode || '').trim().toUpperCase();
        const live = supplierByCode.get(code);
        if (live) return { ...live, _auditDetail: row?.detail || row?.reason || '' };
        return normalizeSupplier({
          supplierCode: code,
          name: row?.name || code,
          serviceType: row?.serviceType || 'hotel',
          bookingEmail: row?.bookingEmail || '',
          emailVerified: groupKey === 'verified_to',
          emailVerifiedStatus: row?.emailVerifiedStatus || ''
        });
      };
      if (groupKey === 'missing_price') return (Array.isArray(pBuckets.missing_price) ? pBuckets.missing_price : []).map(mapRow);
      if (groupKey === 'expired_price') return (Array.isArray(pBuckets.expired_price) ? pBuckets.expired_price : []).map(mapRow);
      if (groupKey === 'pending_tech_mapping') return (Array.isArray(pBuckets.pending_tech_mapping) ? pBuckets.pending_tech_mapping : []).map(mapRow);
      if (groupKey === 'missing_to') return (Array.isArray(eAudit.missingTo) ? eAudit.missingTo : []).map(mapRow);
      if (groupKey === 'unverified_to') return (Array.isArray(eAudit.unverifiedTo) ? eAudit.unverifiedTo : []).map(mapRow);
      if (groupKey === 'verified_to') return (Array.isArray(eAudit.verifiedTo) ? eAudit.verifiedTo : []).map(mapRow);
      return null;
    };

    const auditLabelMap = {
      missing_price: 'Chưa có giá',
      expired_price: 'Hết hiệu lực',
      pending_tech_mapping: 'Chờ kỹ thuật / nguồn lỗi',
      missing_to: 'Thiếu email To thật',
      unverified_to: 'Email To chưa xác minh',
      verified_to: 'Email To đã xác minh'
    };

    const buildUnpricedResponsiveTable = (items, tableAttr, rowGroupAttr) => {
      const tWrap = el(doc, 'div', 'tt-sup-table-wrap');
      tWrap.style.display = 'block';
      const tbl = el(doc, 'table', 'tt-ol-table tt-sup-unpriced-table');
      tbl.setAttribute('data-unpriced-table', tableAttr);
      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      const colHeaders = ['Mã NCC', 'Tên nhà cung cấp', 'Loại dịch vụ', 'Bảng giá', 'Email đặt phòng / dịch vụ', 'Thao tác'];
      for (const h of colHeaders) {
        hr.appendChild(el(doc, 'th', '', h));
      }
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = doc.createElement('tbody');
      for (const sup of items) {
        const shortCode = getDisplaySupplierCode(sup);
        const emailLbls = getSupplierEmailFieldLabels(sup.serviceType);
        const tr = doc.createElement('tr');
        tr.setAttribute('data-unpriced-row', sup.supplierCode);
        tr.setAttribute('data-unpriced-row-group', rowGroupAttr);

        const tdCode = el(doc, 'td', 'tt-sup-code', shortCode);
        tdCode.setAttribute('data-label', 'Mã NCC');
        tr.appendChild(tdCode);

        const tdName = doc.createElement('td');
        tdName.setAttribute('data-label', 'Tên NCC');
        const nBtn = el(doc, 'button', 'tt-sup-name-btn', sup.name || 'Chưa có tên');
        nBtn.type = 'button';
        nBtn.addEventListener('click', () => openSupplierDetailModal(sup));
        tdName.appendChild(nBtn);
        if (sup.location) tdName.appendChild(el(doc, 'div', 'tt-ol-td-staff-branch', sup.location));
        if (sup._auditDetail) tdName.appendChild(el(doc, 'div', 'tt-ol-meta-hint', sup._auditDetail));
        tr.appendChild(tdName);

        const tdSvc = el(doc, 'td', '', SERVICE_TYPE_MAP[sup.serviceType] || 'Khác');
        tdSvc.setAttribute('data-label', 'Loại dịch vụ');
        tr.appendChild(tdSvc);

        const tdPrice = doc.createElement('td');
        tdPrice.setAttribute('data-label', 'Bảng giá');
        tdPrice.appendChild(buildPriceSheetBadgeEl(sup));
        tr.appendChild(tdPrice);

        const tdEmail = doc.createElement('td');
        tdEmail.setAttribute('data-label', emailLbls.shortLabel);
        tdEmail.setAttribute('data-sup-email-label', emailLbls.shortLabel);
        if (sup.bookingEmail) {
          const emWrap = el(doc, 'div');
          emWrap.appendChild(el(doc, 'div', 'tt-sup-email', sup.bookingEmail));
          const grp = classifyClientSupplierEmailGroup(sup);
          if (grp === 'needs_review') {
            emWrap.appendChild(el(doc, 'div', 'tt-ol-td-staff-branch', sup.emailVerifiedStatus || 'Chờ xác minh / cần rà'));
          }
          tdEmail.appendChild(emWrap);
        } else {
          tdEmail.appendChild(el(doc, 'div', 'tt-sup-email-empty', emailLbls.emptyLabel));
        }
        tr.appendChild(tdEmail);

        const tdAct = doc.createElement('td');
        tdAct.setAttribute('data-label', 'Thao tác');
        const actWrap = el(doc, 'div', 'tt-ol-head-actions');
        const detBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Chi tiết');
        detBtn.type = 'button';
        detBtn.addEventListener('click', () => openSupplierDetailModal(sup));
        actWrap.appendChild(detBtn);
        if (canCreateSupplier) {
          const editBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Sửa');
          editBtn.type = 'button';
          editBtn.setAttribute('data-sup-action', 'edit');
          editBtn.addEventListener('click', () => openSupplierModal(sup));
          actWrap.appendChild(editBtn);
        }
        tdAct.appendChild(actWrap);
        tr.appendChild(tdAct);

        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      tWrap.appendChild(tbl);
      return tWrap;
    };

    const activeAuditItems = m06AuditState.activeGroup ? resolveAuditItems(m06AuditState.activeGroup) : null;
    const activeBucket = activeAuditItems
      ? { key: m06AuditState.activeGroup, label: auditLabelMap[m06AuditState.activeGroup] || m06AuditState.activeGroup, items: activeAuditItems }
      : (subTabs.find((t) => t.key === state.unpricedSubTab) || subTabs[0]);
    const hint = el(
      doc,
      'div',
      'tt-ol-meta-hint',
      m06AuditState.loading
        ? 'Đang tải kiểm toán Giá & Email Booking từ máy chủ...'
        : 'Tách bạch 100% 3 nhóm giá ("Giá hết hiệu lực", "Chờ đối chiếu kỹ thuật", "Chưa có giá" — tuyệt đối không gắn nhãn hồ sơ chờ kỹ thuật là chưa có giá); mục "Thiếu email booking" tách rõ Chưa có To vs Có To cần rà.'
    );
    hint.style.marginBottom = '10px';
    unpricedSlot.appendChild(hint);

    if (activeBucket.key === 'missing_email') {
      const secMissing = el(doc, 'div');
      secMissing.setAttribute('data-email-subgroup', 'missing_to');
      const h1 = el(doc, 'div', 'tt-sup-email-subhead', `1. Chưa có email booking (To) (${buckets.missingEmailTo.length})`);
      secMissing.appendChild(h1);
      if (buckets.missingEmailTo.length === 0) {
        secMissing.appendChild(el(doc, 'div', 'tt-ol-state-box', 'Tất cả NCC thật đều đã có email đặt phòng (To).'));
      } else {
        secMissing.appendChild(buildUnpricedResponsiveTable(buckets.missingEmailTo, 'missing_email', 'missing_email'));
      }
      unpricedSlot.appendChild(secMissing);

      const secReview = el(doc, 'div');
      secReview.setAttribute('data-email-subgroup', 'needs_review');
      const h2 = el(doc, 'div', 'tt-sup-email-subhead', `2. Có email (To) cần rà / chưa xác minh (${buckets.needsReviewEmail.length})`);
      secReview.appendChild(h2);
      if (buckets.needsReviewEmail.length === 0) {
        secReview.appendChild(el(doc, 'div', 'tt-ol-state-box', 'Không có hồ sơ nào có To đang chờ xác minh.'));
      } else {
        secReview.appendChild(buildUnpricedResponsiveTable(buckets.needsReviewEmail, 'needs_review_email', 'needs_review_email'));
      }
      unpricedSlot.appendChild(secReview);
    } else if (activeBucket.items.length === 0) {
      const emptyBox = el(doc, 'div', 'tt-ol-state-box');
      emptyBox.appendChild(el(doc, 'p', 'tt-ol-state-title', `Không có NCC nào trong nhóm "${activeBucket.label}"`));
      unpricedSlot.appendChild(emptyBox);
    } else {
      unpricedSlot.appendChild(buildUnpricedResponsiveTable(activeBucket.items, activeBucket.key, activeBucket.key));
    }

    // Dedicated Technical Price Reconciliation Queue (PRICE_SOURCE_UNKNOWN / PRICED_UNLINKED)
    if (buckets.technicalReviewQueue.length > 0) {
      const techBox = el(doc, 'section', 'tt-sup-tech-queue-box');
      techBox.setAttribute('data-technical-price-queue', 'true');
      const techTitle = el(
        doc,
        'div',
        'tt-sup-email-subhead',
        `Hàng chờ đối chiếu kỹ thuật (${buckets.technicalReviewQueue.length} NCC chưa xác định nguồn giá / chưa ghép mã)`
      );
      techTitle.style.marginTop = '0';
      techBox.appendChild(techTitle);
      techBox.appendChild(
        el(
          doc,
          'div',
          'tt-ol-meta-hint',
          'Các hồ sơ này chưa khớp được nguồn bảng giá hoặc thiếu liên kết facilityId/gid — hệ thống tách riêng để không báo nhầm "Chưa làm giá".'
        )
      );
      techBox.appendChild(buildUnpricedResponsiveTable(buckets.technicalReviewQueue, 'technical_review_queue', 'technical_review_queue'));
      unpricedSlot.appendChild(techBox);
    }

  }

  function renderModeBar() {
    modeBar.innerHTML = '';

    // Row 1: Danh mục NCC | Commit / Top ACC | Quỹ & Voucher
    const btnDir = el(doc, 'button', `tt-sup-mode-btn${state.mode === 'directory' ? ' is-active' : ''}`, 'Danh mục NCC');
    btnDir.type = 'button';
    btnDir.setAttribute('data-sup-mode', 'directory');
    btnDir.addEventListener('click', () => {
      state.mode = 'directory';
      renderAll();
    });
    modeBar.appendChild(btnDir);

    const btnCommitTopAcc = el(
      doc,
      'button',
      `tt-sup-mode-btn${state.mode === 'commit_top_acc' ? ' is-active' : ''}`,
      'Commit / Top ACC'
    );
    btnCommitTopAcc.type = 'button';
    btnCommitTopAcc.setAttribute('data-sup-mode', 'commit_top_acc');
    btnCommitTopAcc.addEventListener('click', () => {
      state.mode = 'commit_top_acc';
      pageState.resetVisibleLimit();
      renderAll();
    });
    modeBar.appendChild(btnCommitTopAcc);

    const btnFundVoucher = el(
      doc,
      'button',
      `tt-sup-mode-btn${state.mode === 'fund_voucher' ? ' is-active' : ''}`,
      'Quỹ & Voucher'
    );
    btnFundVoucher.type = 'button';
    btnFundVoucher.setAttribute('data-sup-mode', 'fund_voucher');
    btnFundVoucher.setAttribute('data-supplier-subview-btn', 'fund_voucher');
    btnFundVoucher.addEventListener('click', () => {
      state.mode = 'fund_voucher';
      if (!canViewFundFinance) state.fundVoucherTab = 'voucher';
      renderAll();
      if (!sfvState.loadedOnce && !sfvState.loading) {
        loadFundVoucherData();
      }
    });
    modeBar.appendChild(btnFundVoucher);

    // Row 2: Cấn trừ NCC | Theo dõi số đêm | Chưa làm giá
    const btnCreditOffset = el(
      doc,
      'button',
      `tt-sup-mode-btn${state.mode === 'credit_offset' ? ' is-active' : ''}`
    );
    btnCreditOffset.type = 'button';
    btnCreditOffset.appendChild(doc.createTextNode('Cấn trừ NCC'));
    if (canViewSupplierCredits) {
      btnCreditOffset.setAttribute('data-sup-mode', 'credit_offset');
      btnCreditOffset.setAttribute('data-supplier-subview-btn', 'credit_offset');
      if (Number(creditState.companyWideSummary?.pendingProposalsCount || 0) > 0) {
        btnCreditOffset.appendChild(
          el(doc, 'span', 'tt-sup-queue-badge', String(creditState.companyWideSummary.pendingProposalsCount))
        );
      }
      btnCreditOffset.addEventListener('click', () => {
        state.mode = 'credit_offset';
        renderAll();
        if (!creditState.loadedOnce && !creditState.loading) {
          loadSupplierCreditsData();
        }
      });
    } else {
      // Strictly omit data-supplier-subview-btn="credit_offset" for NV006 Tax Accountant & Sales while preserving 2x3 grid symmetry
      btnCreditOffset.disabled = true;
      btnCreditOffset.setAttribute('aria-disabled', 'true');
      btnCreditOffset.setAttribute('data-sup-mode-locked', 'credit_offset');
      btnCreditOffset.setAttribute('title', 'Tài khoản hiện tại không có quyền xem mục Cấn trừ NCC.');
    }
    modeBar.appendChild(btnCreditOffset);

    const btnNights = el(
      doc,
      'button',
      `tt-sup-mode-btn${state.mode === 'commit_2027' ? ' is-active' : ''}`
    );
    btnNights.type = 'button';
    btnNights.setAttribute('data-sup-mode', 'commit_2027');
    btnNights.setAttribute('data-sup-mode-nights', 'true');
    btnNights.appendChild(doc.createTextNode('Theo dõi số đêm'));
    if (Number(commit2027Board?.unmappedCount || 0) > 0) {
      btnNights.appendChild(el(doc, 'span', 'tt-sup-queue-badge', String(commit2027Board.unmappedCount)));
    }
    btnNights.addEventListener('click', () => {
      state.mode = 'commit_2027';
      renderAll();
      if (!commit2027LoadedOnce && !commit2027Loading) {
        loadCommit2027Board({ year: Number(state.commitYear) || 2027 });
      }
    });
    modeBar.appendChild(btnNights);

    const btnUnpriced = el(
      doc,
      'button',
      `tt-sup-mode-btn${state.mode === 'unpriced' ? ' is-active' : ''}`,
      'Chưa làm giá'
    );
    btnUnpriced.type = 'button';
    btnUnpriced.setAttribute('data-sup-mode', 'unpriced');
    btnUnpriced.addEventListener('click', () => {
      state.mode = 'unpriced';
      renderAll();
      loadM06PricingEmailAudit();
    });
    modeBar.appendChild(btnUnpriced);

    // Optional compact notice inside 'Đồng bộ & kiểm tra' accordion if ambiguous sync queue is non-empty
    if (canSeeSyncTools && ambNoticeSlot) {
      ambNoticeSlot.innerHTML = '';
      if (ambiguousQueue.length > 0 || state.mode === 'ambiguous') {
        ambNoticeSlot.hidden = false;
        const bar = el(doc, 'div', 'tt-ol-note-box');
        bar.style.display = 'flex';
        bar.style.alignItems = 'center';
        bar.style.justifyContent = 'space-between';
        bar.style.flexWrap = 'wrap';
        bar.style.gap = '8px';
        bar.appendChild(
          el(doc, 'span', '', `Hàng đợi khớp mơ hồ: ${ambiguousQueue.length} hồ sơ chờ Phòng Sản phẩm đối chiếu mã NCC.`)
        );
        const openAmbBtn = el(
          doc,
          'button',
          'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm',
          state.mode === 'ambiguous' ? 'Quay lại Danh mục NCC' : `Xem khớp mơ hồ (${ambiguousQueue.length})`
        );
        openAmbBtn.type = 'button';
        openAmbBtn.setAttribute('data-sup-mode', 'ambiguous');
        openAmbBtn.addEventListener('click', () => {
          state.mode = state.mode === 'ambiguous' ? 'directory' : 'ambiguous';
          renderAll();
        });
        bar.appendChild(openAmbBtn);
        ambNoticeSlot.appendChild(bar);
      } else {
        ambNoticeSlot.hidden = true;
      }
    }
  }

  function countActiveDirectoryFilters() {
    let count = 0;
    if (state.serviceType !== 'all') count += 1;
    if (state.verifyFilter !== 'all') count += 1;
    if (state.priceSheetFilter !== 'all') count += 1;
    if (state.contentOwnerFilter && state.contentOwnerFilter !== 'all') count += 1;
    if (state.fundGroups.length > 0) count += state.fundGroups.length;
    return count;
  }

  function buildContentOwnerFilterOptions() {
    const opts = [
      { value: 'all', label: 'Tất cả người phụ trách content' },
      { value: '__unassigned__', label: 'Chưa phân công' },
      { value: '__pending_verification__', label: 'Chờ đối chiếu' },
      { value: '__staff_inactive__', label: 'NV đã nghỉ / tạm nghỉ' }
    ];
    const staffMap = new Map();
    for (const s of suppliers) {
      const st = String(s.contentOwnerStatus || 'unassigned');
      if (st !== 'matched' && st !== 'staff_inactive_warning') continue;
      const key = getContentOwnerFilterKeyUi(s);
      if (!key || key.startsWith('__') || staffMap.has(key)) continue;
      const displayName = s.contentOwnerName || s.contentOwnerRaw || s.contentOwnerStaffId;
      const suffix = st === 'staff_inactive_warning' && s.contentOwnerWarning ? ` (${s.contentOwnerWarning})` : '';
      const prefix = s.contentOwnerStaffId ? `${s.contentOwnerStaffId} - ` : '';
      staffMap.set(key, `${prefix}${displayName}${suffix}`);
    }
    const sortedStaff = Array.from(staffMap.entries()).sort((a, b) => a[1].localeCompare(b[1], 'vi'));
    for (const [val, lbl] of sortedStaff) {
      opts.push({ value: val, label: lbl });
    }
    return opts;
  }

  function renderDirectoryFilters() {
    filterSlot.innerHTML = '';
    if (state.mode !== 'directory' && state.mode !== 'commit_top_acc') return;

    if (state.mode === 'commit_top_acc') {
      const cBar = el(doc, 'div', 'tt-ol-head-actions');
      cBar.style.marginBottom = '10px';
      cBar.style.flexWrap = 'wrap';
      cBar.style.justifyContent = 'space-between';
      const pills = el(doc, 'div', 'tt-ol-head-actions');
      const liveGroupSups = suppliers.filter((s) => !s.isPendingAmbiguous);
      const cntCommit = liveGroupSups.filter((s) => s.hasCommit).length;
      const cntTopAcc = liveGroupSups.filter((s) => s.hasTopAccount).length;
      const cntVoucher = liveGroupSups.filter((s) => s.hasVoucher).length;
      const cntPendingGroup = liveGroupSups.filter((s) => s.legacyCommitVoucherPending).length;
      const cntAllCommitTopAcc = liveGroupSups.filter((s) => s.hasCommit || s.hasTopAccount || s.hasVoucher || s.legacyCommitVoucherPending).length;
      const commitPillsList = [
        ['all', 'Tất cả Commit / Top ACC', cntAllCommitTopAcc],
        ['commit', 'Commit', cntCommit],
        ['top_account', 'Top Account', cntTopAcc],
        ['voucher', 'Voucher', cntVoucher]
      ];
      if (cntPendingGroup > 0 || state.commitTopAccFilter === 'pending_group') {
        commitPillsList.push(['pending_group', 'Chờ xác nhận nhóm', cntPendingGroup]);
      }
      for (const [val, lbl, cnt] of commitPillsList) {
        const b = el(
          doc,
          'button',
          `tt-ol-btn tt-ol-btn-sm ${state.commitTopAccFilter === val ? 'tt-ol-btn-primary' : 'tt-ol-btn-soft'}`,
          `${lbl} (${cnt})`
        );
        b.type = 'button';
        b.setAttribute('data-commit-top-acc-filter', val);
        b.addEventListener('click', () => {
          state.commitTopAccFilter = val;
          pageState.resetVisibleLimit();
          renderDirectoryFilters();
          renderDirectoryList();
        });
        pills.appendChild(b);
      }
      const rightActs = el(doc, 'div', 'tt-ol-head-actions');
      if (canEdit && typeof client?.syncCommitVoucherTopAccSheet === 'function') {
        const syncVwxBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Đồng bộ từ Sheet (Cột V/W/X)');
        syncVwxBtn.type = 'button';
        syncVwxBtn.setAttribute('data-sup-action', 'sync-commit-vwx-sheet');
        syncVwxBtn.addEventListener('click', async () => {
          syncVwxBtn.disabled = true;
          syncVwxBtn.textContent = 'Đang đồng bộ 49 NCC...';
          try {
            const res = await client.syncCommitVoucherTopAccSheet({ dryRun: false });
            if (!res || res.ok === false) {
              throw new Error(res?.message || res?.error || 'Đồng bộ tab Commit - Voucher - Top Account thất bại.');
            }
            toast(
              `Đã đồng bộ ${Number(res.updatedCount || 0)} cơ sở từ tab Commit - Voucher - Top Account (Cột V/W/X), giữ nguyên tab giá đang ẩn & hợp đồng cũ.`,
              'success'
            );
            await loadSuppliers();
          } catch (err) {
            toast(err?.message || 'Không thể đồng bộ từ Sheet Commit - Voucher - Top Account.', 'error');
          } finally {
            syncVwxBtn.disabled = false;
            syncVwxBtn.textContent = 'Đồng bộ từ Sheet (Cột V/W/X)';
          }
        });
        rightActs.appendChild(syncVwxBtn);
      }
      const goNightsBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Mở bảng Theo dõi số đêm 2027 >');
      goNightsBtn.type = 'button';
      goNightsBtn.addEventListener('click', () => {
        state.mode = 'commit_2027';
        renderAll();
        if (!commit2027LoadedOnce && !commit2027Loading) loadCommit2027Board({ year: Number(state.commitYear) || 2027 });
      });
      rightActs.appendChild(goNightsBtn);
      cBar.append(pills, rightActs);
      filterSlot.appendChild(cBar);
    }

    // 1-row compact Search + 'Bộ lọc' button (matching IMG_10)
    const searchBar = el(doc, 'div', 'tt-sup-search-bar');

    const searchWrap = el(doc, 'div', 'tt-ol-search-wrap');
    const sIcon = el(doc, 'span', 'tt-ol-search-icon');
    sIcon.appendChild(createSvgIcon(doc, 'search'));
    searchWrap.appendChild(sIcon);

    const sInput = doc.createElement('input');
    sInput.type = 'search';
    sInput.className = 'tt-ol-search-input';
    sInput.placeholder = 'Tìm tên, mã NCC, địa điểm...';
    sInput.setAttribute('aria-label', 'Tìm kiếm nhà cung cấp');
    sInput.setAttribute('data-sup-search-input', '1');
    sInput.value = state.q;
    sInput.addEventListener('input', () => {
      state.q = sInput.value;
      pageState.resetVisibleLimit();
      renderDirectoryList();
    });
    searchWrap.appendChild(sInput);
    searchBar.appendChild(searchWrap);

    const activeCount = countActiveDirectoryFilters();
    const filterToggleBtn = el(
      doc,
      'button',
      `tt-sup-filter-toggle-btn${(state.filterOpen || activeCount > 0) ? ' is-active' : ''}`
    );
    filterToggleBtn.type = 'button';
    filterToggleBtn.setAttribute('data-sup-action', 'toggle-filter-panel');
    filterToggleBtn.setAttribute('aria-expanded', state.filterOpen ? 'true' : 'false');
    filterToggleBtn.appendChild(doc.createTextNode(activeCount > 0 ? `Bộ lọc (${activeCount})` : 'Bộ lọc'));
    filterToggleBtn.appendChild(createSvgIcon(doc, 'chevron'));
    filterToggleBtn.addEventListener('click', () => {
      state.filterOpen = !state.filterOpen;
      filterPanel.hidden = !state.filterOpen;
      filterToggleBtn.setAttribute('aria-expanded', state.filterOpen ? 'true' : 'false');
      filterToggleBtn.className = `tt-sup-filter-toggle-btn${(state.filterOpen || countActiveDirectoryFilters() > 0) ? ' is-active' : ''}`;
    });
    searchBar.appendChild(filterToggleBtn);
    filterSlot.appendChild(searchBar);

    // Active filter chips strip when filters are active
    if (activeCount > 0) {
      const chipsBar = el(doc, 'div', 'tt-ol-active-chips');
      chipsBar.setAttribute('data-sup-active-chips', '1');
      const addChip = (label, onRemove) => {
        const chip = el(doc, 'span', 'tt-ol-active-chip');
        chip.appendChild(doc.createTextNode(label));
        const rm = el(doc, 'button', 'tt-ol-active-chip-rm', '×');
        rm.type = 'button';
        rm.setAttribute('aria-label', `Xóa bộ lọc ${label}`);
        rm.addEventListener('click', () => {
          onRemove();
          pageState.resetVisibleLimit();
          renderDirectoryFilters();
          renderCommit2027Panel();
          renderDirectoryList();
        });
        chip.appendChild(rm);
        chipsBar.appendChild(chip);
      };
      if (state.serviceType !== 'all') {
        addChip(`Dịch vụ: ${SERVICE_TYPE_MAP[state.serviceType] || state.serviceType}`, () => { state.serviceType = 'all'; });
      }
      if (state.verifyFilter !== 'all') {
        const vObj = VERIFY_FILTERS.find((x) => x.value === state.verifyFilter);
        addChip(`Email: ${vObj?.label || state.verifyFilter}`, () => { state.verifyFilter = 'all'; });
      }
      if (state.priceSheetFilter !== 'all') {
        addChip(`Bảng giá: ${SUPPLIER_PRICE_SHEET_LABELS[state.priceSheetFilter] || state.priceSheetFilter}`, () => { state.priceSheetFilter = 'all'; });
      }
      if (state.contentOwnerFilter && state.contentOwnerFilter !== 'all') {
        const coOpt = buildContentOwnerFilterOptions().find((o) => o.value === state.contentOwnerFilter);
        addChip(`Phụ trách content: ${coOpt?.label || state.contentOwnerFilter}`, () => { state.contentOwnerFilter = 'all'; });
      }
      for (const fg of state.fundGroups) {
        addChip(`Quỹ: ${FUND_GROUP_LABELS[fg] || fg}`, () => {
          state.fundGroups = state.fundGroups.filter((g) => g !== fg);
        });
      }
      const clearAll = el(doc, 'button', 'tt-ol-clear-all-link', 'Xóa tất cả');
      clearAll.type = 'button';
      clearAll.addEventListener('click', () => {
        state.serviceType = 'all';
        state.verifyFilter = 'all';
        state.priceSheetFilter = 'all';
        state.contentOwnerFilter = 'all';
        state.fundGroups = [];
        pageState.resetVisibleLimit();
        renderDirectoryFilters();
        renderCommit2027Panel();
        renderDirectoryList();
      });
      chipsBar.appendChild(clearAll);
      filterSlot.appendChild(chipsBar);
    }

    // Collapsible Filter Panel (kept in DOM with hidden=!state.filterOpen for zero-latency toggle & full compatibility)
    const filterPanel = el(doc, 'div', 'tt-sup-filter-panel');
    filterPanel.setAttribute('data-sup-filter-panel', '1');
    filterPanel.hidden = !state.filterOpen;

    const panelGrid = el(doc, 'div', 'tt-sup-filter-panel-grid');

    const typeSel = doc.createElement('select');
    typeSel.className = 'tt-ol-select';
    typeSel.setAttribute('aria-label', 'Lọc theo loại dịch vụ');
    const allTypeOpt = doc.createElement('option');
    allTypeOpt.value = 'all';
    allTypeOpt.textContent = 'Tất cả loại dịch vụ';
    typeSel.appendChild(allTypeOpt);
    for (const st of SERVICE_TYPES) {
      const o = doc.createElement('option');
      o.value = st.value;
      o.textContent = st.label;
      if (state.serviceType === st.value) o.selected = true;
      typeSel.appendChild(o);
    }
    typeSel.addEventListener('change', () => {
      state.serviceType = typeSel.value;
      pageState.resetVisibleLimit();
      renderDirectoryFilters();
      renderDirectoryList();
    });
    panelGrid.appendChild(typeSel);

    const verSel = doc.createElement('select');
    verSel.className = 'tt-ol-select';
    verSel.setAttribute('aria-label', 'Lọc theo trạng thái xác minh email');
    for (const vf of VERIFY_FILTERS) {
      const o = doc.createElement('option');
      o.value = vf.value;
      o.textContent = vf.label;
      if (state.verifyFilter === vf.value) o.selected = true;
      verSel.appendChild(o);
    }
    verSel.addEventListener('change', () => {
      state.verifyFilter = verSel.value;
      pageState.resetVisibleLimit();
      renderDirectoryFilters();
      renderDirectoryList();
    });
    panelGrid.appendChild(verSel);

    // #21: Price Sheet 6-status filter + quick toggle "Chưa làm giá"
    const priceSel = doc.createElement('select');
    priceSel.className = 'tt-ol-select';
    priceSel.setAttribute('aria-label', 'Lọc theo trạng thái Bảng giá');
    priceSel.setAttribute('data-price-filter-select', 'true');
    const allPriceOpt = doc.createElement('option');
    allPriceOpt.value = 'all';
    allPriceOpt.textContent = 'Tất cả Bảng giá';
    priceSel.appendChild(allPriceOpt);
    for (const key of Object.keys(SUPPLIER_PRICE_SHEET_STATUSES)) {
      const o = doc.createElement('option');
      o.value = key;
      o.textContent = SUPPLIER_PRICE_SHEET_LABELS[key] || key;
      if (state.priceSheetFilter === key) o.selected = true;
      priceSel.appendChild(o);
    }
    priceSel.addEventListener('change', () => {
      state.priceSheetFilter = priceSel.value;
      pageState.resetVisibleLimit();
      renderDirectoryFilters();
      renderDirectoryList();
    });
    panelGrid.appendChild(priceSel);

    // M35.03: Filter by Người phụ trách content (staff name, Chưa phân công, Chờ đối chiếu, NV đã/tạm nghỉ)
    const ownerSel = doc.createElement('select');
    ownerSel.className = 'tt-ol-select';
    ownerSel.setAttribute('aria-label', 'Lọc theo Người phụ trách content');
    ownerSel.setAttribute('data-content-owner-filter', 'true');
    for (const opt of buildContentOwnerFilterOptions()) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (state.contentOwnerFilter === opt.value) o.selected = true;
      ownerSel.appendChild(o);
    }
    ownerSel.addEventListener('change', () => {
      state.contentOwnerFilter = ownerSel.value;
      pageState.resetVisibleLimit();
      renderDirectoryFilters();
      renderDirectoryList();
    });
    panelGrid.appendChild(ownerSel);
    filterPanel.appendChild(panelGrid);

    const quickRow = el(doc, 'div', 'tt-ol-head-actions');
    quickRow.style.flexWrap = 'wrap';
    quickRow.style.gap = '6px';

    const notPricedActive = state.priceSheetFilter === SUPPLIER_PRICE_SHEET_STATUSES.NOT_PRICED_YET;
    const notPricedBtn = el(
      doc,
      'button',
      `tt-ol-btn tt-ol-btn-sm ${notPricedActive ? 'tt-ol-btn-primary' : 'tt-ol-btn-soft'}`,
      'Chưa làm giá'
    );
    notPricedBtn.type = 'button';
    notPricedBtn.setAttribute('data-price-filter', SUPPLIER_PRICE_SHEET_STATUSES.NOT_PRICED_YET);
    notPricedBtn.setAttribute('aria-pressed', notPricedActive ? 'true' : 'false');
    notPricedBtn.addEventListener('click', () => {
      state.priceSheetFilter = notPricedActive ? 'all' : SUPPLIER_PRICE_SHEET_STATUSES.NOT_PRICED_YET;
      pageState.resetVisibleLimit();
      renderDirectoryFilters();
      renderDirectoryList();
    });
    quickRow.appendChild(notPricedBtn);

    // Issue #4: Fund Group filter ("Nhóm quỹ": Tất cả | Commit | Voucher | Top Account | Quỹ Ôm)
    const fundWrap = el(doc, 'div', 'tt-sup-fund-filter');
    fundWrap.setAttribute('role', 'group');
    fundWrap.setAttribute('aria-label', 'Lọc theo Nhóm quỹ');
    fundWrap.style.display = 'inline-flex';
    fundWrap.style.flexWrap = 'wrap';
    fundWrap.style.alignItems = 'center';
    fundWrap.style.gap = '6px';

    const fundLbl = el(doc, 'span', 'tt-ol-meta-hint', 'Nhóm quỹ:');
    fundLbl.style.fontWeight = '600';
    fundWrap.appendChild(fundLbl);

    for (const opt of FUND_GROUP_OPTIONS) {
      const isSelected = opt.value === 'all'
        ? state.fundGroups.length === 0
        : state.fundGroups.includes(opt.value);
      const btn = el(
        doc,
        'button',
        `tt-ol-btn tt-ol-btn-sm ${isSelected ? 'tt-ol-btn-primary' : 'tt-ol-btn-soft'}`,
        opt.label
      );
      btn.type = 'button';
      btn.setAttribute('data-fund-filter', opt.value);
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      btn.addEventListener('click', () => {
        if (opt.value === 'all') {
          state.fundGroups = [];
        } else if (state.fundGroups.includes(opt.value)) {
          state.fundGroups = state.fundGroups.filter((g) => g !== opt.value);
        } else {
          state.fundGroups = [...state.fundGroups, opt.value];
        }
        pageState.resetVisibleLimit();
        renderDirectoryFilters();
        renderCommit2027Panel();
        renderDirectoryList();
        if (
          state.fundGroups.some((g) => g === 'commit' || g === 'voucher' || g === 'top_account' || g === 'commit_voucher')
          && !commit2027LoadedOnce
          && !commit2027Loading
        ) {
          loadCommit2027Board();
        }
      });
      fundWrap.appendChild(btn);
    }
    quickRow.appendChild(fundWrap);
    filterPanel.appendChild(quickRow);

    filterSlot.appendChild(filterPanel);
  }

  async function quickToggleNoPriceNeeded(sup) {
    if (!canEdit || !client) return;
    const nextVal = !sup.noPriceNeeded;
    try {
      await client.updateSupplier(sup.supplierCode, {
        noPriceNeeded: nextVal,
        priceSheetStatus: nextVal ? SUPPLIER_PRICE_SHEET_STATUSES.NO_PRICE_NEEDED : ''
      });
      toast(
        nextVal
          ? `Đã đánh dấu "${SUPPLIER_PRICE_SHEET_LABELS.NO_PRICE_NEEDED}" cho ${getDisplaySupplierCode(sup)}.`
          : `Đã bỏ cờ "${SUPPLIER_PRICE_SHEET_LABELS.NO_PRICE_NEEDED}" cho ${getDisplaySupplierCode(sup)}.`,
        'success'
      );
      await loadSuppliers();
    } catch (err) {
      toast(err?.message || 'Không thể cập nhật trạng thái bảng giá.', 'error');
    }
  }

  function buildPriceSheetBadgeEl(sup) {
    const info = sup.priceSheetInfo || resolveClientPriceSheetStatus(sup);
    const wrap = el(doc, 'div', 'tt-price-cell');
    const badge = el(doc, 'span', info.cls, info.label);
    badge.setAttribute('data-price-sheet-status', info.status);
    wrap.appendChild(badge);
    if (info.status === SUPPLIER_PRICE_SHEET_STATUSES.HAS_PRICE_SHEET && info.link) {
      const a = el(doc, 'a', 'tt-price-link', 'Mở bảng giá');
      a.href = info.link;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.setAttribute('data-price-sheet-link', 'true');
      wrap.appendChild(a);
    }
    if (canEdit) {
      const flagBtn = el(
        doc,
        'button',
        'tt-price-flag-btn',
        sup.noPriceNeeded ? 'Bỏ cờ không cần giá' : 'Không cần bảng giá'
      );
      flagBtn.type = 'button';
      flagBtn.setAttribute('data-action', 'toggle-no-price-needed');
      flagBtn.setAttribute('data-supplier-code', sup.supplierCode);
      flagBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        quickToggleNoPriceNeeded(sup);
      });
      wrap.appendChild(flagBtn);
    }
    return wrap;
  }

  async function quickToggleVerify(sup) {
    if (!canEdit || !client || !sup.bookingEmail) return;
    const nextVal = !sup.emailVerified;
    const nextStatus = nextVal ? 'Đã xác minh' : 'Chờ xác minh';
    try {
      await client.updateSupplier(sup.supplierCode, {
        emailVerified: nextVal,
        emailVerifiedStatus: nextStatus
      });
      toast(
        nextVal
          ? `Đã xác minh email cho ${sup.supplierCode}.`
          : `Đã bỏ trạng thái xác minh cho ${sup.supplierCode}.`,
        'success'
      );
      await loadSuppliers();
    } catch (err) {
      toast(err?.message || 'Không thể cập nhật trạng thái xác minh.', 'error');
    }
  }

  function renderDirectoryList() {
    closeActiveRowMenu();
    metaRow.innerHTML = '';
    bodySlot.innerHTML = '';
    pagerSlot.innerHTML = '';

    if (isLoading && suppliers.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Đang tải danh mục nhà cung cấp...'));
      bodySlot.appendChild(box);
      return;
    }

    if (errorMsg) {
      const box = el(doc, 'div', 'tt-ol-state-box is-error');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không thể tải danh mục nhà cung cấp'));
      box.appendChild(el(doc, 'div', '', errorMsg));
      bodySlot.appendChild(box);
      return;
    }

    const filtered = getFilteredSuppliers();
    const sliced = pageState.slice(filtered);
    const pageRows = sliced.items;

    metaRow.appendChild(
      renderOpsPageSizeBar({
        doc,
        totalCount: sliced.totalCount,
        shownCount: sliced.shownCount,
        unitLabel: 'cơ sở',
        pageSize: sliced.pageSize,
        titleText: state.mode === 'commit_top_acc' ? 'Commit / Top ACC' : 'Danh mục nhà cung cấp',
        selectLabel: 'Hiển thị',
        options: SUPPLIER_PAGE_SIZE_OPTIONS,
        extraClass: 'tt-sup-dir-head-bar',
        onPageSizeChange: (nextSize) => {
          pageState.setPageSize(nextSize);
          renderDirectoryList();
        }
      })
    );

    if (filtered.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không tìm thấy nhà cung cấp phù hợp'));
      box.appendChild(
        el(
          doc,
          'div',
          '',
          canCreateSupplier
            ? 'Bạn có thể nhấn "+ Tạo NCC" hoặc mở mục "Đồng bộ & kiểm tra" để khởi tạo / nhập email.'
            : 'Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc.'
        )
      );
      bodySlot.appendChild(box);
      return;
    }

    // Mobile Cards (#18: short code ONLY, hide long technical facilityId; #21: Bảng giá badge)
    const cardsWrap = el(doc, 'div', 'tt-sup-cards');
    for (const sup of pageRows) {
      const ver = getVerificationStatus(sup);
      const shortCode = getDisplaySupplierCode(sup);
      const card = el(doc, 'article', 'tt-sup-card');
      card.setAttribute('data-supplier-code', sup.supplierCode);
      card.setAttribute('data-short-code', shortCode);

      const cHead = el(doc, 'div', 'tt-sup-card-head');
      const leftHead = el(doc, 'div');
      leftHead.appendChild(el(doc, 'span', 'tt-sup-code', shortCode));
      if (!sup.facilityId && sup.serviceType === 'hotel') {
        leftHead.appendChild(el(doc, 'div', 'tt-sup-fid', 'Chưa ghép cơ sở'));
      }
      cHead.appendChild(leftHead);
      cHead.appendChild(el(doc, 'span', 'tt-sup-svc-pill', SERVICE_TYPE_MAP[sup.serviceType] || 'Khác'));
      card.appendChild(cHead);

      const nameH = el(doc, 'h2', 'tt-sup-card-name');
      const nameBtn = el(doc, 'button', 'tt-sup-name-btn', sup.name || 'Chưa có tên');
      nameBtn.type = 'button';
      nameBtn.addEventListener('click', () => openSupplierDetailModal(sup));
      nameH.appendChild(nameBtn);
      card.appendChild(nameH);

      if (sup.location) {
        card.appendChild(el(doc, 'div', 'tt-sup-card-loc', sup.location));
      }

      const cardEmailLabels = getSupplierEmailFieldLabels(sup.serviceType);
      if (sup.bookingEmail) {
        const ccSuffix = Array.isArray(sup.bookingCcEmails) && sup.bookingCcEmails.length > 0
          ? ` +${sup.bookingCcEmails.length} CC`
          : '';
        const emEl = el(doc, 'div', 'tt-sup-email', `${sup.bookingEmail}${ccSuffix}`);
        emEl.setAttribute('data-sup-email-label', cardEmailLabels.shortLabel);
        card.appendChild(emEl);
      } else {
        const emEmpty = el(doc, 'div', 'tt-sup-email-empty', cardEmailLabels.emptyLabel);
        emEmpty.setAttribute('data-sup-email-label', cardEmailLabels.shortLabel);
        card.appendChild(emEmpty);
      }
      if ((Array.isArray(sup.fundGroups) && sup.fundGroups.length > 0) || sup.legacyCommitVoucherPending) {
        const fgRow = el(doc, 'div', 'tt-ol-head-actions');
        fgRow.style.marginTop = '4px';
        for (const fg of sup.fundGroups) {
          fgRow.appendChild(el(doc, 'span', 'tt-sup-svc-pill', FUND_GROUP_LABELS[fg] || fg));
        }
        if (sup.legacyCommitVoucherPending) {
          fgRow.appendChild(el(doc, 'span', 'tt-ol-badge st-waiting_supplier', 'Commit/Voucher (chờ đối chiếu)'));
        }
        card.appendChild(fgRow);
      }

      const priceRow = el(doc, 'div', 'tt-sup-card-price-row');
      priceRow.appendChild(el(doc, 'span', 'tt-ol-meta-hint', 'Bảng giá:'));
      priceRow.appendChild(buildPriceSheetBadgeEl(sup));
      card.appendChild(priceRow);

      const cFoot = el(doc, 'div', 'tt-sup-card-foot');
      const statusWrap = el(doc, 'div', 'tt-ol-head-actions');
      statusWrap.appendChild(el(doc, 'span', `tt-ol-badge ${ver.cls}`, ver.label));
      if (sup.catalogHidden === true) {
        const hiddenBadge = el(doc, 'span', 'tt-ol-badge st-draft_unsent tt-sup-catalog-hidden-badge', 'Đang ẩn trên File Chuẩn');
        hiddenBadge.setAttribute('data-catalog-hidden-badge', '1');
        statusWrap.appendChild(hiddenBadge);
      }
      cFoot.appendChild(statusWrap);

      const actWrap = el(doc, 'div', 'tt-ol-head-actions');
      const detailBtn = el(
        doc,
        'button',
        'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm',
        sup.serviceType === 'hotel' ? 'Số đêm & Commit' : 'Chi tiết'
      );
      detailBtn.type = 'button';
      detailBtn.addEventListener('click', () => openSupplierDetailModal(sup));
      actWrap.appendChild(detailBtn);

      if (canCreateSupplier) {
        const editBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Sửa');
        editBtn.type = 'button';
        editBtn.setAttribute('data-sup-action', 'edit');
        editBtn.addEventListener('click', () => openSupplierModal(sup));
        actWrap.appendChild(editBtn);
      }
      cFoot.appendChild(actWrap);

      card.appendChild(cFoot);
      cardsWrap.appendChild(card);
    }
    bodySlot.appendChild(cardsWrap);

    // Desktop Table (#18: short code ONLY; #21: Bảng giá column; T33-M02: 7-col fixed layout IMG_04 + 8 short Loại DV + popover ⋯)
    const tableWrap = el(doc, 'div', 'tt-sup-table-wrap tt-sup-dir-table-wrap');
    const table = el(doc, 'table', 'tt-ol-table tt-sup-dir-table');
    table.setAttribute('aria-label', 'Bảng danh mục nhà cung cấp');

    const colgroup = doc.createElement('colgroup');
    for (const colDef of SUPPLIER_DESKTOP_COL_WIDTHS) {
      const colEl = el(doc, 'col', colDef.colClass);
      colEl.style.width = colDef.width;
      colEl.setAttribute('data-sup-col', colDef.key);
      colgroup.appendChild(colEl);
    }
    table.appendChild(colgroup);

    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    for (const colDef of SUPPLIER_DESKTOP_COL_WIDTHS) {
      const th = el(doc, 'th', colDef.thClass, colDef.label);
      th.scope = 'col';
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    for (let rowIndex = 0; rowIndex < pageRows.length; rowIndex += 1) {
      const sup = pageRows[rowIndex];
      const ver = getVerificationStatus(sup);
      const shortCode = getDisplaySupplierCode(sup);
      const tr = doc.createElement('tr');
      tr.setAttribute('data-supplier-code', sup.supplierCode);
      tr.setAttribute('data-short-code', shortCode);

      const tdCode = el(doc, 'td', 'tt-sup-td-code');
      tdCode.appendChild(el(doc, 'span', 'tt-sup-code', shortCode));
      if (!sup.facilityId && sup.serviceType === 'hotel') {
        tdCode.appendChild(el(doc, 'div', 'tt-sup-fid', 'Chưa ghép cơ sở'));
      }
      tr.appendChild(tdCode);

      const tdName = el(doc, 'td', 'tt-sup-td-name');
      const nameWrap = el(doc, 'div', 'tt-ol-num-strong tt-sup-dir-name-wrap');
      const nameBtn = el(doc, 'button', 'tt-sup-name-btn', sup.name || 'Chưa có tên');
      nameBtn.type = 'button';
      nameBtn.addEventListener('click', () => openSupplierDetailModal(sup));
      nameWrap.appendChild(nameBtn);
      tdName.appendChild(nameWrap);
      if (sup.location) {
        tdName.appendChild(el(doc, 'div', 'tt-ol-td-staff-branch tt-sup-dir-loc', sup.location));
      }
      tr.appendChild(tdName);

      const tdSvc = el(doc, 'td', 'tt-sup-td-svc');
      const svcStack = el(doc, 'div', 'tt-sup-dir-svc-stack');
      const fullSvcLabel = SERVICE_TYPE_MAP[sup.serviceType] || 'Khác';
      const shortSvcLabel = getSupplierDesktopServiceShortLabel(sup.serviceType);
      const svcLabelEl = el(doc, 'span', 'tt-sup-svc-pill tt-sup-dir-svc-label', shortSvcLabel);
      svcLabelEl.setAttribute('data-sup-svc-short', shortSvcLabel);
      svcLabelEl.setAttribute('title', fullSvcLabel);
      svcStack.appendChild(svcLabelEl);
      if (Array.isArray(sup.fundGroups) && sup.fundGroups.length > 0) {
        for (const fg of sup.fundGroups) {
          svcStack.appendChild(el(doc, 'span', 'tt-ol-badge st-confirmed tt-sup-dir-sub-badge', FUND_GROUP_LABELS[fg] || fg));
        }
      }
      if (sup.legacyCommitVoucherPending) {
        svcStack.appendChild(el(doc, 'span', 'tt-ol-badge st-waiting_supplier tt-sup-dir-sub-badge', 'Chờ đối chiếu nhóm'));
      }
      tdSvc.appendChild(svcStack);
      tr.appendChild(tdSvc);

      const tdPrice = el(doc, 'td', 'tt-sup-td-price');
      tdPrice.appendChild(buildPriceSheetBadgeEl(sup));
      tr.appendChild(tdPrice);

      const rowEmailLabels = getSupplierEmailFieldLabels(sup.serviceType);
      const tdEmail = el(doc, 'td', 'tt-sup-td-email');
      tdEmail.setAttribute('data-sup-email-label', rowEmailLabels.shortLabel);
      if (sup.bookingEmail) {
        const ccList = Array.isArray(sup.bookingCcEmails) ? sup.bookingCcEmails.filter(Boolean) : [];
        const ccSuffix = ccList.length > 0 ? ` +${ccList.length} CC` : '';
        const emailDiv = el(doc, 'div', 'tt-sup-email tt-sup-dir-email');
        appendEmailWithAtBreak(doc, emailDiv, sup.bookingEmail, ccSuffix);
        tdEmail.appendChild(emailDiv);
        if (ccList.length > 0) {
          const ccLine = el(doc, 'div', 'tt-ol-meta-hint tt-sup-cc-line');
          ccLine.appendChild(doc.createTextNode('CC: '));
          ccList.forEach((ccAddr, idx) => {
            if (idx > 0) {
              ccLine.appendChild(doc.createTextNode('; '));
              ccLine.appendChild(doc.createElement('wbr'));
            }
            appendEmailWithAtBreak(doc, ccLine, ccAddr);
          });
          tdEmail.appendChild(ccLine);
        }
      } else {
        tdEmail.appendChild(el(doc, 'div', 'tt-sup-email-empty', rowEmailLabels.emptyLabel));
      }
      tr.appendChild(tdEmail);

      const tdVer = el(doc, 'td', 'tt-sup-td-status');
      const statusStack = el(doc, 'div', 'tt-sup-dir-status-stack');
      statusStack.appendChild(el(doc, 'span', `tt-ol-badge ${ver.cls}`, ver.label));
      if (sup.catalogHidden === true) {
        const hiddenBadge = el(doc, 'span', 'tt-ol-badge st-draft_unsent tt-sup-catalog-hidden-badge tt-sup-dir-sub-badge', 'Đang ẩn trên File Chuẩn');
        hiddenBadge.setAttribute('data-catalog-hidden-badge', '1');
        statusStack.appendChild(hiddenBadge);
      }
      tdVer.appendChild(statusStack);
      tr.appendChild(tdVer);

      const tdAct = el(doc, 'td', 'tt-sup-td-actions');
      const actWrap = el(doc, 'div', 'tt-sup-dir-act-wrap');
      const detailBtn = el(
        doc,
        'button',
        'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm tt-sup-dir-detail-btn',
        sup.serviceType === 'hotel' ? 'Theo dõi số đêm' : 'Chi tiết'
      );
      detailBtn.type = 'button';
      detailBtn.setAttribute('data-sup-action', 'track-nights');
      detailBtn.addEventListener('click', () => {
        closeActiveRowMenu();
        openSupplierDetailModal(sup);
      });
      actWrap.appendChild(detailBtn);

      if (canCreateSupplier) {
        const isNearEnd = pageRows.length >= 3 && rowIndex >= pageRows.length - 2;
        const moreWrap = el(doc, 'div', 'tt-sup-more-wrap');
        const moreBtn = el(doc, 'button', 'tt-sup-more-btn', '\u22EF');
        moreBtn.type = 'button';
        moreBtn.setAttribute('data-sup-action', 'row-more-menu');
        moreBtn.setAttribute('aria-label', `Thao tác khác cho ${sup.name || shortCode}`);
        moreBtn.setAttribute('aria-haspopup', 'menu');
        moreBtn.setAttribute('aria-expanded', 'false');
        moreBtn.title = 'Thao tác khác';

        const menu = el(doc, 'div', `tt-sup-action-menu${isNearEnd ? ' is-dropup' : ''}`);
        menu.setAttribute('role', 'menu');
        menu.setAttribute('data-sup-row-menu', sup.supplierCode);
        menu.hidden = true;

        if (sup.bookingEmail) {
          const vBtn = el(
            doc,
            'button',
            'tt-sup-action-item',
            sup.emailVerified ? 'Bỏ xác minh' : 'Xác minh'
          );
          vBtn.type = 'button';
          vBtn.setAttribute('role', 'menuitem');
          vBtn.setAttribute('data-sup-action', 'toggle-verify');
          vBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            closeActiveRowMenu();
            quickToggleVerify(sup);
          });
          menu.appendChild(vBtn);
        }

        const editBtn = el(doc, 'button', 'tt-sup-action-item', 'Sửa');
        editBtn.type = 'button';
        editBtn.setAttribute('role', 'menuitem');
        editBtn.setAttribute('data-sup-action', 'edit');
        editBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          closeActiveRowMenu();
          openSupplierModal(sup);
        });
        menu.appendChild(editBtn);

        moreBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const wasOpen = !menu.hidden;
          closeActiveRowMenu();
          if (!wasOpen) {
            let shouldDropUp = isNearEnd;
            try {
              const winH = doc.defaultView?.innerHeight || 0;
              const rect = typeof moreBtn.getBoundingClientRect === 'function'
                ? moreBtn.getBoundingClientRect()
                : null;
              if (winH > 0 && rect && rect.bottom > 0 && (winH - rect.bottom) < 130) {
                shouldDropUp = true;
              }
            } catch (_) {}
            menu.classList.toggle('is-dropup', shouldDropUp);
            menu.hidden = false;
            moreBtn.setAttribute('aria-expanded', 'true');
            moreWrap.classList.add('is-open');
            tr.classList.add('has-open-menu');
            activeRowMenu = { menu, trigger: moreBtn, wrap: moreWrap, row: tr };
          }
        });

        moreWrap.appendChild(moreBtn);
        moreWrap.appendChild(menu);
        actWrap.appendChild(moreWrap);
      }
      tdAct.appendChild(actWrap);
      tr.appendChild(tdAct);

      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    bodySlot.appendChild(tableWrap);

    // Progressive load-more button when "Toàn bộ" has additional batches
    if (sliced.isProgressiveAll && sliced.hasMore) {
      const moreBtn = renderOpsLoadMoreButton({
        doc,
        remainingCount: sliced.remainingCount,
        batchSize: 100,
        unitLabel: 'cơ sở',
        onLoadMore: () => {
          pageState.loadMore();
          renderDirectoryList();
        }
      });
      if (moreBtn) pagerSlot.appendChild(moreBtn);
    }
  }

  function renderAmbiguousQueue() {
    metaRow.innerHTML = '';
    bodySlot.innerHTML = '';
    pagerSlot.innerHTML = '';

    metaRow.appendChild(
      el(
        doc,
        'div',
        'tt-ol-meta-count',
        `${ambiguousQueue.length} bản ghi khớp mơ hồ chờ Phòng Sản phẩm xử lý`
      )
    );
    metaRow.appendChild(
      el(
        doc,
        'div',
        'tt-ol-meta-hint',
        'Hệ thống tuyệt đối không tự gộp hồ sơ theo tên. Vui lòng đối chiếu địa điểm/ID rồi chọn đúng mã NCC.'
      )
    );

    if (ambiguousQueue.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Hàng đợi khớp mơ hồ đang trống'));
      box.appendChild(el(doc, 'div', '', 'Tất cả cơ sở đồng bộ đều đã khớp mã NCC rõ ràng.'));
      bodySlot.appendChild(box);
      return;
    }

    for (const entry of ambiguousQueue) {
      const card = el(doc, 'article', 'tt-sup-amb-card');
      card.setAttribute('data-ambiguous-id', entry.entryId);

      const top = el(doc, 'div', 'tt-sup-card-head');
      const left = el(doc, 'div');
      left.appendChild(el(doc, 'h2', 'tt-sup-card-name', entry.name));
      const details = [
        entry.facilityId ? `ID nguồn: ${entry.facilityId}` : 'Thiếu ID cơ sở',
        entry.location || ''
      ].filter(Boolean).join(' · ');
      left.appendChild(el(doc, 'div', 'tt-sup-card-loc', details));
      top.appendChild(left);
      top.appendChild(el(doc, 'span', 'tt-ol-badge st-waiting_supplier', 'Cần đối chiếu'));
      card.appendChild(top);

      card.appendChild(el(doc, 'div', 'tt-ol-meta-hint', entry.reason));

      if (canEdit) {
        const controls = el(doc, 'div', 'tt-sup-amb-grid');
        const sel = doc.createElement('select');
        sel.className = 'tt-ol-select';
        sel.setAttribute('aria-label', `Chọn mã NCC để gắn cho ${entry.name}`);

        const emptyOpt = doc.createElement('option');
        emptyOpt.value = '';
        emptyOpt.textContent = '-- Chọn mã NCC đích để nối --';
        sel.appendChild(emptyOpt);

        const addedCodes = new Set();
        for (const cand of entry.candidates) {
          const code = String(cand?.supplierCode || cand || '').trim().toUpperCase();
          if (!code || addedCodes.has(code)) continue;
          addedCodes.add(code);
          const match = suppliers.find((s) => s.supplierCode === code);
          const o = doc.createElement('option');
          o.value = code;
          o.textContent = `[Gợi ý] ${code} — ${match?.name || cand?.name || code}${match?.location ? ` (${match.location})` : ''}`;
          sel.appendChild(o);
        }

        for (const sup of suppliers) {
          if (addedCodes.has(sup.supplierCode)) continue;
          const o = doc.createElement('option');
          o.value = sup.supplierCode;
          o.textContent = `${sup.supplierCode} — ${sup.name}${sup.location ? ` (${sup.location})` : ''}`;
          sel.appendChild(o);
        }
        controls.appendChild(sel);

        const resolveBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Gắn vào mã này');
        resolveBtn.type = 'button';
        resolveBtn.addEventListener('click', async () => {
          const targetCode = sel.value;
          if (!targetCode) {
            toast('Vui lòng chọn mã NCC trước khi gắn.', 'warning');
            return;
          }
          resolveBtn.disabled = true;
          try {
            await client.resolveAmbiguousSync(entry.entryId, targetCode);
            toast(`Đã nối bản ghi vào mã ${targetCode}.`, 'success');
            await loadSuppliers();
          } catch (err) {
            toast(err?.message || 'Không thể xử lý bản ghi khớp mơ hồ.', 'error');
            resolveBtn.disabled = false;
          }
        });
        controls.appendChild(resolveBtn);

        const newFromBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Tạo NCC mới');
        newFromBtn.type = 'button';
        newFromBtn.addEventListener('click', () => {
          openSupplierModal(null, {
            name: entry.name,
            facilityId: entry.facilityId,
            location: entry.location,
            serviceType: 'hotel'
          });
        });
        controls.appendChild(newFromBtn);
        card.appendChild(controls);
      }

      bodySlot.appendChild(card);
    }
  }

  /* ==================== v6.8.38 (#2 & #20): QUỸ & VOUCHER SUBVIEW ==================== */

  function mergeUnverifiedProfiles(funds = [], serverUnverified = []) {
    const byCode = new Map();
    for (const def of SUPPLIER_FUND_DEFAULT_UNVERIFIED_PROFILES) {
      byCode.set(def.code, { ...def });
    }
    const sources = [
      ...(Array.isArray(serverUnverified) ? serverUnverified : []),
      ...(Array.isArray(funds) ? funds.filter((f) => f && ['AG', 'KK'].includes(String(f.supplierCode || f.code || '').toUpperCase())) : [])
    ];
    for (const item of sources) {
      const code = String(item?.code || item?.supplierCode || '').trim().toUpperCase();
      if (!code) continue;
      const prev = byCode.get(code) || {
        code,
        supplierCode: code,
        supplierName: item.supplierName || code,
        sheetTab: item.sheetTab || `ĐỐI SOÁT ${code}`,
        bankAccountVerificationStatus: 'PENDING_ACCOUNTANT_VERIFY',
        bankAccountNumber: '',
        bankName: '',
        autoTopupAllowed: false
      };
      byCode.set(code, {
        ...prev,
        ...item,
        code,
        supplierCode: code,
        supplierName: item.supplierName || prev.supplierName,
        sheetTab: item.sheetTab || prev.sheetTab
      });
    }
    return Array.from(byCode.values());
  }

  function applyTingeeLedgerResponse(res) {
    const sum = res?.summary && typeof res.summary === 'object' ? res.summary : (res || {});
    const pickNum = (...keys) => {
      for (const k of keys) {
        const v = sum[k];
        if (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) return Number(v);
      }
      return null;
    };
    const qrItems = Array.isArray(res?.qrTransactions)
      ? res.qrTransactions
      : (Array.isArray(res?.qrCollections) ? res.qrCollections : (Array.isArray(res?.qrItems) ? res.qrItems : []));
    const topupItems = Array.isArray(res?.topupItems)
      ? res.topupItems
      : (Array.isArray(res?.topups) ? res.topups : (Array.isArray(res?.batches) ? res.batches : (Array.isArray(res?.entries) ? res.entries : [])));
    const reconciledPaidVnd = pickNum('reconciledPaidVnd', 'reconciledSpendVnd', 'totalPaidVnd', 'paidVnd');
    const totalGrantedCount = pickNum('totalGrantedCount', 'totalTopupCount', 'grantedCount', 'totalCredits');
    const usedCount = pickNum('usedCount', 'totalUsedCount', 'consumedCount');
    const activeRemainingCount = pickNum('activeRemainingCount', 'remainingCount', 'validCount', 'availableCount');
    const hasAnyMetric = [reconciledPaidVnd, totalGrantedCount, usedCount, activeRemainingCount].some((x) => x !== null);
    tingeeState.hasData = Boolean(res?.hasData === true || hasAnyMetric || qrItems.length > 0 || topupItems.length > 0);
    tingeeState.summary = {
      reconciledPaidVnd,
      totalGrantedCount,
      usedCount,
      activeRemainingCount
    };
    tingeeState.qrItems = qrItems;
    tingeeState.topupItems = topupItems;
    tingeeState.loadedOnce = true;
  }

  async function loadTingeeTopupLedger({ force = false } = {}) {
    if (!canViewFundFinance) return;
    if (!client || typeof client.getTingeeTopupLedger !== 'function') {
      tingeeState.loadedOnce = true;
      tingeeState.loading = false;
      renderFundVoucherPanel();
      return;
    }
    if (!force && tingeeState.loading) return;
    tingeeState.loading = true;
    tingeeState.error = '';
    renderFundVoucherPanel();
    try {
      const res = await client.getTingeeTopupLedger({ period: state.agkkPeriod });
      if (destroyed) return;
      applyTingeeLedgerResponse(res);
      tingeeState.loading = false;
      renderFundVoucherPanel();
    } catch (err) {
      if (destroyed) return;
      tingeeState.loading = false;
      tingeeState.loadedOnce = true;
      tingeeState.error = err?.message || 'Không thể tải dữ liệu Tingee QR & Top-up.';
      renderFundVoucherPanel();
    }
  }

  async function handleReconcileTingeeSheet() {
    if (!canMutateFundFinance) return;
    if (!client || typeof client.reconcileTingeeTopupSheet !== 'function') {
      tingeeState.reconcileBanner = {
        tone: 'error',
        message: 'Chưa kết nối hàm đối soát Sheet Top-up Tingee trên máy chủ.'
      };
      renderFundVoucherPanel();
      return;
    }
    tingeeState.reconcileLoading = true;
    tingeeState.reconcileBanner = null;
    renderFundVoucherPanel();
    try {
      const res = await client.reconcileTingeeTopupSheet({ period: state.agkkPeriod });
      if (destroyed) return;
      tingeeState.reconcileLoading = false;
      if (res?.summary || res?.topupItems || res?.qrTransactions) {
        applyTingeeLedgerResponse(res);
      }
      const msg = res?.message || `Đã đối soát sổ Top-up Tingee (${Number(res?.matchedCount ?? res?.syncedCount ?? 0)} mục khớp).`;
      tingeeState.reconcileBanner = { tone: 'success', message: msg };
      toast(msg, 'success');
      renderFundVoucherPanel();
    } catch (err) {
      if (destroyed) return;
      tingeeState.reconcileLoading = false;
      const msg = err?.data?.message || err?.message || 'Đối soát Sheet Top-up Tingee thất bại.';
      tingeeState.reconcileBanner = { tone: 'error', message: msg };
      toast(msg, 'error');
      renderFundVoucherPanel();
    }
  }

  async function loadFundVoucherData() {
    if (!client) return;
    sfvState.loading = true;
    sfvState.error = '';
    renderFundVoucherPanel();
    try {
      const tasks = [];
      if (canViewFundFinance && typeof client.listSupplierFunds === 'function') {
        tasks.push(client.listSupplierFunds({}).then((r) => ({ kind: 'funds', res: r })).catch((e) => ({ kind: 'funds', err: e })));
      }
      if (canViewFundFinance && typeof client.listCommitPoolContracts === 'function') {
        tasks.push(client.listCommitPoolContracts({}).then((r) => ({ kind: 'commit', res: r })).catch((e) => ({ kind: 'commit', err: e })));
      }
      if (canViewFundFinance && typeof client.getTingeeTopupLedger === 'function') {
        tasks.push(client.getTingeeTopupLedger({ period: state.agkkPeriod }).then((r) => ({ kind: 'tingee', res: r })).catch((e) => ({ kind: 'tingee', err: e })));
      }
      if (typeof client.listSupplierVouchers === 'function') {
        tasks.push(client.listSupplierVouchers({}).then((r) => ({ kind: 'vouchers', res: r })).catch((e) => ({ kind: 'vouchers', err: e })));
      }
      const results = await Promise.all(tasks);
      if (destroyed) return;
      for (const r of results) {
        if (r.err) continue;
        if (r.kind === 'funds') {
          const funds = Array.isArray(r.res?.accounts)
            ? r.res.accounts
            : (Array.isArray(r.res?.funds) ? r.res.funds : (Array.isArray(r.res?.items) ? r.res.items : []));
          sfvState.funds = funds;
          sfvState.unverifiedProfiles = mergeUnverifiedProfiles(funds, r.res?.unverifiedProfiles || []);
        } else if (r.kind === 'commit') {
          sfvState.commitContracts = Array.isArray(r.res?.contracts) ? r.res.contracts : (Array.isArray(r.res?.items) ? r.res.items : []);
        } else if (r.kind === 'tingee') {
          applyTingeeLedgerResponse(r.res);
        } else if (r.kind === 'vouchers') {
          sfvState.vouchers = Array.isArray(r.res?.vouchers) ? r.res.vouchers : (Array.isArray(r.res?.items) ? r.res.items : []);
        }
      }
      sfvState.loading = false;
      sfvState.loadedOnce = true;
      renderFundVoucherPanel();
    } catch (err) {
      if (destroyed) return;
      sfvState.loading = false;
      sfvState.loadedOnce = true;
      sfvState.error = err?.message || 'Không thể tải dữ liệu Quỹ & Voucher.';
      renderFundVoucherPanel();
    }
  }

  function openTopupSupplierFundModal(prefill = {}) {
    if (!canMutateFundFinance) return;
    const { modal, mBody, mFoot } = buildModalShell('Nạp quỹ Nhà cung cấp');
    modal.setAttribute('data-sfv-modal', 'topup');

    const supCodeInp = doc.createElement('input');
    supCodeInp.type = 'text';
    supCodeInp.className = 'tt-ol-input';
    supCodeInp.placeholder = 'VD: AG, KK, KS001';
    supCodeInp.value = String(prefill.supplierCode || '');
    supCodeInp.setAttribute('data-sfv-field', 'supplierCode');

    const amtInp = doc.createElement('input');
    amtInp.type = 'number';
    amtInp.min = '1';
    amtInp.className = 'tt-ol-input';
    amtInp.placeholder = 'VD: 10000000';
    amtInp.setAttribute('data-sfv-field', 'amountVnd');

    const proofInp = doc.createElement('input');
    proofInp.type = 'text';
    proofInp.className = 'tt-ol-input';
    proofInp.placeholder = 'Đường dẫn ảnh UNC / mã chứng từ đính kèm (tùy chọn)';
    proofInp.setAttribute('data-sfv-field', 'receiptUrl');

    const noteInp = doc.createElement('textarea');
    noteInp.className = 'tt-ol-textarea';
    noteInp.rows = 2;
    noteInp.placeholder = 'Nội dung nạp quỹ...';
    noteInp.setAttribute('data-sfv-field', 'note');

    const addF = (lbl, node) => {
      const w = el(doc, 'label', 'tt-ol-field');
      w.append(el(doc, 'span', 'tt-ol-label', lbl), node);
      mBody.appendChild(w);
    };
    addF('Mã NCC / Quỹ *', supCodeInp);
    addF('Số tiền nạp (VND) *', amtInp);
    addF('Chứng từ đính kèm (tùy chọn)', proofInp);
    addF('Ghi chú', noteInp);

    const errBox = el(doc, 'div', 'tt-ol-note-box');
    errBox.hidden = true;
    errBox.style.color = '#B91C1C';
    errBox.setAttribute('data-unverified-bank-alert', 'false');
    mBody.appendChild(errBox);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const saveBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Xác nhận Nạp quỹ');
    saveBtn.type = 'button';
    saveBtn.setAttribute('data-sfv-submit', 'topup');
    saveBtn.addEventListener('click', async () => {
      const code = supCodeInp.value.trim().toUpperCase();
      const amt = Math.round(Number(amtInp.value) || 0);
      if (!code || amt <= 0) {
        errBox.textContent = 'Vui lòng nhập Mã NCC và số tiền nạp dương hợp lệ.';
        errBox.hidden = false;
        return;
      }
      saveBtn.disabled = true;
      errBox.hidden = true;
      try {
        const resolvedFundId = prefill.fundAccountId || prefill.fundId || '';
        const proofVal = proofInp.value.trim();
        await client.topupSupplierFund({
          supplierCode: code,
          ...(resolvedFundId ? { fundAccountId: resolvedFundId, fundId: resolvedFundId } : {}),
          amountVnd: amt,
          attachmentUrl: proofVal,
          receiptUrl: proofVal,
          note: noteInp.value.trim()
        });
        toast(`Đã nạp quỹ ${formatFundVnd(amt)} cho ${code}.`, 'success');
        closeModal();
        await loadFundVoucherData();
      } catch (err) {
        const errCode = String(err?.code || err?.payload?.error || '').toUpperCase();
        if (errCode === 'UNVERIFIED_SUPPLIER_BANK_PROFILE' || String(err?.message || '').includes('UNVERIFIED_SUPPLIER_BANK_PROFILE')) {
          errBox.setAttribute('data-unverified-bank-alert', 'true');
          errBox.textContent = 'Chặn nạp quỹ (UNVERIFIED_SUPPLIER_BANK_PROFILE): Tài khoản ngân hàng NCC chưa được xác minh STK chính thức. Vui lòng hoàn tất bước "Xác minh STK chính thức" trước khi nạp quỹ.';
        } else {
          errBox.textContent = err?.message || 'Nạp quỹ thất bại.';
        }
        errBox.hidden = false;
        saveBtn.disabled = false;
      }
    });
    mFoot.append(cancelBtn, saveBtn);
  }

  function openAllocateSupplierFundModal(prefill = {}) {
    if (!canMutateFundFinance) return;
    const { modal, mBody, mFoot } = buildModalShell('Phân bổ Quỹ tiền NCC vào đơn hàng');
    modal.setAttribute('data-sfv-modal', 'allocate');

    const noteBanner = el(
      doc,
      'div',
      'tt-ol-note-box',
      'Nghiệp vụ bù trừ nội bộ: Phân bổ từ Quỹ tiền NCC vào đơn hàng KHÔNG sinh sao kê ngân hàng mới (tách riêng 4 nguồn tiền thực).'
    );
    noteBanner.setAttribute('data-allocate-no-bank-note', 'true');
    mBody.appendChild(noteBanner);

    const supCodeInp = doc.createElement('input');
    supCodeInp.type = 'text';
    supCodeInp.className = 'tt-ol-input';
    supCodeInp.placeholder = 'VD: AG, KK, KS001';
    supCodeInp.value = String(prefill.supplierCode || '');
    supCodeInp.setAttribute('data-sfv-field', 'supplierCode');

    const orderInp = doc.createElement('input');
    orderInp.type = 'text';
    orderInp.className = 'tt-ol-input';
    orderInp.placeholder = 'VD: TIMESBK0127, TIMESTD0005, TIMESDVL0012';
    orderInp.setAttribute('data-sfv-field', 'orderCode');

    const amtInp = doc.createElement('input');
    amtInp.type = 'number';
    amtInp.min = '1';
    amtInp.className = 'tt-ol-input';
    amtInp.placeholder = 'VD: 2000000';
    amtInp.setAttribute('data-sfv-field', 'amountVnd');

    const noteInp = doc.createElement('textarea');
    noteInp.className = 'tt-ol-textarea';
    noteInp.rows = 2;
    noteInp.placeholder = 'Ghi chú bù trừ quỹ NCC...';
    noteInp.setAttribute('data-sfv-field', 'note');

    const addF = (lbl, node) => {
      const w = el(doc, 'label', 'tt-ol-field');
      w.append(el(doc, 'span', 'tt-ol-label', lbl), node);
      mBody.appendChild(w);
    };
    addF('Mã NCC / Quỹ *', supCodeInp);
    addF('Mã đơn phân bổ (orderCode) *', orderInp);
    addF('Số tiền phân bổ (VND) *', amtInp);
    addF('Ghi chú bù trừ', noteInp);

    const errBox = el(doc, 'div', 'tt-ol-note-box');
    errBox.hidden = true;
    errBox.style.color = '#B91C1C';
    mBody.appendChild(errBox);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const saveBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Xác nhận Phân bổ');
    saveBtn.type = 'button';
    saveBtn.setAttribute('data-sfv-submit', 'allocate');
    saveBtn.addEventListener('click', async () => {
      const code = supCodeInp.value.trim().toUpperCase();
      const orderCode = orderInp.value.trim().toUpperCase();
      const amt = Math.round(Number(amtInp.value) || 0);
      if (!code || !orderCode || amt <= 0) {
        errBox.textContent = 'Vui lòng nhập đầy đủ Mã NCC, Mã đơn và số tiền dương hợp lệ.';
        errBox.hidden = false;
        return;
      }
      saveBtn.disabled = true;
      errBox.hidden = true;
      try {
        const resolvedFundId = prefill.fundAccountId || prefill.fundId || '';
        await client.allocateSupplierFund({
          supplierCode: code,
          ...(resolvedFundId ? { fundAccountId: resolvedFundId, fundId: resolvedFundId } : {}),
          orderCode,
          amountVnd: amt,
          note: noteInp.value.trim()
        });
        toast(`Đã phân bổ ${formatFundVnd(amt)} từ quỹ ${code} cho đơn ${orderCode}.`, 'success');
        closeModal();
        await loadFundVoucherData();
      } catch (err) {
        errBox.textContent = err?.message || 'Phân bổ quỹ thất bại.';
        errBox.hidden = false;
        saveBtn.disabled = false;
      }
    });
    mFoot.append(cancelBtn, saveBtn);
  }

  function openVerifySupplierBankModal(profile) {
    if (!canMutateFundFinance || !profile) return;
    const { modal, mBody, mFoot } = buildModalShell(`Xác minh STK chính thức · ${profile.sheetTab || profile.code}`);
    modal.setAttribute('data-sfv-modal', 'verify-bank');

    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        `${profile.sheetTab || profile.code} (${profile.supplierName || profile.code}): Tên thụ hưởng trùng chỉ gợi ý — không tự nạp quỹ. Kế toán nhập đúng số tài khoản ngân hàng chính thức để mở khóa nạp quỹ.`
      )
    );

    const bankNameInp = doc.createElement('input');
    bankNameInp.type = 'text';
    bankNameInp.className = 'tt-ol-input';
    bankNameInp.placeholder = 'VD: Vietcombank / Techcombank';
    bankNameInp.value = String(profile.bankName || '');
    bankNameInp.setAttribute('data-sfv-field', 'bankName');

    const bankAccInp = doc.createElement('input');
    bankAccInp.type = 'text';
    bankAccInp.className = 'tt-ol-input';
    bankAccInp.placeholder = 'Nhập số tài khoản ngân hàng chính thức';
    bankAccInp.value = String(profile.bankAccountNumber || '');
    bankAccInp.setAttribute('data-sfv-field', 'bankAccountNumber');

    const holderInp = doc.createElement('input');
    holderInp.type = 'text';
    holderInp.className = 'tt-ol-input';
    holderInp.placeholder = 'Tên chủ tài khoản chính thức';
    holderInp.value = String(profile.accountHolder || profile.supplierName || '');
    holderInp.setAttribute('data-sfv-field', 'accountHolder');

    const addF = (lbl, node) => {
      const w = el(doc, 'label', 'tt-ol-field');
      w.append(el(doc, 'span', 'tt-ol-label', lbl), node);
      mBody.appendChild(w);
    };
    addF('Ngân hàng *', bankNameInp);
    addF('Số tài khoản chính thức *', bankAccInp);
    addF('Chủ tài khoản', holderInp);

    const errBox = el(doc, 'div', 'tt-ol-note-box');
    errBox.hidden = true;
    errBox.style.color = '#B91C1C';
    mBody.appendChild(errBox);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const saveBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Xác minh STK chính thức');
    saveBtn.type = 'button';
    saveBtn.setAttribute('data-sfv-submit', 'verify-bank');
    saveBtn.addEventListener('click', async () => {
      const bankName = bankNameInp.value.trim();
      const bankAccountNumber = bankAccInp.value.trim();
      if (!bankName || !bankAccountNumber) {
        errBox.textContent = 'Vui lòng nhập đầy đủ Tên ngân hàng và Số tài khoản chính thức.';
        errBox.hidden = false;
        return;
      }
      saveBtn.disabled = true;
      try {
        const holderVal = holderInp.value.trim();
        await client.verifySupplierFundBank({
          supplierCode: profile.code || profile.supplierCode,
          bankName,
          bankAccountNumber,
          bankAccountHolder: holderVal,
          accountHolder: holderVal
        });
        toast(`Đã xác minh STK chính thức cho ${profile.sheetTab || profile.code}.`, 'success');
        closeModal();
        await loadFundVoucherData();
      } catch (err) {
        errBox.textContent = err?.message || 'Xác minh STK thất bại.';
        errBox.hidden = false;
        saveBtn.disabled = false;
      }
    });
    mFoot.append(cancelBtn, saveBtn);
  }

  function openSaveCommitContractModal(existing = null) {
    if (!canCreateCommitContract) return;
    const isEdit = Boolean(existing);
    const { modal, mBody, mFoot } = buildModalShell(isEdit ? `Sửa HĐ Commit · ${existing.contractId || ''}` : 'Tạo / Sửa Hợp đồng Commit');
    modal.setAttribute('data-sfv-modal', 'commit-contract');

    const contractIdInp = doc.createElement('input');
    contractIdInp.type = 'text';
    contractIdInp.className = 'tt-ol-input';
    contractIdInp.placeholder = 'VD: CP2027-KS001';
    contractIdInp.value = String(existing?.contractId || existing?.contractCode || '');
    contractIdInp.setAttribute('data-sfv-field', 'contractId');

    const supCodeInp = doc.createElement('input');
    supCodeInp.type = 'text';
    supCodeInp.className = 'tt-ol-input';
    supCodeInp.placeholder = 'VD: KS001';
    supCodeInp.value = String(existing?.supplierCode || '');
    supCodeInp.setAttribute('data-sfv-field', 'supplierCode');

    const supNameInp = doc.createElement('input');
    supNameInp.type = 'text';
    supNameInp.className = 'tt-ol-input';
    supNameInp.placeholder = 'Tên khách sạn / Nhà cung cấp';
    supNameInp.value = String(existing?.supplierName || '');
    supNameInp.setAttribute('data-sfv-field', 'supplierName');

    const targetInp = doc.createElement('input');
    targetInp.type = 'number';
    targetInp.min = '0';
    targetInp.className = 'tt-ol-input';
    targetInp.placeholder = 'VD: 500000000';
    const existingTarget = existing?.totalCommitVnd ?? existing?.targetVnd ?? existing?.targetAmountVnd ?? 0;
    targetInp.value = existingTarget ? String(existingTarget) : '';
    targetInp.setAttribute('data-sfv-field', 'targetVnd');

    const contractNameInp = doc.createElement('input');
    contractNameInp.type = 'text';
    contractNameInp.className = 'tt-ol-input';
    contractNameInp.placeholder = 'VD: HĐ Commit 2027 - Khách sạn A';
    contractNameInp.value = String(existing?.contractName || existing?.title || '');
    contractNameInp.setAttribute('data-sfv-field', 'contractName');

    const noteInp = doc.createElement('textarea');
    noteInp.className = 'tt-ol-textarea';
    noteInp.rows = 2;
    noteInp.value = String(existing?.note || '');
    noteInp.setAttribute('data-sfv-field', 'note');

    const addF = (lbl, node) => {
      const w = el(doc, 'label', 'tt-ol-field');
      w.append(el(doc, 'span', 'tt-ol-label', lbl), node);
      mBody.appendChild(w);
    };
    addF('Mã hợp đồng Commit *', contractIdInp);
    addF('Tên hợp đồng Commit', contractNameInp);
    addF('Mã NCC *', supCodeInp);
    addF('Tên NCC', supNameInp);
    addF('Tổng cọc mục tiêu (VND)', targetInp);
    addF('Ghi chú điều khoản hợp đồng', noteInp);

    const errBox = el(doc, 'div', 'tt-ol-note-box');
    errBox.hidden = true;
    errBox.style.color = '#B91C1C';
    mBody.appendChild(errBox);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const saveBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Lưu HĐ Commit');
    saveBtn.type = 'button';
    saveBtn.setAttribute('data-sfv-submit', 'commit-contract');
    saveBtn.addEventListener('click', async () => {
      const supCode = supCodeInp.value.trim().toUpperCase();
      if (!supCode) {
        errBox.textContent = 'Vui lòng nhập Mã NCC cho hợp đồng Commit.';
        errBox.hidden = false;
        return;
      }
      saveBtn.disabled = true;
      try {
        const cIdVal = contractIdInp.value.trim().toUpperCase();
        const supNameVal = supNameInp.value.trim();
        const cNameVal = contractNameInp.value.trim() || (cIdVal ? `HĐ Commit ${cIdVal}` : `HĐ Commit ${supNameVal || supCode}`);
        const tVal = Math.max(0, Math.round(Number(targetInp.value) || 0));
        await client.saveCommitPoolContract({
          contractId: cIdVal,
          contractName: cNameVal,
          title: cNameVal,
          supplierCode: supCode,
          supplierName: supNameVal,
          totalCommitVnd: tVal,
          targetAmountVnd: tVal,
          targetVnd: tVal,
          note: noteInp.value.trim()
        });
        toast(`Đã lưu HĐ Commit cho ${supCode}.`, 'success');
        closeModal();
        await loadFundVoucherData();
      } catch (err) {
        errBox.textContent = err?.message || 'Lưu hợp đồng Commit thất bại.';
        errBox.hidden = false;
        saveBtn.disabled = false;
      }
    });
    mFoot.append(cancelBtn, saveBtn);
  }

  function openRecordCommitContributionModal(prefillContract = null, opts = {}) {
    if (!canMutateFundFinance) return;
    const defaultTxKind = String(opts?.defaultTxKind || 'CONTRIBUTE').toUpperCase();
    const modalTitle = defaultTxKind === 'PARTIAL_REFUND'
      ? 'Ghi nhận hoàn cọc hợp đồng Commit'
      : 'Ghi nhận góp / hoàn cọc hợp đồng Commit';
    const { modal, mBody, mFoot } = buildModalShell(modalTitle);
    modal.setAttribute('data-sfv-modal', 'commit-contribution');

    const contractIdInp = doc.createElement('input');
    contractIdInp.type = 'text';
    contractIdInp.className = 'tt-ol-input';
    contractIdInp.placeholder = 'VD: CP01';
    contractIdInp.value = String(prefillContract?.contractId || '');
    contractIdInp.setAttribute('data-commit-field', 'contractId');

    const partnerInp = doc.createElement('input');
    partnerInp.type = 'text';
    partnerInp.className = 'tt-ol-input';
    partnerInp.placeholder = 'Tên bên góp cọc (VD: Times Travel / Đối tác A)';
    partnerInp.value = String(opts?.defaultPartnerName || '');
    partnerInp.setAttribute('data-commit-field', 'partnerName');

    const modeSel = doc.createElement('select');
    modeSel.className = 'tt-ol-select';
    modeSel.setAttribute('data-commit-field', 'mode');
    [
      { value: 'VIA_COMPANY_BANK', label: 'Qua TK công ty' },
      { value: 'DIRECT_TO_SUPPLIER', label: 'Chuyển thẳng NCC (0 dòng tiền công ty ảo)' }
    ].forEach((m) => {
      const o = doc.createElement('option');
      o.value = m.value;
      o.textContent = m.label;
      modeSel.appendChild(o);
    });

    const modeHint = el(doc, 'div', 'tt-ol-note-box');
    modeHint.setAttribute('data-commit-mode-hint', 'true');
    const syncModeHint = () => {
      modeHint.textContent = modeSel.value === 'DIRECT_TO_SUPPLIER'
        ? 'Chuyển thẳng NCC: 0 dòng tiền công ty ảo — chỉ ghi nhận sổ theo dõi cọc NCC, không sinh sao kê ngân hàng công ty.'
        : 'Qua TK công ty: Ghi nhận dòng tiền thật qua tài khoản ngân hàng công ty và liên kết đối soát.';
    };
    modeSel.addEventListener('change', syncModeHint);
    syncModeHint();

    const txKindSel = doc.createElement('select');
    txKindSel.className = 'tt-ol-select';
    txKindSel.setAttribute('data-commit-field', 'txKind');
    [
      { value: 'CONTRIBUTE', label: 'Góp cọc' },
      { value: 'PARTIAL_REFUND', label: 'Hoàn cọc một phần' },
      { value: 'OFFSET_BOOKING', label: 'Cấn trừ booking' },
      { value: 'NON_REFUNDABLE_FORFEITED', label: 'Không hoàn lại / Mất cọc' }
    ].forEach((k) => {
      const o = doc.createElement('option');
      o.value = k.value;
      o.textContent = k.label;
      if (k.value === defaultTxKind) o.selected = true;
      txKindSel.appendChild(o);
    });

    const amtInp = doc.createElement('input');
    amtInp.type = 'number';
    amtInp.min = '1';
    amtInp.className = 'tt-ol-input';
    amtInp.placeholder = 'VD: 50000000';
    amtInp.setAttribute('data-commit-field', 'amountVnd');

    const orderInp = doc.createElement('input');
    orderInp.type = 'text';
    orderInp.className = 'tt-ol-input';
    orderInp.placeholder = 'Mã đơn nếu cấn trừ booking (tùy chọn)';
    orderInp.setAttribute('data-commit-field', 'orderCode');

    const addF = (lbl, node) => {
      const w = el(doc, 'label', 'tt-ol-field');
      w.append(el(doc, 'span', 'tt-ol-label', lbl), node);
      mBody.appendChild(w);
    };
    addF('Mã HĐ Commit *', contractIdInp);
    addF('Bên góp cọc *', partnerInp);
    addF('Hình thức chuyển tiền *', modeSel);
    mBody.appendChild(modeHint);
    addF('Loại giao dịch *', txKindSel);
    addF('Số tiền (VND) *', amtInp);
    addF('Mã đơn cấn trừ (nếu có)', orderInp);

    const errBox = el(doc, 'div', 'tt-ol-note-box');
    errBox.hidden = true;
    errBox.style.color = '#B91C1C';
    mBody.appendChild(errBox);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const saveBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Lưu ghi nhận cọc');
    saveBtn.type = 'button';
    saveBtn.setAttribute('data-sfv-submit', 'commit-contribution');
    saveBtn.addEventListener('click', async () => {
      const contractId = contractIdInp.value.trim().toUpperCase();
      const partnerName = partnerInp.value.trim();
      const amountVnd = Math.round(Number(amtInp.value) || 0);
      if (!contractId || !partnerName || amountVnd <= 0) {
        errBox.textContent = 'Vui lòng nhập đầy đủ Mã HĐ Commit, Bên góp cọc và số tiền dương.';
        errBox.hidden = false;
        return;
      }
      saveBtn.disabled = true;
      try {
        await client.recordCommitPoolContribution({
          contractId,
          partnerName,
          contributionMode: modeSel.value,
          mode: modeSel.value,
          settlementType: txKindSel.value,
          txKind: txKindSel.value,
          settlementOutcome: txKindSel.value,
          amountVnd,
          orderCode: orderInp.value.trim().toUpperCase()
        });
        toast(`Đã ghi nhận ${translateCommitTxKindVi(txKindSel.value)} (${formatFundVnd(amountVnd)}) cho HĐ ${contractId}.`, 'success');
        closeModal();
        await loadFundVoucherData();
      } catch (err) {
        errBox.textContent = err?.message || 'Ghi nhận Cọc Commit thất bại.';
        errBox.hidden = false;
        saveBtn.disabled = false;
      }
    });
    mFoot.append(cancelBtn, saveBtn);
  }

  function openImportSupplierVouchersModal() {
    if (!canImportVoucherWarehouse) return;
    const { modal, mBody, mFoot } = buildModalShell('Nhập mã / lô Voucher NCC', { wide: true });
    modal.setAttribute('data-sfv-modal', 'import-vouchers');

    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        'Hệ thống giữ nguyên 100% số 0 ở đầu mã Voucher (VD: 001234 -> 001234, tuyệt đối không ép kiểu số). Hỗ trợ nhập tay hoặc tải file Excel (.xlsx / .csv) theo từng lô.'
      )
    );

    const supDatalistId = 'tt-vch-sup-datalist';
    const supDatalist = doc.createElement('datalist');
    supDatalist.id = supDatalistId;
    for (const s of suppliers) {
      if (!s.supplierCode) continue;
      const opt = doc.createElement('option');
      opt.value = s.supplierCode;
      opt.textContent = `${s.supplierCode} — ${s.name}`;
      supDatalist.appendChild(opt);
    }
    mBody.appendChild(supDatalist);

    const supCodeInp = doc.createElement('input');
    supCodeInp.type = 'text';
    supCodeInp.className = 'tt-ol-input';
    supCodeInp.setAttribute('list', supDatalistId);
    supCodeInp.placeholder = 'VD: NCC-000019 hoặc KS0001';
    supCodeInp.setAttribute('data-sfv-field', 'supplierCode');

    const supNameInp = doc.createElement('input');
    supNameInp.type = 'text';
    supNameInp.className = 'tt-ol-input';
    supNameInp.placeholder = 'VD: Vinpearl Phú Quốc';
    supNameInp.setAttribute('data-sfv-field', 'supplierName');

    supCodeInp.addEventListener('change', () => {
      const codeUp = supCodeInp.value.trim().toUpperCase();
      const matched = suppliers.find((s) => s.supplierCode === codeUp || s.shortSupplierCode === codeUp);
      if (matched && !supNameInp.value.trim()) {
        supNameInp.value = matched.name || '';
      }
    });

    const batchCodeInp = doc.createElement('input');
    batchCodeInp.type = 'text';
    batchCodeInp.className = 'tt-ol-input';
    batchCodeInp.placeholder = 'VD: LO-2027-01';
    batchCodeInp.setAttribute('data-sfv-field', 'batchCode');

    const purchasedQtyInp = doc.createElement('input');
    purchasedQtyInp.type = 'number';
    purchasedQtyInp.min = '0';
    purchasedQtyInp.className = 'tt-ol-input';
    purchasedQtyInp.placeholder = 'Tự tính theo số mã nếu để trống';
    purchasedQtyInp.setAttribute('data-sfv-field', 'purchasedQty');

    const receivedQtyInp = doc.createElement('input');
    receivedQtyInp.type = 'number';
    receivedQtyInp.min = '0';
    receivedQtyInp.className = 'tt-ol-input';
    receivedQtyInp.placeholder = 'Số lượng mã đã nhận thực tế';
    receivedQtyInp.setAttribute('data-sfv-field', 'receivedQty');

    const expiryInp = doc.createElement('input');
    expiryInp.type = 'date';
    expiryInp.className = 'tt-ol-input';
    expiryInp.setAttribute('data-sfv-field', 'expiryDate');

    const buyPriceInp = doc.createElement('input');
    buyPriceInp.type = 'number';
    buyPriceInp.min = '0';
    buyPriceInp.className = 'tt-ol-input';
    buyPriceInp.placeholder = 'VD: 2500000';
    buyPriceInp.setAttribute('data-sfv-field', 'buyPriceVnd');

    const noteInp = doc.createElement('input');
    noteInp.type = 'text';
    noteInp.className = 'tt-ol-input';
    noteInp.placeholder = 'Ghi chú lô Voucher (tùy chọn)';
    noteInp.setAttribute('data-sfv-field', 'note');

    const excelBar = el(doc, 'div', 'tt-ol-head-actions');
    excelBar.style.margin = '8px 0';
    excelBar.style.flexWrap = 'wrap';
    const fileInp = doc.createElement('input');
    fileInp.type = 'file';
    fileInp.accept = '.xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv';
    fileInp.hidden = true;
    fileInp.setAttribute('data-sfv-field', 'excelFile');

    const uploadExcelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Nhập từ Excel (.xlsx / .csv)');
    uploadExcelBtn.type = 'button';
    uploadExcelBtn.setAttribute('data-sfv-action', 'voucher-import-excel');
    uploadExcelBtn.addEventListener('click', () => fileInp.click());

    const dlTplBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Tải file mẫu Excel');
    dlTplBtn.type = 'button';
    dlTplBtn.setAttribute('data-sfv-action', 'voucher-download-template');
    dlTplBtn.addEventListener('click', async () => {
      try {
        const xlsxMod = await import('../../utils/OpsXlsxBuilder.js');
        const bytes = xlsxMod.buildOpsWorkbookXlsx({
          sheetName: 'VOUCHER_LO',
          columns: [
            { key: 'code', header: 'Mã Voucher', width: 22 },
            { key: 'batchCode', header: 'Mã lô', width: 16 },
            { key: 'expiryDate', header: 'Hạn sử dụng (YYYY-MM-DD)', width: 22 },
            { key: 'purchasePriceVnd', header: 'Giá mua NET (VND)', width: 18 },
            { key: 'note', header: 'Ghi chú', width: 28 }
          ],
          rows: [
            { code: '001234', batchCode: 'LO-2027-01', expiryDate: '2027-12-31', purchasePriceVnd: 2500000, note: 'Mẫu giữ số 0 ở đầu' }
          ]
        });
        xlsxMod.triggerXlsxDownload(bytes, 'Mau_Nhap_Kho_Voucher_TimesTravel.xlsx');
        toast('Đã tải file mẫu Excel nhập kho Voucher.', 'success');
      } catch (err) {
        toast(err?.message || 'Không thể tạo file mẫu Excel.', 'error');
      }
    });
    const excelStatus = el(doc, 'span', 'tt-ol-meta-hint', '');
    excelBar.append(fileInp, uploadExcelBtn, dlTplBtn, excelStatus);

    const codesArea = doc.createElement('textarea');
    codesArea.className = 'tt-ol-textarea';
    codesArea.rows = 4;
    codesArea.placeholder = 'Mỗi dòng 1 mã Voucher (giữ số 0 ở đầu):\n001234\n001235';
    codesArea.setAttribute('data-sfv-field', 'codes');

    let parsedExcelItems = [];
    fileInp.addEventListener('change', async () => {
      const f = fileInp.files && fileInp.files[0];
      if (!f) return;
      try {
        const fName = String(f.name || '').toLowerCase();
        if (fName.endsWith('.csv') || fName.endsWith('.txt')) {
          const txt = await f.text();
          const lines = txt.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
          const rows = [];
          lines.forEach((line, idx) => {
            const parts = line.split(/[;,]/).map((c) => c.trim().replace(/^"|"$/g, ''));
            if (idx === 0 && /voucher|code|ma/i.test(parts[0] || '')) return;
            if (parts[0]) {
              rows.push({
                code: parts[0],
                batchCode: parts[1] || '',
                expiryDate: parts[2] || '',
                purchasePriceVnd: parts[3] ? Number(String(parts[3]).replace(/[^\d]/g, '')) : null,
                note: parts[4] || ''
              });
            }
          });
          parsedExcelItems = rows;
        } else {
          const buf = await f.arrayBuffer();
          const xlsxMod = await import('../../utils/OpsXlsxBuilder.js');
          const parsed = await xlsxMod.parseVoucherBatchWorkbookXlsx(buf);
          if (!parsed.ok) throw new Error(parsed.message || 'Không đọc được file Excel.');
          parsedExcelItems = Array.isArray(parsed.items) ? parsed.items : [];
        }
        if (parsedExcelItems.length > 0) {
          codesArea.value = parsedExcelItems.map((it) => it.code).join('\n');
          if (!batchCodeInp.value.trim() && parsedExcelItems[0].batchCode) batchCodeInp.value = parsedExcelItems[0].batchCode;
          if (!expiryInp.value && parsedExcelItems[0].expiryDate) expiryInp.value = parsedExcelItems[0].expiryDate.slice(0, 10);
          if (!buyPriceInp.value && parsedExcelItems[0].purchasePriceVnd) buyPriceInp.value = String(parsedExcelItems[0].purchasePriceVnd);
          if (!purchasedQtyInp.value) purchasedQtyInp.value = String(parsedExcelItems.length);
          if (!receivedQtyInp.value) receivedQtyInp.value = String(parsedExcelItems.length);
          excelStatus.textContent = `Đã nạp ${parsedExcelItems.length} mã từ ${f.name}`;
        } else {
          excelStatus.textContent = `File ${f.name} không có mã Voucher hợp lệ.`;
        }
      } catch (err) {
        excelStatus.textContent = err?.message || 'Lỗi đọc file Excel.';
      }
    });

    const addF = (lbl, node, container = mBody) => {
      const w = el(doc, 'label', 'tt-ol-field');
      w.append(el(doc, 'span', 'tt-ol-label', lbl), node);
      container.appendChild(w);
    };
    const row1 = el(doc, 'div', 'tt-sup-filter-panel-grid');
    addF('Mã NCC *', supCodeInp, row1);
    addF('Tên NCC *', supNameInp, row1);
    mBody.appendChild(row1);

    const row2 = el(doc, 'div', 'tt-sup-filter-panel-grid');
    addF('Mã lô / Đợt nhập', batchCodeInp, row2);
    addF('Hạn sử dụng', expiryInp, row2);
    mBody.appendChild(row2);

    const row3 = el(doc, 'div', 'tt-sup-filter-panel-grid');
    addF('Số lượng đã mua', purchasedQtyInp, row3);
    addF('Số lượng đã nhận', receivedQtyInp, row3);
    addF('Giá mua / NET (VND)', buyPriceInp, row3);
    mBody.appendChild(row3);

    addF('Ghi chú lô Voucher', noteInp);
    mBody.appendChild(excelBar);
    addF('Danh sách mã Voucher *', codesArea);

    const errBox = el(doc, 'div', 'tt-ol-note-box');
    errBox.hidden = true;
    errBox.style.color = '#B91C1C';
    mBody.appendChild(errBox);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const saveBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Nhập lô Voucher');
    saveBtn.type = 'button';
    saveBtn.setAttribute('data-sfv-submit', 'import-vouchers');
    saveBtn.addEventListener('click', async () => {
      const supplierCode = supCodeInp.value.trim().toUpperCase();
      const supplierName = supNameInp.value.trim();
      const batchCode = batchCodeInp.value.trim();
      const expiryDate = expiryInp.value.trim();
      const note = noteInp.value.trim();
      // Preserve leading zeros 100% as strings
      const rawTextCodes = String(codesArea.value || '')
        .split(/[\r\n,;]+/)
        .map((c) => c.trim())
        .filter(Boolean);
      const excelByCode = new Map(parsedExcelItems.map((it) => [it.code, it]));
      const codes = rawTextCodes.map((c) => {
        const hit = excelByCode.get(c);
        return hit
          ? {
              code: c,
              batchCode: hit.batchCode || batchCode,
              expiryDate: hit.expiryDate || expiryDate,
              purchasePriceVnd: hit.purchasePriceVnd,
              note: hit.note || note
            }
          : c;
      });
      if (!supplierCode || !codes.length) {
        errBox.textContent = 'Vui lòng nhập Mã NCC và ít nhất 1 mã Voucher.';
        errBox.hidden = false;
        return;
      }
      saveBtn.disabled = true;
      try {
        const priceVal = Math.max(0, Math.round(Number(buyPriceInp.value) || 0));
        const purchasedQty = purchasedQtyInp.value !== '' ? Math.max(0, Math.floor(Number(purchasedQtyInp.value) || 0)) : codes.length;
        const receivedQty = receivedQtyInp.value !== '' ? Math.max(0, Math.floor(Number(receivedQtyInp.value) || 0)) : codes.length;
        await client.importSupplierVouchers({
          supplierId: supplierCode,
          supplierCode,
          supplierName,
          batchCode,
          purchasedQty,
          receivedQty,
          expiryDate,
          note,
          codes,
          purchasePriceVnd: priceVal,
          netCostVnd: priceVal,
          buyPriceVnd: priceVal
        });
        toast(`Đã nhập ${codes.length} mã Voucher${batchCode ? ` (lô ${batchCode})` : ''} cho ${supplierCode}.`, 'success');
        closeModal();
        await loadFundVoucherData();
      } catch (err) {
        errBox.textContent = err?.message || 'Nhập mã Voucher thất bại.';
        errBox.hidden = false;
        saveBtn.disabled = false;
      }
    });
    mFoot.append(cancelBtn, saveBtn);
  }

  function openIssueVoucherModal(voucher) {
    if (!canMutateFundFinance || !voucher) return;
    const vKey = String(voucher.voucherKey || voucher.key || voucher.id || '');
    const { modal, mBody, mFoot } = buildModalShell(`Cấp mã Voucher vào đơn · ${formatSupplierVoucherLabel(voucher)}`);
    modal.setAttribute('data-sfv-modal', 'issue-voucher');

    const orderInp = doc.createElement('input');
    orderInp.type = 'text';
    orderInp.className = 'tt-ol-input';
    orderInp.placeholder = 'VD: TIMESBK0127';
    orderInp.value = String(voucher.heldByOrderCode || voucher.heldOrderCode || voucher.orderCode || '');
    orderInp.setAttribute('data-sfv-field', 'orderCode');

    const wrap = el(doc, 'label', 'tt-ol-field');
    wrap.append(el(doc, 'span', 'tt-ol-label', 'Mã đơn cần cấp Voucher *'), orderInp);
    mBody.appendChild(wrap);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const saveBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Xác nhận Cấp mã');
    saveBtn.type = 'button';
    saveBtn.setAttribute('data-sfv-submit', 'issue-voucher');
    saveBtn.addEventListener('click', async () => {
      const orderCode = orderInp.value.trim().toUpperCase();
      if (!orderCode) {
        toast('Vui lòng nhập mã đơn hàng cần cấp Voucher.', 'warning');
        return;
      }
      saveBtn.disabled = true;
      try {
        await client.issueSupplierVoucher({ voucherKey: vKey, orderCode });
        toast(`Đã cấp mã ${formatSupplierVoucherLabel(voucher)} vào đơn ${orderCode}.`, 'success');
        closeModal();
        await loadFundVoucherData();
      } catch (err) {
        toast(err?.message || 'Cấp mã Voucher thất bại.', 'error');
        saveBtn.disabled = false;
      }
    });
    mFoot.append(cancelBtn, saveBtn);
  }

  /* ==================== v6.11.12 (#5 T29-M05): QUỸ & ĐỐI SOÁT NCC AG / KK (1 MÀN HÌNH · 2 TAB) ==================== */

  function makeAgKkInlineSvg(kind) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(NS, 'svg');
    svg.setAttribute('width', '15');
    svg.setAttribute('height', '15');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (kind === 'search') {
      const c = doc.createElementNS(NS, 'circle');
      c.setAttribute('cx', '11');
      c.setAttribute('cy', '11');
      c.setAttribute('r', '7');
      const l = doc.createElementNS(NS, 'line');
      l.setAttribute('x1', '20');
      l.setAttribute('y1', '20');
      l.setAttribute('x2', '16.65');
      l.setAttribute('y2', '16.65');
      svg.append(c, l);
    } else if (kind === 'chevron-left') {
      const p = doc.createElementNS(NS, 'polyline');
      p.setAttribute('points', '15 18 9 12 15 6');
      svg.appendChild(p);
    } else if (kind === 'refresh') {
      const p1 = doc.createElementNS(NS, 'polyline');
      p1.setAttribute('points', '23 4 23 10 17 10');
      const p2 = doc.createElementNS(NS, 'path');
      p2.setAttribute('d', 'M20.49 15a9 9 0 1 1-2.12-9.36L23 10');
      svg.append(p1, p2);
    } else {
      const p = doc.createElementNS(NS, 'polyline');
      p.setAttribute('points', '9 18 15 12 9 6');
      svg.appendChild(p);
    }
    return svg;
  }

  function buildAgKkPeriodOptions(activePeriod = '2027-01') {
    const set = new Set();
    for (let m = 1; m <= 12; m += 1) {
      set.add(`2027-${String(m).padStart(2, '0')}`);
    }
    if (/^\d{4}-\d{2}$/.test(activePeriod)) set.add(activePeriod);
    return Array.from(set).sort();
  }

  async function loadAgKkFundLedger({ force = false } = {}) {
    if (!canViewFundFinance || !client || typeof client.getAgKkFundLedger !== 'function') return;
    const reqKey = `${state.agkkSupplier}__${state.agkkPeriod}`;
    if (!force && agkkState.loading && agkkState.loadedKey === reqKey) return;
    agkkState.loading = true;
    agkkState.error = '';
    agkkState.loadedKey = reqKey;
    renderFundVoucherPanel();
    try {
      const res = await client.getAgKkFundLedger({
        supplierCode: state.agkkSupplier,
        period: state.agkkPeriod
      });
      if (destroyed) return;
      const supCode = String(res?.supplier?.code || state.agkkSupplier).toUpperCase() === 'KK' ? 'KK' : 'AG';
      const fallbackMeta = AGKK_FUND_UI_CONSTANTS.suppliers[supCode];
      agkkState.dataEnv = res?.dataEnv || 'pilot';
      agkkState.hasData = Boolean(res?.hasData);
      agkkState.emptyStateLabel = String(res?.emptyStateLabel || 'Chưa có dữ liệu');
      agkkState.supplier = {
        ...fallbackMeta,
        ...(res?.supplier && typeof res.supplier === 'object' ? res.supplier : {}),
        sheetUrl: res?.supplier?.sheetUrl || buildAgKkSheetUrlUi(supCode)
      };
      agkkState.summary = {
        openingBalanceVnd: res?.summary?.openingBalanceVnd ?? null,
        topupVnd: res?.summary?.topupVnd ?? null,
        allocatedVnd: res?.summary?.allocatedVnd ?? null,
        refundAllocationVnd: res?.summary?.refundAllocationVnd ?? null,
        supplierRefundVnd: res?.summary?.supplierRefundVnd ?? null,
        netAdjustmentVnd: res?.summary?.netAdjustmentVnd ?? null,
        closingBalanceVnd: res?.summary?.closingBalanceVnd ?? null,
        supplierReportedBalanceVnd: res?.summary?.supplierReportedBalanceVnd ?? null,
        balanceDiffVnd: res?.summary?.balanceDiffVnd ?? null,
        pendingReconcileCount: Number(res?.summary?.pendingReconcileCount ?? res?.reconcileCounts?.pending ?? 0),
        matchedReconcileCount: Number(res?.summary?.matchedReconcileCount ?? res?.reconcileCounts?.matched ?? 0)
      };
      agkkState.bankVerification = {
        isBankUnverified: Boolean(res?.bankVerification?.isBankUnverified),
        liveWriteLocked: Boolean(res?.bankVerification?.liveWriteLocked),
        pilotBypass: Boolean(res?.bankVerification?.pilotBypass),
        verificationStatus: String(res?.bankVerification?.verificationStatus || 'UNVERIFIED'),
        warningMessage: String(res?.bankVerification?.warningMessage || '')
      };
      agkkState.canMutateRole = !isPaymentAccountant && (
        typeof res?.canMutateRole === 'boolean' ? res.canMutateRole : canMutateFundFinance
      );
      agkkState.canMutate = !isPaymentAccountant && (
        typeof res?.canMutate === 'boolean'
          ? res.canMutate
          : (canMutateFundFinance && !agkkState.bankVerification.liveWriteLocked)
      );
      agkkState.transactions = Array.isArray(res?.transactions) ? res.transactions : [];
      agkkState.reconcileItems = Array.isArray(res?.reconcileItems) ? res.reconcileItems : [];
      agkkState.reconcileCounts = res?.reconcileCounts || {
        total: agkkState.reconcileItems.length,
        matched: agkkState.reconcileItems.filter((i) => i.status === 'MATCHED').length,
        pending: agkkState.reconcileItems.filter((i) => i.status === 'PENDING_REVIEW').length
      };
      agkkState.supplierReport = res?.supplierReport || null;
      agkkState.loading = false;
      agkkState.error = '';
      renderFundVoucherPanel();
    } catch (err) {
      if (destroyed) return;
      agkkState.loading = false;
      agkkState.error = err?.message || 'Không thể tải sổ quỹ AG / KK.';
      renderFundVoucherPanel();
    }
  }

  function exportAgKkCsv(kind) {
    try {
      const sup = state.agkkSupplier;
      const per = state.agkkPeriod;
      const lines = [];
      const escCsv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      if (kind === 'reconcile') {
        lines.push(['Mã đơn', 'Mã NCC', 'Times đã ghi', 'NCC báo trừ', 'Chênh lệch', 'Trạng thái'].map(escCsv).join(','));
        for (const item of agkkState.reconcileItems) {
          lines.push([
            item.orderCode || '',
            item.supplierRefCode || '',
            item.timesRecordedVnd ?? '',
            item.supplierReportedVnd ?? '',
            item.diffVnd ?? '',
            item.statusLabel || item.status || ''
          ].map(escCsv).join(','));
        }
      } else {
        lines.push(['Ngày', 'Nghiệp vụ', 'Mã đơn', 'Số tiền', 'Ghi chú'].map(escCsv).join(','));
        for (const tx of agkkState.transactions) {
          lines.push([
            tx.txDate || '',
            tx.txLabel || tx.txType || '',
            (Array.isArray(tx.orderCodes) && tx.orderCodes.length ? tx.orderCodes.join('; ') : tx.orderCode) || '',
            tx.signedAmountVnd ?? tx.amountVnd ?? 0,
            tx.note || tx.reason || ''
          ].map(escCsv).join(','));
        }
      }
      const csv = `\uFEFF${lines.join('\n')}`;
      if (typeof Blob === 'function' && typeof URL?.createObjectURL === 'function') {
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = doc.createElement('a');
        a.href = url;
        a.download = `Quy_${sup}_${per}_${kind}.csv`;
        doc.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 1000);
      }
      toast(`Đã xuất tệp Excel (CSV) cho ${sup} kỳ ${formatAgKkPeriodLabelUi(per)}.`, 'success');
    } catch (_) {
      toast('Không thể xuất tệp Excel.', 'error');
    }
  }

  function openAgKkTxModal(txType, prefill = {}) {
    if (!agkkState.canMutateRole) return;
    const supMeta = AGKK_FUND_UI_CONSTANTS.suppliers[state.agkkSupplier] || AGKK_FUND_UI_CONSTANTS.suppliers.AG;
    const titleMap = {
      TOPUP: `Nạp quỹ · ${supMeta.shortLabel}`,
      ALLOCATE: `Phân bổ quỹ · ${supMeta.shortLabel}`,
      REFUND_ALLOCATION: `Hoàn phân bổ · ${supMeta.shortLabel}`,
      SUPPLIER_REFUND: `NCC hoàn tiền · ${supMeta.shortLabel}`,
      ADJUSTMENT: `Điều chỉnh quỹ · ${supMeta.shortLabel}`,
      OPENING_BALANCE: `Số dư đầu kỳ · ${supMeta.shortLabel}`
    };
    const { modal, mBody, mFoot } = buildModalShell(titleMap[txType] || `Giao dịch quỹ · ${supMeta.shortLabel}`);
    modal.setAttribute('data-agkk-modal', `tx-${String(txType || '').toLowerCase()}`);

    const errBanner = el(doc, 'div', 'tt-ol-note-box');
    errBanner.setAttribute('data-agkk-modal-error', 'true');
    errBanner.style.display = 'none';
    errBanner.style.color = '#B91C1C';
    errBanner.style.marginBottom = '10px';
    mBody.appendChild(errBanner);

    const dateInp = doc.createElement('input');
    dateInp.type = 'date';
    dateInp.className = 'tt-ol-input';
    dateInp.value = prefill.txDate || `${state.agkkPeriod}-01`;
    dateInp.setAttribute('data-agkk-field', 'txDate');

    const amtInp = doc.createElement('input');
    amtInp.type = 'number';
    amtInp.className = 'tt-ol-input';
    amtInp.placeholder = 'VD: 10000000';
    amtInp.value = prefill.amountVnd ? String(prefill.amountVnd) : '';
    amtInp.setAttribute('data-agkk-field', 'amountVnd');

    const orderInp = doc.createElement('input');
    orderInp.type = 'text';
    orderInp.className = 'tt-ol-input';
    orderInp.placeholder = 'VD: TIMESDVL0127';
    orderInp.value = String(prefill.orderCode || '');
    orderInp.setAttribute('data-agkk-field', 'orderCode');

    const pcInp = doc.createElement('input');
    pcInp.type = 'text';
    pcInp.className = 'tt-ol-input';
    pcInp.placeholder = 'VD: PC0012';
    pcInp.value = String(prefill.pcVoucherNo || '');
    pcInp.setAttribute('data-agkk-field', 'pcVoucherNo');

    const noteInp = doc.createElement('input');
    noteInp.type = 'text';
    noteInp.className = 'tt-ol-input';
    noteInp.placeholder = 'Mô tả ngắn giao dịch';
    noteInp.value = String(prefill.note || '');
    noteInp.setAttribute('data-agkk-field', 'note');

    const makeFieldRow = (lbl, ctrl) => {
      const f = el(doc, 'div', 'tt-ol-field');
      f.style.marginBottom = '10px';
      f.append(el(doc, 'label', 'tt-ol-label', lbl), ctrl);
      return f;
    };

    mBody.appendChild(makeFieldRow('Ngày giao dịch', dateInp));

    let dirSel = null;
    let reasonInp = null;
    let evidenceInp = null;
    let approverInp = null;
    let bankMatchedCb = null;

    if (txType === 'ADJUSTMENT') {
      dirSel = doc.createElement('select');
      dirSel.className = 'tt-ol-select';
      dirSel.setAttribute('data-agkk-field', 'adjustmentDirection');
      [
        { v: 'INCREASE', l: 'Điều chỉnh tăng (+)' },
        { v: 'DECREASE', l: 'Điều chỉnh giảm (−)' }
      ].forEach((opt) => {
        const o = doc.createElement('option');
        o.value = opt.v;
        o.textContent = opt.l;
        dirSel.appendChild(o);
      });
      mBody.appendChild(makeFieldRow('Chiều điều chỉnh', dirSel));
    }

    mBody.appendChild(makeFieldRow('Số tiền (VND)', amtInp));

    if (txType === 'ALLOCATE' || txType === 'REFUND_ALLOCATION' || txType === 'ADJUSTMENT') {
      mBody.appendChild(makeFieldRow('Mã đơn nội bộ', orderInp));
    }
    if (txType === 'ALLOCATE' || txType === 'TOPUP') {
      mBody.appendChild(makeFieldRow('Mã phiếu chi (nếu có)', pcInp));
    }
    if (txType === 'SUPPLIER_REFUND') {
      const cbWrap = el(doc, 'label', 'tt-ol-label');
      cbWrap.style.display = 'flex';
      cbWrap.style.alignItems = 'center';
      cbWrap.style.gap = '8px';
      cbWrap.style.marginBottom = '10px';
      bankMatchedCb = doc.createElement('input');
      bankMatchedCb.type = 'checkbox';
      bankMatchedCb.setAttribute('data-agkk-field', 'bankStatementCreditMatched');
      cbWrap.append(bankMatchedCb, doc.createTextNode('Đã khớp tiền Có trên sao kê ngân hàng'));
      mBody.appendChild(cbWrap);
    }
    if (txType === 'ADJUSTMENT') {
      reasonInp = doc.createElement('input');
      reasonInp.type = 'text';
      reasonInp.className = 'tt-ol-input';
      reasonInp.placeholder = 'Bắt buộc nhập lý do điều chỉnh';
      reasonInp.setAttribute('data-agkk-field', 'reason');

      evidenceInp = doc.createElement('input');
      evidenceInp.type = 'text';
      evidenceInp.className = 'tt-ol-input';
      evidenceInp.placeholder = 'Mã chứng từ / link đối chiếu';
      evidenceInp.setAttribute('data-agkk-field', 'evidenceRef');

      approverInp = doc.createElement('input');
      approverInp.type = 'text';
      approverInp.className = 'tt-ol-input';
      approverInp.placeholder = 'Họ tên / Mã NV người duyệt';
      approverInp.value = String(actor?.name || actor?.email || '');
      approverInp.setAttribute('data-agkk-field', 'approvedBy');

      mBody.append(
        makeFieldRow('Lý do điều chỉnh *', reasonInp),
        makeFieldRow('Chứng từ đối chiếu *', evidenceInp),
        makeFieldRow('Người duyệt *', approverInp)
      );
    } else {
      mBody.appendChild(makeFieldRow('Ghi chú', noteInp));
    }

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', () => closeModal());

    const submitBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Lưu giao dịch');
    submitBtn.type = 'button';
    submitBtn.disabled = !agkkState.canMutate;
    submitBtn.setAttribute('data-agkk-submit', 'tx');
    submitBtn.addEventListener('click', async () => {
      if (!client || typeof client.submitAgKkTransaction !== 'function') return;
      const amountVnd = Number(amtInp.value);
      if (!Number.isFinite(amountVnd) || (txType !== 'OPENING_BALANCE' && amountVnd <= 0)) {
        errBanner.textContent = 'Vui lòng nhập số tiền hợp lệ lớn hơn 0.';
        errBanner.style.display = 'block';
        return;
      }
      const payload = {
        supplierCode: state.agkkSupplier,
        period: state.agkkPeriod,
        txType,
        txDate: dateInp.value || `${state.agkkPeriod}-01`,
        amountVnd,
        orderCode: orderInp.value.trim().toUpperCase(),
        pcVoucherNo: pcInp.value.trim().toUpperCase(),
        note: noteInp.value.trim()
      };
      if (txType === 'SUPPLIER_REFUND' && bankMatchedCb) {
        payload.bankStatementCreditMatched = Boolean(bankMatchedCb.checked);
      }
      if (txType === 'ADJUSTMENT') {
        payload.adjustmentDirection = dirSel?.value || 'INCREASE';
        payload.reason = reasonInp?.value.trim() || '';
        payload.evidenceRef = evidenceInp?.value.trim() || '';
        payload.approvedBy = approverInp?.value.trim() || '';
        if (!payload.reason || !payload.evidenceRef || !payload.approvedBy) {
          errBanner.textContent = 'Điều chỉnh bắt buộc có đầy đủ Lý do, Chứng từ và Người duyệt.';
          errBanner.style.display = 'block';
          return;
        }
      }
      submitBtn.disabled = true;
      errBanner.style.display = 'none';
      try {
        await client.submitAgKkTransaction(payload);
        toast('Đã ghi nhận giao dịch quỹ AG / KK.', 'success');
        closeModal();
        await loadAgKkFundLedger({ force: true });
      } catch (err) {
        errBanner.textContent = err?.message || 'Không thể lưu giao dịch.';
        errBanner.style.display = 'block';
        submitBtn.disabled = false;
      }
    });
    mFoot.append(cancelBtn, submitBtn);
  }

  function openAgKkTxDetailModal(tx) {
    if (!tx) return;
    const { modal, mBody, mFoot } = buildModalShell(`Chi tiết giao dịch · ${tx.txLabel || tx.txType || ''}`);
    modal.setAttribute('data-agkk-modal', 'tx-detail');

    const rows = [
      ['Nghiệp vụ', tx.txLabel || tx.txType || '—'],
      ['Ngày ghi nhận', tx.txDate || '—'],
      ['Số tiền', formatAgKkSignedVndUi(tx.amountVnd, tx.signedAmountVnd)],
      ['Mã đơn liên quan', (Array.isArray(tx.orderCodes) && tx.orderCodes.length ? tx.orderCodes.join(', ') : tx.orderCode) || '—'],
      ['Mã phiếu chi', tx.pcVoucherNo || '—'],
      ['Chứng từ', tx.evidenceRef || '—'],
      ['Người duyệt', tx.approvedBy || '—'],
      ['Ghi chú / Lý do', tx.reason || tx.note || '—']
    ];
    for (const [label, val] of rows) {
      const r = el(doc, 'div', '');
      r.style.display = 'flex';
      r.style.justifyContent = 'space-between';
      r.style.gap = '12px';
      r.style.padding = '7px 0';
      r.style.borderBottom = '1px solid #E5E7EB';
      r.append(el(doc, 'span', 'tt-ol-meta-hint', label), el(doc, 'strong', '', String(val)));
      mBody.appendChild(r);
    }

    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => closeModal());
    mFoot.appendChild(closeBtn);

    if (agkkState.canMutateRole) {
      const adjBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Điều chỉnh');
      adjBtn.type = 'button';
      adjBtn.disabled = !agkkState.canMutate;
      adjBtn.setAttribute('data-agkk-action', 'open-adjustment');
      adjBtn.addEventListener('click', () => {
        closeModal();
        openAgKkTxModal('ADJUSTMENT', { orderCode: tx.orderCode || '', txDate: tx.txDate || '' });
      });
      mFoot.appendChild(adjBtn);
    }
  }

  function openAgKkImportReportModal() {
    if (!agkkState.canMutateRole) return;
    const supMeta = AGKK_FUND_UI_CONSTANTS.suppliers[state.agkkSupplier] || AGKK_FUND_UI_CONSTANTS.suppliers.AG;
    const { modal, mBody, mFoot } = buildModalShell(`Nhập báo cáo NCC · ${supMeta.shortLabel}`);
    modal.setAttribute('data-agkk-modal', 'import-report');

    const errBanner = el(doc, 'div', 'tt-ol-note-box');
    errBanner.setAttribute('data-agkk-modal-error', 'true');
    errBanner.style.display = 'none';
    errBanner.style.color = '#B91C1C';
    errBanner.style.marginBottom = '10px';
    mBody.appendChild(errBanner);

    const balInp = doc.createElement('input');
    balInp.type = 'number';
    balInp.className = 'tt-ol-input';
    balInp.placeholder = 'VD: 79000000';
    if (agkkState.summary.supplierReportedBalanceVnd !== null && agkkState.summary.supplierReportedBalanceVnd !== undefined) {
      balInp.value = String(agkkState.summary.supplierReportedBalanceVnd);
    }
    balInp.setAttribute('data-agkk-field', 'reportedBalanceVnd');

    const rowsArea = doc.createElement('textarea');
    rowsArea.className = 'tt-ol-input';
    rowsArea.rows = 5;
    rowsArea.placeholder = 'Mỗi dòng: Mã đơn, Số tiền NCC báo trừ, Ngày (YYYY-MM-DD)\nVD: TIMESDVL0327, 1000000, 2027-01-12';
    rowsArea.setAttribute('data-agkk-field', 'reportRowsText');

    const f1 = el(doc, 'div', 'tt-ol-field');
    f1.style.marginBottom = '10px';
    f1.append(el(doc, 'label', 'tt-ol-label', 'Số dư NCC báo cuối kỳ (VND)'), balInp);

    const f2 = el(doc, 'div', 'tt-ol-field');
    f2.append(el(doc, 'label', 'tt-ol-label', 'Danh sách dòng đối chiếu từ báo cáo NCC'), rowsArea);

    mBody.append(f1, f2);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', () => closeModal());

    const submitBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Nhập báo cáo');
    submitBtn.type = 'button';
    submitBtn.disabled = !agkkState.canMutate;
    submitBtn.setAttribute('data-agkk-submit', 'import-report');
    submitBtn.addEventListener('click', async () => {
      if (!client || typeof client.importAgKkSupplierReport !== 'function') return;
      const lines = rowsArea.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const parsedRows = lines.map((line) => {
        const parts = line.split(/[,;\t|]+/).map((p) => p.trim());
        return {
          orderCode: (parts[0] || '').toUpperCase(),
          amountVnd: Number(String(parts[1] || '0').replace(/[^\d]/g, '')) || 0,
          txDate: parts[2] || `${state.agkkPeriod}-01`,
          note: parts[3] || ''
        };
      }).filter((r) => r.orderCode);

      const reportedBalRaw = balInp.value.trim();
      const payload = {
        supplierCode: state.agkkSupplier,
        period: state.agkkPeriod,
        ...(reportedBalRaw !== '' ? { reportedBalanceVnd: Number(reportedBalRaw) } : {}),
        rows: parsedRows
      };
      submitBtn.disabled = true;
      errBanner.style.display = 'none';
      try {
        const res = await client.importAgKkSupplierReport(payload);
        toast(`Đã nhập ${Number(res?.importedCount || 0)} dòng báo cáo NCC (bỏ qua ${Number(res?.skippedDuplicates || 0)} dòng trùng).`, 'success');
        closeModal();
        await loadAgKkFundLedger({ force: true });
      } catch (err) {
        errBanner.textContent = err?.message || 'Nhập báo cáo NCC thất bại.';
        errBanner.style.display = 'block';
        submitBtn.disabled = false;
      }
    });
    mFoot.append(cancelBtn, submitBtn);
  }

  function openAgKkReconcileDetailModal(item) {
    if (!item) return;
    const { modal, mBody, mFoot } = buildModalShell(`Chi tiết đối chiếu · ${item.orderCode || ''}`);
    modal.setAttribute('data-agkk-modal', 'reconcile-detail');

    const rows = [
      ['Mã đơn', item.orderCode || '—'],
      ['Trạng thái', item.statusLabel || (item.status === 'MATCHED' ? 'Đã khớp' : 'Chờ xử lý')],
      ['Times đã ghi', item.timesRecordedVnd !== null && item.timesRecordedVnd !== undefined ? formatFundVnd(item.timesRecordedVnd) : 'Chưa ghi'],
      ['NCC báo trừ', item.supplierReportedVnd !== null && item.supplierReportedVnd !== undefined ? formatFundVnd(item.supplierReportedVnd) : 'Chưa báo'],
      ['Chênh lệch', formatFundVnd(item.diffVnd || 0)],
      ['Mã phiếu chi', item.pcVoucherNo || '—'],
      ['Ghi chú', item.note || '—']
    ];
    for (const [label, val] of rows) {
      const r = el(doc, 'div', '');
      r.style.display = 'flex';
      r.style.justifyContent = 'space-between';
      r.style.gap = '12px';
      r.style.padding = '7px 0';
      r.style.borderBottom = '1px solid #E5E7EB';
      r.append(el(doc, 'span', 'tt-ol-meta-hint', label), el(doc, 'strong', '', String(val)));
      mBody.appendChild(r);
    }

    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => closeModal());
    mFoot.appendChild(closeBtn);
  }

  function renderAgKkFundScreen(hostWrap) {
    const screen = el(doc, 'div', 'tt-agkk-screen');
    screen.setAttribute('data-agkk-screen', 'true');
    screen.setAttribute('data-agkk-active-supplier', state.agkkSupplier);
    screen.setAttribute('data-agkk-active-tab', state.agkkTab);
    screen.setAttribute('data-agkk-active-period', state.agkkPeriod);
    screen.style.maxWidth = '720px';
    screen.style.margin = '0 auto';

    // Top back link (< Quỹ tiền NCC) — strictly zero "DỮ LIỆU MINH HỌA"
    const topBar = el(doc, 'div', '');
    topBar.style.display = 'flex';
    topBar.style.alignItems = 'center';
    topBar.style.justifyContent = 'space-between';
    topBar.style.marginBottom = '8px';

    const backBtn = el(doc, 'button', '');
    backBtn.type = 'button';
    backBtn.setAttribute('data-agkk-back', 'true');
    backBtn.style.display = 'inline-flex';
    backBtn.style.alignItems = 'center';
    backBtn.style.gap = '4px';
    backBtn.style.border = 'none';
    backBtn.style.background = 'transparent';
    backBtn.style.color = '#0F5A45';
    backBtn.style.fontWeight = '600';
    backBtn.style.cursor = 'pointer';
    backBtn.style.padding = '4px 0';
    backBtn.append(makeAgKkInlineSvg('chevron-left'), el(doc, 'span', '', 'Quỹ tiền NCC'));
    backBtn.addEventListener('click', () => {
      state.moneyFundSubView = 'overview';
      renderFundVoucherPanel();
    });
    topBar.appendChild(backBtn);
    screen.appendChild(topBar);

    // Title + Month selector row
    const titleRow = el(doc, 'div', '');
    titleRow.style.display = 'flex';
    titleRow.style.alignItems = 'center';
    titleRow.style.justifyContent = 'space-between';
    titleRow.style.gap = '12px';
    titleRow.style.marginBottom = '12px';

    const titleH = el(doc, 'h2', '', 'Quỹ AG / KK');
    titleH.style.margin = '0';
    titleH.style.fontSize = '22px';
    titleH.style.fontWeight = '700';
    titleH.style.color = '#14332A';

    const periodSel = doc.createElement('select');
    periodSel.className = 'tt-ol-select';
    periodSel.setAttribute('data-agkk-period', 'true');
    periodSel.setAttribute('aria-label', 'Chọn kỳ tháng');
    periodSel.style.border = 'none';
    periodSel.style.background = 'transparent';
    periodSel.style.color = '#0F5A45';
    periodSel.style.fontWeight = '700';
    periodSel.style.cursor = 'pointer';
    for (const p of buildAgKkPeriodOptions(state.agkkPeriod)) {
      const opt = doc.createElement('option');
      opt.value = p;
      opt.textContent = formatAgKkPeriodLabelUi(p);
      if (p === state.agkkPeriod) opt.selected = true;
      periodSel.appendChild(opt);
    }
    periodSel.addEventListener('change', () => {
      state.agkkPeriod = periodSel.value;
      renderFundVoucherPanel();
      loadAgKkFundLedger({ force: true });
    });

    titleRow.append(titleH, periodSel);
    screen.appendChild(titleRow);

    // Supplier Segmented Switcher: AG · Thế Giới Vé Rẻ | KK · KKday
    const supSwitcher = el(doc, 'div', '');
    supSwitcher.setAttribute('data-agkk-supplier-switcher', 'true');
    supSwitcher.style.display = 'grid';
    supSwitcher.style.gridTemplateColumns = '1fr 1fr';
    supSwitcher.style.gap = '4px';
    supSwitcher.style.padding = '4px';
    supSwitcher.style.borderRadius = '12px';
    supSwitcher.style.background = '#E3ECE8';
    supSwitcher.style.marginBottom = '12px';

    for (const supKey of ['AG', 'KK']) {
      const meta = AGKK_FUND_UI_CONSTANTS.suppliers[supKey];
      const isAct = state.agkkSupplier === supKey;
      const btn = el(doc, 'button', '', meta.shortLabel);
      btn.type = 'button';
      btn.setAttribute('data-agkk-supplier', supKey);
      btn.setAttribute('aria-pressed', isAct ? 'true' : 'false');
      btn.style.border = 'none';
      btn.style.borderRadius = '9px';
      btn.style.padding = '9px 10px';
      btn.style.fontWeight = '700';
      btn.style.fontSize = '14px';
      btn.style.cursor = 'pointer';
      btn.style.background = isAct ? '#FFFFFF' : 'transparent';
      btn.style.color = isAct ? '#0F5A45' : '#647972';
      btn.addEventListener('click', () => {
        if (state.agkkSupplier === supKey) return;
        state.agkkSupplier = supKey;
        agkkState.supplier = { ...meta, sheetId: AGKK_FUND_UI_CONSTANTS.sheetId, sheetUrl: buildAgKkSheetUrlUi(supKey) };
        renderFundVoucherPanel();
        loadAgKkFundLedger({ force: true });
      });
      supSwitcher.appendChild(btn);
    }
    screen.appendChild(supSwitcher);

    // Bank Unverified Warning Banner (clearly shown when STK unverified on Live)
    if (agkkState.bankVerification?.liveWriteLocked || agkkState.bankVerification?.isBankUnverified) {
      const warnBox = el(doc, 'div', '');
      warnBox.setAttribute('data-agkk-bank-unverified-banner', 'true');
      warnBox.setAttribute('data-live-locked', agkkState.bankVerification.liveWriteLocked ? 'true' : 'false');
      warnBox.style.padding = '10px 12px';
      warnBox.style.borderRadius = '10px';
      warnBox.style.marginBottom = '12px';
      warnBox.style.fontSize = '13px';
      warnBox.style.fontWeight = '600';
      if (agkkState.bankVerification.liveWriteLocked) {
        warnBox.style.background = '#FEF2F2';
        warnBox.style.border = '1px solid #FCA5A5';
        warnBox.style.color = '#991B1B';
      } else {
        warnBox.style.background = '#FFFBEB';
        warnBox.style.border = '1px solid #FCD34D';
        warnBox.style.color = '#92400E';
      }
      warnBox.textContent = agkkState.bankVerification.warningMessage
        || `STK của ${agkkState.supplier.shortLabel} chưa được xác minh — chế độ chỉ xem trên Live cho tới khi xác minh STK chính thức.`;
      screen.appendChild(warnBox);
    }

    if (agkkState.error) {
      const errEl = el(doc, 'div', 'tt-ol-note-box', agkkState.error);
      errEl.style.color = '#B91C1C';
      errEl.style.marginBottom = '12px';
      screen.appendChild(errEl);
    }

    // Fixed Summary Card: Số dư hiện tại + 6 metrics (stays FIXED across both tabs!)
    const hasData = Boolean(agkkState.hasData);
    const fmtMetric = (val) => (hasData && val !== null && val !== undefined ? formatFundVnd(val) : '—');
    const summaryCard = el(doc, 'div', '');
    summaryCard.setAttribute('data-agkk-summary-card', 'true');
    summaryCard.style.background = '#FFFFFF';
    summaryCard.style.border = '1px solid #D7E3DE';
    summaryCard.style.borderRadius = '14px';
    summaryCard.style.padding = '14px 16px';
    summaryCard.style.marginBottom = '12px';

    const heroLbl = el(doc, 'div', '', 'Số dư hiện tại');
    heroLbl.style.fontSize = '13px';
    heroLbl.style.color = '#5A6F68';
    const heroVal = el(doc, 'div', '', fmtMetric(agkkState.summary.closingBalanceVnd));
    heroVal.setAttribute('data-agkk-metric', 'closing');
    heroVal.style.fontSize = '28px';
    heroVal.style.fontWeight = '800';
    heroVal.style.color = '#0F5A45';
    heroVal.style.marginTop = '2px';
    summaryCard.append(heroLbl, heroVal);

    if (!hasData) {
      const emptyHint = el(doc, 'div', '', agkkState.emptyStateLabel || 'Chưa có dữ liệu');
      emptyHint.setAttribute('data-agkk-empty-state', 'true');
      emptyHint.style.fontSize = '12px';
      emptyHint.style.color = '#6B7280';
      emptyHint.style.marginTop = '2px';
      summaryCard.appendChild(emptyHint);
    }

    const divider = doc.createElement('hr');
    divider.style.border = 'none';
    divider.style.borderTop = '1px solid #E5ECE9';
    divider.style.margin = '12px 0';
    summaryCard.appendChild(divider);

    const grid6 = el(doc, 'div', '');
    grid6.style.display = 'grid';
    grid6.style.gridTemplateColumns = 'repeat(3, minmax(0, 1fr))';
    grid6.style.gap = '12px 10px';

    const metricDefs = [
      { key: 'opening', label: 'Số dư đầu kỳ', val: agkkState.summary.openingBalanceVnd },
      { key: 'topup', label: 'Nạp quỹ', val: agkkState.summary.topupVnd },
      { key: 'allocated', label: 'Đã phân bổ', val: agkkState.summary.allocatedVnd },
      { key: 'refund_allocation', label: 'Hoàn phân bổ', val: agkkState.summary.refundAllocationVnd },
      { key: 'supplier_refund', label: 'NCC hoàn tiền', val: agkkState.summary.supplierRefundVnd },
      { key: 'net_adjustment', label: 'Điều chỉnh ròng', val: agkkState.summary.netAdjustmentVnd }
    ];
    for (const m of metricDefs) {
      const cell = el(doc, 'div', '');
      const lEl = el(doc, 'div', '', m.label);
      lEl.style.fontSize = '12px';
      lEl.style.color = '#5A6F68';
      const vEl = el(doc, 'div', '', fmtMetric(m.val));
      vEl.setAttribute('data-agkk-metric', m.key);
      vEl.style.fontSize = '15px';
      vEl.style.fontWeight = '700';
      vEl.style.color = '#14332A';
      vEl.style.marginTop = '2px';
      cell.append(lEl, vEl);
      grid6.appendChild(cell);
    }
    summaryCard.appendChild(grid6);
    screen.appendChild(summaryCard);

    // 2 In-Place Tabs: Lịch sử giao dịch (M05-01) | Đối soát NCC (M05-02)
    const tabBar = el(doc, 'div', '');
    tabBar.setAttribute('role', 'tablist');
    tabBar.setAttribute('data-agkk-tabs', 'true');
    tabBar.style.display = 'grid';
    tabBar.style.gridTemplateColumns = '1fr 1fr';
    tabBar.style.gap = '4px';
    tabBar.style.padding = '4px';
    tabBar.style.borderRadius = '12px';
    tabBar.style.background = '#E3ECE8';
    tabBar.style.marginBottom = '12px';

    const tabDefs = [
      { id: 'history', label: 'Lịch sử giao dịch' },
      { id: 'reconcile', label: 'Đối soát NCC' }
    ];
    for (const t of tabDefs) {
      const isAct = state.agkkTab === t.id;
      const tBtn = el(doc, 'button', '', t.label);
      tBtn.type = 'button';
      tBtn.setAttribute('role', 'tab');
      tBtn.setAttribute('data-agkk-tab', t.id);
      tBtn.setAttribute('aria-selected', isAct ? 'true' : 'false');
      tBtn.style.border = 'none';
      tBtn.style.borderRadius = '9px';
      tBtn.style.padding = '9px 10px';
      tBtn.style.fontWeight = '700';
      tBtn.style.fontSize = '14px';
      tBtn.style.cursor = 'pointer';
      tBtn.style.background = isAct ? '#FFFFFF' : 'transparent';
      tBtn.style.color = isAct ? '#0F5A45' : '#647972';
      tBtn.addEventListener('click', () => {
        if (state.agkkTab === t.id) return;
        state.agkkTab = t.id;
        renderFundVoucherPanel();
      });
      tabBar.appendChild(tBtn);
    }
    screen.appendChild(tabBar);

    // ================= TAB 1: LỊCH SỬ GIAO DỊCH (M05-01) =================
    if (state.agkkTab === 'history') {
      const histPanel = el(doc, 'div', '');
      histPanel.setAttribute('data-agkk-tab-panel', 'history');

      // 4 Action Buttons (role-gated)
      if (agkkState.canMutateRole) {
        const btnGrid = el(doc, 'div', '');
        btnGrid.setAttribute('data-agkk-history-actions', 'true');
        btnGrid.style.display = 'grid';
        btnGrid.style.gridTemplateColumns = '1fr 1fr';
        btnGrid.style.gap = '8px';
        btnGrid.style.marginBottom = '16px';

        const actionDefs = [
          { key: 'topup', txType: 'TOPUP', label: '+ Nạp quỹ', primary: true },
          { key: 'allocate', txType: 'ALLOCATE', label: 'Phân bổ', primary: false },
          { key: 'refund_allocation', txType: 'REFUND_ALLOCATION', label: 'Hoàn phân bổ', primary: false },
          { key: 'supplier_refund', txType: 'SUPPLIER_REFUND', label: 'NCC hoàn tiền', primary: false }
        ];
        for (const a of actionDefs) {
          const b = el(doc, 'button', '', a.label);
          b.type = 'button';
          b.disabled = !agkkState.canMutate;
          b.setAttribute('data-agkk-action', a.key);
          b.style.padding = '10px 12px';
          b.style.borderRadius = '10px';
          b.style.fontWeight = '700';
          b.style.fontSize = '14px';
          b.style.cursor = b.disabled ? 'not-allowed' : 'pointer';
          b.style.opacity = b.disabled ? '0.55' : '1';
          if (a.primary) {
            b.style.background = '#0F5A45';
            b.style.color = '#FFFFFF';
            b.style.border = '1px solid #0F5A45';
          } else {
            b.style.background = '#FFFFFF';
            b.style.color = '#0F5A45';
            b.style.border = '1px solid #CBD8D3';
          }
          b.addEventListener('click', () => openAgKkTxModal(a.txType));
          btnGrid.appendChild(b);
        }
        histPanel.appendChild(btnGrid);
      }

      // Section header: Giao dịch trong tháng | Xuất Excel
      const secHead = el(doc, 'div', '');
      secHead.style.display = 'flex';
      secHead.style.alignItems = 'center';
      secHead.style.justifyContent = 'space-between';
      secHead.style.marginBottom = '10px';
      const secTitle = el(doc, 'h3', '', 'Giao dịch trong tháng');
      secTitle.style.margin = '0';
      secTitle.style.fontSize = '16px';
      secTitle.style.fontWeight = '700';
      secTitle.style.color = '#14332A';
      const expBtn = el(doc, 'button', '', 'Xuất Excel');
      expBtn.type = 'button';
      expBtn.setAttribute('data-agkk-action', 'export-history-excel');
      expBtn.style.border = 'none';
      expBtn.style.background = 'transparent';
      expBtn.style.color = '#9E1B42';
      expBtn.style.fontWeight = '700';
      expBtn.style.cursor = 'pointer';
      expBtn.addEventListener('click', () => exportAgKkCsv('history'));
      secHead.append(secTitle, expBtn);
      histPanel.appendChild(secHead);

      // Search + Filter row
      const searchRow = el(doc, 'div', '');
      searchRow.style.display = 'flex';
      searchRow.style.gap = '8px';
      searchRow.style.marginBottom = '10px';

      const searchBox = el(doc, 'div', '');
      searchBox.style.position = 'relative';
      searchBox.style.flex = '1';
      searchBox.style.display = 'flex';
      searchBox.style.alignItems = 'center';
      const sIcon = el(doc, 'span', '');
      sIcon.style.position = 'absolute';
      sIcon.style.left = '10px';
      sIcon.style.color = '#647972';
      sIcon.style.display = 'inline-flex';
      sIcon.appendChild(makeAgKkInlineSvg('search'));
      const sInp = doc.createElement('input');
      sInp.type = 'search';
      sInp.className = 'tt-ol-input';
      sInp.placeholder = 'Tìm mã đơn / giao dịch';
      sInp.value = state.agkkHistoryQuery;
      sInp.style.paddingLeft = '32px';
      sInp.style.width = '100%';
      sInp.setAttribute('data-agkk-history-search', 'true');
      sInp.addEventListener('input', () => {
        state.agkkHistoryQuery = sInp.value;
        renderFundVoucherPanel();
      });
      searchBox.append(sIcon, sInp);

      const fSel = doc.createElement('select');
      fSel.className = 'tt-ol-select';
      fSel.setAttribute('data-agkk-history-filter', 'true');
      fSel.setAttribute('aria-label', 'Bộ lọc giao dịch');
      [
        { v: 'all', l: 'Bộ lọc' },
        { v: 'TOPUP', l: 'Nạp quỹ' },
        { v: 'ALLOCATE', l: 'Phân bổ quỹ' },
        { v: 'REFUND_ALLOCATION', l: 'Hoàn phân bổ' },
        { v: 'SUPPLIER_REFUND', l: 'NCC hoàn tiền' },
        { v: 'ADJUSTMENT', l: 'Điều chỉnh' },
        { v: 'OPENING_BALANCE', l: 'Số dư đầu kỳ' }
      ].forEach((opt) => {
        const o = doc.createElement('option');
        o.value = opt.v;
        o.textContent = opt.l;
        if (state.agkkHistoryTypeFilter === opt.v) o.selected = true;
        fSel.appendChild(o);
      });
      fSel.addEventListener('change', () => {
        state.agkkHistoryTypeFilter = fSel.value;
        renderFundVoucherPanel();
      });

      searchRow.append(searchBox, fSel);
      histPanel.appendChild(searchRow);

      // Filtered transactions list
      const qFold = normalizeFold(state.agkkHistoryQuery);
      const filteredTx = agkkState.transactions.filter((tx) => {
        if (!tx) return false;
        if (state.agkkHistoryTypeFilter !== 'all' && String(tx.txType || '').toUpperCase() !== state.agkkHistoryTypeFilter) {
          return false;
        }
        if (qFold) {
          const hay = normalizeFold(`${tx.txLabel || ''} ${tx.orderCode || ''} ${(tx.orderCodes || []).join(' ')} ${tx.note || ''} ${tx.reason || ''} ${tx.pcVoucherNo || ''}`);
          if (!hay.includes(qFold)) return false;
        }
        return true;
      });

      const txListWrap = el(doc, 'div', '');
      txListWrap.setAttribute('data-agkk-tx-list', 'true');
      txListWrap.style.display = 'flex';
      txListWrap.style.flexDirection = 'column';
      txListWrap.style.gap = '10px';

      if (agkkState.loading) {
        txListWrap.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Đang tải dữ liệu...'));
      } else if (!filteredTx.length) {
        txListWrap.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Chưa có dữ liệu giao dịch trong tháng này.'));
      } else {
        const visibleTx = state.agkkShowAllTx ? filteredTx : filteredTx.slice(0, 10);
        for (const tx of visibleTx) {
          const card = el(doc, 'div', '');
          card.setAttribute('data-agkk-tx-row', String(tx.id || tx.idemKey || ''));
          card.style.background = '#FFFFFF';
          card.style.border = '1px solid #D7E3DE';
          card.style.borderRadius = '12px';
          card.style.padding = '12px 14px';

          const rowTop = el(doc, 'div', '');
          rowTop.style.display = 'flex';
          rowTop.style.justifyContent = 'space-between';
          rowTop.style.alignItems = 'flex-start';
          rowTop.style.gap = '10px';

          const leftCol = el(doc, 'div', '');
          const txTitle = el(doc, 'div', '', tx.txLabel || tx.txType || 'Giao dịch');
          txTitle.style.fontWeight = '700';
          txTitle.style.fontSize = '15px';
          txTitle.style.color = '#14332A';
          const dayLbl = formatAgKkShortDayMonth(tx.txDate);
          const subText = tx.note || tx.reason || (Array.isArray(tx.orderCodes) && tx.orderCodes.length > 1
            ? `${tx.orderCodes.length} đơn đã duyệt`
            : (tx.orderCode || ''));
          const txSub = el(doc, 'div', '', [dayLbl, subText].filter(Boolean).join(' · '));
          txSub.style.fontSize = '13px';
          txSub.style.color = '#647972';
          txSub.style.marginTop = '3px';
          leftCol.append(txTitle, txSub);

          const signedVal = tx.signedAmountVnd !== undefined && tx.signedAmountVnd !== null
            ? Number(tx.signedAmountVnd)
            : Number(tx.amountVnd || 0);
          const amtEl = el(doc, 'div', '', formatAgKkSignedVndUi(tx.amountVnd, signedVal));
          amtEl.setAttribute('data-agkk-tx-amount', 'true');
          amtEl.style.fontWeight = '800';
          amtEl.style.fontSize = '15px';
          amtEl.style.color = signedVal < 0 ? '#B42318' : '#0F5A45';
          amtEl.style.whiteSpace = 'nowrap';

          rowTop.append(leftCol, amtEl);

          const rowFoot = el(doc, 'div', '');
          rowFoot.style.display = 'flex';
          rowFoot.style.justifyContent = 'flex-end';
          rowFoot.style.marginTop = '6px';
          const detBtn = el(doc, 'button', '', 'Chi tiết ›');
          detBtn.type = 'button';
          detBtn.setAttribute('data-agkk-tx-detail', String(tx.id || tx.idemKey || ''));
          detBtn.style.border = 'none';
          detBtn.style.background = 'transparent';
          detBtn.style.color = '#9E1B42';
          detBtn.style.fontWeight = '700';
          detBtn.style.fontSize = '13px';
          detBtn.style.cursor = 'pointer';
          detBtn.addEventListener('click', () => openAgKkTxDetailModal(tx));
          rowFoot.appendChild(detBtn);

          card.append(rowTop, rowFoot);
          txListWrap.appendChild(card);
        }

        if (!state.agkkShowAllTx && filteredTx.length > 10) {
          const moreBtn = el(doc, 'button', '', 'Xem thêm giao dịch ›');
          moreBtn.type = 'button';
          moreBtn.style.alignSelf = 'flex-start';
          moreBtn.style.border = 'none';
          moreBtn.style.background = 'transparent';
          moreBtn.style.color = '#0F5A45';
          moreBtn.style.fontWeight = '700';
          moreBtn.style.cursor = 'pointer';
          moreBtn.addEventListener('click', () => {
            state.agkkShowAllTx = true;
            renderFundVoucherPanel();
          });
          txListWrap.appendChild(moreBtn);
        }
      }

      histPanel.appendChild(txListWrap);
      screen.appendChild(histPanel);
    }

    // ================= TAB 2: ĐỐI SOÁT NCC (M05-02) =================
    if (state.agkkTab === 'reconcile') {
      const recPanel = el(doc, 'div', '');
      recPanel.setAttribute('data-agkk-tab-panel', 'reconcile');

      // Secondary comparison card: Số dư NCC báo | Chênh lệch | số giao dịch cần kiểm tra
      const cmpCard = el(doc, 'div', '');
      cmpCard.setAttribute('data-agkk-reconcile-summary', 'true');
      cmpCard.style.display = 'grid';
      cmpCard.style.gridTemplateColumns = '1fr 1fr';
      cmpCard.style.background = '#FFFFFF';
      cmpCard.style.border = '1px solid #D7E3DE';
      cmpCard.style.borderRadius = '14px';
      cmpCard.style.padding = '14px 16px';
      cmpCard.style.marginBottom = '12px';

      const supBalRaw = agkkState.summary.supplierReportedBalanceVnd;
      const diffRaw = agkkState.summary.balanceDiffVnd;
      const pendingCount = Number(agkkState.reconcileCounts?.pending ?? agkkState.summary.pendingReconcileCount ?? 0);

      const leftCmp = el(doc, 'div', '');
      leftCmp.style.paddingRight = '12px';
      leftCmp.style.borderRight = '1px solid #E5ECE9';
      leftCmp.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Số dư NCC báo'));
      const supBalEl = el(
        doc,
        'div',
        '',
        supBalRaw !== null && supBalRaw !== undefined ? formatFundVnd(supBalRaw) : 'Chưa nhập báo cáo'
      );
      supBalEl.setAttribute('data-agkk-metric', 'supplier_reported_balance');
      supBalEl.style.fontSize = '20px';
      supBalEl.style.fontWeight = '800';
      supBalEl.style.color = '#0F5A45';
      supBalEl.style.marginTop = '4px';
      leftCmp.appendChild(supBalEl);

      const rightCmp = el(doc, 'div', '');
      rightCmp.style.paddingLeft = '12px';
      rightCmp.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Chênh lệch'));
      const diffEl = el(
        doc,
        'div',
        '',
        diffRaw !== null && diffRaw !== undefined ? formatFundVnd(diffRaw) : 'Chưa nhập báo cáo'
      );
      diffEl.setAttribute('data-agkk-metric', 'balance_diff');
      diffEl.style.fontSize = '20px';
      diffEl.style.fontWeight = '800';
      diffEl.style.color = diffRaw !== null && diffRaw !== 0 ? '#9A4D00' : '#0F5A45';
      diffEl.style.marginTop = '4px';
      rightCmp.appendChild(diffEl);

      if (pendingCount > 0) {
        const pendNote = el(doc, 'div', '', `${pendingCount} giao dịch cần kiểm tra`);
        pendNote.setAttribute('data-agkk-pending-count-note', 'true');
        pendNote.style.fontSize = '12px';
        pendNote.style.fontWeight = '700';
        pendNote.style.color = '#9A4D00';
        pendNote.style.marginTop = '4px';
        rightCmp.appendChild(pendNote);
      }

      cmpCard.append(leftCmp, rightCmp);
      recPanel.appendChild(cmpCard);

      // 2 Action Buttons: Nhập báo cáo NCC (ẩn với KTTT chỉ xem) | Mở Google Sheet (exact gid!)
      const recBtns = el(doc, 'div', '');
      recBtns.style.display = 'grid';
      recBtns.style.gridTemplateColumns = agkkState.canMutateRole ? '1fr 1fr' : '1fr';
      recBtns.style.gap = '8px';
      recBtns.style.marginBottom = '16px';

      if (agkkState.canMutateRole) {
        const impRptBtn = el(doc, 'button', '', 'Nhập báo cáo NCC');
        impRptBtn.type = 'button';
        impRptBtn.disabled = !agkkState.canMutate;
        impRptBtn.setAttribute('data-agkk-action', 'import-report');
        impRptBtn.style.padding = '10px 12px';
        impRptBtn.style.borderRadius = '10px';
        impRptBtn.style.border = '1px solid #0F5A45';
        impRptBtn.style.background = '#0F5A45';
        impRptBtn.style.color = '#FFFFFF';
        impRptBtn.style.fontWeight = '700';
        impRptBtn.style.fontSize = '14px';
        impRptBtn.style.cursor = impRptBtn.disabled ? 'not-allowed' : 'pointer';
        impRptBtn.style.opacity = impRptBtn.disabled ? '0.55' : '1';
        impRptBtn.addEventListener('click', () => openAgKkImportReportModal());
        recBtns.appendChild(impRptBtn);
      }

      const sheetUrl = buildAgKkSheetUrlUi(state.agkkSupplier, agkkState.supplier?.sheetId);
      const openSheetLink = el(doc, 'a', '', 'Mở Google Sheet');
      openSheetLink.href = sheetUrl;
      openSheetLink.target = '_blank';
      openSheetLink.rel = 'noopener noreferrer';
      openSheetLink.setAttribute('data-agkk-open-sheet', 'true');
      openSheetLink.setAttribute('data-agkk-sheet-gid', String(AGKK_FUND_UI_CONSTANTS.suppliers[state.agkkSupplier]?.gid || 2026122303));
      openSheetLink.style.display = 'inline-flex';
      openSheetLink.style.alignItems = 'center';
      openSheetLink.style.justifyContent = 'center';
      openSheetLink.style.padding = '10px 12px';
      openSheetLink.style.borderRadius = '10px';
      openSheetLink.style.border = '1px solid #CBD8D3';
      openSheetLink.style.background = '#FFFFFF';
      openSheetLink.style.color = '#0F5A45';
      openSheetLink.style.fontWeight = '700';
      openSheetLink.style.fontSize = '14px';
      openSheetLink.style.textDecoration = 'none';

      recBtns.appendChild(openSheetLink);
      recPanel.appendChild(recBtns);

      // Section Header: Đối chiếu từng đơn | Xuất Excel
      const rHead = el(doc, 'div', '');
      rHead.style.display = 'flex';
      rHead.style.alignItems = 'center';
      rHead.style.justifyContent = 'space-between';
      rHead.style.marginBottom = '10px';
      const rTitle = el(doc, 'h3', '', 'Đối chiếu từng đơn');
      rTitle.style.margin = '0';
      rTitle.style.fontSize = '16px';
      rTitle.style.fontWeight = '700';
      rTitle.style.color = '#14332A';
      const rExpBtn = el(doc, 'button', '', 'Xuất Excel');
      rExpBtn.type = 'button';
      rExpBtn.setAttribute('data-agkk-action', 'export-reconcile-excel');
      rExpBtn.style.border = 'none';
      rExpBtn.style.background = 'transparent';
      rExpBtn.style.color = '#9E1B42';
      rExpBtn.style.fontWeight = '700';
      rExpBtn.style.cursor = 'pointer';
      rExpBtn.addEventListener('click', () => exportAgKkCsv('reconcile'));
      rHead.append(rTitle, rExpBtn);
      recPanel.appendChild(rHead);

      // Search row
      const rSearchRow = el(doc, 'div', '');
      rSearchRow.style.display = 'flex';
      rSearchRow.style.gap = '8px';
      rSearchRow.style.marginBottom = '10px';

      const rSearchBox = el(doc, 'div', '');
      rSearchBox.style.position = 'relative';
      rSearchBox.style.flex = '1';
      rSearchBox.style.display = 'flex';
      rSearchBox.style.alignItems = 'center';
      const rIcon = el(doc, 'span', '');
      rIcon.style.position = 'absolute';
      rIcon.style.left = '10px';
      rIcon.style.color = '#647972';
      rIcon.style.display = 'inline-flex';
      rIcon.appendChild(makeAgKkInlineSvg('search'));
      const rInp = doc.createElement('input');
      rInp.type = 'search';
      rInp.className = 'tt-ol-input';
      rInp.placeholder = 'Tìm mã đơn / mã NCC';
      rInp.value = state.agkkReconcileQuery;
      rInp.style.paddingLeft = '32px';
      rInp.style.width = '100%';
      rInp.setAttribute('data-agkk-reconcile-search', 'true');
      rInp.addEventListener('input', () => {
        state.agkkReconcileQuery = rInp.value;
        renderFundVoucherPanel();
      });
      rSearchBox.append(rIcon, rInp);
      rSearchRow.appendChild(rSearchBox);
      recPanel.appendChild(rSearchRow);

      // 3-segment status filter: Tất cả | Đã khớp | Chờ xử lý (N)
      const statusBar = el(doc, 'div', '');
      statusBar.setAttribute('data-agkk-reconcile-filters', 'true');
      statusBar.style.display = 'grid';
      statusBar.style.gridTemplateColumns = '1fr 1fr 1fr';
      statusBar.style.gap = '4px';
      statusBar.style.padding = '4px';
      statusBar.style.borderRadius = '10px';
      statusBar.style.background = '#E3ECE8';
      statusBar.style.marginBottom = '10px';

      const stDefs = [
        { id: 'all', label: 'Tất cả' },
        { id: 'MATCHED', label: 'Đã khớp' },
        { id: 'PENDING_REVIEW', label: pendingCount > 0 ? `Chờ xử lý (${pendingCount})` : 'Chờ xử lý' }
      ];
      for (const sf of stDefs) {
        const isAct = state.agkkReconcileStatusFilter === sf.id;
        const b = el(doc, 'button', '', sf.label);
        b.type = 'button';
        b.setAttribute('data-agkk-rec-filter', sf.id);
        b.setAttribute('aria-pressed', isAct ? 'true' : 'false');
        b.style.border = 'none';
        b.style.borderRadius = '8px';
        b.style.padding = '7px 8px';
        b.style.fontWeight = '700';
        b.style.fontSize = '13px';
        b.style.cursor = 'pointer';
        b.style.background = isAct ? '#FFFFFF' : 'transparent';
        b.style.color = sf.id === 'PENDING_REVIEW' && !isAct ? '#9A4D00' : (isAct ? '#14332A' : '#647972');
        b.addEventListener('click', () => {
          state.agkkReconcileStatusFilter = sf.id;
          renderFundVoucherPanel();
        });
        statusBar.appendChild(b);
      }
      recPanel.appendChild(statusBar);

      // Per-order comparison cards
      const rqFold = normalizeFold(state.agkkReconcileQuery);
      const filteredRec = agkkState.reconcileItems.filter((item) => {
        if (!item) return false;
        if (state.agkkReconcileStatusFilter !== 'all' && item.status !== state.agkkReconcileStatusFilter) {
          return false;
        }
        if (rqFold) {
          const hay = normalizeFold(`${item.orderCode || ''} ${item.supplierRefCode || ''} ${item.note || ''}`);
          if (!hay.includes(rqFold)) return false;
        }
        return true;
      });

      const recListWrap = el(doc, 'div', '');
      recListWrap.setAttribute('data-agkk-reconcile-list', 'true');
      recListWrap.style.display = 'flex';
      recListWrap.style.flexDirection = 'column';
      recListWrap.style.gap = '10px';

      if (agkkState.loading) {
        recListWrap.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Đang tải dữ liệu đối soát...'));
      } else if (!filteredRec.length) {
        recListWrap.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Chưa có dòng đối chiếu nào phù hợp.'));
      } else {
        for (const item of filteredRec) {
          const card = el(doc, 'div', '');
          card.setAttribute('data-agkk-rec-row', String(item.orderCode || ''));
          card.setAttribute('data-agkk-rec-status', String(item.status || ''));
          card.style.background = '#FFFFFF';
          card.style.border = '1px solid #D7E3DE';
          card.style.borderRadius = '12px';
          card.style.padding = '12px 14px';

          const top = el(doc, 'div', '');
          top.style.display = 'flex';
          top.style.justifyContent = 'space-between';
          top.style.alignItems = 'center';
          top.style.marginBottom = '8px';

          const ordEl = el(doc, 'div', '', item.orderCode || item.supplierRefCode || '—');
          ordEl.style.fontWeight = '800';
          ordEl.style.fontSize = '15px';
          ordEl.style.color = '#0F5A45';

          const isMatched = item.status === 'MATCHED';
          const badge = el(doc, 'span', '', isMatched ? 'Đã khớp' : 'Chờ xử lý');
          badge.style.padding = '3px 10px';
          badge.style.borderRadius = '999px';
          badge.style.fontSize = '12px';
          badge.style.fontWeight = '700';
          badge.style.background = isMatched ? '#E6F4EE' : '#FEF3C7';
          badge.style.color = isMatched ? '#0F5A45' : '#9A4D00';
          top.append(ordEl, badge);

          const bodyRow = el(doc, 'div', '');
          bodyRow.style.display = 'grid';
          bodyRow.style.gridTemplateColumns = '1fr 1fr auto';
          bodyRow.style.alignItems = 'end';
          bodyRow.style.gap = '10px';

          const colTimes = el(doc, 'div', '');
          colTimes.append(
            el(doc, 'div', 'tt-ol-meta-hint', 'Times đã ghi'),
            el(doc, 'strong', '', item.timesRecordedVnd !== null && item.timesRecordedVnd !== undefined ? formatFundVnd(item.timesRecordedVnd) : 'Chưa ghi')
          );

          const colSup = el(doc, 'div', '');
          colSup.append(
            el(doc, 'div', 'tt-ol-meta-hint', 'NCC báo trừ'),
            el(doc, 'strong', '', item.supplierReportedVnd !== null && item.supplierReportedVnd !== undefined ? formatFundVnd(item.supplierReportedVnd) : 'Chưa báo')
          );

          const detBtn = el(doc, 'button', '', 'Chi tiết ›');
          detBtn.type = 'button';
          detBtn.setAttribute('data-agkk-rec-detail', String(item.orderCode || ''));
          detBtn.style.border = 'none';
          detBtn.style.background = 'transparent';
          detBtn.style.color = '#9E1B42';
          detBtn.style.fontWeight = '700';
          detBtn.style.fontSize = '13px';
          detBtn.style.cursor = 'pointer';
          detBtn.addEventListener('click', () => openAgKkReconcileDetailModal(item));

          bodyRow.append(colTimes, colSup, detBtn);
          card.append(top, bodyRow);
          recListWrap.appendChild(card);
        }
      }
      recPanel.appendChild(recListWrap);

      const footHint = el(doc, 'div', 'tt-ol-meta-hint', 'Chưa ghi sổ khoản lệch đến khi xác nhận.');
      footHint.style.marginTop = '10px';
      recPanel.appendChild(footHint);

      screen.appendChild(recPanel);
    }

    hostWrap.appendChild(screen);
  }

  function renderTingeeFundScreen(hostWrap) {
    const screen = el(doc, 'div', 'tt-m07-shell');
    screen.setAttribute('data-tingee-screen', 'true');
    screen.setAttribute('data-tingee-active-tab', state.tingeeTab);

    const topBar = el(doc, 'div', 'tt-m07-header-row');
    const backBtn = el(doc, 'button', 'tt-m07-back-btn');
    backBtn.type = 'button';
    backBtn.setAttribute('data-tingee-back', 'true');
    backBtn.append(makeAgKkInlineSvg('chevron-left'), el(doc, 'span', '', 'Quỹ tiền NCC'));
    backBtn.addEventListener('click', () => {
      state.moneyFundSubView = 'overview';
      renderFundVoucherPanel();
    });
    const refBtn = el(doc, 'button', 'tt-m07-icon-btn');
    refBtn.type = 'button';
    refBtn.disabled = tingeeState.loading;
    refBtn.setAttribute('aria-label', 'Làm mới dữ liệu Tingee');
    refBtn.setAttribute('data-tingee-action', 'refresh');
    refBtn.appendChild(makeAgKkInlineSvg('refresh'));
    refBtn.addEventListener('click', () => loadTingeeTopupLedger({ force: true }));
    topBar.append(backBtn, refBtn);
    screen.appendChild(topBar);

    const titleWrap = el(doc, 'div');
    titleWrap.appendChild(el(doc, 'h2', 'tt-m07-page-title', 'Tingee · Thanh toán QR & Top-up'));
    titleWrap.appendChild(el(doc, 'div', 'tt-m07-page-sub', 'Theo dõi giao dịch thu QR và sổ đối soát lượt cấp Top-up'));
    screen.appendChild(titleWrap);

    if (tingeeState.error) {
      screen.appendChild(el(doc, 'div', 'tt-m07-card is-error', tingeeState.error));
    }

    if (tingeeState.reconcileBanner) {
      const b = tingeeState.reconcileBanner;
      const bEl = el(doc, 'div', `tt-m07-card ${b.tone === 'error' ? 'is-error' : 'is-success'}`, b.message);
      bEl.setAttribute('data-tingee-reconcile-banner', 'true');
      screen.appendChild(bEl);
    }

    // 4 Fixed Summary Metrics: Tiền chi đã đối soát / Tổng lượt cấp / Đã dùng / Còn hiệu lực
    const sumCard = el(doc, 'div', 'tt-m07-card');
    sumCard.setAttribute('data-tingee-metrics', 'true');
    const mGrid = el(doc, 'div', 'tt-m07-metrics-4');
    const fmtCount = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? `${Math.round(Number(v))} lượt` : '—');
    const tingeeMetricDefs = [
      { key: 'reconciled_paid', label: 'Tiền chi đã đối soát', val: formatNullableFundVnd(tingeeState.summary.reconciledPaidVnd), cls: 'is-green' },
      { key: 'total_granted', label: 'Tổng lượt cấp', val: fmtCount(tingeeState.summary.totalGrantedCount), cls: '' },
      { key: 'used_count', label: 'Đã dùng', val: fmtCount(tingeeState.summary.usedCount), cls: '' },
      { key: 'active_remaining', label: 'Còn hiệu lực', val: fmtCount(tingeeState.summary.activeRemainingCount), cls: 'is-green' }
    ];
    for (const m of tingeeMetricDefs) {
      const cell = el(doc, 'div', 'tt-m07-metric-cell');
      cell.appendChild(el(doc, 'div', 'tt-m07-metric-k', m.label));
      const vEl = el(doc, 'div', `tt-m07-metric-v${m.cls ? ` ${m.cls}` : ''}`, m.val);
      vEl.setAttribute('data-tingee-metric', m.key);
      cell.appendChild(vEl);
      mGrid.appendChild(cell);
    }
    sumCard.appendChild(mGrid);
    screen.appendChild(sumCard);

    // 2 Sub-tabs: Thu QR | Top-up
    const tabBar = el(doc, 'div', 'tt-m07-seg');
    tabBar.setAttribute('role', 'tablist');
    for (const td of [
      { id: 'qr_collection', label: 'Thu QR' },
      { id: 'topup', label: 'Top-up' }
    ]) {
      const isAct = state.tingeeTab === td.id;
      const b = el(doc, 'button', `tt-m07-seg-btn${isAct ? ' is-active' : ''}`, td.label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('data-tingee-tab', td.id);
      b.setAttribute('aria-selected', isAct ? 'true' : 'false');
      b.addEventListener('click', () => {
        if (state.tingeeTab === td.id) return;
        state.tingeeTab = td.id;
        renderFundVoucherPanel();
      });
      tabBar.appendChild(b);
    }
    screen.appendChild(tabBar);

    // Search input
    const sRow = el(doc, 'div', 'tt-m07-search-row');
    const sWrap = el(doc, 'div', 'tt-m07-search-wrap');
    const sIcon = el(doc, 'span', 'tt-m07-search-icon');
    sIcon.appendChild(makeAgKkInlineSvg('search'));
    const sInp = doc.createElement('input');
    sInp.type = 'search';
    sInp.className = 'tt-m07-search-input';
    sInp.placeholder = state.tingeeTab === 'qr_collection' ? 'Tìm mã đơn / tham chiếu Thu QR' : 'Tìm đợt cấp / ghi chú Top-up';
    sInp.value = state.tingeeQuery;
    sInp.setAttribute('data-tingee-search', 'true');
    sInp.addEventListener('input', () => {
      state.tingeeQuery = sInp.value;
      renderFundVoucherPanel();
    });
    sWrap.append(sIcon, sInp);
    sRow.appendChild(sWrap);
    screen.appendChild(sRow);

    const qFold = normalizeFold(state.tingeeQuery);

    if (state.tingeeTab === 'qr_collection') {
      const qrPanel = el(doc, 'div', 'tt-m07-card-list');
      qrPanel.setAttribute('data-tingee-panel', 'qr_collection');
      const items = (tingeeState.qrItems || []).filter((it) => {
        if (!it) return false;
        if (!qFold) return true;
        return normalizeFold(`${it.orderCode || ''} ${it.referenceCode || ''} ${it.payerName || ''} ${it.note || ''}`).includes(qFold);
      });
      if (tingeeState.loading) {
        qrPanel.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Đang tải danh sách giao dịch Thu QR...'));
      } else if (!items.length) {
        qrPanel.appendChild(el(doc, 'div', 'tt-m07-card tt-ol-meta-hint', 'Chưa có giao dịch Thu QR trong kỳ.'));
      } else {
        for (const it of items) {
          const card = el(doc, 'div', 'tt-m07-card');
          card.setAttribute('data-tingee-qr-row', String(it.id || it.referenceCode || it.orderCode || ''));
          const head = el(doc, 'div', 'tt-m07-card-head');
          head.style.marginBottom = '6px';
          const left = el(doc, 'div');
          left.appendChild(el(doc, 'div', 'tt-m07-card-title', it.orderCode || it.referenceCode || 'Giao dịch QR'));
          const subParts = [formatAgKkShortDayMonth(it.txDate || it.createdAt || ''), it.payerName || '', it.note || ''].filter(Boolean);
          if (subParts.length) left.appendChild(el(doc, 'div', 'tt-m07-page-sub', subParts.join(' · ')));
          const amt = el(doc, 'div', 'tt-m07-metric-v is-green', formatAgKkSignedVndUi(it.amountVnd || 0, Math.abs(Number(it.amountVnd) || 0)));
          head.append(left, amt);
          card.appendChild(head);
          const foot = el(doc, 'div', 'tt-m07-card-foot');
          foot.style.marginTop = '4px';
          foot.style.paddingTop = '6px';
          foot.appendChild(el(doc, 'span', '', it.referenceCode ? `Tham chiếu: ${it.referenceCode}` : 'Thu qua cổng QR'));
          const stLbl = it.statusLabel || (String(it.status || '').toUpperCase() === 'RECONCILED' ? 'Đã đối soát' : 'Đã ghi nhận');
          foot.appendChild(el(doc, 'span', 'tt-m07-status-pill is-green', stLbl));
          card.appendChild(foot);
          qrPanel.appendChild(card);
        }
      }
      screen.appendChild(qrPanel);
    } else {
      const topPanel = el(doc, 'div', 'tt-m07-card-list');
      topPanel.setAttribute('data-tingee-panel', 'topup');
      if (canMutateFundFinance) {
        const recBtn = el(
          doc,
          'button',
          'tt-m07-btn is-primary is-full-mobile-compact-desktop',
          tingeeState.reconcileLoading ? 'Đang đối soát Sheet Top-up...' : 'Đối soát Sheet Top-up'
        );
        recBtn.type = 'button';
        recBtn.disabled = tingeeState.reconcileLoading;
        recBtn.setAttribute('data-tingee-action', 'reconcile-sheet');
        recBtn.addEventListener('click', () => handleReconcileTingeeSheet());
        topPanel.appendChild(recBtn);
      }

      const items = (tingeeState.topupItems || []).filter((it) => {
        if (!it) return false;
        if (!qFold) return true;
        return normalizeFold(`${it.batchCode || ''} ${it.id || ''} ${it.note || ''} ${it.statusLabel || ''}`).includes(qFold);
      });
      if (tingeeState.loading) {
        topPanel.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Đang tải sổ Top-up Tingee...'));
      } else if (!items.length) {
        topPanel.appendChild(el(doc, 'div', 'tt-m07-card tt-ol-meta-hint', 'Chưa có đợt nạp Top-up Tingee trong kỳ.'));
      } else {
        for (const it of items) {
          const card = el(doc, 'div', 'tt-m07-card');
          card.setAttribute('data-tingee-topup-row', String(it.id || it.batchCode || ''));
          const head = el(doc, 'div', 'tt-m07-card-head');
          const left = el(doc, 'div');
          left.appendChild(el(doc, 'div', 'tt-m07-card-title', it.batchCode || it.title || 'Đợt cấp Top-up'));
          const sub = [formatAgKkShortDayMonth(it.txDate || ''), it.note || ''].filter(Boolean).join(' · ');
          if (sub) left.appendChild(el(doc, 'div', 'tt-m07-page-sub', sub));
          const stPill = el(doc, 'span', 'tt-m07-status-pill is-green', it.statusLabel || 'Đã đối soát');
          head.append(left, stPill);
          card.appendChild(head);

          const g3 = el(doc, 'div', 'tt-m07-metrics-3');
          const mkCell = (k, v, cls = '') => {
            const c = el(doc, 'div', 'tt-m07-metric-cell');
            c.append(el(doc, 'div', 'tt-m07-metric-k', k), el(doc, 'div', `tt-m07-metric-v${cls ? ` ${cls}` : ''}`, v));
            return c;
          };
          g3.append(
            mkCell('Tiền chi đã đối soát', formatNullableFundVnd(it.amountVnd ?? it.paidVnd)),
            mkCell('Tổng lượt cấp', it.grantedCount !== undefined && it.grantedCount !== null ? `${it.grantedCount} lượt` : '—'),
            mkCell('Còn hiệu lực', it.remainingCount !== undefined && it.remainingCount !== null ? `${it.remainingCount} lượt` : '—', 'is-green')
          );
          card.appendChild(g3);
          topPanel.appendChild(card);
        }
      }
      screen.appendChild(topPanel);
    }

    hostWrap.appendChild(screen);
  }

  function renderCommitDepositDetailScreen(hostWrap) {
    const contracts = Array.isArray(sfvState.commitContracts) ? sfvState.commitContracts : [];
    const activeContract = contracts.find((c) => String(c.contractId || c.contractCode || '') === state.commitDepositContractId)
      || contracts[0]
      || null;

    const screen = el(doc, 'div', 'tt-m07-shell');
    screen.setAttribute('data-commit-detail-screen', 'true');
    screen.setAttribute('data-commit-deposit-tab', state.commitDepositTab);

    const topBar = el(doc, 'div', 'tt-m07-header-row');
    const backBtn = el(doc, 'button', 'tt-m07-back-btn');
    backBtn.type = 'button';
    backBtn.setAttribute('data-commit-detail-back', 'true');
    backBtn.append(makeAgKkInlineSvg('chevron-left'), el(doc, 'span', '', 'Quỹ tiền NCC'));
    backBtn.addEventListener('click', () => {
      state.moneyFundSubView = 'overview';
      renderFundVoucherPanel();
    });
    topBar.appendChild(backBtn);
    if (contracts.length > 1) {
      const cSel = doc.createElement('select');
      cSel.className = 'tt-ol-select';
      cSel.setAttribute('aria-label', 'Chọn hợp đồng Commit');
      cSel.setAttribute('data-commit-contract-select', 'true');
      cSel.style.maxWidth = '240px';
      for (const ct of contracts) {
        const cid = String(ct.contractId || ct.contractCode || '');
        const o = doc.createElement('option');
        o.value = cid;
        o.textContent = `${ct.supplierName || ct.supplierCode || cid} · ${ct.contractName || cid}`;
        if (activeContract && cid === String(activeContract.contractId || activeContract.contractCode || '')) o.selected = true;
        cSel.appendChild(o);
      }
      cSel.addEventListener('change', () => {
        state.commitDepositContractId = cSel.value;
        renderFundVoucherPanel();
      });
      topBar.appendChild(cSel);
    }
    screen.appendChild(topBar);

    const titleWrap = el(doc, 'div');
    titleWrap.appendChild(el(doc, 'h2', 'tt-m07-page-title', 'Cọc hợp đồng Commit'));
    const subLabel = activeContract
      ? `${activeContract.supplierName || activeContract.supplierCode || 'Nhà cung cấp'} · ${activeContract.contractName || activeContract.title || activeContract.contractId || 'Hợp đồng 2027'}`
      : 'Chưa có hợp đồng cọc Commit nào';
    titleWrap.appendChild(el(doc, 'div', 'tt-m07-page-sub', subLabel));
    screen.appendChild(titleWrap);

    // 2 Segmented Tabs: Times Travel tự cọc | Đối tác cọc chung
    const tabBar = el(doc, 'div', 'tt-m07-seg');
    tabBar.setAttribute('role', 'tablist');
    for (const td of [
      { id: 'self_deposit', label: 'Times Travel tự cọc' },
      { id: 'joint_deposit', label: 'Đối tác cọc chung' }
    ]) {
      const isAct = state.commitDepositTab === td.id;
      const btn = el(doc, 'button', `tt-m07-seg-btn${isAct ? ' is-active' : ''}`, td.label);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('data-commit-deposit-tab', td.id);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
      btn.addEventListener('click', () => {
        if (state.commitDepositTab === td.id) return;
        state.commitDepositTab = td.id;
        renderFundVoucherPanel();
      });
      tabBar.appendChild(btn);
    }
    screen.appendChild(tabBar);

    const targetVnd = activeContract
      ? (activeContract.totalCommitVnd ?? activeContract.targetVnd ?? activeContract.totalTargetVnd ?? null)
      : null;
    const viaBankVnd = activeContract ? Number(activeContract.companyCashflowTotalVnd ?? activeContract.viaCompanyBankVnd ?? 0) : 0;
    const directVnd = activeContract ? Number(activeContract.directToSupplierTotalVnd ?? activeContract.directToSupplierVnd ?? 0) : 0;
    const paidVnd = activeContract
      ? (activeContract.totalDepositedVnd ?? activeContract.paidToSupplierVnd ?? (viaBankVnd + directVnd))
      : null;
    const remainingToPayVnd = targetVnd !== null && paidVnd !== null
      ? Math.max(0, Number(targetVnd) - Number(paidVnd))
      : null;
    const stMeta = activeContract
      ? translateCommitDepositStatusVi(activeContract.settlementOutcome || activeContract.status, { targetVnd: Number(targetVnd || 0), paidVnd: Number(paidVnd || 0) })
      : { label: 'Chưa có dữ liệu', tone: 'gray' };

    // Summary Card (M07-07)
    const sumCard = el(doc, 'div', 'tt-m07-card');
    sumCard.setAttribute('data-commit-deposit-summary', 'true');
    const sumHead = el(doc, 'div', 'tt-m07-card-head');
    sumHead.style.marginBottom = '4px';
    sumHead.appendChild(el(doc, 'div', 'tt-m07-kpi-lbl', 'Tổng cọc hợp đồng'));
    sumHead.appendChild(el(doc, 'span', `tt-m07-status-pill is-${stMeta.tone}`, stMeta.label));
    sumCard.appendChild(sumHead);

    const heroAmt = el(doc, 'div', 'tt-m07-kpi-hero-lg', formatNullableFundVnd(targetVnd));
    heroAmt.setAttribute('data-commit-metric', 'total_deposit');
    sumCard.appendChild(heroAmt);
    sumCard.appendChild(el(doc, 'hr', 'tt-m07-divider'));

    const bot2 = el(doc, 'div', 'tt-m07-split-2');
    const cPaid = el(doc, 'div', 'tt-m07-split-cell');
    cPaid.append(
      el(doc, 'div', 'tt-m07-metric-k', 'Đã cọc NCC'),
      el(doc, 'div', 'tt-m07-metric-v is-green', formatNullableFundVnd(paidVnd))
    );
    const cRem = el(doc, 'div', 'tt-m07-split-cell');
    cRem.append(
      el(doc, 'div', 'tt-m07-metric-k', 'Còn phải cọc'),
      el(doc, 'div', 'tt-m07-metric-v', formatNullableFundVnd(remainingToPayVnd))
    );
    bot2.append(cPaid, cRem);
    sumCard.appendChild(bot2);
    screen.appendChild(sumCard);

    // 2 Action Buttons: + Ghi nhận góp cọc | Ghi nhận hoàn cọc
    if (canMutateFundFinance) {
      const act2 = el(doc, 'div', 'tt-m07-actions-2');
      const contribBtn = el(doc, 'button', 'tt-m07-btn is-primary', '+ Ghi nhận góp cọc');
      contribBtn.type = 'button';
      contribBtn.setAttribute('data-sfv-action', 'record-commit-contribution');
      contribBtn.addEventListener('click', () => openRecordCommitContributionModal(activeContract, { defaultTxKind: 'CONTRIBUTE' }));

      const refundBtn = el(doc, 'button', 'tt-m07-btn', 'Ghi nhận hoàn cọc');
      refundBtn.type = 'button';
      refundBtn.setAttribute('data-sfv-action', 'record-commit-refund');
      refundBtn.addEventListener('click', () => openRecordCommitContributionModal(activeContract, { defaultTxKind: 'PARTIAL_REFUND' }));

      act2.append(contribBtn, refundBtn);
      screen.appendChild(act2);
    }

    // Contributors Section: Các bên góp cọc
    const rawParties = Array.isArray(activeContract?.parties)
      ? activeContract.parties
      : (Array.isArray(activeContract?.contributors) ? activeContract.contributors : []);
    let parties = rawParties.map((p) => {
      const reqAmt = Number(p.requiredVnd ?? p.targetVnd ?? p.commitmentVnd ?? 0);
      const paidAmt = Number(p.contributedVnd ?? p.paidVnd ?? 0);
      const refAmt = Number(p.refundedVnd ?? 0);
      const holdAmt = Number(p.holdingVnd ?? Math.max(0, paidAmt - refAmt));
      return {
        name: String(p.partnerName || p.name || 'Bên góp cọc'),
        isSelf: p.isSelf === true || normalizeFold(p.partnerName || p.name || '').includes('times travel'),
        requiredVnd: reqAmt,
        paidVnd: paidAmt,
        missingVnd: Math.max(0, reqAmt - paidAmt),
        refundedVnd: refAmt,
        holdingVnd: holdAmt
      };
    });
    if (!parties.length && activeContract) {
      if (state.commitDepositTab === 'self_deposit') {
        parties = [{
          name: 'Times Travel',
          isSelf: true,
          requiredVnd: Number(targetVnd || 0),
          paidVnd: Number(paidVnd || 0),
          missingVnd: Math.max(0, Number(targetVnd || 0) - Number(paidVnd || 0)),
          refundedVnd: Number(activeContract.refundedTotalVnd || 0),
          holdingVnd: Math.max(0, Number(paidVnd || 0) - Number(activeContract.refundedTotalVnd || 0))
        }];
      } else {
        if (viaBankVnd > 0 || Number(targetVnd || 0) > 0) {
          parties.push({
            name: 'Times Travel',
            isSelf: true,
            requiredVnd: viaBankVnd || Number(targetVnd || 0),
            paidVnd: viaBankVnd,
            missingVnd: Math.max(0, (viaBankVnd || Number(targetVnd || 0)) - viaBankVnd),
            refundedVnd: 0,
            holdingVnd: viaBankVnd
          });
        }
        if (directVnd > 0) {
          parties.push({
            name: 'Đối tác góp chung',
            isSelf: false,
            requiredVnd: directVnd,
            paidVnd: directVnd,
            missingVnd: 0,
            refundedVnd: 0,
            holdingVnd: directVnd
          });
        }
      }
    }
    const visibleParties = state.commitDepositTab === 'self_deposit'
      ? parties.filter((p) => p.isSelf)
      : parties;

    const pHead = el(doc, 'div', 'tt-m07-sec-head');
    pHead.appendChild(el(doc, 'h3', 'tt-m07-sec-title', 'Các bên góp cọc'));
    if (state.commitDepositTab === 'joint_deposit' && canMutateFundFinance) {
      const addPartnerBtn = el(doc, 'button', 'tt-m07-link-btn', '+ Thêm đối tác');
      addPartnerBtn.type = 'button';
      addPartnerBtn.setAttribute('data-sfv-action', 'add-commit-partner');
      addPartnerBtn.addEventListener('click', () => openRecordCommitContributionModal(activeContract, { defaultTxKind: 'CONTRIBUTE' }));
      pHead.appendChild(addPartnerBtn);
    }
    screen.appendChild(pHead);

    const pList = el(doc, 'div', 'tt-m07-card-list');
    pList.setAttribute('data-commit-parties-list', 'true');
    if (!visibleParties.length) {
      pList.appendChild(el(doc, 'div', 'tt-m07-card tt-ol-meta-hint', 'Chưa có bên góp cọc nào cho hợp đồng này.'));
    } else {
      for (const p of visibleParties) {
        const card = el(doc, 'div', 'tt-m07-card');
        card.setAttribute('data-commit-party-card', p.name);
        const cHead = el(doc, 'div', 'tt-m07-card-head');
        cHead.appendChild(el(doc, 'div', 'tt-m07-card-title', p.name));
        if (canMutateFundFinance) {
          const detLink = el(doc, 'button', 'tt-m07-link-btn', 'Chi tiết ›');
          detLink.type = 'button';
          detLink.addEventListener('click', () => openRecordCommitContributionModal(activeContract, { defaultTxKind: 'CONTRIBUTE', defaultPartnerName: p.name }));
          cHead.appendChild(detLink);
        }
        card.appendChild(cHead);

        const g3 = el(doc, 'div', 'tt-m07-metrics-3');
        const mkC = (k, v, cls = '') => {
          const cell = el(doc, 'div', 'tt-m07-metric-cell');
          cell.append(el(doc, 'div', 'tt-m07-metric-k', k), el(doc, 'div', `tt-m07-metric-v${cls ? ` ${cls}` : ''}`, v));
          return cell;
        };
        g3.append(
          mkC('Phải góp', formatFundVnd(p.requiredVnd)),
          mkC('Đã góp', formatFundVnd(p.paidVnd), 'is-green'),
          mkC('Còn thiếu', formatFundVnd(p.missingVnd))
        );
        card.appendChild(g3);

        const foot = el(doc, 'div', 'tt-m07-card-foot');
        foot.appendChild(el(doc, 'span', '', `Đã hoàn: ${formatFundVnd(p.refundedVnd)}`));
        const holdSpan = el(doc, 'span', 'tt-m07-metric-v is-green', `Còn giữ: ${formatFundVnd(p.holdingVnd)}`);
        foot.appendChild(holdSpan);
        card.appendChild(foot);
        pList.appendChild(card);
      }
    }
    screen.appendChild(pList);

    // History Section: Lịch sử góp / hoàn cọc
    const hHead = el(doc, 'div', 'tt-m07-sec-head');
    hHead.appendChild(el(doc, 'h3', 'tt-m07-sec-title', 'Lịch sử góp / hoàn cọc'));
    hHead.appendChild(el(doc, 'span', 'tt-m07-sec-count', '2027'));
    screen.appendChild(hHead);

    const rawHist = Array.isArray(activeContract?.contributions)
      ? activeContract.contributions
      : (Array.isArray(activeContract?.history) ? activeContract.history : []);
    const hList = el(doc, 'div', 'tt-m07-card-list');
    hList.setAttribute('data-commit-history-list', 'true');
    if (!rawHist.length) {
      hList.appendChild(el(doc, 'div', 'tt-m07-card tt-ol-meta-hint', 'Chưa có lịch sử góp / hoàn cọc được ghi nhận.'));
    } else {
      for (const h of rawHist) {
        const card = el(doc, 'div', 'tt-m07-card');
        const top = el(doc, 'div', 'tt-m07-card-head');
        top.style.marginBottom = '0';
        const left = el(doc, 'div');
        const kindLabel = translateCommitTxKindVi(h.txKind || h.settlementType || 'CONTRIBUTE');
        left.appendChild(el(doc, 'div', 'tt-m07-card-title', `${h.partnerName || 'Times Travel'} · ${kindLabel}`));
        const dayStr = formatAgKkShortDayMonth(h.txDate || h.createdAt || '');
        const modeStr = translateCommitModeVi(h.mode || h.contributionMode || 'VIA_COMPANY_BANK');
        left.appendChild(el(doc, 'div', 'tt-m07-page-sub', [dayStr, modeStr].filter(Boolean).join(' · ')));

        const isOut = ['PARTIAL_REFUND', 'REFUND', 'FULL_REFUND', 'NON_REFUNDABLE_FORFEITED'].includes(String(h.txKind || h.settlementType || '').toUpperCase());
        const signed = isOut ? -Math.abs(Number(h.amountVnd) || 0) : Math.abs(Number(h.amountVnd) || 0);
        const right = el(doc, 'div');
        right.style.textAlign = 'right';
        right.appendChild(el(doc, 'div', `tt-m07-metric-v ${signed < 0 ? 'is-red' : 'is-green'}`, formatAgKkSignedVndUi(h.amountVnd, signed)));
        if (h.proofUrl || h.evidenceRef) {
          const proofTxt = el(doc, 'div', 'tt-m07-link-btn', 'Chứng từ ›');
          right.appendChild(proofTxt);
        }
        top.append(left, right);
        card.appendChild(top);
        hList.appendChild(card);
      }
    }
    screen.appendChild(hList);

    hostWrap.appendChild(screen);
  }

  function renderFundVoucherPanel() {
    fundVoucherSlot.innerHTML = '';
    if (state.mode !== 'fund_voucher') {
      fundVoucherSlot.hidden = true;
      return;
    }
    fundVoucherSlot.hidden = false;

    const activeSubTab = canViewFundFinance ? state.fundVoucherTab : 'voucher';
    fundVoucherSlot.setAttribute('data-active-fund-voucher-tab', activeSubTab);
    if (!canViewFundFinance) {
      fundVoucherSlot.setAttribute('data-sales-safe-voucher-mode', 'true');
    } else {
      fundVoucherSlot.removeAttribute('data-sales-safe-voucher-mode');
    }

    const panel = el(doc, 'div', 'tt-c27-panel tt-m07-shell');

    // Dedicated Detail Sub-Screens inside Quỹ tiền (AG/KK, Tingee, Commit Deposit M07-07)
    if (activeSubTab === 'money_fund' && canViewFundFinance && state.moneyFundSubView === 'agkk') {
      const moneyWrap = el(doc, 'div', 'tt-sfv-money-wrap');
      moneyWrap.setAttribute('data-sfv-panel', 'money_fund');
      renderAgKkFundScreen(moneyWrap);
      panel.appendChild(moneyWrap);
      fundVoucherSlot.appendChild(panel);
      return;
    }
    if (activeSubTab === 'money_fund' && canViewFundFinance && state.moneyFundSubView === 'tingee') {
      const moneyWrap = el(doc, 'div', 'tt-sfv-money-wrap');
      moneyWrap.setAttribute('data-sfv-panel', 'money_fund');
      renderTingeeFundScreen(moneyWrap);
      panel.appendChild(moneyWrap);
      fundVoucherSlot.appendChild(panel);
      return;
    }
    if (activeSubTab === 'money_fund' && canViewFundFinance && state.moneyFundSubView === 'commit_detail') {
      const moneyWrap = el(doc, 'div', 'tt-sfv-money-wrap');
      moneyWrap.setAttribute('data-sfv-panel', 'money_fund');
      renderCommitDepositDetailScreen(moneyWrap);
      panel.appendChild(moneyWrap);
      fundVoucherSlot.appendChild(panel);
      return;
    }

    // Header Row (M07-04: Quỹ tiền NCC | M07-08: Kho voucher NCC)
    const headRow = el(doc, 'div', 'tt-m07-header-row');
    const titleText = activeSubTab === 'voucher' ? 'Kho voucher NCC' : 'Quỹ tiền NCC';
    headRow.appendChild(el(doc, 'h2', 'tt-m07-page-title', titleText));

    const refreshBtn = el(doc, 'button', 'tt-m07-icon-btn');
    refreshBtn.type = 'button';
    refreshBtn.disabled = sfvState.loading;
    refreshBtn.setAttribute('aria-label', 'Làm mới dữ liệu');
    refreshBtn.setAttribute('title', sfvState.loading ? 'Đang tải...' : 'Làm mới');
    refreshBtn.appendChild(makeAgKkInlineSvg('refresh'));
    refreshBtn.addEventListener('click', () => loadFundVoucherData());
    headRow.appendChild(refreshBtn);
    panel.appendChild(headRow);

    // 2 Sub-tabs in Segmented Pill Bar: Quỹ tiền | Voucher (Sales strictly sees Voucher only)
    if (canViewFundFinance) {
      const subTabRow = el(doc, 'div', 'tt-m07-seg');
      subTabRow.setAttribute('role', 'tablist');

      const moneyTabBtn = el(
        doc,
        'button',
        `tt-m07-seg-btn${activeSubTab === 'money_fund' ? ' is-active' : ''}`,
        'Quỹ tiền'
      );
      moneyTabBtn.type = 'button';
      moneyTabBtn.setAttribute('role', 'tab');
      moneyTabBtn.setAttribute('data-fund-voucher-tab', 'money_fund');
      moneyTabBtn.setAttribute('aria-selected', activeSubTab === 'money_fund' ? 'true' : 'false');
      moneyTabBtn.addEventListener('click', () => {
        state.fundVoucherTab = 'money_fund';
        state.moneyFundSubView = 'overview';
        renderFundVoucherPanel();
      });

      const voucherTabBtn = el(
        doc,
        'button',
        `tt-m07-seg-btn${activeSubTab === 'voucher' ? ' is-active' : ''}`,
        'Voucher'
      );
      voucherTabBtn.type = 'button';
      voucherTabBtn.setAttribute('role', 'tab');
      voucherTabBtn.setAttribute('data-fund-voucher-tab', 'voucher');
      voucherTabBtn.setAttribute('aria-selected', activeSubTab === 'voucher' ? 'true' : 'false');
      voucherTabBtn.addEventListener('click', () => {
        state.fundVoucherTab = 'voucher';
        renderFundVoucherPanel();
      });

      subTabRow.append(moneyTabBtn, voucherTabBtn);
      panel.appendChild(subTabRow);
    }

    if (sfvState.error) {
      panel.appendChild(el(doc, 'div', 'tt-m07-card is-error', sfvState.error));
    }

    // ================= SUB-TAB 1: QUỸ TIỀN OVERVIEW (M07-04 — STRICTLY FINANCE/ADMIN/FOUNDER ONLY) =================
    if (activeSubTab === 'money_fund' && canViewFundFinance) {
      const moneyWrap = el(doc, 'div', 'tt-sfv-money-wrap tt-m07-shell');
      moneyWrap.setAttribute('data-sfv-panel', 'money_fund');

      const allFunds = Array.isArray(sfvState.funds) ? sfvState.funds : [];
      const prepaidFunds = allFunds.filter((f) => f && String(f.fundType || '').toUpperCase() !== 'COMMIT_POOL');
      const fundsWithBalance = prepaidFunds.filter((f) => {
        const val = f.balanceVnd ?? f.closingBalanceVnd ?? f.balance;
        return val !== null && val !== undefined && val !== '' && Number.isFinite(Number(val));
      });
      const prepayRemainingTotal = fundsWithBalance.length > 0
        ? fundsWithBalance.reduce((acc, f) => acc + Number(f.balanceVnd ?? f.closingBalanceVnd ?? f.balance ?? 0), 0)
        : null;

      const commitContracts = Array.isArray(sfvState.commitContracts) ? sfvState.commitContracts : [];
      const commitHoldingTotal = commitContracts.length > 0
        ? commitContracts.reduce((acc, ct) => {
          const explicit = ct.holdingVnd ?? ct.depositedVnd ?? ct.totalDepositedVnd;
          if (explicit !== null && explicit !== undefined && Number.isFinite(Number(explicit))) {
            return acc + Number(explicit);
          }
          const via = Number(ct.companyCashflowTotalVnd ?? ct.viaCompanyBankVnd ?? 0);
          const dir = Number(ct.directToSupplierTotalVnd ?? ct.directToSupplierVnd ?? 0);
          const sum = via + dir;
          return acc + (sum > 0 ? sum : Number(ct.totalCommitVnd ?? ct.targetVnd ?? 0));
        }, 0)
        : null;

      // 2-Box Compact Summary Card (M07-04): Quỹ trả trước còn lại | Cọc hợp đồng đang giữ
      const ovCard = el(doc, 'div', 'tt-m07-card');
      ovCard.setAttribute('data-m07-fund-summary', 'true');
      const ovSplit = el(doc, 'div', 'tt-m07-split-2');

      const cellPrepay = el(doc, 'div', 'tt-m07-split-cell');
      cellPrepay.appendChild(el(doc, 'div', 'tt-m07-kpi-lbl', 'Quỹ trả trước còn lại'));
      const prepayVal = el(doc, 'div', 'tt-m07-kpi-hero', formatNullableFundVnd(prepayRemainingTotal));
      prepayVal.setAttribute('data-m07-kpi', 'prepay_remaining');
      cellPrepay.appendChild(prepayVal);

      const cellCommit = el(doc, 'div', 'tt-m07-split-cell');
      cellCommit.appendChild(el(doc, 'div', 'tt-m07-kpi-lbl', 'Cọc hợp đồng đang giữ'));
      const commitVal = el(doc, 'div', 'tt-m07-kpi-hero', formatNullableFundVnd(commitHoldingTotal));
      commitVal.setAttribute('data-m07-kpi', 'commit_deposit_holding');
      cellCommit.appendChild(commitVal);

      ovSplit.append(cellPrepay, cellCommit);
      ovCard.appendChild(ovSplit);
      moneyWrap.appendChild(ovCard);

      // Primary 2 Action Buttons: + Nạp quỹ | Phân bổ (hidden for KTTT read-only!)
      if (canMutateFundFinance) {
        const act2 = el(doc, 'div', 'tt-m07-actions-2');
        const topupBtn = el(doc, 'button', 'tt-m07-btn is-primary', '+ Nạp quỹ');
        topupBtn.type = 'button';
        topupBtn.setAttribute('data-sfv-action', 'open-topup');
        topupBtn.addEventListener('click', () => openTopupSupplierFundModal());

        const allocBtn = el(doc, 'button', 'tt-m07-btn', 'Phân bổ');
        allocBtn.type = 'button';
        allocBtn.setAttribute('data-sfv-action', 'open-allocate');
        allocBtn.addEventListener('click', () => openAllocateSupplierFundModal());

        act2.append(topupBtn, allocBtn);
        moneyWrap.appendChild(act2);
      }

      // Search + Bộ lọc Row (M07-04)
      const searchRow = el(doc, 'div', 'tt-m07-search-row');
      const sWrap = el(doc, 'div', 'tt-m07-search-wrap');
      const sIcon = el(doc, 'span', 'tt-m07-search-icon');
      sIcon.appendChild(makeAgKkInlineSvg('search'));
      const qInp = doc.createElement('input');
      qInp.type = 'search';
      qInp.className = 'tt-m07-search-input';
      qInp.placeholder = 'Tìm tên hoặc mã NCC';
      qInp.value = state.sfvQuery;
      qInp.setAttribute('data-sfv-filter', 'query');
      qInp.addEventListener('input', () => {
        state.sfvQuery = qInp.value;
        renderFundVoucherPanel();
      });
      sWrap.append(sIcon, qInp);

      const filterToggleBtn = el(doc, 'button', 'tt-m07-btn is-sm', 'Bộ lọc');
      filterToggleBtn.type = 'button';
      filterToggleBtn.setAttribute('data-sfv-action', 'toggle-filter');
      filterToggleBtn.addEventListener('click', () => {
        state.sfvFilterOpen = !state.sfvFilterOpen;
        renderFundVoucherPanel();
      });
      searchRow.append(sWrap, filterToggleBtn);
      moneyWrap.appendChild(searchRow);

      if (state.sfvFilterOpen) {
        const fPanel = el(doc, 'div', 'tt-m07-filter-bar');
        const statusSel = doc.createElement('select');
        statusSel.className = 'tt-m07-select-inline';
        statusSel.setAttribute('data-sfv-filter', 'status');
        [
          { v: 'all', l: 'Tất cả trạng thái STK' },
          { v: 'VERIFIED', l: 'Đã xác minh STK' },
          { v: 'PENDING_ACCOUNTANT_VERIFY', l: 'Chờ xác minh STK' }
        ].forEach((opt) => {
          const o = doc.createElement('option');
          o.value = opt.v;
          o.textContent = opt.l;
          if (state.sfvStatus === opt.v) o.selected = true;
          statusSel.appendChild(o);
        });
        statusSel.addEventListener('change', () => {
          state.sfvStatus = statusSel.value;
          renderFundVoucherPanel();
        });
        fPanel.appendChild(statusSel);
        moneyWrap.appendChild(fPanel);
      }

      // Build 3 Core Fund/Top-up Objects: AG · Thế Giới Vé Rẻ, KK · KKday Việt Nam, Tingee · Thanh toán QR & Top-up
      const qFold = normalizeFold(state.sfvQuery);
      const findFundByCode = (code) => prepaidFunds.find(
        (f) => String(f.supplierCode || f.code || '').trim().toUpperCase() === code
      ) || null;
      const findProfileByCode = (code) => (sfvState.unverifiedProfiles || []).find(
        (p) => String(p.code || p.supplierCode || '').trim().toUpperCase() === code
      ) || SUPPLIER_FUND_DEFAULT_UNVERIFIED_PROFILES.find((p) => p.code === code) || { code, supplierCode: code, supplierName: code };

      const agFund = findFundByCode('AG');
      const kkFund = findFundByCode('KK');
      const agProf = findProfileByCode('AG');
      const kkProf = findProfileByCode('KK');

      const extraPrepaidFunds = prepaidFunds.filter((f) => {
        const c = String(f.supplierCode || f.code || '').trim().toUpperCase();
        return c && c !== 'AG' && c !== 'KK' && c !== 'TINGEE';
      });

      const matchQuery = (hay) => (!qFold || normalizeFold(hay).includes(qFold));
      const matchBankStatus = (isVerified) => {
        if (state.sfvStatus === 'all') return true;
        return state.sfvStatus === 'VERIFIED' ? isVerified : !isVerified;
      };

      const coreAgKkCards = [
        { code: 'AG', name: agProf.supplierName || 'Thế Giới Vé Rẻ', sheetTab: agProf.sheetTab || 'ĐỐI SOÁT AG', fund: agFund, prof: agProf },
        { code: 'KK', name: kkProf.supplierName || 'KKday Việt Nam', sheetTab: kkProf.sheetTab || 'ĐỐI SOÁT KK', fund: kkFund, prof: kkProf }
      ].filter((item) => {
        const isVer = String(item.fund?.bankAccountVerificationStatus || item.prof?.bankAccountVerificationStatus || '').toUpperCase() === 'VERIFIED'
          && Boolean(item.fund?.bankAccountNumber || item.prof?.bankAccountNumber || item.fund?.bankAccountVerificationStatus === 'VERIFIED');
        return matchQuery(`${item.code} ${item.name} ${item.sheetTab}`) && matchBankStatus(isVer);
      });

      const showTingeeCard = matchQuery('Tingee TG Thanh toán QR Top-up');
      const filteredExtraFunds = extraPrepaidFunds.filter((f) => {
        const isVer = String(f.bankAccountVerificationStatus || 'VERIFIED').toUpperCase() === 'VERIFIED';
        return matchQuery(`${f.supplierCode || ''} ${f.supplierName || ''} ${f.fundId || ''}`) && matchBankStatus(isVer);
      });

      const visibleObjectsCount = coreAgKkCards.length + (showTingeeCard ? 1 : 0) + filteredExtraFunds.length;
      const listHead = el(doc, 'div', 'tt-m07-sec-head');
      listHead.appendChild(el(doc, 'h3', 'tt-m07-sec-title', 'Quỹ tiền NCC'));
      listHead.appendChild(el(doc, 'span', 'tt-m07-sec-count', `${visibleObjectsCount} nhà cung cấp`));
      moneyWrap.appendChild(listHead);

      // Wrapper carrying data-sfv-unverified-profiles="true" (clean Vietnamese, zero tech jargon)
      const fundCardsWrap = el(doc, 'div', 'tt-m07-card-list');
      fundCardsWrap.setAttribute('data-sfv-unverified-profiles', 'true');

      const hasUnverifiedAgKk = [agProf, kkProf].some((p) => (
        String(p?.bankAccountVerificationStatus || '').toUpperCase() !== 'VERIFIED' || !p?.bankAccountNumber
      ));
      if (hasUnverifiedAgKk) {
        const notice = el(
          doc,
          'div',
          'tt-m07-card is-amber',
          'Lưu ý đối soát STK: Tên thụ hưởng trùng chỉ gợi ý — không tự nạp quỹ. Kế toán xác minh STK chính thức cho từng nhà cung cấp trước khi nạp quỹ.'
        );
        notice.setAttribute('data-unverified-bank-warning', 'true');
        notice.style.fontSize = '12.5px';
        notice.style.padding = '9px 12px';
        fundCardsWrap.appendChild(notice);
      }

      // Render AG & KK 6-metric cards (M07-04)
      for (const item of coreAgKkCards) {
        const f = item.fund || {};
        const p = item.prof || {};
        const isVer = String(f.bankAccountVerificationStatus || p.bankAccountVerificationStatus || '').toUpperCase() === 'VERIFIED'
          && Boolean(f.bankAccountNumber || p.bankAccountNumber || f.bankAccountVerificationStatus === 'VERIFIED');

        const card = el(doc, 'div', 'tt-m07-card');
        card.setAttribute('data-m07-fund-card', item.code);
        card.setAttribute('data-unverified-profile', item.code);
        if (f.fundAccountId || f.fundId) {
          card.setAttribute('data-sfv-fund-row', String(f.fundAccountId || f.fundId));
        }

        const cHead = el(doc, 'div', 'tt-m07-card-head');
        const tWrap = el(doc, 'div', 'tt-m07-card-title-wrap');
        tWrap.append(
          el(doc, 'span', 'tt-m07-code-pill', item.code),
          el(doc, 'span', 'tt-m07-card-title', item.name)
        );
        const stPill = el(
          doc,
          'span',
          `tt-m07-status-pill ${isVer ? 'is-green' : 'is-amber'}`,
          isVer ? 'Đã xác minh' : 'Chờ xác minh STK'
        );
        cHead.append(tWrap, stPill);
        card.appendChild(cHead);

        const g6 = el(doc, 'div', 'tt-m07-metrics-3');
        const mkM = (k, val, cls = '') => {
          const c = el(doc, 'div', 'tt-m07-metric-cell');
          c.append(el(doc, 'div', 'tt-m07-metric-k', k), el(doc, 'div', `tt-m07-metric-v${cls ? ` ${cls}` : ''}`, formatNullableFundVnd(val)));
          return c;
        };
        g6.append(
          mkM('Đầu kỳ', f.openingBalanceVnd ?? f.openingVnd ?? null),
          mkM('Nạp quỹ', f.topupVnd ?? null),
          mkM('Đã phân bổ', f.allocatedVnd ?? null),
          mkM('Hoàn phân bổ', f.refundAllocationVnd ?? null),
          mkM('NCC hoàn tiền', f.supplierRefundVnd ?? null),
          mkM('Còn lại', f.balanceVnd ?? f.closingBalanceVnd ?? f.balance ?? null, 'is-green')
        );
        card.appendChild(g6);

        const cFoot = el(doc, 'div', 'tt-m07-card-foot');
        cFoot.appendChild(el(doc, 'span', '', `${item.sheetTab} · Sổ quỹ, giao dịch & chứng từ`));
        const footActs = el(doc, 'div');
        footActs.style.display = 'inline-flex';
        footActs.style.alignItems = 'center';
        footActs.style.gap = '10px';
        if (canMutateFundFinance) {
          const verBtn = el(doc, 'button', 'tt-m07-btn is-sm', isVer ? 'Cập nhật STK' : 'Xác minh STK');
          verBtn.type = 'button';
          verBtn.setAttribute('data-sfv-action', 'verify-bank');
          verBtn.setAttribute('data-profile-code', item.code);
          verBtn.addEventListener('click', () => openVerifySupplierBankModal(p));
          footActs.appendChild(verBtn);
        }
        const detailBtn = el(doc, 'button', 'tt-m07-link-btn', 'Chi tiết ›');
        detailBtn.type = 'button';
        detailBtn.setAttribute('data-m07-open-fund', item.code);
        detailBtn.setAttribute('data-agkk-open-supplier', item.code);
        detailBtn.addEventListener('click', () => {
          state.moneyFundSubView = 'agkk';
          state.agkkSupplier = item.code === 'KK' ? 'KK' : 'AG';
          renderFundVoucherPanel();
          loadAgKkFundLedger({ force: true });
        });
        footActs.appendChild(detailBtn);
        cFoot.appendChild(footActs);
        card.appendChild(cFoot);
        fundCardsWrap.appendChild(card);
      }

      // 3rd Core Object: Tingee · Thanh toán QR & Top-up
      if (showTingeeCard) {
        const tCard = el(doc, 'div', 'tt-m07-card');
        tCard.setAttribute('data-m07-fund-card', 'TINGEE');
        const tHead = el(doc, 'div', 'tt-m07-card-head');
        const tw = el(doc, 'div', 'tt-m07-card-title-wrap');
        tw.append(
          el(doc, 'span', 'tt-m07-code-pill', 'TG'),
          el(doc, 'span', 'tt-m07-card-title', 'Tingee · Thanh toán QR & Top-up')
        );
        tHead.append(tw, el(doc, 'span', 'tt-m07-status-pill is-green', 'Thu QR & Top-up'));
        tCard.appendChild(tHead);

        const tGrid = el(doc, 'div', 'tt-m07-metrics-4');
        const fmtL = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? `${Math.round(Number(v))} lượt` : '—');
        const mkTm = (k, v, cls = '') => {
          const c = el(doc, 'div', 'tt-m07-metric-cell');
          c.append(el(doc, 'div', 'tt-m07-metric-k', k), el(doc, 'div', `tt-m07-metric-v${cls ? ` ${cls}` : ''}`, v));
          return c;
        };
        tGrid.append(
          mkTm('Tiền chi đã đối soát', formatNullableFundVnd(tingeeState.summary.reconciledPaidVnd), 'is-green'),
          mkTm('Tổng lượt cấp', fmtL(tingeeState.summary.totalGrantedCount)),
          mkTm('Đã dùng', fmtL(tingeeState.summary.usedCount)),
          mkTm('Còn hiệu lực', fmtL(tingeeState.summary.activeRemainingCount), 'is-green')
        );
        tCard.appendChild(tGrid);

        const tFoot = el(doc, 'div', 'tt-m07-card-foot');
        tFoot.appendChild(el(doc, 'span', '', 'Cổng thu QR tự động & sổ lượt Top-up'));
        const tDetBtn = el(doc, 'button', 'tt-m07-link-btn', 'Chi tiết ›');
        tDetBtn.type = 'button';
        tDetBtn.setAttribute('data-m07-open-fund', 'TINGEE');
        tDetBtn.addEventListener('click', () => {
          state.moneyFundSubView = 'tingee';
          renderFundVoucherPanel();
          if (!tingeeState.loadedOnce && !tingeeState.loading) {
            loadTingeeTopupLedger();
          }
        });
        tFoot.appendChild(tDetBtn);
        tCard.appendChild(tFoot);
        fundCardsWrap.appendChild(tCard);
      }

      // Any additional custom prepaid supplier fund accounts (clean Vietnamese card, ZERO 'PREPAY')
      for (const f of filteredExtraFunds) {
        const isPendingBank = String(f.bankAccountVerificationStatus || '').toUpperCase() === 'PENDING_ACCOUNTANT_VERIFY';
        const card = el(doc, 'div', 'tt-m07-card');
        card.setAttribute('data-sfv-fund-row', String(f.fundAccountId || f.fundId || f.supplierCode || ''));

        const cHead = el(doc, 'div', 'tt-m07-card-head');
        const tw = el(doc, 'div', 'tt-m07-card-title-wrap');
        tw.append(
          el(doc, 'span', 'tt-m07-code-pill', String(f.supplierCode || f.code || 'NCC')),
          el(doc, 'span', 'tt-m07-card-title', String(f.supplierName || f.name || 'Quỹ nhà cung cấp'))
        );
        cHead.append(
          tw,
          el(doc, 'span', `tt-m07-status-pill ${isPendingBank ? 'is-amber' : 'is-green'}`, isPendingBank ? 'Chờ xác minh STK' : 'Đã xác minh')
        );
        card.appendChild(cHead);

        const g3 = el(doc, 'div', 'tt-m07-metrics-3');
        const mkE = (k, v, cls = '') => {
          const c = el(doc, 'div', 'tt-m07-metric-cell');
          c.append(el(doc, 'div', 'tt-m07-metric-k', k), el(doc, 'div', `tt-m07-metric-v${cls ? ` ${cls}` : ''}`, v));
          return c;
        };
        g3.append(
          mkE('Quỹ trả trước', 'Đang hoạt động'),
          mkE('Đã phân bổ', formatNullableFundVnd(f.allocatedVnd ?? null)),
          mkE('Còn lại', formatNullableFundVnd(f.balanceVnd ?? f.balance ?? null), 'is-green')
        );
        card.appendChild(g3);

        if (canMutateFundFinance) {
          const foot = el(doc, 'div', 'tt-m07-card-foot');
          foot.appendChild(el(doc, 'span', '', 'Quỹ trả trước nhà cung cấp'));
          const btns = el(doc, 'div');
          btns.style.display = 'inline-flex';
          btns.style.gap = '6px';
          const bTop = el(doc, 'button', 'tt-m07-btn is-sm', 'Nạp quỹ');
          bTop.type = 'button';
          bTop.addEventListener('click', () => openTopupSupplierFundModal(f));
          const bAlloc = el(doc, 'button', 'tt-m07-btn is-sm', 'Phân bổ');
          bAlloc.type = 'button';
          bAlloc.addEventListener('click', () => openAllocateSupplierFundModal(f));
          btns.append(bTop, bAlloc);
          foot.appendChild(btns);
          card.appendChild(foot);
        }
        fundCardsWrap.appendChild(card);
      }

      moneyWrap.appendChild(fundCardsWrap);

      // Section: Cọc hợp đồng Commit (bottom of Quỹ tiền tab, matching M07-04!)
      const commitSection = el(doc, 'div', 'tt-m07-card-list');
      commitSection.setAttribute('data-sfv-commit-pool', 'true');

      const cHead = el(doc, 'div', 'tt-m07-sec-head');
      cHead.appendChild(el(doc, 'h3', 'tt-m07-sec-title', 'Cọc hợp đồng Commit'));
      const cHeadActs = el(doc, 'div');
      cHeadActs.style.display = 'inline-flex';
      cHeadActs.style.alignItems = 'center';
      cHeadActs.style.gap = '10px';
      if (canCreateCommitContract) {
        const createHdBtn = el(doc, 'button', 'tt-m07-link-btn', '+ Tạo hợp đồng');
        createHdBtn.type = 'button';
        createHdBtn.setAttribute('data-sfv-action', 'save-commit-contract');
        createHdBtn.addEventListener('click', () => openSaveCommitContractModal(null));
        cHeadActs.appendChild(createHdBtn);
      }
      if (canMutateFundFinance) {
        const recCBtn = el(doc, 'button', 'tt-m07-btn is-sm', 'Ghi nhận cọc');
        recCBtn.type = 'button';
        recCBtn.setAttribute('data-sfv-action', 'record-commit-contribution');
        recCBtn.addEventListener('click', () => openRecordCommitContributionModal(commitContracts[0] || null));
        cHeadActs.appendChild(recCBtn);
      }
      cHead.appendChild(cHeadActs);
      commitSection.appendChild(cHead);

      if (!commitContracts.length) {
        const emptyC = el(doc, 'div', 'tt-m07-card');
        const emptyRow = el(doc, 'div', 'tt-m07-card-head');
        emptyRow.style.marginBottom = '0';
        emptyRow.appendChild(el(doc, 'span', 'tt-ol-meta-hint', 'Chưa có hợp đồng Cọc Commit nào.'));
        const openEmptyDet = el(doc, 'button', 'tt-m07-btn is-sm', 'Chi tiết');
        openEmptyDet.type = 'button';
        openEmptyDet.setAttribute('data-m07-open-commit-contract', 'empty');
        openEmptyDet.addEventListener('click', () => {
          state.moneyFundSubView = 'commit_detail';
          renderFundVoucherPanel();
        });
        emptyRow.appendChild(openEmptyDet);
        emptyC.appendChild(emptyRow);
        commitSection.appendChild(emptyC);
      } else {
        for (const ct of commitContracts) {
          const cid = String(ct.contractId || ct.contractCode || '');
          const via = Number(ct.companyCashflowTotalVnd ?? ct.viaCompanyBankVnd ?? 0);
          const dir = Number(ct.directToSupplierTotalVnd ?? ct.directToSupplierVnd ?? 0);
          const target = Number(ct.totalCommitVnd ?? ct.targetVnd ?? ct.totalTargetVnd ?? 0);
          const paid = Number(ct.totalDepositedVnd ?? ct.paidToSupplierVnd ?? (via + dir));
          const displayAmt = paid > 0 ? paid : target;
          const stMeta = translateCommitDepositStatusVi(ct.settlementOutcome || ct.status, { targetVnd: target, paidVnd: paid });

          const card = el(doc, 'div', 'tt-m07-card');
          card.setAttribute('data-commit-contract-row', cid);

          const top = el(doc, 'div', 'tt-m07-card-head');
          top.style.marginBottom = '8px';
          const titleStr = `${ct.supplierName || ct.supplierCode || 'Nhà cung cấp'} · ${ct.contractName || ct.title || cid || 'HĐ 2027'}`;
          top.appendChild(el(doc, 'div', 'tt-m07-card-title', titleStr));
          top.appendChild(el(doc, 'span', `tt-m07-status-pill is-${stMeta.tone}`, stMeta.label));
          card.appendChild(top);

          const bot = el(doc, 'div', 'tt-m07-header-row');
          const amtWrap = el(doc, 'div');
          const primaryAmt = target > 0 ? target : displayAmt;
          amtWrap.appendChild(el(doc, 'div', 'tt-m07-kpi-hero', formatFundVnd(primaryAmt)));
          if (via > 0 || dir > 0) {
            const subParts = [];
            if (via > 0) subParts.push(`Qua TK công ty: ${formatFundVnd(via)}`);
            if (dir > 0) subParts.push(`Chuyển thẳng NCC: ${formatFundVnd(dir)}`);
            amtWrap.appendChild(el(doc, 'div', 'tt-m07-page-sub', subParts.join(' · ')));
          }
          bot.appendChild(amtWrap);
          const detBtn = el(doc, 'button', 'tt-m07-btn is-sm', 'Chi tiết');
          detBtn.type = 'button';
          detBtn.setAttribute('data-m07-open-commit-contract', cid);
          detBtn.addEventListener('click', () => {
            state.commitDepositContractId = cid;
            state.moneyFundSubView = 'commit_detail';
            renderFundVoucherPanel();
          });
          bot.appendChild(detBtn);
          card.appendChild(bot);
          commitSection.appendChild(card);
        }
      }
      moneyWrap.appendChild(commitSection);

      // Collapsible Footer Panel: Đồng bộ & lịch sử (collapsed by default, admin/accountant only)
      if (canMutateFundFinance || canCreateSupplier) {
        const syncDetails = doc.createElement('details');
        syncDetails.className = 'tt-m07-sync-details';
        syncDetails.setAttribute('data-m07-sync-panel', 'money_fund');
        if (sfvState.sheetSyncPreview) syncDetails.open = true;

        const syncSum = doc.createElement('summary');
        syncSum.className = 'tt-m07-sync-summary';
        syncSum.append(el(doc, 'span', '', 'Đồng bộ & lịch sử'), makeAgKkInlineSvg('chevron-right'));
        syncDetails.appendChild(syncSum);

        const syncBody = el(doc, 'div', 'tt-m07-sync-body');
        syncBody.appendChild(
          el(doc, 'div', 'tt-ol-meta-hint', 'Kiểm tra đối chiếu dữ liệu Quỹ tiền & Kho Voucher trên Google Sheet dùng chung (chế độ xem trước an toàn).')
        );
        const pvBtn = el(
          doc,
          'button',
          'tt-m07-btn is-sm',
          sfvState.sheetSyncLoading ? 'Đang xem trước...' : 'Xem trước đồng bộ Sheet dùng chung'
        );
        pvBtn.type = 'button';
        pvBtn.disabled = sfvState.sheetSyncLoading;
        pvBtn.setAttribute('data-sfv-action', 'preview-sheet-sync');
        pvBtn.addEventListener('click', async () => {
          if (!client || typeof client.previewSupplierFundSheetSync !== 'function') return;
          sfvState.sheetSyncLoading = true;
          renderFundVoucherPanel();
          try {
            const res = await client.previewSupplierFundSheetSync({});
            if (destroyed) return;
            sfvState.sheetSyncPreview = res || { ok: true };
            toast('Đã tải xem trước đồng bộ Sheet dùng chung.', 'success');
          } catch (err) {
            toast(err?.message || 'Xem trước đồng bộ thất bại.', 'error');
          } finally {
            sfvState.sheetSyncLoading = false;
            if (!destroyed) renderFundVoucherPanel();
          }
        });
        syncBody.appendChild(pvBtn);

        if (sfvState.sheetSyncPreview) {
          const pvBox = el(doc, 'div', 'tt-ol-note-box');
          pvBox.setAttribute('data-sfv-sheet-sync-preview', 'true');
          const tabs = sfvState.sheetSyncPreview.sharedTabs || sfvState.sheetSyncPreview.tabs || sfvState.sheetSyncPreview.sheetTabs || ['KHO VOUCHER NCC', 'PHÂN BỔ QUỸ NCC'];
          const tabSummary = Array.isArray(tabs)
            ? tabs.map((t) => (typeof t === 'string' ? t : `${t.tabName || t.sheetTab || t.name}: ${Number(t.rowCount ?? t.rows ?? 0)} dòng`)).join(' · ')
            : 'KHO VOUCHER NCC · PHÂN BỔ QUỸ NCC';
          pvBox.textContent = `Xem trước đồng bộ 2 tab dùng chung (chưa ghi Sheet): ${tabSummary}`;
          syncBody.appendChild(pvBox);
        }

        syncDetails.appendChild(syncBody);
        moneyWrap.appendChild(syncDetails);
      }

      panel.appendChild(moneyWrap);
    }

    // ================= SUB-TAB 2: KHO VOUCHER NCC (M07-08 — FULL FINANCE vs SALES SAFE MODE) =================
    if (activeSubTab === 'voucher') {
      const voucherWrap = el(doc, 'div', 'tt-sfv-voucher-wrap tt-m07-shell');
      voucherWrap.setAttribute('data-sfv-panel', 'voucher');

      const allVouchers = Array.isArray(sfvState.vouchers) ? sfvState.vouchers : [];

      if (!canViewFundFinance) {
        const safeNote = el(
          doc,
          'div',
          'tt-m07-card is-amber',
          'Chế độ Sales chọn mã an toàn: Chỉ hiển thị mã Còn dùng và mã chính bạn đang giữ theo định dạng "Mã (Tên NCC)".'
        );
        safeNote.setAttribute('data-sales-safe-banner', 'true');
        safeNote.style.fontSize = '12.5px';
        voucherWrap.appendChild(safeNote);
      } else {
        // M07-08 3-Column Overview Card: Đã mua | Đã nhận | Còn dùng + subline Chờ cấp · Đang giữ · Đã dùng
        let countBought = allVouchers.length;
        let countReceived = 0;
        let countAvailable = 0;
        let countPendingIssue = 0;
        let countHeld = 0;
        let countUsed = 0;
        for (const v of allVouchers) {
          const st = String(v?.status || 'AVAILABLE').toUpperCase();
          if (st !== 'PENDING_DELIVERY' && st !== 'ORDERED') countReceived += 1;
          else countPendingIssue += 1;
          if (st === 'AVAILABLE') countAvailable += 1;
          else if (st === 'HELD_24H' || st === 'CANCELLED_PENDING_REFUND_REVIEW') countHeld += 1;
          else if (st === 'USED' || st === 'ISSUED') countUsed += 1;
        }

        const vSumCard = el(doc, 'div', 'tt-m07-card');
        vSumCard.setAttribute('data-m07-voucher-summary', 'true');
        const cols3 = el(doc, 'div', 'tt-m07-vch-summary-3');
        const mkVCol = (key, lbl, val, isGreen = false) => {
          const c = el(doc, 'div', 'tt-m07-vch-summary-col');
          c.appendChild(el(doc, 'div', 'tt-m07-kpi-lbl', lbl));
          const vEl = el(doc, 'div', `tt-m07-vch-summary-val${isGreen ? ' is-green' : ''}`, `${val} mã`);
          vEl.setAttribute('data-m07-voucher-kpi', key);
          c.appendChild(vEl);
          return c;
        };
        cols3.append(
          mkVCol('bought', 'Đã mua', countBought, false),
          mkVCol('received', 'Đã nhận', countReceived, false),
          mkVCol('available', 'Còn dùng', countAvailable, true)
        );
        vSumCard.appendChild(cols3);
        vSumCard.appendChild(el(doc, 'hr', 'tt-m07-divider'));
        const subLine = el(
          doc,
          'div',
          'tt-m07-vch-subline',
          `Chờ cấp ${countPendingIssue} · Đang giữ ${countHeld} · Đã dùng ${countUsed}`
        );
        subLine.setAttribute('data-m07-voucher-subline', 'true');
        vSumCard.appendChild(subLine);
        voucherWrap.appendChild(vSumCard);

        // Full-width primary button on mobile (compact on desktop): + Nhập kho voucher (Founder/KTTH BM only)
        if (canImportVoucherWarehouse) {
          const impBtn = el(doc, 'button', 'tt-m07-btn is-primary is-full is-full-mobile-compact-desktop', '+ Nhập kho voucher');
          impBtn.type = 'button';
          impBtn.setAttribute('data-sfv-action', 'import-vouchers');
          impBtn.addEventListener('click', () => openImportSupplierVouchersModal());
          voucherWrap.appendChild(impBtn);
        }
      }

      // Search + Bộ lọc Row (M07-08)
      const vSearchRow = el(doc, 'div', 'tt-m07-search-row');
      const vSWrap = el(doc, 'div', 'tt-m07-search-wrap');
      const vSIcon = el(doc, 'span', 'tt-m07-search-icon');
      vSIcon.appendChild(makeAgKkInlineSvg('search'));
      const vqInp = doc.createElement('input');
      vqInp.type = 'search';
      vqInp.className = 'tt-m07-search-input';
      vqInp.placeholder = 'Tìm NCC / mã voucher';
      vqInp.value = state.sfvVoucherQuery;
      vqInp.setAttribute('data-sfv-voucher-filter', 'query');
      vqInp.addEventListener('input', () => {
        state.sfvVoucherQuery = vqInp.value;
        renderFundVoucherPanel();
      });
      vSWrap.append(vSIcon, vqInp);

      const vFilterBtn = el(doc, 'button', 'tt-m07-btn is-sm', 'Bộ lọc');
      vFilterBtn.type = 'button';
      vFilterBtn.addEventListener('click', () => {
        state.sfvVoucherFilterOpen = !state.sfvVoucherFilterOpen;
        renderFundVoucherPanel();
      });
      vSearchRow.append(vSWrap, vFilterBtn);
      voucherWrap.appendChild(vSearchRow);

      // Hold order input (kept in DOM for quick hold / test wiring, compact when collapsed)
      const holdWrap = el(doc, 'div');
      holdWrap.style.display = state.sfvVoucherFilterOpen ? 'block' : 'none';
      const holdOrderInp = doc.createElement('input');
      holdOrderInp.type = 'text';
      holdOrderInp.className = 'tt-ol-input';
      holdOrderInp.placeholder = 'Mã đơn giữ chỗ (VD: TIMESBK0127)';
      holdOrderInp.value = state.sfvHoldOrderCode || '';
      holdOrderInp.setAttribute('data-sfv-voucher-hold-order', 'true');
      holdOrderInp.addEventListener('input', () => {
        state.sfvHoldOrderCode = holdOrderInp.value;
      });
      holdWrap.appendChild(holdOrderInp);
      voucherWrap.appendChild(holdWrap);

      // NCC + Status Dual Filter Bar (matching M07-08)
      const canSeeReviewQueue = canViewFundFinance || canReviewVoucherRefund;
      const supplierNames = Array.from(new Set(
        allVouchers.map((v) => String(v?.supplierName || v?.supplierTitle || v?.supplierCode || '').trim()).filter(Boolean)
      )).sort((a, b) => a.localeCompare(b, 'vi'));

      const dualFilterBar = el(doc, 'div', 'tt-m07-filter-bar');
      const supSel = doc.createElement('select');
      supSel.className = 'tt-m07-select-inline';
      supSel.setAttribute('data-sfv-voucher-filter', 'supplier');
      supSel.setAttribute('aria-label', 'Lọc theo nhà cung cấp');
      const allSupOpt = doc.createElement('option');
      allSupOpt.value = 'all';
      allSupOpt.textContent = 'Tất cả NCC';
      supSel.appendChild(allSupOpt);
      for (const sn of supplierNames) {
        const o = doc.createElement('option');
        o.value = sn;
        o.textContent = sn;
        if (state.sfvVoucherSupplier === sn) o.selected = true;
        supSel.appendChild(o);
      }
      supSel.addEventListener('change', () => {
        state.sfvVoucherSupplier = supSel.value;
        renderFundVoucherPanel();
      });
      dualFilterBar.appendChild(supSel);

      if (canSeeReviewQueue) {
        const vsSel = doc.createElement('select');
        vsSel.className = 'tt-m07-select-inline';
        vsSel.setAttribute('data-sfv-voucher-filter', 'status');
        vsSel.setAttribute('aria-label', 'Lọc trạng thái voucher');
        [
          { v: 'all', l: 'Tất cả trạng thái' },
          { v: 'AVAILABLE', l: 'Còn dùng' },
          { v: 'HELD_24H', l: 'Đang giữ / Sắp hết hạn' },
          { v: 'CANCELLED_PENDING_REFUND_REVIEW', l: 'Chờ kiểm tra hoàn kho' },
          { v: 'ISSUED', l: 'Đã cấp' },
          { v: 'USED', l: 'Đã dùng' }
        ].forEach((opt) => {
          const o = doc.createElement('option');
          o.value = opt.v;
          o.textContent = opt.l;
          if (state.sfvVoucherStatus === opt.v) o.selected = true;
          vsSel.appendChild(o);
        });
        vsSel.addEventListener('change', () => {
          state.sfvVoucherStatus = vsSel.value;
          renderFundVoucherPanel();
        });
        dualFilterBar.appendChild(vsSel);
      }
      voucherWrap.appendChild(dualFilterBar);

      const vqFold = normalizeFold(state.sfvVoucherQuery);
      const visibleVouchers = allVouchers.filter((v) => {
        if (!v) return false;
        const st = String(v.status || 'AVAILABLE').toUpperCase();
        if (!canSeeReviewQueue) {
          if (st === 'AVAILABLE') {
            // allowed
          } else if (st === 'HELD_24H') {
            const heldEmail = String(v.heldByEmail || v.heldBy || '').trim().toLowerCase();
            const isMine = v.heldByCurrentUser === true || v.heldByMe === true || !heldEmail || (actorEmailLower && heldEmail === actorEmailLower);
            if (!isMine) return false;
          } else {
            return false;
          }
        } else {
          if (!canViewFundFinance && st !== 'AVAILABLE' && st !== 'HELD_24H' && st !== 'CANCELLED_PENDING_REFUND_REVIEW') {
            return false;
          }
          if (state.sfvVoucherStatus !== 'all' && st !== state.sfvVoucherStatus) {
            return false;
          }
        }
        if (state.sfvVoucherSupplier !== 'all') {
          const vSupName = String(v.supplierName || v.supplierTitle || v.supplierCode || '').trim();
          if (vSupName !== state.sfvVoucherSupplier) return false;
        }
        if (vqFold) {
          const hay = normalizeFold(`${formatSupplierVoucherLabel(v)} ${v.supplierCode || ''} ${v.voucherKey || ''} ${v.batchCode || ''}`);
          if (!hay.includes(vqFold)) return false;
        }
        return true;
      });

      const vSecHead = el(doc, 'div', 'tt-m07-sec-head');
      vSecHead.appendChild(el(doc, 'h3', 'tt-m07-sec-title', 'Kho voucher'));
      const firstBatch = visibleVouchers.find((v) => v.batchCode || v.lotCode);
      vSecHead.appendChild(
        el(doc, 'span', 'tt-m07-sec-count', firstBatch ? `Lô ${firstBatch.batchCode || firstBatch.lotCode}` : `${visibleVouchers.length} mã`)
      );
      voucherWrap.appendChild(vSecHead);

      const vListWrap = el(doc, 'div', 'tt-m07-card-list');
      vListWrap.setAttribute('data-sfv-vouchers-table', canViewFundFinance ? 'full' : 'sales-safe');

      if (!visibleVouchers.length) {
        vListWrap.appendChild(el(doc, 'div', 'tt-m07-card tt-ol-meta-hint', 'Không có mã Voucher NCC nào phù hợp.'));
      } else {
        for (const v of visibleVouchers) {
          const vKey = String(v.voucherKey || v.key || v.id || '');
          const stMeta = getSupplierVoucherStatusMeta(v);
          const card = el(doc, 'div', 'tt-m07-card');
          card.setAttribute('data-voucher-row', vKey);
          card.setAttribute('data-voucher-status', stMeta.status);

          const cHead = el(doc, 'div', 'tt-m07-card-head');
          cHead.style.marginBottom = '4px';
          cHead.appendChild(el(doc, 'div', 'tt-m07-card-title', formatSupplierVoucherLabel(v)));
          const stTone = stMeta.tone || (stMeta.status === 'AVAILABLE' ? 'green' : (stMeta.status === 'HELD_24H' ? 'amber' : 'gray'));
          cHead.appendChild(el(doc, 'span', `tt-m07-status-pill is-${stTone}`, stMeta.label));
          card.appendChild(cHead);

          // Optional metadata row: room type, nights, expiry, held-by / cancelled order
          const metaParts = [];
          if (v.roomType) metaParts.push(String(v.roomType));
          if (v.nights) metaParts.push(`${v.nights} đêm`);
          if (v.expiresAt || v.validTo) metaParts.push(`Hạn ${formatShortDateVi(v.expiresAt || v.validTo) || (v.expiresAt || v.validTo)}`);
          if (canViewFundFinance && (v.heldByName || v.heldByEmail)) metaParts.push(`Giữ: ${v.heldByName || v.heldByEmail}`);
          if (v.cancelledFromOrderCode) metaParts.push(`Đơn hủy: ${v.cancelledFromOrderCode}`);
          if (metaParts.length) {
            card.appendChild(el(doc, 'div', 'tt-m07-page-sub', metaParts.join(' · ')));
          }

          const cFoot = el(doc, 'div', 'tt-m07-card-foot');
          const leftFoot = el(doc, 'div');
          leftFoot.style.display = 'inline-flex';
          leftFoot.style.alignItems = 'baseline';
          leftFoot.style.gap = '8px';
          if (canViewFundFinance) {
            const netVal = v.purchasePriceVnd ?? v.netCostVnd ?? v.buyPriceVnd ?? v.netPriceVnd ?? v.costVnd ?? null;
            leftFoot.appendChild(el(doc, 'span', 'tt-m07-metric-k', 'Giá vốn'));
            leftFoot.appendChild(el(doc, 'span', 'tt-m07-metric-v is-green', formatNullableFundVnd(netVal)));
          } else {
            leftFoot.appendChild(el(doc, 'span', 'tt-m07-metric-k', stMeta.status === 'AVAILABLE' ? 'Sẵn sàng giữ chỗ 24h' : 'Đang giữ bởi bạn'));
          }
          cFoot.appendChild(leftFoot);

          const actBtns = el(doc, 'div');
          actBtns.style.display = 'inline-flex';
          actBtns.style.alignItems = 'center';
          actBtns.style.flexWrap = 'wrap';
          actBtns.style.gap = '6px';

          if (v.issuedToOrderCode) {
            actBtns.appendChild(el(doc, 'span', 'tt-m07-link-btn', String(v.issuedToOrderCode)));
          }

          if (stMeta.status === 'AVAILABLE') {
            const holdBtn = el(doc, 'button', 'tt-m07-btn is-primary is-sm', 'Giữ chỗ 24h');
            holdBtn.type = 'button';
            holdBtn.disabled = isPersonaReadOnly;
            holdBtn.setAttribute('data-voucher-action', 'hold');
            holdBtn.setAttribute('data-voucher-key', vKey);
            holdBtn.addEventListener('click', async () => {
              if (typeof client?.holdSupplierVoucher !== 'function') return;
              holdBtn.disabled = true;
              try {
                const holdOrd = String(state.sfvHoldOrderCode || '').trim().toUpperCase() || 'HOLD-24H';
                await client.holdSupplierVoucher({ voucherKey: vKey, orderCode: holdOrd });
                toast(`Đã giữ chỗ 24h cho mã ${formatSupplierVoucherLabel(v)} (${holdOrd}).`, 'success');
                await loadFundVoucherData();
              } catch (err) {
                toast(err?.message || 'Không thể giữ chỗ Voucher (có thể đã bị đơn khác giữ).', 'error');
                holdBtn.disabled = isPersonaReadOnly;
              }
            });
            actBtns.appendChild(holdBtn);

            if (canMutateFundFinance) {
              const issueBtn = el(doc, 'button', 'tt-m07-btn is-sm', 'Cấp mã vào đơn');
              issueBtn.type = 'button';
              issueBtn.setAttribute('data-voucher-action', 'issue');
              issueBtn.setAttribute('data-voucher-key', vKey);
              issueBtn.addEventListener('click', () => openIssueVoucherModal(v));
              actBtns.appendChild(issueBtn);
            }
          } else if (stMeta.status === 'HELD_24H') {
            const extBtn = el(doc, 'button', 'tt-m07-btn is-sm', 'Gia hạn');
            extBtn.type = 'button';
            extBtn.disabled = isPersonaReadOnly;
            extBtn.setAttribute('data-voucher-action', 'extend');
            extBtn.setAttribute('data-voucher-key', vKey);
            extBtn.addEventListener('click', async () => {
              if (typeof client?.extendSupplierVoucherHold !== 'function') return;
              extBtn.disabled = true;
              try {
                await client.extendSupplierVoucherHold({ voucherKey: vKey });
                toast(`Đã gia hạn giữ chỗ cho mã ${formatSupplierVoucherLabel(v)}.`, 'success');
                await loadFundVoucherData();
              } catch (err) {
                toast(err?.message || 'Gia hạn giữ chỗ thất bại.', 'error');
                extBtn.disabled = isPersonaReadOnly;
              }
            });
            actBtns.appendChild(extBtn);

            if (canMutateFundFinance) {
              const relBtn = el(doc, 'button', 'tt-m07-btn is-sm', 'Nhả giữ');
              relBtn.type = 'button';
              relBtn.setAttribute('data-voucher-action', 'release');
              relBtn.setAttribute('data-voucher-key', vKey);
              relBtn.addEventListener('click', async () => {
                if (typeof client?.releaseSupplierVoucherHold !== 'function') return;
                relBtn.disabled = true;
                try {
                  await client.releaseSupplierVoucherHold({ voucherKey: vKey });
                  toast(`Đã nhả giữ chỗ mã ${formatSupplierVoucherLabel(v)}.`, 'success');
                  await loadFundVoucherData();
                } catch (err) {
                  toast(err?.message || 'Nhả giữ thất bại.', 'error');
                  relBtn.disabled = false;
                }
              });

              const issueBtn = el(doc, 'button', 'tt-m07-btn is-primary is-sm', 'Cấp mã vào đơn');
              issueBtn.type = 'button';
              issueBtn.setAttribute('data-voucher-action', 'issue');
              issueBtn.setAttribute('data-voucher-key', vKey);
              issueBtn.addEventListener('click', () => openIssueVoucherModal(v));
              actBtns.append(relBtn, issueBtn);
            }
          } else if (stMeta.status === 'CANCELLED_PENDING_REFUND_REVIEW') {
            if (canReviewVoucherRefund) {
              const restoreBtn = el(doc, 'button', 'tt-m07-btn is-primary is-sm', 'Xác nhận hoàn kho');
              restoreBtn.type = 'button';
              restoreBtn.setAttribute('data-voucher-action', 'restore-to-stock');
              restoreBtn.setAttribute('data-voucher-key', vKey);
              restoreBtn.addEventListener('click', async () => {
                if (typeof client?.reviewCancelledSupplierVoucher !== 'function') return;
                restoreBtn.disabled = true;
                try {
                  await client.reviewCancelledSupplierVoucher({ voucherKey: vKey, decision: 'restore_to_stock' });
                  toast(`Đã xác nhận hoàn kho mã ${formatSupplierVoucherLabel(v)} về trạng thái Còn dùng.`, 'success');
                  await loadFundVoucherData();
                } catch (err) {
                  toast(err?.message || 'Không thể xác nhận hoàn kho Voucher NCC.', 'error');
                  restoreBtn.disabled = false;
                }
              });

              const forfeitBtn = el(doc, 'button', 'tt-m07-btn is-sm', 'Đánh dấu đã dùng');
              forfeitBtn.type = 'button';
              forfeitBtn.setAttribute('data-voucher-action', 'forfeit-used');
              forfeitBtn.setAttribute('data-voucher-key', vKey);
              forfeitBtn.addEventListener('click', async () => {
                if (typeof client?.reviewCancelledSupplierVoucher !== 'function') return;
                forfeitBtn.disabled = true;
                try {
                  await client.reviewCancelledSupplierVoucher({ voucherKey: vKey, decision: 'forfeit_used' });
                  toast(`Đã đánh dấu mã ${formatSupplierVoucherLabel(v)} là đã dùng / không hoàn.`, 'success');
                  await loadFundVoucherData();
                } catch (err) {
                  toast(err?.message || 'Không thể cập nhật trạng thái Voucher NCC.', 'error');
                  forfeitBtn.disabled = false;
                }
              });
              actBtns.append(restoreBtn, forfeitBtn);
            } else {
              actBtns.appendChild(el(doc, 'span', 'tt-ol-meta-hint', 'Chờ xác nhận hoàn kho'));
            }
          }

          cFoot.appendChild(actBtns);
          card.appendChild(cFoot);
          vListWrap.appendChild(card);
        }
      }
      voucherWrap.appendChild(vListWrap);

      // Collapsible Footer: Đồng bộ & lịch sử nhập kho (STRICTLY HIDDEN for Sales!)
      if (canViewFundFinance) {
        const issuedHistory = allVouchers.filter((v) => {
          const st = String(v?.status || '').toUpperCase();
          return st === 'ISSUED' || st === 'USED';
        });

        const vSyncDetails = doc.createElement('details');
        vSyncDetails.className = 'tt-m07-sync-details';
        vSyncDetails.setAttribute('data-m07-sync-panel', 'voucher');

        const vSyncSum = doc.createElement('summary');
        vSyncSum.className = 'tt-m07-sync-summary';
        vSyncSum.append(el(doc, 'span', '', 'Đồng bộ & lịch sử nhập kho'), makeAgKkInlineSvg('chevron-right'));
        vSyncDetails.appendChild(vSyncSum);

        const vSyncBody = el(doc, 'div', 'tt-m07-sync-body');
        const histBox = el(doc, 'div');
        histBox.setAttribute('data-sfv-voucher-history', 'true');
        histBox.appendChild(el(doc, 'h4', 'tt-c27-sec-title', `Lịch sử mã đã xuất (${issuedHistory.length})`));
        if (!issuedHistory.length) {
          histBox.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Chưa có mã Voucher nào đã cấp hoặc đã dùng.'));
        } else {
          const hList = el(doc, 'div', 'tt-m07-card-list');
          hList.style.marginTop = '8px';
          for (const hv of issuedHistory) {
            const hCard = el(doc, 'div', 'tt-m07-card');
            const hRow = el(doc, 'div', 'tt-m07-header-row');
            const left = el(doc, 'div');
            left.appendChild(el(doc, 'div', 'tt-m07-card-title', formatSupplierVoucherLabel(hv)));
            left.appendChild(el(doc, 'div', 'tt-m07-page-sub', `${getSupplierVoucherStatusMeta(hv).label} · Đơn: ${hv.issuedToOrderCode || '—'}`));
            const netVal = hv.purchasePriceVnd ?? hv.netCostVnd ?? hv.buyPriceVnd ?? hv.netPriceVnd ?? hv.costVnd ?? null;
            hRow.append(left, el(doc, 'div', 'tt-m07-metric-v is-green', formatNullableFundVnd(netVal)));
            hCard.appendChild(hRow);
            hList.appendChild(hCard);
          }
          histBox.appendChild(hList);
        }
        vSyncBody.appendChild(histBox);
        vSyncDetails.appendChild(vSyncBody);
        voucherWrap.appendChild(vSyncDetails);
      }

      panel.appendChild(voucherWrap);
    }

    fundVoucherSlot.appendChild(panel);
  }

  /* ==================== SUPPLIER CREDIT & OFFSET LEDGER (T21-M06 — CT000001) ==================== */

  async function loadSupplierCreditsData() {
    if (!canViewSupplierCredits) return;
    if (!client || typeof client.listSupplierCredits !== 'function') {
      creditState.error = 'Chưa kết nối API Khoản dư & Cấn trừ NCC.';
      creditState.loadedOnce = true;
      renderCreditOffsetPanel();
      return;
    }
    creditState.loading = true;
    creditState.error = '';
    renderCreditOffsetPanel();
    try {
      const res = await client.listSupplierCredits({});
      if (destroyed) return;
      creditState.credits = Array.isArray(res?.credits) ? res.credits : [];
      creditState.proposals = Array.isArray(res?.proposals) ? res.proposals : [];
      creditState.bySupplier = Array.isArray(res?.bySupplier) ? res.bySupplier : [];
      creditState.companyWideSummary = res?.companyWideSummary && typeof res.companyWideSummary === 'object'
        ? res.companyWideSummary
        : {
          totalCreditsCount: creditState.credits.length,
          totalOpeningVnd: 0,
          totalAdditionsVnd: 0,
          totalAllocatedVnd: 0,
          totalRefundedVnd: 0,
          totalRemainingVnd: 0,
          totalPendingOffsetVnd: 0,
          pendingProposalsCount: 0,
          expiringSoonCount: 0
        };
      creditState.loading = false;
      creditState.loadedOnce = true;
      renderModeBar();
      renderCreditOffsetPanel();
    } catch (err) {
      if (destroyed) return;
      creditState.loading = false;
      creditState.loadedOnce = true;
      creditState.error = err?.message || 'Không thể tải danh sách Khoản dư & Cấn trừ NCC.';
      renderCreditOffsetPanel();
    }
  }

  async function handleSyncCreditSheet2027({ dryRun = false } = {}) {
    const canPreviewOpening = dryRun && client && typeof client.previewSupplierCreditsOpeningSheet === 'function';
    const canSync2027 = client && typeof client.syncSupplierCreditsSheet2027 === 'function';
    if (!canPreviewOpening && !canSync2027) return;
    creditState.sheetSyncLoading = true;
    creditState.sheetSyncBanner = null;
    renderCreditOffsetPanel();
    try {
      const res = canPreviewOpening
        ? await client.previewSupplierCreditsOpeningSheet({ year: 2027 })
        : await client.syncSupplierCreditsSheet2027({ dryRun: Boolean(dryRun) });
      if (destroyed) return;
      creditState.sheetSyncLoading = false;
      const countTxt = dryRun
        ? `Xem trước đồng bộ Sheet 2027 (${res?.sheetId || SUPPLIER_CREDIT_SHEET_2027_ID_UI}): ${res?.totalParsed ?? res?.rowCount ?? 0} dòng (mới ${res?.toCreateCount ?? 0}, đã khớp ${res?.matchedCount ?? 0}). Bảo toàn cột E, chỉ ghi ngược cột J:M.`
        : `Đã đồng bộ 2 chiều Sheet Cấn trừ 2027 (${res?.sheetId || SUPPLIER_CREDIT_SHEET_2027_ID_UI}): tạo mới ${res?.createdCount || 0}, khớp ${res?.matchedCount || 0}, ghi ngược J:M ${res?.writebackAppliedCount || 0} dòng (giữ nguyên cột E, không tạo dòng tiền ngân hàng ảo).`;
      creditState.sheetSyncBanner = {
        tone: 'success',
        errorCode: '',
        sheetId: res?.sheetId || SUPPLIER_CREDIT_SHEET_2027_ID_UI,
        serviceAccountEmail: '',
        message: countTxt
      };
      toast(countTxt, 'success');
      if (!dryRun) {
        await loadSupplierCreditsData();
      } else {
        renderCreditOffsetPanel();
      }
    } catch (err) {
      if (destroyed) return;
      creditState.sheetSyncLoading = false;
      const errCode = String(err?.code || err?.data?.error || err?.payload?.error || '').trim();
      const status = Number(err?.status || err?.data?.upstreamStatus || 0);
      const isPermErr = status === 403 || errCode === 'SHEET_PERMISSION_REQUIRED';
      const saEmail = String(err?.data?.serviceAccountEmail || err?.payload?.serviceAccountEmail || '').trim();
      const sheetId = String(err?.data?.sheetId || err?.payload?.sheetId || SUPPLIER_CREDIT_SHEET_2027_ID_UI).trim();
      const fallbackMsg = isPermErr
        ? `Chưa được cấp quyền truy cập Google Sheet Cấn trừ NCC 2027 (${sheetId})${saEmail ? ` cho Service Account (${saEmail})` : ''}. Vui lòng chia sẻ quyền Editor cho Service Account trên Sheet này rồi đồng bộ lại (Fail-Closed).`
        : (err?.message || 'Không thể đồng bộ Sheet Cấn trừ 2027.');
      creditState.sheetSyncBanner = {
        tone: 'error',
        errorCode: errCode || (isPermErr ? 'SHEET_PERMISSION_REQUIRED' : 'SYNC_FAILED'),
        isPermissionRequired: isPermErr,
        sheetId,
        serviceAccountEmail: saEmail,
        message: err?.data?.message || err?.message || fallbackMsg
      };
      toast(creditState.sheetSyncBanner.message, 'error');
      renderCreditOffsetPanel();
    }
  }

  function openCreateSupplierCreditModal(prefillSupplierCode = '') {
    if (!canCreateSupplierCredits) return;
    const { mBody, mFoot } = buildModalShell('Tạo khoản dư NCC mới (CT)');
    mBody.setAttribute('data-ct-modal', 'create');

    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        'Hệ thống tự động cấp mã khoản dư bất biến (CT000001...), gắn đúng 1 mã NCC duy nhất (không gộp khác pháp nhân) và không tạo dòng tiền ngân hàng ảo.'
      )
    );

    const supInput = doc.createElement('input');
    supInput.type = 'text';
    supInput.className = 'tt-ol-input';
    supInput.placeholder = 'Ví dụ: KS0001';
    supInput.value = prefillSupplierCode || '';
    supInput.setAttribute('data-ct-field', 'supplierCode');

    const supNameInput = doc.createElement('input');
    supNameInput.type = 'text';
    supNameInput.className = 'tt-ol-input';
    supNameInput.placeholder = 'Tên nhà cung cấp (tự lấy theo danh mục nếu để trống)';
    supNameInput.setAttribute('data-ct-field', 'supplierName');

    const typeSel = doc.createElement('select');
    typeSel.className = 'tt-ol-select';
    typeSel.setAttribute('data-ct-field', 'creditType');
    for (const opt of SUPPLIER_CREDIT_TYPE_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      typeSel.appendChild(o);
    }

    const amtInput = doc.createElement('input');
    amtInput.type = 'number';
    amtInput.min = '1';
    amtInput.step = '1000';
    amtInput.className = 'tt-ol-input';
    amtInput.placeholder = 'Số tiền VND (VD: 1000000)';
    amtInput.setAttribute('data-ct-field', 'amountVnd');

    const expInput = doc.createElement('input');
    expInput.type = 'date';
    expInput.className = 'tt-ol-input';
    expInput.setAttribute('data-ct-field', 'expiresAt');

    const orderInput = doc.createElement('input');
    orderInput.type = 'text';
    orderInput.className = 'tt-ol-input';
    orderInput.placeholder = 'Mã booking gốc (nếu có)';
    orderInput.setAttribute('data-ct-field', 'sourceOrderCode');

    const openingRow = el(doc, 'label', 'tt-ol-checkbox-row');
    const openingCb = doc.createElement('input');
    openingCb.type = 'checkbox';
    openingCb.setAttribute('data-ct-field', 'isOpening2027');
    openingRow.append(openingCb, el(doc, 'span', '', 'Đánh dấu số dư đầu kỳ 2027 (không tạo dòng tiền 2027)'));

    const noteArea = doc.createElement('textarea');
    noteArea.className = 'tt-ol-textarea';
    noteArea.placeholder = 'Ghi chú chứng từ / lý do khoản dư...';
    noteArea.setAttribute('data-ct-field', 'note');

    const mk = (lbl, inp) => {
      const f = el(doc, 'label', 'tt-ol-field');
      f.append(el(doc, 'span', 'tt-ol-label', lbl), inp);
      mBody.appendChild(f);
    };
    mk('Mã NCC chính xác *', supInput);
    mk('Tên NCC', supNameInput);
    mk('Loại khoản dư *', typeSel);
    mk('Số tiền (VND) *', amtInput);
    mk('Hạn sử dụng (để ưu tiên cấn trừ hết hạn trước)', expInput);
    mk('Mã booking nguồn (tùy chọn)', orderInput);
    mBody.appendChild(openingRow);
    mk('Ghi chú', noteArea);

    const errSlot = el(doc, 'div', 'tt-ol-note-box');
    errSlot.hidden = true;
    errSlot.style.borderColor = '#EF4444';
    errSlot.style.background = '#FEF2F2';
    errSlot.style.color = '#991B1B';
    mBody.appendChild(errSlot);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const submitBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Lưu khoản dư NCC');
    submitBtn.type = 'button';
    submitBtn.setAttribute('data-ct-submit', 'create');
    submitBtn.addEventListener('click', async () => {
      errSlot.hidden = true;
      const supplierCode = supInput.value.trim().toUpperCase();
      const amountVnd = Math.round(Number(amtInput.value) || 0);
      if (!supplierCode || amountVnd <= 0) {
        errSlot.textContent = 'Vui lòng nhập đầy đủ Mã NCC và Số tiền lớn hơn 0.';
        errSlot.hidden = false;
        return;
      }
      submitBtn.disabled = true;
      try {
        const res = await client.createSupplierCredit({
          supplierCode,
          supplierName: supNameInput.value.trim(),
          creditType: typeSel.value,
          amountVnd,
          isOpening2027: Boolean(openingCb.checked),
          expiresAt: expInput.value.trim(),
          sourceOrderCode: orderInput.value.trim().toUpperCase(),
          note: noteArea.value.trim()
        });
        toast(`Đã tạo khoản dư ${res?.creditCode || 'CT'} cho NCC ${supplierCode}.`, 'success');
        closeModal();
        await loadSupplierCreditsData();
      } catch (err) {
        errSlot.textContent = err?.message || 'Không thể tạo khoản dư NCC.';
        errSlot.hidden = false;
        submitBtn.disabled = false;
      }
    });

    mFoot.append(cancelBtn, submitBtn);
  }

  function openProposeCreditOffsetModal(prefillCredit = null) {
    if (!canProposeSupplierCredits) return;
    const { mBody, mFoot } = buildModalShell('Đề xuất cấn trừ khoản dư NCC');
    mBody.setAttribute('data-ct-modal', 'propose');

    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        'Chỉ cấn trừ đúng cùng Mã NCC (cấm cấn trừ chéo). Đề xuất ở trạng thái Chờ duyệt cho tới khi Kế toán Tổng hợp (NV005) phê duyệt — không trừ tiền chi ngân hàng trước khi duyệt.'
      )
    );

    const supInput = doc.createElement('input');
    supInput.type = 'text';
    supInput.className = 'tt-ol-input';
    supInput.placeholder = 'Mã NCC đích (VD: KS0001)';
    supInput.value = prefillCredit?.supplierCode || '';
    supInput.setAttribute('data-ct-field', 'targetSupplierCode');

    const orderInput = doc.createElement('input');
    orderInput.type = 'text';
    orderInput.className = 'tt-ol-input';
    orderInput.placeholder = 'Mã booking cần thanh toán (VD: TIMESBK001027)';
    orderInput.setAttribute('data-ct-field', 'targetOrderCode');

    const payableInput = doc.createElement('input');
    payableInput.type = 'number';
    payableInput.min = '0';
    payableInput.step = '1000';
    payableInput.className = 'tt-ol-input';
    payableInput.placeholder = 'Tổng phải chi NCC (VD: 5300000)';
    payableInput.setAttribute('data-ct-field', 'payableAmountVnd');

    const autoSuggestRow = el(doc, 'div');
    autoSuggestRow.style.display = 'flex';
    autoSuggestRow.style.gap = '8px';
    autoSuggestRow.style.alignItems = 'center';
    autoSuggestRow.style.margin = '4px 0 8px';
    const suggestBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Gợi ý cấn trừ (Hết hạn trước)');
    suggestBtn.type = 'button';
    suggestBtn.setAttribute('data-ct-action', 'auto-suggest');
    autoSuggestRow.appendChild(suggestBtn);

    const suggestBox = el(doc, 'div', 'tt-ol-note-box');
    suggestBox.setAttribute('data-ct-autosuggest-box', 'true');
    suggestBox.hidden = true;

    const creditSel = doc.createElement('select');
    creditSel.className = 'tt-ol-select';
    creditSel.setAttribute('data-ct-field', 'creditCode');

    const populateCreditOptions = (filterSup = '') => {
      creditSel.innerHTML = '';
      const cleanSup = String(filterSup || '').trim().toUpperCase();
      const availList = (creditState.credits || []).filter((c) => {
        if (Number(c.availableRemainingVnd ?? c.remainingVnd ?? 0) <= 0) return false;
        if (cleanSup && String(c.supplierCode || '').toUpperCase() !== cleanSup) return false;
        return true;
      });
      if (!availList.length) {
        const emptyOpt = doc.createElement('option');
        emptyOpt.value = '';
        emptyOpt.textContent = cleanSup
          ? `Không có khoản dư khả dụng cho NCC ${cleanSup}`
          : 'Chọn khoản dư NCC...';
        creditSel.appendChild(emptyOpt);
        return;
      }
      for (const c of availList) {
        const o = doc.createElement('option');
        o.value = c.creditCode;
        const avail = Number(c.availableRemainingVnd ?? c.remainingVnd ?? 0);
        o.textContent = `${c.creditCode} · ${c.supplierCode} · Còn ${formatFundVnd(avail)}${c.expiresAt ? ` · Hạn ${c.expiresAt}` : ''}`;
        if (prefillCredit && prefillCredit.creditCode === c.creditCode) o.selected = true;
        creditSel.appendChild(o);
      }
    };
    populateCreditOptions(prefillCredit?.supplierCode || '');
    supInput.addEventListener('input', () => populateCreditOptions(supInput.value));

    const amountInput = doc.createElement('input');
    amountInput.type = 'number';
    amountInput.min = '1';
    amountInput.step = '1000';
    amountInput.className = 'tt-ol-input';
    amountInput.placeholder = 'Số tiền đề xuất cấn trừ (VND)';
    amountInput.setAttribute('data-ct-field', 'amountVnd');

    const noteArea = doc.createElement('textarea');
    noteArea.className = 'tt-ol-textarea';
    noteArea.placeholder = 'Ghi chú đề xuất cấn trừ gửi Kế toán Tổng hợp duyệt...';
    noteArea.setAttribute('data-ct-field', 'note');

    const mk = (lbl, inp) => {
      const f = el(doc, 'label', 'tt-ol-field');
      f.append(el(doc, 'span', 'tt-ol-label', lbl), inp);
      mBody.appendChild(f);
    };
    mk('Mã NCC đích *', supInput);
    mk('Mã booking đích *', orderInput);
    mk('Số tiền phải chi NCC (để gợi ý tách cấn trừ + CK ngân hàng)', payableInput);
    mBody.append(autoSuggestRow, suggestBox);
    mk('Khoản dư nguồn (CT) *', creditSel);
    mk('Số tiền đề xuất cấn trừ (VND) *', amountInput);
    mk('Ghi chú đề xuất', noteArea);

    suggestBtn.addEventListener('click', async () => {
      const sCode = supInput.value.trim().toUpperCase();
      const payAmt = Math.round(Number(payableInput.value) || 0);
      if (!sCode || payAmt <= 0) {
        toast('Vui lòng nhập Mã NCC đích và Số tiền phải chi > 0 để gợi ý.', 'warning');
        return;
      }
      suggestBtn.disabled = true;
      try {
        const res = await client.listSupplierCredits({
          suggestForSupplierCode: sCode,
          payableAmountVnd: payAmt
        });
        const sug = res?.autoSuggestOffsets || null;
        suggestBox.innerHTML = '';
        suggestBox.hidden = false;
        if (!sug || !Array.isArray(sug.items) || !sug.items.length) {
          suggestBox.textContent = `Không có khoản dư khả dụng cho đúng mã NCC ${sCode}. Cần chuyển khoản ngân hàng đủ ${formatFundVnd(payAmt)}.`;
        } else {
          const formula = sug.splitFormulaText
            || `${formatFundVnd(sug.payableAmountVnd)} - ${formatFundVnd(sug.totalSuggestedOffsetVnd)} = ${formatFundVnd(sug.remainingBankPayVnd)}`;
          suggestBox.appendChild(el(doc, 'strong', '', `Gợi ý cấn trừ (Ưu tiên hết hạn trước): ${formula}`));
          const ul = doc.createElement('ul');
          ul.style.margin = '6px 0 0';
          ul.style.paddingLeft = '18px';
          for (const it of sug.items) {
            const li = doc.createElement('li');
            li.textContent = `${it.creditCode} (${it.expiresAt ? `Hạn ${it.expiresAt}` : 'Không hạn'}): cấn trừ ${formatFundVnd(it.suggestedOffsetVnd)} · còn lại ${formatFundVnd(it.creditRemainingAfterVnd)}`;
            ul.appendChild(li);
          }
          suggestBox.appendChild(ul);
          const first = sug.items[0];
          if (first) {
            populateCreditOptions(sCode);
            creditSel.value = first.creditCode;
            amountInput.value = String(first.suggestedOffsetVnd);
          }
        }
      } catch (err) {
        toast(err?.message || 'Không thể tải gợi ý cấn trừ.', 'error');
      } finally {
        suggestBtn.disabled = false;
      }
    });

    const errSlot = el(doc, 'div', 'tt-ol-note-box');
    errSlot.hidden = true;
    errSlot.style.borderColor = '#EF4444';
    errSlot.style.background = '#FEF2F2';
    errSlot.style.color = '#991B1B';
    mBody.appendChild(errSlot);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const submitBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Gửi đề xuất chờ duyệt');
    submitBtn.type = 'button';
    submitBtn.setAttribute('data-ct-submit', 'propose');
    submitBtn.addEventListener('click', async () => {
      errSlot.hidden = true;
      const targetSupplierCode = supInput.value.trim().toUpperCase();
      const targetOrderCode = orderInput.value.trim().toUpperCase();
      const creditCode = creditSel.value.trim().toUpperCase();
      const amountVnd = Math.round(Number(amountInput.value) || 0);
      if (!targetSupplierCode || !targetOrderCode || !creditCode || amountVnd <= 0) {
        errSlot.textContent = 'Vui lòng nhập đầy đủ Mã NCC, Mã booking, Khoản dư CT và Số tiền > 0.';
        errSlot.hidden = false;
        return;
      }
      const selectedCredit = (creditState.credits || []).find((c) => c.creditCode === creditCode);
      submitBtn.disabled = true;
      try {
        await client.proposeSupplierCreditOffset({
          creditId: selectedCredit?.creditId || '',
          creditCode,
          targetOrderCode,
          targetSupplierCode,
          amountVnd,
          ...(selectedCredit ? {
            expectedRemainingVnd: Number(selectedCredit.availableRemainingVnd ?? selectedCredit.remainingVnd ?? 0),
            expectedVersion: Number(selectedCredit.version || 1)
          } : {}),
          note: noteArea.value.trim()
        });
        toast(`Đã gửi đề xuất cấn trừ ${formatFundVnd(amountVnd)} từ ${creditCode} cho đơn ${targetOrderCode} (chờ KT Tổng hợp duyệt).`, 'success');
        closeModal();
        await loadSupplierCreditsData();
      } catch (err) {
        errSlot.textContent = err?.message || 'Không thể gửi đề xuất cấn trừ.';
        errSlot.hidden = false;
        submitBtn.disabled = false;
      }
    });

    mFoot.append(cancelBtn, submitBtn);
  }

  async function handleCreditProposalDecision(proposalId, decision) {
    if (!canApproveSupplierCredits || !client || typeof client.approveSupplierCreditOffset !== 'function') return;
    try {
      await client.approveSupplierCreditOffset({ proposalId, decision });
      toast(
        decision === 'reject'
          ? `Đã từ chối đề xuất cấn trừ ${proposalId}.`
          : `Đã duyệt cấn trừ ${proposalId} (không tạo dòng tiền ngân hàng ảo).`,
        'success'
      );
      await loadSupplierCreditsData();
    } catch (err) {
      toast(err?.message || 'Không thể xử lý đề xuất cấn trừ.', 'error');
    }
  }

  function renderCreditSheetBanner(targetPanel) {
    if (!creditState.sheetSyncBanner) return;
    const b = creditState.sheetSyncBanner;
    const banner = el(doc, 'div', `tt-m07-card ${b.tone === 'error' ? 'is-error' : 'is-success'}`);
    banner.setAttribute('data-ct-sheet-banner', 'true');
    banner.setAttribute('data-ct-sheet-banner-tone', b.tone || 'info');
    if (b.errorCode) banner.setAttribute('data-ct-sheet-error-code', b.errorCode);
    const strong = el(
      doc,
      'strong',
      '',
      b.isPermissionRequired
        ? 'Chặn Fail-Closed: Chưa cấp quyền Google Sheet Cấn trừ 2027'
        : 'Kết quả đồng bộ Sheet Cấn trừ 2027'
    );
    strong.style.display = 'block';
    strong.style.marginBottom = '4px';
    banner.append(strong, el(doc, 'div', '', b.message));
    targetPanel.appendChild(banner);
  }

  function renderCreditDetailScreen(panel, credit) {
    const screen = el(doc, 'div', 'tt-m07-shell');
    screen.setAttribute('data-ct-detail-screen', credit.creditCode);

    const topBar = el(doc, 'div', 'tt-m07-header-row');
    const backBtn = el(doc, 'button', 'tt-m07-back-btn');
    backBtn.type = 'button';
    backBtn.setAttribute('data-ct-detail-back', 'true');
    backBtn.append(makeAgKkInlineSvg('chevron-left'), el(doc, 'span', '', 'Cấn trừ NCC'));
    backBtn.addEventListener('click', () => {
      state.ctDetailCreditCode = '';
      state.ctShowDetailAudit = false;
      renderCreditOffsetPanel();
    });
    topBar.appendChild(backBtn);
    screen.appendChild(topBar);

    const remaining = Number(credit.remainingVnd ?? credit.availableRemainingVnd ?? 0);
    const initialAmt = Number(credit.openingVnd || 0) + Number(credit.additionsVnd || 0);
    const deductedAmt = Number(credit.allocationsVnd || 0) + Number(credit.refundsVnd || 0);
    const expiring = isCreditExpiringSoonUi(credit);
    const stPillText = remaining <= 0 ? 'Đã cấn hết' : (expiring ? 'Sắp hết hạn' : 'Còn dư');
    const stPillTone = remaining <= 0 ? 'gray' : (expiring ? 'amber' : 'green');

    const titleHead = el(doc, 'div', 'tt-m07-header-row');
    titleHead.appendChild(el(doc, 'h2', 'tt-m07-page-title', `Khoản dư ${credit.creditCode}`));
    titleHead.appendChild(el(doc, 'span', `tt-m07-status-pill is-${stPillTone}`, stPillText));
    screen.appendChild(titleHead);
    screen.appendChild(el(doc, 'div', 'tt-m07-page-sub', `${credit.supplierName || credit.supplierCode} · ${credit.supplierCode}`));

    // Quick sibling switcher if this NCC has multiple CT credits
    const siblingCredits = (creditState.credits || []).filter((c) => c.supplierCode === credit.supplierCode);
    if (siblingCredits.length > 1) {
      const sw = el(doc, 'div');
      sw.style.display = 'flex';
      sw.style.flexWrap = 'wrap';
      sw.style.gap = '6px';
      for (const sc of siblingCredits) {
        const isCur = sc.creditCode === credit.creditCode;
        const b = el(doc, 'button', `tt-m07-btn is-sm${isCur ? ' is-primary' : ''}`, `${sc.creditCode} (${formatFundVnd(sc.remainingVnd)})`);
        b.type = 'button';
        b.addEventListener('click', () => {
          state.ctDetailCreditCode = sc.creditCode;
          renderCreditOffsetPanel();
        });
        sw.appendChild(b);
      }
      screen.appendChild(sw);
    }

    renderCreditSheetBanner(screen);

    // Hero Balance Card (M07-10)
    const balCard = el(doc, 'div', 'tt-m07-card');
    balCard.setAttribute('data-ct-detail-balance-card', 'true');
    balCard.appendChild(el(doc, 'div', 'tt-m07-kpi-lbl', 'Số còn dư'));
    const balHero = el(doc, 'div', 'tt-m07-kpi-hero-lg', formatFundVnd(remaining));
    balHero.setAttribute('data-ct-detail-remaining', 'true');
    balCard.appendChild(balHero);
    balCard.appendChild(el(doc, 'hr', 'tt-m07-divider'));

    const balFoot = el(doc, 'div', 'tt-m07-header-row');
    balFoot.appendChild(el(doc, 'div', 'tt-m07-metric-v', `Dư ban đầu: ${formatFundVnd(initialAmt)}`));
    balFoot.appendChild(el(doc, 'div', 'tt-m07-metric-v', `Đã trừ: ${formatFundVnd(deductedAmt)}`));
    balCard.appendChild(balFoot);
    screen.appendChild(balCard);

    // 2 Action Buttons: Điều chỉnh | Đề xuất cấn trừ
    const canShowAdjust = canCreateSupplierCredits;
    const canShowPropose = canProposeSupplierCredits && Number(credit.availableRemainingVnd ?? credit.remainingVnd ?? 0) > 0;
    if (canShowAdjust || canShowPropose) {
      const act2 = el(doc, 'div', 'tt-m07-actions-2');
      if (!canShowAdjust || !canShowPropose) {
        act2.style.gridTemplateColumns = '1fr';
      }
      if (canShowAdjust) {
        const adjBtn = el(doc, 'button', 'tt-m07-btn', 'Điều chỉnh');
        adjBtn.type = 'button';
        adjBtn.setAttribute('data-ct-action', 'open-adjust');
        adjBtn.addEventListener('click', () => openCreateSupplierCreditModal(credit.supplierCode));
        act2.appendChild(adjBtn);
      }
      if (canShowPropose) {
        const propBtn = el(doc, 'button', 'tt-m07-btn is-primary', 'Đề xuất cấn trừ');
        propBtn.type = 'button';
        propBtn.setAttribute('data-ct-action', 'open-propose');
        propBtn.addEventListener('click', () => openProposeCreditOffsetModal(credit));
        act2.appendChild(propBtn);
      }
      screen.appendChild(act2);
    }

    // Block: Đơn gốc (Mở đơn >)
    const srcCard = el(doc, 'div', 'tt-m07-card');
    srcCard.setAttribute('data-ct-detail-source-order', 'true');
    const srcHead = el(doc, 'div', 'tt-m07-card-head');
    srcHead.style.marginBottom = '4px';
    srcHead.appendChild(el(doc, 'div', 'tt-m07-card-title', 'Đơn gốc'));
    if (credit.sourceOrderCode) {
      const openOrdBtn = el(doc, 'button', 'tt-m07-link-btn', 'Mở đơn ›');
      openOrdBtn.type = 'button';
      openOrdBtn.setAttribute('data-ct-open-source-order', credit.sourceOrderCode);
      openOrdBtn.addEventListener('click', () => {
        if (typeof ctx.onOpenOrderDetail === 'function') {
          ctx.onOpenOrderDetail(credit.sourceOrderCode);
        } else {
          toast(`Đơn gốc: ${credit.sourceOrderCode}`, 'info');
        }
      });
      srcHead.appendChild(openOrdBtn);
    }
    srcCard.appendChild(srcHead);
    srcCard.appendChild(
      el(doc, 'div', 'tt-m07-kpi-hero', credit.sourceOrderCode || 'Số dư đầu kỳ / không gắn đơn')
    );
    srcCard.appendChild(
      el(doc, 'div', 'tt-m07-page-sub', `${SUPPLIER_CREDIT_TYPE_LABELS[credit.creditType] || 'Khoản dư NCC'}${credit.note ? ` · ${credit.note}` : ''}`)
    );
    const metaLine = [
      credit.createdAt ? formatShortDateVi(String(credit.createdAt).slice(0, 10)) : '',
      credit.evidenceRef ? `Chứng từ ${credit.evidenceRef}` : `Mã ${credit.creditCode}`,
      credit.expiresAt ? `Hạn ${formatShortDateVi(credit.expiresAt) || credit.expiresAt}` : ''
    ].filter(Boolean).join(' · ');
    if (metaLine) srcCard.appendChild(el(doc, 'div', 'tt-m07-page-sub', metaLine));
    screen.appendChild(srcCard);

    // Block: Lịch sử cấn trừ (approved proposals)
    const relatedProposals = (creditState.proposals || []).filter((p) => p.creditCode === credit.creditCode);
    const approvedOffsets = relatedProposals.filter((p) => p.status === 'approved');
    const pendingOffsets = relatedProposals.filter((p) => p.status === 'pending_approval');

    const histHead = el(doc, 'div', 'tt-m07-sec-head');
    histHead.appendChild(el(doc, 'h3', 'tt-m07-sec-title', 'Lịch sử cấn trừ'));
    histHead.appendChild(el(doc, 'span', 'tt-m07-sec-count', `${approvedOffsets.length} lần đã duyệt`));
    screen.appendChild(histHead);

    const histList = el(doc, 'div', 'tt-m07-card-list');
    histList.setAttribute('data-ct-detail-offset-history', 'true');
    if (!approvedOffsets.length) {
      histList.appendChild(el(doc, 'div', 'tt-m07-card tt-ol-meta-hint', 'Chưa có lần cấn trừ đã duyệt nào cho khoản dư này.'));
    } else {
      for (const ap of approvedOffsets) {
        const card = el(doc, 'div', 'tt-m07-card');
        card.setAttribute('data-ct-approved-row', ap.proposalId || ap.targetOrderCode || '');
        const cHead = el(doc, 'div', 'tt-m07-card-head');
        cHead.style.marginBottom = '4px';
        cHead.appendChild(el(doc, 'div', 'tt-m07-card-title', ap.targetOrderCode || ap.proposalId));
        cHead.appendChild(el(doc, 'span', 'tt-m07-status-pill is-green', 'Đã duyệt'));
        card.appendChild(cHead);

        const sub = [
          ap.approvedAt ? formatShortDateVi(String(ap.approvedAt).slice(0, 10)) : '',
          ap.voucherNo ? `Chứng từ ${ap.voucherNo}` : (ap.proposalId ? `Hồ sơ ${ap.proposalId}` : '')
        ].filter(Boolean).join(' · ');
        if (sub) card.appendChild(el(doc, 'div', 'tt-m07-page-sub', sub));
        card.appendChild(el(doc, 'hr', 'tt-m07-divider'));

        const offsetAmt = Math.abs(Number(ap.amountVnd) || 0);
        const payableRaw = ap.payableAmountVnd ?? ap.orderPayableVnd ?? null;
        const remainBankRaw = ap.remainingBankPayVnd !== undefined && ap.remainingBankPayVnd !== null
          ? Number(ap.remainingBankPayVnd)
          : (payableRaw !== null ? Math.max(0, Number(payableRaw) - offsetAmt) : null);

        const kv = el(doc, 'div', 'tt-m07-kv-rows');
        const addKv = (k, v, cls = '') => {
          const r = el(doc, 'div', 'tt-m07-kv-row');
          r.append(el(doc, 'span', 'tt-m07-kv-k', k), el(doc, 'span', `tt-m07-kv-v${cls ? ` ${cls}` : ''}`, v));
          kv.appendChild(r);
        };
        addKv('Phải thanh toán NCC', formatNullableFundVnd(payableRaw));
        addKv('Cấn trừ từ khoản dư', formatAgKkSignedVndUi(offsetAmt, -offsetAmt), 'is-red');
        addKv('Còn phải chuyển', formatNullableFundVnd(remainBankRaw), 'is-green');
        card.appendChild(kv);
        histList.appendChild(card);
      }
    }
    screen.appendChild(histList);

    // Block: Đề xuất chờ duyệt (nhãn Chưa trừ số dư)
    const pendCard = el(doc, 'div', 'tt-m07-card is-amber');
    pendCard.setAttribute('data-ct-detail-pending', 'true');
    const pTitle = el(doc, 'div', 'tt-m07-card-title', 'Đề xuất chờ duyệt');
    pTitle.style.color = '#9A4D00';
    pTitle.style.marginBottom = '6px';
    pendCard.appendChild(pTitle);

    if (!pendingOffsets.length) {
      pendCard.appendChild(el(doc, 'div', 'tt-m07-page-sub', 'Không có đề xuất cấn trừ chờ duyệt.'));
    } else {
      for (const po of pendingOffsets) {
        const row = el(doc, 'div', 'tt-m07-header-row');
        row.style.marginTop = '4px';
        row.setAttribute('data-ct-proposal-row', po.proposalId);
        row.appendChild(el(doc, 'span', '', `${po.targetOrderCode} · ${formatFundVnd(po.amountVnd)}`));
        const rWrap = el(doc, 'div');
        rWrap.style.display = 'inline-flex';
        rWrap.style.alignItems = 'center';
        rWrap.style.gap = '6px';
        rWrap.appendChild(el(doc, 'span', 'tt-m07-metric-v is-amber', 'Chưa trừ số dư'));
        if (canApproveSupplierCredits) {
          const appBtn = el(doc, 'button', 'tt-m07-btn is-primary is-sm', 'Duyệt');
          appBtn.type = 'button';
          appBtn.setAttribute('data-ct-action', 'approve-proposal');
          appBtn.setAttribute('data-ct-proposal-id', po.proposalId);
          appBtn.addEventListener('click', () => handleCreditProposalDecision(po.proposalId, 'approve'));
          const rejBtn = el(doc, 'button', 'tt-m07-btn is-sm', 'Từ chối');
          rejBtn.type = 'button';
          rejBtn.setAttribute('data-ct-action', 'reject-proposal');
          rejBtn.setAttribute('data-ct-proposal-id', po.proposalId);
          rejBtn.addEventListener('click', () => handleCreditProposalDecision(po.proposalId, 'reject'));
          rWrap.append(appBtn, rejBtn);
        }
        row.appendChild(rWrap);
        pendCard.appendChild(row);
      }
    }
    screen.appendChild(pendCard);

    // Block: Lịch sử điều chỉnh & phê duyệt
    const auditCard = el(doc, 'div', 'tt-m07-card');
    auditCard.setAttribute('data-ct-detail-audit', 'true');
    const aHead = el(doc, 'div', 'tt-m07-card-head');
    aHead.style.marginBottom = '2px';
    aHead.appendChild(el(doc, 'div', 'tt-m07-card-title', 'Lịch sử điều chỉnh & phê duyệt'));
    const aToggle = el(doc, 'button', 'tt-m07-link-btn', state.ctShowDetailAudit ? 'Thu gọn' : 'Xem lịch sử ›');
    aToggle.type = 'button';
    aToggle.addEventListener('click', () => {
      state.ctShowDetailAudit = !state.ctShowDetailAudit;
      renderCreditOffsetPanel();
    });
    aHead.appendChild(aToggle);
    auditCard.appendChild(aHead);
    auditCard.appendChild(el(doc, 'div', 'tt-m07-page-sub', 'Người thực hiện · thời gian · lý do · chứng từ'));
    if (state.ctShowDetailAudit) {
      auditCard.appendChild(el(doc, 'hr', 'tt-m07-divider'));
      const auditItems = Array.isArray(credit.auditHistory) && credit.auditHistory.length
        ? credit.auditHistory
        : relatedProposals.map((p) => ({
          actor: p.approvedBy || p.rejectedBy || p.proposedBy || 'Kế toán',
          at: p.approvedAt || p.createdAt || '',
          action: p.status === 'approved' ? 'Đã duyệt cấn trừ' : (p.status === 'rejected' ? 'Đã từ chối' : 'Tạo đề xuất cấn trừ'),
          note: `${p.targetOrderCode} · ${formatFundVnd(p.amountVnd)}${p.note ? ` · ${p.note}` : ''}`
        }));
      if (!auditItems.length) {
        auditCard.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Chưa có lịch sử điều chỉnh bổ sung.'));
      } else {
        const aList = el(doc, 'div', 'tt-m07-kv-rows');
        for (const ai of auditItems) {
          aList.appendChild(el(doc, 'div', 'tt-m07-page-sub', `${ai.actor || 'Hệ thống'} · ${ai.action || ''} · ${ai.note || ''}`));
        }
        auditCard.appendChild(aList);
      }
    }
    screen.appendChild(auditCard);

    // Footer: Đồng bộ Sheet 2027
    const footSync = el(doc, 'button', 'tt-m07-sync-summary');
    footSync.type = 'button';
    footSync.style.width = '100%';
    footSync.style.border = '0';
    footSync.style.background = 'transparent';
    footSync.setAttribute('data-ct-action', 'sync-sheet-preview');
    footSync.append(el(doc, 'span', '', 'Đồng bộ Sheet 2027'), makeAgKkInlineSvg('chevron-right'));
    footSync.addEventListener('click', () => handleSyncCreditSheet2027({ dryRun: true }));
    screen.appendChild(footSync);

    panel.appendChild(screen);
  }

  function renderCreditOffsetPanel() {
    creditOffsetSlot.innerHTML = '';
    if (state.mode !== 'credit_offset' || !canViewSupplierCredits) {
      creditOffsetSlot.hidden = true;
      return;
    }
    creditOffsetSlot.hidden = false;

    const panel = el(doc, 'div', 'tt-c27-panel tt-m07-shell');
    panel.setAttribute('data-ct-panel', 'true');

    // Detail View (M07-10) when a creditCode is selected
    if (state.ctDetailCreditCode) {
      const selectedCredit = (creditState.credits || []).find(
        (c) => String(c.creditCode || '').toUpperCase() === state.ctDetailCreditCode
      );
      if (selectedCredit) {
        renderCreditDetailScreen(panel, selectedCredit);
        creditOffsetSlot.appendChild(panel);
        return;
      }
      state.ctDetailCreditCode = '';
    }

    // Header Row (M07-09: Cấn trừ NCC + Refresh Icon)
    const head = el(doc, 'div', 'tt-m07-header-row');
    head.appendChild(el(doc, 'h2', 'tt-m07-page-title', 'Cấn trừ NCC'));
    const refreshBtn = el(doc, 'button', 'tt-m07-icon-btn');
    refreshBtn.type = 'button';
    refreshBtn.setAttribute('data-ct-action', 'refresh');
    refreshBtn.setAttribute('aria-label', 'Làm mới dữ liệu cấn trừ NCC');
    refreshBtn.disabled = creditState.loading;
    refreshBtn.appendChild(makeAgKkInlineSvg('refresh'));
    refreshBtn.addEventListener('click', () => loadSupplierCreditsData());
    head.appendChild(refreshBtn);
    panel.appendChild(head);

    if (creditState.error) {
      panel.appendChild(el(doc, 'div', 'tt-m07-card is-error', creditState.error));
    }

    // Always render Fail-Closed / Sync Banner prominently when present!
    renderCreditSheetBanner(panel);

    // Hero Summary Card (M07-09): Tổng còn dư NCC + badge 2027 + 3 horizontal metrics Đầu kỳ | Tăng | Đã trừ
    const sum = creditState.companyWideSummary || {};
    const heroCard = el(doc, 'div', 'tt-m07-card');
    heroCard.setAttribute('data-ct-company-summary', 'true');

    const heroTop = el(doc, 'div', 'tt-m07-header-row');
    heroTop.appendChild(el(doc, 'div', 'tt-m07-kpi-lbl', 'Tổng còn dư NCC'));
    heroTop.appendChild(el(doc, 'span', 'tt-m07-status-pill is-green', '2027'));
    heroCard.appendChild(heroTop);

    const heroRem = el(doc, 'div', 'tt-m07-kpi-hero-lg', formatFundVnd(sum.totalRemainingVnd || 0));
    heroRem.setAttribute('data-ct-kpi', 'totalRemainingVnd');
    heroRem.style.marginTop = '4px';
    heroCard.appendChild(heroRem);
    heroCard.appendChild(el(doc, 'hr', 'tt-m07-divider'));

    const hero3 = el(doc, 'div', 'tt-m07-metrics-3');
    const mkH3 = (key, lbl, val) => {
      const c = el(doc, 'div', 'tt-m07-metric-cell');
      c.appendChild(el(doc, 'div', 'tt-m07-metric-k', lbl));
      const vEl = el(doc, 'div', 'tt-m07-metric-v', formatFundVnd(val || 0));
      vEl.setAttribute('data-ct-kpi', key);
      c.appendChild(vEl);
      return c;
    };
    hero3.append(
      mkH3('totalOpeningVnd', 'Đầu kỳ', sum.totalOpeningVnd || 0),
      mkH3('totalAdditionsVnd', 'Tăng', sum.totalAdditionsVnd || 0),
      mkH3('totalAllocatedVnd', 'Đã trừ', sum.totalAllocatedVnd || 0)
    );
    heroCard.appendChild(hero3);
    panel.appendChild(heroCard);

    // 2 Horizontal Status Tiles (M07-09): Chờ duyệt (cam) | Sắp hết hạn <= 30 ngày (đỏ)
    const pendingProposals = (creditState.proposals || []).filter((p) => p && p.status === 'pending_approval');
    const pendingCount = Number(sum.pendingProposalsCount ?? pendingProposals.length ?? 0);
    const expiringCount = Number(sum.expiringSoonCount ?? (creditState.credits || []).filter((c) => isCreditExpiringSoonUi(c)).length);

    const statusPair = el(doc, 'div', 'tt-m07-status-pair');

    const pendTile = el(doc, 'button', `tt-m07-status-tile is-amber${state.ctShowPendingList ? ' is-active' : ''}`);
    pendTile.type = 'button';
    pendTile.setAttribute('data-ct-status-tile', 'pending');
    const pLeft = el(doc, 'div');
    pLeft.appendChild(el(doc, 'div', 'tt-m07-status-tile-lbl', 'Chờ duyệt'));
    const pNum = el(doc, 'span', 'tt-m07-status-tile-num is-amber', String(pendingCount));
    pNum.setAttribute('data-ct-kpi', 'pendingProposalsCount');
    pendTile.append(pLeft, pNum);
    pendTile.addEventListener('click', () => {
      state.ctShowPendingList = !state.ctShowPendingList;
      renderCreditOffsetPanel();
    });

    const expTile = el(doc, 'button', `tt-m07-status-tile${state.ctExpiringOnly ? ' is-active' : ''}`);
    expTile.type = 'button';
    expTile.setAttribute('data-ct-status-tile', 'expiring');
    const eLeft = el(doc, 'div');
    eLeft.append(
      el(doc, 'div', 'tt-m07-status-tile-lbl', 'Sắp hết hạn'),
      el(doc, 'div', 'tt-m07-status-tile-sub', '<= 30 ngày')
    );
    const eNum = el(doc, 'span', 'tt-m07-status-tile-num is-red', String(expiringCount));
    eNum.setAttribute('data-ct-kpi', 'expiringSoonCount');
    expTile.append(eLeft, eNum);
    expTile.addEventListener('click', () => {
      state.ctExpiringOnly = !state.ctExpiringOnly;
      renderCreditOffsetPanel();
    });

    statusPair.append(pendTile, expTile);
    panel.appendChild(statusPair);

    // 2 Horizontal Action Buttons: + Tạo khoản dư (Founder/KTTH BN) | Đề xuất cấn trừ (KTTT BL+BN / Founder / KTTH)
    if (canCreateSupplierCredits || canProposeSupplierCredits) {
      const act2 = el(doc, 'div', 'tt-m07-actions-2');
      if (!canCreateSupplierCredits || !canProposeSupplierCredits) {
        act2.style.gridTemplateColumns = '1fr';
      }
      if (canCreateSupplierCredits) {
        const createBtn = el(doc, 'button', 'tt-m07-btn is-primary', '+ Tạo khoản dư');
        createBtn.type = 'button';
        createBtn.setAttribute('data-ct-action', 'open-create');
        createBtn.addEventListener('click', () => openCreateSupplierCreditModal(state.ctSupplierCode !== 'all' ? state.ctSupplierCode : ''));
        act2.appendChild(createBtn);
      }
      if (canProposeSupplierCredits) {
        const proposeBtn = el(doc, 'button', 'tt-m07-btn', 'Đề xuất cấn trừ');
        proposeBtn.type = 'button';
        proposeBtn.setAttribute('data-ct-action', 'open-propose');
        proposeBtn.addEventListener('click', () => openProposeCreditOffsetModal(null));
        act2.appendChild(proposeBtn);
      }
      panel.appendChild(act2);
    }

    // Search + Bộ lọc Row (M07-09)
    const searchRow = el(doc, 'div', 'tt-m07-search-row');
    const sWrap = el(doc, 'div', 'tt-m07-search-wrap');
    const sIcon = el(doc, 'span', 'tt-m07-search-icon');
    sIcon.appendChild(makeAgKkInlineSvg('search'));
    const qInput = doc.createElement('input');
    qInput.type = 'search';
    qInput.className = 'tt-m07-search-input';
    qInput.placeholder = 'Tìm mã NCC, mã CT, mã đơn';
    qInput.value = state.ctQuery;
    qInput.setAttribute('data-ct-search', 'true');
    qInput.addEventListener('input', () => {
      state.ctQuery = qInput.value;
      renderCreditOffsetPanel();
    });
    sWrap.append(sIcon, qInput);

    const filterBtn = el(doc, 'button', 'tt-m07-btn is-sm', 'Bộ lọc');
    filterBtn.type = 'button';
    filterBtn.addEventListener('click', () => {
      state.ctFilterOpen = !state.ctFilterOpen;
      renderCreditOffsetPanel();
    });
    searchRow.append(sWrap, filterBtn);
    panel.appendChild(searchRow);

    if (state.ctFilterOpen) {
      const fBar = el(doc, 'div', 'tt-m07-filter-bar');
      const typeFilterSel = doc.createElement('select');
      typeFilterSel.className = 'tt-m07-select-inline';
      const allTypeOpt = doc.createElement('option');
      allTypeOpt.value = 'all';
      allTypeOpt.textContent = 'Tất cả loại khoản dư';
      typeFilterSel.appendChild(allTypeOpt);
      for (const opt of SUPPLIER_CREDIT_TYPE_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (state.ctTypeFilter === opt.value) o.selected = true;
        typeFilterSel.appendChild(o);
      }
      typeFilterSel.addEventListener('change', () => {
        state.ctTypeFilter = typeFilterSel.value;
        renderCreditOffsetPanel();
      });
      fBar.appendChild(typeFilterSel);
      panel.appendChild(fBar);
    }

    // Group filtered credits strictly by supplierCode (legal entity isolation!)
    const qFold = normalizeFold(state.ctQuery);
    const filteredCredits = (creditState.credits || []).filter((c) => {
      if (!c) return false;
      if (state.ctSupplierCode !== 'all' && c.supplierCode !== state.ctSupplierCode) return false;
      if (state.ctTypeFilter !== 'all' && c.creditType !== state.ctTypeFilter) return false;
      if (state.ctExpiringOnly && !isCreditExpiringSoonUi(c)) return false;
      if (qFold && !normalizeFold(`${c.creditCode} ${c.supplierCode} ${c.supplierName} ${c.sourceOrderCode} ${c.note}`).includes(qFold)) {
        return false;
      }
      return true;
    });

    const groupedBySup = new Map();
    for (const c of filteredCredits) {
      const code = String(c.supplierCode || 'KHAC').toUpperCase();
      if (!groupedBySup.has(code)) {
        groupedBySup.set(code, {
          supplierCode: code,
          supplierName: c.supplierName || code,
          remainingVnd: 0,
          hasExpiringSoon: false,
          credits: []
        });
      }
      const g = groupedBySup.get(code);
      g.remainingVnd += Number(c.remainingVnd ?? c.availableRemainingVnd ?? 0);
      if (isCreditExpiringSoonUi(c)) g.hasExpiringSoon = true;
      g.credits.push(c);
    }
    const supplierGroups = Array.from(groupedBySup.values());

    // Section: Theo nhà cung cấp (M07-09)
    const secHead = el(doc, 'div', 'tt-m07-sec-head');
    secHead.appendChild(el(doc, 'h3', 'tt-m07-sec-title', 'Theo nhà cung cấp'));
    secHead.appendChild(el(doc, 'span', 'tt-m07-sec-count', `${supplierGroups.length} NCC`));
    panel.appendChild(secHead);

    const supListWrap = el(doc, 'div', 'tt-m07-card-list');
    supListWrap.setAttribute('data-ct-by-supplier', 'true');
    supListWrap.setAttribute('data-ct-ledger-table', 'true');

    if (creditState.loading) {
      supListWrap.appendChild(el(doc, 'div', 'tt-m07-card tt-ol-meta-hint', 'Đang tải danh sách khoản dư NCC...'));
    } else if (!supplierGroups.length) {
      supListWrap.appendChild(el(doc, 'div', 'tt-m07-card tt-ol-meta-hint', 'Chưa có khoản dư NCC nào khớp bộ lọc.'));
    } else {
      for (const grp of supplierGroups) {
        const primaryCredit = grp.credits[0];
        const card = el(doc, 'div', 'tt-m07-card');
        card.setAttribute('data-ct-supplier-card', grp.supplierCode);
        if (primaryCredit?.creditCode) {
          card.setAttribute('data-ct-credit-row', primaryCredit.creditCode);
        }

        const cHead = el(doc, 'div', 'tt-m07-card-head');
        cHead.style.marginBottom = '3px';
        cHead.appendChild(el(doc, 'div', 'tt-m07-card-title', grp.supplierName));
        if (grp.hasExpiringSoon) {
          cHead.appendChild(el(doc, 'span', 'tt-m07-status-pill is-amber', 'Sắp hết hạn'));
        }
        card.appendChild(cHead);

        const codesLine = el(doc, 'div', 'tt-m07-page-sub');
        const codeListText = grp.credits.map((x) => x.creditCode).join(', ');
        codesLine.textContent = `${codeListText} · ${grp.supplierCode}`;
        card.appendChild(codesLine);

        // Hidden markers for additional credit codes in the same NCC if >1
        if (grp.credits.length > 1) {
          const extraWrap = el(doc, 'div');
          extraWrap.style.display = 'flex';
          extraWrap.style.flexWrap = 'wrap';
          extraWrap.style.gap = '6px';
          extraWrap.style.marginTop = '6px';
          for (const cr of grp.credits) {
            const chip = el(doc, 'button', 'tt-m07-btn is-sm', `${cr.creditCode}: ${formatFundVnd(cr.remainingVnd)}`);
            chip.type = 'button';
            chip.setAttribute('data-ct-credit-row', cr.creditCode);
            chip.addEventListener('click', () => {
              state.ctDetailCreditCode = cr.creditCode;
              renderCreditOffsetPanel();
            });
            extraWrap.appendChild(chip);
          }
          card.appendChild(extraWrap);
        }

        const botRow = el(doc, 'div', 'tt-m07-header-row');
        botRow.style.marginTop = '10px';
        const leftRem = el(doc, 'div');
        leftRem.append(
          el(doc, 'div', 'tt-m07-metric-k', 'Còn dư'),
          el(doc, 'div', 'tt-m07-kpi-hero', formatFundVnd(grp.remainingVnd))
        );
        const rightBox = el(doc, 'div');
        rightBox.style.display = 'flex';
        rightBox.style.flexDirection = 'column';
        rightBox.style.alignItems = 'flex-end';
        rightBox.style.gap = '4px';
        rightBox.appendChild(el(doc, 'span', 'tt-m07-metric-k', `${grp.credits.length} khoản dư`));
        const detBtn = el(doc, 'button', 'tt-m07-btn is-sm', 'Chi tiết');
        detBtn.type = 'button';
        detBtn.setAttribute('data-ct-open-detail', primaryCredit.creditCode);
        detBtn.addEventListener('click', () => {
          state.ctDetailCreditCode = primaryCredit.creditCode;
          renderCreditOffsetPanel();
        });
        rightBox.appendChild(detBtn);
        botRow.append(leftRem, rightBox);
        card.appendChild(botRow);

        supListWrap.appendChild(card);
      }
    }
    panel.appendChild(supListWrap);

    // Bar: Đề xuất chờ duyệt (M07-09) + expandable/actionable approval list
    const filteredProposals = (creditState.proposals || []).filter((p) => (
      state.ctSupplierCode === 'all' || p.supplierCode === state.ctSupplierCode
    ));
    const pendBar = el(doc, 'div', 'tt-m07-card');
    pendBar.setAttribute('data-ct-proposals-table', 'true');
    const pbHead = el(doc, 'div', 'tt-m07-header-row');
    const pbLeft = el(doc, 'div');
    pbLeft.appendChild(el(doc, 'div', 'tt-m07-card-title', 'Đề xuất chờ duyệt'));
    pbLeft.appendChild(
      el(doc, 'div', 'tt-m07-page-sub', `${pendingCount} hồ sơ · kiểm mã đơn và chứng từ`)
    );
    const viewPendBtn = el(doc, 'button', 'tt-m07-btn is-sm', state.ctShowPendingList ? 'Thu gọn' : 'Xem');
    viewPendBtn.type = 'button';
    viewPendBtn.setAttribute('data-ct-action', 'toggle-proposals');
    viewPendBtn.addEventListener('click', () => {
      state.ctShowPendingList = !state.ctShowPendingList;
      renderCreditOffsetPanel();
    });
    pbHead.append(pbLeft, viewPendBtn);
    pendBar.appendChild(pbHead);

    // Show actionable pending rows immediately when pending proposals exist or user clicked Xem
    if (state.ctShowPendingList || pendingProposals.length > 0) {
      const listToShow = state.ctShowPendingList ? filteredProposals : pendingProposals;
      if (listToShow.length > 0) {
        pendBar.appendChild(el(doc, 'hr', 'tt-m07-divider'));
        const pList = el(doc, 'div', 'tt-m07-card-list');
        for (const p of listToShow) {
          const pRow = el(doc, 'div', 'tt-m07-header-row');
          pRow.style.flexWrap = 'wrap';
          pRow.setAttribute('data-ct-proposal-row', p.proposalId);

          const pInfo = el(doc, 'div');
          pInfo.appendChild(el(doc, 'strong', '', `${p.creditCode} → ${p.targetOrderCode}`));
          const stLbl = p.status === 'approved'
            ? 'Đã duyệt'
            : (p.status === 'rejected' ? 'Đã từ chối' : 'Chờ duyệt · Chưa trừ số dư');
          pInfo.appendChild(el(doc, 'div', 'tt-m07-page-sub', `${p.supplierCode} · ${formatFundVnd(p.amountVnd)} · ${stLbl}`));

          const pActs = el(doc, 'div');
          pActs.style.display = 'inline-flex';
          pActs.style.alignItems = 'center';
          pActs.style.gap = '6px';
          if (p.status === 'pending_approval') {
            if (canApproveSupplierCredits) {
              const appBtn = el(doc, 'button', 'tt-m07-btn is-primary is-sm', 'Duyệt');
              appBtn.type = 'button';
              appBtn.setAttribute('data-ct-action', 'approve-proposal');
              appBtn.setAttribute('data-ct-proposal-id', p.proposalId);
              appBtn.addEventListener('click', () => handleCreditProposalDecision(p.proposalId, 'approve'));

              const rejBtn = el(doc, 'button', 'tt-m07-btn is-sm', 'Từ chối');
              rejBtn.type = 'button';
              rejBtn.setAttribute('data-ct-action', 'reject-proposal');
              rejBtn.setAttribute('data-ct-proposal-id', p.proposalId);
              rejBtn.addEventListener('click', () => handleCreditProposalDecision(p.proposalId, 'reject'));

              pActs.append(appBtn, rejBtn);
            } else {
              pActs.appendChild(el(doc, 'span', 'tt-m07-status-pill is-amber', 'Chờ KT Tổng hợp duyệt'));
            }
          } else {
            pActs.appendChild(el(doc, 'span', `tt-m07-status-pill ${p.status === 'approved' ? 'is-green' : 'is-gray'}`, stLbl));
          }
          pRow.append(pInfo, pActs);
          pList.appendChild(pRow);
        }
        pendBar.appendChild(pList);
      }
    }
    panel.appendChild(pendBar);

    // Collapsible Footer Row: Đồng bộ Sheet 2027 & lịch sử > (M07-09)
    const syncDetails = doc.createElement('details');
    syncDetails.className = 'tt-m07-sync-details';
    syncDetails.setAttribute('data-ct-sync-panel', 'true');
    if (creditState.sheetSyncBanner) syncDetails.open = true;

    const syncSum = doc.createElement('summary');
    syncSum.className = 'tt-m07-sync-summary';
    syncSum.append(el(doc, 'span', '', 'Đồng bộ Sheet 2027 & lịch sử'), makeAgKkInlineSvg('chevron-right'));
    syncDetails.appendChild(syncSum);

    const syncBody = el(doc, 'div', 'tt-m07-sync-body');
    syncBody.appendChild(
      el(doc, 'div', 'tt-ol-meta-hint', 'Đối chiếu số dư đầu kỳ Sheet Cấn trừ 2027 (bảo toàn cột E, chỉ ghi ngược cột J:M, không tạo dòng tiền ngân hàng ảo).')
    );
    const syncBtns = el(doc, 'div', 'tt-m07-actions-2');
    if (!canApproveSupplierCredits) syncBtns.style.gridTemplateColumns = '1fr';

    const previewSheetBtn = el(
      doc,
      'button',
      'tt-m07-btn is-sm',
      creditState.sheetSyncLoading ? 'Đang kết nối Sheet...' : 'Xem trước Sheet 2027'
    );
    previewSheetBtn.type = 'button';
    previewSheetBtn.setAttribute('data-ct-action', 'sync-sheet-preview');
    previewSheetBtn.disabled = creditState.sheetSyncLoading;
    previewSheetBtn.addEventListener('click', () => handleSyncCreditSheet2027({ dryRun: true }));
    syncBtns.appendChild(previewSheetBtn);

    if (canApproveSupplierCredits) {
      const syncSheetBtn = el(
        doc,
        'button',
        'tt-m07-btn is-primary is-sm',
        creditState.sheetSyncLoading ? 'Đang đồng bộ...' : 'Đồng bộ Sheet 2027'
      );
      syncSheetBtn.type = 'button';
      syncSheetBtn.setAttribute('data-ct-action', 'sync-sheet-2027');
      syncSheetBtn.disabled = creditState.sheetSyncLoading;
      syncSheetBtn.addEventListener('click', () => handleSyncCreditSheet2027({ dryRun: false }));
      syncBtns.appendChild(syncSheetBtn);
    }

    syncBody.appendChild(syncBtns);
    syncDetails.appendChild(syncBody);
    panel.appendChild(syncDetails);

    creditOffsetSlot.appendChild(panel);
  }

  function renderAll() {
    renderKpis();
    renderSyncAccordionControls();
    renderPrefixAuditPanel();
    render4TabSyncPanel();
    renderModeBar();
    renderDirectoryFilters();
    renderCommit2027Panel();
    renderUnpricedPanel();
    renderFundVoucherPanel();
    renderCreditOffsetPanel();
    const isDirectoryLike = state.mode === 'directory' || state.mode === 'commit_top_acc' || state.mode === 'ambiguous';
    if (syncAccordionHost) {
      syncAccordionHost.hidden = !isDirectoryLike;
    }
    if (state.mode === 'ambiguous') {
      renderAmbiguousQueue();
    } else if (state.mode === 'commit_2027' || state.mode === 'fund_voucher' || state.mode === 'credit_offset' || state.mode === 'unpriced') {
      metaRow.innerHTML = '';
      bodySlot.innerHTML = '';
      pagerSlot.innerHTML = '';
    } else {
      renderDirectoryList();
    }
  }

  function buildModalShell(titleText, { wide = false, hideFooter = false, detailV2 = false } = {}) {
    closeModal();
    const backdrop = el(doc, 'div', 'tt-ol-modal-backdrop');
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });

    const modal = el(doc, 'div', `tt-ol-modal${wide ? ' is-wide' : ''}${detailV2 ? ' tt-sup-detail-v2-modal' : ''}`);
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', titleText);
    if (detailV2) modal.setAttribute('data-sup-detail-modal-v2', 'true');

    const mHead = el(doc, 'div', 'tt-ol-modal-head');
    mHead.appendChild(el(doc, 'h2', 'tt-ol-modal-title', titleText));
    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm tt-sup-modal-close-x');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Đóng hộp thoại');
    closeBtn.setAttribute('data-sup-modal-close', 'true');
    closeBtn.appendChild(createSvgIcon(doc, 'close'));
    closeBtn.addEventListener('click', closeModal);
    mHead.appendChild(closeBtn);
    modal.appendChild(mHead);

    const mBody = el(doc, 'div', 'tt-ol-modal-body');
    const mFoot = el(doc, 'div', 'tt-ol-modal-foot');
    modal.appendChild(mBody);
    if (!hideFooter) {
      modal.appendChild(mFoot);
    }

    backdrop.appendChild(modal);
    doc.body.appendChild(backdrop);
    activeModal = backdrop;
    return { backdrop, modal, mBody, mFoot };
  }

  /* ==================== #18: CODE MAPPING PREVIEW MODAL (READ-ONLY, NEVER TOUCHES COL A) ==================== */

  function openCodeMappingPreviewModal() {
    const { modal, mBody, mFoot } = buildModalShell('Xem trước ánh xạ mã NCC (100% đầy đủ)', { wide: true });
    modal.setAttribute('data-code-mapping-preview-modal', 'true');

    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        'Chế độ xem trước đối chiếu 100% danh mục ID cơ sở <-> mã cũ <-> mã mới (không cắt 200 dòng). CHƯA đụng cột A file Nguồn hàng (MÃ NỘI BỘ giữ nguyên 100%).'
      )
    );

    const ctrlRow = el(doc, 'div', 'tt-ol-head-actions');
    ctrlRow.style.justifyContent = 'space-between';
    ctrlRow.style.flexWrap = 'wrap';
    ctrlRow.style.gap = '8px';
    ctrlRow.style.marginBottom = '8px';

    const searchInp = doc.createElement('input');
    searchInp.type = 'search';
    searchInp.className = 'tt-ol-input';
    searchInp.style.flex = '1 1 220px';
    searchInp.placeholder = 'Lọc nhanh theo tên cơ sở, ID cơ sở, mã cũ hoặc mã mới...';
    searchInp.setAttribute('data-code-mapping-search', 'true');

    const pilotLbl = el(doc, 'label', 'tt-ol-checkbox-row');
    pilotLbl.style.margin = '0';
    const pilotCb = doc.createElement('input');
    pilotCb.type = 'checkbox';
    pilotCb.checked = false;
    pilotCb.setAttribute('data-code-mapping-show-pilot', 'true');
    pilotLbl.append(pilotCb, el(doc, 'span', '', 'Hiện cả hồ sơ Pilot'));

    const exportCsvBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Xuất CSV đầy đủ (0 NCC thật)');
    exportCsvBtn.type = 'button';
    exportCsvBtn.setAttribute('data-action', 'export-code-mapping-csv');

    ctrlRow.append(searchInp, pilotLbl, exportCsvBtn);
    mBody.appendChild(ctrlRow);

    const statusEl = el(doc, 'div', 'tt-ol-meta-count', 'Đang tạo bảng xem trước ánh xạ mã NCC...');
    const tableHost = el(doc, 'div');
    mBody.append(statusEl, tableHost);

    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeModal);
    mFoot.appendChild(closeBtn);

    const statusLabels = {
      ALREADY_MAPPED: 'Đã có mã ngắn',
      READY_TO_ASSIGN: 'Sẵn sàng cấp',
      DUPLICATE_FACILITY: 'Trùng ID cơ sở',
      MISSING_FACILITY: 'Thiếu ID cơ sở'
    };

    let latestPreview = null;

    function triggerDownloadCsv(csvText, filename) {
      try {
        const win = doc.defaultView || globalThis.window;
        if (win && typeof win.Blob === 'function' && win.URL && typeof win.URL.createObjectURL === 'function') {
          const blob = new win.Blob(['\uFEFF' + csvText], { type: 'text/csv;charset=utf-8;' });
          const url = win.URL.createObjectURL(blob);
          const a = doc.createElement('a');
          a.href = url;
          a.download = filename;
          doc.body.appendChild(a);
          a.click();
          if (a.parentNode) a.parentNode.removeChild(a);
          setTimeout(() => win.URL.revokeObjectURL?.(url), 1000);
          return true;
        }
      } catch (_) {}
      return false;
    }

    exportCsvBtn.addEventListener('click', async () => {
      try {
        let csvStr = '';
        let count = 0;
        if (client && typeof client.exportSupplierDirectoryFull === 'function') {
          const res = await client.exportSupplierDirectoryFull({ includePilot: pilotCb.checked });
          if (res?.csv) {
            csvStr = String(res.csv);
            count = Number(res.totalCount || 0);
          }
        }
        if (!csvStr) {
          const byCode = new Map(suppliers.map((s) => [s.supplierCode, s]));
          const sourceForCsv = Array.isArray(latestPreview?.rows) && latestPreview.rows.length > 0
            ? latestPreview.rows.map((r) => ({
                ...(byCode.get(r.supplierCode) || {}),
                supplierCode: r.supplierCode || r.legacyCode || '',
                shortSupplierCode: r.proposedShortCode || '',
                facilityId: r.facilityId || '',
                name: r.supplierName || '',
                serviceType: r.serviceType || byCode.get(r.supplierCode)?.serviceType || 'hotel',
                region: r.region || byCode.get(r.supplierCode)?.location || '',
                priceSheetUrl: r.productLink || byCode.get(r.supplierCode)?.priceSheetUrl || '',
                isPilot: r.isPilot === true
              }))
            : suppliers;
          const built = buildSupplierFullDirectoryCsv(sourceForCsv, { includePilot: pilotCb.checked });
          csvStr = built.csv;
          count = built.rowCount;
        }
        triggerDownloadCsv(csvStr, `danh-muc-ncc-day-du-${count}.csv`);
        toast(`Đã xuất CSV đầy đủ ${count} nhà cung cấp.`, 'success');
      } catch (err) {
        toast(err?.message || 'Không thể xuất CSV danh mục NCC.', 'error');
      }
    });

    function renderPreviewTable(preview) {
      latestPreview = preview;
      const allRows = Array.isArray(preview?.rows) ? preview.rows : [];
      const realRows = allRows.filter((r) => r.isPilot !== true && !isPilotSupplierClient({ supplierCode: r.supplierCode, shortSupplierCode: r.proposedShortCode }));
      const baseRows = pilotCb.checked ? allRows : realRows;
      const q = normalizeFold(searchInp.value || '');
      const visibleRows = q
        ? baseRows.filter((r) => normalizeFold(`${r.supplierName || ''} ${r.facilityId || ''} ${r.legacyCode || ''} ${r.supplierCode || ''} ${r.proposedShortCode || ''}`).includes(q))
        : baseRows;

      exportCsvBtn.textContent = `Xuất CSV đầy đủ (${realRows.length} NCC thật)`;
      statusEl.textContent = `Đang hiện ${visibleRows.length}/${baseRows.length} NCC (100%, không cắt 200 dòng) · Trùng ID cơ sở: ${preview?.duplicateCount || 0} · Thiếu ID cơ sở: ${preview?.missingFacilityCount || 0} · Cột A Nguồn hàng: Chưa đụng.`;
      tableHost.innerHTML = '';

      if (visibleRows.length === 0) {
        tableHost.appendChild(el(doc, 'div', 'tt-ol-state-box', 'Không có nhà cung cấp nào khớp bộ lọc hiện tại.'));
        return;
      }

      const wrap = el(doc, 'div', 'tt-import-preview-wrap');
      const tbl = el(doc, 'table', 'tt-import-table');
      tbl.setAttribute('data-code-mapping-table', 'true');
      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      for (const h of ['Tên cơ sở', 'ID cơ sở', 'Mã cũ', 'Mã mới', 'Trạng thái']) {
        hr.appendChild(el(doc, 'th', '', h));
      }
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tb = doc.createElement('tbody');
      for (const r of visibleRows) {
        const tr = doc.createElement('tr');
        tr.appendChild(el(doc, 'td', '', r.supplierName || '—'));
        tr.appendChild(el(doc, 'td', '', r.facilityId || 'Chưa gắn'));
        tr.appendChild(el(doc, 'td', '', r.legacyCode || '—'));
        tr.appendChild(el(doc, 'td', 'tt-sup-code', r.proposedShortCode || '—'));
        tr.appendChild(el(doc, 'td', '', statusLabels[r.status] || r.status || '—'));
        tb.appendChild(tr);
      }
      tbl.appendChild(tb);
      wrap.appendChild(tbl);
      tableHost.appendChild(wrap);
    }

    searchInp.addEventListener('input', () => {
      if (latestPreview) renderPreviewTable(latestPreview);
    });
    pilotCb.addEventListener('change', () => {
      if (latestPreview) renderPreviewTable(latestPreview);
    });

    (async () => {
      try {
        let preview = null;
        if (client && typeof client.previewSupplierCodeMapping === 'function') {
          preview = await client.previewSupplierCodeMapping({ includePilot: true });
        } else {
          preview = buildClientSupplierCodeMappingPreview(suppliers);
        }
        if (destroyed || !activeModal) return;
        renderPreviewTable(preview);
      } catch (_) {
        if (destroyed || !activeModal) return;
        renderPreviewTable(buildClientSupplierCodeMappingPreview(suppliers));
      }
    })();
  }

  /* ==================== T30-M07: 7 NCC VÉ DRY-RUN PREVIEW (NCC DỊCH VỤ & EMAIL) ==================== */

  function openServiceSuppliersSyncPreviewModal() {
    const { modal, mBody, mFoot } = buildModalShell('Xem trước 7 NCC Vé (NCC DỊCH VỤ & EMAIL)', { wide: true });
    modal.setAttribute('data-service-suppliers-sync-modal', 'true');

    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        'Chế độ xem trước an toàn (dryRun: true) từ tab NCC DỊCH VỤ & EMAIL NHÀ CUNG CẤP. Tuyệt đối KHÔNG tự động ghi thật hay tạo mã NCC khi chưa có Founder duyệt.'
      )
    );

    const statusEl = el(doc, 'div', 'tt-ol-meta-count', 'Đang tải xem trước 7 NCC Vé...');
    const contentHost = el(doc, 'div');
    mBody.append(statusEl, contentHost);

    let previewData = null;

    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeModal);

    const exportCsvBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Xuất CSV');
    exportCsvBtn.type = 'button';
    exportCsvBtn.setAttribute('data-service-sync-action', 'export-csv');
    exportCsvBtn.disabled = true;
    exportCsvBtn.addEventListener('click', () => {
      if (!previewData) return;
      const items = Array.isArray(previewData.servicePendingManualVerify)
        ? previewData.servicePendingManualVerify
        : (Array.isArray(previewData.pendingApproveList)
          ? previewData.pendingApproveList
          : (Array.isArray(previewData.ticketSuppliers) ? previewData.ticketSuppliers : (Array.isArray(previewData.rows) ? previewData.rows : [])));
      const headers = ['STT', 'Tên NCC', 'Loại dịch vụ', 'Mã đề xuất / Hiện có', 'Trạng thái duyệt', 'Email To', 'Ghi chú'];
      const lines = [headers.join(',')];
      items.forEach((it, idx) => {
        lines.push([
          idx + 1,
          it.supplierName || it.name || '',
          it.serviceType || 'ticket',
          it.supplierCode || it.proposedCode || 'Chờ cấp ID Live',
          it.status || it.approvalStatus || 'Chờ Founder duyệt',
          it.bookingEmail || it.rawTo || '',
          it.message || it.note || ''
        ].map(escapeCsvCell).join(','));
      });
      try {
        const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = doc.createElement('a');
        a.href = url;
        a.download = `XemTruoc_7_NCC_Ve_${new Date().toISOString().slice(0, 10)}.csv`;
        doc.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 1500);
        toast(`Đã xuất CSV xem trước (${items.length} NCC vé).`, 'success');
      } catch (err) {
        toast(err?.message || 'Không thể xuất CSV xem trước 7 NCC Vé.', 'error');
      }
    });

    const applySyncBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Duyệt cấp mã & ghi về Sheet');
    applySyncBtn.type = 'button';
    applySyncBtn.setAttribute('data-service-sync-action', 'apply-sync');
    applySyncBtn.disabled = true;
    applySyncBtn.addEventListener('click', async () => {
      if (!client || typeof client.syncServiceSuppliersTwoWay !== 'function') return;
      applySyncBtn.disabled = true;
      applySyncBtn.textContent = 'Đang cấp mã & ghi Sheet...';
      try {
        const res = await client.syncServiceSuppliersTwoWay({
          dryRun: false,
          founderApproved: true
        });
        if (!res || res.ok === false) {
          throw new Error(res?.message || res?.error || 'Đồng bộ 7 NCC Vé thất bại.');
        }
        toast(
          `Đã cấp mã/ID cho ${Number(res.approvedCount || 0)} NCC dịch vụ & ghi về Sheet (${Number(res.writebackAppliedCount || 0)} vùng cập nhật).`,
          'success'
        );
        closeModal();
        await loadSuppliers();
      } catch (err) {
        toast(err?.message || 'Không thể duyệt cấp mã 7 NCC Vé (chỉ Founder được thực thi).', 'error');
        applySyncBtn.disabled = false;
        applySyncBtn.textContent = 'Duyệt cấp mã & ghi về Sheet';
      }
    });

    mFoot.append(closeBtn, exportCsvBtn);
    if (canSync4TabSheet && typeof client?.syncServiceSuppliersTwoWay === 'function') {
      mFoot.appendChild(applySyncBtn);
    }

    function renderPreview(res) {
      previewData = res || {};
      const pendingItems = Array.isArray(res?.servicePendingManualVerify)
        ? res.servicePendingManualVerify
        : (Array.isArray(res?.pendingApproveList)
          ? res.pendingApproveList
          : (Array.isArray(res?.ticketSuppliers)
            ? res.ticketSuppliers
            : (Array.isArray(res?.toCreate) ? res.toCreate : (Array.isArray(res?.rows) ? res.rows : []))));
      const emailUpdates = Array.isArray(res?.emailUpdatesToWeb) ? res.emailUpdatesToWeb.length : Number(res?.emailUpdateCount || 0);
      const unmatchedCount = Array.isArray(res?.emailUnmatchedList) ? res.emailUnmatchedList.length : Number(res?.unmatchedCount || 0);

      statusEl.textContent = `Chờ Founder duyệt: ${pendingItems.length} NCC vé · Cập nhật Email đã xác minh: ${emailUpdates} · Chưa khớp / cảnh báo: ${unmatchedCount} · Ghi thật: CHƯA (dryRun).`;
      exportCsvBtn.disabled = pendingItems.length === 0;
      applySyncBtn.disabled = pendingItems.length === 0 && emailUpdates === 0;
      contentHost.innerHTML = '';

      if (pendingItems.length === 0) {
        contentHost.appendChild(el(doc, 'div', 'tt-ol-state-box', 'Không có NCC vé mới nào đang chờ duyệt hoặc chưa đọc được dữ liệu Sheet.'));
        return;
      }

      const wrap = el(doc, 'div', 'tt-import-preview-wrap');
      const tbl = el(doc, 'table', 'tt-import-table');
      tbl.setAttribute('data-service-sync-table', 'true');
      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      for (const h of ['Tên NCC Vé', 'Loại dịch vụ', 'Mã / Trạng thái', 'Email booking', 'Ghi chú']) {
        hr.appendChild(el(doc, 'th', '', h));
      }
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tb = doc.createElement('tbody');
      for (const it of pendingItems) {
        const tr = doc.createElement('tr');
        tr.appendChild(el(doc, 'td', '', String(it.supplierName || it.name || '—')));
        tr.appendChild(el(doc, 'td', '', SERVICE_TYPE_MAP[it.serviceType] || String(it.serviceType || 'Vé tham quan')));
        tr.appendChild(el(doc, 'td', '', String(it.statusLabel || it.approvalStatus || 'Chờ Founder duyệt')));
        tr.appendChild(el(doc, 'td', '', String(it.bookingEmail || it.rawTo || 'Chưa có')));
        tr.appendChild(el(doc, 'td', '', String(it.message || it.note || 'Loại trừ khỏi KS TOÀN QUỐC')));
        tb.appendChild(tr);
      }
      tbl.appendChild(tb);
      wrap.appendChild(tbl);
      contentHost.appendChild(wrap);
    }

    (async () => {
      try {
        if (!client || typeof client.previewServiceSuppliersSync !== 'function') {
          throw new Error('OpsClient chưa hỗ trợ previewServiceSuppliersSync.');
        }
        const res = await client.previewServiceSuppliersSync({ dryRun: true });
        if (destroyed || !activeModal) return;
        renderPreview(res);
      } catch (err) {
        if (destroyed || !activeModal) return;
        statusEl.textContent = err?.message || 'Không thể tải xem trước 7 NCC Vé.';
        contentHost.innerHTML = '';
        const errBox = el(doc, 'div', 'tt-ol-state-box is-error');
        errBox.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Chưa thể xem trước đồng bộ 7 NCC Vé'));
        errBox.appendChild(el(doc, 'div', '', err?.message || 'Vui lòng kiểm tra quyền truy cập Sheet nguồn.'));
        contentHost.appendChild(errBox);
      }
    })();
  }

  /* ==================== HOTEL DETAIL MOBILE V2 + INDEPENDENT FUND BLOCK (MỤC #19) + TAB GIÁ & NET V4 ==================== */

  function openSupplierDetailModal(sup, modalOpts = {}) {
    const shortCode = getDisplaySupplierCode(sup);
    // STRICTLY 1 close button (x) in header; hideFooter = true so NO duplicate "Đóng" button!
    const { mBody } = buildModalShell(sup.name || 'Chi tiết nhà cung cấp', {
      wide: true,
      hideFooter: true,
      detailV2: true
    });

    let latestBoardData = null;
    const canViewNetV4Tab = canAccessSupplierNetV4Ui(actor) && !isPaymentServiceOnlySupplierUi(sup);
    let activeDetailTab = (canViewNetV4Tab && modalOpts?.initialTab === 'net_v4') ? 'net_v4' : 'profile';

    // 1. Compact Mobile V2 Header (Short code, region, group badges, 1-line Email đặt phòng +n CC, Sửa hồ sơ; ZERO facilityId!)
    const headCard = el(doc, 'div', 'tt-sup-v2-head');
    headCard.setAttribute('data-sup-detail-v2-head', 'true');

    const headTop = el(doc, 'div', 'tt-sup-v2-head-top');
    const headInfo = el(doc, 'div', 'tt-sup-v2-head-info');

    const badgeLine = el(doc, 'div', 'tt-sup-v2-badges');
    const codeBadge = el(doc, 'span', 'tt-sup-code', shortCode);
    codeBadge.setAttribute('data-sup-short-code', shortCode);
    badgeLine.appendChild(codeBadge);
    if (sup.location) {
      badgeLine.appendChild(el(doc, 'span', 'tt-sup-v2-region', sup.location));
    }
    for (const fg of (Array.isArray(sup.fundGroups) ? sup.fundGroups : [])) {
      badgeLine.appendChild(el(doc, 'span', 'tt-sup-svc-pill', FUND_GROUP_LABELS[fg] || fg));
    }
    if (sup.legacyCommitVoucherPending) {
      badgeLine.appendChild(el(doc, 'span', 'tt-ol-badge st-waiting_supplier', 'Commit/Voucher (chờ đối chiếu)'));
    }
    if (sup.catalogHidden === true) {
      const hiddenBadge = el(doc, 'span', 'tt-ol-badge st-draft_unsent tt-sup-catalog-hidden-badge', 'Đang ẩn trên File Chuẩn');
      hiddenBadge.setAttribute('data-catalog-hidden-badge', '1');
      badgeLine.appendChild(hiddenBadge);
    }
    const psInfo = sup.priceSheetInfo || resolveClientPriceSheetStatus(sup);
    const psBadge = el(doc, 'span', psInfo.cls, psInfo.label);
    psBadge.setAttribute('data-price-sheet-status', psInfo.status);
    badgeLine.appendChild(psBadge);
    if (psInfo.status === SUPPLIER_PRICE_SHEET_STATUSES.HAS_PRICE_SHEET && psInfo.link) {
      const psLink = el(doc, 'a', 'tt-price-link', 'Mở bảng giá');
      psLink.href = psInfo.link;
      psLink.target = '_blank';
      psLink.rel = 'noopener noreferrer';
      psLink.setAttribute('data-price-sheet-link', 'true');
      badgeLine.appendChild(psLink);
    }
    headInfo.appendChild(badgeLine);

    // Strictly 1 single line for M11.09 dynamic 'Email đặt phòng' (hotel) vs 'Email đặt dịch vụ' (other) + '+n CC'
    const detailEmailLabels = getSupplierEmailFieldLabels(sup.serviceType);
    const ccCount = Array.isArray(sup.bookingCcEmails) ? sup.bookingCcEmails.length : 0;
    const emailValue = sup.bookingEmail
      ? `${sup.bookingEmail}${ccCount > 0 ? ` +${ccCount} CC` : ''}`
      : detailEmailLabels.emptyLabel;
    const emailLine = el(doc, 'div', 'tt-sup-v2-email-line');
    emailLine.setAttribute('data-sup-detail-email-line', 'true');
    emailLine.appendChild(el(doc, 'span', 'tt-sup-v2-email-lbl', `${detailEmailLabels.shortLabel}:`));
    emailLine.appendChild(
      el(doc, 'span', sup.bookingEmail ? 'tt-sup-v2-email-val' : 'tt-sup-email-empty', emailValue)
    );
    headInfo.appendChild(emailLine);

    // M35.01: Internal Supplier Phone Contact Block (verbatim text + clickable tel: links + Sao chép button; NEVER shown to CTV!)
    if (canViewSupplierPhoneInternal) {
      const buildPhoneLine = (labelText, rawPhoneStr, { needsReview = false, testAttr = 'primary' } = {}) => {
        const line = el(doc, 'div', 'tt-sup-v2-email-line');
        line.setAttribute('data-sup-detail-phone-line', testAttr);
        line.style.display = 'flex';
        line.style.flexWrap = 'wrap';
        line.style.alignItems = 'center';
        line.style.gap = '6px';
        line.appendChild(el(doc, 'span', 'tt-sup-v2-email-lbl', `${labelText}:`));
        if (rawPhoneStr) {
          const valSpan = el(doc, 'span', 'tt-sup-v2-email-val', rawPhoneStr);
          valSpan.setAttribute('data-sup-phone-raw', rawPhoneStr);
          line.appendChild(valSpan);
          const dialables = extractDialablePhonesUi(rawPhoneStr);
          for (const dItem of dialables) {
            const telLink = el(doc, 'a', 'tt-price-link', `Gọi ${dItem.display}`);
            telLink.href = `tel:${dItem.tel}`;
            telLink.setAttribute('data-sup-phone-tel', dItem.tel);
            line.appendChild(telLink);
          }
          const copyBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Sao chép');
          copyBtn.type = 'button';
          copyBtn.setAttribute('data-sup-phone-copy', testAttr);
          copyBtn.addEventListener('click', async () => {
            try {
              const clip = doc.defaultView?.navigator?.clipboard || globalThis.navigator?.clipboard;
              if (clip && typeof clip.writeText === 'function') {
                await clip.writeText(rawPhoneStr);
              }
              toast(`Đã sao chép SĐT: ${rawPhoneStr}`, 'success');
            } catch (_) {
              toast(`SĐT: ${rawPhoneStr}`, 'info');
            }
          });
          line.appendChild(copyBtn);
        } else {
          line.appendChild(el(doc, 'span', 'tt-sup-email-empty', 'Chưa có SĐT'));
        }
        if (needsReview) {
          const revBadge = el(doc, 'span', 'tt-ol-badge st-waiting_supplier', 'Cần rà SĐT');
          revBadge.setAttribute('data-sup-phone-needs-review', 'true');
          line.appendChild(revBadge);
        }
        return line;
      };
      const primaryPhone = String(sup.phoneRawText || sup.phone || '').trim();
      const commitPhone = String(sup.commitContactPhone || '').trim();
      headInfo.appendChild(
        buildPhoneLine('SĐT liên hệ', primaryPhone, { needsReview: sup.phoneNeedsReview === true, testAttr: 'primary' })
      );
      if (commitPhone && commitPhone !== primaryPhone) {
        headInfo.appendChild(
          buildPhoneLine('SĐT đầu mối Commit', commitPhone, { needsReview: false, testAttr: 'commit' })
        );
      }
    }

    // M35.03: Người phụ trách content (from COMMIT Col H, Q1=A & Q2=A — ZERO Unicode Emoji)
    const ownerLine = el(doc, 'div', 'tt-sup-v2-email-line');
    ownerLine.setAttribute('data-sup-content-owner-line', 'true');
    ownerLine.style.display = 'flex';
    ownerLine.style.flexWrap = 'wrap';
    ownerLine.style.alignItems = 'center';
    ownerLine.style.gap = '6px';
    ownerLine.appendChild(el(doc, 'span', 'tt-sup-v2-email-lbl', 'Người phụ trách content:'));
    const coSt = String(sup.contentOwnerStatus || 'unassigned');
    if (coSt === 'matched') {
      const displayLabel = sup.contentOwnerStaffId
        ? `${sup.contentOwnerName || sup.contentOwnerRaw} (${sup.contentOwnerStaffId})`
        : (sup.contentOwnerName || sup.contentOwnerRaw || 'Chưa phân công');
      const ownerVal = el(doc, 'span', 'tt-sup-v2-email-val', displayLabel);
      ownerVal.setAttribute('data-content-owner-status', 'matched');
      ownerLine.appendChild(ownerVal);
    } else if (coSt === 'staff_inactive_warning') {
      const ownerVal = el(doc, 'span', 'tt-sup-v2-email-val', sup.contentOwnerRaw || sup.contentOwnerName || '');
      ownerVal.setAttribute('data-content-owner-status', 'staff_inactive_warning');
      ownerLine.appendChild(ownerVal);
      const warnLabel = sup.contentOwnerWarning || (sup.contentOwnerStaffStatus === 'on_leave' ? 'Nhân viên tạm nghỉ' : 'Nhân viên đã nghỉ');
      const warnBadge = el(doc, 'span', 'tt-ol-badge st-waiting_supplier', warnLabel);
      warnBadge.setAttribute('data-content-owner-warning', sup.contentOwnerStaffStatus || 'resigned');
      ownerLine.appendChild(warnBadge);
    } else if (coSt === 'pending_verification') {
      if (sup.contentOwnerRaw) {
        ownerLine.appendChild(el(doc, 'span', 'tt-sup-v2-email-val', sup.contentOwnerRaw));
      }
      const pendBadge = el(doc, 'span', 'tt-ol-badge st-waiting_supplier', 'Chờ đối chiếu');
      pendBadge.setAttribute('data-content-owner-status', 'pending_verification');
      ownerLine.appendChild(pendBadge);
    } else {
      const emptyOwner = el(doc, 'span', 'tt-sup-email-empty', 'Chưa phân công');
      emptyOwner.setAttribute('data-content-owner-status', 'unassigned');
      ownerLine.appendChild(emptyOwner);
    }
    headInfo.appendChild(ownerLine);
    headTop.appendChild(headInfo);

    if (canCreateSupplier) {
      const editProfileBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm tt-sup-v2-edit-btn', 'Sửa hồ sơ');
      editProfileBtn.type = 'button';
      editProfileBtn.setAttribute('data-sup-detail-action', 'edit-profile');
      editProfileBtn.addEventListener('click', () => {
        openSupplierModal(sup, null, { boardData: latestBoardData });
      });
      headTop.appendChild(editProfileBtn);
    }
    headCard.appendChild(headTop);
    mBody.appendChild(headCard);

    // Detail Tab Bar: ONLY render Tab 'Giá & NET' when actor is Founder OR Product (K + AX) AND NOT Tingee!
    const profilePane = el(doc, 'div', 'tt-sup-detail-pane');
    profilePane.setAttribute('data-sup-detail-pane', 'profile');

    let netV4Pane = null;
    let activateDetailTab = null;

    if (canViewNetV4Tab) {
      const detailTabBar = el(doc, 'div', 'tt-sup-detail-tabs');
      detailTabBar.setAttribute('role', 'tablist');
      detailTabBar.setAttribute('data-sup-detail-tabs', 'true');

      const tabProfileBtn = el(doc, 'button', 'tt-sup-detail-tab', 'Hồ sơ NCC');
      tabProfileBtn.type = 'button';
      tabProfileBtn.setAttribute('role', 'tab');
      tabProfileBtn.setAttribute('data-sup-detail-tab', 'profile');

      const tabNetBtn = el(doc, 'button', 'tt-sup-detail-tab', 'Giá & NET');
      tabNetBtn.type = 'button';
      tabNetBtn.setAttribute('role', 'tab');
      tabNetBtn.setAttribute('data-sup-detail-tab', 'net_v4');

      netV4Pane = el(doc, 'section', 'tt-sup-detail-pane tt-netv4-pane');
      netV4Pane.setAttribute('data-sup-detail-pane', 'net_v4');
      netV4Pane.setAttribute('data-netv4-panel', 'true');

      activateDetailTab = (tabKey) => {
        activeDetailTab = tabKey === 'net_v4' ? 'net_v4' : 'profile';
        const isNet = activeDetailTab === 'net_v4';
        tabProfileBtn.className = `tt-sup-detail-tab${!isNet ? ' is-active' : ''}`;
        tabProfileBtn.setAttribute('aria-selected', !isNet ? 'true' : 'false');
        tabNetBtn.className = `tt-sup-detail-tab${isNet ? ' is-active' : ''}`;
        tabNetBtn.setAttribute('aria-selected', isNet ? 'true' : 'false');
        profilePane.hidden = isNet;
        netV4Pane.hidden = !isNet;
        if (isNet && !netV4State.loadedOnce && !netV4State.loading) {
          loadSupplierNetV4Rows();
        }
      };

      tabProfileBtn.addEventListener('click', () => activateDetailTab('profile'));
      tabNetBtn.addEventListener('click', () => activateDetailTab('net_v4'));

      detailTabBar.append(tabProfileBtn, tabNetBtn);
      mBody.appendChild(detailTabBar);
    }

    // ===== T30-M07 NET-01 & NET-02: TAB GIÁ & NET (5 COLUMNS INLINE + EXCEL V4) =====
    const netV4State = {
      loading: false,
      loadedOnce: false,
      saving: false,
      error: '',
      rows: [],
      draftByKey: {}, // key -> { netText, note }
      newPeriods: [], // added via '+ Thêm kỳ NET'
      commonSource: '',
      q: '',
      waitingOnly: false,
      showAddPeriodForm: false,
      previewStep: false,
      exportToken: ''
    };

    function getNetV4RowKey(r, idx = 0) {
      return String(r?.rateLineId || r?.lineId || r?.id || `row_${idx}`);
    }

    function normalizeNetV4Row(raw = {}, idx = 0) {
      const key = getNetV4RowKey(raw, idx);
      const rawCtv = raw.ctvPriceVnd ?? raw.ctvPrice ?? raw.sellPriceVnd;
      const ctvPriceVnd = (rawCtv !== null && rawCtv !== undefined && rawCtv !== '' && Number.isFinite(Number(rawCtv)))
        ? Math.round(Number(rawCtv))
        : null;
      const rawNet = raw.netPriceVnd ?? raw.netVnd ?? raw.currentNetVnd ?? raw.netPrice;
      const netPriceVnd = (rawNet !== null && rawNet !== undefined && rawNet !== '' && Number.isFinite(Number(rawNet)))
        ? Math.round(Number(rawNet))
        : null;
      return {
        ...raw,
        _key: key,
        rateLineId: String(raw.rateLineId || raw.lineId || raw.id || key),
        productId: String(raw.productId || raw.serviceId || ''),
        supplierCode: String(raw.supplierCode || sup.supplierCode || ''),
        productTitle: String(raw.productTitle || raw.productDisplay || raw.productName || raw.productLabel || raw.roomName || raw.ticketName || 'Sản phẩm'),
        productSub: String(raw.productSub || raw.ticketType || raw.roomConfig || [raw.bedConfig, raw.standardGuests].filter(Boolean).join(' · ') || ''),
        periodTitle: String(raw.periodTitle || raw.periodAudienceDisplay || raw.periodDisplay || raw.periodLabel || (raw.netValidFrom && raw.netValidTo ? `${formatShortDateVi(raw.netValidFrom)} – ${formatShortDateVi(raw.netValidTo)}` : '')),
        periodSub: String(raw.periodSub || raw.objectDisplay || [raw.variantLabel || raw.audienceVariant, raw.marketCondition, raw.unit].filter(Boolean).join(' · ')),
        productLabel: String(raw.productLabel || raw.productDisplay || [raw.productTitle || raw.productName, raw.productSub || raw.ticketType].filter(Boolean).join(' · ') || 'Sản phẩm'),
        periodObjectLabel: String(raw.periodObjectLabel || raw.periodAudienceDisplay || [raw.periodTitle || raw.periodDisplay, raw.periodSub || raw.objectDisplay].filter(Boolean).join('\n')),
        variantLabel: String(raw.variantLabel || raw.guestType || ''),
        marketCondition: String(raw.marketCondition || raw.market || ''),
        netValidFrom: String(raw.netValidFrom || raw.validFrom || ''),
        netValidTo: String(raw.netValidTo || raw.validTo || ''),
        unit: String(raw.unit || ''),
        currency: String(raw.currency || 'VND'),
        ctvPriceVnd,
        netPriceVnd,
        baselineNetVnd: netPriceVnd,
        note: String(raw.note || raw.netNote || ''),
        rowVersion: raw.rowVersion ?? raw.version ?? 1
      };
    }

    function computeNetV4DraftChanges() {
      const allRows = [...netV4State.rows, ...netV4State.newPeriods];
      const changes = [];
      let waitingCount = 0;
      let blockingErrorCount = 0;

      for (const row of allRows) {
        const draft = netV4State.draftByKey[row._key] || {
          netText: row.netPriceVnd !== null ? String(row.netPriceVnd) : '',
          note: row.note || ''
        };
        const parsed = parseNetV4InlineInput(draft.netText);
        const origNet = row.netPriceVnd;
        const origNote = String(row.note || '').trim();
        const nextNote = String(draft.note || '').trim();

        const effectiveNet = parsed.isBlank ? origNet : parsed.value;
        if (effectiveNet === null) waitingCount += 1;

        const isNewPeriod = row._isNewPeriod === true;
        const netChanged = !parsed.isBlank && (!parsed.isValid || parsed.value !== origNet);
        const noteChanged = nextNote !== origNote;

        if (isNewPeriod || netChanged || noteChanged) {
          const warnings = [];
          const errors = [];
          if (!parsed.isBlank && !parsed.isValid) {
            errors.push(parsed.isNegative ? 'NET không được là số âm.' : 'Giá trị NET không hợp lệ.');
          }
          if (parsed.isValid && !parsed.isBlank && parsed.value === 0) {
            const hasZeroConfirm = Boolean(String(netV4State.commonSource || '').trim() || nextNote);
            if (!hasZeroConfirm) {
              errors.push('NET = 0 bắt buộc có xác nhận miễn phí tại Nguồn NET hoặc Ghi chú.');
            }
          }
          if (parsed.isValid && !parsed.isBlank && row.ctvPriceVnd !== null && parsed.value > row.ctvPriceVnd) {
            warnings.push(`Cảnh báo: NET (${formatNetV4Vnd(parsed.value)}) > Giá CTV (${formatNetV4Vnd(row.ctvPriceVnd)}).`);
          }
          if (errors.length > 0) blockingErrorCount += 1;
          changes.push({
            row,
            isNewPeriod,
            oldNetVnd: origNet,
            newNetVnd: parsed.isBlank ? origNet : parsed.value,
            rawNetText: draft.netText,
            oldNote: origNote,
            newNote: nextNote,
            warnings,
            errors
          });
        }
      }
      return { changes, waitingCount, blockingErrorCount };
    }

    async function loadSupplierNetV4Rows() {
      if (!canViewNetV4Tab || !netV4Pane) return;
      netV4State.loading = true;
      netV4State.error = '';
      renderSupplierNetV4Tab();
      try {
        let rows = [];
        let commonSource = '';
        let exportToken = '';
        if (client && typeof client.listSupplierNetV4 === 'function') {
          const res = await client.listSupplierNetV4({ supplierCode: sup.supplierCode });
          if (destroyed || !activeModal) return;
          rows = Array.isArray(res?.rows) ? res.rows : (Array.isArray(res?.items) ? res.items : []);
          commonSource = String(res?.commonSource || '').trim();
          exportToken = String(res?.exportToken || '').trim();
        }
        const normalized = rows.map(normalizeNetV4Row);
        const draftByKey = {};
        for (const r of normalized) {
          draftByKey[r._key] = {
            netText: r.netPriceVnd !== null ? String(r.netPriceVnd) : '',
            note: r.note || ''
          };
        }
        netV4State.rows = normalized;
        netV4State.newPeriods = [];
        netV4State.draftByKey = draftByKey;
        netV4State.commonSource = commonSource;
        netV4State.exportToken = exportToken;
        netV4State.previewStep = false;
        netV4State.showAddPeriodForm = false;
        netV4State.loading = false;
        netV4State.loadedOnce = true;
        renderSupplierNetV4Tab();
      } catch (err) {
        if (destroyed || !activeModal) return;
        netV4State.loading = false;
        netV4State.loadedOnce = true;
        netV4State.error = err?.message || 'Không thể tải bảng Giá & NET.';
        renderSupplierNetV4Tab();
      }
    }

    async function handleExportNetV4Excel() {
      try {
        let payload = null;
        if (client && typeof client.exportSupplierNetV4Payload === 'function') {
          payload = await client.exportSupplierNetV4Payload({
            supplierCode: sup.supplierCode,
            periodYear: new Date().getFullYear()
          });
        }
        const xlsxMod = await import('../../utils/OpsXlsxBuilder.js');
        const exportRows = Array.isArray(payload?.rows) ? payload.rows : netV4State.rows;
        const supName = String(payload?.supplierName || sup.name || shortCode);
        const periodYear = payload?.periodYear || new Date().getFullYear();
        const bytes = xlsxMod.buildNetV4WorkbookXlsx({
          supplierName: supName,
          supplierCode: sup.supplierCode,
          commonSource: String(payload?.commonSource ?? netV4State.commonSource ?? ''),
          rows: exportRows,
          exportToken: String(payload?.exportToken || netV4State.exportToken || '')
        });
        const fileName = payload?.fileName || xlsxMod.buildNetV4ExportFilename(supName, periodYear);
        xlsxMod.triggerXlsxDownload(bytes, fileName);
        toast(`Đã tải mẫu Excel nhập NET (${fileName}).`, 'success');
      } catch (err) {
        toast(err?.message || 'Không thể xuất mẫu Excel NET V4.', 'error');
      }
    }

    function readFileToArrayBuffer(file) {
      if (file && typeof file.arrayBuffer === 'function') {
        return file.arrayBuffer();
      }
      if (file instanceof Uint8Array) return Promise.resolve(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
      if (file instanceof ArrayBuffer) return Promise.resolve(file);
      return new Promise((resolve, reject) => {
        if (typeof FileReader !== 'function') {
          reject(new Error('Trình duyệt không hỗ trợ đọc file Excel.'));
          return;
        }
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = () => reject(new Error('Không thể đọc file Excel.'));
        fr.readAsArrayBuffer(file);
      });
    }

    function openNetV4ImportModal() {
      closeSubModal();
      const subBackdrop = el(doc, 'div', 'tt-ol-modal-backdrop');
      subBackdrop.style.zIndex = '1060';
      subBackdrop.addEventListener('click', (e) => {
        if (e.target === subBackdrop) closeSubModal();
      });

      const subModal = el(doc, 'div', 'tt-ol-modal is-wide');
      subModal.setAttribute('role', 'dialog');
      subModal.setAttribute('aria-modal', 'true');
      subModal.setAttribute('aria-label', 'Nhập giá NET từ Excel');
      subModal.setAttribute('data-netv4-import-modal', 'true');

      const sHead = el(doc, 'div', 'tt-ol-modal-head');
      const sTitleWrap = el(doc, 'div');
      sTitleWrap.appendChild(el(doc, 'h2', 'tt-ol-modal-title', 'Nhập giá NET từ Excel'));
      sTitleWrap.appendChild(el(doc, 'div', 'tt-ol-meta-hint', `${sup.name || shortCode} · Chỉ cập nhật NET và ghi chú`));
      sHead.appendChild(sTitleWrap);

      const sCloseX = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm tt-sup-modal-close-x');
      sCloseX.type = 'button';
      sCloseX.setAttribute('aria-label', 'Đóng nhập Excel');
      sCloseX.appendChild(createSvgIcon(doc, 'close'));
      sCloseX.addEventListener('click', closeSubModal);
      sHead.appendChild(sCloseX);
      subModal.appendChild(sHead);

      const sBody = el(doc, 'div', 'tt-ol-modal-body');
      const sFoot = el(doc, 'div', 'tt-ol-modal-foot');
      subModal.append(sBody, sFoot);
      subBackdrop.appendChild(subModal);
      doc.body.appendChild(subBackdrop);
      activeSubModal = subBackdrop;

      const impState = {
        step: 1, // 1: Chọn file, 2: Kiểm tra dữ liệu, 3: Xác nhận nhập
        loading: false,
        committing: false,
        fileName: '',
        parsed: null,
        preview: null,
        commitResult: null,
        error: ''
      };

      async function handleFileSelected(file) {
        if (!file) return;
        impState.loading = true;
        impState.error = '';
        impState.fileName = String(file.name || 'NhapNET.xlsx');
        renderImportModal();
        try {
          const buf = await readFileToArrayBuffer(file);
          const xlsxMod = await import('../../utils/OpsXlsxBuilder.js');
          const parsed = await xlsxMod.parseNetV4WorkbookXlsx(buf);
          if (!parsed.ok) {
            throw new Error(parsed.message || 'Không thể đọc tab NHAP_NET trong file .xlsx.');
          }
          impState.parsed = parsed;

          let preview = null;
          if (client && typeof client.previewSupplierNetV4Import === 'function') {
            preview = await client.previewSupplierNetV4Import({
              supplierCode: sup.supplierCode,
              fileName: impState.fileName,
              schemaMarker: parsed.schemaMarker,
              commonSource: parsed.commonSource,
              exportToken: parsed.exportToken,
              ignoredTabs: parsed.ignoredTabs,
              hasMacros: parsed.hasMacros,
              formulaWarningCount: parsed.formulaWarningCount,
              rows: parsed.rows
            });
          } else {
            // Clean client fallback preview if mock lacks previewSupplierNetV4Import
            const validRows = [];
            const previewRows = parsed.rows.map((r) => {
              const isBlank = r.netPriceRaw === '' || r.netPriceRaw === null || r.netPriceRaw === undefined;
              const status = isBlank ? 'skipped_blank' : (r.netPriceVnd === null || r.netPriceVnd < 0 ? 'error' : 'valid');
              if (status === 'valid') validRows.push(r);
              return {
                rowNumber: r.rowNumber,
                productObjectDisplay: `Dòng ${r.rowNumber} · ${r.productLabel || r.variantLabel || '—'}`,
                netChangeDisplay: isBlank ? '—' : `${formatNetV4Vnd(r.baselineNetVnd)} -> ${formatNetV4Vnd(r.netPriceVnd)}`,
                resultLabel: status === 'valid' ? 'Hợp lệ' : (status === 'skipped_blank' ? 'Bỏ qua: NET trống' : 'Lỗi: NET không hợp lệ'),
                status
              };
            });
            const errorCount = previewRows.filter((x) => x.status === 'error').length;
            preview = {
              ok: true,
              totalReadCount: parsed.rows.length,
              validCount: validRows.length,
              skippedBlankCount: previewRows.filter((x) => x.status === 'skipped_blank').length,
              errorCount,
              ctvModifiedCount: 0,
              canCommit: errorCount === 0 && validRows.length > 0,
              rows: previewRows
            };
          }
          if (destroyed || !activeSubModal) return;
          impState.preview = preview;
          impState.step = 2;
          impState.loading = false;
          renderImportModal();
        } catch (err) {
          if (destroyed || !activeSubModal) return;
          impState.loading = false;
          impState.error = err?.message || 'Không thể kiểm tra file Excel.';
          renderImportModal();
        }
      }

      function downloadImportErrorReport() {
        const previewRows = Array.isArray(impState.preview?.rows)
          ? impState.preview.rows
          : (Array.isArray(impState.preview?.previewRows) ? impState.preview.previewRows : []);
        const errRows = previewRows.filter((r) => {
          const st = String(r.status || '').toLowerCase();
          return st === 'error' || st === 'ctv_modified' || st === 'invalid' || r.isError === true || r.ctvModified === true;
        });
        const headers = ['Dòng', 'Sản phẩm / Đối tượng', 'NET thay đổi (VND)', 'Lỗi cần sửa'];
        const lines = [headers.join(',')];
        for (const r of errRows) {
          lines.push([
            r.rowNumber || '',
            r.productObjectDisplay || r.productLabel || '',
            r.netChangeDisplay || '',
            r.resultLabel || r.errorMessage || r.message || 'Lỗi dữ liệu'
          ].map(escapeCsvCell).join(','));
        }
        try {
          const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
          const url = URL.createObjectURL(blob);
          const a = doc.createElement('a');
          a.href = url;
          a.download = `BaoLoi_NhapNET_${shortCode}_${new Date().toISOString().slice(0, 10)}.csv`;
          doc.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => { try { URL.revokeObjectURL(url); } catch (_) {} }, 1500);
          toast(`Đã tải báo lỗi (${errRows.length} dòng).`, 'info');
        } catch (_) {
          toast('Không thể tạo file báo lỗi.', 'error');
        }
      }

      function renderImportModal() {
        sBody.innerHTML = '';
        sFoot.innerHTML = '';

        // 3-Step Stepper: 1 Chọn file -> 2 Kiểm tra dữ liệu -> 3 Xác nhận nhập
        const stepper = el(doc, 'div', 'tt-netv4-imp-steps');
        stepper.setAttribute('data-netv4-import-steps', 'true');
        const stepDefs = [
          { num: 1, label: 'Chọn file' },
          { num: 2, label: 'Kiểm tra dữ liệu' },
          { num: 3, label: 'Xác nhận nhập' }
        ];
        for (const sd of stepDefs) {
          const stEl = el(doc, 'div', `tt-netv4-imp-step${impState.step === sd.num ? ' is-active' : ''}`);
          stEl.setAttribute('data-netv4-step', String(sd.num));
          stEl.appendChild(el(doc, 'span', 'tt-step-num', String(sd.num)));
          stEl.appendChild(el(doc, 'span', '', sd.label));
          stepper.appendChild(stEl);
        }
        sBody.appendChild(stepper);

        if (impState.error) {
          const errBar = el(doc, 'div', 'tt-netv4-imp-error-bar', impState.error);
          errBar.style.marginBottom = '10px';
          sBody.appendChild(errBar);
        }

        if (impState.step === 1) {
          const box = el(doc, 'div', 'tt-ol-note-box');
          box.style.padding = '16px';
          box.appendChild(el(doc, 'div', '', 'Chọn tệp Excel .xlsx đã tải từ nút "Tải mẫu Excel" (hệ thống chỉ đọc duy nhất tab NHAP_NET, bỏ qua tab ví dụ VI_DU_VE / VI_DU_KS).'));

          const fileInput = doc.createElement('input');
          fileInput.type = 'file';
          fileInput.accept = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
          fileInput.className = 'tt-ol-input';
          fileInput.style.marginTop = '10px';
          fileInput.setAttribute('data-netv4-import-file', 'true');
          fileInput.disabled = impState.loading;
          fileInput.addEventListener('change', () => {
            const f = fileInput.files && fileInput.files[0];
            if (f) handleFileSelected(f);
          });
          box.appendChild(fileInput);
          if (impState.loading) {
            box.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Đang đọc và kiểm tra dữ liệu file Excel...'));
          }
          sBody.appendChild(box);

          const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
          closeBtn.type = 'button';
          closeBtn.addEventListener('click', closeSubModal);
          sFoot.appendChild(closeBtn);
          return;
        }

        if (impState.step === 2) {
          const pv = impState.preview || {};
          const pvRows = Array.isArray(pv.rows) ? pv.rows : (Array.isArray(pv.previewRows) ? pv.previewRows : []);
          const totalRead = Number(pv.totalReadCount ?? pvRows.length ?? impState.parsed?.rows?.length ?? 0);
          const validCount = Number(pv.validCount ?? 0);
          const skippedCount = Number(pv.skippedBlankCount ?? pv.skippedCount ?? 0);
          const errorCount = Number(pv.errorCount ?? 0);
          const ctvModCount = Number(pv.ctvModifiedCount ?? pv.ctvPriceModifiedCount ?? 0);
          const hasErrors = errorCount > 0 || ctvModCount > 0 || pv.canCommit === false;

          // File Summary Strip + Chọn file khác
          const fileBar = el(doc, 'div', 'tt-ol-head-actions');
          fileBar.style.justifyContent = 'space-between';
          fileBar.style.alignItems = 'center';
          fileBar.style.padding = '10px 12px';
          fileBar.style.border = '1px solid #E5E7EB';
          fileBar.style.borderRadius = '10px';
          fileBar.style.marginBottom = '10px';

          fileBar.appendChild(el(doc, 'strong', '', impState.fileName || 'NhapNET.xlsx'));
          const fRight = el(doc, 'div', 'tt-ol-head-actions');
          fRight.appendChild(el(doc, 'span', 'tt-ol-badge st-confirmed', `Đã đọc ${totalRead} dòng`));
          const chooseOtherBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Chọn file khác');
          chooseOtherBtn.type = 'button';
          chooseOtherBtn.setAttribute('data-netv4-import-action', 'choose-other');
          chooseOtherBtn.addEventListener('click', () => {
            impState.step = 1;
            impState.preview = null;
            impState.parsed = null;
            impState.error = '';
            renderImportModal();
          });
          fRight.appendChild(chooseOtherBtn);
          fileBar.appendChild(fRight);
          sBody.appendChild(fileBar);

          // 4 Horizontal Count Cards (NET-02)
          const cards = el(doc, 'div', 'tt-netv4-imp-cards');
          cards.setAttribute('data-netv4-import-cards', 'true');
          const statDefs = [
            { key: 'valid', label: 'Hợp lệ', val: validCount, cls: 'is-valid' },
            { key: 'skipped', label: 'NET trống, bỏ qua', val: skippedCount, cls: 'is-skipped' },
            { key: 'error', label: 'Cần sửa', val: errorCount, cls: errorCount > 0 ? 'is-error' : '' },
            { key: 'ctv-modified', label: 'Giá CTV bị sửa', val: ctvModCount, cls: ctvModCount > 0 ? 'is-error' : '' }
          ];
          for (const st of statDefs) {
            const card = el(doc, 'div', `tt-netv4-imp-card ${st.cls}`.trim());
            card.setAttribute('data-netv4-stat', st.key);
            card.appendChild(el(doc, 'div', 'tt-netv4-imp-card-lbl', st.label));
            card.appendChild(el(doc, 'div', 'tt-netv4-imp-card-val', String(st.val)));
            cards.appendChild(card);
          }
          sBody.appendChild(cards);

          // Strictly 3-Column Preview Table (NET-02)
          const tWrap = el(doc, 'div', 'tt-netv4-table-wrap');
          const tbl = el(doc, 'table', 'tt-netv4-table');
          tbl.setAttribute('data-netv4-import-table', 'true');
          const thead = doc.createElement('thead');
          const hr = doc.createElement('tr');
          hr.appendChild(el(doc, 'th', '', 'Sản phẩm / Đối tượng'));
          hr.appendChild(el(doc, 'th', 'is-num', 'NET thay đổi (VND)'));
          hr.appendChild(el(doc, 'th', '', 'Kết quả'));
          thead.appendChild(hr);
          tbl.appendChild(thead);

          const tb = doc.createElement('tbody');
          for (const r of pvRows) {
            const tr = doc.createElement('tr');
            const st = String(r.status || '').toLowerCase();
            tr.setAttribute('data-netv4-import-row-status', st || 'valid');

            const labelText = r.productObjectDisplay
              || `Dòng ${r.rowNumber || '—'} · ${r.productLabel || r.variantLabel || '—'}`;
            tr.appendChild(el(doc, 'td', '', labelText));

            const changeText = r.netChangeDisplay
              || (st === 'skipped_blank'
                ? '—'
                : (r.oldNetVnd !== undefined || r.newNetVnd !== undefined
                  ? `${formatNetV4Vnd(r.oldNetVnd)} -> ${formatNetV4Vnd(r.newNetVnd)}`
                  : formatNetV4Vnd(r.netPriceVnd, '—')));
            tr.appendChild(el(doc, 'td', 'is-num', changeText));

            const tdRes = doc.createElement('td');
            const isErr = st === 'error' || st === 'ctv_modified' || st === 'invalid' || r.isError === true || r.ctvModified === true;
            const isSkip = st === 'skipped_blank' || st === 'skipped';
            const badgeCls = isErr
              ? 'tt-ol-badge st-cancelled'
              : (isSkip ? 'tt-ol-badge st-waiting_supplier' : 'tt-ol-badge st-confirmed');
            const resText = r.resultLabel
              || (isErr ? (r.errorMessage || r.message || 'Lỗi dữ liệu') : (isSkip ? 'Bỏ qua: NET trống' : 'Hợp lệ'));
            tdRes.appendChild(el(doc, 'span', badgeCls, resText));
            tr.appendChild(tdRes);

            tb.appendChild(tr);
          }
          tbl.appendChild(tb);
          tWrap.appendChild(tbl);
          sBody.appendChild(tWrap);

          if (hasErrors) {
            const totalErr = errorCount + ctvModCount;
            const errBar = el(
              doc,
              'div',
              'tt-netv4-imp-error-bar',
              `Còn ${totalErr > 0 ? totalErr : 1} dòng lỗi. Sửa file và tải lại trước khi xác nhận. Không thay đổi giá CTV.`
            );
            errBar.setAttribute('data-netv4-import-error-bar', 'true');
            sBody.appendChild(errBar);

            const dlErrBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Tải báo lỗi');
            dlErrBtn.type = 'button';
            dlErrBtn.setAttribute('data-netv4-import-action', 'download-errors');
            dlErrBtn.style.marginRight = 'auto';
            dlErrBtn.addEventListener('click', downloadImportErrorReport);
            sFoot.appendChild(dlErrBtn);
          }

          const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
          closeBtn.type = 'button';
          closeBtn.addEventListener('click', closeSubModal);

          const commitBtn = el(
            doc,
            'button',
            'tt-netv4-btn is-primary',
            impState.committing ? 'Đang nhập...' : `Xác nhận nhập ${validCount} dòng`
          );
          commitBtn.type = 'button';
          commitBtn.setAttribute('data-netv4-import-action', 'commit');
          // HARD-LOCKED whenever any error or CTV price modification exists!
          commitBtn.disabled = hasErrors || validCount <= 0 || impState.committing;
          commitBtn.addEventListener('click', async () => {
            if (hasErrors || validCount <= 0 || impState.committing) return;
            if (!client || typeof client.commitSupplierNetV4Import !== 'function') {
              toast('OpsClient chưa hỗ trợ commitSupplierNetV4Import.', 'error');
              return;
            }
            impState.committing = true;
            impState.error = '';
            renderImportModal();
            try {
              const res = await client.commitSupplierNetV4Import({
                supplierCode: sup.supplierCode,
                fileName: impState.fileName,
                previewToken: pv.previewToken || '',
                schemaMarker: impState.parsed?.schemaMarker || 'NET_IMPORT_V4',
                commonSource: impState.parsed?.commonSource || netV4State.commonSource || '',
                exportToken: impState.parsed?.exportToken || pv.exportToken || '',
                rows: impState.parsed?.rows || []
              });
              if (destroyed || !activeSubModal) return;
              impState.committing = false;
              impState.commitResult = res;
              impState.step = 3;
              toast(`Đã nhập thành công ${Number(res?.updatedCount ?? validCount)} dòng giá NET.`, 'success');
              renderImportModal();
              await loadSupplierNetV4Rows();
            } catch (err) {
              if (destroyed || !activeSubModal) return;
              impState.committing = false;
              impState.error = err?.message || 'Không thể lưu dữ liệu nhập Excel.';
              renderImportModal();
            }
          });
          sFoot.append(closeBtn, commitBtn);
          return;
        }

        // Step 3: Xác nhận nhập thành công
        const doneBox = el(doc, 'div', 'tt-netv4-info-banner');
        doneBox.setAttribute('data-netv4-import-done', 'true');
        const savedN = Number(impState.commitResult?.updatedCount ?? impState.preview?.validCount ?? 0);
        doneBox.textContent = `Đã hoàn tất cập nhật ${savedN} dòng giá NET cho ${sup.name || shortCode}. Giá bán CTV giữ nguyên theo File Chuẩn.`;
        sBody.appendChild(doneBox);

        const doneBtn = el(doc, 'button', 'tt-netv4-btn is-primary', 'Hoàn tất');
        doneBtn.type = 'button';
        doneBtn.addEventListener('click', closeSubModal);
        sFoot.appendChild(doneBtn);
      }

      renderImportModal();
    }

    function renderSupplierNetV4Tab() {
      if (!netV4Pane) return;
      netV4Pane.innerHTML = '';

      // 1. Top Action Bar (NET-01: Tải mẫu Excel | Nhập Excel | Nhập trực tiếp)
      const topBar = el(doc, 'div', 'tt-netv4-head');
      topBar.appendChild(el(doc, 'div', 'tt-netv4-sub', 'Giá NET nội bộ. Giá bán CTV giữ nguyên theo File Chuẩn.'));

      const actBtns = el(doc, 'div', 'tt-netv4-actions');
      const exportBtn = el(doc, 'button', 'tt-netv4-btn', 'Tải mẫu Excel');
      exportBtn.type = 'button';
      exportBtn.setAttribute('data-netv4-action', 'export-excel');
      exportBtn.addEventListener('click', handleExportNetV4Excel);

      const importBtn = el(doc, 'button', 'tt-netv4-btn', 'Nhập Excel');
      importBtn.type = 'button';
      importBtn.setAttribute('data-netv4-action', 'open-import-modal');
      importBtn.addEventListener('click', openNetV4ImportModal);

      const directBtn = el(doc, 'button', 'tt-netv4-btn is-primary', 'Nhập trực tiếp');
      directBtn.type = 'button';
      directBtn.setAttribute('data-netv4-action', 'focus-direct-input');
      directBtn.addEventListener('click', () => {
        if (netV4State.previewStep) {
          netV4State.previewStep = false;
          renderSupplierNetV4Tab();
        }
        const firstNet = netV4Pane.querySelector('[data-netv4-input="net"]');
        if (firstNet) firstNet.focus();
      });

      actBtns.append(exportBtn, importBtn, directBtn);
      topBar.appendChild(actBtns);
      netV4Pane.appendChild(topBar);

      if (netV4State.loading) {
        netV4Pane.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Đang tải bảng Giá & NET nội bộ...'));
        return;
      }
      if (netV4State.error) {
        const errBox = el(doc, 'div', 'tt-ol-state-box is-error');
        errBox.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không thể tải bảng Giá & NET'));
        errBox.appendChild(el(doc, 'div', '', netV4State.error));
        netV4Pane.appendChild(errBox);
        return;
      }

      const allRows = [...netV4State.rows, ...netV4State.newPeriods];
      const { changes, waitingCount, blockingErrorCount } = computeNetV4DraftChanges();

      // If in Preview Step -> Render Direct Save Preview (NET cũ -> NET mới)
      if (netV4State.previewStep) {
        const pvCard = el(doc, 'div', 'tt-sup-v2-card');
        pvCard.setAttribute('data-netv4-direct-preview', 'true');
        pvCard.appendChild(el(doc, 'h3', 'tt-commit-title', `Xem trước lưu giá NET (${changes.length} dòng thay đổi)`));
        if (netV4State.commonSource) {
          pvCard.appendChild(el(doc, 'div', 'tt-ol-meta-hint', `Nguồn NET chung: ${netV4State.commonSource}`));
        }

        const tWrap = el(doc, 'div', 'tt-netv4-table-wrap');
        tWrap.style.marginTop = '10px';
        const tbl = el(doc, 'table', 'tt-netv4-table');
        const thead = doc.createElement('thead');
        const hr = doc.createElement('tr');
        for (const h of ['Sản phẩm / Đối tượng', 'NET cũ -> NET mới (VND)', 'Ghi chú & Cảnh báo']) {
          hr.appendChild(el(doc, 'th', '', h));
        }
        thead.appendChild(hr);
        tbl.appendChild(thead);

        const tb = doc.createElement('tbody');
        for (const ch of changes) {
          const tr = doc.createElement('tr');
          tr.appendChild(el(doc, 'td', '', `${ch.row.productTitle}${ch.row.periodSub ? ` · ${ch.row.periodSub}` : ''}`));
          tr.appendChild(el(doc, 'td', 'is-num', `${formatNetV4Vnd(ch.oldNetVnd)} -> ${formatNetV4Vnd(ch.newNetVnd)}`));
          const tdWarn = doc.createElement('td');
          if (ch.newNote) tdWarn.appendChild(el(doc, 'div', '', ch.newNote));
          for (const w of ch.warnings) {
            const wEl = el(doc, 'div', '', w);
            wEl.style.color = '#B45309';
            wEl.style.fontWeight = '600';
            tdWarn.appendChild(wEl);
          }
          for (const e of ch.errors) {
            const eEl = el(doc, 'div', '', e);
            eEl.style.color = '#B91C1C';
            eEl.style.fontWeight = '700';
            tdWarn.appendChild(eEl);
          }
          if (!ch.newNote && !ch.warnings.length && !ch.errors.length) {
            tdWarn.appendChild(el(doc, 'span', 'tt-ol-badge st-confirmed', 'Hợp lệ'));
          }
          tr.appendChild(tdWarn);
          tb.appendChild(tr);
        }
        tbl.appendChild(tb);
        tWrap.appendChild(tbl);
        pvCard.appendChild(tWrap);

        if (blockingErrorCount > 0) {
          pvCard.appendChild(
            el(doc, 'div', 'tt-netv4-imp-error-bar', `Có ${blockingErrorCount} dòng dữ liệu chưa hợp lệ. Quay lại chỉnh sửa trước khi xác nhận lưu.`)
          );
        }

        const pvFoot = el(doc, 'div', 'tt-netv4-footer');
        const backBtn = el(doc, 'button', 'tt-netv4-btn', 'Quay lại chỉnh sửa');
        backBtn.type = 'button';
        backBtn.setAttribute('data-netv4-action', 'back-to-edit');
        backBtn.addEventListener('click', () => {
          netV4State.previewStep = false;
          renderSupplierNetV4Tab();
        });

        const confirmBtn = el(
          doc,
          'button',
          'tt-netv4-btn is-primary',
          netV4State.saving ? 'Đang lưu...' : 'Xác nhận lưu'
        );
        confirmBtn.type = 'button';
        confirmBtn.setAttribute('data-netv4-action', 'confirm-save-direct');
        confirmBtn.disabled = netV4State.saving || blockingErrorCount > 0 || changes.length === 0;
        confirmBtn.addEventListener('click', async () => {
          if (netV4State.saving || blockingErrorCount > 0 || changes.length === 0) return;
          if (!client || typeof client.saveSupplierNetV4Direct !== 'function') {
            toast('OpsClient chưa hỗ trợ saveSupplierNetV4Direct.', 'error');
            return;
          }
          netV4State.saving = true;
          renderSupplierNetV4Tab();
          try {
            const payloadChanges = changes.map((ch) => ({
              rateLineId: ch.row.rateLineId,
              productId: ch.row.productId,
              productLabel: ch.row.productLabel,
              variantLabel: ch.row.variantLabel,
              marketCondition: ch.row.marketCondition,
              netValidFrom: ch.row.netValidFrom,
              netValidTo: ch.row.netValidTo,
              unit: ch.row.unit,
              currency: ch.row.currency || 'VND',
              oldNetVnd: ch.oldNetVnd,
              netPriceVnd: ch.newNetVnd,
              note: ch.newNote,
              rowVersion: ch.row.rowVersion,
              isNewPeriod: ch.isNewPeriod
            }));
            await client.saveSupplierNetV4Direct({
              supplierCode: sup.supplierCode,
              commonSource: netV4State.commonSource,
              changes: payloadChanges
            });
            if (destroyed || !activeModal) return;
            netV4State.saving = false;
            netV4State.previewStep = false;
            toast(`Đã lưu ${payloadChanges.length} dòng giá NET nội bộ.`, 'success');
            await loadSupplierNetV4Rows();
          } catch (err) {
            if (destroyed || !activeModal) return;
            netV4State.saving = false;
            toast(err?.message || 'Không thể lưu giá NET.', 'error');
            renderSupplierNetV4Tab();
          }
        });

        pvFoot.append(backBtn, confirmBtn);
        pvCard.appendChild(pvFoot);
        netV4Pane.appendChild(pvCard);
        return;
      }

      // 2. Filter Bar + Common Source + Count + '+ Thêm kỳ NET' (NET-01)
      const qFold = normalizeFold(netV4State.q);
      const visibleRows = allRows.filter((row) => {
        const draft = netV4State.draftByKey[row._key];
        const parsed = parseNetV4InlineInput(draft ? draft.netText : (row.netPriceVnd ?? ''));
        if (netV4State.waitingOnly) {
          const effNet = parsed.isBlank ? row.netPriceVnd : parsed.value;
          if (effNet !== null) return false;
        }
        if (qFold) {
          const hay = normalizeFold(`${row.productTitle} ${row.productSub} ${row.periodTitle} ${row.periodSub} ${row.note}`);
          if (!hay.includes(qFold)) return false;
        }
        return true;
      });

      const filterBar = el(doc, 'div', 'tt-netv4-filters');
      const searchInp = doc.createElement('input');
      searchInp.type = 'search';
      searchInp.className = 'tt-ol-input tt-netv4-search';
      searchInp.placeholder = 'Tìm sản phẩm / loại vé';
      searchInp.value = netV4State.q;
      searchInp.setAttribute('data-netv4-filter', 'q');
      searchInp.addEventListener('input', () => {
        netV4State.q = searchInp.value;
        renderSupplierNetV4Tab();
      });

      const waitLabel = el(doc, 'label', 'tt-netv4-wait-pill');
      const waitCb = doc.createElement('input');
      waitCb.type = 'checkbox';
      waitCb.checked = netV4State.waitingOnly;
      waitCb.setAttribute('data-netv4-filter', 'waiting-only');
      waitCb.addEventListener('change', () => {
        netV4State.waitingOnly = waitCb.checked;
        renderSupplierNetV4Tab();
      });
      waitLabel.append(waitCb, doc.createTextNode('Chờ NET'));

      const srcInp = doc.createElement('input');
      srcInp.type = 'text';
      srcInp.className = 'tt-ol-input tt-netv4-source';
      srcInp.placeholder = 'Nguồn NET (nếu có): Báo giá NCC / Hợp đồng...';
      srcInp.value = netV4State.commonSource;
      srcInp.setAttribute('data-netv4-field', 'commonSource');
      srcInp.addEventListener('input', () => {
        netV4State.commonSource = srcInp.value;
      });

      const countSpan = el(doc, 'span', 'tt-ol-meta-count', `${visibleRows.length} dòng`);
      countSpan.setAttribute('data-netv4-count', 'true');

      const addPeriodBtn = el(doc, 'button', 'tt-netv4-btn', '+ Thêm kỳ NET');
      addPeriodBtn.type = 'button';
      addPeriodBtn.setAttribute('data-netv4-action', 'add-period');
      addPeriodBtn.addEventListener('click', () => {
        netV4State.showAddPeriodForm = !netV4State.showAddPeriodForm;
        renderSupplierNetV4Tab();
      });

      filterBar.append(searchInp, waitLabel, srcInp, countSpan, addPeriodBtn);
      netV4Pane.appendChild(filterBar);

      // Compact '+ Thêm kỳ NET' Form (opens new NET period without altering CTV price periods)
      if (netV4State.showAddPeriodForm) {
        const apForm = el(doc, 'div', 'tt-commit-editor');
        apForm.setAttribute('data-netv4-add-period-form', 'true');
        apForm.style.marginBottom = '10px';
        apForm.appendChild(el(doc, 'div', 'tt-ol-label', 'Mở kỳ NET mới (giữ nguyên kỳ giá CTV)'));

        const apGrid = el(doc, 'div', 'tt-commit-editor-grid');
        const apProd = doc.createElement('input');
        apProd.type = 'text';
        apProd.className = 'tt-ol-input';
        apProd.placeholder = 'Sản phẩm / Hạng phòng / Loại vé *';
        apProd.setAttribute('data-netv4-ap-field', 'productTitle');
        if (netV4State.rows[0]?.productTitle) apProd.value = netV4State.rows[0].productTitle;

        const apObj = doc.createElement('input');
        apObj.type = 'text';
        apObj.className = 'tt-ol-input';
        apObj.placeholder = 'Đối tượng / điều kiện (VD: NL · Nội địa)';
        apObj.setAttribute('data-netv4-ap-field', 'periodSub');

        const apFrom = doc.createElement('input');
        apFrom.type = 'date';
        apFrom.className = 'tt-ol-input';
        apFrom.setAttribute('data-netv4-ap-field', 'netValidFrom');

        const apTo = doc.createElement('input');
        apTo.type = 'date';
        apTo.className = 'tt-ol-input';
        apTo.setAttribute('data-netv4-ap-field', 'netValidTo');

        const apNet = doc.createElement('input');
        apNet.type = 'text';
        apNet.className = 'tt-ol-input';
        apNet.placeholder = 'NET (VND) — để trống nếu Chờ NET';
        apNet.setAttribute('data-netv4-ap-field', 'netVnd');

        const apNote = doc.createElement('input');
        apNote.type = 'text';
        apNote.className = 'tt-ol-input';
        apNote.placeholder = 'Ghi chú kỳ NET';
        apNote.setAttribute('data-netv4-ap-field', 'note');

        const mkAp = (lbl, inp) => {
          const w = el(doc, 'label', 'tt-ol-field');
          w.append(el(doc, 'span', 'tt-ol-label', lbl), inp);
          apGrid.appendChild(w);
        };
        mkAp('Sản phẩm / Loại vé *', apProd);
        mkAp('Đối tượng / Điều kiện', apObj);
        mkAp('Từ ngày NET *', apFrom);
        mkAp('Đến ngày NET *', apTo);
        mkAp('NET (VND)', apNet);
        mkAp('Ghi chú', apNote);
        apForm.appendChild(apGrid);

        const apActs = el(doc, 'div', 'tt-ol-head-actions');
        apActs.style.marginTop = '8px';
        const apCancel = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
        apCancel.type = 'button';
        apCancel.addEventListener('click', () => {
          netV4State.showAddPeriodForm = false;
          renderSupplierNetV4Tab();
        });
        const apAdd = el(doc, 'button', 'tt-netv4-btn is-primary', 'Thêm vào bảng');
        apAdd.type = 'button';
        apAdd.setAttribute('data-netv4-ap-action', 'confirm');
        apAdd.addEventListener('click', () => {
          const pTitle = apProd.value.trim();
          const fIso = apFrom.value.trim();
          const tIso = apTo.value.trim();
          if (!pTitle || !fIso || !tIso || fIso > tIso) {
            toast('Vui lòng nhập sản phẩm và khoảng ngày NET hợp lệ (Từ ngày <= Đến ngày).', 'warning');
            return;
          }
          const overlap = allRows.some((ex) => (
            normalizeFold(ex.productTitle) === normalizeFold(pTitle)
            && normalizeFold(ex.periodSub) === normalizeFold(apObj.value.trim())
            && ex.netValidFrom && ex.netValidTo
            && !(tIso < ex.netValidFrom || fIso > ex.netValidTo)
          ));
          if (overlap) {
            toast('Khoảng ngày kỳ NET mới đang chồng lặp với kỳ NET hiện có.', 'warning');
            return;
          }
          const newKey = `NEW_PERIOD_${Date.now()}_${netV4State.newPeriods.length + 1}`;
          const newRow = normalizeNetV4Row({
            rateLineId: newKey,
            supplierCode: sup.supplierCode,
            productTitle: pTitle,
            periodTitle: `${formatShortDateVi(fIso)} – ${formatShortDateVi(tIso)}`,
            periodSub: apObj.value.trim(),
            netValidFrom: fIso,
            netValidTo: tIso,
            ctvPriceVnd: null,
            netPriceVnd: null,
            note: apNote.value.trim()
          });
          newRow._isNewPeriod = true;
          netV4State.newPeriods.push(newRow);
          netV4State.draftByKey[newRow._key] = {
            netText: apNet.value.trim(),
            note: apNote.value.trim()
          };
          netV4State.showAddPeriodForm = false;
          renderSupplierNetV4Tab();
        });
        apActs.append(apCancel, apAdd);
        apForm.appendChild(apActs);
        netV4Pane.appendChild(apForm);
      }

      // 3. STRICTLY 5-Column Inline Table (NET-01)
      let updateNetV4FooterLive = () => {};
      if (visibleRows.length === 0) {
        const emptyBox = el(doc, 'div', 'tt-ol-state-box');
        emptyBox.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Chưa có dòng giá NET phù hợp bộ lọc.'));
        netV4Pane.appendChild(emptyBox);
      } else {
        const tWrap = el(doc, 'div', 'tt-netv4-table-wrap');
        const tbl = el(doc, 'table', 'tt-netv4-table');
        tbl.setAttribute('data-netv4-table', 'true');
        const thead = doc.createElement('thead');
        const hr = doc.createElement('tr');
        // EXACTLY 5 visible columns — NO NET cũ/mới columns, NO Sửa button column!
        hr.appendChild(el(doc, 'th', '', 'Sản phẩm / Loại vé'));
        hr.appendChild(el(doc, 'th', '', 'Kỳ giá / Đối tượng'));
        hr.appendChild(el(doc, 'th', 'is-num', 'Giá CTV'));
        hr.appendChild(el(doc, 'th', 'is-num', 'NET (VND)'));
        hr.appendChild(el(doc, 'th', '', 'Ghi chú'));
        thead.appendChild(hr);
        tbl.appendChild(thead);

        const tb = doc.createElement('tbody');
        for (const row of visibleRows) {
          const draft = netV4State.draftByKey[row._key] || {
            netText: row.netPriceVnd !== null ? String(row.netPriceVnd) : '',
            note: row.note || ''
          };
          netV4State.draftByKey[row._key] = draft;

          const tr = doc.createElement('tr');
          tr.setAttribute('data-netv4-row', row.rateLineId);

          // Col 1: Sản phẩm / Loại vé
          const tdProd = doc.createElement('td');
          tdProd.appendChild(el(doc, 'div', 'tt-netv4-prod-main', row.productTitle));
          if (row.productSub) tdProd.appendChild(el(doc, 'div', 'tt-netv4-prod-sub', row.productSub));
          tr.appendChild(tdProd);

          // Col 2: Kỳ giá / Đối tượng
          const tdPer = doc.createElement('td');
          if (row.periodTitle) tdPer.appendChild(el(doc, 'div', 'tt-netv4-prod-main', row.periodTitle));
          if (row.periodSub) tdPer.appendChild(el(doc, 'div', 'tt-netv4-prod-sub', row.periodSub));
          tr.appendChild(tdPer);

          // Col 3: Giá CTV (Read-only!)
          const tdCtv = el(doc, 'td', 'is-num');
          tdCtv.appendChild(el(doc, 'span', 'tt-netv4-ctv-val', formatNetV4Vnd(row.ctvPriceVnd, 'Chờ giá bán')));
          tr.appendChild(tdCtv);

          // Col 4: NET (VND) — Single direct inline input, placeholder "Chờ NET", NO Sửa button!
          const tdNet = el(doc, 'td', 'is-num');
          const parsedCur = parseNetV4InlineInput(draft.netText);
          const netInp = doc.createElement('input');
          netInp.type = 'text';
          netInp.inputMode = 'numeric';
          netInp.className = `tt-netv4-input-net${!parsedCur.isValid ? ' is-error' : ''}`;
          netInp.placeholder = 'Chờ NET';
          netInp.value = draft.netText;
          netInp.setAttribute('aria-label', `NET (VND) cho ${row.productTitle}`);
          netInp.setAttribute('data-netv4-input', 'net');
          netInp.setAttribute('data-netv4-row-id', row.rateLineId);
          netInp.addEventListener('input', () => {
            draft.netText = netInp.value;
            const p = parseNetV4InlineInput(netInp.value);
            netInp.className = `tt-netv4-input-net${!p.isValid ? ' is-error' : ''}`;
            updateNetV4FooterLive();
          });
          tdNet.appendChild(netInp);
          tr.appendChild(tdNet);

          // Col 5: Ghi chú
          const tdNote = doc.createElement('td');
          const noteInp = doc.createElement('input');
          noteInp.type = 'text';
          noteInp.className = 'tt-netv4-input-note';
          noteInp.placeholder = 'Ghi chú (nếu có)';
          noteInp.value = draft.note;
          noteInp.setAttribute('aria-label', `Ghi chú cho ${row.productTitle}`);
          noteInp.setAttribute('data-netv4-input', 'note');
          noteInp.setAttribute('data-netv4-row-id', row.rateLineId);
          noteInp.addEventListener('input', () => {
            draft.note = noteInp.value;
            updateNetV4FooterLive();
          });
          tdNote.appendChild(noteInp);
          tr.appendChild(tdNote);

          tb.appendChild(tr);
        }
        tbl.appendChild(tb);
        tWrap.appendChild(tbl);
        netV4Pane.appendChild(tWrap);
      }

      // 4. Info Banner + Footer Summary (NET-01)
      netV4Pane.appendChild(
        el(doc, 'div', 'tt-netv4-info-banner', 'NET trống: giữ nguyên. NET = 0 chỉ dùng khi có xác nhận miễn phí. Giá CTV không đổi.')
      );

      const footer = el(doc, 'div', 'tt-netv4-footer');
      const summaryEl = el(doc, 'div', 'tt-netv4-summary', `${changes.length} dòng có thay đổi · ${waitingCount} dòng giữ Chờ NET`);
      summaryEl.setAttribute('data-netv4-summary', 'true');

      const fRight = el(doc, 'div', 'tt-netv4-actions');
      const cancelDraftBtn = el(doc, 'button', 'tt-netv4-btn', 'Hủy');
      cancelDraftBtn.type = 'button';
      cancelDraftBtn.setAttribute('data-netv4-action', 'cancel-draft');
      cancelDraftBtn.addEventListener('click', () => {
        netV4State.newPeriods = [];
        for (const r of netV4State.rows) {
          netV4State.draftByKey[r._key] = {
            netText: r.netPriceVnd !== null ? String(r.netPriceVnd) : '',
            note: r.note || ''
          };
        }
        renderSupplierNetV4Tab();
      });

      const previewSaveBtn = el(doc, 'button', 'tt-netv4-btn is-primary', 'Xem trước lưu');
      previewSaveBtn.type = 'button';
      previewSaveBtn.setAttribute('data-netv4-action', 'preview-save');
      previewSaveBtn.disabled = changes.length === 0;
      previewSaveBtn.addEventListener('click', () => {
        const latest = computeNetV4DraftChanges();
        if (latest.changes.length === 0) return;
        netV4State.previewStep = true;
        renderSupplierNetV4Tab();
      });

      updateNetV4FooterLive = () => {
        const latest = computeNetV4DraftChanges();
        summaryEl.textContent = `${latest.changes.length} dòng có thay đổi · ${latest.waitingCount} dòng giữ Chờ NET`;
        previewSaveBtn.disabled = latest.changes.length === 0;
      };

      fRight.append(cancelDraftBtn, previewSaveBtn);
      footer.append(summaryEl, fRight);
      netV4Pane.appendChild(footer);
    }

    mBody.appendChild(profilePane);
    if (netV4Pane) {
      mBody.appendChild(netV4Pane);
      if (activateDetailTab) activateDetailTab(activeDetailTab);
    }

    // 1.5. [6.1] Danh mục Sản phẩm thuộc NCC (READ-ONLY cho Sales; Thêm/Sửa/Xóa CHỈ cho Founder / Admin / Phòng SP)
    const productsCard = el(doc, 'section', 'tt-sup-v2-card tt-sup-products-card');
    productsCard.setAttribute('data-supplier-products-section', 'true');
    productsCard.setAttribute('data-supplier-code', sup.supplierCode);
    productsCard.style.marginTop = '10px';
    profilePane.appendChild(productsCard);

    let supProducts = Array.isArray(sup.catalogProducts) ? sup.catalogProducts.map((p) => ({ ...p })) : [];
    let supProductsLoading = Boolean(client && typeof client.listSupplierProducts === 'function');
    let supProductsError = '';
    let editingProduct = null; // null = closed, {} = new, { productId, ... } = edit

    function renderSupplierProductsSection() {
      productsCard.innerHTML = '';
      const pHead = el(doc, 'div', 'tt-sup-v2-card-head');
      pHead.style.display = 'flex';
      pHead.style.alignItems = 'center';
      pHead.style.justifyContent = 'space-between';
      pHead.style.gap = '8px';
      pHead.appendChild(el(doc, 'h3', 'tt-commit-title', 'Danh mục Sản phẩm thuộc NCC'));
      if (canCreateSupplier) {
        const addProdBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', '+ Thêm sản phẩm');
        addProdBtn.type = 'button';
        addProdBtn.setAttribute('data-supplier-product-action', 'add');
        addProdBtn.addEventListener('click', () => {
          editingProduct = { productId: '', name: '', code: '', unit: '', defaultSellVnd: '', description: '' };
          renderSupplierProductsSection();
        });
        pHead.appendChild(addProdBtn);
      }
      productsCard.appendChild(pHead);

      if (supProductsError) {
        const eBox = el(doc, 'div', 'tt-ol-meta-hint', supProductsError);
        eBox.style.color = '#B91C1C';
        productsCard.appendChild(eBox);
      }

      if (canCreateSupplier && editingProduct) {
        const formBox = el(doc, 'div', 'tt-commit-editor');
        formBox.setAttribute('data-supplier-product-form', 'true');
        formBox.style.marginTop = '8px';
        formBox.style.marginBottom = '8px';

        const gridF = el(doc, 'div', 'tt-commit-editor-grid');
        const pNameInp = doc.createElement('input');
        pNameInp.type = 'text';
        pNameInp.className = 'tt-ol-input';
        pNameInp.placeholder = 'VD: Vé Bà Nà Hills Người lớn / Xe 16 chỗ đón sân bay';
        pNameInp.value = String(editingProduct.name || '');
        pNameInp.setAttribute('data-product-field', 'name');

        const pCodeInp = doc.createElement('input');
        pCodeInp.type = 'text';
        pCodeInp.className = 'tt-ol-input';
        pCodeInp.placeholder = 'Mã SP / phân loại (tùy chọn)';
        pCodeInp.value = String(editingProduct.code || '');
        pCodeInp.setAttribute('data-product-field', 'code');

        const pUnitInp = doc.createElement('input');
        pUnitInp.type = 'text';
        pUnitInp.className = 'tt-ol-input';
        pUnitInp.placeholder = 'Đơn vị (Vé, Chuyến, Suất, Gói...)';
        pUnitInp.value = String(editingProduct.unit || '');
        pUnitInp.setAttribute('data-product-field', 'unit');

        const pPriceInp = doc.createElement('input');
        pPriceInp.type = 'number';
        pPriceInp.min = '0';
        pPriceInp.className = 'tt-ol-input';
        pPriceInp.placeholder = 'Giá bán gợi ý VND (tùy chọn)';
        pPriceInp.value = editingProduct.defaultSellVnd ? String(editingProduct.defaultSellVnd) : '';
        pPriceInp.setAttribute('data-product-field', 'defaultSellVnd');

        const mkPField = (lbl, inp) => {
          const w = el(doc, 'label', 'tt-ol-field');
          w.append(el(doc, 'span', 'tt-ol-label', lbl), inp);
          gridF.appendChild(w);
        };
        mkPField('Tên sản phẩm *', pNameInp);
        mkPField('Mã / Phân loại', pCodeInp);
        mkPField('Đơn vị tính', pUnitInp);
        mkPField('Giá bán gợi ý (VND)', pPriceInp);
        formBox.appendChild(gridF);

        const pDescInp = doc.createElement('input');
        pDescInp.type = 'text';
        pDescInp.className = 'tt-ol-input';
        pDescInp.placeholder = 'Mô tả ngắn / quy cách áp dụng...';
        pDescInp.value = String(editingProduct.description || '');
        pDescInp.setAttribute('data-product-field', 'description');
        const descWrap = el(doc, 'label', 'tt-ol-field');
        descWrap.append(el(doc, 'span', 'tt-ol-label', 'Mô tả sản phẩm'), pDescInp);
        formBox.appendChild(descWrap);

        const fActs = el(doc, 'div', 'tt-ol-head-actions');
        fActs.style.marginTop = '8px';
        const cancelPBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
        cancelPBtn.type = 'button';
        cancelPBtn.addEventListener('click', () => {
          editingProduct = null;
          renderSupplierProductsSection();
        });
        const savePBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', editingProduct.productId ? 'Lưu sản phẩm' : 'Thêm vào danh mục');
        savePBtn.type = 'button';
        savePBtn.setAttribute('data-supplier-product-action', 'save');
        savePBtn.addEventListener('click', async () => {
          const cleanPName = pNameInp.value.trim();
          if (!cleanPName) {
            toast('Vui lòng nhập Tên sản phẩm thuộc NCC.', 'warning');
            pNameInp.focus();
            return;
          }
          if (!client || typeof client.upsertSupplierProduct !== 'function') {
            toast('OpsClient chưa hỗ trợ upsertSupplierProduct.', 'error');
            return;
          }
          savePBtn.disabled = true;
          try {
            const defaultSellNum = pPriceInp.value.trim() ? Math.max(0, Math.round(Number(pPriceInp.value) || 0)) : null;
            await client.upsertSupplierProduct({
              supplierCode: sup.supplierCode,
              ...(editingProduct.productId ? { productId: editingProduct.productId } : {}),
              name: cleanPName,
              code: pCodeInp.value.trim(),
              unit: pUnitInp.value.trim(),
              defaultSellVnd: defaultSellNum,
              description: pDescInp.value.trim()
            });
            editingProduct = null;
            toast(`Đã lưu sản phẩm "${cleanPName}" cho NCC ${shortCode}.`, 'success');
            await loadSupplierProducts();
          } catch (err) {
            toast(err?.message || 'Không thể lưu sản phẩm NCC.', 'error');
            savePBtn.disabled = false;
          }
        });
        fActs.append(cancelPBtn, savePBtn);
        formBox.appendChild(fActs);
        productsCard.appendChild(formBox);
      }

      if (supProductsLoading) {
        productsCard.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Đang tải danh mục sản phẩm thuộc NCC...'));
        return;
      }

      if (!supProducts.length) {
        productsCard.appendChild(
          el(
            doc,
            'div',
            'tt-ol-meta-hint',
            canCreateSupplier
              ? 'Chưa có sản phẩm con trong danh mục NCC. Nhấn "+ Thêm sản phẩm" để bổ sung.'
              : 'Chưa có sản phẩm con trong danh mục NCC (khi tạo đơn, mô tả dịch vụ sẽ chỉ lưu trên đơn).'
          )
        );
        return;
      }

      const pList = el(doc, 'div', 'tt-sup-products-list');
      pList.style.display = 'flex';
      pList.style.flexDirection = 'column';
      pList.style.gap = '6px';
      pList.style.marginTop = '6px';
      for (const prod of supProducts) {
        const pid = String(prod.productId || prod.id || '');
        const pRow = el(doc, 'div', 'tt-sup-v2-order-row');
        pRow.setAttribute('data-supplier-product-row', pid || prod.name || '');
        pRow.style.display = 'flex';
        pRow.style.alignItems = 'center';
        pRow.style.justifyContent = 'space-between';
        pRow.style.gap = '8px';

        const pInfo = el(doc, 'div');
        const pTitle = el(doc, 'strong', '', String(prod.name || prod.productName || 'Sản phẩm'));
        pInfo.appendChild(pTitle);
        const metaParts = [
          prod.code ? `Mã: ${prod.code}` : '',
          prod.unit ? `ĐVT: ${prod.unit}` : '',
          Number(prod.defaultSellVnd) > 0 ? `Giá gợi ý: ${formatFundVnd(prod.defaultSellVnd)}` : '',
          prod.description || ''
        ].filter(Boolean);
        if (metaParts.length) {
          pInfo.appendChild(el(doc, 'div', 'tt-ol-meta-hint', metaParts.join(' · ')));
        }
        pRow.appendChild(pInfo);

        if (canCreateSupplier) {
          const pActs = el(doc, 'div', 'tt-ol-head-actions');
          const eBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Sửa');
          eBtn.type = 'button';
          eBtn.setAttribute('data-supplier-product-action', 'edit');
          eBtn.setAttribute('data-product-id', pid);
          eBtn.addEventListener('click', () => {
            editingProduct = {
              productId: pid,
              name: prod.name || prod.productName || '',
              code: prod.code || '',
              unit: prod.unit || '',
              defaultSellVnd: prod.defaultSellVnd || '',
              description: prod.description || ''
            };
            renderSupplierProductsSection();
          });
          const dBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Xóa');
          dBtn.type = 'button';
          dBtn.setAttribute('data-supplier-product-action', 'delete');
          dBtn.setAttribute('data-product-id', pid);
          dBtn.style.color = '#B91C1C';
          dBtn.addEventListener('click', async () => {
            if (!client || typeof client.deleteSupplierProduct !== 'function') return;
            dBtn.disabled = true;
            try {
              await client.deleteSupplierProduct({ supplierCode: sup.supplierCode, productId: pid });
              toast(`Đã xóa sản phẩm "${prod.name || ''}".`, 'success');
              await loadSupplierProducts();
            } catch (err) {
              toast(err?.message || 'Không thể xóa sản phẩm NCC.', 'error');
              dBtn.disabled = false;
            }
          });
          pActs.append(eBtn, dBtn);
          pRow.appendChild(pActs);
        }
        pList.appendChild(pRow);
      }
      productsCard.appendChild(pList);
    }

    async function loadSupplierProducts() {
      if (!client || typeof client.listSupplierProducts !== 'function') {
        supProductsLoading = false;
        renderSupplierProductsSection();
        return;
      }
      supProductsLoading = true;
      supProductsError = '';
      renderSupplierProductsSection();
      try {
        const res = await client.listSupplierProducts({ supplierCode: sup.supplierCode });
        if (destroyed || !activeModal) return;
        const rows = Array.isArray(res?.products)
          ? res.products
          : (Array.isArray(res?.catalogProducts) ? res.catalogProducts : (Array.isArray(res?.items) ? res.items : []));
        supProducts = rows.filter((p) => p && p.isDeleted !== true);
        sup.catalogProducts = supProducts;
        supProductsLoading = false;
        renderSupplierProductsSection();
      } catch (err) {
        if (destroyed || !activeModal) return;
        supProductsLoading = false;
        supProductsError = err?.message || 'Không thể tải danh mục sản phẩm NCC.';
        renderSupplierProductsSection();
      }
    }
    loadSupplierProducts();

    // 2. Hotel Order Statistics + Independent Room Fund Block + Compact Orders in Period
    if (sup.serviceType === 'hotel') {
      const commitSection = el(doc, 'section', 'tt-commit-section tt-sup-v2-body');
      commitSection.setAttribute('data-commit-board', sup.supplierCode);
      profilePane.appendChild(commitSection);

      const curYearNum = new Date().getFullYear();
      const curMonthNum = new Date().getMonth() + 1;
      const curQuarterNum = Math.ceil(curMonthNum / 3);

      // Order Filter state (independent from Fund Period!)
      let periodMode = 'all_year'; // 'month' | 'quarter' | 'all_year' | 'custom'
      let filterYear = '';
      let filterMonth = curMonthNum;
      let filterQuarter = curQuarterNum;
      let customFromDate = '';
      let customToDate = '';
      let dateBasis = 'check_in'; // 'check_in' | 'check_out' | 'booking_date'
      let showMissingOrders = false;
      let showAllOrders = false;

      // Fund Period state (STRICTLY INDEPENDENT from Order Filter!)
      let fundPeriodMode = 'contract'; // 'contract' | 'quarter' | 'month' | 'year'
      let fundYear = String(curYearNum);
      let fundQuarter = curQuarterNum;
      let fundMonth = curMonthNum;

      let boardData = null;

      async function loadCommitBoard() {
        commitSection.innerHTML = '';
        commitSection.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Đang tải thống kê đơn & quỹ phòng...'));
        try {
          if (!client || typeof client.getSupplierCommitBoard !== 'function') {
            throw new Error('OpsClient chưa hỗ trợ getSupplierCommitBoard.');
          }
          const res = await client.getSupplierCommitBoard(sup.supplierCode, {});
          if (destroyed || !activeModal) return;
          boardData = res;
          latestBoardData = res;
          renderCommitBoard();
        } catch (err) {
          if (destroyed || !activeModal) return;
          commitSection.innerHTML = '';
          const errBox = el(doc, 'div', 'tt-ol-state-box is-error');
          errBox.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không thể tải dữ liệu thống kê đơn'));
          errBox.appendChild(el(doc, 'div', '', err?.message || 'Lỗi kết nối máy chủ.'));
          commitSection.appendChild(errBox);
        }
      }

      // Sanitized compact order list (ONLY this supplier's service portion — ZERO NET/payment/sensitive guest PII!)
      function buildCompactOrdersList(ordersList) {
        const listWrap = el(doc, 'div', 'tt-sup-v2-orders-list');
        for (const rawOrd of ordersList) {
          const ord = sanitizeSupplierOrderPreview(rawOrd);
          const row = el(doc, 'div', 'tt-sup-v2-order-row');
          row.setAttribute('data-sup-order-row', ord.orderCode || ord.itemId || '');

          const topLine = el(doc, 'div', 'tt-sup-v2-order-top');
          if (ord.orderCode && typeof ctx.onOpenOrderDetail === 'function') {
            const linkBtn = el(doc, 'button', 'tt-ol-code-link', ord.orderCode);
            linkBtn.type = 'button';
            linkBtn.addEventListener('click', () => {
              closeModal();
              ctx.onOpenOrderDetail(ord.orderCode);
            });
            topLine.appendChild(linkBtn);
          } else {
            topLine.appendChild(el(doc, 'strong', '', ord.orderCode || '—'));
          }

          if (ord.supplierCodeRef) {
            topLine.appendChild(el(doc, 'span', 'tt-ol-badge st-confirmed', ord.supplierCodeRef));
          } else {
            topLine.appendChild(el(doc, 'span', 'tt-ol-badge st-waiting_supplier', 'Chờ CODE'));
          }
          row.appendChild(topLine);

          const detailLine = el(doc, 'div', 'tt-sup-v2-order-meta');
          const roomTxt = ord.roomName || 'Dịch vụ phòng';
          const stayTxt = `${formatShortDateVi(ord.checkIn) || 'Thiếu ngày'} – ${formatShortDateVi(ord.checkOut) || 'Thiếu ngày'}`;
          const qtyTxt = `${ord.rooms}p × ${ord.nights}đ (${ord.roomNights} đêm)`;
          detailLine.textContent = `${roomTxt} · ${stayTxt} · ${qtyTxt}`;
          row.appendChild(detailLine);

          listWrap.appendChild(row);
        }
        return listWrap;
      }

      function renderCommitBoard() {
        destroyDetailDatePicker();
        commitSection.innerHTML = '';

        const contract = boardData?.contract || {};
        const nightOrders = Array.isArray(boardData?.nightTrackingOrders) ? boardData.nightTrackingOrders : [];
        const effYearForStats = periodMode === 'all_year' ? filterYear : (filterYear || String(curYearNum));

        const stats = computeClientNightStats(nightOrders, {
          periodMode,
          year: effYearForStats,
          month: periodMode === 'month' ? filterMonth : 0,
          quarter: periodMode === 'quarter' ? filterQuarter : 0,
          fromDate: periodMode === 'custom' ? customFromDate : '',
          toDate: periodMode === 'custom' ? customToDate : '',
          dateBasis
        });

        const fundSummary = computeClientFundPeriodSummary(boardData, sup, {
          mode: fundPeriodMode,
          year: fundYear,
          quarter: fundQuarter,
          month: fundMonth
        });

        // ===== BLOCK A: THỐNG KÊ ĐƠN =====
        const statsSection = el(doc, 'div', 'tt-sup-v2-card');
        statsSection.setAttribute('data-night-stats-section', 'true');

        const statsHead = el(doc, 'div', 'tt-sup-v2-card-head');
        statsHead.appendChild(el(doc, 'h3', 'tt-commit-title', 'Thống kê đơn'));
        statsSection.appendChild(statsHead);

        // Filter Bar: 1 Kỳ selector + sub-controls (including 1-box DateRangePicker for Khoảng tùy chọn)
        const filterRow = el(doc, 'div', 'tt-sup-v2-filter-row');
        filterRow.setAttribute('data-night-filter-bar', 'true');

        const periodSel = doc.createElement('select');
        periodSel.className = 'tt-commit-year-sel';
        periodSel.setAttribute('aria-label', 'Kỳ thống kê');
        periodSel.setAttribute('data-night-filter', 'periodMode');
        for (const po of NIGHT_PERIOD_OPTIONS) {
          const o = doc.createElement('option');
          o.value = po.value;
          o.textContent = `Kỳ: ${po.label}`;
          if (periodMode === po.value) o.selected = true;
          periodSel.appendChild(o);
        }
        periodSel.value = periodMode;
        periodSel.addEventListener('change', () => {
          periodMode = periodSel.value;
          if ((periodMode === 'month' || periodMode === 'quarter') && !filterYear) {
            filterYear = String(curYearNum);
          }
          showAllOrders = false;
          renderCommitBoard();
        });
        filterRow.appendChild(periodSel);

        const availYears = new Set([curYearNum - 1, curYearNum, curYearNum + 1, curYearNum + 2]);
        for (const ord of nightOrders) {
          for (const d of [ord.checkIn, ord.checkOut, ord.bookingDate]) {
            if (d && /^\d{4}/.test(d)) availYears.add(Number(d.slice(0, 4)));
          }
        }
        const sortedYears = Array.from(availYears).filter(Number.isFinite).sort((a, b) => a - b);

        if (periodMode === 'custom') {
          const customHost = el(doc, 'div', 'tt-sup-v2-custom-range');
          customHost.setAttribute('data-night-custom-range-host', 'true');
          filterRow.appendChild(customHost);
          activeDetailDatePicker = mountDateRangePicker(customHost, {
            doc,
            allowSameDay: true,
            fromDate: customFromDate,
            toDate: customToDate,
            placeholder: 'Chọn khoảng ngày',
            onChange: ({ fromDate, toDate }) => {
              customFromDate = fromDate || '';
              customToDate = toDate || fromDate || '';
              showAllOrders = false;
              renderCommitBoard();
            }
          });
        } else {
          const yearSel = doc.createElement('select');
          yearSel.className = 'tt-commit-year-sel';
          yearSel.setAttribute('aria-label', 'Chọn năm thống kê');
          yearSel.setAttribute('data-night-filter', 'year');
          if (periodMode === 'all_year') {
            const optAll = doc.createElement('option');
            optAll.value = '';
            optAll.textContent = 'Tất cả năm';
            if (filterYear === '') optAll.selected = true;
            yearSel.appendChild(optAll);
          }
          for (const y of sortedYears) {
            const o = doc.createElement('option');
            o.value = String(y);
            o.textContent = `Năm ${y}`;
            if (effYearForStats === String(y)) o.selected = true;
            yearSel.appendChild(o);
          }
          yearSel.addEventListener('change', () => {
            filterYear = yearSel.value;
            showAllOrders = false;
            renderCommitBoard();
          });
          filterRow.appendChild(yearSel);

          if (periodMode === 'month') {
            const monthSel = doc.createElement('select');
            monthSel.className = 'tt-commit-year-sel';
            monthSel.setAttribute('aria-label', 'Chọn tháng');
            monthSel.setAttribute('data-night-filter', 'month');
            for (let m = 1; m <= 12; m++) {
              const o = doc.createElement('option');
              o.value = String(m);
              o.textContent = `Tháng ${String(m).padStart(2, '0')}`;
              if (filterMonth === m) o.selected = true;
              monthSel.appendChild(o);
            }
            monthSel.addEventListener('change', () => {
              filterMonth = Number(monthSel.value) || 1;
              showAllOrders = false;
              renderCommitBoard();
            });
            filterRow.appendChild(monthSel);
          } else if (periodMode === 'quarter') {
            const qSel = doc.createElement('select');
            qSel.className = 'tt-commit-year-sel';
            qSel.setAttribute('aria-label', 'Chọn quý');
            qSel.setAttribute('data-night-filter', 'quarter');
            const qLabels = [
              [1, 'Quý I'],
              [2, 'Quý II'],
              [3, 'Quý III'],
              [4, 'Quý IV']
            ];
            for (const [qv, ql] of qLabels) {
              const o = doc.createElement('option');
              o.value = String(qv);
              o.textContent = ql;
              if (filterQuarter === qv) o.selected = true;
              qSel.appendChild(o);
            }
            qSel.addEventListener('change', () => {
              filterQuarter = Number(qSel.value) || 1;
              showAllOrders = false;
              renderCommitBoard();
            });
            filterRow.appendChild(qSel);
          }
        }
        statsSection.appendChild(filterRow);

        // 3 Horizontal Visible Buttons: Check-in | Check-out | Ngày đặt (VN date fields, NEVER createdAt!)
        const basisBar = el(doc, 'div', 'tt-sup-v2-basis-bar');
        basisBar.setAttribute('role', 'group');
        basisBar.setAttribute('aria-label', 'Tính theo loại ngày');
        basisBar.setAttribute('data-night-filter', 'dateBasis');
        for (const bo of NIGHT_DATE_BASIS_OPTIONS) {
          const isAct = dateBasis === bo.value;
          const bBtn = el(
            doc,
            'button',
            `tt-sup-v2-basis-btn${isAct ? ' is-active' : ''}`,
            bo.label
          );
          bBtn.type = 'button';
          bBtn.setAttribute('data-date-basis', bo.value);
          bBtn.setAttribute('aria-pressed', isAct ? 'true' : 'false');
          bBtn.addEventListener('click', () => {
            if (dateBasis === bo.value) return;
            dateBasis = bo.value;
            showAllOrders = false;
            renderCommitBoard();
          });
          basisBar.appendChild(bBtn);
        }
        statsSection.appendChild(basisBar);

        const basisObj = NIGHT_DATE_BASIS_OPTIONS.find((x) => x.value === dateBasis) || NIGHT_DATE_BASIS_OPTIONS[0];
        const boundsHint = el(
          doc,
          'div',
          'tt-ol-meta-hint',
          `Mốc lọc: ${stats.periodBoundsLabel} · Theo ${basisObj.label} (giờ VN) · 1 đơn đếm 1 lần.`
        );
        boundsHint.setAttribute('data-night-period-bounds', stats.periodBoundsLabel);
        statsSection.appendChild(boundsHint);

        // 2 KPI Tiles: Đã có CODE | Chờ CODE
        const kpiPair = el(doc, 'div', 'tt-sup-v2-kpi-pair');

        const confirmedBox = el(doc, 'div', 'tt-commit-kpi is-green');
        confirmedBox.setAttribute('data-night-metric', 'confirmedOrders');
        confirmedBox.appendChild(el(doc, 'div', 'tt-commit-kpi-lbl', 'Đã có CODE'));
        confirmedBox.appendChild(el(doc, 'div', 'tt-commit-kpi-val', `${stats.confirmedOrdersCount} đơn`));
        confirmedBox.appendChild(el(doc, 'div', 'tt-commit-kpi-sub', `${stats.confirmedCodeNights} đêm`));
        kpiPair.appendChild(confirmedBox);

        const pendingBox = el(doc, 'div', 'tt-commit-kpi is-amber');
        pendingBox.setAttribute('data-night-metric', 'pendingOrders');
        pendingBox.appendChild(el(doc, 'div', 'tt-commit-kpi-lbl', 'Chờ CODE'));
        pendingBox.appendChild(el(doc, 'div', 'tt-commit-kpi-val', `${stats.pendingOrdersCount} đơn`));
        pendingBox.appendChild(el(doc, 'div', 'tt-commit-kpi-sub', `${stats.pendingNights} đêm`));
        kpiPair.appendChild(pendingBox);

        statsSection.appendChild(kpiPair);

        // Isolated Missing Data Warning (NEVER shows 0 for missing data, NEVER uses createdAt for bookingDate!)
        if (stats.missingDateOrdersCount > 0) {
          const missBox = el(doc, 'div', 'tt-sup-v2-missing-box');
          missBox.setAttribute('data-night-missing-section', 'true');
          const mHead = el(doc, 'div', 'tt-commit-drill-head');
          mHead.appendChild(
            el(
              doc,
              'span',
              '',
              `Thiếu dữ liệu ngày (${stats.missingDateOrdersCount} đơn · ${stats.missingDateNights} đêm) — tách riêng, không ghi 0`
            )
          );
          const toggleMiss = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', showMissingOrders ? 'Thu gọn' : 'Xem đơn thiếu');
          toggleMiss.type = 'button';
          toggleMiss.addEventListener('click', () => {
            showMissingOrders = !showMissingOrders;
            renderCommitBoard();
          });
          mHead.appendChild(toggleMiss);
          missBox.appendChild(mHead);
          missBox.appendChild(
            el(
              doc,
              'div',
              'tt-ol-meta-hint',
              'Đơn chưa có dữ liệu ngày tương ứng (tuyệt đối không lấy Ngày tạo thay Ngày đặt) được báo riêng để tránh sai số.'
            )
          );
          if (showMissingOrders) {
            missBox.appendChild(buildCompactOrdersList(stats.missingDateOrders));
          }
          statsSection.appendChild(missBox);
        }

        commitSection.appendChild(statsSection);

        // ===== BLOCK B: KHỐI QUỸ PHÒNG ĐỘC LẬP (CHỈ HIỆN KHI CÓ CẤU HÌNH QUỸ THỰC TẾ) =====
        if (fundSummary.hasFundBlock) {
          const fundCard = el(doc, 'div', 'tt-sup-v2-card tt-sup-v2-fund-card');
          fundCard.setAttribute('data-commit-ledger-section', 'true');
          fundCard.setAttribute('data-fund-quota-block', 'true');
          fundCard.setAttribute('data-fund-block-state', fundSummary.fundState);

          const fundHead = el(doc, 'div', 'tt-sup-v2-card-head');
          const fundTitleWrap = el(doc, 'div', 'tt-commit-title-group');
          fundTitleWrap.appendChild(el(doc, 'h4', 'tt-commit-title', 'Quỹ phòng (Kỳ quỹ độc lập)'));
          if (contract.approvalStatus === 'pending_approval') {
            fundTitleWrap.appendChild(el(doc, 'span', 'tt-ol-badge st-waiting_supplier', 'Chờ duyệt'));
          }
          fundHead.appendChild(fundTitleWrap);

          // Independent Fund Period Selector (separate from Order Filter!)
          const fundCtrl = el(doc, 'div', 'tt-sup-v2-fund-controls');
          const fundModeSel = doc.createElement('select');
          fundModeSel.className = 'tt-commit-year-sel';
          fundModeSel.setAttribute('aria-label', 'Kỳ quỹ độc lập');
          fundModeSel.setAttribute('data-fund-period-select', 'true');
          for (const [val, lbl] of [
            ['contract', 'Kỳ hiệu lực hiện tại'],
            ['quarter', 'Theo quý'],
            ['month', 'Theo tháng'],
            ['year', 'Theo năm']
          ]) {
            const o = doc.createElement('option');
            o.value = val;
            o.textContent = lbl;
            if (fundPeriodMode === val) o.selected = true;
            fundModeSel.appendChild(o);
          }
          fundModeSel.value = fundPeriodMode;
          fundModeSel.addEventListener('change', () => {
            fundPeriodMode = fundModeSel.value;
            renderCommitBoard();
          });
          fundCtrl.appendChild(fundModeSel);

          if (fundPeriodMode !== 'contract') {
            const fYearSel = doc.createElement('select');
            fYearSel.className = 'tt-commit-year-sel';
            fYearSel.setAttribute('aria-label', 'Năm kỳ quỹ');
            fYearSel.setAttribute('data-fund-period-year', 'true');
            for (const y of sortedYears) {
              const o = doc.createElement('option');
              o.value = String(y);
              o.textContent = `Năm ${y}`;
              if (fundYear === String(y)) o.selected = true;
              fYearSel.appendChild(o);
            }
            fYearSel.addEventListener('change', () => {
              fundYear = fYearSel.value;
              renderCommitBoard();
            });
            fundCtrl.appendChild(fYearSel);

            if (fundPeriodMode === 'quarter') {
              const fQSel = doc.createElement('select');
              fQSel.className = 'tt-commit-year-sel';
              fQSel.setAttribute('aria-label', 'Quý kỳ quỹ');
              fQSel.setAttribute('data-fund-period-quarter', 'true');
              for (const [qv, ql] of [[1, 'Quý I'], [2, 'Quý II'], [3, 'Quý III'], [4, 'Quý IV']]) {
                const o = doc.createElement('option');
                o.value = String(qv);
                o.textContent = ql;
                if (fundQuarter === qv) o.selected = true;
                fQSel.appendChild(o);
              }
              fQSel.addEventListener('change', () => {
                fundQuarter = Number(fQSel.value) || 1;
                renderCommitBoard();
              });
              fundCtrl.appendChild(fQSel);
            } else if (fundPeriodMode === 'month') {
              const fMSel = doc.createElement('select');
              fMSel.className = 'tt-commit-year-sel';
              fMSel.setAttribute('aria-label', 'Tháng kỳ quỹ');
              fMSel.setAttribute('data-fund-period-month', 'true');
              for (let m = 1; m <= 12; m++) {
                const o = doc.createElement('option');
                o.value = String(m);
                o.textContent = `Tháng ${String(m).padStart(2, '0')}`;
                if (fundMonth === m) o.selected = true;
                fMSel.appendChild(o);
              }
              fMSel.addEventListener('change', () => {
                fundMonth = Number(fMSel.value) || 1;
                renderCommitBoard();
              });
              fundCtrl.appendChild(fMSel);
            }
          }
          fundHead.appendChild(fundCtrl);
          fundCard.appendChild(fundHead);

          const fundPeriodNote = el(
            doc,
            'div',
            'tt-ol-meta-hint',
            `Kỳ quỹ: ${fundSummary.periodLabel} · Tách đêm thực ở qua ranh giới kỳ (không tính ngày trả phòng).`
          );
          fundPeriodNote.setAttribute('data-fund-period-label', fundSummary.periodLabel);
          fundCard.appendChild(fundPeriodNote);

          // Founder approval bar if pending
          if (boardData?.canApproveCommit && contract.approvalStatus === 'pending_approval') {
            const apBar = el(doc, 'div', 'tt-commit-approve-bar');
            apBar.appendChild(el(doc, 'span', '', 'Cấu hình quỹ đang chờ Founder / người ủy quyền duyệt.'));
            const apActs = el(doc, 'div', 'tt-commit-approve-actions');
            const approveBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Duyệt quỹ');
            approveBtn.type = 'button';
            approveBtn.addEventListener('click', async () => {
              approveBtn.disabled = true;
              try {
                await client.approveSupplierCommit(sup.supplierCode, { decision: 'approve' });
                toast(`Đã duyệt quỹ cho ${shortCode}.`, 'success');
                await loadCommitBoard();
              } catch (err) {
                toast(err?.message || 'Không thể duyệt quỹ.', 'error');
                approveBtn.disabled = false;
              }
            });
            apActs.appendChild(approveBtn);
            apBar.appendChild(apActs);
            fundCard.appendChild(apBar);
          }

          // 3 Columns: Đã bán | Đang giữ | Còn lại (NEVER cross-summing pools; no_target shows "Chưa có chỉ tiêu")
          const threeCol = el(doc, 'div', 'tt-fund-3col');
          threeCol.setAttribute('data-fund-3col', 'true');

          const colSold = el(doc, 'div', 'tt-fund-col is-sold');
          colSold.setAttribute('data-fund-col', 'sold');
          colSold.appendChild(el(doc, 'div', 'tt-fund-col-k', 'Đã bán'));
          colSold.appendChild(el(doc, 'div', 'tt-fund-col-v', `${fundSummary.soldNights} đêm`));
          threeCol.appendChild(colSold);

          const colHold = el(doc, 'div', 'tt-fund-col is-holding');
          colHold.setAttribute('data-fund-col', 'holding');
          colHold.appendChild(el(doc, 'div', 'tt-fund-col-k', 'Đang giữ'));
          colHold.appendChild(el(doc, 'div', 'tt-fund-col-v', `${fundSummary.holdingNights} đêm`));
          threeCol.appendChild(colHold);

          const colRem = el(doc, 'div', `tt-fund-col ${fundSummary.fundState === 'no_target' ? 'is-no-target' : 'is-remaining'}`);
          colRem.setAttribute('data-fund-col', 'remaining');
          colRem.appendChild(el(doc, 'div', 'tt-fund-col-k', 'Còn lại'));
          colRem.appendChild(el(doc, 'div', 'tt-fund-col-v', fundSummary.remainingLabel));
          threeCol.appendChild(colRem);

          fundCard.appendChild(threeCol);

          // Separate Pool Breakdown (no cross-pool summing!)
          if (fundSummary.pools.length > 1) {
            const poolsWrap = el(doc, 'div', 'tt-fund-pools');
            for (const p of fundSummary.pools) {
              const pRow = el(doc, 'div', 'tt-fund-pool-row');
              pRow.setAttribute('data-fund-pool-row', p.key);
              pRow.appendChild(el(doc, 'span', 'tt-fund-pool-name', p.label));
              pRow.appendChild(
                el(doc, 'span', 'tt-fund-pool-vals', `Đã bán: ${p.sold} · Đang giữ: ${p.holding} · Còn lại: ${p.remainingLabel}`)
              );
              poolsWrap.appendChild(pRow);
            }
            fundCard.appendChild(poolsWrap);
          }

          commitSection.appendChild(fundCard);
        } else if (fundSummary.showTopAccountVolumeOnly) {
          // Top Account without fund config: ONLY show volume (NO quota / remaining block!)
          const topCard = el(doc, 'div', 'tt-sup-v2-card tt-sup-v2-top-volume');
          topCard.setAttribute('data-top-account-volume', 'true');
          topCard.appendChild(el(doc, 'div', 'tt-commit-kpi-lbl', 'Top Account · Sản lượng thực bán'));
          topCard.appendChild(el(doc, 'div', 'tt-commit-kpi-val', `${fundSummary.topAccountSoldNights} đêm`));
          topCard.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Cơ sở Top Account không cấu hình quỹ phòng — chỉ theo dõi sản lượng thực bán.'));
          commitSection.appendChild(topCard);
        }

        // ===== BLOCK C: ĐƠN TRONG KỲ GỌN + NÚT "XEM TẤT CẢ ĐƠN >" =====
        const ordersCard = el(doc, 'div', 'tt-sup-v2-card');
        ordersCard.setAttribute('data-sup-orders-in-period', 'true');

        const ordHead = el(doc, 'div', 'tt-sup-v2-card-head');
        ordHead.appendChild(el(doc, 'h4', 'tt-commit-title', `Đơn trong kỳ (${stats.matchedOrders.length})`));

        const viewAllBtn = el(doc, 'button', 'tt-sup-v2-link-btn', showAllOrders ? 'Thu gọn' : 'Xem tất cả đơn >');
        viewAllBtn.type = 'button';
        viewAllBtn.setAttribute('data-sup-action', 'view-all-orders');
        viewAllBtn.addEventListener('click', () => {
          if (typeof ctx.onNavigateOrders === 'function' && !showAllOrders) {
            closeModal();
            ctx.onNavigateOrders({ supplierCode: sup.supplierCode });
            return;
          }
          showAllOrders = !showAllOrders;
          renderCommitBoard();
        });
        ordHead.appendChild(viewAllBtn);
        ordersCard.appendChild(ordHead);

        if (stats.matchedOrders.length === 0) {
          ordersCard.appendChild(el(doc, 'div', 'tt-ol-meta-hint', `Chưa có đơn nào trong ${stats.periodLabel}.`));
        } else {
          const previewList = showAllOrders ? stats.matchedOrders : stats.matchedOrders.slice(0, 5);
          ordersCard.appendChild(buildCompactOrdersList(previewList));
        }

        commitSection.appendChild(ordersCard);
      }

      loadCommitBoard();
    } else if (sup.notes) {
      profilePane.appendChild(el(doc, 'div', 'tt-ol-note-box', `Ghi chú nội bộ: ${sup.notes}`));
    }
  }

  /* ==================== ISSUE #1: EXPORT 328 MAPPING & INTEGRATED A..I EMAIL IMPORT ==================== */

  function openExportFacilityMappingModal() {
    const { mBody, mFoot } = buildModalShell('Xuất bảng ánh xạ 328 Mã NCC - ID cơ sở', { wide: true });
    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        'Xuất bảng đối chiếu 1-1 Mã NCC (KS0001..KS0328) với ID cơ sở Cổng CTV (facilityId) và TTKS ID để Phòng Sản phẩm XLOOKUP chính xác, tuyệt đối không ghép mờ theo tên.'
      )
    );

    const statusEl = el(doc, 'div', 'tt-ol-meta-count', 'Đang tải bảng ánh xạ từ máy chủ...');
    const tableHost = el(doc, 'div');
    mBody.append(statusEl, tableHost);

    let mappingRows = [];

    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeModal);

    const copyBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Sao chép TSV (dán Google Sheets)');
    copyBtn.type = 'button';
    copyBtn.disabled = true;

    const dlBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Tải CSV chuẩn (.csv)');
    dlBtn.type = 'button';
    dlBtn.disabled = true;

    function buildDelimited(sep) {
      const headers = ['Mã NCC', 'Tên cơ sở', 'Loại dịch vụ', 'Khu vực', 'ID cơ sở (facilityId)', 'TTKS ID', 'Mã cũ'];
      const lines = [headers.join(sep)];
      for (const r of mappingRows) {
        const vals = [r.supplierCode, r.supplierName, r.serviceType, r.area, r.facilityId, r.ttksId, r.legacyAlias];
        lines.push(sep === ',' ? vals.map(escapeCsvCell).join(',') : vals.map((v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t'));
      }
      return lines.join('\r\n');
    }

    copyBtn.addEventListener('click', async () => {
      try {
        const tsv = buildDelimited('\t');
        if (globalThis?.navigator?.clipboard?.writeText) {
          await globalThis.navigator.clipboard.writeText(tsv);
          toast(`Đã sao chép ${mappingRows.length} dòng bảng ánh xạ (TSV).`, 'success');
        } else {
          toast('Trình duyệt không hỗ trợ Clipboard API — vui lòng dùng nút Tải CSV.', 'warning');
        }
      } catch (err) {
        toast(err?.message || 'Không thể sao chép bảng ánh xạ.', 'error');
      }
    });

    dlBtn.addEventListener('click', () => {
      try {
        const csv = '\uFEFF' + buildDelimited(',');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = doc.createElement('a');
        a.href = url;
        a.download = `MAP_328_NCC_CO_SO_${new Date().toISOString().slice(0, 10)}.csv`;
        doc.body.appendChild(a);
        a.click();
        doc.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast(`Đã tải xuống tệp ánh xạ ${mappingRows.length} cơ sở.`, 'success');
      } catch (err) {
        toast(err?.message || 'Không thể tải tệp CSV.', 'error');
      }
    });

    mFoot.append(closeBtn, copyBtn, dlBtn);

    (async () => {
      try {
        const res = await client.exportFacilityMapping({});
        if (destroyed || !activeModal) return;
        mappingRows = Array.isArray(res?.rows) ? res.rows : (Array.isArray(res?.mappings) ? res.mappings : []);
        statusEl.textContent = `Tổng ${mappingRows.length} NCC (${res?.hotelCount || 0} khách sạn · ${res?.mappedFacilityCount || 0} đã gắn facilityId).`;
        copyBtn.disabled = mappingRows.length === 0;
        dlBtn.disabled = mappingRows.length === 0;

        if (mappingRows.length > 0) {
          const wrap = el(doc, 'div', 'tt-import-preview-wrap');
          const tbl = el(doc, 'table', 'tt-import-table');
          const thead = doc.createElement('thead');
          const hr = doc.createElement('tr');
          for (const h of ['Mã NCC', 'Tên cơ sở', 'Khu vực', 'facilityId', 'TTKS ID']) {
            hr.appendChild(el(doc, 'th', '', h));
          }
          thead.appendChild(hr);
          tbl.appendChild(thead);
          const tb = doc.createElement('tbody');
          for (const r of mappingRows.slice(0, 150)) {
            const tr = doc.createElement('tr');
            tr.appendChild(el(doc, 'td', '', r.supplierCode || '—'));
            tr.appendChild(el(doc, 'td', '', r.supplierName || '—'));
            tr.appendChild(el(doc, 'td', '', r.area || '—'));
            tr.appendChild(el(doc, 'td', '', r.facilityId || 'Chưa gắn'));
            tr.appendChild(el(doc, 'td', '', r.ttksId || '—'));
            tb.appendChild(tr);
          }
          tbl.appendChild(tb);
          wrap.appendChild(tbl);
          tableHost.appendChild(wrap);
        }
      } catch (err) {
        if (!destroyed && activeModal) {
          statusEl.textContent = `Lỗi tải bảng ánh xạ: ${err?.message || 'Không thể kết nối.'}`;
        }
      }
    })();
  }

  function openIntegratedEmailImportModal() {
    if (!canEdit) return;
    const { mBody, mFoot } = buildModalShell('Nhập danh mục Email NCC tích hợp (Cột A..I)', { wide: true });

    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        'Dán bảng cột A..I (A: Mã NCC | B: Tên cơ sở | C: Khu vực | D: Loại DV | E: Email chính To | F: Email CC ngăn cách dấu ; | G: Trạng thái email | H: TTKS ID | I: ID cơ sở facilityId). Hệ thống tự bỏ cứng cột J, kiểm chéo 1-1 A <-> I (lệch mã đẩy vào Khớp mơ hồ, không tự tạo mã mới).'
      )
    );

    const field = el(doc, 'label', 'tt-ol-field');
    field.appendChild(el(doc, 'span', 'tt-ol-label', 'Dữ liệu bảng A..I (sao chép trực tiếp từ Google Sheets/Excel hoặc ngăn cách dấu |)'));
    const area = doc.createElement('textarea');
    area.className = 'tt-ol-textarea';
    area.rows = 6;
    area.placeholder = 'KS0001\tAn Hải Resort\tĐà Nẵng\thotel\tbooking@anhai.vn\tsales@anhai.vn;res@anhai.vn\tĐã xác minh\tTTKS01\tfac_001';
    field.appendChild(area);
    mBody.appendChild(field);

    const previewHost = el(doc, 'div');
    mBody.appendChild(previewHost);

    let lastRows = [];
    let lastRes = null;

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const previewBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Kiểm tra chéo A..I (Xem trước)');
    previewBtn.type = 'button';

    const commitBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Lưu danh mục Email A..I');
    commitBtn.type = 'button';
    commitBtn.disabled = true;

    function renderIntegratedPreview(res) {
      previewHost.innerHTML = '';
      if (!res) return;

      const stats = el(doc, 'div', 'tt-import-stats');
      const addStat = (k, v, cls) => {
        const s = el(doc, 'div', `tt-import-stat ${cls}`);
        s.appendChild(el(doc, 'div', 'tt-import-stat-k', k));
        s.appendChild(el(doc, 'div', 'tt-import-stat-v', String(v)));
        stats.appendChild(s);
      };
      addStat('Khớp 1-1 hợp lệ', res.matchedCount || 0, 'is-ok');
      addStat('Đẩy hàng đợi mờ hồ', res.ambiguousCount || 0, 'is-warn');
      addStat('Cảnh báo Email/CC', res.warningCount || 0, 'is-err');
      previewHost.appendChild(stats);

      if (Array.isArray(res.warnings) && res.warnings.length > 0) {
        const warnBox = el(doc, 'div', 'tt-ol-note-box');
        warnBox.style.marginTop = '8px';
        warnBox.appendChild(el(doc, 'strong', '', `Cảnh báo cần rà soát (${res.warnings.length}):`));
        for (const w of res.warnings.slice(0, 10)) {
          warnBox.appendChild(el(doc, 'div', 'tt-ol-meta-hint', w.message || `${w.supplierCode || ''}: ${w.code || ''}`));
        }
        previewHost.appendChild(warnBox);
      }

      if (Array.isArray(res.matchedRows) && res.matchedRows.length > 0) {
        const wrap = el(doc, 'div', 'tt-import-preview-wrap');
        wrap.style.marginTop = '8px';
        const tbl = el(doc, 'table', 'tt-import-table');
        const thead = doc.createElement('thead');
        const hr = doc.createElement('tr');
        for (const h of ['Mã NCC', 'facilityId', 'Email chính (To)', 'CC phía NCC (;)', 'Trạng thái']) {
          hr.appendChild(el(doc, 'th', '', h));
        }
        thead.appendChild(hr);
        tbl.appendChild(thead);
        const tb = doc.createElement('tbody');
        for (const r of res.matchedRows.slice(0, 120)) {
          const tr = doc.createElement('tr');
          tr.appendChild(el(doc, 'td', '', r.supplierCode || '—'));
          tr.appendChild(el(doc, 'td', '', r.facilityId || '—'));
          tr.appendChild(el(doc, 'td', '', r.bookingEmail || 'Trống'));
          tr.appendChild(el(doc, 'td', '', Array.isArray(r.bookingCcEmails) && r.bookingCcEmails.length ? r.bookingCcEmails.join('; ') : '—'));
          tr.appendChild(el(doc, 'td', '', r.emailVerifiedStatus || '—'));
          tb.appendChild(tr);
        }
        tbl.appendChild(tb);
        wrap.appendChild(tbl);
        previewHost.appendChild(wrap);
      }
    }

    previewBtn.addEventListener('click', async () => {
      const parsed = parseIntegratedAToIText(area.value);
      if (!parsed.length) {
        toast('Vui lòng dán ít nhất 1 dòng dữ liệu bảng A..I.', 'warning');
        return;
      }
      previewBtn.disabled = true;
      commitBtn.disabled = true;
      try {
        const res = await client.importIntegratedSupplierEmails(parsed, { dryRun: true });
        lastRows = parsed;
        lastRes = res;
        renderIntegratedPreview(res);
        commitBtn.disabled = !((res?.matchedCount || 0) > 0 || (res?.ambiguousCount || 0) > 0);
      } catch (err) {
        toast(err?.message || 'Không thể kiểm tra chéo bảng A..I.', 'error');
      } finally {
        previewBtn.disabled = false;
      }
    });

    commitBtn.addEventListener('click', async () => {
      if (!lastRows.length || !lastRes) return;
      commitBtn.disabled = true;
      previewBtn.disabled = true;
      try {
        const res = await client.importIntegratedSupplierEmails(lastRows, { dryRun: false });
        toast(
          `Đã cập nhật ${res?.updatedCount || 0} NCC · Đẩy ${res?.ambiguousCount || 0} dòng lệch vào hàng đợi mờ hồ.`,
          'success'
        );
        closeModal();
        await loadSuppliers();
      } catch (err) {
        toast(err?.message || 'Không thể lưu danh mục Email A..I.', 'error');
        commitBtn.disabled = false;
        previewBtn.disabled = false;
      }
    });

    mFoot.append(cancelBtn, previewBtn, commitBtn);
  }

  /* ==================== PILOT 3-COL EMAIL IMPORT MODAL (ISSUE #3) ==================== */

  function openPilotEmailImportModal() {
    if (!canEdit) return;
    const { mBody, mFoot } = buildModalShell('Nhập Email NCC Pilot (3 cột)', { wide: true });

    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        'Dán bảng 3 cột: Mã NCC | Tên cơ sở | Email đặt phòng (hỗ trợ sao chép trực tiếp từ Excel/Google Sheets hoặc phân tách bằng dấu | / ;). Hệ thống chỉ cập nhật email vào NCC khớp mã, không tạo trùng cơ sở và giữ chế độ gửi email: preview_only.'
      )
    );

    const field = el(doc, 'label', 'tt-ol-field');
    field.appendChild(el(doc, 'span', 'tt-ol-label', 'Danh sách 3 cột (Mã NCC | Tên cơ sở | Email đặt phòng)'));
    const area = doc.createElement('textarea');
    area.className = 'tt-ol-textarea';
    area.rows = 6;
    area.placeholder = 'KS0001 | An Hải Resort | booking@anhai.example\nKS0002 | Shilla Monogram | reservation@shilla.example';
    field.appendChild(area);
    mBody.appendChild(field);

    const previewHost = el(doc, 'div');
    mBody.appendChild(previewHost);

    let lastPreviewRows = [];
    let lastPreviewResult = null;

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const previewBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Xem trước đối khớp');
    previewBtn.type = 'button';

    const commitBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Xác nhận cập nhật Email');
    commitBtn.type = 'button';
    commitBtn.disabled = true;

    function renderPreview(res) {
      previewHost.innerHTML = '';
      if (!res) return;

      const stats = el(doc, 'div', 'tt-import-stats');
      const addStat = (k, v, cls) => {
        const s = el(doc, 'div', `tt-import-stat ${cls}`);
        s.appendChild(el(doc, 'div', 'tt-import-stat-k', k));
        s.appendChild(el(doc, 'div', 'tt-import-stat-v', String(v)));
        stats.appendChild(s);
      };
      addStat('Khớp mã hợp lệ', res.matchedCount || 0, 'is-ok');
      addStat('Không thấy mã NCC', res.missingCount || 0, 'is-warn');
      addStat('Email sai / trống', res.invalidCount || 0, 'is-err');
      previewHost.appendChild(stats);

      const allPreviewRows = [
        ...(Array.isArray(res.matchedRows) ? res.matchedRows.map((r) => ({ ...r, _status: 'Khớp mã', _cls: 'st-confirmed' })) : []),
        ...(Array.isArray(res.missingRows) ? res.missingRows.map((r) => ({ ...r, _status: 'Không thấy mã', _cls: 'st-waiting_supplier' })) : []),
        ...(Array.isArray(res.invalidRows) ? res.invalidRows.map((r) => ({ ...r, _status: 'Email sai', _cls: 'st-cancelled' })) : [])
      ];

      if (allPreviewRows.length > 0) {
        const wrap = el(doc, 'div', 'tt-import-preview-wrap');
        wrap.style.marginTop = '8px';
        const tbl = el(doc, 'table', 'tt-import-table');
        const thead = doc.createElement('thead');
        const hr = doc.createElement('tr');
        for (const h of ['Mã NCC', 'Cơ sở', 'Email đặt phòng', 'Kết quả']) {
          hr.appendChild(el(doc, 'th', '', h));
        }
        thead.appendChild(hr);
        tbl.appendChild(thead);

        const tb = doc.createElement('tbody');
        for (const r of allPreviewRows.slice(0, 120)) {
          const tr = doc.createElement('tr');
          tr.appendChild(el(doc, 'td', '', r.supplierCode || r.inputCode || '—'));
          tr.appendChild(el(doc, 'td', '', r.supplierName || r.inputName || '—'));
          tr.appendChild(el(doc, 'td', '', r.bookingEmail || r.rawEmail || '—'));
          const tdS = doc.createElement('td');
          tdS.appendChild(el(doc, 'span', `tt-ol-badge ${r._cls}`, r._status));
          tr.appendChild(tdS);
          tb.appendChild(tr);
        }
        tbl.appendChild(tb);
        wrap.appendChild(tbl);
        previewHost.appendChild(wrap);
      }

      previewHost.appendChild(
        el(
          doc,
          'div',
          'tt-ol-meta-hint',
          `Chế độ gửi email hiện tại: ${res.gmailSendMode || 'preview_only'} (an toàn Pilot).`
        )
      );
    }

    previewBtn.addEventListener('click', async () => {
      const parsed = parsePilot3ColText(area.value);
      if (!parsed.length) {
        toast('Vui lòng dán ít nhất 1 dòng dữ liệu 3 cột.', 'warning');
        return;
      }
      previewBtn.disabled = true;
      commitBtn.disabled = true;
      try {
        const res = await client.importPilotSupplierEmails(parsed, { dryRun: true });
        lastPreviewRows = parsed;
        lastPreviewResult = res;
        renderPreview(res);
        commitBtn.disabled = !(res?.matchedCount > 0);
      } catch (err) {
        toast(err?.message || 'Không thể xem trước đối khớp email.', 'error');
      } finally {
        previewBtn.disabled = false;
      }
    });

    commitBtn.addEventListener('click', async () => {
      if (!lastPreviewRows.length || !(lastPreviewResult?.matchedCount > 0)) return;
      commitBtn.disabled = true;
      previewBtn.disabled = true;
      try {
        const res = await client.importPilotSupplierEmails(lastPreviewRows, { dryRun: false });
        toast(`Đã cập nhật ${res?.updatedCount || 0} email đặt phòng NCC (giữ chế độ preview_only).`, 'success');
        closeModal();
        await loadSuppliers();
      } catch (err) {
        toast(err?.message || 'Không thể lưu danh sách email NCC.', 'error');
        commitBtn.disabled = false;
        previewBtn.disabled = false;
      }
    });

    mFoot.append(cancelBtn, previewBtn, commitBtn);
  }

  /* ==================== PILOT-ONLY CATALOG -> SUPPLIERS SYNC & RECONCILIATION MODAL (#5.2) ==================== */

  function openPilotCatalogSyncModal() {
    if (!canEdit) return;
    const { mBody, mFoot } = buildModalShell('Đồng bộ thử NCC từ Danh mục Cổng CTV (Pilot)', { wide: true });

    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        'Chế độ Pilot-First (khóa cứng không ghi sang Live): ghép ưu tiên theo facilityId, dùng diff-hash để không ghi thừa, giữ nguyên 100% mã NCC cũ (kể cả NCC-...) và email/CC/nhóm quỹ/ghi chú đã sửa tay; cơ sở trùng tên khả nghi chuyển vào "Cần ghép cơ sở".'
      )
    );

    const statusBox = el(doc, 'div', 'tt-ol-state-box');
    statusBox.setAttribute('data-pilot-sync-status', 'true');
    statusBox.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Đang quét đối chiếu thử Danh mục Cổng CTV -> Hồ sơ NCC (Pilot)...'));
    mBody.appendChild(statusBox);

    const reportHost = el(doc, 'div');
    reportHost.setAttribute('data-pilot-sync-report', 'true');
    mBody.appendChild(reportHost);

    let lastReport = null;
    let cachedHotels = [];

    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeModal);

    const previewBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Quét đối chiếu lại');
    previewBtn.type = 'button';

    const copyReportBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Sao chép báo cáo (TSV)');
    copyReportBtn.type = 'button';
    copyReportBtn.disabled = true;

    const applyBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Chạy đồng bộ thử lên Pilot');
    applyBtn.type = 'button';
    applyBtn.setAttribute('data-pilot-sync-action', 'apply');
    applyBtn.disabled = true;

    async function resolveCatalogForPilotSync() {
      let raw = detectCatalogHotels(ctx, params);
      if (!raw.length && Array.isArray(ctx?.state?.catalogHotels) && ctx.state.catalogHotels.length) {
        raw = ctx.state.catalogHotels.map(mapCatalogHotelToFacility).filter(Boolean);
      }
      if (!raw.length && typeof ctx?.ensureCatalogHotelsLoaded === 'function') {
        try {
          const loaded = await ctx.ensureCatalogHotelsLoaded();
          if (Array.isArray(loaded)) raw = loaded.map(mapCatalogHotelToFacility).filter(Boolean);
        } catch (_) {}
      }
      return raw.map((h) => ({
        facilityId: h.facilityId,
        id: h.facilityId,
        hotelName: h.name,
        name: h.name,
        region: h.region || h.location || ''
      }));
    }

    async function callPilotSyncApi(payload) {
      if (!client) throw new Error('OpsClient chưa sẵn sàng.');
      if (typeof client.syncCatalogToSuppliersPilot === 'function') {
        return client.syncCatalogToSuppliersPilot(payload);
      }
      if (typeof client._request === 'function') {
        return client._request('/api/ops-suppliers', {
          method: 'POST',
          body: { action: 'sync_catalog_to_suppliers_pilot', ...payload }
        });
      }
      throw new Error('OpsClient chưa hỗ trợ sync_catalog_to_suppliers_pilot.');
    }

    function renderReconciliationReport(res) {
      reportHost.innerHTML = '';
      if (!res) return;
      const stats = el(doc, 'div', 'tt-import-stats');
      stats.style.display = 'grid';
      stats.style.gridTemplateColumns = 'repeat(auto-fit, minmax(125px, 1fr))';
      stats.style.gap = '8px';
      stats.style.marginTop = '8px';
      const addStat = (k, v, cls = '') => {
        const s = el(doc, 'div', `tt-import-stat ${cls}`.trim());
        s.appendChild(el(doc, 'div', 'tt-import-stat-k', k));
        s.appendChild(el(doc, 'div', 'tt-import-stat-v', String(v)));
        stats.appendChild(s);
      };
      addStat('Tổng KS Danh mục', res.totalCatalogHotels || 0, '');
      addStat('Đã ghép', res.matchedCount || 0, 'is-ok');
      addStat(res.dryRun ? 'Sẽ tạo mới' : 'Đã tạo mới', res.createdCount || 0, 'is-ok');
      addStat('Chưa ghép', res.unmatchedCount || 0, 'is-warn');
      addStat('Cần ghép cơ sở', res.ambiguousNeedReviewCount || 0, 'is-err');
      addStat('To/CC xác minh', res.verifiedBookingToCcEligibleCount || 0, 'is-ok');
      reportHost.appendChild(stats);

      const rows = Array.isArray(res.rows) ? res.rows : [];
      if (rows.length > 0) {
        const wrap = el(doc, 'div', 'tt-import-preview-wrap');
        wrap.style.marginTop = '10px';
        const tbl = el(doc, 'table', 'tt-import-table');
        const thead = doc.createElement('thead');
        const hr = doc.createElement('tr');
        for (const h of ['Mã NCC', 'facilityId', 'Tên khách sạn / Khu vực', 'Trạng thái', 'Email To / CC xác minh', 'Ghi chú']) {
          hr.appendChild(el(doc, 'th', '', h));
        }
        thead.appendChild(hr);
        tbl.appendChild(thead);
        const tb = doc.createElement('tbody');
        const statusLabelMap = {
          matched: 'Đã ghép',
          created: res.dryRun ? 'Sẽ tạo mới' : 'Đã tạo mới',
          unmatched: 'Chưa ghép',
          ambiguous_need_review: 'Cần ghép cơ sở'
        };
        for (const r of rows.slice(0, 150)) {
          const tr = doc.createElement('tr');
          tr.appendChild(el(doc, 'td', '', r.supplierCode || '—'));
          tr.appendChild(el(doc, 'td', '', r.facilityId || '—'));
          tr.appendChild(el(doc, 'td', '', [r.hotelName || '—', r.region || ''].filter(Boolean).join(' · ')));
          tr.appendChild(el(doc, 'td', '', statusLabelMap[r.status] || r.status || '—'));
          const mailStr = r.verifiedToCcEligible
            ? [r.bookingEmail, Array.isArray(r.bookingCcEmails) && r.bookingCcEmails.length ? `CC: ${r.bookingCcEmails.join('; ')}` : ''].filter(Boolean).join(' | ')
            : (r.bookingEmail ? `${r.bookingEmail} (chưa xác minh)` : 'Chưa có');
          tr.appendChild(el(doc, 'td', '', mailStr));
          const noteStr = Array.isArray(r.candidateSupplierCodes) && r.candidateSupplierCodes.length > 0
            ? `${r.reason} (${r.candidateSupplierCodes.join(', ')})`
            : (r.reason || '—');
          tr.appendChild(el(doc, 'td', '', noteStr));
          tb.appendChild(tr);
        }
        tbl.appendChild(tb);
        wrap.appendChild(tbl);
        reportHost.appendChild(wrap);
      }
    }

    async function runPilotSync(dryRun) {
      previewBtn.disabled = true;
      applyBtn.disabled = true;
      statusBox.className = 'tt-ol-state-box';
      statusBox.innerHTML = '';
      statusBox.appendChild(
        el(doc, 'p', 'tt-ol-state-title', dryRun ? 'Đang chạy đối chiếu xem trước (Pilot)...' : 'Đang ghi đồng bộ thử lên Pilot...')
      );
      try {
        cachedHotels = await resolveCatalogForPilotSync();
        const payload = { dryRun };
        if (cachedHotels.length > 0) payload.catalogHotels = cachedHotels;
        const res = await callPilotSyncApi(payload);
        if (destroyed || !activeModal) return;
        lastReport = res;
        statusBox.innerHTML = '';
        statusBox.appendChild(
          el(
            doc,
            'p',
            'tt-ol-state-title',
            dryRun
              ? `Báo cáo đối chiếu Pilot (Xem trước): ${res.matchedCount || 0} đã ghép (${res.unchangedSkippedCount || 0} không đổi) · ${res.createdCount || 0} tạo mới · ${res.ambiguousNeedReviewCount || 0} cần ghép cơ sở`
              : `Đã hoàn tất đồng bộ thử Pilot: ${res.createdCount || 0} tạo mới · ${res.updatedMetadataCount || 0} cập nhật metadata · ${res.unchangedSkippedCount || 0} giữ nguyên (0 ghi thừa)`
          )
        );
        renderReconciliationReport(res);
        copyReportBtn.disabled = !Array.isArray(res?.rows) || res.rows.length === 0;
        applyBtn.disabled = !dryRun;
        if (!dryRun) {
          toast('Đã hoàn tất đồng bộ thử NCC trên Pilot.', 'success');
          await loadSuppliers();
        }
      } catch (err) {
        if (destroyed || !activeModal) return;
        statusBox.className = 'tt-ol-state-box is-error';
        statusBox.innerHTML = '';
        statusBox.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không thể chạy đồng bộ thử Pilot'));
        statusBox.appendChild(el(doc, 'div', '', err?.message || 'Lỗi kết nối máy chủ.'));
      } finally {
        if (!destroyed) previewBtn.disabled = false;
      }
    }

    previewBtn.addEventListener('click', () => runPilotSync(true));
    applyBtn.addEventListener('click', () => runPilotSync(false));
    copyReportBtn.addEventListener('click', async () => {
      const rows = Array.isArray(lastReport?.rows) ? lastReport.rows : [];
      if (!rows.length) return;
      const header = ['Mã NCC', 'facilityId', 'Tên khách sạn', 'Khu vực', 'Trạng thái', 'Email To', 'CC', 'Đủ đ/k xác minh', 'Ghi chú'];
      const lines = [header.join('\t')];
      for (const r of rows) {
        lines.push([
          r.supplierCode || '',
          r.facilityId || '',
          r.hotelName || '',
          r.region || '',
          r.status || '',
          r.bookingEmail || '',
          Array.isArray(r.bookingCcEmails) ? r.bookingCcEmails.join('; ') : '',
          r.verifiedToCcEligible ? 'Có' : 'Chưa',
          r.reason || ''
        ].map((x) => String(x).replace(/[\t\r\n]+/g, ' ')).join('\t'));
      }
      try {
        if (globalThis?.navigator?.clipboard?.writeText) {
          await globalThis.navigator.clipboard.writeText(lines.join('\r\n'));
          toast(`Đã sao chép báo cáo đối chiếu (${rows.length} dòng).`, 'success');
        }
      } catch (err) {
        toast(err?.message || 'Không thể sao chép báo cáo.', 'error');
      }
    });

    mFoot.append(closeBtn, copyReportBtn, previewBtn, applyBtn);
    runPilotSync(true);
  }

  /* ==================== AUTO-LINK CATALOG HOTELS (1-1) MODAL (#12) ==================== */

  function openAutoLinkCatalogModal() {
    if (!canEdit) return;
    const { mBody, mFoot } = buildModalShell('Ghép danh mục bảng giá khách sạn (1-1)');

    const intro = el(
      doc,
      'div',
      'tt-ol-note-box',
      'Tự động đối chiếu 1-1 khách sạn trong Danh mục NCC với bảng giá Cổng CTV (bỏ hậu tố sao 5*, 5 sao) để tự nạp đúng hạng phòng khi tạo đơn. Các cơ sở khớp mơ hồ sẽ được tách riêng để Phòng Sản phẩm kiểm tra, không tự ghép.'
    );
    mBody.appendChild(intro);

    const previewBox = el(doc, 'div', 'tt-ol-state-box');
    previewBox.setAttribute('data-auto-link-preview', 'true');
    previewBox.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Đang quét xem trước các cặp khớp 1-1...'));
    mBody.appendChild(previewBox);

    const listSlot = el(doc, 'div', 'tt-sup-autolink-results');
    listSlot.style.display = 'flex';
    listSlot.style.flexDirection = 'column';
    listSlot.style.gap = '10px';
    mBody.appendChild(listSlot);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const retryPreviewBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Quét lại');
    retryPreviewBtn.type = 'button';

    const confirmBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Xác nhận lưu ghép 1-1');
    confirmBtn.type = 'button';
    confirmBtn.setAttribute('data-action', 'confirm-auto-link');
    confirmBtn.disabled = true;

    let cachedCatalogHotels = [];
    let lastPreviewRes = null;

    async function resolveCatalogHotelsForLink() {
      let raw = [];
      if (Array.isArray(ctx?.state?.catalogHotels) && ctx.state.catalogHotels.length) {
        raw = ctx.state.catalogHotels;
      } else if (Array.isArray(globalThis?.window?.CATALOG?.hotels) && globalThis.window.CATALOG.hotels.length) {
        raw = globalThis.window.CATALOG.hotels;
      } else if (Array.isArray(globalThis?.__ttPortalCatalogHotels) && globalThis.__ttPortalCatalogHotels.length) {
        raw = globalThis.__ttPortalCatalogHotels;
      } else if (typeof ctx?.ensureCatalogHotelsLoaded === 'function') {
        try {
          const loaded = await ctx.ensureCatalogHotelsLoaded();
          if (Array.isArray(loaded)) raw = loaded;
        } catch (_) {}
      }
      return raw
        .filter((h) => h && typeof h === 'object' && (h.id || h.hotelId || h.facilityId))
        .map((h) => ({
          id: String(h.id || h.hotelId || h.facilityId || '').trim(),
          hotelName: String(h.hotelName || h.name || h.title || '').trim(),
          name: String(h.name || h.hotelName || h.title || '').trim()
        }))
        .filter((h) => h.id && h.hotelName);
    }

    async function runPreview() {
      if (!client || typeof client.autoLinkCatalogHotels !== 'function') {
        previewBox.className = 'tt-ol-state-box is-error';
        previewBox.innerHTML = '';
        previewBox.appendChild(el(doc, 'p', 'tt-ol-state-title', 'OpsClient chưa hỗ trợ autoLinkCatalogHotels.'));
        return;
      }
      confirmBtn.disabled = true;
      retryPreviewBtn.disabled = true;
      previewBox.className = 'tt-ol-state-box';
      previewBox.innerHTML = '';
      previewBox.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Đang đối chiếu 1-1 với danh mục bảng giá...'));
      listSlot.innerHTML = '';

      try {
        cachedCatalogHotels = await resolveCatalogHotelsForLink();
        const payload = { dryRun: true, chunkSize: 50 };
        if (cachedCatalogHotels.length > 0) {
          payload.catalogHotels = cachedCatalogHotels;
        }
        const res = await client.autoLinkCatalogHotels(payload);
        if (destroyed) return;
        lastPreviewRes = res || {};

        const alreadyLinked = Number(res?.alreadyLinkedCount || 0);
        const matched = Array.isArray(res?.matched) ? res.matched : [];
        const matchedCount = Number(res?.matchedCount ?? matched.length);
        const ambiguous = Array.isArray(res?.ambiguousReview) ? res.ambiguousReview : [];
        const ambiguousCount = Number(res?.ambiguousCount ?? ambiguous.length);
        const unlinkedCount = Number(res?.unlinkedCount || 0);

        previewBox.innerHTML = '';
        previewBox.appendChild(el(
          doc,
          'p',
          'tt-ol-state-title',
          `Kết quả xem trước: ${matchedCount} cặp khớp 1-1 mới · ${alreadyLinked} đã ghép sẵn · ${ambiguousCount} cần Phòng Sản phẩm kiểm · ${unlinkedCount} chưa có trên bảng giá`
        ));

        if (matched.length > 0) {
          const mCard = el(doc, 'div', 'tt-ol-note-box');
          mCard.appendChild(el(doc, 'strong', '', `Danh sách khớp 1-1 sẵn sàng lưu (${matched.length}):`));
          const ul = doc.createElement('ul');
          ul.style.margin = '6px 0 0';
          ul.style.paddingLeft = '18px';
          ul.style.maxHeight = '180px';
          ul.style.overflowY = 'auto';
          for (const pair of matched.slice(0, 60)) {
            const li = doc.createElement('li');
            li.style.fontSize = '12.5px';
            li.style.marginBottom = '3px';
            const supLabel = [pair.supplierCode, pair.supplierName || pair.name].filter(Boolean).join(' · ');
            const catLabel = [pair.catalogHotelName || pair.hotelName, pair.catalogHotelId ? `(${pair.catalogHotelId})` : ''].filter(Boolean).join(' ');
            li.textContent = `${supLabel} \u2192 ${catLabel}`;
            ul.appendChild(li);
          }
          if (matched.length > 60) {
            const moreLi = doc.createElement('li');
            moreLi.style.fontSize = '12px';
            moreLi.textContent = `...và ${matched.length - 60} cặp khớp 1-1 khác.`;
            ul.appendChild(moreLi);
          }
          mCard.appendChild(ul);
          listSlot.appendChild(mCard);
        }

        if (ambiguous.length > 0) {
          const aCard = el(doc, 'div', 'tt-ol-note-box');
          aCard.style.borderColor = '#F59E0B';
          aCard.style.background = '#FFFBEB';
          aCard.appendChild(el(doc, 'strong', '', `Cần Phòng Sản phẩm kiểm tra thủ công (${ambiguous.length} — KHÔNG tự ghép):`));
          const ul = doc.createElement('ul');
          ul.style.margin = '6px 0 0';
          ul.style.paddingLeft = '18px';
          ul.style.maxHeight = '160px';
          ul.style.overflowY = 'auto';
          for (const item of ambiguous.slice(0, 40)) {
            const li = doc.createElement('li');
            li.style.fontSize = '12.5px';
            li.style.marginBottom = '3px';
            const supLabel = [item.supplierCode, item.supplierName || item.name].filter(Boolean).join(' · ');
            const candTxt = Array.isArray(item.candidates) && item.candidates.length
              ? ` (Ứng viên: ${item.candidates.map((c) => (typeof c === 'string' ? c : (c.hotelName || c.name || c.id || ''))).filter(Boolean).join(', ')})`
              : (item.reason ? ` — ${item.reason}` : '');
            li.textContent = `${supLabel}${candTxt}`;
            ul.appendChild(li);
          }
          aCard.appendChild(ul);
          listSlot.appendChild(aCard);
        }

        confirmBtn.textContent = matchedCount > 0
          ? `Xác nhận lưu ghép 1-1 (${matchedCount} cặp)`
          : 'Không có cặp mới để lưu';
        confirmBtn.disabled = matchedCount <= 0;
      } catch (err) {
        if (destroyed) return;
        previewBox.className = 'tt-ol-state-box is-error';
        previewBox.innerHTML = '';
        previewBox.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không thể quét xem trước ghép danh mục'));
        previewBox.appendChild(el(doc, 'div', '', err?.message || 'Lỗi kết nối máy chủ.'));
      } finally {
        if (!destroyed) retryPreviewBtn.disabled = false;
      }
    }

    retryPreviewBtn.addEventListener('click', () => runPreview());

    confirmBtn.addEventListener('click', async () => {
      if (!lastPreviewRes || !client || typeof client.autoLinkCatalogHotels !== 'function') return;
      confirmBtn.disabled = true;
      retryPreviewBtn.disabled = true;
      cancelBtn.disabled = true;
      confirmBtn.textContent = 'Đang lưu ghép 1-1...';

      let totalSaved = 0;
      let rounds = 0;
      try {
        let keepGoing = true;
        while (keepGoing && rounds < 10) {
          rounds += 1;
          const payload = { dryRun: false, chunkSize: 50 };
          if (cachedCatalogHotels.length > 0) {
            payload.catalogHotels = cachedCatalogHotels;
          }
          const res = await client.autoLinkCatalogHotels(payload);
          const savedThisRound = Number(res?.updatedCount ?? res?.linkedCount ?? res?.matchedCount ?? 0);
          totalSaved += savedThisRound;
          const remaining = Number(res?.remainingCount || 0);
          keepGoing = Boolean(res?.hasMore === true || (remaining > 0 && savedThisRound > 0));
        }
        toast(`Đã lưu ghép 1-1 danh mục bảng giá cho ${totalSaved} khách sạn.`, 'success');
        closeModal();
        await loadSuppliers();
      } catch (err) {
        toast(err?.message || 'Không thể lưu ghép danh mục bảng giá.', 'error');
        confirmBtn.disabled = false;
        retryPreviewBtn.disabled = false;
        cancelBtn.disabled = false;
        confirmBtn.textContent = 'Xác nhận lưu ghép 1-1';
      }
    });

    mFoot.append(cancelBtn, retryPreviewBtn, confirmBtn);
    runPreview();
  }

  /* ==================== SCHEME C MIGRATION MODAL (ISSUE #3) ==================== */

  function openMigrateCodesModal() {
    if (!canEdit) return;
    const { mBody, mFoot } = buildModalShell('Chuẩn hóa mã NCC Phương án C');

    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        'Chuyển mã NCC cũ (NCC-000xxx) sang 8 dãy mã chuẩn theo loại dịch vụ: KS0001 (Khách sạn), VE001 (Vé tham quan), VMB01 (Vé máy bay), XE01 (Hãng xe), NH01 (Nhà hàng), TOUR001 (Tour / Landtour), DT01 (Du thuyền), TT01 (Đối tác thanh toán). Giữ nguyên mã cũ làm alias chuyển hướng ẩn để bảo toàn 100% lịch sử đơn hàng.'
      )
    );

    const statusLine = el(
      doc,
      'div',
      'tt-ol-meta-count',
      serverStats.legacyCodeCount > 0
        ? `Hiện còn ${serverStats.legacyCodeCount} cơ sở đang dùng mã NCC-000xxx cần chuẩn hóa.`
        : 'Tất cả cơ sở hiện tại đã sử dụng đúng quy chuẩn 8 tiền tố mã NCC (KS0001 / VE001 / VMB01 / XE01 / NH01 / TOUR001 / DT01 / TT01).'
    );
    mBody.appendChild(statusLine);

    const progressEl = el(doc, 'div', 'tt-ol-progress');
    progressEl.hidden = true;
    mBody.appendChild(progressEl);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const runBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Chạy chuẩn hóa theo đợt (100/lượt)');
    runBtn.type = 'button';
    runBtn.addEventListener('click', async () => {
      runBtn.disabled = true;
      cancelBtn.disabled = true;
      progressEl.hidden = false;

      let totalMigrated = 0;
      let rounds = 0;
      try {
        let hasMore = true;
        while (hasMore && rounds < 20) {
          rounds += 1;
          progressEl.textContent = `Đang chuẩn hóa lượt ${rounds} (đã xong ${totalMigrated} mã)...`;
          const res = await client.migrateSupplierCodes({});
          totalMigrated += Number(res?.migratedCount || 0);
          hasMore = res?.hasMore === true && Number(res?.migratedCount || 0) > 0;
          progressEl.textContent = `Đã chuẩn hóa ${totalMigrated} mã · Còn lại ${res?.remainingCount || 0} mã.`;
        }
        toast(`Hoàn tất chuẩn hóa ${totalMigrated} mã NCC sang Phương án C.`, 'success');
        closeModal();
        await loadSuppliers();
      } catch (err) {
        progressEl.textContent = `Lỗi: ${err?.message || 'Không thể chuẩn hóa mã NCC.'}`;
        toast(err?.message || 'Lỗi chuẩn hóa mã NCC.', 'error');
        runBtn.disabled = false;
        cancelBtn.disabled = false;
      }
    });

    mFoot.append(cancelBtn, runBtn);
  }

  /* ==================== SEED FACILITIES MODAL ==================== */

  function openSeedModal() {
    if (!canEdit) return;
    const detected = detectCatalogHotels(ctx, params);
    const { mBody, mFoot } = buildModalShell('Khởi tạo / Đồng bộ 328 cơ sở');

    const note = el(
      doc,
      'div',
      'tt-ol-note-box',
      'Hệ thống ánh xạ 1-1 theo ID cơ sở (facilityId) và cấp mã theo loại dịch vụ (KS0001..KHAC0001). Cơ sở đã có mã sẽ giữ nguyên bất biến; trường hợp thiếu ID hoặc trùng tên khác địa điểm sẽ chuyển sang Hàng đợi khớp mơ hồ.'
    );
    mBody.appendChild(note);

    const statusLine = el(
      doc,
      'div',
      'tt-ol-meta-count',
      detected.length > 0
        ? `Đã phát hiện ${detected.length} cơ sở khách sạn từ dữ liệu Cổng.`
        : 'Chưa phát hiện danh sách khách sạn nạp sẵn trong bộ nhớ trình duyệt. Bạn có thể dán mảng JSON danh sách cơ sở bên dưới.'
    );
    mBody.appendChild(statusLine);

    const jsonField = el(doc, 'label', 'tt-ol-field');
    jsonField.appendChild(
      el(
        doc,
        'span',
        'tt-ol-label',
        detected.length > 0
          ? 'Hoặc dán mảng JSON cơ sở tùy chỉnh (để trống để dùng danh sách đã phát hiện)'
          : 'Mảng JSON danh sách cơ sở (ví dụ: [{"facilityId":"ks-01","name":"An Hải Resort","location":"Đà Nẵng"}])'
      )
    );
    const jsonArea = doc.createElement('textarea');
    jsonArea.className = 'tt-ol-textarea';
    jsonArea.placeholder = '[{"facilityId":"ks-001","name":"Tên khách sạn","location":"Đà Nẵng"}]';
    jsonField.appendChild(jsonArea);
    mBody.appendChild(jsonField);

    const progressEl = el(doc, 'div', 'tt-ol-progress');
    progressEl.hidden = true;
    mBody.appendChild(progressEl);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const runBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Bắt đầu đồng bộ');
    runBtn.type = 'button';
    runBtn.addEventListener('click', async () => {
      let facilities = detected;
      const rawJson = jsonArea.value.trim();
      if (rawJson) {
        try {
          const parsed = JSON.parse(rawJson);
          if (!Array.isArray(parsed) || parsed.length === 0) {
            throw new Error('JSON phải là mảng chứa ít nhất 1 cơ sở.');
          }
          facilities = parsed.map(mapCatalogHotelToFacility).filter(Boolean);
        } catch (err) {
          toast(err?.message || 'JSON không hợp lệ.', 'error');
          return;
        }
      }

      if (!facilities.length) {
        toast('Chưa có dữ liệu cơ sở để khởi tạo.', 'warning');
        return;
      }

      runBtn.disabled = true;
      cancelBtn.disabled = true;
      progressEl.hidden = false;

      let totalCreated = 0;
      let totalExisting = 0;
      let totalAmbiguous = 0;

      try {
        for (let i = 0; i < facilities.length; i += SEED_CHUNK_SIZE) {
          const chunk = facilities.slice(i, i + SEED_CHUNK_SIZE);
          const doneCount = Math.min(facilities.length, i + chunk.length);
          progressEl.textContent = `Đang đồng bộ ${doneCount} / ${facilities.length} cơ sở...`;
          const res = await client.seedHotelSuppliers(chunk);
          totalCreated += Number(res?.createdCount ?? res?.created ?? 0) || 0;
          totalExisting += Number(res?.skippedExistingCount ?? res?.existingCount ?? res?.updatedCount ?? res?.skipped ?? 0) || 0;
          totalAmbiguous += Number(res?.ambiguousCount ?? res?.ambiguous ?? 0) || 0;
        }
        closeModal();
        toast(
          `Đồng bộ hoàn tất: tạo mới ${totalCreated}, giữ nguyên ${totalExisting}, khớp mơ hồ ${totalAmbiguous}.`,
          'success'
        );
        await loadSuppliers();
      } catch (err) {
        progressEl.textContent = `Lỗi: ${err?.message || 'Không thể đồng bộ.'}`;
        toast(err?.message || 'Lỗi khi đồng bộ cơ sở.', 'error');
        runBtn.disabled = false;
        cancelBtn.disabled = false;
      }
    });

    mFoot.appendChild(cancelBtn);
    mFoot.appendChild(runBtn);
  }

  /* ==================== CREATE / EDIT SUPPLIER MODAL (#5.1, #5.3, #19 CẤU HÌNH QUỸ, #21) ==================== */

  function openSupplierModal(existing = null, prefill = null, extraOpts = {}) {
    if (!canEdit) return;
    const isEdit = Boolean(existing);
    const seed = existing || prefill || {};
    const createIdempotencyKey = !isEdit
      ? `sup_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
      : '';
    let selectedFacilityId = String(seed.facilityId || '').trim();
    let selectedCatalogHotelId = String(seed.catalogHotelId || selectedFacilityId || '').trim();
    let selectedCatalogHotelName = String(seed.catalogHotelName || '').trim();

    const { mBody, mFoot } = buildModalShell(
      isEdit ? `Sửa hồ sơ · ${getDisplaySupplierCode(existing)}` : 'Thêm nhà cung cấp mới'
    );

    if (isEdit) {
      mBody.appendChild(
        el(
          doc,
          'div',
          'tt-ol-note-box',
          `Mã NCC: ${getDisplaySupplierCode(existing)} (giữ cố định, không cấp lại)`
        )
      );
    } else {
      mBody.appendChild(
        el(
          doc,
          'div',
          'tt-ol-note-box',
          'Mã NCC được tự cấp duy nhất khi lưu theo loại dịch vụ (KS0001, XE0001, VE0001, MB0001, LT0001, KHAC0001). Nếu cơ sở chưa có trên web/Sheet vẫn tạo được với trạng thái "Chưa ghép cơ sở".'
        )
      );
    }

    const mkField = (labelText, inputEl, parent = mBody) => {
      const wrap = el(doc, 'label', 'tt-ol-field');
      wrap.appendChild(el(doc, 'span', 'tt-ol-label', labelText));
      wrap.appendChild(inputEl);
      parent.appendChild(wrap);
      return wrap;
    };

    const nameInput = doc.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'tt-ol-input';
    nameInput.placeholder = 'Ví dụ: An Hải Riverside Resort';
    nameInput.value = seed.name || '';
    mkField('Tên cơ sở / Nhà cung cấp *', nameInput);

    const svcSel = doc.createElement('select');
    svcSel.className = 'tt-ol-select';
    svcSel.setAttribute('data-sup-field', 'serviceType');
    for (const st of SERVICE_TYPES) {
      const o = doc.createElement('option');
      o.value = st.value;
      o.textContent = st.label;
      if ((seed.serviceType || 'hotel') === st.value) o.selected = true;
      svcSel.appendChild(o);
    }
    mkField('Loại dịch vụ *', svcSel);

    // #5: 4 Independent Fund Group Checkboxes — IMMEDIATELY below Loại dịch vụ, ONLY visible when Khách sạn!
    const fundBox = el(doc, 'div', 'tt-ol-field tt-sup-fund-form-box');
    fundBox.setAttribute('data-sup-fund-groups-box', 'true');
    fundBox.style.padding = '10px 12px';
    fundBox.style.border = '1px solid #E5E7EB';
    fundBox.style.borderRadius = '10px';
    fundBox.style.background = '#F8FAFC';
    fundBox.appendChild(el(doc, 'span', 'tt-ol-label', 'Nhóm quỹ (chọn độc lập — có thể chọn nhiều)'));

    const fundCbRow = el(doc, 'div');
    fundCbRow.style.display = 'flex';
    fundCbRow.style.flexWrap = 'wrap';
    fundCbRow.style.gap = '12px';
    fundCbRow.style.marginTop = '6px';

    const seedFunds = Array.isArray(seed.fundGroups) ? seed.fundGroups : [];
    const fundCheckboxes = {};
    for (const key of FUND_GROUP_KEYS) {
      const lbl = el(doc, 'label', 'tt-ol-checkbox-row');
      lbl.style.margin = '0';
      const cb = doc.createElement('input');
      cb.type = 'checkbox';
      cb.setAttribute('data-fund-cb', key);
      cb.checked = isEdit && (
        seedFunds.includes(key)
        || (key === 'commit' && seed.hasCommit === true)
        || (key === 'voucher' && seed.hasVoucher === true)
        || (key === 'top_account' && seed.hasTopAccount === true)
        || (key === 'quy_om' && (seed.hasQuyOm === true || seed.allotmentEnabled === true))
      );
      fundCheckboxes[key] = cb;
      lbl.append(cb, el(doc, 'span', '', FUND_GROUP_LABELS[key] || key));
      fundCbRow.appendChild(lbl);
    }
    fundBox.appendChild(fundCbRow);
    fundBox.appendChild(
      el(
        doc,
        'div',
        'tt-ol-meta-hint',
        'Có thể tích/bỏ tích nhiều nhóm cùng lúc (Commit, Voucher, Top Account) — tự động đồng bộ sang cả KLV & Cổng CTV (không tự tạo/cộng/trừ quỹ Commit). Top Account không cộng vào chỉ tiêu Commit; chỉ Quỹ Ôm không tự vào mục Commit/Voucher Cổng CTV.'
      )
    );
    if (isEdit && existing.legacyCommitVoucherPending) {
      const pendNote = el(
        doc,
        'div',
        'tt-ol-meta-hint',
        'Hồ sơ đang thuộc danh mục Commit/Voucher cũ (chờ đối chiếu) — hãy chọn đúng nhóm Commit / Voucher / Top Account để hoàn tất phân loại.'
      );
      pendNote.style.color = '#92400E';
      fundBox.appendChild(pendNote);
    }
    mBody.appendChild(fundBox);

    // #5.1: Replace manual ID cơ sở input with searchable Existing Hotel Picker (shown when creating Hotel)
    const hotelSearchWrap = el(doc, 'div', 'tt-ol-field tt-sup-hotel-lookup-box');
    hotelSearchWrap.setAttribute('data-sup-hotel-lookup', 'true');
    const hotelSearchInput = doc.createElement('input');
    hotelSearchInput.type = 'search';
    hotelSearchInput.className = 'tt-ol-input';
    hotelSearchInput.placeholder = 'Tìm khách sạn có sẵn theo tên hoặc khu vực (để trống nếu chưa có trên web/Sheet)';
    hotelSearchInput.setAttribute('data-sup-field', 'hotelLookup');
    hotelSearchWrap.appendChild(el(doc, 'span', 'tt-ol-label', 'Tìm khách sạn có sẵn (Cổng CTV / Danh mục NCC)'));
    hotelSearchWrap.appendChild(hotelSearchInput);

    const linkedBanner = el(doc, 'div', 'tt-ol-meta-hint');
    linkedBanner.style.marginTop = '4px';
    const lookupResults = el(doc, 'div');
    lookupResults.style.display = 'flex';
    lookupResults.style.flexDirection = 'column';
    lookupResults.style.gap = '4px';
    lookupResults.style.marginTop = '4px';
    hotelSearchWrap.append(linkedBanner, lookupResults);
    if (!isEdit) {
      mBody.appendChild(hotelSearchWrap);
    }

    const catalogHotelsPool = detectCatalogHotels(ctx, params);

    const renderLinkedBanner = () => {
      linkedBanner.innerHTML = '';
      if (selectedFacilityId) {
        linkedBanner.appendChild(
          doc.createTextNode(`Đã chọn cơ sở trên Cổng CTV: ${selectedCatalogHotelName || nameInput.value || selectedFacilityId} (${selectedFacilityId}) `)
        );
        const clearBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Bỏ chọn');
        clearBtn.type = 'button';
        clearBtn.addEventListener('click', () => {
          selectedFacilityId = '';
          selectedCatalogHotelId = '';
          selectedCatalogHotelName = '';
          renderLinkedBanner();
        });
        linkedBanner.appendChild(clearBtn);
      } else {
        linkedBanner.textContent = 'Chưa chọn cơ sở có sẵn — lưu sẽ tạo mã NCC mới ở trạng thái "Chưa ghép cơ sở".';
      }
    };

    const renderHotelLookupMatches = () => {
      lookupResults.innerHTML = '';
      const q = normalizeFold(hotelSearchInput.value);
      if (!q || q.length < 2) return;

      const supHits = suppliers
        .filter((s) => s.serviceType === 'hotel' && normalizeFold(`${s.name} ${s.location} ${s.supplierCode}`).includes(q))
        .slice(0, 5);
      const existingFacIds = new Set(suppliers.map((s) => s.facilityId).filter(Boolean));
      const catHits = catalogHotelsPool
        .filter((h) => !existingFacIds.has(h.facilityId) && normalizeFold(`${h.name} ${h.location} ${h.facilityId}`).includes(q))
        .slice(0, 5);

      for (const s of supHits) {
        const btn = el(
          doc,
          'button',
          'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm',
          `[Đã có hồ sơ ${s.supplierCode}] ${s.name}${s.location ? ` · ${s.location}` : ''} — Mở hồ sơ cũ`
        );
        btn.type = 'button';
        btn.style.justifyContent = 'flex-start';
        btn.addEventListener('click', () => {
          toast(`Đã mở hồ sơ NCC có sẵn: ${s.supplierCode} · ${s.name}`, 'info');
          openSupplierModal(s);
        });
        lookupResults.appendChild(btn);
      }

      for (const h of catHits) {
        const btn = el(
          doc,
          'button',
          'tt-ol-btn tt-ol-btn-sm',
          `[Cổng CTV] ${h.name}${h.location ? ` · ${h.location}` : ''} — Chọn ghép cơ sở`
        );
        btn.type = 'button';
        btn.style.justifyContent = 'flex-start';
        btn.addEventListener('click', () => {
          selectedFacilityId = h.facilityId;
          selectedCatalogHotelId = h.facilityId;
          selectedCatalogHotelName = h.name;
          nameInput.value = h.name;
          if (h.location) locInput.value = h.location;
          hotelSearchInput.value = '';
          lookupResults.innerHTML = '';
          renderLinkedBanner();
        });
        lookupResults.appendChild(btn);
      }
    };

    hotelSearchInput.addEventListener('input', renderHotelLookupMatches);
    renderLinkedBanner();

    const syncHotelOnlyControls = () => {
      const isHotel = svcSel.value === 'hotel';
      fundBox.hidden = !isHotel;
      hotelSearchWrap.hidden = isEdit || !isHotel;
      if (!isHotel) {
        for (const key of FUND_GROUP_KEYS) {
          fundCheckboxes[key].checked = false;
        }
      }
    };
    svcSel.addEventListener('change', syncHotelOnlyControls);
    syncHotelOnlyControls();

    let customCodeInput = null;
    if (!isEdit) {
      customCodeInput = doc.createElement('input');
      customCodeInput.type = 'text';
      customCodeInput.className = 'tt-ol-input';
      customCodeInput.placeholder = 'Để trống để tự cấp (VD: KS0001, XE0001, LT0001...) hoặc nhập mã tùy chọn';
      customCodeInput.setAttribute('data-sup-field', 'supplierCode');
      mkField('Mã NCC (tùy chọn — mặc định tự cấp duy nhất)', customCodeInput);
    }

    const locInput = doc.createElement('input');
    locInput.type = 'text';
    locInput.className = 'tt-ol-input';
    locInput.placeholder = 'Tỉnh / Thành phố / Khu vực (phân biệt cơ sở cùng tên)';
    locInput.value = seed.location || '';
    mkField('Địa điểm / Khu vực', locInput);

    // M35.01 + M35.02: Verbatim text-preserving Phone field (preserves leading 0, +84, spaces, multi-numbers & Sales notes)
    const phoneInput = doc.createElement('input');
    phoneInput.type = 'text';
    phoneInput.className = 'tt-ol-input';
    phoneInput.placeholder = 'VD: 0236 3886 999 / +84 905 123 456 (Ms. Hoa Sales) — giữ nguyên định dạng chuỗi';
    phoneInput.value = seed.phoneRawText || seed.phone || '';
    phoneInput.setAttribute('data-sup-field', 'phoneRawText');
    mkField('SĐT / Liên hệ NCC (giữ nguyên chuỗi text)', phoneInput);

    // M35.02 Phase-2 Sheet uncoded row picker (optional when creating a hotel)
    let selectedAttachKsSheetRow = 0;
    if (!isEdit && typeof client?.findKsToanQuocUncodedMatches === 'function') {
      const sheetMatchBox = el(doc, 'div', 'tt-ol-field');
      sheetMatchBox.setAttribute('data-sup-ks-uncoded-box', 'true');
      const checkBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Kiểm tra dòng KS TOÀN QUỐC chưa gắn mã');
      checkBtn.type = 'button';
      checkBtn.setAttribute('data-sup-action', 'check-uncoded-ks-sheet');
      const sheetMatchOut = el(doc, 'div', 'tt-ol-meta-hint');
      sheetMatchOut.style.marginTop = '4px';
      checkBtn.addEventListener('click', async () => {
        if (svcSel.value !== 'hotel') {
          toast('Chỉ áp dụng ghép dòng KS TOÀN QUỐC cho loại Khách sạn.', 'info');
          return;
        }
        checkBtn.disabled = true;
        sheetMatchOut.textContent = 'Đang tìm dòng chưa gắn mã trên KS TOÀN QUỐC...';
        try {
          const res = await client.findKsToanQuocUncodedMatches({
            name: nameInput.value.trim(),
            region: locInput.value.trim()
          });
          const cands = Array.isArray(res?.candidates) ? res.candidates : [];
          sheetMatchOut.innerHTML = '';
          if (cands.length === 0) {
            selectedAttachKsSheetRow = 0;
            sheetMatchOut.textContent = 'Không tìm thấy dòng chưa gắn mã trùng tên — lưu sẽ tự thêm 1 dòng mới sạch trên KS TOÀN QUỐC.';
          } else {
            sheetMatchOut.appendChild(el(doc, 'div', '', `Tìm thấy ${cands.length} dòng chưa gắn S/T trên KS TOÀN QUỐC (chọn để ghép, chống tạo dòng trùng):`));
            for (const c of cands.slice(0, 5)) {
              const pickBtn = el(
                doc,
                'button',
                'tt-ol-btn tt-ol-btn-sm',
                `Hàng ${c.rowNumber}: ${c.hotelName}${c.region ? ` (${c.region})` : ''}${c.phoneRawText ? ` · SĐT: ${c.phoneRawText}` : ''}`
              );
              pickBtn.type = 'button';
              pickBtn.style.marginTop = '4px';
              pickBtn.setAttribute('data-ks-uncoded-row', String(c.rowNumber));
              pickBtn.addEventListener('click', () => {
                selectedAttachKsSheetRow = Number(c.rowNumber) || 0;
                if (!phoneInput.value.trim() && c.phoneRawText) phoneInput.value = c.phoneRawText;
                if (!locInput.value.trim() && c.region) locInput.value = c.region;
                sheetMatchOut.textContent = `Đã chọn ghép vào hàng ${selectedAttachKsSheetRow} trên KS TOÀN QUỐC (sẽ chỉ gắn S/T, giữ nguyên cột Sản phẩm).`;
              });
              sheetMatchOut.appendChild(pickBtn);
            }
          }
        } catch (err) {
          sheetMatchOut.textContent = err?.message || 'Không thể tra cứu dòng KS TOÀN QUỐC chưa gắn mã.';
        } finally {
          checkBtn.disabled = false;
        }
      });
      sheetMatchBox.append(checkBtn, sheetMatchOut);
      mBody.appendChild(sheetMatchBox);
    }

    // #5 + M11.09: Two separate email inputs with dynamic labels (Email đặt phòng vs Email đặt dịch vụ)
    const initialEmailLabels = getSupplierEmailFieldLabels(svcSel.value);
    const emailInput = doc.createElement('input');
    emailInput.type = 'email';
    emailInput.className = 'tt-ol-input';
    emailInput.placeholder = 'booking@supplier.vn (đúng 1 địa chỉ email, có thể để trống)';
    emailInput.value = seed.bookingEmail || '';
    emailInput.setAttribute('data-sup-field', 'bookingEmail');
    const emailFieldWrap = mkField(initialEmailLabels.toLabel, emailInput);
    const emailToLabelEl = emailFieldWrap.querySelector('.tt-ol-label');
    if (emailToLabelEl) emailToLabelEl.setAttribute('data-sup-email-to-label', 'true');

    const ccInput = doc.createElement('input');
    ccInput.type = 'text';
    ccInput.className = 'tt-ol-input';
    ccInput.placeholder = 'sales@supplier.vn; rsvn@supplier.vn (nhiều địa chỉ ngăn cách bởi dấu phẩy hoặc ;)';
    ccInput.value = Array.isArray(seed.bookingCcEmails) ? seed.bookingCcEmails.join('; ') : '';
    ccInput.setAttribute('data-sup-field', 'bookingCcEmails');
    const ccFieldWrap = mkField(initialEmailLabels.ccLabel, ccInput);
    const emailCcLabelEl = ccFieldWrap.querySelector('.tt-ol-label');
    if (emailCcLabelEl) emailCcLabelEl.setAttribute('data-sup-email-cc-label', 'true');

    const syncDynamicEmailLabels = () => {
      const lbls = getSupplierEmailFieldLabels(svcSel.value);
      if (emailToLabelEl) emailToLabelEl.textContent = lbls.toLabel;
      if (emailCcLabelEl) emailCcLabelEl.textContent = lbls.ccLabel;
    };
    svcSel.addEventListener('change', syncDynamicEmailLabels);

    const initialStatusSeed = canonicalizeSupplierEmailStatus(
      seed.emailVerifiedStatus || seed.emailStatus || (seed.bookingEmail && seed.emailVerified ? 'Đã xác minh' : ''),
      seed.bookingEmail || ''
    );
    const emailStatusSel = doc.createElement('select');
    emailStatusSel.className = 'tt-ol-select';
    emailStatusSel.setAttribute('data-sup-field', 'emailVerifiedStatus');
    const knownStatusValues = new Set(SUPPLIER_EMAIL_STATUS_OPTIONS.map((o) => o.value));
    const statusOptionsList = knownStatusValues.has(initialStatusSeed)
      ? SUPPLIER_EMAIL_STATUS_OPTIONS
      : [...SUPPLIER_EMAIL_STATUS_OPTIONS, { value: initialStatusSeed, label: initialStatusSeed }];
    for (const opt of statusOptionsList) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (opt.value === initialStatusSeed) o.selected = true;
      emailStatusSel.appendChild(o);
    }
    mkField('Trạng thái xác minh email', emailStatusSel);

    const verifyRow = el(doc, 'label', 'tt-ol-checkbox-row');
    const verifyCb = doc.createElement('input');
    verifyCb.type = 'checkbox';
    verifyCb.checked = Boolean(seed.bookingEmail && isAutoFillEligibleSupplierEmailStatus(initialStatusSeed));
    verifyCb.disabled = !emailInput.value.trim();
    verifyRow.appendChild(verifyCb);
    verifyRow.appendChild(
      el(doc, 'span', '', 'Đủ điều kiện tự động điền TO/CC khi Sales tạo đơn (Đã xác minh hoặc Chốt theo Sales)')
    );
    mBody.appendChild(verifyRow);

    emailStatusSel.addEventListener('change', () => {
      const hasEmail = Boolean(emailInput.value.trim());
      verifyCb.checked = Boolean(hasEmail && isAutoFillEligibleSupplierEmailStatus(emailStatusSel.value));
    });

    verifyCb.addEventListener('change', () => {
      const hasEmail = Boolean(emailInput.value.trim());
      if (verifyCb.checked && hasEmail) {
        if (!isAutoFillEligibleSupplierEmailStatus(emailStatusSel.value)) {
          emailStatusSel.value = isAutoFillEligibleSupplierEmailStatus(initialStatusSeed)
            ? initialStatusSeed
            : 'Đã xác minh';
        }
      } else if (!verifyCb.checked) {
        if (isAutoFillEligibleSupplierEmailStatus(emailStatusSel.value)) {
          emailStatusSel.value = hasEmail ? 'Chờ xác minh' : 'Chưa có email';
        }
      }
    });

    emailInput.addEventListener('input', () => {
      const hasEmail = Boolean(emailInput.value.trim());
      verifyCb.disabled = !hasEmail;
      if (!hasEmail) {
        verifyCb.checked = false;
        if (emailStatusSel.value !== 'Cần rà email') {
          emailStatusSel.value = 'Chưa có email';
        }
      } else if (emailStatusSel.value === 'Chưa có email') {
        emailStatusSel.value = 'Chờ xác minh';
      }
    });

    const noPriceRow = el(doc, 'label', 'tt-ol-checkbox-row');
    const noPriceCb = doc.createElement('input');
    noPriceCb.type = 'checkbox';
    noPriceCb.setAttribute('data-sup-field', 'noPriceNeeded');
    noPriceCb.checked = seed.noPriceNeeded === true || seed.priceSheetStatus === SUPPLIER_PRICE_SHEET_STATUSES.NO_PRICE_NEEDED;
    noPriceRow.appendChild(noPriceCb);
    noPriceRow.appendChild(
      el(doc, 'span', '', 'Không cần bảng giá (chỉ Founder / Quản lý / Sản phẩm thay đổi)')
    );
    mBody.appendChild(noPriceRow);

    const notesArea = doc.createElement('textarea');
    notesArea.className = 'tt-ol-textarea';
    notesArea.placeholder = 'Ghi chú nội bộ về quy cách đặt phòng / liên hệ...';
    notesArea.value = seed.notes || '';
    mkField('Ghi chú nội bộ', notesArea);

    // #19: Embedded "Cấu hình quỹ" section inside "Sửa hồ sơ" for hotels
    let fundCfgRefs = null;
    if (isEdit && (seed.serviceType || 'hotel') === 'hotel') {
      const contractSeed = extraOpts?.boardData?.contract || {};
      const fundCfgBox = el(doc, 'div', 'tt-commit-editor tt-sup-profile-fund-box');
      fundCfgBox.setAttribute('data-sup-profile-fund-config', 'true');
      fundCfgBox.appendChild(el(doc, 'strong', 'tt-ol-label', 'Cấu hình quỹ'));

      const hasContractRow = el(doc, 'label', 'tt-ol-checkbox-row');
      const hasContractCb = doc.createElement('input');
      hasContractCb.type = 'checkbox';
      hasContractCb.setAttribute('data-fund-cfg-field', 'hasCommitContract');
      hasContractCb.checked = contractSeed.hasCommitContract === true;
      hasContractRow.append(hasContractCb, el(doc, 'span', '', 'Kích hoạt hợp đồng quỹ Commit / LOCK'));
      fundCfgBox.appendChild(hasContractRow);

      const cfgGrid = el(doc, 'div', 'tt-commit-editor-grid');
      const quotaInp = doc.createElement('input');
      quotaInp.type = 'number';
      quotaInp.min = '0';
      quotaInp.className = 'tt-ol-input';
      quotaInp.placeholder = 'Để trống nếu chưa có chỉ tiêu';
      quotaInp.value = contractSeed.totalCommitQuota ? String(contractSeed.totalCommitQuota) : '';
      mkField('Chỉ tiêu quỹ (đêm)', quotaInp, cfgGrid);

      const unitSel = doc.createElement('select');
      unitSel.className = 'tt-ol-select';
      for (const [val, lbl] of Object.entries(COMMIT_UNIT_LABELS)) {
        const o = doc.createElement('option');
        o.value = val;
        o.textContent = lbl;
        if ((contractSeed.unit || 'room') === val) o.selected = true;
        unitSel.appendChild(o);
      }
      mkField('Đơn vị quỹ', unitSel, cfgGrid);

      const vfInp = doc.createElement('input');
      vfInp.type = 'date';
      vfInp.className = 'tt-ol-input';
      vfInp.value = contractSeed.validFrom || '';
      mkField('Hiệu lực quỹ từ', vfInp, cfgGrid);

      const vtInp = doc.createElement('input');
      vtInp.type = 'date';
      vtInp.className = 'tt-ol-input';
      vtInp.value = contractSeed.validTo || '';
      mkField('Hiệu lực quỹ đến', vtInp, cfgGrid);

      fundCfgBox.appendChild(cfgGrid);

      const saveFundBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Lưu cấu hình quỹ');
      saveFundBtn.type = 'button';
      saveFundBtn.setAttribute('data-fund-cfg-action', 'save');
      saveFundBtn.addEventListener('click', async () => {
        if (!client || typeof client.upsertSupplierCommit !== 'function') return;
        saveFundBtn.disabled = true;
        try {
          await client.upsertSupplierCommit(existing.supplierCode, {
            hasCommitContract: hasContractCb.checked,
            totalCommitQuota: Math.max(0, Math.round(Number(quotaInp.value) || 0)),
            unit: unitSel.value,
            validFrom: vfInp.value,
            validTo: vtInp.value,
            notes: contractSeed.notes || '',
            lockBatches: Array.isArray(contractSeed.lockBatches) ? contractSeed.lockBatches : []
          });
          toast(`Đã lưu cấu hình quỹ cho ${getDisplaySupplierCode(existing)}.`, 'success');
        } catch (err) {
          toast(err?.message || 'Không thể lưu cấu hình quỹ.', 'error');
        } finally {
          saveFundBtn.disabled = false;
        }
      });
      fundCfgBox.appendChild(saveFundBtn);
      mBody.appendChild(fundCfgBox);
      fundCfgRefs = { fundCfgBox };
      const syncFundCfgVisibility = () => {
        if (fundCfgRefs?.fundCfgBox) {
          fundCfgRefs.fundCfgBox.hidden = svcSel.value !== 'hotel';
        }
      };
      svcSel.addEventListener('change', syncFundCfgVisibility);
      syncFundCfgVisibility();
    }

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const saveBtn = el(
      doc,
      'button',
      'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm',
      isEdit ? 'Lưu cập nhật' : 'Tạo nhà cung cấp'
    );
    saveBtn.type = 'button';
    saveBtn.addEventListener('click', async () => {
      const cleanName = nameInput.value.trim();
      if (!cleanName) {
        toast('Vui lòng nhập tên cơ sở / nhà cung cấp.', 'warning');
        nameInput.focus();
        return;
      }
      const cleanEmail = emailInput.value.trim().toLowerCase();
      if (cleanEmail && (/[,;\r\n]/.test(cleanEmail) || !STRICT_CLIENT_EMAIL_RE.test(cleanEmail))) {
        toast('Email chính (To) chỉ được nhập đúng 1 địa chỉ email hợp lệ.', 'warning');
        emailInput.focus();
        return;
      }
      const ccCheck = parseClientCcList(ccInput.value, cleanEmail);
      if (ccCheck.invalid.length > 0) {
        toast(`Email CC chưa đúng định dạng: ${ccCheck.invalid.join(', ')}`, 'warning');
        ccInput.focus();
        return;
      }

      const isHotel = svcSel.value === 'hotel';
      const selectedFunds = isHotel
        ? FUND_GROUP_KEYS.filter((k) => Boolean(fundCheckboxes[k]?.checked))
        : [];
      let resolvedStatusInput = emailStatusSel.value;
      if (verifyCb.checked && !isAutoFillEligibleSupplierEmailStatus(resolvedStatusInput)) {
        resolvedStatusInput = isAutoFillEligibleSupplierEmailStatus(initialStatusSeed) ? initialStatusSeed : 'Đã xác minh';
      } else if (!verifyCb.checked && resolvedStatusInput === initialStatusSeed && isAutoFillEligibleSupplierEmailStatus(resolvedStatusInput)) {
        resolvedStatusInput = cleanEmail ? 'Chờ xác minh' : 'Chưa có email';
      }
      const finalEmailStatus = canonicalizeSupplierEmailStatus(resolvedStatusInput, cleanEmail);
      const finalEmailVerified = Boolean(cleanEmail && isAutoFillEligibleSupplierEmailStatus(finalEmailStatus));

      saveBtn.disabled = true;
      try {
        if (isEdit) {
          const cleanPhoneText = phoneInput.value.trim();
          await client.updateSupplier(existing.supplierCode, {
            name: cleanName,
            serviceType: svcSel.value,
            region: locInput.value.trim(),
            phone: cleanPhoneText,
            phoneRawText: cleanPhoneText,
            bookingEmail: cleanEmail,
            bookingCcEmails: ccCheck.ccList,
            emailVerified: finalEmailVerified,
            emailVerifiedStatus: finalEmailStatus,
            fundGroups: selectedFunds,
            fundGroupsExplicit: true,
            hasCommit: selectedFunds.includes('commit'),
            hasVoucher: selectedFunds.includes('voucher'),
            hasTopAccount: selectedFunds.includes('top_account'),
            hasQuyOm: selectedFunds.includes('quy_om'),
            noPriceNeeded: Boolean(noPriceCb.checked),
            priceSheetStatus: noPriceCb.checked ? SUPPLIER_PRICE_SHEET_STATUSES.NO_PRICE_NEEDED : (existing.noPriceNeeded ? '' : existing.priceSheetStatus),
            notes: notesArea.value.trim()
          });
          toast(`Đã cập nhật NCC ${existing.supplierCode}.`, 'success');
        } else {
          const manualCodeVal = customCodeInput ? customCodeInput.value.trim().toUpperCase() : '';
          const cleanPhoneText = phoneInput.value.trim();
          const payload = {
            name: cleanName,
            serviceType: svcSel.value,
            region: locInput.value.trim(),
            phone: cleanPhoneText,
            phoneRawText: cleanPhoneText,
            ...(manualCodeVal ? { supplierCode: manualCodeVal } : { codeFormat: 't30' }),
            ...(isHotel && selectedAttachKsSheetRow > 0 ? { attachKsSheetRowNumber: selectedAttachKsSheetRow } : {}),
            facilityId: isHotel ? selectedFacilityId : '',
            catalogHotelId: isHotel ? selectedCatalogHotelId : '',
            catalogHotelName: isHotel ? selectedCatalogHotelName : '',
            bookingEmail: cleanEmail,
            bookingCcEmails: ccCheck.ccList,
            emailVerified: finalEmailVerified,
            emailVerifiedStatus: finalEmailStatus,
            fundGroups: selectedFunds,
            noPriceNeeded: Boolean(noPriceCb.checked),
            notes: notesArea.value.trim(),
            idempotencyKey: createIdempotencyKey
          };
          const res = await client.createSupplier(payload);
          const createdCode = res?.supplier?.supplierCode || res?.supplierCode || 'mới';
          toast(`Đã tạo thành công NCC ${createdCode}.`, 'success');
        }
        closeModal();
        await loadSuppliers();
      } catch (err) {
        if (err?.code === 'DUPLICATE_UNLINKED_SUPPLIER' || err?.code === 'FACILITY_ALREADY_MAPPED') {
          const dupCode = err?.payload?.existingSupplierCode || '';
          const existingMatch = dupCode ? suppliers.find((s) => s.supplierCode === dupCode) : null;
          toast(err?.message || `Cơ sở đã có hồ sơ NCC ${dupCode}.`, 'warning');
          if (existingMatch) {
            openSupplierModal(existingMatch);
            return;
          }
        } else {
          toast(err?.message || 'Không thể lưu thông tin nhà cung cấp.', 'error');
        }
        saveBtn.disabled = false;
      }
    });

    mFoot.appendChild(cancelBtn);
    mFoot.appendChild(saveBtn);
    nameInput.focus();
  }

  async function loadSuppliers() {
    isLoading = true;
    errorMsg = '';
    renderAll();

    try {
      if (!client || typeof client.listSuppliers !== 'function') {
        throw new Error('OpsClient chưa được khởi tạo.');
      }
      const res = await client.listSuppliers({ pageSize: 500 });
      if (destroyed) return;

      const rawSup = res?.suppliers || res?.items || [];
      const rawAmb = res?.ambiguousSyncQueue || res?.ambiguous || res?.queue || [];
      const allNorm = Array.isArray(rawSup) ? rawSup.map(normalizeSupplier) : [];
      const clientPilotExcluded = allNorm.filter((s) => isPilotSupplierClient(s)).length;
      suppliers = allNorm.filter((s) => !isPilotSupplierClient(s));
      suppliers.sort((a, b) => a.supplierCode.localeCompare(b.supplierCode));
      ambiguousQueue = Array.isArray(rawAmb) ? rawAmb.map(normalizeAmbiguousEntry) : [];
      serverStats = {
        totalFacilities: Number.isFinite(Number(res?.totalFacilities)) ? Number(res.totalFacilities) : suppliers.length,
        codedCount: Number.isFinite(Number(res?.codedCount)) ? Number(res.codedCount) : suppliers.filter((s) => Boolean(s.supplierCode)).length,
        missingBookingEmailCount: Number.isFinite(Number(res?.missingBookingEmailCount))
          ? Number(res.missingBookingEmailCount)
          : suppliers.filter((s) => classifyClientSupplierEmailGroup(s) === 'missing_to').length,
        verifiedEmailCount: Number.isFinite(Number(res?.verifiedEmailCount))
          ? Number(res.verifiedEmailCount)
          : suppliers.filter((s) => classifyClientSupplierEmailGroup(s) === 'verified').length,
        needsReviewEmailCount: Number.isFinite(Number(res?.needsReviewEmailCount))
          ? Number(res.needsReviewEmailCount)
          : suppliers.filter((s) => classifyClientSupplierEmailGroup(s) === 'needs_review').length,
        pilotExcludedCount: Number.isFinite(Number(res?.pilotExcludedCount))
          ? Number(res.pilotExcludedCount)
          : clientPilotExcluded,
        legacyCodeCount: Number.isFinite(Number(res?.legacyCodeCount))
          ? Number(res.legacyCodeCount)
          : suppliers.filter((s) => /^NCC-\d+/i.test(s.supplierCode)).length,
        ctvCatalogCount: Number.isFinite(Number(res?.catalogSourcesMeta?.metaIndexCount)) && Number(res.catalogSourcesMeta.metaIndexCount) > 0
          ? Number(res.catalogSourcesMeta.metaIndexCount)
          : (Number.isFinite(Number(res?.pricingEmailAuditSummary?.scopeExplanation?.ctvCatalogScope)) && Number(res.pricingEmailAuditSummary.scopeExplanation.ctvCatalogScope) > 0
            ? Number(res.pricingEmailAuditSummary.scopeExplanation.ctvCatalogScope)
            : 332)
      };
      isLoading = false;
      errorMsg = '';
      renderAll();
    } catch (err) {
      if (destroyed) return;
      isLoading = false;
      errorMsg = err?.message || 'Lỗi kết nối máy chủ.';
      renderAll();
    }
  }

  await loadSuppliers();
  if (shouldShowCommit2027Panel() && !commit2027LoadedOnce && !commit2027Loading) {
    await loadCommit2027Board();
  }
  if (state.mode === 'fund_voucher' && !sfvState.loadedOnce && !sfvState.loading) {
    await loadFundVoucherData();
  }
  if (state.mode === 'fund_voucher' && canViewFundFinance && state.moneyFundSubView === 'agkk') {
    await loadAgKkFundLedger();
  }
  if (state.mode === 'fund_voucher' && canViewFundFinance && state.moneyFundSubView === 'tingee') {
    await loadTingeeTopupLedger();
  }
  if (state.mode === 'credit_offset' && canViewSupplierCredits && !creditState.loadedOnce && !creditState.loading) {
    await loadSupplierCreditsData();
  }
  if (state.mode === 'unpriced' && !m06AuditState.loaded && !m06AuditState.loading) {
    await loadM06PricingEmailAudit();
  }
  return { destroy: cleanup };
}
