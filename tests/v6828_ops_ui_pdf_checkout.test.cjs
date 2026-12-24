'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const ROOT = path.resolve(__dirname, '..');
const importEsm = (...parts) => import(pathToFileURL(path.join(ROOT, ...parts)).href);
const readRepo = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function makeEnv(width = 1280) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  win.innerWidth = width;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);
  return { win, doc, root, host };
}

function settle(ms = 40) {
  return new Promise((r) => setTimeout(r, ms));
}

function makeOrder(overrides = {}) {
  return {
    orderCode: 'TIMESBK9126',
    orderName: 'Radisson Blu Resort',
    primaryServiceName: 'Radisson Blu Resort',
    orderType: 'BOOKING',
    status: 'confirmed',
    guestRepName: 'Nguyen Minh Anh',
    guestPhone: '0901234567',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    salesEmail: 'sales@timestravel.vn',
    salesName: 'Minh Sales',
    bookedDate: '2026-12-01',
    checkIn: '2026-12-10',
    checkOut: '2026-12-15',
    activeHotelCheckIns: ['2026-12-10'],
    activeHotelCheckOuts: ['2026-12-15'],
    totalReceivable: 7000000,
    actualReceived: 0,
    remainingReceivable: 7000000,
    totalPayable: 5500000,
    actualPaid: 0,
    orderProfit: 1500000,
    isLocked: false,
    ...overrides
  };
}

