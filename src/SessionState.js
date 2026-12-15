/* TimesTravelCTV v4.11 | Session-Scoped JSON Route & Scroll State
 * Giữ trọn bộ vị trí người dùng đang đứng (tab, khách sạn/tour, tìm kiếm/điểm đến, bộ lọc ngày,
 * vị trí cuộn trang + cuộn danh sách cột trái) trong sessionStorage:
 * - F5 / Reload hoặc chuyển qua tab/ứng dụng khác rồi quay lại -> giữ nguyên 100% vị trí & phiên.
 * - Đóng hẳn tab hoặc đóng hẳn Web App (hoặc bấm Đăng xuất) -> tự xóa trắng và quay lại màn hình đăng nhập. */

export const SESSION_STATE_KEY = 'timestravel.appState.v1';

function getStorage(storageArg) {
  if (storageArg) return storageArg;
  try {
    try { if (typeof localStorage !== 'undefined') localStorage.removeItem(SESSION_STATE_KEY); } catch (_) {}
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch (_) { return null; }
}

export function shouldRestoreSavedState(rawHash) {
  const h = String(rawHash || '').replace(/^#/, '').trim();
  // Respect explicit deep links shared via Zalo/clipboard (e.g. #hotel/<id>, #stay/<id>, #voucher, #catalog)
  if (!h || h === 'hub') return true;
  return false;
}

export function readAppState(storageArg) {
  const st = getStorage(storageArg);
  if (!st) return null;
  try {
    const raw = st.getItem(SESSION_STATE_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== 'object' || obj.v !== 1) return null;
    return obj;
  } catch (_) {
    return null;
  }
}

export function saveAppState(stateObj, storageArg) {
  const st = getStorage(storageArg);
  if (!st || !stateObj || typeof stateObj !== 'object') return false;
  try {
    const clean = {
      v: 1,
      route: String(stateObj.route || 'hub'),
      routeArg: String(stateObj.routeArg || ''),
      hubTab: String(stateObj.hubTab || 'hotels'),
      selectedId: stateObj.selectedId ? String(stateObj.selectedId) : null,
      selectedItemKind: stateObj.selectedItemKind ? String(stateObj.selectedItemKind) : null,
      detailView: stateObj.detailView === 'album' ? 'album' : 'rates',
      q: String(stateObj.q || ''),
      province: String(stateObj.province || ''),
      stay: stateObj.stay && typeof stateObj.stay === 'object' ? {
        hotelId: String(stateObj.stay.hotelId || ''),
        from: String(stateObj.stay.from || ''),
        to: String(stateObj.stay.to || ''),
        rooms: Number(stateObj.stay.rooms) || 1,
        adults: Number(stateObj.stay.adults) || 2,
        ages: String(stateObj.stay.ages || ''),
        market: String(stateObj.stay.market || 'domestic'),
        segment: String(stateObj.stay.segment || 'FIT')
      } : null,
      scrollY: Math.max(0, Math.round(Number(stateObj.scrollY) || 0)),
      leftScrollTop: Math.max(0, Math.round(Number(stateObj.leftScrollTop) || 0)),
      detailScrollTop: Math.max(0, Math.round(Number(stateObj.detailScrollTop) || 0)),
      savedAt: new Date().toISOString()
    };
    st.setItem(SESSION_STATE_KEY, JSON.stringify(clean));
    return true;
  } catch (_) {
    return false;
  }
}

export function patchAppState(patch, storageArg) {
  const prev = readAppState(storageArg) || { v: 1 };
  const next = { ...prev, ...(patch || {}) };
  if (patch && patch.stay && prev.stay) {
    next.stay = { ...prev.stay, ...patch.stay };
  }
  return saveAppState(next, storageArg);
}

export function clearAppState(storageArg) {
  const st = getStorage(storageArg);
  if (!st) return false;
  try {
    st.removeItem(SESSION_STATE_KEY);
    return true;
  } catch (_) {
    return false;
  }
}
