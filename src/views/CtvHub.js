/* TimesTravelCTV v4.0 | Khách sạn Yêu thích & Góc riêng của CTV (chuẩn tài liệu PDF 14/12/2026 + Ảnh 5)
 * - Nút Yêu thích / Đã yêu thích nhất quán trên danh sách và trang chi tiết
 * - Hoạt động với cả mã truy cập (localStorage) và đồng bộ Firestore khi đăng nhập tài khoản
 * - 5 mục Góc riêng CTV: Khách sạn yêu thích · Báo giá đã lưu · Yêu cầu của tôi · Ưu đãi & Thưởng · Sản phẩm phù hợp */

import { viDate, formatPrice } from '../PortalData.js';
import { computeMilestoneProgress } from './CtvTools.js';
import { SUPPORT_STATUS_LABELS } from './SupportIntake.js';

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
  user = {},
  initialTab = 'favorites',
  onOpenHotel,
  onEditQuote,
  onCopy,
  onOpenSupport,
  onEnablePush,
  onSyncProfile
}) {
  if (!host || !store) return;
  let activeTab = initialTab;

  const draw = () => {
    host.replaceChildren();
    const st = store.getState();
    const byId = new Map((hotels || []).map(h => [h.id, h]));

    const head = el('div', undefined, 'tt-ctv-corner-head');
    head.append(
      el('h2', 'Góc làm việc của CTV'),
      btn('Muốn Times làm gì cho bạn?', () => onOpenSupport?.({ typeId: 'add_price' }), 'action p4primary')
    );
    host.append(head);

    const tabs = [
      ['favorites', `Khách sạn yêu thích (${Object.keys(st.favorites).length})`],
      ['quotes', `Báo giá đã lưu (${st.savedQuotes.length})`],
      ['requests', `Yêu cầu của tôi (${Math.max(st.supportRequests.length, remoteRequests.length)})`],
      ['rewards', 'Ưu đãi & Thưởng mốc đêm'],
      ['matched', 'Sản phẩm phù hợp']
    ];
    const bar = el('div', undefined, 'p4controls tt-ctv-tabs');
    for (const [id, lbl] of tabs) {
      bar.append(btn(lbl, () => { activeTab = id; draw(); }, activeTab === id ? 'action p4primary' : 'action soft'));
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
        acts.append(
          btn('Sao chép lại gửi Zalo', () => onCopy?.(q.quoteText), 'action p4primary'),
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

    if (activeTab === 'rewards') {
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
