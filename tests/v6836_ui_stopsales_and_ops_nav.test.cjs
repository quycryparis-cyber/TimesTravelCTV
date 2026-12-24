'use strict';

/**
 * v6.8.36 BATCH2 (Thẻ 20) — b2-ui-ops-stopsales (#21/#22 Nav Alignment + Live Hub Stop Sales Overlap Fix)
 * Covers:
 *  - assets/prompt4.css (.tt-stopv2-*): anti-overlap rules (flex-wrap, min-width: 0, flex: 0 0 auto on head,
 *    flex: 1 1 220px on dates, responsive stacking below 1180px hiding separator, 0 negative margins / 0 absolute overlaps,
 *    preserving 42px desktop & 52px mobile contracts)
 *  - src/views/ops/OpsWorkspaceApp.js: 4-zone Finance deep-link routing (invoices/vat -> reconcile+vat,
 *    director_debt -> congno+director_debt with strict RBAC blocking Sales/CTV/Manager, reserve_funds -> reports+reserve_funds read-only),
 *    standalone invoice fallback intact, existing routes & aliases preserved
 *  - src/views/ops/OpsInvoiceView.js: embeddedInReconcile compact badge ("Thuộc khu Đối soát • Hóa đơn VAT") & zero outer margin
 *    vs unchanged standalone mount
 *  - Zero Unicode Emoji policy across all owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

const EMOJI_RE = /\p{Extended_Pictographic}/u;

function withDom(fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1024, height: 800 });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage']) {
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

function makeMockOpsClient(actorObj, { activeDataEnv = 'pilot' } = {}) {
  return {
    async getBootstrap() {
      return {
        ok: true,
        actor: actorObj,
        config: { activeDataEnv, gmailSendMode: 'preview_only' }
      };
    },
    async listOpsNotifications() { return { ok: true, notifications: [], unreadCount: 0 }; },
    async fetchCatalogIndex() { return []; },
    async getWorkspaceDashboard() { return { ok: true, viewRole: 'manager', heroOrderProfit: {}, finance4Groups: {} }; },
    async getFinanceHubSummary() { return { ok: true, summary: { totalPendingTasks: 0 } }; },
    async getQrStaffPointsSummary() { return { ok: true, rows: [], totals: {} }; },
    async listInvoiceRequests() { return { ok: true, requests: [], savedCompanies: [] }; },
    async listOrders() { return { ok: true, orders: [] }; },
    async listSuppliers() { return { ok: true, suppliers: [] }; },
    async listReconcileTransactions() { return { ok: true, items: [], transactions: [] }; },
    async listVouchers() { return { ok: true, vouchers: [] }; }
  };
}

test('v6.8.36 [1/6] CSS Stop Sales (.tt-stopv2-*): enforces anti-overlap flex-wrap, min-width: 0, responsive stacking <= 1180px & zero negative-margin/absolute overlaps', () => {
  const css = read('assets/prompt4.css');
  const startIdx = css.indexOf('/* #12 Stop Sales Compact Banner (.tt-stopv2-*) */');
  assert.ok(startIdx >= 0, '.tt-stopv2-* block must exist in assets/prompt4.css');
  const stopBlock = css.slice(startIdx);

  // Desktop base rules
  assert.match(stopBlock, /\.tt-stopv2-row\{[^}]*min-height:\s*42px/s, 'Desktop row must keep compact min-height: 42px');
  assert.match(stopBlock, /\.tt-stopv2-row\{[^}]*background:\s*#fff7f5/s, 'Desktop row must preserve soft blush background');
  assert.match(stopBlock, /\.tt-stopv2-main\{[^}]*flex-wrap:\s*wrap/s, '.tt-stopv2-main must wrap cleanly instead of overlapping');
  assert.match(stopBlock, /\.tt-stopv2-main\{[^}]*min-width:\s*0/s, '.tt-stopv2-main must set min-width: 0');
  assert.match(stopBlock, /\.tt-stopv2-head\{[^}]*flex:\s*0\s+0\s+auto/s, '.tt-stopv2-head must not shrink-collide into dates');
  assert.match(stopBlock, /\.tt-stopv2-head\{[^}]*max-width:\s*100%/s, '.tt-stopv2-head must respect max-width: 100%');
  assert.match(stopBlock, /\.tt-stopv2-hotel\{[^}]*min-width:\s*0/s, '.tt-stopv2-hotel must set min-width: 0');
  assert.match(stopBlock, /\.tt-stopv2-hotel\{[^}]*white-space:\s*normal/s, '.tt-stopv2-hotel must wrap naturally');
  assert.match(stopBlock, /\.tt-stopv2-hotel\{[^}]*word-break:\s*break-word/s, '.tt-stopv2-hotel must break long words safely');
  assert.match(stopBlock, /\.tt-stopv2-dates\{[^}]*flex:\s*1\s+1\s+220px/s, '.tt-stopv2-dates must wrap cleanly below 220px basis');
  assert.match(stopBlock, /\.tt-stopv2-dates\{[^}]*min-width:\s*0/s, '.tt-stopv2-dates must set min-width: 0');

  // Narrow-desktop responsive stacking below 1180px (fixes 900-1150px split desktop collision)
  const narrowMatch = stopBlock.match(/@media\s*\(max-width:\s*1180px\)\s*\{([\s\S]*?)@media\s*\(max-width:\s*767px\)/);
  assert.ok(narrowMatch, 'Must declare @media (max-width: 1180px) stacking block before mobile 767px block');
  const narrowCss = narrowMatch[1];
  assert.match(narrowCss, /\.tt-stopv2-main\{[^}]*flex-direction:\s*column/s, '<= 1180px must stack .tt-stopv2-main vertically');
  assert.match(narrowCss, /\.tt-stopv2-sep\{[^}]*display:\s*none/s, '<= 1180px must hide pipe separator when stacked');
  assert.match(narrowCss, /\.tt-stopv2-head\{[^}]*width:\s*100%/s, '<= 1180px .tt-stopv2-head takes full width');
  assert.match(narrowCss, /\.tt-stopv2-dates\{[^}]*width:\s*100%/s, '<= 1180px .tt-stopv2-dates takes full width');

  // Mobile 767px contract preserved
  const mobileMatch = stopBlock.match(/@media\s*\(max-width:\s*767px\)\s*\{([\s\S]*)$/);
  assert.ok(mobileMatch, 'Must preserve @media (max-width: 767px) mobile layout');
  assert.match(mobileMatch[1], /min-height:\s*52px/, 'Mobile row keeps 52px min-height');
  assert.match(mobileMatch[1], /\.tt-stopv2-cta\{[^}]*display:\s*none/s, 'Mobile hides text CTA in favor of chevron');
  assert.match(mobileMatch[1], /\.tt-stopv2-chevron\{[^}]*display:\s*inline-flex/s, 'Mobile shows chevron');

  // Zero negative margins and zero absolute/fixed overlap hacks inside .tt-stopv2-*
  assert.equal(/margin(?:-(?:top|right|bottom|left))?\s*:\s*[^;]*-\d/i.test(stopBlock), false, 'Must have zero negative margins in .tt-stopv2-*');
  assert.equal(/position\s*:\s*(?:absolute|fixed)/i.test(stopBlock), false, 'Must have zero absolute/fixed positioning overlaps in .tt-stopv2-*');
});

test('v6.8.36 [2/6] OpsWorkspaceApp pure helpers: 4-zone Finance deep-link routing & strict RBAC for director_debt', async () => {
  const { resolveFinanceDeepLink, canAccessDirectorDebtRoute } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  // invoices & vat -> Finance Hub (section: reconcile, subTab: vat, embeddedInReconcile: true)
  const invLink = resolveFinanceDeepLink('invoices', { orderCode: 'TIMESBK1001' });
  assert.equal(invLink.kind, 'finance_hub');
  assert.equal(invLink.section, 'reconcile');
  assert.equal(invLink.subTab, 'vat');
  assert.equal(invLink.params.embeddedInReconcile, true);
  assert.equal(invLink.params.orderCode, 'TIMESBK1001');
  assert.equal(invLink.fallbackSubTab, 'invoices');

  const vatLink = resolveFinanceDeepLink('vat', {});
  assert.equal(vatLink.kind, 'finance_hub');
  assert.equal(vatLink.section, 'reconcile');
  assert.equal(vatLink.subTab, 'vat');
  assert.equal(vatLink.params.embeddedInReconcile, true);

  const finVatLink = resolveFinanceDeepLink('finance', { subTab: 'vat' });
  assert.equal(finVatLink.kind, 'finance_hub');
  assert.equal(finVatLink.section, 'reconcile');
  assert.equal(finVatLink.subTab, 'vat');

  // Standalone fallback explicitly preserved
  const standaloneInv = resolveFinanceDeepLink('invoices', { standalone: true, orderCode: 'TIMESBK1002' });
  assert.equal(standaloneInv.kind, 'standalone_subview');
  assert.equal(standaloneInv.subTab, 'invoices');

  // director_debt -> Finance Hub (section: congno, subTab: director_debt) with RBAC flag
  const dirLink = resolveFinanceDeepLink('director_debt', {});
  assert.equal(dirLink.kind, 'finance_hub');
  assert.equal(dirLink.section, 'congno');
  assert.equal(dirLink.subTab, 'director_debt');
  assert.equal(dirLink.requiresDirectorDebtRbac, true);

  const finDirLink = resolveFinanceDeepLink('finance', { section: 'congno', subTab: 'director_debt' });
  assert.equal(finDirLink.kind, 'finance_hub');
  assert.equal(finDirLink.section, 'congno');
  assert.equal(finDirLink.subTab, 'director_debt');
  assert.equal(finDirLink.requiresDirectorDebtRbac, true);

  // reserve_funds -> Finance Hub (section: reports, subTab: reserve_funds, readOnly: true)
  const resLink = resolveFinanceDeepLink('reserve_funds', {});
  assert.equal(resLink.kind, 'finance_hub');
  assert.equal(resLink.section, 'reports');
  assert.equal(resLink.subTab, 'reserve_funds');
  assert.equal(resLink.params.readOnly, true);
  assert.equal(resLink.requiresReportsRbac, true);

  const finResLink = resolveFinanceDeepLink('finance', { subTab: 'reserve_funds' });
  assert.equal(finResLink.kind, 'finance_hub');
  assert.equal(finResLink.section, 'reports');
  assert.equal(finResLink.subTab, 'reserve_funds');
  assert.equal(finResLink.params.readOnly, true);

  // RBAC: Sales, CTV, Manager, Sales/CTV Pilot Persona strictly BLOCKED
  assert.equal(canAccessDirectorDebtRoute(null), false);
  assert.equal(canAccessDirectorDebtRoute({}), false);
  assert.equal(canAccessDirectorDebtRoute({ isSales: true, staffRole: 'sales', email: 'sales@timestravel.vn' }), false);
  assert.equal(canAccessDirectorDebtRoute({ staffRole: 'ctv', isCtv: true, email: 'ctv@gmail.com' }), false);
  assert.equal(canAccessDirectorDebtRoute({ isManager: true, staffRole: 'manager', email: 'mgr@timestravel.vn' }), false);
  assert.equal(canAccessDirectorDebtRoute({ isSuperAdmin: true, pilotPersonaActive: 'sales' }), false);
  assert.equal(canAccessDirectorDebtRoute({ isSuperAdmin: true, pilotPersonaActive: 'ctv' }), false);
  assert.equal(canAccessDirectorDebtRoute({ isSuperAdmin: true, pilotPersonaActive: 'manager' }), false);

  // RBAC: Accountant, Strict Accountant, Founder, SuperAdmin ALLOWED
  assert.equal(canAccessDirectorDebtRoute({ isAccountant: true, staffRole: 'accountant' }), true);
  assert.equal(canAccessDirectorDebtRoute({ isStrictAccountant: true }), true);
  assert.equal(canAccessDirectorDebtRoute({ isFounderViewer: true, staffRole: 'founder' }), true);
  assert.equal(canAccessDirectorDebtRoute({ isSuperAdmin: true, staffRole: 'super_admin' }), true);
  assert.equal(canAccessDirectorDebtRoute({ isSuperAdmin: true, pilotPersonaActive: 'accountant' }), true);
});

test('v6.8.36 [3/6] OpsWorkspaceApp DOM integration: blocks Sales on director_debt (direct & finance subTab) and allows Accountant/Founder across all 4-zone deep links', withDom(async (win, doc) => {
  const { openOpsWorkspace } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  // 1. Sales actor MUST be blocked on director_debt both via direct route and via finance subTab
  const salesActor = { email: 'sales1@timestravel.vn', name: 'Sales 1', staffRole: 'sales', isSales: true };
  const salesHandle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    client: makeMockOpsClient(salesActor),
    doc,
    actor: salesActor
  });
  await tick(60);

  await salesHandle.navigate('director_debt', {});
  await tick(50);
  const denyDirect = salesHandle.rootEl.querySelector('[data-ops-access-denied="director_debt"]');
  assert.ok(denyDirect, 'Sales must see red access-denied banner on direct director_debt route');
  assert.match(denyDirect.textContent, /Công nợ Giám đốc/);
  assert.equal(salesHandle.rootEl.querySelector('[data-ops-finance-hub="v685"]'), null, 'Finance Hub must NOT mount for Sales on director_debt');

  await salesHandle.navigate('finance', { section: 'congno', subTab: 'director_debt' });
  await tick(50);
  const denySub = salesHandle.rootEl.querySelector('[data-ops-access-denied="director_debt"]');
  assert.ok(denySub, 'Sales must also be blocked on finance?subTab=director_debt');

  // Sales navigating to invoices still succeeds and routes into Finance Hub reconcile+vat
  await salesHandle.navigate('invoices', { orderCode: 'TIMESBK0001' });
  await tick(60);
  const viewHostSales = salesHandle.rootEl.querySelector('.ops-view-host');
  assert.equal(viewHostSales.getAttribute('data-ops-finance-section'), 'reconcile');
  assert.equal(viewHostSales.getAttribute('data-ops-finance-subtab'), 'vat');
  assert.ok(salesHandle.rootEl.querySelector('[data-nav-route="finance"]').classList.contains('is-active'));

  salesHandle.close();

  // 2. Accountant actor can navigate all 4-zone deep links + standalone invoice fallback
  const accActor = {
    email: 'ketoan@timestravel.vn',
    name: 'Kế toán A',
    staffRole: 'accountant',
    isAccountant: true,
    isStrictAccountant: true,
    canMutateFinanceVouchers: true
  };
  const accHandle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    client: makeMockOpsClient(accActor),
    doc,
    actor: accActor
  });
  await tick(60);

  const viewHost = accHandle.rootEl.querySelector('.ops-view-host');

  await accHandle.navigate('vat', {});
  await tick(60);
  assert.equal(viewHost.getAttribute('data-ops-finance-section'), 'reconcile');
  assert.equal(viewHost.getAttribute('data-ops-finance-subtab'), 'vat');

  await accHandle.navigate('director_debt', {});
  await tick(60);
  assert.equal(accHandle.rootEl.querySelector('[data-ops-access-denied]'), null);
  assert.equal(viewHost.getAttribute('data-ops-finance-section'), 'congno');
  assert.equal(viewHost.getAttribute('data-ops-finance-subtab'), 'director_debt');
  assert.ok(accHandle.rootEl.querySelector('[data-nav-route="finance"]').classList.contains('is-active'));

  await accHandle.navigate('reserve_funds', {});
  await tick(60);
  assert.equal(accHandle.rootEl.querySelector('[data-ops-access-denied]'), null);
  assert.equal(viewHost.getAttribute('data-ops-finance-section'), 'reports');
  assert.equal(viewHost.getAttribute('data-ops-finance-subtab'), 'reserve_funds');

  // Standalone fallback for invoices stays intact
  await accHandle.navigate('invoices', { standalone: true });
  await tick(60);
  assert.ok(accHandle.rootEl.querySelector('[data-ops-finance-hub="true"]'), 'Standalone subview wrapper rendered');
  assert.ok(accHandle.rootEl.querySelector('.ops-invoice-view'), 'Standalone OpsInvoiceView mounted');
  assert.equal(accHandle.rootEl.querySelector('[data-embedded-in-reconcile="true"]'), null, 'Standalone mount must not enable embeddedInReconcile');

  accHandle.close();
}));

