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

export const OPS_SUPPLIERS_CONTRACT_VER = OPS_UI_CONTRACT_VER;

const SERVICE_TYPES = Object.freeze([
  { value: 'hotel', label: 'Khách sạn' },
  { value: 'flight', label: 'Vé máy bay' },
  { value: 'car', label: 'Xe' },
  { value: 'ticket', label: 'Vé vui chơi' },
  { value: 'landtour', label: 'Landtour' },
  { value: 'restaurant', label: 'Nhà hàng' },
  { value: 'other', label: 'Khác' }
]);

const SERVICE_TYPE_MAP = Object.freeze(
  SERVICE_TYPES.reduce((acc, item) => {
    acc[item.value] = item.label;
    return acc;
  }, {})
);

const COMMIT_UNIT_LABELS = Object.freeze({
  room: 'Phòng',
  villa: 'Villa',
  voucher: 'Voucher'
});

const VERIFY_FILTERS = Object.freeze([
  { value: 'all', label: 'Tất cả trạng thái email' },
  { value: 'verified', label: 'Đã xác minh email' },
  { value: 'no_email', label: 'Chưa có email' },
  { value: 'unverified', label: 'Có email · Chờ xác minh' }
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

const SHORT_SUPPLIER_CODE_RE = /^(?:KS|XE|VE|MB|LT|KHAC)\d{3,}$/;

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

const SUPPLIER_VOUCHER_HOLD_WARN_MS_UI = 4 * 60 * 60 * 1000;

export function canAccessSupplierFundFinance(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'sales' || persona === 'ctv') return false;
  if (persona === 'accountant' || persona === 'founder') return true;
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

export function getSupplierVoucherStatusMeta(v = {}, nowMs = Date.now()) {
  const st = String(v?.status || 'AVAILABLE').trim().toUpperCase();
  if (st === 'AVAILABLE') return { status: 'AVAILABLE', label: 'Còn trống', cls: 'st-confirmed' };
  if (st === 'HELD_24H') {
    const expMs = Number(v?.holdExpiresAtMs) || (v?.holdExpiresAt ? Date.parse(String(v.holdExpiresAt)) : 0);
    const remaining = Number.isFinite(expMs) && expMs > 0 ? expMs - nowMs : Infinity;
    const isSoon = v?.isHoldExpiringSoon === true || (remaining > 0 && remaining <= SUPPLIER_VOUCHER_HOLD_WARN_MS_UI);
    return isSoon
      ? { status: 'HELD_24H', label: 'Sắp hết hạn giữ', cls: 'st-waiting_supplier', expiringSoon: true }
      : { status: 'HELD_24H', label: 'Giữ 24h', cls: 'st-waiting_supplier', expiringSoon: false };
  }
  if (st === 'ISSUED') return { status: 'ISSUED', label: 'Đã cấp', cls: 'st-confirmed' };
  if (st === 'USED') return { status: 'USED', label: 'Đã dùng', cls: 'st-draft_unsent' };
  if (st === 'EXPIRED') return { status: 'EXPIRED', label: 'Hết hạn', cls: 'st-draft_unsent' };
  if (st === 'CANCELLED') return { status: 'CANCELLED', label: 'Đã hủy', cls: 'st-draft_unsent' };
  return { status: st, label: st, cls: 'st-draft_unsent' };
}

function formatFundVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}${String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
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
  const explicit = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (explicit === 'accountant_general' || explicit === 'accountant_tax' || explicit === 'accountant_payment') {
    return explicit;
  }
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'accountant_tax') return 'accountant_tax';
  if (persona === 'accountant_payment') return 'accountant_payment';
  if (persona === 'accountant') return 'accountant_general';
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return '';

  const role = String(actor.staffRole || actor.role || actor.opsRole || '').trim().toLowerCase();
  const staffId = String(actor.staffId || '').trim().toUpperCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (
    actor.isTaxAccountant === true
    || role === 'accountant_tax'
    || role === 'ops_vat_only'
    || staffId === 'NV006'
    || perms.ops_vat_only === true
    || perms.col_BK === true
  ) {
    return 'accountant_tax';
  }
  if (
    actor.isPaymentAccountant === true
    || role === 'accountant_payment'
    || role === 'ops_payment_only'
    || staffId === 'NV007'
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
    || staffId === 'NV005'
    || perms.ops_finance === true
  ) {
    return 'accountant_general';
  }
  return '';
}

