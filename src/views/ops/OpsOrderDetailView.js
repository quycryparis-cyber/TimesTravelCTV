/**
 * Times Travel CTV v6.8.1 — Order Detail View (Img 03 Mobile & Img 04 Desktop)
 * - 3 KPI cards: Tong thu | Tong NET | Loi nhuan don (= Tong thu - Tong NET; amber warning on missing NET, never fake profit)
 * - Always-open vertical service cards (01, 02...) with single per-item Email button (never inline email form)
 * - Inline CODE display + Nhap/Sua CODE + AI CODE Suggestion banner (1-tap Accept/Dismiss, never overwrites manual)
 * - 3 Pax boxes (Nguoi lon | Tre em | Em be)
 * - Room lines & Surcharges: Desktop table (Img 04) / Mobile cards (Img 03), + Them phu thu quick picker scoped to THIS card
 * - Order-level + Them dich vu modal (never auto-opens email or resends prior hotel)
 * - Private UNC upload (<= 4MB image/PDF) + Blob proxy viewer + #HUY cancel request (Reply All keeping Founder)
 */
import { mountDateRangePicker, diffCalendarNights } from '../../utils/DateRangePicker.js';
import {
  OPS_UI_EVENTS,
  resolveHotelRoomTypeOptions,
  normalizeChildAgesText,
  formatChildAgesForEmail
} from '../../utils/OpsClient.js';
import {
  mountOpsSupplierPicker,
  extractVerifiedSupplierEmails
} from '../../utils/OpsSupplierPicker.js';
import { bindVndMoneyInput, parseStrictVndInput, formatVndNumberDots } from '../../utils/CurrencyMarkupInput.js';

const BED_TYPE_OPTIONS = [
  { value: '', label: 'Chưa chọn' },
  { value: 'twin', label: 'Twin' },
  { value: 'double', label: 'Double' }
];
const MANUAL_ROOM_OPTION_VAL = '__manual__';
const MANDATORY_COMPANY_CC = Object.freeze([
  'founder@timestravel.vn',
  'agm.timestravel@gmail.com',
  'dieuhanh.timestravel@gmail.com'
]);

