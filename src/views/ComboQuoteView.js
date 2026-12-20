/* Times Travel CTV v6.8.0 — Unified 1-Screen "Tính combo" UI View (Mục 1, 6, 8, 9)
 * Connects to `src/ComboEngine.js`, `src/utils/DateRangePicker.js`,
 * `src/utils/CurrencyMarkupInput.js` & `src/views/QuotePdfBuilder.js`.
 * Zero-Emoji, Zero-CDN, Zero-NET/Profit Leakage on Client Surfaces, Idempotent Sales Request.
 */

import { publicText } from '../PortalData.js';
import { canUnlockCtvVault } from '../FirestoreCatalog.js';
import * as PricingMod from '../PricingEngine.js';
import {
  COMBO_QUOTE_STATUS,
  parseVndInteger,
  formatVndDisplay,
  formatComboGroupPriceLine,
  computeComboQuote,
  toSanitizedClientQuotePayload,
  renderComboClientText,
  createComboInputSignature
} from '../ComboEngine.js';
import { mountHotelSearchPicker } from '../utils/HotelSearchPicker.js';
import { mountDateRangePicker, diffCalendarNights } from '../utils/DateRangePicker.js';
import {
  mountCurrencyMarkupInput,
  bindVndMoneyInput,
  formatVndDot,
  MARKUP_PRESETS_ROOM
} from '../utils/CurrencyMarkupInput.js';
import {
  buildComboQuotePdfDocument,
  exportComboQuotePdf,
  openPdfBrandPreviewModal,
  formatQuotePdfFilename
} from './QuotePdfBuilder.js';

const COMBO_STYLE_ID = 'tt-combo-view-styles';

export const COMBO_SERVICE_PRESETS = Object.freeze([
  Object.freeze({ id: 'flight', label: 'Vé máy bay', kind: 'flight' }),
  Object.freeze({ id: 'transfer', label: 'Xe', kind: 'transfer' }),
  Object.freeze({ id: 'extra_bed', label: 'Giường phụ', kind: 'service', defaultName: 'Giường phụ', pricingMode: 'per_person' }),
  Object.freeze({ id: 'meal', label: 'Bữa ăn', kind: 'service', defaultName: 'Bữa ăn', pricingMode: 'per_person' }),
  Object.freeze({ id: 'ticket', label: 'Vé tham quan', kind: 'service', defaultName: 'Vé tham quan', pricingMode: 'per_person' }),
  Object.freeze({ id: 'other', label: 'Dịch vụ khác', kind: 'service', defaultName: '', pricingMode: 'per_person', isCompatAddService: true })
]);

const COMBO_VIEW_CSS = `
.tt-mode-switch-bar {
  display: inline-flex;
  gap: 6px;
  padding: 4px;
  border-radius: 10px;
  background: #EDF3F0;
  border: 1px solid #D4E1DB;
  margin-bottom: 12px;
}
.tt-mode-switch-btn {
  min-height: 36px;
  padding: 6px 14px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #354C44;
  font: inherit;
  font-size: 0.88rem;
  font-weight: 700;
  cursor: pointer;
}
.tt-mode-switch-btn.is-active {
  background: #163A32;
  color: #FFFFFF;
}
.tt-combo-wrap {
  display: flex;
  flex-direction: column;
  gap: 12px;
  color: #162621;
}
.tt-combo-card {
  background: #FFFFFF;
  border: 1px solid #D8E3DD;
  border-radius: 12px;
  padding: 13px 15px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.tt-combo-card-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.tt-combo-card-head h3,
.tt-combo-card-head h4 {
  margin: 0;
  font-size: 0.95rem;
  font-weight: 750;
  color: #163A32;
}
.tt-combo-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.tt-combo-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.tt-combo-grid-4 {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.tt-combo-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.84rem;
  font-weight: 600;
  color: #2B3F38;
  min-width: 0;
}
.tt-combo-field-label-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
}
.tt-combo-field input:not([type="checkbox"]),
.tt-combo-field select,
.tt-combo-textarea {
  width: 100%;
  min-height: 38px;
  padding: 6px 10px;
  border: 1px solid #C5D3CC;
  border-radius: 8px;
  background: #FFFFFF;
  color: #14241F;
  font: inherit;
  font-size: 0.9rem;
  box-sizing: border-box;
}
.tt-combo-field input.is-missing {
  border-color: #C2402C;
  background: #FFF7F5;
}
.tt-combo-missing-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  background: #FCEAE7;
  border: 1px solid #E8B5AC;
  color: #9E2A1A;
  font-size: 0.72rem;
  font-weight: 750;
  white-space: nowrap;
}
.tt-combo-textarea {
  min-height: 140px;
  line-height: 1.45;
  resize: vertical;
}
.tt-combo-check {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 0.85rem;
  font-weight: 600;
  color: #233831;
  cursor: pointer;
}
.tt-combo-preset-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 10px;
  background: #F4F8F6;
  border: 1px solid #DCE7E1;
}
.tt-combo-preset-btn {
  min-height: 34px;
  padding: 5px 12px;
  border: 1px solid #C5D6CE;
  border-radius: 999px;
  background: #FFFFFF;
  color: #163A32;
  font: inherit;
  font-size: 0.82rem;
  font-weight: 700;
  cursor: pointer;
}
.tt-combo-preset-btn.is-active {
  background: #163A32;
  border-color: #163A32;
  color: #FFFFFF;
}
.tt-combo-quick-toggles {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
}
.tt-combo-room-box,
.tt-combo-srv-box,
.tt-combo-addon-box {
  background: #F7FAF8;
  border: 1px solid #DCE7E1;
  border-radius: 10px;
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.tt-combo-srv-box.is-disabled {
  opacity: 0.62;
  background: #F4F5F6;
}
.tt-combo-child-row {
  display: grid;
  grid-template-columns: 0.7fr 1.1fr 1.2fr auto auto;
  gap: 8px;
  align-items: end;
  padding: 8px;
  border-radius: 8px;
  background: #FFFFFF;
  border: 1px solid #E2ECE7;
}
.tt-combo-bearer-btn {
  min-height: 34px;
  padding: 5px 11px;
  border: 1px solid #163A32;
  border-radius: 999px;
  background: #EDF4F1;
  color: #163A32;
  font: inherit;
  font-size: 0.81rem;
  font-weight: 700;
  cursor: pointer;
}
.tt-combo-stale-banner {
  background: #FFF9E6;
  border: 1px solid #E6C767;
  border-left: 4px solid #C88A08;
  border-radius: 10px;
  padding: 11px 14px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  color: #5E4004;
  font-size: 0.86rem;
}
.tt-combo-alert-box {
  background: #FFF4F2;
  border: 1px solid #EAC1B8;
  border-left: 4px solid #A83825;
  border-radius: 10px;
  padding: 11px 14px;
  color: #702014;
  font-size: 0.86rem;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.tt-combo-profit-panel {
  background: #F4F7F5;
  border: 1px dashed #9EB5AA;
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.tt-combo-result-card {
  background: #F4F8F6;
  border: 1.5px solid #BBD0C7;
  border-radius: 12px;
  padding: 15px;
  display: flex;
  flex-direction: column;
  gap: 11px;
}
.tt-combo-hold-pill {
  display: inline-flex;
  align-self: flex-start;
  padding: 4px 10px;
  border-radius: 999px;
  background: #FFF3DC;
  border: 1px solid #E5C27D;
  color: #7A4A06;
  font-size: 0.78rem;
  font-weight: 750;
}
.tt-combo-per-person-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tt-combo-price-heading {
  margin: 2px 0 0;
  font-size: 0.96rem;
  font-weight: 800;
  color: #163A32;
}
.tt-combo-pp-row {
  background: #FFFFFF;
  border: 1px solid #D9E5DF;
  border-radius: 9px;
  padding: 10px 13px;
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
}
.tt-combo-pp-unit {
  font-size: 1.05rem;
  font-weight: 800;
  color: #163A32;
  font-variant-numeric: tabular-nums;
}
.tt-combo-grand-bar {
  background: #163A32;
  color: #FFFFFF;
  border-radius: 10px;
  padding: 13px 16px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.tt-combo-grand-val {
  font-size: 1.32rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.tt-combo-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  position: relative;
}
.tt-combo-more-menu {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  background: #FFFFFF;
  border: 1px solid #D4E1DB;
}
.tt-combo-more-menu[hidden] {
  display: none;
}
@media (max-width: 680px) {
  .tt-combo-grid-2,
  .tt-combo-grid-3,
  .tt-combo-grid-4,
  .tt-combo-child-row {
    grid-template-columns: 1fr;
  }
}
`;

