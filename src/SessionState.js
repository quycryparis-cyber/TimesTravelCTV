/* TimesTravelCTV v4.11 | Session-Scoped JSON Route & Scroll State
 * Giữ trọn bộ vị trí người dùng đang đứng (tab, khách sạn/tour, tìm kiếm/điểm đến, bộ lọc ngày,
 * vị trí cuộn trang + cuộn danh sách cột trái) trong sessionStorage:
 * - F5 / Reload hoặc chuyển qua tab/ứng dụng khác rồi quay lại -> giữ nguyên 100% vị trí & phiên.
 * - Đóng hẳn tab hoặc đóng hẳn Web App (hoặc bấm Đăng xuất) -> tự xóa trắng và quay lại màn hình đăng nhập. */

export const SESSION_STATE_KEY = 'timestravel.appState.v1';
export const PENDING_DEEP_LINK_KEY = 'tt.pendingDeepLink.v1';
export const PENDING_DEEP_LINK_TTL_MS = 30 * 60 * 1000;
const VALID_DEEP_LINK_KINDS = new Set(['hotel', 'tickets', 'landtours']);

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

function getPendingStorage(storageArg) {
  if (storageArg) return storageArg;
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch (_) {
    return null;
  }
}

export function savePendingDeepLink(parsed, storageArg, nowMs = Date.now()) {
  const st = getPendingStorage(storageArg);
  if (!st || !parsed || typeof parsed !== 'object') return false;
  const kind = String(parsed.kind || '').trim().toLowerCase();
  const id = String(parsed.id || '').trim();
  if (!VALID_DEEP_LINK_KINDS.has(kind) || !id) return false;
  const ts = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const canonicalHash = String(parsed.canonicalHash || `#${kind}/${encodeURIComponent(id)}`).trim();
  try {
    st.setItem(PENDING_DEEP_LINK_KEY, JSON.stringify({
      v: 1,
      kind,
      id,
      canonicalHash,
      savedAt: ts
    }));
    return true;
  } catch (_) {
    return false;
  }
}

export function clearPendingDeepLink(storageArg) {
  const st = getPendingStorage(storageArg);
  if (!st) return false;
  try {
    st.removeItem(PENDING_DEEP_LINK_KEY);
    return true;
  } catch (_) {
    return false;
  }
}

export function readPendingDeepLink(storageArg, nowMs = Date.now()) {
  const st = getPendingStorage(storageArg);
  if (!st) return null;
  try {
    const raw = st.getItem(PENDING_DEEP_LINK_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== 'object' || obj.v !== 1) {
      clearPendingDeepLink(st);
      return null;
    }
    const kind = String(obj.kind || '').trim().toLowerCase();
    const id = String(obj.id || '').trim();
    const savedAt = Number(obj.savedAt);
    const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
    if (!VALID_DEEP_LINK_KINDS.has(kind) || !id || !Number.isFinite(savedAt)) {
      clearPendingDeepLink(st);
      return null;
    }
    if (now - savedAt > PENDING_DEEP_LINK_TTL_MS) {
      clearPendingDeepLink(st);
      return null;
    }
    return {
      kind,
      id,
      canonicalHash: String(obj.canonicalHash || `#${kind}/${encodeURIComponent(id)}`).trim(),
      savedAt
    };
  } catch (_) {
    clearPendingDeepLink(st);
    return null;
  }
}
