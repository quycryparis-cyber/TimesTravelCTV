/**
 * Times Travel CTV v6.8.1 — OpsSuppliersView (src/views/ops/OpsSuppliersView.js)
 * Manages the 328+ Supplier Directory (ops_suppliers + ops_facilities) & Ambiguous Sync Queue:
 *  - Deterministic facilityId-based seeding ("Khoi tao / Dong bo 328 co so") without duplicate codes
 *  - Pre-sheet supplier creation ("+ Tao NCC moi") for Product / Admin roles
 *  - Email verification management (verified email auto-fills; missing email stays blank on order)
 *  - Ambiguous Sync Queue manual resolution (never auto-merges by name)
 *  - 0 Emoji Unicode, 0 external CDN, strictly follows OPS_UI_CONTRACT_VER = '1.0'
 */

import { OPS_UI_CONTRACT_VER } from '../../utils/OpsClient.js';

export const OPS_SUPPLIERS_CONTRACT_VER = OPS_UI_CONTRACT_VER;

const SERVICE_TYPES = Object.freeze([
  { value: 'hotel', label: 'Khách sạn' },
  { value: 'flight', label: 'Vé máy bay' },
  { value: 'car', label: 'Xe' },
  { value: 'ticket', label: 'Vé vui chơi' },
  { value: 'landtour', label: 'Landtour' },
  { value: 'restaurant', label: 'Nhà hàng' },
  { value: 'other', label: 'Khác' }
]);

const SERVICE_TYPE_MAP = Object.freeze(
  SERVICE_TYPES.reduce((acc, item) => {
    acc[item.value] = item.label;
    return acc;
  }, {})
);

const VERIFY_FILTERS = Object.freeze([
  { value: 'all', label: 'Tất cả trạng thái email' },
  { value: 'verified', label: 'Đã xác minh email' },
  { value: 'no_email', label: 'Chưa có email' },
  { value: 'unverified', label: 'Có email · Chờ xác minh' }
]);

const PAGE_SIZE = 50;
const SEED_CHUNK_SIZE = 100;

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

function normalizeFold(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function createSvgIcon(doc, kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'tt-ol-icon-svg');

  const addPath = (d) => {
    const p = doc.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };

  if (kind === 'search') {
    const c = doc.createElementNS(ns, 'circle');
    c.setAttribute('cx', '9');
    c.setAttribute('cy', '9');
    c.setAttribute('r', '5.5');
    svg.appendChild(c);
    addPath('M13.5 13.5L17 17');
  } else if (kind === 'refresh') {
    addPath('M16.5 10a6.5 6.5 0 1 1-1.9-4.6L16.5 7M16.5 3.5V7H13');
  } else if (kind === 'close') {
    addPath('M5.5 5.5l9 9M14.5 5.5l-9 9');
  } else if (kind === 'plus') {
    addPath('M10 4.5v11M4.5 10h11');
  } else if (kind === 'sync') {
    addPath('M4 7.5A6 6 0 0 1 14.5 5.2L16 6.8M16 4v2.8h-2.8');
    addPath('M16 12.5A6 6 0 0 1 5.5 14.8L4 13.2M4 16v-2.8h2.8');
  } else if (kind === 'check') {
    addPath('M4.5 10.5l3.5 3.5L15.5 6.5');
  }
  return svg;
}

function normalizeSupplier(raw = {}) {
  const serviceTypeRaw = String(raw.serviceType || 'hotel').toLowerCase().trim();
  const serviceType = SERVICE_TYPE_MAP[serviceTypeRaw] ? serviceTypeRaw : 'other';
  const bookingEmail = String(raw.bookingEmail || raw.email || '').trim().toLowerCase();
  return {
    ...raw,
    supplierCode: String(raw.supplierCode || raw.code || raw.id || '').trim().toUpperCase(),
    facilityId: String(raw.facilityId || raw.hotelId || raw.sourceFacilityId || '').trim(),
    name: String(raw.name || raw.supplierName || raw.facilityName || '').trim(),
    serviceType,
    location: String(raw.region || raw.location || raw.province || raw.area || raw.address || '').trim(),
    bookingEmail,
    emailVerified: Boolean(bookingEmail && raw.emailVerified === true),
    notes: String(raw.notes || '').trim(),
    updatedAt: String(raw.updatedAt || raw.createdAt || '').trim()
  };
}

function normalizeAmbiguousEntry(raw = {}, idx = 0) {
  return {
    ...raw,
    entryId: String(raw.entryId || raw.id || `amb_${idx}`).trim(),
    name: String(raw.name || raw.sourceName || raw.facilityName || 'Cơ sở chưa rõ tên').trim(),
    facilityId: String(raw.facilityId || raw.sourceFacilityId || '').trim(),
    location: String(raw.region || raw.location || raw.province || raw.area || '').trim(),
    reason: String(raw.reason || 'Khớp tên mơ hồ hoặc thiếu mã cơ sở — cần Phòng Sản phẩm chọn hồ sơ chính xác.').trim(),
    candidates: Array.isArray(raw.candidates)
      ? raw.candidates
      : (Array.isArray(raw.candidateIds) ? raw.candidateIds : []),
    detectedAt: String(raw.detectedAt || raw.createdAt || '').trim()
  };
}

function mapCatalogHotelToFacility(h = {}) {
  const facilityId = String(h.facilityId || h.id || h.hotelId || h.slug || '').trim();
  const name = String(h.name || h.title || h.hotelName || '').trim();
  const location = String(h.location || h.province || h.area || h.city || h.address || '').trim();
  const bookingEmail = String(h.bookingEmail || '').trim().toLowerCase();
  if (!name && !facilityId) return null;
  return {
    facilityId,
    name: name || facilityId,
    region: location,
    location,
    serviceType: 'hotel',
    bookingEmail
  };
}

