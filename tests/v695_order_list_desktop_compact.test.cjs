'use strict';

/**
 * Times Travel CTV v6.11.11 (Thẻ 29 Đợt 1 — worker w2-orders-kttt, aligned with v6.9.5)
 * End-to-end tests covering:
 *   1. M04-02..04 Desktop 1366x768 layouts (exact 1316px width sums, 0 horizontal scroll):
 *      - KT tổng hợp (NV005) & Founder (M04-02): 7 cols (224|166|110|215|215|145|241 = 1316px), inline Duyệt/Không duyệt
 *      - Sales & CEO NV002 (M04-03): 6 cols (260|196|246|185|188|241 = 1316px), no VP/Sales, 1-line Tổng phải chi, read-only comm
 *      - Payment Accountant NV007 (M04-04): 7 cols (224|166|116|226|226|155|203 = 1316px), Hạn thanh toán, ZERO Lợi nhuận/Hoa hồng
 *      - Preserves NV006 Tax Accountant VAT isolation & Manager branch scope lock
 *   2. 2-line stay dates (Nhận DD/MM/YYYY + Trả DD/MM/YYYY), 30x30 #FFF4D5/#AE7200 lock icon (no "Đã khóa" text)
 *   3. T23-M11.08: Distinct cancel badges (CHỜ DUYỆT HỦY amber, ĐÃ HỦY red + dark-red border, HỦY MỘT PHẦN orange) & .is-has-new-comment
 *   4. T23-M11.09: OpsOrderDetailView synchronized Email đặt phòng (To/CC) vs Email đặt dịch vụ (To/CC) labels
 *   5. Hygiene: Zero Unicode Emoji & Zero external CDN across owned files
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

function makeDomEnv(width = 1366) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 768 });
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
      isLocked: true,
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
// 1. PURE HELPERS & 6-PRESET 1316PX WIDTH BUDGETS
// ============================================================================

test('v6.9.5 [1/8] Pure helpers: 6 desktop column presets sum strictly to 1316px & 100%, realized profit & payment due resolvers are accurate', async () => {
  const mod = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  const presets = mod.DESKTOP_ORDER_LIST_COLUMNS_BY_PRESET;

  for (const [name, cols] of Object.entries(presets)) {
    const sumPct = cols.reduce((acc, c) => acc + parseFloat(String(c.width).replace('%', '')), 0);
    const sumPx = cols.reduce((acc, c) => acc + Number(c.widthPx || 0), 0);
    assert.ok(Math.abs(sumPct - 100) < 0.05, `Preset ${name} column widths must sum to 100%, got ${sumPct}%`);
    assert.equal(sumPx, 1316, `Preset ${name} pixel widths must sum to 1316px, got ${sumPx}px`);
  }

  assert.deepEqual(presets.accountant_general.map((c) => c.widthPx), [224, 166, 110, 215, 215, 145, 241]);
  assert.deepEqual(presets.founder.map((c) => c.widthPx), [224, 166, 110, 215, 215, 145, 241]);
  assert.deepEqual(presets.sales.map((c) => c.widthPx), [260, 196, 246, 185, 188, 241]);
  assert.deepEqual(presets.accountant_payment.map((c) => c.widthPx), [224, 166, 116, 226, 226, 155, 203]);
  assert.equal(presets.accountant_tax.length, 5);

  // Role preset classifier (including CEO NV002 -> sales M04-03)
  assert.equal(mod.resolveOrderListDesktopPreset({ staffId: 'NV005', isAccountant: true }), 'accountant_general');
  assert.equal(mod.resolveOrderListDesktopPreset({ isSuperAdmin: true }), 'founder');
  assert.equal(mod.resolveOrderListDesktopPreset({ pilotPersonaActive: 'founder', isSuperAdmin: true }), 'founder');
  assert.equal(mod.resolveOrderListDesktopPreset({ staffId: 'NV002', isCeo: true, staffRole: 'ceo' }), 'sales');
  assert.equal(mod.resolveOrderListDesktopPreset({ isManager: true, branchCode: 'VPĐN' }), 'manager');
  assert.equal(mod.resolveOrderListDesktopPreset({ staffId: 'NV007', isPaymentAccountant: true }), 'accountant_payment');
  assert.equal(mod.resolveOrderListDesktopPreset({ staffId: 'NV006', isTaxAccountant: true }), 'accountant_tax');
  assert.equal(mod.resolveOrderListDesktopPreset({ isSales: true }), 'sales');

  // Realized profit helper preserved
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

  // Payment due display (M04-04: DD/MM/YYYY | Đã đủ | Chưa có hạn)
  const nowRef = Date.parse('2027-01-03T05:00:00.000Z');
  const dueNow = mod.resolvePaymentDueDisplay({
    totalPayable: 2500000,
    actualPaid: 0,
    supplierPaymentDueDate: '2027-01-03'
  }, nowRef);
  assert.equal(dueNow.variant, 'due');
  assert.equal(dueNow.displayText, '03/01/2027');

  const paidFull = mod.resolvePaymentDueDisplay({
    totalPayable: 3800000,
    actualPaid: 3800000,
    supplierPaymentDueDate: '2027-01-06'
  }, nowRef);
  assert.equal(paidFull.variant, 'paid_full');
  assert.equal(paidFull.displayText, 'Đã đủ');

  const noDue = mod.resolvePaymentDueDisplay({
    totalPayable: 3800000,
    actualPaid: 0
  }, nowRef);
  assert.equal(noDue.variant, 'none');
  assert.equal(noDue.displayText, 'Chưa có hạn');
});

// ============================================================================
// 2. GENERAL ACCOUNTANT (NV005 — M04-02): 7 COLS 1316PX, 2-LINE DATES, INLINE DUYỆT/KHÔNG DUYỆT
// ============================================================================

test('v6.9.5 [2/8] M04-02 General Accountant (NV005): exact 7 cols (1316px), 2-line stay dates with full year, 30x30 lock icon, inline Duyệt/Không duyệt', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const env = makeDomEnv(1366);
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
    'Nhận – trả / CODE',
    'VP / Sales',
    'Thu khách',
    'Chi NCC',
    'Lợi nhuận',
    'Duyệt hoa hồng'
  ]);

  const row1 = env.host.querySelector('table.tt-ol-table tbody tr[data-order-code="TIMESBK0001"]');
  const row2 = env.host.querySelector('table.tt-ol-table tbody tr[data-order-code="TIMESBK0002"]');
  assert.ok(row1 && row2);

  // Col 1: orderCode + booked date + service + guest
  assert.ok(row1.querySelector('.tt-ol-code-link').textContent.includes('TIMESBK0001'));
  assert.equal(row1.querySelector('.tt-ol-td-svc').textContent.trim(), 'KHÁCH SẠN A');
  assert.ok(row1.querySelector('.tt-ol-td-guest').textContent.includes('Khách mẫu 1'));

  // Lock icon on locked row2: 30x30 #FFF4D5 / #AE7200, NO "Đã khóa" text
  const lockIcon = row2.querySelector('.tt-ol-lock-icon[data-order-locked="true"]');
  assert.ok(lockIcon);
  assert.equal(lockIcon.style.width, '30px');
  assert.equal(lockIcon.style.height, '30px');
  assert.equal(lockIcon.textContent.trim(), '', 'Lock icon must NOT display "Đã khóa" text');
  assert.equal(row1.querySelector('.tt-ol-lock-icon'), null, 'Unlocked row has no lock icon');

  // Col 2: 2 separate lines with full year DD/MM/YYYY + CODE pill
  const stayLines = row1.querySelector('[data-stay-2lines="true"]');
  assert.ok(stayLines);
  assert.ok(stayLines.querySelector('[data-stay-line="checkin"]').textContent.includes('05/01/2027'));
  assert.ok(stayLines.querySelector('[data-stay-line="checkout"]').textContent.includes('07/01/2027'));
  assert.ok(row1.querySelector('.tt-ol-code-pill.is-ready').textContent.includes('MAU1'));

  // Col 3: VP bold line 1 + full Sales name line 2
  assert.equal(row1.querySelector('.tt-ol-td-office').textContent.trim(), 'VP Đà Nẵng');
  assert.equal(row1.querySelector('.tt-ol-td-sales').textContent.trim(), 'Nguyễn Thị Phương Thảo');

  // Stacked Thu khách & Chi NCC + Lợi nhuận
  assert.equal(row1.querySelector('[data-fin-val="remaining_receivable"]').textContent.trim(), '3.500.000');
  assert.equal(row1.querySelector('[data-fin-val="total_payable"]').textContent.trim(), '2.500.000');
  assert.equal(row1.querySelector('td[data-col-key="profit"]').textContent.trim(), '1.000.000');

  // Inline Duyệt / Không duyệt buttons & Bình luận & ... menu
  assert.ok(row1.querySelector('[data-comm-action="approved"]'));
  assert.ok(row1.querySelector('[data-comm-action="rejected"]'));
  assert.ok(row1.querySelector('[data-action="open-order-comments"]'));
  assert.ok(row1.querySelector('.tt-ol-more-btn'));
  assert.equal(
    env.host.querySelector('.tt-ol-foot-note-desktop').textContent.trim(),
    'Đơn vị: VND. Bấm mã đơn để mở chi tiết.'
  );

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// 3. FOUNDER (M04-02) & BRANCH MANAGER (SCOPE LOCK)
// ============================================================================

test('v6.9.5 [3/8] M04-02 Founder & Branch Manager: 7 cols 1316px, Founder inline commission buttons, Manager branch lock', async () => {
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
    'Nhận – trả / CODE',
    'VP / Sales',
    'Thu khách',
    'Chi NCC',
    'Lợi nhuận',
    'Duyệt hoa hồng'
  ]);
  const fRow1 = envFounder.host.querySelector('tr[data-order-code="TIMESBK0001"]');
  assert.equal(fRow1.querySelector('td[data-col-key="profit"]').textContent.trim(), '1.000.000');
  assert.ok(fRow1.querySelector('[data-comm-action="approved"]'), 'Founder has inline Duyệt hoa hồng button per M04-02');
  assert.ok(fRow1.querySelector('[data-comm-action="rejected"]'), 'Founder has inline Không duyệt button per M04-02');
  assert.equal(envFounder.host.querySelectorAll('table.tt-ol-table tbody tr').length, 3, 'Founder sees all branches');
  hFounder.destroy();
  await envFounder.win.happyDOM.close();

  // 3b. Manager scoped to VP Đà Nẵng (VPĐN)
  resetOpsOrderListState();
  const envMgr = makeDomEnv(1366);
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

  const scopePill = envMgr.host.querySelector('.tt-ol-scope-pill');
  assert.ok(scopePill && scopePill.textContent.trim() === 'VP Đà Nẵng', 'Manager scope pill displays VP Đà Nẵng');
  const mgrRows = Array.from(envMgr.host.querySelectorAll('table.tt-ol-table tbody tr')).map((tr) => tr.getAttribute('data-order-code'));
  assert.deepEqual(mgrRows, ['TIMESBK0001', 'TIMESBK0003'], 'Manager branch scope excludes VP Hà Nội order TIMESBK0002');

  hMgr.destroy();
  resetOpsOrderListState();
  await envMgr.win.happyDOM.close();
});

// ============================================================================
// 4. PAYMENT ACCOUNTANT (NV007 — M04-04), TAX ACCOUNTANT (NV006) & SALES (M04-03)
// ============================================================================

test('v6.9.5 [4/8] M04-04 Payment Accountant (NV007), NV006 VAT & M04-03 Sales/CEO presets', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  // 4a. NV007 Payment Accountant (M04-04)
  resetOpsOrderListState();
  const envPay = makeDomEnv(1366);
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
    'Nhận – trả / CODE',
    'VP / Sales',
    'Thu khách',
    'Chi NCC',
    'Hạn thanh toán',
    'Trạng thái / Thao tác'
  ]);
  const fullPayText = envPay.host.textContent || '';
  assert.equal(fullPayText.includes('Lợi nhuận'), false, 'NV007 must NEVER see Lợi nhuận');
  assert.equal(fullPayText.includes('Hoa hồng'), false, 'NV007 must NEVER see Hoa hồng');
  assert.equal(envPay.host.querySelectorAll('[data-comm-status]').length, 0);
  assert.equal(envPay.host.querySelectorAll('[data-comm-action]').length, 0);

  const pRow1 = envPay.host.querySelector('tr[data-order-code="TIMESBK0001"]');
  const pRow3 = envPay.host.querySelector('tr[data-order-code="TIMESBK0003"]');
  assert.equal(pRow1.querySelector('[data-fin-val="remaining_payable"]').textContent.trim(), '2.500.000');
  assert.equal(pRow3.querySelector('[data-payment-due-status="paid_full"]').textContent.trim(), 'Đã đủ');
  hPay.destroy();
  await envPay.win.happyDOM.close();

  // 4b. NV006 Tax Accountant VAT isolation preserved
  resetOpsOrderListState();
  const envTax = makeDomEnv(1366);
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
    'Nhận – trả / CODE',
    'VP / Sales',
    'Thu khách',
    'Trạng thái / Thao tác'
  ]);
  assert.ok(envTax.host.querySelector('tr[data-order-code="TIMESBK0003"] .ops-vat-badge--issued'), 'NV006 preserves red VAT badge');
  hTax.destroy();
  await envTax.win.happyDOM.close();

  // 4c. Sales (M04-03): 6 cols, no VP/Sales, 1-line Tổng phải chi
  resetOpsOrderListState();
  const envSales = makeDomEnv(1366);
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
  assert.deepEqual(salesHeaders, [
    'Mã đơn / Dịch vụ',
    'Nhận – trả / CODE',
    'Thu khách',
    'Tổng phải chi',
    'Lợi nhuận',
    'Trạng thái / Thao tác'
  ]);
  assert.equal(envSales.host.querySelector('.tt-ol-title').textContent.trim(), 'Đơn của tôi');
  hSales.destroy();
  resetOpsOrderListState();
  await envSales.win.happyDOM.close();
});

// ============================================================================
// 5. COMPACT DESKTOP CSS (1316PX ZERO OVERFLOW AT 1366X768)
// ============================================================================

test('v6.9.5 [5/8] Desktop 1316px CSS: table-layout:fixed, width:100%, overflow-x:visible at >=1024px, tabular-nums & full Sales name wrap', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const env = makeDomEnv(1366);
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
  assert.ok(styleEl, 'Scoped stylesheet #tt-ol-v695-compact-style must be injected');
  const css = styleEl.textContent || '';
  assert.match(css, /table-layout:\s*fixed/i);
  assert.match(css, /overflow-x:\s*visible/i);
  assert.match(css, /tabular-nums/i);
  assert.match(css, /white-space:\s*nowrap/i);
  assert.match(css, /\.tt-ol-td-sales\{[^}]*white-space:\s*normal[^}]*text-overflow:\s*clip/i);

  const wrap = env.host.querySelector('[data-desktop-compact-wrap="true"]');
  const table = env.host.querySelector('table.tt-ol-table-compact');
  assert.ok(wrap && table);
  assert.equal(table.style.tableLayout, 'fixed');
  assert.equal(table.style.width, '100%');
  assert.equal(table.style.maxWidth, '1316px');
  const colWidthsPx = Array.from(table.querySelectorAll('colgroup col')).map((c) => Number(c.getAttribute('data-width-px')));
  assert.equal(colWidthsPx.reduce((a, b) => a + b, 0), 1316);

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

  const env = makeDomEnv(1366);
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

  const pendRow = env.host.querySelector('table tr[data-order-code="TIMESBK_PEND_C"]');
  const pendBadge = pendRow.querySelector('[data-cancel-badge="pending_approval"]');
  assert.equal(pendRow.classList.contains('is-cancel-pending'), true);
  assert.equal(pendRow.classList.contains('tt-ops-card-cancelled'), false);
  assert.equal(pendBadge.textContent.trim(), 'CHỜ DUYỆT HỦY');

  const fullRow = env.host.querySelector('table tr[data-order-code="TIMESBK_FULL_C"]');
  const fullBadge = fullRow.querySelector('[data-cancel-badge="cancelled"]');
  assert.equal(fullRow.classList.contains('tt-ops-card-cancelled'), true);
  assert.equal(fullRow.classList.contains('is-cancel-approved'), true);
  assert.equal(fullBadge.textContent.trim(), 'ĐÃ HỦY');

  const partRow = env.host.querySelector('table tr[data-order-code="TIMESBK_PART_C"]');
  const partBadge = partRow.querySelector('[data-cancel-badge="partially_cancelled"]');
  assert.equal(partRow.classList.contains('tt-ops-card-cancelled'), true);
  assert.equal(partRow.classList.contains('is-cancel-partial'), true);
  assert.equal(partBadge.textContent.trim(), 'HỦY MỘT PHẦN');

  const pendCmtBtn = pendRow.querySelector('[data-action="open-order-comments"]');
  assert.equal(pendCmtBtn.classList.contains('is-has-new-comment'), true);
  assert.ok(pendCmtBtn.querySelector('.tt-ol-comment-dot'));
  assert.equal(pendCmtBtn.querySelector('.tt-ol-comment-count').textContent.trim(), '3');

  const fullCmtBtn = fullRow.querySelector('[data-action="open-order-comments"]');
  assert.equal(fullCmtBtn.classList.contains('is-has-new-comment'), false);
  assert.equal(fullCmtBtn.querySelector('.tt-ol-comment-dot'), null);

  const partCmtBtn = partRow.querySelector('[data-action="open-order-comments"]');
  assert.equal(partCmtBtn.classList.contains('is-has-new-comment'), true);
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

  assert.deepEqual(getSupplierEmailFieldLabels('hotel'), {
    isHotel: true,
    toLabel: 'Email đặt phòng (To)',
    ccLabel: 'Email đặt phòng (CC)',
    shortLabel: 'Email đặt phòng'
  });
  for (const svc of ['landtour', 'ticket', 'car', 'flight', 'other']) {
    const lbl = getSupplierEmailFieldLabels(svc);
    assert.equal(lbl.isHotel, false);
    assert.equal(lbl.toLabel, 'Email đặt dịch vụ (To)');
    assert.equal(lbl.ccLabel, 'Email đặt dịch vụ (CC)');
  }

  const env = makeDomEnv(1366);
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

  env.host.querySelector('[data-action="edit-service"][data-item-id="item_hotel_1"]').click();
  await tick(40);
  const hotelEmailBox = env.host.querySelector('[data-item-email-fields="item_hotel_1"]');
  assert.ok(hotelEmailBox);
  assert.equal(hotelEmailBox.querySelector('[data-email-to-label="true"]').textContent.trim(), 'Email đặt phòng (To)');

  env.host.querySelector('[data-action="edit-service"][data-item-id="item_car_2"]').click();
  await tick(40);
  const carEmailBox = env.host.querySelector('[data-item-email-fields="item_car_2"]');
  assert.ok(carEmailBox);
  assert.equal(carEmailBox.querySelector('[data-email-to-label="true"]').textContent.trim(), 'Email đặt dịch vụ (To)');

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
