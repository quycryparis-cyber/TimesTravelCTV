'use strict';

/**
 * Times Travel CTV v6.11.62 (Thẻ 35 Đợt 4/5 — w1-order-list)
 * Covers:
 *   - TC01: resolveOrderListLayoutMode hard branching (ktth_t35 vs sales_approved) + 6 canonical customer sources + preserve-empty for legacy orders
 *   - TC02: M35.15 KTTH / Founder Desktop 7-column table 1:1 IMG_07 (1366x768 & 1280x768), Khóa đơn/Mở khóa outside '...', gold lock icon, Dự kiến/Thực tế profit, quick mint Nguồn khách filter
 *   - TC03: M35.15 KTTH / Founder Mobile card 1:1 IMG_08 (4x2 financial grid) + Popover '...' 1:1 IMG_09 (Hủy đơn <-> Hoàn hủy, soft warnings, 409 refund block)
 *   - TC04: M35.17 Sales Approved Mode (sales_approved) 100% layout preservation + Nguồn khách line (no fake line on legacy empty) + Bộ lọc Nguồn khách + hide Đã chi/Thực chi
 *   - TC05: M35.16 Clickable VAT badge button opens read-only Quick-View modal on same screen (inline vatSummary & getOrderVatSummary fallback, NEVER guestRepName, closes via ×, 0 navigation)
 *   - TC06: M35.12 Excel export comma integer format (positive/0/negative via OpsXlsxBuilder) + Hygiene (ZERO Unicode Emoji & ZERO External CDN)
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
  'tests/v61162_t35_b4_order_list.test.cjs'
];

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

function makeDomEnv(width = 1366, height = 768) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
  win.innerWidth = width;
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

function sampleT35Orders() {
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
      guestRepName: 'Khách Lưu Trú Không Phải Tên VAT',
      customerSource: 'company',
      customerSourceLabel: 'Nguồn công ty',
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
      isLocked: false,
      aiSuggestedCode: 'HCN12345',
      commissionStatus: 'pending',
      vatStatus: 'requested',
      needsInvoice: true,
      vatSummary: {
        orderCode: 'TIMESBK0127',
        status: 'requested',
        buyerType: 'business',
        companyName: 'CÔNG TY TNHH HÓA ĐƠN CHUẨN',
        taxCode: '0100109106',
        requestedInvoiceAmount: 12000000,
        invoiceContent: 'Dịch vụ lưu trú hội nghị tháng 12'
      },
      commentsCount: 1,
      unreadCommentsCount: 1,
      hasUnreadComments: true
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
      customerSourceLabel: 'Nguồn online (từ Web)',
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
      isLocked: true,
      primarySupplierCodeRef: 'HCN67890',
      commissionStatus: 'approved',
      vatStatus: '',
      commentsCount: 0
    },
    {
      orderCode: 'TIMESBK0327',
      orderName: 'Wyndham Hội An Royal Beach',
      primaryServiceName: 'Wyndham Hội An Royal Beach',
      orderType: 'BOOKING',
      status: 'cancelled',
      bookedDate: '2026-12-24',
      checkIn: '2026-12-30',
      checkOut: '2027-01-01',
      ctvName: 'Bình Travel',
      guestRepName: 'Khách Đơn Cũ Không Nguồn',
      customerSource: '',
      branch: 'Hà Nội',
      branchCode: 'VPHN',
      salesStaffId: 'NV015',
      salesEmail: 'salesc@timestravel.vn',
      salesName: 'Sales mẫu C',
      pricingStatus: 'PENDING_PRICE',
      isPendingPrice: true,
      totalReceivable: null,
      actualReceived: 0,
      remainingReceivable: null,
      totalPayable: 0,
      actualPaid: 0,
      netMissingCount: 1,
      isLocked: false,
      commissionStatus: 'rejected',
      vatStatus: 'issued',
      invoiceNumber: '0000777',
      commentsCount: 2,
      unreadCommentsCount: 2,
      hasUnreadComments: true
    }
  ];
}

// ============================================================================
// TC01: Layout Mode Hard Branching & 6 Canonical Customer Sources
// ============================================================================

test('TC01: resolveOrderListLayoutMode isolates ktth_t35 vs sales_approved; 6 canonical sources preserve empty legacy orders', async () => {
  const mod = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  assert.equal(mod.resolveOrderListLayoutMode({ staffRole: 'accountant_general', isGeneralAccountant: true }), 'ktth_t35');
  assert.equal(mod.resolveOrderListLayoutMode({ isSuperAdmin: true, isFounderViewer: true }), 'ktth_t35');
  assert.equal(mod.resolveOrderListLayoutMode({ pilotPersonaActive: 'accountant' }), 'ktth_t35');
  assert.equal(mod.resolveOrderListLayoutMode({ isSales: true, staffId: 'NV011' }), 'sales_approved');
  assert.equal(mod.resolveOrderListLayoutMode({ staffRole: 'ceo', staffId: 'NV002', isCeo: true }), 'sales_approved');
  assert.equal(mod.resolveOrderListLayoutMode({ staffRole: 'manager', isManager: true }), 'manager');
  assert.equal(mod.resolveOrderListLayoutMode({ staffRole: 'accountant_payment', isPaymentAccountant: true }), 'accountant_payment');
  assert.equal(mod.resolveOrderListLayoutMode({ staffRole: 'accountant_tax', isTaxAccountant: true }), 'accountant_tax');

  // Exact 6 canonical customer sources (NO 'Tất cả' as a source!)
  assert.equal(mod.ORDER_CUSTOMER_SOURCES_6_T35.length, 6);
  assert.deepEqual(
    mod.ORDER_CUSTOMER_SOURCES_6_T35.map((s) => [s.key, s.label]),
    [
      ['company', 'Nguồn công ty'],
      ['personal', 'Nguồn cá nhân'],
      ['online_web', 'Nguồn online (từ Web)'],
      ['tiktok', 'Nguồn TikTok'],
      ['fanpage', 'Nguồn Fanpage'],
      ['zalo_oa', 'Nguồn Zalo OA']
    ]
  );
  assert.equal(mod.ORDER_CUSTOMER_SOURCE_FILTER_OPTIONS[0].value, '');
  assert.equal(mod.ORDER_CUSTOMER_SOURCE_FILTER_OPTIONS[0].label, 'Tất cả');
  assert.equal(mod.ORDER_CUSTOMER_SOURCE_FILTER_OPTIONS.length, 7);

  // Legacy empty / 'all' / 'outside_web' MUST remain empty (NEVER auto-assigned 'personal')
  for (const emptyLike of ['', null, undefined, '   ', 'all', 'Tất cả', 'outside_web', 'unknown_src']) {
    assert.equal(mod.getStrictOrderCustomerSourceKey(emptyLike), '');
    assert.deepEqual(mod.resolveOrderCustomerSourceDisplay({ customerSource: emptyLike }), { key: '', label: '' });
  }
  assert.deepEqual(mod.resolveOrderCustomerSourceDisplay({ customerSource: 'Nguồn FanPage' }), { key: 'fanpage', label: 'Nguồn Fanpage' });
  assert.deepEqual(mod.resolveOrderCustomerSourceDisplay({ customerSource: 'Zalo OA' }), { key: 'zalo_oa', label: 'Nguồn Zalo OA' });

  // Exact 7 columns for KTTH Desktop 1366 (1316px = 100%) & 1280 (1238px = 100%)
  assert.equal(mod.DESKTOP_KTTH_T35_COLUMNS_1366.length, 7);
  assert.equal(mod.DESKTOP_KTTH_T35_COLUMNS_1366.reduce((s, c) => s + c.widthPx, 0), 1316);
  assert.ok(Math.abs(mod.DESKTOP_KTTH_T35_COLUMNS_1366.reduce((s, c) => s + parseFloat(c.width), 0) - 100) < 0.05);
  assert.equal(mod.DESKTOP_KTTH_T35_COLUMNS_1280.length, 7);
  assert.equal(mod.DESKTOP_KTTH_T35_COLUMNS_1280.reduce((s, c) => s + c.widthPx, 0), 1238);
});

// ============================================================================
// TC02: M35.15 KTTH / Founder Desktop 7-Column Layout (1:1 IMG_07)
// ============================================================================

test('TC02: M35.15 KTTH Desktop renders 7-col IMG_07, Lock/Unlock outside ..., gold lock icon, Dự kiến/Thực tế profit & mint source filter', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const lockCalls = [];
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
      canLockOrder: true,
      canApproveCancel: true
    },
    client: {
      listOrders: async (filter) => {
        listCalls.push(filter);
        return { ok: true, orders: sampleT35Orders() };
      },
      _request: async (url, opts) => {
        lockCalls.push({ url, body: opts?.body });
        const act = opts?.body?.action;
        if (act === 'lock_order') return { ok: true, order: { isLocked: true } };
        if (act === 'unlock_order') return { ok: true, order: { isLocked: false } };
        return { ok: true };
      },
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const root = env.host.querySelector('.tt-ol-root');
  assert.equal(root.getAttribute('data-layout-mode'), 'ktth_t35');

  const table = env.host.querySelector('table.tt-ol-table-ktth-t35');
  assert.ok(table, 'KTTH 7-col table rendered');
  const ths = Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent.trim());
  assert.deepEqual(ths, [
    'Mã đơn / Dịch vụ',
    'CI \u2013 CO / CODE',
    'NVPT',
    'Thu khách',
    'Chi NCC',
    'Lợi nhuận',
    'Duyệt hoa hồng'
  ]);
  assert.equal(table.querySelector('td[data-col-key="row_actions"]'), null, 'NO separate 8th row_actions column in IMG_07');

  // Row 1 (TIMESBK0127): unlocked, has company source, AI suggestion, VAT button, Bình luận 1, Khóa đơn + ... inside col 7
  const row1 = table.querySelector('tbody tr[data-order-code="TIMESBK0127"]');
  assert.equal(row1.querySelector('.tt-ol-lock-icon[data-order-locked="true"]'), null, 'Unlocked order has no gold lock icon');
  assert.equal(row1.querySelector('.tt-ol-src-pill').textContent.trim(), 'Nguồn công ty');
  assert.ok(row1.querySelector('button[data-action="open-vat-quick-view"]'), 'VAT button present');
  assert.equal(row1.querySelector('[data-col-key="stay_code"] .tt-ol-code-pill').textContent.trim(), 'Gợi ý: HCN12345');
  assert.equal(row1.querySelector('[data-fin-val="expected_profit"]').textContent.trim(), '800.000');
  assert.equal(row1.querySelector('[data-fin-val="realized_profit"]').textContent.trim(), '\u2014');

  const col7r1 = row1.querySelector('td[data-col-key="status_actions"]');
  assert.ok(col7r1.querySelector('.tt-ol-comm-badge.is-pending'));
  assert.ok(col7r1.querySelector('[data-comm-action="approved"]'));
  assert.ok(col7r1.querySelector('[data-comm-action="rejected"]'));
  const lockBtn1 = col7r1.querySelector('[data-action="toggle-order-lock"]');
  assert.ok(lockBtn1, 'Khóa đơn button MUST be outside ... in col 7');
  assert.equal(lockBtn1.textContent.trim(), 'Khóa đơn');
  assert.equal(lockBtn1.getAttribute('data-lock-state'), 'unlocked');
  assert.equal(col7r1.querySelector('[data-action="open-order-comments"]').textContent.trim(), 'Bình luận1');
  assert.ok(col7r1.querySelector('.tt-ol-more-btn'), '... button sits inside col 7 row 3');

  // Click Khóa đơn -> calls lock_order, toggles to Mở khóa + shows gold lock icon next to Copy
  lockBtn1.click();
  await tick(55);
  assert.equal(lockCalls.length, 1);
  assert.equal(lockCalls[0].body.action, 'lock_order');
  assert.equal(lockCalls[0].body.orderCode, 'TIMESBK0127');
  const row1AfterLock = env.host.querySelector('table.tt-ol-table-ktth-t35 tbody tr[data-order-code="TIMESBK0127"]');
  assert.ok(row1AfterLock.querySelector('.tt-ol-lock-icon[data-order-locked="true"]'), 'Gold lock icon appears next to Copy');
  assert.equal(row1AfterLock.querySelector('[data-action="toggle-order-lock"]').textContent.trim(), 'Mở khóa');

  // Click Mở khóa -> calls unlock_order, reverts to Khóa đơn & hides gold lock icon
  row1AfterLock.querySelector('[data-action="toggle-order-lock"]').click();
  await tick(55);
  assert.equal(lockCalls.length, 2);
  assert.equal(lockCalls[1].body.action, 'unlock_order');
  const row1AfterUnlock = env.host.querySelector('table.tt-ol-table-ktth-t35 tbody tr[data-order-code="TIMESBK0127"]');
  assert.equal(row1AfterUnlock.querySelector('.tt-ol-lock-icon[data-order-locked="true"]'), null, 'Gold lock icon disappears after unlock');
  assert.equal(row1AfterUnlock.querySelector('[data-action="toggle-order-lock"]').textContent.trim(), 'Khóa đơn');

  // Row 2 (TIMESBK0227): already locked, Mở khóa amber, Bình luận without 0, Thực tế 800.000
  const row2 = env.host.querySelector('table.tt-ol-table-ktth-t35 tbody tr[data-order-code="TIMESBK0227"]');
  assert.ok(row2.querySelector('.tt-ol-lock-icon[data-order-locked="true"]'));
  assert.equal(row2.querySelector('.tt-ol-src-pill').textContent.trim(), 'Nguồn online (từ Web)');
  assert.equal(row2.querySelector('[data-fin-val="realized_profit"]').textContent.trim(), '800.000');
  assert.equal(row2.querySelector('[data-action="toggle-order-lock"]').textContent.trim(), 'Mở khóa');
  assert.equal(row2.querySelector('[data-action="open-order-comments"]').textContent.trim(), 'Bình luận');

  // Row 3 (TIMESBK0327): legacy empty source MUST NOT render fake source pill; pending price & missing NET show Chờ giá bán / Chờ NET / —
  const row3 = env.host.querySelector('table.tt-ol-table-ktth-t35 tbody tr[data-order-code="TIMESBK0327"]');
  assert.equal(row3.querySelector('.tt-ol-src-pill'), null, 'Legacy empty source MUST NOT render fake pill');
  assert.equal(row3.querySelector('[data-fin-val="total_receivable"]').textContent.trim(), 'Chờ giá bán');
  assert.equal(row3.querySelector('[data-fin-val="total_payable"]').textContent.trim(), 'Chờ NET');
  assert.equal(row3.querySelector('[data-fin-val="expected_profit"]').textContent.trim(), '\u2014');

  // Quick mint customerSource dropdown filters properly & NEVER maps empty legacy order to 'personal'
  const quickSrc = env.host.querySelector('select[data-action="quick-customer-source-filter"]');
  assert.ok(quickSrc, 'KTTH sees quick mint Nguồn khách dropdown');
  quickSrc.value = 'company';
  quickSrc.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  await tick(55);
  assert.deepEqual(
    Array.from(env.host.querySelectorAll('table.tt-ol-table-ktth-t35 tbody tr')).map((r) => r.getAttribute('data-order-code')),
    ['TIMESBK0127']
  );
  assert.equal(listCalls[listCalls.length - 1].customerSource, 'company');

  quickSrc.value = 'personal';
  quickSrc.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  await tick(55);
  assert.equal(env.host.querySelectorAll('table.tt-ol-table-ktth-t35 tbody tr').length, 0, 'Legacy empty order must NOT match personal');

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC03: M35.15 KTTH Mobile (1:1 IMG_08) & Menu '...' Hủy đơn <-> Hoàn hủy (1:1 IMG_09)
// ============================================================================

test('TC03: M35.15 KTTH Mobile 4x2 grid (IMG_08) & Menu ... Hủy đơn <-> Hoàn hủy with soft warnings & 409 refund block (IMG_09)', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const uncancelCalls = [];
  let uncancelMode = 'warn_then_ok';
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
      canLockOrder: true,
      canApproveCancel: true
    },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleT35Orders() }),
      uncancelOrder: async (orderCode, payload) => {
        uncancelCalls.push({ orderCode, ...payload });
        if (uncancelMode === 'block_409') {
          const err = new Error('Đơn đã chi hoàn tiền khách, không thể hoàn hủy.');
          err.status = 409;
          err.code = 'UNCANCEL_BLOCKED_REFUND_DISBURSED';
          throw err;
        }
        if (!payload.acknowledgeWarnings) {
          return {
            ok: false,
            requiresConfirmation: true,
            warnings: ['Đơn có chứng từ thu/VAT — cần kiểm tra lại chứng từ.', 'Kiểm tra lại quỹ/phòng với NCC.']
          };
        }
        return { ok: true, restoredStatus: 'confirmed', order: { status: 'confirmed' } };
      },
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  // Verify IMG_08 Mobile card structure for TIMESBK0127
  const card1 = env.host.querySelector('.tt-ol-card.is-ktth-t35[data-order-code="TIMESBK0127"]');
  assert.ok(card1, 'KTTH mobile card rendered');
  assert.ok(card1.querySelector('.tt-ol-ktth-card-top-right [data-action="toggle-order-lock"]'), 'Khóa đơn next to ... in mobile header');
  assert.equal(card1.querySelector('.tt-ol-src-pill').textContent.trim(), 'Nguồn công ty');
  assert.ok(card1.querySelector('.tt-ol-ktth-stay-box [data-action="open-order-edit"]'), 'Sửa › inside pink stay box');

  const gridCells = Array.from(card1.querySelectorAll('.tt-ol-ktth-mfin-grid[data-ktth-mobile-grid="4x2"] .tt-ol-ktth-mfin-cell'));
  assert.equal(gridCells.length, 8, '4x2 mobile financial grid has 8 cells');
  assert.deepEqual(
    gridCells.map((c) => c.querySelector('.tt-ol-ktth-mfin-k').textContent.trim()),
    ['Phải thu', 'Đã thu', 'Còn phải thu', 'Phải chi', 'Đã chi', 'Còn phải chi', 'LN dự kiến', 'LN thực tế']
  );

  // IMG_09 Menu on ACTIVE order TIMESBK0127: Yêu cầu xuất VAT, Phiếu thu, Phiếu chi, Tạo QR, Hủy đơn (NO Hoàn hủy)
  // v6.11.68 Addendum 11:22: menu portals to #tt-ops-root / doc.body so it floats above floating summary bar
  card1.querySelector('.tt-ol-more-btn').click();
  await tick(20);
  const menuActive = env.doc.querySelector('.tt-ol-action-menu.is-ktth-t35[data-menu-order="TIMESBK0127"]');
  assert.ok(menuActive);
  const activeMenuLabels = Array.from(menuActive.querySelectorAll('.tt-ol-action-item')).map((b) => b.textContent.trim());
  // v6.11.69 Group 4: added in-place 'Xem mail / Phản hồi NCC' & 'Gửi CODE cho khách' above Hủy đơn
  assert.deepEqual(activeMenuLabels, ['Yêu cầu xuất VAT', 'Phiếu thu', 'Phiếu chi', 'Tạo QR', 'Xem mail / Phản hồi NCC', 'Gửi CODE cho khách', 'Hủy đơn']);
  assert.equal(menuActive.querySelector('[data-menu-action="uncancel-order"]'), null);
  assert.ok(menuActive.querySelector('[data-menu-action="cancel-order"]').classList.contains('is-danger'));

  // IMG_09 Menu on CANCELLED order TIMESBK0327: last item switches to Hoàn hủy (NO Hủy đơn)
  const card3 = env.host.querySelector('.tt-ol-card.is-ktth-t35[data-order-code="TIMESBK0327"]');
  assert.equal(card3.querySelector('.tt-ol-src-pill'), null, 'Legacy empty source has no pill on mobile');
  card3.querySelector('.tt-ol-more-btn').click();
  await tick(20);
  const menuCancelled = env.doc.querySelector('.tt-ol-action-menu.is-ktth-t35[data-menu-order="TIMESBK0327"]');
  assert.ok(menuCancelled);
  assert.equal(menuCancelled.querySelector('[data-menu-action="cancel-order"]'), null);
  const uncancelBtn = menuCancelled.querySelector('[data-menu-action="uncancel-order"]');
  assert.ok(uncancelBtn && uncancelBtn.textContent.trim() === 'Hoàn hủy');
  assert.ok(uncancelBtn.classList.contains('is-danger'));

  // Test 409 refund disbursed hard-block error display first
  uncancelMode = 'block_409';
  uncancelBtn.click();
  await tick(20);
  const modal = env.doc.querySelector('[data-modal="uncancel-order"]');
  assert.ok(modal, 'Uncancel confirmation modal opened');
  assert.ok(modal.querySelector('[data-uncancel-policy-notice="true"]'), 'Policy reminder shown');
  const reasonTa = modal.querySelector('[data-field="uncancel-reason"]');
  reasonTa.value = 'Khách xác nhận vẫn đi';
  modal.querySelector('[data-action="confirm-uncancel-order"]').click();
  await tick(45);
  const errBox = modal.querySelector('[data-uncancel-error="true"]');
  assert.ok(errBox, '409 refund block error displayed clearly');
  assert.equal(errBox.getAttribute('data-uncancel-error-code'), 'UNCANCEL_BLOCKED_REFUND_DISBURSED');

  // Test 2-step soft-warning confirmation -> restores status to confirmed
  uncancelMode = 'warn_then_ok';
  modal.querySelector('[data-action="confirm-uncancel-order"]').click();
  await tick(45);
  assert.ok(modal.querySelector('[data-uncancel-warnings="true"]'), 'Soft warnings displayed before final commit');
  modal.querySelector('[data-action="confirm-uncancel-order"]').click();
  await tick(45);
  assert.equal(env.doc.querySelector('[data-modal="uncancel-order"]'), null, 'Modal closes after confirmed uncancel');
  assert.equal(uncancelCalls[uncancelCalls.length - 1].acknowledgeWarnings, true);
  assert.equal(uncancelCalls[uncancelCalls.length - 1].orderCode, 'TIMESBK0327');

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC04: M35.17 Sales Approved Mode — 100% Preservation + Customer Source Line & Filter
// ============================================================================

test('TC04: M35.17 Sales Approved mode preserves 100% Desktop/Mobile columns, adds ONLY Nguồn khách line & Bộ lọc option, hides Đã chi/Khóa/Hoàn hủy', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const listCalls = [];
  const env = makeDomEnv(1366, 768);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: {
      email: 'salesa@timestravel.vn',
      staffId: 'NV011',
      isSales: true
    },
    client: {
      listOrders: async (filter) => {
        listCalls.push(filter);
        return { ok: true, orders: sampleT35Orders() };
      },
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const root = env.host.querySelector('.tt-ol-root');
  assert.equal(root.getAttribute('data-layout-mode'), 'sales_approved');
  // v6.11.68 Addendum 11:28 (03-Loc-gon-tat-ca-truong.png): Nguồn khách stays outside in toolbar for ALL roles
  assert.ok(env.host.querySelector('select[data-action="quick-customer-source-filter"]'), 'Nguồn khách dropdown sits outside filter drawer for all roles');

  // Exact 7 preserved Sales columns & widths (256|192|242|184|184|214|44 = 1316px)
  const table = env.host.querySelector('table.tt-ol-table');
  const ths = Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent.trim());
  assert.deepEqual(ths, ['Mã đơn / Dịch vụ', 'CI \u2013 CO / CODE', 'Thu khách', 'Tổng phải chi', 'Lợi nhuận', 'Trạng thái / Thao tác', '']);
  const widths = Array.from(table.querySelectorAll('colgroup col')).map((c) => Number(c.getAttribute('data-width-px')));
  assert.deepEqual(widths, [256, 192, 242, 184, 184, 214, 44]);

  // Sales hides Đã chi / Thực chi, Khóa đơn, Hoàn hủy
  assert.equal((env.host.textContent || '').includes('Đã chi'), false, 'Sales MUST hide Đã chi');
  assert.equal((env.host.textContent || '').includes('Thực chi'), false, 'Sales MUST hide Thực chi');
  assert.equal(env.host.querySelector('[data-action="toggle-order-lock"]'), null, 'Sales has NO Khóa đơn toggle button');

  // Sales shows mint Nguồn khách line ONLY when order has source (NOT on legacy empty order!)
  const salesRow1 = table.querySelector('tbody tr[data-order-code="TIMESBK0127"]');
  const salesRow3 = table.querySelector('tbody tr[data-order-code="TIMESBK0327"]');
  assert.equal(salesRow1.querySelector('.tt-ol-src-pill').textContent.trim(), 'Nguồn công ty');
  assert.equal(salesRow3.querySelector('.tt-ol-src-pill'), null, 'Sales legacy empty order has NO fake source line');

  // Sales mobile card preserves 2-col financial grid (NOT 4x2) + adds source pill only when present
  const mobCard1 = env.host.querySelector('.tt-ol-card[data-order-code="TIMESBK0127"]');
  assert.equal(mobCard1.classList.contains('is-ktth-t35'), false);
  assert.ok(mobCard1.querySelector('.tt-ol-mfin-grid'), 'Sales keeps 2-col mobile financial grid');
  assert.equal(mobCard1.querySelector('.tt-ol-ktth-mfin-grid'), null);
  assert.equal(mobCard1.querySelector('.tt-ol-src-pill').textContent.trim(), 'Nguồn công ty');

  // Sales '...' menu on cancelled order has NO Hoàn hủy / Hủy đơn (portaled to #tt-ops-root / doc)
  const mobCard3 = env.host.querySelector('.tt-ol-card[data-order-code="TIMESBK0327"]');
  mobCard3.querySelector('.tt-ol-more-btn').click();
  await tick(20);
  const salesMenu3 = env.doc.querySelector('.tt-ol-action-menu[data-menu-order="TIMESBK0327"]');
  assert.ok(salesMenu3, 'Sales action menu renders in portal');
  assert.equal(salesMenu3.querySelector('[data-menu-action="uncancel-order"]'), null, 'Sales NEVER sees Hoàn hủy');
  assert.equal(salesMenu3.querySelector('[data-menu-action="cancel-order"]'), null, 'Sales NEVER sees direct Hủy đơn');

  // Addendum 11:28 (03-Loc-gon-tat-ca-truong.png): Nguồn khách sits outside filter drawer with Tất cả + 6 canonical sources & filters Sales list cleanly
  const srcSel = env.host.querySelector('select[data-action="quick-customer-source-filter"]');
  assert.ok(srcSel, 'Sales toolbar includes outside Nguồn khách select');
  assert.deepEqual(
    Array.from(srcSel.options).map((o) => [o.value, o.textContent.trim()]),
    [
      ['', 'Nguồn khách'],
      ['company', 'Nguồn công ty'],
      ['personal', 'Nguồn cá nhân'],
      ['online_web', 'Nguồn online (từ Web)'],
      ['tiktok', 'Nguồn TikTok'],
      ['fanpage', 'Nguồn Fanpage'],
      ['zalo_oa', 'Nguồn Zalo OA']
    ]
  );
  srcSel.value = 'online_web';
  srcSel.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  await tick(55);
  assert.deepEqual(
    Array.from(env.host.querySelectorAll('table.tt-ol-table tbody tr')).map((r) => r.getAttribute('data-order-code')),
    ['TIMESBK0227']
  );
  assert.equal(listCalls[listCalls.length - 1].customerSource, 'online_web');

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC05: M35.16 Clickable VAT Badge Opens Read-Only Quick-View Modal in Place
// ============================================================================

test('TC05: M35.16 clicking VAT badge opens read-only quick-view modal (inline vatSummary & getOrderVatSummary fallback, never guestRepName, 0 nav)', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  let navCalls = 0;
  const vatFetchCalls = [];
  const env = makeDomEnv(1366, 768);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: {
      email: 'salesa@timestravel.vn',
      staffId: 'NV011',
      isSales: true
    },
    navigate: () => { navCalls += 1; },
    onOpenOrderDetail: () => { navCalls += 1; },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleT35Orders() }),
      getOrderVatSummary: async (orderCode) => {
        vatFetchCalls.push(orderCode);
        return {
          ok: true,
          summary: {
            orderCode,
            status: 'issued',
            buyerType: 'individual',
            buyerName: 'NGUYỄN VĂN XUẤT HÓA ĐƠN',
            requestedInvoiceAmount: 4500000,
            invoiceContent: 'Dịch vụ nghỉ dưỡng cá nhân',
            invoiceNumber: '0000777',
            issuedDate: '2026-12-28'
          }
        };
      },
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  // TIMESBK0227 has NO VAT -> no VAT button
  const row2 = env.host.querySelector('table tbody tr[data-order-code="TIMESBK0227"]');
  assert.equal(row2.querySelector('[data-action="open-vat-quick-view"]'), null);

  // Case 1: TIMESBK0127 has inline vatSummary -> opens immediately with 0 extra fetch, shows company name (NOT guestRepName) & partial VAT amount 12.000.000đ
  const vatBtn1 = env.host.querySelector('table tbody tr[data-order-code="TIMESBK0127"] button[data-action="open-vat-quick-view"]');
  assert.ok(vatBtn1);
  vatBtn1.click();
  await tick(30);

  const modal1 = env.doc.querySelector('[data-vat-quick-view-modal="true"]');
  assert.ok(modal1, 'VAT Quick-View modal opened in place');
  assert.equal(navCalls, 0, 'Clicking VAT MUST NOT navigate away');
  assert.equal(vatFetchCalls.length, 0, 'Inline vatSummary avoids redundant fetch');
  assert.equal(modal1.querySelector('[data-vat-qv-field="requestedInvoiceAmount"]').textContent.trim(), '12.000.000đ');
  assert.equal(modal1.querySelector('[data-vat-qv-field="recipientName"]').textContent.trim(), 'CÔNG TY TNHH HÓA ĐƠN CHUẨN');
  assert.equal((modal1.textContent || '').includes('Khách Lưu Trú Không Phải Tên VAT'), false, 'MUST NEVER fall back to guestRepName');
  assert.equal(modal1.querySelector('[data-vat-qv-field="taxCode"]').textContent.trim(), '0100109106');
  assert.equal(modal1.querySelector('[data-vat-qv-field="invoiceContent"]').textContent.trim(), 'Dịch vụ lưu trú hội nghị tháng 12');

  modal1.querySelector('[data-action="close-vat-quick-view"]').click();
  await tick(20);
  assert.equal(env.doc.querySelector('[data-vat-quick-view-modal="true"]'), null, 'Closes cleanly via ×');

  // Case 2: TIMESBK0327 has no inline vatSummary -> fetches getOrderVatSummary('TIMESBK0327')
  const vatBtn3 = env.host.querySelector('table tbody tr[data-order-code="TIMESBK0327"] button[data-action="open-vat-quick-view"]');
  assert.ok(vatBtn3);
  vatBtn3.click();
  await tick(50);
  assert.deepEqual(vatFetchCalls, ['TIMESBK0327']);
  const modal3 = env.doc.querySelector('[data-vat-quick-view-modal="true"]');
  assert.ok(modal3);
  assert.equal(modal3.querySelector('[data-vat-qv-field="recipientName"]').textContent.trim(), 'NGUYỄN VĂN XUẤT HÓA ĐƠN');
  assert.equal(modal3.querySelector('[data-vat-qv-field="requestedInvoiceAmount"]').textContent.trim(), '4.500.000đ');
  assert.equal(navCalls, 0);

  modal3.querySelector('[data-action="close-vat-quick-view"]').click();
  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC06: M35.12 Excel Export & Zero Emoji / Zero CDN Hygiene
// ============================================================================

test('TC06: M35.12 Sales/Accounting Excel export uses [$-409]#,##0 comma numbers (incl. negative) & ZERO Unicode Emoji / CDN', async () => {
  const listMod = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  const xlsxMod = await loadEsm('src', 'utils', 'OpsXlsxBuilder.js');

  const spec = listMod.buildSalesExport14WorkbookSpec([
    {
      orderCode: 'TIMESBK9901',
      primaryServiceName: 'Khách sạn Test',
      totalReceivable: 5000000,
      totalPayable: 5250000,
      orderProfit: -250000,
      actualReceived: 5000000,
      customerSource: 'zalo_oa',
      bookedDate: '2026-12-28'
    },
    {
      orderCode: 'TIMESBK9902',
      primaryServiceName: 'Khách sạn Legacy',
      totalReceivable: 0,
      totalPayable: 0,
      orderProfit: 0,
      actualReceived: 0,
      customerSource: '',
      bookedDate: '2026-12-29'
    }
  ], { tabName: 'T12 EXPORT' });

  assert.equal(spec.rows[0].profitVnd, -250000, 'Preserves negative integer adjustment');
  assert.equal(spec.rows[0].customerSource, 'Nguồn Zalo OA');
  assert.equal(spec.rows[1].customerSource, '', 'Legacy empty source stays empty in export');
  assert.equal(spec.rows[1].totalReceivableVnd, 0);

  const bytes = xlsxMod.buildOpsWorkbookXlsx({
    sheets: [{ name: spec.tabName, columns: spec.columns, rows: spec.rows, summaryTopRow: spec.summaryTopRow }],
    canViewFinancialColumns: true,
    canViewNet: true,
    canViewCommission: true,
    canViewActualPaid: false
  });
  const xmlText = Buffer.from(bytes).toString('utf8');
  assert.ok(xmlText.includes('[$-409]#,##0;-[$-409]#,##0;0'), 'Styles XML uses comma integer accounting format');
  assert.ok(xmlText.includes('<v>-250000</v>'), 'Worksheet writes numeric negative integer value');

  // Hygiene: ZERO Unicode Emoji & ZERO External CDN across owned files
  for (const rel of OWNED_FILES) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN URL found in ${rel}`);
  }
});
