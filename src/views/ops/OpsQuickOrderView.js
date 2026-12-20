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
 * - Single compact "Tuoi be" input (placeholder "VD: 0,4") shown ONLY when children > 0; empty stays "" (never "0"), separate from infants
 * - Stable idempotencyKey per form submission attempt (prevents double-submit on rapid double-click)
 * - Single-box DateRangePicker for Check-in - Check-out
 * - Pink #Note box + 2 buttons: "Luu don" & "Tao don & soan email" + "Chua gui email o buoc nay."
 */
import { mountDateRangePicker, diffCalendarNights } from '../../utils/DateRangePicker.js';
import {
  resolveHotelRoomTypeOptions,
  normalizeChildAgesText,
  formatChildAgesForEmail
} from '../../utils/OpsClient.js';
import {
  mountOpsSupplierPicker,
  extractVerifiedSupplierEmails
} from '../../utils/OpsSupplierPicker.js';
import { bindVndMoneyInput, parseStrictVndInput } from '../../utils/CurrencyMarkupInput.js';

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
  { value: '', label: 'Chưa chọn' },
  { value: 'twin', label: 'Twin' },
  { value: 'double', label: 'Double' }
];

const MANUAL_ROOM_OPTION_VAL = '__manual__';
const MANDATORY_COMPANY_CC = Object.freeze([
  'founder@timestravel.vn',
  'agm.timestravel@gmail.com',
  'dieuhanh.timestravel@gmail.com'
]);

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
  if (head.querySelector('link[data-tt-ops-css="ops-suppliers-commit"]') || head.querySelector('link[href="./assets/ops-suppliers-commit.css"]')) {
    return;
  }
  const link = doc.createElement('link');
  link.rel = 'stylesheet';
  link.href = './assets/ops-suppliers-commit.css';
  link.setAttribute('data-tt-ops-css', 'ops-suppliers-commit');
  head.appendChild(link);
}

