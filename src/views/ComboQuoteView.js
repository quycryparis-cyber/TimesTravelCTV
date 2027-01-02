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
  formatComboDateDdMm,
  formatComboHeaderDateRange,
  formatComboGroupPriceLine,
  summarizeNightlyRateGroups,
  formatProfitCalculationLine,
  computeComboQuote,
  applyManualAllocationOverrides,
  buildAllocationTransparencyReport,
  validateComboAllocationBalance,
  sanitizeClientQuoteDisplayText,
  toSanitizedClientQuotePayload,
  renderComboClientText,
  createComboInputSignature,
  createFlightInputSignature,
  createTransferInputSignature
} from '../ComboEngine.js';
import {
  openQuoteShareSheet,
  issueQuoteCode,
  injectQuoteCodeIntoText,
  isValidBgQuoteCode,
  copyQuoteWithBgCode,
  createQuoteDraftFingerprint,
  createQuoteCodeIdempotencyKey,
  stripPhonesFromQuoteText,
  OFFLINE_COPY_NOTICE,
  BG_CODE_TRACEABILITY_NOTE
} from '../utils/QuoteShareClient.js';
import { mountHotelSearchPicker } from '../utils/HotelSearchPicker.js';
import { mountDateRangePicker, diffCalendarNights } from '../utils/DateRangePicker.js';
import {
  bindVndMoneyInput,
  formatVndDot
} from '../utils/CurrencyMarkupInput.js';
import {
  parseChildAgesAndBirthdates,
  clearChildAgesIfZero,
  CHILD_AGE_INPUT_PLACEHOLDER,
  CHILD_AGE_INPUT_HINT
} from '../utils/ChildAgeBirthdateParser.js';
import {
  openSharedBookingRequestModal,
  normalizeBookingTextNfc
} from './SharedBookingRequestModal.js';
import {
  addServiceToSharedCart,
  resolveServiceCartScopeKey
} from './ServiceCartDrawer.js';

let cachedQuotePdfBuilderPromise = null;
function loadQuotePdfBuilder() {
  if (!cachedQuotePdfBuilderPromise) {
    cachedQuotePdfBuilderPromise = import('./QuotePdfBuilder.js');
  }
  return cachedQuotePdfBuilderPromise;
}

