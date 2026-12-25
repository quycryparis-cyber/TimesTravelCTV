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

export const OPS_ORDER_LIST_CONTRACT_VER = OPS_UI_CONTRACT_VER;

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
  Object.freeze({ key: 'estimatedCommissionDisplay', header: 'Hoa hồng dự kiến', align: 'right', width: 16 }),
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
  if (!order || typeof order !== 'object') {
    return { visible: false, variant: '', className: '', label: '', title: '' };
  }
  const vatSt = String(order.vatStatus || order.invoiceStatus || '').trim().toLowerCase();
  const invNo = String(order.invoiceNumber || '').trim();
  const hasRealInvNo = Boolean(invNo && !/^[0\-\s._/]+$/.test(invNo));
  if (vatSt === 'issued' && hasRealInvNo) {
    return {
      visible: true,
      variant: 'issued',
      className: 'ops-vat-badge ops-vat-badge--issued',
      label: 'VAT',
      title: `Đã xuất hóa đơn VAT · Số HĐ: ${invNo}`
    };
  }
  const hasRequested = vatSt === 'requested'
    || vatSt === 'verified'
    || vatSt === 'pending'
    || (vatSt === 'issued' && !hasRealInvNo)
    || (
      vatSt !== 'rejected'
      && vatSt !== 'voided'
      && (order.needsInvoice === true || Boolean(String(order.invoiceRequestId || '').trim()))
    );
  if (hasRequested) {
    return {
      visible: true,
      variant: 'requested',
      className: 'ops-vat-badge ops-vat-badge--requested',
      label: 'VAT',
      title: 'Đã yêu cầu hóa đơn VAT (chờ phát hành)'
    };
  }
  return { visible: false, variant: '', className: '', label: '', title: '' };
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
      badgeLabel: 'Đã hủy',
      isApprovedCancelled: true,
      isPendingCancel: false,
      isPartialCancelled: false
    };
  }
  if (cancelReq === 'pending_approval' || cancelReq === 'pending' || order?.hasPendingCancelRequest === true) {
    return {
      tone: 'amber',
      rowClass: 'is-cancel-pending',
      badgeLabel: 'Chờ duyệt hủy',
      isApprovedCancelled: false,
      isPendingCancel: true,
      isPartialCancelled: false
    };
  }
  if (status === 'partially_cancelled' || (cancelledItems.length > 0 && activeItems.length > 0)) {
    return {
      tone: 'amber',
      rowClass: 'is-cancel-partial',
      badgeLabel: 'Hủy một phần',
      isApprovedCancelled: false,
      isPendingCancel: false,
      isPartialCancelled: true
    };
  }
  return {
    tone: 'none',
    rowClass: '',
    badgeLabel: '',
    isApprovedCancelled: false,
    isPendingCancel: false,
    isPartialCancelled: false
  };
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
    const totalReceivableVnd = isPendingPrice
      ? ''
      : Math.max(0, Math.round(Number(r.totalReceivableVnd ?? r.totalReceivable) || 0));
    const totalPayableVnd = hasMissingNet
      ? ''
      : Math.max(0, Math.round(Number(r.totalPayableVnd ?? r.totalNet ?? r.totalPayable) || 0));
    const rawProfit = r.profitVnd ?? r.orderProfit;
    const profitVnd = (hasMissingNet || isPendingPrice || rawProfit === null || rawProfit === undefined || rawProfit === '')
      ? ''
      : Math.round(Number(rawProfit));
    const rawComm = r.estimatedCommissionDisplay ?? r.estimatedCommissionVnd ?? r.commissionAmount;
    let estimatedCommissionDisplay;
    if (hasMissingNet) {
      estimatedCommissionDisplay = 'Chờ NET';
    } else if (isPendingPrice || rawComm === null || rawComm === undefined || rawComm === '') {
      estimatedCommissionDisplay = 'Chờ đủ dữ liệu';
    } else if (typeof rawComm === 'string' && !/^-?\d+(\.\d+)?$/.test(rawComm.trim())) {
      estimatedCommissionDisplay = rawComm.trim();
    } else {
      const nComm = Number(rawComm);
      estimatedCommissionDisplay = Number.isFinite(nComm) ? Math.round(nComm) : 'Chờ đủ dữ liệu';
    }
    const remainingReceivableVnd = isPendingPrice
      ? ''
      : Math.max(0, Math.round(Number(
        r.remainingReceivableVnd
          ?? r.remainingReceivable
          ?? (Number(totalReceivableVnd || 0) - Number(r.actualReceived || 0))
      ) || 0));
    const buyerDisplayName = String(
      r.buyerDisplayName || r.ctvName || r.agencyName || (r.customerType === 'RETAIL' ? 'Khách lẻ' : '') || 'Khách lẻ'
    ).trim();
    return {
      orderCode: String(r.orderCode || '').trim(),
      supplierSummary: String(r.supplierSummary || r.serviceName || r.serviceNames || r.primaryServiceName || '').trim(),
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
      customerSource: String(r.customerSource || r.source || r.customerChannel || '').trim(),
      bookingDate: String(r.bookingDate || r.bookedDate || '').slice(0, 10)
    };
  });

  const sumRec = rows.reduce((s, r) => s + (typeof r.totalReceivableVnd === 'number' ? r.totalReceivableVnd : 0), 0);
  const sumPay = rows.reduce((s, r) => s + (typeof r.totalPayableVnd === 'number' ? r.totalPayableVnd : 0), 0);
  const sumProf = rows.reduce((s, r) => s + (typeof r.profitVnd === 'number' ? r.profitVnd : 0), 0);
  const sumRem = rows.reduce((s, r) => s + (typeof r.remainingReceivableVnd === 'number' ? r.remainingReceivableVnd : 0), 0);
  const lastRow = rows.length + 2;
  const summaryTopRow = {
    orderCode: `TỔNG (${rows.length} đơn)`,
    totalReceivableVnd: rows.length > 0 ? { formula: `SUM(G3:G${lastRow})`, value: sumRec } : 0,
    totalPayableVnd: rows.length > 0 ? { formula: `SUM(H3:H${lastRow})`, value: sumPay } : 0,
    profitVnd: rows.length > 0 ? { formula: `SUM(I3:I${lastRow})`, value: sumProf } : 0,
    remainingReceivableVnd: rows.length > 0 ? { formula: `SUM(K3:K${lastRow})`, value: sumRem } : 0
  };

  return {
    tabName,
    columns: SALES_EXPORT_14_COLUMNS.map((c) => ({ ...c })),
    rows,
    summaryTopRow
  };
}

const ORDER_TABS = Object.freeze([
  { key: 'ALL', label: 'Tất cả' },
  { key: 'BOOKING', label: 'Booking' },
  { key: 'RETAIL_SERVICE', label: 'Dịch vụ lẻ' },
  { key: 'TOUR_GROUP', label: 'Tour' },
  { key: 'CTV_REQUESTS', label: 'Yêu cầu CTV' },
  { key: 'PENDING_ATTACH', label: 'Chờ gắn đơn' }
]);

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
  { value: '', label: 'Tất cả trạng thái' },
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
    salesEmail: '',
    branch: '',
    needFixOnly: false,
    exportMonth: getCurrentVnYm(),
    pageSize: '10',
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
    return `${a.day}/${a.month} \u2192 ${b.day}/${b.month}/${b.year}`;
  }
  return `${a.day}/${a.month}/${a.year} \u2192 ${b.day}/${b.month}/${b.year}`;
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

function formatBranchLabel(branch) {
  const canonical = formatCanonicalBranchCode(branch);
  if (canonical === 'HQ') return 'Trụ sở';
  return canonical || String(branch || '').trim();
}

