/**
 * Times Travel CTV v6.8.4 — OpsSuppliersView (src/views/ops/OpsSuppliersView.js)
 * Manages the 328+ Supplier Directory (Scheme C KS/XE/VE/MB/LT/KHAC), Pilot 3-Col Email Importer,
 * Mobile 1-Line Header + Overflow Menu + 3 KPI Badges, and Hotel Commit/LOCK 3-Tier Tracking.
 *  - 0 Emoji / 0 Dingbat / 0 external CDN, inline SVG icons only
 *  - Strictly follows OPS_UI_CONTRACT_VER
 */

import { OPS_UI_CONTRACT_VER } from '../../utils/OpsClient.js';
import {
  createOpsPageSizeState,
  renderOpsPageSizeBar,
  renderOpsLoadMoreButton
} from '../../utils/OpsPaginationBar.js';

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

const COMMIT_UNIT_LABELS = Object.freeze({
  room: 'Phòng',
  villa: 'Villa',
  voucher: 'Voucher'
});

const VERIFY_FILTERS = Object.freeze([
  { value: 'all', label: 'Tất cả trạng thái email' },
  { value: 'verified', label: 'Đã xác minh email' },
  { value: 'no_email', label: 'Chưa có email' },
  { value: 'unverified', label: 'Có email · Chờ xác minh' }
]);

const FUND_GROUP_OPTIONS = Object.freeze([
  { value: 'all', label: 'Tất cả' },
  { value: 'commit_voucher', label: 'Commit/Voucher' },
  { value: 'quy_om', label: 'Quỹ Ôm' }
]);

const FUND_GROUP_LABELS = Object.freeze({
  commit_voucher: 'Commit/Voucher',
  quy_om: 'Quỹ Ôm'
});

const SEED_CHUNK_SIZE = 100;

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

function formatShortDateVi(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
  if (!m) return String(iso || '');
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function formatCommitIntVi(val) {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}`;
}

function formatCommitDecimalVi(val) {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  const rounded = Math.round(n * 100) / 100;
  return String(rounded).replace(/\.00$/, '');
}

function formatCommitPercent(val) {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (!Number.isFinite(n)) return '—';
  return `${n}%`;
}

function formatSyncedTimestampVi(iso) {
  const raw = String(iso || '').trim();
  if (!raw) return '';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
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
  const addCircle = (cx, cy, r, fill = 'none') => {
    const c = doc.createElementNS(ns, 'circle');
    c.setAttribute('cx', String(cx));
    c.setAttribute('cy', String(cy));
    c.setAttribute('r', String(r));
    if (fill !== 'none') {
      c.setAttribute('fill', fill);
      c.setAttribute('stroke', 'none');
    }
    svg.appendChild(c);
  };

  if (kind === 'search') {
    addCircle(9, 9, 5.5);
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
  } else if (kind === 'dots') {
    addCircle(4.5, 10, 1.5, 'currentColor');
    addCircle(10, 10, 1.5, 'currentColor');
    addCircle(15.5, 10, 1.5, 'currentColor');
  } else if (kind === 'mail') {
    addPath('M3.5 5.5h13v9h-13z');
    addPath('M3.5 6l6.5 5 6.5-5');
  } else if (kind === 'tag') {
    addPath('M3.5 10.2V4.5h5.7l7.3 7.3-5.7 5.7-7.3-7.3z');
    addCircle(7, 7.5, 1, 'currentColor');
  } else if (kind === 'calendar') {
    addPath('M4 5.5h12v11H4zM7 3.5v3M13 3.5v3M4 9h12');
  } else if (kind === 'chevron') {
    addPath('M7.5 5.5L12.5 10l-5 4.5');
  }
  return svg;
}

function normalizeSupplier(raw = {}) {
  const serviceTypeRaw = String(raw.serviceType || 'hotel').toLowerCase().trim();
  const serviceType = SERVICE_TYPE_MAP[serviceTypeRaw] ? serviceTypeRaw : 'other';
  const bookingEmail = String(raw.bookingEmail || raw.email || '').trim().toLowerCase();
  const bookingCcEmails = Array.isArray(raw.bookingCcEmails)
    ? raw.bookingCcEmails.map((x) => String(x || '').trim().toLowerCase()).filter(Boolean)
    : [];
  const rawFundGroups = Array.isArray(raw.fundGroups) ? raw.fundGroups : [];
  const fundGroupSet = new Set();
  for (const fg of rawFundGroups) {
    const k = String(fg || '').trim().toLowerCase();
    if (k === 'commit_voucher' || k === 'quy_om') fundGroupSet.add(k);
  }
  if (raw.hasCommitVoucher === true) fundGroupSet.add('commit_voucher');
  if (raw.hasQuyOm === true || raw.allotmentEnabled === true) fundGroupSet.add('quy_om');
  const isPendingAmbiguous = raw.isPendingAmbiguous === true || raw.ambiguousPending === true;
  const emailVerifiedStatus = String(
    raw.emailVerifiedStatus
    || raw.emailStatus
    || (bookingEmail && raw.emailVerified === true ? 'Đã xác minh' : (bookingEmail ? 'Chờ xác minh' : 'Chưa có email'))
  ).trim();

  return {
    ...raw,
    supplierCode: String(raw.supplierCode || raw.code || raw.id || '').trim().toUpperCase(),
    facilityId: String(raw.facilityId || raw.hotelId || raw.sourceFacilityId || '').trim(),
    catalogHotelId: String(raw.catalogHotelId || '').trim(),
    catalogHotelName: String(raw.catalogHotelName || '').trim(),
    ttksId: String(raw.ttksId || '').trim(),
    name: String(raw.name || raw.supplierName || raw.facilityName || '').trim(),
    serviceType,
    location: String(raw.region || raw.location || raw.province || raw.area || raw.address || '').trim(),
    bookingEmail,
    bookingCcEmails,
    emailVerifiedStatus,
    emailVerified: Boolean(bookingEmail && (raw.emailVerified === true || normalizeFold(emailVerifiedStatus) === 'da xac minh')),
    fundGroups: isPendingAmbiguous ? [] : ['commit_voucher', 'quy_om'].filter((g) => fundGroupSet.has(g)),
    isPendingAmbiguous,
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
    globalThis?.window?.CATALOG?.hotels,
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

function parsePilot3ColText(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  const rows = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let cols;
    if (trimmed.includes('\t')) cols = trimmed.split('\t');
    else if (trimmed.includes('|')) cols = trimmed.split('|');
    else if (trimmed.includes(';')) cols = trimmed.split(';');
    else cols = trimmed.split(',');
    const clean = cols.map((c) => c.trim().replace(/^["']|["']$/g, '').trim());
    const code = clean[0] || '';
    const name = clean.length >= 3 ? (clean[1] || '') : '';
    const email = clean.length >= 3 ? (clean[2] || '') : (clean[1] || '');
    const codeFold = normalizeFold(code);
    if ((codeFold === 'ma ncc' || codeFold === 'mancc' || codeFold === 'suppliercode') && normalizeFold(email).includes('email')) {
      continue;
    }
    rows.push({ supplierCode: code, name, bookingEmail: email });
  }
  return rows;
}

function parseIntegratedAToIText(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  const rows = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let cols;
    if (line.includes('\t')) cols = line.split('\t');
    else if (line.includes('|')) cols = line.split('|');
    else cols = line.split(',');
    // Strictly slice A..I (9 columns) — Column J (index 9+) is HARD DROPPED
    const c = cols.slice(0, 9).map((x) => x.trim().replace(/^["']|["']$/g, '').trim());
    const codeFold = normalizeFold(c[0] || '').replace(/[^a-z0-9]+/g, '');
    if ((codeFold === 'mancc' || codeFold === 'suppliercode') && normalizeFold(c[4] || '').includes('email')) {
      continue;
    }
    rows.push({
      supplierCode: c[0] || '',
      supplierName: c[1] || '',
      area: c[2] || '',
      serviceType: c[3] || '',
      bookingEmail: c[4] || '',
      bookingCcEmails: c[5] || '',
      emailVerifiedStatus: c[6] || '',
      ttksId: c[7] || '',
      facilityId: c[8] || ''
    });
  }
  return rows;
}

function escapeCsvCell(val) {
  const s = String(val ?? '');
  const guarded = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",\r\n]/.test(guarded)) return `"${guarded.replace(/"/g, '""')}"`;
  return guarded;
}

function parseInitialFundGroups(raw) {
  if (!raw || raw === 'all') return [];
  const arr = Array.isArray(raw) ? raw : String(raw).split(/[,;]/);
  const out = [];
  for (const x of arr) {
    const v = String(x || '').trim().toLowerCase();
    if ((v === 'commit_voucher' || v === 'quy_om') && !out.includes(v)) out.push(v);
  }
  return out;
}