function sanitizePdfFilenamePart(raw) {
  return String(raw || '')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatComboPdfFilename(hotelName, createdAt = new Date(), branding = null) {
  const dt = createdAt instanceof Date ? createdAt : new Date(createdAt || Date.now());
  const vnMs = dt.getTime() + (7 * 3600000);
  const vn = new Date(Number.isFinite(vnMs) ? vnMs : Date.now());
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = String(vn.getUTCFullYear());
  const dash = `${dd}-${mm}-${yyyy}`;
  const isCustom = branding && typeof branding === 'object' && branding.mode === 'custom' && String(branding.brandName || '').trim();
  const cleanHotel = sanitizePdfFilenamePart(hotelName) || 'Dịch vụ';
  if (isCustom) {
    const cleanBrand = sanitizePdfFilenamePart(branding.brandName) || 'Thương hiệu';
    return `Báo giá ${cleanBrand} - ${cleanHotel} - ${dash}.pdf`;
  }
  return `Báo giá Times Travel - ${cleanHotel} - ${dash}.pdf`;
}

const COMBO_STYLE_ID = 'tt-combo-view-styles';
const COMBO_BRANDING_STORAGE_KEY = 'tt_custom_pdf_branding_v1';
export const COMBO_HANDOFF_STORAGE_KEY = 'tt_combo_handoff_v694';

function isFakeDeluxeRoomName(roomName, roomCatalog = []) {
  const norm = String(roomName || '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (norm !== 'deluxe') return false;
  if (!Array.isArray(roomCatalog) || !roomCatalog.length) return false;
  return !roomCatalog.some((c) => String(c?.roomName || '').trim().toLowerCase().includes('deluxe'));
}

function normalizeComboBrandConfig(raw = null) {
  if (!raw || typeof raw !== 'object') {
    return { mode: 'times', brandName: '', logoDataUrl: '', contactFooter: '' };
  }
  const mode = raw.mode === 'custom' ? 'custom' : 'times';
  const brandName = String(raw.brandName || '').trim().slice(0, 120);
  const logoRaw = String(raw.logoDataUrl || '').trim();
  const logoDataUrl = /^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(logoRaw) ? logoRaw : '';
  const contactFooter = String(raw.contactFooter || '').trim().slice(0, 240);
  return { mode, brandName, logoDataUrl, contactFooter };
}

function readComboBrandConfig(initialBranding = null, doc = globalThis.document) {
  if (initialBranding && typeof initialBranding === 'object') {
    return normalizeComboBrandConfig(initialBranding);
  }
  try {
    const ls = doc?.defaultView?.localStorage || globalThis.window?.localStorage || globalThis.localStorage;
    const raw = ls?.getItem(COMBO_BRANDING_STORAGE_KEY);
    if (raw) return normalizeComboBrandConfig(JSON.parse(raw));
  } catch (_) {}
  return normalizeComboBrandConfig(null);
}

function writeComboBrandConfig(branding, doc = globalThis.document) {
  const clean = normalizeComboBrandConfig(branding);
  try {
    const ls = doc?.defaultView?.localStorage || globalThis.window?.localStorage || globalThis.localStorage;
    ls?.setItem(COMBO_BRANDING_STORAGE_KEY, JSON.stringify({
      ...clean,
      updatedAt: new Date().toISOString()
    }));
  } catch (_) {}
  return clean;
}

function resolveComboActorRole(opts = {}, doc = globalThis.document) {
  const explicit = String(
    opts.viewerRole
    || opts.staffRole
    || opts.role
    || opts.authState?.staffRole
    || opts.authState?.role
    || opts.authState?.profile?.staffRole
    || opts.authState?.profile?.role
    || ''
  ).trim().toLowerCase();
  if (explicit === 'sales' || explicit === 'sales_staff') return 'sales';
  if (explicit === 'ctv' || explicit === 'ctv_pilot' || explicit === 'quick_code') return 'ctv';
  try {
    const ss = doc?.defaultView?.sessionStorage || globalThis.window?.sessionStorage || globalThis.sessionStorage;
    const persona = String(ss?.getItem('tt_ops_pilot_persona') || '').trim().toLowerCase();
    if (persona === 'sales' || persona === 'sales_staff') return 'sales';
    if (persona === 'ctv' || persona === 'ctv_pilot') return 'ctv';
  } catch (_) {}
  try {
    const winRole = String(doc?.defaultView?.__ttSessionRole || globalThis.window?.__ttSessionRole || '').trim().toLowerCase();
    if (winRole === 'sales' || winRole === 'sales_staff') return 'sales';
  } catch (_) {}
  return 'ctv';
}

export function writeComboStayHandoff(payload, storage = globalThis?.sessionStorage) {
  if (!payload || typeof payload !== 'object') return false;
  try {
    if (!storage || typeof storage.setItem !== 'function') return false;
    const normalized = {
      hotelId: String(payload.hotelId || payload.hotelPublicId || '').trim(),
      hotelName: String(payload.hotelName || payload.fullHotelName || '').trim(),
      fromDate: String(payload.fromDate || payload.checkIn || payload.ci || '').trim(),
      toDate: String(payload.toDate || payload.checkOut || payload.co || '').trim(),
      rooms: Array.isArray(payload.rooms) ? payload.rooms : (payload.rooms ?? payload.roomCount ?? 1),
      roomCount: payload.roomCount ?? (typeof payload.rooms === 'number' ? payload.rooms : undefined),
      roomName: String(payload.roomName || payload.room || '').trim(),
      programTitle: String(payload.programTitle || payload.programDisplayTitle || '').trim(),
      programDisplayTitle: String(payload.programDisplayTitle || payload.programTitle || '').trim(),
      programId: String(payload.programId || '').trim(),
      market: String(payload.market || '').trim(),
      marketCode: String(payload.marketCode || '').trim(),
      rawMarketLabel: String(payload.rawMarketLabel || '').trim(),
      marketLabel: String(payload.marketLabel || '').trim(),
      adults: payload.adults !== undefined ? Math.max(0, Math.floor(Number(payload.adults) || 0)) : undefined,
      children: payload.children !== undefined ? Math.max(0, Math.floor(Number(payload.children) || 0)) : undefined,
      infants: payload.infants !== undefined ? Math.max(0, Math.floor(Number(payload.infants) || 0)) : undefined,
      childAges: payload.childAges !== undefined ? payload.childAges : undefined,
      childAgesRaw: payload.childAgesRaw !== undefined ? String(payload.childAgesRaw) : undefined,
      roomCost: payload.roomCost !== undefined ? payload.roomCost : undefined,
      stayMarkupPerNight: payload.stayMarkupPerNight !== undefined ? Number(payload.stayMarkupPerNight || 0) : undefined,
      selectedRoomOptions: Array.isArray(payload.selectedRoomOptions) ? payload.selectedRoomOptions : undefined,
      alternativeOptionsMode: payload.alternativeOptionsMode === true ? true : undefined,
      searchedRoomsCount: payload.searchedRoomsCount !== undefined ? Number(payload.searchedRoomsCount) : undefined,
      ts: Date.now()
    };
    storage.setItem(COMBO_HANDOFF_STORAGE_KEY, JSON.stringify(normalized));
    return true;
  } catch (_) {
    return false;
  }
}

export function readComboStayHandoff({
  storage = globalThis?.sessionStorage,
  consume = false,
  maxAgeMs = 30 * 60 * 1000
} = {}) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return null;
    const raw = storage.getItem(COMBO_HANDOFF_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (Number.isFinite(Number(parsed.ts)) && maxAgeMs > 0 && (Date.now() - Number(parsed.ts)) > maxAgeMs) {
      if (consume) {
        try { storage.removeItem(COMBO_HANDOFF_STORAGE_KEY); } catch (_) {}
      }
      return null;
    }
    if (consume) {
      try { storage.removeItem(COMBO_HANDOFF_STORAGE_KEY); } catch (_) {}
    }
    return parsed;
  } catch (_) {
    return null;
  }
}

function pickDefinedFields(src = null) {
  if (!src || typeof src !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(src)) {
    if (v !== undefined && v !== null && v !== '') {
      out[k] = v;
    }
  }
  return out;
}

export function normalizeComboInitialInput(opts = {}, doc = globalThis.document) {
  const stayCtx = pickDefinedFields(opts.stayContext);
  const initState = pickDefinedFields(opts.initialState);
  const initDirect = pickDefinedFields(opts.initial);
  const explicit = { ...stayCtx, ...initState, ...initDirect };

  const hasExplicitStayData = Boolean(
    Object.keys(stayCtx).length > 0
    || Object.keys(initState).length > 0
    || explicit.hotelId || explicit.hotelPublicId
    || explicit.hotelName || explicit.fullHotelName
    || explicit.fromDate || explicit.checkIn || explicit.ci
    || explicit.toDate || explicit.checkOut || explicit.co
    || explicit.roomName || explicit.room
    || explicit.roomCount !== undefined
    || explicit.rooms !== undefined
    || explicit.adults !== undefined
    || (Array.isArray(explicit.selectedRoomOptions) && explicit.selectedRoomOptions.length > 0)
  );

  const storage = opts.sessionStorage || doc?.defaultView?.sessionStorage || globalThis?.sessionStorage;
  const shouldReadStored = !opts.ignoreStoredHandoff && (opts.useStoredHandoff === true || !hasExplicitStayData);
  const stored = shouldReadStored
    ? readComboStayHandoff({ storage, consume: opts.consumeHandoff === true })
    : null;
  const canUseStored = Boolean(stored);

  const merged = canUseStored
    ? { ...pickDefinedFields(stored), ...explicit }
    : { ...explicit };

  if (opts.initial && typeof opts.initial === 'object') {
    for (const k of ['adults', 'children', 'infants', 'roomCount', 'rooms', 'profit', 'flight', 'transfer', 'services', 'profitOpen', 'selectedRoomOptions', 'alternativeOptionsMode', 'searchedRoomsCount', 'senderName', 'senderPhone', 'quoteCode', 'quoteVersion', 'manualRoomCost', 'manualAllocationOverrides']) {
      if (opts.initial[k] !== undefined) merged[k] = opts.initial[k];
    }
  }
  if (opts.initialState && typeof opts.initialState === 'object') {
    for (const k of ['adults', 'children', 'infants', 'roomCount', 'rooms', 'profit', 'flight', 'transfer', 'services', 'profitOpen', 'selectedRoomOptions', 'alternativeOptionsMode', 'searchedRoomsCount']) {
      if (merged[k] === undefined && opts.initialState[k] !== undefined) merged[k] = opts.initialState[k];
    }
  }
  if (opts.stayContext && typeof opts.stayContext === 'object') {
    for (const k of ['adults', 'children', 'infants', 'roomCount', 'rooms', 'selectedRoomOptions', 'alternativeOptionsMode', 'searchedRoomsCount']) {
      if (merged[k] === undefined && opts.stayContext[k] !== undefined) merged[k] = opts.stayContext[k];
    }
  }
  if (canUseStored && stored) {
    for (const k of ['adults', 'children', 'infants', 'roomCount', 'rooms', 'selectedRoomOptions', 'alternativeOptionsMode', 'searchedRoomsCount']) {
      if (merged[k] === undefined && stored[k] !== undefined) merged[k] = stored[k];
    }
  }

  if (!merged.hotelId && merged.hotelPublicId) merged.hotelId = merged.hotelPublicId;
  if (!merged.hotelName && merged.fullHotelName) merged.hotelName = merged.fullHotelName;
  if (!merged.fromDate && (merged.checkIn || merged.ci)) merged.fromDate = merged.checkIn || merged.ci;
  if (!merged.toDate && (merged.checkOut || merged.co)) merged.toDate = merged.checkOut || merged.co;
  if (!merged.roomName && merged.room) merged.roomName = merged.room;
  if (merged.infants === undefined && merged.infantCount !== undefined) merged.infants = merged.infantCount;
  if (merged.childAges === undefined && merged.childrenAges !== undefined) merged.childAges = merged.childrenAges;
  if (!merged.childAgesRaw && merged.childAges !== undefined) {
    merged.childAgesRaw = Array.isArray(merged.childAges)
      ? merged.childAges.map((v) => String(v ?? '').trim()).filter(Boolean).join(', ')
      : String(merged.childAges || '');
  }

  const inheritedFromStay = Boolean(
    canUseStored
    || Object.keys(stayCtx).length > 0
    || Object.keys(initState).length > 0
    || opts.initial?.inheritedFromStay === true
  );
  const roomNameFromCache = Boolean(canUseStored && stored?.roomName && !explicit.roomName && !explicit.room);
  return { merged, inheritedFromStay, roomNameFromCache };
}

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
.tt-combo-profit-summary {
  background: #EDF4F0;
  border: 1px solid #C8DDD3;
  border-radius: 9px;
  padding: 9px 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.84rem;
  color: #163A32;
}
.tt-combo-profit-summary-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
}
.tt-combo-profit-summary-val {
  font-size: 0.96rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  color: #163A32;
}
.tt-combo-profit-summary-groups {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
  font-size: 0.8rem;
  color: #2D4A40;
}
.tt-combo-inherited-pill {
  display: inline-flex;
  align-items: center;
  padding: 3px 9px;
  border-radius: 999px;
  background: #E8F3EE;
  border: 1px solid #BDD6CA;
  color: #163A32;
  font-size: 0.76rem;
  font-weight: 700;
}
.tt-combo-alloc-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.86rem;
  font-variant-numeric: tabular-nums;
}
.tt-combo-alloc-table th,
.tt-combo-alloc-table td {
  padding: 8px 10px;
  border-bottom: 1px solid #E1EAE5;
  text-align: left;
  vertical-align: middle;
}
.tt-combo-alloc-table thead th {
  background: #EDF4F0;
  color: #163A32;
  font-size: 0.78rem;
  font-weight: 750;
  letter-spacing: 0.02em;
}
.tt-combo-alloc-table th.is-num,
.tt-combo-alloc-table td.is-num {
  text-align: right;
  white-space: nowrap;
}
.tt-combo-alloc-table tfoot td {
  border-top: 1.5px solid #BBD0C7;
  border-bottom: 0;
  background: #F4F8F6;
  font-weight: 800;
  color: #163A32;
}
.tt-combo-alloc-transparency {
  font-size: 0.81rem;
  color: #2F4D43;
  line-height: 1.4;
}
.tt-combo-alloc-editor {
  background: #F7FAF8;
  border: 1.5px solid #BBD0C7;
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.tt-combo-alloc-editor[hidden] {
  display: none;
}
.tt-combo-alloc-editor-row {
  display: grid;
  grid-template-columns: 1.2fr 1fr 0.8fr;
  gap: 8px;
  align-items: center;
  padding: 7px 9px;
  border-radius: 8px;
  background: #FFFFFF;
  border: 1px solid #DCE7E1;
  font-size: 0.85rem;
}
.tt-combo-alloc-diff {
  padding: 8px 11px;
  border-radius: 8px;
  font-size: 0.83rem;
  font-weight: 600;
}
.tt-combo-alloc-diff.is-ok {
  background: #E8F5EE;
  border: 1px solid #B5DBC7;
  color: #0F5132;
}
.tt-combo-alloc-diff.is-err {
  background: #FFF4F2;
  border: 1px solid #EAC1B8;
  color: #8F2516;
}
.tt-combo-preview-code-wrap {
  margin-top: 6px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
}
.tt-combo-preview-code-wrap[hidden] {
  display: none;
}
.tt-combo-preview-code-note {
  font-size: 0.78rem;
  font-weight: 400;
  color: #3E5A50;
}
.tt-combo-profit-panel .tt-cmi-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 5px;
}
.tt-combo-profit-panel .tt-cmi-preset-chip {
  min-height: 28px;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid #C3D5CC;
  background: #FFFFFF;
  color: #163A32;
  font: inherit;
  font-size: 0.76rem;
  font-weight: 600;
  cursor: pointer;
}
.tt-combo-profit-panel .tt-cmi-preset-chip.is-active {
  background: #163A32;
  border-color: #163A32;
  color: #FFFFFF;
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
.tt-combo-preview-card {
  background: #FFFFFF;
  border: 1px solid #D5E2DC;
  border-radius: 10px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tt-combo-preview-head {
  border-bottom: 1px solid #E3ECE7;
  padding-bottom: 8px;
}
.tt-combo-preview-title {
  margin: 0;
  font-size: 0.94rem;
  font-weight: 800;
  letter-spacing: 0.03em;
  color: #163A32;
}
.tt-combo-preview-sub {
  margin: 3px 0 0;
  font-size: 0.88rem;
  font-weight: 600;
  color: #2B453C;
}
.tt-combo-preview-code {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  background: #E8F2EE;
  border: 1px solid #BCD4CA;
  color: #163A32;
  font-size: 0.78rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.02em;
}
.tt-combo-preview-code[hidden] {
  display: none;
}
.tt-combo-preview-intro {
  margin: 2px 0 0;
  font-size: 0.88rem;
  font-weight: 400;
  color: #1E322B;
}
.tt-combo-preview-bullets {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 0.88rem;
  color: #1E322B;
}
.tt-combo-preview-leg {
  padding-left: 14px;
  font-size: 0.85rem;
  color: #344E45;
}
.tt-combo-preview-foot {
  border-top: 1px solid #E3ECE7;
  padding-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 0.84rem;
  color: #3C544B;
}
.tt-combo-preview-contact {
  font-weight: 700;
  color: #163A32;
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
.tt-combo-pp-lbl {
  font-weight: 500;
  color: #1D3029;
}
.tt-combo-pp-unit {
  font-size: 1rem;
  font-weight: 700;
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
.tt-combo-actions-3 {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  align-items: stretch;
  width: 100%;
}
.tt-combo-actions-3 > button {
  min-height: 44px;
  height: 100%;
  width: 100%;
  padding: 8px 10px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  white-space: normal;
  line-height: 1.25;
  font-size: 0.88rem;
  box-sizing: border-box;
}
.tt-combo-actions-secondary {
  margin-top: 2px;
}
.tt-combo-confirm-btn {
  background: #7A1638;
  border-color: #7A1638;
  color: #FFFFFF;
}
.tt-combo-confirm-panel {
  background: #FFF9F5;
  border: 1.5px solid #D9B7C2;
  border-radius: 10px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: #2B1F24;
  font-size: 0.86rem;
}
.tt-combo-confirm-panel[hidden] {
  display: none;
}
.tt-combo-confirm-panel-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.tt-combo-alloc-banner {
  background: #FFF9E6;
  border: 1px solid #E6C767;
  border-left: 4px solid #C88A08;
  border-radius: 10px;
  padding: 10px 13px;
  color: #5E4004;
  font-size: 0.85rem;
  font-weight: 600;
  line-height: 1.45;
}
.tt-combo-alloc-banner[hidden] {
  display: none;
}
.tt-combo-room-invalid-banner {
  background: #FFF4F2;
  border: 1px solid #EAC1B8;
  border-left: 4px solid #A83825;
  border-radius: 8px;
  padding: 8px 11px;
  color: #702014;
  font-size: 0.83rem;
  font-weight: 600;
  line-height: 1.4;
}
.tt-combo-room-invalid-banner[hidden] {
  display: none;
}
.tt-combo-room-prog-tag {
  font-size: 0.78rem;
  color: #466056;
  font-weight: 600;
}
.tt-room-main-label {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  flex-wrap: nowrap;
  white-space: nowrap;
  min-width: 0;
}
.tt-label-hint {
  font-size: 0.76em;
  font-weight: 500;
  color: #6B7280;
  white-space: nowrap;
}
.tt-combo-actions-secondary button[data-combo-save-quote="1"] {
  order: 1;
}
.tt-combo-actions-secondary button[data-combo-export-pdf="1"] {
  order: 2;
}
.tt-combo-actions-secondary button[data-combo-confirm-booking-sales="1"] {
  order: 3;
}
.tt-combo-confirm-panel-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
@media (max-width: 680px) {
  .tt-combo-grid-2,
  .tt-combo-grid-3,
  .tt-combo-grid-4,
  .tt-combo-child-row {
    grid-template-columns: 1fr;
  }
  .tt-combo-actions-3 {
    gap: 6px;
  }
  .tt-combo-actions-3 > button {
    padding: 8px 6px;
    font-size: 0.83rem;
  }
}
/* T28-M03: Approved Mobile (IMG_04) & Desktop 2-Column (IMG_05) Combo Layout */
.tt-combo-wrap input[type="number"] {
  -moz-appearance: textfield;
  appearance: textfield;
}
.tt-combo-wrap input[type="number"]::-webkit-inner-spin-button,
.tt-combo-wrap input[type="number"]::-webkit-outer-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
.tt-combo-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) minmax(300px, 0.95fr);
  gap: 18px;
  align-items: start;
}
.tt-combo-main-col {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}
.tt-combo-side-col {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
  position: sticky;
  top: 12px;
}
.tt-combo-step-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.tt-combo-step-num {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  background: #163A32;
  color: #FFFFFF;
  font-size: 0.78rem;
  font-weight: 800;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.tt-combo-k1-top {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  align-items: end;
}
.tt-combo-pax-4 {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}
.tt-combo-pax-4 .tt-combo-field {
  font-size: 0.78rem;
  color: #526760;
}
.tt-combo-pax-4 input {
  text-align: center;
  padding: 7px 6px;
  font-weight: 700;
  background: #F6F8F7;
  border-color: #DCE4E0;
}
.tt-combo-te-wrap {
  display: flex;
  align-items: center;
  gap: 3px;
}
.tt-combo-te-plus {
  min-width: 26px;
  min-height: 36px;
  padding: 0 5px;
  border: 1px solid #C5D3CC;
  border-radius: 8px;
  background: #EDF4F1;
  color: #163A32;
  font: inherit;
  font-weight: 800;
  cursor: pointer;
  flex-shrink: 0;
}
.tt-combo-child-inline {
  background: #F7FAF8;
  border: 1px solid #DCE7E1;
  border-radius: 9px;
  padding: 9px 11px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tt-combo-child-inline-row {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  flex-wrap: wrap;
}
.tt-combo-child-inline-row > label {
  flex: 1 1 220px;
}
.tt-combo-svc-colhead {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 7px 12px;
  border-radius: 9px;
  background: #EDF4F0;
  color: #2B453C;
  font-size: 0.78rem;
  font-weight: 700;
}
.tt-combo-svc-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.tt-combo-svc-item {
  background: #FFFFFF;
  border: 1px solid #E1EAE5;
  border-radius: 12px;
  padding: 12px 13px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.tt-combo-svc-item.is-disabled {
  opacity: 0.65;
  background: #F4F5F6;
}
.tt-combo-svc-direct-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(200px, 0.9fr);
  gap: 10px 14px;
  align-items: start;
}
.tt-combo-svc-left-col {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}
.tt-combo-svc-right-col {
  display: flex;
  flex-direction: column;
  gap: 5px;
  align-items: stretch;
  min-width: 0;
}
.tt-combo-svc-head-line {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.tt-combo-svc-head-left {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  min-width: 0;
  flex: 1 1 auto;
}
.tt-combo-svc-ico {
  width: 32px;
  height: 32px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 0.72rem;
  font-weight: 800;
  letter-spacing: 0.03em;
  flex-shrink: 0;
}
.tt-combo-svc-ico.is-ks { background: #E6F2EC; color: #163A32; }
.tt-combo-svc-ico.is-mb { background: #E8F0FA; color: #1D4E89; }
.tt-combo-svc-ico.is-xe { background: #FBF1E3; color: #8A520B; }
.tt-combo-svc-ico.is-ve { background: #F4EBF3; color: #7A1638; }
.tt-combo-svc-info {
  min-width: 0;
  flex: 1 1 auto;
}
.tt-combo-svc-title {
  font-size: 0.94rem;
  font-weight: 800;
  color: #162621;
  line-height: 1.28;
}
.tt-combo-svc-sub {
  font-size: 0.78rem;
  color: #5A6F67;
  line-height: 1.35;
  margin-top: 2px;
}
.tt-combo-svc-del-btn {
  width: 28px;
  height: 28px;
  min-width: 28px;
  min-height: 28px;
  padding: 0;
  border-radius: 7px;
  border: 0;
  background: transparent;
  color: #B42318;
  font: inherit;
  font-size: 1.1rem;
  font-weight: 800;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.tt-combo-svc-del-btn:hover {
  background: #FFF1F0;
}
.tt-combo-svc-room-bar {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 84px;
  gap: 8px;
  align-items: end;
}
.tt-combo-price-lbl {
  font-size: 0.78rem;
  font-weight: 600;
  color: #5A6F67;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
}
.tt-combo-price-box {
  width: 100%;
  min-height: 40px;
  padding: 7px 11px;
  border: 1px solid #D5E0DA;
  border-radius: 9px;
  background: #F4F7F5;
  color: #14241F;
  font: inherit;
  font-size: 0.96rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  text-align: right;
  box-sizing: border-box;
}
.tt-combo-price-box:focus {
  outline: 2px solid #163A32;
  background: #FFFFFF;
}
.tt-combo-price-box.is-missing {
  border-color: #C2402C;
  background: #FFF7F5;
}
.tt-combo-formula-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
  font-size: 0.84rem;
  color: #3E554D;
  font-variant-numeric: tabular-nums;
  padding-top: 2px;
}
.tt-combo-formula-expr {
  color: #4D625A;
  font-weight: 600;
}
.tt-combo-formula-total {
  font-size: 0.96rem;
  font-weight: 800;
  color: #162621;
  white-space: nowrap;
}
.tt-combo-formula-total.is-missing {
  color: #9E2A1A;
  font-size: 0.78rem;
  padding: 2px 8px;
  border-radius: 999px;
  background: #FCEAE7;
  border: 1px solid #E8B5AC;
}
.tt-combo-nightly-tiers {
  font-size: 0.76rem;
  color: #2B453C;
  background: #F3F8F5;
  border: 1px solid #D6E4DD;
  border-radius: 7px;
  padding: 5px 8px;
  line-height: 1.4;
  font-variant-numeric: tabular-nums;
}
.tt-combo-ks-footer-links {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding-top: 4px;
  border-top: 1px dashed #E5EDE9;
}
.tt-combo-inline-link-btn {
  border: 0;
  background: transparent;
  padding: 4px 2px;
  color: #163A32;
  font: inherit;
  font-size: 0.82rem;
  font-weight: 750;
  cursor: pointer;
}
.tt-combo-inline-link-btn:hover {
  text-decoration: underline;
}
.tt-combo-flight-legs {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tt-combo-flight-leg-row {
  display: grid;
  grid-template-columns: 50px minmax(0, 1fr) auto;
  gap: 6px;
  align-items: center;
}
.tt-combo-flight-leg-date {
  font-size: 0.78rem;
  font-weight: 700;
  color: #4D625A;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.tt-combo-flight-leg-pill {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 6px;
  align-items: center;
  background: #F5F7F6;
  border: 1px solid #DCE4E0;
  border-radius: 9px;
  padding: 4px 8px;
}
.tt-combo-flight-leg-pill input {
  border: 0;
  background: transparent;
  min-height: 28px;
  padding: 2px 4px;
  font: inherit;
  font-size: 0.84rem;
  font-weight: 700;
  color: #162621;
  min-width: 0;
}
.tt-combo-flight-leg-pill input:focus {
  outline: none;
}
.tt-combo-flight-time-pair {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}
.tt-combo-flight-time-pair input {
  width: 68px;
  text-align: center;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: #354C44;
  border: 1px solid #DCE4E0;
  border-radius: 6px;
  background: #FFFFFF;
  min-height: 26px;
  padding: 2px 3px;
  font-size: 0.78rem;
}
.tt-combo-flight-head-ctrl {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.tt-combo-flight-trip-select {
  min-height: 28px;
  padding: 2px 8px;
  border: 1px solid #CBD7D1;
  border-radius: 999px;
  background: #F4F8F6;
  color: #163A32;
  font: inherit;
  font-size: 0.78rem;
  font-weight: 700;
}
.tt-combo-surcharge-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px dashed #E1EAE5;
}
.tt-combo-surcharge-row {
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) minmax(105px, 0.9fr) 54px auto;
  gap: 6px;
  align-items: center;
}
.tt-combo-surcharge-row input {
  min-height: 34px;
  padding: 4px 8px;
  border: 1px solid #C5D3CC;
  border-radius: 7px;
  font: inherit;
  font-size: 0.82rem;
  box-sizing: border-box;
  width: 100%;
}
.tt-combo-svc-subtotal-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 10px;
  padding-top: 10px;
  margin-top: 2px;
  border-top: 1px solid #E2EAE6;
  font-size: 0.92rem;
  color: #2B453C;
}
.tt-combo-svc-subtotal-val {
  font-size: 1.08rem;
  font-weight: 800;
  color: #162621;
  font-variant-numeric: tabular-nums;
}
.tt-combo-add-bar {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}
.tt-combo-add-bar > button {
  min-height: 38px;
  padding: 6px 8px;
  font-size: 0.82rem;
  font-weight: 700;
  background: #F1F5F3;
  border: 1px solid #DCE6E1;
  color: #163A32;
  border-radius: 10px;
}
.tt-combo-k3-title-btn {
  border: 0;
  background: transparent;
  padding: 0;
  margin: 0;
  font: inherit;
  font-size: 0.98rem;
  font-weight: 800;
  color: #162621;
  cursor: pointer;
}
.tt-combo-profit-panel {
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.tt-combo-profit-3col {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.tt-combo-profit-cell {
  display: flex;
  flex-direction: column;
  gap: 4px;
  cursor: pointer;
  min-width: 0;
}
.tt-combo-profit-cell-lbl {
  font-size: 0.78rem;
  font-weight: 700;
  color: #526760;
}
.tt-combo-profit-input {
  width: 100%;
  min-height: 40px;
  padding: 7px 6px;
  border: 1.5px solid #E5CFD7;
  border-radius: 10px;
  background: #FBF2F5;
  color: #162621;
  font: inherit;
  font-size: 0.9rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  text-align: center;
  box-sizing: border-box;
}
.tt-combo-profit-cell.is-active-target .tt-combo-profit-input {
  border-color: #163A32;
  box-shadow: 0 0 0 2px rgba(22, 58, 50, 0.14);
}
.tt-combo-profit-presets {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 5px;
  align-items: center;
}
.tt-combo-profit-preset-chip {
  min-height: 32px;
  padding: 4px 2px;
  border-radius: 999px;
  border: 1px solid #DCE4E0;
  background: #F4F7F5;
  color: #163A32;
  font: inherit;
  font-size: 0.76rem;
  font-weight: 750;
  cursor: pointer;
  text-align: center;
  white-space: nowrap;
}
.tt-combo-profit-preset-chip.is-active {
  background: #163A32;
  border-color: #163A32;
  color: #FFFFFF;
}
.tt-combo-profit-formula {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 8px;
  font-size: 0.84rem;
  color: #526760;
  font-variant-numeric: tabular-nums;
  padding-top: 2px;
}
.tt-combo-profit-formula-val {
  font-size: 0.96rem;
  font-weight: 800;
  color: #162621;
  white-space: nowrap;
}
.tt-combo-summary-card {
  background: #FFFFFF;
  border: 1px solid #D8E3DD;
  border-radius: 14px;
  padding: 15px;
  display: flex;
  flex-direction: column;
  gap: 11px;
}
.tt-combo-price-rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tt-combo-price-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 10px;
  background: #EEF5F1;
  color: #162621;
  font-size: 0.88rem;
  font-variant-numeric: tabular-nums;
}
.tt-combo-price-row-lbl {
  font-weight: 700;
  color: #233831;
}
.tt-combo-price-row-val {
  font-size: 0.98rem;
  font-weight: 800;
  color: #162621;
  white-space: nowrap;
}
.tt-combo-grand-bar {
  background: #163A32;
  color: #FFFFFF;
  border-radius: 12px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.tt-combo-grand-bar-top {
  font-size: 0.74rem;
  font-weight: 800;
  letter-spacing: 0.05em;
  opacity: 0.88;
  text-transform: uppercase;
}
.tt-combo-grand-val {
  font-size: 1.56rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  text-align: right;
  line-height: 1.15;
}
.tt-combo-panel-actions-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.tt-combo-panel-actions-2 > button {
  min-height: 46px;
  padding: 9px 12px;
  font-size: 0.9rem;
  font-weight: 750;
  border-radius: 11px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  line-height: 1.25;
}
.tt-combo-confirm-btn {
  background: #A63A64;
  border-color: #A63A64;
  color: #FFFFFF;
}
.tt-combo-mobile-bar {
  display: none;
}
.tt-combo-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
dialog.tt-combo-preview-modal:not([open]) {
  display: none;
}
dialog.tt-combo-preview-modal[open] {
  width: min(680px, 96vw);
  max-height: 92dvh;
  border: 1px solid #D4E1DB;
  border-radius: 16px;
  padding: 0;
  background: #FFFFFF;
  color: #162621;
  box-shadow: 0 24px 64px rgba(15, 36, 30, 0.28);
  overflow: hidden;
  margin: auto;
}
dialog.tt-combo-preview-modal::backdrop {
  background: rgba(15, 32, 27, 0.56);
}
.tt-combo-preview-shell {
  display: flex;
  flex-direction: column;
  max-height: 92dvh;
}
.tt-combo-preview-modal-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  padding: 13px 18px;
  border-bottom: 1px solid #E1EAE5;
  background: #F6FAF8;
}
.tt-combo-preview-modal-head h3 {
  margin: 0;
  font-size: 1rem;
  font-weight: 800;
  color: #163A32;
}
.tt-combo-preview-modal-body {
  padding: 14px 18px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.tt-combo-preview-brand-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid #E3ECE7;
}
.tt-combo-preview-brand-logo {
  max-height: 36px;
  max-width: 140px;
  width: auto;
  height: auto;
  object-fit: contain;
}
.tt-combo-preview-brand-name {
  font-size: 0.92rem;
  font-weight: 800;
  color: #163A32;
  letter-spacing: 0.03em;
}
.tt-combo-preview-actions-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 12px 18px;
  border-top: 1px solid #E1EAE5;
  background: #FAFCFB;
}
.tt-combo-preview-actions-bar > button {
  min-height: 42px;
  flex: 1 1 130px;
  font-size: 0.84rem;
  font-weight: 700;
}
body.tt-has-bottom-bar #tt-ve-fab {
  bottom: calc(86px + env(safe-area-inset-bottom, 0px)) !important;
}
@media (max-width: 959px) {
  .tt-combo-wrap {
    overflow-anchor: auto;
  }
  .tt-combo-wrap .tt-combo-field-label-row {
    min-height: 22px;
  }
  .tt-combo-wrap input,
  .tt-combo-wrap select,
  .tt-combo-wrap textarea,
  .tt-combo-wrap .tt-combo-price-box,
  .tt-combo-wrap .tt-combo-profit-input,
  .tt-combo-wrap .tt-cmi-input,
  .tt-combo-wrap .tt-combo-field input,
  .tt-combo-wrap .tt-combo-surcharge-row input,
  .tt-combo-wrap .tt-combo-alloc-editor-row input,
  .tt-combo-wrap input[inputmode="numeric"],
  .tt-combo-wrap input[data-tt-vnd-input="1"] {
    font-size: 16px !important;
  }
  .tt-combo-layout {
    grid-template-columns: 1fr;
    padding-bottom: 92px;
  }
  .tt-combo-side-col {
    position: static;
  }
  .tt-combo-k1-top {
    grid-template-columns: 1fr;
  }
  .tt-combo-svc-colhead {
    display: none;
  }
  .tt-combo-svc-direct-grid {
    grid-template-columns: 1fr;
  }
  .tt-combo-wrap .tt-combo-mobile-bar {
    display: flex;
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 99990;
    background: #FFFFFF;
    color: #162621;
    border-top: 1px solid #D8E3DD;
    box-shadow: 0 -8px 24px rgba(15, 36, 30, 0.12);
    padding: 9px 14px calc(9px + env(safe-area-inset-bottom, 0px));
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    box-sizing: border-box;
  }
  .tt-combo-mobile-bar-total {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .tt-combo-mobile-bar-eyebrow {
    font-size: 0.68rem;
    font-weight: 800;
    letter-spacing: 0.04em;
    color: #4D625A;
    text-transform: uppercase;
  }
  .tt-combo-mobile-bar-val {
    font-size: 1.12rem;
    font-weight: 800;
    color: #162621;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .tt-combo-mobile-bar-btns {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    flex-shrink: 0;
  }
  .tt-combo-mobile-bar-btns > button {
    min-height: 42px;
    padding: 7px 13px;
    font-size: 0.84rem;
    font-weight: 750;
    border-radius: 10px;
    white-space: nowrap;
  }
  .tt-combo-summary-card .tt-combo-grand-bar,
  .tt-combo-summary-card .tt-combo-panel-actions-2 {
    display: none;
  }
}
@media (max-width: 520px) {
  .tt-combo-add-bar {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .tt-combo-profit-presets {
    gap: 4px;
  }
  .tt-combo-profit-preset-chip {
    font-size: 0.72rem;
    padding: 4px 1px;
  }
  .tt-combo-flight-leg-row {
    grid-template-columns: 44px minmax(0, 1fr);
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

function normRoomCmp(s) {
  return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function extractRoomCatalogFromDetail(detail) {
  const out = [];
  const seenKeys = new Set();
  const isNonRoomProg = PricingMod.isNonRoomProgram || (() => false);
  const isNonRoomRow = PricingMod.isNonRoomRowName || (() => false);
  for (const p of (detail?.programs || [])) {
    if (!p || p.expired === true || isNonRoomProg(p)) continue;
    const progTitle = publicText(p.title);
    const progId = String(p.id || '').trim();
    for (const tbl of (p.prices || [])) {
      const mergedRows = typeof PricingMod.mergeSplitWeekdayRoomRows === 'function'
        ? PricingMod.mergeSplitWeekdayRoomRows(tbl?.rows || [])
        : (tbl?.rows || []);
      const expandedRows = typeof PricingMod.expandMixedMarketRoomRows === 'function'
        ? PricingMod.expandMixedMarketRoomRows(mergedRows, { program: p, tableTitle: tbl?.title || tbl?.label || '' })
        : mergedRows;
      for (const r of expandedRows) {
        const rn = publicText(r?.room);
        if (!rn || isNonRoomRow(rn)) continue;
        const validRates = (r.rates || []).filter((x) => x && Number.isSafeInteger(x.amount) && x.amount >= 250000);
        const hasStopSell = (r.rates || []).some((x) => x && (x.stopSell === true || x.cellStatus === 'STOP_SELL'));
        if (!validRates.length && !hasStopSell) continue;
        const market = String(r.market || p.market || '').trim().toLowerCase();
        const marketCode = String(r.marketCode || market || '').trim().toLowerCase();
        const rawMarketLabel = String(r.rawMarketLabel || '').trim();
        const marketLabel = String(
          r.marketLabel
          || (typeof PricingMod.resolveMarketTagLabel === 'function' ? PricingMod.resolveMarketTagLabel(market) : '')
        ).trim();
        const programDisplayTitle = String(
          r.programDisplayTitle
          || (typeof PricingMod.formatProgramTitleWithMarket === 'function'
            ? PricingMod.formatProgramTitleWithMarket(progTitle, rawMarketLabel, '')
            : progTitle)
        ).trim() || progTitle;
        const catalogKey = `${progId || progTitle}::${rn}${marketCode ? `::${marketCode}` : ''}`;
        if (seenKeys.has(catalogKey)) continue;
        seenKeys.add(catalogKey);
        out.push({
          key: catalogKey,
          optionKey: `${detail?.id || ''}::${progId || progTitle}::${rn}${marketCode ? `::${marketCode}` : ''}`,
          roomName: rn,
          programTitle: progTitle,
          programDisplayTitle,
          programId: progId,
          programKind: p.kind || '',
          market,
          marketCode,
          rawMarketLabel,
          marketLabel,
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
  // If multiple markets exist in the catalog, ensure every option's programDisplayTitle carries its File Chuẩn market label
  const marketCodes = new Set(out.map((c) => c.marketCode || c.market).filter(Boolean));
  if (marketCodes.size > 1 && typeof PricingMod.formatProgramTitleWithMarket === 'function') {
    for (const c of out) {
      const mktText = c.rawMarketLabel || c.marketLabel || '';
      if (mktText) {
        c.programDisplayTitle = PricingMod.formatProgramTitleWithMarket(c.programTitle, mktText);
      }
    }
  }
  return out;
}

function findCatalogCandidatesForRoom(roomCatalog, roomEntry) {
  if (!Array.isArray(roomCatalog) || !roomCatalog.length) return [];
  if (roomEntry.catalogKey) {
    const exactKey = roomCatalog.filter((c) => c.key === roomEntry.catalogKey);
    if (exactKey.length) return exactKey;
  }
  const targetRoom = normRoomCmp(roomEntry.roomName);
  const targetProgId = normRoomCmp(roomEntry.programId);
  const targetProgTitle = normRoomCmp(roomEntry.programDisplayTitle || roomEntry.programTitle);
  const targetMarketCode = normRoomCmp(roomEntry.marketCode || roomEntry.market);

  if (targetProgId || targetProgTitle || targetMarketCode) {
    const exactMarketProg = roomCatalog.filter((c) => {
      if (normRoomCmp(c.roomName) !== targetRoom) return false;
      const mktOk = !targetMarketCode || normRoomCmp(c.marketCode || c.market) === targetMarketCode;
      if (!mktOk) return false;
      if (targetProgId && normRoomCmp(c.programId) === targetProgId) return true;
      if (targetProgTitle && (normRoomCmp(c.programDisplayTitle) === targetProgTitle || normRoomCmp(c.programTitle) === targetProgTitle)) return true;
      return Boolean(targetMarketCode && !targetProgId && !targetProgTitle);
    });
    if (exactMarketProg.length) return exactMarketProg;
  }
  return roomCatalog.filter((c) => normRoomCmp(c.roomName) === targetRoom);
}

function autoEvaluateRoomCost(roomCatalog, roomEntry, fromDate, toDate, detail, totalRoomsCount = 1) {
  const nights = calcComboNights(fromDate, toDate);
  if (nights <= 0 || !roomCatalog.length) return null;
  const resolveStay = PricingMod.resolveRoomRatesForStay;
  if (typeof resolveStay !== 'function') return null;

  const candidates = findCatalogCandidatesForRoom(roomCatalog, roomEntry);
  if (!candidates.length) {
    return {
      cost: null,
      unitCost: null,
      status: 'ROOM_NOT_FOUND',
      invalidReason: `Hạng phòng "${roomEntry.roomName}" không còn khả dụng cho khách sạn / kỳ lưu trú hiện tại — vui lòng chọn lại.`,
      matchedOption: null
    };
  }

  const entryRoomsCount = Math.max(1, Math.floor(Number(roomEntry.roomsCount || 1)));
  const effectiveGroupRooms = Math.max(entryRoomsCount, Math.floor(Number(totalRoomsCount || 1)));
  const childList = Array.isArray(roomEntry.children) ? roomEntry.children : [];
  const rawChildAges = childList.map((c) => (c?.age !== undefined && c?.age !== null ? String(c.age) : ''));
  let sawBlackout = null;
  let sawStopSale = null;

  for (const cand of candidates) {
    const res = resolveStay(cand.rates, fromDate, toDate, {
      detail,
      program: cand.prog,
      roomRow: cand.row,
      roomName: cand.roomName,
      programTitle: cand.programTitle,
      programKind: cand.programKind,
      expired: cand.expired,
      stayPeriod: detail?.stayPeriod,
      isVilla: cand.isVilla,
      rooms: effectiveGroupRooms,
      adults: roomEntry.adults,
      market: cand.market || '',
      marketCode: cand.marketCode || ''
    });
    if (res && (res.status === 'STOP_SALE' || res.stopSaleBlocked)) {
      const ssNights = Array.isArray(res.stopSaleNights) && res.stopSaleNights.length ? ` (${res.stopSaleNights.join(', ')})` : '';
      sawStopSale = {
        cost: null,
        unitCost: null,
        status: 'STOP_SALE',
        stopSaleBlocked: true,
        stopSaleNights: res.stopSaleNights || [],
        invalidReason: `Hạng phòng "${roomEntry.roomName}" đang Dừng bán (Stop Sale)${ssNights}${res.stopSaleReason ? ` — ${res.stopSaleReason}` : ''}. Không thể chốt hay sao chép — vui lòng liên hệ Sales hoặc chọn hạng khác.`,
        matchedOption: cand
      };
      continue;
    }
    if (res && res.status === 'BLACKOUT_DATES') {
      sawBlackout = {
        cost: null,
        unitCost: null,
        status: 'BLACKOUT_DATES',
        blackoutNights: res.blackoutNights || [],
        invalidReason: `Hạng phòng "${roomEntry.roomName}" có đêm nằm trong giai đoạn loại trừ (blackout) — vui lòng chọn lại hạng phòng hoặc đổi ngày.`,
        matchedOption: cand
      };
      continue;
    }
    if (res && res.status === 'EXACT' && res.baseTotalPerRoom > 0) {
      if (typeof PricingMod.evaluateFitRoomLimit === 'function') {
        const fit = PricingMod.evaluateFitRoomLimit({ program: cand.prog, rooms: effectiveGroupRooms });
        if (fit && fit.exceeded) {
          return {
            cost: null,
            unitCost: null,
            status: 'FIT_LIMIT_EXCEEDED',
            message: fit.message,
            invalidReason: fit.message,
            matchedOption: cand
          };
        }
      }
      if (typeof PricingMod.evaluateOccupancyForStay === 'function') {
        const occ = PricingMod.evaluateOccupancyForStay({
          roomRow: cand.row,
          roomName: cand.roomName,
          program: cand.prog,
          detail,
          rooms: entryRoomsCount,
          adults: roomEntry.adults,
          children: childList.length
        });
        if (occ && occ.status === 'CAPACITY_EXCEEDED') {
          return {
            cost: null,
            unitCost: null,
            status: 'CAPACITY_EXCEEDED',
            message: occ.message,
            invalidReason: occ.message || `Hạng phòng "${roomEntry.roomName}" vượt quá sức chứa khách — vui lòng chọn lại hạng phòng hoặc tăng số phòng.`,
            matchedOption: cand
          };
        }
      }
      let perRoomTotal = res.baseTotalPerRoom;
      let total = perRoomTotal * entryRoomsCount;
      let galaNotes = [];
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
            rooms: entryRoomsCount,
            adults: roomEntry.adults,
            children: childList.length,
            rawChildAges
          });
          if (sur && Array.isArray(sur.galaNotes) && sur.galaNotes.length) {
            galaNotes = sur.galaNotes;
          }
          if (
            sur
            && (sur.status === 'UNCONFIRMED_MANDATORY' || sur.hasUnconfirmedMandatory)
          ) {
            return {
              cost: null,
              unitCost: null,
              status: 'UNCONFIRMED_MANDATORY',
              invalidReason: `Hạng phòng "${roomEntry.roomName}" có phụ thu Lễ/Tết bắt buộc cần Sales xác nhận.`,
              matchedOption: cand,
              galaNotes
            };
          }
          if (sur && Number.isSafeInteger(sur.mandatoryTotal) && sur.mandatoryTotal > 0) {
            total += sur.mandatoryTotal;
            perRoomTotal = Math.round(total / entryRoomsCount);
          }
        } catch (_) {}
      }
      const extractedNightly = Array.isArray(res.nights)
        ? res.nights
          .map((n) => ({
            date: String(n?.date || ''),
            rate: parseVndInteger(n?.amount ?? n?.baseAmount ?? n?.rate ?? n?.price)
          }))
          .filter((n) => n.rate !== null && n.rate > 0)
        : [];
      return {
        cost: total,
        unitCost: perRoomTotal,
        nightlyRates: extractedNightly,
        status: 'READY',
        invalidReason: '',
        matchedOption: cand,
        galaNotes
      };
    }
  }
  if (sawStopSale) return sawStopSale;
  if (sawBlackout) return sawBlackout;
  return {
    cost: null,
    unitCost: null,
    status: 'MISSING',
    invalidReason: `Hạng phòng "${roomEntry.roomName}" chưa có giá hợp lệ cho kỳ lưu trú đã chọn — vui lòng chọn lại hoặc nhập giá phòng.`,
    matchedOption: candidates[0] || null
  };
}

function formatComboGalaNoteLine(note) {
  if (!note) return '';
  if (typeof note === 'string') return note.trim();
  const explicit = String(note.noteText || '').trim();
  if (explicit) return explicit;
  const parts = [];
  const label = String(note.label || 'Bữa tối Gala').trim();
  const dates = Array.isArray(note.dates) && note.dates.length ? ` (${note.dates.join(', ')})` : '';
  if (note.includedInPackage === true) {
    return `${label}${dates}: Gói đã bao gồm bữa tối, không cộng thêm.`;
  }
  parts.push(`${label}${dates}`);
  if (Number.isFinite(Number(note.adultAmount)) && Number(note.adultAmount) > 0) {
    const unitStr = formatVndDisplay(Number(note.adultAmount));
    if (Number.isFinite(Number(note.adultTotalForStay)) && Number(note.adultTotalForStay) > 0 && Number(note.adultsCount) > 0) {
      parts.push(`${unitStr}/NL (${note.adultsCount} NL: ${formatVndDisplay(Number(note.adultTotalForStay))})`);
    } else {
      parts.push(`${unitStr}/NL`);
    }
  }
  if (note.childPolicySummary) parts.push(String(note.childPolicySummary).trim());
  return parts.filter(Boolean).join(' · ');
}

function collectDedupedComboGalaNotes(roomsList = []) {
  const out = [];
  const seen = new Set();
  for (const rm of (Array.isArray(roomsList) ? roomsList : [])) {
    const notes = Array.isArray(rm?.galaNotes) ? rm.galaNotes : [];
    for (const raw of notes) {
      const text = formatComboGalaNoteLine(raw);
      if (!text) continue;
      const key = text.toLowerCase().replace(/\s+/g, ' ').trim();
      if (seen.has(key)) continue;
      seen.add(key);
      if (typeof raw === 'string') {
        out.push({ label: '', dates: [], includedInPackage: false, noteText: text });
      } else {
        out.push({ ...raw, noteText: text });
      }
    }
  }
  return out;
}

// #4: shared "Tuổi bé / Ngày sinh" parser — accepts ages, birthdates or mixed text.
// Returns internal entries (age + token the user typed); birthdates never leave this view.
function parseInitialChildEntries(initial = {}) {
  const rawSource = initial.childAgesRaw ?? initial.childAges ?? initial.childrenAges;
  let text = '';
  if (typeof rawSource === 'string') text = rawSource;
  else if (Array.isArray(rawSource)) text = rawSource.map((v) => String(v ?? '').trim()).filter(Boolean).join(', ');
  if (!text.trim()) return [];
  const parsed = parseChildAgesAndBirthdates(text, { checkInDate: String(initial.fromDate || '') });
  if (!parsed.ok) return [];
  return parsed.childAgesEntries.map((e) => ({ age: e.age, rawToken: String(e.rawToken || '') }));
}

function parseInitialChildAges(initial = {}) {
  return parseInitialChildEntries(initial).map((e) => e.age);
}

function finalizeRoomChildRaw(list) {
  for (const r of list) {
    const tokens = r.children.map((c) => String(c.rawToken || '').trim());
    r.childAgesRaw = tokens.length > 0 && tokens.every(Boolean) ? tokens.join(', ') : '';
    r.childAgesError = '';
    for (const c of r.children) delete c.rawToken;
  }
  return list;
}

function resolveOptionPerRoomCost(opt, initial = {}) {
  if (!opt || typeof opt !== 'object') return null;
  if (opt.roomCost !== undefined && opt.roomCost !== null && opt.roomCost !== '') {
    return parseVndInteger(opt.roomCost);
  }
  if (Number.isFinite(Number(opt.roomObj?.baseTotalPerRoom)) && Number(opt.roomObj.baseTotalPerRoom) > 0) {
    return Math.round(Number(opt.roomObj.baseTotalPerRoom));
  }
  const nights = calcComboNights(initial.fromDate, initial.toDate);
  if (Number.isFinite(Number(opt.nightlyPrice)) && Number(opt.nightlyPrice) > 0 && nights > 0) {
    return Math.round(Number(opt.nightlyPrice) * nights);
  }
  if (Number.isFinite(Number(opt.totalPrice)) && Number(opt.totalPrice) > 0) {
    const searched = Math.max(1, Math.floor(Number(initial.searchedRoomsCount ?? opt.roomObj?.rooms ?? 1) || 1));
    const perRoom = (searched > 1 && Number(opt.roomObj?.rooms) === searched)
      ? Math.round(Number(opt.totalPrice) / searched)
      : Math.round(Number(opt.totalPrice));
    return perRoom > 0 ? perRoom : null;
  }
  return null;
}

function buildInitialRooms(initial = {}, roomCatalog = [], { alternativeMode = false } = {}) {
  const selectedOpts = Array.isArray(initial.selectedRoomOptions) && initial.selectedRoomOptions.length > 0
    ? initial.selectedRoomOptions
    : (Array.isArray(initial.comboInitial?.selectedRoomOptions) && initial.comboInitial.selectedRoomOptions.length > 0
      ? initial.comboInitial.selectedRoomOptions
      : null);

  if (selectedOpts && selectedOpts.length > 0) {
    const rawEntries = parseInitialChildEntries(initial);
    const rawAges = rawEntries.map((e) => e.age);
    const totalKids = Math.max(rawAges.length, Math.max(0, Math.floor(Number(initial.children || 0))));
    const defaultRoomsPerAlt = Math.max(1, Math.floor(Number(initial.searchedRoomsCount ?? initial.roomCount ?? 1) || 1));
    const list = selectedOpts.map((opt, idx) => {
      const explicitQty = Number(opt?.roomsCount ?? opt?.qty ?? opt?.rooms);
      const roomsCount = Number.isInteger(explicitQty) && explicitQty >= 1
        ? explicitQty
        : (alternativeMode ? defaultRoomsPerAlt : 1);
      const rawOptRoomName = String(opt?.roomName || opt?.room || '').trim();
      const safeOptRoomName = isFakeDeluxeRoomName(rawOptRoomName, roomCatalog) ? '' : rawOptRoomName;
      const roomName = String(safeOptRoomName || roomCatalog[0]?.roomName || '').trim();
      const programTitle = String(opt?.programTitle || opt?.program || '').trim();
      const programId = String(opt?.programId || '').trim();
      const matchedCatalog = findCatalogCandidatesForRoom(roomCatalog, {
        roomName,
        programTitle,
        programDisplayTitle: String(opt?.programDisplayTitle || programTitle),
        programId,
        market: opt?.market || '',
        marketCode: opt?.marketCode || ''
      })[0] || null;
      const unitRoomCost = resolveOptionPerRoomCost(opt, initial);
      const totalLineCost = unitRoomCost !== null ? unitRoomCost * roomsCount : null;
      return {
        id: opt?.id || `rm-${idx + 1}`,
        optionKey: String(opt?.optionKey || matchedCatalog?.optionKey || ''),
        catalogKey: matchedCatalog?.key || '',
        roomName,
        programTitle: matchedCatalog?.programTitle || programTitle,
        programDisplayTitle: String(opt?.programDisplayTitle || matchedCatalog?.programDisplayTitle || programTitle),
        programId: matchedCatalog?.programId || programId,
        market: String(opt?.market || matchedCatalog?.market || ''),
        marketCode: String(opt?.marketCode || matchedCatalog?.marketCode || ''),
        rawMarketLabel: String(opt?.rawMarketLabel || matchedCatalog?.rawMarketLabel || ''),
        marketLabel: String(opt?.marketLabel || matchedCatalog?.marketLabel || ''),
        roomsCount,
        adults: opt?.adults !== undefined ? Math.max(0, Math.floor(Number(opt.adults))) : null,
        unitRoomCost,
        nightlyRates: Array.isArray(opt?.nightlyRates) ? opt.nightlyRates.map((n) => (typeof n === 'object' ? { ...n } : { date: '', rate: n })) : [],
        surcharges: Array.isArray(opt?.surcharges) ? opt.surcharges.map((sc) => ({ ...sc })) : [],
        roomCost: totalLineCost !== null ? formatVndInputString(totalLineCost) : '',
        manualRoomCost: Boolean(opt?.manualRoomCost || (totalLineCost !== null && !roomCatalog.length)),
        roomStatus: 'READY',
        invalidReason: '',
        galaNotes: Array.isArray(opt?.galaNotes) ? [...opt.galaNotes] : [],
        singleSupplementEnabled: false,
        singleSupplement: '',
        children: [],
        infants: 0,
        infantDobs: []
      };
    });

    const explicitInfants = Math.max(0, Math.floor(Number(initial.infants ?? initial.infantCount ?? 0) || 0));

    if (alternativeMode) {
      const altAdults = initial.adults !== undefined
        ? Math.max(0, Math.floor(Number(initial.adults)))
        : (2 * defaultRoomsPerAlt);
      for (const rm of list) {
        if (rm.adults === null) rm.adults = altAdults;
        let infantsFromAges = 0;
        for (let k = 0; k < totalKids; k++) {
          const ageVal = rawAges[k] !== undefined ? rawAges[k] : 6;
          if (ageVal < 2) {
            rm.infants += 1;
            rm.infantDobs.push('');
            infantsFromAges += 1;
          } else if (ageVal >= 12) {
            rm.adults += 1;
          } else {
            rm.children.push({
              rawToken: rawEntries[k]?.rawToken || '',
              age: ageVal,
              dob: '',
              roomSurcharge: '0',
              manualSurcharge: false,
              chargedAsAdult: false
            });
          }
        }
        const extraInfants = Math.max(0, explicitInfants - infantsFromAges);
        for (let e = 0; e < extraInfants; e++) {
          rm.infants += 1;
          rm.infantDobs.push('');
        }
      }
      return finalizeRoomChildRaw(list);
    }

    const hasAllExplicitAdults = list.every((r) => r.adults !== null);
    if (!hasAllExplicitAdults) {
      const totalAllocatedRooms = list.reduce((s, r) => s + r.roomsCount, 0);
      const totalAdults = initial.adults !== undefined
        ? Math.max(0, Math.floor(Number(initial.adults)))
        : (2 * totalAllocatedRooms);
      let remAdults = totalAdults;
      for (let i = 0; i < list.length; i++) {
        if (list[i].adults !== null) {
          remAdults = Math.max(0, remAdults - list[i].adults);
        }
      }
      const needIdx = list.map((r, i) => (r.adults === null ? i : -1)).filter((i) => i >= 0);
      needIdx.forEach((rowIdx, pos) => {
        const left = needIdx.length - pos;
        const share = pos === needIdx.length - 1 ? remAdults : Math.ceil(remAdults / left);
        list[rowIdx].adults = Math.max(0, share);
        remAdults = Math.max(0, remAdults - list[rowIdx].adults);
      });
    }

    let infantsFromAgesCombined = 0;
    for (let k = 0; k < totalKids; k++) {
      const ageVal = rawAges[k] !== undefined ? rawAges[k] : 6;
      const targetRoom = list[k % list.length];
      if (ageVal < 2) {
        targetRoom.infants += 1;
        targetRoom.infantDobs.push('');
        infantsFromAgesCombined += 1;
      } else if (ageVal >= 12) {
        targetRoom.adults += 1;
      } else {
        targetRoom.children.push({
          rawToken: rawEntries[k]?.rawToken || '',
          age: ageVal,
          dob: '',
          roomSurcharge: '0',
          manualSurcharge: false,
          chargedAsAdult: false
        });
      }
    }
    const extraInfantsCombined = Math.max(0, explicitInfants - infantsFromAgesCombined);
    for (let e = 0; e < extraInfantsCombined; e++) {
      const targetRoom = list[e % list.length];
      targetRoom.infants += 1;
      targetRoom.infantDobs.push('');
    }
    return finalizeRoomChildRaw(list);
  }

  if (Array.isArray(initial.rooms) && initial.rooms.length > 0 && typeof initial.rooms[0] === 'object') {
    return initial.rooms.map((r, idx) => {
      const explicitQty = Number(r.roomsCount ?? r.qty);
      const roomsCount = Number.isInteger(explicitQty) && explicitQty >= 1 ? explicitQty : 1;
      const initNightly = Array.isArray(r.nightlyRates)
        ? r.nightlyRates.map((n) => (typeof n === 'object' ? { ...n } : { date: '', rate: n }))
        : [];
      const nightlySum = initNightly.length > 0 ? summarizeNightlyRateGroups(initNightly, roomsCount) : null;
      const parsedCost = parseVndInteger(r.roomCost) ?? (nightlySum?.hasRates ? nightlySum.grandTotal : null);
      return {
        id: r.id || `rm-${idx + 1}`,
        optionKey: String(r.optionKey || ''),
        catalogKey: String(r.catalogKey || ''),
        roomName: String(
          (r._fromCache && isFakeDeluxeRoomName(r.roomName, roomCatalog))
            ? (roomCatalog[0]?.roomName || '')
            : (r.roomName || roomCatalog[0]?.roomName || '')
        ).trim(),
        hasRoom: r.hasRoom !== false,
        programTitle: String(r.programTitle || ''),
        programId: String(r.programId || ''),
        roomsCount,
        adults: r.adults !== undefined ? Math.max(0, Math.floor(Number(r.adults))) : 2,
        unitRoomCost: parsedCost !== null ? Math.round(parsedCost / roomsCount) : null,
        nightlyRates: initNightly,
        surcharges: Array.isArray(r.surcharges) ? r.surcharges.map((sc) => ({ ...sc })) : [],
        roomCost: parsedCost !== null ? formatVndInputString(parsedCost) : '',
        manualRoomCost: Boolean(r.manualRoomCost || (parsedCost !== null && !roomCatalog.length)),
        roomStatus: String(r.roomStatus || 'READY'),
        invalidReason: '',
        singleSupplementEnabled: Boolean(r.singleSupplementEnabled),
        singleSupplement: r.singleSupplement !== undefined && r.singleSupplement !== null ? formatVndInputString(r.singleSupplement) : '',
        childAgesRaw: String(r.childAgesRaw || ''),
        childAgesError: '',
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
      };
    });
  }

  const roomCount = Math.max(1, Math.floor(Number(initial.roomCount ?? initial.rooms ?? 1) || 1));
  const totalAdults = initial.adults !== undefined ? Math.max(0, Math.floor(Number(initial.adults))) : (2 * roomCount);
  const rawEntries = parseInitialChildEntries(initial);
  const rawAges = rawEntries.map((e) => e.age);
  const totalKids = Math.max(rawAges.length, Math.max(0, Math.floor(Number(initial.children || 0))));
  const rawInitialRoomName = String(initial.roomName || '').trim();
  const sanitizedInitialRoomName = isFakeDeluxeRoomName(rawInitialRoomName, roomCatalog)
    ? ''
    : rawInitialRoomName;
  const defaultRoomName = String(sanitizedInitialRoomName || roomCatalog[0]?.roomName || '').trim();
  const roomFromDefaultOrCache = Boolean(!rawInitialRoomName || initial._roomNameFromCache);
  const matchedInitCatalog = findCatalogCandidatesForRoom(roomCatalog, {
    roomName: defaultRoomName,
    programTitle: String(initial.programTitle || ''),
    programDisplayTitle: String(initial.programDisplayTitle || initial.programTitle || ''),
    programId: String(initial.programId || ''),
    market: String(initial.market || ''),
    marketCode: String(initial.marketCode || '')
  })[0] || null;
  const initNightlyPrimary = Array.isArray(initial.nightlyRates)
    ? initial.nightlyRates.map((n) => (typeof n === 'object' ? { ...n } : { date: '', rate: n }))
    : [];
  const primaryNightlySum = initNightlyPrimary.length > 0 ? summarizeNightlyRateGroups(initNightlyPrimary, roomCount) : null;
  const parsedPerRoomCost = initial.roomCost
    ? parseVndInteger(initial.roomCost)
    : (primaryNightlySum?.hasRates ? primaryNightlySum.perRoomTotal : null);
  const totalInitialLineCost = parsedPerRoomCost !== null ? parsedPerRoomCost * roomCount : null;

  // M19A: Keep 1 primary room entry synced with exact `roomsCount: roomCount` (e.g. 3 phòng = 1 card showing Số phòng = 3)
  const primaryRoom = {
    id: 'rm-1',
    optionKey: matchedInitCatalog?.optionKey || '',
    catalogKey: matchedInitCatalog?.key || '',
    roomName: defaultRoomName,
    programTitle: String(matchedInitCatalog?.programTitle || initial.programTitle || ''),
    programDisplayTitle: String(initial.programDisplayTitle || matchedInitCatalog?.programDisplayTitle || initial.programTitle || ''),
    programId: String(matchedInitCatalog?.programId || initial.programId || ''),
    market: String(initial.market || matchedInitCatalog?.market || ''),
    marketCode: String(initial.marketCode || matchedInitCatalog?.marketCode || ''),
    rawMarketLabel: String(initial.rawMarketLabel || matchedInitCatalog?.rawMarketLabel || ''),
    marketLabel: String(initial.marketLabel || matchedInitCatalog?.marketLabel || ''),
    roomsCount: roomCount,
    hasRoom: true,
    _fromDefaultOrCache: roomFromDefaultOrCache,
    adults: totalAdults,
    unitRoomCost: parsedPerRoomCost,
    nightlyRates: initNightlyPrimary,
    surcharges: [],
    roomCost: totalInitialLineCost !== null ? formatVndInputString(totalInitialLineCost) : '',
    manualRoomCost: Boolean(initial.manualRoomCost),
    roomStatus: 'READY',
    invalidReason: '',
    singleSupplementEnabled: false,
    singleSupplement: '',
    children: [],
    infants: 0,
    infantDobs: []
  };
  const list = [primaryRoom];

  let infantsFromAgesDefault = 0;
  for (let k = 0; k < totalKids; k++) {
    const ageVal = rawAges[k] !== undefined ? rawAges[k] : 6;
    if (ageVal < 2) {
      primaryRoom.infants += 1;
      primaryRoom.infantDobs.push('');
      infantsFromAgesDefault += 1;
    } else if (ageVal >= 12) {
      primaryRoom.adults += 1;
    } else {
      primaryRoom.children.push({
        rawToken: rawEntries[k]?.rawToken || '',
        age: ageVal,
        dob: '',
        roomSurcharge: '0',
        manualSurcharge: false,
        chargedAsAdult: false
      });
    }
  }
  const explicitInfantsDefault = Math.max(0, Math.floor(Number(initial.infants ?? initial.infantCount ?? 0) || 0));
  const extraInfantsDefault = Math.max(0, explicitInfantsDefault - infantsFromAgesDefault);
  for (let e = 0; e < extraInfantsDefault; e++) {
    primaryRoom.infants += 1;
    primaryRoom.infantDobs.push('');
  }

  return finalizeRoomChildRaw(list);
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

  const catalogBridge = doc?.defaultView?.__ttComboCatalogBridge || globalThis?.window?.__ttComboCatalogBridge || null;
  let hotelsList = (Array.isArray(opts.hotels) && opts.hotels.length > 0)
    ? [...opts.hotels]
    : (typeof catalogBridge?.getHotels === 'function' ? [...(catalogBridge.getHotels() || [])] : []);
  const resolveLoadDetail = () => (typeof opts.loadDetail === 'function'
    ? opts.loadDetail
    : (typeof catalogBridge?.loadDetail === 'function' ? catalogBridge.loadDetail : null));
  const { merged: init, inheritedFromStay, roomNameFromCache } = normalizeComboInitialInput(opts, doc);
  const initWithCacheFlag = roomNameFromCache ? { ...init, _roomNameFromCache: true } : init;
  const actorRole = resolveComboActorRole(opts, doc);
  const isSalesRole = actorRole === 'sales';
  let currentHotel = opts.hotel
    || (init.hotelId ? hotelsList.find((h) => h && h.id === init.hotelId) : null)
    || null;
  let currentDetail = opts.detail || null;
  let roomCatalog = extractRoomCatalogFromDetail(currentDetail);
  let isDestroyed = false;

  let savedSender = { name: '', phone: '' };
  try {
    const raw = globalThis.window?.localStorage?.getItem('tt_ctv_sender_info');
    if (raw) savedSender = JSON.parse(raw) || savedSender;
  } catch (_) {}

  const rawSearchedRooms = init.searchedRoomsCount ?? init.comboInitial?.searchedRoomsCount ?? 0;
  const selectedOptsInit = Array.isArray(init.selectedRoomOptions) && init.selectedRoomOptions.length > 0
    ? init.selectedRoomOptions
    : (Array.isArray(init.comboInitial?.selectedRoomOptions) && init.comboInitial.selectedRoomOptions.length > 0
      ? init.comboInitial.selectedRoomOptions
      : []);
  const hasExplicitAltFlag = init.alternativeOptionsMode === true
    || init.comboInitial?.alternativeOptionsMode === true
    || selectedOptsInit.some((o) => o?.optionMode === 'alternative' || o?.isAlternativeOption === true);
  const isSingleRoomMultiOption = selectedOptsInit.length >= 2
    && Number(rawSearchedRooms) === 1
    && init.alternativeOptionsMode !== false
    && init.comboInitial?.alternativeOptionsMode !== false;
  const initialRoomCompareMode = (selectedOptsInit.length >= 2 && (hasExplicitAltFlag || isSingleRoomMultiOption))
    ? 'alternative'
    : 'combined';

  const state = {
    hotelId: String(currentHotel?.id || init.hotelId || ''),
    hotelName: String(currentHotel?.fullHotelName || currentHotel?.hotelName || init.hotelName || ''),
    fromDate: String(init.fromDate || todayVnIso(1)),
    toDate: String(init.toDate || todayVnIso(3)),
    searchedRoomsCount: Math.max(0, Math.floor(Number(rawSearchedRooms) || 0)),
    roomCompareMode: initialRoomCompareMode,
    stayMarkupPerNight: Math.max(0, Number(init.stayMarkupPerNight || 0)),
    rooms: buildInitialRooms(initWithCacheFlag, roomCatalog, { alternativeMode: initialRoomCompareMode === 'alternative' }),
    transfer: {
      enabled: Boolean(init.transfer?.enabled),
      direction: String(init.transfer?.direction || 'roundtrip'),
      route: String(init.transfer?.route || 'Sân bay - Khách sạn'),
      totalAmount: init.transfer?.totalAmount !== undefined ? formatVndInputString(init.transfer.totalAmount) : '',
      includedInRoom: Boolean(init.transfer?.includedInRoom),
      bearerMode: init.transfer?.bearerMode === 'adults_children' ? 'adults_children' : 'adults',
      staleAcknowledged: false,
      lastConfirmedSignature: null
    },
    flight: {
      enabled: Boolean(init.flight?.enabled),
      tripType: init.flight?.tripType === 'oneway' ? 'oneway' : 'roundtrip',
      airline: String(init.flight?.airline || ''),
      route: String(init.flight?.route || ''),
      returnRoute: String(init.flight?.returnRoute || ''),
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
      staleAcknowledged: false,
      lastConfirmedSignature: null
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
    profitOpen: true,
    branding: readComboBrandConfig(opts.initialBranding, doc),
    profit: {
      adult: init.profit?.adult !== undefined && init.profit?.adult !== '' ? formatVndInputString(init.profit.adult) : '',
      child: init.profit?.child !== undefined && init.profit?.child !== '' ? formatVndInputString(init.profit.child) : '',
      infant: init.profit?.infant !== undefined && init.profit?.infant !== '' ? formatVndInputString(init.profit.infant) : ''
    },
    manualAllocationOverrides: init.manualAllocationOverrides || null,
    allocationEditorOpen: false,
    senderName: String(init.senderName ?? savedSender.name ?? ''),
    senderPhone: String(init.senderPhone ?? savedSender.phone ?? ''),
    lastConfirmedSignature: null
  };

  const shareStateRef = {
    shareToken: '',
    codeShareToken: '',
    quoteCode: isValidBgQuoteCode(init.quoteCode) ? String(init.quoteCode).trim().toUpperCase() : '',
    shareUrl: '',
    status: '',
    version: 0,
    quoteVersion: Number(init.quoteVersion) > 0 ? Math.floor(Number(init.quoteVersion)) : 0,
    expiresAt: '',
    publishedFingerprint: '',
    issuedFingerprint: '',
    pendingClientRequestId: ''
  };
  let inFlightComboCodeIssue = null;
  let autoIssueAttemptedFp = '';
  const submittedSalesIds = new Set();
  const submittedConfirmBookingIds = new Set();
  let salesSubmitting = false;
  let confirmBookingSubmitting = false;
  let pickerInst = null;
  let datePickerInst = null;
  let profitCmiInsts = [];
  let roomVndCtrls = [];
  let addonVndCtrls = [];
  let roomRowRefs = [];
  let childAgeErrRefs = [];
  let latestComboResult = null;
  let latestSanitizedPayload = null;
  let missingFieldCodeSet = new Set();
  let lastAutoPreviewText = '';
  let previewManuallyEdited = false;

  const destroyCtrlList = (list) => {
    for (const ctrl of list) {
      try { ctrl?.destroy?.(); } catch (_) {}
    }
    list.length = 0;
  };

  const getAllocatedRoomsTotal = () => state.rooms.reduce(
    (sum, rm) => sum + Math.max(1, Math.floor(Number(rm?.roomsCount || 1))),
    0
  );

  // #4 & #10: one shared "Tuổi bé / Ngày sinh" box per room. The birthdate text stays in rm.childAgesRaw
  // (UI-only). Only the completed integer age on check-in is copied into ch.age for pricing/output.
  const validateRoomChildAges = (rm) => {
    const count = Array.isArray(rm.children) ? rm.children.length : 0;
    rm.childAgesError = '';
    rm.hasAdultAgedChildInput = false;
    if (count === 0) {
      clearChildAgesIfZero(0, rm);
      rm.childAgesRaw = '';
      return;
    }
    const raw = String(rm.childAgesRaw || '').trim();
    if (!raw) return;
    const res = parseChildAgesAndBirthdates(raw, { expectedCount: count, checkInDate: state.fromDate });
    if (!res.ok) {
      rm.childAgesError = res.errors.join(' ');
      return;
    }
    const badUnder2 = res.childAgesEntries.find((e) => e.age < 2);
    if (badUnder2) {
      rm.childAgesError = `Bé "${badUnder2.rawToken}" dưới 2 tuổi — vui lòng nhập ở ô Em bé (< 2 tuổi), không nhập trùng ở ô Trẻ em.`;
      return;
    }
    const badAdult = res.childAgesEntries.find((e) => e.age >= 12);
    if (badAdult) {
      rm.hasAdultAgedChildInput = true;
      rm.childAgesError = `Bé "${badAdult.rawToken}" từ 12 tuổi trở lên tính như người lớn — rời ô hoặc bấm "Chuyển sang Người lớn" để tự động cập nhật.`;
      return;
    }
    res.childAgesEntries.forEach((e, i) => {
      const ch = rm.children[i];
      if (!ch) return;
      ch.age = e.age;
      ch.dob = '';
    });
  };
  const promoteAdultAgedChildrenInRoom = (rm) => {
    const count = Array.isArray(rm.children) ? rm.children.length : 0;
    const raw = String(rm.childAgesRaw || '').trim();
    if (!count || !raw) return false;
    const res = parseChildAgesAndBirthdates(raw, { expectedCount: count, checkInDate: state.fromDate });
    if (!res.ok || !Array.isArray(res.childAgesEntries)) return false;
    const promoted = res.childAgesEntries.filter((e) => e.age >= 12);
    if (!promoted.length) return false;
    const keptEntries = [];
    const keptChildren = [];
    res.childAgesEntries.forEach((entry, idx) => {
      if (entry.age >= 12) return;
      keptEntries.push(entry);
      const existing = rm.children[idx] || {
        age: entry.age,
        dob: '',
        roomSurcharge: '0',
        manualSurcharge: false,
        chargedAsAdult: false
      };
      existing.age = entry.age;
      existing.dob = '';
      keptChildren.push(existing);
    });
    rm.adults = Math.max(0, Math.floor(Number(rm.adults || 0))) + promoted.length;
    rm.children = keptChildren;
    rm.childAgesRaw = keptEntries.map((e) => e.rawToken || String(e.age)).join(', ');
    rm.childAgesError = '';
    rm.hasAdultAgedChildInput = false;
    state.flight.staleAcknowledged = false;
    state.transfer.staleAcknowledged = false;
    syncAutoRoomRates();
    renderRoomsSection();
    renderAddonsSection();
    recalculate();
    if (statusLine) {
      const cNow = getPassengerCountsNow();
      statusLine.textContent = `Đã tự động chuyển ${promoted.length} khách từ 12 tuổi trở lên sang Người lớn (tổng ${cNow.adults} NL, ${cNow.children} TE).`;
    }
    return true;
  };
  const refreshAllRoomChildAges = () => {
    for (const rm of state.rooms) validateRoomChildAges(rm);
  };

  const syncAutoRoomRates = () => {
    const nights = calcComboNights(state.fromDate, state.toDate);
    if (nights <= 0 || !roomCatalog.length) return;
    const totalRoomsCount = Math.max(1, getAllocatedRoomsTotal());
    for (const rm of state.rooms) {
      const evaluated = autoEvaluateRoomCost(roomCatalog, rm, state.fromDate, state.toDate, currentDetail, totalRoomsCount);
      if (rm.manualRoomCost) {
        if (evaluated && Array.isArray(evaluated.galaNotes) && evaluated.galaNotes.length) {
          rm.galaNotes = evaluated.galaNotes;
        }
        continue;
      }
      if (evaluated && evaluated.status === 'READY' && Number.isSafeInteger(evaluated.cost)) {
          rm.roomCost = formatVndInputString(evaluated.cost);
          rm.unitRoomCost = Number.isSafeInteger(evaluated.unitCost) ? evaluated.unitCost : Math.round(evaluated.cost / Math.max(1, Number(rm.roomsCount || 1)));
          rm.nightlyRates = Array.isArray(evaluated.nightlyRates) ? evaluated.nightlyRates : [];
          rm.roomStatus = 'READY';
          rm.invalidReason = '';
          rm.galaNotes = Array.isArray(evaluated.galaNotes) ? evaluated.galaNotes : [];
          if (evaluated.matchedOption) {
            rm.catalogKey = evaluated.matchedOption.key;
            if (!rm.programTitle && evaluated.matchedOption.programTitle) {
              rm.programTitle = evaluated.matchedOption.programTitle;
            }
            if (!rm.programDisplayTitle && evaluated.matchedOption.programDisplayTitle) {
              rm.programDisplayTitle = evaluated.matchedOption.programDisplayTitle;
            }
            if (!rm.programId && evaluated.matchedOption.programId) {
              rm.programId = evaluated.matchedOption.programId;
            }
            if (!rm.market && evaluated.matchedOption.market) rm.market = evaluated.matchedOption.market;
            if (!rm.marketCode && evaluated.matchedOption.marketCode) rm.marketCode = evaluated.matchedOption.marketCode;
            if (!rm.rawMarketLabel && evaluated.matchedOption.rawMarketLabel) rm.rawMarketLabel = evaluated.matchedOption.rawMarketLabel;
            if (!rm.marketLabel && evaluated.matchedOption.marketLabel) rm.marketLabel = evaluated.matchedOption.marketLabel;
          }
        } else if (evaluated) {
          rm.roomCost = '';
          rm.nightlyRates = [];
          rm.roomStatus = evaluated.status || 'MISSING';
          rm.invalidReason = evaluated.invalidReason || `Hạng phòng "${rm.roomName}" không còn khả dụng — vui lòng chọn lại.`;
          rm.galaNotes = Array.isArray(evaluated.galaNotes) ? evaluated.galaNotes : [];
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
  };

  const sanitizeFakeDeluxeOnCatalogLoad = () => {
    if (!roomCatalog.length) return;
    for (const rm of state.rooms) {
      if (!rm) continue;
      if (isFakeDeluxeRoomName(rm.roomName, roomCatalog) && (rm._fromDefaultOrCache || roomNameFromCache || !rm.manualRoomCost)) {
        const firstOpt = roomCatalog[0];
        rm.roomName = firstOpt.roomName || '';
        rm.catalogKey = firstOpt.key || '';
        rm.optionKey = firstOpt.optionKey || '';
        rm.programTitle = firstOpt.programTitle || '';
        rm.programDisplayTitle = firstOpt.programDisplayTitle || firstOpt.programTitle || '';
        rm.programId = firstOpt.programId || '';
        rm.market = firstOpt.market || '';
        rm.marketCode = firstOpt.marketCode || '';
        rm.rawMarketLabel = firstOpt.rawMarketLabel || '';
        rm.marketLabel = firstOpt.marketLabel || '';
        rm.manualRoomCost = false;
        rm.invalidReason = '';
      } else if (!String(rm.roomName || '').trim() && roomCatalog[0]) {
        const firstOpt = roomCatalog[0];
        rm.roomName = firstOpt.roomName || '';
        rm.catalogKey = firstOpt.key || '';
        rm.optionKey = firstOpt.optionKey || '';
        rm.programTitle = firstOpt.programTitle || '';
        rm.programDisplayTitle = firstOpt.programDisplayTitle || firstOpt.programTitle || '';
        rm.programId = firstOpt.programId || '';
        rm.manualRoomCost = false;
      }
    }
  };

  sanitizeFakeDeluxeOnCatalogLoad();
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
        hasRoom: rm.hasRoom !== false,
        roomsCount: Math.max(1, Math.floor(Number(rm.roomsCount || 1))),
        adults: rm.adults,
        roomCost: rm.roomCost,
        nightlyRates: Array.isArray(rm.nightlyRates) ? rm.nightlyRates : [],
        surcharges: Array.isArray(rm.surcharges) ? rm.surcharges : [],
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
        staleAcknowledged: state.transfer.staleAcknowledged,
        lastConfirmedSignature: state.transfer.lastConfirmedSignature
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
        staleAcknowledged: state.flight.staleAcknowledged,
        lastConfirmedSignature: state.flight.lastConfirmedSignature
      },
      services: state.services.map((s) => ({ ...s })),
      profit: {
        adult: state.profit.adult,
        child: state.profit.child,
        infant: state.profit.infant
      },
      manualAllocationOverrides: state.manualAllocationOverrides
    };
  };

  const clearManualAllocationOverrides = () => {
    if (state.manualAllocationOverrides !== null || state.allocationEditorOpen) {
      state.manualAllocationOverrides = null;
      state.allocationEditorOpen = false;
    }
  };

  const lockFlightSignatureIfPresent = () => {
    const hasFlightFare = Boolean(state.flight.enabled && (state.flight.adultFare || state.flight.childFare || state.flight.infantFare));
    if (hasFlightFare) {
      state.flight.lastConfirmedSignature = createFlightInputSignature(buildEngineInput());
      state.flight.staleAcknowledged = false;
    }
  };
  const lockTransferSignatureIfPresent = () => {
    const hasTransferAmt = Boolean(state.transfer.enabled && !state.transfer.includedInRoom && state.transfer.totalAmount);
    if (hasTransferAmt) {
      state.transfer.lastConfirmedSignature = createTransferInputSignature(buildEngineInput());
      state.transfer.staleAcknowledged = false;
    }
  };
  const lockManualSignatureIfPresent = () => {
    lockFlightSignatureIfPresent();
    lockTransferSignatureIfPresent();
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

  // Root T28-M03 Desktop 2-Column (IMG_05) + Mobile 1-Column & Fixed Bottom Bar (IMG_04)
  const root = mk('div', undefined, 'tt-combo-wrap tt-combo-unified-v68 tt-combo-3blocks');
  root.setAttribute('data-tt-combo-view', '1');
  root.setAttribute('data-combo-actor-role', actorRole);

  let servicePriceRefs = [];

  // =========================================================================
  // KHỐI 1 — Kỳ nghỉ (Khách sạn/Điểm đến gợi ý NCC trực tiếp, Ngày nhận–trả, hàng Phòng | NL | TE | EB)
  // =========================================================================
  const stayCard = mk('section', undefined, 'tt-combo-card');
  stayCard.setAttribute('data-combo-block', '1');
  const stayHead = mk('div', undefined, 'tt-combo-card-head');
  const stayTitleWrap = mk('div', undefined, 'tt-combo-step-head');
  stayTitleWrap.append(mk('h3', 'Kỳ nghỉ'));
  if (inheritedFromStay && (state.hotelName || state.hotelId)) {
    const inhBadge = mk('span', 'Đã kế thừa từ Tra kỳ nghỉ', 'tt-combo-inherited-pill');
    inhBadge.setAttribute('data-combo-inherited-badge', '1');
    stayTitleWrap.append(inhBadge);
  }
  stayHead.append(stayTitleWrap);
  const stayHeadBtns = mk('div', undefined, 'tt-combo-actions');
  if (typeof opts.onSwitchToStay === 'function') {
    stayHeadBtns.append(mkBtn('Tra kỳ nghỉ >', () => opts.onSwitchToStay(), 'tt-combo-inline-link-btn'));
  }
  if (stayHeadBtns.childNodes.length) stayHead.append(stayHeadBtns);
  stayCard.append(stayHead);

  const k1Top = mk('div', undefined, 'tt-combo-k1-top');
  const destCol = mk('div', undefined, 'tt-combo-field');
  destCol.append(mk('span', 'Khách sạn / Điểm đến'));
  const pickerHost = mk('div');
  destCol.append(pickerHost);
  pickerInst = mountHotelSearchPicker(pickerHost, {
    mode: 'combobox',
    hotels: hotelsList,
    value: state.hotelId,
    initialText: state.hotelName,
    placeholder: 'Gõ tên hoặc mã khách sạn (VD: Banyan)...',
    ariaLabel: 'Khách sạn / Điểm đến',
    inputAttrs: { 'data-combo-hotel-name': '1' },
    onTextInput: (rawText) => {
      state.hotelName = rawText;
      state.hotelId = '';
      recalculate();
    },
    onChange: async (nextId, hotelObj) => {
      state.hotelId = nextId || '';
      if (hotelObj) {
        currentHotel = hotelObj;
        state.hotelName = hotelObj.fullHotelName || hotelObj.hotelName || hotelObj.name || '';
        const loadDet = resolveLoadDetail();
        if (typeof loadDet === 'function') {
          try {
            currentDetail = await loadDet(nextId);
            roomCatalog = extractRoomCatalogFromDetail(currentDetail);
            state.rooms.forEach((rm) => {
              rm.manualRoomCost = false;
              rm.nightlyRates = [];
              rm.catalogKey = '';
              rm.programId = '';
              rm.programTitle = '';
              rm.programDisplayTitle = '';
              rm.invalidReason = '';
            });
            sanitizeFakeDeluxeOnCatalogLoad();
            syncAutoRoomRates();
          } catch (_) {}
        }
      }
      renderRoomsSection();
      recalculate();
    }
  });

  // Unified 1-box DateRangePicker preserving proxy <input type="date" data-combo-from="1" / data-combo-to="1">
  const dateField = mk('div', undefined, 'tt-combo-field');
  dateField.append(mk('span', 'Ngày nhận – trả phòng'));
  const dateHost = mk('div');
  dateField.append(dateHost);

  const onDatesChanged = (nextFrom, nextTo) => {
    clearManualAllocationOverrides();
    state.fromDate = nextFrom;
    state.toDate = nextTo;
    state.flight.staleAcknowledged = false;
    state.transfer.staleAcknowledged = false;
    refreshAllRoomChildAges();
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

  // Hidden when dates are valid (no duplicate "Thời gian lưu trú: X đêm" line!)
  const nightStatusNote = mk('p', '', 'p4note');
  nightStatusNote.setAttribute('data-combo-night-note', '1');
  nightStatusNote.hidden = true;
  dateField.append(nightStatusNote);

  k1Top.append(destCol, dateField);

  const tripPaxHost = mk('div', undefined, 'tt-combo-pax-4');
  tripPaxHost.setAttribute('data-combo-trip-pax', '1');

  const tripAgesHost = mk('div', undefined, 'tt-combo-wrap');
  tripAgesHost.setAttribute('data-combo-trip-ages', '1');

  const allocationBanner = mk('div', '', 'tt-combo-alloc-banner');
  allocationBanner.setAttribute('data-combo-room-allocation-warning', '1');
  allocationBanner.setAttribute('role', 'alert');
  allocationBanner.hidden = true;

  const invalidRoomsBanner = mk('div', '', 'tt-combo-room-invalid-banner');
  invalidRoomsBanner.setAttribute('data-combo-invalid-rooms-warning', '1');
  invalidRoomsBanner.setAttribute('role', 'alert');
  invalidRoomsBanner.hidden = true;

  const syncRoomAllocationAndInvalidBanners = () => {
    if (state.roomCompareMode === 'alternative' && state.rooms.length >= 2) {
      allocationBanner.textContent = '';
      allocationBanner.hidden = true;
    } else if (state.searchedRoomsCount > 0) {
      const allocated = getAllocatedRoomsTotal();
      if (allocated < state.searchedRoomsCount) {
        const missing = state.searchedRoomsCount - allocated;
        allocationBanner.textContent = `Đã phân bổ ${allocated} / ${state.searchedRoomsCount} phòng — còn thiếu ${missing} phòng chưa phân bổ. Vui lòng chỉnh trực tiếp số phòng ở từng hạng bên dưới trước khi tính.`;
        allocationBanner.hidden = false;
      } else if (allocated > state.searchedRoomsCount) {
        const excess = allocated - state.searchedRoomsCount;
        allocationBanner.textContent = `Đã phân bổ ${allocated} / ${state.searchedRoomsCount} phòng — vượt ${excess} phòng so với ${state.searchedRoomsCount} phòng đã tra. Vui lòng chỉnh trực tiếp số phòng ở từng hạng bên dưới trước khi tính.`;
        allocationBanner.hidden = false;
      } else {
        allocationBanner.textContent = '';
        allocationBanner.hidden = true;
      }
    } else {
      allocationBanner.textContent = '';
      allocationBanner.hidden = true;
    }

    const invalidRooms = state.rooms.filter((rm) => rm.hasRoom !== false && rm.invalidReason);
    if (invalidRooms.length > 0) {
      const names = invalidRooms.map((rm) => rm.roomName).join(', ');
      invalidRoomsBanner.textContent = `Có ${invalidRooms.length} hạng phòng không còn hợp lệ (${names}) — vui lòng chọn lại đúng hạng phòng đó bên dưới (các hạng còn hợp lệ vẫn được giữ nguyên).`;
      invalidRoomsBanner.hidden = false;
    } else {
      invalidRoomsBanner.textContent = '';
      invalidRoomsBanner.hidden = true;
    }
  };

  const syncRoomInlineStates = () => {
    for (const ref of roomRowRefs) {
      if (ref.invalidEl) {
        ref.invalidEl.textContent = ref.rm.invalidReason || '';
        ref.invalidEl.hidden = !ref.rm.invalidReason;
      }
      if (ref.costInput && !ref.rm.manualRoomCost) {
        ref.costInput.value = ref.rm.roomCost || '';
      }
      if (ref.nightlyInput && !ref.rm.manualRoomCost) {
        const nightsNow = Math.max(1, calcComboNights(state.fromDate, state.toDate));
        const ns = Array.isArray(ref.rm.nightlyRates) && ref.rm.nightlyRates.length > 0
          ? summarizeNightlyRateGroups(ref.rm.nightlyRates, ref.rm.roomsCount || 1)
          : null;
        if (ns?.hasRates && ns.isUniform) {
          ref.nightlyInput.value = formatVndInputString(ns.uniformRate);
        } else if (!ns?.hasRates) {
          const parsedTot = parseVndInteger(ref.rm.roomCost);
          const qty = Math.max(1, Math.floor(Number(ref.rm.roomsCount || 1)));
          ref.nightlyInput.value = parsedTot !== null ? formatVndInputString(Math.round(parsedTot / (qty * nightsNow))) : '';
        }
      }
    }
    for (const ref of childAgeErrRefs) {
      ref.el.textContent = ref.rm.childAgesError || '';
      ref.el.hidden = !ref.rm.childAgesError;
      if (ref.input) ref.input.setAttribute('aria-invalid', ref.rm.childAgesError ? 'true' : 'false');
    }
    syncRoomAllocationAndInvalidBanners();
  };

  stayCard.append(k1Top, tripPaxHost, tripAgesHost, allocationBanner, invalidRoomsBanner);

  // =========================================================================
  // KHỐI 2 — Dịch vụ đã chọn (Danh sách gọn sửa trực tiếp, cộng tay rõ ràng + 4 nút thêm + Tổng dịch vụ)
  // =========================================================================
  const addonsCard = mk('section', undefined, 'tt-combo-card');
  addonsCard.setAttribute('data-combo-block', '2');

  const addonsHead = mk('div', undefined, 'tt-combo-card-head');
  const addonsStepHead = mk('div', undefined, 'tt-combo-step-head');
  addonsStepHead.append(mk('h3', 'Dịch vụ đã chọn'));
  const svcCountPill = mk('span', '1 dịch vụ', 'tt-combo-inherited-pill');
  svcCountPill.setAttribute('data-combo-svc-count', '1');
  addonsHead.append(addonsStepHead, svcCountPill);

  const svcColHead = mk('div', undefined, 'tt-combo-svc-colhead');
  svcColHead.append(mk('span', 'Dịch vụ / Hành trình'), mk('span', 'Đơn giá & thành tiền'));

  const servicesListWrap = mk('div', undefined, 'tt-combo-svc-list');
  servicesListWrap.setAttribute('data-combo-services-list', '1');
  const roomsServiceListHost = mk('div', undefined, 'tt-combo-svc-list');
  const addonsServiceListHost = mk('div', undefined, 'tt-combo-svc-list');
  servicesListWrap.append(roomsServiceListHost, addonsServiceListHost);

  const svcSubtotalRow = mk('div', undefined, 'tt-combo-svc-subtotal-row');
  svcSubtotalRow.setAttribute('data-combo-services-subtotal', '1');
  const svcSubtotalVal = mk('strong', '0đ', 'tt-combo-svc-subtotal-val');
  svcSubtotalVal.setAttribute('data-combo-services-subtotal-val', '1');
  svcSubtotalRow.append(mk('span', 'Tổng dịch vụ'), svcSubtotalVal);

  const getPassengerCountsNow = () => {
    let adults = 0;
    let children = 0;
    let infants = 0;
    const roomsToCount = (state.roomCompareMode === 'alternative' && state.rooms.length > 0)
      ? [state.rooms[0]]
      : state.rooms;
    for (const rm of roomsToCount) {
      adults += Math.max(0, Math.floor(Number(rm.adults || 0)));
      children += Array.isArray(rm.children) ? rm.children.length : 0;
      infants += Math.max(0, Math.floor(Number(rm.infants || 0)));
    }
    return { adults, children, infants };
  };

  const addServiceRow = (presetDef = null) => {
    clearManualAllocationOverrides();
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
    renderRoomsSection();
    renderAddonsSection();
    recalculate();
  };

  // Hidden compat checkboxes for legacy tests (v66 / v6841)
  const compatToggleBar = mk('div', undefined, 'tt-combo-sr-only');
  const flCbCompat = mk('input');
  flCbCompat.type = 'checkbox';
  flCbCompat.checked = state.flight.enabled;
  flCbCompat.setAttribute('data-combo-flight-toggle', '1');
  flCbCompat.onchange = () => {
    clearManualAllocationOverrides();
    state.flight.enabled = flCbCompat.checked;
    renderRoomsSection();
    renderAddonsSection();
    recalculate();
  };
  const trCbCompat = mk('input');
  trCbCompat.type = 'checkbox';
  trCbCompat.checked = state.transfer.enabled;
  trCbCompat.setAttribute('data-combo-transfer-toggle', '1');
  trCbCompat.onchange = () => {
    clearManualAllocationOverrides();
    state.transfer.enabled = trCbCompat.checked;
    renderRoomsSection();
    renderAddonsSection();
    recalculate();
  };
  compatToggleBar.append(flCbCompat, trCbCompat);

  // 4 compact add buttons: + Khách sạn | + Vé máy bay | + Xe | + Dịch vụ (6 presets menu on + Dịch vụ!)
  const addBar = mk('div', undefined, 'tt-combo-add-bar');
  addBar.setAttribute('data-combo-add-bar', '1');

  const addHotelBtn = mkBtn('+ Khách sạn', () => {
    clearManualAllocationOverrides();
    if (state.rooms.length === 1 && state.rooms[0].hasRoom === false) {
      state.rooms[0].hasRoom = true;
      renderRoomsSection();
      renderAddonsSection();
      recalculate();
      return;
    }
    addRoomCategoryInSameHotel();
  }, 'action soft');
  addHotelBtn.setAttribute('data-combo-add-room', '1');

  const addFlightBtn = mkBtn('+ Vé máy bay', () => {
    clearManualAllocationOverrides();
    state.flight.enabled = true;
    flCbCompat.checked = true;
    renderRoomsSection();
    renderAddonsSection();
    recalculate();
  }, 'action soft');
  addFlightBtn.setAttribute('data-combo-add-flight', '1');

  const addTransferBtn = mkBtn('+ Xe', () => {
    clearManualAllocationOverrides();
    state.transfer.enabled = true;
    trCbCompat.checked = true;
    renderRoomsSection();
    renderAddonsSection();
    recalculate();
  }, 'action soft');
  addTransferBtn.setAttribute('data-combo-add-transfer', '1');

  const presetBar = mk('div', undefined, 'tt-combo-preset-bar');
  presetBar.setAttribute('data-combo-preset-menu', '1');
  presetBar.hidden = !state.presetMenuOpen;

  const addMenuBtn = mkBtn('+ Dịch vụ', () => {
    state.presetMenuOpen = !state.presetMenuOpen;
    presetBar.hidden = !state.presetMenuOpen;
    addMenuBtn.setAttribute('aria-expanded', String(state.presetMenuOpen));
  }, 'action soft');
  addMenuBtn.setAttribute('data-combo-add-menu-toggle', '1');
  addMenuBtn.setAttribute('aria-expanded', String(state.presetMenuOpen));

  for (const preset of COMBO_SERVICE_PRESETS) {
    const pBtn = mkBtn(preset.label, () => {
      state.presetMenuOpen = false;
      presetBar.hidden = true;
      addMenuBtn.setAttribute('aria-expanded', 'false');
      if (preset.kind === 'flight') {
        state.flight.enabled = true;
        flCbCompat.checked = true;
        renderRoomsSection();
        renderAddonsSection();
        recalculate();
      } else if (preset.kind === 'transfer') {
        state.transfer.enabled = true;
        trCbCompat.checked = true;
        renderRoomsSection();
        renderAddonsSection();
        recalculate();
      } else {
        addServiceRow(preset);
      }
    }, 'tt-combo-preset-btn');
    pBtn.setAttribute('data-combo-preset', preset.id);
    if (preset.isCompatAddService) {
      pBtn.setAttribute('data-combo-add-service', '1');
    }
    presetBar.append(pBtn);
  }

  addBar.append(addHotelBtn, addFlightBtn, addTransferBtn, addMenuBtn);
  addonsCard.append(addonsHead, svcColHead, servicesListWrap, compatToggleBar, addBar, presetBar, svcSubtotalRow);

  const computeServiceRowDisplay = (srv) => {
    if (!srv || srv.enabled === false) return { text: 'Tạm tắt', missing: false };
    if (srv.included) return { text: '0đ', missing: false };
    const counts = getPassengerCountsNow();
    const qty = Math.max(1, Math.floor(Number(srv.quantity || 1)));
    if (srv.pricingMode === 'package') {
      const p = parseVndInteger(srv.packageAmount);
      return p === null ? { text: 'Chưa nhập', missing: true } : { text: formatVndDisplay(p * qty), missing: false };
    }
    let sum = 0;
    let miss = false;
    if (srv.applyAdults !== false && counts.adults > 0) {
      const ap = parseVndInteger(srv.adultPrice);
      if (ap === null) miss = true;
      else sum += ap * qty * counts.adults;
    }
    if (srv.applyChildren && counts.children > 0) {
      const cp = parseVndInteger(srv.childPrice);
      if (cp === null) miss = true;
      else sum += cp * qty * counts.children;
    }
    if (srv.applyInfants && counts.infants > 0) {
      const ip = parseVndInteger(srv.infantPrice);
      if (ip === null) miss = true;
      else sum += ip * qty * counts.infants;
    }
    return miss ? { text: 'Chưa nhập', missing: true } : { text: formatVndDisplay(sum), missing: false };
  };

  const addRoomCategoryInSameHotel = () => {
    clearManualAllocationOverrides();
    const usedKeys = new Set(state.rooms.map((r) => r.catalogKey || r.roomName));
    const nextOpt = roomCatalog.find((c) => !usedKeys.has(c.key) && !usedKeys.has(c.roomName)) || roomCatalog[0] || null;
    const nextIdx = state.rooms.length;
    state.rooms.push({
      id: `rm-${Date.now()}-${nextIdx + 1}`,
      optionKey: nextOpt?.optionKey || '',
      catalogKey: nextOpt?.key || '',
      roomName: nextOpt?.roomName || state.rooms[0]?.roomName || '',
      programTitle: nextOpt?.programTitle || '',
      programDisplayTitle: nextOpt?.programDisplayTitle || nextOpt?.programTitle || '',
      programId: nextOpt?.programId || '',
      roomsCount: 1,
      hasRoom: true,
      adults: 2,
      unitRoomCost: null,
      nightlyRates: [],
      surcharges: [],
      roomCost: '',
      manualRoomCost: !roomCatalog.length,
      roomStatus: 'READY',
      invalidReason: '',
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
  };

  const deriveReturnRoute = (rawRoute) => {
    const clean = String(rawRoute || '').trim();
    if (!clean) return '';
    const parts = clean.split(/\s*(?:→|->|–|-)\s*/).filter(Boolean);
    if (parts.length >= 2) return `${parts[1]} → ${parts[0]}`;
    return clean;
  };

  const renderAddonsSection = () => {
    destroyCtrlList(addonVndCtrls);
    addonsServiceListHost.replaceChildren();
    servicePriceRefs = servicePriceRefs.filter((r) => r.kind === 'room');
    flCbCompat.checked = state.flight.enabled;
    trCbCompat.checked = state.transfer.enabled;
    for (const key of [...missingIndicators.keys()]) {
      if (!key.startsWith('room_')) missingIndicators.delete(key);
    }

    // 1. Vé máy bay — Direct inline edit (1 chiều / Khứ hồi + giờ bay tùy chọn + Giá vé/người + phép nhân)
    if (state.flight.enabled) {
      const itemWrap = mk('div', undefined, 'tt-combo-svc-item');
      itemWrap.setAttribute('data-combo-flight-section', '1');
      itemWrap.setAttribute('data-combo-service-row', 'flight');

      const headLine = mk('div', undefined, 'tt-combo-svc-head-line');
      const headLeft = mk('div', undefined, 'tt-combo-svc-head-left');
      headLeft.append(mk('span', 'MB', 'tt-combo-svc-ico is-mb'));
      const headCtrl = mk('div', undefined, 'tt-combo-flight-head-ctrl');
      const flTitle = mk('div', `Vé máy bay · ${state.flight.tripType === 'oneway' ? 'Một chiều' : 'Khứ hồi'}`, 'tt-combo-svc-title');
      const sTripType = mk('select', undefined, 'tt-combo-flight-trip-select');
      sTripType.setAttribute('data-combo-flight-triptype', '1');
      sTripType.setAttribute('aria-label', 'Loại chặng vé máy bay');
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
      headCtrl.append(flTitle, sTripType);
      headLeft.append(headCtrl);

      const delBtn = mkBtn('×', () => {
        clearManualAllocationOverrides();
        state.flight.enabled = false;
        flCbCompat.checked = false;
        renderAddonsSection();
        recalculate();
      }, 'tt-combo-svc-del-btn');
      delBtn.setAttribute('data-combo-svc-delete', 'flight');
      delBtn.setAttribute('aria-label', 'Xóa vé máy bay');
      headLine.append(headLeft, delBtn);
      itemWrap.append(headLine);

      const directGrid = mk('div', undefined, 'tt-combo-svc-direct-grid');
      const leftCol = mk('div', undefined, 'tt-combo-svc-left-col');
      const rightCol = mk('div', undefined, 'tt-combo-svc-right-col');

      // Legs list (Outbound + optional Return)
      const legsWrap = mk('div', undefined, 'tt-combo-flight-legs');
      const outDateShort = formatComboDateDdMm(state.flight.outboundDate || state.fromDate) || 'Ngày đi';
      const outRow = mk('div', undefined, 'tt-combo-flight-leg-row');
      const outDateLbl = mk('span', outDateShort, 'tt-combo-flight-leg-date');
      const outPill = mk('div', undefined, 'tt-combo-flight-leg-pill');
      const iRoute = mk('input');
      iRoute.type = 'text';
      iRoute.placeholder = 'HAN → DAD';
      iRoute.value = state.flight.route;
      iRoute.setAttribute('data-combo-flight-route', '1');
      iRoute.setAttribute('aria-label', 'Chặng bay chiều đi');
      iRoute.oninput = () => {
        state.flight.route = iRoute.value;
        state.flight.staleAcknowledged = false;
        recalculate();
      };
      const outTimes = mk('div', undefined, 'tt-combo-flight-time-pair');
      const iOutDep = mk('input');
      iOutDep.type = 'time';
      iOutDep.value = state.flight.outboundDepTime;
      iOutDep.setAttribute('data-combo-flight-out-dep', '1');
      iOutDep.setAttribute('aria-label', 'Giờ cất cánh chiều đi');
      iOutDep.oninput = () => { state.flight.outboundDepTime = iOutDep.value; recalculate(); };
      const iOutArr = mk('input');
      iOutArr.type = 'time';
      iOutArr.value = state.flight.outboundArrTime;
      iOutArr.setAttribute('data-combo-flight-out-arr', '1');
      iOutArr.setAttribute('aria-label', 'Giờ hạ cánh chiều đi');
      iOutArr.oninput = () => { state.flight.outboundArrTime = iOutArr.value; recalculate(); };
      outTimes.append(iOutDep, mk('span', '–'), iOutArr);
      outPill.append(iRoute, outTimes);
      outRow.append(outDateLbl, outPill);
      legsWrap.append(outRow);

      if (state.flight.tripType !== 'oneway') {
        const retDateShort = formatComboDateDdMm(state.flight.returnDate || state.toDate) || 'Ngày về';
        const retRow = mk('div', undefined, 'tt-combo-flight-leg-row');
        const retDateLbl = mk('span', retDateShort, 'tt-combo-flight-leg-date');
        const retPill = mk('div', undefined, 'tt-combo-flight-leg-pill');
        const iRetRoute = mk('input');
        iRetRoute.type = 'text';
        iRetRoute.placeholder = 'DAD → HAN';
        iRetRoute.value = state.flight.returnRoute || deriveReturnRoute(state.flight.route);
        iRetRoute.setAttribute('data-combo-flight-return-route', '1');
        iRetRoute.setAttribute('aria-label', 'Chặng bay chiều về');
        iRetRoute.oninput = () => {
          state.flight.returnRoute = iRetRoute.value;
          recalculate();
        };
        const retTimes = mk('div', undefined, 'tt-combo-flight-time-pair');
        const iRetDep = mk('input');
        iRetDep.type = 'time';
        iRetDep.value = state.flight.returnDepTime;
        iRetDep.setAttribute('data-combo-flight-ret-dep', '1');
        iRetDep.setAttribute('aria-label', 'Giờ cất cánh chiều về');
        iRetDep.oninput = () => { state.flight.returnDepTime = iRetDep.value; recalculate(); };
        const iRetArr = mk('input');
        iRetArr.type = 'time';
        iRetArr.value = state.flight.returnArrTime;
        iRetArr.setAttribute('data-combo-flight-ret-arr', '1');
        iRetArr.setAttribute('aria-label', 'Giờ hạ cánh chiều về');
        iRetArr.oninput = () => { state.flight.returnArrTime = iRetArr.value; recalculate(); };
        retTimes.append(iRetDep, mk('span', '–'), iRetArr);
        retPill.append(iRetRoute, retTimes);
        retRow.append(retDateLbl, retPill);
        legsWrap.append(retRow);
      }

      // Compact optional details (Hãng bay, ngày đi/về riêng)
      const flOptRow = mk('div', undefined, 'tt-combo-grid-3');
      const iAirline = mk('input');
      iAirline.type = 'text';
      iAirline.placeholder = 'Hãng bay (tùy chọn)';
      iAirline.value = state.flight.airline;
      iAirline.setAttribute('data-combo-flight-airline', '1');
      iAirline.style.cssText = 'min-height:32px;padding:4px 8px;border:1px solid #DCE4E0;border-radius:7px;font:inherit;font-size:0.8rem;';
      iAirline.oninput = () => { state.flight.airline = iAirline.value; recalculate(); };

      const iOutDate = mk('input');
      iOutDate.type = 'date';
      iOutDate.value = state.flight.outboundDate || state.fromDate;
      iOutDate.setAttribute('data-combo-flight-out', '1');
      iOutDate.setAttribute('aria-label', 'Ngày bay đi');
      iOutDate.style.cssText = 'min-height:32px;padding:3px 6px;border:1px solid #DCE4E0;border-radius:7px;font:inherit;font-size:0.78rem;';
      iOutDate.onchange = () => {
        state.flight.outboundDate = iOutDate.value;
        state.flight.staleAcknowledged = false;
        outDateLbl.textContent = formatComboDateDdMm(iOutDate.value || state.fromDate) || 'Ngày đi';
        recalculate();
      };
      flOptRow.append(iAirline, iOutDate);
      if (state.flight.tripType !== 'oneway') {
        const iRetDate = mk('input');
        iRetDate.type = 'date';
        iRetDate.value = state.flight.returnDate || state.toDate;
        iRetDate.setAttribute('data-combo-flight-ret', '1');
        iRetDate.setAttribute('aria-label', 'Ngày bay về');
        iRetDate.style.cssText = 'min-height:32px;padding:3px 6px;border:1px solid #DCE4E0;border-radius:7px;font:inherit;font-size:0.78rem;';
        iRetDate.onchange = () => {
          state.flight.returnDate = iRetDate.value;
          state.flight.staleAcknowledged = false;
          renderAddonsSection();
          recalculate();
        };
        flOptRow.append(iRetDate);
      }
      leftCol.append(legsWrap, flOptRow);

      // Right column: manual-style "Giá vé/người" inputs for active passenger brackets + multiplication formula
      const counts = getPassengerCountsNow();
      const activeBandCount = (counts.adults > 0 ? 1 : 0) + (counts.children > 0 ? 1 : 0) + (counts.infants > 0 ? 1 : 0);
      const addBandControl = (count, bandKey, freeKey, title, attrName, missingCode) => {
        if (count <= 0) return;
        const box = mk('div', undefined, 'tt-combo-field');
        const lblText = activeBandCount === 1 ? 'Giá vé/người' : `Giá vé/người (${title})`;
        const { row: lblRow, badge } = makeFieldLabelWithBadge(lblText, missingCode);
        lblRow.className = 'tt-combo-price-lbl';
        box.append(lblRow);
        const inp = mk('input', undefined, 'tt-combo-price-box');
        inp.type = 'text';
        inp.inputMode = 'numeric';
        inp.placeholder = 'Nhập giá vé / người';
        inp.value = state.flight[bandKey];
        inp.disabled = state.flight[freeKey];
        inp.setAttribute(attrName, '1');
        const vndErr = mk('span', '', 'p4note');
        vndErr.style.color = '#B91C1C';
        vndErr.hidden = true;
        const vndCtrl = bindVndMoneyInput(inp, {
          allowEmpty: true,
          errorEl: vndErr,
          attachInputListener: false,
          attachBlurListener: false
        });
        addonVndCtrls.push(vndCtrl);
        inp.oninput = (ev) => {
          clearManualAllocationOverrides();
          vndCtrl.handleInput(ev);
          state.flight[bandKey] = vndCtrl.hasError ? '' : inp.value;
          lockFlightSignatureIfPresent();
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

        if (activeBandCount > 1 || bandKey !== 'adultFare') {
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
        } else {
          box.append(inp, vndErr);
        }
        rightCol.append(box);
      };

      addBandControl(counts.adults, 'adultFare', 'adultFree', 'NL', 'data-combo-flight-adult', 'flight_adult');
      addBandControl(counts.children, 'childFare', 'childFree', 'TE', 'data-combo-flight-child', 'flight_child');
      addBandControl(counts.infants, 'infantFare', 'infantFree', 'EB', 'data-combo-flight-infant', 'flight_infant');

      const flFormulaRow = mk('div', undefined, 'tt-combo-formula-row');
      flFormulaRow.setAttribute('data-combo-flight-formula', '1');
      const flFormulaExpr = mk('span', '', 'tt-combo-formula-expr');
      const flPriceEl = mk('strong', 'Chưa nhập', 'tt-combo-formula-total');
      flFormulaRow.append(flFormulaExpr, flPriceEl);
      rightCol.append(flFormulaRow);

      directGrid.append(leftCol, rightCol);
      itemWrap.append(directGrid);
      addonsServiceListHost.append(itemWrap);

      servicePriceRefs.push({
        kind: 'flight',
        priceEl: flPriceEl,
        formulaExprEl: flFormulaExpr,
        titleEl: flTitle
      });
    }

    // 2. Xe đưa đón — Direct inline edit
    if (state.transfer.enabled) {
      const trWrap = mk('div', undefined, 'tt-combo-svc-item');
      trWrap.setAttribute('data-combo-transfer-section', '1');
      trWrap.setAttribute('data-combo-service-row', 'transfer');

      const trHeadLine = mk('div', undefined, 'tt-combo-svc-head-line');
      const trHeadLeft = mk('div', undefined, 'tt-combo-svc-head-left');
      trHeadLeft.append(mk('span', 'XE', 'tt-combo-svc-ico is-xe'));
      const trTitle = mk(
        'div',
        `Xe đưa đón · ${state.transfer.direction === 'roundtrip' ? 'Khứ hồi' : (state.transfer.direction === 'pickup' ? 'Đón sân bay' : 'Tiễn sân bay')}`,
        'tt-combo-svc-title'
      );
      trHeadLeft.append(trTitle);
      const trDelBtn = mkBtn('×', () => {
        clearManualAllocationOverrides();
        state.transfer.enabled = false;
        trCbCompat.checked = false;
        renderAddonsSection();
        recalculate();
      }, 'tt-combo-svc-del-btn');
      trDelBtn.setAttribute('data-combo-svc-delete', 'transfer');
      trDelBtn.setAttribute('aria-label', 'Xóa xe đưa đón');
      trHeadLine.append(trHeadLeft, trDelBtn);
      trWrap.append(trHeadLine);

      const trGrid = mk('div', undefined, 'tt-combo-svc-direct-grid');
      const trLeftCol = mk('div', undefined, 'tt-combo-svc-left-col');
      const trRightCol = mk('div', undefined, 'tt-combo-svc-right-col');

      const trMetaRow = mk('div', undefined, 'tt-combo-grid-2');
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
        trTitle.textContent = `Xe đưa đón · ${state.transfer.direction === 'roundtrip' ? 'Khứ hồi' : (state.transfer.direction === 'pickup' ? 'Đón sân bay' : 'Tiễn sân bay')}`;
        recalculate();
      };
      lDir.append(sDir);

      const lRoute = mk('label', undefined, 'tt-combo-field');
      lRoute.append(mk('span', 'Lộ trình xe'));
      const iRoute = mk('input');
      iRoute.type = 'text';
      iRoute.value = state.transfer.route;
      iRoute.setAttribute('data-combo-transfer-route', '1');
      iRoute.oninput = () => { state.transfer.route = iRoute.value; recalculate(); };
      lRoute.append(iRoute);
      trMetaRow.append(lDir, lRoute);

      const trOptsRow = mk('div', undefined, 'tt-combo-quick-toggles');
      const bearerText = state.transfer.bearerMode === 'adults_children'
        ? 'Chia: NL + TE (đổi)'
        : 'Chia: NL (đổi)';
      const bearerBtn = mkBtn(bearerText, () => {
        state.transfer.bearerMode = state.transfer.bearerMode === 'adults' ? 'adults_children' : 'adults';
        renderAddonsSection();
        recalculate();
      }, 'tt-combo-bearer-btn');
      bearerBtn.setAttribute('data-combo-transfer-bearer', '1');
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
      incLbl.append(incCb, mk('span', 'Đã bao gồm (0đ)'));
      trOptsRow.append(bearerBtn, incLbl);
      trLeftCol.append(trMetaRow, trOptsRow);

      const lAmt = mk('div', undefined, 'tt-combo-field');
      lAmt.setAttribute('data-combo-money-wrap', 'transfer_amount');
      const { row: amtLbl, badge: amtBadge } = makeFieldLabelWithBadge('Giá xe/chuyến (VND)', 'transfer_amount');
      amtLbl.className = 'tt-combo-price-lbl';
      lAmt.append(amtLbl);
      const iAmt = mk('input', undefined, 'tt-combo-price-box');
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
        attachInputListener: false,
        attachBlurListener: false
      });
      addonVndCtrls.push(amtVndCtrl);
      iAmt.oninput = (ev) => {
        clearManualAllocationOverrides();
        amtVndCtrl.handleInput(ev);
        state.transfer.totalAmount = amtVndCtrl.hasError ? '' : iAmt.value;
        lockTransferSignatureIfPresent();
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

      const trFormulaRow = mk('div', undefined, 'tt-combo-formula-row');
      const trFormulaExpr = mk('span', '× 1 chuyến =', 'tt-combo-formula-expr');
      const trPriceEl = mk('strong', state.transfer.includedInRoom ? '0đ' : 'Chưa nhập', 'tt-combo-formula-total');
      trFormulaRow.append(trFormulaExpr, trPriceEl);
      trRightCol.append(lAmt, trFormulaRow);

      trGrid.append(trLeftCol, trRightCol);
      trWrap.append(trGrid);
      addonsServiceListHost.append(trWrap);

      servicePriceRefs.push({ kind: 'transfer', priceEl: trPriceEl, formulaExprEl: trFormulaExpr, titleEl: trTitle });
    }

    // 3. Dịch vụ thêm — Direct inline edit
    state.services.forEach((srv, sIdx) => {
      const editorKey = `service:${sIdx}`;
      const srvWrap = mk('div', undefined, srv.enabled ? 'tt-combo-svc-item' : 'tt-combo-svc-item is-disabled');
      srvWrap.setAttribute('data-combo-service-idx', String(sIdx));
      srvWrap.setAttribute('data-combo-service-row', editorKey);

      const headLine = mk('div', undefined, 'tt-combo-svc-head-line');
      const headLeft = mk('div', undefined, 'tt-combo-svc-head-left');
      const isTicketIco = srv.preset === 'ticket' || /vé|cáp|tour/i.test(String(srv.name || ''));
      headLeft.append(mk('span', isTicketIco ? 'VÉ' : 'DV', 'tt-combo-svc-ico is-ve'));
      const enLbl = mk('label', undefined, 'tt-combo-check');
      const enCb = mk('input');
      enCb.type = 'checkbox';
      enCb.checked = srv.enabled;
      enCb.setAttribute('data-combo-srv-enabled', '1');
      enCb.onchange = () => {
        clearManualAllocationOverrides();
        srv.enabled = enCb.checked;
        renderAddonsSection();
        recalculate();
      };
      const srvTitle = mk('strong', `${srv.name || `Dịch vụ #${sIdx + 1}`}${srv.enabled ? '' : ' (Tạm tắt)'}`);
      enLbl.append(enCb, srvTitle);
      headLeft.append(enLbl);

      const delBtn = mkBtn('×', () => {
        clearManualAllocationOverrides();
        state.services.splice(sIdx, 1);
        renderAddonsSection();
        recalculate();
      }, 'tt-combo-svc-del-btn');
      delBtn.setAttribute('data-combo-srv-remove', '1');
      delBtn.setAttribute('data-combo-svc-delete', editorKey);
      delBtn.setAttribute('aria-label', `Xóa ${srv.name || 'dịch vụ'}`);
      headLine.append(headLeft, delBtn);
      srvWrap.append(headLine);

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
      lQty.append(mk('span', 'SL / lượt'));
      const iQty = mk('input');
      iQty.type = 'number';
      iQty.min = '1';
      iQty.max = '30';
      iQty.value = String(srv.quantity);
      iQty.setAttribute('data-combo-srv-qty', '1');
      iQty.oninput = () => { srv.quantity = Math.max(1, Math.floor(Number(iQty.value) || 1)); recalculate(); };
      lQty.append(iQty);

      const lMode = mk('label', undefined, 'tt-combo-field');
      lMode.append(mk('span', 'Đơn vị tính'));
      const sMode = mk('select');
      sMode.setAttribute('data-combo-srv-mode', '1');
      for (const [v, t] of [['per_person', 'Theo người (NL/TE/EB)'], ['package', 'Theo gói cả đoàn']]) {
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
      srvWrap.append(metaGrid);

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
      srvWrap.append(incLbl);

      if (!srv.included) {
        if (srv.pricingMode === 'package') {
          const pkgRow = mk('div', undefined, 'tt-combo-grid-2');
          const lPkg = mk('div', undefined, 'tt-combo-field');
          lPkg.setAttribute('data-combo-money-wrap', 'service_package');
          const pkgCode = `service_${sIdx}_amount`;
          const { row: pkgLbl, badge: pkgBadge } = makeFieldLabelWithBadge('Đơn giá gói / lượt (VND)', pkgCode);
          pkgLbl.className = 'tt-combo-price-lbl';
          lPkg.append(pkgLbl);
          const iPkg = mk('input', undefined, 'tt-combo-price-box');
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
            attachInputListener: false,
            attachBlurListener: false
          });
          addonVndCtrls.push(pkgVndCtrl);
          iPkg.oninput = (ev) => {
            clearManualAllocationOverrides();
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
          bWrap.append(mk('span', 'Nhóm chịu phí gói'));
          const bTxt = srv.bearerMode === 'adults_children'
            ? 'Chia: NL + TE (đổi)'
            : 'Chia: NL (đổi)';
          const bBtn = mkBtn(bTxt, () => {
            srv.bearerMode = srv.bearerMode === 'adults' ? 'adults_children' : 'adults';
            renderAddonsSection();
            recalculate();
          }, 'tt-combo-bearer-btn');
          bBtn.setAttribute('data-combo-srv-bearer', '1');
          bWrap.append(bBtn);
          pkgRow.append(lPkg, bWrap);
          srvWrap.append(pkgRow);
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

            const inp = mk('input', undefined, 'tt-combo-price-box');
            inp.type = 'text';
            inp.inputMode = 'numeric';
            inp.placeholder = cbGrp.checked ? 'Đơn giá (VND)' : 'Không tính';
            inp.value = srv[priceKey];
            inp.disabled = !cbGrp.checked;
            inp.setAttribute(attrKey, '1');
            const grpVndErr = mk('span', '', 'p4note');
            grpVndErr.style.color = '#B91C1C';
            grpVndErr.hidden = true;
            const grpVndCtrl = bindVndMoneyInput(inp, {
              allowEmpty: true,
              errorEl: grpVndErr,
              attachInputListener: false,
              attachBlurListener: false
            });
            addonVndCtrls.push(grpVndCtrl);
            cbGrp.onchange = () => {
              srv[applyKey] = cbGrp.checked;
              inp.disabled = !cbGrp.checked;
              inp.placeholder = cbGrp.checked ? 'Đơn giá (VND)' : 'Không tính';
              recalculate();
            };
            inp.oninput = (ev) => {
              clearManualAllocationOverrides();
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
            makeGroupCell('applyAdults', 'adultPrice', 'NL', 'data-combo-srv-adult', `service_${sIdx}_adult`),
            makeGroupCell('applyChildren', 'childPrice', 'TE', 'data-combo-srv-child', `service_${sIdx}_child`),
            makeGroupCell('applyInfants', 'infantPrice', 'EB', 'data-combo-srv-infant', `service_${sIdx}_infant`)
          );
          srvWrap.append(ppGrid);
        }
      }

      const srvDisp = computeServiceRowDisplay(srv);
      const srvFormulaRow = mk('div', undefined, 'tt-combo-formula-row');
      const srvFormulaExpr = mk('span', srv.pricingMode === 'package' ? `× ${srv.quantity} gói =` : `Thành tiền (${srv.quantity} lượt) =`, 'tt-combo-formula-expr');
      const srvPriceEl = mk('strong', srvDisp.text, srvDisp.missing ? 'tt-combo-formula-total is-missing' : 'tt-combo-formula-total');
      srvFormulaRow.append(srvFormulaExpr, srvPriceEl);
      srvWrap.append(srvFormulaRow);

      addonsServiceListHost.append(srvWrap);
      servicePriceRefs.push({ kind: 'service', idx: sIdx, srv, priceEl: srvPriceEl, formulaExprEl: srvFormulaExpr, titleEl: srvTitle });
    });
  };

  const computeRoomRowTotal = (rm) => {
    if (!rm || rm.hasRoom === false) return { text: '0đ', missing: false, total: 0 };
    const rc = parseVndInteger(rm.roomCost);
    if (rc === null || (rm.roomStatus && !['READY', 'EXACT', 'FULL_PACKAGE_READY'].includes(rm.roomStatus))) {
      return { text: rm.invalidReason ? 'Cần chọn lại' : 'Chưa nhập', missing: true, total: null };
    }
    let sum = rc;
    if (rm.singleSupplementEnabled) {
      const sup = parseVndInteger(rm.singleSupplement);
      if (sup === null) return { text: 'Chưa nhập', missing: true, total: null };
      sum += sup;
    }
    for (const sc of (Array.isArray(rm.surcharges) ? rm.surcharges : [])) {
      if (!sc || sc.enabled === false) continue;
      const scAmt = parseVndInteger(sc.amount);
      if (scAmt === null) return { text: 'Chưa nhập', missing: true, total: null };
      sum += scAmt * Math.max(1, Math.floor(Number(sc.qty || 1)));
    }
    for (const ch of (Array.isArray(rm.children) ? rm.children : [])) {
      const cs = parseVndInteger(ch.roomSurcharge ?? 0);
      if (cs === null || ch.surchargeUnconfirmed) return { text: 'Chưa nhập', missing: true, total: null };
      sum += cs;
    }
    return { text: formatVndDisplay(sum), missing: false, total: sum };
  };

  const syncServiceRowPrices = () => {
    const nights = Math.max(0, calcComboNights(state.fromDate, state.toDate));
    const counts = getPassengerCountsNow();
    let activeCount = 0;
    for (const rm of state.rooms) {
      if (rm && rm.hasRoom !== false) activeCount += 1;
    }
    if (state.flight.enabled) activeCount += 1;
    if (state.transfer.enabled) activeCount += 1;
    for (const srv of state.services) {
      if (srv && srv.enabled !== false) activeCount += 1;
    }
    svcCountPill.textContent = `${activeCount} dịch vụ`;

    const baseTotalNum = Number(latestComboResult?.componentTotals?.baseTotal || 0);
    svcSubtotalVal.textContent = formatVndDisplay(baseTotalNum);

    for (const ref of servicePriceRefs) {
      if (ref.kind === 'room' && ref.rm) {
        const info = computeRoomRowTotal(ref.rm);
        ref.priceEl.textContent = info.text;
        ref.priceEl.classList.toggle('is-missing', info.missing);
        const qty = Math.max(1, Math.floor(Number(ref.rm.roomsCount || 1)));
        const safeNights = Math.max(1, nights || 1);
        const ns = Array.isArray(ref.rm.nightlyRates) && ref.rm.nightlyRates.length > 0
          ? summarizeNightlyRateGroups(ref.rm.nightlyRates, qty)
          : null;
        if (ref.formulaExprEl) {
          if (ns?.hasRates && !ns.isUniform) {
            ref.formulaExprEl.textContent = ns.formulaLeft;
          } else {
            ref.formulaExprEl.textContent = `× ${qty} phòng × ${nights > 0 ? nights : '?'} đêm =`;
          }
        }
        if (ref.nightlyTiersEl) {
          if (ns?.hasRates && !ns.isUniform) {
            ref.nightlyTiersEl.hidden = false;
            ref.nightlyTiersEl.textContent = ns.groups
              .map((g) => `${formatVndDisplay(g.rate)}/đêm × ${g.nights} đêm${qty > 1 ? ` × ${qty} phòng` : ''} = ${formatVndDisplay(g.subtotal)}`)
              .join(' · ');
          } else {
            ref.nightlyTiersEl.hidden = true;
            ref.nightlyTiersEl.textContent = '';
          }
        }
        if (ref.subEl) {
          const rangeStr = formatComboHeaderDateRange(state.fromDate, state.toDate);
          const prog = ref.rm.programDisplayTitle || ref.rm.programTitle || '';
          const paxBits = [];
          if (ref.rm.adults) paxBits.push(`${ref.rm.adults} NL`);
          if (ref.rm.children?.length) paxBits.push(`${ref.rm.children.length} TE`);
          if (ref.rm.infants) paxBits.push(`${ref.rm.infants} EB`);
          ref.subEl.textContent = [rangeStr, `${safeNights} đêm`, paxBits.join(', '), prog].filter(Boolean).join(' · ');
        }
      } else if (ref.kind === 'flight') {
        const flMissing = missingFieldCodeSet.has('flight_adult')
          || missingFieldCodeSet.has('flight_child')
          || missingFieldCodeSet.has('flight_infant');
        const flTotal = latestComboResult?.componentTotals?.flight ?? 0;
        ref.priceEl.textContent = flMissing ? 'Chưa nhập' : formatVndDisplay(flTotal);
        ref.priceEl.classList.toggle('is-missing', flMissing);
        if (ref.formulaExprEl) {
          const flParts = [];
          if (counts.adults > 0) flParts.push(`${counts.adults} NL`);
          if (counts.children > 0) flParts.push(`${counts.children} TE`);
          if (counts.infants > 0) flParts.push(`${counts.infants} EB`);
          ref.formulaExprEl.textContent = flParts.length ? `× ${flParts.join(' + ')} =` : 'Thành tiền =';
        }
      } else if (ref.kind === 'transfer') {
        const trMissing = !state.transfer.includedInRoom && missingFieldCodeSet.has('transfer_amount');
        const trTotal = state.transfer.includedInRoom ? 0 : (latestComboResult?.componentTotals?.transfer ?? 0);
        ref.priceEl.textContent = trMissing ? 'Chưa nhập' : formatVndDisplay(trTotal);
        ref.priceEl.classList.toggle('is-missing', trMissing);
      } else if (ref.kind === 'service' && ref.srv) {
        const info = computeServiceRowDisplay(ref.srv);
        ref.priceEl.textContent = info.text;
        ref.priceEl.classList.toggle('is-missing', info.missing);
        if (ref.titleEl) {
          ref.titleEl.textContent = `${ref.srv.name || `Dịch vụ #${ref.idx + 1}`}${ref.srv.enabled ? '' : ' (Tạm tắt)'}`;
        }
      }
    }
  };

  function renderTripPaxSection() {
    tripPaxHost.replaceChildren();
    tripAgesHost.replaceChildren();
    const primaryRm = state.rooms[0];
    if (!primaryRm) return;
    const isSingleRoomEntry = state.rooms.length === 1;

    // 4 compact numeric boxes in Khối 1: Phòng | NL | TE | EB
    const lQty = mk('label', undefined, 'tt-combo-field');
    lQty.append(mk('span', 'Phòng'));
    const iQty = mk('input');
    iQty.type = 'number';
    iQty.min = '1';
    iQty.max = '20';
    iQty.value = String(isSingleRoomEntry ? Math.max(1, Math.floor(Number(primaryRm.roomsCount || 1))) : getAllocatedRoomsTotal());
    iQty.setAttribute(isSingleRoomEntry ? 'data-combo-room-qty' : 'data-combo-trip-qty', '1');
    iQty.oninput = () => {
      const nextQty = Math.max(1, Math.floor(Number(iQty.value || 1)));
      primaryRm.roomsCount = nextQty;
      state.flight.staleAcknowledged = false;
      state.transfer.staleAcknowledged = false;
      if (!primaryRm.manualRoomCost) {
        if (roomCatalog.length > 0) syncAutoRoomRates();
        else if (Number.isFinite(primaryRm.unitRoomCost) && primaryRm.unitRoomCost > 0) {
          primaryRm.roomCost = formatVndInputString(primaryRm.unitRoomCost * nextQty);
        }
      } else if (Number.isFinite(primaryRm.unitRoomCost) && primaryRm.unitRoomCost > 0 && roomCatalog.length === 0) {
        primaryRm.roomCost = formatVndInputString(primaryRm.unitRoomCost * nextQty);
      }
      syncRoomInlineStates();
      recalculate();
    };
    lQty.append(iQty);

    const lAd = mk('label', undefined, 'tt-combo-field');
    lAd.append(mk('span', 'NL'));
    const iAd = mk('input');
    iAd.type = 'number';
    iAd.min = '0';
    iAd.max = '20';
    iAd.value = String(isSingleRoomEntry ? primaryRm.adults : getPassengerCountsNow().adults);
    iAd.setAttribute(isSingleRoomEntry ? 'data-combo-room-adults' : 'data-combo-trip-adults', '1');
    iAd.oninput = () => {
      clearManualAllocationOverrides();
      const prevCounts = getPassengerCountsNow();
      primaryRm.adults = Math.max(0, Math.floor(Number(iAd.value || 0)));
      state.flight.staleAcknowledged = false;
      state.transfer.staleAcknowledged = false;
      syncAutoRoomRates();
      syncRoomInlineStates();
      const nextCounts = getPassengerCountsNow();
      if ((prevCounts.adults > 0) !== (nextCounts.adults > 0) || state.flight.enabled) {
        renderAddonsSection();
      }
      recalculate();
    };
    lAd.append(iAd);

    const lTe = mk('div', undefined, 'tt-combo-field');
    lTe.append(mk('span', 'TE'));
    const teWrap = mk('div', undefined, 'tt-combo-te-wrap');
    const iTe = mk('input');
    iTe.type = 'number';
    iTe.min = '0';
    iTe.max = '10';
    iTe.value = String(primaryRm.children.length);
    iTe.setAttribute('data-combo-room-children-count', '1');
    iTe.setAttribute('aria-label', 'Số trẻ em');
    iTe.oninput = () => {
      clearManualAllocationOverrides();
      const target = Math.max(0, Math.min(10, Math.floor(Number(iTe.value || 0))));
      while (primaryRm.children.length < target) {
        primaryRm.children.push({ age: 6, dob: '', roomSurcharge: '0', manualSurcharge: false, chargedAsAdult: false });
      }
      if (primaryRm.children.length > target) {
        primaryRm.children.length = target;
      }
      if (primaryRm.children.length === 0) clearChildAgesIfZero(0, primaryRm);
      validateRoomChildAges(primaryRm);
      state.flight.staleAcknowledged = false;
      state.transfer.staleAcknowledged = false;
      syncAutoRoomRates();
      renderRoomsSection();
      renderAddonsSection();
      recalculate();
    };
    const addChildMini = mkBtn('+', () => {
      clearManualAllocationOverrides();
      primaryRm.children.push({ age: 6, dob: '', roomSurcharge: '0', manualSurcharge: false, chargedAsAdult: false });
      validateRoomChildAges(primaryRm);
      state.flight.staleAcknowledged = false;
      state.transfer.staleAcknowledged = false;
      syncAutoRoomRates();
      renderRoomsSection();
      renderAddonsSection();
      recalculate();
    }, 'tt-combo-te-plus');
    addChildMini.setAttribute('data-combo-add-child', '1');
    addChildMini.setAttribute('aria-label', 'Thêm trẻ em');
    teWrap.append(iTe, addChildMini);
    lTe.append(teWrap);

    const lEb = mk('label', undefined, 'tt-combo-field');
    lEb.append(mk('span', 'EB'));
    const iEb = mk('input');
    iEb.type = 'number';
    iEb.min = '0';
    iEb.max = '10';
    iEb.value = String(isSingleRoomEntry ? primaryRm.infants : getPassengerCountsNow().infants);
    iEb.setAttribute(isSingleRoomEntry ? 'data-combo-room-infants' : 'data-combo-trip-infants', '1');
    iEb.oninput = () => {
      clearManualAllocationOverrides();
      primaryRm.infants = Math.max(0, Math.floor(Number(iEb.value || 0)));
      while (primaryRm.infantDobs.length < primaryRm.infants) primaryRm.infantDobs.push('');
      primaryRm.infantDobs.length = primaryRm.infants;
      state.flight.staleAcknowledged = false;
      renderRoomsSection();
      renderAddonsSection();
      recalculate();
    };
    lEb.append(iEb);

    tripPaxHost.append(lQty, lAd, lTe, lEb);

    // Inline child ages row inside Khối 1 (ONLY when children > 0; 0 stale data!)
    if (primaryRm.children.length > 0) {
      const inlineBox = mk('div', undefined, 'tt-combo-child-inline');
      const inlineRow = mk('div', undefined, 'tt-combo-child-inline-row');

      const lAgesShared = mk('label', undefined, 'tt-combo-field');
      lAgesShared.setAttribute('data-combo-child-ages-wrap', '1');
      lAgesShared.append(mk('span', 'Tuổi bé / Ngày sinh'));
      const iAgesShared = mk('input');
      iAgesShared.type = 'text';
      iAgesShared.placeholder = CHILD_AGE_INPUT_PLACEHOLDER;
      iAgesShared.value = String(primaryRm.childAgesRaw || '');
      iAgesShared.setAttribute('data-combo-child-ages-shared', '1');
      const agesErrEl = mk('div', primaryRm.childAgesError || '', 'p4note');
      agesErrEl.style.color = '#B91C1C';
      agesErrEl.setAttribute('role', 'alert');
      agesErrEl.setAttribute('data-combo-child-ages-error', '1');
      agesErrEl.hidden = !primaryRm.childAgesError;
      iAgesShared.setAttribute('aria-invalid', primaryRm.childAgesError ? 'true' : 'false');
      childAgeErrRefs.push({ rm: primaryRm, el: agesErrEl, input: iAgesShared });

      const promoteBtn = mkBtn('Chuyển sang Người lớn', () => {
        promoteAdultAgedChildrenInRoom(primaryRm);
      }, 'action soft');
      promoteBtn.setAttribute('data-combo-promote-adult', '1');
      promoteBtn.hidden = !primaryRm.hasAdultAgedChildInput;

      iAgesShared.oninput = () => {
        primaryRm.childAgesRaw = iAgesShared.value;
        validateRoomChildAges(primaryRm);
        promoteBtn.hidden = !primaryRm.hasAdultAgedChildInput;
        state.flight.staleAcknowledged = false;
        if (!primaryRm.childAgesError) syncAutoRoomRates();
        syncRoomInlineStates();
        recalculate();
      };
      iAgesShared.onchange = () => {
        primaryRm.childAgesRaw = iAgesShared.value;
        if (!promoteAdultAgedChildrenInRoom(primaryRm)) iAgesShared.oninput();
      };
      iAgesShared.onblur = () => {
        primaryRm.childAgesRaw = iAgesShared.value;
        promoteAdultAgedChildrenInRoom(primaryRm);
      };
      lAgesShared.append(iAgesShared);

      const rmChildBtn = mkBtn('Bớt 1 TE', () => {
        clearManualAllocationOverrides();
        primaryRm.children.pop();
        if (primaryRm.children.length === 0) clearChildAgesIfZero(0, primaryRm);
        validateRoomChildAges(primaryRm);
        state.flight.staleAcknowledged = false;
        renderRoomsSection();
        renderAddonsSection();
        recalculate();
      }, 'tt-combo-svc-mini-btn');
      rmChildBtn.setAttribute('data-combo-remove-child', '1');

      inlineRow.append(lAgesShared, rmChildBtn);
      inlineBox.append(inlineRow, mk('span', CHILD_AGE_INPUT_HINT, 'p4note'), agesErrEl, promoteBtn);
      tripAgesHost.append(inlineBox);
    }

    if (primaryRm.infants > 0) {
      const infDobGrid = mk('div', undefined, 'tt-combo-grid-2');
      for (let infIdx = 0; infIdx < primaryRm.infants; infIdx++) {
        const lDob = mk('label', undefined, 'tt-combo-field');
        lDob.append(mk('span', `Ngày sinh Em bé ${infIdx + 1} (kiểm tra tuổi bay)`));
        const iDob = mk('input');
        iDob.type = 'date';
        iDob.value = primaryRm.infantDobs[infIdx] || '';
        iDob.setAttribute('data-combo-infant-dob', '1');
        iDob.onchange = () => { primaryRm.infantDobs[infIdx] = iDob.value; recalculate(); };
        lDob.append(iDob);
        infDobGrid.append(lDob);
      }
      tripAgesHost.append(infDobGrid);
    }
  }

  // Render Rooms inside Khối 2 (Direct-edit T28-M03: Giá phòng/đêm + phép nhân + + Thêm hạng phòng + + Phụ thu) + Khối 1 pax bar
  function renderRoomsSection() {
    destroyCtrlList(roomVndCtrls);
    roomRowRefs = [];
    childAgeErrRefs = [];
    servicePriceRefs = servicePriceRefs.filter((r) => r.kind !== 'room');
    roomsServiceListHost.replaceChildren();
    for (const key of [...missingIndicators.keys()]) {
      if (key.startsWith('room_')) missingIndicators.delete(key);
    }

    renderTripPaxSection();

    const roomNameCounts = new Map();
    for (const c of roomCatalog) {
      roomNameCounts.set(c.roomName, (roomNameCounts.get(c.roomName) || 0) + 1);
    }

    if (state.rooms.length >= 2) {
      const compareBar = mk('div', undefined, 'tt-mode-switch-bar');
      compareBar.setAttribute('data-combo-room-compare-bar', '1');
      const altBtn = mkBtn(
        'Phương án thay thế (tách tổng, chọn 1)',
        () => {
          state.roomCompareMode = 'alternative';
          renderRoomsSection();
          renderAddonsSection();
          recalculate();
        },
        state.roomCompareMode === 'alternative' ? 'tt-mode-switch-btn is-active' : 'tt-mode-switch-btn'
      );
      altBtn.setAttribute('data-combo-room-mode-btn', 'alternative');
      const combBtn = mkBtn(
        'Đặt gộp (cộng tổng dịch vụ)',
        () => {
          state.roomCompareMode = 'combined';
          renderRoomsSection();
          renderAddonsSection();
          recalculate();
        },
        state.roomCompareMode !== 'alternative' ? 'tt-mode-switch-btn is-active' : 'tt-mode-switch-btn'
      );
      combBtn.setAttribute('data-combo-room-mode-btn', 'combined');
      compareBar.append(altBtn, combBtn);
      roomsServiceListHost.append(compareBar);
    } else if (state.roomCompareMode === 'alternative') {
      state.roomCompareMode = 'combined';
    }

    const nightsNow = Math.max(1, calcComboNights(state.fromDate, state.toDate) || 1);
    const isMultiRoomEntry = state.rooms.length >= 2;

    state.rooms.forEach((rm, rIdx) => {
      if (rm.hasRoom === false) return;
      if (!Array.isArray(rm.surcharges)) rm.surcharges = [];
      const roomNum = rIdx + 1;
      const isPrimary = rIdx === 0;
      const isAlt = state.roomCompareMode === 'alternative' && state.rooms.length >= 2;
      const editorKey = `room:${rIdx}`;

      const itemWrap = mk('div', undefined, 'tt-combo-svc-item');
      itemWrap.setAttribute('data-combo-room-idx', String(rIdx));
      itemWrap.setAttribute('data-combo-room-role', isPrimary ? 'primary' : 'additional');
      itemWrap.setAttribute('data-combo-room-mode', isAlt ? 'alternative' : 'combined');
      itemWrap.setAttribute('data-combo-service-row', editorKey);

      const headLine = mk('div', undefined, 'tt-combo-svc-head-line');
      const headLeft = mk('div', undefined, 'tt-combo-svc-head-left');
      headLeft.append(mk('span', 'KS', 'tt-combo-svc-ico is-ks'));
      const svcInfo = mk('div', undefined, 'tt-combo-svc-info');
      const hotelTitleTxt = state.hotelName || (isAlt ? `Phương án ${roomNum}` : 'Khách sạn');
      const rmDisplayTitle = isAlt
        ? `Phương án ${roomNum} · ${hotelTitleTxt}`
        : hotelTitleTxt;
      const rmTitleEl = mk('div', rmDisplayTitle, 'tt-combo-svc-title');
      const qtyNow = Math.max(1, Math.floor(Number(rm.roomsCount || 1)));
      const progNow = rm.programDisplayTitle || rm.programTitle || '';
      const rangeStr = formatComboHeaderDateRange(state.fromDate, state.toDate);
      const paxBits = [];
      if (rm.adults) paxBits.push(`${rm.adults} NL`);
      if (rm.children?.length) paxBits.push(`${rm.children.length} TE`);
      if (rm.infants) paxBits.push(`${rm.infants} EB`);
      const rmSubEl = mk(
        'div',
        [rangeStr, `${nightsNow} đêm`, paxBits.join(', '), progNow].filter(Boolean).join(' · '),
        'tt-combo-svc-sub'
      );
      svcInfo.append(rmTitleEl, rmSubEl);
      headLeft.append(svcInfo);

      const delBtn = mkBtn('×', () => {
        clearManualAllocationOverrides();
        if (state.rooms.length > 1) {
          state.rooms.splice(rIdx, 1);
        } else {
          rm.hasRoom = false;
          rm.roomCost = '';
          rm.nightlyRates = [];
          rm.invalidReason = '';
        }
        state.flight.staleAcknowledged = false;
        state.transfer.staleAcknowledged = false;
        syncAutoRoomRates();
        renderRoomsSection();
        renderAddonsSection();
        recalculate();
      }, 'tt-combo-svc-del-btn');
      delBtn.setAttribute('data-combo-remove-room', '1');
      delBtn.setAttribute('data-combo-svc-delete', editorKey);
      delBtn.setAttribute('aria-label', 'Xóa hạng phòng');
      headLine.append(headLeft, delBtn);
      itemWrap.append(headLine);

      const invalidEl = mk('div', rm.invalidReason || '', 'tt-combo-room-invalid-banner');
      invalidEl.setAttribute('data-combo-room-invalid', String(rIdx));
      invalidEl.hidden = !rm.invalidReason;
      itemWrap.append(invalidEl);

      // Direct 2-column grid: Left (Hạng phòng + Số phòng + links) | Right (Giá phòng/đêm + formula + total)
      const directGrid = mk('div', undefined, 'tt-combo-svc-direct-grid');
      const leftCol = mk('div', undefined, 'tt-combo-svc-left-col');
      const rightCol = mk('div', undefined, 'tt-combo-svc-right-col');

      const roomBar = mk('div', undefined, 'tt-combo-svc-room-bar');
      const lRoomName = mk('label', undefined, 'tt-combo-field');
      lRoomName.append(mk('span', isPrimary ? 'Hạng phòng' : `Hạng phòng #${roomNum}`));
      if (roomCatalog.length > 0) {
        const sel = mk('select');
        sel.setAttribute('data-combo-room-select', '1');
        const matchedCand = findCatalogCandidatesForRoom(roomCatalog, rm)[0] || null;
        const hasCatalogMixedMarkets = new Set(roomCatalog.map((c) => c.marketCode || c.market).filter(Boolean)).size > 1;
        for (const cand of roomCatalog) {
          const isDupName = (roomNameCounts.get(cand.roomName) || 0) > 1;
          const progDisp = cand.programDisplayTitle || cand.programTitle || '';
          const lbl = ((isDupName || hasCatalogMixedMarkets) && progDisp) ? `${cand.roomName} — ${progDisp}` : cand.roomName;
          const opt = mk('option', lbl);
          opt.value = cand.key;
          opt.setAttribute('data-room-name', cand.roomName);
          if (progDisp) opt.setAttribute('data-program-title', progDisp);
          if (cand.rawMarketLabel || cand.marketLabel) opt.setAttribute('data-market', cand.rawMarketLabel || cand.marketLabel);
          sel.append(opt);
        }
        if (!matchedCand) {
          const invalidOpt = mk('option', `${rm.roomName} (Không khả dụng — vui lòng chọn lại)`);
          invalidOpt.value = '__invalid__';
          invalidOpt.disabled = true;
          sel.insertBefore(invalidOpt, sel.firstChild);
          sel.value = '__invalid__';
        } else {
          sel.value = matchedCand.key;
        }
        sel.onchange = () => {
          const picked = roomCatalog.find((c) => c.key === sel.value) || roomCatalog.find((c) => c.roomName === sel.value);
          if (picked) {
            rm.roomName = picked.roomName;
            rm.programTitle = picked.programTitle || '';
            rm.programDisplayTitle = picked.programDisplayTitle || picked.programTitle || '';
            rm.programId = picked.programId || '';
            rm.market = picked.market || '';
            rm.marketCode = picked.marketCode || '';
            rm.rawMarketLabel = picked.rawMarketLabel || '';
            rm.marketLabel = picked.marketLabel || '';
            rm.catalogKey = picked.key;
            rm.optionKey = picked.optionKey || '';
            rm.manualRoomCost = false;
            rm.nightlyRates = [];
            rm.invalidReason = '';
            syncAutoRoomRates();
            renderRoomsSection();
            recalculate();
          }
        };
        lRoomName.append(sel);
      } else {
        const iRn = mk('input');
        iRn.type = 'text';
        iRn.placeholder = 'Nhập hạng phòng';
        iRn.value = rm.roomName;
        iRn.setAttribute('data-combo-room-name', '1');
        iRn.oninput = () => { rm.roomName = iRn.value; recalculate(); };
        lRoomName.append(iRn);
      }

      const lQtyInline = mk('label', undefined, 'tt-combo-field');
      lQtyInline.append(mk('span', 'Số phòng'));
      const iRoomQty = mk('input');
      iRoomQty.type = 'number';
      iRoomQty.min = '1';
      iRoomQty.max = '20';
      iRoomQty.value = String(qtyNow);
      if (isMultiRoomEntry) iRoomQty.setAttribute('data-combo-room-qty', '1');
      else iRoomQty.setAttribute('data-combo-room-qty-inline', '1');
      iRoomQty.oninput = () => {
        const nextQty = Math.max(1, Math.floor(Number(iRoomQty.value || 1)));
        rm.roomsCount = nextQty;
        state.flight.staleAcknowledged = false;
        state.transfer.staleAcknowledged = false;
        const nsCur = Array.isArray(rm.nightlyRates) && rm.nightlyRates.length > 0
          ? summarizeNightlyRateGroups(rm.nightlyRates, nextQty)
          : null;
        if (!rm.manualRoomCost && roomCatalog.length > 0) {
          syncAutoRoomRates();
        } else if (nsCur?.hasRates) {
          rm.roomCost = formatVndInputString(nsCur.grandTotal);
          rm.unitRoomCost = nsCur.perRoomTotal;
          iCost.value = rm.roomCost;
        } else if (Number.isFinite(rm.unitRoomCost) && rm.unitRoomCost > 0) {
          rm.roomCost = formatVndInputString(rm.unitRoomCost * nextQty);
          iCost.value = rm.roomCost;
        }
        if (!isMultiRoomEntry) {
          const k1Qty = tripPaxHost.querySelector('[data-combo-room-qty="1"]');
          if (k1Qty) k1Qty.value = String(nextQty);
        }
        syncRoomInlineStates();
        recalculate();
      };
      lQtyInline.append(iRoomQty);
      roomBar.append(lRoomName, lQtyInline);
      leftCol.append(roomBar);

      if (isMultiRoomEntry) {
        const paxSubGrid = mk('div', undefined, 'tt-combo-grid-2');
        const lAdults = mk('label', undefined, 'tt-combo-field');
        lAdults.append(mk('span', 'Người lớn (>= 12 tuổi)'));
        const iAdults = mk('input');
        iAdults.type = 'number';
        iAdults.min = '0';
        iAdults.max = '20';
        iAdults.value = String(rm.adults);
        iAdults.setAttribute('data-combo-room-adults', '1');
        iAdults.oninput = () => {
          clearManualAllocationOverrides();
          const prevCounts = getPassengerCountsNow();
          rm.adults = Math.max(0, Math.floor(Number(iAdults.value || 0)));
          state.flight.staleAcknowledged = false;
          state.transfer.staleAcknowledged = false;
          syncAutoRoomRates();
          syncRoomInlineStates();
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
          clearManualAllocationOverrides();
          rm.infants = Math.max(0, Math.floor(Number(iInfants.value || 0)));
          while (rm.infantDobs.length < rm.infants) rm.infantDobs.push('');
          rm.infantDobs.length = rm.infants;
          state.flight.staleAcknowledged = false;
          renderRoomsSection();
          renderAddonsSection();
          recalculate();
        };
        lInfants.append(iInfants);
        paxSubGrid.append(lAdults, lInfants);
        leftCol.append(paxSubGrid);
      }

      // Right column: manual-style "Giá phòng/đêm" + formula line + multi-night tier breakdown
      const costCode = `room_${roomNum}_cost`;
      const { row: nightlyLbl, badge: costBadge } = makeFieldLabelWithBadge('Giá phòng/đêm', costCode);
      nightlyLbl.className = 'tt-combo-price-lbl';

      const nsInit = Array.isArray(rm.nightlyRates) && rm.nightlyRates.length > 0
        ? summarizeNightlyRateGroups(rm.nightlyRates, qtyNow)
        : null;
      const parsedTotalNow = parseVndInteger(rm.roomCost);
      let initNightlyStr = '';
      if (nsInit?.hasRates && nsInit.isUniform) {
        initNightlyStr = formatVndInputString(nsInit.uniformRate);
      } else if (!nsInit?.hasRates && parsedTotalNow !== null) {
        initNightlyStr = formatVndInputString(Math.round(parsedTotalNow / (qtyNow * nightsNow)));
      }

      const iNightly = mk('input', undefined, 'tt-combo-price-box');
      iNightly.type = 'text';
      iNightly.inputMode = 'numeric';
      iNightly.placeholder = nsInit?.hasRates && !nsInit.isUniform ? 'Nhiều mức giá theo đêm' : 'VD: 3.700.000';
      iNightly.value = initNightlyStr;
      iNightly.setAttribute('data-combo-room-nightly-rate', '1');
      iNightly.setAttribute('aria-label', 'Giá phòng mỗi đêm (VND)');

      const costVndErr = mk('span', '', 'p4note');
      costVndErr.style.color = '#B91C1C';
      costVndErr.hidden = true;
      const nightlyVndCtrl = bindVndMoneyInput(iNightly, {
        allowEmpty: true,
        errorEl: costVndErr,
        attachInputListener: false,
        attachBlurListener: false
      });
      roomVndCtrls.push(nightlyVndCtrl);

      // Hidden/compat total roomCost input keeping backward-compatibility with [data-combo-room-cost="1"]
      const iCost = mk('input', undefined, 'tt-combo-sr-only');
      iCost.type = 'text';
      iCost.value = rm.roomCost;
      iCost.setAttribute('data-combo-room-cost', '1');
      iCost.setAttribute('aria-hidden', 'true');
      iCost.tabIndex = -1;
      iCost.oninput = () => {
        clearManualAllocationOverrides();
        const parsedManual = parseVndInteger(iCost.value);
        rm.roomCost = parsedManual !== null ? formatVndInputString(parsedManual) : '';
        rm.nightlyRates = [];
        const curQty = Math.max(1, Math.floor(Number(rm.roomsCount || 1)));
        const curNights = Math.max(1, calcComboNights(state.fromDate, state.toDate) || 1);
        if (parsedManual !== null) {
          rm.unitRoomCost = Math.round(parsedManual / curQty);
          iNightly.value = formatVndInputString(Math.round(parsedManual / (curQty * curNights)));
        } else {
          rm.unitRoomCost = null;
          iNightly.value = '';
        }
        rm.manualRoomCost = true;
        rm.roomStatus = 'READY';
        rm.invalidReason = '';
        syncRoomInlineStates();
        recalculate();
      };

      iNightly.oninput = (ev) => {
        clearManualAllocationOverrides();
        nightlyVndCtrl.handleInput(ev);
        const perNight = nightlyVndCtrl.hasError ? null : parseVndInteger(iNightly.value);
        const curQty = Math.max(1, Math.floor(Number(rm.roomsCount || 1)));
        const curNights = Math.max(1, calcComboNights(state.fromDate, state.toDate) || 1);
        if (perNight !== null) {
          rm.nightlyRates = Array.from({ length: curNights }, () => ({ date: '', rate: perNight }));
          const totalLine = perNight * curQty * curNights;
          rm.unitRoomCost = perNight * curNights;
          rm.roomCost = formatVndInputString(totalLine);
          iCost.value = rm.roomCost;
          rm.roomStatus = 'READY';
          rm.invalidReason = '';
        } else {
          rm.nightlyRates = [];
          rm.unitRoomCost = null;
          rm.roomCost = '';
          iCost.value = '';
        }
        rm.manualRoomCost = true;
        syncRoomInlineStates();
        recalculate();
      };
      iNightly.onblur = () => {
        nightlyVndCtrl.handleBlur();
        if (!nightlyVndCtrl.hasError && parseVndInteger(iNightly.value) !== null) {
          iNightly.value = formatVndInputString(iNightly.value);
        }
      };
      registerMissingTarget(costCode, iNightly, costBadge);

      const nightlyTiersEl = mk('div', '', 'tt-combo-nightly-tiers');
      nightlyTiersEl.setAttribute('data-combo-room-nightly-breakdown', '1');
      nightlyTiersEl.hidden = true;

      const rmPriceInfo = computeRoomRowTotal(rm);
      const rmFormulaRow = mk('div', undefined, 'tt-combo-formula-row');
      rmFormulaRow.setAttribute('data-combo-room-formula', '1');
      const rmFormulaExpr = mk('span', `× ${qtyNow} phòng × ${nightsNow} đêm =`, 'tt-combo-formula-expr');
      const rmPriceEl = mk('strong', rmPriceInfo.text, rmPriceInfo.missing ? 'tt-combo-formula-total is-missing' : 'tt-combo-formula-total');
      rmFormulaRow.append(rmFormulaExpr, rmPriceEl);

      rightCol.append(nightlyLbl, iNightly, iCost, costVndErr, nightlyTiersEl, rmFormulaRow);
      directGrid.append(leftCol, rightCol);
      itemWrap.append(directGrid);

      // Inline surcharges list (+ Phụ thu, single supplement, child surcharges)
      const hasAnySurcharges = rm.surcharges.length > 0 || rm.singleSupplementEnabled || rm.children.length > 0;
      if (hasAnySurcharges) {
        const scWrap = mk('div', undefined, 'tt-combo-surcharge-list');
        scWrap.setAttribute('data-combo-room-surcharges', String(rIdx));

        rm.surcharges.forEach((sc, scIdx) => {
          const scRow = mk('div', undefined, 'tt-combo-surcharge-row');
          const iScName = mk('input');
          iScName.type = 'text';
          iScName.placeholder = 'Tên phụ thu (VD: Giường phụ)';
          iScName.value = sc.name || '';
          iScName.setAttribute('data-combo-surcharge-name', String(scIdx));
          iScName.oninput = () => { sc.name = iScName.value; recalculate(); };

          const iScAmt = mk('input');
          iScAmt.type = 'text';
          iScAmt.inputMode = 'numeric';
          iScAmt.placeholder = 'Đơn giá VND';
          iScAmt.value = sc.amount || '';
          iScAmt.setAttribute('data-combo-surcharge-amount', String(scIdx));
          const scVndCtrl = bindVndMoneyInput(iScAmt, { allowEmpty: true, attachInputListener: false });
          roomVndCtrls.push(scVndCtrl);
          iScAmt.oninput = (ev) => {
            clearManualAllocationOverrides();
            scVndCtrl.handleInput(ev);
            sc.amount = scVndCtrl.hasError ? '' : iScAmt.value;
            recalculate();
          };

          const iScQty = mk('input');
          iScQty.type = 'number';
          iScQty.min = '1';
          iScQty.max = '30';
          iScQty.value = String(Math.max(1, Math.floor(Number(sc.qty || 1))));
          iScQty.setAttribute('data-combo-surcharge-qty', String(scIdx));
          iScQty.oninput = () => {
            sc.qty = Math.max(1, Math.floor(Number(iScQty.value || 1)));
            recalculate();
          };

          const scDelBtn = mkBtn('×', () => {
            clearManualAllocationOverrides();
            rm.surcharges.splice(scIdx, 1);
            renderRoomsSection();
            recalculate();
          }, 'tt-combo-svc-del-btn');
          scDelBtn.setAttribute('aria-label', 'Xóa phụ thu');
          scRow.append(iScName, iScAmt, iScQty, scDelBtn);
          scWrap.append(scRow);
        });

        if (rm.singleSupplementEnabled) {
          const supRowWrap = mk('div', undefined, 'tt-combo-field');
          const supCode = `room_${roomNum}_single_supplement`;
          const { row: supRow, badge: supBadge } = makeFieldLabelWithBadge('Phụ thu phòng đơn (VND)', supCode);
          supRowWrap.append(supRow);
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
          registerMissingTarget(supCode, iSup, supBadge);
          supRowWrap.append(iSup, supVndErr);
          scWrap.append(supRowWrap);
        }

        if (rm.children.length > 0) {
          rm.children.forEach((ch, cIdx) => {
            const cRow = mk('div', undefined, 'tt-combo-child-row');
            const lSur = mk('div', undefined, 'tt-combo-field');
            lSur.setAttribute('data-combo-money-wrap', 'child_surcharge');
            lSur.append(mk('span', `Phụ thu phòng TE ${cIdx + 1} cả kỳ (VND)`));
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
              attachInputListener: false,
              attachBlurListener: false
            });
            roomVndCtrls.push(surVndCtrl);
            iSur.oninput = (ev) => {
              clearManualAllocationOverrides();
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

            cRow.append(lSur, asAdLbl);
            scWrap.append(cRow);
          });
        }
        itemWrap.append(scWrap);
      }

      // Footer action links inside Hotel item: + Thêm hạng phòng (left) | + Phụ thu (right)
      const ksFoot = mk('div', undefined, 'tt-combo-ks-footer-links');
      const addRoomCatBtn = mkBtn('+ Thêm hạng phòng', addRoomCategoryInSameHotel, 'tt-combo-inline-link-btn');
      addRoomCatBtn.setAttribute('data-combo-add-room-category', '1');
      const addSurchargeBtn = mkBtn('+ Phụ thu', () => {
        clearManualAllocationOverrides();
        rm.surcharges.push({ id: `sc-${Date.now()}`, name: 'Phụ thu', amount: '', qty: 1, enabled: true });
        renderRoomsSection();
        recalculate();
      }, 'tt-combo-inline-link-btn');
      addSurchargeBtn.setAttribute('data-combo-add-room-surcharge', '1');
      ksFoot.append(addRoomCatBtn, addSurchargeBtn);
      itemWrap.append(ksFoot);

      roomRowRefs.push({ rm, invalidEl, costInput: iCost, nightlyInput: iNightly });
      servicePriceRefs.push({
        kind: 'room',
        idx: rIdx,
        rm,
        priceEl: rmPriceEl,
        formulaExprEl: rmFormulaExpr,
        nightlyTiersEl,
        subEl: rmSubEl,
        titleEl: rmTitleEl
      });
      roomsServiceListHost.append(itemWrap);
    });
  }

  // =========================================================================
  // KHỐI 3 — Cộng lãi/khách ([3.1]: Bỏ hoàn toàn %, 3 ô VND NL/TE/EB 1 hàng không spinner, 6 mức 0đ..+500k, đúng 1 dòng phép tính lãi)
  // =========================================================================
  const profitCard = mk('section', undefined, 'tt-combo-card');
  profitCard.setAttribute('data-combo-block', '3');
  let profitFormulaExprEl = null;
  let profitFormulaValEl = null;
  let activeProfitGroup = 'adult';
  let profitInputMap = { adult: null, child: null, infant: null };
  let profitCellMap = { adult: null, child: null, infant: null };
  let profitChipEls = [];

  const PROFIT_QUICK_PRESETS = [
    { value: 0, label: '0đ' },
    { value: 50000, label: '+50k' },
    { value: 100000, label: '+100k' },
    { value: 200000, label: '+200k' },
    { value: 300000, label: '+300k' },
    { value: 500000, label: '+500k' }
  ];

  const destroyProfitCmis = () => {
    for (const inst of profitCmiInsts) {
      try { inst.destroy(); } catch (_) {}
    }
    profitCmiInsts = [];
    profitInputMap = { adult: null, child: null, infant: null };
    profitCellMap = { adult: null, child: null, infant: null };
    profitChipEls = [];
  };

  const syncActiveProfitHighlight = () => {
    for (const k of ['adult', 'child', 'infant']) {
      profitCellMap[k]?.classList?.toggle('is-active-target', activeProfitGroup === k);
    }
    const activeRaw = state.profit[activeProfitGroup];
    const activeVal = activeRaw === '' ? (activeProfitGroup === 'adult' ? null : 0) : parseVndInteger(activeRaw);
    for (const { value, btn } of profitChipEls) {
      btn.classList.toggle('is-active', activeVal !== null && activeVal === value);
    }
  };

  const syncProfitSummary = () => {
    if (!resolveProfitPermission()) return;
    const res = latestComboResult;
    const countsNow = getPassengerCountsNow();
    const gs = res?.groupSummary || {
      adult: { count: countsNow.adults, profitPerPax: parseVndInteger(state.profit.adult) ?? 0 },
      child: { count: countsNow.children, profitPerPax: parseVndInteger(state.profit.child) ?? 0 },
      infant: { count: countsNow.infants, profitPerPax: parseVndInteger(state.profit.infant) ?? 0 }
    };
    const calcLine = formatProfitCalculationLine(gs);
    if (profitFormulaExprEl) profitFormulaExprEl.textContent = calcLine.formulaLeft;
    if (profitFormulaValEl) profitFormulaValEl.textContent = calcLine.displayTotal;
    syncActiveProfitHighlight();
  };

  const renderProfitSection = () => {
    destroyProfitCmis();
    profitCard.replaceChildren();
    profitFormulaExprEl = null;
    profitFormulaValEl = null;
    if (!resolveProfitPermission()) {
      profitCard.hidden = true;
      return;
    }
    profitCard.hidden = false;
    state.profitOpen = true;

    const head = mk('div', undefined, 'tt-combo-card-head');
    const toggleBtn = mkBtn(
      'Cộng lãi/khách',
      (ev) => {
        if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
        state.profitOpen = true;
        syncActiveProfitHighlight();
      },
      'tt-combo-k3-title-btn'
    );
    toggleBtn.setAttribute('data-combo-profit-toggle', '1');
    toggleBtn.setAttribute('aria-expanded', 'true');
    head.append(toggleBtn);
    profitCard.append(head);

    const panel = mk('div', undefined, 'tt-combo-profit-panel');
    panel.setAttribute('data-combo-profit-panel', '1');
    const pGrid = mk('div', undefined, 'tt-combo-profit-3col');

    const makeProfitField = (key, shortLbl, ariaLbl, attr) => {
      const cell = mk('div', undefined, 'tt-combo-profit-cell');
      cell.setAttribute('data-combo-profit-group', key);
      cell.append(mk('span', shortLbl, 'tt-combo-profit-cell-lbl'));

      const inp = mk('input', undefined, 'tt-combo-profit-input');
      inp.type = 'text';
      inp.inputMode = 'numeric';
      inp.autocomplete = 'off';
      inp.placeholder = '0đ';
      inp.setAttribute('aria-label', ariaLbl);
      inp.setAttribute(attr, '1');
      const initVal = state.profit[key] === '' ? null : parseVndInteger(state.profit[key]);
      inp.value = initVal === null ? '' : formatVndDot(initVal);

      const vndCtrl = bindVndMoneyInput(inp, { allowEmpty: true, attachInputListener: false, attachBlurListener: false });
      if (initVal !== null) inp.value = formatVndDot(initVal);
      profitCmiInsts.push(vndCtrl);

      inp.oninput = (ev) => {
        clearManualAllocationOverrides();
        if (ev) vndCtrl.handleInput(ev);
        const parsed = parseVndInteger(inp.value);
        state.profit[key] = parsed === null ? '' : formatVndDot(parsed);
        syncActiveProfitHighlight();
        recalculate();
      };
      inp.onblur = () => {
        const parsed = parseVndInteger(inp.value);
        if (parsed !== null) {
          const fmt = formatVndDot(parsed);
          state.profit[key] = fmt;
          inp.value = fmt;
        }
      };

      const activateGroup = () => {
        activeProfitGroup = key;
        syncActiveProfitHighlight();
      };
      cell.addEventListener('click', activateGroup);
      inp.addEventListener('focus', activateGroup);

      cell.append(inp);
      profitInputMap[key] = inp;
      profitCellMap[key] = cell;
      return cell;
    };

    pGrid.append(
      makeProfitField('adult', 'NL', 'Cộng lãi Người lớn (VND)', 'data-combo-profit-adult'),
      makeProfitField('child', 'TE', 'Cộng lãi Trẻ em (VND)', 'data-combo-profit-child'),
      makeProfitField('infant', 'EB', 'Cộng lãi Em bé (VND)', 'data-combo-profit-infant')
    );

    const presetStrip = mk('div', undefined, 'tt-combo-profit-presets');
    presetStrip.setAttribute('data-combo-profit-presets', '1');
    for (const preset of PROFIT_QUICK_PRESETS) {
      const chip = mkBtn(preset.label, () => {
        clearManualAllocationOverrides();
        const targetKey = activeProfitGroup || 'adult';
        const formatted = formatVndDot(preset.value);
        state.profit[targetKey] = formatted;
        const targetInput = profitInputMap[targetKey];
        if (targetInput) targetInput.value = formatted;
        syncActiveProfitHighlight();
        recalculate();
      }, 'tt-combo-profit-preset-chip');
      chip.setAttribute('data-combo-profit-preset', String(preset.value));
      chip.setAttribute('data-cmi-chip', String(preset.value));
      profitChipEls.push({ value: preset.value, btn: chip });
      presetStrip.append(chip);
    }

    const formulaRow = mk('div', undefined, 'tt-combo-profit-formula');
    formulaRow.setAttribute('data-combo-profit-formula', '1');
    formulaRow.setAttribute('data-combo-profit-summary', '1');
    profitFormulaExprEl = mk('span', '0đ =');
    profitFormulaValEl = mk('strong', '0đ', 'tt-combo-profit-formula-val');
    formulaRow.append(profitFormulaExprEl, profitFormulaValEl);

    panel.append(pGrid, presetStrip, formulaRow);
    profitCard.append(panel);
    syncActiveProfitHighlight();
    syncProfitSummary();
  };

  // C2. "Giá combo" ([3.1]: đổi nhãn thành "Giá combo", không lặp dòng tổng trùng thừa, giữ "Sửa phân bổ" khớp tổng 100%)
  const allocationCard = mk('div', undefined, 'tt-combo-wrap');
  allocationCard.setAttribute('data-combo-allocation-section', '1');
  let allocEditorVndCtrls = [];

  const formatAllocationGroupCellLabel = (line) => {
    if (!line) return '';
    const isAdj = /điều chỉnh chẵn gói/i.test(String(line.label || ''));
    if (line.group === 'child') {
      const agesText = String(line.ageLabel || '').trim()
        || (Array.isArray(line.ages) && line.ages.length > 0 ? `${line.ages.join(', ')} tuổi` : '');
      const base = agesText ? `Trẻ em (${agesText})` : 'Trẻ em';
      return isAdj ? `${base} — điều chỉnh` : base;
    }
    if (line.group === 'infant') {
      return 'Em bé';
    }
    return isAdj ? 'Người lớn (điều chỉnh)' : 'Người lớn';
  };

  const getAutomaticBaselineForAllocation = () => {
    if (!state.manualAllocationOverrides) {
      return {
        lines: Array.isArray(latestComboResult?.perPersonLines) ? latestComboResult.perPersonLines : [],
        grandTotal: Number.isFinite(Number(latestComboResult?.grandTotal)) ? Math.round(Number(latestComboResult.grandTotal)) : 0
      };
    }
    const autoRes = computeComboQuote({ ...buildEngineInput(), manualAllocationOverrides: null });
    return {
      lines: Array.isArray(autoRes?.perPersonLines) ? autoRes.perPersonLines : [],
      grandTotal: Number.isFinite(Number(autoRes?.grandTotal)) ? Math.round(Number(autoRes.grandTotal)) : 0
    };
  };

  const syncAllocationCard = () => {
    destroyCtrlList(allocEditorVndCtrls);
    allocationCard.replaceChildren();
    const res = latestComboResult;
    const isAltMode = state.roomCompareMode === 'alternative' && state.rooms.length >= 2;
    const lines = (Array.isArray(res?.perPersonLines) ? res.perPersonLines : []).filter((l) => l && Math.floor(Number(l.count || 0)) > 0);
    const hasTotal = Boolean(res?.canFinalizeClientQuote && !isAltMode && Number.isFinite(Number(res?.grandTotal)) && lines.length > 0);

    const head = mk('div', undefined, 'tt-combo-card-head');
    const titleBox = mk('div', undefined, 'tt-combo-actions');
    const priceTitle = mk('h3', 'Giá combo');
    priceTitle.setAttribute('data-combo-price-section-title', '1');
    titleBox.append(priceTitle);
    if (res?.allocationReport?.manualOverrideApplied) {
      const manualBadge = mk('span', 'Đã sửa phân bổ', 'tt-combo-inherited-pill');
      manualBadge.setAttribute('data-combo-manual-alloc-badge', '1');
      titleBox.append(manualBadge);
    }
    head.append(titleBox);

    const headActs = mk('div', undefined, 'tt-combo-actions');
    if (res?.allocationReport?.manualOverrideApplied) {
      const resetQuickBtn = mkBtn('Khôi phục tự động', () => {
        state.manualAllocationOverrides = null;
        state.allocationEditorOpen = false;
        recalculate();
      }, 'tt-combo-inline-link-btn');
      resetQuickBtn.setAttribute('data-combo-reset-allocation', '1');
      headActs.append(resetQuickBtn);
    }
    if (lines.length > 1 || res?.allocationReport?.manualOverrideApplied) {
      const editAllocBtn = mkBtn(state.allocationEditorOpen ? 'Đóng phân bổ' : 'Sửa phân bổ', () => {
        if (!hasTotal) return;
        state.allocationEditorOpen = !state.allocationEditorOpen;
        syncAllocationCard();
      }, 'tt-combo-inline-link-btn');
      editAllocBtn.setAttribute('data-combo-edit-allocation', '1');
      editAllocBtn.disabled = !hasTotal;
      headActs.append(editAllocBtn);
    }
    head.append(headActs);
    allocationCard.append(head);

    if (!hasTotal) {
      if (isAltMode && Array.isArray(latestSanitizedPayload?.roomPricingLines) && latestSanitizedPayload.roomPricingLines.length > 0) {
        const altList = mk('div', undefined, 'tt-combo-price-rows');
        for (const rl of latestSanitizedPayload.roomPricingLines) {
          const row = mk('div', undefined, 'tt-combo-price-row');
          row.append(
            mk('span', rl.label, 'tt-combo-price-row-lbl'),
            mk('strong', rl.displayTotal, 'tt-combo-price-row-val')
          );
          altList.append(row);
        }
        allocationCard.append(altList);
        return;
      }
      allocationCard.append(mk('p', 'Nhập đủ giá dịch vụ và cộng lãi để xem Giá combo.', 'p4note'));
      return;
    }

    const priceRows = mk('div', undefined, 'tt-combo-price-rows');
    priceRows.setAttribute('data-combo-allocation-table', '1');
    lines.forEach((line, idx) => {
      const row = mk('div', undefined, 'tt-combo-price-row');
      row.setAttribute('data-alloc-group', line.group);
      row.setAttribute('data-alloc-index', String(idx));
      const isFree = Boolean(line.isFreeDisplay || (line.group === 'infant' && Number(line.unitPrice) === 0));
      const suffix = line.group === 'child' ? '/trẻ' : (line.group === 'infant' ? '/bé' : '/người');
      const unitStr = isFree ? 'Miễn phí' : `${formatVndDisplay(line.unitPrice)}${suffix}`;
      const lbl = lines.length === 1
        ? formatAllocationGroupCellLabel(line)
        : `${formatAllocationGroupCellLabel(line)} (${line.count})`;
      row.append(
        mk('span', lbl, 'tt-combo-price-row-lbl'),
        mk('strong', unitStr, 'tt-combo-price-row-val')
      );
      priceRows.append(row);
    });
    allocationCard.append(priceRows);

    const report = res.allocationReport || buildAllocationTransparencyReport({
      perPersonLines: lines,
      baseTotal: res.componentTotals?.baseTotal || 0,
      profitTotal: res.componentTotals?.profitTotal || 0,
      grandTotal: res.grandTotal || 0
    });
    const balanceCheck = validateComboAllocationBalance(res);
    const transEl = mk('div', '', 'tt-combo-alloc-transparency');
    transEl.setAttribute('data-combo-alloc-transparency', '1');
    if (!balanceCheck.balanced) {
      transEl.style.color = '#9E2A1A';
      transEl.textContent = balanceCheck.reason || 'Tổng phân bổ chưa khớp tổng báo giá.';
    } else if (report.manualOverrideApplied) {
      transEl.textContent = `Đã áp dụng phân bổ chỉnh tay — Tổng các nhóm khớp tuyệt đối 100% với TỔNG BÁO GIÁ (${formatVndDisplay(res.grandTotal)}).`;
    } else if (report.hasRemainderAdjustment) {
      transEl.textContent = `Có ${report.adjustedCount} dòng điều chỉnh chẵn gói để bảo đảm tổng các nhóm khớp tuyệt đối 100% với TỔNG BÁO GIÁ (${formatVndDisplay(res.grandTotal)}).`;
    } else {
      transEl.textContent = `Tổng các nhóm khớp tuyệt đối 100% với TỔNG BÁO GIÁ (${formatVndDisplay(res.grandTotal)}).`;
    }
    allocationCard.append(transEl);

    if (state.allocationEditorOpen) {
      const baseline = getAutomaticBaselineForAllocation();
      const targetGrandTotal = baseline.grandTotal || Math.round(Number(res.grandTotal || 0));
      const baseLines = baseline.lines.length === lines.length ? baseline.lines : lines;

      const editor = mk('div', undefined, 'tt-combo-alloc-editor');
      editor.setAttribute('data-combo-alloc-editor', '1');
      editor.setAttribute('role', 'region');
      editor.setAttribute('aria-label', 'Sửa phân bổ đơn giá theo nhóm đối tượng');

      editor.append(
        mk('strong', 'Sửa phân bổ đơn giá theo đối tượng'),
        mk('p', `TỔNG BÁO GIÁ cố định: ${formatVndDisplay(targetGrandTotal)} — Tổng các nhóm sau khi chỉnh phải khớp tuyệt đối 100%, không làm thay đổi tổng combo.`, 'p4note')
      );

      const draftValues = lines.map((line) => String(Math.max(0, Math.round(Number(line.unitPrice || 0)))));
      const subtotalEls = [];

      const diffBox = mk('div', '', 'tt-combo-alloc-diff is-ok');
      diffBox.setAttribute('data-combo-alloc-diff', '1');
      diffBox.setAttribute('role', 'alert');

      const saveAllocBtn = mkBtn('Lưu phân bổ', () => {
        const overridesPayload = baseLines.map((line, idx) => ({
          index: idx,
          group: line.group,
          unitPrice: draftValues[idx]
        }));
        const validated = applyManualAllocationOverrides(baseLines, overridesPayload, targetGrandTotal);
        if (!validated.ok) {
          updateEditorValidation();
          return;
        }
        state.manualAllocationOverrides = overridesPayload;
        state.allocationEditorOpen = false;
        recalculate();
        statusLine.textContent = `Đã lưu phân bổ theo đối tượng (khớp tuyệt đối ${formatVndDisplay(targetGrandTotal)}).`;
      }, 'action p4primary');
      saveAllocBtn.setAttribute('data-combo-alloc-save', '1');

      const updateEditorValidation = () => {
        const overridesPayload = baseLines.map((line, idx) => ({
          index: idx,
          group: line.group,
          unitPrice: draftValues[idx]
        }));
        const check = applyManualAllocationOverrides(baseLines, overridesPayload, targetGrandTotal);
        baseLines.forEach((line, idx) => {
          const parsedUnit = parseVndInteger(draftValues[idx]);
          const subEl = subtotalEls[idx];
          if (!subEl) return;
          if (parsedUnit === null) {
            subEl.textContent = 'Không hợp lệ';
          } else if (line.group === 'infant' && parsedUnit === 0) {
            subEl.textContent = 'Miễn phí';
          } else {
            subEl.textContent = formatVndDisplay(parsedUnit * Math.max(0, Math.floor(Number(line.count || 0))));
          }
        });
        if (check.ok) {
          diffBox.className = 'tt-combo-alloc-diff is-ok';
          diffBox.setAttribute('data-alloc-valid', '1');
          diffBox.textContent = `Khớp tuyệt đối 100% với TỔNG BÁO GIÁ (${formatVndDisplay(targetGrandTotal)}) — Độ lệch: 0đ.`;
          saveAllocBtn.disabled = false;
        } else {
          diffBox.className = 'tt-combo-alloc-diff is-err';
          diffBox.setAttribute('data-alloc-valid', '0');
          const actualTxt = Number.isFinite(Number(check.actualTotal))
            ? ` (Tổng đang nhập: ${formatVndDisplay(check.actualTotal)} / TỔNG BÁO GIÁ: ${formatVndDisplay(targetGrandTotal)})`
            : '';
          diffBox.textContent = `${check.message}${actualTxt}`;
          saveAllocBtn.disabled = true;
        }
        return check;
      };

      lines.forEach((line, idx) => {
        const row = mk('div', undefined, 'tt-combo-alloc-editor-row');
        const lblCol = mk('div', `${formatAllocationGroupCellLabel(line)} (${line.count} khách)`);
        const inpWrap = mk('div', undefined, 'tt-combo-field');
        const inp = mk('input');
        inp.type = 'text';
        inp.inputMode = 'numeric';
        inp.value = formatVndInputString(line.unitPrice);
        inp.placeholder = '0';
        inp.setAttribute('data-combo-alloc-input', String(idx));
        inp.setAttribute('data-combo-alloc-group', line.group);
        inp.setAttribute('aria-label', `Đơn giá phân bổ ${formatAllocationGroupCellLabel(line)}`);
        const vndCtrl = bindVndMoneyInput(inp, {
          allowEmpty: false,
          attachInputListener: false
        });
        allocEditorVndCtrls.push(vndCtrl);
        const onAllocInput = (ev) => {
          if (ev) vndCtrl.handleInput(ev);
          draftValues[idx] = inp.value;
          updateEditorValidation();
        };
        inp.oninput = onAllocInput;
        inp.addEventListener('change', () => {
          draftValues[idx] = inp.value;
          updateEditorValidation();
        });
        inpWrap.append(inp);

        const subEl = mk('div', line.isFreeDisplay ? 'Miễn phí' : formatVndDisplay(line.lineTotal), 'is-num');
        subEl.style.textAlign = 'right';
        subEl.style.fontWeight = '700';
        subEl.setAttribute('data-combo-alloc-line-total', String(idx));
        subtotalEls.push(subEl);

        row.append(lblCol, inpWrap, subEl);
        editor.append(row);
      });

      const editorActs = mk('div', undefined, 'tt-combo-actions');
      const resetAllocBtn = mkBtn('Khôi phục mặc định', () => {
        state.manualAllocationOverrides = null;
        state.allocationEditorOpen = false;
        recalculate();
      }, 'action soft');
      resetAllocBtn.setAttribute('data-combo-alloc-reset', '1');
      const cancelAllocBtn = mkBtn('Đóng', () => {
        state.allocationEditorOpen = false;
        syncAllocationCard();
      }, 'action soft');
      cancelAllocBtn.setAttribute('data-combo-alloc-cancel', '1');
      editorActs.append(saveAllocBtn, resetAllocBtn, cancelAllocBtn);

      editor.append(diffBox, editorActs);
      allocationCard.append(editor);
      updateEditorValidation();
    }
  };

  // Stale Warning Yellow Banner
  const staleBanner = mk('div', undefined, 'tt-combo-stale-banner');
  staleBanner.setAttribute('data-combo-stale-banner', '1');
  staleBanner.hidden = true;

  // =========================================================================
  // PANEL TỔNG TIỀN COMBO (Desktop phải / Mobile dưới Khối 3) + XEM TRƯỚC DUY NHẤT (IMG_09)
  // =========================================================================
  const safeShowModal = (dlg) => {
    if (!dlg) return;
    if (typeof dlg.showModal === 'function') {
      try { if (!dlg.open) dlg.showModal(); return; } catch (_) {}
    }
    try { dlg.setAttribute('open', ''); dlg.open = true; } catch (_) {}
  };
  const safeCloseModal = (dlg) => {
    if (!dlg) return;
    if (typeof dlg.close === 'function') {
      try { if (dlg.open) dlg.close(); } catch (_) {}
    }
    try { dlg.removeAttribute('open'); dlg.open = false; } catch (_) {}
  };

  const resultCard = mk('section', undefined, 'tt-combo-summary-card');
  resultCard.setAttribute('data-combo-public-result', '1');
  resultCard.setAttribute('data-combo-summary-panel', '1');

  const holdBadge = mk('span', 'Tạm tính, chưa giữ chỗ', 'tt-combo-hold-pill');
  holdBadge.setAttribute('data-combo-provisional-badge', '1');
  holdBadge.hidden = true;

  const alertBox = mk('div', undefined, 'tt-combo-alert-box');
  alertBox.setAttribute('data-combo-alert-box', '1');
  alertBox.hidden = true;

  const grandBar = mk('div', undefined, 'tt-combo-grand-bar');
  grandBar.setAttribute('data-combo-grand-total', '1');
  const grandEyebrow = mk('span', 'TỔNG BÁO GIÁ', 'tt-combo-grand-bar-top');
  const grandVal = mk('strong', '', 'tt-combo-grand-val');
  grandBar.append(grandEyebrow, grandVal);

  const galaNotesBox = mk('div', undefined, 'tt-combo-gala-notes');
  galaNotesBox.setAttribute('data-combo-gala-notes', '1');
  galaNotesBox.style.cssText = 'padding:10px 12px;border-radius:10px;background:#FFFBEB;border:1px solid #FDE68A;color:#78350F;font-size:13px;';
  galaNotesBox.hidden = true;

  // Single Preview Modal (<dialog> Top Layer, mounted inside root so all snapshot DOM queries stay live!)
  const previewDialog = mk('dialog', undefined, 'tt-combo-preview-modal');
  previewDialog.setAttribute('data-combo-preview-modal', '1');
  previewDialog.setAttribute('aria-modal', 'true');
  previewDialog.setAttribute('aria-label', 'Xem trước báo giá');

  const previewShell = mk('div', undefined, 'tt-combo-preview-shell');
  const previewModalHead = mk('div', undefined, 'tt-combo-preview-modal-head');
  previewModalHead.append(mk('h3', 'Xem trước báo giá'));
  const closePreviewBtn = mkBtn('Đóng', () => safeCloseModal(previewDialog), 'action soft');
  closePreviewBtn.setAttribute('data-combo-preview-close', '1');
  previewModalHead.append(closePreviewBtn);

  const previewModalBody = mk('div', undefined, 'tt-combo-preview-modal-body');

  // Brand Switcher: Times Travel | Thương hiệu của tôi (IMG_09)
  const brandSwitchBar = mk('div', undefined, 'tt-mode-switch-bar');
  brandSwitchBar.setAttribute('data-combo-brand-switch', '1');
  brandSwitchBar.setAttribute('role', 'tablist');
  const brandTimesBtn = mkBtn('Times Travel', () => {
    state.branding.mode = 'times';
    writeComboBrandConfig(state.branding, doc);
    syncPreviewBrandUi();
  }, 'tt-mode-switch-btn');
  brandTimesBtn.setAttribute('data-combo-brand-mode', 'times');
  const brandCustomBtn = mkBtn('Thương hiệu của tôi', () => {
    state.branding.mode = 'custom';
    writeComboBrandConfig(state.branding, doc);
    syncPreviewBrandUi();
  }, 'tt-mode-switch-btn');
  brandCustomBtn.setAttribute('data-combo-brand-mode', 'custom');
  brandSwitchBar.append(brandTimesBtn, brandCustomBtn);

  const customBrandFields = mk('div', undefined, 'tt-combo-addon-box');
  customBrandFields.setAttribute('data-combo-brand-custom-fields', '1');
  const cbGrid = mk('div', undefined, 'tt-combo-grid-2');
  const lBrandName = mk('label', undefined, 'tt-combo-field');
  lBrandName.append(mk('span', 'Tên thương hiệu'));
  const iBrandName = mk('input');
  iBrandName.type = 'text';
  iBrandName.placeholder = 'VD: Minh Anh Travel';
  iBrandName.value = state.branding.brandName;
  iBrandName.setAttribute('data-combo-brand-name', '1');
  iBrandName.oninput = () => {
    state.branding.brandName = iBrandName.value;
    writeComboBrandConfig(state.branding, doc);
    syncPreviewBrandUi();
  };
  lBrandName.append(iBrandName);

  const lBrandContact = mk('label', undefined, 'tt-combo-field');
  lBrandContact.append(mk('span', 'Website / fanpage (0 hiện SĐT)'));
  const iBrandContact = mk('input');
  iBrandContact.type = 'text';
  iBrandContact.placeholder = 'VD: minhanhtravel.vn';
  iBrandContact.value = state.branding.contactFooter;
  iBrandContact.setAttribute('data-combo-brand-contact', '1');
  iBrandContact.oninput = () => {
    state.branding.contactFooter = iBrandContact.value;
    writeComboBrandConfig(state.branding, doc);
    syncPreviewBrandUi();
  };
  lBrandContact.append(iBrandContact);
  cbGrid.append(lBrandName, lBrandContact);

  const logoRow = mk('div', undefined, 'tt-combo-actions');
  const lBrandLogo = mk('label', undefined, 'tt-combo-field');
  lBrandLogo.append(mk('span', 'Logo thương hiệu (PNG/JPG/WebP <= 120KB)'));
  const iBrandLogo = mk('input');
  iBrandLogo.type = 'file';
  iBrandLogo.accept = 'image/png,image/jpeg,image/webp';
  iBrandLogo.setAttribute('data-combo-brand-logo-input', '1');
  iBrandLogo.onchange = async () => {
    const f = iBrandLogo.files?.[0];
    if (!f) return;
    try {
      const pdfMod = await loadQuotePdfBuilder();
      state.branding.logoDataUrl = await pdfMod.compressLogoImageFile(f);
      writeComboBrandConfig(state.branding, doc);
      syncPreviewBrandUi();
    } catch (_) {
      statusLine.textContent = 'Logo không hợp lệ hoặc vượt quá 120 KB.';
    }
  };
  lBrandLogo.append(iBrandLogo);
  const clearBrandLogoBtn = mkBtn('Xóa logo', () => {
    state.branding.logoDataUrl = '';
    iBrandLogo.value = '';
    writeComboBrandConfig(state.branding, doc);
    syncPreviewBrandUi();
  }, 'action soft');
  clearBrandLogoBtn.setAttribute('data-combo-brand-logo-clear', '1');
  logoRow.append(lBrandLogo, clearBrandLogoBtn);
  customBrandFields.append(cbGrid, logoRow);

  const previewCard = mk('div', undefined, 'tt-combo-preview-card');
  previewCard.setAttribute('data-combo-preview-card', '1');

  const previewBrandBanner = mk('div', undefined, 'tt-combo-preview-brand-banner');
  previewBrandBanner.setAttribute('data-combo-preview-brand-banner', '1');

  const previewHead = mk('div', undefined, 'tt-combo-preview-head');
  const previewTitleEl = mk('h4', 'BÁO GIÁ COMBO NGHỈ DƯỠNG', 'tt-combo-preview-title');
  previewTitleEl.setAttribute('data-combo-preview-heading', '1');
  const previewSubEl = mk('p', '', 'tt-combo-preview-sub');
  previewSubEl.setAttribute('data-combo-preview-sub', '1');
  const previewCodeWrap = mk('div', undefined, 'tt-combo-preview-code-wrap');
  previewCodeWrap.setAttribute('data-combo-preview-code-wrap', '1');
  previewCodeWrap.hidden = true;
  const previewCodeEl = mk('div', '', 'tt-combo-preview-code');
  previewCodeEl.setAttribute('data-combo-preview-code', '1');
  previewCodeEl.hidden = true;
  const previewCodeNoteEl = mk('div', BG_CODE_TRACEABILITY_NOTE, 'tt-combo-preview-code-note');
  previewCodeNoteEl.setAttribute('data-combo-preview-code-note', '1');
  previewCodeNoteEl.hidden = true;
  previewCodeWrap.append(previewCodeEl, previewCodeNoteEl);
  previewHead.append(previewTitleEl, previewSubEl, previewCodeWrap);

  const previewIntroEl = mk('p', 'Kính gửi Quý khách, combo bao gồm:', 'tt-combo-preview-intro');
  const previewBulletsEl = mk('ul', undefined, 'tt-combo-preview-bullets');
  previewBulletsEl.setAttribute('data-combo-preview-services', '1');

  const priceHeading = mk('h4', 'Giá combo:', 'tt-combo-price-heading');
  priceHeading.setAttribute('data-combo-price-heading', '1');
  priceHeading.hidden = true;

  const ppList = mk('div', undefined, 'tt-combo-per-person-list');
  ppList.setAttribute('data-combo-per-person-list', '1');

  const previewGrandLine = mk('div', undefined, 'tt-combo-grand-bar');
  previewGrandLine.setAttribute('data-combo-preview-grand-total', '1');
  const previewGrandLbl = mk('span', 'Tổng: ');
  const previewGrandVal = mk('strong', '', 'tt-combo-grand-val');
  previewGrandLine.append(previewGrandLbl, previewGrandVal);

  const previewFoot = mk('div', undefined, 'tt-combo-preview-foot');
  previewFoot.setAttribute('data-combo-preview-footer', '1');
  const previewNoteEl = mk('div', '');
  const previewContactEl = mk('div', '', 'tt-combo-preview-contact');
  previewFoot.append(previewNoteEl, previewContactEl);

  previewCard.append(previewBrandBanner, previewHead, previewIntroEl, previewBulletsEl, priceHeading, ppList, previewGrandLine, previewFoot);

  const previewTextDetails = mk('details');
  previewTextDetails.setAttribute('data-combo-preview-text-wrap', '1');
  previewTextDetails.append(mk('summary', 'Chỉnh nội dung báo giá trước khi sao chép'));
  const previewField = mk('label', undefined, 'tt-combo-field');
  previewField.style.marginTop = '8px';
  const comboSalesQrHost = mk('div', undefined, 'tt-sales-combo-qr-host');
  comboSalesQrHost.setAttribute('data-combo-sales-qr-host', '1');
  let comboSalesQrCtrl = null;

  const previewArea = mk('textarea', undefined, 'tt-combo-textarea');
  previewArea.setAttribute('data-combo-zalo-preview', '1');
  previewArea.oninput = () => {
    previewManuallyEdited = previewArea.value !== lastAutoPreviewText;
  };
  previewField.append(comboSalesQrHost, previewArea);
  previewTextDetails.append(previewField);

  const syncPreviewBrandUi = () => {
    const isCustom = state.branding.mode === 'custom';
    brandTimesBtn.classList.toggle('is-active', !isCustom);
    brandTimesBtn.setAttribute('aria-selected', String(!isCustom));
    brandCustomBtn.classList.toggle('is-active', isCustom);
    brandCustomBtn.setAttribute('aria-selected', String(isCustom));
    customBrandFields.hidden = !isCustom;
    clearBrandLogoBtn.hidden = !state.branding.logoDataUrl;

    previewBrandBanner.replaceChildren();
    if (isCustom) {
      if (state.branding.logoDataUrl) {
        const lg = mk('img', undefined, 'tt-combo-preview-brand-logo');
        lg.src = state.branding.logoDataUrl;
        lg.alt = state.branding.brandName || 'Logo thương hiệu';
        previewBrandBanner.append(lg);
      }
      const cleanName = sanitizeClientQuoteDisplayText(stripPhonesFromQuoteText(state.branding.brandName || '')) || 'THƯƠNG HIỆU CỦA TÔI';
      previewBrandBanner.append(mk('span', cleanName, 'tt-combo-preview-brand-name'));
    } else {
      previewBrandBanner.append(mk('span', 'TIMES TRAVEL', 'tt-combo-preview-brand-name'));
    }
  };
  syncPreviewBrandUi();

  previewDialog.addEventListener('cancel', (ev) => {
    ev.preventDefault();
    safeCloseModal(previewDialog);
  });
  previewDialog.addEventListener('click', (ev) => {
    if (ev.target === previewDialog) safeCloseModal(previewDialog);
  });

  import('../utils/OpsVietQr.js')
    .then(({ mountSalesOptInQrControl }) => {
      if (!previewField.contains(comboSalesQrHost)) return;
      comboSalesQrCtrl = mountSalesOptInQrControl({
        container: comboSalesQrHost,
        doc,
        touchpoint: 'combo_quote',
        getReferenceCode: () => shareStateRef.quoteCode || '',
        getMaxAmount: () => Math.max(0, Math.round(Number(latestSanitizedPayload?.grandTotal || 0) || 0))
      });
    })
    .catch(() => {});

  const statusLine = mk('p', '', 'p4note');
  statusLine.setAttribute('role', 'status');
  statusLine.setAttribute('data-combo-status', '1');

  const hasComboQuoteAuthOrTransport = () => {
    const qOpts = opts.quoteShareOptions;
    if (qOpts && (typeof qOpts.getToken === 'function' || typeof qOpts.transport === 'function')) {
      return true;
    }
    try {
      const u = globalThis?.window?.__ttCurrentAuthUser || globalThis?.window?.firebaseAuth?.currentUser || null;
      if (u && typeof u.getIdToken === 'function') return true;
      if (typeof globalThis?.window?.__ttGetFirebaseIdToken === 'function') return true;
      if (globalThis?.window?.__ttHasEdgeSession === true) return true;
      const role = String(globalThis?.window?.__ttSessionRole || globalThis?.sessionStorage?.getItem('tt_access_mode') || '').trim();
      if (role) return true;
      const quickCode = String(
        globalThis?.sessionStorage?.getItem('ctv_access_code')
        || globalThis?.localStorage?.getItem('ctv_access_code')
        || globalThis?.sessionStorage?.getItem('tt_p4_access_code')
        || globalThis?.localStorage?.getItem('tt_p4_access_code')
        || ''
      ).trim();
      if (quickCode) return true;
      if (opts.authState && (opts.authState.unlocked === true || opts.authState.mode === 'quick_code' || opts.authState.source === 'access_code' || opts.authState.hasEdgeSession === true)) {
        return true;
      }
      const docCookie = String(doc?.cookie || globalThis?.document?.cookie || '');
      if (/(?:^|;\s*)tt_ctv_sess=/.test(docCookie)) return true;
    } catch (_) {}
    return false;
  };

  const syncPreviewQuoteCode = (codeOverride = '') => {
    const candidate = isValidBgQuoteCode(codeOverride)
      ? String(codeOverride).trim().toUpperCase()
      : (isValidBgQuoteCode(shareStateRef.quoteCode) ? String(shareStateRef.quoteCode).trim().toUpperCase() : '');
    if (candidate) {
      shareStateRef.quoteCode = candidate;
    }
    const canShow = Boolean(candidate && latestSanitizedPayload?.canFinalizeClientQuote);
    if (canShow) {
      previewCodeEl.textContent = `Mã báo giá: ${candidate}`;
      previewCodeEl.hidden = false;
      previewCodeNoteEl.textContent = BG_CODE_TRACEABILITY_NOTE;
      previewCodeNoteEl.hidden = false;
      previewCodeWrap.hidden = false;
      const currentVal = String(previewArea.value || '');
      if (currentVal.trim()) {
        const nextWithCode = injectQuoteCodeIntoText(stripPhonesFromQuoteText(currentVal), candidate);
        previewArea.value = nextWithCode;
        if (!previewManuallyEdited) {
          lastAutoPreviewText = nextWithCode;
        }
      }
    } else {
      previewCodeEl.textContent = '';
      previewCodeEl.hidden = true;
      previewCodeNoteEl.hidden = true;
      previewCodeWrap.hidden = true;
    }
  };

  const openComboPdfExportModal = async (overridePaymentQr = null) => {
    if (!latestSanitizedPayload?.canFinalizeClientQuote) return null;
    safeCloseModal(previewDialog);
    if (hasComboQuoteAuthOrTransport() && !isValidBgQuoteCode(shareStateRef.quoteCode)) {
      await ensureComboQuoteCode().catch(() => {});
    }
    const {
      buildComboQuotePdfDocument,
      exportComboQuotePdf,
      openPdfBrandPreviewModal
    } = await loadQuotePdfBuilder();
    const policies = opts.policies || { includes: [], childrenAndSurcharges: [], conditions: [] };
    const activeQr = (overridePaymentQr && overridePaymentQr.enabled) ? overridePaymentQr : (comboSalesQrCtrl?.getPaymentQr?.() || null);
    const payloadForPdf = isValidBgQuoteCode(shareStateRef.quoteCode)
      ? { ...latestSanitizedPayload, quoteCode: shareStateRef.quoteCode }
      : latestSanitizedPayload;
    return openPdfBrandPreviewModal({
      title: `Xuất PDF Combo · ${state.hotelName || 'Combo du lịch'}`,
      initialBranding: normalizeComboBrandConfig(state.branding),
      onSaveBranding: (saved) => {
        state.branding = normalizeComboBrandConfig(saved);
        syncPreviewBrandUi();
        return opts.onSaveBranding?.(saved);
      },
      doc,
      buildDocumentFn: (branding, d) => buildComboQuotePdfDocument({
        sanitizedPayload: payloadForPdf,
        policies,
        branding,
        paymentQr: activeQr,
        doc: d
      }),
      exportFn: (branding) => exportComboQuotePdf({
        sanitizedPayload: payloadForPdf,
        policies,
        branding,
        paymentQr: activeQr,
        doc,
        onStatus: (msg) => { statusLine.textContent = msg; }
      })
    });
  };

  const appendGalaNotesLines = (baseText, galaNotes) => {
    const cleanBase = String(baseText || '').trimEnd();
    if (!Array.isArray(galaNotes) || !galaNotes.length) return cleanBase;
    const noteLines = galaNotes.map((g) => formatComboGalaNoteLine(g)).filter(Boolean);
    if (!noteLines.length) return cleanBase;
    const block = [
      'Lưu ý bữa tối Gala (chưa cộng vào tổng):',
      ...noteLines.map((ln) => `• ${ln}`)
    ].join('\n');
    return cleanBase ? `${cleanBase}\n\n${block}` : block;
  };

  const buildCleanComboQuoteText = (sp) => {
    if (!sp) return '';
    const isAltMode = sp.roomCompareMode === 'alternative' && Array.isArray(sp.roomPricingLines) && sp.roomPricingLines.length >= 2;
    const hasCustomRoomLines = Array.isArray(sp.roomPricingLines) && sp.roomPricingLines.length > 0;
    if (isAltMode || (hasCustomRoomLines && !sp.isCombo)) {
      const lines = [];
      const heading = sp.isCombo ? 'BÁO GIÁ COMBO NGHỈ DƯỠNG' : 'BÁO GIÁ NGHỈ DƯỠNG';
      const hotelUpper = String(sp.hotelName || 'TIMES TRAVEL').trim().toUpperCase();
      const compactRange = String(sp.headerDateRange || formatComboHeaderDateRange(sp.fromDate, sp.toDate) || '').trim();
      lines.push(heading);
      lines.push(compactRange ? `${hotelUpper} | ${compactRange}` : hotelUpper);
      lines.push('');
      lines.push(sp.isCombo ? 'Kính gửi Quý khách, combo bao gồm:' : 'Kính gửi Quý khách, dịch vụ bao gồm:');
      if (isAltMode) {
        for (const rl of sp.roomPricingLines) {
          lines.push(`• ${rl.scopeBullet || rl.label}`);
        }
      } else if (sp.roomsSummary) {
        const hasNightsPrefix = /\b\d+\s*đêm\b/i.test(sp.roomsSummary);
        lines.push(`• ${!hasNightsPrefix && Number(sp.nights) > 0 ? `${sp.nights} đêm ${sp.roomsSummary}` : sp.roomsSummary}`);
      }
      if (sp.hasFlight) {
        lines.push(`• ${sp.flightBullet || 'Vé máy bay khứ hồi'}`);
        for (const leg of (sp.flightLegLines || [])) {
          const cleanLeg = String(leg || '').replace(/\s*\(\s*giờ\s+địa\s+phương\s*\)/giu, '').trim();
          if (cleanLeg) lines.push(`  ${cleanLeg}`);
        }
      }
      for (const item of (sp.extraServiceLabels || [])) {
        if (item) lines.push(`• ${item}`);
      }
      lines.push('');
      if (sp.canFinalizeClientQuote) {
        lines.push(isAltMode ? 'Các phương án báo giá:' : 'Giá phòng:');
        for (const rl of sp.roomPricingLines) {
          lines.push(`• ${rl.label}: ${rl.displayTotal}`);
        }
        if (!isAltMode && sp.displayGrandTotal) {
          lines.push(`Tổng: ${sp.displayGrandTotal}`);
        }
      } else {
        lines.push('Tình trạng báo giá: Chưa đủ dữ liệu để chốt giá trọn gói.');
        for (const msg of (sp.missingMessages || [])) lines.push(`• ${msg}`);
        for (const msg of (sp.ageWarningMessages || [])) lines.push(`• ${msg}`);
        for (const msg of (sp.staleMessages || [])) lines.push(`• ${msg}`);
      }
      if (Array.isArray(sp.galaNotes) && sp.galaNotes.length) {
        lines.push('');
        lines.push('Lưu ý bữa tối Gala (chưa cộng vào tổng):');
        for (const g of sp.galaNotes) {
          const ln = formatComboGalaNoteLine(g);
          if (ln) lines.push(`• ${ln}`);
        }
      }
      lines.push('');
      lines.push(
        sp.hasFlight
          ? 'Giá tạm tính. Phòng và chuyến bay sẽ được kiểm tra lại khi đặt.'
          : 'Giá tạm tính. Phòng sẽ được kiểm tra lại khi đặt.'
      );
      return sanitizeClientQuoteDisplayText(stripPhonesFromQuoteText(lines.join('\n')));
    }
    return sanitizeClientQuoteDisplayText(stripPhonesFromQuoteText(appendGalaNotesLines(renderComboClientText(sp), sp.galaNotes)));
  };

  const buildShareSnapshot = () => {
    const sp = latestSanitizedPayload || {};
    const nights = calcComboNights(state.fromDate, state.toDate);
    const compactRange = sp.headerDateRange || formatComboHeaderDateRange(state.fromDate, state.toDate);
    const c = sp.counts || getPassengerCountsNow();
    const paxParts = [];
    if (c.adults) paxParts.push(`${c.adults} người lớn`);
    if (c.children) paxParts.push(`${c.children} trẻ em`);
    if (c.infants) paxParts.push(`${c.infants} em bé`);
    const policies = opts.policies || { includes: [], childrenAndSurcharges: [], conditions: [] };
    const disclaimer = sp.hasFlight
      ? 'Giá tạm tính. Phòng và chuyến bay sẽ được kiểm tra lại khi đặt.'
      : 'Giá tạm tính. Phòng sẽ được kiểm tra lại khi đặt.';
    const cleanFlightLines = sp.hasFlight
      ? [sp.flightBullet || 'Vé máy bay khứ hồi', ...(Array.isArray(sp.flightLegLines) ? sp.flightLegLines : [])].filter(Boolean)
      : [];
    const cleanServices = Array.isArray(sp.extraServiceLabels)
      ? [...sp.extraServiceLabels]
      : (Array.isArray(sp.includedScope) ? [...sp.includedScope] : []);
    const finalQuoteText = sanitizeClientQuoteDisplayText(stripPhonesFromQuoteText(
      previewManuallyEdited ? previewArea.value : buildCleanComboQuoteText(sp)
    ));
    const cleanBrandName = sanitizeClientQuoteDisplayText(stripPhonesFromQuoteText(
      state.branding?.mode === 'custom' ? String(state.branding.brandName || '').trim() : ''
    ));

    return {
      quoteType: 'combo',
      previewTitle: cleanBrandName || 'Báo giá du lịch',
      brandName: cleanBrandName,
      brandHotline: '',
      hotelName: sp.hotelName || state.hotelName || 'Times Travel',
      programTitle: sp.programDisplayTitle || sp.programTitle || '',
      programDisplayTitle: sp.programDisplayTitle || sp.programTitle || '',
      rawMarketLabel: sp.rawMarketLabel || '',
      marketLabel: sp.marketLabel || '',
      address: String(currentHotel?.address || currentDetail?.address || '').trim(),
      fromDate: state.fromDate,
      toDate: state.toDate,
      nights,
      dateRangeLabel: compactRange,
      paxSummary: paxParts.join(', '),
      roomsSummary: sp.roomsSummary || '',
      roomCompareMode: state.roomCompareMode,
      rooms: state.rooms.map((rm) => ({
        roomName: rm.roomName,
        qty: Math.max(1, Math.floor(Number(rm.roomsCount || 1))),
        nights: Math.max(1, nights || 1),
        summary: rm.roomName
      })),
      services: cleanServices,
      flightItineraryLines: cleanFlightLines,
      perPersonLines: Array.isArray(sp.perPersonLines)
        ? sp.perPersonLines.map((row) => ({
          label: formatComboGroupPriceLine(row).split(':')[0] || row.label,
          count: row.count,
          displayUnitPrice: row.displayUnitPrice,
          unitPrice: row.unitPrice,
          isFreeDisplay: row.isFreeDisplay
        }))
        : [],
      includes: Array.isArray(policies.includes) ? [...policies.includes] : [],
      childPolicies: Array.isArray(policies.childrenAndSurcharges) ? [...policies.childrenAndSurcharges] : [],
      galaNotes: Array.isArray(sp.galaNotes) ? sp.galaNotes : [],
      canFinalizeClientQuote: Boolean(sp.canFinalizeClientQuote),
      grandTotal: sp.roomCompareMode === 'alternative' ? null : (sp.canFinalizeClientQuote ? sp.grandTotal : null),
      displayGrandTotal: sp.roomCompareMode === 'alternative' ? '' : (sp.displayGrandTotal || ''),
      quoteText: finalQuoteText,
      disclaimer,
      senderName: stripPhonesFromQuoteText(sp.senderName || ''),
      senderPhone: ''
    };
  };

  const buildComboInternalMeta = () => {
    const sp = latestSanitizedPayload || {};
    const nights = calcComboNights(state.fromDate, state.toDate);
    const counts = sp.counts || getPassengerCountsNow();
    const baseCtvTotal = Number.isFinite(Number(latestComboResult?.componentTotals?.baseTotal))
      ? Math.round(Number(latestComboResult.componentTotals.baseTotal))
      : null;
    const clientSellingTotal = sp.canFinalizeClientQuote && Number.isFinite(Number(sp.grandTotal))
      ? Math.round(Number(sp.grandTotal))
      : null;
    const childAgesList = [];
    for (const rm of state.rooms) {
      for (const ch of (Array.isArray(rm.children) ? rm.children : [])) {
        if (ch && Number.isFinite(Number(ch.age))) childAgesList.push(Math.floor(Number(ch.age)));
      }
      const infCount = Math.max(0, Math.floor(Number(rm.infants || 0)));
      for (let i = 0; i < infCount; i++) childAgesList.push(0);
    }
    const roomsMeta = state.rooms.map((rm) => ({
      roomName: rm.roomName,
      qty: Math.max(1, Math.floor(Number(rm.roomsCount || 1))),
      nights: Math.max(1, nights || 1),
      programTitle: rm.programTitle || '',
      unitCtvCost: Number.isFinite(Number(rm.unitRoomCost)) ? Math.round(Number(rm.unitRoomCost)) : null,
      roomCtvTotal: parseVndInteger(rm.roomCost)
    }));
    const hotelId = String(state.hotelId || currentHotel?.id || '');
    const hotelNameFinal = sp.hotelName || state.hotelName || 'Times Travel';
    const hotelsMeta = Array.isArray(state.hotels) && state.hotels.length > 0
      ? state.hotels.map((h) => ({
        hotelId: String(h?.hotelId || h?.id || ''),
        hotelName: String(h?.hotelName || h?.name || ''),
        fromDate: String(h?.fromDate || state.fromDate || ''),
        toDate: String(h?.toDate || state.toDate || ''),
        nights: Math.max(0, Number(h?.nights || nights || 0)),
        baseCtvTotal: Number.isFinite(Number(h?.baseCtvTotal)) ? Math.round(Number(h.baseCtvTotal)) : null,
        clientSellingTotal: Number.isFinite(Number(h?.clientSellingTotal)) ? Math.round(Number(h.clientSellingTotal)) : null,
        rooms: Array.isArray(h?.rooms) ? h.rooms : []
      }))
      : [{
        hotelId,
        hotelName: hotelNameFinal,
        fromDate: state.fromDate || '',
        toDate: state.toDate || '',
        nights: Math.max(0, nights || 0),
        baseCtvTotal,
        clientSellingTotal,
        rooms: roomsMeta
      }];
    const authUser = opts.authState?.user || opts.authState || globalThis?.window?.__ttCurrentAuthUser || null;
    const authProfile = opts.authState?.profile || globalThis?.window?.__ttAuthProfile || null;
    return {
      hotelId,
      baseCtvTotal,
      clientSellingTotal,
      adults: Math.max(0, Number(counts.adults || 0)),
      children: Math.max(0, Number(counts.children || 0) + Number(counts.infants || 0)),
      // PII firewall (#4): ONLY integer ages 0..17 - never the typed birthdate text (kept in the UI box only).
      childAges: childAgesList.join(','),
      childAgesPublic: childAgesList.filter((n) => Number.isInteger(n) && n >= 0 && n <= 17),
      ctvUid: String(authUser?.uid || ''),
      ctvName: String(authProfile?.name || authUser?.displayName || authUser?.name || ''),
      ctvEmail: String(authUser?.email || ''),
      ctvProfileCode: String(authProfile?.profileCode || authProfile?.ctvCode || ''),
      rooms: roomsMeta,
      hotels: hotelsMeta
    };
  };

  const ensureComboQuoteCode = async () => {
    if (!latestSanitizedPayload?.canFinalizeClientQuote) {
      return { ok: false, offline: false, quoteCode: '' };
    }
    const snap = buildShareSnapshot();
    const internalMeta = buildComboInternalMeta();
    const fpSnap = { ...snap, quoteText: String(snap.quoteText || '').replace(/\n?^Mã báo giá:\s*BG\d{6,}[^\r\n]*/gim, '').trim() };
    const fp = createQuoteDraftFingerprint(fpSnap) + `|${internalMeta.baseCtvTotal ?? ''}`;
    if (shareStateRef.quoteCode && shareStateRef.issuedFingerprint === fp) {
      return {
        ok: true,
        offline: false,
        quoteCode: shareStateRef.quoteCode,
        shareToken: shareStateRef.codeShareToken || shareStateRef.shareToken,
        quoteVersion: shareStateRef.quoteVersion || shareStateRef.version || 1,
        reused: true
      };
    }
    if (inFlightComboCodeIssue) return inFlightComboCodeIssue;
    const idempotencyKey = createQuoteCodeIdempotencyKey(fp);
    inFlightComboCodeIssue = issueQuoteCode({
      snapshot: snap,
      internalMeta,
      idempotencyKey,
      existingQuoteCode: shareStateRef.quoteCode || '',
      existingShareToken: shareStateRef.codeShareToken || shareStateRef.shareToken || '',
      draftFingerprint: fp,
      ...(opts.quoteShareOptions || {})
    }).then((res) => {
      if (res?.ok && res.quoteCode) {
        shareStateRef.quoteCode = res.quoteCode;
        if (res.shareToken) shareStateRef.codeShareToken = res.shareToken;
        shareStateRef.quoteVersion = res.quoteVersion || 1;
        shareStateRef.issuedFingerprint = fp;
        syncPreviewQuoteCode(res.quoteCode);
      }
      return res;
    }).finally(() => {
      inFlightComboCodeIssue = null;
    });
    return inFlightComboCodeIssue;
  };

  const resolveCtvHubStorageKey = () => {
    const authUser = opts.authState?.user || opts.authState || globalThis?.window?.__ttCurrentAuthUser || null;
    const uid = String(authUser?.uid || '').trim();
    return `tt_ctv_hub_v4:${uid ? `u:${uid}` : 'guest'}`;
  };

  const persistComboRecordToCtvHubStore = (fieldName, record, { dedupeBy = 'id', maxItems = 40 } = {}) => {
    try {
      const storage = doc?.defaultView?.localStorage || globalThis.localStorage;
      if (!storage) return false;
      const key = resolveCtvHubStorageKey();
      const raw = storage.getItem(key);
      const parsed = raw ? (JSON.parse(raw) || {}) : {};
      const list = Array.isArray(parsed[fieldName]) ? parsed[fieldName] : [];
      const keyVal = record?.[dedupeBy];
      const next = keyVal
        ? [record, ...list.filter((item) => item?.[dedupeBy] !== keyVal)].slice(0, maxItems)
        : [record, ...list].slice(0, maxItems);
      parsed[fieldName] = next;
      storage.setItem(key, JSON.stringify(parsed));
      return true;
    } catch (_) {
      return false;
    }
  };

  // Mục #16 & #17 + Thẻ 19 #18 P2 ([18.2]) + Thẻ 23 M14:
  // Hàng 1 ([data-combo-actions-row="1"]): 3 nút chính (Sao chép báo giá | Gửi link báo giá | Hỏi Sales)
  // Hàng 2 ([data-combo-actions-secondary="1"]): 3 nút đủ như màn Khách sạn (Chốt đơn & gửi Sales | Lưu báo giá | Xuất PDF)
  // Phân tách nghiêm 3 trạng thái:
  // 1. Sao chép báo giá / Gửi link / Xuất PDF: CHỈ cấp/gắn mã BG (0 lưu Góc CTV, 0 gửi Sales)
  // 2. Lưu báo giá: lưu vào Góc CTV -> Báo giá đã lưu (0 gửi Sales)
  // 3. Chốt đơn & gửi Sales: gửi yêu cầu về Sales & ghi vào Góc CTV -> Yêu cầu (0 tăng Báo giá đã lưu)
  const copyBtn = mkBtn('Sao chép báo giá', async () => {
    if (!latestSanitizedPayload?.canFinalizeClientQuote) return;
    const getCleanComboText = () => sanitizeClientQuoteDisplayText(stripPhonesFromQuoteText(previewManuallyEdited
      ? previewArea.value
      : buildCleanComboQuoteText(latestSanitizedPayload)));
    const { finalText, codeRes } = await copyQuoteWithBgCode({
      getCleanText: getCleanComboText,
      ensureCode: ensureComboQuoteCode,
      onCopy: typeof opts.onCopy === 'function'
        ? (txt) => opts.onCopy(txt, latestSanitizedPayload)
        : null
    });
    if (codeRes?.ok && codeRes.quoteCode) {
      previewArea.value = finalText;
      syncPreviewQuoteCode(codeRes.quoteCode);
      statusLine.textContent = `Đã sao chép báo giá Combo (${codeRes.quoteCode} — 0 lộ giá vốn / lãi).`;
    } else if (codeRes?.offline) {
      previewArea.value = finalText;
      statusLine.textContent = OFFLINE_COPY_NOTICE;
    } else {
      previewArea.value = finalText;
      syncPreviewQuoteCode();
      statusLine.textContent = 'Đã sao chép báo giá Combo gửi khách (0 lộ giá vốn / lãi).';
    }
  }, 'action p4primary');
  copyBtn.setAttribute('data-combo-copy-quote', '1');
  copyBtn.setAttribute('data-combo-copy-zalo', '1');
  copyBtn.setAttribute('aria-label', 'Sao chép báo giá');

  // [3.2] Gửi link (A6) mở dạng hộp thoại nổi (<dialog> overlay) giữ nguyên 100% state & chặn khi thiếu giá hợp lệ
  const openShareFlow = () => {
    const sp = latestSanitizedPayload || {};
    const hasValidPrice = Boolean(
      sp.canFinalizeClientQuote
      && (
        (sp.roomCompareMode === 'alternative' && Array.isArray(sp.roomPricingLines) && sp.roomPricingLines.some((rl) => Number(rl?.total || 0) > 0))
        || (Number.isFinite(Number(sp.grandTotal)) && Number(sp.grandTotal) > 0)
      )
    );
    if (!hasValidPrice) {
      statusLine.textContent = 'Chưa đủ dữ liệu giá hợp lệ (> 0đ) để tạo link báo giá — vui lòng nhập đầy đủ giá dịch vụ.';
    }
    return openQuoteShareSheet({
      doc,
      getSnapshot: () => {
        if (hasValidPrice && isValidBgQuoteCode(shareStateRef.quoteCode)) {
          syncPreviewQuoteCode(shareStateRef.quoteCode);
        }
        const base = buildShareSnapshot();
        const guarded = hasValidPrice
          ? base
          : {
            ...base,
            canFinalizeClientQuote: false,
            grandTotal: null,
            displayGrandTotal: '',
            perPersonLines: []
          };
        const activeQr = comboSalesQrCtrl?.getPaymentQr?.() || null;
        return activeQr ? { ...guarded, paymentQr: activeQr } : guarded;
      },
      getInternalMeta: buildComboInternalMeta,
      onDownloadPdf: openComboPdfExportModal,
      stateRef: shareStateRef,
      ...(opts.quoteShareOptions || {})
    });
  };

  const shareBtn = mkBtn('Gửi link báo giá', openShareFlow, 'action soft');
  shareBtn.setAttribute('data-combo-share-link', '1');

  const salesBtn = mkBtn('Hỏi Sales', async () => {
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
      const codeRes = (latestSanitizedPayload?.canFinalizeClientQuote && hasComboQuoteAuthOrTransport())
        ? await ensureComboQuoteCode()
        : { ok: false, offline: false, quoteCode: '' };
      const issuedCode = codeRes?.ok ? codeRes.quoteCode : (shareStateRef.quoteCode || '');
      const issuedVer = codeRes?.ok ? (codeRes.quoteVersion || 1) : (shareStateRef.quoteVersion || 1);
      if (issuedCode) syncPreviewQuoteCode(issuedCode);
      const cleanForSales = stripPhonesFromQuoteText(previewArea.value);
      const finalQuoteText = issuedCode ? injectQuoteCodeIntoText(cleanForSales, issuedCode) : cleanForSales;
      await opts.onAskSales?.({
        clientRequestId,
        idempotencyKey: clientRequestId,
        intent: 'ROOM_INQUIRY',
        requestKind: 'ROOM_INQUIRY',
        quoteCode: issuedCode,
        quoteVersion: issuedVer,
        hotel: currentHotel || { id: state.hotelId, hotelName: state.hotelName },
        hotelName: state.hotelName || 'Combo Times Travel',
        fromDate: state.fromDate,
        toDate: state.toDate,
        comboResult: latestComboResult,
        sanitizedPayload: latestSanitizedPayload,
        quoteText: finalQuoteText
      });
      submittedSalesIds.add(clientRequestId);
      salesBtn.textContent = `Đã gửi Sales (${clientRequestId})`;
      statusLine.textContent = `Đã gửi yêu cầu xác nhận về Sales${issuedCode ? ` (${issuedCode})` : ''} (Mã chống trùng: ${clientRequestId}).`;
    } finally {
      salesSubmitting = false;
    }
  }, 'action soft');
  salesBtn.setAttribute('data-combo-ask-sales', '1');

  const confirmPanel = mk('div', undefined, 'tt-combo-confirm-panel');
  confirmPanel.setAttribute('data-combo-confirm-booking-panel', '1');
  confirmPanel.hidden = true;

  const resolveInternalSalesCheckout = () => {
    const flagSource = opts.isInternalSalesCheckoutActor !== undefined
      ? opts.isInternalSalesCheckoutActor
      : catalogBridge?.isInternalSalesCheckoutActor;
    const isInternal = typeof flagSource === 'function' ? Boolean(flagSource()) : Boolean(flagSource);
    const cb = typeof opts.onSalesCheckoutToKlv === 'function'
      ? opts.onSalesCheckoutToKlv
      : (typeof catalogBridge?.onSalesCheckoutToKlv === 'function' ? catalogBridge.onSalesCheckoutToKlv : null);
    return { active: isInternal && typeof cb === 'function', handler: cb };
  };

  const buildComboKlvOrderPrefill = (issuedCode, issuedVer, finalQuoteText) => {
    const nightsCount = Math.max(1, calcComboNights(state.fromDate, state.toDate) || 1);
    const roomsCount = Math.max(1, getAllocatedRoomsTotal());
    const counts = latestSanitizedPayload?.counts || getPassengerCountsNow();
    const adultsTotal = Math.max(1, Number(counts.adults || 0) || 2);
    const childrenTotal = Math.max(0, Number(counts.children || 0) + Number(counts.infants || 0));
    const grandTotal = Number.isFinite(Number(latestSanitizedPayload?.grandTotal))
      ? Math.round(Number(latestSanitizedPayload.grandTotal))
      : 0;
    const roomLines = (Array.isArray(state.rooms) && state.rooms.length > 0 ? state.rooms : [{ roomName: '', qty: roomsCount }]).map((rm) => {
      const rmQty = Math.max(1, Number(rm?.qty || rm?.roomsCount || 1) || 1);
      const rmTotal = Number(rm?.sellingTotal ?? rm?.total ?? 0);
      const unitSell = Number.isFinite(rmTotal) && rmTotal > 0
        ? Math.round(rmTotal / Math.max(1, rmQty * nightsCount))
        : (grandTotal > 0 && state.rooms.length <= 1 ? Math.round(grandTotal / Math.max(1, roomsCount * nightsCount)) : null);
      return {
        roomName: String(rm?.roomName || rm?.room || latestSanitizedPayload?.roomsSummary || '').trim(),
        qty: rmQty,
        nights: nightsCount,
        bedType: 'Double',
        unitSell,
        unitNet: null
      };
    });
    const items = [{
      serviceType: 'hotel',
      facilityId: String(state.hotelId || currentHotel?.id || '').trim(),
      supplierCode: String(currentHotel?.supplierCode || '').trim(),
      supplierName: String(latestSanitizedPayload?.hotelName || state.hotelName || 'Combo Times Travel').trim(),
      checkIn: state.fromDate,
      checkOut: state.toDate,
      adults: adultsTotal,
      children: childrenTotal,
      roomLines,
      surcharges: [],
      expanded: true
    }];
    if (state.flight?.enabled) {
      items.push({
        serviceType: 'flight',
        supplierName: String(state.flight.airline || 'Vé máy bay Combo').trim(),
        checkIn: state.flight.outboundDate || state.fromDate,
        checkOut: state.flight.returnDate || state.toDate,
        adults: adultsTotal,
        children: childrenTotal,
        roomLines: [{
          roomName: [state.flight.route, state.flight.returnRoute].filter(Boolean).join(' / ') || 'Vé máy bay',
          qty: adultsTotal + childrenTotal,
          nights: 1,
          unitSell: null,
          unitNet: null
        }],
        surcharges: [],
        expanded: true
      });
    }
    if (state.transfer?.enabled && !state.transfer?.includedInRoom) {
      items.push({
        serviceType: 'car',
        supplierName: String(state.transfer.route || 'Xe đưa đón Combo').trim(),
        checkIn: state.fromDate,
        checkOut: state.toDate,
        adults: adultsTotal,
        children: childrenTotal,
        roomLines: [{
          roomName: String(state.transfer.route || 'Đưa đón sân bay').trim(),
          qty: 1,
          nights: 1,
          unitSell: Number(String(state.transfer.totalAmount || '').replace(/[^\d]/g, '')) || null,
          unitNet: null
        }],
        surcharges: [],
        expanded: true
      });
    }
    for (const srv of (Array.isArray(state.services) ? state.services : [])) {
      if (!srv || srv.enabled === false || srv.included) continue;
      items.push({
        serviceType: srv.preset === 'ticket' ? 'ticket' : 'other',
        supplierName: String(srv.name || 'Dịch vụ Combo').trim(),
        checkIn: state.fromDate,
        checkOut: state.toDate,
        adults: adultsTotal,
        children: childrenTotal,
        roomLines: [{
          roomName: String(srv.name || 'Dịch vụ').trim(),
          qty: Math.max(1, Number(srv.quantity || 1) || 1),
          nights: 1,
          unitSell: Number(String(srv.packageAmount || srv.adultPrice || '').replace(/[^\d]/g, '')) || null,
          unitNet: null
        }],
        surcharges: [],
        expanded: true
      });
    }
    return {
      orderType: 'BOOKING',
      customerSource: 'company',
      sourceQuoteCode: String(issuedCode || '').trim().toUpperCase(),
      sourceQuoteVersion: issuedVer || 1,
      quotedClientSellingTotal: grandTotal,
      linkedOrderCode: String(shareStateRef.linkedOrderCode || '').trim().toUpperCase(),
      internalNote: finalQuoteText,
      adults: adultsTotal,
      children: childrenTotal,
      autoSendSupplierEmail: false,
      items
    };
  };

  const openConfirmBookingStep = () => {
    if (!latestSanitizedPayload?.canFinalizeClientQuote) {
      statusLine.textContent = 'Vui lòng hoàn thiện đầy đủ thông tin báo giá Combo trước khi chốt đơn.';
      return;
    }
    const nightsCount = calcComboNights(state.fromDate, state.toDate);
    if (nightsCount <= 0) {
      statusLine.textContent = 'Ngày trả phòng phải sau ngày nhận phòng trước khi chốt đơn.';
      return;
    }
    const internalCheckout = resolveInternalSalesCheckout();
    if (internalCheckout.active) {
      const runKlvComboCheckout = (issuedCode = '', issuedVer = 1) => {
        if (issuedCode) syncPreviewQuoteCode(issuedCode);
        const cleanText = stripPhonesFromQuoteText(previewManuallyEdited ? previewArea.value : buildCleanComboQuoteText(latestSanitizedPayload));
        const finalQuoteText = issuedCode ? injectQuoteCodeIntoText(cleanText, issuedCode) : cleanText;
        if (issuedCode) previewArea.value = finalQuoteText;
        const prefill = buildComboKlvOrderPrefill(issuedCode, issuedVer, finalQuoteText);
        const outerDlg = container?.closest?.('dialog');
        if (outerDlg && outerDlg.open) {
          try { outerDlg.close(); } catch (_) {}
        }
        return internalCheckout.handler(prefill);
      };
      if (isValidBgQuoteCode(shareStateRef.quoteCode) || !hasComboQuoteAuthOrTransport()) {
        return runKlvComboCheckout(shareStateRef.quoteCode || '', shareStateRef.quoteVersion || 1);
      }
      return ensureComboQuoteCode().then((codeRes) => (
        runKlvComboCheckout(
          codeRes?.ok ? codeRes.quoteCode : (shareStateRef.quoteCode || ''),
          codeRes?.ok ? (codeRes.quoteVersion || 1) : (shareStateRef.quoteVersion || 1)
        )
      ));
    }
    if (hasComboQuoteAuthOrTransport() && !isValidBgQuoteCode(shareStateRef.quoteCode)) {
      ensureComboQuoteCode().catch(() => {});
    }
    const roomsCount = Math.max(1, getAllocatedRoomsTotal());
    const quotedRoomNights = roomsCount * nightsCount;
    const sp = latestSanitizedPayload;
    const totalHint = sp.roomCompareMode === 'alternative'
      ? `${(sp.roomPricingLines || []).length} phương án báo giá`
      : (sp.displayGrandTotal || (Number.isFinite(sp.grandTotal) ? formatVndDisplay(sp.grandTotal) : 'Xác nhận với Sales'));
    const codeTag = isValidBgQuoteCode(shareStateRef.quoteCode) ? ` · Mã BG: ${shareStateRef.quoteCode}` : '';
    const dateRangeTxt = sp.headerDateRange || formatComboHeaderDateRange(state.fromDate, state.toDate);

    confirmPanel.replaceChildren();
    confirmPanel.append(
      mk('strong', 'Xác nhận chốt đơn Combo & gửi yêu cầu về phòng Sales'),
      mk(
        'div',
        `${sp.hotelName || state.hotelName || 'Combo Times Travel'} · ${dateRangeTxt} (${roomsCount} phòng × ${nightsCount} đêm = ${quotedRoomNights} đêm phòng) · Tổng dự kiến: ${totalHint}${codeTag}`
      ),
      ...(isValidBgQuoteCode(shareStateRef.quoteCode)
        ? [mk('div', `Mã báo giá ${shareStateRef.quoteCode}: ${BG_CODE_TRACEABILITY_NOTE}.`, 'p4note')]
        : []),
      mk('div', 'Chỉ khi bạn bấm "Xác nhận chốt đơn & gửi Sales", yêu cầu mới được gửi tới Sales và ghi vào Góc CTV -> Yêu cầu.', 'p4note')
    );

    const panelActs = mk('div', undefined, 'tt-combo-confirm-panel-actions');
    const submitConfirmBtn = mkBtn('Xác nhận chốt đơn & gửi Sales', async () => {
      if (confirmBookingSubmitting || !latestComboResult || !latestSanitizedPayload?.canFinalizeClientQuote) return;
      const sigPayload = `CONFIRM::${latestComboResult.signature}::${JSON.stringify(state.services.filter((s) => s.enabled))}`;
      const clientRequestId = createDeterministicClientRequestId(sigPayload);
      if (submittedConfirmBookingIds.has(clientRequestId)) {
        statusLine.textContent = `Đơn chốt này đã được gửi Sales (Mã: ${clientRequestId}) — chống gửi trùng đơn.`;
        confirmPanel.hidden = true;
        return;
      }
      confirmBookingSubmitting = true;
      submitConfirmBtn.disabled = true;
      try {
        const codeRes = hasComboQuoteAuthOrTransport()
          ? await ensureComboQuoteCode()
          : { ok: false, offline: false, quoteCode: '' };
        const issuedCode = codeRes?.ok ? codeRes.quoteCode : (shareStateRef.quoteCode || '');
        const issuedVer = codeRes?.ok ? (codeRes.quoteVersion || 1) : (shareStateRef.quoteVersion || 1);
        if (issuedCode) syncPreviewQuoteCode(issuedCode);
        const cleanText = stripPhonesFromQuoteText(previewManuallyEdited ? previewArea.value : buildCleanComboQuoteText(latestSanitizedPayload));
        const finalQuoteText = issuedCode ? injectQuoteCodeIntoText(cleanText, issuedCode) : cleanText;
        if (issuedCode) previewArea.value = finalQuoteText;
        const counts = latestSanitizedPayload.counts || getPassengerCountsNow();
        const childAgesList = [];
        for (const rm of state.rooms) {
          for (const ch of (Array.isArray(rm.children) ? rm.children : [])) {
            if (ch && Number.isFinite(Number(ch.age))) childAgesList.push(Math.floor(Number(ch.age)));
          }
        }
        const bookingDetail = {
          demo: currentHotel?.demo === true,
          clientRequestId,
          idempotencyKey: clientRequestId,
          hotelPublicId: String(state.hotelId || currentHotel?.id || ''),
          hotelId: String(state.hotelId || currentHotel?.id || ''),
          hotel: currentHotel || { id: state.hotelId, hotelName: state.hotelName },
          hotelName: String(latestSanitizedPayload.hotelName || state.hotelName || 'Combo Times Travel'),
          productKind: 'combo',
          roomName: String(latestSanitizedPayload.roomsSummary || state.rooms[0]?.roomName || 'Combo'),
          roomCount: roomsCount,
          roomsCount,
          nightsCount,
          quotedRoomNights,
          checkIn: state.fromDate,
          checkOut: state.toDate,
          fromDate: state.fromDate,
          toDate: state.toDate,
          adults: Math.max(0, Number(counts.adults || 0)),
          children: Math.max(0, Number(counts.children || 0) + Number(counts.infants || 0)),
          childrenAges: childAgesList,
          orderIntent: 'CONFIRM_BOOKING',
          intent: 'CONFIRM_BOOKING',
          requestKind: 'CONFIRM_BOOKING',
          quoteCode: issuedCode,
          quoteVersion: issuedVer,
          comboResult: latestComboResult,
          sanitizedPayload: latestSanitizedPayload,
          quoteText: finalQuoteText
        };
        const finalizeComboBooking = async (modalPayload = null) => {
          const CustomEvCtor = doc?.defaultView?.CustomEvent || globalThis.CustomEvent;
          if (typeof CustomEvCtor === 'function') {
            doc.dispatchEvent(new CustomEvCtor('times-request-draft', { detail: bookingDetail }));
          }
          const reqRecord = {
            idempotencyKey: clientRequestId,
            requestCode: clientRequestId,
            typeId: 'combo_booking',
            typeLabel: 'Chốt đơn Combo',
            status: 'NEW',
            quoteCode: issuedCode,
            hotelId: bookingDetail.hotelId,
            hotelName: bookingDetail.hotelName,
            fromDate: state.fromDate,
            toDate: state.toDate,
            roomsCount,
            nightsCount,
            quotedRoomNights,
            summary: finalQuoteText,
            createdAt: new Date().toISOString()
          };
          if (typeof opts.onRecordRequest === 'function') {
            await opts.onRecordRequest(reqRecord);
          } else {
            persistComboRecordToCtvHubStore('supportRequests', reqRecord, { dedupeBy: 'idempotencyKey', maxItems: 60 });
          }
          if (typeof opts.onAskSales === 'function') {
            await opts.onAskSales({
              ...bookingDetail,
              ...(modalPayload && typeof modalPayload === 'object' ? { bookingRequest: modalPayload } : {})
            });
          }
          submittedConfirmBookingIds.add(clientRequestId);
          confirmPanel.hidden = true;
          statusLine.textContent = `Đã xác nhận chốt đơn Combo${issuedCode ? ` (${issuedCode})` : ''} (${roomsCount} phòng × ${nightsCount} đêm = ${quotedRoomNights} đêm phòng) và gửi về Sales.`;
        };

        const modalOpener = typeof opts.openBookingModal === 'function'
          ? opts.openBookingModal
          : openSharedBookingRequestModal;
        const effectiveSalesEmail = String(
          opts.assignedSalesEmail
          || opts.authState?.assignedSalesEmail
          || opts.authState?.user?.assignedSalesEmail
          || opts.authState?.ctvAccount?.assignedSalesEmail
          || (typeof catalogBridge?.getAssignedSalesEmail === 'function' ? catalogBridge.getAssignedSalesEmail() : '')
          || ''
        ).trim();
        const winSalesFallback = (typeof catalogBridge?.getActiveSalesList === 'function' ? catalogBridge.getActiveSalesList() : null)
          || globalThis?.window?.__ttActiveSalesList
          || globalThis?.window?.__ttSiteContent?.directory?.staff
          || globalThis?.window?.__ttSiteContent?.publicSales
          || [];
        const effectiveSalesList = Array.isArray(opts.activeSalesList) && opts.activeSalesList.length
          ? opts.activeSalesList
          : (Array.isArray(opts.authState?.activeSalesList) && opts.authState.activeSalesList.length
            ? opts.authState.activeSalesList
            : winSalesFallback);
        const totalVnd = Number.isFinite(Number(latestSanitizedPayload.grandTotal))
          ? Math.round(Number(latestSanitizedPayload.grandTotal))
          : null;
        let comboSubmittedOnce = false;
        const guardedFinalizeCombo = async (payload) => {
          if (comboSubmittedOnce) return;
          comboSubmittedOnce = true;
          return finalizeComboBooking(payload);
        };

        confirmPanel.hidden = true;
        await modalOpener({
          entryPoint: 'combo',
          quoteCode: issuedCode,
          productTitle: normalizeBookingTextNfc(bookingDetail.hotelName),
          stayDates: dateRangeTxt,
          paxSummary: `${bookingDetail.adults} NL${bookingDetail.children ? `, ${bookingDetail.children} TE` : ''} · ${roomsCount} phòng × ${nightsCount} đêm`,
          totalVnd,
          assignedSalesEmail: effectiveSalesEmail,
          activeSalesList: effectiveSalesList,
          extraBody: finalQuoteText,
          onSubmit: guardedFinalizeCombo,
          onFallback: guardedFinalizeCombo
        });
      } finally {
        confirmBookingSubmitting = false;
        submitConfirmBtn.disabled = false;
      }
    }, 'action tt-combo-confirm-btn');
    submitConfirmBtn.setAttribute('data-combo-confirm-booking-submit', '1');

    const cancelConfirmBtn = mkBtn('Hủy', () => {
      confirmPanel.hidden = true;
    }, 'action soft');
    cancelConfirmBtn.setAttribute('data-combo-confirm-booking-cancel', '1');

    panelActs.append(cancelConfirmBtn, submitConfirmBtn);
    confirmPanel.append(panelActs);
    confirmPanel.hidden = false;
  };

  const confirmBookingBtn = mkBtn('Chốt & gửi Sales', openConfirmBookingStep, 'action tt-combo-confirm-btn');
  confirmBookingBtn.setAttribute('data-combo-confirm-booking-sales', '1');
  confirmBookingBtn.setAttribute('data-tt-booking-entry', 'combo');
  confirmBookingBtn.setAttribute('data-combo-primary-role-btn', '1');

  const salesSendBtn = mkBtn('Gửi báo giá cho khách', openShareFlow, 'action tt-combo-confirm-btn');
  salesSendBtn.setAttribute('data-combo-sales-send', '1');
  salesSendBtn.setAttribute('data-combo-role-action', 'sales_send');
  salesSendBtn.setAttribute('data-combo-primary-role-btn', '1');

  const saveQuoteBtn = mkBtn('Lưu báo giá', async () => {
    if (!latestSanitizedPayload?.canFinalizeClientQuote) return;
    const codeRes = hasComboQuoteAuthOrTransport()
      ? await ensureComboQuoteCode()
      : { ok: false, offline: false, quoteCode: '' };
    const issuedCode = codeRes?.ok ? codeRes.quoteCode : (shareStateRef.quoteCode || '');
    const issuedVer = codeRes?.ok ? (codeRes.quoteVersion || 1) : (shareStateRef.quoteVersion || 1);
    if (issuedCode) syncPreviewQuoteCode(issuedCode);
    const cleanText = stripPhonesFromQuoteText(previewManuallyEdited ? previewArea.value : buildCleanComboQuoteText(latestSanitizedPayload));
    const savedQuoteText = issuedCode ? injectQuoteCodeIntoText(cleanText, issuedCode) : cleanText;
    if (issuedCode) previewArea.value = savedQuoteText;
    const nights = calcComboNights(state.fromDate, state.toDate);
    const counts = latestSanitizedPayload.counts || getPassengerCountsNow();
    const roomsTotal = Math.max(1, getAllocatedRoomsTotal());
    const savedRecord = {
      id: `q-combo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      quoteType: 'combo',
      isCombo: true,
      quoteCode: issuedCode,
      quoteVersion: issuedVer,
      hotelId: String(state.hotelId || currentHotel?.id || ''),
      hotelName: String(latestSanitizedPayload.hotelName || state.hotelName || 'Combo Times Travel'),
      province: String(currentHotel?.province || currentDetail?.province || ''),
      roomName: String(latestSanitizedPayload.roomsSummary || state.rooms[0]?.roomName || 'Combo'),
      fromDate: state.fromDate,
      toDate: state.toDate,
      nights,
      rooms: roomsTotal,
      adults: Math.max(0, Number(counts.adults || 0)),
      children: Math.max(0, Number(counts.children || 0) + Number(counts.infants || 0)),
      sellingTotal: Number.isFinite(Number(latestSanitizedPayload.grandTotal)) ? Math.round(Number(latestSanitizedPayload.grandTotal)) : 0,
      quoteText: savedQuoteText,
      savedAt: new Date().toISOString()
    };
    if (typeof opts.onSaveQuote === 'function') {
      await opts.onSaveQuote(savedRecord);
    } else {
      persistComboRecordToCtvHubStore('savedQuotes', savedRecord, { dedupeBy: 'id', maxItems: 40 });
    }
    const CustomEvCtor = doc?.defaultView?.CustomEvent || globalThis.CustomEvent;
    if (typeof CustomEvCtor === 'function') {
      try { doc.dispatchEvent(new CustomEvCtor('times-ctv-quote-saved', { detail: savedRecord })); } catch (_) {}
    }
    statusLine.textContent = issuedCode
      ? `Đã lưu báo giá Combo (${issuedCode}) vào mục "Báo giá đã lưu" trong Góc CTV.`
      : (codeRes?.offline
        ? 'Đã lưu báo giá Combo (chưa có mã BG do mất mạng — có mạng bấm lại để cấp mã).'
        : 'Đã lưu báo giá Combo vào mục "Báo giá đã lưu" trong Góc CTV.');
  }, 'action soft');
  saveQuoteBtn.setAttribute('data-combo-save-quote', '1');

  const pdfBtn = mkBtn('Xuất PDF', () => openComboPdfExportModal(), 'action soft');
  pdfBtn.setAttribute('data-combo-export-pdf', '1');

  const addToCartBtn = mkBtn('Thêm giỏ hàng', () => {
    const nights = calcComboNights(state.fromDate, state.toDate);
    if (nights <= 0) {
      statusLine.textContent = 'Ngày trả phòng phải sau ngày nhận phòng trước khi thêm combo vào giỏ.';
      return;
    }
    const sp = latestSanitizedPayload || {};
    const counts = sp.counts || getPassengerCountsNow();
    const roomsTotal = Math.max(1, getAllocatedRoomsTotal());
    const hasConfirmedTotal = Boolean(
      sp.canFinalizeClientQuote
      && sp.roomCompareMode !== 'alternative'
      && Number.isFinite(Number(sp.grandTotal))
      && Number(sp.grandTotal) > 0
    );
    const totalVnd = hasConfirmedTotal ? Math.round(Number(sp.grandTotal)) : null;
    const scopeKey = resolveServiceCartScopeKey(opts.authState?.user || opts.authState || null);
    // Add ONE single combo bundle line — NEVER double-count room price separately!
    const added = addServiceToSharedCart({
      serviceType: 'combo',
      productId: String(state.hotelId || currentHotel?.id || ''),
      productName: String(sp.hotelName || state.hotelName || 'Combo nghỉ dưỡng'),
      programName: String(sp.programDisplayTitle || sp.programTitle || 'Combo trọn gói'),
      roomOrVariant: String(sp.roomsSummary || state.rooms[0]?.roomName || 'Combo trọn gói'),
      checkIn: state.fromDate,
      checkOut: state.toDate,
      nights,
      qty: roomsTotal,
      adults: Math.max(0, Number(counts.adults || 0)),
      children: Math.max(0, Number(counts.children || 0)),
      infants: Math.max(0, Number(counts.infants || 0)),
      paxSummary: `${Math.max(0, Number(counts.adults || 0))} NL${(Number(counts.children || 0) + Number(counts.infants || 0)) > 0 ? `, ${Number(counts.children || 0) + Number(counts.infants || 0)} TE` : ''} · ${roomsTotal} phòng`,
      totalVnd,
      priceConfirmed: hasConfirmedTotal,
      priceStatusLabel: hasConfirmedTotal ? '' : 'Cần Sales kiểm',
      quoteCode: isValidBgQuoteCode(shareStateRef.quoteCode) ? shareStateRef.quoteCode : '',
      summaryText: previewArea.value || ''
    }, { scopeKey });
    statusLine.textContent = `Đã thêm Combo "${added.productName}" vào giỏ dịch vụ (${added.priceConfirmed ? formatVndDisplay(added.totalVnd) : 'Cần Sales kiểm'}).`;
  }, 'action soft tt-add-to-cart-btn');
  addToCartBtn.setAttribute('data-tt-add-to-cart', 'combo');
  addToCartBtn.setAttribute('aria-label', 'Thêm combo vào giỏ dịch vụ');

  const openPreviewModal = () => {
    syncPreviewBrandUi();
    safeShowModal(previewDialog);
  };

  const openPreviewBtn = mkBtn('Xem trước', openPreviewModal, 'action soft');
  openPreviewBtn.setAttribute('data-combo-open-preview', '1');

  const previewCopyBtn = mkBtn('Sao chép báo giá', () => copyBtn.onclick(), 'action p4primary');
  previewCopyBtn.setAttribute('data-combo-preview-copy', '1');

  // Desktop Panel phải (IMG_05): 2 nút chính gọn gàng: Xem trước | Chốt & gửi Sales (hoặc Gửi báo giá cho khách cho Sales)
  const actionsRow = mk('div', undefined, 'tt-combo-panel-actions-2');
  actionsRow.setAttribute('data-combo-actions-row', '1');
  actionsRow.append(openPreviewBtn, isSalesRole ? salesSendBtn : confirmBookingBtn);

  // Thao tác phụ gom gọn trong hộp thoại Xem trước báo giá (Sao chép, Gửi link A6, PDF, Lưu, Giỏ, Hỏi Sales)
  const previewActionsBar = mk('div', undefined, 'tt-combo-preview-actions-bar');
  previewActionsBar.setAttribute('data-combo-preview-actions', '1');
  if (isSalesRole) {
    salesBtn.hidden = true;
    addToCartBtn.hidden = true;
  }
  previewActionsBar.append(copyBtn, shareBtn, pdfBtn, saveQuoteBtn, addToCartBtn, salesBtn);

  previewModalBody.append(brandSwitchBar, customBrandFields, previewCard, previewTextDetails);
  previewShell.append(previewModalHead, previewModalBody, previewActionsBar);
  previewDialog.append(previewShell);

  resultCard.append(holdBadge, allocationCard, grandBar, alertBox, galaNotesBox, actionsRow, confirmPanel, statusLine);

  // Mobile Fixed Bottom Bar (IMG_04 — duy nhất 1 thanh đáy cố định nền trắng)
  const mobileBar = mk('div', undefined, 'tt-combo-mobile-bar');
  mobileBar.setAttribute('data-combo-mobile-bar', '1');
  const mobileLeft = mk('div', undefined, 'tt-combo-mobile-bar-total');
  mobileLeft.append(mk('span', 'TỔNG BÁO GIÁ', 'tt-combo-mobile-bar-eyebrow'));
  const mobileGrandVal = mk('strong', '—', 'tt-combo-mobile-bar-val');
  mobileGrandVal.setAttribute('data-combo-mobile-total', '1');
  mobileLeft.append(mobileGrandVal);

  const mobileBtnsWrap = mk('div', undefined, 'tt-combo-mobile-bar-btns');
  const mobilePreviewBtn = mkBtn('Xem trước', openPreviewModal, 'action soft');
  mobilePreviewBtn.setAttribute('data-combo-mobile-preview', '1');
  const mobilePrimaryBtn = mkBtn(
    isSalesRole ? 'Gửi báo giá' : 'Chốt & gửi Sales',
    () => (isSalesRole ? openShareFlow() : openConfirmBookingStep()),
    'action tt-combo-confirm-btn'
  );
  mobilePrimaryBtn.setAttribute('data-combo-mobile-primary', '1');
  mobileBtnsWrap.append(mobilePreviewBtn, mobilePrimaryBtn);
  mobileBar.append(mobileLeft, mobileBtnsWrap);

  function recalculate() {
    const winObj = doc?.defaultView || globalThis.window || null;
    const prevScrollX = typeof winObj?.scrollX === 'number' ? winObj.scrollX : 0;
    const prevScrollY = typeof winObj?.scrollY === 'number' ? winObj.scrollY : null;
    const prevActive = doc?.activeElement || null;
    const prevTag = String(prevActive?.tagName || '').toUpperCase();
    const isEditingInsideCombo = Boolean(
      prevActive
      && root.contains(prevActive)
      && (prevTag === 'INPUT' || prevTag === 'TEXTAREA')
    );
    const prevSelStart = isEditingInsideCombo && typeof prevActive.selectionStart === 'number' ? prevActive.selectionStart : null;
    const prevSelEnd = isEditingInsideCombo && typeof prevActive.selectionEnd === 'number' ? prevActive.selectionEnd : null;
    let prevAnchorTop = null;
    if (isEditingInsideCombo && typeof prevActive.getBoundingClientRect === 'function') {
      try { prevAnchorTop = prevActive.getBoundingClientRect().top; } catch (_) {}
    }

    refreshAllRoomChildAges();
    syncRoomAllocationAndInvalidBanners();
    const nights = calcComboNights(state.fromDate, state.toDate);
    const invalidDates = nights <= 0;
    if (invalidDates) {
      nightStatusNote.textContent = 'Ngày trả phòng phải sau ngày nhận phòng';
      nightStatusNote.style.color = '#A83825';
      nightStatusNote.hidden = false;
    } else {
      nightStatusNote.textContent = '';
      nightStatusNote.style.color = '';
      nightStatusNote.hidden = true;
    }

    const engineInput = buildEngineInput();
    const isAlternativeMode = state.roomCompareMode === 'alternative' && state.rooms.length >= 2;
    const alternativeOptionResults = isAlternativeMode
      ? engineInput.rooms.map((optRoom, optIdx) => ({
        optIdx,
        roomState: state.rooms[optIdx],
        result: computeComboQuote({ ...engineInput, rooms: [optRoom] })
      }))
      : [];
    const rawComboResult = isAlternativeMode
      ? (() => {
        const firstRes = alternativeOptionResults[0]?.result || computeComboQuote(engineInput);
        const allMissing = [];
        const allMissingCodes = new Set();
        const allStale = [];
        const allAgeWarnings = [];
        let allCanFinalize = alternativeOptionResults.length > 0;
        for (const item of alternativeOptionResults) {
          if (!item.result.canFinalizeClientQuote) allCanFinalize = false;
          for (const mf of (item.result.missingFields || [])) {
            const key = `${item.optIdx}:${mf.code}`;
            if (!allMissingCodes.has(key)) {
              allMissingCodes.add(key);
              allMissing.push({ ...mf, code: mf.code });
            }
          }
          for (const sf of (item.result.staleFields || [])) allStale.push(sf);
          for (const aw of (item.result.ageWarnings || [])) allAgeWarnings.push(aw);
        }
        const firstBlocked = alternativeOptionResults.find((it) => !it.result.canFinalizeClientQuote);
        return {
          ...firstRes,
          status: allCanFinalize ? COMBO_QUOTE_STATUS.READY_CLIENT_QUOTE : (firstBlocked?.result?.status || firstRes.status),
          canFinalizeClientQuote: allCanFinalize,
          missingFields: allMissing,
          missingFieldCodes: [...new Set(allMissing.map((m) => m.code))],
          staleFields: allStale,
          ageWarnings: allAgeWarnings
        };
      })()
      : computeComboQuote(engineInput);
    const childAgeErrRooms = state.rooms.filter((r) => r.childAgesError);
    const blockingFields = [];
    if (invalidDates) {
      blockingFields.push({ code: 'invalid_date_range', fieldStatus: 'Chưa nhập', message: 'Ngày trả phòng phải sau ngày nhận phòng' });
    }
    if (childAgeErrRooms.length > 0) {
      blockingFields.push({
        code: 'invalid_child_ages',
        fieldStatus: 'Cần sửa',
        message: 'Tuổi bé / Ngày sinh chưa hợp lệ — vui lòng sửa ô báo đỏ trước khi tính và xuất báo giá.'
      });
    }
    latestComboResult = blockingFields.length > 0
      ? {
        ...rawComboResult,
        status: COMBO_QUOTE_STATUS.MISSING_REQUIRED_INPUT,
        canFinalizeClientQuote: false,
        grandTotal: null,
        missingFields: [...blockingFields, ...rawComboResult.missingFields],
        missingFieldCodes: [...blockingFields.map((f) => f.code), ...(rawComboResult.missingFieldCodes || [])]
      }
      : rawComboResult;

    missingFieldCodeSet = new Set(latestComboResult.missingFieldCodes || []);
    syncMissingFieldBadges();

    const roomsSummary = state.rooms
      .map((r) => {
        const qty = Math.max(1, Math.floor(Number(r.roomsCount || 1)));
        const rn = r.roomName || 'Phòng tiêu chuẩn';
        return qty > 1 ? `${qty}× ${rn}` : rn;
      })
      .join(isAlternativeMode ? ' / ' : '; ');
    const flightTripText = state.flight.tripType === 'oneway' ? 'một chiều' : 'khứ hồi';
    const flightParts = [
      `Vé máy bay ${flightTripText}`,
      String(state.flight.airline || '').trim(),
      String(state.flight.route || '').trim()
    ].filter(Boolean);
    const flightSummary = state.flight.enabled ? flightParts.join(' · ') : '';
    const transferSummary = (state.transfer.enabled && !state.transfer.includedInRoom)
      ? `${state.transfer.direction === 'roundtrip' ? 'Xe đưa đón khứ hồi' : 'Xe đưa đón'}${state.transfer.route ? ` (${state.transfer.route})` : ''}`
      : '';

    const primaryRm = state.rooms[0] || null;
    const primaryProgDisplay = primaryRm?.programDisplayTitle || primaryRm?.programTitle || '';
    const primaryRawMarket = primaryRm?.rawMarketLabel || '';
    const primaryMarketLabel = primaryRm?.marketLabel || '';

    const baseSanitized = toSanitizedClientQuotePayload(latestComboResult, {
      hotelName: state.hotelName || 'Times Travel',
      programTitle: primaryProgDisplay,
      programDisplayTitle: primaryProgDisplay,
      rawMarketLabel: primaryRawMarket,
      marketLabel: primaryMarketLabel,
      fromDate: state.fromDate,
      toDate: state.toDate,
      nights,
      roomsSummary,
      roomSummary: (!roomsSummary && nights > 0) ? `Lưu trú ${nights} đêm` : '',
      flightSummary,
      transferSummary,
      senderName: stripPhonesFromQuoteText(state.senderName),
      senderPhone: ''
    });

    const adultLineCount = (baseSanitized.perPersonLines || []).filter((l) => l && l.group === 'adult' && Number(l.count) > 0).length;
    const manualAllocActive = Boolean(latestComboResult?.allocationReport?.manualOverrideApplied);
    const isRoomOnlyMultiOrPure = !manualAllocActive && !baseSanitized.isCombo && (
      state.rooms.length >= 2
      || adultLineCount > 1
      || ((baseSanitized.counts?.children || 0) === 0 && (baseSanitized.counts?.infants || 0) === 0)
    );

    let roomPricingLines = [];
    if (isAlternativeMode) {
      roomPricingLines = alternativeOptionResults.map(({ optIdx, roomState, result }) => {
        const qty = Math.max(1, Math.floor(Number(roomState?.roomsCount || 1)));
        const rn = roomState?.roomName || `Phương án ${optIdx + 1}`;
        const safeNights = Math.max(1, nights || 1);
        const optTotal = (result.canFinalizeClientQuote && Number.isFinite(result.grandTotal)) ? result.grandTotal : null;
        return {
          optionIndex: optIdx + 1,
          isAlternative: true,
          roomName: rn,
          programTitle: roomState?.programTitle || '',
          roomsCount: qty,
          nights: safeNights,
          label: `Phương án ${optIdx + 1} — ${rn} (${qty} phòng × ${safeNights} đêm)`,
          scopeBullet: `Phương án ${optIdx + 1}: ${rn} (${qty} phòng × ${safeNights} đêm)${roomState?.programTitle ? ` · ${roomState.programTitle}` : ''}`,
          total: optTotal,
          displayTotal: optTotal !== null ? formatVndDisplay(optTotal) : 'Đang cập nhật'
        };
      });
    } else if (isRoomOnlyMultiOrPure && baseSanitized.canFinalizeClientQuote && Number.isFinite(baseSanitized.grandTotal)) {
      const adultMargin = parseVndInteger(state.profit.adult) ?? 0;
      const childMargin = parseVndInteger(state.profit.child) ?? 0;
      const infantMargin = parseVndInteger(state.profit.infant) ?? 0;
      const safeNights = Math.max(1, nights || 1);
      roomPricingLines = state.rooms.map((rm) => {
        const qty = Math.max(1, Math.floor(Number(rm.roomsCount || 1)));
        const rn = rm.roomName || 'Hạng phòng';
        const baseCost = parseVndInteger(rm.roomCost) ?? 0;
        const singleSup = rm.singleSupplementEnabled ? (parseVndInteger(rm.singleSupplement) ?? 0) : 0;
        const childSurSum = (Array.isArray(rm.children) ? rm.children : []).reduce(
          (acc, ch) => acc + (parseVndInteger(ch.roomSurcharge) ?? 0),
          0
        );
        const rmProfit = (Math.max(0, Number(rm.adults || 0)) * adultMargin)
          + ((Array.isArray(rm.children) ? rm.children.length : 0) * childMargin)
          + (Math.max(0, Number(rm.infants || 0)) * infantMargin);
        const roomTotal = baseCost + singleSup + childSurSum + rmProfit;
        return {
          isAlternative: false,
          roomName: rn,
          programTitle: rm.programTitle || '',
          roomsCount: qty,
          nights: safeNights,
          label: `${rn} (${qty} phòng × ${safeNights} đêm)`,
          total: roomTotal,
          displayTotal: formatVndDisplay(roomTotal)
        };
      });
    }

    const galaNotes = collectDedupedComboGalaNotes(state.rooms);

    latestSanitizedPayload = Object.freeze({
      ...baseSanitized,
      senderName: stripPhonesFromQuoteText(state.senderName),
      senderPhone: '',
      roomCompareMode: state.roomCompareMode,
      roomPricingLines,
      galaNotes
    });

    if (latestComboResult.staleFields.length > 0) {
      staleBanner.hidden = false;
      staleBanner.replaceChildren();
      const msgCol = mk('div');
      for (const sf of latestComboResult.staleFields) {
        msgCol.append(mk('div', sf.message));
      }
      const ackBtn = mkBtn('Xác nhận giữ giá đã nhập', () => {
        const eng = buildEngineInput();
        state.lastConfirmedSignature = createComboInputSignature(eng);
        if (state.flight.enabled) state.flight.lastConfirmedSignature = createFlightInputSignature(eng);
        if (state.transfer.enabled) state.transfer.lastConfirmedSignature = createTransferInputSignature(eng);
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

    // Sync structured Shilla Monogram Preview Card (100% parity with ComboEngine.renderComboClientText)
    const sp = latestSanitizedPayload;
    const hotelUpper = String(sp.hotelName || 'TIMES TRAVEL').trim().toUpperCase();
    const compactRange = String(sp.headerDateRange || formatComboHeaderDateRange(sp.fromDate, sp.toDate) || '').trim();
    previewTitleEl.textContent = sp.isCombo ? 'BÁO GIÁ COMBO NGHỈ DƯỠNG' : 'BÁO GIÁ NGHỈ DƯỠNG';
    previewSubEl.textContent = compactRange ? `${hotelUpper} | ${compactRange}` : hotelUpper;
    previewIntroEl.textContent = sp.isCombo ? 'Kính gửi Quý khách, combo bao gồm:' : 'Kính gửi Quý khách, dịch vụ bao gồm:';

    previewBulletsEl.replaceChildren();
    const seenPreviewBullets = new Set();
    const pushPreviewBullet = (txt) => {
      const clean = String(txt || '').trim();
      if (!clean) return;
      const cmp = clean.toLowerCase().replace(/\s+/g, ' ');
      if (seenPreviewBullets.has(cmp)) return;
      seenPreviewBullets.add(cmp);
      previewBulletsEl.append(mk('li', `• ${clean}`));
    };
    if (sp.roomsSummary) {
      const hasNightsTxt = /\b\d+\s*đêm\b/i.test(sp.roomsSummary);
      pushPreviewBullet(!hasNightsTxt && Number(sp.nights) > 0 ? `${sp.nights} đêm ${sp.roomsSummary}` : sp.roomsSummary);
    }
    if (sp.hasFlight) {
      pushPreviewBullet(sp.flightBullet || 'Vé máy bay khứ hồi');
      for (const leg of (sp.flightLegLines || [])) {
        const cleanLeg = String(leg || '').replace(/\s*\(\s*giờ\s+địa\s+phương\s*\)/giu, '').trim();
        if (cleanLeg) previewBulletsEl.append(mk('li', cleanLeg, 'tt-combo-preview-leg'));
      }
    }
    for (const item of (sp.extraServiceLabels || [])) {
      pushPreviewBullet(item);
    }

    ppList.replaceChildren();
    const pricedRows = (Array.isArray(sp.perPersonLines) ? sp.perPersonLines : [])
      .filter((line) => line && Math.floor(Number(line.count || 0)) > 0);
    const useRoomPricingPreview = Array.isArray(sp.roomPricingLines) && sp.roomPricingLines.length > 0;
    if (sp.canFinalizeClientQuote && (useRoomPricingPreview || Number.isFinite(sp.grandTotal))) {
      if (useRoomPricingPreview) {
        priceHeading.textContent = sp.roomCompareMode === 'alternative' ? 'Các phương án báo giá:' : 'Giá phòng:';
        priceHeading.hidden = false;
        for (const rl of sp.roomPricingLines) {
          const row = mk('div', undefined, 'tt-combo-pp-row');
          const left = mk('div');
          left.append(mk('span', `• ${rl.label}: `, 'tt-combo-pp-lbl'));
          const right = mk('div', rl.displayTotal, 'tt-combo-pp-unit');
          row.append(left, right);
          ppList.append(row);
        }
      } else if (pricedRows.length === 1) {
        priceHeading.hidden = true;
        const inlinePrice = formatComboGroupPriceLine(pricedRows[0], { singleInline: true });
        const row = mk('div', undefined, 'tt-combo-pp-row');
        row.append(mk('span', 'Giá combo: ', 'tt-combo-pp-lbl'), mk('div', inlinePrice, 'tt-combo-pp-unit'));
        ppList.append(row);
      } else if (pricedRows.length > 1) {
        priceHeading.textContent = 'Giá combo:';
        priceHeading.hidden = false;
        for (const line of pricedRows) {
          const formatted = formatComboGroupPriceLine(line);
          if (!formatted) continue;
          const colonIdx = formatted.indexOf(':');
          const labelPart = colonIdx >= 0 ? formatted.slice(0, colonIdx + 1) : formatted;
          const valPart = colonIdx >= 0 ? formatted.slice(colonIdx + 1).trim() : '';
          const row = mk('div', undefined, 'tt-combo-pp-row');
          const left = mk('div');
          left.append(mk('span', `• ${labelPart} `, 'tt-combo-pp-lbl'));
          const right = mk('div', valPart, 'tt-combo-pp-unit');
          row.append(left, right);
          ppList.append(row);
        }
      } else {
        priceHeading.hidden = true;
      }
      if (sp.roomCompareMode === 'alternative') {
        grandBar.hidden = true;
        grandVal.textContent = '';
        previewGrandLine.hidden = true;
        previewGrandVal.textContent = '';
      } else {
        const formattedGrand = sp.displayGrandTotal || formatVndDisplay(sp.grandTotal);
        grandBar.hidden = false;
        grandVal.textContent = formattedGrand;
        previewGrandLine.hidden = false;
        previewGrandVal.textContent = formattedGrand;
      }
    } else {
      priceHeading.hidden = true;
      grandBar.hidden = true;
      grandVal.textContent = '';
      previewGrandLine.hidden = true;
      previewGrandVal.textContent = '';
    }

    galaNotesBox.replaceChildren();
    if (Array.isArray(sp.galaNotes) && sp.galaNotes.length > 0) {
      galaNotesBox.hidden = false;
      const gHead = mk('strong', 'Lưu ý bữa tối Gala (chưa cộng vào tổng)');
      gHead.style.display = 'block';
      gHead.style.marginBottom = '4px';
      const gList = mk('ul');
      gList.style.cssText = 'margin:0;padding-left:18px;';
      for (const g of sp.galaNotes) {
        const ln = formatComboGalaNoteLine(g);
        if (ln) gList.append(mk('li', ln));
      }
      galaNotesBox.append(gHead, gList);
    } else {
      galaNotesBox.hidden = true;
    }

    previewNoteEl.textContent = sp.hasFlight
      ? 'Giá tạm tính. Phòng và chuyến bay sẽ được kiểm tra lại khi đặt.'
      : 'Giá tạm tính. Phòng sẽ được kiểm tra lại khi đặt.';
    previewContactEl.textContent = '';
    previewContactEl.hidden = true;

    const baseAutoText = buildCleanComboQuoteText(latestSanitizedPayload);
    const nextAutoText = (latestSanitizedPayload.canFinalizeClientQuote && isValidBgQuoteCode(shareStateRef.quoteCode))
      ? injectQuoteCodeIntoText(baseAutoText, shareStateRef.quoteCode)
      : baseAutoText;
    if (!previewManuallyEdited || nextAutoText !== lastAutoPreviewText) {
      previewArea.value = nextAutoText;
      lastAutoPreviewText = nextAutoText;
      previewManuallyEdited = false;
    }
    syncPreviewQuoteCode();
    const canFinalize = Boolean(latestSanitizedPayload.canFinalizeClientQuote);
    const balanceState = (canFinalize && latestSanitizedPayload.roomCompareMode !== 'alternative')
      ? validateComboAllocationBalance(latestComboResult)
      : { balanced: true };
    const effectiveFinalize = Boolean(canFinalize && balanceState.balanced);
    copyBtn.disabled = !effectiveFinalize;
    previewCopyBtn.disabled = !effectiveFinalize;
    shareBtn.disabled = false;
    salesSendBtn.disabled = false;
    confirmBookingBtn.disabled = !effectiveFinalize;
    saveQuoteBtn.disabled = !effectiveFinalize;
    pdfBtn.disabled = !effectiveFinalize;
    mobilePrimaryBtn.disabled = !isSalesRole && !effectiveFinalize;

    mobileGrandVal.textContent = (effectiveFinalize && Number.isFinite(latestSanitizedPayload.grandTotal))
      ? (latestSanitizedPayload.displayGrandTotal || formatVndDisplay(latestSanitizedPayload.grandTotal))
      : 'Chưa đủ giá';
    if (!effectiveFinalize) {
      confirmPanel.hidden = true;
    } else if (!isValidBgQuoteCode(shareStateRef.quoteCode) && hasComboQuoteAuthOrTransport()) {
      const fpCheck = `${latestComboResult.signature}|${state.hotelId}|${state.fromDate}|${state.toDate}`;
      if (autoIssueAttemptedFp !== fpCheck) {
        autoIssueAttemptedFp = fpCheck;
        ensureComboQuoteCode().catch(() => {});
      }
    }

    const sigPayload = `${latestComboResult.signature}::${JSON.stringify(state.services.filter((s) => s.enabled))}`;
    const currentReqId = createDeterministicClientRequestId(sigPayload);
    if (submittedSalesIds.has(currentReqId)) {
      salesBtn.disabled = true;
      salesBtn.textContent = `Đã gửi Sales (${currentReqId})`;
    } else if (!salesSubmitting) {
      salesBtn.disabled = false;
      salesBtn.textContent = 'Hỏi Sales';
    }

    syncServiceRowPrices();
    syncProfitSummary();
    syncAllocationCard();

    if (isEditingInsideCombo && prevActive && root.contains(prevActive)) {
      if (doc.activeElement !== prevActive && typeof prevActive.focus === 'function') {
        try {
          prevActive.focus({ preventScroll: true });
        } catch (_) {
          try { prevActive.focus(); } catch (_) {}
        }
        if (prevSelStart !== null && prevSelEnd !== null && typeof prevActive.setSelectionRange === 'function') {
          try { prevActive.setSelectionRange(prevSelStart, prevSelEnd); } catch (_) {}
        }
      }
      if (prevScrollY !== null && typeof winObj?.scrollTo === 'function') {
        let nextAnchorTop = null;
        if (prevAnchorTop !== null && typeof prevActive.getBoundingClientRect === 'function') {
          try { nextAnchorTop = prevActive.getBoundingClientRect().top; } catch (_) {}
        }
        const deltaTop = (prevAnchorTop !== null && nextAnchorTop !== null)
          ? Math.round(nextAnchorTop - prevAnchorTop)
          : 0;
        if (Math.abs(deltaTop) >= 2) {
          try { winObj.scrollTo(prevScrollX, Math.max(0, prevScrollY + deltaTop)); } catch (_) {}
        } else if (typeof winObj.scrollY === 'number' && winObj.scrollY !== prevScrollY) {
          try { winObj.scrollTo(prevScrollX, prevScrollY); } catch (_) {}
        }
      }
    }

    return latestComboResult;
  }

  renderRoomsSection();
  renderAddonsSection();
  renderProfitSection();

  const layoutWrap = mk('div', undefined, 'tt-combo-layout');
  const mainCol = mk('div', undefined, 'tt-combo-main-col');
  const sideCol = mk('div', undefined, 'tt-combo-side-col');
  mainCol.append(stayCard, addonsCard, staleBanner);
  sideCol.append(profitCard, resultCard);
  layoutWrap.append(mainCol, sideCol);

  root.append(layoutWrap, mobileBar, previewDialog);
  container.replaceChildren(root);
  doc.body?.classList?.add('tt-has-bottom-bar');
  recalculate();

  const initialLoadDetail = resolveLoadDetail();
  if (inheritedFromStay && !currentDetail && state.hotelId && typeof initialLoadDetail === 'function') {
    Promise.resolve()
      .then(() => initialLoadDetail(state.hotelId))
      .then((loadedDetail) => {
        if (isDestroyed || !loadedDetail) return;
        currentDetail = loadedDetail;
        roomCatalog = extractRoomCatalogFromDetail(currentDetail);
        sanitizeFakeDeluxeOnCatalogLoad();
        syncAutoRoomRates();
        renderRoomsSection();
        recalculate();
      })
      .catch(() => {});
  }

  return {
    root,
    recalculate,
    setHotels: (nextHotels = []) => {
      hotelsList = Array.isArray(nextHotels) ? [...nextHotels] : [];
      pickerInst?.setHotels?.(hotelsList);
    },
    openPreviewModal,
    closePreviewModal: () => safeCloseModal(previewDialog),
    getState: () => {
      const snap = structuredClone(state);
      snap.primaryRoom = snap.rooms[0] || null;
      snap.additionalRooms = snap.rooms.slice(1);
      snap.allocatedRoomsCount = getAllocatedRoomsTotal();
      return snap;
    },
    getShareState: () => ({ ...shareStateRef }),
    openShareSheet: () => shareBtn.onclick(),
    openPdfExport: openComboPdfExportModal,
    getComboResult: () => latestComboResult,
    getSanitizedPayload: () => latestSanitizedPayload,
    getExpectedPdfFilename: (dateArg = new Date(), branding = null) => formatComboPdfFilename(state.hotelName || 'Times Travel', dateArg, branding || state.branding),
    destroy() {
      isDestroyed = true;
      safeCloseModal(previewDialog);
      pickerInst?.destroy?.();
      datePickerInst?.destroy?.();
      destroyCtrlList(roomVndCtrls);
      destroyCtrlList(addonVndCtrls);
      destroyCtrlList(allocEditorVndCtrls);
      destroyProfitCmis();
      container.replaceChildren();
      if (!doc.querySelector('[data-tt-combo-view="1"]')) {
        doc.body?.classList?.remove('tt-has-bottom-bar');
      }
    }
  };
}