export function canAccessSupplierCreditUi(actor = {}) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.isCtv === true) return false;
  const subrole = resolveClientAccountingSubrole(actor);
  if (subrole === 'accountant_tax') return false;
  if (subrole === 'accountant_general' || subrole === 'accountant_payment') return true;
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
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
    const prefix = SHORT_CODE_TYPE_PREFIXES[String(s.serviceType || 'other').toLowerCase()] || 'KHAC';
    let proposedShortCode = existingShort;
    let status = existingShort ? 'ALREADY_MAPPED' : 'READY_TO_ASSIGN';
    if (!proposedShortCode) {
      const next = (nextSeqByPrefix.get(prefix) || 0) + 1;
      nextSeqByPrefix.set(prefix, next);
      proposedShortCode = `${prefix}${String(next).padStart(3, '0')}`;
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

function ensureCommitStylesheet(doc) {
  const head = doc?.head || doc?.getElementsByTagName?.('head')?.[0];
  if (!head) return;
  if (head.querySelector('link[data-tt-ops-css="ops-suppliers-commit"]') || head.querySelector('link[href="./assets/ops-suppliers-commit.css"]')) {
    return;
  }
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = './assets/ops-suppliers-commit.css';
  link.setAttribute('data-tt-ops-css', 'ops-suppliers-commit');
  head.appendChild(link);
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

function formatCommitIntVi(val) {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}`;
}

function formatCommitDecimalVi(val) {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  const rounded = Math.round(n * 100) / 100;
  return String(rounded).replace(/\.00$/, '');
}

function formatCommitPercent(val) {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return `${n}%`;
}

function formatSyncedTimestampVi(iso) {
  const raw = String(iso || '').trim();
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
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
  const emailVerifiedStatus = String(
    raw.emailVerifiedStatus
    || raw.emailStatus
    || (bookingEmail && raw.emailVerified === true ? 'Đã xác minh' : (bookingEmail ? 'Chờ xác minh' : 'Chưa có email'))
  ).trim();

  const priceSheetInfo = resolveClientPriceSheetStatus(raw);
  const shortSupplierCode = String(raw.shortSupplierCode || '').trim().toUpperCase().replace(/[\s-]+/g, '');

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
    bookingEmail,
    bookingCcEmails,
    emailVerifiedStatus,
    emailVerified: Boolean(bookingEmail && (raw.emailVerified === true || normalizeFold(emailVerifiedStatus) === 'da xac minh')),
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

function getVerificationStatus(sup) {
  if (!sup.bookingEmail) {
    return { key: 'no_email', label: 'Chưa có email', cls: 'st-draft_unsent' };
  }
  if (sup.emailVerified) {
    return { key: 'verified', label: 'Đã xác minh', cls: 'st-confirmed' };
  }
  return { key: 'unverified', label: 'Chờ xác minh', cls: 'st-waiting_supplier' };
}

function canManageSuppliers(actor = {}) {
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  return Boolean(
    actor.isSuperAdmin === true ||
    actor.isAdmin === true ||
    actor.isProduct === true ||
    actor.isManager === true ||
    ['super_admin', 'admin', 'founder', 'director', 'agm', 'manager', 'ops_manager', 'product', 'ops_product'].includes(role) ||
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
      || actor.isManager === true
      || actor.isProduct === true
      || ['super_admin', 'admin', 'founder', 'director', 'agm', 'manager', 'ops_manager', 'product', 'ops_product'].includes(actorRoleLower)
    )
  );
  const canViewFundFinance = canAccessSupplierFundFinance(actor);
  const canMutateFundFinance = canViewFundFinance && !isPersonaReadOnly;
  const canViewSupplierCredits = canAccessSupplierCreditUi(actor);
  const canProposeSupplierCredits = canProposeSupplierCreditOffsetUi(actor);
  const canApproveSupplierCredits = canApproveSupplierCreditOffsetUi(actor);
  const actorEmailLower = String(actor.email || '').trim().toLowerCase();

  const wantsCreditMode = (
    params?.mode === 'credit_offset'
    || params?.subview === 'credit_offset'
    || params?.mode === 'supplier_credits'
    || params?.subview === 'supplier_credits'
  ) && canViewSupplierCredits;

  const initialMode = wantsCreditMode
    ? 'credit_offset'
    : ((params?.mode === 'fund_voucher' || params?.subview === 'fund_voucher')
      ? 'fund_voucher'
      : (params?.mode === 'ambiguous'
        ? 'ambiguous'
        : (params?.mode === 'commit_2027' ? 'commit_2027' : 'directory')));

  const state = {
    mode: initialMode,
    q: String(params?.q || ''),
    serviceType: String(params?.serviceType || 'all'),
    verifyFilter: String(params?.verifyFilter || 'all'),
    priceSheetFilter: String(params?.priceSheetFilter || 'all'),
    fundGroups: parseInitialFundGroups(params?.fundGroup ?? params?.fundGroups),
    commitSubTab: 'summary',
    commitUnitFilter: 'all',
    commitQuery: '',
    fundVoucherTab: canViewFundFinance
      ? (params?.fundTab === 'voucher' ? 'voucher' : 'money_fund')
      : 'voucher',
    sfvQuery: '',
    sfvFundType: 'all',
    sfvStatus: 'all',
    sfvVoucherQuery: '',
    sfvVoucherStatus: 'all',
    ctQuery: '',
    ctSupplierCode: 'all',
    ctTypeFilter: 'all',
    menuOpen: false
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

  const pageState = createOpsPageSizeState({ defaultSize: '10', batchSize: 100 });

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
  let activeDetailDatePicker = null;

  const toast = (msg, type = 'info') => {
    if (typeof ctx.onToast === 'function') ctx.onToast(msg, type);
  };

  const destroyDetailDatePicker = () => {
    if (activeDetailDatePicker && typeof activeDetailDatePicker.destroy === 'function') {
      try { activeDetailDatePicker.destroy(); } catch (_) {}
    }
    activeDetailDatePicker = null;
  };

  const closeModal = () => {
    destroyDetailDatePicker();
    if (activeModal && activeModal.parentNode) {
      activeModal.parentNode.removeChild(activeModal);
    }
    activeModal = null;
  };

  const closeOverflowMenu = () => {
    state.menuOpen = false;
    overflowMenu.hidden = true;
    overflowBtn.setAttribute('aria-expanded', 'false');
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      if (state.menuOpen) closeOverflowMenu();
      else if (activeModal) closeModal();
    }
  };
  const handleOutsideClick = (e) => {
    if (state.menuOpen && !menuWrap.contains(e.target)) {
      closeOverflowMenu();
    }
  };
  doc.addEventListener('keydown', handleKeyDown);
  doc.addEventListener('click', handleOutsideClick);

  const cleanup = () => {
    destroyed = true;
    closeModal();
    doc.removeEventListener('keydown', handleKeyDown);
    doc.removeEventListener('click', handleOutsideClick);
  };
  hostEl.__ttSuppliersCleanup = cleanup;

  hostEl.innerHTML = '';
  const root = el(doc, 'section', 'tt-ops-ls-wrap tt-sup-root');
  root.setAttribute('data-ops-view', 'suppliers');
  root.setAttribute('data-ops-contract', OPS_SUPPLIERS_CONTRACT_VER);
  hostEl.appendChild(root);

  // Clean 1-line Mobile & Desktop Header (Issue #5 — zero wrapped tagline/description text)
  const head = el(doc, 'header', 'tt-sup-head-v2');
  const headLeft = el(doc, 'div', 'tt-sup-head-left');
  headLeft.appendChild(el(doc, 'p', 'tt-sup-eyebrow-desktop', 'TIMES TRAVEL / KHU LÀM VIỆC'));
  headLeft.appendChild(el(doc, 'h1', 'tt-sup-title-single', 'Nhà cung cấp'));
  head.appendChild(headLeft);

  const headActions = el(doc, 'div', 'tt-sup-head-actions-v2');

  const previewMapBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm');
  previewMapBtn.type = 'button';
  previewMapBtn.setAttribute('data-sup-action', 'preview-code-mapping');
  previewMapBtn.appendChild(createSvgIcon(doc, 'tag'));
  previewMapBtn.appendChild(doc.createTextNode('Xem trước ánh xạ mã NCC'));
  previewMapBtn.addEventListener('click', () => {
    closeOverflowMenu();
    openCodeMappingPreviewModal();
  });
  headActions.appendChild(previewMapBtn);

  const prefixAuditBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm');
  prefixAuditBtn.type = 'button';
  prefixAuditBtn.setAttribute('data-sup-action', 'prefix-audit');
  prefixAuditBtn.appendChild(createSvgIcon(doc, 'tag'));
  prefixAuditBtn.appendChild(doc.createTextNode('Đối chiếu tiền tố Mã NCC'));
  prefixAuditBtn.addEventListener('click', () => {
    closeOverflowMenu();
    openPrefixAuditPanel();
  });
  headActions.appendChild(prefixAuditBtn);

  if (canEdit) {
    const pilotSyncBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm');
    pilotSyncBtn.type = 'button';
    pilotSyncBtn.setAttribute('data-sup-action', 'pilot-catalog-sync');
    pilotSyncBtn.appendChild(createSvgIcon(doc, 'sync'));
    pilotSyncBtn.appendChild(doc.createTextNode('Đồng bộ thử NCC từ Danh mục (Pilot)'));
    pilotSyncBtn.addEventListener('click', () => {
      closeOverflowMenu();
      openPilotCatalogSyncModal();
    });
    headActions.appendChild(pilotSyncBtn);

    const autoLinkBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm');
    autoLinkBtn.type = 'button';
    autoLinkBtn.setAttribute('data-sup-action', 'auto-link-catalog');
    autoLinkBtn.appendChild(createSvgIcon(doc, 'sync'));
    autoLinkBtn.appendChild(doc.createTextNode('Ghép danh mục bảng giá (1-1)'));
    autoLinkBtn.addEventListener('click', () => {
      closeOverflowMenu();
      openAutoLinkCatalogModal();
    });
    headActions.appendChild(autoLinkBtn);

    const createBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-sup-add-btn');
    createBtn.type = 'button';
    createBtn.setAttribute('data-sup-action', 'create');
    createBtn.appendChild(createSvgIcon(doc, 'plus'));
    createBtn.appendChild(doc.createTextNode('Thêm NCC'));
    createBtn.addEventListener('click', () => {
      closeOverflowMenu();
      openSupplierModal(null);
    });
    headActions.appendChild(createBtn);
  }

  // Overflow '...' action menu cleanly separated from '+ Thêm NCC'
  const menuWrap = el(doc, 'div', 'tt-sup-menu-wrap');
  const overflowBtn = el(doc, 'button', 'tt-sup-overflow-btn');
  overflowBtn.type = 'button';
  overflowBtn.setAttribute('aria-label', 'Thao tác khác');
  overflowBtn.setAttribute('aria-haspopup', 'menu');
  overflowBtn.setAttribute('aria-expanded', 'false');
  overflowBtn.setAttribute('data-sup-action', 'more-menu');
  overflowBtn.appendChild(createSvgIcon(doc, 'dots'));

  const overflowMenu = el(doc, 'div', 'tt-sup-menu-popover');
  overflowMenu.setAttribute('role', 'menu');
  overflowMenu.hidden = true;

  overflowBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    state.menuOpen = !state.menuOpen;
    overflowMenu.hidden = !state.menuOpen;
    overflowBtn.setAttribute('aria-expanded', state.menuOpen ? 'true' : 'false');
  });

  menuWrap.append(overflowBtn, overflowMenu);
  headActions.appendChild(menuWrap);
  head.appendChild(headActions);
  root.appendChild(head);

  function renderOverflowMenu() {
    overflowMenu.innerHTML = '';

    const addMenuItem = (iconKind, label, onClick, badgeCount = 0) => {
      const btn = el(doc, 'button', 'tt-sup-menu-item');
      btn.type = 'button';
      btn.setAttribute('role', 'menuitem');
      const left = el(doc, 'span', 'tt-sup-menu-item-left');
      left.appendChild(createSvgIcon(doc, iconKind));
      left.appendChild(doc.createTextNode(label));
      btn.appendChild(left);
      if (badgeCount > 0) {
        btn.appendChild(el(doc, 'span', 'tt-sup-menu-pill', String(badgeCount)));
      }
      btn.addEventListener('click', () => {
        closeOverflowMenu();
        onClick();
      });
      overflowMenu.appendChild(btn);
    };

    addMenuItem('refresh', 'Tải lại danh mục', () => loadSuppliers());
    addMenuItem('tag', 'Đối chiếu tiền tố Mã NCC', () => openPrefixAuditPanel());
    addMenuItem('tag', 'Xem trước ánh xạ mã NCC', () => openCodeMappingPreviewModal());
    addMenuItem('tag', 'Xuất bảng ánh xạ 328 NCC', () => openExportFacilityMappingModal());

    if (canEdit) {
      addMenuItem('sync', 'Đồng bộ thử NCC từ Danh mục (Pilot)', () => openPilotCatalogSyncModal());
      addMenuItem('sync', 'Ghép danh mục bảng giá (1-1)', () => openAutoLinkCatalogModal());
      addMenuItem('mail', 'Nhập Email tích hợp (Cột A..I)', () => openIntegratedEmailImportModal());
      addMenuItem('mail', 'Nhập Email NCC Pilot (3 cột)', () => openPilotEmailImportModal());
      addMenuItem('tag', 'Chuẩn hóa mã NCC (KS..KHAC)', () => openMigrateCodesModal(), serverStats.legacyCodeCount);
      addMenuItem('sync', 'Khởi tạo / Đồng bộ 328 cơ sở', () => openSeedModal());
    }
  }

  // 3 Summary KPI badges slot (Tổng cơ sở | Đã có mã | Thiếu email đặt phòng riêng)
  const kpiSlot = el(doc, 'div', 'tt-sup-kpis tt-sup-kpis-3');
  root.appendChild(kpiSlot);

  // Batch 3 (#3): Prefix Audit panel & 2-Way 4-Tab Sheet Sync panel
  const prefixAuditSlot = el(doc, 'section', 'tt-ol-surface tt-sup-prefix-audit-panel');
  prefixAuditSlot.setAttribute('data-supplier-prefix-audit', '1');
  prefixAuditSlot.hidden = true;
  prefixAuditSlot.style.marginBottom = '12px';
  prefixAuditSlot.style.padding = '12px 14px';
  root.appendChild(prefixAuditSlot);

  const sync4TabSlot = el(doc, 'section', 'tt-ol-surface tt-sup-4tab-sync-panel');
  sync4TabSlot.setAttribute('data-supplier-4tab-sync', '1');
  sync4TabSlot.style.marginBottom = '12px';
  sync4TabSlot.style.padding = '12px 14px';
  root.appendChild(sync4TabSlot);

  let prefixAuditState = { open: false, loading: false, error: '', data: null };
  let sync4TabState = { loading: false, mode: '', error: '', result: null };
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

  function render4TabSyncPanel() {
    sync4TabSlot.innerHTML = '';

    const topRow = el(doc, 'div', 'tt-ol-head-actions');
    topRow.style.justifyContent = 'space-between';
    topRow.style.alignItems = 'center';
    topRow.style.flexWrap = 'wrap';
    topRow.style.gap = '8px';

    const titleBlock = el(doc, 'div');
    const titleEl = el(doc, 'strong', '', 'Đồng bộ 2 chiều File Nguồn Hàng (4 tab)');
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

    btnRow.append(preview4Btn, sync4Btn);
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
        'Chế độ chỉ xem / Sales: có thể Xem trước đồng bộ 4 tab, nút Đồng bộ lên Sheet 4 tab đã khóa.'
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

  // Surface
  const surface = el(doc, 'div', 'tt-ol-surface');
  root.appendChild(surface);

  // Mode Tabs (Directory vs Ambiguous Sync Queue)
  const modeBar = el(doc, 'div', 'tt-sup-mode-tabs');
  surface.appendChild(modeBar);

  // Directory filters slot
  const filterSlot = el(doc, 'div', 'tt-sup-filter-slot');
  surface.appendChild(filterSlot);

  // Meta count slot
  const metaRow = el(doc, 'div', 'tt-ol-meta-row');
  surface.appendChild(metaRow);

  // Body content slot
  const commit2027Slot = el(doc, 'div', 'tt-c27-slot');
  commit2027Slot.hidden = true;
  surface.appendChild(commit2027Slot);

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

  function getFilteredSuppliers() {
    const qFold = normalizeFold(state.q);
    const seen = new Set();
    return suppliers.filter((sup) => {
      if (!sup.supplierCode || seen.has(sup.supplierCode)) return false;
      seen.add(sup.supplierCode);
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
      const v = getVerificationStatus(sup).key;
      if (state.verifyFilter !== 'all' && v !== state.verifyFilter) return false;
      const ps = sup.priceSheetInfo?.status || resolveClientPriceSheetStatus(sup).status;
      if (state.priceSheetFilter !== 'all' && ps !== state.priceSheetFilter) return false;
      if (qFold) {
        const hay = normalizeFold([
          sup.shortSupplierCode,
          sup.supplierCode,
          sup.legacySupplierCode,
          sup.name,
          sup.ttksId,
          sup.location,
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

    const addKpi = (label, value, extraCls = '', onClick = null) => {
      const box = el(doc, onClick ? 'button' : 'div', `tt-sup-kpi ${extraCls}${onClick ? ' is-clickable' : ''}`);
      if (onClick) {
        box.type = 'button';
        box.addEventListener('click', onClick);
      }
      box.appendChild(el(doc, 'div', 'tt-sup-kpi-label', label));
      box.appendChild(el(doc, 'div', 'tt-sup-kpi-val', String(value)));
      kpiSlot.appendChild(box);
    };

    addKpi('Tổng cơ sở', totalFacilities, '', () => {
      state.mode = 'directory';
      state.verifyFilter = 'all';
      state.serviceType = 'all';
      state.fundGroups = [];
      pageState.resetVisibleLimit();
      renderAll();
    });
    addKpi('Đã có mã', codedCount, 'is-green', () => {
      state.mode = 'directory';
      state.verifyFilter = 'all';
      pageState.resetVisibleLimit();
      renderAll();
    });
    addKpi('Thiếu email đặt phòng riêng', missingBookingEmailCount, 'is-amber', () => {
      state.mode = 'directory';
      state.verifyFilter = 'no_email';
      pageState.resetVisibleLimit();
      renderAll();
    });
  }

  function shouldShowCommit2027Panel() {
    return state.mode === 'commit_2027' || (
      state.mode === 'directory'
      && state.fundGroups.some((g) => g === 'commit' || g === 'voucher' || g === 'top_account' || g === 'commit_voucher')
    );
  }

  async function loadCommit2027Board({ forceRefresh = false } = {}) {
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
      const res = await client.getCommit2027Board(forceRefresh ? { forceRefresh: true } : {});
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
    commit2027Slot.innerHTML = '';
    if (!shouldShowCommit2027Panel()) {
      commit2027Slot.hidden = true;
      return;
    }
    commit2027Slot.hidden = false;

    const panel = el(doc, 'section', 'tt-c27-panel');
    panel.setAttribute('data-commit2027-panel', 'true');
    commit2027Slot.appendChild(panel);

    const board = commit2027Board || {};
    const canViewPerfAndMilestones = board.canViewPerformanceAndMilestones === true;
    const canMapProduct = board.canMapProduct === true && !actor?.isPersonaReadOnly;
    const syncStatus = String(board.syncStatus || 'not_synced');

    // Header
    const headRow = el(doc, 'div', 'tt-c27-head');
    const headLeft = el(doc, 'div', 'tt-c27-head-left');
    headLeft.appendChild(el(doc, 'h2', 'tt-c27-title', 'Theo dõi Commit / Voucher & Top ACC 2027'));
    const subParts = [];
    if (syncStatus === 'synced' && board.syncedAt) {
      subParts.push(`Đồng bộ lần cuối: ${formatSyncedTimestampVi(board.syncedAt)}`);
    } else if (syncStatus === 'not_synced') {
      subParts.push('Chưa đồng bộ từ file Theo dõi Commit 2027');
    }
    subParts.push('Tách bạch đơn vị Đêm / Voucher / VND · Không gộp nhóm khác đơn vị');
    headLeft.appendChild(el(doc, 'div', 'tt-c27-subtitle', subParts.join(' · ')));
    headRow.appendChild(headLeft);

    const headActs = el(doc, 'div', 'tt-c27-head-actions');
    const refreshBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm');
    refreshBtn.type = 'button';
    refreshBtn.setAttribute('data-commit2027-action', 'refresh');
    refreshBtn.disabled = commit2027Loading;
    refreshBtn.appendChild(createSvgIcon(doc, 'refresh'));
    refreshBtn.appendChild(doc.createTextNode(commit2027Loading ? 'Đang đồng bộ...' : 'Làm mới Commit 2027'));
    refreshBtn.addEventListener('click', () => loadCommit2027Board({ forceRefresh: true }));
    headActs.appendChild(refreshBtn);
    headRow.appendChild(headActs);
    panel.appendChild(headRow);

    if (commit2027Loading && !commit2027LoadedOnce) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Đang tải bảng Theo dõi Commit / Voucher & Top ACC 2027...'));
      panel.appendChild(box);
      return;
    }

    if (commit2027Error) {
      const box = el(doc, 'div', 'tt-ol-state-box is-error');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không thể tải dữ liệu Commit 2027'));
      box.appendChild(el(doc, 'div', '', commit2027Error));
      panel.appendChild(box);
      return;
    }

    // Distinct State #1: NOT SYNCED from Sheet #3
    if (syncStatus === 'not_synced') {
      const box = el(doc, 'div', 'tt-ol-state-box tt-c27-not-synced');
      box.setAttribute('data-commit2027-status', 'not_synced');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Chưa đồng bộ từ file Theo dõi Commit 2027'));
      box.appendChild(
        el(
          doc,
          'div',
          'tt-c27-state-desc',
          'Chưa có dữ liệu từ bảng tính THEO DÕI COMMIT 2027 (3 tab: Tổng hợp, Theo tháng, Mốc HĐ). Hệ thống phân biệt trạng thái chưa đồng bộ này với danh sách 0 cơ sở phù hợp.'
        )
      );
      const retryBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Thử đồng bộ lại');
      retryBtn.type = 'button';
      retryBtn.style.marginTop = '8px';
      retryBtn.addEventListener('click', () => loadCommit2027Board({ forceRefresh: true }));
      box.appendChild(retryBtn);
      panel.appendChild(box);
      return;
    }

    const mappedItems = Array.isArray(board.mappedItems) ? board.mappedItems : [];
    const unmappedItems = Array.isArray(board.unmappedItems) ? board.unmappedItems : [];
    const monthlyRows = Array.isArray(board.monthlyRows) ? board.monthlyRows : [];
    const milestones = canViewPerfAndMilestones && Array.isArray(board.milestones) ? board.milestones : [];

    // Distinct State #2: Synced but genuinely empty
    if (mappedItems.length === 0 && unmappedItems.length === 0 && monthlyRows.length === 0 && milestones.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.setAttribute('data-commit2027-status', 'empty');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', '0 cơ sở phù hợp trong bảng Theo dõi Commit 2027'));
      box.appendChild(el(doc, 'div', 'tt-c27-state-desc', 'Nguồn Commit 2027 đã đồng bộ nhưng hiện không có dòng dữ liệu nào.'));
      panel.appendChild(box);
      return;
    }

    // Separate unit KPI summary strip (strictly separated: Đêm vs Voucher vs VND, NEVER summed together!)
    const allSummaryItems = [...mappedItems, ...unmappedItems];
    const unitBuckets = ['Đêm', 'Voucher', 'VND'];
    const unitStrip = el(doc, 'div', 'tt-c27-unit-strip');
    for (const u of unitBuckets) {
      const bucketItems = allSummaryItems.filter((it) => (it.unit || 'Đêm') === u);
      const commitOnly = bucketItems.filter((it) => it.category !== 'top_acc');
      const topAccCount = bucketItems.filter((it) => it.category === 'top_acc').length;
      const hasCommitVal = commitOnly.some((it) => it.commitAmount !== null && it.commitAmount !== undefined);
      const hasSoldVal = bucketItems.some((it) => it.soldAmount !== null && it.soldAmount !== undefined);
      const hasRemVal = commitOnly.some((it) => it.remainingAmount !== null && it.remainingAmount !== undefined);
      const sumCommit = hasCommitVal ? commitOnly.reduce((acc, it) => acc + (Number(it.commitAmount) || 0), 0) : null;
      const sumSold = hasSoldVal ? bucketItems.reduce((acc, it) => acc + (Number(it.soldAmount) || 0), 0) : null;
      const sumRem = hasRemVal ? commitOnly.reduce((acc, it) => acc + (Number(it.remainingAmount) || 0), 0) : null;

      const uCard = el(doc, 'div', 'tt-c27-unit-card');
      uCard.setAttribute('data-commit2027-unit-card', u);
      const uHead = el(doc, 'div', 'tt-c27-unit-card-head');
      uHead.appendChild(el(doc, 'span', 'tt-c27-unit-pill', u));
      const countText = topAccCount > 0
        ? `${bucketItems.length} mã (${topAccCount} Top ACC)`
        : `${bucketItems.length} mã`;
      uHead.appendChild(el(doc, 'span', 'tt-c27-unit-count', countText));
      uCard.appendChild(uHead);

      const metrics = el(doc, 'div', 'tt-c27-unit-metrics');
      const addM = (lbl, val) => {
        const m = el(doc, 'div', 'tt-c27-unit-metric');
        m.appendChild(el(doc, 'span', 'tt-c27-unit-mk', lbl));
        m.appendChild(el(doc, 'strong', 'tt-c27-unit-mv', val));
        metrics.appendChild(m);
      };
      addM('Cam kết / Đã mua', sumCommit !== null ? formatCommitIntVi(sumCommit) : '—');
      addM('Đã bán', sumSold !== null ? formatCommitIntVi(sumSold) : '—');
      addM('Còn lại', sumRem !== null ? formatCommitIntVi(sumRem) : '—');
      uCard.appendChild(metrics);
      unitStrip.appendChild(uCard);
    }
    panel.appendChild(unitStrip);

    // 3 Sub-tabs: Tổng hợp | Theo tháng | Mốc HĐ (Mốc HĐ strictly hidden for Sales!)
    const tabRow = el(doc, 'div', 'tt-c27-subtabs');
    tabRow.setAttribute('role', 'tablist');
    const subTabs = [
      { key: 'summary', label: `Tổng hợp (${allSummaryItems.length})` },
      { key: 'monthly', label: `Theo tháng (${monthlyRows.length})` }
    ];
    if (canViewPerfAndMilestones) {
      subTabs.push({ key: 'milestones', label: `Mốc HĐ (${milestones.length})` });
    }
    if (!subTabs.some((t) => t.key === state.commitSubTab)) {
      state.commitSubTab = 'summary';
    }
    for (const t of subTabs) {
      const tb = el(doc, 'button', `tt-c27-subtab${state.commitSubTab === t.key ? ' is-active' : ''}`, t.label);
      tb.type = 'button';
      tb.setAttribute('role', 'tab');
      tb.setAttribute('data-commit2027-tab', t.key);
      tb.setAttribute('aria-selected', state.commitSubTab === t.key ? 'true' : 'false');
      tb.addEventListener('click', () => {
        state.commitSubTab = t.key;
        renderCommit2027Panel();
      });
      tabRow.appendChild(tb);
    }
    panel.appendChild(tabRow);

    // Unit filter + search bar for Summary & Monthly tabs
    if (state.commitSubTab === 'summary' || state.commitSubTab === 'monthly') {
      const toolbar = el(doc, 'div', 'tt-c27-toolbar');
      const unitFilterWrap = el(doc, 'div', 'tt-c27-unit-filters');
      for (const uOpt of [{ k: 'all', l: 'Tất cả đơn vị' }, { k: 'Đêm', l: 'Đêm' }, { k: 'Voucher', l: 'Voucher' }, { k: 'VND', l: 'VND' }]) {
        const uBtn = el(
          doc,
          'button',
          `tt-ol-btn tt-ol-btn-sm ${state.commitUnitFilter === uOpt.k ? 'tt-ol-btn-primary' : 'tt-ol-btn-soft'}`,
          uOpt.l
        );
        uBtn.type = 'button';
        uBtn.setAttribute('data-commit2027-unit-filter', uOpt.k);
        uBtn.addEventListener('click', () => {
          state.commitUnitFilter = uOpt.k;
          renderCommit2027Panel();
        });
        unitFilterWrap.appendChild(uBtn);
      }
      toolbar.appendChild(unitFilterWrap);

      const qInput = doc.createElement('input');
      qInput.type = 'search';
      qInput.className = 'tt-ol-input tt-c27-search';
      qInput.placeholder = 'Lọc Mã SP, tên KS, mã NCC...';
      qInput.setAttribute('aria-label', 'Tìm trong bảng Commit 2027');
      qInput.value = state.commitQuery;
      qInput.addEventListener('input', () => {
        state.commitQuery = qInput.value;
        renderCommit2027Panel();
      });
      toolbar.appendChild(qInput);
      panel.appendChild(toolbar);
    }

    const qCommitFold = normalizeFold(state.commitQuery);
    const matchesCommitFilter = (it) => {
      if (state.commitUnitFilter !== 'all' && (it.unit || 'Đêm') !== state.commitUnitFilter) return false;
      if (!qCommitFold) return true;
      const hay = normalizeFold([
        it.productCode,
        it.sourceHotelName,
        it.hotelName,
        it.supplierCode,
        it.supplierName,
        it.categoryLabel,
        it.note
      ].join(' '));
      return hay.includes(qCommitFold);
    };

    const buildCategoryBadge = (it) => {
      const cat = String(it.category || 'commit');
      const cls = cat === 'top_acc'
        ? 'tt-c27-cat-badge is-top-acc'
        : (cat === 'voucher' ? 'tt-c27-cat-badge is-voucher' : 'tt-c27-cat-badge is-commit');
      const lbl = cat === 'top_acc' ? 'Top ACC' : (cat === 'voucher' ? 'Voucher' : 'Commit');
      const badge = el(doc, 'span', cls, lbl);
      badge.setAttribute('data-commit2027-category', cat);
      return badge;
    };

    const appendSummaryRowCells = (tr, it, { showSupplier = true } = {}) => {
      const isTopAcc = it.category === 'top_acc';

      const tdSp = doc.createElement('td');
      tdSp.appendChild(el(doc, 'span', 'tt-sup-code', it.productCode || '—'));
      if (showSupplier && it.supplierCode) {
        tdSp.appendChild(el(doc, 'div', 'tt-sup-fid', `NCC: ${it.supplierCode}`));
      }
      tr.appendChild(tdSp);

      const tdName = doc.createElement('td');
      tdName.appendChild(el(doc, 'div', 'tt-ol-num-strong', showSupplier && it.supplierName ? it.supplierName : (it.sourceHotelName || '—')));
      if (showSupplier && it.supplierName && it.sourceHotelName && it.supplierName !== it.sourceHotelName) {
        tdName.appendChild(el(doc, 'div', 'tt-ol-td-staff-branch', `Sheet: ${it.sourceHotelName}`));
      }
      if (it.note) {
        tdName.appendChild(el(doc, 'div', 'tt-ol-meta-hint', it.note));
      }
      tr.appendChild(tdName);

      const tdCat = doc.createElement('td');
      tdCat.appendChild(buildCategoryBadge(it));
      tr.appendChild(tdCat);

      const tdUnit = doc.createElement('td');
      tdUnit.appendChild(el(doc, 'span', 'tt-c27-unit-pill', it.unit || 'Đêm'));
      tr.appendChild(tdUnit);

      // Top ACC NEVER shows 0/0 or fake Commit target
      tr.appendChild(el(doc, 'td', 'tt-c27-num', isTopAcc ? '—' : formatCommitIntVi(it.commitAmount)));

      const tdSold = el(doc, 'td', 'tt-c27-num');
      tdSold.appendChild(el(doc, 'strong', '', formatCommitIntVi(it.soldAmount)));
      if (it.unit === 'Đêm' && Number(it.liveConfirmedCodeNights || 0) > 0) {
        tdSold.appendChild(el(doc, 'div', 'tt-ol-meta-hint', `+${it.liveConfirmedCodeNights} đêm CODE live`));
      }
      tr.appendChild(tdSold);

      tr.appendChild(el(doc, 'td', 'tt-c27-num', isTopAcc ? '—' : formatCommitIntVi(it.remainingAmount)));

      if (canViewPerfAndMilestones) {
        tr.appendChild(el(doc, 'td', 'tt-c27-num', isTopAcc ? '—' : formatCommitPercent(it.percentAchieved)));
      }
    };

    if (state.commitSubTab === 'summary') {
      const filteredMapped = mappedItems.filter(matchesCommitFilter);
      const filteredUnmapped = unmappedItems.filter(matchesCommitFilter);

      // 1. Mapped Commit / Voucher / Top ACC 2027 Table
      const mapHead = el(doc, 'div', 'tt-c27-sec-head');
      mapHead.appendChild(el(doc, 'h3', 'tt-c27-sec-title', `Đã ghép mã NCC (${filteredMapped.length})`));
      mapHead.appendChild(
        el(
          doc,
          'span',
          'tt-ol-meta-hint',
          'Đơn chưa có CODE xác nhận từ KS tuyệt đối không trừ Commit · Top ACC chỉ hiển thị thực bán + đơn vị.'
        )
      );
      panel.appendChild(mapHead);

      if (filteredMapped.length === 0) {
        const emptyMap = el(doc, 'div', 'tt-ol-state-box tt-c27-compact-box');
        emptyMap.appendChild(
          el(
            doc,
            'div',
            '',
            mappedItems.length === 0
              ? 'Chưa có Mã SP nào được ghép vào danh mục NCC nội bộ. Hãy ghép mã ở cụm "Chưa ghép mã" bên dưới.'
              : '0 cơ sở phù hợp với bộ lọc hiện tại.'
          )
        );
        panel.appendChild(emptyMap);
      } else {
        const tWrap = el(doc, 'div', 'tt-c27-table-wrap');
        const tbl = el(doc, 'table', 'tt-c27-table');
        tbl.setAttribute('data-commit2027-mapped-table', 'true');
        const thead = doc.createElement('thead');
        const hr = doc.createElement('tr');
        const cols = ['Mã SP / NCC', 'Cơ sở / Khách sạn', 'Phân loại', 'Đơn vị', 'Cam kết / Đã mua', 'Đã bán', 'Còn lại'];
        if (canViewPerfAndMilestones) cols.push('% đạt');
        for (const c of cols) hr.appendChild(el(doc, 'th', '', c));
        thead.appendChild(hr);
        tbl.appendChild(thead);

        const tbody = doc.createElement('tbody');
        for (const it of filteredMapped) {
          const tr = doc.createElement('tr');
          tr.setAttribute('data-commit2027-row', it.productCode);
          appendSummaryRowCells(tr, it, { showSupplier: true });
          tbody.appendChild(tr);
        }
        tbl.appendChild(tbody);
        tWrap.appendChild(tbl);
        panel.appendChild(tWrap);
      }

      // 2. Unmapped Products Cluster: Chưa ghép mã (N)
      if (unmappedItems.length > 0) {
        const unmWrap = el(doc, 'div', 'tt-c27-unmapped-box');
        unmWrap.setAttribute('data-commit2027-unmapped', 'true');
        const unmHead = el(doc, 'div', 'tt-c27-sec-head');
        unmHead.appendChild(el(doc, 'h3', 'tt-c27-sec-title is-warn', `Chưa ghép mã (${unmappedItems.length})`));
        unmHead.appendChild(
          el(
            doc,
            'span',
            'tt-ol-meta-hint',
            canMapProduct
              ? 'Giữ nguyên 100% số liệu gốc từ file nguồn (không tự ghép theo tên hay mã Tourkit). Chọn đúng cơ sở và nhấn "Ghép mã".'
              : 'Các Mã SP từ file nguồn đang chờ Quản lý / Phòng Sản phẩm ghép vào mã NCC chuẩn.'
          )
        );
        unmWrap.appendChild(unmHead);

        if (filteredUnmapped.length === 0) {
          unmWrap.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Không có dòng chưa ghép nào khớp từ khóa/đơn vị đang lọc.'));
        } else {
          const uTableWrap = el(doc, 'div', 'tt-c27-table-wrap');
          const uTbl = el(doc, 'table', 'tt-c27-table');
          uTbl.setAttribute('data-commit2027-unmapped-table', 'true');
          const uThead = doc.createElement('thead');
          const uHr = doc.createElement('tr');
          const uCols = ['Mã SP', 'Tên nguồn (Sheet)', 'Phân loại', 'Đơn vị', 'Cam kết / Đã mua', 'Đã bán', 'Còn lại'];
          if (canViewPerfAndMilestones) uCols.push('% đạt');
          if (canMapProduct) uCols.push('Ghép vào danh mục NCC');
          for (const c of uCols) uHr.appendChild(el(doc, 'th', '', c));
          uThead.appendChild(uHr);
          uTbl.appendChild(uThead);

          const uTbody = doc.createElement('tbody');
          for (const it of filteredUnmapped) {
            const tr = doc.createElement('tr');
            tr.setAttribute('data-commit2027-unmapped-row', it.productCode);
            appendSummaryRowCells(tr, it, { showSupplier: false });

            if (canMapProduct) {
              const tdMap = doc.createElement('td');
              const mapCtrls = el(doc, 'div', 'tt-c27-map-controls');
              const sel = doc.createElement('select');
              sel.className = 'tt-ol-select tt-c27-map-select';
              sel.setAttribute('aria-label', `Chọn NCC cho ${it.productCode}`);
              sel.setAttribute('data-commit2027-map-select', it.productCode);

              const opt0 = doc.createElement('option');
              opt0.value = '';
              opt0.textContent = '-- Chọn cơ sở NCC --';
              sel.appendChild(opt0);

              for (const sup of suppliers) {
                const o = doc.createElement('option');
                o.value = sup.supplierCode;
                o.textContent = `${sup.supplierCode} — ${sup.name}${sup.location ? ` (${sup.location})` : ''}`;
                sel.appendChild(o);
              }

              const mapBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Ghép mã');
              mapBtn.type = 'button';
              mapBtn.setAttribute('data-commit2027-map-btn', it.productCode);
              mapBtn.addEventListener('click', async () => {
                const chosenCode = sel.value;
                if (!chosenCode) {
                  toast(`Vui lòng chọn đúng cơ sở NCC để ghép cho ${it.productCode}.`, 'warning');
                  return;
                }
                mapBtn.disabled = true;
                try {
                  await client.mapCommit2027Product({
                    productCode: it.productCode,
                    supplierCode: chosenCode
                  });
                  toast(`Đã ghép ${it.productCode} vào ${chosenCode}.`, 'success');
                  await Promise.all([loadCommit2027Board(), loadSuppliers()]);
                } catch (err) {
                  toast(err?.message || 'Không thể ghép mã Commit 2027.', 'error');
                  mapBtn.disabled = false;
                }
              });

              mapCtrls.append(sel, mapBtn);
              tdMap.appendChild(mapCtrls);
              tr.appendChild(tdMap);
            }

            uTbody.appendChild(tr);
          }
          uTbl.appendChild(uTbody);
          uTableWrap.appendChild(uTbl);
          unmWrap.appendChild(uTableWrap);
        }

        panel.appendChild(unmWrap);
      }
    } else if (state.commitSubTab === 'monthly') {
      const mappedBySp = new Map();
      for (const it of mappedItems) mappedBySp.set(it.productCode, it);
      const filteredMonthly = monthlyRows.filter((m) => {
        const linked = mappedBySp.get(m.productCode);
        return matchesCommitFilter({
          productCode: m.productCode,
          hotelName: m.hotelName,
          supplierCode: linked?.supplierCode || '',
          supplierName: linked?.supplierName || '',
          unit: m.unit || linked?.unit || 'Đêm'
        });
      });

      if (filteredMonthly.length === 0) {
        const box = el(doc, 'div', 'tt-ol-state-box tt-c27-compact-box');
        box.appendChild(el(doc, 'div', '', '0 dòng theo tháng phù hợp với bộ lọc hiện tại.'));
        panel.appendChild(box);
      } else {
        const mWrap = el(doc, 'div', 'tt-c27-table-wrap');
        const mTbl = el(doc, 'table', 'tt-c27-table tt-c27-monthly-table');
        mTbl.setAttribute('data-commit2027-monthly-table', 'true');
        const mThead = doc.createElement('thead');
        const mHr = doc.createElement('tr');
        const mCols = ['Mã SP / Cơ sở', 'Đơn vị', 'Tổng năm'];
        for (let m = 1; m <= 12; m++) mCols.push(`T${m}`);
        for (const c of mCols) mHr.appendChild(el(doc, 'th', '', c));
        mThead.appendChild(mHr);
        mTbl.appendChild(mThead);

        const mTbody = doc.createElement('tbody');
        for (const row of filteredMonthly) {
          const linked = mappedBySp.get(row.productCode);
          const tr = doc.createElement('tr');
          const tdInfo = doc.createElement('td');
          tdInfo.appendChild(el(doc, 'span', 'tt-sup-code', row.productCode || '—'));
          tdInfo.appendChild(
            el(doc, 'div', 'tt-ol-num-strong', linked?.supplierName || row.hotelName || '—')
          );
          if (linked?.supplierCode) {
            tdInfo.appendChild(el(doc, 'div', 'tt-sup-fid', `NCC: ${linked.supplierCode}`));
          } else {
            tdInfo.appendChild(el(doc, 'div', 'tt-c27-unmapped-tag', 'Chưa ghép mã'));
          }
          tr.appendChild(tdInfo);

          const tdU = doc.createElement('td');
          tdU.appendChild(el(doc, 'span', 'tt-c27-unit-pill', row.unit || 'Đêm'));
          tr.appendChild(tdU);

          tr.appendChild(el(doc, 'td', 'tt-c27-num tt-ol-num-strong', formatCommitIntVi(row.soldYear)));
          const monthsObj = row.monthsByStayDate && typeof row.monthsByStayDate === 'object' ? row.monthsByStayDate : {};
          for (let m = 1; m <= 12; m++) {
            tr.appendChild(el(doc, 'td', 'tt-c27-num', formatCommitIntVi(monthsObj[`T${m}`])));
          }
          mTbody.appendChild(tr);
        }
        mTbl.appendChild(mTbody);
        mWrap.appendChild(mTbl);
        panel.appendChild(mWrap);
      }
    } else if (state.commitSubTab === 'milestones' && canViewPerfAndMilestones) {
      if (milestones.length === 0) {
        const box = el(doc, 'div', 'tt-ol-state-box tt-c27-compact-box');
        box.appendChild(el(doc, 'div', '', 'Chưa có dữ liệu Mốc HĐ trong bảng Theo dõi Commit 2027.'));
        panel.appendChild(box);
      } else {
        const msWrap = el(doc, 'div', 'tt-c27-table-wrap');
        const msTbl = el(doc, 'table', 'tt-c27-table');
        msTbl.setAttribute('data-commit2027-milestones-table', 'true');
        const msThead = doc.createElement('thead');
        const msHr = doc.createElement('tr');
        const msCols = [
          'Khách sạn / NCC',
          'Kỳ mốc',
          'Mục tiêu gốc (Tr)',
          'Dồn thiếu (Tr)',
          'Mục tiêu hiệu lực (Tr)',
          'Đã bán (Tr)',
          'Chênh lệch dự kiến (Tr)',
          'KS đối soát (VND)',
          'Chênh lệch sau ĐS (Tr)'
        ];
        for (const c of msCols) msHr.appendChild(el(doc, 'th', '', c));
        msThead.appendChild(msHr);
        msTbl.appendChild(msThead);

        const msTbody = doc.createElement('tbody');
        for (const ms of milestones) {
          const tr = doc.createElement('tr');
          tr.appendChild(el(doc, 'td', 'tt-ol-num-strong', ms.hotelName || '—'));
          tr.appendChild(el(doc, 'td', '', ms.period || '—'));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatCommitDecimalVi(ms.baseTargetMillion)));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatCommitDecimalVi(ms.carryShortfallMillion)));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatCommitDecimalVi(ms.effectiveTargetMillion)));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatCommitDecimalVi(ms.soldMillion)));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatCommitDecimalVi(ms.projectedGapMillion)));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatCommitIntVi(ms.hotelReconciledVnd)));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatCommitDecimalVi(ms.postReconcileGapMillion)));
          msTbody.appendChild(tr);
        }
        msTbl.appendChild(msTbody);
        msWrap.appendChild(msTbl);
        panel.appendChild(msWrap);
      }
    }
  }

  function renderModeBar() {
    modeBar.innerHTML = '';
    const btnDir = el(doc, 'button', `tt-sup-mode-btn${state.mode === 'directory' ? ' is-active' : ''}`);
    btnDir.type = 'button';
    btnDir.textContent = `Danh mục NCC (${suppliers.length})`;
    btnDir.addEventListener('click', () => {
      state.mode = 'directory';
      renderAll();
    });
    modeBar.appendChild(btnDir);

    const btnCommit2027 = el(doc, 'button', `tt-sup-mode-btn${state.mode === 'commit_2027' ? ' is-active' : ''}`);
    btnCommit2027.type = 'button';
    btnCommit2027.setAttribute('data-sup-mode', 'commit_2027');
    btnCommit2027.appendChild(doc.createTextNode('Commit / Top ACC 2027'));
    if (Number(commit2027Board?.unmappedCount || 0) > 0) {
      btnCommit2027.appendChild(el(doc, 'span', 'tt-sup-queue-badge', String(commit2027Board.unmappedCount)));
    }
    btnCommit2027.addEventListener('click', () => {
      state.mode = 'commit_2027';
      renderAll();
      if (!commit2027LoadedOnce && !commit2027Loading) {
        loadCommit2027Board();
      }
    });
    modeBar.appendChild(btnCommit2027);

    const btnFundVoucher = el(doc, 'button', `tt-sup-mode-btn${state.mode === 'fund_voucher' ? ' is-active' : ''}`);
    btnFundVoucher.type = 'button';
    btnFundVoucher.setAttribute('data-sup-mode', 'fund_voucher');
    btnFundVoucher.setAttribute('data-supplier-subview-btn', 'fund_voucher');
    btnFundVoucher.textContent = 'Quỹ & Voucher';
    btnFundVoucher.addEventListener('click', () => {
      state.mode = 'fund_voucher';
      if (!canViewFundFinance) state.fundVoucherTab = 'voucher';
      renderAll();
      if (!sfvState.loadedOnce && !sfvState.loading) {
        loadFundVoucherData();
      }
    });
    modeBar.appendChild(btnFundVoucher);

    if (canViewSupplierCredits) {
      const btnCreditOffset = el(doc, 'button', `tt-sup-mode-btn${state.mode === 'credit_offset' ? ' is-active' : ''}`);
      btnCreditOffset.type = 'button';
      btnCreditOffset.setAttribute('data-sup-mode', 'credit_offset');
      btnCreditOffset.setAttribute('data-supplier-subview-btn', 'credit_offset');
      btnCreditOffset.appendChild(doc.createTextNode('Khoản dư & Cấn trừ NCC (CT)'));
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
      modeBar.appendChild(btnCreditOffset);
    }

    const btnAmb = el(doc, 'button', `tt-sup-mode-btn${state.mode === 'ambiguous' ? ' is-active' : ''}`);
    btnAmb.type = 'button';
    btnAmb.appendChild(doc.createTextNode('Khớp mơ hồ'));
    btnAmb.appendChild(el(doc, 'span', 'tt-sup-queue-badge', String(ambiguousQueue.length)));
    btnAmb.addEventListener('click', () => {
      state.mode = 'ambiguous';
      renderAll();
    });
    modeBar.appendChild(btnAmb);
  }

  function renderDirectoryFilters() {
    filterSlot.innerHTML = '';
    if (state.mode !== 'directory') return;

    const row = el(doc, 'div', 'tt-sup-filter-row');

    const searchWrap = el(doc, 'div', 'tt-ol-search-wrap');
    const sIcon = el(doc, 'span', 'tt-ol-search-icon');
    sIcon.appendChild(createSvgIcon(doc, 'search'));
    searchWrap.appendChild(sIcon);

    const sInput = doc.createElement('input');
    sInput.type = 'search';
    sInput.className = 'tt-ol-search-input';
    sInput.placeholder = 'Tìm mã NCC (KS0001...), tên cơ sở, ID, địa điểm, email...';
    sInput.setAttribute('aria-label', 'Tìm kiếm nhà cung cấp');
    sInput.value = state.q;
    sInput.addEventListener('input', () => {
      state.q = sInput.value;
      pageState.resetVisibleLimit();
      renderDirectoryList();
    });
    searchWrap.appendChild(sInput);
    row.appendChild(searchWrap);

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
      renderDirectoryList();
    });
    row.appendChild(typeSel);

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
      renderDirectoryList();
    });
    row.appendChild(verSel);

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
    row.appendChild(priceSel);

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
    row.appendChild(notPricedBtn);

    // Issue #4: Fund Group filter ("Nhóm quỹ": Tất cả | Commit/Voucher | Quỹ Ôm — multi-select union, zero duplicate rows)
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
    row.appendChild(fundWrap);

    filterSlot.appendChild(row);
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
    try {
      await client.updateSupplier(sup.supplierCode, { emailVerified: nextVal });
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
        extraClass: 'ops-fin-page-size-bar',
        onPageSizeChange: (nextSize) => {
          pageState.setPageSize(nextSize);
          renderDirectoryList();
        }
      })
    );
    metaRow.appendChild(
      el(
        doc,
        'div',
        'tt-ol-meta-hint',
        'Nhấn tên cơ sở hoặc "Số đêm / Chi tiết" để xem lịch sử đêm phòng & quỹ Commit/LOCK.'
      )
    );

    if (filtered.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không tìm thấy nhà cung cấp phù hợp'));
      box.appendChild(
        el(
          doc,
          'div',
          '',
          canEdit
            ? 'Bạn có thể nhấn "+ Thêm NCC" hoặc mở menu "..." để khởi tạo / nhập email.'
            : 'Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc loại dịch vụ.'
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

      if (sup.bookingEmail) {
        const ccSuffix = Array.isArray(sup.bookingCcEmails) && sup.bookingCcEmails.length > 0
          ? ` +${sup.bookingCcEmails.length} CC`
          : '';
        card.appendChild(el(doc, 'div', 'tt-sup-email', `${sup.bookingEmail}${ccSuffix}`));
      } else {
        card.appendChild(el(doc, 'div', 'tt-sup-email-empty', 'Chưa có email đặt phòng'));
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

      if (canEdit) {
        const editBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Sửa');
        editBtn.type = 'button';
        editBtn.addEventListener('click', () => openSupplierModal(sup));
        actWrap.appendChild(editBtn);
      }
      cFoot.appendChild(actWrap);

      card.appendChild(cFoot);
      cardsWrap.appendChild(card);
    }
    bodySlot.appendChild(cardsWrap);

    // Desktop Table (#18: short code ONLY, hide long technical facilityId; #21: Bảng giá column)
    const tableWrap = el(doc, 'div', 'tt-sup-table-wrap');
    const table = el(doc, 'table', 'tt-ol-table');
    table.setAttribute('aria-label', 'Bảng danh mục nhà cung cấp');

    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    const headers = ['Mã NCC', 'Tên cơ sở / NCC', 'Loại dịch vụ', 'Bảng giá', 'Email nhận booking', 'Trạng thái', 'Thao tác'];
    for (const h of headers) {
      const th = el(doc, 'th', '', h);
      th.scope = 'col';
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    for (const sup of pageRows) {
      const ver = getVerificationStatus(sup);
      const shortCode = getDisplaySupplierCode(sup);
      const tr = doc.createElement('tr');
      tr.setAttribute('data-supplier-code', sup.supplierCode);
      tr.setAttribute('data-short-code', shortCode);

      const tdCode = doc.createElement('td');
      tdCode.appendChild(el(doc, 'span', 'tt-sup-code', shortCode));
      if (!sup.facilityId && sup.serviceType === 'hotel') {
        tdCode.appendChild(el(doc, 'div', 'tt-sup-fid', 'Chưa ghép cơ sở'));
      }
      tr.appendChild(tdCode);

      const tdName = doc.createElement('td');
      const nameWrap = el(doc, 'div', 'tt-ol-num-strong');
      const nameBtn = el(doc, 'button', 'tt-sup-name-btn', sup.name || 'Chưa có tên');
      nameBtn.type = 'button';
      nameBtn.addEventListener('click', () => openSupplierDetailModal(sup));
      nameWrap.appendChild(nameBtn);
      tdName.appendChild(nameWrap);
      if (sup.location) {
        tdName.appendChild(el(doc, 'div', 'tt-ol-td-staff-branch', sup.location));
      }
      tr.appendChild(tdName);

      const tdSvc = doc.createElement('td');
      tdSvc.appendChild(el(doc, 'span', 'tt-sup-svc-pill', SERVICE_TYPE_MAP[sup.serviceType] || 'Khác'));
      if (Array.isArray(sup.fundGroups) && sup.fundGroups.length > 0) {
        for (const fg of sup.fundGroups) {
          const pill = el(doc, 'span', 'tt-ol-badge st-confirmed', FUND_GROUP_LABELS[fg] || fg);
          pill.style.marginLeft = '4px';
          tdSvc.appendChild(pill);
        }
      }
      if (sup.legacyCommitVoucherPending) {
        const pendPill = el(doc, 'span', 'tt-ol-badge st-waiting_supplier', 'Chờ đối chiếu nhóm');
        pendPill.style.marginLeft = '4px';
        tdSvc.appendChild(pendPill);
      }
      tr.appendChild(tdSvc);

      const tdPrice = doc.createElement('td');
      tdPrice.appendChild(buildPriceSheetBadgeEl(sup));
      tr.appendChild(tdPrice);

      const tdEmail = doc.createElement('td');
      if (sup.bookingEmail) {
        const ccList = Array.isArray(sup.bookingCcEmails) ? sup.bookingCcEmails.filter(Boolean) : [];
        const ccSuffix = ccList.length > 0 ? ` +${ccList.length} CC` : '';
        tdEmail.appendChild(el(doc, 'div', 'tt-sup-email', `${sup.bookingEmail}${ccSuffix}`));
        if (ccList.length > 0) {
          const ccLine = el(doc, 'div', 'tt-ol-meta-hint tt-sup-cc-line', `CC: ${ccList.join('; ')}`);
          ccLine.style.fontSize = '11px';
          ccLine.style.wordBreak = 'break-all';
          tdEmail.appendChild(ccLine);
        }
      } else {
        tdEmail.appendChild(el(doc, 'div', 'tt-sup-email-empty', 'Chưa có email đặt phòng'));
      }
      tr.appendChild(tdEmail);

      const tdVer = doc.createElement('td');
      tdVer.appendChild(el(doc, 'span', `tt-ol-badge ${ver.cls}`, ver.label));
      if (sup.catalogHidden === true) {
        const hiddenBadge = el(doc, 'span', 'tt-ol-badge st-draft_unsent tt-sup-catalog-hidden-badge', 'Đang ẩn trên File Chuẩn');
        hiddenBadge.setAttribute('data-catalog-hidden-badge', '1');
        hiddenBadge.style.marginLeft = '4px';
        tdVer.appendChild(hiddenBadge);
      }
      tr.appendChild(tdVer);

      const tdAct = doc.createElement('td');
      const actWrap = el(doc, 'div', 'tt-ol-head-actions');
      const detailBtn = el(
        doc,
        'button',
        'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm',
        sup.serviceType === 'hotel' ? 'Theo dõi số đêm' : 'Chi tiết'
      );
      detailBtn.type = 'button';
      detailBtn.addEventListener('click', () => openSupplierDetailModal(sup));
      actWrap.appendChild(detailBtn);

      if (canEdit) {
        if (sup.bookingEmail) {
          const vBtn = el(
            doc,
            'button',
            'tt-ol-btn tt-ol-btn-sm',
            sup.emailVerified ? 'Bỏ xác minh' : 'Xác minh'
          );
          vBtn.type = 'button';
          vBtn.addEventListener('click', () => quickToggleVerify(sup));
          actWrap.appendChild(vBtn);
        }
        const editBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Sửa');
        editBtn.type = 'button';
        editBtn.addEventListener('click', () => openSupplierModal(sup));
        actWrap.appendChild(editBtn);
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
    if (!canMutateFundFinance) return;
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

  function openRecordCommitContributionModal(prefillContract = null) {
    if (!canMutateFundFinance) return;
    const { modal, mBody, mFoot } = buildModalShell('Ghi nhận góp / hoàn / cấn trừ Cọc Commit');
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
    partnerInp.placeholder = 'Tên đối tác góp cọc (VD: Công ty ABC / Times Travel)';
    partnerInp.setAttribute('data-commit-field', 'partnerName');

    const modeSel = doc.createElement('select');
    modeSel.className = 'tt-ol-select';
    modeSel.setAttribute('data-commit-field', 'mode');
    [
      { value: 'VIA_COMPANY_BANK', label: 'Góp qua TK công ty' },
      { value: 'DIRECT_TO_SUPPLIER', label: 'Góp thẳng NCC (0 dòng tiền công ty ảo)' }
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
        ? 'Góp thẳng NCC: 0 dòng tiền công ty ảo — chỉ ghi nhận sổ theo dõi cọc NCC, KHÔNG sinh sao kê ngân hàng công ty.'
        : 'Góp qua TK công ty: Ghi nhận dòng tiền thật qua tài khoản ngân hàng công ty & liên kết đối soát.';
    };
    modeSel.addEventListener('change', syncModeHint);
    syncModeHint();

    const txKindSel = doc.createElement('select');
    txKindSel.className = 'tt-ol-select';
    txKindSel.setAttribute('data-commit-field', 'txKind');
    [
      { value: 'CONTRIBUTE', label: 'Góp cọc (CONTRIBUTE)' },
      { value: 'PARTIAL_REFUND', label: 'Hoàn cọc một phần (PARTIAL_REFUND)' },
      { value: 'OFFSET_BOOKING', label: 'Cấn trừ booking (OFFSET_BOOKING)' },
      { value: 'NON_REFUNDABLE_FORFEITED', label: 'Không hoàn lại / Mất cọc (NON_REFUNDABLE_FORFEITED)' }
    ].forEach((k) => {
      const o = doc.createElement('option');
      o.value = k.value;
      o.textContent = k.label;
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
    addF('Đối tác góp cọc *', partnerInp);
    addF('Mô hình dòng tiền *', modeSel);
    mBody.appendChild(modeHint);
    addF('Loại xử lý *', txKindSel);
    addF('Số tiền (VND) *', amtInp);
    addF('Mã đơn cấn trừ (nếu có)', orderInp);

    const errBox = el(doc, 'div', 'tt-ol-note-box');
    errBox.hidden = true;
    errBox.style.color = '#B91C1C';
    mBody.appendChild(errBox);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const saveBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Lưu ghi nhận Commit');
    saveBtn.type = 'button';
    saveBtn.setAttribute('data-sfv-submit', 'commit-contribution');
    saveBtn.addEventListener('click', async () => {
      const contractId = contractIdInp.value.trim().toUpperCase();
      const partnerName = partnerInp.value.trim();
      const amountVnd = Math.round(Number(amtInp.value) || 0);
      if (!contractId || !partnerName || amountVnd <= 0) {
        errBox.textContent = 'Vui lòng nhập đầy đủ Mã HĐ Commit, Đối tác góp cọc và số tiền dương.';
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
        toast(`Đã ghi nhận ${txKindSel.value} (${formatFundVnd(amountVnd)}) cho HĐ ${contractId}.`, 'success');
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
    if (!canMutateFundFinance) return;
    const { modal, mBody, mFoot } = buildModalShell('Nhập mã / lô Voucher NCC');
    modal.setAttribute('data-sfv-modal', 'import-vouchers');

    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        'Hệ thống giữ nguyên 100% số 0 ở đầu mã Voucher (VD: 001234 -> 001234, tuyệt đối không ép kiểu số). Giá mua/NET chỉ hiển thị cho Kế toán / Quản trị / Founder.'
      )
    );

    const supCodeInp = doc.createElement('input');
    supCodeInp.type = 'text';
    supCodeInp.className = 'tt-ol-input';
    supCodeInp.placeholder = 'VD: KS001';
    supCodeInp.setAttribute('data-sfv-field', 'supplierCode');

    const supNameInp = doc.createElement('input');
    supNameInp.type = 'text';
    supNameInp.className = 'tt-ol-input';
    supNameInp.placeholder = 'VD: Vinpearl Phú Quốc';
    supNameInp.setAttribute('data-sfv-field', 'supplierName');

    const buyPriceInp = doc.createElement('input');
    buyPriceInp.type = 'number';
    buyPriceInp.min = '0';
    buyPriceInp.className = 'tt-ol-input';
    buyPriceInp.placeholder = 'VD: 2500000';
    buyPriceInp.setAttribute('data-sfv-field', 'buyPriceVnd');

    const codesArea = doc.createElement('textarea');
    codesArea.className = 'tt-ol-textarea';
    codesArea.rows = 4;
    codesArea.placeholder = 'Mỗi dòng 1 mã Voucher (giữ số 0 ở đầu):\n001234\n001235';
    codesArea.setAttribute('data-sfv-field', 'codes');

    const addF = (lbl, node) => {
      const w = el(doc, 'label', 'tt-ol-field');
      w.append(el(doc, 'span', 'tt-ol-label', lbl), node);
      mBody.appendChild(w);
    };
    addF('Mã NCC *', supCodeInp);
    addF('Tên NCC *', supNameInp);
    addF('Giá mua / NET (VND)', buyPriceInp);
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
      // Preserve leading zeros 100% as strings
      const codes = String(codesArea.value || '')
        .split(/[\r\n,;]+/)
        .map((c) => c.trim())
        .filter(Boolean);
      if (!supplierCode || !codes.length) {
        errBox.textContent = 'Vui lòng nhập Mã NCC và ít nhất 1 mã Voucher.';
        errBox.hidden = false;
        return;
      }
      saveBtn.disabled = true;
      try {
        const priceVal = Math.max(0, Math.round(Number(buyPriceInp.value) || 0));
        await client.importSupplierVouchers({
          supplierId: supplierCode,
          supplierCode,
          supplierName,
          codes,
          purchasePriceVnd: priceVal,
          netCostVnd: priceVal,
          buyPriceVnd: priceVal
        });
        toast(`Đã nhập ${codes.length} mã Voucher cho ${supplierCode}.`, 'success');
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

    const panel = el(doc, 'div', 'tt-c27-panel');

    // Header + 2 subtabs (Quỹ tiền | Voucher) — Quỹ tiền strictly HIDDEN for Sales
    const headRow = el(doc, 'div', 'tt-c27-head');
    const headLeft = el(doc, 'div', 'tt-c27-head-left');
    headLeft.appendChild(el(doc, 'h2', 'tt-c27-title', 'Quỹ & Voucher Nhà cung cấp'));
    headLeft.appendChild(
      el(
        doc,
        'div',
        'tt-c27-subtitle',
        canViewFundFinance
          ? 'Quản lý Quỹ tiền NCC (AG/KK chờ xác minh STK), Cọc hợp đồng Commit và Kho Voucher NCC dùng chung.'
          : 'Chế độ Sales chọn mã an toàn — chỉ hiển thị mã Voucher Còn trống và mã bạn đang giữ.'
      )
    );
    headRow.appendChild(headLeft);

    const refreshBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', sfvState.loading ? 'Đang tải...' : 'Làm mới');
    refreshBtn.type = 'button';
    refreshBtn.disabled = sfvState.loading;
    refreshBtn.addEventListener('click', () => loadFundVoucherData());
    headRow.appendChild(refreshBtn);
    panel.appendChild(headRow);

    const subTabRow = el(doc, 'div', 'tt-c27-subtabs');
    subTabRow.setAttribute('role', 'tablist');
    if (canViewFundFinance) {
      const moneyTabBtn = el(
        doc,
        'button',
        `tt-c27-subtab${activeSubTab === 'money_fund' ? ' is-active' : ''}`,
        'Quỹ tiền'
      );
      moneyTabBtn.type = 'button';
      moneyTabBtn.setAttribute('role', 'tab');
      moneyTabBtn.setAttribute('data-fund-voucher-tab', 'money_fund');
      moneyTabBtn.setAttribute('aria-selected', activeSubTab === 'money_fund' ? 'true' : 'false');
      moneyTabBtn.addEventListener('click', () => {
        state.fundVoucherTab = 'money_fund';
        renderFundVoucherPanel();
      });
      subTabRow.appendChild(moneyTabBtn);
    }

    const voucherTabBtn = el(
      doc,
      'button',
      `tt-c27-subtab${activeSubTab === 'voucher' ? ' is-active' : ''}`,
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
    subTabRow.appendChild(voucherTabBtn);
    panel.appendChild(subTabRow);

    if (sfvState.error) {
      const errDiv = el(doc, 'div', 'tt-ol-note-box', sfvState.error);
      errDiv.style.color = '#B91C1C';
      panel.appendChild(errDiv);
    }

    // ================= SUB-TAB 1: QUỸ TIỀN (STRICTLY FINANCE/ADMIN/FOUNDER ONLY) =================
    if (activeSubTab === 'money_fund' && canViewFundFinance) {
      const moneyWrap = el(doc, 'div', 'tt-sfv-money-wrap');
      moneyWrap.setAttribute('data-sfv-panel', 'money_fund');

      // Primary actions bar: Nạp quỹ | Phân bổ | Xem trước đồng bộ 2 tab dùng chung
      const actBar = el(doc, 'div', 'tt-ol-head-actions');
      actBar.style.flexWrap = 'wrap';
      actBar.style.gap = '8px';
      actBar.style.marginBottom = '10px';

      const topupBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Nạp quỹ');
      topupBtn.type = 'button';
      topupBtn.disabled = !canMutateFundFinance;
      topupBtn.setAttribute('data-sfv-action', 'open-topup');
      topupBtn.addEventListener('click', () => openTopupSupplierFundModal());

      const allocBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Phân bổ');
      allocBtn.type = 'button';
      allocBtn.disabled = !canMutateFundFinance;
      allocBtn.setAttribute('data-sfv-action', 'open-allocate');
      allocBtn.addEventListener('click', () => openAllocateSupplierFundModal());

      const previewSheetBtn = el(
        doc,
        'button',
        'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm',
        sfvState.sheetSyncLoading
          ? 'Đang xem trước...'
          : 'Xem trước đồng bộ 2 tab dùng chung (KHO VOUCHER NCC / PHÂN BỔ QUỸ NCC)'
      );
      previewSheetBtn.type = 'button';
      previewSheetBtn.disabled = sfvState.sheetSyncLoading;
      previewSheetBtn.setAttribute('data-sfv-action', 'preview-sheet-sync');
      previewSheetBtn.addEventListener('click', async () => {
        if (!client || typeof client.previewSupplierFundSheetSync !== 'function') return;
        sfvState.sheetSyncLoading = true;
        renderFundVoucherPanel();
        try {
          const res = await client.previewSupplierFundSheetSync({});
          if (destroyed) return;
          sfvState.sheetSyncPreview = res || { ok: true };
          toast('Đã tải xem trước đồng bộ 2 tab KHO VOUCHER NCC & PHÂN BỔ QUỸ NCC.', 'success');
        } catch (err) {
          toast(err?.message || 'Xem trước đồng bộ thất bại.', 'error');
        } finally {
          sfvState.sheetSyncLoading = false;
          if (!destroyed) renderFundVoucherPanel();
        }
      });

      actBar.append(topupBtn, allocBtn, previewSheetBtn);
      moneyWrap.appendChild(actBar);

      if (sfvState.sheetSyncPreview) {
        const pvBox = el(doc, 'div', 'tt-ol-note-box');
        pvBox.setAttribute('data-sfv-sheet-sync-preview', 'true');
        pvBox.style.marginBottom = '10px';
        const tabs = sfvState.sheetSyncPreview.sharedTabs || sfvState.sheetSyncPreview.tabs || sfvState.sheetSyncPreview.sheetTabs || ['KHO VOUCHER NCC', 'PHÂN BỔ QUỸ NCC'];
        const tabSummary = Array.isArray(tabs)
          ? tabs.map((t) => (typeof t === 'string' ? t : `${t.tabName || t.sheetTab || t.name}: ${Number(t.rowCount ?? t.rows ?? 0)} dòng`)).join(' · ')
          : 'KHO VOUCHER NCC · PHÂN BỔ QUỸ NCC';
        pvBox.textContent = `Xem trước đồng bộ 2 tab dùng chung (chưa ghi Sheet): ${tabSummary}`;
        moneyWrap.appendChild(pvBox);
      }

      // Filters: Mã/Tên NCC, Loại quỹ, Trạng thái
      const filterRow = el(doc, 'div', 'tt-sup-filter-row');
      filterRow.style.marginBottom = '10px';
      const qInp = doc.createElement('input');
      qInp.type = 'search';
      qInp.className = 'tt-ol-input';
      qInp.placeholder = 'Lọc Mã / Tên NCC...';
      qInp.value = state.sfvQuery;
      qInp.setAttribute('data-sfv-filter', 'query');
      qInp.addEventListener('input', () => {
        state.sfvQuery = qInp.value;
        renderFundVoucherPanel();
      });

      const typeSel = doc.createElement('select');
      typeSel.className = 'tt-ol-select';
      typeSel.setAttribute('data-sfv-filter', 'fundType');
      [
        { v: 'all', l: 'Tất cả loại quỹ' },
        { v: 'PREPAY', l: 'Quỹ nạp trước' },
        { v: 'RECONCILE_AG_KK', l: 'Đối soát AG / KK' },
        { v: 'COMMIT_POOL', l: 'Cọc hợp đồng Commit' }
      ].forEach((opt) => {
        const o = doc.createElement('option');
        o.value = opt.v;
        o.textContent = opt.l;
        if (state.sfvFundType === opt.v) o.selected = true;
        typeSel.appendChild(o);
      });
      typeSel.addEventListener('change', () => {
        state.sfvFundType = typeSel.value;
        renderFundVoucherPanel();
      });

      const statusSel = doc.createElement('select');
      statusSel.className = 'tt-ol-select';
      statusSel.setAttribute('data-sfv-filter', 'status');
      [
        { v: 'all', l: 'Tất cả trạng thái' },
        { v: 'VERIFIED', l: 'Đã xác minh STK' },
        { v: 'PENDING_ACCOUNTANT_VERIFY', l: 'Chờ xác minh STK chính thức' }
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

      filterRow.append(qInp, typeSel, statusSel);
      moneyWrap.appendChild(filterRow);

      // Funds Table
      const qFold = normalizeFold(state.sfvQuery);
      const filteredFunds = (Array.isArray(sfvState.funds) ? sfvState.funds : []).filter((f) => {
        if (!f) return false;
        if (state.sfvFundType !== 'all' && String(f.fundType || 'PREPAY').toUpperCase() !== state.sfvFundType) return false;
        const vStatus = String(f.bankAccountVerificationStatus || 'VERIFIED').toUpperCase();
        if (state.sfvStatus !== 'all' && vStatus !== state.sfvStatus) return false;
        if (qFold) {
          const hay = normalizeFold(`${f.supplierCode || ''} ${f.supplierName || ''} ${f.fundId || ''} ${f.sheetTab || ''}`);
          if (!hay.includes(qFold)) return false;
        }
        return true;
      });

      const fWrap = el(doc, 'div', 'tt-c27-table-wrap');
      const fTbl = el(doc, 'table', 'tt-c27-table');
      fTbl.setAttribute('data-sfv-funds-table', 'true');
      const fThead = doc.createElement('thead');
      const fHr = doc.createElement('tr');
      for (const h of ['Mã NCC', 'Tên NCC / Quỹ', 'Loại quỹ', 'Số dư hiện tại', 'Trạng thái STK', 'Thao tác']) {
        fHr.appendChild(el(doc, 'th', '', h));
      }
      fThead.appendChild(fHr);
      fTbl.appendChild(fThead);
      const fTbody = doc.createElement('tbody');
      if (!filteredFunds.length) {
        const tr = doc.createElement('tr');
        const td = el(doc, 'td', 'tt-ol-meta-hint', 'Chưa có tài khoản Quỹ tiền NCC khớp bộ lọc.');
        td.colSpan = 6;
        tr.appendChild(td);
        fTbody.appendChild(tr);
      } else {
        for (const f of filteredFunds) {
          const tr = doc.createElement('tr');
          tr.setAttribute('data-sfv-fund-row', String(f.fundAccountId || f.fundId || f.supplierCode || ''));
          tr.appendChild(el(doc, 'td', 'tt-sup-code', String(f.supplierCode || f.code || '—')));
          tr.appendChild(el(doc, 'td', 'tt-ol-num-strong', String(f.supplierName || f.name || '—')));
          tr.appendChild(el(doc, 'td', '', String(f.fundType || 'PREPAY')));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatFundVnd(f.balanceVnd ?? f.balance ?? 0)));
          const isPendingBank = String(f.bankAccountVerificationStatus || '').toUpperCase() === 'PENDING_ACCOUNTANT_VERIFY';
          tr.appendChild(el(doc, 'td', '', isPendingBank ? 'Chờ xác minh STK chính thức' : 'Đã xác minh STK'));
          const tdAct = doc.createElement('td');
          const rowBtns = el(doc, 'div', 'tt-ol-head-actions');
          const rTopup = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Nạp quỹ');
          rTopup.type = 'button';
          rTopup.disabled = !canMutateFundFinance;
          rTopup.addEventListener('click', () => openTopupSupplierFundModal(f));
          const rAlloc = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Phân bổ');
          rAlloc.type = 'button';
          rAlloc.disabled = !canMutateFundFinance;
          rAlloc.addEventListener('click', () => openAllocateSupplierFundModal(f));
          rowBtns.append(rTopup, rAlloc);
          tdAct.appendChild(rowBtns);
          tr.appendChild(tdAct);
          fTbody.appendChild(tr);
        }
      }
      fTbl.appendChild(fTbody);
      fWrap.appendChild(fTbl);
      moneyWrap.appendChild(fWrap);

      // Block: Chờ xác minh STK chính thức (ĐỐI SOÁT AG & ĐỐI SOÁT KK)
      const unvBox = el(doc, 'div', 'tt-c27-unmapped-box');
      unvBox.setAttribute('data-sfv-unverified-profiles', 'true');
      unvBox.style.marginTop = '12px';
      unvBox.appendChild(el(doc, 'h3', 'tt-c27-sec-title is-warn', 'Chờ xác minh STK chính thức (ĐỐI SOÁT AG & ĐỐI SOÁT KK)'));
      const warnLabel = el(
        doc,
        'div',
        'tt-ol-note-box',
        'Tên thụ hưởng trùng chỉ gợi ý — không tự nạp quỹ. Kế toán phải đối chiếu và xác minh STK chính thức cho từng nhà cung cấp trước khi kích hoạt nạp quỹ.'
      );
      warnLabel.setAttribute('data-unverified-bank-warning', 'true');
      warnLabel.style.margin = '6px 0 8px';
      unvBox.appendChild(warnLabel);

      const profGrid = el(doc, 'div', 'tt-c27-unit-strip');
      for (const prof of sfvState.unverifiedProfiles) {
        const card = el(doc, 'div', 'tt-c27-unit-card');
        card.setAttribute('data-unverified-profile', String(prof.code || prof.supplierCode || ''));
        const verified = String(prof.bankAccountVerificationStatus || '').toUpperCase() === 'VERIFIED' && Boolean(prof.bankAccountNumber);
        card.appendChild(el(doc, 'strong', '', `${prof.sheetTab || prof.code} · ${prof.supplierName || prof.code}`));
        card.appendChild(
          el(
            doc,
            'div',
            'tt-ol-meta-hint',
            verified
              ? `Đã xác minh STK: ${prof.bankName || ''} · ${prof.bankAccountNumber}`
              : 'Trạng thái: Chờ xác minh STK chính thức (autoTopupAllowed: false)'
          )
        );
        const verBtn = el(
          doc,
          'button',
          'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm',
          verified ? 'Cập nhật STK chính thức' : 'Xác minh STK chính thức'
        );
        verBtn.type = 'button';
        verBtn.disabled = !canMutateFundFinance;
        verBtn.style.marginTop = '8px';
        verBtn.setAttribute('data-sfv-action', 'verify-bank');
        verBtn.setAttribute('data-profile-code', String(prof.code || prof.supplierCode || ''));
        verBtn.addEventListener('click', () => openVerifySupplierBankModal(prof));
        card.appendChild(verBtn);
        profGrid.appendChild(card);
      }
      unvBox.appendChild(profGrid);
      moneyWrap.appendChild(unvBox);

      // Block: Cọc hợp đồng Commit (1 NCC, 1 hợp đồng, nhiều bên góp)
      const commitBox = el(doc, 'div', 'tt-c27-unmapped-box');
      commitBox.setAttribute('data-sfv-commit-pool', 'true');
      commitBox.style.marginTop = '12px';

      const cHead = el(doc, 'div', 'tt-c27-sec-head');
      cHead.appendChild(el(doc, 'h3', 'tt-c27-sec-title', 'Cọc hợp đồng Commit (1 NCC · 1 hợp đồng · Nhiều bên góp)'));
      const cActs = el(doc, 'div', 'tt-ol-head-actions');
      const saveContractBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', '+ Tạo / Sửa HĐ Commit');
      saveContractBtn.type = 'button';
      saveContractBtn.disabled = !canMutateFundFinance;
      saveContractBtn.setAttribute('data-sfv-action', 'save-commit-contract');
      saveContractBtn.addEventListener('click', () => openSaveCommitContractModal(null));

      const recContribBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Ghi nhận góp / hoàn / cấn trừ');
      recContribBtn.type = 'button';
      recContribBtn.disabled = !canMutateFundFinance;
      recContribBtn.setAttribute('data-sfv-action', 'record-commit-contribution');
      recContribBtn.addEventListener('click', () => openRecordCommitContributionModal(sfvState.commitContracts[0] || null));
      cActs.append(saveContractBtn, recContribBtn);
      cHead.appendChild(cActs);
      commitBox.appendChild(cHead);

      commitBox.appendChild(
        el(
          doc,
          'div',
          'tt-ol-meta-hint',
          'Tách bạch 2 mô hình: Góp qua TK công ty (VIA_COMPANY_BANK) vs Góp thẳng NCC — 0 dòng tiền công ty ảo (DIRECT_TO_SUPPLIER). Hỗ trợ hoàn từng phần, cấn trừ booking hoặc không hoàn lại.'
        )
      );

      const cWrap = el(doc, 'div', 'tt-c27-table-wrap');
      cWrap.style.marginTop = '8px';
      const cTbl = el(doc, 'table', 'tt-c27-table');
      cTbl.setAttribute('data-sfv-commit-table', 'true');
      const cThead = doc.createElement('thead');
      const cHr = doc.createElement('tr');
      for (const h of ['Mã HĐ', 'NCC', 'Mục tiêu cọc', 'Qua TK công ty', 'Góp thẳng NCC (0 dòng tiền ảo)', 'Trạng thái', 'Thao tác']) {
        cHr.appendChild(el(doc, 'th', '', h));
      }
      cThead.appendChild(cHr);
      cTbl.appendChild(cThead);
      const cTbody = doc.createElement('tbody');
      if (!sfvState.commitContracts.length) {
        const tr = doc.createElement('tr');
        const td = el(doc, 'td', 'tt-ol-meta-hint', 'Chưa có hợp đồng Cọc Commit nào.');
        td.colSpan = 7;
        tr.appendChild(td);
        cTbody.appendChild(tr);
      } else {
        for (const ct of sfvState.commitContracts) {
          const tr = doc.createElement('tr');
          tr.setAttribute('data-commit-contract-row', String(ct.contractId || ''));
          tr.appendChild(el(doc, 'td', 'tt-sup-code', String(ct.contractId || ct.contractCode || '—')));
          tr.appendChild(el(doc, 'td', 'tt-ol-num-strong', `${ct.supplierCode || ''}${ct.supplierName ? ` · ${ct.supplierName}` : ''}`));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatFundVnd(ct.totalCommitVnd ?? ct.targetVnd ?? ct.totalTargetVnd ?? 0)));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatFundVnd(ct.companyCashflowTotalVnd ?? ct.viaCompanyBankVnd ?? 0)));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatFundVnd(ct.directToSupplierTotalVnd ?? ct.directToSupplierVnd ?? 0)));
          tr.appendChild(el(doc, 'td', '', String(ct.settlementOutcome || ct.status || 'ACTIVE')));
          const tdAct = doc.createElement('td');
          const rowActs = el(doc, 'div', 'tt-ol-head-actions');
          const editCBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Sửa HĐ');
          editCBtn.type = 'button';
          editCBtn.disabled = !canMutateFundFinance;
          editCBtn.addEventListener('click', () => openSaveCommitContractModal(ct));
          const addCBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Ghi nhận góp');
          addCBtn.type = 'button';
          addCBtn.disabled = !canMutateFundFinance;
          addCBtn.addEventListener('click', () => openRecordCommitContributionModal(ct));
          rowActs.append(editCBtn, addCBtn);
          tdAct.appendChild(rowActs);
          tr.appendChild(tdAct);
          cTbody.appendChild(tr);
        }
      }
      cTbl.appendChild(cTbody);
      cWrap.appendChild(cTbl);
      commitBox.appendChild(cWrap);
      moneyWrap.appendChild(commitBox);

      panel.appendChild(moneyWrap);
    }

    // ================= SUB-TAB 2: VOUCHER (FULL FINANCE vs SALES SAFE MODE) =================
    if (activeSubTab === 'voucher') {
      const voucherWrap = el(doc, 'div', 'tt-sfv-voucher-wrap');
      voucherWrap.setAttribute('data-sfv-panel', 'voucher');

      if (!canViewFundFinance) {
        const safeNote = el(
          doc,
          'div',
          'tt-ol-note-box',
          'Chế độ Sales chọn mã an toàn: Chỉ hiển thị mã Còn trống và mã chính bạn đang giữ theo định dạng "Mã (Tên NCC)".'
        );
        safeNote.setAttribute('data-sales-safe-banner', 'true');
        safeNote.style.marginBottom = '10px';
        voucherWrap.appendChild(safeNote);
      } else {
        const vActBar = el(doc, 'div', 'tt-ol-head-actions');
        vActBar.style.marginBottom = '10px';
        const impBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Nhập mã / lô');
        impBtn.type = 'button';
        impBtn.disabled = !canMutateFundFinance;
        impBtn.setAttribute('data-sfv-action', 'import-vouchers');
        impBtn.addEventListener('click', () => openImportSupplierVouchersModal());
        vActBar.appendChild(impBtn);
        voucherWrap.appendChild(vActBar);
      }

      // Voucher filter bar
      const vFilterRow = el(doc, 'div', 'tt-sup-filter-row');
      vFilterRow.style.marginBottom = '10px';
      const vqInp = doc.createElement('input');
      vqInp.type = 'search';
      vqInp.className = 'tt-ol-input';
      vqInp.placeholder = 'Tìm mã Voucher hoặc tên NCC...';
      vqInp.value = state.sfvVoucherQuery;
      vqInp.setAttribute('data-sfv-voucher-filter', 'query');
      vqInp.addEventListener('input', () => {
        state.sfvVoucherQuery = vqInp.value;
        renderFundVoucherPanel();
      });
      const holdOrderInp = doc.createElement('input');
      holdOrderInp.type = 'text';
      holdOrderInp.className = 'tt-ol-input';
      holdOrderInp.placeholder = 'Mã đơn giữ chỗ (VD: TIMESBK0127)';
      holdOrderInp.value = state.sfvHoldOrderCode || '';
      holdOrderInp.setAttribute('data-sfv-voucher-hold-order', 'true');
      holdOrderInp.addEventListener('input', () => {
        state.sfvHoldOrderCode = holdOrderInp.value;
      });
      vFilterRow.append(vqInp, holdOrderInp);

      if (canViewFundFinance) {
        const vsSel = doc.createElement('select');
        vsSel.className = 'tt-ol-select';
        vsSel.setAttribute('data-sfv-voucher-filter', 'status');
        [
          { v: 'all', l: 'Tất cả trạng thái Voucher' },
          { v: 'AVAILABLE', l: 'Còn trống' },
          { v: 'HELD_24H', l: 'Giữ 24h / Sắp hết hạn giữ' },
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
        vFilterRow.appendChild(vsSel);
      }
      voucherWrap.appendChild(vFilterRow);

      const allVouchers = Array.isArray(sfvState.vouchers) ? sfvState.vouchers : [];
      const vqFold = normalizeFold(state.sfvVoucherQuery);
      const visibleVouchers = allVouchers.filter((v) => {
        if (!v) return false;
        const st = String(v.status || 'AVAILABLE').toUpperCase();
        if (!canViewFundFinance) {
          // Sales safe mode: ONLY AVAILABLE or HELD_24H held by current Sales user
          if (st === 'AVAILABLE') {
            // allowed
          } else if (st === 'HELD_24H') {
            const heldEmail = String(v.heldByEmail || v.heldBy || '').trim().toLowerCase();
            const isMine = v.heldByCurrentUser === true || v.heldByMe === true || !heldEmail || (actorEmailLower && heldEmail === actorEmailLower);
            if (!isMine) return false;
          } else {
            return false;
          }
        } else if (state.sfvVoucherStatus !== 'all' && st !== state.sfvVoucherStatus) {
          return false;
        }
        if (vqFold) {
          const hay = normalizeFold(`${formatSupplierVoucherLabel(v)} ${v.supplierCode || ''} ${v.voucherKey || ''}`);
          if (!hay.includes(vqFold)) return false;
        }
        return true;
      });

      const vWrap = el(doc, 'div', 'tt-c27-table-wrap');
      const vTbl = el(doc, 'table', 'tt-c27-table');
      vTbl.setAttribute('data-sfv-vouchers-table', canViewFundFinance ? 'full' : 'sales-safe');
      const vThead = doc.createElement('thead');
      const vHr = doc.createElement('tr');
      const vCols = canViewFundFinance
        ? ['Mã (Tên NCC)', 'Giá mua / NET', 'Trạng thái', 'Người giữ / Đơn', 'Thao tác']
        : ['Mã (Tên NCC)', 'Trạng thái', 'Thao tác'];
      for (const h of vCols) vHr.appendChild(el(doc, 'th', '', h));
      vThead.appendChild(vHr);
      vTbl.appendChild(vThead);

      const vTbody = doc.createElement('tbody');
      if (!visibleVouchers.length) {
        const tr = doc.createElement('tr');
        const td = el(doc, 'td', 'tt-ol-meta-hint', 'Không có mã Voucher NCC nào phù hợp.');
        td.colSpan = vCols.length;
        tr.appendChild(td);
        vTbody.appendChild(tr);
      } else {
        for (const v of visibleVouchers) {
          const vKey = String(v.voucherKey || v.key || v.id || '');
          const stMeta = getSupplierVoucherStatusMeta(v);
          const tr = doc.createElement('tr');
          tr.setAttribute('data-voucher-row', vKey);
          tr.setAttribute('data-voucher-status', stMeta.status);

          tr.appendChild(el(doc, 'td', 'tt-ol-num-strong', formatSupplierVoucherLabel(v)));

          if (canViewFundFinance) {
            const netVal = v.purchasePriceVnd ?? v.netCostVnd ?? v.buyPriceVnd ?? v.netPriceVnd ?? v.costVnd ?? null;
            tr.appendChild(el(doc, 'td', 'tt-c27-num', netVal !== null && netVal !== undefined ? formatFundVnd(netVal) : '—'));
          }

          const tdSt = doc.createElement('td');
          tdSt.appendChild(el(doc, 'span', `tt-ol-status ${stMeta.cls}`, stMeta.label));
          tr.appendChild(tdSt);

          if (canViewFundFinance) {
            const infoParts = [];
            if (v.heldByEmail || v.heldByName) infoParts.push(`Giữ: ${v.heldByName || v.heldByEmail}`);
            if (v.issuedToOrderCode) infoParts.push(`Đơn: ${v.issuedToOrderCode}`);
            tr.appendChild(el(doc, 'td', '', infoParts.join(' · ') || '—'));
          }

          const tdAct = doc.createElement('td');
          const actBtns = el(doc, 'div', 'tt-ol-head-actions');

          if (stMeta.status === 'AVAILABLE') {
            const holdBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Giữ chỗ 24h');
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

            if (canViewFundFinance) {
              const issueBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Cấp mã vào đơn');
              issueBtn.type = 'button';
              issueBtn.disabled = !canMutateFundFinance;
              issueBtn.setAttribute('data-voucher-action', 'issue');
              issueBtn.setAttribute('data-voucher-key', vKey);
              issueBtn.addEventListener('click', () => openIssueVoucherModal(v));
              actBtns.appendChild(issueBtn);
            }
          } else if (stMeta.status === 'HELD_24H') {
            const extBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Gia hạn');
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

            if (canViewFundFinance) {
              const relBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Nhả giữ');
              relBtn.type = 'button';
              relBtn.disabled = !canMutateFundFinance;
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
                  relBtn.disabled = !canMutateFundFinance;
                }
              });

              const issueBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Cấp mã vào đơn');
              issueBtn.type = 'button';
              issueBtn.disabled = !canMutateFundFinance;
              issueBtn.setAttribute('data-voucher-action', 'issue');
              issueBtn.setAttribute('data-voucher-key', vKey);
              issueBtn.addEventListener('click', () => openIssueVoucherModal(v));
              actBtns.append(relBtn, issueBtn);
            }
          } else {
            actBtns.appendChild(el(doc, 'span', 'tt-ol-meta-hint', 'Không tự nhả mã đã cấp / đã dùng'));
          }

          tdAct.appendChild(actBtns);
          tr.appendChild(tdAct);
          vTbody.appendChild(tr);
        }
      }
      vTbl.appendChild(vTbody);
      vWrap.appendChild(vTbl);
      voucherWrap.appendChild(vWrap);

      // Issued / Used History (STRICTLY HIDDEN for Sales!)
      if (canViewFundFinance) {
        const issuedHistory = allVouchers.filter((v) => {
          const st = String(v?.status || '').toUpperCase();
          return st === 'ISSUED' || st === 'USED';
        });
        const histBox = el(doc, 'div', 'tt-c27-unmapped-box');
        histBox.setAttribute('data-sfv-voucher-history', 'true');
        histBox.style.marginTop = '12px';
        histBox.appendChild(el(doc, 'h3', 'tt-c27-sec-title', `Lịch sử mã đã xuất (${issuedHistory.length})`));
        if (!issuedHistory.length) {
          histBox.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Chưa có mã Voucher nào đã cấp/đã dùng.'));
        } else {
          const hWrap = el(doc, 'div', 'tt-c27-table-wrap');
          const hTbl = el(doc, 'table', 'tt-c27-table');
          const hThead = doc.createElement('thead');
          const hHr = doc.createElement('tr');
          for (const h of ['Mã (Tên NCC)', 'Giá mua / NET', 'Trạng thái', 'Mã đơn đã cấp']) {
            hHr.appendChild(el(doc, 'th', '', h));
          }
          hThead.appendChild(hHr);
          hTbl.appendChild(hThead);
          const hTbody = doc.createElement('tbody');
          for (const hv of issuedHistory) {
            const tr = doc.createElement('tr');
            tr.appendChild(el(doc, 'td', 'tt-ol-num-strong', formatSupplierVoucherLabel(hv)));
            const netVal = hv.purchasePriceVnd ?? hv.netCostVnd ?? hv.buyPriceVnd ?? hv.netPriceVnd ?? hv.costVnd ?? null;
            tr.appendChild(el(doc, 'td', 'tt-c27-num', netVal !== null && netVal !== undefined ? formatFundVnd(netVal) : '—'));
            tr.appendChild(el(doc, 'td', '', getSupplierVoucherStatusMeta(hv).label));
            tr.appendChild(el(doc, 'td', 'tt-sup-code', String(hv.issuedToOrderCode || '—')));
            hTbody.appendChild(tr);
          }
          hTbl.appendChild(hTbody);
          hWrap.appendChild(hTbl);
          histBox.appendChild(hWrap);
        }
        voucherWrap.appendChild(histBox);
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
    if (!client || typeof client.syncSupplierCreditsSheet2027 !== 'function') return;
    creditState.sheetSyncLoading = true;
    creditState.sheetSyncBanner = null;
    renderCreditOffsetPanel();
    try {
      const res = await client.syncSupplierCreditsSheet2027({ dryRun: Boolean(dryRun) });
      if (destroyed) return;
      creditState.sheetSyncLoading = false;
      const countTxt = dryRun
        ? `Xem trước đồng bộ Sheet 2027 (${SUPPLIER_CREDIT_SHEET_2027_ID_UI}): ${res?.totalParsed || 0} dòng (mới ${res?.toCreateCount || 0}, đã khớp ${res?.matchedCount || 0}). Bảo toàn cột E, chỉ ghi ngược cột J:M.`
        : `Đã đồng bộ 2 chiều Sheet Cấn trừ 2027 (${SUPPLIER_CREDIT_SHEET_2027_ID_UI}): tạo mới ${res?.createdCount || 0}, khớp ${res?.matchedCount || 0}, ghi ngược J:M ${res?.writebackAppliedCount || 0} dòng (giữ nguyên cột E, không tạo dòng tiền ngân hàng ảo).`;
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
    if (!canProposeSupplierCredits) return;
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

  function renderCreditOffsetPanel() {
    creditOffsetSlot.innerHTML = '';
    if (state.mode !== 'credit_offset' || !canViewSupplierCredits) {
      creditOffsetSlot.hidden = true;
      return;
    }
    creditOffsetSlot.hidden = false;

    const panel = el(doc, 'div', 'tt-sfv-panel');
    panel.setAttribute('data-ct-panel', 'true');

    const head = el(doc, 'div', 'tt-sfv-head');
    const headLeft = el(doc, 'div');
    headLeft.appendChild(el(doc, 'h3', 'tt-sfv-title', 'Khoản dư & Cấn trừ NCC (CT)'));
    headLeft.appendChild(
      el(
        doc,
        'div',
        'tt-ol-meta-hint',
        'Theo dõi sổ khoản dư theo từng mã NCC độc lập (không gộp khác pháp nhân). Duyệt cấn trừ không sinh dòng tiền/sao kê ngân hàng ảo.'
      )
    );

    const headRight = el(doc, 'div', 'tt-sfv-actions');
    const refreshBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', creditState.loading ? 'Đang tải...' : 'Làm mới');
    refreshBtn.type = 'button';
    refreshBtn.setAttribute('data-ct-action', 'refresh');
    refreshBtn.disabled = creditState.loading;
    refreshBtn.addEventListener('click', () => loadSupplierCreditsData());
    headRight.appendChild(refreshBtn);

    if (canProposeSupplierCredits) {
      const createBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Tạo khoản dư (CT)');
      createBtn.type = 'button';
      createBtn.setAttribute('data-ct-action', 'open-create');
      createBtn.addEventListener('click', () => openCreateSupplierCreditModal(state.ctSupplierCode !== 'all' ? state.ctSupplierCode : ''));
      headRight.appendChild(createBtn);

      const proposeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Đề xuất cấn trừ');
      proposeBtn.type = 'button';
      proposeBtn.setAttribute('data-ct-action', 'open-propose');
      proposeBtn.addEventListener('click', () => openProposeCreditOffsetModal(null));
      headRight.appendChild(proposeBtn);
    }

    const previewSheetBtn = el(
      doc,
      'button',
      'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm',
      creditState.sheetSyncLoading ? 'Đang kết nối Sheet...' : 'Xem trước Sheet 2027'
    );
    previewSheetBtn.type = 'button';
    previewSheetBtn.setAttribute('data-ct-action', 'sync-sheet-preview');
    previewSheetBtn.disabled = creditState.sheetSyncLoading;
    previewSheetBtn.addEventListener('click', () => handleSyncCreditSheet2027({ dryRun: true }));
    headRight.appendChild(previewSheetBtn);

    if (canApproveSupplierCredits) {
      const syncSheetBtn = el(
        doc,
        'button',
        'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm',
        creditState.sheetSyncLoading ? 'Đang đồng bộ...' : 'Đồng bộ Sheet Cấn trừ 2027'
      );
      syncSheetBtn.type = 'button';
      syncSheetBtn.setAttribute('data-ct-action', 'sync-sheet-2027');
      syncSheetBtn.disabled = creditState.sheetSyncLoading;
      syncSheetBtn.addEventListener('click', () => handleSyncCreditSheet2027({ dryRun: false }));
      headRight.appendChild(syncSheetBtn);
    }

    head.append(headLeft, headRight);
    panel.appendChild(head);

    if (creditState.error) {
      const errDiv = el(doc, 'div', 'tt-ol-note-box', creditState.error);
      errDiv.style.borderColor = '#EF4444';
      errDiv.style.background = '#FEF2F2';
      errDiv.style.color = '#991B1B';
      panel.appendChild(errDiv);
    }

    if (creditState.sheetSyncBanner) {
      const b = creditState.sheetSyncBanner;
      const banner = el(doc, 'div', 'tt-ol-note-box');
      banner.setAttribute('data-ct-sheet-banner', 'true');
      banner.setAttribute('data-ct-sheet-banner-tone', b.tone || 'info');
      if (b.errorCode) banner.setAttribute('data-ct-sheet-error-code', b.errorCode);
      if (b.tone === 'error') {
        banner.style.borderColor = '#EF4444';
        banner.style.background = '#FEF2F2';
        banner.style.color = '#991B1B';
      } else {
        banner.style.borderColor = '#10B981';
        banner.style.background = '#ECFDF5';
        banner.style.color = '#065F46';
      }
      banner.appendChild(el(doc, 'strong', '', b.isPermissionRequired ? 'Chặn Fail-Closed: Chưa cấp quyền Google Sheet Cấn trừ 2027' : 'Kết quả đồng bộ Sheet Cấn trừ 2027'));
      banner.appendChild(el(doc, 'div', '', b.message));
      panel.appendChild(banner);
    }

    // Company-wide summary strip (Founder / Accountant)
    const sum = creditState.companyWideSummary || {};
    const sumStrip = el(doc, 'div', 'tt-c27-kpi-grid');
    sumStrip.setAttribute('data-ct-company-summary', 'true');
    const summaryCards = [
      { key: 'totalCreditsCount', label: 'Tổng khoản dư (CT)', value: String(sum.totalCreditsCount || 0) },
      { key: 'totalOpeningVnd', label: 'Số dư đầu kỳ 2027', value: formatFundVnd(sum.totalOpeningVnd || 0) },
      { key: 'totalAdditionsVnd', label: 'Phát sinh tăng', value: formatFundVnd(sum.totalAdditionsVnd || 0) },
      { key: 'totalAllocatedVnd', label: 'Đã cấn trừ', value: formatFundVnd(sum.totalAllocatedVnd || 0) },
      { key: 'totalRemainingVnd', label: 'Tổng còn dư toàn công ty', value: formatFundVnd(sum.totalRemainingVnd || 0) },
      { key: 'pendingProposalsCount', label: 'Đề xuất chờ duyệt', value: String(sum.pendingProposalsCount || 0) },
      { key: 'expiringSoonCount', label: 'Sắp hết hạn (<=30 ngày)', value: String(sum.expiringSoonCount || 0) }
    ];
    for (const sc of summaryCards) {
      const card = el(doc, 'div', 'tt-c27-kpi-card');
      card.setAttribute('data-ct-kpi', sc.key);
      card.append(el(doc, 'div', 'tt-c27-kpi-label', sc.label), el(doc, 'div', 'tt-c27-kpi-val', sc.value));
      sumStrip.appendChild(card);
    }
    panel.appendChild(sumStrip);

    // Per-NCC Drill-Down strip
    const bySupList = Array.isArray(creditState.bySupplier) ? creditState.bySupplier : [];
    const drillBox = el(doc, 'div', 'tt-sfv-section');
    drillBox.setAttribute('data-ct-by-supplier', 'true');
    drillBox.appendChild(el(doc, 'h4', 'tt-sfv-subtitle', `Tổng hợp theo từng mã NCC (${bySupList.length} NCC — tách riêng pháp nhân)`));
    if (!bySupList.length) {
      drillBox.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Chưa có khoản dư NCC nào.'));
    } else {
      const pills = el(doc, 'div');
      pills.style.display = 'flex';
      pills.style.flexWrap = 'wrap';
      pills.style.gap = '6px';
      const allBtn = el(
        doc,
        'button',
        `tt-ol-btn tt-ol-btn-sm${state.ctSupplierCode === 'all' ? ' tt-ol-btn-primary' : ''}`,
        'Tất cả NCC'
      );
      allBtn.type = 'button';
      allBtn.addEventListener('click', () => {
        state.ctSupplierCode = 'all';
        renderCreditOffsetPanel();
      });
      pills.appendChild(allBtn);

      for (const s of bySupList) {
        const active = state.ctSupplierCode === s.supplierCode;
        const b = el(
          doc,
          'button',
          `tt-ol-btn tt-ol-btn-sm${active ? ' tt-ol-btn-primary' : ''}`,
          `${s.supplierCode} · ${s.supplierName || s.supplierCode} (${formatFundVnd(s.remainingVnd)})`
        );
        b.type = 'button';
        b.setAttribute('data-ct-drill-supplier', s.supplierCode);
        b.addEventListener('click', () => {
          state.ctSupplierCode = s.supplierCode;
          renderCreditOffsetPanel();
        });
        pills.appendChild(b);
      }
      drillBox.appendChild(pills);
    }
    panel.appendChild(drillBox);

    // Filters
    const filterRow = el(doc, 'div', 'tt-sup-filter-row');
    const qInput = doc.createElement('input');
    qInput.type = 'search';
    qInput.className = 'tt-ol-input';
    qInput.placeholder = 'Tìm mã CT000001, mã NCC, tên NCC, đơn gốc...';
    qInput.value = state.ctQuery;
    qInput.addEventListener('input', () => {
      state.ctQuery = qInput.value;
      renderCreditOffsetPanel();
    });

    const typeFilterSel = doc.createElement('select');
    typeFilterSel.className = 'tt-ol-select';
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
    filterRow.append(qInput, typeFilterSel);
    panel.appendChild(filterRow);

    // Credit Ledger Table
    const qFold = normalizeFold(state.ctQuery);
    const filteredCredits = (creditState.credits || []).filter((c) => {
      if (state.ctSupplierCode !== 'all' && c.supplierCode !== state.ctSupplierCode) return false;
      if (state.ctTypeFilter !== 'all' && c.creditType !== state.ctTypeFilter) return false;
      if (qFold && !normalizeFold(`${c.creditCode} ${c.supplierCode} ${c.supplierName} ${c.sourceOrderCode} ${c.note}`).includes(qFold)) {
        return false;
      }
      return true;
    });

    const ledgerBox = el(doc, 'div', 'tt-sfv-section');
    ledgerBox.setAttribute('data-ct-ledger-table', 'true');
    ledgerBox.appendChild(el(doc, 'h4', 'tt-sfv-subtitle', `Sổ khoản dư NCC (${filteredCredits.length})`));
    if (!filteredCredits.length) {
      ledgerBox.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Không có khoản dư phù hợp bộ lọc.'));
    } else {
      const wrap = el(doc, 'div', 'tt-c27-table-wrap');
      const tbl = doc.createElement('table');
      tbl.className = 'tt-c27-table';
      const thead = doc.createElement('thead');
      const hr = doc.createElement('tr');
      for (const h of ['Mã CT', 'NCC', 'Loại khoản dư', 'Đầu kỳ', 'Phát sinh', 'Đã cấn', 'Còn dư', 'Khả dụng', 'Hạn dùng', 'Thao tác']) {
        hr.appendChild(el(doc, 'th', '', h));
      }
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = doc.createElement('tbody');
      for (const c of filteredCredits) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-ct-credit-row', c.creditCode);
        tr.appendChild(el(doc, 'td', 'tt-sup-code', c.creditCode));
        tr.appendChild(el(doc, 'td', '', `${c.supplierCode} · ${c.supplierName || c.supplierCode}`));
        tr.appendChild(el(doc, 'td', '', SUPPLIER_CREDIT_TYPE_LABELS[c.creditType] || c.creditType));
        tr.appendChild(el(doc, 'td', 'tt-c27-num', formatFundVnd(c.openingVnd)));
        tr.appendChild(el(doc, 'td', 'tt-c27-num', formatFundVnd(c.additionsVnd)));
        tr.appendChild(el(doc, 'td', 'tt-c27-num', formatFundVnd(c.allocationsVnd)));
        tr.appendChild(el(doc, 'td', 'tt-c27-num', formatFundVnd(c.remainingVnd)));
        tr.appendChild(el(doc, 'td', 'tt-c27-num', formatFundVnd(c.availableRemainingVnd ?? c.remainingVnd)));
        tr.appendChild(el(doc, 'td', '', c.expiresAt || 'Không hạn'));

        const actTd = doc.createElement('td');
        if (canProposeSupplierCredits && Number(c.availableRemainingVnd ?? c.remainingVnd ?? 0) > 0) {
          const pBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Đề xuất cấn trừ');
          pBtn.type = 'button';
          pBtn.setAttribute('data-ct-propose-from', c.creditCode);
          pBtn.addEventListener('click', () => openProposeCreditOffsetModal(c));
          actTd.appendChild(pBtn);
        } else {
          actTd.textContent = Number(c.remainingVnd) === 0 ? 'Đã cấn hết' : '—';
        }
        tr.appendChild(actTd);
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      wrap.appendChild(tbl);
      ledgerBox.appendChild(wrap);
    }
    panel.appendChild(ledgerBox);

    // Offset Proposals Queue
    const filteredProposals = (creditState.proposals || []).filter((p) => (
      state.ctSupplierCode === 'all' || p.supplierCode === state.ctSupplierCode
    ));
    const propBox = el(doc, 'div', 'tt-sfv-section');
    propBox.setAttribute('data-ct-proposals-table', 'true');
    propBox.appendChild(el(doc, 'h4', 'tt-sfv-subtitle', `Hàng đợi đề xuất cấn trừ (${filteredProposals.length})`));
    if (!filteredProposals.length) {
      propBox.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Chưa có đề xuất cấn trừ nào.'));
    } else {
      const pWrap = el(doc, 'div', 'tt-c27-table-wrap');
      const pTbl = doc.createElement('table');
      pTbl.className = 'tt-c27-table';
      const pThead = doc.createElement('thead');
      const phr = doc.createElement('tr');
      for (const h of ['Mã đề xuất', 'Khoản CT', 'NCC', 'Booking đích', 'Số tiền cấn trừ', 'Trạng thái', 'Phê duyệt (NV005)']) {
        phr.appendChild(el(doc, 'th', '', h));
      }
      pThead.appendChild(phr);
      pTbl.appendChild(pThead);

      const pTbody = doc.createElement('tbody');
      for (const p of filteredProposals) {
        const tr = doc.createElement('tr');
        tr.setAttribute('data-ct-proposal-row', p.proposalId);
        tr.appendChild(el(doc, 'td', 'tt-sup-code', p.proposalId));
        tr.appendChild(el(doc, 'td', 'tt-sup-code', p.creditCode));
        tr.appendChild(el(doc, 'td', '', p.supplierCode));
        tr.appendChild(el(doc, 'td', 'tt-sup-code', p.targetOrderCode));
        tr.appendChild(el(doc, 'td', 'tt-c27-num', formatFundVnd(p.amountVnd)));
        const stLabel = p.status === 'approved'
          ? 'Đã duyệt'
          : (p.status === 'rejected' ? 'Đã từ chối' : 'Chờ KT Tổng hợp duyệt');
        tr.appendChild(el(doc, 'td', '', stLabel));

        const decTd = doc.createElement('td');
        if (p.status === 'pending_approval') {
          if (canApproveSupplierCredits) {
            const appBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Duyệt');
            appBtn.type = 'button';
            appBtn.setAttribute('data-ct-action', 'approve-proposal');
            appBtn.setAttribute('data-ct-proposal-id', p.proposalId);
            appBtn.addEventListener('click', () => handleCreditProposalDecision(p.proposalId, 'approve'));

            const rejBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Từ chối');
            rejBtn.type = 'button';
            rejBtn.style.marginLeft = '6px';
            rejBtn.setAttribute('data-ct-action', 'reject-proposal');
            rejBtn.setAttribute('data-ct-proposal-id', p.proposalId);
            rejBtn.addEventListener('click', () => handleCreditProposalDecision(p.proposalId, 'reject'));

            decTd.append(appBtn, rejBtn);
          } else {
            decTd.textContent = 'Chỉ KT Tổng hợp (NV005) duyệt';
          }
        } else {
          decTd.textContent = p.approvedBy || p.rejectedBy || '—';
        }
        tr.appendChild(decTd);
        pTbody.appendChild(tr);
      }
      pTbl.appendChild(pTbody);
      pWrap.appendChild(pTbl);
      propBox.appendChild(pWrap);
    }
    panel.appendChild(propBox);

    creditOffsetSlot.appendChild(panel);
  }

  function renderAll() {
    renderOverflowMenu();
    renderKpis();
    renderPrefixAuditPanel();
    render4TabSyncPanel();
    renderModeBar();
    renderDirectoryFilters();
    renderCommit2027Panel();
    renderFundVoucherPanel();
    renderCreditOffsetPanel();
    if (state.mode === 'ambiguous') {
      renderAmbiguousQueue();
    } else if (state.mode === 'commit_2027' || state.mode === 'fund_voucher' || state.mode === 'credit_offset') {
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
    const { modal, mBody, mFoot } = buildModalShell('Xem trước ánh xạ mã NCC', { wide: true });
    modal.setAttribute('data-code-mapping-preview-modal', 'true');

    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        'Chế độ xem trước đối chiếu ID cơ sở <-> mã cũ <-> mã mới (KS001..KHAC001). CHƯA đụng cột A file Nguồn hàng (MÃ NỘI BỘ giữ nguyên 100%).'
      )
    );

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

    function renderPreviewTable(preview) {
      const rows = Array.isArray(preview?.rows) ? preview.rows : [];
      statusEl.textContent = `Tổng ${rows.length} NCC · Trùng ID cơ sở: ${preview?.duplicateCount || 0} · Thiếu ID cơ sở: ${preview?.missingFacilityCount || 0} · Cột A Nguồn hàng: Chưa đụng.`;
      tableHost.innerHTML = '';

      if (rows.length === 0) {
        tableHost.appendChild(el(doc, 'div', 'tt-ol-state-box', 'Chưa có nhà cung cấp nào để xem trước ánh xạ.'));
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
      for (const r of rows.slice(0, 200)) {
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

    (async () => {
      try {
        let preview = null;
        if (client && typeof client.previewSupplierCodeMapping === 'function') {
          preview = await client.previewSupplierCodeMapping({});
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

  /* ==================== HOTEL DETAIL MOBILE V2 + INDEPENDENT FUND BLOCK (MỤC #19) ==================== */

  function openSupplierDetailModal(sup) {
    const shortCode = getDisplaySupplierCode(sup);
    // STRICTLY 1 close button (x) in header; hideFooter = true so NO duplicate "Đóng" button!
    const { mBody } = buildModalShell(sup.name || 'Chi tiết nhà cung cấp', {
      wide: true,
      hideFooter: true,
      detailV2: true
    });

    let latestBoardData = null;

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

    // Strictly 1 single line for 'Email đặt phòng' + '+n CC' (or 'Chưa có email đặt phòng')
    const ccCount = Array.isArray(sup.bookingCcEmails) ? sup.bookingCcEmails.length : 0;
    const emailValue = sup.bookingEmail
      ? `${sup.bookingEmail}${ccCount > 0 ? ` +${ccCount} CC` : ''}`
      : 'Chưa có email đặt phòng';
    const emailLine = el(doc, 'div', 'tt-sup-v2-email-line');
    emailLine.setAttribute('data-sup-detail-email-line', 'true');
    emailLine.appendChild(el(doc, 'span', 'tt-sup-v2-email-lbl', 'Email đặt phòng:'));
    emailLine.appendChild(
      el(doc, 'span', sup.bookingEmail ? 'tt-sup-v2-email-val' : 'tt-sup-email-empty', emailValue)
    );
    headInfo.appendChild(emailLine);
    headTop.appendChild(headInfo);

    if (canEdit) {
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

    // 2. Hotel Order Statistics + Independent Room Fund Block + Compact Orders in Period
    if (sup.serviceType === 'hotel') {
      const commitSection = el(doc, 'section', 'tt-commit-section tt-sup-v2-body');
      commitSection.setAttribute('data-commit-board', sup.supplierCode);
      mBody.appendChild(commitSection);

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
      mBody.appendChild(el(doc, 'div', 'tt-ol-note-box', `Ghi chú nội bộ: ${sup.notes}`));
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
        'Chuyển mã NCC cũ (NCC-000xxx) sang 6 dãy mã chuẩn theo loại dịch vụ: KS0001, XE0001, VE0001, MB0001, LT0001, KHAC0001. Mỗi đợt xử lý tối đa 100 cơ sở, giữ nguyên mã cũ làm alias chuyển hướng ẩn để bảo toàn 100% lịch sử đơn hàng.'
      )
    );

    const statusLine = el(
      doc,
      'div',
      'tt-ol-meta-count',
      serverStats.legacyCodeCount > 0
        ? `Hiện còn ${serverStats.legacyCodeCount} cơ sở đang dùng mã NCC-000xxx cần chuẩn hóa.`
        : 'Tất cả cơ sở hiện tại đã sử dụng chuẩn mã Phương án C (KS..KHAC).'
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
        'Phân nhóm độc lập (không tự tạo/cộng/trừ quỹ Commit). Top Account không cộng vào chỉ tiêu Commit; chỉ Quỹ Ôm không tự vào mục Commit/Voucher Cổng CTV.'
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

    const locInput = doc.createElement('input');
    locInput.type = 'text';
    locInput.className = 'tt-ol-input';
    locInput.placeholder = 'Tỉnh / Thành phố / Khu vực (phân biệt cơ sở cùng tên)';
    locInput.value = seed.location || '';
    mkField('Địa điểm / Khu vực', locInput);

    // #5: Two separate email inputs: Email chính (To) & CC
    const emailInput = doc.createElement('input');
    emailInput.type = 'email';
    emailInput.className = 'tt-ol-input';
    emailInput.placeholder = 'booking@supplier.vn (đúng 1 địa chỉ email, có thể để trống)';
    emailInput.value = seed.bookingEmail || '';
    emailInput.setAttribute('data-sup-field', 'bookingEmail');
    mkField('Email chính (To)', emailInput);

    const ccInput = doc.createElement('input');
    ccInput.type = 'text';
    ccInput.className = 'tt-ol-input';
    ccInput.placeholder = 'sales@supplier.vn; rsvn@supplier.vn (nhiều địa chỉ ngăn cách bởi dấu phẩy hoặc ;)';
    ccInput.value = Array.isArray(seed.bookingCcEmails) ? seed.bookingCcEmails.join('; ') : '';
    ccInput.setAttribute('data-sup-field', 'bookingCcEmails');
    mkField('CC (tùy chọn — nhiều địa chỉ)', ccInput);

    const verifyRow = el(doc, 'label', 'tt-ol-checkbox-row');
    const verifyCb = doc.createElement('input');
    verifyCb.type = 'checkbox';
    verifyCb.checked = Boolean(seed.bookingEmail && seed.emailVerified);
    verifyCb.disabled = !emailInput.value.trim();
    verifyRow.appendChild(verifyCb);
    verifyRow.appendChild(
      el(doc, 'span', '', 'Đánh dấu email đã xác minh (tự động điền khi Sales tạo đơn)')
    );
    mBody.appendChild(verifyRow);

    emailInput.addEventListener('input', () => {
      const hasEmail = Boolean(emailInput.value.trim());
      verifyCb.disabled = !hasEmail;
      if (!hasEmail) verifyCb.checked = false;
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

      saveBtn.disabled = true;
      try {
        if (isEdit) {
          await client.updateSupplier(existing.supplierCode, {
            name: cleanName,
            serviceType: svcSel.value,
            region: locInput.value.trim(),
            bookingEmail: cleanEmail,
            bookingCcEmails: ccCheck.ccList,
            emailVerified: Boolean(cleanEmail && verifyCb.checked),
            fundGroups: selectedFunds,
            fundGroupsExplicit: true,
            noPriceNeeded: Boolean(noPriceCb.checked),
            priceSheetStatus: noPriceCb.checked ? SUPPLIER_PRICE_SHEET_STATUSES.NO_PRICE_NEEDED : (existing.noPriceNeeded ? '' : existing.priceSheetStatus),
            notes: notesArea.value.trim()
          });
          toast(`Đã cập nhật NCC ${existing.supplierCode}.`, 'success');
        } else {
          const payload = {
            name: cleanName,
            serviceType: svcSel.value,
            region: locInput.value.trim(),
            facilityId: isHotel ? selectedFacilityId : '',
            catalogHotelId: isHotel ? selectedCatalogHotelId : '',
            catalogHotelName: isHotel ? selectedCatalogHotelName : '',
            bookingEmail: cleanEmail,
            bookingCcEmails: ccCheck.ccList,
            emailVerified: Boolean(cleanEmail && verifyCb.checked),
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
      suppliers = Array.isArray(rawSup) ? rawSup.map(normalizeSupplier) : [];
      suppliers.sort((a, b) => a.supplierCode.localeCompare(b.supplierCode));
      ambiguousQueue = Array.isArray(rawAmb) ? rawAmb.map(normalizeAmbiguousEntry) : [];
      serverStats = {
        totalFacilities: Number.isFinite(Number(res?.totalFacilities)) ? Number(res.totalFacilities) : suppliers.length,
        codedCount: Number.isFinite(Number(res?.codedCount)) ? Number(res.codedCount) : suppliers.filter((s) => Boolean(s.supplierCode)).length,
        missingBookingEmailCount: Number.isFinite(Number(res?.missingBookingEmailCount))
          ? Number(res.missingBookingEmailCount)
          : suppliers.filter((s) => !s.bookingEmail).length,
        legacyCodeCount: Number.isFinite(Number(res?.legacyCodeCount))
          ? Number(res.legacyCodeCount)
          : suppliers.filter((s) => /^NCC-\d+/i.test(s.supplierCode)).length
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
  if (state.mode === 'credit_offset' && canViewSupplierCredits && !creditState.loadedOnce && !creditState.loading) {
    await loadSupplierCreditsData();
  }
  return { destroy: cleanup };
}
