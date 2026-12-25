/**
 * Times Travel CTV v6.8.42 (T21-M02) — Unified Cross-Portal Service Cart Store
 * Supports CTV & Sales across all product lines:
 *   hotel | allotment | combo | landtour | ticket | flight | car | other
 * Invariants:
 *   - Scoped per user/account key in localStorage (isolated across different accounts)
 *   - Generates immutable cartId and per-line cartLineId (never creates TIMESBK or fake 0đ totals)
 *   - Price missing/unconfirmed is marked priceConfirmed: false ('Cần Sales kiểm'), never coerced to 0đ
 *   - Removing or sending selected lines NEVER drops unselected lines or affects submitted orders/requests
 */

const CART_STORAGE_PREFIX = 'tt_service_cart_v1::';
const ALLOWED_SERVICE_TYPES = new Set([
  'hotel',
  'allotment',
  'combo',
  'landtour',
  'ticket',
  'flight',
  'car',
  'other'
]);

const SERVICE_TYPE_LABELS = Object.freeze({
  hotel: 'Khách sạn / Resort',
  allotment: 'Quỹ phòng / Commit',
  combo: 'Combo trọn gói',
  landtour: 'Landtour / Tour',
  ticket: 'Vé vui chơi',
  flight: 'Vé máy bay',
  car: 'Xe đưa đón',
  other: 'Dịch vụ khác'
});

