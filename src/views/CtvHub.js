/* TimesTravelCTV v4.0 | Khách sạn Yêu thích & Góc riêng của CTV (chuẩn tài liệu PDF 14/12/2026 + Ảnh 5)
 * - Nút Yêu thích / Đã yêu thích nhất quán trên danh sách và trang chi tiết
 * - Hoạt động với cả mã truy cập (localStorage) và đồng bộ Firestore khi đăng nhập tài khoản
 * - 5 mục Góc riêng CTV: Khách sạn yêu thích · Báo giá đã lưu · Yêu cầu của tôi · Ưu đãi & Thưởng · Sản phẩm phù hợp */

import { viDate, formatPrice } from '../PortalData.js';
import { computeMilestoneProgress } from './CtvTools.js';
import { SUPPORT_STATUS_LABELS } from './SupportIntake.js';
import { DEFAULT_LOYALTY_CONFIG, resolveCtvTier } from '../FirestoreCatalog.js';
import { formatVndDot } from '../utils/CurrencyMarkupInput.js';
import {
  openSharedBookingRequestModal,
  normalizeBookingTextNfc
} from './SharedBookingRequestModal.js';

export const FAVORITE_COPY = Object.freeze({
  empty: 'Thả tim khách sạn bạn hay xem, Times sẽ giúp bạn theo dõi cập nhật nhé.',
  saved: 'Đã lưu khách sạn bạn thích',
  followHint: 'Có thay đổi về giá, ưu đãi hoặc chính sách, Times báo bạn nhé.',
  pushPrompt: 'Bạn muốn nhận cập nhật ngay trên thiết bị này không?',
  pushAccept: 'Bật thông báo',
  pushLater: 'Để sau',
  pushTemplate: (hotelName) => `${hotelName} có cập nhật mới. Mở Times để xem nhé.`
});

const STORAGE_PREFIX = 'tt_ctv_hub_v4:';

function safeJsonParse(raw, fallback) {
  try { return JSON.parse(raw); } catch (_) { return fallback; }
}

export function hotelContentFingerprint(hotel) {
  if (!hotel) return '';
  return [
    hotel.minPrice ?? '',
    hotel.pricingStatus || '',
    (hotel.programBadges || []).join(','),
    (hotel.specialTypes || []).join(','),
    hotel.status || '',
    hotel.updatedAt ? String(hotel.updatedAt).slice(0, 10) : ''
  ].join('|');
}

export function detectFavoriteUpdates(favoritesMap = {}, hotels = []) {
  const byId = new Map((hotels || []).map(h => [h.id, h]));
  const updatedIds = [];
  const newAlerts = [];
  for (const [hid, rec] of Object.entries(favoritesMap || {})) {
    const h = byId.get(hid);
    if (!h) continue;
    const fp = hotelContentFingerprint(h);
    if (rec.lastFingerprint && fp && rec.lastFingerprint !== fp) {
      updatedIds.push(hid);
      const alertKey = `${hid}:${fp}`;
      newAlerts.push({
        key: alertKey,
        hotelId: hid,
        hotelName: h.hotelName,
        summary: FAVORITE_COPY.pushTemplate(h.hotelName),
        updatedAt: h.updatedAt || new Date().toISOString(),
        read: false
      });
    }
  }
  return { updatedIds, newAlerts };
}