test('v6.8.28 [TC01] #15 OpsOrderListView: Check-out DateRangePicker sits directly under check-in, supports 1-day range, chip & Xóa lọc reset', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await importEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const env = makeEnv(1280);
  const listCalls = [];
  const ctx = {
    doc: env.doc,
    actor: { email: 'mgr@timestravel.vn', role: 'MANAGER', isManager: true, branchCode: 'VPĐN' },
    client: {
      listOrders: async (params) => {
        listCalls.push(params);
        return { ok: true, orders: [makeOrder()], total: 1 };
      },
      listCtvRequests: async () => ({ ok: true, requests: [] })
    },
    navigate: () => {},
    onToast: () => {}
  };

  const handle = await renderOpsOrderListView(env.host, ctx, {});
  await settle(60);

  const filterBtn = env.host.querySelector('[data-action="toggle-order-filter"]');
  assert.ok(filterBtn);
  filterBtn.click();
  await settle(30);

  const drpHosts = Array.from(env.host.querySelectorAll('[data-filter-drp]'));
  const drpNames = drpHosts.map((n) => n.getAttribute('data-filter-drp'));
  assert.deepEqual(drpNames, ['bookingDate', 'checkInDate', 'checkOutDate'], 'checkOutDate DRP MUST be directly after checkInDate');

  const coHost = env.host.querySelector('[data-filter-drp="checkOutDate"]');
  const coField = coHost.closest('.tt-ol-field');
  assert.ok(coField.textContent.includes('Ngày trả phòng (check-out)'));

  const coFrom = coHost.querySelector('input[data-filter="checkOutFrom"]');
  const coTo = coHost.querySelector('input[data-filter="checkOutTo"]');
  assert.equal(coFrom.value, '', 'default checkOutFrom is empty');
  assert.equal(coTo.value, '', 'default checkOutTo is empty');

  // Set 1-day range (allowSameDay: true)
  coFrom.value = '2026-12-15';
  coTo.value = '2026-12-15';
  coFrom.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  assert.equal(coHost.querySelector('.tt-drp-label').textContent.trim(), '15/12/2026');

  const applyBtn = Array.from(env.host.querySelectorAll('.tt-ol-filter-actions button'))
    .find((b) => b.textContent.trim() === 'Áp dụng');
  applyBtn.click();
  await settle(50);

  const lastCall = listCalls[listCalls.length - 1];
  assert.equal(lastCall.checkOutFrom, '2026-12-15');
  assert.equal(lastCall.checkOutTo, '2026-12-15');

  const coChip = env.host.querySelector('[data-chip-key="checkout"]');
  assert.ok(coChip, 'active checkout chip rendered');
  assert.ok(coChip.textContent.includes('Trả phòng:'));

  // Click Xóa lọc -> clears checkOutFrom / checkOutTo
  const clearAllBtn = env.host.querySelector('[data-action="clear-all-filters"]');
  assert.ok(clearAllBtn);
  clearAllBtn.click();
  await settle(50);

  const afterClearCall = listCalls[listCalls.length - 1];
  assert.equal(afterClearCall.checkOutFrom, '');
  assert.equal(afterClearCall.checkOutTo, '');
  assert.equal(env.host.querySelector('[data-chip-key="checkout"]'), null);

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

test('v6.8.28 [TC02] #15 OpsOrderListView: activeHotelCheckOuts filtering, cancelled isolation, 1-order=1-row dedupe & AND combination', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await importEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const ordersFixture = [
    makeOrder({
      orderCode: 'TIMESBK1001',
      status: 'confirmed',
      checkIn: '2026-12-10',
      checkOut: '2026-12-20',
      activeHotelCheckIns: ['2026-12-10', '2026-12-16'],
      activeHotelCheckOuts: ['2026-12-15', '2026-12-20']
    }),
    // Duplicate entry for same orderCode must be deduplicated to strictly 1 row
    makeOrder({
      orderCode: 'TIMESBK1001',
      status: 'confirmed',
      checkIn: '2026-12-10',
      checkOut: '2026-12-20',
      activeHotelCheckIns: ['2026-12-10', '2026-12-16'],
      activeHotelCheckOuts: ['2026-12-15', '2026-12-20']
    }),
    // Cancelled order on same checkOut date must NOT show unless status === 'cancelled'
    makeOrder({
      orderCode: 'TIMESBK1002',
      status: 'cancelled',
      checkIn: '2026-12-10',
      checkOut: '2026-12-15',
      activeHotelCheckIns: [],
      activeHotelCheckOuts: [],
      cancelledHotelCheckOuts: ['2026-12-15']
    }),
    // Order with all hotel rooms cancelled (activeHotelCheckOuts: []) must NOT match active check-out filter
    makeOrder({
      orderCode: 'TIMESBK1003',
      status: 'confirmed',
      checkIn: '2026-12-10',
      checkOut: '2026-12-15',
      activeHotelCheckOuts: []
    }),
    // Different check-out date (outside range)
    makeOrder({
      orderCode: 'TIMESBK1004',
      status: 'confirmed',
      checkIn: '2026-12-10',
      checkOut: '2026-12-28',
      activeHotelCheckOuts: ['2026-12-28']
    })
  ];

  const env = makeEnv(390);
  const ctx = {
    doc: env.doc,
    actor: { email: 'acc@timestravel.vn', isAccountant: true, canSeeActualPaid: true },
    client: {
      listOrders: async () => ({ ok: true, orders: ordersFixture, total: ordersFixture.length }),
      listCtvRequests: async () => ({ ok: true, requests: [] })
    },
    navigate: () => {},
    onToast: () => {}
  };

  // Active filter: checkOut 2026-12-14 -> 2026-12-16
  const handle = await renderOpsOrderListView(env.host, ctx, {
    checkOutFrom: '2026-12-14',
    checkOutTo: '2026-12-16'
  });
  await settle(60);

  const cards = Array.from(env.host.querySelectorAll('.tt-ol-card[data-order-code]'));
  const codes = cards.map((c) => c.getAttribute('data-order-code'));
  assert.deepEqual(codes, ['TIMESBK1001'], 'Only active multi-hotel order matching checkOut shows once (no duplicate, no cancelled, no empty activeHotelCheckOuts)');

  // Now filter status === 'cancelled' + same checkOut range -> cancelled order matches
  const handle2 = await renderOpsOrderListView(env.host, ctx, {
    status: 'cancelled',
    checkOutFrom: '2026-12-14',
    checkOutTo: '2026-12-16'
  });
  await settle(60);

  const cancelCards = Array.from(env.host.querySelectorAll('.tt-ol-card[data-order-code]'));
  const cancelCodes = cancelCards.map((c) => c.getAttribute('data-order-code'));
  assert.deepEqual(cancelCodes, ['TIMESBK1002'], 'Cancelled order matches check-out filter only when status === cancelled');

  handle.destroy();
  handle2.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

test('v6.8.28 [TC03] Pilot Bug B: OpsVoucherPdf rejects PTC, pending, voided, cancelled, exportablePdf:false & missing type with VOUCHER_NOT_EXPORTABLE', async () => {
  const pdfMod = await importEsm('src', 'views', 'ops', 'OpsVoucherPdf.js');

  const blockedSamples = [
    { voucherType: 'PTC', voucherNo: 'PTC9001', amount: 7000000, status: 'pending' },
    { voucherType: 'PTC', voucherNo: 'PTC9002', amount: 7000000, status: 'active' },
    { voucherType: 'PENDING_RECEIPT', voucherNo: 'PTC9003', amount: 7000000 },
    { voucherType: 'PT', voucherNo: 'PTC9004', amount: 7000000, status: 'active' },
    { voucherType: 'PT', voucherNo: 'PT1000', amount: 7000000, status: 'pending' },
    { voucherType: 'PT', voucherNo: 'PT1001', amount: 7000000, status: 'voided' },
    { voucherType: 'PT', voucherNo: 'PT1002', amount: 7000000, status: 'cancelled' },
    { voucherType: 'PT', voucherNo: 'PT1003', amount: 7000000, status: 'active', exportablePdf: false },
    { voucher: { voucherType: 'PT', voucherNo: 'PT1004', amount: 7000000 }, exportablePdf: false },
    { voucherNo: 'UNKNOWN01', amount: 7000000 } // No '|| PT' fallback!
  ];

  for (const sample of blockedSamples) {
    assert.equal(pdfMod.isVoucherPdfExportable(sample), false, `Must reject ${JSON.stringify(sample)}`);
    assert.throws(
      () => pdfMod.buildOpsVoucherPrintHtml(sample),
      (err) => err && err.code === 'VOUCHER_NOT_EXPORTABLE' && /VOUCHER_NOT_EXPORTABLE/.test(err.message),
      `buildOpsVoucherPrintHtml must throw VOUCHER_NOT_EXPORTABLE for ${JSON.stringify(sample)}`
    );
    assert.throws(
      () => pdfMod.exportOpsVoucherPdf(sample),
      (err) => err && err.code === 'VOUCHER_NOT_EXPORTABLE',
      `exportOpsVoucherPdf must throw VOUCHER_NOT_EXPORTABLE for ${JSON.stringify(sample)}`
    );
  }

  // Confirmed active PT / PC / ADJ still export cleanly
  for (const okSample of [
    { voucherType: 'PT', voucherNo: 'PT2001', amount: 7000000, status: 'active', bankTxId: 'GD2001', orderCode: 'TIMESBK9126', payerName: 'Khach A' },
    { voucherType: 'PC', voucherNo: 'PC2001', amount: 5000000, status: 'confirmed', orderCode: 'TIMESBK9126', receiverName: 'NCC B' },
    { voucherType: 'ADJ', voucherNo: 'ADJ2001', signedAmount: -500000, status: 'active', orderCode: 'TIMESBK9126', partyName: 'Khach A' }
  ]) {
    assert.equal(pdfMod.isVoucherPdfExportable(okSample), true);
    const html = pdfMod.buildOpsVoucherPrintHtml(okSample);
    assert.ok(html.includes(okSample.voucherNo));
  }
});

test('v6.8.28 [TC04] Pilot Bug B UI: Hide Export PDF button for PTC/pending/voided in OpsFinanceDrawer, OpsOrderDetailView & OpsReconcileView', async () => {
  const { openOpsFinanceDrawer, renderOpsFinanceVouchersView } = await importEsm('src', 'views', 'ops', 'OpsFinanceDrawer.js');
  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const { renderOpsReconcileView } = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');

  const vouchersFixture = [
    { voucherNo: 'PTC9001', voucherType: 'PTC', status: 'pending', amount: 7000000, orderCode: 'TIMESBK9126', exportablePdf: false },
    { voucherNo: 'PT1000', voucherType: 'PT', status: 'pending', amount: 7000000, orderCode: 'TIMESBK9126', exportablePdf: false },
    { voucherNo: 'PT1001', voucherType: 'PT', status: 'voided', amount: 2000000, orderCode: 'TIMESBK9126' },
    { voucherNo: 'PT1002', voucherType: 'PT', status: 'active', bankTxId: 'GD1002', amount: 3000000, orderCode: 'TIMESBK9126', exportablePdf: true }
  ];

  // 1) OpsFinanceDrawer
  const env1 = makeEnv();
  const drawer = openOpsFinanceDrawer(makeOrder(), {
    doc: env1.doc,
    actor: { email: 'acc@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    client: { listVouchers: async () => ({ ok: true, vouchers: vouchersFixture }) },
    onToast: () => {}
  }, env1.root);
  await settle(60);

  const ptcSection = env1.root.querySelector('[data-voucher-section="PTC"]');
  assert.ok(ptcSection);
  const ptcPdfBtns = Array.from(ptcSection.querySelectorAll('button')).filter((b) => /PDF|Xuất/i.test(b.textContent));
  assert.equal(ptcPdfBtns.length, 0, 'PTC section in OpsFinanceDrawer must render 0 PDF buttons');

  const ptSection = env1.root.querySelector('[data-voucher-section="PT"]');
  const ptItemPdfBtns = Array.from(ptSection.querySelectorAll('.ops-fin-voucher-item button')).filter((b) => /Xuất PDF/i.test(b.textContent));
  assert.equal(ptItemPdfBtns.length, 1, 'Only active exportable PT1002 shows Xuất PDF (pending PT1000 & voided PT1001 hidden)');
  drawer.close();
  await env1.win.happyDOM.close();

  // 2) OpsFinanceVouchersView table
  const env2 = makeEnv();
  const cleanupV = await renderOpsFinanceVouchersView(env2.host, {
    doc: env2.doc,
    actor: { email: 'acc@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    client: { listVouchers: async () => ({ ok: true, vouchers: vouchersFixture, closures: [], summary: {} }) },
    onToast: () => {}
  });
  await settle(60);
  const tablePdfBtns = Array.from(env2.host.querySelectorAll('tbody button')).filter((b) => b.textContent.trim() === 'PDF');
  assert.equal(tablePdfBtns.length, 1, 'Vouchers table shows PDF button ONLY for exportable PT1002');
  cleanupV();
  await env2.win.happyDOM.close();

  // 3) OpsOrderDetailView linked vouchers
  const env3 = makeEnv();
  const cleanupOd = await renderOpsOrderDetailView(env3.host, {
    doc: env3.doc,
    actor: { email: 'acc@timestravel.vn', isAccountant: true, canSeeActualPaid: true },
    client: {
      getOrderDetail: async () => ({ ok: true, order: makeOrder(), items: [] }),
      listSuppliers: async () => ({ ok: true, suppliers: [] }),
      listOrderComments: async () => ({ ok: true, comments: [], unreadCount: 0 }),
      listVouchers: async () => ({ ok: true, vouchers: vouchersFixture })
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK9126' });
  await settle(80);
  const ptTabBtn = env3.host.querySelector('[data-voucher-tab="PT"]');
  assert.ok(ptTabBtn);
  ptTabBtn.click();
  await settle(30);
  const detailPdfBtns = env3.host.querySelectorAll('[data-action="open-voucher-pdf"]');
  assert.equal(detailPdfBtns.length, 1, 'OpsOrderDetailView shows Xem PDF A4 ONLY for confirmed active PT1002');
  const ptcTabBtn = env3.host.querySelector('[data-voucher-tab="PTC"]');
  ptcTabBtn.click();
  await settle(30);
  assert.equal(env3.host.querySelectorAll('[data-action="open-voucher-pdf"]').length, 0, 'OpsOrderDetailView hides PDF button for PTC');
  if (typeof cleanupOd === 'function') cleanupOd();
  await env3.win.happyDOM.close();

  // 4) OpsReconcileView PT tab
  const env4 = makeEnv();
  const cleanupRec = await renderOpsReconcileView(env4.host, {
    doc: env4.doc,
    actor: { email: 'acc@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    client: {
      listVouchers: async () => ({ ok: true, vouchers: vouchersFixture }),
      listBankTransactions: async () => ({ ok: true, transactions: [] }),
      listOrders: async () => ({ ok: true, orders: [makeOrder()] }),
      listFundLedgers: async () => ({ ok: true, ledgers: [] }),
      listReconcileReviewQueue: async () => ({ ok: true, items: [] })
    },
    onToast: () => {}
  }, { mode: 'thuchi', tab: 'PT' });
  await settle(60);
  const recPdfBtns = Array.from(env4.host.querySelectorAll('.ops-fin-m-card button')).filter((b) => b.textContent.trim() === 'Xuất PDF');
  assert.equal(recPdfBtns.length, 1, 'OpsReconcileView PT tab shows Xuất PDF ONLY for active exportable PT1002');
  cleanupRec();
  await env4.win.happyDOM.close();
});

test('v6.8.28 [TC05] Pilot Bug B UI: 409 PENDING_PTC_DUPLICATE_GUARD dialog in OpsFinanceDrawer & OpsReconcileView with independent installment confirm', async () => {
  const { openOpsFinanceDrawer } = await importEsm('src', 'views', 'ops', 'OpsFinanceDrawer.js');
  const { renderOpsReconcileView } = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');

  // 1) OpsFinanceDrawer 409 PENDING_PTC_DUPLICATE_GUARD flow
  const env1 = makeEnv();
  const drawerCalls = [];
  const drawer = openOpsFinanceDrawer(makeOrder(), {
    doc: env1.doc,
    actor: { email: 'acc@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    client: {
      listVouchers: async () => ({ ok: true, vouchers: [{ voucherNo: 'PTC9001', voucherType: 'PTC', status: 'pending', amount: 7000000, orderCode: 'TIMESBK9126' }] }),
      createVoucher: async (payload) => {
        drawerCalls.push(payload);
        if (!payload.confirmIndependentInstallment) {
          throw Object.assign(new Error('Trùng phiếu thu chờ PTC9001'), {
            status: 409,
            code: 'PENDING_PTC_DUPLICATE_GUARD',
            payload: { error: 'PENDING_PTC_DUPLICATE_GUARD', pendingPtcNos: ['PTC9001'], orderCode: 'TIMESBK9126' }
          });
        }
        return { ok: true, voucher: { voucherNo: 'PT2009' } };
      }
    },
    onToast: () => {}
  }, env1.root);
  await settle(60);

  env1.root.querySelector('[data-action="create-pt"]').click();
  await settle(30);
  const form1 = env1.root.querySelector('[data-voucher-form="PT"]');
  assert.ok(form1);
  form1.dispatchEvent(new env1.win.Event('submit', { bubbles: true, cancelable: true }));
  await settle(50);

  const guardBox1 = form1.querySelector('[data-ptc-duplicate-guard="true"]');
  const ovpBox1 = form1.querySelector('[data-overpayment-confirm="true"]');
  assert.equal(guardBox1.hidden, false, '409 PENDING_PTC_DUPLICATE_GUARD shows duplicate guard box');
  assert.equal(ovpBox1.hidden, true, 'Must NOT misroute to overpayment box');
  assert.ok(guardBox1.textContent.includes('PTC9001'));
  assert.ok(guardBox1.querySelector('[data-action="switch-to-convert-ptc"]'));

  const chk1 = guardBox1.querySelector('[data-field="confirm-independent-installment"]');
  const reason1 = guardBox1.querySelector('[data-field="independent-installment-reason"]');
  const confirmBtn1 = guardBox1.querySelector('[data-action="confirm-independent-installment"]');
  assert.equal(confirmBtn1.disabled, true);
  chk1.checked = true;
  chk1.dispatchEvent(new env1.win.Event('change', { bubbles: true }));
  assert.equal(confirmBtn1.disabled, false);
  reason1.value = 'Khách thanh toán đợt 2 cùng số tiền 7 triệu';
  confirmBtn1.click();
  await settle(60);

  assert.equal(drawerCalls.length, 2);
  assert.equal(drawerCalls[1].confirmIndependentInstallment, true);
  assert.ok(drawerCalls[1].independentInstallmentReason.includes('đợt 2'));
  drawer.close();
  await env1.win.happyDOM.close();

  // 2) OpsReconcileView modal 409 PENDING_PTC_DUPLICATE_GUARD flow
  const env2 = makeEnv();
  const recCalls = [];
  const cleanupRec = await renderOpsReconcileView(env2.host, {
    doc: env2.doc,
    actor: { email: 'acc@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    client: {
      listVouchers: async () => ({ ok: true, vouchers: [{ voucherNo: 'PTC9001', voucherType: 'PTC', status: 'pending', amount: 7000000, orderCode: 'TIMESBK9126' }] }),
      listBankTransactions: async () => ({ ok: true, transactions: [] }),
      listOrders: async () => ({ ok: true, orders: [makeOrder()] }),
      listFundLedgers: async () => ({ ok: true, ledgers: [] }),
      listReconcileReviewQueue: async () => ({ ok: true, items: [] }),
      createVoucher: async (payload) => {
        recCalls.push(payload);
        if (!payload.confirmIndependentInstallment) {
          throw Object.assign(new Error('Trùng phiếu thu chờ PTC9001'), {
            status: 409,
            code: 'PENDING_PTC_DUPLICATE_GUARD',
            payload: { error: 'PENDING_PTC_DUPLICATE_GUARD', pendingPtcNos: ['PTC9001'], orderCode: 'TIMESBK9126' }
          });
        }
        return { ok: true, voucher: { voucherNo: 'PT2010' } };
      }
    },
    onToast: () => {}
  }, { mode: 'thuchi', tab: 'PT' });
  await settle(60);

  env2.host.querySelector('[data-action="open-create-pt"]').click();
  await settle(30);
  const modalForm = env2.root.querySelector('[data-create-voucher-modal="true"]');
  assert.ok(modalForm);
  const inputs = modalForm.querySelectorAll('input');
  // inputs: date, orderCode, fundLabel, amount, partyName
  inputs[1].value = 'TIMESBK9126';
  inputs[3].value = '7.000.000';
  inputs[4].value = 'Nguyen Minh Anh';
  modalForm.querySelector('textarea').value = 'Thu tien dot 2';
  modalForm.dispatchEvent(new env2.win.Event('submit', { bubbles: true, cancelable: true }));
  await settle(50);

  const guardBox2 = modalForm.querySelector('[data-ptc-duplicate-guard="true"]');
  assert.equal(guardBox2.hidden, false);
  assert.ok(guardBox2.textContent.includes('PTC9001'));
  const chk2 = guardBox2.querySelector('[data-field="confirm-independent-installment"]');
  const reason2 = guardBox2.querySelector('[data-field="independent-installment-reason"]');
  const confirmBtn2 = guardBox2.querySelector('[data-action="confirm-independent-installment"]');
  chk2.checked = true;
  chk2.dispatchEvent(new env2.win.Event('change', { bubbles: true }));
  reason2.value = 'Thu dot 2 doc lap';
  confirmBtn2.click();
  await settle(60);

  assert.equal(recCalls.length, 2);
  assert.equal(recCalls[1].confirmIndependentInstallment, true);
  cleanupRec();
  await env2.win.happyDOM.close();
});

test('v6.8.28 [TC06] Pilot Bug C: Dashboard "Chờ chốt hoa hồng" passes full filterParams (ym, status, branchCode) and OpsCommissionView applies 100% parity', async () => {
  const { renderOpsDashboardView } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');
  const { renderOpsCommissionView } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');

  const envDash = makeEnv();
  const navCalls = [];
  const dashCleanup = await renderOpsDashboardView(envDash.host, {
    doc: envDash.doc,
    actor: { email: 'mgr@timestravel.vn', isManager: true, branchCode: 'VPĐN', canViewAllBranches: false },
    client: {
      getWorkspaceDashboard: async () => ({
        ok: true,
        viewMode: 'manager',
        ym: '2026-12',
        heroOrderProfit: { value: 12000000, completeNetOrdersCount: 3, totalOrdersCount: 3 },
        finance4Groups: {},
        branchProfitBreakdown: [],
        attentionPoints: {
          items: [
            {
              key: 'pending_commission',
              label: 'Chờ chốt hoa hồng',
              count: 3,
              tone: 'neutral',
              targetRoute: 'finance',
              filterParams: { subTab: 'commissions', ym: '2026-12', status: 'pending', branchCode: 'VPĐN' }
            }
          ]
        },
        topStaff: [],
        topCustomers: []
      }),
      getHotelRoomNightsReport: async () => ({ ok: true, rows: [], months: [] })
    },
    navigate: (route, params) => navCalls.push({ route, params }),
    onToast: () => {}
  });
  await settle(60);

  const commCardBtn = envDash.host.querySelector('[data-attention-key="pending_commission"]');
  assert.ok(commCardBtn, 'Dashboard pending_commission card rendered');
  commCardBtn.click();
  assert.equal(navCalls.length, 1);
  assert.equal(navCalls[0].route, 'finance');
  assert.equal(navCalls[0].params.subTab, 'commissions');
  assert.equal(navCalls[0].params.ym, '2026-12');
  assert.equal(navCalls[0].params.month, '2026-12');
  assert.equal(navCalls[0].params.status, 'pending');
  assert.equal(navCalls[0].params.branchCode, 'VPĐN');
  dashCleanup();
  await envDash.win.happyDOM.close();

  // Pass exact Dashboard filterParams into OpsCommissionView -> must open 'pending' tab with exact ym & branchCode and render all 3 pending orders!
  const envComm = makeEnv();
  const boardCalls = [];
  const commCleanup = await renderOpsCommissionView(envComm.host, {
    doc: envComm.doc,
    actor: { email: 'mgr@timestravel.vn', isManager: true, branchCode: 'VPĐN', canViewAllBranches: false },
    client: {
      getCommissionBoard: async (req) => {
        boardCalls.push(req);
        return {
          ok: true,
          ruleConfigured: true,
          orders: [
            { orderCode: 'TIMESBK01', approvalStatus: 'pending', isLocked: false, baseProfit: 1000000, branch: 'VPĐN' },
            { orderCode: 'TIMESBK02', approvalStatus: 'pending', isLocked: false, baseProfit: 2000000, branch: 'VPĐN' },
            { orderCode: 'TIMESBK03', approvalStatus: 'pending', isLocked: false, baseProfit: 3000000, branch: 'VPĐN' },
            { orderCode: 'TIMESBK04', approvalStatus: 'approved', isLocked: true, baseProfit: 4000000, branch: 'VPĐN' }
          ]
        };
      }
    },
    onToast: () => {}
  }, { subTab: 'commissions', ym: '2026-12', status: 'pending', branchCode: 'VPĐN' });
  await settle(60);

  assert.equal(boardCalls.length, 1);
  assert.equal(boardCalls[0].ym, '2026-12');
  assert.equal(boardCalls[0].month, '2026-12');
  assert.equal(boardCalls[0].branchCode, 'VPĐN');
  assert.equal(boardCalls[0].branch, 'VPĐN');

  const commRoot = envComm.host.querySelector('.ops-comm-page');
  assert.equal(commRoot.getAttribute('data-active-comm-tab'), 'pending');
  const pendingTabBtn = envComm.host.querySelector('[data-comm-tab="pending"]');
  assert.equal(pendingTabBtn.classList.contains('is-active'), true);
  const renderedCards = envComm.host.querySelectorAll('.ops-fin-m-card[data-order-code]');
  assert.equal(renderedCards.length, 3, 'Rendered pending commission orders MUST match Dashboard count 3 === 3');

  commCleanup();
  await envComm.win.happyDOM.close();
});

test('v6.8.28 [TC07] Hygiene: Zero-Emoji & Zero-CDN across all 7 owned Ops UI files', () => {
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'src/views/ops/OpsOrderListView.js',
    'src/views/ops/OpsDashboardView.js',
    'src/views/ops/OpsCommissionView.js',
    'src/views/ops/OpsOrderDetailView.js',
    'src/views/ops/OpsFinanceDrawer.js',
    'src/views/ops/OpsReconcileView.js',
    'src/views/ops/OpsVoucherPdf.js'
  ]) {
    const txt = readRepo(rel);
    assert.equal(strictEmojiRe.test(txt), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(txt), false, `Zero-CDN violation in ${rel}`);
  }
});
