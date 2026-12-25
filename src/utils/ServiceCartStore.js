/**
 * Times Travel CTV v6.9.4 (T21-M02 + T23-M05) — Unified Cross-Portal Service Cart Store
 * Supports CTV & Sales across all product lines:
 *   hotel | allotment | combo | landtour | ticket | flight | car | other
 * Invariants:
 *   - Scoped per user/account key in localStorage (isolated across different accounts)
 *   - Generates immutable cartId and per-line cartLineId (never creates TIMESBK or fake 0đ totals)
 *   - Price missing/unconfirmed is marked priceConfirmed: false ('Cần Sales kiểm'), never coerced to 0đ
 *   - Per-line independent useDate with live validity / stop-sale / zero-price revalidation
 *   - Hard checkout lock on expired, stop-sale, or invalid 0đ/missing-price lines
 *   - Removing or sending selected lines NEVER drops unselected lines or affects submitted orders/requests
 */

const CART_STORAGE_PREFIX = 'tt_service_cart_v1::';
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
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

const BLOCKED_DATE_STATUSES = new Set([
  'expired',
  'out_of_range',
  'stop_sale',
  'price_zero',
  'price_missing',
  'invalid_date',
  'missing_date'
]);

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

function normalizeIsoDay(raw) {
  const s = String(raw ?? '').trim().slice(0, 10);
  if (!ISO_DAY_RE.test(s)) return '';
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return '';
  return s;
}

function formatIsoVi(iso) {
  const norm = normalizeIsoDay(iso);
  if (!norm) return String(iso || '');
  const [y, m, d] = norm.split('-');
  return `${d}/${m}/${y}`;
}

function normalizeStopSaleDates(raw) {
  if (!raw) return [];
  const items = Array.isArray(raw)
    ? raw
    : (typeof raw === 'string' ? raw.split(/[,;\n]+/) : [raw]);
  const out = [];
  for (const item of items) {
    if (!item) continue;
    if (typeof item === 'string') {
      const s = item.trim();
      if (!s) continue;
      const rangeMatch = s.match(/(\d{4}-\d{2}-\d{2})\s*(?:\.\.|to|–|—|-)\s*(\d{4}-\d{2}-\d{2})/i);
      if (rangeMatch) {
        const from = normalizeIsoDay(rangeMatch[1]);
        const to = normalizeIsoDay(rangeMatch[2]);
        if (from && to) {
          out.push(from <= to ? { from, to } : { from: to, to: from });
        }
        continue;
      }
      const single = normalizeIsoDay(s);
      if (single) out.push({ from: single, to: single });
    } else if (typeof item === 'object') {
      const single = normalizeIsoDay(item.date || item.day || '');
      if (single) {
        out.push({ from: single, to: single });
        continue;
      }
      const from = normalizeIsoDay(item.from || item.start || item.startDate || '');
      const to = normalizeIsoDay(item.to || item.end || item.endDate || from);
      if (from && to) {
        out.push(from <= to ? { from, to } : { from: to, to: from });
      }
    }
  }
  return out;
}

function isDateInStopSales(isoDay, stopRanges = []) {
  if (!isoDay || !Array.isArray(stopRanges) || !stopRanges.length) return false;
  return stopRanges.some((r) => r && r.from && r.to && isoDay >= r.from && isoDay <= r.to);
}

/**
 * Evaluates a cart line against its validity window (validFrom..validTo), stopSaleDates,
 * optional checkDateStatus(nextDate, line) callback, and zero/missing price guards.
 */
