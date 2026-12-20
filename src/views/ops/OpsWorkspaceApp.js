/**
 * Times Travel CTV v6.8.2 — Lazy Full-Screen Workspace Shell (src/views/ops/OpsWorkspaceApp.js)
 * Implements OpsUiContract (OPS_UI_CONTRACT_VER = '1.0'):
 * - Auto-injects ./assets/ops-workspace.css, ./assets/ops-list-suppliers.css & ./assets/ops-finance.css (idempotent, zero duplicate)
 * - Mounts #tt-ops-root full-screen overlay in the same tab/session; "Ve Cong CTV" restores 100% portal state
 * - Loads bootstrap from OpsClient, shows clear PILOT / XEM TRUOC EMAIL banner
 * - Dispatches Phase-1 routes (orders, quick-order, email-preview, order-detail, suppliers)
 *   and Phase-2 routes (reconcile, invoices, commissions, dashboard, go-live) with RBAC gating
 * - Connects onOpenFinanceDrawer dynamically to ./OpsFinanceDrawer.js (keeping setOpsFinanceDrawerHandler)
 *   without touching OpsOrderListView.js
 */
import { OpsClient, OPS_UI_CONTRACT_VER } from '../../utils/OpsClient.js';
import { renderOpsQuickOrderView } from './OpsQuickOrderView.js';
import { renderOpsEmailPreviewView } from './OpsEmailPreviewView.js';
import { renderOpsOrderDetailView } from './OpsOrderDetailView.js';

export { OPS_UI_CONTRACT_VER };

const OPS_CSS_FILES = [
  { key: 'ops-workspace', href: './assets/ops-workspace.css' },
  { key: 'ops-list-suppliers', href: './assets/ops-list-suppliers.css' },
  { key: 'ops-finance', href: './assets/ops-finance.css' }
];

const ALL_OPS_ROUTES = new Set([
  'orders',
  'quick-order',
  'email-preview',
  'order-detail',
  'suppliers',
  'reconcile',
  'invoices',
  'commissions',
  'dashboard',
  'go-live'
]);

const PHASE2_NAV_SPECS = [
  { route: 'reconcile', label: 'Đối soát sao kê', shortLabel: 'Đối soát', desc: 'Nạp sao kê ngân hàng, phân bổ N–N & đảo phân bổ' },
  { route: 'invoices', label: 'Hóa đơn VAT', shortLabel: 'Hóa đơn', desc: 'Yêu cầu xuất hóa đơn, tra cứu MST & xác minh' },
  { route: 'commissions', label: 'Hoa hồng & Khóa đơn', shortLabel: 'Hoa hồng', desc: 'Bảng hoa hồng theo nhân viên & khóa/mở khóa đơn' },
  { route: 'dashboard', label: 'Tài chính & Sản lượng', shortLabel: 'BI & Excel', desc: '3 chỉ số tài chính, Room night & Xuất Excel .xlsx' },
  { route: 'go-live', label: 'Cài đặt & Go-Live', shortLabel: 'Go-Live', desc: 'Cấu hình tài chính, bộ đếm & 7 cổng Go-Live' }
];

