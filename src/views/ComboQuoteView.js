/* Times Travel CTV v6.6.0 — Interactive "Tính combo" UI View (Mục 18 Thẻ 8)
 * Connects directly to `src/ComboEngine.js` & `src/views/QuotePdfBuilder.js`.
 * Zero-Emoji, Zero-CDN, Zero-NET/Profit Leakage on Client Surfaces, Idempotent Sales Request.
 */

import { publicText } from '../PortalData.js';
import { canUnlockCtvVault } from '../FirestoreCatalog.js';
import * as PricingMod from '../PricingEngine.js';
import {
  COMBO_QUOTE_STATUS,
  parseVndInteger,
  formatVndDisplay,
  computeComboQuote,
  toSanitizedClientQuotePayload,
  renderComboClientText,
  createComboInputSignature
} from '../ComboEngine.js';
import { mountHotelSearchPicker } from '../utils/HotelSearchPicker.js';
import { exportComboQuotePdf, formatQuotePdfFilename } from './QuotePdfBuilder.js';

const COMBO_STYLE_ID = 'tt-combo-view-styles';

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
  gap: 14px;
  color: #162621;
}
.tt-combo-card {
  background: #FFFFFF;
  border: 1px solid #D8E3DD;
  border-radius: 12px;
  padding: 14px 16px;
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
  font-size: 0.96rem;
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
.tt-combo-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.84rem;
  font-weight: 600;
  color: #2B3F38;
  min-width: 0;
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
.tt-combo-textarea {
  min-height: 150px;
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
.tt-combo-room-box,
.tt-combo-srv-box {
  background: #F7FAF8;
  border: 1px solid #DCE7E1;
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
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
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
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
  gap: 8px;
}
@media (max-width: 680px) {
  .tt-combo-grid-2,
  .tt-combo-grid-3,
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
  if (!fromIso || !toIso) return 0;
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 0;
  return Math.min(31, Math.round((b - a) / 86400000));
}

function formatVndInputString(raw) {
  const parsed = parseVndInteger(raw);
  if (parsed === null) return String(raw ?? '').trim();
  return parsed.toLocaleString('vi-VN').replace(/,/g, '.');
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
      route: String(init.flight?.route || ''),
      outboundDate: String(init.flight?.outboundDate || ''),
      returnDate: String(init.flight?.returnDate || ''),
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
  let latestComboResult = null;
  let latestSanitizedPayload = null;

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

        // Auto-fill child room surcharge from hotel bands if child surcharge wasn't manually edited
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
        route: state.flight.route,
        outboundDate: state.flight.outboundDate || state.fromDate,
        returnDate: state.flight.returnDate || state.toDate,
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

  // Root DOM layout
  const root = mk('div', undefined, 'tt-combo-wrap');
  root.setAttribute('data-tt-combo-view', '1');

  // 1. Hotel & Dates Card
  const stayCard = mk('section', undefined, 'tt-combo-card');
  const stayHead = mk('div', undefined, 'tt-combo-card-head');
  stayHead.append(mk('h3', '1. Khách sạn & Ngày lưu trú'));
  if (typeof opts.onSwitchToStay === 'function') {
    stayHead.append(mkBtn('Quay về Tra kỳ nghỉ', () => opts.onSwitchToStay(), 'action soft'));
  }
  stayCard.append(stayHead);

  const hotelGrid = mk('div', undefined, 'tt-combo-grid-2');
  const hotelsList = Array.isArray(opts.hotels) ? opts.hotels : [];
  if (hotelsList.length > 0) {
    const pickerField = mk('div', undefined, 'tt-combo-field');
    pickerField.append(mk('span', 'Tìm nhanh khách sạn trên hệ thống'));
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
  stayCard.append(hotelGrid);

  const dateGrid = mk('div', undefined, 'tt-combo-grid-2');
  const lFrom = mk('label', undefined, 'tt-combo-field');
  lFrom.append(mk('span', 'Ngày nhận phòng / Ngày đi'));
  const iFrom = mk('input');
  iFrom.type = 'date';
  iFrom.value = state.fromDate;
  iFrom.setAttribute('data-combo-from', '1');
  iFrom.onchange = () => {
    state.fromDate = iFrom.value;
    state.flight.staleAcknowledged = false;
    state.transfer.staleAcknowledged = false;
    syncAutoRoomRates();
    renderRoomsSection();
    recalculate();
  };
  lFrom.append(iFrom);

  const lTo = mk('label', undefined, 'tt-combo-field');
  lTo.append(mk('span', 'Ngày trả phòng / Ngày về'));
  const iTo = mk('input');
  iTo.type = 'date';
  iTo.value = state.toDate;
  iTo.setAttribute('data-combo-to', '1');
  iTo.onchange = () => {
    state.toDate = iTo.value;
    state.flight.staleAcknowledged = false;
    state.transfer.staleAcknowledged = false;
    syncAutoRoomRates();
    renderRoomsSection();
    recalculate();
  };
  lTo.append(iTo);
  dateGrid.append(lFrom, lTo);
  const nightStatusNote = mk('p', '', 'p4note');
  nightStatusNote.setAttribute('data-combo-night-note', '1');
  stayCard.append(dateGrid, nightStatusNote);

  // 2. Rooms & Passengers Card
  const roomsCard = mk('section', undefined, 'tt-combo-card');
  const roomsHead = mk('div', undefined, 'tt-combo-card-head');
  roomsHead.append(mk('h3', '2. Cơ cấu Phòng & Hành khách'));
  const addRoomBtn = mkBtn('+ Thêm phòng', () => {
    state.rooms.push({
      id: `rm-${Date.now()}-${state.rooms.length + 1}`,
      roomName: roomCatalog[0]?.roomName || state.rooms[0]?.roomName || 'Deluxe',
      adults: 2,
      roomCost: '',
      manualRoomCost: !roomCatalog.length,
      children: [],
      infants: 0,
      infantDobs: []
    });
    state.flight.staleAcknowledged = false;
    state.transfer.staleAcknowledged = false;
    syncAutoRoomRates();
    renderRoomsSection();
    renderFlightSection();
    recalculate();
  }, 'action soft');
  addRoomBtn.setAttribute('data-combo-add-room', '1');
  roomsHead.append(addRoomBtn);
  const roomsListHost = mk('div', undefined, 'tt-combo-wrap');
  roomsCard.append(roomsHead, roomsListHost);

  // 3. Transfer Card (Xe đưa đón)
  const transferCard = mk('section', undefined, 'tt-combo-card');
  const transferBodyHost = mk('div');
  const renderTransferSection = () => {
    transferCard.replaceChildren();
    const head = mk('div', undefined, 'tt-combo-card-head');
    const toggleLbl = mk('label', undefined, 'tt-combo-check');
    const cb = mk('input');
    cb.type = 'checkbox';
    cb.checked = state.transfer.enabled;
    cb.setAttribute('data-combo-transfer-toggle', '1');
    cb.onchange = () => {
      state.transfer.enabled = cb.checked;
      renderTransferSection();
      recalculate();
    };
    toggleLbl.append(cb, mk('strong', '3. Xe đưa đón (tổng theo chiều / nhóm)'));
    head.append(toggleLbl);

    if (state.transfer.enabled) {
      const bearerText = state.transfer.bearerMode === 'adults_children'
        ? 'Đang chia: Người lớn + Trẻ em (bấm đổi)'
        : 'Đang chia: Người lớn (bấm đổi)';
      const bearerBtn = mkBtn(bearerText, () => {
        state.transfer.bearerMode = state.transfer.bearerMode === 'adults' ? 'adults_children' : 'adults';
        renderTransferSection();
        recalculate();
      }, 'tt-combo-bearer-btn');
      bearerBtn.setAttribute('data-combo-transfer-bearer', '1');
      head.append(bearerBtn);
    }
    transferCard.append(head);

    if (!state.transfer.enabled) return;

    transferBodyHost.replaceChildren();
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
    sDir.onchange = () => {
      state.transfer.direction = sDir.value;
      recalculate();
    };
    lDir.append(sDir);

    const lRoute = mk('label', undefined, 'tt-combo-field');
    lRoute.append(mk('span', 'Lộ trình xe'));
    const iRoute = mk('input');
    iRoute.type = 'text';
    iRoute.value = state.transfer.route;
    iRoute.setAttribute('data-combo-transfer-route', '1');
    iRoute.oninput = () => {
      state.transfer.route = iRoute.value;
      recalculate();
    };
    lRoute.append(iRoute);

    const lAmt = mk('label', undefined, 'tt-combo-field');
    lAmt.append(mk('span', 'Tổng tiền xe (VND)'));
    const iAmt = mk('input');
    iAmt.type = 'text';
    iAmt.inputMode = 'numeric';
    iAmt.placeholder = 'VD: 1.200.000';
    iAmt.value = state.transfer.totalAmount;
    iAmt.disabled = state.transfer.includedInRoom;
    iAmt.setAttribute('data-combo-transfer-amount', '1');
    iAmt.oninput = () => {
      state.transfer.totalAmount = iAmt.value;
      lockManualSignatureIfPresent();
      recalculate();
    };
    iAmt.onblur = () => {
      if (parseVndInteger(iAmt.value) !== null) {
        state.transfer.totalAmount = formatVndInputString(iAmt.value);
        iAmt.value = state.transfer.totalAmount;
      }
    };
    lAmt.append(iAmt);
    grid.append(lDir, lRoute, lAmt);

    const incLbl = mk('label', undefined, 'tt-combo-check');
    const incCb = mk('input');
    incCb.type = 'checkbox';
    incCb.checked = state.transfer.includedInRoom;
    incCb.setAttribute('data-combo-transfer-included', '1');
    incCb.onchange = () => {
      state.transfer.includedInRoom = incCb.checked;
      renderTransferSection();
      recalculate();
    };
    incLbl.append(incCb, mk('span', 'Đã bao gồm trong gói phòng (0đ)'));

    transferBodyHost.append(grid, incLbl);
    transferCard.append(transferBodyHost);
  };

  // 4. Flight Card (Vé máy bay — dynamic age-band visibility)
  const flightCard = mk('section', undefined, 'tt-combo-card');
  const getPassengerCountsNow = () => {
    let adults = 0, children = 0, infants = 0;
    for (const rm of state.rooms) {
      adults += Math.max(0, Math.floor(Number(rm.adults || 0)));
      children += Array.isArray(rm.children) ? rm.children.length : 0;
      infants += Math.max(0, Math.floor(Number(rm.infants || 0)));
    }
    return { adults, children, infants };
  };

  const renderFlightSection = () => {
    flightCard.replaceChildren();
    const head = mk('div', undefined, 'tt-combo-card-head');
    const toggleLbl = mk('label', undefined, 'tt-combo-check');
    const cb = mk('input');
    cb.type = 'checkbox';
    cb.checked = state.flight.enabled;
    cb.setAttribute('data-combo-flight-toggle', '1');
    cb.onchange = () => {
      state.flight.enabled = cb.checked;
      renderFlightSection();
      recalculate();
    };
    toggleLbl.append(cb, mk('strong', '4. Vé máy bay (đơn giá / khách cho cả hành trình)'));
    head.append(toggleLbl);
    flightCard.append(head);

    if (!state.flight.enabled) return;

    const routeGrid = mk('div', undefined, 'tt-combo-grid-3');
    const lRoute = mk('label', undefined, 'tt-combo-field');
    lRoute.append(mk('span', 'Chặng bay'));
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

    const lOut = mk('label', undefined, 'tt-combo-field');
    lOut.append(mk('span', 'Ngày bay đi'));
    const iOut = mk('input');
    iOut.type = 'date';
    iOut.value = state.flight.outboundDate || state.fromDate;
    iOut.setAttribute('data-combo-flight-out', '1');
    iOut.onchange = () => {
      state.flight.outboundDate = iOut.value;
      state.flight.staleAcknowledged = false;
      recalculate();
    };
    lOut.append(iOut);

    const lRet = mk('label', undefined, 'tt-combo-field');
    lRet.append(mk('span', 'Ngày bay về'));
    const iRet = mk('input');
    iRet.type = 'date';
    iRet.value = state.flight.returnDate || state.toDate;
    iRet.setAttribute('data-combo-flight-ret', '1');
    iRet.onchange = () => {
      state.flight.returnDate = iRet.value;
      state.flight.staleAcknowledged = false;
      recalculate();
    };
    lRet.append(iRet);
    routeGrid.append(lRoute, lOut, lRet);
    flightCard.append(routeGrid);

    const counts = getPassengerCountsNow();
    const bandGrid = mk('div', undefined, 'tt-combo-grid-3');
    const addBandControl = (count, bandKey, freeKey, title, attrName) => {
      if (count <= 0) return;
      const box = mk('div', undefined, 'tt-combo-field');
      box.append(mk('span', `${title} (${count} khách)`));
      const inp = mk('input');
      inp.type = 'text';
      inp.inputMode = 'numeric';
      inp.placeholder = 'Nhập đơn giá / người (bắt buộc)';
      inp.value = state.flight[bandKey];
      inp.disabled = state.flight[freeKey];
      inp.setAttribute(attrName, '1');
      inp.oninput = () => {
        state.flight[bandKey] = inp.value;
        lockManualSignatureIfPresent();
        recalculate();
      };
      inp.onblur = () => {
        if (parseVndInteger(inp.value) !== null) {
          state.flight[bandKey] = formatVndInputString(inp.value);
          inp.value = state.flight[bandKey];
        }
      };
      const freeLbl = mk('label', undefined, 'tt-combo-check');
      const freeCb = mk('input');
      freeCb.type = 'checkbox';
      freeCb.checked = state.flight[freeKey];
      freeCb.setAttribute(`${attrName}-free`, '1');
      freeCb.onchange = () => {
        state.flight[freeKey] = freeCb.checked;
        renderFlightSection();
        recalculate();
      };
      freeLbl.append(freeCb, mk('span', 'Xác nhận miễn phí / Đã gồm'));
      box.append(inp, freeLbl);
      bandGrid.append(box);
    };

    // STRICT SPEC: Only render inputs for age brackets that actually have passengers!
    addBandControl(counts.adults, 'adultFare', 'adultFree', 'Người lớn >= 12 tuổi', 'data-combo-flight-adult');
    addBandControl(counts.children, 'childFare', 'childFree', 'Trẻ em 2 - < 12 tuổi', 'data-combo-flight-child');
    addBandControl(counts.infants, 'infantFare', 'infantFree', 'Em bé < 2 tuổi', 'data-combo-flight-infant');

    flightCard.append(bandGrid);
  };

  // 5. Extra Services Card (+ Thêm dịch vụ — unlimited rows)
  const servicesCard = mk('section', undefined, 'tt-combo-card');
  const servicesListHost = mk('div', undefined, 'tt-combo-wrap');
  const renderServicesSection = () => {
    servicesCard.replaceChildren();
    const head = mk('div', undefined, 'tt-combo-card-head');
    head.append(mk('h3', '5. Dịch vụ bổ sung (Vé vui chơi, Tour ngày, Ăn uống...)'));
    const addSrvBtn = mkBtn('+ Thêm dịch vụ', () => {
      state.services.push({
        id: `srv-${Date.now()}-${state.services.length + 1}`,
        name: `Dịch vụ #${state.services.length + 1}`,
        enabled: true,
        quantity: 1,
        pricingMode: 'per_person',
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
      renderServicesSection();
      recalculate();
    }, 'action soft');
    addSrvBtn.setAttribute('data-combo-add-service', '1');
    head.append(addSrvBtn);
    servicesCard.append(head);

    servicesListHost.replaceChildren();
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
        renderServicesSection();
        recalculate();
      };
      enLbl.append(enCb, mk('strong', srv.enabled ? 'Đang tính vào combo' : 'Tạm tắt (vẫn giữ số nháp)'));

      const delBtn = mkBtn('Xóa dòng', () => {
        state.services.splice(sIdx, 1);
        renderServicesSection();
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
        renderServicesSection();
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
        renderServicesSection();
        recalculate();
      };
      incLbl.append(incCb, mk('span', 'Đã bao gồm (0đ)'));
      box.append(incLbl);

      if (!srv.included) {
        if (srv.pricingMode === 'package') {
          const pkgRow = mk('div', undefined, 'tt-combo-grid-2');
          const lPkg = mk('label', undefined, 'tt-combo-field');
          lPkg.append(mk('span', 'Đơn giá gói / lượt (VND)'));
          const iPkg = mk('input');
          iPkg.type = 'text';
          iPkg.inputMode = 'numeric';
          iPkg.placeholder = 'VD: 1.500.000';
          iPkg.value = srv.packageAmount;
          iPkg.setAttribute('data-combo-srv-package', '1');
          iPkg.oninput = () => { srv.packageAmount = iPkg.value; recalculate(); };
          iPkg.onblur = () => {
            if (parseVndInteger(iPkg.value) !== null) {
              srv.packageAmount = formatVndInputString(iPkg.value);
              iPkg.value = srv.packageAmount;
            }
          };
          lPkg.append(iPkg);

          const bWrap = mk('div', undefined, 'tt-combo-field');
          bWrap.append(mk('span', 'Nhóm khách chịu phí gói'));
          const bTxt = srv.bearerMode === 'adults_children'
            ? 'Chia cho Người lớn + Trẻ em (bấm đổi)'
            : 'Chia cho Người lớn (bấm đổi)';
          const bBtn = mkBtn(bTxt, () => {
            srv.bearerMode = srv.bearerMode === 'adults' ? 'adults_children' : 'adults';
            renderServicesSection();
            recalculate();
          }, 'tt-combo-bearer-btn');
          bBtn.setAttribute('data-combo-srv-bearer', '1');
          bWrap.append(bBtn);
          pkgRow.append(lPkg, bWrap);
          box.append(pkgRow);
        } else {
          const ppGrid = mk('div', undefined, 'tt-combo-grid-3');
          const makeGroupCell = (applyKey, priceKey, labelTxt, attrKey) => {
            const cell = mk('div', undefined, 'tt-combo-field');
            const chk = mk('label', undefined, 'tt-combo-check');
            const cbGrp = mk('input');
            cbGrp.type = 'checkbox';
            cbGrp.checked = Boolean(srv[applyKey]);
            cbGrp.setAttribute(`${attrKey}-apply`, '1');
            const inp = mk('input');
            inp.type = 'text';
            inp.inputMode = 'numeric';
            inp.placeholder = cbGrp.checked ? 'Nhập đơn giá (VND)' : 'Không tính / Miễn phí';
            inp.value = srv[priceKey];
            inp.disabled = !cbGrp.checked;
            inp.setAttribute(attrKey, '1');
            cbGrp.onchange = () => {
              srv[applyKey] = cbGrp.checked;
              inp.disabled = !cbGrp.checked;
              inp.placeholder = cbGrp.checked ? 'Nhập đơn giá (VND)' : 'Không tính / Miễn phí';
              recalculate();
            };
            inp.oninput = () => { srv[priceKey] = inp.value; recalculate(); };
            inp.onblur = () => {
              if (parseVndInteger(inp.value) !== null) {
                srv[priceKey] = formatVndInputString(inp.value);
                inp.value = srv[priceKey];
              }
            };
            chk.append(cbGrp, mk('span', labelTxt));
            cell.append(chk, inp);
            return cell;
          };
          ppGrid.append(
            makeGroupCell('applyAdults', 'adultPrice', 'Người lớn', 'data-combo-srv-adult'),
            makeGroupCell('applyChildren', 'childPrice', 'Trẻ em', 'data-combo-srv-child'),
            makeGroupCell('applyInfants', 'infantPrice', 'Em bé', 'data-combo-srv-infant')
          );
          box.append(ppGrid);
        }
      }

      servicesListHost.append(box);
    });
    if (state.services.length) servicesCard.append(servicesListHost);
  };

  // Render Rooms Section
  function renderRoomsSection() {
    roomsListHost.replaceChildren();
    state.rooms.forEach((rm, rIdx) => {
      const box = mk('div', undefined, 'tt-combo-room-box');
      box.setAttribute('data-combo-room-idx', String(rIdx));

      const rHead = mk('div', undefined, 'tt-combo-card-head');
      rHead.append(mk('h4', `Phòng ${rIdx + 1}`));
      if (state.rooms.length > 1) {
        const rmBtn = mkBtn('Xóa phòng', () => {
          state.rooms.splice(rIdx, 1);
          state.flight.staleAcknowledged = false;
          state.transfer.staleAcknowledged = false;
          renderRoomsSection();
          renderFlightSection();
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
      lCost.append(mk('span', 'Tổng giá phòng CTV cả kỳ (VND — ẩn với khách)'));
      const iCost = mk('input');
      iCost.type = 'text';
      iCost.inputMode = 'numeric';
      iCost.placeholder = 'VD: 4.400.000';
      iCost.value = rm.roomCost;
      iCost.setAttribute('data-combo-room-cost', '1');
      iCost.oninput = () => {
        rm.roomCost = iCost.value;
        rm.manualRoomCost = true;
        rm.roomStatus = 'READY';
        recalculate();
      };
      iCost.onblur = () => {
        if (parseVndInteger(iCost.value) !== null) {
          rm.roomCost = formatVndInputString(iCost.value);
          iCost.value = rm.roomCost;
        }
      };
      lCost.append(iCost);
      rGrid.append(lRoomName, lCost);
      box.append(rGrid);

      const paxGrid = mk('div', undefined, 'tt-combo-grid-2');
      const lAdults = mk('label', undefined, 'tt-combo-field');
      lAdults.append(mk('span', 'Số Người lớn (>= 12 tuổi)'));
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
          renderFlightSection();
        }
        recalculate();
      };
      lAdults.append(iAdults);

      const lInfants = mk('label', undefined, 'tt-combo-field');
      lInfants.append(mk('span', 'Số Em bé (< 2 tuổi)'));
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
        renderFlightSection();
        recalculate();
      };
      lInfants.append(iInfants);
      paxGrid.append(lAdults, lInfants);
      box.append(paxGrid);

      // Optional DOB fields for infants (to catch <2y -> >=2y flight bracket crossover)
      if (rm.infants > 0) {
        const infDobGrid = mk('div', undefined, 'tt-combo-grid-2');
        for (let infIdx = 0; infIdx < rm.infants; infIdx++) {
          const lDob = mk('label', undefined, 'tt-combo-field');
          lDob.append(mk('span', `Ngày sinh Em bé ${infIdx + 1} (kiểm tra tuổi bay)`));
          const iDob = mk('input');
          iDob.type = 'date';
          iDob.value = rm.infantDobs[infIdx] || '';
          iDob.setAttribute('data-combo-infant-dob', '1');
          iDob.onchange = () => {
            rm.infantDobs[infIdx] = iDob.value;
            recalculate();
          };
          lDob.append(iDob);
          infDobGrid.append(lDob);
        }
        box.append(infDobGrid);
      }

      // Children list (2 - < 12 tuổi)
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
        renderFlightSection();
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
        iSur.oninput = () => {
          ch.roomSurcharge = iSur.value;
          ch.manualSurcharge = true;
          ch.surchargeUnconfirmed = false;
          recalculate();
        };
        iSur.onblur = () => {
          if (parseVndInteger(iSur.value) !== null) {
            ch.roomSurcharge = formatVndInputString(iSur.value);
            iSur.value = ch.roomSurcharge;
          }
        };
        lSur.append(iSur);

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
          renderFlightSection();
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

  // 6. Role-Gated Profit Section ("Cộng lãi" — NEVER leaked to customer surfaces, NO 200k-300k defaults)
  const profitCard = mk('section', undefined, 'tt-combo-card');
  const renderProfitSection = () => {
    profitCard.replaceChildren();
    if (!resolveProfitPermission()) {
      profitCard.hidden = true;
      return;
    }
    profitCard.hidden = false;
    const head = mk('div', undefined, 'tt-combo-card-head');
    head.append(mk('h3', '6. Thiết lập Lãi CTV & Thông tin người gửi (Ẩn tuyệt đối với khách)'));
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
          : 'Bấm nút "Cộng lãi" để nhập Lãi người lớn / trẻ em / em bé trước khi xuất báo giá khách.',
        'p4note'
      );
      profitCard.append(hint);
      return;
    }

    const panel = mk('div', undefined, 'tt-combo-profit-panel');
    panel.setAttribute('data-combo-profit-panel', '1');
    const pGrid = mk('div', undefined, 'tt-combo-grid-3');
    const makeProfitField = (key, labelTxt, attr) => {
      const lbl = mk('label', undefined, 'tt-combo-field');
      lbl.append(mk('span', labelTxt));
      const inp = mk('input');
      inp.type = 'text';
      inp.inputMode = 'numeric';
      inp.placeholder = 'VND / người / cả chuyến';
      inp.value = state.profit[key];
      inp.setAttribute(attr, '1');
      inp.oninput = () => {
        state.profit[key] = inp.value;
        recalculate();
      };
      inp.onblur = () => {
        if (parseVndInteger(inp.value) !== null) {
          state.profit[key] = formatVndInputString(inp.value);
          inp.value = state.profit[key];
        }
      };
      lbl.append(inp);
      return lbl;
    };
    pGrid.append(
      makeProfitField('adult', 'Lãi người lớn', 'data-combo-profit-adult'),
      makeProfitField('child', 'Lãi trẻ em', 'data-combo-profit-child'),
      makeProfitField('infant', 'Lãi em bé', 'data-combo-profit-infant')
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

  // 7. Public Sanitized Result Card
  const resultCard = mk('section', undefined, 'tt-combo-result-card');
  resultCard.setAttribute('data-combo-public-result', '1');
  const resultHead = mk('div', undefined, 'tt-combo-card-head');
  resultHead.append(mk('h3', 'Kết quả báo giá gửi khách (Đã ẩn giá gốc CTV & tiền lãi)'));
  const holdBadge = mk('span', 'Tạm tính, chưa giữ chỗ', 'tt-combo-hold-pill');
  holdBadge.setAttribute('data-combo-provisional-badge', '1');
  holdBadge.hidden = true;
  resultHead.append(holdBadge);

  const alertBox = mk('div', undefined, 'tt-combo-alert-box');
  alertBox.setAttribute('data-combo-alert-box', '1');
  alertBox.hidden = true;

  const ppList = mk('div', undefined, 'tt-combo-per-person-list');
  ppList.setAttribute('data-combo-per-person-list', '1');

  const grandBar = mk('div', undefined, 'tt-combo-grand-bar');
  grandBar.setAttribute('data-combo-grand-total', '1');
  const grandLabel = mk('span', 'TỔNG CỘNG CẢ ĐOÀN');
  const grandVal = mk('strong', '', 'tt-combo-grand-val');
  grandBar.append(grandLabel, grandVal);

  const previewField = mk('label', undefined, 'tt-combo-field');
  previewField.append(mk('span', 'Nội dung gửi Zalo cho khách (khớp 100% Web & PDF)'));
  const previewArea = mk('textarea', undefined, 'tt-combo-textarea');
  previewArea.setAttribute('data-combo-zalo-preview', '1');
  previewField.append(previewArea);

  const statusLine = mk('p', '', 'p4note');
  statusLine.setAttribute('role', 'status');
  statusLine.setAttribute('data-combo-status', '1');

  const copyBtn = mkBtn('Sao chép gửi Zalo', async () => {
    if (!latestSanitizedPayload?.canFinalizeClientQuote) return;
    const text = previewArea.value;
    if (typeof opts.onCopy === 'function') {
      await opts.onCopy(text, latestSanitizedPayload);
    } else if (globalThis.navigator?.clipboard?.writeText) {
      await globalThis.navigator.clipboard.writeText(text);
    }
    statusLine.textContent = 'Đã sao chép báo giá Combo gửi Zalo (0 lộ giá gốc / lãi).';
  }, 'action p4primary');
  copyBtn.setAttribute('data-combo-copy-zalo', '1');

  const pdfBtn = mkBtn('Lưu báo giá PDF', async () => {
    if (!latestSanitizedPayload?.canFinalizeClientQuote) return;
    pdfBtn.disabled = true;
    try {
      await exportComboQuotePdf({
        sanitizedPayload: latestSanitizedPayload,
        policies: opts.policies || { includes: [], childrenAndSurcharges: [], conditions: [] },
        onStatus: (msg) => { statusLine.textContent = msg; }
      });
    } finally {
      pdfBtn.disabled = !latestSanitizedPayload?.canFinalizeClientQuote;
    }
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

  const actionsRow = mk('div', undefined, 'tt-combo-actions');
  actionsRow.append(copyBtn, pdfBtn, salesBtn);
  resultCard.append(resultHead, alertBox, ppList, grandBar, previewField, actionsRow, statusLine);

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
          { code: 'invalid_date_range', message: 'Ngày trả phòng phải sau ngày nhận phòng' },
          ...rawComboResult.missingFields
        ]
      }
      : rawComboResult;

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

    // Stale warning yellow banner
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

    holdBadge.hidden = !latestSanitizedPayload.provisionalHoldNotice;

    // Alert box when quote cannot be finalized
    const allAlerts = [
      ...latestSanitizedPayload.missingMessages,
      ...latestSanitizedPayload.ageWarningMessages,
      ...latestSanitizedPayload.staleMessages
    ];
    if (latestComboResult.status === COMBO_QUOTE_STATUS.NEEDS_ADULT_PROFIT) {
      allAlerts.push('Vui lòng bấm "Cộng lãi" và nhập Lãi người lớn (có thể nhập 0 nếu báo giá gốc) để mở khóa xuất báo giá khách.');
    }
    if (!latestSanitizedPayload.canFinalizeClientQuote && allAlerts.length > 0) {
      alertBox.hidden = false;
      alertBox.replaceChildren();
      for (const msg of allAlerts) alertBox.append(mk('div', msg));
    } else {
      alertBox.hidden = true;
    }

    // Per-person selling breakdown
    ppList.replaceChildren();
    if (latestSanitizedPayload.canFinalizeClientQuote) {
      for (const line of latestSanitizedPayload.perPersonLines) {
        const row = mk('div', undefined, 'tt-combo-pp-row');
        const left = mk('div');
        left.append(mk('strong', `${line.label} (${line.count} khách)`));
        const right = mk(
          'div',
          line.isFreeDisplay
            ? 'Miễn phí'
            : `${line.count} khách x ${line.displayUnitPrice} = ${line.displayLineTotal}`,
          'tt-combo-pp-unit'
        );
        row.append(left, right);
        ppList.append(row);
      }
      grandBar.hidden = false;
      grandVal.textContent = latestSanitizedPayload.displayGrandTotal || formatVndDisplay(latestSanitizedPayload.grandTotal);
    } else {
      grandBar.hidden = true;
      grandVal.textContent = '';
    }

    previewArea.value = renderComboClientText(latestSanitizedPayload);
    copyBtn.disabled = !latestSanitizedPayload.canFinalizeClientQuote;
    pdfBtn.disabled = !latestSanitizedPayload.canFinalizeClientQuote;

    // Re-arm Sales button whenever signature changes from an already-submitted request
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
  renderTransferSection();
  renderFlightSection();
  renderServicesSection();
  renderProfitSection();

  root.append(stayCard, roomsCard, transferCard, flightCard, servicesCard, profitCard, staleBanner, resultCard);
  container.replaceChildren(root);
  recalculate();

  return {
    root,
    recalculate,
    getState: () => structuredClone(state),
    getComboResult: () => latestComboResult,
    getSanitizedPayload: () => latestSanitizedPayload,
    getExpectedPdfFilename: (dateArg = new Date()) => formatQuotePdfFilename(state.hotelName || 'Times Travel', dateArg),
    destroy() {
      pickerInst?.destroy?.();
      container.replaceChildren();
    }
  };
}