function formatOfficeDisplay(rawBranch, rawBranchCode) {
  const canonical = formatCanonicalBranchCode(rawBranchCode || rawBranch || '');
  if (canonical === 'HQ') return 'Trụ sở';
  if (canonical === 'VPĐN') return 'VP Đà Nẵng';
  if (canonical === 'VPHN') return 'VP Hà Nội';
  if (canonical === 'VPPT') return 'VP Phú Thọ';
  if (canonical === 'ONLINE') return 'Online';
  const raw = String(rawBranch || rawBranchCode || '').trim();
  if (!raw) return '';
  return /^vp\b/i.test(raw) ? raw : `VP ${raw}`;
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
  if (order?.ctvName) return `CTV: ${order.ctvName}`;
  if (order?.guestRepName) return `Khách: ${order.guestRepName}`;
  return 'Khách: Chưa cập nhật';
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
    openEditRequestCount: Math.max(0, Number(raw.openEditRequestCount ?? raw.needFixCount) || 0),
    hasPendingRefund: raw.hasPendingRefund === true,
    totalRooms: Math.max(0, Number(raw.totalRooms) || 0),
    primarySupplierCodeRef: String(raw.primarySupplierCodeRef || '').trim(),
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
  } else if (kind === 'check') {
    addPath('M4.5 10.5l3.5 3.5 7.5-8');
  } else if (kind === 'x') {
    addPath('M5.5 5.5l9 9M14.5 5.5l-9 9');
  } else if (kind === 'download') {
    addPath('M10 3.5v9M6.5 9.5L10 13l3.5-3.5M4 15.5h12');
  } else if (kind === 'sheet') {
    addPath('M4 4.5A1.5 1.5 0 0 1 5.5 3h9A1.5 1.5 0 0 1 16 4.5v11a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 15.5v-11z');
    addPath('M4 8h12M9 8v9');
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

function countActiveAdvancedFilters(state, roleFlags) {
  let n = 0;
  if (state.bookedFrom || state.bookedTo) n += 1;
  if (state.checkInFrom || state.checkInTo || state.dateFrom || state.dateTo) n += 1;
  if (state.checkOutFrom || state.checkOutTo) n += 1;
  if (state.status) n += 1;
  if (state.todoFilter) n += 1;
  if (state.netFilter) n += 1;
  if (roleFlags.canFilterBranch && state.branch) n += 1;
  if (roleFlags.canFilterSales && state.salesEmail) n += 1;
  if (Array.isArray(state.accountGroups) && state.accountGroups.length > 0) n += 1;
  if (state.paymentChannel) n += 1;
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
    if (state.paymentChannel) {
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
      const ers = String(ord.editRequestState || '').toLowerCase();
      if (ers !== 'open' && ers !== 'submitted_recheck') return false;
    }
    if (state.salesEmail && ord.salesEmail !== state.salesEmail.toLowerCase()) {
      return false;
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
      const targetBr = normalizeFold(state.branch).replace(/^vp\s+/, '');
      const ordBr = normalizeFold(ord.branch).replace(/^vp\s+/, '');
      if (ordBr !== targetBr) return false;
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
        ord.salesName,
        ord.branch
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

function resolveOrderListAccountingSubrole(actor = {}) {
  if (!actor || typeof actor !== 'object') return '';
  const explicit = String(actor.accountingSubrole || '').trim().toLowerCase();
  if (explicit === 'accountant_general' || explicit === 'accountant_tax' || explicit === 'accountant_payment') {
    return explicit;
  }
  const persona = String(actor.pilotPersonaActive || '').trim().toLowerCase();
  if (persona === 'accountant_tax' || persona === 'accountant_payment') return persona;
  if (persona === 'accountant') return 'accountant_general';
  if (actor.isSuperAdmin === true || actor.isFounderViewer === true) return '';
  const role = String(actor.staffRole || actor.role || '').trim().toLowerCase();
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
    || role === 'accountant'
    || role === 'ops_accountant'
    || role === 'accountant_general'
    || staffId === 'NV005'
    || perms.ops_finance === true
  ) {
    return 'accountant_general';
  }
  return '';
}

function resolveRoleContext(actor = {}) {
  const isPersonaReadOnly = Boolean(
    actor.isPilotPersonaReadOnly === true
    || actor.isPersonaReadOnly === true
    || actor.pilotPersonaActive === 'accountant'
    || actor.pilotPersonaActive === 'accountant_tax'
    || actor.pilotPersonaActive === 'accountant_payment'
    || actor.pilotPersonaActive === 'founder'
  );
  const accountingSubrole = resolveOrderListAccountingSubrole(actor);
  const isTaxAccountant = accountingSubrole === 'accountant_tax';
  const isPaymentAccountant = accountingSubrole === 'accountant_payment';
  const isSuperAdmin = !isPersonaReadOnly && actor.isSuperAdmin === true;
  const isAccountant = isSuperAdmin
    || actor.isAccountant === true
    || actor.permissions?.ops_finance === true
    || isTaxAccountant
    || isPaymentAccountant
    || actor.pilotPersonaActive === 'accountant';
  const isManager = isSuperAdmin
    || actor.isManager === true
    || actor.isFounderViewer === true
    || actor.pilotPersonaActive === 'founder';
  const isOperator = isSuperAdmin || actor.isOperator === true;
  const canViewAllBranches = isSuperAdmin || actor.canViewAllBranches === true || isAccountant;
  const hasFinanceRights = Boolean(
    actor.canViewFinancialColumns === true || isSuperAdmin || isAccountant || isManager
  );
  const isSalesOnly = Boolean(!isManager && !isAccountant && !isOperator && !isSuperAdmin);
  const isAccountantRole = Boolean(
    !isSalesOnly
    && (
      isSuperAdmin
      || actor.isAccountant === true
      || isTaxAccountant
      || isPaymentAccountant
      || actor.pilotPersonaActive === 'accountant'
      || (actor.permissions?.ops_finance === true && !isManager)
    )
  );
  const roleKind = isSalesOnly ? 'sales' : (isAccountantRole ? 'accountant' : 'manager');
  const canSeeActualPaid = (isSalesOnly || isTaxAccountant || actor.canSeeActualPaid === false)
    ? false
    : Boolean(actor.canSeeActualPaid === true || isPaymentAccountant || isSuperAdmin || isAccountant || isManager);
  const showTotalPayableCol = !isTaxAccountant;
  const showProfitCol = !isTaxAccountant && !isPaymentAccountant;
  const showCommissionCol = !isTaxAccountant && !isPaymentAccountant;
  const showNetIndicators = !isTaxAccountant && !isPaymentAccountant;
  const isAccountantOnly = Boolean(roleKind === 'accountant' && !isManager && !isSuperAdmin);
  const canShowActionMenu = Boolean(
    hasFinanceRights || isOperator || actor.permissions?.ops_finance === true || actor.permissions?.ops_vouchers === true
  );
  const showCommissionButtons = roleKind === 'accountant' && showCommissionCol;
  const canApproveCommission = !isPersonaReadOnly && showCommissionButtons && Boolean(
    isSuperAdmin || actor.canApproveCommission === true || actor.isAccountant === true || actor.permissions?.ops_commissions === true
  );
  const canAdminSoftDelete = !isPersonaReadOnly && Boolean(
    isSuperAdmin || actor.canAdminSoftDelete === true || actor.permissions?.canAdminSoftDelete === true
  );
  const canDeleteOrder = canAdminSoftDelete;
  const branchText = String(actor.branchCode || actor.branch || '').trim();
  const branchScopeLabel = canViewAllBranches
    ? 'Tất cả chi nhánh'
    : (branchText ? formatBranchLabel(branchText) : 'Chi nhánh phụ trách');

  let pageTitle = 'Danh sách đơn';
  let pageSubtitle = 'Theo dõi doanh thu, lợi nhuận và tiến độ đơn hàng theo văn phòng.';
  if (roleKind === 'sales') {
    pageTitle = 'Đơn của tôi';
    pageSubtitle = 'Quản lý danh sách đơn hàng, trạng thái CODE và công nợ khách của bạn.';
  } else if (isTaxAccountant) {
    pageTitle = 'Danh sách đơn';
    pageSubtitle = 'Kế toán Thuế (NV006) — Theo dõi tổng thu và tiến độ xuất hóa đơn VAT.';
  } else if (isPaymentAccountant) {
    pageTitle = 'Danh sách đơn';
    pageSubtitle = 'Kế toán Thanh toán (NV007) — Theo dõi công nợ phải thu và thanh toán NCC.';
  } else if (roleKind === 'accountant') {
    pageTitle = 'Danh sách đơn';
    pageSubtitle = 'Theo dõi công nợ phải thu, chứng từ thu chi và duyệt chốt đơn.';
  }

  return {
    roleKind,
    accountingSubrole,
    isTaxAccountant,
    isPaymentAccountant,
    isPersonaReadOnly,
    isSuperAdmin,
    isAccountant,
    isManager,
    isOperator,
    isAccountantOnly,
    isSalesOnly,
    canViewAllBranches,
    hasFinanceRights,
    canSeeActualPaid,
    showTotalPayableCol,
    showProfitCol,
    showCommissionCol,
    showNetIndicators,
    canShowActionMenu,
    showCommissionButtons,
    canApproveCommission,
    canAdminSoftDelete,
    canDeleteOrder,
    canFilterSales: !isSalesOnly,
    canFilterBranch: !isSalesOnly && canViewAllBranches,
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
  const busyReqIds = new Set();
  const convertingReqIds = new Set();
  let searchTimer = null;
  let destroyed = false;
  let openMenuEl = null;
  let openQuickCodeEl = null;
  let activeModalEl = null;
  const busyCommCodes = new Set();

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
  }

  const handleGlobalDocClick = (ev) => {
    if (openMenuEl && !openMenuEl.contains(ev.target)) {
      closeActionMenu();
    }
    if (openQuickCodeEl && !openQuickCodeEl.contains(ev.target)) {
      closeQuickCodePopover();
    }
  };
  const handleGlobalKeyDown = (ev) => {
    if (ev.key === 'Escape') {
      closeActionMenu();
      closeQuickCodePopover();
      closeInlineModal();
    }
  };
  doc.addEventListener('click', handleGlobalDocClick);
  doc.addEventListener('keydown', handleGlobalKeyDown);

  const scroller = resolveScrollContainer(hostEl);
  const handleScroll = () => {
    if (destroyed) return;
    state.scrollTop = readScrollPos(scroller);
    syncSharedState(ctx, state);
  };
  if (scroller && typeof scroller.addEventListener === 'function') {
    scroller.addEventListener('scroll', handleScroll, { passive: true });
  }

  const win = doc.defaultView || (typeof globalThis.window !== 'undefined' ? globalThis.window : null);
  const handleCommentsUpdatedEvent = (ev) => {
    if (destroyed) return;
    const d = ev?.detail || {};
    const code = String(d.orderCode || '').trim().toUpperCase();
    if (!code) return;
    const idx = allOrders.findIndex((o) => o.orderCode === code);
    if (idx >= 0 && typeof d.editRequestState === 'string') {
      allOrders[idx] = { ...allOrders[idx], editRequestState: d.editRequestState.toLowerCase() };
      renderResults();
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

  const cleanup = () => {
    destroyed = true;
    destroyFilterPickers();
    closeActionMenu();
    closeInlineModal();
    doc.removeEventListener('click', handleGlobalDocClick);
    doc.removeEventListener('keydown', handleGlobalKeyDown);
    if (win && typeof win.removeEventListener === 'function') {
      win.removeEventListener(OPS_UI_EVENTS.COMMENTS_UPDATED, handleCommentsUpdatedEvent);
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

  const openVatForOrder = (orderCode) => {
    closeActionMenu();
    state.scrollTop = readScrollPos(scroller);
    syncSharedState(ctx, state);
    if (typeof ctx.navigate === 'function') {
      ctx.navigate('invoices', { orderCode });
    } else if (typeof ctx.onToast === 'function') {
      ctx.onToast(`Yêu cầu xuất VAT cho đơn ${orderCode}`, 'info');
    }
  };

  const openFinanceDrawer = (order) => {
    closeActionMenu();
    state.scrollTop = readScrollPos(scroller);
    syncSharedState(ctx, state);
    if (typeof ctx.onOpenFinanceDrawer === 'function') {
      ctx.onOpenFinanceDrawer(order);
    } else if (typeof ctx.onToast === 'function') {
      ctx.onToast(`Thu chi đơn ${order.orderCode}`, 'info');
    }
  };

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
    `tt-ops-ls-wrap tt-ol-root tt-ol-role-${roleFlags.roleKind} has-desktop-table${roleFlags.hasFinanceRights ? ' has-finance-table' : ''}`
  );
  root.setAttribute('data-ops-view', 'orders');
  root.setAttribute('data-ops-role', roleFlags.roleKind);
  if (roleFlags.accountingSubrole) {
    root.setAttribute('data-accounting-subrole', roleFlags.accountingSubrole);
  }
  root.setAttribute('data-ops-contract', OPS_ORDER_LIST_CONTRACT_VER);
  hostEl.appendChild(root);

  // Header
  const head = el(doc, 'header', 'tt-ol-head');
  const headMain = el(doc, 'div', 'tt-ol-head-main');
  headMain.appendChild(el(doc, 'p', 'tt-ol-eyebrow', 'TIMES TRAVEL / KHU LÀM VIỆC'));

  const h1El = el(doc, 'h1', 'tt-ol-title', roleFlags.pageTitle);
  const subEl = el(doc, 'p', 'tt-ol-subtitle', roleFlags.pageSubtitle);
  headMain.appendChild(h1El);
  headMain.appendChild(subEl);
  head.appendChild(headMain);

  const headActions = el(doc, 'div', 'tt-ol-head-actions');
  const refreshBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm tt-ol-btn-reload');
  refreshBtn.type = 'button';
  refreshBtn.setAttribute('aria-label', 'Tải lại danh sách đơn');
  refreshBtn.appendChild(createSvgIcon(doc, 'refresh'));
  refreshBtn.appendChild(el(doc, 'span', 'tt-ol-btn-reload-lbl', 'Tải lại'));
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

  if (!roleFlags.isPersonaReadOnly && (typeof ctx.onOpenDetailedOrder === 'function' || typeof ctx.navigate === 'function')) {
    const addBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm tt-ol-btn-create');
    addBtn.type = 'button';
    addBtn.setAttribute('data-action', 'open-create-order');
    addBtn.appendChild(el(doc, 'span', 'tt-ol-btn-create-short', '+ Tạo đơn'));
    addBtn.appendChild(el(doc, 'span', 'tt-ol-btn-create-full', '+ Tạo đơn'));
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
  root.appendChild(head);

  // UNC Alerts slot
  const uncSlot = el(doc, 'div', 'tt-ol-unc-slot');
  root.appendChild(uncSlot);

  // Surface container
  const surface = el(doc, 'div', 'tt-ol-surface');
  root.appendChild(surface);

  // Tabs
  const tabsBar = el(doc, 'div', 'tt-ol-tabs');
  tabsBar.setAttribute('role', 'tablist');
  tabsBar.setAttribute('aria-label', 'Lọc theo loại đơn');
  const tabButtons = new Map();
  for (const tab of ORDER_TABS) {
    const btn = el(doc, 'button', `tt-ol-tab${state.orderType === tab.key ? ' is-active' : ''}`, tab.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', state.orderType === tab.key ? 'true' : 'false');
    btn.addEventListener('click', () => {
      if (state.orderType === tab.key) return;
      state.orderType = tab.key;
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
  surface.appendChild(tabsBar);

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
    const isCtvReqTab = state.orderType === 'CTV_REQUESTS' || state.orderType === 'PENDING_ATTACH';
    if (typeof searchInput !== 'undefined') {
      if (state.orderType === 'CTV_REQUESTS') {
        searchInput.placeholder = 'Tìm mã YC000001, TT-XXXXXX, mã cũ, tên CTV, khách sạn...';
        searchInput.setAttribute('aria-label', 'Tìm mã YC000001, TT-XXXXXX, mã cũ, tên CTV hoặc khách sạn');
      } else {
        searchInput.placeholder = 'Tìm mã đơn, CODE, tên khách hoặc SĐT';
        searchInput.setAttribute('aria-label', 'Tìm mã đơn, CODE, tên khách hoặc SĐT');
      }
    }
    if (typeof filterToggleBtn !== 'undefined') filterToggleBtn.hidden = isCtvReqTab;
    if (typeof activeChipsSlot !== 'undefined') activeChipsSlot.hidden = isCtvReqTab;
    if (typeof filterPanelSlot !== 'undefined') filterPanelSlot.hidden = isCtvReqTab;
    if (typeof exportBar !== 'undefined') exportBar.hidden = isCtvReqTab;
    if (typeof footMobile !== 'undefined') footMobile.hidden = isCtvReqTab;
    if (typeof footDesktop !== 'undefined') footDesktop.hidden = isCtvReqTab;
  }

  // Search + Filter button toolbar
  const toolbar = el(doc, 'div', 'tt-ol-toolbar');
  const searchWrap = el(doc, 'div', 'tt-ol-search-wrap');
  const searchIcon = el(doc, 'span', 'tt-ol-search-icon');
  searchIcon.appendChild(createSvgIcon(doc, 'search'));
  searchWrap.appendChild(searchIcon);

  const searchInput = doc.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'tt-ol-search-input';
  searchInput.setAttribute('data-ctv-unified-search', '1');
  searchInput.placeholder = 'Tìm mã đơn, CODE, tên khách hoặc SĐT';
  searchInput.setAttribute('aria-label', 'Tìm mã đơn, CODE, tên khách hoặc SĐT');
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

  const filterToggleBtn = el(doc, 'button', 'tt-ol-filter-btn');
  filterToggleBtn.type = 'button';
  filterToggleBtn.setAttribute('data-action', 'toggle-order-filter');
  filterToggleBtn.setAttribute('aria-expanded', state.filterOpen ? 'true' : 'false');
  toolbar.appendChild(filterToggleBtn);
  surface.appendChild(toolbar);

  // Active Filter Chips Strip (IMG_16: removable × chips + "Xóa lọc")
  const activeChipsSlot = el(doc, 'div', 'tt-ol-active-chips-slot');
  surface.appendChild(activeChipsSlot);

  // Filter Panel slot (IMG_16: 1-click full panel, no "Lọc thêm")
  const filterPanelSlot = el(doc, 'div', 'tt-ol-filter-slot');
  surface.appendChild(filterPanelSlot);

  // Issue #7: Monthly "Xuất đơn của tôi" bar (Month YYYY-MM GMT+7 + Excel .xlsx + Google Sheets / Pilot Sheet Mirror)
  const exportBar = el(doc, 'div', 'tt-ol-export-bar');
  exportBar.setAttribute('data-ops-monthly-export', 'true');
  const exportMonthWrap = el(doc, 'label', 'tt-ol-export-month-wrap');
  exportMonthWrap.appendChild(el(doc, 'span', 'tt-ol-export-lbl', 'Xuất đơn theo tháng'));
  const exportMonthInput = doc.createElement('input');
  exportMonthInput.type = 'month';
  exportMonthInput.className = 'tt-ol-input tt-ol-export-month';
  exportMonthInput.setAttribute('aria-label', 'Chọn tháng tạo đơn (GMT+7) để xuất');
  exportMonthInput.value = state.exportMonth || getCurrentVnYm();
  exportMonthInput.addEventListener('change', () => {
    state.exportMonth = exportMonthInput.value || getCurrentVnYm();
    syncSharedState(ctx, state);
  });
  exportMonthWrap.appendChild(exportMonthInput);

  const exportActions = el(doc, 'div', 'tt-ol-export-actions');
  const exportXlsxBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm');
  exportXlsxBtn.type = 'button';
  exportXlsxBtn.setAttribute('data-action', 'export-my-orders-xlsx');
  exportXlsxBtn.appendChild(createSvgIcon(doc, 'download'));
  exportXlsxBtn.appendChild(el(doc, 'span', '', 'Xuất Excel (.xlsx)'));

  const exportSheetBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm');
  exportSheetBtn.type = 'button';
  exportSheetBtn.setAttribute('data-action', 'export-my-orders-gsheet');
  exportSheetBtn.appendChild(createSvgIcon(doc, 'sheet'));
  exportSheetBtn.appendChild(el(doc, 'span', '', 'Lưu Google Trang tính'));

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
    if (!client || typeof client.exportMyOrdersMonthly !== 'function') {
      ctx.onToast?.('Chưa sẵn sàng tính năng xuất Excel.', 'warn');
      return;
    }
    const ym = exportMonthInput.value || state.exportMonth || getCurrentVnYm();
    state.exportMonth = ym;
    syncSharedState(ctx, state);
    exportXlsxBtn.disabled = true;
    const isSalesExport14 = roleFlags.isSalesOnly || !roleFlags.canSeeActualPaid;
    const requestedFormat = isSalesExport14 ? 'sales_14' : 'kieu_giang_23';
    try {
      const res = await client.exportMyOrdersMonthly({ mode: 'xlsx_data', format: requestedFormat, ym });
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
        exportRows = rawRows;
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
      const res = await client.exportMyOrdersMonthly({ mode: 'gsheet', format: requestedFormat, ym });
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

  exportActions.append(exportXlsxBtn, exportSheetBtn);
  exportBar.append(exportMonthWrap, exportActions, exportStatusSlot);
  surface.appendChild(exportBar);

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
    state.paymentChannel = '';
    state.salesEmail = '';
    state.branch = '';
    state.needFixOnly = false;
    if (closePanel) state.filterOpen = false;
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
    filterToggleBtn.classList.toggle('has-active', activeCount > 0 || state.filterOpen);
    filterToggleBtn.classList.toggle('has-count', activeCount > 0);
    filterToggleBtn.setAttribute('aria-expanded', state.filterOpen ? 'true' : 'false');
    filterToggleBtn.appendChild(createSvgIcon(doc, 'filter'));
    const labelText = activeCount > 0 ? `Bộ lọc \u00b7 ${activeCount}` : 'Bộ lọc';
    filterToggleBtn.appendChild(el(doc, 'span', 'tt-ol-filter-btn-lbl', labelText));
  }

  function formatDateChipRange(prefix, fromIso, toIso) {
    const f = formatViDateFull(fromIso);
    const t = formatViDateFull(toIso);
    if (f && t) return `${prefix}: ${f} \u2192 ${t}`;
    if (f) return `${prefix}: từ ${f}`;
    if (t) return `${prefix}: đến ${t}`;
    return '';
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
        label: formatDateChipRange('Lưu trú', ciFrom, ciTo),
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
        label: formatDateChipRange('Trả phòng', state.checkOutFrom, state.checkOutTo),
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
        label: `Trạng thái: ${opt ? opt.label : state.status}`,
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
    if (roleFlags.canFilterSales && state.salesEmail) {
      const matchedOrder = allOrders.find((o) => o.salesEmail === state.salesEmail);
      const salesDisp = matchedOrder ? (resolveStaffDisplayName(matchedOrder) || state.salesEmail) : state.salesEmail;
      chips.push({
        key: 'sales',
        label: `Sales: ${salesDisp}`,
        clear: () => {
          state.salesEmail = '';
        }
      });
    }
    if (Array.isArray(state.accountGroups) && state.accountGroups.length > 0) {
      const accNames = state.accountGroups
        .map((v) => ACCOUNT_GROUP_OPTIONS.find((x) => x.value === v)?.label || v)
        .filter(Boolean);
      chips.push({
        key: 'accounts',
        label: `Tài khoản: ${accNames.join(', ')}`,
        clear: () => {
          state.accountGroups = [];
        }
      });
    }
    if (state.paymentChannel) {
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
    filterPanelSlot.innerHTML = '';
    if (!state.filterOpen) return;

    const panel = el(doc, 'div', 'tt-ol-filter-panel');
    panel.setAttribute('data-filter-panel', '1');

    // Panel header matching IMG_16 ("Bộ lọc" + close ×)
    const panelHead = el(doc, 'div', 'tt-ol-filter-panel-head');
    panelHead.appendChild(el(doc, 'h2', 'tt-ol-filter-panel-title', 'Bộ lọc'));
    const closePanelBtn = el(doc, 'button', 'tt-ol-filter-close-btn', '\u00d7');
    closePanelBtn.type = 'button';
    closePanelBtn.setAttribute('aria-label', 'Đóng bộ lọc');
    closePanelBtn.addEventListener('click', () => {
      state.filterOpen = false;
      syncSharedState(ctx, state);
      renderFilterButtonLabel();
      renderFilterPanel();
    });
    panelHead.appendChild(closePanelBtn);
    panel.appendChild(panelHead);

    // 2-col Desktop, 1-col Mobile — shows ALL applicable fields in 1 click (NO "Lọc thêm")
    const grid = el(doc, 'div', 'tt-ol-filter-grid');

    // 1. Ngày đặt booking — single-box DateRangePicker (allowSameDay: true)
    const fBooked = el(doc, 'div', 'tt-ol-field tt-ol-date-group');
    fBooked.appendChild(el(doc, 'span', 'tt-ol-label', 'Ngày đặt booking'));
    const bookedDrpHost = el(doc, 'div', 'tt-ol-drp-host');
    bookedDrpHost.setAttribute('data-filter-drp', 'bookingDate');
    const bookedPicker = mountDateRangePicker(bookedDrpHost, {
      doc,
      allowSameDay: true,
      placeholder: 'Chọn khoảng ngày đặt',
      fromDate: state.bookedFrom || '',
      toDate: state.bookedTo || '',
      fromInputAttrs: {
        'data-filter': 'bookedFrom',
        'aria-label': 'Ngày đặt booking từ ngày'
      },
      toInputAttrs: {
        'data-filter': 'bookedTo',
        'aria-label': 'Ngày đặt booking đến ngày'
      }
    });
    activeFilterPickers.push(bookedPicker);
    fBooked.appendChild(bookedDrpHost);
    grid.appendChild(fBooked);

    // 2. Ngày lưu trú (check-in) — single-box DateRangePicker (allowSameDay: true)
    const fStay = el(doc, 'div', 'tt-ol-field tt-ol-date-group');
    fStay.appendChild(el(doc, 'span', 'tt-ol-label', 'Ngày lưu trú (check-in)'));
    const stayDrpHost = el(doc, 'div', 'tt-ol-drp-host');
    stayDrpHost.setAttribute('data-filter-drp', 'checkInDate');
    const stayPicker = mountDateRangePicker(stayDrpHost, {
      doc,
      allowSameDay: true,
      placeholder: 'Chọn khoảng ngày lưu trú',
      fromDate: state.checkInFrom || state.dateFrom || '',
      toDate: state.checkInTo || state.dateTo || '',
      fromInputAttrs: {
        'data-filter': 'checkInFrom',
        'aria-label': 'Ngày lưu trú check-in từ ngày'
      },
      toInputAttrs: {
        'data-filter': 'checkInTo',
        'aria-label': 'Ngày lưu trú check-in đến ngày'
      }
    });
    activeFilterPickers.push(stayPicker);
    fStay.appendChild(stayDrpHost);
    grid.appendChild(fStay);

    // 2b. Ngày trả phòng (check-out) — single-box DateRangePicker (allowSameDay: true), ngay dưới check-in
    const fCheckOut = el(doc, 'div', 'tt-ol-field tt-ol-date-group');
    fCheckOut.appendChild(el(doc, 'span', 'tt-ol-label', 'Ngày trả phòng (check-out)'));
    const checkOutDrpHost = el(doc, 'div', 'tt-ol-drp-host');
    checkOutDrpHost.setAttribute('data-filter-drp', 'checkOutDate');
    const checkOutPicker = mountDateRangePicker(checkOutDrpHost, {
      doc,
      allowSameDay: true,
      placeholder: 'Chọn khoảng ngày trả phòng',
      fromDate: state.checkOutFrom || '',
      toDate: state.checkOutTo || '',
      fromInputAttrs: {
        'data-filter': 'checkOutFrom',
        'aria-label': 'Ngày trả phòng check-out từ ngày'
      },
      toInputAttrs: {
        'data-filter': 'checkOutTo',
        'aria-label': 'Ngày trả phòng check-out đến ngày'
      }
    });
    activeFilterPickers.push(checkOutPicker);
    fCheckOut.appendChild(checkOutDrpHost);
    grid.appendChild(fCheckOut);

    // 3. Trạng thái
    const fStatus = el(doc, 'label', 'tt-ol-field');
    fStatus.appendChild(el(doc, 'span', 'tt-ol-label', 'Trạng thái'));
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
    grid.appendChild(fStatus);

    // 4. Chi nhánh (hidden for Sales / single-branch)
    let branchSel = null;
    if (roleFlags.canFilterBranch) {
      const fBr = el(doc, 'label', 'tt-ol-field');
      fBr.appendChild(el(doc, 'span', 'tt-ol-label', 'Chi nhánh'));
      branchSel = doc.createElement('select');
      branchSel.className = 'tt-ol-select';
      branchSel.setAttribute('data-filter', 'branch');
      const allOpt = doc.createElement('option');
      allOpt.value = '';
      allOpt.textContent = 'Tất cả chi nhánh';
      branchSel.appendChild(allOpt);

      const branchSet = new Set(DEFAULT_BRANCHES);
      for (const ord of allOrders) {
        if (ord.branch) branchSet.add(ord.branch.replace(/^VP\s+/i, '').trim());
      }
      if (state.branch) branchSet.add(state.branch.replace(/^VP\s+/i, '').trim());
      for (const br of branchSet) {
        if (!br) continue;
        const o = doc.createElement('option');
        o.value = br;
        o.textContent = formatOfficeDisplay(br, br);
        if (normalizeFold(state.branch).replace(/^vp\s+/, '') === normalizeFold(br)) {
          o.selected = true;
        }
        branchSel.appendChild(o);
      }
      fBr.appendChild(branchSel);
      grid.appendChild(fBr);
    }

    // 5. Nhân viên Sales (hidden for Sales)
    let salesSel = null;
    if (roleFlags.canFilterSales) {
      const fSales = el(doc, 'label', `tt-ol-field${roleFlags.canFilterBranch ? ' is-full' : ''}`);
      fSales.appendChild(el(doc, 'span', 'tt-ol-label', 'Nhân viên Sales'));
      salesSel = doc.createElement('select');
      salesSel.className = 'tt-ol-select';
      salesSel.setAttribute('data-filter', 'salesEmail');
      const allOpt = doc.createElement('option');
      allOpt.value = '';
      allOpt.textContent = 'Tất cả Sales';
      salesSel.appendChild(allOpt);

      const salesMap = new Map();
      for (const ord of allOrders) {
        if (ord.salesEmail) {
          salesMap.set(ord.salesEmail, resolveStaffDisplayName(ord) || ord.salesEmail);
        }
      }
      if (state.salesEmail && !salesMap.has(state.salesEmail)) {
        salesMap.set(state.salesEmail, state.salesEmail);
      }
      for (const [email, name] of salesMap.entries()) {
        const o = doc.createElement('option');
        o.value = email;
        o.textContent = name === email ? email : `${name} (${email})`;
        if (state.salesEmail === email) o.selected = true;
        salesSel.appendChild(o);
      }
      fSales.appendChild(salesSel);
      grid.appendChild(fSales);
    }

    // 5b. Hình thức thu (QR Tingee / Chuyển khoản thường / Hỗn hợp)
    const fPayChannel = el(doc, 'div', 'tt-ol-field');
    fPayChannel.appendChild(el(doc, 'label', 'tt-ol-label', 'Hình thức thu (QR Tingee / CK thường)'));
    const payChannelSel = doc.createElement('select');
    payChannelSel.className = 'tt-ol-select';
    payChannelSel.setAttribute('data-filter', 'paymentChannel');
    [
      { value: '', label: 'Tất cả hình thức thu' },
      { value: 'has_qr', label: 'Có giao dịch QR Tingee' },
      { value: 'qr_tingee', label: 'Chỉ QR Tingee' },
      { value: 'mixed_qr_and_transfer', label: 'Hỗn hợp (QR + CK thường)' },
      { value: 'bank_transfer', label: 'Chỉ Chuyển khoản thường' }
    ].forEach((opt) => {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if ((state.paymentChannel || '') === opt.value) o.selected = true;
      payChannelSel.appendChild(o);
    });
    fPayChannel.appendChild(payChannelSel);
    grid.appendChild(fPayChannel);

    panel.appendChild(grid);

    // 6. Tài khoản (giao dịch đã xác nhận): Công ty / Cá nhân / Tiền mặt
    const accSection = el(doc, 'div', 'tt-ol-account-filter');
    const accHead = el(doc, 'div', 'tt-ol-account-head');
    accHead.appendChild(el(doc, 'span', 'tt-ol-label', 'Tài khoản (giao dịch đã xác nhận)'));
    accHead.appendChild(el(
      doc,
      'span',
      'tt-ol-account-hint',
      roleFlags.canSeeActualPaid
        ? 'Chọn 1 hoặc nhiều nhóm tài khoản'
        : 'Chỉ lọc theo Thực thu đã xác nhận'
    ));
    accSection.appendChild(accHead);

    const draftAccSet = new Set(Array.isArray(state.accountGroups) ? state.accountGroups : []);
    const accChips = el(doc, 'div', 'tt-ol-account-chips');
    for (const opt of ACCOUNT_GROUP_OPTIONS) {
      const chip = el(doc, 'label', `tt-ol-account-chip${draftAccSet.has(opt.value) ? ' is-selected' : ''}`);
      const cb = doc.createElement('input');
      cb.type = 'checkbox';
      cb.value = opt.value;
      cb.checked = draftAccSet.has(opt.value);
      cb.setAttribute('data-filter-account', opt.value);
      cb.addEventListener('change', () => {
        if (cb.checked) draftAccSet.add(opt.value);
        else draftAccSet.delete(opt.value);
        chip.classList.toggle('is-selected', cb.checked);
      });
      chip.append(cb, el(doc, 'span', '', opt.label));
      accChips.appendChild(chip);
    }
    accSection.appendChild(accChips);
    panel.appendChild(accSection);

    const actions = el(doc, 'div', 'tt-ol-filter-actions');
    const resetBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Xóa lọc');
    resetBtn.type = 'button';
    resetBtn.addEventListener('click', () => clearAllAdvancedFilters({ closePanel: false }));

    const applyBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Áp dụng');
    applyBtn.type = 'button';
    applyBtn.addEventListener('click', () => {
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
      state.accountGroups = Array.from(draftAccSet);
      state.paymentChannel = payChannelSel.value || '';
      if (salesSel) state.salesEmail = salesSel.value;
      if (branchSel) state.branch = branchSel.value;
      state.filterOpen = false;
      state.scrollTop = 0;
      pageSizeState.resetVisibleLimit();
      syncSharedState(ctx, state);
      renderFilterButtonLabel();
      renderActiveFilterChips();
      renderFilterPanel();
      loadData({ keepScroll: false });
    });

    actions.appendChild(resetBtn);
    actions.appendChild(applyBtn);
    panel.appendChild(actions);
    filterPanelSlot.appendChild(panel);
  }

  // Meta hint, scope & OpsPaginationBar row (Issue #8)
  const metaRow = el(doc, 'div', 'tt-ol-meta-row');
  surface.appendChild(metaRow);

  // v6.9.2: QR Tingee Order Stats Panel (Sales / Văn phòng / Tháng)
  const qrStatsSlot = el(doc, 'div', 'tt-ol-qr-stats-slot');
  qrStatsSlot.setAttribute('data-qr-order-stats-panel', '1');
  surface.appendChild(qrStatsSlot);
  let qrStatsGroupBy = 'sales';
  let qrStatsExpanded = false;

  function renderQrStatsPanel(ordersList) {
    qrStatsSlot.innerHTML = '';
    const stats = computeQrOrderStats(ordersList);
    const bar = el(doc, 'div', 'tt-ol-qr-stats-bar');
    bar.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;margin:0 0 10px;border-radius:10px;background:#ecfdf5;border:1px solid #a7f3d0;font-size:12.5px;color:#065f46;';

    const left = el(doc, 'div', '');
    left.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;';
    const badge = el(doc, 'span', '', 'QR Tingee');
    badge.style.cssText = 'display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;background:#065f46;color:#fff;font-weight:700;font-size:11px;';
    const summaryTxt = el(
      doc,
      'span',
      '',
      `${stats.qrOrdersCount} đơn QR (${stats.qrAmountTotal.toLocaleString('vi-VN')}đ) · +${stats.qrPointsTotal} điểm QR${stats.mixedOrdersCount > 0 ? ` · ${stats.mixedOrdersCount} đơn hỗn hợp QR+CK` : ''}`
    );
    summaryTxt.style.fontWeight = '600';
    left.append(badge, summaryTxt);

    const right = el(doc, 'div', '');
    right.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;';
    const quickFilterBtn = el(
      doc,
      'button',
      'tt-ol-btn tt-ol-btn-sm',
      state.paymentChannel === 'has_qr' ? 'Đang lọc đơn QR (Bỏ lọc)' : 'Lọc chỉ đơn QR'
    );
    quickFilterBtn.type = 'button';
    quickFilterBtn.setAttribute('data-action', 'toggle-qr-only-filter');
    quickFilterBtn.addEventListener('click', () => {
      state.paymentChannel = state.paymentChannel === 'has_qr' ? '' : 'has_qr';
      state.scrollTop = 0;
      pageSizeState.resetVisibleLimit();
      syncSharedState(ctx, state);
      renderFilterButtonLabel();
      renderActiveFilterChips();
      if (state.filterOpen) renderFilterPanel();
      renderResults();
    });

    const toggleStatsBtn = el(
      doc,
      'button',
      'tt-ol-btn tt-ol-btn-sm',
      qrStatsExpanded ? 'Thu gọn thống kê QR' : 'Thống kê QR theo Sales / VP / Tháng'
    );
    toggleStatsBtn.type = 'button';
    toggleStatsBtn.setAttribute('data-action', 'toggle-qr-stats-breakdown');
    toggleStatsBtn.addEventListener('click', () => {
      qrStatsExpanded = !qrStatsExpanded;
      renderQrStatsPanel(ordersList);
    });
    right.append(quickFilterBtn, toggleStatsBtn);
    bar.append(left, right);
    qrStatsSlot.appendChild(bar);

    if (!qrStatsExpanded) return;

    const detailBox = el(doc, 'div', 'tt-ol-qr-stats-detail');
    detailBox.style.cssText = 'padding:10px 12px;margin:-4px 0 12px;border-radius:10px;background:#fff;border:1px solid #a7f3d0;';

    const tabRow = el(doc, 'div', '');
    tabRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;';
    [
      { key: 'sales', label: `Theo Sales (${stats.bySales.length})` },
      { key: 'branch', label: `Theo Văn phòng (${stats.byBranch.length})` },
      { key: 'month', label: `Theo Tháng (${stats.byMonth.length})` }
    ].forEach((t) => {
      const tb = el(doc, 'button', `tt-ol-btn tt-ol-btn-sm${qrStatsGroupBy === t.key ? ' tt-ol-btn-primary' : ''}`, t.label);
      tb.type = 'button';
      tb.addEventListener('click', () => {
        qrStatsGroupBy = t.key;
        renderQrStatsPanel(ordersList);
      });
      tabRow.appendChild(tb);
    });
    detailBox.appendChild(tabRow);

    const rowsData = qrStatsGroupBy === 'branch'
      ? stats.byBranch
      : (qrStatsGroupBy === 'month' ? stats.byMonth : stats.bySales);
    if (!rowsData.length) {
      detailBox.appendChild(el(doc, 'div', 'ops-help', 'Chưa có đơn phát sinh thanh toán QR Tingee trong tập đơn đang xem.'));
    } else {
      const tbl = doc.createElement('table');
      tbl.className = 'ops-table';
      tbl.style.cssText = 'width:100%;font-size:12.5px;border-collapse:collapse;';
      const thLabel = qrStatsGroupBy === 'branch' ? 'Văn phòng' : (qrStatsGroupBy === 'month' ? 'Tháng' : 'Sales phụ trách');
      tbl.innerHTML = `<thead><tr><th style="text-align:left;padding:6px 8px;border-bottom:1px solid #e2e8f0;">${thLabel}</th><th style="text-align:right;padding:6px 8px;border-bottom:1px solid #e2e8f0;">Số đơn QR</th><th style="text-align:right;padding:6px 8px;border-bottom:1px solid #e2e8f0;">Tiền thực nhận QR</th><th style="text-align:right;padding:6px 8px;border-bottom:1px solid #e2e8f0;">Điểm QR (+1/đơn)</th></tr></thead>`;
      const tbody = doc.createElement('tbody');
      for (const r of rowsData) {
        const tr = doc.createElement('tr');
        [r.label, String(r.count), `${r.amountVnd.toLocaleString('vi-VN')}đ`, `+${r.points} điểm`].forEach((val, idx) => {
          const td = doc.createElement('td');
          td.textContent = val;
          td.style.cssText = `padding:6px 8px;border-bottom:1px solid #f1f5f9;text-align:${idx === 0 ? 'left' : 'right'};${idx === 3 ? 'font-weight:700;color:#065f46;' : ''}`;
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      detailBox.appendChild(tbl);
    }
    qrStatsSlot.appendChild(detailBox);
  }

  // Content container (Mobile 3-role Cards + Desktop 3-role 1-row Table + Load More)
  const resultsSlot = el(doc, 'div', 'tt-ol-results-slot');
  surface.appendChild(resultsSlot);

  // Footer instructions matching IMG_13 & IMG_15
  const footMobile = el(doc, 'p', 'tt-ol-foot-note tt-ol-foot-note-mobile', 'Bấm mã đơn để mở Chi tiết đơn. Số phòng chỉ xem trong Chi tiết đơn.');
  surface.appendChild(footMobile);
  const footDesktop = el(
    doc,
    'p',
    'tt-ol-foot-note tt-ol-foot-note-desktop',
    'Đơn vị: đồng. Bấm mã đơn để mở chi tiết. Dấu \u22ef giữ các tác vụ theo quyền.'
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
    const badge = el(doc, 'span', info.className, info.label);
    badge.setAttribute('data-vat-badge', info.variant);
    badge.title = info.title;
    badge.style.display = 'inline-flex';
    badge.style.alignItems = 'center';
    badge.style.justifyContent = 'center';
    badge.style.padding = '1px 6px';
    badge.style.borderRadius = '4px';
    badge.style.fontSize = '11px';
    badge.style.fontWeight = '700';
    badge.style.lineHeight = '1.3';
    badge.style.letterSpacing = '0.02em';
    if (info.variant === 'issued') {
      badge.style.background = '#DC2626';
      badge.style.color = '#FFFFFF';
      badge.style.border = '1px solid #B91C1C';
    } else {
      badge.style.background = '#FFFFFF';
      badge.style.color = '#B91C1C';
      badge.style.border = '1.5px solid #DC2626';
    }
    return badge;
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

  function buildCommissionActionButtons(order) {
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
    rejectBtn.appendChild(el(doc, 'span', '', 'K.duyệt'));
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
      inp.className = 'tt-ol-input';
      inp.setAttribute('data-field', 'quick-code-input');
      inp.placeholder = 'Nhập CODE NCC (nhiều CODE cách dấu phẩy)';
      inp.value = target.supplierCodeRef || '';
      inp.style.width = '100%';
      inp.style.marginBottom = '6px';
      pop.appendChild(inp);

      const btnRow = el(doc, 'div', '');
      btnRow.style.display = 'flex';
      btnRow.style.gap = '6px';

      const saveBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm');
      saveBtn.type = 'button';
      saveBtn.setAttribute('data-action', 'quick-code-save');
      saveBtn.appendChild(createSvgIcon(doc, 'check'));
      saveBtn.appendChild(el(doc, 'span', '', 'Lưu'));
      saveBtn.addEventListener('click', async () => {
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
        saveBtn.disabled = true;
        try {
          const res = await callQuickSaveCodeFromList({
            orderCode: order.orderCode,
            itemId: target.itemId,
            supplierCodes: codes,
            supplierCodeRef: formatSupplierCodesDisplay(codes),
            source: 'manual'
          });
          applyQuickCodeResultToLocalOrder(order, res, target.itemId, codes, { source: 'manual' });
          closeQuickCodePopover();
          ctx.onToast?.(codes.length ? `Đã lưu CODE: ${codes.join(', ')}.` : 'Đã xóa CODE dịch vụ.', 'success');
          renderResults();
        } catch (err) {
          ctx.onToast?.(err?.message || 'Không thể lưu CODE.', 'error');
          saveBtn.disabled = false;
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

  function buildQuickCodeControl(order) {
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

    const codeInfo = resolveSupplierCodeDisplay(order);
    const btn = el(doc, 'button', `tt-ol-code-pill is-${codeInfo.state}`);
    btn.type = 'button';
    btn.setAttribute('data-action', 'quick-code-open');
    btn.setAttribute('data-order-code', order.orderCode);
    btn.disabled = !canEdit;
    btn.style.cursor = canEdit ? 'pointer' : 'default';
    btn.textContent = codeInfo.text;
    if (entries[0]?.aiSuggestion?.code && !entries[0]?.supplierCodeRef) {
      const aiTag = el(doc, 'span', '', ` · AI gợi ý`);
      aiTag.style.fontWeight = '700';
      btn.appendChild(aiTag);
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

  function openMorePopover(order, anchorBtn) {
    const alreadySame = openMenuEl && openMenuEl.getAttribute('data-menu-order') === order.orderCode;
    closeActionMenu();
    if (alreadySame) return;

    const menu = el(doc, 'div', 'tt-ol-action-menu');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-menu-order', order.orderCode);
    const cancelDisplay = resolveOrderCancelDisplayState(order);

    // IMPORTANT: Never repeat "Mở chi tiết đơn" inside '...' menu (clicking orderCode already opens Detail)
    if (order.status !== 'cancelled' && !order.isDeleted) {
      const vatLabel = order.invoiceStatus === 'issued' ? 'Xem hóa đơn VAT' : 'Yêu cầu xuất VAT';
      const vatBtn = el(doc, 'button', 'tt-ol-action-item', vatLabel);
      vatBtn.type = 'button';
      vatBtn.setAttribute('role', 'menuitem');
      vatBtn.setAttribute('data-menu-action', 'request-vat');
      vatBtn.addEventListener('click', () => openVatForOrder(order.orderCode));
      menu.appendChild(vatBtn);
    }

    if (roleFlags.canShowActionMenu) {
      const finBtn = el(doc, 'button', 'tt-ol-action-item', 'Thu chi & Phiếu');
      finBtn.type = 'button';
      finBtn.setAttribute('role', 'menuitem');
      finBtn.setAttribute('data-menu-action', 'finance-drawer');
      finBtn.addEventListener('click', () => openFinanceDrawer(order));
      menu.appendChild(finBtn);
    }

    // T21-M11: Cancel request / Withdraw cancel inside '...' (Sales NEVER sees direct "Hủy đơn" or "Xóa")
    if (order.status !== 'cancelled' && !order.isDeleted && !roleFlags.isPersonaReadOnly) {
      if (cancelDisplay.isPendingCancel) {
        const wdrBtn = el(doc, 'button', 'tt-ol-action-item', 'Rút yêu cầu hủy');
        wdrBtn.type = 'button';
        wdrBtn.setAttribute('role', 'menuitem');
        wdrBtn.setAttribute('data-menu-action', 'withdraw-cancel');
        wdrBtn.addEventListener('click', () => handleListWithdrawCancel(order));
        menu.appendChild(wdrBtn);
      } else {
        const reqCancelBtn = el(doc, 'button', 'tt-ol-action-item is-danger', 'Yêu cầu hủy');
        reqCancelBtn.type = 'button';
        reqCancelBtn.setAttribute('role', 'menuitem');
        reqCancelBtn.setAttribute('data-menu-action', 'request-cancel');
        reqCancelBtn.addEventListener('click', () => openListRequestCancelModal(order));
        menu.appendChild(reqCancelBtn);
      }
    }

    // #7.1: Soft-delete is NEVER shown inside the regular row action menu (Admin-only cleanup zone only).

    const wrap = anchorBtn.parentElement;
    if (wrap) {
      wrap.appendChild(menu);
      openMenuEl = menu;
    }
  }

  function buildMoreButton(order) {
    const wrap = el(doc, 'div', 'tt-ol-more-wrap');
    const btn = el(doc, 'button', 'tt-ol-more-btn');
    btn.type = 'button';
    btn.setAttribute('aria-label', `Thao tác đơn ${order.orderCode}`);
    btn.setAttribute('title', 'VAT, Thu chi và thao tác theo quyền');
    btn.appendChild(createSvgIcon(doc, 'more'));
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openMorePopover(order, btn);
    });
    wrap.appendChild(btn);
    return wrap;
  }

  function buildStatusBadge(status) {
    const meta = STATUS_META[status] || STATUS_META.draft_unsent;
    const label = status === 'cancelled'
      ? 'Đã hủy'
      : (status === 'partially_cancelled' ? 'Hủy một phần' : meta.label);
    const badge = el(doc, 'span', `tt-ol-badge ${meta.cls}`, label);
    if (status === 'cancelled') {
      badge.setAttribute('data-cancel-badge', 'cancelled');
      badge.style.background = '#FEF2F2';
      badge.style.color = '#9F1239';
      badge.style.border = '1px solid #FCA5A5';
      badge.style.fontWeight = '700';
    } else if (status === 'partially_cancelled') {
      badge.setAttribute('data-cancel-badge', 'partially_cancelled');
      badge.style.background = '#FFFBEB';
      badge.style.color = '#92400E';
      badge.style.border = '1px solid #F59E0B';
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
    badge.style.color = '#92400E';
    badge.style.border = '1px solid #F59E0B';
    badge.style.fontWeight = '700';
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
    wrap.style.display = 'inline-flex';
    wrap.style.alignItems = 'center';
    wrap.style.color = '#9F1239';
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
    const commentCount = Math.max(0, Number(order?.commentCount) || 0);
    const openReqCount = Math.max(0, Number(order?.openEditRequestCount) || 0);

    if (desktop) {
      const count = Math.max(commentCount, openReqCount, editSt === 'open' ? 1 : 0);
      const btn = el(doc, 'button', 'tt-ol-comment-link');
      btn.type = 'button';
      btn.setAttribute('data-action', 'open-order-comments');
      btn.appendChild(el(doc, 'span', '', 'Bình luận'));
      if (count > 0) {
        btn.appendChild(el(doc, 'span', 'tt-ol-comment-count', String(count)));
      }
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openOrderDetail(order.orderCode, { openComments: true });
      });
      return btn;
    }

    // Mobile pills strictly matching IMG_13:
    // - Accountant: "Bình luận" / "Bình luận · N"
    // - Manager & Sales: "Cần sửa · N" when open edit request exists, "Chờ kiểm lại" when recheck
    if (roleFlags.roleKind === 'accountant') {
      const count = Math.max(commentCount, openReqCount, editSt === 'open' ? 1 : 0);
      const label = count > 0 ? `Bình luận \u00b7 ${count}` : 'Bình luận';
      const btn = el(doc, 'button', 'tt-ol-pill-comment is-rose', label);
      btn.type = 'button';
      btn.setAttribute('data-action', 'open-order-comments');
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openOrderDetail(order.orderCode, { openComments: true });
      });
      return btn;
    }

    if (editSt === 'open' || openReqCount > 0) {
      const count = openReqCount > 0 ? openReqCount : 1;
      const btn = el(doc, 'button', 'tt-ol-pill-comment is-rose', `Cần sửa \u00b7 ${count}`);
      btn.type = 'button';
      btn.setAttribute('data-edit-req', 'open');
      btn.setAttribute('data-action', 'open-order-comments');
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openOrderDetail(order.orderCode, { openComments: true });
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
        openOrderDetail(order.orderCode, { openComments: true });
      });
      return btn;
    }

    if (commentCount > 0) {
      const btn = el(doc, 'button', 'tt-ol-pill-comment is-muted', `Bình luận \u00b7 ${commentCount}`);
      btn.type = 'button';
      btn.setAttribute('data-action', 'open-order-comments');
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openOrderDetail(order.orderCode, { openComments: true });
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

  function buildMobileCard(order) {
    const meta = STATUS_META[order.status] || STATUS_META.draft_unsent;
    const cancelDisplay = resolveOrderCancelDisplayState(order);
    const isCancelBorder = isOrderCancelledOrPartial(order);
    const extraCancelCls = cancelDisplay.rowClass ? ` ${cancelDisplay.rowClass}` : '';
    const card = el(doc, 'article', `tt-ol-card ${meta.cls}${isCancelBorder ? ' tt-ops-card-cancelled' : ''}${extraCancelCls}`);
    card.setAttribute('data-order-code', order.orderCode);
    if (cancelDisplay.isApprovedCancelled) {
      card.style.background = '#FEF2F2';
      card.style.borderLeft = '3px solid #FCA5A5';
    } else if (cancelDisplay.isPendingCancel) {
      card.style.background = '#FFFBEB';
      card.style.borderLeft = '3px solid #F59E0B';
    } else if (cancelDisplay.isPartialCancelled) {
      card.style.borderLeft = '3px solid #F59E0B';
    }

    // Row 1: Order Code + optional Quỹ ôm / Locked Icon (no badge when unlocked) + ... button
    const top = el(doc, 'div', 'tt-ol-card-top');
    const topLeft = el(doc, 'div', 'tt-ol-card-top-left');
    topLeft.appendChild(buildOrderCodeButton(order));
    if (order.allotmentTag) {
      topLeft.appendChild(el(doc, 'span', 'tt-ol-tag-allotment', 'Quỹ ôm'));
    }
    const lockInd = buildLockIconIndicator(order);
    if (lockInd) {
      topLeft.appendChild(lockInd);
    }
    top.appendChild(topLeft);
    top.appendChild(buildMoreButton(order));
    card.appendChild(top);

    // Row 2: Order / primary service title
    const titleText = order.orderName || order.primaryServiceName || 'Dịch vụ chưa cập nhật';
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

    if (roleFlags.roleKind === 'accountant') {
      colLeft.appendChild(buildMobileFinRow('Đã thu', formatVnd(order.actualReceived)));
      if (roleFlags.canSeeActualPaid) {
        colLeft.appendChild(buildMobileFinRow('Đã chi', formatVnd(order.actualPaid || 0)));
      }
      colLeft.appendChild(buildMobileFinRow(
        'Còn phải thu',
        remDisplayText,
        isPendingPrice ? 'is-muted' : (order.remainingReceivable > 0 ? 'is-emphasis-navy' : 'is-bold')
      ));
      colRight.appendChild(buildMobileFinRow('Phải thu', recDisplayText, isPendingPrice ? 'is-muted' : ''));
      if (roleFlags.showTotalPayableCol) {
        colRight.appendChild(buildMobileFinRow('Tổng chi', formatVnd(order.totalPayable)));
      }
      if (roleFlags.showProfitCol) {
        colRight.appendChild(buildMobileFinRow('Lợi nhuận', profitText, (profitInfo.isMissing || profitInfo.isPendingPrice) ? 'is-muted' : ''));
      }
    } else if (roleFlags.roleKind === 'manager') {
      colLeft.appendChild(buildMobileFinRow('Đã thu', formatVnd(order.actualReceived)));
      colLeft.appendChild(buildMobileFinRow('Tổng chi', formatVnd(order.totalPayable)));
      colLeft.appendChild(buildMobileFinRow('Còn phải thu', remDisplayText, isPendingPrice ? 'is-muted' : ''));
      colRight.appendChild(buildMobileFinRow('Phải thu', recDisplayText, isPendingPrice ? 'is-muted' : ''));
      colRight.appendChild(buildMobileFinRow(
        'Lợi nhuận',
        profitText,
        (profitInfo.isMissing || profitInfo.isPendingPrice) ? 'is-muted' : 'is-emphasis-brand'
      ));
    } else {
      // Sales: strictly NO "Đã chi" / "Thực chi"
      colLeft.appendChild(buildMobileFinRow('Đã thu', formatVnd(order.actualReceived)));
      colLeft.appendChild(buildMobileFinRow('Tổng chi', formatVnd(order.totalPayable)));
      colLeft.appendChild(buildMobileFinRow(
        'Còn phải thu',
        remDisplayText,
        isPendingPrice ? 'is-muted' : (order.remainingReceivable > 0 ? 'is-emphasis-navy' : 'is-bold')
      ));
      colRight.appendChild(buildMobileFinRow('Phải thu', recDisplayText, isPendingPrice ? 'is-muted' : ''));
      colRight.appendChild(buildMobileFinRow('Lợi nhuận', profitText, (profitInfo.isMissing || profitInfo.isPendingPrice) ? 'is-muted' : ''));
    }

    finGrid.append(colLeft, colRight);
    card.appendChild(finGrid);

    // Row 7: Badges row (Send Status + Cancel Pending + Approval Status + Bình luận/Cần sửa) + Accountant Duyệt/K.duyệt
    const footArea = el(doc, 'div', 'tt-ol-card-foot-area');
    const badgesRow = el(doc, 'div', 'tt-ol-card-badges');
    badgesRow.appendChild(buildStatusBadge(order.status));
    const qrBadgeMob = buildQrBadge(order);
    if (qrBadgeMob) badgesRow.appendChild(qrBadgeMob);
    const vatBadgeMob = buildVatBadge(order);
    if (vatBadgeMob) badgesRow.appendChild(vatBadgeMob);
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
    const showOfficeSalesCol = !roleFlags.isSalesOnly;
    const showTotalPayableCol = roleFlags.showTotalPayableCol !== false;
    const showActualPaidCol = !roleFlags.isSalesOnly && roleFlags.canSeeActualPaid;
    const showProfitCol = roleFlags.showProfitCol !== false;
    const highlightProfit = roleFlags.roleKind === 'manager';
    const highlightRemaining = roleFlags.roleKind === 'accountant' || roleFlags.roleKind === 'sales';

    const wrap = el(doc, 'div', 'tt-ol-table-wrap');
    const table = el(doc, 'table', `tt-ol-table tt-ol-table-${roleFlags.roleKind}`);
    table.setAttribute('aria-label', roleFlags.pageTitle);

    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    const cols = [
      { label: 'Mã đơn / Dịch vụ', cls: 'is-order' },
      { label: 'Nhận - trả / CODE', cls: 'is-stay' },
      ...(showOfficeSalesCol ? [{ label: 'Văn phòng / Sales', cls: 'is-staff' }] : []),
      { label: 'Phải thu', cls: 'is-num' },
      { label: 'Đã thu', cls: 'is-num' },
      { label: 'Còn phải thu', cls: 'is-num' },
      ...(showTotalPayableCol ? [{ label: 'Tổng chi', cls: 'is-num' }] : []),
      ...(showActualPaidCol ? [{ label: 'Đã chi', cls: 'is-num' }] : []),
      ...(showProfitCol ? [{ label: 'Lợi nhuận', cls: 'is-num' }] : []),
      { label: 'Trạng thái / Thao tác', cls: 'is-status-act' }
    ];
    for (const c of cols) {
      const th = el(doc, 'th', c.cls, c.label);
      th.scope = 'col';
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
        tr.style.borderLeft = '3px solid #FCA5A5';
      } else if (cancelDisplay.isPendingCancel) {
        tr.style.background = '#FFFBEB';
        tr.style.borderLeft = '3px solid #F59E0B';
      } else if (cancelDisplay.isPartialCancelled) {
        tr.style.borderLeft = '3px solid #F59E0B';
      }

      // Col 1: Mã đơn / Dịch vụ / Khách
      const tdOrder = el(doc, 'td', 'is-order');
      if (cancelDisplay.isApprovedCancelled) {
        tdOrder.style.borderLeft = '3px solid #FCA5A5';
      } else if (cancelDisplay.isPendingCancel || cancelDisplay.isPartialCancelled) {
        tdOrder.style.borderLeft = '3px solid #F59E0B';
      }
      const box = el(doc, 'div', 'tt-ol-td-order');
      const codeRow = el(doc, 'div', 'tt-ol-td-code-row');
      codeRow.appendChild(buildOrderCodeButton(order));
      if (order.allotmentTag) {
        codeRow.appendChild(el(doc, 'span', 'tt-ol-tag-allotment', 'Quỹ ôm'));
      }
      const lockInd = buildLockIconIndicator(order);
      if (lockInd) {
        codeRow.appendChild(lockInd);
      }
      box.appendChild(codeRow);
      const svcBase = order.orderName || order.primaryServiceName || 'Dịch vụ chưa cập nhật';
      const svcLabel = order.itemCount > 1 && !order.orderName ? `${svcBase} (+${order.itemCount - 1})` : svcBase;
      box.appendChild(el(doc, 'div', 'tt-ol-td-svc', svcLabel));
      box.appendChild(el(doc, 'div', 'tt-ol-td-guest', resolveCustomerLineText(order)));
      tdOrder.appendChild(box);
      tr.appendChild(tdOrder);

      // Col 2: Nhận - trả / CODE (T22-M01G + T21-M10 clickable quick CODE control)
      const tdStay = el(doc, 'td', 'is-stay');
      const stayRange = resolveHotelStayRange(order);
      const stayBox = el(doc, 'div', 'tt-ol-td-stay');
      if (stayRange.checkIn || stayRange.checkOut || stayRange.serviceDate) {
        stayBox.appendChild(el(doc, 'div', 'tt-ol-td-date', formatDateDesktopRange(stayRange.checkIn || stayRange.serviceDate, stayRange.checkOut)));
      } else {
        const missStay = el(doc, 'span', 'ops-missing-date-badge', 'Thiếu ngày ở');
        missStay.setAttribute('data-missing-date', 'stay');
        stayBox.appendChild(missStay);
      }
      if (!order.bookedDate) {
        const missBook = el(doc, 'span', 'ops-missing-date-badge', 'Thiếu ngày đặt');
        missBook.setAttribute('data-missing-date', 'booking');
        stayBox.appendChild(missBook);
      }
      stayBox.appendChild(buildQuickCodeControl(order));
      tdStay.appendChild(stayBox);
      tr.appendChild(tdStay);

      // Col 3: Văn phòng / Sales (Accountant & Manager ONLY; NEVER Sales; NO "NVPT")
      if (showOfficeSalesCol) {
        const tdStaff = el(doc, 'td', 'is-staff');
        const staffEl = el(doc, 'div', 'tt-ol-td-staff-name', formatOfficeSalesDisplay(order));
        staffEl.setAttribute('data-office-sales', '1');
        tdStaff.appendChild(staffEl);
        tr.appendChild(tdStaff);
      }

      const isPendingPrice = order.pricingStatus === 'PENDING_PRICE' || order.isPendingPrice === true;

      // Col 4: Phải thu
      if (isPendingPrice) {
        const tdRec = el(doc, 'td', 'is-num tt-ol-num-muted');
        const ppBadge = el(doc, 'span', 'ops-pending-price-badge', 'Chờ giá bán');
        ppBadge.setAttribute('data-pricing-status', 'PENDING_PRICE');
        tdRec.appendChild(ppBadge);
        tr.appendChild(tdRec);
      } else {
        tr.appendChild(el(doc, 'td', 'is-num tt-ol-num', formatNumberDot(order.totalReceivable)));
      }

      // Col 5: Đã thu
      tr.appendChild(el(doc, 'td', 'is-num tt-ol-num', formatNumberDot(order.actualReceived)));

      // Col 6: Còn phải thu (highlighted bold burgundy for Accountant & Sales)
      if (isPendingPrice) {
        tr.appendChild(el(doc, 'td', 'is-num tt-ol-num-muted', 'Chờ bổ sung giá'));
      } else {
        const remCls = highlightRemaining
          ? (order.remainingReceivable > 0 ? 'is-num tt-ol-num-brand' : 'is-num tt-ol-num-brand-zero')
          : 'is-num tt-ol-num';
        tr.appendChild(el(doc, 'td', remCls, formatNumberDot(order.remainingReceivable)));
      }

      // Col 7: Tổng chi (hidden for NV006 Tax Accountant)
      if (showTotalPayableCol) {
        tr.appendChild(el(doc, 'td', 'is-num tt-ol-num', formatNumberDot(order.totalPayable)));
      }

      // Col 8: Đã chi (hidden for Sales & NV006 Tax Accountant; visible for NV007 Payment Accountant)
      if (showActualPaidCol) {
        tr.appendChild(el(doc, 'td', 'is-num tt-ol-num', formatNumberDot(order.actualPaid || 0)));
      }

      // Col 9: Lợi nhuận (hidden for NV006 Tax & NV007 Payment; highlighted bold burgundy for Manager)
      if (showProfitCol) {
        const profitInfo = resolveOrderProfit(order);
        const profitText = profitInfo.isPendingPrice
          ? 'Chờ giá bán'
          : (profitInfo.isMissing ? 'Chờ NET' : formatNumberDot(profitInfo.value));
        const profitCls = (profitInfo.isMissing || profitInfo.isPendingPrice)
          ? 'is-num tt-ol-num-muted'
          : (highlightProfit ? 'is-num tt-ol-num-brand' : 'is-num tt-ol-num');
        tr.appendChild(el(doc, 'td', profitCls, profitText));
      }

      // Col 10: Trạng thái / Thao tác
      const tdAct = el(doc, 'td', 'is-status-act');
      const actWrap = el(doc, 'div', 'tt-ol-td-act-wrap');
      const actMain = el(doc, 'div', 'tt-ol-td-act-main');

      const badgeLine = el(doc, 'div', 'tt-ol-td-badge-row');
      badgeLine.appendChild(buildStatusBadge(order.status));
      const qrBadgeDesk = buildQrBadge(order);
      if (qrBadgeDesk) badgeLine.appendChild(qrBadgeDesk);
      const vatBadgeDesk = buildVatBadge(order);
      if (vatBadgeDesk) badgeLine.appendChild(vatBadgeDesk);
      if (isPendingPrice) {
        const ppBadge = el(doc, 'span', 'ops-pending-price-badge', 'Chờ giá bán');
        ppBadge.setAttribute('data-pricing-status', 'PENDING_PRICE');
        badgeLine.appendChild(ppBadge);
      }
      const cancelPendingBadge = buildCancelPendingBadge(order);
      if (cancelPendingBadge) badgeLine.appendChild(cancelPendingBadge);
      const editReqBadge = buildEditRequestBadge(order);
      const commBadge = buildCommissionStatusBadge(order);
      if (editReqBadge) {
        badgeLine.appendChild(editReqBadge);
      } else if (commBadge) {
        badgeLine.appendChild(commBadge);
      }
      if (editReqBadge && commBadge) {
        badgeLine.appendChild(commBadge);
      }
      if (roleFlags.showNetIndicators && order.netMissingCount > 0) {
        badgeLine.appendChild(el(doc, 'span', 'tt-ol-net-warn-chip', 'Thiếu NET'));
      }
      actMain.appendChild(badgeLine);

      const commentBtn = buildCommentOrEditPill(order, { desktop: true });
      if (commentBtn) actMain.appendChild(commentBtn);

      const commActions = buildCommissionActionButtons(order);
      if (commActions) actMain.appendChild(commActions);

      actWrap.append(actMain, buildMoreButton(order));
      tdAct.appendChild(actWrap);
      tr.appendChild(tdAct);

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

  function canSalesAccessLinkedOrder(req) {
    if (!roleFlags.isSalesOnly) return true;
    const myEmail = String(actor?.email || '').trim().toLowerCase();
    if (!myEmail) return false;
    const owner = String(req?.claimedBySalesEmail || req?.assignedSalesEmail || req?.salesEmail || '').trim().toLowerCase();
    return Boolean(owner && owner === myEmail);
  }

  async function handleClaimSupportTicket(req) {
    if (!req?.requestId || !client) return;
    if (roleFlags.isPersonaReadOnly || busyReqIds.has(req.requestId)) return;
    const useLegacySupport = typeof client.claimSupportTicket === 'function';
    const useUnified = typeof client.claimCtvRequest === 'function';
    if (!useLegacySupport && !useUnified) return;
    busyReqIds.add(req.requestId);
    renderCtvRequestsView();
    try {
      const res = useLegacySupport
        ? await client.claimSupportTicket(req.requestId, {})
        : await client.claimCtvRequest({ requestId: req.requestId });
      if (destroyed) return;
      req.supportStatus = 'claimed';
      req.claimedBySalesEmail = String(res?.claimedBySalesEmail || actor?.email || '').trim().toLowerCase();
      req.status = res?.status || 'Đang xử lý';
      ctx.onToast?.(`Đã tiếp nhận yêu cầu hỗ trợ ${req.requestCode || req.requestId}.`, 'success');
      await loadCtvRequests({ silent: true });
    } catch (err) {
      if (!destroyed) ctx.onToast?.(err?.message || 'Không thể tiếp nhận yêu cầu hỗ trợ.', 'error');
    } finally {
      busyReqIds.delete(req.requestId);
      if (!destroyed) renderCtvRequestsView();
    }
  }

  async function handleReplySupportTicket(req, replyText, internalNote) {
    if (!req?.requestId || !client) return;
    if (roleFlags.isPersonaReadOnly || busyReqIds.has(req.requestId)) return;
    const pub = String(replyText || '').trim();
    const priv = String(internalNote || '').trim();
    if (!pub && !priv) {
      ctx.onToast?.('Vui lòng nhập nội dung phản hồi cho CTV hoặc ghi chú nội bộ.', 'warn');
      return;
    }
    const useLegacySupport = typeof client.respondSupportTicket === 'function';
    const useUnified = typeof client.respondCtvRequest === 'function';
    if (!useLegacySupport && !useUnified) return;
    busyReqIds.add(req.requestId);
    renderCtvRequestsView();
    try {
      const res = useLegacySupport
        ? await client.respondSupportTicket(req.requestId, { publicReply: pub, replyText: pub, internalNote: priv })
        : await client.respondCtvRequest({ requestId: req.requestId, publicReply: pub, internalNote: priv, markDone: false });
      if (destroyed) return;
      if (pub) {
        req.publicReplies = [...(req.publicReplies || []), { text: pub, createdAt: new Date().toISOString() }];
      }
      if (priv) {
        req.internalNotes = [...(req.internalNotes || []), { text: priv, createdAt: new Date().toISOString() }];
      }
      req.supportStatus = res?.supportStatus || 'replied';
      req.status = res?.status || 'Đã phản hồi';
      ctx.onToast?.(
        pub
          ? `Đã gửi phản hồi tới CTV cho ${req.requestCode || req.requestId}.`
          : `Đã lưu ghi chú nội bộ cho ${req.requestCode || req.requestId}.`,
        'success'
      );
      await loadCtvRequests({ silent: true });
    } catch (err) {
      if (!destroyed) ctx.onToast?.(err?.message || 'Không thể gửi phản hồi hỗ trợ.', 'error');
    } finally {
      busyReqIds.delete(req.requestId);
      if (!destroyed) renderCtvRequestsView();
    }
  }

  async function handleResolveSupportTicket(req, noteVal) {
    if (!req?.requestId || !client) return;
    if (roleFlags.isPersonaReadOnly || busyReqIds.has(req.requestId)) return;
    const useLegacySupport = typeof client.resolveSupportTicket === 'function';
    const useUnified = typeof client.respondCtvRequest === 'function';
    if (!useLegacySupport && !useUnified) return;
    busyReqIds.add(req.requestId);
    renderCtvRequestsView();
    try {
      const res = useLegacySupport
        ? await client.resolveSupportTicket(req.requestId, { note: String(noteVal || '').trim() })
        : await client.respondCtvRequest({ requestId: req.requestId, publicReply: '', internalNote: String(noteVal || '').trim(), markDone: true });
      if (destroyed) return;
      req.supportStatus = 'resolved';
      req.isResolved = true;
      req.status = res?.status || 'Đã hoàn tất';
      ctx.onToast?.(`Đã hoàn tất yêu cầu hỗ trợ ${req.requestCode || req.requestId}.`, 'success');
      await loadCtvRequests({ silent: true });
    } catch (err) {
      if (!destroyed) ctx.onToast?.(err?.message || 'Không thể hoàn tất yêu cầu hỗ trợ.', 'error');
    } finally {
      busyReqIds.delete(req.requestId);
      if (!destroyed) renderCtvRequestsView();
    }
  }

  async function handleRespondCtvInquiry(req, resultCode, noteVal) {
    if (!req?.requestId || !client || typeof client.respondCtvInquiry !== 'function') return;
    if (roleFlags.isPersonaReadOnly || busyReqIds.has(req.requestId)) return;
    busyReqIds.add(req.requestId);
    renderCtvRequestsView();
    try {
      const res = await client.respondCtvInquiry(req.requestId, {
        result: resultCode,
        note: String(noteVal || '').trim()
      });
      if (destroyed) return;
      const resultLabel = resultCode === 'CON_PHONG'
        ? 'Còn phòng'
        : (resultCode === 'HET_PHONG' ? 'Hết phòng' : 'Có thay đổi');
      req.inquiryResult = resultCode;
      req.inquiryResponseNote = String(noteVal || '').trim();
      req.status = res?.status || `Đã trả lời: ${resultLabel}`;
      ctx.onToast?.(`Đã phản hồi "${resultLabel}" cho yêu cầu ${req.hotelName}.`, 'success');
      await loadCtvRequests({ silent: true });
    } catch (err) {
      if (!destroyed) ctx.onToast?.(err?.message || 'Không thể gửi phản hồi hỏi phòng.', 'error');
    } finally {
      busyReqIds.delete(req.requestId);
      if (!destroyed) renderCtvRequestsView();
    }
  }

  async function handleClaimCtvRequest(req) {
    if (!req?.requestId || !client || typeof client.claimCtvRequest !== 'function') return;
    if (roleFlags.isPersonaReadOnly || busyReqIds.has(req.requestId)) return;
    busyReqIds.add(req.requestId);
    renderCtvRequestsView();
    try {
      const res = await client.claimCtvRequest({ requestId: req.requestId, claimOnly: true });
      if (destroyed) return;
      const orderCode = String(res?.orderCode || res?.linkedOrderCode || res?.order?.orderCode || '').trim().toUpperCase();
      if (orderCode) {
        req.linkedOrderCode = orderCode;
        req.linkedOpsOrderCode = orderCode;
      }
      req.claimedBySalesEmail = String(res?.claimedBySalesEmail || res?.claimedBy || actor?.email || '').trim().toLowerCase();
      req.status = String(res?.status || 'Đang xử lý').trim();
      req.isOverdue30m = false;
      if (orderCode && (res?.autoConverted === true || res?.openEmailPreview === true)) {
        const items = Array.isArray(res?.items) ? res.items : (Array.isArray(res?.order?.items) ? res.order.items : []);
        const firstItemId = String(res?.firstItemId || items[0]?.itemId || items[0]?.id || 'item_01').trim();
        ctx.onToast?.(`Đã tiếp nhận và mở đơn ${orderCode}.`, 'success');
        const emailParams = { orderCode, itemId: firstItemId, items };
        if (typeof ctx.onOpenEmailPreview === 'function') {
          ctx.onOpenEmailPreview(emailParams);
        } else if (typeof ctx.navigate === 'function') {
          ctx.navigate('email-preview', emailParams);
        }
      } else {
        ctx.onToast?.(`Đã tiếp nhận yêu cầu ${req.requestCode || req.requestId}.`, 'success');
        await loadCtvRequests({ silent: true });
      }
    } catch (err) {
      if (destroyed) return;
      const errCode = String(err?.code || err?.payload?.error || '');
      if (err?.status === 409 || errCode === 'ALREADY_CLAIMED_BY_SALES') {
        const linked = err?.payload?.linkedOrderCode || err?.payload?.linkedOpsOrderCode || '';
        const by = err?.payload?.claimedBySalesEmail || 'Sales khác';
        ctx.onToast?.(
          linked
            ? `Yêu cầu đã được ${by} nhận trước (${linked}).`
            : `Yêu cầu đã được ${by} nhận trước.`,
          'warn'
        );
        await loadCtvRequests({ silent: true });
      } else {
        ctx.onToast?.(err?.message || 'Không thể tiếp nhận yêu cầu CTV.', 'error');
      }
    } finally {
      busyReqIds.delete(req.requestId);
      if (!destroyed) renderCtvRequestsView();
    }
  }

  async function handleConvertCtvRequestToBooking(req) {
    if (!req?.requestId || !client) return;
    if (roleFlags.isPersonaReadOnly || req.linkedOrderCode || convertingReqIds.has(req.requestId) || busyReqIds.has(req.requestId)) {
      return;
    }
    const useNewApi = typeof client.convertCtvRequestToBooking === 'function';
    const useOldApi = typeof client.convertCtvRequest === 'function';
    if (!useNewApi && !useOldApi) {
      ctx.onToast?.('Chưa kết nối API Tạo booking từ yêu cầu CTV.', 'error');
      return;
    }
    convertingReqIds.add(req.requestId);
    renderCtvRequestsView();
    try {
      const res = useNewApi
        ? await client.convertCtvRequestToBooking({ requestId: req.requestId })
        : await client.convertCtvRequest(req.requestId, {});
      if (destroyed) return;
      const orderCode = String(res?.linkedOrderCode || res?.orderCode || res?.order?.orderCode || '').trim().toUpperCase();
      if (!orderCode) {
        throw new Error(res?.message || 'Máy chủ không trả về mã đơn booking sau khi tạo.');
      }
      req.linkedOrderCode = orderCode;
      req.linkedOpsOrderCode = orderCode;
      req.status = String(res?.status || `Đã tạo booking ${orderCode}`).trim();
      req.isOverdue30m = false;
      ctx.onToast?.(`Đã tạo booking ${orderCode} từ yêu cầu ${req.requestCode || req.requestId}.`, 'success');
      if (typeof ctx.onCtvRequestConverted === 'function') {
        ctx.onCtvRequestConverted({ requestId: req.requestId, orderCode, response: res });
      }
      await loadCtvRequests({ silent: true });
    } catch (err) {
      if (destroyed) return;
      const linked = String(err?.payload?.linkedOrderCode || err?.payload?.linkedOpsOrderCode || '').trim().toUpperCase();
      if (linked) {
        req.linkedOrderCode = linked;
        req.linkedOpsOrderCode = linked;
      }
      ctx.onToast?.(err?.message || 'Không thể tạo booking từ yêu cầu CTV.', 'error');
    } finally {
      convertingReqIds.delete(req.requestId);
      if (!destroyed) renderCtvRequestsView();
    }
  }

  function openCtvTwoWayReplyModal(req) {
    if (!req?.requestId || roleFlags.isPersonaReadOnly) return;
    closeActionMenu();
    closeInlineModal();

    let inFlight = false;
    const backdrop = el(doc, 'div', 'tt-ol-modal-backdrop');
    backdrop.setAttribute('data-ctv-reply-modal', req.requestId);
    const modal = el(doc, 'div', 'tt-ol-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', `Phản hồi 2 chiều ${req.requestCode || req.requestId}`);

    const head = el(doc, 'div', 'tt-ol-modal-head');
    head.appendChild(el(doc, 'h3', 'tt-ol-modal-title', `Phản hồi 2 chiều · ${req.requestCode || req.requestId}`));
    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.setAttribute('data-action', 'close-ctv-reply-modal');
    closeBtn.addEventListener('click', closeInlineModal);
    head.appendChild(closeBtn);

    const body = el(doc, 'div', 'tt-ol-modal-body');
    const summaryParts = [
      req.codeKind === 'TT' ? 'TT · Góp ý / Hỗ trợ' : 'YC · Hỏi giá / Booking',
      req.hotelName || req.supportTypeLabel,
      req.ctvName ? `CTV: ${req.ctvName}` : ''
    ].filter(Boolean);
    body.appendChild(el(doc, 'div', 'tt-ol-note-box', summaryParts.join(' · ')));

    const errBanner = el(doc, 'div', 'tt-ol-note-box');
    errBanner.setAttribute('data-ctv-reply-error', '1');
    errBanner.style.color = '#B91C1C';
    errBanner.hidden = true;
    body.appendChild(errBanner);

    const fPublic = el(doc, 'label', 'tt-ol-field');
    fPublic.appendChild(el(doc, 'span', 'tt-ol-label', 'Phản hồi gửi CTV (hiển thị cho CTV & bật chuông CTV)'));
    const pubTa = doc.createElement('textarea');
    pubTa.className = 'tt-ol-textarea';
    pubTa.setAttribute('data-field', 'publicReply');
    pubTa.placeholder = 'Nhập nội dung trả lời hiển thị trực tiếp cho CTV...';
    fPublic.appendChild(pubTa);
    body.appendChild(fPublic);

    const fInternal = el(doc, 'label', 'tt-ol-field');
    fInternal.appendChild(el(doc, 'span', 'tt-ol-label', 'Ghi chú nội bộ (chỉ nội bộ thấy — CTV không thấy)'));
    const intTa = doc.createElement('textarea');
    intTa.className = 'tt-ol-textarea';
    intTa.setAttribute('data-field', 'internalNote');
    intTa.placeholder = 'Nhập lưu ý nội bộ cho Sales / Quản lý / Kế toán (CTV tuyệt đối không thấy)...';
    fInternal.appendChild(intTa);
    body.appendChild(fInternal);

    const doneRow = el(doc, 'label', 'tt-ol-checkbox-row');
    doneRow.style.display = 'inline-flex';
    doneRow.style.alignItems = 'center';
    doneRow.style.gap = '8px';
    const doneCb = doc.createElement('input');
    doneCb.type = 'checkbox';
    doneCb.setAttribute('data-field', 'markDone');
    doneRow.append(doneCb, el(doc, 'span', '', 'Đánh dấu hoàn tất xử lý yêu cầu này'));
    body.appendChild(doneRow);

    const foot = el(doc, 'div', 'tt-ol-modal-foot');
    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeInlineModal);

    const submitBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Gửi phản hồi');
    submitBtn.type = 'button';
    submitBtn.setAttribute('data-action', 'submit-ctv-reply');
    submitBtn.addEventListener('click', async () => {
      if (inFlight) return;
      const publicReply = pubTa.value.trim();
      const internalNote = intTa.value.trim();
      const markDone = Boolean(doneCb.checked);
      if (!publicReply && !internalNote && !markDone) {
        errBanner.textContent = 'Vui lòng nhập Phản hồi gửi CTV hoặc Ghi chú nội bộ (hoặc chọn Đánh dấu hoàn tất).';
        errBanner.hidden = false;
        return;
      }
      if (!client) return;
      inFlight = true;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Đang gửi...';
      errBanner.hidden = true;
      try {
        let res = null;
        if (typeof client.respondCtvRequest === 'function') {
          res = await client.respondCtvRequest({
            requestId: req.requestId,
            publicReply,
            internalNote,
            markDone
          });
        } else if (req.isSupportFeedback && typeof client.respondSupportTicket === 'function') {
          res = await client.respondSupportTicket(req.requestId, { publicReply, replyText: publicReply, internalNote });
          if (markDone && typeof client.resolveSupportTicket === 'function') {
            await client.resolveSupportTicket(req.requestId, { note: internalNote || publicReply });
          }
        } else if (typeof client.respondCtvInquiry === 'function') {
          res = await client.respondCtvInquiry(req.requestId, { result: 'CON_PHONG', note: publicReply || internalNote });
        } else {
          throw new Error('Chưa kết nối API phản hồi 2 chiều.');
        }
        if (destroyed) return;
        if (publicReply) {
          req.publicReplies = [...(req.publicReplies || []), { text: publicReply, createdAt: new Date().toISOString() }];
        }
        if (internalNote) {
          req.internalNotes = [...(req.internalNotes || []), { text: internalNote, createdAt: new Date().toISOString() }];
        }
        if (markDone) {
          req.isResolved = true;
          req.supportStatus = 'resolved';
        }
        req.status = String(res?.status || (markDone ? 'Đã hoàn tất' : 'Đã phản hồi')).trim();
        closeInlineModal();
        ctx.onToast?.(`Đã gửi phản hồi 2 chiều cho ${req.requestCode || req.requestId}.`, 'success');
        await loadCtvRequests({ silent: true });
      } catch (err) {
        if (!destroyed) {
          errBanner.textContent = err?.message || 'Không thể gửi phản hồi 2 chiều.';
          errBanner.hidden = false;
          submitBtn.disabled = false;
          submitBtn.textContent = 'Gửi phản hồi';
        }
      } finally {
        inFlight = false;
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
    pubTa.focus();
  }

  function renderCtvRequestsView() {
    metaRow.innerHTML = '';
    const bar = el(doc, 'div', 'tt-ol-meta-left');
    bar.style.display = 'flex';
    bar.style.flexWrap = 'wrap';
    bar.style.alignItems = 'center';
    bar.style.gap = '8px';

    const filterGrp = doc.createElement('div');
    filterGrp.style.display = 'inline-flex';
    filterGrp.style.flexWrap = 'wrap';
    filterGrp.style.gap = '6px';
    for (const opt of [
      { key: 'actionable', label: ctvCounts.actionableCount > 0 ? `Cần xử lý (${ctvCounts.actionableCount})` : 'Cần xử lý' },
      { key: 'unassigned', label: ctvCounts.unassignedCount > 0 ? `Chưa tiếp nhận (${ctvCounts.unassignedCount})` : 'Chưa tiếp nhận' },
      { key: 'overdue_30m', label: ctvCounts.overdue30mCount > 0 ? `Quá 30 phút (${ctvCounts.overdue30mCount})` : 'Quá 30 phút' },
      { key: 'all', label: ctvCounts.totalCount > 0 ? `Tất cả yêu cầu (${ctvCounts.totalCount})` : 'Tất cả yêu cầu' }
    ]) {
      const fBtn = el(
        doc,
        'button',
        `tt-ol-btn tt-ol-btn-sm${ctvReqStatusFilter === opt.key ? ' tt-ol-btn-primary' : ''}`,
        opt.label
      );
      fBtn.type = 'button';
      fBtn.setAttribute('data-ctv-req-filter', opt.key);
      fBtn.setAttribute('aria-pressed', ctvReqStatusFilter === opt.key ? 'true' : 'false');
      fBtn.addEventListener('click', () => {
        if (ctvReqStatusFilter === opt.key) return;
        ctvReqStatusFilter = opt.key;
        loadCtvRequests();
      });
      filterGrp.appendChild(fBtn);
    }

    const catGrp = doc.createElement('div');
    catGrp.style.display = 'inline-flex';
    catGrp.style.flexWrap = 'wrap';
    catGrp.style.gap = '6px';
    for (const cOpt of [
      { key: 'all', label: 'Tất cả loại' },
      { key: 'booking', label: ctvCounts.ycCount > 0 ? `YC · Hỏi giá/Booking (${ctvCounts.ycCount})` : 'YC · Hỏi giá/Booking' },
      { key: 'support_feedback', label: ctvCounts.ttCount > 0 ? `TT · Góp ý & hỗ trợ (${ctvCounts.ttCount})` : 'TT · Góp ý & hỗ trợ' }
    ]) {
      const cBtn = el(
        doc,
        'button',
        `tt-ol-btn tt-ol-btn-sm${ctvCategoryFilter === cOpt.key ? ' tt-ol-btn-primary' : ''}`,
        cOpt.label
      );
      cBtn.type = 'button';
      cBtn.setAttribute('data-ctv-category-filter', cOpt.key);
      cBtn.setAttribute('aria-pressed', ctvCategoryFilter === cOpt.key ? 'true' : 'false');
      cBtn.addEventListener('click', () => {
        if (ctvCategoryFilter === cOpt.key) return;
        ctvCategoryFilter = cOpt.key;
        state.ctvCategory = cOpt.key;
        syncSharedState(ctx, state);
        loadCtvRequests();
      });
      catGrp.appendChild(cBtn);
    }

    const qFold = normalizeFold(state.q);
    const filtered = ctvRequests.filter((r) => {
      if (ctvCategoryFilter === 'support_feedback' && !r.isSupportFeedback) return false;
      if (ctvCategoryFilter === 'booking' && r.isSupportFeedback) return false;
      if (ctvReqStatusFilter === 'unassigned' && (r.claimedBySalesEmail || r.linkedOrderCode || r.isResolved)) return false;
      if (ctvReqStatusFilter === 'overdue_30m' && !r.isOverdue30m) return false;
      if (!qFold) return true;
      const hay = normalizeFold([
        r.requestId,
        r.requestCode,
        r.legacyId,
        r.quoteCode,
        r.linkedOrderCode,
        r.linkedOpsOrderCode,
        r.hotelName,
        r.supportTypeLabel,
        r.ctvName,
        r.ctvProfileCode,
        r.guestRepName,
        r.note,
        r.status
      ].join(' '));
      return hay.includes(qFold);
    });

    const summaryPill = el(doc, 'span', 'tt-ol-scope-pill', `${filtered.length} yêu cầu CTV`);
    summaryPill.setAttribute('data-ctv-req-count-summary', String(ctvCounts.actionableCount));
    bar.append(filterGrp, catGrp, summaryPill);
    metaRow.appendChild(bar);

    resultsSlot.innerHTML = '';
    if (ctvReqLoading && ctvRequests.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Đang tải danh sách Yêu cầu CTV...'));
      resultsSlot.appendChild(box);
      return;
    }
    if (ctvReqError) {
      const box = el(doc, 'div', 'tt-ol-state-box is-error');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không thể tải Yêu cầu CTV'));
      box.appendChild(el(doc, 'div', '', ctvReqError));
      const retry = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Thử lại');
      retry.type = 'button';
      retry.style.marginTop = '10px';
      retry.addEventListener('click', () => loadCtvRequests());
      box.appendChild(retry);
      resultsSlot.appendChild(box);
      return;
    }
    if (filtered.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Chưa có yêu cầu CTV nào'));
      box.appendChild(el(doc, 'div', '', 'Các yêu cầu YC (Hỏi giá/Booking) và TT (Góp ý/Hỗ trợ) từ Cổng CTV sẽ xuất hiện ngay tại đây.'));
      resultsSlot.appendChild(box);
      return;
    }

    const listWrap = el(doc, 'div', 'tt-ol-ctv-req-list');
    listWrap.setAttribute('data-ctv-requests-list', 'true');
    listWrap.style.display = 'flex';
    listWrap.style.flexDirection = 'column';
    listWrap.style.gap = '10px';

    for (const req of filtered) {
      const isSupport = req.isSupportFeedback === true;
      const isInquiry = !isSupport && req.requestKind === 'ROOM_INQUIRY';
      const isBusy = busyReqIds.has(req.requestId);
      const isConverting = convertingReqIds.has(req.requestId);
      const canOpenLinked = canSalesAccessLinkedOrder(req);
      const card = el(doc, 'article', 'tt-ol-card');
      card.setAttribute('data-ctv-request-id', req.requestId);
      card.setAttribute('data-ctv-request-kind', req.requestKind);
      card.setAttribute('data-ctv-code-kind', req.codeKind);
      if (req.requestCode) card.setAttribute('data-ctv-request-code', req.requestCode);
      if (isSupport) card.setAttribute('data-support-ticket', req.requestCode || req.requestId);

      const top = el(doc, 'div', 'tt-ol-card-top');
      const topLeft = el(doc, 'div', 'tt-ol-card-top-left');
      topLeft.style.flexWrap = 'wrap';
      topLeft.style.gap = '6px';

      const kindBadge = el(
        doc,
        'span',
        `tt-ol-badge ${isSupport ? 'st-send_error' : (isInquiry ? 'st-waiting_supplier' : 'st-confirmed')}`,
        isSupport ? 'TT · Góp ý/Hỗ trợ' : 'YC · Hỏi giá/Booking'
      );
      kindBadge.setAttribute('data-ctv-kind-badge', req.codeKind);
      topLeft.appendChild(kindBadge);

      const displayCode = req.requestCode || req.requestId;
      if (displayCode) {
        const codePill = el(doc, 'span', 'tt-ol-scope-pill', displayCode);
        codePill.setAttribute('data-ctv-display-code', displayCode);
        topLeft.appendChild(codePill);
      }
      if (req.legacyId && req.legacyId !== displayCode) {
        const legPill = el(doc, 'span', 'tt-ol-scope-pill', `Mã cũ: ${req.legacyId}`);
        legPill.setAttribute('data-ctv-legacy-id', req.legacyId);
        topLeft.appendChild(legPill);
      }
      if (req.isOverdue30m === true) {
        const overdueBadge = el(doc, 'span', 'tt-ol-badge st-waiting_supplier tt-ol-overdue-30m-badge', 'Quá 30 phút');
        overdueBadge.setAttribute('data-ctv-overdue-30m', '1');
        overdueBadge.style.background = '#FEF3C7';
        overdueBadge.style.color = '#92400E';
        overdueBadge.style.border = '1px solid #F59E0B';
        topLeft.appendChild(overdueBadge);
      }
      if (req.quoteCode) {
        topLeft.appendChild(el(doc, 'span', 'tt-ol-scope-pill', `Mã BG: ${req.quoteCode}`));
      }
      if (req.linkedOrderCode) {
        if (canOpenLinked) {
          const ordBtn = el(doc, 'button', 'tt-ol-code-link', req.linkedOrderCode);
          ordBtn.type = 'button';
          ordBtn.addEventListener('click', () => openOrderDetail(req.linkedOrderCode));
          topLeft.appendChild(ordBtn);
        } else {
          topLeft.appendChild(el(doc, 'span', 'tt-ol-scope-pill', `Đã gắn đơn: ${req.linkedOrderCode}`));
        }
      }

      const stBadge = el(doc, 'span', 'tt-ol-badge st-draft_unsent', req.status);
      top.append(topLeft, stBadge);
      card.appendChild(top);

      card.appendChild(el(doc, 'h2', 'tt-ol-service-name', isSupport ? (req.supportTypeLabel || req.hotelName) : req.hotelName));

      const metaParts = [];
      if (req.ctvName || req.ctvProfileCode) {
        metaParts.push(`CTV: ${[req.ctvName, req.ctvProfileCode].filter(Boolean).join(' · ')}`);
      }
      if (!isSupport && req.guestRepName) metaParts.push(`Khách lưu trú: ${req.guestRepName}`);
      if (!isSupport && req.checkIn) {
        metaParts.push(`Ngày: ${formatDateDesktopRange(req.checkIn, req.checkOut)}`);
      }
      if (!isSupport && req.roomsSummary) metaParts.push(`Phòng: ${req.roomsSummary}`);
      if (!isSupport && req.paxSummary) metaParts.push(req.paxSummary);
      if (isSupport && req.ownerTeam) metaParts.push(`Đầu mối: ${req.ownerTeam}`);
      if (isSupport && req.slaMinutes > 0) metaParts.push(`SLA: ${req.slaMinutes} phút`);
      if (req.claimedBySalesEmail) metaParts.push(`Đã tiếp nhận: ${req.claimedBySalesEmail}`);
      if (metaParts.length > 0) {
        card.appendChild(el(doc, 'div', 'tt-ol-party-row', metaParts.join(' · ')));
      }

      if (req.note) {
        const noteEl = el(doc, 'div', 'tt-ol-note-box', `${isSupport ? 'Nội dung CTV: ' : 'Ghi chú CTV: '}${req.note}`);
        noteEl.style.marginTop = '6px';
        card.appendChild(noteEl);
      }

      if (Array.isArray(req.publicReplies) && req.publicReplies.length > 0) {
        const pubBox = el(doc, 'div', 'tt-ol-note-box');
        pubBox.setAttribute('data-support-public-replies', 'true');
        pubBox.style.marginTop = '6px';
        pubBox.style.background = '#F0FDF4';
        pubBox.appendChild(el(doc, 'strong', '', 'Phản hồi đã gửi CTV: '));
        pubBox.appendChild(doc.createTextNode(req.publicReplies.map((x) => (typeof x === 'string' ? x : (x?.text || x?.body || ''))).filter(Boolean).join(' | ')));
        card.appendChild(pubBox);
      }

      if (Array.isArray(req.internalNotes) && req.internalNotes.length > 0) {
        const privBox = el(doc, 'div', 'tt-ol-note-box');
        privBox.setAttribute('data-support-internal-notes', 'true');
        privBox.style.marginTop = '6px';
        privBox.style.background = '#FEF3C7';
        privBox.appendChild(el(doc, 'strong', '', 'Ghi chú nội bộ (CTV không thấy): '));
        privBox.appendChild(doc.createTextNode(req.internalNotes.map((x) => (typeof x === 'string' ? x : (x?.text || x?.body || ''))).filter(Boolean).join(' | ')));
        card.appendChild(privBox);
      }

      const actBar = el(doc, 'div', 'tt-ol-card-foot-area');
      actBar.style.marginTop = '10px';
      actBar.style.display = 'flex';
      actBar.style.flexWrap = 'wrap';
      actBar.style.alignItems = 'center';
      actBar.style.gap = '8px';

      if (isSupport) {
        const isResolved = req.isResolved === true;
        if (!roleFlags.isPersonaReadOnly && !isResolved) {
          const pubInp = doc.createElement('input');
          pubInp.type = 'text';
          pubInp.className = 'tt-ol-input';
          pubInp.setAttribute('data-field', 'supportPublicReply');
          pubInp.style.flex = '1 1 200px';
          pubInp.placeholder = 'Phản hồi gửi CTV (bật chuông CTV)...';

          const intInp = doc.createElement('input');
          intInp.type = 'text';
          intInp.className = 'tt-ol-input';
          intInp.setAttribute('data-field', 'supportInternalNote');
          intInp.style.flex = '1 1 180px';
          intInp.placeholder = 'Ghi chú nội bộ (chỉ nội bộ thấy)...';

          const btnsWrap = doc.createElement('div');
          btnsWrap.style.display = 'inline-flex';
          btnsWrap.style.flexWrap = 'wrap';
          btnsWrap.style.gap = '6px';

          const claimSupBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Tiếp nhận');
          claimSupBtn.type = 'button';
          claimSupBtn.disabled = isBusy;
          claimSupBtn.setAttribute('data-action', 'claim-support-ticket');
          claimSupBtn.setAttribute('data-request-id', req.requestId);
          claimSupBtn.addEventListener('click', () => handleClaimSupportTicket(req));

          const replySupBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Phản hồi');
          replySupBtn.type = 'button';
          replySupBtn.disabled = isBusy;
          replySupBtn.setAttribute('data-action', 'reply-support-ticket');
          replySupBtn.setAttribute('data-request-id', req.requestId);
          replySupBtn.addEventListener('click', () => handleReplySupportTicket(req, pubInp.value, intInp.value));

          const modalReplyBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Phản hồi 2 chiều');
          modalReplyBtn.type = 'button';
          modalReplyBtn.disabled = isBusy;
          modalReplyBtn.setAttribute('data-action', 'open-ctv-reply-modal');
          modalReplyBtn.setAttribute('data-request-id', req.requestId);
          modalReplyBtn.addEventListener('click', () => openCtvTwoWayReplyModal(req));

          const resolveSupBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Hoàn tất');
          resolveSupBtn.type = 'button';
          resolveSupBtn.disabled = isBusy;
          resolveSupBtn.setAttribute('data-action', 'resolve-support-ticket');
          resolveSupBtn.setAttribute('data-request-id', req.requestId);
          resolveSupBtn.addEventListener('click', () => handleResolveSupportTicket(req, intInp.value || pubInp.value));

          btnsWrap.append(claimSupBtn, replySupBtn, modalReplyBtn, resolveSupBtn);
          actBar.append(pubInp, intInp, btnsWrap);
        }
      } else {
        if (isInquiry && req.inquiryResult) {
          const resLabel = req.inquiryResult === 'CON_PHONG'
            ? 'Còn phòng'
            : (req.inquiryResult === 'HET_PHONG' ? 'Hết phòng' : 'Có thay đổi');
          actBar.appendChild(el(
            doc,
            'span',
            'tt-ol-badge st-confirmed',
            `Đã trả lời: ${resLabel}${req.inquiryResponseNote ? ` — ${req.inquiryResponseNote}` : ''}`
          ));
        }

        if (!roleFlags.isPersonaReadOnly) {
          const claimBtn = el(
            doc,
            'button',
            'tt-ol-btn tt-ol-btn-sm',
            isBusy ? 'Đang tiếp nhận...' : (req.claimedBySalesEmail ? 'Đã tiếp nhận' : 'Tiếp nhận')
          );
          claimBtn.type = 'button';
          claimBtn.disabled = isBusy || Boolean(req.claimedBySalesEmail);
          claimBtn.setAttribute('data-action', 'claim-ctv-request');
          claimBtn.setAttribute('data-request-id', req.requestId);
          claimBtn.addEventListener('click', () => handleClaimCtvRequest(req));

          const replyModalBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Phản hồi 2 chiều');
          replyModalBtn.type = 'button';
          replyModalBtn.disabled = isBusy;
          replyModalBtn.setAttribute('data-action', 'open-ctv-reply-modal');
          replyModalBtn.setAttribute('data-request-id', req.requestId);
          replyModalBtn.addEventListener('click', () => openCtvTwoWayReplyModal(req));

          const bookingBtn = el(
            doc,
            'button',
            `tt-ol-btn tt-ol-btn-sm${req.linkedOrderCode ? '' : ' tt-ol-btn-primary'}`,
            req.linkedOrderCode
              ? `Đã tạo ${req.linkedOrderCode}`
              : (isConverting ? 'Đang tạo booking...' : 'Tạo booking')
          );
          bookingBtn.type = 'button';
          bookingBtn.disabled = Boolean(req.linkedOrderCode) || isConverting || isBusy;
          bookingBtn.setAttribute('data-action', 'convert-ctv-to-booking');
          bookingBtn.setAttribute('data-request-id', req.requestId);
          if (req.linkedOrderCode) bookingBtn.setAttribute('data-booking-linked', req.linkedOrderCode);
          bookingBtn.addEventListener('click', () => handleConvertCtvRequestToBooking(req));

          actBar.append(claimBtn, replyModalBtn, bookingBtn);
        }

        if (req.linkedOrderCode && canOpenLinked) {
          const openOrdBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm tt-ol-btn-soft', `Mở đơn ${req.linkedOrderCode}`);
          openOrdBtn.type = 'button';
          openOrdBtn.setAttribute('data-action', 'open-linked-order');
          openOrdBtn.addEventListener('click', () => openOrderDetail(req.linkedOrderCode));
          actBar.appendChild(openOrdBtn);
        }

        if (isInquiry && !roleFlags.isPersonaReadOnly && typeof client?.respondCtvInquiry === 'function') {
          const quickWrap = doc.createElement('div');
          quickWrap.style.display = 'inline-flex';
          quickWrap.style.flexWrap = 'wrap';
          quickWrap.style.gap = '6px';
          quickWrap.style.width = '100%';
          const noteInp = doc.createElement('input');
          noteInp.type = 'text';
          noteInp.className = 'tt-ol-input';
          noteInp.style.flex = '1 1 200px';
          noteInp.placeholder = 'Ghi chú trả lời nhanh hỏi phòng (tùy chọn)...';
          noteInp.value = req.inquiryResponseNote || '';
          quickWrap.appendChild(noteInp);
          for (const opt of [
            { code: 'CON_PHONG', label: 'Còn phòng', cls: 'tt-ol-btn-soft' },
            { code: 'HET_PHONG', label: 'Hết phòng', cls: '' },
            { code: 'CO_THAY_DOI', label: 'Có thay đổi', cls: 'tt-ol-btn-soft' }
          ]) {
            const rBtn = el(doc, 'button', `tt-ol-btn tt-ol-btn-sm ${opt.cls}`.trim(), opt.label);
            rBtn.type = 'button';
            rBtn.disabled = isBusy;
            rBtn.setAttribute('data-ctv-inquiry-action', opt.code);
            rBtn.setAttribute('data-request-id', req.requestId);
            rBtn.addEventListener('click', () => handleRespondCtvInquiry(req, opt.code, noteInp.value));
            quickWrap.appendChild(rBtn);
          }
          actBar.appendChild(quickWrap);
        }
      }

      card.appendChild(actBar);
      listWrap.appendChild(card);
    }

    resultsSlot.appendChild(listWrap);
  }

  async function loadCtvRequests({ silent = false } = {}) {
    const hasUnified = Boolean(client && typeof client.listUnifiedCtvRequests === 'function');
    const hasLegacy = Boolean(client && typeof client.listCtvRequests === 'function');
    if (!hasUnified && !hasLegacy) {
      ctvReqLoading = false;
      ctvReqError = 'Chưa kết nối API danh sách Yêu cầu CTV.';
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
      const res = hasUnified
        ? await client.listUnifiedCtvRequests({
          statusFilter: ctvReqStatusFilter,
          category: ctvCategoryFilter || 'all',
          search: searchStr,
          limit: 200
        })
        : await client.listCtvRequests({
          status: ctvReqStatusFilter === 'actionable' ? 'pending' : ctvReqStatusFilter,
          ...(ctvCategoryFilter && ctvCategoryFilter !== 'all' ? { category: ctvCategoryFilter } : {}),
          ...(searchStr ? { search: searchStr } : {}),
          limit: 200
        });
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

  function renderResults() {
    if (state.orderType === 'PENDING_ATTACH') {
      renderPendingAttachView();
      return;
    }
    if (state.orderType === 'CTV_REQUESTS') {
      renderCtvRequestsView();
      return;
    }
    // Issue #8 Invariant: Filter FIRST, then slice by pageSize (10 default | 50 | 100 | Toàn bộ progressive)
    const filtered = filterOrdersLocally(allOrders, state, roleFlags);
    renderQrStatsPanel(filtered);
    const page = pageSizeState.slice(filtered);

    // Update meta row with OpsPaginationBar ("Hiển thị X / Y đơn" + page-size selector) + scope pill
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
        syncSharedState(ctx, state);
        renderResults();
      }
    });

    if (!roleFlags.isSalesOnly && roleFlags.branchScopeLabel) {
      const countEl = pagerBar.querySelector('.ops-page-size-count');
      if (countEl) {
        const leftWrap = el(doc, 'div', 'tt-ol-meta-left');
        pagerBar.insertBefore(leftWrap, countEl);
        leftWrap.appendChild(countEl);
        leftWrap.appendChild(el(doc, 'span', 'tt-ol-scope-pill', roleFlags.branchScopeLabel));
      }
    }
    metaRow.appendChild(pagerBar);

    resultsSlot.innerHTML = '';

    if (isLoading && allOrders.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Đang tải danh sách đơn...'));
      box.appendChild(el(doc, 'div', '', 'Vui lòng chờ trong giây lát.'));
      resultsSlot.appendChild(box);
      return;
    }

    if (errorMsg) {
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
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Chưa có đơn hàng phù hợp'));
      box.appendChild(el(doc, 'div', '', 'Thử thay đổi bộ lọc hoặc tạo đơn mới ngay.'));
      resultsSlot.appendChild(box);
      return;
    }

    // Mobile 3-role cards (shown <= 768px)
    const cardsWrap = el(doc, 'div', 'tt-ol-cards');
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

      const queryFilter = {
        orderType: state.orderType === 'ALL' ? '' : state.orderType,
        status: state.status,
        ...(state.todoFilter ? { todoFilter: state.todoFilter } : {}),
        ...(state.netFilter ? { netFilter: state.netFilter } : {}),
        ...(state.excludeCancelled ? { excludeCancelled: true } : {}),
        q: state.q.trim(),
        bookedFrom: state.bookedFrom || '',
        bookedTo: state.bookedTo || '',
        checkInFrom: state.checkInFrom || state.dateFrom || '',
        checkInTo: state.checkInTo || state.dateTo || '',
        checkOutFrom: state.checkOutFrom || '',
        checkOutTo: state.checkOutTo || '',
        dateFrom: state.checkInFrom || state.dateFrom || '',
        dateTo: state.checkInTo || state.dateTo || '',
        ...(Array.isArray(state.accountGroups) && state.accountGroups.length > 0 ? { accountGroup: state.accountGroups } : {}),
        salesEmail: roleFlags.canFilterSales ? state.salesEmail : '',
        branch: roleFlags.canFilterBranch ? state.branch : '',
        limit: 500
      };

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