export async function renderOpsSuppliersView(hostEl, ctx = {}, params = {}) {
  if (!hostEl) return { destroy() {} };

  if (typeof hostEl.__ttSuppliersCleanup === 'function') {
    hostEl.__ttSuppliersCleanup();
    hostEl.__ttSuppliersCleanup = null;
  }

  const doc = ctx.doc || hostEl.ownerDocument || document;
  ensureCommitStylesheet(doc);
  const actor = ctx?.bootstrap?.actor || ctx?.actor || {};
  const client = ctx?.client || null;
  const canEdit = canManageSuppliers(actor);

  const state = {
    mode: params?.mode === 'ambiguous'
      ? 'ambiguous'
      : (params?.mode === 'commit_2027' ? 'commit_2027' : 'directory'),
    q: String(params?.q || ''),
    serviceType: String(params?.serviceType || 'all'),
    verifyFilter: String(params?.verifyFilter || 'all'),
    fundGroups: parseInitialFundGroups(params?.fundGroup ?? params?.fundGroups),
    commitSubTab: 'summary',
    commitUnitFilter: 'all',
    commitQuery: '',
    menuOpen: false
  };

  const pageState = createOpsPageSizeState({ defaultSize: '10', batchSize: 100 });

  let suppliers = [];
  let ambiguousQueue = [];
  let serverStats = {
    totalFacilities: 0,
    codedCount: 0,
    missingBookingEmailCount: 0,
    legacyCodeCount: 0
  };
  let isLoading = true;
  let errorMsg = '';
  let commit2027Board = null;
  let commit2027Loading = false;
  let commit2027Error = '';
  let commit2027LoadedOnce = false;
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

  const closeOverflowMenu = () => {
    state.menuOpen = false;
    overflowMenu.hidden = true;
    overflowBtn.setAttribute('aria-expanded', 'false');
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      if (state.menuOpen) closeOverflowMenu();
      else if (activeModal) closeModal();
    }
  };
  const handleOutsideClick = (e) => {
    if (state.menuOpen && !menuWrap.contains(e.target)) {
      closeOverflowMenu();
    }
  };
  doc.addEventListener('keydown', handleKeyDown);
  doc.addEventListener('click', handleOutsideClick);

  const cleanup = () => {
    destroyed = true;
    closeModal();
    doc.removeEventListener('keydown', handleKeyDown);
    doc.removeEventListener('click', handleOutsideClick);
  };
  hostEl.__ttSuppliersCleanup = cleanup;

  hostEl.innerHTML = '';
  const root = el(doc, 'section', 'tt-ops-ls-wrap tt-sup-root');
  root.setAttribute('data-ops-view', 'suppliers');
  root.setAttribute('data-ops-contract', OPS_SUPPLIERS_CONTRACT_VER);
  hostEl.appendChild(root);

  // Clean 1-line Mobile & Desktop Header (Issue #5 — zero wrapped tagline/description text)
  const head = el(doc, 'header', 'tt-sup-head-v2');
  const headLeft = el(doc, 'div', 'tt-sup-head-left');
  headLeft.appendChild(el(doc, 'p', 'tt-sup-eyebrow-desktop', 'TIMES TRAVEL / KHU LÀM VIỆC'));
  headLeft.appendChild(el(doc, 'h1', 'tt-sup-title-single', 'Nhà cung cấp'));
  head.appendChild(headLeft);

  const headActions = el(doc, 'div', 'tt-sup-head-actions-v2');

  if (canEdit) {
    const autoLinkBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm');
    autoLinkBtn.type = 'button';
    autoLinkBtn.setAttribute('data-sup-action', 'auto-link-catalog');
    autoLinkBtn.appendChild(createSvgIcon(doc, 'sync'));
    autoLinkBtn.appendChild(doc.createTextNode('Ghép danh mục bảng giá (1-1)'));
    autoLinkBtn.addEventListener('click', () => {
      closeOverflowMenu();
      openAutoLinkCatalogModal();
    });
    headActions.appendChild(autoLinkBtn);

    const createBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-sup-add-btn');
    createBtn.type = 'button';
    createBtn.setAttribute('data-sup-action', 'create');
    createBtn.appendChild(createSvgIcon(doc, 'plus'));
    createBtn.appendChild(doc.createTextNode('Thêm NCC'));
    createBtn.addEventListener('click', () => {
      closeOverflowMenu();
      openSupplierModal(null);
    });
    headActions.appendChild(createBtn);
  }

  // Overflow '...' action menu cleanly separated from '+ Thêm NCC'
  const menuWrap = el(doc, 'div', 'tt-sup-menu-wrap');
  const overflowBtn = el(doc, 'button', 'tt-sup-overflow-btn');
  overflowBtn.type = 'button';
  overflowBtn.setAttribute('aria-label', 'Thao tác khác');
  overflowBtn.setAttribute('aria-haspopup', 'menu');
  overflowBtn.setAttribute('aria-expanded', 'false');
  overflowBtn.setAttribute('data-sup-action', 'more-menu');
  overflowBtn.appendChild(createSvgIcon(doc, 'dots'));

  const overflowMenu = el(doc, 'div', 'tt-sup-menu-popover');
  overflowMenu.setAttribute('role', 'menu');
  overflowMenu.hidden = true;

  overflowBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    state.menuOpen = !state.menuOpen;
    overflowMenu.hidden = !state.menuOpen;
    overflowBtn.setAttribute('aria-expanded', state.menuOpen ? 'true' : 'false');
  });

  menuWrap.append(overflowBtn, overflowMenu);
  headActions.appendChild(menuWrap);
  head.appendChild(headActions);
  root.appendChild(head);

  function renderOverflowMenu() {
    overflowMenu.innerHTML = '';

    const addMenuItem = (iconKind, label, onClick, badgeCount = 0) => {
      const btn = el(doc, 'button', 'tt-sup-menu-item');
      btn.type = 'button';
      btn.setAttribute('role', 'menuitem');
      const left = el(doc, 'span', 'tt-sup-menu-item-left');
      left.appendChild(createSvgIcon(doc, iconKind));
      left.appendChild(doc.createTextNode(label));
      btn.appendChild(left);
      if (badgeCount > 0) {
        btn.appendChild(el(doc, 'span', 'tt-sup-menu-pill', String(badgeCount)));
      }
      btn.addEventListener('click', () => {
        closeOverflowMenu();
        onClick();
      });
      overflowMenu.appendChild(btn);
    };

    addMenuItem('refresh', 'Tải lại danh mục', () => loadSuppliers());
    addMenuItem('tag', 'Xuất bảng ánh xạ 328 NCC', () => openExportFacilityMappingModal());

    if (canEdit) {
      addMenuItem('sync', 'Ghép danh mục bảng giá (1-1)', () => openAutoLinkCatalogModal());
      addMenuItem('mail', 'Nhập Email tích hợp (Cột A..I)', () => openIntegratedEmailImportModal());
      addMenuItem('mail', 'Nhập Email NCC Pilot (3 cột)', () => openPilotEmailImportModal());
      addMenuItem('tag', 'Chuẩn hóa mã NCC (KS..KHAC)', () => openMigrateCodesModal(), serverStats.legacyCodeCount);
      addMenuItem('sync', 'Khởi tạo / Đồng bộ 328 cơ sở', () => openSeedModal());
    }
  }

  // 3 Summary KPI badges slot (Tổng cơ sở | Đã có mã | Thiếu email đặt phòng riêng)
  const kpiSlot = el(doc, 'div', 'tt-sup-kpis tt-sup-kpis-3');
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
  const commit2027Slot = el(doc, 'div', 'tt-c27-slot');
  commit2027Slot.hidden = true;
  surface.appendChild(commit2027Slot);

  const bodySlot = el(doc, 'div', 'tt-sup-body-slot');
  surface.appendChild(bodySlot);

  // Pager slot
  const pagerSlot = el(doc, 'div', 'tt-sup-pager-slot');
  surface.appendChild(pagerSlot);

  function getFilteredSuppliers() {
    const qFold = normalizeFold(state.q);
    const seen = new Set();
    return suppliers.filter((sup) => {
      if (!sup.supplierCode || seen.has(sup.supplierCode)) return false;
      seen.add(sup.supplierCode);
      if (state.serviceType !== 'all' && sup.serviceType !== state.serviceType) return false;
      if (state.fundGroups.length > 0) {
        if (sup.isPendingAmbiguous) return false;
        const matchesFund = state.fundGroups.some((fg) => Array.isArray(sup.fundGroups) && sup.fundGroups.includes(fg));
        if (!matchesFund) return false;
      }
      const v = getVerificationStatus(sup).key;
      if (state.verifyFilter !== 'all' && v !== state.verifyFilter) return false;
      if (qFold) {
        const hay = normalizeFold([
          sup.supplierCode,
          sup.legacySupplierCode,
          sup.name,
          sup.facilityId,
          sup.ttksId,
          sup.location,
          sup.bookingEmail,
          Array.isArray(sup.bookingCcEmails) ? sup.bookingCcEmails.join(' ') : '',
          SERVICE_TYPE_MAP[sup.serviceType] || ''
        ].join(' '));
        if (!hay.includes(qFold)) return false;
      }
      return true;
    });
  }

  function renderKpis() {
    kpiSlot.innerHTML = '';
    const totalFacilities = serverStats.totalFacilities || suppliers.length;
    const codedCount = serverStats.codedCount || suppliers.filter((s) => Boolean(s.supplierCode)).length;
    const missingBookingEmailCount = serverStats.missingBookingEmailCount ?? suppliers.filter((s) => !s.bookingEmail).length;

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

    addKpi('Tổng cơ sở', totalFacilities, '', () => {
      state.mode = 'directory';
      state.verifyFilter = 'all';
      state.serviceType = 'all';
      state.fundGroups = [];
      pageState.resetVisibleLimit();
      renderAll();
    });
    addKpi('Đã có mã', codedCount, 'is-green', () => {
      state.mode = 'directory';
      state.verifyFilter = 'all';
      pageState.resetVisibleLimit();
      renderAll();
    });
    addKpi('Thiếu email đặt phòng riêng', missingBookingEmailCount, 'is-amber', () => {
      state.mode = 'directory';
      state.verifyFilter = 'no_email';
      pageState.resetVisibleLimit();
      renderAll();
    });
  }

  function shouldShowCommit2027Panel() {
    return state.mode === 'commit_2027' || (state.mode === 'directory' && state.fundGroups.includes('commit_voucher'));
  }

  async function loadCommit2027Board({ forceRefresh = false } = {}) {
    if (!client || typeof client.getCommit2027Board !== 'function') {
      commit2027Loading = false;
      commit2027Error = 'OpsClient chưa hỗ trợ getCommit2027Board.';
      renderCommit2027Panel();
      return;
    }
    commit2027Loading = true;
    commit2027Error = '';
    renderCommit2027Panel();
    try {
      const res = await client.getCommit2027Board(forceRefresh ? { forceRefresh: true } : {});
      if (destroyed) return;
      commit2027Board = res;
      commit2027LoadedOnce = true;
      commit2027Loading = false;
      commit2027Error = '';
      if (res?.canViewPerformanceAndMilestones !== true && state.commitSubTab === 'milestones') {
        state.commitSubTab = 'summary';
      }
      renderModeBar();
      renderCommit2027Panel();
    } catch (err) {
      if (destroyed) return;
      commit2027Loading = false;
      commit2027Error = err?.message || 'Không thể tải dữ liệu Commit / Voucher & Top ACC 2027.';
      renderCommit2027Panel();
    }
  }

  function renderCommit2027Panel() {
    commit2027Slot.innerHTML = '';
    if (!shouldShowCommit2027Panel()) {
      commit2027Slot.hidden = true;
      return;
    }
    commit2027Slot.hidden = false;

    const panel = el(doc, 'section', 'tt-c27-panel');
    panel.setAttribute('data-commit2027-panel', 'true');
    commit2027Slot.appendChild(panel);

    const board = commit2027Board || {};
    const canViewPerfAndMilestones = board.canViewPerformanceAndMilestones === true;
    const canMapProduct = board.canMapProduct === true && !actor?.isPersonaReadOnly;
    const syncStatus = String(board.syncStatus || 'not_synced');

    // Header
    const headRow = el(doc, 'div', 'tt-c27-head');
    const headLeft = el(doc, 'div', 'tt-c27-head-left');
    headLeft.appendChild(el(doc, 'h2', 'tt-c27-title', 'Theo dõi Commit / Voucher & Top ACC 2027'));
    const subParts = [];
    if (syncStatus === 'synced' && board.syncedAt) {
      subParts.push(`Đồng bộ lần cuối: ${formatSyncedTimestampVi(board.syncedAt)}`);
    } else if (syncStatus === 'not_synced') {
      subParts.push('Chưa đồng bộ từ file Theo dõi Commit 2027');
    }
    subParts.push('Tách bạch đơn vị Đêm / Voucher / VND · Không gộp nhóm khác đơn vị');
    headLeft.appendChild(el(doc, 'div', 'tt-c27-subtitle', subParts.join(' · ')));
    headRow.appendChild(headLeft);

    const headActs = el(doc, 'div', 'tt-c27-head-actions');
    const refreshBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm');
    refreshBtn.type = 'button';
    refreshBtn.setAttribute('data-commit2027-action', 'refresh');
    refreshBtn.disabled = commit2027Loading;
    refreshBtn.appendChild(createSvgIcon(doc, 'refresh'));
    refreshBtn.appendChild(doc.createTextNode(commit2027Loading ? 'Đang đồng bộ...' : 'Làm mới Commit 2027'));
    refreshBtn.addEventListener('click', () => loadCommit2027Board({ forceRefresh: true }));
    headActs.appendChild(refreshBtn);
    headRow.appendChild(headActs);
    panel.appendChild(headRow);

    if (commit2027Loading && !commit2027LoadedOnce) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Đang tải bảng Theo dõi Commit / Voucher & Top ACC 2027...'));
      panel.appendChild(box);
      return;
    }

    if (commit2027Error) {
      const box = el(doc, 'div', 'tt-ol-state-box is-error');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không thể tải dữ liệu Commit 2027'));
      box.appendChild(el(doc, 'div', '', commit2027Error));
      panel.appendChild(box);
      return;
    }

    // Distinct State #1: NOT SYNCED from Sheet #3
    if (syncStatus === 'not_synced') {
      const box = el(doc, 'div', 'tt-ol-state-box tt-c27-not-synced');
      box.setAttribute('data-commit2027-status', 'not_synced');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Chưa đồng bộ từ file Theo dõi Commit 2027'));
      box.appendChild(
        el(
          doc,
          'div',
          'tt-c27-state-desc',
          'Chưa có dữ liệu từ bảng tính THEO DÕI COMMIT 2027 (3 tab: Tổng hợp, Theo tháng, Mốc HĐ). Hệ thống phân biệt trạng thái chưa đồng bộ này với danh sách 0 cơ sở phù hợp.'
        )
      );
      const retryBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Thử đồng bộ lại');
      retryBtn.type = 'button';
      retryBtn.style.marginTop = '8px';
      retryBtn.addEventListener('click', () => loadCommit2027Board({ forceRefresh: true }));
      box.appendChild(retryBtn);
      panel.appendChild(box);
      return;
    }

    const mappedItems = Array.isArray(board.mappedItems) ? board.mappedItems : [];
    const unmappedItems = Array.isArray(board.unmappedItems) ? board.unmappedItems : [];
    const monthlyRows = Array.isArray(board.monthlyRows) ? board.monthlyRows : [];
    const milestones = canViewPerfAndMilestones && Array.isArray(board.milestones) ? board.milestones : [];

    // Distinct State #2: Synced but genuinely empty
    if (mappedItems.length === 0 && unmappedItems.length === 0 && monthlyRows.length === 0 && milestones.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.setAttribute('data-commit2027-status', 'empty');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', '0 cơ sở phù hợp trong bảng Theo dõi Commit 2027'));
      box.appendChild(el(doc, 'div', 'tt-c27-state-desc', 'Nguồn Commit 2027 đã đồng bộ nhưng hiện không có dòng dữ liệu nào.'));
      panel.appendChild(box);
      return;
    }

    // Separate unit KPI summary strip (strictly separated: Đêm vs Voucher vs VND, NEVER summed together!)
    const allSummaryItems = [...mappedItems, ...unmappedItems];
    const unitBuckets = ['Đêm', 'Voucher', 'VND'];
    const unitStrip = el(doc, 'div', 'tt-c27-unit-strip');
    for (const u of unitBuckets) {
      const bucketItems = allSummaryItems.filter((it) => (it.unit || 'Đêm') === u);
      const commitOnly = bucketItems.filter((it) => it.category !== 'top_acc');
      const topAccCount = bucketItems.filter((it) => it.category === 'top_acc').length;
      const hasCommitVal = commitOnly.some((it) => it.commitAmount !== null && it.commitAmount !== undefined);
      const hasSoldVal = bucketItems.some((it) => it.soldAmount !== null && it.soldAmount !== undefined);
      const hasRemVal = commitOnly.some((it) => it.remainingAmount !== null && it.remainingAmount !== undefined);
      const sumCommit = hasCommitVal ? commitOnly.reduce((acc, it) => acc + (Number(it.commitAmount) || 0), 0) : null;
      const sumSold = hasSoldVal ? bucketItems.reduce((acc, it) => acc + (Number(it.soldAmount) || 0), 0) : null;
      const sumRem = hasRemVal ? commitOnly.reduce((acc, it) => acc + (Number(it.remainingAmount) || 0), 0) : null;

      const uCard = el(doc, 'div', 'tt-c27-unit-card');
      uCard.setAttribute('data-commit2027-unit-card', u);
      const uHead = el(doc, 'div', 'tt-c27-unit-card-head');
      uHead.appendChild(el(doc, 'span', 'tt-c27-unit-pill', u));
      const countText = topAccCount > 0
        ? `${bucketItems.length} mã (${topAccCount} Top ACC)`
        : `${bucketItems.length} mã`;
      uHead.appendChild(el(doc, 'span', 'tt-c27-unit-count', countText));
      uCard.appendChild(uHead);

      const metrics = el(doc, 'div', 'tt-c27-unit-metrics');
      const addM = (lbl, val) => {
        const m = el(doc, 'div', 'tt-c27-unit-metric');
        m.appendChild(el(doc, 'span', 'tt-c27-unit-mk', lbl));
        m.appendChild(el(doc, 'strong', 'tt-c27-unit-mv', val));
        metrics.appendChild(m);
      };
      addM('Cam kết / Đã mua', sumCommit !== null ? formatCommitIntVi(sumCommit) : '—');
      addM('Đã bán', sumSold !== null ? formatCommitIntVi(sumSold) : '—');
      addM('Còn lại', sumRem !== null ? formatCommitIntVi(sumRem) : '—');
      uCard.appendChild(metrics);
      unitStrip.appendChild(uCard);
    }
    panel.appendChild(unitStrip);

    // 3 Sub-tabs: Tổng hợp | Theo tháng | Mốc HĐ (Mốc HĐ strictly hidden for Sales!)
    const tabRow = el(doc, 'div', 'tt-c27-subtabs');
    tabRow.setAttribute('role', 'tablist');
    const subTabs = [
      { key: 'summary', label: `Tổng hợp (${allSummaryItems.length})` },
      { key: 'monthly', label: `Theo tháng (${monthlyRows.length})` }
    ];
    if (canViewPerfAndMilestones) {
      subTabs.push({ key: 'milestones', label: `Mốc HĐ (${milestones.length})` });
    }
    if (!subTabs.some((t) => t.key === state.commitSubTab)) {
      state.commitSubTab = 'summary';
    }
    for (const t of subTabs) {
      const tb = el(doc, 'button', `tt-c27-subtab${state.commitSubTab === t.key ? ' is-active' : ''}`, t.label);
      tb.type = 'button';
      tb.setAttribute('role', 'tab');
      tb.setAttribute('data-commit2027-tab', t.key);
      tb.setAttribute('aria-selected', state.commitSubTab === t.key ? 'true' : 'false');
      tb.addEventListener('click', () => {
        state.commitSubTab = t.key;
        renderCommit2027Panel();
      });
      tabRow.appendChild(tb);
    }
    panel.appendChild(tabRow);

    // Unit filter + search bar for Summary & Monthly tabs
    if (state.commitSubTab === 'summary' || state.commitSubTab === 'monthly') {
      const toolbar = el(doc, 'div', 'tt-c27-toolbar');
      const unitFilterWrap = el(doc, 'div', 'tt-c27-unit-filters');
      for (const uOpt of [{ k: 'all', l: 'Tất cả đơn vị' }, { k: 'Đêm', l: 'Đêm' }, { k: 'Voucher', l: 'Voucher' }, { k: 'VND', l: 'VND' }]) {
        const uBtn = el(
          doc,
          'button',
          `tt-ol-btn tt-ol-btn-sm ${state.commitUnitFilter === uOpt.k ? 'tt-ol-btn-primary' : 'tt-ol-btn-soft'}`,
          uOpt.l
        );
        uBtn.type = 'button';
        uBtn.setAttribute('data-commit2027-unit-filter', uOpt.k);
        uBtn.addEventListener('click', () => {
          state.commitUnitFilter = uOpt.k;
          renderCommit2027Panel();
        });
        unitFilterWrap.appendChild(uBtn);
      }
      toolbar.appendChild(unitFilterWrap);

      const qInput = doc.createElement('input');
      qInput.type = 'search';
      qInput.className = 'tt-ol-input tt-c27-search';
      qInput.placeholder = 'Lọc Mã SP, tên KS, mã NCC...';
      qInput.setAttribute('aria-label', 'Tìm trong bảng Commit 2027');
      qInput.value = state.commitQuery;
      qInput.addEventListener('input', () => {
        state.commitQuery = qInput.value;
        renderCommit2027Panel();
      });
      toolbar.appendChild(qInput);
      panel.appendChild(toolbar);
    }

    const qCommitFold = normalizeFold(state.commitQuery);
    const matchesCommitFilter = (it) => {
      if (state.commitUnitFilter !== 'all' && (it.unit || 'Đêm') !== state.commitUnitFilter) return false;
      if (!qCommitFold) return true;
      const hay = normalizeFold([
        it.productCode,
        it.sourceHotelName,
        it.hotelName,
        it.supplierCode,
        it.supplierName,
        it.categoryLabel,
        it.note
      ].join(' '));
      return hay.includes(qCommitFold);
    };

    const buildCategoryBadge = (it) => {
      const cat = String(it.category || 'commit');
      const cls = cat === 'top_acc'
        ? 'tt-c27-cat-badge is-top-acc'
        : (cat === 'voucher' ? 'tt-c27-cat-badge is-voucher' : 'tt-c27-cat-badge is-commit');
      const lbl = cat === 'top_acc' ? 'Top ACC' : (cat === 'voucher' ? 'Voucher' : 'Commit');
      const badge = el(doc, 'span', cls, lbl);
      badge.setAttribute('data-commit2027-category', cat);
      return badge;
    };

    const appendSummaryRowCells = (tr, it, { showSupplier = true } = {}) => {
      const isTopAcc = it.category === 'top_acc';

      const tdSp = doc.createElement('td');
      tdSp.appendChild(el(doc, 'span', 'tt-sup-code', it.productCode || '—'));
      if (showSupplier && it.supplierCode) {
        tdSp.appendChild(el(doc, 'div', 'tt-sup-fid', `NCC: ${it.supplierCode}`));
      }
      tr.appendChild(tdSp);

      const tdName = doc.createElement('td');
      tdName.appendChild(el(doc, 'div', 'tt-ol-num-strong', showSupplier && it.supplierName ? it.supplierName : (it.sourceHotelName || '—')));
      if (showSupplier && it.supplierName && it.sourceHotelName && it.supplierName !== it.sourceHotelName) {
        tdName.appendChild(el(doc, 'div', 'tt-ol-td-staff-branch', `Sheet: ${it.sourceHotelName}`));
      }
      if (it.note) {
        tdName.appendChild(el(doc, 'div', 'tt-ol-meta-hint', it.note));
      }
      tr.appendChild(tdName);

      const tdCat = doc.createElement('td');
      tdCat.appendChild(buildCategoryBadge(it));
      tr.appendChild(tdCat);

      const tdUnit = doc.createElement('td');
      tdUnit.appendChild(el(doc, 'span', 'tt-c27-unit-pill', it.unit || 'Đêm'));
      tr.appendChild(tdUnit);

      // Top ACC NEVER shows 0/0 or fake Commit target
      tr.appendChild(el(doc, 'td', 'tt-c27-num', isTopAcc ? '—' : formatCommitIntVi(it.commitAmount)));

      const tdSold = el(doc, 'td', 'tt-c27-num');
      tdSold.appendChild(el(doc, 'strong', '', formatCommitIntVi(it.soldAmount)));
      if (it.unit === 'Đêm' && Number(it.liveConfirmedCodeNights || 0) > 0) {
        tdSold.appendChild(el(doc, 'div', 'tt-ol-meta-hint', `+${it.liveConfirmedCodeNights} đêm CODE live`));
      }
      tr.appendChild(tdSold);

      tr.appendChild(el(doc, 'td', 'tt-c27-num', isTopAcc ? '—' : formatCommitIntVi(it.remainingAmount)));

      if (canViewPerfAndMilestones) {
        tr.appendChild(el(doc, 'td', 'tt-c27-num', isTopAcc ? '—' : formatCommitPercent(it.percentAchieved)));
      }
    };

    if (state.commitSubTab === 'summary') {
      const filteredMapped = mappedItems.filter(matchesCommitFilter);
      const filteredUnmapped = unmappedItems.filter(matchesCommitFilter);

      // 1. Mapped Commit / Voucher / Top ACC 2027 Table
      const mapHead = el(doc, 'div', 'tt-c27-sec-head');
      mapHead.appendChild(el(doc, 'h3', 'tt-c27-sec-title', `Đã ghép mã NCC (${filteredMapped.length})`));
      mapHead.appendChild(
        el(
          doc,
          'span',
          'tt-ol-meta-hint',
          'Đơn chưa có CODE xác nhận từ KS tuyệt đối không trừ Commit · Top ACC chỉ hiển thị thực bán + đơn vị.'
        )
      );
      panel.appendChild(mapHead);

      if (filteredMapped.length === 0) {
        const emptyMap = el(doc, 'div', 'tt-ol-state-box tt-c27-compact-box');
        emptyMap.appendChild(
          el(
            doc,
            'div',
            '',
            mappedItems.length === 0
              ? 'Chưa có Mã SP nào được ghép vào danh mục NCC nội bộ. Hãy ghép mã ở cụm "Chưa ghép mã" bên dưới.'
              : '0 cơ sở phù hợp với bộ lọc hiện tại.'
          )
        );
        panel.appendChild(emptyMap);
      } else {
        const tWrap = el(doc, 'div', 'tt-c27-table-wrap');
        const tbl = el(doc, 'table', 'tt-c27-table');
        tbl.setAttribute('data-commit2027-mapped-table', 'true');
        const thead = doc.createElement('thead');
        const hr = doc.createElement('tr');
        const cols = ['Mã SP / NCC', 'Cơ sở / Khách sạn', 'Phân loại', 'Đơn vị', 'Cam kết / Đã mua', 'Đã bán', 'Còn lại'];
        if (canViewPerfAndMilestones) cols.push('% đạt');
        for (const c of cols) hr.appendChild(el(doc, 'th', '', c));
        thead.appendChild(hr);
        tbl.appendChild(thead);

        const tbody = doc.createElement('tbody');
        for (const it of filteredMapped) {
          const tr = doc.createElement('tr');
          tr.setAttribute('data-commit2027-row', it.productCode);
          appendSummaryRowCells(tr, it, { showSupplier: true });
          tbody.appendChild(tr);
        }
        tbl.appendChild(tbody);
        tWrap.appendChild(tbl);
        panel.appendChild(tWrap);
      }

      // 2. Unmapped Products Cluster: Chưa ghép mã (N)
      if (unmappedItems.length > 0) {
        const unmWrap = el(doc, 'div', 'tt-c27-unmapped-box');
        unmWrap.setAttribute('data-commit2027-unmapped', 'true');
        const unmHead = el(doc, 'div', 'tt-c27-sec-head');
        unmHead.appendChild(el(doc, 'h3', 'tt-c27-sec-title is-warn', `Chưa ghép mã (${unmappedItems.length})`));
        unmHead.appendChild(
          el(
            doc,
            'span',
            'tt-ol-meta-hint',
            canMapProduct
              ? 'Giữ nguyên 100% số liệu gốc từ file nguồn (không tự ghép theo tên hay mã Tourkit). Chọn đúng cơ sở và nhấn "Ghép mã".'
              : 'Các Mã SP từ file nguồn đang chờ Quản lý / Phòng Sản phẩm ghép vào mã NCC chuẩn.'
          )
        );
        unmWrap.appendChild(unmHead);

        if (filteredUnmapped.length === 0) {
          unmWrap.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Không có dòng chưa ghép nào khớp từ khóa/đơn vị đang lọc.'));
        } else {
          const uTableWrap = el(doc, 'div', 'tt-c27-table-wrap');
          const uTbl = el(doc, 'table', 'tt-c27-table');
          uTbl.setAttribute('data-commit2027-unmapped-table', 'true');
          const uThead = doc.createElement('thead');
          const uHr = doc.createElement('tr');
          const uCols = ['Mã SP', 'Tên nguồn (Sheet)', 'Phân loại', 'Đơn vị', 'Cam kết / Đã mua', 'Đã bán', 'Còn lại'];
          if (canViewPerfAndMilestones) uCols.push('% đạt');
          if (canMapProduct) uCols.push('Ghép vào danh mục NCC');
          for (const c of uCols) uHr.appendChild(el(doc, 'th', '', c));
          uThead.appendChild(uHr);
          uTbl.appendChild(uThead);

          const uTbody = doc.createElement('tbody');
          for (const it of filteredUnmapped) {
            const tr = doc.createElement('tr');
            tr.setAttribute('data-commit2027-unmapped-row', it.productCode);
            appendSummaryRowCells(tr, it, { showSupplier: false });

            if (canMapProduct) {
              const tdMap = doc.createElement('td');
              const mapCtrls = el(doc, 'div', 'tt-c27-map-controls');
              const sel = doc.createElement('select');
              sel.className = 'tt-ol-select tt-c27-map-select';
              sel.setAttribute('aria-label', `Chọn NCC cho ${it.productCode}`);
              sel.setAttribute('data-commit2027-map-select', it.productCode);

              const opt0 = doc.createElement('option');
              opt0.value = '';
              opt0.textContent = '-- Chọn cơ sở NCC --';
              sel.appendChild(opt0);

              for (const sup of suppliers) {
                const o = doc.createElement('option');
                o.value = sup.supplierCode;
                o.textContent = `${sup.supplierCode} — ${sup.name}${sup.location ? ` (${sup.location})` : ''}`;
                sel.appendChild(o);
              }

              const mapBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Ghép mã');
              mapBtn.type = 'button';
              mapBtn.setAttribute('data-commit2027-map-btn', it.productCode);
              mapBtn.addEventListener('click', async () => {
                const chosenCode = sel.value;
                if (!chosenCode) {
                  toast(`Vui lòng chọn đúng cơ sở NCC để ghép cho ${it.productCode}.`, 'warning');
                  return;
                }
                mapBtn.disabled = true;
                try {
                  await client.mapCommit2027Product({
                    productCode: it.productCode,
                    supplierCode: chosenCode
                  });
                  toast(`Đã ghép ${it.productCode} vào ${chosenCode}.`, 'success');
                  await Promise.all([loadCommit2027Board(), loadSuppliers()]);
                } catch (err) {
                  toast(err?.message || 'Không thể ghép mã Commit 2027.', 'error');
                  mapBtn.disabled = false;
                }
              });

              mapCtrls.append(sel, mapBtn);
              tdMap.appendChild(mapCtrls);
              tr.appendChild(tdMap);
            }

            uTbody.appendChild(tr);
          }
          uTbl.appendChild(uTbody);
          uTableWrap.appendChild(uTbl);
          unmWrap.appendChild(uTableWrap);
        }

        panel.appendChild(unmWrap);
      }
    } else if (state.commitSubTab === 'monthly') {
      const mappedBySp = new Map();
      for (const it of mappedItems) mappedBySp.set(it.productCode, it);
      const filteredMonthly = monthlyRows.filter((m) => {
        const linked = mappedBySp.get(m.productCode);
        return matchesCommitFilter({
          productCode: m.productCode,
          hotelName: m.hotelName,
          supplierCode: linked?.supplierCode || '',
          supplierName: linked?.supplierName || '',
          unit: m.unit || linked?.unit || 'Đêm'
        });
      });

      if (filteredMonthly.length === 0) {
        const box = el(doc, 'div', 'tt-ol-state-box tt-c27-compact-box');
        box.appendChild(el(doc, 'div', '', '0 dòng theo tháng phù hợp với bộ lọc hiện tại.'));
        panel.appendChild(box);
      } else {
        const mWrap = el(doc, 'div', 'tt-c27-table-wrap');
        const mTbl = el(doc, 'table', 'tt-c27-table tt-c27-monthly-table');
        mTbl.setAttribute('data-commit2027-monthly-table', 'true');
        const mThead = doc.createElement('thead');
        const mHr = doc.createElement('tr');
        const mCols = ['Mã SP / Cơ sở', 'Đơn vị', 'Tổng năm'];
        for (let m = 1; m <= 12; m++) mCols.push(`T${m}`);
        for (const c of mCols) mHr.appendChild(el(doc, 'th', '', c));
        mThead.appendChild(mHr);
        mTbl.appendChild(mThead);

        const mTbody = doc.createElement('tbody');
        for (const row of filteredMonthly) {
          const linked = mappedBySp.get(row.productCode);
          const tr = doc.createElement('tr');
          const tdInfo = doc.createElement('td');
          tdInfo.appendChild(el(doc, 'span', 'tt-sup-code', row.productCode || '—'));
          tdInfo.appendChild(
            el(doc, 'div', 'tt-ol-num-strong', linked?.supplierName || row.hotelName || '—')
          );
          if (linked?.supplierCode) {
            tdInfo.appendChild(el(doc, 'div', 'tt-sup-fid', `NCC: ${linked.supplierCode}`));
          } else {
            tdInfo.appendChild(el(doc, 'div', 'tt-c27-unmapped-tag', 'Chưa ghép mã'));
          }
          tr.appendChild(tdInfo);

          const tdU = doc.createElement('td');
          tdU.appendChild(el(doc, 'span', 'tt-c27-unit-pill', row.unit || 'Đêm'));
          tr.appendChild(tdU);

          tr.appendChild(el(doc, 'td', 'tt-c27-num tt-ol-num-strong', formatCommitIntVi(row.soldYear)));
          const monthsObj = row.monthsByStayDate && typeof row.monthsByStayDate === 'object' ? row.monthsByStayDate : {};
          for (let m = 1; m <= 12; m++) {
            tr.appendChild(el(doc, 'td', 'tt-c27-num', formatCommitIntVi(monthsObj[`T${m}`])));
          }
          mTbody.appendChild(tr);
        }
        mTbl.appendChild(mTbody);
        mWrap.appendChild(mTbl);
        panel.appendChild(mWrap);
      }
    } else if (state.commitSubTab === 'milestones' && canViewPerfAndMilestones) {
      if (milestones.length === 0) {
        const box = el(doc, 'div', 'tt-ol-state-box tt-c27-compact-box');
        box.appendChild(el(doc, 'div', '', 'Chưa có dữ liệu Mốc HĐ trong bảng Theo dõi Commit 2027.'));
        panel.appendChild(box);
      } else {
        const msWrap = el(doc, 'div', 'tt-c27-table-wrap');
        const msTbl = el(doc, 'table', 'tt-c27-table');
        msTbl.setAttribute('data-commit2027-milestones-table', 'true');
        const msThead = doc.createElement('thead');
        const msHr = doc.createElement('tr');
        const msCols = [
          'Khách sạn / NCC',
          'Kỳ mốc',
          'Mục tiêu gốc (Tr)',
          'Dồn thiếu (Tr)',
          'Mục tiêu hiệu lực (Tr)',
          'Đã bán (Tr)',
          'Chênh lệch dự kiến (Tr)',
          'KS đối soát (VND)',
          'Chênh lệch sau ĐS (Tr)'
        ];
        for (const c of msCols) msHr.appendChild(el(doc, 'th', '', c));
        msThead.appendChild(msHr);
        msTbl.appendChild(msThead);

        const msTbody = doc.createElement('tbody');
        for (const ms of milestones) {
          const tr = doc.createElement('tr');
          tr.appendChild(el(doc, 'td', 'tt-ol-num-strong', ms.hotelName || '—'));
          tr.appendChild(el(doc, 'td', '', ms.period || '—'));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatCommitDecimalVi(ms.baseTargetMillion)));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatCommitDecimalVi(ms.carryShortfallMillion)));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatCommitDecimalVi(ms.effectiveTargetMillion)));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatCommitDecimalVi(ms.soldMillion)));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatCommitDecimalVi(ms.projectedGapMillion)));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatCommitIntVi(ms.hotelReconciledVnd)));
          tr.appendChild(el(doc, 'td', 'tt-c27-num', formatCommitDecimalVi(ms.postReconcileGapMillion)));
          msTbody.appendChild(tr);
        }
        msTbl.appendChild(msTbody);
        msWrap.appendChild(msTbl);
        panel.appendChild(msWrap);
      }
    }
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

    const btnCommit2027 = el(doc, 'button', `tt-sup-mode-btn${state.mode === 'commit_2027' ? ' is-active' : ''}`);
    btnCommit2027.type = 'button';
    btnCommit2027.setAttribute('data-sup-mode', 'commit_2027');
    btnCommit2027.appendChild(doc.createTextNode('Commit / Top ACC 2027'));
    if (Number(commit2027Board?.unmappedCount || 0) > 0) {
      btnCommit2027.appendChild(el(doc, 'span', 'tt-sup-queue-badge', String(commit2027Board.unmappedCount)));
    }
    btnCommit2027.addEventListener('click', () => {
      state.mode = 'commit_2027';
      renderAll();
      if (!commit2027LoadedOnce && !commit2027Loading) {
        loadCommit2027Board();
      }
    });
    modeBar.appendChild(btnCommit2027);

    const btnAmb = el(doc, 'button', `tt-sup-mode-btn${state.mode === 'ambiguous' ? ' is-active' : ''}`);
    btnAmb.type = 'button';
    btnAmb.appendChild(doc.createTextNode('Khớp mơ hồ'));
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
    sInput.placeholder = 'Tìm mã NCC (KS0001...), tên cơ sở, ID, địa điểm, email...';
    sInput.setAttribute('aria-label', 'Tìm kiếm nhà cung cấp');
    sInput.value = state.q;
    sInput.addEventListener('input', () => {
      state.q = sInput.value;
      pageState.resetVisibleLimit();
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
      pageState.resetVisibleLimit();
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
      pageState.resetVisibleLimit();
      renderDirectoryList();
    });
    row.appendChild(verSel);

    // Issue #4: Fund Group filter ("Nhóm quỹ": Tất cả | Commit/Voucher | Quỹ Ôm — multi-select union, zero duplicate rows)
    const fundWrap = el(doc, 'div', 'tt-sup-fund-filter');
    fundWrap.setAttribute('role', 'group');
    fundWrap.setAttribute('aria-label', 'Lọc theo Nhóm quỹ');
    fundWrap.style.display = 'inline-flex';
    fundWrap.style.flexWrap = 'wrap';
    fundWrap.style.alignItems = 'center';
    fundWrap.style.gap = '6px';

    const fundLbl = el(doc, 'span', 'tt-ol-meta-hint', 'Nhóm quỹ:');
    fundLbl.style.fontWeight = '600';
    fundWrap.appendChild(fundLbl);

    for (const opt of FUND_GROUP_OPTIONS) {
      const isSelected = opt.value === 'all'
        ? state.fundGroups.length === 0
        : state.fundGroups.includes(opt.value);
      const btn = el(
        doc,
        'button',
        `tt-ol-btn tt-ol-btn-sm ${isSelected ? 'tt-ol-btn-primary' : 'tt-ol-btn-soft'}`,
        opt.label
      );
      btn.type = 'button';
      btn.setAttribute('data-fund-filter', opt.value);
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      btn.addEventListener('click', () => {
        if (opt.value === 'all') {
          state.fundGroups = [];
        } else if (state.fundGroups.includes(opt.value)) {
          state.fundGroups = state.fundGroups.filter((g) => g !== opt.value);
        } else {
          state.fundGroups = [...state.fundGroups, opt.value];
        }
        pageState.resetVisibleLimit();
        renderDirectoryFilters();
        renderCommit2027Panel();
        renderDirectoryList();
        if (state.fundGroups.includes('commit_voucher') && !commit2027LoadedOnce && !commit2027Loading) {
          loadCommit2027Board();
        }
      });
      fundWrap.appendChild(btn);
    }
    row.appendChild(fundWrap);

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
    const sliced = pageState.slice(filtered);
    const pageRows = sliced.items;

    metaRow.appendChild(
      renderOpsPageSizeBar({
        doc,
        totalCount: sliced.totalCount,
        shownCount: sliced.shownCount,
        unitLabel: 'cơ sở',
        pageSize: sliced.pageSize,
        extraClass: 'ops-fin-page-size-bar',
        onPageSizeChange: (nextSize) => {
          pageState.setPageSize(nextSize);
          renderDirectoryList();
        }
      })
    );
    metaRow.appendChild(
      el(
        doc,
        'div',
        'tt-ol-meta-hint',
        'Nhấn tên cơ sở hoặc "Số đêm / Chi tiết" để xem lịch sử đêm phòng & quỹ Commit/LOCK.'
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
            ? 'Bạn có thể nhấn "+ Thêm NCC" hoặc mở menu "..." để khởi tạo / nhập email.'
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

      const nameH = el(doc, 'h2', 'tt-sup-card-name');
      const nameBtn = el(doc, 'button', 'tt-sup-name-btn', sup.name || 'Chưa có tên');
      nameBtn.type = 'button';
      nameBtn.addEventListener('click', () => openSupplierDetailModal(sup));
      nameH.appendChild(nameBtn);
      card.appendChild(nameH);

      if (sup.location) {
        card.appendChild(el(doc, 'div', 'tt-sup-card-loc', sup.location));
      }

      if (sup.bookingEmail) {
        card.appendChild(el(doc, 'div', 'tt-sup-email', sup.bookingEmail));
      } else {
        card.appendChild(el(doc, 'div', 'tt-sup-email-empty', 'Chưa có email đặt phòng riêng'));
      }
      if (Array.isArray(sup.bookingCcEmails) && sup.bookingCcEmails.length > 0) {
        card.appendChild(el(doc, 'div', 'tt-ol-meta-hint', `CC NCC: ${sup.bookingCcEmails.join('; ')}`));
      }
      if (Array.isArray(sup.fundGroups) && sup.fundGroups.length > 0) {
        const fgRow = el(doc, 'div', 'tt-ol-head-actions');
        fgRow.style.marginTop = '4px';
        for (const fg of sup.fundGroups) {
          fgRow.appendChild(el(doc, 'span', 'tt-sup-svc-pill', FUND_GROUP_LABELS[fg] || fg));
        }
        card.appendChild(fgRow);
      }

      const cFoot = el(doc, 'div', 'tt-sup-card-foot');
      cFoot.appendChild(el(doc, 'span', `tt-ol-badge ${ver.cls}`, ver.label));

      const actWrap = el(doc, 'div', 'tt-ol-head-actions');
      const detailBtn = el(
        doc,
        'button',
        'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm',
        sup.serviceType === 'hotel' ? 'Số đêm & Commit' : 'Chi tiết'
      );
      detailBtn.type = 'button';
      detailBtn.addEventListener('click', () => openSupplierDetailModal(sup));
      actWrap.appendChild(detailBtn);

      if (canEdit) {
        const editBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Sửa');
        editBtn.type = 'button';
        editBtn.addEventListener('click', () => openSupplierModal(sup));
        actWrap.appendChild(editBtn);
      }
      cFoot.appendChild(actWrap);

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
    const headers = ['Mã NCC', 'Tên cơ sở / NCC', 'Loại dịch vụ', 'Email nhận booking', 'Trạng thái', 'Thao tác'];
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
      const nameWrap = el(doc, 'div', 'tt-ol-num-strong');
      const nameBtn = el(doc, 'button', 'tt-sup-name-btn', sup.name || 'Chưa có tên');
      nameBtn.type = 'button';
      nameBtn.addEventListener('click', () => openSupplierDetailModal(sup));
      nameWrap.appendChild(nameBtn);
      tdName.appendChild(nameWrap);
      if (sup.location) {
        tdName.appendChild(el(doc, 'div', 'tt-ol-td-staff-branch', sup.location));
      }
      tr.appendChild(tdName);

      const tdSvc = doc.createElement('td');
      tdSvc.appendChild(el(doc, 'span', 'tt-sup-svc-pill', SERVICE_TYPE_MAP[sup.serviceType] || 'Khác'));
      if (Array.isArray(sup.fundGroups) && sup.fundGroups.length > 0) {
        for (const fg of sup.fundGroups) {
          const pill = el(doc, 'span', 'tt-ol-badge st-confirmed', FUND_GROUP_LABELS[fg] || fg);
          pill.style.marginLeft = '4px';
          tdSvc.appendChild(pill);
        }
      }
      tr.appendChild(tdSvc);

      const tdEmail = doc.createElement('td');
      if (sup.bookingEmail) {
        tdEmail.appendChild(el(doc, 'div', 'tt-sup-email', sup.bookingEmail));
      } else {
        tdEmail.appendChild(el(doc, 'div', 'tt-sup-email-empty', 'Chưa có email'));
      }
      if (Array.isArray(sup.bookingCcEmails) && sup.bookingCcEmails.length > 0) {
        tdEmail.appendChild(el(doc, 'div', 'tt-ol-meta-hint', `CC: ${sup.bookingCcEmails.join('; ')}`));
      }
      tr.appendChild(tdEmail);

      const tdVer = doc.createElement('td');
      tdVer.appendChild(el(doc, 'span', `tt-ol-badge ${ver.cls}`, ver.label));
      tr.appendChild(tdVer);

      const tdAct = doc.createElement('td');
      const actWrap = el(doc, 'div', 'tt-ol-head-actions');
      const detailBtn = el(
        doc,
        'button',
        'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm',
        sup.serviceType === 'hotel' ? 'Theo dõi số đêm' : 'Chi tiết'
      );
      detailBtn.type = 'button';
      detailBtn.addEventListener('click', () => openSupplierDetailModal(sup));
      actWrap.appendChild(detailBtn);

      if (canEdit) {
        if (sup.bookingEmail) {
          const vBtn = el(
            doc,
            'button',
            'tt-ol-btn tt-ol-btn-sm',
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
      }
      tdAct.appendChild(actWrap);
      tr.appendChild(tdAct);

      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    bodySlot.appendChild(tableWrap);

    // Progressive load-more button when "Toàn bộ" has additional batches
    if (sliced.isProgressiveAll && sliced.hasMore) {
      const moreBtn = renderOpsLoadMoreButton({
        doc,
        remainingCount: sliced.remainingCount,
        batchSize: 100,
        unitLabel: 'cơ sở',
        onLoadMore: () => {
          pageState.loadMore();
          renderDirectoryList();
        }
      });
      if (moreBtn) pagerSlot.appendChild(moreBtn);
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
      ].filter(Boolean).join(' · ');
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

        const addedCodes = new Set();
        for (const cand of entry.candidates) {
          const code = String(cand?.supplierCode || cand || '').trim().toUpperCase();
          if (!code || addedCodes.has(code)) continue;
          addedCodes.add(code);
          const match = suppliers.find((s) => s.supplierCode === code);
          const o = doc.createElement('option');
          o.value = code;
          o.textContent = `[Gợi ý] ${code} — ${match?.name || cand?.name || code}${match?.location ? ` (${match.location})` : ''}`;
          sel.appendChild(o);
        }

        for (const sup of suppliers) {
          if (addedCodes.has(sup.supplierCode)) continue;
          const o = doc.createElement('option');
          o.value = sup.supplierCode;
          o.textContent = `${sup.supplierCode} — ${sup.name}${sup.location ? ` (${sup.location})` : ''}`;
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
    renderOverflowMenu();
    renderKpis();
    renderModeBar();
    renderDirectoryFilters();
    renderCommit2027Panel();
    if (state.mode === 'ambiguous') {
      renderAmbiguousQueue();
    } else if (state.mode === 'commit_2027') {
      metaRow.innerHTML = '';
      bodySlot.innerHTML = '';
      pagerSlot.innerHTML = '';
    } else {
      renderDirectoryList();
    }
  }

  function buildModalShell(titleText, { wide = false } = {}) {
    closeModal();
    const backdrop = el(doc, 'div', 'tt-ol-modal-backdrop');
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });

    const modal = el(doc, 'div', `tt-ol-modal${wide ? ' is-wide' : ''}`);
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

  /* ==================== HOTEL DETAIL + COMMIT & LOCK 3-TIER PANEL (ISSUE #6) ==================== */

  function openSupplierDetailModal(sup) {
    const { mBody, mFoot } = buildModalShell(`${sup.supplierCode} · ${sup.name || 'Chi tiết NCC'}`, { wide: true });

    // Top metadata card
    const metaBox = el(doc, 'div', 'tt-sup-detail-meta');
    const ver = getVerificationStatus(sup);
    const metaItems = [
      ['Mã NCC', sup.supplierCode],
      ['Loại dịch vụ', SERVICE_TYPE_MAP[sup.serviceType] || 'Khác'],
      ['Địa điểm', sup.location || 'Chưa cập nhật'],
      ['ID cơ sở', sup.facilityId || 'Chưa gắn ID'],
      ['Email đặt phòng', sup.bookingEmail || 'Chưa có email riêng'],
      ['Trạng thái email', ver.label]
    ];
    for (const [k, v] of metaItems) {
      const cell = el(doc, 'div', 'tt-sup-detail-meta-item');
      cell.appendChild(el(doc, 'span', 'tt-sup-detail-meta-k', k));
      cell.appendChild(el(doc, 'span', 'tt-sup-detail-meta-v', v));
      metaBox.appendChild(cell);
    }
    mBody.appendChild(metaBox);

    // Hotel Night Tracking & Commit / LOCK Section
    if (sup.serviceType === 'hotel') {
      const commitSection = el(doc, 'section', 'tt-commit-section');
      commitSection.setAttribute('data-commit-board', sup.supplierCode);
      mBody.appendChild(commitSection);

      let yearFilter = '';
      let selectedMonth = '';
      let editorOpen = false;
      let boardData = null;

      async function loadCommitBoard() {
        commitSection.innerHTML = '';
        commitSection.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Đang tải bảng Theo dõi số đêm & Quỹ Commit/LOCK...'));
        try {
          if (!client || typeof client.getSupplierCommitBoard !== 'function') {
            throw new Error('OpsClient chưa hỗ trợ getSupplierCommitBoard.');
          }
          const res = await client.getSupplierCommitBoard(sup.supplierCode, yearFilter ? { yearFilter } : {});
          if (destroyed || !activeModal) return;
          boardData = res;
          renderCommitBoard();
        } catch (err) {
          if (destroyed || !activeModal) return;
          commitSection.innerHTML = '';
          const errBox = el(doc, 'div', 'tt-ol-state-box is-error');
          errBox.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không thể tải dữ liệu Theo dõi số đêm'));
          errBox.appendChild(el(doc, 'div', '', err?.message || 'Lỗi kết nối máy chủ.'));
          commitSection.appendChild(errBox);
        }
      }

      function renderCommitBoard() {
        commitSection.innerHTML = '';
        const contract = boardData?.contract || {};
        const rec = boardData?.reconciliation || {};
        const hasCommit = rec.hasCommitContract === true;
        const unitLabel = COMMIT_UNIT_LABELS[contract.unit] || rec.unit || 'Phòng';

        // Header + Year Filter + Edit Toggle
        const headBar = el(doc, 'div', 'tt-commit-head');
        const titleGrp = el(doc, 'div', 'tt-commit-title-group');
        titleGrp.appendChild(createSvgIcon(doc, 'calendar'));
        titleGrp.appendChild(el(doc, 'h3', 'tt-commit-title', 'Theo dõi số đêm & Quỹ Commit / LOCK'));
        if (hasCommit) {
          const apStatus = String(contract.approvalStatus || 'approved');
          const badgeCls = apStatus === 'approved' ? 'st-confirmed' : (apStatus === 'rejected' ? 'st-cancelled' : 'st-waiting_supplier');
          const badgeTxt = apStatus === 'approved' ? 'Đã duyệt Commit' : (apStatus === 'rejected' ? 'Từ chối thay đổi' : 'Chờ Founder duyệt');
          titleGrp.appendChild(el(doc, 'span', `tt-ol-badge ${badgeCls}`, badgeTxt));
        }
        headBar.appendChild(titleGrp);

        const controls = el(doc, 'div', 'tt-commit-controls');
        const yearSel = doc.createElement('select');
        yearSel.className = 'tt-commit-year-sel';
        yearSel.setAttribute('aria-label', 'Lọc theo năm');
        const curYear = new Date().getFullYear();
        const yearOpts = [
          { value: '', label: 'Tất cả năm' },
          { value: String(curYear - 1), label: `Năm ${curYear - 1}` },
          { value: String(curYear), label: `Năm ${curYear}` },
          { value: String(curYear + 1), label: `Năm ${curYear + 1}` }
        ];
        for (const yo of yearOpts) {
          const o = doc.createElement('option');
          o.value = yo.value;
          o.textContent = yo.label;
          if (yearFilter === yo.value) o.selected = true;
          yearSel.appendChild(o);
        }
        yearSel.addEventListener('change', () => {
          yearFilter = yearSel.value;
          selectedMonth = '';
          loadCommitBoard();
        });
        controls.appendChild(yearSel);

        if (boardData?.canEditCommit) {
          const toggleEdBtn = el(
            doc,
            'button',
            'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm',
            editorOpen ? 'Ẩn cấu hình Commit/LOCK' : 'Cấu hình Commit / LOCK'
          );
          toggleEdBtn.type = 'button';
          toggleEdBtn.addEventListener('click', () => {
            editorOpen = !editorOpen;
            renderCommitBoard();
          });
          controls.appendChild(toggleEdBtn);
        }

        headBar.appendChild(controls);
        commitSection.appendChild(headBar);

        // Founder / Authorized Delegate Approval Bar
        if (hasCommit && boardData?.canApproveCommit && contract.approvalStatus === 'pending_approval') {
          const apBar = el(doc, 'div', 'tt-commit-approve-bar');
          apBar.appendChild(
            el(
              doc,
              'span',
              '',
              `Quỹ Commit (${rec.totalCommitQuota} ${unitLabel}) đang chờ Founder / người ủy quyền duyệt.`
            )
          );
          const apActs = el(doc, 'div', 'tt-commit-approve-actions');
          const approveBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Duyệt quỹ Commit');
          approveBtn.type = 'button';
          approveBtn.setAttribute('data-commit-action', 'approve');
          approveBtn.addEventListener('click', async () => {
            approveBtn.disabled = true;
            try {
              await client.approveSupplierCommit(sup.supplierCode, { decision: 'approve' });
              toast(`Đã duyệt quỹ Commit cho ${sup.supplierCode}.`, 'success');
              await loadCommitBoard();
            } catch (err) {
              toast(err?.message || 'Không thể duyệt quỹ Commit.', 'error');
              approveBtn.disabled = false;
            }
          });
          const rejectBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Từ chối');
          rejectBtn.type = 'button';
          rejectBtn.addEventListener('click', async () => {
            rejectBtn.disabled = true;
            try {
              await client.approveSupplierCommit(sup.supplierCode, { decision: 'reject' });
              toast(`Đã từ chối thay đổi Commit của ${sup.supplierCode}.`, 'info');
              await loadCommitBoard();
            } catch (err) {
              toast(err?.message || 'Không thể cập nhật trạng thái duyệt.', 'error');
              rejectBtn.disabled = false;
            }
          });
          apActs.append(approveBtn, rejectBtn);
          apBar.appendChild(apActs);
          commitSection.appendChild(apBar);
        }

        // Separate KPI Counters
        const kpiGrid = el(doc, 'div', 'tt-commit-kpis');
        const addMetric = (label, value, subText = '', cls = '', metricKey = '') => {
          const box = el(doc, 'div', `tt-commit-kpi ${cls}`.trim());
          if (metricKey) box.setAttribute('data-commit-metric', metricKey);
          box.appendChild(el(doc, 'div', 'tt-commit-kpi-lbl', label));
          box.appendChild(el(doc, 'div', 'tt-commit-kpi-val', String(value)));
          if (subText) box.appendChild(el(doc, 'div', 'tt-commit-kpi-sub', subText));
          kpiGrid.appendChild(box);
        };

        addMetric('Đơn đã có CODE', rec.confirmedOrdersCount || 0, 'Đã xác nhận với KS', 'is-green', 'confirmedOrders');
        addMetric(
          'Chờ xác nhận',
          rec.pendingOrdersCount || 0,
          `${rec.pendingConfirmationNights || 0} đêm chưa có CODE`,
          'is-amber',
          'pendingOrders'
        );
        addMetric(
          'Sản lượng đêm thực bán',
          rec.actualSoldNights || 0,
          'Không cộng LOCK chưa bán',
          '',
          'actualSoldNights'
        );

        // STRICT RULE: ONLY render Commit deduction & Remaining Commit when hasCommitContract === true
        // Non-Commit hotels NEVER show "Còn lại: 0"!
        if (hasCommit) {
          addMetric(
            'Đêm đã trừ Commit',
            rec.commitDeductedNights || 0,
            `Hạn mức: ${rec.totalCommitQuota || 0} ${unitLabel}`,
            'is-brand',
            'commitDeductedNights'
          );
          addMetric(
            'Đêm còn lại',
            rec.remainingCommitNights ?? 0,
            contract.validFrom || contract.validTo
              ? `Hiệu lực: ${formatShortDateVi(contract.validFrom) || '...'} – ${formatShortDateVi(contract.validTo) || '...'}`
              : `Đơn vị: ${unitLabel}`,
            'is-brand',
            'remainingCommitNights'
          );
        }
        commitSection.appendChild(kpiGrid);

        if (hasCommit) {
          const lockStrip = el(doc, 'div', 'tt-commit-lock-strip');
          const addLockCell = (k, v) => {
            const c = el(doc, 'div', 'tt-commit-lock-item');
            c.appendChild(el(doc, 'div', 'tt-commit-lock-k', k));
            c.appendChild(el(doc, 'div', 'tt-commit-lock-v', `${v} đêm`));
            lockStrip.appendChild(c);
          };
          addLockCell('LOCK đã giữ', rec.lockReservedNights || 0);
          addLockCell('Đã bán từ LOCK', rec.soldFromLockNights || 0);
          addLockCell('LOCK chưa bán', rec.lockUnsoldNights || 0);
          commitSection.appendChild(lockStrip);
        } else {
          commitSection.appendChild(
            el(
              doc,
              'div',
              'tt-commit-info-banner',
              'Khách sạn không ký hợp đồng Commit — hệ thống chỉ theo dõi số đêm phòng thực bán và đơn chờ xác nhận.'
            )
          );
        }

        // Contract & LOCK Batches Editor (Product / Manager / Admin)
        if (editorOpen && boardData?.canEditCommit) {
          commitSection.appendChild(buildCommitEditor(contract));
        }

        // Monthly Table + Inline Order Drill-down
        const months = Array.isArray(rec.months) ? rec.months : [];
        if (months.length === 0) {
          const emptyM = el(doc, 'div', 'tt-ol-state-box');
          emptyM.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Chưa phát sinh đêm phòng nào'));
          emptyM.appendChild(el(doc, 'div', '', 'Khi có đơn khách sạn thuộc cơ sở này, hệ thống sẽ tự tách đêm theo từng tháng lưu trú.'));
          commitSection.appendChild(emptyM);
          return;
        }

        const mWrap = el(doc, 'div', 'tt-commit-month-wrap');
        const mTable = el(doc, 'table', 'tt-commit-month-table');
        const mHead = doc.createElement('thead');
        const mHr = doc.createElement('tr');
        const mCols = hasCommit
          ? ['Tháng', 'Đơn có CODE', 'Chờ XN', 'Đêm thực bán', 'Trừ Commit', 'LOCK (Giữ / Bán / Chưa bán)']
          : ['Tháng', 'Đơn có CODE', 'Chờ XN', 'Đêm thực bán', 'Đêm chờ XN'];
        for (const c of mCols) mHr.appendChild(el(doc, 'th', '', c));
        mHead.appendChild(mHr);
        mTable.appendChild(mHead);

        const mBodyEl = doc.createElement('tbody');
        for (const ym of months) {
          const mRec = rec.byMonth?.[ym] || {};
          const tr = doc.createElement('tr');
          tr.className = `tt-commit-month-row${selectedMonth === ym ? ' is-selected' : ''}`;
          tr.setAttribute('data-commit-month', ym);
          tr.addEventListener('click', () => {
            selectedMonth = selectedMonth === ym ? '' : ym;
            renderCommitBoard();
          });

          const tdYm = doc.createElement('td');
          const ymBtn = el(doc, 'button', 'tt-commit-month-btn');
          ymBtn.type = 'button';
          ymBtn.appendChild(createSvgIcon(doc, 'chevron'));
          ymBtn.appendChild(doc.createTextNode(ym));
          tdYm.appendChild(ymBtn);
          tr.appendChild(tdYm);

          tr.appendChild(el(doc, 'td', '', String(mRec.confirmedOrdersCount || 0)));
          tr.appendChild(el(doc, 'td', '', String(mRec.pendingOrdersCount || 0)));
          tr.appendChild(el(doc, 'td', '', String(mRec.actualSoldNights || 0)));
          if (hasCommit) {
            tr.appendChild(el(doc, 'td', '', String(mRec.commitDeductedNights || 0)));
            tr.appendChild(
              el(
                doc,
                'td',
                '',
                `${mRec.lockReservedNights || 0} / ${mRec.soldFromLockNights || 0} / ${mRec.lockUnsoldNights || 0}`
              )
            );
          } else {
            tr.appendChild(el(doc, 'td', '', String(mRec.pendingConfirmationNights || 0)));
          }
          mBodyEl.appendChild(tr);
        }
        mTable.appendChild(mBodyEl);
        mWrap.appendChild(mTable);
        commitSection.appendChild(mWrap);

        // Inline Month Drill-down Table: Mã đơn | Khách | Hạng phòng | Số phòng | Nhận-Trả | CODE
        if (selectedMonth && rec.byMonth?.[selectedMonth]) {
          const orders = Array.isArray(rec.byMonth[selectedMonth].orders) ? rec.byMonth[selectedMonth].orders : [];
          const drillBox = el(doc, 'div', 'tt-commit-drilldown');
          drillBox.setAttribute('data-commit-drilldown', selectedMonth);

          const dHead = el(doc, 'div', 'tt-commit-drill-head');
          dHead.appendChild(el(doc, 'span', '', `Chi tiết đơn lưu trú tháng ${selectedMonth} (${orders.length} dòng)`));
          const closeDrill = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Thu gọn');
          closeDrill.type = 'button';
          closeDrill.addEventListener('click', () => {
            selectedMonth = '';
            renderCommitBoard();
          });
          dHead.appendChild(closeDrill);
          drillBox.appendChild(dHead);

          if (orders.length === 0) {
            drillBox.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Tháng này chỉ có quỹ LOCK đã giữ, chưa phát sinh đơn khách lẻ.'));
          } else {
            const dWrap = el(doc, 'div', 'tt-commit-drill-wrap');
            const dTable = el(doc, 'table', 'tt-commit-drill-table');
            const dThead = doc.createElement('thead');
            const dHr = doc.createElement('tr');
            for (const h of ['Mã đơn', 'Khách', 'Hạng phòng', 'Số phòng', 'Nhận – Trả', 'CODE']) {
              dHr.appendChild(el(doc, 'th', '', h));
            }
            dThead.appendChild(dHr);
            dTable.appendChild(dThead);

            const dTbody = doc.createElement('tbody');
            for (const ord of orders) {
              const otr = doc.createElement('tr');
              const tdCode = doc.createElement('td');
              if (ord.orderCode && typeof ctx.onOpenOrderDetail === 'function') {
                const linkBtn = el(doc, 'button', 'tt-ol-code-link', ord.orderCode);
                linkBtn.type = 'button';
                linkBtn.addEventListener('click', () => {
                  closeModal();
                  ctx.onOpenOrderDetail(ord.orderCode);
                });
                tdCode.appendChild(linkBtn);
              } else {
                tdCode.textContent = ord.orderCode || '—';
              }
              otr.appendChild(tdCode);
              otr.appendChild(el(doc, 'td', '', ord.guestRepName || '—'));
              otr.appendChild(el(doc, 'td', '', ord.roomName || '—'));
              otr.appendChild(el(doc, 'td', '', String(ord.rooms || 0)));
              otr.appendChild(
                el(doc, 'td', '', `${formatShortDateVi(ord.checkIn)} – ${formatShortDateVi(ord.checkOut)}`)
              );
              const tdRef = doc.createElement('td');
              if (ord.supplierCodeRef) {
                tdRef.appendChild(el(doc, 'span', 'tt-ol-badge st-confirmed', ord.supplierCodeRef));
              } else {
                tdRef.appendChild(el(doc, 'span', 'tt-ol-badge st-waiting_supplier', 'Chờ CODE'));
              }
              otr.appendChild(tdRef);
              dTbody.appendChild(otr);
            }
            dTable.appendChild(dTbody);
            dWrap.appendChild(dTable);
            drillBox.appendChild(dWrap);
          }

          commitSection.appendChild(drillBox);
        }
      }

      function buildCommitEditor(contract) {
        const box = el(doc, 'div', 'tt-commit-editor');

        const hasRow = el(doc, 'label', 'tt-ol-checkbox-row');
        const hasCb = doc.createElement('input');
        hasCb.type = 'checkbox';
        hasCb.checked = contract.hasCommitContract === true;
        hasRow.append(hasCb, el(doc, 'span', '', 'Khách sạn có hợp đồng Commit / Quỹ phòng'));
        box.appendChild(hasRow);

        const grid = el(doc, 'div', 'tt-commit-editor-grid');

        const mkEdField = (labelText, inputEl) => {
          const f = el(doc, 'label', 'tt-ol-field');
          f.appendChild(el(doc, 'span', 'tt-ol-label', labelText));
          f.appendChild(inputEl);
          grid.appendChild(f);
        };

        const quotaInp = doc.createElement('input');
        quotaInp.type = 'number';
        quotaInp.min = '0';
        quotaInp.className = 'tt-ol-input';
        quotaInp.value = String(contract.totalCommitQuota || 0);
        mkEdField('Hạn mức Commit (tổng đêm)', quotaInp);

        const unitSel = doc.createElement('select');
        unitSel.className = 'tt-ol-select';
        for (const [val, lbl] of Object.entries(COMMIT_UNIT_LABELS)) {
          const o = doc.createElement('option');
          o.value = val;
          o.textContent = lbl;
          if ((contract.unit || 'room') === val) o.selected = true;
          unitSel.appendChild(o);
        }
        mkEdField('Đơn vị tính', unitSel);

        const fromInp = doc.createElement('input');
        fromInp.type = 'date';
        fromInp.className = 'tt-ol-input';
        fromInp.value = contract.validFrom || '';
        mkEdField('Hiệu lực từ ngày', fromInp);

        const toInp = doc.createElement('input');
        toInp.type = 'date';
        toInp.className = 'tt-ol-input';
        toInp.value = contract.validTo || '';
        mkEdField('Hiệu lực đến ngày', toInp);

        box.appendChild(grid);

        const noteField = el(doc, 'label', 'tt-ol-field');
        noteField.appendChild(el(doc, 'span', 'tt-ol-label', 'Ghi chú điều khoản Commit'));
        const noteInp = doc.createElement('input');
        noteInp.type = 'text';
        noteInp.className = 'tt-ol-input';
        noteInp.value = contract.notes || '';
        noteInp.placeholder = 'VD: Áp dụng mùa hè 2026, chốt công nợ cuối tháng';
        noteField.appendChild(noteInp);
        box.appendChild(noteField);

        // LOCK batches editor
        const batches = (Array.isArray(contract.lockBatches) ? contract.lockBatches : []).map((b) => ({ ...b }));
        const lockHead = el(doc, 'div', 'tt-commit-head');
        lockHead.appendChild(el(doc, 'span', 'tt-ol-label', 'Danh sách lô LOCK đã giữ (tự đối soát 3 tầng, không trừ trùng Commit)'));
        const addLockBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', '+ Thêm lô LOCK');
        addLockBtn.type = 'button';
        lockHead.appendChild(addLockBtn);
        box.appendChild(lockHead);

        const lockListEl = el(doc, 'div', 'tt-lock-batch-list');
        box.appendChild(lockListEl);

        function renderLockBatchRows() {
          lockListEl.innerHTML = '';
          if (batches.length === 0) {
            lockListEl.appendChild(el(doc, 'div', 'tt-ol-meta-hint', 'Chưa có lô LOCK nào. Nhấn "+ Thêm lô LOCK" nếu đã giữ phòng trước.'));
            return;
          }
          batches.forEach((b, idx) => {
            const card = el(doc, 'div', 'tt-lock-batch-card');
            const mkSmall = (lbl, inp) => {
              const f = el(doc, 'label', 'tt-ol-field');
              f.appendChild(el(doc, 'span', 'tt-ol-label', lbl));
              f.appendChild(inp);
              card.appendChild(f);
            };

            const codeI = doc.createElement('input');
            codeI.type = 'text';
            codeI.className = 'tt-ol-input';
            codeI.placeholder = 'CODE LOCK';
            codeI.value = b.codeRef || '';
            codeI.addEventListener('input', () => { b.codeRef = codeI.value.trim().toUpperCase(); });
            mkSmall('CODE LOCK', codeI);

            const roomI = doc.createElement('input');
            roomI.type = 'text';
            roomI.className = 'tt-ol-input';
            roomI.placeholder = 'Hạng phòng';
            roomI.value = b.roomName || '';
            roomI.addEventListener('input', () => { b.roomName = roomI.value; });
            mkSmall('Hạng phòng', roomI);

            const qtyI = doc.createElement('input');
            qtyI.type = 'number';
            qtyI.min = '1';
            qtyI.className = 'tt-ol-input';
            qtyI.value = String(b.rooms || 1);
            qtyI.addEventListener('input', () => { b.rooms = Math.max(1, Math.floor(Number(qtyI.value) || 1)); });
            mkSmall('Số phòng', qtyI);

            const ciI = doc.createElement('input');
            ciI.type = 'date';
            ciI.className = 'tt-ol-input';
            ciI.value = b.checkIn || '';
            ciI.addEventListener('change', () => { b.checkIn = ciI.value; });
            mkSmall('Nhận phòng', ciI);

            const coI = doc.createElement('input');
            coI.type = 'date';
            coI.className = 'tt-ol-input';
            coI.value = b.checkOut || '';
            coI.addEventListener('change', () => { b.checkOut = coI.value; });
            mkSmall('Trả phòng', coI);

            const stSel = doc.createElement('select');
            stSel.className = 'tt-ol-select';
            for (const [sv, sl] of [['active', 'Đang giữ'], ['released', 'Đã nhả'], ['cancelled', 'Đã hủy']]) {
              const o = doc.createElement('option');
              o.value = sv;
              o.textContent = sl;
              if ((b.status || 'active') === sv) o.selected = true;
              stSel.appendChild(o);
            }
            stSel.addEventListener('change', () => { b.status = stSel.value; });
            mkSmall('Trạng thái', stSel);

            const delBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Xóa');
            delBtn.type = 'button';
            delBtn.addEventListener('click', () => {
              batches.splice(idx, 1);
              renderLockBatchRows();
            });
            card.appendChild(delBtn);
            lockListEl.appendChild(card);
          });
        }

        addLockBtn.addEventListener('click', () => {
          hasCb.checked = true;
          batches.push({
            lockId: `lock_${Date.now()}_${batches.length + 1}`,
            codeRef: '',
            roomName: '',
            rooms: 1,
            checkIn: '',
            checkOut: '',
            status: 'active',
            confirmed: true
          });
          renderLockBatchRows();
        });
        renderLockBatchRows();

        const saveEdBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Lưu hợp đồng & LOCK');
        saveEdBtn.type = 'button';
        saveEdBtn.addEventListener('click', async () => {
          saveEdBtn.disabled = true;
          try {
            await client.upsertSupplierCommit(sup.supplierCode, {
              hasCommitContract: hasCb.checked,
              totalCommitQuota: Math.max(0, Math.round(Number(quotaInp.value) || 0)),
              unit: unitSel.value,
              validFrom: fromInp.value,
              validTo: toInp.value,
              notes: noteInp.value.trim(),
              lockBatches: batches
            });
            toast(`Đã lưu cấu hình Commit/LOCK cho ${sup.supplierCode}.`, 'success');
            editorOpen = false;
            await loadCommitBoard();
          } catch (err) {
            toast(err?.message || 'Không thể lưu hợp đồng Commit.', 'error');
            saveEdBtn.disabled = false;
          }
        });
        box.appendChild(saveEdBtn);
        return box;
      }

      loadCommitBoard();
    } else if (sup.notes) {
      mBody.appendChild(el(doc, 'div', 'tt-ol-note-box', `Ghi chú nội bộ: ${sup.notes}`));
    }

    if (canEdit) {
      const editFromDetailBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Sửa hồ sơ NCC');
      editFromDetailBtn.type = 'button';
      editFromDetailBtn.addEventListener('click', () => openSupplierModal(sup));
      mFoot.appendChild(editFromDetailBtn);
    }

    const doneBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Đóng');
    doneBtn.type = 'button';
    doneBtn.addEventListener('click', closeModal);
    mFoot.appendChild(doneBtn);
  }

  /* ==================== ISSUE #1: EXPORT 328 MAPPING & INTEGRATED A..I EMAIL IMPORT ==================== */

  function openExportFacilityMappingModal() {
    const { mBody, mFoot } = buildModalShell('Xuất bảng ánh xạ 328 Mã NCC - ID cơ sở', { wide: true });
    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        'Xuất bảng đối chiếu 1-1 Mã NCC (KS0001..KS0328) với ID cơ sở Cổng CTV (facilityId) và TTKS ID để Phòng Sản phẩm XLOOKUP chính xác, tuyệt đối không ghép mờ theo tên.'
      )
    );

    const statusEl = el(doc, 'div', 'tt-ol-meta-count', 'Đang tải bảng ánh xạ từ máy chủ...');
    const tableHost = el(doc, 'div');
    mBody.append(statusEl, tableHost);

    let mappingRows = [];

    const closeBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', closeModal);

    const copyBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Sao chép TSV (dán Google Sheets)');
    copyBtn.type = 'button';
    copyBtn.disabled = true;

    const dlBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Tải CSV chuẩn (.csv)');
    dlBtn.type = 'button';
    dlBtn.disabled = true;

    function buildDelimited(sep) {
      const headers = ['Mã NCC', 'Tên cơ sở', 'Loại dịch vụ', 'Khu vực', 'ID cơ sở (facilityId)', 'TTKS ID', 'Mã cũ'];
      const lines = [headers.join(sep)];
      for (const r of mappingRows) {
        const vals = [r.supplierCode, r.supplierName, r.serviceType, r.area, r.facilityId, r.ttksId, r.legacyAlias];
        lines.push(sep === ',' ? vals.map(escapeCsvCell).join(',') : vals.map((v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t'));
      }
      return lines.join('\r\n');
    }

    copyBtn.addEventListener('click', async () => {
      try {
        const tsv = buildDelimited('\t');
        if (globalThis?.navigator?.clipboard?.writeText) {
          await globalThis.navigator.clipboard.writeText(tsv);
          toast(`Đã sao chép ${mappingRows.length} dòng bảng ánh xạ (TSV).`, 'success');
        } else {
          toast('Trình duyệt không hỗ trợ Clipboard API — vui lòng dùng nút Tải CSV.', 'warning');
        }
      } catch (err) {
        toast(err?.message || 'Không thể sao chép bảng ánh xạ.', 'error');
      }
    });

    dlBtn.addEventListener('click', () => {
      try {
        const csv = '\uFEFF' + buildDelimited(',');
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = doc.createElement('a');
        a.href = url;
        a.download = `MAP_328_NCC_CO_SO_${new Date().toISOString().slice(0, 10)}.csv`;
        doc.body.appendChild(a);
        a.click();
        doc.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        toast(`Đã tải xuống tệp ánh xạ ${mappingRows.length} cơ sở.`, 'success');
      } catch (err) {
        toast(err?.message || 'Không thể tải tệp CSV.', 'error');
      }
    });

    mFoot.append(closeBtn, copyBtn, dlBtn);

    (async () => {
      try {
        const res = await client.exportFacilityMapping({});
        if (destroyed || !activeModal) return;
        mappingRows = Array.isArray(res?.rows) ? res.rows : (Array.isArray(res?.mappings) ? res.mappings : []);
        statusEl.textContent = `Tổng ${mappingRows.length} NCC (${res?.hotelCount || 0} khách sạn · ${res?.mappedFacilityCount || 0} đã gắn facilityId).`;
        copyBtn.disabled = mappingRows.length === 0;
        dlBtn.disabled = mappingRows.length === 0;

        if (mappingRows.length > 0) {
          const wrap = el(doc, 'div', 'tt-import-preview-wrap');
          const tbl = el(doc, 'table', 'tt-import-table');
          const thead = doc.createElement('thead');
          const hr = doc.createElement('tr');
          for (const h of ['Mã NCC', 'Tên cơ sở', 'Khu vực', 'facilityId', 'TTKS ID']) {
            hr.appendChild(el(doc, 'th', '', h));
          }
          thead.appendChild(hr);
          tbl.appendChild(thead);
          const tb = doc.createElement('tbody');
          for (const r of mappingRows.slice(0, 150)) {
            const tr = doc.createElement('tr');
            tr.appendChild(el(doc, 'td', '', r.supplierCode || '—'));
            tr.appendChild(el(doc, 'td', '', r.supplierName || '—'));
            tr.appendChild(el(doc, 'td', '', r.area || '—'));
            tr.appendChild(el(doc, 'td', '', r.facilityId || 'Chưa gắn'));
            tr.appendChild(el(doc, 'td', '', r.ttksId || '—'));
            tb.appendChild(tr);
          }
          tbl.appendChild(tb);
          wrap.appendChild(tbl);
          tableHost.appendChild(wrap);
        }
      } catch (err) {
        if (!destroyed && activeModal) {
          statusEl.textContent = `Lỗi tải bảng ánh xạ: ${err?.message || 'Không thể kết nối.'}`;
        }
      }
    })();
  }

  function openIntegratedEmailImportModal() {
    if (!canEdit) return;
    const { mBody, mFoot } = buildModalShell('Nhập danh mục Email NCC tích hợp (Cột A..I)', { wide: true });

    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        'Dán bảng cột A..I (A: Mã NCC | B: Tên cơ sở | C: Khu vực | D: Loại DV | E: Email chính To | F: Email CC ngăn cách dấu ; | G: Trạng thái email | H: TTKS ID | I: ID cơ sở facilityId). Hệ thống tự bỏ cứng cột J, kiểm chéo 1-1 A <-> I (lệch mã đẩy vào Khớp mơ hồ, không tự tạo mã mới).'
      )
    );

    const field = el(doc, 'label', 'tt-ol-field');
    field.appendChild(el(doc, 'span', 'tt-ol-label', 'Dữ liệu bảng A..I (sao chép trực tiếp từ Google Sheets/Excel hoặc ngăn cách dấu |)'));
    const area = doc.createElement('textarea');
    area.className = 'tt-ol-textarea';
    area.rows = 6;
    area.placeholder = 'KS0001\tAn Hải Resort\tĐà Nẵng\thotel\tbooking@anhai.vn\tsales@anhai.vn;res@anhai.vn\tĐã xác minh\tTTKS01\tfac_001';
    field.appendChild(area);
    mBody.appendChild(field);

    const previewHost = el(doc, 'div');
    mBody.appendChild(previewHost);

    let lastRows = [];
    let lastRes = null;

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const previewBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Kiểm tra chéo A..I (Xem trước)');
    previewBtn.type = 'button';

    const commitBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Lưu danh mục Email A..I');
    commitBtn.type = 'button';
    commitBtn.disabled = true;

    function renderIntegratedPreview(res) {
      previewHost.innerHTML = '';
      if (!res) return;

      const stats = el(doc, 'div', 'tt-import-stats');
      const addStat = (k, v, cls) => {
        const s = el(doc, 'div', `tt-import-stat ${cls}`);
        s.appendChild(el(doc, 'div', 'tt-import-stat-k', k));
        s.appendChild(el(doc, 'div', 'tt-import-stat-v', String(v)));
        stats.appendChild(s);
      };
      addStat('Khớp 1-1 hợp lệ', res.matchedCount || 0, 'is-ok');
      addStat('Đẩy hàng đợi mờ hồ', res.ambiguousCount || 0, 'is-warn');
      addStat('Cảnh báo Email/CC', res.warningCount || 0, 'is-err');
      previewHost.appendChild(stats);

      if (Array.isArray(res.warnings) && res.warnings.length > 0) {
        const warnBox = el(doc, 'div', 'tt-ol-note-box');
        warnBox.style.marginTop = '8px';
        warnBox.appendChild(el(doc, 'strong', '', `Cảnh báo cần rà soát (${res.warnings.length}):`));
        for (const w of res.warnings.slice(0, 10)) {
          warnBox.appendChild(el(doc, 'div', 'tt-ol-meta-hint', w.message || `${w.supplierCode || ''}: ${w.code || ''}`));
        }
        previewHost.appendChild(warnBox);
      }

      if (Array.isArray(res.matchedRows) && res.matchedRows.length > 0) {
        const wrap = el(doc, 'div', 'tt-import-preview-wrap');
        wrap.style.marginTop = '8px';
        const tbl = el(doc, 'table', 'tt-import-table');
        const thead = doc.createElement('thead');
        const hr = doc.createElement('tr');
        for (const h of ['Mã NCC', 'facilityId', 'Email chính (To)', 'CC phía NCC (;)', 'Trạng thái']) {
          hr.appendChild(el(doc, 'th', '', h));
        }
        thead.appendChild(hr);
        tbl.appendChild(thead);
        const tb = doc.createElement('tbody');
        for (const r of res.matchedRows.slice(0, 120)) {
          const tr = doc.createElement('tr');
          tr.appendChild(el(doc, 'td', '', r.supplierCode || '—'));
          tr.appendChild(el(doc, 'td', '', r.facilityId || '—'));
          tr.appendChild(el(doc, 'td', '', r.bookingEmail || 'Trống'));
          tr.appendChild(el(doc, 'td', '', Array.isArray(r.bookingCcEmails) && r.bookingCcEmails.length ? r.bookingCcEmails.join('; ') : '—'));
          tr.appendChild(el(doc, 'td', '', r.emailVerifiedStatus || '—'));
          tb.appendChild(tr);
        }
        tbl.appendChild(tb);
        wrap.appendChild(tbl);
        previewHost.appendChild(wrap);
      }
    }

    previewBtn.addEventListener('click', async () => {
      const parsed = parseIntegratedAToIText(area.value);
      if (!parsed.length) {
        toast('Vui lòng dán ít nhất 1 dòng dữ liệu bảng A..I.', 'warning');
        return;
      }
      previewBtn.disabled = true;
      commitBtn.disabled = true;
      try {
        const res = await client.importIntegratedSupplierEmails(parsed, { dryRun: true });
        lastRows = parsed;
        lastRes = res;
        renderIntegratedPreview(res);
        commitBtn.disabled = !((res?.matchedCount || 0) > 0 || (res?.ambiguousCount || 0) > 0);
      } catch (err) {
        toast(err?.message || 'Không thể kiểm tra chéo bảng A..I.', 'error');
      } finally {
        previewBtn.disabled = false;
      }
    });

    commitBtn.addEventListener('click', async () => {
      if (!lastRows.length || !lastRes) return;
      commitBtn.disabled = true;
      previewBtn.disabled = true;
      try {
        const res = await client.importIntegratedSupplierEmails(lastRows, { dryRun: false });
        toast(
          `Đã cập nhật ${res?.updatedCount || 0} NCC · Đẩy ${res?.ambiguousCount || 0} dòng lệch vào hàng đợi mờ hồ.`,
          'success'
        );
        closeModal();
        await loadSuppliers();
      } catch (err) {
        toast(err?.message || 'Không thể lưu danh mục Email A..I.', 'error');
        commitBtn.disabled = false;
        previewBtn.disabled = false;
      }
    });

    mFoot.append(cancelBtn, previewBtn, commitBtn);
  }

  /* ==================== PILOT 3-COL EMAIL IMPORT MODAL (ISSUE #3) ==================== */

  function openPilotEmailImportModal() {
    if (!canEdit) return;
    const { mBody, mFoot } = buildModalShell('Nhập Email NCC Pilot (3 cột)', { wide: true });

    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        'Dán bảng 3 cột: Mã NCC | Tên cơ sở | Email đặt phòng (hỗ trợ sao chép trực tiếp từ Excel/Google Sheets hoặc phân tách bằng dấu | / ;). Hệ thống chỉ cập nhật email vào NCC khớp mã, không tạo trùng cơ sở và giữ chế độ gửi email: preview_only.'
      )
    );

    const field = el(doc, 'label', 'tt-ol-field');
    field.appendChild(el(doc, 'span', 'tt-ol-label', 'Danh sách 3 cột (Mã NCC | Tên cơ sở | Email đặt phòng)'));
    const area = doc.createElement('textarea');
    area.className = 'tt-ol-textarea';
    area.rows = 6;
    area.placeholder = 'KS0001 | An Hải Resort | booking@anhai.example\nKS0002 | Shilla Monogram | reservation@shilla.example';
    field.appendChild(area);
    mBody.appendChild(field);

    const previewHost = el(doc, 'div');
    mBody.appendChild(previewHost);

    let lastPreviewRows = [];
    let lastPreviewResult = null;

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const previewBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Xem trước đối khớp');
    previewBtn.type = 'button';

    const commitBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Xác nhận cập nhật Email');
    commitBtn.type = 'button';
    commitBtn.disabled = true;

    function renderPreview(res) {
      previewHost.innerHTML = '';
      if (!res) return;

      const stats = el(doc, 'div', 'tt-import-stats');
      const addStat = (k, v, cls) => {
        const s = el(doc, 'div', `tt-import-stat ${cls}`);
        s.appendChild(el(doc, 'div', 'tt-import-stat-k', k));
        s.appendChild(el(doc, 'div', 'tt-import-stat-v', String(v)));
        stats.appendChild(s);
      };
      addStat('Khớp mã hợp lệ', res.matchedCount || 0, 'is-ok');
      addStat('Không thấy mã NCC', res.missingCount || 0, 'is-warn');
      addStat('Email sai / trống', res.invalidCount || 0, 'is-err');
      previewHost.appendChild(stats);

      const allPreviewRows = [
        ...(Array.isArray(res.matchedRows) ? res.matchedRows.map((r) => ({ ...r, _status: 'Khớp mã', _cls: 'st-confirmed' })) : []),
        ...(Array.isArray(res.missingRows) ? res.missingRows.map((r) => ({ ...r, _status: 'Không thấy mã', _cls: 'st-waiting_supplier' })) : []),
        ...(Array.isArray(res.invalidRows) ? res.invalidRows.map((r) => ({ ...r, _status: 'Email sai', _cls: 'st-cancelled' })) : [])
      ];

      if (allPreviewRows.length > 0) {
        const wrap = el(doc, 'div', 'tt-import-preview-wrap');
        wrap.style.marginTop = '8px';
        const tbl = el(doc, 'table', 'tt-import-table');
        const thead = doc.createElement('thead');
        const hr = doc.createElement('tr');
        for (const h of ['Mã NCC', 'Cơ sở', 'Email đặt phòng', 'Kết quả']) {
          hr.appendChild(el(doc, 'th', '', h));
        }
        thead.appendChild(hr);
        tbl.appendChild(thead);

        const tb = doc.createElement('tbody');
        for (const r of allPreviewRows.slice(0, 120)) {
          const tr = doc.createElement('tr');
          tr.appendChild(el(doc, 'td', '', r.supplierCode || r.inputCode || '—'));
          tr.appendChild(el(doc, 'td', '', r.supplierName || r.inputName || '—'));
          tr.appendChild(el(doc, 'td', '', r.bookingEmail || r.rawEmail || '—'));
          const tdS = doc.createElement('td');
          tdS.appendChild(el(doc, 'span', `tt-ol-badge ${r._cls}`, r._status));
          tr.appendChild(tdS);
          tb.appendChild(tr);
        }
        tbl.appendChild(tb);
        wrap.appendChild(tbl);
        previewHost.appendChild(wrap);
      }

      previewHost.appendChild(
        el(
          doc,
          'div',
          'tt-ol-meta-hint',
          `Chế độ gửi email hiện tại: ${res.gmailSendMode || 'preview_only'} (an toàn Pilot).`
        )
      );
    }

    previewBtn.addEventListener('click', async () => {
      const parsed = parsePilot3ColText(area.value);
      if (!parsed.length) {
        toast('Vui lòng dán ít nhất 1 dòng dữ liệu 3 cột.', 'warning');
        return;
      }
      previewBtn.disabled = true;
      commitBtn.disabled = true;
      try {
        const res = await client.importPilotSupplierEmails(parsed, { dryRun: true });
        lastPreviewRows = parsed;
        lastPreviewResult = res;
        renderPreview(res);
        commitBtn.disabled = !(res?.matchedCount > 0);
      } catch (err) {
        toast(err?.message || 'Không thể xem trước đối khớp email.', 'error');
      } finally {
        previewBtn.disabled = false;
      }
    });

    commitBtn.addEventListener('click', async () => {
      if (!lastPreviewRows.length || !(lastPreviewResult?.matchedCount > 0)) return;
      commitBtn.disabled = true;
      previewBtn.disabled = true;
      try {
        const res = await client.importPilotSupplierEmails(lastPreviewRows, { dryRun: false });
        toast(`Đã cập nhật ${res?.updatedCount || 0} email đặt phòng NCC (giữ chế độ preview_only).`, 'success');
        closeModal();
        await loadSuppliers();
      } catch (err) {
        toast(err?.message || 'Không thể lưu danh sách email NCC.', 'error');
        commitBtn.disabled = false;
        previewBtn.disabled = false;
      }
    });

    mFoot.append(cancelBtn, previewBtn, commitBtn);
  }

  /* ==================== AUTO-LINK CATALOG HOTELS (1-1) MODAL (#12) ==================== */

  function openAutoLinkCatalogModal() {
    if (!canEdit) return;
    const { mBody, mFoot } = buildModalShell('Ghép danh mục bảng giá khách sạn (1-1)');

    const intro = el(
      doc,
      'div',
      'tt-ol-note-box',
      'Tự động đối chiếu 1-1 khách sạn trong Danh mục NCC với bảng giá Cổng CTV (bỏ hậu tố sao 5*, 5 sao) để tự nạp đúng hạng phòng khi tạo đơn. Các cơ sở khớp mơ hồ sẽ được tách riêng để Phòng Sản phẩm kiểm tra, không tự ghép.'
    );
    mBody.appendChild(intro);

    const previewBox = el(doc, 'div', 'tt-ol-state-box');
    previewBox.setAttribute('data-auto-link-preview', 'true');
    previewBox.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Đang quét xem trước các cặp khớp 1-1...'));
    mBody.appendChild(previewBox);

    const listSlot = el(doc, 'div', 'tt-sup-autolink-results');
    listSlot.style.display = 'flex';
    listSlot.style.flexDirection = 'column';
    listSlot.style.gap = '10px';
    mBody.appendChild(listSlot);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const retryPreviewBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-soft tt-ol-btn-sm', 'Quét lại');
    retryPreviewBtn.type = 'button';

    const confirmBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Xác nhận lưu ghép 1-1');
    confirmBtn.type = 'button';
    confirmBtn.setAttribute('data-action', 'confirm-auto-link');
    confirmBtn.disabled = true;

    let cachedCatalogHotels = [];
    let lastPreviewRes = null;

    async function resolveCatalogHotelsForLink() {
      let raw = [];
      if (Array.isArray(ctx?.state?.catalogHotels) && ctx.state.catalogHotels.length) {
        raw = ctx.state.catalogHotels;
      } else if (Array.isArray(globalThis?.window?.CATALOG?.hotels) && globalThis.window.CATALOG.hotels.length) {
        raw = globalThis.window.CATALOG.hotels;
      } else if (Array.isArray(globalThis?.__ttPortalCatalogHotels) && globalThis.__ttPortalCatalogHotels.length) {
        raw = globalThis.__ttPortalCatalogHotels;
      } else if (typeof ctx?.ensureCatalogHotelsLoaded === 'function') {
        try {
          const loaded = await ctx.ensureCatalogHotelsLoaded();
          if (Array.isArray(loaded)) raw = loaded;
        } catch (_) {}
      }
      return raw
        .filter((h) => h && typeof h === 'object' && (h.id || h.hotelId || h.facilityId))
        .map((h) => ({
          id: String(h.id || h.hotelId || h.facilityId || '').trim(),
          hotelName: String(h.hotelName || h.name || h.title || '').trim(),
          name: String(h.name || h.hotelName || h.title || '').trim()
        }))
        .filter((h) => h.id && h.hotelName);
    }

    async function runPreview() {
      if (!client || typeof client.autoLinkCatalogHotels !== 'function') {
        previewBox.className = 'tt-ol-state-box is-error';
        previewBox.innerHTML = '';
        previewBox.appendChild(el(doc, 'p', 'tt-ol-state-title', 'OpsClient chưa hỗ trợ autoLinkCatalogHotels.'));
        return;
      }
      confirmBtn.disabled = true;
      retryPreviewBtn.disabled = true;
      previewBox.className = 'tt-ol-state-box';
      previewBox.innerHTML = '';
      previewBox.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Đang đối chiếu 1-1 với danh mục bảng giá...'));
      listSlot.innerHTML = '';

      try {
        cachedCatalogHotels = await resolveCatalogHotelsForLink();
        const payload = { dryRun: true, chunkSize: 50 };
        if (cachedCatalogHotels.length > 0) {
          payload.catalogHotels = cachedCatalogHotels;
        }
        const res = await client.autoLinkCatalogHotels(payload);
        if (destroyed) return;
        lastPreviewRes = res || {};

        const alreadyLinked = Number(res?.alreadyLinkedCount || 0);
        const matched = Array.isArray(res?.matched) ? res.matched : [];
        const matchedCount = Number(res?.matchedCount ?? matched.length);
        const ambiguous = Array.isArray(res?.ambiguousReview) ? res.ambiguousReview : [];
        const ambiguousCount = Number(res?.ambiguousCount ?? ambiguous.length);
        const unlinkedCount = Number(res?.unlinkedCount || 0);

        previewBox.innerHTML = '';
        previewBox.appendChild(el(
          doc,
          'p',
          'tt-ol-state-title',
          `Kết quả xem trước: ${matchedCount} cặp khớp 1-1 mới · ${alreadyLinked} đã ghép sẵn · ${ambiguousCount} cần Phòng Sản phẩm kiểm · ${unlinkedCount} chưa có trên bảng giá`
        ));

        if (matched.length > 0) {
          const mCard = el(doc, 'div', 'tt-ol-note-box');
          mCard.appendChild(el(doc, 'strong', '', `Danh sách khớp 1-1 sẵn sàng lưu (${matched.length}):`));
          const ul = doc.createElement('ul');
          ul.style.margin = '6px 0 0';
          ul.style.paddingLeft = '18px';
          ul.style.maxHeight = '180px';
          ul.style.overflowY = 'auto';
          for (const pair of matched.slice(0, 60)) {
            const li = doc.createElement('li');
            li.style.fontSize = '12.5px';
            li.style.marginBottom = '3px';
            const supLabel = [pair.supplierCode, pair.supplierName || pair.name].filter(Boolean).join(' · ');
            const catLabel = [pair.catalogHotelName || pair.hotelName, pair.catalogHotelId ? `(${pair.catalogHotelId})` : ''].filter(Boolean).join(' ');
            li.textContent = `${supLabel} \u2192 ${catLabel}`;
            ul.appendChild(li);
          }
          if (matched.length > 60) {
            const moreLi = doc.createElement('li');
            moreLi.style.fontSize = '12px';
            moreLi.textContent = `...và ${matched.length - 60} cặp khớp 1-1 khác.`;
            ul.appendChild(moreLi);
          }
          mCard.appendChild(ul);
          listSlot.appendChild(mCard);
        }

        if (ambiguous.length > 0) {
          const aCard = el(doc, 'div', 'tt-ol-note-box');
          aCard.style.borderColor = '#F59E0B';
          aCard.style.background = '#FFFBEB';
          aCard.appendChild(el(doc, 'strong', '', `Cần Phòng Sản phẩm kiểm tra thủ công (${ambiguous.length} — KHÔNG tự ghép):`));
          const ul = doc.createElement('ul');
          ul.style.margin = '6px 0 0';
          ul.style.paddingLeft = '18px';
          ul.style.maxHeight = '160px';
          ul.style.overflowY = 'auto';
          for (const item of ambiguous.slice(0, 40)) {
            const li = doc.createElement('li');
            li.style.fontSize = '12.5px';
            li.style.marginBottom = '3px';
            const supLabel = [item.supplierCode, item.supplierName || item.name].filter(Boolean).join(' · ');
            const candTxt = Array.isArray(item.candidates) && item.candidates.length
              ? ` (Ứng viên: ${item.candidates.map((c) => (typeof c === 'string' ? c : (c.hotelName || c.name || c.id || ''))).filter(Boolean).join(', ')})`
              : (item.reason ? ` — ${item.reason}` : '');
            li.textContent = `${supLabel}${candTxt}`;
            ul.appendChild(li);
          }
          aCard.appendChild(ul);
          listSlot.appendChild(aCard);
        }

        confirmBtn.textContent = matchedCount > 0
          ? `Xác nhận lưu ghép 1-1 (${matchedCount} cặp)`
          : 'Không có cặp mới để lưu';
        confirmBtn.disabled = matchedCount <= 0;
      } catch (err) {
        if (destroyed) return;
        previewBox.className = 'tt-ol-state-box is-error';
        previewBox.innerHTML = '';
        previewBox.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không thể quét xem trước ghép danh mục'));
        previewBox.appendChild(el(doc, 'div', '', err?.message || 'Lỗi kết nối máy chủ.'));
      } finally {
        if (!destroyed) retryPreviewBtn.disabled = false;
      }
    }

    retryPreviewBtn.addEventListener('click', () => runPreview());

    confirmBtn.addEventListener('click', async () => {
      if (!lastPreviewRes || !client || typeof client.autoLinkCatalogHotels !== 'function') return;
      confirmBtn.disabled = true;
      retryPreviewBtn.disabled = true;
      cancelBtn.disabled = true;
      confirmBtn.textContent = 'Đang lưu ghép 1-1...';

      let totalSaved = 0;
      let rounds = 0;
      try {
        let keepGoing = true;
        while (keepGoing && rounds < 10) {
          rounds += 1;
          const payload = { dryRun: false, chunkSize: 50 };
          if (cachedCatalogHotels.length > 0) {
            payload.catalogHotels = cachedCatalogHotels;
          }
          const res = await client.autoLinkCatalogHotels(payload);
          const savedThisRound = Number(res?.updatedCount ?? res?.linkedCount ?? res?.matchedCount ?? 0);
          totalSaved += savedThisRound;
          const remaining = Number(res?.remainingCount || 0);
          keepGoing = Boolean(res?.hasMore === true || (remaining > 0 && savedThisRound > 0));
        }
        toast(`Đã lưu ghép 1-1 danh mục bảng giá cho ${totalSaved} khách sạn.`, 'success');
        closeModal();
        await loadSuppliers();
      } catch (err) {
        toast(err?.message || 'Không thể lưu ghép danh mục bảng giá.', 'error');
        confirmBtn.disabled = false;
        retryPreviewBtn.disabled = false;
        cancelBtn.disabled = false;
        confirmBtn.textContent = 'Xác nhận lưu ghép 1-1';
      }
    });

    mFoot.append(cancelBtn, retryPreviewBtn, confirmBtn);
    runPreview();
  }

  /* ==================== SCHEME C MIGRATION MODAL (ISSUE #3) ==================== */

  function openMigrateCodesModal() {
    if (!canEdit) return;
    const { mBody, mFoot } = buildModalShell('Chuẩn hóa mã NCC Phương án C');

    mBody.appendChild(
      el(
        doc,
        'div',
        'tt-ol-note-box',
        'Chuyển mã NCC cũ (NCC-000xxx) sang 6 dãy mã chuẩn theo loại dịch vụ: KS0001, XE0001, VE0001, MB0001, LT0001, KHAC0001. Mỗi đợt xử lý tối đa 100 cơ sở, giữ nguyên mã cũ làm alias chuyển hướng ẩn để bảo toàn 100% lịch sử đơn hàng.'
      )
    );

    const statusLine = el(
      doc,
      'div',
      'tt-ol-meta-count',
      serverStats.legacyCodeCount > 0
        ? `Hiện còn ${serverStats.legacyCodeCount} cơ sở đang dùng mã NCC-000xxx cần chuẩn hóa.`
        : 'Tất cả cơ sở hiện tại đã sử dụng chuẩn mã Phương án C (KS..KHAC).'
    );
    mBody.appendChild(statusLine);

    const progressEl = el(doc, 'div', 'tt-ol-progress');
    progressEl.hidden = true;
    mBody.appendChild(progressEl);

    const cancelBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đóng');
    cancelBtn.type = 'button';
    cancelBtn.addEventListener('click', closeModal);

    const runBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Chạy chuẩn hóa theo đợt (100/lượt)');
    runBtn.type = 'button';
    runBtn.addEventListener('click', async () => {
      runBtn.disabled = true;
      cancelBtn.disabled = true;
      progressEl.hidden = false;

      let totalMigrated = 0;
      let rounds = 0;
      try {
        let hasMore = true;
        while (hasMore && rounds < 20) {
          rounds += 1;
          progressEl.textContent = `Đang chuẩn hóa lượt ${rounds} (đã xong ${totalMigrated} mã)...`;
          const res = await client.migrateSupplierCodes({});
          totalMigrated += Number(res?.migratedCount || 0);
          hasMore = res?.hasMore === true && Number(res?.migratedCount || 0) > 0;
          progressEl.textContent = `Đã chuẩn hóa ${totalMigrated} mã · Còn lại ${res?.remainingCount || 0} mã.`;
        }
        toast(`Hoàn tất chuẩn hóa ${totalMigrated} mã NCC sang Phương án C.`, 'success');
        closeModal();
        await loadSuppliers();
      } catch (err) {
        progressEl.textContent = `Lỗi: ${err?.message || 'Không thể chuẩn hóa mã NCC.'}`;
        toast(err?.message || 'Lỗi chuẩn hóa mã NCC.', 'error');
        runBtn.disabled = false;
        cancelBtn.disabled = false;
      }
    });

    mFoot.append(cancelBtn, runBtn);
  }

  /* ==================== SEED FACILITIES MODAL ==================== */

  function openSeedModal() {
    if (!canEdit) return;
    const detected = detectCatalogHotels(ctx, params);
    const { mBody, mFoot } = buildModalShell('Khởi tạo / Đồng bộ 328 cơ sở');

    const note = el(
      doc,
      'div',
      'tt-ol-note-box',
      'Hệ thống ánh xạ 1-1 theo ID cơ sở (facilityId) và cấp mã theo loại dịch vụ (KS0001..KHAC0001). Cơ sở đã có mã sẽ giữ nguyên bất biến; trường hợp thiếu ID hoặc trùng tên khác địa điểm sẽ chuyển sang Hàng đợi khớp mơ hồ.'
    );
    mBody.appendChild(note);

    const statusLine = el(
      doc,
      'div',
      'tt-ol-meta-count',
      detected.length > 0
        ? `Đã phát hiện ${detected.length} cơ sở khách sạn từ dữ liệu Cổng.`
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

  /* ==================== CREATE / EDIT SUPPLIER MODAL ==================== */

  function openSupplierModal(existing = null, prefill = null) {
    if (!canEdit) return;
    const isEdit = Boolean(existing);
    const seed = existing || prefill || {};
    const { mBody, mFoot } = buildModalShell(
      isEdit ? `Cập nhật NCC · ${existing.supplierCode}` : 'Thêm nhà cung cấp mới'
    );

    if (!isEdit) {
      mBody.appendChild(
        el(
          doc,
          'div',
          'tt-ol-note-box',
          'Hệ thống tự cấp mã Phương án C theo loại dịch vụ: KS0001 (Khách sạn), XE0001 (Xe), VE0001 (Vé), MB0001 (Máy bay), LT0001 (Landtour), KHAC0001 (Khác).'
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
      customCodeInput.placeholder = 'Để trống để hệ thống tự cấp (VD: KS0001, XE0001...)';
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
      serverStats = {
        totalFacilities: Number.isFinite(Number(res?.totalFacilities)) ? Number(res.totalFacilities) : suppliers.length,
        codedCount: Number.isFinite(Number(res?.codedCount)) ? Number(res.codedCount) : suppliers.filter((s) => Boolean(s.supplierCode)).length,
        missingBookingEmailCount: Number.isFinite(Number(res?.missingBookingEmailCount))
          ? Number(res.missingBookingEmailCount)
          : suppliers.filter((s) => !s.bookingEmail).length,
        legacyCodeCount: Number.isFinite(Number(res?.legacyCodeCount))
          ? Number(res.legacyCodeCount)
          : suppliers.filter((s) => /^NCC-\d+/i.test(s.supplierCode)).length
      };
      isLoading = false;
      errorMsg = '';
      renderAll();
    } catch (err) {
      if (destroyed) return;
      isLoading = false;
      errorMsg = err?.message || 'Lỗi kết nối máy chủ.';
      renderAll();
    }
  }

  await loadSuppliers();
  if (shouldShowCommit2027Panel() && !commit2027LoadedOnce && !commit2027Loading) {
    await loadCommit2027Board();
  }
  return { destroy: cleanup };
}
