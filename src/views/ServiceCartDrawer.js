/**
 * Times Travel CTV v6.8.42 (T21-M02) — Unified Cross-Portal Service Cart UI
 * Shared across CTV & Sales for all product lines:
 *   hotel | allotment | combo | landtour | ticket | flight | car | other
 * Invariants:
 *   - Wired to getSharedServiceCart from ../utils/ServiceCartStore.js
 *   - ZERO Unicode Emoji (inline SVG icons only), ZERO external CDN
 *   - NEVER fakes 0đ for missing/unconfirmed prices (displays "Cần Sales kiểm")
 *   - NEVER mints TIMESBK on cart or inquiry
 *   - Sending selected items opens SharedBookingRequestModal with cartLines[] and ONLY removes
 *     the sent cartLineIds AFTER server save succeeds — unselected items remain untouched
 */

import {
  getSharedServiceCart,
  computeCartTotals,
  evaluateCartLineDateStatus,
  isCartLineCheckoutBlocked
} from '../utils/ServiceCartStore.js';
import {
  openSharedBookingRequestModal,
  normalizeBookingTextNfc
} from './SharedBookingRequestModal.js';
import {
  evaluateLandtourDateAndTetPricing,
  isLandtourDiscontinued,
  LANDTOUR_DISCONTINUED_IDS,
  LANDTOUR_DISCONTINUED_MESSAGE,
  LANDTOUR_TET_2027_BLACKOUT_MESSAGE
} from '../utils/LandtourPricingSchema.js';

const landtourCartBasePriceCache = new Map();

function isDiscontinuedLandtourCartLine(line) {
  if (!line || typeof line !== 'object') return false;
  if (String(line.serviceType || '').toLowerCase() !== 'landtour') return false;
  if (isLandtourDiscontinued(line)) return true;
  const pid = String(line.productId || line.tourId || '').trim().toLowerCase();
  if (pid && LANDTOUR_DISCONTINUED_IDS.includes(pid) && line.active !== true) return true;
  return false;
}

function getLandtourCartChargeablePax(line) {
  const adults = Math.max(0, Math.floor(Number(line?.adults || 0)));
  const children = Math.max(0, Math.floor(Number(line?.children || 0)));
  if (adults + children > 0) return adults + children;
  if (Number.isFinite(Number(line?.tetChargeablePax)) && Number(line.tetChargeablePax) > 0) {
    return Math.floor(Number(line.tetChargeablePax));
  }
  return Math.max(1, Math.floor(Number(line?.qty || 1)));
}

function rememberLandtourUnsurchargedBase(line) {
  if (!line || String(line.serviceType || '').toLowerCase() !== 'landtour') return null;
  const id = String(line.cartLineId || '').trim();
  if (!id) return null;
  if (landtourCartBasePriceCache.has(id)) return landtourCartBasePriceCache.get(id);
  const rawTotal = Number(line.baseTotalVnd ?? line.totalVnd);
  const rawUnit = Number(line.baseUnitPriceVnd ?? line.unitPriceVnd);
  const pax = getLandtourCartChargeablePax(line);
  if (!Number.isFinite(rawTotal) || rawTotal <= 0) return null;
  // If line was first loaded while already on a Tet surcharge date (07-08/02/2027) and explicitly marked applied, derive clean base
  const curEval = evaluateLandtourDateAndTetPricing({
    useDate: line.useDate || line.checkIn || '',
    paidPaxCount: pax
  });
  let cleanTotal = Math.round(rawTotal);
  if (curEval.isTetSurcharge && line.tetSurchargeApplied === true && cleanTotal > curEval.tetSurchargeTotalVnd) {
    cleanTotal = cleanTotal - curEval.tetSurchargeTotalVnd;
  }
  const cleanUnit = (Number.isFinite(rawUnit) && rawUnit > 0)
    ? Math.round(rawUnit)
    : Math.round(cleanTotal / Math.max(1, Math.floor(Number(line.qty || 1))));
  const rec = { baseTotalVnd: cleanTotal, baseUnitPriceVnd: cleanUnit, chargeablePax: pax };
  landtourCartBasePriceCache.set(id, rec);
  return rec;
}

export function evaluateLandtourCartLineGuard(line, nextDate = undefined) {
  if (!line || typeof line !== 'object') return null;
  if (String(line.serviceType || '').toLowerCase() !== 'landtour') return null;
  if (isDiscontinuedLandtourCartLine(line)) {
    return {
      blocked: true,
      stopSale: true,
      status: 'stop_sale',
      errorCode: 'LANDTOUR_DISCONTINUED',
      priceStatusLabel: 'Ngừng bán mới',
      message: LANDTOUR_DISCONTINUED_MESSAGE
    };
  }
  const targetDate = nextDate !== undefined ? nextDate : (line.useDate || line.checkIn || '');
  const pax = getLandtourCartChargeablePax(line);
  const cachedBase = rememberLandtourUnsurchargedBase(line);
  const baseTotal = cachedBase?.baseTotalVnd ?? (Number.isFinite(Number(line.totalVnd)) && Number(line.totalVnd) > 0 ? Math.round(Number(line.totalVnd)) : null);
  const tetEval = evaluateLandtourDateAndTetPricing({
    useDate: targetDate,
    paidPaxCount: pax,
    baseTotalVnd: baseTotal,
    tetSurchargeAlreadyApplied: false
  });
  if (tetEval.isTetBlackout) {
    return {
      blocked: true,
      stopSale: true,
      status: 'stop_sale',
      errorCode: 'TET_BLACKOUT_DATE',
      priceStatusLabel: 'Nghỉ Tết 05–06/02/2027',
      message: tetEval.message || LANDTOUR_TET_2027_BLACKOUT_MESSAGE
    };
  }
  if (tetEval.isTetSurcharge && tetEval.finalTotalVnd !== null) {
    return {
      blocked: false,
      status: 'ok',
      isTetSurcharge: true,
      tetSurchargeTotalVnd: tetEval.tetSurchargeTotalVnd,
      tetChargeablePax: tetEval.chargeablePax,
      unitPriceVnd: cachedBase?.baseUnitPriceVnd ?? line.unitPriceVnd ?? null,
      totalVnd: tetEval.finalTotalVnd,
      priceStatusLabel: '',
      message: tetEval.surchargeNotice
    };
  }
  if (baseTotal !== null && targetDate) {
    return {
      blocked: false,
      status: 'ok',
      isTetSurcharge: false,
      tetSurchargeTotalVnd: 0,
      tetChargeablePax: 0,
      unitPriceVnd: cachedBase?.baseUnitPriceVnd ?? line.unitPriceVnd ?? null,
      totalVnd: baseTotal,
      priceStatusLabel: '',
      message: ''
    };
  }
  return null;
}

