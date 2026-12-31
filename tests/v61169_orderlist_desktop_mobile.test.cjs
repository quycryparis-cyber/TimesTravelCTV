'use strict';

/**
 * Times Travel CTV v6.11.69 (Worker 2: w1-v69-orderlist-ui)
 * Verifies:
 *   - TC01: Desktop 1366x768 18px title specificity fix & zero-clip 6 tabs + Month + Xuất dữ liệu + reload + Tạo đơn
 *   - TC02: Mobile (< 1024px / 390px) hides h1.tt-ol-title ("Danh sách đơn hàng") & hides outside quickSourceSel,
 *           keeping <N> đơn + • LIVE + reload + Tạo đơn on one row and preserving green source pill on order cards
 *   - TC03: Mobile (< 1024px / 390px) Filter Sheet 2-col balanced grid + full-width Nguồn tiền (2x2) +
 *           full-width green Nguồn khách dropdown inside panel + full-width Xóa lọc / Hủy / burgundy Áp dụng footer (ZERO Nâng cao)
 *   - TC04: Sales & non-Tax Đã thu Payer Name UI ("Người chuyển: <name>") on both Desktop receivable_stack and Mobile card
 *   - TC05: Order List '...' Menu "Xem mail / Phản hồi NCC" & "Gửi CODE cho khách" for Sales/ADOS/Founder/Manager/KTTH
 *           (hidden for KTTT/Tax), calling openSupplierReplyModal & openCustomerEmailModal in-place with 0 navigation
 *   - TC06: Strict Hygiene Gate — ZERO Unicode Emoji & ZERO External CDN across all 3 owned files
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
  'assets/ops-list-suppliers.css',
  'tests/v61169_orderlist_desktop_mobile.test.cjs'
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

function makeOrdersFixture() {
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
      primarySupplierCodeRef: 'HCN12345',
      supplierCodeRef: 'HCN12345',
      totalReceivable: 15800000,
      actualReceived: 10000000,
      remainingReceivable: 5800000,
      totalPayable: 15000000,
      actualPaid: 0,
      orderProfit: 800000,
      payerNamesLabel: 'NGUYỄN VĂN A',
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
      actualReceived: 4000000,
      remainingReceivable: 4000000,
      totalPayable: 7200000,
      actualPaid: 0,
      orderProfit: 800000,
      payerEntityDisplay: 'CTY TNHH DU LỊCH B',
      commentsCount: 0,
      updatedAtEpoch: 1735600200000
    },
    {
      orderCode: 'TIMESBK0327',
      orderName: 'Furama Resort Đà Nẵng',
      primaryServiceName: 'Furama Resort Đà Nẵng',
      orderType: 'BOOKING',
      status: 'confirmed',
      bookedDate: '2026-12-24',
      checkIn: '2027-01-10',
      checkOut: '2027-01-12',
      guestRepName: 'Trần Bình',
      customerSource: 'tiktok',
      branch: 'Hà Nội',
      branchCode: 'VPHN',
      salesStaffId: 'NV011',
      salesEmail: 'salesa@timestravel.vn',
      salesName: 'Sales mẫu A',
      totalReceivable: 6000000,
      actualReceived: 0,
      remainingReceivable: 6000000,
      totalPayable: 5400000,
      actualPaid: 0,
      orderProfit: 600000,
      payerNamesLabel: 'KHÔNG HIỆN KHI ĐÃ THU = 0',
      commentsCount: 0,
      updatedAtEpoch: 1735600100000
    }
  ];
}

// ============================================================================
// TC01: Desktop 1366x768 — 18px title specificity fix & zero-clip 6 tabs
// ============================================================================

test('TC01: Desktop 1366x768 uses 18px title specificity & tightened Row 1 gaps/tabs so all 6 tabs + Month + Export fit without clipping', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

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
    renderLiveStatusPill: () => {
      const p = env.doc.createElement('span');
      p.className = 'ops-live-pill-btn';
      p.textContent = '\u2022 LIVE';
      return p;
    },
    onOpenDetailedOrder: () => {},
    client: {
      listOrders: async () => ({ ok: true, orders: makeOrdersFixture() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  // Verify injected style rules: NO stale 25px override on .tt-ops-ls-wrap.has-desktop-table .tt-ol-title
  const headerStyle = env.doc.getElementById('tt-ol-v6104-header-style');
  const compactStyle = env.doc.getElementById('tt-ol-v695-compact-style');
  assert.ok(headerStyle && compactStyle, 'Order list inline style tags injected');
  const headerCss = headerStyle.textContent || '';
  const compactCss = compactStyle.textContent || '';

  assert.equal(
    compactCss.includes('.tt-ops-ls-wrap.has-desktop-table .tt-ol-title{font-size:25px'),
    false,
    'Stale 25px high-specificity rule MUST be removed'
  );
  assert.ok(
    compactCss.includes('@media (min-width:1024px){.tt-ops-ls-wrap.has-desktop-table .tt-ol-title{font-size:18px;'),
    'Compact style enforces 18px title on Desktop >= 1024px'
  );
  assert.ok(
    headerCss.includes('.tt-ops-ls-wrap .tt-ol-top-row-1{display:flex;align-items:center;gap:6px;flex-wrap:nowrap;min-width:0;}'),
    'Row 1 gap tightened to 6px on Desktop'
  );
  assert.ok(
    headerCss.includes('.tt-ops-ls-wrap .tt-ol-tabs.tt-ol-tabs-grid-2x3 .tt-ol-tab{flex:0 0 auto;width:auto;min-height:32px;padding:6px 9px;border-radius:9px;font-size:12.5px;'),
    'Tab pills tightened to padding: 6px 9px and font-size: 12.5px'
  );

  // Verify all 6 tabs + Month + Xuất dữ liệu + reload + Tạo đơn rendered in Row 1
  const row1 = env.host.querySelector('[data-desktop-top-row="1"]');
  assert.ok(row1);
  const tabLabels = Array.from(row1.querySelectorAll('.tt-ol-tab')).map((b) => b.textContent.trim());
  assert.deepEqual(tabLabels, ['Tất cả', 'Booking', 'Dịch vụ lẻ', 'Tour', 'Yêu cầu CTV', 'Chờ gắn đơn']);
  assert.ok(row1.querySelector('[data-export-month-display="1"]'), 'Month selector in Row 1');
  assert.equal(row1.querySelector('.tt-ol-export-trigger-lbl-desktop').textContent.trim(), 'Xuất dữ liệu');
  assert.ok(row1.querySelector('.tt-ol-btn-reload'), 'Refresh button in Row 1');
  assert.ok(row1.querySelector('[data-action="open-create-order"]'), '+ Tạo đơn button in Row 1');

  // Desktop keeps outside Nguồn khách dropdown and 2-row compact filter drawer intact (no duplicate Nguồn khách inside)
  assert.ok(env.host.querySelector('[data-desktop-top-row="2"] select[data-action="quick-customer-source-filter"]'));
  env.host.querySelector('[data-action="toggle-order-filter"]').click();
  await tick(20);
  const deskPanel = env.host.querySelector('.tt-ol-filter-panel[data-filter-viewport="desktop"]');
  assert.ok(deskPanel, 'Desktop filter panel renders in desktop mode');
  assert.equal(deskPanel.querySelector('[data-mobile-customer-source-filter]'), null, 'Desktop filter drawer has NO mobile Nguồn khách duplicate');

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC02: Mobile (390x844) Header & Toolbar — matches 04-Mobile-bo-tieu-de-danh-sach.png
// ============================================================================

test('TC02: Mobile (< 1024px) hides h1.tt-ol-title & outside quickSourceSel, keeps <N> đơn + LIVE + reload + Tạo đơn + card source pill', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const env = makeDomEnv(390, 844);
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
    renderLiveStatusPill: () => {
      const p = env.doc.createElement('span');
      p.className = 'ops-live-pill-btn';
      p.textContent = '\u2022 LIVE';
      return p;
    },
    onOpenDetailedOrder: () => {},
    client: {
      listOrders: async () => ({ ok: true, orders: makeOrdersFixture() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  // Verify Mobile CSS hides h1.tt-ol-title and outside quickSourceSel in both injected styles and external stylesheet
  const headerCss = env.doc.getElementById('tt-ol-v6104-header-style')?.textContent || '';
  const compactCss = env.doc.getElementById('tt-ol-v695-compact-style')?.textContent || '';
  const extCss = fs.readFileSync(path.join(ROOT, 'assets', 'ops-list-suppliers.css'), 'utf8');

  assert.ok(
    headerCss.includes('@media (max-width:1023.98px){.tt-ops-ls-wrap .tt-ol-title,.tt-ops-ls-wrap.has-desktop-table .tt-ol-title{display:none !important;}'),
    'Injected header CSS hides h1.tt-ol-title on < 1024px'
  );
  assert.ok(
    headerCss.includes('.tt-ops-ls-wrap .tt-ol-source-quick-select{display:none !important;}'),
    'Injected header CSS hides outside quickSourceSel on < 1024px'
  );
  assert.ok(
    compactCss.includes('@media (max-width:1023.98px){.tt-ops-ls-wrap.has-desktop-table .tt-ol-title{display:none !important;}}'),
    'Compact CSS also hides h1.tt-ol-title on < 1024px'
  );
  assert.match(extCss, /@media \(max-width:\s*1023\.98px\)[\s\S]*?\.tt-ops-ls-wrap\.tt-ol-root \.tt-ol-title\s*\{\s*display:\s*none !important;/);
  assert.match(extCss, /@media \(max-width:\s*1023\.98px\)[\s\S]*?\.tt-ops-ls-wrap\.tt-ol-root \.tt-ol-source-quick-select\s*\{\s*display:\s*none !important;/);

  // Single-row Mobile header still contains <N> đơn pill, LIVE pill, reload & + Tạo đơn
  const head = env.host.querySelector('.tt-ol-head');
  assert.ok(head);
  assert.equal(head.querySelector('.tt-ol-count-pill').textContent.trim(), '3 đơn');
  assert.ok(head.querySelector('.tt-ol-live-pill-slot .ops-live-pill-btn'));
  assert.ok(head.querySelector('.tt-ol-btn-reload'));
  assert.ok(head.querySelector('[data-action="open-create-order"]'));

  // Green source pill on each order card is preserved
  const card1 = env.host.querySelector('.tt-ol-card[data-order-code="TIMESBK0127"]');
  assert.ok(card1);
  assert.equal(card1.querySelector('.tt-ol-src-pill').textContent.trim(), 'Nguồn công ty');

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC03: Mobile (390x844) Filter Sheet — matches 05-Bo-loc-mobile-2-cot.png
// ============================================================================

test('TC03: Mobile Filter Sheet renders 2-col balanced grid, 2x2 Nguồn tiền, inside green Nguồn khách & full-width footer fitting 390px', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const extCss = fs.readFileSync(path.join(ROOT, 'assets', 'ops-list-suppliers.css'), 'utf8');
  assert.equal(
    /\.tt-ops-ls-wrap\.tt-ol-root \.tt-ol-filter-panel\.is-v2 \.tt-ol-filter-grid-v2\s*\{\s*display:\s*grid;/.test(extCss),
    false,
    'Stale 2-column grid crushing row1/row2 on .tt-ol-filter-grid-v2 MUST be removed'
  );
  assert.equal(
    /\.tt-ol-field-sources\s*\{[^}]*order:\s*11;/.test(extCss),
    false,
    'Stale order: 11 on .tt-ol-field-sources MUST be removed'
  );
  assert.equal(
    /\.tt-ol-field-collection\s*\{[^}]*order:\s*10;/.test(extCss),
    false,
    'Stale order: 10 on .tt-ol-field-collection MUST be removed'
  );
  assert.match(extCss, /\.tt-ops-ls-wrap\.tt-ol-root \.tt-ol-filter-panel\.is-v2 \.tt-ol-filter-grid-v2\s*\{\s*display:\s*flex;\s*flex-direction:\s*column;/);
  assert.match(extCss, /\.tt-ops-ls-wrap\.tt-ol-root \.tt-ol-filter-panel\.is-v2 \.tt-ol-filter-apply-btn\s*\{[^}]*background:\s*#A3164B;/);

  const listCalls = [];
  const env = makeDomEnv(390, 844);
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
        return { ok: true, orders: makeOrdersFixture() };
      },
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  env.host.querySelector('[data-action="toggle-order-filter"]').click();
  await tick(25);

  const panel = env.host.querySelector('.tt-ol-filter-panel[data-filter-viewport="mobile"]');
  assert.ok(panel, 'Mobile filter panel rendered');
  assert.equal((panel.textContent || '').includes('Nâng cao'), false, 'ZERO Nâng cao inside Mobile filter panel');

  const grid = panel.querySelector('.tt-ol-filter-grid-v2');
  const row1 = grid.querySelector('[data-filter-row="1"]');
  const row2 = grid.querySelector('[data-filter-row="2"]');
  assert.ok(grid && row1 && row2);

  // Exact 10 fields (5 rows x 2 cols) matching 05-Bo-loc-mobile-2-cot.png
  assert.deepEqual(
    Array.from(row1.querySelectorAll('[data-filter-field]')).map((n) => n.getAttribute('data-filter-field')),
    [
      'orderDate', 'checkIn',
      'checkOut', 'status',
      'staffId', 'commissionStatus',
      'customerPayStatus', 'supplierPayStatus',
      'vatFilter', 'collectionMethod'
    ]
  );

  // Row 2 has full-width Nguồn tiền (4 checkboxes visible, NOT hidden) + full-width green Nguồn khách dropdown
  const paySrcGroup = row2.querySelector('[data-payment-sources-group="1"]');
  assert.ok(paySrcGroup);
  assert.equal(paySrcGroup.hidden, false, 'Mobile Nguồn tiền 2x2 checkboxes visible immediately');
  assert.equal(paySrcGroup.querySelectorAll('input[type="checkbox"]').length, 4, '4 Nguồn tiền checkboxes (2x2)');

  const mobSrcSel = row2.querySelector('select[data-mobile-customer-source-select="1"]');
  assert.ok(mobSrcSel, 'Mobile green Nguồn khách dropdown sits INSIDE filter sheet');
  assert.ok(mobSrcSel.classList.contains('tt-ol-mob-source-select'));
  assert.deepEqual(
    Array.from(mobSrcSel.options).map((o) => [o.value, o.textContent.trim()]),
    [
      ['', 'Tất cả'],
      ['company', 'Nguồn công ty'],
      ['personal', 'Nguồn cá nhân'],
      ['online_web', 'Nguồn online (từ Web)'],
      ['tiktok', 'Nguồn TikTok'],
      ['fanpage', 'Nguồn Fanpage'],
      ['zalo_oa', 'Nguồn Zalo OA']
    ]
  );

  // Footer (Xóa lọc | Hủy | Áp dụng) sits directly under grid (full width, not trapped inside 2-col grid)
  const actions = grid.querySelector(':scope > .tt-ol-filter-actions');
  assert.ok(actions, 'Footer actions sits as full-width bottom row directly inside .tt-ol-filter-grid-v2');
  assert.ok(actions.querySelector('[data-action="clear-filter-panel"]'), 'Xóa lọc button present');
  assert.ok(actions.querySelector('[data-action="cancel-order-filter"]'), 'Hủy button present');
  assert.ok(actions.querySelector('[data-action="apply-order-filter"]'), 'Áp dụng button present');

  // Selecting Nguồn khách inside Mobile filter sheet and clicking Áp dụng filters cleanly & syncs outside select
  mobSrcSel.value = 'online_web';
  actions.querySelector('[data-action="apply-order-filter"]').click();
  await tick(55);
  assert.equal(env.host.querySelector('.tt-ol-filter-panel'), null, 'Applying Mobile filter closes sheet');
  assert.equal(listCalls[listCalls.length - 1].customerSource, 'online_web');
  assert.equal(env.host.querySelector('select[data-action="quick-customer-source-filter"]').value, 'online_web');
  assert.deepEqual(
    Array.from(env.host.querySelectorAll('.tt-ol-card')).map((c) => c.getAttribute('data-order-code')),
    ['TIMESBK0227']
  );

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC04: Sales & non-Tax Đã thu Payer Name UI (Desktop & Mobile)
// ============================================================================

test('TC04: Sales & non-Tax roles show "Người chuyển: <name>" right below Đã thu when actualReceived > 0 (Desktop & Mobile)', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const envDesk = makeDomEnv(1366, 768);
  const handleDesk = await renderOpsOrderListView(envDesk.host, {
    doc: envDesk.doc,
    actor: {
      email: 'salesa@timestravel.vn',
      staffId: 'NV011',
      isSales: true
    },
    client: {
      listOrders: async () => ({ ok: true, orders: makeOrdersFixture() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  // Desktop Sales row 1 (payerNamesLabel, actualReceived > 0): Người chuyển sits right below Đã thu
  const r1Rec = envDesk.host.querySelector('table tbody tr[data-order-code="TIMESBK0127"] td[data-col-key="receivable_stack"]');
  assert.ok(r1Rec);
  const r1Children = Array.from(r1Rec.querySelector('.tt-ol-fin-stack').children);
  const r1ActualIdx = r1Children.findIndex((el) => el.getAttribute('data-fin-line') === 'actual_received');
  assert.ok(r1ActualIdx >= 0);
  const r1Payer = r1Children[r1ActualIdx + 1];
  assert.ok(r1Payer && r1Payer.getAttribute('data-fin-payer') === '1', 'Payer line sits directly below Đã thu on Desktop');
  assert.equal(r1Payer.textContent.trim(), 'Người chuyển: NGUYỄN VĂN A');

  // Desktop Sales row 2 (payerEntityDisplay fallback, actualReceived > 0)
  const r2Payer = envDesk.host.querySelector('table tbody tr[data-order-code="TIMESBK0227"] [data-fin-payer="1"]');
  assert.ok(r2Payer);
  assert.equal(r2Payer.textContent.trim(), 'Người chuyển: CTY TNHH DU LỊCH B');

  // Desktop Sales row 3 (actualReceived === 0): MUST NOT render payer line
  const r3Payer = envDesk.host.querySelector('table tbody tr[data-order-code="TIMESBK0327"] [data-fin-payer="1"]');
  assert.equal(r3Payer, null, 'NO Người chuyển rendered when actualReceived === 0');

  // Mobile Sales card 1 (rendered in same DOM tree under .tt-ol-cards)
  const mobCard1 = envDesk.host.querySelector('.tt-ol-card[data-order-code="TIMESBK0127"]');
  const mobColLeft1 = mobCard1.querySelector('.tt-ol-mfin-col');
  const mobChildren1 = Array.from(mobColLeft1.children);
  assert.ok(mobChildren1[0].textContent.includes('Đã thu'));
  assert.equal(mobChildren1[1].getAttribute('data-fin-payer'), '1', 'Mobile payer line sits directly below Đã thu');
  assert.equal(mobChildren1[1].textContent.trim(), 'Người chuyển: NGUYỄN VĂN A');

  // Mobile Sales card 2 (payerEntityDisplay fallback)
  const mobCard2Payer = envDesk.host.querySelector('.tt-ol-card[data-order-code="TIMESBK0227"] [data-fin-payer="1"]');
  assert.ok(mobCard2Payer);
  assert.equal(mobCard2Payer.textContent.trim(), 'Người chuyển: CTY TNHH DU LỊCH B');

  // Mobile Sales card 3 (actualReceived === 0): NO payer line
  assert.equal(envDesk.host.querySelector('.tt-ol-card[data-order-code="TIMESBK0327"] [data-fin-payer="1"]'), null);

  handleDesk.destroy();
  resetOpsOrderListState();
  await envDesk.win.happyDOM.close();
});

// ============================================================================
// TC05: Order List '...' Menu — "Xem mail / Phản hồi NCC" & "Gửi CODE cho khách"
// ============================================================================

test('TC05: Order List ... menu opens Supplier Reply & Customer CODE modals in-place (0 nav) for Sales/KTTH/Manager, hidden for KTTT/Tax', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  const runRoleCase = async (actor, { expectEmailItems }) => {
    resetOpsOrderListState();
    const navCalls = [];
    const replyCalls = [];
    const customerCalls = [];
    let listLoadCount = 0;

    const env = makeDomEnv(1366, 768);
    const handle = await renderOpsOrderListView(env.host, {
      doc: env.doc,
      actor,
      navigate: (route, params) => navCalls.push({ route, params }),
      onOpenOrderDetail: (code) => navCalls.push({ detail: code }),
      loadEmailPreviewModule: async () => ({
        openSupplierReplyModal: (ctxArg, opts) => replyCalls.push({ ctxArg, opts }),
        openCustomerEmailModal: (ctxArg, opts) => customerCalls.push({ ctxArg, opts })
      }),
      client: {
        listOrders: async () => {
          listLoadCount += 1;
          return { ok: true, orders: makeOrdersFixture() };
        },
        listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
      },
      onToast: () => {}
    });
    await tick(60);
    const loadsBefore = listLoadCount;

    // Open '...' on coded order TIMESBK0127
    const moreBtn1 = env.host.querySelector('table tbody tr[data-order-code="TIMESBK0127"] .tt-ol-more-btn');
    assert.ok(moreBtn1);
    moreBtn1.click();
    await tick(20);

    const menu1 = env.doc.querySelector('.tt-ol-action-menu-portal[data-menu-order="TIMESBK0127"]');
    assert.ok(menu1);
    const replyBtn = menu1.querySelector('[data-menu-action="open-supplier-reply-modal"]');
    const custBtn = menu1.querySelector('[data-menu-action="open-customer-email-modal"]');

    if (!expectEmailItems) {
      assert.equal(replyBtn, null, `Role ${actor.email} MUST NOT see Xem mail / Phản hồi NCC`);
      assert.equal(custBtn, null, `Role ${actor.email} MUST NOT see Gửi CODE cho khách`);
      handle.destroy();
      await env.win.happyDOM.close();
      return;
    }

    assert.ok(replyBtn, `Role ${actor.email} sees Xem mail / Phản hồi NCC`);
    assert.equal(replyBtn.textContent.trim(), 'Xem mail / Phản hồi NCC');
    assert.ok(custBtn, `Role ${actor.email} sees Gửi CODE cho khách`);
    assert.equal(custBtn.textContent.trim(), 'Gửi CODE cho khách');

    // Click Xem mail / Phản hồi NCC -> calls openSupplierReplyModal in-place with 0 nav
    replyBtn.click();
    await tick(30);
    assert.equal(replyCalls.length, 1);
    assert.equal(replyCalls[0].opts.orderCode, 'TIMESBK0127');
    assert.equal(replyCalls[0].opts.order.orderCode, 'TIMESBK0127');
    assert.equal(typeof replyCalls[0].opts.onUpdated, 'function');
    assert.equal(navCalls.length, 0, '0 page navigation when opening Supplier Reply modal');

    // Trigger onUpdated -> refreshes order list
    replyCalls[0].opts.onUpdated();
    await tick(50);
    assert.ok(listLoadCount > loadsBefore, 'onUpdated refreshes order list');

    // Re-open '...' on coded order TIMESBK0127 -> click Gửi CODE cho khách -> defaultMode === 'confirm'
    const moreBtn1Again = env.host.querySelector('table tbody tr[data-order-code="TIMESBK0127"] .tt-ol-more-btn');
    moreBtn1Again.click();
    await tick(20);
    env.doc.querySelector('.tt-ol-action-menu-portal [data-menu-action="open-customer-email-modal"]').click();
    await tick(30);
    assert.equal(customerCalls.length, 1);
    assert.equal(customerCalls[0].opts.orderCode, 'TIMESBK0127');
    assert.equal(customerCalls[0].opts.defaultMode, 'confirm', 'Coded order passes defaultMode: confirm');
    assert.equal(typeof customerCalls[0].opts.onSent, 'function');
    assert.equal(navCalls.length, 0, '0 page navigation when opening Customer Email modal');

    // Open '...' on uncoded order TIMESBK0227 -> click Gửi CODE cho khách -> defaultMode === 'initial'
    const moreBtn2 = env.host.querySelector('table tbody tr[data-order-code="TIMESBK0227"] .tt-ol-more-btn');
    moreBtn2.click();
    await tick(20);
    env.doc.querySelector('.tt-ol-action-menu-portal [data-menu-action="open-customer-email-modal"]').click();
    await tick(30);
    assert.equal(customerCalls.length, 2);
    assert.equal(customerCalls[1].opts.orderCode, 'TIMESBK0227');
    assert.equal(customerCalls[1].opts.defaultMode, 'initial', 'Uncoded order passes defaultMode: initial');
    assert.equal(navCalls.length, 0);

    const loadsBeforeSent = listLoadCount;
    customerCalls[1].opts.onSent();
    await tick(50);
    assert.ok(listLoadCount > loadsBeforeSent, 'onSent refreshes order list');

    handle.destroy();
    await env.win.happyDOM.close();
  };

  // Permitted non-KTTT roles: Sales, KTTH, Founder, Manager
  await runRoleCase({ email: 'salesa@timestravel.vn', staffId: 'NV011', isSales: true }, { expectEmailItems: true });
  await runRoleCase({
    email: 'ktth@timestravel.vn',
    staffId: 'NV005',
    staffRole: 'accountant_general',
    isGeneralAccountant: true,
    isAccountant: true,
    canSeeActualPaid: true,
    canLockOrder: true
  }, { expectEmailItems: true });
  await runRoleCase({ email: 'founder@timestravel.vn', isSuperAdmin: true, isFounderViewer: true }, { expectEmailItems: true });
  await runRoleCase({ email: 'manager@timestravel.vn', staffRole: 'manager', isManager: true }, { expectEmailItems: true });

  // Restricted roles: KTTT (other Sales' order) & Tax Accountant
  await runRoleCase({
    email: 'kttt@timestravel.vn',
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    isPaymentAccountant: true
  }, { expectEmailItems: false });
  await runRoleCase({
    email: 'tax@timestravel.vn',
    staffId: 'NV008',
    staffRole: 'accountant_tax',
    isTaxAccountant: true
  }, { expectEmailItems: false });

  resetOpsOrderListState();
});

// ============================================================================
// TC06: Hygiene Gate — ZERO Unicode Emoji & ZERO External CDN
// ============================================================================

test('TC06: Hygiene — ZERO Unicode Emoji & ZERO External CDN across all 3 owned files', () => {
  for (const rel of OWNED_FILES) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN URL found in ${rel}`);
  }
});