export function evaluateCartLineDateStatus(line = {}, {
  useDate,
  checkDateStatus = null,
  requireValidPrice = false
} = {}) {
  const safeLine = (line && typeof line === 'object') ? line : {};
  const qty = Math.max(1, Math.min(99, Math.floor(Number(safeLine.qty) || 1)));
  const rawDateStr = useDate !== undefined
    ? String(useDate ?? '').trim()
    : String(safeLine.useDate || safeLine.checkIn || '').trim();
  const targetDate = normalizeIsoDay(rawDateStr);

  const validFrom = normalizeIsoDay(safeLine.validFrom || '');
  const validTo = normalizeIsoDay(safeLine.validTo || '');
  const stopRanges = normalizeStopSaleDates(safeLine.stopSaleDates);

  const baseUnitPriceVnd = normalizePriceNumber(
    safeLine.baseUnitPriceVnd ?? safeLine.unitPriceVnd ?? null
  );
  const baseTotalVnd = normalizePriceNumber(
    safeLine.baseTotalVnd ?? safeLine.totalVnd ?? (baseUnitPriceVnd !== null ? baseUnitPriceVnd * qty : null)
  );

  if (rawDateStr && !targetDate) {
    return {
      status: 'invalid_date',
      blocked: true,
      useDate: rawDateStr,
      priceConfirmed: false,
      unitPriceVnd: null,
      totalVnd: null,
      priceStatusLabel: 'Ngày không hợp lệ',
      message: 'Ngày sử dụng không đúng định dạng — vui lòng chọn lại ngày hợp lệ.'
    };
  }

  if (requireValidPrice && !targetDate) {
    return {
      status: 'missing_date',
      blocked: true,
      useDate: '',
      priceConfirmed: false,
      unitPriceVnd: null,
      totalVnd: null,
      priceStatusLabel: 'Thiếu ngày sử dụng',
      message: 'Vui lòng chọn ngày sử dụng cho dịch vụ này hoặc xóa khỏi giỏ.'
    };
  }

  if (targetDate && isDateInStopSales(targetDate, stopRanges)) {
    return {
      status: 'stop_sale',
      blocked: true,
      useDate: targetDate,
      priceConfirmed: false,
      unitPriceVnd: null,
      totalVnd: null,
      priceStatusLabel: 'Stop Sales / Dừng bán',
      message: `Ngày ${formatIsoVi(targetDate)} đang Stop Sales / dừng bán — không thể chốt theo giá cũ, vui lòng đổi ngày hoặc xóa dòng này.`
    };
  }

  if (targetDate && validTo && targetDate > validTo) {
    return {
      status: 'expired',
      blocked: true,
      useDate: targetDate,
      priceConfirmed: false,
      unitPriceVnd: null,
      totalVnd: null,
      priceStatusLabel: 'Hết hạn hiệu lực',
      message: `Ngày ${formatIsoVi(targetDate)} vượt quá hiệu lực giá (đến ${formatIsoVi(validTo)}) — không thể chốt theo giá cũ, vui lòng đổi ngày hoặc xóa dòng.`
    };
  }

  if (targetDate && validFrom && targetDate < validFrom) {
    return {
      status: 'out_of_range',
      blocked: true,
      useDate: targetDate,
      priceConfirmed: false,
      unitPriceVnd: null,
      totalVnd: null,
      priceStatusLabel: 'Ngoài hiệu lực giá',
      message: `Ngày ${formatIsoVi(targetDate)} trước ngày bắt đầu hiệu lực (${formatIsoVi(validFrom)}) — vui lòng đổi ngày hoặc xóa dòng.`
    };
  }

  if (typeof checkDateStatus === 'function' && targetDate) {
    const res = checkDateStatus(targetDate, { ...safeLine, useDate: targetDate, checkIn: targetDate });
    if (res && typeof res === 'object') {
      const rawStatus = String(res.status || '').trim().toLowerCase();
      if (res.stopSale === true || rawStatus === 'stop_sale' || rawStatus === 'stopsale' || rawStatus === 'stop_sales') {
        return {
          status: 'stop_sale',
          blocked: true,
          useDate: targetDate,
          priceConfirmed: false,
          unitPriceVnd: null,
          totalVnd: null,
          priceStatusLabel: cleanStr(res.priceStatusLabel || 'Stop Sales / Dừng bán', 80),
          message: cleanStr(res.message || `Ngày ${formatIsoVi(targetDate)} đang Stop Sales / dừng bán — vui lòng đổi ngày hoặc xóa dòng.`, 260)
        };
      }
      if (res.expired === true || rawStatus === 'expired' || rawStatus === 'out_of_range') {
        return {
          status: rawStatus === 'out_of_range' ? 'out_of_range' : 'expired',
          blocked: true,
          useDate: targetDate,
          priceConfirmed: false,
          unitPriceVnd: null,
          totalVnd: null,
          priceStatusLabel: cleanStr(res.priceStatusLabel || 'Hết hạn hiệu lực', 80),
          message: cleanStr(res.message || `Bảng giá đã hết hiệu lực cho ngày ${formatIsoVi(targetDate)} — không thể chốt theo giá cũ.`, 260)
        };
      }
      const explicitlyInvalid = res.valid === false
        || res.ok === false
        || res.blocked === true
        || rawStatus === 'price_zero'
        || rawStatus === 'price_missing'
        || rawStatus === 'missing_price'
        || rawStatus === 'invalid';
      if (explicitlyInvalid) {
        const effStatus = (rawStatus === 'price_zero' || rawStatus === 'price_missing')
          ? rawStatus
          : 'price_missing';
        return {
          status: effStatus,
          blocked: true,
          useDate: targetDate,
          priceConfirmed: false,
          unitPriceVnd: null,
          totalVnd: null,
          priceStatusLabel: cleanStr(res.priceStatusLabel || 'Thiếu giá / 0đ', 80),
          message: cleanStr(res.message || `Không có giá hợp lệ (0đ hoặc thiếu giá) cho ngày ${formatIsoVi(targetDate)} — vui lòng đổi ngày hoặc xóa dòng.`, 260)
        };
      }
      const hasPriceField = ('totalVnd' in res) || ('unitPriceVnd' in res) || ('priceVnd' in res) || ('price' in res);
      if (hasPriceField) {
        const nextUnit = normalizePriceNumber(res.unitPriceVnd ?? res.price ?? null);
        const nextTotal = normalizePriceNumber(
          res.totalVnd ?? res.priceVnd ?? (nextUnit !== null ? nextUnit * qty : null)
        );
        if ((nextTotal === null || nextTotal <= 0) && res.isFree !== true) {
          return {
            status: 'price_zero',
            blocked: true,
            useDate: targetDate,
            priceConfirmed: false,
            unitPriceVnd: null,
            totalVnd: null,
            priceStatusLabel: cleanStr(res.priceStatusLabel || 'Thiếu giá / 0đ', 80),
            message: cleanStr(res.message || `Giá ngày ${formatIsoVi(targetDate)} bằng 0đ hoặc thiếu giá — không thể chốt theo giá cũ hoặc 0đ.`, 260)
          };
        }
        if (nextTotal !== null && nextTotal > 0) {
          return {
            status: 'ok',
            blocked: false,
            useDate: targetDate,
            priceConfirmed: true,
            unitPriceVnd: nextUnit ?? Math.round(nextTotal / qty),
            totalVnd: nextTotal,
            priceStatusLabel: '',
            message: ''
          };
        }
      }
    }
  }

  if (requireValidPrice) {
    const curTotal = normalizePriceNumber(safeLine.totalVnd);
    const curUnit = normalizePriceNumber(safeLine.unitPriceVnd);
    if (safeLine.priceConfirmed && curTotal !== null && curTotal > 0) {
      return {
        status: 'ok',
        blocked: false,
        useDate: targetDate,
        priceConfirmed: true,
        unitPriceVnd: curUnit ?? Math.round(curTotal / qty),
        totalVnd: curTotal,
        priceStatusLabel: '',
        message: ''
      };
    }
    if (baseUnitPriceVnd !== null && baseUnitPriceVnd > 0) {
      return {
        status: 'ok',
        blocked: false,
        useDate: targetDate,
        priceConfirmed: true,
        unitPriceVnd: baseUnitPriceVnd,
        totalVnd: baseUnitPriceVnd * qty,
        priceStatusLabel: '',
        message: ''
      };
    }
    if (baseTotalVnd !== null && baseTotalVnd > 0) {
      return {
        status: 'ok',
        blocked: false,
        useDate: targetDate,
        priceConfirmed: true,
        unitPriceVnd: Math.round(baseTotalVnd / qty),
        totalVnd: baseTotalVnd,
        priceStatusLabel: '',
        message: ''
      };
    }
    return {
      status: 'price_zero',
      blocked: true,
      useDate: targetDate,
      priceConfirmed: false,
      unitPriceVnd: null,
      totalVnd: null,
      priceStatusLabel: 'Thiếu giá / 0đ',
      message: `Không có giá hợp lệ (0đ hoặc thiếu giá) cho ngày ${formatIsoVi(targetDate)} — không thể chốt theo giá cũ hoặc 0đ.`
    };
  }

  return {
    status: 'ok',
    blocked: false,
    useDate: targetDate,
    priceConfirmed: Boolean(safeLine.priceConfirmed && normalizePriceNumber(safeLine.totalVnd) !== null),
    unitPriceVnd: normalizePriceNumber(safeLine.unitPriceVnd),
    totalVnd: normalizePriceNumber(safeLine.totalVnd),
    priceStatusLabel: safeLine.priceConfirmed ? '' : cleanStr(safeLine.priceStatusLabel || 'Cần Sales kiểm', 80),
    message: ''
  };
}