export function createCtvStore(storage = null) {
  const store = storage || (() => { try { return globalThis.localStorage; } catch (_) { return null; } })();
  let scopeKey = 'guest';

  const readState = () => {
    const raw = store?.getItem(STORAGE_PREFIX + scopeKey);
    const parsed = (raw ? safeJsonParse(raw, {}) : {}) || {};
    return {
      favorites: parsed.favorites && typeof parsed.favorites === 'object' ? parsed.favorites : {},
      savedQuotes: Array.isArray(parsed.savedQuotes) ? parsed.savedQuotes : [],
      supportRequests: Array.isArray(parsed.supportRequests) ? parsed.supportRequests : [],
      notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
      watchedProvinces: Array.isArray(parsed.watchedProvinces) ? parsed.watchedProvinces : [],
      pushAsked: Boolean(parsed.pushAsked)
    };
  };

  let state = readState();

  const persist = () => {
    try { store?.setItem(STORAGE_PREFIX + scopeKey, JSON.stringify(state)); } catch (_) {}
  };

  return {
    setScope(uidOrGuest) {
      scopeKey = uidOrGuest ? 'u:' + String(uidOrGuest) : 'guest';
      state = readState();
      return state;
    },
    getState() { return state; },
    isFavorite(hotelId) { return Boolean(state.favorites[hotelId]); },
    favoriteIds() { return Object.keys(state.favorites); },
    hasUnreadUpdate(hotelId) { return Boolean(state.favorites[hotelId]?.hasUnread); },
    unreadCount() { return state.notifications.filter(n => !n.read).length; },
    toggleFavorite(hotel) {
      if (!hotel?.id) return { liked: false };
      if (state.favorites[hotel.id]) {
        delete state.favorites[hotel.id];
        // Stop pending/unread notifications for unfavorited hotel (PDF rule 2.4 #5)
        state.notifications = state.notifications.map(n => n.hotelId === hotel.id ? { ...n, read: true } : n);
        persist();
        return { liked: false, message: 'Đã bỏ theo dõi khách sạn.' };
      }
      state.favorites[hotel.id] = {
        hotelId: hotel.id,
        hotelName: hotel.hotelName || '',
        province: hotel.province || '',
        savedAt: new Date().toISOString(),
        lastFingerprint: hotelContentFingerprint(hotel),
        hasUnread: false
      };
      const shouldAskPush = !state.pushAsked;
      persist();
      return { liked: true, shouldAskPush, message: `${FAVORITE_COPY.saved} · ${FAVORITE_COPY.followHint}` };
    },
    markPushAsked() {
      state.pushAsked = true;
      persist();
    },
    reconcileHotels(hotels) {
      const { updatedIds, newAlerts } = detectFavoriteUpdates(state.favorites, hotels);
      const existingKeys = new Set(state.notifications.map(n => n.key));
      let changed = false;
      for (const hid of updatedIds) {
        if (state.favorites[hid]) {
          state.favorites[hid].hasUnread = true;
          changed = true;
        }
      }
      for (const a of newAlerts) {
        if (!existingKeys.has(a.key)) {
          state.notifications.unshift(a);
          existingKeys.add(a.key);
          changed = true;
        }
      }
      if (state.notifications.length > 50) state.notifications = state.notifications.slice(0, 50);
      if (changed) persist();
      return { updatedIds, newCount: newAlerts.length };
    },
    markHotelRead(hotel) {
      if (!hotel?.id || !state.favorites[hotel.id]) return;
      state.favorites[hotel.id].hasUnread = false;
      state.favorites[hotel.id].lastFingerprint = hotelContentFingerprint(hotel);
      state.notifications = state.notifications.map(n => n.hotelId === hotel.id ? { ...n, read: true } : n);
      persist();
    },
    addSavedQuote(quote) {
      if (!quote?.id) return;
      state.savedQuotes = [quote, ...state.savedQuotes.filter(q => q.id !== quote.id)].slice(0, 40);
      persist();
    },
    deleteSavedQuote(id) {
      state.savedQuotes = state.savedQuotes.filter(q => q.id !== id);
      persist();
    },
    addSupportRequest(req) {
      if (!req?.idempotencyKey) return;
      const idx = state.supportRequests.findIndex(r => r.idempotencyKey === req.idempotencyKey);
      if (idx >= 0) state.supportRequests[idx] = { ...state.supportRequests[idx], ...req };
      else state.supportRequests.unshift(req);
      state.supportRequests = state.supportRequests.slice(0, 60);
      persist();
    },
    toggleWatchedProvince(prov) {
      if (!prov) return;
      if (state.watchedProvinces.includes(prov)) {
        state.watchedProvinces = state.watchedProvinces.filter(p => p !== prov);
      } else {
        state.watchedProvinces = [...state.watchedProvinces, prov].slice(0, 8);
      }
      persist();
    },
    hydrateRemote(remoteProfile) {
      if (!remoteProfile || typeof remoteProfile !== 'object') return;
      if (remoteProfile.favorites && typeof remoteProfile.favorites === 'object') {
        state.favorites = { ...state.favorites, ...remoteProfile.favorites };
      }
      if (Array.isArray(remoteProfile.savedQuotes) && remoteProfile.savedQuotes.length) {
        const byId = new Map(state.savedQuotes.map(q => [q.id, q]));
        for (const q of remoteProfile.savedQuotes) if (q?.id) byId.set(q.id, q);
        state.savedQuotes = [...byId.values()].sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || ''))).slice(0, 40);
      }
      if (Array.isArray(remoteProfile.watchedProvinces) && remoteProfile.watchedProvinces.length) {
        state.watchedProvinces = [...new Set([...state.watchedProvinces, ...remoteProfile.watchedProvinces])].slice(0, 8);
      }
      persist();
    }
  };
}

const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined && text !== null) n.textContent = String(text);
  if (cls) n.className = cls;
  return n;
};
const btn = (label, onClick, cls = 'action soft') => {
  const b = el('button', label, cls);
  b.type = 'button';
  b.onclick = onClick;
  return b;
};