test('v6.8.36 [4/6] OpsInvoiceView embeddedInReconcile mode renders compact contextual badge without outer margins while keeping standalone unchanged', withDom(async (win, doc) => {
  const { renderOpsInvoiceView } = await importEsm('src', 'views', 'ops', 'OpsInvoiceView.js');

  const client = {
    listInvoiceRequests: async () => ({
      ok: true,
      requests: [{
        requestId: 'VAT-TIMESBK0077',
        orderCode: 'TIMESBK0077',
        status: 'requested',
        taxCode: '0108123456',
        companyName: 'CÔNG TY TNHH DEMO',
        companyAddress: 'Hà Nội',
        buyerEmail: 'kt@demo.vn'
      }],
      savedCompanies: []
    }),
    listOrders: async () => ({ ok: true, orders: [] })
  };

  // Embedded mode inside Đối soát → Hóa đơn VAT
  const embeddedHost = doc.createElement('div');
  doc.body.appendChild(embeddedHost);
  const cleanupEmbedded = await renderOpsInvoiceView(
    embeddedHost,
    { doc, client, actor: { isStrictAccountant: true, canMutateFinanceVouchers: true }, onToast: () => {} },
    { embeddedInReconcile: true }
  );
  await tick(30);

  const embeddedRoot = embeddedHost.querySelector('.ops-invoice-view');
  assert.ok(embeddedRoot.classList.contains('is-embedded-in-reconcile'));
  assert.equal(embeddedRoot.getAttribute('data-embedded-in-reconcile'), 'true');
  assert.equal(embeddedRoot.style.margin, '0px');
  assert.equal(embeddedRoot.style.padding, '0px');

  const ctxBadge = embeddedHost.querySelector('[data-vat-reconcile-context="true"]');
  assert.ok(ctxBadge, 'Contextual reconcile badge must render when embeddedInReconcile === true');
  assert.equal(ctxBadge.textContent.trim(), 'Thuộc khu Đối soát \u2022 Hóa đơn VAT');
  assert.equal(embeddedHost.querySelector('h1.ops-fin-m1-title'), null, 'Embedded mode avoids redundant outer H1 title');
  assert.ok(embeddedHost.querySelector('h2.ops-section-title'), 'Embedded mode renders compact H2 title');
  assert.ok(embeddedHost.querySelector('[data-vat-order="TIMESBK0077"]'), 'Invoice records still render normally in embedded mode');
  cleanupEmbedded();

  // Standalone mode (100% unchanged)
  const standaloneHost = doc.createElement('div');
  doc.body.appendChild(standaloneHost);
  const cleanupStandalone = await renderOpsInvoiceView(
    standaloneHost,
    { doc, client, actor: { isStrictAccountant: true, canMutateFinanceVouchers: true }, onToast: () => {} },
    {}
  );
  await tick(30);

  const standaloneRoot = standaloneHost.querySelector('.ops-invoice-view');
  assert.equal(standaloneRoot.classList.contains('is-embedded-in-reconcile'), false);
  assert.equal(standaloneRoot.getAttribute('data-embedded-in-reconcile'), null);
  assert.equal(standaloneHost.querySelector('[data-vat-reconcile-context="true"]'), null);
  const h1 = standaloneHost.querySelector('h1.ops-fin-m1-title');
  assert.ok(h1, 'Standalone mode keeps original H1 title');
  assert.equal(h1.textContent.trim(), 'Hóa đơn (VAT)');
  assert.ok(standaloneHost.textContent.includes('Một hồ sơ của mỗi đơn, dù mở từ hai vị trí'));
  cleanupStandalone();
}));