export function isCartLineCheckoutBlocked(line) {
  if (!line || typeof line !== 'object') return false;
  if (line.checkoutBlocked === true) return true;
  const st = String(line.dateCheckStatus || 'ok').trim().toLowerCase();
  if (BLOCKED_DATE_STATUSES.has(st)) return true;
  const ev = evaluateCartLineDateStatus(line);
  return ev.blocked === true;
}

export function normalizeCartLine(raw = {}) {
  const svcRaw = String(raw.serviceType || 'other').trim().toLowerCase();
  const serviceType = ALLOWED_SERVICE_TYPES.has(svcRaw) ? svcRaw : 'other';
  const confirmedTotal = normalizePriceNumber(raw.totalVnd ?? raw.totalPrice ?? raw.priceVnd);
  const qty = Math.max(1, Math.min(99, Math.floor(Number(raw.qty ?? raw.rooms ?? raw.quantity ?? 1) || 1)));
  const unitPriceVnd = normalizePriceNumber(raw.unitPriceVnd);
  const rawPriceConfirmed = Boolean(raw.priceConfirmed !== false && confirmedTotal !== null);

  const rawUseDate = cleanStr(raw.useDate ?? raw.checkIn ?? raw.startDate ?? '', 24);
  const useDate = normalizeIsoDay(rawUseDate) || rawUseDate;
  const checkIn = cleanStr(raw.checkIn || useDate || raw.startDate || '', 24);
  const validFrom = normalizeIsoDay(raw.validFrom || '');
  const validTo = normalizeIsoDay(raw.validTo || '');
  const stopSaleDates = normalizeStopSaleDates(raw.stopSaleDates);

  const baseUnitPriceVnd = normalizePriceNumber(raw.baseUnitPriceVnd ?? unitPriceVnd);
  const baseTotalVnd = normalizePriceNumber(raw.baseTotalVnd ?? (rawPriceConfirmed ? confirmedTotal : null));

  const draft = {
    cartLineId: cleanStr(raw.cartLineId || '', 64) || genId('cl'),
    serviceType,
    serviceLabel: SERVICE_TYPE_LABELS[serviceType] || 'Dịch vụ',
    productId: cleanStr(raw.productId || raw.hotelId || raw.ticketId || raw.tourId || '', 96),
    productName: cleanStr(raw.productName || raw.title || raw.hotelName || 'Dịch vụ chưa đặt tên', 200),
    supplierCode: cleanStr(raw.supplierCode || '', 40).toUpperCase(),
    supplierName: cleanStr(raw.supplierName || raw.productName || '', 180),
    programName: cleanStr(raw.programName || '', 160),
    roomOrVariant: cleanStr(raw.roomOrVariant || raw.roomName || raw.ticketName || '', 200),
    useDate,
    checkIn,
    checkOut: cleanStr(raw.checkOut || raw.endDate || '', 24),
    validFrom,
    validTo,
    stopSaleDates,
    nights: Math.max(0, Math.min(90, Math.floor(Number(raw.nights) || 0))),
    qty,
    paxSummary: cleanStr(raw.paxSummary || '', 160),
    adults: Math.max(0, Math.min(99, Math.floor(Number(raw.adults) || 0))),
    children: Math.max(0, Math.min(99, Math.floor(Number(raw.children) || 0))),
    infants: Math.max(0, Math.min(99, Math.floor(Number(raw.infants) || 0))),
    childAgesText: cleanStr(raw.childAgesText || '', 120),
    unitPriceVnd,
    totalVnd: rawPriceConfirmed ? confirmedTotal : null,
    baseUnitPriceVnd,
    baseTotalVnd,
    priceConfirmed: rawPriceConfirmed,
    priceStatusLabel: rawPriceConfirmed ? '' : cleanStr(raw.priceStatusLabel || 'Cần Sales kiểm', 80),
    dateCheckStatus: cleanStr(raw.dateCheckStatus || 'ok', 32).toLowerCase() || 'ok',
    dateCheckMessage: cleanStr(raw.dateCheckMessage || '', 260),
    checkoutBlocked: raw.checkoutBlocked === true,
    quoteCode: cleanStr(raw.quoteCode || '', 48).toUpperCase(),
    summaryText: cleanMultiStr(raw.summaryText || '', 2000),
    notes: cleanMultiStr(raw.notes || '', 600),
    selected: raw.selected !== false,
    addedAt: cleanStr(raw.addedAt || '', 40) || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  // Automatically detect validity / stop-sale violations on normalize
  const ev = evaluateCartLineDateStatus(draft);
  if (ev.blocked) {
    draft.dateCheckStatus = ev.status;
    draft.dateCheckMessage = ev.message;
    draft.checkoutBlocked = true;
    draft.priceConfirmed = false;
    draft.unitPriceVnd = null;
    draft.totalVnd = null;
    draft.priceStatusLabel = ev.priceStatusLabel || draft.priceStatusLabel || 'Cần kiểm lại ngày';
  } else if (BLOCKED_DATE_STATUSES.has(draft.dateCheckStatus)) {
    draft.checkoutBlocked = true;
    draft.priceConfirmed = false;
    draft.totalVnd = null;
  }

  return draft;
}

export function computeCartTotals(lines = []) {
  const list = Array.isArray(lines) ? lines : [];
  let confirmedSumVnd = 0;
  let confirmedCount = 0;
  let pendingPriceCount = 0;
  let blockedCount = 0;
  for (const ln of list) {
    if (!ln) continue;
    if (isCartLineCheckoutBlocked(ln)) {
      blockedCount += 1;
      pendingPriceCount += 1;
      continue;
    }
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
    blockedCount,
    hasBlockedItems: blockedCount > 0,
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
    const lines = this._state.lines.map((l) => ({
      ...l,
      stopSaleDates: Array.isArray(l.stopSaleDates) ? l.stopSaleDates.map((r) => ({ ...r })) : []
    }));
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

  updateLine(cartLineId, patch = {}, { checkDateStatus = null } = {}) {
    const idx = this._state.lines.findIndex((l) => l.cartLineId === cartLineId);
    if (idx < 0) return null;
    const prev = this._state.lines[idx];
    const touchesDate = ('useDate' in patch) || ('checkIn' in patch) || ('validFrom' in patch) || ('validTo' in patch) || ('stopSaleDates' in patch);
    if (touchesDate) {
      const nextUseDate = ('useDate' in patch)
        ? patch.useDate
        : (('checkIn' in patch) ? patch.checkIn : prev.useDate);
      const merged = {
        ...prev,
        ...patch,
        cartLineId: prev.cartLineId,
        addedAt: prev.addedAt,
        useDate: nextUseDate,
        checkIn: nextUseDate
      };
      return this._applyDateRevalidation(idx, merged, nextUseDate, checkDateStatus);
    }
    const next = normalizeCartLine({ ...prev, ...patch, cartLineId: prev.cartLineId, addedAt: prev.addedAt });
    this._state.lines[idx] = next;
    this._save();
    return next;
  }

  updateLineUseDate(cartLineId, nextUseDate, { checkDateStatus = null } = {}) {
    const idx = this._state.lines.findIndex((l) => l.cartLineId === cartLineId);
    if (idx < 0) return null;
    const prev = this._state.lines[idx];
    const cleanDate = cleanStr(nextUseDate ?? '', 24);
    const merged = {
      ...prev,
      useDate: cleanDate,
      checkIn: cleanDate
    };
    return this._applyDateRevalidation(idx, merged, cleanDate, checkDateStatus);
  }

  _applyDateRevalidation(idx, candidate, nextUseDate, checkDateStatus) {
    const ev = evaluateCartLineDateStatus(candidate, {
      useDate: nextUseDate,
      checkDateStatus,
      requireValidPrice: true
    });
    const nextLine = normalizeCartLine({
      ...candidate,
      useDate: ev.useDate,
      checkIn: ev.useDate,
      priceConfirmed: ev.priceConfirmed,
      unitPriceVnd: ev.unitPriceVnd,
      totalVnd: ev.totalVnd,
      priceStatusLabel: ev.priceStatusLabel,
      dateCheckStatus: ev.status,
      dateCheckMessage: ev.message,
      checkoutBlocked: ev.blocked,
      baseUnitPriceVnd: ev.priceConfirmed && ev.unitPriceVnd ? ev.unitPriceVnd : candidate.baseUnitPriceVnd,
      baseTotalVnd: ev.priceConfirmed && ev.totalVnd ? ev.totalVnd : candidate.baseTotalVnd
    });
    this._state.lines[idx] = nextLine;
    this._save();
    return nextLine;
  }

  revalidateAllLines({ checkDateStatus = null } = {}) {
    let changed = false;
    this._state.lines = this._state.lines.map((ln) => {
      const ev = evaluateCartLineDateStatus(ln, {
        useDate: ln.useDate || ln.checkIn || '',
        checkDateStatus,
        requireValidPrice: Boolean(ln.useDate || ln.checkIn)
      });
      if (
        ev.status !== ln.dateCheckStatus
        || ev.blocked !== ln.checkoutBlocked
        || ev.totalVnd !== ln.totalVnd
        || ev.message !== ln.dateCheckMessage
      ) {
        changed = true;
      }
      return normalizeCartLine({
        ...ln,
        useDate: ev.useDate,
        checkIn: ev.useDate,
        priceConfirmed: ev.priceConfirmed,
        unitPriceVnd: ev.unitPriceVnd,
        totalVnd: ev.totalVnd,
        priceStatusLabel: ev.priceStatusLabel,
        dateCheckStatus: ev.status,
        dateCheckMessage: ev.message,
        checkoutBlocked: ev.blocked
      });
    });
    if (changed) this._save();
    return this.getSnapshot();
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