function parseDetailSupplierCc(raw, primaryTo = '') {
  const toNorm = String(primaryTo || '').trim().toLowerCase();
  const seen = new Set();
  const out = [];
  for (const part of String(raw || '').split(/[;,]/)) {
    const clean = part.trim().toLowerCase();
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) continue;
    if (toNorm && clean === toNorm) continue;
    if (MANDATORY_COMPANY_CC.includes(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function normalizeDetailBedType(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'twin') return 'twin';
  if (s === 'double') return 'double';
  return '';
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
  } else if (kind === 'comment') {
    addPath('M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v6.5a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 3v-3H5.5A1.5 1.5 0 0 1 4 12V5.5z');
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
  draft_unsent: 'Chưa gửi',
  waiting_supplier: 'Chờ NCC',
  confirmed: 'Đã xác nhận',
  completed: 'Đã hoàn thành',
  send_error: 'Gửi lỗi',
  cancelled: 'Đã hủy'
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

function computeOrderLive(order, items) {
  const totalReceivable = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
  let totalNet = 0;
  const missingLines = [];
  const activeItems = items.filter((it) => it.itemStatus !== 'cancelled');
  for (const it of activeItems) {
    const fin = computeItemLive(it);
    totalNet += fin.itemNetTotal;
    missingLines.push(...fin.missingLines);
  }
  if (!activeItems.length) {
    missingLines.push('Chưa có dịch vụ hoạt động trong đơn');
  }
  const hasCompleteNet = missingLines.length === 0 && activeItems.length > 0;
  const orderProfit = hasCompleteNet ? (totalReceivable - totalNet) : null;
  return { totalReceivable, totalNet, missingLines, hasCompleteNet, orderProfit };
}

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

export function renderOpsOrderDetailView(hostEl, ctx, params = {}) {
  const doc = ctx.doc || hostEl.ownerDocument || document;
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
  const expandedItemIds = new Set();
  const selectedSurchargeByItem = new Map();
  const activeObjectUrls = [];
  let activeModalEl = null;
  let openCardMenuEl = null;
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
  let serverCanManageEditReq = false;
  let commentsSlotRef = null;
  let commentBadgeRef = null;
  let linkedVouchers = [];
  let linkedVouchersLoading = false;
  let linkedVouchersLoaded = false;
  let linkedVouchersSlotRef = null;
  const vndControllers = [];
  const modalVndControllers = [];

  function destroyVndControllers(list) {
    while (list.length) {
      try { list.pop()?.destroy?.(); } catch (_) {}
    }
  }

  const win = doc.defaultView || (typeof globalThis.window !== 'undefined' ? globalThis.window : null);
  const checkIsMobile = () => {
    const w = Number(win?.innerWidth || 0);
    return w > 0 && w <= 767;
  };
  let isMobileLayout = checkIsMobile();

  function closeCardMenu() {
    if (openCardMenuEl && openCardMenuEl.parentNode) {
      openCardMenuEl.parentNode.removeChild(openCardMenuEl);
    }
    openCardMenuEl = null;
  }

  const onDocClickCloseMenu = (ev) => {
    if (openCardMenuEl && !openCardMenuEl.contains(ev.target)) {
      closeCardMenu();
    }
  };
  doc.addEventListener('click', onDocClickCloseMenu);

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

  function supplierCacheKey(supObj) {
    return String(
      supObj?.supplierCode || supObj?.facilityId || supObj?.hotelId || foldVi(supObj?.name || supObj?.supplierName || '')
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

  async function resolveSupplierRoomOptionsAsync(supObj) {
    const key = supplierCacheKey(supObj);
    if (key && hotelRoomOptionsByKey.has(key)) {
      const existing = hotelRoomOptionsByKey.get(key);
      if (Array.isArray(existing) && existing.length > 0) return existing;
    }
    const resolved = typeof ctx.getHotelRoomTypes === 'function'
      ? await ctx.getHotelRoomTypes(supObj)
      : resolveHotelRoomTypeOptions(supObj, getCatalogHotels());
    const opts = Array.isArray(resolved?.options) ? resolved.options : [];
    if (key) hotelRoomOptionsByKey.set(key, opts);
    return opts;
  }

  function ensureItemRoomOptionsLoaded(item) {
    if (!item || String(item.serviceType || 'hotel').toLowerCase() !== 'hotel') return;
    const supObj = findSupplierForItem(item);
    const key = supplierCacheKey(supObj);
    if (!key || pendingRoomFetchKeys.has(key)) return;
    const cached = hotelRoomOptionsByKey.get(key);
    if (Array.isArray(cached) && cached.length > 0) return;
    if (typeof ctx.getHotelRoomTypes !== 'function') return;
    pendingRoomFetchKeys.add(key);
    Promise.resolve(ctx.getHotelRoomTypes(supObj))
      .then((res) => {
        pendingRoomFetchKeys.delete(key);
        if (destroyed) return;
        const opts = Array.isArray(res?.options) ? res.options : [];
        hotelRoomOptionsByKey.set(key, opts);
        if (opts.length > 0 && order && !activeModalEl) {
          const activeEl = doc.activeElement;
          const typingInCard = Boolean(activeEl && wrap.contains(activeEl) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName));
          if (!typingInCard) renderAll();
        }
      })
      .catch(() => {
        pendingRoomFetchKeys.delete(key);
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

  function canConfirmCancel() {
    if (isPersonaReadOnlyActor()) return false;
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    return Boolean(a.isSuperAdmin || a.isOperator || a.isAccountant || a.isManager);
  }

  function canViewFinance() {
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    return Boolean(a.isSuperAdmin || a.isAccountant || a.isManager || a.canViewFinancialColumns);
  }

  function canSeeActualPaid() {
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    if (a.canSeeActualPaid === false) return false;
    return Boolean(a.canSeeActualPaid === true || a.isSuperAdmin || a.isAccountant || a.isManager);
  }

  function canManageEditReqActor() {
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
        ctx.onToast(err?.message || 'Không thể cập nhật trạng thái Cần sửa.', 'error');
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
        const authorEl = doc.createElement('strong');
        authorEl.className = 'ops-cmt-author';
        authorEl.textContent = cType === 'system_diff'
          ? 'Tự động cập nhật'
          : (cmt.authorName || cmt.authorEmail || 'Nhân sự');
        meta.appendChild(authorEl);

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

    // Composer (ALWAYS enabled even when order.isLocked === true)
    const composer = doc.createElement('div');
    composer.className = 'ops-cmt-composer';
    const ta = doc.createElement('textarea');
    ta.className = 'ops-input ops-cmt-textarea';
    ta.rows = 2;
    ta.placeholder = 'Nhập bình luận trao đổi nội bộ (chỉ thông báo Web, không gửi email ra ngoài)...';
    ta.setAttribute('aria-label', 'Nội dung bình luận nội bộ');

    const sendBtn = doc.createElement('button');
    sendBtn.type = 'button';
    sendBtn.className = 'ops-btn ops-btn-primary ops-btn-sm ops-cmt-send-btn';
    sendBtn.setAttribute('data-action', 'send-comment');
    sendBtn.textContent = 'Gửi bình luận';
    sendBtn.addEventListener('click', async () => {
      const txt = ta.value.trim();
      if (!txt) {
        ctx.onToast('Vui lòng nhập nội dung bình luận.', 'warn');
        ta.focus();
        return;
      }
      if (!ctx.client || typeof ctx.client.addOrderComment !== 'function') return;
      sendBtn.disabled = true;
      try {
        const res = await ctx.client.addOrderComment({ orderCode: order.orderCode, body: txt });
        if (destroyed) return;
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
        ctx.onToast(err?.message || 'Không thể gửi bình luận.', 'error');
        sendBtn.disabled = false;
      }
    });

    composer.append(ta, sendBtn);
    panel.appendChild(composer);
    commentsSlotRef.appendChild(panel);
  }

  function canDeleteOrderActor() {
    if (isPersonaReadOnlyActor()) return false;
    const a = ctx.actor || ctx.bootstrap?.actor || {};
    return Boolean(a.isSuperAdmin || a.canDeleteOrder === true);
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
    const ptcCount = visible.filter((v) => String(v.voucherType || '').toUpperCase() === 'PTC').length;
    const ptCount = visible.filter((v) => String(v.voucherType || '').toUpperCase() === 'PT').length;
    const pcCount = showPaid ? visible.filter((v) => String(v.voucherType || '').toUpperCase() === 'PC').length : 0;
    const adjCount = visible.filter((v) => String(v.voucherType || '').toUpperCase() === 'ADJ').length;

    const card = doc.createElement('section');
    card.className = 'ops-linked-vouchers-card';
    card.setAttribute('data-ops-linked-vouchers', 'true');

    const head = doc.createElement('div');
    head.className = 'ops-linked-vouchers-head';
    const titleEl = doc.createElement('h2');
    titleEl.className = 'ops-section-title';
    titleEl.textContent = 'Chứng từ liên kết';

    const countsWrap = doc.createElement('div');
    countsWrap.className = 'ops-linked-vouchers-counts';

    const pPtc = doc.createElement('span');
    pPtc.className = 'ops-linked-v-pill is-ptc';
    pPtc.textContent = `Phiếu thu chờ: ${ptcCount}`;
    countsWrap.appendChild(pPtc);

    const pPt = doc.createElement('span');
    pPt.className = 'ops-linked-v-pill is-pt';
    pPt.textContent = `Phiếu thu: ${ptCount}`;
    countsWrap.appendChild(pPt);

    if (showPaid) {
      const pPc = doc.createElement('span');
      pPc.className = 'ops-linked-v-pill is-pc';
      pPc.textContent = `Phiếu chi: ${pcCount}`;
      countsWrap.appendChild(pPc);
    }

    if (adjCount > 0) {
      const pAdj = doc.createElement('span');
      pAdj.className = 'ops-linked-v-pill';
      pAdj.textContent = `Điều chỉnh: ${adjCount}`;
      countsWrap.appendChild(pAdj);
    }

    if (typeof ctx.navigate === 'function') {
      const openFinBtn = doc.createElement('button');
      openFinBtn.type = 'button';
      openFinBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
      openFinBtn.setAttribute('data-action', 'jump-linked-finance');
      openFinBtn.textContent = 'Mở ở Tài chính';
      openFinBtn.addEventListener('click', () => {
        ctx.navigate('vouchers', { orderCode: order.orderCode });
      });
      countsWrap.appendChild(openFinBtn);
    }

    head.append(titleEl, countsWrap);
    card.appendChild(head);

    if (linkedVouchersLoading && !linkedVouchersLoaded) {
      const ld = doc.createElement('div');
      ld.className = 'ops-help';
      ld.textContent = 'Đang tải danh sách chứng từ liên kết...';
      card.appendChild(ld);
    } else if (visible.length === 0) {
      const empty = doc.createElement('div');
      empty.className = 'ops-help';
      empty.textContent = showPaid
        ? 'Chưa có Phiếu thu chờ, Phiếu thu hoặc Phiếu chi nào gắn với đơn này.'
        : 'Chưa có Phiếu thu chờ hoặc Phiếu thu nào gắn với đơn này.';
      card.appendChild(empty);
    } else {
      const list = doc.createElement('div');
      list.className = 'ops-linked-v-list';
      const typeLabels = {
        PTC: 'Phiếu thu chờ',
        PT: 'Phiếu thu',
        PC: 'Phiếu chi',
        ADJ: 'Điều chỉnh'
      };
      for (const v of visible) {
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
        if (vt === 'PT' || vt === 'PC' || vt === 'ADJ') {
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
          goBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
          goBtn.setAttribute('data-action', 'open-voucher-finance');
          goBtn.textContent = 'Tài chính';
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

  // Live KPI refs updated without full re-render on keystroke
  let kpiRefs = null;
  let svcSummaryBarRef = null;
  const itemNetRefs = new Map();

  function refreshLiveNumbers() {
    if (!order || !kpiRefs) return;
    const calc = computeOrderLive(order, items);

    if (svcSummaryBarRef) {
      const s = computeServiceSummaryCounts();
      svcSummaryBarRef.textContent = `${s.totalServices} dịch vụ \u00b7 ${s.missingNetItems} thiếu NET \u00b7 ${s.waitingCodeItems} chờ CODE`;
    }

    kpiRefs.recVal.textContent = formatVnd(calc.totalReceivable);
    const remainingReceivable = computeOrderRemainingReceivable(order, calc.totalReceivable);
    if (kpiRefs.remVal) {
      kpiRefs.remVal.textContent = formatVnd(remainingReceivable);
      kpiRefs.remVal.className = `ops-kpi-rec-val ${remainingReceivable > 0 ? 'is-due' : 'is-settled'}`;
    }
    if (kpiRefs.qrBtn) {
      kpiRefs.qrBtn.disabled = remainingReceivable <= 0;
      kpiRefs.qrBtn.title = remainingReceivable > 0
        ? `Tạo mã QR thanh toán cho đơn ${order.orderCode}`
        : 'Đơn đã thu đủ tiền';
    }
    if (calc.hasCompleteNet) {
      kpiRefs.netVal.textContent = formatVnd(calc.totalNet);
      kpiRefs.profitCard.className = `ops-kpi-card ${calc.orderProfit < 0 ? 'is-loss' : 'is-profit'}`;
      kpiRefs.profitVal.textContent = formatVnd(calc.orderProfit);
      kpiRefs.missingBox.hidden = true;
    } else {
      kpiRefs.netVal.textContent = calc.totalNet > 0 ? `${formatVnd(calc.totalNet)} (chưa đủ)` : 'Chưa đủ dữ liệu';
      kpiRefs.profitCard.className = 'ops-kpi-card is-warning';
      kpiRefs.profitVal.textContent = 'Chưa đủ dữ liệu';
      kpiRefs.missingBox.hidden = false;
      kpiRefs.missingList.innerHTML = '';
      for (const line of calc.missingLines) {
        const li = doc.createElement('li');
        li.textContent = line;
        kpiRefs.missingList.appendChild(li);
      }
    }

    for (const it of items) {
      const ref = itemNetRefs.get(it.itemId);
      if (!ref) continue;
      const fin = computeItemLive(it);
      ref.textContent = fin.hasCompleteNet
        ? formatVnd(fin.itemNetTotal)
        : (fin.itemNetTotal > 0 ? `${formatVnd(fin.itemNetTotal)} · Thiếu NET` : 'Thiếu NET');
    }
  }

  function renderAll() {
    if (destroyed || !order) return;
    destroyVndControllers(vndControllers);
    wrap.innerHTML = '';
    itemNetRefs.clear();

    const isLocked = order.isLocked === true;
    const isReadOnly = isLocked || isPersonaReadOnlyActor();
    const calc = computeOrderLive(order, items);

    // 1. Header (Img 03 & 04)
    const header = doc.createElement('div');
    header.className = 'ops-detail-header';

    const topBar = doc.createElement('div');
    topBar.className = 'ops-detail-top-bar';
    const crumb = doc.createElement('p');
    crumb.className = 'ops-eyebrow';
    crumb.style.margin = '0';
    crumb.textContent = 'TIMES TRAVEL / KHU LÀM VIỆC';

    const topRight = doc.createElement('div');
    topRight.style.display = 'flex';
    topRight.style.alignItems = 'center';
    topRight.style.gap = '10px';

    if (canViewFinance()) {
      const finBtn = doc.createElement('button');
      finBtn.type = 'button';
      finBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
      finBtn.textContent = 'Tài chính';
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
      topRight.appendChild(finBtn);
    }

    const backBtn = doc.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'ops-back-link';
    backBtn.style.display = 'inline-flex';
    backBtn.style.alignItems = 'center';
    backBtn.style.gap = '4px';
    backBtn.append(createDetailSvgIcon(doc, 'back'), doc.createTextNode('Danh sách đơn'));
    backBtn.addEventListener('click', () => ctx.navigate('orders'));
    topRight.appendChild(backBtn);

    topBar.append(crumb, topRight);

    const titleRow = doc.createElement('div');
    titleRow.className = 'ops-detail-title-row';
    const h1 = doc.createElement('h1');
    h1.className = 'ops-page-title';
    h1.textContent = `Chi tiết đơn · ${order.orderCode}`;
    titleRow.appendChild(h1);

    // Issue #5: Comments button (inline SVG) + unread badge right next to orderCode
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
    titleRow.appendChild(cmtBtn);

    const editReqSt = String(order.editRequestState || '').toLowerCase();
    if (editReqSt === 'open') {
      const reqPill = doc.createElement('span');
      reqPill.className = 'ops-edit-req-pill is-open';
      reqPill.setAttribute('data-edit-req', 'open');
      reqPill.textContent = 'Cần sửa';
      titleRow.appendChild(reqPill);
    } else if (editReqSt === 'submitted_recheck') {
      const reqPill = doc.createElement('span');
      reqPill.className = 'ops-edit-req-pill is-recheck';
      reqPill.setAttribute('data-edit-req', 'submitted_recheck');
      reqPill.textContent = 'Chờ kiểm lại';
      titleRow.appendChild(reqPill);
    }

    if (isLocked) {
      const lockBadge = doc.createElement('span');
      lockBadge.className = 'ops-lock-badge';
      lockBadge.textContent = 'Đã khóa sổ · Chỉ đọc';
      titleRow.appendChild(lockBadge);
    }

    const subtitle = doc.createElement('p');
    subtitle.className = 'ops-page-sub';
    const subParts = [order.guestRepName || 'Khách đại diện'];
    if (order.customerType === 'CTV' || order.ctvName) {
      subParts.push(`Cộng tác viên: ${order.ctvName || 'CTV'}`);
    } else {
      subParts.push('Khách lẻ');
    }
    if (order.guestPhone) subParts.push(order.guestPhone);
    subtitle.textContent = subParts.join(' · ');

    header.append(topBar, titleRow, subtitle);
    wrap.appendChild(header);

    // Issue #5: Comments Drawer/Panel slot immediately under header
    const commentsSlot = doc.createElement('div');
    commentsSlot.className = 'ops-comments-slot';
    commentsSlotRef = commentsSlot;
    wrap.appendChild(commentsSlot);
    renderCommentsSlot();

    // 2. KPI Panel (3 cards matching Img 03 & 04)
    const kpiPanel = doc.createElement('div');
    kpiPanel.className = 'ops-kpi-panel';

    const kpiGrid = doc.createElement('div');
    kpiGrid.className = 'ops-kpi-grid';

    // Card 1: Tong thu (editable inline when unlocked)
    const recCard = doc.createElement('div');
    recCard.className = 'ops-kpi-card';
    const recLblRow = doc.createElement('div');
    recLblRow.className = 'ops-kpi-label';
    const recLbl = doc.createElement('span');
    recLbl.textContent = 'Tổng thu';
    recLblRow.appendChild(recLbl);
    if (!isReadOnly) {
      const editRecBtn = doc.createElement('button');
      editRecBtn.type = 'button';
      editRecBtn.className = 'ops-kpi-edit-btn';
      editRecBtn.textContent = editingReceivable ? 'Hủy' : 'Sửa';
      editRecBtn.addEventListener('click', () => {
        editingReceivable = !editingReceivable;
        renderAll();
      });
      recLblRow.appendChild(editRecBtn);
    }

    const recVal = doc.createElement('div');
    recVal.className = 'ops-kpi-value';
    recVal.textContent = formatVnd(calc.totalReceivable);
    recCard.append(recLblRow, recVal);

    if (editingReceivable && !isReadOnly) {
      const recEditRow = doc.createElement('div');
      recEditRow.style.display = 'flex';
      recEditRow.style.gap = '6px';
      recEditRow.style.marginTop = '4px';
      const recInp = doc.createElement('input');
      recInp.type = 'text';
      recInp.inputMode = 'numeric';
      recInp.className = 'ops-line-num-input';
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
      recSave.textContent = 'Lưu';
      recSave.addEventListener('click', async () => {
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
          editingReceivable = false;
          ctx.onToast('Đã cập nhật Tổng thu.', 'success');
          renderAll();
          fetchComments({ markRead: commentsOpen });
        } catch (err) {
          ctx.onToast(err?.message || 'Không thể cập nhật Tổng thu.', 'error');
          recSave.disabled = false;
        }
      });
      recEditRow.append(recInp, recSave);
      recCard.append(recEditRow, recErr);
    }

    // Card 2: Tong NET
    const netCard = doc.createElement('div');
    netCard.className = 'ops-kpi-card';
    const netLbl = doc.createElement('div');
    netLbl.className = 'ops-kpi-label';
    netLbl.textContent = 'Tổng NET';
    const netVal = doc.createElement('div');
    netVal.className = 'ops-kpi-value';
    netCard.append(netLbl, netVal);

    // Card 3: Loi nhuan don
    const profitCard = doc.createElement('div');
    profitCard.className = 'ops-kpi-card';
    const profitLbl = doc.createElement('div');
    profitLbl.className = 'ops-kpi-label';
    profitLbl.textContent = 'Lợi nhuận đơn';
    const profitVal = doc.createElement('div');
    profitVal.className = 'ops-kpi-value';
    profitCard.append(profitLbl, profitVal);

    kpiGrid.append(recCard, netCard, profitCard);

    const formula = doc.createElement('p');
    formula.className = 'ops-kpi-formula';
    formula.textContent = 'Lợi nhuận đơn = Tổng thu − Tổng NET';

    // v6.8.6 (#7) + v6.8.7 fix: Còn phải thu (trừ customerRefundPaid đồng bộ opsSchema.js) + nút QR thanh toán
    const actualReceivedInit = Math.max(0, Math.round(Number(order.actualReceived) || 0));
    const remainingInit = computeOrderRemainingReceivable(order, calc.totalReceivable);
    const recStrip = doc.createElement('div');
    recStrip.className = 'ops-kpi-receivable-strip';
    recStrip.setAttribute('data-ops-receivable-strip', 'true');

    const recMetrics = doc.createElement('div');
    recMetrics.className = 'ops-kpi-receivable-metrics';

    const paidBox = doc.createElement('div');
    paidBox.className = 'ops-kpi-rec-item';
    const paidLbl = doc.createElement('span');
    paidLbl.className = 'ops-kpi-rec-lbl';
    paidLbl.textContent = 'Thực thu';
    const paidVal = doc.createElement('span');
    paidVal.className = 'ops-kpi-rec-val';
    paidVal.textContent = formatVnd(actualReceivedInit);
    paidBox.append(paidLbl, paidVal);

    const remBox = doc.createElement('div');
    remBox.className = 'ops-kpi-rec-item';
    const remLbl = doc.createElement('span');
    remLbl.className = 'ops-kpi-rec-lbl';
    remLbl.textContent = 'Còn phải thu';
    const remVal = doc.createElement('span');
    remVal.className = `ops-kpi-rec-val ${remainingInit > 0 ? 'is-due' : 'is-settled'}`;
    remVal.setAttribute('data-ops-remaining-receivable', 'true');
    remVal.textContent = formatVnd(remainingInit);
    remBox.append(remLbl, remVal);

    recMetrics.append(paidBox, remBox);

    if (Number(order.customerRefundRemaining) > 0) {
      const refBadge = doc.createElement('span');
      refBadge.className = 'ops-kpi-rec-refund';
      refBadge.textContent = `Cần hoàn khách: ${formatVnd(order.customerRefundRemaining)}`;
      recMetrics.appendChild(refBadge);
    }

    recStrip.appendChild(recMetrics);

    let qrBtn = null;
    if (canShowPaymentQr()) {
      qrBtn = doc.createElement('button');
      qrBtn.type = 'button';
      qrBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
      qrBtn.setAttribute('data-action', 'open-payment-qr');
      qrBtn.textContent = 'QR thanh toán';
      qrBtn.disabled = remainingInit <= 0;
      qrBtn.title = remainingInit > 0
        ? `Tạo mã QR thanh toán cho đơn ${order.orderCode}`
        : 'Đơn đã thu đủ tiền';
      qrBtn.addEventListener('click', async () => {
        const curCalc = computeOrderLive(order, items);
        const curRem = computeOrderRemainingReceivable(order, curCalc.totalReceivable);
        if (curRem <= 0) {
          ctx.onToast?.('Đơn hàng đã thu đủ tiền.', 'info');
          return;
        }
        qrBtn.disabled = true;
        try {
          const { openOrderPaymentQrModal } = await import('../../utils/OpsVietQr.js');
          if (destroyed) return;
          const dataEnv = String(ctx?.bootstrap?.config?.activeDataEnv || order.dataEnv || 'pilot').toLowerCase();
          const bankAccounts = ctx?.bootstrap?.config?.financeLiveConfig?.bankAccounts
            || ctx?.bootstrap?.financeLiveConfig?.bankAccounts
            || [];
          openOrderPaymentQrModal({
            order: {
              ...order,
              totalReceivable: curCalc.totalReceivable,
              actualReceived: Math.max(0, Math.round(Number(order.actualReceived) || 0)),
              remainingReceivable: curRem
            },
            dataEnv,
            bankAccounts,
            doc,
            onToast: ctx.onToast
          });
        } catch (err) {
          ctx.onToast?.(err?.message || 'Không thể mở hộp thoại QR thanh toán.', 'error');
        } finally {
          if (!destroyed) qrBtn.disabled = computeOrderRemainingReceivable(order, computeOrderLive(order, items).totalReceivable) <= 0;
        }
      });
      recStrip.appendChild(qrBtn);
    }

    kpiPanel.append(kpiGrid, formula, recStrip);

    // Missing NET amber warning box (never show fake profit)
    const missingBox = doc.createElement('div');
    missingBox.className = 'ops-alert ops-alert-amber';
    missingBox.style.marginTop = '10px';
    missingBox.style.marginBottom = '0';
    const missingTitle = doc.createElement('strong');
    missingTitle.textContent = 'Chưa đủ dữ liệu NET để tính lợi nhuận đơn (không tính là 0đ, không hiển thị lãi giả):';
    const missingList = doc.createElement('ul');
    missingList.className = 'ops-alert-list';
    missingBox.append(missingTitle, missingList);
    kpiPanel.appendChild(missingBox);

    kpiRefs = { recVal, remVal, qrBtn, netVal, profitCard, profitVal, missingBox, missingList };
    wrap.appendChild(kpiPanel);

    // v6.8.6 (#7, #28): Cụm Chứng từ liên kết (PTC / PT / PC / ADJ — ẩn PC với Sales)
    const linkedVouchersSlot = doc.createElement('div');
    linkedVouchersSlot.className = 'ops-linked-vouchers-slot';
    linkedVouchersSlotRef = linkedVouchersSlot;
    wrap.appendChild(linkedVouchersSlot);
    renderLinkedVouchersSlot();

    // UNC Alerts banner if any
    if (uncAlerts.length) {
      const alertEl = doc.createElement('div');
      alertEl.className = 'ops-alert ops-alert-amber';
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
      wrap.appendChild(alertEl);
    }

    // 3. Service Cards Section Header
    const svcSecHead = doc.createElement('div');
    svcSecHead.className = 'ops-svc-section-head';
    const svcHeading = doc.createElement('h2');
    svcHeading.className = 'ops-section-title';
    svcHeading.textContent = 'Dịch vụ trong đơn';

    const syncRepliesBtn = doc.createElement('button');
    syncRepliesBtn.type = 'button';
    syncRepliesBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
    syncRepliesBtn.textContent = 'Đồng bộ phản hồi email';
    syncRepliesBtn.addEventListener('click', async () => {
      syncRepliesBtn.disabled = true;
      syncRepliesBtn.textContent = 'Đang kiểm tra...';
      try {
        await ctx.client.syncSupplierReplies({ orderCode: order.orderCode });
        ctx.onToast('Đã đồng bộ phản hồi email từ nhà cung cấp.', 'success');
        await fetchDetail();
      } catch (err) {
        ctx.onToast(err?.message || 'Chưa kết nối đồng bộ hộp thư.', 'warn');
        syncRepliesBtn.disabled = false;
        syncRepliesBtn.textContent = 'Đồng bộ phản hồi email';
      }
    });
    svcSecHead.append(svcHeading, syncRepliesBtn);
    wrap.appendChild(svcSecHead);

    // Top Summary Bar (Mobile Muc 08: "X dịch vụ · Y thiếu NET · Z chờ CODE")
    const summaryCounts = computeServiceSummaryCounts();
    const svcSummaryBar = doc.createElement('div');
    svcSummaryBar.className = 'ops-svc-summary-bar';
    svcSummaryBar.setAttribute('data-ops-svc-summary', 'true');
    svcSummaryBar.textContent = `${summaryCounts.totalServices} dịch vụ \u00b7 ${summaryCounts.missingNetItems} thiếu NET \u00b7 ${summaryCounts.waitingCodeItems} chờ CODE`;
    svcSummaryBarRef = svcSummaryBar;
    wrap.appendChild(svcSummaryBar);

    // 4. Vertical list of Service Cards (Mobile <=767px collapsed by default; Desktop expanded)
    const svcList = doc.createElement('div');
    svcList.className = 'ops-svc-list';
    items.forEach((item, idx) => {
      svcList.appendChild(buildServiceCard(item, idx, isReadOnly));
    });
    wrap.appendChild(svcList);

    // 5. Order-level "+ Them dich vu" button
    if (!isReadOnly) {
      const addSvcRow = doc.createElement('div');
      addSvcRow.className = 'ops-add-svc-row';
      const addSvcBtn = doc.createElement('button');
      addSvcBtn.type = 'button';
      addSvcBtn.className = 'ops-pill-btn';
      addSvcBtn.textContent = '+ Thêm dịch vụ';
      addSvcBtn.addEventListener('click', () => openAddServiceModal());
      addSvcRow.appendChild(addSvcBtn);
      wrap.appendChild(addSvcRow);
    }

    // 6. Pending Delete Request alert for Accountant/Admin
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

    // 7. Bottom Order Actions: 1-1 VAT Request + Delete Request / Confirm Soft-Delete RBAC
    const footerActions = doc.createElement('div');
    footerActions.className = 'ops-detail-footer-actions';

    if (order.status !== 'cancelled' && order.status !== 'deleted' && order.isDeleted !== true) {
      const vatBtn = doc.createElement('button');
      vatBtn.type = 'button';
      vatBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      vatBtn.setAttribute('data-action', 'request-vat');
      vatBtn.textContent = order.invoiceStatus === 'issued'
        ? `Xem hóa đơn VAT${order.invoiceNumber ? ` (${order.invoiceNumber})` : ''}`
        : 'Yêu cầu xuất VAT';
      vatBtn.addEventListener('click', () => {
        if (typeof ctx.navigate === 'function') {
          ctx.navigate('invoices', { orderCode: order.orderCode });
        }
      });
      footerActions.appendChild(vatBtn);
    }

    const actor = ctx.actor || ctx.bootstrap?.actor || {};
    const isOwnerSales = String(order.salesEmail || '').toLowerCase() === String(actor.email || '').toLowerCase();
    if (canDeleteOrderActor()) {
      const delBtn = doc.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'ops-btn ops-btn-danger-soft ops-btn-sm';
      delBtn.setAttribute('data-action', 'confirm-delete-order');
      delBtn.textContent = 'Xóa mềm đơn hàng';
      delBtn.addEventListener('click', () => openDeleteOrderModal('confirm'));
      footerActions.appendChild(delBtn);
    } else if (!isReadOnly && (isOwnerSales || actor.isManager)) {
      const reqDelBtn = doc.createElement('button');
      reqDelBtn.type = 'button';
      reqDelBtn.className = 'ops-btn ops-btn-danger-soft ops-btn-sm';
      reqDelBtn.setAttribute('data-action', 'request-delete-order');
      reqDelBtn.disabled = order.deleteRequested === true;
      reqDelBtn.textContent = order.deleteRequested === true ? 'Đã gửi yêu cầu xóa' : 'Yêu cầu xóa đơn';
      reqDelBtn.addEventListener('click', () => openDeleteOrderModal('request'));
      footerActions.appendChild(reqDelBtn);
    }

    if (footerActions.childNodes.length > 0) {
      wrap.appendChild(footerActions);
    }

    refreshLiveNumbers();
  }

  function buildServiceCard(item, idx, isLocked) {
    const isExpanded = !isMobileLayout || expandedItemIds.has(item.itemId);
    const card = doc.createElement('section');
    card.className = `ops-svc-card${item.itemStatus === 'cancelled' ? ' is-cancelled' : ''}${isExpanded ? ' is-expanded' : ' is-collapsed'}`;
    card.setAttribute('data-item-id', item.itemId);
    card.setAttribute('data-card-expanded', isExpanded ? 'true' : 'false');

    const isHotel = String(item.serviceType || 'hotel').toLowerCase() === 'hotel';
    const hasStructuredLines = isHotel || (Array.isArray(item.roomLines) && item.roomLines.length > 0) || (Array.isArray(item.surcharges) && item.surcharges.length > 0);
    const numStr = String(idx + 1).padStart(2, '0');
    const st = String(item.itemStatus || 'draft_unsent');
    const nights = Math.max(1, Number(item.nights) || diffCalendarNights(item.checkIn, item.checkOut) || 1);
    const finSummary = computeItemLive(item);

    // Card Header: "01 An Hai Riverside" + Email button + Mobile Edit & '...' menu
    const head = doc.createElement('div');
    head.className = 'ops-svc-head';

    const titleGroup = doc.createElement('div');
    titleGroup.className = 'ops-svc-title-group';

    const titleLine = doc.createElement('div');
    titleLine.className = 'ops-svc-title-line';
    const numEl = doc.createElement('span');
    numEl.className = 'ops-svc-num';
    numEl.textContent = numStr;
    const nameEl = doc.createElement('span');
    nameEl.className = 'ops-svc-name';
    nameEl.textContent = item.supplierName || item.title || 'Dịch vụ';
    const statusBadge = doc.createElement('span');
    statusBadge.className = `ops-status-badge ops-status-${st}`;
    statusBadge.textContent = STATUS_LABELS[st] || st;
    titleLine.append(numEl, nameEl, statusBadge);

    if (!isLocked && st !== 'cancelled' && isExpanded) {
      const editSupBtn = doc.createElement('button');
      editSupBtn.type = 'button';
      editSupBtn.className = 'ops-code-edit-btn';
      editSupBtn.setAttribute('data-action', 'edit-item-supplier');
      editSupBtn.textContent = 'Đổi NCC';
      editSupBtn.addEventListener('click', () => openChangeSupplierModal(item));
      titleLine.appendChild(editSupBtn);
    }

    // Meta row: date · nights · CODE + Nhap/Sua CODE button
    const metaRow = doc.createElement('div');
    metaRow.className = 'ops-svc-meta';
    const dateTxt = formatDateRangeShort(item.checkIn, item.checkOut);
    if (dateTxt) {
      const dSpan = doc.createElement('span');
      dSpan.textContent = isHotel ? `${dateTxt} \u00b7 ${nights} đêm` : dateTxt;
      metaRow.appendChild(dSpan);
    }

    const codeSpan = doc.createElement('span');
    codeSpan.className = `ops-code-pill${item.supplierCodeRef ? ' is-set' : ''}`;
    codeSpan.textContent = item.supplierCodeRef ? `CODE ${item.supplierCodeRef}` : 'Chưa có CODE';
    metaRow.appendChild(codeSpan);

    if (!isLocked && st !== 'cancelled' && isExpanded) {
      const codeEditBtn = doc.createElement('button');
      codeEditBtn.type = 'button';
      codeEditBtn.className = 'ops-code-edit-btn';
      codeEditBtn.textContent = item.supplierCodeRef ? 'Sửa CODE' : 'Nhập CODE';
      codeEditBtn.addEventListener('click', () => {
        if (openCodeEditorIds.has(item.itemId)) openCodeEditorIds.delete(item.itemId);
        else openCodeEditorIds.add(item.itemId);
        renderAll();
      });
      metaRow.appendChild(codeEditBtn);
    }

    if (item.supplierCodeUpdatedBy && isExpanded) {
      const whoSpan = doc.createElement('span');
      whoSpan.style.fontSize = '11.5px';
      whoSpan.textContent = `(${item.supplierCodeUpdatedBy})`;
      metaRow.appendChild(whoSpan);
    }

    titleGroup.append(titleLine, metaRow);

    const headActions = doc.createElement('div');
    headActions.className = 'ops-svc-head-actions';

    // Per-item Preview Email button — ALWAYS visible (both collapsed and expanded)
    const emailBtn = doc.createElement('button');
    emailBtn.type = 'button';
    let emailLabel = 'Gửi email';
    let emailClass = 'ops-pill-btn';
    let emailMode = 'compose';
    if (st === 'send_error') {
      emailLabel = 'Gửi lại';
      emailClass = 'ops-pill-btn is-error';
    } else if (st === 'waiting_supplier' || st === 'confirmed' || st === 'completed') {
      emailLabel = 'Xem email';
      emailClass = 'ops-pill-btn is-sent';
      emailMode = 'thread';
    }
    emailBtn.className = emailClass;
    emailBtn.textContent = emailLabel;
    emailBtn.disabled = st === 'cancelled';
    emailBtn.addEventListener('click', () => {
      ctx.onOpenEmailPreview({
        orderCode: order.orderCode,
        itemId: item.itemId,
        itemStatus: st,
        mode: emailMode,
        customNote: item.supplierNote || ''
      });
    });
    headActions.appendChild(emailBtn);

    // Mobile Edit / Collapse toggle button (strictly isolated by item.itemId)
    if (isMobileLayout) {
      if (!isExpanded && !isLocked && st !== 'cancelled') {
        const editCardBtn = doc.createElement('button');
        editCardBtn.type = 'button';
        editCardBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
        editCardBtn.setAttribute('data-action', 'expand-item');
        editCardBtn.setAttribute('data-item-id', item.itemId);
        editCardBtn.textContent = 'Sửa';
        editCardBtn.addEventListener('click', () => {
          expandedItemIds.add(item.itemId);
          renderAll();
        });
        headActions.appendChild(editCardBtn);
      } else if (isExpanded) {
        const collapseBtn = doc.createElement('button');
        collapseBtn.type = 'button';
        collapseBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
        collapseBtn.setAttribute('data-action', 'collapse-item');
        collapseBtn.textContent = 'Thu gọn';
        collapseBtn.addEventListener('click', () => {
          expandedItemIds.delete(item.itemId);
          renderAll();
        });
        headActions.appendChild(collapseBtn);
      }

      // Mobile '...' menu for UNC & #HUY by role
      const menuWrap = doc.createElement('div');
      menuWrap.className = 'tt-ol-more-wrap';
      const moreBtn = doc.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'tt-ol-more-btn';
      moreBtn.setAttribute('aria-label', `Thao tác dịch vụ ${item.supplierName || numStr}`);
      moreBtn.appendChild(createDetailSvgIcon(doc, 'more'));
      moreBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const same = openCardMenuEl && openCardMenuEl.getAttribute('data-card-menu') === item.itemId;
        closeCardMenu();
        if (same) return;
        const menu = doc.createElement('div');
        menu.className = 'tt-ol-action-menu';
        menu.setAttribute('role', 'menu');
        menu.setAttribute('data-card-menu', item.itemId);

        const uncCount = Array.isArray(item.uncFiles) ? item.uncFiles.length : 0;
        const uncItemBtn = doc.createElement('button');
        uncItemBtn.type = 'button';
        uncItemBtn.className = 'tt-ol-action-item';
        uncItemBtn.textContent = `Chứng từ UNC (${uncCount})`;
        uncItemBtn.addEventListener('click', () => {
          closeCardMenu();
          expandedItemIds.add(item.itemId);
          openUncItemIds.add(item.itemId);
          renderAll();
        });
        menu.appendChild(uncItemBtn);

        if (!isLocked && st !== 'cancelled') {
          const codeMenuBtn = doc.createElement('button');
          codeMenuBtn.type = 'button';
          codeMenuBtn.className = 'tt-ol-action-item';
          codeMenuBtn.textContent = item.supplierCodeRef ? 'Sửa CODE NCC' : 'Nhập CODE NCC';
          codeMenuBtn.addEventListener('click', () => {
            closeCardMenu();
            expandedItemIds.add(item.itemId);
            openCodeEditorIds.add(item.itemId);
            renderAll();
          });
          menu.appendChild(codeMenuBtn);

          const cancelMenuBtn = doc.createElement('button');
          cancelMenuBtn.type = 'button';
          cancelMenuBtn.className = 'tt-ol-action-item is-danger';
          cancelMenuBtn.textContent = 'Yêu cầu hủy (#HUY)';
          cancelMenuBtn.addEventListener('click', () => {
            closeCardMenu();
            openCancelRequestModal(item);
          });
          menu.appendChild(cancelMenuBtn);
        }

        menuWrap.appendChild(menu);
        openCardMenuEl = menu;
      });
      menuWrap.appendChild(moreBtn);
      headActions.appendChild(menuWrap);
    }

    head.append(titleGroup, headActions);
    card.appendChild(head);

    // Mobile Collapsed Summary View (Muc 08) — renders compact summary without opening edit inputs
    if (!isExpanded) {
      const collapsedBody = doc.createElement('div');
      collapsedBody.className = 'ops-svc-collapsed-body';

      const roomLinesArr = Array.isArray(item.roomLines) ? item.roomLines : [];
      const surchargesArr = Array.isArray(item.surcharges) ? item.surcharges : [];
      const mainRoomName = roomLinesArr[0]?.roomName || roomLinesArr[0]?.label || item.roomSummary || item.title || '';
      if (mainRoomName) {
        const roomEl = doc.createElement('div');
        roomEl.className = 'ops-svc-collapsed-room';
        roomEl.textContent = roomLinesArr.length > 1
          ? `${mainRoomName} (+${roomLinesArr.length - 1} hạng phòng)`
          : mainRoomName;
        collapsedBody.appendChild(roomEl);
      }

      const row1 = doc.createElement('div');
      row1.className = 'ops-svc-collapsed-row';
      const totalRoomsCount = roomLinesArr.reduce((s, r) => s + Math.max(0, Number(r.qty ?? 1) || 0), 0) || Number(item.roomsCount || 0);
      const qtySummary = isHotel
        ? `${totalRoomsCount || 1} phòng \u00b7 ${nights} đêm`
        : (item.paxSummary || '1 dịch vụ');
      const qtyEl = doc.createElement('span');
      qtyEl.textContent = qtySummary;

      const netEl = doc.createElement('span');
      netEl.className = `ops-svc-collapsed-net${finSummary.hasCompleteNet ? '' : ' is-missing'}`;
      netEl.textContent = finSummary.hasCompleteNet ? `NET: ${formatVnd(finSummary.itemNetTotal)}` : 'Thiếu NET';
      itemNetRefs.set(item.itemId, netEl);

      row1.append(qtyEl, netEl);
      collapsedBody.appendChild(row1);

      if (surchargesArr.length > 0) {
        let scTotal = 0;
        let scMissing = false;
        for (const sc of surchargesArr) {
          const norm = normalizeNetStatus(sc.unitNet, sc.netStatus);
          if (norm.netStatus === 'missing') scMissing = true;
          else scTotal += Math.round(norm.unitNet * Math.max(0, Number(sc.qty ?? 1) || 0) * Math.max(1, Number(sc.nights ?? 1) || 1));
        }
        const scRow = doc.createElement('div');
        scRow.className = 'ops-svc-collapsed-row';
        scRow.textContent = scMissing
          ? `Phụ thu (${surchargesArr.length}): Thiếu NET`
          : `Phụ thu (${surchargesArr.length}): ${formatVnd(scTotal)}`;
        collapsedBody.appendChild(scRow);
      }

      card.appendChild(collapsedBody);
      return card;
    }

    // Inline CODE Editor (toggled by Nhap/Sua CODE)
    if (openCodeEditorIds.has(item.itemId) && !isLocked) {
      const codeRow = doc.createElement('div');
      codeRow.className = 'ops-code-editor-row';
      const codeInp = doc.createElement('input');
      codeInp.type = 'text';
      codeInp.className = 'ops-input';
      codeInp.placeholder = 'Nhập CODE xác nhận từ NCC (VD: AH-6201)';
      codeInp.value = item.supplierCodeRef || '';
      const saveCodeBtn = doc.createElement('button');
      saveCodeBtn.type = 'button';
      saveCodeBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
      saveCodeBtn.textContent = 'Lưu CODE';
      const cancelCodeBtn = doc.createElement('button');
      cancelCodeBtn.type = 'button';
      cancelCodeBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
      cancelCodeBtn.textContent = 'Đóng';

      cancelCodeBtn.addEventListener('click', () => {
        openCodeEditorIds.delete(item.itemId);
        renderAll();
      });
      saveCodeBtn.addEventListener('click', async () => {
        const val = codeInp.value.trim().toUpperCase();
        saveCodeBtn.disabled = true;
        try {
          await ctx.client.setItemSupplierCode(order.orderCode, item.itemId, val, { source: 'manual' });
          openCodeEditorIds.delete(item.itemId);
          ctx.onToast(val ? `Đã cập nhật CODE ${val}.` : 'Đã xóa CODE.', 'success');
          await fetchDetail();
        } catch (err) {
          ctx.onToast(err?.message || 'Không thể lưu CODE.', 'error');
          saveCodeBtn.disabled = false;
        }
      });
      codeRow.append(codeInp, saveCodeBtn, cancelCodeBtn);
      card.appendChild(codeRow);
    }

    // AI CODE Suggestion Banner (1-tap Accept / Dismiss, never auto-overwrites manual CODE)
    const aiSug = item.emailCodeSuggestion;
    const sugStatus = String(aiSug?.status || item.supplierCodeSuggestionStatus || '').toLowerCase();
    const aiCandidates = Array.isArray(aiSug?.candidates)
      ? aiSug.candidates
      : (aiSug?.bestCode ? [aiSug.bestCode] : (item.suggestedSupplierCode ? [item.suggestedSupplierCode] : []));
    if (aiCandidates.length > 0 && sugStatus !== 'dismissed' && sugStatus !== 'accepted' && !dismissedAiIds.has(item.itemId) && !isLocked) {
      const isConflict = aiSug?.conflictWithManual === true || (item.supplierCodeRef && !aiCandidates.includes(item.supplierCodeRef));
      const aiBanner = doc.createElement('div');
      aiBanner.className = `ops-ai-code-banner${isConflict ? ' is-conflict' : ''}`;
      const aiText = doc.createElement('div');
      const strong = doc.createElement('strong');
      strong.textContent = isConflict
        ? 'Gợi ý CODE từ email khác với CODE hiện tại (chưa tự ghi đè): '
        : 'Gợi ý CODE từ email xác nhận NCC: ';
      aiText.append(strong, doc.createTextNode(aiCandidates.join(', ')));
      if (aiSug?.sourceSubject) {
        const srcEl = doc.createElement('div');
        srcEl.style.fontSize = '11.5px';
        srcEl.style.marginTop = '2px';
        srcEl.textContent = `Nguồn thư: ${aiSug.sourceSubject}`;
        aiText.appendChild(srcEl);
      }

      const aiActions = doc.createElement('div');
      aiActions.className = 'ops-ai-code-actions';
      for (const cand of aiCandidates.slice(0, 3)) {
        const acceptBtn = doc.createElement('button');
        acceptBtn.type = 'button';
        acceptBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
        acceptBtn.textContent = aiCandidates.length > 1 ? `Chọn ${cand}` : `Chấp nhận ${cand}`;
        acceptBtn.addEventListener('click', async () => {
          acceptBtn.disabled = true;
          try {
            await ctx.client.setItemSupplierCode(order.orderCode, item.itemId, cand, {
              mode: 'accept_suggestion',
              source: 'ai_accepted',
              emailMessageId: aiSug?.sourceMessageId || ''
            });
            dismissedAiIds.add(item.itemId);
            ctx.onToast(`Đã chấp nhận CODE ${cand}.`, 'success');
            await fetchDetail();
          } catch (err) {
            ctx.onToast(err?.message || 'Không thể lưu CODE gợi ý.', 'error');
            acceptBtn.disabled = false;
          }
        });
        aiActions.appendChild(acceptBtn);
      }
      const dismissBtn = doc.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
      dismissBtn.textContent = 'Bỏ qua';
      dismissBtn.addEventListener('click', async () => {
        dismissBtn.disabled = true;
        dismissedAiIds.add(item.itemId);
        try {
          await ctx.client.setItemSupplierCode(order.orderCode, item.itemId, '', {
            mode: 'dismiss_suggestion'
          });
        } catch {}
        renderAll();
      });
      aiActions.appendChild(dismissBtn);

      aiBanner.append(aiText, aiActions);
      card.appendChild(aiBanner);
    }

    // Pending cancel history indicator
    const cancelHist = Array.isArray(item.cancelHistory) ? item.cancelHistory : [];
    if (cancelHist.length && st !== 'cancelled') {
      const lastReq = cancelHist[cancelHist.length - 1];
      const cancelBar = doc.createElement('div');
      cancelBar.className = 'ops-alert ops-alert-amber';
      cancelBar.style.marginBottom = '0';
      const cText = doc.createElement('div');
      cText.innerHTML = `<strong>Đã gửi yêu cầu hủy (#HUY):</strong> ${lastReq.reason || 'Đang chờ Điều hành / Kế toán xác minh phí & xác nhận hủy.'}`;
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
      card.appendChild(cancelBar);
    }

    // Structured hotel/lines layout (Img 03 & 04) vs Compact non-hotel card ("02 Xe don san bay")
    if (hasStructuredLines) {
      // 3 Pax inputs: Nguoi lon | Tre em | Em be + 1 compact "Tuoi be" input (#2) ONLY when children > 0
      const paxGrid = doc.createElement('div');
      paxGrid.className = 'ops-pax-grid';
      const paxDefs = [
        { key: 'adults', label: 'Người lớn' },
        { key: 'children', label: 'Trẻ em' },
        { key: 'infants', label: 'Em bé' }
      ];
      let childAgesWrapRef = null;
      let syncItemChildAgesHint = () => {};
      for (const pd of paxDefs) {
        const pBox = doc.createElement('div');
        pBox.className = 'ops-pax-box';
        const l = doc.createElement('label');
        l.textContent = pd.label;
        const inp = doc.createElement('input');
        inp.type = 'number';
        inp.min = '0';
        inp.max = '999';
        inp.disabled = isLocked || st === 'cancelled';
        inp.value = String(Math.max(0, Number(item[pd.key]) || 0));
        inp.addEventListener('input', () => {
          item[pd.key] = Math.max(0, Math.floor(Number(inp.value) || 0));
          if (pd.key === 'children' && childAgesWrapRef) {
            const hasKids = item.children > 0;
            childAgesWrapRef.hidden = !hasKids;
            if (!hasKids) item.childAgesText = '';
            syncItemChildAgesHint();
          }
          markDirty(item.itemId, saveBtn);
        });
        pBox.append(l, inp);
        paxGrid.appendChild(pBox);
      }
      card.appendChild(paxGrid);

      // Single compact "Tuoi be" input (#2): empty stays "" (NEVER becomes "0"), hidden when children === 0
      const initChildAges = normalizeChildAgesText(item.childAgesText ?? item.childAges ?? '');
      item.childAgesText = Number(item.children) > 0 ? initChildAges : '';
      const childAgesWrap = doc.createElement('div');
      childAgesWrap.className = 'ops-field';
      childAgesWrap.setAttribute('data-item-child-ages', item.itemId);
      childAgesWrap.style.marginTop = '6px';
      childAgesWrap.hidden = !(Number(item.children) > 0);
      childAgesWrapRef = childAgesWrap;

      const childAgesLbl = doc.createElement('label');
      childAgesLbl.className = 'ops-label';
      childAgesLbl.textContent = 'Tuổi bé (không bắt buộc)';
      const childAgesInp = doc.createElement('input');
      childAgesInp.type = 'text';
      childAgesInp.className = 'ops-input';
      childAgesInp.setAttribute('data-field', 'childAgesText');
      childAgesInp.placeholder = 'VD: 0,4';
      childAgesInp.disabled = isLocked || st === 'cancelled';
      childAgesInp.value = item.childAgesText;
      const childAgesHint = doc.createElement('p');
      childAgesHint.className = 'ops-help';

      syncItemChildAgesHint = () => {
        const raw = childAgesInp.value.trim();
        if (!raw) {
          childAgesHint.textContent = 'Để trống nếu chưa rõ (0 = dưới 1 tuổi); tách biệt với Em bé.';
          return;
        }
        const fmt = formatChildAgesForEmail(raw);
        childAgesHint.textContent = fmt ? `Email: ${fmt}` : 'Nhập tuổi 0–17 cách nhau dấu phẩy (VD: 0,4).';
      };
      childAgesInp.addEventListener('input', () => {
        const raw = childAgesInp.value.trim();
        item.childAgesText = raw ? normalizeChildAgesText(raw) : '';
        syncItemChildAgesHint();
        markDirty(item.itemId, saveBtn);
      });
      childAgesInp.addEventListener('blur', () => {
        const raw = childAgesInp.value.trim();
        const norm = raw ? normalizeChildAgesText(raw) : '';
        item.childAgesText = norm;
        childAgesInp.value = norm;
        syncItemChildAgesHint();
      });
      syncItemChildAgesHint();
      childAgesWrap.append(childAgesLbl, childAgesInp, childAgesHint);
      card.appendChild(childAgesWrap);

      // Lines container (Desktop table + Mobile cards via CSS Grid)
      const linesWrap = doc.createElement('div');
      linesWrap.className = 'ops-lines-wrap';

      const deskHead = doc.createElement('div');
      deskHead.className = 'ops-lines-header';
      deskHead.innerHTML = '<span>Hạng phòng / Phụ thu</span><span>Số lượng</span><span>Số đêm</span><span>Đơn giá NET (đ)</span><span class="is-right">Thành tiền</span><span></span>';
      linesWrap.appendChild(deskHead);

      if (!Array.isArray(item.roomLines)) item.roomLines = [];
      if (!Array.isArray(item.surcharges)) item.surcharges = [];

      // Attach live hotel room type options via ctx.getHotelRoomTypes (fallback resolveHotelRoomTypeOptions)
      let roomDatalistId = '';
      let roomOptions = [];
      if (isHotel) {
        roomOptions = getCachedRoomOptionsForItem(item);
        ensureItemRoomOptionsLoaded(item);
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
          kind: 'room',
          isHotel,
          roomOptions,
          roomDatalistId,
          onRemove: () => {
            item.roomLines.splice(lIdx, 1);
            dirtyItemIds.add(item.itemId);
            renderAll();
          },
          isLocked: isLocked || st === 'cancelled',
          onDirty: () => markDirty(item.itemId, saveBtn),
          onRequestRerender: () => renderAll()
        }));
      });

      item.surcharges.forEach((sc, sIdx) => {
        linesWrap.appendChild(buildEditableLineRow({
          item,
          line: sc,
          kind: 'surcharge',
          onRemove: () => {
            item.surcharges.splice(sIdx, 1);
            dirtyItemIds.add(item.itemId);
            renderAll();
          },
          isLocked: isLocked || st === 'cancelled',
          onDirty: () => markDirty(item.itemId, saveBtn)
        }));
      });

      card.appendChild(linesWrap);

      // Inline "+ Them phu thu" searchable catalog picker (scoped to THIS card's itemId)
      if (openSurchargePickerIds.has(item.itemId) && !isLocked && st !== 'cancelled') {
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
        pClose.textContent = 'Đóng';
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
          const scVndCtrl = bindVndMoneyInput(netInp, {
            allowEmpty: true,
            errorEl: netErr,
            onValidChange: () => { draft.netRaw = netInp.value; },
            onError: () => { draft.netRaw = netInp.value; }
          });
          vndControllers.push(scVndCtrl);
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
            const parsedNet = parseOptionalNetInput(netInp.value || '');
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
        card.appendChild(picker);
      }

      // Subtotal bar: "+ Them phu thu" | "+ Them hang phong" ---- "NET khach san: 13.000.000d"
      const subBar = doc.createElement('div');
      subBar.className = 'ops-svc-subtotal-bar';

      const subLeft = doc.createElement('div');
      subLeft.className = 'ops-svc-subtotal-left';
      if (!isLocked && st !== 'cancelled') {
        const addScBtn = doc.createElement('button');
        addScBtn.type = 'button';
        addScBtn.className = 'ops-pill-btn';
        addScBtn.textContent = '+ Thêm phụ thu';
        addScBtn.addEventListener('click', () => {
          if (openSurchargePickerIds.has(item.itemId)) openSurchargePickerIds.delete(item.itemId);
          else openSurchargePickerIds.add(item.itemId);
          renderAll();
        });
        subLeft.appendChild(addScBtn);

        const addRoomBtn = doc.createElement('button');
        addRoomBtn.type = 'button';
        addRoomBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
        addRoomBtn.textContent = '+ Thêm hạng phòng';
        addRoomBtn.addEventListener('click', () => {
          item.roomLines.push({
            roomName: '',
            qty: 1,
            nights,
            bedType: '',
            hasExtraBed: false,
            extraBedQty: 0,
            isManualRoom: false,
            manualRoomReason: '',
            unitNet: null,
            netStatus: 'missing'
          });
          dirtyItemIds.add(item.itemId);
          renderAll();
        });
        subLeft.appendChild(addRoomBtn);
      }

      const subRight = doc.createElement('div');
      subRight.className = 'ops-svc-subtotal-right';
      const netLbl = doc.createElement('span');
      netLbl.className = 'ops-svc-net-lbl';
      netLbl.textContent = isHotel ? 'NET khách sạn' : 'Tổng NET dịch vụ';
      const netValEl = doc.createElement('span');
      netValEl.className = 'ops-svc-net-val';
      itemNetRefs.set(item.itemId, netValEl);
      subRight.append(netLbl, netValEl);

      subBar.append(subLeft, subRight);
      card.appendChild(subBar);
    } else {
      // Compact non-hotel card (matches Img 03 & 04 "02 Xe don san bay")
      const nonHotelRow = doc.createElement('div');
      nonHotelRow.className = 'ops-nonhotel-net-row';

      const descSpan = doc.createElement('span');
      descSpan.textContent = item.roomSummary || item.description || 'Dịch vụ bổ sung';
      nonHotelRow.appendChild(descSpan);

      const netLabel = doc.createElement('span');
      netLabel.textContent = 'Chi phí NET (đ):';
      const netInp = doc.createElement('input');
      netInp.type = 'text';
      netInp.inputMode = 'numeric';
      netInp.className = 'ops-line-num-input';
      netInp.placeholder = 'Để trống = thiếu; 0 = miễn phí';
      netInp.disabled = isLocked || st === 'cancelled';
      const curNorm = normalizeNetStatus(item.netAmount ?? item.unitNet, item.netStatus);
      netInp.value = curNorm.netStatus === 'missing' ? '' : formatVndNumberDots(curNorm.unitNet);
      netInp.classList.toggle('is-missing', curNorm.netStatus === 'missing');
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
          markDirty(item.itemId, saveBtn);
          refreshLiveNumbers();
        },
        onError: () => {
          item.netAmount = null;
          item.unitNet = null;
          item.netStatus = 'missing';
          netInp.classList.add('is-missing');
          markDirty(item.itemId, saveBtn);
          refreshLiveNumbers();
        }
      });
      vndControllers.push(nonHotelVndCtrl);

      const netDisp = doc.createElement('strong');
      netDisp.style.color = '#111827';
      itemNetRefs.set(item.itemId, netDisp);

      nonHotelRow.append(netLabel, netInp, netDisp, netErr);
      card.appendChild(nonHotelRow);
    }

    // Card Tools & Save bar
    const toolsBar = doc.createElement('div');
    toolsBar.className = 'ops-svc-tools-bar';

    const leftTools = doc.createElement('div');
    leftTools.className = 'ops-svc-tools-group';

    const uncFiles = Array.isArray(item.uncFiles) ? item.uncFiles : [];
    if (!isMobileLayout) {
      const uncToggleBtn = doc.createElement('button');
      uncToggleBtn.type = 'button';
      uncToggleBtn.className = 'ops-btn ops-btn-neutral ops-btn-sm';
      uncToggleBtn.textContent = `Chứng từ UNC (${uncFiles.length})`;
      uncToggleBtn.addEventListener('click', () => {
        if (openUncItemIds.has(item.itemId)) openUncItemIds.delete(item.itemId);
        else openUncItemIds.add(item.itemId);
        renderAll();
      });
      leftTools.appendChild(uncToggleBtn);

      if (!isLocked && st !== 'cancelled') {
        const cancelBtn = doc.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'ops-btn ops-btn-danger-soft ops-btn-sm';
        cancelBtn.textContent = 'Yêu cầu hủy (#HUY)';
        cancelBtn.addEventListener('click', () => openCancelRequestModal(item));
        leftTools.appendChild(cancelBtn);
      }
    }

    const rightTools = doc.createElement('div');
    rightTools.className = 'ops-svc-tools-group';

    const saveBtn = doc.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = dirtyItemIds.has(item.itemId)
      ? 'ops-btn ops-btn-primary ops-btn-sm'
      : 'ops-btn ops-btn-outline ops-btn-sm';
    saveBtn.textContent = dirtyItemIds.has(item.itemId) ? 'Lưu thay đổi thẻ *' : 'Lưu thẻ';
    saveBtn.hidden = isLocked || st === 'cancelled';
    saveBtn.addEventListener('click', async () => {
      if (card.querySelector('.is-vnd-error')) {
        ctx.onToast('Vui lòng kiểm tra lại ô nhập tiền VND chưa đúng định dạng trước khi lưu.', 'error');
        return;
      }
      saveBtn.disabled = true;
      saveBtn.textContent = 'Đang lưu...';
      try {
        item.childAgesText = Number(item.children) > 0
          ? normalizeChildAgesText(item.childAgesText ?? item.childAges ?? '')
          : '';
        if (Array.isArray(item.roomLines)) {
          item.roomLines = item.roomLines.map((rl) => {
            const hasEb = Boolean(rl.hasExtraBed === true || Number(rl.extraBedQty || 0) > 0);
            return {
              ...rl,
              roomName: String(rl.roomName || rl.label || '').trim() || 'Hạng phòng tiêu chuẩn',
              label: String(rl.roomName || rl.label || '').trim() || 'Hạng phòng tiêu chuẩn',
              bedType: normalizeDetailBedType(rl.bedType || rl.bedPreference || ''),
              hasExtraBed: hasEb,
              extraBedQty: hasEb ? Math.max(1, Math.min(20, Math.floor(Number(rl.extraBedQty) || 1))) : 0,
              isManualRoom: Boolean(rl.isManualRoom === true || String(rl.manualRoomReason || '').trim()),
              manualRoomReason: String(rl.manualRoomReason || '').trim()
            };
          });
          if (isHotel && item.roomLines.length > 0) {
            item.roomsCount = Math.max(1, item.roomLines.reduce((s, r) => s + Math.max(1, Number(r.qty) || 1), 0));
            item.roomSummary = item.roomLines.map((r) => r.roomName).filter(Boolean).join(', ');
          }
        }
        await ctx.client.upsertOrderItem(order.orderCode, item);
        dirtyItemIds.delete(item.itemId);
        if (isMobileLayout) expandedItemIds.delete(item.itemId);
        ctx.onToast(`Đã lưu thẻ ${item.supplierName || item.itemId}.`, 'success');
        await fetchDetail();
      } catch (err) {
        ctx.onToast(err?.message || 'Không thể lưu thẻ dịch vụ.', 'error');
        saveBtn.disabled = false;
        saveBtn.textContent = 'Lưu thay đổi thẻ *';
      }
    });
    rightTools.appendChild(saveBtn);

    toolsBar.append(leftTools, rightTools);
    card.appendChild(toolsBar);

    // Private UNC section (expandable per card)
    if (openUncItemIds.has(item.itemId) || uncFiles.length > 0) {
      const uncBox = doc.createElement('div');
      uncBox.className = 'ops-unc-box';
      const uncHead = doc.createElement('div');
      uncHead.className = 'ops-unc-head';
      const uncTitle = doc.createElement('strong');
      uncTitle.style.fontSize = '12.5px';
      uncTitle.textContent = `Chứng từ UNC riêng tư (${uncFiles.length}) · Ảnh/PDF tối đa 4MB`;
      uncHead.appendChild(uncTitle);

      if (!isLocked) {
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
            const dataBase64 = await fileToBase64(f);
            await ctx.client.uploadUncFile({
              orderCode: order.orderCode,
              itemId: item.itemId,
              fileName: f.name,
              mimeType: f.type || 'application/octet-stream',
              dataBase64
            });
            openUncItemIds.add(item.itemId);
            ctx.onToast(`Đã tải lên chứng từ ${f.name}.`, 'success');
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

  function markDirty(itemId, saveBtn) {
    dirtyItemIds.add(itemId);
    if (saveBtn) {
      saveBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
      saveBtn.textContent = 'Lưu thay đổi thẻ *';
    }
  }

  function buildEditableLineRow({
    line,
    kind,
    isHotel = false,
    roomOptions = [],
    roomDatalistId = '',
    onRemove,
    isLocked,
    onDirty,
    onRequestRerender
  }) {
    const row = doc.createElement('div');
    row.className = 'ops-line-row';

    const top = doc.createElement('div');
    top.className = 'ops-line-top';

    const nameWrap = doc.createElement('div');
    nameWrap.className = 'ops-line-name-wrap';
    nameWrap.style.display = 'flex';
    nameWrap.style.flexDirection = 'column';
    nameWrap.style.gap = '6px';

    const curRoomName = kind === 'room' ? String(line.roomName || line.label || '') : String(line.label || '');
    const opts = kind === 'room' && isHotel && Array.isArray(roomOptions) ? roomOptions : [];
    const useRoomSelect = kind === 'room' && isHotel && opts.length > 0 && !line.isManualRoom;

    if (useRoomSelect) {
      const sel = doc.createElement('select');
      sel.className = 'ops-select';
      sel.setAttribute('data-field', 'roomTypeSelect');
      sel.disabled = isLocked;
      const blankOpt = doc.createElement('option');
      blankOpt.value = '';
      blankOpt.textContent = '-- Chọn hạng phòng của khách sạn --';
      sel.appendChild(blankOpt);

      const curFold = curRoomName.trim().toLowerCase();
      let matchedVal = '';
      for (const optName of opts) {
        const o = doc.createElement('option');
        o.value = optName;
        o.textContent = optName;
        if (curFold && optName.trim().toLowerCase() === curFold) {
          o.selected = true;
          matchedVal = optName;
        }
        sel.appendChild(o);
      }
      if (curRoomName && !matchedVal) {
        const keepOpt = doc.createElement('option');
        keepOpt.value = curRoomName;
        keepOpt.textContent = `${curRoomName} (đã lưu)`;
        keepOpt.selected = true;
        matchedVal = curRoomName;
        sel.appendChild(keepOpt);
      }
      const manualOpt = doc.createElement('option');
      manualOpt.value = MANUAL_ROOM_OPTION_VAL;
      manualOpt.textContent = 'Nhập tay hạng phòng khác...';
      sel.appendChild(manualOpt);
      sel.value = matchedVal;

      sel.addEventListener('change', () => {
        if (sel.value === MANUAL_ROOM_OPTION_VAL) {
          line.isManualRoom = true;
          line.roomName = '';
          line.label = '';
          onDirty();
          if (typeof onRequestRerender === 'function') onRequestRerender();
          return;
        }
        line.isManualRoom = false;
        line.manualRoomReason = '';
        line.roomName = sel.value;
        line.label = sel.value;
        onDirty();
        refreshLiveNumbers();
      });
      nameWrap.appendChild(sel);
    } else {
      const nameRow = doc.createElement('div');
      nameRow.style.display = 'flex';
      nameRow.style.alignItems = 'center';
      nameRow.style.gap = '6px';

      const nameInp = doc.createElement('input');
      nameInp.type = 'text';
      nameInp.className = 'ops-line-name-input';
      nameInp.disabled = isLocked;
      if (kind === 'room') nameInp.setAttribute('data-field', 'roomName');
      if (kind === 'room' && roomDatalistId) {
        nameInp.setAttribute('list', roomDatalistId);
      }
      nameInp.placeholder = kind === 'room' ? 'Nhập tên hạng phòng...' : 'Tên phụ thu...';
      nameInp.value = curRoomName;
      nameInp.addEventListener('input', () => {
        if (kind === 'room') {
          line.roomName = nameInp.value;
          line.label = nameInp.value;
        } else {
          line.label = nameInp.value;
        }
        onDirty();
        refreshLiveNumbers();
      });
      nameRow.appendChild(nameInp);

      if (kind === 'surcharge') {
        const tag = doc.createElement('span');
        tag.className = 'ops-line-tag';
        tag.textContent = 'Phụ thu';
        nameRow.appendChild(tag);
      } else if (kind === 'room' && isHotel && (line.isManualRoom || opts.length === 0)) {
        const tag = doc.createElement('span');
        tag.className = 'ops-manual-badge';
        tag.setAttribute('data-manual-room-badge', 'true');
        tag.textContent = 'Nhập tay';
        nameRow.appendChild(tag);
        if (opts.length > 0 && !isLocked) {
          const backBtn = doc.createElement('button');
          backBtn.type = 'button';
          backBtn.className = 'ops-room-mode-btn';
          backBtn.textContent = 'Chọn theo KS';
          backBtn.addEventListener('click', () => {
            line.isManualRoom = false;
            line.manualRoomReason = '';
            onDirty();
            if (typeof onRequestRerender === 'function') onRequestRerender();
          });
          nameRow.appendChild(backBtn);
        }
      }
      nameWrap.appendChild(nameRow);

      if (kind === 'room' && isHotel && (line.isManualRoom || line.manualRoomReason)) {
        const reasonInp = doc.createElement('input');
        reasonInp.type = 'text';
        reasonInp.className = 'ops-input';
        reasonInp.setAttribute('data-field', 'manualRoomReason');
        reasonInp.style.padding = '5px 8px';
        reasonInp.style.fontSize = '12px';
        reasonInp.disabled = isLocked;
        reasonInp.placeholder = 'Lý do nhập tay hạng phòng...';
        reasonInp.value = String(line.manualRoomReason || '');
        reasonInp.addEventListener('input', () => {
          line.manualRoomReason = reasonInp.value;
          onDirty();
        });
        nameWrap.appendChild(reasonInp);
      }
    }

    // Bed type (Chua chon / Twin / Double) & Extra Bed (Khong them / Co + qty) for hotel room lines (#1)
    if (kind === 'room' && isHotel) {
      const bedRow = doc.createElement('div');
      bedRow.style.display = 'flex';
      bedRow.style.flexWrap = 'wrap';
      bedRow.style.alignItems = 'center';
      bedRow.style.gap = '6px';

      const bedSel = doc.createElement('select');
      bedSel.className = 'ops-select';
      bedSel.setAttribute('data-field', 'bedType');
      bedSel.style.width = 'auto';
      bedSel.style.padding = '4px 8px';
      bedSel.style.fontSize = '12px';
      bedSel.disabled = isLocked;
      for (const optDef of BED_TYPE_OPTIONS) {
        const o = doc.createElement('option');
        o.value = optDef.value;
        o.textContent = `Giường: ${optDef.label}`;
        bedSel.appendChild(o);
      }
      line.bedType = normalizeDetailBedType(line.bedType || line.bedPreference || '');
      bedSel.value = line.bedType;
      bedSel.addEventListener('change', () => {
        line.bedType = bedSel.value;
        onDirty();
      });

      const hasEbInit = line.hasExtraBed === true || Number(line.extraBedQty || 0) > 0;
      line.hasExtraBed = hasEbInit;
      line.extraBedQty = hasEbInit ? Math.max(1, Math.min(20, Math.floor(Number(line.extraBedQty) || 1))) : 0;

      const ebSel = doc.createElement('select');
      ebSel.className = 'ops-select';
      ebSel.setAttribute('data-field', 'hasExtraBed');
      ebSel.style.width = 'auto';
      ebSel.style.padding = '4px 8px';
      ebSel.style.fontSize = '12px';
      ebSel.disabled = isLocked;
      ebSel.innerHTML = '<option value="no">Giường phụ: Không thêm</option><option value="yes">Giường phụ: Có</option>';
      ebSel.value = line.hasExtraBed ? 'yes' : 'no';

      const ebQtyInp = doc.createElement('input');
      ebQtyInp.type = 'number';
      ebQtyInp.min = '1';
      ebQtyInp.max = '20';
      ebQtyInp.className = 'ops-line-num-input';
      ebQtyInp.setAttribute('data-field', 'extraBedQty');
      ebQtyInp.style.width = '60px';
      ebQtyInp.style.padding = '4px 6px';
      ebQtyInp.style.fontSize = '12px';
      ebQtyInp.disabled = isLocked;
      ebQtyInp.hidden = !line.hasExtraBed;
      ebQtyInp.title = 'Số lượng giường phụ';
      ebQtyInp.value = String(line.extraBedQty || 1);
      ebQtyInp.addEventListener('input', () => {
        line.extraBedQty = Math.max(1, Math.min(20, Math.floor(Number(ebQtyInp.value) || 1)));
        onDirty();
      });

      ebSel.addEventListener('change', () => {
        const yes = ebSel.value === 'yes';
        line.hasExtraBed = yes;
        line.extraBedQty = yes ? Math.max(1, Number(ebQtyInp.value) || 1) : 0;
        ebQtyInp.value = String(line.extraBedQty || 1);
        ebQtyInp.hidden = !yes;
        onDirty();
      });

      bedRow.append(bedSel, ebSel, ebQtyInp);
      nameWrap.appendChild(bedRow);
    }

    const totalEl = doc.createElement('div');
    totalEl.className = 'ops-line-total';

    const updateLineSubtotal = () => {
      const qty = Math.max(0, Number(line.qty ?? 1) || 0);
      const nights = Math.max(1, Number(line.nights ?? 1) || 1);
      const norm = normalizeNetStatus(line.unitNet, line.netStatus);
      if (norm.netStatus === 'missing') {
        totalEl.textContent = 'Thiếu NET';
        totalEl.classList.add('is-missing');
      } else {
        totalEl.textContent = formatVnd(Math.round(norm.unitNet * qty * nights));
        totalEl.classList.remove('is-missing');
      }
    };

    const inputsWrap = doc.createElement('div');
    inputsWrap.className = 'ops-line-inputs';

    // So luong
    const qtyCell = doc.createElement('div');
    qtyCell.className = 'ops-line-cell ops-line-cell-qty';
    const qtyLbl = doc.createElement('span');
    qtyLbl.className = 'ops-line-cell-lbl';
    qtyLbl.textContent = 'Số lượng';
    const qtyInp = doc.createElement('input');
    qtyInp.type = 'number';
    qtyInp.min = '0';
    qtyInp.max = '999';
    qtyInp.className = 'ops-line-num-input';
    qtyInp.disabled = isLocked;
    qtyInp.value = String(Math.max(0, Number(line.qty ?? 1) || 0));
    qtyInp.addEventListener('input', () => {
      line.qty = Math.max(0, Number(qtyInp.value) || 0);
      updateLineSubtotal();
      onDirty();
      refreshLiveNumbers();
    });
    qtyCell.append(qtyLbl, qtyInp);

    // So dem / ngay
    const nightsCell = doc.createElement('div');
    nightsCell.className = 'ops-line-cell ops-line-cell-nights';
    const nightsLbl = doc.createElement('span');
    nightsLbl.className = 'ops-line-cell-lbl';
    nightsLbl.textContent = 'Số đêm';
    const nightsInp = doc.createElement('input');
    nightsInp.type = 'number';
    nightsInp.min = '1';
    nightsInp.max = '365';
    nightsInp.className = 'ops-line-num-input';
    nightsInp.disabled = isLocked;
    nightsInp.value = String(Math.max(1, Number(line.nights ?? 1) || 1));
    nightsInp.addEventListener('input', () => {
      line.nights = Math.max(1, Math.floor(Number(nightsInp.value) || 1));
      updateLineSubtotal();
      onDirty();
      refreshLiveNumbers();
    });
    nightsCell.append(nightsLbl, nightsInp);

    // Don gia NET (d) — distinguishes empty (missing) vs 0 (zero) with unified bindVndMoneyInput
    const netCell = doc.createElement('div');
    netCell.className = 'ops-line-cell ops-line-cell-net';
    const netLbl = doc.createElement('span');
    netLbl.className = 'ops-line-cell-lbl';
    netLbl.textContent = 'Đơn giá NET (đ)';
    const netInp = doc.createElement('input');
    netInp.type = 'text';
    netInp.inputMode = 'numeric';
    netInp.className = 'ops-line-num-input';
    netInp.placeholder = 'Nhập NET (0 = miễn phí)';
    netInp.disabled = isLocked;
    const initNorm = normalizeNetStatus(line.unitNet, line.netStatus);
    netInp.value = initNorm.netStatus === 'missing' ? '' : formatVndNumberDots(initNorm.unitNet);
    netInp.classList.toggle('is-missing', initNorm.netStatus === 'missing');
    const netErr = doc.createElement('span');
    netErr.className = 'ops-help';
    netErr.style.color = '#DC2626';
    netErr.hidden = true;
    const lineVndCtrl = bindVndMoneyInput(netInp, {
      allowEmpty: true,
      errorEl: netErr,
      onValidChange: (val, meta) => {
        const isMiss = meta?.isEmpty === true || val === null;
        line.unitNet = isMiss ? null : val;
        line.netStatus = isMiss ? 'missing' : (val === 0 ? 'zero' : 'set');
        netInp.classList.toggle('is-missing', isMiss);
        updateLineSubtotal();
        onDirty();
        refreshLiveNumbers();
      },
      onError: () => {
        line.unitNet = null;
        line.netStatus = 'missing';
        netInp.classList.add('is-missing');
        updateLineSubtotal();
        onDirty();
        refreshLiveNumbers();
      }
    });
    vndControllers.push(lineVndCtrl);
    netCell.append(netLbl, netInp, netErr);

    inputsWrap.append(qtyCell, nightsCell, netCell);

    const delWrap = doc.createElement('div');
    delWrap.className = 'ops-line-del-wrap';
    if (!isLocked) {
      const delBtn = doc.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'ops-line-del-btn';
      delBtn.title = 'Xóa dòng này';
      delBtn.textContent = '×';
      delBtn.addEventListener('click', onRemove);
      delWrap.appendChild(delBtn);
    }

    top.append(nameWrap, totalEl, delWrap);
    row.append(top, inputsWrap);
    updateLineSubtotal();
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

  function openCancelRequestModal(item) {
    showModal((modal, close) => {
      const head = doc.createElement('div');
      head.className = 'ops-modal-head';
      const title = doc.createElement('h3');
      title.className = 'ops-modal-title';
      title.textContent = `Yêu cầu hủy (#HUY) · ${item.supplierName || item.itemId}`;
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-modal-close';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', close);
      head.append(title, closeBtn);

      const note = doc.createElement('div');
      note.className = 'ops-alert ops-alert-amber';
      note.style.marginBottom = '0';
      note.textContent = 'Yêu cầu hủy sẽ gửi Reply All (luôn giữ founder@timestravel.vn trong CC) và ghi nhận lịch sử #HUY. Dịch vụ CHỈ chuyển sang Đã hủy sau khi Điều hành / Kế toán xác minh phí và xác nhận.';

      const reasonField = doc.createElement('div');
      reasonField.className = 'ops-field';
      const lbl = doc.createElement('label');
      lbl.className = 'ops-label';
      lbl.textContent = 'Lý do hủy dịch vụ *';
      const ta = doc.createElement('textarea');
      ta.className = 'ops-textarea';
      ta.placeholder = 'Nhập lý do khách yêu cầu hủy, mốc thời gian báo hủy...';
      reasonField.append(lbl, ta);

      const sendReplyWrap = doc.createElement('label');
      sendReplyWrap.style.display = 'inline-flex';
      sendReplyWrap.style.alignItems = 'center';
      sendReplyWrap.style.gap = '8px';
      sendReplyWrap.style.fontSize = '13px';
      sendReplyWrap.style.fontWeight = '600';
      const sendReplyChk = doc.createElement('input');
      sendReplyChk.type = 'checkbox';
      sendReplyChk.checked = item.itemStatus !== 'draft_unsent';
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
      submitBtn.textContent = 'Ghi nhận yêu cầu hủy';
      submitBtn.addEventListener('click', async () => {
        const reason = ta.value.trim();
        if (!reason) {
          ctx.onToast('Vui lòng nhập lý do hủy.', 'warn');
          ta.focus();
          return;
        }
        submitBtn.disabled = true;
        submitBtn.textContent = 'Đang xử lý...';
        try {
          await ctx.client.requestCancelItem(order.orderCode, item.itemId, reason);
          if (sendReplyChk.checked) {
            await ctx.client.sendCancelReplyAll({
              orderCode: order.orderCode,
              itemId: item.itemId,
              reason
            }).catch((err) => {
              ctx.onToast(`Đã ghi yêu cầu #HUY; email Reply All: ${err?.message || 'chế độ xem trước'}`, 'warn');
            });
          }
          close();
          ctx.onToast('Đã ghi nhận yêu cầu hủy (#HUY). Trạng thái chờ xác nhận phù hợp.', 'success');
          await fetchDetail();
        } catch (err) {
          ctx.onToast(err?.message || 'Không thể ghi nhận yêu cầu hủy.', 'error');
          submitBtn.disabled = false;
          submitBtn.textContent = 'Ghi nhận yêu cầu hủy';
        }
      });
      btns.append(backBtn, submitBtn);

      modal.append(head, note, reasonField, sendReplyWrap, btns);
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

  function openConfirmCancelModal(item) {
    showModal((modal, close) => {
      const head = doc.createElement('div');
      head.className = 'ops-modal-head';
      const title = doc.createElement('h3');
      title.className = 'ops-modal-title';
      title.textContent = `Xác nhận hủy dịch vụ · ${item.supplierName || item.itemId}`;
      const closeBtn = doc.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'ops-modal-close';
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', close);
      head.append(title, closeBtn);

      const feeField = doc.createElement('div');
      feeField.className = 'ops-field';
      const feeLbl = doc.createElement('label');
      feeLbl.className = 'ops-label';
      feeLbl.textContent = 'Phí hủy NCC xác nhận (đ)';
      const feeInp = doc.createElement('input');
      feeInp.type = 'text';
      feeInp.inputMode = 'numeric';
      feeInp.className = 'ops-input';
      feeInp.value = '0';
      const feeErr = doc.createElement('span');
      feeErr.className = 'ops-help';
      feeErr.style.color = '#DC2626';
      feeErr.hidden = true;
      modalVndControllers.push(bindVndMoneyInput(feeInp, { allowEmpty: true, errorEl: feeErr }));
      feeField.append(feeLbl, feeInp, feeErr);

      const noteField = doc.createElement('div');
      noteField.className = 'ops-field';
      const noteLbl = doc.createElement('label');
      noteLbl.className = 'ops-label';
      noteLbl.textContent = 'Ghi chú xác minh phí / hoàn cấn trừ *';
      const noteTa = doc.createElement('textarea');
      noteTa.className = 'ops-textarea';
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
      okBtn.textContent = 'Xác nhận Đã hủy';
      okBtn.addEventListener('click', async () => {
        const parsedFee = parseOptionalNetInput(feeInp.value);
        if (parsedFee.invalid) {
          ctx.onToast(parsedFee.message || 'Phí hủy chưa đúng định dạng số nguyên VND.', 'error');
          feeInp.focus();
          return;
        }
        okBtn.disabled = true;
        try {
          await ctx.client.confirmCancelItem(order.orderCode, item.itemId, {
            cancelFee: parsedFee.unitNet ?? 0,
            resolutionNote: noteTa.value.trim()
          });
          close();
          ctx.onToast('Đã chuyển dịch vụ sang trạng thái Đã hủy.', 'success');
          await fetchDetail();
        } catch (err) {
          ctx.onToast(err?.message || 'Không thể xác nhận hủy.', 'error');
          okBtn.disabled = false;
        }
      });
      btns.append(cancelBtn, okBtn);
      modal.append(head, feeField, noteField, btns);
    });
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
        item.supplierCode = pickedSup ? String(pickedSup.supplierCode || pickedSup.code || '') : '';
        item.facilityId = pickedSup ? String(pickedSup.facilityId || pickedSup.hotelId || '') : '';
        item.supplierName = nextName;
        item.title = nextName;
        item.tempSupplierName = item.supplierCode ? '' : nextName;
        item.supplierPendingMapping = Boolean(!item.supplierCode && nextName);

        // Clear stale roomLines & stale email/CC on supplier switch (#26)
        item.bookingEmailOverride = '';
        if (pickedSup && pickedEmailInfo?.verified) {
          item.verifiedSupplierEmail = pickedEmailInfo.to;
          item.bookingCcOverride = pickedEmailInfo.ccList.slice();
          item.supplierCc = pickedEmailInfo.ccList.slice();
        } else {
          item.verifiedSupplierEmail = '';
          item.bookingCcOverride = [];
          item.supplierCc = [];
        }
        if (isHotelItem) {
          item.roomLines = [{
            roomName: '',
            qty: 1,
            nights,
            bedType: '',
            hasExtraBed: false,
            extraBedQty: 0,
            isManualRoom: !pickedSup,
            manualRoomReason: '',
            unitNet: null,
            netStatus: 'missing'
          }];
          item.roomSummary = '';
        }

        dirtyItemIds.add(item.itemId);
        close();
        ensureItemRoomOptionsLoaded(item);
        renderAll();
        ctx.onToast(`Đã đổi NCC sang "${nextName}" và xóa hạng phòng / email cũ. Bấm "Lưu thay đổi thẻ *" để lưu.`, 'info');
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
        bedType: normalizeDetailBedType(init.bedType || ''),
        hasExtraBed: Boolean(init.hasExtraBed === true || Number(init.extraBedQty || 0) > 0),
        extraBedQty: (init.hasExtraBed === true || Number(init.extraBedQty || 0) > 0)
          ? Math.max(1, Math.floor(Number(init.extraBedQty) || 1))
          : 0,
        isManualRoom: init.isManualRoom === true,
        manualRoomReason: String(init.manualRoomReason || ''),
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
        checkIn: items[0]?.checkIn || todayIsoPlus(3),
        checkOut: items[0]?.checkOut || todayIsoPlus(5),
        roomName: '',
        roomOptions: [],
        roomOptionsLoading: false,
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
      modalChildAgesLbl.textContent = 'Tuổi bé (không bắt buộc)';
      const modalChildAgesInp = doc.createElement('input');
      modalChildAgesInp.type = 'text';
      modalChildAgesInp.className = 'ops-input';
      modalChildAgesInp.setAttribute('data-field', 'childAgesText');
      modalChildAgesInp.placeholder = 'VD: 0,4';
      modalChildAgesInp.value = svcState.children > 0 ? svcState.childAgesText : '';
      const modalChildAgesHint = doc.createElement('p');
      modalChildAgesHint.className = 'ops-help';
      const syncModalChildAgesHint = () => {
        const raw = modalChildAgesInp.value.trim();
        if (!raw) {
          modalChildAgesHint.textContent = 'Để trống nếu chưa rõ (0 = dưới 1 tuổi); tách biệt với Em bé.';
          return;
        }
        const fmt = formatChildAgesForEmail(raw);
        modalChildAgesHint.textContent = fmt ? `Email: ${fmt}` : 'Nhập tuổi 0–17 cách nhau dấu phẩy (VD: 0,4).';
      };
      modalChildAgesInp.addEventListener('input', () => {
        const raw = modalChildAgesInp.value.trim();
        svcState.childAgesText = raw ? normalizeChildAgesText(raw) : '';
        syncModalChildAgesHint();
      });
      modalChildAgesInp.addEventListener('blur', () => {
        const raw = modalChildAgesInp.value.trim();
        const norm = raw ? normalizeChildAgesText(raw) : '';
        svcState.childAgesText = norm;
        modalChildAgesInp.value = norm;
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

          if (opts.length > 0 && !ln.isManualRoom) {
            const sel = doc.createElement('select');
            sel.className = 'ops-select';
            sel.setAttribute('data-field', 'roomTypeSelect');
            const blank = doc.createElement('option');
            blank.value = '';
            blank.textContent = '-- Chọn hạng phòng của khách sạn --';
            sel.appendChild(blank);
            for (const oName of opts) {
              const o = doc.createElement('option');
              o.value = oName;
              o.textContent = oName;
              if (ln.roomName && oName.toLowerCase() === ln.roomName.toLowerCase()) o.selected = true;
              sel.appendChild(o);
            }
            const man = doc.createElement('option');
            man.value = MANUAL_ROOM_OPTION_VAL;
            man.textContent = 'Nhập tay hạng phòng khác...';
            sel.appendChild(man);
            sel.addEventListener('change', () => {
              if (sel.value === MANUAL_ROOM_OPTION_VAL) {
                ln.isManualRoom = true;
                ln.roomName = '';
                renderModalHotelRooms();
              } else {
                ln.isManualRoom = false;
                ln.manualRoomReason = '';
                ln.roomName = sel.value;
              }
            });
            box.appendChild(sel);
          } else {
            const rInp = doc.createElement('input');
            rInp.type = 'text';
            rInp.className = 'ops-input';
            rInp.setAttribute('data-field', 'roomName');
            rInp.placeholder = 'VD: Deluxe Ocean View';
            rInp.value = ln.roomName;
            rInp.addEventListener('input', () => { ln.roomName = rInp.value; });
            box.appendChild(rInp);
            if (ln.isManualRoom || (svcState.supplierName && opts.length === 0)) {
              const rsn = doc.createElement('input');
              rsn.type = 'text';
              rsn.className = 'ops-input';
              rsn.setAttribute('data-field', 'manualRoomReason');
              rsn.placeholder = 'Lý do nhập tay hạng phòng...';
              rsn.value = ln.manualRoomReason || '';
              rsn.addEventListener('input', () => { ln.manualRoomReason = rsn.value; });
              box.appendChild(rsn);
            }
          }

          const g3 = doc.createElement('div');
          g3.className = 'ops-grid-3';

          const qInp = doc.createElement('input');
          qInp.type = 'number';
          qInp.min = '1';
          qInp.max = '99';
          qInp.className = 'ops-input';
          qInp.title = 'Số phòng';
          qInp.value = String(ln.qty);
          qInp.addEventListener('input', () => { ln.qty = Math.max(1, Math.floor(Number(qInp.value) || 1)); });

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

          const rNetInp = doc.createElement('input');
          rNetInp.type = 'text';
          rNetInp.inputMode = 'numeric';
          rNetInp.className = 'ops-input';
          rNetInp.placeholder = 'Đơn giá NET (đ, trống = thiếu)';
          rNetInp.value = ln.unitNetRaw || '';
          modalVndControllers.push(bindVndMoneyInput(rNetInp, {
            allowEmpty: true,
            onValidChange: () => { ln.unitNetRaw = rNetInp.value; },
            onError: () => { ln.unitNetRaw = rNetInp.value; }
          }));

          g2.append(rNetInp, ebQty);
          box.appendChild(g2);
          modalRoomsList.appendChild(box);
        });
      };

      const loadModalHotelRooms = async (supObj) => {
        if (svcState.serviceType !== 'hotel' || !supObj) {
          svcState.roomOptions = [];
          renderModalHotelRooms();
          return;
        }
        const seq = ++modalRoomSeq;
        svcState.roomOptionsLoading = true;
        const opts = await resolveSupplierRoomOptionsAsync(supObj).catch(() => []);
        if (destroyed || seq !== modalRoomSeq) return;
        svcState.roomOptionsLoading = false;
        svcState.roomOptions = opts;
        for (const ln of svcState.roomLines) {
          if (opts.length > 0 && !ln.manualRoomReason) ln.isManualRoom = false;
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
      emailField.className = 'ops-field';
      const emailLbl = doc.createElement('label');
      emailLbl.className = 'ops-label';
      emailLbl.textContent = 'Email nhà cung cấp (To · tùy chọn)';
      const emailInp = doc.createElement('input');
      emailInp.type = 'email';
      emailInp.className = 'ops-input';
      emailInp.placeholder = 'Tự điền nếu đã xác minh, hoặc nhập tay';
      emailInp.addEventListener('input', () => { svcState.bookingEmail = emailInp.value.trim().toLowerCase(); });
      const ccInp = doc.createElement('input');
      ccInp.type = 'text';
      ccInp.className = 'ops-input';
      ccInp.style.marginTop = '6px';
      ccInp.placeholder = 'CC phía NCC (nhiều email cách nhau dấu ;)';
      ccInp.addEventListener('input', () => { svcState.supplierCcText = ccInp.value; });
      emailField.append(emailLbl, emailInp, ccInp);

      const clearModalSupplierDependentFields = () => {
        svcState.roomLines = [makeModalRoomLine({})];
        svcState.roomOptions = [];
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
            svcState.verifiedSupplierCc = info.ccList.slice();
            svcState.supplierCcText = info.ccList.join('; ');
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

      const syncModalServiceTypeUi = () => {
        const isHot = svcState.serviceType === 'hotel';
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
            const pNet = parseOptionalNetInput(ln.unitNetRaw || '');
            if (pNet.invalid) {
              ctx.onToast(pNet.message || 'Đơn giá NET hạng phòng chưa đúng định dạng VND.', 'error');
              return;
            }
            const hasEb = Boolean(ln.hasExtraBed && Number(ln.extraBedQty || 0) > 0);
            builtRoomLines.push({
              roomName: String(ln.roomName || '').trim() || 'Hạng phòng tiêu chuẩn',
              qty: Math.max(1, Math.floor(Number(ln.qty) || 1)),
              nights,
              bedType: normalizeDetailBedType(ln.bedType || ''),
              hasExtraBed: hasEb,
              extraBedQty: hasEb ? Math.max(1, Math.min(20, Math.floor(Number(ln.extraBedQty) || 1))) : 0,
              isManualRoom: Boolean(ln.isManualRoom || svcState.roomOptions.length === 0),
              manualRoomReason: String(ln.manualRoomReason || '').trim(),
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
        const normalizedChildAges = svcState.children > 0
          ? normalizeChildAgesText(modalChildAgesInp.value)
          : '';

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
          childAgesText: normalizedChildAges,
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
          await ctx.client.upsertOrderItem(order.orderCode, newItem);
          close();
          ctx.onToast(`Đã thêm dịch vụ "${finalSupName}" (Chưa gửi email).`, 'success');
          await fetchDetail();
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

  async function fetchDetail() {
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
        roomLines: Array.isArray(it.roomLines)
          ? it.roomLines.map((l) => ({
            ...l,
            bedType: normalizeDetailBedType(l.bedType || l.bedPreference || ''),
            hasExtraBed: Boolean(l.hasExtraBed === true || Number(l.extraBedQty || 0) > 0),
            extraBedQty: (l.hasExtraBed === true || Number(l.extraBedQty || 0) > 0)
              ? Math.max(1, Math.min(20, Math.floor(Number(l.extraBedQty) || 1)))
              : 0,
            isManualRoom: Boolean(l.isManualRoom === true || String(l.manualRoomReason || '').trim()),
            manualRoomReason: String(l.manualRoomReason || '')
          }))
          : [],
        surcharges: Array.isArray(it.surcharges) ? it.surcharges.map((s) => ({ ...s })) : [],
        uncFiles: Array.isArray(it.uncFiles) ? it.uncFiles : []
      }));
      uncAlerts = Array.isArray(res?.uncAlerts) ? res.uncAlerts : [];
      if (!order) throw new Error('Không tìm thấy dữ liệu đơn hàng.');
      renderAll();
      fetchComments({ markRead: commentsOpen });
      fetchLinkedVouchers();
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
    destroyVndControllers(vndControllers);
    closeModal();
    closeCardMenu();
    doc.removeEventListener('click', onDocClickCloseMenu);
    if (win && typeof win.removeEventListener === 'function') {
      win.removeEventListener('resize', onViewportResize);
    }
  };
}