function detectCatalogHotels(ctx, params) {
  const candidates = [
    globalThis.__ttPortalCatalogHotels,
    ctx?.catalogHotels,
    params?.hotels
  ];
  for (const list of candidates) {
    if (Array.isArray(list) && list.length > 0) {
      return list.map(mapCatalogHotelToFacility).filter(Boolean);
    }
  }
  return [];
}

function getVerificationStatus(sup) {
  if (!sup.bookingEmail) {
    return { key: 'no_email', label: 'Chưa có email', cls: 'st-draft_unsent' };
  }
  if (sup.emailVerified) {
    return { key: 'verified', label: 'Đã xác minh', cls: 'st-confirmed' };
  }
  return { key: 'unverified', label: 'Chờ xác minh', cls: 'st-waiting_supplier' };
}

function canManageSuppliers(actor = {}) {
  return Boolean(
    actor.isSuperAdmin === true ||
    actor.isProduct === true ||
    actor.isManager === true ||
    actor.permissions?.ops_suppliers === true ||
    actor.permissions?.edit_hotel_sync === true
  );
}

export async function renderOpsSuppliersView(hostEl, ctx = {}, params = {}) {
  if (!hostEl) return { destroy() {} };

  if (typeof hostEl.__ttSuppliersCleanup === 'function') {
    hostEl.__ttSuppliersCleanup();
    hostEl.__ttSuppliersCleanup = null;
  }

  const doc = ctx.doc || hostEl.ownerDocument || document;
  const actor = ctx?.bootstrap?.actor || ctx?.actor || {};
  const client = ctx?.client || null;
  const canEdit = canManageSuppliers(actor);

  const state = {
    mode: params?.mode === 'ambiguous' ? 'ambiguous' : 'directory',
    q: String(params?.q || ''),
    serviceType: String(params?.serviceType || 'all'),
    verifyFilter: String(params?.verifyFilter || 'all'),
    page: 1
  };

  let suppliers = [];
  let ambiguousQueue = [];
  let isLoading = true;
  let errorMsg = '';
  let destroyed = false;
  let activeModal = null;

  const toast = (msg, type = 'info') => {
    if (typeof ctx.onToast === 'function') ctx.onToast(msg, type);
  };

  const closeModal = () => {
    if (activeModal && activeModal.parentNode) {
      activeModal.parentNode.removeChild(activeModal);
    }
    activeModal = null;
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape' && activeModal) {
      closeModal();
    }
  };
  doc.addEventListener('keydown', handleKeyDown);

  const cleanup = () => {
    destroyed = true;
    closeModal();
    doc.removeEventListener('keydown', handleKeyDown);
  };
  hostEl.__ttSuppliersCleanup = cleanup;

  hostEl.innerHTML = '';
  const root = el(doc, 'section', 'tt-ops-ls-wrap tt-sup-root');
  root.setAttribute('data-ops-view', 'suppliers');
  root.setAttribute('data-ops-contract', OPS_SUPPLIERS_CONTRACT_VER);
  hostEl.appendChild(root);

  // Header
  const head = el(doc, 'header', 'tt-ol-head');
  const headMain = el(doc, 'div', 'tt-ol-head-main');
  headMain.appendChild(el(doc, 'p', 'tt-ol-eyebrow', 'TIMES TRAVEL / KHU LÀM VIỆC'));
  headMain.appendChild(el(doc, 'h1', 'tt-ol-title', 'Danh mục Nhà cung cấp'));
  headMain.appendChild(
    el(
      doc,
      'p',
      'tt-ol-subtitle',
      canEdit
        ? 'Quản lý mã NCC định danh theo ID cơ sở · Phòng Sản phẩm / Quản trị'
        : 'Tra cứu mã NCC và email đặt phòng đã xác minh (chỉ đọc)'
    )
  );
  head.appendChild(headMain);

  const headActions = el(doc, 'div', 'tt-ol-head-actions');
  const refreshBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm');
  refreshBtn.type = 'button';
  refreshBtn.appendChild(createSvgIcon(doc, 'refresh'));
  refreshBtn.appendChild(doc.createTextNode('Tải lại'));
  refreshBtn.addEventListener('click', () => loadSuppliers());
  headActions.appendChild(refreshBtn);

  if (canEdit) {
    const seedBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm');
    seedBtn.type = 'button';
    seedBtn.appendChild(createSvgIcon(doc, 'sync'));
    seedBtn.appendChild(doc.createTextNode('Khởi tạo / Đồng bộ 328 cơ sở'));
    seedBtn.addEventListener('click', () => openSeedModal());
    headActions.appendChild(seedBtn);

    const createBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm');
    createBtn.type = 'button';
    createBtn.appendChild(createSvgIcon(doc, 'plus'));
    createBtn.appendChild(doc.createTextNode('Tạo NCC mới'));
    createBtn.addEventListener('click', () => openSupplierModal(null));
    headActions.appendChild(createBtn);
  }
  head.appendChild(headActions);
  root.appendChild(head);

  // KPIs slot
  const kpiSlot = el(doc, 'div', 'tt-sup-kpis');
  root.appendChild(kpiSlot);

  // Surface
  const surface = el(doc, 'div', 'tt-ol-surface');
  root.appendChild(surface);

  // Mode Tabs (Directory vs Ambiguous Sync Queue)
  const modeBar = el(doc, 'div', 'tt-sup-mode-tabs');
  surface.appendChild(modeBar);

  // Directory filters slot
  const filterSlot = el(doc, 'div', 'tt-sup-filter-slot');
  surface.appendChild(filterSlot);

  // Meta count slot
  const metaRow = el(doc, 'div', 'tt-ol-meta-row');
  surface.appendChild(metaRow);

  // Body content slot
  const bodySlot = el(doc, 'div', 'tt-sup-body-slot');
  surface.appendChild(bodySlot);

  // Pager slot
  const pagerSlot = el(doc, 'div', 'tt-sup-pager-slot');
  surface.appendChild(pagerSlot);

  function getFilteredSuppliers() {
    const qFold = normalizeFold(state.q);
    return suppliers.filter((sup) => {
      if (state.serviceType !== 'all' && sup.serviceType !== state.serviceType) return false;
      const v = getVerificationStatus(sup).key;
      if (state.verifyFilter !== 'all' && v !== state.verifyFilter) return false;
      if (qFold) {
        const hay = normalizeFold([
          sup.supplierCode,
          sup.name,
          sup.facilityId,
          sup.location,
          sup.bookingEmail,
          SERVICE_TYPE_MAP[sup.serviceType] || ''
        ].join(' '));
        if (!hay.includes(qFold)) return false;
      }
      return true;
    });
  }

  function renderKpis() {
    kpiSlot.innerHTML = '';
    const total = suppliers.length;
    const verified = suppliers.filter((s) => s.emailVerified && s.bookingEmail).length;
    const missingEmail = suppliers.filter((s) => !s.bookingEmail).length;
    const ambCount = ambiguousQueue.length;

    const addKpi = (label, value, extraCls = '', onClick = null) => {
      const box = el(doc, onClick ? 'button' : 'div', `tt-sup-kpi ${extraCls}${onClick ? ' is-clickable' : ''}`);
      if (onClick) {
        box.type = 'button';
        box.addEventListener('click', onClick);
      }
      box.appendChild(el(doc, 'div', 'tt-sup-kpi-label', label));
      box.appendChild(el(doc, 'div', 'tt-sup-kpi-val', String(value)));
      kpiSlot.appendChild(box);
    };

    addKpi('Tổng nhà cung cấp', total, '', () => {
      state.mode = 'directory';
      state.verifyFilter = 'all';
      state.page = 1;
      renderAll();
    });
    addKpi('Đã xác minh email', verified, 'is-green', () => {
      state.mode = 'directory';
      state.verifyFilter = 'verified';
      state.page = 1;
      renderAll();
    });
    addKpi('Chưa có email', missingEmail, 'is-amber', () => {
      state.mode = 'directory';
      state.verifyFilter = 'no_email';
      state.page = 1;
      renderAll();
    });
    addKpi('Khớp mơ hồ chờ xử lý', ambCount, ambCount > 0 ? 'is-brand' : '', () => {
      state.mode = 'ambiguous';
      renderAll();
    });
  }

  function renderModeBar() {
    modeBar.innerHTML = '';
    const btnDir = el(doc, 'button', `tt-sup-mode-btn${state.mode === 'directory' ? ' is-active' : ''}`);
    btnDir.type = 'button';
    btnDir.textContent = `Danh mục NCC (${suppliers.length})`;
    btnDir.addEventListener('click', () => {
      state.mode = 'directory';
      renderAll();
    });
    modeBar.appendChild(btnDir);

    const btnAmb = el(doc, 'button', `tt-sup-mode-btn${state.mode === 'ambiguous' ? ' is-active' : ''}`);
    btnAmb.type = 'button';
    btnAmb.appendChild(doc.createTextNode('Hàng đợi khớp mơ hồ'));
    btnAmb.appendChild(el(doc, 'span', 'tt-sup-queue-badge', String(ambiguousQueue.length)));
    btnAmb.addEventListener('click', () => {
      state.mode = 'ambiguous';
      renderAll();
    });
    modeBar.appendChild(btnAmb);
  }

  function renderDirectoryFilters() {
    filterSlot.innerHTML = '';
    if (state.mode !== 'directory') return;

    const row = el(doc, 'div', 'tt-sup-filter-row');

    const searchWrap = el(doc, 'div', 'tt-ol-search-wrap');
    const sIcon = el(doc, 'span', 'tt-ol-search-icon');
    sIcon.appendChild(createSvgIcon(doc, 'search'));
    searchWrap.appendChild(sIcon);

    const sInput = doc.createElement('input');
    sInput.type = 'search';
    sInput.className = 'tt-ol-search-input';
    sInput.placeholder = 'Tìm mã NCC, tên cơ sở, ID cơ sở, địa điểm, email...';
    sInput.setAttribute('aria-label', 'Tìm kiếm nhà cung cấp');
    sInput.value = state.q;
    sInput.addEventListener('input', () => {
      state.q = sInput.value;
      state.page = 1;
      renderDirectoryList();
    });
    searchWrap.appendChild(sInput);
    row.appendChild(searchWrap);

    const typeSel = doc.createElement('select');
    typeSel.className = 'tt-ol-select';
    typeSel.setAttribute('aria-label', 'Lọc theo loại dịch vụ');
    const allTypeOpt = doc.createElement('option');
    allTypeOpt.value = 'all';
    allTypeOpt.textContent = 'Tất cả loại dịch vụ';
    typeSel.appendChild(allTypeOpt);
    for (const st of SERVICE_TYPES) {
      const o = doc.createElement('option');
      o.value = st.value;
      o.textContent = st.label;
      if (state.serviceType === st.value) o.selected = true;
      typeSel.appendChild(o);
    }
    typeSel.addEventListener('change', () => {
      state.serviceType = typeSel.value;
      state.page = 1;
      renderDirectoryList();
    });
    row.appendChild(typeSel);

    const verSel = doc.createElement('select');
    verSel.className = 'tt-ol-select';
    verSel.setAttribute('aria-label', 'Lọc theo trạng thái xác minh email');
    for (const vf of VERIFY_FILTERS) {
      const o = doc.createElement('option');
      o.value = vf.value;
      o.textContent = vf.label;
      if (state.verifyFilter === vf.value) o.selected = true;
      verSel.appendChild(o);
    }
    verSel.addEventListener('change', () => {
      state.verifyFilter = verSel.value;
      state.page = 1;
      renderDirectoryList();
    });
    row.appendChild(verSel);

    filterSlot.appendChild(row);
  }

  async function quickToggleVerify(sup) {
    if (!canEdit || !client || !sup.bookingEmail) return;
    const nextVal = !sup.emailVerified;
    try {
      await client.updateSupplier(sup.supplierCode, { emailVerified: nextVal });
      toast(
        nextVal
          ? `Đã xác minh email cho ${sup.supplierCode}.`
          : `Đã bỏ trạng thái xác minh cho ${sup.supplierCode}.`,
        'success'
      );
      await loadSuppliers();
    } catch (err) {
      toast(err?.message || 'Không thể cập nhật trạng thái xác minh.', 'error');
    }
  }

  function renderDirectoryList() {
    metaRow.innerHTML = '';
    bodySlot.innerHTML = '';
    pagerSlot.innerHTML = '';

    if (isLoading && suppliers.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Đang tải danh mục nhà cung cấp...'));
      bodySlot.appendChild(box);
      return;
    }

    if (errorMsg) {
      const box = el(doc, 'div', 'tt-ol-state-box is-error');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không thể tải danh mục nhà cung cấp'));
      box.appendChild(el(doc, 'div', '', errorMsg));
      bodySlot.appendChild(box);
      return;
    }

    const filtered = getFilteredSuppliers();
    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (state.page > totalPages) state.page = totalPages;
    const startIdx = (state.page - 1) * PAGE_SIZE;
    const pageRows = filtered.slice(startIdx, startIdx + PAGE_SIZE);

    metaRow.appendChild(
      el(
        doc,
        'div',
        'tt-ol-meta-count',
        `Hiển thị ${pageRows.length} / ${filtered.length} nhà cung cấp`
      )
    );
    metaRow.appendChild(
      el(
        doc,
        'div',
        'tt-ol-meta-hint',
        'Email đã xác minh sẽ tự điền khi tạo đơn; chưa có email để trống cho Sales nhập riêng từng đơn.'
      )
    );

    if (filtered.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không tìm thấy nhà cung cấp phù hợp'));
      box.appendChild(
        el(
          doc,
          'div',
          '',
          canEdit
            ? 'Bạn có thể nhấn "Khởi tạo / Đồng bộ 328 cơ sở" hoặc "+ Tạo NCC mới" ngay phía trên.'
            : 'Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc loại dịch vụ.'
        )
      );
      bodySlot.appendChild(box);
      return;
    }

    // Mobile Cards
    const cardsWrap = el(doc, 'div', 'tt-sup-cards');
    for (const sup of pageRows) {
      const ver = getVerificationStatus(sup);
      const card = el(doc, 'article', 'tt-sup-card');
      card.setAttribute('data-supplier-code', sup.supplierCode);

      const cHead = el(doc, 'div', 'tt-sup-card-head');
      const leftHead = el(doc, 'div');
      leftHead.appendChild(el(doc, 'span', 'tt-sup-code', sup.supplierCode));
      if (sup.facilityId) {
        leftHead.appendChild(el(doc, 'div', 'tt-sup-fid', `ID cơ sở: ${sup.facilityId}`));
      }
      cHead.appendChild(leftHead);
      cHead.appendChild(el(doc, 'span', 'tt-sup-svc-pill', SERVICE_TYPE_MAP[sup.serviceType] || 'Khác'));
      card.appendChild(cHead);

      card.appendChild(el(doc, 'h2', 'tt-sup-card-name', sup.name || 'Chưa có tên'));
      if (sup.location) {
        card.appendChild(el(doc, 'div', 'tt-sup-card-loc', sup.location));
      }

      if (sup.bookingEmail) {
        card.appendChild(el(doc, 'div', 'tt-sup-email', sup.bookingEmail));
      } else {
        card.appendChild(el(doc, 'div', 'tt-sup-email-empty', 'Chưa có email — Sales tự nhập cho từng đơn'));
      }

      const cFoot = el(doc, 'div', 'tt-sup-card-foot');
      cFoot.appendChild(el(doc, 'span', `tt-ol-badge ${ver.cls}`, ver.label));

      if (canEdit) {
        const actWrap = el(doc, 'div', 'tt-ol-head-actions');
        if (sup.bookingEmail) {
          const vBtn = el(
            doc,
            'button',
            `tt-ol-btn tt-ol-btn-sm${sup.emailVerified ? '' : ' tt-ol-btn-soft'}`,
            sup.emailVerified ? 'Bỏ xác minh' : 'Xác minh email'
          );
          vBtn.type = 'button';
          vBtn.addEventListener('click', () => quickToggleVerify(sup));
          actWrap.appendChild(vBtn);
        }
        const editBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Sửa');
        editBtn.type = 'button';
        editBtn.addEventListener('click', () => openSupplierModal(sup));
        actWrap.appendChild(editBtn);
        cFoot.appendChild(actWrap);
      }

      card.appendChild(cFoot);
      cardsWrap.appendChild(card);
    }
    bodySlot.appendChild(cardsWrap);

    // Desktop Table
    const tableWrap = el(doc, 'div', 'tt-sup-table-wrap');
    const table = el(doc, 'table', 'tt-ol-table');
    table.setAttribute('aria-label', 'Bảng danh mục nhà cung cấp');

    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    const headers = ['Mã NCC', 'Tên cơ sở / NCC', 'Loại dịch vụ', 'Email nhận booking', 'Trạng thái xác minh'];
    if (canEdit) headers.push('Thao tác');
    for (const h of headers) {
      const th = el(doc, 'th', '', h);
      th.scope = 'col';
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    for (const sup of pageRows) {
      const ver = getVerificationStatus(sup);
      const tr = doc.createElement('tr');
      tr.setAttribute('data-supplier-code', sup.supplierCode);

      const tdCode = doc.createElement('td');
      tdCode.appendChild(el(doc, 'span', 'tt-sup-code', sup.supplierCode));
      if (sup.facilityId) {
        tdCode.appendChild(el(doc, 'div', 'tt-sup-fid', `ID: ${sup.facilityId}`));
      }
      tr.appendChild(tdCode);

      const tdName = doc.createElement('td');
      tdName.appendChild(el(doc, 'div', 'tt-ol-num-strong', sup.name || 'Chưa có tên'));
      if (sup.location) {
        tdName.appendChild(el(doc, 'div', 'tt-ol-td-staff-branch', sup.location));
      }
      tr.appendChild(tdName);

      const tdSvc = doc.createElement('td');
      tdSvc.appendChild(el(doc, 'span', 'tt-sup-svc-pill', SERVICE_TYPE_MAP[sup.serviceType] || 'Khác'));
      tr.appendChild(tdSvc);

      const tdEmail = doc.createElement('td');
      if (sup.bookingEmail) {
        tdEmail.appendChild(el(doc, 'div', 'tt-sup-email', sup.bookingEmail));
      } else {
        tdEmail.appendChild(el(doc, 'div', 'tt-sup-email-empty', 'Chưa có email'));
      }
      tr.appendChild(tdEmail);

      const tdVer = doc.createElement('td');
      tdVer.appendChild(el(doc, 'span', `tt-ol-badge ${ver.cls}`, ver.label));
      tr.appendChild(tdVer);

      if (canEdit) {
        const tdAct = doc.createElement('td');
        const actWrap = el(doc, 'div', 'tt-ol-head-actions');
        if (sup.bookingEmail) {
          const vBtn = el(
            doc,
            'button',
            `tt-ol-btn tt-ol-btn-sm${sup.emailVerified ? '' : ' tt-ol-btn-soft'}`,
            sup.emailVerified ? 'Bỏ xác minh' : 'Xác minh'
          );
          vBtn.type = 'button';
          vBtn.addEventListener('click', () => quickToggleVerify(sup));
          actWrap.appendChild(vBtn);
        }
        const editBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Sửa');
        editBtn.type = 'button';
        editBtn.addEventListener('click', () => openSupplierModal(sup));
        actWrap.appendChild(editBtn);
        tdAct.appendChild(actWrap);
        tr.appendChild(tdAct);
      }

      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    bodySlot.appendChild(tableWrap);

    // Pagination bar
    if (totalPages > 1) {
      const pager = el(doc, 'div', 'tt-sup-pager');
      pager.appendChild(el(doc, 'span', '', `Trang ${state.page} / ${totalPages} (${filtered.length} cơ sở)`));
      const btns = el(doc, 'div', 'tt-sup-pager-btns');

      const prevBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Trang trước');
      prevBtn.type = 'button';
      prevBtn.disabled = state.page <= 1;
      prevBtn.addEventListener('click', () => {
        if (state.page > 1) {
          state.page -= 1;
          renderDirectoryList();
        }
      });

      const nextBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Trang sau');
      nextBtn.type = 'button';
      nextBtn.disabled = state.page >= totalPages;
      nextBtn.addEventListener('click', () => {
        if (state.page < totalPages) {
          state.page += 1;
          renderDirectoryList();
        }
      });

      btns.appendChild(prevBtn);
      btns.appendChild(nextBtn);
      pager.appendChild(btns);
      pagerSlot.appendChild(pager);
    }
  }

  function renderAmbiguousQueue() {
    metaRow.innerHTML = '';
    bodySlot.innerHTML = '';
    pagerSlot.innerHTML = '';

    metaRow.appendChild(
      el(
        doc,
        'div',
        'tt-ol-meta-count',
        `${ambiguousQueue.length} bản ghi khớp mơ hồ chờ Phòng Sản phẩm xử lý`
      )
    );
    metaRow.appendChild(
      el(
        doc,
        'div',
        'tt-ol-meta-hint',
        'Hệ thống tuyệt đối không tự gộp hồ sơ theo tên. Vui lòng đối chiếu địa điểm/ID rồi chọn đúng mã NCC.'
      )
    );

    if (ambiguousQueue.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Hàng đợi khớp mơ hồ đang trống'));
      box.appendChild(el(doc, 'div', '', 'Tất cả cơ sở đồng bộ đều đã khớp mã NCC rõ ràng.'));
      bodySlot.appendChild(box);
      return;
    }

    for (const entry of ambiguousQueue) {
      const card = el(doc, 'article', 'tt-sup-amb-card');
      card.setAttribute('data-ambiguous-id', entry.entryId);

      const top = el(doc, 'div', 'tt-sup-card-head');
      const left = el(doc, 'div');
      left.appendChild(el(doc, 'h2', 'tt-sup-card-name', entry.name));
      const details = [
        entry.facilityId ? `ID nguồn: ${entry.facilityId}` : 'Thiếu ID cơ sở',
        entry.location || ''
      ].filter(Boolean).join(' \u00b7 ');
      left.appendChild(el(doc, 'div', 'tt-sup-card-loc', details));
      top.appendChild(left);
      top.appendChild(el(doc, 'span', 'tt-ol-badge st-waiting_supplier', 'Cần đối chiếu'));
      card.appendChild(top);

      card.appendChild(el(doc, 'div', 'tt-ol-meta-hint', entry.reason));

      if (canEdit) {
        const controls = el(doc, 'div', 'tt-sup-amb-grid');
        const sel = doc.createElement('select');
        sel.className = 'tt-ol-select';
        sel.setAttribute('aria-label', `Chọn mã NCC để gắn cho ${entry.name}`);

        const emptyOpt = doc.createElement('option');
        emptyOpt.value = '';
        emptyOpt.textContent = '-- Chọn mã NCC đích để nối --';
        sel.appendChild(emptyOpt);

        // Suggested candidates first if present
        const addedCodes = new Set();
        for (const cand of entry.candidates) {
          const code = String(cand?.supplierCode || cand || '').trim().toUpperCase();
          if (!code || addedCodes.has(code)) continue;
          addedCodes.add(code);
          const match = suppliers.find((s) => s.supplierCode === code);
          const o = doc.createElement('option');
          o.value = code;
          o.textContent = `[Gợi ý] ${code} \u2014 ${match?.name || cand?.name || code}${match?.location ? ` (${match.location})` : ''}`;
          sel.appendChild(o);
        }

        for (const sup of suppliers) {
          if (addedCodes.has(sup.supplierCode)) continue;
          const o = doc.createElement('option');
          o.value = sup.supplierCode;
          o.textContent = `${sup.supplierCode} \u2014 ${sup.name}${sup.location ? ` (${sup.location})` : ''}`;
          sel.appendChild(o);
        }
        controls.appendChild(sel);

        const resolveBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Gắn vào mã này');
        resolveBtn.type = 'button';
        resolveBtn.addEventListener('click', async () => {
          const targetCode = sel.value;
          if (!targetCode) {
            toast('Vui lòng chọn mã NCC trước khi gắn.', 'warning');
            return;
          }
          resolveBtn.disabled = true;
          try {
            await client.resolveAmbiguousSync(entry.entryId, targetCode);
            toast(`Đã nối bản ghi vào mã ${targetCode}.`, 'success');
            await loadSuppliers();
          } catch (err) {
            toast(err?.message || 'Không thể xử lý bản ghi khớp mơ hồ.', 'error');
            resolveBtn.disabled = false;
          }
        });
        controls.appendChild(resolveBtn);

        const newFromBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Tạo NCC mới');
        newFromBtn.type = 'button';
        newFromBtn.addEventListener('click', () => {
          openSupplierModal(null, {
            name: entry.name,
            facilityId: entry.facilityId,
            location: entry.location,
            serviceType: 'hotel'
          });
        });
        controls.appendChild(newFromBtn);
        card.appendChild(controls);
      }

      bodySlot.appendChild(card);
    }
  }

  function renderAll() {
    renderKpis();
    renderModeBar();
    renderDirectoryFilters();
    if (state.mode === 'ambiguous') {
      renderAmbiguousQueue();
    } else {
      renderDirectoryList();
    }
  }

  function buildModalShell(titleText) {
    closeModal();
    const backdrop = el(doc, 'div', 'tt-ol-modal-backdrop');
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });

    const modal = el(doc, 'div', 'tt-ol-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', titleText);

    const mHead = el(doc, 'div', 'tt-ol-modal-head');
    mHead.appendChild(el(doc, 'h2', 'tt-ol-modal-title', titleText));
    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Đóng hộp thoại');
    closeBtn.appendChild(createSvgIcon(doc, 'close'));
    closeBtn.addEventListener('click', closeModal);
    mHead.appendChild(closeBtn);
    modal.appendChild(mHead);

    const mBody = el(doc, 'div', 'tt-ol-modal-body');
    const mFoot = el(doc, 'div', 'tt-ol-modal-foot');
    modal.appendChild(mBody);
    modal.appendChild(mFoot);

    backdrop.appendChild(modal);
    doc.body.appendChild(backdrop);
    activeModal = backdrop;
    return { backdrop, modal, mBody, mFoot };
  }

  function openSeedModal() {
    if (!canEdit) return;
    const detected = detectCatalogHotels(ctx, params);
    const { mBody, mFoot } = buildModalShell('Khởi tạo / Đồng bộ 328 cơ sở');

    const note = el(
      doc,
      'div',
      'tt-ol-note-box',
      'Hệ thống ánh xạ 1-1 theo ID cơ sở (facilityId). Cơ sở đã có mã sẽ được giữ nguyên mã khi đổi tên/bảng giá; trường hợp thiếu ID hoặc trùng tên khác địa điểm sẽ chuyển sang Hàng đợi khớp mơ hồ.'
    );
    mBody.appendChild(note);

    const statusLine = el(
      doc,
      'div',
      'tt-ol-meta-count',
      detected.length > 0
        ? `Đã phát hiện ${detected.length} cơ sở khách sạn từ dữ liệu Cổng (window.__ttPortalCatalogHotels).`
        : 'Chưa phát hiện danh sách khách sạn nạp sẵn trong bộ nhớ trình duyệt. Bạn có thể dán mảng JSON danh sách cơ sở bên dưới.'
    );
    mBody.appendChild(statusLine);

    const jsonField = el(doc, 'label', 'tt-ol-field');
    jsonField.appendChild(
      el(
        doc,
        'span',
        'tt-ol-label',
        detected.length > 0
          ? 'Hoặc dán mảng JSON cơ sở tùy chỉnh (để trống để dùng danh sách đã phát hiện)'
          : 'Mảng JSON danh sách cơ sở (ví dụ: [{"facilityId":"ks-01","name":"An Hải Resort","location":"Đà Nẵng"}])'
      )
    );
    const jsonArea = doc.createElement('textarea');
    jsonArea.className = 'tt-ol-textarea';
    jsonArea.placeholder = '[{"facilityId":"ks-001","name":"Tên khách sạn","location":"Đà Nẵng"}]';
    jsonField.appendChild(jsonArea);
    mBody.appendChild(jsonField);

    const progressEl = el(doc, 'div', 'tt-ol-progress');
    progressEl.hidden = true;
    mBody.appendChild(progressEl);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const runBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Bắt đầu đồng bộ');
    runBtn.type = 'button';
    runBtn.addEventListener('click', async () => {
      let facilities = detected;
      const rawJson = jsonArea.value.trim();
      if (rawJson) {
        try {
          const parsed = JSON.parse(rawJson);
          if (!Array.isArray(parsed) || parsed.length === 0) {
            throw new Error('JSON phải là mảng chứa ít nhất 1 cơ sở.');
          }
          facilities = parsed.map(mapCatalogHotelToFacility).filter(Boolean);
        } catch (err) {
          toast(err?.message || 'JSON không hợp lệ.', 'error');
          return;
        }
      }

      if (!facilities.length) {
        toast('Chưa có dữ liệu cơ sở để khởi tạo.', 'warning');
        return;
      }

      runBtn.disabled = true;
      cancelBtn.disabled = true;
      progressEl.hidden = false;

      let totalCreated = 0;
      let totalExisting = 0;
      let totalAmbiguous = 0;

      try {
        for (let i = 0; i < facilities.length; i += SEED_CHUNK_SIZE) {
          const chunk = facilities.slice(i, i + SEED_CHUNK_SIZE);
          const doneCount = Math.min(facilities.length, i + chunk.length);
          progressEl.textContent = `Đang đồng bộ ${doneCount} / ${facilities.length} cơ sở...`;
          const res = await client.seedHotelSuppliers(chunk);
          totalCreated += Number(res?.createdCount ?? res?.created ?? 0) || 0;
          totalExisting += Number(res?.skippedExistingCount ?? res?.existingCount ?? res?.updatedCount ?? res?.skipped ?? 0) || 0;
          totalAmbiguous += Number(res?.ambiguousCount ?? res?.ambiguous ?? 0) || 0;
        }
        closeModal();
        toast(
          `Đồng bộ hoàn tất: tạo mới ${totalCreated}, giữ nguyên ${totalExisting}, khớp mơ hồ ${totalAmbiguous}.`,
          'success'
        );
        await loadSuppliers();
      } catch (err) {
        progressEl.textContent = `Lỗi: ${err?.message || 'Không thể đồng bộ.'}`;
        toast(err?.message || 'Lỗi khi đồng bộ cơ sở.', 'error');
        runBtn.disabled = false;
        cancelBtn.disabled = false;
      }
    });

    mFoot.appendChild(cancelBtn);
    mFoot.appendChild(runBtn);
  }

  function openSupplierModal(existing = null, prefill = null) {
    if (!canEdit) return;
    const isEdit = Boolean(existing);
    const seed = existing || prefill || {};
    const { mBody, mFoot } = buildModalShell(
      isEdit ? `Cập nhật NCC · ${existing.supplierCode}` : 'Tạo nhà cung cấp mới'
    );

    if (!isEdit) {
      mBody.appendChild(
        el(
          doc,
          'div',
          'tt-ol-note-box',
          'Hỗ trợ tạo hồ sơ và cấp mã NCC trước khi có Google Sheet hoặc trước khi lên web. Khi đồng bộ bảng giá sau này, gắn đúng mã đã cấp để không sinh mã thứ hai.'
        )
      );
    }

    const mkField = (labelText, inputEl) => {
      const wrap = el(doc, 'label', 'tt-ol-field');
      wrap.appendChild(el(doc, 'span', 'tt-ol-label', labelText));
      wrap.appendChild(inputEl);
      mBody.appendChild(wrap);
    };

    const nameInput = doc.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'tt-ol-input';
    nameInput.placeholder = 'Ví dụ: An Hải Riverside Resort';
    nameInput.value = seed.name || '';
    mkField('Tên cơ sở / Nhà cung cấp *', nameInput);

    const svcSel = doc.createElement('select');
    svcSel.className = 'tt-ol-select';
    for (const st of SERVICE_TYPES) {
      const o = doc.createElement('option');
      o.value = st.value;
      o.textContent = st.label;
      if ((seed.serviceType || 'hotel') === st.value) o.selected = true;
      svcSel.appendChild(o);
    }
    mkField('Loại dịch vụ *', svcSel);

    const locInput = doc.createElement('input');
    locInput.type = 'text';
    locInput.className = 'tt-ol-input';
    locInput.placeholder = 'Tỉnh / Thành phố / Khu vực (phân biệt cơ sở cùng tên)';
    locInput.value = seed.location || '';
    mkField('Địa điểm / Khu vực', locInput);

    const fidInput = doc.createElement('input');
    fidInput.type = 'text';
    fidInput.className = 'tt-ol-input';
    fidInput.placeholder = 'Để trống nếu chưa lên web / chưa có Sheet';
    fidInput.value = seed.facilityId || '';
    if (isEdit) fidInput.disabled = true;
    mkField(isEdit ? 'ID cơ sở (khóa cố định)' : 'ID cơ sở (tùy chọn)', fidInput);

    let customCodeInput = null;
    if (!isEdit) {
      customCodeInput = doc.createElement('input');
      customCodeInput.type = 'text';
      customCodeInput.className = 'tt-ol-input';
      customCodeInput.placeholder = 'Để trống để hệ thống tự cấp (VD: NCC-000329)';
      mkField('Mã NCC (để trống để tự cấp không trùng)', customCodeInput);
    }

    const emailInput = doc.createElement('input');
    emailInput.type = 'email';
    emailInput.className = 'tt-ol-input';
    emailInput.placeholder = 'booking@supplier.vn (có thể để trống)';
    emailInput.value = seed.bookingEmail || '';
    mkField('Email nhận booking', emailInput);

    const verifyRow = el(doc, 'label', 'tt-ol-checkbox-row');
    const verifyCb = doc.createElement('input');
    verifyCb.type = 'checkbox';
    verifyCb.checked = Boolean(seed.bookingEmail && seed.emailVerified);
    verifyCb.disabled = !emailInput.value.trim();
    verifyRow.appendChild(verifyCb);
    verifyRow.appendChild(
      el(doc, 'span', '', 'Đánh dấu email đã xác minh (tự động điền khi Sales tạo đơn)')
    );
    mBody.appendChild(verifyRow);

    emailInput.addEventListener('input', () => {
      const hasEmail = Boolean(emailInput.value.trim());
      verifyCb.disabled = !hasEmail;
      if (!hasEmail) verifyCb.checked = false;
    });

    const notesArea = doc.createElement('textarea');
    notesArea.className = 'tt-ol-textarea';
    notesArea.placeholder = 'Ghi chú nội bộ về quy cách đặt phòng / liên hệ...';
    notesArea.value = seed.notes || '';
    mkField('Ghi chú nội bộ', notesArea);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Hủy');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const saveBtn = el(
      doc,
      'button',
      'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm',
      isEdit ? 'Lưu cập nhật' : 'Tạo nhà cung cấp'
    );
    saveBtn.type = 'button';
    saveBtn.addEventListener('click', async () => {
      const cleanName = nameInput.value.trim();
      if (!cleanName) {
        toast('Vui lòng nhập tên cơ sở / nhà cung cấp.', 'warning');
        nameInput.focus();
        return;
      }
      const cleanEmail = emailInput.value.trim().toLowerCase();
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        toast('Email nhận booking chưa đúng định dạng.', 'warning');
        emailInput.focus();
        return;
      }

      saveBtn.disabled = true;
      try {
        if (isEdit) {
          await client.updateSupplier(existing.supplierCode, {
            name: cleanName,
            serviceType: svcSel.value,
            region: locInput.value.trim(),
            bookingEmail: cleanEmail,
            emailVerified: Boolean(cleanEmail && verifyCb.checked),
            notes: notesArea.value.trim()
          });
          toast(`Đã cập nhật NCC ${existing.supplierCode}.`, 'success');
        } else {
          const payload = {
            name: cleanName,
            serviceType: svcSel.value,
            region: locInput.value.trim(),
            facilityId: fidInput.value.trim(),
            bookingEmail: cleanEmail,
            emailVerified: Boolean(cleanEmail && verifyCb.checked),
            notes: notesArea.value.trim()
          };
          const customCode = customCodeInput ? customCodeInput.value.trim().toUpperCase() : '';
          if (customCode) payload.supplierCode = customCode;
          const res = await client.createSupplier(payload);
          const createdCode = res?.supplier?.supplierCode || res?.supplierCode || customCode || 'mới';
          toast(`Đã tạo thành công NCC ${createdCode}.`, 'success');
        }
        closeModal();
        await loadSuppliers();
      } catch (err) {
        toast(err?.message || 'Không thể lưu thông tin nhà cung cấp.', 'error');
        saveBtn.disabled = false;
      }
    });

    mFoot.appendChild(cancelBtn);
    mFoot.appendChild(saveBtn);
    nameInput.focus();
  }

  async function loadSuppliers() {
    isLoading = true;
    errorMsg = '';
    refreshBtn.disabled = true;
    renderAll();

    try {
      if (!client || typeof client.listSuppliers !== 'function') {
        throw new Error('OpsClient chưa được khởi tạo.');
      }
      const res = await client.listSuppliers({ pageSize: 500 });
      if (destroyed) return;

      const rawSup = res?.suppliers || res?.items || [];
      const rawAmb = res?.ambiguousSyncQueue || res?.ambiguous || res?.queue || [];
      suppliers = Array.isArray(rawSup) ? rawSup.map(normalizeSupplier) : [];
      suppliers.sort((a, b) => a.supplierCode.localeCompare(b.supplierCode));
      ambiguousQueue = Array.isArray(rawAmb) ? rawAmb.map(normalizeAmbiguousEntry) : [];
      isLoading = false;
      errorMsg = '';
      renderAll();
    } catch (err) {
      if (destroyed) return;
      isLoading = false;
      errorMsg = err?.message || 'Lỗi kết nối máy chủ.';
      renderAll();
    } finally {
      if (!destroyed) refreshBtn.disabled = false;
    }
  }

  await loadSuppliers();
  return { destroy: cleanup };
}
