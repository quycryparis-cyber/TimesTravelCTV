/**
 * Times Travel CTV v6.9.4 (T23-M11.12 + T23-M11.05) — Side-by-Side Hotel Comparison Modal (2-3 Hotels)
 * Also exports shared detectHotelMarketScope & matchesHotelMarketFilter helpers used by BenchmarkHub.
 * Invariants:
 *   - ZERO Unicode Emoji (inline SVG icons & clean Vietnamese text only)
 *   - ZERO External CDN
 *   - ZERO imports from src/views/ops/* or VisualEditor.js (Zero-KB CTV Isolation)
 */

import { computeActiveMinRoomPrice } from '../PricingEngine.js';

export const HOTEL_COMPARE_MIN = 2;
export const HOTEL_COMPARE_MAX = 3;

const COMPARE_MODAL_ID = 'tt-hotel-compare-modal';
const COMPARE_STYLE_ID = 'tt-hotel-compare-styles';

function stripFold(raw) {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanText(raw, max = 260) {
  return String(raw ?? '')
    .normalize('NFC')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function formatVndNight(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return '';
  return `${String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ/đêm`;
}

function formatIsoVi(iso) {
  const s = String(iso || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const [y, m, d] = s.split('-');
  return `${d}/${m}/${y}`;
}

function getVnTodayIso() {
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
}

const DOMESTIC_TOKEN_RE = /\b(?:noi\s*dia|viet\s*nam|quoc\s*tich\s*viet\s*nam|khach\s*viet|domestic|local\s*market)\b/;
const INBOUND_TOKEN_RE = /\b(?:inbound|quoc\s*te|nuoc\s*ngoai|foreign(?:er)?s?|international|expats?|han\s*quoc|trung\s*quoc|dai\s*loan|nhat\s*ban|an\s*do|cac\s*thi\s*truong\s*khac|other\s*markets?|korean?|chinese|taiwan(?:ese)?|japanese|indian?)\b/;
const BOTH_TOKEN_RE = /\b(?:tat\s*ca\s*(?:thi\s*truong|khach)|all\s*markets?|moi\s*quoc\s*tich|noi\s*dia\s*(?:&|va|\/)\s*(?:inbound|quoc\s*te)|domestic\s*(?:&|and|\/)\s*inbound)\b/;

/**
 * Resolves market scope for a hotel (and optional detail object).
 * Shared hotels (both domestic & inbound, or unspecified) return `{ code: 'both', domestic: true, inbound: true }`
 * so filtering by Nội địa or Inbound NEVER falsely hides shared properties.
 */
export function detectHotelMarketScope(hotel = {}, detail = null) {
  const h = (hotel && typeof hotel === 'object') ? hotel : {};
  const d = (detail && typeof detail === 'object') ? detail : (h.detail && typeof h.detail === 'object' ? h.detail : null);

  let hasDom = false;
  let hasInb = false;
  let hasBoth = false;

  const inspectToken = (raw) => {
    const folded = stripFold(raw);
    if (!folded) return;
    if (folded === 'both' || folded === 'all' || folded === 'shared' || folded === 'domestic_inbound') {
      hasBoth = true;
      return;
    }
    if (BOTH_TOKEN_RE.test(folded)) {
      hasBoth = true;
      return;
    }
    if (folded === 'domestic' || folded === 'vn' || DOMESTIC_TOKEN_RE.test(folded)) {
      hasDom = true;
    }
    if (folded === 'inbound' || folded === 'intl' || INBOUND_TOKEN_RE.test(folded)) {
      hasInb = true;
    }
  };

  for (const src of [h, d]) {
    if (!src) continue;
    if (Array.isArray(src.markets)) src.markets.forEach(inspectToken);
    inspectToken(src.market);
    inspectToken(src.marketCode);
    inspectToken(src.marketLabel);
    inspectToken(src.targetAudience);
    inspectToken(src.audience);
    const progs = Array.isArray(src.programs) ? src.programs : [];
    for (const p of progs) {
      if (!p || typeof p !== 'object') continue;
      inspectToken(p.market);
      inspectToken(p.marketLabel);
      inspectToken(p.targetAudience);
      if (Array.isArray(p.prices)) {
        for (const tbl of p.prices) {
          for (const row of (tbl?.rows || [])) {
            for (const r of (row?.rates || [])) {
              inspectToken(r?.market);
              inspectToken(r?.marketLabel);
            }
          }
        }
      }
      if (Array.isArray(p.rates)) {
        for (const r of p.rates) {
          inspectToken(r?.market);
          inspectToken(r?.marketLabel);
        }
      }
    }
  }

  if (hasBoth || (hasDom && hasInb) || (!hasDom && !hasInb)) {
    return {
      code: 'both',
      domestic: true,
      inbound: true,
      label: 'Nội địa & Inbound'
    };
  }
  if (hasDom) {
    return {
      code: 'domestic',
      domestic: true,
      inbound: false,
      label: 'Nội địa'
    };
  }
  return {
    code: 'inbound',
    domestic: false,
    inbound: true,
    label: 'Inbound'
  };
}

export function matchesHotelMarketFilter(hotel, marketFilter = 'all', detail = null) {
  const f = stripFold(marketFilter);
  if (!f || f === 'all' || f === 'tat ca') return true;
  const scope = detectHotelMarketScope(hotel, detail);
  if (f === 'domestic' || f === 'noi dia') return scope.domestic === true;
  if (f === 'inbound' || f === 'quoc te') return scope.inbound === true;
  return true;
}

function resolveCompareBestPrice(hotel, stayContext, todayIso) {
  const h = (hotel && typeof hotel === 'object') ? hotel : {};
  const ctxPrice = stayContext?.ratesByHotelId?.[h.id];
  if (Number.isFinite(Number(ctxPrice)) && Number(ctxPrice) > 0) {
    const amt = Math.round(Number(ctxPrice));
    return { amount: amt, status: 'ACTIVE', label: formatVndNight(amt) };
  }
  const target = (h.detail && typeof h.detail === 'object') ? h.detail : h;
  const evalRes = computeActiveMinRoomPrice(target, todayIso);
  if (evalRes && evalRes.status === 'ACTIVE' && Number.isFinite(Number(evalRes.price)) && Number(evalRes.price) > 0) {
    const amt = Math.round(Number(evalRes.price));
    return { amount: amt, status: 'ACTIVE', label: formatVndNight(amt) };
  }
  const fallbackMin = Number(h.minPrice ?? target.minPrice ?? 0);
  if (evalRes?.status !== 'EXPIRED' && Number.isFinite(fallbackMin) && fallbackMin >= 100000) {
    const amt = Math.round(fallbackMin);
    return { amount: amt, status: 'ACTIVE', label: formatVndNight(amt) };
  }
  if (evalRes?.status === 'EXPIRED') {
    return { amount: null, status: 'EXPIRED', label: 'Hết hạn · Hỏi Sales' };
  }
  return { amount: null, status: 'CONTACT', label: 'Liên hệ Sales' };
}

function resolveCompareValidity(hotel) {
  const h = (hotel && typeof hotel === 'object') ? hotel : {};
  const d = (h.detail && typeof h.detail === 'object') ? h.detail : null;
  const direct = cleanText(
    h.stayPeriod || d?.stayPeriod || h.validPeriod || d?.validPeriod || h.bookingPeriod || d?.bookingPeriod || '',
    140
  );
  if (direct) return direct;

  const vFrom = cleanText(h.validFrom || d?.validFrom || '', 20);
  const vTo = cleanText(h.validTo || d?.validTo || '', 20);
  if (vFrom && vTo) return `${formatIsoVi(vFrom)} - ${formatIsoVi(vTo)}`;
  if (vTo) return `Đến ${formatIsoVi(vTo)}`;

  const windows = [
    ...(Array.isArray(h.effectiveRateWindows) ? h.effectiveRateWindows : []),
    ...(Array.isArray(h.pw) ? h.pw : []),
    ...(Array.isArray(d?.effectiveRateWindows) ? d.effectiveRateWindows : [])
  ];
  let maxTo = '';
  let minFrom = '';
  for (const w of windows) {
    if (!w || typeof w !== 'object') continue;
    const f = String(w.f || w.stayFrom || w.validFrom || w.from || '').slice(0, 10);
    const t = String(w.t || w.stayTo || w.validTo || w.to || '').slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(f) && (!minFrom || f < minFrom)) minFrom = f;
    if (/^\d{4}-\d{2}-\d{2}$/.test(t) && (!maxTo || t > maxTo)) maxTo = t;
  }
  if (minFrom && maxTo) return `${formatIsoVi(minFrom)} - ${formatIsoVi(maxTo)}`;
  if (maxTo) return `Đến ${formatIsoVi(maxTo)}`;
  return 'Liên hệ Sales xác nhận';
}

function resolveCompareChildPolicy(hotel) {
  const h = (hotel && typeof hotel === 'object') ? hotel : {};
  const d = (h.detail && typeof h.detail === 'object') ? h.detail : null;
  const lines = [];
  const push = (val) => {
    const s = cleanText(typeof val === 'string' ? val : val?.text, 160);
    if (s && !lines.includes(s)) lines.push(s);
  };
  if (typeof h.childPolicy === 'string') push(h.childPolicy);
  if (Array.isArray(h.childPolicy)) h.childPolicy.forEach(push);
  if (typeof d?.childPolicy === 'string') push(d.childPolicy);
  const progs = Array.isArray(d?.programs) && d.programs.length ? d.programs : (Array.isArray(h.programs) ? h.programs : []);
  for (const p of progs) {
    if (Array.isArray(p?.children)) {
      for (const c of p.children) push(c);
    }
  }
  if (lines.length) return lines.slice(0, 2).join(' · ');
  return 'Theo chính sách khách sạn';
}

function resolveCompareHighlights(hotel) {
  const h = (hotel && typeof hotel === 'object') ? hotel : {};
  const d = (h.detail && typeof h.detail === 'object') ? h.detail : null;
  const bits = [];
  const push = (val) => {
    const s = cleanText(typeof val === 'string' ? val : val?.text, 120);
    if (s && !bits.includes(s)) bits.push(s);
  };
  const types = Array.isArray(h.specialTypes) ? h.specialTypes.map((x) => stripFold(x)) : [];
  if (types.includes('commit') || h.isCommit) push('Quỹ Commit');
  if (types.includes('voucher') || h.isVoucher) push('Có Voucher');
  if (types.includes('top_account') || h.isTopAccount) push('Top Account');
  if (Array.isArray(h.highlights)) h.highlights.forEach(push);
  else if (typeof h.highlights === 'string') push(h.highlights);
  if (Array.isArray(h.stayInfo)) h.stayInfo.slice(0, 2).forEach(push);
  else if (typeof h.stayInfo === 'string') push(h.stayInfo);
  const progs = Array.isArray(d?.programs) && d.programs.length ? d.programs : (Array.isArray(h.programs) ? h.programs : []);
  for (const p of progs) {
    if (Array.isArray(p?.includes)) {
      for (const inc of p.includes.slice(0, 2)) push(inc);
    }
    if (bits.length >= 3) break;
  }
  if (bits.length) return bits.slice(0, 3).join(' · ');
  return 'Xem chi tiết bảng giá';
}

/**
 * Pure builder producing a structured side-by-side comparison matrix for 2-3 hotels.
 */
export function buildHotelCompareMatrix(hotels = [], stayContext = null) {
  const input = Array.isArray(hotels) ? hotels : [];
  const deduped = [];
  const seen = new Set();
  for (const h of input) {
    if (!h || typeof h !== 'object') continue;
    const id = cleanText(h.id || h.hotelId || '', 96);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    deduped.push(h);
    if (deduped.length >= HOTEL_COMPARE_MAX) break;
  }

  const todayIso = cleanText(stayContext?.todayIso || '', 10) || getVnTodayIso();
  const normalized = deduped.map((h) => {
    const id = cleanText(h.id || h.hotelId || '', 96);
    const hotelName = cleanText(h.fullHotelName || h.hotelName || h.name || 'Khách sạn', 180);
    const starsNum = Math.max(0, Math.min(5, Math.floor(Number(h.stars) || 0)));
    const areaPart = cleanText(h.province || h.area || h.city || '', 80);
    const starsAreaLabel = [starsNum > 0 ? `${starsNum} sao` : '', areaPart].filter(Boolean).join(' · ') || 'Đang cập nhật';
    const priceInfo = resolveCompareBestPrice(h, stayContext, todayIso);
    const marketScope = detectHotelMarketScope(h);
    const validityLabel = resolveCompareValidity(h);
    const childPolicySummary = resolveCompareChildPolicy(h);
    const highlightsSummary = resolveCompareHighlights(h);

    return {
      id,
      hotelName,
      province: areaPart,
      stars: starsNum,
      starsAreaLabel,
      bestPriceVnd: priceInfo.amount,
      bestPriceStatus: priceInfo.status,
      bestPriceLabel: priceInfo.label,
      isLowestPrice: false,
      marketCode: marketScope.code,
      marketLabel: marketScope.label,
      validityLabel,
      childPolicySummary,
      highlightsSummary,
      raw: h
    };
  });

  const activePrices = normalized.map((x) => x.bestPriceVnd).filter((p) => Number.isFinite(p) && p > 0);
  if (activePrices.length >= 1) {
    const minActive = Math.min(...activePrices);
    for (const item of normalized) {
      if (item.bestPriceVnd === minActive) item.isLowestPrice = true;
    }
  }

  const rows = [
    {
      key: 'stars_area',
      label: 'Hạng sao / Khu vực',
      values: normalized.map((x) => x.starsAreaLabel)
    },
    {
      key: 'best_price',
      label: 'Giá tốt nhất / đêm',
      values: normalized.map((x) => x.bestPriceLabel),
      highlights: normalized.map((x) => x.isLowestPrice)
    },
    {
      key: 'market',
      label: 'Thị trường áp dụng',
      values: normalized.map((x) => x.marketLabel)
    },
    {
      key: 'validity',
      label: 'Hiệu lực giá',
      values: normalized.map((x) => x.validityLabel)
    },
    {
      key: 'child_policy',
      label: 'Chính sách trẻ em',
      values: normalized.map((x) => x.childPolicySummary)
    },
    {
      key: 'highlights',
      label: 'Điểm nổi bật',
      values: normalized.map((x) => x.highlightsSummary)
    }
  ];

  return {
    hotels: normalized,
    count: normalized.length,
    canCompare: normalized.length >= HOTEL_COMPARE_MIN && normalized.length <= HOTEL_COMPARE_MAX,
    stayContext: stayContext || null,
    rows
  };
}

const HOTEL_COMPARE_CSS = `
.tt-hcmp-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000030;
  background: rgba(15, 36, 30, 0.52);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  box-sizing: border-box;
}
.tt-hcmp-dialog {
  width: min(960px, 100%);
  max-height: min(90vh, 780px);
  background: #FFFFFF;
  color: #162621;
  border-radius: 16px;
  border: 1px solid #D8E2DC;
  box-shadow: 0 18px 48px rgba(15, 36, 30, 0.26);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-sizing: border-box;
}
.tt-hcmp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 18px;
  background: #FAF8F3;
  border-bottom: 1px solid #E5DFD3;
}
.tt-hcmp-head h2 {
  margin: 0;
  font-size: 1.06rem;
  font-weight: 800;
  color: #114B3C;
}
.tt-hcmp-sub {
  margin: 2px 0 0;
  font-size: 0.8rem;
  color: #4E6760;
}
.tt-hcmp-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 9px;
  border: 1px solid #CBD9D2;
  background: #FFFFFF;
  color: #163A32;
  cursor: pointer;
}
.tt-hcmp-body {
  padding: 14px 18px 18px;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.tt-hcmp-stay-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 12px;
  border-radius: 9px;
  background: #EDF5F1;
  color: #114B3C;
  font-size: 0.82rem;
  font-weight: 600;
}
.tt-hcmp-picker {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px 10px;
  border-radius: 10px;
  background: #F8FAF9;
  border: 1px solid #E2EAE5;
}
.tt-hcmp-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border-radius: 999px;
  background: #FFFFFF;
  border: 1px solid #BBD0C6;
  font-size: 0.8rem;
  font-weight: 650;
  color: #133C31;
}
.tt-hcmp-chip-rm {
  border: 0;
  background: transparent;
  color: #991B1B;
  font-weight: 800;
  cursor: pointer;
  padding: 0 2px;
  line-height: 1;
}
.tt-hcmp-add-select {
  min-height: 32px;
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid #C6D7CF;
  background: #FFFFFF;
  color: #163A32;
  font: inherit;
  font-size: 0.82rem;
  max-width: 240px;
}
.tt-hcmp-table-wrap {
  width: 100%;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
  border: 1px solid #DCE6E0;
  border-radius: 12px;
}
.tt-hcmp-table {
  width: 100%;
  border-collapse: collapse;
  min-width: 520px;
  font-size: 0.85rem;
}
.tt-hcmp-table th,
.tt-hcmp-table td {
  padding: 10px 12px;
  border-bottom: 1px solid #E6ECE9;
  border-right: 1px solid #E6ECE9;
  vertical-align: top;
  text-align: left;
  line-height: 1.42;
}
.tt-hcmp-table th:last-child,
.tt-hcmp-table td:last-child {
  border-right: 0;
}
.tt-hcmp-table tr:last-child th,
.tt-hcmp-table tr:last-child td {
  border-bottom: 0;
}
.tt-hcmp-table thead th {
  background: #F4F8F6;
  color: #114B3C;
  font-weight: 800;
}
.tt-hcmp-col-criteria {
  width: 170px;
  min-width: 135px;
  background: #FAF8F3;
  color: #2A433B;
  font-weight: 700;
}
.tt-hcmp-price-best {
  color: #114B3C;
  font-weight: 800;
}
.tt-hcmp-best-tag {
  display: inline-block;
  margin-left: 6px;
  padding: 1px 6px;
  border-radius: 999px;
  background: #ECFDF5;
  border: 1px solid #A7F3D0;
  color: #065F46;
  font-size: 0.7rem;
  font-weight: 700;
}
.tt-hcmp-open-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  padding: 6px 14px;
  border-radius: 8px;
  border: 0;
  background: #114B3C;
  color: #FFFFFF;
  font: inherit;
  font-size: 0.82rem;
  font-weight: 700;
  cursor: pointer;
}
.tt-hcmp-empty {
  padding: 20px 14px;
  text-align: center;
  border-radius: 10px;
  background: #FAF8F3;
  color: #4E6760;
  font-size: 0.88rem;
}
@media (max-width: 640px) {
  .tt-hcmp-backdrop {
    padding: 0;
    align-items: flex-end;
  }
  .tt-hcmp-dialog {
    width: 100vw;
    max-height: 92dvh;
    border-radius: 16px 16px 0 0;
  }
  .tt-hcmp-body {
    padding: 12px;
  }
}
`;

export function ensureHotelCompareStyles(doc = globalThis.document) {
  if (!doc || !doc.head || doc.getElementById(COMPARE_STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = COMPARE_STYLE_ID;
  st.textContent = HOTEL_COMPARE_CSS;
  doc.head.appendChild(st);
}

function makeCloseSvg(doc) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const l1 = doc.createElementNS(ns, 'line');
  l1.setAttribute('x1', '18'); l1.setAttribute('y1', '6'); l1.setAttribute('x2', '6'); l1.setAttribute('y2', '18');
  const l2 = doc.createElementNS(ns, 'line');
  l2.setAttribute('x1', '6'); l2.setAttribute('y1', '6'); l2.setAttribute('x2', '18'); l2.setAttribute('y2', '18');
  svg.append(l1, l2);
  return svg;
}

function formatStayContextText(stayContext) {
  if (!stayContext || typeof stayContext !== 'object') return '';
  const bits = [];
  if (stayContext.fromDate && stayContext.toDate) {
    bits.push(`Kỳ ở: ${formatIsoVi(stayContext.fromDate)} - ${formatIsoVi(stayContext.toDate)}`);
  }
  const rooms = Number(stayContext.rooms || stayContext.roomCount || 0);
  if (rooms > 0) bits.push(`${rooms} phòng`);
  const adults = Number(stayContext.adults || 0);
  if (adults > 0) bits.push(`${adults} người lớn`);
  const children = Number(stayContext.children || 0);
  if (children > 0) bits.push(`${children} trẻ em`);
  return bits.join(' · ');
}

export function openHotelCompareModal({
  doc = globalThis.document,
  window: winArg = globalThis.window,
  hotels = [],
  selectedIds = [],
  stayContext = null,
  onSelectHotel = null,
  onChangeSelection = null,
  onClose = null
} = {}) {
  const targetDoc = doc || winArg?.document || globalThis.document;
  if (!targetDoc || !targetDoc.body) return null;
  ensureHotelCompareStyles(targetDoc);

  const prev = targetDoc.getElementById(COMPARE_MODAL_ID);
  if (prev) prev.remove();

  const allHotels = Array.isArray(hotels) ? hotels.filter((h) => h && typeof h === 'object' && h.id) : [];
  const byId = new Map(allHotels.map((h) => [String(h.id), h]));

  const normalizeIds = (ids) => {
    const out = [];
    const seen = new Set();
    for (const rawId of (Array.isArray(ids) ? ids : [])) {
      const id = String(rawId || '').trim();
      if (!id || seen.has(id) || !byId.has(id)) continue;
      seen.add(id);
      out.push(id);
      if (out.length >= HOTEL_COMPARE_MAX) break;
    }
    return out;
  };

  let activeIds = normalizeIds(selectedIds);
  if (!activeIds.length && allHotels.length >= HOTEL_COMPARE_MIN) {
    activeIds = allHotels.slice(0, HOTEL_COMPARE_MIN).map((h) => String(h.id));
  }

  const backdrop = targetDoc.createElement('div');
  backdrop.id = COMPARE_MODAL_ID;
  backdrop.className = 'tt-hcmp-backdrop';
  backdrop.setAttribute('data-tt-hotel-compare-modal', '1');
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'So sánh khách sạn');

  const dialog = targetDoc.createElement('div');
  dialog.className = 'tt-hcmp-dialog';
  backdrop.appendChild(dialog);

  const mk = (tag, text, cls) => {
    const n = targetDoc.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = cleanText(text, 600);
    if (cls) n.className = cls;
    return n;
  };

  const onKeyDown = (ev) => {
    if (ev.key === 'Escape') close();
  };

  const close = () => {
    try { targetDoc.removeEventListener('keydown', onKeyDown); } catch (_) {}
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    if (typeof onClose === 'function') onClose([...activeIds]);
  };

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) close();
  });
  targetDoc.addEventListener('keydown', onKeyDown);

  let currentMatrix = buildHotelCompareMatrix([], stayContext);

  const render = () => {
    const selectedHotels = activeIds.map((id) => byId.get(id)).filter(Boolean);
    currentMatrix = buildHotelCompareMatrix(selectedHotels, stayContext);
    dialog.replaceChildren();

    const head = mk('div', undefined, 'tt-hcmp-head');
    const titleWrap = mk('div');
    titleWrap.append(
      mk('h2', `So sánh khách sạn (${currentMatrix.count}/${HOTEL_COMPARE_MAX})`),
      mk('p', 'Chọn từ 2 đến 3 khách sạn để đối chiếu nhanh giá, thị trường, hiệu lực và chính sách.', 'tt-hcmp-sub')
    );
    const closeBtn = mk('button', undefined, 'tt-hcmp-close');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Đóng bảng so sánh');
    closeBtn.setAttribute('data-compare-close', '1');
    closeBtn.appendChild(makeCloseSvg(targetDoc));
    closeBtn.onclick = close;
    head.append(titleWrap, closeBtn);
    dialog.appendChild(head);

    const body = mk('div', undefined, 'tt-hcmp-body');

    const stayTxt = formatStayContextText(stayContext);
    if (stayTxt) {
      const stayEl = mk('div', stayTxt, 'tt-hcmp-stay-pill');
      stayEl.setAttribute('data-tt-compare-stay-ctx', '1');
      body.appendChild(stayEl);
    }

    // Picker bar to remove or add up to 3 hotels
    const picker = mk('div', undefined, 'tt-hcmp-picker');
    picker.setAttribute('data-tt-compare-picker', '1');
    for (const h of currentMatrix.hotels) {
      const chip = mk('span', undefined, 'tt-hcmp-chip');
      chip.append(mk('span', h.hotelName));
      const rmBtn = mk('button', '×', 'tt-hcmp-chip-rm');
      rmBtn.type = 'button';
      rmBtn.setAttribute('aria-label', `Bỏ ${h.hotelName} khỏi so sánh`);
      rmBtn.setAttribute('data-compare-remove', h.id);
      rmBtn.onclick = () => {
        activeIds = activeIds.filter((x) => x !== h.id);
        if (typeof onChangeSelection === 'function') onChangeSelection([...activeIds]);
        render();
      };
      chip.appendChild(rmBtn);
      picker.appendChild(chip);
    }

    if (activeIds.length < HOTEL_COMPARE_MAX) {
      const remaining = allHotels.filter((h) => !activeIds.includes(String(h.id)));
      if (remaining.length) {
        const sel = targetDoc.createElement('select');
        sel.className = 'tt-hcmp-add-select';
        sel.setAttribute('aria-label', 'Thêm khách sạn để so sánh');
        sel.setAttribute('data-compare-add-select', '1');
        const ph = targetDoc.createElement('option');
        ph.value = '';
        ph.textContent = `+ Thêm khách sạn (${activeIds.length}/${HOTEL_COMPARE_MAX})`;
        sel.appendChild(ph);
        for (const cand of remaining) {
          const opt = targetDoc.createElement('option');
          opt.value = String(cand.id);
          opt.textContent = cleanText(cand.hotelName || cand.id, 100);
          sel.appendChild(opt);
        }
        sel.onchange = () => {
          const nextId = String(sel.value || '').trim();
          if (!nextId || activeIds.includes(nextId) || activeIds.length >= HOTEL_COMPARE_MAX) return;
          activeIds = [...activeIds, nextId];
          if (typeof onChangeSelection === 'function') onChangeSelection([...activeIds]);
          render();
        };
        picker.appendChild(sel);
      }
    }
    body.appendChild(picker);

    if (!currentMatrix.canCompare) {
      const msg = mk(
        'div',
        'Vui lòng chọn ít nhất 2 khách sạn (tối đa 3 khách sạn) để hiển thị bảng so sánh đối chiếu.',
        'tt-hcmp-empty'
      );
      msg.setAttribute('data-tt-compare-need-more', '1');
      body.appendChild(msg);
    } else {
      const wrap = mk('div', undefined, 'tt-hcmp-table-wrap');
      const tbl = mk('table', undefined, 'tt-hcmp-table');
      tbl.setAttribute('data-tt-hotel-compare-table', '1');

      const thead = targetDoc.createElement('thead');
      const hTr = targetDoc.createElement('tr');
      const critTh = mk('th', 'Tiêu chí', 'tt-hcmp-col-criteria');
      critTh.scope = 'col';
      hTr.appendChild(critTh);
      for (const h of currentMatrix.hotels) {
        const th = mk('th', h.hotelName);
        th.scope = 'col';
        th.setAttribute('data-compare-col-hotel', h.id);
        hTr.appendChild(th);
      }
      thead.appendChild(hTr);
      tbl.appendChild(thead);

      const tbody = targetDoc.createElement('tbody');
      for (const row of currentMatrix.rows) {
        const tr = targetDoc.createElement('tr');
        tr.setAttribute('data-compare-row', row.key);
        const rTh = mk('th', row.label, 'tt-hcmp-col-criteria');
        rTh.scope = 'row';
        tr.appendChild(rTh);
        row.values.forEach((val, idx) => {
          const td = targetDoc.createElement('td');
          if (row.key === 'best_price' && row.highlights?.[idx]) {
            const span = mk('span', val, 'tt-hcmp-price-best');
            const tag = mk('span', 'Giá tốt nhất', 'tt-hcmp-best-tag');
            td.append(span, tag);
          } else {
            td.textContent = cleanText(val, 260);
          }
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      }

      // Action row: "Xem chi tiết" opens the hotel directly
      const actTr = targetDoc.createElement('tr');
      actTr.setAttribute('data-compare-row', 'actions');
      const actTh = mk('th', 'Thao tác', 'tt-hcmp-col-criteria');
      actTh.scope = 'row';
      actTr.appendChild(actTh);
      for (const h of currentMatrix.hotels) {
        const td = targetDoc.createElement('td');
        const openBtn = mk('button', 'Xem chi tiết', 'tt-hcmp-open-btn');
        openBtn.type = 'button';
        openBtn.setAttribute('data-compare-open-hotel', h.id);
        openBtn.onclick = () => {
          close();
          if (typeof onSelectHotel === 'function') onSelectHotel(h.id, h.raw);
        };
        td.appendChild(openBtn);
        actTr.appendChild(td);
      }
      tbody.appendChild(actTr);

      tbl.appendChild(tbody);
      wrap.appendChild(tbl);
      body.appendChild(wrap);
    }

    dialog.appendChild(body);
  };

  render();
  targetDoc.body.appendChild(backdrop);

  return {
    modal: backdrop,
    close,
    getSelectedIds: () => [...activeIds],
    setSelectedIds: (nextIds) => {
      activeIds = normalizeIds(nextIds);
      render();
    },
    getMatrix: () => currentMatrix
  };
}
