/**
 * Times Travel CTV v6.11.46 — Order Detail & Inline Edit View (Thẻ 32 M04 + M14 + M13 — 1:1 IMG_30 Desktop & IMG_31 Mobile)
 * - Clean Order Header: [<-] + Prominent Order Code + Copy + Vietnamese Status Pill | Single immutable "Ngày đặt: DD/MM/YYYY · HH:mm" (VN time, 0 duplicate Ngày tạo)
 * - Khách hàng card: 5-col Desktop / 2-col + meta Mobile, inline edit for all 5 fields (Tên đơn hàng, Loại khách Khách lẻ | CTV/Đại lý 0 RETAIL, Hồ sơ khách đúng loại, Người nhận phòng, Điện thoại)
 * - Dịch vụ cards (01 / KHÁCH SẠN, ...): mint header #EEF6F2, direct inline CODE / Giá bán/đêm / NET/đêm inputs (60 FPS no focus loss), live subtotal strip, + Thêm hạng phòng, + Phụ thu, Gửi NCC, Gửi khách, isolated per-service full inline editor & ⋯ menu
 * - Single Tài chính card + single Tạo QR button: 6 rows (Sales/Manager/CEO) vs 8 rows (Founder & authorized Accountant), inline VAT & Thanh toán NCC, unified Lưu thay đổi button (Desktop right column / Mobile sticky bar)
 * - Locked orders (isLocked === true): 100% read-only UI + API 409 ORDER_LOCKED enforcement
 */
import { mountDateRangePicker, diffCalendarNights, formatCompactRangeLabel } from '../../utils/DateRangePicker.js';
import { compressImageFile } from '../../utils/ImageCompressor.js';
import {
  OPS_UI_EVENTS,
  resolveHotelRoomTypeOptions,
  normalizeChildAgesText
} from '../../utils/OpsClient.js';
import {
  mountOpsSupplierPicker,
  extractVerifiedSupplierEmails,
  getSupplierEmailStatusBadgeLabel,
  normalizeSupplierCcText
} from '../../utils/OpsSupplierPicker.js';
import { bindVndMoneyInput, parseStrictVndInput, formatVndNumberDots } from '../../utils/CurrencyMarkupInput.js';
import {
  parseChildAgesAndBirthdates,
  CHILD_AGE_INPUT_PLACEHOLDER,
  CHILD_AGE_INPUT_HINT
} from '../../utils/ChildAgeBirthdateParser.js';
import { isVoucherPdfExportable } from './OpsVoucherPdf.js';
import {
  canOpenOrderPaymentQrUi,
  mountInlineOrderPaymentQr
} from '../../utils/OpsVietQr.js';
import {
  SALES_OFFER_HELP_TEXT_MUC_E,
  LOYALTY_RULES_LINK_LABEL
} from '../../FirestoreCatalog.js';
import {
  normalizeBedConfigsForRoomLine,
  collapseLegacyFlatRoomLinesToCategoryBlocks,
  canAddBedConfigRow,
  addBedConfigRowToLine,
  removeBedConfigRowFromLine,
  reconcileBedConfigsToTotalRooms,
  validateBedConfigsSum,
  formatBedConfigsSummaryVi
} from './OpsBedSplitHelper.js';
import {
  VAT_STATUS_LABELS_VI,
  OPS_CUSTOMER_SOURCES_6,
  MISSING_CUSTOMER_SOURCE_REMINDER,
  normalizeOrderCustomerSourceKey,
  getOrderCustomerSourceLabel,
  canActorSeeActualPaid,
  canActorViewSalesAssignee,
  canActorRequestVat,
  canActorEditAccountingNote,
  canActorViewNetAndProfit,
  isCeoRoleClient,
  isPaymentAccountantRoleClient,
  isPaymentAccountantRestrictedOnOrder,
  extractConflictErrorCode,
  formatVietnamOrderDateTimeM01,
  formatOrderBookingDateTimeDisplayM01,
  normalizeCustomerModeM02,
  formatCustomerTypeLabelM02,
  sanitizeCustomerDisplayTextM02,
  initCustomerDraftFromOrderM02,
  buildCustomerHeaderPatchM02,
  mountScopedCustomerPickerM02
} from './OpsOrderDetailInlineEditor.js';
import {
  VAT_BUYER_TYPES,
  normalizeVatBuyerType,
  getVatBuyerFieldLabels,
  performVatMstLookup,
  renderVatBuyerTypeToggle,
  validateVietnamTaxCodeStrictClient,
  formatDateDdMmYyyy as formatScheduleDateDdMmYyyy,
  parseDateDdMmYyyyToIso,
  validatePaymentScheduleAgainstRemaining,
  parseVndDots
} from '../../utils/OpsVatShared.js';
import {
  openSupplierReplyModal,
  openCustomerEmailModal,
  resolveCurrentItemSupplierCode
} from './OpsEmailPreviewView.js';

function formatSupplierReplyHm(rawIso) {
  const s = String(rawIso || '').trim();
  if (!s) return '';
  if (/^\d{2}:\d{2}$/.test(s)) return s;
  const hmMatch = /(\d{2}:\d{2})/.exec(s);
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) return hmMatch ? hmMatch[1] : '';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(dt);
    const hh = parts.find((p) => p.type === 'hour')?.value || '';
    const mm = parts.find((p) => p.type === 'minute')?.value || '';
    return hh && mm ? `${hh}:${mm}` : '';
  } catch (_) {
    return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
  }
}

export function formatVietnamHmDdMm(rawIso) {
  const s = String(rawIso || '').trim();
  if (!s) return '';
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      hour12: false
    }).formatToParts(dt);
    const hh = parts.find((p) => p.type === 'hour')?.value || '';
    const mm = parts.find((p) => p.type === 'minute')?.value || '';
    const dd = parts.find((p) => p.type === 'day')?.value || '';
    const mo = parts.find((p) => p.type === 'month')?.value || '';
    return hh && mm && dd && mo ? `${hh}:${mm} ${dd}/${mo}` : '';
  } catch (_) {
    return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')} ${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}`;
  }
}

const AUTO_SYNC_SUPPLIER_REPLIES_COOLDOWN_MS = 45_000;
const autoSyncSupplierRepliesLastRunByOrder = new Map();

export function resetAutoSyncSupplierRepliesCooldown() {
  autoSyncSupplierRepliesLastRunByOrder.clear();
}

function resolveOrderPayerNamesLabel(ord = {}) {
  const explicit = String(ord?.payerNamesLabel || ord?.payerEntityDisplay || '').trim();
  if (explicit) return explicit;
  if (Array.isArray(ord?.payerNames) && ord.payerNames.length) {
    return ord.payerNames.map((x) => String(x || '').trim()).filter(Boolean).join(', ');
  }
  return '';
}

function appendReqStar(doc, parentEl) {
  if (!doc || !parentEl) return;
  const star = doc.createElement('span');
  star.className = 'ops-req-star';
  star.setAttribute('aria-hidden', 'true');
  star.textContent = '*';
  parentEl.appendChild(star);
}

const BED_TYPE_OPTIONS = [
  { value: 'Double', label: 'Double' },
  { value: 'Twin', label: 'Twin' }
];
const MANDATORY_COMPANY_CC = Object.freeze([
  'founder@timestravel.vn',
  'agm.timestravel@gmail.com',
  'dieuhanh.timestravel@gmail.com'
]);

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
    shortLabel: isHotel ? 'Email đặt phòng' : 'Email đặt dịch vụ'
  };
}

export function normalizeSupplierCcSemicolonT30(rawCc, primaryTo = '') {
  return normalizeSupplierCcText(rawCc, primaryTo);
}

function parseDetailSupplierCc(raw, primaryTo = '') {
  const normalized = normalizeSupplierCcSemicolonT30(raw, primaryTo);
  if (!normalized) return [];
  return normalized
    .split('; ')
    .filter((clean) => clean && !MANDATORY_COMPANY_CC.includes(clean));
}

function normalizeDetailBedType(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'twin') return 'Twin';
  if (s === 'double') return 'Double';
  return 'Double';
}

function computeOrderRemainingReceivable(ord, totalReceivableOverride) {
  const totalRec = Math.max(0, Math.round(Number(totalReceivableOverride ?? ord?.totalReceivable) || 0));
  const actualRec = Math.max(0, Math.round(Number(ord?.actualReceived) || 0));
  const refundPaid = Math.max(0, Math.round(Number(ord?.customerRefundPaid) || 0));
  return Math.max(0, totalRec - Math.max(0, actualRec - refundPaid));
}

const OPS_SURCHARGE_CATALOG = Object.freeze([
  { id: 'sc_child', category: 'Trẻ em', label: 'Phụ thu trẻ em', defaultUnit: 'trẻ/đêm', keywords: 'tre em child kid be' },
  { id: 'sc_extra_bed', category: 'Giường phụ', label: 'Giường phụ (Extra bed)', defaultUnit: 'đêm', keywords: 'giuong phu extra bed ke giuong' },
  { id: 'sc_meal', category: 'Bữa ăn', label: 'Phụ thu bữa ăn / Gala dinner', defaultUnit: 'khách', keywords: 'bua an an sang trua toi buffet gala dinner' },
  { id: 'sc_holiday', category: 'Lễ / Tết', label: 'Phụ thu cuối tuần / lễ Tết', defaultUnit: 'phòng/đêm', keywords: 'le tet cuoi tuan weekend peak cao diem' },
  { id: 'sc_transfer', category: 'Đưa đón / Xe', label: 'Phụ thu đưa đón / Xe riêng', defaultUnit: 'chuyến', keywords: 'dua don xe san bay transfer' },
  { id: 'sc_early_late', category: 'Phụ thu khác', label: 'Nhận phòng sớm / Trả phòng muộn', defaultUnit: 'phòng', keywords: 'nhan phong som tra phong muon early check in late out' },
  { id: 'sc_other', category: 'Phụ thu khác', label: 'Phụ thu khác', defaultUnit: 'lần', keywords: 'khac other tuy chon' }
]);

function foldVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function createDetailSvgIcon(doc, kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.width = '14px';
  svg.style.height = '14px';
  svg.style.flexShrink = '0';
  const addPath = (d) => {
    const p = doc.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };
  if (kind === 'back') {
    addPath('M12.5 5l-5 5 5 5');
  } else if (kind === 'user') {
    addPath('M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z');
    addPath('M3.5 17a6.5 6.5 0 0 1 13 0');
  } else if (kind === 'edit') {
    addPath('M13.5 3.5l3 3L7 16H4v-3l9.5-9.5z');
  } else if (kind === 'wallet') {
    addPath('M3 6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6z');
    addPath('M13 10h4');
  } else if (kind === 'qr') {
    addPath('M3.5 3.5h5v5h-5zM11.5 3.5h5v5h-5zM3.5 11.5h5v5h-5zM12 12h1.5v1.5H12zM15 12h1.5v4.5H12V15');
  } else if (kind === 'mail') {
    addPath('M3 5.5h14v9H3z');
    addPath('M3 6l7 5 7-5');
  } else if (kind === 'send') {
    addPath('M17 3L9.5 10.5');
    addPath('M17 3l-5 14-2.5-6.5L3 8l14-5z');
  } else if (kind === 'save') {
    addPath('M4 4h9l3 3v9H4V4z');
    addPath('M7 4v4h6V4M7 16v-4h6v4');
  } else if (kind === 'chevron') {
    addPath('M6 8l4 4 4-4');
  } else if (kind === 'comment') {
    addPath('M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v6.5a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 3v-3H5.5A1.5 1.5 0 0 1 4 12V5.5z');
  } else if (kind === 'lock') {
    addPath('M6 9V6.8a4 4 0 0 1 8 0V9');
    addPath('M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  } else if (kind === 'unlock') {
    addPath('M6 9V6.8a4 4 0 0 1 7.6-1.6');
    addPath('M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  } else if (kind === 'more') {
    for (const cy of ['4.5', '10', '15.5']) {
      const dot = doc.createElementNS(ns, 'circle');
      dot.setAttribute('cx', '10');
      dot.setAttribute('cy', cy);
      dot.setAttribute('r', '1.4');
      dot.setAttribute('fill', 'currentColor');
      dot.setAttribute('stroke', 'none');
      svg.appendChild(dot);
    }
  }
  return svg;
}

const SERVICE_TYPE_OPTIONS = [
  { value: 'hotel', label: 'Khách sạn' },
  { value: 'car', label: 'Xe đưa đón' },
  { value: 'flight', label: 'Vé máy bay' },
  { value: 'ticket', label: 'Vé vui chơi' },
  { value: 'landtour', label: 'Landtour' },
  { value: 'restaurant', label: 'Nhà hàng' },
  { value: 'other', label: 'Dịch vụ khác' }
];

const STATUS_LABELS = {
  unpaid: 'Chưa thanh toán',
  pending_payment: 'Chưa thanh toán',
  paid: 'Đã thanh toán',
  draft_unsent: 'Chưa gửi',
  waiting_supplier: 'Chờ NCC',
  confirmed: 'Đã xác nhận',
  completed: 'Đã hoàn thành',
  send_error: 'Gửi lỗi',
  partially_cancelled: 'HỦY MỘT PHẦN',
  cancelled: 'ĐÃ HỦY'
};

const MAX_UNC_BYTES = 4 * 1024 * 1024;
const ALLOWED_UNC_MIMES = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function parseOptionalNetInput(raw) {
  const strict = parseStrictVndInput(raw, { allowEmpty: true, allowNegative: false });
  if (!strict.ok) return { unitNet: null, netStatus: 'missing', invalid: true, message: strict.message };
  if (strict.isEmpty || strict.value === null) return { unitNet: null, netStatus: 'missing', invalid: false, message: '' };
  return strict.value === 0
    ? { unitNet: 0, netStatus: 'zero', invalid: false, message: '' }
    : { unitNet: Math.round(strict.value), netStatus: 'set', invalid: false, message: '' };
}

function formatDateRangeShort(ci, co) {
  const m1 = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ci || '').trim());
  const m2 = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(co || '').trim());
  if (!m1 && !m2) return '';
  if (m1 && !m2) return `${m1[3]}/${m1[2]}/${m1[1]}`;
  if (!m1 && m2) return `${m2[3]}/${m2[2]}/${m2[1]}`;
  if (m1[1] === m2[1] && m1[2] === m2[2]) return `${m1[3]}–${m2[3]}/${m2[2]}/${m2[1]}`;
  if (m1[1] === m2[1]) return `${m1[3]}/${m1[2]}–${m2[3]}/${m2[2]}/${m2[1]}`;
  return `${m1[3]}/${m1[2]}/${m1[1]}–${m2[3]}/${m2[2]}/${m2[1]}`;
}

function normalizeNetStatus(rawNet, explicitStatus = '') {
  const exp = String(explicitStatus || '').trim().toLowerCase();
  if (exp === 'missing') return { unitNet: null, netStatus: 'missing' };
  if (rawNet === null || rawNet === undefined || rawNet === '') return { unitNet: null, netStatus: 'missing' };
  const n = Number(rawNet);
  if (!Number.isFinite(n) || n < 0) return { unitNet: null, netStatus: 'missing' };
  return n === 0 ? { unitNet: 0, netStatus: 'zero' } : { unitNet: Math.round(n), netStatus: 'set' };
}

function computeItemLive(item) {
  const serviceType = String(item.serviceType || 'hotel').toLowerCase();
  const supplierLabel = item.supplierName || item.title || 'Dịch vụ';
  const defaultNights = Math.max(1, Number(item.nights) || diffCalendarNights(item.checkIn, item.checkOut) || 1);
  const roomLines = Array.isArray(item.roomLines) ? item.roomLines : [];
  const surcharges = Array.isArray(item.surcharges) ? item.surcharges : [];

  let itemNetTotal = 0;
  const missingLines = [];

  for (let i = 0; i < roomLines.length; i++) {
    const ln = roomLines[i];
    const qty = Math.max(0, Number(ln.qty ?? 1) || 0);
    const nights = Math.max(1, Number(ln.nights) || defaultNights);
    const { unitNet, netStatus } = normalizeNetStatus(ln.unitNet, ln.netStatus);
    if (netStatus === 'missing') {
      missingLines.push(`${supplierLabel} · ${ln.roomName || ln.label || `Hạng ${i + 1}`}`);
    } else {
      itemNetTotal += Math.round(unitNet * qty * nights);
    }
  }

  for (let i = 0; i < surcharges.length; i++) {
    const sc = surcharges[i];
    const qty = Math.max(0, Number(sc.qty ?? 1) || 0);
    const nights = Math.max(1, Number(sc.nights ?? 1) || 1);
    const { unitNet, netStatus } = normalizeNetStatus(sc.unitNet, sc.netStatus);
    if (netStatus === 'missing') {
      missingLines.push(`${supplierLabel} · ${sc.label || `Phụ thu ${i + 1}`}`);
    } else {
      itemNetTotal += Math.round(unitNet * qty * nights);
    }
  }

  if (roomLines.length === 0 && surcharges.length === 0) {
    const { unitNet, netStatus } = normalizeNetStatus(item.netAmount ?? item.unitNet, item.netStatus);
    if (netStatus === 'missing') {
      missingLines.push(`${supplierLabel} · Chi phí NET`);
    } else {
      itemNetTotal += unitNet;
    }
  }

  return {
    serviceType,
    itemNetTotal,
    missingLines,
    hasCompleteNet: missingLines.length === 0
  };
}

function isOrderPendingPrice(ord, activeItems = null) {
  if (!ord || typeof ord !== 'object') return false;
  const active = Array.isArray(activeItems)
    ? activeItems.filter((it) => it && it.itemStatus !== 'cancelled')
    : [];
  if (active.length > 0) {
    const sellRes = computeOrderDetailSellingTotal(active);
    const allActiveHaveSelling = active.every((it) => computeItemSellingTotal(it).hasSellingData);
    if (sellRes.hasSellingData && (sellRes.sellingTotal > 0 || allActiveHaveSelling)) {
      return false;
    }
  }
  const rawRec = ord.totalReceivable;
  const hasPositiveRec = rawRec !== null && rawRec !== undefined && rawRec !== ''
    && Number.isFinite(Number(rawRec)) && Number(rawRec) > 0;
  if (hasPositiveRec) return false;
  const ps = String(ord.pricingStatus || '').trim().toUpperCase();
  if (ps === 'PENDING_PRICE') return true;
  if (rawRec === null || rawRec === undefined || rawRec === '') return ps !== 'COMPLETE';
  return false;
}

export function computeOrderDetailFinancials(order, items = []) {
  const activeItems = (Array.isArray(items) ? items : []).filter((it) => it && it.itemStatus !== 'cancelled');
  const sellRes = computeOrderDetailSellingTotal(activeItems);
  const isPendingPrice = isOrderPendingPrice(order, activeItems);
  const rawPs = String(order?.pricingStatus || '').trim().toUpperCase();
  const rawRecMissing = order?.totalReceivable === null || order?.totalReceivable === undefined || order?.totalReceivable === '';
  const rawRecNum = rawRecMissing ? 0 : Math.max(0, Math.round(Number(order.totalReceivable) || 0));
  let totalReceivable = null;
  if (!isPendingPrice) {
    if (sellRes.hasSellingData && (rawPs === 'PENDING_PRICE' || rawRecMissing || (rawRecNum <= 0 && sellRes.sellingTotal > 0))) {
      totalReceivable = sellRes.sellingTotal;
    } else {
      totalReceivable = rawRecNum;
    }
  }
  let totalNet = 0;
  const missingLines = [];
  for (const it of activeItems) {
    const fin = computeItemLive(it);
    totalNet += fin.itemNetTotal;
    missingLines.push(...fin.missingLines);
  }
  if (!activeItems.length) {
    missingLines.push('Chưa có dịch vụ hoạt động trong đơn');
  }
  const hasCompleteNet = missingLines.length === 0 && activeItems.length > 0;
  const orderProfit = (!isPendingPrice && hasCompleteNet) ? (totalReceivable - totalNet) : null;
  return { isPendingPrice, totalReceivable, totalNet, missingLines, hasCompleteNet, orderProfit };
}

const computeOrderLive = computeOrderDetailFinancials;

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const str = String(reader.result || '');
      const comma = str.indexOf(',');
      resolve(comma >= 0 ? str.slice(comma + 1) : str);
    };
    reader.onerror = () => reject(new Error('Không thể đọc tệp đã chọn.'));
    reader.readAsDataURL(file);
  });
}

function todayIsoPlus(days = 1) {
  const dt = new Date();
  dt.setDate(dt.getDate() + days);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

function formatDateDdMmYyyy(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function parseStrictDetailRoomQty(raw) {
  const s = String(raw ?? '').trim();
  if (!s) {
    return { ok: false, value: 0, error: 'Số phòng phải là số nguyên lớn hơn 0.' };
  }
  if (!/^-?\d+$/.test(s)) {
    return { ok: false, value: 0, error: 'Số phòng phải là số nguyên lớn hơn 0 (không nhập số thập phân).' };
  }
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0) {
    return { ok: false, value: n, error: 'Số phòng phải lớn hơn 0.' };
  }
  return { ok: true, value: n, error: '' };
}

function normalizeBookingDateIso(raw) {
  const s = String(raw || '').trim().slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return '';
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const u = new Date(Date.UTC(y, mo - 1, d));
  if (u.getUTCFullYear() !== y || u.getUTCMonth() !== mo - 1 || u.getUTCDate() !== d) return '';
  return s;
}

/**
 * #4 Shared "Tuổi bé / Ngày sinh" evaluation. Raw string typed by Sales is NEVER rewritten;
 * ages are recomputed against the item's current check-in date every time.
 */
function evaluateChildAgesInput({ children, infants = 0, rawInput, checkIn }) {
  const kids = Math.max(0, Math.floor(Number(children) || 0));
  const infs = Math.max(0, Math.floor(Number(infants) || 0));
  if (kids <= 0 && infs <= 0) {
    return parseChildAgesAndBirthdates('', { expectedCount: 0 });
  }
  const expectedCount = (kids > 0 && infs > 0) ? null : (kids > 0 ? kids : infs);
  const ci = String(checkIn || '').trim().slice(0, 10);
  return parseChildAgesAndBirthdates(String(rawInput ?? ''), {
    expectedCount,
    checkInDate: /^\d{4}-\d{2}-\d{2}$/.test(ci) ? ci : undefined
  });
}

function applyChildAgesResultToPayload(target, res, children, infants = 0) {
  const kids = Math.max(0, Math.floor(Number(children) || 0));
  const infs = Math.max(0, Math.floor(Number(infants) || 0));
  if ((kids <= 0 && infs <= 0) || !res || res.ok !== true) {
    target.childAgesRaw = '';
    target.childAgesEntries = [];
    target.childAgesText = '';
    target.childAgesPublic = [];
    return target;
  }
  target.childAgesRaw = res.childAgesRaw || '';
  target.childAgesEntries = Array.isArray(res.childAgesEntries) ? res.childAgesEntries : [];
  target.childAgesText = res.agesCsv || '';
  target.childAgesPublic = Array.isArray(res.childAgesPublic) ? res.childAgesPublic.slice() : [];
  return target;
}

function describeChildAgesResult(res) {
  if (!res || res.ok !== true) {
    return { isError: true, text: (res && res.errors && res.errors[0]) || 'Tuổi bé / Ngày sinh chưa hợp lệ.' };
  }
  if (res.empty || !res.childAgesPublic.length) {
    return { isError: false, text: CHILD_AGE_INPUT_HINT };
  }
  const refParts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(res.referenceDateIso || ''));
  const refTxt = refParts ? `${refParts[3]}/${refParts[2]}/${refParts[1]}` : '';
  return {
    isError: false,
    text: `Tuổi tính theo ngày nhận phòng${refTxt ? ` ${refTxt}` : ''}: ${res.childAgesPublic.join(', ')}`
  };
}

function formatDateDdMm(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
  return m ? `${m[3]}/${m[2]}` : '';
}

function formatVietnamOrderDateTime(raw) {
  return formatVietnamOrderDateTimeM01(raw);
}

function formatPaxSummaryVi(item) {
  if (!item || typeof item !== 'object') return '—';
  const explicit = String(item.paxSummary || '').trim();
  if (explicit) return explicit;
  const adults = Math.max(0, Math.floor(Number(item.adults) || 0));
  const children = Math.max(0, Math.floor(Number(item.children) || 0));
  const infants = Math.max(0, Math.floor(Number(item.infants) || 0));
  const parts = [];
  if (adults > 0) parts.push(`${adults} người lớn`);
  if (children > 0) parts.push(`${children} trẻ em`);
  if (infants > 0) parts.push(`${infants} em bé`);
  if (parts.length > 0) return parts.join(', ');
  const stype = String(item.serviceType || 'hotel').toLowerCase();
  return stype === 'hotel' ? '2 người lớn' : '—';
}

function formatSalesStaffOnly(order) {
  if (!order || typeof order !== 'object') return '—';
  const staff = String(
    order.salesStaffName
    || order.salesName
    || (order.salesEmail ? String(order.salesEmail).split('@')[0] : '')
  ).trim();
  return staff || 'Chưa phân công';
}

function formatBranchShortDisplay(order) {
  if (!order || typeof order !== 'object') return '—';
  const raw = String(order.branch || order.branchCode || '').trim();
  if (!raw) return '—';
  const formatted = formatBranchOfficeLabel(order.branch, order.branchCode);
  return formatted ? formatted.replace(/^VP\s+/i, '') : raw;
}

function formatItemSubtotalDisplay(item) {
  if (!item || typeof item !== 'object') {
    return { formulaText: 'Chưa nhập giá bán', totalVndText: '—', hasSell: false, sellingTotal: 0 };
  }
  const stype = String(item.serviceType || 'hotel').toLowerCase();
  const isHotel = stype === 'hotel';
  const defaultNights = Math.max(1, Number(item.nights) || diffCalendarNights(item.checkIn, item.checkOut) || 1);
  const roomLines = Array.isArray(item.roomLines) ? item.roomLines : [];
  const surcharges = Array.isArray(item.surcharges) ? item.surcharges : [];
  const sellInfo = computeItemSellingTotal(item);

  if (roomLines.length === 1 && surcharges.length === 0) {
    const ln = roomLines[0];
    const rQty = Math.max(1, Number(ln.qty ?? 1) || 1);
    const rNights = isHotel ? Math.max(1, Number(ln.nights) || defaultNights) : Math.max(1, Number(ln.nights ?? 1) || 1);
    const uSell = parseOptionalSellingPrice(ln.unitSell ?? ln.unitSelling ?? ln.sellingPrice);
    if (uSell !== null) {
      const tot = Math.round(uSell * rQty * rNights);
      const formula = isHotel
        ? `${formatVndNumberDots(uSell)} × ${rQty} phòng × ${rNights} đêm`
        : `${formatVndNumberDots(uSell)} × ${rQty} ${ln.unitLabel || 'đơn vị'}${rNights > 1 ? ` × ${rNights} đêm` : ''}`;
      return { formulaText: formula, totalVndText: formatVnd(tot), hasSell: true, sellingTotal: tot };
    }
    if (sellInfo.hasSellingData) {
      const unitApprox = Math.round(sellInfo.sellingTotal / Math.max(1, rQty * rNights));
      const formula = isHotel
        ? `${formatVndNumberDots(unitApprox)} × ${rQty} phòng × ${rNights} đêm`
        : `${rQty} ${ln.unitLabel || 'đơn vị'}`;
      return { formulaText: formula, totalVndText: formatVnd(sellInfo.sellingTotal), hasSell: true, sellingTotal: sellInfo.sellingTotal };
    }
    return {
      formulaText: isHotel ? `${rQty} phòng × ${rNights} đêm · Chưa nhập giá bán` : 'Chưa nhập giá bán',
      totalVndText: '—',
      hasSell: false,
      sellingTotal: 0
    };
  }

  if (roomLines.length > 0 || surcharges.length > 0) {
    const parts = [];
    if (roomLines.length > 0) {
      const totalRooms = roomLines.reduce((acc, ln) => acc + Math.max(1, Number(ln.qty ?? 1) || 1), 0);
      const totalRoomNights = roomLines.reduce(
        (acc, ln) => acc + Math.max(1, Number(ln.qty ?? 1) || 1) * (isHotel ? Math.max(1, Number(ln.nights) || defaultNights) : Math.max(1, Number(ln.nights ?? 1) || 1)),
        0
      );
      if (isHotel) {
        parts.push(`${totalRooms} phòng · ${totalRoomNights} đêm phòng`);
      } else {
        parts.push(`${roomLines.length} hạng mục`);
      }
    }
    if (surcharges.length > 0) parts.push(`${surcharges.length} phụ thu`);
    return {
      formulaText: parts.join(' · ') || 'Chi tiết dịch vụ',
      totalVndText: sellInfo.hasSellingData ? formatVnd(sellInfo.sellingTotal) : '—',
      hasSell: sellInfo.hasSellingData,
      sellingTotal: sellInfo.sellingTotal
    };
  }

  const roomsOrQty = Math.max(1, Number(item.roomsCount) || 1);
  if (sellInfo.hasSellingData) {
    const formula = isHotel
      ? `${formatVndNumberDots(Math.round(sellInfo.sellingTotal / (roomsOrQty * defaultNights)))} × ${roomsOrQty} phòng × ${defaultNights} đêm`
      : `${getServiceTypeLabel(stype)} · ${roomsOrQty} dịch vụ`;
    return { formulaText: formula, totalVndText: formatVnd(sellInfo.sellingTotal), hasSell: true, sellingTotal: sellInfo.sellingTotal };
  }
  return {
    formulaText: isHotel ? `${roomsOrQty} phòng × ${defaultNights} đêm · Chưa nhập giá bán` : `${getServiceTypeLabel(stype)} · Chưa nhập giá bán`,
    totalVndText: '—',
    hasSell: false,
    sellingTotal: 0
  };
}

function createCopyCodeSvg(doc, copied = false) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  if (copied) {
    const p = doc.createElementNS(ns, 'path');
    p.setAttribute('d', 'M3.2 8.5l3 3 6.6-6.8');
    svg.appendChild(p);
  } else {
    const rect = doc.createElementNS(ns, 'rect');
    rect.setAttribute('x', '5.5');
    rect.setAttribute('y', '5.5');
    rect.setAttribute('width', '8');
    rect.setAttribute('height', '8.5');
    rect.setAttribute('rx', '1.5');
    const back = doc.createElementNS(ns, 'path');
    back.setAttribute('d', 'M3.5 10.5H3a1.5 1.5 0 0 1-1.5-1.5V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5');
    svg.append(rect, back);
  }
  return svg;
}

async function copyOrderCodeToClipboard(doc, text) {
  const clean = String(text || '').trim();
  if (!clean) return false;
  const nav = doc?.defaultView?.navigator || globalThis.navigator;
  if (nav?.clipboard && typeof nav.clipboard.writeText === 'function') {
    try {
      await nav.clipboard.writeText(clean);
      return true;
    } catch (_) {
      // Fall through to execCommand fallback
    }
  }
  if (!doc || typeof doc.execCommand !== 'function' || !doc.body) return false;
  const ta = doc.createElement('textarea');
  ta.value = clean;
  ta.setAttribute('readonly', 'readonly');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  ta.style.pointerEvents = 'none';
  ta.style.left = '-9999px';
  doc.body.appendChild(ta);
  try {
    ta.focus();
    ta.select();
    if (typeof ta.setSelectionRange === 'function') {
      ta.setSelectionRange(0, clean.length);
    }
    return Boolean(doc.execCommand('copy'));
  } catch (_) {
    return false;
  } finally {
    if (ta.parentNode) ta.parentNode.removeChild(ta);
  }
}

function buildOrderCodeCopyButton(doc, order, onToast) {
  const cleanCode = String(order?.orderCode || '').trim();
  if (!cleanCode || order?.orderCodePending === true || order?.isPendingOrderCode === true) {
    return null;
  }
  const btn = doc.createElement('button');
  btn.type = 'button';
  btn.className = 'ops-copy-code-btn';
  btn.setAttribute('aria-label', 'Sao chép mã nội bộ');
  btn.setAttribute('title', 'Sao chép mã nội bộ');
  btn.setAttribute('data-copy-order-code', cleanCode);
  btn.appendChild(createCopyCodeSvg(doc, false));
  let resetTimer = null;
  btn.addEventListener('click', async (ev) => {
    ev.stopPropagation();
    ev.preventDefault();
    const ok = await copyOrderCodeToClipboard(doc, cleanCode);
    if (ok) {
      btn.classList.add('is-copied');
      btn.innerHTML = '';
      btn.appendChild(createCopyCodeSvg(doc, true));
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        btn.classList.remove('is-copied');
        btn.innerHTML = '';
        btn.appendChild(createCopyCodeSvg(doc, false));
      }, 1600);
      if (typeof onToast === 'function') onToast('Đã sao chép', 'success');
    } else if (typeof onToast === 'function') {
      onToast('Không thể sao chép mã nội bộ.', 'warn');
    }
  });
  return btn;
}

function formatBranchOfficeLabel(branch, branchCode) {
  const raw = String(branch || branchCode || '').trim();
  if (!raw) return '';
  const f = foldVi(raw).replace(/[^a-z0-9]+/g, ' ').trim();
  if (f === 'hq' || f === 'ho' || f === 'tru so' || f === 'truso' || f === 'head office') return 'Trụ sở';
  if (f === 'online') return 'Online';
  if (f === 'dn' || f === 'vp dn' || f === 'da nang' || f === 'vp da nang' || f === 'danang' || f === 'vpdn') return 'VP Đà Nẵng';
  if (f === 'hn' || f === 'vp hn' || f === 'ha noi' || f === 'vp ha noi' || f === 'hanoi' || f === 'vphn') return 'VP Hà Nội';
  if (f === 'pt' || f === 'vp pt' || f === 'phu tho' || f === 'vp phu tho' || f === 'phutho' || f === 'vppt') return 'VP Phú Thọ';
  if (f === 'hcm' || f === 'vp hcm' || f === 'tp hcm' || f === 'ho chi minh' || f === 'sg') return 'VP TP.HCM';
  if (f === 'pq' || f === 'phu quoc') return 'VP Phú Quốc';
  if (/^vp\b/i.test(raw)) return raw;
  return `VP ${raw}`;
}

function formatSalesAssignee(order) {
  if (!order || typeof order !== 'object') return '—';
  const vp = formatBranchOfficeLabel(order.branch, order.branchCode);
  const staff = String(
    order.salesStaffName
    || order.salesName
    || (order.salesEmail ? String(order.salesEmail).split('@')[0] : '')
  ).trim();
  if (vp && staff) return `${vp} - ${staff}`;
  return staff || vp || 'Chưa phân công';
}

function computeOrderStayWindow(order, items) {
  const active = (Array.isArray(items) ? items : []).filter((it) => it && it.itemStatus !== 'cancelled');
  const activeHotels = active.filter((it) => String(it.serviceType || 'hotel').toLowerCase() === 'hotel');
  const pool = activeHotels.length ? activeHotels : active;

  let firstCheckIn = '';
  let lastCheckOut = '';
  let serviceDate = '';
  for (const it of pool) {
    const ci = String(it.checkIn || '').trim().slice(0, 10);
    const co = String(it.checkOut || '').trim().slice(0, 10);
    const sd = String(it.serviceDate || it.useDate || '').trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(ci) && (!firstCheckIn || ci < firstCheckIn)) {
      firstCheckIn = ci;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(co) && (!lastCheckOut || co > lastCheckOut)) {
      lastCheckOut = co;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(sd) && (!serviceDate || sd < serviceDate)) {
      serviceDate = sd;
    }
  }
  if (!firstCheckIn && /^\d{4}-\d{2}-\d{2}/.test(String(order?.checkIn || ''))) {
    firstCheckIn = String(order.checkIn).slice(0, 10);
  }
  if (!lastCheckOut && /^\d{4}-\d{2}-\d{2}/.test(String(order?.checkOut || ''))) {
    lastCheckOut = String(order.checkOut).slice(0, 10);
  }
  if (!serviceDate && /^\d{4}-\d{2}-\d{2}/.test(String(order?.serviceDate || order?.useDate || ''))) {
    serviceDate = String(order.serviceDate || order.useDate).slice(0, 10);
  }
  let nights = (firstCheckIn && lastCheckOut) ? diffCalendarNights(firstCheckIn, lastCheckOut) : 0;
  if (nights <= 0 && activeHotels.length) {
    nights = activeHotels.reduce((sum, it) => sum + Math.max(0, Number(it.nights) || diffCalendarNights(it.checkIn, it.checkOut) || 0), 0);
  }
  return { firstCheckIn, lastCheckOut, serviceDate, nights };
}

function resolveDisplayOrderName(order, items, suppliers = []) {
  const explicit = String(order?.orderName || '').trim();
  if (explicit) return explicit;
  const active = (Array.isArray(items) ? items : []).filter((it) => it && it.itemStatus !== 'cancelled');
  const pool = active.length ? active : (Array.isArray(items) ? items : []);
  if (!pool.length) {
    return String(order?.primaryServiceName || order?.guestRepName || order?.orderCode || 'Đơn dịch vụ').trim();
  }
  const stay = computeOrderStayWindow(order, pool);
  const durSuffix = stay.nights > 0 ? ` ${stay.nights + 1} ngày ${stay.nights} đêm` : '';
  if (pool.length === 1) {
    const oneName = String(pool[0].supplierName || pool[0].title || order?.primaryServiceName || 'Đơn dịch vụ').trim();
    return oneName;
  }
  const firstItem = pool[0];
  let dest = String(firstItem.destination || firstItem.province || firstItem.location || '').trim();
  if (!dest && Array.isArray(suppliers) && suppliers.length) {
    const supCode = String(firstItem.supplierCode || '').trim().toUpperCase();
    const supNameKey = foldVi(firstItem.supplierName || '');
    const hit = suppliers.find((s) => (
      (supCode && String(s?.supplierCode || s?.code || '').trim().toUpperCase() === supCode)
      || (supNameKey && foldVi(s?.name || s?.supplierName || '') === supNameKey)
    ));
    dest = String(hit?.province || hit?.location || hit?.destination || hit?.city || '').trim();
  }
  if (dest) return `Combo ${dest}${durSuffix}`;
  const fallbackBase = String(firstItem.supplierName || firstItem.title || 'Du lịch').trim();
  return `Combo ${fallbackBase}${durSuffix}`;
}

function getServiceTypeLabel(serviceType) {
  const key = String(serviceType || 'hotel').toLowerCase();
  const found = SERVICE_TYPE_OPTIONS.find((o) => o.value === key);
  return found ? found.label : 'Dịch vụ';
}

function formatBedTypeShort(raw) {
  const b = String(raw || '').trim().toLowerCase();
  if (b === 'twin') return 'Twin';
  if (b === 'double') return 'Double';
  return '';
}

function syncDetailLineBedFields(line) {
  if (!line || typeof line !== 'object') return;
  const configs = Array.isArray(line.bedConfigs) && line.bedConfigs.length > 0
    ? line.bedConfigs
    : normalizeBedConfigsForRoomLine(line);
  line.bedConfigs = configs;
  line.bedType = normalizeDetailBedType(configs[0]?.bedType || line.bedType || 'Double');
  const hasEb = configs.some((c) => c && c.extraBed === true);
  line.extraBed = hasEb;
  line.hasExtraBed = hasEb;
  line.extraBedQty = hasEb
    ? Math.min(20, configs.reduce((acc, c) => acc + (c && c.extraBed ? Math.max(1, Math.floor(Number(c.qty) || 1)) : 0), 0))
    : 0;
}

export function formatSupplierEmailRoomSummary(item = {}) {
  const lines = Array.isArray(item?.roomLines) ? item.roomLines : [];
  if (!lines.length) return String(item?.roomSummary || '').trim();
  return lines.map((rl) => {
    const name = String(rl?.roomName || rl?.label || 'Hạng phòng').trim();
    if (Array.isArray(rl?.bedConfigs) && rl.bedConfigs.length > 0) {
      const summary = formatBedConfigsSummaryVi(rl);
      return summary ? `${name} (${summary})` : name;
    }
    const q = Math.max(1, Number(rl?.qty) || 1);
    const b = formatBedTypeShort(rl?.bedType || rl?.bedPreference || '');
    const hasEb = rl?.hasExtraBed === true || rl?.extraBed === true || Number(rl?.extraBedQty || 0) > 0;
    const parts = [`${q} ${b || 'Double'}${hasEb ? ' (có giường phụ)' : ''}`];
    return `${name} (${parts.join(' + ')})`;
  }).filter(Boolean).join('; ');
}

export function buildSupplierEmailNoteWithBedConfigs(item = {}) {
  const baseNote = String(item?.supplierNote || '').trim();
  const lines = Array.isArray(item?.roomLines) ? item.roomLines : [];
  const detailParts = [];
  for (const rl of lines) {
    if (!rl || !Array.isArray(rl.bedConfigs) || !rl.bedConfigs.length) continue;
    const hasSplitOrExtra = rl.bedConfigs.length > 1 || rl.bedConfigs.some((c) => c && c.extraBed === true);
    if (!hasSplitOrExtra) continue;
    const summary = formatBedConfigsSummaryVi(rl);
    if (!summary) continue;
    const rName = String(rl.roomName || rl.label || '').trim();
    detailParts.push(rName ? `${rName}: ${summary}` : summary);
  }
  if (!detailParts.length) return baseNote;
  const bedNoteLine = `Cấu hình giường: ${detailParts.join('; ')}`;
  if (baseNote.includes(detailParts[0])) return baseNote;
  return baseNote ? `${baseNote}\n${bedNoteLine}` : bedNoteLine;
}

function buildCodeReturnTemplateText(order, item, paymentDeadline = '') {
  const hotelName = String(item?.supplierName || item?.title || 'Dịch vụ').trim();
  const code = String(item?.supplierCodeRef || '').trim();
  const guest = String(order?.guestRepName || '').trim();
  const dateTxt = formatServiceCompactDateLabel(item) || formatDateRangeShort(item?.checkIn, item?.checkOut);
  const rooms = Array.isArray(item?.roomLines) && item.roomLines.length
    ? item.roomLines.map((rl) => {
      if (Array.isArray(rl?.bedConfigs) && rl.bedConfigs.length > 0) {
        const cfgSummary = formatBedConfigsSummaryVi(rl);
        return `${rl?.roomName || rl?.label || 'Hạng phòng'} x${Math.max(1, Number(rl?.qty) || 1)}${cfgSummary ? ` (${cfgSummary})` : ''}`;
      }
      const b = formatBedTypeShort(rl?.bedType || rl?.bedPreference || '');
      return `${rl?.roomName || rl?.label || 'Hạng phòng'} x${Math.max(1, Number(rl?.qty) || 1)}${b ? ` (${b})` : ''}`;
    }).join(', ')
    : String(item?.roomSummary || '').trim();
  const lines = [
    `Times Travel xin gửi mã xác nhận đặt phòng (${order?.orderCode || ''}):`,
    `- Khách sạn / Dịch vụ: ${hotelName}`,
    ...(guest ? [`- Khách đại diện: ${guest}`] : []),
    ...(dateTxt ? [`- Thời gian: ${dateTxt}`] : []),
    ...(rooms ? [`- Hạng phòng: ${rooms}`] : []),
    `- Mã xác nhận (CODE): ${code}`
  ];
  const dl = String(paymentDeadline || '').trim();
  if (dl) {
    lines.push(`- Hạn thanh toán: ${dl}`);
  }
  lines.push('Cảm ơn Quý đối tác/Quý khách đã đồng hành cùng Times Travel!');
  return lines.join('\n');
}

function formatServiceCompactDateLabel(item) {
  const stype = String(item?.serviceType || 'hotel').toLowerCase();
  const ci = String(item?.checkIn || item?.serviceDate || item?.useDate || '').trim().slice(0, 10);
  const co = String(item?.checkOut || '').trim().slice(0, 10);
  if (stype === 'hotel' || stype === 'landtour') {
    if (ci && co && diffCalendarNights(ci, co) > 0) {
      return formatCompactRangeLabel(ci, co, { singleDate: false });
    }
    const nights = Math.max(1, Number(item?.nights) || 1);
    const shortRange = formatDateRangeShort(ci, co);
    return shortRange ? `${shortRange} · ${nights} đêm` : '';
  }
  if (stype === 'flight') {
    const route = String(item?.routeLabel || item?.flightRoute || '').trim();
    const dStr = formatDateDdMm(ci || item?.flightDate || '');
    if (route && dStr) return `${route} · ${dStr}`;
    if (route) return route;
    return dStr || formatDateRangeShort(ci, co);
  }
  if (ci && co && ci !== co && diffCalendarNights(ci, co) > 0) {
    return `${formatDateDdMm(ci)} → ${formatDateDdMm(co)}`;
  }
  return formatDateDdMm(ci) || formatDateRangeShort(ci, co);
}

function parseOptionalSellingPrice(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n);
}

function computeItemSellingTotal(item) {
  if (!item || item.itemStatus === 'cancelled') {
    return { hasSellingData: false, sellingTotal: 0 };
  }
  const stype = String(item.serviceType || 'hotel').toLowerCase();
  const isHotel = stype === 'hotel';
  const defaultNights = Math.max(1, Number(item.nights) || diffCalendarNights(item.checkIn, item.checkOut) || 1);
  const roomLines = Array.isArray(item.roomLines) ? item.roomLines : [];
  const surcharges = Array.isArray(item.surcharges) ? item.surcharges : [];

  let hasSellingData = false;
  let sellingTotal = 0;

  for (const ln of roomLines) {
    const unitSell = parseOptionalSellingPrice(ln.unitSell ?? ln.unitSelling ?? ln.sellingPrice);
    if (unitSell !== null) {
      hasSellingData = true;
      const qty = Math.max(0, Number(ln.qty ?? 1) || 0);
      const lineNights = isHotel ? Math.max(1, Number(ln.nights) || defaultNights) : Math.max(1, Number(ln.nights ?? 1) || 1);
      sellingTotal += Math.round(unitSell * qty * lineNights);
    }
  }
  for (const sc of surcharges) {
    const unitSell = parseOptionalSellingPrice(sc.unitSell ?? sc.unitSelling ?? sc.sellingPrice);
    if (unitSell !== null) {
      hasSellingData = true;
      const qty = Math.max(0, Number(sc.qty ?? 1) || 0);
      const scNights = Math.max(1, Number(sc.nights ?? 1) || 1);
      sellingTotal += Math.round(unitSell * qty * scNights);
    }
  }
  if (!hasSellingData) {
    const itemSell = parseOptionalSellingPrice(
      item.sellingAmount ?? item.sellAmount ?? item.unitSell ?? item.unitSelling ?? item.sellingPrice
    );
    if (itemSell !== null) {
      hasSellingData = true;
      sellingTotal += itemSell;
    }
  }
  return { hasSellingData, sellingTotal };
}

function computeOrderDetailSellingTotal(allItems) {
  let hasSellingData = false;
  let sellingTotal = 0;
  for (const it of (Array.isArray(allItems) ? allItems : [])) {
    if (!it || it.itemStatus === 'cancelled') continue;
    const res = computeItemSellingTotal(it);
    if (res.hasSellingData) {
      hasSellingData = true;
      sellingTotal += res.sellingTotal;
    }
  }
  return { hasSellingData, sellingTotal };
}

function mergeTransparentAdjustmentNote(existingNote, adjNote) {
  const cur = String(existingNote || '').trim();
  const next = String(adjNote || '').trim();
  if (!next) return cur;
  if (!cur) return next;
  if (cur.includes(next)) return cur;
  return `${cur}\n[Điều chỉnh Tổng phải thu] ${next}`.slice(0, 1200);
}

function cloneItemSnapshot(item) {
  try {
    return JSON.parse(JSON.stringify(item));
  } catch (_) {
    return { ...item };
  }
}

function ensureOrderDetailV688Styles(doc) {
  if (!doc || !doc.head) return;
  if (doc.getElementById('ops-order-detail-v688-style')) return;
  const st = doc.createElement('style');
  st.id = 'ops-order-detail-v688-style';
  st.textContent = `
    .ops-od-shell-card {
      background: var(--ops-card, #FFFFFF);
      border: 1px solid #EAE2E5;
      border-radius: 16px;
      box-shadow: 0 2px 10px rgba(17, 24, 39, 0.04);
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 18px;
      margin-bottom: 16px;
    }
    .ops-od-identity-row {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .ops-od-code-eyebrow,
    .ops-od-code-heading {
      font-size: 22px;
      font-weight: 800;
      letter-spacing: 0.02em;
      color: var(--ops-brand, #7A1638);
      text-transform: uppercase;
      line-height: 1.25;
      margin: 0;
    }
    .ops-od-code-meta {
      margin-top: 4px;
      font-size: 13px;
      font-weight: 600;
      color: #4B5563;
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }
    .ops-od-svc-eyebrow {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.04em;
      color: #065F46;
      text-transform: uppercase;
      background: #ECFDF5;
      border: 1px solid #A7F3D0;
      border-radius: 6px;
      padding: 2px 7px;
    }
    .tt-m02-cust-picker-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px 14px;
    }
    .tt-m02-field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
      position: relative;
    }
    .tt-m02-lbl {
      font-size: 12px;
      font-weight: 600;
      color: var(--ops-muted, #6B7280);
    }
    .tt-m02-chip {
      font-size: 11.5px;
      font-weight: 700;
      color: #065F46;
      min-height: 16px;
    }
    .tt-m02-combo-wrap {
      position: relative;
    }
    .tt-m02-combo-dd {
      position: absolute;
      left: 0;
      right: 0;
      top: 100%;
      z-index: 60;
      margin-top: 4px;
      background: #FFFFFF;
      border: 1px solid #D1D5DB;
      border-radius: 10px;
      box-shadow: 0 10px 24px rgba(15, 23, 42, 0.14);
      max-height: 240px;
      overflow-y: auto;
      padding: 4px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .tt-m02-combo-dd[hidden] { display: none; }
    .tt-m02-combo-item {
      width: 100%;
      text-align: left;
      border: 0;
      background: transparent;
      border-radius: 7px;
      padding: 7px 9px;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .tt-m02-combo-item:hover,
    .tt-m02-combo-item.is-selected {
      background: #ECFDF5;
    }
    .tt-m02-combo-title {
      font-size: 13px;
      font-weight: 700;
      color: #111827;
    }
    .tt-m02-combo-meta {
      font-size: 11.5px;
      color: #6B7280;
    }
    .tt-m02-combo-empty {
      padding: 8px 10px;
      font-size: 12.5px;
      color: #6B7280;
    }
    @media (max-width: 767px) {
      .ops-od-code-eyebrow,
      .ops-od-code-heading {
        font-size: 20px;
      }
      .tt-m02-cust-picker-grid {
        grid-template-columns: 1fr;
      }
    }
    .ops-od-order-name {
      font-size: 24px;
      font-weight: 800;
      line-height: 1.25;
      color: var(--ops-ink, #111827);
      margin: 0;
      word-break: break-word;
    }
    .ops-od-block-title {
      font-size: 16px;
      font-weight: 800;
      color: var(--ops-ink, #111827);
      margin: 0 0 10px;
    }
    .ops-od-info-box {
      background: #FAF8F9;
      border: 1px solid #EDE6E9;
      border-radius: 12px;
      padding: 14px 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .ops-od-info-row {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px 16px;
    }
    .ops-od-info-row + .ops-od-info-row {
      padding-top: 12px;
      border-top: 1px solid #EFE9EC;
    }
    .ops-od-info-cell {
      display: flex;
      flex-direction: column;
      gap: 3px;
      min-width: 0;
    }
    .ops-od-info-lbl {
      font-size: 12px;
      font-weight: 600;
      color: var(--ops-muted, #6B7280);
    }
    .ops-od-info-val {
      font-size: 14px;
      font-weight: 700;
      color: var(--ops-ink, #111827);
      word-break: break-word;
      font-variant-numeric: tabular-nums;
    }
    .ops-od-note-strip {
      padding-top: 10px;
      border-top: 1px dashed #E5DCE0;
      font-size: 12.5px;
      color: #4B5563;
      line-height: 1.45;
    }
    .ops-od-offer-strip {
      padding-top: 10px;
      border-top: 1px dashed #E5DCE0;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .ops-od-offer-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      font-size: 13px;
      color: #1F2937;
    }
    .ops-od-offer-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 700;
      background: #ECFDF5;
      border: 1px solid #A7F3D0;
      color: #065F46;
    }
    .ops-od-offer-pill.is-muted {
      background: #F3F4F6;
      border-color: #E5E7EB;
      color: #4B5563;
      font-weight: 600;
    }
    .ops-od-offer-pill.is-pending-refund {
      background: #FEF3C7;
      border-color: #F59E0B;
      color: #92400E;
    }
    .ops-od-offer-help-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 22px;
      height: 22px;
      border-radius: 999px;
      border: 1px solid #94A3B8;
      background: #FFFFFF;
      color: #1E293B;
      font-size: 12px;
      font-weight: 800;
      cursor: pointer;
      padding: 0;
      line-height: 1;
    }
    .ops-od-offer-help-pop {
      padding: 9px 12px;
      border-radius: 10px;
      border: 1px solid #CBD5E1;
      background: #FFFDF9;
      color: #334155;
      font-size: 12.5px;
      line-height: 1.5;
      max-width: 560px;
    }
    .ops-od-offer-help-pop[hidden] { display: none; }
    .ops-od-offer-rules-link {
      border: 0;
      background: transparent;
      padding: 0;
      margin-top: 5px;
      color: var(--ops-brand, #7A1638);
      font: inherit;
      font-size: 12px;
      font-weight: 700;
      text-decoration: underline;
      cursor: pointer;
      display: inline-block;
    }
    .ops-od-kpi-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
    }
    .ops-od-kpi-grid.is-single {
      grid-template-columns: minmax(0, 1fr);
    }
    .ops-od-kpi-card {
      background: #FFFFFF;
      border: 1px solid #EAE2E5;
      border-radius: 12px;
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
    }
    .ops-od-kpi-card.is-profit {
      background: var(--ops-green-bg, #ECFDF5);
      border-color: var(--ops-green-border, #A7F3D0);
    }
    .ops-od-kpi-card.is-warning {
      background: #FFFBF7;
      border-color: #F3DFCA;
    }
    .ops-od-kpi-card.is-loss {
      background: var(--ops-red-bg, #FEF2F2);
      border-color: var(--ops-red-border, #FECACA);
    }
    .ops-od-kpi-val {
      font-size: 18px;
      font-weight: 800;
      color: var(--ops-brand, #7A1638);
      font-variant-numeric: tabular-nums;
      word-break: break-word;
    }
    .ops-od-kpi-card.is-profit .ops-od-kpi-val {
      color: var(--ops-green-ink, #065F46);
    }
    .ops-od-kpi-card.is-loss .ops-od-kpi-val {
      color: var(--ops-red-ink, #991B1B);
    }
    .ops-od-kpi-sub {
      font-size: 11.5px;
      color: var(--ops-muted, #6B7280);
      font-variant-numeric: tabular-nums;
    }
    .ops-od-svc-head-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 10px;
    }
    .ops-od-svc-head-left {
      display: flex;
      align-items: baseline;
      flex-wrap: wrap;
      gap: 6px 12px;
    }
    .ops-od-svc-head-right {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }
    .ops-od-svc-summary-txt {
      font-size: 13px;
      font-weight: 600;
      color: var(--ops-muted, #6B7280);
    }
    .ops-od-svc-cols {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 150px 124px 124px 104px;
      gap: 10px;
      padding: 0 14px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.04em;
      color: var(--ops-muted, #6B7280);
      text-transform: uppercase;
    }
    .ops-od-svc-cols.is-no-net {
      grid-template-columns: minmax(0, 1fr) 150px 104px;
    }
    .ops-od-col-right {
      text-align: right;
    }
    .ops-od-svc-card {
      background: #FFFFFF;
      border: 1px solid #EAE2E5;
      border-radius: 12px;
      display: flex;
      flex-direction: column;
      overflow: visible;
    }
    .ops-od-svc-card.is-cancelled {
      opacity: 0.78;
      border-color: var(--ops-red-border, #FECACA);
      background: #FFFDFD;
    }
    .ops-od-svc-card.is-editing {
      border-color: var(--ops-brand, #7A1638);
      box-shadow: 0 4px 18px rgba(122, 22, 56, 0.08);
    }
    .ops-od-svc-bar {
      background: #FAF7F8;
      border-bottom: 1px solid #EFE8EB;
      border-radius: 11px 11px 0 0;
      padding: 10px 14px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
    }
    .ops-od-svc-bar-left {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px 12px;
      min-width: 0;
      flex: 1;
    }
    .ops-od-svc-title {
      font-size: 15px;
      font-weight: 800;
      color: var(--ops-ink, #111827);
      word-break: break-word;
    }
    .ops-od-svc-date {
      font-size: 13px;
      font-weight: 600;
      color: var(--ops-muted, #6B7280);
      font-variant-numeric: tabular-nums;
    }
    .ops-od-code-pill {
      display: inline-flex;
      align-items: center;
      padding: 3px 9px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 700;
      white-space: nowrap;
    }
    .ops-od-code-pill.is-waiting {
      background: #FEF3C7;
      color: #92400E;
    }
    .ops-od-code-pill.is-set {
      background: #DCFCE7;
      color: #166534;
    }
    .ops-od-svc-bar-right {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
    .ops-od-svc-net-total {
      font-size: 13.5px;
      font-weight: 800;
      color: var(--ops-brand, #7A1638);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      margin-right: 4px;
    }
    .ops-od-svc-net-total.is-complete {
      color: var(--ops-brand, #7A1638);
    }
    .ops-od-compact-rows {
      display: flex;
      flex-direction: column;
      padding: 4px 14px 8px;
    }
    .ops-od-compact-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 150px 124px 124px 104px;
      gap: 10px;
      align-items: center;
      padding: 7px 0;
      font-size: 13.5px;
      color: var(--ops-ink, #111827);
    }
    .ops-od-compact-row.is-no-net {
      grid-template-columns: minmax(0, 1fr) 150px 104px;
    }
    .ops-od-compact-row + .ops-od-compact-row {
      border-top: 1px solid #F3EEF0;
    }
    .ops-od-compact-name {
      min-width: 0;
      word-break: break-word;
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
    }
    .ops-od-compact-num {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      color: #4B5563;
    }
    .ops-od-compact-total {
      text-align: right;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      font-weight: 800;
      color: var(--ops-ink, #111827);
    }
    .ops-od-compact-missing {
      color: #B45309;
      font-weight: 700;
    }
    .ops-od-svc-editor-body {
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      background: #FFFFFF;
      border-radius: 0 0 11px 11px;
    }
    .ops-od-svc-banners {
      padding: 10px 14px 0;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .ops-od-svc-footer-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      padding-top: 4px;
    }
    .ops-od-vat-link {
      border: 0;
      background: transparent;
      color: var(--ops-brand, #7A1638);
      font-size: 13.5px;
      font-weight: 800;
      padding: 2px 0;
      cursor: pointer;
    }
    .ops-od-vat-link:hover {
      text-decoration: underline;
    }
    .ops-od-net-perm-hint {
      font-size: 12px;
      color: var(--ops-muted, #6B7280);
    }
    .ops-od-vtab-bar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }
    .ops-od-vtab {
      border: 1px solid #E5D7DC;
      background: #FFFFFF;
      color: var(--ops-brand, #7A1638);
      font-size: 12.5px;
      font-weight: 700;
      padding: 6px 12px;
      border-radius: 8px;
      cursor: pointer;
    }
    .ops-od-vtab.is-active {
      background: var(--ops-brand, #7A1638);
      border-color: var(--ops-brand, #7A1638);
      color: #FFFFFF;
    }
    .ops-od-diff-summary {
      background: #FAF8F9;
      border: 1px solid #EAE2E5;
      border-radius: 10px;
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      font-size: 13.5px;
    }
    .ops-od-diff-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      font-variant-numeric: tabular-nums;
    }
    .ops-od-choice-card {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 11px 12px;
      border: 1.5px solid #E5E7EB;
      border-radius: 10px;
      cursor: pointer;
      background: #FFFFFF;
    }
    .ops-od-choice-card.is-selected {
      border-color: var(--ops-brand, #7A1638);
      background: #FDF7F9;
    }
    .ops-od-choice-title {
      font-size: 13.5px;
      font-weight: 800;
      color: var(--ops-ink, #111827);
      display: block;
      margin-bottom: 2px;
    }
    .ops-od-choice-desc {
      font-size: 12.5px;
      color: #4B5563;
      line-height: 1.4;
      display: block;
    }
    .ops-od-inline-drp-box {
      background: #FAF8F9;
      border: 1px solid #EDE6E9;
      border-radius: 10px;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .ops-od-line-sell-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      margin-top: 2px;
    }
    @media (max-width: 767px) {
      .ops-od-shell-card {
        padding: 14px;
        gap: 14px;
      }
      .ops-od-order-name {
        font-size: 19px;
      }
      .ops-od-info-row {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      .ops-od-kpi-grid {
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
      }
      .ops-od-kpi-val {
        font-size: 14.5px;
      }
      .ops-od-svc-cols {
        display: none;
      }
      .ops-od-compact-row,
      .ops-od-compact-row.is-no-net {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: baseline;
        gap: 4px 10px;
      }
      .ops-od-compact-name {
        flex: 1 1 100%;
        font-weight: 600;
      }
      .ops-od-compact-spacer {
        display: none;
      }
    }
    .ops-od-m01-layout {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 14px;
      align-items: start;
    }
    .ops-od-m01-layout.is-mobile {
      grid-template-columns: 1fr;
      padding-bottom: 8px;
    }
    .ops-od-m01-main-col,
    .ops-od-m01-side-col {
      display: flex;
      flex-direction: column;
      gap: 14px;
      min-width: 0;
    }
    .ops-od-m01-fin-card {
      background: #FFFFFF;
      border: 1px solid #E5E7EB;
      border-radius: 12px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .ops-od-m01-fin-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding-bottom: 8px;
      border-bottom: 1px solid #F1F5F9;
    }
    .ops-od-m01-fin-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 13.5px;
      padding: 3px 0;
    }
    .ops-od-m01-fin-val {
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      color: #111827;
    }
    .ops-od-m01-fin-val.is-wait {
      color: #6B7280;
    }
    .ops-od-m01-fin-val.is-brand {
      color: #065F46;
      font-weight: 800;
    }
    .ops-od-m01-rem-highlight {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      background: #ECFDF5;
      border-radius: 10px;
      padding: 10px 12px;
      margin: 4px 0;
    }
    .ops-od-m01-divider {
      height: 1px;
      background: #E5E7EB;
      margin: 4px 0;
    }
    .ops-od-m01-vat-form,
    .ops-od-m01-pay-panel {
      background: #F9FAFB;
      border: 1px solid #E5E7EB;
      border-radius: 9px;
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .ops-od-m01-note-card {
      background: #FFFFFF;
      border: 1px solid #E5E7EB;
      border-radius: 12px;
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .ops-od-m01-note-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .ops-od-m01-sticky-bar {
      position: sticky;
      bottom: -24px;
      z-index: 120;
      margin: 16px -14px -24px;
      padding: 10px 14px;
      background: #FFFFFF;
      border-top: 1px solid #E5E7EB;
      box-shadow: 0 -4px 16px rgba(15, 23, 42, 0.08);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    @media (min-width: 768px) {
      .ops-od-m01-sticky-bar {
        bottom: -36px;
        margin: 18px -24px -36px;
        padding: 12px 24px;
      }
    }
    .ops-od-m01-add-svc-dashed {
      width: 100%;
      border: 1px solid #154033;
      background: #154033;
      color: #FFFFFF;
      border-radius: 10px;
      padding: 10px 18px;
      font-size: 13.5px;
      font-weight: 700;
      cursor: pointer;
    }
    @media (max-width: 767px) {
      .ops-od-m01-layout {
        grid-template-columns: 1fr;
        padding-bottom: 8px;
      }
    }
    /* v6.11.62 — Thẻ 35 Đợt 4: M35.17 Desktop/Mobile Order Edit + Modal + Tạo khách mới + M35.08 Schedule + M35.09 VAT */
    :where(#tt-ops-root) .ops-req-star {
      color: #C81E4E;
      font-weight: 700;
      margin-left: 2px;
    }
    :where(#tt-ops-root) .ops-od-v62-cust-head-right {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      margin-left: auto;
    }
    :where(#tt-ops-root) .ops-od-v62-create-cust-link {
      border: 0;
      background: transparent;
      color: #9B1D3D;
      font-size: 13px;
      font-weight: 700;
      padding: 2px 4px;
      cursor: pointer;
      white-space: nowrap;
    }
    :where(#tt-ops-root) .ops-od-v62-create-cust-link:hover {
      text-decoration: underline;
    }
    :where(#tt-ops-root) .ops-od-v62-cust-grid.is-desktop {
      display: grid;
      grid-template-columns: minmax(104px, 0.78fr) minmax(240px, 2fr) minmax(150px, 1.18fr) minmax(112px, 0.84fr) minmax(145px, 1.05fr);
      gap: 6px 10px;
      align-items: start;
    }
    :where(#tt-ops-root) .ops-od-v62-cust-grid.is-desktop.is-has-assignee {
      grid-template-columns: minmax(98px, 0.72fr) minmax(230px, 1.95fr) minmax(135px, 1.1fr) minmax(105px, 0.78fr) minmax(135px, 0.95fr) minmax(200px, 1.3fr);
    }
    :where(#tt-ops-root) .ops-od-v62-cust-grid.is-mobile {
      display: grid;
      grid-template-columns: repeat(12, minmax(0, 1fr));
      gap: 8px 10px;
      align-items: start;
    }
    :where(#tt-ops-root) .ops-od-v62-cust-grid.is-mobile .ops-od-v62-cell-type { grid-column: span 5; }
    :where(#tt-ops-root) .ops-od-v62-cust-grid.is-mobile .ops-od-v62-cell-customer { grid-column: span 7; }
    :where(#tt-ops-root) .ops-od-v62-cust-grid.is-mobile .ops-od-v62-cell-guest { grid-column: 1 / -1; }
    :where(#tt-ops-root) .ops-od-v62-cust-grid.is-mobile .ops-od-v62-cell-phone { grid-column: span 6; }
    :where(#tt-ops-root) .ops-od-v62-cust-grid.is-mobile .ops-od-v62-cell-source { grid-column: span 6; }
    :where(#tt-ops-root) .ops-od-v62-cust-grid.is-mobile .ops-od-v62-cell-assignee { grid-column: 1 / -1; }
    :where(#tt-ops-root) .ops-od-v62-cust-picker-cell {
      min-width: 0;
    }
    :where(#tt-ops-root) .ops-od-v62-cust-picker-cell .tt-m02-chip {
      display: none;
    }
    :where(#tt-ops-root) .ops-od-v62-source-select {
      background: #E6F4EC;
      border-color: #8EBCA7;
      color: #134E3A;
      font-weight: 700;
    }
    :where(#tt-ops-root) .ops-od-v62-source-select.is-empty {
      background: #FFFFFF;
      border-color: #D1D5DB;
      color: #6B7280;
      font-weight: 500;
    }
    :where(#tt-ops-root) .ops-od-v62-source-hint {
      font-size: 12px;
      font-weight: 600;
      color: #B45309;
      margin-top: 2px;
    }
    :where(#tt-ops-root) .ops-od-v62-qr-forest-btn {
      background: #134E3A;
      border-color: #134E3A;
      color: #FFFFFF;
      font-weight: 700;
    }
    :where(#tt-ops-root) .ops-od-v62-qr-forest-btn:hover:not(:disabled) {
      background: #0F3E2E;
      border-color: #0F3E2E;
      color: #FFFFFF;
    }
    :where(#tt-ops-root) .ops-od-v62-mob-rem-sum {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 14px;
      list-style: none;
      cursor: pointer;
    }
    :where(#tt-ops-root) .ops-od-v62-mob-rem-sum::-webkit-details-marker { display: none; }
    :where(#tt-ops-root) .ops-od-v62-mob-rem-left {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }
    :where(#tt-ops-root) .ops-od-v62-mob-rem-right {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
    :where(#tt-ops-root) .ops-od-v62-create-cust-modal {
      max-width: 560px;
      width: 100%;
    }
    :where(#tt-ops-root) .ops-od-v62-cc-grid {
      display: grid;
      grid-template-columns: repeat(12, minmax(0, 1fr));
      gap: 10px 12px;
    }
    :where(#tt-ops-root) .ops-od-v62-cc-type { grid-column: span 5; }
    :where(#tt-ops-root) .ops-od-v62-cc-name { grid-column: span 7; }
    :where(#tt-ops-root) .ops-od-v62-cc-phone { grid-column: span 6; }
    :where(#tt-ops-root) .ops-od-v62-cc-source { grid-column: span 6; }
    :where(#tt-ops-root) .ops-od-v62-cc-email { grid-column: span 6; }
    :where(#tt-ops-root) .ops-od-v62-cc-dob { grid-column: span 6; }
    @media (max-width: 767px) {
      :where(#tt-ops-root) .ops-od-v62-cc-type { grid-column: 1 / -1; }
      :where(#tt-ops-root) .ops-od-v62-cc-name { grid-column: 1 / -1; }
      :where(#tt-ops-root) .ops-od-v62-cc-phone { grid-column: span 6; }
      :where(#tt-ops-root) .ops-od-v62-cc-source { grid-column: span 6; }
      :where(#tt-ops-root) .ops-od-v62-cc-email { grid-column: span 6; }
      :where(#tt-ops-root) .ops-od-v62-cc-dob { grid-column: span 6; }
    }
    :where(#tt-ops-root) .ops-od-v62-cc-submit-btn {
      background: #1B4D3E;
      border-color: #1B4D3E;
      color: #FFFFFF;
      font-weight: 700;
    }
    :where(#tt-ops-root) .ops-pay-sched-col-head {
      display: grid;
      grid-template-columns: minmax(76px, 0.72fr) minmax(132px, 1.15fr) minmax(126px, 1.1fr) minmax(140px, 1.45fr) 34px;
      gap: 8px;
      padding: 6px 8px;
      background: #EEF4F1;
      border-radius: 8px;
      font-size: 12px;
      font-weight: 700;
      color: #134E3A;
    }
    :where(#tt-ops-root) .ops-pay-sched-grid-row {
      display: grid;
      grid-template-columns: minmax(76px, 0.72fr) minmax(132px, 1.15fr) minmax(126px, 1.1fr) minmax(140px, 1.45fr) 34px;
      gap: 8px;
      align-items: center;
    }
    :where(#tt-ops-root) .ops-pay-sched-grid-row .ops-pay-sched-line1,
    :where(#tt-ops-root) .ops-pay-sched-grid-row .ops-pay-sched-line2 {
      display: contents;
    }
    @media (max-width: 767px) {
      :where(#tt-ops-root) .ops-pay-sched-col-head { display: none; }
      :where(#tt-ops-root) .ops-pay-sched-grid-row {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 8px;
        border: 1px solid #E5E7EB;
        border-radius: 10px;
      }
      :where(#tt-ops-root) .ops-pay-sched-grid-row .ops-pay-sched-line1 {
        display: grid;
        grid-template-columns: minmax(68px, 0.7fr) minmax(110px, 1fr) minmax(105px, 1fr);
        gap: 6px;
      }
      :where(#tt-ops-root) .ops-pay-sched-grid-row .ops-pay-sched-line2 {
        display: grid;
        grid-template-columns: minmax(0, 1fr) 34px;
        gap: 6px;
      }
    }
    :where(#tt-ops-root) .ops-pay-sched-summary-bar {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
      padding: 10px 12px;
      border-radius: 10px;
      background: #F4F8F6;
      border: 1px solid #D2E3DA;
    }
    :where(#tt-ops-root) .ops-pay-sched-summary-bar.is-over-limit {
      background: #FEF2F2;
      border-color: #FCA5A5;
    }
    :where(#tt-ops-root) .ops-pay-sched-sum-cell {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    :where(#tt-ops-root) .ops-pay-sched-sum-lbl {
      font-size: 11.5px;
      color: #4B5563;
      font-weight: 600;
    }
    :where(#tt-ops-root) .ops-pay-sched-sum-val {
      font-size: 14px;
      font-weight: 800;
      color: #134E3A;
    }
    :where(#tt-ops-root) .ops-pay-sched-summary-bar.is-over-limit .ops-pay-sched-sum-val.is-danger {
      color: #B91C1C;
    }
    :where(#tt-ops-root) .ops-vat-buyer-type-field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-bottom: 4px;
    }
    :where(#tt-ops-root) .ops-vat-buyer-type-group {
      display: inline-flex;
      gap: 6px;
      flex-wrap: wrap;
    }
    :where(#tt-ops-root) .ops-vat-buyer-type-btn {
      border: 1px solid #D1D5DB;
      background: #FFFFFF;
      color: #374151;
      border-radius: 8px;
      padding: 6px 12px;
      font-size: 12.5px;
      font-weight: 700;
      cursor: pointer;
    }
    :where(#tt-ops-root) .ops-vat-buyer-type-btn.is-active {
      background: #134E3A;
      border-color: #134E3A;
      color: #FFFFFF;
    }
    :where(#tt-ops-root) .ops-vat-mst-row {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    :where(#tt-ops-root) .ops-vat-mst-row .ops-input {
      flex: 1;
      min-width: 0;
    }
    :where(#tt-ops-root) .ops-vat-mst-feedback {
      font-size: 12px;
      font-weight: 600;
      padding: 6px 8px;
      border-radius: 8px;
      margin-top: 4px;
    }
    :where(#tt-ops-root) .ops-vat-mst-feedback.is-found {
      background: #ECFDF5;
      color: #065F46;
      border: 1px solid #A7F3D0;
    }
    :where(#tt-ops-root) .ops-vat-mst-feedback.is-warn {
      background: #FFFBEB;
      color: #92400E;
      border: 1px solid #FDE68A;
    }
    :where(#tt-ops-root) .ops-vat-mst-feedback.is-error {
      background: #FEF2F2;
      color: #B91C1C;
      border: 1px solid #FECACA;
    }
  `;
  doc.head.appendChild(st);
}

export function renderOpsOrderDetailView(hostEl, ctx, params = {}) {
  const doc = ctx.doc || hostEl.ownerDocument || document;
  if (hostEl && hostEl.classList) hostEl.classList.add('is-wide-detail');
  hostEl.innerHTML = '';

  const orderCode = String(params.orderCode || '').trim();
  let destroyed = false;
  let order = null;
  let items = [];
  let uncAlerts = [];
  const dirtyItemIds = new Set();
  const dismissedAiIds = new Set();
  const openUncItemIds = new Set();
  const openCodeEditorIds = new Set();
  const openSurchargePickerIds = new Set();
  const closedEmailFieldsItemIds = new Set();
  let customerMoreDetailsOpen = false;
  let finDetailsExpanded = false;
  let stickySaveStatusEl = null;
  let stickySaveDotEl = null;
  let stickySaveTextEl = null;
  let stickySaveIsMobile = false;
  let activeVoucherTab = '';
  let userSelectedVoucherTab = false;
  const selectedSurchargeByItem = new Map();
  const activeObjectUrls = [];
  let activeModalEl = null;
  let openCardMenuEl = null;
  let openCardMenuCardEl = null;
  let openCardMenuHeadEl = null;
  let openCardMenuWrapEl = null;
  let modalDrp = null;
  let modalSupPicker = null;
  let editingReceivable = false;
  let cachedSuppliers = Array.isArray(ctx?.state?.suppliersCache) ? ctx.state.suppliersCache : [];
  const hotelRoomOptionsByKey = new Map();
  const pendingRoomFetchKeys = new Set();
  let commentsOpen = Boolean(params.openComments || params.commentId || params.comment);
  let highlightCommentId = String(params.commentId || params.comment || '').trim();
  let commentsList = [];
  let commentsUnreadCount = 0;
  let commentsLoading = false;
  let commentsLoaded = false;
  let commentsError = '';
  let commentSubmitError = '';
  let commentDraftText = '';
  let serverCanManageEditReq = false;
  let commentsSlotRef = null;
  let commentBadgeRef = null;
  let linkedVouchers = [];
  let linkedVouchersLoading = false;
  let linkedVouchersLoaded = false;
  let linkedVouchersSlotRef = null;
  let paymentSchedules = [];
  let creditOffsetProposals = [];
  let rbacBannerSlotRef = null;
  let lockActionBusy = false;
  let customerInlineDirty = false;
  let liveSellEdited = false;
  let customerInlineDraft = initCustomerDraftFromOrderM02({});
  let customerInlineDraftOrderCode = '';
  let activeCustomerPickerHandle = null;
  let accountingNoteDraft = '';
  let accountingNoteDirty = false;
  let accountingNoteTextareaRef = null;
  let inlineVatOpen = false;
  let inlineQrOpen = false;
  let activeInlineQrCtrl = null;
  function destroyActiveInlineQr() {
    if (activeInlineQrCtrl) {
      try { activeInlineQrCtrl.destroy(); } catch (_) {}
      activeInlineQrCtrl = null;
    }
  }
  let inlineVatLoaded = false;
  let inlineVatBusy = false;
  const inlineVatState = {
    requestId: '',
    status: '',
    lockVersion: 0,
    buyerType: VAT_BUYER_TYPES.BUSINESS,
    taxCode: '',
    companyName: '',
    companyAddress: '',
    buyerEmail: '',
    requestedAmount: '',
    requestedAmountDirty: false,
    note: '',
    invoiceNumber: '',
    mstLookupBusy: false,
    mstLookupState: '',
    mstLookupMessage: '',
    lastLookedUpMst: '',
    verifiedGdt: false
  };
  let inlineVatInputsRef = [];
  let supplierPayPanelOpen = false;
  const proposeDueDraft = { dueDate: '', note: '' };
  let conflictBannerState = null; // { code, message, scope: 'order' | 'vat' }
  let conflictSlotRef = null;
  let m01FinRefs = null;
  const vndControllers = [];
  const modalVndControllers = [];
  const inlineDrps = [];

  function destroyVndControllers(list) {
    while (list.length) {
      try { list.pop()?.destroy?.(); } catch (_) {}
    }
  }

  function destroyInlineDrps() {
    while (inlineDrps.length) {
      try { inlineDrps.pop()?.destroy?.(); } catch (_) {}
    }
  }

  const win = doc.defaultView || (typeof globalThis.window !== 'undefined' ? globalThis.window : null);
  const checkIsMobile = () => {
    const w = Number(win?.innerWidth || 0);
    return w > 0 && w <= 767;
  };
  let isMobileLayout = checkIsMobile();

  let openOrderMoreMenuEl = null;

  function closeOrderMoreMenu() {
    if (openOrderMoreMenuEl && openOrderMoreMenuEl.parentNode) {
      openOrderMoreMenuEl.parentNode.removeChild(openOrderMoreMenuEl);
    }
    openOrderMoreMenuEl = null;
  }

  function closeCardMenu() {
    if (openCardMenuEl && openCardMenuEl.parentNode) {
      openCardMenuEl.parentNode.removeChild(openCardMenuEl);
    }
    if (openCardMenuCardEl) openCardMenuCardEl.classList.remove('is-menu-open');
    if (openCardMenuHeadEl) openCardMenuHeadEl.classList.remove('is-menu-open');
    if (openCardMenuWrapEl) openCardMenuWrapEl.classList.remove('is-menu-open');
    openCardMenuEl = null;
    openCardMenuCardEl = null;
    openCardMenuHeadEl = null;
    openCardMenuWrapEl = null;
    closeOrderMoreMenu();
  }

  const onDocClickCloseMenu = (ev) => {
    if (openCardMenuEl && !openCardMenuEl.contains(ev.target)) {
      closeCardMenu();
    } else if (openOrderMoreMenuEl && !openOrderMoreMenuEl.contains(ev.target)) {
      closeOrderMoreMenu();
    }
  };
  doc.addEventListener('click', onDocClickCloseMenu);

  const onDocKeydownCloseMenu = (ev) => {
    if (ev && ev.key === 'Escape' && (openCardMenuEl || openOrderMoreMenuEl)) {
      closeCardMenu();
    }
  };
  doc.addEventListener('keydown', onDocKeydownCloseMenu);

  const onViewportResize = () => {
    if (destroyed) return;
    const nextMobile = checkIsMobile();
    if (nextMobile !== isMobileLayout) {
      isMobileLayout = nextMobile;
      if (order) renderAll();
    }
  };
  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener('resize', onViewportResize);
  }

  function getCatalogHotels() {
    if (Array.isArray(ctx?.state?.catalogHotels) && ctx.state.catalogHotels.length) {
      return ctx.state.catalogHotels;
    }
    if (Array.isArray(globalThis?.window?.CATALOG?.hotels) && globalThis.window.CATALOG.hotels.length) {
      return globalThis.window.CATALOG.hotels;
    }
    if (Array.isArray(globalThis?.__ttPortalCatalogHotels) && globalThis.__ttPortalCatalogHotels.length) {
      return globalThis.__ttPortalCatalogHotels;
    }
    if (Array.isArray(ctx?.catalogHotels) && ctx.catalogHotels.length) {
      return ctx.catalogHotels;
    }
    return [];
  }

  function findSupplierForItem(item) {
    if (!item || !cachedSuppliers.length) {
      return {
        supplierCode: item?.supplierCode || '',
        facilityId: item?.facilityId || item?.hotelId || '',
        supplierName: item?.supplierName || '',
        name: item?.supplierName || ''
      };
    }
    const code = String(item.supplierCode || '').trim().toUpperCase();
    const nameKey = foldVi(item.supplierName || '');
    const hit = cachedSuppliers.find((s) => (
      (code && String(s?.supplierCode || '').trim().toUpperCase() === code)
      || (nameKey && foldVi(s?.name || s?.supplierName || '') === nameKey)
    ));
    return hit || {
      supplierCode: item.supplierCode || '',
      facilityId: item.facilityId || item.hotelId || '',
      supplierName: item.supplierName || '',
      name: item.supplierName || ''
    };
  }

  const hotelRoomErrorByKey = new Map();
  const busyCodeReturnItemIds = new Set();

  // ---- Muc #2: Kiểm tra phản hồi NCC (helpers) ----
  let replyCheckBusy = false;
  const replyCheckResultByItem = new Map();
  const busyDeductItemIds = new Set();
  const fundChoiceByItem = new Map();

  const REPLY_STATUS_META = Object.freeze({
    confirmed_with_code: { label: 'Đã xác nhận kèm CODE', bg: '#DCFCE7', fg: '#166534' },
    code_needs_review: { label: 'Cần kiểm tra CODE', bg: '#FEF3C7', fg: '#92400E' },
    waiting_reply: { label: 'Đang chờ NCC phản hồi', bg: '#E0F2FE', fg: '#075985' },
    manual_code_kept: { label: 'Giữ mã nhập tay', bg: '#EDE9FE', fg: '#5B21B6' },
    sync_error: { label: 'Lỗi kiểm tra', bg: '#FEE2E2', fg: '#991B1B' }
  });

  function itemHasEmailThread(it) {
    const st = String(it?.itemStatus || 'draft_unsent').toLowerCase();
    if (st === 'draft_unsent' || st === 'send_error' || st === 'cancelled') return false;
    return Boolean(
      String(it?.emailThreadDocId || '').trim()
      || String(it?.gmailThreadId || '').trim()
      || String(it?.lastSentAt || '').trim()
    );
  }

  function canCheckSupplierReplies() {
    if (!order || isPersonaReadOnlyActor()) return false;
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    const isOwnerSales = String(order.salesEmail || '').trim().toLowerCase() !== ''
      && String(order.salesEmail || '').trim().toLowerCase() === String(a.email || '').trim().toLowerCase();
    return Boolean(isOwnerSales || a.isSuperAdmin || a.isManager || a.isOperator);
  }

  function shouldShowReplyCheckButton() {
    return canCheckSupplierReplies() && items.some(itemHasEmailThread);
  }

  function isOrderPilotEnv() {
    return String(order?.dataEnv || ctx?.bootstrap?.config?.activeDataEnv || '').trim().toLowerCase() === 'pilot';
  }

  function isPilotSimulatedWaitingItem(it) {
    if (!itemHasEmailThread(it) || String(it?.supplierCodeRef || '').trim()) return false;
    return String(it?.lastDeliveryMode || it?.deliveryMode || '').toUpperCase() === 'PILOT_SIMULATED';
  }

  function normalizeSupplierCodesListLocal(raw) {
    const parts = Array.isArray(raw) ? raw : String(raw ?? '').split(/[\n,;]+/);
    const out = [];
    const seen = new Set();
    for (const part of parts) {
      const clean = String(part || '')
        .replace(/^code\s*[:#-]\s*/i, '')
        .trim()
        .toUpperCase()
        .slice(0, 64);
      if (!clean || clean.length < 2) continue;
      if (/^TIMES(?:BK|DVL|TD)\d{3,}$/i.test(clean)) continue;
      if (seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
      if (out.length >= 20) break;
    }
    return out;
  }

  function formatSupplierCodesDisplayLocal(raw) {
    return normalizeSupplierCodesListLocal(raw).join(', ');
  }

  function resolveOrderCancelDisplayStateLocal(ord = {}, itList = []) {
    const status = String(ord?.status || '').trim().toLowerCase();
    const cancelReq = String(ord?.cancelRequestStatus || '').trim().toLowerCase();
    const list = Array.isArray(itList) && itList.length > 0
      ? itList
      : (Array.isArray(ord?.items) ? ord.items : []);
    const activeItems = list.filter((it) => it && String(it.itemStatus || '').toLowerCase() !== 'cancelled');
    const cancelledItems = list.filter((it) => it && String(it.itemStatus || '').toLowerCase() === 'cancelled');
    if (status === 'cancelled' || (list.length > 0 && activeItems.length === 0 && cancelledItems.length > 0)) {
      return { tone: 'red', rowClass: 'is-cancel-approved', badgeLabel: 'ĐÃ HỦY', isApprovedCancelled: true, isPendingCancel: false, isPartialCancelled: false };
    }
    if (cancelReq === 'pending_approval' || cancelReq === 'pending') {
      return { tone: 'amber', rowClass: 'is-cancel-pending', badgeLabel: 'CHỜ DUYỆT HỦY', isApprovedCancelled: false, isPendingCancel: true, isPartialCancelled: false };
    }
    if (status === 'partially_cancelled' || (cancelledItems.length > 0 && activeItems.length > 0)) {
      return { tone: 'orange', rowClass: 'is-cancel-partial', badgeLabel: 'HỦY MỘT PHẦN', isApprovedCancelled: false, isPendingCancel: false, isPartialCancelled: true };
    }
    return { tone: 'none', rowClass: '', badgeLabel: '', isApprovedCancelled: false, isPendingCancel: false, isPartialCancelled: false };
  }

  async function callQuickSaveSupplierCodeApi(payload) {
    if (typeof ctx.client?.quickSaveSupplierCode === 'function') {
      return ctx.client.quickSaveSupplierCode(payload);
    }
    if (typeof ctx.client?.setItemSupplierCode === 'function') {
      const mode = payload.dismissAiSuggestionId && payload.supplierCodes === undefined && payload.supplierCodeRef === undefined
        ? 'dismiss_suggestion'
        : (payload.source === 'ai_accepted' ? 'accept_suggestion' : 'manual');
      return ctx.client.setItemSupplierCode(
        payload.orderCode,
        payload.itemId,
        payload.supplierCodeRef ?? formatSupplierCodesDisplayLocal(payload.supplierCodes),
        {
          mode,
          source: payload.source || 'manual',
          supplierCodes: payload.supplierCodes,
          dismissAiSuggestionId: payload.dismissAiSuggestionId || ''
        }
      );
    }
    throw new Error('OpsClient chưa hỗ trợ lưu CODE NCC.');
  }

  async function handleWithdrawCancelOrder() {
    if (!order || isPersonaReadOnlyActor()) return;
    if (typeof ctx.client?.withdrawCancelRequest !== 'function') {
      ctx.onToast('OpsClient chưa hỗ trợ rút yêu cầu hủy.', 'warn');
      return;
    }
    try {
      await ctx.client.withdrawCancelRequest(order.orderCode, 'Rút yêu cầu hủy');
      if (destroyed) return;
      order.cancelRequestStatus = 'withdrawn';
      order.hasPendingCancelRequest = false;
      ctx.onToast('Đã rút yêu cầu hủy — đơn quay lại trạng thái hoạt động bình thường.', 'success');
      renderAll();
      await fetchDetail();
    } catch (err) {
      if (!destroyed) ctx.onToast(err?.message || 'Không thể rút yêu cầu hủy.', 'error');
    }
  }

  function resolveItemCodeUi(it) {
    const result = replyCheckResultByItem.get(it.itemId) || {};
    const codes = normalizeSupplierCodesListLocal(
      Array.isArray(it.supplierCodes) && it.supplierCodes.length > 0 ? it.supplierCodes : it.supplierCodeRef
    );
    const ref = formatSupplierCodesDisplayLocal(codes) || String(it.supplierCodeRef || '').trim();
    const src = String(it.supplierCodeSource || it.codeSource || (ref ? '' : result.codeSource) || '').toLowerCase();
    const sug = it.emailCodeSuggestion !== undefined && it.emailCodeSuggestion !== null ? it.emailCodeSuggestion : result.emailCodeSuggestion;
    const sugStatus = String(sug?.status || it.supplierCodeSuggestionStatus || '').toLowerCase();
    let sugCode = '';
    if (typeof sug === 'string') sugCode = sug;
    else if (sug && typeof sug === 'object') sugCode = sug.bestCode || (Array.isArray(sug.candidates) ? sug.candidates[0] : '') || '';
    if (!sugCode) sugCode = it.suggestedSupplierCode || '';
    sugCode = normalizeSupplierCodesListLocal(sugCode)[0] || '';
    const suggestionId = String(
      (sug && typeof sug === 'object' ? (sug.sourceMessageId || sug.suggestionId || sug.emailId) : '')
      || it.suggestedSupplierCodeMessageId
      || sugCode
      || ''
    ).trim();
    const dismissedList = Array.isArray(it.dismissedAiSuggestionIds) ? it.dismissedAiSuggestionIds : [];
    const dismissed = sugStatus === 'dismissed'
      || sugStatus === 'accepted'
      || dismissedAiIds.has(it.itemId)
      || Boolean(suggestionId && dismissedList.includes(suggestionId));
    const isManualPriority = src === 'manual' && codes.length > 0;
    if (ref && src === 'email_suggested' && !dismissed) {
      return { codes, value: ref, suggested: true, suggestedValue: ref, suggestionId, conflictCode: '' };
    }
    if (!isManualPriority && !ref && sugCode && !dismissed) {
      return { codes, value: sugCode, suggested: true, suggestedValue: sugCode, suggestionId, conflictCode: '' };
    }
    return {
      codes,
      value: ref,
      suggested: false,
      suggestedValue: '',
      suggestionId,
      conflictCode: ref && sugCode && !codes.includes(sugCode) && !dismissed ? sugCode : ''
    };
  }

  function resolveGmailWebUrlFallback(it, result = {}) {
    const sug = (it?.emailCodeSuggestion && typeof it.emailCodeSuggestion === 'object')
      ? it.emailCodeSuggestion
      : ((result?.emailCodeSuggestion && typeof result.emailCodeSuggestion === 'object') ? result.emailCodeSuggestion : null);
    const direct = String(
      result?.gmailWebUrl
      || it?.gmailWebUrl
      || sug?.gmailWebUrl
      || ''
    ).trim();
    if (/^https:\/\/mail\.google\.com\//.test(direct)) return direct;
    const tid = String(
      result?.sourceThreadId
      || result?.gmailThreadId
      || sug?.sourceThreadId
      || it?.sourceThreadId
      || it?.gmailThreadId
      || ''
    ).trim();
    if (tid && !tid.startsWith('pilot_thr_') && !tid.startsWith('sim_')) {
      return `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(tid)}`;
    }
    return '';
  }

  function resolveReplyStatusMeta(it) {
    const result = replyCheckResultByItem.get(it.itemId) || {};
    const codeUi = resolveItemCodeUi(it);
    const st = String(it?.itemStatus || '').trim().toLowerCase();
    const key = String(result.replyCheckStatus || it.replyCheckStatus || '').trim();
    const gmailWebUrl = resolveGmailWebUrlFallback(it, result);
    if (st === 'waiting_supplier' && codeUi.suggested && codeUi.suggestedValue) {
      return {
        key: key || 'confirmed_with_code',
        label: 'Có CODE gợi ý · Chờ Sales xác nhận',
        bg: '#FEF3C7',
        fg: '#92400E',
        message: String(result.message || result.replyCheckMessage || '').trim(),
        gmailWebUrl
      };
    }
    const meta = REPLY_STATUS_META[key];
    if (!meta) return null;
    return {
      key,
      ...meta,
      message: String(result.message || result.replyCheckMessage || '').trim(),
      gmailWebUrl
    };
  }

  function resolveAiCodeEvidenceMeta(it) {
    const result = replyCheckResultByItem.get(it?.itemId) || {};
    const sug = (it?.emailCodeSuggestion && typeof it.emailCodeSuggestion === 'object')
      ? it.emailCodeSuggestion
      : ((result?.emailCodeSuggestion && typeof result.emailCodeSuggestion === 'object') ? result.emailCodeSuggestion : null);
    const hist = Array.isArray(it?.supplierCodeHistory) ? it.supplierCodeHistory : [];
    const latestHist = hist.length > 0 ? hist[hist.length - 1] : null;
    const receivedIso = String(
      sug?.receivedAt || it?.lastSupplierReplyAt || it?.supplierReplyAt || latestHist?.receivedAt || ''
    ).trim();
    const suggestedIso = String(
      sug?.aiSuggestedAt || sug?.suggestedAt || sug?.extractedAt || it?.aiSuggestedAt || latestHist?.suggestedAt || ''
    ).trim();
    const codeSrc = String(it?.supplierCodeSource || it?.codeSource || '').trim().toLowerCase();
    const isPendingSalesConfirm = codeSrc === 'email_suggested' || it?.codeSuggestionPending === true;
    const appliedIso = String(
      sug?.appliedAt || latestHist?.appliedAt || (it?.supplierCodeRef ? it?.supplierCodeUpdatedAt : '') || ''
    ).trim();
    const verifiedSender = String(sug?.verifiedSenderEmail || latestHist?.from || '').trim();
    const evidenceSnippet = String(sug?.evidenceSnippet || latestHist?.evidenceSnippet || '').trim();
    const gmailWebUrl = resolveGmailWebUrlFallback(it, result);
    const aiActorName = String(
      sug?.aiActorName || it?.aiActorName || latestHist?.aiActorName || 'AI hệ thống'
    ).trim() || 'AI hệ thống';
    const badgeLabel = String(
      sug?.codeSuggestionBadge || it?.codeSuggestionBadge || 'AI gợi ý'
    ).trim() || 'AI gợi ý';
    const hasEvidence = Boolean(
      (sug && (sug.bestCode || sug.receivedAt || sug.suggestedAt || sug.aiSuggestedAt || sug.extractedAt || sug.verifiedSenderEmail || sug.evidenceSnippet || sug.gmailWebUrl || sug.sourceThreadId))
      || it?.aiSuggestedAt
      || it?.codeSuggestionBadge
      || (latestHist && (latestHist.receivedAt || latestHist.suggestedAt || latestHist.appliedAt))
    );
    const appliedFmt = formatVietnamHmDdMm(appliedIso);
    return {
      hasEvidence,
      badgeLabel,
      aiActorName,
      gmailWebUrl,
      receivedLabel: formatVietnamHmDdMm(receivedIso) || '—',
      suggestedLabel: formatVietnamHmDdMm(suggestedIso) || '—',
      appliedLabel: appliedFmt
        ? (isPendingSalesConfirm ? `${appliedFmt} (Chờ xác nhận)` : appliedFmt)
        : 'Chờ xác nhận',
      verifiedSender,
      evidenceSnippet
    };
  }

  function hasRealGmailThreadWaitingCode(it) {
    if (!it || typeof it !== 'object') return false;
    const st = String(it.itemStatus || '').trim().toLowerCase();
    if (st !== 'waiting_supplier') return false;
    const existingRef = String(it.supplierCodeRef || '').trim();
    const existingCodes = Array.isArray(it.supplierCodes) ? it.supplierCodes.filter((c) => String(c || '').trim()) : [];
    if (existingRef || existingCodes.length > 0) return false;
    const gThr = String(it.gmailThreadId || '').trim();
    if (!gThr || gThr.startsWith('pilot_thr_') || gThr.startsWith('sim_')) return false;
    if (String(it.lastDeliveryMode || it.deliveryMode || '').toUpperCase() === 'PILOT_SIMULATED') return false;
    return true;
  }

  function maybeAutoSyncSupplierRepliesInBackground() {
    if (destroyed || !order || !order.orderCode) return;
    if (isPersonaReadOnlyActor() || Boolean(order.isLocked) || !canCheckSupplierReplies()) return;
    const syncFn = typeof ctx.client?.syncSupplierReplies === 'function'
      ? (p) => ctx.client.syncSupplierReplies(p)
      : (typeof ctx.client?.checkSupplierReplies === 'function'
        ? (p) => ctx.client.checkSupplierReplies(p)
        : null);
    if (!syncFn) return;
    const waitingTargets = items.filter(hasRealGmailThreadWaitingCode);
    if (!waitingTargets.length) return;
    const orderKey = String(order.orderCode).trim().toUpperCase();
    const nowMs = Date.now();
    const lastTs = autoSyncSupplierRepliesLastRunByOrder.get(orderKey) || 0;
    if (nowMs - lastTs < AUTO_SYNC_SUPPLIER_REPLIES_COOLDOWN_MS) return;
    autoSyncSupplierRepliesLastRunByOrder.set(orderKey, nowMs);

    Promise.resolve()
      .then(() => syncFn({ orderCode: orderKey }))
      .then((res) => {
        if (destroyed || !order || String(order.orderCode).trim().toUpperCase() !== orderKey) return;
        const rows = Array.isArray(res?.results)
          ? res.results
          : (Array.isArray(res?.items) ? res.items : []);
        let hasNewCodeOrSuggestion = false;
        for (const r of rows) {
          const id = String(r?.itemId || '').trim();
          if (!id) continue;
          replyCheckResultByItem.set(id, r);
          const targetIt = items.find((x) => x.itemId === id);
          const nextCode = String(
            r?.supplierCodeRef || r?.suggestedSupplierCode || r?.emailCodeSuggestion?.bestCode || ''
          ).trim();
          if (nextCode || r?.replyCheckStatus === 'confirmed_with_code' || r?.emailCodeSuggestion?.bestCode) {
            hasNewCodeOrSuggestion = true;
            if (targetIt) {
              if (r?.emailCodeSuggestion && typeof r.emailCodeSuggestion === 'object') {
                targetIt.emailCodeSuggestion = r.emailCodeSuggestion;
              }
              if (r?.suggestedSupplierCode) targetIt.suggestedSupplierCode = r.suggestedSupplierCode;
              if (r?.supplierCodeRef && !targetIt.supplierCodeRef) {
                targetIt.supplierCodeRef = r.supplierCodeRef;
                targetIt.supplierCodes = [r.supplierCodeRef];
                targetIt.supplierCodeSource = r.codeSource || 'email_suggested';
                targetIt.codeSource = r.codeSource || 'email_suggested';
                targetIt.codeSuggestionBadge = 'Gợi ý';
              }
              if (r?.replyCheckStatus) targetIt.replyCheckStatus = r.replyCheckStatus;
              if (r?.lastSupplierReplyAt || r?.emailCodeSuggestion?.receivedAt) {
                targetIt.lastSupplierReplyAt = r.lastSupplierReplyAt || r.emailCodeSuggestion?.receivedAt;
              }
            }
          }
        }
        if (hasNewCodeOrSuggestion || Number(res?.updatedCount) > 0) {
          const activeEl = doc.activeElement;
          const typingInCard = Boolean(
            activeEl && wrap.contains(activeEl) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName)
          );
          if (!typingInCard) {
            renderAll();
          }
          if (!typingInCard && !activeModalEl && Number(res?.updatedCount) > 0) {
            fetchDetail({ skipAutoSync: true }).catch(() => null);
          }
        }
      })
      .catch(() => null);
  }

  function resolveItemCommitInfo(it) {
    const result = replyCheckResultByItem.get(it.itemId) || {};
    const mark = (it.commitDeduction && typeof it.commitDeduction === 'object')
      ? it.commitDeduction
      : ((result.commitDeduction && typeof result.commitDeduction === 'object') ? result.commitDeduction : {});
    const status = String(mark.commitStatus || it.commitStatus || result.commitStatus || '').trim();
    const funds = (Array.isArray(mark.matchingFunds) ? mark.matchingFunds : [])
      .map((f) => ({
        fundId: String(f?.fundId || '').trim(),
        label: String(f?.label || '').trim(),
        validFrom: String(f?.validFrom || '').trim(),
        validTo: String(f?.validTo || '').trim()
      }))
      .filter((f) => f.fundId);
    return {
      status,
      matchingFunds: funds,
      fundLabel: String(mark.fundLabel || '').trim(),
      qtyRoomNights: Math.max(0, Number(mark.qtyRoomNights) || 0)
    };
  }

  async function runReplyCheck({ simulate = false } = {}) {
    if (replyCheckBusy || !order) return;
    if (typeof ctx.client?.checkSupplierReplies !== 'function') {
      ctx.onToast('OpsClient chưa hỗ trợ kiểm tra phản hồi NCC.', 'warn');
      return;
    }
    replyCheckBusy = true;
    renderAll();
    const threadItems = items.filter(itemHasEmailThread);
    const absorb = (res) => {
      const arr = Array.isArray(res?.items) ? res.items : (Array.isArray(res?.results) ? res.results : (Array.isArray(res?.updates) ? res.updates : []));
      const seen = [];
      for (const r of arr) {
        const id = String(r?.itemId || '').trim();
        if (!id) continue;
        replyCheckResultByItem.set(id, r);
        seen.push(r);
      }
      if (!seen.length && res?.itemId) {
        replyCheckResultByItem.set(String(res.itemId), res);
        seen.push(res);
      }
      return seen;
    };
    try {
      const collected = [];
      if (simulate) {
        const targets = items.filter(isPilotSimulatedWaitingItem);
        for (const it of targets) {
          const res = await ctx.client.checkSupplierReplies({ orderCode: order.orderCode, itemId: it.itemId, simulatePilotReply: true });
          collected.push(...absorb(res));
        }
      } else {
        const res = await ctx.client.checkSupplierReplies({ orderCode: order.orderCode });
        collected.push(...absorb(res));
      }
      const count = (k) => collected.filter((r) => r.replyCheckStatus === k).length;
      let msg = 'Đã kiểm tra phản hồi NCC.';
      if (count('confirmed_with_code') > 0) msg = `Đã xác nhận kèm CODE cho ${count('confirmed_with_code')} dịch vụ.`;
      else if (count('code_needs_review') > 0) msg = 'Có phản hồi cần kiểm tra CODE — xem từng dịch vụ.';
      else if (count('sync_error') > 0) msg = 'Có dịch vụ kiểm tra bị lỗi — xem chi tiết từng dịch vụ.';
      else if (collected.length > 0 && count('waiting_reply') === collected.length) msg = 'NCC chưa phản hồi.';
      ctx.onToast(msg, count('sync_error') > 0 ? 'warn' : 'success');
    } catch (err) {
      for (const it of threadItems) {
        replyCheckResultByItem.set(it.itemId, {
          itemId: it.itemId,
          replyCheckStatus: 'sync_error',
          message: err?.message || 'Chưa kết nối đồng bộ hộp thư.'
        });
      }
      ctx.onToast(err?.message || 'Chưa kết nối đồng bộ hộp thư.', 'warn');
    } finally {
      replyCheckBusy = false;
    }
    if (destroyed) return;
    await fetchDetail();
  }


  function supplierCacheKey(supObj) {
    return String(
      supObj?.catalogHotelId || supObj?.supplierCode || supObj?.facilityId || supObj?.hotelId || foldVi(supObj?.name || supObj?.supplierName || '')
    ).trim().toLowerCase();
  }

  function getCachedRoomOptionsForItem(item) {
    if (!item || String(item.serviceType || 'hotel').toLowerCase() !== 'hotel') return [];
    const supObj = findSupplierForItem(item);
    const key = supplierCacheKey(supObj);
    if (key && hotelRoomOptionsByKey.has(key)) {
      return hotelRoomOptionsByKey.get(key) || [];
    }
    const resolved = resolveHotelRoomTypeOptions(supObj, getCatalogHotels());
    const opts = Array.isArray(resolved?.options) ? resolved.options : [];
    if (key && opts.length > 0) {
      hotelRoomOptionsByKey.set(key, opts);
    }
    return opts;
  }

  async function resolveSupplierRoomOptionsAsync(supObj, { forceRefresh = false } = {}) {
    const key = supplierCacheKey(supObj);
    if (!forceRefresh && key && hotelRoomOptionsByKey.has(key)) {
      const existing = hotelRoomOptionsByKey.get(key);
      if (Array.isArray(existing) && existing.length > 0) {
        return { options: existing, loadError: false };
      }
    }
    if (forceRefresh && key) {
      hotelRoomErrorByKey.delete(key);
    }
    try {
      const resolved = typeof ctx.getHotelRoomTypes === 'function'
        ? await ctx.getHotelRoomTypes(supObj, { forceRefresh })
        : resolveHotelRoomTypeOptions(supObj, getCatalogHotels());
      const opts = Array.isArray(resolved?.options) ? resolved.options : [];
      const loadError = resolved?.loadError === true && opts.length === 0;
      if (key) {
        if (loadError) {
          hotelRoomErrorByKey.set(key, resolved?.errorMessage || 'Chưa tải được hạng phòng');
        } else {
          hotelRoomErrorByKey.delete(key);
          hotelRoomOptionsByKey.set(key, opts);
        }
      }
      return { options: opts, loadError };
    } catch (err) {
      if (key) hotelRoomErrorByKey.set(key, err?.message || 'Chưa tải được hạng phòng');
      return { options: [], loadError: true };
    }
  }

  function ensureItemRoomOptionsLoaded(item, { forceRefresh = false } = {}) {
    if (!item || String(item.serviceType || 'hotel').toLowerCase() !== 'hotel') return;
    const supObj = findSupplierForItem(item);
    const key = supplierCacheKey(supObj);
    if (!key || (!forceRefresh && pendingRoomFetchKeys.has(key))) return;
    const cached = hotelRoomOptionsByKey.get(key);
    if (!forceRefresh && Array.isArray(cached) && cached.length > 0) return;
    if (typeof ctx.getHotelRoomTypes !== 'function') return;
    const switchSeq = Number(item._supplierSwitchSeq) || 0;
    const reqItemId = String(item.itemId || '');
    const reqSupCode = String(item.supplierCode || '').trim().toUpperCase();
    if (forceRefresh) hotelRoomErrorByKey.delete(key);
    pendingRoomFetchKeys.add(key);
    Promise.resolve(ctx.getHotelRoomTypes(supObj, { forceRefresh }))
      .then((res) => {
        pendingRoomFetchKeys.delete(key);
        if (destroyed) return;
        const opts = Array.isArray(res?.options) ? res.options : [];
        if (res?.loadError === true && opts.length === 0) {
          hotelRoomErrorByKey.set(key, res?.errorMessage || 'Chưa tải được hạng phòng');
        } else {
          hotelRoomErrorByKey.delete(key);
          hotelRoomOptionsByKey.set(key, opts);
        }
        const liveItem = items.find((it) => String(it?.itemId || '') === reqItemId) || item;
        if ((Number(liveItem?._supplierSwitchSeq) || 0) !== switchSeq) return;
        if (reqSupCode && String(liveItem?.supplierCode || '').trim().toUpperCase() !== reqSupCode) return;
        if (order && !activeModalEl) {
          const activeEl = doc.activeElement;
          const typingInCard = Boolean(activeEl && wrap.contains(activeEl) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName));
          if (!typingInCard) renderAll();
        }
      })
      .catch((err) => {
        pendingRoomFetchKeys.delete(key);
        if (destroyed) return;
        hotelRoomErrorByKey.set(key, err?.message || 'Chưa tải được hạng phòng');
        const liveItem = items.find((it) => String(it?.itemId || '') === reqItemId) || item;
        if ((Number(liveItem?._supplierSwitchSeq) || 0) !== switchSeq) return;
        if (order && !activeModalEl) renderAll();
      });
  }

  const wrap = doc.createElement('div');
  wrap.className = 'ops-detail-wrap';
  const loading = doc.createElement('div');
  loading.className = 'ops-loading-box';
  loading.textContent = `Đang tải chi tiết đơn ${orderCode}...`;
  wrap.appendChild(loading);
  hostEl.appendChild(wrap);

  function lockBgScroll(locked) {
    try {
      const rootEl = doc.getElementById('tt-ops-root');
      if (doc.body && doc.body.classList) doc.body.classList.toggle('tt-ops-modal-open', Boolean(locked));
      if (rootEl && rootEl.classList) rootEl.classList.toggle('tt-ops-modal-open', Boolean(locked));
    } catch (_) {}
  }

  function closeModal() {
    destroyVndControllers(modalVndControllers);
    if (modalSupPicker) {
      try { modalSupPicker.destroy(); } catch (_) {}
      modalSupPicker = null;
    }
    if (modalDrp) {
      modalDrp.destroy();
      modalDrp = null;
    }
    if (activeModalEl && activeModalEl.parentNode) {
      activeModalEl.parentNode.removeChild(activeModalEl);
    }
    activeModalEl = null;
    lockBgScroll(false);
    while (activeObjectUrls.length) {
      const u = activeObjectUrls.pop();
      try { URL.revokeObjectURL(u); } catch {}
    }
  }

  function showModal(contentBuilder) {
    closeModal();
    const backdrop = doc.createElement('div');
    backdrop.className = 'ops-modal-backdrop';
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeModal();
    });
    const modal = doc.createElement('div');
    modal.className = 'ops-modal';
    contentBuilder(modal, closeModal);
    backdrop.appendChild(modal);
    const rootMount = doc.getElementById('tt-ops-root') || hostEl;
    rootMount.appendChild(backdrop);
    activeModalEl = backdrop;
    lockBgScroll(true);
  }

  function isPersonaReadOnlyActor() {
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    return Boolean(
      a.isPilotPersonaReadOnly === true
      || a.isPersonaReadOnly === true
      || a.pilotPersonaActive === 'accountant'
      || a.pilotPersonaActive === 'founder'
    );
  }

  const LOCKED_TOOLTIP = 'Đơn đã khóa — chỉ Kế toán có quyền Mở khóa mới sửa được';

  function isRbacPermissionsUpdatedError(err) {
    if (!err) return false;
    const status = Number(err.status || err.payload?.status || 0);
    const code = String(err.code || err.payload?.error || err.payload?.code || '').trim().toUpperCase();
    return code === 'RBAC_PERMISSIONS_UPDATED'
      || (status === 403 && /RBAC_PERMISSIONS_UPDATED/i.test(String(err.message || err.payload?.message || '')));
  }

  function showRbacPermissionsUpdatedBanner(err, modalHost = null) {
    const msg = 'Quyền thao tác của tài khoản vừa được cập nhật (403). Bản nháp bạn đang nhập vẫn được giữ nguyên trên màn hình — vui lòng kiểm tra lại quyền trước khi tải lại trang.';
    const detailMsg = String(err?.message || '').trim();
    const fullText = detailMsg && !/RBAC_PERMISSIONS_UPDATED/i.test(detailMsg) ? `${msg} (${detailMsg})` : msg;

    const mountInto = (container) => {
      if (!container) return;
      let banner = container.querySelector('[data-rbac-permissions-updated="true"]');
      if (!banner) {
        banner = doc.createElement('div');
        banner.className = 'ops-alert ops-alert-amber';
        banner.setAttribute('role', 'alert');
        banner.setAttribute('data-rbac-permissions-updated', 'true');
        banner.style.marginBottom = '10px';
        if (container.firstChild) container.insertBefore(banner, container.firstChild);
        else container.appendChild(banner);
      }
      banner.textContent = fullText;
    };

    if (rbacBannerSlotRef) {
      rbacBannerSlotRef.innerHTML = '';
      mountInto(rbacBannerSlotRef);
    }
    if (modalHost) {
      mountInto(modalHost);
    }
    ctx.onToast(msg, 'warn');
  }

  function hasExplicitCmCancelPolicy(actorObj) {
    if (!actorObj || typeof actorObj !== 'object') return false;
    return Boolean(
      actorObj.hasLiveCmHeader === true
      || actorObj.permissions?.hasLiveCmHeader === true
      || actorObj.permissions?.col_CM !== undefined
      || actorObj.canCancelRefundOrder !== undefined
      || actorObj.permissions?.canCancelRefundOrder !== undefined
    );
  }

  function hasStrictCmCancelGrant(actorObj) {
    if (!actorObj || typeof actorObj !== 'object') return false;
    if (actorObj.active === false) return false;
    return Boolean(
      actorObj.permissions?.col_CM === true
      || actorObj.canCancelRefundOrder === true
      || actorObj.permissions?.canCancelRefundOrder === true
    );
  }

  function canApproveOrRejectCancel() {
    if (isPersonaReadOnlyActor()) return false;
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    if (hasExplicitCmCancelPolicy(a)) {
      return hasStrictCmCancelGrant(a);
    }
    return Boolean(
      a.isSuperAdmin === true
      || a.isAccountant === true
      || a.isStrictAccountant === true
      || a.canApproveCancel === true
      || a.permissions?.canApproveCancel === true
    );
  }

  function canConfirmCancel() {
    if (isPersonaReadOnlyActor()) return false;
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    if (hasExplicitCmCancelPolicy(a)) {
      return hasStrictCmCancelGrant(a);
    }
    if (canApproveOrRejectCancel()) return true;
    return Boolean(a.isOperator || a.isManager);
  }

  function canToggleOrderLock() {
    if (isPersonaReadOnlyActor()) return false;
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    return Boolean(
      a.isSuperAdmin === true
      || a.isAccountant === true
      || a.isStrictAccountant === true
      || a.canLockOrder === true
      || a.permissions?.canLockOrder === true
    );
  }

  function canLockCtvOrderLoyalty() {
    if (isPersonaReadOnlyActor()) return false;
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    if (a.pilotPersonaActive === true || a.isPersonaPreview === true) return false;
    if (a.canLockCtvOrderLoyalty === false || a.permissions?.canLockCtvOrderLoyalty === false) return false;
    return Boolean(a.canLockCtvOrderLoyalty === true || a.permissions?.canLockCtvOrderLoyalty === true);
  }

  function resolveOrderCtvLoyaltyState(ord) {
    const syncState = String(ord?.loyaltySyncState || '').trim().toUpperCase();
    const isRevoked = Boolean(
      syncState === 'REVOKED'
      || ord?.ctvLoyaltyRevoked === true
      || ord?.loyaltyRevoked === true
    );
    const isLocked = !isRevoked && Boolean(
      syncState === 'LOCKED_NO_POINTS'
      || syncState === 'LOCKED'
      || ord?.ctvLoyaltyLocked === true
      || ord?.loyaltyLocked === true
      || ord?.loyaltyPointsLocked === true
    );
    const isCredited = !isRevoked && !isLocked && Boolean(
      syncState === 'CREDITED'
      || ord?.loyaltyCredited === true
      || Number(ord?.loyaltyCreditedPoints || 0) > 0
    );
    const lockReason = String(
      ord?.ctvLoyaltyLockReason || ord?.loyaltyLockReason || ord?.loyaltyLockedReason || ''
    ).trim();
    const revokeReason = String(
      ord?.ctvLoyaltyRevokeReason || ord?.loyaltyRevokeReason || ord?.loyaltyRevokedReason || ''
    ).trim();
    return { syncState, isLocked, isCredited, isRevoked, lockReason, revokeReason };
  }

  function isAdminSoftDeleteEligibleOrder() {
    if (!order || order.isDeleted === true || order.status === 'deleted') return false;
    if (order.supplierCodeConfirmed === true) return false;
    if (String(order.primarySupplierCodeRef || '').trim() || String(order.supplierCodeRef || '').trim()) return false;
    if (Array.isArray(items) && items.some((it) => String(it?.supplierCodeRef || '').trim())) return false;
    const actualRec = Math.max(0, Number(order.actualReceived) || 0);
    const actualPaid = Math.max(0, Number(order.actualPaid) || 0);
    if (actualRec > 0 || actualPaid > 0) return false;
    if (order.hasActiveVouchers === true) return false;
    if (Array.isArray(order.activePendingPtcNos) && order.activePendingPtcNos.length > 0) return false;
    if (Array.isArray(linkedVouchers) && linkedVouchers.some((v) => !['voided', 'cancelled', 'deleted'].includes(String(v?.status || '').toLowerCase()))) {
      return false;
    }
    return true;
  }

  async function callRequestCancelApi(payload) {
    if (typeof ctx.client?.requestCancelOrder === 'function') {
      return ctx.client.requestCancelOrder(payload);
    }
    if (typeof ctx.client?._request === 'function') {
      return ctx.client._request('/api/ops-orders', {
        method: 'POST',
        body: { action: 'request_cancel', ...payload }
      });
    }
    if (typeof ctx.client?.requestCancelItem === 'function') {
      return ctx.client.requestCancelItem(
        payload.orderCode,
        payload.itemId || (Array.isArray(payload.itemIds) ? payload.itemIds[0] : '') || '',
        payload.reason,
        payload
      );
    }
    throw new Error('Chưa kết nối API yêu cầu hủy đơn.');
  }

  async function callApproveCancelApi(payload) {
    if (typeof ctx.client?.approveCancelOrder === 'function') {
      return ctx.client.approveCancelOrder(payload);
    }
    if (typeof ctx.client?._request === 'function') {
      return ctx.client._request('/api/ops-orders', {
        method: 'POST',
        body: { action: 'confirm_cancel', ...payload }
      });
    }
    if (typeof ctx.client?.confirmCancelItem === 'function') {
      return ctx.client.confirmCancelItem(
        payload.orderCode,
        payload.itemId || (Array.isArray(payload.itemIds) ? payload.itemIds[0] : '') || '',
        payload
      );
    }
    throw new Error('Chưa kết nối API duyệt hủy đơn.');
  }

  async function callRejectCancelApi(payload) {
    if (typeof ctx.client?.rejectCancelOrder === 'function') {
      return ctx.client.rejectCancelOrder(payload);
    }
    if (typeof ctx.client?._request === 'function') {
      return ctx.client._request('/api/ops-orders', {
        method: 'POST',
        body: { action: 'reject_cancel', ...payload }
      });
    }
    throw new Error('Chưa kết nối API từ chối hủy đơn.');
  }

  async function callLockOrderApi(targetOrderCode, reason = '') {
    if (typeof ctx.client?.lockOrder === 'function') {
      return ctx.client.lockOrder(targetOrderCode, reason);
    }
    if (typeof ctx.client?._request === 'function') {
      return ctx.client._request('/api/ops-orders', {
        method: 'POST',
        body: { action: 'lock_order', orderCode: targetOrderCode, reason }
      });
    }
    throw new Error('Chưa kết nối API khóa đơn.');
  }

  async function callUnlockOrderApi(targetOrderCode, reason) {
    if (typeof ctx.client?.unlockOrderOnly === 'function') {
      return ctx.client.unlockOrderOnly(targetOrderCode, reason);
    }
    if (typeof ctx.client?._request === 'function') {
      return ctx.client._request('/api/ops-orders', {
        method: 'POST',
        body: { action: 'unlock_order', orderCode: targetOrderCode, reason }
      });
    }
    if (typeof ctx.client?.unlockOrder === 'function') {
      return ctx.client.unlockOrder(targetOrderCode, reason);
    }
    throw new Error('Chưa kết nối API mở khóa đơn.');
  }

  function canViewFinance() {
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    return Boolean(a.isSuperAdmin || a.isAccountant || a.isManager || a.canViewFinancialColumns);
  }

  function canSeeActualPaid() {
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    return canActorSeeActualPaid(a);
  }

  function canViewSalesAssignee() {
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    return canActorViewSalesAssignee(a);
  }

  function isPaymentAccountantActor() {
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    return isPaymentAccountantRoleClient(a);
  }

  function isPaymentAccountantRestricted() {
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    return isPaymentAccountantRestrictedOnOrder(a, order || {});
  }

  function canRequestVatActor() {
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    return canActorRequestVat(a, order || {});
  }

  function canEditAccountingNoteActor() {
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    return canActorEditAccountingNote(a, order || {}) && !(conflictBannerState && conflictBannerState.scope === 'order');
  }

  function canManagePaymentScheduleActor() {
    if (isPersonaReadOnlyActor()) return false;
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    if (a.isTaxAccountant === true || String(a.accountingSubrole || '').toLowerCase() === 'accountant_tax') return false;
    return Boolean(
      a.isSuperAdmin === true
      || a.isGeneralAccountant === true
      || a.isStrictAccountant === true
      || isPaymentAccountantActor()
      || a.canExecutePayment === true
    );
  }

  function canViewNet() {
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    return canActorViewNetAndProfit(a, order || {});
  }

  function renderConflictBannerSlot() {
    if (!conflictSlotRef) return;
    conflictSlotRef.innerHTML = '';
    if (!conflictBannerState) return;
    const banner = doc.createElement('div');
    banner.className = 'ops-alert ops-alert-red';
    banner.setAttribute('role', 'alert');
    banner.setAttribute('data-conflict-banner', conflictBannerState.code);
    banner.style.marginBottom = '10px';
    const msgDiv = doc.createElement('div');
    msgDiv.textContent = conflictBannerState.message;
    banner.appendChild(msgDiv);

    const btnRow = doc.createElement('div');
    btnRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-top:8px';

    const copyBtn = doc.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
    copyBtn.setAttribute('data-action', 'copy-unsaved-draft');
    copyBtn.textContent = 'Sao chép nội dung vừa nhập';
    copyBtn.addEventListener('click', async () => {
      const parts = [
        `Mã đơn: ${order?.orderCode || ''}`,
        `Khách hàng: ${customerInlineDraft.guestRepName || order?.guestRepName || ''} (${customerInlineDraft.guestPhone || order?.guestPhone || ''})`,
        accountingNoteDraft ? `Ghi chú cho kế toán: ${accountingNoteDraft}` : '',
        inlineVatState.taxCode || inlineVatState.companyName
          ? `VAT: MST=${inlineVatState.taxCode} | Đơn vị=${inlineVatState.companyName} | Địa chỉ=${inlineVatState.companyAddress} | Email=${inlineVatState.buyerEmail}${inlineVatState.requestedAmount ? ` | Số tiền=${inlineVatState.requestedAmount}` : ''} | Ghi chú=${inlineVatState.note}`
          : ''
      ].filter(Boolean).join('\n');
      await copyOrderCodeToClipboard(doc, parts);
      ctx.onToast?.('Đã sao chép nội dung vừa nhập.', 'success');
    });

    const reloadBtn = doc.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
    reloadBtn.setAttribute('data-action', 'reload-latest');
    reloadBtn.textContent = 'Tải lại bản mới nhất';
    reloadBtn.addEventListener('click', async () => {
      conflictBannerState = null;
      inlineVatLoaded = false;
      accountingNoteDirty = false;
      await fetchDetail();
      if (inlineVatOpen) await fetchInlineVatForOrder();
    });

    btnRow.append(copyBtn, reloadBtn);
    banner.appendChild(btnRow);
    conflictSlotRef.appendChild(banner);
  }

  function handleDetailConflictError(err, fallbackScope = 'order') {
    const code = extractConflictErrorCode(err);
    if (!code) return false;
    const scope = (code === 'VAT_LOCKED_PROCESSING' || code === 'VAT_STALE_VERSION') ? 'vat' : fallbackScope;
    conflictBannerState = {
      code,
      scope,
      message: err?.message || (
        scope === 'vat'
          ? 'Yêu cầu VAT đã bị khóa xử lý hoặc vừa thay đổi phiên bản (409). Nội dung bạn nhập vẫn được giữ nguyên ở chế độ chỉ đọc.'
          : 'Đơn hàng vừa bị khóa sổ (409 ORDER_LOCKED). Nội dung bạn nhập vẫn được giữ nguyên ở chế độ chỉ đọc.'
      )
    };
    if (scope === 'vat') {
      if (code === 'VAT_LOCKED_PROCESSING') inlineVatState.status = 'processing';
      for (const inp of inlineVatInputsRef) {
        if (inp) inp.readOnly = true;
      }
    } else {
      if (order) order.isLocked = true;
      if (accountingNoteTextareaRef) accountingNoteTextareaRef.readOnly = true;
      wrap.querySelectorAll('[data-customer-inline-field], [data-field="accountingNote"]').forEach((el) => {
        el.readOnly = true;
      });
    }
    renderConflictBannerSlot();
    ctx.onToast?.(conflictBannerState.message, 'warn');
    return true;
  }

  async function fetchInlineVatForOrder() {
    if (!order?.orderCode || !ctx.client) return;
    try {
      let existing = order.vatRequest || order.invoiceRequest || null;
      if (!existing && typeof ctx.client.listInvoiceRequests === 'function') {
        const res = await ctx.client.listInvoiceRequests({ orderCode: order.orderCode });
        const list = Array.isArray(res?.requests) ? res.requests : (Array.isArray(res?.items) ? res.items : []);
        existing = list.find((r) => String(r?.orderCode || '').toUpperCase() === String(order.orderCode || '').toUpperCase()) || list[0] || null;
      }
      if (destroyed) return;
      if (existing && typeof existing === 'object') {
        inlineVatState.requestId = String(existing.requestId || existing.reqId || existing.id || '').trim();
        inlineVatState.status = String(existing.status || existing.vatStatus || order.invoiceStatus || '').trim().toLowerCase();
        inlineVatState.lockVersion = Math.max(0, Math.floor(Number(existing.lockVersion) || 0));
        inlineVatState.buyerType = normalizeVatBuyerType(existing.buyerType || order.invoiceBuyerType);
        inlineVatState.taxCode = String(existing.taxCode || '').trim();
        inlineVatState.companyName = String(existing.companyName || existing.buyerName || '').trim();
        inlineVatState.companyAddress = String(existing.companyAddress || '').trim();
        inlineVatState.buyerEmail = String(existing.buyerEmail || '').trim();
        const rawSavedVatAmt = existing.requestedAmount ?? existing.requestedInvoiceAmount ?? existing.totalAmount;
        if (rawSavedVatAmt !== null && rawSavedVatAmt !== undefined && rawSavedVatAmt !== '' && Number.isFinite(Number(rawSavedVatAmt)) && Number(rawSavedVatAmt) > 0) {
          inlineVatState.requestedAmount = String(Math.round(Number(rawSavedVatAmt)));
          inlineVatState.requestedAmountDirty = true;
        } else if (!inlineVatState.requestedAmountDirty) {
          inlineVatState.requestedAmount = '';
        }
        inlineVatState.note = String(existing.note || '').trim();
        inlineVatState.invoiceNumber = String(existing.invoiceNumber || order.invoiceNumber || '').trim();
      } else {
        inlineVatState.buyerType = normalizeVatBuyerType(order.invoiceBuyerType);
        inlineVatState.status = String(order.invoiceStatus || order.vatStatus || '').trim().toLowerCase();
        inlineVatState.invoiceNumber = String(order.invoiceNumber || '').trim();
      }
      inlineVatLoaded = true;
      renderAll();
    } catch (_) {
      inlineVatLoaded = true;
    }
  }

  async function runInlineVatMstLookup({ silentEmpty = false } = {}) {
    if (!order?.orderCode || inlineVatState.mstLookupBusy) return;
    const stNorm = String(inlineVatState.status || '').toLowerCase();
    if (stNorm === 'processing' || stNorm === 'issued' || (conflictBannerState && conflictBannerState.scope === 'vat')) {
      return;
    }
    const rawMst = String(inlineVatState.taxCode || '').trim();
    if (!rawMst) {
      if (!silentEmpty) {
        inlineVatState.mstLookupState = 'failed';
        inlineVatState.mstLookupMessage = 'Vui lòng nhập Mã số thuế trước khi tra cứu.';
        renderAll();
      }
      return;
    }
    inlineVatState.mstLookupBusy = true;
    inlineVatState.mstLookupState = 'loading';
    inlineVatState.mstLookupMessage = 'Đang tra cứu thông tin doanh nghiệp từ MST...';
    renderAll();
    const res = await performVatMstLookup({ client: ctx.client, taxCode: rawMst });
    if (destroyed) return;
    inlineVatState.mstLookupBusy = false;
    inlineVatState.mstLookupState = res.state || (res.found ? 'found' : 'not_found');
    inlineVatState.mstLookupMessage = res.message || '';
    if (res.taxCode) inlineVatState.taxCode = res.taxCode;
    inlineVatState.lastLookedUpMst = res.taxCode || rawMst;
    if (res.found) {
      if (res.companyName) inlineVatState.companyName = res.companyName;
      if (res.companyAddress) inlineVatState.companyAddress = res.companyAddress;
      inlineVatState.verifiedGdt = Boolean(res.verifiedGdt !== false);
    } else {
      inlineVatState.verifiedGdt = false;
    }
    renderAll();
  }

  async function handleSubmitInlineVatRequest() {
    if (!order?.orderCode || inlineVatBusy) return;
    const stNorm = String(inlineVatState.status || '').toLowerCase();
    if (stNorm === 'processing' || stNorm === 'issued' || (conflictBannerState && conflictBannerState.scope === 'vat')) {
      return;
    }
    const buyerType = normalizeVatBuyerType(inlineVatState.buyerType);
    const cleanTax = String(inlineVatState.taxCode || '').trim();
    const cleanName = String(inlineVatState.companyName || '').trim();
    if (buyerType === VAT_BUYER_TYPES.INDIVIDUAL) {
      if (!cleanName) {
        ctx.onToast?.('Vui lòng nhập Tên người mua xuất hóa đơn VAT.', 'warn');
        return;
      }
    } else if (!cleanTax || !cleanName) {
      ctx.onToast?.('Vui lòng nhập đầy đủ MST và Tên đơn vị xuất hóa đơn VAT.', 'warn');
      return;
    }
    const calcNow = computeOrderLive(order, items);
    const maxReceivable = calcNow.isPendingPrice
      ? Math.max(0, Math.round(Number(order.totalReceivable) || 0))
      : Math.max(0, Math.round(Number(calcNow.totalReceivable) || 0));
    const rawAmtStr = String(inlineVatState.requestedAmount ?? '').trim();
    let requestedAmount = maxReceivable;
    if (rawAmtStr !== '') {
      const parsedAmt = parseStrictVndInput(rawAmtStr, { allowEmpty: false, allowNegative: false });
      if (!parsedAmt.ok || parsedAmt.value === null || parsedAmt.value <= 0) {
        ctx.onToast?.('Số tiền yêu cầu xuất VAT phải là số nguyên dương lớn hơn 0đ.', 'warn');
        return;
      }
      if (maxReceivable > 0 && parsedAmt.value > maxReceivable) {
        ctx.onToast?.(`Số tiền yêu cầu xuất VAT (${formatVnd(parsedAmt.value)}) không được vượt quá Tổng phải thu (${formatVnd(maxReceivable)}).`, 'warn');
        return;
      }
      requestedAmount = parsedAmt.value;
    } else if (maxReceivable <= 0) {
      ctx.onToast?.('Vui lòng nhập Số tiền yêu cầu xuất VAT lớn hơn 0đ.', 'warn');
      return;
    }
    const submitFn = typeof ctx.client?.requestVatInvoice === 'function'
      ? (p) => ctx.client.requestVatInvoice(p)
      : (typeof ctx.client?.upsertVatRequest === 'function'
        ? (p) => ctx.client.upsertVatRequest(p)
        : (typeof ctx.client?.requestInvoice === 'function' ? (p) => ctx.client.requestInvoice(p) : null));
    if (!submitFn) {
      ctx.onToast?.('OpsClient chưa hỗ trợ gửi yêu cầu VAT.', 'warn');
      return;
    }
    inlineVatBusy = true;
    try {
      const res = await submitFn({
        orderCode: order.orderCode,
        buyerType,
        taxCode: cleanTax,
        buyerName: cleanName,
        companyName: cleanName,
        companyAddress: inlineVatState.companyAddress.trim(),
        buyerEmail: inlineVatState.buyerEmail.trim(),
        requestedAmount,
        requestedInvoiceAmount: requestedAmount,
        note: inlineVatState.note.trim(),
        expectedLockVersion: inlineVatState.lockVersion
      });
      if (destroyed) return;
      const saved = res?.request || res?.invoiceRequest || {};
      inlineVatState.status = String(saved.status || 'pending').toLowerCase();
      inlineVatState.buyerType = normalizeVatBuyerType(saved.buyerType || buyerType);
      inlineVatState.lockVersion = Math.max(0, Math.floor(Number(saved.lockVersion ?? (inlineVatState.lockVersion + 1)) || 0));
      const savedAmt = saved.requestedAmount ?? saved.requestedInvoiceAmount ?? requestedAmount;
      if (Number.isFinite(Number(savedAmt)) && Number(savedAmt) > 0) {
        inlineVatState.requestedAmount = String(Math.round(Number(savedAmt)));
        inlineVatState.requestedAmountDirty = true;
      }
      order.invoiceBuyerType = inlineVatState.buyerType;
      order.invoiceStatus = inlineVatState.status;
      order.vatStatus = inlineVatState.status;
      if (conflictBannerState?.scope === 'vat') conflictBannerState = null;
      ctx.onToast?.('Đã gửi yêu cầu xuất hóa đơn VAT.', 'success');
      renderAll();
    } catch (err) {
      if (destroyed) return;
      if (!handleDetailConflictError(err, 'vat')) {
        ctx.onToast?.(err?.message || 'Không thể gửi yêu cầu VAT.', 'error');
      }
    } finally {
      inlineVatBusy = false;
    }
  }

  async function handleSubmitProposeDueDate() {
    if (!order?.orderCode || !proposeDueDraft.dueDate) {
      ctx.onToast?.('Vui lòng chọn ngày đề xuất hạn thanh toán NCC.', 'warn');
      return;
    }
    try {
      if (typeof ctx.client?.proposePaymentDueDate === 'function') {
        await ctx.client.proposePaymentDueDate(order.orderCode, {
          proposedPaymentDueDate: proposeDueDraft.dueDate,
          note: proposeDueDraft.note
        });
      } else if (typeof ctx.client?._request === 'function') {
        await ctx.client._request('/api/ops-orders', {
          method: 'POST',
          body: {
            action: 'propose_payment_due_date',
            orderCode: order.orderCode,
            proposedPaymentDueDate: proposeDueDraft.dueDate,
            note: proposeDueDraft.note
          }
        });
      } else {
        throw new Error('OpsClient chưa hỗ trợ đề xuất hạn thanh toán NCC.');
      }
      if (destroyed) return;
      order.proposedPaymentDueDate = proposeDueDraft.dueDate;
      order.proposedPaymentDueNote = proposeDueDraft.note;
      ctx.onToast?.('Đã gửi đề xuất hạn thanh toán NCC.', 'success');
      renderAll();
    } catch (err) {
      if (destroyed) return;
      if (!handleDetailConflictError(err, 'order')) {
        ctx.onToast?.(err?.message || 'Không thể gửi đề xuất hạn thanh toán NCC.', 'error');
      }
    }
  }

  function canEditBranchOrSalesActor() {
    if (isPersonaReadOnlyActor()) return false;
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    if (isCeoRoleClient(a) && !a.isSuperAdmin) return false;
    return Boolean(a.isSuperAdmin === true || a.isManager === true);
  }

  function getSaveOrderItemFn() {
    if (typeof ctx.client?.upsertOrderItem === 'function') {
      return (oc, it) => ctx.client.upsertOrderItem(oc, it);
    }
    if (typeof ctx.client?.updateOrderItem === 'function') {
      return (oc, it) => ctx.client.updateOrderItem(oc, it);
    }
    return null;
  }

  function prepareItemPayloadForSave(targetItem) {
    const it = cloneItemSnapshot(targetItem);
    const serviceType = String(it.serviceType || 'hotel').toLowerCase();
    const isHotel = serviceType === 'hotel';
    const nights = Math.max(1, Number(it.nights) || diffCalendarNights(it.checkIn, it.checkOut) || 1);
    it.nights = nights;
    const parsedCodes = normalizeSupplierCodesListLocal(
      it.supplierCodeRef !== undefined ? it.supplierCodeRef : it.supplierCodes
    );
    if (parsedCodes.length > 0) {
      it.supplierCodes = parsedCodes;
      it.supplierCodeRef = formatSupplierCodesDisplayLocal(parsedCodes);
    } else if (String(it.supplierCodeRef || '').trim() === '') {
      it.supplierCodes = [];
      it.supplierCodeRef = '';
    }
    if (Array.isArray(it.roomLines) && it.roomLines.length > 0) {
      it.roomLines = it.roomLines.map((rl) => {
        const cleanConfigs = isHotel
          ? normalizeBedConfigsForRoomLine(rl).map((c) => ({ qty: c.qty, bedType: c.bedType, extraBed: Boolean(c.extraBed) }))
          : null;
        const hasEb = isHotel && cleanConfigs
          ? cleanConfigs.some((c) => c.extraBed === true)
          : Boolean(rl.hasExtraBed === true || Number(rl.extraBedQty || 0) > 0);
        const ebQty = isHotel && cleanConfigs
          ? (hasEb ? Math.min(20, cleanConfigs.reduce((acc, c) => acc + (c.extraBed ? c.qty : 0), 0)) : 0)
          : (hasEb ? Math.max(1, Math.min(20, Math.floor(Number(rl.extraBedQty) || 1))) : 0);
        const unitSell = parseOptionalSellingPrice(rl.unitSell ?? rl.unitSelling ?? rl.sellingPrice);
        const rQty = Math.max(1, Number(rl.qty ?? 1) || 1);
        const rNights = isHotel
          ? Math.max(1, Number(rl.nights) || nights)
          : Math.max(1, Number(rl.nights ?? 1) || 1);
        const nextRl = {
          ...rl,
          roomName: String(rl.roomName || rl.label || '').trim() || 'Hạng phòng tiêu chuẩn',
          label: String(rl.roomName || rl.label || '').trim() || 'Hạng phòng tiêu chuẩn',
          qty: rQty,
          nights: rNights,
          bedType: cleanConfigs?.[0]?.bedType || normalizeDetailBedType(rl.bedType || rl.bedPreference || ''),
          ...(cleanConfigs ? { bedConfigs: cleanConfigs, extraBed: hasEb } : {}),
          hasExtraBed: hasEb,
          extraBedQty: ebQty,
          isManualRoom: Boolean(rl.isManualRoom === true)
        };
        if (unitSell !== null) {
          nextRl.unitSell = unitSell;
          nextRl.unitSelling = unitSell;
          nextRl.sellTotal = Math.round(unitSell * rQty * rNights);
        }
        return nextRl;
      });
      if (isHotel) {
        it.roomsCount = Math.max(1, it.roomLines.reduce((s, r) => s + Math.max(1, Number(r.qty) || 1), 0));
        it.roomSummary = it.roomLines.map((r) => {
          const hasSplitOrEb = Array.isArray(r.bedConfigs) && (r.bedConfigs.length > 1 || r.bedConfigs.some((c) => c.extraBed));
          const cfgSummary = hasSplitOrEb ? formatBedConfigsSummaryVi(r) : '';
          return cfgSummary ? `${r.roomName} (${cfgSummary})` : r.roomName;
        }).filter(Boolean).join(', ');
      }
    }
    if (Array.isArray(it.surcharges) && it.surcharges.length > 0) {
      it.surcharges = it.surcharges.map((sc) => {
        const unitSell = parseOptionalSellingPrice(sc.unitSell ?? sc.unitSelling ?? sc.sellingPrice);
        const sQty = Math.max(1, Number(sc.qty ?? 1) || 1);
        const sNights = Math.max(1, Number(sc.nights ?? 1) || 1);
        const nextSc = { ...sc, qty: sQty, nights: sNights };
        if (unitSell !== null) {
          nextSc.unitSell = unitSell;
          nextSc.unitSelling = unitSell;
          nextSc.sellTotal = Math.round(unitSell * sQty * sNights);
        }
        return nextSc;
      });
    }
    const sellCalc = computeItemSellingTotal(it);
    if (sellCalc.hasSellingData) {
      it.sellingAmount = sellCalc.sellingTotal;
    }
    const netCalc = computeItemLive(it);
    it.netAmount = netCalc.hasCompleteNet ? netCalc.itemNetTotal : null;
    it.netStatus = netCalc.hasCompleteNet ? (netCalc.itemNetTotal === 0 ? 'zero' : 'set') : 'missing';
    return it;
  }

  function hasUnsavedOrderChanges() {
    return Boolean(customerInlineDirty || accountingNoteDirty || liveSellEdited || dirtyItemIds.size > 0);
  }

  function refreshDirtySaveBar() {
    if (!stickySaveStatusEl || !stickySaveDotEl || !stickySaveTextEl) return;
    const dirty = hasUnsavedOrderChanges();
    stickySaveStatusEl.setAttribute('data-order-dirty-state', dirty ? 'dirty' : 'clean');
    stickySaveStatusEl.classList.toggle('is-dirty', dirty);
    stickySaveStatusEl.classList.toggle('is-clean', !dirty);
    stickySaveDotEl.classList.toggle('is-dirty', dirty);
    stickySaveDotEl.classList.toggle('is-clean', !dirty);
    stickySaveTextEl.textContent = dirty
      ? (stickySaveIsMobile ? 'Chưa lưu' : 'Có thay đổi chưa lưu')
      : 'Đã lưu';
  }

  function syncOrderReceivableFromItemsLive() {
    if (!order) return;
    const sellRes = computeOrderDetailSellingTotal(items);
    if (sellRes.hasSellingData) {
      order.totalReceivable = sellRes.sellingTotal;
      if (sellRes.sellingTotal > 0 && String(order.pricingStatus || '').trim().toUpperCase() === 'PENDING_PRICE') {
        order.pricingStatus = 'COMPLETE';
      }
      liveSellEdited = true;
      refreshDirtySaveBar();
    }
  }

  async function handleSaveOrderInlineChanges({ customerOnly = false } = {}) {
    if (!order?.orderCode || isPersonaReadOnlyActor() || isPaymentAccountantRestricted()) return;
    if (order.isLocked === true) {
      handleDetailConflictError({ status: 409, code: 'ORDER_LOCKED' }, 'order');
      return;
    }
    if (!customerOnly && wrap.querySelector('.is-vnd-error')) {
      ctx.onToast?.('Vui lòng kiểm tra lại ô nhập tiền VND chưa đúng định dạng trước khi lưu.', 'error');
      return;
    }
    const patch = {};
    if (customerInlineDirty) {
      const nextRep = String(customerInlineDraft.guestRepName || '').trim();
      if (!nextRep) {
        ctx.onToast?.('Vui lòng nhập tên Người nhận phòng.', 'warn');
        return;
      }
      if (!normalizeOrderCustomerSourceKey(customerInlineDraft.customerSource || '')) {
        customerInlineDraft.customerSourceMissing = true;
        ctx.onToast?.(MISSING_CUSTOMER_SOURCE_REMINDER, 'warn');
        const srcEl = wrap.querySelector('select[data-field="customerSource"]');
        if (srcEl) {
          srcEl.classList.add('is-empty');
          if (typeof srcEl.focus === 'function') srcEl.focus();
        }
        const hintEl = wrap.querySelector('[data-customer-source-hint="true"]');
        if (hintEl) {
          hintEl.textContent = MISSING_CUSTOMER_SOURCE_REMINDER;
          hintEl.hidden = false;
        }
        return;
      }
      Object.assign(patch, buildCustomerHeaderPatchM02(customerInlineDraft));
      if (customerInlineDraft.internalNote !== undefined && customerInlineDraft.internalNote !== String(order.internalNote || '').trim()) {
        patch.internalNote = String(customerInlineDraft.internalNote || '').trim();
      }
      if (canEditBranchOrSalesActor() && customerInlineDraft.branch !== undefined && customerInlineDraft.branch !== String(order.branch || '').trim()) {
        patch.branch = String(customerInlineDraft.branch || '').trim();
      }
    }
    if (!customerOnly && accountingNoteDirty && canEditAccountingNoteActor()) {
      patch.accountingNote = accountingNoteDraft;
    }
    const dirtyItemsToSave = customerOnly
      ? []
      : items.filter((it) => it && dirtyItemIds.has(it.itemId));
    // Validate every dirty service item identically to per-service saveBtn (qty > 0, bedConfigs sum, childAges)
    for (const dirtyIt of dirtyItemsToSave) {
      const isDirtyHotel = String(dirtyIt.serviceType || 'hotel').toLowerCase() === 'hotel';
      if (Array.isArray(dirtyIt.roomLines) && dirtyIt.roomLines.some((rl) => rl.qtyInvalid === true || !Number.isSafeInteger(Number(rl.qty)) || Number(rl.qty) <= 0)) {
        ctx.onToast?.('Số phòng phải là số nguyên lớn hơn 0. Vui lòng sửa trước khi lưu.', 'error');
        return;
      }
      if (isDirtyHotel && Array.isArray(dirtyIt.roomLines)) {
        for (const rl of dirtyIt.roomLines) {
          if (Array.isArray(rl.bedConfigs) && rl.bedConfigs.length > 0) {
            const bedCheck = validateBedConfigsSum(rl);
            if (!bedCheck.ok) {
              ctx.onToast?.(bedCheck.error || 'Tổng phân bổ loại giường chưa khớp tổng số phòng.', 'error');
              return;
            }
          }
        }
      }
      const itemChildAgesRes = evaluateChildAgesInput({
        children: dirtyIt.children,
        infants: dirtyIt.infants,
        rawInput: dirtyIt.childAgesRaw ?? dirtyIt.childAgesText ?? dirtyIt.childAges ?? '',
        checkIn: dirtyIt.checkIn
      });
      if (!itemChildAgesRes.ok) {
        ctx.onToast?.(itemChildAgesRes.errors[0] || 'Tuổi bé / Ngày sinh chưa hợp lệ.', 'error');
        const badInp = wrap.querySelector(`[data-item-editor="${dirtyIt.itemId}"] [data-field="childAgesRaw"]`);
        if (badInp && typeof badInp.focus === 'function') badInp.focus();
        return;
      }
      applyChildAgesResultToPayload(dirtyIt, itemChildAgesRes, dirtyIt.children, dirtyIt.infants);
    }
    const sellResBeforeSave = !customerOnly ? computeOrderDetailSellingTotal(items) : { hasSellingData: false, sellingTotal: 0 };
    if (!customerOnly && (liveSellEdited || dirtyItemsToSave.length > 0)) {
      const curRecNum = Math.round(Number(order.totalReceivable) || 0);
      if (sellResBeforeSave.hasSellingData && (liveSellEdited || sellResBeforeSave.sellingTotal !== curRecNum || String(order.pricingStatus || '').trim().toUpperCase() === 'PENDING_PRICE')) {
        patch.totalReceivable = sellResBeforeSave.sellingTotal;
        if (sellResBeforeSave.sellingTotal > 0) {
          patch.pricingStatus = 'COMPLETE';
        }
      }
    }
    if (Object.keys(patch).length === 0 && dirtyItemsToSave.length === 0) {
      ctx.onToast?.('Không có thay đổi chưa lưu.', 'info');
      return;
    }
    // Strictly preserve immutable fields (orderCode, createdAt, bookingDate)
    delete patch.orderCode;
    delete patch.createdAt;
    delete patch.bookingDate;
    const savedImmutableCode = order.orderCode;
    const savedImmutableCreatedAt = order.createdAt;
    const savedImmutableBookingDate = order.bookingDate;

    try {
      const saveItemFn = getSaveOrderItemFn();
      for (const dirtyIt of dirtyItemsToSave) {
        const prepared = prepareItemPayloadForSave(dirtyIt);
        if (saveItemFn) {
          const itemRes = await saveItemFn(order.orderCode, prepared);
          if (destroyed) return;
          const idx = items.findIndex((x) => x.itemId === dirtyIt.itemId);
          if (idx >= 0) {
            items[idx] = itemRes?.item && typeof itemRes.item === 'object'
              ? { ...prepared, ...itemRes.item, itemId: dirtyIt.itemId }
              : prepared;
          }
          if (itemRes?.order && typeof itemRes.order === 'object') {
            Object.assign(order, itemRes.order, {
              orderCode: savedImmutableCode,
              ...(savedImmutableCreatedAt ? { createdAt: savedImmutableCreatedAt } : {}),
              ...(savedImmutableBookingDate ? { bookingDate: savedImmutableBookingDate } : {})
            });
            if (sellResBeforeSave.hasSellingData && sellResBeforeSave.sellingTotal > 0) {
              order.totalReceivable = sellResBeforeSave.sellingTotal;
              order.pricingStatus = 'COMPLETE';
            }
          }
        } else {
          await callQuickSaveSupplierCodeApi({
            orderCode: order.orderCode,
            itemId: dirtyIt.itemId,
            supplierCodes: prepared.supplierCodes,
            supplierCodeRef: prepared.supplierCodeRef,
            source: 'manual'
          });
        }
        dirtyItemIds.delete(dirtyIt.itemId);
      }

      if (Object.keys(patch).length > 0) {
        const updateHeaderFn = typeof ctx.client?.updateOrderHeader === 'function'
          ? (oc, p) => ctx.client.updateOrderHeader(oc, p)
          : (typeof ctx.client?.updateOrder === 'function'
            ? (oc, p) => ctx.client.updateOrder(oc, p)
            : null);
        if (updateHeaderFn) {
          const hdrRes = await updateHeaderFn(order.orderCode, patch);
          if (destroyed) return;
          if (hdrRes?.order && typeof hdrRes.order === 'object') {
            Object.assign(order, hdrRes.order);
          }
          Object.assign(order, patch);
        } else {
          Object.assign(order, patch);
        }
        order.orderCode = savedImmutableCode;
        if (savedImmutableCreatedAt) order.createdAt = savedImmutableCreatedAt;
        if (savedImmutableBookingDate) order.bookingDate = savedImmutableBookingDate;
        if (patch.accountingNote !== undefined) {
          order.hasAccountingNote = Boolean(String(patch.accountingNote || '').trim());
          accountingNoteDirty = false;
        }
        if (customerInlineDirty) {
          customerInlineDirty = false;
          customerInlineDraft = initCustomerDraftFromOrderM02(order);
          customerInlineDraftOrderCode = order.orderCode;
        }
      }

      if (!customerOnly) {
        liveSellEdited = false;
      }
      conflictBannerState = null;
      ctx.onToast?.(
        customerOnly
          ? `Đã lưu thông tin khách hàng đơn ${order.orderCode}.`
          : `Đã lưu thay đổi đơn ${order.orderCode}.`,
        'success'
      );
      renderAll();
    } catch (err) {
      if (destroyed) return;
      if (!handleDetailConflictError(err, 'order')) {
        if (isRbacPermissionsUpdatedError(err)) {
          showRbacPermissionsUpdatedBanner(err, null);
        } else {
          ctx.onToast?.(err?.message || 'Không thể lưu thay đổi đơn hàng.', 'error');
        }
      }
    }
  }

  function isPilotAccountantCommentAllowed() {
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    const cfgEnv = String(ctx.bootstrap?.config?.activeDataEnv || order?.dataEnv || '').trim().toLowerCase();
    const orderEnv = String(order?.dataEnv || cfgEnv || '').trim().toLowerCase();
    return String(a.pilotPersonaActive || '').trim().toLowerCase() === 'accountant'
      && cfgEnv === 'pilot'
      && orderEnv === 'pilot';
  }

  function canManageEditReqActor() {
    if (isPilotAccountantCommentAllowed()) return true;
    if (isPersonaReadOnlyActor()) return false;
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    if (serverCanManageEditReq) return true;
    return Boolean(a.canResolveAccountingEditRequest === true && a.isStrictAccountant === true);
  }

  function canShowPaymentQr() {
    if (!order || order.status === 'cancelled' || order.status === 'deleted' || order.isDeleted === true) return false;
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    return Boolean(a.isSuperAdmin || a.isAccountant || a.isManager || a.isSales || a.email || a.staffId);
  }

  function dispatchOpsUiEvent(eventName, detail = {}) {
    try {
      if (win && typeof win.dispatchEvent === 'function' && typeof win.CustomEvent === 'function') {
        win.dispatchEvent(new win.CustomEvent(eventName, { detail }));
      }
    } catch (_) {}
  }

  function formatCommentTime(iso) {
    const ms = Date.parse(String(iso || ''));
    if (!Number.isFinite(ms)) return '';
    const vn = new Date(ms + 7 * 3600_000);
    const dd = String(vn.getUTCDate()).padStart(2, '0');
    const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
    const hh = String(vn.getUTCHours()).padStart(2, '0');
    const mi = String(vn.getUTCMinutes()).padStart(2, '0');
    return `${dd}/${mm} ${hh}:${mi}`;
  }

  async function fetchComments({ markRead = false } = {}) {
    if (!orderCode || !ctx.client || typeof ctx.client.listOrderComments !== 'function') return;
    commentsLoading = true;
    commentsError = '';
    renderCommentsSlot();
    try {
      const res = await ctx.client.listOrderComments(orderCode);
      if (destroyed) return;
      commentsList = Array.isArray(res?.comments) ? res.comments : [];
      commentsUnreadCount = Math.max(0, Number(res?.unreadCount) || 0);
      serverCanManageEditReq = res?.canManageEditRequest === true;
      commentsLoaded = true;
      commentsLoading = false;
      if (order && typeof res?.editRequestState === 'string') {
        const prevSt = String(order.editRequestState || '').toLowerCase();
        const nextSt = res.editRequestState.toLowerCase();
        if (prevSt !== nextSt) {
          order.editRequestState = nextSt;
          renderAll();
        }
      }
      if (markRead && typeof ctx.client.markOpsNotificationsRead === 'function') {
        ctx.client.markOpsNotificationsRead({ orderCode }).then(() => {
          if (!destroyed) {
            commentsUnreadCount = 0;
            updateCommentTriggerBadge();
            dispatchOpsUiEvent(OPS_UI_EVENTS.NOTIFICATIONS_SYNC, { orderCode });
          }
        }).catch(() => null);
      }
      updateCommentTriggerBadge();
      renderCommentsSlot();
    } catch (err) {
      if (destroyed) return;
      commentsLoading = false;
      commentsError = err?.message || 'Không thể tải bình luận nội bộ.';
      renderCommentsSlot();
    }
  }

  function updateCommentTriggerBadge() {
    if (!commentBadgeRef) return;
    commentBadgeRef.textContent = String(commentsUnreadCount || 0);
    commentBadgeRef.hidden = !(commentsUnreadCount > 0);
  }

  function renderCommentsSlot() {
    if (!commentsSlotRef || !order) return;
    commentsSlotRef.innerHTML = '';
    if (!commentsOpen) return;

    const actor = ctx.actor || ctx.bootstrap?.actor || {};
    const editState = String(order.editRequestState || '').toLowerCase();
    const isStrictAcc = canManageEditReqActor();

    const panel = doc.createElement('section');
    panel.className = 'ops-comments-panel';
    panel.setAttribute('data-ops-comments-panel', order.orderCode);

    const pHead = doc.createElement('div');
    pHead.className = 'ops-cmt-head';
    const pHeadLeft = doc.createElement('div');
    pHeadLeft.className = 'ops-cmt-head-left';
    const pTitle = doc.createElement('h2');
    pTitle.className = 'ops-cmt-title';
    pTitle.textContent = `Bình luận nội bộ · ${order.orderCode}`;
    pHeadLeft.appendChild(pTitle);

    if (editState === 'open') {
      const stPill = doc.createElement('span');
      stPill.className = 'ops-edit-req-pill is-open';
      stPill.textContent = 'Cần sửa';
      pHeadLeft.appendChild(stPill);
    } else if (editState === 'submitted_recheck') {
      const stPill = doc.createElement('span');
      stPill.className = 'ops-edit-req-pill is-recheck';
      stPill.textContent = 'Chờ kiểm lại';
      pHeadLeft.appendChild(stPill);
    } else if (editState === 'resolved') {
      const stPill = doc.createElement('span');
      stPill.className = 'ops-edit-req-pill is-resolved';
      stPill.textContent = 'Đã xử lý';
      pHeadLeft.appendChild(stPill);
    }

    const pHeadRight = doc.createElement('div');
    pHeadRight.className = 'ops-cmt-head-right';
    const reloadCmtBtn = doc.createElement('button');
    reloadCmtBtn.type = 'button';
    reloadCmtBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
    reloadCmtBtn.textContent = 'Tải lại';
    reloadCmtBtn.addEventListener('click', () => fetchComments({ markRead: true }));

    const closeCmtBtn = doc.createElement('button');
    closeCmtBtn.type = 'button';
    closeCmtBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
    closeCmtBtn.textContent = 'Đóng';
    closeCmtBtn.addEventListener('click', () => {
      commentsOpen = false;
      renderCommentsSlot();
    });
    pHeadRight.append(reloadCmtBtn, closeCmtBtn);
    pHead.append(pHeadLeft, pHeadRight);
    panel.appendChild(pHead);

    if (order.isLocked === true) {
      const lockNotice = doc.createElement('div');
      lockNotice.className = 'ops-cmt-lock-note';
      lockNotice.textContent = 'Đơn đã khóa sổ: vẫn trao đổi bình luận bình thường (dữ liệu đơn giữ chế độ chỉ đọc cho tới khi Kế toán mở khóa).';
      panel.appendChild(lockNotice);
    }

    if (isPilotAccountantCommentAllowed()) {
      const pilotCmtNotice = doc.createElement('div');
      pilotCmtNotice.className = 'ops-alert ops-alert-blue';
      pilotCmtNotice.setAttribute('data-pilot-accountant-comment-banner', 'true');
      pilotCmtNotice.style.marginBottom = '8px';
      pilotCmtNotice.textContent = 'Kế toán Pilot cô lập: được phép gửi/nhận bình luận 2 chiều & gắn Cần sửa với Sales trên đơn Pilot (không gửi email, không chạm dữ liệu Live). Các thao tác ghi sổ quỹ/sửa đơn giữ Chế độ Chỉ xem (Chưa nghiệm thu).';
      panel.appendChild(pilotCmtNotice);
    }

    const actionErrBox = doc.createElement('div');
    actionErrBox.className = 'ops-alert ops-alert-red';
    actionErrBox.setAttribute('role', 'alert');
    actionErrBox.setAttribute('data-comment-error-banner', 'true');
    actionErrBox.style.marginBottom = '8px';
    actionErrBox.hidden = !commentSubmitError;
    actionErrBox.textContent = commentSubmitError;
    panel.appendChild(actionErrBox);

    // Workflow actions bar (Cần sửa -> Đã sửa, nhờ kiểm lại -> Đã xử lý)
    const wfBar = doc.createElement('div');
    wfBar.className = 'ops-cmt-actions-bar';
    const noteInp = doc.createElement('input');
    noteInp.type = 'text';
    noteInp.className = 'ops-input ops-cmt-note-input';
    noteInp.placeholder = isStrictAcc
      ? 'Ghi chú yêu cầu Cần sửa / xác nhận Đã xử lý (tùy chọn)...'
      : 'Ghi chú nội dung đã sửa gửi Kế toán (tùy chọn)...';

    const wfBtns = doc.createElement('div');
    wfBtns.className = 'ops-cmt-wf-btns';

    const runEditReqAction = async (targetState, triggerBtn) => {
      if (!ctx.client || typeof ctx.client.updateEditRequestState !== 'function') return;
      triggerBtn.disabled = true;
      try {
        const res = await ctx.client.updateEditRequestState({
          orderCode: order.orderCode,
          state: targetState,
          note: noteInp.value.trim()
        });
        if (destroyed) return;
        order.editRequestState = res?.editRequestState || targetState;
        noteInp.value = '';
        const msgMap = {
          open: `Đã gắn trạng thái Cần sửa cho đơn ${order.orderCode}.`,
          submitted_recheck: `Đã gửi "Đã sửa, nhờ kiểm lại" tới Kế toán.`,
          resolved: `Đã xác nhận Đã xử lý cho đơn ${order.orderCode}.`
        };
        ctx.onToast(msgMap[targetState] || 'Đã cập nhật trạng thái yêu cầu sửa.', 'success');
        dispatchOpsUiEvent(OPS_UI_EVENTS.COMMENTS_UPDATED, {
          orderCode: order.orderCode,
          editRequestState: order.editRequestState
        });
        dispatchOpsUiEvent(OPS_UI_EVENTS.NOTIFICATIONS_SYNC, { orderCode: order.orderCode });
        renderAll();
        await fetchComments({ markRead: true });
      } catch (err) {
        commentSubmitError = err?.message || 'Không thể cập nhật trạng thái Cần sửa.';
        actionErrBox.textContent = commentSubmitError;
        actionErrBox.hidden = false;
        ctx.onToast(commentSubmitError, 'error');
        triggerBtn.disabled = false;
      }
    };

    if (isStrictAcc) {
      if (editState !== 'open') {
        const openBtn = doc.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'ops-btn ops-btn-amber ops-btn-sm';
        openBtn.setAttribute('data-edit-req-action', 'open');
        openBtn.textContent = editState === 'submitted_recheck' ? 'Trả lại Cần sửa' : 'Đánh dấu Cần sửa';
        openBtn.addEventListener('click', () => runEditReqAction('open', openBtn));
        wfBtns.appendChild(openBtn);
      }
      if (editState === 'open' || editState === 'submitted_recheck') {
        const resBtn = doc.createElement('button');
        resBtn.type = 'button';
        resBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
        resBtn.setAttribute('data-edit-req-action', 'resolved');
        resBtn.textContent = 'Đã xử lý';
        resBtn.addEventListener('click', () => runEditReqAction('resolved', resBtn));
        wfBtns.appendChild(resBtn);
      }
    } else if (editState === 'open') {
      const recheckBtn = doc.createElement('button');
      recheckBtn.type = 'button';
      recheckBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
      recheckBtn.setAttribute('data-edit-req-action', 'submitted_recheck');
      recheckBtn.textContent = 'Đã sửa, nhờ kiểm lại';
      recheckBtn.addEventListener('click', () => runEditReqAction('submitted_recheck', recheckBtn));
      wfBtns.appendChild(recheckBtn);
    }

    if (wfBtns.childNodes.length > 0) {
      wfBar.append(noteInp, wfBtns);
      panel.appendChild(wfBar);
    } else if (!isStrictAcc && (editState === 'open' || editState === 'submitted_recheck')) {
      const hint = doc.createElement('div');
      hint.className = 'ops-cmt-role-hint';
      hint.textContent = editState === 'submitted_recheck'
        ? 'Đã báo Kế toán kiểm lại — chỉ Kế toán mới được bấm Đã xử lý.'
        : 'Chỉ Kế toán mới được bấm Đã xử lý cho yêu cầu nghiệp vụ kế toán.';
      panel.appendChild(hint);
    } else if (!isStrictAcc && (actor.isFounderViewer || actor.isManager || actor.isOperator)) {
      const hint = doc.createElement('div');
      hint.className = 'ops-cmt-role-hint';
      hint.textContent = 'Bạn có thể xem và trao đổi góp ý trên đơn; việc mở/đóng Cần sửa nghiệp vụ kế toán do Kế toán thực hiện.';
      panel.appendChild(hint);
    }

    // Comments feed
    const feed = doc.createElement('div');
    feed.className = 'ops-cmt-list';

    if (commentsLoading && !commentsLoaded) {
      const ld = doc.createElement('div');
      ld.className = 'ops-cmt-empty';
      ld.textContent = 'Đang tải danh sách bình luận...';
      feed.appendChild(ld);
    } else if (commentsError) {
      const er = doc.createElement('div');
      er.className = 'ops-alert ops-alert-red';
      er.textContent = commentsError;
      feed.appendChild(er);
    } else if (commentsList.length === 0) {
      const emp = doc.createElement('div');
      emp.className = 'ops-cmt-empty';
      emp.textContent = 'Chưa có bình luận nội bộ nào trên đơn này.';
      feed.appendChild(emp);
    } else {
      let highlightedEl = null;
      for (const cmt of commentsList) {
        const cType = String(cmt.commentType || 'user_comment');
        const isHi = Boolean(highlightCommentId && cmt.commentId === highlightCommentId);
        const itemEl = doc.createElement('div');
        itemEl.className = `ops-cmt-item is-${cType.replace(/_/g, '-')}${isHi ? ' is-highlighted' : ''}`;
        itemEl.setAttribute('data-comment-id', cmt.commentId || '');

        const meta = doc.createElement('div');
        meta.className = 'ops-cmt-meta';
        const cChangeSource = String(cmt.changeSource || '').trim().toLowerCase();
        const rawAuthor = String(cmt.authorName || cmt.authorEmail || '').trim();
        const isGenericSystemAuthor = !rawAuthor || /^(system|hệ thống|auto)$/i.test(rawAuthor);
        const isAiSuggestedComment = cType === 'ai_code_suggestion'
          || cChangeSource === 'ai_suggested'
          || cChangeSource === 'ai_accepted';
        const isSystemComment = cChangeSource === 'system'
          || (cType === 'system_diff' && !cChangeSource && isGenericSystemAuthor);
        const isManualEditComment = !isAiSuggestedComment && !isSystemComment && (
          cChangeSource === 'manual'
          || cType === 'system_diff'
        );

        const authorEl = doc.createElement('strong');
        authorEl.className = 'ops-cmt-author';
        if (isAiSuggestedComment) {
          authorEl.textContent = 'AI gợi ý';
          authorEl.setAttribute('data-comment-source', 'ai_suggested');
        } else if (isSystemComment) {
          authorEl.textContent = 'Tự động cập nhật';
          authorEl.setAttribute('data-comment-source', 'system');
        } else if (isManualEditComment) {
          authorEl.textContent = `${rawAuthor || 'Nhân sự'} · Cập nhật thủ công`;
          authorEl.setAttribute('data-comment-source', 'manual');
        } else {
          authorEl.textContent = rawAuthor || 'Nhân sự';
        }
        meta.appendChild(authorEl);

        if (isAiSuggestedComment) {
          const cmtActor = String(cmt.aiActorName || cmt.authorName || 'AI hệ thống').trim();
          if (cmtActor && cmtActor !== 'AI gợi ý') {
            const actorTag = doc.createElement('span');
            actorTag.className = 'ops-cmt-id';
            actorTag.textContent = cmtActor;
            meta.appendChild(actorTag);
          }
          const cmtDirectUrl = String(cmt.gmailWebUrl || '').trim();
          const cmtTid = String(cmt.sourceThreadId || cmt.gmailThreadId || '').trim();
          const cmtMailUrl = /^https:\/\/mail\.google\.com\//.test(cmtDirectUrl)
            ? cmtDirectUrl
            : (cmtTid && !cmtTid.startsWith('pilot_thr_') && !cmtTid.startsWith('sim_')
              ? `https://mail.google.com/mail/u/0/#all/${encodeURIComponent(cmtTid)}`
              : '');
          if (cmtMailUrl) {
            const cmtLink = doc.createElement('a');
            cmtLink.className = 'ops-btn ops-btn-outline ops-btn-sm';
            cmtLink.setAttribute('href', cmtMailUrl);
            cmtLink.setAttribute('target', '_blank');
            cmtLink.setAttribute('rel', 'noopener noreferrer');
            cmtLink.setAttribute('data-action', 'open-comment-gmail-source');
            cmtLink.textContent = 'Mở thư gốc';
            meta.appendChild(cmtLink);
          }
        }

        if (cmt.commentId) {
          const idTag = doc.createElement('span');
          idTag.className = 'ops-cmt-id';
          idTag.textContent = cmt.commentId;
          meta.appendChild(idTag);
        }
        const timeEl = doc.createElement('span');
        timeEl.className = 'ops-cmt-time';
        timeEl.textContent = formatCommentTime(cmt.createdAt);
        meta.appendChild(timeEl);

        const bodyEl = doc.createElement('div');
        bodyEl.className = 'ops-cmt-body';
        bodyEl.textContent = String(cmt.body || '');

        itemEl.append(meta, bodyEl);
        feed.appendChild(itemEl);
        if (isHi) highlightedEl = itemEl;
      }
      if (highlightedEl && typeof highlightedEl.scrollIntoView === 'function') {
        try { highlightedEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (_) {}
      }
    }
    panel.appendChild(feed);

    // Composer (ALWAYS enabled even when order.isLocked === true; preserves draft & shows explicit error banner on failure)
    const composer = doc.createElement('div');
    composer.className = 'ops-cmt-composer';
    const ta = doc.createElement('textarea');
    ta.className = 'ops-input ops-cmt-textarea';
    ta.rows = 2;
    ta.placeholder = 'Nhập bình luận trao đổi nội bộ (chỉ thông báo Web, không gửi email ra ngoài)...';
    ta.setAttribute('aria-label', 'Nội dung bình luận nội bộ');
    ta.setAttribute('data-field', 'commentBody');
    ta.value = commentDraftText;
    ta.addEventListener('input', () => {
      commentDraftText = ta.value;
    });

    const sendBtn = doc.createElement('button');
    sendBtn.type = 'button';
    sendBtn.className = 'ops-btn ops-btn-primary ops-btn-sm ops-cmt-send-btn';
    sendBtn.setAttribute('data-action', 'send-comment');
    sendBtn.textContent = 'Gửi bình luận';
    let commentInFlight = false;
    sendBtn.addEventListener('click', async () => {
      if (commentInFlight) return;
      const txt = ta.value.trim();
      if (!txt) {
        commentSubmitError = 'Vui lòng nhập nội dung bình luận trước khi gửi.';
        actionErrBox.textContent = commentSubmitError;
        actionErrBox.hidden = false;
        ctx.onToast(commentSubmitError, 'warn');
        ta.focus();
        return;
      }
      if (!ctx.client || typeof ctx.client.addOrderComment !== 'function') {
        commentSubmitError = 'Chưa kết nối API gửi bình luận nội bộ.';
        actionErrBox.textContent = commentSubmitError;
        actionErrBox.hidden = false;
        ctx.onToast(commentSubmitError, 'error');
        return;
      }
      commentInFlight = true;
      commentSubmitError = '';
      actionErrBox.hidden = true;
      actionErrBox.textContent = '';
      sendBtn.disabled = true;
      sendBtn.textContent = 'Đang gửi...';
      try {
        const res = await ctx.client.addOrderComment({ orderCode: order.orderCode, body: txt });
        if (destroyed) return;
        commentDraftText = '';
        ta.value = '';
        if (res?.comment) {
          highlightCommentId = res.comment.commentId || '';
          commentsList = [...commentsList, res.comment];
        }
        ctx.onToast('Đã gửi bình luận nội bộ.', 'success');
        dispatchOpsUiEvent(OPS_UI_EVENTS.COMMENTS_UPDATED, {
          orderCode: order.orderCode,
          commentId: res?.comment?.commentId || '',
          editRequestState: order.editRequestState || ''
        });
        dispatchOpsUiEvent(OPS_UI_EVENTS.NOTIFICATIONS_SYNC, { orderCode: order.orderCode });
        renderCommentsSlot();
      } catch (err) {
        if (destroyed) return;
        commentDraftText = ta.value;
        commentSubmitError = err?.message || 'Không thể gửi bình luận nội bộ. Nội dung của bạn vẫn được giữ nguyên để thử lại.';
        actionErrBox.textContent = commentSubmitError;
        actionErrBox.hidden = false;
        ctx.onToast(commentSubmitError, 'error');
        sendBtn.disabled = false;
        sendBtn.textContent = 'Gửi bình luận';
      } finally {
        commentInFlight = false;
      }
    });

    composer.append(ta, sendBtn);
    panel.appendChild(composer);
    commentsSlotRef.appendChild(panel);
  }

  function canDeleteOrderActor() {
    if (isPersonaReadOnlyActor()) return false;
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    const isAdmin = Boolean(
      a.isSuperAdmin === true
      || a.canAdminSoftDelete === true
      || a.permissions?.canAdminSoftDelete === true
    );
    return isAdmin && isAdminSoftDeleteEligibleOrder();
  }

  function getVisibleLinkedVouchers() {
    const showPaid = canSeeActualPaid();
    return (Array.isArray(linkedVouchers) ? linkedVouchers : []).filter((v) => {
      if (!v || typeof v !== 'object') return false;
      const vt = String(v.voucherType || '').trim().toUpperCase();
      if (!showPaid) {
        if (vt === 'PC' || vt === 'CQ') return false;
        if (vt === 'ADJ' && String(v.impactType || '').toUpperCase() === 'COST_ADJUST') return false;
      }
      return true;
    });
  }

  async function fetchLinkedVouchers() {
    if (!order?.orderCode || !ctx.client || typeof ctx.client.listVouchers !== 'function') return;
    linkedVouchersLoading = true;
    renderLinkedVouchersSlot();
    try {
      const res = await ctx.client.listVouchers({ orderCode: order.orderCode });
      if (destroyed) return;
      const raw = Array.isArray(res?.vouchers)
        ? res.vouchers
        : (Array.isArray(res?.items) ? res.items : (Array.isArray(res?.rows) ? res.rows : []));
      linkedVouchers = raw;
      linkedVouchersLoaded = true;
      linkedVouchersLoading = false;
      renderLinkedVouchersSlot();
    } catch (_) {
      if (destroyed) return;
      linkedVouchersLoading = false;
      renderLinkedVouchersSlot();
    }
  }

  async function openLinkedVoucherPdf(voucher) {
    if (!voucher?.voucherNo) return;
    if (!isVoucherPdfExportable(voucher)) {
      ctx.onToast?.('Không thể xuất PDF cho phiếu thu chờ (PTC), phiếu chờ xác nhận hoặc phiếu đã hủy.', 'error');
      return;
    }
    try {
      const [{ exportOpsVoucherPdf }, pdfRes] = await Promise.all([
        import('./OpsVoucherPdf.js'),
        typeof ctx.client?.getVoucherPdfData === 'function'
          ? ctx.client.getVoucherPdfData(voucher.voucherNo).catch(() => null)
          : Promise.resolve(null)
      ]);
      if (destroyed) return;
      const dataObj = pdfRes?.voucher || pdfRes?.data || pdfRes || voucher;
      const brandCfg = pdfRes?.brand || ctx?.bootstrap?.config?.brand || {};
      exportOpsVoucherPdf(dataObj, { brandConfig: brandCfg, doc, paperSize: 'A4', autoPrint: true });
    } catch (err) {
      ctx.onToast?.(err?.message || `Không thể mở PDF chứng từ ${voucher.voucherNo}.`, 'error');
    }
  }

  function renderLinkedVouchersSlot() {
    if (!linkedVouchersSlotRef || !order) return;
    linkedVouchersSlotRef.innerHTML = '';

    const visible = getVisibleLinkedVouchers();
    const showPaid = canSeeActualPaid();
    const ptcList = visible.filter((v) => String(v.voucherType || '').toUpperCase() === 'PTC');
    const ptList = visible.filter((v) => String(v.voucherType || '').toUpperCase() === 'PT');
    const pcList = showPaid ? visible.filter((v) => String(v.voucherType || '').toUpperCase() === 'PC') : [];
    const adjList = visible.filter((v) => String(v.voucherType || '').toUpperCase() === 'ADJ');

    const tabs = [
      { key: 'PTC', label: `Phiếu thu chờ (${ptcList.length})`, rows: ptcList },
      { key: 'PT', label: `Phiếu thu (${ptList.length})`, rows: ptList }
    ];
    if (showPaid) {
      tabs.push({ key: 'PC', label: `Phiếu chi (${pcList.length})`, rows: pcList });
    }
    if (adjList.length > 0) {
      tabs.push({ key: 'ADJ', label: `Điều chỉnh (${adjList.length})`, rows: adjList });
    }

    const activeTabObj = tabs.find((t) => t.key === activeVoucherTab);
    if (!activeTabObj || (!userSelectedVoucherTab && activeTabObj.rows.length === 0 && visible.length > 0)) {
      const firstNonEmpty = tabs.find((t) => t.rows.length > 0);
      activeVoucherTab = firstNonEmpty ? firstNonEmpty.key : 'PTC';
    }

    const card = doc.createElement('section');
    card.className = `ops-linked-vouchers-card${isMobileLayout ? '' : ' is-desktop-inline-bar'}`;
    card.style.marginBottom = '0';
    card.setAttribute('data-ops-linked-vouchers', 'true');

    if (!isMobileLayout) {
      const inlineRow = doc.createElement('div');
      inlineRow.className = 'ops-od-v64-voucher-inline-row';

      const inlineLeft = doc.createElement('div');
      inlineLeft.className = 'ops-od-v64-voucher-inline-left';
      const lblEl = doc.createElement('span');
      lblEl.className = 'ops-od-v64-voucher-inline-title';
      lblEl.textContent = 'Chứng từ:';
      inlineLeft.appendChild(lblEl);

      const deskTabs = [
        { key: 'PTC', label: `Thu chờ (${ptcList.length})`, rows: ptcList },
        { key: 'PT', label: `Thu (${ptList.length})`, rows: ptList }
      ];
      if (showPaid) {
        deskTabs.push({ key: 'PC', label: `Chi (${pcList.length})`, rows: pcList });
      }
      if (adjList.length > 0) {
        deskTabs.push({ key: 'ADJ', label: `Điều chỉnh (${adjList.length})`, rows: adjList });
      }

      const tabBar = doc.createElement('div');
      tabBar.className = 'ops-od-vtab-bar';
      deskTabs.forEach((tb, tIdx) => {
        if (tIdx > 0) {
          const sep = doc.createElement('span');
          sep.className = 'ops-od-v64-voucher-sep';
          sep.setAttribute('aria-hidden', 'true');
          sep.textContent = '\u00b7';
          tabBar.appendChild(sep);
        }
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = `ops-od-vtab${activeVoucherTab === tb.key ? ' is-active' : ''}`;
        btn.setAttribute('data-voucher-tab', tb.key);
        btn.textContent = tb.label;
        btn.addEventListener('click', () => {
          activeVoucherTab = tb.key;
          userSelectedVoucherTab = true;
          renderLinkedVouchersSlot();
        });
        tabBar.appendChild(btn);
      });
      inlineLeft.appendChild(tabBar);
      inlineRow.appendChild(inlineLeft);

      if (typeof ctx.navigate === 'function') {
        const openFinBtn = doc.createElement('button');
        openFinBtn.type = 'button';
        openFinBtn.className = 'ops-od-v64-voucher-open-fin-link';
        openFinBtn.setAttribute('data-action', 'jump-linked-finance');
        openFinBtn.textContent = 'Mở Tài chính';
        openFinBtn.addEventListener('click', () => {
          ctx.navigate('vouchers', { orderCode: order.orderCode });
        });
        inlineRow.appendChild(openFinBtn);
      }

      card.appendChild(inlineRow);
    } else {
      const head = doc.createElement('div');
      head.className = 'ops-linked-vouchers-head';
      const headLeft = doc.createElement('div');
      headLeft.style.display = 'flex';
      headLeft.style.alignItems = 'baseline';
      headLeft.style.flexWrap = 'wrap';
      headLeft.style.gap = '6px 10px';
      const titleEl = doc.createElement('h2');
      titleEl.className = 'ops-section-title';
      titleEl.style.margin = '0';
      titleEl.textContent = 'Chứng từ của đơn';
      headLeft.appendChild(titleEl);

      const headRight = doc.createElement('div');
      headRight.className = 'ops-linked-vouchers-counts';
      if (typeof ctx.navigate === 'function') {
        const openFinBtn = doc.createElement('button');
        openFinBtn.type = 'button';
        openFinBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
        openFinBtn.setAttribute('data-action', 'jump-linked-finance');
        openFinBtn.textContent = 'Mở Tài chính / Phiếu thu-chi';
        openFinBtn.addEventListener('click', () => {
          ctx.navigate('vouchers', { orderCode: order.orderCode });
        });
        headRight.appendChild(openFinBtn);
      }

      head.append(headLeft, headRight);
      card.appendChild(head);

      const tabBar = doc.createElement('div');
      tabBar.className = 'ops-od-vtab-bar';
      for (const tb of tabs) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = `ops-od-vtab${activeVoucherTab === tb.key ? ' is-active' : ''}`;
        btn.setAttribute('data-voucher-tab', tb.key);
        btn.textContent = tb.label;
        btn.addEventListener('click', () => {
          activeVoucherTab = tb.key;
          userSelectedVoucherTab = true;
          renderLinkedVouchersSlot();
        });
        tabBar.appendChild(btn);
      }
      card.appendChild(tabBar);
    }

    const activeRows = (tabs.find((t) => t.key === activeVoucherTab) || tabs[0])?.rows || [];

    if (linkedVouchersLoading && !linkedVouchersLoaded) {
      const ld = doc.createElement('div');
      ld.className = 'ops-help';
      ld.textContent = 'Đang tải danh sách chứng từ liên kết...';
      card.appendChild(ld);
    } else if (visible.length > 0 && activeRows.length > 0) {
      const list = doc.createElement('div');
      list.className = 'ops-linked-v-list';
      const typeLabels = {
        PTC: 'Phiếu thu chờ',
        PT: 'Phiếu thu',
        PC: 'Phiếu chi',
        ADJ: 'Điều chỉnh'
      };
      for (const v of activeRows) {
        const vt = String(v.voucherType || '').toUpperCase();
        const row = doc.createElement('div');
        row.className = 'ops-linked-v-row';
        row.setAttribute('data-linked-voucher-no', String(v.voucherNo || ''));
        row.setAttribute('data-linked-voucher-type', vt);

        const info = doc.createElement('div');
        info.className = 'ops-linked-v-info';
        const noEl = doc.createElement('span');
        noEl.className = 'ops-linked-v-no';
        noEl.textContent = String(v.voucherNo || '');
        const typeEl = doc.createElement('span');
        typeEl.className = `ops-linked-v-pill${vt === 'PTC' ? ' is-ptc' : (vt === 'PT' ? ' is-pt' : (vt === 'PC' ? ' is-pc' : ''))}`;
        typeEl.textContent = typeLabels[vt] || vt;
        const amtEl = doc.createElement('span');
        amtEl.className = 'ops-linked-v-amt';
        amtEl.textContent = formatVnd(v.amount || 0);
        const metaParts = [];
        const rawDate = String(v.voucherDate || v.createdAt || '').slice(0, 10);
        if (rawDate) metaParts.push(rawDate);
        if (vt === 'PTC' && Number(v.remainingAmount) > 0 && Number(v.allocatedAmount) > 0) {
          metaParts.push(`Còn chờ: ${formatVnd(v.remainingAmount)}`);
        }
        if (v.status) metaParts.push(String(v.status));
        const metaEl = doc.createElement('span');
        metaEl.className = 'ops-linked-v-meta';
        metaEl.textContent = metaParts.join(' · ');
        info.append(noEl, typeEl, amtEl, metaEl);

        const acts = doc.createElement('div');
        acts.className = 'ops-linked-v-acts';
        if ((vt === 'PT' || vt === 'PC' || vt === 'ADJ') && isVoucherPdfExportable(v)) {
          const pdfBtn = doc.createElement('button');
          pdfBtn.type = 'button';
          pdfBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
          pdfBtn.setAttribute('data-action', 'open-voucher-pdf');
          pdfBtn.textContent = 'Xem PDF A4';
          pdfBtn.addEventListener('click', () => openLinkedVoucherPdf(v));
          acts.appendChild(pdfBtn);
        }
        if (typeof ctx.navigate === 'function') {
          const goBtn = doc.createElement('button');
          goBtn.type = 'button';
          goBtn.className = vt === 'PTC' ? 'ops-btn ops-btn-primary ops-btn-sm' : 'ops-btn ops-btn-neutral ops-btn-sm';
          goBtn.setAttribute('data-action', 'open-voucher-finance');
          goBtn.textContent = vt === 'PTC' ? 'Chuyển sang đơn hàng' : 'Tài chính';
          goBtn.addEventListener('click', () => {
            ctx.navigate('vouchers', { orderCode: order.orderCode, voucherNo: v.voucherNo, voucherType: vt });
          });
          acts.appendChild(goBtn);
        }

        row.append(info, acts);
        list.appendChild(row);
      }
      card.appendChild(list);
    }

    linkedVouchersSlotRef.appendChild(card);
  }

  function openDetailPaymentScheduleModal() {
    if (!order || !canManagePaymentScheduleActor()) return;
    const liveCalcNow = computeOrderLive(order, items);
    const basePayable = liveCalcNow.hasCompleteNet
      ? Math.max(0, Math.round(Number(liveCalcNow.totalNet) || 0))
      : Math.max(0, Math.round(Number(order.totalPayable) || 0));
    const actualPaidNow = Math.max(0, Math.round(Number(order.actualPaid) || 0));
    const approvedOffsetNow = Math.max(0, Math.round(Number(order.supplierCreditOffsetApprovedVnd ?? order.supplierCreditOffsetVnd) || 0));
    const remainingPayable = Math.max(0, basePayable - actualPaidNow - approvedOffsetNow);

    showModal((modal, close) => {
      modal.classList.add('ops-pay-sched-modal');
      const head = doc.createElement('div');
      head.className = 'ops-modal-head';
      const title = doc.createElement('h3');
      title.className = 'ops-modal-title';
      title.textContent = `Đặt lịch thanh toán NCC nhiều đợt · ${order.orderCode}`;
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-modal-close';
      closeBtn.textContent = '\u00d7';
      closeBtn.addEventListener('click', close);
      head.append(title, closeBtn);

      const form = doc.createElement('form');
      form.className = 'ops-form-stack ops-pay-sched-form';
      form.setAttribute('data-detail-payment-schedule-modal', 'true');

      const draftRows = (Array.isArray(paymentSchedules) && paymentSchedules.length > 0
        ? paymentSchedules.map((s, idx) => {
            const iso = String(s.dueDate || '').slice(0, 10);
            const amt = Math.max(0, Math.round(Number(s.amountVnd ?? s.amount) || 0));
            return {
              id: s.id || `ps_${idx + 1}`,
              label: s.label || `Đợt ${idx + 1}`,
              dueDate: iso,
              dueDateText: formatScheduleDateDdMmYyyy(iso),
              amountVnd: amt,
              amountRaw: amt > 0 ? formatVndNumberDots(amt) : '',
              note: String(s.note || '')
            };
          })
        : [{
            id: 'ps_1',
            label: 'Đợt 1',
            dueDate: String(order.nextPaymentDueDate || order.supplierPaymentDueDate || '').slice(0, 10),
            dueDateText: formatScheduleDateDdMmYyyy(String(order.nextPaymentDueDate || order.supplierPaymentDueDate || '').slice(0, 10)),
            amountVnd: remainingPayable,
            amountRaw: remainingPayable > 0 ? formatVndNumberDots(remainingPayable) : '',
            note: ''
          }]
      );

      // Column headers (M35.08): Đợt | Ngày thanh toán (dd/mm/yyyy) | Số tiền | Ghi chú | (xóa)
      const colHead = doc.createElement('div');
      colHead.className = 'ops-pay-sched-col-head';
      colHead.setAttribute('data-schedule-column-headers', 'true');
      for (const hTxt of ['Đợt', 'Ngày thanh toán (dd/mm/yyyy)', 'Số tiền', 'Ghi chú', '']) {
        const sp = doc.createElement('span');
        sp.textContent = hTxt;
        colHead.appendChild(sp);
      }

      const rowsHost = doc.createElement('div');
      rowsHost.className = 'ops-pay-sched-list';
      rowsHost.setAttribute('data-schedule-draft-list', 'true');

      // Real-time 3-metric summary bar (M35.08): Còn phải chi | Tổng lịch dự kiến | Còn chưa lên lịch
      const summaryBar = doc.createElement('div');
      summaryBar.className = 'ops-pay-sched-summary-bar';
      summaryBar.setAttribute('data-schedule-summary-bar', 'true');

      const mkSumCell = (key, lblText) => {
        const cell = doc.createElement('div');
        cell.className = 'ops-pay-sched-sum-cell';
        const lbl = doc.createElement('span');
        lbl.className = 'ops-pay-sched-sum-lbl';
        lbl.textContent = lblText;
        const val = doc.createElement('strong');
        val.className = 'ops-pay-sched-sum-val';
        val.setAttribute('data-schedule-summary', key);
        cell.append(lbl, val);
        summaryBar.appendChild(cell);
        return val;
      };
      const remPayValEl = mkSumCell('remaining-payable', 'Còn phải chi');
      const schedTotalValEl = mkSumCell('scheduled-total', 'Tổng lịch dự kiến');
      const unschedValEl = mkSumCell('unscheduled-remaining', 'Còn chưa lên lịch');

      const overWarnBox = doc.createElement('div');
      overWarnBox.className = 'ops-alert ops-alert-red ops-pay-sched-over-alert';
      overWarnBox.setAttribute('role', 'alert');
      overWarnBox.setAttribute('data-schedule-over-limit-warning', 'true');
      overWarnBox.hidden = true;

      const errBox = doc.createElement('div');
      errBox.className = 'ops-alert ops-alert-red';
      errBox.hidden = true;

      const actions = doc.createElement('div');
      actions.className = 'ops-fin-modal-actions ops-pay-sched-footer';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
      cancelBtn.textContent = 'Hủy';
      cancelBtn.addEventListener('click', close);
      const saveBtn = doc.createElement('button');
      saveBtn.type = 'submit';
      saveBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
      saveBtn.setAttribute('data-action', 'submit-payment-schedule');
      saveBtn.textContent = 'Lưu lịch thanh toán';
      actions.append(cancelBtn, saveBtn);

      let scheduleSaving = false;

      const syncScheduleSummary = () => {
        const evalRes = validatePaymentScheduleAgainstRemaining({
          schedules: draftRows.map((r) => ({ amount: r.amountVnd })),
          remainingPayable
        });
        remPayValEl.textContent = formatVnd(evalRes.remainingPayable);
        schedTotalValEl.textContent = formatVnd(evalRes.scheduledTotal);
        schedTotalValEl.classList.toggle('is-danger', evalRes.isOverLimit);
        unschedValEl.textContent = evalRes.isOverLimit
          ? `Vượt ${formatVnd(evalRes.overAmount)}`
          : formatVnd(Math.max(0, evalRes.unscheduledRemaining));
        unschedValEl.classList.toggle('is-danger', evalRes.isOverLimit);
        summaryBar.classList.toggle('is-over-limit', evalRes.isOverLimit);
        if (evalRes.isOverLimit) {
          overWarnBox.textContent = evalRes.warningMessage;
          overWarnBox.hidden = false;
        } else {
          overWarnBox.textContent = '';
          overWarnBox.hidden = true;
        }
        saveBtn.disabled = Boolean(scheduleSaving || evalRes.isOverLimit || !evalRes.canSave);
        return evalRes;
      };

      const renderDraftRows = () => {
        rowsHost.innerHTML = '';
        draftRows.forEach((r, idx) => {
          const row = doc.createElement('div');
          row.className = 'ops-pay-sched-row ops-pay-sched-grid-row';
          row.setAttribute('data-schedule-draft-row', String(idx));

          const lblInp = doc.createElement('input');
          lblInp.type = 'text';
          lblInp.className = 'ops-input ops-pay-sched-label';
          lblInp.setAttribute('data-field', 'schedule-label');
          lblInp.setAttribute('aria-label', `Đợt ${idx + 1}`);
          lblInp.placeholder = `Đợt ${idx + 1}`;
          lblInp.value = r.label || `Đợt ${idx + 1}`;
          lblInp.addEventListener('input', () => { r.label = lblInp.value; });

          const dateInp = doc.createElement('input');
          dateInp.type = 'text';
          dateInp.inputMode = 'numeric';
          dateInp.className = 'ops-input ops-pay-sched-date';
          dateInp.setAttribute('data-field', 'schedule-due-date');
          dateInp.setAttribute('aria-label', 'Ngày thanh toán (dd/mm/yyyy)');
          dateInp.placeholder = 'dd/mm/yyyy';
          dateInp.value = r.dueDateText || formatScheduleDateDdMmYyyy(r.dueDate || '');
          const syncDateVal = () => {
            r.dueDateText = dateInp.value;
            const parsedIso = parseDateDdMmYyyyToIso(dateInp.value);
            r.dueDate = parsedIso;
          };
          dateInp.addEventListener('input', syncDateVal);
          dateInp.addEventListener('blur', () => {
            syncDateVal();
            if (r.dueDate) {
              const formatted = formatScheduleDateDdMmYyyy(r.dueDate);
              r.dueDateText = formatted;
              dateInp.value = formatted;
            }
          });

          const amtInp = doc.createElement('input');
          amtInp.type = 'text';
          amtInp.inputMode = 'numeric';
          amtInp.className = 'ops-input ops-pay-sched-amount';
          amtInp.setAttribute('data-field', 'schedule-amount');
          amtInp.setAttribute('aria-label', 'Số tiền');
          amtInp.placeholder = '0';
          amtInp.value = r.amountRaw !== undefined
            ? r.amountRaw
            : (r.amountVnd > 0 ? formatVndNumberDots(r.amountVnd) : '');
          amtInp.addEventListener('input', () => {
            const rawStr = amtInp.value;
            r.amountRaw = rawStr;
            const parsed = parseVndDots(rawStr);
            if (parsed !== null && parsed >= 0) {
              r.amountVnd = parsed;
              const formatted = parsed > 0 ? formatVndNumberDots(parsed) : (rawStr.trim() === '0' ? '0' : '');
              if (formatted && amtInp.value !== formatted) {
                amtInp.value = formatted;
                r.amountRaw = formatted;
              }
            } else if (!rawStr.trim()) {
              r.amountVnd = 0;
            }
            syncScheduleSummary();
          });
          amtInp.addEventListener('blur', () => {
            const parsed = parseVndDots(amtInp.value);
            if (parsed !== null && parsed > 0) {
              r.amountVnd = parsed;
              r.amountRaw = formatVndNumberDots(parsed);
              amtInp.value = r.amountRaw;
            } else {
              r.amountVnd = 0;
              r.amountRaw = '';
              amtInp.value = '';
            }
            syncScheduleSummary();
          });

          const noteInp = doc.createElement('input');
          noteInp.type = 'text';
          noteInp.className = 'ops-input ops-pay-sched-note';
          noteInp.setAttribute('data-field', 'schedule-note');
          noteInp.setAttribute('aria-label', 'Ghi chú');
          noteInp.placeholder = 'Ghi chú đợt';
          noteInp.value = r.note || '';
          noteInp.addEventListener('input', () => { r.note = noteInp.value; });

          const rmBtn = doc.createElement('button');
          rmBtn.type = 'button';
          rmBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm ops-pay-sched-rm';
          rmBtn.setAttribute('data-action', 'remove-schedule-installment');
          rmBtn.setAttribute('aria-label', `Xóa đợt ${idx + 1}`);
          rmBtn.textContent = '\u00d7';
          rmBtn.disabled = draftRows.length <= 1;
          rmBtn.addEventListener('click', () => {
            if (draftRows.length <= 1) return;
            draftRows.splice(idx, 1);
            renderDraftRows();
            syncScheduleSummary();
          });

          const line1 = doc.createElement('div');
          line1.className = 'ops-pay-sched-line1';
          const line2 = doc.createElement('div');
          line2.className = 'ops-pay-sched-line2';
          line1.append(lblInp, dateInp, amtInp);
          line2.append(noteInp, rmBtn);
          row.append(line1, line2);
          rowsHost.appendChild(row);
        });
      };
      renderDraftRows();
      syncScheduleSummary();

      const addRowBtn = doc.createElement('button');
      addRowBtn.type = 'button';
      addRowBtn.className = 'ops-btn ops-btn-outline ops-btn-sm ops-pay-sched-add-btn';
      addRowBtn.setAttribute('data-action', 'add-schedule-installment');
      addRowBtn.textContent = '+ Thêm đợt thanh toán';
      addRowBtn.addEventListener('click', () => {
        draftRows.push({
          id: `ps_${draftRows.length + 1}`,
          label: `Đợt ${draftRows.length + 1}`,
          dueDate: '',
          dueDateText: '',
          amountVnd: 0,
          amountRaw: '',
          note: ''
        });
        renderDraftRows();
        syncScheduleSummary();
        if (typeof rowsHost.scrollTop === 'number') {
          rowsHost.scrollTop = rowsHost.scrollHeight || 0;
        }
      });

      form.append(colHead, rowsHost, addRowBtn, summaryBar, overWarnBox, errBox, actions);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        errBox.hidden = true;
        const evalRes = syncScheduleSummary();
        if (evalRes.isOverLimit) {
          errBox.textContent = evalRes.warningMessage;
          errBox.hidden = false;
          return;
        }
        const clean = [];
        for (let i = 0; i < draftRows.length; i += 1) {
          const r = draftRows[i];
          const iso = parseDateDdMmYyyyToIso(r.dueDateText || r.dueDate || '');
          if (!iso) {
            if (r.amountVnd > 0 || String(r.dueDateText || '').trim()) {
              errBox.textContent = `Đợt ${i + 1}: Ngày thanh toán phải đúng định dạng dd/mm/yyyy (VD: 30/12/2026).`;
              errBox.hidden = false;
              return;
            }
            continue;
          }
          clean.push({
            id: r.id || `ps_${i + 1}`,
            label: String(r.label || `Đợt ${i + 1}`).trim(),
            dueDate: iso,
            amountVnd: Math.max(0, Math.round(Number(r.amountVnd) || 0)),
            note: String(r.note || '').trim()
          });
        }
        if (!clean.length) {
          errBox.textContent = 'Vui lòng nhập ít nhất 1 đợt có ngày thanh toán hợp lệ (dd/mm/yyyy).';
          errBox.hidden = false;
          return;
        }
        const finalCheck = validatePaymentScheduleAgainstRemaining({
          schedules: clean.map((r) => ({ amount: r.amountVnd })),
          remainingPayable
        });
        if (finalCheck.isOverLimit) {
          syncScheduleSummary();
          return;
        }
        scheduleSaving = true;
        saveBtn.disabled = true;
        try {
          if (typeof ctx.client?.savePaymentSchedule !== 'function') {
            throw new Error('Chưa kết nối API lưu lịch thanh toán.');
          }
          const res = await ctx.client.savePaymentSchedule(order.orderCode, {
            schedules: clean,
            paymentScheduleBasis: 'remaining_payable'
          });
          paymentSchedules = Array.isArray(res?.paymentSchedules) ? res.paymentSchedules : clean;
          order.paymentSchedules = paymentSchedules;
          order.nextPaymentDueDate = String(res?.nextPaymentDueDate || '');
          ctx.onToast?.('Đã lưu lịch thanh toán NCC.', 'success');
          close();
          renderAll();
        } catch (err) {
          errBox.textContent = err?.message || 'Không thể lưu lịch thanh toán.';
          errBox.hidden = false;
          scheduleSaving = false;
          syncScheduleSummary();
        }
      });

      modal.append(head, form);
    });
  }

  function openCreateCustomerModal() {
    if (!order || isPersonaReadOnlyActor() || isPaymentAccountantRestricted() || order.isLocked === true) return;
    showModal((modal, close) => {
      modal.classList.add('ops-od-v62-create-cust-modal');
      modal.setAttribute('data-create-customer-modal', 'true');

      const head = doc.createElement('div');
      head.className = 'ops-modal-head';
      const title = doc.createElement('h3');
      title.className = 'ops-modal-title';
      title.style.color = '#134E3A';
      title.textContent = 'Tạo khách mới';
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-modal-close';
      closeBtn.setAttribute('aria-label', 'Đóng');
      closeBtn.textContent = '\u00d7';
      closeBtn.addEventListener('click', close);
      head.append(title, closeBtn);

      const form = doc.createElement('form');
      form.className = 'ops-form-stack';
      form.setAttribute('data-create-customer-form', 'true');

      const grid = doc.createElement('div');
      grid.className = 'ops-od-v62-cc-grid';

      const mkField = (cls, labelText, required = false) => {
        const box = doc.createElement('label');
        box.className = `ops-field ${cls}`;
        const lbl = doc.createElement('span');
        lbl.className = 'ops-label';
        lbl.textContent = labelText;
        if (required) appendReqStar(doc, lbl);
        box.appendChild(lbl);
        return box;
      };

      // 1. Loại khách *
      const fType = mkField('ops-od-v62-cc-type', 'Loại khách', true);
      const selType = doc.createElement('select');
      selType.className = 'ops-select';
      selType.setAttribute('data-cc-field', 'customerType');
      const oRet = doc.createElement('option');
      oRet.value = 'RETAIL';
      oRet.textContent = 'Khách lẻ';
      const oCtv = doc.createElement('option');
      oCtv.value = 'CTV';
      oCtv.textContent = 'CTV/Đại lý';
      selType.append(oRet, oCtv);
      selType.value = customerInlineDraft.customerMode === 'CTV_AGENCY' ? 'CTV' : 'RETAIL';
      fType.appendChild(selType);

      // 2. Tên khách *
      const fName = mkField('ops-od-v62-cc-name', 'Tên khách', true);
      const inpName = doc.createElement('input');
      inpName.type = 'text';
      inpName.className = 'ops-input';
      inpName.setAttribute('data-cc-field', 'name');
      inpName.placeholder = 'Nguyễn Minh Anh';
      fName.appendChild(inpName);

      // 3. Điện thoại *
      const fPhone = mkField('ops-od-v62-cc-phone', 'Điện thoại', true);
      const inpPhone = doc.createElement('input');
      inpPhone.type = 'tel';
      inpPhone.className = 'ops-input';
      inpPhone.setAttribute('data-cc-field', 'phone');
      inpPhone.placeholder = 'Nhập SĐT';
      fPhone.appendChild(inpPhone);

      // 4. Nguồn khách * (6 canonical sources, NO 'Tất cả')
      const fSrc = mkField('ops-od-v62-cc-source', 'Nguồn khách', true);
      const selSrc = doc.createElement('select');
      selSrc.className = 'ops-select ops-od-v62-source-select';
      selSrc.setAttribute('data-cc-field', 'customerSource');
      const optBlank = doc.createElement('option');
      optBlank.value = '';
      optBlank.textContent = 'Chọn nguồn khách';
      selSrc.appendChild(optBlank);
      for (const s of OPS_CUSTOMER_SOURCES_6) {
        const opt = doc.createElement('option');
        opt.value = s.key;
        opt.textContent = s.label;
        selSrc.appendChild(opt);
      }
      selSrc.value = normalizeOrderCustomerSourceKey(customerInlineDraft.customerSource) || '';
      selSrc.classList.toggle('is-empty', !selSrc.value);
      selSrc.addEventListener('change', () => {
        selSrc.classList.toggle('is-empty', !selSrc.value);
      });
      fSrc.appendChild(selSrc);

      // 5. Email (optional)
      const fEmail = mkField('ops-od-v62-cc-email', 'Email', false);
      const inpEmail = doc.createElement('input');
      inpEmail.type = 'email';
      inpEmail.className = 'ops-input';
      inpEmail.setAttribute('data-cc-field', 'email');
      inpEmail.placeholder = 'Nhập email';
      fEmail.appendChild(inpEmail);

      // 6. Ngày sinh (optional, dd/mm/yyyy)
      const fDob = mkField('ops-od-v62-cc-dob', 'Ngày sinh', false);
      const inpDob = doc.createElement('input');
      inpDob.type = 'text';
      inpDob.className = 'ops-input';
      inpDob.setAttribute('data-cc-field', 'birthDate');
      inpDob.placeholder = 'dd/mm/yyyy';
      fDob.appendChild(inpDob);

      grid.append(fType, fName, fPhone, fSrc, fEmail, fDob);

      const reqHint = doc.createElement('div');
      reqHint.style.cssText = 'font-size:12px;color:#9B1D3D;font-weight:600;margin-top:2px;';
      reqHint.textContent = '* Thông tin bắt buộc';

      const dupHint = doc.createElement('div');
      dupHint.className = 'ops-help';
      dupHint.style.marginTop = '0';
      dupHint.textContent = 'Kiểm tra trùng hồ sơ theo số điện thoại trước khi tạo.';

      const dupBox = doc.createElement('div');
      dupBox.className = 'ops-alert ops-alert-amber';
      dupBox.setAttribute('data-cc-duplicate-box', 'true');
      dupBox.hidden = true;

      const errBox = doc.createElement('div');
      errBox.className = 'ops-alert ops-alert-red';
      errBox.setAttribute('data-cc-error-box', 'true');
      errBox.hidden = true;

      const applySelectedCustomerToOrder = (custObj) => {
        if (!custObj || typeof custObj !== 'object') return;
        const nextMode = normalizeCustomerModeM02(custObj.customerType || custObj.type || selType.value);
        const cId = String(custObj.customerId || custObj.id || custObj.ctvId || '').trim();
        const cName = String(custObj.aliasName || custObj.displayName || custObj.officialName || custObj.name || custObj.ctvName || inpName.value).trim();
        const cPhone = String(custObj.phone || inpPhone.value).trim();
        const cCode = String(custObj.profileCode || custObj.customerCode || '').trim();
        const cSrc = normalizeOrderCustomerSourceKey(custObj.customerSource || custObj.sourceChannel || custObj.customerSourceLabel || custObj.sourceLabel || '');

        customerInlineDraft.customerMode = nextMode;
        customerInlineDraft.customerType = nextMode === 'CTV_AGENCY' ? 'CTV' : 'RETAIL';
        if (nextMode === 'CTV_AGENCY') {
          customerInlineDraft.retailCustomerId = '';
          customerInlineDraft.retailCustomerName = '';
          customerInlineDraft.retailProfileCode = '';
          customerInlineDraft.partnerCustomerId = cId;
          customerInlineDraft.customerId = cId;
          customerInlineDraft.ctvId = String(custObj.ctvId || cId).trim();
          customerInlineDraft.ctvName = cName;
          customerInlineDraft.ctvProfileCode = cCode;
        } else {
          customerInlineDraft.partnerCustomerId = '';
          customerInlineDraft.agencyId = '';
          customerInlineDraft.ctvId = '';
          customerInlineDraft.ctvUid = '';
          customerInlineDraft.ctvName = '';
          customerInlineDraft.ctvProfileCode = '';
          customerInlineDraft.retailCustomerId = cId;
          customerInlineDraft.customerId = cId;
          customerInlineDraft.retailCustomerName = cName;
          customerInlineDraft.retailProfileCode = cCode;
          customerInlineDraft.guestRepName = cName;
        }
        if (cPhone) customerInlineDraft.guestPhone = cPhone;
        customerInlineDraft.customerSource = cSrc;
        customerInlineDraft.customerSourceTouched = true;
        customerInlineDraft.customerSourceMissing = !cSrc;
        if (!cSrc) {
          ctx.onToast?.(MISSING_CUSTOMER_SOURCE_REMINDER, 'warn');
        }
        customerInlineDirty = true;
        close();
        renderAll();
      };

      const showDuplicateMatch = (existingOrList, headline = '') => {
        const list = Array.isArray(existingOrList)
          ? existingOrList.filter((x) => x && typeof x === 'object')
          : (existingOrList && typeof existingOrList === 'object' ? [existingOrList] : []);
        if (!list.length) return;
        dupBox.innerHTML = '';
        if (list.length === 1) {
          const existingCust = list[0];
          const exName = String(existingCust.aliasName || existingCust.displayName || existingCust.officialName || existingCust.name || existingCust.ctvName || 'Khách đã có').trim();
          const exCode = String(existingCust.profileCode || existingCust.customerCode || '').trim();
          const exPhone = String(existingCust.phone || inpPhone.value).trim();
          const msg = doc.createElement('div');
          msg.textContent = headline || `Số điện thoại ${exPhone} đã tồn tại hồ sơ: ${exName}${exCode ? ` (${exCode})` : ''}. Không tạo trùng hồ sơ.`;
          const useBtn = doc.createElement('button');
          useBtn.type = 'button';
          useBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
          useBtn.style.marginTop = '6px';
          useBtn.setAttribute('data-action', 'use-existing-duplicate-customer');
          useBtn.textContent = 'Dùng hồ sơ này';
          useBtn.addEventListener('click', () => {
            applySelectedCustomerToOrder(existingCust);
            ctx.onToast?.(`Đã chọn hồ sơ khách "${exName}" vào đơn.`, 'success');
          });
          dupBox.append(msg, useBtn);
        } else {
          const titleMsg = doc.createElement('div');
          titleMsg.style.fontWeight = '700';
          titleMsg.textContent = headline || `Số điện thoại ${inpPhone.value.trim()} đã tồn tại trong danh sách — chọn dùng hồ sơ cũ:`;
          dupBox.appendChild(titleMsg);
          for (const existingCust of list) {
            const row = doc.createElement('div');
            row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px;';
            const exName = String(existingCust.aliasName || existingCust.displayName || existingCust.officialName || existingCust.name || existingCust.ctvName || 'Khách đã có').trim();
            const exCode = String(existingCust.profileCode || existingCust.customerCode || '').trim();
            const exPhone = String(existingCust.phone || inpPhone.value).trim();
            const info = doc.createElement('span');
            info.style.fontSize = '12.5px';
            info.textContent = `${exName}${exCode ? ` (${exCode})` : ''} · ${exPhone}`;
            const useBtn = doc.createElement('button');
            useBtn.type = 'button';
            useBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
            useBtn.setAttribute('data-action', 'use-existing-duplicate-customer');
            useBtn.textContent = 'Dùng hồ sơ này';
            useBtn.addEventListener('click', () => {
              applySelectedCustomerToOrder(existingCust);
              ctx.onToast?.(`Đã chọn hồ sơ khách "${exName}" vào đơn.`, 'success');
            });
            row.append(info, useBtn);
            dupBox.appendChild(row);
          }
        }
        dupBox.hidden = false;
      };

      const extractDuplicateMatches = (obj) => {
        if (!obj || typeof obj !== 'object') return [];
        const pl = obj.payload && typeof obj.payload === 'object' ? obj.payload : obj;
        if (Array.isArray(pl.existingCustomers) && pl.existingCustomers.length) return pl.existingCustomers;
        if (Array.isArray(obj.existingCustomers) && obj.existingCustomers.length) return obj.existingCustomers;
        if (Array.isArray(pl.matches) && pl.matches.length) return pl.matches;
        if (Array.isArray(obj.matches) && obj.matches.length) return obj.matches;
        const single = pl.existingCustomer || obj.existingCustomer || null;
        return single && typeof single === 'object' ? [single] : [];
      };

      const isNetworkOr5xxError = (e) => {
        const st = Number(e?.status || e?.statusCode || e?.payload?.status || 0);
        if (st >= 500) return true;
        if (st > 0 && st < 500) return false;
        const msg = String(e?.message || '');
        return /failed to fetch|networkerror|network request failed|load failed|timeout|timed out|econnrefused|offline/i.test(msg);
      };

      const actions = doc.createElement('div');
      actions.className = 'ops-fin-modal-actions';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
      cancelBtn.textContent = 'Hủy';
      cancelBtn.addEventListener('click', close);
      const submitBtn = doc.createElement('button');
      submitBtn.type = 'submit';
      submitBtn.className = 'ops-btn ops-btn-primary ops-btn-sm ops-od-v62-cc-submit-btn';
      submitBtn.setAttribute('data-action', 'submit-create-customer');
      submitBtn.textContent = 'Tạo khách';
      actions.append(cancelBtn, submitBtn);

      let saving = false;
      form.append(grid, reqHint, dupHint, dupBox, errBox, actions);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (saving || destroyed) return;
        errBox.hidden = true;
        dupBox.hidden = true;

        const cType = String(selType.value || '').trim();
        const cName = String(inpName.value || '').trim();
        const cPhone = String(inpPhone.value || '').trim();
        const phoneDigits = cPhone.replace(/\D+/g, '');
        const cSrcKey = normalizeOrderCustomerSourceKey(selSrc.value);
        const cEmail = String(inpEmail.value || '').trim();
        const cDobRaw = String(inpDob.value || '').trim();
        const cDobIso = cDobRaw ? parseDateDdMmYyyyToIso(cDobRaw) : '';

        if (!cType) {
          errBox.textContent = 'Vui lòng chọn Loại khách hàng.';
          errBox.hidden = false;
          return;
        }
        if (!cName) {
          errBox.textContent = 'Vui lòng nhập Tên khách hàng.';
          errBox.hidden = false;
          return;
        }
        if (phoneDigits.length < 8) {
          errBox.textContent = 'Vui lòng nhập Số điện thoại hợp lệ (tối thiểu 8 chữ số).';
          errBox.hidden = false;
          return;
        }
        if (!cSrcKey) {
          errBox.textContent = 'Vui lòng chọn Nguồn khách hàng (1 trong 6 nguồn chuẩn).';
          errBox.hidden = false;
          return;
        }
        if (cDobRaw && !cDobIso) {
          errBox.textContent = 'Ngày sinh phải đúng định dạng dd/mm/yyyy.';
          errBox.hidden = false;
          return;
        }

        saving = true;
        submitBtn.disabled = true;
        submitBtn.textContent = 'Đang tạo...';
        try {
          // 1. Pre-check duplicate phone in CRM
          const checkDupFn = typeof ctx.client?.searchCustomers === 'function'
            ? () => ctx.client.searchCustomers(phoneDigits, { limit: 20 })
            : (typeof ctx.client?.listCustomers === 'function'
              ? () => ctx.client.listCustomers({ q: phoneDigits, limit: 20 })
              : null);
          if (checkDupFn) {
            let dupRes = null;
            try {
              dupRes = await checkDupFn();
            } catch (searchErr) {
              if (destroyed) return;
              const searchMatches = extractDuplicateMatches(searchErr);
              if (searchMatches.length) {
                showDuplicateMatch(searchMatches, searchErr?.message || '');
                return;
              }
              if (!isNetworkOr5xxError(searchErr)) {
                errBox.textContent = searchErr?.message || searchErr?.payload?.message || searchErr?.payload?.error || 'Không thể kiểm tra trùng số điện thoại khách hàng.';
                errBox.hidden = false;
                return;
              }
            }
            if (destroyed) return;
            if (dupRes && dupRes.ok === false) {
              const dupErrMatches = extractDuplicateMatches(dupRes);
              if (dupErrMatches.length) {
                showDuplicateMatch(dupErrMatches, dupRes?.message || '');
                return;
              }
              errBox.textContent = dupRes?.message || dupRes?.error || 'Không thể kiểm tra trùng số điện thoại khách hàng.';
              errBox.hidden = false;
              return;
            }
            if (dupRes) {
              const dupRows = Array.isArray(dupRes)
                ? dupRes
                : (Array.isArray(dupRes?.customers) ? dupRes.customers : (Array.isArray(dupRes?.items) ? dupRes.items : []));
              const normTail = phoneDigits.length >= 9 ? phoneDigits.slice(-9) : phoneDigits;
              const hit = dupRows.find((row) => {
                if (!row || typeof row !== 'object') return false;
                const phones = [
                  String(row.phone || ''),
                  ...(Array.isArray(row.phones) ? row.phones.map((p) => (typeof p === 'string' ? p : `${p?.raw || ''} ${p?.digits || ''}`)) : [])
                ];
                return phones.some((ph) => {
                  const d = String(ph || '').replace(/\D+/g, '');
                  return d.length >= 8 && (d === phoneDigits || (normTail.length >= 9 && d.endsWith(normTail)));
                });
              });
              if (hit) {
                showDuplicateMatch(hit);
                return;
              }
            }
          }

          // 2. Create customer via API
          const createFn = typeof ctx.client?.createCrmCustomer === 'function'
            ? (p) => ctx.client.createCrmCustomer(p)
            : (typeof ctx.client?.createCustomer === 'function'
              ? (p) => ctx.client.createCustomer(p)
              : null);
          if (!createFn) {
            throw new Error('Chưa kết nối API tạo khách hàng mới.');
          }
          const srcLabel = getOrderCustomerSourceLabel(cSrcKey);
          const payload = {
            strictRequired: true,
            customerType: cType,
            name: cName,
            aliasName: cName,
            officialName: cName,
            phone: cPhone,
            customerSource: cSrcKey,
            sourceChannel: cSrcKey,
            sourceLabel: srcLabel,
            ...(cEmail ? { email: cEmail } : {}),
            ...(cDobIso ? { birthDate: cDobIso } : {})
          };
          const res = await createFn(payload);
          if (destroyed) return;
          const resMatches = extractDuplicateMatches(res);
          if (res?.duplicate === true || resMatches.length > 0) {
            if (resMatches.length) {
              showDuplicateMatch(resMatches, res?.message || '');
            } else {
              errBox.textContent = res?.message || 'Số điện thoại đã tồn tại trong danh sách khách hàng.';
              errBox.hidden = false;
            }
            return;
          }
          const rawCreated = res?.customer || res?.profile || res?.data || {};
          const created = {
            ...payload,
            ...rawCreated,
            customerId: rawCreated?.customerId || rawCreated?.id || res?.customerId || `cus_${Date.now()}`,
            customerSource: normalizeOrderCustomerSourceKey(rawCreated?.customerSource || rawCreated?.sourceChannel || cSrcKey) || cSrcKey
          };
          applySelectedCustomerToOrder(created);
          ctx.onToast?.(`Đã tạo khách mới "${cName}" và chọn vào đơn.`, 'success');
        } catch (err) {
          if (destroyed) return;
          const errCode = String(err?.code || err?.payload?.code || err?.payload?.error || '').toUpperCase();
          const dupMatches = extractDuplicateMatches(err);
          const isDup = (
            err?.status === 409
            || errCode === 'CUSTOMER_ALREADY_IN_YOUR_LIST'
            || errCode.includes('DUPLICATE')
            || dupMatches.length > 0
          );
          if (isDup) {
            if (dupMatches.length) {
              showDuplicateMatch(dupMatches, err?.message || '');
            } else {
              errBox.textContent = err?.message || 'Số điện thoại đã tồn tại trong danh sách khách hàng.';
              errBox.hidden = false;
            }
          } else {
            errBox.textContent = err?.message || 'Không thể tạo khách hàng mới.';
            errBox.hidden = false;
          }
        } finally {
          saving = false;
          if (!destroyed) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Tạo khách';
          }
        }
      });

      modal.append(head, form);
    });
  }

  function openDetailCreditOffsetModal() {
    if (!order || !canManagePaymentScheduleActor()) return;
    showModal((modal, close) => {
      const head = doc.createElement('div');
      head.className = 'ops-modal-head';
      const title = doc.createElement('h3');
      title.className = 'ops-modal-title';
      title.textContent = `Đề xuất cấn trừ NCC · ${order.orderCode}`;
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-modal-close';
      closeBtn.textContent = '\u00d7';
      closeBtn.addEventListener('click', close);
      head.append(title, closeBtn);

      const form = doc.createElement('form');
      form.className = 'ops-form-stack';
      form.setAttribute('data-detail-credit-offset-modal', 'true');

      const hint = doc.createElement('div');
      hint.className = 'ops-alert ops-alert-amber';
      hint.textContent = 'Đề xuất cấn trừ sẽ gửi Kế toán tổng hợp (NV005) duyệt. Chưa trừ số dư hay phải chi trước khi được duyệt.';

      const fCredit = doc.createElement('label');
      fCredit.className = 'ops-field';
      const fCreditLbl = doc.createElement('span');
      fCreditLbl.className = 'ops-label';
      fCreditLbl.textContent = 'Mã khoản dư NCC (Credit ID / Code) *';
      const creditInp = doc.createElement('input');
      creditInp.type = 'text';
      creditInp.className = 'ops-input';
      creditInp.setAttribute('data-field', 'offset-credit-id');
      creditInp.placeholder = 'VD: CT000001';
      fCredit.append(fCreditLbl, creditInp);

      const fAmt = doc.createElement('label');
      fAmt.className = 'ops-field';
      const fAmtLbl = doc.createElement('span');
      fAmtLbl.className = 'ops-label';
      fAmtLbl.textContent = 'Số tiền đề xuất cấn trừ (VND) *';
      const amtInp = doc.createElement('input');
      amtInp.type = 'number';
      amtInp.min = '1';
      amtInp.className = 'ops-input';
      amtInp.setAttribute('data-field', 'offset-amount-vnd');
      const remPay = Math.max(0, Math.round((Number(order.totalPayable) || 0) - (Number(order.actualPaid) || 0)));
      amtInp.value = remPay > 0 ? String(remPay) : '';
      fAmt.append(fAmtLbl, amtInp);

      const fNote = doc.createElement('label');
      fNote.className = 'ops-field';
      const fNoteLbl = doc.createElement('span');
      fNoteLbl.className = 'ops-label';
      fNoteLbl.textContent = 'Ghi chú gửi NV005 duyệt';
      const noteInp = doc.createElement('input');
      noteInp.type = 'text';
      noteInp.className = 'ops-input';
      noteInp.setAttribute('data-field', 'offset-note');
      fNote.append(fNoteLbl, noteInp);

      const errBox = doc.createElement('div');
      errBox.className = 'ops-alert ops-alert-red';
      errBox.hidden = true;

      const actions = doc.createElement('div');
      actions.className = 'ops-fin-modal-actions';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
      cancelBtn.textContent = 'Hủy';
      cancelBtn.addEventListener('click', close);
      const saveBtn = doc.createElement('button');
      saveBtn.type = 'submit';
      saveBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
      saveBtn.setAttribute('data-action', 'submit-credit-offset');
      saveBtn.textContent = 'Gửi NV005 duyệt cấn trừ';
      actions.append(cancelBtn, saveBtn);

      form.append(hint, fCredit, fAmt, fNote, errBox, actions);
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        errBox.hidden = true;
        const creditId = creditInp.value.trim().toUpperCase();
        const amountVnd = Math.round(Number(amtInp.value) || 0);
        if (!creditId || amountVnd <= 0) {
          errBox.textContent = 'Vui lòng nhập mã khoản dư NCC và số tiền đề xuất > 0.';
          errBox.hidden = false;
          return;
        }
        saveBtn.disabled = true;
        try {
          const fn = ctx.client?.proposeCreditOffset || ctx.client?.proposeSupplierCreditOffset;
          if (typeof fn !== 'function') throw new Error('Chưa kết nối API đề xuất cấn trừ NCC.');
          const res = await fn.call(ctx.client, {
            creditId,
            targetOrderCode: order.orderCode,
            targetSupplierCode: order.primarySupplierCode || order.supplierCode || '',
            amountVnd,
            note: noteInp.value.trim()
          });
          creditOffsetProposals = [
            {
              proposalId: res?.proposalId || `CTOFF_${Date.now()}`,
              creditCode: creditId,
              amountVnd,
              status: 'pending_approval',
              note: noteInp.value.trim(),
              createdAt: new Date().toISOString()
            },
            ...creditOffsetProposals
          ];
          order.hasPendingCreditOffset = true;
          ctx.onToast?.('Đã gửi đề xuất cấn trừ tới Kế toán tổng hợp (NV005) duyệt.', 'success');
          close();
          renderAll();
        } catch (err) {
          errBox.textContent = err?.message || 'Không thể gửi đề xuất cấn trừ.';
          errBox.hidden = false;
          saveBtn.disabled = false;
        }
      });

      modal.append(head, form);
    });
  }

  function buildPaymentSchedulesAndOffsetSection() {
    const showBlock = isPaymentAccountantActor()
      || canManagePaymentScheduleActor()
      || paymentSchedules.length > 0
      || creditOffsetProposals.length > 0;
    if (!showBlock || !order) return null;

    const container = doc.createElement('div');
    container.style.cssText = 'display:flex;flex-direction:column;gap:12px';

    // A. Payment Schedules (multi-installment FIFO)
    const schedCard = doc.createElement('section');
    schedCard.className = 'ops-linked-vouchers-card';
    schedCard.style.marginBottom = '0';
    schedCard.setAttribute('data-ops-payment-schedules-section', 'true');

    const sHead = doc.createElement('div');
    sHead.className = 'ops-linked-vouchers-head';
    const sLeft = doc.createElement('div');
    sLeft.style.cssText = 'display:flex;align-items:center;flex-wrap:wrap;gap:8px';
    const sTitle = doc.createElement('h2');
    sTitle.className = 'ops-section-title';
    sTitle.style.margin = '0';
    sTitle.textContent = `Lịch thanh toán NCC (${paymentSchedules.length} đợt)`;
    const tp = Math.max(0, Math.round(Number(order.totalPayable) || 0));
    const ap = Math.max(0, Math.round(Number(order.actualPaid) || 0));
    const offApp = Math.max(0, Math.round(Number(order.supplierCreditOffsetApprovedVnd ?? order.supplierCreditOffsetVnd) || 0));
    const dueSummary = (tp > 0 && (ap + offApp) >= tp)
      ? 'Đã đủ'
      : (order.nextPaymentDueDate ? `Hạn gần nhất: ${formatDateDdMmYyyy(order.nextPaymentDueDate)}` : 'Chưa có hạn');
    const duePill = doc.createElement('span');
    duePill.className = 'ops-linked-v-pill';
    duePill.setAttribute('data-detail-next-due', dueSummary);
    duePill.textContent = dueSummary;
    sLeft.append(sTitle, duePill);

    const sRight = doc.createElement('div');
    if (canManagePaymentScheduleActor() && !order.isLocked && order.status !== 'cancelled' && !order.isDeleted) {
      const btnSched = doc.createElement('button');
      btnSched.type = 'button';
      btnSched.className = 'ops-btn ops-btn-outline ops-btn-sm';
      btnSched.setAttribute('data-action', 'open-detail-payment-schedule');
      btnSched.textContent = 'Đặt lịch thanh toán';
      btnSched.addEventListener('click', openDetailPaymentScheduleModal);
      sRight.appendChild(btnSched);
    }
    sHead.append(sLeft, sRight);
    schedCard.appendChild(sHead);

    if (paymentSchedules.length === 0) {
      const emp = doc.createElement('div');
      emp.className = 'ops-help';
      emp.textContent = 'Chưa có lịch thanh toán nhiều đợt cho đơn này.';
      schedCard.appendChild(emp);
    } else {
      const list = doc.createElement('div');
      list.className = 'ops-linked-v-list';
      paymentSchedules.forEach((ps, idx) => {
        const row = doc.createElement('div');
        row.className = 'ops-linked-v-row';
        row.setAttribute('data-payment-schedule-row', String(ps.id || idx));
        const info = doc.createElement('div');
        info.className = 'ops-linked-v-info';
        const lbl = doc.createElement('strong');
        lbl.textContent = ps.label || `Đợt ${idx + 1}`;
        const dateEl = doc.createElement('span');
        dateEl.textContent = formatDateDdMmYyyy(ps.dueDate) || String(ps.dueDate || '—');
        const amtEl = doc.createElement('span');
        amtEl.className = 'ops-linked-v-amt';
        amtEl.textContent = formatVnd(ps.amountVnd ?? ps.amount ?? 0);
        const stNorm = String(ps.status || 'pending').toLowerCase();
        const stPill = doc.createElement('span');
        stPill.className = 'ops-linked-v-pill';
        stPill.setAttribute('data-schedule-status', stNorm);
        stPill.textContent = stNorm === 'paid' || stNorm === 'completed'
          ? 'Đã chi đủ'
          : (stNorm === 'partial' ? 'Chi một phần' : 'Chưa chi');
        info.append(lbl, dateEl, amtEl, stPill);
        if (ps.note) {
          const noteEl = doc.createElement('span');
          noteEl.className = 'ops-linked-v-meta';
          noteEl.textContent = String(ps.note);
          info.appendChild(noteEl);
        }
        row.appendChild(info);
        list.appendChild(row);
      });
      schedCard.appendChild(list);
    }
    container.appendChild(schedCard);

    // B. Credit Offset Proposals (pending NV005 approval status)
    if (creditOffsetProposals.length > 0 || isPaymentAccountantActor()) {
      const offCard = doc.createElement('section');
      offCard.className = 'ops-linked-vouchers-card';
      offCard.style.marginBottom = '0';
      offCard.setAttribute('data-ops-credit-offset-section', 'true');

      const oHead = doc.createElement('div');
      oHead.className = 'ops-linked-vouchers-head';
      const oTitle = doc.createElement('h2');
      oTitle.className = 'ops-section-title';
      oTitle.style.margin = '0';
      oTitle.textContent = `Đề xuất cấn trừ NCC (${creditOffsetProposals.length})`;
      oHead.appendChild(oTitle);
      if (canManagePaymentScheduleActor() && !order.isLocked && order.status !== 'cancelled' && !order.isDeleted) {
        const btnOff = doc.createElement('button');
        btnOff.type = 'button';
        btnOff.className = 'ops-btn ops-btn-outline ops-btn-sm';
        btnOff.setAttribute('data-action', 'open-detail-credit-offset');
        btnOff.textContent = 'Đề xuất cấn trừ';
        btnOff.addEventListener('click', openDetailCreditOffsetModal);
        oHead.appendChild(btnOff);
      }
      offCard.appendChild(oHead);

      if (creditOffsetProposals.length === 0) {
        const emp = doc.createElement('div');
        emp.className = 'ops-help';
        emp.textContent = 'Chưa có đề xuất cấn trừ NCC nào cho đơn này.';
        offCard.appendChild(emp);
      } else {
        const list = doc.createElement('div');
        list.className = 'ops-linked-v-list';
        for (const prop of creditOffsetProposals) {
          const stNorm = String(prop.status || 'pending_approval').toLowerCase();
          const row = doc.createElement('div');
          row.className = 'ops-linked-v-row';
          row.setAttribute('data-credit-offset-proposal-row', String(prop.proposalId || prop.id || ''));
          row.setAttribute('data-credit-offset-status', stNorm);
          const info = doc.createElement('div');
          info.className = 'ops-linked-v-info';
          const codeEl = doc.createElement('strong');
          codeEl.textContent = String(prop.creditCode || prop.creditId || prop.proposalId || 'Cấn trừ');
          const amtEl = doc.createElement('span');
          amtEl.className = 'ops-linked-v-amt';
          amtEl.textContent = formatVnd(prop.amountVnd || 0);
          const badge = doc.createElement('span');
          badge.className = 'ops-linked-v-pill';
          badge.style.cssText = stNorm === 'approved'
            ? 'background:#DCFCE7;color:#166534;border:1px solid #86EFAC;'
            : (stNorm === 'rejected'
                ? 'background:#FEE2E2;color:#B91C1C;border:1px solid #FCA5A5;'
                : 'background:#FEF3C7;color:#B45309;border:1px solid #F59E0B;');
          badge.textContent = stNorm === 'approved'
            ? 'Đã duyệt cấn trừ'
            : (stNorm === 'rejected' ? 'Từ chối cấn trừ' : 'Chờ duyệt cấn trừ (NV005)');
          const metaEl = doc.createElement('span');
          metaEl.className = 'ops-linked-v-meta';
          metaEl.textContent = stNorm === 'pending_approval'
            ? `Chưa trừ số dư/phải chi trước khi NV005 duyệt${prop.note ? ` · ${prop.note}` : ''}`
            : String(prop.note || '');
          info.append(codeEl, amtEl, badge, metaEl);
          row.appendChild(info);
          list.appendChild(row);
        }
        offCard.appendChild(list);
      }
      container.appendChild(offCard);
    }

    return container;
  }

  function openReceivableMismatchModal({ currentRec, nextDetailSellingTotal, onConfirm, onCancel }) {
    const diff = nextDetailSellingTotal - currentRec;
    const adjVnd = currentRec - nextDetailSellingTotal;
    const diffSignedStr = `${diff >= 0 ? '+' : '-'}${formatVnd(Math.abs(diff))}`;
    const adjSignedStr = `${adjVnd >= 0 ? '+' : '-'}${formatVnd(Math.abs(adjVnd))}`;
    const defaultNote = `Giữ nguyên Tổng phải thu cũ ${formatVnd(currentRec)} so với tổng chi tiết ${formatVnd(nextDetailSellingTotal)} (điều chỉnh ${adjSignedStr})`;

    showModal((modal, close) => {
      modal.setAttribute('data-ops-receivable-diff-modal', 'true');
      const head = doc.createElement('div');
      head.className = 'ops-modal-head';
      const title = doc.createElement('h3');
      title.className = 'ops-modal-title';
      title.textContent = 'Xác nhận chênh lệch Tổng phải thu';
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-modal-close';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', () => {
        close();
        if (typeof onCancel === 'function') onCancel();
      });
      head.append(title, closeBtn);

      const summary = doc.createElement('div');
      summary.className = 'ops-od-diff-summary';
      const mkRow = (lbl, val, strong = false) => {
        const r = doc.createElement('div');
        r.className = 'ops-od-diff-row';
        const s1 = doc.createElement('span');
        s1.textContent = lbl;
        const s2 = doc.createElement(strong ? 'strong' : 'span');
        s2.textContent = val;
        r.append(s1, s2);
        return r;
      };
      summary.append(
        mkRow('Tổng phải thu hiện tại của đơn', formatVnd(currentRec), true),
        mkRow('Tổng giá bán chi tiết mới', formatVnd(nextDetailSellingTotal), true),
        mkRow('Chênh lệch (Chi tiết − Cũ)', diffSignedStr, true)
      );

      const warn = doc.createElement('div');
      warn.className = 'ops-alert ops-alert-amber';
      warn.style.marginBottom = '0';
      warn.textContent = 'Hệ thống không tự áp giảm giá ngầm và không tự sửa Phiếu thu hay Thực thu (actualReceived). Vui lòng chọn rõ 1 phương án xử lý:';

      let chosenMode = 'update_receivable';

      const opt1Card = doc.createElement('label');
      opt1Card.className = 'ops-od-choice-card is-selected';
      const opt1Radio = doc.createElement('input');
      opt1Radio.type = 'radio';
      opt1Radio.name = 'ops-rec-diff-choice';
      opt1Radio.value = 'update_receivable';
      opt1Radio.checked = true;
      const opt1Body = doc.createElement('div');
      const opt1Title = doc.createElement('span');
      opt1Title.className = 'ops-od-choice-title';
      opt1Title.textContent = 'Cập nhật Tổng phải thu theo chi tiết';
      const opt1Desc = doc.createElement('span');
      opt1Desc.className = 'ops-od-choice-desc';
      opt1Desc.textContent = `Cập nhật Tổng phải thu của đơn thành ${formatVnd(nextDetailSellingTotal)}. Phiếu thu và Thực thu giữ nguyên.`;
      opt1Body.append(opt1Title, opt1Desc);
      opt1Card.append(opt1Radio, opt1Body);

      const opt2Card = doc.createElement('label');
      opt2Card.className = 'ops-od-choice-card';
      const opt2Radio = doc.createElement('input');
      opt2Radio.type = 'radio';
      opt2Radio.name = 'ops-rec-diff-choice';
      opt2Radio.value = 'keep_old_with_adjustment';
      const opt2Body = doc.createElement('div');
      const opt2Title = doc.createElement('span');
      opt2Title.className = 'ops-od-choice-title';
      opt2Title.textContent = 'Giữ nguyên Tổng phải thu cũ (tạo khoản điều chỉnh minh bạch)';
      const opt2Desc = doc.createElement('span');
      opt2Desc.className = 'ops-od-choice-desc';
      opt2Desc.textContent = `Giữ nguyên ${formatVnd(currentRec)} và ghi rõ khoản điều chỉnh ${adjSignedStr} kèm ghi chú minh bạch. Phiếu thu và Thực thu giữ nguyên.`;
      opt2Body.append(opt2Title, opt2Desc);
      opt2Card.append(opt2Radio, opt2Body);

      const adjNoteField = doc.createElement('div');
      adjNoteField.className = 'ops-field';
      adjNoteField.hidden = true;
      const adjNoteLbl = doc.createElement('label');
      adjNoteLbl.className = 'ops-label';
      adjNoteLbl.textContent = 'Ghi chú khoản điều chỉnh minh bạch';
      const adjNoteInp = doc.createElement('input');
      adjNoteInp.type = 'text';
      adjNoteInp.className = 'ops-input';
      adjNoteInp.setAttribute('data-field', 'receivableAdjustmentNote');
      adjNoteInp.value = defaultNote;
      adjNoteField.append(adjNoteLbl, adjNoteInp);

      const syncChoiceUi = () => {
        opt1Card.classList.toggle('is-selected', chosenMode === 'update_receivable');
        opt2Card.classList.toggle('is-selected', chosenMode === 'keep_old_with_adjustment');
        adjNoteField.hidden = chosenMode !== 'keep_old_with_adjustment';
      };
      opt1Radio.addEventListener('change', () => {
        if (opt1Radio.checked) {
          chosenMode = 'update_receivable';
          syncChoiceUi();
        }
      });
      opt2Radio.addEventListener('change', () => {
        if (opt2Radio.checked) {
          chosenMode = 'keep_old_with_adjustment';
          syncChoiceUi();
        }
      });

      const btns = doc.createElement('div');
      btns.className = 'ops-action-row';
      const backBtn = doc.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'ops-btn ops-btn-outline';
      backBtn.textContent = 'Quay lại';
      backBtn.addEventListener('click', () => {
        close();
        if (typeof onCancel === 'function') onCancel();
      });

      const confirmBtn = doc.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'ops-btn ops-btn-primary';
      confirmBtn.setAttribute('data-action', 'confirm-receivable-choice');
      confirmBtn.textContent = 'Xác nhận & Lưu';
      confirmBtn.addEventListener('click', async () => {
        if (order?.isLocked === true || isPersonaReadOnlyActor()) {
          ctx.onToast('Đơn đã khóa sổ — không thể lưu thay đổi.', 'error');
          close();
          if (typeof onCancel === 'function') onCancel();
          return;
        }
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'Đang lưu...';
        try {
          await onConfirm({
            mode: chosenMode,
            receivableAdjustmentVnd: chosenMode === 'keep_old_with_adjustment' ? adjVnd : 0,
            receivableAdjustmentNote: chosenMode === 'keep_old_with_adjustment'
              ? (adjNoteInp.value.trim() || defaultNote)
              : ''
          });
          close();
        } catch (err) {
          ctx.onToast(err?.message || 'Không thể lưu cập nhật.', 'error');
          confirmBtn.disabled = false;
          confirmBtn.textContent = 'Xác nhận & Lưu';
        }
      });
      btns.append(backBtn, confirmBtn);

      modal.append(head, summary, warn, opt1Card, opt2Card, adjNoteField, btns);
    });
  }

  async function saveItemWithReceivableCheck(preparedItem, { isNew = false, onBeforeCancel, onSaved } = {}) {
    if (!order || order.isLocked === true || isPersonaReadOnlyActor()) {
      ctx.onToast('Đơn đã khóa sổ — chỉ lưu được khi Kế toán mở khóa.', 'error');
      if (typeof onBeforeCancel === 'function') onBeforeCancel();
      return;
    }

    const projectedItems = isNew
      ? [...items, preparedItem]
      : items.map((it) => (it.itemId === preparedItem.itemId ? preparedItem : it));

    const sellCheck = computeOrderDetailSellingTotal(projectedItems);
    const currentRec = Math.max(0, Math.round(Number(order.totalReceivable) || 0));

    const commitSave = async (headerChoice = null) => {
      if (order.isLocked === true || isPersonaReadOnlyActor()) {
        throw new Error('Đơn đã khóa sổ, không thể lưu thay đổi.');
      }
      const saveItemFn = getSaveOrderItemFn();
      if (!saveItemFn) throw new Error('OpsClient chưa hỗ trợ lưu dịch vụ.');
      await saveItemFn(order.orderCode, preparedItem);
      if (headerChoice) {
        if (headerChoice.mode === 'update_receivable') {
          await ctx.client.updateOrderHeader(order.orderCode, {
            totalReceivable: sellCheck.sellingTotal,
            adjustmentAmount: 0,
            receivableAdjustmentVnd: 0,
            discountAmount: 0,
            receivableAdjustmentNote: ''
          });
        } else if (headerChoice.mode === 'keep_old_with_adjustment') {
          const adjVnd = headerChoice.receivableAdjustmentVnd;
          const adjNote = headerChoice.receivableAdjustmentNote;
          await ctx.client.updateOrderHeader(order.orderCode, {
            totalReceivable: currentRec,
            adjustmentAmount: adjVnd,
            receivableAdjustmentVnd: adjVnd,
            discountAmount: adjVnd < 0 ? Math.abs(adjVnd) : 0,
            receivableAdjustmentNote: adjNote,
            internalNote: mergeTransparentAdjustmentNote(order.internalNote, adjNote)
          });
        }
      }
      if (!isNew && preparedItem.itemId) {
        dirtyItemIds.delete(preparedItem.itemId);
      }
      if (typeof onSaved === 'function') onSaved(headerChoice);
      await fetchDetail();
    };

    if (sellCheck.hasSellingData && sellCheck.sellingTotal > 0 && sellCheck.sellingTotal !== currentRec) {
      openReceivableMismatchModal({
        currentRec,
        nextDetailSellingTotal: sellCheck.sellingTotal,
        onConfirm: async (choice) => {
          await commitSave(choice);
        },
        onCancel: () => {
          if (typeof onBeforeCancel === 'function') onBeforeCancel();
        }
      });
      return;
    }

    await commitSave(null);
  }

  function computeServiceSummaryCounts() {
    const active = items.filter((it) => it && it.itemStatus !== 'cancelled');
    let missingNetItems = 0;
    let waitingCodeItems = 0;
    for (const it of active) {
      const fin = computeItemLive(it);
      if (!fin.hasCompleteNet) missingNetItems += 1;
      if (!String(it.supplierCodeRef || '').trim()) waitingCodeItems += 1;
    }
    return {
      totalServices: items.length,
      missingNetItems,
      waitingCodeItems
    };
  }

  // Live finance & subtotal refs updated without full re-render on keystroke (single M01 Finance Card)
  let svcSummaryBarRef = null;
  const itemNetRefs = new Map();
  const itemEditorNetRefs = new Map();
  const itemSubtotalFormulaRefs = new Map();
  const itemSubtotalValRefs = new Map();

  function refreshLiveNumbers() {
    refreshDirtySaveBar();
    if (!order || !m01FinRefs) return;
    const calc = computeOrderLive(order, items);
    const showNet = canViewNet();

    for (const it of items) {
      const subInfo = formatItemSubtotalDisplay(it);
      const fEl = itemSubtotalFormulaRefs.get(it.itemId);
      if (fEl) fEl.textContent = subInfo.formulaText;
      const vEl = itemSubtotalValRefs.get(it.itemId);
      if (vEl) vEl.textContent = subInfo.totalVndText;
    }

    if (svcSummaryBarRef) {
      const s = computeServiceSummaryCounts();
      svcSummaryBarRef.textContent = showNet
        ? `${s.totalServices} dịch vụ \u00b7 ${s.missingNetItems} thiếu NET \u00b7 ${s.waitingCodeItems} chờ CODE`
        : `${s.totalServices} dịch vụ \u00b7 ${s.waitingCodeItems} chờ CODE`;
    }

    const remainingReceivable = calc.isPendingPrice
      ? 0
      : computeOrderRemainingReceivable(order, calc.totalReceivable);
    const noReceivablePrice = calc.isPendingPrice || (calc.totalReceivable ?? 0) <= 0;

    if (m01FinRefs.totalRecVal) {
      if (calc.isPendingPrice) {
        m01FinRefs.totalRecVal.innerHTML = '';
        const ppBadge = doc.createElement('span');
        ppBadge.className = 'ops-pending-price-badge';
        ppBadge.setAttribute('data-pricing-status', 'PENDING_PRICE');
        ppBadge.textContent = 'Chờ giá bán';
        m01FinRefs.totalRecVal.appendChild(ppBadge);
      } else {
        m01FinRefs.totalRecVal.textContent = formatVnd(calc.totalReceivable);
      }
    }
    if (m01FinRefs.remRecVal) {
      if (noReceivablePrice) {
        m01FinRefs.remRecVal.textContent = 'Chờ bổ sung giá';
        m01FinRefs.remRecVal.className = 'ops-od-m01-fin-val';
      } else {
        m01FinRefs.remRecVal.textContent = formatVnd(remainingReceivable);
        m01FinRefs.remRecVal.className = `ops-od-m01-fin-val is-brand ${remainingReceivable > 0 ? 'is-due' : 'is-settled'}`;
      }
    }
    if (m01FinRefs.stickyRemVal) {
      if (noReceivablePrice) {
        m01FinRefs.stickyRemVal.textContent = 'Chờ bổ sung giá';
        m01FinRefs.stickyRemVal.className = 'ops-od-m01-fin-val';
      } else {
        m01FinRefs.stickyRemVal.textContent = formatVnd(remainingReceivable);
        m01FinRefs.stickyRemVal.className = `ops-od-m01-fin-val is-brand ${remainingReceivable > 0 ? 'is-due' : 'is-settled'}`;
      }
    }
    if (m01FinRefs.qrBtn) {
      const liveQrOrder = {
        ...order,
        pricingStatus: calc.isPendingPrice ? 'PENDING_PRICE' : 'COMPLETE',
        totalReceivable: calc.isPendingPrice ? null : calc.totalReceivable,
        actualReceived: Math.max(0, Math.round(Number(order.actualReceived) || 0)),
        remainingReceivable
      };
      const liveQrElig = canOpenOrderPaymentQrUi(liveQrOrder, { allowOverRemaining: false });
      m01FinRefs.qrBtn.disabled = !liveQrElig.ok;
      m01FinRefs.qrBtn.title = liveQrElig.ok
        ? `Tạo mã QR thanh toán cho đơn ${order.orderCode}`
        : liveQrElig.message;
    }
    if (m01FinRefs.totalNetVal) {
      m01FinRefs.totalNetVal.textContent = calc.hasCompleteNet ? formatVnd(calc.totalNet) : 'Chờ NET';
      m01FinRefs.totalNetVal.className = `ops-od-m01-fin-val${calc.hasCompleteNet ? '' : ' is-wait'}`;
    }
    if (m01FinRefs.totalPayVal) {
      m01FinRefs.totalPayVal.textContent = calc.hasCompleteNet
        ? formatVnd(calc.totalNet)
        : (showNet ? 'Chờ NET' : formatVnd(order.totalPayable || 0));
      m01FinRefs.totalPayVal.className = `ops-od-m01-fin-val${calc.hasCompleteNet ? ' is-brand' : ' is-wait'}`;
    }
    if (m01FinRefs.remPayVal) {
      const paidNow = Math.max(0, Math.round(Number(order.actualPaid) || 0));
      const basePay = calc.hasCompleteNet ? calc.totalNet : Math.max(0, Math.round(Number(order.totalPayable) || 0));
      m01FinRefs.remPayVal.textContent = (!calc.hasCompleteNet && showNet)
        ? 'Chờ NET'
        : formatVnd(Math.max(0, basePay - paidNow));
    }
    if (m01FinRefs.profitVal) {
      m01FinRefs.profitVal.textContent = calc.isPendingPrice
        ? 'Chờ giá bán'
        : (calc.hasCompleteNet ? formatVnd(calc.orderProfit) : 'Chờ NET');
      m01FinRefs.profitVal.className = `ops-od-m01-fin-val${(!calc.isPendingPrice && calc.hasCompleteNet) ? ' is-brand' : ' is-wait'}`;
    }
    if (showNet && m01FinRefs.missingBox && m01FinRefs.missingList) {
      if (calc.hasCompleteNet) {
        m01FinRefs.missingBox.hidden = true;
      } else {
        m01FinRefs.missingBox.hidden = false;
        m01FinRefs.missingList.innerHTML = '';
        for (const line of calc.missingLines) {
          const li = doc.createElement('li');
          li.textContent = line;
          m01FinRefs.missingList.appendChild(li);
        }
      }
    }

    if (showNet) {
      for (const it of items) {
        const fin = computeItemLive(it);
        const ref = itemNetRefs.get(it.itemId);
        if (ref) {
          ref.textContent = fin.hasCompleteNet
            ? `NET ${formatVnd(fin.itemNetTotal)}`
            : 'Thiếu NET';
        }
        const edRef = itemEditorNetRefs.get(it.itemId);
        if (edRef) {
          edRef.textContent = fin.hasCompleteNet
            ? formatVnd(fin.itemNetTotal)
            : (fin.itemNetTotal > 0 ? `${formatVnd(fin.itemNetTotal)} · Thiếu NET` : 'Thiếu NET');
        }
      }
    }
  }

  function renderAll() {
    if (destroyed || !order) return;
    ensureOrderDetailV688Styles(doc);
    destroyVndControllers(vndControllers);
    destroyInlineDrps();
    destroyActiveInlineQr();
    if (activeCustomerPickerHandle) {
      try { activeCustomerPickerHandle.destroy(); } catch (_) {}
      activeCustomerPickerHandle = null;
    }
    closeCardMenu();
    wrap.innerHTML = '';
    itemNetRefs.clear();
    itemEditorNetRefs.clear();
    itemSubtotalFormulaRefs.clear();
    itemSubtotalValRefs.clear();

    const isLocked = order.isLocked === true;
    const isRestrictedPayAcc = isPaymentAccountantRestricted();
    const isReadOnly = isLocked || isPersonaReadOnlyActor() || isRestrictedPayAcc;
    const orderStatusNorm = String(order.status || '').trim().toLowerCase();
    const cancelReqStatus = String(order.cancelRequestStatus || '').trim().toLowerCase();
    const cancelDisplay = resolveOrderCancelDisplayStateLocal(order, items);
    const isCancelledOrPartial = cancelDisplay.isApprovedCancelled || cancelDisplay.isPartialCancelled;
    const showNet = canViewNet();
    const showActualPaid = canSeeActualPaid();
    const canRequestVat = canRequestVatActor();
    const calc = computeOrderLive(order, items);
    const actualReceivedInit = Math.max(0, Math.round(Number(order.actualReceived) || 0));
    const remainingInit = calc.isPendingPrice ? 0 : computeOrderRemainingReceivable(order, calc.totalReceivable);
    const noReceivablePriceInit = calc.isPendingPrice || (calc.totalReceivable ?? 0) <= 0;
    const ctvLoyaltySt = resolveOrderCtvLoyaltyState(order);
    inlineVatInputsRef = [];
    m01FinRefs = null;

    const hasWaitingItemWithAiCodeSuggestion = items.some((it) => {
      if (!it || String(it.itemStatus || '').trim().toLowerCase() !== 'waiting_supplier') return false;
      const cui = resolveItemCodeUi(it);
      return Boolean(cui.suggested && cui.suggestedValue);
    });

    const resolvedStatusLabel = (() => {
      if (cancelDisplay.isApprovedCancelled) return 'Đã hủy';
      if (cancelDisplay.isPendingCancel) return 'Chờ duyệt hủy';
      if (cancelDisplay.isPartialCancelled) return 'Hủy một phần';
      if (calc.isPendingPrice) return 'Chờ giá bán';
      if (orderStatusNorm === 'waiting_supplier' && hasWaitingItemWithAiCodeSuggestion) {
        return 'Có CODE gợi ý · Chờ Sales xác nhận';
      }
      if (orderStatusNorm === 'unpaid' || orderStatusNorm === 'pending_payment') return 'Chưa thanh toán';
      if (orderStatusNorm === 'paid') return 'Đã thanh toán';
      if (STATUS_LABELS[orderStatusNorm]) return STATUS_LABELS[orderStatusNorm];
      return remainingInit > 0 ? 'Chưa thanh toán' : 'Đã thanh toán';
    })();

    // 0. RBAC Permissions Updated & 409 Conflict banner slots (preserve unsaved drafts)
    const rbacSlot = doc.createElement('div');
    rbacSlot.className = 'ops-rbac-banner-slot';
    rbacSlot.setAttribute('data-rbac-banner-slot', 'true');
    rbacBannerSlotRef = rbacSlot;
    wrap.appendChild(rbacSlot);

    const conflictSlot = doc.createElement('div');
    conflictSlot.setAttribute('data-conflict-slot', 'true');
    conflictSlotRef = conflictSlot;
    wrap.appendChild(conflictSlot);
    renderConflictBannerSlot();

    // 1. Primary Order Subheader (1:1 03-Sua-don-desktop-CHOT.png Desktop 1 single row & Mobile unchanged):
    const header = doc.createElement('div');
    header.className = `ops-detail-header ops-od-v32-header${isMobileLayout ? '' : ' is-desktop-v64'}`;

    const idRow = doc.createElement('div');
    idRow.className = `ops-od-identity-row ops-od-v32-subhead${isMobileLayout ? '' : ' is-desktop-single-row'}`;

    const idLeft = doc.createElement('div');
    idLeft.className = 'ops-od-v32-subhead-left';

    const backBtn = doc.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'ops-od-v32-back-btn';
    backBtn.setAttribute('data-action', 'back-to-orders');
    backBtn.setAttribute('aria-label', 'Quay lại danh sách đơn');
    backBtn.title = 'Danh sách đơn';
    backBtn.appendChild(createDetailSvgIcon(doc, 'back'));
    backBtn.addEventListener('click', () => ctx.navigate('orders'));
    idLeft.appendChild(backBtn);

    const codeRowWrap = doc.createElement('div');
    codeRowWrap.className = 'ops-code-inline-wrap ops-od-code-row';
    const codeHeading = doc.createElement('h2');
    codeHeading.className = 'ops-od-code-heading ops-od-v32-code';
    codeHeading.style.fontSize = isMobileLayout ? '20px' : '22px';
    codeHeading.style.fontWeight = '800';
    codeHeading.setAttribute('data-ops-order-code', order.orderCode);
    codeHeading.setAttribute('data-m01-order-code', order.orderCode);
    codeHeading.textContent = order.orderCode;
    codeRowWrap.appendChild(codeHeading);
    const copyCodeBtn = buildOrderCodeCopyButton(doc, order, ctx.onToast);
    if (copyCodeBtn) codeRowWrap.appendChild(copyCodeBtn);
    idLeft.appendChild(codeRowWrap);

    if (!isMobileLayout) {
      const deskStatusPill = doc.createElement('span');
      deskStatusPill.className = `ops-od-v32-status-pill${cancelDisplay.isApprovedCancelled ? ' is-danger' : (cancelDisplay.isPartialCancelled ? ' is-orange' : '')}`;
      deskStatusPill.setAttribute('data-m01-status-pill', 'desktop');
      if (cancelDisplay.isApprovedCancelled || cancelDisplay.isPartialCancelled) {
        deskStatusPill.setAttribute('data-cancel-badge', cancelDisplay.isApprovedCancelled ? 'cancelled' : 'partially_cancelled');
      } else if (cancelDisplay.isPendingCancel) {
        deskStatusPill.setAttribute('data-cancel-badge', 'pending_approval');
      }
      deskStatusPill.textContent = resolvedStatusLabel;
      idLeft.appendChild(deskStatusPill);
    }

    const editReqSt = String(order.editRequestState || '').toLowerCase();
    if (editReqSt === 'open') {
      const reqPill = doc.createElement('span');
      reqPill.className = 'ops-edit-req-pill is-open';
      reqPill.setAttribute('data-edit-req', 'open');
      reqPill.textContent = 'Cần sửa';
      idLeft.appendChild(reqPill);
    } else if (editReqSt === 'submitted_recheck') {
      const reqPill = doc.createElement('span');
      reqPill.className = 'ops-edit-req-pill is-recheck';
      reqPill.setAttribute('data-edit-req', 'submitted_recheck');
      reqPill.textContent = 'Chờ kiểm lại';
      idLeft.appendChild(reqPill);
    }

    if (calc.isPendingPrice) {
      const ppTitleBadge = doc.createElement('span');
      ppTitleBadge.className = 'ops-pending-price-badge';
      ppTitleBadge.setAttribute('data-pricing-status', 'PENDING_PRICE');
      ppTitleBadge.textContent = 'Chờ giá bán';
      idLeft.appendChild(ppTitleBadge);
    }

    if (isLocked) {
      const lockBadge = doc.createElement('span');
      lockBadge.className = 'ops-lock-badge';
      lockBadge.setAttribute('data-order-locked', 'true');
      lockBadge.setAttribute('title', LOCKED_TOOLTIP);
      lockBadge.setAttribute('aria-label', LOCKED_TOOLTIP);
      lockBadge.style.display = 'inline-flex';
      lockBadge.style.alignItems = 'center';
      lockBadge.style.gap = '4px';
      lockBadge.appendChild(createDetailSvgIcon(doc, 'lock'));
      lockBadge.appendChild(doc.createTextNode('Đã khóa'));
      idLeft.appendChild(lockBadge);
    }

    if (ctvLoyaltySt.isLocked) {
      const loyLockBadge = doc.createElement('span');
      loyLockBadge.className = 'ops-status-badge ops-ctv-loyalty-locked-badge';
      loyLockBadge.setAttribute('data-ctv-loyalty-status', 'LOCKED_NO_POINTS');
      loyLockBadge.style.cssText = 'display:inline-flex;align-items:center;gap:4px;background:#FEF3C7;color:#92400E;border:1px solid #F59E0B;font-weight:700';
      loyLockBadge.appendChild(createDetailSvgIcon(doc, 'lock'));
      loyLockBadge.appendChild(doc.createTextNode(
        ctvLoyaltySt.lockReason
          ? `Đã khóa tích điểm CTV · ${ctvLoyaltySt.lockReason}`
          : 'Đã khóa tích điểm CTV'
      ));
      idLeft.appendChild(loyLockBadge);
    } else if (ctvLoyaltySt.isRevoked) {
      const loyRevBadge = doc.createElement('span');
      loyRevBadge.className = 'ops-status-badge ops-ctv-loyalty-revoked-badge';
      loyRevBadge.setAttribute('data-ctv-loyalty-status', 'REVOKED');
      loyRevBadge.style.cssText = 'display:inline-flex;align-items:center;gap:4px;background:#FEE2E2;color:#991B1B;border:1px solid #DC2626;font-weight:700';
      loyRevBadge.textContent = ctvLoyaltySt.revokeReason
        ? `Đã thu hồi điểm CTV · ${ctvLoyaltySt.revokeReason}`
        : 'Đã thu hồi điểm CTV';
      idLeft.appendChild(loyRevBadge);
    }

    // SINGLE immutable booking date+time on top-right (M04 + M14: 0 duplicate Ngày đặt in customer card, 0 Ngày tạo!)
    const headerBookedDisplay = formatOrderBookingDateTimeDisplayM01(order);
    const hasBookingDate = Boolean(headerBookedDisplay && headerBookedDisplay !== '—');
    const idRight = doc.createElement('div');
    idRight.className = 'ops-od-v32-subhead-right';
    idRight.setAttribute('data-m01-order-datetime', 'true');
    idRight.setAttribute('data-order-info-field', 'bookingDate');
    idRight.setAttribute('data-booking-date-immutable', 'true');
    idRight.setAttribute('data-booking-date-missing', hasBookingDate ? 'false' : 'true');
    if (hasBookingDate) {
      const dtLbl = doc.createElement('span');
      dtLbl.className = 'ops-od-v32-date-lbl';
      dtLbl.textContent = 'Ngày đặt: ';
      const dtVal = doc.createElement('strong');
      dtVal.className = 'ops-od-v32-date-val';
      dtVal.textContent = headerBookedDisplay;
      idRight.append(dtLbl, dtVal);
    } else {
      const missBadge = doc.createElement('span');
      missBadge.className = 'ops-missing-date-badge';
      missBadge.setAttribute('data-missing-date', 'booking');
      missBadge.textContent = 'Thiếu ngày đặt';
      idRight.appendChild(missBadge);
    }

    if (!isMobileLayout) {
      const envNorm = String(order.dataEnv || ctx?.bootstrap?.config?.activeDataEnv || 'live').trim().toLowerCase();
      const isLiveEnv = envNorm === 'live';
      if (!isLiveEnv) {
        const envPill = doc.createElement('span');
        envPill.className = 'ops-od-v64-env-pill is-test';
        envPill.setAttribute('data-order-env-pill', 'test');
        envPill.textContent = 'TEST';
        idRight.appendChild(envPill);
      }
    }

    // Compact ops utility bar (Desktop: inline inside idRow on ONE single row; Mobile: below idRow)
    const opsBar = doc.createElement('div');
    opsBar.className = 'ops-od-v32-opsbar';

    if (canToggleOrderLock()) {
      const lockBtn = doc.createElement('button');
      lockBtn.type = 'button';
      lockBtn.className = isLocked ? 'ops-btn ops-btn-outline ops-btn-sm' : 'ops-btn ops-btn-neutral ops-btn-sm';
      lockBtn.style.display = 'inline-flex';
      lockBtn.style.alignItems = 'center';
      lockBtn.style.gap = '5px';
      lockBtn.setAttribute('data-action', 'toggle-order-lock');
      lockBtn.setAttribute('data-lock-state', isLocked ? 'locked' : 'unlocked');
      lockBtn.title = 'Khóa/Mở khóa đơn độc lập với trạng thái duyệt hoa hồng';
      lockBtn.disabled = lockActionBusy;
      lockBtn.appendChild(createDetailSvgIcon(doc, isLocked ? 'unlock' : 'lock'));
      lockBtn.appendChild(doc.createTextNode(isLocked ? 'Mở khóa đơn' : 'Khóa đơn'));
      lockBtn.addEventListener('click', () => {
        if (isLocked) {
          openUnlockOrderModal();
        } else {
          handleLockOrderDirect();
        }
      });
      opsBar.appendChild(lockBtn);
    }

    if (orderStatusNorm !== 'cancelled' && orderStatusNorm !== 'deleted' && order.isDeleted !== true && !isPersonaReadOnlyActor()) {
      if (cancelDisplay.isPendingCancel) {
        const withdrawTopBtn = doc.createElement('button');
        withdrawTopBtn.type = 'button';
        withdrawTopBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
        withdrawTopBtn.setAttribute('data-action', 'withdraw-cancel-request');
        withdrawTopBtn.textContent = 'Rút yêu cầu hủy';
        if (isLocked) {
          withdrawTopBtn.disabled = true;
          withdrawTopBtn.title = LOCKED_TOOLTIP;
        }
        withdrawTopBtn.addEventListener('click', () => {
          if (isLocked) return;
          handleWithdrawCancelOrder();
        });
        opsBar.appendChild(withdrawTopBtn);
      } else {
        const reqCancelTopBtn = doc.createElement('button');
        reqCancelTopBtn.type = 'button';
        reqCancelTopBtn.className = 'ops-btn ops-btn-danger-soft ops-btn-sm';
        reqCancelTopBtn.setAttribute('data-action', 'open-request-cancel-modal');
        reqCancelTopBtn.textContent = 'Yêu cầu hủy';
        if (isLocked) {
          reqCancelTopBtn.disabled = true;
          reqCancelTopBtn.title = LOCKED_TOOLTIP;
        }
        reqCancelTopBtn.addEventListener('click', () => openCancelRequestModal(null));
        opsBar.appendChild(reqCancelTopBtn);
      }
    }

    if (canApproveOrRejectCancel() && orderStatusNorm !== 'cancelled' && orderStatusNorm !== 'deleted' && order.isDeleted !== true) {
      const approveCancelBtn = doc.createElement('button');
      approveCancelBtn.type = 'button';
      approveCancelBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
      approveCancelBtn.setAttribute('data-action', 'open-approve-cancel-modal');
      approveCancelBtn.textContent = 'Duyệt hủy';
      approveCancelBtn.addEventListener('click', () => openConfirmCancelModal(null));
      opsBar.appendChild(approveCancelBtn);

      if (cancelReqStatus === 'pending_approval') {
        const rejectCancelBtn = doc.createElement('button');
        rejectCancelBtn.type = 'button';
        rejectCancelBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
        rejectCancelBtn.setAttribute('data-action', 'open-reject-cancel-modal');
        rejectCancelBtn.textContent = 'Từ chối hủy';
        rejectCancelBtn.addEventListener('click', () => openRejectCancelModal());
        opsBar.appendChild(rejectCancelBtn);
      }
    }

    if (canViewFinance()) {
      const finBtn = doc.createElement('button');
      finBtn.type = 'button';
      finBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
      finBtn.setAttribute('data-action', 'open-finance-drawer');
      if (isPersonaReadOnlyActor()) {
        finBtn.setAttribute('data-persona-readonly-label', 'true');
        finBtn.textContent = 'Tài chính · Chế độ Chỉ xem (Chưa nghiệm thu)';
      } else {
        finBtn.textContent = isMobileLayout ? 'Mở Tài chính / Phiếu thu-chi' : 'Tài chính / Phiếu thu-chi';
      }
      finBtn.addEventListener('click', () => {
        ctx.onOpenFinanceDrawer({
          orderCode: order.orderCode,
          totalReceivable: calc.totalReceivable,
          actualReceived: Number(order.actualReceived) || 0,
          customerRefundPaid: Number(order.customerRefundPaid) || 0,
          remainingReceivable: computeOrderRemainingReceivable(order, calc.totalReceivable),
          totalPayable: calc.totalNet,
          ...(canSeeActualPaid() && order.actualPaid !== undefined ? { actualPaid: Number(order.actualPaid) || 0 } : {}),
          isLocked
        });
      });
      opsBar.appendChild(finBtn);
    }

    const cmtBtn = doc.createElement('button');
    cmtBtn.type = 'button';
    cmtBtn.className = `ops-comment-trigger-btn${commentsOpen ? ' is-open' : ''}`;
    cmtBtn.setAttribute('data-action', 'toggle-comments');
    cmtBtn.setAttribute('aria-expanded', commentsOpen ? 'true' : 'false');
    cmtBtn.appendChild(createDetailSvgIcon(doc, 'comment'));
    cmtBtn.appendChild(doc.createTextNode('Bình luận'));
    const cmtBadge = doc.createElement('span');
    cmtBadge.className = 'ops-comment-badge';
    cmtBadge.textContent = String(commentsUnreadCount || 0);
    cmtBadge.hidden = !(commentsUnreadCount > 0);
    commentBadgeRef = cmtBadge;
    cmtBtn.appendChild(cmtBadge);
    cmtBtn.addEventListener('click', () => {
      commentsOpen = !commentsOpen;
      cmtBtn.classList.toggle('is-open', commentsOpen);
      cmtBtn.setAttribute('aria-expanded', commentsOpen ? 'true' : 'false');
      renderCommentsSlot();
      if (commentsOpen) {
        fetchComments({ markRead: true });
      }
    });
    opsBar.appendChild(cmtBtn);

    // v6.10.7 (T25-M07): Order-level 3-dot menu for CTV Loyalty Lock/Unlock/Revoke (ONLY Founder & NV005 Lan Anh)
    if (canLockCtvOrderLoyalty()) {
      const moreWrap = doc.createElement('div');
      moreWrap.className = 'ops-order-more-wrap';
      moreWrap.style.position = 'relative';
      moreWrap.style.display = 'inline-flex';

      const moreBtn = doc.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      moreBtn.setAttribute('data-action', 'order-more-menu');
      moreBtn.setAttribute('aria-label', 'Tùy chọn tích điểm CTV');
      moreBtn.setAttribute('aria-haspopup', 'menu');
      moreBtn.setAttribute('aria-expanded', 'false');
      moreBtn.title = 'Tùy chọn tích điểm CTV (Khóa / Mở khóa / Thu hồi điểm)';
      moreBtn.style.display = 'inline-flex';
      moreBtn.style.alignItems = 'center';
      moreBtn.style.justifyContent = 'center';
      moreBtn.style.minWidth = '32px';
      moreBtn.style.padding = '4px 8px';
      moreBtn.appendChild(createDetailSvgIcon(doc, 'more'));

      moreBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (openOrderMoreMenuEl && openOrderMoreMenuEl.parentNode === moreWrap) {
          closeOrderMoreMenu();
          moreBtn.setAttribute('aria-expanded', 'false');
          return;
        }
        closeCardMenu();
        const menu = doc.createElement('div');
        menu.className = 'ops-card-menu ops-order-more-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('data-menu', 'order-more-menu');
        menu.style.cssText = 'position:absolute;top:calc(100% + 4px);right:0;min-width:220px;z-index:40;background:#fff;border:1px solid #d1d5db;border-radius:10px;box-shadow:0 10px 25px rgba(15,23,42,.12);padding:6px;display:flex;flex-direction:column;gap:4px';

        const addMenuItem = (label, actionAttr, onClick, { danger = false, disabled = false } = {}) => {
          const itemBtn = doc.createElement('button');
          itemBtn.type = 'button';
          itemBtn.setAttribute('role', 'menuitem');
          itemBtn.setAttribute('data-action', actionAttr);
          itemBtn.disabled = disabled;
          itemBtn.style.cssText = `text-align:left;width:100%;padding:8px 10px;border:0;border-radius:7px;background:transparent;font-size:13px;font-weight:600;cursor:${disabled ? 'not-allowed' : 'pointer'};color:${disabled ? '#94a3b8' : (danger ? '#b91c1c' : '#111827')}`;
          itemBtn.textContent = label;
          if (!disabled) {
            itemBtn.addEventListener('click', (clickEv) => {
              clickEv.stopPropagation();
              closeOrderMoreMenu();
              moreBtn.setAttribute('aria-expanded', 'false');
              onClick();
            });
          }
          menu.appendChild(itemBtn);
        };

        if (ctvLoyaltySt.isRevoked) {
          addMenuItem('Đã thu hồi điểm CTV', 'ctv-loyalty-revoked-info', () => {}, { disabled: true });
        } else if (ctvLoyaltySt.isCredited) {
          addMenuItem('Thu hồi điểm CTV đã cộng', 'revoke-order-ctv-loyalty', () => openOrderCtvLoyaltyModal('revoke'), { danger: true });
        } else if (ctvLoyaltySt.isLocked) {
          addMenuItem('Mở khóa tích điểm CTV', 'unlock-order-ctv-loyalty', () => openOrderCtvLoyaltyModal('unlock'));
        } else {
          addMenuItem('Khóa tích điểm CTV', 'lock-order-ctv-loyalty', () => openOrderCtvLoyaltyModal('lock'), { danger: true });
        }

        moreWrap.appendChild(menu);
        openOrderMoreMenuEl = menu;
        moreBtn.setAttribute('aria-expanded', 'true');
      });

      moreWrap.appendChild(moreBtn);
      opsBar.appendChild(moreWrap);
    }

    if (!isMobileLayout) {
      idRow.appendChild(idLeft);
      if (opsBar.childNodes.length > 0) {
        idRow.appendChild(opsBar);
      }
      idRow.appendChild(idRight);
      header.appendChild(idRow);
    } else {
      idRow.append(idLeft, idRight);
      header.appendChild(idRow);
      if (opsBar.childNodes.length > 0) {
        header.appendChild(opsBar);
      }
    }

    if (isPersonaReadOnlyActor()) {
      const roBanner = doc.createElement('div');
      roBanner.className = 'ops-alert ops-alert-amber';
      roBanner.setAttribute('data-persona-readonly-banner', 'true');
      roBanner.setAttribute('role', 'status');
      roBanner.style.marginTop = '8px';
      roBanner.style.marginBottom = '0';
      roBanner.textContent = isPilotAccountantCommentAllowed()
        ? 'Chế độ Chỉ xem (Chưa nghiệm thu) đối với ghi sổ quỹ & chỉnh sửa đơn hàng — Bạn vẫn có thể bình luận 2 chiều với Sales trên đơn Pilot cô lập này.'
        : 'Chế độ Chỉ xem (Chưa nghiệm thu): Vai trò xem thử không thực hiện ghi sổ quỹ hay thay đổi dữ liệu đơn hàng.';
      header.appendChild(roBanner);
    }
    wrap.appendChild(header);

    // Comments Drawer/Panel slot immediately under header
    const commentsSlot = doc.createElement('div');
    commentsSlot.className = 'ops-comments-slot';
    commentsSlotRef = commentsSlot;
    wrap.appendChild(commentsSlot);
    renderCommentsSlot();

    // === 2-Column Main Layout (Desktop IMG_30 68/32 with right sticky Finance rail; Mobile IMG_31 single-column + bottom sticky bar) ===
    const m01Layout = doc.createElement('div');
    const shellCancelCls = cancelDisplay.rowClass ? ` ${cancelDisplay.rowClass}` : '';
    m01Layout.className = `ops-od-m01-layout ops-od-v32-layout${isMobileLayout ? ' is-mobile' : ' is-desktop'}${isCancelledOrPartial ? ' tt-ops-card-cancelled' : ''}${shellCancelCls}`;
    m01Layout.setAttribute('data-m01-layout', isMobileLayout ? 'mobile' : 'desktop');

    const m01MainCol = doc.createElement('div');
    m01MainCol.className = 'ops-od-m01-main-col ops-od-v32-main-col';

    if (cancelDisplay.isPendingCancel) {
      const pendingBanner = doc.createElement('div');
      pendingBanner.className = 'ops-alert ops-alert-amber is-cancel-pending';
      pendingBanner.setAttribute('data-pending-cancel-banner', 'true');
      pendingBanner.style.marginBottom = '0';
      pendingBanner.style.background = '#FFFBEB';
      pendingBanner.style.borderColor = '#F59E0B';
      const lastReq = Array.isArray(order.cancelHistory) && order.cancelHistory.length
        ? order.cancelHistory[order.cancelHistory.length - 1]
        : null;
      const pTxt = doc.createElement('div');
      const reasonTxt = lastReq?.reason || order.cancelRequestReason || '';
      const evRef = lastReq?.supplierEvidenceRef || order.supplierEvidenceRef || '';
      pTxt.textContent = `Đơn đang ở trạng thái Chờ duyệt hủy (chưa chuyển Đã hủy, chưa trừ doanh thu, tồn quỹ hay điểm).${reasonTxt ? ` Lý do: ${reasonTxt}.` : ''}${evRef ? ` Bằng chứng NCC: ${evRef}.` : ''}`;
      pendingBanner.appendChild(pTxt);
      const bRow = doc.createElement('div');
      bRow.style.display = 'flex';
      bRow.style.flexWrap = 'wrap';
      bRow.style.gap = '8px';
      bRow.style.marginTop = '8px';
      if (!isPersonaReadOnlyActor()) {
        const bWdr = doc.createElement('button');
        bWdr.type = 'button';
        bWdr.className = 'ops-btn ops-btn-outline ops-btn-sm';
        bWdr.setAttribute('data-action', 'banner-withdraw-cancel');
        bWdr.textContent = 'Rút yêu cầu hủy';
        if (isLocked) {
          bWdr.disabled = true;
          bWdr.title = LOCKED_TOOLTIP;
        }
        bWdr.addEventListener('click', () => {
          if (isLocked) return;
          handleWithdrawCancelOrder();
        });
        bRow.appendChild(bWdr);
      }
      if (canApproveOrRejectCancel()) {
        const bApp = doc.createElement('button');
        bApp.type = 'button';
        bApp.className = 'ops-btn ops-btn-primary ops-btn-sm';
        bApp.setAttribute('data-action', 'banner-approve-cancel');
        bApp.textContent = 'Duyệt hủy';
        bApp.addEventListener('click', () => openConfirmCancelModal(null));
        const bRej = doc.createElement('button');
        bRej.type = 'button';
        bRej.className = 'ops-btn ops-btn-outline ops-btn-sm';
        bRej.setAttribute('data-action', 'banner-reject-cancel');
        bRej.textContent = 'Từ chối hủy';
        bRej.addEventListener('click', () => openRejectCancelModal());
        bRow.append(bApp, bRej);
      }
      if (bRow.childNodes.length > 0) pendingBanner.appendChild(bRow);
      m01MainCol.appendChild(pendingBanner);
    }

    // UNC Alerts banner if any (T29-M06 + M07: hidden for KTTT on OTHER Sales' orders; visible on own orders)
    if (uncAlerts.length && !isRestrictedPayAcc) {
      const alertEl = doc.createElement('div');
      alertEl.className = 'ops-alert ops-alert-amber';
      alertEl.style.marginBottom = '0';
      const st = doc.createElement('strong');
      st.textContent = 'Nhắc chứng từ UNC trước hạn thanh toán:';
      const ul = doc.createElement('ul');
      ul.className = 'ops-alert-list';
      for (const al of uncAlerts) {
        const li = doc.createElement('li');
        const tierLabel = al.tier === '2h_urgent' ? 'Sát hạn (<= 2 giờ)' : 'Trước hạn 24 giờ';
        li.textContent = `${al.supplierName || al.itemId} · ${tierLabel} (còn ${al.hoursLeft}h) — Chưa tải lên UNC.`;
        ul.appendChild(li);
      }
      alertEl.append(st, ul);
      m01MainCol.appendChild(alertEl);
    }

    // === BLOCK 1: KHÁCH HÀNG CARD (1:1 Sua-don-Desktop-chot & Sua-don-Mobile-chot; strict Sales RBAC) ===
    const showSalesAssignee = canViewSalesAssignee();
    const custCard = doc.createElement('section');
    custCard.className = 'ops-od-v32-card ops-od-v59-cust-card';
    custCard.setAttribute('data-m01-block', 'customer');

    const custHead = doc.createElement('div');
    custHead.className = 'ops-od-v32-card-head ops-od-v59-cust-head';
    const custTitle = doc.createElement('h3');
    custTitle.className = 'ops-od-v32-card-title';
    custTitle.append(createDetailSvgIcon(doc, 'user'), doc.createTextNode('Khách hàng'));
    custHead.appendChild(custTitle);

    const custHeadRight = doc.createElement('div');
    custHeadRight.className = 'ops-od-v62-cust-head-right';
    if (!isReadOnly) {
      const createCustBtn = doc.createElement('button');
      createCustBtn.type = 'button';
      createCustBtn.className = 'ops-od-v62-create-cust-link';
      createCustBtn.setAttribute('data-action', 'open-create-customer-modal');
      createCustBtn.textContent = '+ Tạo khách mới';
      createCustBtn.addEventListener('click', () => openCreateCustomerModal());
      custHeadRight.appendChild(createCustBtn);
    }
    custHead.appendChild(custHeadRight);
    custCard.appendChild(custHead);

    const custBody = doc.createElement('div');
    custBody.className = 'ops-od-v32-card-body';
    custBody.setAttribute('data-ops-order-info-grid', 'true');

    const mkCustCell = (label, value, fieldKey) => {
      const c = doc.createElement('div');
      c.className = 'ops-od-v32-field';
      if (fieldKey) c.setAttribute('data-order-info-field', fieldKey);
      const l = doc.createElement('span');
      l.className = 'ops-od-v32-lbl';
      l.textContent = label;
      const v = doc.createElement('span');
      v.className = 'ops-od-v32-val';
      v.textContent = value || '—';
      c.append(l, v);
      return c;
    };

    if (!isReadOnly) {
      if (!customerInlineDirty && customerInlineDraftOrderCode !== order.orderCode) {
        customerInlineDraft = initCustomerDraftFromOrderM02(order);
        customerInlineDraftOrderCode = order.orderCode;
      }
      const inlineCustFormWrap = doc.createElement('div');
      inlineCustFormWrap.className = 'ops-od-v32-cust-editor';
      inlineCustFormWrap.setAttribute('data-customer-inline-editor', 'true');

      let sourceSelRef = null;
      let sourceMissingHintRef = null;
      function syncInlineSourceDomFromDraft({ notifyMissing = false } = {}) {
        const curSrc = normalizeOrderCustomerSourceKey(customerInlineDraft.customerSource || '');
        if (sourceSelRef) {
          sourceSelRef.value = curSrc;
          sourceSelRef.classList.toggle('is-empty', !curSrc);
        }
        const showMissing = Boolean(!curSrc && customerInlineDraft.customerSourceMissing === true);
        if (sourceMissingHintRef) {
          sourceMissingHintRef.textContent = showMissing ? MISSING_CUSTOMER_SOURCE_REMINDER : '';
          sourceMissingHintRef.hidden = !showMissing;
        }
        if (showMissing && notifyMissing) {
          ctx.onToast?.(MISSING_CUSTOMER_SOURCE_REMINDER, 'warn');
        }
      }

      // Mount scoped M02 customer picker (keeps ALL 5 fields & CRM dropdowns intact)
      activeCustomerPickerHandle = mountScopedCustomerPickerM02(doc, ctx.client, customerInlineDraft, {
        readOnly: isReadOnly,
        fieldAttr: 'data-customer-inline-field',
        inputClass: 'ops-od-v32-input',
        selectClass: 'ops-od-v32-input ops-od-v55-select',
        isDestroyed: () => destroyed,
        onChange: (changedField) => {
          customerInlineDirty = true;
          if (changedField === 'retailCustomer' || changedField === 'partnerCustomer' || changedField === 'createdCustomer') {
            syncInlineSourceDomFromDraft({ notifyMissing: true });
          }
          refreshDirtySaveBar();
        }
      });

      const pickerEl = activeCustomerPickerHandle.el;
      const guestNameInpEl = pickerEl.querySelector('[data-field="guestRepName"]');
      const guestPhoneInpEl = pickerEl.querySelector('[data-field="guestPhone"]');
      const guestNameBox = guestNameInpEl?.closest('.tt-m02-field') || null;
      const guestPhoneBox = guestPhoneInpEl?.closest('.tt-m02-field') || null;
      const typeBox = pickerEl.querySelector('select[data-field="customerType"]')?.closest('.tt-m02-field') || null;
      const retailBox = pickerEl.querySelector('[data-customer-picker="retail"]');
      const partnerBox = pickerEl.querySelector('[data-customer-picker="partner"]');

      if (guestNameBox && guestPhoneBox) {
        if (typeBox) {
          typeBox.classList.add('ops-od-v62-cell-type');
          const tLbl = typeBox.querySelector('label');
          if (tLbl) {
            tLbl.className = 'ops-od-v32-lbl';
            tLbl.textContent = 'Loại khách';
            appendReqStar(doc, tLbl);
          }
        }
        const customerPickerCell = doc.createElement('div');
        customerPickerCell.className = 'ops-od-v62-cust-picker-cell ops-od-v62-cell-customer';
        if (retailBox) {
          const rLbl = retailBox.querySelector('label');
          if (rLbl) {
            rLbl.className = 'ops-od-v32-lbl';
            rLbl.textContent = 'Khách hàng';
          }
          customerPickerCell.appendChild(retailBox);
        }
        if (partnerBox) {
          const pLbl = partnerBox.querySelector('label');
          if (pLbl) {
            pLbl.className = 'ops-od-v32-lbl';
            pLbl.textContent = 'Khách hàng';
            appendReqStar(doc, pLbl);
          }
          customerPickerCell.appendChild(partnerBox);
        }

        guestNameBox.classList.add('ops-od-v62-cell-guest');
        const gNameLbl = guestNameBox.querySelector('label');
        if (gNameLbl) {
          gNameLbl.className = 'ops-od-v32-lbl';
          gNameLbl.textContent = 'Tên khách';
          appendReqStar(doc, gNameLbl);
        }
        if (guestNameInpEl) guestNameInpEl.placeholder = 'Tên khách';

        guestPhoneBox.classList.add('ops-od-v62-cell-phone');
        const gPhoneLbl = guestPhoneBox.querySelector('label');
        if (gPhoneLbl) {
          gPhoneLbl.className = 'ops-od-v32-lbl';
          gPhoneLbl.textContent = 'Điện thoại';
        }
        if (guestPhoneInpEl) guestPhoneInpEl.placeholder = 'Nhập SĐT';

        // Field: Nguồn khách * (6 exact sources, preserves '' for legacy empty orders, never reset on customerType change)
        const sourceBox = doc.createElement('div');
        sourceBox.className = 'ops-od-v32-field ops-od-v62-cell-source';
        const sourceLbl = doc.createElement('label');
        sourceLbl.className = 'ops-od-v32-lbl';
        sourceLbl.textContent = 'Nguồn khách';
        appendReqStar(doc, sourceLbl);
        const sourceSel = doc.createElement('select');
        sourceSel.className = 'ops-od-v32-input ops-od-v55-select ops-od-v62-source-select';
        sourceSel.setAttribute('data-field', 'customerSource');
        sourceSel.setAttribute('data-customer-inline-field', 'customerSource');
        sourceSel.disabled = isReadOnly;
        const optEmptySrc = doc.createElement('option');
        optEmptySrc.value = '';
        optEmptySrc.textContent = 'Chọn nguồn khách';
        sourceSel.appendChild(optEmptySrc);
        for (const sDef of OPS_CUSTOMER_SOURCES_6) {
          const opt = doc.createElement('option');
          opt.value = sDef.key;
          opt.textContent = sDef.label;
          sourceSel.appendChild(opt);
        }
        const sourceMissingHint = doc.createElement('div');
        sourceMissingHint.className = 'ops-od-v62-source-hint';
        sourceMissingHint.setAttribute('data-customer-source-hint', 'true');
        sourceMissingHint.hidden = true;
        sourceSelRef = sourceSel;
        sourceMissingHintRef = sourceMissingHint;
        syncInlineSourceDomFromDraft({ notifyMissing: false });
        sourceSel.addEventListener('change', () => {
          const nextKey = normalizeOrderCustomerSourceKey(sourceSel.value);
          customerInlineDraft.customerSource = nextKey;
          customerInlineDraft.customerSourceTouched = true;
          customerInlineDraft.customerSourceMissing = !nextKey;
          syncInlineSourceDomFromDraft({ notifyMissing: false });
          customerInlineDirty = true;
          refreshDirtySaveBar();
        });
        sourceBox.append(sourceLbl, sourceSel, sourceMissingHint);

        const cleanCtvSum = sanitizeCustomerDisplayTextM02(customerInlineDraft.ctvName || order.ctvName, '');
        const hasPartnerSum = Boolean(customerInlineDraft.customerMode === 'CTV_AGENCY' || cleanCtvSum);
        const typeSumLabel = formatCustomerTypeLabelM02(customerInlineDraft.customerType || order.customerType, hasPartnerSum);
        const branchDispSummary = formatBranchShortDisplay(order);
        const sumParts = [
          cleanCtvSum ? `${typeSumLabel}: ${cleanCtvSum}` : typeSumLabel,
          branchDispSummary,
          ...(showSalesAssignee ? [formatSalesStaffOnly(order)] : [])
        ].filter((x) => x && x !== '—');

        const topCustRow = doc.createElement('div');
        topCustRow.className = `ops-od-v55-cust-top-grid ops-od-v62-cust-grid ${isMobileLayout ? 'is-mobile' : 'is-desktop'}${showSalesAssignee ? ' is-has-assignee' : ' is-no-assignee'}`;
        topCustRow.setAttribute('data-customer-primary-row', 'true');
        if (typeBox) topCustRow.appendChild(typeBox);
        topCustRow.append(customerPickerCell, guestNameBox, guestPhoneBox, sourceBox);

        // Nhân viên phụ trách — STRICTLY ONLY for non-Sales authorized roles (ZERO DOM for Sales!)
        if (showSalesAssignee) {
          const deskAssigneeBox = doc.createElement('div');
          deskAssigneeBox.className = 'ops-od-v32-field ops-od-v59-cust-desk-col ops-od-v62-cell-assignee';
          deskAssigneeBox.setAttribute('data-order-info-field', 'assignee');
          const deskAssLbl = doc.createElement('span');
          deskAssLbl.className = 'ops-od-v32-lbl';
          deskAssLbl.textContent = 'Nhân viên phụ trách';
          const deskAssVal = doc.createElement('div');
          deskAssVal.className = 'ops-od-v32-input ops-od-v59-cust-readonly-pill';
          const staffStr = formatSalesStaffOnly(order);
          const vpStr = formatBranchShortDisplay(order);
          deskAssVal.textContent = (vpStr && vpStr !== '—' && !staffStr.includes(vpStr))
            ? `${staffStr} · ${vpStr}`
            : staffStr;
          deskAssVal.title = deskAssVal.textContent;
          deskAssigneeBox.append(deskAssLbl, deskAssVal);
          topCustRow.appendChild(deskAssigneeBox);
        }

        // Secondary optional metadata (collapsed by default — keeps IMG_10 & IMG_11 100% clean, preserves legacy orderName/branch/note fields)
        const custMoreDetails = doc.createElement('details');
        custMoreDetails.className = 'ops-od-v55-cust-more';
        custMoreDetails.setAttribute('data-customer-more-details', 'true');
        custMoreDetails.open = customerMoreDetailsOpen;
        custMoreDetails.hidden = !customerMoreDetailsOpen;
        custMoreDetails.addEventListener('toggle', () => {
          customerMoreDetailsOpen = custMoreDetails.open;
        });

        const custMoreSum = doc.createElement('summary');
        custMoreSum.className = 'ops-od-v55-cust-more-sum';
        const sumTextSpan = doc.createElement('span');
        sumTextSpan.textContent = sumParts.length ? sumParts.join(' · ') : 'Thông tin mở rộng';
        custMoreSum.append(sumTextSpan, createDetailSvgIcon(doc, 'chevron'));
        custMoreDetails.appendChild(custMoreSum);

        const custMoreBody = doc.createElement('div');
        custMoreBody.className = 'ops-od-v55-cust-more-body';

        // Legacy optional Tên đơn hàng (only inside collapsed details — never shown on main Sửa đơn row per M35.17!)
        const orderNameField = doc.createElement('div');
        orderNameField.className = 'ops-od-v32-field';
        const orderNameLbl = doc.createElement('label');
        orderNameLbl.className = 'ops-od-v32-lbl';
        orderNameLbl.textContent = 'Tên đơn hàng';
        const orderNameRow = doc.createElement('div');
        orderNameRow.className = 'ops-od-v32-inline-input-row';
        const orderNameInp = doc.createElement('input');
        orderNameInp.type = 'text';
        orderNameInp.className = 'ops-od-v32-input';
        orderNameInp.setAttribute('data-field', 'orderName');
        orderNameInp.setAttribute('data-customer-inline-field', 'orderName');
        orderNameInp.placeholder = resolveDisplayOrderName(order, items, cachedSuppliers) || 'Nhập tên đơn hàng';
        orderNameInp.value = String(customerInlineDraft.orderName || '');
        orderNameInp.addEventListener('input', () => {
          customerInlineDraft.orderName = orderNameInp.value;
          customerInlineDraft.orderNameLocked = true;
          customerInlineDirty = true;
          refreshDirtySaveBar();
        });
        const clearOrderNameBtn = doc.createElement('button');
        clearOrderNameBtn.type = 'button';
        clearOrderNameBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
        clearOrderNameBtn.setAttribute('data-action', 'clear-order-name');
        clearOrderNameBtn.setAttribute('aria-label', 'Xóa tên đơn hàng');
        clearOrderNameBtn.title = 'Xóa tên đơn hàng';
        clearOrderNameBtn.textContent = '\u00d7';
        clearOrderNameBtn.addEventListener('click', () => {
          orderNameInp.value = '';
          customerInlineDraft.orderName = '';
          customerInlineDraft.orderNameLocked = true;
          customerInlineDirty = true;
          refreshDirtySaveBar();
          orderNameInp.focus();
        });
        orderNameRow.append(orderNameInp, clearOrderNameBtn);
        orderNameField.append(orderNameLbl, orderNameRow);
        custMoreBody.appendChild(orderNameField);

        // Compact Ghi chú đơn + Role-locked Văn phòng (ZERO Sales phụ trách text for regular Sales!)
        const extraRow = doc.createElement('div');
        extraRow.className = 'ops-od-v32-cust-extra-row';

        const noteField = doc.createElement('div');
        noteField.className = 'ops-od-v32-field';
        const noteLbl = doc.createElement('label');
        noteLbl.className = 'ops-od-v32-lbl';
        noteLbl.textContent = 'Ghi chú đơn (tùy chọn)';
        const noteInp = doc.createElement('input');
        noteInp.type = 'text';
        noteInp.className = 'ops-od-v32-input';
        noteInp.setAttribute('data-field', 'internalNote');
        noteInp.setAttribute('data-customer-inline-field', 'internalNote');
        noteInp.placeholder = 'Ghi chú chung của đơn hàng...';
        noteInp.value = String(customerInlineDraft.internalNote ?? order.internalNote ?? '');
        noteInp.addEventListener('input', () => {
          customerInlineDraft.internalNote = noteInp.value;
          customerInlineDirty = true;
          refreshDirtySaveBar();
        });
        noteField.append(noteLbl, noteInp);
        extraRow.appendChild(noteField);

        if (canEditBranchOrSalesActor()) {
          const branchField = doc.createElement('div');
          branchField.className = 'ops-od-v32-field';
          const branchLbl = doc.createElement('label');
          branchLbl.className = 'ops-od-v32-lbl';
          branchLbl.textContent = 'Văn phòng';
          const branchInp = doc.createElement('input');
          branchInp.type = 'text';
          branchInp.className = 'ops-od-v32-input';
          branchInp.setAttribute('data-field', 'branch');
          branchInp.setAttribute('data-customer-inline-field', 'branch');
          branchInp.value = String(customerInlineDraft.branch || '');
          branchInp.addEventListener('input', () => {
            customerInlineDraft.branch = branchInp.value;
            customerInlineDirty = true;
            refreshDirtySaveBar();
          });
          branchField.append(branchLbl, branchInp);
          extraRow.appendChild(branchField);
        } else {
          const roMeta = doc.createElement('div');
          roMeta.className = 'ops-od-v32-locked-meta';
          roMeta.setAttribute('data-sales-branch-locked', 'true');
          roMeta.textContent = showSalesAssignee
            ? `Văn phòng: ${formatBranchShortDisplay(order)} · Nhân viên phụ trách: ${formatSalesStaffOnly(order)} (khóa theo quyền)`
            : `Văn phòng: ${formatBranchShortDisplay(order)} (khóa theo quyền)`;
          extraRow.appendChild(roMeta);
        }
        custMoreBody.appendChild(extraRow);
        custMoreDetails.appendChild(custMoreBody);

        pickerEl.innerHTML = '';
        pickerEl.className = 'ops-od-v55-cust-picker-shell';
        pickerEl.append(topCustRow, custMoreDetails);
        inlineCustFormWrap.appendChild(pickerEl);
      } else {
        inlineCustFormWrap.appendChild(pickerEl);
      }

      custBody.appendChild(inlineCustFormWrap);
    } else {
      const cleanCtvName = sanitizeCustomerDisplayTextM02(order.ctvName, '');
      const cleanRetailName = sanitizeCustomerDisplayTextM02(order.retailCustomerName, '');
      const cleanGuestRep = sanitizeCustomerDisplayTextM02(order.guestRepName, '');
      const cleanOrderName = sanitizeCustomerDisplayTextM02(order.orderName, '');
      const hasPartnerFlag = Boolean(cleanCtvName || order.ctvId || order.ctvUid || order.partnerCustomerId || order.agencyId);
      const custModeView = normalizeCustomerModeM02(order.customerType, hasPartnerFlag);
      const custTypeDisp = formatCustomerTypeLabelM02(order.customerType, hasPartnerFlag);
      const custLabel = custModeView === 'CTV_AGENCY'
        ? `${custTypeDisp}${cleanCtvName ? ` · ${cleanCtvName}` : ''}`
        : `${custTypeDisp}${cleanRetailName && cleanRetailName !== cleanGuestRep ? ` · ${cleanRetailName}` : ''}`;
      const guestNameDisp = cleanGuestRep || cleanRetailName || cleanCtvName || '—';
      const phoneDisp = String(order.guestPhone || order.ctvPhone || '').trim() || '—';
      const srcDisp = getOrderCustomerSourceLabel(order.customerSource || order.customerSourceLabel || '') || '—';
      const branchDisp = formatBranchShortDisplay(order);
      const salesDisp = formatSalesStaffOnly(order);

      if (isMobileLayout) {
        const mobRow = doc.createElement('div');
        mobRow.className = 'ops-od-v32-cust-mob-grid';
        mobRow.append(
          mkCustCell('Tên khách', guestNameDisp, 'guestRepName'),
          mkCustCell('Điện thoại', phoneDisp, 'guestPhone')
        );
        custBody.appendChild(mobRow);

        const mobMeta = doc.createElement('div');
        mobMeta.className = 'ops-od-v32-cust-mob-meta';
        mobMeta.setAttribute('data-order-info-field', 'customerType');
        mobMeta.textContent = [custLabel, srcDisp !== '—' ? srcDisp : '', branchDisp, ...(showSalesAssignee ? [salesDisp] : [])].filter((x) => x && x !== '—').join('  ·  ');
        custBody.appendChild(mobMeta);
      } else {
        const deskGrid = doc.createElement('div');
        deskGrid.className = `ops-od-v32-cust-grid${showSalesAssignee ? '' : ' is-no-assignee'}`;
        deskGrid.append(
          mkCustCell('Tên khách', guestNameDisp, 'guestRepName'),
          mkCustCell('Điện thoại', phoneDisp, 'guestPhone'),
          mkCustCell('Loại khách', custLabel, 'customerType'),
          mkCustCell('Nguồn khách', srcDisp, 'customerSource')
        );
        if (showSalesAssignee) {
          deskGrid.appendChild(mkCustCell('Nhân viên phụ trách', salesDisp, 'assignee'));
        }
        custBody.appendChild(deskGrid);
      }

      if (cleanOrderName && cleanOrderName !== guestNameDisp) {
        const ordNameLine = doc.createElement('div');
        ordNameLine.className = 'ops-od-v32-order-name-line';
        ordNameLine.setAttribute('data-order-info-field', 'orderName');
        const lblStrong = doc.createElement('span');
        lblStrong.className = 'ops-od-v32-lbl';
        lblStrong.textContent = 'Tên đơn hàng: ';
        const valStrong = doc.createElement('strong');
        valStrong.textContent = cleanOrderName;
        ordNameLine.append(lblStrong, valStrong);
        custBody.appendChild(ordNameLine);
      }
    }

    const backfillRefView = normalizeBookingDateIso(order.backfillReferenceDate);
    if (backfillRefView) {
      const backfillMeta = doc.createElement('div');
      backfillMeta.className = 'ops-od-v32-sub-meta';
      backfillMeta.setAttribute('data-order-info-field', 'backfillReferenceDate');
      backfillMeta.textContent = `Ngày đặt gốc tham chiếu (nhập bù): ${formatDateDdMmYyyy(backfillRefView)}`;
      custBody.appendChild(backfillMeta);
    }

    const orderNoteText = String(order.internalNote || '').trim();
    if (orderNoteText) {
      const noteStrip = doc.createElement('div');
      noteStrip.className = 'ops-od-note-strip';
      noteStrip.setAttribute('data-order-info-field', 'internalNote');
      const noteStrong = doc.createElement('strong');
      noteStrong.textContent = 'Ghi chú: ';
      noteStrip.append(noteStrong, doc.createTextNode(orderNoteText));
      custBody.appendChild(noteStrip);
    }

    // T26-M02: Read-only Ưu đãi CTV block + inline `?` help guide (Sales strictly read-only, 0 edit/select buttons)
    const offerStrip = doc.createElement('div');
    offerStrip.className = 'ops-od-offer-strip';
    offerStrip.setAttribute('data-ops-order-ctv-offer', '1');
    const offerRow = doc.createElement('div');
    offerRow.className = 'ops-od-offer-row';
    const offerTitle = doc.createElement('strong');
    offerTitle.textContent = isMobileLayout ? 'Ưu đãi CTV (Chỉ đọc):' : 'Ưu đãi CTV:';

    const ctvOfferCode = String(
      order.voucherRefundReviewCode
      || order.ctvVoucherCode
      || order.appliedVoucherCode
      || order.voucherCode
      || order.appliedOffer?.voucherCode
      || order.loyaltyVoucherCode
      || ''
    ).trim().toUpperCase();
    const ctvOfferValueVnd = Math.max(
      0,
      Math.round(Number(
        order.ctvVoucherValueVnd
        ?? order.appliedVoucherValueVnd
        ?? order.voucherDiscountVnd
        ?? order.appliedOffer?.valueVnd
        ?? 0
      ) || 0)
    );
    const ctvDirectRedeemPts = Math.max(0, Math.round(Number(order.directRedeemPoints || order.appliedOffer?.directRedeemPoints || 0) || 0));
    const ctvOfferStatus = String(
      order.ctvVoucherStatus
      || order.voucherRefundReviewStatus
      || order.voucherStatus
      || order.appliedVoucherStatus
      || order.appliedOffer?.status
      || ''
    ).trim().toUpperCase();
    const ordSrcCh = String(order.sourceChannel || order.channel || '').trim().toLowerCase();
    const isOutsideWebOrder = ordSrcCh === 'zalo' || ordSrcCh === 'outside_web' || ordSrcCh === 'offline' || ordSrcCh === 'manual';

    const offerValPill = doc.createElement('span');
    if (ctvOfferCode) {
      offerValPill.className = 'ops-od-offer-pill';
      offerValPill.setAttribute('data-ctv-voucher-readonly', '1');
      offerValPill.setAttribute('data-ctv-applied-voucher', ctvOfferCode);
      offerValPill.textContent = `Mã voucher CTV đã áp: ${ctvOfferCode}${ctvOfferValueVnd > 0 ? ` (-${formatVnd(ctvOfferValueVnd)})` : ''}`;
    } else if (ctvDirectRedeemPts > 0) {
      offerValPill.className = 'ops-od-offer-pill';
      offerValPill.setAttribute('data-ctv-voucher-readonly', '1');
      offerValPill.textContent = `CTV đổi ${ctvDirectRedeemPts} điểm (-${formatVnd(ctvDirectRedeemPts * 1000)})`;
    } else if (isOutsideWebOrder) {
      offerValPill.className = 'ops-od-offer-pill is-muted';
      offerValPill.setAttribute('data-ctv-voucher-outside-note', '1');
      offerValPill.textContent = 'Đơn Zalo / ngoài Web: không áp dụng ưu đãi';
    } else {
      offerValPill.className = 'ops-od-offer-pill is-muted';
      offerValPill.textContent = isMobileLayout ? 'Không áp dụng ưu đãi' : 'Không áp dụng';
    }

    offerRow.append(offerTitle, offerValPill);

    if (ctvOfferStatus === 'PENDING_REFUND_REVIEW') {
      const pendRefPill = doc.createElement('span');
      pendRefPill.className = 'ops-od-offer-pill is-pending-refund';
      pendRefPill.setAttribute('data-voucher-refund-status', 'PENDING_REFUND_REVIEW');
      pendRefPill.textContent = 'Chờ duyệt hoàn/thu hồi';
      offerRow.appendChild(pendRefPill);
    }

    const offerHelpBtn = doc.createElement('button');
    offerHelpBtn.type = 'button';
    offerHelpBtn.className = 'ops-od-offer-help-btn';
    offerHelpBtn.setAttribute('data-ops-offer-help-btn', '1');
    offerHelpBtn.setAttribute('aria-label', 'Hướng dẫn quy định ưu đãi CTV');
    offerHelpBtn.setAttribute('aria-expanded', 'false');
    offerHelpBtn.textContent = '?';

    const offerHelpPop = doc.createElement('div');
    offerHelpPop.className = 'ops-od-offer-help-pop';
    offerHelpPop.setAttribute('data-ops-offer-help-popover', '1');
    offerHelpPop.setAttribute('role', 'region');
    offerHelpPop.hidden = true;

    const offerHelpCopy = doc.createElement('div');
    offerHelpCopy.setAttribute('data-offer-help-copy', '1');
    offerHelpCopy.textContent = SALES_OFFER_HELP_TEXT_MUC_E;

    const offerRulesDetail = doc.createElement('div');
    offerRulesDetail.setAttribute('data-loyalty-rules-inline-detail', '1');
    offerRulesDetail.hidden = true;
    offerRulesDetail.style.cssText = 'margin-top:6px;padding-top:6px;border-top:1px dashed #CBD5E1;font-size:12px;color:#475569';
    offerRulesDetail.textContent = 'Quy chế điểm & hạng: Đơn Web tích 5–7 điểm/đêm theo hạng, ngoài Web 1 điểm/đêm; 1 điểm = 1.000đ. Đơn đã xác nhận bị hủy chuyển voucher sang Chờ duyệt hoàn/thu hồi (Founder/Lan Anh xử lý, không hoàn tiền mặt).';

    const offerRulesLink = doc.createElement('button');
    offerRulesLink.type = 'button';
    offerRulesLink.className = 'ops-od-offer-rules-link';
    offerRulesLink.setAttribute('data-loyalty-rules-link', '1');
    offerRulesLink.textContent = LOYALTY_RULES_LINK_LABEL;
    offerRulesLink.addEventListener('click', (ev) => {
      ev.stopPropagation();
      offerRulesDetail.hidden = !offerRulesDetail.hidden;
    });

    offerHelpPop.append(offerHelpCopy, offerRulesLink, offerRulesDetail);
    offerHelpBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const nextOpen = offerHelpPop.hidden;
      offerHelpPop.hidden = !nextOpen;
      offerHelpBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    });

    offerRow.appendChild(offerHelpBtn);
    offerStrip.append(offerRow, offerHelpPop);
    if (!isMobileLayout) {
      offerStrip.classList.add('is-inline-head');
      if (custHeadRight.childNodes.length > 0) {
        const sepDot = doc.createElement('span');
        sepDot.className = 'ops-od-v64-head-sep';
        sepDot.setAttribute('aria-hidden', 'true');
        sepDot.textContent = '\u00b7';
        custHeadRight.appendChild(sepDot);
      }
      custHeadRight.appendChild(offerStrip);
    } else {
      custBody.appendChild(offerStrip);
    }

    custCard.appendChild(custBody);
    m01MainCol.appendChild(custCard);

    function buildSingleOrderPaymentQrButton(btnClass = 'ops-od-v32-qr-btn', withIcon = true) {
      if (!canShowPaymentQr()) return null;
      const initQrOrder = {
        ...order,
        pricingStatus: calc.isPendingPrice ? 'PENDING_PRICE' : 'COMPLETE',
        totalReceivable: calc.isPendingPrice ? null : calc.totalReceivable,
        actualReceived: actualReceivedInit,
        remainingReceivable: remainingInit
      };
      const initQrElig = canOpenOrderPaymentQrUi(initQrOrder, { allowOverRemaining: false });
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = btnClass;
      btn.setAttribute('data-action', 'open-payment-qr');
      btn.setAttribute('data-m01-qr-btn', 'true');
      btn.setAttribute('aria-expanded', inlineQrOpen ? 'true' : 'false');
      if (withIcon) btn.appendChild(createDetailSvgIcon(doc, 'qr'));
      btn.appendChild(doc.createTextNode('Tạo QR'));
      btn.disabled = !initQrElig.ok;
      btn.title = initQrElig.ok
        ? `Tạo mã QR thanh toán cho đơn ${order.orderCode}`
        : initQrElig.message;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        if (destroyed) return;
        if (inlineQrOpen) {
          inlineQrOpen = false;
          destroyActiveInlineQr();
          renderAll();
          return;
        }
        const curCalc = computeOrderLive(order, items);
        const curRem = curCalc.isPendingPrice ? 0 : computeOrderRemainingReceivable(order, curCalc.totalReceivable);
        if (!curCalc.isPendingPrice && curRem <= 0) {
          ctx.onToast?.('Đơn hàng đã thu đủ tiền.', 'info');
          return;
        }
        const curQrOrder = {
          ...order,
          pricingStatus: curCalc.isPendingPrice ? 'PENDING_PRICE' : 'COMPLETE',
          totalReceivable: curCalc.isPendingPrice ? null : curCalc.totalReceivable,
          actualReceived: Math.max(0, Math.round(Number(order.actualReceived) || 0)),
          remainingReceivable: curRem
        };
        const curQrElig = canOpenOrderPaymentQrUi(curQrOrder, { allowOverRemaining: false });
        if (!curQrElig.ok) {
          ctx.onToast?.(curQrElig.message, curQrElig.error === 'ORDER_ALREADY_PAID' ? 'info' : 'warn');
          return;
        }
        inlineQrOpen = true;
        finDetailsExpanded = true;
        renderAll();
      });
      return btn;
    }

    function buildInlineOrderPaymentQrSlotEl() {
      if (!inlineQrOpen || !canShowPaymentQr()) return null;
      const curCalc = computeOrderLive(order, items);
      const curRem = curCalc.isPendingPrice ? 0 : computeOrderRemainingReceivable(order, curCalc.totalReceivable);
      const curQrOrder = {
        ...order,
        pricingStatus: curCalc.isPendingPrice ? 'PENDING_PRICE' : 'COMPLETE',
        totalReceivable: curCalc.isPendingPrice ? null : curCalc.totalReceivable,
        actualReceived: Math.max(0, Math.round(Number(order.actualReceived) || 0)),
        remainingReceivable: curRem
      };
      const slot = doc.createElement('div');
      slot.className = 'ops-od-v60-inline-qr-slot';
      slot.setAttribute('data-order-detail-inline-qr-slot', 'true');
      const dataEnv = String(ctx?.bootstrap?.config?.activeDataEnv || order.dataEnv || 'pilot').toLowerCase();
      const bankAccounts = ctx?.bootstrap?.config?.financeLiveConfig?.bankAccounts
        || ctx?.bootstrap?.financeLiveConfig?.bankAccounts
        || [];
      activeInlineQrCtrl = mountInlineOrderPaymentQr({
        container: slot,
        order: curQrOrder,
        dataEnv,
        bankAccounts,
        allowOverRemaining: false,
        autoGenerate: true,
        opsClient: ctx.client,
        payerType: normalizeCustomerModeM02(order.customerType) === 'CTV_AGENCY' ? 'CTV' : 'CUSTOMER',
        touchpoint: 'order_detail',
        doc,
        onToast: ctx.onToast,
        onCollapse: () => {
          inlineQrOpen = false;
          destroyActiveInlineQr();
          renderAll();
        }
      });
      return slot;
    }

    // === BLOCK 2..N: DỊCH VỤ CARDS (1:1 IMG_30 & IMG_31) + DASHED "+ Thêm dịch vụ" ===
    if (shouldShowReplyCheckButton()) {
      const replyToolsBar = doc.createElement('div');
      replyToolsBar.className = 'ops-od-v32-reply-bar';
      const syncRepliesBtn = doc.createElement('button');
      syncRepliesBtn.type = 'button';
      syncRepliesBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
      syncRepliesBtn.setAttribute('data-action', 'check-supplier-replies');
      syncRepliesBtn.disabled = replyCheckBusy;
      syncRepliesBtn.textContent = replyCheckBusy ? 'Đang kiểm tra phản hồi NCC...' : 'Kiểm tra phản hồi NCC';
      syncRepliesBtn.addEventListener('click', () => runReplyCheck({ simulate: false }));
      replyToolsBar.appendChild(syncRepliesBtn);

      if (isOrderPilotEnv() && items.some(isPilotSimulatedWaitingItem)) {
        const simReplyBtn = doc.createElement('button');
        simReplyBtn.type = 'button';
        simReplyBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
        simReplyBtn.setAttribute('data-action', 'simulate-pilot-supplier-reply');
        simReplyBtn.disabled = replyCheckBusy;
        simReplyBtn.textContent = 'Mô phỏng NCC trả CODE (Pilot)';
        simReplyBtn.addEventListener('click', () => runReplyCheck({ simulate: true }));
        replyToolsBar.appendChild(simReplyBtn);
      }
      m01MainCol.appendChild(replyToolsBar);
    }

    // "+ Thêm dịch vụ" forest-green button (#154033) — right side of last card's action row on Desktop, full-width below service card on Mobile
    const curActorForAddSvc = ctx.actor || ctx.bootstrap?.actor || {};
    const actorCanCreateEditOrder = Boolean(
      curActorForAddSvc.canCreateEditOrder === true
      || curActorForAddSvc.permissions?.canCreateEditOrder === true
    );
    const canShowAddServiceBtn = !isLocked
      && !isPersonaReadOnlyActor()
      && (!isRestrictedPayAcc || (actorCanCreateEditOrder && !isPaymentAccountantActor()));
    let addSvcBtn = null;
    if (canShowAddServiceBtn) {
      addSvcBtn = doc.createElement('button');
      addSvcBtn.type = 'button';
      addSvcBtn.className = 'ops-od-m01-add-svc-dashed ops-do-add-svc-btn ops-od-v59-add-svc-forest';
      addSvcBtn.setAttribute('data-action', 'add-service');
      addSvcBtn.textContent = '+ Thêm dịch vụ';
      addSvcBtn.addEventListener('click', () => {
        if (order.isLocked === true) return;
        openAddServiceModal();
      });
    }

    const placeAddSvcInlineOnDesktop = Boolean(addSvcBtn && !isMobileLayout && items.length > 0);
    const svcList = doc.createElement('div');
    svcList.className = 'ops-svc-list ops-od-v32-svc-list';
    items.forEach((item, idx) => {
      const isLast = idx === items.length - 1;
      svcList.appendChild(buildServiceCard(item, idx, isReadOnly, {
        desktopAddSvcBtn: (placeAddSvcInlineOnDesktop && isLast) ? addSvcBtn : null
      }));
    });
    m01MainCol.appendChild(svcList);

    if (addSvcBtn && !placeAddSvcInlineOnDesktop) {
      m01MainCol.appendChild(addSvcBtn);
    }

    // === FULL-WIDTH BOTTOM SECTION (Desktop 1:1 Sua-don-Desktop-chot & Mobile 1:1 Sua-don-Mobile-chot) ===
    const m01SideCol = doc.createElement('aside');
    m01SideCol.className = 'ops-od-m01-side-col ops-od-v32-side-col';

    const m01FinCard = doc.createElement('section');
    m01FinCard.className = `ops-od-m01-fin-card ops-od-v32-card ops-od-v59-fin-card${isMobileLayout ? ' is-mobile' : ' is-desktop'}`;
    m01FinCard.setAttribute('data-m01-finance-card', 'true');
    m01FinCard.setAttribute('data-m01-finance-rows-mode', showActualPaid ? '8_rows_accountant' : '6_rows_sales_ceo_manager');

    const curVatStatus = String(inlineVatState.status || order.invoiceStatus || order.vatStatus || '').trim().toLowerCase();
    const curVatLabel = VAT_STATUS_LABELS_VI[curVatStatus] || '';
    const canShowVatBtn = Boolean(canRequestVat && order.status !== 'cancelled' && order.status !== 'deleted' && order.isDeleted !== true);

    const buildInlineVatFormEl = () => {
      if (!inlineVatOpen || !canRequestVat) return null;
      const vatFormBox = doc.createElement('div');
      vatFormBox.className = 'ops-od-m01-vat-form';
      vatFormBox.setAttribute('data-inline-vat-form', 'true');
      const isVatLocked = curVatStatus === 'processing'
        || curVatStatus === 'issued'
        || Boolean(conflictBannerState && conflictBannerState.scope === 'vat');
      const liveTotalReceivable = calc.isPendingPrice
        ? Math.max(0, Math.round(Number(order.totalReceivable) || 0))
        : Math.max(0, Math.round(Number(calc.totalReceivable) || 0));
      if (!inlineVatState.requestedAmountDirty && !String(inlineVatState.requestedAmount || '').trim() && liveTotalReceivable > 0) {
        inlineVatState.requestedAmount = String(liveTotalReceivable);
      }

      const vatHeadNote = doc.createElement('div');
      vatHeadNote.className = 'ops-od-net-perm-hint';
      vatHeadNote.setAttribute('data-inline-vat-status', curVatStatus || 'pending');
      vatHeadNote.textContent = curVatLabel
        ? `Trạng thái: ${curVatLabel}${isVatLocked ? ' (Chỉ xem — đã khóa chỉnh sửa)' : ''}`
        : 'Điền thông tin xuất hóa đơn VAT cho đơn hàng này:';
      vatFormBox.appendChild(vatHeadNote);

      // M35.09: Bộ chọn Loại hóa đơn (Doanh nghiệp / Cá nhân)
      const activeBuyerType = normalizeVatBuyerType(inlineVatState.buyerType);
      const buyerLabels = getVatBuyerFieldLabels(activeBuyerType);
      const buyerTypeToggle = renderVatBuyerTypeToggle({
        doc,
        value: activeBuyerType,
        disabled: isVatLocked,
        onChange: (nextType) => {
          const prevType = normalizeVatBuyerType(inlineVatState.buyerType);
          const resolvedType = normalizeVatBuyerType(nextType);
          inlineVatState.buyerType = resolvedType;
          if (prevType === VAT_BUYER_TYPES.BUSINESS && resolvedType === VAT_BUYER_TYPES.INDIVIDUAL) {
            inlineVatState.taxCode = '';
            inlineVatState.companyName = '';
            inlineVatState.companyAddress = '';
            inlineVatState.mstLookupState = 'idle';
            inlineVatState.mstLookupMessage = '';
            inlineVatState.lastLookedUpMst = '';
            inlineVatState.verifiedGdt = false;
            for (const inp of inlineVatInputsRef) {
              const fld = inp?.getAttribute?.('data-vat-field');
              if (fld === 'taxCode' || fld === 'companyName' || fld === 'companyAddress') {
                inp.value = '';
              }
            }
          } else if (resolvedType === VAT_BUYER_TYPES.INDIVIDUAL && inlineVatState.mstLookupState === 'failed' && !String(inlineVatState.taxCode || '').trim()) {
            inlineVatState.mstLookupState = 'idle';
            inlineVatState.mstLookupMessage = '';
          }
          renderAll();
        }
      });
      vatFormBox.appendChild(buyerTypeToggle);

      // M35.09: Ô MST + nút Tra cứu MST ngay bên cạnh + tự động tra khi blur nếu hợp lệ 10/13 số
      const mstFld = doc.createElement('div');
      mstFld.style.cssText = 'display:flex;flex-direction:column;gap:3px;font-size:12px;';
      const mstSp = doc.createElement('span');
      mstSp.textContent = activeBuyerType === VAT_BUYER_TYPES.INDIVIDUAL
        ? 'Mã số thuế cá nhân (tùy chọn)'
        : 'MST *';
      const mstRow = doc.createElement('div');
      mstRow.className = 'ops-vat-mst-row';
      const mstInp = doc.createElement('input');
      mstInp.type = 'text';
      mstInp.className = 'ops-input';
      mstInp.placeholder = activeBuyerType === VAT_BUYER_TYPES.INDIVIDUAL
        ? 'Nhập MST cá nhân nếu có'
        : 'Nhập Mã số thuế (10 hoặc 13 số)';
      mstInp.setAttribute('data-vat-field', 'taxCode');
      mstInp.value = inlineVatState.taxCode || '';
      mstInp.readOnly = isVatLocked;
      mstInp.addEventListener('input', () => {
        if (isVatLocked) return;
        inlineVatState.taxCode = mstInp.value;
        if (inlineVatState.mstLookupMessage) {
          inlineVatState.mstLookupMessage = '';
          inlineVatState.mstLookupState = '';
        }
      });
      mstInp.addEventListener('blur', () => {
        if (isVatLocked) return;
        const val = String(mstInp.value || '').trim();
        if (!val || val === inlineVatState.lastLookedUpMst) return;
        if (validateVietnamTaxCodeStrictClient(val).ok) {
          runInlineVatMstLookup({ silentEmpty: true });
        }
      });
      inlineVatInputsRef.push(mstInp);

      const lookupBtn = doc.createElement('button');
      lookupBtn.type = 'button';
      lookupBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      lookupBtn.setAttribute('data-action', 'lookup-inline-vat-mst');
      lookupBtn.disabled = isVatLocked || inlineVatState.mstLookupBusy;
      lookupBtn.textContent = inlineVatState.mstLookupBusy ? 'Đang tra...' : 'Tra cứu MST';
      lookupBtn.addEventListener('click', () => runInlineVatMstLookup({ silentEmpty: false }));

      mstRow.append(mstInp, lookupBtn);
      mstFld.append(mstSp, mstRow);

      if (inlineVatState.mstLookupMessage) {
        const mstFb = doc.createElement('div');
        const fbTone = inlineVatState.mstLookupState === 'found'
          ? 'is-found'
          : (inlineVatState.mstLookupState === 'failed' ? 'is-error' : 'is-warn');
        mstFb.className = `ops-vat-mst-feedback ${fbTone}`;
        mstFb.setAttribute('data-inline-vat-mst-status', inlineVatState.mstLookupState || 'info');
        mstFb.setAttribute('role', 'status');
        mstFb.textContent = inlineVatState.mstLookupMessage;
        mstFld.appendChild(mstFb);
      }
      vatFormBox.appendChild(mstFld);

      const vatFieldsSpec = [
        {
          key: 'companyName',
          label: activeBuyerType === VAT_BUYER_TYPES.INDIVIDUAL ? 'Tên người mua *' : 'Tên đơn vị *',
          placeholder: buyerLabels.namePlaceholder
        },
        { key: 'companyAddress', label: buyerLabels.addressLabel, placeholder: buyerLabels.addressPlaceholder },
        { key: 'buyerEmail', label: 'Email nhận hóa đơn', placeholder: 'email@congty.vn' }
      ];
      for (const vf of vatFieldsSpec) {
        const fld = doc.createElement('label');
        fld.style.cssText = 'display:flex;flex-direction:column;gap:3px;font-size:12px;';
        const sp = doc.createElement('span');
        sp.textContent = vf.label;
        const inp = doc.createElement('input');
        inp.type = vf.key === 'buyerEmail' ? 'email' : 'text';
        inp.className = 'ops-input';
        inp.placeholder = vf.placeholder;
        inp.setAttribute('data-vat-field', vf.key);
        inp.value = inlineVatState[vf.key] || '';
        inp.readOnly = isVatLocked;
        inp.addEventListener('input', () => {
          if (isVatLocked) return;
          inlineVatState[vf.key] = inp.value;
        });
        inlineVatInputsRef.push(inp);
        fld.append(sp, inp);
        vatFormBox.appendChild(fld);
      }

      // v6.11.58: Editable Số tiền yêu cầu xuất VAT (defaults to Tổng phải thu, validated > 0 and <= Tổng phải thu)
      const amtFld = doc.createElement('label');
      amtFld.style.cssText = 'display:flex;flex-direction:column;gap:3px;font-size:12px;';
      const amtSp = doc.createElement('span');
      amtSp.textContent = 'Số tiền yêu cầu xuất VAT';
      const amtInp = doc.createElement('input');
      amtInp.type = 'text';
      amtInp.inputMode = 'numeric';
      amtInp.className = 'ops-input';
      amtInp.placeholder = liveTotalReceivable > 0 ? formatVndNumberDots(liveTotalReceivable) : 'Nhập số tiền xuất VAT';
      amtInp.setAttribute('data-vat-field', 'requestedAmount');
      const initAmtParsed = parseStrictVndInput(inlineVatState.requestedAmount, { allowEmpty: true, allowNegative: false });
      amtInp.value = (initAmtParsed.ok && !initAmtParsed.isEmpty && initAmtParsed.value !== null)
        ? formatVndNumberDots(initAmtParsed.value)
        : String(inlineVatState.requestedAmount || '');
      amtInp.readOnly = isVatLocked;
      const amtWarn = doc.createElement('div');
      amtWarn.className = 'ops-help';
      amtWarn.style.color = '#DC2626';
      amtWarn.setAttribute('role', 'alert');
      amtWarn.hidden = true;

      let vatSubmitBtnRef = null;
      const syncInlineVatAmountWarn = () => {
        const rawStr = String(inlineVatState.requestedAmount ?? '').trim();
        if (!rawStr) {
          if (liveTotalReceivable <= 0) {
            amtWarn.setAttribute('data-vat-amount-warning', 'invalid');
            amtWarn.textContent = 'Số tiền yêu cầu xuất VAT phải lớn hơn 0đ.';
            amtWarn.hidden = false;
            if (vatSubmitBtnRef && !inlineVatBusy) vatSubmitBtnRef.disabled = true;
            return;
          }
          amtWarn.removeAttribute('data-vat-amount-warning');
          amtWarn.textContent = '';
          amtWarn.hidden = true;
          if (vatSubmitBtnRef && !inlineVatBusy) vatSubmitBtnRef.disabled = false;
          return;
        }
        const parsed = parseStrictVndInput(rawStr, { allowEmpty: false, allowNegative: false });
        if (!parsed.ok || parsed.value === null || parsed.value <= 0) {
          amtWarn.setAttribute('data-vat-amount-warning', 'invalid');
          amtWarn.textContent = 'Số tiền yêu cầu xuất VAT phải là số nguyên dương lớn hơn 0đ.';
          amtWarn.hidden = false;
          if (vatSubmitBtnRef && !inlineVatBusy) vatSubmitBtnRef.disabled = true;
        } else if (liveTotalReceivable > 0 && parsed.value > liveTotalReceivable) {
          amtWarn.setAttribute('data-vat-amount-warning', 'exceeds');
          amtWarn.textContent = `Số tiền yêu cầu xuất VAT (${formatVnd(parsed.value)}) không được vượt quá Tổng phải thu (${formatVnd(liveTotalReceivable)}).`;
          amtWarn.hidden = false;
          if (vatSubmitBtnRef && !inlineVatBusy) vatSubmitBtnRef.disabled = true;
        } else {
          amtWarn.removeAttribute('data-vat-amount-warning');
          amtWarn.textContent = '';
          amtWarn.hidden = true;
          if (vatSubmitBtnRef && !inlineVatBusy) vatSubmitBtnRef.disabled = false;
        }
      };

      amtInp.addEventListener('input', () => {
        if (isVatLocked) return;
        inlineVatState.requestedAmountDirty = true;
        const raw = amtInp.value.trim();
        if (!raw) {
          inlineVatState.requestedAmount = '';
          syncInlineVatAmountWarn();
          return;
        }
        const digitsOnly = raw.replace(/[.,\sđ₫]/gi, '');
        if (/^\d+$/.test(digitsOnly)) {
          const n = Number(digitsOnly);
          if (Number.isSafeInteger(n)) {
            inlineVatState.requestedAmount = String(n);
            const formatted = formatVndNumberDots(n);
            if (amtInp.value !== formatted) amtInp.value = formatted;
          } else {
            inlineVatState.requestedAmount = raw;
          }
        } else {
          inlineVatState.requestedAmount = raw;
        }
        syncInlineVatAmountWarn();
      });
      amtInp.addEventListener('blur', () => {
        if (isVatLocked) return;
        const parsed = parseStrictVndInput(inlineVatState.requestedAmount, { allowEmpty: true, allowNegative: false });
        if (parsed.ok && !parsed.isEmpty && parsed.value !== null && parsed.value > 0) {
          amtInp.value = formatVndNumberDots(parsed.value);
        }
        syncInlineVatAmountWarn();
      });
      inlineVatInputsRef.push(amtInp);
      amtFld.append(amtSp, amtInp, amtWarn);
      vatFormBox.appendChild(amtFld);

      const noteFld = doc.createElement('label');
      noteFld.style.cssText = 'display:flex;flex-direction:column;gap:3px;font-size:12px;';
      const noteSp = doc.createElement('span');
      noteSp.textContent = 'Ghi chú VAT';
      const noteInp = doc.createElement('input');
      noteInp.type = 'text';
      noteInp.className = 'ops-input';
      noteInp.placeholder = 'Ghi chú thêm cho Kế toán thuế';
      noteInp.setAttribute('data-vat-field', 'note');
      noteInp.value = inlineVatState.note || '';
      noteInp.readOnly = isVatLocked;
      noteInp.addEventListener('input', () => {
        if (isVatLocked) return;
        inlineVatState.note = noteInp.value;
      });
      inlineVatInputsRef.push(noteInp);
      noteFld.append(noteSp, noteInp);
      vatFormBox.appendChild(noteFld);

      if (!isVatLocked) {
        const vatSubmitBtn = doc.createElement('button');
        vatSubmitBtn.type = 'button';
        vatSubmitBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
        vatSubmitBtn.setAttribute('data-action', 'submit-inline-vat');
        vatSubmitBtn.disabled = inlineVatBusy;
        vatSubmitBtn.textContent = curVatStatus ? 'Cập nhật yêu cầu VAT' : 'Gửi yêu cầu VAT';
        vatSubmitBtn.addEventListener('click', handleSubmitInlineVatRequest);
        vatSubmitBtnRef = vatSubmitBtn;
        vatFormBox.appendChild(vatSubmitBtn);
      }
      syncInlineVatAmountWarn();
      return vatFormBox;
    };

    const buildSupplierPayPanelEl = () => {
      if (!supplierPayPanelOpen) return null;
      const payPanel = doc.createElement('div');
      payPanel.className = 'ops-od-m01-pay-panel';
      payPanel.setAttribute('data-supplier-payment-panel', 'true');
      if (showActualPaid) {
        if (canManagePaymentScheduleActor() && !isLocked) {
          const btnSchedSide = doc.createElement('button');
          btnSchedSide.type = 'button';
          btnSchedSide.className = 'ops-btn ops-btn-outline ops-btn-sm';
          btnSchedSide.setAttribute('data-action', 'side-open-payment-schedule');
          btnSchedSide.textContent = 'Đặt lịch thanh toán NCC';
          btnSchedSide.addEventListener('click', openDetailPaymentScheduleModal);
          const btnOffSide = doc.createElement('button');
          btnOffSide.type = 'button';
          btnOffSide.className = 'ops-btn ops-btn-outline ops-btn-sm';
          btnOffSide.setAttribute('data-action', 'side-open-credit-offset');
          btnOffSide.textContent = 'Đề xuất cấn trừ NCC';
          btnOffSide.addEventListener('click', openDetailCreditOffsetModal);
          payPanel.append(btnSchedSide, btnOffSide);
        }
        if (typeof ctx.navigate === 'function') {
          const btnPcSide = doc.createElement('button');
          btnPcSide.type = 'button';
          btnPcSide.className = 'ops-btn ops-btn-neutral ops-btn-sm';
          btnPcSide.setAttribute('data-action', 'side-open-vouchers');
          btnPcSide.textContent = 'Mở Tài chính / Phiếu chi';
          btnPcSide.addEventListener('click', () => ctx.navigate('vouchers', { orderCode: order.orderCode }));
          payPanel.appendChild(btnPcSide);
        }
      } else {
        const pLbl = doc.createElement('span');
        pLbl.className = 'ops-od-net-perm-hint';
        pLbl.textContent = 'Đề xuất hạn thanh toán NCC (Sales chỉ đề xuất, không tự duyệt chi / lập PC)';
        const pDate = doc.createElement('input');
        pDate.type = 'date';
        pDate.className = 'ops-input';
        pDate.setAttribute('data-field', 'proposedPaymentDueDate');
        pDate.value = proposeDueDraft.dueDate || String(order.proposedPaymentDueDate || '').slice(0, 10);
        pDate.readOnly = isReadOnly;
        pDate.addEventListener('input', () => { proposeDueDraft.dueDate = pDate.value; });
        const pBtn = doc.createElement('button');
        pBtn.type = 'button';
        pBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
        pBtn.setAttribute('data-action', 'submit-propose-due-date');
        pBtn.disabled = isReadOnly;
        pBtn.textContent = 'Gửi đề xuất hạn thanh toán';
        pBtn.addEventListener('click', handleSubmitProposeDueDate);
        payPanel.append(pLbl, pDate, pBtn);
      }
      return payPanel;
    };

    const buildRecEditRowEl = () => {
      if (!editingReceivable || isReadOnly) return null;
      const wrapRec = doc.createElement('div');
      const recEditRow = doc.createElement('div');
      recEditRow.style.cssText = 'display:flex;gap:6px;margin-top:4px;align-items:center';
      const recInp = doc.createElement('input');
      recInp.type = 'text';
      recInp.inputMode = 'numeric';
      recInp.className = 'ops-line-num-input';
      recInp.setAttribute('data-field', 'totalReceivableInline');
      recInp.value = formatVndNumberDots(order.totalReceivable || 0);
      const recErr = doc.createElement('div');
      recErr.className = 'ops-help';
      recErr.style.color = '#DC2626';
      recErr.hidden = true;
      const recVndCtrl = bindVndMoneyInput(recInp, {
        allowEmpty: false,
        errorEl: recErr,
        onValidChange: (val) => {
          order.totalReceivable = val ?? 0;
          refreshLiveNumbers();
        }
      });
      vndControllers.push(recVndCtrl);
      const recSave = doc.createElement('button');
      recSave.type = 'button';
      recSave.className = 'ops-btn ops-btn-primary ops-btn-sm';
      recSave.setAttribute('data-action', 'save-total-receivable-inline');
      recSave.textContent = 'Lưu';
      recSave.addEventListener('click', async () => {
        if (order.isLocked === true || isPersonaReadOnlyActor()) {
          ctx.onToast('Đơn đã khóa sổ, không thể cập nhật Tổng thu.', 'error');
          return;
        }
        const strict = parseStrictVndInput(recInp.value, { allowEmpty: false });
        if (!strict.ok) {
          ctx.onToast(strict.message || 'Tổng thu chưa đúng định dạng số nguyên VND.', 'error');
          recInp.focus();
          return;
        }
        recSave.disabled = true;
        try {
          const nextRec = strict.value ?? 0;
          await ctx.client.updateOrderHeader(order.orderCode, { totalReceivable: nextRec });
          order.totalReceivable = nextRec;
          if (nextRec > 0 && String(order.pricingStatus || '').trim().toUpperCase() === 'PENDING_PRICE') {
            order.pricingStatus = 'COMPLETE';
          }
          editingReceivable = false;
          ctx.onToast('Đã cập nhật Tổng thu.', 'success');
          renderAll();
          fetchComments({ markRead: commentsOpen });
        } catch (err) {
          if (isRbacPermissionsUpdatedError(err)) {
            showRbacPermissionsUpdatedBanner(err, null);
          } else {
            ctx.onToast(err?.message || 'Không thể cập nhật Tổng thu.', 'error');
          }
          recSave.disabled = false;
        }
      });
      recEditRow.append(recInp, recSave);
      wrapRec.append(recEditRow, recErr);
      return wrapRec;
    };

    const addM01RowTo = (parentEl, rowKey, label, valText, valCls = '', extraAttrs = {}) => {
      const r = doc.createElement('div');
      r.className = 'ops-od-m01-fin-row';
      r.setAttribute('data-m01-fin-row', rowKey);
      for (const [ak, av] of Object.entries(extraAttrs)) {
        r.setAttribute(ak, av);
      }
      const l = doc.createElement('span');
      l.textContent = label;
      const v = doc.createElement('span');
      v.className = `ops-od-m01-fin-val${valCls ? ` ${valCls}` : ''}`;
      v.setAttribute('data-m01-fin-val', rowKey);
      v.textContent = valText;
      r.append(l, v);
      parentEl.appendChild(r);
      return { row: r, labelEl: l, valEl: v };
    };

    let m01TotalRecVal = null;
    let m01RemRecVal = null;
    let m01QrBtn = null;
    let m01TotalNetVal = null;
    let m01TotalPayVal = null;
    let m01RemPayVal = null;
    let m01ProfitVal = null;
    let m01MissingBox = null;
    let m01MissingList = null;

    if (showNet) {
      m01MissingBox = doc.createElement('div');
      m01MissingBox.className = 'ops-alert ops-alert-amber';
      m01MissingBox.style.marginTop = '4px';
      m01MissingBox.style.marginBottom = '0';
      m01MissingBox.style.fontSize = '12px';
      m01MissingBox.hidden = calc.hasCompleteNet;
      const missingTitle = doc.createElement('strong');
      missingTitle.textContent = 'Chưa đủ dữ liệu NET để tính lợi nhuận (không tính là 0đ, không hiển thị lãi giả):';
      m01MissingList = doc.createElement('ul');
      m01MissingList.className = 'ops-alert-list';
      m01MissingBox.append(missingTitle, m01MissingList);
    }

    const adjValNum = Math.round(Number(order.receivableAdjustmentVnd ?? order.adjustmentAmount ?? 0) || 0);
    const buildAdjEl = () => {
      if (adjValNum === 0) return null;
      const adjSub = doc.createElement('div');
      adjSub.className = 'ops-od-net-perm-hint';
      adjSub.setAttribute('data-ops-receivable-adjustment', String(adjValNum));
      adjSub.textContent = `Điều chỉnh minh bạch: ${adjValNum > 0 ? '+' : '-'}${formatVnd(Math.abs(adjValNum))}`;
      return adjSub;
    };

    if (!isMobileLayout) {
      // === DESKTOP 1:1 Sua-don-Desktop-chot.png: Compact 1-row Tổng đơn strip + collapsible Chi tiết thu/chi ===
      const m01FinHead = doc.createElement('div');
      m01FinHead.className = 'ops-od-m01-fin-head ops-od-v59-fin-head';
      const m01FinTitle = doc.createElement('h3');
      m01FinTitle.className = 'ops-od-v32-card-title';
      m01FinTitle.append(createDetailSvgIcon(doc, 'wallet'), doc.createTextNode('Tổng đơn'));
      m01FinHead.appendChild(m01FinTitle);

      const deskDetailsEl = doc.createElement('details');
      deskDetailsEl.className = 'ops-od-v59-fin-details';
      deskDetailsEl.setAttribute('data-fin-details-drawer', 'true');
      deskDetailsEl.open = finDetailsExpanded;
      deskDetailsEl.addEventListener('toggle', () => {
        finDetailsExpanded = deskDetailsEl.open;
      });
      const deskDetailsSum = doc.createElement('summary');
      deskDetailsSum.className = 'ops-od-v59-fin-details-sum';
      deskDetailsSum.textContent = 'Chi tiết thu/chi';
      deskDetailsEl.appendChild(deskDetailsSum);

      const toggleFinDetBtn = doc.createElement('button');
      toggleFinDetBtn.type = 'button';
      toggleFinDetBtn.className = 'ops-od-v59-fin-toggle-link';
      toggleFinDetBtn.setAttribute('data-action', 'toggle-fin-details');
      toggleFinDetBtn.setAttribute('aria-expanded', finDetailsExpanded ? 'true' : 'false');
      toggleFinDetBtn.append(doc.createTextNode('Chi tiết thu/chi'), createDetailSvgIcon(doc, 'chevron'));
      toggleFinDetBtn.addEventListener('click', () => {
        deskDetailsEl.open = !deskDetailsEl.open;
        finDetailsExpanded = deskDetailsEl.open;
        toggleFinDetBtn.setAttribute('aria-expanded', finDetailsExpanded ? 'true' : 'false');
      });
      m01FinHead.appendChild(toggleFinDetBtn);
      m01FinCard.appendChild(m01FinHead);

      // Single horizontal bar: Phải thu | Còn phải thu | Phải chi | Lợi nhuận (#E6F4EA) | Tạo QR | Yêu cầu xuất VAT | Đặt lịch NCC
      const deskStrip = doc.createElement('div');
      deskStrip.className = `ops-od-v59-fin-strip${showNet ? '' : ' is-no-net'}`;
      deskStrip.setAttribute('data-fin-desktop-strip', 'true');

      const mkDeskMetricBox = (rowKey, labelText, valText, { extraCls = '', valCls = '', attrs = {} } = {}) => {
        const box = doc.createElement('div');
        box.className = `ops-od-v59-fin-box${extraCls ? ` ${extraCls}` : ''}`;
        box.setAttribute('data-m01-fin-row', rowKey);
        for (const [ak, av] of Object.entries(attrs)) box.setAttribute(ak, av);
        const topRow = doc.createElement('div');
        topRow.className = 'ops-od-v59-fin-box-top';
        const lbl = doc.createElement('span');
        lbl.className = 'ops-od-v59-fin-box-lbl';
        lbl.textContent = labelText;
        topRow.appendChild(lbl);
        const val = doc.createElement('div');
        val.className = `ops-od-m01-fin-val ops-od-v59-fin-box-val${valCls ? ` ${valCls}` : ''}`;
        val.setAttribute('data-m01-fin-val', rowKey);
        val.textContent = valText;
        box.append(topRow, val);
        deskStrip.appendChild(box);
        return { box, topRow, lbl, val };
      };

      const recBox = mkDeskMetricBox('total_receivable', 'Phải thu', calc.isPendingPrice ? '' : formatVnd(calc.totalReceivable));
      m01TotalRecVal = recBox.val;
      if (calc.isPendingPrice) {
        const ppBadge = doc.createElement('span');
        ppBadge.className = 'ops-pending-price-badge';
        ppBadge.setAttribute('data-pricing-status', 'PENDING_PRICE');
        ppBadge.textContent = 'Chờ giá bán';
        m01TotalRecVal.appendChild(ppBadge);
      }
      if (!isReadOnly) {
        const editRecBtn = doc.createElement('button');
        editRecBtn.type = 'button';
        editRecBtn.className = 'ops-kpi-edit-btn';
        editRecBtn.setAttribute('data-action', 'edit-total-receivable-inline');
        editRecBtn.textContent = editingReceivable ? 'Hủy' : 'Sửa';
        editRecBtn.addEventListener('click', () => {
          editingReceivable = !editingReceivable;
          renderAll();
        });
        recBox.topRow.appendChild(editRecBtn);
      }

      const remBox = mkDeskMetricBox(
        'remaining_receivable',
        'Còn phải thu',
        noReceivablePriceInit ? 'Chờ bổ sung giá' : formatVnd(remainingInit),
        {
          valCls: noReceivablePriceInit ? '' : `is-brand ${remainingInit > 0 ? 'is-due' : 'is-settled'}`,
          attrs: {}
        }
      );
      m01RemRecVal = remBox.val;
      m01RemRecVal.setAttribute('data-ops-remaining-receivable', 'true');
      if (Number(order.customerRefundRemaining) > 0) {
        const refBadge = doc.createElement('span');
        refBadge.className = 'ops-kpi-rec-refund';
        refBadge.textContent = `Cần hoàn khách: ${formatVnd(order.customerRefundRemaining)}`;
        remBox.box.appendChild(refBadge);
      }

      const payBox = mkDeskMetricBox(
        'total_payable',
        'Phải chi',
        calc.hasCompleteNet ? formatVnd(calc.totalNet) : (showNet ? 'Chờ NET' : formatVnd(order.totalPayable || 0)),
        { valCls: calc.hasCompleteNet ? 'is-brand' : 'is-wait' }
      );
      m01TotalPayVal = payBox.val;

      if (showNet) {
        const profBox = mkDeskMetricBox(
          'order_profit',
          'Lợi nhuận',
          calc.isPendingPrice ? 'Chờ giá bán' : (calc.hasCompleteNet ? formatVnd(calc.orderProfit) : 'Chờ NET'),
          {
            extraCls: 'is-profit-mint',
            valCls: (!calc.isPendingPrice && calc.hasCompleteNet) ? 'is-brand' : 'is-wait',
            attrs: { 'data-ops-kpi-profit': 'true' }
          }
        );
        m01ProfitVal = profBox.val;
      }

      // Action buttons cluster on right of Tổng đơn strip: Tạo QR (xanh rêu) | Yêu cầu xuất VAT | Đặt lịch NCC
      const actCluster = doc.createElement('div');
      actCluster.className = 'ops-od-v59-fin-actions';

      m01QrBtn = buildSingleOrderPaymentQrButton('ops-od-v59-fin-act-btn ops-od-v32-qr-btn ops-od-v62-qr-forest-btn', false);
      if (m01QrBtn) actCluster.appendChild(m01QrBtn);

      const vatWrap = doc.createElement('div');
      vatWrap.className = 'ops-od-v59-fin-act-cell';
      vatWrap.setAttribute('data-m01-fin-row', 'vat_invoice');
      if (canShowVatBtn) {
        const vatBtn = doc.createElement('button');
        vatBtn.type = 'button';
        vatBtn.className = 'ops-od-v59-fin-act-btn';
        vatBtn.setAttribute('data-action', 'request-vat');
        vatBtn.setAttribute('aria-expanded', inlineVatOpen ? 'true' : 'false');
        vatBtn.textContent = curVatStatus === 'issued'
          ? `Đã xuất VAT${inlineVatState.invoiceNumber || order.invoiceNumber ? ` (${inlineVatState.invoiceNumber || order.invoiceNumber})` : ''}`
          : (curVatLabel ? `VAT: ${curVatLabel}` : 'Yêu cầu VAT');
        vatBtn.addEventListener('click', () => {
          inlineVatOpen = !inlineVatOpen;
          if (inlineVatOpen && !inlineVatLoaded) {
            fetchInlineVatForOrder();
          }
          renderAll();
        });
        vatWrap.appendChild(vatBtn);
      } else {
        const vatRo = doc.createElement('span');
        vatRo.className = 'ops-od-v59-fin-act-btn is-static';
        vatRo.textContent = curVatLabel || 'VAT';
        vatWrap.appendChild(vatRo);
      }
      actCluster.appendChild(vatWrap);

      const supPayWrap = doc.createElement('div');
      supPayWrap.className = 'ops-od-v59-fin-act-cell';
      supPayWrap.setAttribute('data-m01-fin-row', 'supplier_payment');
      const supPayBtn = doc.createElement('button');
      supPayBtn.type = 'button';
      supPayBtn.className = 'ops-od-v59-fin-act-btn';
      supPayBtn.setAttribute('data-action', 'toggle-supplier-payment');
      supPayBtn.setAttribute('aria-expanded', supplierPayPanelOpen ? 'true' : 'false');
      supPayBtn.textContent = order.nextPaymentDueDate
        ? `Hạn NCC ${formatDateDdMmYyyy(order.nextPaymentDueDate)}`
        : 'Đặt lịch NCC';
      supPayBtn.addEventListener('click', () => {
        supplierPayPanelOpen = !supplierPayPanelOpen;
        renderAll();
      });
      supPayWrap.appendChild(supPayBtn);
      actCluster.appendChild(supPayWrap);

      deskStrip.appendChild(actCluster);
      m01FinCard.appendChild(deskStrip);

      const deskInlineQrEl = buildInlineOrderPaymentQrSlotEl();
      if (deskInlineQrEl) m01FinCard.appendChild(deskInlineQrEl);

      // Collapsible Chi tiết thu/chi tray (keeps Đã thu, Tổng NET, & authorized Đã chi / Còn phải chi live in DOM!)
      const deskDetailsBody = doc.createElement('div');
      deskDetailsBody.className = 'ops-od-v59-fin-details-grid';
      const deskActualRecRow = addM01RowTo(deskDetailsBody, 'actual_received', 'Đã thu', formatVnd(actualReceivedInit));
      const deskPayerLabel = actualReceivedInit > 0 ? resolveOrderPayerNamesLabel(order) : '';
      if (deskPayerLabel) {
        deskActualRecRow.row.classList.add('has-payer-subline');
        const payerSub = doc.createElement('div');
        payerSub.className = 'ops-od-v69-payer-subline';
        payerSub.setAttribute('data-m01-fin-payer', 'desktop');
        payerSub.textContent = `Người chuyển: ${deskPayerLabel}`;
        deskActualRecRow.row.appendChild(payerSub);
      }
      if (showNet) {
        m01TotalNetVal = addM01RowTo(
          deskDetailsBody,
          'total_net',
          'Tổng NET',
          calc.hasCompleteNet ? formatVnd(calc.totalNet) : 'Chờ NET',
          calc.hasCompleteNet ? '' : 'is-wait',
          { 'data-ops-kpi-net': 'true' }
        ).valEl;
      }
      if (showActualPaid) {
        const actualPaidNow = Math.max(0, Math.round(Number(order.actualPaid) || 0));
        const basePay = calc.hasCompleteNet ? calc.totalNet : Math.max(0, Math.round(Number(order.totalPayable) || 0));
        addM01RowTo(deskDetailsBody, 'actual_paid', 'Đã chi (thực chi)', formatVnd(actualPaidNow));
        m01RemPayVal = addM01RowTo(
          deskDetailsBody,
          'remaining_payable',
          'Còn phải chi',
          (!calc.hasCompleteNet && showNet) ? 'Chờ NET' : formatVnd(Math.max(0, basePay - actualPaidNow))
        ).valEl;
      }
      deskDetailsEl.appendChild(deskDetailsBody);
      m01FinCard.appendChild(deskDetailsEl);

      const adjEl = buildAdjEl();
      if (adjEl) m01FinCard.appendChild(adjEl);
      const recEditEl = buildRecEditRowEl();
      if (recEditEl) m01FinCard.appendChild(recEditEl);
      if (m01MissingBox) m01FinCard.appendChild(m01MissingBox);
      const vatFormEl = buildInlineVatFormEl();
      if (vatFormEl) m01FinCard.appendChild(vatFormEl);
      const supPayPanelEl = buildSupplierPayPanelEl();
      if (supPayPanelEl) m01FinCard.appendChild(supPayPanelEl);
    } else {
      // === MOBILE 1:1 IMG_11 (Sửa đơn Mobile): Thanh Còn phải thu + Tạo QR xanh rêu nổi bật ngay bên cạnh + dải Lợi nhuận xanh mint ===
      const mobFinDetails = doc.createElement('details');
      mobFinDetails.className = 'ops-od-v59-mob-fin-card';
      mobFinDetails.setAttribute('data-fin-details-drawer', 'true');
      mobFinDetails.open = Boolean(finDetailsExpanded || inlineVatOpen || supplierPayPanelOpen || editingReceivable || inlineQrOpen);
      mobFinDetails.addEventListener('toggle', () => {
        finDetailsExpanded = mobFinDetails.open;
      });

      const mobRecSum = doc.createElement('summary');
      mobRecSum.className = 'ops-od-v59-mob-rec-sum ops-od-v62-mob-rem-sum';
      mobRecSum.setAttribute('data-m01-fin-row', 'remaining_receivable');

      const mobRemLeft = doc.createElement('div');
      mobRemLeft.className = 'ops-od-v62-mob-rem-left';
      const mobRemLbl = doc.createElement('span');
      mobRemLbl.className = 'ops-od-v59-mob-rec-lbl';
      mobRemLbl.textContent = 'Còn phải thu';
      m01RemRecVal = doc.createElement('span');
      m01RemRecVal.className = noReceivablePriceInit
        ? 'ops-od-m01-fin-val ops-od-v59-mob-big-val'
        : `ops-od-m01-fin-val ops-od-v59-mob-big-val is-brand ${remainingInit > 0 ? 'is-due' : 'is-settled'}`;
      m01RemRecVal.setAttribute('data-m01-fin-val', 'remaining_receivable');
      m01RemRecVal.setAttribute('data-ops-remaining-receivable', 'true');
      m01RemRecVal.textContent = noReceivablePriceInit ? 'Chờ bổ sung giá' : formatVnd(remainingInit);
      mobRemLeft.append(mobRemLbl, m01RemRecVal);
      if (Number(order.customerRefundRemaining) > 0) {
        const refBadge = doc.createElement('span');
        refBadge.className = 'ops-kpi-rec-refund';
        refBadge.textContent = `Cần hoàn khách: ${formatVnd(order.customerRefundRemaining)}`;
        mobRemLeft.appendChild(refBadge);
      }

      const mobRecRight = doc.createElement('div');
      mobRecRight.className = 'ops-od-v62-mob-rem-right';
      mobRecRight.appendChild(createDetailSvgIcon(doc, 'chevron'));
      m01QrBtn = buildSingleOrderPaymentQrButton('ops-od-v32-qr-btn ops-od-v62-qr-forest-btn', false);
      if (m01QrBtn) {
        mobRecRight.appendChild(m01QrBtn);
      }

      mobRecSum.append(mobRemLeft, mobRecRight);
      mobFinDetails.appendChild(mobRecSum);

      const mobFinBody = doc.createElement('div');
      mobFinBody.className = 'ops-od-v59-mob-fin-body';

      const mobInlineQrEl = buildInlineOrderPaymentQrSlotEl();
      if (mobInlineQrEl) mobFinBody.appendChild(mobInlineQrEl);

      const mobHeadBar = doc.createElement('div');
      mobHeadBar.className = 'ops-od-v59-mob-fin-meta-bar';
      const mobStPill = doc.createElement('span');
      mobStPill.className = `ops-od-v32-status-pill${cancelDisplay.isApprovedCancelled ? ' is-danger' : (cancelDisplay.isPartialCancelled ? ' is-orange' : '')}`;
      mobStPill.setAttribute('data-m01-status-pill', 'mobile-finance-card');
      mobStPill.textContent = resolvedStatusLabel;
      mobHeadBar.appendChild(mobStPill);
      if (!isReadOnly) {
        const editRecBtn = doc.createElement('button');
        editRecBtn.type = 'button';
        editRecBtn.className = 'ops-kpi-edit-btn';
        editRecBtn.setAttribute('data-action', 'edit-total-receivable-inline');
        editRecBtn.textContent = editingReceivable ? 'Hủy sửa thu' : 'Sửa Tổng thu';
        editRecBtn.addEventListener('click', () => {
          editingReceivable = !editingReceivable;
          renderAll();
        });
        mobHeadBar.appendChild(editRecBtn);
      }
      mobFinBody.appendChild(mobHeadBar);

      // Tổng phải thu row inside collapsible drawer (preserves [data-m01-fin-val="total_receivable"] inside .ops-od-v59-mob-fin-card)
      const mobTotalRecRow = addM01RowTo(
        mobFinBody,
        'total_receivable',
        'Tổng phải thu',
        calc.isPendingPrice ? '' : formatVnd(calc.totalReceivable)
      );
      m01TotalRecVal = mobTotalRecRow.valEl;
      if (calc.isPendingPrice) {
        const ppBadge = doc.createElement('span');
        ppBadge.className = 'ops-pending-price-badge';
        ppBadge.setAttribute('data-pricing-status', 'PENDING_PRICE');
        ppBadge.textContent = 'Chờ giá bán';
        m01TotalRecVal.appendChild(ppBadge);
      }

      const adjEl = buildAdjEl();
      if (adjEl) mobFinBody.appendChild(adjEl);
      const recEditEl = buildRecEditRowEl();
      if (recEditEl) mobFinBody.appendChild(recEditEl);

      const mobActualRecRow = addM01RowTo(mobFinBody, 'actual_received', 'Đã thu', formatVnd(actualReceivedInit));
      const mobPayerLabel = actualReceivedInit > 0 ? resolveOrderPayerNamesLabel(order) : '';
      if (mobPayerLabel) {
        mobActualRecRow.row.classList.add('has-payer-subline');
        const payerSubMob = doc.createElement('div');
        payerSubMob.className = 'ops-od-v69-payer-subline';
        payerSubMob.setAttribute('data-m01-fin-payer', 'mobile');
        payerSubMob.textContent = `Người chuyển: ${mobPayerLabel}`;
        mobActualRecRow.row.appendChild(payerSubMob);
      }

      if (showNet) {
        m01TotalNetVal = addM01RowTo(
          mobFinBody,
          'total_net',
          'Tổng NET',
          calc.hasCompleteNet ? formatVnd(calc.totalNet) : 'Chờ NET',
          calc.hasCompleteNet ? '' : 'is-wait',
          { 'data-ops-kpi-net': 'true' }
        ).valEl;
      }
      m01TotalPayVal = addM01RowTo(
        mobFinBody,
        'total_payable',
        'Tổng phải chi',
        calc.hasCompleteNet ? formatVnd(calc.totalNet) : (showNet ? 'Chờ NET' : formatVnd(order.totalPayable || 0)),
        calc.hasCompleteNet ? 'is-brand' : 'is-wait'
      ).valEl;

      if (showActualPaid) {
        const actualPaidNow = Math.max(0, Math.round(Number(order.actualPaid) || 0));
        const basePay = calc.hasCompleteNet ? calc.totalNet : Math.max(0, Math.round(Number(order.totalPayable) || 0));
        addM01RowTo(mobFinBody, 'actual_paid', 'Đã chi (thực chi)', formatVnd(actualPaidNow));
        m01RemPayVal = addM01RowTo(
          mobFinBody,
          'remaining_payable',
          'Còn phải chi',
          (!calc.hasCompleteNet && showNet) ? 'Chờ NET' : formatVnd(Math.max(0, basePay - actualPaidNow))
        ).valEl;
      }

      if (m01MissingBox) mobFinBody.appendChild(m01MissingBox);

      const div1 = doc.createElement('div');
      div1.className = 'ops-od-m01-divider';
      mobFinBody.appendChild(div1);

      const vatLineRow = doc.createElement('div');
      vatLineRow.className = 'ops-od-m01-fin-row';
      vatLineRow.setAttribute('data-m01-fin-row', 'vat_invoice');
      const vatLineLbl = doc.createElement('span');
      vatLineLbl.style.fontWeight = '700';
      vatLineLbl.textContent = 'Hóa đơn VAT';
      vatLineRow.appendChild(vatLineLbl);
      if (canShowVatBtn) {
        const vatBtn = doc.createElement('button');
        vatBtn.type = 'button';
        vatBtn.className = 'ops-od-vat-link ops-od-v32-fin-toggle';
        vatBtn.setAttribute('data-action', 'request-vat');
        vatBtn.setAttribute('aria-expanded', inlineVatOpen ? 'true' : 'false');
        vatBtn.append(
          doc.createTextNode(
            curVatStatus === 'issued'
              ? `Đã xuất VAT${inlineVatState.invoiceNumber || order.invoiceNumber ? ` (${inlineVatState.invoiceNumber || order.invoiceNumber})` : ''}`
              : (curVatLabel ? `VAT: ${curVatLabel}` : 'Yêu cầu xuất VAT')
          ),
          createDetailSvgIcon(doc, 'chevron')
        );
        vatBtn.addEventListener('click', () => {
          inlineVatOpen = !inlineVatOpen;
          if (inlineVatOpen && !inlineVatLoaded) fetchInlineVatForOrder();
          renderAll();
        });
        vatLineRow.appendChild(vatBtn);
      } else {
        const vatReadOnlyTxt = doc.createElement('span');
        vatReadOnlyTxt.className = 'ops-od-net-perm-hint';
        vatReadOnlyTxt.textContent = curVatLabel || 'Chưa yêu cầu';
        vatLineRow.appendChild(vatReadOnlyTxt);
      }
      mobFinBody.appendChild(vatLineRow);

      const vatFormEl = buildInlineVatFormEl();
      if (vatFormEl) mobFinBody.appendChild(vatFormEl);

      const payLineRow = doc.createElement('div');
      payLineRow.className = 'ops-od-m01-fin-row';
      payLineRow.setAttribute('data-m01-fin-row', 'supplier_payment');
      const payLineLbl = doc.createElement('span');
      payLineLbl.style.fontWeight = '700';
      payLineLbl.textContent = 'Thanh toán NCC';
      const payLineBtn = doc.createElement('button');
      payLineBtn.type = 'button';
      payLineBtn.className = 'ops-od-vat-link ops-od-v32-fin-toggle';
      payLineBtn.style.color = '#4B5563';
      payLineBtn.setAttribute('data-action', 'toggle-supplier-payment');
      payLineBtn.append(
        doc.createTextNode(
          order.nextPaymentDueDate
            ? formatDateDdMmYyyy(order.nextPaymentDueDate)
            : (order.proposedPaymentDueDate ? `Đề xuất ${formatDateDdMmYyyy(order.proposedPaymentDueDate)}` : 'Chưa có hạn')
        ),
        createDetailSvgIcon(doc, 'chevron')
      );
      payLineBtn.addEventListener('click', () => {
        supplierPayPanelOpen = !supplierPayPanelOpen;
        renderAll();
      });
      payLineRow.append(payLineLbl, payLineBtn);
      mobFinBody.appendChild(payLineRow);

      const supPayPanelEl = buildSupplierPayPanelEl();
      if (supPayPanelEl) mobFinBody.appendChild(supPayPanelEl);

      mobFinDetails.appendChild(mobFinBody);
      m01FinCard.appendChild(mobFinDetails);

      // Card 2 (Mobile): Prominent mint #E6F4EA Lợi nhuận card
      if (showNet) {
        const mobProfCard = doc.createElement('div');
        mobProfCard.className = 'ops-od-v59-mob-profit-card';
        mobProfCard.setAttribute('data-m01-fin-row', 'order_profit');
        mobProfCard.setAttribute('data-ops-kpi-profit', 'true');
        const pLbl = doc.createElement('span');
        pLbl.className = 'ops-od-v59-mob-profit-lbl';
        pLbl.textContent = 'Lợi nhuận';
        m01ProfitVal = doc.createElement('span');
        m01ProfitVal.className = `ops-od-m01-fin-val ops-od-v59-mob-big-val${(!calc.isPendingPrice && calc.hasCompleteNet) ? ' is-brand' : ' is-wait'}`;
        m01ProfitVal.setAttribute('data-m01-fin-val', 'order_profit');
        m01ProfitVal.textContent = calc.isPendingPrice ? 'Chờ giá bán' : (calc.hasCompleteNet ? formatVnd(calc.orderProfit) : 'Chờ NET');
        mobProfCard.append(pLbl, m01ProfitVal);
        m01FinCard.appendChild(mobProfCard);
      }
    }

    m01SideCol.appendChild(m01FinCard);

    // === GHI CHÚ KẾ TOÁN + CHỨNG TỪ CỦA ĐƠN (Compact 1-row bar on Desktop matching Sua-don-Desktop-chot.png) ===
    const utilStrip = doc.createElement('div');
    utilStrip.className = `ops-od-v59-util-strip${isMobileLayout ? ' is-mobile' : ' is-desktop'}`;
    utilStrip.setAttribute('data-order-util-strip', 'true');

    const accNoteCard = doc.createElement('section');
    accNoteCard.className = 'ops-od-m01-note-card ops-od-v32-card ops-od-v59-note-card';
    accNoteCard.setAttribute('data-ops-accounting-note-card', 'true');
    const accNoteHead = doc.createElement('div');
    accNoteHead.className = 'ops-od-m01-note-head';
    const accNoteTitle = doc.createElement('h3');
    accNoteTitle.className = 'ops-od-v32-card-title';
    accNoteTitle.textContent = 'Ghi chú kế toán';
    const accNoteBadge = doc.createElement('span');
    accNoteBadge.className = 'ops-od-net-perm-hint ops-od-v59-note-sub';
    accNoteBadge.textContent = 'Nội bộ · Toàn đơn';
    accNoteHead.append(accNoteTitle, accNoteBadge);

    const canEditAccNote = canEditAccountingNoteActor();
    const accNoteTa = doc.createElement('textarea');
    accNoteTa.className = 'ops-input ops-od-v32-note-ta';
    accNoteTa.rows = isMobileLayout ? 2 : 1;
    accNoteTa.setAttribute('data-field', 'accountingNote');
    accNoteTa.placeholder = 'Nhập ghi chú...';
    accNoteTa.value = accountingNoteDraft;
    accNoteTa.readOnly = !canEditAccNote;
    accNoteTa.addEventListener('input', () => {
      if (!canEditAccNote) return;
      accountingNoteDraft = accNoteTa.value;
      accountingNoteDirty = true;
      refreshDirtySaveBar();
    });
    accountingNoteTextareaRef = accNoteTa;
    accNoteCard.append(accNoteHead, accNoteTa);
    if (!canEditAccNote) {
      const roNoteHint = doc.createElement('span');
      roNoteHint.className = 'ops-od-net-perm-hint';
      roNoteHint.setAttribute('data-accounting-note-readonly-hint', 'true');
      roNoteHint.textContent = isLocked
        ? 'Đơn đã khóa: chỉ xem ghi chú cho kế toán.'
        : 'Kế toán chỉ xem ghi chú của Sales (không ghi đè; trao đổi thêm qua Bình luận nội bộ).';
      accNoteCard.appendChild(roNoteHint);
    }
    utilStrip.appendChild(accNoteCard);

    // Chứng từ của đơn (PTC / PT / PC / ADJ — inline next to Ghi chú kế toán on Desktop)
    const linkedVouchersSlot = doc.createElement('div');
    linkedVouchersSlot.className = 'ops-linked-vouchers-slot ops-od-v59-vouchers-slot';
    linkedVouchersSlotRef = linkedVouchersSlot;
    utilStrip.appendChild(linkedVouchersSlot);
    m01SideCol.appendChild(utilStrip);
    renderLinkedVouchersSlot();

    // T29-M06: Lịch thanh toán NCC nhiều đợt & Đề xuất cấn trừ NCC (chờ NV005 duyệt)
    const paySchedBlock = buildPaymentSchedulesAndOffsetSection();
    if (paySchedBlock) {
      m01SideCol.appendChild(paySchedBlock);
    }

    m01Layout.append(m01MainCol, m01SideCol);
    wrap.appendChild(m01Layout);

    m01FinRefs = {
      totalRecVal: m01TotalRecVal,
      remRecVal: m01RemRecVal,
      stickyRemVal: null,
      qrBtn: m01QrBtn,
      totalNetVal: m01TotalNetVal,
      totalPayVal: m01TotalPayVal,
      remPayVal: m01RemPayVal,
      profitVal: m01ProfitVal,
      missingBox: m01MissingBox,
      missingList: m01MissingList
    };

    // 5. Pending Delete Request alert for Accountant/Admin
    if (order.deleteRequested === true) {
      const delBanner = doc.createElement('div');
      delBanner.className = 'ops-alert ops-alert-amber';
      delBanner.style.marginTop = '12px';
      const delText = doc.createElement('div');
      delText.textContent = `Đơn hàng đang có yêu cầu xóa${order.deleteRequestReason ? `: ${order.deleteRequestReason}` : '.'}`;
      delBanner.appendChild(delText);
      if (canDeleteOrderActor()) {
        const rejBtn = doc.createElement('button');
        rejBtn.type = 'button';
        rejBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
        rejBtn.style.marginTop = '6px';
        rejBtn.textContent = 'Từ chối yêu cầu xóa';
        rejBtn.addEventListener('click', async () => {
          rejBtn.disabled = true;
          try {
            await ctx.client.rejectDeleteOrder(order.orderCode, '');
            ctx.onToast('Đã từ chối yêu cầu xóa đơn.', 'info');
            await fetchDetail();
          } catch (err) {
            ctx.onToast(err?.message || 'Không thể từ chối yêu cầu xóa.', 'error');
            rejBtn.disabled = false;
          }
        });
        delBanner.appendChild(rejBtn);
      }
      wrap.appendChild(delBanner);
    }

    // 6. Bottom Order Actions: Admin-Only Soft-Delete Cleanup (ONLY when Admin + clean draft with no CODE & no payments)
    const footerActions = doc.createElement('div');
    footerActions.className = 'ops-detail-footer-actions';

    if (canDeleteOrderActor()) {
      const adminBox = doc.createElement('div');
      adminBox.setAttribute('data-admin-soft-delete-zone', 'true');
      adminBox.style.display = 'flex';
      adminBox.style.alignItems = 'center';
      adminBox.style.gap = '10px';
      const delBtn = doc.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'ops-btn ops-btn-danger-soft ops-btn-sm';
      delBtn.setAttribute('data-action', 'confirm-delete-order');
      delBtn.textContent = 'Xóa mềm đơn nháp (Chỉ Admin)';
      delBtn.addEventListener('click', () => openDeleteOrderModal('confirm'));
      adminBox.appendChild(delBtn);
      footerActions.appendChild(adminBox);
    }

    if (footerActions.childNodes.length > 0) {
      wrap.appendChild(footerActions);
    }

    // 7. SINGLE Unified Bottom Sticky Save Bar for BOTH Mobile & Desktop (LAST child of wrap, sits above .ops-bottom-nav!)
    stickySaveStatusEl = null;
    stickySaveDotEl = null;
    stickySaveTextEl = null;
    stickySaveIsMobile = isMobileLayout;

    const stickyBar = doc.createElement('div');
    stickyBar.className = 'ops-od-m01-sticky-bar ops-od-v32-sticky-bar';
    stickyBar.setAttribute('data-order-sticky-save-bar', 'true');
    stickyBar.setAttribute('data-m01-mobile-sticky-bar', 'true');

    if (isReadOnly && !isLocked) {
      stickyBar.hidden = true;
    } else if (!isReadOnly) {
      const dirtyStatus = doc.createElement('div');
      dirtyStatus.className = 'ops-od-v55-dirty-status';
      dirtyStatus.setAttribute('data-order-dirty-status', 'true');
      const dirtyDot = doc.createElement('span');
      dirtyDot.className = 'ops-od-v55-dirty-dot';
      dirtyDot.setAttribute('aria-hidden', 'true');
      const dirtyText = doc.createElement('span');
      dirtyText.className = 'ops-od-v55-dirty-text';
      dirtyStatus.append(dirtyDot, dirtyText);
      stickySaveStatusEl = dirtyStatus;
      stickySaveDotEl = dirtyDot;
      stickySaveTextEl = dirtyText;

      const stSave = doc.createElement('button');
      stSave.type = 'button';
      stSave.className = `ops-od-v32-save-cta ops-od-v55-save-btn${isMobileLayout ? ' is-mobile' : ''}`;
      stSave.setAttribute('data-action', 'save-order-changes');
      stSave.textContent = 'Lưu thay đổi';
      stSave.addEventListener('click', () => handleSaveOrderInlineChanges({ customerOnly: false }));

      stickyBar.append(dirtyStatus, stSave);
    } else if (isLocked) {
      const lockedNotice = doc.createElement('div');
      lockedNotice.className = 'ops-od-v32-locked-notice ops-od-v55-locked-bar';
      lockedNotice.setAttribute('data-order-locked-readonly-banner', 'true');
      lockedNotice.setAttribute('data-order-locked-mobile', 'true');
      lockedNotice.append(
        createDetailSvgIcon(doc, 'lock'),
        doc.createTextNode(isMobileLayout ? 'Đơn đã khóa sổ — chỉ xem' : 'Đơn đã khóa sổ — chỉ xem (cần mở khóa để sửa)')
      );
      stickyBar.appendChild(lockedNotice);
    }

    wrap.appendChild(stickyBar);

    refreshLiveNumbers();
  }

  function buildServiceCard(item, idx, isLocked, opts = {}) {
    const desktopAddSvcBtn = opts?.desktopAddSvcBtn || null;
    const st = String(item.itemStatus || 'draft_unsent');
    const isCardReadOnly = Boolean(isLocked || st === 'cancelled' || isPersonaReadOnlyActor() || isPaymentAccountantRestricted());
    const showNet = canViewNet();
    const card = doc.createElement('section');
    card.className = `ops-od-svc-card ops-od-v32-svc-card${st === 'cancelled' ? ' is-cancelled' : ''}`;
    card.setAttribute('data-item-id', item.itemId);
    card.setAttribute('data-m01-service-card', item.itemId);
    card.setAttribute('data-editing', isCardReadOnly ? 'false' : 'true');
    card.setAttribute('data-card-expanded', isCardReadOnly ? 'false' : 'true');

    const serviceType = String(item.serviceType || 'hotel').toLowerCase();
    const isHotel = serviceType === 'hotel';
    const isRangeDateService = isHotel || serviceType === 'landtour';
    const hasStructuredLines = isHotel || (Array.isArray(item.roomLines) && item.roomLines.length > 0) || (Array.isArray(item.surcharges) && item.surcharges.length > 0);
    const numStr = String(idx + 1).padStart(2, '0');
    const nights = Math.max(1, Number(item.nights) || diffCalendarNights(item.checkIn, item.checkOut) || 1);
    const cancelHist = Array.isArray(item.cancelHistory) ? item.cancelHistory : [];
    const uncFiles = Array.isArray(item.uncFiles) ? item.uncFiles : [];

    let emailLabel = 'Gửi email';
    let emailMode = 'compose';
    if (st === 'send_error') {
      emailLabel = 'Gửi lại email';
    } else if (st === 'waiting_supplier' || st === 'confirmed' || st === 'completed') {
      emailLabel = 'Xem email';
      emailMode = 'thread';
    }

    const itemCodesList = normalizeSupplierCodesListLocal(
      Array.isArray(item.supplierCodes) && item.supplierCodes.length > 0 ? item.supplierCodes : item.supplierCodeRef
    );
    const itemCodeDisplay = formatSupplierCodesDisplayLocal(itemCodesList) || resolveCurrentItemSupplierCode(item, order, items);
    const codeUi = resolveItemCodeUi(item);
    const itemCodeOrSuggestedDisplay = itemCodeDisplay || (codeUi.suggested ? codeUi.suggestedValue : '');
    const isCodeSuggestedBadgeActive = Boolean(
      (
        String(item.supplierCodeSource || '').trim().toLowerCase() === 'email_suggested'
        || String(item.codeSuggestionBadge || '').trim() === 'Gợi ý'
        || codeUi.suggested
      )
      && itemCodeOrSuggestedDisplay
      && !dismissedAiIds.has(item.itemId)
    );
    const hasSupplierReplyMeta = Boolean(
      item.lastSupplierReplyAt
      || item.supplierReplyAt
      || item.hasSupplierReply === true
      || String(item.replyCheckStatus || '').trim() === 'confirmed_with_code'
      || String(item.replyCheckStatus || '').trim() === 'code_needs_review'
      || isCodeSuggestedBadgeActive
    );
    const supplierReplyHm = formatSupplierReplyHm(
      item.lastSupplierReplyAt
      || item.supplierReplyAt
      || item.emailCodeSuggestion?.receivedAt
      || ''
    );
    const openItemSupplierReplyModal = () => {
      openSupplierReplyModal(ctx, {
        orderCode: order.orderCode,
        itemId: item.itemId,
        order,
        item,
        items,
        onUpdated: () => fetchDetail(),
        onOpenNewSupplierEmail: () => {
          ctx.onOpenEmailPreview({
            orderCode: order.orderCode,
            itemId: item.itemId,
            items,
            itemStatus: st,
            mode: 'compose',
            initialTab: 'supplier',
            customNote: buildSupplierEmailNoteWithBedConfigs(item),
            bedConfigsSummary: formatSupplierEmailRoomSummary(item)
          });
        }
      });
    };
    const openItemCustomerEmailModal = (defaultModeOverride = '') => {
      const resolvedDefault = defaultModeOverride
        || (itemCodeOrSuggestedDisplay ? 'confirm' : 'initial');
      openCustomerEmailModal(ctx, {
        orderCode: order.orderCode,
        itemId: item.itemId,
        order,
        item,
        items,
        defaultMode: resolvedDefault,
        onSent: () => fetchDetail()
      });
    };

    // v6.8.33 (Thẻ 20 Mục 17.2): Handover CODE callback (inFlight lock, never auto-marked by Copy/Zalo)
    const runMarkCodeReturned = async (extraPayload = {}) => {
      if (item.codeReturnedToCtv === true || busyCodeReturnItemIds.has(item.itemId) || isCardReadOnly) return;
      const markFn = typeof ctx.client?.markCodeReturned === 'function'
        ? (oc, iid, pl) => ctx.client.markCodeReturned(oc, iid, pl)
        : (typeof ctx.client?.markItemCodeReturned === 'function'
          ? (oc, iid, pl) => ctx.client.markItemCodeReturned(oc, iid, pl)
          : null);
      if (!markFn) {
        ctx.onToast('OpsClient chưa hỗ trợ bàn giao CODE.', 'warn');
        return;
      }
      busyCodeReturnItemIds.add(item.itemId);
      renderAll();
      try {
        const res = await markFn(order.orderCode, item.itemId, extraPayload);
        if (destroyed) return;
        const retItem = res?.item && typeof res.item === 'object' ? res.item : {};
        item.codeReturnedToCtv = true;
        item.codeReturnedAt = res?.codeReturnedAt || retItem.codeReturnedAt || new Date().toISOString();
        item.codeReturnedBy = res?.codeReturnedBy || retItem.codeReturnedBy || (ctx.actor?.email || '');
        item.codeReturnedByName = res?.codeReturnedByName || retItem.codeReturnedByName || (ctx.actor?.name || '');
        if (extraPayload.paymentDeadline !== undefined) item.codeReturnPaymentDeadline = extraPayload.paymentDeadline;
        if (res?.returnTemplateText) item.codeReturnTemplateText = res.returnTemplateText;
        ctx.onToast(`Đã bàn giao CODE (${item.supplierCodeRef}) cho CTV / khách.`, 'success');
        await fetchDetail();
      } catch (err) {
        if (!destroyed) ctx.onToast(err?.message || 'Không thể đánh dấu bàn giao CODE.', 'error');
      } finally {
        busyCodeReturnItemIds.delete(item.itemId);
        if (!destroyed) renderAll();
      }
    };

    // 1. Compact 1-Row Service Header (Desktop 1:1 03-Sua-don-desktop-CHOT.png: Left-aligned name | Center handover pill | Right ... menu)
    const bar = doc.createElement('div');
    bar.className = 'ops-od-svc-bar ops-od-v32-svc-head';

    const headTopRow = doc.createElement('div');
    headTopRow.className = `ops-od-v32-svc-head-top${isMobileLayout ? '' : ' is-desktop-v64'}`;

    const titleRowSvc = doc.createElement('div');
    titleRowSvc.className = 'ops-od-v32-svc-title-row';
    const titleEl = doc.createElement('div');
    titleEl.className = 'ops-od-svc-title ops-od-v32-svc-title';
    titleEl.setAttribute('data-service-hotel-name', item.itemId);
    titleEl.textContent = item.supplierName || item.title || getServiceTypeLabel(serviceType);
    titleRowSvc.appendChild(titleEl);
    appendReqStar(doc, titleRowSvc);

    if (st === 'cancelled' || st === 'send_error') {
      const stBadge = doc.createElement('span');
      stBadge.className = `ops-status-badge ops-status-${st}`;
      stBadge.textContent = STATUS_LABELS[st] || st;
      titleRowSvc.appendChild(stBadge);
    } else if (cancelHist.length > 0) {
      const huyBadge = doc.createElement('span');
      huyBadge.className = 'ops-status-badge ops-status-waiting_supplier';
      huyBadge.textContent = 'Chờ duyệt #HUY';
      titleRowSvc.appendChild(huyBadge);
    } else if (st === 'waiting_supplier' && isCodeSuggestedBadgeActive) {
      const sugStBadge = doc.createElement('span');
      sugStBadge.className = 'ops-status-badge ops-status-waiting_supplier';
      sugStBadge.setAttribute('data-ops-ai-code-status', item.itemId);
      sugStBadge.style.cssText = 'background:#FEF3C7;color:#92400E;border:1px solid #F59E0B;';
      sugStBadge.textContent = 'Có CODE gợi ý · Chờ Sales xác nhận';
      titleRowSvc.appendChild(sugStBadge);
    }

    let desktopCenterSlot = null;
    if (!isMobileLayout) {
      desktopCenterSlot = doc.createElement('div');
      desktopCenterSlot.className = 'ops-od-v64-svc-head-center';
    }

    if (hasSupplierReplyMeta && st !== 'cancelled') {
      const replyParent = desktopCenterSlot || titleRowSvc;
      const replyPill = doc.createElement('div');
      replyPill.className = 'ops-od-v69-reply-pill';
      replyPill.setAttribute('data-supplier-reply-pill', item.itemId);

      const replyTxt = doc.createElement('span');
      replyTxt.className = 'ops-od-v69-reply-pill-txt';
      replyTxt.textContent = `NCC đã phản hồi${supplierReplyHm ? ` · ${supplierReplyHm}` : ''}`;

      const viewMailBtn = doc.createElement('button');
      viewMailBtn.type = 'button';
      viewMailBtn.className = 'ops-od-v69-reply-view-btn';
      viewMailBtn.setAttribute('data-action', 'open-supplier-reply-modal');
      viewMailBtn.setAttribute('data-item-id', item.itemId);
      viewMailBtn.textContent = 'Xem mail \u203a';
      viewMailBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openItemSupplierReplyModal();
      });

      replyPill.append(replyTxt, viewMailBtn);
      replyParent.appendChild(replyPill);
    }

    if (itemCodeDisplay && st !== 'cancelled') {
      const returnedOnBar = item.codeReturnedToCtv === true;
      const busyOnBar = busyCodeReturnItemIds.has(item.itemId);
      const handoverParent = desktopCenterSlot || titleRowSvc;
      if (returnedOnBar) {
        const who = String(item.codeReturnedByName || item.codeReturnedBy || '').trim();
        const when = item.codeReturnedAt ? formatVietnamOrderDateTime(item.codeReturnedAt) : '';
        const retInfo = doc.createElement('span');
        retInfo.className = `ops-od-code-pill is-set${desktopCenterSlot ? ' ops-od-v64-handover-pill' : ''}`;
        retInfo.setAttribute('data-code-handed-over', item.itemId);
        retInfo.textContent = `Đã bàn giao CODE${who ? ` · ${who}` : ''}${when ? ` · ${when}` : ''}`;
        handoverParent.appendChild(retInfo);
      } else if (!isCardReadOnly && !hasSupplierReplyMeta) {
        const quickReturnBtn = doc.createElement('button');
        quickReturnBtn.type = 'button';
        quickReturnBtn.className = `ops-btn ops-btn-outline ops-btn-sm${desktopCenterSlot ? ' ops-od-v64-handover-btn' : ''}`;
        quickReturnBtn.setAttribute('data-action', 'handover-code-inline');
        quickReturnBtn.setAttribute('data-item-id', item.itemId);
        quickReturnBtn.disabled = busyOnBar;
        quickReturnBtn.textContent = busyOnBar ? 'Đang bàn giao...' : 'Gửi / Bàn giao CODE';
        quickReturnBtn.addEventListener('click', () => runMarkCodeReturned({ channel: 'inline_button' }));
        handoverParent.appendChild(quickReturnBtn);
      }
    }

    headTopRow.appendChild(titleRowSvc);
    if (desktopCenterSlot) {
      headTopRow.appendChild(desktopCenterSlot);
    }

    const barRight = doc.createElement('div');
    barRight.className = 'ops-od-svc-bar-right';

    if (hasSupplierReplyMeta && (item.hasUnreadSupplierReply === true || isCodeSuggestedBadgeActive) && st !== 'cancelled') {
      const freshReplyTag = doc.createElement('span');
      freshReplyTag.className = 'ops-od-v69-fresh-reply-tag';
      freshReplyTag.textContent = 'Phản hồi mới';
      barRight.appendChild(freshReplyTag);
    }

    if (isRangeDateService) {
      const nightsPill = doc.createElement('span');
      nightsPill.className = 'ops-od-v55-nights-pill';
      nightsPill.setAttribute('data-item-nights-pill', item.itemId);
      nightsPill.textContent = `${nights} đêm`;
      barRight.appendChild(nightsPill);
    }

    // Per-service "⋯" menu (solid white opaque dropdown, elevated stacking context, strictly scoped to THIS itemId)
    const menuWrap = doc.createElement('div');
    menuWrap.className = 'tt-ol-more-wrap ops-od-v32-more-wrap';
    const moreBtn = doc.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'tt-ol-more-btn ops-od-v32-more-btn';
    moreBtn.setAttribute('data-action', 'service-menu');
    moreBtn.setAttribute('data-item-id', item.itemId);
    moreBtn.setAttribute('aria-label', `Thao tác dịch vụ ${item.supplierName || numStr}`);
    moreBtn.textContent = '⋯';
    moreBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const same = openCardMenuEl && openCardMenuEl.getAttribute('data-card-menu') === item.itemId;
      closeCardMenu();
      if (same) return;
      const menu = doc.createElement('div');
      menu.className = 'tt-ol-action-menu ops-od-v32-svc-menu';
      menu.setAttribute('role', 'menu');
      menu.setAttribute('data-card-menu', item.itemId);

      // 1. Gửi email / Xem email
      const mailItemBtn = doc.createElement('button');
      mailItemBtn.type = 'button';
      mailItemBtn.className = 'tt-ol-action-item';
      mailItemBtn.setAttribute('data-action', 'item-email');
      mailItemBtn.disabled = st === 'cancelled';
      mailItemBtn.textContent = emailLabel;
      mailItemBtn.addEventListener('click', () => {
        closeCardMenu();
        ctx.onOpenEmailPreview({
          orderCode: order.orderCode,
          itemId: item.itemId,
          items,
          itemStatus: st,
          mode: emailMode,
          initialTab: 'supplier',
          customNote: buildSupplierEmailNoteWithBedConfigs(item),
          bedConfigsSummary: formatSupplierEmailRoomSummary(item)
        });
      });
      menu.appendChild(mailItemBtn);

      // 1b. Xem mail / Phản hồi NCC (in-place modal)
      if (st !== 'cancelled') {
        const replyModalMenuBtn = doc.createElement('button');
        replyModalMenuBtn.type = 'button';
        replyModalMenuBtn.className = 'tt-ol-action-item';
        replyModalMenuBtn.setAttribute('data-action', 'menu-open-supplier-reply-modal');
        replyModalMenuBtn.textContent = 'Xem mail / Phản hồi NCC';
        replyModalMenuBtn.addEventListener('click', () => {
          closeCardMenu();
          openItemSupplierReplyModal();
        });
        menu.appendChild(replyModalMenuBtn);
      }

      if (!isCardReadOnly) {
        // 2. Đổi NCC
        const supMenuBtn = doc.createElement('button');
        supMenuBtn.type = 'button';
        supMenuBtn.className = 'tt-ol-action-item';
        supMenuBtn.setAttribute('data-action', 'edit-item-supplier');
        supMenuBtn.textContent = 'Đổi NCC';
        supMenuBtn.addEventListener('click', () => {
          closeCardMenu();
          openChangeSupplierModal(item);
        });
        menu.appendChild(supMenuBtn);
      }

      // 3. Chứng từ UNC (hidden for KTTT on OTHER Sales' orders; visible on own orders)
      if (!isPaymentAccountantRestricted()) {
        const uncItemBtn = doc.createElement('button');
        uncItemBtn.type = 'button';
        uncItemBtn.className = 'tt-ol-action-item';
        uncItemBtn.setAttribute('data-action', 'item-unc');
        uncItemBtn.textContent = `Chứng từ UNC (${uncFiles.length})`;
        uncItemBtn.addEventListener('click', () => {
          closeCardMenu();
          if (openUncItemIds.has(item.itemId)) openUncItemIds.delete(item.itemId);
          else openUncItemIds.add(item.itemId);
          renderAll();
        });
        menu.appendChild(uncItemBtn);
      }

      // 4. Xác nhận chuyển Đã hủy (nếu đã có yêu cầu #HUY & có quyền)
      if (cancelHist.length > 0 && st !== 'cancelled' && canConfirmCancel() && !isLocked) {
        const confirmCancelMenuBtn = doc.createElement('button');
        confirmCancelMenuBtn.type = 'button';
        confirmCancelMenuBtn.className = 'tt-ol-action-item is-danger';
        confirmCancelMenuBtn.setAttribute('data-action', 'confirm-cancel-item');
        confirmCancelMenuBtn.textContent = 'Xác nhận chuyển Đã hủy';
        confirmCancelMenuBtn.addEventListener('click', () => {
          closeCardMenu();
          openConfirmCancelModal(item);
        });
        menu.appendChild(confirmCancelMenuBtn);
      }

      // 5. Yêu cầu hủy (#HUY) — strictly scoped to THIS itemId
      if (!isCardReadOnly) {
        const cancelMenuBtn = doc.createElement('button');
        cancelMenuBtn.type = 'button';
        cancelMenuBtn.className = 'tt-ol-action-item is-danger';
        cancelMenuBtn.setAttribute('data-action', 'request-cancel-item');
        cancelMenuBtn.setAttribute('data-item-id', item.itemId);
        cancelMenuBtn.textContent = 'Yêu cầu hủy (#HUY)';
        cancelMenuBtn.addEventListener('click', () => {
          closeCardMenu();
          openCancelRequestModal(item);
        });
        menu.appendChild(cancelMenuBtn);
      }

      card.classList.add('is-menu-open');
      bar.classList.add('is-menu-open');
      menuWrap.classList.add('is-menu-open');
      menuWrap.appendChild(menu);
      try {
        const rect = typeof menu.getBoundingClientRect === 'function' ? menu.getBoundingClientRect() : null;
        if (rect && rect.width > 0 && rect.left < 8) {
          menu.style.right = 'auto';
          menu.style.left = '0';
        }
      } catch (_) {}
      openCardMenuEl = menu;
      openCardMenuCardEl = card;
      openCardMenuHeadEl = bar;
      openCardMenuWrapEl = menuWrap;
    });
    menuWrap.appendChild(moreBtn);
    barRight.appendChild(menuWrap);

    headTopRow.appendChild(barRight);
    bar.appendChild(headTopRow);
    card.appendChild(bar);

    // 2. Banners (AI CODE Suggestion when unlocked, reply status, commit deduction, pending #HUY)
    const bannersWrap = doc.createElement('div');
    bannersWrap.className = 'ops-od-svc-banners';

    if (!isCardReadOnly && codeUi.suggested && codeUi.suggestedValue) {
      const suggestPill = doc.createElement('div');
      suggestPill.className = 'ops-ai-code-pill';
      suggestPill.setAttribute('data-ai-code-pill', item.itemId);
      suggestPill.setAttribute('data-ops-code-suggest-tag', item.itemId);
      suggestPill.style.cssText = 'display:inline-flex;align-items:center;gap:6px;align-self:flex-start;font-size:12px;font-weight:600;padding:3px 8px;border-radius:999px;background:#E0F2FE;color:#075985';

      const aiLbl = doc.createElement('span');
      aiLbl.textContent = `AI gợi ý: ${codeUi.suggestedValue}`;
      suggestPill.appendChild(aiLbl);

      const accAiBtn = doc.createElement('button');
      accAiBtn.type = 'button';
      accAiBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
      accAiBtn.setAttribute('data-action', 'accept-ai-code');
      accAiBtn.setAttribute('data-item-id', item.itemId);
      accAiBtn.setAttribute('aria-label', 'Chấp nhận CODE AI gợi ý');
      accAiBtn.textContent = 'Nhận';
      accAiBtn.style.padding = '1px 6px';
      accAiBtn.addEventListener('click', async () => {
        accAiBtn.disabled = true;
        try {
          await callQuickSaveSupplierCodeApi({
            orderCode: order.orderCode,
            itemId: item.itemId,
            supplierCodes: [codeUi.suggestedValue],
            supplierCodeRef: codeUi.suggestedValue,
            source: 'ai_accepted'
          });
          dismissedAiIds.add(item.itemId);
          replyCheckResultByItem.delete(item.itemId);
          ctx.onToast(`Đã nhận CODE AI gợi ý: ${codeUi.suggestedValue}.`, 'success');
          await fetchDetail();
        } catch (err) {
          ctx.onToast(err?.message || 'Không thể nhận CODE AI gợi ý.', 'error');
          accAiBtn.disabled = false;
        }
      });

      const disAiBtn = doc.createElement('button');
      disAiBtn.type = 'button';
      disAiBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
      disAiBtn.setAttribute('data-action', 'dismiss-ai-code');
      disAiBtn.setAttribute('data-item-id', item.itemId);
      disAiBtn.setAttribute('aria-label', 'Bỏ qua CODE AI gợi ý');
      disAiBtn.textContent = '\u00d7';
      disAiBtn.style.padding = '1px 6px';
      disAiBtn.addEventListener('click', async () => {
        disAiBtn.disabled = true;
        try {
          await callQuickSaveSupplierCodeApi({
            orderCode: order.orderCode,
            itemId: item.itemId,
            dismissAiSuggestionId: codeUi.suggestionId || codeUi.suggestedValue
          });
          dismissedAiIds.add(item.itemId);
          replyCheckResultByItem.delete(item.itemId);
          ctx.onToast('Đã ẩn gợi ý AI cho email này.', 'info');
          await fetchDetail();
        } catch (err) {
          ctx.onToast(err?.message || 'Không thể bỏ qua gợi ý AI.', 'error');
          disAiBtn.disabled = false;
        }
      });

      suggestPill.append(accAiBtn, disAiBtn);
      bannersWrap.appendChild(suggestPill);
    }

    // Mục 10: Bằng chứng AI gợi ý + actor AI + 3 mốc thời gian (Nhận email NCC / AI gợi ý / Cập nhật CODE) + link thư gốc
    const evidenceMeta = resolveAiCodeEvidenceMeta(item);
    if (evidenceMeta.hasEvidence && st !== 'cancelled') {
      const evBox = doc.createElement('div');
      evBox.className = 'ops-ai-code-evidence';
      evBox.setAttribute('data-ops-code-evidence', item.itemId);
      evBox.style.cssText = 'font-size:12px;line-height:1.45;color:#334155;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:6px;padding:6px 10px;display:flex;flex-direction:column;gap:4px;';
      const evHead = doc.createElement('div');
      evHead.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;';
      const aiBadge = doc.createElement('span');
      aiBadge.className = 'ops-line-tag';
      aiBadge.setAttribute('data-ops-ai-suggestion-badge', item.itemId);
      aiBadge.style.cssText = 'background:#FEF3C7;color:#92400E;font-weight:700;';
      aiBadge.textContent = evidenceMeta.badgeLabel || 'AI gợi ý';
      evHead.appendChild(aiBadge);
      const aiActorEl = doc.createElement('span');
      aiActorEl.setAttribute('data-ops-ai-actor', item.itemId);
      aiActorEl.style.cssText = 'color:#475569;font-weight:600;';
      aiActorEl.textContent = evidenceMeta.aiActorName || 'AI hệ thống';
      evHead.appendChild(aiActorEl);
      if (/^https:\/\/mail\.google\.com\//.test(evidenceMeta.gmailWebUrl)) {
        const evMailLink = doc.createElement('a');
        evMailLink.className = 'ops-btn ops-btn-outline ops-btn-sm';
        evMailLink.setAttribute('href', evidenceMeta.gmailWebUrl);
        evMailLink.setAttribute('target', '_blank');
        evMailLink.setAttribute('rel', 'noopener noreferrer');
        evMailLink.setAttribute('data-action', 'open-gmail-thread');
        evMailLink.setAttribute('data-ops-ai-source-link', item.itemId);
        evMailLink.textContent = 'Mở thư gốc';
        evHead.appendChild(evMailLink);
      }
      evBox.appendChild(evHead);
      const timelineEl = doc.createElement('div');
      timelineEl.setAttribute('data-ops-code-timeline', item.itemId);
      timelineEl.textContent = `Nhận email NCC: ${evidenceMeta.receivedLabel} · AI gợi ý: ${evidenceMeta.suggestedLabel} · Cập nhật CODE: ${evidenceMeta.appliedLabel}`;
      evBox.appendChild(timelineEl);
      if (evidenceMeta.verifiedSender || evidenceMeta.evidenceSnippet) {
        const srcLine = doc.createElement('div');
        srcLine.style.color = '#475569';
        const parts = [];
        if (evidenceMeta.verifiedSender) parts.push(`Người gửi xác thực: ${evidenceMeta.verifiedSender}`);
        if (evidenceMeta.evidenceSnippet) parts.push(`Trích đoạn: "${evidenceMeta.evidenceSnippet.slice(0, 140)}"`);
        srcLine.textContent = parts.join(' · ');
        evBox.appendChild(srcLine);
      }
      bannersWrap.appendChild(evBox);
    }

    if (codeUi.conflictCode) {
      const conflictHint = doc.createElement('div');
      conflictHint.className = 'ops-help';
      conflictHint.setAttribute('data-ops-code-conflict', item.itemId);
      conflictHint.textContent = `Email NCC nêu CODE khác: ${codeUi.conflictCode}. Hệ thống không tự ghi đè CODE bạn đã nhập tay.`;
      bannersWrap.appendChild(conflictHint);
    }

    // Muc #2: trạng thái kiểm tra phản hồi NCC trên từng thẻ dịch vụ + link thư gốc
    if (st !== 'cancelled' && itemHasEmailThread(item)) {
      const rs = resolveReplyStatusMeta(item);
      if (rs) {
        const rsRow = doc.createElement('div');
        rsRow.className = 'ops-reply-check-row';
        rsRow.setAttribute('data-ops-reply-status', rs.key);
        rsRow.setAttribute('data-item-id', item.itemId);
        rsRow.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:8px';
        const rsBadge = doc.createElement('span');
        rsBadge.className = 'ops-line-tag';
        rsBadge.textContent = rs.label;
        rsBadge.style.background = rs.bg;
        rsBadge.style.color = rs.fg;
        rsRow.appendChild(rsBadge);
        if (rs.message) {
          const rsMsg = doc.createElement('span');
          rsMsg.className = 'ops-help';
          rsMsg.textContent = rs.message;
          rsRow.appendChild(rsMsg);
        }
        if (/^https:\/\/mail\.google\.com\//.test(rs.gmailWebUrl)) {
          const mailLink = doc.createElement('a');
          mailLink.className = 'ops-btn ops-btn-outline ops-btn-sm';
          mailLink.setAttribute('href', rs.gmailWebUrl);
          mailLink.setAttribute('target', '_blank');
          mailLink.setAttribute('rel', 'noopener noreferrer');
          mailLink.setAttribute('data-action', 'open-gmail-thread');
          mailLink.textContent = 'Mở thư gốc';
          rsRow.appendChild(mailLink);
        }
        bannersWrap.appendChild(rsRow);
      }
    }

    // Muc #13: trừ quỹ Commit
    const commitInfo = resolveItemCommitInfo(item);
    if (commitInfo.status === 'deducted' || commitInfo.status === 'already_deducted') {
      const dedNote = doc.createElement('div');
      dedNote.className = 'ops-help';
      dedNote.setAttribute('data-ops-commit-deducted', item.itemId);
      dedNote.textContent = commitInfo.qtyRoomNights > 0
        ? `Đã trừ quỹ Commit${commitInfo.fundLabel ? ` (${commitInfo.fundLabel})` : ''}: ${commitInfo.qtyRoomNights} đêm.`
        : 'Đã trừ quỹ Commit.';
      bannersWrap.appendChild(dedNote);
    } else if (commitInfo.status === 'needs_fund_selection' && !isCardReadOnly) {
      const fundBox = doc.createElement('div');
      fundBox.className = 'ops-inline-panel';
      fundBox.setAttribute('data-ops-commit-fund-picker', item.itemId);
      fundBox.style.padding = '8px 10px';
      fundBox.style.gap = '6px';
      const fundTitle = doc.createElement('strong');
      fundTitle.style.fontSize = '12.5px';
      fundTitle.textContent = 'Có nhiều quỹ Commit phù hợp — chọn quỹ để trừ';
      const fundRow = doc.createElement('div');
      fundRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px';
      const fundSel = doc.createElement('select');
      fundSel.className = 'ops-select';
      fundSel.setAttribute('data-field', 'commitFundId');
      fundSel.style.flex = '1 1 220px';
      const optEmpty = doc.createElement('option');
      optEmpty.value = '';
      optEmpty.textContent = 'Chọn quỹ Commit';
      fundSel.appendChild(optEmpty);
      for (const f of commitInfo.matchingFunds) {
        const opt = doc.createElement('option');
        opt.value = f.fundId;
        const period = (f.validFrom || f.validTo) ? ` · ${String(f.validFrom || '').slice(0, 10)} - ${String(f.validTo || '').slice(0, 10)}` : '';
        opt.textContent = `${f.label || f.fundId}${period}`;
        fundSel.appendChild(opt);
      }
      fundSel.value = fundChoiceByItem.get(item.itemId) || '';
      const deductBtn = doc.createElement('button');
      deductBtn.type = 'button';
      deductBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
      deductBtn.setAttribute('data-action', 'deduct-supplier-commit');
      deductBtn.setAttribute('data-item-id', item.itemId);
      const deductBusy = busyDeductItemIds.has(item.itemId);
      deductBtn.disabled = deductBusy || !fundSel.value;
      deductBtn.textContent = deductBusy ? 'Đang trừ quỹ...' : 'Trừ quỹ Commit';
      fundSel.addEventListener('change', () => {
        fundChoiceByItem.set(item.itemId, fundSel.value);
        deductBtn.disabled = busyDeductItemIds.has(item.itemId) || !fundSel.value;
      });
      deductBtn.addEventListener('click', async () => {
        const fundId = fundSel.value;
        if (!fundId || busyDeductItemIds.has(item.itemId)) return;
        busyDeductItemIds.add(item.itemId);
        renderAll();
        try {
          await ctx.client.deductSupplierCommit({ orderCode: order.orderCode, itemId: item.itemId, fundId });
          fundChoiceByItem.delete(item.itemId);
          ctx.onToast('Đã trừ quỹ Commit cho dịch vụ này.', 'success');
          busyDeductItemIds.delete(item.itemId);
          await fetchDetail();
        } catch (err) {
          busyDeductItemIds.delete(item.itemId);
          ctx.onToast(err?.message || 'Không thể trừ quỹ Commit.', 'error');
          if (!destroyed) renderAll();
        }
      });
      fundRow.append(fundSel, deductBtn);
      fundBox.append(fundTitle, fundRow);
      bannersWrap.appendChild(fundBox);
    }

    // Pending cancel history indicator
    if (cancelHist.length && st !== 'cancelled') {
      const lastReq = cancelHist[cancelHist.length - 1];
      const cancelBar = doc.createElement('div');
      cancelBar.className = 'ops-alert ops-alert-amber';
      cancelBar.style.marginBottom = '0';
      const cText = doc.createElement('div');
      const cStrong = doc.createElement('strong');
      cStrong.textContent = 'Đã gửi yêu cầu hủy (#HUY): ';
      cText.append(cStrong, doc.createTextNode(lastReq.reason || 'Đang chờ Điều hành / Kế toán xác minh phí & xác nhận hủy.'));
      cancelBar.appendChild(cText);
      if (canConfirmCancel() && !isLocked) {
        const confirmBtn = doc.createElement('button');
        confirmBtn.type = 'button';
        confirmBtn.className = 'ops-btn ops-btn-danger-soft ops-btn-sm';
        confirmBtn.style.alignSelf = 'flex-start';
        confirmBtn.textContent = 'Xác nhận chuyển Đã hủy';
        confirmBtn.addEventListener('click', () => openConfirmCancelModal(item));
        cancelBar.appendChild(confirmBtn);
      }
      bannersWrap.appendChild(cancelBar);
    }

    if (bannersWrap.childNodes.length > 0) {
      card.appendChild(bannersWrap);
    }

    let codeHandoverDetailsRef = null;
    const appendCodeHandoverDetails = (containerEl) => {
      if (!itemCodeDisplay || st === 'cancelled') return;
      const crDetails = doc.createElement('details');
      crDetails.className = `ops-od-v32-code-handover-details${isMobileLayout ? '' : ' is-desktop-btn-controlled'}`;
      crDetails.setAttribute('data-code-handover-details', item.itemId);
      codeHandoverDetailsRef = crDetails;
      const crSummary = doc.createElement('summary');
      crSummary.className = 'ops-od-v32-code-handover-sum';
      crSummary.textContent = `Mẫu bàn giao CODE ${itemCodeDisplay} cho CTV / khách`;
      crDetails.appendChild(crSummary);

      const codeReturnBox = doc.createElement('div');
      codeReturnBox.className = 'ops-inline-panel';
      codeReturnBox.setAttribute('data-ops-code-return-box', item.itemId);
      codeReturnBox.style.cssText = 'padding:10px 12px;gap:8px;margin-top:6px';

      const crHead = doc.createElement('div');
      crHead.style.cssText = 'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px';
      const crTitle = doc.createElement('strong');
      crTitle.style.fontSize = '12.5px';
      crTitle.textContent = `Trả CODE ${itemCodeDisplay} cho CTV / khách`;
      const crBadge = doc.createElement('span');
      const returnedAlready = item.codeReturnedToCtv === true;
      const returnedByDisplay = String(item.codeReturnedByName || item.codeReturnedBy || '').trim();
      crBadge.className = `ops-od-code-pill ${returnedAlready ? 'is-set' : 'is-waiting'}`;
      crBadge.setAttribute('data-code-return-status', returnedAlready ? 'returned' : 'pending');
      crBadge.textContent = returnedAlready
        ? `Đã bàn giao CODE${returnedByDisplay ? ` · ${returnedByDisplay}` : ''}${item.codeReturnedAt ? ` · ${formatVietnamOrderDateTime(item.codeReturnedAt)}` : ''}`
        : 'Chưa bàn giao CODE';
      crHead.append(crTitle, crBadge);

      const dlRow = doc.createElement('div');
      dlRow.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap';
      const dlLbl = doc.createElement('label');
      dlLbl.style.cssText = 'font-size:12px;font-weight:600';
      dlLbl.textContent = 'Hạn thanh toán:';
      const dlInp = doc.createElement('input');
      dlInp.type = 'text';
      dlInp.className = 'ops-input';
      dlInp.setAttribute('data-field', 'codeReturnDeadline');
      dlInp.style.cssText = 'flex:1 1 200px;padding:5px 8px;font-size:12.5px';
      dlInp.placeholder = 'VD: Trước 16:00 ngày 20/05';
      dlInp.value = String(item.codeReturnPaymentDeadline || item.paymentDeadline || '');
      dlInp.readOnly = isCardReadOnly;
      dlRow.append(dlLbl, dlInp);

      const tplArea = doc.createElement('textarea');
      tplArea.className = 'ops-textarea';
      tplArea.setAttribute('data-field', 'codeReturnTemplate');
      tplArea.rows = 4;
      tplArea.style.fontSize = '12.5px';
      tplArea.readOnly = isCardReadOnly;
      tplArea.value = String(item.codeReturnTemplateText || '').trim()
        || buildCodeReturnTemplateText(order, item, dlInp.value);

      dlInp.addEventListener('input', () => {
        item.codeReturnPaymentDeadline = dlInp.value;
        tplArea.value = buildCodeReturnTemplateText(order, item, dlInp.value);
      });

      const crActs = doc.createElement('div');
      crActs.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px';

      const copyCodeBtn = doc.createElement('button');
      copyCodeBtn.type = 'button';
      copyCodeBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      copyCodeBtn.setAttribute('data-action', 'copy-code-return');
      copyCodeBtn.setAttribute('data-item-id', item.itemId);
      copyCodeBtn.textContent = 'Sao chép gửi Zalo/Email';
      copyCodeBtn.addEventListener('click', async () => {
        const textToCopy = tplArea.value.trim();
        try {
          if (globalThis.navigator?.clipboard?.writeText) {
            await globalThis.navigator.clipboard.writeText(textToCopy);
          } else {
            tplArea.select();
            doc.execCommand?.('copy');
          }
          ctx.onToast('Đã sao chép nội dung trả CODE & hạn thanh toán.', 'success');
        } catch (_) {
          ctx.onToast('Không tự sao chép được — vui lòng chọn và copy nội dung trong ô.', 'warn');
        }
      });
      crActs.appendChild(copyCodeBtn);

      const markRetBtn = doc.createElement('button');
      markRetBtn.type = 'button';
      markRetBtn.className = `ops-btn ops-btn-sm ${returnedAlready ? 'ops-btn-neutral' : 'ops-btn-primary'}`;
      markRetBtn.setAttribute('data-action', 'mark-code-returned');
      markRetBtn.setAttribute('data-item-id', item.itemId);
      const isBusyRet = busyCodeReturnItemIds.has(item.itemId);
      markRetBtn.disabled = returnedAlready || isBusyRet || isCardReadOnly;
      markRetBtn.textContent = returnedAlready
        ? 'Đã bàn giao CODE'
        : (isBusyRet ? 'Đang cập nhật...' : 'Xác nhận đã bàn giao CODE');
      markRetBtn.addEventListener('click', async () => {
        await runMarkCodeReturned({
          paymentDeadline: dlInp.value.trim(),
          templateText: tplArea.value.trim(),
          channel: 'manual_confirm'
        });
      });
      crActs.appendChild(markRetBtn);

      const sendCodeEmailBtn = doc.createElement('button');
      sendCodeEmailBtn.type = 'button';
      sendCodeEmailBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
      sendCodeEmailBtn.setAttribute('data-action', 'open-customer-email-from-handover');
      sendCodeEmailBtn.setAttribute('data-item-id', item.itemId);
      sendCodeEmailBtn.textContent = 'Gửi email CODE cho khách';
      sendCodeEmailBtn.addEventListener('click', () => {
        openItemCustomerEmailModal('confirm');
      });
      crActs.appendChild(sendCodeEmailBtn);

      codeReturnBox.append(crHead, dlRow, tplArea, crActs);
      crDetails.appendChild(codeReturnBox);
      containerEl.appendChild(crDetails);
    };

    const buildCollapsibleEmailFields = () => {
      const inlineEmailLabels = getSupplierEmailFieldLabels(serviceType);
      const emailDetails = doc.createElement('details');
      emailDetails.className = 'ops-od-v32-email-collapse';
      emailDetails.setAttribute('data-item-email-collapse', item.itemId);
      emailDetails.open = !closedEmailFieldsItemIds.has(item.itemId);
      emailDetails.addEventListener('toggle', () => {
        if (emailDetails.open) closedEmailFieldsItemIds.delete(item.itemId);
        else closedEmailFieldsItemIds.add(item.itemId);
      });

      const emailSummary = doc.createElement('summary');
      emailSummary.className = 'ops-od-v32-email-summary';
      emailSummary.setAttribute('data-item-email-toggle', item.itemId);
      const sumLbl = doc.createElement('span');
      const matchedSupForEmail = findSupplierForItem(item);
      const itemEmailStatusLabel = matchedSupForEmail
        ? getSupplierEmailStatusBadgeLabel(matchedSupForEmail)
        : String(item.emailStatusLabel || '').trim();
      sumLbl.textContent = itemEmailStatusLabel
        ? `Email nhà cung cấp (To / CC) · ${itemEmailStatusLabel}`
        : 'Email nhà cung cấp (To / CC)';
      if (itemEmailStatusLabel) sumLbl.setAttribute('data-item-email-status', itemEmailStatusLabel);
      emailSummary.append(sumLbl, createDetailSvgIcon(doc, 'chevron'));
      emailDetails.appendChild(emailSummary);

      const inlineEmailGrid = doc.createElement('div');
      inlineEmailGrid.className = 'ops-od-v55-email-grid ops-od-v59-email-rows';
      inlineEmailGrid.setAttribute('data-item-email-fields', item.itemId);

      const inlineToField = doc.createElement('div');
      inlineToField.className = 'ops-od-v32-field ops-od-v59-email-row';
      const inlineToLbl = doc.createElement('label');
      inlineToLbl.className = 'ops-od-v32-lbl ops-od-v59-email-tag';
      inlineToLbl.setAttribute('data-email-to-label', 'true');
      inlineToLbl.textContent = 'TO';
      const inlineToInp = doc.createElement('input');
      inlineToInp.type = 'email';
      inlineToInp.className = 'ops-od-v32-input';
      inlineToInp.setAttribute('data-field', 'bookingEmailTo');
      inlineToInp.setAttribute('aria-label', inlineEmailLabels.toLabel);
      inlineToInp.placeholder = 'Tự điền nếu đã xác minh, hoặc nhập tay';
      inlineToInp.value = String(item.bookingEmailOverride || item.verifiedSupplierEmail || '').trim();
      inlineToInp.addEventListener('input', () => {
        const val = inlineToInp.value.trim().toLowerCase();
        const ver = String(item.verifiedSupplierEmail || '').trim().toLowerCase();
        item.bookingEmailOverride = val && val !== ver ? val : '';
        markDirty(item.itemId);
      });
      inlineToField.append(inlineToLbl, inlineToInp);

      const inlineCcField = doc.createElement('div');
      inlineCcField.className = 'ops-od-v32-field ops-od-v59-email-row is-cc';
      const inlineCcLbl = doc.createElement('label');
      inlineCcLbl.className = 'ops-od-v32-lbl ops-od-v59-email-tag';
      inlineCcLbl.setAttribute('data-email-cc-label', 'true');
      inlineCcLbl.textContent = 'CC';
      const inlineCcInp = doc.createElement('textarea');
      inlineCcInp.rows = 1;
      inlineCcInp.className = 'ops-od-v32-input ops-od-v59-cc-textarea';
      inlineCcInp.setAttribute('data-field', 'bookingEmailCc');
      inlineCcInp.setAttribute('aria-label', inlineEmailLabels.ccLabel);
      inlineCcInp.placeholder = inlineEmailLabels.isHotel
        ? 'CC đặt phòng phía KS (nhiều email cách nhau dấu ;)'
        : 'CC đặt dịch vụ phía NCC (nhiều email cách nhau dấu ;)';
      const curCcList = Array.isArray(item.bookingCcOverride) && item.bookingCcOverride.length > 0
        ? item.bookingCcOverride
        : (Array.isArray(item.supplierCc) ? item.supplierCc : []);
      inlineCcInp.value = parseDetailSupplierCc(curCcList, inlineToInp.value || item.verifiedSupplierEmail).join('; ');
      const autoSizeCc = () => {
        try {
          const valStr = String(inlineCcInp.value || '');
          const estLines = Math.max(1, Math.min(5, Math.ceil(valStr.length / 64)));
          inlineCcInp.rows = estLines;
          if (inlineCcInp.scrollHeight && inlineCcInp.scrollHeight > 38) {
            inlineCcInp.style.height = 'auto';
            inlineCcInp.style.height = `${Math.min(130, inlineCcInp.scrollHeight)}px`;
          } else {
            inlineCcInp.style.height = '';
          }
        } catch (_) {}
      };
      autoSizeCc();
      inlineCcInp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') ev.preventDefault();
      });
      inlineCcInp.addEventListener('input', () => {
        const parsedCc = parseDetailSupplierCc(inlineCcInp.value, inlineToInp.value || item.verifiedSupplierEmail);
        item.bookingCcOverride = parsedCc;
        item.supplierCc = parsedCc;
        autoSizeCc();
        markDirty(item.itemId);
      });
      inlineCcInp.addEventListener('blur', () => {
        const formatted = parseDetailSupplierCc(inlineCcInp.value, inlineToInp.value || item.verifiedSupplierEmail).join('; ');
        if (formatted || !inlineCcInp.value.trim()) inlineCcInp.value = formatted;
        autoSizeCc();
      });
      inlineCcField.append(inlineCcLbl, inlineCcInp);

      inlineEmailGrid.append(inlineToField, inlineCcField);
      emailDetails.appendChild(inlineEmailGrid);
      return emailDetails;
    };

    const appendServiceFooterRow = (containerEl, { includeEmailCollapse = false } = {}) => {
      // Row A: Burgundy links "+ Thêm hạng phòng" (left) | "+ Phụ thu" (right)
      if (!isCardReadOnly) {
        const addLinksRow = doc.createElement('div');
        addLinksRow.className = 'ops-od-v55-add-links-row ops-od-v32-svc-foot-left';
        if (isHotel || hasStructuredLines) {
          const quickAddRoomBtn = doc.createElement('button');
          quickAddRoomBtn.type = 'button';
          quickAddRoomBtn.className = 'ops-od-v32-link-btn';
          quickAddRoomBtn.setAttribute('data-action', 'quick-add-room-line');
          quickAddRoomBtn.setAttribute('data-item-id', item.itemId);
          quickAddRoomBtn.textContent = '+ Thêm hạng phòng';
          quickAddRoomBtn.addEventListener('click', () => {
            if (isCardReadOnly) return;
            if (!Array.isArray(item.roomLines)) item.roomLines = [];
            item.roomLines.push({
              roomName: '',
              qty: 1,
              nights,
              bedType: 'Double',
              bedConfigs: [{ qty: 1, bedType: 'Double', extraBed: false }],
              extraBed: false,
              hasExtraBed: false,
              extraBedQty: 0,
              isManualRoom: false,
              unitSell: null,
              unitNet: null,
              netStatus: 'missing'
            });
            markDirty(item.itemId);
            renderAll();
          });
          addLinksRow.appendChild(quickAddRoomBtn);
        }

        const quickAddSurchargeBtn = doc.createElement('button');
        quickAddSurchargeBtn.type = 'button';
        quickAddSurchargeBtn.className = 'ops-od-v32-link-btn';
        quickAddSurchargeBtn.setAttribute('data-action', 'quick-add-surcharge');
        quickAddSurchargeBtn.setAttribute('data-item-id', item.itemId);
        quickAddSurchargeBtn.textContent = '+ Phụ thu';
        quickAddSurchargeBtn.addEventListener('click', () => {
          if (isCardReadOnly) return;
          if (!Array.isArray(item.surcharges)) item.surcharges = [];
          if (openSurchargePickerIds.has(item.itemId)) openSurchargePickerIds.delete(item.itemId);
          else openSurchargePickerIds.add(item.itemId);
          renderAll();
        });
        addLinksRow.appendChild(quickAddSurchargeBtn);
        containerEl.appendChild(addLinksRow);
      }

      // Row B: Email NCC (TO / CC 2 separate rows) + Action Row ([Gửi NCC] [Gửi khách] ... [+ Thêm dịch vụ])
      if (includeEmailCollapse) {
        containerEl.appendChild(buildCollapsibleEmailFields());
      }

      const svcFoot = doc.createElement('div');
      svcFoot.className = 'ops-od-v32-svc-foot ops-od-v55-svc-footer ops-od-v59-svc-actions-bar';

      const sfRight = doc.createElement('div');
      sfRight.className = 'ops-od-v32-svc-foot-right ops-od-v59-svc-actions-left';

      const sendSupBtn = doc.createElement('button');
      sendSupBtn.type = 'button';
      sendSupBtn.className = 'ops-od-v32-outline-btn';
      sendSupBtn.setAttribute('data-action', 'send-supplier-email');
      sendSupBtn.setAttribute('data-item-id', item.itemId);
      sendSupBtn.disabled = st === 'cancelled';
      sendSupBtn.textContent = 'Gửi NCC';
      sendSupBtn.addEventListener('click', () => {
        if (st === 'cancelled') return;
        ctx.onOpenEmailPreview?.({
          orderCode: order.orderCode,
          itemId: item.itemId,
          items,
          itemStatus: st,
          mode: emailMode,
          initialTab: 'supplier',
          customNote: buildSupplierEmailNoteWithBedConfigs(item),
          bedConfigsSummary: formatSupplierEmailRoomSummary(item)
        });
      });

      const sendCustBtn = doc.createElement('button');
      sendCustBtn.type = 'button';
      sendCustBtn.className = 'ops-od-v32-outline-btn';
      sendCustBtn.setAttribute('data-action', 'send-customer-email');
      sendCustBtn.setAttribute('data-item-id', item.itemId);
      sendCustBtn.disabled = st === 'cancelled';
      sendCustBtn.textContent = 'Gửi khách';
      sendCustBtn.addEventListener('click', () => {
        if (st === 'cancelled') return;
        openItemCustomerEmailModal();
      });

      sfRight.append(sendSupBtn, sendCustBtn);
      if (!isMobileLayout && itemCodeDisplay && st !== 'cancelled') {
        const codeTplBtn = doc.createElement('button');
        codeTplBtn.type = 'button';
        codeTplBtn.className = 'ops-od-v32-outline-btn ops-od-v64-code-tpl-btn';
        codeTplBtn.setAttribute('data-action', 'toggle-code-handover-template');
        codeTplBtn.setAttribute('data-item-id', item.itemId);
        codeTplBtn.setAttribute('aria-expanded', 'false');
        codeTplBtn.textContent = 'Mẫu bàn giao CODE';
        codeTplBtn.addEventListener('click', () => {
          if (!codeHandoverDetailsRef) return;
          codeHandoverDetailsRef.open = !codeHandoverDetailsRef.open;
          codeTplBtn.setAttribute('aria-expanded', codeHandoverDetailsRef.open ? 'true' : 'false');
        });
        sfRight.appendChild(codeTplBtn);
      }
      svcFoot.appendChild(sfRight);
      if (desktopAddSvcBtn) {
        const addWrapDesk = doc.createElement('div');
        addWrapDesk.className = 'ops-od-v59-add-svc-desk-slot';
        addWrapDesk.appendChild(desktopAddSvcBtn);
        svcFoot.appendChild(addWrapDesk);
      }
      containerEl.appendChild(svcFoot);
    };

    // 3. Read-Only Service Body (locked / cancelled / read-only actor) vs Direct-Edit Service Body (always directly editable, ZERO Chỉnh sửa/Đóng!)
    if (isCardReadOnly) {
      const svcBody = doc.createElement('div');
      svcBody.className = 'ops-od-v32-svc-body';
      svcBody.setAttribute('data-ops-compact-lines', item.itemId);

      // Row 1: Nhận phòng | Trả phòng · N đêm | Số khách | CODE (readOnly)
      const r1 = doc.createElement('div');
      r1.className = 'ops-od-v32-svc-r1';

      const mkSvcInfoCell = (lblTxt, valTxt, missingType = '') => {
        const box = doc.createElement('div');
        box.className = 'ops-od-v32-field';
        const l = doc.createElement('span');
        l.className = 'ops-od-v32-lbl';
        l.textContent = lblTxt;
        const v = doc.createElement('span');
        v.className = 'ops-od-v32-val';
        if (missingType && !valTxt) {
          const mb = doc.createElement('span');
          mb.className = 'ops-missing-date-badge';
          mb.setAttribute('data-missing-date', missingType);
          mb.textContent = 'Thiếu ngày ở';
          v.appendChild(mb);
        } else {
          v.textContent = valTxt || '—';
        }
        box.append(l, v);
        return box;
      };

      const ciIso = String(item.checkIn || item.serviceDate || item.useDate || '').trim().slice(0, 10);
      const coIso = String(item.checkOut || '').trim().slice(0, 10);
      const ciFmt = formatDateDdMmYyyy(ciIso);
      const coFmt = formatDateDdMmYyyy(coIso);

      r1.appendChild(mkSvcInfoCell(isRangeDateService ? 'Nhận phòng' : 'Ngày sử dụng', ciFmt, 'stay'));
      if (isRangeDateService) {
        r1.appendChild(mkSvcInfoCell(`Trả phòng · ${nights} đêm`, coFmt || '—'));
      } else {
        r1.appendChild(mkSvcInfoCell('Loại dịch vụ', getServiceTypeLabel(serviceType)));
      }
      r1.appendChild(mkSvcInfoCell('Số khách', formatPaxSummaryVi(item)));

      const codeBox = doc.createElement('div');
      codeBox.className = 'ops-od-v32-field';
      const codeLbl = doc.createElement('label');
      codeLbl.className = 'ops-od-v32-lbl';
      codeLbl.textContent = 'CODE';
      const roCodeWrap = doc.createElement('div');
      roCodeWrap.className = `ops-od-v69-code-input-wrap${isCodeSuggestedBadgeActive ? ' is-suggested' : ''}`;
      const codeInp = doc.createElement('input');
      codeInp.type = 'text';
      codeInp.className = `ops-od-v32-input${!itemCodeOrSuggestedDisplay ? ' is-warm' : ''}`;
      codeInp.placeholder = 'Nhập CODE';
      codeInp.setAttribute('data-inline-field', 'supplierCodeRef');
      codeInp.setAttribute('data-ops-item-code', item.itemId);
      codeInp.setAttribute('data-item-id', item.itemId);
      codeInp.value = itemCodeOrSuggestedDisplay;
      codeInp.readOnly = true;
      if (isLocked) codeInp.title = LOCKED_TOOLTIP;
      roCodeWrap.appendChild(codeInp);
      if (isCodeSuggestedBadgeActive) {
        const roBadge = doc.createElement('span');
        roBadge.className = 'ops-od-v69-code-suggest-badge';
        roBadge.setAttribute('data-code-suggestion-badge', 'true');
        roBadge.textContent = 'Gợi ý';
        roCodeWrap.appendChild(roBadge);
      }
      codeBox.append(codeLbl, roCodeWrap);
      r1.appendChild(codeBox);
      svcBody.appendChild(r1);

      const divider = doc.createElement('div');
      divider.className = 'ops-od-v32-svc-divider';
      svcBody.appendChild(divider);

      const createReadOnlyMoneyInput = ({ fieldName, lineIndex, initVal, isMissing, placeholder, warmWhenEmpty }) => {
        const inp = doc.createElement('input');
        inp.type = 'text';
        inp.inputMode = 'numeric';
        inp.className = `ops-od-v32-input is-money${warmWhenEmpty && isMissing ? ' is-warm' : ''}`;
        inp.placeholder = placeholder;
        inp.setAttribute('data-inline-field', fieldName);
        inp.setAttribute('data-item-id', item.itemId);
        if (lineIndex !== undefined && lineIndex !== null) {
          inp.setAttribute('data-line-index', String(lineIndex));
        }
        inp.value = (!isMissing && initVal !== null && initVal !== undefined)
          ? formatVndNumberDots(initVal)
          : '';
        inp.readOnly = true;
        if (isLocked) inp.title = LOCKED_TOOLTIP;
        return inp;
      };

      const linesStack = doc.createElement('div');
      linesStack.className = 'ops-od-v32-lines-stack';
      const roomLinesArr = Array.isArray(item.roomLines) ? item.roomLines : [];
      const surchargesArr = Array.isArray(item.surcharges) ? item.surcharges : [];

      const renderReadOnlyServiceLine = ({
        kind,
        lineIdx,
        titleLabel,
        titleValue,
        qtyVal,
        qtyLabel,
        bedText,
        sellLabel,
        sellInitVal,
        netLabel,
        netInitVal,
        netIsMissing
      }) => {
        const lineBox = doc.createElement('div');
        lineBox.className = `ops-od-v32-line-row${isMobileLayout ? ' is-mobile' : ''}${showNet ? '' : ' is-no-net'}`;
        lineBox.setAttribute('data-svc-line-kind', kind);

        const sellWrap = doc.createElement('div');
        sellWrap.className = 'ops-od-v32-field';
        const sellLbl = doc.createElement('label');
        sellLbl.className = 'ops-od-v32-lbl';
        sellLbl.textContent = sellLabel;
        const sellInp = createReadOnlyMoneyInput({
          fieldName: kind === 'room' ? 'unitSell' : (kind === 'surcharge' ? 'surchargeUnitSell' : 'sellingAmount'),
          lineIndex: lineIdx,
          initVal: sellInitVal,
          isMissing: sellInitVal === null || sellInitVal === undefined,
          placeholder: 'Nhập giá bán',
          warmWhenEmpty: false
        });
        sellWrap.append(sellLbl, sellInp);

        let netWrap = null;
        if (showNet) {
          netWrap = doc.createElement('div');
          netWrap.className = 'ops-od-v32-field';
          const netLbl = doc.createElement('label');
          netLbl.className = 'ops-od-v32-lbl';
          netLbl.textContent = netLabel;
          const netInp = createReadOnlyMoneyInput({
            fieldName: kind === 'room' ? 'unitNet' : (kind === 'surcharge' ? 'surchargeUnitNet' : 'netAmount'),
            lineIndex: lineIdx,
            initVal: netInitVal,
            isMissing: netIsMissing,
            placeholder: 'Nhập NET',
            warmWhenEmpty: true
          });
          netWrap.append(netLbl, netInp);
        }

        if (isMobileLayout) {
          const mobSummary = doc.createElement('div');
          mobSummary.className = 'ops-od-v32-field';
          const mLbl = doc.createElement('span');
          mLbl.className = 'ops-od-v32-lbl';
          mLbl.textContent = titleLabel;
          const mVal = doc.createElement('div');
          mVal.className = 'ops-od-v32-mob-room-summary';
          const mStrong = doc.createElement('strong');
          mStrong.textContent = titleValue;
          mVal.appendChild(mStrong);
          const metaParts = [];
          if (qtyVal) metaParts.push(kind === 'room' && isHotel ? `${qtyVal} phòng` : `${qtyVal} ${qtyLabel}`);
          if (bedText && bedText !== '—') metaParts.push(bedText);
          if (metaParts.length) {
            const mSub = doc.createElement('span');
            mSub.className = 'ops-od-v32-mob-room-meta';
            mSub.textContent = ` · ${metaParts.join(' · ')}`;
            mVal.appendChild(mSub);
          }
          mobSummary.append(mLbl, mVal);
          lineBox.appendChild(mobSummary);

          const priceGrid = doc.createElement('div');
          priceGrid.className = `ops-od-v32-mob-price-grid${showNet ? '' : ' is-single'}`;
          priceGrid.appendChild(sellWrap);
          if (netWrap) priceGrid.appendChild(netWrap);
          lineBox.appendChild(priceGrid);
        } else {
          const nameCol = doc.createElement('div');
          nameCol.className = 'ops-od-v32-field';
          const nLbl = doc.createElement('span');
          nLbl.className = 'ops-od-v32-lbl';
          nLbl.textContent = titleLabel;
          const nVal = doc.createElement('span');
          nVal.className = 'ops-od-v32-val';
          nVal.textContent = titleValue;
          nameCol.append(nLbl, nVal);

          const qtyCol = doc.createElement('div');
          qtyCol.className = 'ops-od-v32-field';
          const qLbl = doc.createElement('span');
          qLbl.className = 'ops-od-v32-lbl';
          qLbl.textContent = kind === 'room' && isHotel ? 'Phòng' : 'SL';
          const qVal = doc.createElement('span');
          qVal.className = 'ops-od-v32-val';
          qVal.textContent = String(qtyVal || 1);
          qtyCol.append(qLbl, qVal);

          const bedCol = doc.createElement('div');
          bedCol.className = 'ops-od-v32-field';
          const bLbl = doc.createElement('span');
          bLbl.className = 'ops-od-v32-lbl';
          bLbl.textContent = kind === 'room' && isHotel ? 'Giường' : 'Đơn vị';
          const bVal = doc.createElement('span');
          bVal.className = 'ops-od-v32-val';
          bVal.textContent = bedText || '—';
          bedCol.append(bLbl, bVal);

          lineBox.append(nameCol, qtyCol, bedCol, sellWrap);
          if (netWrap) lineBox.appendChild(netWrap);
        }

        linesStack.appendChild(lineBox);
      };

      for (let i = 0; i < roomLinesArr.length; i++) {
        const ln = roomLinesArr[i];
        const rQty = Math.max(1, Number(ln.qty ?? 1) || 1);
        const rNights = isHotel ? Math.max(1, Number(ln.nights) || nights) : Math.max(1, Number(ln.nights ?? 1) || 1);
        const baseName = String(ln.roomName || ln.label || `Hạng phòng ${i + 1}`).trim();
        const hasNestedConfigs = isHotel && Array.isArray(ln.bedConfigs) && ln.bedConfigs.length > 0;
        let bedSummaryText = '';
        let displayTitle = baseName;
        if (hasNestedConfigs) {
          bedSummaryText = formatBedConfigsSummaryVi(ln);
          const hasSplitOrEb = ln.bedConfigs.length > 1 || ln.bedConfigs.some((c) => c.extraBed === true);
          displayTitle = hasSplitOrEb && bedSummaryText ? `${baseName} · ${bedSummaryText}` : baseName;
        } else {
          bedSummaryText = formatBedTypeShort(ln.bedType || ln.bedPreference || '') || 'Double';
          const ebQty = (ln.hasExtraBed === true || Number(ln.extraBedQty || 0) > 0)
            ? Math.max(1, Math.floor(Number(ln.extraBedQty) || 1))
            : 0;
          if (ebQty > 0) bedSummaryText = `${bedSummaryText} (+${ebQty} giường phụ)`;
        }
        const normNet = normalizeNetStatus(ln.unitNet, ln.netStatus);
        let initSellVal = parseOptionalSellingPrice(ln.unitSell ?? ln.unitSelling ?? ln.sellingPrice);
        if (initSellVal === null && roomLinesArr.length === 1 && surchargesArr.length === 0) {
          const itemSellFallback = parseOptionalSellingPrice(item.sellingAmount ?? item.sellAmount);
          if (itemSellFallback !== null && itemSellFallback > 0) {
            initSellVal = Math.round(itemSellFallback / Math.max(1, rQty * rNights));
          }
        }
        renderReadOnlyServiceLine({
          kind: 'room',
          lineIdx: i,
          titleLabel: isHotel ? 'Hạng phòng' : 'Hạng mục',
          titleValue: displayTitle,
          qtyVal: rQty,
          qtyLabel: isHotel ? 'phòng' : (ln.unitLabel || 'đơn vị'),
          bedText: isHotel
            ? `${bedSummaryText || 'Double'}${(roomLinesArr.length > 1 || rNights !== nights) ? ` · ${rNights} đêm` : ''}`
            : (ln.unitLabel || 'đơn vị'),
          sellLabel: isHotel ? 'Giá bán / đêm' : 'Đơn giá bán',
          sellInitVal: initSellVal,
          netLabel: isHotel ? 'NET / đêm' : 'Đơn giá NET',
          netInitVal: normNet.unitNet,
          netIsMissing: normNet.netStatus === 'missing'
        });
      }

      for (let i = 0; i < surchargesArr.length; i++) {
        const sc = surchargesArr[i];
        const scQty = Math.max(1, Number(sc.qty ?? 1) || 1);
        const scNights = Math.max(1, Number(sc.nights ?? 1) || 1);
        const scUnit = String(sc.unitLabel || 'lần').trim();
        const normNet = normalizeNetStatus(sc.unitNet, sc.netStatus);
        const initSellVal = parseOptionalSellingPrice(sc.unitSell ?? sc.unitSelling ?? sc.sellingPrice);
        renderReadOnlyServiceLine({
          kind: 'surcharge',
          lineIdx: i,
          titleLabel: 'Phụ thu',
          titleValue: String(sc.label || `Phụ thu ${i + 1}`).trim(),
          qtyVal: scQty,
          qtyLabel: scUnit,
          bedText: scNights > 1 ? `${scUnit} · ${scNights} đêm` : scUnit,
          sellLabel: 'Giá bán phụ thu',
          sellInitVal: initSellVal,
          netLabel: 'NET phụ thu',
          netInitVal: normNet.unitNet,
          netIsMissing: normNet.netStatus === 'missing'
        });
      }

      if (roomLinesArr.length === 0 && surchargesArr.length === 0) {
        const normNet = normalizeNetStatus(item.netAmount ?? item.unitNet, item.netStatus);
        const initSellVal = parseOptionalSellingPrice(item.sellingAmount ?? item.sellAmount ?? item.unitSell);
        const qtyVal = Math.max(1, Number(item.roomsCount) || 1);
        renderReadOnlyServiceLine({
          kind: 'single',
          lineIdx: 0,
          titleLabel: isHotel ? 'Hạng phòng' : 'Dịch vụ',
          titleValue: String(item.roomSummary || item.description || getServiceTypeLabel(serviceType)).trim(),
          qtyVal,
          qtyLabel: isHotel ? 'phòng' : 'dịch vụ',
          bedText: isHotel ? (formatBedTypeShort(item.bedType) || 'Double') : 'trọn gói',
          sellLabel: isHotel ? 'Giá bán' : 'Giá bán dịch vụ',
          sellInitVal: initSellVal,
          netLabel: isHotel ? 'NET' : 'Chi phí NET',
          netInitVal: normNet.unitNet,
          netIsMissing: normNet.netStatus === 'missing'
        });
      }

      svcBody.appendChild(linesStack);

      const subDisplay = formatItemSubtotalDisplay(item);
      const subtotalBar = doc.createElement('div');
      subtotalBar.className = 'ops-od-v32-subtotal-bar';
      subtotalBar.setAttribute('data-item-subtotal-bar', item.itemId);
      const subFormulaEl = doc.createElement('span');
      subFormulaEl.className = 'ops-od-v32-subtotal-formula';
      subFormulaEl.setAttribute('data-item-subtotal-formula', item.itemId);
      subFormulaEl.textContent = subDisplay.formulaText;
      const subValEl = doc.createElement('strong');
      subValEl.className = 'ops-od-v32-subtotal-val';
      subValEl.setAttribute('data-item-subtotal-value', item.itemId);
      subValEl.textContent = subDisplay.totalVndText;
      itemSubtotalFormulaRefs.set(item.itemId, subFormulaEl);
      itemSubtotalValRefs.set(item.itemId, subValEl);
      subtotalBar.append(subFormulaEl, subValEl);
      svcBody.appendChild(subtotalBar);

      appendServiceFooterRow(svcBody);
      appendCodeHandoverDetails(svcBody);
      card.appendChild(svcBody);
    } else {
      // 4. Unified Direct-Edit Service Body (ALL fields directly editable on screen — saved ONLY via the single order Lưu thay đổi button!)
      const editorBody = doc.createElement('div');
      editorBody.className = 'ops-od-v32-svc-body ops-od-svc-editor-body';
      editorBody.setAttribute('data-ops-compact-lines', item.itemId);
      editorBody.setAttribute('data-item-editor', item.itemId);

      // Row 1: Nhận – trả phòng | CODE (Mobile 2-col 1 row) | + readOnly Số đêm (Desktop 3-col 1 row for range services)
      const r1Direct = doc.createElement('div');
      r1Direct.className = `ops-od-v32-svc-r1 is-direct-edit${isRangeDateService ? ' is-range-service' : ' is-single-date'}`;

      const drpBox = doc.createElement('div');
      drpBox.className = 'ops-od-v32-field ops-od-v55-drp-compact';
      drpBox.setAttribute('data-item-date-picker', item.itemId);
      const drpLbl = doc.createElement('label');
      drpLbl.className = 'ops-od-v32-lbl';
      drpLbl.textContent = isRangeDateService ? 'Nhận – trả phòng' : 'Ngày sử dụng';
      appendReqStar(doc, drpLbl);
      const drpHost = doc.createElement('div');
      drpBox.append(drpLbl, drpHost);

      const drpInst = mountDateRangePicker(drpHost, {
        doc,
        singleDate: !isRangeDateService,
        fromDate: item.checkIn || '',
        toDate: isRangeDateService ? (item.checkOut || '') : (item.checkIn || ''),
        onChange: (r) => {
          const prevNights = Math.max(1, Number(item.nights) || diffCalendarNights(item.checkIn, item.checkOut) || 1);
          const nextCi = String(r.fromDate || '').trim();
          const nextCo = isRangeDateService ? String(r.toDate || '').trim() : nextCi;
          item.checkIn = nextCi;
          item.checkOut = nextCo;
          const nextNights = isRangeDateService
            ? Math.max(1, diffCalendarNights(nextCi, nextCo) || 1)
            : 1;
          item.nights = nextNights;
          if (isRangeDateService && Array.isArray(item.roomLines)) {
            for (const rl of item.roomLines) {
              if (!rl.nightsDirty && (!(Number(rl.nights) > 0) || Number(rl.nights) === prevNights)) {
                rl.nights = nextNights;
              }
            }
          }
          markDirty(item.itemId);
          syncOrderReceivableFromItemsLive();
          renderAll();
        }
      });
      // Format DateRangePicker trigger: Desktop "DD/MM/YYYY - DD/MM/YYYY" (03-Sua-don-desktop-CHOT); Mobile "DD/MM → DD/MM"
      const drpTriggerBtn = drpHost.querySelector('.tt-drp-trigger');
      const drpLabelSpan = drpHost.querySelector('.tt-drp-label');
      if (isRangeDateService && drpLabelSpan && item.checkIn && item.checkOut) {
        if (!isMobileLayout) {
          const d1Full = formatDateDdMmYyyy(item.checkIn);
          const d2Full = formatDateDdMmYyyy(item.checkOut);
          if (d1Full && d2Full) drpLabelSpan.textContent = `${d1Full} - ${d2Full}`;
        } else {
          const d1 = formatDateDdMm(item.checkIn);
          const d2 = formatDateDdMm(item.checkOut);
          if (d1 && d2) drpLabelSpan.textContent = `${d1} → ${d2}`;
        }
      }
      if (drpTriggerBtn) {
        drpTriggerBtn.appendChild(createDetailSvgIcon(doc, 'chevron'));
      }
      inlineDrps.push(drpInst);
      r1Direct.appendChild(drpBox);

      const codeBox = doc.createElement('div');
      codeBox.className = 'ops-od-v32-field';
      const codeLbl = doc.createElement('label');
      codeLbl.className = 'ops-od-v32-lbl';
      codeLbl.textContent = 'CODE';
      const codeWrap = doc.createElement('div');
      codeWrap.className = `ops-od-v69-code-input-wrap${isCodeSuggestedBadgeActive ? ' is-suggested' : ''}`;
      const codeInp = doc.createElement('input');
      codeInp.type = 'text';
      codeInp.className = `ops-od-v32-input${!itemCodeOrSuggestedDisplay ? ' is-warm' : ''}`;
      codeInp.placeholder = 'Nhập CODE';
      codeInp.setAttribute('data-inline-field', 'supplierCodeRef');
      codeInp.setAttribute('data-ops-item-code', item.itemId);
      codeInp.setAttribute('data-item-id', item.itemId);
      codeInp.value = itemCodeOrSuggestedDisplay;
      let codeSuggestBadgeEl = null;
      if (isCodeSuggestedBadgeActive) {
        codeSuggestBadgeEl = doc.createElement('span');
        codeSuggestBadgeEl.className = 'ops-od-v69-code-suggest-badge';
        codeSuggestBadgeEl.setAttribute('data-code-suggestion-badge', 'true');
        codeSuggestBadgeEl.textContent = 'Gợi ý';
      }
      codeInp.addEventListener('input', () => {
        const raw = codeInp.value.trim();
        item.supplierCodeRef = raw;
        item.supplierCodes = normalizeSupplierCodesListLocal(raw);
        item.supplierCodeSource = raw ? 'manual' : '';
        item.codeSuggestionBadge = '';
        codeInp.classList.toggle('is-warm', !raw);
        codeWrap.classList.remove('is-suggested');
        if (codeSuggestBadgeEl) codeSuggestBadgeEl.hidden = true;
        markDirty(item.itemId);
        refreshLiveNumbers();
      });
      codeWrap.appendChild(codeInp);
      if (codeSuggestBadgeEl) codeWrap.appendChild(codeSuggestBadgeEl);
      codeBox.append(codeLbl, codeWrap);
      r1Direct.appendChild(codeBox);

      if (isRangeDateService) {
        const nightsBox = doc.createElement('div');
        nightsBox.className = 'ops-od-v32-field ops-od-v55-nights-col';
        const nightsLbl = doc.createElement('label');
        nightsLbl.className = 'ops-od-v32-lbl';
        nightsLbl.textContent = 'Số đêm';
        const nightsRoInp = doc.createElement('input');
        nightsRoInp.type = 'text';
        nightsRoInp.className = 'ops-od-v32-input ops-od-v55-computed-nights';
        nightsRoInp.readOnly = true;
        nightsRoInp.setAttribute('data-computed-nights', 'true');
        nightsRoInp.setAttribute('data-item-id', item.itemId);
        nightsRoInp.setAttribute('aria-label', 'Số đêm tự tính');
        nightsRoInp.value = String(nights);
        nightsBox.append(nightsLbl, nightsRoInp);
        r1Direct.appendChild(nightsBox);
      }

      // Meta row wrapper: Desktop 1 horizontal row (Nhận – trả phòng | CODE | Người lớn | Trẻ em | Em bé [| Tuổi bé / Ngày sinh]); Mobile 2 rows
      const initHasMinorPax = (Number(item.children) || 0) > 0 || (Number(item.infants) || 0) > 0;
      const metaRowWrap = doc.createElement('div');
      metaRowWrap.className = `ops-od-v59-svc-meta-row${hasStructuredLines ? ' has-pax' : ''}${hasStructuredLines && initHasMinorPax ? ' has-child-ages' : ''}`;
      metaRowWrap.appendChild(r1Direct);
      editorBody.appendChild(metaRowWrap);

      if (hasStructuredLines) {
        // Row 2 (Mobile) / Cols 3..5 (Desktop): 3 Pax stepper inputs (Người lớn | Trẻ em | Em bé) + conditional inline Tuổi bé / Ngày sinh
        const paxGrid = doc.createElement('div');
        paxGrid.className = 'ops-pax-grid ops-od-v55-pax-grid';
        const paxDefs = [
          { key: 'adults', label: 'Người lớn' },
          { key: 'children', label: 'Trẻ em' },
          { key: 'infants', label: 'Em bé' }
        ];
        let childAgesWrapRef = null;
        let syncItemChildAgesHint = () => {};
        let childAgesInpRef = null;

        const syncMinorChildAgesVisibility = () => {
          const hasMinors = (Number(item.children) || 0) > 0 || (Number(item.infants) || 0) > 0;
          metaRowWrap.classList.toggle('has-child-ages', hasMinors);
          if (childAgesWrapRef) {
            childAgesWrapRef.hidden = !hasMinors;
          }
          if (!hasMinors) {
            item.childAgesRaw = '';
            item.childAgesText = '';
            item.childAgesEntries = [];
            item.childAgesPublic = [];
            if (childAgesInpRef) childAgesInpRef.value = '';
          }
          syncItemChildAgesHint();
        };

        for (const pd of paxDefs) {
          const pBox = doc.createElement('div');
          pBox.className = 'ops-pax-box';
          const l = doc.createElement('label');
          l.textContent = pd.label;

          const stepperWrap = doc.createElement('div');
          stepperWrap.className = 'ops-od-v64-pax-stepper';
          stepperWrap.setAttribute('data-pax-stepper', pd.key);

          const decBtn = doc.createElement('button');
          decBtn.type = 'button';
          decBtn.className = 'ops-od-v64-pax-step-btn';
          decBtn.setAttribute('data-action', 'pax-dec');
          decBtn.setAttribute('data-pax-field', pd.key);
          decBtn.setAttribute('data-item-id', item.itemId);
          decBtn.setAttribute('aria-label', `Giảm ${pd.label}`);
          decBtn.textContent = '\u2212';

          const inp = doc.createElement('input');
          inp.type = 'number';
          inp.min = '0';
          inp.max = '999';
          inp.setAttribute('data-field', pd.key);
          inp.setAttribute('data-item-id', item.itemId);
          inp.value = String(Math.max(0, Number(item[pd.key]) || 0));

          const incBtn = doc.createElement('button');
          incBtn.type = 'button';
          incBtn.className = 'ops-od-v64-pax-step-btn';
          incBtn.setAttribute('data-action', 'pax-inc');
          incBtn.setAttribute('data-pax-field', pd.key);
          incBtn.setAttribute('data-item-id', item.itemId);
          incBtn.setAttribute('aria-label', `Tăng ${pd.label}`);
          incBtn.textContent = '+';

          const applyPaxValue = (nextVal) => {
            const clamped = Math.max(0, Math.min(999, Math.floor(Number(nextVal) || 0)));
            item[pd.key] = clamped;
            if (String(inp.value) !== String(clamped)) inp.value = String(clamped);
            if (pd.key === 'children' || pd.key === 'infants') {
              syncMinorChildAgesVisibility();
            }
            markDirty(item.itemId);
          };

          decBtn.addEventListener('click', () => applyPaxValue((Number(item[pd.key]) || 0) - 1));
          incBtn.addEventListener('click', () => applyPaxValue((Number(item[pd.key]) || 0) + 1));
          inp.addEventListener('input', () => {
            item[pd.key] = Math.max(0, Math.floor(Number(inp.value) || 0));
            if (pd.key === 'children' || pd.key === 'infants') {
              syncMinorChildAgesVisibility();
            }
            markDirty(item.itemId);
          });

          stepperWrap.append(decBtn, inp, incBtn);
          pBox.append(l, stepperWrap);
          paxGrid.appendChild(pBox);
        }
        metaRowWrap.appendChild(paxGrid);

        if (initHasMinorPax) {
          if (item.childAgesRaw === undefined || item.childAgesRaw === null) {
            item.childAgesRaw = normalizeChildAgesText(item.childAgesText ?? item.childAges ?? '');
          }
        } else {
          item.childAgesRaw = '';
          item.childAgesText = '';
        }
        const childAgesWrap = doc.createElement('div');
        childAgesWrap.className = 'ops-field ops-od-v64-child-ages-field';
        childAgesWrap.setAttribute('data-item-child-ages', item.itemId);
        childAgesWrap.hidden = !initHasMinorPax;
        childAgesWrapRef = childAgesWrap;

        const childAgesLbl = doc.createElement('label');
        childAgesLbl.className = 'ops-label';
        childAgesLbl.textContent = 'Tuổi bé / Ngày sinh';
        const childAgesInp = doc.createElement('input');
        childAgesInp.type = 'text';
        childAgesInp.className = 'ops-input';
        childAgesInp.setAttribute('data-field', 'childAgesRaw');
        childAgesInp.placeholder = CHILD_AGE_INPUT_PLACEHOLDER;
        childAgesInp.value = String(item.childAgesRaw || '');
        childAgesInpRef = childAgesInp;
        const childAgesHint = doc.createElement('p');
        childAgesHint.className = 'ops-help';
        childAgesHint.setAttribute('data-child-ages-hint', item.itemId);

        syncItemChildAgesHint = () => {
          const hasMinors = (Number(item.children) || 0) > 0 || (Number(item.infants) || 0) > 0;
          if (!hasMinors) {
            childAgesInp.classList.remove('is-error');
            childAgesInp.removeAttribute('aria-invalid');
            childAgesHint.textContent = '';
            return;
          }
          const res = evaluateChildAgesInput({
            children: item.children,
            infants: item.infants,
            rawInput: childAgesInp.value,
            checkIn: item.checkIn
          });
          const info = describeChildAgesResult(res);
          childAgesHint.textContent = info.text;
          childAgesHint.style.color = info.isError ? '#B91C1C' : '';
          childAgesInp.classList.toggle('is-error', info.isError);
          childAgesInp.style.borderColor = info.isError ? '#B91C1C' : '';
          if (info.isError) childAgesInp.setAttribute('aria-invalid', 'true');
          else childAgesInp.removeAttribute('aria-invalid');
        };
        childAgesInp.addEventListener('input', () => {
          item.childAgesRaw = childAgesInp.value;
          syncItemChildAgesHint();
          markDirty(item.itemId);
        });
        syncItemChildAgesHint();
        childAgesWrap.append(childAgesLbl, childAgesInp, childAgesHint);
        metaRowWrap.appendChild(childAgesWrap);

        const linesDivider = doc.createElement('div');
        linesDivider.className = 'ops-od-v32-svc-divider';
        editorBody.appendChild(linesDivider);

        const linesWrap = doc.createElement('div');
        linesWrap.className = 'ops-lines-wrap ops-od-v55-lines-wrap';

        if (!Array.isArray(item.roomLines)) item.roomLines = [];
        if (!Array.isArray(item.surcharges)) item.surcharges = [];
        if (isHotel) {
          for (const rl of item.roomLines) {
            if (!(Number(rl.nights) > 0)) rl.nights = nights;
          }
        }

        let roomDatalistId = '';
        let roomOptions = [];
        let roomOptionsLoading = false;
        let roomOptionsError = '';
        let hasHotelSelected = false;
        if (isHotel) {
          const supForRoom = findSupplierForItem(item);
          const roomKey = supplierCacheKey(supForRoom);
          hasHotelSelected = Boolean(roomKey);
          roomOptions = getCachedRoomOptionsForItem(item);
          ensureItemRoomOptionsLoaded(item);
          roomOptionsLoading = Boolean(roomKey && pendingRoomFetchKeys.has(roomKey) && roomOptions.length === 0);
          roomOptionsError = roomKey && roomOptions.length === 0 ? (hotelRoomErrorByKey.get(roomKey) || '') : '';
          if (roomOptions.length > 0) {
            roomDatalistId = `ops-room-opts-${item.itemId}`;
            const dl = doc.createElement('datalist');
            dl.id = roomDatalistId;
            for (const optName of roomOptions) {
              const opt = doc.createElement('option');
              opt.value = optName;
              dl.appendChild(opt);
            }
            linesWrap.appendChild(dl);
          }
        }

        item.roomLines.forEach((line, lIdx) => {
          linesWrap.appendChild(buildEditableLineRow({
            item,
            line,
            lineIndex: lIdx,
            kind: 'room',
            isHotel,
            showNet,
            hasHotelSelected,
            roomOptions,
            roomOptionsLoading,
            roomOptionsError,
            roomDatalistId,
            onRetryRoomOptions: () => {
              ensureItemRoomOptionsLoaded(item, { forceRefresh: true });
              renderAll();
            },
            onRemove: () => {
              item.roomLines.splice(lIdx, 1);
              dirtyItemIds.add(item.itemId);
              syncOrderReceivableFromItemsLive();
              renderAll();
            },
            isLocked: false,
            onDirty: () => markDirty(item.itemId),
            onRequestRerender: () => renderAll()
          }));
        });

        item.surcharges.forEach((sc, sIdx) => {
          linesWrap.appendChild(buildEditableLineRow({
            item,
            line: sc,
            lineIndex: sIdx,
            kind: 'surcharge',
            showNet,
            onRemove: () => {
              item.surcharges.splice(sIdx, 1);
              dirtyItemIds.add(item.itemId);
              syncOrderReceivableFromItemsLive();
              renderAll();
            },
            isLocked: false,
            onDirty: () => markDirty(item.itemId)
          }));
        });

        editorBody.appendChild(linesWrap);

        // Inline "+ Thêm phụ thu" searchable catalog picker (scoped to THIS card's itemId)
        if (openSurchargePickerIds.has(item.itemId)) {
          const picker = doc.createElement('div');
          picker.className = 'ops-surcharge-picker';
          picker.setAttribute('data-surcharge-picker', item.itemId);

          const pHead = doc.createElement('div');
          pHead.className = 'ops-inline-panel-head';
          const pTitle = doc.createElement('span');
          pTitle.textContent = `Thêm phụ thu cho ${item.supplierName || 'dịch vụ này'}`;
          const pClose = doc.createElement('button');
          pClose.type = 'button';
          pClose.className = 'ops-back-link';
          pClose.setAttribute('data-action', 'close-surcharge-picker');
          pClose.textContent = '\u00d7';
          pClose.setAttribute('aria-label', 'Ẩn danh mục phụ thu');
          pClose.addEventListener('click', () => {
            openSurchargePickerIds.delete(item.itemId);
            selectedSurchargeByItem.delete(item.itemId);
            renderAll();
          });
          pHead.append(pTitle, pClose);

          const searchInp = doc.createElement('input');
          searchInp.type = 'search';
          searchInp.className = 'ops-input';
          searchInp.style.padding = '7px 10px';
          searchInp.placeholder = 'Tìm danh mục phụ thu (trẻ em, giường phụ, bữa ăn, lễ Tết, đưa đón...)';

          const chipsWrap = doc.createElement('div');
          chipsWrap.className = 'ops-surcharge-chips';

          const detailSlot = doc.createElement('div');

          const renderMiniForm = () => {
            detailSlot.innerHTML = '';
            const draft = selectedSurchargeByItem.get(item.itemId);
            if (!draft) return;

            const miniWrap = doc.createElement('div');
            miniWrap.className = 'ops-surcharge-mini-form';

            const fQty = doc.createElement('label');
            fQty.className = 'ops-field';
            fQty.appendChild(Object.assign(doc.createElement('span'), { className: 'ops-label', textContent: 'Số lượng' }));
            const qtyInp = doc.createElement('input');
            qtyInp.type = 'number';
            qtyInp.min = '1';
            qtyInp.max = '999';
            qtyInp.className = 'ops-input';
            qtyInp.value = String(draft.qty || 1);
            qtyInp.addEventListener('input', () => { draft.qty = Math.max(1, Number(qtyInp.value) || 1); });
            fQty.appendChild(qtyInp);

            const fUnit = doc.createElement('label');
            fUnit.className = 'ops-field';
            fUnit.appendChild(Object.assign(doc.createElement('span'), { className: 'ops-label', textContent: 'Đơn vị' }));
            const unitInp = doc.createElement('input');
            unitInp.type = 'text';
            unitInp.className = 'ops-input';
            unitInp.value = draft.unitLabel || 'lần';
            unitInp.addEventListener('input', () => { draft.unitLabel = unitInp.value.trim() || 'lần'; });
            fUnit.appendChild(unitInp);

            const fNet = doc.createElement('label');
            fNet.className = 'ops-field';
            fNet.hidden = !showNet;
            fNet.appendChild(Object.assign(doc.createElement('span'), { className: 'ops-label', textContent: 'Đơn giá NET (đ)' }));
            const netInp = doc.createElement('input');
            netInp.type = 'text';
            netInp.inputMode = 'numeric';
            netInp.className = 'ops-input';
            netInp.placeholder = 'Để trống = Thiếu NET';
            netInp.value = draft.netRaw || '';
            const netErr = doc.createElement('span');
            netErr.className = 'ops-help';
            netErr.style.color = '#DC2626';
            netErr.hidden = true;
            if (showNet) {
              const scVndCtrl = bindVndMoneyInput(netInp, {
                allowEmpty: true,
                errorEl: netErr,
                onValidChange: () => { draft.netRaw = netInp.value; },
                onError: () => { draft.netRaw = netInp.value; }
              });
              vndControllers.push(scVndCtrl);
            }
            fNet.append(netInp, netErr);

            miniWrap.append(fQty, fUnit, fNet);

            const actRow = doc.createElement('div');
            actRow.style.display = 'flex';
            actRow.style.alignItems = 'center';
            actRow.style.justifyContent = 'space-between';
            actRow.style.gap = '8px';
            actRow.style.marginTop = '8px';

            const pickedLbl = doc.createElement('span');
            pickedLbl.className = 'ops-help';
            pickedLbl.textContent = `Đã chọn: ${draft.label}`;

            const addNowBtn = doc.createElement('button');
            addNowBtn.type = 'button';
            addNowBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
            addNowBtn.textContent = 'Thêm phụ thu';
            addNowBtn.addEventListener('click', () => {
              const parsedNet = showNet
                ? parseOptionalNetInput(netInp.value || '')
                : { unitNet: null, netStatus: 'missing', invalid: false };
              if (parsedNet.invalid) {
                ctx.onToast(parsedNet.message || 'Đơn giá NET chưa đúng định dạng số nguyên VND.', 'error');
                netInp.focus();
                return;
              }
              item.surcharges.push({
                catalogId: draft.id || 'sc_other',
                category: draft.category || 'Phụ thu khác',
                label: draft.label || 'Phụ thu khác',
                qty: Math.max(1, Number(draft.qty) || 1),
                nights: 1,
                unitLabel: draft.unitLabel || 'lần',
                unitNet: parsedNet.unitNet,
                netStatus: parsedNet.netStatus
              });
              dirtyItemIds.add(item.itemId);
              openSurchargePickerIds.delete(item.itemId);
              selectedSurchargeByItem.delete(item.itemId);
              renderAll();
            });

            actRow.append(pickedLbl, addNowBtn);
            detailSlot.append(miniWrap, actRow);
          };

          const renderPresetChips = () => {
            chipsWrap.innerHTML = '';
            const q = foldVi(searchInp.value);
            const matched = OPS_SURCHARGE_CATALOG.filter((c) => {
              if (!q) return true;
              return foldVi(`${c.label} ${c.category} ${c.keywords}`).includes(q);
            });
            for (const cat of matched) {
              const chip = doc.createElement('button');
              chip.type = 'button';
              chip.className = 'ops-surcharge-chip';
              chip.setAttribute('data-surcharge-id', cat.id);
              chip.textContent = `${cat.label} (${cat.defaultUnit})`;
              chip.addEventListener('click', () => {
                const customLabel = cat.id === 'sc_other' && searchInp.value.trim()
                  ? searchInp.value.trim()
                  : cat.label;
                selectedSurchargeByItem.set(item.itemId, {
                  id: cat.id,
                  category: cat.category,
                  label: customLabel,
                  qty: 1,
                  unitLabel: cat.defaultUnit || 'lần',
                  netRaw: ''
                });
                renderMiniForm();
              });
              chipsWrap.appendChild(chip);
            }
            if (q && !matched.some((c) => foldVi(c.label) === q)) {
              const customChip = doc.createElement('button');
              customChip.type = 'button';
              customChip.className = 'ops-surcharge-chip';
              customChip.textContent = `+ Chọn "${searchInp.value.trim()}"`;
              customChip.addEventListener('click', () => {
                selectedSurchargeByItem.set(item.itemId, {
                  id: 'sc_custom',
                  category: 'Phụ thu khác',
                  label: searchInp.value.trim(),
                  qty: 1,
                  unitLabel: 'lần',
                  netRaw: ''
                });
                renderMiniForm();
              });
              chipsWrap.appendChild(customChip);
            }
          };

          searchInp.addEventListener('input', renderPresetChips);
          renderPresetChips();
          renderMiniForm();
          picker.append(pHead, searchInp, chipsWrap, detailSlot);
          editorBody.appendChild(picker);
        }
      } else {
        // Non-hotel direct inline editor (description + optional selling price + optional NET)
        const nonHotelGrid = doc.createElement('div');
        nonHotelGrid.className = 'ops-grid-2';

        const descF = doc.createElement('div');
        descF.className = 'ops-field';
        const descL = doc.createElement('label');
        descL.className = 'ops-label';
        descL.textContent = 'Mô tả / Tuyến dịch vụ';
        const descI = doc.createElement('input');
        descI.type = 'text';
        descI.className = 'ops-input';
        descI.value = String(item.roomSummary || item.description || '');
        descI.placeholder = 'VD: Vé người lớn, Xe đón sân bay...';
        descI.addEventListener('input', () => {
          item.roomSummary = descI.value;
          item.description = descI.value;
          markDirty(item.itemId);
        });
        descF.append(descL, descI);
        nonHotelGrid.appendChild(descF);

        const sellF = doc.createElement('div');
        sellF.className = 'ops-field';
        const sellL = doc.createElement('label');
        sellL.className = 'ops-label';
        sellL.textContent = 'Giá bán dịch vụ (đ · tùy chọn)';
        const sellI = doc.createElement('input');
        sellI.type = 'text';
        sellI.inputMode = 'numeric';
        sellI.className = 'ops-input';
        sellI.setAttribute('data-field', 'sellingAmount');
        sellI.setAttribute('data-inline-field', 'sellingAmount');
        sellI.setAttribute('data-item-id', item.itemId);
        sellI.placeholder = 'Để trống nếu dùng Tổng thu chung';
        const curItemSell = parseOptionalSellingPrice(item.sellingAmount ?? item.sellAmount ?? item.unitSell ?? item.unitSelling);
        sellI.value = curItemSell !== null ? formatVndNumberDots(curItemSell) : '';
        const sellErr = doc.createElement('span');
        sellErr.className = 'ops-help';
        sellErr.style.color = '#DC2626';
        sellErr.hidden = true;
        vndControllers.push(bindVndMoneyInput(sellI, {
          allowEmpty: true,
          errorEl: sellErr,
          onValidChange: (val, meta) => {
            const isEmpty = meta?.isEmpty === true || val === null;
            item.sellingAmount = isEmpty ? null : val;
            markDirty(item.itemId);
            syncOrderReceivableFromItemsLive();
            refreshLiveNumbers();
          }
        }));
        sellF.append(sellL, sellI, sellErr);
        nonHotelGrid.appendChild(sellF);
        editorBody.appendChild(nonHotelGrid);

        if (showNet) {
          const nonHotelRow = doc.createElement('div');
          nonHotelRow.className = 'ops-nonhotel-net-row';

          const netLabel = doc.createElement('span');
          netLabel.textContent = 'Chi phí NET (đ):';
          const netInp = doc.createElement('input');
          netInp.type = 'text';
          netInp.inputMode = 'numeric';
          netInp.className = 'ops-line-num-input';
          netInp.setAttribute('data-inline-field', 'netAmount');
          netInp.setAttribute('data-item-id', item.itemId);
          netInp.placeholder = 'Để trống = thiếu; 0 = miễn phí';
          const curNorm = normalizeNetStatus(item.netAmount ?? item.unitNet, item.netStatus);
          netInp.value = curNorm.netStatus === 'missing' ? '' : formatVndNumberDots(curNorm.unitNet);
          netInp.classList.toggle('is-missing', curNorm.netStatus === 'missing');
          netInp.classList.toggle('is-warm', curNorm.netStatus === 'missing');
          const netErr = doc.createElement('span');
          netErr.className = 'ops-help';
          netErr.style.color = '#DC2626';
          netErr.hidden = true;
          const nonHotelVndCtrl = bindVndMoneyInput(netInp, {
            allowEmpty: true,
            errorEl: netErr,
            onValidChange: (val, meta) => {
              const isMiss = meta?.isEmpty === true || val === null;
              item.netAmount = isMiss ? null : val;
              item.unitNet = isMiss ? null : val;
              item.netStatus = isMiss ? 'missing' : (val === 0 ? 'zero' : 'set');
              netInp.classList.toggle('is-missing', isMiss);
              netInp.classList.toggle('is-warm', isMiss);
              markDirty(item.itemId);
              refreshLiveNumbers();
            },
            onError: () => {
              item.netAmount = null;
              item.unitNet = null;
              item.netStatus = 'missing';
              netInp.classList.add('is-missing');
              netInp.classList.add('is-warm');
              markDirty(item.itemId);
              refreshLiveNumbers();
            }
          });
          vndControllers.push(nonHotelVndCtrl);

          const netDisp = doc.createElement('strong');
          netDisp.style.color = '#111827';
          itemEditorNetRefs.set(item.itemId, netDisp);

          nonHotelRow.append(netLabel, netInp, netDisp, netErr);
          editorBody.appendChild(nonHotelRow);
        }
      }

      // Live subtotal strip (60 FPS updates on keystroke)
      const subDisplay = formatItemSubtotalDisplay(item);
      const subtotalBar = doc.createElement('div');
      subtotalBar.className = 'ops-od-v32-subtotal-bar';
      subtotalBar.setAttribute('data-item-subtotal-bar', item.itemId);
      const subFormulaEl = doc.createElement('span');
      subFormulaEl.className = 'ops-od-v32-subtotal-formula';
      subFormulaEl.setAttribute('data-item-subtotal-formula', item.itemId);
      subFormulaEl.textContent = subDisplay.formulaText;
      const subValEl = doc.createElement('strong');
      subValEl.className = 'ops-od-v32-subtotal-val';
      subValEl.setAttribute('data-item-subtotal-value', item.itemId);
      subValEl.textContent = subDisplay.totalVndText;
      itemSubtotalFormulaRefs.set(item.itemId, subFormulaEl);
      itemSubtotalValRefs.set(item.itemId, subValEl);
      subtotalBar.append(subFormulaEl, subValEl);
      editorBody.appendChild(subtotalBar);

      // Row links (+ Thêm hạng phòng | + Phụ thu) + Footer (Collapsible Email To/CC + Gửi NCC / Gửi khách)
      appendServiceFooterRow(editorBody, { includeEmailCollapse: true });
      appendCodeHandoverDetails(editorBody);
      card.appendChild(editorBody);
    }

    // 5. Private UNC section (expandable per card, shown when toggled or has files)
    if (openUncItemIds.has(item.itemId) || uncFiles.length > 0) {
      const uncBox = doc.createElement('div');
      uncBox.className = 'ops-unc-box';
      uncBox.style.margin = '0 14px 12px';
      const uncHead = doc.createElement('div');
      uncHead.className = 'ops-unc-head';
      const uncTitle = doc.createElement('strong');
      uncTitle.style.fontSize = '12.5px';
      uncTitle.textContent = `Chứng từ UNC riêng tư (${uncFiles.length}) · Ảnh/PDF tối đa 4MB`;
      uncHead.appendChild(uncTitle);

      if (!isLocked && !isPaymentAccountantActor()) {
        const fileInput = doc.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = 'application/pdf,image/png,image/jpeg,image/webp';
        fileInput.hidden = true;

        const uploadBtn = doc.createElement('button');
        uploadBtn.type = 'button';
        uploadBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
        uploadBtn.textContent = '+ Tải lên UNC';
        uploadBtn.addEventListener('click', () => fileInput.click());

        fileInput.addEventListener('change', async () => {
          const f = fileInput.files && fileInput.files[0];
          fileInput.value = '';
          if (!f) return;
          if (f.size > MAX_UNC_BYTES) {
            ctx.onToast('Tệp vượt quá giới hạn 4MB. Vui lòng nén ảnh hoặc chọn tệp nhỏ hơn.', 'error');
            return;
          }
          if (f.type && !ALLOWED_UNC_MIMES.has(f.type)) {
            ctx.onToast('Chỉ chấp nhận chứng từ định dạng PDF, PNG, JPG hoặc WebP.', 'error');
            return;
          }
          uploadBtn.disabled = true;
          uploadBtn.textContent = 'Đang tải...';
          try {
            const canUseMultipart = typeof FormData === 'function' && typeof Blob === 'function';
            const mimeLower = String(f.type || '').toLowerCase();
            const isCompressibleImage = mimeLower === 'image/jpeg' || mimeLower === 'image/png' || mimeLower === 'image/webp';
            let uploadPayload = null;

            if (canUseMultipart) {
              if (isCompressibleImage) {
                try {
                  const compressed = await compressImageFile(f, {
                    maxDim: 1800,
                    quality: 0.84,
                    maxBytes: 450 * 1024,
                    skipDataUrl: true
                  });
                  if (compressed?.blob) {
                    uploadPayload = {
                      orderCode: order.orderCode,
                      itemId: item.itemId,
                      fileName: compressed.fileName || f.name,
                      mimeType: compressed.mime || f.type || 'image/jpeg',
                      fileBlob: compressed.blob
                    };
                  }
                } catch (_) {
                  // Fall back to raw fileBlob or Base64 below
                }
              }
              if (!uploadPayload && (f instanceof Blob)) {
                uploadPayload = {
                  orderCode: order.orderCode,
                  itemId: item.itemId,
                  fileName: f.name,
                  mimeType: f.type || 'application/octet-stream',
                  fileBlob: f
                };
              }
            }

            if (!uploadPayload) {
              const dataBase64 = await fileToBase64(f);
              uploadPayload = {
                orderCode: order.orderCode,
                itemId: item.itemId,
                fileName: f.name,
                mimeType: f.type || 'application/octet-stream',
                dataBase64
              };
            }

            await ctx.client.uploadUncFile(uploadPayload);
            openUncItemIds.add(item.itemId);
            ctx.onToast(`Đã tải lên chứng từ ${uploadPayload.fileName}.`, 'success');
            await fetchDetail();
          } catch (err) {
            ctx.onToast(err?.message || 'Tải chứng từ UNC thất bại.', 'error');
            uploadBtn.disabled = false;
            uploadBtn.textContent = '+ Tải lên UNC';
          }
        });
        uncHead.append(fileInput, uploadBtn);
      }

      const uncList = doc.createElement('div');
      uncList.className = 'ops-unc-list';
      if (!uncFiles.length) {
        const empty = doc.createElement('span');
        empty.className = 'ops-help';
        empty.textContent = 'Chưa có chứng từ UNC. Lưu ý: tải lên UNC chưa tự động đánh dấu đã đối soát kế toán.';
        uncList.appendChild(empty);
      } else {
        for (const uf of uncFiles) {
          const chip = doc.createElement('div');
          chip.className = 'ops-unc-item';
          const fname = doc.createElement('span');
          fname.textContent = uf.fileName || uf.fileId || 'Chứng từ UNC';
          const viewBtn = doc.createElement('button');
          viewBtn.type = 'button';
          viewBtn.className = 'ops-unc-view-btn';
          viewBtn.textContent = 'Xem';
          viewBtn.addEventListener('click', () => openUncViewerModal(uf));
          chip.append(fname, viewBtn);
          uncList.appendChild(chip);
        }
      }

      uncBox.append(uncHead, uncList);
      card.appendChild(uncBox);
    }

    return card;
  }

  function markDirty(itemId) {
    dirtyItemIds.add(itemId);
    refreshDirtySaveBar();
  }

  function buildEditableLineRow({
    item = null,
    line,
    lineIndex = 0,
    kind,
    isHotel = false,
    showNet = true,
    hasHotelSelected = true,
    roomOptions = [],
    roomOptionsLoading = false,
    roomOptionsError = '',
    roomDatalistId = '',
    onRetryRoomOptions = null,
    onRemove,
    isLocked,
    onDirty,
    onRequestRerender
  }) {
    const isRoom = kind === 'room';
    const row = doc.createElement('div');
    row.className = isRoom ? 'ops-od-v55-room-block' : 'ops-od-v55-surcharge-block';
    row.setAttribute(isRoom ? 'data-room-line-block' : 'data-surcharge-line-block', String(lineIndex));

    // 1. Top Label + Name Input + Aligned "×" button
    const topField = doc.createElement('div');
    topField.className = `ops-od-v32-field${isRoom ? ' ops-od-v59-room-name-col' : ''}`;

    const topLbl = doc.createElement('label');
    topLbl.className = 'ops-od-v32-lbl';
    topLbl.textContent = isRoom ? 'Hạng phòng' : 'Phụ thu';
    if (isRoom) appendReqStar(doc, topLbl);

    const nameFlexRow = doc.createElement('div');
    nameFlexRow.className = 'ops-od-v55-room-name-row';

    const nameWrap = doc.createElement('div');
    nameWrap.className = 'ops-od-v55-room-name-wrap';

    const curRoomName = isRoom ? String(line.roomName || line.label || '') : String(line.label || '');
    const opts = isRoom && isHotel && Array.isArray(roomOptions) ? roomOptions : [];

    if (isRoom && isHotel && !hasHotelSelected) {
      const noHotelHint = doc.createElement('div');
      noHotelHint.className = 'ops-help';
      noHotelHint.setAttribute('data-room-picker-state', 'no_hotel');
      noHotelHint.textContent = 'Chọn khách sạn trước';
      nameWrap.appendChild(noHotelHint);
    } else if (isRoom && isHotel && roomOptionsLoading) {
      const ldHint = doc.createElement('div');
      ldHint.className = 'ops-help';
      ldHint.setAttribute('data-room-picker-state', 'loading');
      ldHint.textContent = 'Đang tải danh mục hạng phòng...';
      nameWrap.appendChild(ldHint);
    } else if (isRoom && isHotel && roomOptionsError && opts.length === 0) {
      const errRow = doc.createElement('div');
      errRow.setAttribute('data-room-picker-state', 'error');
      errRow.style.display = 'flex';
      errRow.style.alignItems = 'center';
      errRow.style.gap = '8px';
      errRow.style.flexWrap = 'wrap';
      const errTxt = doc.createElement('span');
      errTxt.className = 'ops-help';
      errTxt.style.color = '#B91C1C';
      errTxt.textContent = 'Chưa tải được hạng phòng';
      const retryBtn = doc.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'ops-room-mode-btn';
      retryBtn.setAttribute('data-action', 'retry-room-types');
      retryBtn.textContent = 'Thử lại';
      retryBtn.addEventListener('click', () => {
        if (typeof onRetryRoomOptions === 'function') onRetryRoomOptions();
      });
      errRow.append(errTxt, retryBtn);
      nameWrap.appendChild(errRow);
    } else if (isRoom && isHotel && opts.length > 0 && !line.isManualRoom) {
      const comboWrap = doc.createElement('div');
      comboWrap.className = 'ops-combo-wrap ops-od-v55-combo-wrap';
      comboWrap.setAttribute('data-room-picker-state', 'catalog');
      const searchInp = doc.createElement('input');
      searchInp.type = 'text';
      searchInp.className = 'ops-od-v32-input ops-od-v55-combo-input';
      searchInp.setAttribute('data-field', 'roomTypeSelect');
      searchInp.autocomplete = 'off';
      searchInp.disabled = isLocked;
      searchInp.placeholder = 'Chọn hoặc gõ lọc hạng phòng...';
      searchInp.value = curRoomName;

      const dd = doc.createElement('div');
      dd.className = 'ops-combo-dropdown';
      dd.hidden = true;

      const renderRoomDd = (qStr) => {
        dd.innerHTML = '';
        const qFold = foldVi(qStr);
        const filtered = qFold ? opts.filter((o) => foldVi(o).includes(qFold)) : opts;
        for (const optName of filtered.slice(0, 40)) {
          const b = doc.createElement('button');
          b.type = 'button';
          b.className = 'ops-combo-item';
          b.textContent = optName;
          b.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
            line.isManualRoom = false;
            line.roomName = optName;
            line.label = optName;
            searchInp.value = optName;
            dd.hidden = true;
            onDirty();
            refreshLiveNumbers();
          });
          dd.appendChild(b);
        }
        const manBtn = doc.createElement('button');
        manBtn.type = 'button';
        manBtn.className = 'ops-combo-create-btn';
        manBtn.textContent = 'Nhập tay hạng phòng khác';
        manBtn.addEventListener('mousedown', (ev) => {
          ev.preventDefault();
          line.isManualRoom = true;
          dd.hidden = true;
          onDirty();
          if (typeof onRequestRerender === 'function') onRequestRerender();
        });
        dd.appendChild(manBtn);
        dd.hidden = false;
      };

      searchInp.addEventListener('focus', () => {
        if (!isLocked) renderRoomDd('');
      });
      searchInp.addEventListener('click', () => {
        if (!isLocked) renderRoomDd('');
      });
      searchInp.addEventListener('input', () => {
        line.roomName = searchInp.value;
        line.label = searchInp.value;
        renderRoomDd(searchInp.value);
        onDirty();
        refreshLiveNumbers();
      });
      searchInp.addEventListener('blur', () => {
        setTimeout(() => { dd.hidden = true; }, 140);
      });

      comboWrap.append(searchInp, dd);
      nameWrap.appendChild(comboWrap);
    } else {
      const nameRow = doc.createElement('div');
      nameRow.className = 'ops-od-v55-manual-name-row';
      if (isRoom && isHotel) nameRow.setAttribute('data-room-picker-state', 'manual');

      const nameInp = doc.createElement('input');
      nameInp.type = 'text';
      nameInp.className = 'ops-od-v32-input';
      nameInp.disabled = isLocked;
      if (isRoom) nameInp.setAttribute('data-field', 'roomName');
      else nameInp.setAttribute('data-field', 'surchargeLabel');
      if (isRoom && roomDatalistId) {
        nameInp.setAttribute('list', roomDatalistId);
      }
      nameInp.placeholder = isRoom ? 'Nhập tên hạng phòng...' : 'Tên phụ thu...';
      nameInp.value = curRoomName;
      nameInp.addEventListener('input', () => {
        if (isRoom) {
          line.roomName = nameInp.value;
          line.label = nameInp.value;
        } else {
          line.label = nameInp.value;
        }
        onDirty();
        refreshLiveNumbers();
      });
      nameRow.appendChild(nameInp);

      if (isRoom && isHotel && opts.length > 0 && line.isManualRoom && !isLocked) {
        const backBtn = doc.createElement('button');
        backBtn.type = 'button';
        backBtn.className = 'ops-room-mode-btn';
        backBtn.textContent = 'Chọn theo KS';
        backBtn.addEventListener('click', () => {
          line.isManualRoom = false;
          onDirty();
          if (typeof onRequestRerender === 'function') onRequestRerender();
        });
        nameRow.appendChild(backBtn);
      }
      nameWrap.appendChild(nameRow);
    }

    nameFlexRow.appendChild(nameWrap);

    let roomDelBtn = null;
    if (!isLocked) {
      const delBtn = doc.createElement('button');
      delBtn.type = 'button';
      delBtn.className = `ops-line-del-btn ops-od-v55-line-rm-btn${isRoom ? ' ops-od-v59-room-rm-col' : ''}`;
      delBtn.title = isRoom ? 'Xóa hạng phòng này' : 'Xóa phụ thu này';
      delBtn.setAttribute('aria-label', isRoom ? 'Xóa hạng phòng' : 'Xóa phụ thu');
      delBtn.textContent = '\u00d7';
      delBtn.addEventListener('click', onRemove);
      if (isRoom) {
        roomDelBtn = delBtn;
      } else {
        nameFlexRow.appendChild(delBtn);
      }
    }

    topField.append(topLbl, nameFlexRow);
    if (!isRoom) {
      row.appendChild(topField);
    }

    // 2. Shared helpers for Selling Price & NET Price inputs (60 FPS live sync)
    const buildSellField = (labelText) => {
      const cell = doc.createElement('div');
      cell.className = 'ops-od-v32-field';
      const lbl = doc.createElement('label');
      lbl.className = 'ops-od-v32-lbl';
      lbl.textContent = labelText;
      const sellInp = doc.createElement('input');
      sellInp.type = 'text';
      sellInp.inputMode = 'numeric';
      sellInp.className = 'ops-od-v32-input';
      sellInp.setAttribute('data-field', 'unitSell');
      sellInp.setAttribute('data-inline-field', isRoom ? 'unitSell' : 'surchargeUnitSell');
      if (item?.itemId) sellInp.setAttribute('data-item-id', item.itemId);
      sellInp.setAttribute('data-line-index', String(lineIndex));
      sellInp.placeholder = 'Nhập giá bán';
      sellInp.disabled = isLocked;
      let initSell = parseOptionalSellingPrice(line.unitSell ?? line.unitSelling ?? line.sellingPrice);
      if (initSell === null && isRoom && item && Array.isArray(item.roomLines) && item.roomLines.length === 1 && (!Array.isArray(item.surcharges) || item.surcharges.length === 0)) {
        const itemSellFallback = parseOptionalSellingPrice(item.sellingAmount ?? item.sellAmount);
        const rQtyInit = Math.max(1, Number(line.qty ?? 1) || 1);
        const rNightsInit = Math.max(1, Number(line.nights ?? item.nights ?? 1) || 1);
        if (itemSellFallback !== null && itemSellFallback > 0) {
          initSell = Math.round(itemSellFallback / Math.max(1, rQtyInit * rNightsInit));
        }
      }
      sellInp.value = initSell !== null ? formatVndNumberDots(initSell) : '';
      const sellErr = doc.createElement('span');
      sellErr.className = 'ops-help';
      sellErr.style.color = '#DC2626';
      sellErr.hidden = true;
      vndControllers.push(bindVndMoneyInput(sellInp, {
        allowEmpty: true,
        errorEl: sellErr,
        onValidChange: (val, meta) => {
          const isEmpty = meta?.isEmpty === true || val === null;
          line.unitSell = isEmpty ? null : val;
          line.unitSelling = isEmpty ? null : val;
          const rQtyNow = Math.max(0, Number(line.qty ?? 1) || 0);
          const rNightsNow = isRoom && isHotel
            ? Math.max(1, Number(line.nights) || Number(item?.nights) || diffCalendarNights(item?.checkIn, item?.checkOut) || 1)
            : Math.max(1, Number(line.nights ?? 1) || 1);
          line.sellTotal = isEmpty ? null : Math.round(val * rQtyNow * rNightsNow);
          if (item) {
            const itemSellCalc = computeItemSellingTotal(item);
            if (itemSellCalc.hasSellingData) item.sellingAmount = itemSellCalc.sellingTotal;
          }
          onDirty();
          syncOrderReceivableFromItemsLive();
          refreshLiveNumbers();
        }
      }));
      cell.append(lbl, sellInp, sellErr);
      return cell;
    };

    const buildNetField = (labelText) => {
      if (!showNet) return null;
      const cell = doc.createElement('div');
      cell.className = 'ops-od-v32-field';
      const lbl = doc.createElement('label');
      lbl.className = 'ops-od-v32-lbl';
      lbl.textContent = labelText;
      const netInp = doc.createElement('input');
      netInp.type = 'text';
      netInp.inputMode = 'numeric';
      netInp.className = 'ops-od-v32-input ops-line-num-input';
      netInp.setAttribute('data-field', 'unitNet');
      netInp.setAttribute('data-inline-field', isRoom ? 'unitNet' : 'surchargeUnitNet');
      if (item?.itemId) netInp.setAttribute('data-item-id', item.itemId);
      netInp.setAttribute('data-line-index', String(lineIndex));
      netInp.placeholder = 'Nhập NET';
      netInp.disabled = isLocked;
      const initNorm = normalizeNetStatus(line.unitNet, line.netStatus);
      netInp.value = initNorm.netStatus === 'missing' ? '' : formatVndNumberDots(initNorm.unitNet);
      netInp.classList.toggle('is-missing', initNorm.netStatus === 'missing');
      netInp.classList.toggle('is-warm', initNorm.netStatus === 'missing');
      const netErr = doc.createElement('span');
      netErr.className = 'ops-help';
      netErr.style.color = '#DC2626';
      netErr.hidden = true;
      vndControllers.push(bindVndMoneyInput(netInp, {
        allowEmpty: true,
        errorEl: netErr,
        onValidChange: (val, meta) => {
          const isMiss = meta?.isEmpty === true || val === null;
          line.unitNet = isMiss ? null : val;
          line.netStatus = isMiss ? 'missing' : (val === 0 ? 'zero' : 'set');
          netInp.classList.toggle('is-missing', isMiss);
          netInp.classList.toggle('is-warm', isMiss);
          onDirty();
          refreshLiveNumbers();
        },
        onError: () => {
          line.unitNet = null;
          line.netStatus = 'missing';
          netInp.classList.add('is-missing');
          netInp.classList.add('is-warm');
          onDirty();
          refreshLiveNumbers();
        }
      }));
      cell.append(lbl, netInp, netErr);
      return cell;
    };

    if (isRoom) {
      // Ensure normalized bedConfigs synced with line.qty for hotel rooms (ZERO duplicate SL table when single config!)
      if (isHotel) {
        if (!Array.isArray(line.bedConfigs) || !line.bedConfigs.length) {
          line.bedConfigs = normalizeBedConfigsForRoomLine(line).map((c) => ({ ...c, qtyRaw: String(c.qty) }));
        }
        syncDetailLineBedFields(line);
      }

      const roomGrid = doc.createElement('div');
      roomGrid.className = `ops-od-v55-room-grid${showNet ? '' : ' is-no-net'}${isHotel ? '' : ' is-non-hotel'}`;

      const paramsGroup = doc.createElement('div');
      paramsGroup.className = 'ops-od-v55-room-params';

      // Col 1: Số phòng (STRICTLY ONE quantity input — ZERO duplicate SL!)
      const qtyCell = doc.createElement('div');
      qtyCell.className = 'ops-od-v32-field';
      const qtyLbl = doc.createElement('label');
      qtyLbl.className = 'ops-od-v32-lbl';
      qtyLbl.textContent = 'Số phòng';
      appendReqStar(doc, qtyLbl);
      const qtyInp = doc.createElement('input');
      qtyInp.type = 'number';
      qtyInp.min = '1';
      qtyInp.max = '999';
      qtyInp.step = '1';
      qtyInp.className = 'ops-od-v32-input';
      qtyInp.setAttribute('data-field', 'lineQty');
      qtyInp.disabled = isLocked;
      qtyInp.value = line.qtyRaw !== undefined ? String(line.qtyRaw) : String(Math.max(0, Number(line.qty ?? 1) || 0));
      const qtyErr = doc.createElement('span');
      qtyErr.className = 'ops-help';
      qtyErr.setAttribute('data-room-qty-error', 'true');
      qtyErr.setAttribute('role', 'alert');
      qtyErr.style.color = '#DC2626';
      qtyErr.style.fontWeight = '600';
      qtyErr.hidden = !line.qtyInvalid;
      qtyErr.textContent = line.qtyInvalid ? (line.qtyError || 'Số phòng phải lớn hơn 0.') : '';
      qtyCell.append(qtyLbl, qtyInp, qtyErr);
      paramsGroup.appendChild(qtyCell);

      let bedSel = null;
      let ebSel = null;
      let syncSplitBedUi = () => {};

      if (isHotel) {
        // Col 1b: Số đêm (per-room-line editable nights; defaults to service nights)
        const lineNightsCell = doc.createElement('div');
        lineNightsCell.className = 'ops-od-v32-field';
        const lineNightsLbl = doc.createElement('label');
        lineNightsLbl.className = 'ops-od-v32-lbl';
        lineNightsLbl.textContent = 'Số đêm';
        appendReqStar(doc, lineNightsLbl);
        const lineNightsInp = doc.createElement('input');
        lineNightsInp.type = 'number';
        lineNightsInp.min = '1';
        lineNightsInp.max = '365';
        lineNightsInp.step = '1';
        lineNightsInp.className = 'ops-od-v32-input ops-room-nights-input';
        lineNightsInp.setAttribute('data-field', 'lineNights');
        lineNightsInp.setAttribute('data-room-line-nights', 'true');
        if (item?.itemId) lineNightsInp.setAttribute('data-item-id', item.itemId);
        lineNightsInp.setAttribute('data-line-index', String(lineIndex));
        lineNightsInp.disabled = isLocked;
        const defaultLineNights = Math.max(
          1,
          Number(line.nights) || Number(item?.nights) || diffCalendarNights(item?.checkIn, item?.checkOut) || 1
        );
        line.nights = defaultLineNights;
        lineNightsInp.value = String(defaultLineNights);
        const onLineNightsChange = () => {
          const parsedNights = Math.floor(Number(lineNightsInp.value));
          const safeNights = Number.isFinite(parsedNights) && parsedNights >= 1 ? Math.min(365, parsedNights) : 1;
          line.nights = safeNights;
          line.nightsDirty = true;
          const uSellNow = parseOptionalSellingPrice(line.unitSell ?? line.unitSelling ?? line.sellingPrice);
          const qNow = Math.max(0, Number(line.qty ?? 1) || 0);
          if (uSellNow !== null) {
            line.sellTotal = Math.round(uSellNow * qNow * safeNights);
          }
          if (item) {
            const itemSellCalc = computeItemSellingTotal(item);
            if (itemSellCalc.hasSellingData) item.sellingAmount = itemSellCalc.sellingTotal;
          }
          onDirty();
          syncOrderReceivableFromItemsLive();
          refreshLiveNumbers();
        };
        lineNightsInp.addEventListener('input', onLineNightsChange);
        lineNightsInp.addEventListener('change', onLineNightsChange);
        lineNightsCell.append(lineNightsLbl, lineNightsInp);
        paramsGroup.appendChild(lineNightsCell);

        // Col 2: Loại giường
        const bedCell = doc.createElement('div');
        bedCell.className = 'ops-od-v32-field';
        const bedLbl = doc.createElement('label');
        bedLbl.className = 'ops-od-v32-lbl';
        bedLbl.textContent = 'Loại giường';
        bedSel = doc.createElement('select');
        bedSel.className = 'ops-od-v32-input ops-od-v55-select';
        bedSel.setAttribute('data-field', 'bedType');
        bedSel.setAttribute('data-bed-field', 'bedType');
        bedSel.disabled = isLocked;
        for (const optDef of BED_TYPE_OPTIONS) {
          const o = doc.createElement('option');
          o.value = optDef.value;
          o.textContent = optDef.label;
          bedSel.appendChild(o);
        }
        bedSel.value = normalizeDetailBedType(line.bedConfigs?.[0]?.bedType || line.bedType || 'Double');
        bedSel.addEventListener('change', () => {
          const nextBed = normalizeDetailBedType(bedSel.value);
          if (!Array.isArray(line.bedConfigs) || !line.bedConfigs.length) {
            line.bedConfigs = [{ qty: Math.max(1, Number(line.qty) || 1), bedType: nextBed, extraBed: Boolean(line.hasExtraBed) }];
          } else {
            line.bedConfigs[0].bedType = nextBed;
          }
          syncDetailLineBedFields(line);
          syncSplitBedUi();
          onDirty();
        });
        bedCell.append(bedLbl, bedSel);
        paramsGroup.appendChild(bedCell);

        // Col 3: Giường phụ
        const ebCell = doc.createElement('div');
        ebCell.className = 'ops-od-v32-field';
        const ebLbl = doc.createElement('label');
        ebLbl.className = 'ops-od-v32-lbl';
        ebLbl.textContent = 'Giường phụ';
        ebSel = doc.createElement('select');
        ebSel.className = 'ops-od-v32-input ops-od-v55-select';
        ebSel.setAttribute('data-field', 'hasExtraBed');
        ebSel.setAttribute('data-bed-field', 'extraBed');
        ebSel.disabled = isLocked;
        ebSel.innerHTML = '<option value="no">Không thêm</option><option value="yes">Có</option>';
        ebSel.value = (line.bedConfigs?.[0]?.extraBed === true || line.hasExtraBed === true) ? 'yes' : 'no';
        ebSel.addEventListener('change', () => {
          const nextEb = ebSel.value === 'yes';
          if (!Array.isArray(line.bedConfigs) || !line.bedConfigs.length) {
            line.bedConfigs = [{ qty: Math.max(1, Number(line.qty) || 1), bedType: normalizeDetailBedType(line.bedType || 'Double'), extraBed: nextEb }];
          } else {
            line.bedConfigs[0].extraBed = nextEb;
          }
          syncDetailLineBedFields(line);
          syncSplitBedUi();
          onDirty();
        });
        ebCell.append(ebLbl, ebSel);
        paramsGroup.appendChild(ebCell);
      }

      const pricesGroup = doc.createElement('div');
      pricesGroup.className = `ops-od-v55-room-prices${showNet ? '' : ' is-no-net'}`;
      pricesGroup.appendChild(buildSellField(isHotel ? 'Giá bán / đêm' : 'Giá bán'));
      const netFieldEl = buildNetField(isHotel ? 'NET / đêm' : 'NET');
      if (netFieldEl) pricesGroup.appendChild(netFieldEl);

      roomGrid.append(paramsGroup, pricesGroup);

      const roomLineRow = doc.createElement('div');
      roomLineRow.className = `ops-od-v59-room-line-row${showNet ? '' : ' is-no-net'}${isHotel ? '' : ' is-non-hotel'}${roomDelBtn ? '' : ' is-locked-row'}`;
      roomLineRow.setAttribute('data-room-line-row', String(lineIndex));
      roomLineRow.append(topField, roomGrid);
      if (roomDelBtn) roomLineRow.appendChild(roomDelBtn);
      row.appendChild(roomLineRow);

      // Optional multi-bed split controls ONLY when isHotel AND (qty >= 2 OR existing bedConfigs.length > 1)
      if (isHotel) {
        const splitHost = doc.createElement('div');
        splitHost.className = 'ops-od-v55-bed-split-host';

        const splitRowsWrap = doc.createElement('div');
        splitRowsWrap.className = 'ops-od-v55-bed-split-table';
        splitRowsWrap.setAttribute('data-bed-config-table', 'true');

        const splitErrEl = doc.createElement('span');
        splitErrEl.className = 'ops-help';
        splitErrEl.setAttribute('data-bed-configs-error', 'true');
        splitErrEl.setAttribute('role', 'alert');
        splitErrEl.style.color = '#DC2626';
        splitErrEl.style.fontWeight = '600';
        splitErrEl.hidden = true;

        const addBedBtn = doc.createElement('button');
        addBedBtn.type = 'button';
        addBedBtn.className = 'ops-room-mode-btn ops-od-v55-split-bed-btn';
        addBedBtn.setAttribute('data-action', 'add-bed-row');
        addBedBtn.disabled = isLocked;
        addBedBtn.textContent = '+ Chia loại giường';

        const syncSplitFeedback = () => {
          if (line.qtyInvalid === true) {
            splitErrEl.hidden = true;
            addBedBtn.hidden = true;
            addBedBtn.disabled = true;
            return;
          }
          const sumCheck = validateBedConfigsSum(line);
          splitErrEl.hidden = sumCheck.ok;
          splitErrEl.textContent = sumCheck.ok ? '' : sumCheck.error;
          const canSplit = !isLocked && sumCheck.ok && canAddBedConfigRow(line);
          addBedBtn.hidden = !canSplit;
          addBedBtn.disabled = !canSplit;
        };

        syncSplitBedUi = () => {
          syncDetailLineBedFields(line);
          const configs = Array.isArray(line.bedConfigs) ? line.bedConfigs : [];
          if (bedSel && configs[0]) bedSel.value = normalizeDetailBedType(configs[0].bedType || 'Double');
          if (ebSel && configs[0]) ebSel.value = configs[0].extraBed ? 'yes' : 'no';

          splitRowsWrap.innerHTML = '';
          const showMultiTable = configs.length > 1;
          splitRowsWrap.hidden = !showMultiTable;
          if (showMultiTable) {
            const headRow = doc.createElement('div');
            headRow.className = 'ops-od-v55-bed-split-head';
            for (const hTxt of ['Số phòng', 'Loại giường', 'Giường phụ', '']) {
              const sp = doc.createElement('span');
              sp.textContent = hTxt;
              headRow.appendChild(sp);
            }
            splitRowsWrap.appendChild(headRow);

            configs.forEach((cfg, cIdx) => {
              const rEl = doc.createElement('div');
              rEl.className = 'ops-od-v55-bed-split-row';
              rEl.setAttribute('data-bed-config-row', String(cIdx));

              const subQty = doc.createElement('input');
              subQty.type = 'number';
              subQty.min = '1';
              subQty.max = '99';
              subQty.step = '1';
              subQty.className = 'ops-od-v32-input';
              subQty.setAttribute('data-bed-field', 'qty');
              subQty.disabled = isLocked;
              subQty.value = cfg.qtyRaw !== undefined ? String(cfg.qtyRaw) : String(cfg.qty);
              const onSubQty = () => {
                cfg.qtyRaw = subQty.value;
                const parsedSub = parseStrictDetailRoomQty(subQty.value);
                cfg.qty = parsedSub.ok ? parsedSub.value : 0;
                syncDetailLineBedFields(line);
                syncSplitFeedback();
                onDirty();
              };
              subQty.addEventListener('input', onSubQty);
              subQty.addEventListener('change', onSubQty);

              const subBed = doc.createElement('select');
              subBed.className = 'ops-od-v32-input ops-od-v55-select';
              subBed.setAttribute('data-bed-field', 'bedType');
              subBed.disabled = isLocked;
              for (const optDef of BED_TYPE_OPTIONS) {
                const o = doc.createElement('option');
                o.value = optDef.value;
                o.textContent = optDef.label;
                subBed.appendChild(o);
              }
              subBed.value = normalizeDetailBedType(cfg.bedType || 'Double');
              subBed.addEventListener('change', () => {
                cfg.bedType = normalizeDetailBedType(subBed.value);
                syncDetailLineBedFields(line);
                if (cIdx === 0 && bedSel) bedSel.value = cfg.bedType;
                onDirty();
              });

              const subEb = doc.createElement('select');
              subEb.className = 'ops-od-v32-input ops-od-v55-select';
              subEb.setAttribute('data-bed-field', 'extraBed');
              subEb.disabled = isLocked;
              subEb.innerHTML = '<option value="no">Không thêm</option><option value="yes">Có</option>';
              subEb.value = cfg.extraBed ? 'yes' : 'no';
              subEb.addEventListener('change', () => {
                cfg.extraBed = subEb.value === 'yes';
                syncDetailLineBedFields(line);
                if (cIdx === 0 && ebSel) ebSel.value = cfg.extraBed ? 'yes' : 'no';
                onDirty();
              });

              const rmSub = doc.createElement('button');
              rmSub.type = 'button';
              rmSub.className = 'ops-od-v55-line-rm-btn';
              rmSub.setAttribute('data-bed-action', 'remove-bed-config');
              rmSub.setAttribute('aria-label', `Xóa dòng loại giường ${cIdx + 1}`);
              rmSub.textContent = '\u00d7';
              rmSub.hidden = isLocked || configs.length <= 1;
              rmSub.addEventListener('click', () => {
                const nextLine = removeBedConfigRowFromLine(line, cIdx);
                line.bedConfigs = nextLine.bedConfigs.map((c) => ({ ...c, qtyRaw: String(c.qty) }));
                syncSplitBedUi();
                onDirty();
              });

              rEl.append(subQty, subBed, subEb, rmSub);
              splitRowsWrap.appendChild(rEl);
            });
          }
          syncSplitFeedback();
          splitHost.hidden = !showMultiTable && addBedBtn.hidden && splitErrEl.hidden;
        };

        addBedBtn.addEventListener('click', () => {
          if (isLocked || line.qtyInvalid === true || !validateBedConfigsSum(line).ok || !canAddBedConfigRow(line)) return;
          const nextLine = addBedConfigRowToLine(line);
          if (!Array.isArray(nextLine.bedConfigs) || nextLine.bedConfigs.length <= line.bedConfigs.length) return;
          line.bedConfigs = nextLine.bedConfigs.map((c) => ({ ...c, qtyRaw: String(c.qty) }));
          syncSplitBedUi();
          onDirty();
        });

        splitHost.append(splitRowsWrap, splitErrEl, addBedBtn);
        syncSplitBedUi();
        row.appendChild(splitHost);
      }

      const onLineQtyInput = () => {
        const parsed = parseStrictDetailRoomQty(qtyInp.value);
        line.qtyRaw = qtyInp.value;
        line.qty = parsed.value;
        line.qtyInvalid = !parsed.ok;
        line.qtyError = parsed.error;
        qtyErr.hidden = parsed.ok;
        qtyErr.textContent = parsed.error;
        if (!parsed.ok) {
          qtyInp.setAttribute('aria-invalid', 'true');
          qtyInp.style.borderColor = '#DC2626';
        } else {
          qtyInp.removeAttribute('aria-invalid');
          qtyInp.style.borderColor = '';
          if (isHotel) {
            const rec = reconcileBedConfigsToTotalRooms(line, parsed.value);
            line.bedConfigs = rec.line.bedConfigs.map((c) => ({ ...c, qtyRaw: String(c.qty) }));
            syncDetailLineBedFields(line);
          }
        }
        if (isHotel) syncSplitBedUi();
        onDirty();
        syncOrderReceivableFromItemsLive();
        refreshLiveNumbers();
      };
      qtyInp.addEventListener('input', onLineQtyInput);
      qtyInp.addEventListener('change', onLineQtyInput);

      return row;
    }

    // 3. Surcharge Line: compact 3-col (Số lượng | Giá bán | NET), ZERO redundant Số đêm!
    const scGrid = doc.createElement('div');
    scGrid.className = `ops-od-v55-surcharge-grid${showNet ? '' : ' is-no-net'}`;

    const scQtyCell = doc.createElement('div');
    scQtyCell.className = 'ops-od-v32-field';
    const scQtyLbl = doc.createElement('label');
    scQtyLbl.className = 'ops-od-v32-lbl';
    scQtyLbl.textContent = 'Số lượng';
    const scQtyInp = doc.createElement('input');
    scQtyInp.type = 'number';
    scQtyInp.min = '0';
    scQtyInp.max = '999';
    scQtyInp.step = '1';
    scQtyInp.className = 'ops-od-v32-input';
    scQtyInp.setAttribute('data-field', 'lineQty');
    scQtyInp.disabled = isLocked;
    scQtyInp.value = String(Math.max(0, Number(line.qty ?? 1) || 0));
    scQtyInp.addEventListener('input', () => {
      line.qty = Math.max(0, Number(scQtyInp.value) || 0);
      onDirty();
      syncOrderReceivableFromItemsLive();
      refreshLiveNumbers();
    });
    scQtyCell.append(scQtyLbl, scQtyInp);
    scGrid.appendChild(scQtyCell);

    scGrid.appendChild(buildSellField('Giá bán'));
    const scNetEl = buildNetField('NET');
    if (scNetEl) scGrid.appendChild(scNetEl);

    row.appendChild(scGrid);
    return row;
  }

  async function openUncViewerModal(uf) {
    showModal((modal, close) => {
      const head = doc.createElement('div');
      head.className = 'ops-modal-head';
      const title = doc.createElement('h3');
      title.className = 'ops-modal-title';
      title.textContent = uf.fileName || 'Xem chứng từ UNC riêng tư';
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-modal-close';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', close);
      head.append(title, closeBtn);

      const body = doc.createElement('div');
      body.className = 'ops-loading-box';
      body.textContent = 'Đang tải chứng từ từ kho nội bộ bảo mật...';
      modal.append(head, body);

      ctx.client.fetchUncBlobUrl({ orderCode: order.orderCode, fileId: uf.fileId || uf.id })
        .then((blobUrl) => {
          if (!activeModalEl) {
            try { URL.revokeObjectURL(blobUrl); } catch {}
            return;
          }
          activeObjectUrls.push(blobUrl);
          body.className = '';
          body.innerHTML = '';
          const mime = String(uf.mimeType || '').toLowerCase();
          if (mime.includes('pdf') || String(uf.fileName || '').toLowerCase().endsWith('.pdf')) {
            const iframe = doc.createElement('iframe');
            iframe.className = 'ops-unc-preview-frame';
            iframe.src = blobUrl;
            iframe.title = uf.fileName || 'UNC PDF';
            body.appendChild(iframe);
          } else {
            const img = doc.createElement('img');
            img.className = 'ops-unc-preview-media';
            img.src = blobUrl;
            img.alt = uf.fileName || 'Chứng từ UNC';
            body.appendChild(img);
          }
        })
        .catch((err) => {
          body.className = 'ops-alert ops-alert-red';
          body.textContent = `Không thể mở chứng từ: ${err?.message || 'Lỗi phân quyền hoặc kết nối'}`;
        });
    });
  }

  async function handleLockOrderDirect() {
    if (!order || lockActionBusy || !canToggleOrderLock()) return;
    lockActionBusy = true;
    try {
      await callLockOrderApi(order.orderCode, '');
      if (destroyed) return;
      order.isLocked = true;
      ctx.onToast(`Đã khóa đơn ${order.orderCode} (độc lập với trạng thái hoa hồng).`, 'success');
      renderAll();
    } catch (err) {
      if (!destroyed) {
        if (isRbacPermissionsUpdatedError(err)) showRbacPermissionsUpdatedBanner(err, null);
        else ctx.onToast(err?.message || 'Không thể khóa đơn.', 'error');
      }
    } finally {
      lockActionBusy = false;
      if (!destroyed) renderAll();
    }
  }

  function openUnlockOrderModal() {
    if (!order || !canToggleOrderLock()) return;
    showModal((modal, close) => {
      modal.setAttribute('data-modal', 'unlock-order');
      const head = doc.createElement('div');
      head.className = 'ops-modal-head';
      const title = doc.createElement('h3');
      title.className = 'ops-modal-title';
      title.textContent = `Mở khóa đơn · ${order.orderCode}`;
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-modal-close';
      closeBtn.textContent = '\u00d7';
      closeBtn.addEventListener('click', close);
      head.append(title, closeBtn);

      const note = doc.createElement('div');
      note.className = 'ops-alert ops-alert-amber';
      note.style.marginBottom = '0';
      note.textContent = 'Mở khóa đơn chỉ mở quyền chỉnh sửa đơn (không làm thay đổi trạng thái duyệt hoa hồng) và ghi vết vào nhật ký kiểm toán.';

      const reasonField = doc.createElement('div');
      reasonField.className = 'ops-field';
      const lbl = doc.createElement('label');
      lbl.className = 'ops-label';
      lbl.textContent = 'Lý do mở khóa đơn (tối thiểu 5 ký tự) *';
      const ta = doc.createElement('textarea');
      ta.className = 'ops-textarea';
      ta.setAttribute('data-field', 'unlockReason');
      ta.placeholder = 'VD: Cập nhật bổ sung phụ thu từ khách sạn...';
      reasonField.append(lbl, ta);

      const btns = doc.createElement('div');
      btns.className = 'ops-action-row';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-btn ops-btn-outline';
      cancelBtn.textContent = 'Đóng';
      cancelBtn.addEventListener('click', close);

      const okBtn = doc.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'ops-btn ops-btn-primary';
      okBtn.setAttribute('data-action', 'submit-unlock-order');
      okBtn.textContent = 'Xác nhận mở khóa đơn';
      okBtn.addEventListener('click', async () => {
        const reason = ta.value.trim();
        if (reason.length < 5) {
          ctx.onToast('Vui lòng nhập lý do mở khóa tối thiểu 5 ký tự.', 'warn');
          ta.focus();
          return;
        }
        okBtn.disabled = true;
        try {
          await callUnlockOrderApi(order.orderCode, reason);
          order.isLocked = false;
          close();
          ctx.onToast(`Đã mở khóa đơn ${order.orderCode}.`, 'success');
          renderAll();
        } catch (err) {
          if (isRbacPermissionsUpdatedError(err)) showRbacPermissionsUpdatedBanner(err, modal);
          else ctx.onToast(err?.message || 'Không thể mở khóa đơn.', 'error');
          okBtn.disabled = false;
        }
      });
      btns.append(cancelBtn, okBtn);
      modal.append(head, note, reasonField, btns);
    });
  }

  function openOrderCtvLoyaltyModal(mode) {
    if (!order || !canLockCtvOrderLoyalty()) return;
    const isUnlock = mode === 'unlock';
    const isRevoke = mode === 'revoke';
    const modalKey = isRevoke ? 'revoke-ctv-loyalty' : (isUnlock ? 'unlock-ctv-loyalty' : 'lock-ctv-loyalty');
    const titleText = isRevoke
      ? `Thu hồi điểm CTV đã cộng · ${order.orderCode}`
      : (isUnlock ? `Mở khóa tích điểm CTV · ${order.orderCode}` : `Khóa tích điểm CTV · ${order.orderCode}`);
    const noteText = isRevoke
      ? 'Cảnh báo: Thao tác ghi bút toán thu hồi bổ sung (không xóa lịch sử điểm) và không tạo số dư âm cho CTV (nếu CTV đã đổi điểm sẽ tự chuyển Founder xử lý chênh lệch). Không làm thay đổi tiền đơn hàng hay phiếu thu/chi.'
      : (isUnlock
        ? 'Mở khóa cho phép đơn này được xét tích điểm CTV trở lại theo đúng quy chế hiện hành và ghi vết vào nhật ký kiểm toán.'
        : 'Khóa tích điểm CTV chặn hệ thống cộng điểm CTV cho đơn này (không làm thay đổi tổng thu, NET hay trạng thái khóa đơn) và ghi vết vào nhật ký kiểm toán.');
    const btnLabel = isRevoke
      ? 'Xác nhận thu hồi điểm CTV'
      : (isUnlock ? 'Xác nhận mở khóa tích điểm CTV' : 'Xác nhận khóa tích điểm CTV');

    showModal((modal, close) => {
      modal.setAttribute('data-modal', modalKey);
      const head = doc.createElement('div');
      head.className = 'ops-modal-head';
      const title = doc.createElement('h3');
      title.className = 'ops-modal-title';
      title.textContent = titleText;
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-modal-close';
      closeBtn.textContent = '\u00d7';
      closeBtn.addEventListener('click', close);
      head.append(title, closeBtn);

      const note = doc.createElement('div');
      note.className = 'ops-alert ops-alert-amber';
      note.style.marginBottom = '0';
      note.textContent = noteText;

      const reasonField = doc.createElement('div');
      reasonField.className = 'ops-field';
      const lbl = doc.createElement('label');
      lbl.className = 'ops-label';
      lbl.textContent = 'Lý do thực hiện (bắt buộc, tối thiểu 3 ký tự) *';
      const ta = doc.createElement('textarea');
      ta.className = 'ops-textarea';
      ta.setAttribute('data-field', 'ctvLoyaltyReason');
      ta.placeholder = isRevoke
        ? 'VD: Đơn vi phạm quy chế tích điểm hoặc cộng nhầm tài khoản CTV...'
        : (isUnlock ? 'VD: Đã xác minh lại đơn hợp lệ tích điểm CTV...' : 'VD: Đơn giá đặc biệt không áp dụng tích điểm CTV...');
      reasonField.append(lbl, ta);

      const btns = doc.createElement('div');
      btns.className = 'ops-action-row';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-btn ops-btn-outline';
      cancelBtn.textContent = 'Đóng';
      cancelBtn.addEventListener('click', close);

      const okBtn = doc.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'ops-btn ops-btn-primary';
      okBtn.setAttribute('data-action', `submit-${modalKey}`);
      okBtn.textContent = btnLabel;
      okBtn.addEventListener('click', async () => {
        const reason = ta.value.trim();
        if (reason.length < 3) {
          ctx.onToast('Vui lòng nhập lý do tối thiểu 3 ký tự.', 'warn');
          ta.focus();
          return;
        }
        okBtn.disabled = true;
        try {
          let res = null;
          if (isRevoke) {
            if (typeof ctx.client?.revokeOrderCtvLoyalty === 'function') {
              res = await ctx.client.revokeOrderCtvLoyalty(order.orderCode, reason);
            } else if (typeof ctx.client?._request === 'function') {
              res = await ctx.client._request('/api/ops-orders', {
                method: 'POST',
                body: { action: 'revoke_order_ctv_loyalty', orderCode: order.orderCode, reason }
              });
            } else {
              throw new Error('Chưa kết nối API thu hồi điểm CTV.');
            }
            order.loyaltySyncState = res?.loyaltySyncState || 'REVOKED';
            order.ctvLoyaltyRevoked = true;
            order.loyaltyRevoked = true;
            order.ctvLoyaltyRevokeReason = reason;
            order.loyaltyRevokeReason = reason;
            close();
            ctx.onToast(`Đã thu hồi điểm CTV cho đơn ${order.orderCode}.`, 'success');
          } else if (isUnlock) {
            if (typeof ctx.client?.unlockOrderCtvLoyalty === 'function') {
              res = await ctx.client.unlockOrderCtvLoyalty(order.orderCode, reason);
            } else if (typeof ctx.client?._request === 'function') {
              res = await ctx.client._request('/api/ops-orders', {
                method: 'POST',
                body: { action: 'unlock_order_ctv_loyalty', orderCode: order.orderCode, reason }
              });
            } else {
              throw new Error('Chưa kết nối API mở khóa tích điểm CTV.');
            }
            order.loyaltySyncState = res?.loyaltySyncState || 'NONE';
            order.ctvLoyaltyLocked = false;
            order.loyaltyLocked = false;
            order.ctvLoyaltyLockReason = '';
            order.loyaltyLockReason = '';
            close();
            ctx.onToast(`Đã mở khóa tích điểm CTV cho đơn ${order.orderCode}.`, 'success');
          } else {
            if (typeof ctx.client?.lockOrderCtvLoyalty === 'function') {
              res = await ctx.client.lockOrderCtvLoyalty(order.orderCode, reason);
            } else if (typeof ctx.client?._request === 'function') {
              res = await ctx.client._request('/api/ops-orders', {
                method: 'POST',
                body: { action: 'lock_order_ctv_loyalty', orderCode: order.orderCode, reason }
              });
            } else {
              throw new Error('Chưa kết nối API khóa tích điểm CTV.');
            }
            order.loyaltySyncState = res?.loyaltySyncState || 'LOCKED_NO_POINTS';
            order.ctvLoyaltyLocked = true;
            order.loyaltyLocked = true;
            order.ctvLoyaltyLockReason = reason;
            order.loyaltyLockReason = reason;
            close();
            ctx.onToast(`Đã khóa tích điểm CTV cho đơn ${order.orderCode}.`, 'success');
          }
          renderAll();
        } catch (err) {
          if (isRbacPermissionsUpdatedError(err)) showRbacPermissionsUpdatedBanner(err, modal);
          else ctx.onToast(err?.message || 'Không thể cập nhật trạng thái tích điểm CTV.', 'error');
          okBtn.disabled = false;
        }
      });
      btns.append(cancelBtn, okBtn);
      modal.append(head, note, reasonField, btns);
    });
  }

  function openCancelRequestModal(item = null) {
    if (!order || order.isLocked === true || isPersonaReadOnlyActor()) {
      ctx.onToast(LOCKED_TOOLTIP, 'warn');
      return;
    }
    const activeItems = items.filter((it) => it && String(it.itemStatus || '').toLowerCase() !== 'cancelled');
    const initialScope = item ? 'partial' : (activeItems.length > 1 ? 'full' : 'full');

    showModal((modal, close) => {
      modal.setAttribute('data-modal', 'request-cancel');
      if (item?.itemId) {
        modal.setAttribute('data-ops-cancel-modal-item-id', String(item.itemId));
      }
      const head = doc.createElement('div');
      head.className = 'ops-modal-head';
      const title = doc.createElement('h3');
      title.className = 'ops-modal-title';
      title.textContent = item
        ? `Yêu cầu hủy (#HUY) · ${item.supplierName || item.itemId}`
        : `Yêu cầu hủy đơn · ${order.orderCode}`;
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-modal-close';
      closeBtn.textContent = '\u00d7';
      closeBtn.addEventListener('click', close);
      head.append(title, closeBtn);

      const note = doc.createElement('div');
      note.className = 'ops-alert ops-alert-amber';
      note.style.marginBottom = '0';
      note.textContent = 'Gửi Yêu cầu hủy sẽ gắn nhãn CHỜ DUYỆT HỦY tới Kế toán, KHÔNG tự trừ tiền, không thay đổi tổng doanh thu, tồn quỹ hay điểm thưởng cho tới khi Kế toán duyệt.';

      // Scope selector: full vs partial
      const scopeField = doc.createElement('div');
      scopeField.className = 'ops-field';
      const scopeLbl = doc.createElement('label');
      scopeLbl.className = 'ops-label';
      scopeLbl.textContent = 'Phạm vi hủy';
      const scopeSel = doc.createElement('select');
      scopeSel.className = 'ops-select';
      scopeSel.setAttribute('data-field', 'cancelScope');
      for (const opt of [
        { value: 'full', label: 'Hủy toàn bộ đơn hàng' },
        { value: 'partial', label: 'Hủy một phần (chọn dịch vụ / số phòng / ngày)' }
      ]) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (opt.value === initialScope) o.selected = true;
        scopeSel.appendChild(o);
      }
      scopeField.append(scopeLbl, scopeSel);

      // Partial details container (service items + room qty + dates)
      const partialWrap = doc.createElement('div');
      partialWrap.setAttribute('data-cancel-partial-section', 'true');
      partialWrap.style.display = 'flex';
      partialWrap.style.flexDirection = 'column';
      partialWrap.style.gap = '8px';

      const selectedItemCheckboxes = [];
      if (activeItems.length > 0) {
        const itemsField = doc.createElement('div');
        itemsField.className = 'ops-field';
        const itemsLbl = doc.createElement('span');
        itemsLbl.className = 'ops-label';
        itemsLbl.textContent = 'Dịch vụ cần hủy';
        itemsField.appendChild(itemsLbl);

        for (const it of activeItems) {
          const row = doc.createElement('label');
          row.style.display = 'flex';
          row.style.alignItems = 'center';
          row.style.gap = '8px';
          row.style.fontSize = '13px';
          const cb = doc.createElement('input');
          cb.type = 'checkbox';
          cb.value = it.itemId;
          cb.setAttribute('data-field', 'cancelItemId');
          cb.checked = item ? (it.itemId === item.itemId) : true;
          selectedItemCheckboxes.push(cb);
          row.append(cb, doc.createTextNode(`${it.supplierName || it.title || it.itemId}${it.supplierCodeRef ? ` (CODE: ${it.supplierCodeRef})` : ''}`));
          itemsField.appendChild(row);
        }
        partialWrap.appendChild(itemsField);
      }

      const partialGrid = doc.createElement('div');
      partialGrid.className = 'ops-grid-2';

      const qtyField = doc.createElement('div');
      qtyField.className = 'ops-field';
      const qtyLbl = doc.createElement('label');
      qtyLbl.className = 'ops-label';
      qtyLbl.textContent = 'Số phòng hủy (nếu hủy một phần)';
      const qtyInp = doc.createElement('input');
      qtyInp.type = 'number';
      qtyInp.min = '0';
      qtyInp.className = 'ops-input';
      qtyInp.setAttribute('data-field', 'cancelRoomQty');
      qtyInp.placeholder = 'VD: 1';
      qtyField.append(qtyLbl, qtyInp);

      const datesField = doc.createElement('div');
      datesField.className = 'ops-field';
      const datesLbl = doc.createElement('label');
      datesLbl.className = 'ops-label';
      datesLbl.textContent = 'Ngày hủy / giai đoạn hủy';
      const datesInp = doc.createElement('input');
      datesInp.type = 'text';
      datesInp.className = 'ops-input';
      datesInp.setAttribute('data-field', 'cancelDates');
      datesInp.placeholder = 'VD: 14/12/2026 - 15/12/2026';
      datesField.append(datesLbl, datesInp);

      partialGrid.append(qtyField, datesField);
      partialWrap.appendChild(partialGrid);

      const syncScopeUi = () => {
        const isPartial = scopeSel.value === 'partial';
        partialWrap.hidden = !isPartial;
      };
      scopeSel.addEventListener('change', syncScopeUi);
      syncScopeUi();

      const reasonField = doc.createElement('div');
      reasonField.className = 'ops-field';
      const lbl = doc.createElement('label');
      lbl.className = 'ops-label';
      lbl.textContent = 'Lý do hủy *';
      const ta = doc.createElement('textarea');
      ta.className = 'ops-textarea';
      ta.setAttribute('data-field', 'cancelReason');
      ta.placeholder = 'Nhập lý do khách yêu cầu hủy, mốc thời gian báo hủy...';
      reasonField.append(lbl, ta);

      const evField = doc.createElement('div');
      evField.className = 'ops-field';
      const evLbl = doc.createElement('label');
      evLbl.className = 'ops-label';
      evLbl.textContent = 'Bằng chứng / mã xác nhận trao đổi NCC (tùy chọn)';
      const evInp = doc.createElement('input');
      evInp.type = 'text';
      evInp.className = 'ops-input';
      evInp.setAttribute('data-field', 'supplierEvidenceRef');
      evInp.placeholder = 'VD: Email xác nhận hủy từ KS ngày 10/12 hoặc mã ticket NCC';
      evField.append(evLbl, evInp);

      const sendReplyWrap = doc.createElement('label');
      sendReplyWrap.style.display = item ? 'inline-flex' : 'none';
      sendReplyWrap.style.alignItems = 'center';
      sendReplyWrap.style.gap = '8px';
      sendReplyWrap.style.fontSize = '13px';
      sendReplyWrap.style.fontWeight = '600';
      const sendReplyChk = doc.createElement('input');
      sendReplyChk.type = 'checkbox';
      sendReplyChk.checked = Boolean(item && item.itemStatus !== 'draft_unsent');
      sendReplyWrap.append(sendReplyChk, doc.createTextNode('Gửi kèm email Reply All (#HUY) tới NCC & giữ Founder CC'));

      const btns = doc.createElement('div');
      btns.className = 'ops-action-row';
      const backBtn = doc.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'ops-btn ops-btn-outline';
      backBtn.textContent = 'Đóng';
      backBtn.addEventListener('click', close);

      const submitBtn = doc.createElement('button');
      submitBtn.type = 'button';
      submitBtn.className = 'ops-btn ops-btn-primary';
      submitBtn.setAttribute('data-action', 'submit-request-cancel');
      submitBtn.textContent = 'Gửi yêu cầu hủy';
      submitBtn.addEventListener('click', async () => {
        const reason = ta.value.trim();
        if (!reason) {
          ctx.onToast('Vui lòng nhập lý do hủy.', 'warn');
          ta.focus();
          return;
        }
        const cancelScope = scopeSel.value === 'partial' ? 'partial' : 'full';
        const pickedItemIds = cancelScope === 'partial'
          ? selectedItemCheckboxes.filter((c) => c.checked).map((c) => c.value)
          : activeItems.map((it) => it.itemId);
        const roomCountNum = Number(qtyInp.value);
        const payload = {
          orderCode: order.orderCode,
          cancelScope,
          itemId: item?.itemId || pickedItemIds[0] || '',
          itemIds: pickedItemIds,
          roomCount: Number.isFinite(roomCountNum) && roomCountNum > 0 ? Math.floor(roomCountNum) : undefined,
          dates: datesInp.value.trim() || undefined,
          reason,
          supplierEvidenceRef: evInp.value.trim() || undefined
        };
        submitBtn.disabled = true;
        submitBtn.textContent = 'Đang xử lý...';
        try {
          await callRequestCancelApi(payload);
          if (item && sendReplyChk.checked && typeof ctx.client?.sendCancelReplyAll === 'function') {
            await ctx.client.sendCancelReplyAll({
              orderCode: order.orderCode,
              itemId: item.itemId,
              reason
            }).catch((err) => {
              ctx.onToast(`Đã ghi yêu cầu #HUY; email Reply All: ${err?.message || 'chế độ xem trước'}`, 'warn');
            });
          }
          order.cancelRequestStatus = 'pending_approval';
          order.cancelRequestReason = reason;
          if (payload.supplierEvidenceRef) order.supplierEvidenceRef = payload.supplierEvidenceRef;
          close();
          ctx.onToast('Đã gửi Yêu cầu hủy — đơn chuyển trạng thái CHỜ DUYỆT HỦY.', 'success');
          renderAll();
        } catch (err) {
          if (isRbacPermissionsUpdatedError(err)) {
            showRbacPermissionsUpdatedBanner(err, modal);
          } else {
            ctx.onToast(err?.message || 'Không thể ghi nhận yêu cầu hủy.', 'error');
          }
          submitBtn.disabled = false;
          submitBtn.textContent = 'Gửi yêu cầu hủy';
        }
      });
      btns.append(backBtn, submitBtn);

      modal.append(head, note, scopeField, partialWrap, reasonField, evField, sendReplyWrap, btns);
    });
  }

  function openRejectCancelModal() {
    if (!order || !canApproveOrRejectCancel()) return;
    showModal((modal, close) => {
      modal.setAttribute('data-modal', 'reject-cancel');
      const head = doc.createElement('div');
      head.className = 'ops-modal-head';
      const title = doc.createElement('h3');
      title.className = 'ops-modal-title';
      title.textContent = `Từ chối hủy đơn · ${order.orderCode}`;
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-modal-close';
      closeBtn.textContent = '\u00d7';
      closeBtn.addEventListener('click', close);
      head.append(title, closeBtn);

      const note = doc.createElement('div');
      note.className = 'ops-alert ops-alert-amber';
      note.style.marginBottom = '0';
      note.textContent = 'Từ chối yêu cầu hủy sẽ giữ nguyên trạng thái hoạt động của đơn và gửi thông báo lý do cho Sales.';

      const reasonField = doc.createElement('div');
      reasonField.className = 'ops-field';
      const lbl = doc.createElement('label');
      lbl.className = 'ops-label';
      lbl.textContent = 'Lý do từ chối hủy (bắt buộc) *';
      const ta = doc.createElement('textarea');
      ta.className = 'ops-textarea';
      ta.setAttribute('data-field', 'rejectCancelReason');
      ta.placeholder = 'VD: Chưa có email xác nhận miễn phí hủy từ khách sạn...';
      const errEl = doc.createElement('span');
      errEl.className = 'ops-help';
      errEl.style.color = '#DC2626';
      errEl.hidden = true;
      reasonField.append(lbl, ta, errEl);

      const btns = doc.createElement('div');
      btns.className = 'ops-action-row';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-btn ops-btn-outline';
      cancelBtn.textContent = 'Đóng';
      cancelBtn.addEventListener('click', close);

      const okBtn = doc.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'ops-btn ops-btn-primary';
      okBtn.setAttribute('data-action', 'submit-reject-cancel');
      okBtn.textContent = 'Xác nhận từ chối hủy';
      okBtn.addEventListener('click', async () => {
        const reason = ta.value.trim();
        if (reason.length < 3) {
          errEl.textContent = 'Vui lòng nhập lý do từ chối hủy tối thiểu 3 ký tự.';
          errEl.hidden = false;
          ta.focus();
          return;
        }
        errEl.hidden = true;
        okBtn.disabled = true;
        try {
          await callRejectCancelApi({ orderCode: order.orderCode, reason });
          order.cancelRequestStatus = 'rejected';
          close();
          ctx.onToast(`Đã từ chối yêu cầu hủy đơn ${order.orderCode}.`, 'info');
          renderAll();
        } catch (err) {
          if (isRbacPermissionsUpdatedError(err)) showRbacPermissionsUpdatedBanner(err, modal);
          else ctx.onToast(err?.message || 'Không thể từ chối yêu cầu hủy.', 'error');
          okBtn.disabled = false;
        }
      });
      btns.append(cancelBtn, okBtn);
      modal.append(head, note, reasonField, btns);
    });
  }

  function openDeleteOrderModal(mode) {
    const isConfirm = mode === 'confirm';
    showModal((modal, close) => {
      const head = doc.createElement('div');
      head.className = 'ops-modal-head';
      const title = doc.createElement('h3');
      title.className = 'ops-modal-title';
      title.textContent = isConfirm
        ? `Xóa mềm đơn hàng · ${order.orderCode}`
        : `Yêu cầu xóa đơn · ${order.orderCode}`;
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-modal-close';
      closeBtn.textContent = '\u00d7';
      closeBtn.addEventListener('click', close);
      head.append(title, closeBtn);

      const note = doc.createElement('div');
      note.className = 'ops-alert ops-alert-amber';
      note.style.marginBottom = '0';
      note.textContent = isConfirm
        ? 'Xóa mềm sẽ ẩn đơn khỏi danh sách, hủy bản nháp VAT/HH chưa phát hành và bị chặn nếu đơn đã có thu/chi, hóa đơn đã xuất hoặc hoa hồng đã trả.'
        : 'Yêu cầu xóa sẽ chuyển sang Kế toán Lan Anh phê duyệt. Sales không thể tự xóa đơn trực tiếp.';

      const reasonField = doc.createElement('div');
      reasonField.className = 'ops-field';
      const lbl = doc.createElement('label');
      lbl.className = 'ops-label';
      lbl.textContent = isConfirm ? 'Lý do xóa mềm (tùy chọn)' : 'Lý do yêu cầu xóa *';
      const ta = doc.createElement('textarea');
      ta.className = 'ops-textarea';
      ta.placeholder = 'VD: Tạo trùng đơn, khách đổi kế hoạch trước khi đặt...';
      reasonField.append(lbl, ta);

      const btns = doc.createElement('div');
      btns.className = 'ops-action-row';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-btn ops-btn-outline';
      cancelBtn.textContent = 'Đóng';
      cancelBtn.addEventListener('click', close);

      const okBtn = doc.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'ops-btn ops-btn-primary';
      okBtn.textContent = isConfirm ? 'Xác nhận xóa mềm' : 'Gửi yêu cầu xóa';
      okBtn.addEventListener('click', async () => {
        const reason = ta.value.trim();
        if (!isConfirm && !reason) {
          ctx.onToast('Vui lòng nhập lý do yêu cầu xóa đơn.', 'warn');
          ta.focus();
          return;
        }
        okBtn.disabled = true;
        try {
          if (isConfirm) {
            await ctx.client.confirmDeleteOrder(order.orderCode, reason);
            close();
            ctx.onToast(`Đã xóa mềm đơn ${order.orderCode}.`, 'success');
            ctx.navigate('orders');
          } else {
            await ctx.client.requestDeleteOrder(order.orderCode, reason);
            close();
            ctx.onToast(`Đã gửi yêu cầu xóa đơn ${order.orderCode} tới Kế toán.`, 'success');
            await fetchDetail();
          }
        } catch (err) {
          ctx.onToast(err?.message || 'Thao tác xóa đơn không thành công.', 'error');
          okBtn.disabled = false;
        }
      });
      btns.append(cancelBtn, okBtn);
      modal.append(head, note, reasonField, btns);
    });
  }

  function openConfirmCancelModal(item = null) {
    const activeItems = items.filter((it) => it && String(it.itemStatus || '').toLowerCase() !== 'cancelled');
    const actualReceived = Math.max(0, Math.round(Number(order?.actualReceived) || 0));
    const defaultScope = item ? 'partial' : 'full';

    showModal((modal, close) => {
      modal.setAttribute('data-modal', 'approve-cancel');
      const head = doc.createElement('div');
      head.className = 'ops-modal-head';
      const title = doc.createElement('h3');
      title.className = 'ops-modal-title';
      title.textContent = item
        ? `Duyệt hủy dịch vụ · ${item.supplierName || item.itemId}`
        : `Duyệt hủy đơn hàng · ${order.orderCode}`;
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-modal-close';
      closeBtn.textContent = '\u00d7';
      closeBtn.addEventListener('click', close);
      head.append(title, closeBtn);

      const scopeField = doc.createElement('div');
      scopeField.className = 'ops-field';
      const scopeLbl = doc.createElement('label');
      scopeLbl.className = 'ops-label';
      scopeLbl.textContent = 'Kết quả duyệt hủy';
      const scopeSel = doc.createElement('select');
      scopeSel.className = 'ops-select';
      scopeSel.setAttribute('data-field', 'approveCancelScope');
      for (const opt of [
        { value: 'full', label: 'Hủy toàn bộ đơn (ĐÃ HỦY)' },
        { value: 'partial', label: 'Hủy một phần (HỦY MỘT PHẦN)' }
      ]) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (opt.value === defaultScope) o.selected = true;
        scopeSel.appendChild(o);
      }
      scopeField.append(scopeLbl, scopeSel);

      const feeGrid = doc.createElement('div');
      feeGrid.className = 'ops-grid-2';

      const supFeeField = doc.createElement('div');
      supFeeField.className = 'ops-field';
      const supFeeLbl = doc.createElement('label');
      supFeeLbl.className = 'ops-label';
      supFeeLbl.textContent = 'Phí hủy NCC (đ)';
      const supFeeInp = doc.createElement('input');
      supFeeInp.type = 'text';
      supFeeInp.inputMode = 'numeric';
      supFeeInp.className = 'ops-input';
      supFeeInp.setAttribute('data-field', 'cancelFeeSupplierVnd');
      supFeeInp.value = '0';
      const supFeeErr = doc.createElement('span');
      supFeeErr.className = 'ops-help';
      supFeeErr.style.color = '#DC2626';
      supFeeErr.hidden = true;
      modalVndControllers.push(bindVndMoneyInput(supFeeInp, { allowEmpty: true, errorEl: supFeeErr }));
      supFeeField.append(supFeeLbl, supFeeInp, supFeeErr);

      const custFeeField = doc.createElement('div');
      custFeeField.className = 'ops-field';
      const custFeeLbl = doc.createElement('label');
      custFeeLbl.className = 'ops-label';
      custFeeLbl.textContent = 'Phí hủy thu khách (đ)';
      const custFeeInp = doc.createElement('input');
      custFeeInp.type = 'text';
      custFeeInp.inputMode = 'numeric';
      custFeeInp.className = 'ops-input';
      custFeeInp.setAttribute('data-field', 'cancelFeeCustomerVnd');
      custFeeInp.value = '0';
      const custFeeErr = doc.createElement('span');
      custFeeErr.className = 'ops-help';
      custFeeErr.style.color = '#DC2626';
      custFeeErr.hidden = true;
      custFeeField.append(custFeeLbl, custFeeInp, custFeeErr);

      feeGrid.append(supFeeField, custFeeField);

      const releaseWrap = doc.createElement('label');
      releaseWrap.style.display = 'flex';
      releaseWrap.style.alignItems = 'center';
      releaseWrap.style.gap = '8px';
      releaseWrap.style.fontSize = '13px';
      releaseWrap.style.fontWeight = '600';
      const releaseChk = doc.createElement('input');
      releaseChk.type = 'checkbox';
      releaseChk.setAttribute('data-field', 'supplierRoomReleased');
      releaseWrap.append(releaseChk, doc.createTextNode('NCC đã xác nhận trả phòng để hoàn tồn'));

      const refundNotice = doc.createElement('div');
      refundNotice.className = 'ops-alert ops-alert-amber';
      refundNotice.setAttribute('data-refund-task-notice', 'true');
      refundNotice.style.marginBottom = '0';

      const updateRefundNotice = () => {
        const parsedCust = parseOptionalNetInput(custFeeInp.value);
        const custFee = parsedCust.invalid ? 0 : (parsedCust.unitNet ?? 0);
        const refundAmt = Math.max(0, actualReceived - custFee);
        if (actualReceived > custFee) {
          refundNotice.setAttribute('data-needs-refund', 'true');
          refundNotice.textContent = `Cần lập phiếu chi hoàn: ${formatVnd(refundAmt)} (Thực thu ${formatVnd(actualReceived)} - Phí hủy thu khách ${formatVnd(custFee)}). Toàn bộ lịch sử phiếu thu/chi (PT/PC) cũ được bảo toàn nguyên vẹn; hệ thống không tự chuyển tiền.`;
        } else {
          refundNotice.setAttribute('data-needs-refund', 'false');
          refundNotice.textContent = `Không phát sinh khoản hoàn khách (Thực thu ${formatVnd(actualReceived)}, Phí hủy thu khách ${formatVnd(custFee)}). Toàn bộ lịch sử PT/PC cũ được bảo toàn nguyên vẹn.`;
        }
      };
      modalVndControllers.push(bindVndMoneyInput(custFeeInp, {
        allowEmpty: true,
        errorEl: custFeeErr,
        onValidChange: () => updateRefundNotice()
      }));
      custFeeInp.addEventListener('input', updateRefundNotice);
      updateRefundNotice();

      const noteField = doc.createElement('div');
      noteField.className = 'ops-field';
      const noteLbl = doc.createElement('label');
      noteLbl.className = 'ops-label';
      noteLbl.textContent = 'Ghi chú xác minh phí / hoàn cấn trừ';
      const noteTa = doc.createElement('textarea');
      noteTa.className = 'ops-textarea';
      noteTa.setAttribute('data-field', 'resolutionNote');
      noteTa.placeholder = 'VD: NCC đồng ý hủy miễn phí theo email ngày...';
      noteField.append(noteLbl, noteTa);

      const btns = doc.createElement('div');
      btns.className = 'ops-action-row';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-btn ops-btn-outline';
      cancelBtn.textContent = 'Đóng';
      cancelBtn.addEventListener('click', close);

      const okBtn = doc.createElement('button');
      okBtn.type = 'button';
      okBtn.className = 'ops-btn ops-btn-primary';
      okBtn.setAttribute('data-action', 'submit-approve-cancel');
      okBtn.textContent = 'Xác nhận duyệt hủy';
      okBtn.addEventListener('click', async () => {
        const parsedSup = parseOptionalNetInput(supFeeInp.value);
        if (parsedSup.invalid) {
          ctx.onToast(parsedSup.message || 'Phí hủy NCC chưa đúng định dạng số nguyên VND.', 'error');
          supFeeInp.focus();
          return;
        }
        const parsedCust = parseOptionalNetInput(custFeeInp.value);
        if (parsedCust.invalid) {
          ctx.onToast(parsedCust.message || 'Phí hủy thu khách chưa đúng định dạng số nguyên VND.', 'error');
          custFeeInp.focus();
          return;
        }
        const cancelScope = scopeSel.value === 'partial' ? 'partial' : 'full';
        const cancelFeeSupplierVnd = parsedSup.unitNet ?? 0;
        const cancelFeeCustomerVnd = parsedCust.unitNet ?? 0;
        okBtn.disabled = true;
        try {
          await callApproveCancelApi({
            orderCode: order.orderCode,
            itemId: item?.itemId || (cancelScope === 'partial' ? activeItems[0]?.itemId : '') || '',
            itemIds: item?.itemId ? [item.itemId] : activeItems.map((it) => it.itemId),
            cancelScope,
            cancelFee: cancelFeeSupplierVnd,
            cancelFeeSupplierVnd,
            cancelFeeCustomerVnd,
            supplierRoomReleased: releaseChk.checked === true,
            resolutionNote: noteTa.value.trim()
          });
          order.status = cancelScope === 'partial' ? 'partially_cancelled' : 'cancelled';
          order.cancelRequestStatus = 'approved';
          order.cancelFeeSupplierVnd = cancelFeeSupplierVnd;
          order.cancelFeeCustomerVnd = cancelFeeCustomerVnd;
          order.supplierRoomReleased = releaseChk.checked === true;
          order.customerRefundRequired = Math.max(0, actualReceived - cancelFeeCustomerVnd);
          close();
          ctx.onToast(
            cancelScope === 'partial'
              ? 'Đã duyệt HỦY MỘT PHẦN và bảo toàn lịch sử chứng từ PT/PC.'
              : 'Đã duyệt ĐÃ HỦY đơn hàng và bảo toàn lịch sử chứng từ PT/PC.',
            'success'
          );
          await fetchDetail();
        } catch (err) {
          if (isRbacPermissionsUpdatedError(err)) showRbacPermissionsUpdatedBanner(err, modal);
          else ctx.onToast(err?.message || 'Không thể xác nhận duyệt hủy.', 'error');
          okBtn.disabled = false;
        }
      });
      btns.append(cancelBtn, okBtn);
      modal.append(head, scopeField, feeGrid, releaseWrap, refundNotice, noteField, btns);
    });
  }

  function attachSupplierPickerQuickClear(picker, { readOnly = false } = {}) {
    if (!picker || !picker.input || !picker.element) return null;
    const input = picker.input;
    const wrapEl = picker.element;
    if (wrapEl.querySelector('.ops-sup-clear-btn')) return null;

    const inputWrap = doc.createElement('div');
    inputWrap.className = 'ops-sup-input-wrap';
    wrapEl.insertBefore(inputWrap, input);
    inputWrap.appendChild(input);

    const clearBtn = doc.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'ops-sup-clear-btn';
    clearBtn.setAttribute('data-action', 'clear-supplier-input');
    clearBtn.setAttribute('aria-label', 'Xóa nhà cung cấp đã chọn');
    clearBtn.title = 'Xóa nhà cung cấp';
    clearBtn.textContent = '\u00d7';

    const syncClearVis = () => {
      const blocked = Boolean(readOnly || input.readOnly || input.disabled);
      clearBtn.hidden = blocked || String(input.value || '').trim().length === 0;
    };

    clearBtn.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
    });
    clearBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (readOnly || input.readOnly || input.disabled) return;
      input.value = '';
      const WinEv = doc.defaultView?.Event || globalThis.Event;
      input.dispatchEvent(new WinEv('input', { bubbles: true }));
      if (typeof input.focus === 'function') input.focus();
      input.dispatchEvent(new WinEv('focus', { bubbles: false }));
      syncClearVis();
    });

    input.addEventListener('input', syncClearVis);
    input.addEventListener('change', syncClearVis);
    wrapEl.addEventListener('mousedown', () => setTimeout(syncClearVis, 0));
    inputWrap.appendChild(clearBtn);
    syncClearVis();
    return { clearBtn, syncClearVis };
  }

  function openChangeSupplierModal(item) {
    showModal((modal, close) => {
      const head = doc.createElement('div');
      head.className = 'ops-modal-head';
      const title = doc.createElement('h3');
      title.className = 'ops-modal-title';
      title.textContent = `Đổi nhà cung cấp · ${item.supplierName || item.itemId}`;
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-modal-close';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', close);
      head.append(title, closeBtn);

      const warn = doc.createElement('div');
      warn.className = 'ops-alert ops-alert-amber';
      warn.style.marginBottom = '0';
      warn.textContent = 'Đổi nhà cung cấp sẽ xóa sạch hạng phòng và email cũ của dịch vụ này để tránh gửi nhầm email hoặc nhầm hạng phòng giữa hai cơ sở.';

      const curSup = findSupplierForItem(item);
      let pickedSup = curSup?.supplierCode ? curSup : null;
      let pickedEmailInfo = pickedSup ? extractVerifiedSupplierEmails(pickedSup) : null;
      let pickedTempName = '';

      const pickField = doc.createElement('div');
      pickField.className = 'ops-field';
      const pickLbl = doc.createElement('label');
      pickLbl.className = 'ops-label';
      pickLbl.textContent = 'Chọn nhà cung cấp mới *';
      const pickHost = doc.createElement('div');
      pickField.append(pickLbl, pickHost);

      const isHotelItem = String(item.serviceType || 'hotel').toLowerCase() === 'hotel';
      modalSupPicker = mountOpsSupplierPicker(pickHost, {
        doc,
        getSuppliers: () => cachedSuppliers,
        serviceType: isHotelItem ? 'hotel' : '',
        initialValue: item.supplierName || '',
        initialSupplier: pickedSup,
        placeholder: 'Tìm tên NCC, địa phương hoặc mã (VD: Sheraton, marriot, KS0012)...',
        confirmSwitchWhenDirty: () => true,
        onSelectSupplier: (sup, emailInfo) => {
          pickedSup = sup;
          pickedEmailInfo = emailInfo || extractVerifiedSupplierEmails(sup);
          pickedTempName = '';
        },
        onSelectTemporary: (tempName) => {
          pickedSup = null;
          pickedEmailInfo = null;
          pickedTempName = tempName;
        },
        onClear: () => {
          pickedSup = null;
          pickedEmailInfo = null;
          pickedTempName = '';
        }
      });
      attachSupplierPickerQuickClear(modalSupPicker, { readOnly: order?.isLocked === true });

      const btns = doc.createElement('div');
      btns.className = 'ops-action-row';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-btn ops-btn-outline';
      cancelBtn.textContent = 'Hủy';
      cancelBtn.addEventListener('click', close);

      const applyBtn = doc.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = 'ops-btn ops-btn-primary';
      applyBtn.textContent = 'Áp dụng NCC mới';
      applyBtn.addEventListener('click', () => {
        const st = modalSupPicker ? modalSupPicker.getState() : { rawText: '' };
        const nextName = pickedSup
          ? String(pickedSup.name || pickedSup.supplierName || '')
          : (pickedTempName || st.rawText || '').trim();
        if (!nextName) {
          ctx.onToast('Vui lòng chọn hoặc nhập nhà cung cấp mới.', 'warn');
          return;
        }
        const nights = Math.max(1, Number(item.nights) || diffCalendarNights(item.checkIn, item.checkOut) || 1);
        // T30 anti-race counter: invalidate any in-flight room/voucher async loads for previous supplier
        item._supplierSwitchSeq = (Number(item._supplierSwitchSeq) || 0) + 1;
        item.supplierCode = pickedSup ? String(pickedSup.supplierCode || pickedSup.code || '') : '';
        item.facilityId = pickedSup ? String(pickedSup.facilityId || pickedSup.hotelId || '') : '';
        item.supplierName = nextName;
        item.title = nextName;
        item.tempSupplierName = item.supplierCode ? '' : nextName;
        item.supplierPendingMapping = Boolean(!item.supplierCode && nextName);

        // Clear stale roomLines, stale supplier vouchers & stale email/CC on supplier switch (#26 & T30)
        item.supplierVouchers = [];
        item.appliedVoucherCodes = [];
        item.bookingEmailOverride = '';
        if (pickedSup && pickedEmailInfo?.verified) {
          item.verifiedSupplierEmail = pickedEmailInfo.to;
          item.emailStatusLabel = pickedEmailInfo.statusLabel || getSupplierEmailStatusBadgeLabel(pickedSup);
          const cleanCcList = parseDetailSupplierCc(normalizeSupplierCcSemicolonT30(pickedEmailInfo.ccList, pickedEmailInfo.to), pickedEmailInfo.to);
          item.bookingCcOverride = cleanCcList.slice();
          item.supplierCc = cleanCcList.slice();
        } else {
          item.verifiedSupplierEmail = '';
          item.emailStatusLabel = pickedEmailInfo?.statusLabel || '';
          item.bookingCcOverride = [];
          item.supplierCc = [];
        }
        if (isHotelItem) {
          item.roomLines = [{
            roomName: '',
            qty: 1,
            nights,
            bedType: 'Double',
            hasExtraBed: false,
            extraBedQty: 0,
            isManualRoom: !pickedSup,
            unitNet: null,
            netStatus: 'missing'
          }];
          item.roomSummary = '';
        }

        dirtyItemIds.add(item.itemId);
        close();
        ensureItemRoomOptionsLoaded(item);
        renderAll();
        ctx.onToast(`Đã đổi NCC sang "${nextName}" và xóa hạng phòng / email cũ. Bấm "Lưu thay đổi" để lưu.`, 'info');
      });

      btns.append(cancelBtn, applyBtn);
      modal.append(head, warn, pickField, btns);
    });
  }

  function openAddServiceModal() {
    showModal((modal, close) => {
      const head = doc.createElement('div');
      head.className = 'ops-modal-head';
      const title = doc.createElement('h3');
      title.className = 'ops-modal-title';
      title.textContent = `Thêm dịch vụ vào đơn ${order.orderCode}`;
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-modal-close';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', close);
      head.append(title, closeBtn);

      const hint = doc.createElement('p');
      hint.className = 'ops-help';
      hint.textContent = 'Thêm dịch vụ mới giữ nguyên Mã nội bộ của đơn; KHÔNG tự mở email hay gửi lại các dịch vụ trước đó.';

      const makeModalRoomLine = (init = {}) => ({
        roomName: String(init.roomName || ''),
        qty: Math.max(1, Number(init.qty) || 1),
        bedType: normalizeDetailBedType(init.bedType || 'Double'),
        hasExtraBed: Boolean(init.hasExtraBed === true || Number(init.extraBedQty || 0) > 0),
        extraBedQty: (init.hasExtraBed === true || Number(init.extraBedQty || 0) > 0)
          ? Math.max(1, Math.floor(Number(init.extraBedQty) || 1))
          : 0,
        isManualRoom: init.isManualRoom === true,
        unitNetRaw: String(init.unitNetRaw || '')
      });

      const svcState = {
        serviceType: 'car',
        selectedSupplier: null,
        supplierCode: '',
        facilityId: '',
        supplierName: '',
        tempSupplierName: '',
        isTemporarySupplier: false,
        verifiedSupplierEmail: '',
        verifiedSupplierCc: [],
        bookingEmail: '',
        supplierCcText: '',
        supplierVouchers: [],
        _supplierSwitchSeq: 0,
        checkIn: items[0]?.checkIn || todayIsoPlus(3),
        checkOut: items[0]?.checkOut || todayIsoPlus(5),
        roomName: '',
        roomOptions: [],
        roomOptionsLoading: false,
        roomOptionsError: false,
        roomLines: [makeModalRoomLine({})],
        qty: 1,
        adults: items[0]?.adults || 2,
        children: items[0]?.children || 0,
        childAgesText: normalizeChildAgesText(items[0]?.childAgesText ?? items[0]?.childAges ?? ''),
        infants: items[0]?.infants || 0,
        unitNetRaw: '',
        supplierNote: ''
      };
      let modalRoomSeq = 0;

      const form = doc.createElement('div');
      form.className = 'ops-form-stack';

      const typeField = doc.createElement('div');
      typeField.className = 'ops-field';
      const typeLbl = doc.createElement('label');
      typeLbl.className = 'ops-label';
      typeLbl.textContent = 'Loại dịch vụ';
      const typeSel = doc.createElement('select');
      typeSel.className = 'ops-select';
      for (const optDef of SERVICE_TYPE_OPTIONS) {
        const opt = doc.createElement('option');
        opt.value = optDef.value;
        opt.textContent = optDef.label;
        typeSel.appendChild(opt);
      }
      typeSel.value = svcState.serviceType;
      typeField.append(typeLbl, typeSel);

      const supField = doc.createElement('div');
      supField.className = 'ops-field';
      const supLbl = doc.createElement('label');
      supLbl.className = 'ops-label';
      supLbl.textContent = 'Tên khách sạn / Nhà cung cấp *';
      const supHost = doc.createElement('div');
      supField.append(supLbl, supHost);

      const dateField = doc.createElement('div');
      dateField.className = 'ops-field';
      const dateLbl = doc.createElement('label');
      dateLbl.className = 'ops-label';
      dateLbl.textContent = 'Ngày sử dụng / Nhận – trả phòng';
      const dateHost = doc.createElement('div');
      dateField.append(dateLbl, dateHost);

      const mountModalDrp = () => {
        if (modalDrp) {
          modalDrp.destroy();
          modalDrp = null;
        }
        dateHost.innerHTML = '';
        const single = svcState.serviceType !== 'hotel' && svcState.serviceType !== 'landtour';
        modalDrp = mountDateRangePicker(dateHost, {
          doc,
          singleDate: single,
          fromDate: svcState.checkIn,
          toDate: single ? svcState.checkIn : svcState.checkOut,
          onChange: (r) => {
            svcState.checkIn = r.fromDate || '';
            svcState.checkOut = single ? r.fromDate : (r.toDate || '');
            syncModalChildAgesHint();
          }
        });
      };

      // Pax + single compact Tuoi be (#2)
      const modalPaxGrid = doc.createElement('div');
      modalPaxGrid.className = 'ops-grid-3';
      const modalChildAgesField = doc.createElement('div');
      modalChildAgesField.className = 'ops-field';
      modalChildAgesField.hidden = !(svcState.children > 0);
      const modalChildAgesLbl = doc.createElement('label');
      modalChildAgesLbl.className = 'ops-label';
      modalChildAgesLbl.textContent = 'Tuổi bé / Ngày sinh';
      const modalChildAgesInp = doc.createElement('input');
      modalChildAgesInp.type = 'text';
      modalChildAgesInp.className = 'ops-input';
      modalChildAgesInp.setAttribute('data-field', 'childAgesRaw');
      modalChildAgesInp.placeholder = CHILD_AGE_INPUT_PLACEHOLDER;
      modalChildAgesInp.value = svcState.children > 0 ? String(svcState.childAgesText || '') : '';
      const modalChildAgesHint = doc.createElement('p');
      modalChildAgesHint.className = 'ops-help';
      modalChildAgesHint.setAttribute('data-child-ages-hint', 'modal');
      const syncModalChildAgesHint = () => {
        if (!(svcState.children > 0)) {
          modalChildAgesInp.classList.remove('is-error');
          modalChildAgesInp.removeAttribute('aria-invalid');
          modalChildAgesInp.style.borderColor = '';
          modalChildAgesHint.textContent = '';
          return;
        }
        const res = evaluateChildAgesInput({
          children: svcState.children,
          rawInput: modalChildAgesInp.value,
          checkIn: svcState.checkIn
        });
        const info = describeChildAgesResult(res);
        modalChildAgesHint.textContent = info.text;
        modalChildAgesHint.style.color = info.isError ? '#B91C1C' : '';
        modalChildAgesInp.classList.toggle('is-error', info.isError);
        modalChildAgesInp.style.borderColor = info.isError ? '#B91C1C' : '';
        if (info.isError) modalChildAgesInp.setAttribute('aria-invalid', 'true');
        else modalChildAgesInp.removeAttribute('aria-invalid');
      };
      modalChildAgesInp.addEventListener('input', () => {
        svcState.childAgesText = modalChildAgesInp.value;
        syncModalChildAgesHint();
      });
      syncModalChildAgesHint();
      modalChildAgesField.append(modalChildAgesLbl, modalChildAgesInp, modalChildAgesHint);

      for (const pd of [
        { key: 'adults', label: 'Người lớn', min: 1 },
        { key: 'children', label: 'Trẻ em', min: 0 },
        { key: 'infants', label: 'Em bé', min: 0 }
      ]) {
        const f = doc.createElement('div');
        f.className = 'ops-field';
        const l = doc.createElement('label');
        l.className = 'ops-label';
        l.textContent = pd.label;
        const inp = doc.createElement('input');
        inp.type = 'number';
        inp.min = String(pd.min);
        inp.max = '999';
        inp.className = 'ops-input';
        inp.value = String(svcState[pd.key]);
        inp.addEventListener('input', () => {
          svcState[pd.key] = Math.max(pd.min, Math.floor(Number(inp.value) || 0));
          if (pd.key === 'children') {
            modalChildAgesField.hidden = !(svcState.children > 0);
            if (svcState.children === 0) {
              svcState.childAgesText = '';
              modalChildAgesInp.value = '';
            }
            syncModalChildAgesHint();
          }
        });
        f.append(l, inp);
        modalPaxGrid.appendChild(f);
      }

      // Hotel multi-room section (#1) inside modal
      const modalHotelRoomsWrap = doc.createElement('div');
      modalHotelRoomsWrap.className = 'ops-field';
      modalHotelRoomsWrap.hidden = svcState.serviceType !== 'hotel';

      const modalRoomsHead = doc.createElement('div');
      modalRoomsHead.className = 'ops-room-label-row';
      const modalRoomsLbl = doc.createElement('label');
      modalRoomsLbl.className = 'ops-label';
      modalRoomsLbl.textContent = 'Hạng phòng khách sạn';
      const modalAddRoomBtn = doc.createElement('button');
      modalAddRoomBtn.type = 'button';
      modalAddRoomBtn.className = 'ops-room-mode-btn';
      modalAddRoomBtn.textContent = '+ Thêm hạng phòng';
      modalAddRoomBtn.addEventListener('click', () => {
        svcState.roomLines.push(makeModalRoomLine({ isManualRoom: svcState.roomOptions.length === 0 && Boolean(svcState.supplierName) }));
        renderModalHotelRooms();
      });
      modalRoomsHead.append(modalRoomsLbl, modalAddRoomBtn);

      const modalRoomsList = doc.createElement('div');
      modalRoomsList.style.display = 'flex';
      modalRoomsList.style.flexDirection = 'column';
      modalRoomsList.style.gap = '8px';
      modalHotelRoomsWrap.append(modalRoomsHead, modalRoomsList);

      const renderModalHotelRooms = () => {
        modalRoomsList.innerHTML = '';
        if (svcState.serviceType !== 'hotel') {
          modalHotelRoomsWrap.hidden = true;
          return;
        }
        modalHotelRoomsWrap.hidden = false;
        const opts = svcState.roomOptions || [];

        svcState.roomLines.forEach((ln, idx) => {
          const box = doc.createElement('div');
          box.className = 'ops-inline-panel';
          box.style.padding = '8px 10px';
          box.style.gap = '6px';

          const topLine = doc.createElement('div');
          topLine.style.display = 'flex';
          topLine.style.justifyContent = 'space-between';
          topLine.style.alignItems = 'center';
          const lbl = doc.createElement('span');
          lbl.style.fontSize = '12px';
          lbl.style.fontWeight = '700';
          lbl.textContent = svcState.roomLines.length > 1 ? `Hạng phòng #${idx + 1}` : 'Hạng phòng';
          topLine.appendChild(lbl);
          if (svcState.roomLines.length > 1) {
            const rmBtn = doc.createElement('button');
            rmBtn.type = 'button';
            rmBtn.className = 'ops-back-link';
            rmBtn.style.color = '#B91C1C';
            rmBtn.textContent = 'Xóa';
            rmBtn.addEventListener('click', () => {
              svcState.roomLines.splice(idx, 1);
              renderModalHotelRooms();
            });
            topLine.appendChild(rmBtn);
          }
          box.appendChild(topLine);

          const hasHotel = Boolean(svcState.supplierCode || svcState.supplierName || svcState.tempSupplierName);
          if (!hasHotel) {
            const h = doc.createElement('div');
            h.className = 'ops-help';
            h.setAttribute('data-room-picker-state', 'no_hotel');
            h.textContent = 'Chọn khách sạn trước';
            box.appendChild(h);
          } else if (svcState.roomOptionsLoading) {
            const h = doc.createElement('div');
            h.className = 'ops-help';
            h.setAttribute('data-room-picker-state', 'loading');
            h.textContent = 'Đang tải danh mục hạng phòng...';
            box.appendChild(h);
          } else if (svcState.roomOptionsError && opts.length === 0) {
            const eRow = doc.createElement('div');
            eRow.setAttribute('data-room-picker-state', 'error');
            eRow.style.display = 'flex';
            eRow.style.alignItems = 'center';
            eRow.style.gap = '8px';
            const eTxt = doc.createElement('span');
            eTxt.className = 'ops-help';
            eTxt.style.color = '#B91C1C';
            eTxt.textContent = 'Chưa tải được hạng phòng';
            const retryB = doc.createElement('button');
            retryB.type = 'button';
            retryB.className = 'ops-room-mode-btn';
            retryB.setAttribute('data-action', 'retry-room-types');
            retryB.textContent = 'Thử lại';
            retryB.addEventListener('click', () => loadModalHotelRooms(svcState.selectedSupplier, { forceRefresh: true }));
            eRow.append(eTxt, retryB);
            box.appendChild(eRow);
          } else if (opts.length > 0 && !ln.isManualRoom) {
            const comboWrap = doc.createElement('div');
            comboWrap.className = 'ops-combo-wrap';
            comboWrap.setAttribute('data-room-picker-state', 'catalog');
            const rSearch = doc.createElement('input');
            rSearch.type = 'text';
            rSearch.className = 'ops-input';
            rSearch.setAttribute('data-field', 'roomTypeSelect');
            rSearch.autocomplete = 'off';
            rSearch.placeholder = 'Chạm để chọn hoặc gõ lọc hạng phòng...';
            rSearch.value = ln.roomName;
            const rDd = doc.createElement('div');
            rDd.className = 'ops-combo-dropdown';
            rDd.hidden = true;
            const drawDd = (qStr) => {
              rDd.innerHTML = '';
              const qF = foldVi(qStr);
              const matched = qF ? opts.filter((o) => foldVi(o).includes(qF)) : opts;
              for (const oName of matched.slice(0, 40)) {
                const b = doc.createElement('button');
                b.type = 'button';
                b.className = 'ops-combo-item';
                b.textContent = oName;
                b.addEventListener('mousedown', (ev) => {
                  ev.preventDefault();
                  ln.isManualRoom = false;
                  ln.roomName = oName;
                  rSearch.value = oName;
                  rDd.hidden = true;
                });
                rDd.appendChild(b);
              }
              const manB = doc.createElement('button');
              manB.type = 'button';
              manB.className = 'ops-combo-create-btn';
              manB.textContent = 'Nhập tay hạng phòng khác';
              manB.addEventListener('mousedown', (ev) => {
                ev.preventDefault();
                ln.isManualRoom = true;
                rDd.hidden = true;
                renderModalHotelRooms();
              });
              rDd.appendChild(manB);
              rDd.hidden = false;
            };
            rSearch.addEventListener('focus', () => drawDd(''));
            rSearch.addEventListener('click', () => drawDd(''));
            rSearch.addEventListener('input', () => {
              ln.roomName = rSearch.value;
              drawDd(rSearch.value);
            });
            rSearch.addEventListener('blur', () => setTimeout(() => { rDd.hidden = true; }, 140));
            comboWrap.append(rSearch, rDd);
            box.appendChild(comboWrap);
          } else {
            const manWrap = doc.createElement('div');
            manWrap.setAttribute('data-room-picker-state', 'manual');
            manWrap.style.display = 'flex';
            manWrap.style.alignItems = 'center';
            manWrap.style.gap = '6px';
            const rInp = doc.createElement('input');
            rInp.type = 'text';
            rInp.className = 'ops-input';
            rInp.setAttribute('data-field', 'roomName');
            rInp.placeholder = 'VD: Deluxe Ocean View';
            rInp.value = ln.roomName;
            rInp.addEventListener('input', () => { ln.roomName = rInp.value; });
            const badge = doc.createElement('span');
            badge.className = 'ops-manual-badge';
            badge.setAttribute('data-manual-room-badge', 'true');
            badge.textContent = 'Nhập tay';
            manWrap.append(rInp, badge);
            box.appendChild(manWrap);
          }

          const g3 = doc.createElement('div');
          g3.className = 'ops-grid-3';

          const qInp = doc.createElement('input');
          qInp.type = 'number';
          qInp.min = '1';
          qInp.max = '99';
          qInp.step = '1';
          qInp.className = 'ops-input';
          qInp.setAttribute('data-field', 'roomQty');
          qInp.title = 'Số phòng';
          qInp.value = ln.qtyRaw !== undefined ? String(ln.qtyRaw) : String(ln.qty);
          qInp.addEventListener('input', () => {
            const parsed = parseStrictDetailRoomQty(qInp.value);
            ln.qtyRaw = qInp.value;
            ln.qty = parsed.value;
            ln.qtyInvalid = !parsed.ok;
            ln.qtyError = parsed.error;
            if (!parsed.ok) {
              qInp.setAttribute('aria-invalid', 'true');
              qInp.style.borderColor = '#DC2626';
            } else {
              qInp.removeAttribute('aria-invalid');
              qInp.style.borderColor = '';
            }
          });

          const bSel = doc.createElement('select');
          bSel.className = 'ops-select';
          bSel.setAttribute('data-field', 'bedType');
          for (const bd of BED_TYPE_OPTIONS) {
            const o = doc.createElement('option');
            o.value = bd.value;
            o.textContent = bd.label;
            bSel.appendChild(o);
          }
          bSel.value = ln.bedType || '';
          bSel.addEventListener('change', () => { ln.bedType = bSel.value; });

          const ebSel = doc.createElement('select');
          ebSel.className = 'ops-select';
          ebSel.setAttribute('data-field', 'hasExtraBed');
          ebSel.innerHTML = '<option value="no">GP: Không thêm</option><option value="yes">GP: Có</option>';
          ebSel.value = ln.hasExtraBed ? 'yes' : 'no';

          g3.append(qInp, bSel, ebSel);
          box.appendChild(g3);

          const g2 = doc.createElement('div');
          g2.className = 'ops-grid-2';

          const ebQty = doc.createElement('input');
          ebQty.type = 'number';
          ebQty.min = '1';
          ebQty.max = '20';
          ebQty.className = 'ops-input';
          ebQty.setAttribute('data-field', 'extraBedQty');
          ebQty.placeholder = 'SL giường phụ';
          ebQty.value = String(ln.extraBedQty || 1);
          ebQty.hidden = !ln.hasExtraBed;
          ebQty.addEventListener('input', () => { ln.extraBedQty = Math.max(1, Math.floor(Number(ebQty.value) || 1)); });
          ebSel.addEventListener('change', () => {
            const yes = ebSel.value === 'yes';
            ln.hasExtraBed = yes;
            ln.extraBedQty = yes ? Math.max(1, Number(ebQty.value) || 1) : 0;
            ebQty.hidden = !yes;
          });

          const showModalNet = canViewNet();
          const rNetInp = doc.createElement('input');
          rNetInp.type = 'text';
          rNetInp.inputMode = 'numeric';
          rNetInp.className = 'ops-input';
          rNetInp.placeholder = 'Đơn giá NET (đ, trống = thiếu)';
          rNetInp.value = ln.unitNetRaw || '';
          rNetInp.hidden = !showModalNet;
          if (showModalNet) {
            modalVndControllers.push(bindVndMoneyInput(rNetInp, {
              allowEmpty: true,
              onValidChange: () => { ln.unitNetRaw = rNetInp.value; },
              onError: () => { ln.unitNetRaw = rNetInp.value; }
            }));
          }

          g2.append(rNetInp, ebQty);
          box.appendChild(g2);
          modalRoomsList.appendChild(box);
        });
      };

      const loadModalHotelRooms = async (supObj, { forceRefresh = false } = {}) => {
        if (svcState.serviceType !== 'hotel' || !supObj) {
          svcState.roomOptions = [];
          svcState.roomOptionsLoading = false;
          svcState.roomOptionsError = false;
          renderModalHotelRooms();
          return;
        }
        const switchSeq = Number(svcState._supplierSwitchSeq) || 0;
        const seq = ++modalRoomSeq;
        svcState.roomOptionsLoading = true;
        svcState.roomOptionsError = false;
        renderModalHotelRooms();
        const res = await resolveSupplierRoomOptionsAsync(supObj, { forceRefresh });
        if (destroyed || seq !== modalRoomSeq || (Number(svcState._supplierSwitchSeq) || 0) !== switchSeq) return;
        svcState.roomOptionsLoading = false;
        svcState.roomOptions = Array.isArray(res?.options) ? res.options : [];
        svcState.roomOptionsError = Boolean(res?.loadError && svcState.roomOptions.length === 0);
        for (const ln of svcState.roomLines) {
          if (svcState.roomOptions.length > 0) ln.isManualRoom = false;
        }
        renderModalHotelRooms();
      };

      const descNetRow = doc.createElement('div');
      descNetRow.className = 'ops-grid-2';

      const descField = doc.createElement('div');
      descField.className = 'ops-field';
      const descLbl = doc.createElement('label');
      descLbl.className = 'ops-label';
      descLbl.textContent = 'Hạng phòng / Mô tả';
      const descInp = doc.createElement('input');
      descInp.type = 'text';
      descInp.className = 'ops-input';
      descInp.placeholder = 'VD: Đã gồm trong giá phòng';
      descInp.addEventListener('input', () => { svcState.roomName = descInp.value.trim(); });
      descField.append(descLbl, descInp);

      const netField = doc.createElement('div');
      netField.className = 'ops-field';
      netField.hidden = !canViewNet();
      const netLbl = doc.createElement('label');
      netLbl.className = 'ops-label';
      netLbl.textContent = 'Đơn giá NET (đ, để trống nếu chưa có)';
      const netInp = doc.createElement('input');
      netInp.type = 'text';
      netInp.inputMode = 'numeric';
      netInp.className = 'ops-input';
      netInp.placeholder = 'VD: 0 hoặc 1.800.000';
      const addNetErr = doc.createElement('span');
      addNetErr.className = 'ops-help';
      addNetErr.style.color = '#DC2626';
      addNetErr.hidden = true;
      modalVndControllers.push(bindVndMoneyInput(netInp, {
        allowEmpty: true,
        errorEl: addNetErr,
        onValidChange: () => { svcState.unitNetRaw = netInp.value; },
        onError: () => { svcState.unitNetRaw = netInp.value; }
      }));
      netField.append(netLbl, netInp, addNetErr);
      descNetRow.append(descField, netField);

      const emailField = doc.createElement('div');
      emailField.className = 'ops-grid-2';
      emailField.setAttribute('data-modal-email-fields', 'true');

      const initEmailLabels = getSupplierEmailFieldLabels(svcState.serviceType);

      const toFieldWrap = doc.createElement('div');
      toFieldWrap.className = 'ops-field';
      const emailLbl = doc.createElement('label');
      emailLbl.className = 'ops-label';
      emailLbl.setAttribute('data-email-to-label', 'true');
      emailLbl.textContent = initEmailLabels.toLabel;
      const emailInp = doc.createElement('input');
      emailInp.type = 'email';
      emailInp.className = 'ops-input';
      emailInp.setAttribute('data-field', 'bookingEmailTo');
      emailInp.setAttribute('aria-label', initEmailLabels.toLabel);
      emailInp.placeholder = 'Tự điền nếu đã xác minh, hoặc nhập tay';
      emailInp.addEventListener('input', () => { svcState.bookingEmail = emailInp.value.trim().toLowerCase(); });
      toFieldWrap.append(emailLbl, emailInp);

      const ccFieldWrap = doc.createElement('div');
      ccFieldWrap.className = 'ops-field';
      const ccLbl = doc.createElement('label');
      ccLbl.className = 'ops-label';
      ccLbl.setAttribute('data-email-cc-label', 'true');
      ccLbl.textContent = initEmailLabels.ccLabel;
      const ccInp = doc.createElement('input');
      ccInp.type = 'text';
      ccInp.className = 'ops-input';
      ccInp.setAttribute('data-field', 'bookingEmailCc');
      ccInp.setAttribute('aria-label', initEmailLabels.ccLabel);
      ccInp.placeholder = initEmailLabels.isHotel
        ? 'CC đặt phòng phía KS (nhiều email cách nhau dấu ;)'
        : 'CC đặt dịch vụ phía NCC (nhiều email cách nhau dấu ;)';
      ccInp.addEventListener('input', () => { svcState.supplierCcText = ccInp.value; });
      ccInp.addEventListener('blur', () => {
        const formatted = parseDetailSupplierCc(ccInp.value, emailInp.value || svcState.verifiedSupplierEmail).join('; ');
        if (formatted || !ccInp.value.trim()) {
          ccInp.value = formatted;
          svcState.supplierCcText = formatted;
        }
      });
      ccFieldWrap.append(ccLbl, ccInp);

      emailField.append(toFieldWrap, ccFieldWrap);

      const clearModalSupplierDependentFields = () => {
        svcState._supplierSwitchSeq = (Number(svcState._supplierSwitchSeq) || 0) + 1;
        modalRoomSeq += 1;
        svcState.roomLines = [makeModalRoomLine({})];
        svcState.roomOptions = [];
        svcState.roomOptionsLoading = false;
        svcState.roomOptionsError = false;
        svcState.supplierVouchers = [];
        svcState.verifiedSupplierEmail = '';
        svcState.verifiedSupplierCc = [];
        svcState.bookingEmail = '';
        svcState.supplierCcText = '';
        emailInp.value = '';
        ccInp.value = '';
      };

      modalSupPicker = mountOpsSupplierPicker(supHost, {
        doc,
        getSuppliers: () => cachedSuppliers,
        serviceType: svcState.serviceType === 'hotel' ? 'hotel' : '',
        placeholder: 'Tìm tên KS/NCC, địa phương hoặc mã (VD: Sheraton, marriot, KS0012)...',
        confirmSwitchWhenDirty: () => Boolean(
          svcState.bookingEmail
          || svcState.supplierCcText
          || svcState.roomLines.length > 1
          || svcState.roomLines.some((r) => r.roomName.trim() || r.bedType || r.hasExtraBed)
        ),
        onSelectSupplier: (sup, emailInfo) => {
          clearModalSupplierDependentFields();
          svcState.selectedSupplier = sup;
          svcState.supplierCode = String(sup.supplierCode || sup.code || '');
          svcState.facilityId = String(sup.facilityId || sup.hotelId || '');
          svcState.supplierName = String(sup.name || sup.supplierName || '');
          svcState.tempSupplierName = '';
          svcState.isTemporarySupplier = false;
          const info = emailInfo || extractVerifiedSupplierEmails(sup);
          if (info.verified) {
            svcState.verifiedSupplierEmail = info.to;
            svcState.bookingEmail = info.to;
            const cleanCcList = parseDetailSupplierCc(normalizeSupplierCcSemicolonT30(info.ccList, info.to), info.to);
            svcState.verifiedSupplierCc = cleanCcList;
            svcState.supplierCcText = cleanCcList.join('; ');
            emailInp.value = info.to;
            ccInp.value = svcState.supplierCcText;
          }
          loadModalHotelRooms(sup);
        },
        onSelectTemporary: (tempName) => {
          clearModalSupplierDependentFields();
          svcState.selectedSupplier = null;
          svcState.supplierCode = '';
          svcState.facilityId = '';
          svcState.supplierName = tempName;
          svcState.tempSupplierName = tempName;
          svcState.isTemporarySupplier = true;
          svcState.roomLines = [makeModalRoomLine({ isManualRoom: true })];
          renderModalHotelRooms();
        },
        onClear: () => {
          const hadSup = Boolean(svcState.selectedSupplier || svcState.supplierCode || svcState.isTemporarySupplier);
          svcState.selectedSupplier = null;
          svcState.supplierCode = '';
          svcState.facilityId = '';
          svcState.tempSupplierName = '';
          svcState.isTemporarySupplier = false;
          svcState.supplierName = modalSupPicker ? modalSupPicker.input.value.trim() : '';
          if (hadSup) clearModalSupplierDependentFields();
          renderModalHotelRooms();
        }
      });
      attachSupplierPickerQuickClear(modalSupPicker, { readOnly: order?.isLocked === true });

      const syncModalServiceTypeUi = () => {
        const isHot = svcState.serviceType === 'hotel';
        const emailLabels = getSupplierEmailFieldLabels(svcState.serviceType);
        emailLbl.textContent = emailLabels.toLabel;
        emailInp.setAttribute('aria-label', emailLabels.toLabel);
        ccLbl.textContent = emailLabels.ccLabel;
        ccInp.setAttribute('aria-label', emailLabels.ccLabel);
        ccInp.placeholder = emailLabels.isHotel
          ? 'CC đặt phòng phía KS (nhiều email cách nhau dấu ;)'
          : 'CC đặt dịch vụ phía NCC (nhiều email cách nhau dấu ;)';
        descNetRow.hidden = isHot;
        modalHotelRoomsWrap.hidden = !isHot;
        if (modalSupPicker) modalSupPicker.setServiceType(isHot ? 'hotel' : '');
        mountModalDrp();
        if (isHot) {
          if (svcState.selectedSupplier) loadModalHotelRooms(svcState.selectedSupplier);
          else renderModalHotelRooms();
        }
      };

      typeSel.addEventListener('change', () => {
        svcState.serviceType = typeSel.value;
        syncModalServiceTypeUi();
      });

      const btns = doc.createElement('div');
      btns.className = 'ops-action-row';
      const cancelBtn = doc.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'ops-btn ops-btn-outline';
      cancelBtn.textContent = 'Hủy';
      cancelBtn.addEventListener('click', close);

      const saveSvcBtn = doc.createElement('button');
      saveSvcBtn.type = 'button';
      saveSvcBtn.className = 'ops-btn ops-btn-primary';
      saveSvcBtn.textContent = 'Thêm dịch vụ';
      saveSvcBtn.addEventListener('click', async () => {
        const st = modalSupPicker ? modalSupPicker.getState() : { rawText: svcState.supplierName };
        const finalSupName = (svcState.selectedSupplier?.name || svcState.selectedSupplier?.supplierName || st.rawText || svcState.supplierName || '').trim();
        if (!finalSupName) {
          ctx.onToast('Vui lòng nhập tên khách sạn / nhà cung cấp.', 'warn');
          if (modalSupPicker) modalSupPicker.input.focus();
          return;
        }
        const isHot = svcState.serviceType === 'hotel';
        const nights = isHot
          ? Math.max(1, diffCalendarNights(svcState.checkIn, svcState.checkOut) || 1)
          : 1;

        let parsedNonHotelNet = { unitNet: null, netStatus: 'missing', invalid: false };
        let builtRoomLines = [];
        if (isHot) {
          for (const ln of svcState.roomLines) {
            if (ln.qtyInvalid === true || !Number.isSafeInteger(Number(ln.qty)) || Number(ln.qty) <= 0) {
              ctx.onToast('Số phòng phải là số nguyên lớn hơn 0.', 'error');
              return;
            }
            const pNet = parseOptionalNetInput(ln.unitNetRaw || '');
            if (pNet.invalid) {
              ctx.onToast(pNet.message || 'Đơn giá NET hạng phòng chưa đúng định dạng VND.', 'error');
              return;
            }
            const hasEb = Boolean(ln.hasExtraBed && Number(ln.extraBedQty || 0) > 0);
            builtRoomLines.push({
              roomName: String(ln.roomName || '').trim() || 'Hạng phòng tiêu chuẩn',
              qty: Number(ln.qty),
              nights,
              bedType: normalizeDetailBedType(ln.bedType || 'Double'),
              hasExtraBed: hasEb,
              extraBedQty: hasEb ? Math.max(1, Math.min(20, Math.floor(Number(ln.extraBedQty) || 1))) : 0,
              isManualRoom: Boolean(ln.isManualRoom || svcState.roomOptions.length === 0),
              unitNet: pNet.unitNet,
              netStatus: pNet.netStatus
            });
          }
        } else {
          parsedNonHotelNet = parseOptionalNetInput(netInp.value);
          if (parsedNonHotelNet.invalid) {
            ctx.onToast(parsedNonHotelNet.message || 'Đơn giá NET chưa đúng định dạng số nguyên VND.', 'error');
            netInp.focus();
            return;
          }
        }

        const totalRooms = isHot
          ? Math.max(1, builtRoomLines.reduce((s, r) => s + r.qty, 0))
          : svcState.qty;
        const manualEmail = emailInp.value.trim().toLowerCase();
        const bookingEmailOverride = manualEmail && manualEmail !== svcState.verifiedSupplierEmail.toLowerCase()
          ? manualEmail
          : '';
        const supplierCc = parseDetailSupplierCc(ccInp.value, manualEmail || svcState.verifiedSupplierEmail);
        const tempSupName = !svcState.supplierCode ? (svcState.tempSupplierName || finalSupName) : '';
        const modalChildAgesRes = evaluateChildAgesInput({
          children: svcState.children,
          rawInput: modalChildAgesInp.value,
          checkIn: svcState.checkIn
        });
        if (!modalChildAgesRes.ok) {
          ctx.onToast(modalChildAgesRes.errors[0] || 'Tuổi bé / Ngày sinh chưa hợp lệ.', 'error');
          modalChildAgesInp.focus();
          return;
        }

        const newItem = {
          serviceType: svcState.serviceType,
          supplierCode: svcState.supplierCode,
          facilityId: svcState.facilityId || '',
          supplierName: finalSupName,
          tempSupplierName: tempSupName,
          supplierPendingMapping: Boolean(!svcState.supplierCode && tempSupName),
          title: finalSupName,
          checkIn: svcState.checkIn,
          checkOut: svcState.checkOut || svcState.checkIn,
          nights,
          adults: svcState.adults,
          children: svcState.children,
          ...applyChildAgesResultToPayload({}, modalChildAgesRes, svcState.children),
          infants: svcState.infants,
          roomsCount: totalRooms,
          roomSummary: isHot
            ? (builtRoomLines.map((r) => r.roomName).filter(Boolean).join(', ') || finalSupName)
            : (svcState.roomName || finalSupName),
          verifiedSupplierEmail: svcState.verifiedSupplierEmail,
          bookingEmailOverride,
          bookingCcOverride: supplierCc,
          supplierCc,
          supplierNote: svcState.supplierNote,
          roomLines: builtRoomLines,
          surcharges: [],
          netAmount: isHot ? undefined : parsedNonHotelNet.unitNet,
          netStatus: isHot ? undefined : parsedNonHotelNet.netStatus
        };

        saveSvcBtn.disabled = true;
        saveSvcBtn.textContent = 'Đang thêm...';
        try {
          if (order.isLocked === true || isPersonaReadOnlyActor()) {
            throw new Error('Đơn đã khóa sổ — không thể thêm dịch vụ.');
          }
          await saveItemWithReceivableCheck(newItem, {
            isNew: true,
            onBeforeCancel: () => {
              saveSvcBtn.disabled = false;
              saveSvcBtn.textContent = 'Thêm dịch vụ';
            },
            onSaved: () => {
              close();
              ctx.onToast(`Đã thêm dịch vụ "${finalSupName}" (Chưa gửi email).`, 'success');
            }
          });
        } catch (err) {
          ctx.onToast(err?.message || 'Không thể thêm dịch vụ.', 'error');
          saveSvcBtn.disabled = false;
          saveSvcBtn.textContent = 'Thêm dịch vụ';
        }
      });

      btns.append(cancelBtn, saveSvcBtn);
      form.append(typeField, supField, dateField, modalPaxGrid, modalChildAgesField, modalHotelRoomsWrap, descNetRow, emailField, btns);
      modal.append(head, hint, form);
      syncModalServiceTypeUi();
    });
  }

  async function fetchDetail({ skipAutoSync = false } = {}) {
    if (!orderCode) {
      wrap.innerHTML = '';
      const err = doc.createElement('div');
      err.className = 'ops-alert ops-alert-red';
      err.textContent = 'Không tìm thấy mã đơn nội bộ.';
      wrap.appendChild(err);
      return;
    }
    try {
      const res = await ctx.client.getOrderDetail(orderCode);
      if (destroyed) return;
      order = res?.order || res?.data?.order || res?.data || null;
      const rawItems = Array.isArray(res?.items)
        ? res.items
        : (Array.isArray(res?.orderItems) ? res.orderItems : (Array.isArray(res?.data?.items) ? res.data.items : []));
      items = rawItems.map((it, i) => ({
        ...it,
        itemId: it.itemId || it.id || `item_${String(i + 1).padStart(2, '0')}`,
        childAgesText: normalizeChildAgesText(it.childAgesText ?? it.childAges ?? ''),
        childAgesRaw: String(it.childAgesRaw ?? '').trim()
          ? String(it.childAgesRaw)
          : normalizeChildAgesText(it.childAgesText ?? it.childAges ?? ''),
        roomLines: Array.isArray(it.roomLines)
          ? (String(it.serviceType || 'hotel').toLowerCase() === 'hotel'
            ? collapseLegacyFlatRoomLinesToCategoryBlocks(
              it.roomLines.map((l) => (l && typeof l === 'object'
                ? {
                  ...l,
                  extraBed: l.extraBed === true || l.hasExtraBed === true || Number(l.extraBedQty || l.extraBedCount || 0) > 0,
                  extraBedCount: Number(l.extraBedCount ?? l.extraBedQty ?? 0) || 0
                }
                : l))
            )
            : it.roomLines
          ).map((l) => {
            const isHotIt = String(it.serviceType || 'hotel').toLowerCase() === 'hotel';
            const serviceDefaultNights = Math.max(1, Number(it.nights) || diffCalendarNights(it.checkIn, it.checkOut) || 1);
            const rawLineNights = Number(l.nights);
            const lineNightsVal = Number.isFinite(rawLineNights) && rawLineNights >= 1
              ? Math.floor(rawLineNights)
              : (isHotIt ? serviceDefaultNights : 1);
            const cleanConfigs = isHotIt
              ? normalizeBedConfigsForRoomLine(l).map((c) => ({ qty: c.qty, bedType: c.bedType, extraBed: Boolean(c.extraBed) }))
              : null;
            const hasEb = isHotIt && cleanConfigs
              ? cleanConfigs.some((c) => c.extraBed === true)
              : Boolean(l.hasExtraBed === true || Number(l.extraBedQty || 0) > 0);
            const ebQty = isHotIt && cleanConfigs
              ? (hasEb ? Math.min(20, cleanConfigs.reduce((acc, c) => acc + (c.extraBed ? c.qty : 0), 0)) : 0)
              : (hasEb ? Math.max(1, Math.min(20, Math.floor(Number(l.extraBedQty) || 1))) : 0);
            return {
              ...l,
              nights: lineNightsVal,
              ...(isHotIt && lineNightsVal !== serviceDefaultNights ? { nightsDirty: true } : {}),
              bedType: cleanConfigs?.[0]?.bedType || normalizeDetailBedType(l.bedType || l.bedPreference || ''),
              ...(cleanConfigs ? { bedConfigs: cleanConfigs, extraBed: hasEb } : {}),
              hasExtraBed: hasEb,
              extraBedQty: ebQty,
              isManualRoom: Boolean(l.isManualRoom === true)
            };
          })
          : [],
        surcharges: Array.isArray(it.surcharges) ? it.surcharges.map((s) => ({ ...s })) : [],
        uncFiles: Array.isArray(it.uncFiles) ? it.uncFiles : []
      }));
      uncAlerts = Array.isArray(res?.uncAlerts) ? res.uncAlerts : [];
      paymentSchedules = Array.isArray(res?.paymentSchedules)
        ? res.paymentSchedules
        : (Array.isArray(order?.paymentSchedules) ? order.paymentSchedules : []);
      creditOffsetProposals = Array.isArray(res?.creditOffsetProposals)
        ? res.creditOffsetProposals
        : (Array.isArray(order?.creditOffsetProposals)
            ? order.creditOffsetProposals
            : (Array.isArray(order?.pendingCreditOffsets) ? order.pendingCreditOffsets : []));
      if (!order) throw new Error('Không tìm thấy dữ liệu đơn hàng.');
      if (!accountingNoteDirty) {
        accountingNoteDraft = String(order.accountingNote || '');
      }
      if (!customerInlineDirty) {
        customerInlineDraft = initCustomerDraftFromOrderM02(order);
        customerInlineDraftOrderCode = order.orderCode;
      }
      proposeDueDraft.dueDate = String(order.proposedPaymentDueDate || '').slice(0, 10);
      proposeDueDraft.note = String(order.proposedPaymentDueNote || '');
      if (res?.vatRequest || order.vatRequest || order.invoiceRequest) {
        const vr = res?.vatRequest || order.vatRequest || order.invoiceRequest;
        inlineVatState.requestId = String(vr.requestId || vr.reqId || vr.id || '').trim();
        inlineVatState.status = String(vr.status || vr.vatStatus || order.invoiceStatus || '').trim().toLowerCase();
        inlineVatState.lockVersion = Math.max(0, Math.floor(Number(vr.lockVersion) || 0));
        inlineVatState.buyerType = normalizeVatBuyerType(vr.buyerType || order.invoiceBuyerType);
        inlineVatState.taxCode = String(vr.taxCode || '').trim();
        inlineVatState.companyName = String(vr.companyName || vr.buyerName || '').trim();
        inlineVatState.companyAddress = String(vr.companyAddress || '').trim();
        inlineVatState.buyerEmail = String(vr.buyerEmail || '').trim();
        const rawVrAmt = vr.requestedAmount ?? vr.requestedInvoiceAmount ?? vr.totalAmount;
        if (rawVrAmt !== null && rawVrAmt !== undefined && rawVrAmt !== '' && Number.isFinite(Number(rawVrAmt)) && Number(rawVrAmt) > 0) {
          inlineVatState.requestedAmount = String(Math.round(Number(rawVrAmt)));
          inlineVatState.requestedAmountDirty = true;
        }
        inlineVatState.note = String(vr.note || '').trim();
        inlineVatState.invoiceNumber = String(vr.invoiceNumber || order.invoiceNumber || '').trim();
        inlineVatLoaded = true;
      } else {
        inlineVatState.buyerType = normalizeVatBuyerType(order.invoiceBuyerType);
        inlineVatState.status = String(order.invoiceStatus || order.vatStatus || '').trim().toLowerCase();
        inlineVatState.invoiceNumber = String(order.invoiceNumber || '').trim();
      }
      renderAll();
      fetchComments({ markRead: commentsOpen });
      fetchLinkedVouchers();
      if (!skipAutoSync) {
        maybeAutoSyncSupplierRepliesInBackground();
      }
    } catch (err) {
      if (destroyed) return;
      wrap.innerHTML = '';
      const errBox = doc.createElement('div');
      errBox.className = 'ops-alert ops-alert-red';
      errBox.textContent = `Không thể tải chi tiết đơn ${orderCode}: ${err?.message || 'Lỗi kết nối'}`;
      const backBtn = doc.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'ops-btn ops-btn-outline';
      backBtn.append(createDetailSvgIcon(doc, 'back'), doc.createTextNode('Về danh sách đơn'));
      backBtn.addEventListener('click', () => ctx.navigate('orders'));
      wrap.append(errBox, backBtn);
    }
  }

  if (!cachedSuppliers.length && ctx.client && typeof ctx.client.listSuppliers === 'function') {
    ctx.client.listSuppliers({ limit: 400 }).then((res) => {
      if (destroyed) return;
      const list = Array.isArray(res?.suppliers) ? res.suppliers : [];
      if (list.length) {
        cachedSuppliers = list;
        if (ctx.state && typeof ctx.state === 'object') ctx.state.suppliersCache = list;
        if (order && !activeModalEl) renderAll();
      }
    }).catch(() => null);
  }

  if (typeof ctx.ensureCatalogHotelsLoaded === 'function') {
    Promise.resolve(ctx.ensureCatalogHotelsLoaded()).then(() => {
      if (destroyed || !order || activeModalEl) return;
      const activeEl = doc.activeElement;
      const typingInCard = Boolean(activeEl && wrap.contains(activeEl) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName));
      if (!typingInCard) renderAll();
    }).catch(() => null);
  }

  fetchDetail();

  return () => {
    destroyed = true;
    if (hostEl && hostEl.classList) hostEl.classList.remove('is-wide-detail');
    destroyVndControllers(vndControllers);
    destroyInlineDrps();
    destroyActiveInlineQr();
    if (activeCustomerPickerHandle) {
      try { activeCustomerPickerHandle.destroy(); } catch (_) {}
      activeCustomerPickerHandle = null;
    }
    closeModal();
    closeCardMenu();
    doc.removeEventListener('click', onDocClickCloseMenu);
    doc.removeEventListener('keydown', onDocKeydownCloseMenu);
    if (win && typeof win.removeEventListener === 'function') {
      win.removeEventListener('resize', onViewportResize);
    }
  };
}