test('v6.8.36 [5/6] StopSalesBannerView DOM contract remains intact with long narrow-desktop hotel name & date range', withDom(async (win, doc) => {
  const { renderStopSalesBannerCompact } = await importEsm('src', 'views', 'StopSalesBannerView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  renderStopSalesBannerCompact(host, [
    {
      id: 'ss-long-1',
      hotelId: 'h-sapa-long',
      title: 'HOTEL DE LA COUPOLE MGALLERY BY SOFITEL SAPA',
      stopDates: 'giai đoạn đặt phòng/lưu trú 24/12/2026 - 03/01/2027 toàn bộ hạng phòng Classic & Superior',
      active: true
    }
  ]);

  assert.ok(host.querySelector('.tt-stopv2-strip'));
  assert.ok(host.querySelector('.tt-stopv2-row'));
  assert.ok(host.querySelector('.tt-stopv2-main'));
  assert.ok(host.querySelector('.tt-stopv2-head'));
  assert.ok(host.querySelector('.tt-stopv2-badge'));
  assert.ok(host.querySelector('.tt-stopv2-hotel'));
  assert.ok(host.querySelector('.tt-stopv2-sep'));
  assert.ok(host.querySelector('.tt-stopv2-dates'));
  assert.ok(host.querySelector('.tt-stopv2-cta'));
}));

test('v6.8.36 [6/6] Policy hygiene: Zero Unicode Emoji across all Batch 2 UI Ops & Stop Sales owned files', () => {
  const files = [
    'src/views/ops/OpsWorkspaceApp.js',
    'src/views/ops/OpsInvoiceView.js',
    'tests/v6836_ui_stopsales_and_ops_nav.test.cjs'
  ];
  for (const rel of files) {
    const src = read(rel);
    assert.equal(EMOJI_RE.test(src), false, `Disallowed Unicode Emoji found in ${rel}`);
  }
  const css = read('assets/prompt4.css');
  const stopSlice = css.slice(css.indexOf('/* #12 Stop Sales Compact Banner (.tt-stopv2-*) */'));
  assert.equal(EMOJI_RE.test(stopSlice), false, 'Disallowed Unicode Emoji found in .tt-stopv2-* CSS block');
});
