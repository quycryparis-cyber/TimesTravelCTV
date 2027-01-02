/**
 * Times Travel CTV v6.8.8 — OpsOrderListView (src/views/ops/OpsOrderListView.js)
 * Role-based Order List matching approved IMG_13 (Mobile 3 roles), IMG_15 (Desktop 1-row 3 roles),
 * IMG_16 (One-click full filter panel + removable chips), Issue #8 (OpsPaginationBar), Issue #4 (Be Vietnam Pro):
 *  - Sales mobile & desktop: "Đơn của tôi", never repeats own name, never shows Đã chi/Thực chi or Duyệt/K.duyệt
 *  - Manager mobile & desktop: "Danh sách đơn", shows VP - Tên Sales, highlights Lợi nhuận, view-only approval status
 *  - Accountant mobile & desktop: "Danh sách đơn", shows VP - Tên Sales, Đã chi, highlights Còn phải thu, Bình luận + Duyệt/K.duyệt (locked when isPersonaReadOnly)
 *  - Persists filters, pageSize & scroll position across navigation to Order Detail and back
 *  - 0 Emoji Unicode, 0 external CDN, strictly follows OPS_UI_CONTRACT_VER = '1.0'
 */

import { OPS_UI_CONTRACT_VER, OPS_UI_EVENTS } from '../../utils/OpsClient.js';
import { mountDateRangePicker } from '../../utils/DateRangePicker.js';
import {
  createOpsPageSizeState,
  renderOpsPageSizeBar,
  renderOpsLoadMoreButton
} from '../../utils/OpsPaginationBar.js';
import {
  canOpenOrderPaymentQrUi,
  openOrderPaymentQrModal
} from '../../utils/OpsVietQr.js';
import {
  resolveOrderVatBadgeState as resolveOrderVatBadgeStateShared,
  isTaxAccountantActorUi,
  resolveVatOpenQueueBucket,
  parseVndDots,
  renderVatQuickViewModal
} from '../../utils/OpsVatShared.js';
import { coerceAccountingNumberCell } from '../../utils/OpsXlsxBuilder.js';

export const OPS_ORDER_LIST_CONTRACT_VER = OPS_UI_CONTRACT_VER;

// v6.11.62 (Thẻ 35 M35.15 & M35.17): Canonical 6 customer sources (NO 'all' as a source!)
export const ORDER_CUSTOMER_SOURCES_6_T35 = Object.freeze([
  Object.freeze({ key: 'company', label: 'Nguồn công ty' }),
  Object.freeze({ key: 'personal', label: 'Nguồn cá nhân' }),
  Object.freeze({ key: 'online_web', label: 'Nguồn online (từ Web)' }),
  Object.freeze({ key: 'tiktok', label: 'Nguồn TikTok' }),
  Object.freeze({ key: 'fanpage', label: 'Nguồn Fanpage' }),
  Object.freeze({ key: 'zalo_oa', label: 'Nguồn Zalo OA' })
]);

export const ORDER_CUSTOMER_SOURCE_LABELS_T35 = Object.freeze({
  company: 'Nguồn công ty',
  personal: 'Nguồn cá nhân',
  online_web: 'Nguồn online (từ Web)',
  tiktok: 'Nguồn TikTok',
  fanpage: 'Nguồn Fanpage',
  zalo_oa: 'Nguồn Zalo OA'
});

export const ORDER_CUSTOMER_SOURCE_FILTER_OPTIONS = Object.freeze([
  Object.freeze({ value: '', label: 'Tất cả' }),
  ...ORDER_CUSTOMER_SOURCES_6_T35.map((s) => Object.freeze({ value: s.key, label: s.label }))
]);

/**
 * Strict customerSource key normalizer (M35.15 / M35.17):
 * NEVER auto-assigns 'personal' for legacy empty/null/undefined/'all' orders.
 */
export function getStrictOrderCustomerSourceKey(raw) {
  const s = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || s === 'all' || s === 'tat ca' || s === 'outside_web' || s === 'ngoai_web' || s === 'ngoai web') {
    return '';
  }
  if (s === 'company' || s === 'nguon cong ty' || s === 'cong ty' || s === 'nguon_cong_ty') return 'company';
  if (s === 'personal' || s === 'nguon ca nhan' || s === 'ca nhan' || s === 'nguon_ca_nhan') return 'personal';
  if (
    s === 'online_web'
    || s === 'online (tu web)'
    || s === 'nguon online (tu web)'
    || s === 'nguon online'
    || s === 'web'
    || s === 'ctv_web'
    || s === 'tu web'
  ) {
    return 'online_web';
  }
  if (s === 'tiktok' || s === 'nguon tiktok' || s === 'tik tok') return 'tiktok';
  if (s === 'fanpage' || s === 'nguon fanpage' || s === 'facebook' || s === 'fb') return 'fanpage';
  if (s === 'zalo_oa' || s === 'zalo oa' || s === 'nguon zalo oa' || s === 'zalo') return 'zalo_oa';
  return '';
}

export function resolveOrderCustomerSourceDisplay(order = {}) {
  const key = getStrictOrderCustomerSourceKey(
    order?.customerSource || order?.customerSourceLabel || order?.sourceChannel || ''
  );
  if (!key) return { key: '', label: '' };
  return { key, label: ORDER_CUSTOMER_SOURCE_LABELS_T35[key] || '' };
}

let ctvRequestsViewModCache = null;
let ctvRequestsViewModPromise = null;
function ensureCtvRequestsViewMod() {
  if (ctvRequestsViewModCache) return Promise.resolve(ctvRequestsViewModCache);
  if (!ctvRequestsViewModPromise) {
    ctvRequestsViewModPromise = import('./OpsCtvRequestsView.js').then((mod) => {
      ctvRequestsViewModCache = mod;
      return mod;
    });
  }
  return ctvRequestsViewModPromise;
}

// v6.8.42 (T21-M08, M10, M11): Local browser-safe mirrors of functions/_lib/opsSchema.js contracts
export const SALES_EXPORT_14_COLUMNS = Object.freeze([
  Object.freeze({ key: 'orderCode', header: 'Mã nội bộ', align: 'left', width: 16 }),
  Object.freeze({ key: 'supplierSummary', header: 'Khách sạn/NCC', align: 'left', width: 26 }),
  Object.freeze({ key: 'supplierCodeRef', header: 'CODE', align: 'left', width: 15 }),
  Object.freeze({ key: 'guestRepName', header: 'Tên KH', align: 'left', width: 20 }),
  Object.freeze({ key: 'checkIn', header: 'Check-in', align: 'center', width: 12, type: 'date' }),
  Object.freeze({ key: 'checkOut', header: 'Check-out', align: 'center', width: 12, type: 'date' }),
  Object.freeze({ key: 'totalReceivableVnd', header: 'Tổng thu', align: 'right', width: 14, type: 'number' }),
  Object.freeze({ key: 'totalPayableVnd', header: 'Tổng chi', align: 'right', width: 14, type: 'number' }),
  Object.freeze({ key: 'profitVnd', header: 'Lợi nhuận', align: 'right', width: 14, type: 'number' }),
  Object.freeze({ key: 'estimatedCommissionDisplay', header: 'Hoa hồng dự kiến', align: 'right', width: 16, type: 'number' }),
  Object.freeze({ key: 'remainingReceivableVnd', header: 'Còn nợ', align: 'right', width: 14, type: 'number' }),
  Object.freeze({ key: 'buyerDisplayName', header: 'CTV/Đại lý/Khách lẻ', align: 'left', width: 22 }),
  Object.freeze({ key: 'customerSource', header: 'Nguồn khách', align: 'left', width: 15 }),
  Object.freeze({ key: 'bookingDate', header: 'Ngày đặt', align: 'center', width: 13, type: 'date' })
]);

export const SALES_EXPORT_FORBIDDEN_COLUMNS = Object.freeze([
  'SĐT',
  'Email',
  'Nhóm khách',
  'Nhóm/Thị trường',
  'Ghi chú',
  'Người tạo',
  'Nhân viên Điều hành',
  'Thực thu',
  'Thực chi',
  'Còn phải chi',
  'Số lượng',
  'Đêm phòng',
  'Hạng phòng'
]);

export function normalizeSupplierCodesList(raw) {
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

export function formatSupplierCodesDisplay(raw) {
  return normalizeSupplierCodesList(raw).join(', ');
}

export function resolveOrderVatBadgeState(order = {}) {
  return resolveOrderVatBadgeStateShared(order);
}

export function resolveOrderQrBadgeState(order = {}) {
  if (!order || typeof order !== 'object') {
    return { visible: false, variant: '', label: '', title: '', bg: '', color: '', border: '' };
  }
  const qrAmt = Math.max(0, Math.round(Number(order.dynamicQrReceivedTotal) || 0));
  const arAmt = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const normalAmt = Math.max(0, arAmt - qrAmt);
  const tag = String(order.paymentMethodTag || '').trim().toLowerCase();
  const hasQr = qrAmt > 0 || order.hasQrPayment === true || tag === 'qr_tingee' || tag === 'mixed_qr_and_transfer';
  const hasNormal = normalAmt > 0 || order.hasNormalTransferPayment === true || tag === 'mixed_qr_and_transfer' || (arAmt > 0 && !hasQr);
  const ptNote = order.qrPointAwarded === true ? ' · Đã cộng +1 điểm QR' : '';

  if (hasQr && hasNormal) {
    return {
      visible: true,
      variant: 'mixed_qr_and_transfer',
      label: 'QR + CK thường',
      title: `Thanh toán hỗn hợp (tách riêng từng giao dịch, không cộng trùng): QR Tingee ${qrAmt.toLocaleString('vi-VN')}đ + CK thường ${normalAmt.toLocaleString('vi-VN')}đ${ptNote}`,
      bg: '#fef3c7',
      color: '#92400e',
      border: '#f59e0b'
    };
  }
  if (hasQr) {
    return {
      visible: true,
      variant: 'qr_tingee',
      label: 'QR Tingee',
      title: `Thu qua VietQR động Tingee: ${qrAmt.toLocaleString('vi-VN')}đ${ptNote}`,
      bg: '#d1fae5',
      color: '#065f46',
      border: '#34d399'
    };
  }
  if (hasNormal) {
    return {
      visible: true,
      variant: 'bank_transfer',
      label: 'CK thường',
      title: `Chuyển khoản thường: ${normalAmt.toLocaleString('vi-VN')}đ (0 điểm QR)`,
      bg: '#f1f5f9',
      color: '#475569',
      border: '#cbd5e1'
    };
  }
  return { visible: false, variant: '', label: '', title: '', bg: '', color: '', border: '' };
}

export function computeQrOrderStats(orders = []) {
  const bySales = new Map();
  const byBranch = new Map();
  const byMonth = new Map();
  let qrOrdersCount = 0;
  let mixedOrdersCount = 0;
  let qrAmountTotal = 0;
  let qrPointsTotal = 0;

  for (const ord of (Array.isArray(orders) ? orders : [])) {
    if (!ord || ord.isDeleted === true || ord.status === 'deleted' || ord.status === 'cancelled') continue;
    const info = resolveOrderQrBadgeState(ord);
    if (info.variant !== 'qr_tingee' && info.variant !== 'mixed_qr_and_transfer') continue;
    qrOrdersCount += 1;
    if (info.variant === 'mixed_qr_and_transfer') mixedOrdersCount += 1;
    const qrAmt = Math.max(0, Math.round(Number(ord.dynamicQrReceivedTotal) || 0));
    const pt = ord.qrPointAwarded === true ? 1 : 0;
    qrAmountTotal += qrAmt;
    qrPointsTotal += pt;

    const salesKey = String(ord.salesEmail || ord.salesStaffId || ord.salesName || 'Chưa gán Sales').trim();
    const salesLabel = String(ord.salesName || ord.salesEmail || ord.salesStaffId || 'Chưa gán Sales').trim();
    const sRec = bySales.get(salesKey) || { key: salesKey, label: salesLabel, count: 0, amountVnd: 0, points: 0 };
    sRec.count += 1;
    sRec.amountVnd += qrAmt;
    sRec.points += pt;
    bySales.set(salesKey, sRec);

    const brLabel = String(ord.branch || ord.branchCode || 'Chưa phân VP').trim() || 'Chưa phân VP';
    const bRec = byBranch.get(brLabel) || { key: brLabel, label: brLabel, count: 0, amountVnd: 0, points: 0 };
    bRec.count += 1;
    bRec.amountVnd += qrAmt;
    bRec.points += pt;
    byBranch.set(brLabel, bRec);

    const monthKey = String(ord.bookedDate || ord.createdAt || ord.checkIn || '').slice(0, 7) || 'Khác';
    const mRec = byMonth.get(monthKey) || { key: monthKey, label: monthKey, count: 0, amountVnd: 0, points: 0 };
    mRec.count += 1;
    mRec.amountVnd += qrAmt;
    mRec.points += pt;
    byMonth.set(monthKey, mRec);
  }

  return {
    qrOrdersCount,
    mixedOrdersCount,
    qrAmountTotal,
    qrPointsTotal,
    bySales: Array.from(bySales.values()).sort((a, b) => b.count - a.count || b.amountVnd - a.amountVnd),
    byBranch: Array.from(byBranch.values()).sort((a, b) => b.count - a.count || b.amountVnd - a.amountVnd),
    byMonth: Array.from(byMonth.values()).sort((a, b) => b.key.localeCompare(a.key))
  };
}

export function resolveOrderCancelDisplayState(order = {}) {
  const status = String(order?.status || '').trim().toLowerCase();
  const cancelReq = String(order?.cancelRequestStatus || '').trim().toLowerCase();
  const items = Array.isArray(order?.items) ? order.items : [];
  const activeItems = items.filter((it) => it && String(it.itemStatus || '').toLowerCase() !== 'cancelled');
  const cancelledItems = items.filter((it) => it && String(it.itemStatus || '').toLowerCase() === 'cancelled');

  if (status === 'cancelled' || (items.length > 0 && activeItems.length === 0 && cancelledItems.length > 0)) {
    return {
      tone: 'red',
      rowClass: 'is-cancel-approved',
      badgeLabel: 'ĐÃ HỦY',
      badgeBg: '#FEE2E2',
      badgeColor: '#B91C1C',
      badgeBorder: '#DC2626',
      leftBorderColor: '#9F1239',
      rowBg: '#FEF2F2',
      isApprovedCancelled: true,
      isPendingCancel: false,
      isPartialCancelled: false
    };
  }
  if (cancelReq === 'pending_approval' || cancelReq === 'pending' || order?.hasPendingCancelRequest === true) {
    return {
      tone: 'amber',
      rowClass: 'is-cancel-pending',
      badgeLabel: 'CHỜ DUYỆT HỦY',
      badgeBg: '#FEF3C7',
      badgeColor: '#B45309',
      badgeBorder: '#F59E0B',
      leftBorderColor: '#D97706',
      rowBg: '#FFFBEB',
      isApprovedCancelled: false,
      isPendingCancel: true,
      isPartialCancelled: false
    };
  }
  if (status === 'partially_cancelled' || (cancelledItems.length > 0 && activeItems.length > 0)) {
    return {
      tone: 'orange',
      rowClass: 'is-cancel-partial',
      badgeLabel: 'HỦY MỘT PHẦN',
      badgeBg: '#FFEDD5',
      badgeColor: '#C2410C',
      badgeBorder: '#F97316',
      leftBorderColor: '#9F1239',
      desktopLeftBorderColor: '#C2410C',
      rowBg: '#FFF7ED',
      isApprovedCancelled: false,
      isPendingCancel: false,
      isPartialCancelled: true
    };
  }
  return {
    tone: 'none',
    rowClass: '',
    badgeLabel: '',
    badgeBg: '',
    badgeColor: '',
    badgeBorder: '',
    leftBorderColor: '',
    rowBg: '',
    isApprovedCancelled: false,
    isPendingCancel: false,
    isPartialCancelled: false
  };
}

export function resolveOrderCommentBadgeState(order = {}) {
  const editSt = String(order?.editRequestState || '').trim().toLowerCase();
  const commentCount = Math.max(0, Number(order?.commentCount ?? order?.commentsCount) || 0);
  const unreadCount = Math.max(
    0,
    Number(order?.unreadCommentsCount ?? order?.unreadCommentCount ?? order?.newCommentsCount ?? order?.newCommentCount) || 0
  );
  const openReqCount = Math.max(0, Number(order?.openEditRequestCount ?? order?.needFixCount) || 0);
  const hasUnread = order?.hasUnreadComments === true
    || order?.hasNewComments === true
    || unreadCount > 0;
  const displayCount = Math.max(unreadCount, commentCount, openReqCount, editSt === 'open' ? 1 : 0);
  const hasNewComment = Boolean(hasUnread || unreadCount > 0 || commentCount > 0 || openReqCount > 0 || editSt === 'open');
  return {
    hasUnread,
    hasNewComment,
    unreadCount,
    commentCount,
    openReqCount,
    displayCount,
    badgeText: unreadCount > 0 ? String(unreadCount) : (displayCount > 0 ? String(displayCount) : (hasUnread ? 'Mới' : ''))
  };
}

export const KTTT_ORDER_MENU_ITEMS_UI = Object.freeze([
  Object.freeze({ id: 'schedule_payment', action: 'schedule-payment', label: 'Đặt lịch thanh toán', sublabel: 'Theo hạn NCC' }),
  Object.freeze({ id: 'propose_credit_offset', action: 'propose-credit-offset', label: 'Đề xuất cấn trừ', sublabel: 'Kế toán tổng hợp duyệt' }),
  Object.freeze({ id: 'view_documents', action: 'view-documents', label: 'Xem chứng từ', sublabel: 'Theo quyền' })
]);

export const DESKTOP_ORDER_LIST_TABLE_CONTENT_WIDTH_PX = 1316;
export const DESKTOP_ORDER_LIST_TABLE_FRAME_WIDTH_PX = 1318;
export const DESKTOP_ORDER_LIST_TABLE_1280_CONTENT_WIDTH_PX = 1238;
export const DESKTOP_ORDER_LIST_TABLE_1280_FRAME_WIDTH_PX = 1240;

export const FILTER_V2_PAYMENT_SOURCE_OPTIONS = Object.freeze([
  Object.freeze({ value: 'company', label: 'TK Công ty' }),
  Object.freeze({ value: 'pl', label: 'TK PL' }),
  Object.freeze({ value: 'nts', label: 'TK NTS' }),
  Object.freeze({ value: 'other', label: 'Nguồn khác' })
]);

export const FILTER_V2_COLLECTION_METHOD_OPTIONS = Object.freeze([
  Object.freeze({ value: '', label: 'Tất cả' }),
  Object.freeze({ value: 'bank_transfer', label: 'Chuyển khoản thường' }),
  Object.freeze({ value: 'qr_code', label: 'QR code' }),
  Object.freeze({ value: 'cash', label: 'Tiền mặt' }),
  Object.freeze({ value: 'other', label: 'Hình thức khác' })
]);

export const FILTER_V2_COMMISSION_STATUS_OPTIONS = Object.freeze([
  Object.freeze({ value: '', label: 'Tất cả' }),
  Object.freeze({ value: 'pending', label: 'Chờ duyệt' }),
  Object.freeze({ value: 'approved', label: 'Đã duyệt' }),
  Object.freeze({ value: 'rejected', label: 'Không duyệt' })
]);

export const FILTER_V2_CUSTOMER_PAY_OPTIONS = Object.freeze([
  Object.freeze({ value: '', label: 'Tất cả' }),
  Object.freeze({ value: 'unpaid', label: 'Chưa thu' }),
  Object.freeze({ value: 'partial', label: 'Thu một phần' }),
  Object.freeze({ value: 'paid', label: 'Đã thu đủ' })
]);

export const FILTER_V2_SUPPLIER_PAY_OPTIONS = Object.freeze([
  Object.freeze({ value: '', label: 'Tất cả' }),
  Object.freeze({ value: 'unpaid', label: 'Chưa chi' }),
  Object.freeze({ value: 'partial', label: 'Chi một phần' }),
  Object.freeze({ value: 'paid', label: 'Đã chi đủ' })
]);

export const FILTER_V2_VAT_OPTIONS = Object.freeze([
  Object.freeze({ value: '', label: 'Tất cả' }),
  Object.freeze({ value: 'requested', label: 'Có yêu cầu' }),
  Object.freeze({ value: 'not_requested', label: 'Không yêu cầu' })
]);

const FILTER_TAX_VAT_STATUS_OPTIONS = Object.freeze([
  Object.freeze({ value: '', label: 'Tất cả trạng thái VAT' }),
  Object.freeze({ value: 'unrequested', label: 'Chưa yêu cầu' }),
  Object.freeze({ value: 'unaccepted', label: 'Chờ tiếp nhận' }),
  Object.freeze({ value: 'sales_updated', label: 'Sales đã bổ sung' }),
  Object.freeze({ value: 'processing', label: 'Đang xử lý' }),
  Object.freeze({ value: 'waiting_sales', label: 'Chờ Sales' }),
  Object.freeze({ value: 'unissued', label: 'Chưa xuất (mọi trạng thái mở)' }),
  Object.freeze({ value: 'issued', label: 'Đã xuất VAT' })
]);

const FILTER_TAX_TARGET_OPTIONS = Object.freeze([
  Object.freeze({ value: '', label: 'Tất cả đối tượng xuất' }),
  Object.freeze({ value: 'company', label: 'Công ty (có MST)' }),
  Object.freeze({ value: 'individual', label: 'Cá nhân / Khách lẻ' })
]);

const FILTER_TAX_AMOUNT_BASIS_OPTIONS = Object.freeze([
  Object.freeze({ value: 'totalReceivable', label: 'Theo Tổng thu khách' }),
  Object.freeze({ value: 'requestedInvoiceAmount', label: 'Theo Tiền yêu cầu VAT' })
]);

const FILTER_TAX_SERVICE_TYPE_OPTIONS = Object.freeze([
  Object.freeze({ value: '', label: 'Tất cả loại dịch vụ' }),
  Object.freeze({ value: 'hotel', label: 'Khách sạn / Resort' }),
  Object.freeze({ value: 'ticket', label: 'Vé vui chơi' }),
  Object.freeze({ value: 'tour', label: 'Tour / Landtour' }),
  Object.freeze({ value: 'retail', label: 'Dịch vụ lẻ' })
]);

const FILTER_TAX_BRANCH_OPTIONS = Object.freeze([
  Object.freeze({ value: '', label: 'Tất cả văn phòng' }),
  Object.freeze({ value: 'HQ', label: 'Trụ sở' }),
  Object.freeze({ value: 'VPHN', label: 'Hà Nội' }),
  Object.freeze({ value: 'VPĐN', label: 'Đà Nẵng' }),
  Object.freeze({ value: 'VPPT', label: 'Phú Thọ' }),
  Object.freeze({ value: 'ONLINE', label: 'Online' })
]);

export const DESKTOP_ORDER_LIST_COLUMNS_BY_PRESET = Object.freeze({
  // T30-M08 (M08-01, 1366x768): KTTH (NV005) & Founder — 220 | 166 | 145 | 210 | 210 | 126 | 195 | 44 = 1316px
  accountant_general: Object.freeze([
    Object.freeze({ key: 'order', label: 'Mã đơn / Dịch vụ', cls: 'is-order', widthPx: 220, width: '16.72%' }),
    Object.freeze({ key: 'stay_code', label: 'CI \u2013 CO / CODE', cls: 'is-stay', widthPx: 166, width: '12.61%' }),
    Object.freeze({ key: 'office_sales', label: 'NVPT', cls: 'is-staff', widthPx: 145, width: '11.02%' }),
    Object.freeze({ key: 'receivable_stack', label: 'Thu khách', cls: 'is-fin-stack', widthPx: 210, width: '15.96%' }),
    Object.freeze({ key: 'payable_stack', label: 'Chi NCC', cls: 'is-fin-stack', widthPx: 210, width: '15.96%' }),
    Object.freeze({ key: 'profit', label: 'Lợi nhuận', cls: 'is-num is-profit-col', widthPx: 126, width: '9.57%' }),
    Object.freeze({ key: 'status_actions', label: 'Duyệt hoa hồng', cls: 'is-status-act', widthPx: 195, width: '14.82%' }),
    Object.freeze({ key: 'row_actions', label: '', ariaLabel: 'Thao tác', cls: 'is-more-col', widthPx: 44, width: '3.34%' })
  ]),
  founder: Object.freeze([
    Object.freeze({ key: 'order', label: 'Mã đơn / Dịch vụ', cls: 'is-order', widthPx: 220, width: '16.72%' }),
    Object.freeze({ key: 'stay_code', label: 'CI \u2013 CO / CODE', cls: 'is-stay', widthPx: 166, width: '12.61%' }),
    Object.freeze({ key: 'office_sales', label: 'NVPT', cls: 'is-staff', widthPx: 145, width: '11.02%' }),
    Object.freeze({ key: 'receivable_stack', label: 'Thu khách', cls: 'is-fin-stack', widthPx: 210, width: '15.96%' }),
    Object.freeze({ key: 'payable_stack', label: 'Chi NCC', cls: 'is-fin-stack', widthPx: 210, width: '15.96%' }),
    Object.freeze({ key: 'profit', label: 'Lợi nhuận', cls: 'is-num is-profit-col', widthPx: 126, width: '9.57%' }),
    Object.freeze({ key: 'status_actions', label: 'Duyệt hoa hồng', cls: 'is-status-act', widthPx: 195, width: '14.82%' }),
    Object.freeze({ key: 'row_actions', label: '', ariaLabel: 'Thao tác', cls: 'is-more-col', widthPx: 44, width: '3.34%' })
  ]),
  manager: Object.freeze([
    Object.freeze({ key: 'order', label: 'Mã đơn / Dịch vụ', cls: 'is-order', widthPx: 220, width: '16.72%' }),
    Object.freeze({ key: 'stay_code', label: 'CI \u2013 CO / CODE', cls: 'is-stay', widthPx: 166, width: '12.61%' }),
    Object.freeze({ key: 'office_sales', label: 'NVPT', cls: 'is-staff', widthPx: 145, width: '11.02%' }),
    Object.freeze({ key: 'receivable_stack', label: 'Thu khách', cls: 'is-fin-stack', widthPx: 210, width: '15.96%' }),
    Object.freeze({ key: 'payable_stack', label: 'Chi NCC', cls: 'is-fin-stack', widthPx: 210, width: '15.96%' }),
    Object.freeze({ key: 'profit', label: 'Lợi nhuận', cls: 'is-num is-profit-col', widthPx: 126, width: '9.57%' }),
    Object.freeze({ key: 'status_actions', label: 'Trạng thái / Thao tác', cls: 'is-status-act', widthPx: 195, width: '14.82%' }),
    Object.freeze({ key: 'row_actions', label: '', ariaLabel: 'Thao tác', cls: 'is-more-col', widthPx: 44, width: '3.34%' })
  ]),
  // T30-M08 KTTT (NV007, 1366x768): 8 cols = 1316px (NO Lợi nhuận / Duyệt hoa hồng, separated col 8 menu)
  accountant_payment: Object.freeze([
    Object.freeze({ key: 'order', label: 'Mã đơn / Dịch vụ', cls: 'is-order', widthPx: 220, width: '16.72%' }),
    Object.freeze({ key: 'stay_code', label: 'CI \u2013 CO / CODE', cls: 'is-stay', widthPx: 166, width: '12.61%' }),
    Object.freeze({ key: 'office_sales', label: 'NVPT', cls: 'is-staff', widthPx: 140, width: '10.64%' }),
    Object.freeze({ key: 'receivable_stack', label: 'Thu khách', cls: 'is-fin-stack', widthPx: 215, width: '16.34%' }),
    Object.freeze({ key: 'payable_stack', label: 'Chi NCC', cls: 'is-fin-stack', widthPx: 215, width: '16.34%' }),
    Object.freeze({ key: 'payment_due', label: 'Hạn thanh toán', cls: 'is-due', widthPx: 140, width: '10.64%' }),
    Object.freeze({ key: 'status_actions', label: 'Trạng thái / Thao tác', cls: 'is-status-act', widthPx: 176, width: '13.37%' }),
    Object.freeze({ key: 'row_actions', label: '', ariaLabel: 'Thao tác', cls: 'is-more-col', widthPx: 44, width: '3.34%' })
  ]),
  // T30-M08 Tax Accountant (NV006, 1366x768): VAT isolated, 6 cols = 1316px (separated last col menu)
  accountant_tax: Object.freeze([
    Object.freeze({ key: 'order', label: 'Mã đơn / Dịch vụ', cls: 'is-order', widthPx: 270, width: '20.52%' }),
    Object.freeze({ key: 'stay_code', label: 'CI \u2013 CO / CODE', cls: 'is-stay', widthPx: 190, width: '14.44%' }),
    Object.freeze({ key: 'office_sales', label: 'NVPT', cls: 'is-staff', widthPx: 160, width: '12.16%' }),
    Object.freeze({ key: 'receivable_stack', label: 'Thu khách', cls: 'is-fin-stack', widthPx: 320, width: '24.32%' }),
    Object.freeze({ key: 'status_actions', label: 'Trạng thái / Thao tác', cls: 'is-status-act', widthPx: 332, width: '25.22%' }),
    Object.freeze({ key: 'row_actions', label: '', ariaLabel: 'Thao tác', cls: 'is-more-col', widthPx: 44, width: '3.34%' })
  ]),
  // T30-M08 Sales & CEO NV002 (1366x768): 7 cols = 1316px (no NVPT, 1-line Tổng phải chi, separated last col menu)
  sales: Object.freeze([
    Object.freeze({ key: 'order', label: 'Mã đơn / Dịch vụ', cls: 'is-order', widthPx: 256, width: '19.45%' }),
    Object.freeze({ key: 'stay_code', label: 'CI \u2013 CO / CODE', cls: 'is-stay', widthPx: 192, width: '14.59%' }),
    Object.freeze({ key: 'receivable_stack', label: 'Thu khách', cls: 'is-fin-stack', widthPx: 242, width: '18.39%' }),
    Object.freeze({ key: 'total_payable', label: 'Tổng phải chi', cls: 'is-num', widthPx: 184, width: '13.98%' }),
    Object.freeze({ key: 'profit', label: 'Lợi nhuận', cls: 'is-num is-profit-col', widthPx: 184, width: '13.98%' }),
    Object.freeze({ key: 'status_actions', label: 'Trạng thái / Thao tác', cls: 'is-status-act', widthPx: 214, width: '16.27%' }),
    Object.freeze({ key: 'row_actions', label: '', ariaLabel: 'Thao tác', cls: 'is-more-col', widthPx: 44, width: '3.34%' })
  ])
});

export const DESKTOP_ORDER_LIST_COLUMNS_1280_BY_PRESET = Object.freeze({
  // T30-M08 (M08-02, 1280x768): KTTH & Founder — 199 | 151 | 135 | 199 | 199 | 124 | 193 | 38 = 1238px
  accountant_general: Object.freeze([
    Object.freeze({ key: 'order', label: 'Mã đơn / Dịch vụ', cls: 'is-order', widthPx: 199, width: '16.07%' }),
    Object.freeze({ key: 'stay_code', label: 'CI \u2013 CO / CODE', cls: 'is-stay', widthPx: 151, width: '12.20%' }),
    Object.freeze({ key: 'office_sales', label: 'NVPT', cls: 'is-staff', widthPx: 135, width: '10.90%' }),
    Object.freeze({ key: 'receivable_stack', label: 'Thu khách', cls: 'is-fin-stack', widthPx: 199, width: '16.07%' }),
    Object.freeze({ key: 'payable_stack', label: 'Chi NCC', cls: 'is-fin-stack', widthPx: 199, width: '16.07%' }),
    Object.freeze({ key: 'profit', label: 'Lợi nhuận', cls: 'is-num is-profit-col', widthPx: 124, width: '10.02%' }),
    Object.freeze({ key: 'status_actions', label: 'Duyệt hoa hồng', cls: 'is-status-act', widthPx: 193, width: '15.60%' }),
    Object.freeze({ key: 'row_actions', label: '', ariaLabel: 'Thao tác', cls: 'is-more-col', widthPx: 38, width: '3.07%' })
  ]),
  founder: Object.freeze([
    Object.freeze({ key: 'order', label: 'Mã đơn / Dịch vụ', cls: 'is-order', widthPx: 199, width: '16.07%' }),
    Object.freeze({ key: 'stay_code', label: 'CI \u2013 CO / CODE', cls: 'is-stay', widthPx: 151, width: '12.20%' }),
    Object.freeze({ key: 'office_sales', label: 'NVPT', cls: 'is-staff', widthPx: 135, width: '10.90%' }),
    Object.freeze({ key: 'receivable_stack', label: 'Thu khách', cls: 'is-fin-stack', widthPx: 199, width: '16.07%' }),
    Object.freeze({ key: 'payable_stack', label: 'Chi NCC', cls: 'is-fin-stack', widthPx: 199, width: '16.07%' }),
    Object.freeze({ key: 'profit', label: 'Lợi nhuận', cls: 'is-num is-profit-col', widthPx: 124, width: '10.02%' }),
    Object.freeze({ key: 'status_actions', label: 'Duyệt hoa hồng', cls: 'is-status-act', widthPx: 193, width: '15.60%' }),
    Object.freeze({ key: 'row_actions', label: '', ariaLabel: 'Thao tác', cls: 'is-more-col', widthPx: 38, width: '3.07%' })
  ]),
  manager: Object.freeze([
    Object.freeze({ key: 'order', label: 'Mã đơn / Dịch vụ', cls: 'is-order', widthPx: 199, width: '16.07%' }),
    Object.freeze({ key: 'stay_code', label: 'CI \u2013 CO / CODE', cls: 'is-stay', widthPx: 151, width: '12.20%' }),
    Object.freeze({ key: 'office_sales', label: 'NVPT', cls: 'is-staff', widthPx: 135, width: '10.90%' }),
    Object.freeze({ key: 'receivable_stack', label: 'Thu khách', cls: 'is-fin-stack', widthPx: 199, width: '16.07%' }),
    Object.freeze({ key: 'payable_stack', label: 'Chi NCC', cls: 'is-fin-stack', widthPx: 199, width: '16.07%' }),
    Object.freeze({ key: 'profit', label: 'Lợi nhuận', cls: 'is-num is-profit-col', widthPx: 124, width: '10.02%' }),
    Object.freeze({ key: 'status_actions', label: 'Trạng thái / Thao tác', cls: 'is-status-act', widthPx: 193, width: '15.60%' }),
    Object.freeze({ key: 'row_actions', label: '', ariaLabel: 'Thao tác', cls: 'is-more-col', widthPx: 38, width: '3.07%' })
  ]),
  accountant_payment: Object.freeze([
    Object.freeze({ key: 'order', label: 'Mã đơn / Dịch vụ', cls: 'is-order', widthPx: 199, width: '16.07%' }),
    Object.freeze({ key: 'stay_code', label: 'CI \u2013 CO / CODE', cls: 'is-stay', widthPx: 151, width: '12.20%' }),
    Object.freeze({ key: 'office_sales', label: 'NVPT', cls: 'is-staff', widthPx: 132, width: '10.66%' }),
    Object.freeze({ key: 'receivable_stack', label: 'Thu khách', cls: 'is-fin-stack', widthPx: 204, width: '16.48%' }),
    Object.freeze({ key: 'payable_stack', label: 'Chi NCC', cls: 'is-fin-stack', widthPx: 204, width: '16.48%' }),
    Object.freeze({ key: 'payment_due', label: 'Hạn thanh toán', cls: 'is-due', widthPx: 138, width: '11.15%' }),
    Object.freeze({ key: 'status_actions', label: 'Trạng thái / Thao tác', cls: 'is-status-act', widthPx: 172, width: '13.89%' }),
    Object.freeze({ key: 'row_actions', label: '', ariaLabel: 'Thao tác', cls: 'is-more-col', widthPx: 38, width: '3.07%' })
  ]),
  accountant_tax: Object.freeze([
    Object.freeze({ key: 'order', label: 'Mã đơn / Dịch vụ', cls: 'is-order', widthPx: 256, width: '20.68%' }),
    Object.freeze({ key: 'stay_code', label: 'CI \u2013 CO / CODE', cls: 'is-stay', widthPx: 182, width: '14.70%' }),
    Object.freeze({ key: 'office_sales', label: 'NVPT', cls: 'is-staff', widthPx: 152, width: '12.28%' }),
    Object.freeze({ key: 'receivable_stack', label: 'Thu khách', cls: 'is-fin-stack', widthPx: 300, width: '24.23%' }),
    Object.freeze({ key: 'status_actions', label: 'Trạng thái / Thao tác', cls: 'is-status-act', widthPx: 310, width: '25.04%' }),
    Object.freeze({ key: 'row_actions', label: '', ariaLabel: 'Thao tác', cls: 'is-more-col', widthPx: 38, width: '3.07%' })
  ]),
  sales: Object.freeze([
    Object.freeze({ key: 'order', label: 'Mã đơn / Dịch vụ', cls: 'is-order', widthPx: 240, width: '19.39%' }),
    Object.freeze({ key: 'stay_code', label: 'CI \u2013 CO / CODE', cls: 'is-stay', widthPx: 182, width: '14.70%' }),
    Object.freeze({ key: 'receivable_stack', label: 'Thu khách', cls: 'is-fin-stack', widthPx: 228, width: '18.42%' }),
    Object.freeze({ key: 'total_payable', label: 'Tổng phải chi', cls: 'is-num', widthPx: 174, width: '14.05%' }),
    Object.freeze({ key: 'profit', label: 'Lợi nhuận', cls: 'is-num is-profit-col', widthPx: 174, width: '14.05%' }),
    Object.freeze({ key: 'status_actions', label: 'Trạng thái / Thao tác', cls: 'is-status-act', widthPx: 202, width: '16.32%' }),
    Object.freeze({ key: 'row_actions', label: '', ariaLabel: 'Thao tác', cls: 'is-more-col', widthPx: 38, width: '3.07%' })
  ])
});

// v6.11.62 (Thẻ 35 M35.15 IMG_07): KTTH & Founder Desktop 7-column layout (0 horizontal scroll at 1366x768 & 1280x768)
export const DESKTOP_KTTH_T35_COLUMNS_1366 = Object.freeze([
  Object.freeze({ key: 'order', label: 'Mã đơn / Dịch vụ', cls: 'is-order', widthPx: 218, width: '16.57%' }),
  Object.freeze({ key: 'stay_code', label: 'CI \u2013 CO / CODE', cls: 'is-stay', widthPx: 162, width: '12.31%' }),
  Object.freeze({ key: 'office_sales', label: 'NVPT', cls: 'is-staff', widthPx: 128, width: '9.73%' }),
  Object.freeze({ key: 'receivable_stack', label: 'Thu khách', cls: 'is-fin-stack', widthPx: 192, width: '14.59%' }),
  Object.freeze({ key: 'payable_stack', label: 'Chi NCC', cls: 'is-fin-stack', widthPx: 192, width: '14.59%' }),
  Object.freeze({ key: 'profit', label: 'Lợi nhuận', cls: 'is-fin-stack is-profit-col', widthPx: 166, width: '12.61%' }),
  Object.freeze({ key: 'status_actions', label: 'Duyệt hoa hồng', cls: 'is-status-act', widthPx: 258, width: '19.60%' })
]);

export const DESKTOP_KTTH_T35_COLUMNS_1280 = Object.freeze([
  Object.freeze({ key: 'order', label: 'Mã đơn / Dịch vụ', cls: 'is-order', widthPx: 202, width: '16.32%' }),
  Object.freeze({ key: 'stay_code', label: 'CI \u2013 CO / CODE', cls: 'is-stay', widthPx: 152, width: '12.28%' }),
  Object.freeze({ key: 'office_sales', label: 'NVPT', cls: 'is-staff', widthPx: 118, width: '9.53%' }),
  Object.freeze({ key: 'receivable_stack', label: 'Thu khách', cls: 'is-fin-stack', widthPx: 180, width: '14.54%' }),
  Object.freeze({ key: 'payable_stack', label: 'Chi NCC', cls: 'is-fin-stack', widthPx: 180, width: '14.54%' }),
  Object.freeze({ key: 'profit', label: 'Lợi nhuận', cls: 'is-fin-stack is-profit-col', widthPx: 158, width: '12.76%' }),
  Object.freeze({ key: 'status_actions', label: 'Duyệt hoa hồng', cls: 'is-status-act', widthPx: 248, width: '20.03%' })
]);

export function resolveKtthT35DesktopColumns(viewportWidth = 1366) {
  const w = Number(viewportWidth) || 1366;
  if (w >= 1024 && w <= 1365) {
    return {
      breakpoint: '1280',
      contentWidthPx: DESKTOP_ORDER_LIST_TABLE_1280_CONTENT_WIDTH_PX,
      frameWidthPx: DESKTOP_ORDER_LIST_TABLE_1280_FRAME_WIDTH_PX,
      columns: DESKTOP_KTTH_T35_COLUMNS_1280
    };
  }
  return {
    breakpoint: '1366',
    contentWidthPx: DESKTOP_ORDER_LIST_TABLE_CONTENT_WIDTH_PX,
    frameWidthPx: DESKTOP_ORDER_LIST_TABLE_FRAME_WIDTH_PX,
    columns: DESKTOP_KTTH_T35_COLUMNS_1366
  };
}

export function resolveDesktopOrderListColumns(preset = 'sales', viewportWidth = 1366) {
  const key = DESKTOP_ORDER_LIST_COLUMNS_BY_PRESET[preset] ? preset : 'sales';
  const w = Number(viewportWidth) || 1366;
  if (w >= 1024 && w <= 1365) {
    return {
      breakpoint: '1280',
      contentWidthPx: DESKTOP_ORDER_LIST_TABLE_1280_CONTENT_WIDTH_PX,
      frameWidthPx: DESKTOP_ORDER_LIST_TABLE_1280_FRAME_WIDTH_PX,
      columns: DESKTOP_ORDER_LIST_COLUMNS_1280_BY_PRESET[key] || DESKTOP_ORDER_LIST_COLUMNS_1280_BY_PRESET.sales
    };
  }
  return {
    breakpoint: '1366',
    contentWidthPx: DESKTOP_ORDER_LIST_TABLE_CONTENT_WIDTH_PX,
    frameWidthPx: DESKTOP_ORDER_LIST_TABLE_FRAME_WIDTH_PX,
    columns: DESKTOP_ORDER_LIST_COLUMNS_BY_PRESET[key] || DESKTOP_ORDER_LIST_COLUMNS_BY_PRESET.sales
  };
}

const COMPACT_STYLE_ID = 'tt-ol-v695-compact-style';
const HEADER_V6104_STYLE_ID = 'tt-ol-v6104-header-style';

function ensureV6104HeaderStyles(doc) {
  if (!doc || typeof doc.getElementById !== 'function') return;
  if (doc.getElementById(HEADER_V6104_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = HEADER_V6104_STYLE_ID;
  style.textContent = [
    '.tt-ops-ls-wrap .tt-ol-top-shell{display:flex;flex-direction:column;}',
    '.tt-ops-ls-wrap .tt-ol-top-row-1,.tt-ops-ls-wrap .tt-ol-top-row-2{display:contents;}',
    '.tt-ops-ls-wrap .tt-ol-top-row-1[hidden],.tt-ops-ls-wrap .tt-ol-top-row-2[hidden],.tt-ops-ls-wrap .tt-ol-toolbar[hidden],.tt-ops-ls-wrap .tt-ol-meta-row[hidden]{display:none !important;}',
    '.tt-ops-ls-wrap .tt-ol-head{order:1;display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;}',
    '.tt-ops-ls-wrap .tt-ol-head-main{display:flex;align-items:center;gap:8px;min-width:0;flex:1 1 auto;}',
    '.tt-ops-ls-wrap .tt-ol-title-row{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:nowrap;}',
    '.tt-ops-ls-wrap .tt-ol-title{margin:0;font-size:24px;line-height:1.2;font-weight:800;color:#14362B;letter-spacing:-0.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    '.tt-ops-ls-wrap .tt-ol-count-pill{display:inline-flex;align-items:center;padding:3px 10px;border-radius:999px;background:#E6F4EC;border:1px solid #B8DFCA;color:#134E3A;font-size:12px;font-weight:700;white-space:nowrap;flex-shrink:0;}',
    '.tt-ops-ls-wrap .tt-ol-live-pill-slot{display:inline-flex;align-items:center;flex-shrink:0;}',
    '.tt-ops-ls-wrap .tt-ol-live-pill-slot:empty{display:none;}',
    '.tt-ops-ls-wrap .tt-ol-head-actions{display:flex;align-items:center;gap:6px;flex-shrink:0;flex-wrap:nowrap;}',
    '.tt-ops-ls-wrap .tt-ol-btn-reload{width:36px;min-width:36px;height:36px;min-height:36px;padding:0;border-radius:10px;border:1px solid #D1D5DB;background:#FFFFFF;color:#111827;}',
    '.tt-ops-ls-wrap .tt-ol-btn-reload:hover:not(:disabled){background:#F9FAFB;border-color:#9CA3AF;}',
    '.tt-ops-ls-wrap .tt-ol-btn-reload .tt-ol-icon-svg{width:17px;height:17px;}',
    '.tt-ops-ls-wrap .tt-ol-btn-create{height:36px;min-height:36px;padding:0 14px;border-radius:10px;font-size:13.5px;font-weight:700;}',
    '.tt-ops-ls-wrap .tt-ol-tabs.tt-ol-tabs-grid-2x3{order:2;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px 6px;overflow-x:visible;padding:6px;border-radius:14px;background:#FFFFFF;border:1px solid #E5E7EB;margin-bottom:10px;}',
    '.tt-ops-ls-wrap .tt-ol-tabs.tt-ol-tabs-grid-2x3 .tt-ol-tab{flex:none;width:100%;min-width:0;min-height:36px;padding:6px 4px;border:0;border-radius:10px;background:transparent;color:#1F2937;font-size:13px;font-weight:700;line-height:1.25;white-space:normal;overflow-wrap:break-word;word-break:normal;display:inline-flex;align-items:center;justify-content:center;text-align:center;}',
    '.tt-ops-ls-wrap .tt-ol-tabs.tt-ol-tabs-grid-2x3 .tt-ol-tab:hover{background:#F9FAFB;color:#111827;}',
    '.tt-ops-ls-wrap .tt-ol-tabs.tt-ol-tabs-grid-2x3 .tt-ol-tab.is-active{background:#FCE7F3;color:#A3164B;font-weight:800;}',
    '.tt-ops-ls-wrap .tt-ol-toolbar{order:3;display:flex;align-items:center;gap:8px;margin-bottom:8px;}',
    '.tt-ops-ls-wrap .tt-ol-source-quick-select{height:40px;padding:0 12px;border-radius:11px;border:1px solid #B8DFCA;background:#E6F4EC;color:#134E3A;font-family:inherit;font-size:13px;font-weight:700;cursor:pointer;flex-shrink:0;max-width:190px;}',
    '.tt-ops-ls-wrap .tt-ol-source-quick-select:focus{outline:none;border-color:#134E3A;box-shadow:0 0 0 3px rgba(19,78,58,0.14);}',
    '.tt-ops-ls-wrap .tt-ol-active-chips-slot{order:4;}',
    '.tt-ops-ls-wrap .tt-ol-filter-slot{order:5;}',
    '.tt-ops-ls-wrap .tt-ol-search-input{height:40px;border-radius:12px;border:1px solid #D1D5DB;font-size:13.5px;}',
    '.tt-ops-ls-wrap .tt-ol-filter-btn{height:40px;padding:0 14px;border-radius:12px;border:1px solid #D1D5DB;font-size:13.5px;font-weight:700;}',
    '.tt-ops-ls-wrap .tt-ol-filter-btn.is-open{background:#E6F4EC;border-color:#B8DFCA;color:#134E3A;}',
    '.tt-ops-ls-wrap .tt-ol-export-bar.is-v6104-compact{order:6;display:flex;flex-direction:column;align-items:stretch;gap:6px;padding:0;margin:0 0 10px;background:transparent;border:0;border-radius:0;}',
    '.tt-ops-ls-wrap .tt-ol-export-status-slot{order:6;}',
    '.tt-ops-ls-wrap .tt-ol-export-row{display:flex;align-items:center;gap:8px;width:100%;min-width:0;}',
    '.tt-ops-ls-wrap .tt-ol-month-picker-wrap{position:relative;display:inline-flex;align-items:center;justify-content:space-between;gap:6px;height:40px;padding:0 10px 0 12px;border-radius:12px;border:1px solid #D1D5DB;background:#FFFFFF;color:#1F2937;font-size:13px;font-weight:700;flex:0 0 auto;cursor:pointer;white-space:nowrap;}',
    '.tt-ops-ls-wrap .tt-ol-month-picker-wrap:focus-within{border-color:#A3164B;box-shadow:0 0 0 3px rgba(163,22,75,0.1);}',
    '.tt-ops-ls-wrap .tt-ol-month-display{font-variant-numeric:tabular-nums;white-space:nowrap;}',
    '.tt-ops-ls-wrap .tt-ol-month-chev{display:inline-flex;align-items:center;color:#4B5563;flex-shrink:0;}',
    '.tt-ops-ls-wrap .tt-ol-export-month-native{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer;margin:0;border:0;padding:0;}',
    '.tt-ops-ls-wrap .tt-ol-export-menu-wrap{position:relative;flex:1 1 auto;min-width:0;}',
    '.tt-ops-ls-wrap .tt-ol-export-trigger{display:flex;align-items:center;justify-content:space-between;gap:6px;width:100%;height:40px;padding:0 11px;border-radius:12px;border:1px solid #D1D5DB;background:#FFFFFF;color:#111827;font-family:inherit;font-size:13px;font-weight:700;cursor:pointer;text-align:left;min-width:0;}',
    '.tt-ops-ls-wrap .tt-ol-export-trigger:hover{background:#F9FAFB;border-color:#9CA3AF;}',
    '.tt-ops-ls-wrap .tt-ol-export-trigger:focus-visible{outline:2px solid #A3164B;outline-offset:2px;}',
    '.tt-ops-ls-wrap .tt-ol-export-trigger-main{display:inline-flex;align-items:center;gap:6px;min-width:0;overflow:hidden;}',
    '.tt-ops-ls-wrap .tt-ol-export-trigger-lbl{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '.tt-ops-ls-wrap .tt-ol-export-trigger-lbl-desktop{display:none;}',
    '.tt-ops-ls-wrap .tt-ol-export-trigger-chev{display:inline-flex;align-items:center;color:#4B5563;flex-shrink:0;transition:transform 0.15s ease;}',
    '.tt-ops-ls-wrap .tt-ol-export-trigger[aria-expanded="true"] .tt-ol-export-trigger-chev{transform:rotate(180deg);}',
    '.tt-ops-ls-wrap .tt-ol-export-popover{position:absolute;top:calc(100% + 6px);right:0;left:auto;min-width:220px;z-index:60;padding:6px;border-radius:12px;background:#FFFFFF;border:1px solid #E5E7EB;box-shadow:0 12px 28px rgba(15,23,42,0.14);display:flex;flex-direction:column;gap:4px;}',
    '.tt-ops-ls-wrap .tt-ol-export-popover[hidden]{display:none !important;}',
    '.tt-ops-ls-wrap .tt-ol-export-menu-item{display:flex;align-items:center;gap:8px;width:100%;min-height:38px;padding:8px 10px;border:0;border-radius:9px;background:transparent;color:#111827;font-family:inherit;font-size:13px;font-weight:600;text-align:left;cursor:pointer;white-space:nowrap;}',
    '.tt-ops-ls-wrap .tt-ol-export-menu-item:hover:not(:disabled){background:#FFF1F5;color:#A3164B;}',
    '.tt-ops-ls-wrap .tt-ol-export-menu-item:disabled{opacity:0.55;cursor:not-allowed;}',
    '.tt-ops-ls-wrap .tt-ol-meta-row{order:7;margin-bottom:10px;}',
    '.tt-ops-ls-wrap .tt-ol-page-size-bar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 8px;margin:0;width:100%;}',
    '.tt-ops-ls-wrap .tt-ol-page-size-bar .ops-page-size-count{font-size:13.5px;font-weight:800;color:#111827;white-space:nowrap;}',
    '.tt-ops-ls-wrap .tt-ol-page-size-bar .ops-page-size-label{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0;}',
    '.tt-ops-ls-wrap .tt-ol-meta-right{display:inline-flex;align-items:center;flex-wrap:wrap;gap:6px;margin-left:auto;max-width:100%;}',
    '.tt-ops-ls-wrap .tt-ol-branch-select,.tt-ops-ls-wrap .tt-ol-page-size-bar .ops-page-size-select{height:32px;min-height:32px;padding:0 10px;border-radius:999px;border:1px solid #D1D5DB;background:#FFFFFF;color:#374151;font-family:inherit;font-size:12.5px;font-weight:600;cursor:pointer;max-width:100%;}',
    '.tt-ops-ls-wrap .tt-ol-branch-select:focus,.tt-ops-ls-wrap .tt-ol-page-size-bar .ops-page-size-select:focus{outline:none;border-color:#A3164B;box-shadow:0 0 0 2px rgba(163,22,75,0.12);}',
    '@media (max-width:1023.98px){.tt-ops-ls-wrap .tt-ol-title,.tt-ops-ls-wrap.has-desktop-table .tt-ol-title{display:none !important;}.tt-ops-ls-wrap .tt-ol-head{margin-bottom:8px;}.tt-ops-ls-wrap .tt-ol-toolbar{flex-wrap:nowrap;}.tt-ops-ls-wrap .tt-ol-source-quick-select{display:none !important;}.tt-ops-ls-wrap .tt-ol-export-popover{left:0;}}',
    '@media (min-width:769px) and (max-width:1023.98px){.tt-ops-ls-wrap .tt-ol-tabs.tt-ol-tabs-grid-2x3{grid-template-columns:repeat(6,minmax(0,1fr));}.tt-ops-ls-wrap .tt-ol-export-menu-wrap{flex:0 1 auto;min-width:240px;}}',
    '@media (min-width:1024px){.tt-ops-ls-wrap .tt-ol-top-shell{background:#FFFFFF;border:1px solid #E5E7EB;border-radius:14px;padding:10px 12px;margin-bottom:10px;gap:8px;box-shadow:0 1px 3px rgba(15,23,42,0.04);}.tt-ops-ls-wrap .tt-ol-top-row-1{display:flex;align-items:center;gap:6px;flex-wrap:nowrap;min-width:0;}.tt-ops-ls-wrap .tt-ol-top-row-2{display:flex;align-items:center;gap:8px;flex-wrap:nowrap;min-width:0;}.tt-ops-ls-wrap .tt-ol-head{display:contents;margin:0;}.tt-ops-ls-wrap .tt-ol-head-main{order:1;flex:0 0 auto;gap:6px;}.tt-ops-ls-wrap .tt-ol-title-row{gap:6px;}.tt-ops-ls-wrap .tt-ol-title,.tt-ops-ls-wrap.has-desktop-table .tt-ol-title{display:block;font-size:18px;font-weight:800;color:#134E3A;letter-spacing:-0.02em;}.tt-ops-ls-wrap .tt-ol-count-pill{padding:3px 8px;font-size:12px;}.tt-ops-ls-wrap .tt-ol-tabs.tt-ol-tabs-grid-2x3{order:2;flex:1 1 auto;display:flex;align-items:center;gap:2px;padding:0;margin:0;border:0;background:transparent;border-radius:0;min-width:0;}.tt-ops-ls-wrap .tt-ol-tabs.tt-ol-tabs-grid-2x3 .tt-ol-tab{flex:0 0 auto;width:auto;min-height:32px;padding:6px 9px;border-radius:9px;font-size:12.5px;font-weight:700;color:#1F2937;white-space:nowrap;}.tt-ops-ls-wrap .tt-ol-tabs.tt-ol-tabs-grid-2x3 .tt-ol-tab:hover{background:#F3F4F6;color:#134E3A;}.tt-ops-ls-wrap .tt-ol-tabs.tt-ol-tabs-grid-2x3 .tt-ol-tab.is-active{background:#134E3A;color:#FFFFFF;font-weight:700;}.tt-ops-ls-wrap .tt-ol-export-bar.is-v6104-compact{order:3;flex:0 0 auto;margin:0;width:auto;}.tt-ops-ls-wrap .tt-ol-export-row{width:auto;gap:5px;}.tt-ops-ls-wrap .tt-ol-month-picker-wrap{height:34px;padding:0 8px 0 10px;border-radius:9px;font-size:12.5px;gap:4px;}.tt-ops-ls-wrap .tt-ol-export-menu-wrap{flex:0 0 auto;min-width:0;}.tt-ops-ls-wrap .tt-ol-export-trigger{height:34px;padding:0 9px;border-radius:9px;font-size:12.5px;width:auto;gap:4px;}.tt-ops-ls-wrap .tt-ol-export-trigger-lbl-mobile{display:none;}.tt-ops-ls-wrap .tt-ol-export-trigger-lbl-desktop{display:inline;}.tt-ops-ls-wrap .tt-ol-head-actions{order:4;flex:0 0 auto;gap:5px;}.tt-ops-ls-wrap .tt-ol-btn-reload{width:34px;min-width:34px;height:34px;min-height:34px;border-radius:9px;}.tt-ops-ls-wrap .tt-ol-btn-create{height:34px;min-height:34px;padding:0 10px;border-radius:9px;font-size:12.5px;}.tt-ops-ls-wrap .tt-ol-toolbar{display:contents;margin:0;}.tt-ops-ls-wrap .tt-ol-search-wrap{order:1;flex:1 1 auto;min-width:200px;}.tt-ops-ls-wrap .tt-ol-search-input{height:36px;border-radius:10px;font-size:13px;}.tt-ops-ls-wrap .tt-ol-source-quick-select{display:inline-block;order:2;flex:0 0 auto;height:36px;padding:0 11px;border-radius:10px;font-size:12.5px;max-width:175px;}.tt-ops-ls-wrap .tt-ol-meta-row{order:3;flex:0 0 auto;margin:0;}.tt-ops-ls-wrap .tt-ol-page-size-bar{width:auto;flex-wrap:nowrap;gap:6px;}.tt-ops-ls-wrap .tt-ol-page-size-bar .ops-page-size-count{display:none;}.tt-ops-ls-wrap .tt-ol-meta-right{margin-left:0;flex-wrap:nowrap;gap:6px;}.tt-ops-ls-wrap .tt-ol-branch-select,.tt-ops-ls-wrap .tt-ol-page-size-bar .ops-page-size-select{height:36px;min-height:36px;padding:0 11px;border-radius:10px;font-size:12.5px;font-weight:600;color:#111827;}.tt-ops-ls-wrap .tt-ol-filter-btn{order:4;flex:0 0 auto;height:36px;padding:0 13px;border-radius:10px;font-size:12.5px;font-weight:700;}.tt-ops-ls-wrap .tt-ol-active-chips-slot:empty,.tt-ops-ls-wrap .tt-ol-filter-slot:empty,.tt-ops-ls-wrap .tt-ol-export-status-slot:empty{display:none;}.tt-ops-ls-wrap .tt-ol-active-chips{margin-bottom:0;}}',
    '@media (max-width:768px){.tt-ops-ls-wrap .tt-ol-surface{background:transparent;border:0;padding:0;border-radius:0;}.tt-ops-ls-wrap .tt-ol-live-pill-slot .ops-live-pill-pop{left:50%;right:auto;transform:translateX(-55%);width:min(300px,calc(100vw - 24px));}}',
    '@media (max-width:390px){.tt-ops-ls-wrap .tt-ol-btn-reload{width:34px;min-width:34px;height:34px;min-height:34px;}.tt-ops-ls-wrap .tt-ol-btn-create{height:34px;min-height:34px;padding:0 10px;font-size:12.5px;}.tt-ops-ls-wrap .tt-ol-live-pill-slot .ops-live-pill-btn{height:27px;padding:0 8px;font-size:11px;gap:4px;}}',
    '@media (max-width:360px){.tt-ops-ls-wrap .tt-ol-tabs.tt-ol-tabs-grid-2x3 .tt-ol-tab{font-size:11.5px;padding:5px 2px;min-height:34px;}.tt-ops-ls-wrap .tt-ol-export-row{gap:6px;}.tt-ops-ls-wrap .tt-ol-month-picker-wrap{height:38px;padding:0 7px 0 9px;font-size:12px;}.tt-ops-ls-wrap .tt-ol-export-trigger{height:38px;padding:0 8px;font-size:11.5px;}.tt-ops-ls-wrap .tt-ol-branch-select,.tt-ops-ls-wrap .tt-ol-page-size-bar .ops-page-size-select{font-size:12px;padding:0 8px;}}'
  ].join('\n');
  const target = doc.head || doc.documentElement || doc.body;
  if (target) target.appendChild(style);
}

function ensureCompactOrderListStyles(doc) {
  if (!doc || typeof doc.getElementById !== 'function') return;
  if (doc.getElementById(COMPACT_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = COMPACT_STYLE_ID;
  style.textContent = [
    '.ops-view-host.tt-ol-host-wide,.ops-view-host:has(.tt-ol-root){max-width:none !important;width:100% !important;}',
    '@media (min-width:1024px){.ops-main.tt-ol-main-wide,.ops-main:has(.tt-ol-root){padding-left:0 !important;padding-right:0 !important;}}',
    '.tt-ops-ls-wrap.has-desktop-table{font-family:"Inter","Be Vietnam Pro",system-ui,-apple-system,sans-serif;max-width:none;width:100%;}',
    '@media (min-width:1024px){.tt-ops-ls-wrap.has-desktop-table .tt-ol-title{font-size:18px;font-weight:800;color:#134E3A;}}',
    '@media (max-width:1023.98px){.tt-ops-ls-wrap.has-desktop-table .tt-ol-title{display:none !important;}}',
    '.tt-ops-ls-wrap.has-desktop-table .tt-ol-table-wrap.is-v695-compact{width:100%;max-width:none;margin:0 auto;overflow-x:visible;border-radius:14px;background:#FFFFFF;border:1px solid #E5E7EB;}',
    '@media (min-width:769px) and (max-width:1023px){.tt-ops-ls-wrap.has-desktop-table{padding:16px 12px 24px;}.tt-ops-ls-wrap.has-desktop-table .tt-ol-surface{padding:0;background:transparent;border:0;}.tt-ops-ls-wrap.has-desktop-table .tt-ol-table-wrap.is-v695-compact{overflow-x:visible;}}',
    '@media (min-width:1024px) and (max-width:1365px){.tt-ops-ls-wrap.has-desktop-table{max-width:none;width:100%;margin:0 auto;padding:16px 20px 28px;}.tt-ops-ls-wrap.has-desktop-table .tt-ol-surface{padding:0;background:transparent;border:0;border-radius:0;}.tt-ops-ls-wrap.has-desktop-table .tt-ol-table-wrap.is-v695-compact{overflow-x:visible;}}',
    '@media (min-width:1366px){.tt-ops-ls-wrap.has-desktop-table{max-width:none;width:100%;margin:0 auto;padding:16px 24px 28px;}.tt-ops-ls-wrap.has-desktop-table .tt-ol-surface{padding:0;background:transparent;border:0;border-radius:0;}.tt-ops-ls-wrap.has-desktop-table .tt-ol-table-wrap.is-v695-compact{overflow-x:visible;}}',
    '.tt-ol-table.tt-ol-table-compact{table-layout:fixed;width:100%;max-width:none;min-width:0;border-collapse:collapse;font-size:13.5px;font-variant-numeric:tabular-nums;}',
    '.tt-ol-table.tt-ol-table-compact thead th{height:44px;padding:0 10px;font-size:13px;font-weight:700;color:#2D4A3E;background:#EBF3F0;border-bottom:1px solid #DCE7E2;white-space:nowrap;overflow:visible;text-overflow:clip;text-align:left;}',
    '.tt-ol-table.tt-ol-table-compact thead th.is-num{text-align:right;padding-left:6px;padding-right:8px;}',
    '.tt-ol-table.tt-ol-table-compact thead th.is-due{text-align:center;}',
    '.tt-ol-table.tt-ol-table-compact thead th.is-more-col{padding:0;text-align:center;}',
    '.tt-ol-table.tt-ol-table-compact tbody tr{height:136px;}',
    '.tt-ol-table.tt-ol-table-compact td{padding:14px 10px;vertical-align:middle;border-bottom:1px solid #EEF2F0;min-width:0;}',
    '.tt-ol-table.tt-ol-table-compact td.is-num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}',
    '.tt-ol-table.tt-ol-table-compact td.is-profit-col{padding-left:4px;padding-right:8px;white-space:normal;}',
    '.tt-ol-table.tt-ol-table-compact td.is-due{text-align:center;vertical-align:middle;}',
    '.tt-ol-table.tt-ol-table-compact td.is-status-act{padding:14px 6px 14px 8px;}',
    '.tt-ol-table.tt-ol-table-compact td.is-more-col{padding:14px 4px;text-align:center;vertical-align:middle;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-td-order{display:flex;flex-direction:column;min-width:0;max-width:100%;gap:3px;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-td-code-row{display:flex;align-items:center;gap:6px;max-width:100%;flex-wrap:nowrap;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-code-link{color:#0F6B50;font-size:16px;font-weight:700;line-height:1.25;letter-spacing:-0.01em;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-td-booked{font-size:13px;font-weight:400;color:#6B7280;line-height:1.3;white-space:nowrap;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-td-svc{font-size:14px;font-weight:700;color:#111827;line-height:1.3;word-break:break-word;overflow-wrap:anywhere;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-td-guest{font-size:13px;color:#6B7280;line-height:1.3;word-break:break-word;}',
    '.tt-ol-lock-icon{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;min-width:30px;border-radius:9px;background:#FFF4D5;color:#AE7200;border:1px solid #F3D998;flex-shrink:0;}',
    '.tt-ol-lock-icon svg{width:16px;height:16px;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-td-stay{display:flex;flex-direction:column;min-width:0;max-width:100%;gap:6px;}',
    '.tt-ol-stay-lines{display:flex;flex-direction:column;gap:3px;min-width:0;max-width:100%;overflow:visible;}',
    '.tt-ol-stay-line-row{display:grid;grid-template-columns:24px 1fr;align-items:baseline;gap:4px;font-size:13.5px;line-height:1.35;white-space:nowrap;}',
    '.tt-ol-stay-line-lbl{color:#6B7280;font-weight:500;font-size:12.5px;}',
    '.tt-ol-stay-line-val{color:#111827;font-weight:500;font-variant-numeric:tabular-nums;text-align:right;overflow:visible;text-overflow:clip;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-code-pill{display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border-radius:8px;font-size:12px;font-weight:700;line-height:1.25;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border:1px solid transparent;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-code-pill.is-ai-suggested{background:#FCE7F3;color:#A3164B;border-color:#F9A8D4;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-code-pill.is-ready{background:#DCFCE7;color:#0F6B50;border-color:#BBF7D0;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-code-pill.is-pending{background:#FEF3C7;color:#B45309;border-color:#FDE68A;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-code-pill.is-partial{background:#E0F2FE;color:#0369A1;border-color:#BAE6FD;}',
    '.tt-ol-inline-code-editor{display:flex;align-items:center;gap:4px;max-width:100%;}',
    '.tt-ol-inline-code-input{flex:1 1 auto;min-width:0;height:30px;padding:0 7px;border-radius:7px;border:1.5px solid #A3164B;font-size:12px;font-weight:700;color:#111827;background:#FFFFFF;}',
    '.tt-ol-inline-code-ok{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;min-width:28px;padding:0;border:0;border-radius:7px;background:#0F6B50;color:#FFFFFF;cursor:pointer;flex-shrink:0;}',
    '.tt-ol-inline-code-ok:hover:not(:disabled){background:#0B533E;}',
    '.tt-ol-inline-code-dismiss{display:inline-flex;align-items:center;justify-content:center;width:24px;height:28px;min-width:24px;padding:0;border:1px solid #E5E7EB;border-radius:7px;background:#FFFFFF;color:#6B7280;cursor:pointer;flex-shrink:0;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-td-office-stack{display:flex;flex-direction:column;gap:3px;min-width:0;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-td-office{font-size:14px;font-weight:700;color:#111827;line-height:1.3;white-space:normal;word-break:break-word;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-td-sales{font-size:13px;font-weight:400;color:#6B7280;line-height:1.3;white-space:normal;word-break:break-word;overflow:visible;text-overflow:clip;}',
    '.tt-ol-fin-stack{display:flex;flex-direction:column;gap:5px;min-width:0;padding-left:8px;border-left:1px solid #F1F5F9;}',
    '.tt-ol-fin-line{display:flex;align-items:baseline;justify-content:space-between;gap:6px;line-height:1.3;}',
    '.tt-ol-fin-lbl{font-size:12.5px;color:#6B7280;font-weight:400;white-space:nowrap;flex-shrink:0;}',
    '.tt-ol-fin-val{font-size:14.5px;font-weight:400;color:#111827;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}',
    '.tt-ol-fin-val.is-strong{font-size:15px;font-weight:700;color:#0F6B50;}',
    '.tt-ol-fin-val.is-muted{color:#4B5563;font-size:14px;font-weight:500;}',
    '.tt-ol-fin-payer-line{font-size:11px;line-height:1.25;color:#4B5563;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:-2px;}',
    '.tt-ol-mfin-payer-line{font-size:11.5px;line-height:1.3;color:#4B5563;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:-1px;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-num{font-size:15px;font-weight:500;color:#111827;white-space:nowrap;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-num-alert{font-size:15.5px;font-weight:700;color:#B91C1C;white-space:nowrap;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-num-zero{font-size:15.5px;font-weight:700;color:#0F6B50;white-space:nowrap;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-num-profit{font-size:15.5px;font-weight:700;color:#0F6B50;letter-spacing:-0.02em;line-height:1.25;white-space:normal;overflow-wrap:anywhere;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-num-dash,.tt-ol-table.tt-ol-table-compact .tt-ol-num-muted{font-size:15px;font-weight:500;color:#4B5563;white-space:nowrap;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-due-box{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;min-width:0;}',
    '.tt-ol-due-main{font-size:15px;font-weight:700;white-space:nowrap;font-variant-numeric:tabular-nums;}',
    '.tt-ol-due-main.is-due,.tt-ol-due-main.is-due_soon,.tt-ol-due-main.is-upcoming{color:#A15500;}',
    '.tt-ol-due-main.is-paid_full{color:#0F6B50;}',
    '.tt-ol-due-main.is-none{color:#6B7280;font-weight:500;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-td-act-wrap{display:flex;align-items:center;justify-content:flex-start;min-width:0;max-width:100%;gap:6px;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-td-act-main{display:flex;flex-direction:column;min-width:0;gap:7px;flex:1 1 auto;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-td-badge-row{display:flex;align-items:center;gap:5px;flex-wrap:wrap;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-badge{padding:3px 8px;font-size:12px;border-radius:8px;font-weight:700;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-comm-badge{display:inline-flex;align-items:center;gap:5px;padding:4px 10px;font-size:12.5px;border-radius:8px;font-weight:700;white-space:nowrap;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-comm-badge.is-pending{background:#FEF3C7;color:#92400E;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-comm-badge.is-approved{background:#DCFCE7;color:#0F6B50;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-comm-badge.is-rejected{background:#FEF3C7;color:#9A3412;}',
    '.tt-ol-badge-credit-offset-pending{display:inline-flex;align-items:center;padding:2px 7px;border-radius:6px;font-size:11px;font-weight:700;background:#FEF3C7;color:#B45309;border:1px solid #F59E0B;white-space:nowrap;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-td-sub-actions{display:flex;align-items:center;flex-wrap:wrap;gap:6px;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-comm-actions{display:inline-flex;align-items:center;gap:5px;flex-wrap:nowrap;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-comm-btn{display:inline-flex;align-items:center;gap:4px;min-height:30px;padding:4px 9px;font-size:12.5px;font-weight:600;border-radius:8px;border:1px solid #D1D5DB;background:#FFFFFF;color:#374151;cursor:pointer;white-space:nowrap;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-comm-btn:hover:not(:disabled){border-color:#9CA3AF;background:#F9FAFB;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-comm-btn.is-approve.is-active{background:#0F5132;border-color:#0F5132;color:#FFFFFF;font-weight:700;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-comm-btn.is-reject.is-active{background:#FCE7F3;border-color:#F472B6;color:#A3164B;font-weight:700;}',
    '.tt-ol-table.tt-ol-table-compact .tt-ol-more-btn{width:30px;height:30px;border-radius:999px;border:1px solid #E5E7EB;background:#FFFFFF;color:#374151;flex-shrink:0;}',
    '@media (min-width:1024px) and (max-width:1365px){.tt-ol-table.tt-ol-table-compact td{padding:12px 7px;}.tt-ol-table.tt-ol-table-compact thead th{padding:0 7px;font-size:12.5px;}.tt-ol-table.tt-ol-table-compact td.is-profit-col{padding-left:3px;padding-right:6px;}.tt-ol-table.tt-ol-table-compact td.is-status-act{padding:12px 4px 12px 6px;}.tt-ol-table.tt-ol-table-compact td.is-more-col{padding:12px 2px;}.tt-ol-fin-val{font-size:14px;}.tt-ol-fin-val.is-strong{font-size:14.5px;}.tt-ol-table.tt-ol-table-compact .tt-ol-comm-btn{padding:4px 8px;font-size:12px;}}',
    '@media (min-width:769px) and (max-width:1023px){.tt-ol-table.tt-ol-table-compact td{padding:10px 5px;font-size:12px;}.tt-ol-table.tt-ol-table-compact thead th{padding:0 5px;font-size:11.5px;}.tt-ol-fin-val{font-size:12.5px;}.tt-ol-fin-val.is-strong{font-size:13px;}.tt-ol-table.tt-ol-table-compact .tt-ol-num-profit{font-size:14px;}.tt-ol-table.tt-ol-table-compact .tt-ol-comm-btn{padding:3px 6px;font-size:11px;}}',
    '.tt-ol-comment-link{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:700;color:#A3164B;background:transparent;border:0;padding:4px 8px;border-radius:8px;cursor:pointer;}',
    '.tt-ol-comment-link.is-has-new-comment{background:#FFF1F5;color:#A3164B;font-weight:700;}',
    '.tt-ol-comment-dot{display:inline-block;width:7px;height:7px;border-radius:999px;background:#DC2626;box-shadow:0 0 0 2px #FEE2E2;flex-shrink:0;}',
    '.tt-ol-comment-link.is-has-new-comment .tt-ol-comment-count,.tt-ol-pill-comment.is-has-new-comment .tt-ol-comment-count{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 6px;border-radius:999px;background:#A3164B;color:#FFFFFF;font-size:11px;font-weight:800;line-height:1;}',
    '.tt-ol-kttt-menu{min-width:250px;padding:10px;border-radius:14px;}',
    '.tt-ol-kttt-menu-head{padding:4px 8px 8px;border-bottom:1px solid #F1F5F9;margin-bottom:4px;}',
    '.tt-ol-kttt-menu-title{font-size:14px;font-weight:800;color:#111827;}',
    '.tt-ol-kttt-menu-code{font-size:12px;color:#6B7280;margin-top:2px;}',
    '.tt-ol-kttt-menu-item{display:flex;flex-direction:column;align-items:flex-start;gap:2px;width:100%;padding:9px 10px;border-radius:9px;text-align:left;}',
    '.tt-ol-kttt-menu-item-sub{font-size:11.5px;font-weight:400;color:#6B7280;}',
    '.tt-ol-kttt-menu-foot{padding:6px 8px 2px;border-top:1px solid #F1F5F9;margin-top:4px;font-size:11px;color:#6B7280;}',
    '.tt-ol-table.tt-ol-table-compact tr.is-cancel-pending{background:#FFFBEB;}',
    '.tt-ol-table.tt-ol-table-compact tr.is-cancel-approved{background:#FEF2F2;}',
    '.tt-ol-table.tt-ol-table-compact tr.is-cancel-partial{background:#FFF7ED;}',
    '.tt-ol-filter-panel.is-v2{background:#FFFFFF;border:1px solid #D1D5DB;border-radius:16px;padding:16px 18px;margin-bottom:12px;box-shadow:0 14px 36px rgba(15,23,42,0.12);overflow:visible;}',
    '@media (max-width:1023px){.tt-ol-top-shell:has(.tt-ol-filter-panel.is-v2:not([hidden])){position:relative;z-index:99950;}.tt-ol-filter-panel.is-v2:not([hidden]){position:fixed;left:10px;right:10px;bottom:10px;top:auto;max-height:calc(100dvh - 80px);overflow-y:auto;z-index:99950;margin:0;padding:14px 14px 12px;border-radius:18px;box-shadow:0 20px 60px rgba(15,23,42,0.34),0 0 0 100vmax rgba(15,23,42,0.36);}.tt-ol-filter-panel.is-v2 .tt-ol-filter-actions{position:sticky;bottom:-12px;background:#FFFFFF;padding:10px 0 4px;margin-top:8px;z-index:2;}}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-filter-panel-head{padding-bottom:10px;margin-bottom:12px;border-bottom:1px solid #EEF2F0;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-filter-panel-title{font-size:17px;font-weight:800;color:#111827;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-filter-close-btn{color:#4B5563;font-size:20px;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-filter-close-btn:hover{background:#F3F4F6;color:#111827;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-filter-grid-v2{display:flex;flex-direction:column;gap:10px;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-filter-row-1{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;width:100%;min-width:0;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-filter-row-2{display:flex;flex-direction:column;gap:10px;width:100%;min-width:0;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-field-sources,.tt-ol-filter-panel.is-v2 .tt-ol-field-customer-source-mobile{width:100%;min-width:0;position:relative;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-mob-source-select{height:40px;min-height:40px;border-radius:10px;border:1px solid #B8DFCA;background:#E6F4EC;color:#134E3A;font-size:13.5px;font-weight:700;padding:0 12px;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-pay-src-trigger{display:none;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-date-icon{display:none;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-source-checks{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-source-check{display:inline-flex;align-items:center;gap:8px;min-height:38px;padding:0 11px;border-radius:10px;border:1px solid #D1D5DB;background:#FFFFFF;color:#111827;font-size:13px;font-weight:500;cursor:pointer;user-select:none;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-source-check.is-selected{background:#EBF3F0;border-color:#0F6B50;color:#0F5132;font-weight:600;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-source-check input[type="checkbox"]{width:15px;height:15px;margin:0;accent-color:#0F5132;flex-shrink:0;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-select{height:38px;border-radius:10px;border:1px solid #D1D5DB;font-size:13px;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-filter-actions{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;max-width:100%;box-sizing:border-box;margin-top:6px;padding-top:12px;border-top:1px solid #EEF2F0;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-filter-actions-right{display:inline-flex;align-items:center;gap:8px;margin-left:auto;flex-shrink:0;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-filter-clear-btn{border:0;background:transparent;color:#A3164B;font-size:13px;font-weight:700;padding:6px 8px;border-radius:8px;cursor:pointer;white-space:nowrap;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-filter-clear-btn:hover{background:#FFF1F5;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-filter-cancel-btn{height:40px;min-height:40px;padding:0 16px;border-radius:10px;border:1px solid #D1D5DB;background:#FFFFFF;color:#14362B;font-size:13.5px;font-weight:700;white-space:nowrap;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-filter-apply-btn{height:40px;min-height:40px;padding:0 20px;border-radius:10px;border:1px solid #A3164B;background:#A3164B;color:#FFFFFF;font-size:13.5px;font-weight:700;white-space:nowrap;}',
    '.tt-ol-filter-panel.is-v2 .tt-ol-filter-apply-btn:hover{background:#88123E;border-color:#88123E;}',
    '@media (min-width:769px){.tt-ol-results-slot{padding-bottom:92px;}}',
    '@media (min-width:1024px){.tt-ol-filter-panel.is-v2{max-width:none;width:100%;margin:2px 0 0;padding:10px 0 2px;border:0;border-top:1px solid #EEF2F0;border-radius:0;box-shadow:none;background:transparent;}.tt-ol-filter-panel.is-v2 .tt-ol-filter-panel-head{display:none;}.tt-ol-filter-panel.is-v2 .tt-ol-filter-grid-v2{display:flex;flex-direction:column;gap:8px;}.tt-ol-filter-panel.is-v2 .tt-ol-filter-row,.tt-ol-filter-panel.is-v2 .tt-ol-filter-row-1,.tt-ol-filter-panel.is-v2 .tt-ol-filter-row-2{display:flex;flex-direction:row;align-items:stretch;gap:8px;flex-wrap:nowrap;width:100%;}.tt-ol-filter-panel.is-v2 .tt-ol-field-customer-source-mobile{display:none !important;}.tt-ol-filter-panel.is-v2 .tt-ol-field{position:relative;flex:1 1 0;min-width:0;height:44px;padding:4px 10px 5px;border:1px solid #D1D5DB;border-radius:10px;background:#FFFFFF;gap:1px;justify-content:center;}.tt-ol-filter-panel.is-v2 .tt-ol-field:focus-within{border-color:#134E3A;box-shadow:0 0 0 2px rgba(19,78,58,0.12);}.tt-ol-filter-panel.is-v2 .tt-ol-field.tt-ol-date-group{flex:1.08 1 0;padding-left:30px;}.tt-ol-filter-panel.is-v2 .tt-ol-date-icon{display:inline-flex;align-items:center;justify-content:center;position:absolute;left:9px;top:50%;transform:translateY(-50%);color:#6B7280;pointer-events:none;}.tt-ol-filter-panel.is-v2 .tt-ol-date-icon svg{width:15px;height:15px;}.tt-ol-filter-panel.is-v2 .tt-ol-field[data-filter-field="staffId"]{flex:1.18 1 0;}.tt-ol-filter-panel.is-v2 .tt-ol-field[data-filter-field="vatFilter"]{flex:0.86 1 0;}.tt-ol-filter-panel.is-v2 .tt-ol-field[data-filter-field="paymentSources"]{flex:1.22 1 0;}.tt-ol-filter-panel.is-v2 .tt-ol-field[data-filter-field="collectionMethod"]{flex:1.04 1 0;}.tt-ol-filter-panel.is-v2 .tt-ol-label{font-size:10.5px;font-weight:500;color:#6B7280;line-height:1.15;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}.tt-ol-filter-panel.is-v2 .tt-ol-select{height:20px;min-height:20px;padding:0 16px 0 0;border:0;border-radius:0;background:transparent;font-size:12.5px;font-weight:700;color:#111827;box-shadow:none;}.tt-ol-filter-panel.is-v2 .tt-ol-select:focus{box-shadow:none;border-color:transparent;}.tt-ol-filter-panel.is-v2 .tt-ol-drp-host .tt-drp-trigger{width:100%;height:20px;min-height:20px;padding:0;border:0;border-radius:0;background:transparent;font-size:12.5px;font-weight:700;color:#111827;box-shadow:none;display:flex;align-items:center;justify-content:space-between;text-align:left;}.tt-ol-filter-panel.is-v2 .tt-ol-drp-host .tt-drp-label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}.tt-ol-filter-panel.is-v2 .tt-ol-pay-src-trigger{display:flex;align-items:center;justify-content:space-between;gap:4px;width:100%;height:20px;padding:0;border:0;background:transparent;color:#111827;font-family:inherit;font-size:12.5px;font-weight:700;cursor:pointer;text-align:left;min-width:0;}.tt-ol-filter-panel.is-v2 .tt-ol-pay-src-trigger-text{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}.tt-ol-filter-panel.is-v2 .tt-ol-pay-src-trigger svg{width:14px;height:14px;color:#4B5563;flex-shrink:0;}.tt-ol-filter-panel.is-v2 .tt-ol-source-checks{position:absolute;top:calc(100% + 5px);left:0;z-index:90;min-width:250px;padding:8px;border-radius:12px;background:#FFFFFF;border:1px solid #D1D5DB;box-shadow:0 12px 28px rgba(15,23,42,0.16);display:flex;flex-direction:column;gap:6px;}.tt-ol-filter-panel.is-v2 .tt-ol-source-checks[hidden]{display:none !important;}.tt-ol-filter-panel.is-v2 .tt-ol-source-check{min-height:34px;padding:0 10px;font-size:12.5px;white-space:nowrap;}.tt-ol-filter-panel.is-v2 .tt-ol-filter-actions{width:auto;max-width:none;flex:0 0 auto;margin:0;padding:0;border:0;gap:8px;align-items:center;}.tt-ol-filter-panel.is-v2 .tt-ol-filter-cancel-btn{display:none;}.tt-ol-filter-panel.is-v2 .tt-ol-filter-clear-btn{height:44px;padding:0 12px;font-size:12.5px;}.tt-ol-filter-panel.is-v2 .tt-ol-filter-apply-btn{height:44px;min-height:44px;min-width:116px;padding:0 18px;border-radius:10px;font-size:13px;}}',
    '.tt-ol-action-menu.tt-ol-action-menu-portal{position:fixed;z-index:99940;min-width:186px;padding:6px;border-radius:12px;background:#FFFFFF;color:#111827;border:1px solid #E5E7EB;box-shadow:0 12px 32px rgba(15,23,42,0.18);display:flex;flex-direction:column;gap:2px;box-sizing:border-box;font-family:"Inter","Be Vietnam Pro",system-ui,-apple-system,sans-serif;}',
    '.tt-ol-action-menu.tt-ol-action-menu-portal.is-ktth-t35{min-width:196px;padding:4px 0;}',
    '.tt-ol-action-menu.tt-ol-action-menu-portal .tt-ol-action-item{width:100%;text-align:left;padding:8px 10px;border:0;border-radius:8px;background:transparent;color:#111827;font-family:inherit;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap;}',
    '.tt-ol-action-menu.tt-ol-action-menu-portal .tt-ol-action-item:hover:not(:disabled){background:#F3F4F6;}',
    '.tt-ol-action-menu.tt-ol-action-menu-portal .tt-ol-action-item.is-danger{color:#B91C1C;}',
    '.tt-ol-action-menu.tt-ol-action-menu-portal .tt-ol-action-item.is-danger:hover:not(:disabled){background:#FEF2F2;}',
    '.tt-ol-action-menu.tt-ol-action-menu-portal .tt-ol-action-item:disabled{opacity:0.55;cursor:not-allowed;}',
    '.tt-ol-action-menu.tt-ol-action-menu-portal.is-ktth-t35 .tt-ol-action-item{border-radius:0;padding:10px 14px;font-size:13.5px;font-weight:700;color:#134E3A;border-bottom:1px solid #EEF2F0;}',
    '.tt-ol-action-menu.tt-ol-action-menu-portal.is-ktth-t35 .tt-ol-action-item:last-child{border-bottom:0;}',
    '.tt-ol-action-menu.tt-ol-action-menu-portal.is-ktth-t35 .tt-ol-action-item:hover:not(:disabled){background:#F4F9F6;color:#134E3A;}',
    '.tt-ol-action-menu.tt-ol-action-menu-portal.is-ktth-t35 .tt-ol-action-item.is-danger{color:#9A1B47;}',
    '.tt-ol-action-menu.tt-ol-action-menu-portal.is-ktth-t35 .tt-ol-action-item.is-danger:hover:not(:disabled){background:#FCE8EE;color:#9A1B47;}'
  ].join('\n');
  const target = doc.head || doc.documentElement || doc.body;
  if (target) target.appendChild(style);
}

const COMMENTS_MODAL_STYLE_ID = 'tt-ol-v61164-comments-modal-style';
const SUMMARY_BAR_STYLE_ID = 'tt-ol-v61165-summary-bar-style';

const ORDER_COMMENT_ROLE_LABELS = Object.freeze({
  sales: 'Sales',
  accountant_general: 'Kế toán',
  accountant_payment: 'Kế toán',
  accountant_tax: 'Kế toán thuế',
  accountant: 'Kế toán',
  manager: 'Quản lý',
  branch_manager: 'Quản lý',
  founder: 'Founder',
  super_admin: 'Quản trị',
  ceo: 'Ban giám đốc',
  operator: 'Điều hành'
});

function foldCommentTextForCompare(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatOrderCommentTimeHHmm(iso) {
  const ms = Date.parse(String(iso || ''));
  if (!Number.isFinite(ms)) return '';
  const vn = new Date(ms + 7 * 3600_000);
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const mi = String(vn.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mi}`;
}

export function formatOrderCommentDateGroupLabel(iso, nowMs = Date.now()) {
  const ms = Date.parse(String(iso || ''));
  if (!Number.isFinite(ms)) return '';
  const vn = new Date(ms + 7 * 3600_000);
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = String(vn.getUTCFullYear());

  const refMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const vnNow = new Date(refMs + 7 * 3600_000);
  const dayUtc = Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate());
  const nowDayUtc = Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth(), vnNow.getUTCDate());
  const diffDays = Math.round((nowDayUtc - dayUtc) / 86_400_000);

  if (diffDays === 0) return `Hôm nay, ${dd}/${mm}`;
  if (diffDays === 1) return `Hôm qua, ${dd}/${mm}`;
  return `${dd}/${mm}/${yyyy}`;
}

export function sortOrderCommentsAsc(comments = []) {
  const list = Array.isArray(comments) ? comments : [];
  return list
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const ma = Date.parse(String(a.item?.createdAt || ''));
      const mb = Date.parse(String(b.item?.createdAt || ''));
      const fa = Number.isFinite(ma);
      const fb = Number.isFinite(mb);
      if (fa && fb && ma !== mb) return ma - mb;
      if (fa && !fb) return -1;
      if (!fa && fb) return 1;
      const sa = String(a.item?.createdAt || '');
      const sb = String(b.item?.createdAt || '');
      if (sa !== sb) return sa.localeCompare(sb);
      const ida = String(a.item?.commentId || a.item?.id || '');
      const idb = String(b.item?.commentId || b.item?.id || '');
      if (ida !== idb) return ida.localeCompare(idb);
      return a.idx - b.idx;
    })
    .map((entry) => entry.item);
}

export function formatOrderCommentAuthorLabel(comment = {}) {
  const cType = String(comment?.commentType || 'user_comment').trim().toLowerCase();
  if (cType === 'system_diff') return 'Hệ thống';
  const rawName = String(
    comment?.authorName || comment?.authorDisplayName || comment?.authorEmail || 'Nhân sự'
  ).trim();
  const roleKey = String(comment?.authorRole || '').trim().toLowerCase();
  const roleLabel = String(comment?.authorRoleLabel || '').trim()
    || ORDER_COMMENT_ROLE_LABELS[roleKey]
    || '';
  if (!roleLabel) return rawName;
  if (rawName.includes('\u00b7')) return rawName;
  const foldedName = foldCommentTextForCompare(rawName);
  const foldedRole = foldCommentTextForCompare(roleLabel);
  if (foldedRole && foldedName.includes(foldedRole)) return rawName;
  return `${rawName} \u00b7 ${roleLabel}`;
}

export function isOrderCommentFromSelf(comment = {}, actor = {}) {
  if (!comment || typeof comment !== 'object') return false;
  const cType = String(comment.commentType || 'user_comment').trim().toLowerCase();
  if (cType === 'system_diff') return false;
  if (comment.isSelf === true) return true;
  const actorEmail = String(actor?.email || '').trim().toLowerCase();
  const authorEmail = String(comment.authorEmail || '').trim().toLowerCase();
  if (actorEmail && authorEmail && actorEmail === authorEmail) return true;
  const actorStaffId = String(actor?.staffId || '').trim().toUpperCase();
  const authorStaffId = String(comment.authorStaffId || '').trim().toUpperCase();
  if (actorStaffId && authorStaffId && actorStaffId === authorStaffId) return true;
  return false;
}

function ensureOrderCommentsModalStyles(doc) {
  if (!doc || typeof doc.getElementById !== 'function') return;
  if (doc.getElementById(COMMENTS_MODAL_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = COMMENTS_MODAL_STYLE_ID;
  style.textContent = [
    '.tt-ol-cmt-backdrop{position:fixed;inset:0;z-index:10020;background:rgba(15,23,42,0.45);display:flex;align-items:center;justify-content:center;padding:16px;box-sizing:border-box;}',
    '.tt-ol-cmt-dialog{position:relative;display:flex;flex-direction:column;width:calc(100vw - 32px);max-width:560px;max-height:82vh;min-height:360px;background:#FFFFFF;border-radius:18px;box-shadow:0 24px 60px rgba(15,23,42,0.24);overflow:hidden;box-sizing:border-box;font-family:"Inter","Be Vietnam Pro",system-ui,-apple-system,sans-serif;}',
    '.tt-ol-cmt-drag-pill{display:none;width:44px;height:4px;border-radius:999px;background:#CBD5E1;margin:10px auto 2px;flex:0 0 auto;}',
    '.tt-ol-cmt-head{flex:0 0 auto;display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:18px 20px 14px;border-bottom:1px solid #E5E7EB;background:#FFFFFF;}',
    '.tt-ol-cmt-head-info{display:flex;flex-direction:column;gap:3px;min-width:0;}',
    '.tt-ol-cmt-title{margin:0;font-size:22px;line-height:1.25;font-weight:800;color:#134E3A;letter-spacing:-0.01em;}',
    '.tt-ol-cmt-code{font-size:14px;line-height:1.3;font-weight:700;color:#64748B;letter-spacing:0.01em;}',
    '.tt-ol-cmt-close{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;padding:0;border-radius:10px;border:1px solid #E2E8F0;background:#FFFFFF;color:#475569;font-size:20px;line-height:1;font-weight:600;cursor:pointer;}',
    '.tt-ol-cmt-close:hover{background:#F8FAFC;border-color:#CBD5E1;color:#0F172A;}',
    '.tt-ol-cmt-close:focus-visible{outline:2px solid #9B1D3D;outline-offset:2px;}',
    '.tt-ol-cmt-feed{flex:1 1 auto;overflow-y:auto;overscroll-behavior:contain;padding:16px 20px;display:flex;flex-direction:column;gap:14px;background:#FFFFFF;min-height:180px;}',
    '.tt-ol-cmt-date-sep{align-self:center;text-align:center;font-size:12.5px;line-height:1.3;font-weight:500;color:#64748B;margin:4px 0;}',
    '.tt-ol-cmt-msg{display:flex;flex-direction:column;gap:6px;max-width:84%;min-width:0;}',
    '.tt-ol-cmt-msg.is-other{align-self:flex-start;}',
    '.tt-ol-cmt-msg.is-self{align-self:flex-end;}',
    '.tt-ol-cmt-msg-meta{display:flex;align-items:baseline;justify-content:space-between;gap:14px;padding:0 2px;}',
    '.tt-ol-cmt-msg-author{font-size:13.5px;line-height:1.3;font-weight:700;color:#134E3A;overflow-wrap:anywhere;}',
    '.tt-ol-cmt-msg.is-self .tt-ol-cmt-msg-author{color:#9B1D3D;}',
    '.tt-ol-cmt-msg-time{flex:0 0 auto;font-size:12.5px;line-height:1.3;font-weight:500;color:#64748B;font-variant-numeric:tabular-nums;white-space:nowrap;}',
    '.tt-ol-cmt-bubble{padding:12px 15px;border-radius:14px;background:#F3F4F6;color:#111827;font-size:14.5px;line-height:1.45;white-space:pre-wrap;word-break:break-word;}',
    '.tt-ol-cmt-msg.is-self .tt-ol-cmt-bubble{background:#E6F4EC;}',
    '.tt-ol-cmt-state{margin:auto 0;padding:28px 12px;text-align:center;font-size:14px;color:#64748B;display:flex;flex-direction:column;align-items:center;gap:10px;}',
    '.tt-ol-cmt-state.is-error{color:#B91C1C;}',
    '.tt-ol-cmt-retry{padding:6px 14px;border-radius:8px;border:1px solid #D1D5DB;background:#FFFFFF;color:#111827;font-size:13px;font-weight:600;cursor:pointer;}',
    '.tt-ol-cmt-foot{flex:0 0 auto;padding:12px 20px 14px;border-top:1px solid #E5E7EB;background:#FFFFFF;display:flex;flex-direction:column;gap:8px;}',
    '.tt-ol-cmt-send-err{font-size:12.5px;color:#B91C1C;font-weight:600;}',
    '.tt-ol-cmt-composer{display:flex;align-items:center;gap:10px;}',
    '.tt-ol-cmt-input{flex:1 1 auto;min-width:0;height:46px;min-height:46px;max-height:110px;padding:11px 14px;border-radius:12px;border:1px solid #D1D5DB;background:#F9FAFB;color:#111827;font-family:inherit;font-size:14.5px;line-height:1.4;resize:none;box-sizing:border-box;}',
    '.tt-ol-cmt-input::placeholder{color:#64748B;}',
    '.tt-ol-cmt-input:focus{outline:none;background:#FFFFFF;border-color:#9B1D3D;box-shadow:0 0 0 3px rgba(155,29,61,0.12);}',
    '.tt-ol-cmt-input:disabled{background:#F1F5F9;color:#94A3B8;cursor:not-allowed;}',
    '.tt-ol-cmt-send-btn{flex:0 0 auto;height:46px;min-width:74px;padding:0 20px;border:0;border-radius:12px;background:#9B1D3D;color:#FFFFFF;font-family:inherit;font-size:14.5px;font-weight:700;cursor:pointer;white-space:nowrap;}',
    '.tt-ol-cmt-send-btn:hover:not(:disabled){background:#7F1531;}',
    '.tt-ol-cmt-send-btn:disabled{opacity:0.6;cursor:not-allowed;}',
    '.tt-ol-cmt-foot-note{font-size:12px;line-height:1.3;color:#64748B;font-weight:500;}',
    '.tt-ol-cmt-backdrop.is-mobile-sheet{padding:0;align-items:flex-end;justify-content:stretch;}',
    '.tt-ol-cmt-backdrop.is-mobile-sheet .tt-ol-cmt-dialog{position:fixed;left:0;right:0;bottom:0;width:100%;max-width:none;max-height:86vh;max-height:86dvh;min-height:52vh;border-radius:20px 20px 0 0;box-shadow:0 -10px 36px rgba(15,23,42,0.2);}',
    '.tt-ol-cmt-backdrop.is-mobile-sheet .tt-ol-cmt-drag-pill{display:block;}',
    '.tt-ol-cmt-backdrop.is-mobile-sheet .tt-ol-cmt-head{padding:10px 18px 14px;}',
    '.tt-ol-cmt-backdrop.is-mobile-sheet .tt-ol-cmt-feed{padding:14px 18px;}',
    '.tt-ol-cmt-backdrop.is-mobile-sheet .tt-ol-cmt-foot{padding:12px 18px calc(14px + env(safe-area-inset-bottom,0px));}',
    '@media (max-width:767.98px){.tt-ol-cmt-backdrop{padding:0;align-items:flex-end;justify-content:stretch;}.tt-ol-cmt-dialog{position:fixed;left:0;right:0;bottom:0;width:100%;max-width:none;max-height:86vh;max-height:86dvh;min-height:52vh;border-radius:20px 20px 0 0;box-shadow:0 -10px 36px rgba(15,23,42,0.2);}.tt-ol-cmt-drag-pill{display:block;}.tt-ol-cmt-head{padding:10px 18px 14px;}.tt-ol-cmt-feed{padding:14px 18px;}.tt-ol-cmt-foot{padding:12px 18px calc(14px + env(safe-area-inset-bottom,0px));}}'
  ].join('\n');
  const target = doc.head || doc.documentElement || doc.body;
  if (target) target.appendChild(style);
}

function ensureOrderListSummaryBarStyles(doc) {
  if (!doc || typeof doc.getElementById !== 'function') return;
  if (doc.getElementById(SUMMARY_BAR_STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = SUMMARY_BAR_STYLE_ID;
  style.textContent = [
    '.ops-main:has(.tt-ol-summary-bar-slot){padding-bottom:0 !important;}',
    '.tt-ol-summary-bar-slot{position:sticky;bottom:0;z-index:40;margin-top:10px;padding:6px 0 8px;background:#F5F6F4;}',
    '@media (max-width:767.98px){.tt-ol-summary-bar-slot{position:sticky;bottom:0;z-index:9995;margin-top:8px;padding:4px 0 6px;background:#F5F6F4;}}',
    '.tt-ol-summary-bar{background:#FFFFFF;border:1px solid #E2E8F0;border-radius:14px;box-shadow:0 -6px 24px rgba(15,23,42,0.08);box-sizing:border-box;font-family:"Inter","Be Vietnam Pro",system-ui,-apple-system,sans-serif;}',
    '.tt-ol-summary-bar.is-desktop{padding:10px 18px 11px;}',
    '.tt-ol-sum-top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding-bottom:8px;border-bottom:1px solid #F1F5F9;flex-wrap:wrap;}',
    '.tt-ol-sum-top-left{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;}',
    '.tt-ol-sum-title{font-size:11.5px;font-weight:800;letter-spacing:0.03em;color:#0F172A;text-transform:uppercase;white-space:nowrap;}',
    '.tt-ol-sum-meta{font-size:12px;font-weight:500;color:#64748B;white-space:nowrap;}',
    '.tt-ol-sum-pending-badge{font-size:12px;font-weight:600;color:#B45309;white-space:nowrap;}',
    '.tt-ol-sum-top-right{display:flex;align-items:center;gap:10px;flex-shrink:0;}',
    '.tt-ol-sum-pager{display:inline-flex;align-items:center;gap:5px;}',
    '.tt-ol-sum-page-text{font-size:12px;font-weight:500;color:#64748B;margin-right:3px;white-space:nowrap;font-variant-numeric:tabular-nums;}',
    '.tt-ol-sum-page-btn{display:inline-flex;align-items:center;justify-content:center;min-width:26px;height:26px;padding:0 7px;border-radius:999px;border:1px solid #E2E8F0;background:#FFFFFF;color:#334155;font-size:12px;font-weight:700;cursor:pointer;font-variant-numeric:tabular-nums;}',
    '.tt-ol-sum-page-btn:hover:not(:disabled){background:#F8FAFC;border-color:#CBD5E1;}',
    '.tt-ol-sum-page-btn.is-active{background:#134E3A;border-color:#134E3A;color:#FFFFFF;}',
    '.tt-ol-sum-page-btn:disabled{opacity:0.45;cursor:not-allowed;}',
    '.tt-ol-sum-page-ellipsis{font-size:12px;color:#94A3B8;padding:0 3px;user-select:none;}',
    '.tt-ol-sum-unit{font-size:11.5px;font-weight:600;color:#64748B;letter-spacing:0.02em;white-space:nowrap;}',
    '.tt-ol-sum-metrics{display:flex;align-items:center;justify-content:space-between;gap:6px;padding-top:8px;flex-wrap:nowrap;overflow-x:auto;}',
    '.tt-ol-sum-metric{display:inline-flex;align-items:baseline;justify-content:space-between;gap:8px;flex:1 1 auto;min-width:0;padding:4px 8px;border-right:1px solid #F1F5F9;box-sizing:border-box;}',
    '.tt-ol-sum-metric:last-child{border-right:0;}',
    '.tt-ol-sum-metric.is-highlight{background:#E6F4EC;border-radius:10px;border-right:0;padding:5px 10px;}',
    '.tt-ol-sum-metric-k{font-size:11.5px;font-weight:500;color:#64748B;white-space:nowrap;}',
    '.tt-ol-sum-metric-v{font-size:13px;font-weight:800;color:#0F172A;white-space:nowrap;font-variant-numeric:tabular-nums;}',
    '.tt-ol-sum-metric.is-highlight .tt-ol-sum-metric-k{color:#134E3A;font-weight:600;}',
    '.tt-ol-sum-metric.is-highlight .tt-ol-sum-metric-v{color:#134E3A;}',
    '.tt-ol-sum-metric-v.is-pending{color:#B45309;font-size:12px;font-weight:700;}',
    '.tt-ol-summary-bar.is-mobile{border-radius:16px;box-shadow:0 -6px 22px rgba(15,23,42,0.12);padding:8px 10px;position:relative;z-index:9995;}',
    '.tt-ol-sum-mob-row{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1.08fr) 24px;align-items:center;gap:4px;}',
    '.tt-ol-sum-mob-cell{display:flex;flex-direction:column;gap:2px;min-width:0;padding:4px 3px;}',
    '.tt-ol-sum-mob-cell.is-highlight{background:#E6F4EC;border-radius:10px;padding:4px 6px;}',
    '.tt-ol-sum-mob-k{font-size:10.5px;font-weight:500;color:#64748B;white-space:normal;word-break:break-word;overflow-wrap:anywhere;line-height:1.2;}',
    '.tt-ol-sum-mob-v{font-size:11.5px;letter-spacing:-0.45px;font-weight:800;color:#0F172A;white-space:normal;word-break:break-word;overflow-wrap:anywhere;line-height:1.2;font-variant-numeric:tabular-nums;}',
    '.tt-ol-sum-mob-cell.is-highlight .tt-ol-sum-mob-k{color:#134E3A;font-weight:600;}',
    '.tt-ol-sum-mob-cell.is-highlight .tt-ol-sum-mob-v{color:#134E3A;}',
    '.tt-ol-sum-mob-v.is-pending{color:#B45309;font-size:12px;font-weight:700;}',
    '.tt-ol-sum-mob-toggle{display:inline-flex;align-items:center;justify-content:center;width:30px;height:36px;padding:0;border:0;border-radius:8px;background:transparent;color:#334155;cursor:pointer;}',
    '.tt-ol-sum-mob-toggle svg{width:18px;height:18px;transition:transform 0.18s ease;}',
    '.tt-ol-sum-mob-toggle.is-expanded svg{transform:rotate(180deg);}',
    '.tt-ol-sum-mob-detail{padding:2px 2px 10px;margin-bottom:8px;border-bottom:1px solid #E2E8F0;}',
    '.tt-ol-sum-mob-detail-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;flex-wrap:wrap;}',
    '.tt-ol-sum-mob-detail-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 10px;}',
    '.tt-ol-sum-mob-detail-item{display:flex;flex-direction:column;gap:2px;padding:6px 8px;border-radius:10px;background:#F8FAFC;}',
    '.tt-ol-sum-mob-detail-item.is-highlight{background:#E6F4EC;}'
  ].join('\n');
  const target = doc.head || doc.documentElement || doc.body;
  if (target) target.appendChild(style);
}

export function computeMorePopoverPosition({
  anchorRect = { top: 0, bottom: 0, left: 0, right: 0 },
  menuWidth = 204,
  menuHeight = 190,
  viewportWidth = 1366,
  viewportHeight = 768,
  summaryBarTop = null,
  safePad = 8,
  gap = 6
} = {}) {
  const vw = Math.max(320, Number(viewportWidth) || 1366);
  const vh = Math.max(320, Number(viewportHeight) || 768);
  const mw = Math.max(140, Number(menuWidth) || 204);
  const mh = Math.max(40, Number(menuHeight) || 190);
  const aTop = Number(anchorRect?.top) || 0;
  const aBottom = Number(anchorRect?.bottom) || aTop;
  const aRight = Number(anchorRect?.right) || (Number(anchorRect?.left) || 0);

  const hasSummaryTop = summaryBarTop !== null && summaryBarTop !== undefined && Number.isFinite(Number(summaryBarTop)) && Number(summaryBarTop) > 0;
  const bottomBoundary = hasSummaryTop
    ? Math.min(vh - safePad, Number(summaryBarTop) - safePad)
    : (vh - safePad);

  const spaceBelow = bottomBoundary - aBottom - gap;
  const spaceAbove = aTop - safePad - gap;

  let placement = 'down';
  let top = Math.max(safePad, aBottom + gap);
  let maxHeight = Math.max(120, Math.floor(bottomBoundary - top));
  let needsScroll = false;

  if (spaceBelow < mh + 10 && spaceAbove >= Math.min(mh, Math.max(0, spaceBelow))) {
    placement = 'up';
    maxHeight = Math.max(120, Math.floor(aTop - safePad - gap));
    top = Math.max(safePad, aTop - Math.min(mh, maxHeight) - gap);
    if (mh > maxHeight) needsScroll = true;
  } else {
    if (mh > maxHeight) needsScroll = true;
  }

  const preferredLeft = aRight - mw;
  const maxLeft = Math.max(safePad, vw - mw - safePad);
  const left = Math.max(safePad, Math.min(preferredLeft, maxLeft));

  return {
    top: Math.round(top),
    left: Math.round(left),
    placement,
    maxHeight: Math.round(maxHeight),
    needsScroll,
    zIndex: 99940
  };
}

export function formatSummaryVndComma(val, pendingLabel = 'Chờ giá/NET') {
  if (val === null || val === undefined || val === '') return pendingLabel;
  const n = Number(val);
  if (!Number.isFinite(n)) return pendingLabel;
  return Math.round(n).toLocaleString('en-US');
}

export function buildOrderListPaginationSequence(currentPage = 1, totalPages = 1) {
  const total = Math.max(1, Math.floor(Number(totalPages) || 1));
  const cur = Math.min(total, Math.max(1, Math.floor(Number(currentPage) || 1)));
  if (total <= 5) {
    const out = [];
    for (let i = 1; i <= total; i += 1) out.push(i);
    return out;
  }
  const pages = new Set([1, total, cur]);
  if (cur - 1 > 1) pages.add(cur - 1);
  if (cur + 1 < total) pages.add(cur + 1);
  const sorted = Array.from(pages).sort((a, b) => a - b);
  const seq = [];
  for (let i = 0; i < sorted.length; i += 1) {
    if (i > 0 && sorted[i] - sorted[i - 1] > 1) seq.push('...');
    seq.push(sorted[i]);
  }
  return seq;
}

export function computeLocalOrderListFilterSummary(orders = [], roleFlags = {}) {
  const list = Array.isArray(orders) ? orders : [];
  const canSeePaid = roleFlags?.canSeeActualPaid === true;
  const isTax = roleFlags?.isTaxAccountant === true;

  let activeOrderCount = 0;
  let cancelledExcludedCount = 0;
  let pendingPriceCount = 0;
  let pendingNetCount = 0;
  let pendingPriceOrNetCount = 0;
  let completeReceivableCount = 0;
  let completePayableCount = 0;
  let completeProfitCount = 0;
  let realizedProfitOrderCount = 0;

  let totalReceivable = 0;
  let actualReceived = 0;
  let remainingReceivable = 0;
  let totalPayable = 0;
  let actualPaid = 0;
  let remainingPayable = 0;
  let projectedProfit = 0;
  let actualProfit = 0;

  for (const o of list) {
    if (!o || typeof o !== 'object') continue;
    const st = String(o.status || '').trim().toLowerCase();
    if (st === 'cancelled' || st === 'canceled' || st === 'deleted' || o.isCancelled === true || o.isDeleted === true) {
      cancelledExcludedCount += 1;
      continue;
    }
    activeOrderCount += 1;

    const isPendingPrice = Boolean(
      String(o.pricingStatus || '').trim().toUpperCase() === 'PENDING_PRICE'
      || o.isPendingPrice === true
      || o.totalReceivable === null
    );
    const isPendingNet = Boolean(
      Number(o.netMissingCount || 0) > 0
      || o.hasCompleteNet === false
      || o.hasMissingNet === true
      || o.totalPayable === null
      || o.totalNet === null
    );

    if (isPendingPrice) pendingPriceCount += 1;
    if (isPendingNet) pendingNetCount += 1;
    if (isPendingPrice || isPendingNet) pendingPriceOrNetCount += 1;

    const ar = Math.max(0, Math.round(Number(o.actualReceived) || 0));
    actualReceived += ar;

    let tr = 0;
    if (!isPendingPrice) {
      completeReceivableCount += 1;
      tr = Math.max(0, Math.round(Number(o.totalReceivable) || 0));
      const remRec = (o.remainingReceivable !== undefined && o.remainingReceivable !== null && o.remainingReceivable !== '')
        ? Math.max(0, Math.round(Number(o.remainingReceivable) || 0))
        : Math.max(0, tr - ar);
      totalReceivable += tr;
      remainingReceivable += remRec;
    }

    const ap = Math.max(0, Math.round(Number(o.actualPaid) || 0));
    actualPaid += ap;

    let tp = 0;
    if (!isPendingNet) {
      completePayableCount += 1;
      tp = Math.max(0, Math.round(Number(o.totalPayable ?? o.totalNet) || 0));
      const remPay = resolveOrderRemainingPayable(o);
      totalPayable += tp;
      remainingPayable += remPay;
    }

    if (!isPendingPrice && !isPendingNet) {
      completeProfitCount += 1;
      const exp = resolveOrderProfit(o);
      if (exp.value !== null) projectedProfit += exp.value;
      const real = resolveOrderRealizedProfit(o);
      if (real.isAvailable && real.value !== null) {
        realizedProfitOrderCount += 1;
        actualProfit += real.value;
      }
    }
  }

  const hasPendingPrice = pendingPriceCount > 0;
  const hasPendingNet = pendingNetCount > 0;

  const summary = {
    totalMatchedCount: list.length,
    activeOrderCount,
    cancelledExcludedCount,
    pendingPriceCount,
    pendingNetCount,
    pendingPriceOrNetCount,
    hasPendingPrice,
    hasPendingNet,
    completeReceivableCount,
    completePayableCount,
    completeProfitCount,
    realizedProfitOrderCount,
    totalReceivable: (activeOrderCount > 0 && completeReceivableCount === 0 && hasPendingPrice) ? null : totalReceivable,
    actualReceived,
    remainingReceivable: (activeOrderCount > 0 && completeReceivableCount === 0 && hasPendingPrice) ? null : remainingReceivable
  };

  if (!isTax) {
    summary.totalPayable = (activeOrderCount > 0 && completePayableCount === 0 && hasPendingNet) ? null : totalPayable;
    if (canSeePaid) {
      summary.actualPaid = actualPaid;
      summary.remainingPayable = (activeOrderCount > 0 && completePayableCount === 0 && hasPendingNet) ? null : remainingPayable;
    }
    summary.projectedProfit = (activeOrderCount > 0 && completeProfitCount === 0 && (hasPendingPrice || hasPendingNet)) ? null : projectedProfit;
    summary.actualProfit = (activeOrderCount > 0 && completeProfitCount === 0 && (hasPendingPrice || hasPendingNet)) ? null : actualProfit;
  }

  return summary;
}

export function buildSalesExport14WorkbookSpec(rawRows = [], { tabName = 'EXPORT' } = {}) {
  const rows = (Array.isArray(rawRows) ? rawRows : []).map((r = {}) => {
    const hasMissingNet = Number(r.netMissingCount || 0) > 0
      || r.hasCompleteNet === false
      || r.hasMissingNet === true
      || (r.orderProfit === null && r.profitVnd === null)
      || r.estimatedCommissionDisplay === 'Chờ NET';
    const isPendingPrice = String(r.pricingStatus || '').toUpperCase() === 'PENDING_PRICE'
      || r.totalReceivable === null;
    const rawRec = coerceAccountingNumberCell(r.totalReceivableVnd ?? r.totalReceivable);
    const totalReceivableVnd = isPendingPrice
      ? ''
      : (rawRec !== null ? rawRec : 0);
    const rawPay = coerceAccountingNumberCell(r.totalPayableVnd ?? r.totalNet ?? r.totalPayable);
    const totalPayableVnd = hasMissingNet
      ? ''
      : (rawPay !== null ? rawPay : 0);
    const rawProfit = r.profitVnd ?? r.orderProfit;
    const coercedProfit = coerceAccountingNumberCell(rawProfit);
    const profitVnd = (hasMissingNet || isPendingPrice || coercedProfit === null)
      ? ''
      : coercedProfit;
    const rawComm = r.estimatedCommissionDisplay ?? r.estimatedCommissionVnd ?? r.commissionAmount;
    let estimatedCommissionDisplay;
    if (hasMissingNet) {
      estimatedCommissionDisplay = 'Chờ NET';
    } else if (isPendingPrice || rawComm === null || rawComm === undefined || rawComm === '') {
      estimatedCommissionDisplay = 'Chờ đủ dữ liệu';
    } else if (typeof rawComm === 'string' && !/^-?\d+(\.\d+)?$/.test(rawComm.trim())) {
      estimatedCommissionDisplay = rawComm.trim();
    } else {
      const nComm = coerceAccountingNumberCell(rawComm);
      estimatedCommissionDisplay = nComm !== null ? nComm : 'Chờ đủ dữ liệu';
    }
    const rawRem = coerceAccountingNumberCell(
      r.remainingReceivableVnd
        ?? r.remainingReceivable
        ?? (Number(totalReceivableVnd || 0) - Number(r.actualReceived || 0))
    );
    const remainingReceivableVnd = isPendingPrice
      ? ''
      : (rawRem !== null ? rawRem : 0);
    const rawBuyerDisplay = String(
      r.buyerDisplayName || r.ctvName || r.agencyName || (r.customerType === 'RETAIL' ? 'Khách lẻ' : '') || 'Khách lẻ'
    ).trim();
    const buyerDisplayName = /^RETAIL$/i.test(rawBuyerDisplay) ? 'Khách lẻ' : rawBuyerDisplay;
    const resolvedSrc = resolveOrderCustomerSourceDisplay(r);
    const rawSupplierSummary = String(r.supplierSummary || r.serviceName || r.serviceNames || r.primaryServiceName || '').trim();
    const rowStatus = String(r.status ?? r.orderStatus ?? '').trim().toLowerCase();
    const isCancelled = r.isCancelled === true
      || r.isDeleted === true
      || rowStatus === 'cancelled'
      || rowStatus === 'deleted'
      || /\[ĐÃ HỦY\]/i.test(rawSupplierSummary);
    const supplierSummary = isCancelled && !/\[ĐÃ HỦY\]/i.test(rawSupplierSummary)
      ? (rawSupplierSummary ? `[ĐÃ HỦY] ${rawSupplierSummary}` : '[ĐÃ HỦY]')
      : rawSupplierSummary;
    return {
      orderCode: String(r.orderCode || '').trim(),
      supplierSummary,
      supplierCodeRef: String(r.supplierCodeRef || r.primarySupplierCodeRef || r.code || '').trim(),
      guestRepName: String(r.guestRepName || r.guestName || '').trim(),
      checkIn: String(r.checkIn || '').slice(0, 10),
      checkOut: String(r.checkOut || '').slice(0, 10),
      totalReceivableVnd,
      totalPayableVnd,
      profitVnd,
      estimatedCommissionDisplay,
      remainingReceivableVnd,
      buyerDisplayName,
      customerSource: resolvedSrc.label || String(r.customerSourceLabel || r.customerSource || r.source || r.customerChannel || '').trim(),
      bookingDate: String(r.bookingDate || r.bookedDate || '').slice(0, 10)
    };
  });

  const activeRows = rows.filter((r) => !/\[ĐÃ HỦY\]/i.test(String(r.supplierSummary || '')));
  const sumRec = activeRows.reduce((s, r) => s + (typeof r.totalReceivableVnd === 'number' ? r.totalReceivableVnd : 0), 0);
  const sumPay = activeRows.reduce((s, r) => s + (typeof r.totalPayableVnd === 'number' ? r.totalPayableVnd : 0), 0);
  const sumProf = activeRows.reduce((s, r) => s + (typeof r.profitVnd === 'number' ? r.profitVnd : 0), 0);
  const sumRem = activeRows.reduce((s, r) => s + (typeof r.remainingReceivableVnd === 'number' ? r.remainingReceivableVnd : 0), 0);
  const lastRow = rows.length + 2;
  const summaryTopRow = {
    orderCode: activeRows.length === rows.length
      ? `TỔNG (${rows.length} đơn)`
      : `TỔNG (${activeRows.length}/${rows.length} đơn hiệu lực)`,
    totalReceivableVnd: rows.length > 0 ? { formula: `SUMIF(B3:B${lastRow},"<>*[ĐÃ HỦY]*",G3:G${lastRow})`, value: sumRec } : 0,
    totalPayableVnd: rows.length > 0 ? { formula: `SUMIF(B3:B${lastRow},"<>*[ĐÃ HỦY]*",H3:H${lastRow})`, value: sumPay } : 0,
    profitVnd: rows.length > 0 ? { formula: `SUMIF(B3:B${lastRow},"<>*[ĐÃ HỦY]*",I3:I${lastRow})`, value: sumProf } : 0,
    remainingReceivableVnd: rows.length > 0 ? { formula: `SUMIF(B3:B${lastRow},"<>*[ĐÃ HỦY]*",K3:K${lastRow})`, value: sumRem } : 0
  };

  return {
    tabName,
    columns: SALES_EXPORT_14_COLUMNS.map((c) => ({ ...c })),
    rows,
    summaryTopRow
  };
}

const ORDER_TABS = Object.freeze([
  { key: 'ALL', dataTab: 'all', label: 'Tất cả' },
  { key: 'BOOKING', dataTab: 'booking', label: 'Booking' },
  { key: 'RETAIL_SERVICE', dataTab: 'retail-service', label: 'Dịch vụ lẻ' },
  { key: 'TOUR_GROUP', dataTab: 'tour-group', label: 'Tour' },
  { key: 'CTV_REQUESTS', dataTab: 'ctv-requests', label: 'Yêu cầu CTV' },
  { key: 'PENDING_ATTACH', dataTab: 'pending-attach', label: 'Chờ gắn đơn' }
]);

function formatExportMonthLabel(ym) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || '').trim());
  if (!m) return 'Chọn tháng';
  return `Tháng ${m[2]}/${m[1]}`;
}

const ORDER_TYPE_LABELS = Object.freeze({
  BOOKING: 'Booking',
  RETAIL_SERVICE: 'Dịch vụ lẻ',
  TOUR_GROUP: 'Tour'
});

const STATUS_META = Object.freeze({
  confirmed: { label: 'Đã xác nhận', cls: 'st-confirmed' },
  waiting_supplier: { label: 'Chờ NCC', cls: 'st-waiting_supplier' },
  draft_unsent: { label: 'Chưa gửi', cls: 'st-draft_unsent' },
  completed: { label: 'Đã hoàn thành', cls: 'st-completed' },
  partially_cancelled: { label: 'HỦY MỘT PHẦN', cls: 'st-partially_cancelled' },
  cancelled: { label: 'ĐÃ HỦY', cls: 'st-cancelled' },
  send_error: { label: 'Cần xử lý', cls: 'st-send_error' }
});

const STATUS_OPTIONS = Object.freeze([
  { value: '', label: 'Tất cả' },
  { value: 'draft_unsent', label: 'Chưa gửi' },
  { value: 'waiting_supplier', label: 'Chờ NCC' },
  { value: 'confirmed', label: 'Đã xác nhận' },
  { value: 'completed', label: 'Đã hoàn thành' },
  { value: 'partially_cancelled', label: 'Hủy một phần' },
  { value: 'cancelled', label: 'Đã hủy' },
  { value: 'send_error', label: 'Cần xử lý / Gửi lỗi' }
]);

const DEFAULT_BRANCHES = Object.freeze(['Trụ sở', 'Hà Nội', 'Đà Nẵng', 'Phú Thọ', 'Online']);

const ACCOUNT_GROUP_OPTIONS = Object.freeze([
  { value: 'COMPANY_ACCOUNT', label: 'Công ty', fullLabel: 'Tài khoản công ty', bit: 1 },
  { value: 'PERSONAL_ACCOUNT', label: 'Cá nhân', fullLabel: 'Tài khoản cá nhân', bit: 2 },
  { value: 'CASH', label: 'Tiền mặt', fullLabel: 'Tiền mặt', bit: 4 }
]);

function getCurrentVnYm() {
  const vn = new Date(Date.now() + 7 * 3600_000);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function createDefaultState() {
  return {
    orderType: 'ALL',
    q: '',
    status: '',
    todoFilter: '',
    netFilter: '',
    excludeCancelled: false,
    ctvCategory: 'all',
    bookedFrom: '',
    bookedTo: '',
    checkInFrom: '',
    checkInTo: '',
    checkOutFrom: '',
    checkOutTo: '',
    dateFrom: '',
    dateTo: '',
    accountGroups: [],
    paymentSources: [],
    collectionMethod: '',
    paymentChannel: '',
    commissionStatus: '',
    customerPayStatus: '',
    supplierPayStatus: '',
    vatFilter: '',
    customerSource: '',
    staffId: '',
    salesEmail: '',
    branch: '',
    needFixOnly: false,
    exportMonth: getCurrentVnYm(),
    pageSize: '10',
    page: 1,
    filterOpen: false,
    scrollTop: 0
  };
}

let moduleState = createDefaultState();

export function getOpsOrderListState() {
  return { ...moduleState };
}

export function resetOpsOrderListState() {
  moduleState = createDefaultState();
}

function getSharedState(ctx) {
  if (ctx && typeof ctx === 'object') {
    if (!ctx.__opsOrderListState || typeof ctx.__opsOrderListState !== 'object') {
      ctx.__opsOrderListState = { ...moduleState };
    }
    return ctx.__opsOrderListState;
  }
  return moduleState;
}

function syncSharedState(ctx, state) {
  moduleState = { ...state };
  if (ctx && typeof ctx === 'object') {
    ctx.__opsOrderListState = { ...state };
  }
}

function formatNumberDot(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}`;
}

function formatVnd(amount) {
  return `${formatNumberDot(amount)}đ`;
}

function parseIsoDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
  if (!m) return null;
  return { year: m[1], month: m[2], day: m[3], iso: `${m[1]}-${m[2]}-${m[3]}` };
}

function formatViDateFull(iso) {
  const p = parseIsoDate(iso);
  if (!p) return '';
  return `${p.day}/${p.month}/${p.year}`;
}

function formatDateDesktopRange(checkIn, checkOut) {
  const a = parseIsoDate(checkIn);
  const b = parseIsoDate(checkOut);
  if (!a && !b) return 'Chưa có ngày';
  if (a && !b) return `${a.day}/${a.month}/${a.year}`;
  if (!a && b) return `${b.day}/${b.month}/${b.year}`;
  if (a.year === b.year) {
    return `${a.day}/${a.month} - ${b.day}/${b.month}/${b.year}`;
  }
  return `${a.day}/${a.month}/${a.year} - ${b.day}/${b.month}/${b.year}`;
}

function resolveHotelStayRange(order) {
  if (!order || typeof order !== 'object') return { checkIn: '', checkOut: '', serviceDate: '' };
  const topServiceDate = String(order.serviceDate || order.useDate || '').trim().slice(0, 10);
  const validTopServiceDate = /^\d{4}-\d{2}-\d{2}$/.test(topServiceDate) ? topServiceDate : '';
  if (Array.isArray(order.items) && order.items.length > 0) {
    const activeHotels = order.items.filter((it) => {
      if (!it) return false;
      const st = String(it.itemStatus || it.status || '').toLowerCase();
      if (st === 'cancelled') return false;
      const kind = String(it.serviceType || 'hotel').toLowerCase();
      return kind === 'hotel';
    });
    const pool = activeHotels.length > 0
      ? activeHotels
      : order.items.filter((it) => it && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled');
    const ins = pool.map((it) => String(it.checkIn || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    const outs = pool.map((it) => String(it.checkOut || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    const svcs = pool.map((it) => String(it.serviceDate || it.useDate || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    if (ins.length > 0 || outs.length > 0 || svcs.length > 0) {
      return { checkIn: ins[0] || '', checkOut: outs[outs.length - 1] || '', serviceDate: svcs[0] || validTopServiceDate };
    }
  }
  const activeIns = Array.isArray(order.activeHotelCheckIns)
    ? order.activeHotelCheckIns.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()
    : [];
  const activeOuts = Array.isArray(order.activeHotelCheckOuts)
    ? order.activeHotelCheckOuts.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()
    : [];
  const minIn = (order.hotelCheckInMin && /^\d{4}-\d{2}-\d{2}$/.test(order.hotelCheckInMin))
    ? order.hotelCheckInMin
    : (activeIns[0] || (order.status !== 'cancelled' ? order.checkIn : (order.cancelledHotelCheckIns?.[0] || order.checkIn)) || '');
  const maxOut = (order.hotelCheckOutMax && /^\d{4}-\d{2}-\d{2}$/.test(order.hotelCheckOutMax))
    ? order.hotelCheckOutMax
    : (activeOuts[activeOuts.length - 1] || order.checkOut || '');
  return { checkIn: minIn, checkOut: maxOut, serviceDate: validTopServiceDate };
}

function resolveSupplierCodeDisplay(order) {
  const code = String(order?.primarySupplierCodeRef || '').trim();
  const explicitStatus = String(order?.supplierCodeStatus || '').trim().toLowerCase();
  const missingCount = Math.max(0, Number(order?.missingCodeCount ?? order?.pendingCodeCount) || 0);
  if (explicitStatus === 'partial' || (code && missingCount > 0)) {
    return { text: 'Có CODE \u00b7 còn chờ', state: 'partial' };
  }
  if (code) {
    return { text: `CODE: ${code}`, state: 'ready' };
  }
  return { text: 'Chờ CODE', state: 'pending' };
}

function resolveOrderProfit(order) {
  if (order?.pricingStatus === 'PENDING_PRICE' || order?.isPendingPrice === true || order?.totalReceivable === null) {
    return { isPendingPrice: true, isMissing: false, value: null };
  }
  if (Number(order?.netMissingCount || 0) > 0) {
    return { isPendingPrice: false, isMissing: true, value: null };
  }
  if (typeof order?.orderProfit === 'number' && Number.isFinite(order.orderProfit)) {
    return { isPendingPrice: false, isMissing: false, value: Math.round(order.orderProfit) };
  }
  const tr = Math.max(0, Math.round(Number(order?.totalReceivable) || 0));
  const tp = Math.max(0, Math.round(Number(order?.totalPayable) || 0));
  return { isPendingPrice: false, isMissing: false, value: tr - tp };
}

export function resolveOrderRealizedProfit(order = {}) {
  const status = String(order?.status || '').trim().toLowerCase();
  if (status === 'cancelled' || order?.isDeleted === true) {
    return { isAvailable: false, value: null, display: '\u2014' };
  }
  const explicitRaw = order?.realizedProfit ?? order?.actualProfit ?? order?.profitActual;
  if (explicitRaw !== undefined && explicitRaw !== null && explicitRaw !== '') {
    const n = Number(explicitRaw);
    if (Number.isFinite(n)) {
      const rounded = Math.round(n);
      return { isAvailable: true, value: rounded, display: formatNumberDot(rounded) };
    }
  }
  const exp = resolveOrderProfit(order);
  if (exp.isPendingPrice || exp.isMissing || exp.value === null) {
    return { isAvailable: false, value: null, display: '\u2014' };
  }
  const tr = Math.max(0, Math.round(Number(order?.totalReceivable) || 0));
  const ar = Math.max(0, Math.round(Number(order?.actualReceived) || 0));
  const rem = order?.remainingReceivable !== undefined && order?.remainingReceivable !== null
    ? Math.max(0, Math.round(Number(order.remainingReceivable) || 0))
    : Math.max(0, tr - ar);
  if (tr <= 0 || rem > 0 || ar < tr) {
    return { isAvailable: false, value: null, display: '\u2014' };
  }
  const tp = Math.max(0, Math.round(Number(order?.totalPayable) || 0));
  const ap = order?.actualPaid !== undefined && order?.actualPaid !== null
    ? Math.max(0, Math.round(Number(order.actualPaid) || 0))
    : tp;
  const cost = Math.max(tp, ap);
  const val = Math.round(ar - cost);
  return { isAvailable: true, value: val, display: formatNumberDot(val) };
}

function resolveOrderRemainingPayable(order = {}) {
  if (order?.remainingPayable !== undefined && order?.remainingPayable !== null && order?.remainingPayable !== '') {
    const n = Number(order.remainingPayable);
    if (Number.isFinite(n)) return Math.max(0, Math.round(n));
  }
  const tp = Math.max(0, Math.round(Number(order?.totalPayable) || 0));
  const ap = Math.max(0, Math.round(Number(order?.actualPaid) || 0));
  const off = Math.max(0, Math.round(Number(order?.supplierCreditOffsetApprovedVnd ?? order?.supplierCreditOffsetVnd) || 0));
  return Math.max(0, tp - ap - off);
}

function extractOrderPaymentDueIso(order = {}) {
  // T29-M06: FIFO multi-installment schedule takes top priority
  if (Array.isArray(order?.paymentSchedules) && order.paymentSchedules.length > 0) {
    const tp = Math.max(0, Math.round(Number(order?.totalPayable) || 0));
    const ap = Math.max(0, Math.round(Number(order?.actualPaid) || 0));
    const off = Math.max(0, Math.round(Number(order?.supplierCreditOffsetApprovedVnd ?? order?.supplierCreditOffsetVnd) || 0));
    let pool = ap + off;
    if (!(tp > 0 && pool >= tp)) {
      const active = order.paymentSchedules
        .filter((s) => s && typeof s === 'object')
        .map((s) => ({
          dueDate: String(s.dueDate || s.date || '').trim().slice(0, 10),
          amountVnd: Math.max(0, Math.round(Number(s.amountVnd ?? s.amount) || 0)),
          status: String(s.status || '').trim().toLowerCase()
        }))
        .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s.dueDate) && s.status !== 'cancelled' && s.status !== 'voided')
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      for (const s of active) {
        if (s.status === 'paid' || s.status === 'completed') {
          if (s.amountVnd > 0) pool = Math.max(0, pool - s.amountVnd);
          continue;
        }
        if (s.amountVnd > 0 && pool >= s.amountVnd) {
          pool -= s.amountVnd;
          continue;
        }
        return s.dueDate;
      }
    }
  }
  const directCandidates = [
    order?.nextPaymentDueDate,
    order?.supplierPaymentDueDate,
    order?.paymentDueDate,
    order?.paymentDeadline,
    order?.payDueDate,
    order?.uncDueAt,
    order?.dueDate
  ];
  for (const c of directCandidates) {
    const raw = String(c || '').trim();
    if (!raw) continue;
    const p = parseIsoDate(raw);
    if (p) return p.iso;
    const vnMatch = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(raw);
    if (vnMatch) return `${vnMatch[3]}-${vnMatch[2]}-${vnMatch[1]}`;
  }
  if (Array.isArray(order?.items)) {
    for (const it of order.items) {
      if (!it || String(it.itemStatus || '').toLowerCase() === 'cancelled') continue;
      for (const c of [it.supplierPaymentDueDate, it.uncDueAt, it.paymentDeadline, it.codeReturnPaymentDeadline]) {
        const raw = String(c || '').trim();
        const p = parseIsoDate(raw);
        if (p) return p.iso;
      }
    }
  }
  return '';
}

export function resolvePaymentDueDisplay(order = {}, nowMs = Date.now()) {
  const tp = Math.max(0, Math.round(Number(order?.totalPayable) || 0));
  const remPay = resolveOrderRemainingPayable(order);
  const dueIso = extractOrderPaymentDueIso(order);
  const dateText = dueIso ? formatViDateFull(dueIso) : '\u2014';

  const explicitStatus = String(order?.paymentDueStatus || '').trim().toLowerCase();
  if ((tp > 0 && remPay === 0) || order?.supplierPaidFull === true || explicitStatus === 'paid_full') {
    return { dateIso: dueIso, dateText, displayText: 'Đã đủ', variant: 'paid_full', label: 'Đã đủ' };
  }
  if (explicitStatus === 'due' || explicitStatus === 'overdue' || explicitStatus === 'due_today') {
    return { dateIso: dueIso, dateText, displayText: dueIso ? dateText : 'Đến hạn', variant: 'due', label: 'Đến hạn' };
  }
  if (explicitStatus === 'due_soon' || explicitStatus === 'soon') {
    return { dateIso: dueIso, dateText, displayText: dueIso ? dateText : 'Sắp đến hạn', variant: 'due_soon', label: 'Sắp đến hạn' };
  }
  if (dueIso) {
    const vnNow = new Date(nowMs + 7 * 3600_000);
    const todayUtcMs = Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth(), vnNow.getUTCDate());
    const p = parseIsoDate(dueIso);
    const dueUtcMs = p ? Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day)) : NaN;
    if (Number.isFinite(dueUtcMs)) {
      const diffDays = Math.round((dueUtcMs - todayUtcMs) / 86400_000);
      if (diffDays <= 0) {
        return { dateIso: dueIso, dateText, displayText: dateText, variant: 'due', label: 'Đến hạn' };
      }
      if (diffDays <= 3) {
        return { dateIso: dueIso, dateText, displayText: dateText, variant: 'due_soon', label: 'Sắp đến hạn' };
      }
      return { dateIso: dueIso, dateText, displayText: dateText, variant: 'upcoming', label: 'Chưa đến hạn' };
    }
  }
  return { dateIso: '', dateText: '\u2014', displayText: 'Chưa có hạn', variant: 'none', label: 'Chưa có hạn' };
}

function formatCanonicalBranchCode(rawBranch) {
  const raw = String(rawBranch || '').trim();
  if (!raw) return '';
  const folded = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (folded === 'ONLINE') return 'ONLINE';
  if (folded === 'HQ' || folded === 'HO' || folded === 'TRUSO' || folded === 'HEADOFFICE' || folded.includes('TRUSO')) return 'HQ';
  if (folded === 'VPDN' || folded === 'DN' || folded.includes('DANANG')) return 'VPĐN';
  if (folded === 'VPPT' || folded === 'PT' || folded.includes('PHUTHO') || folded.includes('VIETTRI')) return 'VPPT';
  if (folded === 'VPHN' || folded === 'HN' || folded.includes('HANOI')) return 'VPHN';
  return raw.toUpperCase();
}

function formatOfficeDisplay(rawBranch, rawBranchCode, order = null) {
  const canonical = formatCanonicalBranchCode(rawBranchCode || rawBranch || '');
  if (canonical === 'HQ') return 'Trụ sở';
  if (canonical === 'VPĐN') return 'VP Đà Nẵng';
  if (canonical === 'VPHN') return 'VP Hà Nội';
  if (canonical === 'VPPT') return 'VP Phú Thọ';
  if (canonical === 'ONLINE') return 'Online';
  const raw = String(rawBranch || rawBranchCode || '').trim();
  if (!raw) {
    const sid = String(order?.salesStaffId || '').trim().toUpperCase();
    const semail = String(order?.salesEmail || '').trim().toLowerCase();
    if (sid === 'NV001' || sid === 'NV002' || semail === 'book.timestravel@gmail.com' || semail === 'ceo@timestravel.vn') {
      return 'Trụ sở';
    }
    return '';
  }
  return /^vp\b/i.test(raw) ? raw : `VP ${raw}`;
}

export function formatOfficeCodeForNvpt(rawBranch, rawBranchCode, order = null) {
  const sid = String(order?.salesStaffId || '').trim().toUpperCase();
  const semail = String(order?.salesEmail || '').trim().toLowerCase();
  const isHqExecutive = sid === 'NV001' || sid === 'NV002' || semail === 'book.timestravel@gmail.com' || semail === 'ceo@timestravel.vn';
  const canonical = formatCanonicalBranchCode(rawBranchCode || rawBranch || '');
  if (canonical === 'HQ') return 'Trụ sở';
  if (isHqExecutive && !canonical) return 'Trụ sở';
  if (canonical === 'VPĐN') return 'VPDN';
  if (canonical === 'VPHN') return 'VPHN';
  if (canonical === 'VPPT') return 'VPPT';
  if (canonical === 'ONLINE') return 'Online';
  const raw = String(rawBranchCode || rawBranch || '').trim();
  if (raw) return raw;
  return isHqExecutive ? 'Trụ sở' : 'Chưa phân VP';
}

export function buildCanonicalBranchOptions(orders = [], currentBranch = '') {
  const byCode = new Map();
  const addBranch = (raw) => {
    const clean = String(raw || '').trim();
    if (!clean) return;
    const code = formatCanonicalBranchCode(clean);
    if (!code || byCode.has(code)) return;
    const label = formatOfficeDisplay(clean, code);
    const value = code === 'HQ'
      ? 'Trụ sở'
      : (code === 'VPHN'
        ? 'Hà Nội'
        : (code === 'VPĐN'
          ? 'Đà Nẵng'
          : (code === 'VPPT'
            ? 'Phú Thọ'
            : (code === 'ONLINE' ? 'Online' : clean.replace(/^VP\s+/i, '').trim()))));
    byCode.set(code, { code, value, label });
  };
  for (const d of DEFAULT_BRANCHES) addBranch(d);
  for (const ord of (Array.isArray(orders) ? orders : [])) {
    if (ord?.branchCode || ord?.branch) addBranch(ord.branchCode || ord.branch);
  }
  if (currentBranch) addBranch(currentBranch);
  return Array.from(byCode.values());
}

function resolveStaffDisplayName(order) {
  if (!order || typeof order !== 'object') return '';
  if (typeof order.salesStaffName === 'string' && order.salesStaffName.trim()) {
    return order.salesStaffName.trim();
  }
  const candidate = String(order.salesName || '').trim();
  const localPart = String(order.salesEmail || '').trim().toLowerCase().split('@')[0] || '';
  const isGuestDup = Boolean(
    order.guestRepName && candidate.toLowerCase() === String(order.guestRepName).trim().toLowerCase()
  );
  if (candidate && !candidate.includes('@') && (!localPart || candidate.toLowerCase() !== localPart) && !isGuestDup) {
    return candidate;
  }
  return '';
}

function formatOfficeSalesDisplay(order) {
  const office = formatOfficeDisplay(order?.branch, order?.branchCode);
  const staffName = resolveStaffDisplayName(order);
  if (office && staffName) return `${office} - ${staffName}`;
  if (staffName) return staffName;
  if (office) return office;
  return 'Chưa phân công';
}

function resolveCustomerLineText(order) {
  const cType = String(order?.customerType || '').trim().toUpperCase();
  const ctv = String(order?.ctvName || '').trim();
  const agency = String(order?.agencyName || '').trim();
  const guest = String(order?.guestRepName || '').trim();
  if (cType === 'AGENCY' || cType === 'DAI_LY' || cType === 'ĐẠI LÝ') {
    const labelName = agency || ctv || guest || 'Chưa cập nhật';
    return `Đại lý \u00b7 ${labelName}`;
  }
  if (cType === 'CTV' || cType === 'COLLABORATOR' || cType === 'CTV_AGENCY') {
    const labelName = ctv || agency || guest || 'Chưa cập nhật';
    return `CTV \u00b7 ${labelName}`;
  }
  if (ctv) return `CTV \u00b7 ${ctv}`;
  if (agency) return `Đại lý \u00b7 ${agency}`;
  if (guest) return `Khách lẻ \u00b7 ${guest}`;
  return 'Khách lẻ \u00b7 Chưa cập nhật';
}

function resolveCommissionStatus(order) {
  const raw = String(order?.commissionStatus || '').trim().toLowerCase();
  if (raw === 'rejected') return 'rejected';
  if (raw === 'approved' || raw === 'paid') return 'approved';
  return 'pending';
}

function isOrderCancelledOrPartial(order) {
  const st = String(order?.status || '').trim().toLowerCase();
  return st === 'cancelled' || st === 'partially_cancelled';
}

function isAdminSoftDeleteEligible(order) {
  if (!order || typeof order !== 'object') return false;
  if (order.isDeleted === true || order.status === 'deleted') return false;
  if (order.supplierCodeConfirmed === true) return false;
  if (String(order.primarySupplierCodeRef || '').trim()) return false;
  if (String(order.supplierCodeRef || '').trim()) return false;
  if (Array.isArray(order.items) && order.items.some((it) => String(it?.supplierCodeRef || '').trim())) {
    return false;
  }
  const actualReceived = Math.max(0, Number(order.actualReceived) || 0);
  const actualPaid = Math.max(0, Number(order.actualPaid) || 0);
  if (actualReceived > 0 || actualPaid > 0) return false;
  if (order.hasActiveVouchers === true) return false;
  if (Array.isArray(order.activePendingPtcNos) && order.activePendingPtcNos.length > 0) return false;
  return true;
}

const COMMISSION_STATUS_META = Object.freeze({
  pending: { label: 'Chờ duyệt', cls: 'is-pending' },
  approved: { label: 'Đã duyệt', cls: 'is-approved' },
  rejected: { label: 'Không duyệt', cls: 'is-rejected' }
});

function normalizeFold(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function normalizeOrderRow(raw = {}) {
  const rawPricingStatus = String(raw.pricingStatus || '').trim().toUpperCase();
  const isPendingPrice = rawPricingStatus === 'PENDING_PRICE'
    || (raw.totalReceivable === null && rawPricingStatus !== 'COMPLETE');
  const pricingStatus = isPendingPrice
    ? 'PENDING_PRICE'
    : (rawPricingStatus === 'PARTIAL_PRICE' ? 'PARTIAL_PRICE' : 'COMPLETE');
  const totalReceivable = isPendingPrice
    ? null
    : Math.max(0, Math.round(Number(raw.totalReceivable) || 0));
  const actualReceived = Math.max(0, Math.round(Number(raw.actualReceived) || 0));
  const remainingReceivable = isPendingPrice
    ? null
    : (raw.remainingReceivable !== undefined && raw.remainingReceivable !== null
      ? Math.max(0, Math.round(Number(raw.remainingReceivable) || 0))
      : Math.max(0, totalReceivable - actualReceived));
  const totalPayable = Math.max(0, Math.round(Number(raw.totalPayable ?? raw.totalNet) || 0));
  const actualPaid = raw.actualPaid !== undefined && raw.actualPaid !== null
    ? Math.max(0, Math.round(Number(raw.actualPaid) || 0))
    : undefined;
  const orderType = String(raw.orderType || 'BOOKING').toUpperCase();
  const status = String(raw.status || 'draft_unsent').toLowerCase();
  const rawBookIso = String(raw.bookingDate || raw.bookedDate || '').trim().slice(0, 10);
  const bookedDate = /^\d{4}-\d{2}-\d{2}$/.test(rawBookIso) ? rawBookIso : '';
  const rawSvcIso = String(raw.serviceDate || raw.useDate || '').trim().slice(0, 10);
  const serviceDate = /^\d{4}-\d{2}-\d{2}$/.test(rawSvcIso) ? rawSvcIso : '';
  const checkIn = String(raw.checkIn || '').slice(0, 10);
  const checkOut = String(raw.checkOut || '').slice(0, 10);
  const activeHotelCheckIns = Array.isArray(raw.activeHotelCheckIns)
    ? raw.activeHotelCheckIns.map((d) => String(d || '').slice(0, 10)).filter(Boolean)
    : (checkIn ? [checkIn] : []);
  const hasExplicitActiveCheckOuts = Array.isArray(raw.activeHotelCheckOuts);
  const itemsArr = Array.isArray(raw.items) ? raw.items : [];
  const activeHotelCheckOuts = hasExplicitActiveCheckOuts
    ? raw.activeHotelCheckOuts.map((d) => String(d || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    : (itemsArr.length > 0
      ? Array.from(new Set(itemsArr
        .filter((it) => {
          if (!it || typeof it !== 'object') return false;
          const st = String(it.itemStatus || it.status || '').trim().toLowerCase();
          if (st === 'cancelled' || st === 'deleted') return false;
          const svc = String(it.serviceType || 'hotel').trim().toLowerCase();
          return !svc || svc === 'hotel' || svc === 'room' || svc === 'resort' || svc === 'villa' || svc === 'combo';
        })
        .map((it) => String(it.checkOut || '').slice(0, 10))
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))).sort()
      : (status !== 'cancelled' && /^\d{4}-\d{2}-\d{2}$/.test(checkOut) ? [checkOut] : []));
  const cancelledHotelCheckIns = Array.isArray(raw.cancelledHotelCheckIns)
    ? raw.cancelledHotelCheckIns.map((d) => String(d || '').slice(0, 10)).filter(Boolean)
    : [];
  const cancelledHotelCheckOuts = Array.isArray(raw.cancelledHotelCheckOuts)
    ? raw.cancelledHotelCheckOuts.map((d) => String(d || '').slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    : (itemsArr.length > 0
      ? Array.from(new Set(itemsArr
        .filter((it) => it && String(it.itemStatus || it.status || '').trim().toLowerCase() === 'cancelled')
        .map((it) => String(it.checkOut || '').slice(0, 10))
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))).sort()
      : (status === 'cancelled' && /^\d{4}-\d{2}-\d{2}$/.test(checkOut) ? [checkOut] : []));

  return {
    ...raw,
    orderCode: String(raw.orderCode || '').trim().toUpperCase(),
    orderName: String(raw.orderName || '').trim(),
    orderType: ORDER_TYPE_LABELS[orderType] ? orderType : 'BOOKING',
    status: STATUS_META[status] ? status : 'draft_unsent',
    guestRepName: String(raw.guestRepName || '').trim(),
    guestPhone: String(raw.guestPhone || '').trim(),
    ctvName: String(raw.ctvName || '').trim(),
    customerSource: resolveOrderCustomerSourceDisplay(raw).key,
    customerSourceLabel: resolveOrderCustomerSourceDisplay(raw).label,
    vatSummary: raw.vatSummary && typeof raw.vatSummary === 'object' ? { ...raw.vatSummary } : null,
    salesEmail: String(raw.salesEmail || '').trim().toLowerCase(),
    salesName: String(raw.salesName || '').trim(),
    salesStaffId: String(raw.salesStaffId || '').trim().toUpperCase(),
    salesStaffName: typeof raw.salesStaffName === 'string' ? raw.salesStaffName.trim() : undefined,
    branch: String(raw.branch || '').trim(),
    branchCode: formatCanonicalBranchCode(raw.branchCode || raw.branch || ''),
    primaryServiceName: String(raw.primaryServiceName || raw.supplierName || '').trim(),
    secondaryServiceLabel: String(raw.secondaryServiceLabel || raw.otherServicesLabel || '').trim(),
    itemCount: Math.max(1, Number(raw.itemCount) || 1),
    bookedDate,
    bookingDate: bookedDate,
    serviceDate,
    checkIn,
    checkOut,
    pricingStatus,
    isPendingPrice,
    hotelCheckInMin: String(raw.hotelCheckInMin || '').slice(0, 10),
    hotelCheckOutMax: String(raw.hotelCheckOutMax || '').slice(0, 10),
    activeHotelCheckIns,
    activeHotelCheckOuts,
    cancelledHotelCheckIns,
    cancelledHotelCheckOuts,
    _hasExplicitActiveCheckOuts: hasExplicitActiveCheckOuts,
    confirmedAccountMask: Math.max(0, Math.min(63, Number(raw.confirmedAccountMask) || 0)),
    editRequestState: String(raw.editRequestState || '').trim().toLowerCase(),
    commentCount: Math.max(0, Number(raw.commentCount ?? raw.commentsCount) || 0),
    commentsCount: Math.max(0, Number(raw.commentsCount ?? raw.commentCount) || 0),
    unreadCommentsCount: Math.max(
      0,
      Number(raw.unreadCommentsCount ?? raw.unreadCommentCount ?? raw.newCommentsCount ?? raw.newCommentCount) || 0
    ),
    hasUnreadComments: raw.hasUnreadComments === true
      || raw.hasNewComments === true
      || Math.max(0, Number(raw.unreadCommentsCount ?? raw.unreadCommentCount ?? raw.newCommentsCount ?? raw.newCommentCount) || 0) > 0,
    openEditRequestCount: Math.max(0, Number(raw.openEditRequestCount ?? raw.needFixCount) || 0),
    hasPendingRefund: raw.hasPendingRefund === true,
    totalRooms: Math.max(0, Number(raw.totalRooms) || 0),
    ...(() => {
      const collectedCodes = normalizeSupplierCodesList([
        ...(Array.isArray(raw.supplierCodes) ? raw.supplierCodes : []),
        raw.primarySupplierCodeRef,
        raw.supplierCodeRef,
        ...itemsArr.flatMap((it) => [
          ...(Array.isArray(it?.supplierCodes) ? it.supplierCodes : []),
          it?.supplierCodeRef,
          it?.primarySupplierCodeRef
        ]),
        ...(Array.isArray(raw.supplierCodeSummaries)
          ? raw.supplierCodeSummaries.flatMap((s) => [
            ...(Array.isArray(s?.supplierCodes) ? s.supplierCodes : []),
            s?.supplierCodeRef
          ])
          : [])
      ]);
      const resolvedPrimaryCode = String(
        raw.primarySupplierCodeRef
        || raw.supplierCodeRef
        || formatSupplierCodesDisplay(collectedCodes)
        || ''
      ).trim();
      return {
        primarySupplierCodeRef: resolvedPrimaryCode,
        supplierCodeRef: String(raw.supplierCodeRef || resolvedPrimaryCode || '').trim(),
        supplierCodes: collectedCodes
      };
    })(),
    supplierCodeStatus: String(raw.supplierCodeStatus || '').trim().toLowerCase(),
    missingCodeCount: Math.max(0, Number(raw.missingCodeCount ?? raw.pendingCodeCount) || 0),
    totalReceivable,
    actualReceived,
    remainingReceivable,
    totalPayable,
    ...(typeof raw.orderProfit === 'number' && Number.isFinite(raw.orderProfit)
      ? { orderProfit: Math.round(raw.orderProfit) }
      : {}),
    ...(actualPaid !== undefined ? { actualPaid } : {}),
    isLocked: raw.isLocked === true,
    isDeleted: raw.isDeleted === true || status === 'deleted',
    cancelRequestStatus: String(raw.cancelRequestStatus || '').trim().toLowerCase(),
    supplierCodeConfirmed: raw.supplierCodeConfirmed === true,
    hasActiveVouchers: raw.hasActiveVouchers === true,
    activePendingPtcNos: Array.isArray(raw.activePendingPtcNos) ? raw.activePendingPtcNos : [],
    commissionStatus: String(raw.commissionStatus || 'pending').toLowerCase(),
    invoiceStatus: String(raw.invoiceStatus || '').toLowerCase(),
    vatStatus: String(raw.vatStatus || raw.invoiceStatus || '').trim().toLowerCase(),
    vatConfirmedAt: String(raw.vatConfirmedAt || '').trim(),
    hasVatRequest: raw.hasVatRequest === true ? true : (raw.hasVatRequest === false ? false : undefined),
    requestedInvoiceAmount: (raw.requestedInvoiceAmount !== null && raw.requestedInvoiceAmount !== undefined && Number.isFinite(Number(raw.requestedInvoiceAmount)))
      ? Math.round(Number(raw.requestedInvoiceAmount))
      : null,
    companyName: String(raw.companyName || raw.customerOrCompanyName || '').trim(),
    taxCode: String(raw.taxCode || '').trim(),
    vatTargetType: String(raw.vatTargetType || (String(raw.taxCode || '').trim() ? 'company' : '')).trim().toLowerCase(),
    paymentSources: Array.isArray(raw.paymentSources) ? raw.paymentSources.map((s) => String(s || '').trim()).filter(Boolean) : [],
    paymentSourcesLabel: String(raw.paymentSourcesLabel || (Array.isArray(raw.paymentSources) ? raw.paymentSources.filter(Boolean).join(', ') : '')).trim(),
    payerNames: Array.isArray(raw.payerNames) ? raw.payerNames.map((s) => String(s || '').trim()).filter(Boolean) : [],
    payerNamesLabel: String(raw.payerNamesLabel || (Array.isArray(raw.payerNames) ? raw.payerNames.filter(Boolean).join(', ') : '')).trim(),
    payerEntityDisplay: String(raw.payerEntityDisplay || '').trim(),
    serviceType: String(raw.serviceType || '').trim().toLowerCase(),
    vatStatusLabel: String(raw.vatStatusLabel || '').trim(),
    vatBucket: raw.vatBucket && typeof raw.vatBucket === 'object' ? raw.vatBucket : null,
    invoiceNumber: String(raw.invoiceNumber || '').trim(),
    invoiceRequestId: String(raw.invoiceRequestId || '').trim(),
    needsInvoice: raw.needsInvoice === true,
    deleteRequested: raw.deleteRequested === true,
    netMissingCount: Math.max(0, Number(raw.netMissingCount) || 0),
    allotmentTag: String(raw.allotmentTag || '').trim(),
    updatedAtEpoch: Number(raw.updatedAtEpoch) || (Date.parse(raw.updatedAt || '') ? Math.floor(Date.parse(raw.updatedAt) / 1000) : 0)
  };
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

  if (kind === 'search') {
    const c = doc.createElementNS(ns, 'circle');
    c.setAttribute('cx', '9');
    c.setAttribute('cy', '9');
    c.setAttribute('r', '5.5');
    svg.appendChild(c);
    addPath('M13.5 13.5L17 17');
  } else if (kind === 'filter') {
    addPath('M3 5h14M6 10h8M8.5 15h3');
  } else if (kind === 'refresh') {
    addPath('M16.5 10a6.5 6.5 0 1 1-1.9-4.6L16.5 7M16.5 3.5V7H13');
  } else if (kind === 'alert') {
    addPath('M10 3.2L17.2 16H2.8L10 3.2z');
    addPath('M10 8v3.6M10 14.2h.01');
  } else if (kind === 'close') {
    addPath('M5.5 5.5l9 9M14.5 5.5l-9 9');
  } else if (kind === 'lock') {
    addPath('M6 9V6.8a4 4 0 0 1 8 0V9');
    addPath('M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  } else if (kind === 'unlock') {
    addPath('M6 9V6.8a4 4 0 0 1 7.6-1.7');
    addPath('M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  } else if (kind === 'more-h') {
    for (const cx of ['4.5', '10', '15.5']) {
      const dot = doc.createElementNS(ns, 'circle');
      dot.setAttribute('cx', cx);
      dot.setAttribute('cy', '10');
      dot.setAttribute('r', '1.4');
      dot.setAttribute('fill', 'currentColor');
      dot.setAttribute('stroke', 'none');
      svg.appendChild(dot);
    }
  } else if (kind === 'check') {
    addPath('M4.5 10.5l3.5 3.5 7.5-8');
  } else if (kind === 'x') {
    addPath('M5.5 5.5l9 9M14.5 5.5l-9 9');
  } else if (kind === 'download') {
    addPath('M10 3.5v9M6.5 9.5L10 13l3.5-3.5M4 15.5h12');
  } else if (kind === 'sheet') {
    addPath('M4 4.5A1.5 1.5 0 0 1 5.5 3h9A1.5 1.5 0 0 1 16 4.5v11a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 15.5v-11z');
    addPath('M4 8h12M9 8v9');
  } else if (kind === 'chevron-down') {
    addPath('M5.5 8l4.5 4.5L14.5 8');
  } else if (kind === 'chevron-up') {
    addPath('M5.5 12.5L10 8l4.5 4.5');
  } else if (kind === 'calendar') {
    addPath('M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 14.5v-9z');
    addPath('M7 2.8v2.4M13 2.8v2.4M4 8h12');
  } else if (kind === 'sparkle') {
    addPath('M10 3l1.6 4.4L16 9l-4.4 1.6L10 15l-1.6-4.4L4 9l4.4-1.6L10 3z');
  } else if (kind === 'pencil') {
    addPath('M13.8 4.2l2 2L7.2 14.8 4.5 15.5l.7-2.7 8.6-8.6z');
  } else if (kind === 'comment') {
    addPath('M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v6A1.5 1.5 0 0 1 14.5 13H8.5L5 16v-3H5.5A1.5 1.5 0 0 1 4 11.5v-6z');
  } else if (kind === 'accounting-note') {
    addPath('M5 3.5h10a1.5 1.5 0 0 1 1.5 1.5v10L12.5 17H5a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 5 3.5z');
    addPath('M7 8h6M7 11.5h4');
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

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

function resolveScrollContainer(hostEl) {
  let cur = hostEl;
  while (cur && cur !== hostEl.ownerDocument?.body && cur !== hostEl.ownerDocument?.documentElement) {
    if (cur.id === 'tt-ops-root' || cur.classList?.contains('tt-ops-main') || cur.classList?.contains('tt-ops-body')) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return hostEl?.ownerDocument?.defaultView || null;
}

function readScrollPos(scroller) {
  if (!scroller) return 0;
  if (typeof scroller.scrollTop === 'number') return scroller.scrollTop;
  if (typeof scroller.scrollY === 'number') return scroller.scrollY;
  return 0;
}

function writeScrollPos(scroller, top) {
  if (!scroller || !Number.isFinite(top) || top < 0) return;
  if (typeof scroller.scrollTop === 'number') {
    scroller.scrollTop = top;
  } else if (typeof scroller.scrollTo === 'function') {
    scroller.scrollTo(0, top);
  }
}

function normalizePaymentSourceCode(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!s) return '';
  if (s === 'company' || s === 'company_account' || s === 'tk_cong_ty' || s === 'cong_ty') return 'company';
  if (s === 'pl' || s === 'personal_pl' || s === 'tk_pl') return 'pl';
  if (s === 'nts' || s === 'personal_nts' || s === 'tk_nts') return 'nts';
  if (s === 'other' || s === 'nguon_khac' || s === 'cash' || s === 'personal_other') return 'other';
  return '';
}

function resolveOrderPaymentSourceCodes(order = {}, canSeePaid = false) {
  const out = new Set();
  const candidates = [];
  if (Array.isArray(order.paymentSources)) candidates.push(...order.paymentSources);
  if (Array.isArray(order.cashSources)) candidates.push(...order.cashSources);
  if (Array.isArray(order.sourceGroups)) candidates.push(...order.sourceGroups);
  if (order.paymentSource) candidates.push(order.paymentSource);
  if (order.sourceGroup) candidates.push(order.sourceGroup);
  for (const c of candidates) {
    const norm = normalizePaymentSourceCode(c);
    if (norm) out.add(norm);
  }
  const rawMask = Math.max(0, Math.min(63, Number(order.confirmedAccountMask) || 0));
  const effMask = canSeePaid ? rawMask : (rawMask & 7);
  if ((effMask & (1 | (1 << 3))) !== 0) out.add('company');
  if ((effMask & (2 | (2 << 3))) !== 0 && !out.has('pl') && !out.has('nts')) {
    out.add('pl');
    out.add('nts');
  }
  if ((effMask & (4 | (4 << 3))) !== 0) out.add('other');
  return out;
}

function resolveOrderCollectionMethods(order = {}) {
  const out = new Set();
  const addNorm = (raw) => {
    const s = String(raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
    if (!s) return;
    if (s === 'qr_code' || s === 'qr' || s === 'qr_tingee' || s === 'vietqr') out.add('qr_code');
    else if (s === 'bank_transfer' || s === 'transfer' || s === 'ck_thuong') out.add('bank_transfer');
    else if (s === 'mixed_qr_and_transfer') {
      out.add('qr_code');
      out.add('bank_transfer');
    } else if (s === 'cash' || s === 'tien_mat') out.add('cash');
    else if (s === 'other' || s === 'hinh_thuc_khac') out.add('other');
  };
  if (Array.isArray(order.collectionMethods)) {
    for (const m of order.collectionMethods) addNorm(m);
  }
  addNorm(order.collectionMethod);
  addNorm(order.paymentMethodTag);
  const qrInfo = resolveOrderQrBadgeState(order);
  if (qrInfo.variant === 'qr_tingee') out.add('qr_code');
  else if (qrInfo.variant === 'mixed_qr_and_transfer') {
    out.add('qr_code');
    out.add('bank_transfer');
  } else if (qrInfo.variant === 'bank_transfer') {
    out.add('bank_transfer');
  }
  const rawMask = Math.max(0, Math.min(63, Number(order.confirmedAccountMask) || 0));
  if ((rawMask & 4) !== 0) out.add('cash');
  return out;
}

function countActiveAdvancedFilters(state, roleFlags) {
  let n = 0;
  if (state.bookedFrom || state.bookedTo) n += 1;
  if (state.checkInFrom || state.checkInTo || state.dateFrom || state.dateTo) n += 1;
  if (state.checkOutFrom || state.checkOutTo) n += 1;
  if (state.status) n += 1;
  if (state.todoFilter) n += 1;
  if (state.netFilter) n += 1;
  if (roleFlags.canFilterSales && (state.staffId || state.salesEmail)) n += 1;
  if (roleFlags.canFilterCommission && state.commissionStatus) n += 1;
  if (state.customerPayStatus) n += 1;
  if (roleFlags.canFilterSupplierPay && state.supplierPayStatus) n += 1;
  if (state.vatFilter) n += 1;
  if (state.customerSource) n += 1;
  if (roleFlags.isTaxAccountant && state.vatStatus) n += 1;
  if (roleFlags.isTaxAccountant && state.vatTargetType) n += 1;
  if (roleFlags.isTaxAccountant && (state.amountMin !== '' && state.amountMin !== null && state.amountMin !== undefined || state.amountMax !== '' && state.amountMax !== null && state.amountMax !== undefined)) n += 1;
  if (roleFlags.isTaxAccountant && state.serviceType) n += 1;
  if (Array.isArray(state.paymentSources) && state.paymentSources.length > 0) n += 1;
  else if (Array.isArray(state.accountGroups) && state.accountGroups.length > 0) n += 1;
  if (state.collectionMethod || state.paymentChannel) n += 1;
  if (state.needFixOnly === true) n += 1;
  return n;
}

function isOrderHasCodeUnreturnedLocal(order) {
  if (!order || typeof order !== 'object') return false;
  if (order.isDeleted === true) return false;
  const st = String(order.status || '').trim().toLowerCase();
  if (st === 'cancelled' || st === 'deleted') return false;
  if (order.unreturnedCodeItemsCount !== undefined && order.unreturnedCodeItemsCount !== null) {
    const cnt = Number(order.unreturnedCodeItemsCount);
    if (Number.isFinite(cnt)) return cnt > 0;
  }
  if (Array.isArray(order.items) && order.items.length > 0) {
    return order.items.some((it) => {
      if (!it || typeof it !== 'object') return false;
      const itSt = String(it.itemStatus || it.status || '').trim().toLowerCase();
      if (itSt === 'cancelled' || itSt === 'deleted') return false;
      const hasCode = Boolean(String(it.supplierCodeRef || '').trim());
      return hasCode && it.codeReturnedToCtv !== true && it.codeReturnedToCustomer !== true && it.codeDeliveredToCustomer !== true;
    });
  }
  return Boolean(String(order.primarySupplierCodeRef || '').trim())
    && order.codeReturnedToCustomer !== true
    && order.codeReturnedToCtv !== true
    && order.codeDeliveredToCustomer !== true;
}

function isOrderMissingNetLocal(order) {
  if (!order || typeof order !== 'object') return false;
  if (order.isDeleted === true) return false;
  const st = String(order.status || '').trim().toLowerCase();
  if (st === 'cancelled' || st === 'deleted') return false;
  if (order.pricingStatus === 'PENDING_PRICE' || order.isPendingPrice === true) return false;
  if (Array.isArray(order.items) && order.items.length > 0) {
    const activeItems = order.items.filter((it) => {
      if (!it || typeof it !== 'object') return false;
      const itSt = String(it.itemStatus || it.status || '').trim().toLowerCase();
      return itSt !== 'cancelled' && itSt !== 'deleted' && it.isDeleted !== true;
    });
    if (activeItems.length > 0) {
      const anyMissing = activeItems.some((it) => {
        if (Number(it.netMissingCount) > 0 || String(it.netStatus || '').trim().toLowerCase() === 'missing') return true;
        const rawItemNet = it.itemNetTotal ?? it.lineNetTotal ?? it.netTotal;
        if (rawItemNet === null || rawItemNet === undefined || String(rawItemNet).trim() === '') return true;
        return !Number.isFinite(Number(rawItemNet)) || Number(rawItemNet) <= 0;
      });
      if (anyMissing) return true;
    }
  }
  if (Number(order.netMissingCount || 0) > 0) return true;
  if (order.hasCompleteNet === false) return true;
  const rawNet = (order.totalNet !== undefined && order.totalNet !== null && String(order.totalNet).trim() !== '')
    ? order.totalNet
    : order.totalPayable;
  const netMissingByVal = rawNet === undefined || rawNet === null || String(rawNet).trim() === '' || Number(rawNet) <= 0;
  return netMissingByVal && (order.orderProfit === null || order.orderProfit === undefined);
}

function filterOrdersLocally(orders, state, roleFlags = {}) {
  const qFold = normalizeFold(state.q);
  const checkInFrom = state.checkInFrom || state.dateFrom || '';
  const checkInTo = state.checkInTo || state.dateTo || '';
  const checkOutFrom = state.checkOutFrom || '';
  const checkOutTo = state.checkOutTo || '';
  const bookedFrom = state.bookedFrom || '';
  const bookedTo = state.bookedTo || '';
  const accountGroups = Array.isArray(state.accountGroups) ? state.accountGroups : [];
  const isFilteringCancelled = state.status === 'cancelled';
  const canSeePaid = roleFlags.canSeeActualPaid === true;

  let reqAccountMask = 0;
  for (const val of accountGroups) {
    const opt = ACCOUNT_GROUP_OPTIONS.find((x) => x.value === val);
    if (!opt) continue;
    reqAccountMask |= canSeePaid ? (opt.bit | (opt.bit << 3)) : opt.bit;
  }

  const seenOrderCodes = new Set();

  return orders.filter((ord) => {
    if (state.excludeCancelled === true && (ord.status === 'cancelled' || ord.status === 'deleted' || ord.isDeleted === true)) {
      return false;
    }
    if (state.orderType && state.orderType !== 'ALL' && ord.orderType !== state.orderType) {
      return false;
    }
    if (state.status && ord.status !== state.status) {
      return false;
    }
    if (state.todoFilter === 'has_code_unreturned' && !isOrderHasCodeUnreturnedLocal(ord)) {
      return false;
    }
    if (state.todoFilter === 'waiting_code') {
      const st = String(ord.status || '').trim().toLowerCase();
      const hasCode = Boolean(String(ord.primarySupplierCodeRef || '').trim());
      if (st === 'cancelled' || st === 'deleted' || st === 'draft_unsent' || st === 'send_error') return false;
      if (!(st === 'waiting_supplier' || (!hasCode && st !== 'completed'))) return false;
    }
    if (state.todoFilter === 'unsent_orders') {
      const st = String(ord.status || '').trim().toLowerCase();
      if (st !== 'draft_unsent' && st !== 'send_error') return false;
    }
    if ((state.netFilter === 'missing_net' || state.todoFilter === 'missing_net') && !isOrderMissingNetLocal(ord)) {
      return false;
    }
    if (state.needFixOnly === true) {
      const ers = String(ord.editRequestState || '').toLowerCase();
      if (ers !== 'open' && ers !== 'submitted_recheck') return false;
    }
    if (roleFlags.canFilterSales && (state.staffId || state.salesEmail)) {
      const targetStaffId = String(state.staffId || '').trim().toUpperCase();
      const targetEmail = String(state.salesEmail || '').trim().toLowerCase();
      const ordStaffId = String(ord.salesStaffId || '').trim().toUpperCase();
      const ordEmail = String(ord.salesEmail || '').trim().toLowerCase();
      const matchedStaff = (targetStaffId && ordStaffId === targetStaffId)
        || (targetEmail && ordEmail === targetEmail)
        || (targetStaffId && targetStaffId.includes('@') && ordEmail === targetStaffId.toLowerCase());
      if (!matchedStaff) return false;
    }
    if (roleFlags.canFilterCommission && state.commissionStatus) {
      if (ord.status === 'cancelled' || ord.isDeleted) return false;
      if (resolveCommissionStatus(ord) !== state.commissionStatus) return false;
    }
    if (state.customerPayStatus) {
      const isPendingPrice = ord.pricingStatus === 'PENDING_PRICE' || ord.isPendingPrice === true || ord.totalReceivable === null;
      const tr = isPendingPrice ? 0 : Math.max(0, Math.round(Number(ord.totalReceivable) || 0));
      const ar = Math.max(0, Math.round(Number(ord.actualReceived) || 0));
      const rem = isPendingPrice ? null : Math.max(0, Math.round(Number(ord.remainingReceivable ?? (tr - ar)) || 0));
      if (state.customerPayStatus === 'unpaid' && ar > 0) return false;
      if (state.customerPayStatus === 'partial' && !(ar > 0 && (isPendingPrice || (rem !== null && rem > 0)))) return false;
      if (state.customerPayStatus === 'paid' && !(!isPendingPrice && tr > 0 && rem === 0 && ar >= tr)) return false;
    }
    if (roleFlags.canFilterSupplierPay && state.supplierPayStatus) {
      const tp = Math.max(0, Math.round(Number(ord.totalPayable) || 0));
      const ap = Math.max(0, Math.round(Number(ord.actualPaid) || 0));
      const remPay = resolveOrderRemainingPayable(ord);
      if (state.supplierPayStatus === 'unpaid' && ap > 0) return false;
      if (state.supplierPayStatus === 'partial' && !(tp > 0 && ap > 0 && remPay > 0)) return false;
      if (state.supplierPayStatus === 'paid' && !(tp > 0 && remPay === 0)) return false;
    }
    if (state.vatFilter) {
      const vatInfo = resolveOrderVatBadgeState(ord);
      const hasExplicitReq = ord.hasVatRequest === true || (ord.hasVatRequest !== false && vatInfo.visible);
      if (state.vatFilter === 'requested' && !hasExplicitReq) return false;
      if (state.vatFilter === 'not_requested' && hasExplicitReq) return false;
    }
    if (state.customerSource) {
      const targetSrc = getStrictOrderCustomerSourceKey(state.customerSource);
      if (targetSrc) {
        const ordSrc = getStrictOrderCustomerSourceKey(ord.customerSource || ord.customerSourceLabel || '');
        if (ordSrc !== targetSrc) return false;
      }
    }
    if (roleFlags.isTaxAccountant && state.vatStatus) {
      const wantVatSt = String(state.vatStatus || '').trim().toLowerCase();
      const bkt = ord.vatBucket?.bucket || resolveVatOpenQueueBucket(null, ord).bucket;
      if (wantVatSt === 'unissued') {
        if (bkt === 'issued') return false;
      } else if (bkt !== wantVatSt) {
        return false;
      }
    }
    if (roleFlags.isTaxAccountant && state.vatTargetType) {
      const wantTarget = String(state.vatTargetType || '').trim().toLowerCase();
      const hasMst = Boolean(String(ord.taxCode || '').trim()) || String(ord.vatTargetType || '').toLowerCase() === 'company';
      if (wantTarget === 'company' && !hasMst) return false;
      if (wantTarget === 'individual' && hasMst) return false;
    }
    if (roleFlags.isTaxAccountant && (state.amountMin || state.amountMax)) {
      const minV = parseVndDots(state.amountMin);
      const maxV = parseVndDots(state.amountMax);
      const basis = state.amountBasis === 'requestedInvoiceAmount' ? 'requestedInvoiceAmount' : 'totalReceivable';
      const val = basis === 'requestedInvoiceAmount'
        ? (ord.requestedInvoiceAmount !== null && ord.requestedInvoiceAmount !== undefined ? Number(ord.requestedInvoiceAmount) : null)
        : (ord.totalReceivable !== null && ord.totalReceivable !== undefined ? Number(ord.totalReceivable) : null);
      if (val === null || !Number.isFinite(val)) return false;
      if (minV !== null && val < minV) return false;
      if (maxV !== null && val > maxV) return false;
    }
    if (roleFlags.isTaxAccountant && state.serviceType) {
      const wantSvc = String(state.serviceType || '').trim().toLowerCase();
      const ordSvc = String(ord.serviceType || '').trim().toLowerCase();
      if (wantSvc === 'hotel') {
        if (ordSvc && !['hotel', 'room', 'resort', 'villa', 'combo'].includes(ordSvc)) return false;
        if (!ordSvc && ord.orderType !== 'BOOKING') return false;
      } else if (wantSvc === 'ticket') {
        if (!['ticket', 'tickets', 've'].includes(ordSvc) && ord.orderType !== 'RETAIL_SERVICE') return false;
      } else if (wantSvc === 'tour') {
        if (!['tour', 'landtour', 'combo'].includes(ordSvc) && ord.orderType !== 'TOUR_TICKET') return false;
      } else if (wantSvc === 'retail') {
        if (ordSvc !== 'retail' && ord.orderType !== 'RETAIL_SERVICE') return false;
      }
    }
    if (Array.isArray(state.paymentSources) && state.paymentSources.length > 0) {
      const ordSources = resolveOrderPaymentSourceCodes(ord, canSeePaid);
      const matchedSrc = state.paymentSources.some((src) => ordSources.has(src));
      if (!matchedSrc) return false;
    }
    if (state.collectionMethod) {
      const methods = resolveOrderCollectionMethods(ord);
      if (!methods.has(state.collectionMethod)) return false;
    }
    if (state.paymentChannel) {
      const qrInfo = resolveOrderQrBadgeState(ord);
      if (state.paymentChannel === 'has_qr' && qrInfo.variant !== 'qr_tingee' && qrInfo.variant !== 'mixed_qr_and_transfer') {
        return false;
      }
      if (state.paymentChannel === 'qr_tingee' && qrInfo.variant !== 'qr_tingee') {
        return false;
      }
      if (state.paymentChannel === 'mixed_qr_and_transfer' && qrInfo.variant !== 'mixed_qr_and_transfer') {
        return false;
      }
      if (state.paymentChannel === 'bank_transfer' && qrInfo.variant !== 'bank_transfer') {
        return false;
      }
    }
    if (state.branch) {
      const targetCode = formatCanonicalBranchCode(state.branch);
      const ordCode = formatCanonicalBranchCode(ord.branchCode || ord.branch || '');
      if (targetCode && ordCode) {
        if (ordCode !== targetCode) return false;
      } else {
        const targetBr = normalizeFold(state.branch).replace(/^vp\s+/, '');
        const ordBr = normalizeFold(ord.branch).replace(/^vp\s+/, '');
        if (ordBr !== targetBr) return false;
      }
    } else if (roleFlags.enforceAssignedBranchScope && roleFlags.assignedBranchCode) {
      const ordCode = formatCanonicalBranchCode(ord.branchCode || ord.branch || '');
      if (ordCode && ordCode !== roleFlags.assignedBranchCode) return false;
    }
    if (bookedFrom || bookedTo) {
      const refBooked = ord.bookedDate || '';
      if (bookedFrom && refBooked && refBooked < bookedFrom) return false;
      if (bookedTo && refBooked && refBooked > bookedTo) return false;
      if (!refBooked) return false;
    }
    if (checkInFrom || checkInTo) {
      if (ord.orderType === 'RETAIL_SERVICE') return false;
      let dates = [];
      if (ord.status === 'cancelled') {
        if (!isFilteringCancelled) return false;
        dates = Array.from(new Set([
          ...(Array.isArray(ord.cancelledHotelCheckIns) ? ord.cancelledHotelCheckIns : []),
          ...(ord.checkIn ? [ord.checkIn] : [])
        ]));
      } else {
        dates = Array.isArray(ord.activeHotelCheckIns) && ord.activeHotelCheckIns.length > 0
          ? ord.activeHotelCheckIns
          : (ord.checkIn ? [ord.checkIn] : []);
      }
      const matched = dates.some((d) => (!checkInFrom || d >= checkInFrom) && (!checkInTo || d <= checkInTo));
      if (!matched) return false;
    }
    if (checkOutFrom || checkOutTo) {
      if (ord.orderType === 'RETAIL_SERVICE' && (!Array.isArray(ord.activeHotelCheckOuts) || ord.activeHotelCheckOuts.length === 0)) {
        return false;
      }
      let outDates = [];
      if (ord.status === 'cancelled') {
        if (!isFilteringCancelled) return false;
        outDates = Array.from(new Set([
          ...(Array.isArray(ord.cancelledHotelCheckOuts) ? ord.cancelledHotelCheckOuts : []),
          ...(ord.checkOut ? [ord.checkOut] : [])
        ]));
      } else {
        const activeOuts = Array.isArray(ord.activeHotelCheckOuts) ? ord.activeHotelCheckOuts : [];
        outDates = activeOuts.length > 0
          ? activeOuts
          : (ord._hasExplicitActiveCheckOuts ? [] : (ord.checkOut ? [ord.checkOut] : []));
      }
      const matchedOut = outDates.some((d) => (!checkOutFrom || d >= checkOutFrom) && (!checkOutTo || d <= checkOutTo));
      if (!matchedOut) return false;
    }
    if (reqAccountMask > 0) {
      const rawMask = Math.max(0, Math.min(63, Number(ord.confirmedAccountMask) || 0));
      const effMask = canSeePaid ? rawMask : (rawMask & 7);
      if ((effMask & reqAccountMask) === 0) return false;
    }
    if (qFold) {
      const hay = normalizeFold([
        ord.orderCode,
        ord.primarySupplierCodeRef,
        ord.primaryServiceName,
        ord.guestRepName,
        ord.guestPhone,
        ord.ctvName,
        ord.customerSourceLabel,
        ord.salesName,
        ord.branch,
        ord.companyName,
        ord.taxCode,
        ord.payerNamesLabel,
        ord.paymentSourcesLabel
      ].join(' '));
      if (!hay.includes(qFold)) return false;
    }
    const dedupeCode = String(ord.orderCode || '').trim().toUpperCase();
    if (dedupeCode) {
      if (seenOrderCodes.has(dedupeCode)) return false;
      seenOrderCodes.add(dedupeCode);
    }
    return true;
  });
}

function isCheckboxRbacSourceList(rbacSource) {
  const s = String(rbacSource || '').trim().toLowerCase();
  return s === 'phan_quyen_75col_a_bw' || s === 'phan_quyen_76col_a_bx' || s === 'phan_quyen_78col_a_bz';
}

function isOwnOrderForListActor(actor = {}, order = {}) {
  if (!actor || typeof actor !== 'object' || !order || typeof order !== 'object') return false;
  const actorUid = String(actor.uid || '').trim();
  const orderUid = String(order.salesUid || order.createdByUid || '').trim();
  if (actorUid && orderUid && actorUid === orderUid) return true;
  const actorEmail = String(actor.email || '').trim().toLowerCase();
  const orderSalesEmail = String(order.salesEmail || '').trim().toLowerCase();
  const orderCreatedBy = String(order.createdBy || order.createdByEmail || '').trim().toLowerCase();
  if (actorEmail && ((orderSalesEmail && actorEmail === orderSalesEmail) || (orderCreatedBy && actorEmail === orderCreatedBy))) {
    return true;
  }
  const actorStaffId = String(actor.staffId || '').trim().toUpperCase();
  const orderStaffId = String(order.salesStaffId || '').trim().toUpperCase();
  if (actorStaffId && orderStaffId && actorStaffId === orderStaffId) return true;
  return false;
}

function resolveOrderListAccountingSubrole(actor = {}) {
  if (!actor || typeof actor !== 'object') return '';
  const explicit = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (explicit === 'accountant_general' || explicit === 'accountant_tax' || explicit === 'accountant_payment') {
    return explicit;
  }
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'accountant_tax' || persona === 'accountant_payment') return persona;
  if (persona === 'accountant') return 'accountant_general';
  if (persona === 'founder' || persona === 'manager' || persona === 'sales') return '';
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return '';
  const emailLower = String(actor.email || '').trim().toLowerCase();
  if (!persona && emailLower === 'ados@timestravel.vn') return '';
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
  const perms = actor.permissions && typeof actor.permissions === 'object' ? actor.permissions : {};
  if (isTaxAccountantActorUi(actor)) {
    return 'accountant_tax';
  }
  if (
    actor.isPaymentAccountant === true
    || role === 'accountant_payment'
    || role === 'ops_payment_only'
    || perms.ops_payment_only === true
    || perms.col_BL === true
    || (
      (actor.canManagePaymentUnc === true || perms.canManagePaymentUnc === true)
      && actor.canCreatePaymentVoucher !== true
      && actor.canCreateReceiptVoucher !== true
      && actor.canReconcileBank !== true
    )
  ) {
    return 'accountant_payment';
  }
  if (
    actor.isGeneralAccountant === true
    || actor.isStrictAccountant === true
    || actor.isAccountant === true
    || role === 'accountant'
    || role === 'ops_accountant'
    || role === 'accountant_general'
    || perms.ops_finance === true
  ) {
    return 'accountant_general';
  }
  return '';
}

export function resolveOrderListDesktopPreset(actor = {}) {
  const persona = String(actor?.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'accountant_tax') return 'accountant_tax';
  if (persona === 'accountant_payment') return 'accountant_payment';
  if (persona === 'accountant' || persona === 'accountant_general') return 'accountant_general';
  if (persona === 'ceo') return 'sales';
  if (persona === 'founder') return 'founder';
  if (persona === 'manager') return 'manager';
  if (persona === 'sales') return 'sales';

  const role = String(actor?.staffRole || actor?.role || '').trim().toLowerCase();
  const staffId = String(actor?.staffId || '').trim().toUpperCase();
  const email = String(actor?.email || '').trim().toLowerCase();
  if (actor?.isSuperAdmin === true || actor?.isFounderViewer === true || role === 'founder' || role === 'super_admin' || role === 'superadmin') {
    return 'founder';
  }
  // T29-M04: CEO (NV002) uses M04-03 Sales preset on Order List
  if (actor?.isCeo === true || role === 'ceo' || staffId === 'NV002' || email === 'ceo@timestravel.vn' || String(actor?.orderListMode || '').toLowerCase() === 'sales') {
    return 'sales';
  }
  const sub = resolveOrderListAccountingSubrole(actor);
  if (sub === 'accountant_tax') return 'accountant_tax';
  if (sub === 'accountant_payment') return 'accountant_payment';
  if (sub === 'accountant_general') return 'accountant_general';
  if (actor?.isManager === true || role === 'manager' || role === 'branch_manager') {
    return 'manager';
  }
  if (actor?.isOperator === true) return 'manager';
  return 'sales';
}

/**
 * v6.11.62 (Thẻ 35 M35.15 & M35.17): Hard layout mode isolation.
 *   - 'ktth_t35': Kế toán tổng hợp (accountant_general) & Founder -> IMG_07 Desktop 7-col, IMG_08 Mobile 4x2, IMG_09 menu
 *   - 'sales_approved': Sales & CEO -> preserves 100% approved Sales Desktop/Mobile layout (ONLY adds customerSource line & filter)
 *   - other presets ('manager', 'accountant_payment', 'accountant_tax') -> keep their existing role layouts intact
 */
export function resolveOrderListLayoutMode(actor = {}) {
  const preset = resolveOrderListDesktopPreset(actor);
  if (preset === 'accountant_general' || preset === 'founder') return 'ktth_t35';
  if (preset === 'sales') return 'sales_approved';
  return preset;
}

function resolveRoleContext(actor = {}) {
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  const isInteractivePilot = actor.isPilotInteractiveTest === true && actor.isPersonaReadOnly === false;
  const isPersonaReadOnly = !isInteractivePilot && Boolean(
    actor.isPilotPersonaReadOnly === true
    || actor.isPersonaReadOnly === true
    || persona === 'accountant'
    || persona === 'accountant_general'
    || persona === 'accountant_tax'
    || persona === 'accountant_payment'
    || persona === 'founder'
    || persona === 'ceo'
  );
  const desktopPreset = resolveOrderListDesktopPreset(actor);
  const layoutMode = resolveOrderListLayoutMode(actor);
  const isKtthT35 = layoutMode === 'ktth_t35';
  const accountingSubrole = resolveOrderListAccountingSubrole(actor);
  const isTaxAccountant = desktopPreset === 'accountant_tax';
  const isPaymentAccountant = desktopPreset === 'accountant_payment';
  const isGeneralAccountant = desktopPreset === 'accountant_general';
  const isFounderPreset = desktopPreset === 'founder';
  const isCeo = Boolean(
    !isFounderPreset
    && (
      actor.isCeo === true
      || String(actor.staffRole || '').trim().toLowerCase() === 'ceo'
      || String(actor.staffId || '').trim().toUpperCase() === 'NV002'
      || String(actor.email || '').trim().toLowerCase() === 'ceo@timestravel.vn'
      || persona === 'ceo'
    )
  );
  const isSuperAdmin = !isPersonaReadOnly && actor.isSuperAdmin === true;
  const isAccountant = isSuperAdmin
    || actor.isAccountant === true
    || actor.permissions?.ops_finance === true
    || isTaxAccountant
    || isPaymentAccountant
    || isGeneralAccountant
    || persona === 'accountant'
    || persona === 'accountant_general';
  const isManager = isSuperAdmin
    || isCeo
    || actor.isManager === true
    || actor.isFounderViewer === true
    || isFounderPreset
    || desktopPreset === 'manager';
  const isOperator = isSuperAdmin || actor.isOperator === true;
  const canViewAllBranches = isSuperAdmin
    || isFounderPreset
    || isCeo
    || actor.canViewAllBranches === true
    || isTaxAccountant
    || isPaymentAccountant
    || isGeneralAccountant;
  const hasFinanceRights = Boolean(
    actor.canViewFinancialColumns === true || isSuperAdmin || isAccountant || isManager
  );
  const isSalesOnly = desktopPreset === 'sales';
  const roleKind = isSalesOnly
    ? 'sales'
    : ((isGeneralAccountant || isTaxAccountant || isPaymentAccountant || isFounderPreset) ? 'accountant' : 'manager');
  // Thẻ 31 M01 [1.3]: Sales, Quản lý Sales (isManager) & CEO NEVER see Đã chi / Còn chi; ONLY Founder / KTTH (AO/BT) / KTTT (BL)
  const canSeeActualPaid = (isSalesOnly || isCeo || isTaxAccountant || actor.canSeeActualPaid === false)
    ? false
    : Boolean(
      actor.canSeeActualPaid === true
      || isPaymentAccountant
      || isGeneralAccountant
      || isFounderPreset
      || isSuperAdmin
      || actor.canCreatePaymentVoucher === true
      || actor.canManagePaymentUnc === true
      || actor.canApproveDisbursement === true
    );
  const canPaymentAccEditOwnOrder = Boolean(
    isPaymentAccountant
    && (
      actor.canCreateEditOrder === true
      || actor.permissions?.canCreateEditOrder === true
      || actor.canViewNetCost === true
      || actor.permissions?.canViewNetCost === true
    )
  );
  const showTotalPayableCol = !isTaxAccountant;
  const showProfitCol = !isTaxAccountant && !isPaymentAccountant;
  const showRealizedProfitCol = false;
  const showCommissionCol = !isTaxAccountant && !isPaymentAccountant;
  const showNetIndicators = !isTaxAccountant && !isPaymentAccountant;
  const isAccountantOnly = Boolean(isGeneralAccountant || isTaxAccountant || isPaymentAccountant);
  const canShowActionMenu = Boolean(
    !isCeo && (hasFinanceRights || isOperator || actor.permissions?.ops_finance === true || actor.permissions?.ops_vouchers === true)
  );
  // M04-02 (img_10): Both KT tổng hợp (NV005) AND Founder show inline Duyệt / Không duyệt commission buttons
  const showCommissionButtons = (isGeneralAccountant || isFounderPreset) && showCommissionCol;
  const canApproveCommission = !isPersonaReadOnly && showCommissionButtons && Boolean(
    isSuperAdmin || isFounderPreset || isGeneralAccountant || actor.canApproveCommission === true || actor.isAccountant === true || actor.permissions?.ops_commissions === true
  );
  const canToggleOrderLock = !isPersonaReadOnly && isKtthT35 && Boolean(
    isSuperAdmin || isFounderPreset || isGeneralAccountant || actor.canLockOrder === true || actor.permissions?.canLockOrder === true
  );
  const hasExplicitCmCancelPolicy = Boolean(
    actor.hasLiveCmHeader === true
    || actor.permissions?.hasLiveCmHeader === true
    || actor.permissions?.col_CM !== undefined
    || actor.canCancelRefundOrder !== undefined
    || actor.permissions?.canCancelRefundOrder !== undefined
  );
  const hasStrictCmCancelGrant = Boolean(
    actor.active !== false
    && (
      actor.permissions?.col_CM === true
      || actor.canCancelRefundOrder === true
      || actor.permissions?.canCancelRefundOrder === true
    )
  );
  const canDirectCancelOrder = !isPersonaReadOnly && isKtthT35 && (
    hasExplicitCmCancelPolicy
      ? hasStrictCmCancelGrant
      : Boolean(
        isSuperAdmin || isFounderPreset || isGeneralAccountant || actor.canApproveCancel === true || actor.permissions?.canApproveCancel === true
      )
  );
  const canUncancelOrder = !isPersonaReadOnly && isKtthT35 && (
    hasExplicitCmCancelPolicy
      ? hasStrictCmCancelGrant
      : Boolean(isSuperAdmin || isFounderPreset || isGeneralAccountant)
  );
  const canAdminSoftDelete = !isPersonaReadOnly && Boolean(
    isSuperAdmin || actor.canAdminSoftDelete === true || actor.permissions?.canAdminSoftDelete === true
  );
  const canDeleteOrder = canAdminSoftDelete;
  const branchText = String(actor.branch || actor.branchCode || '').trim();
  const assignedBranchCode = formatCanonicalBranchCode(actor.branchCode || actor.branch || '');
  const enforceAssignedBranchScope = Boolean(desktopPreset === 'manager' && !canViewAllBranches && assignedBranchCode);
  const branchScopeLabel = canViewAllBranches
    ? 'Tất cả chi nhánh'
    : (branchText ? formatOfficeDisplay(branchText, assignedBranchCode) : 'Chi nhánh phụ trách');

  let pageTitle = 'Danh sách đơn hàng';
  let pageSubtitle = 'Theo dõi công nợ, chứng từ thu chi và tiến độ đơn hàng.';
  if (roleKind === 'sales' && !isCeo) {
    pageTitle = 'Đơn của tôi';
    pageSubtitle = 'Quản lý danh sách đơn hàng, trạng thái CODE và công nợ khách của bạn.';
  } else if (isCeo) {
    pageTitle = 'Danh sách đơn hàng';
    pageSubtitle = 'CEO — Theo dõi đơn hàng, tổng thu, tổng phải chi và lợi nhuận.';
  } else if (isTaxAccountant) {
    pageTitle = 'Danh sách đơn hàng';
    pageSubtitle = 'Kế toán Thuế — Theo dõi tổng thu khách, nguồn thu đã đối soát và tiến độ xuất hóa đơn VAT.';
  } else if (isPaymentAccountant) {
    pageTitle = 'Danh sách đơn hàng';
    pageSubtitle = 'Kế toán Thanh toán (NV007) — Theo dõi phải trả NCC, đã chi và hạn thanh toán.';
  } else if (isFounderPreset) {
    pageTitle = 'Danh sách đơn hàng';
    pageSubtitle = 'Theo dõi công nợ, chứng từ thu chi, lợi nhuận và duyệt hoa hồng toàn hệ thống.';
  } else if (desktopPreset === 'manager') {
    pageTitle = 'Danh sách đơn hàng';
    pageSubtitle = `Theo dõi doanh thu và lợi nhuận theo phạm vi ${branchScopeLabel}.`;
  } else if (isGeneralAccountant) {
    pageTitle = 'Danh sách đơn hàng';
    pageSubtitle = 'Theo dõi công nợ, chứng từ thu chi và duyệt hoa hồng.';
  }

  return {
    roleKind,
    desktopPreset,
    layoutMode,
    isKtthT35,
    accountingSubrole,
    isCeo,
    isTaxAccountant,
    isPaymentAccountant,
    isGeneralAccountant,
    isFounderPreset,
    isPersonaReadOnly,
    isSuperAdmin,
    isAccountant,
    isManager,
    isOperator,
    isAccountantOnly,
    isSalesOnly,
    canViewAllBranches,
    assignedBranchCode,
    enforceAssignedBranchScope,
    hasFinanceRights,
    canSeeActualPaid,
    canPaymentAccEditOwnOrder,
    showTotalPayableCol,
    showProfitCol,
    showRealizedProfitCol,
    showCommissionCol,
    showNetIndicators,
    canShowActionMenu,
    showCommissionButtons,
    canApproveCommission,
    canToggleOrderLock,
    canDirectCancelOrder,
    canUncancelOrder,
    canAdminSoftDelete,
    canDeleteOrder,
    canFilterSales: !isSalesOnly,
    canFilterBranch: !isSalesOnly && canViewAllBranches,
    canFilterCommission: showCommissionCol,
    canFilterSupplierPay: canSeeActualPaid && !isTaxAccountant,
    branchScopeLabel,
    pageTitle,
    pageSubtitle,
    mobileTitle: pageTitle,
    mobileSubtitle: pageSubtitle,
    desktopTitle: pageTitle,
    desktopSubtitle: pageSubtitle
  };
}

function buildFallbackExportNames(actorObj = {}, targetYm = '') {
  const safeYm = String(targetYm || getCurrentVnYm());
  const yyyy = safeYm.slice(0, 4);
  const mm = safeYm.slice(5, 7);
  const staffId = String(actorObj?.staffId || 'NV000').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'NV000';
  const rawName = String(actorObj?.name || actorObj?.displayName || '').trim();
  const displayName = (rawName && !rawName.includes('@')) ? rawName : staffId;
  const safeFile = displayName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || staffId;
  const sheetBaseName = `TimesTravel_DonHang_${staffId}_${safeFile}_${yyyy}`;
  return {
    sheetBaseName,
    xlsxFileName: `${sheetBaseName}_T${mm}.xlsx`,
    tabName: `T${mm} EXPORT ${yyyy}`
  };
}

export async function renderOpsOrderListView(hostEl, ctx = {}, params = {}) {
  if (!hostEl) return { destroy() {} };

  if (typeof hostEl.__ttOrderListCleanup === 'function') {
    hostEl.__ttOrderListCleanup();
    hostEl.__ttOrderListCleanup = null;
  }

  const doc = ctx.doc || hostEl.ownerDocument || document;
  ensureCompactOrderListStyles(doc);
  ensureV6104HeaderStyles(doc);
  ensureOrderCommentsModalStyles(doc);
  ensureOrderListSummaryBarStyles(doc);
  const actor = ctx?.bootstrap?.actor || ctx?.actor || {};
  const client = ctx?.client || null;
  const roleFlags = resolveRoleContext(actor);

  const state = getSharedState(ctx);
  if (params && typeof params === 'object') {
    const hasDrilldownFilter = Boolean(
      (typeof params.todoFilter === 'string' && params.todoFilter.trim())
      || (typeof params.netFilter === 'string' && params.netFilter.trim())
    );
    const explicitTabLower = String(params.tab || '').trim().toLowerCase();
    if (explicitTabLower === 'ctv_requests') {
      state.orderType = 'CTV_REQUESTS';
    } else if (explicitTabLower === 'all' || hasDrilldownFilter) {
      // T21-M14 & T21-M18A: Always reset stale tab (e.g. CTV_REQUESTS) back to ALL when drilling down from Dashboard
      state.orderType = 'ALL';
    } else if (params.orderType && ORDER_TABS.some((t) => t.key === params.orderType)) {
      state.orderType = params.orderType;
    }

    if (typeof params.q === 'string') state.q = params.q;
    if (typeof params.netFilter === 'string') {
      state.netFilter = params.netFilter;
      if (params.netFilter === 'missing_net') {
        state.orderType = 'ALL';
        state.status = '';
        if (params.todoFilter === undefined) state.todoFilter = '';
      }
    } else if (hasDrilldownFilter || typeof params.status === 'string') {
      state.netFilter = '';
    }

    if (typeof params.todoFilter === 'string') {
      state.todoFilter = params.todoFilter;
      if (params.todoFilter) {
        state.orderType = 'ALL';
        if (params.todoFilter === 'has_code_unreturned') {
          // NEVER map has_code_unreturned to status='confirmed'
          state.status = '';
        } else if (params.status === undefined) {
          state.status = '';
        }
      }
    } else if (typeof params.status === 'string' && params.todoFilter === undefined) {
      state.todoFilter = '';
    }

    if (typeof params.status === 'string') {
      if (state.todoFilter === 'has_code_unreturned' || state.netFilter === 'missing_net') {
        state.status = '';
      } else {
        state.status = params.status;
      }
    }

    if (typeof params.excludeCancelled === 'boolean') {
      state.excludeCancelled = params.excludeCancelled;
    } else if (!hasDrilldownFilter && params.status === 'cancelled') {
      state.excludeCancelled = false;
    }
    if (typeof params.branch === 'string' && roleFlags.canFilterBranch) {
      state.branch = params.branch;
    }
    if (typeof params.salesEmail === 'string' && roleFlags.canFilterSales) {
      state.salesEmail = params.salesEmail;
    }
    if (typeof params.staffId === 'string' && roleFlags.canFilterSales) {
      state.staffId = params.staffId;
    }
    if (typeof params.orderDateFrom === 'string') state.bookedFrom = params.orderDateFrom;
    if (typeof params.orderDateTo === 'string') state.bookedTo = params.orderDateTo;
    if (typeof params.commissionStatus === 'string' && roleFlags.canFilterCommission) {
      state.commissionStatus = params.commissionStatus;
    }
    if (typeof params.customerPayStatus === 'string') state.customerPayStatus = params.customerPayStatus;
    if (typeof params.supplierPayStatus === 'string' && roleFlags.canFilterSupplierPay) {
      state.supplierPayStatus = params.supplierPayStatus;
    }
    if (typeof params.vatFilter === 'string') state.vatFilter = params.vatFilter;
    if (typeof params.customerSource === 'string') {
      state.customerSource = getStrictOrderCustomerSourceKey(params.customerSource);
    }
    if (typeof params.hasVatRequest === 'string') {
      const hvr = params.hasVatRequest.trim().toLowerCase();
      if (hvr === 'no' || hvr === 'false' || hvr === 'not_requested') state.vatFilter = 'not_requested';
      else if (hvr === 'yes' || hvr === 'true' || hvr === 'requested') state.vatFilter = 'requested';
    }
    if (typeof params.vatStatus === 'string') state.vatStatus = params.vatStatus;
    if (typeof params.vatTargetType === 'string') state.vatTargetType = params.vatTargetType;
    if (typeof params.amountBasis === 'string') state.amountBasis = params.amountBasis;
    if (params.amountMin !== undefined) state.amountMin = String(params.amountMin || '');
    if (params.amountMax !== undefined) state.amountMax = String(params.amountMax || '');
    if (typeof params.serviceType === 'string') state.serviceType = params.serviceType;
    if (Array.isArray(params.paymentSources)) {
      state.paymentSources = params.paymentSources.map(normalizePaymentSourceCode).filter(Boolean);
    }
    if (typeof params.collectionMethod === 'string') state.collectionMethod = params.collectionMethod;
    if (typeof params.dateFrom === 'string') {
      state.dateFrom = params.dateFrom;
      state.checkInFrom = params.dateFrom;
    }
    if (typeof params.dateTo === 'string') {
      state.dateTo = params.dateTo;
      state.checkInTo = params.dateTo;
    }
    if (typeof params.category === 'string') {
      state.ctvCategory = params.category || 'all';
    }
    if (typeof params.checkOutFrom === 'string') state.checkOutFrom = params.checkOutFrom;
    if (typeof params.checkOutTo === 'string') state.checkOutTo = params.checkOutTo;
    if (typeof params.needFixOnly === 'boolean') state.needFixOnly = params.needFixOnly;
    syncSharedState(ctx, state);
  }

  const pageSizeState = createOpsPageSizeState({
    defaultSize: state.pageSize || '10',
    batchSize: 100
  });

  let allOrders = [];
  let serverListMeta = { total: null, page: null, pageSize: null, totalPages: null, filterSummary: null };
  let mobileSummaryExpanded = false;
  let uncAlerts = [];
  let uncDismissed = false;
  let isLoading = true;
  let errorMsg = '';
  let ctvRequests = [];
  let ctvReqLoading = false;
  let ctvReqError = '';
  const initialCtvStatusFilter = String(params?.statusFilter || '').trim().toLowerCase();
  let ctvReqStatusFilter = ['actionable', 'unassigned', 'overdue_30m', 'all', 'pending'].includes(initialCtvStatusFilter)
    ? (initialCtvStatusFilter === 'pending' ? 'actionable' : initialCtvStatusFilter)
    : 'actionable';
  let ctvCategoryFilter = String(state.ctvCategory || 'all').trim().toLowerCase() || 'all';
  let ctvCounts = {
    actionableCount: 0,
    unassignedCount: 0,
    overdue30mCount: 0,
    ycCount: 0,
    ttCount: 0,
    totalCount: 0
  };
  let ctvPendingCount = 0;
  let pendingThreads = [];
  let pendingLoading = false;
  let pendingError = '';
  let pendingAttachCount = 0;
  let ctvRequestsViewHandle = null;
  let searchTimer = null;
  let destroyed = false;
  let openMenuEl = null;
  let openPaymentSourcesPopEl = null;
  let openPaymentSourcesTriggerEl = null;
  let openQuickCodeEl = null;
  let activeModalEl = null;
  let activeModalOnClose = null;
  let exportMenuWrapEl = null;
  let exportMenuTriggerEl = null;
  let exportPopoverEl = null;
  let quickSourceSelEl = null;
  let headCountPillEl = null;
  const busyCommCodes = new Set();
  const busyLockCodes = new Set();

  function closeExportMenu() {
    if (exportPopoverEl) exportPopoverEl.hidden = true;
    if (exportMenuTriggerEl) exportMenuTriggerEl.setAttribute('aria-expanded', 'false');
  }

  function closePaymentSourcesPopover() {
    if (openPaymentSourcesPopEl) openPaymentSourcesPopEl.hidden = true;
    if (openPaymentSourcesTriggerEl) openPaymentSourcesTriggerEl.setAttribute('aria-expanded', 'false');
    openPaymentSourcesPopEl = null;
    openPaymentSourcesTriggerEl = null;
  }

  function closeActionMenu() {
    if (openMenuEl && openMenuEl.parentNode) {
      openMenuEl.parentNode.removeChild(openMenuEl);
    }
    openMenuEl = null;
  }

  function closeQuickCodePopover() {
    if (openQuickCodeEl && openQuickCodeEl.parentNode) {
      openQuickCodeEl.parentNode.removeChild(openQuickCodeEl);
    }
    openQuickCodeEl = null;
  }

  function lockBackgroundScroll(locked) {
    try {
      const rootEl = doc.getElementById('tt-ops-root');
      if (doc.body && doc.body.classList) doc.body.classList.toggle('tt-ops-modal-open', Boolean(locked));
      if (rootEl && rootEl.classList) rootEl.classList.toggle('tt-ops-modal-open', Boolean(locked));
    } catch (_) {}
  }

  function closeInlineModal() {
    if (activeModalEl && activeModalEl.parentNode) {
      activeModalEl.parentNode.removeChild(activeModalEl);
    }
    activeModalEl = null;
    lockBackgroundScroll(false);
    const onClose = activeModalOnClose;
    activeModalOnClose = null;
    if (typeof onClose === 'function') {
      try { onClose(); } catch (_) {}
    }
  }

  const handleGlobalDocClick = (ev) => {
    if (openMenuEl && !openMenuEl.contains(ev.target)) {
      closeActionMenu();
    }
    if (
      openPaymentSourcesPopEl
      && !openPaymentSourcesPopEl.contains(ev.target)
      && (!openPaymentSourcesTriggerEl || !openPaymentSourcesTriggerEl.contains(ev.target))
    ) {
      closePaymentSourcesPopover();
    }
    if (openQuickCodeEl && !openQuickCodeEl.contains(ev.target)) {
      closeQuickCodePopover();
    }
    if (exportPopoverEl && !exportPopoverEl.hidden && (!exportMenuWrapEl || !exportMenuWrapEl.contains(ev.target))) {
      closeExportMenu();
    }
  };
  const handleGlobalKeyDown = (ev) => {
    if (ev.key === 'Escape') {
      closeActionMenu();
      closePaymentSourcesPopover();
      closeQuickCodePopover();
      closeExportMenu();
      closeInlineModal();
    }
  };
  doc.addEventListener('click', handleGlobalDocClick);
  doc.addEventListener('keydown', handleGlobalKeyDown);

  const scroller = resolveScrollContainer(hostEl);
  const handleScroll = () => {
    if (destroyed) return;
    if (openMenuEl) closeActionMenu();
    state.scrollTop = readScrollPos(scroller);
    syncSharedState(ctx, state);
  };
  const handleWindowScroll = () => {
    if (destroyed) return;
    if (openMenuEl) closeActionMenu();
  };
  if (scroller && typeof scroller.addEventListener === 'function') {
    scroller.addEventListener('scroll', handleScroll, { passive: true });
  }

  const win = doc.defaultView || (typeof globalThis.window !== 'undefined' ? globalThis.window : null);
  const opsMainHost = typeof hostEl.closest === 'function' ? hostEl.closest('.ops-main') : null;
  if (hostEl.classList) hostEl.classList.add('tt-ol-host-wide');
  if (opsMainHost && opsMainHost.classList) opsMainHost.classList.add('tt-ol-main-wide');

  let lastDesktopBp = '';
  let resizeTimer = null;
  const resolveViewportBp = () => {
    const w = Number(win?.innerWidth || 1366);
    if (w < 768) return 'mobile';
    return (w >= 1024 && w <= 1365) ? '1280' : '1366';
  };
  const handleWindowResize = () => {
    if (destroyed) return;
    if (openMenuEl) closeActionMenu();
    const nextBp = resolveViewportBp();
    if (nextBp === lastDesktopBp) return;
    lastDesktopBp = nextBp;
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!destroyed && state.orderType !== 'CTV_REQUESTS' && state.orderType !== 'PENDING_ATTACH') {
        if (state.filterOpen) renderFilterPanel();
        renderResults();
      }
    }, 60);
  };
  if (win && typeof win.addEventListener === 'function') {
    lastDesktopBp = resolveViewportBp();
    win.addEventListener('resize', handleWindowResize, { passive: true });
    win.addEventListener('scroll', handleWindowScroll, { passive: true });
  }

  const handleCommentsUpdatedEvent = (ev) => {
    if (destroyed) return;
    const d = ev?.detail || {};
    const code = String(d.orderCode || '').trim().toUpperCase();
    if (!code) return;
    const idx = allOrders.findIndex((o) => o.orderCode === code);
    if (idx >= 0) {
      const next = { ...allOrders[idx] };
      if (typeof d.editRequestState === 'string') next.editRequestState = d.editRequestState.toLowerCase();
      if (typeof d.commentCount === 'number') {
        next.commentCount = Math.max(0, d.commentCount);
        next.commentsCount = next.commentCount;
      }
      if (typeof d.unreadCount === 'number') {
        next.unreadCommentsCount = Math.max(0, d.unreadCount);
        next.hasUnreadComments = next.unreadCommentsCount > 0;
      }
      allOrders[idx] = next;
      if (
        d.source === 'list-comments-modal'
        || (activeModalEl && activeModalEl.getAttribute('data-order-comments-modal') === 'true')
      ) {
        updateOrderRowCommentButtonsInPlace(next);
      } else {
        renderResults();
      }
    }
  };
  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener(OPS_UI_EVENTS.COMMENTS_UPDATED, handleCommentsUpdatedEvent);
  }

  let activeFilterPickers = [];
  const destroyFilterPickers = () => {
    for (const p of activeFilterPickers) {
      try { p.destroy(); } catch (_) {}
    }
    activeFilterPickers = [];
  };

  const destroyCtvRequestsViewHandle = () => {
    if (ctvRequestsViewHandle) {
      try { ctvRequestsViewHandle.destroy(); } catch (_) {}
      ctvRequestsViewHandle = null;
    }
  };

  const cleanup = () => {
    destroyed = true;
    if (hostEl.classList) hostEl.classList.remove('tt-ol-host-wide');
    if (opsMainHost && opsMainHost.classList) opsMainHost.classList.remove('tt-ol-main-wide');
    destroyCtvRequestsViewHandle();
    destroyFilterPickers();
    closeActionMenu();
    closePaymentSourcesPopover();
    closeQuickCodePopover();
    closeExportMenu();
    closeInlineModal();
    doc.removeEventListener('click', handleGlobalDocClick);
    doc.removeEventListener('keydown', handleGlobalKeyDown);
    if (win && typeof win.removeEventListener === 'function') {
      win.removeEventListener(OPS_UI_EVENTS.COMMENTS_UPDATED, handleCommentsUpdatedEvent);
      win.removeEventListener('resize', handleWindowResize);
      win.removeEventListener('scroll', handleWindowScroll);
    }
    if (resizeTimer) {
      clearTimeout(resizeTimer);
      resizeTimer = null;
    }
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    if (scroller && typeof scroller.removeEventListener === 'function') {
      scroller.removeEventListener('scroll', handleScroll);
    }
  };
  hostEl.__ttOrderListCleanup = cleanup;

  const openOrderDetail = (orderCode, extra = {}) => {
    closeActionMenu();
    state.scrollTop = readScrollPos(scroller);
    syncSharedState(ctx, state);
    if (typeof ctx.onOpenOrderDetail === 'function') {
      ctx.onOpenOrderDetail(orderCode, extra);
    } else if (typeof ctx.navigate === 'function') {
      ctx.navigate('order-detail', { orderCode, ...extra });
    }
  };

  const openVatForOrder = (orderOrCode) => {
    closeActionMenu();
    state.scrollTop = readScrollPos(scroller);
    syncSharedState(ctx, state);
    const isObj = orderOrCode && typeof orderOrCode === 'object';
    const orderCode = isObj ? String(orderOrCode.orderCode || '').trim() : String(orderOrCode || '').trim();
    const requestId = isObj ? String(orderOrCode.invoiceRequestId || '').trim() : '';
    if (typeof ctx.navigate === 'function') {
      ctx.navigate('invoices', {
        orderCode,
        ...(requestId ? { requestId } : {}),
        ...(roleFlags.isTaxAccountant
          ? { initialSubTab: 'requests', mode: 'tax_queue' }
          : { mode: 'sales_form', forceSalesForm: true, standalone: true })
      });
    } else if (typeof ctx.onToast === 'function') {
      ctx.onToast(`Yêu cầu xuất VAT cho đơn ${orderCode}`, 'info');
    }
  };

  const openFinanceDrawer = (order, opts = {}) => {
    closeActionMenu();
    state.scrollTop = readScrollPos(scroller);
    syncSharedState(ctx, state);
    if (typeof ctx.onOpenFinanceDrawer === 'function') {
      ctx.onOpenFinanceDrawer(order, opts);
    } else if (typeof ctx.onToast === 'function') {
      const hint = opts?.tab === 'receipt'
        ? 'Phiếu thu'
        : (opts?.tab === 'payment' ? 'Phiếu chi' : 'Thu chi');
      ctx.onToast(`${hint} đơn ${order.orderCode}`, 'info');
    }
  };

  function openOrderVatQuickView(order) {
    if (!order?.orderCode) return;
    closeActionMenu();
    closeQuickCodePopover();
    const inlineSummary = order.vatSummary && typeof order.vatSummary === 'object' ? order.vatSummary : null;
    const hasInlineDetails = Boolean(
      inlineSummary
      && (
        inlineSummary.recipientName
        || inlineSummary.companyName
        || inlineSummary.buyerName
        || inlineSummary.taxCode
        || inlineSummary.requestedInvoiceAmount
        || inlineSummary.requestedAmount
        || inlineSummary.invoiceContent
        || inlineSummary.invoiceNumber
      )
    );
    renderVatQuickViewModal({
      doc,
      rootEl: doc.getElementById('tt-ops-root') || hostEl,
      order,
      vatRecord: hasInlineDetails ? inlineSummary : null,
      client
    });
  }

  function updateOrderRowCommentButtonsInPlace(order) {
    if (!order?.orderCode || !resultsSlot) return;
    const commentState = resolveOrderCommentBadgeState(order);
    const count = commentState.displayCount;
    const containers = resultsSlot.querySelectorAll(`[data-order-code="${order.orderCode}"]`);
    containers.forEach((container) => {
      const buttons = container.querySelectorAll('button[data-action="open-order-comments"]');
      buttons.forEach((btn) => {
        if (btn.classList.contains('tt-ol-ktth-comment-btn')) {
          btn.classList.toggle('is-has-new-comment', commentState.hasNewComment);
          if (commentState.hasNewComment) {
            btn.setAttribute('data-has-new-comment', 'true');
            btn.setAttribute('data-unread-comments', String(commentState.unreadCount));
          } else {
            btn.removeAttribute('data-has-new-comment');
            btn.removeAttribute('data-unread-comments');
          }
          let badge = btn.querySelector('.tt-ol-ktth-comment-count[data-comment-badge="true"]');
          if (count > 0) {
            if (!badge) {
              badge = el(doc, 'span', 'tt-ol-ktth-comment-count', String(count));
              badge.setAttribute('data-comment-badge', 'true');
              btn.appendChild(badge);
            } else {
              badge.textContent = String(count);
            }
          } else if (badge && badge.parentNode) {
            badge.parentNode.removeChild(badge);
          }
          return;
        }

        if (btn.classList.contains('tt-ol-comment-link')) {
          btn.classList.toggle('is-has-new-comment', commentState.hasNewComment);
          if (commentState.hasNewComment) {
            btn.setAttribute('data-has-new-comment', 'true');
            btn.setAttribute('data-unread-comments', String(commentState.unreadCount));
          } else {
            btn.removeAttribute('data-has-new-comment');
            btn.removeAttribute('data-unread-comments');
          }
          let dot = btn.querySelector('.tt-ol-comment-dot');
          if (commentState.hasNewComment && !dot) {
            dot = el(doc, 'span', 'tt-ol-comment-dot');
            const firstSpan = btn.querySelector('span');
            if (firstSpan) btn.insertBefore(dot, firstSpan);
            else btn.appendChild(dot);
          } else if (!commentState.hasNewComment && dot && dot.parentNode) {
            dot.parentNode.removeChild(dot);
          }
          let badge = btn.querySelector('.tt-ol-comment-count[data-comment-badge="true"]');
          if (commentState.badgeText) {
            if (!badge) {
              badge = el(doc, 'span', 'tt-ol-comment-count', commentState.badgeText);
              badge.setAttribute('data-comment-badge', 'true');
              btn.appendChild(badge);
            } else {
              badge.textContent = commentState.badgeText;
            }
          } else if (badge && badge.parentNode) {
            badge.parentNode.removeChild(badge);
          }
          return;
        }

        if (btn.classList.contains('tt-ol-pill-comment') && !btn.getAttribute('data-edit-req')) {
          btn.classList.toggle('is-has-new-comment', commentState.hasNewComment);
          if (commentState.hasNewComment) btn.setAttribute('data-has-new-comment', 'true');
          else btn.removeAttribute('data-has-new-comment');
          const spans = btn.querySelectorAll('span:not(.tt-ol-comment-dot)');
          const labelSpan = spans.length ? spans[spans.length - 1] : null;
          const nextLabel = count > 0 ? `Bình luận \u00b7 ${count}` : 'Bình luận';
          if (labelSpan) labelSpan.textContent = nextLabel;
          else btn.textContent = nextLabel;
        }
      });

      if (
        buttons.length === 0
        && count > 0
        && container.classList.contains('tt-ol-card')
        && !container.classList.contains('is-ktth-t35')
      ) {
        const badgesRow = container.querySelector('.tt-ol-card-badges');
        const pill = buildCommentOrEditPill(order, { desktop: false });
        if (badgesRow && pill) badgesRow.appendChild(pill);
      }
    });
  }

  function dispatchOrderCommentsUiEvent(eventName, detail = {}) {
    try {
      if (win && typeof win.dispatchEvent === 'function' && typeof win.CustomEvent === 'function') {
        win.dispatchEvent(new win.CustomEvent(eventName, { detail }));
      }
    } catch (_) {}
  }

  function openOrderCommentsModal(order, triggerEl = null) {
    if (!order?.orderCode) return;
    closeActionMenu();
    closeQuickCodePopover();
    closeExportMenu();
    closeInlineModal();

    const orderCode = String(order.orderCode).trim().toUpperCase();
    const savedScrollTop = readScrollPos(scroller);
    const savedTriggerEl = triggerEl || doc.activeElement || null;
    state.scrollTop = savedScrollTop;

    const isMobileViewport = () => Number(win?.innerWidth || 1366) < 768;
    let modalClosed = false;
    let comments = [];
    let loading = true;
    let loadError = '';
    let sending = false;

    const backdrop = el(doc, 'div', `tt-ol-cmt-backdrop${isMobileViewport() ? ' is-mobile-sheet' : ''}`);
    backdrop.setAttribute('data-order-comments-modal', 'true');
    backdrop.setAttribute('data-order-code', orderCode);
    backdrop.setAttribute('data-modal-layout', isMobileViewport() ? 'mobile-sheet' : 'desktop-modal');

    const dialog = el(doc, 'div', 'tt-ol-cmt-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', `Bình luận ${orderCode}`);
    dialog.setAttribute('data-comments-dialog', 'true');

    const dragPill = el(doc, 'div', 'tt-ol-cmt-drag-pill');
    dragPill.setAttribute('data-comments-drag-pill', 'true');
    dragPill.setAttribute('aria-hidden', 'true');
    dialog.appendChild(dragPill);

    // Minimalist Header: Title "Bình luận" + Order code ONLY + Close button ×
    const head = el(doc, 'div', 'tt-ol-cmt-head');
    const headInfo = el(doc, 'div', 'tt-ol-cmt-head-info');
    headInfo.appendChild(el(doc, 'h2', 'tt-ol-cmt-title', 'Bình luận'));
    const codeEl = el(doc, 'div', 'tt-ol-cmt-code', orderCode);
    codeEl.setAttribute('data-comments-order-code', 'true');
    headInfo.appendChild(codeEl);

    const closeBtn = el(doc, 'button', 'tt-ol-cmt-close', '\u00d7');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Đóng bình luận');
    closeBtn.setAttribute('data-action', 'close-order-comments');
    closeBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeInlineModal();
    });
    head.append(headInfo, closeBtn);
    dialog.appendChild(head);

    // Scrollable Feed
    const feed = el(doc, 'div', 'tt-ol-cmt-feed');
    feed.setAttribute('data-comments-feed', 'true');
    dialog.appendChild(feed);

    // Fixed Footer
    const foot = el(doc, 'div', 'tt-ol-cmt-foot');
    const sendErrEl = el(doc, 'div', 'tt-ol-cmt-send-err', '');
    sendErrEl.setAttribute('role', 'alert');
    sendErrEl.setAttribute('data-comments-send-error', 'true');
    sendErrEl.hidden = true;

    const isReadOnlyModal = roleFlags.isPersonaReadOnly === true;
    const composerRow = el(doc, 'div', 'tt-ol-cmt-composer');
    const inputEl = doc.createElement('textarea');
    inputEl.className = 'tt-ol-cmt-input';
    inputEl.rows = 1;
    inputEl.placeholder = isReadOnlyModal ? 'Chế độ xem thử (chỉ xem)...' : 'Nhập bình luận...';
    inputEl.setAttribute('aria-label', 'Nhập bình luận');
    inputEl.setAttribute('data-field', 'order-comment-input');
    if (isReadOnlyModal) {
      inputEl.disabled = true;
      inputEl.setAttribute('data-readonly-comment-input', 'true');
    }

    const sendBtn = el(doc, 'button', 'tt-ol-cmt-send-btn', 'Gửi');
    sendBtn.type = 'button';
    sendBtn.setAttribute('data-action', 'send-order-comment');
    if (isReadOnlyModal) {
      sendBtn.disabled = true;
      sendBtn.setAttribute('data-readonly-comment-send', 'true');
    }
    composerRow.append(inputEl, sendBtn);

    const footNote = el(
      doc,
      'div',
      'tt-ol-cmt-foot-note',
      isReadOnlyModal ? 'Chế độ chỉ xem — không thể gửi bình luận mới.' : 'Trao đổi nội bộ'
    );
    footNote.setAttribute('data-comments-foot-note', 'true');
    if (isReadOnlyModal) footNote.setAttribute('data-readonly-comment-note', 'true');
    foot.append(sendErrEl, composerRow, footNote);
    dialog.appendChild(foot);

    backdrop.appendChild(dialog);
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeInlineModal();
    });

    const handleVisualViewportChange = () => {
      if (modalClosed || destroyed) return;
      const vv = win?.visualViewport;
      if (!vv || !isMobileViewport()) {
        dialog.style.bottom = '';
        dialog.style.maxHeight = '';
        return;
      }
      const layoutH = Number(win.innerHeight || 0);
      const vvH = Number(vv.height || 0);
      const vvTop = Number(vv.offsetTop || 0);
      const keyboardOffset = Math.max(0, Math.round(layoutH - (vvH + vvTop)));
      dialog.style.bottom = keyboardOffset > 0 ? `${keyboardOffset}px` : '';
      if (vvH > 0) {
        const capped = Math.max(240, Math.round(vvH * 0.86));
        dialog.style.maxHeight = `${capped}px`;
      }
    };

    const handleModalResize = () => {
      if (modalClosed || destroyed) return;
      const mob = isMobileViewport();
      backdrop.classList.toggle('is-mobile-sheet', mob);
      backdrop.setAttribute('data-modal-layout', mob ? 'mobile-sheet' : 'desktop-modal');
      handleVisualViewportChange();
    };
    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('resize', handleModalResize, { passive: true });
    }
    if (win?.visualViewport && typeof win.visualViewport.addEventListener === 'function') {
      win.visualViewport.addEventListener('resize', handleVisualViewportChange, { passive: true });
      win.visualViewport.addEventListener('scroll', handleVisualViewportChange, { passive: true });
      handleVisualViewportChange();
    }

    const syncOrderCountLocal = (nextCount) => {
      const idx = allOrders.findIndex((o) => o.orderCode === orderCode);
      if (idx < 0) return;
      const safeCount = Math.max(0, Number(nextCount) || 0);
      const updatedOrder = {
        ...allOrders[idx],
        commentCount: safeCount,
        commentsCount: safeCount,
        unreadCommentsCount: 0,
        hasUnreadComments: false
      };
      allOrders[idx] = updatedOrder;
      updateOrderRowCommentButtonsInPlace(updatedOrder);
    };

    const scrollFeedToBottom = () => {
      try {
        feed.scrollTop = feed.scrollHeight;
      } catch (_) {}
    };

    const renderFeed = () => {
      if (modalClosed || destroyed) return;
      feed.innerHTML = '';

      if (loading) {
        const st = el(doc, 'div', 'tt-ol-cmt-state', 'Đang tải bình luận...');
        st.setAttribute('data-comments-state', 'loading');
        feed.appendChild(st);
        return;
      }

      if (loadError) {
        const st = el(doc, 'div', 'tt-ol-cmt-state is-error');
        st.setAttribute('data-comments-state', 'error');
        st.appendChild(el(doc, 'div', '', loadError));
        const retryBtn = el(doc, 'button', 'tt-ol-cmt-retry', 'Thử lại');
        retryBtn.type = 'button';
        retryBtn.addEventListener('click', () => loadComments());
        st.appendChild(retryBtn);
        feed.appendChild(st);
        return;
      }

      if (!comments.length) {
        const st = el(doc, 'div', 'tt-ol-cmt-state', 'Chưa có bình luận nào.');
        st.setAttribute('data-comments-state', 'empty');
        feed.appendChild(st);
        return;
      }

      const ordered = sortOrderCommentsAsc(comments);
      const nowMs = Date.now();
      let lastDateLabel = '';

      for (const cmt of ordered) {
        const dateLabel = formatOrderCommentDateGroupLabel(cmt?.createdAt, nowMs);
        if (dateLabel && dateLabel !== lastDateLabel) {
          lastDateLabel = dateLabel;
          const sep = el(doc, 'div', 'tt-ol-cmt-date-sep', dateLabel);
          sep.setAttribute('data-comments-date-group', dateLabel);
          feed.appendChild(sep);
        }

        const isSelf = isOrderCommentFromSelf(cmt, actor);
        const msg = el(doc, 'div', `tt-ol-cmt-msg ${isSelf ? 'is-self' : 'is-other'}`);
        msg.setAttribute('data-comment-item', 'true');
        msg.setAttribute('data-comment-side', isSelf ? 'self' : 'other');
        if (cmt?.commentId || cmt?.id) {
          msg.setAttribute('data-comment-id', String(cmt.commentId || cmt.id));
        }

        const meta = el(doc, 'div', 'tt-ol-cmt-msg-meta');
        const authorEl = el(doc, 'span', 'tt-ol-cmt-msg-author', formatOrderCommentAuthorLabel(cmt));
        authorEl.setAttribute('data-comment-author', 'true');
        const timeEl = el(doc, 'span', 'tt-ol-cmt-msg-time', formatOrderCommentTimeHHmm(cmt?.createdAt));
        timeEl.setAttribute('data-comment-time', 'true');
        meta.append(authorEl, timeEl);

        const bodyText = String(cmt?.body ?? cmt?.content ?? cmt?.text ?? cmt?.message ?? '');
        const bubble = el(doc, 'div', 'tt-ol-cmt-bubble', bodyText);
        bubble.setAttribute('data-comment-body', 'true');

        msg.append(meta, bubble);
        feed.appendChild(msg);
      }

      scrollFeedToBottom();
    };

    const loadComments = async () => {
      loading = true;
      loadError = '';
      renderFeed();
      try {
        let res = null;
        if (typeof client?.listOrderComments === 'function') {
          res = await client.listOrderComments(orderCode);
        } else if (typeof client?.getOrderComments === 'function') {
          res = await client.getOrderComments(orderCode);
        } else if (typeof client?._request === 'function') {
          res = await client._request('/api/ops-comments', {
            method: 'POST',
            body: { action: 'list', orderCode }
          });
        } else {
          throw new Error('Chưa kết nối API tải bình luận.');
        }
        if (modalClosed || destroyed) return;
        const rawList = Array.isArray(res)
          ? res
          : (Array.isArray(res?.comments)
            ? res.comments
            : (Array.isArray(res?.items) ? res.items : (Array.isArray(res?.data) ? res.data : [])));
        comments = sortOrderCommentsAsc(rawList);
        loading = false;
        loadError = '';
        renderFeed();
        syncOrderCountLocal(comments.length);
        if (typeof client?.markOpsNotificationsRead === 'function') {
          client.markOpsNotificationsRead({ orderCode }).then(() => {
            if (!destroyed) {
              dispatchOrderCommentsUiEvent(OPS_UI_EVENTS.NOTIFICATIONS_SYNC, { orderCode });
            }
          }).catch(() => null);
        }
      } catch (err) {
        if (modalClosed || destroyed) return;
        loading = false;
        loadError = err?.payload?.message || err?.message || 'Không thể tải bình luận.';
        renderFeed();
      }
    };

    const submitComment = async () => {
      if (isReadOnlyModal || sending || modalClosed || destroyed) return;
      const content = String(inputEl.value || '').trim();
      if (!content) {
        if (typeof inputEl.focus === 'function') inputEl.focus();
        return;
      }
      sending = true;
      sendBtn.disabled = true;
      sendErrEl.hidden = true;
      sendErrEl.textContent = '';

      try {
        let res = null;
        if (typeof client?.addOrderComment === 'function') {
          if (client.addOrderComment.length >= 2) {
            res = await client.addOrderComment(orderCode, content);
          } else {
            res = await client.addOrderComment({ orderCode, body: content });
          }
        } else if (typeof client?._request === 'function') {
          res = await client._request('/api/ops-comments', {
            method: 'POST',
            body: { action: 'add', orderCode, body: content }
          });
        } else {
          throw new Error('Chưa kết nối API gửi bình luận.');
        }
        if (modalClosed || destroyed) return;

        const created = (res?.comment && typeof res.comment === 'object')
          ? res.comment
          : {
            commentId: String(res?.commentId || `local_${Date.now()}`),
            orderCode,
            body: content,
            authorEmail: String(actor?.email || ''),
            authorStaffId: String(actor?.staffId || ''),
            authorName: String(actor?.name || actor?.displayName || actor?.email || 'Bạn'),
            authorRole: String(actor?.staffRole || ''),
            isSelf: true,
            createdAt: String(res?.createdAt || new Date().toISOString())
          };

        const cid = String(created.commentId || created.id || '');
        if (!cid || !comments.some((c) => String(c?.commentId || c?.id || '') === cid)) {
          comments = sortOrderCommentsAsc([...comments, created]);
        }
        inputEl.value = '';
        loading = false;
        loadError = '';
        renderFeed();
        syncOrderCountLocal(comments.length);
        dispatchOrderCommentsUiEvent(OPS_UI_EVENTS.COMMENTS_UPDATED, {
          source: 'list-comments-modal',
          orderCode,
          commentId: cid,
          commentCount: comments.length,
          unreadCount: 0
        });
        dispatchOrderCommentsUiEvent(OPS_UI_EVENTS.NOTIFICATIONS_SYNC, { orderCode });
      } catch (err) {
        if (modalClosed || destroyed) return;
        const msg = err?.payload?.message || err?.message || 'Không thể gửi bình luận.';
        sendErrEl.textContent = msg;
        sendErrEl.hidden = false;
        ctx.onToast?.(msg, 'error');
      } finally {
        sending = false;
        if (!modalClosed && !destroyed) {
          sendBtn.disabled = isReadOnlyModal;
        }
      }
    };

    sendBtn.addEventListener('click', () => submitComment());
    inputEl.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        submitComment();
      }
    });

    activeModalOnClose = () => {
      modalClosed = true;
      if (win && typeof win.removeEventListener === 'function') {
        win.removeEventListener('resize', handleModalResize);
      }
      if (win?.visualViewport && typeof win.visualViewport.removeEventListener === 'function') {
        win.visualViewport.removeEventListener('resize', handleVisualViewportChange);
        win.visualViewport.removeEventListener('scroll', handleVisualViewportChange);
      }
      if (!destroyed) {
        writeScrollPos(scroller, savedScrollTop);
        if (savedTriggerEl && savedTriggerEl.isConnected && typeof savedTriggerEl.focus === 'function') {
          try {
            savedTriggerEl.focus({ preventScroll: true });
          } catch (_) {
            try { savedTriggerEl.focus(); } catch (__) {}
          }
        }
        writeScrollPos(scroller, savedScrollTop);
      }
    };

    const mountRoot = doc.getElementById('tt-ops-root') || hostEl;
    mountRoot.appendChild(backdrop);
    activeModalEl = backdrop;
    lockBackgroundScroll(true);
    loadComments();
  }

  async function handleToggleOrderLock(order) {
    if (!order?.orderCode || !client || busyLockCodes.has(order.orderCode) || !roleFlags.canToggleOrderLock) return;
    const willUnlock = order.isLocked === true;
    busyLockCodes.add(order.orderCode);
    renderResults();
    try {
      let res = null;
      if (willUnlock) {
        if (typeof client.unlockOrderOnly === 'function') {
          res = await client.unlockOrderOnly(order.orderCode, '');
        } else if (typeof client._request === 'function') {
          res = await client._request('/api/ops-orders', {
            method: 'POST',
            body: { action: 'unlock_order', orderCode: order.orderCode, reason: '' }
          });
        } else if (typeof client.unlockOrder === 'function') {
          res = await client.unlockOrder(order.orderCode, '');
        } else {
          throw new Error('OpsClient chưa hỗ trợ mở khóa đơn.');
        }
      } else {
        if (typeof client.lockOrderOnly === 'function') {
          res = await client.lockOrderOnly(order.orderCode, '');
        } else if (typeof client._request === 'function') {
          res = await client._request('/api/ops-orders', {
            method: 'POST',
            body: { action: 'lock_order', orderCode: order.orderCode, reason: '' }
          });
        } else if (typeof client.lockOrder === 'function') {
          res = await client.lockOrder(order.orderCode, '');
        } else if (typeof client.lockCommissionAndOrder === 'function') {
          res = await client.lockCommissionAndOrder(order.orderCode, { reason: '' });
        } else {
          throw new Error('OpsClient chưa hỗ trợ khóa đơn.');
        }
      }
      if (destroyed) return;
      const updated = res?.order && typeof res.order === 'object' ? res.order : {};
      const idx = allOrders.findIndex((o) => o.orderCode === order.orderCode);
      if (idx >= 0) {
        allOrders[idx] = normalizeOrderRow({
          ...allOrders[idx],
          ...updated,
          isLocked: updated.isLocked !== undefined ? updated.isLocked === true : !willUnlock
        });
      }
      ctx.onToast?.(
        willUnlock ? `Đã mở khóa đơn ${order.orderCode}.` : `Đã khóa đơn ${order.orderCode}.`,
        'success'
      );
    } catch (err) {
      if (!destroyed) {
        ctx.onToast?.(err?.message || (willUnlock ? 'Không thể mở khóa đơn.' : 'Không thể khóa đơn.'), 'error');
      }
    } finally {
      busyLockCodes.delete(order.orderCode);
      if (!destroyed) renderResults();
    }
  }

  function openKtthCancelOrderModal(order) {
    closeActionMenu();
    closeInlineModal();
    const backdrop = el(doc, 'div', 'tt-ol-modal-backdrop');
    backdrop.setAttribute('data-modal', 'ktth-cancel-order');
    const modal = el(doc, 'div', 'tt-ol-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const head = el(doc, 'div', 'tt-ol-modal-head');
    head.appendChild(el(doc, 'h3', 'tt-ol-modal-title', `Hủy đơn · ${order.orderCode}`));
    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeInlineModal);
    head.appendChild(closeBtn);

    const body = el(doc, 'div', 'tt-ol-modal-body');
    body.appendChild(el(
      doc,
      'div',
      'tt-ol-note-box',
      'Xác nhận hủy đơn sẽ chuyển đơn sang trạng thái ĐÃ HỦY và ghi nhận nhật ký kiểm toán. Bạn có thể dùng Hoàn hủy nếu cần khôi phục (khi chưa chi hoàn tiền khách và kỳ chưa khóa).'
    ));
    const reasonField = el(doc, 'label', 'tt-ol-field');
    reasonField.appendChild(el(doc, 'span', 'tt-ol-label', 'Lý do hủy đơn *'));
    const reasonInp = doc.createElement('textarea');
    reasonInp.className = 'tt-ol-textarea';
    reasonInp.setAttribute('data-field', 'ktth-cancel-reason');
    reasonInp.placeholder = 'Nhập lý do hủy đơn...';
    reasonField.appendChild(reasonInp);
    body.appendChild(reasonField);

    const errSlot = el(doc, 'div', '');
    body.appendChild(errSlot);

    const foot = el(doc, 'div', 'tt-ol-modal-foot');
    const backBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Quay lại');
    backBtn.type = 'button';
    backBtn.addEventListener('click', closeInlineModal);
    const submitBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Xác nhận hủy đơn');
    submitBtn.type = 'button';
    submitBtn.setAttribute('data-action', 'confirm-ktth-cancel-order');
    submitBtn.addEventListener('click', async () => {
      const reason = reasonInp.value.trim();
      if (!reason) {
        ctx.onToast?.('Vui lòng nhập lý do hủy đơn.', 'warn');
        reasonInp.focus();
        return;
      }
      submitBtn.disabled = true;
      errSlot.innerHTML = '';
      try {
        let res = null;
        if (typeof client?.approveCancelOrder === 'function') {
          res = await client.approveCancelOrder({ orderCode: order.orderCode, cancelScope: 'full', reason });
        } else if (typeof client?.confirmCancelItem === 'function') {
          res = await client.confirmCancelItem(order.orderCode, '', { cancelScope: 'full', reason });
        } else if (typeof client?._request === 'function') {
          res = await client._request('/api/ops-orders', {
            method: 'POST',
            body: { action: 'confirm_cancel', orderCode: order.orderCode, cancelScope: 'full', reason }
          });
        } else {
          throw new Error('OpsClient chưa hỗ trợ xác nhận hủy đơn.');
        }
        if (destroyed) return;
        const updated = res?.order && typeof res.order === 'object' ? res.order : {};
        const idx = allOrders.findIndex((o) => o.orderCode === order.orderCode);
        if (idx >= 0) {
          allOrders[idx] = normalizeOrderRow({ ...allOrders[idx], ...updated, status: 'cancelled' });
        }
        closeInlineModal();
        ctx.onToast?.(`Đã hủy đơn ${order.orderCode}.`, 'success');
        renderResults();
      } catch (err) {
        if (destroyed) return;
        const msg = err?.payload?.message || err?.message || 'Không thể hủy đơn.';
        errSlot.innerHTML = '';
        errSlot.appendChild(el(doc, 'div', 'tt-ol-uncancel-err-box', msg));
        ctx.onToast?.(msg, 'error');
        submitBtn.disabled = false;
      }
    });
    foot.append(backBtn, submitBtn);
    modal.append(head, body, foot);
    backdrop.appendChild(modal);
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeInlineModal();
    });
    const mountRoot = doc.getElementById('tt-ops-root') || hostEl;
    mountRoot.appendChild(backdrop);
    activeModalEl = backdrop;
    lockBackgroundScroll(true);
  }

  function openUncancelOrderModal(order) {
    closeActionMenu();
    closeInlineModal();
    let acknowledgeWarnings = false;
    const backdrop = el(doc, 'div', 'tt-ol-modal-backdrop');
    backdrop.setAttribute('data-modal', 'uncancel-order');
    const modal = el(doc, 'div', 'tt-ol-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('data-order-code', order.orderCode);

    const head = el(doc, 'div', 'tt-ol-modal-head');
    head.appendChild(el(doc, 'h3', 'tt-ol-modal-title', `Hoàn hủy đơn · ${order.orderCode}`));
    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeInlineModal);
    head.appendChild(closeBtn);

    const body = el(doc, 'div', 'tt-ol-modal-body');
    const policyBox = el(
      doc,
      'div',
      'tt-ol-note-box',
      'Lưu ý quan trọng khi Hoàn hủy: Hệ thống chỉ khôi phục trạng thái đơn hàng. KHÔNG tự đảo tiền thu/chi, KHÔNG tự cộng điểm tích lũy và KHÔNG tự gửi lại email. Kế toán vui lòng kiểm tra lại quỹ/phòng (Commit/Allotment) và chứng từ thu/chi, VAT liên quan.'
    );
    policyBox.setAttribute('data-uncancel-policy-notice', 'true');
    body.appendChild(policyBox);

    const reasonField = el(doc, 'label', 'tt-ol-field');
    reasonField.appendChild(el(doc, 'span', 'tt-ol-label', 'Lý do hoàn hủy (tối thiểu 3 ký tự) *'));
    const reasonInp = doc.createElement('textarea');
    reasonInp.className = 'tt-ol-textarea';
    reasonInp.setAttribute('data-field', 'uncancel-reason');
    reasonInp.placeholder = 'VD: Khách xác nhận vẫn đi đúng lịch, đã kiểm tra lại phòng và chứng từ...';
    reasonField.appendChild(reasonInp);
    body.appendChild(reasonField);

    const feedbackSlot = el(doc, 'div', 'tt-ol-uncancel-feedback');
    feedbackSlot.setAttribute('data-uncancel-feedback', 'true');
    body.appendChild(feedbackSlot);

    const foot = el(doc, 'div', 'tt-ol-modal-foot');
    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeInlineModal);

    const submitBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Xác nhận hoàn hủy');
    submitBtn.type = 'button';
    submitBtn.setAttribute('data-action', 'confirm-uncancel-order');

    submitBtn.addEventListener('click', async () => {
      const reason = reasonInp.value.trim();
      if (reason.length < 3) {
        feedbackSlot.innerHTML = '';
        const errEl = el(doc, 'div', 'tt-ol-uncancel-err-box', 'Vui lòng nhập lý do hoàn hủy tối thiểu 3 ký tự.');
        errEl.setAttribute('data-uncancel-error', 'true');
        feedbackSlot.appendChild(errEl);
        reasonInp.focus();
        return;
      }
      submitBtn.disabled = true;
      feedbackSlot.innerHTML = '';
      try {
        let res = null;
        if (typeof client?.uncancelOrder === 'function') {
          res = await client.uncancelOrder(order.orderCode, { reason, acknowledgeWarnings });
        } else if (typeof client?._request === 'function') {
          res = await client._request('/api/ops-orders', {
            method: 'POST',
            body: { action: 'uncancel_order', orderCode: order.orderCode, reason, acknowledgeWarnings }
          });
        } else {
          throw new Error('OpsClient chưa hỗ trợ hoàn hủy đơn.');
        }
        if (destroyed) return;
        if (res && res.ok === false && res.requiresConfirmation === true) {
          acknowledgeWarnings = true;
          const warnBox = el(doc, 'div', 'tt-ol-uncancel-warn-box');
          warnBox.setAttribute('data-uncancel-warnings', 'true');
          warnBox.appendChild(el(doc, 'strong', '', 'Cảnh báo cần kiểm tra lại quỹ/phòng & chứng từ trước khi hoàn hủy:'));
          const ul = doc.createElement('ul');
          ul.className = 'tt-ol-uncancel-warn-list';
          const list = Array.isArray(res.warnings) && res.warnings.length
            ? res.warnings
            : ['Vui lòng kiểm tra lại tình trạng quỹ/phòng với NCC và toàn bộ chứng từ thu/chi, VAT của đơn.'];
          for (const w of list) {
            const msg = typeof w === 'string' ? w : (w?.message || w?.detail || w?.code || String(w));
            ul.appendChild(el(doc, 'li', '', msg));
          }
          warnBox.appendChild(ul);
          feedbackSlot.appendChild(warnBox);
          submitBtn.textContent = 'Đã kiểm tra · Xác nhận hoàn hủy';
          submitBtn.disabled = false;
          return;
        }
        const restoredStatus = String(res?.restoredStatus || res?.order?.status || 'confirmed').trim().toLowerCase();
        const updated = res?.order && typeof res.order === 'object' ? res.order : {};
        const idx = allOrders.findIndex((o) => o.orderCode === order.orderCode);
        if (idx >= 0) {
          allOrders[idx] = normalizeOrderRow({
            ...allOrders[idx],
            ...updated,
            status: restoredStatus,
            cancelRequestStatus: '',
            hasPendingCancelRequest: false
          });
        }
        closeInlineModal();
        ctx.onToast?.(
          `Đã hoàn hủy đơn ${order.orderCode} (khôi phục trạng thái). Vui lòng kiểm tra lại quỹ/phòng và chứng từ liên quan.`,
          'success'
        );
        renderResults();
      } catch (err) {
        if (destroyed) return;
        const errCode = String(err?.code || err?.payload?.error || '').trim();
        const rawMsg = err?.payload?.message || err?.message || 'Không thể hoàn hủy đơn.';
        const friendlyMsg = errCode === 'UNCANCEL_BLOCKED_REFUND_DISBURSED'
          ? (err?.payload?.message || 'Không thể hoàn hủy vì đơn đã có phiếu chi hoàn tiền khách. Vui lòng xử lý chứng từ hoàn tiền trước.')
          : rawMsg;
        const errBox = el(doc, 'div', 'tt-ol-uncancel-err-box', friendlyMsg);
        errBox.setAttribute('data-uncancel-error', 'true');
        if (errCode) errBox.setAttribute('data-uncancel-error-code', errCode);
        feedbackSlot.appendChild(errBox);
        ctx.onToast?.(friendlyMsg, 'error');
        submitBtn.disabled = false;
      }
    });

    foot.append(cancelBtn, submitBtn);
    modal.append(head, body, foot);
    backdrop.appendChild(modal);
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeInlineModal();
    });
    const mountRoot = doc.getElementById('tt-ops-root') || hostEl;
    mountRoot.appendChild(backdrop);
    activeModalEl = backdrop;
    lockBackgroundScroll(true);
  }

  async function handleCommissionDecision(order, decision) {
    if (!order?.orderCode || !client || busyCommCodes.has(order.orderCode)) return;
    busyCommCodes.add(order.orderCode);
    renderResults();
    try {
      const res = await client.setCommissionDecision(order.orderCode, decision);
      if (destroyed) return;
      const updated = res?.order || {};
      const idx = allOrders.findIndex((o) => o.orderCode === order.orderCode);
      if (idx >= 0) {
        allOrders[idx] = normalizeOrderRow({
          ...allOrders[idx],
          ...updated,
          isLocked: updated.isLocked !== undefined ? updated.isLocked === true : allOrders[idx].isLocked === true,
          commissionStatus: decision
        });
      }
      ctx.onToast?.(
        decision === 'approved'
          ? `Đã duyệt hoa hồng đơn ${order.orderCode}.`
          : `Đã chuyển Không duyệt hoa hồng đơn ${order.orderCode}.`,
        'success'
      );
    } catch (err) {
      if (!destroyed) {
        ctx.onToast?.(err?.message || 'Không thể cập nhật quyết định hoa hồng.', 'error');
      }
    } finally {
      busyCommCodes.delete(order.orderCode);
      if (!destroyed) renderResults();
    }
  }

  function openDeleteActionModal(order, mode) {
    closeActionMenu();
    closeInlineModal();
    const isConfirm = mode === 'confirm';
    const backdrop = el(doc, 'div', 'tt-ol-modal-backdrop');
    const modal = el(doc, 'div', 'tt-ol-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const head = el(doc, 'div', 'tt-ol-modal-head');
    head.appendChild(el(
      doc,
      'h3',
      'tt-ol-modal-title',
      isConfirm ? `Xóa mềm đơn ${order.orderCode}` : `Yêu cầu xóa đơn ${order.orderCode}`
    ));
    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeInlineModal);
    head.appendChild(closeBtn);

    const body = el(doc, 'div', 'tt-ol-modal-body');
    body.appendChild(el(
      doc,
      'div',
      'tt-ol-note-box',
      isConfirm
        ? 'Xóa mềm sẽ ẩn đơn khỏi danh sách hoạt động, tự động hủy bản nháp VAT/HH chưa phát hành/chi trả và bị chặn nếu đơn đã có phát sinh thu/chi, hóa đơn đã xuất hoặc hoa hồng đã trả.'
        : 'Yêu cầu xóa sẽ gửi tới Kế toán Lan Anh xem xét và phê duyệt. Sales không thể tự xóa đơn trực tiếp.'
    ));

    const fReason = el(doc, 'label', 'tt-ol-field');
    fReason.appendChild(el(doc, 'span', 'tt-ol-label', isConfirm ? 'Lý do xóa mềm đơn nháp (tối thiểu 3 ký tự) *' : 'Lý do yêu cầu xóa *'));
    const ta = doc.createElement('textarea');
    ta.className = 'tt-ol-textarea';
    ta.setAttribute('data-field', 'softDeleteReason');
    ta.placeholder = 'VD: Tạo nhầm đơn trùng, chưa có CODE NCC và chưa phát sinh thu/chi...';
    fReason.appendChild(ta);
    body.appendChild(fReason);

    const foot = el(doc, 'div', 'tt-ol-modal-foot');
    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeInlineModal);

    const okBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', isConfirm ? 'Xác nhận xóa mềm' : 'Gửi yêu cầu xóa');
    okBtn.type = 'button';
    okBtn.addEventListener('click', async () => {
      const reason = ta.value.trim();
      if (isConfirm && reason.length < 3) {
        ctx.onToast?.('Vui lòng nhập lý do xóa mềm tối thiểu 3 ký tự để ghi nhật ký kiểm toán.', 'warn');
        ta.focus();
        return;
      }
      if (!isConfirm && !reason) {
        ctx.onToast?.('Vui lòng nhập lý do yêu cầu xóa đơn.', 'warn');
        ta.focus();
        return;
      }
      okBtn.disabled = true;
      try {
        if (isConfirm) {
          await client.confirmDeleteOrder(order.orderCode, reason);
          allOrders = allOrders.filter((o) => o.orderCode !== order.orderCode);
          ctx.onToast?.(`Đã xóa mềm đơn ${order.orderCode}.`, 'success');
        } else {
          await client.requestDeleteOrder(order.orderCode, reason);
          const idx = allOrders.findIndex((o) => o.orderCode === order.orderCode);
          if (idx >= 0) allOrders[idx] = { ...allOrders[idx], deleteRequested: true };
          ctx.onToast?.(`Đã gửi yêu cầu xóa đơn ${order.orderCode} tới Kế toán.`, 'success');
        }
        closeInlineModal();
        renderResults();
      } catch (err) {
        ctx.onToast?.(err?.message || 'Thao tác xóa đơn không thành công.', 'error');
        okBtn.disabled = false;
      }
    });

    foot.append(cancelBtn, okBtn);
    modal.append(head, body, foot);
    backdrop.appendChild(modal);
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeInlineModal();
    });
    const mountRoot = doc.getElementById('tt-ops-root') || hostEl;
    mountRoot.appendChild(backdrop);
    activeModalEl = backdrop;
    lockBackgroundScroll(true);
  }

  // Root scaffold (kept stable while inner list/banners re-render cleanly)
  hostEl.innerHTML = '';
  const root = el(
    doc,
    'section',
    `tt-ops-ls-wrap tt-ol-root tt-ol-role-${roleFlags.roleKind} tt-ol-layout-${roleFlags.layoutMode} has-desktop-table${roleFlags.hasFinanceRights ? ' has-finance-table' : ''}`
  );
  root.setAttribute('data-ops-view', 'orders');
  root.setAttribute('data-ops-role', roleFlags.roleKind);
  root.setAttribute('data-desktop-preset', roleFlags.desktopPreset);
  root.setAttribute('data-layout-mode', roleFlags.layoutMode);
  if (roleFlags.accountingSubrole) {
    root.setAttribute('data-accounting-subrole', roleFlags.accountingSubrole);
  }
  root.setAttribute('data-ops-contract', OPS_ORDER_LIST_CONTRACT_VER);
  hostEl.appendChild(root);

  // UNC Alerts slot (above top shell)
  const uncSlot = el(doc, 'div', 'tt-ol-unc-slot');
  root.appendChild(uncSlot);

  // Surface container
  const surface = el(doc, 'div', 'tt-ol-surface');
  root.appendChild(surface);

  // Desktop Compact Top Shell (v6.11.68 Item 2 + Addendum 11:28: 2-row compact top + 2-row filter drawer; Mobile < 1024px untouched via display:contents + flex order)
  const topShell = el(doc, 'div', 'tt-ol-top-shell');
  topShell.setAttribute('data-desktop-compact-top', '1');
  surface.appendChild(topShell);

  const topRow1 = el(doc, 'div', 'tt-ol-top-row-1');
  topRow1.setAttribute('data-desktop-top-row', '1');
  topShell.appendChild(topRow1);

  // Header — Row 1: Title + <N> đơn pill + Declarative LIVE pill portal slot + icon Refresh + "+ Tạo đơn"
  const head = el(doc, 'header', 'tt-ol-head');
  const headMain = el(doc, 'div', 'tt-ol-head-main');
  const titleRow = el(doc, 'div', 'tt-ol-title-row');
  const h1El = el(doc, 'h1', 'tt-ol-title', roleFlags.pageTitle);
  titleRow.appendChild(h1El);
  headCountPillEl = el(doc, 'span', 'tt-ol-count-pill', '0 đơn');
  headCountPillEl.setAttribute('data-order-count-pill', '0');
  if (roleFlags.isKtthT35) {
    headCountPillEl.setAttribute('data-ktth-order-count', '0');
  }
  titleRow.appendChild(headCountPillEl);
  const livePillSlot = el(doc, 'span', 'tt-ol-live-pill-slot');
  livePillSlot.setAttribute('data-ops-live-pill-slot', '1');
  if (typeof ctx.renderLiveStatusPill === 'function') {
    const initialPill = ctx.renderLiveStatusPill({ alignRight: false });
    if (initialPill) livePillSlot.appendChild(initialPill);
  }
  titleRow.appendChild(livePillSlot);
  headMain.appendChild(titleRow);
  head.appendChild(headMain);

  const headActions = el(doc, 'div', 'tt-ol-head-actions');
  const guideBtn = el(doc, 'button', 'tt-ol-help-btn', '?');
  guideBtn.type = 'button';
  guideBtn.setAttribute('data-action', 'open-role-guide');
  guideBtn.setAttribute('data-guide-trigger', 'orders');
  guideBtn.setAttribute('aria-label', 'Hướng dẫn màn Danh sách đơn');
  guideBtn.setAttribute('title', 'Hướng dẫn màn Danh sách đơn');
  guideBtn.addEventListener('click', (ev) => {
    if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
    if (typeof ctx.openRoleGuide === 'function') ctx.openRoleGuide();
  });
  headActions.appendChild(guideBtn);
  const refreshBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm tt-ol-btn-reload');
  refreshBtn.type = 'button';
  refreshBtn.setAttribute('aria-label', 'Tải lại danh sách đơn');
  refreshBtn.setAttribute('title', 'Làm mới danh sách đơn');
  refreshBtn.appendChild(createSvgIcon(doc, 'refresh'));
  refreshBtn.addEventListener('click', () => {
    if (state.orderType === 'PENDING_ATTACH') {
      loadPendingThreads();
    } else if (state.orderType === 'CTV_REQUESTS') {
      loadCtvRequests();
    } else {
      loadData({ keepScroll: true });
    }
  });
  headActions.appendChild(refreshBtn);

  const canCreateOrder75 = (isCheckboxRbacSourceList(actor.rbacSource) && !actor.pilotPersonaActive)
    ? actor.canCreateEditOrder === true
    : true;
  if (!roleFlags.isPersonaReadOnly && canCreateOrder75 && (typeof ctx.onOpenDetailedOrder === 'function' || typeof ctx.navigate === 'function')) {
    const addBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm tt-ol-btn-create', '+ Tạo đơn');
    addBtn.type = 'button';
    addBtn.setAttribute('data-action', 'open-create-order');
    addBtn.addEventListener('click', () => {
      state.scrollTop = readScrollPos(scroller);
      syncSharedState(ctx, state);
      if (typeof ctx.onOpenDetailedOrder === 'function') {
        ctx.onOpenDetailedOrder({});
      } else {
        ctx.navigate('create-order', {});
      }
    });
    headActions.appendChild(addBtn);
  }
  head.appendChild(headActions);
  topRow1.appendChild(head);

  // Order Type Tabs (Desktop Row 1 single horizontal row; Mobile 2x3 grid)
  const tabsBar = el(doc, 'div', 'tt-ol-tabs tt-ol-tabs-grid-2x3');
  tabsBar.setAttribute('role', 'tablist');
  tabsBar.setAttribute('aria-label', 'Lọc theo loại đơn');
  tabsBar.setAttribute('data-tabs-grid', '2x3');
  const tabButtons = new Map();
  for (const tab of ORDER_TABS) {
    const btn = el(doc, 'button', `tt-ol-tab${state.orderType === tab.key ? ' is-active' : ''}`, tab.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('data-tab', tab.dataTab);
    btn.setAttribute('data-tab-key', tab.key);
    btn.setAttribute('aria-selected', state.orderType === tab.key ? 'true' : 'false');
    btn.addEventListener('click', () => {
      closeExportMenu();
      if (state.orderType === tab.key) return;
      state.orderType = tab.key;
      state.page = 1;
      state.scrollTop = 0;
      pageSizeState.resetVisibleLimit();
      syncSharedState(ctx, state);
      updateTabsUi();
      if (state.orderType === 'PENDING_ATTACH') {
        loadPendingThreads();
      } else if (state.orderType === 'CTV_REQUESTS') {
        loadCtvRequests();
      } else {
        loadData({ keepScroll: false });
      }
    });
    tabButtons.set(tab.key, btn);
    tabsBar.appendChild(btn);
  }
  topRow1.appendChild(tabsBar);

  function updateTabsUi() {
    for (const [key, btn] of tabButtons.entries()) {
      const active = state.orderType === key;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
      if (key === 'CTV_REQUESTS') {
        btn.setAttribute('data-tab', 'ctv-requests');
        btn.textContent = ctvPendingCount > 0 ? `Yêu cầu CTV (${ctvPendingCount})` : 'Yêu cầu CTV';
      }
      if (key === 'PENDING_ATTACH') {
        btn.setAttribute('data-tab', 'pending-attach');
        btn.textContent = pendingAttachCount > 0 ? `Chờ gắn đơn (${pendingAttachCount})` : 'Chờ gắn đơn';
      }
    }
    const isCtvOnlyTab = state.orderType === 'CTV_REQUESTS';
    const isCtvReqTab = isCtvOnlyTab || state.orderType === 'PENDING_ATTACH';
    if (!isCtvOnlyTab) {
      destroyCtvRequestsViewHandle();
    }
    if (isCtvReqTab) closeExportMenu();
    if (typeof topRow2 !== 'undefined') {
      topRow2.hidden = isCtvOnlyTab;
    }
    if (typeof toolbar !== 'undefined') {
      toolbar.hidden = isCtvOnlyTab;
    }
    if (typeof metaRow !== 'undefined') {
      metaRow.hidden = isCtvOnlyTab;
    }
    if (typeof searchInput !== 'undefined') {
      if (isCtvOnlyTab) {
        searchInput.removeAttribute('data-ctv-unified-search');
        searchInput.placeholder = 'Tìm mã YC000001, TT-XXXXXX, mã cũ, tên CTV, khách sạn...';
        searchInput.setAttribute('aria-label', 'Tìm mã YC000001, TT-XXXXXX, mã cũ, tên CTV hoặc khách sạn');
      } else {
        searchInput.setAttribute('data-ctv-unified-search', '1');
        searchInput.placeholder = roleFlags.isTaxAccountant
          ? 'Tìm mã đơn, tên công ty, MST, khách hàng'
          : 'Tìm mã đơn, CODE, tên khách hoặc CTV';
        searchInput.setAttribute('aria-label', 'Tìm mã đơn, CODE, tên khách hoặc CTV');
      }
    }
    if (typeof filterToggleBtn !== 'undefined') filterToggleBtn.hidden = isCtvReqTab;
    if (quickSourceSelEl) quickSourceSelEl.hidden = isCtvReqTab;
    if (typeof activeChipsSlot !== 'undefined') activeChipsSlot.hidden = isCtvReqTab;
    if (typeof filterPanelSlot !== 'undefined') filterPanelSlot.hidden = isCtvReqTab;
    if (typeof exportBar !== 'undefined') exportBar.hidden = isCtvReqTab;
    if (typeof footMobile !== 'undefined') footMobile.hidden = isCtvReqTab;
    if (typeof footDesktop !== 'undefined') footDesktop.hidden = isCtvReqTab;
    if (typeof summaryBarSlot !== 'undefined') summaryBarSlot.hidden = isCtvReqTab;
  }

  // Desktop Top Row 2 (toolbar + metaRow branch/pageSize)
  const topRow2 = el(doc, 'div', 'tt-ol-top-row-2');
  topRow2.setAttribute('data-desktop-top-row', '2');
  topShell.appendChild(topRow2);

  // Row 2 Toolbar: Search + Nguồn khách (outside filter for ALL roles) + Filter toggle
  const toolbar = el(doc, 'div', 'tt-ol-toolbar');
  const searchWrap = el(doc, 'div', 'tt-ol-search-wrap');
  const searchIcon = el(doc, 'span', 'tt-ol-search-icon');
  searchIcon.appendChild(createSvgIcon(doc, 'search'));
  searchWrap.appendChild(searchIcon);

  const searchInput = doc.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'tt-ol-search-input';
  searchInput.setAttribute('data-ctv-unified-search', '1');
  searchInput.placeholder = roleFlags.isTaxAccountant
    ? 'Tìm mã đơn, tên công ty, MST, khách hàng'
    : 'Tìm mã đơn, CODE, tên khách hoặc CTV';
  searchInput.setAttribute(
    'aria-label',
    roleFlags.isTaxAccountant
      ? 'Tìm mã đơn, tên công ty, MST hoặc tên khách hàng'
      : 'Tìm mã đơn, CODE, tên khách hoặc CTV'
  );
  searchInput.value = state.q || '';
  searchWrap.appendChild(searchInput);

  const clearSearchBtn = el(doc, 'button', 'tt-ol-search-clear');
  clearSearchBtn.type = 'button';
  clearSearchBtn.setAttribute('aria-label', 'Xóa từ khóa tìm kiếm');
  clearSearchBtn.appendChild(createSvgIcon(doc, 'close'));
  clearSearchBtn.hidden = !state.q;
  clearSearchBtn.addEventListener('click', () => {
    searchInput.value = '';
    state.q = '';
    state.page = 1;
    clearSearchBtn.hidden = true;
    pageSizeState.resetVisibleLimit();
    syncSharedState(ctx, state);
    if (state.orderType === 'CTV_REQUESTS') {
      renderCtvRequestsView();
      loadCtvRequests({ silent: true });
    } else {
      renderResults();
      loadData({ keepScroll: false });
    }
  });
  searchWrap.appendChild(clearSearchBtn);

  searchInput.addEventListener('input', () => {
    state.q = searchInput.value;
    state.page = 1;
    clearSearchBtn.hidden = !state.q;
    pageSizeState.resetVisibleLimit();
    syncSharedState(ctx, state);
    if (state.orderType === 'CTV_REQUESTS') {
      renderCtvRequestsView();
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        loadCtvRequests({ silent: true });
      }, 200);
      return;
    }
    renderResults();
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      loadData({ keepScroll: false, silent: true });
    }, 240);
  });
  toolbar.appendChild(searchWrap);

  // v6.11.68 Addendum 11:28: Nguồn khách dropdown OUTSIDE filter panel for ALL roles (green-tinted pill matching mockup)
  const quickSourceSel = doc.createElement('select');
  quickSourceSel.className = 'tt-ol-source-quick-select';
  quickSourceSel.setAttribute('data-action', 'quick-customer-source-filter');
  quickSourceSel.setAttribute('data-filter', 'customerSource');
  quickSourceSel.setAttribute('aria-label', 'Lọc theo nguồn khách');
  const allSrcOpt = doc.createElement('option');
  allSrcOpt.value = '';
  allSrcOpt.textContent = 'Nguồn khách';
  quickSourceSel.appendChild(allSrcOpt);
  for (const src of ORDER_CUSTOMER_SOURCES_6_T35) {
    const o = doc.createElement('option');
    o.value = src.key;
    o.textContent = src.label;
    if (state.customerSource === src.key) o.selected = true;
    quickSourceSel.appendChild(o);
  }
  quickSourceSel.addEventListener('change', () => {
    state.customerSource = getStrictOrderCustomerSourceKey(quickSourceSel.value);
    state.page = 1;
    state.scrollTop = 0;
    pageSizeState.resetVisibleLimit();
    syncSharedState(ctx, state);
    renderFilterButtonLabel();
    renderActiveFilterChips();
    loadData({ keepScroll: false });
  });
  quickSourceSelEl = quickSourceSel;
  toolbar.appendChild(quickSourceSel);

  const filterToggleBtn = el(doc, 'button', 'tt-ol-filter-btn');
  filterToggleBtn.type = 'button';
  filterToggleBtn.setAttribute('data-action', 'toggle-order-filter');
  filterToggleBtn.setAttribute('aria-expanded', state.filterOpen ? 'true' : 'false');
  toolbar.appendChild(filterToggleBtn);
  topRow2.appendChild(toolbar);

  // Active Filter Chips Strip (removable × chips + "Xóa lọc")
  const activeChipsSlot = el(doc, 'div', 'tt-ol-active-chips-slot');
  topShell.appendChild(activeChipsSlot);

  // Filter Panel slot (v6.11.68 Addendum 11:28: 2-row compact Desktop drawer, ZERO Nâng cao)
  const filterPanelSlot = el(doc, 'div', 'tt-ol-filter-slot');
  topShell.appendChild(filterPanelSlot);

  // Month Selector (GMT+7) + Export Dropdown (Desktop Row 1 right; Mobile Row 4 via flex order)
  const exportBar = el(doc, 'div', 'tt-ol-export-bar is-v6104-compact');
  exportBar.setAttribute('data-ops-monthly-export', 'true');

  const exportRow = el(doc, 'div', 'tt-ol-export-row');
  const exportMonthWrap = el(doc, 'label', 'tt-ol-month-picker-wrap');
  const exportMonthDisplay = el(
    doc,
    'span',
    'tt-ol-month-display',
    formatExportMonthLabel(state.exportMonth || getCurrentVnYm())
  );
  exportMonthDisplay.setAttribute('data-export-month-display', '1');
  const exportMonthChev = el(doc, 'span', 'tt-ol-month-chev');
  exportMonthChev.appendChild(createSvgIcon(doc, 'chevron-down'));

  const exportMonthInput = doc.createElement('input');
  exportMonthInput.type = 'month';
  exportMonthInput.className = 'tt-ol-export-month tt-ol-export-month-native';
  exportMonthInput.setAttribute('aria-label', 'Chọn tháng tạo đơn (GMT+7) để xuất');
  exportMonthInput.value = state.exportMonth || getCurrentVnYm();
  const syncExportMonthValue = () => {
    state.exportMonth = exportMonthInput.value || getCurrentVnYm();
    exportMonthDisplay.textContent = formatExportMonthLabel(state.exportMonth);
    syncSharedState(ctx, state);
  };
  exportMonthInput.addEventListener('change', syncExportMonthValue);
  exportMonthInput.addEventListener('input', syncExportMonthValue);
  exportMonthInput.addEventListener('click', () => {
    try {
      if (typeof exportMonthInput.showPicker === 'function') exportMonthInput.showPicker();
    } catch (_) {}
  });
  exportMonthWrap.append(exportMonthDisplay, exportMonthChev, exportMonthInput);

  const exportMenuWrap = el(doc, 'div', 'tt-ol-export-menu-wrap');
  exportMenuWrap.setAttribute('data-export-menu-wrap', '1');
  exportMenuWrapEl = exportMenuWrap;

  const exportMenuTrigger = el(doc, 'button', 'tt-ol-export-trigger');
  exportMenuTrigger.type = 'button';
  exportMenuTrigger.setAttribute('data-action', 'toggle-export-menu');
  exportMenuTrigger.setAttribute('aria-haspopup', 'menu');
  exportMenuTrigger.setAttribute('aria-expanded', 'false');
  exportMenuTriggerEl = exportMenuTrigger;

  const triggerMain = el(doc, 'span', 'tt-ol-export-trigger-main');
  triggerMain.appendChild(createSvgIcon(doc, 'download'));
  triggerMain.appendChild(el(
    doc,
    'span',
    'tt-ol-export-trigger-lbl tt-ol-export-trigger-lbl-mobile',
    roleFlags.isTaxAccountant ? 'Xuất Excel · VAT' : 'Xuất Excel'
  ));
  triggerMain.appendChild(el(
    doc,
    'span',
    'tt-ol-export-trigger-lbl tt-ol-export-trigger-lbl-desktop',
    'Xuất dữ liệu'
  ));
  const triggerChev = el(doc, 'span', 'tt-ol-export-trigger-chev');
  triggerChev.appendChild(createSvgIcon(doc, 'chevron-down'));
  exportMenuTrigger.append(triggerMain, triggerChev);

  const exportPopover = el(doc, 'div', 'tt-ol-export-popover');
  exportPopover.setAttribute('role', 'menu');
  exportPopover.setAttribute('data-export-menu-popover', '1');
  exportPopover.hidden = true;
  exportPopoverEl = exportPopover;

  exportMenuTrigger.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const willOpen = exportPopover.hidden;
    exportPopover.hidden = !willOpen;
    exportMenuTrigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  });

  const exportXlsxBtn = el(doc, 'button', 'tt-ol-export-menu-item');
  exportXlsxBtn.type = 'button';
  exportXlsxBtn.setAttribute('role', 'menuitem');
  exportXlsxBtn.setAttribute('data-action', 'export-my-orders-xlsx');
  if (roleFlags.isTaxAccountant) {
    exportXlsxBtn.setAttribute('data-tax-export-1tab', '1');
  }
  exportXlsxBtn.appendChild(createSvgIcon(doc, 'download'));
  exportXlsxBtn.appendChild(el(
    doc,
    'span',
    '',
    roleFlags.isTaxAccountant ? 'Xuất Excel 1 tab Tình trạng đơn (.xlsx)' : 'Xuất Excel (.xlsx)'
  ));

  const exportSheetBtn = el(doc, 'button', 'tt-ol-export-menu-item');
  exportSheetBtn.type = 'button';
  exportSheetBtn.setAttribute('role', 'menuitem');
  exportSheetBtn.setAttribute('data-action', 'export-my-orders-gsheet');
  exportSheetBtn.appendChild(createSvgIcon(doc, 'sheet'));
  exportSheetBtn.appendChild(el(doc, 'span', '', 'Lưu Google Trang tính'));
  if (roleFlags.isTaxAccountant) {
    exportSheetBtn.hidden = true;
  }

  const exportStatusSlot = el(doc, 'div', 'tt-ol-export-status-slot');
  exportStatusSlot.setAttribute('data-export-gsheet-status', 'true');
  exportStatusSlot.hidden = true;

  function renderExportGsheetStatus(resPayload, targetYm) {
    exportStatusSlot.innerHTML = '';
    if (!resPayload || typeof resPayload !== 'object') {
      exportStatusSlot.hidden = true;
      return;
    }
    const fallbackNames = buildFallbackExportNames(actor, targetYm);
    const fileName = resPayload.fileName || fallbackNames.sheetBaseName;
    const tabName = resPayload.tabName || fallbackNames.tabName;
    const liveUrl = String(resPayload.tabUrl || resPayload.spreadsheetUrl || resPayload.url || '').trim();
    const isLiveSheet = Boolean(
      liveUrl
      && resPayload.isPreviewOnly !== true
      && resPayload.driver !== 'pilot_sheet_mirror'
      && resPayload.mode !== 'pilot_mirror_preview'
    );
    exportStatusSlot.hidden = false;
    exportStatusSlot.style.display = 'flex';
    exportStatusSlot.style.flexWrap = 'wrap';
    exportStatusSlot.style.alignItems = 'center';
    exportStatusSlot.style.gap = '8px';
    exportStatusSlot.style.marginTop = '6px';
    exportStatusSlot.style.fontSize = '12.5px';
    if (isLiveSheet) {
      const a = doc.createElement('a');
      a.href = liveUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm';
      a.setAttribute('data-action', 'open-live-gsheet');
      a.textContent = 'Mở Google Trang tính';
      exportStatusSlot.append(
        a,
        el(doc, 'span', '', `${fileName} · Tab: ${tabName}`)
      );
    } else {
      const previewTag = el(
        doc,
        'span',
        'tt-ol-badge',
        `Xem trước Pilot (chưa ghi Drive thật) · ${fileName} · ${tabName}`
      );
      previewTag.setAttribute('data-pilot-preview-banner', 'true');
      previewTag.style.background = '#FEF3C7';
      previewTag.style.color = '#92400E';
      previewTag.style.border = '1px solid #F59E0B';
      exportStatusSlot.appendChild(previewTag);
    }
  }

  function openPilotSheetMirrorModal(resPayload, targetYm) {
    closeInlineModal();
    const spec = resPayload?.spec || {};
    const rows = Array.isArray(spec.rows) ? spec.rows : [];
    const summaryTop = spec.summaryTopRow || {};
    const fallbackNames = buildFallbackExportNames(actor, targetYm);
    const fileName = resPayload?.fileName || fallbackNames.sheetBaseName;
    const tabName = resPayload?.tabName || fallbackNames.tabName;
    const sheetUrl = String(resPayload?.tabUrl || resPayload?.spreadsheetUrl || resPayload?.url || '').trim();
    const isLiveSheet = Boolean(
      sheetUrl
      && resPayload?.isPreviewOnly !== true
      && resPayload?.driver !== 'pilot_sheet_mirror'
      && resPayload?.mode !== 'pilot_mirror_preview'
    );
    const isPreviewOnly = !isLiveSheet;
    const useSales14 = roleFlags.isSalesOnly || !roleFlags.canSeeActualPaid;

    const backdrop = el(doc, 'div', 'tt-ol-modal-backdrop is-mirror-sheet');
    backdrop.setAttribute('data-ops-export-modal', isPreviewOnly ? 'pilot_preview' : 'live_gsheet');
    const modal = el(doc, 'div', 'tt-ol-modal tt-ol-mirror-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const mHead = el(doc, 'div', 'tt-ol-modal-head');
    mHead.appendChild(el(
      doc,
      'h3',
      'tt-ol-modal-title',
      isPreviewOnly ? `Xem trước Google Trang tính (Pilot) · ${fileName}` : `Google Trang tính · ${fileName}`
    ));
    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeInlineModal);
    mHead.appendChild(closeBtn);

    const mBody = el(doc, 'div', 'tt-ol-modal-body');

    if (isPreviewOnly) {
      const previewNotice = el(
        doc,
        'div',
        'tt-ol-mirror-preview-banner',
        'Chế độ Xem trước Pilot: Dữ liệu chỉ lưu trong bản xem trước Pilot Mirror (chưa tạo hay ghi file thật trên Google Drive).'
      );
      previewNotice.setAttribute('data-pilot-preview-banner', 'true');
      mBody.appendChild(previewNotice);
    }

    const infoBox = el(doc, 'div', 'tt-ol-note-box');
    const noteParts = [
      `Tab: ${tabName}`,
      `${rows.length} đơn`,
      `Bảo toàn ${Number(resPayload?.preservedManualNotesCount) || 0} ghi chú`,
      useSales14
        ? '14 cột chuẩn Sales (ẩn toàn bộ cột tài chính nội bộ)'
        : 'Đủ 23 cột A–W mẫu Kiều Giang'
    ];
    infoBox.textContent = noteParts.join(' · ');
    mBody.appendChild(infoBox);

    if (isLiveSheet) {
      const linkRow = el(doc, 'div', 'tt-ol-mirror-link-row');
      const a = doc.createElement('a');
      a.href = sheetUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm';
      a.setAttribute('data-action', 'open-live-gsheet');
      a.textContent = `Mở Google Trang tính (${fileName} · ${tabName})`;
      linkRow.appendChild(a);
      mBody.appendChild(linkRow);
    }

    const readSumNum = (val) => (val && typeof val === 'object' ? Number(val.value) || 0 : Number(val) || 0);
    const sumRow = el(doc, 'div', 'tt-ol-mirror-summary');
    sumRow.textContent = `Hàng 1 (=SUM) ${tabName}: Tổng thu ${formatVnd(readSumNum(summaryTop.totalReceivable))} · Thực thu ${formatVnd(readSumNum(summaryTop.actualReceived))} · Lợi nhuận ${formatVnd(readSumNum(summaryTop.orderProfit))} · Còn phải thu ${formatVnd(readSumNum(summaryTop.remainingReceivable))}`;
    mBody.appendChild(sumRow);

    const noteInputs = new Map();
    const tblWrap = el(doc, 'div', 'tt-ol-mirror-table-wrap');
    const tbl = el(doc, 'table', 'tt-ol-mirror-table');
    const thRow = doc.createElement('tr');
    for (const h of ['Mã yêu cầu', 'Khách / Dịch vụ', 'Tổng thu', 'Lợi nhuận', 'Ghi chú (Cột V)']) {
      thRow.appendChild(el(doc, 'th', '', h));
    }
    const thead = doc.createElement('thead');
    thead.appendChild(thRow);
    tbl.appendChild(thead);

    const tbody = doc.createElement('tbody');
    if (rows.length === 0) {
      const tr = doc.createElement('tr');
      const td = el(doc, 'td', '', `Không có đơn nào tạo trong tháng ${targetYm}.`);
      td.colSpan = 5;
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      for (const r of rows) {
        const tr = doc.createElement('tr');
        tr.appendChild(el(doc, 'td', 'is-code', String(r.orderCode || '')));
        tr.appendChild(el(doc, 'td', '', `${r.guestRepName || ''} · ${r.serviceName || r.serviceNames || ''}`));
        tr.appendChild(el(doc, 'td', 'is-num', formatVnd(r.totalReceivable || 0)));
        tr.appendChild(el(doc, 'td', 'is-num', typeof r.orderProfit === 'number' ? formatVnd(r.orderProfit) : ''));
        const tdNote = doc.createElement('td');
        const inp = doc.createElement('input');
        inp.type = 'text';
        inp.className = 'tt-ol-input tt-ol-mirror-note-input';
        inp.value = String(r.note ?? r.manualPrivateNote ?? '');
        inp.disabled = roleFlags.isPersonaReadOnly;
        inp.placeholder = 'Ghi chú riêng (xóa trắng để bỏ ghi chú)...';
        inp.setAttribute('data-mirror-note-order', r.orderCode || '');
        noteInputs.set(r.orderCode, inp);
        tdNote.appendChild(inp);
        tr.appendChild(tdNote);
        tbody.appendChild(tr);
      }
    }
    tbl.appendChild(tbody);
    tblWrap.appendChild(tbl);
    mBody.appendChild(tblWrap);

    const mFoot = el(doc, 'div', 'tt-ol-modal-foot');
    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeInlineModal);

    const saveNotesBtn = el(
      doc,
      'button',
      'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm',
      isPreviewOnly ? 'Lưu Note & Cập nhật xem trước' : 'Lưu Note & Xuất lại'
    );
    saveNotesBtn.type = 'button';
    saveNotesBtn.disabled = rows.length === 0 || roleFlags.isPersonaReadOnly;
    saveNotesBtn.addEventListener('click', async () => {
      const manualNotesPatch = {};
      for (const [code, inp] of noteInputs.entries()) {
        manualNotesPatch[code] = inp.value.trim();
      }
      saveNotesBtn.disabled = true;
      saveNotesBtn.textContent = 'Đang lưu & đồng bộ...';
      try {
        const isSalesMirror14 = roleFlags.isSalesOnly || !roleFlags.canSeeActualPaid;
        const res2 = await client.exportMyOrdersMonthly(
          isSalesMirror14
            ? { mode: 'gsheet', format: 'sales_14', ym: targetYm }
            : { mode: 'gsheet', format: 'kieu_giang_23', ym: targetYm, manualNotesPatch }
        );
        ctx.onToast?.(
          isPreviewOnly
            ? `Đã cập nhật Note trong bản Xem trước Pilot (${tabName}).`
            : `Đã lưu & bảo toàn Note cho Google Trang tính (${tabName}).`,
          'success'
        );
        openPilotSheetMirrorModal(res2, targetYm);
      } catch (err) {
        ctx.onToast?.(err?.message || 'Không thể lưu Note.', 'error');
        saveNotesBtn.disabled = false;
        saveNotesBtn.textContent = isPreviewOnly ? 'Lưu Note & Cập nhật xem trước' : 'Lưu Note & Xuất lại';
      }
    });

    mFoot.append(cancelBtn, saveNotesBtn);
    modal.append(mHead, mBody, mFoot);
    backdrop.appendChild(modal);
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeInlineModal();
    });
    const mountRoot = doc.getElementById('tt-ops-root') || hostEl;
    mountRoot.appendChild(backdrop);
    activeModalEl = backdrop;
    lockBackgroundScroll(true);
  }

  exportXlsxBtn.addEventListener('click', async () => {
    closeExportMenu();
    const ym = exportMonthInput.value || state.exportMonth || getCurrentVnYm();
    state.exportMonth = ym;
    syncSharedState(ctx, state);
    exportXlsxBtn.disabled = true;

    // v6.11.51 (Thẻ 33 — M05): Tax Accountant (col_BK, no col_AS required) exports 1-tab "Tình trạng đơn"
    if (roleFlags.isTaxAccountant) {
      if (!client || typeof client.exportTaxOrderStatus1Tab !== 'function') {
        ctx.onToast?.('Chưa sẵn sàng kết nối xuất Excel Tình trạng đơn cho Kế toán Thuế.', 'warn');
        exportXlsxBtn.disabled = false;
        return;
      }
      try {
        const res = await client.exportTaxOrderStatus1Tab({
          ...buildCurrentListFilterPayload(),
          ym
        });
        if (destroyed) return;
        const {
          buildTaxOrderStatus1TabXlsx,
          triggerXlsxDownload
        } = await import('../../utils/OpsXlsxBuilder.js');
        const rows = Array.isArray(res?.rows) ? res.rows : [];
        const periodLabel = String(res?.periodLabel || ym || '').trim();
        const sheetName = String(res?.sheetName || 'Tình trạng đơn').trim();
        const fileName = String(res?.fileName || `TinhTrangDon_Thue_${periodLabel.replace(/[^0-9A-Za-z_-]+/g, '_') || 'ky'}.xlsx`).trim();
        const bytes = buildTaxOrderStatus1TabXlsx({ rows, periodLabel, sheetName });
        triggerXlsxDownload(bytes, fileName);
        ctx.onToast?.(`Đã xuất ${rows.length} đơn (${sheetName}) ra ${fileName}.`, 'success');
      } catch (err) {
        if (!destroyed) {
          ctx.onToast?.(err?.message || 'Không thể xuất file Excel Tình trạng đơn.', 'error');
        }
      } finally {
        if (!destroyed) exportXlsxBtn.disabled = false;
      }
      return;
    }

    if (!client || typeof client.exportMyOrdersMonthly !== 'function') {
      ctx.onToast?.('Chưa sẵn sàng tính năng xuất Excel.', 'warn');
      exportXlsxBtn.disabled = false;
      return;
    }
    const isSalesExport14 = roleFlags.isSalesOnly || !roleFlags.canSeeActualPaid;
    const requestedFormat = isSalesExport14 ? 'sales_14' : 'kieu_giang_23';
    try {
      const res = await client.exportMyOrdersMonthly({
        mode: 'xlsx_data',
        format: requestedFormat,
        ym,
        filter: buildCurrentListFilterPayload()
      });
      const spec = res?.spec || {};
      const fallbackNames = buildFallbackExportNames(actor, ym);
      const {
        KIEU_GIANG_23_COLUMNS,
        buildKieuGiang23SummaryRow,
        buildOpsWorkbookXlsx,
        triggerXlsxDownload
      } = await import('../../utils/OpsXlsxBuilder.js');
      const tabName = res?.tabName || spec.tabName || fallbackNames.tabName;
      const rawRows = Array.isArray(spec.rows) ? spec.rows : [];
      let exportColumns;
      let exportRows;
      let summaryTopRow;
      if (isSalesExport14) {
        const sales14Spec = buildSalesExport14WorkbookSpec(rawRows, { tabName });
        exportColumns = sales14Spec.columns;
        exportRows = sales14Spec.rows;
        summaryTopRow = sales14Spec.summaryTopRow;
      } else {
        exportColumns = Array.isArray(spec.columns) && spec.columns.length === 23
          ? spec.columns
          : KIEU_GIANG_23_COLUMNS;
        const numKeys = new Set(exportColumns.filter((c) => c && c.type === 'number').map((c) => c.key));
        exportRows = rawRows.map((row) => {
          if (!row || typeof row !== 'object') return row;
          const next = { ...row };
          for (const k of numKeys) {
            if (next[k] !== '' && next[k] !== null && next[k] !== undefined) {
              const coerced = coerceAccountingNumberCell(next[k]);
              if (coerced !== null) next[k] = coerced;
            }
          }
          return next;
        });
        const hideActualPaid = spec.canSeeActualPaid === false || !roleFlags.canSeeActualPaid;
        summaryTopRow = (spec.summaryTopRow && typeof spec.summaryTopRow === 'object')
          ? spec.summaryTopRow
          : buildKieuGiang23SummaryRow(exportRows, { hideActualPaid });
      }
      const bytes = buildOpsWorkbookXlsx({
        sheets: [{
          name: tabName,
          columns: exportColumns,
          rows: exportRows,
          summaryTopRow
        }],
        canViewFinancialColumns: true,
        canViewNet: true,
        canViewCommission: true,
        canViewActualPaid: !isSalesExport14
      });
      const fileName = res?.xlsxFileName || res?.fileName || fallbackNames.xlsxFileName;
      triggerXlsxDownload(bytes, fileName);
      const count = exportRows.length;
      ctx.onToast?.(
        isSalesExport14
          ? `Đã xuất ${count} đơn (${tabName}) ra ${fileName} theo mẫu 14 cột chuẩn Sales.`
          : `Đã xuất ${count} đơn (${tabName}) ra ${fileName} theo mẫu 23 cột A–W.`,
        'success'
      );
    } catch (err) {
      ctx.onToast?.(err?.message || 'Không thể xuất file Excel tháng này.', 'error');
    } finally {
      if (!destroyed) exportXlsxBtn.disabled = false;
    }
  });

  exportSheetBtn.addEventListener('click', async () => {
    closeExportMenu();
    if (!client || typeof client.exportMyOrdersMonthly !== 'function') {
      ctx.onToast?.('Chưa sẵn sàng tính năng Lưu Google Trang tính.', 'warn');
      return;
    }
    const ym = exportMonthInput.value || state.exportMonth || getCurrentVnYm();
    state.exportMonth = ym;
    syncSharedState(ctx, state);
    exportSheetBtn.disabled = true;
    const isSalesExport14 = roleFlags.isSalesOnly || !roleFlags.canSeeActualPaid;
    const requestedFormat = isSalesExport14 ? 'sales_14' : 'kieu_giang_23';
    try {
      const res = await client.exportMyOrdersMonthly({
        mode: 'gsheet',
        format: requestedFormat,
        ym,
        filter: buildCurrentListFilterPayload()
      });
      if (destroyed) return;
      const liveUrl = String(res?.tabUrl || res?.spreadsheetUrl || res?.url || '').trim();
      const isLiveSheet = Boolean(
        liveUrl
        && res?.isPreviewOnly !== true
        && res?.driver !== 'pilot_sheet_mirror'
        && res?.mode !== 'pilot_mirror_preview'
      );
      renderExportGsheetStatus(res, ym);
      if (isLiveSheet) {
        ctx.onToast?.(`Đã lưu Google Trang tính ${res.fileName || ''} (${res.tabName || ym}).`, 'success');
      } else {
        ctx.onToast?.(`Đã tạo bản Xem trước Pilot (${res?.fileName || ''} · ${res?.tabName || ym}) — chưa ghi file thật lên Google Drive.`, 'info');
      }
      openPilotSheetMirrorModal(res, ym);
    } catch (err) {
      const errCode = String(err?.code || err?.error || '');
      if (errCode === 'EXPORT_DRIVE_FOLDER_NOT_CONFIGURED') {
        ctx.onToast?.(
          err?.message || 'Chưa cấu hình OPS_SALES_EXPORT_ROOT_FOLDER_ID. Vui lòng nạp biến trên Cloudflare hoặc dùng Xuất Excel (.xlsx).',
          'warn'
        );
      } else {
        ctx.onToast?.(err?.message || 'Không thể lưu sang Google Trang tính.', 'error');
      }
    } finally {
      if (!destroyed) exportSheetBtn.disabled = false;
    }
  });

  exportPopover.append(exportXlsxBtn, exportSheetBtn);
  exportMenuWrap.append(exportMenuTrigger, exportPopover);
  exportRow.append(exportMonthWrap, exportMenuWrap);
  exportBar.append(exportRow);
  topRow1.appendChild(exportBar);
  topShell.appendChild(exportStatusSlot);

  function buildCurrentListFilterPayload() {
    const paymentSources = Array.isArray(state.paymentSources)
      ? state.paymentSources.map(normalizePaymentSourceCode).filter(Boolean)
      : [];
    const staffIdVal = roleFlags.canFilterSales ? String(state.staffId || '').trim() : '';
    const salesEmailVal = roleFlags.canFilterSales ? String(state.salesEmail || '').trim() : '';
    const commissionStatusVal = roleFlags.canFilterCommission ? String(state.commissionStatus || '').trim() : '';
    const supplierPayStatusVal = roleFlags.canFilterSupplierPay ? String(state.supplierPayStatus || '').trim() : '';
    const checkInFromVal = state.checkInFrom || state.dateFrom || '';
    const checkInToVal = state.checkInTo || state.dateTo || '';
    const orderDateFromVal = state.bookedFrom || '';
    const orderDateToVal = state.bookedTo || '';
    return {
      orderType: state.orderType === 'ALL' ? '' : state.orderType,
      status: state.status || '',
      ...(state.todoFilter ? { todoFilter: state.todoFilter } : {}),
      ...(state.netFilter ? { netFilter: state.netFilter } : {}),
      ...(state.excludeCancelled ? { excludeCancelled: true } : {}),
      q: state.q.trim(),
      orderDateFrom: orderDateFromVal,
      orderDateTo: orderDateToVal,
      bookedFrom: orderDateFromVal,
      bookedTo: orderDateToVal,
      checkInFrom: checkInFromVal,
      checkInTo: checkInToVal,
      checkOutFrom: state.checkOutFrom || '',
      checkOutTo: state.checkOutTo || '',
      dateFrom: checkInFromVal,
      dateTo: checkInToVal,
      staffId: staffIdVal,
      salesEmail: salesEmailVal,
      commissionStatus: commissionStatusVal,
      customerPayStatus: state.customerPayStatus || '',
      supplierPayStatus: supplierPayStatusVal,
      vatFilter: state.vatFilter || '',
      customerSource: state.customerSource || '',
      ...(state.vatFilter === 'not_requested' ? { hasVatRequest: 'no' } : (state.vatFilter === 'requested' ? { hasVatRequest: 'yes' } : {})),
      ...(roleFlags.isTaxAccountant && state.vatStatus ? { vatStatus: state.vatStatus } : {}),
      ...(roleFlags.isTaxAccountant && state.vatTargetType ? { vatTargetType: state.vatTargetType } : {}),
      ...(roleFlags.isTaxAccountant && state.amountMin ? { amountMin: parseVndDots(state.amountMin), amountBasis: state.amountBasis || 'totalReceivable' } : {}),
      ...(roleFlags.isTaxAccountant && state.amountMax ? { amountMax: parseVndDots(state.amountMax), amountBasis: state.amountBasis || 'totalReceivable' } : {}),
      ...(roleFlags.isTaxAccountant && state.serviceType ? { serviceType: state.serviceType } : {}),
      paymentSources,
      collectionMethod: state.collectionMethod || '',
      ...(Array.isArray(state.accountGroups) && state.accountGroups.length > 0 ? { accountGroup: state.accountGroups } : {}),
      branch: roleFlags.canFilterBranch ? state.branch : '',
      ...(() => {
        const isMob = Number(win?.innerWidth || 1366) < 768;
        const ps = pageSizeState.getPageSize();
        if (isMob || ps === 'all') {
          return { limit: 500, offset: 0, page: 1 };
        }
        const pageSizeNum = Math.max(1, Number(ps) || 10);
        const curPage = Math.max(1, Math.floor(Number(state.page) || 1));
        return {
          limit: pageSizeNum,
          pageSize: pageSizeNum,
          page: curPage,
          offset: (curPage - 1) * pageSizeNum
        };
      })()
    };
  }

  function clearAllAdvancedFilters({ closePanel = false } = {}) {
    state.status = '';
    state.todoFilter = '';
    state.netFilter = '';
    state.excludeCancelled = false;
    state.bookedFrom = '';
    state.bookedTo = '';
    state.checkInFrom = '';
    state.checkInTo = '';
    state.checkOutFrom = '';
    state.checkOutTo = '';
    state.dateFrom = '';
    state.dateTo = '';
    state.accountGroups = [];
    state.paymentSources = [];
    state.collectionMethod = '';
    state.paymentChannel = '';
    state.commissionStatus = '';
    state.customerPayStatus = '';
    state.supplierPayStatus = '';
    state.vatFilter = '';
    state.customerSource = '';
    if (quickSourceSelEl) quickSourceSelEl.value = '';
    state.vatStatus = '';
    state.vatTargetType = '';
    state.amountBasis = 'totalReceivable';
    state.amountMin = '';
    state.amountMax = '';
    state.serviceType = '';
    state.staffId = '';
    state.salesEmail = '';
    state.needFixOnly = false;
    if (closePanel) state.filterOpen = false;
    state.page = 1;
    state.scrollTop = 0;
    pageSizeState.resetVisibleLimit();
    syncSharedState(ctx, state);
    renderFilterButtonLabel();
    renderActiveFilterChips();
    renderFilterPanel();
    loadData({ keepScroll: false });
  }

  function renderFilterButtonLabel() {
    const activeCount = countActiveAdvancedFilters(state, roleFlags);
    filterToggleBtn.innerHTML = '';
    filterToggleBtn.classList.toggle('is-open', Boolean(state.filterOpen));
    filterToggleBtn.classList.toggle('has-active', activeCount > 0 || state.filterOpen);
    filterToggleBtn.classList.toggle('has-count', activeCount > 0 && !state.filterOpen);
    filterToggleBtn.setAttribute('aria-expanded', state.filterOpen ? 'true' : 'false');
    filterToggleBtn.setAttribute('data-active-filter-count', String(activeCount));
    if (state.filterOpen) {
      const openText = activeCount > 0 ? `Bộ lọc đang mở \u00b7 ${activeCount}` : 'Bộ lọc đang mở';
      filterToggleBtn.appendChild(el(doc, 'span', 'tt-ol-filter-btn-lbl', openText));
      filterToggleBtn.appendChild(createSvgIcon(doc, 'chevron-up'));
    } else {
      filterToggleBtn.appendChild(createSvgIcon(doc, 'filter'));
      const labelText = activeCount > 0 ? `Bộ lọc \u00b7 ${activeCount}` : 'Bộ lọc';
      filterToggleBtn.appendChild(el(doc, 'span', 'tt-ol-filter-btn-lbl', labelText));
    }
  }

  function formatDateChipRange(prefix, fromIso, toIso) {
    const f = formatViDateFull(fromIso);
    const t = formatViDateFull(toIso);
    if (f && t) return `${prefix}: ${f} \u2192 ${t}`;
    if (f) return `${prefix}: từ ${f}`;
    if (t) return `${prefix}: đến ${t}`;
    return '';
  }

  function resolveStaffFilterOptions() {
    const byKey = new Map();
    const register = (rawId, rawEmail, rawName) => {
      const staffId = String(rawId || '').trim().toUpperCase();
      const email = String(rawEmail || '').trim().toLowerCase();
      const key = staffId || email;
      if (!key) return;
      const cleanName = String(rawName || '').trim();
      const prev = byKey.get(key);
      if (!prev) {
        byKey.set(key, {
          value: staffId || email,
          staffId,
          email,
          name: cleanName || email || staffId
        });
      } else {
        if (!prev.staffId && staffId) prev.staffId = staffId;
        if (!prev.email && email) prev.email = email;
        if ((!prev.name || prev.name === prev.email || prev.name === prev.staffId) && cleanName) {
          prev.name = cleanName;
        }
      }
    };
    const bootStaff = Array.isArray(ctx?.bootstrap?.staffList)
      ? ctx.bootstrap.staffList
      : (Array.isArray(ctx?.bootstrap?.staffDirectory) ? ctx.bootstrap.staffDirectory : []);
    for (const s of bootStaff) {
      if (!s || typeof s !== 'object') continue;
      register(s.staffId || s.id, s.email || s.loginEmail, s.fullName || s.name || s.displayName);
    }
    for (const ord of allOrders) {
      if (ord.salesStaffId || ord.salesEmail) {
        register(ord.salesStaffId, ord.salesEmail, resolveStaffDisplayName(ord));
      }
    }
    if (state.staffId || state.salesEmail) {
      register(state.staffId, state.salesEmail, '');
    }
    return Array.from(byKey.values());
  }

  function renderActiveFilterChips() {
    activeChipsSlot.innerHTML = '';
    const chips = [];

    if (state.bookedFrom || state.bookedTo) {
      chips.push({
        key: 'booked',
        label: formatDateChipRange('Ngày đặt', state.bookedFrom, state.bookedTo),
        clear: () => {
          state.bookedFrom = '';
          state.bookedTo = '';
        }
      });
    }
    const ciFrom = state.checkInFrom || state.dateFrom || '';
    const ciTo = state.checkInTo || state.dateTo || '';
    if (ciFrom || ciTo) {
      chips.push({
        key: 'checkin',
        label: formatDateChipRange('Ngày check-in', ciFrom, ciTo),
        clear: () => {
          state.checkInFrom = '';
          state.checkInTo = '';
          state.dateFrom = '';
          state.dateTo = '';
        }
      });
    }
    if (state.checkOutFrom || state.checkOutTo) {
      chips.push({
        key: 'checkout',
        label: formatDateChipRange('Ngày check-out', state.checkOutFrom, state.checkOutTo),
        clear: () => {
          state.checkOutFrom = '';
          state.checkOutTo = '';
        }
      });
    }
    if (state.status) {
      const opt = STATUS_OPTIONS.find((x) => x.value === state.status);
      chips.push({
        key: 'status',
        label: `Trạng thái đơn: ${opt ? opt.label : state.status}`,
        clear: () => {
          state.status = '';
        }
      });
    }
    if (state.todoFilter) {
      const todoLabel = state.todoFilter === 'has_code_unreturned'
        ? 'Có code chưa trả khách'
        : (state.todoFilter === 'waiting_code'
          ? 'Chờ NCC trả CODE'
          : (state.todoFilter === 'unsent_orders'
            ? 'Chưa gửi NCC'
            : `Việc cần làm: ${state.todoFilter}`));
      chips.push({
        key: 'todoFilter',
        label: todoLabel,
        clear: () => {
          state.todoFilter = '';
        }
      });
    }
    if (state.netFilter) {
      chips.push({
        key: 'netFilter',
        label: state.netFilter === 'missing_net' ? 'Đơn thiếu giá NET' : `Lọc NET: ${state.netFilter}`,
        clear: () => {
          state.netFilter = '';
        }
      });
    }
    if (roleFlags.canFilterBranch && state.branch) {
      chips.push({
        key: 'branch',
        label: `Chi nhánh: ${formatOfficeDisplay(state.branch, state.branch)}`,
        clear: () => {
          state.branch = '';
        }
      });
    }
    if (roleFlags.canFilterSales && (state.staffId || state.salesEmail)) {
      const staffOpts = resolveStaffFilterOptions();
      const matchedStaff = staffOpts.find((s) =>
        (state.staffId && s.staffId === String(state.staffId).toUpperCase())
        || (state.salesEmail && s.email === String(state.salesEmail).toLowerCase())
      );
      const salesDisp = matchedStaff ? matchedStaff.name : (state.staffId || state.salesEmail);
      chips.push({
        key: 'sales',
        label: `Nhân viên phụ trách: ${salesDisp}`,
        clear: () => {
          state.staffId = '';
          state.salesEmail = '';
        }
      });
    }
    if (roleFlags.canFilterCommission && state.commissionStatus) {
      const opt = FILTER_V2_COMMISSION_STATUS_OPTIONS.find((x) => x.value === state.commissionStatus);
      chips.push({
        key: 'commissionStatus',
        label: `Duyệt hoa hồng: ${opt ? opt.label : state.commissionStatus}`,
        clear: () => {
          state.commissionStatus = '';
        }
      });
    }
    if (state.customerPayStatus) {
      const opt = FILTER_V2_CUSTOMER_PAY_OPTIONS.find((x) => x.value === state.customerPayStatus);
      chips.push({
        key: 'customerPayStatus',
        label: `Thu khách: ${opt ? opt.label : state.customerPayStatus}`,
        clear: () => {
          state.customerPayStatus = '';
        }
      });
    }
    if (roleFlags.canFilterSupplierPay && state.supplierPayStatus) {
      const opt = FILTER_V2_SUPPLIER_PAY_OPTIONS.find((x) => x.value === state.supplierPayStatus);
      chips.push({
        key: 'supplierPayStatus',
        label: `Chi NCC: ${opt ? opt.label : state.supplierPayStatus}`,
        clear: () => {
          state.supplierPayStatus = '';
        }
      });
    }
    if (state.vatFilter) {
      const opt = FILTER_V2_VAT_OPTIONS.find((x) => x.value === state.vatFilter);
      chips.push({
        key: 'vatFilter',
        label: `VAT: ${opt ? opt.label : state.vatFilter}`,
        clear: () => {
          state.vatFilter = '';
        }
      });
    }
    if (state.customerSource) {
      const srcLabel = ORDER_CUSTOMER_SOURCE_LABELS_T35[state.customerSource] || state.customerSource;
      chips.push({
        key: 'customerSource',
        label: `Nguồn khách: ${srcLabel}`,
        clear: () => {
          state.customerSource = '';
          if (quickSourceSelEl) quickSourceSelEl.value = '';
        }
      });
    }
    if (roleFlags.isTaxAccountant && state.vatStatus) {
      const opt = FILTER_TAX_VAT_STATUS_OPTIONS.find((x) => x.value === state.vatStatus);
      chips.push({
        key: 'vatStatus',
        label: `Trạng thái VAT: ${opt ? opt.label : state.vatStatus}`,
        clear: () => {
          state.vatStatus = '';
        }
      });
    }
    if (roleFlags.isTaxAccountant && state.vatTargetType) {
      const opt = FILTER_TAX_TARGET_OPTIONS.find((x) => x.value === state.vatTargetType);
      chips.push({
        key: 'vatTargetType',
        label: `Đối tượng xuất: ${opt ? opt.label : state.vatTargetType}`,
        clear: () => {
          state.vatTargetType = '';
        }
      });
    }
    if (roleFlags.isTaxAccountant && (state.amountMin || state.amountMax)) {
      const basisLbl = state.amountBasis === 'requestedInvoiceAmount' ? 'Tiền VAT' : 'Tổng thu';
      chips.push({
        key: 'amountRange',
        label: `${basisLbl}: ${state.amountMin || '0'} \u2192 ${state.amountMax || '\u221e'}`,
        clear: () => {
          state.amountMin = '';
          state.amountMax = '';
        }
      });
    }
    if (roleFlags.isTaxAccountant && state.serviceType) {
      const opt = FILTER_TAX_SERVICE_TYPE_OPTIONS.find((x) => x.value === state.serviceType);
      chips.push({
        key: 'serviceType',
        label: `Loại DV: ${opt ? opt.label : state.serviceType}`,
        clear: () => {
          state.serviceType = '';
        }
      });
    }
    if (Array.isArray(state.paymentSources) && state.paymentSources.length > 0) {
      const srcNames = state.paymentSources
        .map((v) => FILTER_V2_PAYMENT_SOURCE_OPTIONS.find((x) => x.value === v)?.label || v)
        .filter(Boolean);
      chips.push({
        key: 'paymentSources',
        label: `Nguồn tiền: ${srcNames.join(', ')}`,
        clear: () => {
          state.paymentSources = [];
        }
      });
    } else if (Array.isArray(state.accountGroups) && state.accountGroups.length > 0) {
      const accNames = state.accountGroups
        .map((v) => ACCOUNT_GROUP_OPTIONS.find((x) => x.value === v)?.label || v)
        .filter(Boolean);
      chips.push({
        key: 'accounts',
        label: `Nguồn tiền: ${accNames.join(', ')}`,
        clear: () => {
          state.accountGroups = [];
        }
      });
    }
    if (state.collectionMethod) {
      const opt = FILTER_V2_COLLECTION_METHOD_OPTIONS.find((x) => x.value === state.collectionMethod);
      chips.push({
        key: 'collectionMethod',
        label: `Hình thức thu: ${opt ? opt.label : state.collectionMethod}`,
        clear: () => {
          state.collectionMethod = '';
          state.paymentChannel = '';
        }
      });
    } else if (state.paymentChannel) {
      const pmLabels = {
        has_qr: 'Có QR Tingee',
        qr_tingee: 'Chỉ QR Tingee',
        mixed_qr_and_transfer: 'QR + CK thường',
        bank_transfer: 'Chuyển khoản thường'
      };
      chips.push({
        key: 'paymentChannel',
        label: `Hình thức thu: ${pmLabels[state.paymentChannel] || state.paymentChannel}`,
        clear: () => {
          state.paymentChannel = '';
        }
      });
    }
    if (state.needFixOnly === true) {
      chips.push({
        key: 'needFix',
        label: 'Cần sửa / Chờ kiểm lại',
        clear: () => {
          state.needFixOnly = false;
        }
      });
    }

    if (chips.length === 0) return;

    const strip = el(doc, 'div', 'tt-ol-active-chips');
    strip.setAttribute('data-active-filter-chips', '1');
    for (const item of chips) {
      const chip = el(doc, 'span', 'tt-ol-active-chip');
      chip.setAttribute('data-chip-key', item.key);
      chip.appendChild(el(doc, 'span', 'tt-ol-active-chip-text', item.label));
      const rmBtn = el(doc, 'button', 'tt-ol-active-chip-rm', '\u00d7');
      rmBtn.type = 'button';
      rmBtn.setAttribute('aria-label', `Bỏ điều kiện ${item.label}`);
      rmBtn.addEventListener('click', () => {
        item.clear();
        state.page = 1;
        state.scrollTop = 0;
        pageSizeState.resetVisibleLimit();
        syncSharedState(ctx, state);
        renderFilterButtonLabel();
        renderActiveFilterChips();
        if (state.filterOpen) renderFilterPanel();
        loadData({ keepScroll: false });
      });
      chip.appendChild(rmBtn);
      strip.appendChild(chip);
    }

    const clearAllLink = el(doc, 'button', 'tt-ol-clear-all-link', 'Xóa lọc');
    clearAllLink.type = 'button';
    clearAllLink.setAttribute('data-action', 'clear-all-filters');
    clearAllLink.addEventListener('click', () => clearAllAdvancedFilters({ closePanel: false }));
    strip.appendChild(clearAllLink);
    activeChipsSlot.appendChild(strip);
  }

  filterToggleBtn.addEventListener('click', () => {
    state.filterOpen = !state.filterOpen;
    syncSharedState(ctx, state);
    renderFilterButtonLabel();
    renderFilterPanel();
  });

  function renderFilterPanel() {
    destroyFilterPickers();
    closePaymentSourcesPopover();
    filterPanelSlot.innerHTML = '';
    if (!state.filterOpen) return;

    const isDesktopViewportNow = Number(win?.innerWidth || 1366) >= 1024;
    const panel = el(doc, 'div', 'tt-ol-filter-panel is-v2 is-compact-2row');
    panel.setAttribute('data-filter-panel', '1');
    panel.setAttribute('data-filter-version', 'v2');
    panel.setAttribute('data-filter-layout', 'compact-2row');
    panel.setAttribute('data-filter-viewport', isDesktopViewportNow ? 'desktop' : 'mobile');

    const closeFilterPanelWithoutApply = () => {
      state.filterOpen = false;
      syncSharedState(ctx, state);
      renderFilterButtonLabel();
      renderFilterPanel();
    };

    // Mobile-only Header: "Bộ lọc" + close × (hidden on Desktop >= 1024px because toolbar has "Bộ lọc đang mở ^")
    const panelHead = el(doc, 'div', 'tt-ol-filter-panel-head');
    panelHead.appendChild(el(doc, 'h2', 'tt-ol-filter-panel-title', 'Bộ lọc'));
    const closePanelBtn = el(doc, 'button', 'tt-ol-filter-close-btn', '\u00d7');
    closePanelBtn.type = 'button';
    closePanelBtn.setAttribute('data-action', 'close-order-filter');
    closePanelBtn.setAttribute('aria-label', 'Đóng bộ lọc');
    closePanelBtn.addEventListener('click', closeFilterPanelWithoutApply);
    panelHead.appendChild(closePanelBtn);
    panel.appendChild(panelHead);

    // v6.11.68 Addendum 11:28 (03-Loc-gon-tat-ca-truong.png): MAX 2 TIDY ROWS, ZERO "Nâng cao", ALL fields visible immediately
    // Row 1 (6 compact fields): Ngày đặt | Ngày check-in | Ngày check-out | Trạng thái đơn | Nhân viên phụ trách | VAT
    // Row 2 (5 compact fields + 2 buttons): Duyệt hoa hồng | Thu khách | Chi NCC | Nguồn tiền | Hình thức thu | Xóa lọc | Áp dụng
    const grid = el(doc, 'div', 'tt-ol-filter-grid tt-ol-filter-grid-v2');
    grid.setAttribute('data-filter-grid-v2', '1');

    const row1 = el(doc, 'div', 'tt-ol-filter-row tt-ol-filter-row-1');
    row1.setAttribute('data-filter-row', '1');

    // Row 1.1: Ngày đặt
    const fBooked = el(doc, 'div', 'tt-ol-field tt-ol-date-group');
    fBooked.setAttribute('data-filter-field', 'orderDate');
    const bookedIcon = el(doc, 'span', 'tt-ol-date-icon');
    bookedIcon.appendChild(createSvgIcon(doc, 'calendar'));
    fBooked.appendChild(bookedIcon);
    fBooked.appendChild(el(doc, 'span', 'tt-ol-label', 'Ngày đặt'));
    const bookedDrpHost = el(doc, 'div', 'tt-ol-drp-host');
    bookedDrpHost.setAttribute('data-filter-drp', 'bookingDate');
    const bookedPicker = mountDateRangePicker(bookedDrpHost, {
      doc,
      allowSameDay: true,
      placeholder: 'Khoảng ngày',
      fromDate: state.bookedFrom || '',
      toDate: state.bookedTo || '',
      fromInputAttrs: {
        'data-filter': 'bookedFrom',
        'aria-label': 'Ngày đặt từ ngày'
      },
      toInputAttrs: {
        'data-filter': 'bookedTo',
        'aria-label': 'Ngày đặt đến ngày'
      }
    });
    activeFilterPickers.push(bookedPicker);
    fBooked.appendChild(bookedDrpHost);
    row1.appendChild(fBooked);

    // Row 1.2: Ngày check-in
    const fStay = el(doc, 'div', 'tt-ol-field tt-ol-date-group');
    fStay.setAttribute('data-filter-field', 'checkIn');
    const stayIcon = el(doc, 'span', 'tt-ol-date-icon');
    stayIcon.appendChild(createSvgIcon(doc, 'calendar'));
    fStay.appendChild(stayIcon);
    fStay.appendChild(el(doc, 'span', 'tt-ol-label', 'Ngày check-in'));
    const stayDrpHost = el(doc, 'div', 'tt-ol-drp-host');
    stayDrpHost.setAttribute('data-filter-drp', 'checkInDate');
    const stayPicker = mountDateRangePicker(stayDrpHost, {
      doc,
      allowSameDay: true,
      placeholder: 'Khoảng ngày',
      fromDate: state.checkInFrom || state.dateFrom || '',
      toDate: state.checkInTo || state.dateTo || '',
      fromInputAttrs: {
        'data-filter': 'checkInFrom',
        'aria-label': 'Ngày check-in từ ngày'
      },
      toInputAttrs: {
        'data-filter': 'checkInTo',
        'aria-label': 'Ngày check-in đến ngày'
      }
    });
    activeFilterPickers.push(stayPicker);
    fStay.appendChild(stayDrpHost);
    row1.appendChild(fStay);

    // Row 1.3: Ngày check-out
    const fCheckOut = el(doc, 'div', 'tt-ol-field tt-ol-date-group');
    fCheckOut.setAttribute('data-filter-field', 'checkOut');
    const coIcon = el(doc, 'span', 'tt-ol-date-icon');
    coIcon.appendChild(createSvgIcon(doc, 'calendar'));
    fCheckOut.appendChild(coIcon);
    fCheckOut.appendChild(el(doc, 'span', 'tt-ol-label', 'Ngày check-out'));
    const checkOutDrpHost = el(doc, 'div', 'tt-ol-drp-host');
    checkOutDrpHost.setAttribute('data-filter-drp', 'checkOutDate');
    const checkOutPicker = mountDateRangePicker(checkOutDrpHost, {
      doc,
      allowSameDay: true,
      placeholder: 'Khoảng ngày',
      fromDate: state.checkOutFrom || '',
      toDate: state.checkOutTo || '',
      fromInputAttrs: {
        'data-filter': 'checkOutFrom',
        'aria-label': 'Ngày check-out từ ngày'
      },
      toInputAttrs: {
        'data-filter': 'checkOutTo',
        'aria-label': 'Ngày check-out đến ngày'
      }
    });
    activeFilterPickers.push(checkOutPicker);
    fCheckOut.appendChild(checkOutDrpHost);
    row1.appendChild(fCheckOut);

    // Row 1.4: Trạng thái đơn
    const fStatus = el(doc, 'label', 'tt-ol-field');
    fStatus.setAttribute('data-filter-field', 'status');
    fStatus.appendChild(el(doc, 'span', 'tt-ol-label', 'Trạng thái đơn'));
    const statusSel = doc.createElement('select');
    statusSel.className = 'tt-ol-select';
    statusSel.setAttribute('data-filter', 'status');
    for (const opt of STATUS_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (state.status === opt.value) o.selected = true;
      statusSel.appendChild(o);
    }
    fStatus.appendChild(statusSel);
    row1.appendChild(fStatus);

    // Row 1.5: Nhân viên phụ trách (RBAC: hidden for Sales)
    let fStaff = null;
    let staffSel = null;
    const staffOptLookup = new Map();
    if (roleFlags.canFilterSales) {
      fStaff = el(doc, 'label', 'tt-ol-field');
      fStaff.setAttribute('data-filter-field', 'staffId');
      fStaff.appendChild(el(doc, 'span', 'tt-ol-label', 'Nhân viên phụ trách'));
      staffSel = doc.createElement('select');
      staffSel.className = 'tt-ol-select';
      staffSel.setAttribute('data-filter', 'staffId');
      const allOpt = doc.createElement('option');
      allOpt.value = '';
      allOpt.textContent = isDesktopViewportNow ? 'Tất cả nhân viên' : 'Tất cả';
      staffSel.appendChild(allOpt);

      const staffOpts = resolveStaffFilterOptions();
      const selectedStaffVal = String(state.staffId || state.salesEmail || '').trim();
      for (const sOpt of staffOpts) {
        staffOptLookup.set(sOpt.value, sOpt);
        const o = doc.createElement('option');
        o.value = sOpt.value;
        o.textContent = sOpt.name;
        if (
          selectedStaffVal
          && (
            selectedStaffVal.toUpperCase() === sOpt.staffId
            || selectedStaffVal.toLowerCase() === sOpt.email
            || selectedStaffVal === sOpt.value
          )
        ) {
          o.selected = true;
        }
        staffSel.appendChild(o);
      }
      fStaff.appendChild(staffSel);
    }

    // Row 1.6: VAT
    const fVat = el(doc, 'label', 'tt-ol-field');
    fVat.setAttribute('data-filter-field', 'vatFilter');
    fVat.appendChild(el(doc, 'span', 'tt-ol-label', 'VAT'));
    const vatSel = doc.createElement('select');
    vatSel.className = 'tt-ol-select';
    vatSel.setAttribute('data-filter', 'vatFilter');
    for (const opt of FILTER_V2_VAT_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (state.vatFilter === opt.value) o.selected = true;
      vatSel.appendChild(o);
    }
    fVat.appendChild(vatSel);

    const row2 = el(doc, 'div', 'tt-ol-filter-row tt-ol-filter-row-2');
    row2.setAttribute('data-filter-row', '2');

    // Row 2.1: Duyệt hoa hồng (RBAC: hidden for KT thuế & KTTT)
    let fComm = null;
    let commSel = null;
    if (roleFlags.canFilterCommission) {
      fComm = el(doc, 'label', 'tt-ol-field');
      fComm.setAttribute('data-filter-field', 'commissionStatus');
      fComm.appendChild(el(doc, 'span', 'tt-ol-label', 'Duyệt hoa hồng'));
      commSel = doc.createElement('select');
      commSel.className = 'tt-ol-select';
      commSel.setAttribute('data-filter', 'commissionStatus');
      for (const opt of FILTER_V2_COMMISSION_STATUS_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (state.commissionStatus === opt.value) o.selected = true;
        commSel.appendChild(o);
      }
      fComm.appendChild(commSel);
    }

    // Row 2.2: Thu khách
    const fCustPay = el(doc, 'label', 'tt-ol-field');
    fCustPay.setAttribute('data-filter-field', 'customerPayStatus');
    fCustPay.appendChild(el(doc, 'span', 'tt-ol-label', 'Thu khách'));
    const custPaySel = doc.createElement('select');
    custPaySel.className = 'tt-ol-select';
    custPaySel.setAttribute('data-filter', 'customerPayStatus');
    for (const opt of FILTER_V2_CUSTOMER_PAY_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (state.customerPayStatus === opt.value) o.selected = true;
      custPaySel.appendChild(o);
    }
    fCustPay.appendChild(custPaySel);

    // Row 2.3: Chi NCC (RBAC: hidden for Sales & KT thuế)
    let fSupPay = null;
    let supPaySel = null;
    if (roleFlags.canFilterSupplierPay) {
      fSupPay = el(doc, 'label', 'tt-ol-field');
      fSupPay.setAttribute('data-filter-field', 'supplierPayStatus');
      fSupPay.appendChild(el(doc, 'span', 'tt-ol-label', 'Chi NCC'));
      supPaySel = doc.createElement('select');
      supPaySel.className = 'tt-ol-select';
      supPaySel.setAttribute('data-filter', 'supplierPayStatus');
      for (const opt of FILTER_V2_SUPPLIER_PAY_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if (state.supplierPayStatus === opt.value) o.selected = true;
        supPaySel.appendChild(o);
      }
      fSupPay.appendChild(supPaySel);
    }

    // Row 2.4: Nguồn tiền (Compact multi-select dropdown popover on Desktop; 2x2 checkboxes on Mobile)
    const fSources = el(doc, 'div', 'tt-ol-field tt-ol-field-sources');
    fSources.setAttribute('data-filter-field', 'paymentSources');
    fSources.appendChild(el(doc, 'span', 'tt-ol-label', 'Nguồn tiền'));
    const draftSourceSet = new Set(Array.isArray(state.paymentSources) ? state.paymentSources : []);

    const formatPaySourcesLabel = () => {
      const picked = Array.from(draftSourceSet);
      if (picked.length === 0) return 'Tất cả tài khoản';
      if (picked.length === 1) {
        const found = FILTER_V2_PAYMENT_SOURCE_OPTIONS.find((o) => o.value === picked[0]);
        return found ? found.label : picked[0];
      }
      return `${picked.length} tài khoản`;
    };

    const paySrcTrigger = el(doc, 'button', 'tt-ol-pay-src-trigger');
    paySrcTrigger.type = 'button';
    paySrcTrigger.setAttribute('data-action', 'toggle-payment-sources-menu');
    paySrcTrigger.setAttribute('aria-haspopup', 'true');
    paySrcTrigger.setAttribute('aria-expanded', 'false');
    const paySrcTriggerText = el(doc, 'span', 'tt-ol-pay-src-trigger-text', formatPaySourcesLabel());
    paySrcTrigger.append(paySrcTriggerText, createSvgIcon(doc, 'chevron-down'));
    fSources.appendChild(paySrcTrigger);

    const srcChecks = el(doc, 'div', 'tt-ol-source-checks');
    srcChecks.setAttribute('data-payment-sources-group', '1');
    if (isDesktopViewportNow) {
      srcChecks.hidden = true;
    }
    for (const opt of FILTER_V2_PAYMENT_SOURCE_OPTIONS) {
      const item = el(doc, 'label', `tt-ol-source-check${draftSourceSet.has(opt.value) ? ' is-selected' : ''}`);
      const cb = doc.createElement('input');
      cb.type = 'checkbox';
      cb.value = opt.value;
      cb.checked = draftSourceSet.has(opt.value);
      cb.setAttribute('data-filter-payment-source', opt.value);
      cb.addEventListener('change', () => {
        if (cb.checked) draftSourceSet.add(opt.value);
        else draftSourceSet.delete(opt.value);
        item.classList.toggle('is-selected', cb.checked);
        paySrcTriggerText.textContent = formatPaySourcesLabel();
      });
      item.append(cb, el(doc, 'span', '', opt.label));
      srcChecks.appendChild(item);
    }
    paySrcTrigger.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const willOpen = srcChecks.hidden;
      if (willOpen) {
        srcChecks.hidden = false;
        paySrcTrigger.setAttribute('aria-expanded', 'true');
        openPaymentSourcesPopEl = srcChecks;
        openPaymentSourcesTriggerEl = paySrcTrigger;
      } else {
        closePaymentSourcesPopover();
      }
    });
    fSources.appendChild(srcChecks);

    // Row 2.5: Hình thức thu
    const fColl = el(doc, 'label', 'tt-ol-field tt-ol-field-collection');
    fColl.setAttribute('data-filter-field', 'collectionMethod');
    fColl.appendChild(el(doc, 'span', 'tt-ol-label', 'Hình thức thu'));
    const collSel = doc.createElement('select');
    collSel.className = 'tt-ol-select';
    collSel.setAttribute('data-filter', 'collectionMethod');
    for (const opt of FILTER_V2_COLLECTION_METHOD_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if ((state.collectionMethod || '') === opt.value) o.selected = true;
      collSel.appendChild(o);
    }
    fColl.appendChild(collSel);

    // Mobile-only Nguồn khách green dropdown INSIDE filter sheet (matching 05-Bo-loc-mobile-2-cot.png; Desktop >= 1024px keeps it outside)
    let mobCustomerSourceSel = null;
    let fMobCustomerSource = null;
    if (!isDesktopViewportNow) {
      fMobCustomerSource = el(doc, 'label', 'tt-ol-field tt-ol-field-customer-source-mobile');
      fMobCustomerSource.setAttribute('data-filter-field', 'customerSource');
      fMobCustomerSource.setAttribute('data-mobile-customer-source-filter', '1');
      fMobCustomerSource.appendChild(el(doc, 'span', 'tt-ol-label', 'Nguồn khách'));
      mobCustomerSourceSel = doc.createElement('select');
      mobCustomerSourceSel.className = 'tt-ol-select tt-ol-mob-source-select';
      mobCustomerSourceSel.setAttribute('data-filter', 'customerSource');
      mobCustomerSourceSel.setAttribute('data-mobile-customer-source-select', '1');
      for (const opt of ORDER_CUSTOMER_SOURCE_FILTER_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if ((state.customerSource || '') === opt.value) o.selected = true;
        mobCustomerSourceSel.appendChild(o);
      }
      fMobCustomerSource.appendChild(mobCustomerSourceSel);
    }

    // Row 2.6 & 2.7: Xóa lọc + Áp dụng (burgundy primary button; Hủy shown on Mobile only)
    const actions = el(doc, 'div', 'tt-ol-filter-actions');
    const resetBtn = el(doc, 'button', 'tt-ol-filter-clear-btn', 'Xóa lọc');
    resetBtn.type = 'button';
    resetBtn.setAttribute('data-action', 'clear-filter-panel');
    resetBtn.addEventListener('click', () => clearAllAdvancedFilters({ closePanel: false }));

    const rightBtns = el(doc, 'div', 'tt-ol-filter-actions-right');
    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm tt-ol-filter-cancel-btn', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.setAttribute('data-action', 'cancel-order-filter');
    cancelBtn.addEventListener('click', closeFilterPanelWithoutApply);

    const applyBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm tt-ol-filter-apply-btn', 'Áp dụng');
    applyBtn.type = 'button';
    applyBtn.setAttribute('data-action', 'apply-order-filter');

    rightBtns.append(cancelBtn, applyBtn);
    actions.append(resetBtn, rightBtns);

    if (isDesktopViewportNow) {
      if (fStaff) row1.appendChild(fStaff);
      row1.appendChild(fVat);
      grid.appendChild(row1);

      if (fComm) row2.appendChild(fComm);
      row2.appendChild(fCustPay);
      if (fSupPay) row2.appendChild(fSupPay);
      row2.appendChild(fSources);
      row2.appendChild(fColl);
      row2.appendChild(actions);
      grid.appendChild(row2);
    } else {
      // Mobile 2-column balanced grid (05-Bo-loc-mobile-2-cot.png):
      // Ngày đặt | Ngày check-in / Ngày check-out | Trạng thái đơn / NVPT | Duyệt hoa hồng / Thu khách | Chi NCC / VAT | Hình thức thu
      if (fStaff) row1.appendChild(fStaff);
      if (fComm) row1.appendChild(fComm);
      row1.appendChild(fCustPay);
      if (fSupPay) row1.appendChild(fSupPay);
      row1.appendChild(fVat);
      row1.appendChild(fColl);
      grid.appendChild(row1);

      // Full-width Nguồn tiền (2x2 checkboxes) + full-width Nguồn khách green dropdown
      row2.appendChild(fSources);
      if (fMobCustomerSource) row2.appendChild(fMobCustomerSource);
      grid.appendChild(row2);

      // Full-width bottom footer (Xóa lọc | Hủy | Áp dụng) fitting 100% inside 390px
      grid.appendChild(actions);
    }
    panel.appendChild(grid);

    // Additional Tax Accountant filter block (compact row when roleFlags.isTaxAccountant)
    let taxVatStatusSel = null;
    let taxTargetSel = null;
    let taxAmountBasisSel = null;
    let taxAmountMinInp = null;
    let taxAmountMaxInp = null;
    let taxBranchSel = null;
    let taxServiceTypeSel = null;
    if (roleFlags.isTaxAccountant) {
      const taxExtraGrid = el(doc, 'div', 'tt-ol-filter-row tt-ol-tax-extra-row');
      taxExtraGrid.setAttribute('data-tax-extra-filters', '1');
      taxExtraGrid.style.marginTop = '8px';
      taxExtraGrid.style.paddingTop = '8px';
      taxExtraGrid.style.borderTop = '1px solid #EEF2F0';

      const fTaxVatSt = el(doc, 'label', 'tt-ol-field');
      fTaxVatSt.setAttribute('data-tax-filter-field', 'vatStatus');
      fTaxVatSt.appendChild(el(doc, 'span', 'tt-ol-label', 'Trạng thái VAT'));
      taxVatStatusSel = doc.createElement('select');
      taxVatStatusSel.className = 'tt-ol-select';
      taxVatStatusSel.setAttribute('data-filter', 'vatStatus');
      for (const opt of FILTER_TAX_VAT_STATUS_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if ((state.vatStatus || '') === opt.value) o.selected = true;
        taxVatStatusSel.appendChild(o);
      }
      fTaxVatSt.appendChild(taxVatStatusSel);
      taxExtraGrid.appendChild(fTaxVatSt);

      const fTaxTarget = el(doc, 'label', 'tt-ol-field');
      fTaxTarget.setAttribute('data-tax-filter-field', 'vatTargetType');
      fTaxTarget.appendChild(el(doc, 'span', 'tt-ol-label', 'Đối tượng xuất'));
      taxTargetSel = doc.createElement('select');
      taxTargetSel.className = 'tt-ol-select';
      taxTargetSel.setAttribute('data-filter', 'vatTargetType');
      for (const opt of FILTER_TAX_TARGET_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if ((state.vatTargetType || '') === opt.value) o.selected = true;
        taxTargetSel.appendChild(o);
      }
      fTaxTarget.appendChild(taxTargetSel);
      taxExtraGrid.appendChild(fTaxTarget);

      const fTaxSvc = el(doc, 'label', 'tt-ol-field');
      fTaxSvc.setAttribute('data-tax-filter-field', 'serviceType');
      fTaxSvc.appendChild(el(doc, 'span', 'tt-ol-label', 'Loại dịch vụ'));
      taxServiceTypeSel = doc.createElement('select');
      taxServiceTypeSel.className = 'tt-ol-select';
      taxServiceTypeSel.setAttribute('data-filter', 'serviceType');
      for (const opt of FILTER_TAX_SERVICE_TYPE_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if ((state.serviceType || '') === opt.value) o.selected = true;
        taxServiceTypeSel.appendChild(o);
      }
      fTaxSvc.appendChild(taxServiceTypeSel);
      taxExtraGrid.appendChild(fTaxSvc);

      const fTaxBranch = el(doc, 'label', 'tt-ol-field');
      fTaxBranch.setAttribute('data-tax-filter-field', 'branch');
      fTaxBranch.appendChild(el(doc, 'span', 'tt-ol-label', 'Văn phòng'));
      taxBranchSel = doc.createElement('select');
      taxBranchSel.className = 'tt-ol-select';
      taxBranchSel.setAttribute('data-filter', 'taxBranch');
      for (const opt of FILTER_TAX_BRANCH_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if ((state.branch || '') === opt.value) o.selected = true;
        taxBranchSel.appendChild(o);
      }
      fTaxBranch.appendChild(taxBranchSel);
      taxExtraGrid.appendChild(fTaxBranch);

      const fTaxAmt = el(doc, 'div', 'tt-ol-field tt-ol-field-sources');
      fTaxAmt.setAttribute('data-tax-filter-field', 'amountRange');
      fTaxAmt.appendChild(el(doc, 'span', 'tt-ol-label', 'Số tiền từ – đến'));
      const amtRow = el(doc, 'div', '');
      amtRow.style.display = 'grid';
      amtRow.style.gridTemplateColumns = 'minmax(0, 1.1fr) minmax(0, 1fr) minmax(0, 1fr)';
      amtRow.style.gap = '6px';

      taxAmountBasisSel = doc.createElement('select');
      taxAmountBasisSel.className = 'tt-ol-select';
      taxAmountBasisSel.setAttribute('data-filter', 'amountBasis');
      for (const opt of FILTER_TAX_AMOUNT_BASIS_OPTIONS) {
        const o = doc.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        if ((state.amountBasis || 'totalReceivable') === opt.value) o.selected = true;
        taxAmountBasisSel.appendChild(o);
      }
      taxAmountMinInp = doc.createElement('input');
      taxAmountMinInp.type = 'text';
      taxAmountMinInp.inputMode = 'numeric';
      taxAmountMinInp.className = 'tt-ol-input';
      taxAmountMinInp.placeholder = 'Từ (VND)';
      taxAmountMinInp.setAttribute('data-filter', 'amountMin');
      taxAmountMinInp.value = String(state.amountMin || '');

      taxAmountMaxInp = doc.createElement('input');
      taxAmountMaxInp.type = 'text';
      taxAmountMaxInp.inputMode = 'numeric';
      taxAmountMaxInp.className = 'tt-ol-input';
      taxAmountMaxInp.placeholder = 'Đến (VND)';
      taxAmountMaxInp.setAttribute('data-filter', 'amountMax');
      taxAmountMaxInp.value = String(state.amountMax || '');

      amtRow.append(taxAmountBasisSel, taxAmountMinInp, taxAmountMaxInp);
      fTaxAmt.appendChild(amtRow);
      taxExtraGrid.appendChild(fTaxAmt);

      panel.appendChild(taxExtraGrid);
    }

    applyBtn.addEventListener('click', () => {
      closePaymentSourcesPopover();
      const bkRange = bookedPicker.getRange();
      const ciRange = stayPicker.getRange();
      const coRange = checkOutPicker.getRange();
      state.status = statusSel.value;
      state.bookedFrom = bkRange?.fromDate || '';
      state.bookedTo = bkRange?.toDate || '';
      state.checkInFrom = ciRange?.fromDate || '';
      state.checkInTo = ciRange?.toDate || '';
      state.checkOutFrom = coRange?.fromDate || '';
      state.checkOutTo = coRange?.toDate || '';
      state.dateFrom = state.checkInFrom;
      state.dateTo = state.checkInTo;
      if (staffSel) {
        const picked = staffOptLookup.get(staffSel.value);
        state.staffId = picked ? (picked.staffId || staffSel.value) : staffSel.value;
        state.salesEmail = picked ? (picked.email || '') : (staffSel.value.includes('@') ? staffSel.value : '');
      }
      if (commSel) state.commissionStatus = commSel.value || '';
      state.customerPayStatus = custPaySel.value || '';
      if (supPaySel) state.supplierPayStatus = supPaySel.value || '';
      state.vatFilter = vatSel.value || '';
      if (mobCustomerSourceSel) {
        state.customerSource = getStrictOrderCustomerSourceKey(mobCustomerSourceSel.value || '');
        if (quickSourceSelEl) quickSourceSelEl.value = state.customerSource;
      } else if (quickSourceSelEl) {
        state.customerSource = getStrictOrderCustomerSourceKey(quickSourceSelEl.value || '');
      }
      if (taxVatStatusSel) state.vatStatus = taxVatStatusSel.value || '';
      if (taxTargetSel) state.vatTargetType = taxTargetSel.value || '';
      if (taxAmountBasisSel) state.amountBasis = taxAmountBasisSel.value || 'totalReceivable';
      if (taxAmountMinInp) state.amountMin = taxAmountMinInp.value.trim();
      if (taxAmountMaxInp) state.amountMax = taxAmountMaxInp.value.trim();
      if (taxBranchSel && roleFlags.canFilterBranch) state.branch = taxBranchSel.value || '';
      if (taxServiceTypeSel) state.serviceType = taxServiceTypeSel.value || '';
      state.paymentSources = Array.from(draftSourceSet);
      state.collectionMethod = collSel.value || '';
      state.paymentChannel = '';
      state.filterOpen = false;
      state.page = 1;
      state.scrollTop = 0;
      pageSizeState.resetVisibleLimit();
      syncSharedState(ctx, state);
      renderFilterButtonLabel();
      renderActiveFilterChips();
      renderFilterPanel();
      loadData({ keepScroll: false });
    });

    filterPanelSlot.appendChild(panel);
  }

  // Meta row: Branch + Page-size selector (Desktop Top Row 2 inline; Mobile Row 5 via flex order)
  const metaRow = el(doc, 'div', 'tt-ol-meta-row');
  topRow2.appendChild(metaRow);

  // Content container (Mobile 3-role Cards + Desktop 3-role 1-row Table + Load More)
  const resultsSlot = el(doc, 'div', 'tt-ol-results-slot');
  surface.appendChild(resultsSlot);

  // v6.11.65 (Item #9 — D01/D02): Floating bottom Filter Summary & Desktop Pagination Bar
  const summaryBarSlot = el(doc, 'div', 'tt-ol-summary-bar-slot');
  surface.appendChild(summaryBarSlot);

  // Footer instructions matching IMG_13 & IMG_15
  const footMobile = el(doc, 'p', 'tt-ol-foot-note tt-ol-foot-note-mobile', 'Bấm mã đơn để mở Chi tiết đơn. Số phòng chỉ xem trong Chi tiết đơn.');
  surface.appendChild(footMobile);
  const footDesktop = el(
    doc,
    'p',
    'tt-ol-foot-note tt-ol-foot-note-desktop',
    'Đơn vị: VND. Bấm mã đơn để mở chi tiết.'
  );
  surface.appendChild(footDesktop);

  function renderUncBanner() {
    uncSlot.innerHTML = '';
    if (uncDismissed || !Array.isArray(uncAlerts) || uncAlerts.length === 0) return;

    const hasUrgent = uncAlerts.some((a) => a.tier === '2h_urgent');
    const banner = el(doc, 'div', `tt-ol-unc-banner${hasUrgent ? ' is-urgent' : ''}`);
    banner.setAttribute('role', 'status');

    const headRow = el(doc, 'div', 'tt-ol-unc-head');
    const title = el(doc, 'div', 'tt-ol-unc-title');
    title.appendChild(createSvgIcon(doc, 'alert'));
    const urgentCount = uncAlerts.filter((a) => a.tier === '2h_urgent').length;
    const summaryText = urgentCount > 0
      ? `Nhắc thiếu UNC: ${uncAlerts.length} đơn cần bổ sung (${urgentCount} đơn sát hạn dưới 2 giờ)`
      : `Nhắc thiếu UNC trước hạn 24 giờ: ${uncAlerts.length} đơn chưa có chứng từ`;
    title.appendChild(doc.createTextNode(summaryText));
    headRow.appendChild(title);

    const hideBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Ẩn nhắc');
    hideBtn.type = 'button';
    hideBtn.addEventListener('click', () => {
      uncDismissed = true;
      renderUncBanner();
    });
    headRow.appendChild(hideBtn);
    banner.appendChild(headRow);

    const list = el(doc, 'div', 'tt-ol-unc-list');
    const visibleAlerts = uncAlerts.slice(0, 6);
    for (const al of visibleAlerts) {
      const chip = el(doc, 'button', 'tt-ol-unc-chip');
      chip.type = 'button';
      chip.appendChild(el(doc, 'span', 'tt-ol-unc-chip-code', String(al.orderCode || '')));
      if (al.supplierName) {
        chip.appendChild(el(doc, 'span', '', al.supplierName));
      }
      const tierLabel = al.tier === '2h_urgent'
        ? `Còn ${al.hoursLeft ?? '<2'}h (2h)`
        : `Còn ${al.hoursLeft ?? '<24'}h (24h)`;
      chip.appendChild(el(doc, 'span', `tt-ol-unc-chip-tier${al.tier === '2h_urgent' ? ' is-urgent' : ''}`, tierLabel));
      chip.addEventListener('click', () => openOrderDetail(al.orderCode));
      list.appendChild(chip);
    }
    if (uncAlerts.length > visibleAlerts.length) {
      list.appendChild(el(doc, 'span', 'tt-ol-meta-hint', `+${uncAlerts.length - visibleAlerts.length} đơn khác`));
    }
    banner.appendChild(list);
    uncSlot.appendChild(banner);
  }

  function createCopyCodeSvg(copied = false) {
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

  async function copyCodeToClipboard(text) {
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

  function buildCopyOrderCodeButton(order) {
    const cleanCode = String(order?.orderCode || '').trim();
    if (!cleanCode || order?.orderCodePending === true || order?.isPendingOrderCode === true) {
      return null;
    }
    const copyBtn = doc.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'ops-copy-code-btn';
    copyBtn.setAttribute('aria-label', 'Sao chép mã nội bộ');
    copyBtn.setAttribute('title', 'Sao chép mã nội bộ');
    copyBtn.setAttribute('data-copy-order-code', cleanCode);
    copyBtn.appendChild(createCopyCodeSvg(false));
    let resetTimer = null;
    copyBtn.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      const ok = await copyCodeToClipboard(cleanCode);
      if (ok) {
        copyBtn.classList.add('is-copied');
        copyBtn.innerHTML = '';
        copyBtn.appendChild(createCopyCodeSvg(true));
        if (resetTimer) clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          if (destroyed) return;
          copyBtn.classList.remove('is-copied');
          copyBtn.innerHTML = '';
          copyBtn.appendChild(createCopyCodeSvg(false));
        }, 1600);
        ctx.onToast?.('Đã sao chép', 'success');
      } else {
        ctx.onToast?.('Không thể sao chép mã nội bộ.', 'warn');
      }
    });
    return copyBtn;
  }

  function buildOrderCodeButton(order) {
    const wrap = el(doc, 'span', 'ops-code-inline-wrap');
    const btn = el(doc, 'button', 'tt-ol-code-link', order.orderCode);
    btn.type = 'button';
    btn.setAttribute('aria-label', `Mở chi tiết đơn ${order.orderCode}`);
    btn.addEventListener('click', () => openOrderDetail(order.orderCode));
    wrap.appendChild(btn);
    const copyBtn = buildCopyOrderCodeButton(order);
    if (copyBtn) wrap.appendChild(copyBtn);
    return wrap;
  }

  function buildVatBadge(order) {
    const info = resolveOrderVatBadgeState(order);
    if (!info.visible) return null;
    const badge = doc.createElement('button');
    badge.type = 'button';
    badge.className = `${info.className} ops-vat-badge-btn ops-vat-badge--clickable`;
    badge.textContent = info.label;
    badge.setAttribute('data-vat-badge', info.variant);
    badge.setAttribute('data-action', 'open-vat-quick-view');
    badge.setAttribute('data-order-code', order.orderCode);
    badge.setAttribute('aria-label', `Xem thông tin xuất hóa đơn VAT đơn ${order.orderCode}`);
    badge.title = `${info.title} · Bấm để xem nhanh thông tin xuất hóa đơn`;
    badge.style.display = 'inline-flex';
    badge.style.alignItems = 'center';
    badge.style.justifyContent = 'center';
    badge.style.padding = '1px 6px';
    badge.style.borderRadius = '4px';
    badge.style.fontSize = '11px';
    badge.style.fontWeight = '700';
    badge.style.lineHeight = '1.3';
    badge.style.letterSpacing = '0.02em';
    badge.style.cursor = 'pointer';
    badge.style.fontFamily = 'inherit';
    badge.style.background = info.bg || (info.variant === 'issued' ? '#FEF2F2' : '#17483E');
    badge.style.color = info.color || (info.variant === 'issued' ? '#DC2626' : '#FFFFFF');
    badge.style.border = `1px solid ${info.border || (info.variant === 'issued' ? '#FECACA' : '#133C31')}`;
    badge.addEventListener('click', (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      openOrderVatQuickView(order);
    });
    return badge;
  }

  function buildCustomerSourceLine(order, { extraClass = '' } = {}) {
    const src = resolveOrderCustomerSourceDisplay(order);
    if (!src.label) return null;
    const wrap = el(doc, 'div', `tt-ol-src-line${extraClass ? ` ${extraClass}` : ''}`);
    wrap.setAttribute('data-customer-source-line', '1');
    const pill = el(doc, 'span', 'tt-ol-src-pill', src.label);
    pill.setAttribute('data-customer-source', src.key);
    wrap.appendChild(pill);
    return wrap;
  }

  function buildLockToggleButton(order) {
    if (!roleFlags.isKtthT35 || order.isDeleted) return null;
    const locked = order.isLocked === true;
    const busy = busyLockCodes.has(order.orderCode);
    const disabled = busy || !roleFlags.canToggleOrderLock;
    const btn = el(
      doc,
      'button',
      `tt-ol-lock-toggle-btn${locked ? ' is-locked' : ' is-unlocked'}`
    );
    btn.type = 'button';
    btn.disabled = disabled;
    btn.setAttribute('data-action', 'toggle-order-lock');
    btn.setAttribute('data-order-code', order.orderCode);
    btn.setAttribute('data-lock-state', locked ? 'locked' : 'unlocked');
    btn.setAttribute('aria-label', locked ? `Mở khóa đơn ${order.orderCode}` : `Khóa đơn ${order.orderCode}`);
    if (roleFlags.isPersonaReadOnly) {
      btn.setAttribute('data-readonly-locked', '1');
      btn.title = 'Chế độ Xem thử — chỉ xem, không thể khóa/mở khóa';
    } else {
      btn.title = locked ? 'Mở khóa đơn hàng' : 'Khóa đơn hàng';
    }
    btn.appendChild(createSvgIcon(doc, locked ? 'lock' : 'unlock'));
    btn.appendChild(el(doc, 'span', '', locked ? 'Mở khóa' : 'Khóa đơn'));
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (disabled) return;
      handleToggleOrderLock(order);
    });
    return btn;
  }

  function buildQrBadge(order) {
    const info = resolveOrderQrBadgeState(order);
    if (!info.visible) return null;
    const badge = el(doc, 'span', `ops-qr-channel-badge ops-qr-channel-badge--${info.variant}`, info.label);
    badge.setAttribute('data-qr-badge', info.variant);
    badge.title = info.title;
    badge.style.cssText = `display:inline-flex;align-items:center;padding:2px 7px;border-radius:999px;font-size:11px;font-weight:700;line-height:1.3;white-space:nowrap;background:${info.bg};color:${info.color};border:1px solid ${info.border};`;
    return badge;
  }

  function buildCommissionStatusBadge(order) {
    if (!roleFlags.showCommissionCol || order.status === 'cancelled' || order.isDeleted) return null;
    const commSt = resolveCommissionStatus(order);
    const meta = COMMISSION_STATUS_META[commSt] || COMMISSION_STATUS_META.pending;
    const badge = el(doc, 'span', `tt-ol-comm-badge ${meta.cls}`, meta.label);
    badge.setAttribute('data-comm-status', commSt);
    return badge;
  }

  function buildCommissionActionButtons(order, { desktop = false } = {}) {
    if (!roleFlags.showCommissionButtons || order.status === 'cancelled' || order.isDeleted) return null;
    const commSt = resolveCommissionStatus(order);
    const busy = busyCommCodes.has(order.orderCode);
    const lockedReadOnly = roleFlags.isPersonaReadOnly === true;
    const disabled = busy || lockedReadOnly;
    const actions = el(doc, 'div', 'tt-ol-comm-actions');

    const approveBtn = el(doc, 'button', `tt-ol-comm-btn is-approve${commSt === 'approved' ? ' is-active' : ''}`);
    approveBtn.type = 'button';
    approveBtn.disabled = disabled;
    approveBtn.setAttribute('aria-label', 'Duyệt hoa hồng');
    approveBtn.setAttribute('data-comm-action', 'approved');
    if (lockedReadOnly) {
      approveBtn.setAttribute('data-readonly-locked', '1');
      approveBtn.title = 'Chế độ Xem thử — chỉ xem, không thể duyệt';
    }
    if (commSt === 'approved') {
      approveBtn.appendChild(createSvgIcon(doc, 'check'));
    }
    approveBtn.appendChild(el(doc, 'span', '', 'Duyệt'));
    approveBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (disabled) return;
      handleCommissionDecision(order, 'approved');
    });

    const rejectBtn = el(doc, 'button', `tt-ol-comm-btn is-reject${commSt === 'rejected' ? ' is-active' : ''}`);
    rejectBtn.type = 'button';
    rejectBtn.disabled = disabled;
    rejectBtn.setAttribute('aria-label', 'Không duyệt');
    rejectBtn.setAttribute('data-comm-action', 'rejected');
    if (lockedReadOnly) {
      rejectBtn.setAttribute('data-readonly-locked', '1');
      rejectBtn.title = 'Chế độ Xem thử — chỉ xem, không thể thao tác';
    }
    if (commSt === 'rejected') {
      rejectBtn.appendChild(createSvgIcon(doc, 'check'));
    }
    rejectBtn.appendChild(el(doc, 'span', '', (desktop || roleFlags.isKtthT35) ? 'Không duyệt' : 'K.duyệt'));
    rejectBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (disabled) return;
      handleCommissionDecision(order, 'rejected');
    });

    actions.append(approveBtn, rejectBtn);
    return actions;
  }

  function resolveOrderServiceCodeEntries(order) {
    const rawSummaries = Array.isArray(order?.serviceCodeSummaries) && order.serviceCodeSummaries.length > 0
      ? order.serviceCodeSummaries
      : (Array.isArray(order?.items) && order.items.length > 0
        ? order.items.filter((it) => it && String(it.itemStatus || it.status || '').toLowerCase() !== 'cancelled')
        : []);
    if (rawSummaries.length > 0) {
      return rawSummaries.map((s, idx) => {
        const codes = normalizeSupplierCodesList(
          Array.isArray(s.supplierCodes) && s.supplierCodes.length > 0 ? s.supplierCodes : s.supplierCodeRef
        );
        const dismissed = Array.isArray(s.dismissedAiSuggestionIds) ? s.dismissedAiSuggestionIds : [];
        const rawSug = s.aiSuggestion || s.emailCodeSuggestion || null;
        const sugCode = normalizeSupplierCodesList(
          (rawSug && typeof rawSug === 'object' ? (rawSug.code || rawSug.bestCode) : rawSug) || s.suggestedSupplierCode || ''
        )[0] || '';
        const sugId = String(
          (rawSug && typeof rawSug === 'object' ? (rawSug.suggestionId || rawSug.sourceMessageId || rawSug.emailId) : '') || sugCode || ''
        ).trim();
        const isManual = String(s.supplierCodeSource || '').toLowerCase() === 'manual';
        const isDismissed = String(rawSug?.status || s.supplierCodeSuggestionStatus || '').toLowerCase() === 'dismissed'
          || Boolean(sugId && dismissed.includes(sugId));
        const aiSuggestion = (sugCode && !isDismissed && !(isManual && codes.length > 0))
          ? { code: sugCode, suggestionId: sugId || sugCode }
          : null;
        return {
          itemId: String(s.itemId || `${order.orderCode}_i${idx + 1}`),
          supplierName: String(s.supplierName || s.title || order.primaryServiceName || `Dịch vụ ${idx + 1}`).trim(),
          checkIn: String(s.checkIn || order.checkIn || '').slice(0, 10),
          checkOut: String(s.checkOut || order.checkOut || '').slice(0, 10),
          supplierCodes: codes,
          supplierCodeRef: formatSupplierCodesDisplay(codes),
          supplierCodeSource: String(s.supplierCodeSource || ''),
          aiSuggestion
        };
      });
    }
    const singleCodes = normalizeSupplierCodesList(
      Array.isArray(order?.supplierCodes) && order.supplierCodes.length > 0
        ? order.supplierCodes
        : order?.primarySupplierCodeRef
    );
    const topSugCode = normalizeSupplierCodesList(order?.aiSuggestedCode || order?.suggestedSupplierCode || '')[0] || '';
    const topSugId = String(order?.aiSuggestionId || topSugCode || '').trim();
    return [{
      itemId: String(order?.primaryItemId || ''),
      supplierName: String(order?.primaryServiceName || order?.orderName || 'Dịch vụ').trim(),
      checkIn: String(order?.checkIn || '').slice(0, 10),
      checkOut: String(order?.checkOut || '').slice(0, 10),
      supplierCodes: singleCodes,
      supplierCodeRef: formatSupplierCodesDisplay(singleCodes),
      supplierCodeSource: String(order?.supplierCodeSource || ''),
      aiSuggestion: topSugCode && singleCodes.length === 0 ? { code: topSugCode, suggestionId: topSugId } : null
    }];
  }

  async function callQuickSaveCodeFromList(payload) {
    if (client && typeof client.quickSaveSupplierCode === 'function') {
      return client.quickSaveSupplierCode(payload);
    }
    if (client && typeof client.setItemSupplierCode === 'function') {
      const mode = payload.dismissAiSuggestionId && payload.supplierCodes === undefined && payload.supplierCodeRef === undefined
        ? 'dismiss_suggestion'
        : (payload.source === 'ai_accepted' ? 'accept_suggestion' : 'manual');
      return client.setItemSupplierCode(
        payload.orderCode,
        payload.itemId,
        payload.supplierCodeRef ?? formatSupplierCodesDisplay(payload.supplierCodes),
        { mode, source: payload.source || 'manual', supplierCodes: payload.supplierCodes, dismissAiSuggestionId: payload.dismissAiSuggestionId || '' }
      );
    }
    throw new Error('OpsClient chưa hỗ trợ lưu CODE nhanh.');
  }

  function applyQuickCodeResultToLocalOrder(order, res, targetItemId, nextCodes, { dismissedId = '', source = 'manual' } = {}) {
    if (res?.order && typeof res.order === 'object') {
      Object.assign(order, normalizeOrderRow({ ...order, ...res.order }));
      return;
    }
    const summaries = resolveOrderServiceCodeEntries(order);
    const hit = summaries.find((s) => s.itemId === targetItemId) || summaries[0];
    if (hit) {
      if (Array.isArray(nextCodes)) {
        hit.supplierCodes = nextCodes;
        hit.supplierCodeRef = formatSupplierCodesDisplay(nextCodes);
        hit.supplierCodeSource = source;
      }
      if (dismissedId) {
        hit.aiSuggestion = null;
      }
    }
    order.serviceCodeSummaries = summaries;
    const firstCoded = summaries.find((s) => s.supplierCodeRef);
    order.primarySupplierCodeRef = firstCoded ? firstCoded.supplierCodeRef : '';
    order.supplierCodes = firstCoded ? firstCoded.supplierCodes : [];
    order.missingCodeCount = summaries.filter((s) => !s.supplierCodeRef).length;
    order.supplierCodeStatus = order.missingCodeCount === 0 && summaries.length > 0
      ? 'ready'
      : (order.primarySupplierCodeRef ? 'partial' : 'pending');
  }

  async function openQuickCodePopover(order, anchorEl, preselectedItemId = '') {
    const sameOpen = openQuickCodeEl && openQuickCodeEl.getAttribute('data-quick-code-popover') === order.orderCode;
    closeQuickCodePopover();
    closeActionMenu();
    if (sameOpen && !preselectedItemId) return;
    if (roleFlags.isPersonaReadOnly || order.status === 'cancelled' || order.isDeleted) return;

    const hostWrap = anchorEl?.parentElement;
    if (!hostWrap) return;

    let entries = resolveOrderServiceCodeEntries(order);
    const isMultiOrder = entries.length > 1 || Number(order.itemCount) > 1;

    const pop = el(doc, 'div', 'tt-ol-quick-code-popover');
    pop.setAttribute('data-quick-code-popover', order.orderCode);
    if (isMultiOrder) pop.setAttribute('data-quick-code-picker', order.orderCode);
    pop.style.position = 'relative';
    pop.style.marginTop = '6px';
    pop.style.padding = '8px 10px';
    pop.style.background = '#FFFFFF';
    pop.style.border = '1px solid #CBD5E1';
    pop.style.borderRadius = '10px';
    pop.style.boxShadow = '0 8px 20px rgba(15, 23, 42, 0.14)';
    pop.style.zIndex = '40';
    pop.style.minWidth = '240px';
    pop.addEventListener('click', (ev) => ev.stopPropagation());

    hostWrap.appendChild(pop);
    openQuickCodeEl = pop;

    if (isMultiOrder && entries.length <= 1 && client && typeof client.getOrderDetail === 'function') {
      pop.textContent = 'Đang tải danh sách dịch vụ...';
      try {
        const det = await client.getOrderDetail(order.orderCode);
        if (destroyed || openQuickCodeEl !== pop) return;
        const detItems = Array.isArray(det?.items) ? det.items : (Array.isArray(det?.order?.items) ? det.order.items : []);
        if (detItems.length > 0) {
          order.items = detItems;
          entries = resolveOrderServiceCodeEntries(order);
        }
      } catch (_) {
        if (destroyed || openQuickCodeEl !== pop) return;
      }
    }

    let activeItemId = preselectedItemId || (entries.length === 1 ? entries[0].itemId : '');

    const renderPopoverInner = () => {
      pop.innerHTML = '';
      if (entries.length > 1 && !activeItemId) {
        const head = el(doc, 'div', '', 'Chọn dịch vụ để nhập CODE:');
        head.style.fontSize = '12px';
        head.style.fontWeight = '700';
        head.style.marginBottom = '6px';
        pop.appendChild(head);

        for (const entry of entries) {
          const itemBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm');
          itemBtn.type = 'button';
          itemBtn.setAttribute('data-action', 'quick-code-pick-service');
          itemBtn.setAttribute('data-item-id', entry.itemId);
          itemBtn.style.display = 'flex';
          itemBtn.style.flexDirection = 'column';
          itemBtn.style.alignItems = 'flex-start';
          itemBtn.style.width = '100%';
          itemBtn.style.marginBottom = '4px';
          itemBtn.style.textAlign = 'left';
          const dateTxt = formatDateDesktopRange(entry.checkIn, entry.checkOut);
          itemBtn.append(
            el(doc, 'strong', '', entry.supplierName),
            el(doc, 'span', '', `${dateTxt} · ${entry.supplierCodeRef ? `CODE: ${entry.supplierCodeRef}` : 'Chờ CODE'}`)
          );
          itemBtn.addEventListener('click', () => {
            activeItemId = entry.itemId;
            renderPopoverInner();
          });
          pop.appendChild(itemBtn);
        }
        const closeRow = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', '\u00d7 Đóng');
        closeRow.type = 'button';
        closeRow.setAttribute('data-action', 'quick-code-cancel');
        closeRow.addEventListener('click', closeQuickCodePopover);
        pop.appendChild(closeRow);
        return;
      }

      const target = entries.find((e) => e.itemId === activeItemId) || entries[0];
      if (!target) return;

      const hdr = el(doc, 'div', '');
      hdr.style.display = 'flex';
      hdr.style.justifyContent = 'space-between';
      hdr.style.alignItems = 'center';
      hdr.style.marginBottom = '6px';
      hdr.style.fontSize = '12px';
      hdr.style.fontWeight = '700';
      hdr.appendChild(el(doc, 'span', '', entries.length > 1 ? `${target.supplierName}` : `Nhập CODE · ${order.orderCode}`));
      if (entries.length > 1) {
        const backPick = el(doc, 'button', 'tt-ol-link-btn', 'Đổi dịch vụ');
        backPick.type = 'button';
        backPick.addEventListener('click', () => {
          activeItemId = '';
          renderPopoverInner();
        });
        hdr.appendChild(backPick);
      }
      pop.appendChild(hdr);

      if (target.aiSuggestion && target.aiSuggestion.code) {
        const aiRow = el(doc, 'div', 'tt-ol-ai-code-pill');
        aiRow.setAttribute('data-ai-code-pill', 'true');
        aiRow.style.display = 'flex';
        aiRow.style.alignItems = 'center';
        aiRow.style.gap = '6px';
        aiRow.style.marginBottom = '6px';
        aiRow.style.padding = '3px 7px';
        aiRow.style.borderRadius = '8px';
        aiRow.style.background = '#E0F2FE';
        aiRow.style.color = '#075985';
        aiRow.style.fontSize = '12px';
        aiRow.appendChild(el(doc, 'span', '', `AI gợi ý: ${target.aiSuggestion.code}`));

        const accBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm');
        accBtn.type = 'button';
        accBtn.setAttribute('data-action', 'quick-code-accept-ai');
        accBtn.setAttribute('aria-label', 'Nhận CODE AI gợi ý');
        accBtn.appendChild(createSvgIcon(doc, 'check'));
        accBtn.appendChild(el(doc, 'span', '', 'Nhận'));
        accBtn.addEventListener('click', async () => {
          accBtn.disabled = true;
          try {
            const res = await callQuickSaveCodeFromList({
              orderCode: order.orderCode,
              itemId: target.itemId,
              supplierCodes: [target.aiSuggestion.code],
              supplierCodeRef: target.aiSuggestion.code,
              source: 'ai_accepted'
            });
            applyQuickCodeResultToLocalOrder(order, res, target.itemId, [target.aiSuggestion.code], { source: 'ai_accepted' });
            closeQuickCodePopover();
            ctx.onToast?.(`Đã lưu CODE AI gợi ý: ${target.aiSuggestion.code}.`, 'success');
            renderResults();
          } catch (err) {
            ctx.onToast?.(err?.message || 'Không thể nhận CODE AI gợi ý.', 'error');
            accBtn.disabled = false;
          }
        });

        const disBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', '\u00d7');
        disBtn.type = 'button';
        disBtn.setAttribute('data-action', 'quick-code-dismiss-ai');
        disBtn.setAttribute('aria-label', 'Bỏ qua CODE AI gợi ý');
        disBtn.addEventListener('click', async () => {
          disBtn.disabled = true;
          try {
            const res = await callQuickSaveCodeFromList({
              orderCode: order.orderCode,
              itemId: target.itemId,
              dismissAiSuggestionId: target.aiSuggestion.suggestionId || target.aiSuggestion.code
            });
            applyQuickCodeResultToLocalOrder(order, res, target.itemId, null, {
              dismissedId: target.aiSuggestion.suggestionId || target.aiSuggestion.code
            });
            target.aiSuggestion = null;
            ctx.onToast?.('Đã bỏ qua gợi ý AI cho email này.', 'info');
            renderPopoverInner();
          } catch (err) {
            ctx.onToast?.(err?.message || 'Không thể bỏ qua gợi ý AI.', 'error');
            disBtn.disabled = false;
          }
        });

        aiRow.append(accBtn, disBtn);
        pop.appendChild(aiRow);
      }

      const inp = doc.createElement('input');
      inp.type = 'text';
      inp.className = 'tt-ol-input tt-ol-inline-code-input';
      inp.setAttribute('data-field', 'quick-code-input');
      inp.placeholder = 'Nhập CODE NCC (Enter để xác nhận)';
      inp.value = target.supplierCodeRef || (target.aiSuggestion?.code || '');
      inp.style.width = '100%';
      inp.style.marginBottom = '6px';
      pop.appendChild(inp);

      const btnRow = el(doc, 'div', '');
      btnRow.style.display = 'flex';
      btnRow.style.gap = '6px';

      const saveBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm tt-ol-inline-code-ok');
      saveBtn.type = 'button';
      saveBtn.setAttribute('data-action', 'quick-code-save');
      saveBtn.setAttribute('data-inline-code-confirm', 'true');
      saveBtn.setAttribute('aria-label', 'Xác nhận CODE');
      saveBtn.appendChild(createSvgIcon(doc, 'check'));
      saveBtn.appendChild(el(doc, 'span', '', 'Lưu'));

      const commitInlineSave = async () => {
        const rawText = String(inp.value || '').trim();
        if (!rawText && target.supplierCodeRef) {
          const okClear = typeof globalThis?.confirm === 'function'
            ? globalThis.confirm('Bạn có chắc muốn xóa CODE đã lưu của dịch vụ này?')
            : true;
          if (!okClear) return;
        }
        const codes = normalizeSupplierCodesList(rawText);
        if (rawText && codes.length === 0) {
          ctx.onToast?.('Mã nội bộ TIMESBK... không phải CODE NCC.', 'warn');
          return;
        }
        const isUnchangedAi = Boolean(
          target.aiSuggestion?.code
          && codes.length === 1
          && codes[0] === target.aiSuggestion.code
          && !target.supplierCodeRef
        );
        const saveSource = isUnchangedAi ? 'ai_accepted' : 'manual';
        saveBtn.disabled = true;
        try {
          const res = await callQuickSaveCodeFromList({
            orderCode: order.orderCode,
            itemId: target.itemId,
            supplierCodes: codes,
            supplierCodeRef: formatSupplierCodesDisplay(codes),
            source: saveSource
          });
          applyQuickCodeResultToLocalOrder(order, res, target.itemId, codes, { source: saveSource });
          closeQuickCodePopover();
          ctx.onToast?.(codes.length ? `Đã xác nhận CODE: ${codes.join(', ')}.` : 'Đã xóa CODE dịch vụ.', 'success');
          renderResults();
        } catch (err) {
          ctx.onToast?.(err?.message || 'Không thể lưu CODE.', 'error');
          saveBtn.disabled = false;
        }
      };

      saveBtn.addEventListener('click', commitInlineSave);
      inp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          ev.stopPropagation();
          commitInlineSave();
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          closeQuickCodePopover();
        }
      });

      const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', '\u00d7 Đóng');
      cancelBtn.type = 'button';
      cancelBtn.setAttribute('data-action', 'quick-code-cancel');
      cancelBtn.addEventListener('click', closeQuickCodePopover);

      btnRow.append(saveBtn, cancelBtn);
      pop.appendChild(btnRow);
    };

    renderPopoverInner();
  }

  function buildQuickCodeControl(order, { ktthStyle = false } = {}) {
    const wrap = el(doc, 'div', 'tt-ol-quick-code-wrap');
    wrap.style.position = 'relative';
    const entries = resolveOrderServiceCodeEntries(order);
    const canEdit = !roleFlags.isPersonaReadOnly && order.status !== 'cancelled' && !order.isDeleted;

    if (entries.length > 1) {
      const codedCount = entries.filter((e) => Boolean(e.supplierCodeRef)).length;
      const stackBtn = el(doc, 'button', `tt-ol-code-pill is-${codedCount === entries.length ? 'ready' : (codedCount > 0 ? 'partial' : 'pending')}`);
      stackBtn.type = 'button';
      stackBtn.setAttribute('data-action', 'quick-code-open');
      stackBtn.setAttribute('data-order-code', order.orderCode);
      stackBtn.disabled = !canEdit;
      stackBtn.style.display = 'flex';
      stackBtn.style.flexDirection = 'column';
      stackBtn.style.alignItems = 'flex-start';
      stackBtn.style.gap = '2px';
      stackBtn.style.cursor = canEdit ? 'pointer' : 'default';
      stackBtn.style.textAlign = 'left';

      for (const entry of entries.slice(0, 3)) {
        const line = el(
          doc,
          'span',
          'tt-ol-code-stack-line',
          `${entry.supplierName.slice(0, 22)}: ${entry.supplierCodeRef || 'Chờ CODE'}`
        );
        line.style.fontSize = '11.5px';
        stackBtn.appendChild(line);
      }
      const prog = el(doc, 'span', 'tt-ol-code-progress', `${codedCount}/${entries.length} dịch vụ có CODE`);
      prog.setAttribute('data-code-progress', `${codedCount}/${entries.length}`);
      prog.style.fontSize = '10.5px';
      prog.style.opacity = '0.8';
      stackBtn.appendChild(prog);

      if (canEdit) {
        stackBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          openQuickCodePopover(order, stackBtn);
        });
      }
      wrap.appendChild(stackBtn);
      return wrap;
    }

    const targetEntry = entries[0] || null;
    const hasAiSuggested = Boolean(targetEntry?.aiSuggestion?.code && !targetEntry?.supplierCodeRef);
    const codeInfo = resolveSupplierCodeDisplay(order);
    const pillCls = hasAiSuggested ? 'is-ai-suggested' : `is-${codeInfo.state}`;
    const btn = el(doc, 'button', `tt-ol-code-pill ${pillCls}`);
    btn.type = 'button';
    btn.setAttribute('data-action', 'quick-code-open');
    btn.setAttribute('data-order-code', order.orderCode);
    btn.setAttribute('data-code-state', hasAiSuggested ? 'ai_suggested' : (codeInfo.state === 'ready' ? 'confirmed' : codeInfo.state));
    if (codeInfo.state === 'ready' && !hasAiSuggested) {
      btn.setAttribute('data-code-confirmed', 'true');
    }
    btn.disabled = !canEdit;
    btn.style.cursor = canEdit ? 'pointer' : 'default';
    if (hasAiSuggested) {
      if (ktthStyle) {
        btn.textContent = `Gợi ý: ${targetEntry.aiSuggestion.code}`;
      } else {
        btn.appendChild(createSvgIcon(doc, 'sparkle'));
        btn.appendChild(el(doc, 'span', '', `AI ${targetEntry.aiSuggestion.code}`));
        btn.appendChild(createSvgIcon(doc, 'pencil'));
      }
    } else if (codeInfo.state === 'ready') {
      const bareCode = String(order.primarySupplierCodeRef || '').trim() || codeInfo.text;
      btn.textContent = ktthStyle ? `CODE: ${bareCode}` : bareCode;
    } else {
      btn.textContent = codeInfo.text;
    }
    if (canEdit) {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openQuickCodePopover(order, btn);
      });
    }
    wrap.appendChild(btn);
    return wrap;
  }

  function openListRequestCancelModal(order) {
    closeInlineModal();
    closeActionMenu();
    const backdrop = el(doc, 'div', 'tt-ol-modal-backdrop');
    backdrop.setAttribute('data-modal', 'list-request-cancel');
    const modal = el(doc, 'div', 'tt-ol-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const head = el(doc, 'div', 'tt-ol-modal-head');
    head.appendChild(el(doc, 'h3', 'tt-ol-modal-title', `Yêu cầu hủy đơn · ${order.orderCode}`));
    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeInlineModal);
    head.appendChild(closeBtn);

    const body = el(doc, 'div', 'tt-ol-modal-body');
    body.appendChild(el(
      doc,
      'div',
      'tt-ol-note-box',
      'Yêu cầu hủy sẽ chuyển đơn sang trạng thái Chờ duyệt hủy (nền vàng cam) để Kế toán kiểm tra. Không xóa đơn và chưa trừ doanh thu/công nợ trước khi Kế toán duyệt.'
    ));
    const reasonLbl = el(doc, 'label', '', 'Lý do yêu cầu hủy *');
    const reasonInp = doc.createElement('textarea');
    reasonInp.className = 'tt-ol-input';
    reasonInp.setAttribute('data-field', 'list-cancel-reason');
    reasonInp.placeholder = 'Nhập lý do khách đổi/hủy lịch...';
    reasonInp.style.width = '100%';
    reasonInp.style.minHeight = '72px';
    body.append(reasonLbl, reasonInp);

    const foot = el(doc, 'div', 'tt-ol-modal-foot');
    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Quay lại');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeInlineModal);
    const submitBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Gửi yêu cầu hủy');
    submitBtn.type = 'button';
    submitBtn.setAttribute('data-action', 'confirm-list-request-cancel');
    submitBtn.addEventListener('click', async () => {
      const reason = reasonInp.value.trim();
      if (!reason) {
        ctx.onToast?.('Vui lòng nhập lý do yêu cầu hủy.', 'warn');
        reasonInp.focus();
        return;
      }
      submitBtn.disabled = true;
      try {
        if (typeof client?.requestCancelItem === 'function') {
          await client.requestCancelItem(order.orderCode, '', reason);
        } else {
          throw new Error('OpsClient chưa hỗ trợ gửi yêu cầu hủy.');
        }
        order.cancelRequestStatus = 'pending_approval';
        order.hasPendingCancelRequest = true;
        closeInlineModal();
        ctx.onToast?.(`Đã gửi yêu cầu hủy ${order.orderCode} — trạng thái Chờ duyệt hủy.`, 'success');
        renderResults();
      } catch (err) {
        ctx.onToast?.(err?.message || 'Không thể gửi yêu cầu hủy.', 'error');
        submitBtn.disabled = false;
      }
    });
    foot.append(cancelBtn, submitBtn);
    modal.append(head, body, foot);
    backdrop.appendChild(modal);
    const mountRoot = doc.getElementById('tt-ops-root') || hostEl;
    mountRoot.appendChild(backdrop);
    activeModalEl = backdrop;
    lockBackgroundScroll(true);
  }

  async function handleListWithdrawCancel(order) {
    closeActionMenu();
    if (!client || typeof client.withdrawCancelRequest !== 'function') {
      ctx.onToast?.('OpsClient chưa hỗ trợ rút yêu cầu hủy.', 'warn');
      return;
    }
    try {
      await client.withdrawCancelRequest(order.orderCode, 'Rút yêu cầu hủy');
      if (destroyed) return;
      order.cancelRequestStatus = 'withdrawn';
      order.hasPendingCancelRequest = false;
      ctx.onToast?.(`Đã rút yêu cầu hủy cho đơn ${order.orderCode}.`, 'success');
      renderResults();
    } catch (err) {
      if (!destroyed) ctx.onToast?.(err?.message || 'Không thể rút yêu cầu hủy.', 'error');
    }
  }

  function openListPaymentScheduleModal(order) {
    closeInlineModal();
    closeActionMenu();
    const backdrop = el(doc, 'div', 'tt-ol-modal-backdrop');
    backdrop.setAttribute('data-modal', 'kttt-payment-schedule');
    const modal = el(doc, 'div', 'tt-ol-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const head = el(doc, 'div', 'tt-ol-modal-head');
    head.appendChild(el(doc, 'h3', 'tt-ol-modal-title', `Đặt lịch thanh toán nhiều đợt · ${order.orderCode}`));
    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeInlineModal);
    head.appendChild(closeBtn);

    const body = el(doc, 'div', 'tt-ol-modal-body');
    const draftRows = (Array.isArray(order.paymentSchedules) && order.paymentSchedules.length > 0
      ? order.paymentSchedules.map((s, idx) => ({
          id: s.id || `ps_${idx + 1}`,
          label: s.label || `Đợt ${idx + 1}`,
          dueDate: String(s.dueDate || '').slice(0, 10),
          amountVnd: Math.max(0, Math.round(Number(s.amountVnd ?? s.amount) || 0)),
          note: String(s.note || '')
        }))
      : [{
          id: 'ps_1',
          label: 'Đợt 1',
          dueDate: String(order.nextPaymentDueDate || order.supplierPaymentDueDate || '').slice(0, 10),
          amountVnd: resolveOrderRemainingPayable(order) || Math.max(0, Math.round(Number(order.totalPayable) || 0)),
          note: ''
        }]
    );

    const rowsHost = el(doc, 'div', '');
    rowsHost.style.display = 'flex';
    rowsHost.style.flexDirection = 'column';
    rowsHost.style.gap = '8px';

    const renderDrafts = () => {
      rowsHost.innerHTML = '';
      draftRows.forEach((r, idx) => {
        const row = el(doc, 'div', '');
        row.setAttribute('data-kttt-schedule-row', String(idx));
        row.style.display = 'grid';
        row.style.gridTemplateColumns = '1fr 1fr 1fr auto';
        row.style.gap = '6px';
        row.style.alignItems = 'center';

        const lblInp = doc.createElement('input');
        lblInp.type = 'text';
        lblInp.className = 'tt-ol-input';
        lblInp.value = r.label || `Đợt ${idx + 1}`;
        lblInp.placeholder = `Đợt ${idx + 1}`;
        lblInp.addEventListener('input', () => { r.label = lblInp.value; });

        const dateInp = doc.createElement('input');
        dateInp.type = 'date';
        dateInp.className = 'tt-ol-input';
        dateInp.setAttribute('data-field', 'kttt-schedule-date');
        dateInp.value = r.dueDate || '';
        dateInp.addEventListener('input', () => { r.dueDate = dateInp.value; });

        const amtInp = doc.createElement('input');
        amtInp.type = 'number';
        amtInp.min = '0';
        amtInp.className = 'tt-ol-input';
        amtInp.setAttribute('data-field', 'kttt-schedule-amount');
        amtInp.placeholder = 'Số tiền (VND)';
        amtInp.value = r.amountVnd > 0 ? String(r.amountVnd) : '';
        amtInp.addEventListener('input', () => { r.amountVnd = Math.max(0, Math.round(Number(amtInp.value) || 0)); });

        const rmBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', '\u00d7');
        rmBtn.type = 'button';
        rmBtn.disabled = draftRows.length <= 1;
        rmBtn.addEventListener('click', () => {
          if (draftRows.length <= 1) return;
          draftRows.splice(idx, 1);
          renderDrafts();
        });

        row.append(lblInp, dateInp, amtInp, rmBtn);
        rowsHost.appendChild(row);
      });
    };
    renderDrafts();

    const addBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', '+ Thêm đợt thanh toán');
    addBtn.type = 'button';
    addBtn.setAttribute('data-action', 'kttt-add-schedule-row');
    addBtn.style.marginTop = '8px';
    addBtn.addEventListener('click', () => {
      draftRows.push({ id: `ps_${draftRows.length + 1}`, label: `Đợt ${draftRows.length + 1}`, dueDate: '', amountVnd: 0, note: '' });
      renderDrafts();
    });

    body.append(rowsHost, addBtn);

    const foot = el(doc, 'div', 'tt-ol-modal-foot');
    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeInlineModal);
    const saveBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Lưu lịch thanh toán');
    saveBtn.type = 'button';
    saveBtn.setAttribute('data-action', 'kttt-save-schedule');
    saveBtn.disabled = roleFlags.isPersonaReadOnly;
    saveBtn.addEventListener('click', async () => {
      const clean = draftRows.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(String(r.dueDate || '').trim()));
      if (!clean.length) {
        ctx.onToast?.('Vui lòng nhập ít nhất 1 đợt thanh toán có ngày hạn hợp lệ.', 'warn');
        return;
      }
      saveBtn.disabled = true;
      try {
        if (typeof client?.savePaymentSchedule !== 'function') {
          throw new Error('OpsClient chưa hỗ trợ lưu lịch thanh toán.');
        }
        const res = await client.savePaymentSchedule(order.orderCode, { schedules: clean });
        if (destroyed) return;
        order.paymentSchedules = Array.isArray(res?.paymentSchedules) ? res.paymentSchedules : clean;
        order.nextPaymentDueDate = String(res?.nextPaymentDueDate || clean[0]?.dueDate || '');
        order.supplierPaymentDueDate = order.nextPaymentDueDate;
        closeInlineModal();
        ctx.onToast?.(`Đã lưu lịch thanh toán (${order.paymentSchedules.length} đợt) cho đơn ${order.orderCode}.`, 'success');
        renderResults();
      } catch (err) {
        ctx.onToast?.(err?.message || 'Không thể lưu lịch thanh toán.', 'error');
        saveBtn.disabled = false;
      }
    });
    foot.append(cancelBtn, saveBtn);

    modal.append(head, body, foot);
    backdrop.appendChild(modal);
    const mountRoot = doc.getElementById('tt-ops-root') || hostEl;
    mountRoot.appendChild(backdrop);
    activeModalEl = backdrop;
    lockBackgroundScroll(true);
  }

  function openListCreditOffsetModal(order) {
    closeInlineModal();
    closeActionMenu();
    const backdrop = el(doc, 'div', 'tt-ol-modal-backdrop');
    backdrop.setAttribute('data-modal', 'kttt-propose-credit-offset');
    const modal = el(doc, 'div', 'tt-ol-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const head = el(doc, 'div', 'tt-ol-modal-head');
    head.appendChild(el(doc, 'h3', 'tt-ol-modal-title', `Đề xuất cấn trừ NCC · ${order.orderCode}`));
    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeInlineModal);
    head.appendChild(closeBtn);

    const body = el(doc, 'div', 'tt-ol-modal-body');
    body.appendChild(el(
      doc,
      'div',
      'tt-ol-note-box',
      'Đề xuất cấn trừ sẽ gửi Kế toán tổng hợp (NV005) phê duyệt. Số dư khoản cấn trừ và phải chi đơn hàng CHƯA bị trừ trước khi NV005 duyệt.'
    ));

    const creditLbl = el(doc, 'label', 'tt-ol-field');
    creditLbl.appendChild(el(doc, 'span', 'tt-ol-label', 'Mã khoản dư NCC (Credit ID / Code) *'));
    const creditInp = doc.createElement('input');
    creditInp.type = 'text';
    creditInp.className = 'tt-ol-input';
    creditInp.setAttribute('data-field', 'kttt-offset-credit-id');
    creditInp.placeholder = 'VD: CT000001';
    creditLbl.appendChild(creditInp);

    const amtLbl = el(doc, 'label', 'tt-ol-field');
    amtLbl.appendChild(el(doc, 'span', 'tt-ol-label', 'Số tiền đề xuất cấn trừ (VND) *'));
    const amtInp = doc.createElement('input');
    amtInp.type = 'number';
    amtInp.min = '1';
    amtInp.className = 'tt-ol-input';
    amtInp.setAttribute('data-field', 'kttt-offset-amount');
    const remPay = resolveOrderRemainingPayable(order);
    amtInp.value = remPay > 0 ? String(remPay) : '';
    amtLbl.appendChild(amtInp);

    const noteLbl = el(doc, 'label', 'tt-ol-field');
    noteLbl.appendChild(el(doc, 'span', 'tt-ol-label', 'Ghi chú gửi NV005 duyệt'));
    const noteInp = doc.createElement('input');
    noteInp.type = 'text';
    noteInp.className = 'tt-ol-input';
    noteInp.setAttribute('data-field', 'kttt-offset-note');
    noteLbl.appendChild(noteInp);

    body.append(creditLbl, amtLbl, noteLbl);

    const foot = el(doc, 'div', 'tt-ol-modal-foot');
    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeInlineModal);
    const submitBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Gửi NV005 duyệt cấn trừ');
    submitBtn.type = 'button';
    submitBtn.setAttribute('data-action', 'kttt-submit-credit-offset');
    submitBtn.disabled = roleFlags.isPersonaReadOnly;
    submitBtn.addEventListener('click', async () => {
      const creditId = creditInp.value.trim().toUpperCase();
      const amountVnd = Math.round(Number(amtInp.value) || 0);
      if (!creditId || amountVnd <= 0) {
        ctx.onToast?.('Vui lòng nhập mã khoản dư NCC và số tiền > 0.', 'warn');
        return;
      }
      submitBtn.disabled = true;
      try {
        const fn = client?.proposeCreditOffset || client?.proposeSupplierCreditOffset;
        if (typeof fn !== 'function') {
          throw new Error('OpsClient chưa hỗ trợ đề xuất cấn trừ NCC.');
        }
        await fn.call(client, {
          creditId,
          targetOrderCode: order.orderCode,
          targetSupplierCode: order.primarySupplierCode || order.supplierCode || '',
          amountVnd,
          note: noteInp.value.trim()
        });
        if (destroyed) return;
        // Do NOT deduct order.actualPaid or payable before NV005 approval — only mark pending badge
        order.hasPendingCreditOffset = true;
        order.pendingCreditOffsetCount = Math.max(1, (Number(order.pendingCreditOffsetCount) || 0) + 1);
        closeInlineModal();
        ctx.onToast?.(`Đã gửi đề xuất cấn trừ ${formatVnd(amountVnd)} cho đơn ${order.orderCode} (chờ NV005 duyệt).`, 'success');
        renderResults();
      } catch (err) {
        ctx.onToast?.(err?.message || 'Không thể gửi đề xuất cấn trừ.', 'error');
        submitBtn.disabled = false;
      }
    });
    foot.append(cancelBtn, submitBtn);

    modal.append(head, body, foot);
    backdrop.appendChild(modal);
    const mountRoot = doc.getElementById('tt-ops-root') || hostEl;
    mountRoot.appendChild(backdrop);
    activeModalEl = backdrop;
    lockBackgroundScroll(true);
  }

  function openListDocumentsModal(order) {
    closeInlineModal();
    closeActionMenu();
    const backdrop = el(doc, 'div', 'tt-ol-modal-backdrop');
    backdrop.setAttribute('data-modal', 'kttt-view-documents');
    const modal = el(doc, 'div', 'tt-ol-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const head = el(doc, 'div', 'tt-ol-modal-head');
    head.appendChild(el(doc, 'h3', 'tt-ol-modal-title', `Chứng từ đơn hàng · ${order.orderCode}`));
    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeInlineModal);
    head.appendChild(closeBtn);

    const body = el(doc, 'div', 'tt-ol-modal-body');
    const listSlot = el(doc, 'div', '', 'Đang tải danh sách chứng từ (theo quyền)...');
    body.appendChild(listSlot);

    if (client && typeof client.listVouchers === 'function') {
      client.listVouchers({ orderCode: order.orderCode }).then((res) => {
        if (destroyed || activeModalEl !== backdrop) return;
        const vouchers = Array.isArray(res?.vouchers) ? res.vouchers : [];
        listSlot.innerHTML = '';
        if (!vouchers.length) {
          listSlot.textContent = 'Chưa có chứng từ thu / chi nào gắn với đơn hàng này.';
          return;
        }
        for (const v of vouchers) {
          const row = el(doc, 'div', '');
          row.setAttribute('data-doc-voucher-no', String(v.voucherNo || ''));
          row.style.display = 'flex';
          row.style.justifyContent = 'space-between';
          row.style.padding = '6px 0';
          row.style.borderBottom = '1px solid #F1F5F9';
          row.append(
            el(doc, 'strong', '', `${v.voucherType || 'CT'} · ${v.voucherNo || ''}`),
            el(doc, 'span', '', formatVnd(v.amount || 0))
          );
          listSlot.appendChild(row);
        }
      }).catch(() => {
        if (!destroyed && activeModalEl === backdrop) {
          listSlot.textContent = 'Chưa tải được chứng từ cho đơn này.';
        }
      });
    } else {
      listSlot.textContent = 'Bấm mã đơn để xem chi tiết toàn bộ chứng từ theo quyền.';
    }

    const foot = el(doc, 'div', 'tt-ol-modal-foot');
    const doneBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    doneBtn.type = 'button';
    doneBtn.addEventListener('click', closeInlineModal);
    foot.appendChild(doneBtn);

    modal.append(head, body, foot);
    backdrop.appendChild(modal);
    const mountRoot = doc.getElementById('tt-ops-root') || hostEl;
    mountRoot.appendChild(backdrop);
    activeModalEl = backdrop;
    lockBackgroundScroll(true);
  }

  function mountPortaledActionMenu(menu, anchorBtn) {
    const portalHost = doc.getElementById('tt-ops-root') || doc.body;
    if (!portalHost || !menu) return;

    menu.classList.add('tt-ol-action-menu-portal');
    menu.setAttribute('data-portal', 'true');
    menu.style.position = 'fixed';
    menu.style.zIndex = '99940';
    menu.style.top = '0px';
    menu.style.left = '0px';
    menu.style.right = 'auto';
    menu.style.bottom = 'auto';
    menu.style.visibility = 'hidden';

    portalHost.appendChild(menu);
    openMenuEl = menu;

    const anchorRect = typeof anchorBtn?.getBoundingClientRect === 'function'
      ? anchorBtn.getBoundingClientRect()
      : { top: 0, bottom: 0, left: 0, right: 0 };
    const menuRect = typeof menu.getBoundingClientRect === 'function'
      ? menu.getBoundingClientRect()
      : { width: 0, height: 0 };
    const summaryRect = typeof summaryBarSlot?.getBoundingClientRect === 'function'
      ? summaryBarSlot.getBoundingClientRect()
      : null;

    const menuWidth = Number(menuRect?.width) > 0
      ? Number(menuRect.width)
      : (Number(menu.offsetWidth) > 0 ? Number(menu.offsetWidth) : 204);
    const menuHeight = Number(menuRect?.height) > 0
      ? Number(menuRect.height)
      : (Number(menu.offsetHeight) > 0 ? Number(menu.offsetHeight) : Math.max(120, menu.children.length * 40 + 14));
    const summaryBarTop = (summaryRect && Number(summaryRect.height) > 0 && Number(summaryRect.top) > 0)
      ? Number(summaryRect.top)
      : null;

    const pos = computeMorePopoverPosition({
      anchorRect,
      menuWidth,
      menuHeight,
      viewportWidth: Number(win?.innerWidth || 1366),
      viewportHeight: Number(win?.innerHeight || 768),
      summaryBarTop
    });

    menu.style.top = `${pos.top}px`;
    menu.style.left = `${pos.left}px`;
    menu.style.zIndex = String(pos.zIndex);
    menu.style.maxHeight = `${pos.maxHeight}px`;
    menu.style.overflowY = pos.needsScroll ? 'auto' : 'visible';
    menu.style.visibility = 'visible';
    menu.setAttribute('data-popover-placement', pos.placement);
    menu.classList.toggle('is-flipped-up', pos.placement === 'up');
  }

  const refreshList = () => loadData({ keepScroll: true });

  async function openEmailPreviewModalAction(order, kind) {
    try {
      const emailMod = typeof ctx?.loadEmailPreviewModule === 'function'
        ? await ctx.loadEmailPreviewModule()
        : await import('./OpsEmailPreviewView.js');

      let hydratedOrder = order && typeof order === 'object' ? { ...order } : {};
      let rawItems = Array.isArray(hydratedOrder.items) ? hydratedOrder.items : [];
      const orderCodeClean = String(hydratedOrder.orderCode || '').trim().toUpperCase();

      if (orderCodeClean && typeof ctx?.client?.getOrderDetail === 'function') {
        const det = await ctx.client.getOrderDetail(orderCodeClean).catch(() => null);
        if (destroyed) return;
        if (det?.order && typeof det.order === 'object') {
          hydratedOrder = { ...hydratedOrder, ...det.order };
        }
        if (Array.isArray(det?.items) && det.items.length > 0) {
          rawItems = det.items;
        } else if (Array.isArray(det?.order?.items) && det.order.items.length > 0) {
          rawItems = det.order.items;
        }
      }

      const validRawItems = rawItems.filter((it) => it && typeof it === 'object');
      const nonCancelledItems = validRawItems.filter(
        (it) => String(it.itemStatus || it.status || '').trim().toLowerCase() !== 'cancelled'
      );
      const baseItems = nonCancelledItems.length > 0 ? nonCancelledItems : validRawItems;

      const mergedCodes = normalizeSupplierCodesList([
        ...(Array.isArray(hydratedOrder.supplierCodes) ? hydratedOrder.supplierCodes : []),
        hydratedOrder.supplierCodeRef,
        hydratedOrder.primarySupplierCodeRef,
        ...baseItems.flatMap((it) => [
          ...(Array.isArray(it?.supplierCodes) ? it.supplierCodes : []),
          it?.supplierCodeRef,
          it?.primarySupplierCodeRef
        ]),
        ...(Array.isArray(hydratedOrder.supplierCodeSummaries)
          ? hydratedOrder.supplierCodeSummaries.flatMap((s) => [
            ...(Array.isArray(s?.supplierCodes) ? s.supplierCodes : []),
            s?.supplierCodeRef
          ])
          : [])
      ]);

      const firstItemCodeRef = String(
        baseItems.find((it) => String(it?.supplierCodeRef || it?.primarySupplierCodeRef || '').trim())?.supplierCodeRef
        || baseItems.find((it) => String(it?.primarySupplierCodeRef || '').trim())?.primarySupplierCodeRef
        || ''
      ).trim();

      const resolvedCodeRef = String(
        hydratedOrder.supplierCodeRef
        || hydratedOrder.primarySupplierCodeRef
        || firstItemCodeRef
        || formatSupplierCodesDisplay(mergedCodes)
        || ''
      ).trim();

      const hydratedItems = baseItems.map((it) => {
        const itCodes = normalizeSupplierCodesList([
          ...(Array.isArray(it.supplierCodes) ? it.supplierCodes : []),
          it.supplierCodeRef,
          it.primarySupplierCodeRef,
          ...(baseItems.length === 1 && !String(it.supplierCodeRef || '').trim() ? mergedCodes : [])
        ]);
        const itCodeRef = String(
          it.supplierCodeRef
          || it.primarySupplierCodeRef
          || formatSupplierCodesDisplay(itCodes)
          || (baseItems.length === 1 ? resolvedCodeRef : '')
          || ''
        ).trim();
        return {
          ...it,
          ...(itCodeRef ? { supplierCodeRef: itCodeRef } : {}),
          ...(itCodes.length ? { supplierCodes: itCodes } : {})
        };
      });

      hydratedOrder = {
        ...hydratedOrder,
        orderCode: orderCodeClean || String(hydratedOrder.orderCode || '').trim().toUpperCase(),
        supplierCodeRef: resolvedCodeRef,
        primarySupplierCodeRef: resolvedCodeRef,
        supplierCodes: mergedCodes,
        ...(hydratedItems.length ? { items: hydratedItems } : {})
      };

      const primaryItem = hydratedItems.find(
        (it) => Boolean(String(it?.supplierCodeRef || '').trim() || (Array.isArray(it?.supplierCodes) && it.supplierCodes.length > 0))
      ) || hydratedItems[0] || null;
      const primaryItemId = String(primaryItem?.itemId || primaryItem?.id || '').trim();
      const hasSupplierCode = Boolean(resolvedCodeRef || mergedCodes.length > 0);

      if (kind === 'supplier-reply') {
        if (typeof emailMod?.openSupplierReplyModal === 'function') {
          const fallbackCodeItem = !primaryItem && hasSupplierCode
            ? {
              supplierName: String(hydratedOrder.primaryServiceName || hydratedOrder.orderName || '').trim(),
              supplierCodeRef: resolvedCodeRef,
              primarySupplierCodeRef: resolvedCodeRef,
              supplierCodes: mergedCodes
            }
            : null;
          emailMod.openSupplierReplyModal(ctx, {
            orderCode: hydratedOrder.orderCode,
            order: hydratedOrder,
            ...(hydratedItems.length ? { items: hydratedItems } : {}),
            ...(primaryItem ? { item: primaryItem } : (fallbackCodeItem ? { item: fallbackCodeItem } : {})),
            ...(primaryItemId ? { itemId: primaryItemId } : {}),
            supplierCodeRef: resolvedCodeRef,
            primarySupplierCodeRef: resolvedCodeRef,
            supplierCodes: mergedCodes,
            onUpdated: () => refreshList()
          });
          return;
        }
        ctx.onToast?.('Chức năng xem mail / phản hồi NCC đang tải, vui lòng thử lại.', 'warn');
        return;
      }
      if (kind === 'customer-code') {
        if (typeof emailMod?.openCustomerEmailModal === 'function') {
          emailMod.openCustomerEmailModal(ctx, {
            orderCode: hydratedOrder.orderCode,
            order: hydratedOrder,
            ...(hydratedItems.length ? { items: hydratedItems } : {}),
            ...(primaryItem ? { item: primaryItem } : {}),
            ...(primaryItemId ? { itemId: primaryItemId } : {}),
            supplierCodeRef: resolvedCodeRef,
            primarySupplierCodeRef: resolvedCodeRef,
            supplierCodes: mergedCodes,
            defaultMode: hasSupplierCode ? 'confirm' : 'initial',
            onSent: () => refreshList()
          });
          return;
        }
        ctx.onToast?.('Chức năng gửi CODE cho khách đang tải, vui lòng thử lại.', 'warn');
      }
    } catch (err) {
      ctx.onToast?.(err?.message || 'Không thể mở hộp thoại email cho đơn này.', 'error');
    }
  }

  function appendEmailModalMenuActions(menu, order) {
    if (roleFlags.isTaxAccountant || roleFlags.isPersonaReadOnly || order.isDeleted || order.status === 'deleted') {
      return;
    }
    const supReplyBtn = el(doc, 'button', 'tt-ol-action-item', 'Xem mail / Phản hồi NCC');
    supReplyBtn.type = 'button';
    supReplyBtn.setAttribute('role', 'menuitem');
    supReplyBtn.setAttribute('data-menu-action', 'open-supplier-reply-modal');
    supReplyBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      closeActionMenu();
      openEmailPreviewModalAction(order, 'supplier-reply');
    });
    menu.appendChild(supReplyBtn);

    if (order.status !== 'cancelled') {
      const custCodeBtn = el(doc, 'button', 'tt-ol-action-item', 'Gửi CODE cho khách');
      custCodeBtn.type = 'button';
      custCodeBtn.setAttribute('role', 'menuitem');
      custCodeBtn.setAttribute('data-menu-action', 'open-customer-email-modal');
      custCodeBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeActionMenu();
        openEmailPreviewModalAction(order, 'customer-code');
      });
      menu.appendChild(custCodeBtn);
    }
  }

  function openMorePopover(order, anchorBtn) {
    const alreadySame = openMenuEl && openMenuEl.getAttribute('data-menu-order') === order.orderCode;
    closeActionMenu();
    if (alreadySame) return;

    const menu = el(doc, 'div', `tt-ol-action-menu tt-ol-action-menu-portal${roleFlags.isPaymentAccountant ? ' tt-ol-kttt-menu' : ''}`);
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-menu-order', order.orderCode);

    // T29-M06 (img_15) + Thẻ 31 M07: KTTT payment-only 3-item menu on OTHER Sales' orders;
    // on KTTT's OWN order (G+AL=TRUE), allow full own-order actions (QR, VAT, schedule, documents)
    const isKtttOwnEditableOrder = Boolean(
      roleFlags.isPaymentAccountant
      && roleFlags.canPaymentAccEditOwnOrder
      && isOwnOrderForListActor(actor, order)
    );
    if (roleFlags.isPaymentAccountant && !isKtttOwnEditableOrder) {
      menu.setAttribute('data-kttt-menu', 'true');
      const mHead = el(doc, 'div', 'tt-ol-kttt-menu-head');
      mHead.append(
        el(doc, 'div', 'tt-ol-kttt-menu-title', 'Thao tác đơn'),
        el(doc, 'div', 'tt-ol-kttt-menu-code', order.orderCode)
      );
      menu.appendChild(mHead);

      for (const itemDef of KTTT_ORDER_MENU_ITEMS_UI) {
        const itemBtn = el(doc, 'button', 'tt-ol-action-item tt-ol-kttt-menu-item');
        itemBtn.type = 'button';
        itemBtn.setAttribute('role', 'menuitem');
        itemBtn.setAttribute('data-menu-action', itemDef.action);
        itemBtn.setAttribute('data-kttt-menu-item', itemDef.id);
        itemBtn.append(
          el(doc, 'strong', '', itemDef.label),
          el(doc, 'span', 'tt-ol-kttt-menu-item-sub', itemDef.sublabel)
        );
        itemBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          closeActionMenu();
          if (itemDef.id === 'schedule_payment') openListPaymentScheduleModal(order);
          else if (itemDef.id === 'propose_credit_offset') openListCreditOffsetModal(order);
          else if (itemDef.id === 'view_documents') openListDocumentsModal(order);
        });
        menu.appendChild(itemBtn);
      }

      menu.appendChild(el(doc, 'div', 'tt-ol-kttt-menu-foot', 'Chỉ hiển thị thao tác được cấp quyền.'));

      mountPortaledActionMenu(menu, anchorBtn);
      return;
    }

    const cancelDisplay = resolveOrderCancelDisplayState(order);

    // v6.11.62 (Thẻ 35 M35.15 IMG_09): KTTH & Founder popover menu
    // Exact order: Yêu cầu xuất VAT | Phiếu thu | Phiếu chi | (Tạo QR when active) | Hủy đơn <-> Hoàn hủy (burgundy)
    if (roleFlags.isKtthT35) {
      menu.classList.add('is-ktth-t35');
      menu.setAttribute('data-ktth-menu', 'true');

      const vatStateForMenu = resolveOrderVatBadgeState(order);
      const vatLabel = vatStateForMenu.variant === 'issued' ? 'Xem hóa đơn VAT' : 'Yêu cầu xuất VAT';
      const vatBtn = el(doc, 'button', 'tt-ol-action-item', vatLabel);
      vatBtn.type = 'button';
      vatBtn.setAttribute('role', 'menuitem');
      vatBtn.setAttribute('data-menu-action', 'request-vat');
      vatBtn.addEventListener('click', () => openVatForOrder(order));
      menu.appendChild(vatBtn);

      if (roleFlags.canShowActionMenu) {
        const receiptBtn = el(doc, 'button', 'tt-ol-action-item', 'Phiếu thu');
        receiptBtn.type = 'button';
        receiptBtn.setAttribute('role', 'menuitem');
        receiptBtn.setAttribute('data-menu-action', 'finance-receipt');
        receiptBtn.addEventListener('click', () => openFinanceDrawer(order, { tab: 'receipt' }));
        menu.appendChild(receiptBtn);

        const payBtn = el(doc, 'button', 'tt-ol-action-item', 'Phiếu chi');
        payBtn.type = 'button';
        payBtn.setAttribute('role', 'menuitem');
        payBtn.setAttribute('data-menu-action', 'finance-payment');
        payBtn.addEventListener('click', () => openFinanceDrawer(order, { tab: 'payment' }));
        menu.appendChild(payBtn);
      }

      if (!roleFlags.isPersonaReadOnly && order.status !== 'cancelled' && order.status !== 'deleted' && !order.isDeleted) {
        const qrEligibility = canOpenOrderPaymentQrUi(order, { allowOverRemaining: false });
        const qrMenuBtn = el(doc, 'button', 'tt-ol-action-item', 'Tạo QR');
        qrMenuBtn.type = 'button';
        qrMenuBtn.setAttribute('role', 'menuitem');
        qrMenuBtn.setAttribute('data-menu-action', 'open-payment-qr');
        qrMenuBtn.disabled = !qrEligibility.ok;
        qrMenuBtn.title = qrEligibility.ok
          ? `Tạo mã QR thanh toán cho đơn ${order.orderCode}`
          : qrEligibility.message;
        qrMenuBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          closeActionMenu();
          if (!qrEligibility.ok) {
            ctx.onToast?.(qrEligibility.message, 'warn');
            return;
          }
          try {
            const dataEnv = String(ctx?.bootstrap?.config?.activeDataEnv || order.dataEnv || 'pilot').toLowerCase();
            const bankAccounts = ctx?.bootstrap?.config?.financeLiveConfig?.bankAccounts
              || ctx?.bootstrap?.financeLiveConfig?.bankAccounts
              || [];
            openOrderPaymentQrModal({
              order,
              dataEnv,
              bankAccounts: Array.isArray(bankAccounts) ? bankAccounts : [],
              allowOverRemaining: false,
              opsClient: ctx.client,
              payerType: String(order.customerType || '').trim().toUpperCase() === 'CTV' ? 'CTV' : 'CUSTOMER',
              touchpoint: 'order_list',
              doc,
              onToast: ctx.onToast
            });
          } catch (err) {
            ctx.onToast?.(err?.message || 'Không thể mở hộp thoại Tạo QR.', 'error');
          }
        });
        menu.appendChild(qrMenuBtn);
      }

      appendEmailModalMenuActions(menu, order);

      if (order.status === 'cancelled' && !order.isDeleted) {
        if (roleFlags.canUncancelOrder) {
          const uncancelBtn = el(doc, 'button', 'tt-ol-action-item is-danger', 'Hoàn hủy');
          uncancelBtn.type = 'button';
          uncancelBtn.setAttribute('role', 'menuitem');
          uncancelBtn.setAttribute('data-menu-action', 'uncancel-order');
          uncancelBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            closeActionMenu();
            openUncancelOrderModal(order);
          });
          menu.appendChild(uncancelBtn);
        }
      } else if (!order.isDeleted && roleFlags.canDirectCancelOrder) {
        if (cancelDisplay.isPendingCancel) {
          const wdrBtn = el(doc, 'button', 'tt-ol-action-item', 'Rút yêu cầu hủy');
          wdrBtn.type = 'button';
          wdrBtn.setAttribute('role', 'menuitem');
          wdrBtn.setAttribute('data-menu-action', 'withdraw-cancel');
          wdrBtn.addEventListener('click', () => {
            closeActionMenu();
            handleListWithdrawCancel(order);
          });
          menu.appendChild(wdrBtn);
        }
        const cancelOrderBtn = el(doc, 'button', 'tt-ol-action-item is-danger', 'Hủy đơn');
        cancelOrderBtn.type = 'button';
        cancelOrderBtn.setAttribute('role', 'menuitem');
        cancelOrderBtn.setAttribute('data-menu-action', 'cancel-order');
        cancelOrderBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          closeActionMenu();
          openKtthCancelOrderModal(order);
        });
        menu.appendChild(cancelOrderBtn);
      }

      mountPortaledActionMenu(menu, anchorBtn);
      return;
    }

    // T30-M01: Unified "Tạo QR" entry point inside '...' popover for permitted roles (including KTTT on own order; hidden for Tax Accountant)
    if (!roleFlags.isTaxAccountant && (!roleFlags.isPaymentAccountant || isKtttOwnEditableOrder) && !roleFlags.isPersonaReadOnly && order.status !== 'cancelled' && order.status !== 'deleted' && !order.isDeleted) {
      if (isKtttOwnEditableOrder) {
        menu.setAttribute('data-own-order-actions', 'true');
      }
      const qrEligibility = canOpenOrderPaymentQrUi(order, { allowOverRemaining: false });
      const qrMenuBtn = el(doc, 'button', 'tt-ol-action-item', 'Tạo QR');
      qrMenuBtn.type = 'button';
      qrMenuBtn.setAttribute('role', 'menuitem');
      qrMenuBtn.setAttribute('data-menu-action', 'open-payment-qr');
      qrMenuBtn.disabled = !qrEligibility.ok;
      qrMenuBtn.title = qrEligibility.ok
        ? `Tạo mã QR thanh toán cho đơn ${order.orderCode}`
        : qrEligibility.message;
      qrMenuBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeActionMenu();
        if (!qrEligibility.ok) {
          ctx.onToast?.(qrEligibility.message, 'warn');
          return;
        }
        try {
          const dataEnv = String(ctx?.bootstrap?.config?.activeDataEnv || order.dataEnv || 'pilot').toLowerCase();
          const bankAccounts = ctx?.bootstrap?.config?.financeLiveConfig?.bankAccounts
            || ctx?.bootstrap?.financeLiveConfig?.bankAccounts
            || [];
          openOrderPaymentQrModal({
            order,
            dataEnv,
            bankAccounts: Array.isArray(bankAccounts) ? bankAccounts : [],
            allowOverRemaining: false,
            opsClient: ctx.client,
            payerType: String(order.customerType || '').trim().toUpperCase() === 'CTV' ? 'CTV' : 'CUSTOMER',
            touchpoint: 'order_list',
            doc,
            onToast: ctx.onToast
          });
        } catch (err) {
          ctx.onToast?.(err?.message || 'Không thể mở hộp thoại Tạo QR.', 'error');
        }
      });
      menu.appendChild(qrMenuBtn);
    }

    // IMPORTANT: Never repeat "Mở chi tiết đơn" inside '...' menu (clicking orderCode already opens Detail)
    if (order.status !== 'cancelled' && !order.isDeleted) {
      const vatStateForMenu = resolveOrderVatBadgeState(order);
      const vatLabel = vatStateForMenu.variant === 'issued'
        ? 'Xem hóa đơn VAT'
        : (roleFlags.isTaxAccountant && vatStateForMenu.visible ? 'Mở hồ sơ VAT' : 'Yêu cầu xuất VAT');
      const vatBtn = el(doc, 'button', 'tt-ol-action-item', vatLabel);
      vatBtn.type = 'button';
      vatBtn.setAttribute('role', 'menuitem');
      vatBtn.setAttribute('data-menu-action', 'request-vat');
      vatBtn.addEventListener('click', () => openVatForOrder(order));
      menu.appendChild(vatBtn);
    }

    if (!roleFlags.isPaymentAccountant || isKtttOwnEditableOrder) {
      appendEmailModalMenuActions(menu, order);
    }

    if (roleFlags.canShowActionMenu) {
      const finBtn = el(doc, 'button', 'tt-ol-action-item', 'Thu chi & Phiếu');
      finBtn.type = 'button';
      finBtn.setAttribute('role', 'menuitem');
      finBtn.setAttribute('data-menu-action', 'finance-drawer');
      finBtn.addEventListener('click', () => openFinanceDrawer(order));
      menu.appendChild(finBtn);
    }

    // T21-M11: Cancel request / Withdraw cancel inside '...' (Sales NEVER sees direct "Hủy đơn" or "Xóa"; Tax Accountant is read-only for order cancel)
    if (!roleFlags.isTaxAccountant && order.status !== 'cancelled' && !order.isDeleted && !roleFlags.isPersonaReadOnly) {
      if (cancelDisplay.isPendingCancel) {
        const wdrBtn = el(doc, 'button', 'tt-ol-action-item', 'Rút yêu cầu hủy');
        wdrBtn.type = 'button';
        wdrBtn.setAttribute('role', 'menuitem');
        wdrBtn.setAttribute('data-menu-action', 'withdraw-cancel');
        wdrBtn.addEventListener('click', () => {
          closeActionMenu();
          handleListWithdrawCancel(order);
        });
        menu.appendChild(wdrBtn);
      } else {
        const reqCancelBtn = el(doc, 'button', 'tt-ol-action-item is-danger', 'Yêu cầu hủy');
        reqCancelBtn.type = 'button';
        reqCancelBtn.setAttribute('role', 'menuitem');
        reqCancelBtn.setAttribute('data-menu-action', 'request-cancel');
        reqCancelBtn.addEventListener('click', () => {
          closeActionMenu();
          openListRequestCancelModal(order);
        });
        menu.appendChild(reqCancelBtn);
      }
    }

    // #7.1: Soft-delete is NEVER shown inside the regular row action menu (Admin-only cleanup zone only).

    mountPortaledActionMenu(menu, anchorBtn);
  }

  function buildMoreButton(order, { horizontal = false } = {}) {
    const wrap = el(doc, 'div', 'tt-ol-more-wrap');
    const btn = el(doc, 'button', `tt-ol-more-btn${horizontal ? ' is-ktth-more' : ''}`);
    btn.type = 'button';
    btn.setAttribute('aria-label', `Thao tác đơn ${order.orderCode}`);
    btn.setAttribute('title', 'VAT, Phiếu thu/chi và thao tác theo quyền');
    btn.appendChild(createSvgIcon(doc, horizontal ? 'more-h' : 'more'));
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openMorePopover(order, btn);
    });
    wrap.appendChild(btn);
    return wrap;
  }

  function buildStatusBadge(status, { compactDesktop = false } = {}) {
    const meta = STATUS_META[status] || STATUS_META.draft_unsent;
    let label = meta.label;
    if (status === 'cancelled') {
      label = 'ĐÃ HỦY';
    } else if (status === 'partially_cancelled') {
      label = 'HỦY MỘT PHẦN';
    } else if (compactDesktop && status === 'confirmed') {
      label = 'Đã gửi';
    } else if (compactDesktop && status === 'completed') {
      label = 'Hoàn thành';
    } else if (compactDesktop && status === 'send_error') {
      label = 'Gửi lỗi';
    }
    const badge = el(doc, 'span', `tt-ol-badge ${meta.cls}`, label);
    if (compactDesktop && meta.label !== label) {
      badge.title = meta.label;
    }
    if (status === 'cancelled') {
      badge.setAttribute('data-cancel-badge', 'cancelled');
      badge.style.background = '#FEE2E2';
      badge.style.color = '#B91C1C';
      badge.style.border = '1px solid #DC2626';
      badge.style.fontWeight = '700';
    } else if (status === 'partially_cancelled') {
      badge.setAttribute('data-cancel-badge', 'partially_cancelled');
      badge.style.background = '#FFEDD5';
      badge.style.color = '#C2410C';
      badge.style.border = '1px solid #F97316';
      badge.style.fontWeight = '700';
    }
    return badge;
  }

  function buildCancelPendingBadge(order) {
    const cancelDisplay = resolveOrderCancelDisplayState(order);
    if (!cancelDisplay.isPendingCancel) return null;
    const badge = el(doc, 'span', 'tt-ol-badge tt-ol-badge-cancel-pending', cancelDisplay.badgeLabel);
    badge.setAttribute('data-cancel-badge', 'pending_approval');
    badge.style.background = '#FEF3C7';
    badge.style.color = '#B45309';
    badge.style.border = '1px solid #F59E0B';
    badge.style.fontWeight = '700';
    return badge;
  }

  function buildAccountingNoteIcon(order) {
    const hasNote = order?.hasAccountingNote === true || String(order?.accountingNote || '').trim() !== '';
    if (!hasNote) return null;
    const tip = 'Có ghi chú cho kế toán';
    const badge = el(doc, 'span', 'tt-ol-accounting-note-icon');
    badge.setAttribute('data-has-accounting-note', 'true');
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', tip);
    badge.setAttribute('title', tip);
    badge.style.display = 'inline-flex';
    badge.style.alignItems = 'center';
    badge.style.justifyContent = 'center';
    badge.style.width = '24px';
    badge.style.height = '24px';
    badge.style.borderRadius = '7px';
    badge.style.background = '#ECFDF5';
    badge.style.color = '#065F46';
    badge.style.border = '1px solid #A7F3D0';
    badge.style.verticalAlign = 'middle';
    badge.appendChild(createSvgIcon(doc, 'accounting-note'));
    return badge;
  }

  function buildLockIconIndicator(order) {
    if (order?.isLocked !== true) return null;
    const tip = 'Đơn đã khóa — chỉ Kế toán có quyền Mở khóa mới sửa được';
    const wrap = el(doc, 'span', 'tt-ol-lock-icon');
    wrap.setAttribute('data-order-locked', 'true');
    wrap.setAttribute('role', 'img');
    wrap.setAttribute('aria-label', tip);
    wrap.setAttribute('title', tip);
    // Exact M04-02..04 spec: 30x30px, background #FFF4D5, stroke #AE7200, border-radius 9px, ZERO "Đã khóa" text
    wrap.style.display = 'inline-flex';
    wrap.style.alignItems = 'center';
    wrap.style.justifyContent = 'center';
    wrap.style.width = '30px';
    wrap.style.height = '30px';
    wrap.style.borderRadius = '9px';
    wrap.style.background = '#FFF4D5';
    wrap.style.color = '#AE7200';
    wrap.style.border = '1px solid #F3D998';
    wrap.style.verticalAlign = 'middle';
    wrap.appendChild(createSvgIcon(doc, 'lock'));
    return wrap;
  }

  function buildAdminSoftDeleteZone(ordersList) {
    if (!roleFlags.canAdminSoftDelete) return null;
    const eligible = (Array.isArray(ordersList) ? ordersList : []).filter(isAdminSoftDeleteEligible);
    const details = el(doc, 'details', 'tt-ol-admin-cleanup-zone');
    details.setAttribute('data-admin-soft-delete-zone', 'true');
    details.style.marginTop = '16px';
    details.style.padding = '12px 14px';
    details.style.border = '1px dashed #FDA4AF';
    details.style.borderRadius = '12px';
    details.style.background = '#FFF1F2';

    const summary = el(
      doc,
      'summary',
      'tt-ol-admin-cleanup-summary',
      `Khu vực dọn đơn nháp (Chỉ Admin) · ${eligible.length} đơn đủ điều kiện xóa mềm`
    );
    summary.style.cursor = 'pointer';
    summary.style.fontWeight = '700';
    summary.style.fontSize = '13px';
    summary.style.color = '#9F1239';
    details.appendChild(summary);

    const hint = el(
      doc,
      'p',
      'tt-ol-meta-hint',
      'Chỉ cho phép xóa mềm đơn nháp chưa có CODE NCC và chưa phát sinh thu/chi. Đơn đã có CODE hoặc có thanh toán phải đi quy trình Yêu cầu hủy / Duyệt hủy.'
    );
    hint.style.margin = '8px 0';
    details.appendChild(hint);

    if (eligible.length === 0) {
      details.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Không có đơn nháp nào đủ điều kiện xóa mềm trong danh sách hiện tại.'));
      return details;
    }

    const list = el(doc, 'div', 'tt-ol-admin-cleanup-list');
    list.style.display = 'flex';
    list.style.flexDirection = 'column';
    list.style.gap = '6px';
    for (const ord of eligible) {
      const row = el(doc, 'div', 'tt-ol-admin-cleanup-row');
      row.setAttribute('data-admin-cleanup-order', ord.orderCode);
      row.style.display = 'flex';
      row.style.alignItems = 'center';
      row.style.justifyContent = 'space-between';
      row.style.gap = '8px';
      row.style.padding = '6px 10px';
      row.style.background = '#FFFFFF';
      row.style.border = '1px solid #FECDD3';
      row.style.borderRadius = '8px';

      const info = el(
        doc,
        'span',
        '',
        `${ord.orderCode} · ${ord.orderName || ord.primaryServiceName || 'Đơn nháp'} · ${resolveCustomerLineText(ord)}`
      );
      info.style.fontSize = '13px';
      const delBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm is-danger', 'Xóa mềm đơn nháp');
      delBtn.type = 'button';
      delBtn.setAttribute('data-action', 'admin-soft-delete');
      delBtn.setAttribute('data-order-code', ord.orderCode);
      delBtn.addEventListener('click', () => openDeleteActionModal(ord, 'confirm'));
      row.append(info, delBtn);
      list.appendChild(row);
    }
    details.appendChild(list);
    return details;
  }

  function buildEditRequestBadge(order) {
    const st = String(order?.editRequestState || '').toLowerCase();
    if (st === 'open') {
      const b = el(doc, 'span', 'tt-ol-tag-edit-req is-open', 'Cần sửa');
      b.setAttribute('data-edit-req', 'open');
      return b;
    }
    if (st === 'submitted_recheck') {
      const b = el(doc, 'span', 'tt-ol-tag-edit-req is-recheck', 'Chờ kiểm lại');
      b.setAttribute('data-edit-req', 'submitted_recheck');
      return b;
    }
    return null;
  }

  function buildCommentOrEditPill(order, { desktop = false } = {}) {
    const editSt = String(order?.editRequestState || '').toLowerCase();
    const commentState = resolveOrderCommentBadgeState(order);
    const commentCount = commentState.commentCount;
    const openReqCount = commentState.openReqCount;

    if (desktop) {
      const btn = el(
        doc,
        'button',
        `tt-ol-comment-link${commentState.hasNewComment ? ' is-has-new-comment' : ''}`
      );
      btn.type = 'button';
      btn.setAttribute('data-action', 'open-order-comments');
      btn.appendChild(createSvgIcon(doc, 'comment'));
      if (commentState.hasNewComment) {
        btn.setAttribute('data-has-new-comment', 'true');
        btn.setAttribute('data-unread-comments', String(commentState.unreadCount));
        btn.appendChild(el(doc, 'span', 'tt-ol-comment-dot'));
      }
      btn.appendChild(el(doc, 'span', '', 'Bình luận'));
      if (commentState.badgeText) {
        const cntEl = el(doc, 'span', 'tt-ol-comment-count', commentState.badgeText);
        cntEl.setAttribute('data-comment-badge', 'true');
        btn.appendChild(cntEl);
      }
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openOrderCommentsModal(order, btn);
      });
      return btn;
    }

    // Mobile pills strictly matching IMG_13 + M11.08 unread badge:
    if (roleFlags.roleKind === 'accountant') {
      const count = commentState.displayCount;
      const btn = el(
        doc,
        'button',
        `tt-ol-pill-comment is-rose${commentState.hasNewComment ? ' is-has-new-comment' : ''}`
      );
      btn.type = 'button';
      btn.setAttribute('data-action', 'open-order-comments');
      if (commentState.hasNewComment) {
        btn.setAttribute('data-has-new-comment', 'true');
        btn.appendChild(el(doc, 'span', 'tt-ol-comment-dot'));
      }
      btn.appendChild(el(doc, 'span', '', count > 0 ? `Bình luận \u00b7 ${count}` : 'Bình luận'));
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openOrderCommentsModal(order, btn);
      });
      return btn;
    }

    if (editSt === 'open' || openReqCount > 0) {
      const count = openReqCount > 0 ? openReqCount : 1;
      const btn = el(doc, 'button', 'tt-ol-pill-comment is-rose is-has-new-comment', `Cần sửa \u00b7 ${count}`);
      btn.type = 'button';
      btn.setAttribute('data-edit-req', 'open');
      btn.setAttribute('data-has-new-comment', 'true');
      btn.setAttribute('data-action', 'open-order-comments');
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openOrderCommentsModal(order, btn);
      });
      return btn;
    }

    if (editSt === 'submitted_recheck') {
      const btn = el(doc, 'button', 'tt-ol-pill-comment is-amber', 'Chờ kiểm lại');
      btn.type = 'button';
      btn.setAttribute('data-edit-req', 'submitted_recheck');
      btn.setAttribute('data-action', 'open-order-comments');
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openOrderCommentsModal(order, btn);
      });
      return btn;
    }

    if (commentState.hasNewComment || commentCount > 0) {
      const label = commentState.displayCount > 0 ? `Bình luận \u00b7 ${commentState.displayCount}` : 'Bình luận mới';
      const btn = el(
        doc,
        'button',
        `tt-ol-pill-comment ${commentState.hasUnread ? 'is-rose' : 'is-muted'} is-has-new-comment`
      );
      btn.type = 'button';
      btn.setAttribute('data-action', 'open-order-comments');
      btn.setAttribute('data-has-new-comment', 'true');
      btn.appendChild(el(doc, 'span', 'tt-ol-comment-dot'));
      btn.appendChild(el(doc, 'span', '', label));
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openOrderCommentsModal(order, btn);
      });
      return btn;
    }

    // v6.11.65 (Item #4): Mobile Sales / Manager ALWAYS see & click Bình luận even when commentCount === 0
    if (
      roleFlags.isSalesOnly
      || roleFlags.roleKind === 'sales'
      || roleFlags.roleKind === 'manager'
      || roleFlags.isManager
    ) {
      const btn = el(doc, 'button', 'tt-ol-pill-comment is-muted');
      btn.type = 'button';
      btn.setAttribute('data-action', 'open-order-comments');
      btn.appendChild(el(doc, 'span', '', 'Bình luận'));
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openOrderCommentsModal(order, btn);
      });
      return btn;
    }

    return null;
  }

  function buildMobileFinRow(label, valueText, highlightCls = '') {
    const row = el(doc, 'div', `tt-ol-mfin-row${highlightCls ? ` ${highlightCls}` : ''}`);
    row.appendChild(el(doc, 'span', 'tt-ol-mfin-k', label));
    row.appendChild(el(doc, 'span', 'tt-ol-mfin-v', valueText));
    return row;
  }

  function buildKtthCommentButton(order) {
    const commentState = resolveOrderCommentBadgeState(order);
    const count = commentState.displayCount;
    const btn = el(
      doc,
      'button',
      `tt-ol-ktth-comment-btn${commentState.hasNewComment ? ' is-has-new-comment' : ''}`
    );
    btn.type = 'button';
    btn.setAttribute('data-action', 'open-order-comments');
    if (commentState.hasNewComment) {
      btn.setAttribute('data-has-new-comment', 'true');
      btn.setAttribute('data-unread-comments', String(commentState.unreadCount));
    }
    btn.appendChild(el(doc, 'span', '', 'Bình luận'));
    if (count > 0) {
      const cntEl = el(doc, 'span', 'tt-ol-ktth-comment-count', String(count));
      cntEl.setAttribute('data-comment-badge', 'true');
      btn.appendChild(cntEl);
    }
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openOrderCommentsModal(order, btn);
    });
    return btn;
  }

  function buildKtthT35MobileCard(order) {
    const meta = STATUS_META[order.status] || STATUS_META.draft_unsent;
    const cancelDisplay = resolveOrderCancelDisplayState(order);
    const isCancelBorder = isOrderCancelledOrPartial(order);
    const extraCancelCls = cancelDisplay.rowClass ? ` ${cancelDisplay.rowClass}` : '';
    const card = el(doc, 'article', `tt-ol-card is-ktth-t35 ${meta.cls}${isCancelBorder ? ' tt-ops-card-cancelled' : ''}${extraCancelCls}`);
    card.setAttribute('data-order-code', order.orderCode);
    card.setAttribute('data-layout-mode', 'ktth_t35');
    if (cancelDisplay.isApprovedCancelled) {
      card.style.background = '#FEF2F2';
      card.style.borderLeft = '3px solid #9F1239';
    } else if (cancelDisplay.isPendingCancel) {
      card.style.background = '#FFFBEB';
      card.style.borderLeft = '3px solid #D97706';
    } else if (cancelDisplay.isPartialCancelled) {
      card.style.background = '#FFF7ED';
      card.style.borderLeft = '3px solid #9F1239';
    }

    // Row 1 (IMG_08): Left = OrderCode + Copy + Gold Lock (if locked) + VAT button; Right = Khóa đơn / Mở khóa + ...
    const top = el(doc, 'div', 'tt-ol-card-top tt-ol-ktth-card-top');
    const topLeft = el(doc, 'div', 'tt-ol-card-top-left');
    topLeft.appendChild(buildOrderCodeButton(order));
    const lockInd = buildLockIconIndicator(order);
    if (lockInd) topLeft.appendChild(lockInd);
    const vatBadgeMobCode = buildVatBadge(order);
    if (vatBadgeMobCode) topLeft.appendChild(vatBadgeMobCode);
    if (order.allotmentTag) {
      topLeft.appendChild(el(doc, 'span', 'tt-ol-tag-allotment', 'Quỹ ôm'));
    }
    const accNoteInd = buildAccountingNoteIcon(order);
    if (accNoteInd) topLeft.appendChild(accNoteInd);

    const topRight = el(doc, 'div', 'tt-ol-ktth-card-top-right');
    const lockBtn = buildLockToggleButton(order);
    if (lockBtn) topRight.appendChild(lockBtn);
    topRight.appendChild(buildMoreButton(order, { horizontal: true }));
    top.append(topLeft, topRight);
    card.appendChild(top);

    // Row 2: Hotel / Service name
    const svcBase = order.orderName || order.primaryServiceName || 'Dịch vụ chưa cập nhật';
    const titleText = order.itemCount > 1 && !order.orderName ? `${svcBase} (+${order.itemCount - 1})` : svcBase;
    card.appendChild(el(doc, 'h2', 'tt-ol-service-name tt-ol-ktth-service-name', titleText));

    // Row 3: Customer/CTV (left) + Office · Sales (right)
    const partyRow = el(doc, 'div', 'tt-ol-party-row tt-ol-ktth-party-row');
    const custText = resolveCustomerLineText(order).replace(' \u00b7 ', ': ');
    const bookedVi = formatViDateFull(order.bookedDate);
    const leftMeta = el(doc, 'div', 'tt-ol-party-guest');
    leftMeta.appendChild(el(doc, 'span', '', custText));
    if (bookedVi) {
      leftMeta.appendChild(el(doc, 'span', 'tt-ol-ktth-booked-inline', ` \u00b7 Đặt ${bookedVi}`));
    }
    partyRow.appendChild(leftMeta);

    const officeText = formatOfficeDisplay(order.branch, order.branchCode, order);
    const staffText = resolveStaffDisplayName(order);
    const nvptCompact = [officeText, staffText].filter(Boolean).join(' \u00b7 ') || 'Chưa phân công';
    const officeSales = el(doc, 'span', 'tt-ol-party-staff', nvptCompact);
    officeSales.setAttribute('data-office-sales', '1');
    partyRow.appendChild(officeSales);
    card.appendChild(partyRow);

    // Row 4: Mint customerSource pill (ONLY when non-empty; legacy empty renders nothing)
    const srcLine = buildCustomerSourceLine(order, { extraClass: 'is-ktth-mobile' });
    if (srcLine) card.appendChild(srcLine);

    // Row 5 (IMG_08): Soft pink stay + CODE + Sửa › box
    const stayBox = el(doc, 'div', 'tt-ol-ktth-stay-box');
    const stayRange = resolveHotelStayRange(order);
    const inFull = formatViDateFull(stayRange.checkIn);
    const outFull = formatViDateFull(stayRange.checkOut);
    const svcFull = formatViDateFull(stayRange.serviceDate);
    const stayTop = el(doc, 'div', 'tt-ol-ktth-stay-top');
    if (inFull || outFull) {
      stayTop.appendChild(el(doc, 'span', 'tt-ol-ktth-stay-date', inFull ? `Nhận ${inFull}` : 'Nhận \u2014'));
      stayTop.appendChild(el(doc, 'span', 'tt-ol-ktth-stay-date', outFull ? `Trả ${outFull}` : 'Trả \u2014'));
    } else if (svcFull) {
      stayTop.appendChild(el(doc, 'span', 'tt-ol-ktth-stay-date', `Ngày dùng ${svcFull}`));
    } else {
      const missStay = el(doc, 'span', 'ops-missing-date-badge', 'Thiếu ngày ở');
      missStay.setAttribute('data-missing-date', 'stay');
      stayTop.appendChild(missStay);
    }
    stayBox.appendChild(stayTop);

    const stayBot = el(doc, 'div', 'tt-ol-ktth-stay-bot');
    stayBot.appendChild(buildQuickCodeControl(order, { ktthStyle: true }));
    const editLink = el(doc, 'button', 'tt-ol-ktth-edit-link', 'Sửa \u203a');
    editLink.type = 'button';
    editLink.setAttribute('data-action', 'open-order-edit');
    editLink.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openOrderDetail(order.orderCode);
    });
    stayBot.appendChild(editLink);
    stayBox.appendChild(stayBot);
    card.appendChild(stayBox);

    // Row 6 (IMG_08): 4x2 Compact Financial Grid (Phải thu | Đã thu | Còn phải thu | Phải chi / Đã chi | Còn phải chi | LN dự kiến | LN thực tế)
    const isPendingPrice = order.pricingStatus === 'PENDING_PRICE' || order.isPendingPrice === true;
    const isMissingNet = Number(order.netMissingCount || 0) > 0 || order.hasCompleteNet === false || isOrderMissingNetLocal(order);
    const profitInfo = resolveOrderProfit(order);
    const realizedInfo = resolveOrderRealizedProfit(order);
    const remPay = resolveOrderRemainingPayable(order);

    const grid4x2 = el(doc, 'div', 'tt-ol-ktth-mfin-grid');
    grid4x2.setAttribute('data-ktth-mobile-grid', '4x2');
    const addCell = (label, value, { key = '', accent = false, muted = false } = {}) => {
      const cell = el(doc, 'div', 'tt-ol-ktth-mfin-cell');
      if (key) cell.setAttribute('data-fin-cell', key);
      cell.appendChild(el(doc, 'span', 'tt-ol-ktth-mfin-k', label));
      const vCls = `tt-ol-ktth-mfin-v${accent ? ' is-accent' : ''}${muted ? ' is-muted' : ''}`;
      cell.appendChild(el(doc, 'span', vCls, value));
      grid4x2.appendChild(cell);
    };

    addCell('Phải thu', isPendingPrice ? 'Chờ giá bán' : formatNumberDot(order.totalReceivable), { key: 'total_receivable', muted: isPendingPrice });
    addCell('Đã thu', formatNumberDot(order.actualReceived), { key: 'actual_received' });
    addCell('Còn phải thu', isPendingPrice ? '\u2014' : formatNumberDot(order.remainingReceivable), { key: 'remaining_receivable', accent: !isPendingPrice, muted: isPendingPrice });
    addCell('Phải chi', isMissingNet ? 'Chờ NET' : formatNumberDot(order.totalPayable), { key: 'total_payable', muted: isMissingNet });

    addCell('Đã chi', formatNumberDot(order.actualPaid || 0), { key: 'actual_paid' });
    addCell('Còn phải chi', isMissingNet ? '\u2014' : formatNumberDot(remPay), { key: 'remaining_payable', accent: !isMissingNet, muted: isMissingNet });
    const expProfDash = profitInfo.isPendingPrice || profitInfo.isMissing || profitInfo.value === null;
    addCell('LN dự kiến', expProfDash ? '\u2014' : formatNumberDot(profitInfo.value), { key: 'expected_profit', accent: !expProfDash, muted: expProfDash });
    addCell('LN thực tế', realizedInfo.isAvailable ? realizedInfo.display : '\u2014', { key: 'realized_profit', accent: realizedInfo.isAvailable, muted: !realizedInfo.isAvailable });
    card.appendChild(grid4x2);
    const ktthPayerName = String(order.payerNamesLabel || order.payerEntityDisplay || '').trim();
    if (Number(order.actualReceived || 0) > 0 && ktthPayerName) {
      const payerLine = el(doc, 'div', 'tt-ol-mfin-payer-line', `Người chuyển: ${ktthPayerName}`);
      payerLine.setAttribute('data-fin-payer', '1');
      payerLine.setAttribute('data-payer-name', ktthPayerName);
      payerLine.title = `Người chuyển: ${ktthPayerName}`;
      card.appendChild(payerLine);
    }

    // Row 7: Commission status pill + Cancel / QR badges
    const footArea = el(doc, 'div', 'tt-ol-card-foot-area tt-ol-ktth-card-foot');
    const badgesRow = el(doc, 'div', 'tt-ol-card-badges');
    const commBadge = buildCommissionStatusBadge(order);
    if (commBadge) badgesRow.appendChild(commBadge);
    if (cancelDisplay.isApprovedCancelled || cancelDisplay.isPartialCancelled) {
      badgesRow.appendChild(buildStatusBadge(order.status));
    }
    const cancelPendingBadge = buildCancelPendingBadge(order);
    if (cancelPendingBadge) badgesRow.appendChild(cancelPendingBadge);
    const qrBadgeMob = buildQrBadge(order);
    if (qrBadgeMob) badgesRow.appendChild(qrBadgeMob);
    if (badgesRow.childNodes.length > 0) footArea.appendChild(badgesRow);

    // Row 8 (IMG_08): Bottom 3-button row: [Duyệt] [Không duyệt] | [Bình luận N]
    const actRow = el(doc, 'div', 'tt-ol-ktth-card-actions');
    const commActions = buildCommissionActionButtons(order, { desktop: true });
    if (commActions) actRow.appendChild(commActions);
    actRow.appendChild(buildKtthCommentButton(order));
    footArea.appendChild(actRow);

    card.appendChild(footArea);
    return card;
  }

  function buildMobileCard(order) {
    if (roleFlags.isKtthT35) {
      return buildKtthT35MobileCard(order);
    }
    const meta = STATUS_META[order.status] || STATUS_META.draft_unsent;
    const cancelDisplay = resolveOrderCancelDisplayState(order);
    const isCancelBorder = isOrderCancelledOrPartial(order);
    const extraCancelCls = cancelDisplay.rowClass ? ` ${cancelDisplay.rowClass}` : '';
    const card = el(doc, 'article', `tt-ol-card ${meta.cls}${isCancelBorder ? ' tt-ops-card-cancelled' : ''}${extraCancelCls}`);
    card.setAttribute('data-order-code', order.orderCode);
    if (cancelDisplay.isApprovedCancelled) {
      card.style.background = '#FEF2F2';
      card.style.borderLeft = '3px solid #9F1239';
    } else if (cancelDisplay.isPendingCancel) {
      card.style.background = '#FFFBEB';
      card.style.borderLeft = '3px solid #D97706';
    } else if (cancelDisplay.isPartialCancelled) {
      card.style.background = '#FFF7ED';
      card.style.borderLeft = '3px solid #9F1239';
    }

    // Row 1: Order Code + VAT Badge (immediately next to order code) + optional Quỹ ôm / Locked Icon + ... button
    const top = el(doc, 'div', 'tt-ol-card-top');
    const topLeft = el(doc, 'div', 'tt-ol-card-top-left');
    topLeft.appendChild(buildOrderCodeButton(order));
    const vatBadgeMobCode = buildVatBadge(order);
    if (vatBadgeMobCode) {
      topLeft.appendChild(vatBadgeMobCode);
    }
    if (order.allotmentTag) {
      topLeft.appendChild(el(doc, 'span', 'tt-ol-tag-allotment', 'Quỹ ôm'));
    }
    const lockInd = buildLockIconIndicator(order);
    if (lockInd) {
      topLeft.appendChild(lockInd);
    }
    const accNoteInd = buildAccountingNoteIcon(order);
    if (accNoteInd) {
      topLeft.appendChild(accNoteInd);
    }
    top.appendChild(topLeft);
    top.appendChild(buildMoreButton(order));
    card.appendChild(top);

    // Row 2: Order / primary service title
    const svcBaseMob = order.orderName || order.primaryServiceName || 'Dịch vụ chưa cập nhật';
    const titleText = order.itemCount > 1 && !order.orderName ? `${svcBaseMob} (+${order.itemCount - 1})` : svcBaseMob;
    card.appendChild(el(doc, 'h2', 'tt-ol-service-name', titleText));

    // Row 3: Customer/CTV (left) + Office - Sales (right, hidden for Sales; NO "NVPT")
    const partyRow = el(doc, 'div', 'tt-ol-party-row');
    partyRow.appendChild(el(doc, 'span', 'tt-ol-party-guest', resolveCustomerLineText(order)));
    if (!roleFlags.isSalesOnly) {
      const officeSales = el(doc, 'span', 'tt-ol-party-staff', formatOfficeSalesDisplay(order));
      officeSales.setAttribute('data-office-sales', '1');
      partyRow.appendChild(officeSales);
    }
    card.appendChild(partyRow);

    // M35.15 / M35.17: Show customerSource mint pill below guest/CTV line ONLY when order has a source (Sales keeps 100% approved layout!)
    const mobSrcLine = buildCustomerSourceLine(order);
    if (mobSrcLine) card.appendChild(mobSrcLine);

    // Row 4: Original Stay / Service Date Range & Missing Booking/Stay Date badges (T22-M01G: ZERO note parsing!)
    const stayRange = resolveHotelStayRange(order);
    const inFull = formatViDateFull(stayRange.checkIn);
    const outFull = formatViDateFull(stayRange.checkOut);
    const svcFull = formatViDateFull(stayRange.serviceDate);
    const dateLine = el(doc, 'div', 'tt-ol-stay-line');
    if (inFull && outFull) {
      dateLine.appendChild(el(doc, 'span', 'tt-ol-stay-lbl', 'Nhận'));
      dateLine.appendChild(el(doc, 'strong', 'tt-ol-stay-val', inFull));
      dateLine.appendChild(el(doc, 'span', 'tt-ol-stay-arrow', '\u2192'));
      dateLine.appendChild(el(doc, 'span', 'tt-ol-stay-lbl', 'Trả'));
      dateLine.appendChild(el(doc, 'strong', 'tt-ol-stay-val', outFull));
    } else if (inFull || svcFull) {
      dateLine.appendChild(el(doc, 'span', 'tt-ol-stay-lbl', 'Ngày dùng'));
      dateLine.appendChild(el(doc, 'strong', 'tt-ol-stay-val', inFull || svcFull));
    } else if (outFull) {
      dateLine.appendChild(el(doc, 'span', 'tt-ol-stay-lbl', 'Trả'));
      dateLine.appendChild(el(doc, 'strong', 'tt-ol-stay-val', outFull));
    } else {
      const missStay = el(doc, 'span', 'ops-missing-date-badge', 'Thiếu ngày ở');
      missStay.setAttribute('data-missing-date', 'stay');
      dateLine.appendChild(missStay);
    }
    if (!order.bookedDate) {
      const missBook = el(doc, 'span', 'ops-missing-date-badge', 'Thiếu ngày đặt');
      missBook.setAttribute('data-missing-date', 'booking');
      dateLine.appendChild(missBook);
    }
    card.appendChild(dateLine);

    // Row 5: Dedicated clickable CODE control (T21-M10)
    const codeRow = el(doc, 'div', 'tt-ol-code-row-mobile');
    codeRow.appendChild(buildQuickCodeControl(order));
    const secondaryText = order.secondaryServiceLabel
      || (order.itemCount > 1 ? `+${order.itemCount - 1} dịch vụ` : '');
    if (secondaryText) {
      codeRow.appendChild(el(doc, 'span', 'tt-ol-secondary-svc', secondaryText));
    }
    card.appendChild(codeRow);

    // Row 6: Clean 2-column financial grid (NO "/" concatenation, role-specific per IMG_13, T22-M04 PENDING_PRICE)
    const isPendingPrice = order.pricingStatus === 'PENDING_PRICE' || order.isPendingPrice === true;
    const profitInfo = resolveOrderProfit(order);
    const profitText = profitInfo.isPendingPrice
      ? 'Chờ giá bán'
      : (profitInfo.isMissing ? 'Chờ NET' : formatVnd(profitInfo.value));
    const recDisplayText = isPendingPrice ? 'Chờ giá bán' : formatVnd(order.totalReceivable);
    const remDisplayText = isPendingPrice ? 'Chờ bổ sung giá' : formatVnd(order.remainingReceivable);
    const finGrid = el(doc, 'div', 'tt-ol-mfin-grid');
    const colLeft = el(doc, 'div', 'tt-ol-mfin-col');
    const colRight = el(doc, 'div', 'tt-ol-mfin-col');

    const appendMobilePayerLine = (container, ord) => {
      const payerName = String(ord?.payerNamesLabel || ord?.payerEntityDisplay || '').trim();
      if (!(Number(ord?.actualReceived || 0) > 0 && payerName)) return;
      const payerLine = el(doc, 'div', 'tt-ol-mfin-payer-line', `Người chuyển: ${payerName}`);
      payerLine.setAttribute('data-fin-payer', '1');
      payerLine.setAttribute('data-payer-name', payerName);
      payerLine.title = `Người chuyển: ${payerName}`;
      container.appendChild(payerLine);
    };

    const isOwnOrderPaymentAcc = Boolean(
      roleFlags.isPaymentAccountant
      && roleFlags.canPaymentAccEditOwnOrder
      && isOwnOrderForListActor(actor, order)
    );
    if (roleFlags.isTaxAccountant) {
      const totalRecRow = buildMobileFinRow(
        'Tổng thu khách',
        recDisplayText,
        isPendingPrice ? 'is-muted' : 'is-bold'
      );
      totalRecRow.setAttribute('data-tax-total-receivable', '1');
      const totalRecVal = totalRecRow.querySelector('.tt-ol-mfin-v');
      if (totalRecVal && !isPendingPrice) totalRecVal.style.fontWeight = '800';
      colLeft.appendChild(totalRecRow);
      colLeft.appendChild(buildMobileFinRow('Đã thu', formatVnd(order.actualReceived)));
      colLeft.appendChild(buildMobileFinRow('Còn thu', remDisplayText, isPendingPrice ? 'is-muted' : ''));
      if (order.paymentSourcesLabel) {
        const srcRow = buildMobileFinRow('Nguồn thu', order.paymentSourcesLabel);
        srcRow.setAttribute('data-tax-payment-sources', '1');
        colRight.appendChild(srcRow);
      }
      if (order.payerNamesLabel) {
        const payerRow = buildMobileFinRow('Người chuyển', order.payerNamesLabel);
        payerRow.setAttribute('data-tax-payer-names', '1');
        colRight.appendChild(payerRow);
      }
      if (order.requestedInvoiceAmount !== null && order.requestedInvoiceAmount !== undefined) {
        colRight.appendChild(buildMobileFinRow('Tiền yêu cầu VAT', formatVnd(order.requestedInvoiceAmount)));
      }
    } else if (roleFlags.isPaymentAccountant) {
      const remPay = resolveOrderRemainingPayable(order);
      const dueInfo = resolvePaymentDueDisplay(order);
      colLeft.appendChild(buildMobileFinRow('Đã thu', formatVnd(order.actualReceived)));
      appendMobilePayerLine(colLeft, order);
      colLeft.appendChild(buildMobileFinRow('Đã chi', formatVnd(order.actualPaid || 0)));
      colLeft.appendChild(buildMobileFinRow(
        'Còn phải trả',
        formatVnd(remPay),
        remPay > 0 ? 'is-emphasis-brand' : 'is-bold'
      ));
      colRight.appendChild(buildMobileFinRow('Phải thu', recDisplayText, isPendingPrice ? 'is-muted' : ''));
      colRight.appendChild(buildMobileFinRow('Phải trả NCC', formatVnd(order.totalPayable)));
      colRight.appendChild(buildMobileFinRow('Hạn thanh toán', `${dueInfo.dateText} · ${dueInfo.label}`));
      if (isOwnOrderPaymentAcc) {
        const ownProfRow = buildMobileFinRow('LN đơn của tôi', profitText, (profitInfo.isMissing || profitInfo.isPendingPrice) ? 'is-muted' : 'is-emphasis-brand');
        ownProfRow.setAttribute('data-own-order-profit', 'true');
        colRight.appendChild(ownProfRow);
      }
    } else if (roleFlags.roleKind === 'accountant') {
      colLeft.appendChild(buildMobileFinRow('Đã thu', formatVnd(order.actualReceived)));
      appendMobilePayerLine(colLeft, order);
      if (roleFlags.canSeeActualPaid) {
        colLeft.appendChild(buildMobileFinRow('Đã chi', formatVnd(order.actualPaid || 0)));
      }
      colLeft.appendChild(buildMobileFinRow(
        'Còn thu',
        remDisplayText,
        isPendingPrice ? 'is-muted' : (order.remainingReceivable > 0 ? 'is-emphasis-navy' : 'is-bold')
      ));
      colRight.appendChild(buildMobileFinRow('Phải thu', recDisplayText, isPendingPrice ? 'is-muted' : ''));
      if (roleFlags.showTotalPayableCol) {
        colRight.appendChild(buildMobileFinRow('Tổng chi', formatVnd(order.totalPayable)));
      }
      if (roleFlags.showProfitCol) {
        colRight.appendChild(buildMobileFinRow('LN dự kiến', profitText, (profitInfo.isMissing || profitInfo.isPendingPrice) ? 'is-muted' : ''));
        if (roleFlags.showRealizedProfitCol) {
          const realProfit = resolveOrderRealizedProfit(order);
          colRight.appendChild(buildMobileFinRow('LN thực tế', realProfit.isAvailable ? formatVnd(realProfit.value) : '\u2014', realProfit.isAvailable ? 'is-emphasis-brand' : 'is-muted'));
        }
      }
    } else if (roleFlags.roleKind === 'manager') {
      const realProfit = resolveOrderRealizedProfit(order);
      colLeft.appendChild(buildMobileFinRow('Đã thu', formatVnd(order.actualReceived)));
      appendMobilePayerLine(colLeft, order);
      colLeft.appendChild(buildMobileFinRow('Tổng chi', formatVnd(order.totalPayable)));
      colLeft.appendChild(buildMobileFinRow('Còn thu', remDisplayText, isPendingPrice ? 'is-muted' : ''));
      colRight.appendChild(buildMobileFinRow('Phải thu', recDisplayText, isPendingPrice ? 'is-muted' : ''));
      colRight.appendChild(buildMobileFinRow(
        'LN dự kiến',
        profitText,
        (profitInfo.isMissing || profitInfo.isPendingPrice) ? 'is-muted' : 'is-emphasis-brand'
      ));
      colRight.appendChild(buildMobileFinRow(
        'LN thực tế',
        realProfit.isAvailable ? formatVnd(realProfit.value) : '\u2014',
        realProfit.isAvailable ? 'is-emphasis-brand' : 'is-muted'
      ));
    } else {
      // Sales: strictly NO "Đã chi" / "Thực chi"
      colLeft.appendChild(buildMobileFinRow('Đã thu', formatVnd(order.actualReceived)));
      appendMobilePayerLine(colLeft, order);
      colLeft.appendChild(buildMobileFinRow('Tổng chi', formatVnd(order.totalPayable)));
      colLeft.appendChild(buildMobileFinRow(
        'Còn thu',
        remDisplayText,
        isPendingPrice ? 'is-muted' : (order.remainingReceivable > 0 ? 'is-emphasis-navy' : 'is-bold')
      ));
      colRight.appendChild(buildMobileFinRow('Phải thu', recDisplayText, isPendingPrice ? 'is-muted' : ''));
      colRight.appendChild(buildMobileFinRow('LN dự kiến', profitText, (profitInfo.isMissing || profitInfo.isPendingPrice) ? 'is-muted' : ''));
    }

    finGrid.append(colLeft, colRight);
    card.appendChild(finGrid);

    // Row 7: Badges row (Send Status + Cancel Pending + Approval Status + Bình luận/Cần sửa) + Accountant Duyệt/K.duyệt
    const footArea = el(doc, 'div', 'tt-ol-card-foot-area');
    const badgesRow = el(doc, 'div', 'tt-ol-card-badges');
    badgesRow.appendChild(buildStatusBadge(order.status));
    const qrBadgeMob = buildQrBadge(order);
    if (qrBadgeMob) badgesRow.appendChild(qrBadgeMob);
    if (isPendingPrice) {
      const ppBadge = el(doc, 'span', 'ops-pending-price-badge', 'Chờ giá bán');
      ppBadge.setAttribute('data-pricing-status', 'PENDING_PRICE');
      badgesRow.appendChild(ppBadge);
    }
    const cancelPendingBadge = buildCancelPendingBadge(order);
    if (cancelPendingBadge) badgesRow.appendChild(cancelPendingBadge);
    const commBadge = buildCommissionStatusBadge(order);
    if (commBadge) badgesRow.appendChild(commBadge);
    const commentPill = buildCommentOrEditPill(order, { desktop: false });
    if (commentPill) badgesRow.appendChild(commentPill);
    if (roleFlags.showNetIndicators && order.netMissingCount > 0) {
      const warnChip = el(doc, 'span', 'tt-ol-net-warn-chip', 'Thiếu NET');
      warnChip.title = 'Đơn còn thiếu chi phí NET';
      badgesRow.appendChild(warnChip);
    }
    footArea.appendChild(badgesRow);

    const commActions = buildCommissionActionButtons(order);
    if (commActions) {
      const actRow = el(doc, 'div', 'tt-ol-card-comm-row');
      actRow.appendChild(commActions);
      footArea.appendChild(actRow);
    }

    card.appendChild(footArea);
    return card;
  }

  function buildDesktopOrderTable(orders) {
    const preset = roleFlags.desktopPreset || 'sales';
    const isKtthT35 = roleFlags.isKtthT35 === true;
    const viewportW = Number(win?.innerWidth || 1366);
    const colSpec = isKtthT35
      ? resolveKtthT35DesktopColumns(viewportW)
      : resolveDesktopOrderListColumns(preset, viewportW);
    const cols = colSpec.columns;

    const wrap = el(doc, 'div', `tt-ol-table-wrap is-v695-compact is-v2-desktop${isKtthT35 ? ' is-ktth-t35' : ''}`);
    wrap.setAttribute('data-desktop-compact-wrap', 'true');
    wrap.setAttribute('data-desktop-preset', preset);
    wrap.setAttribute('data-layout-mode', roleFlags.layoutMode);
    wrap.setAttribute('data-desktop-breakpoint', colSpec.breakpoint);
    wrap.setAttribute('data-desktop-width-px', String(colSpec.contentWidthPx));
    wrap.setAttribute('data-desktop-frame-px', String(colSpec.frameWidthPx));
    const table = el(doc, 'table', `tt-ol-table tt-ol-table-compact tt-ol-table-${roleFlags.roleKind} tt-ol-preset-${preset}${isKtthT35 ? ' tt-ol-table-ktth-t35' : ''}`);
    table.setAttribute('aria-label', roleFlags.pageTitle);
    table.setAttribute('data-desktop-preset', preset);
    table.setAttribute('data-layout-mode', roleFlags.layoutMode);
    table.setAttribute('data-desktop-breakpoint', colSpec.breakpoint);
    table.style.tableLayout = 'fixed';
    table.style.width = '100%';
    table.style.maxWidth = 'none';

    const colgroup = doc.createElement('colgroup');
    for (const c of cols) {
      const colEl = doc.createElement('col');
      colEl.style.width = c.width;
      colEl.setAttribute('data-col-key', c.key);
      if (c.widthPx) colEl.setAttribute('data-width-px', String(c.widthPx));
      colgroup.appendChild(colEl);
    }
    table.appendChild(colgroup);

    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    for (const c of cols) {
      const th = el(doc, 'th', c.cls, c.label);
      th.scope = 'col';
      th.setAttribute('data-col-key', c.key);
      if (c.ariaLabel) th.setAttribute('aria-label', c.ariaLabel);
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    for (const order of orders) {
      const cancelDisplay = resolveOrderCancelDisplayState(order);
      const isCancelBorder = isOrderCancelledOrPartial(order);
      const tr = doc.createElement('tr');
      tr.setAttribute('data-order-code', order.orderCode);
      if (isCancelBorder) {
        tr.classList.add('tt-ops-card-cancelled');
      }
      if (cancelDisplay.rowClass) {
        tr.classList.add(cancelDisplay.rowClass);
      }
      if (cancelDisplay.isApprovedCancelled) {
        tr.style.background = '#FEF2F2';
        tr.style.borderLeft = '3px solid #9F1239';
      } else if (cancelDisplay.isPendingCancel) {
        tr.style.background = '#FFFBEB';
        tr.style.borderLeft = '3px solid #D97706';
      } else if (cancelDisplay.isPartialCancelled) {
        tr.style.background = '#FFF7ED';
        tr.style.borderLeft = '3px solid #C2410C';
      }

      const isPendingPrice = order.pricingStatus === 'PENDING_PRICE' || order.isPendingPrice === true;
      const isMissingNet = Number(order.netMissingCount || 0) > 0 || order.hasCompleteNet === false || isOrderMissingNetLocal(order);
      const profitInfo = resolveOrderProfit(order);

      const buildFinStackLine = (labelText, valueText, { strong = false, muted = false, dataKey = '' } = {}) => {
        const line = el(doc, 'div', 'tt-ol-fin-line');
        if (dataKey) line.setAttribute('data-fin-line', dataKey);
        line.appendChild(el(doc, 'span', 'tt-ol-fin-lbl', labelText));
        const valCls = `tt-ol-fin-val${strong ? ' is-strong' : ''}${muted ? ' is-muted' : ''}`;
        const valEl = el(doc, 'span', valCls, valueText);
        if (dataKey) valEl.setAttribute('data-fin-val', dataKey);
        line.appendChild(valEl);
        return line;
      };

      for (const colDef of cols) {
        if (colDef.key === 'order') {
          const tdOrder = el(doc, 'td', 'is-order');
          tdOrder.setAttribute('data-col-key', 'order');
          if (cancelDisplay.isApprovedCancelled) {
            tdOrder.style.borderLeft = '3px solid #9F1239';
          } else if (cancelDisplay.isPendingCancel) {
            tdOrder.style.borderLeft = '3px solid #D97706';
          } else if (cancelDisplay.isPartialCancelled) {
            tdOrder.style.borderLeft = '3px solid #C2410C';
          }
          const box = el(doc, 'div', 'tt-ol-td-order');
          const codeRow = el(doc, 'div', 'tt-ol-td-code-row');
          codeRow.appendChild(buildOrderCodeButton(order));
          if (isKtthT35) {
            const lockInd = buildLockIconIndicator(order);
            if (lockInd) codeRow.appendChild(lockInd);
            const vatBadgeDeskCode = buildVatBadge(order);
            if (vatBadgeDeskCode) codeRow.appendChild(vatBadgeDeskCode);
          } else {
            const vatBadgeDeskCode = buildVatBadge(order);
            if (vatBadgeDeskCode) codeRow.appendChild(vatBadgeDeskCode);
            if (order.allotmentTag) {
              codeRow.appendChild(el(doc, 'span', 'tt-ol-tag-allotment', 'Quỹ ôm'));
            }
            const lockInd = buildLockIconIndicator(order);
            if (lockInd) codeRow.appendChild(lockInd);
          }
          if (isKtthT35 && order.allotmentTag) {
            codeRow.appendChild(el(doc, 'span', 'tt-ol-tag-allotment', 'Quỹ ôm'));
          }
          const accNoteIndDesk = buildAccountingNoteIcon(order);
          if (accNoteIndDesk) codeRow.appendChild(accNoteIndDesk);
          box.appendChild(codeRow);

          const bookedVi = formatViDateFull(order.bookedDate);
          if (bookedVi) {
            box.appendChild(el(doc, 'div', 'tt-ol-td-booked', isKtthT35 ? `Ngày đặt: ${bookedVi}` : `Ngày đặt \u00b7 ${bookedVi}`));
          }

          const svcBase = order.orderName || order.primaryServiceName || 'Dịch vụ chưa cập nhật';
          const svcLabel = order.itemCount > 1 && !order.orderName ? `${svcBase} (+${order.itemCount - 1})` : svcBase;
          box.appendChild(el(doc, 'div', 'tt-ol-td-svc', svcLabel));
          const guestTxt = isKtthT35
            ? resolveCustomerLineText(order).replace(' \u00b7 ', ': ')
            : resolveCustomerLineText(order);
          box.appendChild(el(doc, 'div', 'tt-ol-td-guest', guestTxt));
          const deskSrcLine = buildCustomerSourceLine(order);
          if (deskSrcLine) box.appendChild(deskSrcLine);
          tdOrder.appendChild(box);
          tr.appendChild(tdOrder);
        } else if (colDef.key === 'stay_code') {
          const tdStay = el(doc, 'td', 'is-stay');
          tdStay.setAttribute('data-col-key', 'stay_code');
          const stayRange = resolveHotelStayRange(order);
          const stayBox = el(doc, 'div', 'tt-ol-td-stay');
          const inFull = formatViDateFull(stayRange.checkIn || stayRange.serviceDate);
          const outFull = formatViDateFull(stayRange.checkOut);
          if (inFull || outFull) {
            const linesBox = el(doc, 'div', 'tt-ol-stay-lines');
            linesBox.setAttribute('data-stay-2lines', 'true');
            if (inFull) {
              const l1 = el(doc, 'div', 'tt-ol-stay-line-row');
              l1.setAttribute('data-stay-line', 'checkin');
              l1.append(
                el(doc, 'span', 'tt-ol-stay-line-lbl', 'CI'),
                el(doc, 'span', 'tt-ol-stay-line-val', inFull)
              );
              linesBox.appendChild(l1);
            }
            if (outFull) {
              const l2 = el(doc, 'div', 'tt-ol-stay-line-row');
              l2.setAttribute('data-stay-line', 'checkout');
              l2.append(
                el(doc, 'span', 'tt-ol-stay-line-lbl', 'CO'),
                el(doc, 'span', 'tt-ol-stay-line-val', outFull)
              );
              linesBox.appendChild(l2);
            }
            stayBox.appendChild(linesBox);
          } else {
            const missStay = el(doc, 'span', 'ops-missing-date-badge', 'Thiếu ngày ở');
            missStay.setAttribute('data-missing-date', 'stay');
            stayBox.appendChild(missStay);
          }
          stayBox.appendChild(buildQuickCodeControl(order, { ktthStyle: isKtthT35 }));
          tdStay.appendChild(stayBox);
          tr.appendChild(tdStay);
        } else if (colDef.key === 'office_sales') {
          const tdStaff = el(doc, 'td', 'is-staff');
          tdStaff.setAttribute('data-col-key', 'office_sales');
          const stack = el(doc, 'div', 'tt-ol-td-office-stack');
          stack.setAttribute('data-office-sales', '1');
          const officeLabel = isKtthT35
            ? (formatOfficeDisplay(order.branch, order.branchCode, order) || formatOfficeCodeForNvpt(order.branch, order.branchCode, order))
            : formatOfficeCodeForNvpt(order.branch, order.branchCode, order);
          const salesFullName = resolveStaffDisplayName(order) || 'Chưa phân công';
          stack.appendChild(el(doc, 'div', 'tt-ol-td-office', officeLabel));
          stack.appendChild(el(doc, 'div', 'tt-ol-td-sales', salesFullName));
          tdStaff.appendChild(stack);
          tr.appendChild(tdStaff);
        } else if (colDef.key === 'receivable_stack') {
          const tdRec = el(doc, 'td', 'is-fin-stack');
          tdRec.setAttribute('data-col-key', 'receivable_stack');
          const stack = el(doc, 'div', 'tt-ol-fin-stack');
          if (roleFlags.isTaxAccountant) {
            const taxRecLine = buildFinStackLine(
              'Tổng thu khách (Phải thu)',
              isPendingPrice ? 'Chờ giá bán' : formatNumberDot(order.totalReceivable),
              { strong: !isPendingPrice, muted: isPendingPrice, dataKey: 'total_receivable' }
            );
            taxRecLine.setAttribute('data-tax-total-receivable', '1');
            const taxRecVal = taxRecLine.querySelector('.tt-ol-fin-val');
            if (taxRecVal && !isPendingPrice) taxRecVal.style.fontWeight = '800';
            stack.appendChild(taxRecLine);
            stack.appendChild(buildFinStackLine(
              'Đã thu',
              formatNumberDot(order.actualReceived),
              { dataKey: 'actual_received' }
            ));
            stack.appendChild(buildFinStackLine(
              'Còn thu',
              isPendingPrice ? '\u2014' : formatNumberDot(order.remainingReceivable),
              { muted: isPendingPrice, dataKey: 'remaining_receivable' }
            ));
            if (order.paymentSourcesLabel) {
              const srcLine = buildFinStackLine('Nguồn thu', order.paymentSourcesLabel, { dataKey: 'payment_sources' });
              srcLine.setAttribute('data-tax-payment-sources', '1');
              stack.appendChild(srcLine);
            }
            if (order.payerNamesLabel) {
              const payerLine = buildFinStackLine('Người chuyển', order.payerNamesLabel, { dataKey: 'payer_names' });
              payerLine.setAttribute('data-tax-payer-names', '1');
              stack.appendChild(payerLine);
            }
          } else {
            stack.appendChild(buildFinStackLine(
              'Phải thu',
              isPendingPrice ? 'Chờ giá bán' : formatNumberDot(order.totalReceivable),
              { muted: isPendingPrice, dataKey: 'total_receivable' }
            ));
            stack.appendChild(buildFinStackLine(
              'Đã thu',
              formatNumberDot(order.actualReceived),
              { dataKey: 'actual_received' }
            ));
            const deskPayerName = String(order.payerNamesLabel || order.payerEntityDisplay || '').trim();
            if (Number(order.actualReceived || 0) > 0 && deskPayerName) {
              const payerSub = el(doc, 'div', 'tt-ol-fin-payer-line', `Người chuyển: ${deskPayerName}`);
              payerSub.setAttribute('data-fin-payer', '1');
              payerSub.setAttribute('data-payer-name', deskPayerName);
              payerSub.title = `Người chuyển: ${deskPayerName}`;
              stack.appendChild(payerSub);
            }
            stack.appendChild(buildFinStackLine(
              'Còn thu',
              isPendingPrice ? '\u2014' : formatNumberDot(order.remainingReceivable),
              { strong: !isPendingPrice, muted: isPendingPrice, dataKey: 'remaining_receivable' }
            ));
          }
          tdRec.appendChild(stack);
          tr.appendChild(tdRec);
        } else if (colDef.key === 'payable_stack') {
          const tdPay = el(doc, 'td', 'is-fin-stack');
          tdPay.setAttribute('data-col-key', 'payable_stack');
          const stack = el(doc, 'div', 'tt-ol-fin-stack');
          const remPay = resolveOrderRemainingPayable(order);
          const isKtttOwnOrderRow = Boolean(
            roleFlags.isPaymentAccountant
            && roleFlags.canPaymentAccEditOwnOrder
            && isOwnOrderForListActor(actor, order)
          );
          const showMissingNet = isMissingNet && (!roleFlags.isPaymentAccountant || isKtttOwnOrderRow);
          stack.appendChild(buildFinStackLine(
            'Phải chi',
            showMissingNet ? 'Chờ NET' : formatNumberDot(order.totalPayable),
            { muted: showMissingNet, dataKey: 'total_payable' }
          ));
          if (roleFlags.canSeeActualPaid) {
            stack.appendChild(buildFinStackLine(
              'Đã chi',
              formatNumberDot(order.actualPaid || 0),
              { dataKey: 'actual_paid' }
            ));
            stack.appendChild(buildFinStackLine(
              'Còn chi',
              showMissingNet ? '\u2014' : formatNumberDot(remPay),
              { strong: !showMissingNet, muted: showMissingNet, dataKey: 'remaining_payable' }
            ));
          }
          tdPay.appendChild(stack);
          tr.appendChild(tdPay);
        } else if (colDef.key === 'total_payable') {
          // M04-03 (Sales / CEO NV002): strictly 1 line "Tổng phải chi" (or "Chờ NET"), NO Đã chi / Còn chi
          const tdPay = el(doc, 'td', isMissingNet ? 'is-num tt-ol-num-muted' : 'is-num tt-ol-num');
          tdPay.setAttribute('data-col-key', 'total_payable');
          tdPay.textContent = isMissingNet ? 'Chờ NET' : formatNumberDot(order.totalPayable);
          tr.appendChild(tdPay);
        } else if (colDef.key === 'payment_due') {
          // M04-04 (NV007 KTTT): next unpaid installment DD/MM/YYYY | Đã đủ | Chưa có hạn
          const td = el(doc, 'td', 'is-due');
          td.setAttribute('data-col-key', 'payment_due');
          const due = resolvePaymentDueDisplay(order);
          const dueBox = el(doc, 'div', 'tt-ol-due-box');
          const mainEl = el(doc, 'span', `tt-ol-due-main is-${due.variant}`, due.displayText);
          mainEl.setAttribute('data-payment-due-status', due.variant);
          dueBox.appendChild(mainEl);
          td.appendChild(dueBox);
          tr.appendChild(td);
        } else if (colDef.key === 'profit') {
          if (isKtthT35) {
            const td = el(doc, 'td', 'is-fin-stack is-profit-col');
            td.setAttribute('data-col-key', 'profit');
            const stack = el(doc, 'div', 'tt-ol-fin-stack tt-ol-profit-stack');
            const isDash = profitInfo.isPendingPrice || profitInfo.isMissing || profitInfo.value === null;
            const realizedInfo = resolveOrderRealizedProfit(order);
            stack.appendChild(buildFinStackLine(
              'Dự kiến',
              isDash ? '\u2014' : formatNumberDot(profitInfo.value),
              { strong: !isDash, muted: isDash, dataKey: 'expected_profit' }
            ));
            stack.appendChild(buildFinStackLine(
              'Thực tế',
              realizedInfo.isAvailable ? realizedInfo.display : '\u2014',
              { strong: realizedInfo.isAvailable, muted: !realizedInfo.isAvailable, dataKey: 'realized_profit' }
            ));
            td.appendChild(stack);
            tr.appendChild(td);
          } else {
            const isDash = profitInfo.isPendingPrice || profitInfo.isMissing || profitInfo.value === null;
            const profitText = isDash ? '\u2014' : formatNumberDot(profitInfo.value);
            const td = el(doc, 'td', isDash ? 'is-num is-profit-col tt-ol-num-dash' : 'is-num is-profit-col tt-ol-num-profit', profitText);
            td.setAttribute('data-col-key', 'profit');
            if (!isDash) {
              td.setAttribute('data-profit-font', '15.5px');
              td.style.fontSize = '15.5px';
              td.style.fontWeight = '700';
            }
            tr.appendChild(td);
          }
        } else if (colDef.key === 'status_actions') {
          const tdAct = el(doc, 'td', 'is-status-act');
          tdAct.setAttribute('data-col-key', 'status_actions');
          const actWrap = el(doc, 'div', 'tt-ol-td-act-wrap');
          const actMain = el(doc, 'div', 'tt-ol-td-act-main');

          if (isKtthT35) {
            // IMG_07 Col 7 (Duyệt hoa hồng):
            // Row 1: Status badge (Chờ duyệt / Đã duyệt / Không duyệt) + Cancel / QR / Edit-req badges
            const statusRow = el(doc, 'div', 'tt-ol-td-badge-row');
            const commBadge = buildCommissionStatusBadge(order);
            if (commBadge) statusRow.appendChild(commBadge);
            if (cancelDisplay.isApprovedCancelled || cancelDisplay.isPartialCancelled) {
              statusRow.appendChild(buildStatusBadge(order.status, { compactDesktop: true }));
            }
            const cancelPendingBadge = buildCancelPendingBadge(order);
            if (cancelPendingBadge) statusRow.appendChild(cancelPendingBadge);
            const qrBadgeDesk = buildQrBadge(order);
            if (qrBadgeDesk) statusRow.appendChild(qrBadgeDesk);
            const editReqBadge = buildEditRequestBadge(order);
            if (editReqBadge) statusRow.appendChild(editReqBadge);
            if (statusRow.childNodes.length > 0) actMain.appendChild(statusRow);

            // Row 2: [Duyệt] | [Không duyệt]
            const commActions = buildCommissionActionButtons(order, { desktop: true });
            if (commActions) actMain.appendChild(commActions);

            // Row 3: [Khóa đơn / Mở khóa] + [Bình luận N] + [...] OUTSIDE '...'!
            const subRow = el(doc, 'div', 'tt-ol-ktth-subrow');
            const lockBtn = buildLockToggleButton(order);
            if (lockBtn) subRow.appendChild(lockBtn);
            subRow.appendChild(buildKtthCommentButton(order));
            subRow.appendChild(buildMoreButton(order, { horizontal: true }));
            actMain.appendChild(subRow);
          } else {
            const topLine = el(doc, 'div', 'tt-ol-td-badge-row');
            // T29-M04: Suppress redundant "Chưa gửi" & "Chờ giá bán" in status column (keep in money cells & cancel badges)
            if (cancelDisplay.isApprovedCancelled || cancelDisplay.isPartialCancelled) {
              topLine.appendChild(buildStatusBadge(order.status, { compactDesktop: true }));
            }
            const cancelPendingBadge = buildCancelPendingBadge(order);
            if (cancelPendingBadge) topLine.appendChild(cancelPendingBadge);

            const qrBadgeDesk = buildQrBadge(order);
            if (qrBadgeDesk) topLine.appendChild(qrBadgeDesk);
            const editReqBadge = buildEditRequestBadge(order);
            if (editReqBadge) topLine.appendChild(editReqBadge);

            if (roleFlags.isTaxAccountant) {
              if (order.vatStatusLabel) {
                const vatStChip = el(doc, 'span', 'tt-ol-comm-badge is-pending', order.vatStatusLabel);
                vatStChip.setAttribute('data-tax-vat-status-label', '1');
                topLine.appendChild(vatStChip);
              }
            } else if (roleFlags.isPaymentAccountant) {
              const isOwnOrderStatusRow = Boolean(
                roleFlags.canPaymentAccEditOwnOrder
                && isOwnOrderForListActor(actor, order)
              );
              // M04-04 / M07: On OTHER Sales' orders hide profit/commission; on KTTT's OWN order show own profit/NET badge
              if (isOwnOrderStatusRow) {
                const ownProfitLabel = profitInfo.isMissing
                  ? 'LN: Chờ NET'
                  : `LN: ${formatNumberDot(profitInfo.value)}đ`;
                const ownProfitPill = el(doc, 'span', 'tt-ol-badge-own-profit', ownProfitLabel);
                ownProfitPill.setAttribute('data-own-order-profit', 'true');
                ownProfitPill.style.cssText = 'display:inline-flex;align-items:center;padding:2px 7px;border-radius:6px;font-size:11.5px;font-weight:700;background:#ECFDF5;color:#065F46;border:1px solid #A7F3D0;';
                topLine.appendChild(ownProfitPill);
              }
              if (order.hasPendingCreditOffset === true || Number(order.pendingCreditOffsetCount || 0) > 0) {
                const offBadge = el(doc, 'span', 'tt-ol-badge-credit-offset-pending', 'Chờ duyệt cấn trừ');
                offBadge.setAttribute('data-pending-credit-offset-badge', 'true');
                topLine.appendChild(offBadge);
              }
            } else if (roleFlags.showCommissionButtons) {
              // M08-01/02: inline Duyệt / Không duyệt buttons on SAME row
              const commActions = buildCommissionActionButtons(order, { desktop: true });
              if (commActions) topLine.appendChild(commActions);
            } else {
              // M04-03 (Sales / CEO / Manager): read-only commission pill (Chờ duyệt / Đã duyệt / Không duyệt)
              const commBadge = buildCommissionStatusBadge(order);
              if (commBadge) topLine.appendChild(commBadge);
            }

            if (topLine.childNodes.length > 0) {
              actMain.appendChild(topLine);
            }

            const subActionsRow = el(doc, 'div', 'tt-ol-td-sub-actions');
            const commentBtn = buildCommentOrEditPill(order, { desktop: true });
            if (commentBtn) subActionsRow.appendChild(commentBtn);
            if (subActionsRow.childNodes.length > 0) {
              actMain.appendChild(subActionsRow);
            }
          }

          actWrap.appendChild(actMain);
          tdAct.appendChild(actWrap);
          tr.appendChild(tdAct);
        } else if (colDef.key === 'row_actions') {
          const tdMore = el(doc, 'td', 'is-more-col');
          tdMore.setAttribute('data-col-key', 'row_actions');
          tdMore.appendChild(buildMoreButton(order));
          tr.appendChild(tdMore);
        }
      }

      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    return wrap;
  }

  function normalizeCtvReq(raw = {}) {
    const reqId = String(raw.requestId || raw.id || '').trim();
    const reqCode = String(raw.requestCode || raw.unifiedCode || raw.code || '').trim().toUpperCase();
    const legacyId = String(raw.legacyId || raw.legacyRequestId || raw.legacyCode || '').trim();
    const catRaw = String(raw.requestCategory || raw.category || '').trim().toLowerCase();
    const isSupportFeedback = catRaw === 'support'
      || catRaw === 'support_feedback'
      || /^TT-/i.test(reqCode)
      || /^TT-/i.test(reqId);
    const kindRaw = String(raw.requestKind || raw.intent || '').trim().toUpperCase();
    const requestKind = isSupportFeedback
      ? 'SUPPORT_FEEDBACK'
      : (kindRaw === 'ROOM_INQUIRY' ? 'ROOM_INQUIRY' : 'CONFIRM_BOOKING');
    const linkedOrderCode = String(raw.linkedOrderCode || raw.linkedOpsOrderCode || raw.orderCode || '').trim().toUpperCase();
    const claimedBySalesEmail = String(raw.claimedBySalesEmail || raw.claimedByEmail || '').trim().toLowerCase();
    const assignedOwnerEmail = String(raw.assignedOwnerEmail || raw.ownerEmail || '').trim().toLowerCase();
    const assignedSalesEmail = String(raw.assignedSalesEmail || raw.salesEmail || '').trim().toLowerCase();
    const supportStatus = String(raw.supportStatus || raw.ticketStatus || '').trim().toLowerCase();
    const statusText = String(raw.status || (isSupportFeedback ? 'Mới nhận' : (requestKind === 'ROOM_INQUIRY' ? 'Chờ kiểm phòng' : 'Mới nhận'))).trim();
    const createdAt = String(raw.createdAt || '').trim();
    const isResolved = supportStatus === 'resolved' || /hoàn tất|đã xử lý|done|closed/i.test(statusText);
    const explicitOverdue = raw.isOverdue30m !== undefined
      ? Boolean(raw.isOverdue30m)
      : (raw.overdue30m !== undefined ? Boolean(raw.overdue30m) : null);
    let isOverdue30m = explicitOverdue !== null
      ? explicitOverdue
      : Boolean(raw.slaOverdue === true || Number(raw.overdueMinutes) >= 30);
    if (explicitOverdue === null && !isOverdue30m && createdAt && !linkedOrderCode && !claimedBySalesEmail && !assignedOwnerEmail && !isResolved) {
      const createdMs = Date.parse(createdAt);
      if (Number.isFinite(createdMs) && (Date.now() - createdMs) >= 30 * 60_000) {
        isOverdue30m = true;
      }
    }

    return {
      ...raw,
      requestId: reqId,
      requestCode: reqCode || (isSupportFeedback ? reqId : ''),
      legacyId,
      codeKind: isSupportFeedback ? 'TT' : 'YC',
      isSupportFeedback,
      requestCategory: isSupportFeedback ? 'SUPPORT' : 'BOOKING',
      requestKind,
      status: statusText,
      supportStatus,
      isResolved,
      isOverdue30m,
      supportTypeLabel: String(raw.supportTypeLabel || raw.typeLabel || raw.topicLabel || raw.subject || '').trim(),
      ownerTeam: String(raw.ownerTeam || '').trim(),
      assignedOwnerEmail,
      assignedSalesEmail,
      slaMinutes: Number(raw.slaMinutes) || 0,
      slaDueAt: String(raw.slaDueAt || '').trim(),
      publicReplies: Array.isArray(raw.publicReplies) ? raw.publicReplies : [],
      internalNotes: Array.isArray(raw.internalNotes) ? raw.internalNotes : [],
      quoteCode: String(raw.quoteCode || raw.sourceQuoteCode || '').trim().toUpperCase(),
      linkedOrderCode,
      linkedOpsOrderCode: linkedOrderCode,
      claimedBySalesEmail,
      hotelName: String(raw.hotelName || raw.productName || raw.serviceName || raw.title || raw.subject || (isSupportFeedback ? 'Góp ý & hỗ trợ' : 'Yêu cầu dịch vụ')).trim(),
      guestRepName: String(raw.guestRepName || raw.guestName || raw.customerName || '').trim(),
      ctvName: String(raw.ctvName || raw.senderName || raw.userName || '').trim(),
      ctvProfileCode: String(raw.ctvProfileCode || raw.profileCode || '').trim(),
      checkIn: String(raw.checkIn || raw.fromDate || '').slice(0, 10),
      checkOut: String(raw.checkOut || raw.toDate || '').slice(0, 10),
      roomsSummary: String(raw.roomsSummary || raw.roomSummary || raw.roomName || '').trim(),
      paxSummary: String(raw.paxSummary || '').trim(),
      note: String(raw.note || raw.notes || raw.message || raw.content || raw.customerNote || '').trim(),
      inquiryResult: String(raw.inquiryResult || '').trim().toUpperCase(),
      inquiryResponseNote: String(raw.inquiryResponseNote || raw.responseNote || '').trim(),
      createdAt
    };
  }

  function syncUnifiedCtvCounts(res, itemsList) {
    const c = res?.counts && typeof res.counts === 'object' ? res.counts : null;
    const arr = Array.isArray(itemsList) ? itemsList : [];
    const actionableFallback = Number.isFinite(Number(res?.pendingCount))
      ? Math.max(0, Number(res.pendingCount))
      : arr.filter((r) => !r.linkedOrderCode && !r.inquiryResult && !r.isResolved).length;
    ctvCounts = {
      actionableCount: Number.isFinite(Number(c?.actionableCount)) ? Math.max(0, Number(c.actionableCount)) : actionableFallback,
      unassignedCount: Number.isFinite(Number(c?.unassignedCount))
        ? Math.max(0, Number(c.unassignedCount))
        : arr.filter((r) => !r.claimedBySalesEmail && !r.assignedSalesEmail && !r.assignedOwnerEmail).length,
      overdue30mCount: Number.isFinite(Number(c?.overdue30mCount))
        ? Math.max(0, Number(c.overdue30mCount))
        : arr.filter((r) => r.isOverdue30m === true).length,
      ycCount: Number.isFinite(Number(c?.ycCount))
        ? Math.max(0, Number(c.ycCount))
        : arr.filter((r) => !r.isSupportFeedback).length,
      ttCount: Number.isFinite(Number(c?.ttCount))
        ? Math.max(0, Number(c.ttCount))
        : arr.filter((r) => r.isSupportFeedback).length,
      totalCount: Number.isFinite(Number(c?.totalCount)) ? Math.max(0, Number(c.totalCount)) : arr.length
    };
    ctvPendingCount = ctvCounts.actionableCount;
    try {
      if (win && typeof win.dispatchEvent === 'function' && typeof win.CustomEvent === 'function') {
        const detail = { counts: { ...ctvCounts }, actionableCount: ctvCounts.actionableCount, source: 'ops_order_list' };
        win.dispatchEvent(new win.CustomEvent('tt-ops-ctv-req-counts-sync', { detail }));
        win.dispatchEvent(new win.CustomEvent('tt-ctv-requests-count-sync', { detail }));
      }
    } catch (_) {}
  }

  // v6.9.4 (T23-M06): Delegate CTV_REQUESTS tab rendering to lazy-loaded OpsCtvRequestsView.js
  function renderCtvRequestsView() {
    metaRow.innerHTML = '';
    if (!ctvRequestsViewModCache) {
      resultsSlot.innerHTML = '';
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Đang tải mô-đun Yêu cầu CTV...'));
      resultsSlot.appendChild(box);
      ensureCtvRequestsViewMod().then(() => {
        if (!destroyed && state.orderType === 'CTV_REQUESTS') {
          renderCtvRequestsView();
        }
      }).catch(() => {});
      return;
    }

    if (ctvRequestsViewHandle) {
      ctvRequestsViewHandle.update({
        requests: ctvRequests,
        counts: ctvCounts,
        loading: ctvReqLoading,
        error: ctvReqError,
        statusFilter: ctvReqStatusFilter,
        searchQuery: state.q || ''
      });
      return;
    }

    ctvRequestsViewHandle = ctvRequestsViewModCache.renderOpsCtvRequestsView(resultsSlot, {
      doc,
      client,
      actor,
      roleFlags,
      requests: ctvRequests,
      counts: ctvCounts,
      loading: ctvReqLoading,
      error: ctvReqError,
      statusFilter: ctvReqStatusFilter,
      searchQuery: state.q || '',
      initialRequestId: params?.requestId || '',
      onToast: ctx.onToast,
      onOpenOrderDetail: openOrderDetail,
      onOpenEmailPreview: ctx.onOpenEmailPreview,
      onCtvRequestConverted: ctx.onCtvRequestConverted,
      onSyncCounts: syncUnifiedCtvCounts,
      onReload: ({ silent = false, statusFilter } = {}) => {
        if (statusFilter) ctvReqStatusFilter = statusFilter;
        return loadCtvRequests({ silent });
      },
      onSearchChange: (q) => {
        state.q = q;
        syncSharedState(ctx, state);
      },
      onStatusFilterChange: (sf) => {
        ctvReqStatusFilter = sf;
      },
      onCategoryFilterChange: (cat) => {
        ctvCategoryFilter = cat;
        state.ctvCategory = cat;
        syncSharedState(ctx, state);
      }
    });
  }

  async function loadCtvRequests({ silent = false } = {}) {
    const hasUnified = Boolean(client && typeof client.listUnifiedCtvRequests === 'function');
    const hasLegacy = Boolean(client && typeof client.listCtvRequests === 'function');
    if (!hasUnified && !hasLegacy) {
      ctvReqLoading = false;
      ctvReqError = 'Chưa kết nối API danh sách Yêu cầu CTV.';
      await ensureCtvRequestsViewMod().catch(() => null);
      if (state.orderType === 'CTV_REQUESTS') renderCtvRequestsView();
      return;
    }
    if (!silent) {
      ctvReqLoading = true;
      ctvReqError = '';
      if (state.orderType === 'CTV_REQUESTS') renderCtvRequestsView();
    }
    refreshBtn.disabled = true;
    try {
      const searchStr = String(state.q || '').trim();
      const [, res] = await Promise.all([
        ensureCtvRequestsViewMod(),
        hasUnified
          ? client.listUnifiedCtvRequests({
              statusFilter: ctvReqStatusFilter,
              category: ctvCategoryFilter || 'all',
              search: searchStr,
              limit: 200
            })
          : client.listCtvRequests({
              status: ctvReqStatusFilter === 'actionable' ? 'pending' : ctvReqStatusFilter,
              ...(ctvCategoryFilter && ctvCategoryFilter !== 'all' ? { category: ctvCategoryFilter } : {}),
              ...(searchStr ? { search: searchStr } : {}),
              limit: 200
            })
      ]);
      if (destroyed) return;
      const rawArr = Array.isArray(res?.items) ? res.items : (Array.isArray(res?.requests) ? res.requests : []);
      ctvRequests = rawArr.map(normalizeCtvReq);
      syncUnifiedCtvCounts(res, ctvRequests);
      ctvReqLoading = false;
      ctvReqError = '';
      updateTabsUi();
      if (state.orderType === 'CTV_REQUESTS') renderCtvRequestsView();
    } catch (err) {
      if (destroyed) return;
      ctvReqLoading = false;
      ctvReqError = err?.message || 'Lỗi kết nối khi tải Yêu cầu CTV.';
      if (state.orderType === 'CTV_REQUESTS') renderCtvRequestsView();
    } finally {
      if (!destroyed) refreshBtn.disabled = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Muc #13: Tab phu "Cho gan don" (luong email da gui, chua co ma TIMESBK)
  // ---------------------------------------------------------------------------
  function normalizePendingThread(raw = {}) {
    const dedObj = raw.commitDeduction && typeof raw.commitDeduction === 'object' ? raw.commitDeduction : {};
    const sugObj = raw.emailCodeSuggestion && typeof raw.emailCodeSuggestion === 'object' ? raw.emailCodeSuggestion : {};
    const deductedNights = Number(raw.commitQtyRoomNights ?? dedObj.qtyRoomNights ?? raw.qtyRoomNights);
    const deductStatus = String(raw.commitStatus || dedObj.commitStatus || dedObj.status || '').trim().toLowerCase();
    return {
      ...raw,
      threadDocId: String(raw.threadDocId || raw.id || raw.threadId || '').trim(),
      supplierCode: String(raw.supplierCode || '').trim(),
      supplierName: String(raw.supplierName || raw.hotelName || raw.title || 'Kh\u00e1ch s\u1ea1n').trim(),
      guestRepName: String(raw.guestRepName || raw.guestName || '').trim(),
      checkIn: String(raw.checkIn || '').slice(0, 10),
      checkOut: String(raw.checkOut || '').slice(0, 10),
      roomsCount: Math.max(0, Number(raw.roomsCount) || 0),
      nights: Math.max(0, Number(raw.nights) || 0),
      suggestedCode: String(raw.confirmedCode || raw.supplierCodeRef || sugObj.bestCode || raw.suggestedSupplierCode || '').trim().toUpperCase(),
      commitStatus: deductStatus,
      deductedNights: Number.isFinite(deductedNights) && deductedNights > 0 ? deductedNights : 0,
      gmailWebUrl: String(raw.gmailWebUrl || '').trim(),
      salesEmail: String(raw.salesEmail || '').trim().toLowerCase(),
      sentAt: String(raw.lastSentAt || raw.sentAt || raw.createdAt || '').trim()
    };
  }

  function describePendingCommit(th) {
    if (th.commitStatus === 'needs_fund_selection') {
      return { label: 'C\u1ea7n ch\u1ecdn qu\u1ef9 Commit', cls: 'st-send_error' };
    }
    if (th.deductedNights > 0 || th.commitStatus === 'deducted' || th.commitStatus === 'already_deducted' || th.commitStatus === 'applied') {
      return {
        label: th.deductedNights > 0 ? `\u0110\u00e3 tr\u1eeb qu\u1ef9 Commit (${th.deductedNights} \u0111\u00eam)` : '\u0110\u00e3 tr\u1eeb qu\u1ef9 Commit',
        cls: 'st-confirmed'
      };
    }
    return { label: 'Ch\u01b0a tr\u1eeb qu\u1ef9 Commit', cls: 'st-draft_unsent' };
  }

  function openAttachPendingModal(th) {
    closeActionMenu();
    closeInlineModal();
    const NEW_SERVICE = '__NEW__';
    const ms = { orderCode: '', items: [], choice: '', mismatch: null, busy: false, loading: false };

    const backdrop = el(doc, 'div', 'tt-ol-modal-backdrop');
    backdrop.setAttribute('data-pending-attach-modal', th.threadDocId);
    const modal = el(doc, 'div', 'tt-ol-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const head = el(doc, 'div', 'tt-ol-modal-head');
    head.appendChild(el(doc, 'h3', 'tt-ol-modal-title', `G\u1eafn v\u00e0o \u0111\u01a1n: ${th.supplierName}`));
    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', '\u0110\u00f3ng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeInlineModal);
    head.appendChild(closeBtn);

    const body = el(doc, 'div', 'tt-ol-modal-body');
    const stayTxt = th.checkIn ? formatDateDesktopRange(th.checkIn, th.checkOut) : '';
    body.appendChild(el(doc, 'div', 'tt-ol-note-box', [
      th.guestRepName ? `Kh\u00e1ch: ${th.guestRepName}` : '',
      stayTxt ? `Ng\u00e0y \u1edf: ${stayTxt}` : '',
      th.roomsCount ? `${th.roomsCount} ph\u00f2ng` : '',
      th.nights ? `${th.nights} \u0111\u00eam` : '',
      th.suggestedCode ? `CODE g\u1ee3i \u00fd: ${th.suggestedCode}` : ''
    ].filter(Boolean).join(' \u00b7 ') || 'Lu\u1ed3ng email ch\u1edd g\u1eafn \u0111\u01a1n.'));

    const fCode = el(doc, 'label', 'tt-ol-field');
    fCode.appendChild(el(doc, 'span', 'tt-ol-label', 'M\u00e3 \u0111\u01a1n TIMESBK \u0111ang m\u1edf *'));
    const codeRow = el(doc, 'div');
    codeRow.style.display = 'flex';
    codeRow.style.gap = '8px';
    const codeInp = doc.createElement('input');
    codeInp.type = 'text';
    codeInp.className = 'tt-ol-input';
    codeInp.style.flex = '1 1 auto';
    codeInp.setAttribute('data-field', 'attachOrderCode');
    codeInp.placeholder = 'D\u00e1n m\u00e3 TIMESBK...';
    codeInp.autocomplete = 'off';
    const findBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'T\u00ecm \u0111\u01a1n');
    findBtn.type = 'button';
    findBtn.setAttribute('data-action', 'find-attach-order');
    codeRow.append(codeInp, findBtn);
    fCode.appendChild(codeRow);
    body.appendChild(fCode);

    const feedback = el(doc, 'div');
    feedback.setAttribute('data-attach-feedback', 'true');
    feedback.style.display = 'flex';
    feedback.style.flexDirection = 'column';
    feedback.style.gap = '8px';
    body.appendChild(feedback);

    const foot = el(doc, 'div', 'tt-ol-modal-foot');
    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'H\u1ee7y');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeInlineModal);
    const okBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'G\u1eafn v\u00e0o \u0111\u01a1n');
    okBtn.type = 'button';
    okBtn.setAttribute('data-action', 'confirm-attach-pending');
    foot.append(cancelBtn, okBtn);

    function matchesThreadSupplier(it) {
      const sameCode = th.supplierCode && String(it.supplierCode || '').trim().toUpperCase() === th.supplierCode.toUpperCase();
      const a = normalizeFold(it.supplierName || it.title || '');
      const b = normalizeFold(th.supplierName);
      return Boolean(sameCode || (a && b && a === b));
    }

    function syncOk() {
      okBtn.disabled = ms.busy || ms.loading || !ms.orderCode || !ms.choice || roleFlags.isPersonaReadOnly;
      okBtn.textContent = ms.busy
        ? '\u0110ang g\u1eafn...'
        : (ms.mismatch ? 'X\u00e1c nh\u1eadn s\u1ed1 \u0111\u00eam & g\u1eafn' : 'G\u1eafn v\u00e0o \u0111\u01a1n');
    }

    function renderFeedback(errText = '') {
      feedback.innerHTML = '';
      if (ms.loading) {
        feedback.appendChild(el(doc, 'div', 'tt-ol-note-box', '\u0110ang t\u00ecm \u0111\u01a1n...'));
        syncOk();
        return;
      }
      if (errText) {
        const eb = el(doc, 'div', 'tt-ol-note-box', errText);
        eb.setAttribute('data-attach-error', 'true');
        eb.style.color = '#B91C1C';
        feedback.appendChild(eb);
      }
      if (ms.orderCode) {
        feedback.appendChild(el(doc, 'div', 'tt-ol-label', `\u0110\u01a1n ${ms.orderCode} \u2014 ch\u1ecdn d\u1ecbch v\u1ee5 \u0111\u1ec3 g\u1eafn (kh\u00f4ng t\u1ef1 ch\u1ecdn):`));
        const list = el(doc, 'div');
        list.setAttribute('data-attach-choices', 'true');
        list.style.display = 'flex';
        list.style.flexDirection = 'column';
        list.style.gap = '6px';
        const sorted = ms.items.slice().sort((x, y) => Number(matchesThreadSupplier(y)) - Number(matchesThreadSupplier(x)));
        const addChoice = (value, titleTxt, subTxt) => {
          const row = el(doc, 'label');
          row.style.display = 'flex';
          row.style.alignItems = 'flex-start';
          row.style.gap = '8px';
          row.style.padding = '8px 10px';
          row.style.border = '1px solid #E2E8F0';
          row.style.borderRadius = '8px';
          row.style.cursor = 'pointer';
          const radio = doc.createElement('input');
          radio.type = 'radio';
          radio.name = 'attach-target';
          radio.value = value;
          radio.checked = ms.choice === value;
          radio.setAttribute('data-attach-choice', value);
          radio.addEventListener('change', () => {
            ms.choice = value;
            ms.mismatch = null;
            renderFeedback();
          });
          const txt = el(doc, 'span');
          txt.appendChild(el(doc, 'strong', '', titleTxt));
          if (subTxt) {
            const sub = el(doc, 'div', '', subTxt);
            sub.style.fontSize = '12px';
            sub.style.opacity = '0.8';
            txt.appendChild(sub);
          }
          row.append(radio, txt);
          list.appendChild(row);
        };
        for (const it of sorted) {
          const nightsN = Math.max(1, Number(it.nights) || 1);
          const dateTxt = it.checkIn ? formatDateDesktopRange(String(it.checkIn).slice(0, 10), String(it.checkOut || '').slice(0, 10)) : '';
          addChoice(
            it.itemId,
            `${it.supplierName || it.title || 'Kh\u00e1ch s\u1ea1n'}${matchesThreadSupplier(it) ? ' (kh\u1edbp NCC)' : ''}`,
            [dateTxt, `${nightsN} \u0111\u00eam`, it.roomsCount ? `${it.roomsCount} ph\u00f2ng` : '', it.supplierCodeRef ? `CODE ${it.supplierCodeRef}` : 'Ch\u1edd CODE'].filter(Boolean).join(' \u00b7 ')
          );
        }
        addChoice(NEW_SERVICE, 'Th\u00eam th\u00e0nh d\u1ecbch v\u1ee5 m\u1edbi', 'T\u1ea1o d\u1ecbch v\u1ee5 kh\u00e1ch s\u1ea1n m\u1edbi trong \u0111\u01a1n t\u1eeb lu\u1ed3ng n\u00e0y (kh\u00f4ng g\u1eedi l\u1ea1i email, kh\u00f4ng tr\u1eeb qu\u1ef9 l\u1ea7n 2).');
        feedback.appendChild(list);
      }
      if (ms.mismatch) {
        const box = el(doc, 'div', 'tt-ol-note-box');
        box.setAttribute('data-commit-qty-mismatch', 'true');
        box.style.border = '1px solid #F59E0B';
        box.style.background = '#FFFBEB';
        box.appendChild(el(doc, 'strong', '', '\u0110\u1ed1i chi\u1ebfu s\u1ed1 \u0111\u00eam qu\u1ef9 Commit'));
        const l1 = el(doc, 'div', '', `S\u1ed1 \u0111\u00eam \u0111\u00e3 tr\u1eeb qu\u1ef9 Commit (lu\u1ed3ng email): ${ms.mismatch.expected} \u0111\u00eam`);
        const l2 = el(doc, 'div', '', `S\u1ed1 \u0111\u00eam d\u1ecbch v\u1ee5 trong \u0111\u01a1n ${ms.orderCode}: ${ms.mismatch.actual} \u0111\u00eam`);
        const l3 = el(doc, 'div', '', 'Hai s\u1ed1 n\u00e0y kh\u00e1c nhau. N\u1ebfu b\u1ea5m x\u00e1c nh\u1eadn, h\u1ec7 th\u1ed1ng v\u1eabn g\u1eafn lu\u1ed3ng v\u00e0o d\u1ecbch v\u1ee5 n\u00e0y v\u00e0 gi\u1eef nguy\u00ean s\u1ed1 \u0111\u00eam \u0111\u00e3 tr\u1eeb; h\u00e3y ki\u1ec3m tra l\u1ea1i qu\u1ef9 Commit n\u1ebfu c\u1ea7n.');
        l3.style.marginTop = '4px';
        box.append(l1, l2, l3);
        feedback.appendChild(box);
      }
      syncOk();
    }

    async function findOrder() {
      const code = codeInp.value.trim().toUpperCase().replace(/\s+/g, '');
      ms.orderCode = '';
      ms.items = [];
      ms.choice = '';
      ms.mismatch = null;
      if (!/^TIMES[A-Z]*\d{3,}$/.test(code)) {
        renderFeedback('M\u00e3 \u0111\u01a1n ch\u01b0a \u0111\u00fang \u0111\u1ecbnh d\u1ea1ng TIMESBK...');
        return;
      }
      ms.loading = true;
      renderFeedback();
      try {
        const res = await client.getOrderDetail(code);
        if (destroyed) return;
        const ord = res?.order || res?.data?.order || null;
        if (!ord || !ord.orderCode) throw Object.assign(new Error('NOT_FOUND'), { status: 404 });
        const ordSt = String(ord.status || '').toLowerCase();
        if (ord.isLocked === true || ord.isDeleted === true || ordSt === 'cancelled' || ordSt === 'deleted') {
          ms.loading = false;
          renderFeedback(`\u0110\u01a1n ${code} \u0111ang kh\u00f3a ho\u1eb7c \u0111\u00e3 h\u1ee7y/x\u00f3a, kh\u00f4ng th\u1ec3 g\u1eafn lu\u1ed3ng.`);
          return;
        }
        const rawItems = Array.isArray(res?.items) ? res.items : (Array.isArray(res?.orderItems) ? res.orderItems : []);
        ms.items = rawItems
          .map((it, i) => ({ ...it, itemId: it.itemId || it.id || `item_${String(i + 1).padStart(2, '0')}` }))
          .filter((it) => String(it.itemStatus || '').toLowerCase() !== 'cancelled'
            && String(it.serviceType || 'hotel').toLowerCase() === 'hotel');
        ms.orderCode = String(ord.orderCode).trim().toUpperCase();
        ms.loading = false;
        renderFeedback();
      } catch (err) {
        if (destroyed) return;
        ms.loading = false;
        const notFound = err?.status === 404 || /NOT_FOUND/i.test(String(err?.code || err?.message || ''));
        renderFeedback(notFound
          ? `Kh\u00f4ng t\u00ecm th\u1ea5y \u0111\u01a1n ${code}. Kh\u00f4ng t\u1ef1 t\u1ea1o \u0111\u01a1n m\u1edbi.`
          : (err?.message || 'Kh\u00f4ng t\u00ecm \u0111\u01b0\u1ee3c \u0111\u01a1n.'));
      }
    }

    async function submitAttach() {
      if (ms.busy || !ms.orderCode || !ms.choice || roleFlags.isPersonaReadOnly) return;
      if (typeof client?.attachPendingThreadToOrder !== 'function') {
        ctx.onToast?.('OpsClient ch\u01b0a h\u1ed7 tr\u1ee3 g\u1eafn lu\u1ed3ng v\u00e0o \u0111\u01a1n.', 'warn');
        return;
      }
      ms.busy = true;
      syncOk();
      const isNew = ms.choice === NEW_SERVICE;
      try {
        await client.attachPendingThreadToOrder({
          threadDocId: th.threadDocId,
          orderCode: ms.orderCode,
          ...(isNew ? { addAsNewService: true } : { targetItemId: ms.choice }),
          ...(ms.mismatch ? { confirmQtyMismatch: true } : {})
        });
        if (destroyed) return;
        ctx.onToast?.(`\u0110\u00e3 g\u1eafn lu\u1ed3ng email v\u00e0o \u0111\u01a1n ${ms.orderCode}.`, 'success');
        closeInlineModal();
        pendingThreads = pendingThreads.filter((x) => x.threadDocId !== th.threadDocId);
        pendingAttachCount = pendingThreads.length;
        updateTabsUi();
        renderPendingAttachView();
        loadPendingThreads({ silent: true });
      } catch (err) {
        if (destroyed) return;
        ms.busy = false;
        const errCode = String(err?.code || err?.payload?.error || '');
        if (err?.status === 409 && errCode === 'COMMIT_QTY_MISMATCH') {
          ms.mismatch = {
            expected: Number(err?.payload?.expectedRoomNights) || 0,
            actual: Number(err?.payload?.actualRoomNights) || 0
          };
          renderFeedback();
          return;
        }
        renderFeedback(err?.message || 'Kh\u00f4ng th\u1ec3 g\u1eafn lu\u1ed3ng v\u00e0o \u0111\u01a1n.');
      }
    }

    findBtn.addEventListener('click', findOrder);
    codeInp.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        findOrder();
      }
    });
    codeInp.addEventListener('input', () => {
      if (ms.orderCode) {
        ms.orderCode = '';
        ms.items = [];
        ms.choice = '';
        ms.mismatch = null;
        renderFeedback();
      }
    });
    okBtn.addEventListener('click', submitAttach);

    modal.append(head, body, foot);
    backdrop.appendChild(modal);
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeInlineModal();
    });
    const mountRoot = doc.getElementById('tt-ops-root') || hostEl;
    mountRoot.appendChild(backdrop);
    activeModalEl = backdrop;
    lockBackgroundScroll(true);
    renderFeedback();
  }

  function renderPendingAttachView() {
    metaRow.innerHTML = '';
    const bar = el(doc, 'div', 'tt-ol-meta-left');
    bar.style.display = 'flex';
    bar.style.flexWrap = 'wrap';
    bar.style.alignItems = 'center';
    bar.style.gap = '8px';

    const qFold = normalizeFold(state.q);
    const filtered = pendingThreads.filter((th) => {
      if (!qFold) return true;
      return normalizeFold([
        th.supplierName,
        th.supplierCode,
        th.guestRepName,
        th.suggestedCode,
        th.salesEmail,
        th.checkIn,
        th.checkOut
      ].join(' ')).includes(qFold);
    });
    bar.appendChild(el(doc, 'span', 'tt-ol-scope-pill', `${filtered.length} lu\u1ed3ng ch\u1edd g\u1eafn \u0111\u01a1n`));
    metaRow.appendChild(bar);

    resultsSlot.innerHTML = '';
    if (pendingLoading && pendingThreads.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', '\u0110ang t\u1ea3i danh s\u00e1ch Ch\u1edd g\u1eafn \u0111\u01a1n...'));
      resultsSlot.appendChild(box);
      return;
    }
    if (pendingError) {
      const box = el(doc, 'div', 'tt-ol-state-box is-error');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Kh\u00f4ng th\u1ec3 t\u1ea3i Ch\u1edd g\u1eafn \u0111\u01a1n'));
      box.appendChild(el(doc, 'div', '', pendingError));
      const retry = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Th\u1eed l\u1ea1i');
      retry.type = 'button';
      retry.style.marginTop = '10px';
      retry.addEventListener('click', () => loadPendingThreads());
      box.appendChild(retry);
      resultsSlot.appendChild(box);
      return;
    }
    if (filtered.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Ch\u01b0a c\u00f3 lu\u1ed3ng n\u00e0o ch\u1edd g\u1eafn \u0111\u01a1n'));
      box.appendChild(el(doc, 'div', '', 'Email g\u1eedi t\u1eeb T\u1ea1o nhanh v\u1edbi \u00f4 "\u0110\u00e3 c\u00f3 \u0111\u01a1n, g\u1eafn m\u00e3 sau" s\u1ebd xu\u1ea5t hi\u1ec7n t\u1ea1i \u0111\u00e2y.'));
      resultsSlot.appendChild(box);
      return;
    }

    const listWrap = el(doc, 'div', 'tt-ol-pending-attach-list');
    listWrap.setAttribute('data-pending-attach-list', 'true');
    listWrap.style.display = 'flex';
    listWrap.style.flexDirection = 'column';
    listWrap.style.gap = '10px';

    for (const th of filtered) {
      const card = el(doc, 'article', 'tt-ol-card');
      card.setAttribute('data-pending-thread-id', th.threadDocId);

      const top = el(doc, 'div', 'tt-ol-card-top');
      const topLeft = el(doc, 'div', 'tt-ol-card-top-left');
      topLeft.style.flexWrap = 'wrap';
      topLeft.style.gap = '6px';
      topLeft.appendChild(el(doc, 'span', 'tt-ol-badge st-waiting_supplier', 'Ch\u1edd g\u1eafn \u0111\u01a1n'));
      if (th.suggestedCode) {
        topLeft.appendChild(el(doc, 'span', 'tt-ol-scope-pill', `CODE g\u1ee3i \u00fd: ${th.suggestedCode}`));
      }
      const commitMeta = describePendingCommit(th);
      const commitBadge = el(doc, 'span', `tt-ol-badge ${commitMeta.cls}`, commitMeta.label);
      commitBadge.setAttribute('data-pending-commit-status', th.commitStatus || 'none');
      top.append(topLeft, commitBadge);
      card.appendChild(top);

      card.appendChild(el(doc, 'h2', 'tt-ol-service-name', th.supplierName));

      const metaParts = [];
      if (th.guestRepName) metaParts.push(`Kh\u00e1ch: ${th.guestRepName}`);
      if (th.checkIn) metaParts.push(`Ng\u00e0y \u1edf: ${formatDateDesktopRange(th.checkIn, th.checkOut)}`);
      if (th.roomsCount) metaParts.push(`${th.roomsCount} ph\u00f2ng`);
      if (th.nights) metaParts.push(`${th.nights} \u0111\u00eam`);
      if (th.salesEmail && !roleFlags.isSalesOnly) metaParts.push(`Sales: ${th.salesEmail}`);
      if (metaParts.length > 0) card.appendChild(el(doc, 'div', 'tt-ol-party-row', metaParts.join(' \u00b7 ')));

      const actBar = el(doc, 'div', 'tt-ol-card-foot-area');
      actBar.style.marginTop = '10px';
      actBar.style.display = 'flex';
      actBar.style.flexWrap = 'wrap';
      actBar.style.alignItems = 'center';
      actBar.style.gap = '8px';

      if (!roleFlags.isPersonaReadOnly) {
        const attachBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'G\u1eafn v\u00e0o \u0111\u01a1n');
        attachBtn.type = 'button';
        attachBtn.setAttribute('data-action', 'attach-pending-thread');
        attachBtn.setAttribute('data-thread-id', th.threadDocId);
        attachBtn.addEventListener('click', () => openAttachPendingModal(th));
        actBar.appendChild(attachBtn);
      }
      if (/^https:\/\/mail\.google\.com\//.test(th.gmailWebUrl)) {
        const mailLink = el(doc, 'a', 'tt-ol-btn tt-ol-btn-sm tt-ol-btn-soft', 'M\u1edf th\u01b0 g\u1ed1c');
        mailLink.setAttribute('href', th.gmailWebUrl);
        mailLink.setAttribute('target', '_blank');
        mailLink.setAttribute('rel', 'noopener noreferrer');
        actBar.appendChild(mailLink);
      }
      card.appendChild(actBar);
      listWrap.appendChild(card);
    }
    resultsSlot.appendChild(listWrap);
  }

  async function loadPendingThreads({ silent = false } = {}) {
    if (!client || typeof client.listPendingAttachThreads !== 'function') {
      pendingLoading = false;
      pendingError = 'Ch\u01b0a k\u1ebft n\u1ed1i API danh s\u00e1ch Ch\u1edd g\u1eafn \u0111\u01a1n.';
      if (state.orderType === 'PENDING_ATTACH') renderPendingAttachView();
      return;
    }
    if (!silent) {
      pendingLoading = true;
      pendingError = '';
      if (state.orderType === 'PENDING_ATTACH') renderPendingAttachView();
    }
    refreshBtn.disabled = true;
    try {
      const res = await client.listPendingAttachThreads({ limit: 200 });
      if (destroyed) return;
      const rawArr = res?.threads || res?.items || res?.rows || [];
      pendingThreads = (Array.isArray(rawArr) ? rawArr : []).map(normalizePendingThread).filter((t) => t.threadDocId);
      pendingAttachCount = pendingThreads.length;
      pendingLoading = false;
      pendingError = '';
      updateTabsUi();
      if (state.orderType === 'PENDING_ATTACH') renderPendingAttachView();
    } catch (err) {
      if (destroyed) return;
      pendingLoading = false;
      pendingError = err?.message || 'L\u1ed7i k\u1ebft n\u1ed1i khi t\u1ea3i Ch\u1edd g\u1eafn \u0111\u01a1n.';
      if (state.orderType === 'PENDING_ATTACH') renderPendingAttachView();
    } finally {
      if (!destroyed) refreshBtn.disabled = false;
    }
  }

  function createChevronUpSvg() {
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const poly = doc.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    poly.setAttribute('points', '18 15 12 9 6 15');
    svg.appendChild(poly);
    return svg;
  }

  function buildAuthorizedSummaryMetrics(summary) {
    const pendingPriceLbl = summary.hasPendingPrice ? 'Chờ giá bán' : 'Chờ giá/NET';
    const pendingNetLbl = summary.hasPendingNet ? 'Chờ NET' : 'Chờ giá/NET';
    const metrics = [
      { key: 'totalReceivable', label: 'Tổng thu', value: summary.totalReceivable, pendingLabel: pendingPriceLbl },
      { key: 'actualReceived', label: 'Thực thu', value: summary.actualReceived, pendingLabel: 'Chờ giá/NET' },
      { key: 'remainingReceivable', label: 'Còn thu', value: summary.remainingReceivable, pendingLabel: pendingPriceLbl }
    ];
    if (roleFlags.isTaxAccountant) {
      return metrics;
    }
    metrics.push({
      key: 'totalPayable',
      label: 'Tổng chi',
      value: summary.totalPayable,
      pendingLabel: pendingNetLbl
    });
    if (roleFlags.canSeeActualPaid) {
      metrics.push(
        { key: 'actualPaid', label: 'Thực chi', value: summary.actualPaid, pendingLabel: 'Chờ NET' },
        { key: 'remainingPayable', label: 'Còn chi', value: summary.remainingPayable, pendingLabel: pendingNetLbl }
      );
    }
    if (roleFlags.showProfitCol) {
      metrics.push(
        { key: 'projectedProfit', label: 'LN dự kiến', value: summary.projectedProfit, pendingLabel: 'Chờ giá/NET' },
        { key: 'actualProfit', label: 'LN thực tế', value: summary.actualProfit, pendingLabel: 'Chờ giá/NET', highlight: true }
      );
    }
    return metrics;
  }

  function renderOrderListSummaryBar({ summary, currentPage, totalPages }) {
    summaryBarSlot.innerHTML = '';
    if (!summary || state.orderType === 'PENDING_ATTACH' || state.orderType === 'CTV_REQUESTS') return;

    const isMob = Number(win?.innerWidth || 1366) < 768;
    const metrics = buildAuthorizedSummaryMetrics(summary);
    const activeCount = Math.max(0, Number(summary.activeOrderCount) || 0);
    const pendingCount = Math.max(0, Number(summary.pendingPriceOrNetCount) || 0);
    const cancelledExcluded = Math.max(0, Number(summary.cancelledExcludedCount) || 0);

    if (isMob) {
      // D02 Mobile: Floating sleek bar above .ops-bottom-nav (z-index 9995), 3 collapsed metrics + ^ detail toggle
      // STRICT: ZERO "Trang" text and ZERO pagination buttons on Mobile!
      const bar = el(doc, 'section', 'tt-ol-summary-bar is-mobile');
      bar.setAttribute('data-order-list-summary-bar', 'true');
      bar.setAttribute('data-summary-layout', 'mobile');
      bar.setAttribute('data-active-order-count', String(activeCount));
      bar.setAttribute('data-cancelled-excluded-count', String(cancelledExcluded));
      bar.setAttribute('data-pending-price-net-count', String(pendingCount));

      if (mobileSummaryExpanded) {
        const detail = el(doc, 'div', 'tt-ol-sum-mob-detail');
        detail.setAttribute('data-mobile-summary-detail', 'true');
        const detailHead = el(doc, 'div', 'tt-ol-sum-mob-detail-head');
        detailHead.appendChild(el(doc, 'span', 'tt-ol-sum-title', 'TỔNG THEO BỘ LỌC'));
        const metaTxt = pendingCount > 0
          ? `${activeCount} đơn \u00b7 ${pendingCount} chờ giá/NET`
          : `${activeCount} đơn`;
        const metaSpan = el(doc, 'span', 'tt-ol-sum-meta', metaTxt);
        if (pendingCount > 0) metaSpan.setAttribute('data-summary-pending-badge', 'true');
        detailHead.appendChild(metaSpan);
        detail.appendChild(detailHead);

        const grid = el(doc, 'div', 'tt-ol-sum-mob-detail-grid');
        for (const m of metrics) {
          const item = el(doc, 'div', `tt-ol-sum-mob-detail-item${m.highlight ? ' is-highlight' : ''}`);
          item.setAttribute('data-summary-metric', m.key);
          item.appendChild(el(doc, 'span', 'tt-ol-sum-mob-k', m.label));
          const isPend = m.value === null || m.value === undefined;
          const valEl = el(
            doc,
            'span',
            `tt-ol-sum-mob-v${isPend ? ' is-pending' : ''}`,
            formatSummaryVndComma(m.value, m.pendingLabel)
          );
          valEl.setAttribute('data-summary-metric-val', m.key);
          item.appendChild(valEl);
          grid.appendChild(item);
        }
        detail.appendChild(grid);
        bar.appendChild(detail);
      }

      const byKey = new Map(metrics.map((m) => [m.key, m]));
      const collapsedKeys = roleFlags.isTaxAccountant
        ? ['totalReceivable', 'actualReceived', 'remainingReceivable']
        : (roleFlags.isPaymentAccountant
          ? ['totalReceivable', 'totalPayable', 'remainingPayable']
          : ['totalReceivable', 'totalPayable', 'actualProfit']);

      const row = el(doc, 'div', 'tt-ol-sum-mob-row');
      row.setAttribute('data-mobile-summary-collapsed-row', 'true');
      for (const k of collapsedKeys) {
        const m = byKey.get(k);
        if (!m) continue;
        const isHi = k === 'actualProfit' || (roleFlags.isTaxAccountant && k === 'remainingReceivable') || (roleFlags.isPaymentAccountant && k === 'remainingPayable');
        const cell = el(doc, 'div', `tt-ol-sum-mob-cell${isHi ? ' is-highlight' : ''}`);
        cell.setAttribute('data-mobile-collapsed-metric', m.key);
        cell.appendChild(el(doc, 'span', 'tt-ol-sum-mob-k', m.label));
        const isPend = m.value === null || m.value === undefined;
        const vEl = el(
          doc,
          'span',
          `tt-ol-sum-mob-v${isPend ? ' is-pending' : ''}`,
          formatSummaryVndComma(m.value, m.pendingLabel)
        );
        vEl.setAttribute('data-mobile-collapsed-val', m.key);
        cell.appendChild(vEl);
        row.appendChild(cell);
      }

      const toggleBtn = el(doc, 'button', `tt-ol-sum-mob-toggle${mobileSummaryExpanded ? ' is-expanded' : ''}`);
      toggleBtn.type = 'button';
      toggleBtn.setAttribute('data-action', 'toggle-mobile-summary-detail');
      toggleBtn.setAttribute('aria-expanded', mobileSummaryExpanded ? 'true' : 'false');
      toggleBtn.setAttribute('aria-label', mobileSummaryExpanded ? 'Thu gọn tổng theo bộ lọc' : 'Mở chi tiết tổng theo bộ lọc');
      toggleBtn.appendChild(createChevronUpSvg());
      toggleBtn.addEventListener('click', () => {
        mobileSummaryExpanded = !mobileSummaryExpanded;
        renderOrderListSummaryBar({ summary, currentPage, totalPages });
      });
      row.appendChild(toggleBtn);

      bar.appendChild(row);
      summaryBarSlot.appendChild(bar);
      return;
    }

    // D01 Desktop: Floating Tourkit bottom bar with filter totals + real server pagination
    const bar = el(doc, 'section', 'tt-ol-summary-bar is-desktop');
    bar.setAttribute('data-order-list-summary-bar', 'true');
    bar.setAttribute('data-summary-layout', 'desktop');
    bar.setAttribute('data-active-order-count', String(activeCount));
    bar.setAttribute('data-cancelled-excluded-count', String(cancelledExcluded));
    bar.setAttribute('data-pending-price-net-count', String(pendingCount));

    const topRow = el(doc, 'div', 'tt-ol-sum-top');
    const topLeft = el(doc, 'div', 'tt-ol-sum-top-left');
    topLeft.appendChild(el(doc, 'span', 'tt-ol-sum-title', 'TỔNG THEO BỘ LỌC'));
    topLeft.appendChild(el(doc, 'span', 'tt-ol-sum-meta', `${activeCount} đơn`));
    if (pendingCount > 0) {
      topLeft.appendChild(el(doc, 'span', 'tt-ol-sum-meta', '\u00b7'));
      const pendBadge = el(doc, 'span', 'tt-ol-sum-pending-badge', `${pendingCount} chờ giá/NET`);
      pendBadge.setAttribute('data-summary-pending-badge', 'true');
      topLeft.appendChild(pendBadge);
    }

    const topRight = el(doc, 'div', 'tt-ol-sum-top-right');
    const pagerWrap = el(doc, 'div', 'tt-ol-sum-pager');
    pagerWrap.setAttribute('data-summary-pagination', 'true');
    const pageText = el(doc, 'span', 'tt-ol-sum-page-text', `Trang ${currentPage} / ${totalPages}`);
    pageText.setAttribute('data-summary-page-indicator', 'true');
    pagerWrap.appendChild(pageText);

    const goToPage = (targetPage) => {
      const clamped = Math.min(totalPages, Math.max(1, Math.floor(Number(targetPage) || 1)));
      if (clamped === currentPage) return;
      state.page = clamped;
      state.scrollTop = 0;
      syncSharedState(ctx, state);
      loadData({ keepScroll: false });
    };

    const prevBtn = el(doc, 'button', 'tt-ol-sum-page-btn', '\u2039');
    prevBtn.type = 'button';
    prevBtn.disabled = currentPage <= 1;
    prevBtn.setAttribute('data-page-action', 'prev');
    prevBtn.setAttribute('aria-label', 'Trang trước');
    prevBtn.addEventListener('click', () => goToPage(currentPage - 1));
    pagerWrap.appendChild(prevBtn);

    const seq = buildOrderListPaginationSequence(currentPage, totalPages);
    for (const item of seq) {
      if (item === '...') {
        pagerWrap.appendChild(el(doc, 'span', 'tt-ol-sum-page-ellipsis', '...'));
        continue;
      }
      const pBtn = el(doc, 'button', `tt-ol-sum-page-btn${item === currentPage ? ' is-active' : ''}`, String(item));
      pBtn.type = 'button';
      pBtn.setAttribute('data-page-num', String(item));
      if (item === currentPage) pBtn.setAttribute('aria-current', 'page');
      pBtn.addEventListener('click', () => goToPage(item));
      pagerWrap.appendChild(pBtn);
    }

    const nextBtn = el(doc, 'button', 'tt-ol-sum-page-btn', '\u203a');
    nextBtn.type = 'button';
    nextBtn.disabled = currentPage >= totalPages;
    nextBtn.setAttribute('data-page-action', 'next');
    nextBtn.setAttribute('aria-label', 'Trang sau');
    nextBtn.addEventListener('click', () => goToPage(currentPage + 1));
    pagerWrap.appendChild(nextBtn);

    topRight.append(pagerWrap, el(doc, 'span', 'tt-ol-sum-unit', 'VND'));
    topRow.append(topLeft, topRight);
    bar.appendChild(topRow);

    const metricsRow = el(doc, 'div', 'tt-ol-sum-metrics');
    for (const m of metrics) {
      const cell = el(doc, 'div', `tt-ol-sum-metric${m.highlight ? ' is-highlight' : ''}`);
      cell.setAttribute('data-summary-metric', m.key);
      cell.appendChild(el(doc, 'span', 'tt-ol-sum-metric-k', m.label));
      const isPend = m.value === null || m.value === undefined;
      const valEl = el(
        doc,
        'span',
        `tt-ol-sum-metric-v${isPend ? ' is-pending' : ''}`,
        formatSummaryVndComma(m.value, m.pendingLabel)
      );
      valEl.setAttribute('data-summary-metric-val', m.key);
      cell.appendChild(valEl);
      metricsRow.appendChild(cell);
    }
    bar.appendChild(metricsRow);
    summaryBarSlot.appendChild(bar);
  }

  function renderResults() {
    if (destroyed) return;
    closeActionMenu();
    if (state.orderType === 'PENDING_ATTACH') {
      summaryBarSlot.innerHTML = '';
      renderPendingAttachView();
      return;
    }
    if (state.orderType === 'CTV_REQUESTS') {
      summaryBarSlot.innerHTML = '';
      renderCtvRequestsView();
      return;
    }
    const isMobViewport = Number(win?.innerWidth || 1366) < 768;
    const filtered = filterOrdersLocally(allOrders, state, roleFlags);
    const curPageSizeVal = pageSizeState.getPageSize();
    const hasServerPagination = Boolean(
      !isMobViewport
      && curPageSizeVal !== 'all'
      && serverListMeta.total !== null
      && serverListMeta.total > allOrders.length
    );
    const pageSizeNum = curPageSizeVal === 'all' ? Math.max(1, filtered.length || 1) : Math.max(1, Number(curPageSizeVal) || 10);
    const displayTotalCount = hasServerPagination ? serverListMeta.total : filtered.length;
    const totalPages = (isMobViewport || curPageSizeVal === 'all')
      ? 1
      : (hasServerPagination
        ? Math.max(1, Number(serverListMeta.totalPages) || Math.ceil(displayTotalCount / pageSizeNum))
        : Math.max(1, Math.ceil(displayTotalCount / pageSizeNum)));
    const currentPage = Math.min(totalPages, Math.max(1, Math.floor(Number(state.page) || serverListMeta.page || 1)));
    state.page = currentPage;

    let pageItems;
    let isProgressiveAll = false;
    let hasMoreProgressive = false;
    let remainingProgressive = 0;

    if (isMobViewport) {
      // D02 Mobile: scroll through ALL matched orders (ZERO pagination truncation on Mobile)
      pageItems = filtered;
    } else if (hasServerPagination) {
      // Server already sliced offset..offset+limit
      pageItems = filtered;
    } else if (curPageSizeVal === 'all') {
      const prog = pageSizeState.slice(filtered);
      pageItems = prog.items;
      isProgressiveAll = prog.isProgressiveAll;
      hasMoreProgressive = prog.hasMore;
      remainingProgressive = prog.remainingCount;
    } else {
      const startIdx = (currentPage - 1) * pageSizeNum;
      pageItems = filtered.slice(startIdx, startIdx + pageSizeNum);
    }

    const page = {
      items: pageItems,
      shownCount: pageItems.length,
      totalCount: displayTotalCount,
      isProgressiveAll,
      hasMore: hasMoreProgressive,
      remainingCount: remainingProgressive
    };

    if (headCountPillEl) {
      headCountPillEl.textContent = `${page.totalCount} đơn`;
      headCountPillEl.setAttribute('data-order-count-pill', String(page.totalCount));
      if (roleFlags.isKtthT35) {
        headCountPillEl.setAttribute('data-ktth-order-count', String(page.totalCount));
      }
    }
    if (quickSourceSelEl && quickSourceSelEl.value !== (state.customerSource || '')) {
      quickSourceSelEl.value = state.customerSource || '';
    }

    // Row 5 (IMG_09): "Hiển thị X / Y đơn" + Branch dropdown/pill + Page-size selector on 1 compact row
    metaRow.innerHTML = '';
    const pagerBar = renderOpsPageSizeBar({
      doc,
      totalCount: page.totalCount,
      shownCount: page.shownCount,
      unitLabel: 'đơn',
      pageSize: pageSizeState.getPageSize(),
      extraClass: 'tt-ol-page-size-bar',
      onPageSizeChange: (nextSize) => {
        pageSizeState.setPageSize(nextSize);
        state.pageSize = pageSizeState.getPageSize();
        state.page = 1;
        state.scrollTop = 0;
        syncSharedState(ctx, state);
        if (hasServerPagination) {
          loadData({ keepScroll: false });
        } else {
          renderResults();
        }
      }
    });

    const rightControls = el(doc, 'div', 'tt-ol-meta-right');
    if (roleFlags.canFilterBranch) {
      const quickBranchSel = doc.createElement('select');
      quickBranchSel.className = 'tt-ol-branch-select';
      quickBranchSel.setAttribute('data-action', 'quick-branch-filter');
      quickBranchSel.setAttribute('aria-label', 'Chọn chi nhánh');

      const allBrOpt = doc.createElement('option');
      allBrOpt.value = '';
      allBrOpt.textContent = 'Tất cả chi nhánh';
      quickBranchSel.appendChild(allBrOpt);

      const branchOptions = buildCanonicalBranchOptions(allOrders, state.branch);
      const selectedBrCode = formatCanonicalBranchCode(state.branch);
      for (const brOpt of branchOptions) {
        const opt = doc.createElement('option');
        opt.value = brOpt.value;
        opt.textContent = brOpt.label;
        if (selectedBrCode && selectedBrCode === brOpt.code) {
          opt.selected = true;
        }
        quickBranchSel.appendChild(opt);
      }

      quickBranchSel.addEventListener('change', () => {
        state.branch = quickBranchSel.value;
        state.page = 1;
        state.scrollTop = 0;
        pageSizeState.resetVisibleLimit();
        syncSharedState(ctx, state);
        renderFilterButtonLabel();
        renderActiveFilterChips();
        if (state.filterOpen) renderFilterPanel();
        loadData({ keepScroll: false });
      });
      rightControls.appendChild(quickBranchSel);
    } else if (!roleFlags.isSalesOnly && roleFlags.branchScopeLabel) {
      rightControls.appendChild(el(doc, 'span', 'tt-ol-scope-pill', roleFlags.branchScopeLabel));
    }

    const pageSizeCtrl = pagerBar.querySelector('.ops-page-size-ctrl');
    if (pageSizeCtrl) {
      rightControls.appendChild(pageSizeCtrl);
    }
    pagerBar.appendChild(rightControls);
    metaRow.appendChild(pagerBar);

    resultsSlot.innerHTML = '';

    if (isLoading && allOrders.length === 0) {
      summaryBarSlot.innerHTML = '';
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Đang tải danh sách đơn...'));
      box.appendChild(el(doc, 'div', '', 'Vui lòng chờ trong giây lát.'));
      resultsSlot.appendChild(box);
      return;
    }

    if (errorMsg) {
      summaryBarSlot.innerHTML = '';
      const box = el(doc, 'div', 'tt-ol-state-box is-error');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không thể tải danh sách đơn'));
      box.appendChild(el(doc, 'div', '', errorMsg));
      const retry = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Thử tải lại');
      retry.type = 'button';
      retry.style.marginTop = '10px';
      retry.addEventListener('click', () => loadData({ keepScroll: false }));
      box.appendChild(retry);
      resultsSlot.appendChild(box);
      return;
    }

    if (page.totalCount === 0) {
      summaryBarSlot.innerHTML = '';
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Chưa có đơn hàng phù hợp'));
      box.appendChild(el(doc, 'div', '', 'Thử thay đổi bộ lọc hoặc tạo đơn mới ngay.'));
      resultsSlot.appendChild(box);
      return;
    }

    // Mobile cards (shown <= 768px)
    const cardsWrap = el(doc, 'div', `tt-ol-cards${roleFlags.isKtthT35 ? ' is-ktth-t35' : ''}`);
    cardsWrap.setAttribute('data-layout-mode', roleFlags.layoutMode);
    page.items.forEach((order) => {
      cardsWrap.appendChild(buildMobileCard(order));
    });
    resultsSlot.appendChild(cardsWrap);

    // Desktop 3-role 1-row-per-order table (shown > 768px for ALL 3 roles — IMG_15)
    resultsSlot.appendChild(buildDesktopOrderTable(page.items));

    // Progressive Load More button when pageSize === 'all' and more rows remain
    if (page.isProgressiveAll && page.hasMore) {
      const moreBtn = renderOpsLoadMoreButton({
        doc,
        remainingCount: page.remainingCount,
        batchSize: 100,
        unitLabel: 'đơn',
        onLoadMore: () => {
          pageSizeState.loadMore(100);
          renderResults();
        }
      });
      if (moreBtn) resultsSlot.appendChild(moreBtn);
    }

    // #7.1 Admin-only soft-delete cleanup zone (clean drafts without CODE and without payments only)
    const adminZone = buildAdminSoftDeleteZone(filtered);
    if (adminZone) resultsSlot.appendChild(adminZone);

    // v6.11.65 (Item #9 — D01/D02): Render floating bottom Filter Summary Bar
    const canUseServerSummary = Boolean(
      serverListMeta.filterSummary
      && (hasServerPagination || filtered.length === allOrders.length)
    );
    const activeSummary = canUseServerSummary
      ? serverListMeta.filterSummary
      : computeLocalOrderListFilterSummary(filtered, roleFlags);
    renderOrderListSummaryBar({
      summary: activeSummary,
      currentPage,
      totalPages
    });
  }

  async function loadData({ keepScroll = true, silent = false } = {}) {
    if (!silent) {
      isLoading = true;
      errorMsg = '';
      renderResults();
    }
    refreshBtn.disabled = true;

    try {
      if (!client || typeof client.listOrders !== 'function') {
        throw new Error('OpsClient chưa được khởi tạo.');
      }

      const queryFilter = buildCurrentListFilterPayload();

      const ordersPromise = client.listOrders(queryFilter);
      const uncPromise = typeof client.getUncAlerts === 'function'
        ? client.getUncAlerts().catch(() => null)
        : Promise.resolve(null);
      const ctvCountPromise = typeof client.listUnifiedCtvRequests === 'function'
        ? client.listUnifiedCtvRequests({ statusFilter: 'actionable', limit: 50 }).catch(() => null)
        : (typeof client.listCtvRequests === 'function'
          ? client.listCtvRequests({ status: 'pending', limit: 50 }).catch(() => null)
          : Promise.resolve(null));

      const pendingCountPromise = typeof client.listPendingAttachThreads === 'function'
        ? client.listPendingAttachThreads({ limit: 100 }).catch(() => null)
        : Promise.resolve(null);

      const [ordersRes, uncRes, ctvRes, pendingRes] = await Promise.all([ordersPromise, uncPromise, ctvCountPromise, pendingCountPromise]);
      if (destroyed) return;
      if (pendingRes) {
        const rawPend = pendingRes?.threads || pendingRes?.items || pendingRes?.rows || [];
        pendingAttachCount = Array.isArray(rawPend) ? rawPend.length : 0;
        updateTabsUi();
      }

      const rawList = ordersRes?.orders || ordersRes?.items || ordersRes?.rows || [];
      allOrders = Array.isArray(rawList) ? rawList.map(normalizeOrderRow) : [];
      allOrders.sort((a, b) => (b.updatedAtEpoch || 0) - (a.updatedAtEpoch || 0));
      serverListMeta = {
        total: (ordersRes?.total !== undefined && ordersRes?.total !== null && Number.isFinite(Number(ordersRes.total)))
          ? Math.max(0, Number(ordersRes.total))
          : null,
        page: (ordersRes?.page !== undefined && ordersRes?.page !== null && Number.isFinite(Number(ordersRes.page)))
          ? Math.max(1, Number(ordersRes.page))
          : null,
        pageSize: (ordersRes?.pageSize !== undefined && ordersRes?.pageSize !== null && Number.isFinite(Number(ordersRes.pageSize)))
          ? Math.max(1, Number(ordersRes.pageSize))
          : null,
        totalPages: (ordersRes?.totalPages !== undefined && ordersRes?.totalPages !== null && Number.isFinite(Number(ordersRes.totalPages)))
          ? Math.max(1, Number(ordersRes.totalPages))
          : null,
        filterSummary: (ordersRes?.filterSummary && typeof ordersRes.filterSummary === 'object')
          ? ordersRes.filterSummary
          : null
      };

      if (uncRes) {
        const rawAlerts = uncRes?.alerts || uncRes?.items || [];
        uncAlerts = Array.isArray(rawAlerts) ? rawAlerts : [];
      }
      if (ctvRes) {
        const rawReqs = Array.isArray(ctvRes?.items) ? ctvRes.items : (Array.isArray(ctvRes?.requests) ? ctvRes.requests : []);
        syncUnifiedCtvCounts(ctvRes, rawReqs.map(normalizeCtvReq));
        updateTabsUi();
      }

      isLoading = false;
      errorMsg = '';
      renderUncBanner();
      renderActiveFilterChips();
      if (state.filterOpen) renderFilterPanel();
      renderResults();

      if (keepScroll && state.scrollTop > 0) {
        const targetScroll = state.scrollTop;
        requestAnimationFrame(() => {
          if (!destroyed) writeScrollPos(scroller, targetScroll);
        });
      }
    } catch (err) {
      if (destroyed) return;
      isLoading = false;
      errorMsg = err?.message || 'Lỗi kết nối máy chủ.';
      renderResults();
    } finally {
      if (!destroyed) refreshBtn.disabled = false;
    }
  }

  updateTabsUi();
  renderFilterButtonLabel();
  renderActiveFilterChips();
  renderFilterPanel();
  if (state.orderType === 'PENDING_ATTACH') {
    await loadPendingThreads();
  } else if (state.orderType === 'CTV_REQUESTS') {
    await loadCtvRequests();
  } else {
    await loadData({ keepScroll: true });
  }

  return { destroy: cleanup };
}
