/**
 * Times Travel CTV v6.8.1 — OpsOrderListView (src/views/ops/OpsOrderListView.js)
 * Role-based Order List strictly matching approved Images 05, 06, 07, 08:
 *  - Sales mobile/desktop: "Don cua toi", never repeats own name per card
 *  - Manager mobile: "Danh sach don", shows Sales + Branch per card
 *  - Accountant mobile: "Danh sach don" (Doi soat va chung tu)
 *  - Finance Desktop (Accountant / Manager with finance rights): "Danh sach don · Tai chinh" table (Image 08)
 *  - Persists filters & scroll position across navigation to Order Detail and back
 *  - 0 Emoji Unicode, 0 external CDN, strictly follows OPS_UI_CONTRACT_VER = '1.0'
 */

import { OPS_UI_CONTRACT_VER } from '../../utils/OpsClient.js';

export const OPS_ORDER_LIST_CONTRACT_VER = OPS_UI_CONTRACT_VER;

const ORDER_TABS = Object.freeze([
  { key: 'ALL', label: 'Tất cả' },
  { key: 'BOOKING', label: 'Booking' },
  { key: 'RETAIL_SERVICE', label: 'Dịch vụ lẻ' },
  { key: 'TOUR_GROUP', label: 'Tour' }
]);

const ORDER_TYPE_LABELS = Object.freeze({
  BOOKING: 'Booking',
  RETAIL_SERVICE: 'Dịch vụ lẻ',
  TOUR_GROUP: 'Tour'
});

const STATUS_META = Object.freeze({
  confirmed: { label: 'Đã xác nhận', cls: 'st-confirmed' },
  waiting_supplier: { label: 'Chờ NCC', cls: 'st-waiting_supplier' },
  draft_unsent: { label: 'Chưa gửi', cls: 'st-draft_unsent' },
  completed: { label: 'Đã hoàn thành', cls: 'st-completed' },
  cancelled: { label: 'Đã hủy', cls: 'st-cancelled' },
  send_error: { label: 'Cần xử lý', cls: 'st-send_error' }
});

const STATUS_OPTIONS = Object.freeze([
  { value: '', label: 'Tất cả trạng thái' },
  { value: 'draft_unsent', label: 'Chưa gửi' },
  { value: 'waiting_supplier', label: 'Chờ NCC' },
  { value: 'confirmed', label: 'Đã xác nhận' },
  { value: 'completed', label: 'Đã hoàn thành' },
  { value: 'cancelled', label: 'Đã hủy' },
  { value: 'send_error', label: 'Cần xử lý / Gửi lỗi' }
]);

const DEFAULT_BRANCHES = Object.freeze(['Hà Nội', 'Đà Nẵng', 'Phú Thọ']);

function createDefaultState() {
  return {
    orderType: 'ALL',
    q: '',
    status: '',
    dateFrom: '',
    dateTo: '',
    salesEmail: '',
    branch: '',
    filterOpen: false,
    scrollTop: 0
  };
}

let moduleState = createDefaultState();

export function getOpsOrderListState() {
  return { ...moduleState };
}

export function resetOpsOrderListState() {
  moduleState = createDefaultState();
}

function getSharedState(ctx) {
  if (ctx && typeof ctx === 'object') {
    if (!ctx.__opsOrderListState || typeof ctx.__opsOrderListState !== 'object') {
      ctx.__opsOrderListState = { ...moduleState };
    }
    return ctx.__opsOrderListState;
  }
  return moduleState;
}

function syncSharedState(ctx, state) {
  moduleState = { ...state };
  if (ctx && typeof ctx === 'object') {
    ctx.__opsOrderListState = { ...state };
  }
}