export function renderCtvCorner(host, {
  store,
  hotels = [],
  incentives = {},
  bookings = [],
  remoteRequests = [],
  loyaltyDetail = null,
  user = {},
  assignedSalesEmail = '',
  activeSalesList = [],
  initialTab = 'favorites',
  onOpenHotel,
  onEditQuote,
  onCopy,
  onOpenSupport,
  onAskSales,
  onSubmitBooking,
  openBookingModal,
  onEnablePush,
  onSyncProfile
}) {
  if (!host || !store) return;
  let activeTab = initialTab;

  const effectiveSalesEmail = String(assignedSalesEmail || user?.assignedSalesEmail || '').trim();
  const effectiveSalesList = Array.isArray(activeSalesList) && activeSalesList.length
    ? activeSalesList
    : (Array.isArray(user?.activeSalesList) ? user.activeSalesList : []);
  const modalOpener = typeof openBookingModal === 'function'
    ? openBookingModal
    : openSharedBookingRequestModal;

  const triggerCtvCornerBooking = (ctx = {}) => {
    const productTitle = normalizeBookingTextNfc(ctx.productTitle || 'Yêu cầu đặt dịch vụ từ Góc CTV');
    const stayDates = normalizeBookingTextNfc(ctx.stayDates || '');
    const paxSummary = normalizeBookingTextNfc(ctx.paxSummary || '');
    const quoteCode = String(ctx.quoteCode || '').trim();
    const totalVnd = Number.isFinite(Number(ctx.totalVnd)) && Number(ctx.totalVnd) > 0
      ? Math.round(Number(ctx.totalVnd))
      : null;
    const extraBody = normalizeBookingTextNfc(ctx.extraBody || '');
    const fallbackPayload = {
      entryPoint: 'ctv_corner',
      quoteCode,
      hotelName: productTitle,
      productTitle,
      stayDates,
      paxSummary,
      totalVnd,
      quoteText: extraBody
    };
    return modalOpener({
      entryPoint: 'ctv_corner',
      quoteCode,
      productTitle,
      stayDates,
      paxSummary,
      totalVnd,
      assignedSalesEmail: effectiveSalesEmail,
      activeSalesList: effectiveSalesList,
      extraBody,
      onSubmit: async (modalPayload) => {
        if (typeof onSubmitBooking === 'function') return onSubmitBooking(modalPayload);
        if (typeof onAskSales === 'function') return onAskSales({ ...fallbackPayload, ...(modalPayload || {}) });
        if (typeof onOpenSupport === 'function') return onOpenSupport({ typeId: 'check_room', quoteSummary: extraBody || productTitle });
        return modalPayload;
      },
      onFallback: (draft) => {
        if (typeof onSubmitBooking === 'function') return onSubmitBooking({ ...fallbackPayload, draft });
        if (typeof onAskSales === 'function') return onAskSales({ ...fallbackPayload, draft });
        if (typeof onOpenSupport === 'function') return onOpenSupport({ typeId: 'check_room', quoteSummary: draft?.bodyText || extraBody || productTitle });
        return draft;
      }
    });
  };

  const draw = () => {
    host.replaceChildren();
    const st = store.getState();
    const byId = new Map((hotels || []).map(h => [h.id, h]));

    const dupSubNav = host.previousElementSibling;
    if (dupSubNav && dupSubNav.classList && dupSubNav.classList.contains('tt-sub-nav')) {
      dupSubNav.classList.add('tt-hub-mobile-dup');
    }

    const head = el('div', undefined, 'tt-ctv-corner-head');
    const headingEl = el('h2', 'Góc làm việc của CTV', 'tt-hub-mobile-dup');
    const supportBtn = btn('Muốn Times làm gì cho bạn?', () => onOpenSupport?.({ typeId: 'add_price' }), 'action p4primary tt-hub-cta-full');
    supportBtn.setAttribute('data-ctv-hub-support-cta', '1');
    const ctvBookingBtn = btn('Gửi yêu cầu đặt dịch vụ', () => triggerCtvCornerBooking({
      productTitle: 'Yêu cầu đặt dịch vụ từ Góc CTV'
    }), 'action soft tt-ctv-hub-booking-cta');
    ctvBookingBtn.setAttribute('data-ctv-hub-booking-cta', '1');
    ctvBookingBtn.setAttribute('data-tt-booking-entry', 'ctv_corner');
    head.append(headingEl, supportBtn, ctvBookingBtn);
    host.append(head);

    const tabs = [
      { id: 'orders', label: 'Đơn hàng', count: (bookings || []).length },
      { id: 'quotes', label: 'Báo giá đã lưu', count: st.savedQuotes.length },
      { id: 'requests', label: 'Yêu cầu', count: Math.max(st.supportRequests.length, remoteRequests.length) },
      { id: 'rewards', label: 'Điểm & Hạng', count: null },
      { id: 'favorites', label: 'KS yêu thích', count: Object.keys(st.favorites).length },
      { id: 'matched', label: 'Sản phẩm phù hợp', count: null }
    ];
    const bar = el('div', undefined, 'p4controls tt-ctv-tabs tt-hub-shortcuts-grid');
    bar.setAttribute('data-ctv-hub-shortcuts', '1');
    for (const tab of tabs) {
      const isActive = activeTab === tab.id;
      const tabBtn = btn('', () => { activeTab = tab.id; draw(); }, (isActive ? 'action p4primary' : 'action soft') + ' tt-hub-shortcut-btn');
      tabBtn.setAttribute('data-ctv-hub-tab', tab.id);
      tabBtn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      tabBtn.append(el('span', tab.label, 'tt-hub-shortcut-lbl'));
      if (tab.count !== null && tab.count !== undefined) {
        tabBtn.append(document.createTextNode(' '), el('span', `(${tab.count})`, 'tt-hub-shortcut-cnt'));
      }
      bar.append(tabBtn);
    }
    host.append(bar);

    const panel = el('div', undefined, 'tt-ctv-panel');
    host.append(panel);

    if (activeTab === 'favorites') {
      const favList = Object.values(st.favorites);
      if (!favList.length) {
        panel.append(el('p', FAVORITE_COPY.empty, 'p4note'));
      } else {
        panel.append(el('p', FAVORITE_COPY.followHint, 'p4note'));
        if (!st.pushAsked && typeof onEnablePush === 'function') {
          const pushBox = el('div', undefined, 'tt-push-invite');
          pushBox.append(
            el('span', FAVORITE_COPY.pushPrompt),
            btn(FAVORITE_COPY.pushAccept, async () => { store.markPushAsked(); await onEnablePush(); draw(); }, 'action p4primary'),
            btn(FAVORITE_COPY.pushLater, () => { store.markPushAsked(); draw(); }, 'action soft')
          );
          panel.append(pushBox);
        }
        const grid = el('div', undefined, 'tt-fav-grid');
        for (const f of favList) {
          const h = byId.get(f.hotelId);
          const card = el('article', undefined, 'p4block tt-fav-card');
          const top = el('div', undefined, 'tt-fav-top');
          top.append(el('strong', h?.hotelName || f.hotelName || 'Khách sạn'));
          if (f.hasUnread) top.append(el('span', 'Có cập nhật mới', 'tt-update-pill'));
          card.append(top);
          card.append(el('p', [h?.province || f.province, Number.isSafeInteger(h?.minPrice) ? 'Từ ' + formatPrice(h.minPrice) + '/đêm' : null].filter(Boolean).join(' · '), 'p4note'));
          const acts = el('div', undefined, 'p4controls');
          acts.append(
            btn('Mở bảng giá', () => { if (h) store.markHotelRead(h); onOpenHotel?.(f.hotelId); }, 'action p4primary'),
            btn('Bỏ yêu thích', () => { store.toggleFavorite({ id: f.hotelId }); onSyncProfile?.(); draw(); }, 'action soft')
          );
          card.append(acts);
          grid.append(card);
        }
        panel.append(grid);
      }

      if (st.notifications.length) {
        panel.append(el('h3', `Hộp thông báo cập nhật (${st.notifications.length})`));
        for (const n of st.notifications.slice(0, 15)) {
          const row = el('div', undefined, 'tt-noti-row' + (n.read ? '' : ' unread'));
          row.append(
            el('span', n.summary),
            el('small', n.updatedAt ? viDate(String(n.updatedAt).slice(0, 10)) : ''),
            btn('Xem', () => { const h = byId.get(n.hotelId); if (h) store.markHotelRead(h); onOpenHotel?.(n.hotelId); }, 'action soft')
          );
          panel.append(row);
        }
      }
      return;
    }

    if (activeTab === 'quotes') {
      if (!st.savedQuotes.length) {
        panel.append(el('p', 'Chưa có báo giá nào được lưu. Mở một khách sạn và bấm "Tạo báo giá gửi khách" → "Lưu báo giá" để dùng lại nhanh.', 'p4note'));
        return;
      }
      for (const q of st.savedQuotes) {
        const card = el('article', undefined, 'p4block tt-saved-quote-card');
        card.append(
          el('h3', `${q.hotelName} · ${q.roomName || 'Hạng phòng'}`),
          el('p', `Ngày ở: ${viDate(q.fromDate)} – ${viDate(q.toDate)} · ${q.rooms} phòng · ${q.adults} NL${q.children ? ' · ' + q.children + ' TE' : ''}`),
          el('p', `Tổng giá báo khách: ${q.sellingTotal ? formatPrice(q.sellingTotal) : 'Liên hệ'}`, 'tt-quote-total-line')
        );
        const acts = el('div', undefined, 'p4controls');
        const bookSavedBtn = btn('Chốt đơn & gửi Sales', () => triggerCtvCornerBooking({
          quoteCode: q.quoteCode || '',
          productTitle: `${q.hotelName || 'Khách sạn'}${q.roomName ? ` · ${q.roomName}` : ''}`,
          stayDates: (q.fromDate && q.toDate) ? `${viDate(q.fromDate)} – ${viDate(q.toDate)}` : '',
          paxSummary: `${q.rooms || 1} phòng · ${q.adults || 2} NL${q.children ? ` · ${q.children} TE` : ''}`,
          totalVnd: Number(q.sellingTotal || 0) || null,
          extraBody: q.quoteText || ''
        }), 'action p4primary');
        bookSavedBtn.setAttribute('data-tt-booking-entry', 'ctv_corner');
        bookSavedBtn.setAttribute('data-ctv-saved-quote-book', String(q.id || ''));
        acts.append(
          bookSavedBtn,
          btn('Sao chép lại gửi Zalo', () => onCopy?.(q.quoteText), 'action soft'),
          btn('Sửa ngày / số phòng', () => onEditQuote?.(q), 'action soft'),
          btn('Xóa', () => { store.deleteSavedQuote(q.id); onSyncProfile?.(); draw(); }, 'action soft')
        );
        card.append(acts);
        panel.append(card);
      }
      return;
    }

    if (activeTab === 'requests') {
      const merged = new Map();
      for (const r of [...(remoteRequests || []), ...(st.supportRequests || [])]) {
        if (!r) continue;
        const k = r.idempotencyKey || r.requestCode || r.id;
        if (!merged.has(k)) merged.set(k, r);
      }
      const list = [...merged.values()].sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      if (!list.length) {
        panel.append(el('p', 'Bạn chưa gửi yêu cầu nào. Bấm "Muốn Times làm gì cho bạn?" để đề nghị thêm giá, giá tốt hơn hoặc góp ý.', 'p4note'));
        return;
      }
      for (const r of list) {
        const card = el('article', undefined, 'p4block tt-req-card');
        const headRow = el('div', undefined, 'tt-fav-top');
        headRow.append(
          el('strong', `${r.requestCode || 'TT'} · ${r.typeLabel || 'Yêu cầu hỗ trợ'}`),
          el('span', SUPPORT_STATUS_LABELS[r.status] || r.status || 'Đã nhận', 'tt-status-chip')
        );
        card.append(headRow);
        if (r.hotelName) card.append(el('p', 'Khách sạn: ' + r.hotelName));
        card.append(el('p', r.content || ''));
        card.append(el('small', `Đầu mối xử lý: ${r.ownerLabel || 'Times Travel'} · ${r.createdAt ? viDate(String(r.createdAt).slice(0, 10)) : ''}`, 'p4note'));
        if (r.replyText) {
          const rep = el('div', 'Phản hồi từ Times: ' + r.replyText, 'tt-req-reply');
          card.append(rep);
        }
        panel.append(card);
      }
      return;
    }

    if (activeTab === 'orders') {
      const ordList = Array.isArray(bookings) ? bookings : [];
      panel.append(el('h3', `Đơn hàng của tôi (${ordList.length})`));
      if (!ordList.length) {
        panel.append(el('p', 'Bạn chưa có đơn hàng nào gửi qua hệ thống. Bấm "Chốt đơn & gửi Sales" tại bảng giá khách sạn để tạo đơn và tích điểm (2 điểm / đêm phòng cho đơn đặt qua Web; 1 điểm / đêm phòng cho đơn đặt ngoài Web — chỉ tính phòng khách sạn/villa).', 'p4note'));
        return;
      }
      for (const ord of ordList) {
        const card = el('article', undefined, 'p4block tt-req-card');
        const headRow = el('div', undefined, 'tt-fav-top');
        headRow.append(
          el('strong', `${ord.orderCode || ord.orderId || 'Đơn hàng'} · ${ord.hotelName || 'Dịch vụ lưu trú'}`),
          el('span', ord.status || 'Mới nhận', 'tt-status-chip')
        );
        card.append(headRow);
        const meta = [
          ord.quotedRoomNights ? `${ord.quotedRoomNights} đêm phòng` : '',
          ord.paymentReconciled ? 'Đã đối soát thu đủ' : '',
          ord.assignedSalesName ? `Sales: ${ord.assignedSalesName}` : '',
          ord.createdAt ? viDate(String(ord.createdAt).slice(0, 10)) : ''
        ].filter(Boolean).join(' · ');
        if (meta) card.append(el('p', meta, 'p4note'));
        if (ord.summary) card.append(el('p', ord.summary));
        panel.append(card);
      }
      return;
    }

    if (activeTab === 'rewards') {
      const summary = loyaltyDetail?.summary || loyaltyDetail?.rewards || loyaltyDetail || {};
      const cfg = loyaltyDetail?.config || DEFAULT_LOYALTY_CONFIG;
      const pointValue = Number(cfg.pointValueVnd || 1000);
      const usablePoints = Math.max(0, Number(summary.usablePoints ?? 0));
      const tierPoints = Math.max(0, Number(summary.tierPoints ?? usablePoints));
      const pointDebt = Math.max(0, Number(summary.pointDebt ?? 0));
      // v6.8.13 (#5): Điểm chờ = đã ghi nhận nhưng chỉ chuyển sang khả dụng sau check-out + đối soát thu đủ 100%.
      const pendingPoints = Math.max(0, Number(summary.pendingPoints ?? 0));
      const tierInfo = summary.tierLabel
        ? { key: String(summary.tierKey || summary.tier || 'SILVER'), label: String(summary.tierLabel) }
        : (resolveCtvTier(tierPoints, cfg) || { key: 'SILVER', label: 'Hạng Bạc' });
      const tierDisplayList = Array.isArray(summary.tiers) && summary.tiers.length
        ? summary.tiers
        : (Array.isArray(cfg.tiers) ? cfg.tiers : []);
      const tierRuleText = tierDisplayList
        .map((t) => `${t.label}: ${t.configured === false ? 'Chưa cấu hình' : (Number(t.minPoints) > 0 ? `>= ${t.minPoints} điểm` : '0 điểm')}`)
        .join(' · ');
      const unconfiguredTiers = tierDisplayList.filter((t) => t && t.key !== 'SILVER' && t.configured === false);
      const nextTierInfo = summary.nextTier || null;
      const progressText = nextTierInfo
        ? `Còn ${Math.max(0, Number(summary.pointsToNextTier ?? 0))} điểm xét hạng nữa để lên ${nextTierInfo.label}.`
        : (unconfiguredTiers.length
          ? unconfiguredTiers.map((t) => `${t.label}: Chưa cấu hình`).join(' · ')
          : 'Bạn đang ở hạng cao nhất hiện có.');

      const walletCard = el('article', undefined, 'p4block tt-loyalty-wallet');
      walletCard.setAttribute('data-ctv-loyalty-wallet', '1');
      walletCard.append(
        el('div', `${tierInfo.label} · ${usablePoints} điểm khả dụng`, 'tt-loyalty-wallet-head'),
        el('p', `Giá trị quy đổi: ${formatVndDot(usablePoints * pointValue)} (1 điểm = ${formatVndDot(pointValue)} · Tích 2 điểm / đêm phòng cho đơn đặt qua Web và 1 điểm / đêm phòng cho đơn đặt ngoài Web — chỉ tính phòng khách sạn/villa sau khi hoàn tất & đối soát thu đủ).`, 'p4note'),
        el('p', `Điểm xét hạng: ${tierPoints} điểm (${tierRuleText || 'Hạng Bạc: 0 điểm'}).`, 'p4note')
      );
      const pointsGuideBox = el('div', undefined, 'tt-loyalty-points-guide');
      pointsGuideBox.setAttribute('data-ctv-loyalty-points-guide', '1');
      pointsGuideBox.style.cssText = 'border:1px solid #E8E2DA;border-radius:10px;padding:10px 12px;background:#FAF8F5;margin:8px 0';
      const pointsGuideTitle = el('strong', 'Quy tắc tích điểm CTV');
      const pointsGuideList = el('ul', undefined, 'tt-policy-list');
      pointsGuideList.append(
        el('li', 'Đơn đặt qua Web: 2 điểm / đêm phòng (chỉ tính phòng khách sạn/villa).'),
        el('li', 'Đơn đặt ngoài Web: 1 điểm / đêm phòng (chỉ tính phòng khách sạn/villa).'),
        el('li', `Quy đổi giá trị tham chiếu: 1 điểm = ${formatVndDot(pointValue)}.`)
      );
      pointsGuideBox.append(pointsGuideTitle, pointsGuideList);
      walletCard.append(pointsGuideBox);
      const statGrid = el('div', undefined, 'tt-loyalty-stats');
      statGrid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:10px 0';
      for (const [statKey, statLabel, statValue] of [
        ['usable', 'Điểm khả dụng', String(usablePoints)],
        ['pending', 'Điểm chờ', String(pendingPoints)],
        ['tier-points', 'Điểm xét hạng', String(tierPoints)],
        ['tier', 'Hạng hiện tại', tierInfo.label]
      ]) {
        const box = el('div', undefined, 'tt-loyalty-stat');
        box.setAttribute('data-ctv-loyalty-stat', statKey);
        box.style.cssText = 'border:1px solid #E8E2DA;border-radius:12px;padding:10px 12px;background:#fff';
        const lbl = el('div', statLabel, 'p4note');
        const val = el('strong', statValue);
        val.style.cssText = 'display:block;font-size:18px;margin-top:2px';
        box.append(lbl, val);
        statGrid.append(box);
      }
      walletCard.append(statGrid);
      const pendingNote = el('p', 'Điểm chờ được cộng sau khi khách check-out và Kế toán đối soát thu đủ 100%; hệ thống tự chuyển sang điểm khả dụng khi đến hạn.', 'p4note');
      pendingNote.setAttribute('data-ctv-loyalty-pending-note', '1');
      const progressNote = el('p', `Tiến độ lên hạng: ${progressText}`, 'p4note');
      progressNote.setAttribute('data-ctv-loyalty-progress', '1');
      walletCard.append(pendingNote, progressNote, el('p', 'Tính năng đổi điểm thành quà hoặc tiền chưa mở; điểm hiện chỉ dùng để tích lũy và xét hạng.', 'p4note'));
      if (pointDebt > 0) {
        const debtEl = el('p', `Công nợ điểm đang khấu trừ (pointDebt): ${pointDebt} điểm — sẽ tự động trừ dần ở các đơn hoàn tất kế tiếp.`, 'tt-loyalty-debt-note');
        debtEl.setAttribute('data-ctv-point-debt', String(pointDebt));
        walletCard.append(debtEl);
      }
      panel.append(walletCard);

      // v6.8.13 (#5): per-order history of this CTV only (pending + credited), no NET price / wallet data.
      const pendingHist = Array.isArray(loyaltyDetail?.pendingItems) ? loyaltyDetail.pendingItems : [];
      const orderHist = Array.isArray(loyaltyDetail?.orderHistory) ? loyaltyDetail.orderHistory : [];
      const histRows = [
        ...pendingHist.map((p) => ({
          orderCode: p.orderCode,
          channel: p.sourceChannel,
          dateText: p.checkOut ? viDate(p.checkOut) : '—',
          statusText: 'Điểm chờ (cộng sau check-out và đối soát đủ 100%)',
          points: Number(p.pendingPoints || 0)
        })),
        ...orderHist.map((r) => ({
          orderCode: r.orderCode,
          channel: r.sourceChannel,
          dateText: r.createdAt ? viDate(String(r.createdAt).slice(0, 10)) : '—',
          statusText: /REVERSAL/i.test(String(r.type || '')) ? 'Đã hoàn / điều chỉnh giảm' : (/ADJUST/i.test(String(r.type || '')) ? 'Điều chỉnh' : 'Đã cộng điểm khả dụng'),
          points: Number(r.pointsDelta || 0)
        }))
      ];
      panel.append(el('h3', `Lịch sử điểm theo đơn (${histRows.length})`));
      if (!histRows.length) {
        panel.append(el('p', 'Chưa có đơn nào phát sinh điểm. Điểm sẽ hiển thị tại đây sau khi đơn được đối soát thu đủ.', 'p4note'));
      } else {
        const hWrap = el('div', undefined, 'p4scroll');
        const hTbl = el('table', undefined, 'p4table tt-loyalty-order-tbl');
        const hHead = el('thead');
        const hHr = el('tr');
        for (const hTxt of ['Đơn hàng', 'Nguồn', 'Ngày', 'Trạng thái', 'Điểm']) hHr.append(el('th', hTxt));
        hHead.append(hHr);
        hTbl.append(hHead);
        const hBody = el('tbody');
        for (const r of histRows.slice(0, 30)) {
          const tr = el('tr');
          tr.append(
            el('td', r.orderCode || '—'),
            el('td', r.channel === 'zalo' ? 'Zalo' : (r.channel === 'web' ? 'Web' : '—')),
            el('td', r.dateText),
            el('td', r.statusText),
            el('td', (r.points >= 0 ? '+' : '') + String(r.points))
          );
          hBody.append(tr);
        }
        hTbl.append(hBody);
        hWrap.append(hTbl);
        panel.append(hWrap);
      }

      const ledgerEntries = Array.isArray(loyaltyDetail?.recentLedger)
        ? loyaltyDetail.recentLedger
        : (Array.isArray(summary.recentLedger) ? summary.recentLedger : []);
      panel.append(el('h3', `Lịch sử sổ cái điểm thưởng (${ledgerEntries.length})`));
      if (!ledgerEntries.length) {
        panel.append(el('p', 'Chưa có giao dịch cộng hoặc hoàn điểm nào.', 'p4note'));
      } else {
        const lWrap = el('div', undefined, 'p4scroll');
        const tbl = el('table', undefined, 'p4table tt-loyalty-ledger-tbl');
        const th = el('thead'), hr = el('tr');
        for (const hTxt of ['Ngày', 'Đơn hàng / Diễn giải', 'Điểm khả dụng', 'Điểm xét hạng']) hr.append(el('th', hTxt));
        th.append(hr);
        tbl.append(th);
        const tb = el('tbody');
        for (const entry of ledgerEntries.slice(0, 20)) {
          const tr = el('tr');
          const dt = entry.createdAt ? viDate(String(entry.createdAt).slice(0, 10)) : '—';
          const isRev = String(entry.type || '').toUpperCase() === 'REVERSAL';
          const fallbackDelta = isRev
            ? -Math.abs(Number(entry.reversedPoints || entry.points || 0))
            : Number(entry.earnedPoints ?? entry.points ?? 0);
          const deltaU = Number(entry.usableDelta ?? fallbackDelta);
          const deltaT = Number(entry.tierDelta ?? fallbackDelta);
          tr.append(
            el('td', dt),
            el('td', entry.note || entry.orderCode || entry.orderId || entry.type || 'Cập nhật điểm'),
            el('td', (deltaU >= 0 ? '+' : '') + String(deltaU)),
            el('td', (deltaT >= 0 ? '+' : '') + String(deltaT))
          );
          tb.append(tr);
        }
        tbl.append(tb);
        lWrap.append(tbl);
        panel.append(lWrap);
      }

      const prog = computeMilestoneProgress(incentives, bookings, user?.uid || '');
      const mCard = el('article', undefined, 'p4block tt-milestone-card');
      mCard.append(
        el('h3', prog.title),
        el('p', prog.statusText, 'tt-milestone-headline'),
        el('div', undefined, 'tt-progress-track')
      );
      const barFill = el('div', undefined, 'tt-progress-fill');
      barFill.style.width = prog.pct + '%';
      mCard.querySelector('.tt-progress-track').append(barFill);
      mCard.append(el('p', `Đêm phòng đã xác nhận hoàn tất: ${prog.confirmedNights} đêm · Tạm tính (chưa check-out): ${prog.pendingNights} đêm. Quyền lợi được cộng dồn theo tài khoản CTV (tách booking không làm tăng thưởng).`, 'p4note'));
      const tierList = el('ul', undefined, 'tt-policy-list');
      for (const t of prog.tiers) {
        tierList.append(el('li', `Mốc ${t.nights} đêm phòng: ${t.reward}${prog.confirmedNights >= t.nights ? ' (Đã đạt)' : ''}`));
      }
      mCard.append(tierList);
      panel.append(mCard);

      const bonuses = (incentives?.pushBonuses || []).filter(b => b && b.active !== false);
      panel.append(el('h3', `Sản phẩm đang có thưởng thêm (${bonuses.length})`));
      if (!bonuses.length) {
        panel.append(el('p', 'Hiện chưa có đợt thưởng đẩy bán riêng. Khi Times mở đợt mới, nhãn "Có thưởng thêm" sẽ hiện ngay cạnh khách sạn.', 'p4note'));
      } else {
        for (const b of bonuses) {
          const c = el('article', undefined, 'p4block tt-inc-card');
          c.append(el('strong', b.title || b.hotelName || 'Chương trình thưởng thêm'));
          if (b.reward) c.append(el('p', 'Quyền lợi: ' + b.reward, 'tt-inc-reward'));
          if (b.stayDates) c.append(el('p', 'Ngày ở áp dụng: ' + b.stayDates, 'p4note'));
          if (b.hotelId) c.append(btn('Xem bảng giá KS', () => onOpenHotel?.(b.hotelId), 'action soft'));
          panel.append(c);
        }
      }
      return;
    }

    if (activeTab === 'matched') {
      const provSet = [...new Set((hotels || []).map(h => h.province).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
      panel.append(el('p', 'Chọn các điểm đến bạn hay bán (VD: Đà Nẵng, Hội An, Phú Quốc). Khi quay lại, Times sẽ ưu tiên hiện sản phẩm phù hợp trên trang chủ:', 'p4note'));
      const chips = el('div', undefined, 'tt-prov-watch-chips');
      for (const p of provSet) {
        const active = st.watchedProvinces.includes(p);
        chips.append(btn(p, () => { store.toggleWatchedProvince(p); onSyncProfile?.(); draw(); }, active ? 'action p4primary' : 'action soft'));
      }
      panel.append(chips);
      const matched = st.watchedProvinces.length
        ? (hotels || []).filter(h => st.watchedProvinces.includes(h.province)).slice(0, 12)
        : (hotels || []).slice(0, 8);
      const grid = el('div', undefined, 'tt-fav-grid');
      for (const h of matched) {
        const c = el('article', undefined, 'p4block tt-fav-card');
        c.append(
          el('strong', h.hotelName),
          el('p', [h.province, Number.isSafeInteger(h.minPrice) ? 'Từ ' + formatPrice(h.minPrice) + '/đêm' : 'Liên hệ Sales'].filter(Boolean).join(' · '), 'p4note'),
          btn('Mở bảng giá', () => onOpenHotel?.(h.id), 'action soft')
        );
        grid.append(c);
      }
      panel.append(grid);
    }
  };

  draw();
}
