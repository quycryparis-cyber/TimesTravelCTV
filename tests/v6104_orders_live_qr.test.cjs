'use strict';

/**
 * Times Travel CTV v6.10.4 (Thẻ 24 Đợt 1 — w1d-orders-live: T24-M04 & T24-M06)
 * Covers:
 *   1. T24-M04 [4.1]: Complete removal of green QR Tingee stats box (.tt-ol-qr-stats-slot /
 *      .tt-ol-qr-stats-bar / 'Lọc chỉ đơn QR' / 'Thống kê QR theo Sales') on Mobile & Desktop
 *   2. T24-M04 preservation: Filter Panel paymentChannel (has_qr / qr_tingee / mixed / bank_transfer),
 *      active filter chip, QR Tingee badge on mobile cards & desktop table rows, & computeQrOrderStats
 *   3. T24-M06 [6.1 A]: 5-row compact header matching IMG_09:
 *      - Row 1: Title + [data-ops-live-pill-slot="1"] + icon Refresh + "+ Tạo đơn"
 *      - Row 2: Fixed 2x3 6-tab grid (Tất cả, Booking, Dịch vụ lẻ, Tour, Yêu cầu CTV, Chờ gắn đơn),
 *        0 horizontal scroll, dynamic counters & tab filtering intact
 *      - Row 3: Compact search + Bộ lọc
 *      - Row 4: Compact month picker (Tháng MM/YYYY, GMT+7) + merged Export menu button
 *        ('Xuất Excel / Google Trang tính') with popover containing both original actions
 *        (export-my-orders-xlsx & export-my-orders-gsheet), closing on select / outside click / Escape
 *      - Row 5: Single meta row ('Hiển thị X / Y đơn' + branch dropdown/scope pill + OpsPaginationBar)
 *   4. Integration with OpsWorkspaceApp: [data-ops-live-pill-slot="1"] mounts compact LIVE pill ONLY
 *      for Founder/IT (click to expand details), 0 DOM nodes for Sales / Accountant / Manager
 *   5. Invariant preservation: Mobile order cards, Desktop table columns, cancel & unread comment states,
 *      0 Unicode Emoji & 0 external CDN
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
  'tests/v6104_orders_live_qr.test.cjs'
];

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

function withDom(width, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 844 });
    win.innerWidth = width;
    const keys = [
      'window',
      'document',
      'Event',
      'Node',
      'HTMLElement',
      'MouseEvent',
      'KeyboardEvent',
      'CustomEvent',
      'sessionStorage',
      'requestAnimationFrame',
      'URL',
      'Blob'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage']) {
      if (win[k]) {
        Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
      }
    }
    if (!globalThis.requestAnimationFrame) {
      globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0);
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

function sampleQrAndRegularOrders() {
  return [
    {
      orderCode: 'TIMESBK2026',
      orderName: 'BLISS HỘI AN BEACH RESORT & WELLNESS',
      primaryServiceName: 'BLISS HỘI AN BEACH RESORT & WELLNESS',
      orderType: 'BOOKING',
      status: 'confirmed',
      guestRepName: 'TEST NGHIEM THU QR 2000D',
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      salesEmail: 'sales12@timestravel.vn',
      salesName: 'Em trai bá đạo IT',
      bookedDate: '2026-12-25',
      checkIn: '2026-12-28',
      checkOut: '2026-12-30',
      primarySupplierCodeRef: 'BLISS999',
      totalReceivable: 2000,
      actualReceived: 2000,
      remainingReceivable: 0,
      totalPayable: 1500,
      actualPaid: 0,
      orderProfit: 500,
      dynamicQrReceivedTotal: 2000,
      hasQrPayment: true,
      paymentMethodTag: 'qr_tingee',
      qrPointAwarded: true,
      commissionStatus: 'pending',
      unreadCommentsCount: 1,
      hasUnreadComments: true,
      commentsCount: 1
    },
    {
      orderCode: 'TIMESBK2027',
      orderName: 'FURAMA RESORT ĐÀ NẴNG',
      primaryServiceName: 'FURAMA RESORT ĐÀ NẴNG',
      orderType: 'BOOKING',
      status: 'confirmed',
      guestRepName: 'Khách hỗn hợp QR+CK',
      branch: 'Hà Nội',
      branchCode: 'VPHN',
      salesEmail: 'sales01@timestravel.vn',
      salesName: 'Nguyễn Minh An',
      bookedDate: '2026-12-24',
      checkIn: '2027-01-10',
      checkOut: '2027-01-12',
      primarySupplierCodeRef: 'FRM102',
      totalReceivable: 5000000,
      actualReceived: 5000000,
      remainingReceivable: 0,
      totalPayable: 4200000,
      actualPaid: 4200000,
      orderProfit: 800000,
      dynamicQrReceivedTotal: 2000000,
      hasQrPayment: true,
      hasNormalTransferPayment: true,
      paymentMethodTag: 'mixed_qr_and_transfer',
      qrPointAwarded: true,
      commissionStatus: 'approved',
      commentsCount: 0
    },
    {
      orderCode: 'TIMESDVL3001',
      orderName: 'VÉ BÀ NÀ HILLS',
      primaryServiceName: 'VÉ BÀ NÀ HILLS',
      orderType: 'RETAIL_SERVICE',
      status: 'waiting_supplier',
      guestRepName: 'Khách CK thường',
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      salesEmail: 'sales12@timestravel.vn',
      salesName: 'Em trai bá đạo IT',
      bookedDate: '2026-12-23',
      checkIn: '2027-01-15',
      checkOut: '2027-01-15',
      primarySupplierCodeRef: '',
      totalReceivable: 1800000,
      actualReceived: 1800000,
      remainingReceivable: 0,
      totalPayable: 1500000,
      actualPaid: 0,
      orderProfit: 300000,
      dynamicQrReceivedTotal: 0,
      hasQrPayment: false,
      hasNormalTransferPayment: true,
      paymentMethodTag: 'bank_transfer',
      qrPointAwarded: false,
      commissionStatus: 'pending',
      cancelRequestStatus: 'pending_approval',
      hasPendingCancelRequest: true,
      commentsCount: 0
    },
    {
      orderCode: 'TIMESTD4001',
      orderName: 'TOUR CÙ LAO CHÀM 1 NGÀY',
      primaryServiceName: 'TOUR CÙ LAO CHÀM 1 NGÀY',
      orderType: 'TOUR_GROUP',
      status: 'cancelled',
      guestRepName: 'Khách hủy tour',
      branch: 'Phú Thọ',
      branchCode: 'VPPT',
      salesEmail: 'sales08@timestravel.vn',
      salesName: 'Trần Thu Hà',
      bookedDate: '2026-12-22',
      checkIn: '2027-01-20',
      checkOut: '2027-01-20',
      primarySupplierCodeRef: 'CLC01',
      totalReceivable: 2500000,
      actualReceived: 0,
      remainingReceivable: 2500000,
      totalPayable: 2000000,
      actualPaid: 0,
      orderProfit: 500000,
      dynamicQrReceivedTotal: 0,
      commissionStatus: 'pending',
      commentsCount: 0
    }
  ];
}

// ============================================================================
// 1. T24-M04: ZERO GREEN QR STATS BOX ON MOBILE & DESKTOP
// ============================================================================

test('v6.10.4 [1/6] T24-M04: Zero green QR stats box (.tt-ol-qr-stats-slot / .tt-ol-qr-stats-bar / buttons) on both Mobile (390px) and Desktop (1280px)', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  for (const width of [390, 1280]) {
    resetOpsOrderListState();
    await withDom(width, async (win, doc) => {
      const host = doc.createElement('div');
      doc.body.appendChild(host);
      const handle = await renderOpsOrderListView(host, {
        doc,
        actor: { email: 'book.timestravel@gmail.com', isSuperAdmin: true, canSeeActualPaid: true },
        client: {
          listOrders: async () => ({ ok: true, orders: sampleQrAndRegularOrders() }),
          listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } }),
          listPendingAttachThreads: async () => ({ ok: true, threads: [] })
        },
        onToast: () => {},
        onOpenDetailedOrder: () => {}
      });
      await tick(60);

      assert.equal(host.querySelector('.tt-ol-qr-stats-slot'), null, `width=${width}: .tt-ol-qr-stats-slot must not exist`);
      assert.equal(host.querySelector('.tt-ol-qr-stats-bar'), null, `width=${width}: .tt-ol-qr-stats-bar must not exist`);
      assert.equal(host.querySelector('[data-qr-order-stats-panel]'), null, `width=${width}: data-qr-order-stats-panel must not exist`);
      assert.equal(host.querySelector('[data-action="toggle-qr-only-filter"]'), null, `width=${width}: toggle-qr-only-filter button must not exist`);
      assert.equal(host.querySelector('[data-action="toggle-qr-stats-breakdown"]'), null, `width=${width}: toggle-qr-stats-breakdown button must not exist`);

      const fullText = host.textContent || '';
      assert.equal(fullText.includes('Lọc chỉ đơn QR'), false, `width=${width}: text 'Lọc chỉ đơn QR' must be absent`);
      assert.equal(fullText.includes('Thống kê QR theo Sales'), false, `width=${width}: text 'Thống kê QR theo Sales' must be absent`);

      // Order cards / table follow immediately after metaRow inside .tt-ol-surface
      const metaRow = host.querySelector('.tt-ol-meta-row');
      const resultsSlot = host.querySelector('.tt-ol-results-slot');
      assert.ok(metaRow && resultsSlot);
      assert.equal(metaRow.nextElementSibling, resultsSlot, 'Order results must appear immediately after Row 5 metaRow');

      handle.destroy();
    })();
  }
});

// ============================================================================
// 2. T24-M04 PRESERVATION: FILTER PANEL PAYMENT CHANNEL + QR BADGES ON ORDERS
// ============================================================================

test('v6.10.4 [2/6] T24-M04 preservation: Filter Panel paymentChannel filters has_qr/qr_tingee/bank_transfer, shows removable chip & keeps QR Tingee badges on cards/table', withDom(390, async (win, doc) => {
  const {
    renderOpsOrderListView,
    resetOpsOrderListState,
    resolveOrderQrBadgeState,
    computeQrOrderStats
  } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  // Pure exports remain intact for reports & v692
  assert.equal(typeof resolveOrderQrBadgeState, 'function');
  assert.equal(typeof computeQrOrderStats, 'function');
  const stats = computeQrOrderStats(sampleQrAndRegularOrders());
  assert.equal(stats.qrOrdersCount, 2);
  assert.equal(stats.qrAmountTotal, 2002000);

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsOrderListView(host, {
    doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, canSeeActualPaid: true },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleQrAndRegularOrders() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } }),
      listPendingAttachThreads: async () => ({ ok: true, threads: [] })
    },
    onToast: () => {}
  });
  await tick(60);

  // Per-order QR Tingee & mixed & bank badges remain visible on Mobile cards and Desktop table
  const qrCard = host.querySelector('.tt-ol-card[data-order-code="TIMESBK2026"]');
  assert.ok(qrCard);
  const qrCardBadge = qrCard.querySelector('[data-qr-badge="qr_tingee"]');
  assert.ok(qrCardBadge && qrCardBadge.textContent.trim() === 'QR Tingee');

  const qrRow = host.querySelector('table.tt-ol-table tr[data-order-code="TIMESBK2026"]');
  assert.ok(qrRow && qrRow.querySelector('[data-qr-badge="qr_tingee"]').textContent.trim() === 'QR Tingee');

  // Open Filter Panel -> select 'has_qr' -> Apply
  host.querySelector('[data-action="toggle-order-filter"]').click();
  await tick(30);
  const paySel = host.querySelector('select[data-filter="paymentChannel"]');
  assert.ok(paySel, 'paymentChannel select must remain inside Filter Panel');
  paySel.value = 'has_qr';
  const applyBtn = Array.from(host.querySelectorAll('.tt-ol-filter-panel button')).find((b) => b.textContent.trim() === 'Áp dụng');
  assert.ok(applyBtn);
  applyBtn.click();
  await tick(60);

  // Only TIMESBK2026 (qr_tingee) & TIMESBK2027 (mixed_qr_and_transfer) remain
  const shownCodesHasQr = Array.from(host.querySelectorAll('.tt-ol-card')).map((c) => c.getAttribute('data-order-code'));
  assert.deepEqual(shownCodesHasQr.sort(), ['TIMESBK2026', 'TIMESBK2027']);
  const payChip = host.querySelector('[data-chip-key="paymentChannel"]');
  assert.ok(payChip && payChip.textContent.includes('Có QR Tingee'));

  // Filter strictly 'qr_tingee'
  host.querySelector('[data-action="toggle-order-filter"]').click();
  await tick(30);
  host.querySelector('select[data-filter="paymentChannel"]').value = 'qr_tingee';
  Array.from(host.querySelectorAll('.tt-ol-filter-panel button')).find((b) => b.textContent.trim() === 'Áp dụng').click();
  await tick(60);
  const shownCodesQrOnly = Array.from(host.querySelectorAll('.tt-ol-card')).map((c) => c.getAttribute('data-order-code'));
  assert.deepEqual(shownCodesQrOnly, ['TIMESBK2026']);

  // Remove chip -> restores all 4 orders
  host.querySelector('[data-chip-key="paymentChannel"] .tt-ol-active-chip-rm').click();
  await tick(60);
  assert.equal(host.querySelectorAll('.tt-ol-card').length, 4);

  handle.destroy();
  resetOpsOrderListState();
}));

// ============================================================================
// 3. T24-M06 ROW 2: 6 TABS IN FIXED 2x3 GRID + DYNAMIC COUNTS + FILTERING
// ============================================================================

test('v6.10.4 [3/6] T24-M06 Row 2: 6-tab bar uses fixed 2x3 grid on Mobile with exact 6 labels, dynamic counters & tab filtering', withDom(390, async (win, doc) => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsOrderListView(host, {
    doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, canSeeActualPaid: true },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleQrAndRegularOrders() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } }),
      listPendingAttachThreads: async () => ({ ok: true, threads: [] })
    },
    onToast: () => {},
    onOpenDetailedOrder: () => {}
  });
  await tick(60);

  // Scoped header style injected with repeat(3, minmax(0, 1fr)) and overflow-x: visible
  const hdrStyle = doc.getElementById('tt-ol-v6104-header-style');
  assert.ok(hdrStyle, '#tt-ol-v6104-header-style must be injected');
  const css = hdrStyle.textContent || '';
  assert.match(css, /\.tt-ol-tabs\.tt-ol-tabs-grid-2x3\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/i);
  assert.match(css, /\.tt-ol-tabs\.tt-ol-tabs-grid-2x3\{[^}]*overflow-x:\s*visible/i);

  const tabsBar = host.querySelector('.tt-ol-tabs.tt-ol-tabs-grid-2x3');
  assert.ok(tabsBar);
  assert.equal(tabsBar.getAttribute('data-tabs-grid'), '2x3');

  const tabBtns = Array.from(tabsBar.querySelectorAll('[role="tab"]'));
  assert.equal(tabBtns.length, 6, 'Must render exact 6 tabs (2 rows x 3 cols)');
  assert.deepEqual(
    tabBtns.map((b) => b.textContent.trim()),
    ['Tất cả', 'Booking', 'Dịch vụ lẻ', 'Tour', 'Yêu cầu CTV', 'Chờ gắn đơn']
  );
  assert.deepEqual(
    tabBtns.map((b) => b.getAttribute('data-tab')),
    ['all', 'booking', 'retail-service', 'tour-group', 'ctv-requests', 'pending-attach']
  );

  // Clicking 'Dịch vụ lẻ' filters to RETAIL_SERVICE orders only
  tabsBar.querySelector('[data-tab="retail-service"]').click();
  await tick(60);
  assert.equal(tabsBar.querySelector('[data-tab="retail-service"]').getAttribute('aria-selected'), 'true');
  assert.deepEqual(
    Array.from(host.querySelectorAll('.tt-ol-card')).map((c) => c.getAttribute('data-order-code')),
    ['TIMESDVL3001']
  );

  // Clicking 'Tour' filters to TOUR_GROUP orders only
  tabsBar.querySelector('[data-tab="tour-group"]').click();
  await tick(60);
  assert.deepEqual(
    Array.from(host.querySelectorAll('.tt-ol-card')).map((c) => c.getAttribute('data-order-code')),
    ['TIMESTD4001']
  );

  // Dynamic counters on Yêu cầu CTV & Chờ gắn đơn preserved
  handle.destroy();
  resetOpsOrderListState();

  const host2 = doc.createElement('div');
  doc.body.appendChild(host2);
  const handle2 = await renderOpsOrderListView(host2, {
    doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleQrAndRegularOrders() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 4 } }),
      listPendingAttachThreads: async () => ({ ok: true, threads: [{ threadDocId: 'th1', supplierName: 'Bliss' }, { threadDocId: 'th2', supplierName: 'KOI' }] })
    },
    onToast: () => {}
  });
  await tick(60);
  assert.equal(host2.querySelector('[data-tab="ctv-requests"]').textContent.trim(), 'Yêu cầu CTV (4)');
  assert.equal(host2.querySelector('[data-tab="pending-attach"]').textContent.trim(), 'Chờ gắn đơn (2)');

  handle2.destroy();
  resetOpsOrderListState();
}));

// ============================================================================
// 4. T24-M06 ROW 4 & ROW 5: MERGED EXPORT DROPDOWN + MONTH PICKER + META ROW
// ============================================================================

test('v6.10.4 [4/6] T24-M06 Rows 3-5: Month selector + merged Export menu (2 original actions, open/close/Escape/outside click) + 1-row Meta bar with branch dropdown', withDom(390, async (win, doc) => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const exportCalls = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = await renderOpsOrderListView(host, {
    doc,
    actor: { email: 'sales12@timestravel.vn', name: 'Lệ Trinh', staffId: 'NV014', isSuperAdmin: true, canSeeActualPaid: true },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleQrAndRegularOrders() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } }),
      listPendingAttachThreads: async () => ({ ok: true, threads: [] }),
      exportMyOrdersMonthly: async (payload) => {
        exportCalls.push(payload);
        if (payload.mode === 'xlsx_data') {
          return {
            ok: true,
            mode: 'xlsx_data',
            tabName: `T${payload.ym.slice(5, 7)} EXPORT ${payload.ym.slice(0, 4)}`,
            xlsxFileName: `TimesTravel_DonHang_NV014_${payload.ym}.xlsx`,
            spec: { rows: [] }
          };
        }
        return {
          ok: true,
          mode: 'gsheet',
          driver: 'google_sheets_api',
          isPreviewOnly: false,
          fileName: 'TimesTravel_DonHang_NV014_2027',
          tabName: `T${payload.ym.slice(5, 7)} EXPORT ${payload.ym.slice(0, 4)}`,
          spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/live_v6104/edit',
          tabUrl: 'https://docs.google.com/spreadsheets/d/live_v6104/edit#gid=1',
          spec: { rows: [] }
        };
      }
    },
    onToast: () => {},
    onOpenDetailedOrder: () => {}
  });
  await tick(60);

  // Row 1: compact refresh icon + '+ Tạo đơn'
  assert.ok(host.querySelector('.tt-ol-btn-reload svg'));
  assert.equal(host.querySelector('.tt-ol-btn-create').textContent.trim(), '+ Tạo đơn');
  assert.ok(host.querySelector('[data-ops-live-pill-slot="1"]'));

  // Row 3: compact search placeholder + Bộ lọc
  assert.equal(host.querySelector('.tt-ol-search-input').placeholder, 'Tìm mã đơn, CODE, tên khách');
  assert.ok(host.querySelector('[data-action="toggle-order-filter"]').textContent.includes('Bộ lọc'));

  // Row 4: Month selector formatted as 'Tháng MM/YYYY' + merged Export menu button
  const monthInput = host.querySelector('input[type="month"]');
  const monthDisplay = host.querySelector('[data-export-month-display="1"]');
  assert.ok(monthInput && monthDisplay);
  assert.match(monthDisplay.textContent.trim(), /^Tháng \d{2}\/\d{4}$/);

  monthInput.value = '2027-01';
  monthInput.dispatchEvent(new win.Event('change', { bubbles: true }));
  assert.equal(monthDisplay.textContent.trim(), 'Tháng 01/2027');

  const triggerBtn = host.querySelector('[data-action="toggle-export-menu"]');
  const popover = host.querySelector('[data-export-menu-popover="1"]');
  const xlsxBtn = host.querySelector('[data-action="export-my-orders-xlsx"]');
  const gsheetBtn = host.querySelector('[data-action="export-my-orders-gsheet"]');
  assert.ok(triggerBtn && popover && xlsxBtn && gsheetBtn);
  assert.match(triggerBtn.textContent, /Xuất Excel \/ Google Trang tính/);

  // Popover hidden by default, both original buttons already mounted in DOM
  assert.equal(popover.hidden, true);
  assert.equal(triggerBtn.getAttribute('aria-expanded'), 'false');
  assert.equal(popover.contains(xlsxBtn), true);
  assert.equal(popover.contains(gsheetBtn), true);

  // Toggle open -> click outside -> closes
  triggerBtn.click();
  assert.equal(popover.hidden, false);
  assert.equal(triggerBtn.getAttribute('aria-expanded'), 'true');
  doc.body.click();
  assert.equal(popover.hidden, true);
  assert.equal(triggerBtn.getAttribute('aria-expanded'), 'false');

  // Toggle open -> Escape -> closes
  triggerBtn.click();
  assert.equal(popover.hidden, false);
  doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(popover.hidden, true);
  assert.equal(triggerBtn.getAttribute('aria-expanded'), 'false');

  // Toggle open -> click Excel export -> closes popover & invokes exportMyOrdersMonthly(xlsx_data, ym=2027-01)
  triggerBtn.click();
  assert.equal(popover.hidden, false);
  xlsxBtn.click();
  await tick(80);
  assert.equal(popover.hidden, true, 'Popover must close after choosing Excel export');
  assert.equal(exportCalls[0].mode, 'xlsx_data');
  assert.equal(exportCalls[0].ym, '2027-01');

  // Toggle open -> click Google Sheets export -> closes popover, invokes gsheet & shows Live link
  triggerBtn.click();
  assert.equal(popover.hidden, false);
  gsheetBtn.click();
  await tick(80);
  assert.equal(popover.hidden, true, 'Popover must close after choosing Google Sheets export');
  assert.equal(exportCalls[1].mode, 'gsheet');
  assert.equal(exportCalls[1].ym, '2027-01');
  const liveLink = host.querySelector('[data-action="open-live-gsheet"]');
  assert.ok(liveLink && liveLink.getAttribute('href') === 'https://docs.google.com/spreadsheets/d/live_v6104/edit#gid=1');

  // Row 5: Hiển thị X / Y đơn + quick branch dropdown + page-size dropdown on 1 row
  const countEl = host.querySelector('.tt-ol-meta-row .ops-page-size-count');
  const quickBranch = host.querySelector('.tt-ol-meta-row [data-action="quick-branch-filter"]');
  const pageSizeSel = host.querySelector('.tt-ol-meta-row [data-ops-page-size-select="1"]');
  assert.ok(countEl && countEl.textContent.trim() === 'Hiển thị 4 / 4 đơn');
  assert.ok(quickBranch && quickBranch.options[0].textContent.trim() === 'Tất cả chi nhánh');
  assert.ok(pageSizeSel && pageSizeSel.value === '10');

  // Changing quick branch dropdown filters to VP Đà Nẵng (2 orders) and syncs chip
  quickBranch.value = 'Đà Nẵng';
  quickBranch.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(60);
  assert.equal(host.querySelector('.tt-ol-meta-row .ops-page-size-count').textContent.trim(), 'Hiển thị 2 / 2 đơn');
  assert.ok(host.querySelector('[data-chip-key="branch"]').textContent.includes('VP Đà Nẵng'));

  handle.destroy();
  resetOpsOrderListState();
}));

// ============================================================================
// 5. T24-M06 LIVE PILL INTEGRATION WITH OPSWORKSPACEAPP (RBAC FOUNDER/IT ONLY)
// ============================================================================

test('v6.10.4 [5/6] T24-M06 Live Pill Integration: Founder & IT see compact LIVE pill inside [data-ops-live-pill-slot="1"] (click to expand); Sales, Accountant & Manager have 0 DOM nodes', async () => {
  const { openOpsWorkspace } = await loadEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const { resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  const liveSoftLaunchConfig = {
    activeDataEnv: 'live',
    gmailSendMode: 'live',
    liveAccountingStartDate: '2027-01-01'
  };

  async function mountWorkspaceForActor(actor) {
    resetOpsOrderListState();
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 390, height: 844 });
    win.innerWidth = 390;
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage']) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    const client = {
      async getBootstrap() {
        return { ok: true, actor, config: liveSoftLaunchConfig };
      },
      async listOpsNotifications() { return { ok: true, notifications: [], unreadCount: 0 }; },
      async fetchCatalogIndex() { return []; },
      async listOrders() { return { ok: true, orders: sampleQrAndRegularOrders() }; },
      async listUnifiedCtvRequests() { return { ok: true, items: [], counts: { actionableCount: 0 } }; },
      async listPendingAttachThreads() { return { ok: true, threads: [] }; }
    };
    const handle = await openOpsWorkspace({
      initialRoute: 'orders',
      client,
      doc: win.document,
      actor
    });
    await tick(120);
    return {
      win,
      doc: win.document,
      rootEl: handle.rootEl,
      async teardown() {
        handle.close();
        for (const k of keys) {
          if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
          else delete globalThis[k];
        }
        try { await win.happyDOM.close(); } catch (_) {}
      }
    };
  }

  // 5a. Founder: sees LIVE pill inside [data-ops-live-pill-slot="1"], detail hidden until clicked
  const founderEnv = await mountWorkspaceForActor({
    email: 'book.timestravel@gmail.com',
    name: 'Founder',
    isSuperAdmin: true,
    staffRole: 'super_admin'
  });
  try {
    const slot = founderEnv.rootEl.querySelector('[data-ops-live-pill-slot="1"]');
    assert.ok(slot, 'OrderList must render declarative [data-ops-live-pill-slot="1"]');
    const pill = slot.querySelector('[data-ops-live-pill="1"]');
    assert.ok(pill, 'Founder must see compact LIVE pill mounted inside slot');
    const toggleBtn = pill.querySelector('[data-action="toggle-ops-live-pill"]');
    const detailPop = pill.querySelector('[data-ops-live-pill-detail="1"]');
    assert.ok(toggleBtn && detailPop);
    assert.equal(toggleBtn.textContent.trim(), 'LIVE');
    assert.equal(detailPop.hidden, true, 'LIVE detail popover must be collapsed by default');
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');

    // Click pill -> expands LIVE soft-launch detail
    toggleBtn.click();
    assert.equal(detailPop.hidden, false, 'Clicking LIVE pill must expand detail popover');
    assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
    assert.match(detailPop.textContent, /LIVE\s*\u00b7\s*CHẠY THỬ TRƯỚC 01\/01\/2027/);

    // Fallback bar stays hidden (pill is in slot, no duplicate!)
    assert.equal(founderEnv.rootEl.querySelectorAll('[data-ops-live-pill="1"]').length, 1);
    const fallbackBar = founderEnv.rootEl.querySelector('.ops-live-pill-fallback-bar');
    assert.ok(!fallbackBar || fallbackBar.hidden === true);
  } finally {
    await founderEnv.teardown();
  }

  // 5b. IT Admin: also sees compact LIVE pill inside slot
  const itEnv = await mountWorkspaceForActor({
    email: 'quycryparis@gmail.com',
    name: 'IT Admin',
    staffRole: 'it'
  });
  try {
    const slot = itEnv.rootEl.querySelector('[data-ops-live-pill-slot="1"]');
    assert.ok(slot && slot.querySelector('[data-ops-live-pill="1"]'), 'IT Admin must see LIVE pill in slot');
  } finally {
    await itEnv.teardown();
  }

  // 5c. Non-Founder/IT roles (Sales, General Accountant, Manager) -> ZERO LIVE pill nodes in DOM!
  const blockedActors = [
    { label: 'Sales', actor: { email: 'sales12@timestravel.vn', name: 'Sales 12', staffRole: 'sales', isSales: true } },
    { label: 'Accountant', actor: { email: 'ktth@timestravel.vn', name: 'Kế toán TH', staffId: 'NV005', staffRole: 'accountant_general', isAccountant: true, isGeneralAccountant: true } },
    { label: 'Manager', actor: { email: 'mgr.dn@timestravel.vn', name: 'Quản lý ĐN', staffRole: 'manager', isManager: true, branchCode: 'VPĐN' } }
  ];
  for (const { label, actor } of blockedActors) {
    const env = await mountWorkspaceForActor(actor);
    try {
      const slot = env.rootEl.querySelector('[data-ops-live-pill-slot="1"]');
      assert.ok(slot, `${label}: declarative slot exists`);
      assert.equal(slot.childElementCount, 0, `${label}: LIVE pill slot must have 0 child nodes`);
      assert.equal(env.rootEl.querySelector('[data-ops-live-pill="1"]'), null, `${label}: LIVE pill must be === null in entire DOM`);
      assert.equal(env.rootEl.querySelector('[data-ops-live-pill-detail="1"]'), null, `${label}: LIVE detail must be === null in entire DOM`);
    } finally {
      await env.teardown();
    }
  }
  resetOpsOrderListState();
});

// ============================================================================
// 6. INVARIANT PRESERVATION (CARDS + DESKTOP TABLE) & HYGIENE
// ============================================================================

test('v6.10.4 [6/6] Invariant preservation: Mobile cards & Desktop table structure/states untouched + 0 Emoji Unicode & 0 External CDN', withDom(1280, async (win, doc) => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsOrderListView(host, {
    doc,
    actor: { email: 'ktth@timestravel.vn', staffId: 'NV005', isAccountant: true, isGeneralAccountant: true, canSeeActualPaid: true },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleQrAndRegularOrders() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } }),
      listPendingAttachThreads: async () => ({ ok: true, threads: [] })
    },
    onToast: () => {}
  });
  await tick(60);

  // Mobile cards keep full card anatomy (orderCode, copy, title, guest, stay dates, quick CODE, 2-col fin grid, status/QR/cancel/comment badges, Duyệt/K.duyệt, ... menu)
  const card1 = host.querySelector('.tt-ol-card[data-order-code="TIMESBK2026"]');
  assert.ok(card1);
  assert.ok(card1.querySelector('.tt-ol-code-link').textContent.includes('TIMESBK2026'));
  assert.ok(card1.querySelector('[data-copy-order-code="TIMESBK2026"]'));
  assert.equal(card1.querySelector('.tt-ol-service-name').textContent.trim(), 'BLISS HỘI AN BEACH RESORT & WELLNESS');
  assert.ok(card1.querySelector('.tt-ol-mfin-grid'));
  assert.equal(card1.querySelectorAll('.tt-ol-mfin-col').length, 2);
  assert.ok(card1.querySelector('[data-action="quick-code-open"]'));
  assert.ok(card1.querySelector('.tt-ol-more-btn'));
  assert.ok(card1.querySelector('[data-qr-badge="qr_tingee"]'));
  assert.ok(card1.querySelector('[data-comm-action="approved"]'));
  assert.ok(card1.querySelector('[data-comm-action="rejected"]'));
  assert.ok(card1.querySelector('[data-action="open-order-comments"].is-has-new-comment'));

  // Cancel badge styling preserved on Mobile card & Desktop row
  const pendCard = host.querySelector('.tt-ol-card[data-order-code="TIMESDVL3001"]');
  assert.equal(pendCard.classList.contains('is-cancel-pending'), true);
  assert.equal(pendCard.querySelector('[data-cancel-badge="pending_approval"]').textContent.trim(), 'CHỜ DUYỆT HỦY');

  const cancCard = host.querySelector('.tt-ol-card[data-order-code="TIMESTD4001"]');
  assert.equal(cancCard.classList.contains('is-cancel-approved'), true);
  assert.equal(cancCard.querySelector('[data-cancel-badge="cancelled"]').textContent.trim(), 'ĐÃ HỦY');

  // Desktop compact table uses approved T29-M04 M04-02 7-column (1316px) layout for NV005 General Accountant
  const deskHeaders = Array.from(host.querySelectorAll('table.tt-ol-table-compact thead th')).map((th) => th.textContent.trim());
  assert.equal(deskHeaders.length, 7);
  assert.equal(deskHeaders[0], 'Mã đơn / Dịch vụ');
  assert.equal(deskHeaders[6], 'Duyệt hoa hồng');

  handle.destroy();
  resetOpsOrderListState();

  // Hygiene: Zero Unicode Emoji & Zero External CDN across all owned files
  for (const rel of OWNED_FILES) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN URL found in ${rel}`);
  }
}));