function canAccessOpsRoute(route, actor) {
  const r = String(route || '').toLowerCase();
  if (r === 'reconcile' || r === 'go-live') {
    return Boolean(actor?.isSuperAdmin || actor?.isAccountant);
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
 * Extension hook for Phase 2 (v6.8.2) Finance Drawer (PT/PC voucher creation & PDF export)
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

function ensureOpsStylesheets(doc) {
  const head = doc.head || doc.getElementsByTagName('head')[0];
  if (!head) return;
  for (const css of OPS_CSS_FILES) {
    const existing = head.querySelector(`link[data-tt-ops-css="${css.key}"]`)
      || head.querySelector(`link[rel="stylesheet"][href="${css.href}"]`);
    if (existing) continue;
    const link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.href = css.href;
    link.setAttribute('data-tt-ops-css', css.key);
    head.appendChild(link);
  }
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
  title.textContent = `Tài chính · ${orderCode}`;
  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'ops-modal-close';
  closeBtn.setAttribute('aria-label', 'Đóng');
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', closeDrawer);
  head.append(title, closeBtn);

  // 5 exact finance rows matching Img 07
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

  // Phase 2 PT/PC notice section (Img 07 structure, cleanly stating Phase 2 v6.8.2 rollout)
  const ptSection = doc.createElement('div');
  ptSection.className = 'ops-fin-section';
  const ptTitle = doc.createElement('div');
  ptTitle.className = 'ops-fin-section-title';
  ptTitle.textContent = 'PHIẾU THU (PT) · PHIẾU CHI (PC)';
  const ptNote = doc.createElement('div');
  ptNote.className = 'ops-alert ops-alert-blue';
  ptNote.style.marginBottom = '0';
  ptNote.textContent = 'Chức năng lập, xem và xuất PDF Phiếu thu (PT) / Phiếu chi (PC) cùng đối soát dòng tiền sẽ mở ở Đợt 2 (v6.8.2) sau khi Kế toán chốt mẫu & số bắt đầu.';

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
  const r = String(route || 'orders').trim().toLowerCase();
  if (r === 'settings') return 'go-live';
  if (ALL_OPS_ROUTES.has(r)) return r;
  return 'orders';
}

export async function openOpsWorkspace({
  initialRoute = 'orders',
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
    suppliersCache: null
  };

  let currentRoute = normalizeRoute(initialRoute);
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

  const desktopNav = doc.createElement('nav');
  desktopNav.className = 'ops-desktop-nav';
  desktopNav.setAttribute('aria-label', 'Điều hướng Khu làm việc');

  const navSpecs = [
    { route: 'orders', label: 'Đơn hàng' },
    { route: 'quick-order', label: 'Tạo đơn nhanh' },
    { route: 'suppliers', label: 'Danh mục NCC' },
    { route: 'reconcile', label: 'Đối soát' },
    { route: 'invoices', label: 'Hóa đơn VAT' },
    { route: 'commissions', label: 'Hoa hồng' },
    { route: 'dashboard', label: 'Tài chính BI' },
    { route: 'go-live', label: 'Cài đặt Go-Live' }
  ];
  const desktopNavBtns = new Map();
  for (const item of navSpecs) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'ops-nav-btn';
    b.setAttribute('data-nav-route', item.route);
    b.textContent = item.label;
    b.addEventListener('click', () => navigate(item.route, {}));
    desktopNavBtns.set(item.route, b);
    desktopNav.appendChild(b);
  }

  const topbarRight = doc.createElement('div');
  topbarRight.className = 'ops-topbar-right';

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

  // 4. Mobile Bottom Navigation (matches Img 05-06 + Phase 2 Finance sheet trigger)
  const bottomNav = doc.createElement('nav');
  bottomNav.className = 'ops-bottom-nav ops-bottom-nav-v2';
  bottomNav.setAttribute('aria-label', 'Điều hướng nhanh trên điện thoại');

  const bottomSpecs = [
    { route: 'suppliers', label: 'NCC', extraClass: '' },
    { route: 'orders', label: 'Đơn hàng', extraClass: '' },
    { route: 'quick-order', label: 'Thêm đơn +', extraClass: 'is-add' }
  ];
  const bottomNavBtns = new Map();
  for (const item of bottomSpecs) {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = `ops-bnav-btn ${item.extraClass}`.trim();
    b.setAttribute('data-bnav-route', item.route);
    b.textContent = item.label;
    b.addEventListener('click', () => {
      closeMobileFinanceSheet();
      navigate(item.route, {});
    });
    bottomNavBtns.set(item.route, b);
    bottomNav.appendChild(b);
  }

  const mobileMoreBtn = doc.createElement('button');
  mobileMoreBtn.type = 'button';
  mobileMoreBtn.className = 'ops-bnav-btn';
  mobileMoreBtn.setAttribute('data-bnav-more', 'true');
  mobileMoreBtn.textContent = 'Tài chính';
  mobileMoreBtn.addEventListener('click', () => toggleMobileFinanceSheet());
  bottomNav.appendChild(mobileMoreBtn);

  function closeMobileFinanceSheet() {
    const existing = rootEl.querySelector('.ops-more-backdrop');
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
  }

  function toggleMobileFinanceSheet() {
    const existing = rootEl.querySelector('.ops-more-backdrop');
    if (existing) {
      closeMobileFinanceSheet();
      return;
    }
    const backdrop = doc.createElement('div');
    backdrop.className = 'ops-more-backdrop';
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closeMobileFinanceSheet();
    });

    const sheet = doc.createElement('div');
    sheet.className = 'ops-more-sheet';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', 'Menu Tài chính & Quản trị');

    const head = doc.createElement('div');
    head.className = 'ops-more-sheet-head';
    const title = doc.createElement('strong');
    title.textContent = 'Tài chính & Quản trị';
    const xBtn = doc.createElement('button');
    xBtn.type = 'button';
    xBtn.className = 'ops-modal-close';
    xBtn.setAttribute('aria-label', 'Đóng');
    xBtn.textContent = '×';
    xBtn.addEventListener('click', closeMobileFinanceSheet);
    head.append(title, xBtn);

    const list = doc.createElement('div');
    list.className = 'ops-more-sheet-list';
    for (const item of PHASE2_NAV_SPECS) {
      if (!canAccessOpsRoute(item.route, effectiveActor)) continue;
      const btn = doc.createElement('button');
      btn.type = 'button';
      btn.className = `ops-more-item${currentRoute === item.route ? ' is-active' : ''}`;
      btn.setAttribute('data-more-route', item.route);
      const lbl = doc.createElement('span');
      lbl.className = 'ops-more-item-title';
      lbl.textContent = item.label;
      const desc = doc.createElement('span');
      desc.className = 'ops-more-item-desc';
      desc.textContent = item.desc;
      btn.append(lbl, desc);
      btn.addEventListener('click', () => {
        closeMobileFinanceSheet();
        navigate(item.route, {});
      });
      list.appendChild(btn);
    }

    sheet.append(head, list);
    backdrop.appendChild(sheet);
    rootEl.appendChild(backdrop);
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

  function updateHeaderAndBanner() {
    const a = effectiveActor || {};
    const displayName = a.name || a.displayName || a.email || 'Nhân sự Times Travel';
    const roleText = ROLE_LABELS[String(a.staffRole || a.role || '').toLowerCase()] || (a.isSuperAdmin ? 'Quản trị' : 'Nội bộ');
    actorNameSpan.textContent = displayName;
    actorRoleSpan.textContent = `· ${roleText}`;

    const cfg = bootstrapData?.config || {};
    const env = String(cfg.activeDataEnv || 'pilot').toLowerCase();
    const gmailMode = String(cfg.gmailSendMode || 'preview_only').toLowerCase();

    for (const [r, btn] of desktopNavBtns.entries()) {
      btn.hidden = !canAccessOpsRoute(r, effectiveActor);
    }

    if (env === 'pilot' || gmailMode !== 'live') {
      pilotBanner.hidden = false;
      pilotBanner.innerHTML = '';
      const badge = doc.createElement('span');
      badge.className = 'ops-pilot-badge';
      badge.textContent = env === 'pilot'
        ? (gmailMode === 'pilot_allowlist' ? 'PILOT · GỬI THỬ ALLOWLIST' : 'PILOT · XEM TRƯỚC EMAIL')
        : 'LIVE · XEM TRƯỚC EMAIL';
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
    const highlightRoute = (route === 'order-detail' || route === 'email-preview') ? 'orders' : route;
    for (const [r, btn] of desktopNavBtns.entries()) {
      btn.classList.toggle('is-active', r === highlightRoute);
    }
    for (const [r, btn] of bottomNavBtns.entries()) {
      btn.classList.toggle('is-active', r === highlightRoute);
    }
    const isPhase2Route = PHASE2_NAV_SPECS.some((x) => x.route === route);
    mobileMoreBtn.classList.toggle('is-active', isPhase2Route);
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

  async function navigate(route, routeParams = {}) {
    if (isClosed) return;
    const seq = ++routeSeq;

    // Save scroll position when leaving orders list so returning restores exact view
    if (currentRoute === 'orders') {
      sharedUiState.ordersScrollTop = mainEl.scrollTop || 0;
    }

    runCleanup();
    closeMobileFinanceSheet();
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

    viewHost.innerHTML = '<div class="ops-loading-box">Đang tải màn hình...</div>';

    try {
      let maybeCleanup = null;
      if (currentRoute === 'quick-order') {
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
      } else if (currentRoute === 'reconcile') {
        const mod = await import('./OpsReconcileView.js');
        if (seq !== routeSeq || isClosed) return;
        maybeCleanup = await mod.renderOpsReconcileView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'invoices') {
        const mod = await import('./OpsInvoiceView.js');
        if (seq !== routeSeq || isClosed) return;
        maybeCleanup = await mod.renderOpsInvoiceView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'commissions') {
        const mod = await import('./OpsCommissionView.js');
        if (seq !== routeSeq || isClosed) return;
        maybeCleanup = await mod.renderOpsCommissionView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'dashboard') {
        const mod = await import('./OpsDashboardView.js');
        if (seq !== routeSeq || isClosed) return;
        maybeCleanup = await mod.renderOpsDashboardView(viewHost, ctx, routeParams);
      } else if (currentRoute === 'go-live') {
        const mod = await import('./OpsGoLiveSettingsView.js');
        if (seq !== routeSeq || isClosed) return;
        maybeCleanup = await mod.renderOpsGoLiveSettingsView(viewHost, ctx, routeParams);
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
      closeMobileFinanceSheet();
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
    closeMobileFinanceSheet();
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
