'use strict';

/**
 * v6.8.41 Wave 1 (`w-nav-dash-list`) — T21-M13, T22-M02, T22-M01B UI, T22-M01G & T22-M04 Display
 * Real Happy DOM + CSS contract tests:
 *  1. T21-M13 CSS: #tt-ops-root 100dvh flex column, .ops-bottom-nav flex: 0 0 auto; position: relative; outside main.ops-main,
 *     unified single breakpoint @media (min-width: 1024px) matching .ops-desktop-nav
 *  2. T21-M13 Navigation: Topbar <- Quay lại button (navHistoryStack[] preserves filter/search/scroll, closes modal first,
 *     dirty-guard confirms discard, disables/hides when empty) + bottomNav integrity across reload/persona/resize
 *  3. T21-M13/T22-M02/T22-M04 Menu Quản lý: Thiết lập KPI tháng strictly Founder/Manager only (hidden for Accountant & Sales,
 *     never in 5-button bottom nav); Cài đặt cá nhân -> Chữ ký email lazy-import route; lazy-load assets/ops-quick-v9.css ONLY in /KLV
 *  4. T22-M02 & T22-M01B Dashboard 3 roles & Tài chính -> Báo cáo (Mẫu 6):
 *     - ZERO big navy banner (.ops-smart-header) and ZERO dark hero (.ops-dash-hero-dark) across all 3 roles
 *     - Compact 1-line title: Điều hành / Tài chính / <Tên thật> · <VP thật> (incl. HQ -> Trụ sở) + update time + refresh icon (loading & anti-double-click, preserves filters)
 *     - ZERO Xuất đơn của tôi / + Thêm đơn nhanh / Báo cáo (Mẫu 6) on Dashboard
 *     - Báo cáo (Mẫu 6) + Excel Export mounted in Tài chính -> Báo cáo with 5 branches (incl. HQ) & fundAccountGroup
 *  5. T22-M01G & T22-M04 Display (OpsOrderListView & OpsOrderDetailView):
 *     - Original date fields only (bookingDate, checkIn, checkOut, serviceDate); NEVER parse dates from internalNote/note
 *     - Prominent orange badges "Thiếu ngày đặt" / "Thiếu ngày ở" when genuinely missing
 *     - "Chờ giá bán" / "Chờ bổ sung giá" when pricingStatus === 'PENDING_PRICE' (NO fake 0đ, QR button disabled)
 *  6. Zero-Emoji & Zero-CDN hygiene across all owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const EMOJI_RE = /\p{Extended_Pictographic}/u;

function withDom(fn, { width = 390, height = 844 } = {}) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = [
      'window', 'document', 'Event', 'Node', 'HTMLElement',
      'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys.slice(2)) {
      if (win[k]) {
        Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
      }
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

function makeBaseClient(actorObj, overrides = {}) {
  return {
    getBootstrap: async () => ({
      ok: true,
      actor: actorObj,
      config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' }
    }),
    listOpsNotifications: async () => ({ ok: true, notifications: [], unreadCount: 0 }),
    listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } }),
    checkOverdueCtvRequests30m: async () => ({ ok: true, overdueCount: 0 }),
    fetchCatalogIndex: async () => [],
    getSmartDashboard: async (req) => ({
      ok: true,
      roleView: req.roleView || 'founder',
      ym: '2026-12',
      actorSummary: { name: actorObj.name || 'Founder', branchCode: actorObj.branchCode || 'HQ', branchLabel: actorObj.branchLabel || '' },
      summary: {
        revenueVnd: 150_000_000,
        costVnd: 110_000_000,
        profitVnd: 40_000_000,
        actualReceivedVnd: 120_000_000,
        actualPaidVnd: 95_000_000,
        remainingReceivableVnd: 30_000_000,
        opexVnd: 8_000_000,
        unreconciledCount: 2,
        supplierFundBalanceVnd: 25_000_000,
        supplierVoucherAvailableCount: 4
      },
      businessDebt: { customerReceivableVnd: 30_000_000, supplierPayableVnd: 15_000_000, staffAdvanceVnd: 1_000_000 },
      directorDebt: req.roleView === 'sales' ? null : { balanceVnd: 10_000_000, partyCount: 2 },
      branchProfitBreakdown: [
        { branchCode: 'HQ', branchLabel: 'Trụ sở', orderProfit: 15_000_000, ordersCount: 4, sharePct: 37.5 },
        { branchCode: 'VPHN', branchLabel: 'VP Hà Nội', orderProfit: 10_000_000, ordersCount: 3, sharePct: 25 },
        { branchCode: 'VPĐN', branchLabel: 'VP Đà Nẵng', orderProfit: 8_000_000, ordersCount: 2, sharePct: 20 },
        { branchCode: 'VPPT', branchLabel: 'VP Phú Thọ', orderProfit: 5_000_000, ordersCount: 1, sharePct: 12.5 },
        { branchCode: 'ONLINE', branchLabel: 'Online', orderProfit: 2_000_000, ordersCount: 1, sharePct: 5 }
      ],
      attentionPoints: {
        items: [
          { key: 'missing_net', label: 'Đơn thiếu giá NET', count: 2, tone: 'warn', targetRoute: 'orders', filterParams: { netFilter: 'missing' } }
        ]
      },
      orderBreakdown: [
        { orderCode: 'TIMESBK0101', dateIso: '2026-12-10', branchCode: 'HQ', pricingStatus: 'COMPLETE', revenueVnd: 12_000_000, netVnd: 9_000_000, orderProfitVnd: 3_000_000, hasMissingNet: false },
        { orderCode: 'TIMESBK0102', dateIso: '', branchCode: 'VPĐN', pricingStatus: 'PENDING_PRICE', revenueVnd: null, netVnd: 0, orderProfitVnd: null, hasMissingNet: true }
      ],
      salesTodo: {
        todoCounts: { unsentCount: 1, waitingCodeCount: 2, hasCodeUnreturnedCount: 3 },
        upcomingOrders: [],
        pendingPaymentOrders: []
      },
      chart: {
        granularity: req.chartGranularity || 'month',
        periodsCount: req.chartPeriods || 3,
        series: [
          { periodKey: '2026-10', label: 'T10/26', revenueVnd: 100_000_000, costVnd: 75_000_000, profitVnd: 25_000_000 },
          { periodKey: '2026-11', label: 'T11/26', revenueVnd: 120_000_000, costVnd: 90_000_000, profitVnd: 30_000_000 },
          { periodKey: '2026-12', label: 'T12/26', revenueVnd: 150_000_000, costVnd: 110_000_000, profitVnd: 40_000_000 }
        ]
      }
    }),
    getFinanceDashboard: async () => ({
      ok: true,
      permissions: { canViewFinancialColumns: true, canSeeActualPaid: true },
      confirmedCashFlow: { actualReceived: 120_000_000, actualPaid: 95_000_000, netCashFlow: 25_000_000 },
      businessPnl: { verifiedOrderProfit: 40_000_000, operatingExpenseTotal: 8_000_000, profitAfterOperatingExpenses: 32_000_000 },
      closureStatus: { isClosed: false }
    }),
    getHotelRoomNightsReport: async () => ({ ok: true, rows: [], months: [] }),
    listOrders: async () => ({ ok: true, orders: [] }),
    listCtvRequests: async () => ({ ok: true, requests: [] }),
    listSuppliers: async () => ({ ok: true, suppliers: [] }),
    getOrderDetail: async (orderCode) => ({
      ok: true,
      order: { orderCode, status: 'confirmed', bookingDate: '2026-12-10', totalReceivable: 10_000_000 },
      items: []
    }),
    listOrderComments: async () => ({ ok: true, comments: [] }),
    listVouchers: async () => ({ ok: true, vouchers: [] }),
    getFinanceHubSummary: async () => ({ ok: true, summary: {} }),
    getQrStaffPointsSummary: async () => ({ ok: true, rows: [], totals: {} }),
    ...overrides
  };
}

test('v6.8.41 [1/6] T21-M13 CSS: flex-child .ops-bottom-nav (position: relative), #tt-ops-root 100dvh, unified 1024px breakpoint & Zero-KB CTV isolation', () => {
  const css = read('assets/ops-workspace.css');
  const indexHtml = read('index.html');

  // #tt-ops-root uses 100dvh flex column overflow hidden
  assert.match(css, /#tt-ops-root\s*\{[^}]*height:\s*100dvh[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*overflow:\s*hidden/s);

  // .ops-bottom-nav is flex: 0 0 auto; position: relative; z-index: 9992; (NOT position: fixed)
  const bnavMatch = css.match(/\.ops-bottom-nav\s*\{([^}]*)\}/);
  assert.ok(bnavMatch, '.ops-bottom-nav rule exists');
  assert.match(bnavMatch[1], /flex:\s*0\s+0\s+auto/);
  assert.match(bnavMatch[1], /position:\s*relative/);
  assert.match(bnavMatch[1], /z-index:\s*9992/);
  assert.equal(/position:\s*fixed/.test(bnavMatch[1]), false, '.ops-bottom-nav must NOT use position: fixed');

  // Unified single breakpoint @media (min-width: 1024px) for desktop vs mobile nav; NO old 900px split
  assert.equal(css.includes('@media (min-width: 900px)'), false, 'Old 900px nav breakpoint must be replaced by 1024px');
  const bpMatch = css.match(/@media\s*\(min-width:\s*1024px\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(bpMatch, 'Unified @media (min-width: 1024px) block must exist');
  assert.match(bpMatch[1], /\.ops-desktop-nav\s*\{\s*display:\s*flex;/);
  assert.match(bpMatch[1], /\.ops-bottom-nav\s*\{\s*display:\s*none;/);

  // Zero-KB CTV isolation: index.html MUST NOT reference ops-quick-v9.css
  assert.equal(indexHtml.includes('ops-quick-v9.css'), false, 'index.html must NOT load ops-quick-v9.css');
});

test('v6.8.41 [2/6] T21-M13 Workspace: 5-button bottomNav outside main.ops-main, <- Quay lại (filter/scroll/modal-first/dirty-guard), lazy CSS & Menu Quản lý RBAC', withDom(async (win, doc) => {
  const { openOpsWorkspace, canAccessKpiMenuRoute } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  // RBAC pure helper check for KPI menu item
  assert.equal(canAccessKpiMenuRoute({ isSuperAdmin: true }), true);
  assert.equal(canAccessKpiMenuRoute({ isManager: true }), true);
  assert.equal(canAccessKpiMenuRoute({ isFounderViewer: true }), true);
  assert.equal(canAccessKpiMenuRoute({ isAccountant: true, isStrictAccountant: true, staffRole: 'accountant' }), false, 'Accountant MUST NOT see Thiết lập KPI tháng');
  assert.equal(canAccessKpiMenuRoute({ isSales: true, staffRole: 'sales' }), false, 'Sales MUST NOT see Thiết lập KPI tháng');
  assert.equal(canAccessKpiMenuRoute({ isSuperAdmin: true, pilotPersonaActive: 'accountant' }), false);
  assert.equal(canAccessKpiMenuRoute({ isSuperAdmin: true, pilotPersonaActive: 'sales' }), false);

  const founderActor = { email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', isSuperAdmin: true, canViewAllBranches: true };
  const handle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: founderActor,
    client: makeBaseClient(founderActor)
  });
  await tick(60);

  // 1. Lazy CSS ops-quick-v9.css injected ONLY after opening /KLV
  const lazyLink = doc.head.querySelector('link[href="./assets/ops-quick-v9.css"]');
  assert.ok(lazyLink, 'ops-quick-v9.css must be lazy-loaded when /KLV opens');

  // 2. bottomNav is direct sibling AFTER main.ops-main (NOT inside main.ops-main) with exactly 5 buttons
  const mainEl = handle.rootEl.querySelector('main.ops-main');
  const bottomNav = handle.rootEl.querySelector('nav.ops-bottom-nav');
  assert.ok(mainEl && bottomNav);
  assert.equal(bottomNav.parentNode, handle.rootEl, 'bottomNav must be direct child of #tt-ops-root');
  assert.equal(mainEl.contains(bottomNav), false, 'bottomNav must be outside main.ops-main');
  assert.equal(bottomNav.querySelectorAll('.ops-bnav-btn').length, 5, 'Exactly 5 buttons in bottomNav');
  assert.equal(bottomNav.querySelector('[data-bnav-route="kpi"]'), null, 'KPI must NOT be on bottomNav');

  // 3. Menu Quản lý shows Thiết lập KPI tháng + Cài đặt cá nhân -> Chữ ký email
  const kpiMenuItem = handle.rootEl.querySelector('[data-manage-item="kpi"]');
  assert.ok(kpiMenuItem, 'Founder sees Thiết lập KPI tháng in Menu Quản lý');
  assert.equal(kpiMenuItem.textContent.trim(), 'Thiết lập KPI tháng');
  const sigGroup = handle.rootEl.querySelector('[data-manage-group="Cài đặt cá nhân"]');
  const sigItem = handle.rootEl.querySelector('[data-manage-item="email-signature"]');
  assert.ok(sigGroup && sigItem, 'Menu Quản lý includes Cài đặt cá nhân -> Chữ ký email');
  assert.equal(sigItem.textContent.trim(), 'Chữ ký email');

  // 4. Back button hidden & disabled on initial route (empty stack)
  const backBtn = handle.rootEl.querySelector('[data-ops-back-btn="true"]');
  assert.ok(backBtn, 'Topbar <- Quay lại button rendered');
  assert.equal(backBtn.disabled, true);
  assert.equal(backBtn.hidden, true);

  // Navigate dashboard -> orders (apply filter + scroll) -> order-detail
  await handle.navigate('orders', { branch: 'HQ' });
  await tick(60);
  assert.equal(backBtn.disabled, false);
  assert.equal(backBtn.hidden, false);
  handle.ctx.__opsOrderListState.q = 'TIMESBK0101';
  handle.ctx.__opsOrderListState.branch = 'HQ';
  mainEl.scrollTop = 240;

  await handle.navigate('order-detail', { orderCode: 'TIMESBK0101' });
  await tick(70);
  assert.equal(handle.getNavHistoryLength(), 2);

  // Open a modal backdrop inside #tt-ops-root -> clicking <- Quay lại closes modal FIRST without popping history
  const fakeModal = doc.createElement('div');
  fakeModal.className = 'ops-modal-backdrop';
  fakeModal.setAttribute('data-test-modal', '1');
  handle.rootEl.appendChild(fakeModal);
  backBtn.click();
  await tick(30);
  assert.equal(handle.rootEl.querySelector('[data-test-modal="1"]'), null, 'Back button closes modal before popping history');
  assert.equal(handle.getNavHistoryLength(), 2, 'History stack untouched when closing modal');

  // Click <- Quay lại again -> returns to orders preserving q, branch & scrollTop = 240
  backBtn.click();
  await tick(70);
  assert.equal(handle.getNavHistoryLength(), 1);
  assert.equal(handle.ctx.__opsOrderListState.q, 'TIMESBK0101', 'Search query preserved on back');
  assert.equal(handle.ctx.__opsOrderListState.branch, 'HQ', 'Branch filter preserved on back');
  assert.equal(mainEl.scrollTop, 240, 'ScrollTop preserved on back');

  // Dirty-guard test: navigate to quick-order, type into an input, cancel discard -> stays; confirm discard -> goes back
  await handle.navigate('quick-order', {});
  await tick(60);
  const firstInput = handle.rootEl.querySelector('.ops-view-host input[type="text"], .ops-view-host input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"])');
  if (firstInput) {
    firstInput.value = 'Khách đang nhập dở';
    firstInput.dispatchEvent(new win.Event('input', { bubbles: true }));
    let confirmCalls = 0;
    handle.ctx.confirmDiscardChanges = () => { confirmCalls += 1; return false; };
    await handle.goBack();
    assert.equal(confirmCalls, 1, 'Dirty-guard prompts before discarding unsaved form input');
    assert.equal(handle.getNavHistoryLength(), 2, 'Cancelling dirty-guard keeps user on quick-order');

    handle.ctx.confirmDiscardChanges = () => { confirmCalls += 1; return true; };
    await handle.goBack();
    await tick(60);
    assert.equal(confirmCalls, 2);
    assert.equal(handle.getNavHistoryLength(), 1, 'Confirming dirty-guard returns to orders');
  }

  // Click back once more -> dashboard & stack empty -> backBtn hidden/disabled
  await handle.goBack();
  await tick(60);
  assert.equal(handle.getNavHistoryLength(), 0);
  assert.equal(backBtn.disabled, true);
  assert.equal(backBtn.hidden, true);

  // Trigger resize/orientationchange -> bottomNav stays intact outside main.ops-main
  win.dispatchEvent(new win.Event('resize'));
  win.dispatchEvent(new win.Event('orientationchange'));
  assert.equal(bottomNav.parentNode, handle.rootEl);
  assert.equal(bottomNav.hidden, false);

  // Navigate to email-signature route -> safe lazy-import (either real view or clean fallback, never uncaught crash)
  await handle.navigate('email-signature', {});
  await tick(60);
  assert.ok(handle.rootEl.querySelector('.ops-view-host').childNodes.length > 0);

  handle.close();

  // Verify Accountant hides Thiết lập KPI tháng in Menu Quản lý while keeping Chữ ký email
  const accActor = { email: 'kt@timestravel.vn', name: 'Kế toán', staffRole: 'accountant', isAccountant: true, isStrictAccountant: true };
  const accHandle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: accActor,
    client: makeBaseClient(accActor)
  });
  await tick(60);
  assert.equal(accHandle.rootEl.querySelector('[data-manage-item="kpi"]'), null, 'Accountant MUST NOT see Thiết lập KPI tháng');
  assert.ok(accHandle.rootEl.querySelector('[data-manage-item="email-signature"]'), 'Accountant still sees Chữ ký email');
  accHandle.close();

  // Verify Sales hides Thiết lập KPI tháng in Menu Quản lý while keeping Chữ ký email
  const salesActor = { email: 'sales@timestravel.vn', name: 'Lan Sales', staffRole: 'sales', isSales: true, branchCode: 'HQ' };
  const salesHandle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: salesActor,
    client: makeBaseClient(salesActor)
  });
  await tick(60);
  assert.equal(salesHandle.rootEl.querySelector('[data-manage-item="kpi"]'), null, 'Sales MUST NOT see Thiết lập KPI tháng');
  assert.ok(salesHandle.rootEl.querySelector('[data-manage-item="email-signature"]'), 'Sales sees Cài đặt cá nhân -> Chữ ký email');
  salesHandle.close();
}));

test('v6.8.41 [3/6] T22-M02 Dashboard 3 roles: ZERO navy banner & ZERO dark hero, compact title (<Tên thật> · <VP thật>), refresh anti-double-click, 5 branches incl. HQ & orderBreakdown', withDom(async (win, doc) => {
  const { renderOpsDashboardView } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');

  // 1. Founder view with deferred refresh to verify loading state & anti-double-click + filter preservation
  let smartFetchCount = 0;
  let resolveDeferred = null;
  const smartReqs = [];
  const founderActor = { email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', isSuperAdmin: true, canViewAllBranches: true };
  const baseClient = makeBaseClient(founderActor, {
    getSmartDashboard: async (req) => {
      smartFetchCount += 1;
      smartReqs.push({ ...req });
      if (smartFetchCount === 2) {
        await new Promise((r) => { resolveDeferred = r; });
      }
      return makeBaseClient(founderActor).getSmartDashboard(req);
    }
  });

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const cleanup = await renderOpsDashboardView(host, {
    doc,
    actor: founderActor,
    client: baseClient,
    onNavigate: () => {},
    onToast: () => {}
  }, { branch: 'HQ', fundAccountGroup: 'COMPANY_BANK' });
  await tick(60);

  // ZERO big navy banner, ZERO dark hero, ZERO Xuất đơn của tôi / + Thêm đơn nhanh / Báo cáo (Mẫu 6) buttons
  assert.equal(host.querySelector('.ops-smart-header'), null, 'Big navy banner MUST be removed');
  assert.equal(host.querySelector('.ops-dash-hero-dark'), null, 'Old dark hero renderManagerDashboard MUST be removed');
  assert.equal(host.querySelector('[data-action="toggle-my-orders-export"]'), null, 'Xuất đơn của tôi removed from Dashboard');
  assert.equal(host.querySelector('[data-action="open-finance-report"]'), null, 'Báo cáo (Mẫu 6) removed from Dashboard');
  assert.equal(host.textContent.includes('+ Thêm đơn nhanh'), false, '+ Thêm đơn nhanh removed from Dashboard');

  // Compact header shows 'Điều hành' + updated time + lens dropdown + refresh icon
  assert.equal(host.querySelector('[data-dash-compact-title="true"]').textContent.trim(), 'Điều hành');
  assert.match(host.querySelector('[data-dash-updated-at="true"]').textContent, /Cập nhật \d{2}:\d{2}/);

  // Branch filter includes all 5 canonical branches including Trụ sở (HQ)
  const brSel = host.querySelector('[data-smart-filter="branch"]');
  const brValues = Array.from(brSel.options).map((o) => o.value);
  assert.deepEqual(brValues, ['', 'HQ', 'VPHN', 'VPĐN', 'VPPT', 'ONLINE']);
  assert.equal(brSel.value, 'HQ');

  // orderBreakdown table rendered with PENDING_PRICE showing "Chờ giá bán" & missing date showing "Thiếu ngày đặt"
  const bdTbl = host.querySelector('[data-order-breakdown-table="1"]');
  assert.ok(bdTbl, 'orderBreakdown table rendered');
  assert.ok(bdTbl.textContent.includes('TIMESBK0101'));
  assert.ok(bdTbl.textContent.includes('Chờ giá bán'));
  assert.ok(bdTbl.textContent.includes('Thiếu ngày đặt'));

  // Refresh icon button: clicking twice while in-flight triggers ONLY 1 request and preserves branch=HQ & fundAccountGroup=COMPANY_BANK
  const refBtn = host.querySelector('[data-action="refresh-dashboard"]');
  assert.ok(refBtn);
  refBtn.click();
  refBtn.click();
  await tick(10);
  assert.equal(smartFetchCount, 2, 'Anti-double-click prevents duplicate refresh requests');
  assert.equal(refBtn.disabled, true);
  assert.ok(refBtn.classList.contains('is-loading'));
  resolveDeferred();
  await tick(60);
  assert.equal(smartReqs[1].branch, 'HQ', 'Refresh preserves branch filter');
  assert.equal(smartReqs[1].fundAccountGroup, 'COMPANY_BANK', 'Refresh preserves fundAccountGroup filter');
  cleanup();

  // 2. Accountant view: compact title = 'Tài chính', NO navy banner, NO lens switcher
  const accHost = doc.createElement('div');
  doc.body.appendChild(accHost);
  const accActor = { email: 'kt@timestravel.vn', name: 'Kế toán A', staffRole: 'accountant', isAccountant: true, isStrictAccountant: true };
  const cAcc = await renderOpsDashboardView(accHost, {
    doc,
    actor: accActor,
    client: makeBaseClient(accActor),
    onNavigate: () => {},
    onToast: () => {}
  });
  await tick(60);
  assert.equal(accHost.querySelector('.ops-smart-header'), null);
  assert.equal(accHost.querySelector('.ops-dash-hero-dark'), null);
  assert.equal(accHost.querySelector('[data-dash-compact-title="true"]').textContent.trim(), 'Tài chính');
  assert.equal(accHost.querySelector('[data-smart-role-switcher="1"]'), null);
  cAcc();

  // 3. Sales view: compact title = '<Tên thật> · <VP thật>' read from actorSummary (HQ -> Trụ sở), NO + Thêm đơn nhanh, NO Xuất đơn của tôi
  const salesHost = doc.createElement('div');
  doc.body.appendChild(salesHost);
  const salesActor = { email: 'minh@timestravel.vn', name: 'Nguyễn Minh', staffRole: 'sales', isSales: true, branchCode: 'HQ' };
  const cSales = await renderOpsDashboardView(salesHost, {
    doc,
    actor: salesActor,
    client: makeBaseClient(salesActor),
    onNavigate: () => {},
    onToast: () => {}
  });
  await tick(60);
  assert.equal(salesHost.querySelector('.ops-smart-header'), null);
  assert.equal(salesHost.querySelector('[data-dash-compact-title="true"]').textContent.trim(), 'Nguyễn Minh \u00b7 Trụ sở');
  assert.equal(salesHost.textContent.includes('+ Thêm đơn nhanh'), false);
  assert.equal(salesHost.querySelector('[data-action="toggle-my-orders-export"]'), null);
  cSales();
}));

test('v6.8.41 [4/6] T22-M02 Tài chính -> Báo cáo (Mẫu 6) + Excel Export with HQ branch & fundAccountGroup filters', withDom(async (win, doc) => {
  const { mountOpsFinanceHubView } = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');

  const finDashCalls = [];
  const accActor = {
    email: 'kt@timestravel.vn',
    name: 'Kế toán A',
    staffRole: 'accountant',
    isAccountant: true,
    isStrictAccountant: true,
    canViewAllBranches: true,
    canSeeActualPaid: true
  };
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const cleanup = await mountOpsFinanceHubView(host, {
    doc,
    actor: accActor,
    bootstrap: { config: { activeDataEnv: 'pilot' } },
    client: makeBaseClient(accActor, {
      getFinanceDashboard: async (req) => {
        finDashCalls.push(req);
        return makeBaseClient(accActor).getFinanceDashboard(req);
      }
    }),
    onToast: () => {}
  }, { section: 'reports', subTab: 'bi_dashboard' });
  await tick(80);

  // Mounted Mẫu 6 Finance Report inside Tài chính -> Báo cáo
  assert.ok(host.querySelector('[data-ops-view="finance-report"]'), 'Mẫu 6 report mounted in Tài chính -> Báo cáo');
  assert.ok(host.querySelector('[data-action="export-report-xlsx"]'), 'Xuất Excel báo cáo button present');

  const brSel = host.querySelector('[data-report-filter="branch"]');
  const fundSel = host.querySelector('[data-report-filter="fundAccountGroup"]');
  assert.ok(brSel && fundSel, 'Branch (incl. HQ) and fundAccountGroup filters rendered in Mẫu 6');
  assert.ok(Array.from(brSel.options).some((o) => o.value === 'HQ' && o.textContent.includes('Trụ sở')));

  brSel.value = 'HQ';
  brSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(60);
  fundSel.value = 'COMPANY_BANK';
  fundSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(60);

  const lastReq = finDashCalls[finDashCalls.length - 1];
  assert.equal(lastReq.branch, 'HQ');
  assert.equal(lastReq.fundAccountGroup, 'COMPANY_BANK');

  cleanup();
}));

test('v6.8.41 [5/6] T22-M01G & T22-M04 OpsOrderListView & OpsOrderDetailView: orange "Thiếu ngày đặt" / "Thiếu ngày ở" (NEVER parse notes) & "Chờ giá bán" (NO fake 0đ)', withDom(async (win, doc) => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await importEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  resetOpsOrderListState();

  const missingOrder = {
    orderCode: 'TIMESBK9901',
    orderName: 'InterContinental Test',
    orderType: 'BOOKING',
    status: 'draft_unsent',
    guestRepName: 'Khách Thiếu Ngày',
    branch: 'HQ',
    branchCode: 'HQ',
    bookingDate: '',
    bookedDate: '',
    checkIn: '',
    checkOut: '',
    serviceDate: '',
    createdAt: '2026-12-20T05:00:00.000Z',
    internalNote: 'Khách đặt ngày 15/08/2026, nhận phòng 20/08/2026 trả 22/08/2026',
    pricingStatus: 'PENDING_PRICE',
    totalReceivable: null,
    actualReceived: 0,
    totalPayable: 5_000_000,
    items: []
  };

  const serviceDateOrder = {
    orderCode: 'TIMESDVL9902',
    orderName: 'Vé Bà Nà Hills',
    orderType: 'RETAIL_SERVICE',
    status: 'confirmed',
    guestRepName: 'Khách Vé',
    branch: 'VPĐN',
    branchCode: 'VPĐN',
    bookingDate: '2026-12-10',
    checkIn: '',
    checkOut: '',
    serviceDate: '2026-12-28',
    pricingStatus: 'COMPLETE',
    totalReceivable: 2_000_000,
    actualReceived: 2_000_000,
    totalPayable: 1_600_000,
    items: []
  };

  // 1. OpsOrderListView (Mobile + Desktop)
  const listHost = doc.createElement('div');
  doc.body.appendChild(listHost);
  const listHandle = await renderOpsOrderListView(listHost, {
    doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, canViewAllBranches: true },
    client: {
      listOrders: async () => ({ ok: true, orders: [missingOrder, serviceDateOrder] }),
      listCtvRequests: async () => ({ ok: true, requests: [] })
    },
    navigate: () => {},
    onToast: () => {}
  }, {});
  await tick(70);

  const mobCard = listHost.querySelector('.tt-ol-card[data-order-code="TIMESBK9901"]');
  const deskRow = listHost.querySelector('.tt-ol-table tr[data-order-code="TIMESBK9901"]');
  assert.ok(mobCard && deskRow);

  // Orange missing date badges on BOTH mobile card & desktop row, ZERO parsing from internalNote
  assert.equal(mobCard.querySelector('[data-missing-date="booking"]').textContent.trim(), 'Thiếu ngày đặt');
  assert.equal(mobCard.querySelector('[data-missing-date="stay"]').textContent.trim(), 'Thiếu ngày ở');
  assert.equal(deskRow.querySelector('[data-missing-date="booking"]').textContent.trim(), 'Thiếu ngày đặt');
  assert.equal(deskRow.querySelector('[data-missing-date="stay"]').textContent.trim(), 'Thiếu ngày ở');
  assert.equal(mobCard.textContent.includes('15/08/2026'), false, 'Must NEVER parse booking date from notes');
  assert.equal(mobCard.textContent.includes('20/08/2026'), false, 'Must NEVER parse stay date from notes');

  // PENDING_PRICE shows "Chờ giá bán" / "Chờ bổ sung giá" — NOT fake 0đ for Phải thu / Còn phải thu / Lợi nhuận
  assert.ok(mobCard.querySelector('[data-pricing-status="PENDING_PRICE"]'));
  assert.ok(mobCard.textContent.includes('Chờ giá bán'));
  assert.ok(mobCard.textContent.includes('Chờ bổ sung giá'));
  assert.ok(deskRow.querySelector('[data-pricing-status="PENDING_PRICE"]'));
  assert.ok(deskRow.textContent.includes('Chờ giá bán'));
  assert.ok(deskRow.textContent.includes('Chờ bổ sung giá'));

  // Retail service order with original serviceDate displays 28/12/2026 and NO missing date badges
  const svcCard = listHost.querySelector('.tt-ol-card[data-order-code="TIMESDVL9902"]');
  assert.ok(svcCard.textContent.includes('28/12/2026'));
  assert.equal(svcCard.querySelector('[data-missing-date="booking"]'), null);
  assert.equal(svcCard.querySelector('[data-missing-date="stay"]'), null);
  listHandle.destroy();

  // 2. OpsOrderDetailView
  const detailHost = doc.createElement('div');
  doc.body.appendChild(detailHost);
  const detailDestroy = renderOpsOrderDetailView(detailHost, {
    doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, canViewFinancialColumns: true },
    bootstrap: { actor: { isSuperAdmin: true }, config: { activeDataEnv: 'pilot' } },
    state: { suppliersCache: [] },
    client: {
      getOrderDetail: async () => ({ ok: true, order: missingOrder, items: [] }),
      listOrderComments: async () => ({ ok: true, comments: [] }),
      listSuppliers: async () => ({ ok: true, suppliers: [] }),
      listVouchers: async () => ({ ok: true, vouchers: [] })
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK9901' });
  await tick(90);

  const bkCell = detailHost.querySelector('[data-order-info-field="bookingDate"]');
  const ciCell = detailHost.querySelector('[data-order-info-field="firstCheckIn"]');
  assert.equal(bkCell.querySelector('[data-missing-date="booking"]').textContent.trim(), 'Thiếu ngày đặt');
  assert.equal(ciCell.querySelector('[data-missing-date="stay"]').textContent.trim(), 'Thiếu ngày ở');
  assert.equal(bkCell.textContent.includes('15/08/2026'), false);
  assert.equal(ciCell.textContent.includes('20/08/2026'), false);

  // PENDING_PRICE in Detail: Chờ giá bán, Chờ bổ sung giá, QR thanh toán disabled
  assert.ok(detailHost.querySelector('[data-pricing-status="PENDING_PRICE"]'));
  assert.equal(detailHost.querySelector('[data-ops-remaining-receivable="true"]').textContent.trim(), 'Chờ bổ sung giá');
  assert.equal(detailHost.querySelector('[data-ops-kpi-profit="true"]').textContent.includes('Chờ giá bán'), true);
  const qrBtn = detailHost.querySelector('[data-action="open-payment-qr"]');
  assert.ok(qrBtn && qrBtn.disabled === true, 'QR button must be disabled when PENDING_PRICE');

  if (typeof detailDestroy === 'function') detailDestroy();
}));

test('v6.8.41 [6/6] Policy hygiene: Zero Unicode Emoji & Zero external CDN across all owned files', () => {
  const owned = [
    'src/views/ops/OpsWorkspaceApp.js',
    'src/views/ops/OpsDashboardView.js',
    'src/views/ops/OpsFinanceHubView.js',
    'src/views/ops/OpsOrderListView.js',
    'src/views/ops/OpsOrderDetailView.js',
    'assets/ops-workspace.css',
    'tests/v6841_nav_m13_dashboard_m02_dates.test.cjs'
  ];
  for (const rel of owned) {
    const src = read(rel);
    assert.equal(EMOJI_RE.test(src), false, `Disallowed Unicode Emoji in ${rel}`);
    assert.equal(/https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com)/i.test(src), false, `Disallowed external CDN in ${rel}`);
  }
});
