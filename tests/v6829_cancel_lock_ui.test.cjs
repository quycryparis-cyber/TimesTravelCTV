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
    orderCode: 'TIMESBK9201',
    orderName: 'InterContinental Danang',
    primaryServiceName: 'InterContinental Danang',
    orderType: 'BOOKING',
    status: 'confirmed',
    guestRepName: 'Tran Quoc Bao',
    guestPhone: '0909123456',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    salesEmail: 'sales@timestravel.vn',
    salesName: 'Minh Sales',
    bookedDate: '2026-12-01',
    checkIn: '2026-12-10',
    checkOut: '2026-12-13',
    activeHotelCheckIns: ['2026-12-10'],
    activeHotelCheckOuts: ['2026-12-13'],
    totalReceivable: 12000000,
    actualReceived: 5000000,
    remainingReceivable: 7000000,
    totalPayable: 9000000,
    actualPaid: 0,
    orderProfit: 3000000,
    isLocked: false,
    commissionStatus: 'pending',
    cancelRequestStatus: '',
    ...overrides
  };
}

test('v6.8.29 [TC01] #7.1 OpsOrderListView: Soft-delete hidden from regular ⋮ menu; exposed ONLY in Admin-only zone for clean drafts (no CODE, no payments)', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await importEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const ordersFixture = [
    // Eligible clean draft: no CODE, no payments
    makeOrder({
      orderCode: 'TIMESBK_DRAFT_CLEAN',
      status: 'draft_unsent',
      primarySupplierCodeRef: '',
      supplierCodeConfirmed: false,
      actualReceived: 0,
      actualPaid: 0
    }),
    // Ineligible: has supplier CODE
    makeOrder({
      orderCode: 'TIMESBK_HAS_CODE',
      status: 'confirmed',
      primarySupplierCodeRef: 'RES-8899',
      actualReceived: 0,
      actualPaid: 0
    }),
    // Ineligible: has customer receipt
    makeOrder({
      orderCode: 'TIMESBK_HAS_PAID',
      status: 'draft_unsent',
      primarySupplierCodeRef: '',
      actualReceived: 2000000,
      actualPaid: 0
    })
  ];

  // 1) Accountant (non-admin): NO soft-delete in ⋮ menu AND NO Admin-only cleanup zone
  const envAcc = makeEnv(1280);
  const hAcc = await renderOpsOrderListView(envAcc.host, {
    doc: envAcc.doc,
    actor: { email: 'acc@timestravel.vn', isAccountant: true, canDeleteOrder: true, canSeeActualPaid: true },
    client: {
      listOrders: async () => ({ ok: true, orders: ordersFixture }),
      listCtvRequests: async () => ({ ok: true, requests: [] })
    },
    navigate: () => {},
    onToast: () => {}
  }, {});
  await settle(60);

  const moreBtnAcc = envAcc.host.querySelector('.tt-ol-table tr[data-order-code="TIMESBK_DRAFT_CLEAN"] .tt-ol-more-btn');
  assert.ok(moreBtnAcc);
  moreBtnAcc.click();
  await settle(20);
  const menuItemsAcc = Array.from(envAcc.host.querySelectorAll('.tt-ol-action-menu .tt-ol-action-item')).map((b) => b.textContent.trim());
  assert.equal(menuItemsAcc.some((t) => /Xóa mềm|Yêu cầu xóa/i.test(t)), false, 'Regular ⋮ menu MUST NOT expose Xóa mềm or Yêu cầu xóa');
  assert.equal(envAcc.host.querySelector('[data-admin-soft-delete-zone="true"]'), null, 'Non-admin MUST NOT see Admin-only cleanup zone');
  hAcc.destroy();
  await envAcc.win.happyDOM.close();

  // 2) SuperAdmin: still NO soft-delete in regular ⋮ menu, YES in explicit Admin-only zone listing ONLY TIMESBK_DRAFT_CLEAN
  resetOpsOrderListState();
  const envAdmin = makeEnv(1280);
  const deletedCalls = [];
  const hAdmin = await renderOpsOrderListView(envAdmin.host, {
    doc: envAdmin.doc,
    actor: { email: 'admin@timestravel.vn', isSuperAdmin: true, canAdminSoftDelete: true },
    client: {
      listOrders: async () => ({ ok: true, orders: ordersFixture }),
      listCtvRequests: async () => ({ ok: true, requests: [] }),
      confirmDeleteOrder: async (orderCode, reason) => {
        deletedCalls.push({ orderCode, reason });
        return { ok: true };
      }
    },
    navigate: () => {},
    onToast: () => {}
  }, {});
  await settle(60);

  const moreBtnAdmin = envAdmin.host.querySelector('.tt-ol-table tr[data-order-code="TIMESBK_DRAFT_CLEAN"] .tt-ol-more-btn');
  moreBtnAdmin.click();
  await settle(20);
  const menuItemsAdmin = Array.from(envAdmin.host.querySelectorAll('.tt-ol-action-menu .tt-ol-action-item')).map((b) => b.textContent.trim());
  assert.equal(menuItemsAdmin.some((t) => /Xóa mềm/i.test(t)), false, 'Even Admin regular ⋮ menu hides Xóa mềm');

  const adminZone = envAdmin.host.querySelector('[data-admin-soft-delete-zone="true"]');
  assert.ok(adminZone, 'Admin-only cleanup zone is rendered for SuperAdmin');
  const cleanupRows = Array.from(adminZone.querySelectorAll('[data-admin-cleanup-order]')).map((r) => r.getAttribute('data-admin-cleanup-order'));
  assert.deepEqual(cleanupRows, ['TIMESBK_DRAFT_CLEAN'], 'Only clean draft without CODE and without payments is eligible for Admin soft-delete');

  // Trigger Admin soft-delete modal & verify mandatory reason
  adminZone.querySelector('[data-action="admin-soft-delete"][data-order-code="TIMESBK_DRAFT_CLEAN"]').click();
  await settle(20);
  const reasonInp = envAdmin.root.querySelector('[data-field="softDeleteReason"]');
  assert.ok(reasonInp);
  reasonInp.value = 'Tạo nhầm đơn trùng trong lúc test';
  const confirmBtn = Array.from(envAdmin.root.querySelectorAll('.tt-ol-modal-foot button')).find((b) => /Xác nhận xóa mềm/i.test(b.textContent));
  confirmBtn.click();
  await settle(40);
  assert.equal(deletedCalls.length, 1);
  assert.equal(deletedCalls[0].orderCode, 'TIMESBK_DRAFT_CLEAN');

  hAdmin.destroy();
  resetOpsOrderListState();
  await envAdmin.win.happyDOM.close();
});

