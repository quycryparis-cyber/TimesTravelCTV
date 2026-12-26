'use strict';

/**
 * v6.10.4 (Thẻ 24 — T24-M07 [7.1 A]) — OpsSuppliersView Smart Mobile & Desktop Contract Tests
 * Verifies 100% alignment with approved reference IMG_10:
 *  1. Smart Header: 'Nhà cung cấp' + subtitle 'Quản lý sản phẩm & nguồn hàng' + [data-ops-live-pill-slot="1"];
 *     right side has ONLY '+ Tạo NCC' (Founder/Product only, NO '+ Tạo đơn', NO technical buttons in header)
 *  2. 3 Dynamic KPIs in 1 row: 'Tổng cơ sở' | 'Đã có mã' | 'Thiếu email' (title/aria-label 'Thiếu email đặt phòng riêng'),
 *     100% computed dynamically from real data (0 hardcoded 336/141)
 *  3. Strict 6-button 2x3 Grid ([data-sup-6grid="2x3"]): natural text wrapping CSS (no nowrap/ellipsis clipping)
 *  4. Single-row 'Danh mục nhà cung cấp' + 'Hiển thị [10 dòng / 50 dòng / Tất cả]' via renderOpsPageSizeBar;
 *     responsive defaults: Mobile (<=768px) = 10, Desktop (>768px) = 50; 'all' uses progressive batch 100;
 *     directly below is 1-row Search ('Tìm tên, mã NCC, địa điểm...') + 'Bộ lọc' toggle panel
 *  5. Collapsible Accordion 'Đồng bộ & kiểm tra' (<details>, closed by default, dynamic 'X chờ rà' badge,
 *     0 auto-sync on open); strictly NOT rendered into DOM (=== null) for Sales, Pilot Persona Sales & CTV;
 *     rendered (read-only lock where applicable) for Founder, Product, Manager, Accountant & RO Founder Persona
 *  6. Hygiene: 0 mockup demo data ('KS-MẪU'), 0 Unicode Emoji, 0 external CDN
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

function withDom(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage']) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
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

function makeSyntheticSuppliers(count = 150) {
  const list = [];
  for (let i = 1; i <= count; i += 1) {
    const code = `KS${String(i).padStart(4, '0')}`;
    const shortCode = `KS${String(i).padStart(3, '0')}`;
    const hasEmail = i % 3 !== 0;
    const isVerified = hasEmail && i % 2 === 0;
    list.push({
      supplierCode: code,
      shortSupplierCode: shortCode,
      facilityId: `fac-real-${i}`,
      name: `Khách sạn Thực Tế ${i}`,
      serviceType: i % 10 === 0 ? 'car' : 'hotel',
      region: i % 2 === 0 ? 'Đà Nẵng' : 'Phú Quốc',
      bookingEmail: hasEmail ? `rsvn${i}@hotel-real.vn` : '',
      emailVerified: isVerified,
      priceSheetStatus: i % 5 === 0 ? 'NOT_PRICED_YET' : 'HAS_PRICE_SHEET',
      priceSheetUrl: i % 5 === 0 ? '' : `https://sheets.timestravel.vn/${shortCode.toLowerCase()}`
    });
  }
  return list;
}

function makeMockClient(suppliers, { ambiguousSyncQueue = [], syncCalls = [], totalFacilities, codedCount, missingBookingEmailCount } = {}) {
  return {
    async listSuppliers() {
      return {
        ok: true,
        suppliers,
        ambiguousSyncQueue,
        totalFacilities: totalFacilities ?? suppliers.length,
        codedCount: codedCount ?? suppliers.filter((s) => Boolean(s.supplierCode)).length,
        missingBookingEmailCount: missingBookingEmailCount ?? suppliers.filter((s) => !s.bookingEmail).length
      };
    },
    async exportSupplierPrefixAudit(payload) {
      syncCalls.push({ fn: 'exportSupplierPrefixAudit', payload });
      return { ok: true, totalSuppliers: suppliers.length, preserveNoDashCodes: true, prefixes: [], summaryText: 'Audit OK' };
    },
    async previewSupplier4TabSync(payload) {
      syncCalls.push({ fn: 'previewSupplier4TabSync', payload });
      return { ok: true, dryRun: true, tabs: [] };
    },
    async syncSupplier4TabToSheet(payload) {
      syncCalls.push({ fn: 'syncSupplier4TabToSheet', payload });
      return { ok: true, dryRun: false, tabs: [] };
    },
    async syncSupplierEmailsFromSheet(payload) {
      syncCalls.push({ fn: 'syncSupplierEmailsFromSheet', payload });
      return { ok: true, writtenCount: 0, verifiedCount: 0, ambiguousCount: 0 };
    }
  };
}

test('v6.10.4 [1/6] Header (ONLY + Tạo NCC for Founder/Product + LIVE pill slot), 3 Dynamic KPIs & 6-button 2x3 Grid natural-wrap CSS', withDom(390, 844, async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const { renderOpsLiveStatusPill } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  const suppliers = makeSyntheticSuppliers(12);
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const founderActor = { isSuperAdmin: true, staffRole: 'super_admin', email: 'book.timestravel@gmail.com' };
  const bootstrapLive = { config: { activeDataEnv: 'live', gmailSendMode: 'live', liveAccountingStartDate: '2027-01-01' } };

  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: founderActor,
    client: makeMockClient(suppliers, { totalFacilities: 88, codedCount: 85, missingBookingEmailCount: 19 }),
    renderLiveStatusPill: (opts) => renderOpsLiveStatusPill({ doc, bootstrapData: bootstrapLive, actor: founderActor, ...(opts || {}) }),
    onToast() {}
  });

  // 1. Header structure
  const head = host.querySelector('.tt-sup-head-v2');
  assert.ok(head, 'Must render header');
  assert.equal(head.querySelector('.tt-sup-title-single').textContent.trim(), 'Nhà cung cấp');
  assert.equal(head.querySelector('.tt-sup-subtitle').textContent.trim(), 'Quản lý sản phẩm & nguồn hàng');

  // Declarative LIVE pill portal slot mounted for Founder
  const pillSlot = head.querySelector('[data-ops-live-pill-slot="1"]');
  assert.ok(pillSlot, 'Must expose [data-ops-live-pill-slot="1"] in header');
  assert.ok(pillSlot.querySelector('[data-ops-live-pill="1"]'), 'Founder must see compact LIVE pill inside slot');

  // Right header actions: strictly ONLY '+ Tạo NCC' button (NO '+ Tạo đơn', NO technical buttons, NO overflow '...')
  const headActionBtns = Array.from(head.querySelectorAll('.tt-sup-head-actions-v2 button'));
  assert.equal(headActionBtns.length, 1, 'Header right must contain strictly 1 button (+ Tạo NCC)');
  assert.equal(headActionBtns[0].getAttribute('data-sup-action'), 'create');
  assert.equal(headActionBtns[0].textContent.trim(), '+ Tạo NCC');
  assert.equal(head.textContent.includes('Tạo đơn'), false, 'Must NEVER render Tạo đơn button in Suppliers header');
  assert.equal(head.querySelector('[data-sup-action="more-menu"]'), null, 'Overflow menu must be removed from header');
  assert.equal(head.querySelector('[data-sup-action="prefix-audit"]'), null, 'Technical buttons must not sit in header');

  // 2. Dynamic 3 KPI strip (never hardcoded 336/336/141)
  const kpis = Array.from(host.querySelectorAll('.tt-sup-kpis-3 .tt-sup-kpi'));
  assert.equal(kpis.length, 3, 'Must render exactly 3 KPI cells in 1 row');
  assert.equal(kpis[0].querySelector('.tt-sup-kpi-label').textContent.trim(), 'Tổng cơ sở');
  assert.equal(kpis[0].querySelector('.tt-sup-kpi-val').textContent.trim(), '88');
  assert.equal(kpis[1].querySelector('.tt-sup-kpi-label').textContent.trim(), 'Đã có mã');
  assert.equal(kpis[1].querySelector('.tt-sup-kpi-val').textContent.trim(), '85');
  assert.equal(kpis[2].querySelector('.tt-sup-kpi-label').textContent.trim(), 'Thiếu email');
  assert.equal(kpis[2].querySelector('.tt-sup-kpi-val').textContent.trim(), '19');
  assert.equal(kpis[2].getAttribute('title'), 'Thiếu email đặt phòng riêng');
  assert.match(kpis[2].getAttribute('aria-label') || '', /Thiếu email đặt phòng riêng/);

  // 3. Strict 6-button 2x3 Grid + Natural Wrapping CSS (no clipping)
  const grid = host.querySelector('[data-sup-6grid="2x3"]');
  assert.ok(grid);
  assert.equal(grid.style.gridTemplateColumns, 'repeat(3, minmax(0, 1fr))');
  const gridBtns = Array.from(grid.querySelectorAll('button'));
  assert.deepEqual(
    gridBtns.map((b) => b.textContent.trim()),
    ['Danh mục NCC', 'Commit / Top ACC', 'Quỹ & Voucher', 'Cấn trừ NCC', 'Theo dõi số đêm', 'Chưa làm giá']
  );

  const injectedStyle = doc.head.querySelector('style[data-tt-ops-inline-style="ops-suppliers-6grid-v695"]');
  assert.ok(injectedStyle, 'Must inject scoped style block');
  assert.match(injectedStyle.textContent, /\.tt-sup-mode-btn[\s\S]*white-space:\s*normal/);
  assert.match(injectedStyle.textContent, /\.tt-sup-mode-btn[\s\S]*word-break:\s*break-word/);
  assert.match(injectedStyle.textContent, /\.tt-sup-mode-btn[\s\S]*overflow-wrap:\s*anywhere/);

  handle.destroy();
}));

test('v6.10.4 [2/6] Responsive Page Size: Mobile (390px) defaults 10, Desktop (1280px) defaults 50, single-row title + Hiển thị [10/50/Tất cả], progressive batch 100', async () => {
  const { renderOpsSuppliersView, getDefaultSupplierPageSize } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  // Mobile 390px -> defaults to '10'
  await withDom(390, 844, async (win, doc) => {
    assert.equal(getDefaultSupplierPageSize(doc), '10');
    const suppliers = makeSyntheticSuppliers(336);
    const host = doc.createElement('div');
    doc.body.appendChild(host);

    const handle = await renderOpsSuppliersView(host, {
      doc,
      actor: { isSuperAdmin: true },
      client: makeMockClient(suppliers),
      onToast() {}
    });

    const bar = host.querySelector('[data-ops-page-size-bar="1"]');
    assert.ok(bar, 'Must render OpsPaginationBar');
    assert.equal(bar.querySelector('.ops-page-size-title').textContent.trim(), 'Danh mục nhà cung cấp');
    assert.equal(bar.querySelector('.ops-page-size-label').textContent.trim(), 'Hiển thị');

    const sel = bar.querySelector('[data-ops-page-size-select="1"]');
    assert.equal(sel.value, '10', 'Mobile (<=768px) must default to 10');
    const opts = Array.from(sel.querySelectorAll('option')).map((o) => ({ value: o.value, label: o.textContent.trim() }));
    assert.deepEqual(opts, [
      { value: '10', label: '10 dòng' },
      { value: '50', label: '50 dòng' },
      { value: 'all', label: 'Tất cả' }
    ]);

    assert.equal(host.querySelectorAll('.tt-sup-card').length, 10, 'Mobile initial render must slice strictly 10 cards');

    // Switch to '50' -> renders 50 cards
    sel.value = '50';
    sel.dispatchEvent(new win.Event('change', { bubbles: true }));
    assert.equal(host.querySelectorAll('.tt-sup-card').length, 50);

    // Switch to 'all' ('Tất cả') -> progressive batch 100 (NEVER 336 at once!) + Load More button
    const selAfter50 = host.querySelector('[data-ops-page-size-select="1"]');
    selAfter50.value = 'all';
    selAfter50.dispatchEvent(new win.Event('change', { bubbles: true }));
    assert.equal(host.querySelectorAll('.tt-sup-card').length, 100, 'Selecting Tất cả must progressively render first batch of 100');

    const loadMoreBtn = host.querySelector('.ops-page-load-more-btn');
    assert.ok(loadMoreBtn, 'Must render progressive Load More button for remaining 236');
    assert.match(loadMoreBtn.textContent, /Tải thêm 100 cơ sở \(còn 236\)/);
    loadMoreBtn.click();
    assert.equal(host.querySelectorAll('.tt-sup-card').length, 200, 'Clicking Load More must render next 100 (total 200)');

    handle.destroy();
  })();

  // Desktop 1280px -> defaults to '50'
  await withDom(1280, 860, async (win, doc) => {
    assert.equal(getDefaultSupplierPageSize(doc), '50');
    const suppliers = makeSyntheticSuppliers(120);
    const host = doc.createElement('div');
    doc.body.appendChild(host);

    const handle = await renderOpsSuppliersView(host, {
      doc,
      actor: { isSuperAdmin: true },
      client: makeMockClient(suppliers),
      onToast() {}
    });

    const sel = host.querySelector('[data-ops-page-size-select="1"]');
    assert.equal(sel.value, '50', 'Desktop (>768px) must default to 50');
    assert.equal(host.querySelectorAll('.tt-sup-table-wrap tbody tr').length, 50, 'Desktop initial render must slice 50 rows');

    handle.destroy();
  })();
});

test('v6.10.4 [3/6] Search input + Bộ lọc toggle row sits directly below Danh mục nhà cung cấp bar & filters cleanly', withDom(390, 844, async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  const suppliers = [
    { supplierCode: 'KS0001', shortSupplierCode: 'KS001', facilityId: 'f1', name: 'Silk Path Grand Sapa', serviceType: 'hotel', region: 'Lào Cai', bookingEmail: 'rsvn@silkpath.vn', emailVerified: true, priceSheetStatus: 'HAS_PRICE_SHEET' },
    { supplierCode: 'KS0002', shortSupplierCode: 'KS002', facilityId: 'f2', name: 'Furama Resort Đà Nẵng', serviceType: 'hotel', region: 'Đà Nẵng', bookingEmail: '', emailVerified: false, priceSheetStatus: 'NOT_PRICED_YET' },
    { supplierCode: 'XE0001', shortSupplierCode: 'XE001', facilityId: 'f3', name: 'Nhà xe Hoàng Long', serviceType: 'car', region: 'Đà Nẵng', bookingEmail: 'xe@hl.vn', emailVerified: true, priceSheetStatus: 'NO_PRICE_NEEDED', noPriceNeeded: true }
  ];

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { isSuperAdmin: true },
    client: makeMockClient(suppliers),
    onToast() {}
  });

  // Verify DOM order: page-size bar comes BEFORE search bar, which comes BEFORE accordion, which comes BEFORE cards
  const surfaceChildren = Array.from(host.querySelector('.tt-ol-surface').children);
  const idxGrid = surfaceChildren.findIndex((c) => c.matches('[data-sup-6grid="2x3"]'));
  const idxMeta = surfaceChildren.findIndex((c) => c.classList.contains('tt-sup-dir-meta-row'));
  const idxFilter = surfaceChildren.findIndex((c) => c.classList.contains('tt-sup-filter-slot'));
  const idxSync = surfaceChildren.findIndex((c) => c.classList.contains('tt-sup-sync-host'));
  const idxBody = surfaceChildren.findIndex((c) => c.classList.contains('tt-sup-body-slot'));
  assert.ok(idxGrid < idxMeta && idxMeta < idxFilter && idxFilter < idxSync && idxSync < idxBody, 'Layout order must match IMG_10');

  // Search input placeholder & live filtering
  const searchInp = host.querySelector('[data-sup-search-input="1"]');
  assert.ok(searchInp);
  assert.equal(searchInp.placeholder, 'Tìm tên, mã NCC, địa điểm...');
  searchInp.value = 'Furama';
  searchInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.equal(host.querySelectorAll('.tt-sup-card').length, 1);
  assert.equal(host.querySelector('.tt-sup-card').getAttribute('data-short-code'), 'KS002');

  // Clear search & test collapsible Bộ lọc panel
  searchInp.value = '';
  searchInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.equal(host.querySelectorAll('.tt-sup-card').length, 3);

  const filterBtn = host.querySelector('[data-sup-action="toggle-filter-panel"]');
  const filterPanel = host.querySelector('[data-sup-filter-panel="1"]');
  assert.ok(filterBtn && filterPanel);
  assert.equal(filterPanel.hidden, true, 'Filter panel must be collapsed by default');
  assert.equal(filterBtn.getAttribute('aria-expanded'), 'false');

  filterBtn.click();
  assert.equal(filterPanel.hidden, false, 'Clicking Bộ lọc must expand filter panel');
  assert.equal(filterBtn.getAttribute('aria-expanded'), 'true');

  handle.destroy();
}));

test('v6.10.4 [4/6] Accordion "Đồng bộ & kiểm tra": CLOSED by default, dynamic "X chờ rà" badge, ZERO auto-sync when opened', withDom(390, 844, async (win, doc) => {
  const { renderOpsSuppliersView, computeSupplierReviewPendingCount } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  const suppliers = [
    // Fully clean -> 0 pending
    { supplierCode: 'KS0001', shortSupplierCode: 'KS001', facilityId: 'f1', name: 'KS Hoàn Thiện', serviceType: 'hotel', region: 'Đà Nẵng', bookingEmail: 'ok@ks1.vn', emailVerified: true, priceSheetStatus: 'HAS_PRICE_SHEET', priceSheetUrl: 'https://sheets.timestravel.vn/1' },
    // Missing email + unpriced -> 1 pending
    { supplierCode: 'KS0002', shortSupplierCode: 'KS002', facilityId: 'f2', name: 'KS Thiếu Email', serviceType: 'hotel', region: 'Huế', bookingEmail: '', emailVerified: false, priceSheetStatus: 'NOT_PRICED_YET' },
    // Email unverified -> 1 pending
    { supplierCode: 'KS0003', shortSupplierCode: 'KS003', facilityId: 'f3', name: 'KS Chờ Xác Minh', serviceType: 'hotel', region: 'Hội An', bookingEmail: 'rsvn@ks3.vn', emailVerified: false, priceSheetStatus: 'HAS_PRICE_SHEET' }
  ];
  const ambQueue = [{ entryId: 'amb_1', name: 'Cơ sở Mơ Hồ A', region: 'Đà Nẵng' }];
  assert.equal(computeSupplierReviewPendingCount(suppliers, ambQueue), 3);

  const syncCalls = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { isSuperAdmin: true, staffRole: 'super_admin' },
    client: makeMockClient(suppliers, { ambiguousSyncQueue: ambQueue, syncCalls }),
    onToast() {}
  });

  const acc = host.querySelector('[data-supplier-sync-accordion="1"]');
  assert.ok(acc, 'Founder must see Đồng bộ & kiểm tra accordion');
  assert.equal(acc.tagName, 'DETAILS');
  assert.equal(acc.open, false, 'Accordion MUST be closed by default');
  assert.ok(acc.querySelector('.tt-sup-sync-title').textContent.trim() === 'Đồng bộ & kiểm tra');

  const badge = acc.querySelector('[data-sup-sync-pending-badge="1"]');
  assert.equal(badge.textContent.trim(), '3 chờ rà', 'Pending review badge must be dynamically computed (3 chờ rà, never hardcoded 329)');

  // All technical tools live inside accordion
  assert.ok(acc.querySelector('[data-sup-action="preview-code-mapping"]'));
  assert.ok(acc.querySelector('[data-sup-action="prefix-audit"]'));
  assert.ok(acc.querySelector('[data-supplier-4tab-sync="1"]'));
  assert.ok(acc.querySelector('[data-action="sync-supplier-emails-sheet"]'));
  assert.ok(acc.querySelector('[data-sup-mode="ambiguous"]'));

  // Open the accordion -> MUST NOT fire ANY sync/audit API automatically!
  acc.open = true;
  acc.dispatchEvent(new win.Event('toggle'));
  acc.querySelector('summary').click();
  await tick(40);
  assert.equal(syncCalls.length, 0, 'Opening Đồng bộ & kiểm tra MUST NEVER auto-call any sync/audit API');

  handle.destroy();
}));

test('v6.10.4 [5/6] Hard RBAC [7.1 A]: Sales, Pilot Persona Sales & CTV get === null for Đồng bộ & kiểm tra; Founder/Product/Manager/Accountant keep appropriate access', withDom(390, 844, async (win, doc) => {
  const { renderOpsSuppliersView, canSeeSupplierSyncTools } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const suppliers = makeSyntheticSuppliers(5);

  // Blocked roles: MUST NOT render accordion or any technical sync/audit node into DOM
  const hiddenActors = [
    { label: 'Real Sales', actor: { staffRole: 'sales', isSales: true, isSuperAdmin: false, isProduct: false, isManager: false } },
    { label: 'Pilot Persona Sales (even with isSuperAdmin)', actor: { isSuperAdmin: true, isPilotPersonaReadOnly: true, pilotPersonaActive: 'sales' } },
    { label: 'CTV', actor: { isCtv: true, role: 'ctv' } },
    { label: 'Pilot Persona CTV', actor: { isSuperAdmin: true, isPilotPersonaReadOnly: true, pilotPersonaActive: 'ctv' } }
  ];

  for (const { label, actor } of hiddenActors) {
    assert.equal(canSeeSupplierSyncTools(actor), false, `${label}: canSeeSupplierSyncTools must be false`);
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const handle = await renderOpsSuppliersView(host, {
      doc,
      actor,
      client: makeMockClient(suppliers),
      onToast() {}
    });

    assert.equal(host.querySelector('[data-supplier-sync-accordion="1"]'), null, `${label}: accordion MUST be null in DOM`);
    assert.equal(host.querySelector('[data-supplier-4tab-sync="1"]'), null, `${label}: 4-tab sync panel MUST be null in DOM`);
    assert.equal(host.querySelector('[data-supplier-prefix-audit="1"]'), null, `${label}: prefix audit MUST be null in DOM`);
    assert.equal(host.querySelector('[data-sup-action="preview-code-mapping"]'), null, `${label}: preview-code-mapping MUST be null in DOM`);
    assert.equal(host.querySelector('[data-sup-action="prefix-audit"]'), null, `${label}: prefix-audit MUST be null in DOM`);
    assert.equal(host.querySelector('[data-sup-action="sync-4tab-sheet"]'), null, `${label}: sync-4tab-sheet MUST be null in DOM`);
    assert.equal(host.querySelector('[data-action="sync-supplier-emails-sheet"]'), null, `${label}: sync-supplier-emails-sheet MUST be null in DOM`);
    assert.equal(host.querySelector('[data-sup-action="create"]'), null, `${label}: + Tạo NCC MUST be null in DOM`);
    handle.destroy();
  }

  // Authorized roles: accordion rendered (closed by default); write buttons follow strict RBAC
  const allowedActors = [
    { label: 'Founder', actor: { isSuperAdmin: true, staffRole: 'super_admin' }, expectCreate: true, expectSync4Enabled: true },
    { label: 'Product', actor: { isProduct: true, staffRole: 'product' }, expectCreate: true, expectSync4Enabled: true },
    { label: 'Manager', actor: { isManager: true, staffRole: 'manager' }, expectCreate: false, expectSync4Enabled: false },
    { label: 'Accountant', actor: { isAccountant: true, staffRole: 'accountant' }, expectCreate: false, expectSync4Enabled: false },
    { label: 'RO Founder Persona', actor: { isSuperAdmin: true, isPilotPersonaReadOnly: true, pilotPersonaActive: 'founder' }, expectCreate: false, expectSync4Enabled: false }
  ];

  for (const { label, actor, expectCreate, expectSync4Enabled } of allowedActors) {
    assert.equal(canSeeSupplierSyncTools(actor), true, `${label}: canSeeSupplierSyncTools must be true`);
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const handle = await renderOpsSuppliersView(host, {
      doc,
      actor,
      client: makeMockClient(suppliers),
      onToast() {}
    });

    const acc = host.querySelector('[data-supplier-sync-accordion="1"]');
    assert.ok(acc, `${label}: must see Đồng bộ & kiểm tra accordion`);
    assert.equal(acc.open, false, `${label}: accordion must default to closed`);
    assert.equal(Boolean(host.querySelector('[data-sup-action="create"]')), expectCreate, `${label}: + Tạo NCC visibility`);
    const sync4Btn = acc.querySelector('[data-sup-action="sync-4tab-sheet"]');
    assert.ok(sync4Btn);
    assert.equal(sync4Btn.disabled, !expectSync4Enabled, `${label}: sync-4tab-sheet disabled state`);
    handle.destroy();
  }
}));

test('v6.10.4 [6/6] Hygiene: Zero mockup demo data (KS-MẪU01..04), Zero Unicode Emoji & Zero External CDN', () => {
  const supSrc = read('src/views/ops/OpsSuppliersView.js');
  const testSrc = read('tests/v6104_suppliers_mobile.test.cjs');

  for (const forbidden of ['KS-MẪU', 'Khách sạn mẫu', 'Resort mẫu', 'MẪU GIAO DIỆN', 'DỮ LIỆU DANH SÁCH MINH HỌA', '329 chờ rà']) {
    assert.equal(supSrc.includes(forbidden), false, `OpsSuppliersView.js must NOT contain mockup/hardcoded string: ${forbidden}`);
  }

  for (const [label, src] of [
    ['src/views/ops/OpsSuppliersView.js', supSrc],
    ['tests/v6104_suppliers_mobile.test.cjs', testSrc]
  ]) {
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${label}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${label}`);
  }
});