function genId(prefix = 'cl') {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID()}`;
    }
  } catch { /* fallback */ }
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function cleanStr(val, max = 300) {
  return String(val ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
}

function cleanMultiStr(val, max = 2000) {
  return String(val ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
}

function normalizeScopeKey(rawKey) {
  const s = String(rawKey || 'guest').trim().toLowerCase().replace(/[^a-z0-9._@-]/g, '_').slice(0, 96);
  return s || 'guest';
}

function normalizePriceNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

export function normalizeCartLine(raw = {}) {
  const svcRaw = String(raw.serviceType || 'other').trim().toLowerCase();
  const serviceType = ALLOWED_SERVICE_TYPES.has(svcRaw) ? svcRaw : 'other';
  const confirmedTotal = normalizePriceNumber(raw.totalVnd ?? raw.totalPrice ?? raw.priceVnd);
  const priceConfirmed = Boolean(raw.priceConfirmed !== false && confirmedTotal !== null);
  const qty = Math.max(1, Math.min(99, Math.floor(Number(raw.qty ?? raw.rooms ?? raw.quantity ?? 1) || 1)));
  return {
    cartLineId: cleanStr(raw.cartLineId || '', 64) || genId('cl'),
    serviceType,
    serviceLabel: SERVICE_TYPE_LABELS[serviceType] || 'Dịch vụ',
    productId: cleanStr(raw.productId || raw.hotelId || raw.ticketId || raw.tourId || '', 96),
    productName: cleanStr(raw.productName || raw.title || raw.hotelName || 'Dịch vụ chưa đặt tên', 200),
    supplierCode: cleanStr(raw.supplierCode || '', 40).toUpperCase(),
    supplierName: cleanStr(raw.supplierName || raw.productName || '', 180),
    programName: cleanStr(raw.programName || '', 160),
    roomOrVariant: cleanStr(raw.roomOrVariant || raw.roomName || raw.ticketName || '', 200),
    checkIn: cleanStr(raw.checkIn || raw.useDate || raw.startDate || '', 24),
    checkOut: cleanStr(raw.checkOut || raw.endDate || '', 24),
    nights: Math.max(0, Math.min(90, Math.floor(Number(raw.nights) || 0))),
    qty,
    paxSummary: cleanStr(raw.paxSummary || '', 160),
    adults: Math.max(0, Math.min(99, Math.floor(Number(raw.adults) || 0))),
    children: Math.max(0, Math.min(99, Math.floor(Number(raw.children) || 0))),
    infants: Math.max(0, Math.min(99, Math.floor(Number(raw.infants) || 0))),
    childAgesText: cleanStr(raw.childAgesText || '', 120),
    unitPriceVnd: normalizePriceNumber(raw.unitPriceVnd),
    totalVnd: priceConfirmed ? confirmedTotal : null,
    priceConfirmed,
    priceStatusLabel: priceConfirmed ? '' : cleanStr(raw.priceStatusLabel || 'Cần Sales kiểm', 80),
    quoteCode: cleanStr(raw.quoteCode || '', 48).toUpperCase(),
    summaryText: cleanMultiStr(raw.summaryText || '', 2000),
    notes: cleanMultiStr(raw.notes || '', 600),
    selected: raw.selected !== false,
    addedAt: cleanStr(raw.addedAt || '', 40) || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}

export function computeCartTotals(lines = []) {
  const list = Array.isArray(lines) ? lines : [];
  let confirmedSumVnd = 0;
  let confirmedCount = 0;
  let pendingPriceCount = 0;
  for (const ln of list) {
    if (!ln) continue;
    if (ln.priceConfirmed && Number.isFinite(ln.totalVnd) && ln.totalVnd > 0) {
      confirmedSumVnd += Math.round(ln.totalVnd);
      confirmedCount += 1;
    } else {
      pendingPriceCount += 1;
    }
  }
  return {
    lineCount: list.length,
    confirmedCount,
    pendingPriceCount,
    confirmedSumVnd,
    hasUnconfirmedItems: pendingPriceCount > 0,
    isEstimatedOnly: pendingPriceCount > 0 || list.length === 0
  };
}

export class ServiceCartStore {
  constructor({ scopeKey = 'guest', storage = null } = {}) {
    this._scopeKey = normalizeScopeKey(scopeKey);
    this._storage = storage || (typeof globalThis !== 'undefined' && globalThis.localStorage ? globalThis.localStorage : null);
    this._listeners = new Set();
    this._state = this._load();
  }

  _storageKey() {
    return `${CART_STORAGE_PREFIX}${this._scopeKey}`;
  }

  _load() {
    const empty = { cartId: genId('cart'), scopeKey: this._scopeKey, lines: [], updatedAt: '' };
    if (!this._storage) return empty;
    try {
      const raw = this._storage.getItem(this._storageKey());
      if (!raw) return empty;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return empty;
      const lines = Array.isArray(parsed.lines) ? parsed.lines.map((l) => normalizeCartLine(l)) : [];
      return {
        cartId: cleanStr(parsed.cartId || '', 64) || genId('cart'),
        scopeKey: this._scopeKey,
        lines,
        updatedAt: cleanStr(parsed.updatedAt || '', 40)
      };
    } catch {
      return empty;
    }
  }

  _save() {
    this._state.updatedAt = new Date().toISOString();
    if (this._storage) {
      try {
        this._storage.setItem(this._storageKey(), JSON.stringify(this._state));
      } catch { /* ignore quota errors */ }
    }
    this._emit();
  }

  _emit() {
    const snap = this.getSnapshot();
    for (const fn of this._listeners) {
      try { fn(snap); } catch { /* ignore listener errors */ }
    }
  }

  setScope(nextScopeKey) {
    const normalized = normalizeScopeKey(nextScopeKey);
    if (normalized === this._scopeKey) return this.getSnapshot();
    this._scopeKey = normalized;
    this._state = this._load();
    this._emit();
    return this.getSnapshot();
  }

  subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    this._listeners.add(fn);
    return () => { this._listeners.delete(fn); };
  }

  getSnapshot() {
    const lines = this._state.lines.map((l) => ({ ...l }));
    const selectedLines = lines.filter((l) => l.selected !== false);
    return {
      cartId: this._state.cartId,
      scopeKey: this._scopeKey,
      lines,
      selectedLines,
      totals: computeCartTotals(lines),
      selectedTotals: computeCartTotals(selectedLines),
      updatedAt: this._state.updatedAt
    };
  }

  addLine(rawLine) {
    const line = normalizeCartLine(rawLine);
    // Avoid accidental duplicate creation if caller passes an explicit existing cartLineId
    const idx = this._state.lines.findIndex((l) => l.cartLineId === line.cartLineId);
    if (idx >= 0) {
      this._state.lines[idx] = line;
    } else {
      this._state.lines.push(line);
    }
    this._save();
    return line;
  }

  updateLine(cartLineId, patch = {}) {
    const idx = this._state.lines.findIndex((l) => l.cartLineId === cartLineId);
    if (idx < 0) return null;
    const prev = this._state.lines[idx];
    const next = normalizeCartLine({ ...prev, ...patch, cartLineId: prev.cartLineId, addedAt: prev.addedAt });
    this._state.lines[idx] = next;
    this._save();
    return next;
  }

  toggleSelect(cartLineId, selected) {
    return this.updateLine(cartLineId, { selected: Boolean(selected) });
  }

  selectAll(selected = true) {
    const flag = Boolean(selected);
    this._state.lines = this._state.lines.map((l) => ({ ...l, selected: flag }));
    this._save();
    return this.getSnapshot();
  }

  removeLine(cartLineId) {
    const before = this._state.lines.length;
    this._state.lines = this._state.lines.filter((l) => l.cartLineId !== cartLineId);
    if (this._state.lines.length !== before) {
      this._save();
      return true;
    }
    return false;
  }

  removeLines(cartLineIds = []) {
    const idSet = new Set(Array.isArray(cartLineIds) ? cartLineIds.map((x) => String(x || '')) : []);
    if (!idSet.size) return 0;
    const before = this._state.lines.length;
    this._state.lines = this._state.lines.filter((l) => !idSet.has(l.cartLineId));
    const removed = before - this._state.lines.length;
    if (removed > 0) this._save();
    return removed;
  }

  clearAll() {
    if (!this._state.lines.length) return 0;
    const removed = this._state.lines.length;
    this._state.lines = [];
    this._save();
    return removed;
  }
}

let sharedCartSingleton = null;
export function getSharedServiceCart(scopeKey = '') {
  if (!sharedCartSingleton) {
    sharedCartSingleton = new ServiceCartStore({ scopeKey: scopeKey || 'guest' });
  } else if (scopeKey) {
    sharedCartSingleton.setScope(scopeKey);
  }
  return sharedCartSingleton;
}