export const SERVICE_CART_EVENT = 'tt-service-cart-updated';
const DRAWER_ID = 'tt-service-cart-drawer';
const DRAWER_STYLE_ID = 'tt-service-cart-styles';
const CART_BTN_ID = 'tt-hdr-service-cart-btn';

const SERVICE_ENTRY_POINT_MAP = Object.freeze({
  hotel: 'hotel',
  allotment: 'allotment',
  combo: 'combo',
  landtour: 'landtour',
  ticket: 'ticket',
  flight: 'flight',
  car: 'ctv_corner',
  other: 'ctv_corner'
});

function formatVndCart(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return 'Cần Sales kiểm';
  return `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;
}

export function resolveServiceCartScopeKey(user = null) {
  const src = (user && typeof user === 'object')
    ? user
    : (globalThis?.window?.__ttCurrentAuthUser || globalThis?.window?.firebaseAuth?.currentUser || null);
  const raw = src?.uid || src?.email || src?.ctvEmail || src?.ctvCode || 'guest';
  return String(raw || 'guest').trim().toLowerCase() || 'guest';
}

export function formatCartLinePriceDisplay(line) {
  if (isCartLineCheckoutBlocked(line)) {
    return String(line?.priceStatusLabel || 'Cần kiểm lại ngày');
  }
  if (!line || !line.priceConfirmed || !Number.isFinite(Number(line.totalVnd)) || Number(line.totalVnd) <= 0) {
    return String(line?.priceStatusLabel || 'Cần Sales kiểm');
  }
  return formatVndCart(line.totalVnd);
}

export function formatCartLineDates(line) {
  if (!line) return '';
  const start = line.useDate || line.checkIn || '';
  if (start && line.checkOut) {
    return `${start} - ${line.checkOut}${line.nights > 0 ? ` (${line.nights} đêm)` : ''}`;
  }
  if (start) return start;
  return '';
}

export function formatCartLineSummary(line) {
  if (!line || typeof line !== 'object') return '';
  const parts = [
    `[${line.serviceLabel || 'Dịch vụ'}] ${line.productName || 'Dịch vụ'}`,
    line.roomOrVariant ? `Hạng/Gói: ${line.roomOrVariant}` : '',
    formatCartLineDates(line) ? `Thời gian: ${formatCartLineDates(line)}` : '',
    `SL: ${Math.max(1, Number(line.qty) || 1)}${line.paxSummary ? ` (${line.paxSummary})` : ''}`,
    `Giá dự kiến: ${formatCartLinePriceDisplay(line)}`,
    line.quoteCode ? `Mã BG: ${line.quoteCode}` : '',
    line.notes ? `Ghi chú: ${line.notes}` : ''
  ].filter(Boolean);
  return normalizeBookingTextNfc(parts.join(' · '));
}

export function formatCartLinesForRequest(lines = []) {
  const list = Array.isArray(lines) ? lines.filter(Boolean) : [];
  if (!list.length) return '';
  const totals = computeCartTotals(list);
  const out = [`Danh sách dịch vụ yêu cầu (${list.length} mục):`];
  list.forEach((ln, idx) => {
    out.push(`${idx + 1}. ${formatCartLineSummary(ln)}`);
  });
  if (totals.confirmedCount > 0 && totals.pendingPriceCount > 0) {
    out.push(`Tổng tạm tính các mục đã có giá: ${formatVndCart(totals.confirmedSumVnd)} (chưa gồm ${totals.pendingPriceCount} mục Cần Sales kiểm)`);
  } else if (totals.confirmedCount > 0) {
    out.push(`Tổng tiền dự kiến: ${formatVndCart(totals.confirmedSumVnd)}`);
  } else {
    out.push('Tổng tiền dự kiến: Cần Sales kiểm');
  }
  return normalizeBookingTextNfc(out.join('\n'));
}

export function formatCartTotalsBannerText(totals = {}) {
  const count = Math.max(0, Number(totals.lineCount) || 0);
  if (count === 0) return 'Giỏ dịch vụ trống';
  const confirmed = Math.max(0, Number(totals.confirmedSumVnd) || 0);
  const pending = Math.max(0, Number(totals.pendingPriceCount) || 0);
  if (confirmed > 0 && pending > 0) {
    return `${count} dịch vụ · ${formatVndCart(confirmed)} (+ ${pending} mục Cần Sales kiểm)`;
  }
  if (confirmed > 0) {
    return `${count} dịch vụ · ${formatVndCart(confirmed)}`;
  }
  return `${count} dịch vụ · Cần Sales kiểm`;
}

function makeCartSvg(doc, kind, size = 16) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const add = (tag, attrs) => {
    const n = doc.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    svg.appendChild(n);
  };
  if (kind === 'cart') {
    add('circle', { cx: '9', cy: '20', r: '1.5' });
    add('circle', { cx: '18', cy: '20', r: '1.5' });
    add('path', { d: 'M2 3h3l2.4 11.2a2 2 0 0 0 2 1.6h8.9a2 2 0 0 0 2-1.6L22 7H6' });
  } else if (kind === 'close') {
    add('line', { x1: '18', y1: '6', x2: '6', y2: '18' });
    add('line', { x1: '6', y1: '6', x2: '18', y2: '18' });
  } else if (kind === 'trash') {
    add('polyline', { points: '3 6 5 6 21 6' });
    add('path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' });
    add('path', { d: 'M10 11v6' });
    add('path', { d: 'M14 11v6' });
  } else if (kind === 'edit') {
    add('path', { d: 'M12 20h9' });
    add('path', { d: 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z' });
  } else if (kind === 'plus') {
    add('line', { x1: '12', y1: '5', x2: '12', y2: '19' });
    add('line', { x1: '5', y1: '12', x2: '19', y2: '12' });
  }
  return svg;
}

const SERVICE_CART_CSS = `
.tt-hdr-cart-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0.22rem 0.52rem;
  min-height: 32px;
  white-space: nowrap;
}
.tt-hdr-cart-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: #C86D51;
  color: #FFFFFF;
  font-size: 0.68rem;
  font-weight: 800;
  line-height: 1;
}
.tt-hdr-cart-badge[hidden] { display: none !important; }
.tt-scart-subbar {
  position: sticky;
  bottom: 10px;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 9px 14px;
  margin: 10px 0;
  border-radius: 12px;
  background: #114B3C;
  color: #FAF8F3;
  box-shadow: 0 8px 24px rgba(17, 75, 60, 0.22);
  font-size: 0.86rem;
}
.tt-scart-subbar[hidden] { display: none !important; }
.tt-scart-subbar-info {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-weight: 600;
}
.tt-scart-subbar-cta {
  padding: 6px 12px;
  border-radius: 8px;
  border: 0;
  background: #FAF8F3;
  color: #114B3C;
  font: inherit;
  font-size: 0.83rem;
  font-weight: 700;
  cursor: pointer;
  white-space: nowrap;
}
.tt-scart-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000020;
  background: rgba(15, 36, 30, 0.46);
  display: flex;
  justify-content: flex-end;
  align-items: stretch;
}
.tt-scart-panel {
  width: min(460px, 100vw);
  max-width: 100vw;
  height: 100%;
  background: #FFFFFF;
  color: #162621;
  display: flex;
  flex-direction: column;
  box-shadow: -12px 0 36px rgba(15, 36, 30, 0.22);
  box-sizing: border-box;
  overflow: hidden;
}
.tt-scart-panel.is-full {
  width: min(720px, 100vw);
}
.tt-scart-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 16px;
  background: #FAF8F3;
  border-bottom: 1px solid #E5DFD3;
}
.tt-scart-head h3 {
  margin: 0;
  font-size: 1.02rem;
  font-weight: 750;
  color: #114B3C;
}
.tt-scart-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 8px;
  border: 1px solid #D4DFD9;
  background: #FFFFFF;
  color: #214037;
  cursor: pointer;
}
.tt-scart-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
  padding: 10px 16px;
  border-bottom: 1px solid #E6ECE9;
  background: #F8FAF9;
  font-size: 0.83rem;
}
.tt-scart-select-all {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  color: #163A32;
  cursor: pointer;
}
.tt-scart-tool-btns {
  display: inline-flex;
  gap: 6px;
  flex-wrap: wrap;
}
.tt-scart-mini-btn {
  padding: 5px 9px;
  border-radius: 7px;
  border: 1px solid #CBD9D2;
  background: #FFFFFF;
  color: #1E3A32;
  font: inherit;
  font-size: 0.78rem;
  font-weight: 600;
  cursor: pointer;
}
.tt-scart-mini-btn.is-danger {
  color: #991B1B;
  border-color: #FECACA;
  background: #FEF2F2;
}
.tt-scart-mini-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.tt-scart-list {
  flex: 1 1 auto;
  overflow-y: auto;
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.tt-scart-empty {
  padding: 28px 12px;
  text-align: center;
  color: #4E6760;
  font-size: 0.9rem;
}
.tt-scart-item {
  border: 1px solid #DCE6E0;
  border-radius: 10px;
  padding: 10px 12px;
  background: #FFFFFF;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tt-scart-item.is-blocked {
  border-color: #F87171;
  background: #FEF2F2;
}
.tt-scart-date-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding-top: 2px;
}
.tt-scart-date-lbl {
  font-size: 0.78rem;
  font-weight: 700;
  color: #214037;
  white-space: nowrap;
}
.tt-scart-date-input {
  min-height: 30px;
  padding: 3px 8px;
  border-radius: 7px;
  border: 1px solid #C6D7CF;
  background: #FFFFFF;
  color: #162621;
  font: inherit;
  font-size: 0.8rem;
}
.tt-scart-date-input.is-invalid {
  border-color: #DC2626;
  background: #FFF5F5;
  color: #991B1B;
}
.tt-scart-date-alert {
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid #FCA5A5;
  background: #FEE2E2;
  color: #991B1B;
  font-size: 0.78rem;
  font-weight: 650;
  line-height: 1.38;
}
.tt-scart-blocked-banner {
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid #FCA5A5;
  background: #FEF2F2;
  color: #991B1B;
  font-size: 0.8rem;
  font-weight: 700;
  line-height: 1.38;
}
.tt-scart-item-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.tt-scart-item-main {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
  flex: 1 1 auto;
}
.tt-scart-item-title {
  font-weight: 700;
  font-size: 0.9rem;
  color: #132C26;
  overflow-wrap: anywhere;
}
.tt-scart-svc-tag {
  display: inline-block;
  padding: 1px 7px;
  border-radius: 999px;
  background: #ECF5F1;
  color: #114B3C;
  font-size: 0.72rem;
  font-weight: 700;
  margin-bottom: 3px;
}
.tt-scart-item-meta {
  font-size: 0.8rem;
  color: #4F6861;
  line-height: 1.38;
}
.tt-scart-item-price {
  font-weight: 750;
  font-size: 0.88rem;
  color: #114B3C;
  white-space: nowrap;
}
.tt-scart-item-price.is-pending {
  color: #9A4A2E;
}
.tt-scart-item-price.is-blocked {
  color: #B91C1C;
}
.tt-scart-item-acts {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.tt-scart-edit-row {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr) auto;
  gap: 6px;
  align-items: center;
  padding-top: 4px;
}
.tt-scart-edit-row input {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid #C6D7CF;
  border-radius: 7px;
  padding: 5px 8px;
  font: inherit;
  font-size: 0.82rem;
}
.tt-scart-foot {
  padding: 12px 16px 14px;
  border-top: 1px solid #E2EAE5;
  background: #FAF8F3;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tt-scart-totals-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
  font-size: 0.88rem;
}
.tt-scart-totals-row strong {
  color: #114B3C;
  font-size: 0.98rem;
}
.tt-scart-foot-acts {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.tt-scart-btn {
  flex: 1 1 auto;
  min-height: 40px;
  padding: 8px 12px;
  border-radius: 9px;
  border: 1px solid #C6D7CF;
  background: #FFFFFF;
  color: #114B3C;
  font: inherit;
  font-size: 0.85rem;
  font-weight: 700;
  cursor: pointer;
}
.tt-scart-btn--primary {
  background: #114B3C;
  border-color: #114B3C;
  color: #FFFFFF;
}
.tt-scart-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.tt-scart-status {
  font-size: 0.81rem;
  color: #114B3C;
  font-weight: 600;
}
@media (max-width: 640px) {
  .tt-scart-backdrop {
    align-items: flex-end;
    justify-content: center;
  }
  .tt-scart-panel,
  .tt-scart-panel.is-full {
    width: 100vw;
    height: min(88dvh, 680px);
    border-radius: 16px 16px 0 0;
  }
  .tt-hdr-cart-btn {
    padding: 0.2rem 0.42rem;
    min-height: 30px;
  }
}
`;

export function ensureServiceCartStyles(doc = globalThis.document) {
  if (!doc || !doc.head || doc.getElementById(DRAWER_STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = DRAWER_STYLE_ID;
  st.textContent = SERVICE_CART_CSS;
  doc.head.appendChild(st);
}

function broadcastCartUpdated(snap) {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent(SERVICE_CART_EVENT, { detail: snap }));
    }
  } catch (_) {}
}

export function addServiceToSharedCart(rawLine, { scopeKey = '', cart = null } = {}) {
  if (isDiscontinuedLandtourCartLine(rawLine)) {
    return {
      ok: false,
      blocked: true,
      error: 'LANDTOUR_DISCONTINUED',
      message: LANDTOUR_DISCONTINUED_MESSAGE
    };
  }
  let lineInput = rawLine && typeof rawLine === 'object' ? { ...rawLine } : rawLine;
  if (lineInput && String(lineInput.serviceType || '').toLowerCase() === 'landtour') {
    const ltGuard = evaluateLandtourCartLineGuard(lineInput);
    if (ltGuard?.blocked) {
      return {
        ok: false,
        blocked: true,
        error: ltGuard.errorCode || 'TET_BLACKOUT_DATE',
        message: ltGuard.message
      };
    }
    if (ltGuard?.isTetSurcharge && ltGuard.totalVnd && !lineInput.tetSurchargeApplied) {
      lineInput = {
        ...lineInput,
        baseTotalVnd: lineInput.baseTotalVnd ?? lineInput.totalVnd,
        totalVnd: ltGuard.totalVnd
      };
    }
  }
  const store = cart || getSharedServiceCart(scopeKey || resolveServiceCartScopeKey());
  const added = store.addLine(lineInput);
  if (added && String(added.serviceType || '').toLowerCase() === 'landtour') {
    const rawBaseTotal = Number(rawLine?.baseTotalVnd ?? rawLine?.totalVnd);
    const rawBaseUnit = Number(rawLine?.baseUnitPriceVnd ?? rawLine?.unitPriceVnd);
    if (Number.isFinite(rawBaseTotal) && rawBaseTotal > 0) {
      const pax = getLandtourCartChargeablePax(rawLine);
      const curEval = evaluateLandtourDateAndTetPricing({
        useDate: rawLine?.useDate || rawLine?.checkIn || '',
        paidPaxCount: pax
      });
      const trueBase = (curEval.isTetSurcharge && rawLine?.tetSurchargeApplied === true && rawBaseTotal > curEval.tetSurchargeTotalVnd)
        ? Math.round(rawBaseTotal - curEval.tetSurchargeTotalVnd)
        : Math.round(rawBaseTotal);
      landtourCartBasePriceCache.set(added.cartLineId, {
        baseTotalVnd: trueBase,
        baseUnitPriceVnd: Number.isFinite(rawBaseUnit) && rawBaseUnit > 0 ? Math.round(rawBaseUnit) : Math.round(trueBase / Math.max(1, Math.floor(Number(added.qty || 1)))),
        chargeablePax: pax
      });
    }
  }
  broadcastCartUpdated(store.getSnapshot());
  return added;
}

function resolveCartEntryPoint(lines = []) {
  const types = [...new Set(lines.map((l) => String(l?.serviceType || 'other').toLowerCase()))];
  if (types.length === 1 && SERVICE_ENTRY_POINT_MAP[types[0]]) {
    return SERVICE_ENTRY_POINT_MAP[types[0]];
  }
  return 'ctv_corner';
}

export function buildCartKlvOrderPrefill(selectedLines = [], { sourceQuoteCode = '', prefillBody = '', totals = null } = {}) {
  const lines = Array.isArray(selectedLines) ? selectedLines : [];
  const items = lines.map((ln) => {
    const rawType = String(ln?.serviceType || 'hotel').trim().toLowerCase();
    const serviceType = (rawType === 'commit_voucher' || rawType === 'allotment' || rawType === 'combo')
      ? 'hotel'
      : rawType;
    const checkIn = String(ln?.checkIn || ln?.useDate || '').slice(0, 10);
    const checkOut = String(ln?.checkOut || '').slice(0, 10);
    const nights = Math.max(1, Number(ln?.nights || 1) || 1);
    const qty = Math.max(1, Number(ln?.qty || 1) || 1);
    const lineTotal = Number(ln?.totalVnd);
    const unitSell = Number.isFinite(lineTotal) && lineTotal > 0
      ? Math.round(lineTotal / Math.max(1, qty * (serviceType === 'hotel' ? nights : 1)))
      : null;
    return {
      serviceType,
      facilityId: String(ln?.productId || '').trim(),
      supplierCode: String(ln?.supplierCode || '').trim(),
      supplierName: String(ln?.productName || 'Dịch vụ').trim(),
      checkIn,
      checkOut,
      adults: Math.max(1, Number(ln?.adults || 2) || 2),
      children: Math.max(0, Number(ln?.children || 0) || 0),
      roomLines: [{
        roomName: String(ln?.roomOrVariant || ln?.serviceLabel || '').trim(),
        qty,
        nights: serviceType === 'hotel' ? nights : 1,
        bedType: 'Double',
        unitSell,
        unitNet: null
      }],
      surcharges: [],
      supplierNote: String(ln?.notes || '').trim(),
      expanded: true
    };
  });
  const totalVnd = totals && Number.isFinite(Number(totals.confirmedSumVnd)) && Number(totals.confirmedSumVnd) > 0
    ? Math.round(Number(totals.confirmedSumVnd))
    : 0;
  return {
    orderType: 'BOOKING',
    customerSource: 'company',
    sourceQuoteCode: String(sourceQuoteCode || '').trim().toUpperCase(),
    quotedClientSellingTotal: totalVnd,
    internalNote: String(prefillBody || '').trim(),
    autoSendSupplierEmail: false,
    items
  };
}

export function openServiceCartDrawer({
  doc = globalThis.document,
  cart = null,
  scopeKey = '',
  initialView = 'quick',
  modalOptions = {},
  checkDateStatus = null,
  onSendSelected = null,
  isInternalSalesCheckoutActor = undefined,
  onSalesCheckoutToKlv = null,
  onContinueBrowsing = null,
  onClose = null,
  confirmFn = null
} = {}) {
  if (!doc || !doc.body) return null;
  ensureServiceCartStyles(doc);
  const store = cart || getSharedServiceCart(scopeKey || resolveServiceCartScopeKey());

  const prev = doc.getElementById(DRAWER_ID);
  if (prev) prev.remove();

  let currentView = initialView === 'full' ? 'full' : 'quick';
  let editingLineId = '';
  let statusMessage = '';

  const backdrop = doc.createElement('div');
  backdrop.id = DRAWER_ID;
  backdrop.className = 'tt-scart-backdrop';
  backdrop.setAttribute('data-tt-service-cart-drawer', '1');
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Giỏ dịch vụ');

  const panel = doc.createElement('div');
  panel.className = 'tt-scart-panel';
  backdrop.appendChild(panel);

  const mk = (tag, text, cls) => {
    const n = doc.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = normalizeBookingTextNfc(text);
    if (cls) n.className = cls;
    return n;
  };

  let unsub = () => {};
  const close = () => {
    try { unsub(); } catch (_) {}
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    if (typeof onClose === 'function') onClose(store.getSnapshot());
  };

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) close();
  });

  const runConfirm = (msg) => {
    if (typeof confirmFn === 'function') return Boolean(confirmFn(msg));
    const win = doc.defaultView || globalThis.window;
    if (win && typeof win.confirm === 'function') return Boolean(win.confirm(msg));
    return true;
  };

  const effectiveCheckDateStatus = (nextDate, line) => {
    const ltGuard = evaluateLandtourCartLineGuard(line, nextDate);
    if (ltGuard?.blocked) return ltGuard;
    if (typeof checkDateStatus === 'function') {
      const customRes = checkDateStatus(nextDate, line);
      if (customRes && typeof customRes === 'object') return customRes;
    }
    if (ltGuard) return ltGuard;
    return null;
  };

  const isLineEffectivelyBlocked = (ln) => {
    if (isCartLineCheckoutBlocked(ln)) return true;
    const ltGuard = evaluateLandtourCartLineGuard(ln);
    if (ltGuard?.blocked) return true;
    return false;
  };

  const triggerSendSelected = () => {
    const snap = store.getSnapshot();
    const selectedLines = currentView === 'full' ? snap.selectedLines : snap.lines;
    if (!selectedLines.length) {
      statusMessage = 'Vui lòng chọn ít nhất 1 dịch vụ để gửi yêu cầu.';
      render();
      return null;
    }
    const blockedLines = selectedLines.filter((ln) => {
      if (isLineEffectivelyBlocked(ln)) return true;
      if (ln.useDate || ln.checkIn) {
        const ev = evaluateCartLineDateStatus(ln, {
          useDate: ln.useDate || ln.checkIn,
          checkDateStatus: effectiveCheckDateStatus,
          requireValidPrice: true
        });
        if (ev.blocked) return true;
      }
      return false;
    });
    if (blockedLines.length > 0) {
      const firstLtGuard = blockedLines.map((ln) => evaluateLandtourCartLineGuard(ln)).find((g) => g?.blocked);
      statusMessage = firstLtGuard?.message
        || `Không thể chốt/gửi Sales: có ${blockedLines.length} mục đang hết hạn, Stop Sales hoặc thiếu giá (0đ). Vui lòng đổi ngày sử dụng hợp lệ, bỏ chọn hoặc xóa mục bị cảnh báo đỏ.`;
      render();
      return null;
    }
    const sentIds = selectedLines.map((l) => l.cartLineId);
    const selTotals = computeCartTotals(selectedLines);
    const entryPoint = resolveCartEntryPoint(selectedLines);
    const firstLine = selectedLines[0];
    const sourceQuoteCode = selectedLines.find((l) => l.quoteCode)?.quoteCode || '';
    const productTitle = selectedLines.length === 1
      ? firstLine.productName
      : `${firstLine.productName} (+${selectedLines.length - 1} dịch vụ)`;
    const prefillBody = formatCartLinesForRequest(selectedLines);
    const totalVnd = selTotals.confirmedCount > 0 && !selTotals.hasUnconfirmedItems
      ? selTotals.confirmedSumVnd
      : null;

    const modalOpts = {
      ...(modalOptions || {}),
      doc,
      document: doc,
      entryPoint,
      quoteCode: sourceQuoteCode,
      sourceQuoteCode,
      productTitle,
      roomName: selectedLines.length === 1 ? (firstLine.roomOrVariant || '') : '',
      checkIn: selectedLines.length === 1 ? (firstLine.checkIn || '') : '',
      checkOut: selectedLines.length === 1 ? (firstLine.checkOut || '') : '',
      useDate: selectedLines.length === 1 ? (firstLine.useDate || '') : '',
      nightsCount: selectedLines.length === 1 ? (Number(firstLine.nights || 0) || 0) : 0,
      roomsCount: selectedLines.length === 1 ? (Number(firstLine.qty || 1) || 1) : selectedLines.length,
      stayDates: formatCartLineDates(firstLine),
      paxSummary: firstLine.paxSummary || `${selectedLines.length} dịch vụ`,
      totalVnd,
      cartLines: selectedLines.map((l) => ({ ...l })),
      serviceCount: selectedLines.length,
      extraBody: prefillBody,
      onSuccess: (result, payload) => {
        if (result && result.ok !== false) {
          // ONLY remove sent cartLineIds AFTER server save succeeds — unselected lines stay untouched!
          store.removeLines(sentIds);
          broadcastCartUpdated(store.getSnapshot());
        }
        if (typeof modalOptions?.onSuccess === 'function') {
          modalOptions.onSuccess(result, payload);
        }
      }
    };

    const effInternalFlag = isInternalSalesCheckoutActor !== undefined
      ? isInternalSalesCheckoutActor
      : modalOptions?.isInternalSalesCheckoutActor;
    const isInternalSalesMode = Boolean(
      typeof effInternalFlag === 'function' ? effInternalFlag() : effInternalFlag
    );
    const effOnSalesCheckout = typeof onSalesCheckoutToKlv === 'function'
      ? onSalesCheckoutToKlv
      : (typeof modalOptions?.onSalesCheckoutToKlv === 'function' ? modalOptions.onSalesCheckoutToKlv : null);

    if (isInternalSalesMode && effOnSalesCheckout) {
      const prefill = buildCartKlvOrderPrefill(selectedLines, {
        sourceQuoteCode,
        prefillBody,
        totals: selTotals
      });
      close();
      return effOnSalesCheckout(prefill);
    }

    if (typeof onSendSelected === 'function') {
      return onSendSelected({
        selectedLines,
        sentLineIds: sentIds,
        totals: selTotals,
        modalOptions: modalOpts,
        removeSentLines: () => {
          store.removeLines(sentIds);
          broadcastCartUpdated(store.getSnapshot());
        }
      });
    }
    close();
    return openSharedBookingRequestModal(modalOpts);
  };

  const render = () => {
    const snap = store.getSnapshot();
    const isFull = currentView === 'full';
    panel.className = isFull ? 'tt-scart-panel is-full' : 'tt-scart-panel';
    panel.setAttribute('data-cart-view', currentView);
    panel.replaceChildren();

    // Header
    const head = mk('div', undefined, 'tt-scart-head');
    const title = mk('h3', isFull
      ? `Giỏ dịch vụ của bạn (${snap.lines.length} mục)`
      : `Xem nhanh giỏ dịch vụ (${snap.lines.length})`);
    const closeBtn = mk('button', undefined, 'tt-scart-close');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Đóng giỏ dịch vụ');
    closeBtn.setAttribute('data-cart-close', '1');
    closeBtn.appendChild(makeCartSvg(doc, 'close', 16));
    closeBtn.onclick = close;
    head.append(title, closeBtn);
    panel.appendChild(head);

    // Full-view selection toolbar
    if (isFull && snap.lines.length > 0) {
      const toolbar = mk('div', undefined, 'tt-scart-toolbar');
      const allSelected = snap.lines.length > 0 && snap.selectedLines.length === snap.lines.length;
      const selAllLabel = mk('label', undefined, 'tt-scart-select-all');
      const selAllCb = doc.createElement('input');
      selAllCb.type = 'checkbox';
      selAllCb.checked = allSelected;
      selAllCb.setAttribute('data-cart-select-all', '1');
      selAllCb.onchange = () => {
        store.selectAll(selAllCb.checked);
        broadcastCartUpdated(store.getSnapshot());
      };
      selAllLabel.append(selAllCb, mk('span', `Chọn tất cả (${snap.selectedLines.length}/${snap.lines.length})`));

      const toolBtns = mk('div', undefined, 'tt-scart-tool-btns');
      const rmSelBtn = mk('button', 'Xóa mục đã chọn', 'tt-scart-mini-btn is-danger');
      rmSelBtn.type = 'button';
      rmSelBtn.disabled = snap.selectedLines.length === 0;
      rmSelBtn.setAttribute('data-cart-remove-selected', '1');
      rmSelBtn.onclick = () => {
        const ids = snap.selectedLines.map((l) => l.cartLineId);
        if (!ids.length) return;
        store.removeLines(ids);
        broadcastCartUpdated(store.getSnapshot());
      };

      const clearAllBtn = mk('button', 'Xóa toàn bộ', 'tt-scart-mini-btn is-danger');
      clearAllBtn.type = 'button';
      clearAllBtn.setAttribute('data-cart-clear-all', '1');
      clearAllBtn.onclick = () => {
        if (!runConfirm('Xóa toàn bộ dịch vụ trong giỏ?')) return;
        store.clearAll();
        broadcastCartUpdated(store.getSnapshot());
      };

      toolBtns.append(rmSelBtn, clearAllBtn);
      toolbar.append(selAllLabel, toolBtns);
      panel.appendChild(toolbar);
    }

    // Items list
    const listWrap = mk('div', undefined, 'tt-scart-list');
    listWrap.setAttribute('data-cart-list', '1');
    if (!snap.lines.length) {
      listWrap.appendChild(mk('div', 'Giỏ dịch vụ đang trống. Hãy chọn Khách sạn, Combo, Landtour, Vé vui chơi hoặc Quỹ phòng để thêm vào giỏ.', 'tt-scart-empty'));
    } else {
      for (const line of snap.lines) {
        rememberLandtourUnsurchargedBase(line);
        const ltGuard = evaluateLandtourCartLineGuard(line);
        const isBlocked = isLineEffectivelyBlocked(line);
        const card = mk('article', undefined, `tt-scart-item${isBlocked ? ' is-blocked' : ''}`);
        card.setAttribute('data-cart-line-id', line.cartLineId);
        card.setAttribute('data-cart-service-type', line.serviceType);
        card.setAttribute('data-cart-line-blocked', isBlocked ? '1' : '0');
        card.setAttribute('data-cart-date-status', String(ltGuard?.blocked ? ltGuard.status : (line.dateCheckStatus || 'ok')));

        const top = mk('div', undefined, 'tt-scart-item-top');
        const left = mk('div', undefined, 'tt-scart-item-main');

        if (isFull) {
          const cb = doc.createElement('input');
          cb.type = 'checkbox';
          cb.checked = line.selected !== false;
          cb.setAttribute('data-cart-select-line', line.cartLineId);
          cb.setAttribute('aria-label', `Chọn ${line.productName}`);
          cb.onchange = () => {
            store.toggleSelect(line.cartLineId, cb.checked);
            broadcastCartUpdated(store.getSnapshot());
          };
          left.appendChild(cb);
        }

        const info = mk('div');
        info.appendChild(mk('span', line.serviceLabel || 'Dịch vụ', 'tt-scart-svc-tag'));
        info.appendChild(mk('div', line.productName, 'tt-scart-item-title'));
        const metaBits = [
          line.roomOrVariant || '',
          formatCartLineDates(line),
          `SL: ${line.qty}`,
          line.paxSummary || '',
          line.quoteCode ? `Mã BG: ${line.quoteCode}` : ''
        ].filter(Boolean);
        if (metaBits.length) info.appendChild(mk('div', metaBits.join(' · '), 'tt-scart-item-meta'));
        if (line.notes) info.appendChild(mk('div', `Ghi chú: ${line.notes}`, 'tt-scart-item-meta'));
        left.appendChild(info);

        const priceCls = isBlocked
          ? 'tt-scart-item-price is-blocked'
          : `tt-scart-item-price${line.priceConfirmed ? '' : ' is-pending'}`;
        const priceEl = mk('div', formatCartLinePriceDisplay(line), priceCls);
        priceEl.setAttribute('data-cart-line-price', line.cartLineId);
        top.append(left, priceEl);
        card.appendChild(top);

        // Per-line independent useDate editor with automatic price/validity/stop-sale revalidation
        const dateRow = mk('div', undefined, 'tt-scart-date-row');
        const dateLbl = mk('label', 'Ngày sử dụng:', 'tt-scart-date-lbl');
        const dateIn = doc.createElement('input');
        dateIn.type = 'date';
        dateIn.className = `tt-scart-date-input${isBlocked ? ' is-invalid' : ''}`;
        dateIn.value = String(line.useDate || line.checkIn || '').slice(0, 10);
        dateIn.setAttribute('aria-label', `Ngày sử dụng ${line.productName}`);
        dateIn.setAttribute('data-cart-line-date', line.cartLineId);
        dateIn.onchange = () => {
          const nextDate = String(dateIn.value || '').trim();
          store.updateLineUseDate(line.cartLineId, nextDate, {
            checkDateStatus: effectiveCheckDateStatus
          });
          statusMessage = '';
          broadcastCartUpdated(store.getSnapshot());
        };
        dateRow.append(dateLbl, dateIn);
        card.appendChild(dateRow);

        if (isBlocked) {
          const alertBox = mk(
            'div',
            (ltGuard?.blocked ? ltGuard.message : '') || line.dateCheckMessage || 'Dòng dịch vụ hết hạn, rơi Stop Sales hoặc thiếu giá (0đ) — không thể chốt theo giá cũ. Vui lòng đổi ngày hoặc xóa.',
            'tt-scart-date-alert'
          );
          alertBox.setAttribute('role', 'alert');
          alertBox.setAttribute('data-cart-date-alert', line.cartLineId);
          card.appendChild(alertBox);
        } else if (ltGuard?.isTetSurcharge && ltGuard.message) {
          const tetInfoBox = mk('div', ltGuard.message, 'tt-scart-item-meta');
          tetInfoBox.setAttribute('data-cart-tet-surcharge', line.cartLineId);
          card.appendChild(tetInfoBox);
        }

        // Quick edit / remove actions per line
        const actRow = mk('div', undefined, 'tt-scart-item-acts');
        const editBtn = mk('button', editingLineId === line.cartLineId ? 'Đóng sửa' : 'Sửa nhanh', 'tt-scart-mini-btn');
        editBtn.type = 'button';
        editBtn.setAttribute('data-cart-edit', line.cartLineId);
        editBtn.onclick = () => {
          editingLineId = editingLineId === line.cartLineId ? '' : line.cartLineId;
          render();
        };

        const rmBtn = mk('button', 'Xóa', 'tt-scart-mini-btn is-danger');
        rmBtn.type = 'button';
        rmBtn.setAttribute('data-cart-remove', line.cartLineId);
        rmBtn.onclick = () => {
          store.removeLine(line.cartLineId);
          broadcastCartUpdated(store.getSnapshot());
        };
        actRow.append(editBtn, rmBtn);
        card.appendChild(actRow);

        if (editingLineId === line.cartLineId) {
          const editRow = mk('div', undefined, 'tt-scart-edit-row');
          const qtyIn = doc.createElement('input');
          qtyIn.type = 'number';
          qtyIn.min = '1';
          qtyIn.max = '99';
          qtyIn.value = String(line.qty || 1);
          qtyIn.setAttribute('aria-label', 'Số lượng');
          qtyIn.setAttribute('data-cart-edit-qty', line.cartLineId);

          const noteIn = doc.createElement('input');
          noteIn.type = 'text';
          noteIn.placeholder = 'Ghi chú cho Sales...';
          noteIn.value = line.notes || '';
          noteIn.setAttribute('aria-label', 'Ghi chú');
          noteIn.setAttribute('data-cart-edit-note', line.cartLineId);

          const saveEditBtn = mk('button', 'Lưu', 'tt-scart-mini-btn');
          saveEditBtn.type = 'button';
          saveEditBtn.setAttribute('data-cart-save-edit', line.cartLineId);
          saveEditBtn.onclick = () => {
            const nextQty = Math.max(1, Math.min(99, Math.floor(Number(qtyIn.value) || 1)));
            const patch = { qty: nextQty, notes: noteIn.value };
            if (line.priceConfirmed && Number.isFinite(line.unitPriceVnd) && line.unitPriceVnd > 0) {
              patch.totalVnd = line.unitPriceVnd * nextQty;
            }
            store.updateLine(line.cartLineId, patch);
            editingLineId = '';
            broadcastCartUpdated(store.getSnapshot());
          };
          editRow.append(qtyIn, noteIn, saveEditBtn);
          card.appendChild(editRow);
        }

        listWrap.appendChild(card);
      }
    }
    panel.appendChild(listWrap);

    // Footer
    const foot = mk('div', undefined, 'tt-scart-foot');
    const activeLines = isFull ? snap.selectedLines : snap.lines;
    const activeTotals = isFull ? snap.selectedTotals : snap.totals;
    const blockedActiveCount = activeLines.filter(isLineEffectivelyBlocked).length;
    const totRow = mk('div', undefined, 'tt-scart-totals-row');
    const totLabel = isFull
      ? `Đã chọn ${activeTotals.lineCount} mục:`
      : `Tạm tính (${activeTotals.lineCount} mục):`;
    const totVal = activeTotals.lineCount === 0
      ? 'Chưa chọn mục nào'
      : (activeTotals.confirmedCount > 0 && activeTotals.pendingPriceCount > 0
        ? `${formatVndCart(activeTotals.confirmedSumVnd)} (+ ${activeTotals.pendingPriceCount} Cần Sales kiểm)`
        : (activeTotals.confirmedCount > 0 ? formatVndCart(activeTotals.confirmedSumVnd) : 'Cần Sales kiểm'));
    totRow.append(mk('span', totLabel), mk('strong', totVal));
    foot.appendChild(totRow);

    if (blockedActiveCount > 0) {
      const blkBanner = mk(
        'div',
        `Đã khóa chốt: có ${blockedActiveCount} mục hết hạn, Stop Sales hoặc giá 0đ/thiếu giá. Vui lòng đổi ngày hợp lệ, bỏ chọn hoặc xóa mục bị cảnh báo đỏ.`,
        'tt-scart-blocked-banner'
      );
      blkBanner.setAttribute('role', 'alert');
      blkBanner.setAttribute('data-cart-blocked-banner', '1');
      foot.appendChild(blkBanner);
    }

    if (statusMessage) {
      foot.appendChild(mk('div', statusMessage, 'tt-scart-status'));
    }

    const footActs = mk('div', undefined, 'tt-scart-foot-acts');
    if (!isFull) {
      const openFullBtn = mk('button', 'Xem giỏ & chốt', 'tt-scart-btn tt-scart-btn--primary');
      openFullBtn.type = 'button';
      openFullBtn.setAttribute('data-cart-open-full', '1');
      openFullBtn.disabled = snap.lines.length === 0;
      openFullBtn.onclick = () => {
        currentView = 'full';
        statusMessage = '';
        render();
      };
      footActs.appendChild(openFullBtn);
    } else {
      const continueBtn = mk('button', 'Tiếp tục chọn dịch vụ', 'tt-scart-btn');
      continueBtn.type = 'button';
      continueBtn.setAttribute('data-cart-continue', '1');
      continueBtn.onclick = () => {
        close();
        if (typeof onContinueBrowsing === 'function') onContinueBrowsing();
      };

      const sendBtn = mk('button', 'Gửi yêu cầu các mục đã chọn', 'tt-scart-btn tt-scart-btn--primary');
      sendBtn.type = 'button';
      sendBtn.setAttribute('data-cart-submit-selected', '1');
      sendBtn.disabled = snap.selectedLines.length === 0 || blockedActiveCount > 0;
      if (blockedActiveCount > 0) sendBtn.setAttribute('data-cart-submit-locked', '1');
      sendBtn.onclick = () => { triggerSendSelected(); };

      footActs.append(continueBtn, sendBtn);
    }
    foot.appendChild(footActs);
    panel.appendChild(foot);
  };

  unsub = store.subscribe(() => {
    if (backdrop.isConnected) render();
  });

  render();
  doc.body.appendChild(backdrop);

  return {
    drawer: backdrop,
    close,
    setView: (v) => {
      currentView = v === 'full' ? 'full' : 'quick';
      render();
    },
    triggerSendSelected,
    getSnapshot: () => store.getSnapshot()
  };
}

export function mountServiceCartHeaderButton({
  doc = globalThis.document,
  container = null,
  anchorBefore = null,
  cart = null,
  scopeKey = '',
  modalOptions = {},
  checkDateStatus = null,
  onOpenDrawer = null,
  onSendSelected = null,
  isInternalSalesCheckoutActor = undefined,
  onSalesCheckoutToKlv = null
} = {}) {
  if (!doc) return null;
  ensureServiceCartStyles(doc);
  const store = cart || getSharedServiceCart(scopeKey || resolveServiceCartScopeKey());

  const targetContainer = container || doc.getElementById?.('tt-ctv-header-bar') || null;
  if (!targetContainer) return null;

  let cartBtn = targetContainer.querySelector?.('[data-tt-service-cart-btn="1"]') || null;
  let badge = cartBtn?.querySelector?.('[data-tt-service-cart-badge="1"]') || null;

  if (!cartBtn) {
    cartBtn = doc.createElement('button');
    cartBtn.type = 'button';
    cartBtn.id = targetContainer.id === 'tt-ctv-header-bar' ? CART_BTN_ID : '';
    cartBtn.className = 'tt-hdr-chip tt-hdr-cart-btn';
    cartBtn.setAttribute('data-tt-service-cart-btn', '1');
    cartBtn.setAttribute('aria-label', 'Giỏ dịch vụ');
    cartBtn.setAttribute('title', 'Giỏ dịch vụ');
    cartBtn.appendChild(makeCartSvg(doc, 'cart', 15));

    badge = doc.createElement('span');
    badge.className = 'tt-hdr-cart-badge';
    badge.setAttribute('data-tt-service-cart-badge', '1');
    badge.textContent = '0';
    badge.hidden = true;
    cartBtn.appendChild(badge);

    // Mount cleanly right next to Bell icon (.tt-hdr-noti-wrap / [data-ctv-noti-bell])
    const bellWrap = anchorBefore
      || targetContainer.querySelector?.('.tt-hdr-noti-wrap')
      || targetContainer.querySelector?.('[data-ctv-noti-bell]');
    if (bellWrap && bellWrap.parentNode === targetContainer) {
      if (bellWrap.nextSibling) targetContainer.insertBefore(cartBtn, bellWrap.nextSibling);
      else targetContainer.appendChild(cartBtn);
    } else {
      targetContainer.appendChild(cartBtn);
    }
  }

  const syncBadge = (snap) => {
    const cnt = Math.max(0, Number(snap?.totals?.lineCount ?? snap?.lines?.length ?? 0));
    if (badge) {
      badge.textContent = cnt > 99 ? '99+' : String(cnt);
      badge.hidden = cnt <= 0;
    }
    cartBtn.setAttribute('data-cart-count', String(cnt));
  };

  const hasIncomingModalOpts = modalOptions && typeof modalOptions === 'object' && Object.keys(modalOptions).length > 0;
  if (hasIncomingModalOpts) {
    cartBtn.__ttCartModalOpts = modalOptions;
  }
  if (typeof onOpenDrawer === 'function') {
    cartBtn.__ttCartOnOpenDrawer = onOpenDrawer;
  }
  if (typeof onSendSelected === 'function') {
    cartBtn.__ttCartOnSendSelected = onSendSelected;
  }
  if (typeof checkDateStatus === 'function') {
    cartBtn.__ttCartCheckDateStatus = checkDateStatus;
  }
  if (isInternalSalesCheckoutActor !== undefined) {
    cartBtn.__ttCartIsInternalSales = isInternalSalesCheckoutActor;
  }
  if (typeof onSalesCheckoutToKlv === 'function') {
    cartBtn.__ttCartOnSalesCheckout = onSalesCheckoutToKlv;
  }

  cartBtn.onclick = () => {
    const activeOpenDrawer = cartBtn.__ttCartOnOpenDrawer || onOpenDrawer;
    if (typeof activeOpenDrawer === 'function') {
      return activeOpenDrawer({ cart: store, initialView: 'quick' });
    }
    return openServiceCartDrawer({
      doc,
      cart: store,
      initialView: 'quick',
      modalOptions: cartBtn.__ttCartModalOpts || modalOptions || {},
      checkDateStatus: cartBtn.__ttCartCheckDateStatus || checkDateStatus,
      onSendSelected: cartBtn.__ttCartOnSendSelected || onSendSelected,
      isInternalSalesCheckoutActor: cartBtn.__ttCartIsInternalSales !== undefined ? cartBtn.__ttCartIsInternalSales : isInternalSalesCheckoutActor,
      onSalesCheckoutToKlv: cartBtn.__ttCartOnSalesCheckout || onSalesCheckoutToKlv
    });
  };

  if (typeof cartBtn.__ttCartUnsub === 'function') {
    try { cartBtn.__ttCartUnsub(); } catch (_) {}
  }
  cartBtn.__ttCartUnsub = store.subscribe(syncBadge);
  syncBadge(store.getSnapshot());

  return {
    button: cartBtn,
    badge,
    destroy: () => {
      try { cartBtn.__ttCartUnsub?.(); } catch (_) {}
    }
  };
}

export function mountServiceCartSubtotalBar({
  doc = globalThis.document,
  host = null,
  cart = null,
  scopeKey = '',
  modalOptions = {},
  checkDateStatus = null,
  onOpenDrawer = null,
  onSendSelected = null,
  isInternalSalesCheckoutActor = undefined,
  onSalesCheckoutToKlv = null
} = {}) {
  if (!doc || !host) return null;
  ensureServiceCartStyles(doc);
  const store = cart || getSharedServiceCart(scopeKey || resolveServiceCartScopeKey());

  let bar = host.querySelector?.('[data-tt-service-cart-bar="1"]') || null;
  if (!bar) {
    bar = doc.createElement('div');
    bar.className = 'tt-scart-subbar';
    bar.setAttribute('data-tt-service-cart-bar', '1');
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Tóm tắt giỏ dịch vụ');
    host.appendChild(bar);
  }

  const renderBar = (snap) => {
    const cnt = snap?.lines?.length || 0;
    bar.hidden = cnt <= 0;
    if (cnt <= 0) {
      bar.replaceChildren();
      return;
    }
    bar.replaceChildren();
    const info = doc.createElement('div');
    info.className = 'tt-scart-subbar-info';
    info.appendChild(makeCartSvg(doc, 'cart', 16));
    const lbl = doc.createElement('span');
    lbl.textContent = formatCartTotalsBannerText(snap.totals);
    info.appendChild(lbl);

    const openBtn = doc.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'tt-scart-subbar-cta';
    openBtn.setAttribute('data-cart-bar-open', '1');
    openBtn.textContent = 'Xem giỏ & chốt';
    openBtn.onclick = () => {
      if (typeof onOpenDrawer === 'function') {
        return onOpenDrawer({ cart: store, initialView: 'full' });
      }
      return openServiceCartDrawer({
        doc,
        cart: store,
        initialView: 'full',
        modalOptions,
        checkDateStatus,
        onSendSelected,
        isInternalSalesCheckoutActor,
        onSalesCheckoutToKlv
      });
    };

    bar.append(info, openBtn);
  };

  if (typeof bar.__ttCartBarUnsub === 'function') {
    try { bar.__ttCartBarUnsub(); } catch (_) {}
  }
  bar.__ttCartBarUnsub = store.subscribe(renderBar);
  renderBar(store.getSnapshot());

  return {
    bar,
    destroy: () => {
      try { bar.__ttCartBarUnsub?.(); } catch (_) {}
    }
  };
}
