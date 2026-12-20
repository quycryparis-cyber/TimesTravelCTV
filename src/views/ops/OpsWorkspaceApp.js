/**
 * Times Travel CTV v6.8.4 — Lazy Full-Screen Workspace Shell (src/views/ops/OpsWorkspaceApp.js)
 * Implements OpsUiContract (OPS_UI_CONTRACT_VER = '1.1'):
 * - Auto-injects all stylesheets from OPS_STYLESHEET_URLS (idempotent, zero duplicate)
 * - Mounts #tt-ops-root full-screen overlay in the same tab/session; "Ve Cong CTV" restores 100% portal state
 * - Opens 'dashboard' by default; uniform 5-item primary nav on BOTH Desktop & Mobile:
 *     Dashboard -> Nha cung cap -> Don hang -> Them don -> Tai chinh
 * - Inside Tai chinh, provides 6 sub-tabs reachable in <= 2 taps on 320px:
 *     Phieu thu/chi & OpEx | Doi soat | Hoa don VAT | Hoa hong | Chi tieu KPI | Cai dat & Go-Live
 * - Dedicated 'Nhan vien' admin header button rendered in DOM ONLY when actor.canViewStaff === true
 * - Preserves legacy alias 'settings' -> 'go-live' & { destroy } cleanup hooks
 * - Zero Emoji Unicode, Zero external CDN
 */
import { OpsClient, OPS_STYLESHEET_URLS, OPS_UI_CONTRACT_VER } from '../../utils/OpsClient.js';
import { renderOpsQuickOrderView } from './OpsQuickOrderView.js';
import { renderOpsEmailPreviewView } from './OpsEmailPreviewView.js';
import { renderOpsOrderDetailView } from './OpsOrderDetailView.js';

export { OPS_UI_CONTRACT_VER };

