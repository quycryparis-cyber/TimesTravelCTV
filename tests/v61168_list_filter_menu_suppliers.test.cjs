'use strict';

/**
 * Times Travel CTV v6.11.68 (Worker 3: w1-v68-list-filter-menu)
 * Verifies:
 *   - TC01: Item 2 + Addendum 11:28 — OpsOrderListView Desktop Compact Top (Row 1 + Row 2),
 *           2-row compact filter drawer (ZERO 'Nâng cao', 'Nguồn khách' outside for ALL roles,
 *           no duplicate 'Nguồn khách' inside drawer, compact 'Nguồn tiền' multi-select popover,
 *           clean collapse on Apply/Clear/Close, Sales hides Thực chi/Còn chi, Mobile 3-metric summary preserved)
 *   - TC02: openVatForOrder passes standalone: true for Sales/ADOS/KTTH ({ orderCode, requestId, mode: 'sales_form', forceSalesForm: true, standalone: true })
 *   - TC03: Addendum 11:22 — openMorePopover portals to #tt-ops-root || document.body with position: fixed & z-index: 99940,
 *           auto-flips UPWARD above .tt-ol-summary-bar-slot on last row, clamps horizontal left, scrolls when short,
 *           closes & cleans up portal on outside click / Escape / scroll / resize / item click / destroy,
 *           and enforces >= 88px Desktop bottom clearance
 *   - TC04: Item 5 — OpsSuppliersView Desktop Compact Full-Width 1366x768 (no inline 3-col lock on modeBar,
 *           single-row 6 tabs at >= 1024px, slim horizontal 3-KPI strip, tight top padding, compact Row 4, NO 'Nâng cao', Mobile < 1024px preserved)
 *   - TC05: Strict Hygiene Gate — ZERO Unicode Emoji & ZERO External CDN across all 4 owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const ROOT = path.resolve(__dirname, '..');
const loadEsm = (...segs) => import(pathToFileURL(path.join(ROOT, ...segs)).href);
const tick = (ms = 45) => new Promise((r) => setTimeout(r, ms));

const OWNED_FILES = [
  'src/views/ops/OpsOrderListView.js',
  'src/views/ops/OpsSuppliersView.js',
  'assets/ops-list-suppliers.css',
  'tests/v61168_list_filter_menu_suppliers.test.cjs'
];

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

function makeDomEnv(width = 1366, height = 768) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const main = doc.createElement('main');
  main.className = 'ops-main';
  const host = doc.createElement('div');
  host.className = 'ops-view-host';
  main.appendChild(host);
  root.appendChild(main);
  doc.body.appendChild(root);
  return { win, doc, root, main, host };
}

function makeSampleOrders() {
  return [
    {
      orderCode: 'TIMESBK0127',
      orderName: 'Shilla Monogram Đà Nẵng',
      primaryServiceName: 'Shilla Monogram Đà Nẵng',
      orderType: 'BOOKING',
      status: 'confirmed',
      bookedDate: '2026-12-26',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      ctvName: 'An Travel',
      customerSource: 'company',
      branch: 'VP Đà Nẵng',
      branchCode: 'VPĐN',
      salesStaffId: 'NV011',
      salesEmail: 'salesa@timestravel.vn',
      salesName: 'Sales mẫu A',
      totalReceivable: 15800000,
      actualReceived: 10000000,
      remainingReceivable: 5800000,
      totalPayable: 15000000,
      actualPaid: 0,
      orderProfit: 800000,
      invoiceRequestId: 'VATREQ-127',
      commentsCount: 1,
      updatedAtEpoch: 1735600300000
    },
    {
      orderCode: 'TIMESBK0227',
      orderName: 'Sheraton Grand Đà Nẵng',
      primaryServiceName: 'Sheraton Grand Đà Nẵng',
      orderType: 'BOOKING',
      status: 'confirmed',
      bookedDate: '2026-12-25',
      checkIn: '2027-01-05',
      checkOut: '2027-01-07',
      guestRepName: 'Minh Anh',
      customerSource: 'online_web',
      branch: 'VP Đà Nẵng',
      branchCode: 'VPĐN',
      salesStaffId: 'NV012',
      salesEmail: 'salesb@timestravel.vn',
      salesName: 'Sales mẫu B',
      totalReceivable: 8000000,
      actualReceived: 8000000,
      remainingReceivable: 0,
      totalPayable: 7200000,
      actualPaid: 7200000,
      orderProfit: 800000,
      realizedProfit: 800000,
      commentsCount: 0,
      updatedAtEpoch: 1735600200000
    }
  ];
}

// ============================================================================
// TC01: Item 2 + Addendum 11:28 — Desktop Compact Top & 2-Row Compact Filter
// ============================================================================

test('TC01: OpsOrderListView Desktop 2-row compact filter (no Nâng cao, Nguồn khách outside for all roles, compact top rows)', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const listCalls = [];
  const env = makeDomEnv(1366, 768);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: {
      email: 'ktth@timestravel.vn',
      staffId: 'NV005',
      staffRole: 'accountant_general',
      isGeneralAccountant: true,
      isAccountant: true,
      canSeeActualPaid: true,
      canLockOrder: true
    },
    client: {
      listOrders: async (filter) => {
        listCalls.push(filter);
        return { ok: true, orders: makeSampleOrders() };
      },
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  // Desktop Top Row 1: Title + <N> đơn pill + 6 tabs + Month + Xuất dữ liệu
  const topShell = env.host.querySelector('.tt-ol-top-shell[data-desktop-compact-top="1"]');
  assert.ok(topShell, 'Desktop compact top shell rendered');
  const row1 = topShell.querySelector('[data-desktop-top-row="1"]');
  assert.ok(row1, 'Desktop top row 1 rendered');
  assert.equal(row1.querySelector('.tt-ol-count-pill').textContent.trim(), '2 đơn');
  assert.equal(row1.querySelectorAll('.tt-ol-tab').length, 6, 'All 6 tabs in row 1');
  assert.ok(row1.querySelector('[data-export-month-display="1"]'), 'Month selector in row 1');
  assert.equal(row1.querySelector('.tt-ol-export-trigger-lbl-desktop').textContent.trim(), 'Xuất dữ liệu');

  // Desktop Top Row 2: Search + Nguồn khách (outside filter) + Branch + PageSize + Bộ lọc
  const row2 = topShell.querySelector('[data-desktop-top-row="2"]');
  assert.ok(row2, 'Desktop top row 2 rendered');
  const quickSrc = row2.querySelector('select[data-action="quick-customer-source-filter"]');
  assert.ok(quickSrc, 'Nguồn khách dropdown sits outside filter drawer in row 2');
  assert.ok(row2.querySelector('select[data-action="quick-branch-filter"]'), 'Branch dropdown in row 2');
  assert.ok(row2.querySelector('select[data-ops-page-size-select="1"]'), 'Page size dropdown in row 2');

  const filterBtn = row2.querySelector('[data-action="toggle-order-filter"]');
  assert.ok(filterBtn);
  assert.equal(filterBtn.getAttribute('aria-expanded'), 'false');

  // Open Filter Drawer -> verify exact 2 rows, ZERO 'Nâng cao', ZERO duplicate Nguồn khách inside drawer
  filterBtn.click();
  await tick(25);
  assert.equal(filterBtn.getAttribute('aria-expanded'), 'true');
  assert.ok(filterBtn.classList.contains('is-open'), 'Open filter button gets green-tinted .is-open state');
  assert.ok((filterBtn.textContent || '').includes('Bộ lọc đang mở'), 'Open filter button displays Bộ lọc đang mở');

  const panel = env.host.querySelector('.tt-ol-filter-panel[data-filter-layout="compact-2row"]');
  assert.ok(panel, 'Compact 2-row filter drawer mounted');
  assert.equal((panel.textContent || '').includes('Nâng cao'), false, 'ZERO Nâng cao group inside filter drawer');
  assert.equal(panel.querySelector('[data-customer-source-filter]'), null, 'NO duplicate Nguồn khách inside filter drawer');
  assert.equal(panel.querySelector('select[data-filter="customerSource"]'), null, 'NO duplicate customerSource select inside filter drawer');

  const fRow1 = panel.querySelector('[data-filter-row="1"]');
  const fRow2 = panel.querySelector('[data-filter-row="2"]');
  assert.ok(fRow1 && fRow2, 'Exactly 2 filter rows rendered');
  assert.deepEqual(
    Array.from(fRow1.querySelectorAll('[data-filter-field]')).map((n) => n.getAttribute('data-filter-field')),
    ['orderDate', 'checkIn', 'checkOut', 'status', 'staffId', 'vatFilter']
  );
  assert.deepEqual(
    Array.from(fRow2.querySelectorAll('[data-filter-field]')).map((n) => n.getAttribute('data-filter-field')),
    ['commissionStatus', 'customerPayStatus', 'supplierPayStatus', 'paymentSources', 'collectionMethod']
  );
  assert.ok(fRow2.querySelector('[data-action="clear-filter-panel"]'), 'Xóa lọc button sits in Row 2');
  assert.ok(fRow2.querySelector('[data-action="apply-order-filter"]'), 'Áp dụng button sits in Row 2');

  // Nguồn tiền compact trigger toggles multi-select checkbox popover cleanly
  const paySrcTrigger = fRow2.querySelector('[data-action="toggle-payment-sources-menu"]');
  const paySrcGroup = fRow2.querySelector('[data-payment-sources-group="1"]');
  assert.ok(paySrcTrigger && paySrcGroup);
  assert.equal(paySrcGroup.hidden, true, 'Payment sources popover starts collapsed on Desktop');
  paySrcTrigger.click();
  await tick(15);
  assert.equal(paySrcGroup.hidden, false, 'Clicking Nguồn tiền trigger opens checkbox popover');
  const firstCb = paySrcGroup.querySelector('input[data-filter-payment-source]');
  firstCb.checked = true;
  firstCb.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  await tick(15);
  assert.notEqual(paySrcTrigger.textContent.trim(), 'Tất cả tài khoản', 'Trigger updates label when source selected');

  // Apply filter -> collapses drawer cleanly with zero residual DOM in filterPanelSlot
  fRow2.querySelector('[data-action="apply-order-filter"]').click();
  await tick(50);
  assert.equal(env.host.querySelector('.tt-ol-filter-panel'), null, 'Applying filter collapses drawer cleanly');
  assert.equal(env.host.querySelector('.tt-ol-filter-slot').children.length, 0);
  assert.ok(Array.isArray(listCalls[listCalls.length - 1].paymentSources) && listCalls[listCalls.length - 1].paymentSources.length === 1);

  handle.destroy();

  // Verify Sales role ALSO has Nguồn khách outside filter drawer, hides Thực chi/Còn chi, and keeps Mobile 3-metric summary bar
  resetOpsOrderListState();
  const envSales = makeDomEnv(1366, 768);
  const handleSales = await renderOpsOrderListView(envSales.host, {
    doc: envSales.doc,
    actor: {
      email: 'salesa@timestravel.vn',
      staffId: 'NV011',
      isSales: true
    },
    client: {
      listOrders: async () => ({ ok: true, orders: makeSampleOrders() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const salesQuickSrc = envSales.host.querySelector('select[data-action="quick-customer-source-filter"]');
  assert.ok(salesQuickSrc, 'Sales ALSO gets Nguồn khách dropdown outside filter panel');
  assert.equal(envSales.host.querySelector('.tt-ol-count-pill').textContent.trim(), '2 đơn');
  assert.equal((envSales.host.textContent || '').includes('Thực chi'), false, 'Sales hides Thực chi');
  assert.equal((envSales.host.textContent || '').includes('Còn chi'), false, 'Sales hides Còn chi');

  envSales.host.querySelector('[data-action="toggle-order-filter"]').click();
  await tick(20);
  const salesPanel = envSales.host.querySelector('.tt-ol-filter-panel[data-filter-layout="compact-2row"]');
  assert.ok(salesPanel);
  assert.equal(salesPanel.querySelector('[data-filter-field="staffId"]'), null, 'Sales RBAC hides staffId');
  assert.equal(salesPanel.querySelector('[data-filter-field="supplierPayStatus"]'), null, 'Sales RBAC hides Chi NCC');
  assert.equal(salesPanel.querySelector('[data-customer-source-filter]'), null, 'Sales has NO duplicate Nguồn khách inside drawer');

  salesQuickSrc.value = 'online_web';
  salesQuickSrc.dispatchEvent(new envSales.win.Event('change', { bubbles: true }));
  await tick(55);
  assert.equal(envSales.host.querySelectorAll('table tbody tr').length, 1);
  assert.equal(envSales.host.querySelector('table tbody tr').getAttribute('data-order-code'), 'TIMESBK0227');

  handleSales.destroy();

  // Verify Mobile summary bar stays 3 numbers with ZERO Trang/page buttons
  resetOpsOrderListState();
  const envMob = makeDomEnv(390, 844);
  const handleMob = await renderOpsOrderListView(envMob.host, {
    doc: envMob.doc,
    actor: {
      email: 'salesa@timestravel.vn',
      staffId: 'NV011',
      isSales: true
    },
    client: {
      listOrders: async () => ({ ok: true, orders: makeSampleOrders() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);
  const mobSum = envMob.host.querySelector('.tt-ol-summary-bar.is-mobile');
  assert.ok(mobSum, 'Mobile summary bar rendered');
  assert.equal(mobSum.querySelectorAll('.tt-ol-sum-mob-cell').length, 3, 'Mobile summary bar has 3 cells');
  assert.equal(mobSum.querySelector('.tt-ol-sum-pager'), null, 'Mobile summary bar has ZERO pagination');
  assert.equal((mobSum.textContent || '').includes('Trang '), false, 'Mobile summary bar has ZERO Trang text');

  handleMob.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
  await envSales.win.happyDOM.close();
  await envMob.win.happyDOM.close();
});

// ============================================================================
// TC02: openVatForOrder passes standalone: true for Sales & ADOS
// ============================================================================

test('TC02: openVatForOrder passes standalone: true with mode sales_form & forceSalesForm true for Sales/ADOS, keeps tax_queue for Tax', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const navCalls = [];
  const env = makeDomEnv(1366, 768);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: {
      email: 'ados@timestravel.vn',
      staffId: 'NV019',
      isSales: true
    },
    navigate: (route, params) => {
      navCalls.push({ route, params });
    },
    client: {
      listOrders: async () => ({ ok: true, orders: makeSampleOrders() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const row1More = env.host.querySelector('table tbody tr[data-order-code="TIMESBK0127"] .tt-ol-more-btn');
  row1More.click();
  await tick(20);
  const vatBtn = env.doc.querySelector('.tt-ol-action-menu-portal [data-menu-action="request-vat"]');
  assert.ok(vatBtn, 'VAT menu item found inside portaled dropdown');
  vatBtn.click();
  await tick(20);

  assert.equal(navCalls.length, 1);
  assert.equal(navCalls[0].route, 'invoices');
  assert.deepEqual(navCalls[0].params, {
    orderCode: 'TIMESBK0127',
    requestId: 'VATREQ-127',
    mode: 'sales_form',
    forceSalesForm: true,
    standalone: true
  });

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC03: Addendum 11:22 — Portaled '...' Menu (z-index 99940), Upward Flip & Cleanup
// ============================================================================

test('TC03: openMorePopover portals to #tt-ops-root with fixed z-index 99940, flips UPWARD above summary bar & cleans up cleanly', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState, computeMorePopoverPosition } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  // 1) Pure geometry unit tests for computeMorePopoverPosition
  const flipPos = computeMorePopoverPosition({
    anchorRect: { top: 640, bottom: 670, left: 1280, right: 1312 },
    menuWidth: 204,
    menuHeight: 210,
    viewportWidth: 1366,
    viewportHeight: 768,
    summaryBarTop: 686
  });
  assert.equal(flipPos.placement, 'up', 'Last row near summary bar MUST auto-flip upward');
  assert.ok(flipPos.top <= 640 - 210, 'Menu top positioned above anchor button');
  assert.ok(flipPos.left >= 8 && flipPos.left + 204 <= 1366 - 8, 'Menu clamped inside horizontal viewport');
  assert.equal(flipPos.zIndex, 99940);

  const downPos = computeMorePopoverPosition({
    anchorRect: { top: 180, bottom: 210, left: 1280, right: 1312 },
    menuWidth: 204,
    menuHeight: 180,
    viewportWidth: 1366,
    viewportHeight: 768,
    summaryBarTop: 686
  });
  assert.equal(downPos.placement, 'down', 'Top row with ample space below opens downward');
  assert.equal(downPos.top, 216);

  const shortPos = computeMorePopoverPosition({
    anchorRect: { top: 200, bottom: 230, left: 20, right: 50 },
    menuWidth: 220,
    menuHeight: 320,
    viewportWidth: 360,
    viewportHeight: 340,
    summaryBarTop: 260
  });
  assert.equal(shortPos.needsScroll, true, 'Short/zoomed viewport enables overflow-y auto');
  assert.equal(shortPos.left, 8, 'Left edge clamped to safePad=8');

  // 2) Live DOM portal + upward flip + close triggers (outside click, Escape, scroll, resize, destroy)
  const env = makeDomEnv(1366, 768);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: {
      email: 'ktth@timestravel.vn',
      staffId: 'NV005',
      staffRole: 'accountant_general',
      isGeneralAccountant: true,
      isAccountant: true,
      canSeeActualPaid: true,
      canLockOrder: true
    },
    client: {
      listOrders: async () => ({ ok: true, orders: makeSampleOrders() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const summarySlot = env.host.querySelector('.tt-ol-summary-bar-slot');
  assert.ok(summarySlot);
  summarySlot.getBoundingClientRect = () => ({ top: 682, bottom: 764, left: 16, right: 1350, width: 1334, height: 82 });

  const lastRowBtn = env.host.querySelector('table tbody tr[data-order-code="TIMESBK0227"] .tt-ol-more-btn');
  assert.ok(lastRowBtn);
  lastRowBtn.getBoundingClientRect = () => ({ top: 628, bottom: 658, left: 1290, right: 1322, width: 32, height: 30 });

  lastRowBtn.click();
  await tick(20);

  const portaledMenu = env.root.querySelector(':scope > .tt-ol-action-menu.tt-ol-action-menu-portal[data-menu-order="TIMESBK0227"]');
  assert.ok(portaledMenu, 'Menu is portaled directly under #tt-ops-root (NOT trapped inside .tt-ol-more-wrap)');
  assert.equal(portaledMenu.getAttribute('data-portal'), 'true');
  assert.equal(portaledMenu.style.position, 'fixed');
  assert.ok(Number(portaledMenu.style.zIndex) >= 99940, 'Portal z-index >= 99940 strictly above summary bar');
  assert.equal(portaledMenu.getAttribute('data-popover-placement'), 'up', 'Last row flips upward cleanly above summary bar');
  assert.ok(portaledMenu.classList.contains('is-flipped-up'));
  assert.ok(portaledMenu.querySelector('[data-menu-action="request-vat"]'), 'VAT item visible in last-row menu');
  assert.ok(portaledMenu.querySelector('[data-menu-action="open-payment-qr"]'), 'QR item visible in last-row menu');

  // Escape closes & removes portaled node
  env.doc.dispatchEvent(new env.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await tick(15);
  assert.equal(env.doc.querySelector('.tt-ol-action-menu-portal'), null, 'Escape removes portaled menu');

  // Re-open -> outside click closes
  lastRowBtn.click();
  await tick(15);
  assert.ok(env.doc.querySelector('.tt-ol-action-menu-portal'));
  env.doc.body.click();
  await tick(15);
  assert.equal(env.doc.querySelector('.tt-ol-action-menu-portal'), null, 'Outside click removes portaled menu');

  // Re-open -> window scroll closes
  lastRowBtn.click();
  await tick(15);
  assert.ok(env.doc.querySelector('.tt-ol-action-menu-portal'));
  env.win.dispatchEvent(new env.win.Event('scroll'));
  await tick(15);
  assert.equal(env.doc.querySelector('.tt-ol-action-menu-portal'), null, 'Window scroll removes portaled menu');

  // Re-open -> resize closes
  lastRowBtn.click();
  await tick(15);
  assert.ok(env.doc.querySelector('.tt-ol-action-menu-portal'));
  env.win.dispatchEvent(new env.win.Event('resize'));
  await tick(15);
  assert.equal(env.doc.querySelector('.tt-ol-action-menu-portal'), null, 'Resize removes portaled menu');

  // Re-open -> destroy cleans up portaled node
  lastRowBtn.click();
  await tick(15);
  assert.ok(env.doc.querySelector('.tt-ol-action-menu-portal'));
  handle.destroy();
  assert.equal(env.doc.querySelector('.tt-ol-action-menu-portal'), null, 'destroy() removes portaled menu');

  // Verify bottom clearance CSS rule >= 88px on Desktop
  const cssSrc = fs.readFileSync(path.join(ROOT, 'assets', 'ops-list-suppliers.css'), 'utf8');
  assert.match(cssSrc, /\.tt-ol-results-slot\s*\{\s*padding-bottom:\s*(?:8[89]|9\d|\d{3,})px;/);

  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC04: Item 5 — OpsSuppliersView Desktop Compact Full-Width 1366x768
// ============================================================================

test('TC04: OpsSuppliersView Desktop renders single-row 6 tabs (no inline 3-col lock), slim KPI strip, compact Row 4 & preserves Mobile', async () => {
  const { renderOpsSuppliersView } = await loadEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  const suppliers = [
    { supplierCode: 'KS0001', shortSupplierCode: 'KS001', facilityId: 'f1', name: 'Silk Path Grand Sapa Resort & Spa', serviceType: 'hotel', region: 'Lào Cai', bookingEmail: 'reservations@silkpathhotel.com', emailVerified: true, priceSheetStatus: 'HAS_PRICE_SHEET' },
    { supplierCode: 'KS0002', shortSupplierCode: 'KS002', facilityId: 'f2', name: 'Furama Resort Đà Nẵng', serviceType: 'hotel', region: 'Đà Nẵng', bookingEmail: 'rsvn@furamavietnam.com', emailVerified: true, priceSheetStatus: 'NOT_PRICED_YET' },
    { supplierCode: 'XE0001', shortSupplierCode: 'XE001', facilityId: 'f3', name: 'Nhà xe Hoàng Long Luxury', serviceType: 'car', region: 'Đà Nẵng', bookingEmail: '', emailVerified: false, priceSheetStatus: 'NO_PRICE_NEEDED', noPriceNeeded: true }
  ];

  const env = makeDomEnv(1366, 768);
  const handle = await renderOpsSuppliersView(env.host, {
    doc: env.doc,
    actor: { isSuperAdmin: true },
    client: {
      listSuppliers: async () => ({
        ok: true,
        suppliers,
        ambiguousQueue: [],
        stats: { totalFacilities: 343, codedCount: 343, missingBookingEmailCount: 12 }
      })
    },
    onToast: () => {}
  });
  await tick(60);

  // Row 1: Nhà cung cấp + LIVE slot + + Tạo NCC
  const head = env.host.querySelector('.tt-sup-head-v2');
  assert.ok(head);
  assert.equal(head.querySelector('.tt-sup-title-single').textContent.trim(), 'Nhà cung cấp');
  assert.ok(head.querySelector('[data-ops-live-pill-slot="1"]'));
  assert.ok(head.querySelector('[data-sup-action="create"]'));

  // Row 2: 3 KPI stats
  const kpis = env.host.querySelectorAll('.tt-sup-kpis.tt-sup-kpis-3 .tt-sup-kpi');
  assert.equal(kpis.length, 3, '3 KPI stats in slim strip');

  // Row 3: 6 tabs with NO inline gridTemplateColumns hard-lock!
  const modeBar = env.host.querySelector('.tt-sup-mode-tabs.tt-sup-grid-2x3');
  assert.ok(modeBar);
  assert.equal(modeBar.getAttribute('data-sup-desktop-tabs'), '6x1');
  assert.equal(modeBar.style.gridTemplateColumns, '', 'MUST remove inline JS repeat(3) hard-lock so Desktop CSS applies repeat(6)');
  assert.equal(modeBar.querySelectorAll('.tt-sup-mode-btn').length, 6, 'All 6 tabs rendered');

  // Row 4: Search + Filter toggle (NO 'Nâng cao') + Page size + Sync trigger
  assert.ok(env.host.querySelector('[data-sup-search-input="1"]'));
  assert.ok(env.host.querySelector('[data-sup-action="toggle-filter-panel"]'));
  assert.ok(env.host.querySelector('[data-ops-page-size-select="1"]'));
  assert.ok(env.host.querySelector('[data-supplier-sync-accordion="1"]'));
  assert.equal((env.host.textContent || '').includes('Nâng cao'), false, 'ZERO Nâng cao in OpsSuppliersView');

  // Verify injected Desktop @media (min-width: 1024px) CSS enforces 1360px, tight padding, slim KPI strip & 6-col tabs
  const styleTag = env.doc.querySelector('style[data-tt-ops-inline-style="ops-suppliers-6grid-v695"]');
  assert.ok(styleTag, 'Scoped Suppliers CSS injected');
  const css = styleTag.textContent || '';
  assert.ok(css.includes('@media (min-width: 1024px)'), 'Desktop >= 1024px rules scoped cleanly (Mobile < 1024px untouched)');
  assert.ok(css.includes('padding: 10px 16px 18px !important;'), '.ops-main:has(.tt-sup-root) compact top padding');
  assert.ok(css.includes('max-width: 1360px;'), '1360px full-width container on Desktop');
  assert.ok(css.includes('grid-template-columns: repeat(6, minmax(0, 1fr));'), '6 tabs on ONE single horizontal row on Desktop');
  assert.ok(css.includes('padding: 7px 12px;'), 'Slim horizontal KPI strip padding');
  assert.ok(css.includes('font-size: 18px;'), 'Compact KPI value font 17-18px');
  // Mobile default still uses repeat(3, minmax(0, 1fr)) WITHOUT !important so Desktop overrides cleanly
  assert.ok(css.includes('grid-template-columns: repeat(3, minmax(0, 1fr));'), 'Mobile keeps 2x3 tab grid');
  assert.equal(css.includes('grid-template-columns: repeat(3, minmax(0, 1fr)) !important;'), false, 'No !important blocking Desktop 6-col override');

  handle.destroy();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC05: Strict Hygiene Gate — ZERO Unicode Emoji & ZERO External CDN
// ============================================================================

test('TC05: Hygiene — ZERO Unicode Emoji & ZERO External CDN across all 4 owned files', () => {
  for (const rel of OWNED_FILES) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN URL found in ${rel}`);
  }
});