function todayIsoPlus(days = 1) {
  const dt = new Date();
  dt.setDate(dt.getDate() + days);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function makeRoomLine(init = {}) {
  const hasExtra = init.hasExtraBed === true || Number(init.extraBedQty || 0) > 0;
  return {
    roomName: String(init.roomName || ''),
    qty: Math.max(1, Math.floor(Number(init.qty) || 1)),
    nights: Math.max(1, Math.floor(Number(init.nights) || 1)),
    bedType: ['twin', 'double'].includes(String(init.bedType || '').toLowerCase())
      ? String(init.bedType).toLowerCase()
      : '',
    hasExtraBed: hasExtra,
    extraBedQty: hasExtra ? Math.max(1, Math.min(20, Math.floor(Number(init.extraBedQty) || 1))) : 0,
    isManualRoom: init.isManualRoom === true,
    manualRoomReason: String(init.manualRoomReason || '')
  };
}

function sumHotelRooms(roomLines, fallback = 1) {
  if (!Array.isArray(roomLines) || !roomLines.length) return Math.max(1, Number(fallback) || 1);
  return Math.max(1, roomLines.reduce((s, ln) => s + Math.max(1, Number(ln?.qty) || 1), 0));
}

function formatQtySummary(state) {
  const parts = [];
  if (state.orderType === 'BOOKING') {
    parts.push(`${sumHotelRooms(state.roomLines, state.roomsCount)} phòng`);
  } else if (state.roomsCount > 1) {
    parts.push(`${state.roomsCount} đơn vị`);
  }
  if (state.adults > 0) parts.push(`${state.adults} người lớn`);
  if (state.children > 0) parts.push(`${state.children} trẻ em`);
  if (state.infants > 0) parts.push(`${state.infants} em bé`);
  return parts.join(' · ') || '1 phòng · 2 người lớn';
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
  const doc = ctx.doc || hostEl.ownerDocument || document;
  ensureCommitStylesheet(doc);
  hostEl.innerHTML = '';

  const initOrderType = normalizeOrderTypeInput(params.orderType);
  const initServiceType = initOrderType === 'BOOKING'
    ? 'hotel'
    : (initOrderType === 'TOUR_GROUP' ? 'landtour' : (params.serviceType || 'flight'));

  const initRoomLines = Array.isArray(params.roomLines) && params.roomLines.length
    ? params.roomLines.map((rl) => makeRoomLine(rl))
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
    customerType: String(params.customerType || '').toUpperCase() === 'CTV' ? 'CTV' : 'RETAIL',
    ctvName: String(params.ctvName || ''),
    ctvUid: String(params.ctvUid || ''),
    supplierCode: String(params.supplierCode || params.supplier?.supplierCode || ''),
    supplierFacilityId: String(params.facilityId || params.hotelId || params.supplier?.facilityId || params.supplier?.hotelId || ''),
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
    roomOptions: [],
    roomOptionsLoading: false,
    routeLabel: String(params.routeLabel || ''),
    tourGroupName: String(params.tourGroupName || ''),
    roomsCount: initOrderType === 'BOOKING' ? sumHotelRooms(initRoomLines, params.roomsCount) : Math.max(1, Number(params.roomsCount) || 1),
    adults: Math.max(1, Number(params.adults) || 2),
    children: Math.max(0, Number(params.children) || 0),
    childAgesText: normalizeChildAgesText(params.childAgesText ?? params.childAges ?? ''),
    infants: Math.max(0, Number(params.infants) || 0),
    supplierNote: String(params.supplierNote || ''),
    totalReceivable: Number(params.totalReceivable) || 0,
    existingOrderCode: String(params.existingOrderCode || ''),
    urgent: params.urgent === true,
    submitting: false,
    showCreateCustomer: false,
    showQtyPopover: false,
    showExtraOptions: Boolean(params.totalReceivable || params.existingOrderCode || params.guestPhone || params.payerName)
  };

  let suppliersCache = Array.isArray(ctx.state?.suppliersCache) ? ctx.state.suppliersCache : [];
  let drpInstance = null;
  let supPicker = null;
  let customerSearchTimer = null;
  let destroyed = false;
  let activeIdempotencyKey = '';
  let activeFingerprint = '';
  let roomLoadSeq = 0;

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
      state.childAgesText,
      state.infants,
      emailInput.value.trim().toLowerCase(),
      supplierCcInput.value.trim().toLowerCase(),
      state.supplierNote.trim(),
      state.totalReceivable,
      state.existingOrderCode,
      state.urgent
    ]);
  }

  const wrap = doc.createElement('div');
  wrap.className = 'ops-narrow-wrap';

  const head = doc.createElement('div');
  head.style.marginBottom = '14px';
  const eyebrow = doc.createElement('p');
  eyebrow.className = 'ops-eyebrow';
  const title = doc.createElement('h1');
  title.className = 'ops-page-title';
  title.textContent = 'Tạo đơn nhanh';
  const sub = doc.createElement('p');
  sub.className = 'ops-page-sub';
  sub.textContent = 'Tạo trực tiếp, không cần qua báo giá.';
  head.append(eyebrow, title, sub);

  const card = doc.createElement('div');
  card.className = 'ops-card';

  const errorBox = doc.createElement('div');
  errorBox.className = 'ops-alert ops-alert-red';
  errorBox.hidden = true;

  // 3 Tabs: Booking | Dich vu le | Tour
  const tabsRow = doc.createElement('div');
  tabsRow.className = 'ops-tabs';
  tabsRow.setAttribute('role', 'tablist');
  const tabButtons = new Map();
  for (const t of ORDER_TABS) {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'ops-tab-btn';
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
  guestNameLabel.textContent = 'Tên khách đại diện lưu trú';
  const guestNameInput = doc.createElement('input');
  guestNameInput.type = 'text';
  guestNameInput.className = 'ops-input';
  guestNameInput.setAttribute('data-field', 'guestRepName');
  guestNameInput.placeholder = 'VD: Nguyễn Minh Anh (người trực tiếp lưu trú)';
  guestNameInput.value = state.guestRepName;
  guestNameInput.required = true;
  guestNameInput.addEventListener('input', () => {
    state.guestRepName = guestNameInput.value;
    resetSubmissionKey();
  });
  const guestSepHint = doc.createElement('p');
  guestSepHint.className = 'ops-guest-sep-hint';
  guestSepHint.textContent = 'Tách biệt với CTV hoặc người thanh toán; dùng trực tiếp để gửi booking cho KS.';
  guestNameField.append(guestNameLabel, guestNameInput, guestSepHint);

  const custTypeField = doc.createElement('div');
  custTypeField.className = 'ops-field';
  const custTypeLabel = doc.createElement('label');
  custTypeLabel.className = 'ops-label';
  custTypeLabel.textContent = 'Loại khách';
  const custTypeSelect = doc.createElement('select');
  custTypeSelect.className = 'ops-select';
  custTypeSelect.innerHTML = '<option value="RETAIL">Khách lẻ</option><option value="CTV">Cộng tác viên</option>';
  custTypeSelect.value = state.customerType;
  custTypeField.append(custTypeLabel, custTypeSelect);

  guestRow.append(guestNameField, custTypeField);

  // Ten cong tac vien — STRICTLY only visible when customerType === 'CTV', NEVER overwrites guestRepName
  const ctvField = doc.createElement('div');
  ctvField.className = 'ops-field';
  ctvField.hidden = state.customerType !== 'CTV';
  const ctvLabel = doc.createElement('label');
  ctvLabel.className = 'ops-label';
  ctvLabel.textContent = 'Tên cộng tác viên (tách riêng khách lưu trú)';
  const ctvInput = doc.createElement('input');
  ctvInput.type = 'text';
  ctvInput.className = 'ops-input';
  ctvInput.setAttribute('data-field', 'ctvName');
  ctvInput.placeholder = 'Nhập tên cộng tác viên (không ghi đè tên khách lưu trú)';
  ctvInput.value = state.ctvName;
  ctvInput.addEventListener('input', () => {
    state.ctvName = ctvInput.value;
    resetSubmissionKey();
  });
  ctvField.append(ctvLabel, ctvInput);

  custTypeSelect.addEventListener('change', () => {
    state.customerType = custTypeSelect.value === 'CTV' ? 'CTV' : 'RETAIL';
    ctvField.hidden = state.customerType !== 'CTV';
    if (state.customerType !== 'CTV') {
      state.ctvName = '';
      state.ctvUid = '';
      ctvInput.value = '';
    }
    resetSubmissionKey();
  });

  // Retail service type selector (only shown for RETAIL_SERVICE tab)
  const retailTypeField = doc.createElement('div');
  retailTypeField.className = 'ops-field';
  retailTypeField.hidden = state.orderType !== 'RETAIL_SERVICE';
  const retailTypeLabel = doc.createElement('label');
  retailTypeLabel.className = 'ops-label';
  retailTypeLabel.textContent = 'Loại dịch vụ lẻ';
  const retailTypeSelect = doc.createElement('select');
  retailTypeSelect.className = 'ops-select';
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

  // Qty trigger & popover
  const qtyField = doc.createElement('div');
  qtyField.className = 'ops-field';
  const qtyLabel = doc.createElement('label');
  qtyLabel.className = 'ops-label';
  qtyLabel.textContent = 'Số lượng khách';
  const qtyTrigger = doc.createElement('button');
  qtyTrigger.type = 'button';
  qtyTrigger.className = 'ops-qty-trigger';
  const qtyTextSpan = doc.createElement('span');
  qtyTextSpan.textContent = formatQtySummary(state);
  const qtyCaret = doc.createElement('span');
  qtyCaret.style.fontSize = '11px';
  qtyCaret.style.color = '#6B7280';
  qtyCaret.textContent = 'Chỉnh';
  qtyTrigger.append(qtyTextSpan, qtyCaret);

  const qtyPopover = doc.createElement('div');
  qtyPopover.className = 'ops-qty-popover';
  qtyPopover.hidden = true;

  let roomsCountInputRef = null;
  function makeQtyBox(labelText, key, minVal) {
    const box = doc.createElement('div');
    box.className = 'ops-field';
    const l = doc.createElement('label');
    l.className = 'ops-label';
    l.textContent = labelText;
    const inp = doc.createElement('input');
    inp.type = 'number';
    inp.min = String(minVal);
    inp.max = '999';
    inp.className = 'ops-input';
    inp.setAttribute('data-qty-field', key);
    inp.value = String(state[key]);
    inp.addEventListener('input', () => {
      const v = Math.max(minVal, Math.floor(Number(inp.value) || 0));
      state[key] = v;
      if (key === 'roomsCount' && state.orderType === 'BOOKING' && state.roomLines.length === 1) {
        state.roomLines[0].qty = Math.max(1, v);
        renderHotelRoomLines();
      }
      if (key === 'children') {
        syncChildAgesVisibility();
      }
      qtyTextSpan.textContent = formatQtySummary(state);
      resetSubmissionKey();
    });
    if (key === 'roomsCount') roomsCountInputRef = inp;
    box.append(l, inp);
    return box;
  }

  qtyPopover.append(
    makeQtyBox('Số phòng / đơn vị', 'roomsCount', 1),
    makeQtyBox('Người lớn', 'adults', 1),
    makeQtyBox('Trẻ em', 'children', 0),
    makeQtyBox('Em bé', 'infants', 0)
  );

  qtyTrigger.addEventListener('click', () => {
    state.showQtyPopover = !state.showQtyPopover;
    qtyPopover.hidden = !state.showQtyPopover;
  });

  qtyField.append(qtyLabel, qtyTrigger);

  // Single compact "Tuoi be" input (#2) — strictly 1 field, visible ONLY when state.children > 0, empty stays ""
  const childAgesField = doc.createElement('div');
  childAgesField.className = 'ops-field';
  childAgesField.setAttribute('data-child-ages-box', 'true');
  childAgesField.hidden = !(state.children > 0);
  const childAgesLabel = doc.createElement('label');
  childAgesLabel.className = 'ops-label';
  childAgesLabel.textContent = 'Tuổi bé (không bắt buộc)';
  const childAgesInput = doc.createElement('input');
  childAgesInput.type = 'text';
  childAgesInput.className = 'ops-input';
  childAgesInput.setAttribute('data-field', 'childAgesText');
  childAgesInput.placeholder = 'VD: 0,4';
  childAgesInput.value = state.childAgesText;
  const childAgesHint = doc.createElement('p');
  childAgesHint.className = 'ops-help';

  function updateChildAgesHint() {
    const raw = childAgesInput.value.trim();
    if (!raw) {
      childAgesHint.textContent = 'Nhập cách nhau dấu phẩy (0 = dưới 1 tuổi). Để trống nếu chưa rõ; tách biệt với Em bé.';
      return;
    }
    const formatted = formatChildAgesForEmail(raw);
    childAgesHint.textContent = formatted
      ? `Hiển thị trên email: ${formatted}`
      : 'Nhập số tuổi từ 0 đến 17, cách nhau bằng dấu phẩy (VD: 0,4).';
  }

  function syncChildAgesVisibility() {
    const hasChildren = state.children > 0;
    childAgesField.hidden = !hasChildren;
    updateChildAgesHint();
  }

  childAgesInput.addEventListener('input', () => {
    const raw = childAgesInput.value.trim();
    state.childAgesText = raw ? normalizeChildAgesText(raw) : '';
    updateChildAgesHint();
    resetSubmissionKey();
  });
  childAgesInput.addEventListener('blur', () => {
    const raw = childAgesInput.value.trim();
    const norm = raw ? normalizeChildAgesText(raw) : '';
    state.childAgesText = norm;
    childAgesInput.value = norm;
    updateChildAgesHint();
  });
  childAgesField.append(childAgesLabel, childAgesInput, childAgesHint);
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
  hotelRoomsLabel.textContent = 'Hạng phòng';
  const hotelRoomsStatus = doc.createElement('span');
  hotelRoomsStatus.className = 'ops-help';
  hotelRoomsStatus.style.fontWeight = '600';
  hotelRoomsLabelWrap.append(hotelRoomsLabel, hotelRoomsStatus);

  const addRoomLineBtn = doc.createElement('button');
  addRoomLineBtn.type = 'button';
  addRoomLineBtn.className = 'ops-room-mode-btn';
  addRoomLineBtn.setAttribute('data-quick-action', 'add-room-line');
  addRoomLineBtn.textContent = '+ Thêm hạng phòng';
  addRoomLineBtn.addEventListener('click', () => {
    const defaultManual = state.roomOptions.length === 0 && Boolean(state.supplierCode || state.supplierName.trim());
    state.roomLines.push(makeRoomLine({ isManualRoom: defaultManual, nights: currentStayNights() }));
    state.roomsCount = sumHotelRooms(state.roomLines, 1);
    if (roomsCountInputRef) roomsCountInputRef.value = String(state.roomsCount);
    qtyTextSpan.textContent = formatQtySummary(state);
    renderHotelRoomLines();
    resetSubmissionKey();
  });

  hotelRoomsHead.append(hotelRoomsLabelWrap, addRoomLineBtn);

  const hotelRoomsList = doc.createElement('div');
  hotelRoomsList.style.display = 'flex';
  hotelRoomsList.style.flexDirection = 'column';
  hotelRoomsList.style.gap = '10px';
  hotelRoomsSection.append(hotelRoomsHead, hotelRoomsList);

  function renderHotelRoomLines() {
    hotelRoomsList.innerHTML = '';
    if (state.orderType !== 'BOOKING') {
      hotelRoomsSection.hidden = true;
      return;
    }
    hotelRoomsSection.hidden = false;

    const options = Array.isArray(state.roomOptions) ? state.roomOptions : [];
    const hasHotelInput = Boolean(state.supplierCode || state.supplierName.trim());
    if (state.roomOptionsLoading) {
      hotelRoomsStatus.textContent = 'Đang nạp hạng phòng từ bảng giá...';
      hotelRoomsStatus.style.color = '#6B7280';
    } else if (options.length > 0) {
      hotelRoomsStatus.textContent = `${options.length} hạng phòng từ bảng giá`;
      hotelRoomsStatus.style.color = '#047857';
    } else if (hasHotelInput) {
      hotelRoomsStatus.textContent = 'Chưa có hạng phòng trong bảng giá — nhập tay';
      hotelRoomsStatus.style.color = '#B45309';
    } else {
      hotelRoomsStatus.textContent = '';
    }

    if (!state.roomLines.length) {
      state.roomLines.push(makeRoomLine({}));
    }

    state.roomLines.forEach((line, idx) => {
      const box = doc.createElement('div');
      box.className = 'ops-inline-panel';
      box.setAttribute('data-quick-room-line', String(idx));
      box.style.padding = '10px 12px';
      box.style.gap = '8px';

      const topRow = doc.createElement('div');
      topRow.style.display = 'flex';
      topRow.style.alignItems = 'center';
      topRow.style.justifyContent = 'space-between';
      topRow.style.gap = '8px';

      const leftMeta = doc.createElement('div');
      leftMeta.style.display = 'inline-flex';
      leftMeta.style.alignItems = 'center';
      leftMeta.style.gap = '6px';

      const lineTitle = doc.createElement('span');
      lineTitle.style.fontSize = '12px';
      lineTitle.style.fontWeight = '700';
      lineTitle.style.color = '#374151';
      lineTitle.textContent = state.roomLines.length > 1 ? `Dòng phòng #${idx + 1}` : 'Chi tiết hạng phòng';
      leftMeta.appendChild(lineTitle);

      const useManualUi = line.isManualRoom || options.length === 0;
      if (useManualUi && (line.isManualRoom || (hasHotelInput && options.length === 0))) {
        const manualBadge = doc.createElement('span');
        manualBadge.className = 'ops-manual-badge';
        manualBadge.setAttribute('data-manual-room-badge', 'true');
        manualBadge.textContent = 'Nhập tay';
        leftMeta.appendChild(manualBadge);
      }

      const rightMeta = doc.createElement('div');
      rightMeta.style.display = 'inline-flex';
      rightMeta.style.alignItems = 'center';
      rightMeta.style.gap = '6px';

      if (options.length > 0 && line.isManualRoom) {
        const backCatalogBtn = doc.createElement('button');
        backCatalogBtn.type = 'button';
        backCatalogBtn.className = 'ops-room-mode-btn';
        backCatalogBtn.textContent = 'Chọn theo KS';
        backCatalogBtn.addEventListener('click', () => {
          line.isManualRoom = false;
          line.manualRoomReason = '';
          const curFold = line.roomName.trim().toLowerCase();
          if (!options.some((o) => o.trim().toLowerCase() === curFold)) {
            line.roomName = '';
          }
          state.roomName = state.roomLines[0]?.roomName || '';
          renderHotelRoomLines();
          resetSubmissionKey();
        });
        rightMeta.appendChild(backCatalogBtn);
      }

      if (state.roomLines.length > 1) {
        const delBtn = doc.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'ops-back-link';
        delBtn.style.color = '#B91C1C';
        delBtn.textContent = 'Xóa dòng';
        delBtn.addEventListener('click', () => {
          state.roomLines.splice(idx, 1);
          state.roomName = state.roomLines[0]?.roomName || '';
          state.roomsCount = sumHotelRooms(state.roomLines, 1);
          if (roomsCountInputRef) roomsCountInputRef.value = String(state.roomsCount);
          qtyTextSpan.textContent = formatQtySummary(state);
          renderHotelRoomLines();
          resetSubmissionKey();
        });
        rightMeta.appendChild(delBtn);
      }

      topRow.append(leftMeta, rightMeta);
      box.appendChild(topRow);

      // Room selector OR manual room + reason
      if (options.length > 0 && !line.isManualRoom) {
        const roomSelect = doc.createElement('select');
        roomSelect.className = 'ops-select';
        roomSelect.setAttribute('data-field', 'roomTypeSelect');
        roomSelect.setAttribute('aria-label', 'Chọn hạng phòng theo khách sạn');

        const emptyOpt = doc.createElement('option');
        emptyOpt.value = '';
        emptyOpt.textContent = '-- Chọn hạng phòng của khách sạn --';
        roomSelect.appendChild(emptyOpt);

        const curFold = line.roomName.trim().toLowerCase();
        let matchedVal = '';
        for (const optName of options) {
          const o = doc.createElement('option');
          o.value = optName;
          o.textContent = optName;
          if (curFold && optName.trim().toLowerCase() === curFold) {
            o.selected = true;
            matchedVal = optName;
          }
          roomSelect.appendChild(o);
        }

        const manualOpt = doc.createElement('option');
        manualOpt.value = MANUAL_ROOM_OPTION_VAL;
        manualOpt.textContent = 'Nhập tay hạng phòng khác...';
        roomSelect.appendChild(manualOpt);

        roomSelect.value = matchedVal;
        roomSelect.addEventListener('change', () => {
          const val = roomSelect.value;
          if (val === MANUAL_ROOM_OPTION_VAL) {
            line.isManualRoom = true;
            line.roomName = '';
            state.roomName = state.roomLines[0]?.roomName || '';
            renderHotelRoomLines();
          } else {
            line.isManualRoom = false;
            line.manualRoomReason = '';
            line.roomName = val;
            state.roomName = state.roomLines[0]?.roomName || '';
          }
          resetSubmissionKey();
        });
        box.appendChild(roomSelect);
      } else {
        const roomInput = doc.createElement('input');
        roomInput.type = 'text';
        roomInput.className = 'ops-input';
        roomInput.setAttribute('data-field', 'roomName');
        roomInput.placeholder = 'VD: Deluxe Ocean View';
        roomInput.value = line.roomName;
        roomInput.addEventListener('input', () => {
          line.roomName = roomInput.value;
          state.roomName = state.roomLines[0]?.roomName || '';
          resetSubmissionKey();
        });
        box.appendChild(roomInput);

        if (line.isManualRoom || (hasHotelInput && options.length === 0)) {
          const reasonInput = doc.createElement('input');
          reasonInput.type = 'text';
          reasonInput.className = 'ops-input';
          reasonInput.setAttribute('data-field', 'manualRoomReason');
          reasonInput.placeholder = 'Lý do nhập tay hạng phòng (VD: Hạng mới chưa có trên bảng giá)';
          reasonInput.value = line.manualRoomReason || '';
          reasonInput.addEventListener('input', () => {
            line.manualRoomReason = reasonInput.value;
            resetSubmissionKey();
          });
          box.appendChild(reasonInput);
        }
      }

      // Controls grid: So phong | Loai giuong (Chua chon / Twin / Double) | Giuong phu (Khong them / Co + qty)
      const ctrlGrid = doc.createElement('div');
      ctrlGrid.className = 'ops-grid-3';

      // So phong
      const qtyCol = doc.createElement('div');
      qtyCol.className = 'ops-field';
      const qtyColLbl = doc.createElement('label');
      qtyColLbl.className = 'ops-label';
      qtyColLbl.textContent = 'Số phòng';
      const qtyColInp = doc.createElement('input');
      qtyColInp.type = 'number';
      qtyColInp.min = '1';
      qtyColInp.max = '99';
      qtyColInp.className = 'ops-input';
      qtyColInp.setAttribute('data-field', 'roomQty');
      qtyColInp.value = String(line.qty);
      qtyColInp.addEventListener('input', () => {
        line.qty = Math.max(1, Math.floor(Number(qtyColInp.value) || 1));
        state.roomsCount = sumHotelRooms(state.roomLines, 1);
        if (roomsCountInputRef) roomsCountInputRef.value = String(state.roomsCount);
        qtyTextSpan.textContent = formatQtySummary(state);
        resetSubmissionKey();
      });
      qtyCol.append(qtyColLbl, qtyColInp);

      // Loai giuong
      const bedCol = doc.createElement('div');
      bedCol.className = 'ops-field';
      const bedLbl = doc.createElement('label');
      bedLbl.className = 'ops-label';
      bedLbl.textContent = 'Loại giường';
      const bedSel = doc.createElement('select');
      bedSel.className = 'ops-select';
      bedSel.setAttribute('data-field', 'bedType');
      for (const optDef of BED_TYPE_OPTIONS) {
        const o = doc.createElement('option');
        o.value = optDef.value;
        o.textContent = optDef.label;
        bedSel.appendChild(o);
      }
      bedSel.value = line.bedType || '';
      bedSel.addEventListener('change', () => {
        line.bedType = bedSel.value;
        resetSubmissionKey();
      });
      bedCol.append(bedLbl, bedSel);

      // Giuong phu
      const ebCol = doc.createElement('div');
      ebCol.className = 'ops-field';
      const ebLbl = doc.createElement('label');
      ebLbl.className = 'ops-label';
      ebLbl.textContent = 'Giường phụ';
      const ebSel = doc.createElement('select');
      ebSel.className = 'ops-select';
      ebSel.setAttribute('data-field', 'hasExtraBed');
      ebSel.innerHTML = '<option value="no">Không thêm</option><option value="yes">Có</option>';
      ebSel.value = line.hasExtraBed ? 'yes' : 'no';
      ebCol.append(ebLbl, ebSel);

      ctrlGrid.append(qtyCol, bedCol, ebCol);
      box.appendChild(ctrlGrid);

      // Extra bed qty (ONLY shown when hasExtraBed === true)
      const ebQtyWrap = doc.createElement('div');
      ebQtyWrap.className = 'ops-field';
      ebQtyWrap.style.maxWidth = '180px';
      ebQtyWrap.hidden = !line.hasExtraBed;
      const ebQtyLbl = doc.createElement('label');
      ebQtyLbl.className = 'ops-label';
      ebQtyLbl.textContent = 'Số lượng giường phụ';
      const ebQtyInp = doc.createElement('input');
      ebQtyInp.type = 'number';
      ebQtyInp.min = '1';
      ebQtyInp.max = '20';
      ebQtyInp.className = 'ops-input';
      ebQtyInp.setAttribute('data-field', 'extraBedQty');
      ebQtyInp.value = String(line.extraBedQty || 1);
      ebQtyInp.addEventListener('input', () => {
        line.extraBedQty = Math.max(1, Math.min(20, Math.floor(Number(ebQtyInp.value) || 1)));
        resetSubmissionKey();
      });
      ebQtyWrap.append(ebQtyLbl, ebQtyInp);
      box.appendChild(ebQtyWrap);

      ebSel.addEventListener('change', () => {
        const yes = ebSel.value === 'yes';
        line.hasExtraBed = yes;
        line.extraBedQty = yes ? Math.max(1, Number(ebQtyInp.value) || 1) : 0;
        ebQtyInp.value = String(line.extraBedQty || 1);
        ebQtyWrap.hidden = !yes;
        resetSubmissionKey();
      });

      hotelRoomsList.appendChild(box);
    });
  }

  async function loadHotelRoomTypes(supplierObj, { clearStale = false } = {}) {
    if (state.orderType !== 'BOOKING') {
      state.roomOptions = [];
      state.roomOptionsLoading = false;
      renderHotelRoomLines();
      return;
    }

    const supForLookup = supplierObj && typeof supplierObj === 'object'
      ? supplierObj
      : {
        supplierCode: state.supplierCode,
        facilityId: state.supplierFacilityId,
        supplierName: state.supplierName,
        name: state.supplierName
      };

    const hasTarget = Boolean(supForLookup.supplierCode || supForLookup.facilityId || supForLookup.hotelId || String(supForLookup.supplierName || supForLookup.name || '').trim());
    if (!hasTarget) {
      state.roomOptions = [];
      state.roomOptionsLoading = false;
      renderHotelRoomLines();
      return;
    }

    const mySeq = ++roomLoadSeq;
    // Fast synchronous pass first so tests & cached catalog respond immediately
    const syncResolved = resolveHotelRoomTypeOptions(supForLookup, getCatalogHotels());
    const syncOpts = Array.isArray(syncResolved?.options) ? syncResolved.options : [];
    state.roomOptions = syncOpts;

    const applyResolvedOptions = (options) => {
      state.roomOptions = options;
      if (clearStale) {
        for (const ln of state.roomLines) {
          if (ln.roomName) {
            const fold = ln.roomName.trim().toLowerCase();
            if (!options.some((opt) => opt.trim().toLowerCase() === fold)) {
              ln.roomName = '';
            }
          }
          if (options.length > 0 && !ln.manualRoomReason) {
            ln.isManualRoom = false;
          }
        }
        state.roomName = state.roomLines[0]?.roomName || '';
      } else if (options.length > 0) {
        for (const ln of state.roomLines) {
          if (!ln.roomName && !ln.manualRoomReason) {
            ln.isManualRoom = false;
          }
        }
      }
      renderHotelRoomLines();
    };

    if (typeof ctx.getHotelRoomTypes === 'function') {
      if (syncOpts.length > 0) {
        applyResolvedOptions(syncOpts);
      } else {
        state.roomOptionsLoading = true;
        renderHotelRoomLines();
      }
      try {
        const asyncRes = await ctx.getHotelRoomTypes(supForLookup);
        if (destroyed || mySeq !== roomLoadSeq) return;
        state.roomOptionsLoading = false;
        const asyncOpts = Array.isArray(asyncRes?.options) ? asyncRes.options : syncOpts;
        applyResolvedOptions(asyncOpts);
      } catch (_) {
        if (destroyed || mySeq !== roomLoadSeq) return;
        state.roomOptionsLoading = false;
        applyResolvedOptions(syncOpts);
      }
      return;
    }

    state.roomOptionsLoading = false;
    applyResolvedOptions(syncOpts);
  }

  roomQtyRow.append(nonHotelDescField, qtyField);

  // 5. Email nha cung cap + CC phia NCC + "Dung email lan truoc"
  const emailField = doc.createElement('div');
  emailField.className = 'ops-field';
  const emailLabelRow = doc.createElement('div');
  emailLabelRow.className = 'ops-room-label-row';
  const emailLabel = doc.createElement('label');
  emailLabel.className = 'ops-label';
  const emailLabelText = doc.createElement('span');
  emailLabelText.textContent = 'Email nhà cung cấp (To)';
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
  emailInput.placeholder = 'Chưa có email xác minh thì để trống hoặc nhập tay cho đơn này';
  emailInput.value = state.bookingEmail;
  emailInput.addEventListener('input', () => {
    state.bookingEmail = emailInput.value.trim();
    updateEmailHint();
    resetSubmissionKey();
  });

  const supplierCcInput = doc.createElement('input');
  supplierCcInput.type = 'text';
  supplierCcInput.className = 'ops-input';
  supplierCcInput.setAttribute('data-field', 'supplierCc');
  supplierCcInput.style.marginTop = '6px';
  supplierCcInput.placeholder = 'CC phía NCC (tùy chọn, nhiều email cách nhau dấu ;) — luôn giữ CC bắt buộc công ty';
  supplierCcInput.value = state.supplierCcText;
  supplierCcInput.addEventListener('input', () => {
    state.supplierCcText = supplierCcInput.value;
    resetSubmissionKey();
  });

  const emailHint = doc.createElement('p');
  emailHint.className = 'ops-help';
  emailHint.hidden = true;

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
  emailField.append(emailLabelRow, emailInput, supplierCcInput, emailHint, quickPilotSimRow);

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
      emailHint.hidden = true;
    } else if (state.bookingEmail) {
      emailStatusTag.textContent = 'Nhập tay cho đơn này';
      emailStatusTag.style.color = '#B45309';
      emailHint.textContent = 'Email nhập tay chỉ áp dụng cho đơn này, không tự ghi đè danh mục Nhà cung cấp.';
      emailHint.hidden = false;
    } else {
      emailStatusTag.textContent = state.supplierCode ? 'Chưa có email xác minh' : '';
      emailStatusTag.style.color = '#6B7280';
      emailHint.hidden = true;
    }
  }
  updateEmailHint();

  // Mount shared OpsSupplierPicker (#26)
  function isServiceDirtyForSwitch() {
    const hasRoomFilled = state.roomLines.length > 1
      || state.roomLines.some((ln) => Boolean(ln.roomName.trim() || ln.bedType || ln.hasExtraBed));
    const hasEmailFilled = Boolean(emailInput.value.trim() || supplierCcInput.value.trim());
    return hasRoomFilled || hasEmailFilled;
  }

  function clearRoomsAndEmailsOnSupplierChange() {
    state.roomLines = [makeRoomLine({ nights: currentStayNights() })];
    state.roomName = '';
    state.roomsCount = 1;
    if (roomsCountInputRef) roomsCountInputRef.value = '1';
    qtyTextSpan.textContent = formatQtySummary(state);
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
    }
  });
  supPicker.input.setAttribute('data-field', 'supplierName');
  supPicker.input.addEventListener('focus', () => {
    ensureSuppliersLoaded();
  });

  // 6. Ghi chu gui nha cung cap (khong bat buoc) — pink tinted box
  const noteField = doc.createElement('div');
  noteField.className = 'ops-field';
  const noteLabel = doc.createElement('label');
  noteLabel.className = 'ops-label';
  noteLabel.textContent = 'Ghi chú gửi nhà cung cấp (không bắt buộc)';
  const noteTextarea = doc.createElement('textarea');
  noteTextarea.className = 'ops-textarea ops-note-box';
  noteTextarea.rows = 3;
  noteTextarea.placeholder = 'VD: Nhờ xếp hai phòng gần nhau.\nĐây là khách VIP của Times Travel.';
  noteTextarea.value = state.supplierNote;
  noteTextarea.addEventListener('input', () => {
    state.supplierNote = noteTextarea.value;
    resetSubmissionKey();
  });
  const noteHelp = doc.createElement('p');
  noteHelp.className = 'ops-help';
  noteHelp.textContent = 'Ghi chú sẽ tự hiện ở mục #Note của email.';
  noteField.append(noteLabel, noteTextarea, noteHelp);

  // Optional extra fields (collapsed by default to preserve clean Img 01 layout)
  const extraToggle = doc.createElement('button');
  extraToggle.type = 'button';
  extraToggle.className = 'ops-collapsible-toggle';
  extraToggle.textContent = state.showExtraOptions
    ? 'Ẩn tùy chọn bổ sung'
    : '+ Tùy chọn bổ sung (SĐT khách, Người thanh toán, Tổng thu dự kiến, Mã sẵn có, Gấp)';

  const extraBox = doc.createElement('div');
  extraBox.className = 'ops-inline-panel';
  extraBox.hidden = !state.showExtraOptions;

  const extraRow1 = doc.createElement('div');
  extraRow1.className = 'ops-grid-2';

  const phoneField = doc.createElement('div');
  phoneField.className = 'ops-field';
  const phoneLabel = doc.createElement('label');
  phoneLabel.className = 'ops-label';
  phoneLabel.textContent = 'SĐT khách (tùy chọn)';
  const phoneInput = doc.createElement('input');
  phoneInput.type = 'tel';
  phoneInput.className = 'ops-input';
  phoneInput.placeholder = '09xx xxx xxx';
  phoneInput.value = state.guestPhone;
  phoneInput.addEventListener('input', () => {
    state.guestPhone = phoneInput.value.trim();
    resetSubmissionKey();
  });
  phoneField.append(phoneLabel, phoneInput);

  const recField = doc.createElement('div');
  recField.className = 'ops-field';
  const recLabel = doc.createElement('label');
  recLabel.className = 'ops-label';
  recLabel.textContent = 'Tổng thu dự kiến (đ)';
  const recInput = doc.createElement('input');
  recInput.type = 'text';
  recInput.inputMode = 'numeric';
  recInput.className = 'ops-input';
  recInput.placeholder = 'VD: 15.000.000';
  recInput.value = state.totalReceivable ? String(state.totalReceivable) : '';
  const recError = doc.createElement('p');
  recError.className = 'ops-help';
  recError.style.color = '#DC2626';
  recError.hidden = true;
  const recVndCtrl = bindVndMoneyInput(recInput, {
    allowEmpty: true,
    errorEl: recError,
    onValidChange: (val) => {
      state.totalReceivable = val ?? 0;
      resetSubmissionKey();
    },
    onError: () => {
      resetSubmissionKey();
    }
  });
  recField.append(recLabel, recInput, recError);
  extraRow1.append(phoneField, recField);

  const extraRowPayer = doc.createElement('div');
  extraRowPayer.className = 'ops-field';
  const payerLabel = doc.createElement('label');
  payerLabel.className = 'ops-label';
  payerLabel.textContent = 'Người thanh toán (nếu khác khách lưu trú)';
  const payerInput = doc.createElement('input');
  payerInput.type = 'text';
  payerInput.className = 'ops-input';
  payerInput.setAttribute('data-field', 'payerName');
  payerInput.placeholder = 'Để trống nếu khách lưu trú trực tiếp thanh toán';
  payerInput.value = state.payerName;
  payerInput.addEventListener('input', () => {
    state.payerName = payerInput.value;
    resetSubmissionKey();
  });
  extraRowPayer.append(payerLabel, payerInput);

  const extraRow2 = doc.createElement('div');
  extraRow2.className = 'ops-grid-2';

  const existCodeField = doc.createElement('div');
  existCodeField.className = 'ops-field';
  const existCodeLabel = doc.createElement('label');
  existCodeLabel.className = 'ops-label';
  existCodeLabel.textContent = 'Dùng lại mã đã xác minh (nếu có)';
  const existCodeInput = doc.createElement('input');
  existCodeInput.type = 'text';
  existCodeInput.className = 'ops-input';
  existCodeInput.placeholder = 'Để trống để cấp mã mới tự động';
  existCodeInput.value = state.existingOrderCode;
  existCodeInput.addEventListener('input', () => {
    state.existingOrderCode = existCodeInput.value.trim().toUpperCase();
    resetSubmissionKey();
  });
  existCodeField.append(existCodeLabel, existCodeInput);

  const urgentField = doc.createElement('div');
  urgentField.className = 'ops-field';
  urgentField.style.justifyContent = 'flex-end';
  const urgentLabel = doc.createElement('label');
  urgentLabel.style.display = 'inline-flex';
  urgentLabel.style.alignItems = 'center';
  urgentLabel.style.gap = '8px';
  urgentLabel.style.fontWeight = '600';
  urgentLabel.style.fontSize = '13px';
  urgentLabel.style.padding = '10px 0';
  const urgentCheck = doc.createElement('input');
  urgentCheck.type = 'checkbox';
  urgentCheck.checked = state.urgent;
  urgentCheck.addEventListener('change', () => {
    state.urgent = urgentCheck.checked;
    resetSubmissionKey();
  });
  urgentLabel.append(urgentCheck, doc.createTextNode('Đánh dấu booking GẤP (thêm [GẤP] vào tiêu đề)'));
  urgentField.appendChild(urgentLabel);
  extraRow2.append(existCodeField, urgentField);

  extraBox.append(extraRow1, extraRowPayer, extraRow2);
  extraToggle.addEventListener('click', () => {
    state.showExtraOptions = !state.showExtraOptions;
    extraBox.hidden = !state.showExtraOptions;
    extraToggle.textContent = state.showExtraOptions
      ? 'Ẩn tùy chọn bổ sung'
      : '+ Tùy chọn bổ sung (SĐT khách, Người thanh toán, Tổng thu dự kiến, Mã sẵn có, Gấp)';
  });

  // 7. Action Buttons (Img 01)
  const divider = doc.createElement('hr');
  divider.className = 'ops-action-divider';

  const actionRow = doc.createElement('div');
  actionRow.className = 'ops-action-row';

  const saveOnlyBtn = doc.createElement('button');
  saveOnlyBtn.type = 'button';
  saveOnlyBtn.className = 'ops-btn ops-btn-outline';
  saveOnlyBtn.textContent = 'Lưu đơn';

  const saveAndEmailBtn = doc.createElement('button');
  saveAndEmailBtn.type = 'button';
  saveAndEmailBtn.className = 'ops-btn ops-btn-primary';
  saveAndEmailBtn.textContent = 'Tạo đơn & soạn email';

  actionRow.append(saveOnlyBtn, saveAndEmailBtn);

  const footnote = doc.createElement('p');
  footnote.className = 'ops-help';
  footnote.textContent = 'Chưa gửi email ở bước này.';

  form.append(
    custField,
    createCustPanel,
    guestRow,
    ctvField,
    retailTypeField,
    tourGroupRow,
    supDateRow,
    hotelRoomsSection,
    roomQtyRow,
    qtyPopover,
    childAgesField,
    emailField,
    noteField,
    extraToggle,
    extraBox,
    divider,
    actionRow,
    footnote
  );

  card.append(errorBox, tabsRow, form);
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
    roomQtyRow.className = isBooking ? 'ops-field' : 'ops-grid-2';

    if (isBooking) {
      supLabel.textContent = 'Khách sạn / nhà cung cấp';
      dateLabel.textContent = 'Nhận phòng – Trả phòng';
      qtyLabel.textContent = 'Số lượng phòng & khách';
    } else if (state.orderType === 'TOUR_GROUP') {
      supLabel.textContent = 'Nhà cung cấp chính / Landtour';
      dateLabel.textContent = 'Ngày đi – Ngày về';
      nonHotelDescLabel.textContent = 'Gói / Hạng dịch vụ';
      nonHotelDescInput.placeholder = 'VD: Tour 3N2Đ tiêu chuẩn 4 sao';
      qtyLabel.textContent = 'Số lượng';
    } else {
      supLabel.textContent = 'Nhà cung cấp dịch vụ';
      dateLabel.textContent = state.serviceType === 'flight' ? 'Ngày bay' : 'Ngày sử dụng';
      nonHotelDescLabel.textContent = 'Chi tiết dịch vụ / chặng';
      nonHotelDescInput.placeholder = state.serviceType === 'flight' ? 'VD: HAN – DAD · Khứ hồi' : 'VD: Xe 16 chỗ đón sân bay';
      qtyLabel.textContent = 'Số lượng';
    }
    qtyTextSpan.textContent = formatQtySummary(state);
    renderHotelRoomLines();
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
    state.ctvUid = nextCustType === 'CTV' ? String(c.ctvUid || '') : '';

    const displaySearchName = explicitGuestName || nextCtvName || 'Hồ sơ khách';
    const suffix = state.guestPhone ? ` · ${state.guestPhone}` : ' · Hồ sơ có sẵn';
    custInput.value = `${displaySearchName}${suffix}`;
    phoneInput.value = state.guestPhone;
    custTypeSelect.value = state.customerType;
    ctvField.hidden = state.customerType !== 'CTV';
    ctvInput.value = state.ctvName;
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
  };
  doc.addEventListener('click', onOutsideClick);

  async function submitOrder({ openEmailAfter }) {
    if (state.submitting) return;
    showError('');

    const guestRepName = guestNameInput.value.trim();
    const pickerState = supPicker ? supPicker.getState() : { rawText: state.supplierName };
    const supplierName = (pickerState.supplier?.name || pickerState.supplier?.supplierName || pickerState.rawText || state.supplierName || '').trim();
    if (!guestRepName) {
      showError('Vui lòng nhập Tên khách đại diện lưu trú.');
      guestNameInput.focus();
      return;
    }
    if (state.customerType === 'CTV' && !ctvInput.value.trim()) {
      showError('Vui lòng nhập Tên cộng tác viên.');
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
    const recParsed = parseStrictVndInput(recInput.value, { allowEmpty: true });
    if (!recParsed.ok) {
      showError(recParsed.message || 'Tổng thu dự kiến không đúng định dạng số nguyên VND.');
      if (!state.showExtraOptions) {
        state.showExtraOptions = true;
        extraBox.hidden = false;
      }
      recInput.focus();
      return;
    }
    state.totalReceivable = recParsed.value ?? 0;

    const nights = state.serviceType === 'hotel' || state.orderType === 'TOUR_GROUP'
      ? Math.max(1, diffCalendarNights(state.checkIn, state.checkOut) || 1)
      : 1;
    const manualEmail = emailInput.value.trim().toLowerCase();
    const bookingEmailOverride = manualEmail && manualEmail !== state.verifiedSupplierEmail.toLowerCase()
      ? manualEmail
      : '';
    const supplierCc = parseQuickSupplierCc(supplierCcInput.value, manualEmail || state.verifiedSupplierEmail);

    const fp = computeFormFingerprint();
    if (!activeIdempotencyKey || activeFingerprint !== fp) {
      activeIdempotencyKey = generateAttemptIdempotencyKey();
      activeFingerprint = fp;
    }

    const cleanPayer = payerInput.value.trim();
    const combinedGuestNote = cleanPayer
      ? [state.guestNote, `Người thanh toán: ${cleanPayer}`].filter(Boolean).join(' · ')
      : state.guestNote;

    const normalizedChildAges = state.children > 0
      ? normalizeChildAgesText(childAgesInput.value)
      : '';

    const normalizedHotelRoomLines = state.serviceType === 'hotel'
      ? state.roomLines.map((ln) => {
        const hasEb = Boolean(ln.hasExtraBed && Number(ln.extraBedQty || 0) > 0);
        const isManual = Boolean(ln.isManualRoom || state.roomOptions.length === 0);
        return {
          roomName: String(ln.roomName || '').trim() || 'Hạng phòng tiêu chuẩn',
          qty: Math.max(1, Math.floor(Number(ln.qty) || 1)),
          nights,
          bedType: ['twin', 'double'].includes(String(ln.bedType || '').toLowerCase()) ? String(ln.bedType).toLowerCase() : '',
          hasExtraBed: hasEb,
          extraBedQty: hasEb ? Math.max(1, Math.min(20, Math.floor(Number(ln.extraBedQty) || 1))) : 0,
          isManualRoom: isManual,
          manualRoomReason: isManual ? String(ln.manualRoomReason || '').trim() : '',
          unitNet: null,
          netStatus: 'missing'
        };
      })
      : [];

    const totalRoomsCount = state.serviceType === 'hotel'
      ? sumHotelRooms(normalizedHotelRoomLines, state.roomsCount)
      : Math.max(1, Number(state.roomsCount) || 1);

    const roomSummaryText = state.serviceType === 'hotel'
      ? (normalizedHotelRoomLines.map((r) => r.roomName).filter(Boolean).join(', ') || 'Tiêu chuẩn')
      : (nonHotelDescInput.value.trim() || supplierName);

    const tempSupplierName = !state.supplierCode
      ? (state.tempSupplierName || supplierName)
      : '';

    const payload = {
      idempotencyKey: activeIdempotencyKey,
      orderType: state.orderType,
      existingOrderCode: state.existingOrderCode || undefined,
      sourceCtvRequestId: params.sourceCtvRequestId || undefined,
      customerId: state.customerId || undefined,
      customerType: state.customerType,
      guestRepName,
      guestPhone: state.guestPhone,
      payerName: cleanPayer,
      guestNote: combinedGuestNote,
      ctvName: state.customerType === 'CTV' ? ctvInput.value.trim() : '',
      ctvUid: state.customerType === 'CTV' ? state.ctvUid : '',
      tourGroupName: state.orderType === 'TOUR_GROUP' ? (state.tourGroupName || guestRepName) : '',
      totalReceivable: state.totalReceivable || 0,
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
        childAgesText: normalizedChildAges,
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
        surcharges: []
      }
    };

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
      resetSubmissionKey();
      const orderCode = res?.order?.orderCode || res?.orderCode || '';
      const resItems = Array.isArray(res?.items) ? res.items : (Array.isArray(res?.orderItems) ? res.orderItems : (res?.item ? [res.item] : []));
      const itemId = res?.itemId || resItems[0]?.itemId || resItems[0]?.id || 'item_01';

      if (openEmailAfter) {
        ctx.onToast(`Đã tạo đơn ${orderCode}. Mở bản xem trước email.`, 'success');
        ctx.onOpenEmailPreview({
          orderCode,
          itemId,
          urgent: state.urgent,
          customNote: state.supplierNote.trim(),
          returnTo: 'order-detail'
        });
      } else {
        ctx.onToast(`Đã lưu đơn ${orderCode} (Chưa gửi email).`, 'success');
        ctx.onOpenOrderDetail(orderCode);
      }
    } catch (err) {
      if (!destroyed) {
        showError(err?.message || 'Không thể lưu đơn. Vui lòng thử lại.');
      }
    } finally {
      if (!destroyed) {
        state.submitting = false;
        saveOnlyBtn.disabled = isPersonaReadOnly;
        saveAndEmailBtn.disabled = isPersonaReadOnly;
        saveOnlyBtn.textContent = prevSaveText;
        saveAndEmailBtn.textContent = prevEmailText;
      }
    }
  }

  if (isPersonaReadOnly) {
    saveOnlyBtn.disabled = true;
    saveAndEmailBtn.disabled = true;
    footnote.textContent = 'Đang ở chế độ xem thử vai trò (chỉ đọc) — không thể tạo đơn mới.';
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
  loadHotelRoomTypes(state.selectedSupplier, { clearStale: false });
  mountPicker();
  ensureSuppliersLoaded();
  if (typeof ctx.ensureCatalogHotelsLoaded === 'function') {
    Promise.resolve(ctx.ensureCatalogHotelsLoaded()).then(() => {
      if (!destroyed && state.selectedSupplier && state.roomOptions.length === 0) {
        loadHotelRoomTypes(state.selectedSupplier, { clearStale: false });
      }
    }).catch(() => null);
  }

  return () => {
    destroyed = true;
    clearTimeout(customerSearchTimer);
    doc.removeEventListener('click', onOutsideClick);
    try { recVndCtrl.destroy(); } catch (_) {}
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