export function ensureComboViewStyles(doc = globalThis.document) {
  if (!doc || !doc.head) return;
  if (doc.getElementById(COMBO_STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = COMBO_STYLE_ID;
  st.textContent = COMBO_VIEW_CSS;
  doc.head.appendChild(st);
}

function todayVnIso(offsetDays = 0) {
  const vnNow = new Date(Date.now() + (7 * 3600000) + (offsetDays * 86400000));
  return vnNow.toISOString().slice(0, 10);
}

function calcComboNights(fromIso, toIso) {
  return Math.min(31, diffCalendarNights(fromIso, toIso));
}

function formatVndInputString(raw) {
  const parsed = parseVndInteger(raw);
  if (parsed === null) return String(raw ?? '').trim();
  return formatVndDot(parsed).replace(/đ$/, '');
}

export function createDeterministicClientRequestId(signature) {
  const str = String(signature || '');
  let h1 = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h1 ^= str.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  const hex = (h1 >>> 0).toString(16).toUpperCase().padStart(8, '0');
  return `TTCMB-${hex}`;
}

function extractRoomCatalogFromDetail(detail) {
  const out = [];
  const isNonRoomProg = PricingMod.isNonRoomProgram || (() => false);
  const isNonRoomRow = PricingMod.isNonRoomRowName || (() => false);
  for (const p of (detail?.programs || [])) {
    if (!p || p.expired === true || isNonRoomProg(p)) continue;
    const progTitle = publicText(p.title);
    for (const tbl of (p.prices || [])) {
      const mergedRows = typeof PricingMod.mergeSplitWeekdayRoomRows === 'function'
        ? PricingMod.mergeSplitWeekdayRoomRows(tbl?.rows || [])
        : (tbl?.rows || []);
      for (const r of mergedRows) {
        const rn = publicText(r?.room);
        if (!rn || isNonRoomRow(rn)) continue;
        const validRates = (r.rates || []).filter((x) => x && Number.isSafeInteger(x.amount) && x.amount >= 250000);
        if (!validRates.length) continue;
        out.push({
          key: `${progTitle}::${rn}`,
          roomName: rn,
          programTitle: progTitle,
          programKind: p.kind || '',
          expired: p.expired === true,
          isVilla: /\b(?:villa|biệt\s*thự|pool\s*villa)\b/i.test(rn),
          rates: r.rates || [],
          row: r,
          prog: p,
          structuredChildBands: r.childFee?.bands ?? r.childRules ?? p.childFee?.bands ?? p.childRules ?? null,
          defaultChildUnit: r.childFee?.unit ?? p.childFee?.unit ?? 'VND/child/night'
        });
      }
    }
  }
  return out;
}

function autoEvaluateRoomCost(roomCatalog, roomEntry, fromDate, toDate, detail, totalRoomsCount = 1) {
  const nights = calcComboNights(fromDate, toDate);
  if (nights <= 0 || !roomCatalog.length) return null;
  const resolveStay = PricingMod.resolveRoomRatesForStay;
  if (typeof resolveStay !== 'function') return null;

  const candidates = roomCatalog.filter((c) => c.roomName === roomEntry.roomName);
  const pool = candidates.length ? candidates : [roomCatalog[0]];
  const effectiveGroupRooms = Math.max(1, Math.floor(Number(totalRoomsCount || 1)));
  const childList = Array.isArray(roomEntry.children) ? roomEntry.children : [];
  const rawChildAges = childList.map((c) => (c?.age !== undefined && c?.age !== null ? String(c.age) : ''));
  let sawBlackout = null;

  for (const cand of pool) {
    const res = resolveStay(cand.rates, fromDate, toDate, {
      program: cand.prog,
      programTitle: cand.programTitle,
      programKind: cand.programKind,
      expired: cand.expired,
      stayPeriod: detail?.stayPeriod,
      isVilla: cand.isVilla,
      rooms: effectiveGroupRooms,
      adults: roomEntry.adults
    });
    if (res && res.status === 'BLACKOUT_DATES') {
      sawBlackout = { cost: null, status: 'BLACKOUT_DATES', blackoutNights: res.blackoutNights || [], matchedOption: cand };
      continue;
    }
    if (res && res.status === 'EXACT' && res.baseTotalPerRoom > 0) {
      if (typeof PricingMod.evaluateOccupancyForStay === 'function') {
        const occ = PricingMod.evaluateOccupancyForStay({
          roomRow: cand.row,
          roomName: cand.roomName,
          program: cand.prog,
          detail,
          rooms: 1,
          adults: roomEntry.adults,
          children: childList.length
        });
        if (occ && occ.status === 'CAPACITY_EXCEEDED') {
          return { cost: null, status: 'CAPACITY_EXCEEDED', message: occ.message, matchedOption: cand };
        }
      }
      let total = res.baseTotalPerRoom;
      if (typeof PricingMod.evaluateStaySurcharges === 'function') {
        try {
          const sur = PricingMod.evaluateStaySurcharges({
            program: cand.prog,
            detail,
            roomRow: cand.row,
            roomName: cand.roomName,
            programTitle: cand.programTitle,
            fromDate,
            toDate,
            rooms: 1,
            adults: roomEntry.adults,
            children: childList.length,
            rawChildAges
          });
          if (
            sur
            && (sur.status === 'UNCONFIRMED_MANDATORY' || sur.hasUnconfirmedMandatory)
          ) {
            return {
              cost: null,
              status: 'UNCONFIRMED_MANDATORY',
              matchedOption: cand
            };
          }
          if (sur && Number.isSafeInteger(sur.mandatoryTotal) && sur.mandatoryTotal > 0) {
            total += sur.mandatoryTotal;
          }
        } catch (_) {}
      }
      return {
        cost: total,
        status: 'READY',
        matchedOption: cand
      };
    }
  }
  if (sawBlackout) return sawBlackout;
  return { cost: null, status: 'MISSING', matchedOption: pool[0] || null };
}

function buildInitialRooms(initial = {}, roomCatalog = []) {
  if (Array.isArray(initial.rooms) && initial.rooms.length > 0 && typeof initial.rooms[0] === 'object') {
    return initial.rooms.map((r, idx) => ({
      id: r.id || `rm-${idx + 1}`,
      roomName: String(r.roomName || roomCatalog[0]?.roomName || `Phòng ${idx + 1}`),
      adults: r.adults !== undefined ? Math.max(0, Math.floor(Number(r.adults))) : 2,
      roomCost: r.roomCost !== undefined && r.roomCost !== null ? formatVndInputString(r.roomCost) : '',
      manualRoomCost: Boolean(r.manualRoomCost || (r.roomCost !== undefined && !roomCatalog.length)),
      singleSupplementEnabled: Boolean(r.singleSupplementEnabled),
      singleSupplement: r.singleSupplement !== undefined && r.singleSupplement !== null ? formatVndInputString(r.singleSupplement) : '',
      children: Array.isArray(r.children)
        ? r.children.map((c) => ({
          age: c.age !== undefined && c.age !== null && c.age !== '' ? Number(c.age) : 6,
          dob: String(c.dob || ''),
          roomSurcharge: c.roomSurcharge !== undefined && c.roomSurcharge !== null ? formatVndInputString(c.roomSurcharge) : '0',
          manualSurcharge: Boolean(c.manualSurcharge || c.roomSurcharge !== undefined),
          chargedAsAdult: Boolean(c.chargedAsAdult)
        }))
        : [],
      infants: typeof r.infants === 'number' ? Math.max(0, Math.floor(r.infants)) : (Array.isArray(r.infants) ? r.infants.length : 0),
      infantDobs: Array.isArray(r.infantDobs)
        ? [...r.infantDobs]
        : (Array.isArray(r.infants) ? r.infants.map((inf) => String(inf?.dob || '')) : [])
    }));
  }

  const roomCount = Math.max(1, Math.floor(Number(initial.roomCount ?? initial.rooms ?? 1) || 1));
  const totalAdults = initial.adults !== undefined ? Math.max(0, Math.floor(Number(initial.adults))) : (2 * roomCount);
  const rawAges = typeof initial.childAges === 'string'
    ? initial.childAges.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean).map(Number).filter((n) => Number.isFinite(n))
    : (Array.isArray(initial.childAges) ? initial.childAges.map(Number).filter((n) => Number.isFinite(n)) : []);
  const totalKids = Math.max(rawAges.length, Math.max(0, Math.floor(Number(initial.children || 0))));
  const defaultRoomName = String(initial.roomName || roomCatalog[0]?.roomName || 'Deluxe');

  const list = [];
  let remAdults = totalAdults;
  for (let i = 0; i < roomCount; i++) {
    const roomsLeft = roomCount - i;
    const shareAdults = i === roomCount - 1 ? remAdults : Math.ceil(remAdults / roomsLeft);
    remAdults = Math.max(0, remAdults - shareAdults);
    list.push({
      id: `rm-${i + 1}`,
      roomName: defaultRoomName,
      adults: shareAdults,
      roomCost: (i === 0 && roomCount === 1 && initial.roomCost) ? formatVndInputString(initial.roomCost) : '',
      manualRoomCost: Boolean(initial.manualRoomCost),
      singleSupplementEnabled: false,
      singleSupplement: '',
      children: [],
      infants: 0,
      infantDobs: []
    });
  }

  for (let k = 0; k < totalKids; k++) {
    const ageVal = rawAges[k] !== undefined ? rawAges[k] : 6;
    const targetRoom = list[k % list.length];
    if (ageVal < 2) {
      targetRoom.infants += 1;
      targetRoom.infantDobs.push('');
    } else {
      targetRoom.children.push({
        age: ageVal,
        dob: '',
        roomSurcharge: '0',
        manualSurcharge: false,
        chargedAsAdult: false
      });
    }
  }

  return list;
}

export function mountComboQuoteView(container, opts = {}) {
  const doc = container?.ownerDocument || globalThis.document;
  if (!container || !doc) throw new Error('COMBO_CONTAINER_REQUIRED');
  ensureComboViewStyles(doc);

  const mk = (tag, text, cls) => {
    const n = doc.createElement(tag);
    if (text !== undefined && text !== null) n.textContent = String(text);
    if (cls) n.className = cls;
    return n;
  };
  const mkBtn = (label, onClick, cls = 'action soft') => {
    const b = mk('button', label, cls);
    b.type = 'button';
    b.onclick = onClick;
    return b;
  };

  const resolveProfitPermission = () => {
    if (typeof opts.canManageProfit === 'function') return Boolean(opts.canManageProfit());
    if (typeof opts.canManageProfit === 'boolean') return opts.canManageProfit;
    if (opts.authState && typeof opts.authState === 'object') {
      return canUnlockCtvVault(opts.authState);
    }
    if (doc.body?.classList?.contains('auth-locked')) return false;
    return true;
  };

  let currentHotel = opts.hotel || null;
  let currentDetail = opts.detail || null;
  let roomCatalog = extractRoomCatalogFromDetail(currentDetail);
  const init = opts.initial || {};

  let savedSender = { name: '', phone: '' };
  try {
    const raw = globalThis.window?.localStorage?.getItem('tt_ctv_sender_info');
    if (raw) savedSender = JSON.parse(raw) || savedSender;
  } catch (_) {}

  const state = {
    hotelId: String(currentHotel?.id || init.hotelId || ''),
    hotelName: String(currentHotel?.fullHotelName || currentHotel?.hotelName || init.hotelName || ''),
    fromDate: String(init.fromDate || todayVnIso(1)),
    toDate: String(init.toDate || todayVnIso(3)),
    rooms: buildInitialRooms(init, roomCatalog),
    transfer: {
      enabled: Boolean(init.transfer?.enabled),
      direction: String(init.transfer?.direction || 'roundtrip'),
      route: String(init.transfer?.route || 'Sân bay - Khách sạn'),
      totalAmount: init.transfer?.totalAmount !== undefined ? formatVndInputString(init.transfer.totalAmount) : '',
      includedInRoom: Boolean(init.transfer?.includedInRoom),
      bearerMode: init.transfer?.bearerMode === 'adults_children' ? 'adults_children' : 'adults',
      staleAcknowledged: false
    },
    flight: {
      enabled: Boolean(init.flight?.enabled),
      tripType: init.flight?.tripType === 'oneway' ? 'oneway' : 'roundtrip',
      airline: String(init.flight?.airline || ''),
      route: String(init.flight?.route || ''),
      outboundDate: String(init.flight?.outboundDate || ''),
      returnDate: String(init.flight?.returnDate || ''),
      outboundDepTime: String(init.flight?.outboundDepTime || ''),
      outboundArrTime: String(init.flight?.outboundArrTime || ''),
      outboundNextDay: Boolean(init.flight?.outboundNextDay),
      returnDepTime: String(init.flight?.returnDepTime || ''),
      returnArrTime: String(init.flight?.returnArrTime || ''),
      returnNextDay: Boolean(init.flight?.returnNextDay),
      scheduleConfirmed: Boolean(init.flight?.scheduleConfirmed),
      adultFare: init.flight?.adultFare !== undefined ? formatVndInputString(init.flight.adultFare) : '',
      childFare: init.flight?.childFare !== undefined ? formatVndInputString(init.flight.childFare) : '',
      infantFare: init.flight?.infantFare !== undefined ? formatVndInputString(init.flight.infantFare) : '',
      adultFree: Boolean(init.flight?.adultFree),
      childFree: Boolean(init.flight?.childFree),
      infantFree: Boolean(init.flight?.infantFree),
      staleAcknowledged: false
    },
    services: Array.isArray(init.services)
      ? init.services.map((s, idx) => ({
        id: s.id || `srv-${Date.now()}-${idx}`,
        preset: String(s.preset || 'other'),
        name: String(s.name || `Dịch vụ #${idx + 1}`),
        enabled: s.enabled !== false,
        quantity: Math.max(1, Math.floor(Number(s.quantity || 1))),
        pricingMode: s.pricingMode === 'package' ? 'package' : 'per_person',
        included: Boolean(s.included || s.includedInRoom),
        bearerMode: s.bearerMode === 'adults_children' ? 'adults_children' : 'adults',
        packageAmount: s.packageAmount !== undefined ? formatVndInputString(s.packageAmount) : '',
        applyAdults: s.applyAdults !== false,
        adultPrice: s.adultPrice !== undefined ? formatVndInputString(s.adultPrice) : '',
        applyChildren: Boolean(s.applyChildren),
        childPrice: s.childPrice !== undefined ? formatVndInputString(s.childPrice) : '',
        applyInfants: Boolean(s.applyInfants),
        infantPrice: s.infantPrice !== undefined ? formatVndInputString(s.infantPrice) : ''
      }))
      : [],
    presetMenuOpen: false,
    moreMenuOpen: false,
    profitOpen: Boolean(init.profitOpen),
    profit: {
      adult: init.profit?.adult !== undefined && init.profit?.adult !== '' ? formatVndInputString(init.profit.adult) : '',
      child: init.profit?.child !== undefined && init.profit?.child !== '' ? formatVndInputString(init.profit.child) : '',
      infant: init.profit?.infant !== undefined && init.profit?.infant !== '' ? formatVndInputString(init.profit.infant) : ''
    },
    senderName: String(init.senderName ?? savedSender.name ?? ''),
    senderPhone: String(init.senderPhone ?? savedSender.phone ?? ''),
    lastConfirmedSignature: null
  };

  const submittedSalesIds = new Set();
  let salesSubmitting = false;
  let pickerInst = null;
  let datePickerInst = null;
  let profitCmiInsts = [];
  let roomVndCtrls = [];
  let addonVndCtrls = [];
  let latestComboResult = null;
  let latestSanitizedPayload = null;
  let missingFieldCodeSet = new Set();

  const destroyCtrlList = (list) => {
    for (const ctrl of list) {
      try { ctrl?.destroy?.(); } catch (_) {}
    }
    list.length = 0;
  };

  const syncAutoRoomRates = () => {
    const nights = calcComboNights(state.fromDate, state.toDate);
    if (nights <= 0 || !roomCatalog.length) return;
    const totalRoomsCount = Math.max(1, state.rooms.length);
    for (const rm of state.rooms) {
      if (!rm.manualRoomCost) {
        const evaluated = autoEvaluateRoomCost(roomCatalog, rm, state.fromDate, state.toDate, currentDetail, totalRoomsCount);
        if (evaluated && evaluated.status === 'READY' && Number.isSafeInteger(evaluated.cost)) {
          rm.roomCost = formatVndInputString(evaluated.cost);
          rm.roomStatus = 'READY';
        } else if (evaluated) {
          rm.roomCost = '';
          rm.roomStatus = evaluated.status || 'MISSING';
        }

        if (evaluated?.matchedOption && typeof PricingMod.evaluateChildSurcharges === 'function' && rm.children.length) {
          rm.children.forEach((ch) => {
            if (ch.manualSurcharge) return;
            const cEval = PricingMod.evaluateChildSurcharges({
              declaredChildren: 1,
              rawChildAges: [String(ch.age ?? '')],
              nights,
              structuredBands: evaluated.matchedOption.structuredChildBands,
              defaultChildUnit: evaluated.matchedOption.defaultChildUnit
            });
            if (cEval.status === 'CONFIRMED' && Number.isSafeInteger(cEval.childSurchargeTotal)) {
              ch.roomSurcharge = formatVndInputString(cEval.childSurchargeTotal);
              ch.surchargeUnconfirmed = false;
            }
          });
        }
      }
    }
  };

  syncAutoRoomRates();

  const buildEngineInput = () => {
    const infantListForRoom = (rm) => {
      const cnt = Math.max(0, Math.floor(Number(rm.infants || 0)));
      const arr = [];
      for (let i = 0; i < cnt; i++) {
        arr.push({
          label: `Em bé ${i + 1}`,
          dob: String(rm.infantDobs?.[i] || ''),
          roomSurcharge: 0
        });
      }
      return arr;
    };

    return {
      hotelId: state.hotelId || state.hotelName || 'custom-hotel',
      fromDate: state.fromDate,
      toDate: state.toDate,
      lastConfirmedSignature: state.lastConfirmedSignature,
      rooms: state.rooms.map((rm) => ({
        id: rm.id,
        roomName: rm.roomName,
        adults: rm.adults,
        roomCost: rm.roomCost,
        roomStatus: rm.roomStatus || 'READY',
        singleSupplementEnabled: Boolean(rm.singleSupplementEnabled),
        singleSupplement: rm.singleSupplement,
        children: rm.children.map((ch) => ({
          age: ch.age,
          dob: ch.dob,
          roomSurcharge: ch.roomSurcharge === '' ? null : ch.roomSurcharge,
          surchargeUnconfirmed: Boolean(ch.surchargeUnconfirmed),
          chargedAsAdult: Boolean(ch.chargedAsAdult)
        })),
        infants: infantListForRoom(rm)
      })),
      transfer: {
        enabled: state.transfer.enabled,
        name: state.transfer.direction === 'roundtrip'
          ? 'Xe đưa đón khứ hồi'
          : (state.transfer.direction === 'pickup' ? 'Xe đón sân bay' : 'Xe tiễn sân bay'),
        direction: state.transfer.direction,
        route: state.transfer.route,
        totalAmount: state.transfer.totalAmount,
        includedInRoom: state.transfer.includedInRoom,
        bearerMode: state.transfer.bearerMode,
        staleAcknowledged: state.transfer.staleAcknowledged
      },
      flight: {
        enabled: state.flight.enabled,
        tripType: state.flight.tripType,
        airline: state.flight.airline,
        route: state.flight.route,
        outboundDate: state.flight.outboundDate || state.fromDate,
        returnDate: state.flight.returnDate || state.toDate,
        outboundDepTime: state.flight.outboundDepTime,
        outboundArrTime: state.flight.outboundArrTime,
        outboundNextDay: state.flight.outboundNextDay,
        returnDepTime: state.flight.returnDepTime,
        returnArrTime: state.flight.returnArrTime,
        returnNextDay: state.flight.returnNextDay,
        scheduleConfirmed: state.flight.scheduleConfirmed,
        adultFare: state.flight.adultFare,
        childFare: state.flight.childFare,
        infantFare: state.flight.infantFare,
        adultFree: state.flight.adultFree,
        childFree: state.flight.childFree,
        infantFree: state.flight.infantFree,
        staleAcknowledged: state.flight.staleAcknowledged
      },
      services: state.services.map((s) => ({ ...s })),
      profit: {
        adult: state.profit.adult,
        child: state.profit.child,
        infant: state.profit.infant
      }
    };
  };

  const lockManualSignatureIfPresent = () => {
    const hasManualFare = (state.flight.enabled && (state.flight.adultFare || state.flight.childFare || state.flight.infantFare))
      || (state.transfer.enabled && !state.transfer.includedInRoom && state.transfer.totalAmount);
    if (hasManualFare) {
      state.lastConfirmedSignature = createComboInputSignature(buildEngineInput());
      state.flight.staleAcknowledged = false;
      state.transfer.staleAcknowledged = false;
    }
  };

  if (state.flight.enabled || state.transfer.enabled) {
    lockManualSignatureIfPresent();
  }

  // Track input nodes by missing field code so we can badge missing inputs with "Chưa nhập" without losing focus
  const missingIndicators = new Map();
  const registerMissingTarget = (code, inputEl, badgeEl) => {
    missingIndicators.set(code, { inputEl, badgeEl });
  };
  const syncMissingFieldBadges = () => {
    for (const [code, { inputEl, badgeEl }] of missingIndicators.entries()) {
      const isMissing = missingFieldCodeSet.has(code);
      if (inputEl) inputEl.classList.toggle('is-missing', isMissing);
      if (badgeEl) badgeEl.hidden = !isMissing;
    }
  };

  const makeFieldLabelWithBadge = (labelText, missingCode) => {
    const row = mk('span', undefined, 'tt-combo-field-label-row');
    row.append(mk('span', labelText));
    const badge = mk('span', 'Chưa nhập', 'tt-combo-missing-badge');
    badge.setAttribute('data-combo-missing-badge', missingCode);
    badge.hidden = !missingFieldCodeSet.has(missingCode);
    row.append(badge);
    return { row, badge };
  };

  // Root unified 1-screen layout
  const root = mk('div', undefined, 'tt-combo-wrap tt-combo-unified-v68');
  root.setAttribute('data-tt-combo-view', '1');

  // A. Stay, Dates & Rooms Card
  const stayCard = mk('section', undefined, 'tt-combo-card');
  const stayHead = mk('div', undefined, 'tt-combo-card-head');
  stayHead.append(mk('h3', 'Tính combo — Lưu trú & Hành khách'));
  const stayHeadBtns = mk('div', undefined, 'tt-combo-actions');
  const addRoomBtn = mkBtn('+ Thêm phòng', () => {
    state.rooms.push({
      id: `rm-${Date.now()}-${state.rooms.length + 1}`,
      roomName: roomCatalog[0]?.roomName || state.rooms[0]?.roomName || 'Deluxe',
      adults: 2,
      roomCost: '',
      manualRoomCost: !roomCatalog.length,
      singleSupplementEnabled: false,
      singleSupplement: '',
      children: [],
      infants: 0,
      infantDobs: []
    });
    state.flight.staleAcknowledged = false;
    state.transfer.staleAcknowledged = false;
    syncAutoRoomRates();
    renderRoomsSection();
    renderAddonsSection();
    recalculate();
  }, 'action soft');
  addRoomBtn.setAttribute('data-combo-add-room', '1');
  stayHeadBtns.append(addRoomBtn);
  if (typeof opts.onSwitchToStay === 'function') {
    stayHeadBtns.append(mkBtn('Quay về Tra kỳ nghỉ', () => opts.onSwitchToStay(), 'action soft'));
  }
  stayHead.append(stayHeadBtns);
  stayCard.append(stayHead);

  const hotelGrid = mk('div', undefined, 'tt-combo-grid-2');
  const hotelsList = Array.isArray(opts.hotels) ? opts.hotels : [];
  if (hotelsList.length > 0) {
    const pickerField = mk('div', undefined, 'tt-combo-field');
    pickerField.append(mk('span', 'Chọn khách sạn trên hệ thống'));
    const pickerHost = mk('div');
    pickerField.append(pickerHost);
    pickerInst = mountHotelSearchPicker(pickerHost, {
      hotels: hotelsList,
      value: state.hotelId,
      emptyLabel: 'Nhập tay khách sạn / khu nghỉ',
      ariaLabel: 'Chọn khách sạn tính combo',
      onChange: async (nextId, hotelObj) => {
        state.hotelId = nextId || '';
        if (hotelObj) {
          currentHotel = hotelObj;
          state.hotelName = hotelObj.fullHotelName || hotelObj.hotelName || '';
          iHotelName.value = state.hotelName;
          if (typeof opts.loadDetail === 'function') {
            try {
              currentDetail = await opts.loadDetail(nextId);
              roomCatalog = extractRoomCatalogFromDetail(currentDetail);
              state.rooms.forEach((rm) => {
                if (roomCatalog[0]) rm.roomName = roomCatalog[0].roomName;
                rm.manualRoomCost = false;
              });
              syncAutoRoomRates();
            } catch (_) {}
          }
        }
        renderRoomsSection();
        recalculate();
      }
    });
    hotelGrid.append(pickerField);
  }

  const lHotelName = mk('label', undefined, 'tt-combo-field');
  lHotelName.append(mk('span', 'Tên khách sạn / khu nghỉ hiển thị báo giá'));
  const iHotelName = mk('input');
  iHotelName.type = 'text';
  iHotelName.value = state.hotelName;
  iHotelName.placeholder = 'VD: Bliss Hội An Beach Resort & Wellness';
  iHotelName.setAttribute('data-combo-hotel-name', '1');
  iHotelName.oninput = () => {
    state.hotelName = iHotelName.value;
    recalculate();
  };
  lHotelName.append(iHotelName);
  hotelGrid.append(lHotelName);

  // Unified 1-box DateRangePicker preserving proxy <input type="date" data-combo-from="1" / data-combo-to="1">
  const dateField = mk('div', undefined, 'tt-combo-field');
  dateField.append(mk('span', 'Ngày nhận – trả phòng'));
  const dateHost = mk('div');
  dateField.append(dateHost);

  const onDatesChanged = (nextFrom, nextTo) => {
    state.fromDate = nextFrom;
    state.toDate = nextTo;
    state.flight.staleAcknowledged = false;
    state.transfer.staleAcknowledged = false;
    syncAutoRoomRates();
    renderRoomsSection();
    recalculate();
  };

  datePickerInst = mountDateRangePicker(dateHost, {
    fromDate: state.fromDate,
    toDate: calcComboNights(state.fromDate, state.toDate) > 0 ? state.toDate : '',
    fromInputAttrs: { 'data-combo-from': '1' },
    toInputAttrs: { 'data-combo-to': '1' },
    doc,
    onChange: ({ fromDate, toDate }) => {
      onDatesChanged(fromDate, toDate);
    }
  });
  if (calcComboNights(state.fromDate, state.toDate) <= 0) {
    datePickerInst.toInput.value = state.toDate;
  }
  // Keep direct .onchange hooks on proxy inputs for v6.6 tests
  datePickerInst.fromInput.onchange = () => {
    const f = datePickerInst.fromInput.value;
    const t = datePickerInst.toInput.value;
    if (calcComboNights(f, t) > 0) {
      datePickerInst.setRange(f, t, { silent: true });
    }
    onDatesChanged(f, t);
  };
  datePickerInst.toInput.onchange = () => {
    const f = datePickerInst.fromInput.value;
    const t = datePickerInst.toInput.value;
    if (calcComboNights(f, t) > 0) {
      datePickerInst.setRange(f, t, { silent: true });
    }
    onDatesChanged(f, t);
  };

  const nightStatusNote = mk('p', '', 'p4note');
  nightStatusNote.setAttribute('data-combo-night-note', '1');
  dateField.append(nightStatusNote);
  hotelGrid.append(dateField);

  const roomsListHost = mk('div', undefined, 'tt-combo-wrap');
  stayCard.append(hotelGrid, roomsListHost);

  // B. Unified Services & Add-ons Card ("+ Thêm dịch vụ" -> 6 presets)
  const addonsCard = mk('section', undefined, 'tt-combo-card');
  const getPassengerCountsNow = () => {
    let adults = 0;
    let children = 0;
    let infants = 0;
    for (const rm of state.rooms) {
      adults += Math.max(0, Math.floor(Number(rm.adults || 0)));
      children += Array.isArray(rm.children) ? rm.children.length : 0;
      infants += Math.max(0, Math.floor(Number(rm.infants || 0)));
    }
    return { adults, children, infants };
  };

  const addServiceRow = (presetDef = null) => {
    const idxNum = state.services.length + 1;
    const defaultName = presetDef?.defaultName
      ? presetDef.defaultName
      : `Dịch vụ #${idxNum}`;
    state.services.push({
      id: `srv-${Date.now()}-${idxNum}`,
      preset: presetDef?.id || 'other',
      name: defaultName,
      enabled: true,
      quantity: 1,
      pricingMode: presetDef?.pricingMode === 'package' ? 'package' : 'per_person',
      included: false,
      bearerMode: 'adults',
      packageAmount: '',
      applyAdults: true,
      adultPrice: '',
      applyChildren: false,
      childPrice: '',
      applyInfants: false,
      infantPrice: ''
    });
    renderAddonsSection();
    recalculate();
  };

  const renderAddonsSection = () => {
    destroyCtrlList(addonVndCtrls);
    addonsCard.replaceChildren();
    // Clear previous addon missing indicators (rooms will stay registered or re-register on room render)
    for (const key of [...missingIndicators.keys()]) {
      if (!key.startsWith('room_')) missingIndicators.delete(key);
    }

    const head = mk('div', undefined, 'tt-combo-card-head');
    head.append(mk('h3', 'Dịch vụ trong combo'));

    const addMenuBtn = mkBtn('+ Thêm dịch vụ', () => {
      state.presetMenuOpen = !state.presetMenuOpen;
      presetBar.hidden = !state.presetMenuOpen;
      addMenuBtn.setAttribute('aria-expanded', String(state.presetMenuOpen));
    }, 'action soft');
    addMenuBtn.setAttribute('data-combo-add-menu-toggle', '1');
    addMenuBtn.setAttribute('aria-expanded', String(state.presetMenuOpen));
    head.append(addMenuBtn);
    addonsCard.append(head);

    // 6-preset menu bar (kept in DOM with data-combo-add-service="1" on "Dịch vụ khác" for v6.6 test compatibility!)
    const presetBar = mk('div', undefined, 'tt-combo-preset-bar');
    presetBar.setAttribute('data-combo-preset-menu', '1');
    presetBar.hidden = !state.presetMenuOpen;
    for (const preset of COMBO_SERVICE_PRESETS) {
      const isActive = (preset.kind === 'flight' && state.flight.enabled)
        || (preset.kind === 'transfer' && state.transfer.enabled);
      const pBtn = mkBtn(preset.label, () => {
        if (preset.kind === 'flight') {
          state.flight.enabled = true;
          state.presetMenuOpen = false;
          renderAddonsSection();
          recalculate();
        } else if (preset.kind === 'transfer') {
          state.transfer.enabled = true;
          state.presetMenuOpen = false;
          renderAddonsSection();
          recalculate();
        } else {
          state.presetMenuOpen = false;
          addServiceRow(preset);
        }
      }, isActive ? 'tt-combo-preset-btn is-active' : 'tt-combo-preset-btn');
      pBtn.setAttribute('data-combo-preset', preset.id);
      if (preset.isCompatAddService) {
        pBtn.setAttribute('data-combo-add-service', '1');
      }
      presetBar.append(pBtn);
    }
    addonsCard.append(presetBar);

    // Compact quick-toggle checkboxes for Flight & Transfer (preserves data-combo-flight-toggle & data-combo-transfer-toggle hooks)
    const quickBar = mk('div', undefined, 'tt-combo-quick-toggles');
    const flLbl = mk('label', undefined, 'tt-combo-check');
    const flCb = mk('input');
    flCb.type = 'checkbox';
    flCb.checked = state.flight.enabled;
    flCb.setAttribute('data-combo-flight-toggle', '1');
    flCb.onchange = () => {
      state.flight.enabled = flCb.checked;
      renderAddonsSection();
      recalculate();
    };
    flLbl.append(flCb, mk('span', 'Vé máy bay'));

    const trLbl = mk('label', undefined, 'tt-combo-check');
    const trCb = mk('input');
    trCb.type = 'checkbox';
    trCb.checked = state.transfer.enabled;
    trCb.setAttribute('data-combo-transfer-toggle', '1');
    trCb.onchange = () => {
      state.transfer.enabled = trCb.checked;
      renderAddonsSection();
      recalculate();
    };
    trLbl.append(trCb, mk('span', 'Xe đưa đón'));

    quickBar.append(flLbl, trLbl);
    addonsCard.append(quickBar);

    // 1. Flight block (ONLY rendered when Vé máy bay is enabled; itinerary/times optional!)
    if (state.flight.enabled) {
      const flightBox = mk('div', undefined, 'tt-combo-addon-box');
      flightBox.setAttribute('data-combo-flight-section', '1');
      const fHead = mk('div', undefined, 'tt-combo-card-head');
      fHead.append(mk('h4', 'Vé máy bay (Hành trình & giờ bay tùy chọn, đơn giá bắt buộc)'));
      fHead.append(mkBtn('Ẩn vé máy bay', () => {
        state.flight.enabled = false;
        renderAddonsSection();
        recalculate();
      }, 'action soft'));
      flightBox.append(fHead);

      // Optional itinerary & local times row
      const itinGrid = mk('div', undefined, 'tt-combo-grid-3');
      const lTripType = mk('label', undefined, 'tt-combo-field');
      lTripType.append(mk('span', 'Loại chặng'));
      const sTripType = mk('select');
      sTripType.setAttribute('data-combo-flight-triptype', '1');
      for (const [val, txt] of [['roundtrip', 'Khứ hồi'], ['oneway', 'Một chiều']]) {
        const o = mk('option', txt);
        o.value = val;
        sTripType.append(o);
      }
      sTripType.value = state.flight.tripType;
      sTripType.onchange = () => {
        state.flight.tripType = sTripType.value === 'oneway' ? 'oneway' : 'roundtrip';
        state.flight.staleAcknowledged = false;
        renderAddonsSection();
        recalculate();
      };
      lTripType.append(sTripType);

      const lRoute = mk('label', undefined, 'tt-combo-field');
      lRoute.append(mk('span', 'Chặng bay (tùy chọn)'));
      const iRoute = mk('input');
      iRoute.type = 'text';
      iRoute.placeholder = 'VD: HAN - DAD - HAN';
      iRoute.value = state.flight.route;
      iRoute.setAttribute('data-combo-flight-route', '1');
      iRoute.oninput = () => {
        state.flight.route = iRoute.value;
        state.flight.staleAcknowledged = false;
        recalculate();
      };
      lRoute.append(iRoute);

      const lAirline = mk('label', undefined, 'tt-combo-field');
      lAirline.append(mk('span', 'Hãng bay (tùy chọn)'));
      const iAirline = mk('input');
      iAirline.type = 'text';
      iAirline.placeholder = 'VD: Vietnam Airlines / Vietjet';
      iAirline.value = state.flight.airline;
      iAirline.setAttribute('data-combo-flight-airline', '1');
      iAirline.oninput = () => {
        state.flight.airline = iAirline.value;
        recalculate();
      };
      lAirline.append(iAirline);
      itinGrid.append(lTripType, lRoute, lAirline);
      flightBox.append(itinGrid);

      // Outbound schedule (optional, local time + +1 ngày)
      const outGrid = mk('div', undefined, 'tt-combo-grid-4');
      const lOutDate = mk('label', undefined, 'tt-combo-field');
      lOutDate.append(mk('span', 'Ngày bay đi'));
      const iOutDate = mk('input');
      iOutDate.type = 'date';
      iOutDate.value = state.flight.outboundDate || state.fromDate;
      iOutDate.setAttribute('data-combo-flight-out', '1');
      iOutDate.onchange = () => {
        state.flight.outboundDate = iOutDate.value;
        state.flight.staleAcknowledged = false;
        recalculate();
      };
      lOutDate.append(iOutDate);

      const lOutDep = mk('label', undefined, 'tt-combo-field');
      lOutDep.append(mk('span', 'Giờ đi (địa phương)'));
      const iOutDep = mk('input');
      iOutDep.type = 'time';
      iOutDep.value = state.flight.outboundDepTime;
      iOutDep.setAttribute('data-combo-flight-out-dep', '1');
      iOutDep.oninput = () => { state.flight.outboundDepTime = iOutDep.value; recalculate(); };
      lOutDep.append(iOutDep);

      const lOutArr = mk('label', undefined, 'tt-combo-field');
      lOutArr.append(mk('span', 'Giờ đến (địa phương)'));
      const iOutArr = mk('input');
      iOutArr.type = 'time';
      iOutArr.value = state.flight.outboundArrTime;
      iOutArr.setAttribute('data-combo-flight-out-arr', '1');
      iOutArr.oninput = () => { state.flight.outboundArrTime = iOutArr.value; recalculate(); };
      lOutArr.append(iOutArr);

      const lOutNext = mk('label', undefined, 'tt-combo-check');
      const cbOutNext = mk('input');
      cbOutNext.type = 'checkbox';
      cbOutNext.checked = state.flight.outboundNextDay;
      cbOutNext.setAttribute('data-combo-flight-out-nextday', '1');
      cbOutNext.onchange = () => { state.flight.outboundNextDay = cbOutNext.checked; recalculate(); };
      lOutNext.append(cbOutNext, mk('span', '+1 ngày'));
      outGrid.append(lOutDate, lOutDep, lOutArr, lOutNext);
      flightBox.append(outGrid);

      if (state.flight.tripType !== 'oneway') {
        const retGrid = mk('div', undefined, 'tt-combo-grid-4');
        const lRetDate = mk('label', undefined, 'tt-combo-field');
        lRetDate.append(mk('span', 'Ngày bay về'));
        const iRetDate = mk('input');
        iRetDate.type = 'date';
        iRetDate.value = state.flight.returnDate || state.toDate;
        iRetDate.setAttribute('data-combo-flight-ret', '1');
        iRetDate.onchange = () => {
          state.flight.returnDate = iRetDate.value;
          state.flight.staleAcknowledged = false;
          recalculate();
        };
        lRetDate.append(iRetDate);

        const lRetDep = mk('label', undefined, 'tt-combo-field');
        lRetDep.append(mk('span', 'Giờ về đi (địa phương)'));
        const iRetDep = mk('input');
        iRetDep.type = 'time';
        iRetDep.value = state.flight.returnDepTime;
        iRetDep.setAttribute('data-combo-flight-ret-dep', '1');
        iRetDep.oninput = () => { state.flight.returnDepTime = iRetDep.value; recalculate(); };
        lRetDep.append(iRetDep);

        const lRetArr = mk('label', undefined, 'tt-combo-field');
        lRetArr.append(mk('span', 'Giờ về đến (địa phương)'));
        const iRetArr = mk('input');
        iRetArr.type = 'time';
        iRetArr.value = state.flight.returnArrTime;
        iRetArr.setAttribute('data-combo-flight-ret-arr', '1');
        iRetArr.oninput = () => { state.flight.returnArrTime = iRetArr.value; recalculate(); };
        lRetArr.append(iRetArr);

        const lRetNext = mk('label', undefined, 'tt-combo-check');
        const cbRetNext = mk('input');
        cbRetNext.type = 'checkbox';
        cbRetNext.checked = state.flight.returnNextDay;
        cbRetNext.setAttribute('data-combo-flight-ret-nextday', '1');
        cbRetNext.onchange = () => { state.flight.returnNextDay = cbRetNext.checked; recalculate(); };
        lRetNext.append(cbRetNext, mk('span', '+1 ngày'));
        retGrid.append(lRetDate, lRetDep, lRetArr, lRetNext);
        flightBox.append(retGrid);
      }

      // Dynamic fare inputs per active passenger bracket
      const counts = getPassengerCountsNow();
      const bandGrid = mk('div', undefined, 'tt-combo-grid-3');
      const addBandControl = (count, bandKey, freeKey, title, attrName, missingCode) => {
        if (count <= 0) return;
        const box = mk('div', undefined, 'tt-combo-field');
        const { row: lblRow, badge } = makeFieldLabelWithBadge(`${title} (${count} khách)`, missingCode);
        box.append(lblRow);
        const inp = mk('input');
        inp.type = 'text';
        inp.inputMode = 'numeric';
        inp.placeholder = 'Nhập đơn giá / người';
        inp.value = state.flight[bandKey];
        inp.disabled = state.flight[freeKey];
        inp.setAttribute(attrName, '1');
        const vndErr = mk('span', '', 'p4note');
        vndErr.style.color = '#B91C1C';
        vndErr.hidden = true;
        const vndCtrl = bindVndMoneyInput(inp, {
          allowEmpty: true,
          errorEl: vndErr,
          attachInputListener: false
        });
        addonVndCtrls.push(vndCtrl);
        inp.oninput = (ev) => {
          vndCtrl.handleInput(ev);
          state.flight[bandKey] = vndCtrl.hasError ? '' : inp.value;
          lockManualSignatureIfPresent();
          recalculate();
        };
        inp.onblur = () => {
          vndCtrl.handleBlur();
          if (!vndCtrl.hasError && parseVndInteger(inp.value) !== null) {
            state.flight[bandKey] = formatVndInputString(inp.value);
            inp.value = state.flight[bandKey];
          }
        };
        registerMissingTarget(missingCode, inp, badge);

        const freeLbl = mk('label', undefined, 'tt-combo-check');
        const freeCb = mk('input');
        freeCb.type = 'checkbox';
        freeCb.checked = state.flight[freeKey];
        freeCb.setAttribute(`${attrName}-free`, '1');
        freeCb.onchange = () => {
          state.flight[freeKey] = freeCb.checked;
          renderAddonsSection();
          recalculate();
        };
        freeLbl.append(freeCb, mk('span', 'Miễn phí / Đã gồm'));
        box.append(inp, vndErr, freeLbl);
        bandGrid.append(box);
      };

      addBandControl(counts.adults, 'adultFare', 'adultFree', 'Người lớn >= 12 tuổi', 'data-combo-flight-adult', 'flight_adult');
      addBandControl(counts.children, 'childFare', 'childFree', 'Trẻ em 2 - < 12 tuổi', 'data-combo-flight-child', 'flight_child');
      addBandControl(counts.infants, 'infantFare', 'infantFree', 'Em bé < 2 tuổi', 'data-combo-flight-infant', 'flight_infant');

      flightBox.append(bandGrid);
      addonsCard.append(flightBox);
    }

    // 2. Transfer block (ONLY rendered when Xe is enabled)
    if (state.transfer.enabled) {
      const trBox = mk('div', undefined, 'tt-combo-addon-box');
      trBox.setAttribute('data-combo-transfer-section', '1');
      const trHead = mk('div', undefined, 'tt-combo-card-head');
      trHead.append(mk('h4', 'Xe đưa đón'));
      const trRight = mk('div', undefined, 'tt-combo-actions');
      const bearerText = state.transfer.bearerMode === 'adults_children'
        ? 'Chia: Người lớn + Trẻ em (bấm đổi)'
        : 'Chia: Người lớn (bấm đổi)';
      const bearerBtn = mkBtn(bearerText, () => {
        state.transfer.bearerMode = state.transfer.bearerMode === 'adults' ? 'adults_children' : 'adults';
        renderAddonsSection();
        recalculate();
      }, 'tt-combo-bearer-btn');
      bearerBtn.setAttribute('data-combo-transfer-bearer', '1');
      trRight.append(bearerBtn, mkBtn('Ẩn xe', () => {
        state.transfer.enabled = false;
        renderAddonsSection();
        recalculate();
      }, 'action soft'));
      trHead.append(trRight);
      trBox.append(trHead);

      const grid = mk('div', undefined, 'tt-combo-grid-3');
      const lDir = mk('label', undefined, 'tt-combo-field');
      lDir.append(mk('span', 'Chiều đưa đón'));
      const sDir = mk('select');
      sDir.setAttribute('data-combo-transfer-dir', '1');
      for (const [val, txt] of [['roundtrip', 'Khứ hồi 2 chiều'], ['pickup', 'Một chiều đón'], ['dropoff', 'Một chiều tiễn']]) {
        const opt = mk('option', txt);
        opt.value = val;
        sDir.append(opt);
      }
      sDir.value = state.transfer.direction;
      sDir.onchange = () => { state.transfer.direction = sDir.value; recalculate(); };
      lDir.append(sDir);

      const lRoute = mk('label', undefined, 'tt-combo-field');
      lRoute.append(mk('span', 'Lộ trình xe'));
      const iRoute = mk('input');
      iRoute.type = 'text';
      iRoute.value = state.transfer.route;
      iRoute.setAttribute('data-combo-transfer-route', '1');
      iRoute.oninput = () => { state.transfer.route = iRoute.value; recalculate(); };
      lRoute.append(iRoute);

      const lAmt = mk('label', undefined, 'tt-combo-field');
      const { row: amtLbl, badge: amtBadge } = makeFieldLabelWithBadge('Tổng tiền xe (VND)', 'transfer_amount');
      lAmt.append(amtLbl);
      const iAmt = mk('input');
      iAmt.type = 'text';
      iAmt.inputMode = 'numeric';
      iAmt.placeholder = 'VD: 1.200.000';
      iAmt.value = state.transfer.totalAmount;
      iAmt.disabled = state.transfer.includedInRoom;
      iAmt.setAttribute('data-combo-transfer-amount', '1');
      const amtVndErr = mk('span', '', 'p4note');
      amtVndErr.style.color = '#B91C1C';
      amtVndErr.hidden = true;
      const amtVndCtrl = bindVndMoneyInput(iAmt, {
        allowEmpty: true,
        errorEl: amtVndErr,
        attachInputListener: false
      });
      addonVndCtrls.push(amtVndCtrl);
      iAmt.oninput = (ev) => {
        amtVndCtrl.handleInput(ev);
        state.transfer.totalAmount = amtVndCtrl.hasError ? '' : iAmt.value;
        lockManualSignatureIfPresent();
        recalculate();
      };
      iAmt.onblur = () => {
        amtVndCtrl.handleBlur();
        if (!amtVndCtrl.hasError && parseVndInteger(iAmt.value) !== null) {
          state.transfer.totalAmount = formatVndInputString(iAmt.value);
          iAmt.value = state.transfer.totalAmount;
        }
      };
      registerMissingTarget('transfer_amount', iAmt, amtBadge);
      lAmt.append(iAmt, amtVndErr);
      grid.append(lDir, lRoute, lAmt);

      const incLbl = mk('label', undefined, 'tt-combo-check');
      const incCb = mk('input');
      incCb.type = 'checkbox';
      incCb.checked = state.transfer.includedInRoom;
      incCb.setAttribute('data-combo-transfer-included', '1');
      incCb.onchange = () => {
        state.transfer.includedInRoom = incCb.checked;
        renderAddonsSection();
        recalculate();
      };
      incLbl.append(incCb, mk('span', 'Đã bao gồm trong gói phòng (0đ)'));

      trBox.append(grid, incLbl);
      addonsCard.append(trBox);
    }

    // 3. Extra Services rows (Giường phụ, Bữa ăn, Vé tham quan, Dịch vụ khác...)
    state.services.forEach((srv, sIdx) => {
      const box = mk('div', undefined, srv.enabled ? 'tt-combo-srv-box' : 'tt-combo-srv-box is-disabled');
      box.setAttribute('data-combo-service-idx', String(sIdx));

      const topRow = mk('div', undefined, 'tt-combo-card-head');
      const enLbl = mk('label', undefined, 'tt-combo-check');
      const enCb = mk('input');
      enCb.type = 'checkbox';
      enCb.checked = srv.enabled;
      enCb.setAttribute('data-combo-srv-enabled', '1');
      enCb.onchange = () => {
        srv.enabled = enCb.checked;
        renderAddonsSection();
        recalculate();
      };
      enLbl.append(enCb, mk('strong', srv.enabled ? 'Đang tính vào combo' : 'Tạm tắt (giữ số nháp)'));

      const delBtn = mkBtn('Xóa dòng', () => {
        state.services.splice(sIdx, 1);
        renderAddonsSection();
        recalculate();
      }, 'action soft');
      delBtn.setAttribute('data-combo-srv-remove', '1');
      topRow.append(enLbl, delBtn);
      box.append(topRow);

      const metaGrid = mk('div', undefined, 'tt-combo-grid-3');
      const lName = mk('label', undefined, 'tt-combo-field');
      lName.append(mk('span', 'Tên dịch vụ'));
      const iName = mk('input');
      iName.type = 'text';
      iName.value = srv.name;
      iName.setAttribute('data-combo-srv-name', '1');
      iName.oninput = () => { srv.name = iName.value; recalculate(); };
      lName.append(iName);

      const lQty = mk('label', undefined, 'tt-combo-field');
      lQty.append(mk('span', 'Số lượt / ngày'));
      const iQty = mk('input');
      iQty.type = 'number';
      iQty.min = '1';
      iQty.max = '30';
      iQty.value = String(srv.quantity);
      iQty.setAttribute('data-combo-srv-qty', '1');
      iQty.oninput = () => { srv.quantity = Math.max(1, Math.floor(Number(iQty.value) || 1)); recalculate(); };
      lQty.append(iQty);

      const lMode = mk('label', undefined, 'tt-combo-field');
      lMode.append(mk('span', 'Cách tính giá'));
      const sMode = mk('select');
      sMode.setAttribute('data-combo-srv-mode', '1');
      for (const [v, t] of [['per_person', 'Theo người (tách NL/TE/EB)'], ['package', 'Theo gói cả đoàn']]) {
        const o = mk('option', t);
        o.value = v;
        sMode.append(o);
      }
      sMode.value = srv.pricingMode;
      sMode.onchange = () => {
        srv.pricingMode = sMode.value;
        renderAddonsSection();
        recalculate();
      };
      lMode.append(sMode);
      metaGrid.append(lName, lQty, lMode);
      box.append(metaGrid);

      const incLbl = mk('label', undefined, 'tt-combo-check');
      const incCb = mk('input');
      incCb.type = 'checkbox';
      incCb.checked = srv.included;
      incCb.setAttribute('data-combo-srv-included', '1');
      incCb.onchange = () => {
        srv.included = incCb.checked;
        renderAddonsSection();
        recalculate();
      };
      incLbl.append(incCb, mk('span', 'Đã bao gồm (0đ)'));
      box.append(incLbl);

      if (!srv.included) {
        if (srv.pricingMode === 'package') {
          const pkgRow = mk('div', undefined, 'tt-combo-grid-2');
          const lPkg = mk('label', undefined, 'tt-combo-field');
          const pkgCode = `service_${sIdx}_amount`;
          const { row: pkgLbl, badge: pkgBadge } = makeFieldLabelWithBadge('Đơn giá gói / lượt (VND)', pkgCode);
          lPkg.append(pkgLbl);
          const iPkg = mk('input');
          iPkg.type = 'text';
          iPkg.inputMode = 'numeric';
          iPkg.placeholder = 'VD: 1.500.000';
          iPkg.value = srv.packageAmount;
          iPkg.setAttribute('data-combo-srv-package', '1');
          const pkgVndErr = mk('span', '', 'p4note');
          pkgVndErr.style.color = '#B91C1C';
          pkgVndErr.hidden = true;
          const pkgVndCtrl = bindVndMoneyInput(iPkg, {
            allowEmpty: true,
            errorEl: pkgVndErr,
            attachInputListener: false
          });
          addonVndCtrls.push(pkgVndCtrl);
          iPkg.oninput = (ev) => {
            pkgVndCtrl.handleInput(ev);
            srv.packageAmount = pkgVndCtrl.hasError ? '' : iPkg.value;
            recalculate();
          };
          iPkg.onblur = () => {
            pkgVndCtrl.handleBlur();
            if (!pkgVndCtrl.hasError && parseVndInteger(iPkg.value) !== null) {
              srv.packageAmount = formatVndInputString(iPkg.value);
              iPkg.value = srv.packageAmount;
            }
          };
          registerMissingTarget(pkgCode, iPkg, pkgBadge);
          lPkg.append(iPkg, pkgVndErr);

          const bWrap = mk('div', undefined, 'tt-combo-field');
          bWrap.append(mk('span', 'Nhóm khách chịu phí gói'));
          const bTxt = srv.bearerMode === 'adults_children'
            ? 'Chia cho Người lớn + Trẻ em (bấm đổi)'
            : 'Chia cho Người lớn (bấm đổi)';
          const bBtn = mkBtn(bTxt, () => {
            srv.bearerMode = srv.bearerMode === 'adults' ? 'adults_children' : 'adults';
            renderAddonsSection();
            recalculate();
          }, 'tt-combo-bearer-btn');
          bBtn.setAttribute('data-combo-srv-bearer', '1');
          bWrap.append(bBtn);
          pkgRow.append(lPkg, bWrap);
          box.append(pkgRow);
        } else {
          const ppGrid = mk('div', undefined, 'tt-combo-grid-3');
          const makeGroupCell = (applyKey, priceKey, labelTxt, attrKey, missingCode) => {
            const cell = mk('div', undefined, 'tt-combo-field');
            const headRow = mk('div', undefined, 'tt-combo-field-label-row');
            const chk = mk('label', undefined, 'tt-combo-check');
            const cbGrp = mk('input');
            cbGrp.type = 'checkbox';
            cbGrp.checked = Boolean(srv[applyKey]);
            cbGrp.setAttribute(`${attrKey}-apply`, '1');
            chk.append(cbGrp, mk('span', labelTxt));
            const missBadge = mk('span', 'Chưa nhập', 'tt-combo-missing-badge');
            missBadge.setAttribute('data-combo-missing-badge', missingCode);
            missBadge.hidden = !missingFieldCodeSet.has(missingCode);
            headRow.append(chk, missBadge);

            const inp = mk('input');
            inp.type = 'text';
            inp.inputMode = 'numeric';
            inp.placeholder = cbGrp.checked ? 'Nhập đơn giá (VND)' : 'Không tính / Miễn phí';
            inp.value = srv[priceKey];
            inp.disabled = !cbGrp.checked;
            inp.setAttribute(attrKey, '1');
            const grpVndErr = mk('span', '', 'p4note');
            grpVndErr.style.color = '#B91C1C';
            grpVndErr.hidden = true;
            const grpVndCtrl = bindVndMoneyInput(inp, {
              allowEmpty: true,
              errorEl: grpVndErr,
              attachInputListener: false
            });
            addonVndCtrls.push(grpVndCtrl);
            cbGrp.onchange = () => {
              srv[applyKey] = cbGrp.checked;
              inp.disabled = !cbGrp.checked;
              inp.placeholder = cbGrp.checked ? 'Nhập đơn giá (VND)' : 'Không tính / Miễn phí';
              recalculate();
            };
            inp.oninput = (ev) => {
              grpVndCtrl.handleInput(ev);
              srv[priceKey] = grpVndCtrl.hasError ? '' : inp.value;
              recalculate();
            };
            inp.onblur = () => {
              grpVndCtrl.handleBlur();
              if (!grpVndCtrl.hasError && parseVndInteger(inp.value) !== null) {
                srv[priceKey] = formatVndInputString(inp.value);
                inp.value = srv[priceKey];
              }
            };
            registerMissingTarget(missingCode, inp, missBadge);
            cell.append(headRow, inp, grpVndErr);
            return cell;
          };
          ppGrid.append(
            makeGroupCell('applyAdults', 'adultPrice', 'Người lớn', 'data-combo-srv-adult', `service_${sIdx}_adult`),
            makeGroupCell('applyChildren', 'childPrice', 'Trẻ em', 'data-combo-srv-child', `service_${sIdx}_child`),
            makeGroupCell('applyInfants', 'infantPrice', 'Em bé', 'data-combo-srv-infant', `service_${sIdx}_infant`)
          );
          box.append(ppGrid);
        }
      }

      addonsCard.append(box);
    });
  };

  // Render Rooms Section inside Stay card
  function renderRoomsSection() {
    destroyCtrlList(roomVndCtrls);
    roomsListHost.replaceChildren();
    for (const key of [...missingIndicators.keys()]) {
      if (key.startsWith('room_')) missingIndicators.delete(key);
    }

    state.rooms.forEach((rm, rIdx) => {
      const roomNum = rIdx + 1;
      const box = mk('div', undefined, 'tt-combo-room-box');
      box.setAttribute('data-combo-room-idx', String(rIdx));

      const rHead = mk('div', undefined, 'tt-combo-card-head');
      rHead.append(mk('h4', `Phòng ${roomNum}`));
      if (state.rooms.length > 1) {
        const rmBtn = mkBtn('Xóa phòng', () => {
          state.rooms.splice(rIdx, 1);
          state.flight.staleAcknowledged = false;
          state.transfer.staleAcknowledged = false;
          renderRoomsSection();
          renderAddonsSection();
          recalculate();
        }, 'action soft');
        rmBtn.setAttribute('data-combo-remove-room', '1');
        rHead.append(rmBtn);
      }
      box.append(rHead);

      const rGrid = mk('div', undefined, 'tt-combo-grid-2');
      const lRoomName = mk('label', undefined, 'tt-combo-field');
      lRoomName.append(mk('span', 'Hạng phòng'));
      if (roomCatalog.length > 0) {
        const sel = mk('select');
        sel.setAttribute('data-combo-room-select', '1');
        const uniqueRoomNames = [...new Set(roomCatalog.map((c) => c.roomName))];
        for (const rn of uniqueRoomNames) {
          const opt = mk('option', rn);
          opt.value = rn;
          sel.append(opt);
        }
        if (!uniqueRoomNames.includes(rm.roomName)) {
          const customOpt = mk('option', rm.roomName);
          customOpt.value = rm.roomName;
          sel.append(customOpt);
        }
        sel.value = rm.roomName;
        sel.onchange = () => {
          rm.roomName = sel.value;
          rm.manualRoomCost = false;
          syncAutoRoomRates();
          renderRoomsSection();
          recalculate();
        };
        lRoomName.append(sel);
      } else {
        const iRn = mk('input');
        iRn.type = 'text';
        iRn.value = rm.roomName;
        iRn.setAttribute('data-combo-room-name', '1');
        iRn.oninput = () => { rm.roomName = iRn.value; recalculate(); };
        lRoomName.append(iRn);
      }

      const lCost = mk('label', undefined, 'tt-combo-field');
      const costCode = `room_${roomNum}_cost`;
      const { row: costLbl, badge: costBadge } = makeFieldLabelWithBadge('Giá phòng CTV cả kỳ (VND — ẩn với khách)', costCode);
      lCost.append(costLbl);
      const iCost = mk('input');
      iCost.type = 'text';
      iCost.inputMode = 'numeric';
      iCost.placeholder = 'VD: 4.400.000';
      iCost.value = rm.roomCost;
      iCost.setAttribute('data-combo-room-cost', '1');
      const costVndErr = mk('span', '', 'p4note');
      costVndErr.style.color = '#B91C1C';
      costVndErr.hidden = true;
      const costVndCtrl = bindVndMoneyInput(iCost, {
        allowEmpty: true,
        errorEl: costVndErr,
        attachInputListener: false
      });
      roomVndCtrls.push(costVndCtrl);
      iCost.oninput = (ev) => {
        costVndCtrl.handleInput(ev);
        rm.roomCost = costVndCtrl.hasError ? '' : iCost.value;
        rm.manualRoomCost = true;
        rm.roomStatus = 'READY';
        recalculate();
      };
      iCost.onblur = () => {
        costVndCtrl.handleBlur();
        if (!costVndCtrl.hasError && parseVndInteger(iCost.value) !== null) {
          rm.roomCost = formatVndInputString(iCost.value);
          iCost.value = rm.roomCost;
        }
      };
      registerMissingTarget(costCode, iCost, costBadge);
      lCost.append(iCost, costVndErr);
      rGrid.append(lRoomName, lCost);
      box.append(rGrid);

      const paxGrid = mk('div', undefined, 'tt-combo-grid-2');
      const lAdults = mk('label', undefined, 'tt-combo-field');
      lAdults.append(mk('span', 'Người lớn (>= 12 tuổi)'));
      const iAdults = mk('input');
      iAdults.type = 'number';
      iAdults.min = '0';
      iAdults.max = '20';
      iAdults.value = String(rm.adults);
      iAdults.setAttribute('data-combo-room-adults', '1');
      iAdults.oninput = () => {
        const prevCounts = getPassengerCountsNow();
        rm.adults = Math.max(0, Math.floor(Number(iAdults.value || 0)));
        state.flight.staleAcknowledged = false;
        state.transfer.staleAcknowledged = false;
        const nextCounts = getPassengerCountsNow();
        if ((prevCounts.adults > 0) !== (nextCounts.adults > 0) || state.flight.enabled) {
          renderAddonsSection();
        }
        recalculate();
      };
      lAdults.append(iAdults);

      const lInfants = mk('label', undefined, 'tt-combo-field');
      lInfants.append(mk('span', 'Em bé (< 2 tuổi)'));
      const iInfants = mk('input');
      iInfants.type = 'number';
      iInfants.min = '0';
      iInfants.max = '10';
      iInfants.value = String(rm.infants);
      iInfants.setAttribute('data-combo-room-infants', '1');
      iInfants.oninput = () => {
        rm.infants = Math.max(0, Math.floor(Number(iInfants.value || 0)));
        while (rm.infantDobs.length < rm.infants) rm.infantDobs.push('');
        rm.infantDobs.length = rm.infants;
        state.flight.staleAcknowledged = false;
        renderRoomsSection();
        renderAddonsSection();
        recalculate();
      };
      lInfants.append(iInfants);
      paxGrid.append(lAdults, lInfants);
      box.append(paxGrid);

      // Optional manual Single-Room Supplement (NEVER auto-added for 1 adult / odd pax!)
      const supWrap = mk('div', undefined, 'tt-combo-field');
      const supToggleLbl = mk('label', undefined, 'tt-combo-check');
      const supCb = mk('input');
      supCb.type = 'checkbox';
      supCb.checked = Boolean(rm.singleSupplementEnabled);
      supCb.setAttribute('data-combo-room-single-toggle', '1');
      supCb.onchange = () => {
        rm.singleSupplementEnabled = supCb.checked;
        renderRoomsSection();
        recalculate();
      };
      supToggleLbl.append(supCb, mk('span', 'Phụ thu phòng đơn (chỉ nhập khi phát sinh thực tế)'));
      supWrap.append(supToggleLbl);
      if (rm.singleSupplementEnabled) {
        const supCode = `room_${roomNum}_single_supplement`;
        const { row: supRow, badge: supBadge } = makeFieldLabelWithBadge('Số tiền phụ thu phòng đơn (VND)', supCode);
        supWrap.append(supRow);
        const iSup = mk('input');
        iSup.type = 'text';
        iSup.inputMode = 'numeric';
        iSup.placeholder = 'VD: 800.000';
        iSup.value = rm.singleSupplement;
        iSup.setAttribute('data-combo-room-single-sup', '1');
        const supVndErr = mk('span', '', 'p4note');
        supVndErr.style.color = '#B91C1C';
        supVndErr.hidden = true;
        const supVndCtrl = bindVndMoneyInput(iSup, {
          allowEmpty: true,
          errorEl: supVndErr,
          attachInputListener: false
        });
        roomVndCtrls.push(supVndCtrl);
        iSup.oninput = (ev) => {
          supVndCtrl.handleInput(ev);
          rm.singleSupplement = supVndCtrl.hasError ? '' : iSup.value;
          recalculate();
        };
        iSup.onblur = () => {
          supVndCtrl.handleBlur();
          if (!supVndCtrl.hasError && parseVndInteger(iSup.value) !== null) {
            rm.singleSupplement = formatVndInputString(iSup.value);
            iSup.value = rm.singleSupplement;
          }
        };
        registerMissingTarget(supCode, iSup, supBadge);
        supWrap.append(iSup, supVndErr);
      }
      box.append(supWrap);

      if (rm.infants > 0) {
        const infDobGrid = mk('div', undefined, 'tt-combo-grid-2');
        for (let infIdx = 0; infIdx < rm.infants; infIdx++) {
          const lDob = mk('label', undefined, 'tt-combo-field');
          lDob.append(mk('span', `Ngày sinh Em bé ${infIdx + 1} (kiểm tra tuổi bay)`));
          const iDob = mk('input');
          iDob.type = 'date';
          iDob.value = rm.infantDobs[infIdx] || '';
          iDob.setAttribute('data-combo-infant-dob', '1');
          iDob.onchange = () => { rm.infantDobs[infIdx] = iDob.value; recalculate(); };
          lDob.append(iDob);
          infDobGrid.append(lDob);
        }
        box.append(infDobGrid);
      }

      const childWrap = mk('div', undefined, 'tt-combo-wrap');
      const childBar = mk('div', undefined, 'tt-combo-card-head');
      childBar.append(mk('span', `Trẻ em (2 - dưới 12 tuổi): ${rm.children.length} bé`, 'p4note'));
      const addChildBtn = mkBtn('+ Thêm trẻ em', () => {
        rm.children.push({
          age: 6,
          dob: '',
          roomSurcharge: '0',
          manualSurcharge: false,
          chargedAsAdult: false
        });
        state.flight.staleAcknowledged = false;
        state.transfer.staleAcknowledged = false;
        syncAutoRoomRates();
        renderRoomsSection();
        renderAddonsSection();
        recalculate();
      }, 'action soft');
      addChildBtn.setAttribute('data-combo-add-child', '1');
      childBar.append(addChildBtn);
      childWrap.append(childBar);

      rm.children.forEach((ch, cIdx) => {
        const cRow = mk('div', undefined, 'tt-combo-child-row');
        const lAge = mk('label', undefined, 'tt-combo-field');
        lAge.append(mk('span', `Tuổi TE ${cIdx + 1}`));
        const iAge = mk('input');
        iAge.type = 'number';
        iAge.min = '2';
        iAge.max = '11';
        iAge.value = String(ch.age ?? 6);
        iAge.setAttribute('data-combo-child-age', '1');
        iAge.oninput = () => {
          ch.age = Number(iAge.value || 6);
          if (!ch.manualSurcharge) syncAutoRoomRates();
          recalculate();
        };
        lAge.append(iAge);

        const lDob = mk('label', undefined, 'tt-combo-field');
        lDob.append(mk('span', 'Ngày sinh (tùy chọn)'));
        const iDob = mk('input');
        iDob.type = 'date';
        iDob.value = ch.dob || '';
        iDob.setAttribute('data-combo-child-dob', '1');
        iDob.onchange = () => { ch.dob = iDob.value; recalculate(); };
        lDob.append(iDob);

        const lSur = mk('label', undefined, 'tt-combo-field');
        lSur.append(mk('span', 'Phụ thu phòng TE cả kỳ (VND)'));
        const iSur = mk('input');
        iSur.type = 'text';
        iSur.inputMode = 'numeric';
        iSur.placeholder = '0 hoặc số tiền';
        iSur.value = ch.roomSurcharge;
        iSur.setAttribute('data-combo-child-surcharge', '1');
        const surVndErr = mk('span', '', 'p4note');
        surVndErr.style.color = '#B91C1C';
        surVndErr.hidden = true;
        const surVndCtrl = bindVndMoneyInput(iSur, {
          allowEmpty: true,
          errorEl: surVndErr,
          attachInputListener: false
        });
        roomVndCtrls.push(surVndCtrl);
        iSur.oninput = (ev) => {
          surVndCtrl.handleInput(ev);
          ch.roomSurcharge = surVndCtrl.hasError ? '' : iSur.value;
          ch.manualSurcharge = true;
          ch.surchargeUnconfirmed = false;
          recalculate();
        };
        iSur.onblur = () => {
          surVndCtrl.handleBlur();
          if (!surVndCtrl.hasError && parseVndInteger(iSur.value) !== null) {
            ch.roomSurcharge = formatVndInputString(iSur.value);
            iSur.value = ch.roomSurcharge;
          }
        };
        lSur.append(iSur, surVndErr);

        const asAdLbl = mk('label', undefined, 'tt-combo-check');
        const asAdCb = mk('input');
        asAdCb.type = 'checkbox';
        asAdCb.checked = Boolean(ch.chargedAsAdult);
        asAdCb.setAttribute('data-combo-child-as-adult', '1');
        asAdCb.onchange = () => { ch.chargedAsAdult = asAdCb.checked; recalculate(); };
        asAdLbl.append(asAdCb, mk('span', 'Suất NL'));

        const delChBtn = mkBtn('Xóa', () => {
          rm.children.splice(cIdx, 1);
          state.flight.staleAcknowledged = false;
          renderRoomsSection();
          renderAddonsSection();
          recalculate();
        }, 'action soft');
        delChBtn.setAttribute('data-combo-remove-child', '1');

        cRow.append(lAge, lDob, lSur, asAdLbl, delChBtn);
        childWrap.append(cRow);
      });

      box.append(childWrap);
      roomsListHost.append(box);
    });
  }

  // C. Role-Gated Profit Section using 3 independent mountCurrencyMarkupInput controls (Adult / Child / Infant)
  const profitCard = mk('section', undefined, 'tt-combo-card');
  const destroyProfitCmis = () => {
    for (const inst of profitCmiInsts) {
      try { inst.destroy(); } catch (_) {}
    }
    profitCmiInsts = [];
  };

  const renderProfitSection = () => {
    destroyProfitCmis();
    profitCard.replaceChildren();
    if (!resolveProfitPermission()) {
      profitCard.hidden = true;
      return;
    }
    profitCard.hidden = false;
    const head = mk('div', undefined, 'tt-combo-card-head');
    head.append(mk('h3', 'Cộng lãi CTV (Ẩn tuyệt đối với khách)'));
    const toggleBtn = mkBtn(
      state.profitOpen ? 'Thu gọn Cộng lãi' : 'Cộng lãi',
      () => {
        state.profitOpen = !state.profitOpen;
        renderProfitSection();
      },
      state.profitOpen ? 'action soft' : 'action p4primary'
    );
    toggleBtn.setAttribute('data-combo-profit-toggle', '1');
    toggleBtn.setAttribute('aria-expanded', String(state.profitOpen));
    head.append(toggleBtn);
    profitCard.append(head);

    if (!state.profitOpen) {
      const hint = mk(
        'p',
        state.profit.adult !== ''
          ? 'Đã nhập mức lãi CTV (ẩn trong bản gửi khách). Bấm "Cộng lãi" để chỉnh sửa.'
          : 'Bấm "Cộng lãi" để nhập Lãi người lớn / trẻ em / em bé (mặc định không cộng lãi em bé).',
        'p4note'
      );
      profitCard.append(hint);
      return;
    }

    const panel = mk('div', undefined, 'tt-combo-profit-panel');
    panel.setAttribute('data-combo-profit-panel', '1');
    const pGrid = mk('div', undefined, 'tt-combo-grid-3');

    const makeProfitField = (key, labelTxt, attr) => {
      const box = mk('div', undefined, 'tt-combo-field');
      box.append(mk('span', labelTxt));
      const host = mk('div');
      box.append(host);

      const initialVal = state.profit[key] === '' ? null : parseVndInteger(state.profit[key]);
      const cmi = mountCurrencyMarkupInput(host, {
        value: initialVal,
        presets: MARKUP_PRESETS_ROOM,
        allowEmpty: true,
        placeholder: key === 'infant' ? 'Mặc định không cộng lãi' : 'VND / người / cả chuyến',
        ariaLabel: labelTxt,
        inputAttrs: { [attr]: '1' },
        doc,
        onChange: (val) => {
          state.profit[key] = val === null ? '' : formatVndDot(val);
          recalculate();
        }
      });
      // Keep direct .oninput() compatibility for v6.6 tests (pAdult.value = '200.000'; pAdult.oninput();)
      cmi.input.oninput = () => {
        state.profit[key] = cmi.input.value;
        recalculate();
      };
      profitCmiInsts.push(cmi);
      return box;
    };

    pGrid.append(
      makeProfitField('adult', 'Lãi người lớn', 'data-combo-profit-adult'),
      makeProfitField('child', 'Lãi trẻ em', 'data-combo-profit-child'),
      makeProfitField('infant', 'Lãi em bé (mặc định 0đ)', 'data-combo-profit-infant')
    );

    const sGrid = mk('div', undefined, 'tt-combo-grid-2');
    const lSName = mk('label', undefined, 'tt-combo-field');
    lSName.append(mk('span', 'Tên người gửi ở chân trang PDF (tùy chọn)'));
    const iSName = mk('input');
    iSName.type = 'text';
    iSName.placeholder = 'Để trống nếu muốn ẩn';
    iSName.value = state.senderName;
    iSName.setAttribute('data-combo-sender-name', '1');
    iSName.oninput = () => {
      state.senderName = iSName.value;
      try {
        globalThis.window?.localStorage?.setItem('tt_ctv_sender_info', JSON.stringify({ name: state.senderName, phone: state.senderPhone }));
      } catch (_) {}
      recalculate();
    };
    lSName.append(iSName);

    const lSPhone = mk('label', undefined, 'tt-combo-field');
    lSPhone.append(mk('span', 'SĐT / Zalo người gửi (tùy chọn)'));
    const iSPhone = mk('input');
    iSPhone.type = 'tel';
    iSPhone.placeholder = 'Để trống nếu muốn ẩn';
    iSPhone.value = state.senderPhone;
    iSPhone.setAttribute('data-combo-sender-phone', '1');
    iSPhone.oninput = () => {
      state.senderPhone = iSPhone.value;
      try {
        globalThis.window?.localStorage?.setItem('tt_ctv_sender_info', JSON.stringify({ name: state.senderName, phone: state.senderPhone }));
      } catch (_) {}
      recalculate();
    };
    lSPhone.append(iSPhone);
    sGrid.append(lSName, lSPhone);

    panel.append(pGrid, sGrid);
    profitCard.append(panel);
  };

  // Stale Warning Yellow Banner
  const staleBanner = mk('div', undefined, 'tt-combo-stale-banner');
  staleBanner.setAttribute('data-combo-stale-banner', '1');
  staleBanner.hidden = true;

  // D. Public Sanitized Result Card — 1 primary button "Sao chép báo giá" + secondary "Thêm" menu
  const resultCard = mk('section', undefined, 'tt-combo-result-card');
  resultCard.setAttribute('data-combo-public-result', '1');
  const resultHead = mk('div', undefined, 'tt-combo-card-head');
  resultHead.append(mk('h3', 'Kết quả báo giá gửi khách (Đã ẩn giá vốn & tiền lãi)'));
  const holdBadge = mk('span', 'Tạm tính, chưa giữ chỗ', 'tt-combo-hold-pill');
  holdBadge.setAttribute('data-combo-provisional-badge', '1');
  holdBadge.hidden = true;
  resultHead.append(holdBadge);

  const alertBox = mk('div', undefined, 'tt-combo-alert-box');
  alertBox.setAttribute('data-combo-alert-box', '1');
  alertBox.hidden = true;

  const priceHeading = mk('h4', 'Giá combo', 'tt-combo-price-heading');
  priceHeading.setAttribute('data-combo-price-heading', '1');
  priceHeading.hidden = true;

  const ppList = mk('div', undefined, 'tt-combo-per-person-list');
  ppList.setAttribute('data-combo-per-person-list', '1');

  const grandBar = mk('div', undefined, 'tt-combo-grand-bar');
  grandBar.setAttribute('data-combo-grand-total', '1');
  const grandLabel = mk('span', 'Tổng tiền combo: ');
  const grandVal = mk('strong', '', 'tt-combo-grand-val');
  grandBar.append(grandLabel, grandVal);

  const previewField = mk('label', undefined, 'tt-combo-field');
  previewField.append(mk('span', 'Nội dung báo giá gửi khách'));
  const previewArea = mk('textarea', undefined, 'tt-combo-textarea');
  previewArea.setAttribute('data-combo-zalo-preview', '1');
  previewField.append(previewArea);

  const statusLine = mk('p', '', 'p4note');
  statusLine.setAttribute('role', 'status');
  statusLine.setAttribute('data-combo-status', '1');

  const copyBtn = mkBtn('Sao chép báo giá', async () => {
    if (!latestSanitizedPayload?.canFinalizeClientQuote) return;
    const text = previewArea.value;
    if (typeof opts.onCopy === 'function') {
      await opts.onCopy(text, latestSanitizedPayload);
    } else if (globalThis.navigator?.clipboard?.writeText) {
      await globalThis.navigator.clipboard.writeText(text);
    }
    statusLine.textContent = latestSanitizedPayload.flightSchedulePending
      ? 'Đã sao chép báo giá Combo (Tạm tính – chưa chốt chuyến bay, 0 lộ giá vốn / lãi).'
      : 'Đã sao chép báo giá Combo gửi khách (0 lộ giá vốn / lãi).';
  }, 'action p4primary');
  copyBtn.setAttribute('data-combo-copy-zalo', '1');

  const pdfBtn = mkBtn('Lưu báo giá PDF', async () => {
    if (!latestSanitizedPayload?.canFinalizeClientQuote) return;
    const policies = opts.policies || { includes: [], childrenAndSurcharges: [], conditions: [] };
    openPdfBrandPreviewModal({
      title: `Xuất PDF Combo · ${state.hotelName || 'Combo du lịch'}`,
      initialBranding: opts.initialBranding || null,
      onSaveBranding: opts.onSaveBranding || null,
      doc,
      buildDocumentFn: (branding, d) => buildComboQuotePdfDocument({
        sanitizedPayload: latestSanitizedPayload,
        policies,
        branding,
        doc: d
      }),
      exportFn: (branding) => exportComboQuotePdf({
        sanitizedPayload: latestSanitizedPayload,
        policies,
        branding,
        doc,
        onStatus: (msg) => { statusLine.textContent = msg; }
      })
    });
  }, 'action soft');
  pdfBtn.setAttribute('data-combo-export-pdf', '1');

  const salesBtn = mkBtn('Nhờ Sales xác nhận', async () => {
    if (salesSubmitting || !latestComboResult) return;
    const sigPayload = `${latestComboResult.signature}::${JSON.stringify(state.services.filter((s) => s.enabled))}`;
    const clientRequestId = createDeterministicClientRequestId(sigPayload);
    if (submittedSalesIds.has(clientRequestId)) {
      statusLine.textContent = `Yêu cầu này đã được gửi (Mã: ${clientRequestId}) — chống gửi trùng đơn.`;
      salesBtn.disabled = true;
      return;
    }
    salesSubmitting = true;
    salesBtn.disabled = true;
    try {
      await opts.onAskSales?.({
        clientRequestId,
        idempotencyKey: clientRequestId,
        hotel: currentHotel || { id: state.hotelId, hotelName: state.hotelName },
        hotelName: state.hotelName || 'Combo Times Travel',
        fromDate: state.fromDate,
        toDate: state.toDate,
        comboResult: latestComboResult,
        sanitizedPayload: latestSanitizedPayload,
        quoteText: previewArea.value
      });
      submittedSalesIds.add(clientRequestId);
      salesBtn.textContent = `Đã gửi Sales (${clientRequestId})`;
      statusLine.textContent = `Đã gửi yêu cầu xác nhận về Sales (Mã chống trùng: ${clientRequestId}).`;
    } finally {
      salesSubmitting = false;
    }
  }, 'action soft');
  salesBtn.setAttribute('data-combo-ask-sales', '1');

  const moreMenu = mk('div', undefined, 'tt-combo-more-menu');
  moreMenu.setAttribute('data-combo-more-menu', '1');
  moreMenu.hidden = true;
  moreMenu.append(pdfBtn, salesBtn);

  const moreBtn = mkBtn('Thêm', () => {
    state.moreMenuOpen = !state.moreMenuOpen;
    moreMenu.hidden = !state.moreMenuOpen;
    moreBtn.setAttribute('aria-expanded', String(state.moreMenuOpen));
  }, 'action soft');
  moreBtn.setAttribute('data-combo-more-toggle', '1');
  moreBtn.setAttribute('aria-expanded', 'false');

  const actionsRow = mk('div', undefined, 'tt-combo-actions');
  actionsRow.append(copyBtn, moreBtn, moreMenu);
  resultCard.append(resultHead, alertBox, priceHeading, ppList, grandBar, previewField, actionsRow, statusLine);

  function recalculate() {
    const nights = calcComboNights(state.fromDate, state.toDate);
    const invalidDates = nights <= 0;
    if (invalidDates) {
      nightStatusNote.textContent = 'Ngày trả phòng phải sau ngày nhận phòng';
      nightStatusNote.style.color = '#A83825';
    } else {
      nightStatusNote.textContent = `Thời gian lưu trú: ${nights} đêm`;
      nightStatusNote.style.color = '';
    }

    const engineInput = buildEngineInput();
    const rawComboResult = computeComboQuote(engineInput);
    latestComboResult = invalidDates
      ? {
        ...rawComboResult,
        status: COMBO_QUOTE_STATUS.MISSING_REQUIRED_INPUT,
        canFinalizeClientQuote: false,
        grandTotal: null,
        missingFields: [
          { code: 'invalid_date_range', fieldStatus: 'Chưa nhập', message: 'Ngày trả phòng phải sau ngày nhận phòng' },
          ...rawComboResult.missingFields
        ],
        missingFieldCodes: ['invalid_date_range', ...(rawComboResult.missingFieldCodes || [])]
      }
      : rawComboResult;

    missingFieldCodeSet = new Set(latestComboResult.missingFieldCodes || []);
    syncMissingFieldBadges();

    const roomsSummary = state.rooms
      .map((r, i) => `${state.rooms.length > 1 ? `P${i + 1}: ` : ''}${r.roomName || 'Phòng tiêu chuẩn'}`)
      .join('; ');
    const flightSummary = state.flight.enabled
      ? `Vé máy bay${state.flight.route ? ` (${state.flight.route})` : ''}`
      : '';
    const transferSummary = (state.transfer.enabled && !state.transfer.includedInRoom)
      ? `${state.transfer.direction === 'roundtrip' ? 'Xe đưa đón khứ hồi' : 'Xe đưa đón'}${state.transfer.route ? ` (${state.transfer.route})` : ''}`
      : '';

    latestSanitizedPayload = toSanitizedClientQuotePayload(latestComboResult, {
      hotelName: state.hotelName || 'Times Travel',
      fromDate: state.fromDate,
      toDate: state.toDate,
      nights,
      roomsSummary,
      roomSummary: nights > 0 ? `Lưu trú ${nights} đêm (${roomsSummary})` : '',
      flightSummary,
      transferSummary,
      senderName: state.senderName,
      senderPhone: state.senderPhone
    });

    if (latestComboResult.staleFields.length > 0) {
      staleBanner.hidden = false;
      staleBanner.replaceChildren();
      const msgCol = mk('div');
      for (const sf of latestComboResult.staleFields) {
        msgCol.append(mk('div', sf.message));
      }
      const ackBtn = mkBtn('Xác nhận giữ giá đã nhập', () => {
        state.lastConfirmedSignature = createComboInputSignature(buildEngineInput());
        state.flight.staleAcknowledged = true;
        state.transfer.staleAcknowledged = true;
        recalculate();
      }, 'action p4primary');
      ackBtn.setAttribute('data-combo-ack-stale', '1');
      staleBanner.append(msgCol, ackBtn);
    } else {
      staleBanner.hidden = true;
    }

    if (latestSanitizedPayload.flightSchedulePending) {
      holdBadge.textContent = 'Tạm tính – chưa chốt chuyến bay';
      holdBadge.hidden = false;
    } else if (latestSanitizedPayload.provisionalHoldNotice) {
      holdBadge.textContent = 'Tạm tính, chưa giữ chỗ';
      holdBadge.hidden = false;
    } else {
      holdBadge.hidden = true;
    }

    const allAlerts = [
      ...latestSanitizedPayload.missingMessages,
      ...latestSanitizedPayload.ageWarningMessages,
      ...latestSanitizedPayload.staleMessages
    ];
    if (latestComboResult.status === COMBO_QUOTE_STATUS.NEEDS_ADULT_PROFIT) {
      allAlerts.push('Vui lòng bấm "Cộng lãi" và nhập Lãi người lớn (có thể nhập 0đ nếu báo giá gốc) để mở khóa sao chép báo giá.');
    }
    if (!latestSanitizedPayload.canFinalizeClientQuote && allAlerts.length > 0) {
      alertBox.hidden = false;
      alertBox.replaceChildren();
      for (const msg of allAlerts) alertBox.append(mk('div', msg));
    } else {
      alertBox.hidden = true;
    }

    ppList.replaceChildren();
    if (latestSanitizedPayload.canFinalizeClientQuote) {
      priceHeading.hidden = false;
      for (const line of latestSanitizedPayload.perPersonLines) {
        if (!line || Number(line.count || 0) <= 0) continue;
        const formatted = formatComboGroupPriceLine(line);
        if (!formatted) continue;
        const colonIdx = formatted.indexOf(':');
        const labelPart = colonIdx >= 0 ? formatted.slice(0, colonIdx + 1) : formatted;
        const valPart = colonIdx >= 0 ? formatted.slice(colonIdx + 1).trim() : '';
        const row = mk('div', undefined, 'tt-combo-pp-row');
        const left = mk('div');
        left.append(mk('strong', `${labelPart} `));
        const right = mk('div', valPart, 'tt-combo-pp-unit');
        row.append(left, right);
        ppList.append(row);
      }
      grandBar.hidden = false;
      grandVal.textContent = latestSanitizedPayload.displayGrandTotal || formatVndDisplay(latestSanitizedPayload.grandTotal);
    } else {
      priceHeading.hidden = true;
      grandBar.hidden = true;
      grandVal.textContent = '';
    }

    previewArea.value = renderComboClientText(latestSanitizedPayload);
    copyBtn.disabled = !latestSanitizedPayload.canFinalizeClientQuote;
    pdfBtn.disabled = !latestSanitizedPayload.canFinalizeClientQuote;

    const sigPayload = `${latestComboResult.signature}::${JSON.stringify(state.services.filter((s) => s.enabled))}`;
    const currentReqId = createDeterministicClientRequestId(sigPayload);
    if (submittedSalesIds.has(currentReqId)) {
      salesBtn.disabled = true;
      salesBtn.textContent = `Đã gửi Sales (${currentReqId})`;
    } else if (!salesSubmitting) {
      salesBtn.disabled = false;
      salesBtn.textContent = 'Nhờ Sales xác nhận';
    }

    return latestComboResult;
  }

  renderRoomsSection();
  renderAddonsSection();
  renderProfitSection();

  root.append(stayCard, addonsCard, profitCard, staleBanner, resultCard);
  container.replaceChildren(root);
  recalculate();

  return {
    root,
    recalculate,
    getState: () => structuredClone(state),
    getComboResult: () => latestComboResult,
    getSanitizedPayload: () => latestSanitizedPayload,
    getExpectedPdfFilename: (dateArg = new Date(), branding = null) => formatQuotePdfFilename(state.hotelName || 'Times Travel', dateArg, branding),
    destroy() {
      pickerInst?.destroy?.();
      datePickerInst?.destroy?.();
      destroyCtrlList(roomVndCtrls);
      destroyCtrlList(addonVndCtrls);
      destroyProfitCmis();
      container.replaceChildren();
    }
  };
}
