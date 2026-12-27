/**
 * Times Travel CTV v6.8.7 — Quick Order View (#1, #2, #26)
 * - 3 tabs: Booking | Dich vu le | Tour
 * - Search/Create customer without auto-merging duplicate names
 * - Exact field order: Ten khach dai dien luu tru -> Loai khach (Khach le / Cong tac vien) -> Ten cong tac vien (ONLY when CTV)
 * - Clearly separates Guest Rep (staying guest) from CTV / Payer (never auto-overwrites guestRepName with CTV name)
 * - Supplier combobox via mountOpsSupplierPicker (accent-insensitive, code-aware, typo-tolerant fuzzy search, never auto-selects row 1, temporary save when absent, confirm + clear room/email on switch, auto-fills latest verified To + multi CC only)
 * - Hotel Room-Type Picker auto-loaded via ctx.getHotelRoomTypes(sup) (fallback resolveHotelRoomTypeOptions)
 *   - Supports multiple room lines (+ Them hang phong), bedType (Chua chon / Twin / Double), extraBed (Khong them -> Co + qty)
 *   - Allows 2 lines of the same room type when bedType differs
 *   - Manual fallback with manualRoomReason ONLY when catalog truly lacks matching room
 * - v6.8.20 (#4): single shared "Tuoi be / Ngay sinh" input (ages, birthdates or mixed) shown ONLY when children > 0; Sales' raw text is never rewritten
 * - v6.8.20 (#2): per-room-line pure CTV sell price auto-filled night by night (lookupOpsRoomNightlySellPrice + createLookupSequencer), manual override flag, independent NET
 * - v6.8.20 (#6): bookingDate (today VN by default) / (#7) read-only banner, 2-row internal code area, savedSuccess + 3 buttons
 * - v6.8.20 (#8): full-width inline CTV creation panel / (#9) no extra-options block, receivable derived from the room table or BG quote / (#10) fromQuickOrder email handoff
 * - Stable idempotencyKey per form submission attempt (prevents double-submit on rapid double-click)
 * - Single-box DateRangePicker for Check-in - Check-out
 * - Pink #Note box + 2 buttons: "Luu don" & "Tao don & soan email" + "Chua gui email o buoc nay."
 */
import { mountDateRangePicker, diffCalendarNights } from '../../utils/DateRangePicker.js';
import {
  resolveHotelRoomTypeOptions,
  normalizeChildAgesText
} from '../../utils/OpsClient.js';
import {
  parseChildAgesAndBirthdates,
  formatChildrenEmailLine,
  clearChildAgesIfZero,
  CHILD_AGE_INPUT_PLACEHOLDER,
  CHILD_AGE_INPUT_HINT
} from '../../utils/ChildAgeBirthdateParser.js';
import {
  lookupOpsRoomNightlySellPrice,
  selectEligibleProgram,
  createLookupSequencer
} from '../../utils/OpsRoomPriceLookup.js';
import {
  mountOpsSupplierPicker,
  extractVerifiedSupplierEmails
} from '../../utils/OpsSupplierPicker.js';
import { parseStrictVndInput, formatVndNumberDots } from '../../utils/CurrencyMarkupInput.js';
import {
  normalizeBedConfigsForRoomLine,
  collapseLegacyFlatRoomLinesToCategoryBlocks,
  canAddBedConfigRow,
  addBedConfigRowToLine,
  removeBedConfigRowFromLine,
  reconcileBedConfigsToTotalRooms,
  validateBedConfigsSum,
  formatBedConfigsSummaryVi
} from './OpsBedSplitHelper.js';

const ORDER_TABS = [
  { id: 'BOOKING', label: 'Booking', eyebrow: '01 / BOOKING' },
  { id: 'RETAIL_SERVICE', label: 'Dịch vụ lẻ', eyebrow: '01 / DỊCH VỤ LẺ' },
  { id: 'TOUR_GROUP', label: 'Tour', eyebrow: '01 / TOUR' }
];

const RETAIL_SERVICE_TYPES = [
  { value: 'flight', label: 'Vé máy bay' },
  { value: 'car', label: 'Xe đưa đón' },
  { value: 'ticket', label: 'Vé vui chơi' },
  { value: 'landtour', label: 'Landtour' },
  { value: 'restaurant', label: 'Nhà hàng' },
  { value: 'other', label: 'Dịch vụ khác' }
];

const BED_TYPE_OPTIONS = [
  { value: 'Double', label: 'Double' },
  { value: 'Twin', label: 'Twin' }
];

const MANDATORY_COMPANY_CC = Object.freeze([
  'founder@timestravel.vn',
  'agm.timestravel@gmail.com',
  'dieuhanh.timestravel@gmail.com'
]);

function normalizeQuickBedType(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'twin') return 'Twin';
  if (s === 'double') return 'Double';
  return 'Double';
}

function normalizeQuickCustomerType(raw) {
  const u = String(raw || '').trim().toUpperCase();
  if (u === 'CTV') return 'CTV';
  if (u === 'AGENCY' || u === 'DAI_LY' || u === 'DAILY') return 'AGENCY';
  return 'RETAIL';
}

function formatQuickCustomerTypeLabel(raw) {
  const t = normalizeQuickCustomerType(raw);
  if (t === 'CTV') return 'CTV';
  if (t === 'AGENCY') return 'Đại lý';
  return 'Khách lẻ';
}