function formatNumberDot(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}`;
}

function formatVnd(amount) {
  return `${formatNumberDot(amount)}đ`;
}

function formatPaidOverTotal(actualReceived, totalReceivable) {
  return `${formatNumberDot(actualReceived)} / ${formatNumberDot(totalReceivable)}đ`;
}

function parseIsoDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
  if (!m) return null;
  return { year: m[1], month: m[2], day: m[3], iso: `${m[1]}-${m[2]}-${m[3]}` };
}

function formatDateArrowRange(checkIn, checkOut) {
  const a = parseIsoDate(checkIn);
  const b = parseIsoDate(checkOut);
  if (!a && !b) return 'Chưa có ngày';
  if (a && !b) return `${a.day}/${a.month}/${a.year}`;
  if (!a && b) return `${b.day}/${b.month}/${b.year}`;
  if (a.year === b.year) {
    return `${a.day}/${a.month} \u2192 ${b.day}/${b.month}/${b.year}`;
  }
  return `${a.day}/${a.month}/${a.year} \u2192 ${b.day}/${b.month}/${b.year}`;
}

function formatBranchLabel(branch) {
  const clean = String(branch || '').trim();
  if (!clean) return '';
  return /^vp\b/i.test(clean) ? clean : `VP ${clean}`;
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

function normalizeOrderRow(raw = {}) {
  const totalReceivable = Math.max(0, Math.round(Number(raw.totalReceivable) || 0));
  const actualReceived = Math.max(0, Math.round(Number(raw.actualReceived) || 0));
  const remainingReceivable = raw.remainingReceivable !== undefined && raw.remainingReceivable !== null
    ? Math.max(0, Math.round(Number(raw.remainingReceivable) || 0))
    : Math.max(0, totalReceivable - actualReceived);
  const totalPayable = Math.max(0, Math.round(Number(raw.totalPayable ?? raw.totalNet) || 0));
  const actualPaid = Math.max(0, Math.round(Number(raw.actualPaid) || 0));
  const orderType = String(raw.orderType || 'BOOKING').toUpperCase();
  const status = String(raw.status || 'draft_unsent').toLowerCase();

  return {
    ...raw,
    orderCode: String(raw.orderCode || '').trim().toUpperCase(),
    orderType: ORDER_TYPE_LABELS[orderType] ? orderType : 'BOOKING',
    status: STATUS_META[status] ? status : 'draft_unsent',
    guestRepName: String(raw.guestRepName || '').trim(),
    guestPhone: String(raw.guestPhone || '').trim(),
    ctvName: String(raw.ctvName || '').trim(),
    salesEmail: String(raw.salesEmail || '').trim().toLowerCase(),
    salesName: String(raw.salesName || '').trim(),
    branch: String(raw.branch || '').trim(),
    primaryServiceName: String(raw.primaryServiceName || raw.supplierName || '').trim(),
    itemCount: Math.max(1, Number(raw.itemCount) || 1),
    checkIn: String(raw.checkIn || '').slice(0, 10),
    checkOut: String(raw.checkOut || '').slice(0, 10),
    totalRooms: Math.max(0, Number(raw.totalRooms) || 0),
    primarySupplierCodeRef: String(raw.primarySupplierCodeRef || '').trim(),
    totalReceivable,
    actualReceived,
    remainingReceivable,
    totalPayable,
    actualPaid,
    isLocked: raw.isLocked === true,
    allotmentTag: String(raw.allotmentTag || '').trim(),
    updatedAtEpoch: Number(raw.updatedAtEpoch) || (Date.parse(raw.updatedAt || '') ? Math.floor(Date.parse(raw.updatedAt) / 1000) : 0)
  };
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
  } else if (kind === 'filter') {
    addPath('M3 5h14M6 10h8M8.5 15h3');
  } else if (kind === 'refresh') {
    addPath('M16.5 10a6.5 6.5 0 1 1-1.9-4.6L16.5 7M16.5 3.5V7H13');
  } else if (kind === 'alert') {
    addPath('M10 3.2L17.2 16H2.8L10 3.2z');
    addPath('M10 8v3.6M10 14.2h.01');
  } else if (kind === 'close') {
    addPath('M5.5 5.5l9 9M14.5 5.5l-9 9');
  } else if (kind === 'lock') {
    addPath('M6 9V6.8a4 4 0 0 1 8 0V9');
    addPath('M5 9h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z');
  } else if (kind === 'more') {
    for (const cy of ['4.5', '10', '15.5']) {
      const dot = doc.createElementNS(ns, 'circle');
      dot.setAttribute('cx', '10');
      dot.setAttribute('cy', cy);
      dot.setAttribute('r', '1.4');
      dot.setAttribute('fill', 'currentColor');
      dot.setAttribute('stroke', 'none');
      svg.appendChild(dot);
    }
  }
  return svg;
}

function el(doc, tag, className = '', text = '') {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== '') node.textContent = text;
  return node;
}

function resolveScrollContainer(hostEl) {
  let cur = hostEl;
  while (cur && cur !== hostEl.ownerDocument?.body && cur !== hostEl.ownerDocument?.documentElement) {
    if (cur.id === 'tt-ops-root' || cur.classList?.contains('tt-ops-main') || cur.classList?.contains('tt-ops-body')) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return hostEl?.ownerDocument?.defaultView || null;
}

function readScrollPos(scroller) {
  if (!scroller) return 0;
  if (typeof scroller.scrollTop === 'number') return scroller.scrollTop;
  if (typeof scroller.scrollY === 'number') return scroller.scrollY;
  return 0;
}

function writeScrollPos(scroller, top) {
  if (!scroller || !Number.isFinite(top) || top < 0) return;
  if (typeof scroller.scrollTop === 'number') {
    scroller.scrollTop = top;
  } else if (typeof scroller.scrollTo === 'function') {
    scroller.scrollTo(0, top);
  }
}

function countActiveAdvancedFilters(state, roleFlags) {
  let n = 0;
  if (state.status) n += 1;
  if (state.dateFrom) n += 1;
  if (state.dateTo) n += 1;
  if (roleFlags.canFilterSales && state.salesEmail) n += 1;
  if (roleFlags.canFilterBranch && state.branch) n += 1;
  return n;
}

function filterOrdersLocally(orders, state) {
  const qFold = normalizeFold(state.q);
  return orders.filter((ord) => {
    if (state.orderType && state.orderType !== 'ALL' && ord.orderType !== state.orderType) {
      return false;
    }
    if (state.status && ord.status !== state.status) {
      return false;
    }
    if (state.salesEmail && ord.salesEmail !== state.salesEmail.toLowerCase()) {
      return false;
    }
    if (state.branch) {
      const targetBr = normalizeFold(state.branch).replace(/^vp\s+/, '');
      const ordBr = normalizeFold(ord.branch).replace(/^vp\s+/, '');
      if (ordBr !== targetBr) return false;
    }
    if (state.dateFrom && ord.checkIn && ord.checkIn < state.dateFrom) {
      return false;
    }
    if (state.dateTo && ord.checkIn && ord.checkIn > state.dateTo) {
      return false;
    }
    if (qFold) {
      const hay = normalizeFold([
        ord.orderCode,
        ord.primarySupplierCodeRef,
        ord.primaryServiceName,
        ord.guestRepName,
        ord.guestPhone,
        ord.ctvName,
        ord.salesName,
        ord.branch
      ].join(' '));
      if (!hay.includes(qFold)) return false;
    }
    return true;
  });
}

function resolveRoleContext(actor = {}) {
  const isSuperAdmin = actor.isSuperAdmin === true;
  const isAccountant = isSuperAdmin || actor.isAccountant === true || actor.permissions?.ops_finance === true;
  const isManager = isSuperAdmin || actor.isManager === true;
  const isOperator = isSuperAdmin || actor.isOperator === true;
  const canViewAllBranches = isSuperAdmin || actor.canViewAllBranches === true || isAccountant;
  const hasFinanceRights = Boolean(
    actor.canViewFinancialColumns === true || isSuperAdmin || isAccountant || isManager
  );
  const isAccountantOnly = Boolean(actor.isAccountant === true && !isManager && !isSuperAdmin);
  const isSalesOnly = Boolean(!isManager && !isAccountant && !isOperator && !isSuperAdmin);
  const canShowActionMenu = Boolean(
    hasFinanceRights || isOperator || actor.permissions?.ops_finance === true || actor.permissions?.ops_vouchers === true
  );
  const branchText = String(actor.branch || '').trim();
  const branchScopeLabel = canViewAllBranches
    ? 'Tất cả chi nhánh'
    : (branchText ? formatBranchLabel(branchText) : 'Chi nhánh phụ trách');

  let mobileTitle = 'Danh sách đơn';
  let mobileSubtitle = `Quản lý \u00b7 ${branchScopeLabel}`;
  if (isSalesOnly) {
    mobileTitle = 'Đơn của tôi';
    mobileSubtitle = 'Sales \u00b7 Đơn mình phụ trách';
  } else if (isAccountantOnly) {
    mobileTitle = 'Danh sách đơn';
    mobileSubtitle = 'Kế toán \u00b7 Đối soát và chứng từ';
  }

  const desktopTitle = 'Danh sách đơn \u00b7 Tài chính';
  const desktopSubtitle = canViewAllBranches
    ? 'Kế toán / Quản lý được cấp quyền tài chính'
    : `Quản lý có quyền tài chính \u00b7 ${branchScopeLabel}`;

  return {
    isSuperAdmin,
    isAccountant,
    isManager,
    isOperator,
    isAccountantOnly,
    isSalesOnly,
    canViewAllBranches,
    hasFinanceRights,
    canShowActionMenu,
    canFilterSales: !isSalesOnly,
    canFilterBranch: canViewAllBranches,
    branchScopeLabel,
    mobileTitle,
    mobileSubtitle,
    desktopTitle,
    desktopSubtitle
  };
}

export async function renderOpsOrderListView(hostEl, ctx = {}, params = {}) {
  if (!hostEl) return { destroy() {} };

  if (typeof hostEl.__ttOrderListCleanup === 'function') {
    hostEl.__ttOrderListCleanup();
    hostEl.__ttOrderListCleanup = null;
  }

  const doc = ctx.doc || hostEl.ownerDocument || document;
  const actor = ctx?.bootstrap?.actor || ctx?.actor || {};
  const client = ctx?.client || null;
  const roleFlags = resolveRoleContext(actor);

  const state = getSharedState(ctx);
  if (params && typeof params === 'object') {
    if (params.orderType && ORDER_TABS.some((t) => t.key === params.orderType)) {
      state.orderType = params.orderType;
    }
    if (typeof params.q === 'string') state.q = params.q;
    if (typeof params.status === 'string') state.status = params.status;
    syncSharedState(ctx, state);
  }

  let allOrders = [];
  let uncAlerts = [];
  let uncDismissed = false;
  let isLoading = true;
  let errorMsg = '';
  let searchTimer = null;
  let destroyed = false;

  const scroller = resolveScrollContainer(hostEl);
  const handleScroll = () => {
    if (destroyed) return;
    state.scrollTop = readScrollPos(scroller);
    syncSharedState(ctx, state);
  };
  if (scroller && typeof scroller.addEventListener === 'function') {
    scroller.addEventListener('scroll', handleScroll, { passive: true });
  }

  const cleanup = () => {
    destroyed = true;
    if (searchTimer) {
      clearTimeout(searchTimer);
      searchTimer = null;
    }
    if (scroller && typeof scroller.removeEventListener === 'function') {
      scroller.removeEventListener('scroll', handleScroll);
    }
  };
  hostEl.__ttOrderListCleanup = cleanup;

  const openOrderDetail = (orderCode) => {
    state.scrollTop = readScrollPos(scroller);
    syncSharedState(ctx, state);
    if (typeof ctx.onOpenOrderDetail === 'function') {
      ctx.onOpenOrderDetail(orderCode);
    } else if (typeof ctx.navigate === 'function') {
      ctx.navigate('order-detail', { orderCode });
    }
  };

  const openFinanceDrawer = (order) => {
    state.scrollTop = readScrollPos(scroller);
    syncSharedState(ctx, state);
    if (typeof ctx.onOpenFinanceDrawer === 'function') {
      ctx.onOpenFinanceDrawer(order);
    } else if (typeof ctx.onToast === 'function') {
      ctx.onToast(`Thu chi đơn ${order.orderCode}`, 'info');
    }
  };

  // Root scaffold (kept stable while inner list/banners re-render cleanly)
  hostEl.innerHTML = '';
  const root = el(
    doc,
    'section',
    `tt-ops-ls-wrap tt-ol-root${roleFlags.hasFinanceRights ? ' has-finance-table' : ''}`
  );
  root.setAttribute('data-ops-view', 'orders');
  root.setAttribute('data-ops-contract', OPS_ORDER_LIST_CONTRACT_VER);
  hostEl.appendChild(root);

  // Header
  const head = el(doc, 'header', 'tt-ol-head');
  const headMain = el(doc, 'div', 'tt-ol-head-main');
  headMain.appendChild(el(doc, 'p', 'tt-ol-eyebrow', 'TIMES TRAVEL / KHU LÀM VIỆC'));

  const h1Mobile = el(doc, 'h1', 'tt-ol-title tt-ol-title-mobile', roleFlags.mobileTitle);
  const subMobile = el(doc, 'p', 'tt-ol-subtitle tt-ol-subtitle-mobile', roleFlags.mobileSubtitle);
  headMain.appendChild(h1Mobile);
  headMain.appendChild(subMobile);

  if (roleFlags.hasFinanceRights) {
    headMain.appendChild(el(doc, 'h1', 'tt-ol-title tt-ol-title-desktop', roleFlags.desktopTitle));
    headMain.appendChild(el(doc, 'p', 'tt-ol-subtitle tt-ol-subtitle-desktop', roleFlags.desktopSubtitle));
  }
  head.appendChild(headMain);

  const headActions = el(doc, 'div', 'tt-ol-head-actions');
  const refreshBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm');
  refreshBtn.type = 'button';
  refreshBtn.appendChild(createSvgIcon(doc, 'refresh'));
  refreshBtn.appendChild(doc.createTextNode('Tải lại'));
  refreshBtn.addEventListener('click', () => {
    loadData({ keepScroll: true });
  });
  headActions.appendChild(refreshBtn);

  if (typeof ctx.onOpenQuickOrder === 'function' || typeof ctx.navigate === 'function') {
    const addBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', '+ Tạo đơn nhanh');
    addBtn.type = 'button';
    addBtn.addEventListener('click', () => {
      state.scrollTop = readScrollPos(scroller);
      syncSharedState(ctx, state);
      if (typeof ctx.onOpenQuickOrder === 'function') {
        ctx.onOpenQuickOrder({});
      } else {
        ctx.navigate('quick-order', {});
      }
    });
    headActions.appendChild(addBtn);
  }
  head.appendChild(headActions);
  root.appendChild(head);

  // UNC Alerts slot
  const uncSlot = el(doc, 'div', 'tt-ol-unc-slot');
  root.appendChild(uncSlot);

  // Surface container
  const surface = el(doc, 'div', 'tt-ol-surface');
  root.appendChild(surface);

  // Tabs
  const tabsBar = el(doc, 'div', 'tt-ol-tabs');
  tabsBar.setAttribute('role', 'tablist');
  tabsBar.setAttribute('aria-label', 'Lọc theo loại đơn');
  const tabButtons = new Map();
  for (const tab of ORDER_TABS) {
    const btn = el(doc, 'button', `tt-ol-tab${state.orderType === tab.key ? ' is-active' : ''}`, tab.label);
    btn.type = 'button';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', state.orderType === tab.key ? 'true' : 'false');
    btn.addEventListener('click', () => {
      if (state.orderType === tab.key) return;
      state.orderType = tab.key;
      state.scrollTop = 0;
      syncSharedState(ctx, state);
      updateTabsUi();
      loadData({ keepScroll: false });
    });
    tabButtons.set(tab.key, btn);
    tabsBar.appendChild(btn);
  }
  surface.appendChild(tabsBar);

  function updateTabsUi() {
    for (const [key, btn] of tabButtons.entries()) {
      const active = state.orderType === key;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  }

  // Search + Filter button toolbar
  const toolbar = el(doc, 'div', 'tt-ol-toolbar');
  const searchWrap = el(doc, 'div', 'tt-ol-search-wrap');
  const searchIcon = el(doc, 'span', 'tt-ol-search-icon');
  searchIcon.appendChild(createSvgIcon(doc, 'search'));
  searchWrap.appendChild(searchIcon);

  const searchInput = doc.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'tt-ol-search-input';
  searchInput.placeholder = 'Mã, CODE, tên khách, số điện thoại...';
  searchInput.setAttribute('aria-label', 'Tìm kiếm đơn hàng theo mã nội bộ, CODE, khách sạn, tên hoặc số điện thoại khách');
  searchInput.value = state.q || '';
  searchWrap.appendChild(searchInput);

  const clearSearchBtn = el(doc, 'button', 'tt-ol-search-clear');
  clearSearchBtn.type = 'button';
  clearSearchBtn.setAttribute('aria-label', 'Xóa từ khóa tìm kiếm');
  clearSearchBtn.appendChild(createSvgIcon(doc, 'close'));
  clearSearchBtn.hidden = !state.q;
  clearSearchBtn.addEventListener('click', () => {
    searchInput.value = '';
    state.q = '';
    clearSearchBtn.hidden = true;
    syncSharedState(ctx, state);
    renderResults();
    loadData({ keepScroll: false });
  });
  searchWrap.appendChild(clearSearchBtn);

  searchInput.addEventListener('input', () => {
    state.q = searchInput.value;
    clearSearchBtn.hidden = !state.q;
    syncSharedState(ctx, state);
    renderResults();
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      loadData({ keepScroll: false, silent: true });
    }, 240);
  });
  toolbar.appendChild(searchWrap);

  const filterToggleBtn = el(doc, 'button', 'tt-ol-filter-btn');
  filterToggleBtn.type = 'button';
  filterToggleBtn.setAttribute('aria-expanded', state.filterOpen ? 'true' : 'false');
  toolbar.appendChild(filterToggleBtn);
  surface.appendChild(toolbar);

  // Filter Panel slot
  const filterPanelSlot = el(doc, 'div', 'tt-ol-filter-slot');
  surface.appendChild(filterPanelSlot);

  function renderFilterButtonLabel() {
    const activeCount = countActiveAdvancedFilters(state, roleFlags);
    filterToggleBtn.innerHTML = '';
    filterToggleBtn.classList.toggle('has-active', activeCount > 0 || state.filterOpen);
    filterToggleBtn.setAttribute('aria-expanded', state.filterOpen ? 'true' : 'false');
    filterToggleBtn.appendChild(createSvgIcon(doc, 'filter'));
    filterToggleBtn.appendChild(doc.createTextNode('Bộ lọc'));
    if (activeCount > 0) {
      filterToggleBtn.appendChild(el(doc, 'span', 'tt-ol-filter-badge', String(activeCount)));
    }
  }

  filterToggleBtn.addEventListener('click', () => {
    state.filterOpen = !state.filterOpen;
    syncSharedState(ctx, state);
    renderFilterButtonLabel();
    renderFilterPanel();
  });

  function renderFilterPanel() {
    filterPanelSlot.innerHTML = '';
    if (!state.filterOpen) return;

    const panel = el(doc, 'div', 'tt-ol-filter-panel');
    const grid = el(doc, 'div', 'tt-ol-filter-grid');

    // Status
    const fStatus = el(doc, 'label', 'tt-ol-field');
    fStatus.appendChild(el(doc, 'span', 'tt-ol-label', 'Trạng thái'));
    const statusSel = doc.createElement('select');
    statusSel.className = 'tt-ol-select';
    for (const opt of STATUS_OPTIONS) {
      const o = doc.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (state.status === opt.value) o.selected = true;
      statusSel.appendChild(o);
    }
    fStatus.appendChild(statusSel);
    grid.appendChild(fStatus);

    // Date From
    const fFrom = el(doc, 'label', 'tt-ol-field');
    fFrom.appendChild(el(doc, 'span', 'tt-ol-label', 'Ngày nhận từ'));
    const fromInput = doc.createElement('input');
    fromInput.type = 'date';
    fromInput.className = 'tt-ol-input';
    fromInput.value = state.dateFrom || '';
    fFrom.appendChild(fromInput);
    grid.appendChild(fFrom);

    // Date To
    const fTo = el(doc, 'label', 'tt-ol-field');
    fTo.appendChild(el(doc, 'span', 'tt-ol-label', 'Đến ngày'));
    const toInput = doc.createElement('input');
    toInput.type = 'date';
    toInput.className = 'tt-ol-input';
    toInput.value = state.dateTo || '';
    fTo.appendChild(toInput);
    grid.appendChild(fTo);

    // Sales filter (Manager / Accountant / SuperAdmin)
    let salesSel = null;
    if (roleFlags.canFilterSales) {
      const fSales = el(doc, 'label', 'tt-ol-field');
      fSales.appendChild(el(doc, 'span', 'tt-ol-label', 'Nhân viên Sales'));
      salesSel = doc.createElement('select');
      salesSel.className = 'tt-ol-select';
      const allOpt = doc.createElement('option');
      allOpt.value = '';
      allOpt.textContent = 'Tất cả Sales';
      salesSel.appendChild(allOpt);

      const salesMap = new Map();
      for (const ord of allOrders) {
        if (ord.salesEmail) {
          salesMap.set(ord.salesEmail, ord.salesName || ord.salesEmail);
        }
      }
      if (state.salesEmail && !salesMap.has(state.salesEmail)) {
        salesMap.set(state.salesEmail, state.salesEmail);
      }
      for (const [email, name] of salesMap.entries()) {
        const o = doc.createElement('option');
        o.value = email;
        o.textContent = name === email ? email : `${name} (${email})`;
        if (state.salesEmail === email) o.selected = true;
        salesSel.appendChild(o);
      }
      fSales.appendChild(salesSel);
      grid.appendChild(fSales);
    }

    // Branch filter (All-branches scope)
    let branchSel = null;
    if (roleFlags.canFilterBranch) {
      const fBr = el(doc, 'label', 'tt-ol-field');
      fBr.appendChild(el(doc, 'span', 'tt-ol-label', 'Chi nhánh'));
      branchSel = doc.createElement('select');
      branchSel.className = 'tt-ol-select';
      const allOpt = doc.createElement('option');
      allOpt.value = '';
      allOpt.textContent = 'Tất cả chi nhánh';
      branchSel.appendChild(allOpt);

      const branchSet = new Set(DEFAULT_BRANCHES);
      for (const ord of allOrders) {
        if (ord.branch) branchSet.add(ord.branch.replace(/^VP\s+/i, '').trim());
      }
      if (state.branch) branchSet.add(state.branch.replace(/^VP\s+/i, '').trim());
      for (const br of branchSet) {
        if (!br) continue;
        const o = doc.createElement('option');
        o.value = br;
        o.textContent = formatBranchLabel(br);
        if (normalizeFold(state.branch).replace(/^vp\s+/, '') === normalizeFold(br)) {
          o.selected = true;
        }
        branchSel.appendChild(o);
      }
      fBr.appendChild(branchSel);
      grid.appendChild(fBr);
    }

    panel.appendChild(grid);

    const actions = el(doc, 'div', 'tt-ol-filter-actions');
    const resetBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Đặt lại');
    resetBtn.type = 'button';
    resetBtn.addEventListener('click', () => {
      state.status = '';
      state.dateFrom = '';
      state.dateTo = '';
      state.salesEmail = '';
      state.branch = '';
      state.scrollTop = 0;
      syncSharedState(ctx, state);
      renderFilterButtonLabel();
      renderFilterPanel();
      loadData({ keepScroll: false });
    });

    const applyBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-primary tt-ol-btn-sm', 'Áp dụng bộ lọc');
    applyBtn.type = 'button';
    applyBtn.addEventListener('click', () => {
      state.status = statusSel.value;
      state.dateFrom = fromInput.value;
      state.dateTo = toInput.value;
      if (salesSel) state.salesEmail = salesSel.value;
      if (branchSel) state.branch = branchSel.value;
      state.filterOpen = false;
      state.scrollTop = 0;
      syncSharedState(ctx, state);
      renderFilterButtonLabel();
      renderFilterPanel();
      loadData({ keepScroll: false });
    });

    actions.appendChild(resetBtn);
    actions.appendChild(applyBtn);
    panel.appendChild(actions);
    filterPanelSlot.appendChild(panel);
  }

  // Meta hint & count row
  const metaRow = el(doc, 'div', 'tt-ol-meta-row');
  surface.appendChild(metaRow);

  // Content container (Cards + Desktop Finance Table)
  const resultsSlot = el(doc, 'div', 'tt-ol-results-slot');
  surface.appendChild(resultsSlot);

  // Footer instructions matching Images 05, 06, 08
  const footMobile = el(doc, 'p', 'tt-ol-foot-note tt-ol-foot-note-mobile', 'Bấm mã nội bộ màu xanh để mở Chi tiết đơn.');
  surface.appendChild(footMobile);
  if (roleFlags.hasFinanceRights) {
    const footDesktop = el(
      doc,
      'p',
      'tt-ol-foot-note tt-ol-foot-note-desktop',
      'Bấm mã nội bộ để mở đơn. Dấu \u22ef dành cho chứng từ và thao tác theo quyền.'
    );
    surface.appendChild(footDesktop);
  }

  function renderUncBanner() {
    uncSlot.innerHTML = '';
    if (uncDismissed || !Array.isArray(uncAlerts) || uncAlerts.length === 0) return;

    const hasUrgent = uncAlerts.some((a) => a.tier === '2h_urgent');
    const banner = el(doc, 'div', `tt-ol-unc-banner${hasUrgent ? ' is-urgent' : ''}`);
    banner.setAttribute('role', 'status');

    const headRow = el(doc, 'div', 'tt-ol-unc-head');
    const title = el(doc, 'div', 'tt-ol-unc-title');
    title.appendChild(createSvgIcon(doc, 'alert'));
    const urgentCount = uncAlerts.filter((a) => a.tier === '2h_urgent').length;
    const summaryText = urgentCount > 0
      ? `Nhắc thiếu UNC: ${uncAlerts.length} đơn cần bổ sung (${urgentCount} đơn sát hạn dưới 2 giờ)`
      : `Nhắc thiếu UNC trước hạn 24 giờ: ${uncAlerts.length} đơn chưa có chứng từ`;
    title.appendChild(doc.createTextNode(summaryText));
    headRow.appendChild(title);

    const hideBtn = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Ẩn nhắc');
    hideBtn.type = 'button';
    hideBtn.addEventListener('click', () => {
      uncDismissed = true;
      renderUncBanner();
    });
    headRow.appendChild(hideBtn);
    banner.appendChild(headRow);

    const list = el(doc, 'div', 'tt-ol-unc-list');
    const visibleAlerts = uncAlerts.slice(0, 6);
    for (const al of visibleAlerts) {
      const chip = el(doc, 'button', 'tt-ol-unc-chip');
      chip.type = 'button';
      chip.appendChild(el(doc, 'span', 'tt-ol-unc-chip-code', `${al.orderCode || ''} \u2197`));
      if (al.supplierName) {
        chip.appendChild(el(doc, 'span', '', al.supplierName));
      }
      const tierLabel = al.tier === '2h_urgent'
        ? `Còn ${al.hoursLeft ?? '<2'}h (2h)`
        : `Còn ${al.hoursLeft ?? '<24'}h (24h)`;
      chip.appendChild(el(doc, 'span', `tt-ol-unc-chip-tier${al.tier === '2h_urgent' ? ' is-urgent' : ''}`, tierLabel));
      chip.addEventListener('click', () => openOrderDetail(al.orderCode));
      list.appendChild(chip);
    }
    if (uncAlerts.length > visibleAlerts.length) {
      list.appendChild(el(doc, 'span', 'tt-ol-meta-hint', `+${uncAlerts.length - visibleAlerts.length} đơn khác`));
    }
    banner.appendChild(list);
    uncSlot.appendChild(banner);
  }

  function buildOrderCodeButton(order) {
    const btn = el(doc, 'button', 'tt-ol-code-link', `${order.orderCode} \u2197`);
    btn.type = 'button';
    btn.setAttribute('aria-label', `Mở chi tiết đơn ${order.orderCode}`);
    btn.addEventListener('click', () => openOrderDetail(order.orderCode));
    return btn;
  }

  function buildMoreButton(order) {
    const btn = el(doc, 'button', 'tt-ol-more-btn');
    btn.type = 'button';
    btn.setAttribute('aria-label', `Mở thu chi và thao tác đơn ${order.orderCode}`);
    btn.setAttribute('title', 'Thu chi và phiếu theo quyền');
    btn.appendChild(createSvgIcon(doc, 'more'));
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openFinanceDrawer(order);
    });
    return btn;
  }

  function buildStatusBadge(status) {
    const meta = STATUS_META[status] || STATUS_META.draft_unsent;
    return el(doc, 'span', `tt-ol-badge ${meta.cls}`, meta.label);
  }

  function buildMobileCard(order, idx) {
    const meta = STATUS_META[order.status] || STATUS_META.draft_unsent;
    const card = el(doc, 'article', `tt-ol-card ${meta.cls}`);
    card.setAttribute('data-order-code', order.orderCode);

    // Top bar: #idx + Blue Code + optional Quỹ ôm / Locked + ... button
    const top = el(doc, 'div', 'tt-ol-card-top');
    const topLeft = el(doc, 'div', 'tt-ol-card-top-left');
    topLeft.appendChild(el(doc, 'span', 'tt-ol-idx', `#${idx + 1}`));
    topLeft.appendChild(buildOrderCodeButton(order));
    if (order.allotmentTag) {
      topLeft.appendChild(el(doc, 'span', 'tt-ol-tag-allotment', 'Quỹ ôm'));
    }
    if (order.isLocked) {
      const lockBadge = el(doc, 'span', 'tt-ol-tag-locked');
      lockBadge.appendChild(createSvgIcon(doc, 'lock'));
      lockBadge.appendChild(doc.createTextNode('Đã khóa'));
      topLeft.appendChild(lockBadge);
    }
    top.appendChild(topLeft);

    if (roleFlags.canShowActionMenu) {
      top.appendChild(buildMoreButton(order));
    }
    card.appendChild(top);

    // Service title
    card.appendChild(el(doc, 'h2', 'tt-ol-service-name', order.primaryServiceName || 'Dịch vụ chưa cập nhật'));

    // Role-specific subtitle:
    // Sales: NEVER repeats own name; shows OrderType (+ extra services if >1)
    // Manager/Accountant: shows Sales Name · VP Branch (+ extra services if >1)
    const extraSvc = order.itemCount > 1 ? ` \u00b7 +${order.itemCount - 1} dịch vụ` : '';
    let subText = '';
    if (roleFlags.isSalesOnly) {
      subText = `${ORDER_TYPE_LABELS[order.orderType] || 'Booking'}${extraSvc}`;
    } else {
      const staffParts = [];
      if (order.salesName) staffParts.push(order.salesName);
      if (order.branch) staffParts.push(formatBranchLabel(order.branch));
      subText = staffParts.length
        ? `${staffParts.join(' \u00b7 ')}${extraSvc}`
        : `${ORDER_TYPE_LABELS[order.orderType] || 'Booking'}${extraSvc}`;
    }
    card.appendChild(el(doc, 'p', 'tt-ol-service-sub', subText));

    // Info rows: Guest Rep, Dates, Rooms + CODE
    const info = el(doc, 'div', 'tt-ol-info-grid');

    const rGuest = el(doc, 'div', 'tt-ol-info-row');
    rGuest.appendChild(el(doc, 'span', 'tt-ol-info-k', 'Đại diện khách'));
    rGuest.appendChild(el(doc, 'span', 'tt-ol-info-v', order.guestRepName || 'Chưa cập nhật'));
    info.appendChild(rGuest);

    const rDate = el(doc, 'div', 'tt-ol-info-row');
    rDate.appendChild(el(doc, 'span', 'tt-ol-info-k', 'Nhận \u2192 Trả'));
    rDate.appendChild(el(doc, 'span', 'tt-ol-info-v is-date', formatDateArrowRange(order.checkIn, order.checkOut)));
    info.appendChild(rDate);

    const roomCodeParts = [];
    if (order.totalRooms > 0) roomCodeParts.push(`${order.totalRooms} phòng`);
    roomCodeParts.push(order.primarySupplierCodeRef ? `CODE ${order.primarySupplierCodeRef}` : 'Chưa có CODE');
    info.appendChild(el(doc, 'div', 'tt-ol-room-code', roomCodeParts.join(' \u00b7 ')));
    card.appendChild(info);

    // Financial summary footer (NO NET / vouchers / commissions on general list)
    const fin = el(doc, 'div', 'tt-ol-card-fin');
    const finLine = el(doc, 'div', 'tt-ol-fin-line');
    finLine.appendChild(el(doc, 'span', 'tt-ol-fin-label', 'Đã thu / Phải thu'));
    finLine.appendChild(el(doc, 'span', 'tt-ol-fin-val', formatPaidOverTotal(order.actualReceived, order.totalReceivable)));
    fin.appendChild(finLine);

    const foot = el(doc, 'div', 'tt-ol-card-foot');
    if (order.remainingReceivable > 0) {
      foot.appendChild(el(doc, 'span', 'tt-ol-remaining', `Còn phải thu: ${formatVnd(order.remainingReceivable)}`));
    } else {
      foot.appendChild(el(doc, 'span', 'tt-ol-remaining-empty'));
    }
    foot.appendChild(buildStatusBadge(order.status));
    fin.appendChild(foot);
    card.appendChild(fin);

    return card;
  }

  function buildDesktopFinanceTable(orders) {
    const wrap = el(doc, 'div', 'tt-ol-table-wrap');
    const table = el(doc, 'table', 'tt-ol-table');
    table.setAttribute('aria-label', 'Bảng danh sách đơn tài chính');

    const thead = doc.createElement('thead');
    const hr = doc.createElement('tr');
    const cols = [
      { label: 'Mã đơn / Dịch vụ', cls: '' },
      { label: 'Nhân viên / CN', cls: '' },
      { label: 'Tổng phải thu', cls: 'is-num' },
      { label: 'Thực thu', cls: 'is-num' },
      { label: 'Còn phải thu', cls: 'is-num' },
      { label: 'Tổng phải chi', cls: 'is-num' },
      { label: 'Thực chi', cls: 'is-num' },
      { label: '', cls: 'is-act' }
    ];
    for (const c of cols) {
      const th = el(doc, 'th', c.cls, c.label);
      th.scope = 'col';
      if (c.cls === 'is-act') th.setAttribute('aria-label', 'Thao tác');
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = doc.createElement('tbody');
    for (const order of orders) {
      const tr = doc.createElement('tr');
      tr.setAttribute('data-order-code', order.orderCode);

      // Col 1: Mã đơn / Dịch vụ + Quỹ ôm (if any) + Status badge
      const tdOrder = doc.createElement('td');
      const box = el(doc, 'div', 'tt-ol-td-order');
      const codeRow = el(doc, 'div', 'tt-ol-td-code-row');
      codeRow.appendChild(buildOrderCodeButton(order));
      if (order.allotmentTag) {
        codeRow.appendChild(el(doc, 'span', 'tt-ol-tag-allotment', 'Quỹ ôm'));
      }
      if (order.isLocked) {
        const lockBadge = el(doc, 'span', 'tt-ol-tag-locked');
        lockBadge.appendChild(createSvgIcon(doc, 'lock'));
        lockBadge.appendChild(doc.createTextNode('Đã khóa'));
        codeRow.appendChild(lockBadge);
      }
      box.appendChild(codeRow);
      const svcLabel = order.itemCount > 1
        ? `${order.primaryServiceName || 'Dịch vụ'} (+${order.itemCount - 1})`
        : (order.primaryServiceName || 'Dịch vụ');
      box.appendChild(el(doc, 'div', 'tt-ol-td-svc', svcLabel));
      box.appendChild(buildStatusBadge(order.status));
      tdOrder.appendChild(box);
      tr.appendChild(tdOrder);

      // Col 2: Nhân viên / CN
      const tdStaff = doc.createElement('td');
      tdStaff.appendChild(el(doc, 'div', 'tt-ol-td-staff-name', order.salesName || order.salesEmail || '—'));
      if (order.branch) {
        tdStaff.appendChild(el(doc, 'div', 'tt-ol-td-staff-branch', formatBranchLabel(order.branch)));
      }
      tr.appendChild(tdStaff);

      // Col 3: Tổng phải thu
      const tdTr = el(doc, 'td', 'is-num tt-ol-num-strong', formatVnd(order.totalReceivable));
      tr.appendChild(tdTr);

      // Col 4: Thực thu
      const tdAr = el(doc, 'td', 'is-num tt-ol-num-strong', formatVnd(order.actualReceived));
      tr.appendChild(tdAr);

      // Col 5: Còn phải thu
      const tdRem = el(
        doc,
        'td',
        `is-num ${order.remainingReceivable > 0 ? 'tt-ol-num-due' : 'tt-ol-num-strong'}`,
        formatVnd(order.remainingReceivable)
      );
      tr.appendChild(tdRem);

      // Col 6: Tổng phải chi
      const tdTp = el(doc, 'td', 'is-num tt-ol-num-strong', formatVnd(order.totalPayable));
      tr.appendChild(tdTp);

      // Col 7: Thực chi
      const tdAp = el(doc, 'td', 'is-num tt-ol-num-strong', formatVnd(order.actualPaid));
      tr.appendChild(tdAp);

      // Col 8: ... action
      const tdAct = el(doc, 'td', 'is-act');
      if (roleFlags.canShowActionMenu) {
        tdAct.appendChild(buildMoreButton(order));
      }
      tr.appendChild(tdAct);

      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    return wrap;
  }

  function renderResults() {
    const filtered = filterOrdersLocally(allOrders, state);

    // Update meta row
    metaRow.innerHTML = '';
    const leftMeta = el(doc, 'div', 'tt-ol-meta-left');
    const hintText = roleFlags.isSalesOnly
      ? 'Trạng thái \u00b7 Ngày lưu trú'
      : 'Nhân viên \u00b7 Chi nhánh \u00b7 Trạng thái';
    leftMeta.appendChild(el(doc, 'div', 'tt-ol-meta-hint', hintText));
    const countSuffix = roleFlags.hasFinanceRights ? ` \u00b7 ${roleFlags.branchScopeLabel}` : '';
    leftMeta.appendChild(el(doc, 'div', 'tt-ol-meta-count', `${filtered.length} kết quả${countSuffix}`));
    metaRow.appendChild(leftMeta);

    resultsSlot.innerHTML = '';

    if (isLoading && allOrders.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Đang tải danh sách đơn...'));
      box.appendChild(el(doc, 'div', '', 'Vui lòng chờ trong giây lát.'));
      resultsSlot.appendChild(box);
      return;
    }

    if (errorMsg) {
      const box = el(doc, 'div', 'tt-ol-state-box is-error');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Không thể tải danh sách đơn'));
      box.appendChild(el(doc, 'div', '', errorMsg));
      const retry = el(doc, 'button', 'tt-ol-btn tt-ol-btn-sm', 'Thử tải lại');
      retry.type = 'button';
      retry.style.marginTop = '10px';
      retry.addEventListener('click', () => loadData({ keepScroll: false }));
      box.appendChild(retry);
      resultsSlot.appendChild(box);
      return;
    }

    if (filtered.length === 0) {
      const box = el(doc, 'div', 'tt-ol-state-box');
      box.appendChild(el(doc, 'p', 'tt-ol-state-title', 'Chưa có đơn hàng phù hợp'));
      box.appendChild(el(doc, 'div', '', 'Thử thay đổi bộ lọc hoặc tạo đơn mới ngay.'));
      resultsSlot.appendChild(box);
      return;
    }

    // Mobile / Sales cards
    const cardsWrap = el(doc, 'div', 'tt-ol-cards');
    filtered.forEach((order, idx) => {
      cardsWrap.appendChild(buildMobileCard(order, idx));
    });
    resultsSlot.appendChild(cardsWrap);

    // Desktop Finance Table (CSS shows at >= 960px when .has-finance-table)
    if (roleFlags.hasFinanceRights) {
      resultsSlot.appendChild(buildDesktopFinanceTable(filtered));
    }
  }

  async function loadData({ keepScroll = true, silent = false } = {}) {
    if (!silent) {
      isLoading = true;
      errorMsg = '';
      renderResults();
    }
    refreshBtn.disabled = true;

    try {
      if (!client || typeof client.listOrders !== 'function') {
        throw new Error('OpsClient chưa được khởi tạo.');
      }

      const queryFilter = {
        orderType: state.orderType === 'ALL' ? '' : state.orderType,
        status: state.status,
        q: state.q.trim(),
        dateFrom: state.dateFrom,
        dateTo: state.dateTo,
        salesEmail: roleFlags.canFilterSales ? state.salesEmail : '',
        branch: roleFlags.canFilterBranch ? state.branch : ''
      };

      const ordersPromise = client.listOrders(queryFilter);
      const uncPromise = typeof client.getUncAlerts === 'function'
        ? client.getUncAlerts().catch(() => null)
        : Promise.resolve(null);

      const [ordersRes, uncRes] = await Promise.all([ordersPromise, uncPromise]);
      if (destroyed) return;

      const rawList = ordersRes?.orders || ordersRes?.items || ordersRes?.rows || [];
      allOrders = Array.isArray(rawList) ? rawList.map(normalizeOrderRow) : [];
      allOrders.sort((a, b) => (b.updatedAtEpoch || 0) - (a.updatedAtEpoch || 0));

      if (uncRes) {
        const rawAlerts = uncRes?.alerts || uncRes?.items || [];
        uncAlerts = Array.isArray(rawAlerts) ? rawAlerts : [];
      }

      isLoading = false;
      errorMsg = '';
      renderUncBanner();
      if (state.filterOpen) renderFilterPanel();
      renderResults();

      if (keepScroll && state.scrollTop > 0) {
        const targetScroll = state.scrollTop;
        requestAnimationFrame(() => {
          if (!destroyed) writeScrollPos(scroller, targetScroll);
        });
      }
    } catch (err) {
      if (destroyed) return;
      isLoading = false;
      errorMsg = err?.message || 'Lỗi kết nối máy chủ.';
      renderResults();
    } finally {
      if (!destroyed) refreshBtn.disabled = false;
    }
  }

  renderFilterButtonLabel();
  renderFilterPanel();
  await loadData({ keepScroll: true });

  return { destroy: cleanup };
}