test('v6.8.29 [TC02] #7.2-#7.4 OpsOrderListView: Amber CHỜ DUYỆT HỦY, Red ĐÃ HỦY & HỦY MỘT PHẦN badges + dark-red left border', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await importEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const ordersFixture = [
    makeOrder({ orderCode: 'TIMESBK_PEND', status: 'confirmed', cancelRequestStatus: 'pending_approval' }),
    makeOrder({ orderCode: 'TIMESBK_FULL', status: 'cancelled', cancelRequestStatus: 'approved' }),
    makeOrder({ orderCode: 'TIMESBK_PART', status: 'partially_cancelled', cancelRequestStatus: 'approved' })
  ];

  const env = makeEnv(1280);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: { email: 'acc@timestravel.vn', isAccountant: true, canSeeActualPaid: true },
    client: {
      listOrders: async () => ({ ok: true, orders: ordersFixture }),
      listCtvRequests: async () => ({ ok: true, requests: [] })
    },
    navigate: () => {},
    onToast: () => {}
  }, {});
  await settle(60);

  // Pending approval -> amber CHỜ DUYỆT HỦY, NOT dark-red cancelled card
  const pendCard = env.host.querySelector('.tt-ol-card[data-order-code="TIMESBK_PEND"]');
  const pendBadge = pendCard.querySelector('[data-cancel-badge="pending_approval"]');
  assert.ok(pendBadge);
  assert.equal(pendBadge.textContent.trim(), 'CHỜ DUYỆT HỦY');
  assert.equal(pendCard.classList.contains('tt-ops-card-cancelled'), false);

  // Full cancelled -> red ĐÃ HỦY + dark-red left border & class on card & desktop row
  const fullCard = env.host.querySelector('.tt-ol-card[data-order-code="TIMESBK_FULL"]');
  const fullRow = env.host.querySelector('.tt-ol-table tr[data-order-code="TIMESBK_FULL"]');
  assert.equal(fullCard.classList.contains('tt-ops-card-cancelled'), true);
  assert.match(fullCard.style.borderLeft, /#9f1239|rgb\(159,\s*18,\s*57\)/i);
  assert.equal(fullCard.querySelector('[data-cancel-badge="cancelled"]').textContent.trim(), 'ĐÃ HỦY');
  assert.equal(fullRow.classList.contains('tt-ops-card-cancelled'), true);

  // Partial cancelled -> red HỦY MỘT PHẦN + dark-red left border & class
  const partCard = env.host.querySelector('.tt-ol-card[data-order-code="TIMESBK_PART"]');
  const partRow = env.host.querySelector('.tt-ol-table tr[data-order-code="TIMESBK_PART"]');
  assert.equal(partCard.classList.contains('tt-ops-card-cancelled'), true);
  assert.match(partCard.style.borderLeft, /#9f1239|rgb\(159,\s*18,\s*57\)/i);
  assert.equal(partCard.querySelector('[data-cancel-badge="partially_cancelled"]').textContent.trim(), 'HỦY MỘT PHẦN');
  assert.equal(partRow.classList.contains('tt-ops-card-cancelled'), true);

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

test('v6.8.29 [TC03] #7.5 Independent Lock Icon (no badge when unlocked; SVG padlock + tooltip when locked) decoupled from Commission in Order List & Order Detail', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await importEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  resetOpsOrderListState();

  const expectedTooltip = 'Đơn đã khóa — chỉ Kế toán có quyền Mở khóa mới sửa được';
  const ordersFixture = [
    makeOrder({ orderCode: 'TIMESBK_UNLOCK_APP', isLocked: false, commissionStatus: 'approved' }),
    makeOrder({ orderCode: 'TIMESBK_LOCK_PEND', isLocked: true, commissionStatus: 'pending' })
  ];

  const envList = makeEnv(1280);
  const hList = await renderOpsOrderListView(envList.host, {
    doc: envList.doc,
    actor: { email: 'acc@timestravel.vn', isAccountant: true, canSeeActualPaid: true },
    client: {
      listOrders: async () => ({ ok: true, orders: ordersFixture }),
      listCtvRequests: async () => ({ ok: true, requests: [] })
    },
    navigate: () => {},
    onToast: () => {}
  }, {});
  await settle(60);

  // Unlocked + Approved -> NO lock icon, Commission badge = Đã duyệt
  const cardUnlock = envList.host.querySelector('.tt-ol-card[data-order-code="TIMESBK_UNLOCK_APP"]');
  assert.equal(cardUnlock.querySelector('[data-order-locked="true"]'), null, 'Default unlocked MUST show NO lock badge/icon');
  assert.equal(cardUnlock.querySelector('[data-comm-status="approved"]').textContent.trim(), 'Đã duyệt');

  // Locked + Pending -> inline SVG padlock + exact tooltip, Commission badge STILL Chờ duyệt (independent!)
  const cardLock = envList.host.querySelector('.tt-ol-card[data-order-code="TIMESBK_LOCK_PEND"]');
  const lockIconEl = cardLock.querySelector('[data-order-locked="true"]');
  assert.ok(lockIconEl, 'Locked order shows lock indicator');
  assert.ok(lockIconEl.querySelector('svg'), 'Lock indicator uses clean inline SVG');
  assert.equal(lockIconEl.getAttribute('title'), expectedTooltip);
  assert.equal(cardLock.querySelector('[data-comm-status="pending"]').textContent.trim(), 'Chờ duyệt', 'Locked order MUST NOT force commission badge to Đã duyệt');

  hList.destroy();
  resetOpsOrderListState();
  await envList.win.happyDOM.close();

  // OpsOrderDetailView: locked order disables Sales edit controls with exact tooltip; Accountant can independently lock/unlock
  const envSales = makeEnv(1280);
  const cleanupSales = await renderOpsOrderDetailView(envSales.host, {
    doc: envSales.doc,
    actor: { email: 'sales@timestravel.vn', isSales: true, staffRole: 'sales' },
    client: {
      getOrderDetail: async () => ({
        ok: true,
        order: makeOrder({ orderCode: 'TIMESBK_LOCK_PEND', isLocked: true, commissionStatus: 'pending' }),
        items: [{ itemId: 'item_01', serviceType: 'hotel', supplierName: 'Furama Resort', checkIn: '2026-12-10', checkOut: '2026-12-12', nights: 2 }]
      }),
      listSuppliers: async () => ({ ok: true, suppliers: [] }),
      listOrderComments: async () => ({ ok: true, comments: [], unreadCount: 0 }),
      listVouchers: async () => ({ ok: true, vouchers: [] })
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK_LOCK_PEND' });
  await settle(80);

  const editInfoBtn = envSales.host.querySelector('[data-action="edit-order-info"]');
  const addSvcBtn = envSales.host.querySelector('[data-action="add-service"]');
  const editSvcBtn = envSales.host.querySelector('[data-action="edit-service"]');
  const reqCancelBtn = envSales.host.querySelector('[data-action="open-request-cancel-modal"]');
  assert.equal(editInfoBtn.disabled, true);
  assert.equal(editInfoBtn.title, expectedTooltip);
  assert.equal(addSvcBtn.disabled, true);
  assert.equal(addSvcBtn.title, expectedTooltip);
  assert.equal(editSvcBtn.disabled, true);
  assert.equal(editSvcBtn.title, expectedTooltip);
  assert.equal(reqCancelBtn.disabled, true);
  assert.equal(reqCancelBtn.title, expectedTooltip);
  assert.equal(envSales.host.querySelector('[data-action="toggle-order-lock"]'), null, 'Sales cannot toggle order lock');
  if (typeof cleanupSales === 'function') cleanupSales();
  await envSales.win.happyDOM.close();

  // Accountant independent lock_order / unlock_order toggle
  const envAcc = makeEnv(1280);
  const apiCalls = [];
  const accOrder = makeOrder({ orderCode: 'TIMESBK_LOCK_TEST', isLocked: false, commissionStatus: 'pending' });
  const cleanupAcc = await renderOpsOrderDetailView(envAcc.host, {
    doc: envAcc.doc,
    actor: { email: 'acc@timestravel.vn', isAccountant: true, canLockOrder: true },
    client: {
      _request: async (url, opts) => {
        apiCalls.push({ url, body: opts.body });
        if (opts.body.action === 'lock_order') accOrder.isLocked = true;
        if (opts.body.action === 'unlock_order') accOrder.isLocked = false;
        return { ok: true, order: accOrder };
      },
      getOrderDetail: async () => ({ ok: true, order: { ...accOrder }, items: [] }),
      listSuppliers: async () => ({ ok: true, suppliers: [] }),
      listOrderComments: async () => ({ ok: true, comments: [], unreadCount: 0 }),
      listVouchers: async () => ({ ok: true, vouchers: [] })
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK_LOCK_TEST' });
  await settle(80);

  const lockToggleBtn = envAcc.host.querySelector('[data-action="toggle-order-lock"]');
  assert.ok(lockToggleBtn);
  assert.equal(lockToggleBtn.getAttribute('data-lock-state'), 'unlocked');
  lockToggleBtn.click();
  await settle(60);

  assert.equal(apiCalls[0].body.action, 'lock_order');
  assert.equal(accOrder.commissionStatus, 'pending', 'Locking MUST NOT mutate commissionStatus');
  const unlockToggleBtn = envAcc.host.querySelector('[data-action="toggle-order-lock"]');
  assert.equal(unlockToggleBtn.getAttribute('data-lock-state'), 'locked');
  unlockToggleBtn.click();
  await settle(30);

  const unlockReason = envAcc.root.querySelector('[data-modal="unlock-order"] [data-field="unlockReason"]');
  assert.ok(unlockReason);
  unlockReason.value = 'Mở khóa để cập nhật phụ thu theo email KS';
  envAcc.root.querySelector('[data-action="submit-unlock-order"]').click();
  await settle(60);
  assert.equal(apiCalls[1].body.action, 'unlock_order');
  assert.equal(accOrder.commissionStatus, 'pending', 'Unlocking MUST NOT mutate commissionStatus');

  if (typeof cleanupAcc === 'function') cleanupAcc();
  await envAcc.win.happyDOM.close();
});

test('v6.8.29 [TC04] #7.2-#7.3 OpsOrderDetailView: Sales Request Cancel (full/partial) -> CHỜ DUYỆT HỦY & Accountant Approve/Reject Cancel modal with Fees, Room Release & Refund Notice', async () => {
  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  const apiCalls = [];
  const orderState = makeOrder({
    orderCode: 'TIMESBK_CANCEL_FLOW',
    totalReceivable: 10000000,
    actualReceived: 6000000,
    totalPayable: 8000000,
    cancelRequestStatus: ''
  });
  const itemsFixture = [
    { itemId: 'item_01', serviceType: 'hotel', supplierName: 'Sheraton Grand', checkIn: '2026-12-10', checkOut: '2026-12-12', nights: 2, supplierCodeRef: 'SH-1122' },
    { itemId: 'item_02', serviceType: 'car', supplierName: 'Xe đưa đón sân bay', checkIn: '2026-12-10', checkOut: '2026-12-10', nights: 1 }
  ];
  const vouchersFixture = [
    { voucherNo: 'PT8801', voucherType: 'PT', status: 'active', amount: 6000000, orderCode: 'TIMESBK_CANCEL_FLOW', exportablePdf: true }
  ];

  // 1) Sales requests partial cancel -> posts request_cancel, shows CHỜ DUYỆT HỦY without touching financial totals
  const envSales = makeEnv(1280);
  const cleanupSales = await renderOpsOrderDetailView(envSales.host, {
    doc: envSales.doc,
    actor: { email: 'sales@timestravel.vn', isSales: true },
    client: {
      _request: async (url, opts) => {
        apiCalls.push({ url, body: opts.body });
        if (opts.body.action === 'request_cancel') {
          orderState.cancelRequestStatus = 'pending_approval';
        }
        return { ok: true, order: { ...orderState } };
      },
      getOrderDetail: async () => ({ ok: true, order: { ...orderState }, items: itemsFixture }),
      listSuppliers: async () => ({ ok: true, suppliers: [] }),
      listOrderComments: async () => ({ ok: true, comments: [], unreadCount: 0 }),
      listVouchers: async () => ({ ok: true, vouchers: vouchersFixture })
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK_CANCEL_FLOW' });
  await settle(80);

  envSales.host.querySelector('[data-action="open-request-cancel-modal"]').click();
  await settle(30);
  const reqModal = envSales.root.querySelector('[data-modal="request-cancel"]');
  assert.ok(reqModal);
  const scopeSel = reqModal.querySelector('[data-field="cancelScope"]');
  scopeSel.value = 'partial';
  scopeSel.dispatchEvent(new envSales.win.Event('change', { bubbles: true }));
  reqModal.querySelector('[data-field="cancelRoomQty"]').value = '1';
  reqModal.querySelector('[data-field="cancelDates"]').value = '11/12/2026 - 12/12/2026';
  reqModal.querySelector('[data-field="cancelReason"]').value = 'Khách giảm 1 đêm do đổi lịch bay';
  reqModal.querySelector('[data-field="supplierEvidenceRef"]').value = 'EMAIL-SH-2026-12-09';
  reqModal.querySelector('[data-action="submit-request-cancel"]').click();
  await settle(60);

  assert.equal(apiCalls.length, 1);
  assert.equal(apiCalls[0].body.action, 'request_cancel');
  assert.equal(apiCalls[0].body.cancelScope, 'partial');
  assert.equal(apiCalls[0].body.roomCount, 1);
  assert.equal(apiCalls[0].body.dates, '11/12/2026 - 12/12/2026');
  assert.equal(apiCalls[0].body.supplierEvidenceRef, 'EMAIL-SH-2026-12-09');
  assert.equal(envSales.host.querySelector('[data-cancel-badge="pending_approval"]').textContent.trim(), 'CHỜ DUYỆT HỦY');
  assert.equal(orderState.totalReceivable, 10000000, 'request_cancel MUST NOT touch financial totals');

  if (typeof cleanupSales === 'function') cleanupSales();
  await envSales.win.happyDOM.close();

  // 2) Accountant rejects cancel (mandatory reason) then approves cancel with NCC fee, Customer fee, Room Release & Refund Notice
  const envAcc = makeEnv(1280);
  const cleanupAcc = await renderOpsOrderDetailView(envAcc.host, {
    doc: envAcc.doc,
    actor: { email: 'acc@timestravel.vn', isAccountant: true, canApproveCancel: true },
    client: {
      _request: async (url, opts) => {
        apiCalls.push({ url, body: opts.body });
        if (opts.body.action === 'confirm_cancel') {
          orderState.status = opts.body.cancelScope === 'partial' ? 'partially_cancelled' : 'cancelled';
          orderState.cancelRequestStatus = 'approved';
        }
        return { ok: true, order: { ...orderState } };
      },
      getOrderDetail: async () => ({ ok: true, order: { ...orderState }, items: itemsFixture }),
      listSuppliers: async () => ({ ok: true, suppliers: [] }),
      listOrderComments: async () => ({ ok: true, comments: [], unreadCount: 0 }),
      listVouchers: async () => ({ ok: true, vouchers: vouchersFixture })
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK_CANCEL_FLOW' });
  await settle(80);

  // Reject cancel requires mandatory reason
  envAcc.host.querySelector('[data-action="open-reject-cancel-modal"]').click();
  await settle(20);
  const rejModal = envAcc.root.querySelector('[data-modal="reject-cancel"]');
  assert.ok(rejModal);
  rejModal.querySelector('[data-action="submit-reject-cancel"]').click();
  await settle(20);
  assert.equal(apiCalls.filter((c) => c.body.action === 'reject_cancel').length, 0, 'Empty reject reason MUST be blocked');
  rejModal.querySelector('[data-field="rejectCancelReason"]').value = 'Thiếu xác nhận phí hủy từ KS';
  rejModal.querySelector('[data-action="submit-reject-cancel"]').click();
  await settle(50);
  assert.equal(apiCalls.filter((c) => c.body.action === 'reject_cancel').length, 1);

  // Approve cancel modal: verify fees, room release checkbox & calculated Cần lập phiếu chi hoàn notice
  envAcc.host.querySelector('[data-action="open-approve-cancel-modal"]').click();
  await settle(30);
  const appModal = envAcc.root.querySelector('[data-modal="approve-cancel"]');
  assert.ok(appModal);

  const supFeeInp = appModal.querySelector('[data-field="cancelFeeSupplierVnd"]');
  const custFeeInp = appModal.querySelector('[data-field="cancelFeeCustomerVnd"]');
  const releaseChk = appModal.querySelector('[data-field="supplierRoomReleased"]');
  const refundNotice = appModal.querySelector('[data-refund-task-notice="true"]');
  assert.ok(supFeeInp && custFeeInp && releaseChk && refundNotice);

  // Default custFee = 0, actualReceived = 6,000,000 -> Cần lập phiếu chi hoàn 6.000.000đ
  assert.equal(refundNotice.getAttribute('data-needs-refund'), 'true');
  assert.ok(refundNotice.textContent.includes('Cần lập phiếu chi hoàn'));
  assert.ok(refundNotice.textContent.includes('6.000.000đ'));

  // Enter NCC fee 1.000.000 & Customer fee 1.500.000 -> Cần lập phiếu chi hoàn 4.500.000đ
  supFeeInp.value = '1000000';
  supFeeInp.dispatchEvent(new envAcc.win.Event('input', { bubbles: true }));
  custFeeInp.value = '1500000';
  custFeeInp.dispatchEvent(new envAcc.win.Event('input', { bubbles: true }));
  releaseChk.checked = true;
  await settle(20);

  assert.ok(refundNotice.textContent.includes('4.500.000đ'), 'Refund notice dynamically recalculates actualReceived - cancelFeeCustomerVnd');
  assert.ok(refundNotice.textContent.includes('PT/PC'), 'Explicitly states prior PT/PC history is preserved');

  appModal.querySelector('[data-action="submit-approve-cancel"]').click();
  await settle(70);

  const confirmCall = apiCalls.find((c) => c.body.action === 'confirm_cancel');
  assert.ok(confirmCall);
  assert.equal(confirmCall.body.cancelFeeSupplierVnd, 1000000);
  assert.equal(confirmCall.body.cancelFeeCustomerVnd, 1500000);
  assert.equal(confirmCall.body.supplierRoomReleased, true);

  // Old PT8801 voucher history remains visible after cancel approval!
  const ptTab = envAcc.host.querySelector('[data-voucher-tab="PT"]');
  assert.ok(ptTab);
  ptTab.click();
  await settle(20);
  assert.ok(envAcc.host.textContent.includes('PT8801'), 'Old PT/PC voucher history MUST remain preserved');

  if (typeof cleanupAcc === 'function') cleanupAcc();
  await envAcc.win.happyDOM.close();
});

test('v6.8.29 [TC05] OpsOrderDetailView: 403 RBAC_PERMISSIONS_UPDATED shows polite banner WITHOUT wiping unsaved form draft state', async () => {
  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  const env = makeEnv(1280);
  const cleanup = await renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'sales@timestravel.vn', isSales: true },
    client: {
      getOrderDetail: async () => ({
        ok: true,
        order: makeOrder({ orderCode: 'TIMESBK_RBAC403', guestRepName: 'Khach Cu' }),
        items: []
      }),
      updateOrderHeader: async () => {
        throw Object.assign(new Error('Quyền vừa thay đổi'), {
          status: 403,
          code: 'RBAC_PERMISSIONS_UPDATED'
        });
      },
      listSuppliers: async () => ({ ok: true, suppliers: [] }),
      listOrderComments: async () => ({ ok: true, comments: [], unreadCount: 0 }),
      listVouchers: async () => ({ ok: true, vouchers: [] })
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK_RBAC403' });
  await settle(80);

  env.host.querySelector('[data-action="edit-order-info"]').click();
  await settle(30);

  const modal = env.root.querySelector('.ops-modal');
  assert.ok(modal);
  const inputs = modal.querySelectorAll('input[type="text"]');
  // guestRepName input holds 'Khach Cu'
  const repInp = Array.from(inputs).find((i) => i.value === 'Khach Cu');
  assert.ok(repInp);
  repInp.value = 'Khach Nhap Chua Luu Quan Trong';
  const noteTa = modal.querySelector('textarea');
  noteTa.value = 'Ghi chu nhap khong duoc mat';

  modal.querySelector('[data-action="save-order-info"]').click();
  await settle(50);

  const banner = env.root.querySelector('[data-rbac-permissions-updated="true"]');
  assert.ok(banner, 'Polite 403 RBAC_PERMISSIONS_UPDATED banner rendered');
  assert.ok(banner.textContent.includes('Bản nháp'));
  assert.equal(repInp.value, 'Khach Nhap Chua Luu Quan Trong', 'Unsaved guest draft MUST NOT be wiped');
  assert.equal(noteTa.value, 'Ghi chu nhap khong duoc mat', 'Unsaved note draft MUST NOT be wiped');

  if (typeof cleanup === 'function') cleanup();
  await env.win.happyDOM.close();
});

test('v6.8.29 [TC06] #7.5 OpsCommissionView: 2 independent columns (Khóa đơn vs Duyệt hoa hồng, 4 combinations) + full cancelled excluded from payout totals', async () => {
  const { renderOpsCommissionView } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');

  const apiCalls = [];
  const ordersFixture = [
    // Combo 1: UNLOCKED + COMM_UNAPPROVED
    { orderCode: 'TBK_U_P', status: 'confirmed', isLocked: false, approvalStatus: 'pending', baseProfit: 2000000, salesCommissionAmount: 400000, branch: 'VPĐN' },
    // Combo 2: LOCKED + COMM_UNAPPROVED (proves locking does NOT force commission approved!)
    { orderCode: 'TBK_L_P', status: 'confirmed', isLocked: true, approvalStatus: 'pending', baseProfit: 3000000, salesCommissionAmount: 600000, branch: 'VPĐN' },
    // Combo 3: UNLOCKED + COMM_APPROVED (proves approving commission does NOT force lock!)
    { orderCode: 'TBK_U_A', status: 'confirmed', isLocked: false, approvalStatus: 'approved', payoutStatus: 'unpaid', baseProfit: 4000000, salesCommissionAmount: 800000, branch: 'VPĐN' },
    // Combo 4: LOCKED + COMM_APPROVED
    { orderCode: 'TBK_L_A', status: 'confirmed', isLocked: true, approvalStatus: 'approved', payoutStatus: 'unpaid', baseProfit: 5000000, salesCommissionAmount: 1000000, branch: 'VPĐN' },
    // Partially cancelled (active portion still counts: 500,000)
    { orderCode: 'TBK_PART', status: 'partially_cancelled', isLocked: false, approvalStatus: 'approved', payoutStatus: 'unpaid', baseProfit: 2500000, salesCommissionAmount: 500000, branch: 'VPĐN' },
    // Full cancelled (MUST BE EXCLUDED from active commission payout summary total!)
    { orderCode: 'TBK_CANCEL', status: 'cancelled', isLocked: false, approvalStatus: 'approved', payoutStatus: 'unpaid', baseProfit: 9000000, salesCommissionAmount: 9000000, branch: 'VPĐN' }
  ];

  const env = makeEnv(1280);
  const cleanup = await renderOpsCommissionView(env.host, {
    doc: env.doc,
    actor: { email: 'acc@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canApproveCommission: true, canLockOrder: true },
    client: {
      getCommissionBoard: async () => ({ ok: true, ruleConfigured: true, canLockOrder: true, canApproveCommission: true, orders: ordersFixture }),
      setCommissionDecision: async (orderCode, decision) => {
        apiCalls.push({ action: 'set_commission_decision', orderCode, decision });
        return { ok: true };
      },
      _request: async (url, opts) => {
        apiCalls.push({ url, ...opts.body });
        return { ok: true };
      }
    },
    onToast: () => {}
  }, { status: 'approved' });
  await settle(70);

  // Approved unpaid total = 800,000 + 1,000,000 + 500,000 = 2,300,000 (TBK_CANCEL 9,000,000 EXCLUDED!)
  const summaryCard = env.host.querySelector('[data-comm-summary-approved-unpaid]');
  assert.equal(summaryCard.getAttribute('data-comm-summary-approved-unpaid'), '2300000', 'Full cancelled order MUST be excluded from active payout total');
  assert.ok(env.host.querySelector('[data-cancelled-excluded-note="1"]'), 'Shows exclusion note for 1 full cancelled order');
  assert.equal(env.host.querySelector('.ops-fin-m-card[data-order-code="TBK_CANCEL"]'), null, 'Full cancelled order not shown in active payout cards');

  // Verify Combo 3 (UNLOCKED + COMM_APPROVED) & Combo 4 (LOCKED + COMM_APPROVED)
  const cardUA = env.host.querySelector('.ops-fin-m-card[data-order-code="TBK_U_A"]');
  const cardLA = env.host.querySelector('.ops-fin-m-card[data-order-code="TBK_L_A"]');
  assert.equal(cardUA.getAttribute('data-lock-comm-combo'), 'UNLOCKED__COMM_APPROVED');
  assert.equal(cardUA.querySelector('[data-control-col="order-lock"] [data-order-locked="true"]'), null, 'Unlocked approved card shows NO lock icon');
  assert.ok(cardUA.querySelector('[data-control-col="order-lock"] [data-action="lock-order"]'), 'Unlocked card exposes independent Khóa đơn button');
  assert.equal(cardUA.querySelector('[data-control-col="commission-approval"] [data-comm-approval-state]').getAttribute('data-comm-approval-state'), 'approved');

  assert.equal(cardLA.getAttribute('data-lock-comm-combo'), 'LOCKED__COMM_APPROVED');
  assert.ok(cardLA.querySelector('[data-control-col="order-lock"] [data-order-locked="true"] svg'), 'Locked card shows inline SVG lock icon');
  assert.ok(cardLA.querySelector('[data-control-col="order-lock"] [data-action="unlock-order"]'));

  // Partially cancelled card shows HỦY MỘT PHẦN red badge & dark-red left border
  const cardPart = env.host.querySelector('.ops-fin-m-card[data-order-code="TBK_PART"]');
  assert.equal(cardPart.querySelector('[data-cancel-badge="partially_cancelled"]').textContent.trim(), 'HỦY MỘT PHẦN');
  assert.equal(cardPart.classList.contains('tt-ops-card-cancelled'), true);

  // Switch to 'pending' tab -> verify Combo 1 (UNLOCKED__COMM_UNAPPROVED) & Combo 2 (LOCKED__COMM_UNAPPROVED)
  env.host.querySelector('[data-comm-tab="pending"]').click();
  await settle(30);
  const cardUP = env.host.querySelector('.ops-fin-m-card[data-order-code="TBK_U_P"]');
  const cardLP = env.host.querySelector('.ops-fin-m-card[data-order-code="TBK_L_P"]');
  assert.equal(cardUP.getAttribute('data-lock-comm-combo'), 'UNLOCKED__COMM_UNAPPROVED');
  assert.equal(cardLP.getAttribute('data-lock-comm-combo'), 'LOCKED__COMM_UNAPPROVED', 'Locked pending order MUST remain in pending tab (decoupled!)');
  assert.ok(cardLP.querySelector('[data-control-col="order-lock"] [data-order-locked="true"] svg'));
  assert.equal(cardLP.querySelector('[data-control-col="commission-approval"] [data-comm-approval-state]').getAttribute('data-comm-approval-state'), 'pending');

  // Clicking independent Khóa đơn button calls lock_order (not set_commission_decision)
  cardUP.querySelector('[data-action="lock-order"]').click();
  await settle(50);
  assert.equal(apiCalls.some((c) => c.action === 'lock_order' && c.orderCode === 'TBK_U_P'), true);

  cleanup();
  await env.win.happyDOM.close();
});

test('v6.8.29 [TC07] #7.4 OpsDashboardView: cancelledOrdersSummary renders separate fee/refund sub-metrics & confirms exclusion from Revenue/NET/Profit/Nights KPIs', async () => {
  const { renderOpsDashboardView } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');

  const cancelledSummaryFixture = {
    cancelledCount: 2,
    partiallyCancelledCount: 1,
    cancelFeeSupplierVnd: 1200000,
    cancelFeeCustomerVnd: 1800000,
    customerRefundRequired: 4200000,
    actualReceived: 6000000,
    actualPaid: 1200000
  };

  // Manager Dashboard
  const envMgr = makeEnv(1280);
  const cleanupMgr = await renderOpsDashboardView(envMgr.host, {
    doc: envMgr.doc,
    actor: { email: 'mgr@timestravel.vn', isManager: true, canSeeActualPaid: true },
    client: {
      getWorkspaceDashboard: async () => ({
        ok: true,
        viewMode: 'manager',
        ym: '2026-12',
        heroOrderProfit: { value: 15000000, completeNetOrdersCount: 5, totalOrdersCount: 5 },
        finance4Groups: {},
        branchProfitBreakdown: [],
        attentionPoints: { items: [] },
        topStaff: [],
        topCustomers: [],
        cancelledOrdersSummary: cancelledSummaryFixture
      }),
      getHotelRoomNightsReport: async () => ({ ok: true, rows: [], months: [] })
    },
    navigate: () => {},
    onToast: () => {}
  });
  await settle(60);

  const summaryEl = envMgr.host.querySelector('[data-cancelled-orders-summary="true"]');
  assert.ok(summaryEl, 'Manager Dashboard renders cancelledOrdersSummary card');
  assert.ok(summaryEl.querySelector('[data-cancelled-exclusion-note="true"]').textContent.includes('Doanh thu, NET, Lợi nhuận và Đêm phòng'));
  assert.ok(summaryEl.querySelector('[data-cancelled-metric="cancelFeeSupplierVnd"]').textContent.includes('1.200.000đ'));
  assert.ok(summaryEl.querySelector('[data-cancelled-metric="cancelFeeCustomerVnd"]').textContent.includes('1.800.000đ'));
  assert.ok(summaryEl.querySelector('[data-cancelled-metric="customerRefundRequired"]').textContent.includes('4.200.000đ'));
  assert.ok(summaryEl.querySelector('[data-cancelled-metric="actualPaid"]'));
  cleanupMgr();
  await envMgr.win.happyDOM.close();

  // Sales Dashboard: renders cancelledOrdersSummary WITHOUT exposing actualPaid
  const envSales = makeEnv(1280);
  const cleanupSales = await renderOpsDashboardView(envSales.host, {
    doc: envSales.doc,
    actor: { email: 'sales@timestravel.vn', isSales: true, canSeeActualPaid: false },
    client: {
      getWorkspaceDashboard: async () => ({
        ok: true,
        viewMode: 'sales',
        ym: '2026-12',
        actorSummary: { name: 'Minh Sales', branchCode: 'VPĐN' },
        todoCounts: {},
        myMetrics: {},
        myBranchRank: { myRank: 1, branchPeerCount: 4, branchCode: 'VPĐN' },
        paymentTracking: {},
        scheduleAndCommission: {},
        cancelledOrdersSummary: cancelledSummaryFixture
      })
    },
    navigate: () => {},
    onToast: () => {}
  });
  await settle(60);

  const salesSummary = envSales.host.querySelector('[data-cancelled-orders-summary="true"]');
  assert.ok(salesSummary, 'Sales Dashboard renders cancelledOrdersSummary card');
  assert.equal(salesSummary.querySelector('[data-cancelled-metric="actualPaid"]'), null, 'Sales Dashboard MUST hide actualPaid');
  cleanupSales();
  await envSales.win.happyDOM.close();
});

test('v6.8.29 [TC08] Hygiene: Zero Unicode Emoji & Zero External CDN across all 4 owned files', () => {
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'src/views/ops/OpsOrderListView.js',
    'src/views/ops/OpsOrderDetailView.js',
    'src/views/ops/OpsCommissionView.js',
    'src/views/ops/OpsDashboardView.js',
    'tests/v6829_cancel_lock_ui.test.cjs'
  ]) {
    const txt = readRepo(rel);
    assert.equal(strictEmojiRe.test(txt), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(txt), false, `Zero-CDN violation in ${rel}`);
  }
});