function foldQuickVi(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function formatQuickVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function parseQuickSupplierCc(raw, primaryTo = '') {
  const toNorm = String(primaryTo || '').trim().toLowerCase();
  const seen = new Set();
  const out = [];
  for (const part of String(raw || '').split(/[;,]/)) {
    const clean = part.trim().toLowerCase();
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) continue;
    if (toNorm && clean === toNorm) continue;
    if (MANDATORY_COMPANY_CC.includes(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function ensureCommitStylesheet(doc) {
  const head = doc?.head || doc?.getElementsByTagName?.('head')?.[0];
  if (!head) return;
  if (!head.querySelector('link[data-tt-ops-css="ops-suppliers-commit"]') && !head.querySelector('link[href="./assets/ops-suppliers-commit.css"]')) {
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = './assets/ops-suppliers-commit.css';
    link.setAttribute('data-tt-ops-css', 'ops-suppliers-commit');
    head.appendChild(link);
  }
  if (!head.querySelector('link[data-tt-ops-css="ops-quick-v9"]') && !head.querySelector('link[href="./assets/ops-quick-v9.css"]')) {
    const linkV9 = doc.createElement('link');
    linkV9.rel = 'stylesheet';
    linkV9.href = './assets/ops-quick-v9.css';
    linkV9.setAttribute('data-tt-ops-css', 'ops-quick-v9');
    head.appendChild(linkV9);
  }
}

function todayIsoPlus(days = 1) {
  const dt = new Date();
  dt.setDate(dt.getDate() + days);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getVnTodayIso() {
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
}

function formatQuickVnDateTime(tsMs = Date.now()) {
  const ms = Number.isFinite(Number(tsMs)) ? Number(tsMs) : Date.now();
  const vn = new Date(ms + 7 * 3600000);
  const dd = String(vn.getUTCDate()).padStart(2, '0');
  const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = vn.getUTCFullYear();
  const hh = String(vn.getUTCHours()).padStart(2, '0');
  const mi = String(vn.getUTCMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi} (GMT+7)`;
}

function formatQuickDateVi(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim().slice(0, 10));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function parseStrictRoomQty(raw) {
  const s = String(raw ?? '').trim();
  if (!s) {
    return { ok: false, value: 0, error: 'Số phòng phải là số nguyên lớn hơn 0.' };
  }
  if (!/^-?\d+$/.test(s)) {
    return { ok: false, value: 0, error: 'Số phòng phải là số nguyên lớn hơn 0 (không nhập số thập phân).' };
  }
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0) {
    return { ok: false, value: n, error: 'Số phòng phải lớn hơn 0.' };
  }
  return { ok: true, value: n, error: '' };
}

function extractQuickVnDateIso(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ts = Date.parse(s);
  if (!Number.isFinite(ts)) return '';
  return new Date(ts + 7 * 3600000).toISOString().slice(0, 10);
}

function toPositiveVnd(raw) {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function syncQuickLineBedFields(line) {
  if (!line || typeof line !== 'object') return;
  const configs = Array.isArray(line.bedConfigs) && line.bedConfigs.length > 0
    ? line.bedConfigs
    : normalizeBedConfigsForRoomLine(line);
  line.bedConfigs = configs;
  line.bedType = normalizeQuickBedType(configs[0]?.bedType || line.bedType || 'Double');
  const hasEb = configs.some((c) => c && c.extraBed === true);
  line.extraBed = hasEb;
  line.hasExtraBed = hasEb;
  line.extraBedQty = hasEb
    ? Math.min(20, configs.reduce((acc, c) => acc + (c && c.extraBed ? Math.max(1, Math.floor(Number(c.qty) || 1)) : 0), 0))
    : 0;
}

function makeRoomLine(init = {}) {
  const initSell = toPositiveVnd(init.unitSell ?? init.ctvUnitPrice ?? init.baseUnitSell);
  const initNetRaw = init.unitNet;
  const initNet = initNetRaw !== undefined && initNetRaw !== null && initNetRaw !== '' && Number.isSafeInteger(Number(initNetRaw)) && Number(initNetRaw) >= 0
    ? Number(initNetRaw)
    : null;
  const qtyParsed = init.qty === undefined
    ? { ok: true, value: 1, error: '' }
    : parseStrictRoomQty(init.qty);
  const initHasExtra = init.extraBed === true || init.hasExtraBed === true || Number(init.extraBedQty || 0) > 0;
  const normalizedConfigs = normalizeBedConfigsForRoomLine({
    qty: qtyParsed.ok ? qtyParsed.value : 1,
    bedType: normalizeQuickBedType(init.bedType),
    bedConfigs: Array.isArray(init.bedConfigs) && init.bedConfigs.length > 0 ? init.bedConfigs : undefined,
    extraBed: initHasExtra,
    extraBedCount: initHasExtra ? Math.max(1, Math.floor(Number(init.extraBedQty) || 1)) : 0
  }).map((c) => ({ qty: c.qty, qtyRaw: String(c.qty), bedType: c.bedType, extraBed: Boolean(c.extraBed) }));
  const hasExtra = normalizedConfigs.some((c) => c.extraBed === true);
  const extraBedQty = hasExtra
    ? Math.min(20, normalizedConfigs.reduce((acc, c) => acc + (c.extraBed ? c.qty : 0), 0))
    : 0;
  return {
    unitSell: initSell,
    sellSource: initSell ? String(init.sellSource || 'quote') : String(init.sellSource || ''),
    manualSellOverride: init.manualSellOverride === true,
    lockedKey: '',
    sellStale: false,
    sellInvalid: false,
    unitNet: initNet,
    roomName: String(init.roomName || ''),
    qty: qtyParsed.value,
    qtyRaw: init.qty === undefined ? '1' : String(init.qty),
    qtyInvalid: !qtyParsed.ok,
    qtyError: qtyParsed.error,
    nights: Math.max(1, Math.floor(Number(init.nights) || 1)),
    bedConfigs: normalizedConfigs,
    bedType: normalizedConfigs[0]?.bedType || normalizeQuickBedType(init.bedType),
    bedSplitGroupId: '',
    extraBed: hasExtra,
    hasExtraBed: hasExtra,
    extraBedQty,
    isManualRoom: init.isManualRoom === true,
    selectedProgramKey: String(init.selectedProgramKey || ''),
    surcharges: Array.isArray(init.surcharges) ? init.surcharges.map((s) => ({
      name: String(s?.name || s?.label || ''),
      amount: s?.amount !== undefined && s?.amount !== null && String(s.amount).trim() !== '' ? Math.max(0, Math.round(Number(s.amount) || 0)) : null
    })) : []
  };
}

function sumHotelExtraBeds(roomLines) {
  if (!Array.isArray(roomLines) || !roomLines.length) return 0;
  let total = 0;
  for (const ln of roomLines) {
    if (!ln || ln.qtyInvalid === true) continue;
    if (Array.isArray(ln.bedConfigs) && ln.bedConfigs.length > 0) {
      for (const c of ln.bedConfigs) {
        if (c && c.extraBed === true) {
          const q = Number(c.qty);
          total += Number.isSafeInteger(q) && q > 0 ? q : 1;
        }
      }
    } else if (ln.hasExtraBed && Number(ln.extraBedQty || 0) > 0) {
      total += Math.max(0, Math.floor(Number(ln.extraBedQty) || 0));
    }
  }
  return total;
}

function sumHotelRooms(roomLines) {
  if (!Array.isArray(roomLines) || !roomLines.length) return 0;
  let total = 0;
  for (const ln of roomLines) {
    if (!ln || ln.qtyInvalid === true) continue;
    const n = Number(ln.qty);
    if (Number.isSafeInteger(n) && n > 0) total += n;
  }
  return total;
}

function normalizeOrderTypeInput(raw) {
  const u = String(raw || '').toUpperCase();
  if (u === 'RETAIL_SERVICE' || u === 'DVL' || u === 'TIMESDVL') return 'RETAIL_SERVICE';
  if (u === 'TOUR_GROUP' || u === 'TOUR' || u === 'TIMESTD') return 'TOUR_GROUP';
  return 'BOOKING';
}

function generateAttemptIdempotencyKey() {
  const rand = Math.random().toString(36).slice(2, 10);
  return `ord_${Date.now()}_${rand}`;
}

export function renderOpsQuickOrderView(hostEl, ctx, params = {}) {
  let disposeInner = () => {};
  const mountFresh = (nextParams) => {
    disposeInner = mountQuickOrderInstance(hostEl, ctx, nextParams, {
      onResetForNewOrder: (resetParams = {}) => {
        try { disposeInner(); } catch (_) { /* ignore */ }
        mountFresh(resetParams);
      }
    });
  };
  mountFresh(params);
  return () => {
    try { disposeInner(); } catch (_) { /* ignore */ }
  };
}

function mountQuickOrderInstance(hostEl, ctx, params = {}, hooks = {}) {
  const doc = ctx.doc || hostEl.ownerDocument || document;
  ensureCommitStylesheet(doc);
  hostEl.innerHTML = '';

  const initOrderType = normalizeOrderTypeInput(params.orderType);
  const initServiceType = initOrderType === 'BOOKING'
    ? 'hotel'
    : (initOrderType === 'TOUR_GROUP' ? 'landtour' : (params.serviceType || 'flight'));

  const initRoomLines = Array.isArray(params.roomLines) && params.roomLines.length
    ? collapseLegacyFlatRoomLinesToCategoryBlocks(
      params.roomLines.map((l) => (l && typeof l === 'object'
        ? {
          ...l,
          extraBed: l.extraBed === true || l.hasExtraBed === true || Number(l.extraBedQty || l.extraBedCount || 0) > 0,
          extraBedCount: Number(l.extraBedCount ?? l.extraBedQty ?? 0) || 0
        }
        : l))
    ).map((rl) => makeRoomLine(rl))
    : [makeRoomLine({ roomName: params.roomName || '', qty: params.roomsCount || 1 })];

  const initEmailInfo = params.supplier ? extractVerifiedSupplierEmails(params.supplier) : null;
  const initVerifiedEmail = String(params.verifiedSupplierEmail || (initEmailInfo?.verified ? initEmailInfo.to : '') || '');
  const initVerifiedCc = Array.isArray(params.verifiedSupplierCc) && params.verifiedSupplierCc.length
    ? params.verifiedSupplierCc
    : (initEmailInfo?.verified ? initEmailInfo.ccList : []);

  const state = {
    orderType: initOrderType,
    serviceType: initServiceType,
    customerId: String(params.customerId || ''),
    customerSearchLabel: String(params.customerSearchLabel || ''),
    guestRepName: String(params.guestRepName || ''),
    guestPhone: String(params.guestPhone || ''),
    payerName: String(params.payerName || ''),
    guestNote: String(params.guestNote || ''),
    customerType: normalizeQuickCustomerType(params.customerType),
    partnerCustomerId: String(params.partnerCustomerId || ''),
    ctvName: String(params.ctvName || ''),
    ctvUid: String(params.ctvUid || ''),
    ctvProfileCode: String(params.ctvProfileCode || ''),
    ctvUnidentified: params.ctvUnidentified === true,
    sourceQuoteCode: String(params.sourceQuoteCode || '').trim().toUpperCase(),
    sourceQuoteVersion: Number(params.sourceQuoteVersion) || 0,
    quotedBaseCtvTotal: Number(params.quotedBaseCtvTotal) || 0,
    quotedClientSellingTotal: Number(params.quotedClientSellingTotal) || 0,
    quoteLinkedOrderCode: String(params.quoteLinkedOrderCode || '').trim().toUpperCase(),
    quoteIsStale: params.quoteIsStale === true,
    allowReuseQuoteCode: false,
    supplierCode: String(params.supplierCode || params.supplier?.supplierCode || ''),
    supplierFacilityId: String(params.facilityId || params.hotelId || params.supplier?.catalogHotelId || params.supplier?.facilityId || params.supplier?.hotelId || ''),
    supplierName: String(params.supplierName || params.supplier?.name || params.supplier?.supplierName || ''),
    tempSupplierName: String(params.tempSupplierName || ''),
    isTemporarySupplier: Boolean(params.tempSupplierName && !params.supplierCode),
    selectedSupplier: params.supplier || null,
    verifiedSupplierEmail: initVerifiedEmail,
    verifiedSupplierCc: initVerifiedCc,
    bookingEmail: String(params.bookingEmail || initVerifiedEmail || ''),
    supplierCcText: String(params.supplierCcText || (initVerifiedCc.length ? initVerifiedCc.join('; ') : '')),
    checkIn: String(params.checkIn || todayIsoPlus(3)),
    checkOut: String(params.checkOut || todayIsoPlus(5)),
    roomName: String(params.roomName || initRoomLines[0]?.roomName || ''),
    roomLines: initRoomLines,
    bedSplitNotice: '',
    roomOptions: [],
    roomOptionsLoading: false,
    roomOptionsError: false,
    routeLabel: String(params.routeLabel || ''),
    tourGroupName: String(params.tourGroupName || ''),
    roomsCount: initOrderType === 'BOOKING' ? sumHotelRooms(initRoomLines) : (params.roomsCount === undefined ? 1 : (parseStrictRoomQty(params.roomsCount).ok ? parseStrictRoomQty(params.roomsCount).value : 0)),
    roomsCountInvalid: initOrderType !== 'BOOKING' && params.roomsCount !== undefined && !parseStrictRoomQty(params.roomsCount).ok,
    roomsCountError: initOrderType !== 'BOOKING' && params.roomsCount !== undefined ? parseStrictRoomQty(params.roomsCount).error : '',
    adults: Math.max(1, Number(params.adults) || 2),
    children: Math.max(0, Number(params.children) || 0),
    childAgesRaw: params.childAgesRaw !== undefined && params.childAgesRaw !== null
      ? String(params.childAgesRaw).trim()
      : normalizeChildAgesText(params.childAgesText ?? params.childAges ?? ''),
    infants: Math.max(0, Number(params.infants) || 0),
    supplierNote: String(params.supplierNote || ''),
    bookingDate: getVnTodayIso(),
    bookingDateTimeVn: formatQuickVnDateTime(Date.now()),
    createdDateVn: extractQuickVnDateIso(params.createdDateVn || params.createdAt || ''),
    quickSessionIdemKey: `qsk_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    draftOrderCode: String(params.draftOrderCode || '').trim().toUpperCase(),
    showPriceDetails: false,
    totalReceivable: 0,
    receivableBase: Math.max(0, Math.round(Number(params.totalReceivable) || (params.sourceQuoteCode ? Number(params.quotedBaseCtvTotal) : 0) || 0)),
    receivableLocked: false,
    nonHotelSell: 0,
    nonHotelSellInvalid: false,
    savedSuccess: null,
    existingOrderCode: String(params.existingOrderCode || '').trim().toUpperCase(),
    existingLookupText: String(params.existingOrderCode || '').trim().toUpperCase(),
    attachLater: params.attachLater === true && !params.existingOrderCode,
    linkedOrder: null,
    linkedItems: [],
    linkedItemId: '',
    urgent: params.urgent === true,
    submitting: false,
    showCreateCustomer: false,
    showCreatePartner: false
  };
  state.receivableLocked = state.receivableBase > 0;
  if (state.receivableLocked) {
    for (const ln of state.roomLines) {
      if (!ln.sellSource) ln.sellSource = 'quote';
    }
  }
  if (initOrderType !== 'BOOKING') state.nonHotelSell = state.receivableBase;
  state.totalReceivable = state.receivableBase;

  let suppliersCache = Array.isArray(ctx.state?.suppliersCache) ? ctx.state.suppliersCache : [];
  let drpInstance = null;
  let supPicker = null;
  let customerSearchTimer = null;
  let partnerSearchTimer = null;
  let destroyed = false;
  let activeIdempotencyKey = '';
  let activeFingerprint = '';
  let roomLoadSeq = 0;
  const priceSeq = createLookupSequencer();
  const lineSellUi = new WeakMap();
  const lineSellMeta = new WeakMap();
  const localHotelDetailCache = new Map();
  const hotelDetailInFlight = new Map();
  let priceTimer = null;
  let pricePromise = Promise.resolve();

  function getCatalogHotels() {
    if (Array.isArray(ctx?.state?.catalogHotels) && ctx.state.catalogHotels.length) {
      return ctx.state.catalogHotels;
    }
    if (Array.isArray(globalThis?.window?.CATALOG?.hotels) && globalThis.window.CATALOG.hotels.length) {
      return globalThis.window.CATALOG.hotels;
    }
    if (Array.isArray(globalThis?.__ttPortalCatalogHotels) && globalThis.__ttPortalCatalogHotels.length) {
      return globalThis.__ttPortalCatalogHotels;
    }
    if (Array.isArray(ctx?.catalogHotels) && ctx.catalogHotels.length) {
      return ctx.catalogHotels;
    }
    return [];
  }

  function resetSubmissionKey() {
    // After a successful save the idempotencyKey stays frozen so re-clicking never creates a duplicate order.
    if (state.savedSuccess) return;
    activeIdempotencyKey = '';
    activeFingerprint = '';
  }

  function computeFormFingerprint() {
    return JSON.stringify([
      state.orderType,
      state.serviceType,
      state.customerId,
      guestNameInput.value.trim(),
      state.customerType,
      ctvInput.value.trim(),
      state.supplierCode,
      state.tempSupplierName,
      supPicker ? supPicker.input.value.trim() : state.supplierName,
      state.checkIn,
      state.checkOut,
      state.roomName.trim(),
      state.roomLines,
      state.roomsCount,
      state.adults,
      state.children,
      state.childAgesRaw,
      state.bookingDate,
      state.infants,
      emailInput.value.trim().toLowerCase(),
      supplierCcInput.value.trim().toLowerCase(),
      state.supplierNote.trim(),
      computeReceivable().amount,
      state.existingOrderCode,
      state.attachLater,
      state.urgent
    ]);
  }

  const wrap = doc.createElement('div');
  wrap.className = 'ops-narrow-wrap ops-qv9-shell';
  wrap.setAttribute('data-quick-order-v9', 'true');

  const head = doc.createElement('div');
  head.className = 'ops-qv9-header';
  const eyebrow = doc.createElement('p');
  eyebrow.className = 'ops-eyebrow';
  const title = doc.createElement('h1');
  title.className = 'ops-page-title ops-qv9-title';
  title.textContent = 'Tạo đơn nhanh';
  head.append(eyebrow, title);

  const card = doc.createElement('div');
  card.className = 'ops-card';

  const errorBox = doc.createElement('div');
  errorBox.className = 'ops-alert ops-alert-red';
  errorBox.hidden = true;

  // 3 Tabs: Booking | Dich vu le | Tour (v9 pill bar)
  const tabsRow = doc.createElement('div');
  tabsRow.className = 'ops-tabs ops-qv9-tabs';
  tabsRow.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  for (const t of ORDER_TABS) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'ops-tab-btn ops-qv9-tab';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('data-order-type', t.id);
    btn.textContent = t.label;
    btn.addEventListener('click', () => {
      if (state.orderType === t.id) return;
      state.orderType = t.id;
      if (t.id === 'BOOKING') state.serviceType = 'hotel';
      else if (t.id === 'TOUR_GROUP') state.serviceType = 'landtour';
      else if (state.serviceType === 'hotel') state.serviceType = 'flight';
      if (supPicker) {
        supPicker.setServiceType(state.orderType === 'BOOKING' ? 'hotel' : '');
      }
      resetSubmissionKey();
      syncTabUi();
      loadHotelRoomTypes(state.selectedSupplier, { clearStale: false });
      mountPicker();
    });
    tabButtons.set(t.id, btn);
    tabsRow.appendChild(btn);
  }

  const form = doc.createElement('form');
  form.className = 'ops-form-stack';
  form.setAttribute('novalidate', 'true');
  form.addEventListener('submit', (ev) => ev.preventDefault());

  // 0. Dán mã báo giá BG... (#4)
  const quoteLookupBox = doc.createElement('div');
  quoteLookupBox.className = 'ops-inline-panel';
  quoteLookupBox.setAttribute('data-quote-lookup-box', 'true');
  quoteLookupBox.style.padding = '10px 12px';
  quoteLookupBox.style.gap = '8px';

  const quoteRow = doc.createElement('div');
  quoteRow.setAttribute('data-internal-row', 'quote');
  quoteRow.style.display = 'flex';
  quoteRow.style.flexWrap = 'nowrap';
  quoteRow.style.alignItems = 'flex-end';
  quoteRow.style.gap = '8px';

  const quoteInpField = doc.createElement('div');
  quoteInpField.className = 'ops-field';
  quoteInpField.style.flex = '1 1 0';
  quoteInpField.style.minWidth = '0';
  const quoteLbl = doc.createElement('label');
  quoteLbl.className = 'ops-label';
  quoteLbl.textContent = 'Mã báo giá (nếu có)';
  const quoteCodeInput = doc.createElement('input');
  quoteCodeInput.type = 'text';
  quoteCodeInput.className = 'ops-input';
  quoteCodeInput.setAttribute('data-field', 'quoteCodeInput');
  quoteCodeInput.placeholder = 'Nhập hoặc dán mã';
  quoteCodeInput.value = state.sourceQuoteCode;
  quoteInpField.append(quoteLbl, quoteCodeInput);

  const quoteLookupBtn = doc.createElement('button');
  quoteLookupBtn.type = 'button';
  quoteLookupBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
  quoteLookupBtn.setAttribute('data-action', 'lookup-quote-code');
  quoteLookupBtn.style.height = '40px';
  quoteLookupBtn.style.flex = '0 0 auto';
  quoteLookupBtn.style.whiteSpace = 'nowrap';
  quoteLookupBtn.textContent = 'Lấy báo giá';

  quoteRow.append(quoteInpField, quoteLookupBtn);

  const quoteFeedbackSlot = doc.createElement('div');
  quoteFeedbackSlot.setAttribute('data-quote-feedback', 'true');
  quoteFeedbackSlot.style.display = 'flex';
  quoteFeedbackSlot.style.flexDirection = 'column';
  quoteFeedbackSlot.style.gap = '6px';
  quoteFeedbackSlot.hidden = true;

  quoteLookupBox.append(quoteRow, quoteFeedbackSlot);

  function renderQuoteFeedback() {
    quoteFeedbackSlot.innerHTML = '';
    const hasQuote = Boolean(state.sourceQuoteCode);
    quoteFeedbackSlot.hidden = !hasQuote;
    if (!hasQuote) return;

    const infoLine = doc.createElement('div');
    infoLine.className = 'ops-alert ops-alert-blue';
    infoLine.style.marginBottom = '0';
    const parts = [`Đã nạp mã báo giá ${state.sourceQuoteCode}`];
    if (state.quotedBaseCtvTotal > 0) {
      parts.push(`Phải thu Times: ${formatQuickVnd(state.quotedBaseCtvTotal)}`);
    }
    infoLine.textContent = parts.join(' \u00b7 ');
    quoteFeedbackSlot.appendChild(infoLine);

    if (state.quotedClientSellingTotal > 0) {
      const sellRef = doc.createElement('div');
      sellRef.className = 'ops-help';
      sellRef.setAttribute('data-quote-client-selling', 'true');
      sellRef.style.fontWeight = '700';
      sellRef.style.color = '#374151';
      sellRef.textContent = `Giá CTV báo khách (tham khảo): ${formatQuickVnd(state.quotedClientSellingTotal)}`;
      quoteFeedbackSlot.appendChild(sellRef);
    }

    if (state.ctvUnidentified) {
      const unid = doc.createElement('div');
      unid.className = 'ops-alert ops-alert-amber';
      unid.setAttribute('data-quote-unidentified-ctv', 'true');
      unid.style.marginBottom = '0';
      unid.textContent = 'Chưa xác định CTV trên mã báo giá này — bạn có thể chọn CTV ở ô "CTV/ Đại lý" bên dưới hoặc giữ nhãn nội bộ "Chưa xác định CTV".';
      quoteFeedbackSlot.appendChild(unid);
    }

    if (state.quoteIsStale) {
      const staleEl = doc.createElement('div');
      staleEl.className = 'ops-alert ops-alert-amber';
      staleEl.setAttribute('data-quote-stale-warning', 'true');
      staleEl.style.marginBottom = '0';
      staleEl.textContent = 'Cảnh báo: Báo giá này đã cũ / quá hạn hoặc có thể đã thay đổi giá — vui lòng kiểm tra lại giá trước khi lưu đơn.';
      quoteFeedbackSlot.appendChild(staleEl);
    }

    if (state.quoteLinkedOrderCode) {
      const linkedBox = doc.createElement('div');
      linkedBox.className = 'ops-alert ops-alert-amber';
      linkedBox.setAttribute('data-quote-linked-warning', 'true');
      linkedBox.style.marginBottom = '0';
      linkedBox.style.display = 'flex';
      linkedBox.style.flexDirection = 'column';
      linkedBox.style.gap = '6px';

      const lTxt = doc.createElement('div');
      lTxt.textContent = `Mã báo giá ${state.sourceQuoteCode} đã gắn với đơn ${state.quoteLinkedOrderCode}.`;
      const lActs = doc.createElement('div');
      lActs.style.display = 'flex';
      lActs.style.flexWrap = 'wrap';
      lActs.style.alignItems = 'center';
      lActs.style.gap = '8px';

      const openOldBtn = doc.createElement('button');
      openOldBtn.type = 'button';
      openOldBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
      openOldBtn.setAttribute('data-action', 'open-linked-order');
      openOldBtn.textContent = `Mở đơn hiện có (${state.quoteLinkedOrderCode})`;
      openOldBtn.addEventListener('click', () => {
        if (typeof ctx.onOpenOrderDetail === 'function') {
          ctx.onOpenOrderDetail(state.quoteLinkedOrderCode);
        } else if (typeof ctx.navigate === 'function') {
          ctx.navigate('order-detail', { orderCode: state.quoteLinkedOrderCode });
        }
      });

      const reuseLbl = doc.createElement('label');
      reuseLbl.style.display = 'inline-flex';
      reuseLbl.style.alignItems = 'center';
      reuseLbl.style.gap = '6px';
      reuseLbl.style.fontSize = '12px';
      reuseLbl.style.fontWeight = '600';
      const reuseChk = doc.createElement('input');
      reuseChk.type = 'checkbox';
      reuseChk.setAttribute('data-field', 'allowReuseQuoteCode');
      reuseChk.checked = state.allowReuseQuoteCode;
      reuseChk.addEventListener('change', () => {
        state.allowReuseQuoteCode = reuseChk.checked;
        resetSubmissionKey();
      });
      reuseLbl.append(reuseChk, doc.createTextNode('Xác nhận dùng lại cho giao dịch khác'));

      lActs.append(openOldBtn, reuseLbl);
      linkedBox.append(lTxt, lActs);
      quoteFeedbackSlot.appendChild(linkedBox);
    }
  }

  async function handleLookupQuoteCode() {
    const rawCode = quoteCodeInput.value.trim().toUpperCase();
    if (!rawCode) {
      ctx.onToast?.('Vui lòng dán mã báo giá (VD: BG000001).', 'warn');
      quoteCodeInput.focus();
      return;
    }
    if (!ctx.client || typeof ctx.client.lookupQuoteByCode !== 'function') {
      ctx.onToast?.('Chưa sẵn sàng tra cứu mã báo giá.', 'warn');
      return;
    }
    quoteLookupBtn.disabled = true;
    quoteLookupBtn.textContent = 'Đang lấy...';
    showError('');
    try {
      const res = await ctx.client.lookupQuoteByCode(rawCode);
      if (destroyed) return;
      const q = res?.quote || res?.data || res || {};
      const quoteCode = String(q.quoteCode || rawCode).trim().toUpperCase();
      const hotels = Array.isArray(q.hotels) && q.hotels.length ? q.hotels : [];
      const baseCtvTotal = Math.max(0, Math.round(Number(q.baseCtvTotal ?? q.ctvTotal ?? 0) || 0));
      const clientSellingTotal = Math.max(0, Math.round(Number(q.clientSellingTotal ?? q.grandTotal ?? 0) || 0));
      const hasCtvIdentity = Boolean(q.ctvUid || q.ctvProfileCode || q.ctvName);
      const isStale = Boolean(q.isStale === true || q.expired === true || q.priceChanged === true);
      const linkedOrderCode = String(q.linkedOrderCode || '').trim().toUpperCase();

      // Multi-hotel quote on Quick Order -> auto-handoff to Detailed Order (#4)
      if (hotels.length > 1) {
        const mappedItems = hotels.map((h) => {
          const hRooms = Array.isArray(h.rooms) && h.rooms.length
            ? h.rooms.map((r) => ({
              roomName: String(r.roomName || r.name || ''),
              qty: Math.max(1, Number(r.qty || r.rooms || 1)),
              bedType: normalizeQuickBedType(r.bedType),
              unitSell: Number.isFinite(Number(r.ctvUnitPrice ?? r.baseUnitSell)) ? Number(r.ctvUnitPrice ?? r.baseUnitSell) : null
            }))
            : [{ roomName: String(h.roomName || ''), qty: Math.max(1, Number(h.roomsCount || 1)), bedType: 'Double' }];
          return {
            serviceType: 'hotel',
            supplierName: String(h.hotelName || h.name || ''),
            facilityId: String(h.hotelId || h.catalogHotelId || h.facilityId || ''),
            checkIn: String(h.fromDate || h.checkIn || q.fromDate || todayIsoPlus(3)),
            checkOut: String(h.toDate || h.checkOut || q.toDate || todayIsoPlus(5)),
            adults: Math.max(1, Number(h.adults ?? q.adults ?? 2)),
            children: Math.max(0, Number(h.children ?? q.children ?? 0)),
            childAgesText: normalizeChildAgesText(h.childAges ?? q.childAges ?? ''),
            roomLines: hRooms,
            expanded: true
          };
        });
        const handoffPayload = {
          orderType: 'BOOKING',
          sourceQuoteCode: quoteCode,
          sourceQuoteVersion: Number(q.quoteVersion || q.version || 1),
          quotedBaseCtvTotal: baseCtvTotal,
          quotedClientSellingTotal: clientSellingTotal,
          quoteLinkedOrderCode: linkedOrderCode,
          quoteIsStale: isStale,
          quickTotalReceivable: baseCtvTotal,
          customerType: 'CTV',
          ctvUid: String(q.ctvUid || ''),
          ctvName: String(q.ctvName || ''),
          ctvProfileCode: String(q.ctvProfileCode || ''),
          ctvUnidentified: !hasCtvIdentity,
          guestRepName: String(q.guestRepName || state.guestRepName || ''),
          guestPhone: String(q.guestPhone || state.guestPhone || ''),
          items: mappedItems,
          guestEditorOpen: true
        };
        ctx.onToast?.(`Báo giá ${quoteCode} có ${hotels.length} khách sạn — đã chuyển sang Tạo đơn chi tiết.`, 'info');
        if (typeof ctx.onHandoffToDetailed === 'function') {
          ctx.onHandoffToDetailed(handoffPayload);
        } else if (typeof ctx.onOpenDetailedOrder === 'function') {
          ctx.onOpenDetailedOrder(handoffPayload);
        } else if (typeof ctx.navigate === 'function') {
          ctx.navigate('create-order', handoffPayload);
        }
        return;
      }

      state.sourceQuoteCode = quoteCode;
      state.sourceQuoteVersion = Number(q.quoteVersion || q.version || 1);
      state.quotedBaseCtvTotal = baseCtvTotal;
      state.quotedClientSellingTotal = clientSellingTotal;
      state.quoteLinkedOrderCode = linkedOrderCode;
      state.quoteIsStale = isStale;
      state.allowReuseQuoteCode = false;
      quoteCodeInput.value = quoteCode;

      // CTV assignment
      state.customerType = 'CTV';
      custTypeSelect.value = 'CTV';
      if (hasCtvIdentity) {
        state.ctvUid = String(q.ctvUid || '');
        state.ctvName = String(q.ctvName || '');
        state.ctvProfileCode = String(q.ctvProfileCode || '');
        state.ctvUnidentified = false;
      } else {
        state.ctvUid = '';
        state.ctvName = '';
        state.ctvProfileCode = '';
        state.ctvUnidentified = true;
      }
      syncPartnerFieldUi();

      // Base CTV Total -> Phải thu Times (NEVER clientSellingTotal!). Locked: the quoted sell price is kept, never overwritten by web lookup.
      if (baseCtvTotal > 0) {
        state.receivableBase = baseCtvTotal;
        state.receivableLocked = true;
        state.totalReceivable = baseCtvTotal;
        if (state.orderType !== 'BOOKING') {
          state.nonHotelSell = baseCtvTotal;
          nonHotelSellInput.value = formatVndNumberDots(baseCtvTotal);
        }
      }

      // Single hotel fill
      const primaryHotel = hotels[0] || {};
      const hotelName = String(primaryHotel.hotelName || q.hotelName || '').trim();
      const hotelId = String(primaryHotel.hotelId || primaryHotel.catalogHotelId || q.hotelId || '').trim();
      const fromDate = String(primaryHotel.fromDate || q.fromDate || '').slice(0, 10);
      const toDate = String(primaryHotel.toDate || q.toDate || '').slice(0, 10);
      if (fromDate) state.checkIn = fromDate;
      if (toDate) state.checkOut = toDate;
      if (Number.isFinite(Number(q.adults)) && Number(q.adults) > 0) state.adults = Math.max(1, Math.floor(Number(q.adults)));
      if (Number.isFinite(Number(q.children)) && Number(q.children) >= 0) {
        state.children = Math.max(0, Math.floor(Number(q.children)));
        clearChildAgesIfZero(state.children, state);
      }
      if (q.childAges !== undefined || q.childAgesText !== undefined) {
        state.childAgesRaw = state.children > 0
          ? normalizeChildAgesText(q.childAgesText ?? q.childAges ?? '')
          : '';
        childAgesInput.value = state.childAgesRaw;
      }
      syncChildAgesVisibility();
      const qRooms = Array.isArray(primaryHotel.rooms) && primaryHotel.rooms.length
        ? primaryHotel.rooms
        : (Array.isArray(q.rooms) ? q.rooms : []);
      if (qRooms.length > 0) {
        state.bedSplitNotice = '';
        state.roomLines = qRooms.map((r) => makeRoomLine({
          roomName: r.roomName || r.name || '',
          qty: r.qty || r.rooms || 1,
          nights: currentStayNights(),
          bedType: r.bedType || 'Double',
          unitSell: r.ctvUnitPrice ?? r.baseUnitSell ?? r.unitSell
        }));
        state.roomName = state.roomLines[0]?.roomName || '';
        state.roomsCount = sumHotelRooms(state.roomLines, 1);
      }
      if (state.receivableLocked) {
        for (const ln of state.roomLines) {
          if (!ln.sellSource) ln.sellSource = 'quote';
          ln.lockedKey = '';
        }
      }

      if (hotelName) {
        await ensureSuppliersLoaded();
        const nameFold = foldQuickVi(hotelName);
        const matchedSup = suppliersCache.find((s) => (
          (hotelId && String(s.catalogHotelId || s.facilityId || s.hotelId || '').trim().toLowerCase() === hotelId.toLowerCase())
          || foldQuickVi(s.name || s.supplierName || '') === nameFold
        ));
        if (matchedSup) {
          state.selectedSupplier = matchedSup;
          state.supplierCode = String(matchedSup.supplierCode || matchedSup.code || '');
          state.supplierFacilityId = String(matchedSup.catalogHotelId || matchedSup.facilityId || matchedSup.hotelId || hotelId);
          state.supplierName = String(matchedSup.name || matchedSup.supplierName || hotelName);
          if (supPicker) supPicker.input.value = state.supplierName;
          const info = extractVerifiedSupplierEmails(matchedSup);
          if (info.verified) {
            state.verifiedSupplierEmail = info.to;
            state.bookingEmail = info.to;
            state.verifiedSupplierCc = parseQuickSupplierCc(info.ccList.join(';'), info.to);
            state.supplierCcText = state.verifiedSupplierCc.join('; ');
            emailInput.value = state.bookingEmail;
            supplierCcInput.value = state.supplierCcText;
            updateEmailHint();
          }
          loadHotelRoomTypes(matchedSup, { clearStale: false });
        } else {
          state.supplierName = hotelName;
          state.supplierFacilityId = hotelId;
          if (supPicker) supPicker.input.value = hotelName;
          loadHotelRoomTypes({ supplierName: hotelName, name: hotelName, facilityId: hotelId, catalogHotelId: hotelId }, { clearStale: false });
        }
      }

      mountPicker();
      renderHotelRoomLines();
      renderQuoteFeedback();
      resetSubmissionKey();
      schedulePriceLookup({ immediate: true });
      renderChildAgesFeedback();
      ctx.onToast?.(`Đã lấy dữ liệu từ báo giá ${quoteCode}.`, 'success');
    } catch (err) {
      if (!destroyed) {
        showError(err?.message || `Không tìm thấy mã báo giá ${rawCode}.`);
      }
    } finally {
      if (!destroyed) {
        quoteLookupBtn.disabled = false;
        quoteLookupBtn.textContent = 'Lấy báo giá';
      }
    }
  }

  quoteLookupBtn.addEventListener('click', () => handleLookupQuoteCode());
  quoteCodeInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      handleLookupQuoteCode();
    }
  });

  // 1. Tim hoac tao khach
  const custField = doc.createElement('div');
  custField.className = 'ops-field ops-combo-wrap';
  const custLabel = doc.createElement('label');
  custLabel.className = 'ops-label';
  custLabel.textContent = 'Tìm hoặc tạo khách';
  const custInput = doc.createElement('input');
  custInput.type = 'text';
  custInput.className = 'ops-input';
  custInput.placeholder = 'Tìm theo tên, số điện thoại hoặc email...';
  custInput.autocomplete = 'off';
  custInput.value = state.customerSearchLabel;

  const custDropdown = doc.createElement('div');
  custDropdown.className = 'ops-combo-dropdown';
  custDropdown.hidden = true;
  custField.append(custLabel, custInput, custDropdown);

  // Inline create customer panel
  const createCustPanel = doc.createElement('div');
  createCustPanel.className = 'ops-inline-panel';
  createCustPanel.hidden = true;

  const createCustHead = doc.createElement('div');
  createCustHead.className = 'ops-inline-panel-head';
  const createCustTitle = doc.createElement('span');
  createCustTitle.textContent = 'Tạo hồ sơ khách mới tại chỗ';
  const createCustClose = doc.createElement('button');
  createCustClose.type = 'button';
  createCustClose.className = 'ops-back-link';
  createCustClose.textContent = 'Đóng';
  createCustClose.addEventListener('click', () => {
    state.showCreateCustomer = false;
    createCustPanel.hidden = true;
  });
  createCustHead.append(createCustTitle, createCustClose);

  const ccGrid1 = doc.createElement('div');
  ccGrid1.className = 'ops-grid-2';
  const ccNameInput = doc.createElement('input');
  ccNameInput.type = 'text';
  ccNameInput.className = 'ops-input';
  ccNameInput.placeholder = 'Tên khách đại diện lưu trú *';
  const ccPhoneInput = doc.createElement('input');
  ccPhoneInput.type = 'tel';
  ccPhoneInput.className = 'ops-input';
  ccPhoneInput.placeholder = 'Số điện thoại *';
  ccGrid1.append(ccNameInput, ccPhoneInput);

  const ccGrid2 = doc.createElement('div');
  ccGrid2.className = 'ops-grid-2';
  const ccTypeSelect = doc.createElement('select');
  ccTypeSelect.className = 'ops-select';
  ccTypeSelect.innerHTML = '<option value="RETAIL">Khách lẻ</option><option value="CTV">Cộng tác viên</option>';
  const ccCtvInput = doc.createElement('input');
  ccCtvInput.type = 'text';
  ccCtvInput.className = 'ops-input';
  ccCtvInput.placeholder = 'Tên cộng tác viên (tách riêng tên khách)';
  ccCtvInput.hidden = true;
  ccTypeSelect.addEventListener('change', () => {
    ccCtvInput.hidden = ccTypeSelect.value !== 'CTV';
  });
  ccGrid2.append(ccTypeSelect, ccCtvInput);

  const ccNoteInput = doc.createElement('input');
  ccNoteInput.type = 'text';
  ccNoteInput.className = 'ops-input';
  ccNoteInput.placeholder = 'Ghi chú (VD: người thanh toán khác người lưu trú)';

  const ccSaveBtn = doc.createElement('button');
  ccSaveBtn.type = 'button';
  ccSaveBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
  ccSaveBtn.textContent = 'Lưu hồ sơ khách';
  ccSaveBtn.addEventListener('click', async () => {
    const name = ccNameInput.value.trim();
    const phone = ccPhoneInput.value.trim();
    if (!name) {
      ctx.onToast('Vui lòng nhập tên khách đại diện lưu trú.', 'warn');
      ccNameInput.focus();
      return;
    }
    ccSaveBtn.disabled = true;
    try {
      const custType = ccTypeSelect.value === 'CTV' ? 'CTV' : 'RETAIL';
      const res = await ctx.client.createCustomer({
        defaultGuestRepName: name,
        name,
        phone,
        customerType: custType,
        ctvName: custType === 'CTV' ? ccCtvInput.value.trim() : '',
        notes: ccNoteInput.value.trim()
      });
      const created = res?.customer || res?.data || res || {};
      applySelectedCustomer({
        customerId: created.customerId || created.id || '',
        defaultGuestRepName: created.defaultGuestRepName || name,
        phone: created.phone || phone,
        customerType: created.customerType || custType,
        ctvName: created.ctvName || (custType === 'CTV' ? ccCtvInput.value.trim() : ''),
        ctvUid: created.ctvUid || '',
        notes: created.notes || ccNoteInput.value.trim()
      });
      state.showCreateCustomer = false;
      createCustPanel.hidden = true;
      ctx.onToast('Đã tạo hồ sơ khách mới.', 'success');
    } catch (err) {
      ctx.onToast(`Không thể tạo hồ sơ khách: ${err?.message || 'Lỗi kết nối'}`, 'error');
    } finally {
      ccSaveBtn.disabled = false;
    }
  });

  createCustPanel.append(createCustHead, ccGrid1, ccGrid2, ccNoteInput, ccSaveBtn);

  // 2. Exact order: Ten khach dai dien luu tru -> Loai khach (Khach le / Cong tac vien) -> Ten cong tac vien (ONLY when CTV)
  const guestRow = doc.createElement('div');
  guestRow.className = 'ops-grid-2';

  const guestNameField = doc.createElement('div');
  guestNameField.className = 'ops-field';
  const guestNameLabel = doc.createElement('label');
  guestNameLabel.className = 'ops-label';
  guestNameLabel.textContent = 'Tên khách (nếu có)';
  const guestNameInput = doc.createElement('input');
  guestNameInput.type = 'text';
  guestNameInput.className = 'ops-input';
  guestNameInput.setAttribute('data-field', 'guestRepName');
  guestNameInput.placeholder = 'Để trống nếu đang hỏi phòng';
  guestNameInput.value = state.guestRepName;
  guestNameInput.addEventListener('input', () => {
    state.guestRepName = guestNameInput.value;
    resetSubmissionKey();
  });
  guestNameField.append(guestNameLabel, guestNameInput);

  const custTypeField = doc.createElement('div');
  custTypeField.className = 'ops-field';
  const custTypeLabel = doc.createElement('label');
  custTypeLabel.className = 'ops-label';
  custTypeLabel.textContent = 'Loại khách';
  const custTypeSelect = doc.createElement('select');
  custTypeSelect.className = 'ops-select';
  custTypeSelect.setAttribute('data-field', 'customerType');
  custTypeSelect.innerHTML = '<option value="RETAIL">Khách lẻ</option><option value="CTV">CTV</option><option value="AGENCY">Đại lý</option>';
  custTypeSelect.value = state.customerType;
  custTypeField.append(custTypeLabel, custTypeSelect);

  guestRow.append(guestNameField, custTypeField);

  // Row: Số điện thoại + CTV/ Đại lý (#14 — replaces "Người thanh toán", keeps guestRepName separate for Email NCC)
  const phonePartnerRow = doc.createElement('div');
  phonePartnerRow.className = 'ops-grid-2';

  const phoneField = doc.createElement('div');
  phoneField.className = 'ops-field';
  const phoneLabel = doc.createElement('label');
  phoneLabel.className = 'ops-label';
  phoneLabel.textContent = 'SĐT khách (nếu có)';
  const phoneInput = doc.createElement('input');
  phoneInput.type = 'tel';
  phoneInput.className = 'ops-input';
  phoneInput.setAttribute('data-field', 'guestPhone');
  phoneInput.placeholder = 'Nhập số điện thoại';
  phoneInput.value = state.guestPhone;
  phoneInput.addEventListener('input', () => {
    state.guestPhone = phoneInput.value.trim();
    resetSubmissionKey();
  });
  phoneField.append(phoneLabel, phoneInput);

  const ctvField = doc.createElement('div');
  ctvField.className = 'ops-field ops-combo-wrap';
  const ctvLabel = doc.createElement('label');
  ctvLabel.className = 'ops-label';
  ctvLabel.textContent = 'CTV/ Đại lý';

  const ctvInput = doc.createElement('input');
  ctvInput.type = 'text';
  ctvInput.className = 'ops-input';
  ctvInput.setAttribute('data-field', 'ctvName');
  ctvInput.autocomplete = 'off';

  const partnerDropdown = doc.createElement('div');
  partnerDropdown.className = 'ops-combo-dropdown';
  partnerDropdown.hidden = true;

  const partnerMetaLine = doc.createElement('div');
  partnerMetaLine.style.display = 'flex';
  partnerMetaLine.style.alignItems = 'center';
  partnerMetaLine.style.justifyContent = 'space-between';
  partnerMetaLine.style.flexWrap = 'wrap';
  partnerMetaLine.style.gap = '6px';
  partnerMetaLine.style.marginTop = '4px';

  const partnerChipSpan = doc.createElement('span');
  partnerChipSpan.className = 'ops-help';
  partnerChipSpan.style.fontWeight = '600';

  const quickCreatePartnerBtn = doc.createElement('button');
  quickCreatePartnerBtn.type = 'button';
  quickCreatePartnerBtn.className = 'ops-room-mode-btn';
  quickCreatePartnerBtn.setAttribute('data-action', 'quick-create-partner');
  quickCreatePartnerBtn.textContent = '+ Tạo mới';
  partnerMetaLine.append(partnerChipSpan, quickCreatePartnerBtn);

  // Inline compact "+ Tạo mới" CTV/Đại lý panel with 409 DUPLICATE_PHONE_REVIEW handling (#14)
  // v6.8.20 (#8): lives directly under the "Số điện thoại / CTV / Đại lý" row, spans 100% width on mobile, stacked rows.
  const createPartnerPanel = doc.createElement('div');
  createPartnerPanel.className = 'ops-inline-panel';
  createPartnerPanel.setAttribute('data-partner-create-panel', 'true');
  createPartnerPanel.style.marginTop = '0';
  createPartnerPanel.style.width = '100%';
  createPartnerPanel.style.maxWidth = '100%';
  createPartnerPanel.style.minWidth = '0';
  createPartnerPanel.style.boxSizing = 'border-box';
  createPartnerPanel.style.gridColumn = '1 / -1';
  createPartnerPanel.hidden = true;

  const cpHead = doc.createElement('div');
  cpHead.className = 'ops-inline-panel-head';
  const cpTitle = doc.createElement('span');
  cpTitle.textContent = 'Tạo mới CTV / Đại lý tại chỗ';
  const cpClose = doc.createElement('button');
  cpClose.type = 'button';
  cpClose.className = 'ops-back-link';
  cpClose.textContent = 'Đóng';
  cpClose.addEventListener('click', () => {
    state.showCreatePartner = false;
    createPartnerPanel.hidden = true;
    cpDupSlot.hidden = true;
    cpDupSlot.innerHTML = '';
  });
  cpHead.append(cpTitle, cpClose);

  const cpGrid = doc.createElement('div');
  cpGrid.setAttribute('data-partner-create-fields', 'stack');
  cpGrid.style.display = 'flex';
  cpGrid.style.flexDirection = 'column';
  cpGrid.style.gap = '10px';
  cpGrid.style.width = '100%';
  cpGrid.style.minWidth = '0';
  const cpMkField = (labelEl, inputEl) => {
    const f = doc.createElement('div');
    f.className = 'ops-field';
    f.style.minWidth = '0';
    f.style.width = '100%';
    labelEl.className = 'ops-label';
    inputEl.style.width = '100%';
    inputEl.style.maxWidth = '100%';
    inputEl.style.boxSizing = 'border-box';
    f.append(labelEl, inputEl);
    return f;
  };
  const cpNameLbl = doc.createElement('label');
  cpNameLbl.textContent = 'Tên CTV';
  const cpNameInp = doc.createElement('input');
  cpNameInp.type = 'text';
  cpNameInp.className = 'ops-input';
  cpNameInp.setAttribute('data-field', 'newPartnerName');
  cpNameInp.placeholder = 'Tên CTV / Đại lý *';
  const cpPhoneLbl = doc.createElement('label');
  cpPhoneLbl.textContent = 'Số điện thoại';
  const cpPhoneInp = doc.createElement('input');
  cpPhoneInp.type = 'tel';
  cpPhoneInp.className = 'ops-input';
  cpPhoneInp.setAttribute('data-field', 'newPartnerPhone');
  cpPhoneInp.placeholder = 'Số điện thoại * (0... / +84...)';

  const cpEmailLbl = doc.createElement('label');
  cpEmailLbl.textContent = 'Email (tùy chọn)';
  const cpEmailInp = doc.createElement('input');
  cpEmailInp.type = 'email';
  cpEmailInp.className = 'ops-input';
  cpEmailInp.setAttribute('data-field', 'newPartnerEmail');
  cpEmailInp.placeholder = 'Email (tùy chọn)';
  cpGrid.append(cpMkField(cpNameLbl, cpNameInp), cpMkField(cpPhoneLbl, cpPhoneInp), cpMkField(cpEmailLbl, cpEmailInp));

  const cpDupSlot = doc.createElement('div');
  cpDupSlot.setAttribute('data-duplicate-phone-review', 'true');
  cpDupSlot.style.width = '100%';
  cpDupSlot.style.minWidth = '0';
  cpDupSlot.hidden = true;

  const cpSaveBtn = doc.createElement('button');
  cpSaveBtn.type = 'button';
  cpSaveBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
  cpSaveBtn.setAttribute('data-action', 'save-new-partner');
  cpSaveBtn.style.width = '100%';
  cpSaveBtn.style.boxSizing = 'border-box';
  cpSaveBtn.style.minHeight = '44px';
  cpSaveBtn.textContent = 'Lưu & gắn vào đơn';

  createPartnerPanel.append(cpHead, cpGrid, cpDupSlot, cpSaveBtn);

  function applySelectedPartner(c) {
    const pType = normalizeQuickCustomerType(c.customerType || state.customerType);
    const pName = String(c.ctvName || c.name || c.defaultGuestRepName || '').trim();
    const pCode = String(c.profileCode || c.customerCode || '').trim();
    state.customerType = pType === 'RETAIL' ? state.customerType : pType;
    custTypeSelect.value = state.customerType;
    state.partnerCustomerId = String(c.customerId || c.id || '');
    state.ctvName = pName;
    state.ctvUid = String(c.ctvUid || '');
    state.ctvProfileCode = pCode;
    state.ctvUnidentified = false;
    ctvInput.value = pCode ? `${pName} (${pCode})` : pName;
    partnerDropdown.hidden = true;
    createPartnerPanel.hidden = true;
    state.showCreatePartner = false;
    cpDupSlot.hidden = true;
    cpDupSlot.innerHTML = '';
    syncPartnerFieldUi();
    renderQuoteFeedback();
    resetSubmissionKey();
  }

  function syncPartnerFieldUi() {
    const isRetail = state.customerType === 'RETAIL';
    if (isRetail) {
      ctvInput.placeholder = 'Để trống nếu là khách lẻ';
      ctvInput.value = '';
      ctvInput.disabled = false;
      partnerDropdown.hidden = true;
      quickCreatePartnerBtn.hidden = true;
      createPartnerPanel.hidden = true;
      state.showCreatePartner = false;
      partnerChipSpan.textContent = '';
    } else {
      const typeLbl = formatQuickCustomerTypeLabel(state.customerType);
      ctvInput.placeholder = `Tìm ${typeLbl} theo tên, SĐT (0... / +84...) hoặc mã C0001 / D0001...`;
      if (state.ctvName && !ctvInput.value.trim()) {
        ctvInput.value = state.ctvProfileCode ? `${state.ctvName} (${state.ctvProfileCode})` : state.ctvName;
      }
      quickCreatePartnerBtn.hidden = false;
      cpTitle.textContent = `Tạo mới ${typeLbl} tại chỗ`;
      cpNameLbl.textContent = `Tên ${typeLbl}`;
      if (state.ctvName) {
        partnerChipSpan.textContent = `${typeLbl}${state.ctvProfileCode ? ` · ${state.ctvProfileCode}` : ''} · ${state.ctvName}`;
        partnerChipSpan.style.color = '#047857';
      } else if (state.ctvUnidentified) {
        partnerChipSpan.textContent = 'Chưa xác định CTV';
        partnerChipSpan.style.color = '#B45309';
      } else {
        partnerChipSpan.textContent = '';
      }
    }
  }

  async function doPartnerSearch(q) {
    if (state.customerType === 'RETAIL') {
      partnerDropdown.hidden = true;
      return;
    }
    if (!ctx.client || typeof ctx.client.searchCustomers !== 'function') return;
    try {
      const res = await ctx.client.searchCustomers(q, { customerType: state.customerType });
      if (destroyed) return;
      const rows = Array.isArray(res?.customers) ? res.customers : (Array.isArray(res?.items) ? res.items : []);
      partnerDropdown.innerHTML = '';
      if (!rows.length) {
        const empty = doc.createElement('div');
        empty.className = 'ops-combo-item';
        empty.textContent = q ? 'Không tìm thấy hồ sơ khớp — bấm "+ Tạo mới" bên dưới.' : 'Gõ tên, SĐT hoặc mã C0001 / D0001 để tìm.';
        partnerDropdown.appendChild(empty);
      } else {
        for (const c of rows.slice(0, 10)) {
          const b = doc.createElement('button');
          b.type = 'button';
          b.className = 'ops-combo-item';
          const pName = c.ctvName || c.defaultGuestRepName || c.name || 'Chưa rõ tên';
          const pCode = c.profileCode || c.customerCode || c.customerId || '';
          const pTypeLbl = formatQuickCustomerTypeLabel(c.customerType);
          const tEl = doc.createElement('span');
          tEl.className = 'ops-combo-title';
          tEl.textContent = pCode ? `${pName} · ${pTypeLbl} · ${pCode}` : `${pName} · ${pTypeLbl}`;
          const mEl = doc.createElement('span');
          mEl.className = 'ops-combo-meta';
          mEl.textContent = [c.phone || 'Chưa có SĐT', c.email || ''].filter(Boolean).join(' · ');
          b.append(tEl, mEl);
          b.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
            applySelectedPartner(c);
          });
          partnerDropdown.appendChild(b);
        }
      }
      partnerDropdown.hidden = false;
    } catch (_) {
      partnerDropdown.hidden = true;
    }
  }

  ctvInput.addEventListener('input', () => {
    if (state.customerType === 'RETAIL') {
      state.ctvName = '';
      return;
    }
    state.ctvName = ctvInput.value;
    state.ctvProfileCode = '';
    state.partnerCustomerId = '';
    if (state.ctvName.trim()) state.ctvUnidentified = false;
    clearTimeout(partnerSearchTimer);
    const q = ctvInput.value.trim();
    partnerSearchTimer = setTimeout(() => doPartnerSearch(q), 200);
    resetSubmissionKey();
  });
  ctvInput.addEventListener('focus', () => {
    if (state.customerType !== 'RETAIL') {
      doPartnerSearch(ctvInput.value.trim());
    }
  });
  ctvInput.addEventListener('blur', () => {
    setTimeout(() => { partnerDropdown.hidden = true; }, 160);
  });

  quickCreatePartnerBtn.addEventListener('click', () => {
    state.showCreatePartner = !state.showCreatePartner;
    createPartnerPanel.hidden = !state.showCreatePartner;
    cpDupSlot.hidden = true;
    cpDupSlot.innerHTML = '';
    if (state.showCreatePartner) {
      cpNameInp.value = state.ctvName || '';
      cpPhoneInp.value = '';
      cpEmailInp.value = '';
      cpNameInp.focus();
    }
  });

  cpSaveBtn.addEventListener('click', async () => {
    const pName = cpNameInp.value.trim();
    const pPhone = cpPhoneInp.value.trim();
    const pEmail = cpEmailInp.value.trim();
    if (!pName) {
      ctx.onToast?.('Vui lòng nhập Tên CTV / Đại lý.', 'warn');
      cpNameInp.focus();
      return;
    }
    if (!pPhone) {
      ctx.onToast?.('Vui lòng nhập Số điện thoại bắt buộc.', 'warn');
      cpPhoneInp.focus();
      return;
    }
    cpSaveBtn.disabled = true;
    cpDupSlot.hidden = true;
    cpDupSlot.innerHTML = '';
    try {
      const res = await ctx.client.createCustomer({
        customerType: state.customerType,
        name: pName,
        defaultGuestRepName: pName,
        ctvName: pName,
        phone: pPhone,
        email: pEmail
      });
      if (destroyed) return;
      const created = res?.customer || res?.data || res || {};
      applySelectedPartner({
        customerId: created.customerId || created.id || '',
        profileCode: created.profileCode || created.customerCode || '',
        customerType: created.customerType || state.customerType,
        ctvName: created.ctvName || created.name || pName,
        defaultGuestRepName: created.defaultGuestRepName || pName,
        ctvUid: created.ctvUid || '',
        phone: created.phone || pPhone
      });
      ctx.onToast?.(`Đã tạo mới ${formatQuickCustomerTypeLabel(state.customerType)} và gắn ngay vào đơn.`, 'success');
    } catch (err) {
      if (destroyed) return;
      const errCode = String(err?.code || err?.payload?.error || '');
      if (err?.status === 409 || errCode === 'DUPLICATE_PHONE_REVIEW') {
        const existingList = Array.isArray(err?.payload?.existingCustomers)
          ? err.payload.existingCustomers
          : (Array.isArray(err?.payload?.matches) ? err.payload.matches : []);
        cpDupSlot.hidden = false;
        const warn = doc.createElement('div');
        warn.className = 'ops-alert ops-alert-amber';
        warn.style.marginBottom = '0';
        const wTitle = doc.createElement('div');
        wTitle.style.fontWeight = '700';
        wTitle.textContent = err?.message || 'Số điện thoại này đã tồn tại trên hồ sơ khác — hệ thống KHÔNG tự gộp. Vui lòng kiểm tra và chọn dùng hồ sơ cũ:';
        warn.appendChild(wTitle);
        for (const ex of existingList) {
          const row = doc.createElement('div');
          row.style.display = 'flex';
          row.style.alignItems = 'center';
          row.style.justifyContent = 'space-between';
          row.style.gap = '8px';
          row.style.marginTop = '6px';
          const info = doc.createElement('span');
          info.style.fontSize = '12.5px';
          const exCode = ex.profileCode || ex.customerCode || ex.customerId || '';
          const exName = ex.ctvName || ex.defaultGuestRepName || ex.name || 'Hồ sơ cũ';
          info.textContent = `${exName} · ${formatQuickCustomerTypeLabel(ex.customerType)}${exCode ? ` · ${exCode}` : ''} · ${ex.phone || pPhone}`;
          const useBtn = doc.createElement('button');
          useBtn.type = 'button';
          useBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
          useBtn.setAttribute('data-action', 'use-existing-partner');
          useBtn.textContent = 'Dùng hồ sơ này';
          useBtn.addEventListener('click', () => applySelectedPartner(ex));
          row.append(info, useBtn);
          warn.appendChild(row);
        }
        cpDupSlot.appendChild(warn);
      } else {
        ctx.onToast?.(err?.message || 'Không thể tạo hồ sơ CTV / Đại lý.', 'error');
      }
    } finally {
      if (!destroyed) cpSaveBtn.disabled = false;
    }
  });

  ctvField.append(ctvLabel, ctvInput, partnerDropdown, partnerMetaLine);
  phonePartnerRow.append(phoneField, ctvField);

  custTypeSelect.addEventListener('change', () => {
    state.customerType = normalizeQuickCustomerType(custTypeSelect.value);
    if (state.customerType === 'RETAIL') {
      state.ctvName = '';
      state.ctvUid = '';
      state.ctvProfileCode = '';
      state.partnerCustomerId = '';
      state.ctvUnidentified = false;
      ctvInput.value = '';
    }
    syncPartnerFieldUi();
    resetSubmissionKey();
  });
  syncPartnerFieldUi();

  // Retail service type selector (only shown for RETAIL_SERVICE tab)
  const retailTypeField = doc.createElement('div');
  retailTypeField.className = 'ops-field';
  retailTypeField.hidden = state.orderType !== 'RETAIL_SERVICE';
  const retailTypeLabel = doc.createElement('label');
  retailTypeLabel.className = 'ops-label';
  retailTypeLabel.textContent = 'Loại dịch vụ lẻ';
  const retailTypeSelect = doc.createElement('select');
  retailTypeSelect.className = 'ops-select';
  retailTypeSelect.setAttribute('data-field', 'retailServiceType');
  for (const st of RETAIL_SERVICE_TYPES) {
    const opt = doc.createElement('option');
    opt.value = st.value;
    opt.textContent = st.label;
    retailTypeSelect.appendChild(opt);
  }
  retailTypeSelect.value = state.serviceType === 'hotel' ? 'flight' : state.serviceType;
  retailTypeSelect.addEventListener('change', () => {
    state.serviceType = retailTypeSelect.value;
    resetSubmissionKey();
    syncTabUi();
    mountPicker();
  });
  retailTypeField.append(retailTypeLabel, retailTypeSelect);

  // Tour group fields (only shown for TOUR_GROUP tab)
  const tourGroupRow = doc.createElement('div');
  tourGroupRow.className = 'ops-grid-2';
  tourGroupRow.hidden = state.orderType !== 'TOUR_GROUP';

  const tourNameField = doc.createElement('div');
  tourNameField.className = 'ops-field';
  const tourNameLabel = doc.createElement('label');
  tourNameLabel.className = 'ops-label';
  tourNameLabel.textContent = 'Tên đoàn / Chương trình tour';
  const tourNameInput = doc.createElement('input');
  tourNameInput.type = 'text';
  tourNameInput.className = 'ops-input';
  tourNameInput.placeholder = 'VD: Đoàn Công ty ABC';
  tourNameInput.value = state.tourGroupName;
  tourNameInput.addEventListener('input', () => {
    state.tourGroupName = tourNameInput.value;
    resetSubmissionKey();
  });
  tourNameField.append(tourNameLabel, tourNameInput);

  const tourRouteField = doc.createElement('div');
  tourRouteField.className = 'ops-field';
  const tourRouteLabel = doc.createElement('label');
  tourRouteLabel.className = 'ops-label';
  tourRouteLabel.textContent = 'Tuyến tour';
  const tourRouteInput = doc.createElement('input');
  tourRouteInput.type = 'text';
  tourRouteInput.className = 'ops-input';
  tourRouteInput.placeholder = 'VD: Đà Nẵng – Hội An';
  tourRouteInput.value = state.routeLabel;
  tourRouteInput.addEventListener('input', () => {
    state.routeLabel = tourRouteInput.value;
    resetSubmissionKey();
  });
  tourRouteField.append(tourRouteLabel, tourRouteInput);
  tourGroupRow.append(tourNameField, tourRouteField);

  // 3. Khach san / nha cung cap (mountOpsSupplierPicker — #26) + Nhan phong - Tra phong
  const supDateRow = doc.createElement('div');
  supDateRow.className = 'ops-grid-2';

  const supField = doc.createElement('div');
  supField.className = 'ops-field ops-combo-wrap';
  const supLabel = doc.createElement('label');
  supLabel.className = 'ops-label';
  supLabel.textContent = 'Khách sạn / nhà cung cấp';
  const supPickerHost = doc.createElement('div');
  supField.append(supLabel, supPickerHost);

  const dateField = doc.createElement('div');
  dateField.className = 'ops-field';
  const dateLabel = doc.createElement('label');
  dateLabel.className = 'ops-label';
  dateLabel.textContent = 'Nhận phòng – Trả phòng';
  const dateHost = doc.createElement('div');
  dateField.append(dateLabel, dateHost);

  supDateRow.append(supField, dateField);

  // 4. Hang phong (Multi-line Catalog picker + Twin/Double + Extra Bed — #1) + So luong + 1 o Tuoi be (#2)
  const roomQtyRow = doc.createElement('div');
  roomQtyRow.className = 'ops-grid-2';

  // Non-hotel description field (shown on RETAIL_SERVICE / TOUR_GROUP)
  const nonHotelDescField = doc.createElement('div');
  nonHotelDescField.className = 'ops-field';
  const nonHotelDescLabel = doc.createElement('label');
  nonHotelDescLabel.className = 'ops-label';
  nonHotelDescLabel.textContent = 'Chi tiết dịch vụ / chặng';
  const nonHotelDescInput = doc.createElement('input');
  nonHotelDescInput.type = 'text';
  nonHotelDescInput.className = 'ops-input';
  nonHotelDescInput.setAttribute('data-field', 'serviceDescription');
  nonHotelDescInput.placeholder = 'VD: HAN – DAD · Khứ hồi';
  nonHotelDescInput.value = state.roomName;
  nonHotelDescInput.addEventListener('input', () => {
    state.roomName = nonHotelDescInput.value;
    resetSubmissionKey();
  });
  nonHotelDescField.append(nonHotelDescLabel, nonHotelDescInput);

  // Non-hotel unit count field (shown ONLY on RETAIL_SERVICE / TOUR_GROUP; duplicate room+guest trigger removed per T23-M07)
  const nonHotelQtyField = doc.createElement('div');
  nonHotelQtyField.className = 'ops-field';
  nonHotelQtyField.setAttribute('data-non-hotel-qty-box', 'true');
  const nonHotelQtyLabel = doc.createElement('label');
  nonHotelQtyLabel.className = 'ops-label';
  nonHotelQtyLabel.textContent = 'Số lượng / đơn vị';
  const roomsCountInputRef = doc.createElement('input');
  roomsCountInputRef.type = 'number';
  roomsCountInputRef.min = '1';
  roomsCountInputRef.max = '999';
  roomsCountInputRef.step = '1';
  roomsCountInputRef.className = 'ops-input';
  roomsCountInputRef.setAttribute('data-qty-field', 'roomsCount');
  roomsCountInputRef.value = String(state.roomsCount);
  const roomsCountErr = doc.createElement('p');
  roomsCountErr.className = 'ops-help';
  roomsCountErr.style.color = '#DC2626';
  roomsCountErr.style.fontWeight = '600';
  roomsCountErr.setAttribute('role', 'alert');
  roomsCountErr.setAttribute('data-qty-error', 'roomsCount');
  roomsCountErr.hidden = true;
  const handleNonHotelQtyChange = () => {
    const rawStr = String(roomsCountInputRef.value ?? '').trim();
    const parsed = parseStrictRoomQty(rawStr);
    state.roomsCount = parsed.value;
    state.roomsCountInvalid = !parsed.ok;
    state.roomsCountError = parsed.error;
    roomsCountErr.textContent = parsed.error;
    roomsCountErr.hidden = parsed.ok;
    if (!parsed.ok) {
      roomsCountInputRef.setAttribute('aria-invalid', 'true');
      roomsCountInputRef.style.borderColor = '#DC2626';
    } else {
      roomsCountInputRef.removeAttribute('aria-invalid');
      roomsCountInputRef.style.borderColor = '';
    }
    syncReceivableUi();
    syncActionUi();
    resetSubmissionKey();
  };
  roomsCountInputRef.addEventListener('input', handleNonHotelQtyChange);
  roomsCountInputRef.addEventListener('change', handleNonHotelQtyChange);
  roomsCountInputRef.addEventListener('keyup', handleNonHotelQtyChange);
  nonHotelQtyField.append(nonHotelQtyLabel, roomsCountInputRef, roomsCountErr);

  // v6.8.41 (T22-M04 v9-01..04): 3 inline pax fields on one row (Người lớn | Trẻ em | Em bé)
  const paxInlineRow = doc.createElement('div');
  paxInlineRow.className = 'ops-qv9-pax-row';
  paxInlineRow.setAttribute('data-pax-inline', 'true');
  const paxInlineInputs = {};
  for (const pDef of [
    { key: 'adults', label: 'Người lớn', min: 1 },
    { key: 'children', label: 'Trẻ em', min: 0 },
    { key: 'infants', label: 'Em bé', min: 0 }
  ]) {
    const f = doc.createElement('div');
    f.className = 'ops-qv9-field';
    const l = doc.createElement('label');
    l.className = 'ops-qv9-label';
    l.textContent = pDef.label;
    const inp = doc.createElement('input');
    inp.type = 'number';
    inp.min = String(pDef.min);
    inp.max = '99';
    inp.step = '1';
    inp.className = 'ops-input ops-qv9-input';
    inp.setAttribute('data-pax-field', pDef.key);
    inp.setAttribute('data-qty-field', pDef.key);
    inp.value = String(state[pDef.key]);
    const onPaxInput = () => {
      const raw = String(inp.value ?? '').trim();
      const parsedNum = raw === '' ? pDef.min : Number(raw);
      const n = Number.isFinite(parsedNum) ? Math.max(pDef.min, Math.floor(parsedNum)) : pDef.min;
      state[pDef.key] = n;
      if (pDef.key === 'children' || pDef.key === 'infants') {
        if (state.children <= 0 && state.infants <= 0) clearChildAgesIfZero(0, state);
        else if (pDef.key === 'children' && n <= 0) clearChildAgesIfZero(0, state);
        syncChildAgesVisibility();
      }
      resetSubmissionKey();
    };
    inp.addEventListener('input', onPaxInput);
    inp.addEventListener('change', onPaxInput);
    inp.addEventListener('keyup', onPaxInput);
    paxInlineInputs[pDef.key] = inp;
    f.append(l, inp);
    paxInlineRow.appendChild(f);
  }

  // v6.8.20 (#4) & v6.8.41 (T22-M04): ONE shared "Tuổi bé / Ngày sinh" input — visible ONLY when children > 0 or infants > 0.
  const childAgesField = doc.createElement('div');
  childAgesField.className = 'ops-field';
  childAgesField.setAttribute('data-child-ages-box', 'true');
  childAgesField.hidden = !(state.children > 0 || state.infants > 0);
  const childAgesLabel = doc.createElement('label');
  childAgesLabel.className = 'ops-label';
  childAgesLabel.textContent = 'Tuổi bé / Ngày sinh';
  const childAgesInput = doc.createElement('input');
  childAgesInput.type = 'text';
  childAgesInput.className = 'ops-input';
  childAgesInput.setAttribute('data-field', 'childAgesRaw');
  childAgesInput.placeholder = CHILD_AGE_INPUT_PLACEHOLDER;
  childAgesInput.autocomplete = 'off';
  childAgesInput.value = state.children > 0 ? state.childAgesRaw : '';
  if (state.children <= 0) state.childAgesRaw = '';
  const childAgesHint = doc.createElement('p');
  childAgesHint.className = 'ops-help';
  childAgesHint.setAttribute('data-child-ages-hint', 'true');
  const childAgesError = doc.createElement('p');
  childAgesError.className = 'ops-help';
  childAgesError.setAttribute('data-child-ages-error', 'true');
  childAgesError.setAttribute('role', 'alert');
  childAgesError.style.color = '#DC2626';
  childAgesError.style.fontWeight = '600';
  childAgesError.hidden = true;

  function evaluateChildAges() {
    return parseChildAgesAndBirthdates(state.children > 0 ? state.childAgesRaw : '', {
      expectedCount: state.children > 0 ? state.children : 0,
      checkInDate: state.checkIn,
      todayIso: getVnTodayIso()
    });
  }

  function renderChildAgesFeedback() {
    const res = evaluateChildAges();
    if (state.children <= 0) {
      childAgesError.hidden = true;
      childAgesError.textContent = '';
      childAgesInput.removeAttribute('aria-invalid');
      childAgesInput.style.borderColor = '';
      return res;
    }
    if (!res.ok) {
      childAgesError.hidden = false;
      childAgesError.textContent = res.errors.join(' ');
      childAgesInput.setAttribute('aria-invalid', 'true');
      childAgesInput.style.borderColor = '#DC2626';
      childAgesHint.textContent = CHILD_AGE_INPUT_HINT;
      return res;
    }
    childAgesError.hidden = true;
    childAgesError.textContent = '';
    childAgesInput.removeAttribute('aria-invalid');
    childAgesInput.style.borderColor = '';
    if (res.empty) {
      childAgesHint.textContent = CHILD_AGE_INPUT_HINT;
    } else {
      const emailLine = formatChildrenEmailLine({
        childrenCount: state.children,
        childAgesRaw: res.childAgesRaw,
        childAgesEntries: res.childAgesEntries,
        checkInDate: state.checkIn
      });
      childAgesHint.textContent = emailLine ? `Hiển thị trên email: ${emailLine}` : CHILD_AGE_INPUT_HINT;
    }
    return res;
  }

  function syncChildAgesVisibility() {
    const kidsCount = Math.max(0, Math.floor(Number(state.children) || 0));
    const infCount = Math.max(0, Math.floor(Number(state.infants) || 0));
    const hasKidsOrInfants = kidsCount > 0 || infCount > 0;
    childAgesField.hidden = !hasKidsOrInfants;
    if (paxInlineInputs.adults) paxInlineInputs.adults.value = String(state.adults);
    if (paxInlineInputs.children) paxInlineInputs.children.value = String(state.children);
    if (paxInlineInputs.infants) paxInlineInputs.infants.value = String(state.infants);
    if (!hasKidsOrInfants) {
      clearChildAgesIfZero(0, state);
      state.childAgesRaw = '';
      childAgesInput.value = '';
    }
    renderChildAgesFeedback();
  }

  const handleChildAgesInput = () => {
    state.childAgesRaw = childAgesInput.value;
    renderChildAgesFeedback();
    resetSubmissionKey();
  };
  childAgesInput.addEventListener('input', handleChildAgesInput);
  childAgesInput.addEventListener('change', handleChildAgesInput);
  childAgesField.append(childAgesLabel, childAgesInput, childAgesHint, childAgesError);
  syncChildAgesVisibility();

  // Hotel Multi-Room-Line Section (#1)
  const hotelRoomsSection = doc.createElement('div');
  hotelRoomsSection.className = 'ops-field';
  hotelRoomsSection.setAttribute('data-quick-room-lines', 'true');

  const hotelRoomsHead = doc.createElement('div');
  hotelRoomsHead.className = 'ops-room-label-row';
  const hotelRoomsLabelWrap = doc.createElement('div');
  hotelRoomsLabelWrap.style.display = 'inline-flex';
  hotelRoomsLabelWrap.style.alignItems = 'center';
  hotelRoomsLabelWrap.style.gap = '8px';
  const hotelRoomsLabel = doc.createElement('label');
  hotelRoomsLabel.className = 'ops-label';
  hotelRoomsLabel.textContent = 'Hạng phòng (Tên chương trình)';
  const hotelRoomsStatus = doc.createElement('span');
  hotelRoomsStatus.className = 'ops-help';
  hotelRoomsStatus.style.fontWeight = '600';
  hotelRoomsLabelWrap.append(hotelRoomsLabel, hotelRoomsStatus);

  const hotelRoomsSummaryEl = doc.createElement('div');
  hotelRoomsSummaryEl.className = 'ops-qv9-room-summary';
  hotelRoomsSummaryEl.setAttribute('data-room-bed-summary', 'true');

  function syncHotelRoomsBedSummary() {
    const totalR = sumHotelRooms(state.roomLines);
    const totalEb = sumHotelExtraBeds(state.roomLines);
    const parts = [`${totalR} phòng`];
    if (totalEb > 0) parts.push(`${totalEb} giường phụ`);
    hotelRoomsSummaryEl.textContent = parts.join(' \u00b7 ');
  }

  const addRoomLineBtn = doc.createElement('button');
  addRoomLineBtn.type = 'button';
  addRoomLineBtn.className = 'ops-room-mode-btn';
  addRoomLineBtn.setAttribute('data-quick-action', 'add-room-line');
  addRoomLineBtn.textContent = '+ Thêm hạng phòng';
  addRoomLineBtn.addEventListener('click', () => {
    const defaultManual = state.roomOptions.length === 0 && Boolean(state.supplierCode || state.supplierName.trim());
    const newIdx = state.roomLines.length;
    state.roomLines.push(makeRoomLine({ isManualRoom: defaultManual, nights: currentStayNights() }));
    state.roomsCount = sumHotelRooms(state.roomLines);
    if (roomsCountInputRef) roomsCountInputRef.value = String(state.roomsCount);
    renderHotelRoomLines({ scrollToIndex: newIdx });
    resetSubmissionKey();
  });

  // v6.9.3 (T23-M07): Only 1 "+ Thêm hạng phòng" button positioned at the END of hotelRoomsSection (after last room block, right before Email NCC)
  hotelRoomsHead.append(hotelRoomsLabelWrap);

  const hotelRoomsList = doc.createElement('div');
  hotelRoomsList.style.display = 'flex';
  hotelRoomsList.style.flexDirection = 'column';
  hotelRoomsList.style.gap = '10px';

  const bedSplitNoticeEl = doc.createElement('div');
  bedSplitNoticeEl.className = 'ops-help';
  bedSplitNoticeEl.setAttribute('data-bed-split-notice', 'true');
  bedSplitNoticeEl.setAttribute('role', 'status');
  bedSplitNoticeEl.style.color = '#0F766E';
  bedSplitNoticeEl.style.fontWeight = '600';
  bedSplitNoticeEl.hidden = true;

  const hotelRoomsFooter = doc.createElement('div');
  hotelRoomsFooter.setAttribute('data-quick-room-footer', 'true');
  hotelRoomsFooter.style.display = 'flex';
  hotelRoomsFooter.style.alignItems = 'center';
  hotelRoomsFooter.style.justifyContent = 'space-between';
  hotelRoomsFooter.style.flexWrap = 'wrap';
  hotelRoomsFooter.style.gap = '8px';
  hotelRoomsFooter.style.marginTop = '6px';
  hotelRoomsSummaryEl.style.marginTop = '0';
  hotelRoomsFooter.append(addRoomLineBtn, hotelRoomsSummaryEl);

  hotelRoomsSection.append(hotelRoomsHead, hotelRoomsList, bedSplitNoticeEl, hotelRoomsFooter);

  function renderHotelRoomLines({ scrollToIndex = -1 } = {}) {
    hotelRoomsList.innerHTML = '';
    if (state.orderType !== 'BOOKING') {
      hotelRoomsSection.hidden = true;
      return;
    }
    hotelRoomsSection.hidden = false;

    const options = Array.isArray(state.roomOptions) ? state.roomOptions : [];
    const hasHotelInput = Boolean(state.supplierCode || state.supplierName.trim());
    if (!hasHotelInput) {
      hotelRoomsStatus.textContent = '';
    } else if (state.roomOptionsLoading) {
      hotelRoomsStatus.textContent = 'Đang tải danh mục hạng phòng...';
      hotelRoomsStatus.style.color = '#6B7280';
    } else if (state.roomOptionsError && options.length === 0) {
      hotelRoomsStatus.textContent = 'Chưa tải được hạng phòng';
      hotelRoomsStatus.style.color = '#B91C1C';
    } else if (options.length > 0) {
      hotelRoomsStatus.textContent = `${options.length} hạng phòng từ bảng giá`;
      hotelRoomsStatus.style.color = '#047857';
    } else {
      hotelRoomsStatus.textContent = '';
    }
    bedSplitNoticeEl.textContent = state.bedSplitNotice || '';
    bedSplitNoticeEl.hidden = !state.bedSplitNotice;

    if (!state.roomLines.length) {
      state.roomLines.push(makeRoomLine({}));
    }

    state.roomLines.forEach((line, idx) => {
      syncQuickLineBedFields(line);

      const box = doc.createElement('div');
      box.className = 'ops-inline-panel';
      box.setAttribute('data-quick-room-line', String(idx));
      box.style.padding = '10px 12px';
      box.style.gap = '8px';

      // Header: Hạng phòng #N (left) + Tổng phòng [ N ] (right)
      const topRow = doc.createElement('div');
      topRow.style.display = 'flex';
      topRow.style.alignItems = 'center';
      topRow.style.justifyContent = 'space-between';
      topRow.style.gap = '8px';
      topRow.style.flexWrap = 'wrap';

      const leftMeta = doc.createElement('div');
      leftMeta.style.display = 'inline-flex';
      leftMeta.style.alignItems = 'center';
      leftMeta.style.gap = '6px';

      const lineTitle = doc.createElement('span');
      lineTitle.style.fontSize = '13px';
      lineTitle.style.fontWeight = '700';
      lineTitle.style.color = '#1F2937';
      lineTitle.textContent = `Hạng phòng #${idx + 1}`;
      leftMeta.appendChild(lineTitle);

      const isManualState = hasHotelInput && !state.roomOptionsLoading && !state.roomOptionsError && (line.isManualRoom || options.length === 0);
      if (isManualState) {
        const manualBadge = doc.createElement('span');
        manualBadge.className = 'ops-manual-badge';
        manualBadge.setAttribute('data-manual-room-badge', 'true');
        manualBadge.textContent = 'Nhập tay';
        leftMeta.appendChild(manualBadge);
      }

      if (options.length > 0 && line.isManualRoom) {
        const backCatalogBtn = doc.createElement('button');
        backCatalogBtn.type = 'button';
        backCatalogBtn.className = 'ops-room-mode-btn';
        backCatalogBtn.textContent = 'Chọn theo KS';
        backCatalogBtn.addEventListener('click', () => {
          line.isManualRoom = false;
          const curFold = line.roomName.trim().toLowerCase();
          if (!options.some((o) => o.trim().toLowerCase() === curFold)) {
            line.roomName = '';
          }
          state.roomName = state.roomLines[0]?.roomName || '';
          schedulePriceLookup();
          renderHotelRoomLines();
          resetSubmissionKey();
        });
        leftMeta.appendChild(backCatalogBtn);
      }

      const rightTotalWrap = doc.createElement('div');
      rightTotalWrap.style.display = 'inline-flex';
      rightTotalWrap.style.alignItems = 'center';
      rightTotalWrap.style.gap = '6px';

      const qtyColLbl = doc.createElement('label');
      qtyColLbl.className = 'ops-label';
      qtyColLbl.style.margin = '0';
      qtyColLbl.style.fontSize = '12px';
      qtyColLbl.textContent = 'Tổng phòng';

      const qtyColInp = doc.createElement('input');
      qtyColInp.type = 'number';
      qtyColInp.min = '1';
      qtyColInp.max = '99';
      qtyColInp.step = '1';
      qtyColInp.className = 'ops-input';
      qtyColInp.setAttribute('data-field', 'roomQty');
      qtyColInp.setAttribute('aria-label', 'Tổng phòng');
      qtyColInp.style.width = '68px';
      qtyColInp.style.textAlign = 'center';
      qtyColInp.style.padding = '5px 8px';
      qtyColInp.value = line.qtyRaw !== undefined ? String(line.qtyRaw) : String(line.qty);

      rightTotalWrap.append(qtyColLbl, qtyColInp);
      topRow.append(leftMeta, rightTotalWrap);
      box.appendChild(topRow);

      const qtyColErr = doc.createElement('p');
      qtyColErr.className = 'ops-help';
      qtyColErr.setAttribute('data-room-qty-error', 'true');
      qtyColErr.setAttribute('role', 'alert');
      qtyColErr.style.color = '#DC2626';
      qtyColErr.style.fontWeight = '600';
      qtyColErr.style.margin = '0';
      qtyColErr.hidden = !line.qtyInvalid;
      qtyColErr.textContent = line.qtyInvalid ? (line.qtyError || 'Số phòng phải lớn hơn 0.') : '';
      if (line.qtyInvalid) {
        qtyColInp.setAttribute('aria-invalid', 'true');
        qtyColInp.style.borderColor = '#DC2626';
      }
      box.appendChild(qtyColErr);

      // 4 distinct room-type states (#12): (a) no_hotel, (b) loading, (c) error + Retry, (d) catalog filterable OR clean manual
      if (!hasHotelInput) {
        const noHotelBox = doc.createElement('div');
        noHotelBox.className = 'ops-help';
        noHotelBox.setAttribute('data-room-picker-state', 'no_hotel');
        noHotelBox.textContent = 'Chọn khách sạn trước';
        box.appendChild(noHotelBox);
      } else if (state.roomOptionsLoading) {
        const ldBox = doc.createElement('div');
        ldBox.className = 'ops-help';
        ldBox.setAttribute('data-room-picker-state', 'loading');
        ldBox.textContent = 'Đang tải danh mục hạng phòng...';
        box.appendChild(ldBox);
      } else if (state.roomOptionsError && options.length === 0) {
        const errBox = doc.createElement('div');
        errBox.setAttribute('data-room-picker-state', 'error');
        errBox.style.display = 'flex';
        errBox.style.alignItems = 'center';
        errBox.style.gap = '8px';
        errBox.style.flexWrap = 'wrap';
        const errTxt = doc.createElement('span');
        errTxt.className = 'ops-help';
        errTxt.style.color = '#B91C1C';
        errTxt.textContent = 'Chưa tải được hạng phòng';
        const retryBtn = doc.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'ops-room-mode-btn';
        retryBtn.setAttribute('data-action', 'retry-room-types');
        retryBtn.textContent = 'Thử lại';
        retryBtn.addEventListener('click', () => {
          loadHotelRoomTypes(state.selectedSupplier, { clearStale: false, forceRefresh: true });
        });
        errBox.append(errTxt, retryBtn);
        box.appendChild(errBox);
      } else if (options.length > 0 && !line.isManualRoom) {
        const comboWrap = doc.createElement('div');
        comboWrap.className = 'ops-combo-wrap';
        comboWrap.setAttribute('data-room-picker-state', 'catalog');
        const roomSearchInp = doc.createElement('input');
        roomSearchInp.type = 'text';
        roomSearchInp.className = 'ops-input';
        roomSearchInp.setAttribute('data-field', 'roomTypeSelect');
        roomSearchInp.setAttribute('aria-label', 'Chọn hoặc lọc hạng phòng của khách sạn');
        roomSearchInp.autocomplete = 'off';
        roomSearchInp.placeholder = 'Chọn hạng phòng / chương trình';
        roomSearchInp.value = line.roomName;

        const roomDd = doc.createElement('div');
        roomDd.className = 'ops-combo-dropdown';
        roomDd.hidden = true;

        const drawRoomDd = (qStr) => {
          roomDd.innerHTML = '';
          const qF = foldQuickVi(qStr);
          const matched = qF ? options.filter((o) => foldQuickVi(o).includes(qF)) : options;
          for (const optName of matched.slice(0, 40)) {
            const b = doc.createElement('button');
            b.type = 'button';
            b.className = 'ops-combo-item';
            b.textContent = optName;
            b.addEventListener('mousedown', (ev) => {
              ev.preventDefault();
              line.isManualRoom = false;
              line.roomName = optName;
              state.roomName = state.roomLines[0]?.roomName || '';
              roomSearchInp.value = optName;
              roomDd.hidden = true;
              resetSubmissionKey();
              schedulePriceLookup();
            });
            roomDd.appendChild(b);
          }
          const manOptBtn = doc.createElement('button');
          manOptBtn.type = 'button';
          manOptBtn.className = 'ops-combo-create-btn';
          manOptBtn.textContent = 'Nhập tay hạng phòng khác';
          manOptBtn.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
            line.isManualRoom = true;
            roomDd.hidden = true;
            renderHotelRoomLines();
            resetSubmissionKey();
          });
          roomDd.appendChild(manOptBtn);
          roomDd.hidden = false;
        };

        roomSearchInp.addEventListener('focus', () => drawRoomDd(''));
        roomSearchInp.addEventListener('click', () => drawRoomDd(''));
        roomSearchInp.addEventListener('input', () => {
          line.roomName = roomSearchInp.value;
          state.roomName = state.roomLines[0]?.roomName || '';
          drawRoomDd(roomSearchInp.value);
          resetSubmissionKey();
          schedulePriceLookup();
        });
        roomSearchInp.addEventListener('blur', () => setTimeout(() => { roomDd.hidden = true; }, 140));
        comboWrap.append(roomSearchInp, roomDd);
        box.appendChild(comboWrap);
      } else {
        const roomInput = doc.createElement('input');
        roomInput.type = 'text';
        roomInput.className = 'ops-input';
        roomInput.setAttribute('data-field', 'roomName');
        roomInput.setAttribute('data-room-picker-state', 'manual');
        roomInput.placeholder = 'VD: Deluxe Ocean View';
        roomInput.value = line.roomName;
        roomInput.addEventListener('input', () => {
          line.roomName = roomInput.value;
          state.roomName = state.roomLines[0]?.roomName || '';
          resetSubmissionKey();
          schedulePriceLookup();
        });
        box.appendChild(roomInput);
      }

      // v6.10.6 (T25-M03 [3.1 A]): Nested compact 3-col bedConfigs sub-table inside the SINGLE category block
      // Columns: Số phòng | Loại giường (Double/Twin) | Giường phụ (Không/Có) | × (delete sub-row when >= 2 rows)
      const bedTableWrap = doc.createElement('div');
      bedTableWrap.setAttribute('data-bed-config-table', 'true');
      bedTableWrap.style.display = 'flex';
      bedTableWrap.style.flexDirection = 'column';
      bedTableWrap.style.gap = '6px';

      const bedHeadRow = doc.createElement('div');
      bedHeadRow.style.display = 'grid';
      bedHeadRow.style.gridTemplateColumns = 'minmax(56px, 0.72fr) minmax(0, 1.15fr) minmax(0, 1fr) 26px';
      bedHeadRow.style.gap = '6px';
      bedHeadRow.style.alignItems = 'center';
      for (const hTxt of ['Số phòng', 'Loại giường', 'Giường phụ', '']) {
        const hSpan = doc.createElement('span');
        hSpan.className = 'ops-label';
        hSpan.style.margin = '0';
        hSpan.style.fontSize = '11.5px';
        hSpan.textContent = hTxt;
        bedHeadRow.appendChild(hSpan);
      }

      const bedRowsHost = doc.createElement('div');
      bedRowsHost.style.display = 'flex';
      bedRowsHost.style.flexDirection = 'column';
      bedRowsHost.style.gap = '6px';

      const bedConfigsErrEl = doc.createElement('p');
      bedConfigsErrEl.className = 'ops-help';
      bedConfigsErrEl.setAttribute('data-bed-configs-error', 'true');
      bedConfigsErrEl.setAttribute('role', 'alert');
      bedConfigsErrEl.style.color = '#DC2626';
      bedConfigsErrEl.style.fontWeight = '600';
      bedConfigsErrEl.style.margin = '0';
      bedConfigsErrEl.hidden = true;

      const addBedRowBtn = doc.createElement('button');
      addBedRowBtn.type = 'button';
      addBedRowBtn.className = 'ops-qv9-link-btn';
      addBedRowBtn.setAttribute('data-quick-action', 'add-bed-row');
      addBedRowBtn.style.alignSelf = 'flex-start';
      addBedRowBtn.textContent = '+ Thêm loại giường';

      const syncBedConfigsFeedback = () => {
        if (line.qtyInvalid === true) {
          bedConfigsErrEl.hidden = true;
          bedConfigsErrEl.textContent = '';
          addBedRowBtn.hidden = true;
          addBedRowBtn.disabled = true;
          addBedRowBtn.setAttribute('aria-disabled', 'true');
          return;
        }
        const sumCheck = validateBedConfigsSum(line);
        bedConfigsErrEl.hidden = sumCheck.ok;
        bedConfigsErrEl.textContent = sumCheck.ok ? '' : sumCheck.error;
        const canSplit = sumCheck.ok && canAddBedConfigRow(line);
        addBedRowBtn.hidden = !canSplit;
        addBedRowBtn.disabled = !canSplit;
        addBedRowBtn.setAttribute('aria-disabled', canSplit ? 'false' : 'true');
      };

      const renderBedConfigRows = () => {
        bedRowsHost.innerHTML = '';
        syncQuickLineBedFields(line);
        const configs = line.bedConfigs;
        const showRemoveBtn = configs.length > 1;
        configs.forEach((cfg, cIdx) => {
          const rEl = doc.createElement('div');
          rEl.setAttribute('data-bed-config-row', String(cIdx));
          rEl.style.display = 'grid';
          rEl.style.gridTemplateColumns = 'minmax(56px, 0.72fr) minmax(0, 1.15fr) minmax(0, 1fr) 26px';
          rEl.style.gap = '6px';
          rEl.style.alignItems = 'center';

          const subQtyInp = doc.createElement('input');
          subQtyInp.type = 'number';
          subQtyInp.min = '1';
          subQtyInp.max = '99';
          subQtyInp.step = '1';
          subQtyInp.className = 'ops-input';
          subQtyInp.setAttribute('data-bed-field', 'qty');
          subQtyInp.setAttribute('aria-label', `Số phòng dòng giường ${cIdx + 1}`);
          subQtyInp.style.padding = '6px 8px';
          subQtyInp.value = cfg.qtyRaw !== undefined ? String(cfg.qtyRaw) : String(cfg.qty);
          const onSubQtyChange = () => {
            cfg.qtyRaw = subQtyInp.value;
            const parsedSub = parseStrictRoomQty(subQtyInp.value);
            cfg.qty = parsedSub.ok ? parsedSub.value : 0;
            syncQuickLineBedFields(line);
            syncBedConfigsFeedback();
            syncHotelRoomsBedSummary();
            resetSubmissionKey();
            syncActionUi();
          };
          subQtyInp.addEventListener('input', onSubQtyChange);
          subQtyInp.addEventListener('change', onSubQtyChange);

          const subBedSel = doc.createElement('select');
          subBedSel.className = 'ops-select';
          subBedSel.setAttribute('data-bed-field', 'bedType');
          subBedSel.setAttribute('data-field', 'bedType');
          subBedSel.setAttribute('aria-label', `Loại giường dòng ${cIdx + 1}`);
          for (const optDef of BED_TYPE_OPTIONS) {
            const o = doc.createElement('option');
            o.value = optDef.value;
            o.textContent = optDef.label;
            subBedSel.appendChild(o);
          }
          subBedSel.value = normalizeQuickBedType(cfg.bedType);
          subBedSel.addEventListener('change', () => {
            cfg.bedType = normalizeQuickBedType(subBedSel.value);
            syncQuickLineBedFields(line);
            resetSubmissionKey();
          });

          const subEbSel = doc.createElement('select');
          subEbSel.className = 'ops-select';
          subEbSel.setAttribute('data-bed-field', 'extraBed');
          subEbSel.setAttribute('data-field', 'hasExtraBed');
          subEbSel.setAttribute('aria-label', `Giường phụ dòng ${cIdx + 1}`);
          subEbSel.innerHTML = '<option value="no">Không</option><option value="yes">Có</option>';
          subEbSel.value = cfg.extraBed ? 'yes' : 'no';
          subEbSel.addEventListener('change', () => {
            cfg.extraBed = subEbSel.value === 'yes';
            syncQuickLineBedFields(line);
            syncHotelRoomsBedSummary();
            resetSubmissionKey();
          });

          const rmSubBtn = doc.createElement('button');
          rmSubBtn.type = 'button';
          rmSubBtn.className = 'ops-back-link';
          rmSubBtn.setAttribute('data-bed-action', 'remove-bed-config');
          rmSubBtn.setAttribute('aria-label', `Xóa dòng loại giường ${cIdx + 1}`);
          rmSubBtn.style.color = '#B91C1C';
          rmSubBtn.style.fontSize = '16px';
          rmSubBtn.style.fontWeight = '700';
          rmSubBtn.style.padding = '0';
          rmSubBtn.style.minWidth = '24px';
          rmSubBtn.style.textAlign = 'center';
          rmSubBtn.textContent = '\u00d7';
          rmSubBtn.hidden = !showRemoveBtn;
          rmSubBtn.addEventListener('click', () => {
            const nextLine = removeBedConfigRowFromLine(line, cIdx);
            line.bedConfigs = nextLine.bedConfigs.map((c) => ({ ...c, qtyRaw: String(c.qty) }));
            syncQuickLineBedFields(line);
            state.bedSplitNotice = '';
            bedSplitNoticeEl.textContent = '';
            bedSplitNoticeEl.hidden = true;
            renderBedConfigRows();
            syncHotelRoomsBedSummary();
            resetSubmissionKey();
            syncActionUi();
          });

          rEl.append(subQtyInp, subBedSel, subEbSel, rmSubBtn);
          bedRowsHost.appendChild(rEl);
        });
        syncBedConfigsFeedback();
      };

      addBedRowBtn.addEventListener('click', () => {
        if (line.qtyInvalid === true || !validateBedConfigsSum(line).ok || !canAddBedConfigRow(line)) return;
        const nextLine = addBedConfigRowToLine(line);
        if (!Array.isArray(nextLine.bedConfigs) || nextLine.bedConfigs.length <= line.bedConfigs.length) return;
        line.bedConfigs = nextLine.bedConfigs.map((c) => ({ ...c, qtyRaw: String(c.qty) }));
        syncQuickLineBedFields(line);
        state.bedSplitNotice = '';
        bedSplitNoticeEl.textContent = '';
        bedSplitNoticeEl.hidden = true;
        renderBedConfigRows();
        syncHotelRoomsBedSummary();
        resetSubmissionKey();
        syncActionUi();
      });

      const onRoomQtyInput = () => {
        const parsed = parseStrictRoomQty(qtyColInp.value);
        line.qtyRaw = qtyColInp.value;
        line.qty = parsed.value;
        line.qtyInvalid = !parsed.ok;
        line.qtyError = parsed.error;
        qtyColErr.hidden = parsed.ok;
        qtyColErr.textContent = parsed.error;
        if (!parsed.ok) {
          qtyColInp.setAttribute('aria-invalid', 'true');
          qtyColInp.style.borderColor = '#DC2626';
        } else {
          qtyColInp.removeAttribute('aria-invalid');
          qtyColInp.style.borderColor = '';
          const rec = reconcileBedConfigsToTotalRooms(line, parsed.value);
          line.bedConfigs = rec.line.bedConfigs.map((c) => ({ ...c, qtyRaw: String(c.qty) }));
          syncQuickLineBedFields(line);
          state.bedSplitNotice = rec.message || '';
          bedSplitNoticeEl.textContent = state.bedSplitNotice;
          bedSplitNoticeEl.hidden = !state.bedSplitNotice;
          if (rec.message) {
            ctx.onToast?.(rec.message, 'info');
          }
        }
        state.roomsCount = sumHotelRooms(state.roomLines);
        state.roomsCountInvalid = state.roomLines.some((ln) => ln.qtyInvalid || !Number.isSafeInteger(Number(ln.qty)) || Number(ln.qty) <= 0);
        if (roomsCountInputRef) roomsCountInputRef.value = String(state.roomsCount);
        renderBedConfigRows();
        syncHotelRoomsBedSummary();
        resetSubmissionKey();
        if (parsed.ok) {
          schedulePriceLookup();
        }
        refreshAllSellUi();
        syncActionUi();
      };
      qtyColInp.addEventListener('input', onRoomQtyInput);
      qtyColInp.addEventListener('change', onRoomQtyInput);

      renderBedConfigRows();
      bedTableWrap.append(bedHeadRow, bedRowsHost, bedConfigsErrEl, addBedRowBtn);
      box.appendChild(bedTableWrap);

      // 1 block "+ Thêm dịch vụ / phụ thu hạng này" per category
      const addSurchargeBtn = doc.createElement('button');
      addSurchargeBtn.type = 'button';
      addSurchargeBtn.className = 'ops-qv9-link-btn';
      addSurchargeBtn.setAttribute('data-quick-action', 'add-room-surcharge');
      addSurchargeBtn.style.alignSelf = 'flex-start';
      addSurchargeBtn.textContent = '+ Thêm dịch vụ / phụ thu hạng này';
      addSurchargeBtn.addEventListener('click', () => {
        if (!Array.isArray(line.surcharges)) line.surcharges = [];
        line.surcharges.push({ name: '', amount: null });
        renderHotelRoomLines();
        resetSubmissionKey();
      });
      box.appendChild(addSurchargeBtn);

      if (Array.isArray(line.surcharges) && line.surcharges.length > 0) {
        const surList = doc.createElement('div');
        surList.setAttribute('data-room-surcharges', String(idx));
        surList.style.display = 'flex';
        surList.style.flexDirection = 'column';
        surList.style.gap = '6px';
        line.surcharges.forEach((sur, sIdx) => {
          const sRow = doc.createElement('div');
          sRow.style.display = 'grid';
          sRow.style.gridTemplateColumns = 'minmax(0, 1.4fr) minmax(0, 1fr) auto';
          sRow.style.gap = '6px';
          const sName = doc.createElement('input');
          sName.type = 'text';
          sName.className = 'ops-input';
          sName.placeholder = 'Tên dịch vụ / phụ thu (VD: Ăn sáng TE)';
          sName.value = String(sur.name || '');
          sName.addEventListener('input', () => {
            sur.name = sName.value;
            resetSubmissionKey();
          });
          const sAmt = doc.createElement('input');
          sAmt.type = 'text';
          sAmt.inputMode = 'numeric';
          sAmt.className = 'ops-input';
          sAmt.placeholder = 'Số tiền (tùy chọn)';
          sAmt.value = sur.amount !== null && sur.amount !== undefined ? formatVndNumberDots(sur.amount) : '';
          sAmt.addEventListener('input', () => {
            const parsed = parseStrictVndInput(sAmt.value, { allowEmpty: true });
            sur.amount = parsed.ok ? parsed.value : null;
            resetSubmissionKey();
          });
          const sDel = doc.createElement('button');
          sDel.type = 'button';
          sDel.className = 'ops-back-link';
          sDel.style.color = '#B91C1C';
          sDel.textContent = 'Xóa';
          sDel.addEventListener('click', () => {
            line.surcharges.splice(sIdx, 1);
            renderHotelRoomLines();
            resetSubmissionKey();
          });
          sRow.append(sName, sAmt, sDel);
          surList.appendChild(sRow);
        });
        box.appendChild(surList);
      }

      // v6.8.20 (#2): pure CTV sell price per room line (auto by hotel + room class + each night) and an independent NET field
      const sellWrap = doc.createElement('div');
      sellWrap.setAttribute('data-quick-sell-block', String(idx));
      sellWrap.style.display = 'flex';
      sellWrap.style.flexDirection = 'column';
      sellWrap.style.gap = '6px';
      sellWrap.style.minWidth = '0';

      const priceGrid = doc.createElement('div');
      priceGrid.className = 'ops-grid-2';

      const sellCol = doc.createElement('div');
      sellCol.className = 'ops-field';
      const sellLbl = doc.createElement('label');
      sellLbl.className = 'ops-label';
      sellLbl.textContent = 'Giá bán CTV / đêm';
      const sellInput = doc.createElement('input');
      sellInput.type = 'text';
      sellInput.inputMode = 'numeric';
      sellInput.autocomplete = 'off';
      sellInput.className = 'ops-input';
      sellInput.setAttribute('data-field', 'unitSell');
      sellInput.value = !line.sellInvalid && line.unitSell ? formatVndNumberDots(line.unitSell) : '';
      sellCol.append(sellLbl, sellInput);

      const netCol = doc.createElement('div');
      netCol.className = 'ops-field';
      const netLbl = doc.createElement('label');
      netLbl.className = 'ops-label';
      netLbl.textContent = 'NET / đêm';
      const netInput = doc.createElement('input');
      netInput.type = 'text';
      netInput.inputMode = 'numeric';
      netInput.autocomplete = 'off';
      netInput.className = 'ops-input';
      netInput.setAttribute('data-field', 'unitNet');
      netInput.placeholder = 'Chờ NET';
      netInput.value = line.unitNet !== null && line.unitNet !== undefined ? formatVndNumberDots(line.unitNet) : '';
      netCol.append(netLbl, netInput);
      priceGrid.append(sellCol, netCol);

      const sellBadge = doc.createElement('span');
      sellBadge.className = 'ops-help';
      sellBadge.setAttribute('data-sell-badge', 'true');
      sellBadge.style.fontWeight = '600';
      sellBadge.style.color = '#047857';
      sellBadge.hidden = true;

      const sellError = doc.createElement('p');
      sellError.className = 'ops-help';
      sellError.setAttribute('data-sell-error', 'true');
      sellError.style.color = '#DC2626';
      sellError.hidden = true;

      const netError = doc.createElement('p');
      netError.className = 'ops-help';
      netError.setAttribute('data-net-error', 'true');
      netError.style.color = '#DC2626';
      netError.hidden = true;

      const sellBreakdown = doc.createElement('div');
      sellBreakdown.className = 'ops-help';
      sellBreakdown.setAttribute('data-sell-breakdown', 'true');
      sellBreakdown.style.display = 'flex';
      sellBreakdown.style.flexDirection = 'column';
      sellBreakdown.style.gap = '2px';
      sellBreakdown.style.overflowWrap = 'anywhere';

      const sellLineTotal = doc.createElement('div');
      sellLineTotal.setAttribute('data-sell-line-total', 'true');
      sellLineTotal.style.fontWeight = '700';
      sellLineTotal.style.fontSize = '13px';
      sellLineTotal.hidden = true;

      const sellStaleBox = doc.createElement('div');
      sellStaleBox.className = 'ops-alert ops-alert-amber';
      sellStaleBox.setAttribute('data-sell-stale', 'true');
      sellStaleBox.style.marginBottom = '0';
      sellStaleBox.hidden = true;

      const sellProgramSlot = doc.createElement('div');
      sellProgramSlot.setAttribute('data-ops-program-wrap', 'true');
      sellProgramSlot.style.display = 'flex';
      sellProgramSlot.style.flexWrap = 'wrap';
      sellProgramSlot.style.alignItems = 'center';
      sellProgramSlot.style.gap = '6px';
      sellProgramSlot.hidden = true;

      sellWrap.append(priceGrid, sellBadge, sellProgramSlot, sellError, netError, sellBreakdown, sellLineTotal, sellStaleBox);
      box.appendChild(sellWrap);

      lineSellUi.set(line, { sellInput, netInput, sellBadge, sellProgramSlot, sellError, netError, sellBreakdown, sellLineTotal, sellStaleBox });

      sellInput.addEventListener('input', () => {
        const parsed = parseStrictVndInput(sellInput.value, { allowEmpty: true });
        if (!parsed.ok || parsed.value === 0) {
          line.sellInvalid = true;
          line.unitSell = null;
          line.sellSource = 'manual';
          line.manualSellOverride = true;
          line.lockedKey = lineSellKey(line);
          line.sellStale = false;
          lineSellMeta.delete(line);
          sellError.textContent = parsed.ok ? 'Giá bán phải lớn hơn 0đ.' : (parsed.message || 'Giá bán không đúng định dạng số nguyên VND.');
          sellError.hidden = false;
        } else if (parsed.value === null) {
          line.sellInvalid = false;
          line.unitSell = null;
          line.sellSource = '';
          line.manualSellOverride = false;
          line.lockedKey = '';
          line.sellStale = false;
          lineSellMeta.delete(line);
          if (state.receivableLocked) state.receivableLocked = false;
          sellError.hidden = true;
          sellError.textContent = '';
          schedulePriceLookup({ immediate: true });
        } else {
          line.sellInvalid = false;
          line.unitSell = parsed.value;
          line.sellSource = 'manual';
          line.manualSellOverride = true;
          line.lockedKey = lineSellKey(line);
          line.sellStale = false;
          lineSellMeta.delete(line);
          sellError.hidden = true;
          sellError.textContent = '';
        }
        updateLineSellUi(line);
        syncReceivableUi();
        resetSubmissionKey();
      });
      sellInput.addEventListener('blur', () => {
        if (line.sellSource === 'manual' && !line.sellInvalid && line.unitSell) {
          sellInput.value = formatVndNumberDots(line.unitSell);
        }
      });

      netInput.addEventListener('input', () => {
        const parsed = parseStrictVndInput(netInput.value, { allowEmpty: true });
        if (parsed.ok) {
          line.unitNet = parsed.value;
          line.netInvalid = false;
          netError.hidden = true;
          netError.textContent = '';
        } else {
          line.unitNet = null;
          line.netInvalid = true;
          netError.textContent = parsed.message || 'NET không đúng định dạng số nguyên VND.';
          netError.hidden = false;
        }
        resetSubmissionKey();
      });
      netInput.addEventListener('blur', () => {
        if (!line.netInvalid && line.unitNet !== null && line.unitNet !== undefined) {
          netInput.value = formatVndNumberDots(line.unitNet);
        }
      });

      updateLineSellUi(line);

      if (state.roomLines.length > 1) {
        const blockFoot = doc.createElement('div');
        blockFoot.style.display = 'flex';
        blockFoot.style.justifyContent = 'flex-end';
        blockFoot.style.marginTop = '2px';
        const delBtn = doc.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'ops-back-link';
        delBtn.setAttribute('data-quick-action', 'remove-room-line');
        delBtn.style.color = '#B91C1C';
        delBtn.style.fontWeight = '600';
        delBtn.textContent = 'Xóa hạng';
        delBtn.addEventListener('click', () => {
          state.roomLines.splice(idx, 1);
          state.bedSplitNotice = '';
          state.roomName = state.roomLines[0]?.roomName || '';
          state.roomsCount = sumHotelRooms(state.roomLines);
          if (roomsCountInputRef) roomsCountInputRef.value = String(state.roomsCount);
          renderHotelRoomLines();
          resetSubmissionKey();
          schedulePriceLookup();
        });
        blockFoot.appendChild(delBtn);
        box.appendChild(blockFoot);
      }

      hotelRoomsList.appendChild(box);
    });
    syncHotelRoomsBedSummary();
    syncReceivableUi();
    if (Number.isInteger(scrollToIndex) && scrollToIndex >= 0) {
      const targetBox = hotelRoomsList.querySelector(`[data-quick-room-line="${scrollToIndex}"]`);
      if (targetBox && typeof targetBox.scrollIntoView === 'function') {
        try {
          targetBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } catch (_) { /* ignore happy-dom / unsupported scroll options */ }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // v6.8.20 (#2): pure CTV nightly sell price lookup (race-safe via createLookupSequencer)
  // ---------------------------------------------------------------------------
  function lineStayNights(line) {
    return Math.max(1, Math.floor(Number(line?.nights) || currentStayNights()));
  }

  function hasHotelTarget() {
    return Boolean(state.selectedSupplier || state.supplierCode || state.supplierFacilityId || state.supplierName.trim());
  }

  function lineSellKey(line) {
    return [
      String(state.supplierFacilityId || state.supplierCode || state.supplierName || '').trim().toLowerCase(),
      String(line?.roomName || '').trim().toLowerCase(),
      state.checkIn || '',
      state.checkOut || ''
    ].join('|');
  }

  function hasInvalidRoomQty() {
    if (state.orderType === 'BOOKING') {
      return !Array.isArray(state.roomLines)
        || state.roomLines.length === 0
        || state.roomLines.some((ln) => ln.qtyInvalid === true || !Number.isSafeInteger(Number(ln.qty)) || Number(ln.qty) <= 0);
    }
    return state.roomsCountInvalid === true || !Number.isSafeInteger(Number(state.roomsCount)) || Number(state.roomsCount) <= 0;
  }

  function getLineSellTotal(line) {
    if (!line || line.qtyInvalid === true) return null;
    const qty = Number(line.qty);
    if (!Number.isSafeInteger(qty) || qty <= 0) return null;
    const meta = lineSellMeta.get(line);
    if (line.sellSource === 'auto' && meta?.lookup?.ok) return meta.lookup.totalPerRoom * qty;
    const unit = toPositiveVnd(line.unitSell);
    if (unit && line.sellInvalid !== true) return unit * lineStayNights(line) * qty;
    return null;
  }

  function computeReceivable() {
    if (hasInvalidRoomQty()) {
      return { amount: 0, complete: false, source: 'invalid_qty' };
    }
    if (state.orderType !== 'BOOKING') {
      const amt = state.nonHotelSell > 0 ? state.nonHotelSell : (state.receivableBase || 0);
      return { amount: amt, complete: amt > 0, source: 'manual' };
    }
    const lines = Array.isArray(state.roomLines) ? state.roomLines : [];
    const anyManual = lines.some((ln) => ln.sellSource === 'manual');
    if (state.receivableLocked && state.receivableBase > 0 && !anyManual) {
      return { amount: state.receivableBase, complete: true, source: 'quote' };
    }
    const totals = lines.map((ln) => getLineSellTotal(ln));
    if (lines.length && totals.every((t) => t !== null)) {
      return { amount: totals.reduce((s, t) => s + t, 0), complete: true, source: 'lines' };
    }
    if (state.receivableLocked && state.receivableBase > 0) {
      return { amount: state.receivableBase, complete: true, source: 'quote' };
    }
    return { amount: 0, complete: false, source: 'incomplete' };
  }

  function syncReceivableUi() {
    const r = computeReceivable();
    state.totalReceivable = r.amount;
    const isBooking = state.orderType === 'BOOKING';
    nonHotelSellField.hidden = isBooking;
    receivableBox.setAttribute('data-receivable-complete', r.complete ? 'true' : 'false');
    receivableBox.setAttribute('data-receivable-amount', String(r.amount));
    if (r.source === 'invalid_qty') {
      receivableValue.textContent = 'Số phòng không hợp lệ';
      receivableNote.textContent = 'Số phòng phải là số nguyên lớn hơn 0.';
      receivableNote.hidden = false;
      return r;
    }
    if (r.complete) {
      receivableValue.textContent = formatQuickVnd(r.amount);
    } else {
      receivableValue.textContent = isBooking ? 'Chưa đủ giá' : 'Chưa nhập';
    }
    receivableNote.textContent = '';
    receivableNote.hidden = true;
    return r;
  }

  function updateLineSellUi(line) {
    const ui = lineSellUi.get(line);
    if (!ui) return;
    const meta = lineSellMeta.get(line);
    const lookup = meta?.lookup || null;
    const qtyValid = line.qtyInvalid !== true && Number.isSafeInteger(Number(line.qty)) && Number(line.qty) > 0;
    const qty = qtyValid ? Number(line.qty) : 0;
    const nights = lineStayNights(line);
    const locked = line.sellSource === 'manual' || line.sellSource === 'quote';
    const loading = Boolean(meta?.loading) && !lookup && !locked;
    const total = getLineSellTotal(line);

    if (line.sellSource !== 'manual') {
      ui.sellInput.value = line.unitSell ? formatVndNumberDots(line.unitSell) : '';
    }
    if (loading) ui.sellInput.placeholder = 'Đang tra giá...';
    else if (lookup && lookup.ok && !lookup.isUniformRate && line.sellSource === 'auto') ui.sellInput.placeholder = 'Giá theo từng đêm (xem chi tiết)';
    else if (lookup && !lookup.ok && !locked) ui.sellInput.placeholder = 'Chưa có giá';
    else ui.sellInput.placeholder = 'Tự điền theo bảng giá hoặc nhập tay';

    let badge = '';
    if (line.sellSource === 'manual') badge = 'Giá bán sửa tay';
    else if (line.sellSource === 'quote') badge = state.sourceQuoteCode ? `Giá theo báo giá ${state.sourceQuoteCode}` : 'Giữ giá đã chốt';
    else if (lookup && lookup.programBadgeText) badge = lookup.programBadgeText;
    ui.sellBadge.textContent = badge;
    ui.sellBadge.hidden = !badge;

    if (ui.sellProgramSlot) {
      ui.sellProgramSlot.innerHTML = '';
      if (!locked && lookup && lookup.ok && Array.isArray(lookup.eligiblePrograms) && lookup.eligiblePrograms.length > 1) {
        const pLbl = doc.createElement('label');
        pLbl.style.fontSize = '11.5px';
        pLbl.style.fontWeight = '600';
        pLbl.style.color = '#475569';
        pLbl.textContent = 'Đổi chương trình:';
        const pSel = doc.createElement('select');
        pSel.className = 'ops-input';
        pSel.setAttribute('data-ops-program-select', 'true');
        pSel.style.fontSize = '12px';
        pSel.style.minHeight = '34px';
        pSel.style.width = 'auto';
        pSel.style.maxWidth = '100%';
        for (const p of lookup.eligiblePrograms) {
          const opt = doc.createElement('option');
          opt.value = p.key;
          const totalForQty = Math.round((Number(p.totalPerRoom) || 0) * qty);
          opt.textContent = `${p.title}${p.isLowest ? ' (Thấp nhất)' : ''} — ${formatQuickVnd(totalForQty)}`;
          if (p.key === lookup.selectedProgramKey || p.selected) opt.selected = true;
          pSel.appendChild(opt);
        }
        pSel.addEventListener('change', () => {
          const nextLk = selectEligibleProgram(lookup, pSel.value);
          if (!nextLk || !nextLk.ok) return;
          line.selectedProgramKey = nextLk.selectedProgramKey || '';
          applyLookupToLine(line, nextLk, meta?.sig || '');
          updateLineSellUi(line);
          syncReceivableUi();
          resetSubmissionKey();
        });
        ui.sellProgramSlot.append(pLbl, pSel);
        ui.sellProgramSlot.hidden = false;
      } else {
        ui.sellProgramSlot.hidden = true;
      }
    }

    ui.sellBreakdown.innerHTML = '';
    const addLine = (txt) => {
      const d = doc.createElement('div');
      d.textContent = txt;
      ui.sellBreakdown.appendChild(d);
    };
    if (!qtyValid) {
      addLine('Số phòng phải là số nguyên lớn hơn 0 — chưa tính thành tiền.');
    } else if (loading) {
      addLine('Đang tra giá bán CTV theo từng đêm...');
    } else if (locked) {
      if (line.sellSource === 'manual' && line.sellInvalid) {
        addLine('Giá bán chưa hợp lệ — chưa tính được thành tiền.');
      } else if (line.unitSell) {
        addLine(`${formatQuickVnd(line.unitSell)}/đêm × ${qty} phòng × ${nights} đêm = ${formatQuickVnd(line.unitSell * nights * qty)}`);
      } else {
        addLine('Giữ nguyên giá đã chốt trên báo giá.');
      }
    } else if (lookup) {
      if (lookup.ok) {
        if (lookup.isUniformRate) {
          addLine(`${formatQuickVnd(lookup.unitSellPerNight)}/đêm × ${qty} phòng × ${lookup.nightsCount} đêm = ${formatQuickVnd(lookup.totalPerRoom * qty)}`);
        } else {
          for (const seg of lookup.segments) addLine(seg.label);
          addLine(`Tổng: ${formatQuickVnd(lookup.totalPerRoom * qty)} (${qty} phòng)`);
        }
      } else {
        if (Array.isArray(lookup.segments)) {
          for (const seg of lookup.segments) addLine(seg.label);
        }
        addLine(lookup.summaryText || 'Chưa có giá');
      }
    }

    if (!qtyValid) {
      ui.sellLineTotal.textContent = 'Thành tiền: Số phòng không hợp lệ';
      ui.sellLineTotal.hidden = false;
    } else if (total !== null) {
      ui.sellLineTotal.textContent = `Thành tiền: ${formatQuickVnd(total)}`;
      ui.sellLineTotal.hidden = false;
    } else if (lookup && !lookup.ok && !locked) {
      ui.sellLineTotal.textContent = 'Thành tiền: Chưa có giá';
      ui.sellLineTotal.hidden = false;
    } else {
      ui.sellLineTotal.textContent = '';
      ui.sellLineTotal.hidden = true;
    }

    ui.sellStaleBox.innerHTML = '';
    if (line.sellStale && locked) {
      ui.sellStaleBox.hidden = false;
      const staleTxt = doc.createElement('div');
      const srcText = line.sellSource === 'manual' ? 'bạn đã sửa tay' : 'theo báo giá';
      staleTxt.textContent = `Đang giữ giá bán cũ${line.unitSell ? ` ${formatQuickVnd(line.unitSell)}/đêm` : ''} (${srcText}) dù khách sạn / hạng phòng / ngày đã đổi.`;
      const refetchBtn = doc.createElement('button');
      refetchBtn.type = 'button';
      refetchBtn.className = 'ops-btn ops-btn-outline ops-btn-sm';
      refetchBtn.setAttribute('data-action', 'refetch-web-sell');
      refetchBtn.style.marginTop = '6px';
      refetchBtn.textContent = 'Lấy lại giá web theo kỳ mới';
      refetchBtn.addEventListener('click', () => {
        line.sellSource = '';
        line.manualSellOverride = false;
        line.sellInvalid = false;
        line.unitSell = null;
        line.lockedKey = '';
        line.sellStale = false;
        lineSellMeta.delete(line);
        if (state.receivableLocked) state.receivableLocked = false;
        ui.sellError.hidden = true;
        ui.sellError.textContent = '';
        updateLineSellUi(line);
        syncReceivableUi();
        resetSubmissionKey();
        schedulePriceLookup({ immediate: true });
      });
      ui.sellStaleBox.append(staleTxt, refetchBtn);
    } else {
      ui.sellStaleBox.hidden = true;
    }
  }

  function refreshAllSellUi() {
    for (const ln of state.roomLines) updateLineSellUi(ln);
    syncReceivableUi();
  }

  function refreshLineSellFlags() {
    for (const ln of state.roomLines) {
      const key = lineSellKey(ln);
      if (ln.sellSource === 'manual' || ln.sellSource === 'quote') {
        if (!ln.lockedKey) ln.lockedKey = key;
        ln.sellStale = ln.lockedKey !== key;
        continue;
      }
      ln.sellStale = false;
      const meta = lineSellMeta.get(ln);
      if (meta && meta.key !== key) {
        ln.selectedProgramKey = '';
        if (ln.sellSource === 'auto') {
          ln.sellSource = '';
          ln.unitSell = null;
        }
        lineSellMeta.delete(ln);
      }
    }
  }

  function hotelHasPrograms(h) {
    return Boolean(h && typeof h === 'object' && Array.isArray(h.programs) && h.programs.length > 0);
  }

  async function resolveHotelDetailForLookup() {
    const sup = state.selectedSupplier && typeof state.selectedSupplier === 'object'
      ? state.selectedSupplier
      : {
        supplierCode: state.supplierCode,
        catalogHotelId: state.supplierFacilityId,
        facilityId: state.supplierFacilityId,
        supplierName: state.supplierName,
        name: state.supplierName
      };
    const catalog = getCatalogHotels();
    const resolved = resolveHotelRoomTypeOptions(sup, catalog);
    const hid = String(resolved?.matchedHotelId || sup.catalogHotelId || sup.facilityId || sup.hotelId || '').trim();
    const key = hid.toLowerCase();
    if (!key) return null;
    const sharedCache = ctx?.state?.hotelDetailCache instanceof Map ? ctx.state.hotelDetailCache : null;
    const cached = (sharedCache && sharedCache.get(key)) || localHotelDetailCache.get(key);
    if (hotelHasPrograms(cached)) return cached;
    const inIndex = catalog.find((h) => String(h?.id || h?.hotelId || h?.facilityId || '').trim().toLowerCase() === key) || null;
    if (hotelHasPrograms(inIndex)) return inIndex;
    if (hotelHasPrograms(inIndex?.detail)) return inIndex.detail;
    if (typeof ctx?.client?.fetchHotelCatalogFull !== 'function') return inIndex;
    let pending = hotelDetailInFlight.get(key);
    if (!pending) {
      pending = Promise.resolve()
        .then(() => ctx.client.fetchHotelCatalogFull(hid))
        .then((detail) => {
          if (detail && typeof detail === 'object') {
            localHotelDetailCache.set(key, detail);
            if (sharedCache) sharedCache.set(key, detail);
            return detail;
          }
          return null;
        })
        .catch(() => null)
        .finally(() => { hotelDetailInFlight.delete(key); });
      hotelDetailInFlight.set(key, pending);
    }
    const fetched = await pending;
    return fetched || inIndex;
  }

  function applyLookupToLine(line, lookup, sig) {
    lineSellMeta.set(line, { loading: false, lookup, key: lineSellKey(line), sig });
    line.sellStale = false;
    if (lookup && lookup.ok) {
      line.sellSource = 'auto';
      line.manualSellOverride = false;
      line.selectedProgramKey = lookup.selectedProgramKey || '';
      line.unitSell = lookup.isUniformRate ? lookup.unitSellPerNight : null;
    } else {
      line.sellSource = '';
      line.manualSellOverride = false;
      line.selectedProgramKey = '';
      line.unitSell = null;
    }
  }

  async function runPriceLookup() {
    priceTimer = null;
    const token = priceSeq.next();
    if (destroyed) return;
    refreshLineSellFlags();
    if (state.orderType !== 'BOOKING' || state.serviceType !== 'hotel') {
      refreshAllSellUi();
      return;
    }
    const autoLines = [];
    for (const ln of state.roomLines) {
      if (ln.sellSource === 'manual' || ln.sellSource === 'quote') continue;
      if (!String(ln.roomName || '').trim() || !state.checkIn || !state.checkOut || !hasHotelTarget()) {
        if (ln.sellSource === 'auto') {
          ln.sellSource = '';
          ln.unitSell = null;
        }
        lineSellMeta.delete(ln);
        continue;
      }
      const sig = `${lineSellKey(ln)}|${Math.max(1, Math.floor(Number(ln.qty) || 1))}|${state.bookingDate}`;
      const prev = lineSellMeta.get(ln);
      if (prev && !prev.loading && prev.sig === sig) continue;
      lineSellMeta.set(ln, { loading: true, lookup: prev?.lookup || null, key: lineSellKey(ln), sig });
      autoLines.push({ ln, sig });
    }
    if (!autoLines.length) {
      refreshAllSellUi();
      return;
    }
    refreshAllSellUi();
    let detail = null;
    try {
      detail = await resolveHotelDetailForLookup();
    } catch (_) {
      detail = null;
    }
    if (destroyed || !priceSeq.isCurrent(token)) return;
    for (const { ln, sig } of autoLines) {
      if (!state.roomLines.includes(ln)) continue;
      if (ln.sellSource === 'manual' || ln.sellSource === 'quote') continue;
      if (!detail) {
        lineSellMeta.set(ln, {
          loading: false,
          key: lineSellKey(ln),
          sig: '',
          lookup: {
            ok: false,
            status: 'NO_DETAIL',
            programTitle: '',
            programBadgeText: '',
            segments: [],
            nights: [],
            summaryText: 'Chưa có giá — chưa tải được bảng giá của khách sạn, vui lòng nhập giá bán thủ công.'
          }
        });
        ln.sellSource = '';
        ln.unitSell = null;
        continue;
      }
      const lookup = lookupOpsRoomNightlySellPrice(detail, {
        roomName: ln.roomName,
        checkIn: state.checkIn,
        checkOut: state.checkOut,
        rooms: Math.max(1, Math.floor(Number(ln.qty) || 1)),
        bookingDate: state.bookingDate,
        preferredProgramKey: ln.selectedProgramKey || undefined
      });
      applyLookupToLine(ln, lookup, sig);
    }
    refreshAllSellUi();
  }

  function schedulePriceLookup({ immediate = false } = {}) {
    clearTimeout(priceTimer);
    priceTimer = null;
    priceSeq.invalidate();
    refreshLineSellFlags();
    refreshAllSellUi();
    if (immediate) {
      pricePromise = runPriceLookup();
      return pricePromise;
    }
    priceTimer = setTimeout(() => {
      pricePromise = runPriceLookup();
    }, 220);
    return null;
  }

  async function flushPriceLookup() {
    if (priceTimer) {
      clearTimeout(priceTimer);
      priceTimer = null;
      pricePromise = runPriceLookup();
    }
    await pricePromise;
  }

  async function loadHotelRoomTypes(supplierObj, { clearStale = false, forceRefresh = false } = {}) {
    if (state.orderType !== 'BOOKING') {
      state.roomOptions = [];
      state.roomOptionsLoading = false;
      state.roomOptionsError = false;
      renderHotelRoomLines();
      return;
    }

    const supForLookup = supplierObj && typeof supplierObj === 'object'
      ? supplierObj
      : {
        supplierCode: state.supplierCode,
        catalogHotelId: state.supplierFacilityId,
        facilityId: state.supplierFacilityId,
        supplierName: state.supplierName,
        name: state.supplierName
      };

    const hasTarget = Boolean(
      supForLookup.supplierCode || supForLookup.catalogHotelId || supForLookup.facilityId || supForLookup.hotelId || String(supForLookup.supplierName || supForLookup.name || '').trim()
    );
    if (!hasTarget) {
      state.roomOptions = [];
      state.roomOptionsLoading = false;
      state.roomOptionsError = false;
      renderHotelRoomLines();
      return;
    }

    const mySeq = ++roomLoadSeq;
    state.roomOptionsError = false;
    const syncResolved = resolveHotelRoomTypeOptions(supForLookup, getCatalogHotels());
    const syncOpts = Array.isArray(syncResolved?.options) ? syncResolved.options : [];
    state.roomOptions = syncOpts;

    const applyResolvedOptions = (options, hasErr = false) => {
      state.roomOptions = options;
      state.roomOptionsError = Boolean(hasErr && options.length === 0);
      if (clearStale) {
        for (const ln of state.roomLines) {
          if (ln.roomName) {
            const fold = ln.roomName.trim().toLowerCase();
            if (!options.some((opt) => opt.trim().toLowerCase() === fold)) {
              ln.roomName = '';
            }
          }
          if (options.length > 0) {
            ln.isManualRoom = false;
          }
        }
        state.roomName = state.roomLines[0]?.roomName || '';
      } else if (options.length > 0) {
        for (const ln of state.roomLines) {
          if (!ln.roomName) {
            ln.isManualRoom = false;
          }
        }
      }
      renderHotelRoomLines();
    };

    if (typeof ctx.getHotelRoomTypes === 'function') {
      if (syncOpts.length > 0 && !forceRefresh) {
        applyResolvedOptions(syncOpts, false);
      } else {
        state.roomOptionsLoading = true;
        renderHotelRoomLines();
      }
      try {
        const asyncRes = await ctx.getHotelRoomTypes(supForLookup, { forceRefresh });
        if (destroyed || mySeq !== roomLoadSeq) return;
        state.roomOptionsLoading = false;
        const asyncOpts = Array.isArray(asyncRes?.options) ? asyncRes.options : syncOpts;
        const hasErr = Boolean(asyncRes?.loadError && asyncOpts.length === 0);
        applyResolvedOptions(asyncOpts, hasErr);
      } catch (_) {
        if (destroyed || mySeq !== roomLoadSeq) return;
        state.roomOptionsLoading = false;
        applyResolvedOptions(syncOpts, syncOpts.length === 0);
      }
      return;
    }

    state.roomOptionsLoading = false;
    applyResolvedOptions(syncOpts, false);
  }

  roomQtyRow.append(nonHotelDescField, nonHotelQtyField);

  // 5. Email dat phong / dat dich vu (To) + CC + "Dung email lan truoc" (v6.9.3 M11.09)
  const emailField = doc.createElement('div');
  emailField.className = 'ops-field';
  const emailLabelRow = doc.createElement('div');
  emailLabelRow.className = 'ops-room-label-row';
  const emailLabel = doc.createElement('label');
  emailLabel.className = 'ops-label';
  const emailLabelText = doc.createElement('span');
  emailLabelText.setAttribute('data-email-to-label', 'true');
  emailLabelText.textContent = state.orderType === 'BOOKING' || state.serviceType === 'hotel'
    ? 'Email đặt phòng (To)'
    : 'Email đặt dịch vụ (To)';
  const emailStatusTag = doc.createElement('span');
  emailStatusTag.style.fontSize = '11.5px';
  emailStatusTag.style.fontWeight = '600';
  emailStatusTag.style.color = '#6B7280';
  emailStatusTag.style.marginLeft = '6px';
  emailLabel.append(emailLabelText, emailStatusTag);

  const useLastRecipientBtn = doc.createElement('button');
  useLastRecipientBtn.type = 'button';
  useLastRecipientBtn.className = 'ops-room-mode-btn';
  useLastRecipientBtn.setAttribute('data-quick-action', 'use-last-recipient');
  useLastRecipientBtn.textContent = 'Dùng email lần trước';
  useLastRecipientBtn.hidden = !state.supplierCode;
  emailLabelRow.append(emailLabel, useLastRecipientBtn);

  const emailInput = doc.createElement('input');
  emailInput.type = 'email';
  emailInput.className = 'ops-input';
  emailInput.setAttribute('data-field', 'bookingEmail');
  emailInput.placeholder = 'booking@hotel.com';
  emailInput.value = state.bookingEmail;
  emailInput.addEventListener('input', () => {
    state.bookingEmail = emailInput.value.trim();
    updateEmailHint();
    resetSubmissionKey();
  });

  const supplierCcLabel = doc.createElement('label');
  supplierCcLabel.className = 'ops-label';
  supplierCcLabel.setAttribute('data-email-cc-label', 'true');
  supplierCcLabel.style.marginTop = '6px';
  supplierCcLabel.textContent = 'CC';

  const supplierCcInput = doc.createElement('input');
  supplierCcInput.type = 'text';
  supplierCcInput.className = 'ops-input';
  supplierCcInput.setAttribute('data-field', 'supplierCc');
  supplierCcInput.placeholder = 'CC phía KS (cách nhau dấu ;)';
  supplierCcInput.value = state.supplierCcText;
  supplierCcInput.addEventListener('input', () => {
    state.supplierCcText = supplierCcInput.value;
    resetSubmissionKey();
  });

  // Pilot simulation strip
  const isPilotEnv = String(ctx?.bootstrap?.config?.activeDataEnv || 'pilot').toLowerCase() !== 'live';
  const quickPilotSimRow = doc.createElement('div');
  quickPilotSimRow.setAttribute('data-quick-pilot-sim', 'true');
  quickPilotSimRow.style.display = 'flex';
  quickPilotSimRow.style.flexWrap = 'wrap';
  quickPilotSimRow.style.gap = '6px';
  quickPilotSimRow.style.marginTop = '6px';
  quickPilotSimRow.hidden = !(isPilotEnv && state.supplierCode);

  const quickSimOkBtn = doc.createElement('button');
  quickSimOkBtn.type = 'button';
  quickSimOkBtn.className = 'ops-room-mode-btn';
  quickSimOkBtn.setAttribute('data-quick-action', 'simulate-pilot-success');
  quickSimOkBtn.textContent = 'Mô phỏng gửi thành công';

  const quickSimErrBtn = doc.createElement('button');
  quickSimErrBtn.type = 'button';
  quickSimErrBtn.className = 'ops-room-mode-btn';
  quickSimErrBtn.setAttribute('data-quick-action', 'simulate-pilot-error');
  quickSimErrBtn.textContent = 'Mô phỏng gửi lỗi';

  quickPilotSimRow.append(quickSimOkBtn, quickSimErrBtn);
  emailField.append(emailLabelRow, emailInput, supplierCcLabel, supplierCcInput, quickPilotSimRow);

  const actor = ctx?.bootstrap?.actor || ctx?.actor || {};
  const isPersonaReadOnly = Boolean(
    actor.isPilotPersonaReadOnly === true
    || actor.isPersonaReadOnly === true
    || actor.pilotPersonaActive === 'accountant'
    || actor.pilotPersonaActive === 'founder'
  );

  function syncQuickEmailActionsVisibility() {
    useLastRecipientBtn.hidden = !state.supplierCode;
    quickPilotSimRow.hidden = !(isPilotEnv && state.supplierCode);
    if (isPersonaReadOnly) {
      quickSimOkBtn.disabled = true;
      quickSimErrBtn.disabled = true;
    }
  }

  useLastRecipientBtn.addEventListener('click', async () => {
    if (!state.supplierCode || typeof ctx?.client?.getLastSenderRecipient !== 'function') return;
    useLastRecipientBtn.disabled = true;
    try {
      const res = await ctx.client.getLastSenderRecipient(state.supplierCode);
      if (destroyed) return;
      if (!res?.found || !res?.recipient?.to) {
        if (typeof ctx.onToast === 'function') {
          ctx.onToast(`Chưa có lịch sử gửi thành công trước đó cho ${state.supplierCode}.`, 'warn');
        }
        return;
      }
      state.bookingEmail = res.recipient.to;
      emailInput.value = res.recipient.to;
      state.supplierCcText = Array.isArray(res.recipient.supplierCc) ? res.recipient.supplierCc.join('; ') : '';
      supplierCcInput.value = state.supplierCcText;
      updateEmailHint();
      resetSubmissionKey();
      if (typeof ctx.onToast === 'function') {
        ctx.onToast('Đã điền email & CC phía NCC từ lần gửi thành công gần nhất của bạn (giữ nguyên CC công ty).', 'success');
      }
    } catch (err) {
      if (!destroyed && typeof ctx.onToast === 'function') {
        ctx.onToast(err?.message || 'Không thể tải email lần trước.', 'error');
      }
    } finally {
      if (!destroyed) useLastRecipientBtn.disabled = false;
    }
  });

  async function runQuickPilotSim(outcome) {
    if (isPersonaReadOnly) return;
    if (!state.supplierCode || typeof ctx?.client?.simulatePilotEmailSend !== 'function') return;
    const to = emailInput.value.trim().toLowerCase();
    if (outcome === 'success' && (!to || !to.includes('@'))) {
      if (typeof ctx.onToast === 'function') ctx.onToast('Vui lòng nhập email người nhận hợp lệ để mô phỏng gửi thành công.', 'warn');
      emailInput.focus();
      return;
    }
    const supplierCc = parseQuickSupplierCc(supplierCcInput.value, to);
    quickSimOkBtn.disabled = true;
    quickSimErrBtn.disabled = true;
    try {
      const res = await ctx.client.simulatePilotEmailSend({
        supplierCode: state.supplierCode,
        to,
        supplierCc,
        cc: [...MANDATORY_COMPANY_CC, ...supplierCc],
        outcome
      });
      if (!destroyed && typeof ctx.onToast === 'function') {
        ctx.onToast(res?.message || (outcome === 'success' ? 'Mô phỏng gửi thành công (Pilot).' : 'Mô phỏng gửi lỗi (Pilot).'), outcome === 'success' ? 'success' : 'warn');
      }
    } catch (err) {
      if (!destroyed && typeof ctx.onToast === 'function') {
        ctx.onToast(err?.message || 'Không thể chạy mô phỏng Pilot.', 'error');
      }
    } finally {
      if (!destroyed && !isPersonaReadOnly) {
        quickSimOkBtn.disabled = false;
        quickSimErrBtn.disabled = false;
      }
    }
  }

  quickSimOkBtn.addEventListener('click', () => runQuickPilotSim('success'));
  quickSimErrBtn.addEventListener('click', () => runQuickPilotSim('error'));

  function updateEmailHint() {
    syncQuickEmailActionsVisibility();
    if (state.verifiedSupplierEmail && state.bookingEmail.toLowerCase() === state.verifiedSupplierEmail.toLowerCase()) {
      const ccNote = state.verifiedSupplierCc.length ? ` (+${state.verifiedSupplierCc.length} CC)` : '';
      emailStatusTag.textContent = `Đã xác minh${ccNote}`;
      emailStatusTag.style.color = '#047857';
    } else if (state.bookingEmail) {
      emailStatusTag.textContent = 'Nhập tay cho đơn này';
      emailStatusTag.style.color = '#B45309';
    } else {
      emailStatusTag.textContent = state.supplierCode ? 'Chưa có email xác minh' : '';
      emailStatusTag.style.color = '#6B7280';
    }
  }
  updateEmailHint();

  // Mount shared OpsSupplierPicker (#26)
  function isServiceDirtyForSwitch() {
    const hasRoomFilled = state.roomLines.length > 1
      || state.roomLines.some((ln) => Boolean(ln.roomName.trim() || (ln.bedType && ln.bedType !== 'Double') || ln.hasExtraBed));
    const hasEmailFilled = Boolean(emailInput.value.trim() || supplierCcInput.value.trim());
    return hasRoomFilled || hasEmailFilled;
  }

  function clearRoomsAndEmailsOnSupplierChange() {
    state.receivableLocked = false;
    state.receivableBase = 0;
    state.bedSplitNotice = '';
    state.roomLines = [makeRoomLine({ nights: currentStayNights() })];
    state.roomName = '';
    state.roomsCount = 1;
    if (roomsCountInputRef) roomsCountInputRef.value = '1';
    state.verifiedSupplierEmail = '';
    state.verifiedSupplierCc = [];
    state.bookingEmail = '';
    state.supplierCcText = '';
    emailInput.value = '';
    supplierCcInput.value = '';
  }

  supPicker = mountOpsSupplierPicker(supPickerHost, {
    doc,
    getSuppliers: () => suppliersCache,
    serviceType: state.orderType === 'BOOKING' ? 'hotel' : '',
    initialValue: state.supplierName,
    initialSupplier: state.selectedSupplier,
    placeholder: 'Tìm tên KS/NCC, địa phương hoặc mã (VD: Sheraton, marriot, KS0012)...',
    confirmSwitchWhenDirty: isServiceDirtyForSwitch,
    onSelectSupplier: (sup, emailInfo) => {
      clearRoomsAndEmailsOnSupplierChange();
      state.selectedSupplier = sup;
      state.supplierCode = String(sup.supplierCode || sup.code || '');
      state.supplierFacilityId = String(sup.facilityId || sup.hotelId || '');
      state.supplierName = String(sup.name || sup.supplierName || '');
      state.tempSupplierName = '';
      state.isTemporarySupplier = false;

      const resolvedEmail = emailInfo || extractVerifiedSupplierEmails(sup);
      if (resolvedEmail.verified) {
        state.verifiedSupplierEmail = resolvedEmail.to;
        state.bookingEmail = resolvedEmail.to;
        state.verifiedSupplierCc = parseQuickSupplierCc(resolvedEmail.ccList.join(';'), resolvedEmail.to);
        state.supplierCcText = state.verifiedSupplierCc.join('; ');
      }
      emailInput.value = state.bookingEmail;
      supplierCcInput.value = state.supplierCcText;
      updateEmailHint();
      loadHotelRoomTypes(sup, { clearStale: true });
      resetSubmissionKey();
      schedulePriceLookup();
    },
    onSelectTemporary: (tempName) => {
      clearRoomsAndEmailsOnSupplierChange();
      state.selectedSupplier = null;
      state.supplierCode = '';
      state.supplierFacilityId = '';
      state.supplierName = tempName;
      state.tempSupplierName = tempName;
      state.isTemporarySupplier = true;
      state.roomOptions = [];
      state.roomLines = [makeRoomLine({ isManualRoom: true, nights: currentStayNights() })];
      updateEmailHint();
      renderHotelRoomLines();
      resetSubmissionKey();
      schedulePriceLookup();
    },
    onClear: () => {
      const prevHadSup = Boolean(state.selectedSupplier || state.supplierCode || state.isTemporarySupplier);
      state.selectedSupplier = null;
      state.supplierCode = '';
      state.supplierFacilityId = '';
      state.tempSupplierName = '';
      state.isTemporarySupplier = false;
      state.supplierName = supPicker ? supPicker.input.value.trim() : '';
      if (prevHadSup) {
        clearRoomsAndEmailsOnSupplierChange();
      }
      state.roomOptions = [];
      updateEmailHint();
      renderHotelRoomLines();
      resetSubmissionKey();
      schedulePriceLookup();
    }
  });
  supPicker.input.setAttribute('data-field', 'supplierName');
  supPicker.input.addEventListener('focus', () => {
    ensureSuppliersLoaded();
  });

  // 6. Ghi chu gui nha cung cap — pink tinted box
  const noteField = doc.createElement('div');
  noteField.className = 'ops-field';
  const noteLabel = doc.createElement('label');
  noteLabel.className = 'ops-label';
  noteLabel.textContent = 'Ghi chú gửi NCC';
  const noteTextarea = doc.createElement('textarea');
  noteTextarea.className = 'ops-textarea ops-note-box';
  noteTextarea.rows = 3;
  noteTextarea.placeholder = 'VD: Nhờ xếp hai phòng gần nhau.\nĐây là khách VIP của Times Travel.';
  noteTextarea.value = state.supplierNote;
  noteTextarea.addEventListener('input', () => {
    state.supplierNote = noteTextarea.value;
    resetSubmissionKey();
  });
  noteField.append(noteLabel, noteTextarea);

  // v6.8.41 (T22-M03): Đã xóa hoàn toàn ô nhập bù backfillReferenceDate và ẩn dòng Ngày đặt trên form Tạo nhanh.
  // Máy chủ luôn chốt bookingDate theo giờ Việt Nam (GMT+7) lúc lưu lần đầu.
  const bookingDateField = doc.createElement('div');
  bookingDateField.className = 'ops-field';
  bookingDateField.setAttribute('data-booking-date-box', 'true');
  bookingDateField.setAttribute('data-booking-date-hidden-quick', 'true');
  bookingDateField.hidden = true;

  const createdDateLine = doc.createElement('div');
  createdDateLine.className = 'ops-help';
  createdDateLine.setAttribute('data-created-date-vn', 'true');
  createdDateLine.style.marginTop = '4px';
  createdDateLine.hidden = true;

  function syncBookingDateUi() {
    if (state.createdDateVn) {
      createdDateLine.textContent = `Ngày tạo: ${formatQuickDateVi(state.createdDateVn)}`;
      createdDateLine.hidden = false;
    } else {
      createdDateLine.textContent = '';
      createdDateLine.hidden = true;
    }
  }
  bookingDateField.append(createdDateLine);
  syncBookingDateUi();

  // v6.8.20 (#2/#9): total receivable comes from the room table (sell x rooms x nights) or the pasted BG quote.
  const receivableSection = doc.createElement('div');
  receivableSection.className = 'ops-field';
  receivableSection.setAttribute('data-receivable-section', 'true');

  const nonHotelSellField = doc.createElement('div');
  nonHotelSellField.className = 'ops-field';
  nonHotelSellField.setAttribute('data-non-hotel-sell-box', 'true');
  nonHotelSellField.hidden = state.orderType === 'BOOKING';
  const nonHotelSellLabel = doc.createElement('label');
  nonHotelSellLabel.className = 'ops-label';
  nonHotelSellLabel.textContent = 'Tổng phải thu (đ)';
  const nonHotelSellInput = doc.createElement('input');
  nonHotelSellInput.type = 'text';
  nonHotelSellInput.inputMode = 'numeric';
  nonHotelSellInput.autocomplete = 'off';
  nonHotelSellInput.className = 'ops-input';
  nonHotelSellInput.setAttribute('data-field', 'nonHotelSellTotal');
  nonHotelSellInput.placeholder = 'VD: 15.000.000';
  nonHotelSellInput.value = state.nonHotelSell > 0 ? formatVndNumberDots(state.nonHotelSell) : '';
  const nonHotelSellError = doc.createElement('p');
  nonHotelSellError.className = 'ops-help';
  nonHotelSellError.style.color = '#DC2626';
  nonHotelSellError.hidden = true;
  nonHotelSellInput.addEventListener('input', () => {
    const parsed = parseStrictVndInput(nonHotelSellInput.value, { allowEmpty: true });
    if (!parsed.ok) {
      state.nonHotelSellInvalid = true;
      state.nonHotelSell = 0;
      nonHotelSellError.textContent = parsed.message || 'Số tiền không đúng định dạng số nguyên VND.';
      nonHotelSellError.hidden = false;
    } else {
      state.nonHotelSellInvalid = false;
      state.nonHotelSell = parsed.value ?? 0;
      nonHotelSellError.hidden = true;
      nonHotelSellError.textContent = '';
    }
    syncReceivableUi();
    resetSubmissionKey();
  });
  nonHotelSellInput.addEventListener('blur', () => {
    if (!state.nonHotelSellInvalid && state.nonHotelSell > 0) nonHotelSellInput.value = formatVndNumberDots(state.nonHotelSell);
  });
  nonHotelSellField.append(nonHotelSellLabel, nonHotelSellInput, nonHotelSellError);

  const receivableBox = doc.createElement('div');
  receivableBox.className = 'ops-inline-panel';
  receivableBox.setAttribute('data-receivable-box', 'true');
  receivableBox.style.padding = '10px 12px';
  receivableBox.style.gap = '4px';
  const receivableRow = doc.createElement('div');
  receivableRow.style.display = 'flex';
  receivableRow.style.alignItems = 'baseline';
  receivableRow.style.justifyContent = 'space-between';
  receivableRow.style.flexWrap = 'wrap';
  receivableRow.style.gap = '8px';
  const receivableLabelEl = doc.createElement('span');
  receivableLabelEl.style.fontWeight = '600';
  receivableLabelEl.style.fontSize = '13px';
  receivableLabelEl.textContent = 'Tổng phải thu';
  const receivableValue = doc.createElement('strong');
  receivableValue.setAttribute('data-receivable-value', 'true');
  receivableValue.style.fontSize = '16px';
  receivableRow.append(receivableLabelEl, receivableValue);
  const receivableNote = doc.createElement('p');
  receivableNote.className = 'ops-help';
  receivableNote.setAttribute('data-receivable-note', 'true');
  receivableNote.hidden = true;
  const priceDetailsBtn = doc.createElement('button');
  priceDetailsBtn.type = 'button';
  priceDetailsBtn.className = 'ops-qv9-detail-btn';
  priceDetailsBtn.setAttribute('data-action', 'toggle-price-details');
  priceDetailsBtn.style.marginTop = '8px';
  priceDetailsBtn.textContent = 'Chi tiết giá';
  priceDetailsBtn.addEventListener('click', () => {
    state.showPriceDetails = !state.showPriceDetails;
    priceDetailsBtn.setAttribute('aria-expanded', state.showPriceDetails ? 'true' : 'false');
  });
  receivableBox.append(receivableRow, receivableNote, priceDetailsBtn);
  receivableSection.append(nonHotelSellField, receivableBox);
  // 7. Action Buttons (v9-01..04: [Lưu đơn] trái / [Tạo đơn & xem mail] phải)
  const divider = doc.createElement('hr');
  divider.className = 'ops-action-divider';

  const actionRow = doc.createElement('div');
  actionRow.className = 'ops-action-row ops-qv9-footer-bar';

  const saveOnlyBtn = doc.createElement('button');
  saveOnlyBtn.type = 'button';
  saveOnlyBtn.className = 'ops-btn ops-btn-outline ops-qv9-btn-save';
  saveOnlyBtn.setAttribute('data-action', 'save-only');
  saveOnlyBtn.textContent = 'Lưu đơn';

  const saveAndEmailBtn = doc.createElement('button');
  saveAndEmailBtn.type = 'button';
  saveAndEmailBtn.className = 'ops-btn ops-btn-primary ops-qv9-btn-primary';
  saveAndEmailBtn.setAttribute('data-action', 'save-and-email');
  saveAndEmailBtn.textContent = 'Tạo đơn & xem mail';

  actionRow.append(saveOnlyBtn, saveAndEmailBtn);

  const footnote = doc.createElement('p');
  footnote.className = 'ops-help';
  footnote.hidden = true;

  // ---------------------------------------------------------------------------
  // Muc #13: "Ma noi bo da co" (DAU FORM) — 3 nhanh: A (co don) / B (tao moi) / C (gan ma sau)
  // ---------------------------------------------------------------------------
  const ORDER_CODE_RE = /^TIMES(?:BK|DVL|TD)\d{3,}$/i;
  const ORDER_CODE_PREFIX_RE = /^TIMES/i;

  function mkEl(tag, cls = '', text = '') {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  function fmtIsoVi(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
  }

  function parseStayDateText(raw) {
    const s = String(raw || '').trim();
    let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = /^(\d{1,2})[/\-.](\d{1,2})(?:[/\-.](\d{2,4}))?$/.exec(s);
    if (!m) return '';
    const dd = Number(m[1]);
    const mm = Number(m[2]);
    let yy = m[3] ? Number(m[3]) : new Date().getFullYear();
    if (yy < 100) yy += 2000;
    if (dd < 1 || dd > 31 || mm < 1 || mm > 12) return '';
    return `${String(yy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  }

  const existBox = mkEl('div', 'ops-inline-panel');
  existBox.setAttribute('data-existing-order-box', 'true');
  existBox.style.padding = '10px 12px';
  existBox.style.gap = '8px';

  const existField = mkEl('div', 'ops-field ops-combo-wrap');
  const existLabel = mkEl('label', 'ops-label', 'Mã đơn (nếu có)');
  const existInput = doc.createElement('input');
  existInput.type = 'text';
  existInput.className = 'ops-input';
  existInput.autocomplete = 'off';
  existInput.setAttribute('data-field', 'existingOrderLookup');
  existInput.placeholder = 'Nhập hoặc dán mã';
  existInput.value = state.existingLookupText;
  const existDropdown = mkEl('div', 'ops-combo-dropdown');
  existDropdown.hidden = true;
  const existHelp = mkEl('p', 'ops-help', 'Tìm bằng tên khách hoặc khách sạn');
  existHelp.setAttribute('data-existing-help', 'true');
  existField.append(existLabel, existInput, existHelp, existDropdown);

  const attachLabel = mkEl('label');
  attachLabel.setAttribute('data-attach-later-label', 'true');
  attachLabel.style.display = 'flex';
  attachLabel.style.alignItems = 'center';
  attachLabel.style.gap = '8px';
  attachLabel.style.minHeight = '44px';
  attachLabel.style.width = '100%';
  attachLabel.style.boxSizing = 'border-box';
  attachLabel.style.cursor = 'pointer';
  attachLabel.style.fontWeight = '600';
  attachLabel.style.fontSize = '13px';
  const attachCheck = doc.createElement('input');
  attachCheck.type = 'checkbox';
  attachCheck.checked = state.attachLater === true;
  attachCheck.setAttribute('data-field', 'attachLater');
  attachLabel.append(attachCheck, doc.createTextNode('Đã có đơn, gắn mã sau'));

  const existFeedback = mkEl('div');
  existFeedback.setAttribute('data-existing-feedback', 'true');
  existFeedback.style.display = 'flex';
  existFeedback.style.flexDirection = 'column';
  existFeedback.style.gap = '6px';
  existFeedback.hidden = true;

  // v6.8.20 (#7): savedSuccess state keeps the freshly issued TIMESBKxxxx at the exact "Mã nội bộ" position with 3 buttons
  const savedBox = mkEl('div', 'ops-alert ops-alert-green');
  savedBox.setAttribute('data-saved-success', 'true');
  savedBox.style.marginBottom = '0';
  savedBox.hidden = true;

  existBox.append(savedBox, existField, attachLabel, existFeedback);

  const pendingDoneBox = mkEl('div', 'ops-alert ops-alert-green');
  pendingDoneBox.setAttribute('data-pending-attach-done', 'true');
  pendingDoneBox.hidden = true;

  const existUi = { loading: false, error: '' };
  let existSearchTimer = null;
  let existSearchSeq = 0;
  let activeConfirmEl = null;
  let lastPendingSentFp = '';

  function getLinkMode() {
    if (state.attachLater) return 'C';
    if (state.linkedOrder) return 'A';
    return 'B';
  }

  function clearLinkedOrder() {
    state.linkedOrder = null;
    state.linkedItems = [];
    state.linkedItemId = '';
    state.existingOrderCode = '';
  }

  function closeExistDropdown() {
    existDropdown.hidden = true;
    existDropdown.innerHTML = '';
  }

  function eligibleLinkedItems() {
    const live = (state.linkedItems || []).filter((it) => String(it?.itemStatus || '').toLowerCase() !== 'cancelled');
    const hotels = live.filter((it) => String(it?.serviceType || 'hotel').toLowerCase() === 'hotel');
    return hotels.length ? hotels : live;
  }

  function syncActionUi() {
    const mode = getLinkMode();
    const isA = mode === 'A';
    const isC = mode === 'C';
    const qtyBlocked = !isA && hasInvalidRoomQty();
    form.setAttribute('data-link-mode', mode);
    detailSection.style.display = isA ? 'none' : '';
    saveOnlyBtn.hidden = isA || isC;
    saveOnlyBtn.disabled = isPersonaReadOnly || state.submitting || qtyBlocked;
    saveAndEmailBtn.disabled = isPersonaReadOnly || state.submitting || qtyBlocked;
    if (!state.submitting) {
      if (isA) saveAndEmailBtn.textContent = 'Soạn email';
      else if (isC) saveAndEmailBtn.textContent = 'Soạn & gửi (Chờ gắn đơn)';
      else saveAndEmailBtn.textContent = 'Tạo đơn & xem mail';
    }
    if (!isPersonaReadOnly) {
      if (isA) {
        footnote.textContent = 'Không tạo đơn mới; lưu email vào dịch vụ đã chọn.';
        footnote.hidden = false;
      } else if (isC) {
        footnote.textContent = 'Chờ gắn đơn — không cấp mã tạm.';
        footnote.hidden = false;
      } else {
        footnote.textContent = '';
        footnote.hidden = true;
      }
    }
  }

  function renderExistFeedback() {
    existFeedback.innerHTML = '';
    let hasContent = false;
    if (state.attachLater) {
      const info = mkEl('div', 'ops-alert ops-alert-blue', 'Chờ gắn đơn — chưa cấp mã, lưu tại Đơn hàng > Chờ gắn đơn.');
      info.setAttribute('data-existing-state', 'pending-attach');
      existFeedback.appendChild(info);
      hasContent = true;
    } else if (existUi.loading) {
      existFeedback.appendChild(mkEl('div', 'ops-help', 'Đang tìm đơn...'));
      hasContent = true;
    } else if (existUi.error) {
      const err = mkEl('div', 'ops-alert ops-alert-red', existUi.error);
      err.setAttribute('data-existing-state', 'error');
      existFeedback.appendChild(err);
      hasContent = true;
    } else if (state.linkedOrder) {
      hasContent = true;
      const ord = state.linkedOrder;
      const head = mkEl('div', 'ops-alert ops-alert-blue');
      head.setAttribute('data-existing-state', 'linked');
      head.style.display = 'flex';
      head.style.flexWrap = 'wrap';
      head.style.alignItems = 'center';
      head.style.gap = '8px';
      const title = mkEl('strong', '', ord.orderCode || state.existingOrderCode);
      const meta = mkEl('span', '', [
        ord.guestRepName ? `Khách: ${ord.guestRepName}` : '',
        ord.ctvName ? `CTV/ Đại lý: ${ord.ctvName}` : ''
      ].filter(Boolean).join(' · '));
      const clearBtn = mkEl('button', 'ops-btn ops-btn-outline ops-btn-sm', 'Bỏ chọn đơn');
      clearBtn.type = 'button';
      clearBtn.setAttribute('data-action', 'clear-linked-order');
      clearBtn.style.marginLeft = 'auto';
      clearBtn.addEventListener('click', () => {
        clearLinkedOrder();
        state.existingLookupText = '';
        existInput.value = '';
        existUi.error = '';
        resetSubmissionKey();
        renderExistFeedback();
        syncActionUi();
      });
      head.append(title, meta, clearBtn);
      existFeedback.appendChild(head);

      const cand = eligibleLinkedItems();
      if (!cand.length) {
        existFeedback.appendChild(mkEl('div', 'ops-alert ops-alert-amber', 'Đơn này chưa có dịch vụ nào để soạn email. Mở chi tiết đơn để thêm dịch vụ trước.'));
        const openBtn = mkEl('button', 'ops-btn ops-btn-outline ops-btn-sm', 'Mở chi tiết đơn');
        openBtn.type = 'button';
        openBtn.style.alignSelf = 'flex-start';
        openBtn.addEventListener('click', () => {
          if (typeof ctx.onOpenOrderDetail === 'function') ctx.onOpenOrderDetail(ord.orderCode);
        });
        existFeedback.appendChild(openBtn);
      } else {
        existFeedback.appendChild(mkEl('div', 'ops-help', 'Chọn dịch vụ cần soạn email:'));
        const listWrap = mkEl('div');
        listWrap.setAttribute('data-linked-items', 'true');
        listWrap.style.display = 'flex';
        listWrap.style.flexDirection = 'column';
        listWrap.style.gap = '4px';
        for (const it of cand) {
          const row = mkEl('label');
          row.style.display = 'flex';
          row.style.alignItems = 'flex-start';
          row.style.gap = '8px';
          row.style.padding = '6px 8px';
          row.style.border = '1px solid #E2E8F0';
          row.style.borderRadius = '8px';
          row.style.fontSize = '13px';
          row.style.cursor = 'pointer';
          const radio = doc.createElement('input');
          radio.type = 'radio';
          radio.name = 'quick-linked-item';
          radio.value = it.itemId;
          radio.checked = state.linkedItemId === it.itemId;
          radio.setAttribute('data-linked-item-id', it.itemId);
          radio.addEventListener('change', () => {
            state.linkedItemId = it.itemId;
            showError('');
            resetSubmissionKey();
          });
          const txt = mkEl('span');
          const dateTxt = it.checkIn ? ` · ${fmtIsoVi(it.checkIn)}${it.checkOut && it.checkOut !== it.checkIn ? ` \u2192 ${fmtIsoVi(it.checkOut)}` : ''}` : '';
          const roomTxt = it.roomsCount ? ` · ${it.roomsCount} phòng` : '';
          const codeTxt = it.supplierCodeRef ? ` · CODE ${it.supplierCodeRef}` : '';
          txt.textContent = `${it.supplierName || it.title || 'Dịch vụ'}${dateTxt}${roomTxt}${codeTxt}`;
          row.append(radio, txt);
          listWrap.appendChild(row);
        }
        existFeedback.appendChild(listWrap);
      }
    }
    existFeedback.hidden = !hasContent || Boolean(state.savedSuccess);
  }

  async function loadLinkedOrder(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    const seq = ++existSearchSeq;
    clearLinkedOrder();
    existUi.loading = true;
    existUi.error = '';
    closeExistDropdown();
    renderExistFeedback();
    syncActionUi();
    try {
      const res = await ctx.client.getOrderDetail(code);
      if (destroyed || seq !== existSearchSeq) return;
      const ord = res?.order || res?.data?.order || null;
      if (!ord || !String(ord.orderCode || '').trim()) {
        throw Object.assign(new Error('NOT_FOUND'), { status: 404 });
      }
      const ordStatus = String(ord.status || '').toLowerCase();
      if (ord.isLocked === true || ord.isDeleted === true || ordStatus === 'cancelled' || ordStatus === 'deleted') {
        existUi.loading = false;
        existUi.error = `Đơn ${code} đang khóa hoặc đã hủy/xóa, không thể soạn email vào đơn này.`;
        renderExistFeedback();
        syncActionUi();
        return;
      }
      const rawItems = Array.isArray(res?.items) ? res.items : (Array.isArray(res?.orderItems) ? res.orderItems : []);
      state.linkedOrder = ord;
      state.linkedItems = rawItems.map((it, i) => ({
        ...it,
        itemId: it.itemId || it.id || `item_${String(i + 1).padStart(2, '0')}`
      }));
      state.existingOrderCode = String(ord.orderCode).trim().toUpperCase();
      existInput.value = state.existingOrderCode;
      state.existingLookupText = state.existingOrderCode;
      const cand = eligibleLinkedItems();
      if (cand.length === 1) state.linkedItemId = cand[0].itemId;
      existUi.loading = false;
      resetSubmissionKey();
    } catch (err) {
      if (destroyed || seq !== existSearchSeq) return;
      existUi.loading = false;
      const errCode = String(err?.code || err?.payload?.error || '').toUpperCase();
      const notFound = err?.status === 404 || /NOT_FOUND/.test(errCode) || /NOT_FOUND/i.test(String(err?.message || ''));
      existUi.error = notFound
        ? `Không tìm thấy đơn ${code}. Hệ thống không tự tạo đơn mới — kiểm tra lại mã hoặc xóa ô này để tạo đơn mới.`
        : `Không kiểm tra được đơn ${code}: ${err?.message || 'lỗi kết nối'}. Chưa tạo đơn nào.`;
    }
    renderExistFeedback();
    syncActionUi();
  }

  function renderExistDropdown(rows, queryText) {
    existDropdown.innerHTML = '';
    if (!rows.length) {
      const empty = mkEl('div', 'ops-combo-item');
      empty.appendChild(mkEl('span', 'ops-combo-meta', `Chưa có đơn khớp "${queryText}". Xóa ô này nếu muốn tạo đơn mới.`));
      existDropdown.appendChild(empty);
      existDropdown.hidden = false;
      return;
    }
    for (const row of rows) {
      const btn = mkEl('button', 'ops-combo-item');
      btn.type = 'button';
      btn.setAttribute('data-order-code', row.orderCode);
      btn.appendChild(mkEl('span', 'ops-combo-title', row.orderCode));
      const dateTxt = row.checkIn ? `${fmtIsoVi(row.checkIn)}${row.checkOut && row.checkOut !== row.checkIn ? ` \u2192 ${fmtIsoVi(row.checkOut)}` : ''}` : '';
      btn.appendChild(mkEl('span', 'ops-combo-meta', [
        row.guestRepName,
        row.primaryServiceName || row.supplierName,
        dateTxt
      ].filter(Boolean).join(' · ')));
      btn.addEventListener('click', () => {
        loadLinkedOrder(row.orderCode);
      });
      existDropdown.appendChild(btn);
    }
    existDropdown.hidden = false;
  }

  async function runExistSearch(raw) {
    const upper = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
    if (ORDER_CODE_RE.test(upper)) {
      await loadLinkedOrder(upper);
      return;
    }
    const seq = ++existSearchSeq;
    const dateIso = parseStayDateText(raw);
    if (!dateIso && String(raw).trim().length < 2) return;
    existUi.loading = true;
    existUi.error = '';
    renderExistFeedback();
    try {
      const filter = { q: dateIso ? '' : String(raw).trim(), limit: 12 };
      if (dateIso) {
        filter.checkInFrom = dateIso;
        filter.checkInTo = dateIso;
        filter.dateFrom = dateIso;
        filter.dateTo = dateIso;
      }
      const res = await ctx.client.listOrders(filter);
      if (destroyed || seq !== existSearchSeq) return;
      const rawList = res?.orders || res?.items || res?.rows || [];
      const rows = (Array.isArray(rawList) ? rawList : [])
        .filter((o) => o && o.orderCode && o.isDeleted !== true && String(o.status || '').toLowerCase() !== 'cancelled')
        .slice(0, 12)
        .map((o) => ({
          orderCode: String(o.orderCode).trim().toUpperCase(),
          guestRepName: String(o.guestRepName || '').trim(),
          primaryServiceName: String(o.primaryServiceName || o.supplierName || '').trim(),
          checkIn: String(o.hotelCheckInMin || o.checkIn || '').slice(0, 10),
          checkOut: String(o.hotelCheckOutMax || o.checkOut || '').slice(0, 10)
        }));
      existUi.loading = false;
      renderExistFeedback();
      renderExistDropdown(rows, String(raw).trim());
    } catch (err) {
      if (destroyed || seq !== existSearchSeq) return;
      existUi.loading = false;
      existUi.error = `Không tìm được đơn: ${err?.message || 'lỗi kết nối'}.`;
      renderExistFeedback();
    }
  }

  existInput.addEventListener('input', () => {
    const raw = existInput.value.trim();
    state.existingLookupText = raw;
    clearLinkedOrder();
    existSearchSeq += 1;
    existUi.error = '';
    existUi.loading = false;
    resetSubmissionKey();
    clearTimeout(existSearchTimer);
    closeExistDropdown();
    renderExistFeedback();
    syncActionUi();
    if (!raw) return;
    existSearchTimer = setTimeout(() => runExistSearch(raw), 280);
  });

  attachCheck.addEventListener('change', () => {
    state.attachLater = attachCheck.checked;
    clearTimeout(existSearchTimer);
    existSearchSeq += 1;
    existUi.loading = false;
    existUi.error = '';
    if (state.attachLater) {
      clearLinkedOrder();
      state.existingLookupText = '';
      existInput.value = '';
      closeExistDropdown();
    }
    existInput.disabled = state.attachLater || isPersonaReadOnly;
    showError('');
    resetSubmissionKey();
    renderExistFeedback();
    syncActionUi();
  });

  function confirmPendingAttachSend(info) {
    return new Promise((resolve) => {
      const backdrop = mkEl('div');
      backdrop.setAttribute('data-pending-attach-confirm', 'true');
      backdrop.setAttribute('role', 'dialog');
      backdrop.setAttribute('aria-modal', 'true');
      backdrop.style.position = 'fixed';
      backdrop.style.inset = '0';
      backdrop.style.zIndex = '1200';
      backdrop.style.display = 'flex';
      backdrop.style.alignItems = 'center';
      backdrop.style.justifyContent = 'center';
      backdrop.style.padding = '16px';
      backdrop.style.background = 'rgba(15, 23, 42, 0.45)';
      const box = mkEl('div', 'ops-card');
      box.style.width = '100%';
      box.style.maxWidth = '460px';
      box.style.background = '#FFFFFF';
      box.style.display = 'flex';
      box.style.flexDirection = 'column';
      box.style.gap = '10px';
      box.appendChild(mkEl('h3', 'ops-od-block-title', 'Gửi email NCC (Chờ gắn đơn)'));
      const lines = [
        `Tới: ${info.to}`,
        info.cc.length ? `CC: ${info.cc.join('; ')}` : '',
        `Khách sạn / NCC: ${info.supplierName}`,
        `Khách lưu trú: ${info.guestRepName}`,
        info.stayText ? `Ngày ở: ${info.stayText}` : '',
        info.roomText ? `Phòng: ${info.roomText}` : ''
      ].filter(Boolean);
      for (const ln of lines) box.appendChild(mkEl('div', '', ln));
      box.appendChild(mkEl('div', 'ops-help', 'Không tạo mã TIMESBK. Luồng thư được lưu ở Đơn hàng > Chờ gắn đơn để gắn vào đơn sau.'));
      const acts = mkEl('div');
      acts.style.display = 'flex';
      acts.style.justifyContent = 'flex-end';
      acts.style.gap = '8px';
      const cancelBtn = mkEl('button', 'ops-btn ops-btn-outline ops-btn-sm', 'Hủy');
      cancelBtn.type = 'button';
      const okBtn = mkEl('button', 'ops-btn ops-btn-primary ops-btn-sm', 'Gửi email');
      okBtn.type = 'button';
      okBtn.setAttribute('data-action', 'confirm-pending-attach-send');
      const finish = (val) => {
        if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
        activeConfirmEl = null;
        resolve(val);
      };
      cancelBtn.addEventListener('click', () => finish(false));
      okBtn.addEventListener('click', () => finish(true));
      backdrop.addEventListener('click', (ev) => {
        if (ev.target === backdrop) finish(false);
      });
      acts.append(cancelBtn, okBtn);
      box.appendChild(acts);
      backdrop.appendChild(box);
      (doc.body || hostEl).appendChild(backdrop);
      activeConfirmEl = { el: backdrop, cancel: () => finish(false) };
    });
  }

  async function copyTextToClipboard(text) {
    try {
      const nav = globalThis.navigator;
      if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
        await nav.clipboard.writeText(text);
        return true;
      }
    } catch (_) { /* fall through to legacy copy */ }
    try {
      const ta = doc.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', 'true');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      (doc.body || hostEl).appendChild(ta);
      ta.select();
      const ok = typeof doc.execCommand === 'function' ? doc.execCommand('copy') : false;
      if (ta.parentNode) ta.parentNode.removeChild(ta);
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  function renderSavedSuccess() {
    savedBox.innerHTML = '';
    const sv = state.savedSuccess;
    const isSaved = Boolean(sv);
    savedBox.hidden = !isSaved;
    existField.hidden = isSaved;
    attachLabel.hidden = isSaved;
    if (!isSaved) {
      renderExistFeedback();
      return;
    }
    existFeedback.hidden = true;
    const codeLabel = mkEl('div', 'ops-label', 'Mã nội bộ');
    const codeEl = mkEl('strong', '', sv.orderCode || 'Đã lưu');
    codeEl.setAttribute('data-saved-order-code', 'true');
    codeEl.style.display = 'block';
    codeEl.style.fontSize = '20px';
    codeEl.style.letterSpacing = '0.02em';
    codeEl.style.overflowWrap = 'anywhere';
    const createdDateStr = sv.createdDateVn || state.createdDateVn || '';
    const savedCreatedEl = createdDateStr
      ? mkEl('div', 'ops-help', `Ngày tạo: ${formatQuickDateVi(createdDateStr)}`)
      : null;
    if (savedCreatedEl) savedCreatedEl.setAttribute('data-saved-created-date-vn', 'true');
    const acts = mkEl('div');
    acts.style.display = 'flex';
    acts.style.flexWrap = 'wrap';
    acts.style.gap = '8px';
    acts.style.marginTop = '8px';
    const mkAct = (text, action) => {
      const b = mkEl('button', 'ops-btn ops-btn-outline ops-btn-sm', text);
      b.type = 'button';
      b.setAttribute('data-action', action);
      b.style.minHeight = '44px';
      b.style.flex = '1 1 auto';
      return b;
    };
    const copyBtn = mkAct('Sao chép', 'copy-order-code');
    const qrBtn = mkAct('Tạo QR Tingee', 'open-quick-order-qr');
    const openBtn = mkAct('Mở chi tiết', 'open-saved-order');
    const newBtn = mkAct('Tạo đơn mới', 'new-order');
    newBtn.className = 'ops-btn ops-btn-primary ops-btn-sm';
    const svIsPendingPrice = String(sv.pricingStatus || '').trim().toUpperCase() === 'PENDING_PRICE'
      || sv.totalReceivable === null
      || sv.totalReceivable === undefined
      || (Number(sv.totalReceivable) || 0) <= 0;
    copyBtn.disabled = !sv.orderCode;
    qrBtn.disabled = !sv.orderCode || svIsPendingPrice || (Number(sv.remainingReceivable) || 0) <= 0;
    if (svIsPendingPrice) {
      qrBtn.title = 'Đơn chưa có Tổng phải thu (Chờ giá bán / 0đ) — vui lòng cập nhật giá bán trước khi tạo mã QR';
    }
    openBtn.disabled = !sv.orderCode;
    copyBtn.addEventListener('click', async () => {
      const ok = await copyTextToClipboard(sv.orderCode);
      if (destroyed) return;
      ctx.onToast?.(ok ? `Đã sao chép mã ${sv.orderCode}.` : 'Không sao chép được, vui lòng chép thủ công.', ok ? 'success' : 'warn');
    });
    qrBtn.addEventListener('click', async () => {
      try {
        const { openOrderPaymentQrModal } = await import('../../utils/OpsVietQr.js');
        if (destroyed) return;
        const dataEnv = String(ctx?.bootstrap?.config?.activeDataEnv || 'pilot').toLowerCase();
        const bankAccounts = ctx?.bootstrap?.config?.financeLiveConfig?.bankAccounts
          || ctx?.bootstrap?.financeLiveConfig?.bankAccounts
          || [];
        const rawTotal = sv.totalReceivable === null || sv.totalReceivable === undefined
          ? null
          : Math.max(0, Math.round(Number(sv.totalReceivable) || 0));
        const actualReceived = sv.actualReceived !== undefined && sv.actualReceived !== null
          ? Math.max(0, Math.round(Number(sv.actualReceived) || 0))
          : (rawTotal === null ? 0 : Math.max(0, rawTotal - (Number(sv.remainingReceivable) || 0)));
        openOrderPaymentQrModal({
          order: {
            orderCode: sv.orderCode,
            pricingStatus: sv.pricingStatus || (rawTotal === null ? 'PENDING_PRICE' : ''),
            totalReceivable: rawTotal,
            actualReceived,
            remainingReceivable: rawTotal === null ? 0 : sv.remainingReceivable,
            customerType: state.customerType
          },
          dataEnv,
          bankAccounts,
          allowOverRemaining: false,
          opsClient: ctx.client,
          payerType: state.customerType === 'CTV' ? 'CTV' : 'CUSTOMER',
          touchpoint: 'quick_order',
          doc,
          onToast: ctx.onToast
        });
      } catch (err) {
        ctx.onToast?.(err?.message || 'Không thể mở QR Tingee.', 'error');
      }
    });
    openBtn.addEventListener('click', () => {
      if (typeof ctx.onOpenOrderDetail === 'function') ctx.onOpenOrderDetail(sv.orderCode);
      else if (typeof ctx.navigate === 'function') ctx.navigate('order-detail', { orderCode: sv.orderCode });
    });
    newBtn.addEventListener('click', () => {
      if (typeof hooks.onResetForNewOrder === 'function') {
        hooks.onResetForNewOrder({ orderType: state.orderType, serviceType: state.orderType === 'RETAIL_SERVICE' ? state.serviceType : undefined });
      }
    });
    acts.append(copyBtn, qrBtn, openBtn, newBtn);
    if (savedCreatedEl) savedBox.append(codeLabel, codeEl, savedCreatedEl, acts);
    else savedBox.append(codeLabel, codeEl, acts);
  }

  function showPendingAttachDone(res) {
    pendingDoneBox.innerHTML = '';
    pendingDoneBox.hidden = false;
    const simulated = res?.simulated === true || res?.deliveryMode === 'PILOT_SIMULATED';
    const msg = mkEl('div', '', `${simulated ? 'Đã mô phỏng gửi email (Pilot) và lưu' : 'Đã gửi email tới NCC và lưu'} vào mục "Chờ gắn đơn" trong Đơn hàng. Chưa có mã TIMESBK; khi đơn đã có mã, vào Đơn hàng > Chờ gắn đơn > Gắn vào đơn.`);
    const acts = mkEl('div');
    acts.style.display = 'flex';
    acts.style.flexWrap = 'wrap';
    acts.style.gap = '8px';
    acts.style.marginTop = '8px';
    const openBtn = mkEl('button', 'ops-btn ops-btn-primary ops-btn-sm', 'Mở Chờ gắn đơn');
    openBtn.type = 'button';
    openBtn.setAttribute('data-action', 'open-pending-attach-list');
    openBtn.addEventListener('click', () => {
      if (typeof ctx.navigate === 'function') ctx.navigate('orders', { orderType: 'PENDING_ATTACH' });
      else if (typeof ctx.onNavigate === 'function') ctx.onNavigate('orders', { orderType: 'PENDING_ATTACH' });
    });
    const againBtn = mkEl('button', 'ops-btn ops-btn-outline ops-btn-sm', 'Soạn luồng khác');
    againBtn.type = 'button';
    againBtn.addEventListener('click', () => {
      pendingDoneBox.hidden = true;
      lastPendingSentFp = '';
      resetSubmissionKey();
    });
    acts.append(openBtn, againBtn);
    pendingDoneBox.append(msg, acts);
  }

  // v6.8.41 (T22-M04 v9-01..04): Side-by-side Mã đơn (nếu có) | Mã báo giá (nếu có) + 2-column desktop layout
  const codesPairRow = mkEl('div', 'ops-qv9-grid-2');
  codesPairRow.setAttribute('data-quick-codes-pair', 'true');
  codesPairRow.append(existBox, quoteLookupBox);

  // Automatic conflict & existing-order lookup via lookupOrderOrQuote when both or either code entered
  async function runCombinedOrderQuoteLookup() {
    if (!ctx.client || typeof ctx.client.lookupOrderOrQuote !== 'function') return;
    const ordCode = String(existInput.value || '').trim().toUpperCase();
    const qCode = String(quoteCodeInput.value || '').trim().toUpperCase();
    if (!ordCode && !qCode) return;
    if (ordCode && !ORDER_CODE_RE.test(ordCode) && !qCode) return;
    try {
      const res = await ctx.client.lookupOrderOrQuote({
        ...(ORDER_CODE_RE.test(ordCode) ? { orderCode: ordCode } : {}),
        ...(qCode ? { quoteCode: qCode } : {})
      });
      if (destroyed) return;
      if (res?.alreadyOrdered && res?.existingOrderCode) {
        state.quoteLinkedOrderCode = String(res.existingOrderCode).trim().toUpperCase();
        state.sourceQuoteCode = qCode || state.sourceQuoteCode;
        renderQuoteFeedback();
      }
    } catch (err) {
      if (destroyed) return;
      if (err?.status === 409 || String(err?.code || err?.payload?.error || '') === 'ORDER_QUOTE_CONFLICT') {
        showError(err?.message || 'Mã đơn và mã báo giá mâu thuẫn với nhau. Vui lòng kiểm tra lại.');
      }
    }
  }
  existInput.addEventListener('change', () => { runCombinedOrderQuoteLookup(); });
  quoteCodeInput.addEventListener('change', () => { runCombinedOrderQuoteLookup(); });

  const serviceInfoCard = mkEl('div', 'ops-qv9-card');
  serviceInfoCard.setAttribute('data-qv9-card', 'service-info');
  const serviceInfoHead = mkEl('div', 'ops-qv9-card-head');
  const serviceInfoTitle = mkEl('h2', 'ops-qv9-card-title', 'Thông tin đặt dịch vụ');
  serviceInfoHead.appendChild(serviceInfoTitle);
  serviceInfoCard.append(
    serviceInfoHead,
    codesPairRow,
    custField,
    createCustPanel,
    guestRow,
    phonePartnerRow,
    createPartnerPanel,
    retailTypeField,
    tourGroupRow,
    supDateRow,
    paxInlineRow,
    childAgesField,
    bookingDateField,
    hotelRoomsSection,
    roomQtyRow
  );

  // Right column on Desktop (stacked below on Mobile): Email NCC card + Thanh toán & giá card
  const emailNccCard = mkEl('div', 'ops-qv9-card');
  emailNccCard.setAttribute('data-qv9-card', 'email-supplier');
  const emailNccHead = mkEl('div', 'ops-qv9-card-head');
  const emailNccTitle = mkEl('h2', 'ops-qv9-card-title', state.orderType === 'BOOKING' || state.serviceType === 'hotel' ? 'Email đặt phòng' : 'Email đặt dịch vụ');
  emailNccTitle.setAttribute('data-email-card-title', 'true');
  const urgentLabel = mkEl('label', 'ops-qv9-urgent-pill');
  const urgentCheckbox = doc.createElement('input');
  urgentCheckbox.type = 'checkbox';
  urgentCheckbox.setAttribute('data-field', 'urgent');
  urgentCheckbox.checked = state.urgent === true;
  urgentCheckbox.disabled = isPersonaReadOnly;
  urgentCheckbox.addEventListener('change', () => {
    state.urgent = urgentCheckbox.checked;
    resetSubmissionKey();
  });
  urgentLabel.append(urgentCheckbox, doc.createTextNode('GẤP'));
  emailNccHead.append(emailNccTitle, urgentLabel);
  emailNccCard.append(emailNccHead, emailField, noteField);

  const paymentCard = mkEl('div', 'ops-qv9-card');
  paymentCard.setAttribute('data-qv9-card', 'payment-price');
  const paymentHead = mkEl('div', 'ops-qv9-card-head');
  const paymentTitle = mkEl('h2', 'ops-qv9-card-title', 'Thanh toán & giá');
  paymentHead.appendChild(paymentTitle);
  paymentCard.append(paymentHead, receivableSection);

  const leftCol = mkEl('div', 'ops-qv9-col');
  leftCol.append(serviceInfoCard);
  const rightCol = mkEl('div', 'ops-qv9-col');
  rightCol.append(emailNccCard, paymentCard);

  const detailSection = mkEl('div', 'ops-qv9-layout');
  detailSection.setAttribute('data-quick-detail-section', 'true');
  detailSection.append(leftCol, rightCol);

  form.append(
    pendingDoneBox,
    detailSection,
    divider,
    actionRow,
    footnote
  );

  // v6.8.20 (#7): clear reason banner at the very TOP of the block when the account is in read-only preview mode
  const readOnlyBanner = doc.createElement('div');
  readOnlyBanner.className = 'ops-alert ops-alert-amber';
  readOnlyBanner.setAttribute('data-readonly-banner', 'true');
  readOnlyBanner.setAttribute('role', 'status');
  readOnlyBanner.hidden = !isPersonaReadOnly;
  if (isPersonaReadOnly) {
    const personaKey = String(actor.pilotPersonaActive || '').toLowerCase();
    const personaLabel = personaKey === 'accountant' ? ' Kế toán' : (personaKey === 'founder' ? ' Founder' : '');
    readOnlyBanner.textContent = `Đang ở chế độ xem thử vai trò${personaLabel} (chỉ đọc): tài khoản này không được tạo hay sửa đơn nên nút Lưu đơn và Tạo đơn & soạn email đã bị khóa.`;
  }

  card.append(readOnlyBanner, errorBox, tabsRow, form);
  wrap.append(head, card);
  hostEl.appendChild(wrap);

  function showError(msg) {
    if (!msg) {
      errorBox.hidden = true;
      errorBox.textContent = '';
      return;
    }
    errorBox.hidden = false;
    errorBox.textContent = msg;
  }

  function syncEmailServiceLabels() {
    const isHotel = state.orderType === 'BOOKING' || state.serviceType === 'hotel';
    emailNccTitle.textContent = isHotel ? 'Email đặt phòng' : 'Email đặt dịch vụ';
    emailLabelText.textContent = isHotel ? 'Email đặt phòng (To)' : 'Email đặt dịch vụ (To)';
    supplierCcLabel.textContent = 'CC';
    supplierCcInput.setAttribute('aria-label', isHotel ? 'CC đặt phòng' : 'CC đặt dịch vụ');
    supplierCcInput.placeholder = isHotel
      ? 'CC phía KS (cách nhau dấu ;)'
      : 'CC phía NCC (cách nhau dấu ;)';
  }

  function syncTabUi() {
    const tabMeta = ORDER_TABS.find((t) => t.id === state.orderType) || ORDER_TABS[0];
    eyebrow.textContent = tabMeta.eyebrow;
    for (const [id, btn] of tabButtons.entries()) {
      const active = id === state.orderType;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    retailTypeField.hidden = state.orderType !== 'RETAIL_SERVICE';
    tourGroupRow.hidden = state.orderType !== 'TOUR_GROUP';
    const isBooking = state.orderType === 'BOOKING';
    hotelRoomsSection.hidden = !isBooking;
    nonHotelDescField.hidden = isBooking;
    nonHotelQtyField.hidden = isBooking;
    roomQtyRow.hidden = isBooking;
    roomQtyRow.className = 'ops-grid-2';

    if (isBooking) {
      supLabel.textContent = 'Khách sạn / nhà cung cấp';
      dateLabel.textContent = 'Nhận phòng – Trả phòng';
    } else if (state.orderType === 'TOUR_GROUP') {
      supLabel.textContent = 'Nhà cung cấp chính / Landtour';
      dateLabel.textContent = 'Ngày đi – Ngày về';
      nonHotelDescLabel.textContent = 'Gói / Hạng dịch vụ';
      nonHotelDescInput.placeholder = 'VD: Tour 3N2Đ tiêu chuẩn 4 sao';
    } else {
      supLabel.textContent = 'Nhà cung cấp dịch vụ';
      dateLabel.textContent = state.serviceType === 'flight' ? 'Ngày bay' : 'Ngày sử dụng';
      nonHotelDescLabel.textContent = 'Chi tiết dịch vụ / chặng';
      nonHotelDescInput.placeholder = state.serviceType === 'flight' ? 'VD: HAN – DAD · Khứ hồi' : 'VD: Xe 16 chỗ đón sân bay';
    }
    syncEmailServiceLabels();
    renderHotelRoomLines();
    syncReceivableUi();
  }

  function isSingleDateOrder() {
    return state.orderType === 'RETAIL_SERVICE' && ['flight', 'ticket', 'restaurant'].includes(state.serviceType);
  }

  function currentStayNights() {
    if (isSingleDateOrder()) return 1;
    return Math.max(1, diffCalendarNights(state.checkIn, state.checkOut) || 1);
  }

  function syncRoomLinesNights() {
    const n = currentStayNights();
    for (const ln of state.roomLines) {
      ln.nights = n;
    }
    dateField.setAttribute('data-quick-nights', String(n));
    dateField.setAttribute('data-check-in', state.checkIn || '');
    dateField.setAttribute('data-check-out', state.checkOut || '');
  }

  function mountPicker() {
    if (drpInstance) {
      drpInstance.destroy();
      drpInstance = null;
    }
    dateHost.innerHTML = '';
    const isSingle = isSingleDateOrder();
    drpInstance = mountDateRangePicker(dateHost, {
      doc,
      singleDate: isSingle,
      fromDate: state.checkIn,
      toDate: isSingle ? state.checkIn : state.checkOut,
      onChange: (range) => {
        const nextFrom = String(range?.fromDate || '').trim();
        const nextTo = isSingle ? nextFrom : String(range?.toDate || '').trim();
        state.checkIn = nextFrom;
        state.checkOut = nextTo;
        syncRoomLinesNights();
        resetSubmissionKey();
        renderChildAgesFeedback();
        schedulePriceLookup();
      }
    });
    const synced = drpInstance.getRange();
    if (synced.fromDate) state.checkIn = synced.fromDate;
    state.checkOut = isSingle ? (synced.fromDate || state.checkIn) : (synced.toDate || '');
    syncRoomLinesNights();
  }

  function applySelectedCustomer(c) {
    state.customerId = String(c.customerId || c.id || '');
    const explicitGuestName = String(c.defaultGuestRepName || c.name || '').trim();
    const nextCustType = String(c.customerType || '').toUpperCase() === 'CTV' ? 'CTV' : 'RETAIL';
    const nextCtvName = nextCustType === 'CTV' ? String(c.ctvName || '').trim() : '';

    // Strictly keep Guest Rep separated from CTV name: NEVER auto-fill guestRepName with ctvName
    if (explicitGuestName && explicitGuestName.toLowerCase() !== nextCtvName.toLowerCase()) {
      state.guestRepName = explicitGuestName;
      guestNameInput.value = state.guestRepName;
    } else if (explicitGuestName && !state.guestRepName && nextCustType !== 'CTV') {
      state.guestRepName = explicitGuestName;
      guestNameInput.value = state.guestRepName;
    }

    state.guestPhone = String(c.phone || '');
    state.guestNote = String(c.notes || '');
    state.customerType = nextCustType;
    state.ctvName = nextCtvName;
    state.ctvUid = nextCustType !== 'RETAIL' ? String(c.ctvUid || '') : '';
    state.ctvProfileCode = nextCustType !== 'RETAIL' ? String(c.profileCode || c.customerCode || '') : '';
    state.ctvUnidentified = false;

    const displaySearchName = explicitGuestName || nextCtvName || 'Hồ sơ khách';
    const suffix = state.guestPhone ? ` · ${state.guestPhone}` : ' · Hồ sơ có sẵn';
    custInput.value = `${displaySearchName}${suffix}`;
    phoneInput.value = state.guestPhone;
    custTypeSelect.value = state.customerType;
    ctvInput.value = state.ctvName;
    syncPartnerFieldUi();
    custDropdown.hidden = true;
    resetSubmissionKey();
  }

  function renderCustomerDropdown(list, query) {
    custDropdown.innerHTML = '';
    if (list.length) {
      for (const c of list) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'ops-combo-item';
        const titleEl = doc.createElement('span');
        titleEl.className = 'ops-combo-title';
        titleEl.textContent = c.defaultGuestRepName || c.name || 'Chưa rõ tên';
        const metaEl = doc.createElement('span');
        metaEl.className = 'ops-combo-meta';
        const metaParts = [
          c.phone || 'Chưa có SĐT',
          String(c.customerType || '').toUpperCase() === 'CTV' ? `Cộng tác viên${c.ctvName ? `: ${c.ctvName}` : ''}` : 'Khách lẻ'
        ];
        if (c.notes) metaParts.push(c.notes);
        metaEl.textContent = metaParts.join(' · ');
        btn.append(titleEl, metaEl);
        btn.addEventListener('click', () => applySelectedCustomer(c));
        custDropdown.appendChild(btn);
      }
    } else if (query) {
      const empty = doc.createElement('div');
      empty.className = 'ops-combo-item';
      empty.innerHTML = '<span class="ops-combo-meta">Chưa có hồ sơ khách khớp từ khóa.</span>';
      custDropdown.appendChild(empty);
    }

    const createWrap = doc.createElement('div');
    createWrap.className = 'ops-combo-create';
    const createBtn = doc.createElement('button');
    createBtn.type = 'button';
    createBtn.className = 'ops-combo-create-btn';
    createBtn.textContent = query ? `+ Tạo hồ sơ mới cho "${query}"` : '+ Tạo hồ sơ khách mới tại chỗ';
    createBtn.addEventListener('click', () => {
      custDropdown.hidden = true;
      state.showCreateCustomer = true;
      createCustPanel.hidden = false;
      ccNameInput.value = query || guestNameInput.value.trim();
      ccPhoneInput.value = state.guestPhone;
      ccTypeSelect.value = state.customerType;
      ccCtvInput.hidden = state.customerType !== 'CTV';
      ccCtvInput.value = state.ctvName;
      ccNameInput.focus();
    });
    createWrap.appendChild(createBtn);
    custDropdown.appendChild(createWrap);
    custDropdown.hidden = false;
  }

  async function doCustomerSearch(q) {
    try {
      const res = await ctx.client.searchCustomers(q);
      if (destroyed) return;
      const list = Array.isArray(res?.customers) ? res.customers : (Array.isArray(res?.items) ? res.items : []);
      renderCustomerDropdown(list, q);
    } catch {
      if (!destroyed) renderCustomerDropdown([], q);
    }
  }

  custInput.addEventListener('input', () => {
    const q = custInput.value.trim();
    clearTimeout(customerSearchTimer);
    customerSearchTimer = setTimeout(() => doCustomerSearch(q), 220);
  });

  custInput.addEventListener('focus', () => {
    doCustomerSearch(custInput.value.trim());
  });

  async function ensureSuppliersLoaded() {
    if (suppliersCache.length) return suppliersCache;
    if (!ctx?.client || typeof ctx.client.listSuppliers !== 'function') return suppliersCache;
    try {
      const res = await ctx.client.listSuppliers({ limit: 500 });
      const list = Array.isArray(res?.suppliers) ? res.suppliers : (Array.isArray(res?.items) ? res.items : []);
      suppliersCache = list;
      if (ctx.state) ctx.state.suppliersCache = list;
    } catch {
      suppliersCache = [];
    }
    return suppliersCache;
  }

  const onOutsideClick = (ev) => {
    if (!custField.contains(ev.target)) custDropdown.hidden = true;
    if (!existField.contains(ev.target)) existDropdown.hidden = true;
  };
  doc.addEventListener('click', onOutsideClick);

  async function submitOrder({ openEmailAfter }) {
    if (state.submitting) return;
    showError('');

    const linkMode = getLinkMode();
    if (linkMode === 'A') {
      if (!state.linkedOrder || !state.existingOrderCode) {
        showError('Chưa chọn được đơn có sẵn. Dán lại mã TIMESBK hoặc chọn một đơn trong gợi ý.');
        existInput.focus();
        return;
      }
      const linkedItem = (state.linkedItems || []).find((it) => it.itemId === state.linkedItemId);
      if (!linkedItem) {
        showError('Vui lòng chọn dịch vụ trong đơn để soạn email.');
        return;
      }
      const linkedSt = String(linkedItem.itemStatus || 'draft_unsent');
      const threadMode = linkedSt === 'waiting_supplier' || linkedSt === 'confirmed' || linkedSt === 'completed';
      ctx.onToast(`Mở email cho dịch vụ trong đơn ${state.existingOrderCode}.`, 'info');
      const linkedRawTotal = state.linkedOrder?.totalReceivable;
      const linkedPricingStatus = String(state.linkedOrder?.pricingStatus || '').trim().toUpperCase()
        || (linkedRawTotal === null ? 'PENDING_PRICE' : '');
      const linkedTotalReceivable = linkedPricingStatus === 'PENDING_PRICE' || linkedRawTotal === null
        ? null
        : (linkedRawTotal === undefined ? 0 : Math.max(0, Math.round(Number(linkedRawTotal) || 0)));
      const linkedActualReceived = Math.max(0, Math.round(Number(state.linkedOrder?.actualReceived) || 0));
      const linkedRemainingReceivable = linkedTotalReceivable === null
        ? 0
        : Math.max(0, Math.round(Number(state.linkedOrder?.remainingReceivable ?? (linkedTotalReceivable - linkedActualReceived)) || 0));
      ctx.onOpenEmailPreview({
        orderCode: state.existingOrderCode,
        itemId: linkedItem.itemId,
        items: state.linkedItems,
        itemStatus: linkedSt,
        mode: threadMode ? 'thread' : 'compose',
        urgent: state.urgent,
        customNote: String(linkedItem.supplierNote || '').trim(),
        returnTo: 'order-detail',
        fromQuickOrder: true,
        pendingAttach: false,
        pricingStatus: linkedPricingStatus,
        totalReceivable: linkedTotalReceivable,
        actualReceived: linkedActualReceived,
        remainingReceivable: linkedRemainingReceivable
      });
      return;
    }
    if (linkMode === 'B' && state.existingLookupText) {
      showError(existUi.error || 'Ô "Mã nội bộ đã có" chưa chọn được đơn. Chọn một đơn trong gợi ý hoặc xóa ô này để tạo đơn mới.');
      existInput.focus();
      return;
    }

    const guestRepName = guestNameInput.value.trim();
    const pickerState = supPicker ? supPicker.getState() : { rawText: state.supplierName };
    const supplierName = (pickerState.supplier?.name || pickerState.supplier?.supplierName || pickerState.rawText || state.supplierName || '').trim();
    // v6.8.41 (T22-M04): guestRepName is OPTIONAL on Quick Order so Sales can save & send a room inquiry email!
    if ((state.customerType === 'CTV' || state.customerType === 'AGENCY') && !ctvInput.value.trim() && !state.ctvUnidentified) {
      showError(`Vui lòng chọn hoặc nhập ${formatQuickCustomerTypeLabel(state.customerType)}.`);
      ctvInput.focus();
      return;
    }
    if (!supplierName) {
      showError('Vui lòng chọn hoặc nhập Khách sạn / nhà cung cấp.');
      if (supPicker) supPicker.input.focus();
      return;
    }
    const isSingleDate = isSingleDateOrder();
    if (drpInstance && typeof drpInstance.getRange === 'function') {
      const committed = drpInstance.getRange();
      if (committed.fromDate) state.checkIn = committed.fromDate;
      state.checkOut = isSingleDate ? (committed.fromDate || state.checkIn) : (committed.toDate || '');
    }
    syncRoomLinesNights();
    if (!state.checkIn) {
      showError('Vui lòng chọn ngày nhận phòng / ngày sử dụng.');
      return;
    }
    if (!isSingleDate && (state.serviceType === 'hotel' || state.orderType === 'TOUR_GROUP')) {
      if (!state.checkOut || diffCalendarNights(state.checkIn, state.checkOut) <= 0) {
        showError('Vui lòng chọn ngày trả phòng sau ngày nhận phòng.');
        return;
      }
    }
    if (hasInvalidRoomQty()) {
      showError('Số phòng phải là số nguyên lớn hơn 0. Vui lòng kiểm tra lại ô Số phòng.');
      return;
    }
    if (state.orderType === 'BOOKING') {
      for (const ln of state.roomLines) {
        const bedCheck = validateBedConfigsSum(ln);
        if (!bedCheck.ok) {
          showError(bedCheck.error || 'Tổng phân bổ loại giường chưa khớp tổng số phòng.');
          return;
        }
      }
    }
    const childEval = renderChildAgesFeedback();
    if (state.children > 0 && !childEval.ok) {
      showError(childEval.errors[0] || 'Tuổi bé / Ngày sinh chưa hợp lệ.');
      childAgesInput.focus();
      return;
    }

    // Wait for any pending sell price lookup so the payload carries the final per-night price
    state.submitting = true;
    try {
      await flushPriceLookup();
    } finally {
      state.submitting = false;
    }
    if (destroyed) return;
    if (state.orderType === 'BOOKING') {
      const badSell = state.roomLines.find((ln) => ln.sellInvalid === true);
      if (badSell) {
        showError('Giá bán ở bảng phòng chưa hợp lệ (cần số nguyên VND lớn hơn 0đ). Vui lòng sửa hoặc xóa để hệ thống tự lấy giá.');
        lineSellUi.get(badSell)?.sellInput.focus();
        return;
      }
      const badNet = state.roomLines.find((ln) => ln.netInvalid === true);
      if (badNet) {
        showError('NET / đêm chưa hợp lệ (cần số nguyên VND). Vui lòng sửa hoặc để trống để Chờ NET.');
        lineSellUi.get(badNet)?.netInput.focus();
        return;
      }
    } else if (state.nonHotelSellInvalid) {
      showError('Tổng phải thu không đúng định dạng số nguyên VND.');
      nonHotelSellInput.focus();
      return;
    }
    const receivable = syncReceivableUi();

    const nights = state.serviceType === 'hotel' || state.orderType === 'TOUR_GROUP'
      ? Math.max(1, diffCalendarNights(state.checkIn, state.checkOut) || 1)
      : 1;
    const manualEmail = emailInput.value.trim().toLowerCase();
    const bookingEmailOverride = manualEmail && manualEmail !== state.verifiedSupplierEmail.toLowerCase()
      ? manualEmail
      : '';
    const supplierCc = parseQuickSupplierCc(supplierCcInput.value, manualEmail || state.verifiedSupplierEmail);

    const fp = computeFormFingerprint();
    if (!activeIdempotencyKey || (!state.savedSuccess && activeFingerprint !== fp)) {
      activeIdempotencyKey = generateAttemptIdempotencyKey();
      activeFingerprint = fp;
    }

    const cleanPartnerName = state.customerType !== 'RETAIL'
      ? (state.ctvName.trim() || ctvInput.value.trim())
      : '';

    const normalizedHotelRoomLines = state.serviceType === 'hotel'
      ? state.roomLines.map((ln) => {
        syncQuickLineBedFields(ln);
        const cleanConfigs = normalizeBedConfigsForRoomLine(ln).map((c) => ({
          qty: c.qty,
          bedType: c.bedType,
          extraBed: Boolean(c.extraBed)
        }));
        const hasEb = cleanConfigs.some((c) => c.extraBed === true);
        const ebQty = hasEb
          ? Math.min(20, cleanConfigs.reduce((acc, c) => acc + (c.extraBed ? c.qty : 0), 0))
          : 0;
        const isManual = Boolean(ln.isManualRoom || state.roomOptions.length === 0);
        const meta = lineSellMeta.get(ln);
        const lk = ln.sellSource === 'auto' && meta?.lookup?.ok ? meta.lookup : null;
        const unitNet = ln.unitNet !== null && ln.unitNet !== undefined ? Math.round(Number(ln.unitNet)) : null;
        const sellTotal = getLineSellTotal(ln);
        return {
          roomName: String(ln.roomName || '').trim() || 'Hạng phòng tiêu chuẩn',
          qty: Number(ln.qty),
          nights,
          bedType: cleanConfigs[0]?.bedType || normalizeQuickBedType(ln.bedType),
          bedConfigs: cleanConfigs,
          extraBed: hasEb,
          hasExtraBed: hasEb,
          extraBedQty: ebQty,
          isManualRoom: isManual,
          unitSell: toPositiveVnd(ln.unitSell),
          sellSource: ln.sellSource || '',
          manualSellOverride: ln.manualSellOverride === true,
          sellTotal,
          programTitle: lk ? String(lk.programTitle || '') : '',
          nightlySell: lk ? lk.nights.map((n) => ({ date: n.date, amount: n.amount })) : [],
          unitNet,
          netStatus: unitNet === null ? 'missing' : (unitNet === 0 ? 'zero' : 'set')
        };
      })
      : [];

    const totalRoomsCount = state.serviceType === 'hotel'
      ? sumHotelRooms(normalizedHotelRoomLines)
      : Number(state.roomsCount);

    const roomSummaryText = state.serviceType === 'hotel'
      ? (normalizedHotelRoomLines.map((r) => {
        const hasSplitOrEb = Array.isArray(r.bedConfigs) && (r.bedConfigs.length > 1 || r.bedConfigs.some((c) => c.extraBed));
        const cfgSummary = hasSplitOrEb ? formatBedConfigsSummaryVi(r) : '';
        return cfgSummary ? `${r.roomName} (${cfgSummary})` : r.roomName;
      }).filter(Boolean).join(', ') || 'Tiêu chuẩn')
      : (nonHotelDescInput.value.trim() || supplierName);

    const tempSupplierName = !state.supplierCode
      ? (state.tempSupplierName || supplierName)
      : '';

    const roomSurcharges = state.serviceType === 'hotel'
      ? state.roomLines.flatMap((ln) => (Array.isArray(ln.surcharges) ? ln.surcharges : [])
        .filter((s) => s && (String(s.name || '').trim() || (s.amount !== null && s.amount > 0)))
        .map((s) => ({
          name: String(s.name || 'Phụ thu').trim(),
          amount: s.amount !== null && s.amount !== undefined ? Math.max(0, Math.round(Number(s.amount) || 0)) : 0
        })))
      : [];

    const resolvedReceivableForPayload = receivable.complete && receivable.amount > 0
      ? receivable.amount
      : null;

    const payload = {
      idempotencyKey: activeIdempotencyKey,
      quickSessionIdemKey: state.quickSessionIdemKey,
      ...(state.draftOrderCode ? { draftOrderCode: state.draftOrderCode } : {}),
      orderType: state.orderType,
      bookingIntent: guestRepName ? 'confirm_booking' : 'room_inquiry',
      sourceCtvRequestId: params.sourceCtvRequestId || undefined,
      sourceQuoteCode: state.sourceQuoteCode || undefined,
      sourceQuoteVersion: state.sourceQuoteVersion || undefined,
      quotedClientSellingTotal: state.quotedClientSellingTotal || undefined,
      allowReuseQuoteCode: state.allowReuseQuoteCode === true ? true : undefined,
      customerId: state.partnerCustomerId || state.customerId || undefined,
      customerType: state.customerType,
      guestRepName,
      guestPhone: state.guestPhone,
      payerName: cleanPartnerName,
      guestNote: state.guestNote,
      ctvName: cleanPartnerName,
      ctvUid: state.customerType !== 'RETAIL' ? state.ctvUid : '',
      ctvProfileCode: state.customerType !== 'RETAIL' ? state.ctvProfileCode : '',
      ctvUnidentified: state.ctvUnidentified === true ? true : undefined,
      tourGroupName: state.orderType === 'TOUR_GROUP' ? (state.tourGroupName || guestRepName) : '',
      bookingDate: state.bookingDate,
      totalReceivable: resolvedReceivableForPayload,
      pricingStatus: resolvedReceivableForPayload === null ? 'PENDING_PRICE' : undefined,
      urgent: state.urgent,
      item: {
        serviceType: state.serviceType,
        supplierCode: state.supplierCode,
        facilityId: state.supplierFacilityId || '',
        supplierName,
        tempSupplierName,
        supplierPendingMapping: Boolean(!state.supplierCode && tempSupplierName),
        title: supplierName,
        checkIn: state.checkIn,
        checkOut: state.checkOut || state.checkIn,
        nights,
        adults: state.adults,
        children: state.children,
        childAgesRaw: state.children > 0 ? (childEval.childAgesRaw || '') : '',
        childAgesEntries: state.children > 0 ? (childEval.childAgesEntries || []) : [],
        childAgesText: state.children > 0 ? (childEval.agesCsv || '') : '',
        childAgesPublic: state.children > 0 ? (childEval.childAgesPublic || []) : [],
        infants: state.infants,
        roomsCount: totalRoomsCount,
        roomSummary: roomSummaryText,
        roomManualEntry: state.serviceType === 'hotel' && normalizedHotelRoomLines.some((r) => r.isManualRoom),
        routeLabel: state.orderType === 'TOUR_GROUP' ? state.routeLabel : '',
        verifiedSupplierEmail: state.verifiedSupplierEmail,
        bookingEmailOverride,
        bookingCcOverride: supplierCc,
        supplierCc,
        supplierNote: state.supplierNote.trim(),
        roomLines: normalizedHotelRoomLines,
        surcharges: roomSurcharges
      }
    };

    if (linkMode === 'C') {
      const pendingTo = manualEmail || state.verifiedSupplierEmail;
      if (!pendingTo || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(pendingTo)) {
        showError('Vui lòng nhập email NCC hợp lệ để gửi (Chờ gắn đơn).');
        emailInput.focus();
        return;
      }
      if (lastPendingSentFp && lastPendingSentFp === fp) {
        showError('Luồng này vừa được gửi. Thay đổi thông tin hoặc bấm "Soạn luồng khác" trước khi gửi tiếp.');
        return;
      }
      const stayText = `${fmtIsoVi(state.checkIn)}${state.checkOut && state.checkOut !== state.checkIn ? ` \u2192 ${fmtIsoVi(state.checkOut)}` : ''}`;
      const confirmed = await confirmPendingAttachSend({
        to: pendingTo,
        cc: supplierCc,
        supplierName,
        guestRepName,
        stayText,
        roomText: state.serviceType === 'hotel' ? `${totalRoomsCount} phòng · ${nights} đêm` : ''
      });
      if (!confirmed || destroyed) return;

      state.submitting = true;
      saveOnlyBtn.disabled = true;
      saveAndEmailBtn.disabled = true;
      const prevPendingText = saveAndEmailBtn.textContent;
      saveAndEmailBtn.textContent = 'Đang gửi...';
      try {
        const pendRes = await ctx.client.sendPendingAttachQuickEmail({
          ...payload,
          pendingAttach: true,
          to: pendingTo,
          cc: supplierCc,
          supplierNote: state.supplierNote.trim()
        });
        if (destroyed) return;
        lastPendingSentFp = fp;
        resetSubmissionKey();
        ctx.onToast('Đã gửi email NCC. Luồng được lưu vào mục "Chờ gắn đơn" trong Đơn hàng (chưa có mã TIMESBK).', 'success');
        showPendingAttachDone(pendRes);
      } catch (err) {
        if (!destroyed) showError(err?.message || 'Không thể gửi email (Chờ gắn đơn). Vui lòng thử lại.');
      } finally {
        if (!destroyed) {
          state.submitting = false;
          saveOnlyBtn.disabled = isPersonaReadOnly;
          saveAndEmailBtn.disabled = isPersonaReadOnly;
          saveAndEmailBtn.textContent = prevPendingText;
        }
      }
      return;
    }

    state.submitting = true;
    saveOnlyBtn.disabled = true;
    saveAndEmailBtn.disabled = true;
    const prevSaveText = saveOnlyBtn.textContent;
    const prevEmailText = saveAndEmailBtn.textContent;
    if (openEmailAfter) saveAndEmailBtn.textContent = 'Đang tạo đơn...';
    else saveOnlyBtn.textContent = 'Đang lưu...';

    try {
      const res = await ctx.client.createQuickOrder(payload);
      if (destroyed) return;
      const orderCode = res?.order?.orderCode || res?.orderCode || '';
      const resItems = Array.isArray(res?.items) ? res.items : (Array.isArray(res?.orderItems) ? res.orderItems : (res?.item ? [res.item] : []));
      const itemId = res?.itemId || resItems[0]?.itemId || resItems[0]?.id || 'item_01';
      const savedTotalReceivable = res?.order?.totalReceivable === null || (res?.order?.totalReceivable === undefined && payload.totalReceivable === null)
        ? null
        : Math.max(0, Math.round(Number(res?.order?.totalReceivable ?? payload.totalReceivable) || 0));
      const savedRemainingReceivable = savedTotalReceivable === null
        ? 0
        : Math.max(0, Math.round(Number(res?.order?.remainingReceivable ?? (savedTotalReceivable - (Number(res?.order?.actualReceived) || 0))) || 0));

      // Keep draftOrderCode & idempotencyKey frozen so re-clicking or returning to edit updates THIS order (0 duplicates!)
      if (orderCode) state.draftOrderCode = orderCode;
      const savedCreatedDateVn = extractQuickVnDateIso(res?.order?.createdDateVn || res?.order?.createdAt || '') || getVnTodayIso();
      state.createdDateVn = savedCreatedDateVn;
      if (res?.order?.createdAt) {
        const parsedTs = Date.parse(res.order.createdAt);
        if (Number.isFinite(parsedTs)) state.bookingDateTimeVn = formatQuickVnDateTime(parsedTs);
      }
      const savedPricingStatus = String(res?.order?.pricingStatus || '').trim().toUpperCase()
        || (savedTotalReceivable === null ? 'PENDING_PRICE' : (savedTotalReceivable > 0 ? 'COMPLETE' : ''));
      const savedActualReceived = Math.max(0, Math.round(Number(res?.order?.actualReceived) || 0));
      state.savedSuccess = {
        orderCode,
        idempotencyKey: payload.idempotencyKey,
        totalReceivable: savedTotalReceivable,
        actualReceived: savedActualReceived,
        remainingReceivable: savedRemainingReceivable,
        pricingStatus: savedPricingStatus,
        createdDateVn: savedCreatedDateVn
      };
      syncBookingDateUi();
      renderSavedSuccess();
      if (typeof savedBox.scrollIntoView === 'function') {
        try { savedBox.scrollIntoView({ block: 'nearest' }); } catch (_) { /* ignore */ }
      }

      if (openEmailAfter) {
        ctx.onToast(`Đã tạo đơn ${orderCode}. Mở bản xem trước email.`, 'success');
        ctx.onOpenEmailPreview({
          orderCode,
          itemId,
          items: resItems,
          urgent: state.urgent,
          customNote: state.supplierNote.trim(),
          returnTo: 'order-detail',
          fromQuickOrder: true,
          pendingAttach: false,
          pricingStatus: savedPricingStatus,
          totalReceivable: savedTotalReceivable,
          actualReceived: savedActualReceived,
          remainingReceivable: savedRemainingReceivable
        });
      } else {
        ctx.onToast(`Đã lưu đơn ${orderCode} (Chưa gửi email).`, 'success');
      }
    } catch (err) {
      if (!destroyed) {
        const errCode = String(err?.code || err?.payload?.error || '');
        if (err?.status === 409 || errCode === 'QUOTE_CODE_ALREADY_ORDERED') {
          state.quoteLinkedOrderCode = String(err?.payload?.existingOrderCode || state.quoteLinkedOrderCode || '').trim().toUpperCase();
          renderQuoteFeedback();
        }
        showError(err?.message || 'Không thể lưu đơn. Vui lòng thử lại.');
      }
    } finally {
      if (!destroyed) {
        state.submitting = false;
        saveOnlyBtn.textContent = prevSaveText;
        saveAndEmailBtn.textContent = prevEmailText;
        syncActionUi();
      }
    }
  }

  if (isPersonaReadOnly) {
    saveOnlyBtn.disabled = true;
    saveAndEmailBtn.disabled = true;
    footnote.textContent = 'Đang ở chế độ xem thử vai trò (chỉ đọc) — không thể tạo đơn mới.';
    footnote.hidden = false;
  }

  saveOnlyBtn.addEventListener('click', () => {
    if (isPersonaReadOnly) return;
    submitOrder({ openEmailAfter: false });
  });
  saveAndEmailBtn.addEventListener('click', () => {
    if (isPersonaReadOnly) return;
    submitOrder({ openEmailAfter: true });
  });

  syncTabUi();
  renderQuoteFeedback();
  existInput.disabled = state.attachLater || isPersonaReadOnly;
  attachCheck.disabled = isPersonaReadOnly;
  renderExistFeedback();
  syncActionUi();
  if (state.existingLookupText && !state.attachLater) runExistSearch(state.existingLookupText);
  loadHotelRoomTypes(state.selectedSupplier, { clearStale: false });
  mountPicker();
  schedulePriceLookup({ immediate: true });
  ensureSuppliersLoaded();
  if (typeof ctx.ensureCatalogHotelsLoaded === 'function') {
    Promise.resolve(ctx.ensureCatalogHotelsLoaded()).then(() => {
      if (!destroyed && state.selectedSupplier && state.roomOptions.length === 0) {
        loadHotelRoomTypes(state.selectedSupplier, { clearStale: false });
      }
      if (!destroyed) schedulePriceLookup();
    }).catch(() => null);
  }

  return () => {
    destroyed = true;
    clearTimeout(customerSearchTimer);
    clearTimeout(partnerSearchTimer);
    clearTimeout(existSearchTimer);
    clearTimeout(priceTimer);
    priceSeq.invalidate();
    if (activeConfirmEl) activeConfirmEl.cancel();
    doc.removeEventListener('click', onOutsideClick);
    if (supPicker) {
      try { supPicker.destroy(); } catch (_) {}
      supPicker = null;
    }
    if (drpInstance) {
      drpInstance.destroy();
      drpInstance = null;
    }
  };
}