const PRIMARY_NAV_SPECS = Object.freeze([
  { route: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
  { route: 'suppliers', label: 'Nhà cung cấp', icon: 'suppliers' },
  { route: 'orders', label: 'Đơn hàng', icon: 'orders' },
  { route: 'quick-order', label: 'Thêm đơn', icon: 'quick-order', extraClass: 'is-add' },
  { route: 'finance', label: 'Tài chính', icon: 'finance' }
]);

const FINANCE_SUBTAB_SPECS = Object.freeze([
  { key: 'vouchers', label: 'Phiếu thu/chi & OpEx' },
  { key: 'reconcile', label: 'Đối soát' },
  { key: 'invoices', label: 'Hóa đơn VAT' },
  { key: 'commissions', label: 'Hoa hồng' },
  { key: 'kpi', label: 'Chỉ tiêu KPI' },
  { key: 'go-live', label: 'Cài đặt & Go-Live' }
]);

const FINANCE_SUBTAB_SET = new Set(FINANCE_SUBTAB_SPECS.map((t) => t.key));

const ALL_OPS_ROUTES = new Set([
  'dashboard',
  'suppliers',
  'orders',
  'quick-order',
  'finance',
  'staff',
  'email-preview',
  'order-detail',
  'vouchers',
  'reconcile',
  'invoices',
  'commissions',
  'kpi',
  'go-live'
]);

function canAccessFinanceSubTab(subTab, actor) {
  const k = String(subTab || '').toLowerCase();
  if (k === 'reconcile' || k === 'go-live') {
    return Boolean(actor?.isSuperAdmin || actor?.isAccountant);
  }
  if (k === 'kpi') {
    return Boolean(actor?.isSuperAdmin || actor?.isManager || actor?.isAccountant);
  }
  return true;
}

function canAccessOpsRoute(route, actor) {
  const r = String(route || '').toLowerCase();
  if (r === 'staff') {
    return actor?.canViewStaff === true;
  }
  if (FINANCE_SUBTAB_SET.has(r)) {
    return canAccessFinanceSubTab(r, actor);
  }
  return true;
}

const ROLE_LABELS = {
  super_admin: 'Quản trị',
  founder: 'Founder',
  director: 'Giám đốc',
  agm: 'AGM',
  manager: 'Quản lý',
  ops_manager: 'Quản lý',
  team_lead: 'Trưởng nhóm',
  accountant: 'Kế toán',
  ops_accountant: 'Kế toán',
  product: 'Sản phẩm',
  ops_product: 'Sản phẩm',
  operator: 'Điều hành',
  ops_operator: 'Điều hành',
  sales: 'Sales'
};

let activeWorkspaceHandle = null;
let customFinanceDrawerHandler = null;

/**
 * Extension hook for Phase 2+ Finance Drawer (PT/PC voucher creation & PDF export)
 * so OpsOrderListView.js never needs to change.
 */
export function setOpsFinanceDrawerHandler(handler) {
  customFinanceDrawerHandler = typeof handler === 'function' ? handler : null;
}

function formatVnd(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '0đ';
  const rounded = Math.round(n);
  const sign = rounded < 0 ? '-' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${digits}đ`;
}

function makeCssKey(href) {
  return String(href || '')
    .replace(/^.*\//, '')
    .replace(/\.css$/i, '')
    .replace(/[^a-zA-Z0-9_-]/g, '');
}

function ensureOpsStylesheets(doc) {
  const head = doc.head || doc.getElementsByTagName('head')[0];
  if (!head) return;
  for (const href of OPS_STYLESHEET_URLS) {
    const key = makeCssKey(href);
    const existing = head.querySelector(`link[data-tt-ops-css="${key}"]`)
      || head.querySelector(`link[rel="stylesheet"][href="${href}"]`);
    if (existing) continue;
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.setAttribute('data-tt-ops-css', key);
    head.appendChild(link);
  }
}

function createNavIconSvg(doc, kind) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'ops-bnav-icon');

  const addPath = (d) => {
    const p = doc.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  };

  if (kind === 'dashboard') {
    addPath('M3 3h6v6H3zM11 3h6v4h-6zM11 9h6v8h-6zM3 11h6v6H3z');
  } else if (kind === 'suppliers') {
    addPath('M3 17V5l7-2 7 2v12M3 17h14M7 9h2M11 9h2M7 13h2M11 13h2');
  } else if (kind === 'orders') {
    addPath('M5 3h10a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z');
    addPath('M7 7h6M7 10.5h6M7 14h4');
  } else if (kind === 'quick-order') {
    addPath('M10 4.5v11M4.5 10h11');
  } else if (kind === 'finance') {
    addPath('M3 6.5A1.5 1.5 0 0 1 4.5 5h11A1.5 1.5 0 0 1 17 6.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 13.5v-7z');
    addPath('M3 8.5h14M13 12h1.5');
  } else if (kind === 'staff') {
    addPath('M10 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM4.5 16.5a5.5 5.5 0 0 1 11 0');
  }
  return svg;
}

function renderPhase1FinanceDrawer(orderSummary, ctx, rootEl) {
  const doc = ctx.doc || document;
  const order = orderSummary && typeof orderSummary === 'object' ? orderSummary : {};
  const orderCode = String(order.orderCode || 'CHƯA CÓ MÃ');
  const totalReceivable = Math.max(0, Math.round(Number(order.totalReceivable) || 0));
  const actualReceived = Math.max(0, Math.round(Number(order.actualReceived) || 0));
  const remainingReceivable = order.remainingReceivable !== undefined
    ? Math.max(0, Math.round(Number(order.remainingReceivable) || 0))
    : Math.max(0, totalReceivable - actualReceived);
  const totalPayable = Math.max(0, Math.round(Number(order.totalPayable ?? order.totalNet) || 0));
  const actualPaid = Math.max(0, Math.round(Number(order.actualPaid) || 0));

  const existing = rootEl.querySelector('.ops-finance-modal-backdrop');
  if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

  const backdrop = doc.createElement('div');
  backdrop.className = 'ops-modal-backdrop ops-finance-modal-backdrop';

  const closeDrawer = () => {
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
  };

  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) closeDrawer();
  });

  const modal = doc.createElement('div');
  modal.className = 'ops-modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-label', `Tài chính ${orderCode}`);

  const head = doc.createElement('div');
  head.className = 'ops-modal-head';
  const title = doc.createElement('h3');
  title.className = 'ops-modal-title';
  title.textContent = `Tài chính \u00b7 ${orderCode}`;
  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'ops-modal-close';
  closeBtn.setAttribute('aria-label', 'Đóng');
  closeBtn.textContent = '\u00d7';
  closeBtn.addEventListener('click', closeDrawer);
  head.append(title, closeBtn);

  const rowsWrap = doc.createElement('div');
  rowsWrap.className = 'ops-fin-rows';
  const rows = [
    { label: 'Tổng phải thu', value: formatVnd(totalReceivable), isDue: false },
    { label: 'Thực thu', value: formatVnd(actualReceived), isDue: false },
    { label: 'Còn phải thu', value: formatVnd(remainingReceivable), isDue: remainingReceivable > 0 },
    { label: 'Tổng phải chi', value: formatVnd(totalPayable), isDue: false },
    { label: 'Thực chi', value: formatVnd(actualPaid), isDue: false }
  ];
  for (const r of rows) {
    const row = doc.createElement('div');
    row.className = 'ops-fin-row';
    const lbl = doc.createElement('span');
    lbl.className = 'ops-fin-row-lbl';
    lbl.textContent = r.label;
    const val = doc.createElement('span');
    val.className = `ops-fin-row-val${r.isDue ? ' is-due' : ''}`;
    val.textContent = r.value;
    row.append(lbl, val);
    rowsWrap.appendChild(row);
  }

  const ptSection = doc.createElement('div');
  ptSection.className = 'ops-fin-section';
  const ptTitle = doc.createElement('div');
  ptTitle.className = 'ops-fin-section-title';
  ptTitle.textContent = 'PHIẾU THU (PT) \u00b7 PHIẾU CHI (PC)';
  const ptNote = doc.createElement('div');
  ptNote.className = 'ops-alert ops-alert-blue';
  ptNote.style.marginBottom = '0';
  ptNote.textContent = 'Chức năng lập, xem và xuất PDF Phiếu thu (PT) / Phiếu chi (PC) cùng đối soát dòng tiền.';

  const footHint = doc.createElement('p');
  footHint.className = 'ops-help';
  footHint.textContent = 'Xuất phiếu không thực hiện thu/chi tiền.';
  ptSection.append(ptTitle, ptNote, footHint);

  const footerBtn = doc.createElement('button');
  footerBtn.type = 'button';
  footerBtn.className = 'ops-btn ops-btn-outline';
  footerBtn.textContent = 'Đóng';
  footerBtn.addEventListener('click', closeDrawer);

  modal.append(head, rowsWrap, ptSection, footerBtn);
  backdrop.appendChild(modal);
  rootEl.appendChild(backdrop);

  return { close: closeDrawer };
}

function normalizeRoute(route) {
  const r = String(route || 'dashboard').trim().toLowerCase();
  if (r === 'settings') return 'go-live';
  if (ALL_OPS_ROUTES.has(r)) return r;
  return 'dashboard';
}

function resolveDefaultFinanceSubTab(actor) {
  for (const spec of FINANCE_SUBTAB_SPECS) {
    if (canAccessFinanceSubTab(spec.key, actor)) return spec.key;
  }
  return 'vouchers';
}

export async function openOpsWorkspace({
  initialRoute = 'dashboard',
  params = {},
  getToken,
  actor = null,
  onClose = null,
  client: providedClient = null,
  doc: providedDoc = null
} = {}) {
  const doc = providedDoc || globalThis.document;
  if (!doc || !doc.body) throw new Error('OPS_WORKSPACE_DOM_REQUIRED');

  ensureOpsStylesheets(doc);

  // If already open, reuse existing session and navigate directly
  if (activeWorkspaceHandle && doc.getElementById('tt-ops-root')) {
    await activeWorkspaceHandle.navigate(initialRoute, params);
    return activeWorkspaceHandle;
  }

  const client = providedClient || new OpsClient({ getToken });
  const prevBodyOverflow = doc.body.style.overflow;
  doc.body.style.overflow = 'hidden';

  const sharedUiState = {
    ordersFilter: null,
    ordersScrollTop: 0,
    suppliersCache: null,
    lastFinanceSubTab: 'vouchers'
  };

  let currentRoute = normalizeRoute(initialRoute);
  let activeFinanceSubTab = 'vouchers';
  let currentCleanup = null;
  let bootstrapData = null;
  let effectiveActor = actor && typeof actor === 'object' ? { ...actor } : {};
  let isClosed = false;
  let routeSeq = 0;

  // Build #tt-ops-root full-screen overlay
  const rootEl = doc.createElement('div');
  rootEl.id = 'tt-ops-root';
  rootEl.setAttribute('data-ops-contract', OPS_UI_CONTRACT_VER);

  // 1. Topbar
  const topbar = doc.createElement('header');
  topbar.className = 'ops-topbar';

  const brandWrap = doc.createElement('div');
  brandWrap.className = 'ops-brand-wrap';
  const brandMark = doc.createElement('span');
  brandMark.className = 'ops-brand-mark';
  brandMark.textContent = 'TIMES TRAVEL';
  const brandSub = doc.createElement('span');
  brandSub.className = 'ops-brand-sub';
  brandSub.textContent = 'KHU LÀM VIỆC';
  brandWrap.append(brandMark, brandSub);

  // Uniform 5-item Desktop Primary Nav (exact order: Dashboard -> Nha cung cap -> Don hang -> Them don -> Tai chinh)
  const desktopNav = doc.createElement('nav');
  desktopNav.className = 'ops-desktop-nav';
  desktopNav.setAttribute('aria-label', 'Điều hướng Khu làm việc');

  const desktopNavBtns = new Map();
  for (const item of PRIMARY_NAV_SPECS) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = `ops-nav-btn${item.extraClass ? ` ${item.extraClass}` : ''}`;
    b.setAttribute('data-nav-route', item.route);
    b.textContent = item.label;
    b.addEventListener('click', () => navigate(item.route, {}));
    desktopNavBtns.set(item.route, b);
    desktopNav.appendChild(b);
  }

  const topbarRight = doc.createElement('div');
  topbarRight.className = 'ops-topbar-right';

  // Dedicated 'Nhan vien' admin header button — inserted into DOM ONLY when actor.canViewStaff === true
  let staffHeaderBtn = null;

  const actorChip = doc.createElement('div');
  actorChip.className = 'ops-actor-chip';
  const actorNameSpan = doc.createElement('span');
  const actorRoleSpan = doc.createElement('span');
  actorRoleSpan.className = 'ops-actor-role';
  actorChip.append(actorNameSpan, actorRoleSpan);

  const exitBtn = doc.createElement('button');
  exitBtn.type = 'button';
  exitBtn.className = 'ops-exit-btn';
  exitBtn.setAttribute('data-ops-exit', 'true');
  exitBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5"/><path d="M12 19l-7-7 7-7"/></svg><span>Về Cổng CTV</span>';
  exitBtn.addEventListener('click', () => closeWorkspace());

  topbarRight.append(actorChip, exitBtn);
  topbar.append(brandWrap, desktopNav, topbarRight);

  // 2. Pilot / Preview Banner
  const pilotBanner = doc.createElement('div');
  pilotBanner.className = 'ops-pilot-banner';
  pilotBanner.hidden = true;

  // 3. Main scrollable host
  const mainEl = doc.createElement('main');
  mainEl.className = 'ops-main';
  const viewHost = doc.createElement('div');
  viewHost.className = 'ops-view-host';
  mainEl.appendChild(viewHost);

  // 4. Uniform 5-item Mobile Bottom Navigation (exact order: Dashboard -> Nha cung cap -> Don hang -> Them don -> Tai chinh)
  const bottomNav = doc.createElement('nav');
  bottomNav.className = 'ops-bottom-nav ops-bottom-nav-5';
  bottomNav.setAttribute('aria-label', 'Điều hướng nhanh trên điện thoại');

  const bottomNavBtns = new Map();
  for (const item of PRIMARY_NAV_SPECS) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = `ops-bnav-btn${item.extraClass ? ` ${item.extraClass}` : ''}`;
    b.setAttribute('data-bnav-route', item.route);
    b.appendChild(createNavIconSvg(doc, item.icon));
    const lbl = doc.createElement('span');
    lbl.className = 'ops-bnav-lbl';
    lbl.textContent = item.label;
    b.appendChild(lbl);
    b.addEventListener('click', () => navigate(item.route, {}));
    bottomNavBtns.set(item.route, b);
    bottomNav.appendChild(b);
  }

  // 5. Toast stack
  const toastStack = doc.createElement('div');
  toastStack.className = 'ops-toast-stack';
  toastStack.setAttribute('aria-live', 'polite');

  rootEl.append(topbar, pilotBanner, mainEl, bottomNav, toastStack);
  doc.body.appendChild(rootEl);

  function showToast(message, type = 'info') {
    if (isClosed || !message) return;
    const t = doc.createElement('div');
    t.className = `ops-toast${type && type !== 'info' ? ` is-${type}` : ''}`;
    t.textContent = String(message);
    toastStack.appendChild(t);
    setTimeout(() => {
      if (t.parentNode) t.parentNode.removeChild(t);
    }, 3600);
  }

  function syncStaffHeaderButton() {
    const canView = effectiveActor?.canViewStaff === true;
    if (canView && !staffHeaderBtn) {
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = 'ops-staff-hdr-btn';
      btn.setAttribute('data-nav-route', 'staff');
      btn.setAttribute('data-ops-admin-staff', 'true');
      btn.appendChild(createNavIconSvg(doc, 'staff'));
      const txt = doc.createElement('span');
      txt.textContent = 'Nhân viên';
      btn.appendChild(txt);
      btn.addEventListener('click', () => navigate('staff', {}));
      topbarRight.insertBefore(btn, actorChip);
      staffHeaderBtn = btn;
    } else if (!canView && staffHeaderBtn) {
      if (staffHeaderBtn.parentNode) staffHeaderBtn.parentNode.removeChild(staffHeaderBtn);
      staffHeaderBtn = null;
    }
    if (staffHeaderBtn) {
      staffHeaderBtn.classList.toggle('is-active', currentRoute === 'staff');
    }
  }

  function updateHeaderAndBanner() {
    const a = effectiveActor || {};
    const displayName = a.name || a.displayName || a.email || 'Nhân sự Times Travel';
    const roleText = ROLE_LABELS[String(a.staffRole || a.role || '').toLowerCase()] || (a.isSuperAdmin ? 'Quản trị' : 'Nội bộ');
    actorNameSpan.textContent = displayName;
    actorRoleSpan.textContent = `\u00b7 ${roleText}`;

    syncStaffHeaderButton();

    for (const [r, btn] of desktopNavBtns.entries()) {
      btn.hidden = !canAccessOpsRoute(r, effectiveActor);
    }
    for (const [r, btn] of bottomNavBtns.entries()) {
      btn.hidden = !canAccessOpsRoute(r, effectiveActor);
    }

    const cfg = bootstrapData?.config || {};
    const env = String(cfg.activeDataEnv || 'pilot').toLowerCase();
    const gmailMode = String(cfg.gmailSendMode || 'preview_only').toLowerCase();

    if (env === 'pilot' || gmailMode !== 'live') {
      pilotBanner.hidden = false;
      pilotBanner.innerHTML = '';
      const badge = doc.createElement('span');
      badge.className = 'ops-pilot-badge';
      badge.textContent = env === 'pilot'
        ? (gmailMode === 'pilot_allowlist' ? 'PILOT \u00b7 GỬI THỬ ALLOWLIST' : 'PILOT \u00b7 XEM TRƯỚC EMAIL')
        : 'LIVE \u00b7 XEM TRƯỚC EMAIL';
      const msg = doc.createElement('span');
      msg.textContent = env === 'pilot'
        ? 'Môi trường thử nghiệm tách biệt hoàn toàn khỏi Cổng CTV; chưa gửi email thật ra nhà cung cấp.'
        : 'Chưa bật gửi Gmail thật — nút Gửi email chỉ lưu bản nháp kiểm thử.';
      pilotBanner.append(badge, msg);
    } else {
      pilotBanner.hidden = true;
    }
  }

  function updateActiveNav(route) {
    let highlightRoute = route;
    if (route === 'order-detail' || route === 'email-preview') highlightRoute = 'orders';
    else if (FINANCE_SUBTAB_SET.has(route)) highlightRoute = 'finance';

    for (const [r, btn] of desktopNavBtns.entries()) {
      btn.classList.toggle('is-active', r === highlightRoute);
    }
    for (const [r, btn] of bottomNavBtns.entries()) {
      btn.classList.toggle('is-active', r === highlightRoute);
    }
    if (staffHeaderBtn) {
      staffHeaderBtn.classList.toggle('is-active', route === 'staff');
    }
  }

  async function refreshBootstrap() {
    const res = await client.getBootstrap();
    bootstrapData = res || {};
    if (res?.actor && typeof res.actor === 'object') {
      effectiveActor = { ...effectiveActor, ...res.actor };
    }
    ctx.bootstrap = bootstrapData;
    ctx.actor = effectiveActor;
    updateHeaderAndBanner();
    return bootstrapData;
  }

  function openFinanceDrawer(orderSummary) {
    if (customFinanceDrawerHandler) {
      return customFinanceDrawerHandler(orderSummary, ctx, rootEl);
    }
    return import('./OpsFinanceDrawer.js')
      .then((m) => {
        if (m && typeof m.openOpsFinanceDrawer === 'function') {
          return m.openOpsFinanceDrawer(orderSummary, ctx);
        }
        return renderPhase1FinanceDrawer(orderSummary, ctx, rootEl);
      })
      .catch(() => renderPhase1FinanceDrawer(orderSummary, ctx, rootEl));
  }

  function runCleanup() {
    if (typeof currentCleanup === 'function') {
      try { currentCleanup(); } catch {}
    }
    currentCleanup = null;
  }

  async function mountFinanceHub(subTab, routeParams, seq) {
    let targetSub = String(subTab || sharedUiState.lastFinanceSubTab || 'vouchers').trim().toLowerCase();
    if (!FINANCE_SUBTAB_SET.has(targetSub) || !canAccessFinanceSubTab(targetSub, effectiveActor)) {
      targetSub = resolveDefaultFinanceSubTab(effectiveActor);
    }
    activeFinanceSubTab = targetSub;
    sharedUiState.lastFinanceSubTab = targetSub;

    viewHost.innerHTML = '';
    const hub = doc.createElement('div');
    hub.className = 'ops-fin-hub';
    hub.setAttribute('data-ops-finance-hub', 'true');

    const tabBar = doc.createElement('div');
    tabBar.className = 'ops-fin-subtabs';
    tabBar.setAttribute('role', 'tablist');
    tabBar.setAttribute('aria-label', 'Phân hệ Tài chính');

    for (const spec of FINANCE_SUBTAB_SPECS) {
      if (!canAccessFinanceSubTab(spec.key, effectiveActor)) continue;
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.role = 'tab';
      btn.className = `ops-fin-subtab-btn${spec.key === activeFinanceSubTab ? ' is-active' : ''}`;
      btn.setAttribute('aria-selected', spec.key === activeFinanceSubTab ? 'true' : 'false');
      btn.setAttribute('data-finance-subtab', spec.key);
      btn.textContent = spec.label;
      btn.addEventListener('click', () => {
        if (activeFinanceSubTab === spec.key) return;
        navigate('finance', { subTab: spec.key });
      });
      tabBar.appendChild(btn);
    }

    const subHost = doc.createElement('div');
    subHost.className = 'ops-fin-subhost';
    subHost.innerHTML = '<div class="ops-loading-box">Đang tải phân hệ Tài chính...</div>';
    hub.append(tabBar, subHost);
    viewHost.appendChild(hub);

    let maybeCleanup = null;
    if (activeFinanceSubTab === 'vouchers') {
      const mod = await import('./OpsFinanceDrawer.js');
      if (seq !== routeSeq || isClosed) return null;
      if (typeof mod.renderOpsFinanceVouchersView === 'function') {
        maybeCleanup = await mod.renderOpsFinanceVouchersView(subHost, ctx, routeParams);
      }
    } else if (activeFinanceSubTab === 'reconcile') {
      const mod = await import('./OpsReconcileView.js');
      if (seq !== routeSeq || isClosed) return null;
      maybeCleanup = await mod.renderOpsReconcileView(subHost, ctx, routeParams);
    } else if (activeFinanceSubTab === 'invoices') {
      const mod = await import('./OpsInvoiceView.js');
      if (seq !== routeSeq || isClosed) return null;
      maybeCleanup = await mod.renderOpsInvoiceView(subHost, ctx, routeParams);
    } else if (activeFinanceSubTab === 'commissions') {
      const mod = await import('./OpsCommissionView.js');
      if (seq !== routeSeq || isClosed) return null;
      maybeCleanup = await mod.renderOpsCommissionView(subHost, ctx, routeParams);
    } else if (activeFinanceSubTab === 'kpi') {
      const mod = await import('./OpsFinanceDrawer.js');
      if (seq !== routeSeq || isClosed) return null;
      if (typeof mod.renderOpsKpiTargetsView === 'function') {
        maybeCleanup = await mod.renderOpsKpiTargetsView(subHost, ctx, routeParams);
      }
    } else if (activeFinanceSubTab === 'go-live') {
      const mod = await import('./OpsGoLiveSettingsView.js');
      if (seq !== routeSeq || isClosed) return null;
      maybeCleanup = await mod.renderOpsGoLiveSettingsView(subHost, ctx, routeParams);
    }
    return maybeCleanup;
  }

  async function navigate(route, routeParams = {}) {
    if (isClosed) return;
    const seq = ++routeSeq;

    // Save scroll position when leaving orders list so returning restores exact view
    if (currentRoute === 'orders') {
      sharedUiState.ordersScrollTop = mainEl.scrollTop || 0;
    }

    runCleanup();
    currentRoute = normalizeRoute(route);
    updateActiveNav(currentRoute);

    if (!canAccessOpsRoute(currentRoute, effectiveActor)) {
      viewHost.innerHTML = '';
      const deny = doc.createElement('div');
      deny.className = 'ops-alert ops-alert-red';
      deny.textContent = 'Tài khoản của bạn không có quyền truy cập phân hệ này.';
      viewHost.appendChild(deny);
      return;
    }

    // Pre-apply optional staff/branch filters onto shared OpsOrderListView state
    if (currentRoute === 'orders' && routeParams && typeof routeParams === 'object') {
      if (!ctx.__opsOrderListState || typeof ctx.__opsOrderListState !== 'object') {
        ctx.__opsOrderListState = {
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
      if (typeof routeParams.salesEmail === 'string') ctx.__opsOrderListState.salesEmail = routeParams.salesEmail;
      if (typeof routeParams.branch === 'string') ctx.__opsOrderListState.branch = routeParams.branch;
      if (typeof routeParams.status === 'string') ctx.__opsOrderListState.status = routeParams.status;
    }

    viewHost.innerHTML = '<div class="ops-loading-box">Đang tải màn hình...</div>';

    try {
      let maybeCleanup = null;
      if (currentRoute === 'dashboard') {
        const mod = await import('./OpsDashboardView.js');
        if (seq !== routeSeq || isClosed) return;
        maybeCleanup = await mod.renderOpsDashboardView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'quick-order') {
        maybeCleanup = await renderOpsQuickOrderView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'email-preview') {
        maybeCleanup = await renderOpsEmailPreviewView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'order-detail') {
        maybeCleanup = await renderOpsOrderDetailView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'orders') {
        const mod = await import('./OpsOrderListView.js');
        if (seq !== routeSeq || isClosed) return;
        maybeCleanup = await mod.renderOpsOrderListView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'suppliers') {
        const mod = await import('./OpsSuppliersView.js');
        if (seq !== routeSeq || isClosed) return;
        maybeCleanup = await mod.renderOpsSuppliersView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'finance' || FINANCE_SUBTAB_SET.has(currentRoute)) {
        const subTab = currentRoute === 'finance'
          ? (routeParams?.subTab || sharedUiState.lastFinanceSubTab || 'vouchers')
          : currentRoute;
        maybeCleanup = await mountFinanceHub(subTab, routeParams, seq);
      } else if (currentRoute === 'staff') {
        try {
          const { mountOpsStaffView } = await import('./OpsStaffView.js');
          if (seq !== routeSeq || isClosed) return;
          if (typeof mountOpsStaffView === 'function') {
            maybeCleanup = await mountOpsStaffView(viewHost, ctx, routeParams);
          } else {
            throw new Error('STAFF_VIEW_UNAVAILABLE');
          }
        } catch (staffErr) {
          if (seq !== routeSeq || isClosed) return;
          viewHost.innerHTML = '';
          const fallback = doc.createElement('div');
          fallback.className = 'ops-alert ops-alert-amber';
          fallback.textContent = `Phân hệ Quản lý Nhân viên đang được hoàn tất kích hoạt (${staffErr?.message || 'module đang đồng bộ'}).`;
          viewHost.appendChild(fallback);
          return;
        }
      }

      const cleanupFn = typeof maybeCleanup === 'function'
        ? maybeCleanup
        : (maybeCleanup && typeof maybeCleanup.destroy === 'function' ? () => maybeCleanup.destroy() : null);

      if (seq !== routeSeq || isClosed) {
        if (cleanupFn) {
          try { cleanupFn(); } catch {}
        }
        return;
      }

      currentCleanup = cleanupFn;

      if (currentRoute === 'orders' && sharedUiState.ordersScrollTop > 0) {
        requestAnimationFrame(() => {
          mainEl.scrollTop = sharedUiState.ordersScrollTop;
        });
      } else {
        mainEl.scrollTop = 0;
      }
    } catch (err) {
      if (seq !== routeSeq || isClosed) return;
      viewHost.innerHTML = '';
      const box = doc.createElement('div');
      box.className = 'ops-alert ops-alert-red';
      box.textContent = `Không thể mở màn hình "${currentRoute}": ${err?.message || 'Lỗi tải module'}`;
      viewHost.appendChild(box);
    }
  }

  const onKeyDown = (ev) => {
    if (ev.key === 'Escape') {
      const finModal = rootEl.querySelector('.ops-finance-modal-backdrop');
      if (finModal && finModal.parentNode) {
        finModal.parentNode.removeChild(finModal);
      }
    }
  };
  doc.addEventListener('keydown', onKeyDown);

  function closeWorkspace() {
    if (isClosed) return;
    isClosed = true;
    runCleanup();
    doc.removeEventListener('keydown', onKeyDown);
    if (rootEl.parentNode) rootEl.parentNode.removeChild(rootEl);
    doc.body.style.overflow = prevBodyOverflow;
    if (activeWorkspaceHandle && activeWorkspaceHandle.rootEl === rootEl) {
      activeWorkspaceHandle = null;
    }
    if (typeof onClose === 'function') {
      try { onClose(); } catch {}
    }
  }

  const ctx = {
    contractVer: OPS_UI_CONTRACT_VER,
    client,
    actor: effectiveActor,
    bootstrap: bootstrapData,
    doc,
    rootEl,
    state: sharedUiState,
    navigate,
    onOpenOrderDetail: (orderCode, extra = {}) => navigate('order-detail', { orderCode, ...extra }),
    onOpenQuickOrder: (prefill = {}) => navigate('quick-order', prefill),
    onOpenEmailPreview: (emailParams = {}) => navigate('email-preview', emailParams),
    onOpenFinanceDrawer: (orderSummary) => openFinanceDrawer(orderSummary),
    onExitToPortal: () => closeWorkspace(),
    onToast: (message, type = 'info') => showToast(message, type),
    onRefreshBootstrap: () => refreshBootstrap()
  };

  updateHeaderAndBanner();

  const handle = {
    contractVer: OPS_UI_CONTRACT_VER,
    rootEl,
    ctx,
    navigate,
    close: closeWorkspace
  };
  activeWorkspaceHandle = handle;

  // Load bootstrap first so all views immediately have config/actor/mailboxes
  viewHost.innerHTML = '<div class="ops-loading-box">Đang khởi tạo Khu làm việc Times Travel...</div>';
  try {
    await refreshBootstrap();
    if (!isClosed) {
      await navigate(initialRoute, params);
    }
  } catch (err) {
    if (!isClosed) {
      viewHost.innerHTML = '';
      const errBox = doc.createElement('div');
      errBox.className = 'ops-alert ops-alert-red';
      const status = err?.status;
      errBox.textContent = status === 401 || status === 403
        ? 'Tài khoản của bạn chưa có quyền truy cập Khu làm việc nội bộ. Vui lòng đăng nhập bằng tài khoản nhân sự được phân quyền.'
        : `Không thể khởi tạo Khu làm việc: ${err?.message || 'Lỗi kết nối máy chủ'}`;
      const backPortalBtn = doc.createElement('button');
      backPortalBtn.type = 'button';
      backPortalBtn.className = 'ops-btn ops-btn-primary';
      backPortalBtn.textContent = 'Quay về Cổng CTV';
      backPortalBtn.addEventListener('click', () => closeWorkspace());
      viewHost.append(errBox, backPortalBtn);
    }
  }

  return handle;
}
