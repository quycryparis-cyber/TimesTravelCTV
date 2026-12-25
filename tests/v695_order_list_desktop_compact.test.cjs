'use strict';

/**
 * Times Travel CTV v6.9.5 (Thẻ 23 Đợt 3 — worker-order-list)
 * End-to-end tests covering:
 *   1. T23-M09 + [9.1]: 4-role Desktop 1-row compact Order List (0 horizontal scroll at 1280/1366/1440px)
 *      - General Accountant (NV005 — img_21): 10 cols with ONLY 1 profit col (LN dự kiến), Duyệt/K.duyệt, Bình luận, ...
 *      - Founder / SuperAdmin (img_22): 11 cols with BOTH LN dự kiến & LN thực tế (— when uncollected)
 *      - Manager (img_23): 11 cols with BOTH LN dự kiến & LN thực tế + branch scope lock & label
 *      - Payment Accountant (NV007 — img_24): 10 cols with Phải trả NCC / Đã chi / Còn phải trả / Hạn thanh toán (Đến hạn/Sắp đến hạn/Đã chi đủ) & ZERO LN/Hoa hồng
 *      - Preserves NV006 Tax Accountant VAT isolation & Sales compact layout
 *   2. T23-M11.08: Distinct cancel badges (CHỜ DUYỆT HỦY amber #B45309/#FEF3C7, ĐÃ HỦY red #B91C1C/#FEE2E2 + dark-red left border, HỦY MỘT PHẦN orange #C2410C/#FFEDD5) + unread/new comment dot & badge (.is-has-new-comment)
 *   3. T23-M11.09: OpsOrderDetailView synchronized Email đặt phòng (To/CC) vs Email đặt dịch vụ (To/CC) labels
 *   4. Hygiene: Zero Unicode Emoji & Zero external CDN across owned files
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
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const OWNED_FILES = [
  'src/views/ops/OpsOrderListView.js',
  'src/views/ops/OpsOrderDetailView.js',
  'tests/v695_order_list_desktop_compact.test.cjs'
];

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

function makeDomEnv(width = 1280) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 800 });
  win.innerWidth = width;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);
  return { win, doc, root, host };
}

function isoOffsetDaysVn(deltaDays) {
  const vnNow = new Date(Date.now() + 7 * 3600_000 + deltaDays * 86400_000);
  const y = vnNow.getUTCFullYear();
  const m = String(vnNow.getUTCMonth() + 1).padStart(2, '0');
  const d = String(vnNow.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function sampleOrdersFixture() {
  const dueTodayIso = isoOffsetDaysVn(0);
  const dueSoonIso = isoOffsetDaysVn(2);
  const paidFullIso = isoOffsetDaysVn(1);
  return [
    {
      orderCode: 'TIMESBK0001',
      orderName: 'KHÁCH SẠN A',
      primaryServiceName: 'KHÁCH SẠN A',
      orderType: 'BOOKING',
      status: 'confirmed',
      guestRepName: 'Khách mẫu 1',
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      salesEmail: 'sales.a@timestravel.vn',
      salesName: 'Nguyễn Thị Phương Thảo',
      bookedDate: '2026-12-20',
      checkIn: '2027-01-05',
      checkOut: '2027-01-07',
      primarySupplierCodeRef: 'MAU1',
      totalReceivable: 3500000,
      actualReceived: 0,
      remainingReceivable: 3500000,
      totalPayable: 2500000,
      actualPaid: 0,
      orderProfit: 1000000,
      supplierPaymentDueDate: dueTodayIso,
      commissionStatus: 'pending',
      unreadCommentsCount: 2,
      hasUnreadComments: true,
      commentsCount: 2
    },
    {
      orderCode: 'TIMESBK0002',
      orderName: 'COMBO ĐÀ NẴNG',
      primaryServiceName: 'COMBO ĐÀ NẴNG',
      orderType: 'BOOKING',
      status: 'confirmed',
      guestRepName: 'Khách mẫu 2',
      branch: 'Hà Nội',
      branchCode: 'VPHN',
      salesEmail: 'sales.b@timestravel.vn',
      salesName: 'Trần Hoàng Minh Khôi',
      bookedDate: '2026-12-21',
      checkIn: '2027-01-06',
      checkOut: '2027-01-08',
      primarySupplierCodeRef: 'MAU2',
      totalReceivable: 12400000,
      actualReceived: 8000000,
      remainingReceivable: 4400000,
      totalPayable: 10200000,
      actualPaid: 5000000,
      orderProfit: 2200000,
      supplierPaymentDueDate: dueSoonIso,
      commissionStatus: 'pending',
      commentsCount: 0,
      unreadCommentsCount: 0,
      hasUnreadComments: false
    },
    {
      orderCode: 'TIMESBK0003',
      orderName: 'KHÁCH SẠN B',
      primaryServiceName: 'KHÁCH SẠN B',
      orderType: 'BOOKING',
      status: 'draft_unsent',
      guestRepName: 'Khách mẫu 3',
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      salesEmail: 'sales.c@timestravel.vn',
      salesName: 'Lê Ngọc Anh',
      bookedDate: '2026-12-22',
      checkIn: '2027-01-08',
      checkOut: '2027-01-10',
      primarySupplierCodeRef: '',
      totalReceivable: 4900000,
      actualReceived: 4900000,
      remainingReceivable: 0,
      totalPayable: 3800000,
      actualPaid: 3800000,
      orderProfit: 1100000,
      supplierPaymentDueDate: paidFullIso,
      commissionStatus: 'approved',
      vatStatus: 'issued',
      invoiceStatus: 'issued',
      invoiceNumber: '00001888',
      commentsCount: 1,
      unreadCommentsCount: 0,
      hasUnreadComments: false
    }
  ];
}

// ============================================================================
// 1. PURE HELPERS & 6-PRESET WIDTH BUDGETS
// ============================================================================

test('v6.9.5 [1/8] Pure helpers: 6 desktop column presets sum strictly to 100%, realized profit & payment due resolvers are accurate', async () => {
  const mod = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  const presets = mod.DESKTOP_ORDER_LIST_COLUMNS_BY_PRESET;

  for (const [name, cols] of Object.entries(presets)) {
    const sum = cols.reduce((acc, c) => acc + parseFloat(String(c.width).replace('%', '')), 0);
    assert.ok(Math.abs(sum - 100) < 0.01, `Preset ${name} column widths must sum to 100%, got ${sum}%`);
  }

  assert.equal(presets.accountant_general.length, 10);
  assert.equal(presets.founder.length, 11);
  assert.equal(presets.manager.length, 11);
  assert.equal(presets.accountant_payment.length, 10);
  assert.equal(presets.accountant_tax.length, 7);
  assert.equal(presets.sales.length, 8);

  // Role preset classifier
  assert.equal(mod.resolveOrderListDesktopPreset({ staffId: 'NV005', isAccountant: true }), 'accountant_general');
  assert.equal(mod.resolveOrderListDesktopPreset({ isSuperAdmin: true }), 'founder');
  assert.equal(mod.resolveOrderListDesktopPreset({ pilotPersonaActive: 'founder', isSuperAdmin: true }), 'founder');
  assert.equal(mod.resolveOrderListDesktopPreset({ isManager: true, branchCode: 'VPĐN' }), 'manager');
  assert.equal(mod.resolveOrderListDesktopPreset({ staffId: 'NV007', isPaymentAccountant: true }), 'accountant_payment');
  assert.equal(mod.resolveOrderListDesktopPreset({ staffId: 'NV006', isTaxAccountant: true }), 'accountant_tax');
  assert.equal(mod.resolveOrderListDesktopPreset({ isSales: true }), 'sales');

  // Realized profit: uncollected -> '—', collected -> exact value, cancelled -> '—'
  const rUnpaid = mod.resolveOrderRealizedProfit({
    status: 'confirmed',
    totalReceivable: 12400000,
    actualReceived: 8000000,
    remainingReceivable: 4400000,
    totalPayable: 10200000,
    actualPaid: 5000000
  });
  assert.equal(rUnpaid.isAvailable, false);
  assert.equal(rUnpaid.display, '\u2014');

  const rPaid = mod.resolveOrderRealizedProfit({
    status: 'confirmed',
    totalReceivable: 4900000,
    actualReceived: 4900000,
    remainingReceivable: 0,
    totalPayable: 3800000,
    actualPaid: 3800000
  });
  assert.equal(rPaid.isAvailable, true);
  assert.equal(rPaid.value, 1100000);
  assert.equal(rPaid.display, '1.100.000');

  // Payment due display
  const nowRef = Date.parse('2027-01-03T05:00:00.000Z'); // 2027-01-03 12:00 GMT+7
  const dueNow = mod.resolvePaymentDueDisplay({
    totalPayable: 2500000,
    actualPaid: 0,
    supplierPaymentDueDate: '2027-01-03'
  }, nowRef);
  assert.equal(dueNow.variant, 'due');
  assert.equal(dueNow.label, 'Đến hạn');
  assert.equal(dueNow.dateText, '03/01/2027');

  const dueSoon = mod.resolvePaymentDueDisplay({
    totalPayable: 7000000,
    actualPaid: 1000000,
    supplierPaymentDueDate: '2027-01-05'
  }, nowRef);
  assert.equal(dueSoon.variant, 'due_soon');
  assert.equal(dueSoon.label, 'Sắp đến hạn');

  const paidFull = mod.resolvePaymentDueDisplay({
    totalPayable: 3800000,
    actualPaid: 3800000,
    supplierPaymentDueDate: '2027-01-06'
  }, nowRef);
  assert.equal(paidFull.variant, 'paid_full');
  assert.equal(paidFull.label, 'Đã chi đủ');
});

// ============================================================================
// 2. GENERAL ACCOUNTANT (NV005 — IMG_21): 10 COLS, 1 PROFIT COL (LN DỰ KIẾN)
// ============================================================================

test('v6.9.5 [2/8] T23-M09 [9.1] General Accountant (NV005 — img_21): exact 10 compact cols, ONLY 1 profit col (LN dự kiến), stacked 3 cells, Duyệt/K.duyệt & footer note', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const env = makeDomEnv(1280);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: {
      email: 'ktth@timestravel.vn',
      staffId: 'NV005',
      staffRole: 'accountant_general',
      isAccountant: true,
      isGeneralAccountant: true,
      canSeeActualPaid: true
    },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleOrdersFixture() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const headers = Array.from(env.host.querySelectorAll('table.tt-ol-table thead th')).map((th) => th.textContent.trim());
  assert.deepEqual(headers, [
    'Mã đơn / Dịch vụ',
    'Nhận - trả / CODE',
    'VP / Sales',
    'Phải thu',
    'Đã thu',
    'Còn thu',
    'Tổng chi',
    'Đã chi',
    'LN dự kiến',
    'Trạng thái / Thao tác'
  ]);
  assert.equal(headers.includes('LN thực tế'), false, 'General Accountant MUST NOT show LN thực tế column');

  const row1 = env.host.querySelector('table.tt-ol-table tbody tr[data-order-code="TIMESBK0001"]');
  assert.ok(row1);
  // Col 1: stacked orderCode + service + customer
  assert.ok(row1.querySelector('.tt-ol-code-link').textContent.includes('TIMESBK0001'));
  assert.equal(row1.querySelector('.tt-ol-td-svc').textContent.trim(), 'KHÁCH SẠN A');
  assert.ok(row1.querySelector('.tt-ol-td-guest').textContent.includes('Khách mẫu 1'));
  // Col 2: compact DD/MM - DD/MM/YYYY + CODE pill
  assert.equal(row1.querySelector('.tt-ol-td-date').textContent.trim(), '05/01 - 07/01/2027');
  assert.ok(row1.querySelector('.tt-ol-code-pill.is-ready').textContent.includes('CODE: MAU1'));
  // Col 3: VP bold line 1 + full Sales name line 2 (not truncated)
  assert.equal(row1.querySelector('.tt-ol-td-office').textContent.trim(), 'VP Đà Nẵng');
  assert.equal(row1.querySelector('.tt-ol-td-sales').textContent.trim(), 'Nguyễn Thị Phương Thảo');
  // Còn thu > 0 red alert; LN dự kiến emerald profit
  const remCell = row1.querySelector('td[data-col-key="remaining_receivable"]');
  assert.equal(remCell.classList.contains('tt-ol-num-alert'), true);
  assert.equal(remCell.textContent.trim(), '3.500.000');
  const expProfitCell = row1.querySelector('td[data-col-key="expected_profit"]');
  assert.equal(expProfitCell.classList.contains('tt-ol-num-profit'), true);
  assert.equal(expProfitCell.textContent.trim(), '1.000.000');
  // Quick Duyệt / K.duyệt buttons & Bình luận & ... menu
  assert.ok(row1.querySelector('[data-comm-action="approved"]'));
  assert.ok(row1.querySelector('[data-comm-action="rejected"]'));
  assert.ok(row1.querySelector('[data-action="open-order-comments"]'));
  assert.ok(row1.querySelector('.tt-ol-more-btn'));
  // Export & footer note preserved
  assert.ok(env.host.querySelector('[data-action="export-my-orders-xlsx"]'));
  assert.ok(env.host.querySelector('[data-action="export-my-orders-gsheet"]'));
  assert.ok(env.host.querySelector('[data-tab="ctv-requests"]'));
  assert.equal(
    env.host.querySelector('.tt-ol-foot-note-desktop').textContent.trim(),
    'Đơn vị: VND. Bấm mã đơn để mở chi tiết.'
  );

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// 3. FOUNDER (IMG_22) & MANAGER (IMG_23): 11 COLS WITH LN DỰ KIẾN + LN THỰC TẾ
// ============================================================================

test('v6.9.5 [3/8] T23-M09 [9.1] Founder (img_22) & Branch Manager (img_23): exact 11 cols (both LN dự kiến & LN thực tế, — when uncollected, Manager branch lock)', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  // 3a. Founder
  resetOpsOrderListState();
  const envFounder = makeDomEnv(1366);
  const hFounder = await renderOpsOrderListView(envFounder.host, {
    doc: envFounder.doc,
    actor: {
      email: 'founder@timestravel.vn',
      isSuperAdmin: true,
      isFounderViewer: true,
      canSeeActualPaid: true
    },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleOrdersFixture() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const founderHeaders = Array.from(envFounder.host.querySelectorAll('table.tt-ol-table thead th')).map((th) => th.textContent.trim());
  assert.deepEqual(founderHeaders, [
    'Mã đơn / Dịch vụ',
    'Nhận - trả / CODE',
    'VP / Sales',
    'Phải thu',
    'Đã thu',
    'Còn thu',
    'Tổng chi',
    'Đã chi',
    'LN dự kiến',
    'LN thực tế',
    'Trạng thái / Thao tác'
  ]);
  const fRow1 = envFounder.host.querySelector('tr[data-order-code="TIMESBK0001"]');
  const fRow3 = envFounder.host.querySelector('tr[data-order-code="TIMESBK0003"]');
  assert.equal(fRow1.querySelector('td[data-col-key="expected_profit"]').textContent.trim(), '1.000.000');
  assert.equal(fRow1.querySelector('td[data-col-key="realized_profit"]').textContent.trim(), '\u2014', 'Uncollected order must show — for LN thực tế');
  assert.equal(fRow3.querySelector('td[data-col-key="expected_profit"]').textContent.trim(), '1.100.000');
  assert.equal(fRow3.querySelector('td[data-col-key="realized_profit"]').textContent.trim(), '1.100.000', 'Fully collected order must show realized profit');
  assert.equal(envFounder.host.querySelectorAll('table.tt-ol-table tbody tr').length, 3, 'Founder sees all branches');
  assert.equal(fRow1.querySelector('[data-comm-action="approved"]'), null, 'Founder row stays compact without inline Duyệt/K.duyệt clutter');
  hFounder.destroy();
  await envFounder.win.happyDOM.close();

  // 3b. Manager scoped to VP Đà Nẵng (VPĐN)
  resetOpsOrderListState();
  const envMgr = makeDomEnv(1440);
  const hMgr = await renderOpsOrderListView(envMgr.host, {
    doc: envMgr.doc,
    actor: {
      email: 'mgr.dn@timestravel.vn',
      staffRole: 'manager',
      isManager: true,
      canViewAllBranches: false,
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      canSeeActualPaid: true
    },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleOrdersFixture() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const mgrHeaders = Array.from(envMgr.host.querySelectorAll('table.tt-ol-table thead th')).map((th) => th.textContent.trim());
  assert.deepEqual(mgrHeaders, founderHeaders, 'Manager has same 11 cols including LN dự kiến & LN thực tế');
  const scopePill = envMgr.host.querySelector('.tt-ol-scope-pill');
  assert.ok(scopePill && scopePill.textContent.trim() === 'VP Đà Nẵng', 'Manager scope pill displays full branch label VP Đà Nẵng');
  const mgrRows = Array.from(envMgr.host.querySelectorAll('table.tt-ol-table tbody tr')).map((tr) => tr.getAttribute('data-order-code'));
  assert.deepEqual(mgrRows, ['TIMESBK0001', 'TIMESBK0003'], 'Manager branch scope excludes VP Hà Nội order TIMESBK0002');

  hMgr.destroy();
  resetOpsOrderListState();
  await envMgr.win.happyDOM.close();
});

// ============================================================================
// 4. PAYMENT ACCOUNTANT (NV007 — IMG_24), TAX ACCOUNTANT (NV006) & SALES
// ============================================================================

test('v6.9.5 [4/8] T23-M09 [9.1] Payment Accountant (NV007 — img_24): 10 cols with Phải trả NCC & Hạn thanh toán, ZERO LN/Hoa hồng; NV006 VAT & Sales preserved', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  // 4a. NV007 Payment Accountant
  resetOpsOrderListState();
  const envPay = makeDomEnv(1280);
  const hPay = await renderOpsOrderListView(envPay.host, {
    doc: envPay.doc,
    actor: {
      email: 'pay_nv007@timestravel.vn',
      staffId: 'NV007',
      staffRole: 'accountant_payment',
      accountingSubrole: 'accountant_payment',
      isPaymentAccountant: true,
      isAccountant: true,
      canSeeActualPaid: true
    },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleOrdersFixture() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const payHeaders = Array.from(envPay.host.querySelectorAll('table.tt-ol-table thead th')).map((th) => th.textContent.trim());
  assert.deepEqual(payHeaders, [
    'Mã đơn / Dịch vụ',
    'Nhận - trả / CODE',
    'VP / Sales',
    'Phải thu',
    'Đã thu',
    'Phải trả NCC',
    'Đã chi',
    'Còn phải trả',
    'Hạn thanh toán',
    'Trạng thái / Thao tác'
  ]);
  const fullPayText = envPay.host.textContent || '';
  assert.equal(fullPayText.includes('LN dự kiến'), false, 'NV007 must NEVER see LN dự kiến');
  assert.equal(fullPayText.includes('LN thực tế'), false, 'NV007 must NEVER see LN thực tế');
  assert.equal(fullPayText.includes('Lợi nhuận'), false, 'NV007 must NEVER see Lợi nhuận');
  assert.equal(fullPayText.includes('Hoa hồng'), false, 'NV007 must NEVER see Hoa hồng');
  assert.equal(envPay.host.querySelectorAll('[data-comm-status]').length, 0);
  assert.equal(envPay.host.querySelectorAll('[data-comm-action]').length, 0);
  assert.equal(envPay.host.querySelectorAll('.tt-ol-net-warn-chip').length, 0);

  // Verify Còn phải trả & Hạn thanh toán pills (Đến hạn, Sắp đến hạn, Đã chi đủ)
  const pRow1 = envPay.host.querySelector('tr[data-order-code="TIMESBK0001"]');
  const pRow2 = envPay.host.querySelector('tr[data-order-code="TIMESBK0002"]');
  const pRow3 = envPay.host.querySelector('tr[data-order-code="TIMESBK0003"]');
  assert.equal(pRow1.querySelector('td[data-col-key="remaining_payable"]').textContent.trim(), '2.500.000');
  assert.equal(pRow1.querySelector('td[data-col-key="remaining_payable"]').classList.contains('tt-ol-num-alert'), true);
  assert.equal(pRow1.querySelector('[data-payment-due-status="due"]').textContent.trim(), 'Đến hạn');
  assert.equal(pRow2.querySelector('td[data-col-key="remaining_payable"]').textContent.trim(), '5.200.000');
  assert.equal(pRow2.querySelector('[data-payment-due-status="due_soon"]').textContent.trim(), 'Sắp đến hạn');
  assert.equal(pRow3.querySelector('td[data-col-key="remaining_payable"]').textContent.trim(), '0');
  assert.equal(pRow3.querySelector('[data-payment-due-status="paid_full"]').textContent.trim(), 'Đã chi đủ');
  hPay.destroy();
  await envPay.win.happyDOM.close();

  // 4b. NV006 Tax Accountant VAT isolation preserved
  resetOpsOrderListState();
  const envTax = makeDomEnv(1280);
  const hTax = await renderOpsOrderListView(envTax.host, {
    doc: envTax.doc,
    actor: {
      email: 'tax_nv006@timestravel.vn',
      staffId: 'NV006',
      staffRole: 'accountant_tax',
      accountingSubrole: 'accountant_tax',
      isTaxAccountant: true,
      isAccountant: true,
      canSeeActualPaid: false
    },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleOrdersFixture() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const taxHeaders = Array.from(envTax.host.querySelectorAll('table.tt-ol-table thead th')).map((th) => th.textContent.trim());
  assert.deepEqual(taxHeaders, [
    'Mã đơn / Dịch vụ',
    'Nhận - trả / CODE',
    'VP / Sales',
    'Phải thu',
    'Đã thu',
    'Còn thu',
    'Trạng thái / Thao tác'
  ]);
  assert.ok(envTax.host.querySelector('tr[data-order-code="TIMESBK0003"] .ops-vat-badge--issued'), 'NV006 preserves red VAT badge');
  hTax.destroy();
  await envTax.win.happyDOM.close();

  // 4c. Sales compact 8 cols
  resetOpsOrderListState();
  const envSales = makeDomEnv(1280);
  const hSales = await renderOpsOrderListView(envSales.host, {
    doc: envSales.doc,
    actor: { email: 'sales.a@timestravel.vn', name: 'Sales A', isSales: true },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleOrdersFixture() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const salesHeaders = Array.from(envSales.host.querySelectorAll('table.tt-ol-table thead th')).map((th) => th.textContent.trim());
  assert.equal(salesHeaders.length, 8);
  assert.equal(salesHeaders.includes('VP / Sales'), false);
  assert.equal(salesHeaders.includes('Đã chi'), false);
  assert.equal(envSales.host.querySelector('.tt-ol-title').textContent.trim(), 'Đơn của tôi');
  hSales.destroy();
  resetOpsOrderListState();
  await envSales.win.happyDOM.close();
});

// ============================================================================
// 5. COMPACT DESKTOP CSS (ZERO HORIZONTAL OVERFLOW AT 1280/1366/1440PX)
// ============================================================================

test('v6.9.5 [5/8] T23-M09 Compact Desktop CSS: table-layout:fixed, width:100%, overflow-x:visible at >=1024px, 0 min-width forcing overflow & full Sales name wrap', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const env = makeDomEnv(1280);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleOrdersFixture() }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  const styleEl = env.doc.getElementById('tt-ol-v695-compact-style');
  assert.ok(styleEl, 'Scoped compact stylesheet #tt-ol-v695-compact-style must be injected');
  const css = styleEl.textContent || '';
  assert.match(css, /table-layout:\s*fixed/i);
  assert.match(css, /overflow-x:\s*visible/i);
  assert.match(css, /tabular-nums/i);
  assert.match(css, /white-space:\s*nowrap/i);
  assert.match(css, /\.tt-ol-td-sales\{[^}]*white-space:\s*normal[^}]*text-overflow:\s*clip/i, 'Sales name must wrap cleanly without ellipsis truncation');

  const wrap = env.host.querySelector('[data-desktop-compact-wrap="true"]');
  const table = env.host.querySelector('table.tt-ol-table-compact');
  assert.ok(wrap && table);
  assert.equal(table.style.tableLayout, 'fixed');
  assert.equal(table.style.width, '100%');
  assert.equal(table.style.maxWidth, '100%');
  const colWidths = Array.from(table.querySelectorAll('colgroup col')).map((c) => parseFloat(c.style.width));
  const sum = colWidths.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 100) < 0.01, `Rendered <colgroup> must sum to 100%, got ${sum}%`);

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// 6. T23-M11.08: CANCEL STATE COLORS & NEW/UNREAD COMMENT BADGE
// ============================================================================

test('v6.9.5 [6/8] T23-M11.08: Distinct cancel badge colors (CHỜ DUYỆT HỦY amber, ĐÃ HỦY red + dark-red border, HỦY MỘT PHẦN burnt orange) & .is-has-new-comment badge', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const orders = [
    {
      ...sampleOrdersFixture()[0],
      orderCode: 'TIMESBK_PEND_C',
      status: 'confirmed',
      cancelRequestStatus: 'pending_approval',
      hasUnreadComments: true,
      unreadCommentsCount: 3,
      commentsCount: 3
    },
    {
      ...sampleOrdersFixture()[1],
      orderCode: 'TIMESBK_FULL_C',
      status: 'cancelled',
      cancelRequestStatus: 'approved',
      hasUnreadComments: false,
      unreadCommentsCount: 0,
      commentsCount: 0
    },
    {
      ...sampleOrdersFixture()[2],
      orderCode: 'TIMESBK_PART_C',
      status: 'partially_cancelled',
      cancelRequestStatus: 'approved',
      hasUnreadComments: false,
      unreadCommentsCount: 0,
      commentsCount: 2
    }
  ];

  const env = makeDomEnv(1280);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: { email: 'ktth@timestravel.vn', staffId: 'NV005', isAccountant: true, canSeeActualPaid: true },
    client: {
      listOrders: async () => ({ ok: true, orders }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  // Pending cancel -> amber #B45309 / #FEF3C7
  const pendRow = env.host.querySelector('table tr[data-order-code="TIMESBK_PEND_C"]');
  const pendBadge = pendRow.querySelector('[data-cancel-badge="pending_approval"]');
  assert.equal(pendRow.classList.contains('is-cancel-pending'), true);
  assert.equal(pendRow.classList.contains('tt-ops-card-cancelled'), false);
  assert.equal(pendBadge.textContent.trim(), 'CHỜ DUYỆT HỦY');
  assert.match(pendBadge.style.color, /#b45309|rgb\(180,\s*83,\s*9\)/i);
  assert.match(pendBadge.style.background, /#fef3c7|rgb\(254,\s*243,\s*199\)/i);

  // Full cancelled -> deep red #B91C1C / #FEE2E2 + dark-red left border #9F1239
  const fullRow = env.host.querySelector('table tr[data-order-code="TIMESBK_FULL_C"]');
  const fullBadge = fullRow.querySelector('[data-cancel-badge="cancelled"]');
  assert.equal(fullRow.classList.contains('tt-ops-card-cancelled'), true);
  assert.equal(fullRow.classList.contains('is-cancel-approved'), true);
  assert.equal(fullBadge.textContent.trim(), 'ĐÃ HỦY');
  assert.match(fullBadge.style.color, /#b91c1c|rgb\(185,\s*28,\s*28\)/i);
  assert.match(fullBadge.style.background, /#fee2e2|rgb\(254,\s*226,\s*226\)/i);
  assert.match(fullRow.style.borderLeft, /#9f1239|rgb\(159,\s*18,\s*57\)/i);

  // Partial cancelled -> burnt orange #C2410C / #FFEDD5
  const partRow = env.host.querySelector('table tr[data-order-code="TIMESBK_PART_C"]');
  const partBadge = partRow.querySelector('[data-cancel-badge="partially_cancelled"]');
  assert.equal(partRow.classList.contains('tt-ops-card-cancelled'), true);
  assert.equal(partRow.classList.contains('is-cancel-partial'), true);
  assert.equal(partBadge.textContent.trim(), 'HỦY MỘT PHẦN');
  assert.match(partBadge.style.color, /#c2410c|rgb\(194,\s*65,\s*12\)/i);
  assert.match(partBadge.style.background, /#ffedd5|rgb\(255,\s*237,\s*213\)/i);

  // Unread/new comment badges (.is-has-new-comment)
  const pendCmtBtn = pendRow.querySelector('[data-action="open-order-comments"]');
  assert.equal(pendCmtBtn.classList.contains('is-has-new-comment'), true);
  assert.ok(pendCmtBtn.querySelector('.tt-ol-comment-dot'), 'Unread comment renders indicator dot');
  assert.equal(pendCmtBtn.querySelector('.tt-ol-comment-count').textContent.trim(), '3');

  const fullCmtBtn = fullRow.querySelector('[data-action="open-order-comments"]');
  assert.equal(fullCmtBtn.classList.contains('is-has-new-comment'), false, 'Order with 0 comments must NOT have .is-has-new-comment');
  assert.equal(fullCmtBtn.querySelector('.tt-ol-comment-dot'), null);

  const partCmtBtn = partRow.querySelector('[data-action="open-order-comments"]');
  assert.equal(partCmtBtn.classList.contains('is-has-new-comment'), true, 'Order with commentsCount > 0 shows .is-has-new-comment');
  assert.equal(partCmtBtn.querySelector('.tt-ol-comment-count').textContent.trim(), '2');

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// 7. T23-M11.09: OPSORDERDETAILVIEW EMAIL ĐẶT PHÒNG VS EMAIL ĐẶT DỊCH VỤ
// ============================================================================

test('v6.9.5 [7/8] T23-M11.09 OpsOrderDetailView: synchronized Email đặt phòng (To/CC) for hotel/resort/villa vs Email đặt dịch vụ (To/CC) for other services', async () => {
  const { renderOpsOrderDetailView, getSupplierEmailFieldLabels } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  // Pure helper checks
  assert.deepEqual(getSupplierEmailFieldLabels('hotel'), {
    isHotel: true,
    toLabel: 'Email đặt phòng (To)',
    ccLabel: 'Email đặt phòng (CC)',
    shortLabel: 'Email đặt phòng'
  });
  assert.deepEqual(getSupplierEmailFieldLabels('resort'), {
    isHotel: true,
    toLabel: 'Email đặt phòng (To)',
    ccLabel: 'Email đặt phòng (CC)',
    shortLabel: 'Email đặt phòng'
  });
  assert.deepEqual(getSupplierEmailFieldLabels('villa'), {
    isHotel: true,
    toLabel: 'Email đặt phòng (To)',
    ccLabel: 'Email đặt phòng (CC)',
    shortLabel: 'Email đặt phòng'
  });
  for (const svc of ['landtour', 'ticket', 'car', 'flight', 'other']) {
    const lbl = getSupplierEmailFieldLabels(svc);
    assert.equal(lbl.isHotel, false, `${svc} must not be classified as hotel`);
    assert.equal(lbl.toLabel, 'Email đặt dịch vụ (To)');
    assert.equal(lbl.ccLabel, 'Email đặt dịch vụ (CC)');
  }

  const env = makeDomEnv(1280);
  const cleanup = await renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'sales.a@timestravel.vn', name: 'Sales A', isSales: true },
    client: {
      getOrderDetail: async () => ({
        ok: true,
        order: {
          orderCode: 'TIMESBK7701',
          orderName: 'Combo Phú Quốc',
          status: 'confirmed',
          guestRepName: 'Nguyễn Văn A',
          salesEmail: 'sales.a@timestravel.vn',
          totalReceivable: 10000000,
          actualReceived: 0,
          totalPayable: 8000000,
          bookingDate: '2026-12-20',
          isLocked: false
        },
        items: [
          {
            itemId: 'item_hotel_1',
            serviceType: 'hotel',
            supplierName: 'Pullman Phú Quốc',
            checkIn: '2027-01-10',
            checkOut: '2027-01-12',
            nights: 2,
            roomLines: [{ roomName: 'Superior', qty: 1, nights: 2, unitNet: 3000000 }]
          },
          {
            itemId: 'item_car_2',
            serviceType: 'car',
            supplierName: 'Xe đưa đón sân bay',
            checkIn: '2027-01-10',
            checkOut: '2027-01-10',
            nights: 1
          }
        ]
      }),
      listSuppliers: async () => ({ ok: true, suppliers: [] }),
      listOrderComments: async () => ({ ok: true, comments: [], unreadCount: 0 }),
      listVouchers: async () => ({ ok: true, vouchers: [] })
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK7701' });
  await tick(80);

  // 7a. Edit hotel item -> Email đặt phòng (To) & Email đặt phòng (CC)
  env.host.querySelector('[data-action="edit-service"][data-item-id="item_hotel_1"]').click();
  await tick(40);
  const hotelEmailBox = env.host.querySelector('[data-item-email-fields="item_hotel_1"]');
  assert.ok(hotelEmailBox);
  assert.equal(hotelEmailBox.querySelector('[data-email-to-label="true"]').textContent.trim(), 'Email đặt phòng (To)');
  assert.equal(hotelEmailBox.querySelector('[data-email-cc-label="true"]').textContent.trim(), 'Email đặt phòng (CC)');

  // 7b. Edit car item -> Email đặt dịch vụ (To) & Email đặt dịch vụ (CC)
  env.host.querySelector('[data-action="edit-service"][data-item-id="item_car_2"]').click();
  await tick(40);
  const carEmailBox = env.host.querySelector('[data-item-email-fields="item_car_2"]');
  assert.ok(carEmailBox);
  assert.equal(carEmailBox.querySelector('[data-email-to-label="true"]').textContent.trim(), 'Email đặt dịch vụ (To)');
  assert.equal(carEmailBox.querySelector('[data-email-cc-label="true"]').textContent.trim(), 'Email đặt dịch vụ (CC)');

  // 7c. Open "+ Thêm dịch vụ" modal -> default car shows Email đặt dịch vụ, switching to hotel updates to Email đặt phòng
  env.host.querySelector('[data-action="add-service"]').click();
  await tick(40);
  const modalEmailBox = env.root.querySelector('[data-modal-email-fields="true"]');
  assert.ok(modalEmailBox);
  assert.equal(modalEmailBox.querySelector('[data-email-to-label="true"]').textContent.trim(), 'Email đặt dịch vụ (To)');
  assert.equal(modalEmailBox.querySelector('[data-email-cc-label="true"]').textContent.trim(), 'Email đặt dịch vụ (CC)');

  const modalTypeSel = env.root.querySelector('.ops-modal select.ops-select');
  assert.ok(modalTypeSel);
  modalTypeSel.value = 'hotel';
  modalTypeSel.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  await tick(20);
  assert.equal(modalEmailBox.querySelector('[data-email-to-label="true"]').textContent.trim(), 'Email đặt phòng (To)');
  assert.equal(modalEmailBox.querySelector('[data-email-cc-label="true"]').textContent.trim(), 'Email đặt phòng (CC)');

  modalTypeSel.value = 'flight';
  modalTypeSel.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  await tick(20);
  assert.equal(modalEmailBox.querySelector('[data-email-to-label="true"]').textContent.trim(), 'Email đặt dịch vụ (To)');
  assert.equal(modalEmailBox.querySelector('[data-email-cc-label="true"]').textContent.trim(), 'Email đặt dịch vụ (CC)');

  if (typeof cleanup === 'function') cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// 8. HYGIENE: ZERO EMOJI & ZERO EXTERNAL CDN
// ============================================================================

test('v6.9.5 [8/8] Hygiene: Zero Unicode Emoji & Zero External CDN across all 3 owned files', () => {
  for (const rel of OWNED_FILES) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN URL found in ${rel}`);
  }
});
