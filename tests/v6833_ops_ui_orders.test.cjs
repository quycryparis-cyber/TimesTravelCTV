'use strict';

/**
 * v6.8.33 BATCH1 (Thẻ 20) — w1-ops-ui-orders (#13.1, #15 UI, #16/#17 UI, #18 UI)
 * Covers:
 *  - #13.1 OpsWorkspaceApp: createIsolatedPilotSampleRequest calls real OpsClient API (0 fake sessionStorage) & propagates todoFilter/category
 *  - #15 UI: immutable VN GMT+7 bookingDate (no Chỉnh button) + optional backfillReferenceDate + strict roomsCount > 0 (no fallback = 1)
 *  - #17 UI: Dashboard 'Có code chưa trả khách' -> todoFilter='has_code_unreturned', OrderList pill + clear, inline CODE handover button with inFlight lock (copy does NOT mark returned), CTV Support Feedback filter (TT-...) + Sales scope hide Mở đơn
 *  - #18 UI: Pilot Accountant 2-way comments, explicit error banner (preserves draft text), explicit 'Chế độ Chỉ xem (Chưa nghiệm thu)' label
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

const OWNED_VIEWS = [
  'src/views/ops/OpsWorkspaceApp.js',
  'src/views/ops/OpsQuickOrderView.js',
  'src/views/ops/OpsDetailedOrderView.js',
  'src/views/ops/OpsOrderDetailView.js',
  'src/views/ops/OpsOrderListView.js',
  'src/views/ops/OpsDashboardView.js'
];

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;

function withDom(fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1024, height: 800 });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage']) {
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

test('v6.8.33 [UI-01] Hygiene: 0 Emoji Unicode across 6 owned Ops views & OpsWorkspaceApp has 0 fake sessionStorage pilot sample writes', () => {
  for (const rel of OWNED_VIEWS) {
    const src = read(rel);
    assert.equal(EMOJI_RE.test(src), false, `${rel} must not contain Emoji Unicode`);
  }
  const wsSrc = read('src/views/ops/OpsWorkspaceApp.js');
  assert.equal(wsSrc.includes('tt_pilot_sample_requests_v1'), false, 'fake sessionStorage key must be removed');
  assert.match(wsSrc, /client\.createPilotSampleRequest/);
});

test('v6.8.33 [UI-02] #13.1 OpsWorkspaceApp: createPilotSampleRequest calls real API and fails cleanly if server rejects or omits ID', withDom(async (win, doc) => {
  const { openOpsWorkspace } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const calls = [];
  let nextSampleRes = { ok: true, requestId: 'PREQ_SRV_901', requestCode: 'PREQ_SRV_901' };

  const client = {
    async getBootstrap() {
      const p = win.sessionStorage.getItem('tt_ops_pilot_persona') || '';
      if (p === 'ctv') {
        throw Object.assign(new Error('OPS_FORBIDDEN'), { status: 403 });
      }
      return {
        ok: true,
        actor: { isSuperAdmin: true, email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin' },
        config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' }
      };
    },
    async listOpsNotifications() { return { ok: true, notifications: [], unreadCount: 0 }; },
    async fetchCatalogIndex() { return []; },
    async getWorkspaceDashboard() { return { ok: true, viewRole: 'manager', heroOrderProfit: {}, finance4Groups: {} }; },
    async createPilotSampleRequest(payload) {
      calls.push(payload);
      return nextSampleRes;
    }
  };

  const handle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    client,
    doc,
    actor: { isSuperAdmin: true, email: 'book.timestravel@gmail.com', name: 'Founder' }
  });
  await tick(60);

  // Switch to CTV persona -> 403 block with 'Tạo yêu cầu mẫu (TEST)' button
  const ctvBtn = handle.rootEl.querySelector('[data-pilot-persona="ctv"]');
  assert.ok(ctvBtn, 'CTV persona pill rendered');
  ctvBtn.click();
  await tick(80);

  const sampleBtn = handle.rootEl.querySelector('[data-action="create-pilot-sample-request"]');
  assert.ok(sampleBtn, 'sample button rendered on Pilot');

  // Case 1: Server omits requestId -> must show error, NOT fake success
  nextSampleRes = { ok: false, error: 'PILOT_ONLY_BLOCKED', message: 'Chỉ được tạo trên Pilot' };
  sampleBtn.click();
  await tick(60);
  assert.equal(calls.length, 1);
  const fb = handle.rootEl.querySelector('[data-pilot-sample-feedback="true"]');
  assert.equal(fb.hidden, false);
  assert.match(fb.className, /ops-alert-red/);
  assert.match(fb.textContent, /Chỉ được tạo trên Pilot/);

  // Case 2: Server returns real requestId -> show success with server ID & no fake sessionStorage write
  nextSampleRes = { ok: true, requestId: 'PREQ_SRV_901', requestCode: 'PREQ_SRV_901' };
  sampleBtn.click();
  await tick(60);
  assert.equal(calls.length, 2);
  assert.match(fb.className, /ops-alert-blue/);
  assert.match(fb.textContent, /PREQ_SRV_901/);
  assert.equal(win.sessionStorage.getItem('tt_pilot_sample_requests_v1'), null);

  handle.close();
}));

test('v6.8.33 [UI-03] #15 OpsQuickOrderView: immutable bookingDate + rooms <= 0 or float shows red error, disables Save, does NOT fallback to 1 room', withDom(async (win, doc) => {
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const created = [];

  const dispose = renderOpsQuickOrderView(host, {
    doc,
    actor: { isSuperAdmin: true, email: 'sales@timestravel.vn' },
    bootstrap: { actor: { isSuperAdmin: true }, config: { activeDataEnv: 'pilot' } },
    state: { suppliersCache: [], catalogHotels: [], hotelDetailCache: new Map() },
    client: {
      listSuppliers: async () => ({ suppliers: [] }),
      createQuickOrder: async (p) => { created.push(p); return { order: { orderCode: 'TIMESBK0099' }, items: [] }; }
    },
    onToast: () => {},
    onOpenEmailPreview: () => {},
    getHotelRoomTypes: async () => ({ options: ['Deluxe'], hasCatalogRooms: true, matchedHotelId: 'h1', loadError: false })
  }, {
    supplierName: 'Hotel A',
    checkIn: '2026-08-10',
    checkOut: '2026-08-12',
    guestRepName: 'Khach Test',
    roomLines: [{ roomName: 'Deluxe', qty: 2, unitSell: 2000000, manualSellOverride: true }]
  });
  await tick(50);

  // v6.8.41 (T22-M03 [8.1]): No Chỉnh button, no backfillReferenceDate, and bookingDate row hidden on Quick Order
  assert.equal(host.querySelector('[data-action="toggle-booking-date-edit"]'), null);
  assert.equal(host.querySelector('[data-field="bookingDate"]'), null);
  assert.equal(host.querySelector('[data-booking-date-display="true"]'), null);
  assert.equal(host.querySelector('[data-field="backfillReferenceDate"]'), null);

  const qtyInp = host.querySelector('[data-field="roomQty"]');
  const saveBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Lưu đơn');
  const recVal = host.querySelector('[data-receivable-value="true"]');
  assert.equal(recVal.textContent.trim(), '8.000.000đ');
  assert.equal(saveBtn.disabled, false);

  for (const badQty of ['0', '-1', '1.5']) {
    qtyInp.value = badQty;
    qtyInp.dispatchEvent(new win.Event('input', { bubbles: true }));
    const errEl = host.querySelector('[data-room-qty-error="true"]');
    assert.equal(errEl.hidden, false, `red error shown for qty=${badQty}`);
    assert.equal(qtyInp.getAttribute('aria-invalid'), 'true');
    assert.equal(saveBtn.disabled, true, `save disabled for qty=${badQty}`);
    assert.equal(recVal.textContent.includes('4.000.000đ'), false, 'must NOT silently compute as 1 room');
    assert.match(recVal.textContent, /Số phòng không hợp lệ/);
  }

  // Restore valid qty = 1 -> unlocks save and computes cleanly
  qtyInp.value = '1';
  qtyInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.equal(host.querySelector('[data-room-qty-error="true"]').hidden, true);
  assert.equal(saveBtn.disabled, false);
  assert.equal(recVal.textContent.trim(), '4.000.000đ');

  dispose();
}));

test('v6.8.33 [UI-04] #15 OpsDetailedOrderView: immutable bookingDate + rooms <= 0 disables Save & does not fallback to 1 room', withDom(async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: { isSuperAdmin: true, email: 'sales@timestravel.vn' },
    state: { suppliersCache: [], catalogHotels: [], hotelDetailCache: new Map() },
    client: { listSuppliers: async () => ({ suppliers: [] }), createDetailedOrder: async () => ({ ok: true }) },
    getHotelRoomTypes: async () => ({ options: ['Deluxe'], hasCatalogRooms: true, matchedHotelId: 'h1', loadError: false }),
    onToast: () => {}
  }, {
    guestRepName: 'Khach Detailed',
    items: [{
      serviceType: 'hotel',
      supplierName: 'Hotel B',
      checkIn: '2026-08-10',
      checkOut: '2026-08-12',
      expanded: true,
      roomLines: [{ roomName: 'Deluxe', qty: 2, unitSell: 1500000, manualSellOverride: true }]
    }]
  });
  await tick(50);

  assert.equal(host.querySelector('[data-action="toggle-booking-date-edit"]'), null);
  assert.equal(host.querySelector('[data-field="bookingDate"]'), null);
  assert.equal(host.querySelector('[data-field="backfillReferenceDate"]'), null);

  const qtyInp = host.querySelector('[data-field="roomQty"]');
  const saveMobile = host.querySelector('[data-action="save-order-mobile"]');
  assert.equal(saveMobile.disabled, false);

  qtyInp.value = '0';
  qtyInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.equal(host.querySelector('[data-room-qty-error="true"]').hidden, false);
  assert.equal(saveMobile.disabled, true);

  qtyInp.value = '-2';
  qtyInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.equal(host.querySelector('[data-room-qty-error="true"]').hidden, false);
  assert.equal(saveMobile.disabled, true);

  qtyInp.value = '2';
  qtyInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.equal(host.querySelector('[data-room-qty-error="true"]').hidden, true);
  assert.equal(saveMobile.disabled, false);

  handle.destroy();
}));

test('v6.8.33 [UI-05] #17 Dashboard "Có code chưa trả khách" navigates with todoFilter="has_code_unreturned" & OrderList applies pill + clear + Support filter (TT-...) + Sales hides out-of-scope Mở đơn', withDom(async (win, doc) => {
  const { renderOpsDashboardView } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');
  const { renderOpsOrderListView, resetOpsOrderListState } = await importEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const navCalls = [];
  const dashHost = doc.createElement('div');
  doc.body.appendChild(dashHost);

  const dashHandle = await renderOpsDashboardView(dashHost, {
    doc,
    actor: { email: 'sales1@timestravel.vn', name: 'Sales 1', isSales: true },
    client: {
      getWorkspaceDashboard: async () => ({
        ok: true,
        viewMode: 'sales',
        todoCounts: { unsentCount: 1, waitingCodeCount: 2, hasCodeUnreturnedCount: 3 },
        myMetrics: {},
        myBranchRank: {},
        paymentTracking: {},
        scheduleAndCommission: {}
      })
    },
    navigate: (route, params) => navCalls.push({ route, params }),
    onToast: () => {}
  }, {});
  await tick(50);

  const unretCard = dashHost.querySelector('[data-todo-card="unreturned"]');
  assert.ok(unretCard);
  unretCard.click();
  assert.equal(navCalls.length, 1);
  assert.equal(navCalls[0].route, 'orders');
  assert.equal(navCalls[0].params.todoFilter, 'has_code_unreturned');
  assert.equal(navCalls[0].params.status, '');
  dashHandle?.destroy?.();

  // OrderList receives todoFilter='has_code_unreturned'
  const listCalls = [];
  const supportCalls = [];
  const listHost = doc.createElement('div');
  doc.body.appendChild(listHost);
  const listHandle = await renderOpsOrderListView(listHost, {
    doc,
    actor: { email: 'sales1@timestravel.vn', name: 'Sales 1', isSales: true },
    client: {
      listOrders: async (q) => {
        listCalls.push(q);
        return {
          ok: true,
          orders: [
            { orderCode: 'TIMESBK0001', status: 'confirmed', primarySupplierCodeRef: 'HB101', unreturnedCodeItemsCount: 1, codeReturnedToCustomer: false },
            { orderCode: 'TIMESBK0002', status: 'confirmed', primarySupplierCodeRef: 'HB102', unreturnedCodeItemsCount: 0, codeReturnedToCustomer: true }
          ]
        };
      },
      listCtvRequests: async (q) => {
        supportCalls.push({ fn: 'list', q });
        return {
          ok: true,
          requests: [
            {
              requestId: 'TT-100001',
              requestCode: 'TT-100001',
              requestCategory: 'SUPPORT',
              supportTypeLabel: 'Góp ý quy trình',
              note: 'Cần hỗ trợ giá Tết',
              ctvName: 'CTV Lan',
              ownerTeam: 'CSKH',
              slaMinutes: 30,
              status: 'Mới nhận'
            },
            {
              requestId: 'REQ_OTHER_SALES',
              requestKind: 'CONFIRM_BOOKING',
              hotelName: 'Hotel Other',
              linkedOpsOrderCode: 'TIMESBK1126',
              claimedBySalesEmail: 'sales2@timestravel.vn'
            }
          ]
        };
      },
      claimSupportTicket: async (id) => { supportCalls.push({ fn: 'claim', id }); return { ok: true, status: 'Đang xử lý' }; },
      respondSupportTicket: async (id, pl) => { supportCalls.push({ fn: 'reply', id, pl }); return { ok: true, status: 'Đã phản hồi' }; },
      resolveSupportTicket: async (id, pl) => { supportCalls.push({ fn: 'resolve', id, pl }); return { ok: true, status: 'Đã hoàn tất' }; }
    },
    onToast: () => {}
  }, { todoFilter: 'has_code_unreturned' });
  await tick(60);

  assert.equal(listCalls[0].todoFilter, 'has_code_unreturned');
  const todoChip = listHost.querySelector('[data-chip-key="todoFilter"]');
  assert.ok(todoChip, 'todoFilter pill rendered');
  assert.match(todoChip.textContent, /Có code chưa trả khách/);
  assert.ok(listHost.querySelector('[data-action="clear-all-filters"]'), 'clear filter button rendered');
  // Only TIMESBK0001 (unreturned) should appear
  assert.ok(listHost.querySelector('[data-order-code="TIMESBK0001"]'));
  assert.equal(listHost.querySelector('[data-order-code="TIMESBK0002"]'), null);

  // Clear filter -> both orders visible
  listHost.querySelector('[data-action="clear-all-filters"]').click();
  await tick(60);
  assert.equal(listHost.querySelector('[data-chip-key="todoFilter"]'), null);
  assert.ok(listHost.querySelector('[data-order-code="TIMESBK0002"]'));

  // Switch to Yêu cầu CTV tab -> Sales must NOT see 'Mở đơn TIMESBK1126' owned by sales2
  listHost.querySelector('[data-tab="ctv-requests"]').click();
  await tick(60);
  const otherCard = listHost.querySelector('[data-ctv-request-id="REQ_OTHER_SALES"]');
  assert.ok(otherCard);
  assert.equal(otherCard.querySelector('[data-action="open-linked-order"]'), null, 'Sales must not see Mở đơn outside own scope');

  // Filter 'Góp ý & hỗ trợ' (support_feedback) -> Tiếp nhận / Phản hồi (tách ghi chú nội bộ) / Hoàn tất
  listHost.querySelector('[data-ctv-category-filter="support_feedback"]').click();
  await tick(60);
  const supCard = listHost.querySelector('[data-support-ticket="TT-100001"]');
  assert.ok(supCard, 'Support ticket TT-100001 shown under Góp ý & hỗ trợ');
  assert.equal(listHost.querySelector('[data-ctv-request-id="REQ_OTHER_SALES"]'), null);

  supCard.querySelector('[data-action="claim-support-ticket"]').click();
  await tick(40);
  assert.ok(supportCalls.some((c) => c.fn === 'claim' && c.id === 'TT-100001'));

  const pubInp = listHost.querySelector('[data-support-ticket="TT-100001"] [data-field="supportPublicReply"]');
  const intInp = listHost.querySelector('[data-support-ticket="TT-100001"] [data-field="supportInternalNote"]');
  pubInp.value = 'Đã tiếp nhận và kiểm tra giá';
  intInp.value = 'Lưu ý nội bộ cho quản lý';
  listHost.querySelector('[data-support-ticket="TT-100001"] [data-action="reply-support-ticket"]').click();
  await tick(40);
  const replyCall = supportCalls.find((c) => c.fn === 'reply' && c.id === 'TT-100001');
  assert.ok(replyCall);
  assert.equal(replyCall.pl.replyText, 'Đã tiếp nhận và kiểm tra giá');
  assert.equal(replyCall.pl.internalNote, 'Lưu ý nội bộ cho quản lý');

  listHost.querySelector('[data-support-ticket="TT-100001"] [data-action="resolve-support-ticket"]').click();
  await tick(40);
  assert.ok(supportCalls.some((c) => c.fn === 'resolve' && c.id === 'TT-100001'));

  listHandle.destroy();
}));

test('v6.8.33 [UI-06] #17.2 & #18 OpsOrderDetailView: inline CODE handover button (inFlight lock, copy does NOT mark returned) + Pilot Accountant 2-way comments with explicit error preservation & Read-only label', withDom(async (win, doc) => {
  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  let markCalls = 0;
  let resolveMark = null;
  let currentItem = {
    itemId: 'item_01',
    serviceType: 'hotel',
    supplierName: 'Silk Path Sa Pa',
    supplierCodeRef: 'SP2026',
    codeReturnedToCtv: false,
    checkIn: '2026-12-24',
    checkOut: '2026-12-25',
    nights: 1,
    adults: 2,
    children: 0,
    roomLines: [{ roomName: 'Duplex', qty: 1, nights: 1, unitSell: 5250000, unitNet: 4500000 }],
    surcharges: [],
    itemStatus: 'confirmed'
  };

  // Part A: Sales user tests CODE copy (must NOT call markCodeReturned) + inline handover button with inFlight lock
  const destroySales = renderOpsOrderDetailView(host, {
    doc,
    actor: { isSuperAdmin: true, email: 'sales1@timestravel.vn', name: 'Nguyễn Sales' },
    bootstrap: { actor: { isSuperAdmin: true, email: 'sales1@timestravel.vn', name: 'Nguyễn Sales' }, config: { activeDataEnv: 'pilot' } },
    state: { suppliersCache: [] },
    client: {
      getOrderDetail: async () => ({
        order: { orderCode: 'TIMESBK5555', status: 'confirmed', dataEnv: 'pilot', bookingDate: '2026-12-01', createdAt: '2026-12-01T03:30:00.000Z', guestRepName: 'Khách A', totalReceivable: 5250000 },
        items: [currentItem]
      }),
      listOrderComments: async () => ({ comments: [] }),
      listSuppliers: async () => ({ suppliers: [] }),
      listVouchers: async () => ({ vouchers: [] }),
      markCodeReturned: async (oc, iid) => {
        markCalls += 1;
        await new Promise((r) => { resolveMark = r; });
        currentItem = {
          ...currentItem,
          codeReturnedToCtv: true,
          codeReturnedAt: '2026-12-02T04:15:00.000Z',
          codeReturnedBy: 'sales1@timestravel.vn',
          codeReturnedByName: 'Nguyễn Sales'
        };
        return { ok: true, orderCode: oc, itemId: iid, item: currentItem, codeReturnedAt: currentItem.codeReturnedAt, codeReturnedByName: currentItem.codeReturnedByName };
      }
    },
    getHotelRoomTypes: async () => ({ options: ['Duplex'], hasCatalogRooms: true, matchedHotelId: 'h1', loadError: false }),
    onToast: () => {},
    navigate: () => {}
  }, { orderCode: 'TIMESBK5555' });
  await tick(100);

  // Copy button must NOT mark CODE returned
  const copyBtn = host.querySelector('[data-action="copy-code-return"]');
  assert.ok(copyBtn);
  copyBtn.click();
  await tick(30);
  assert.equal(markCalls, 0, 'Copying for Zalo/Email must NOT mark code returned');

  // Inline handover button right next to CODE pill -> double-click protected by inFlight lock
  const inlineBtn = host.querySelector('[data-action="handover-code-inline"]');
  assert.ok(inlineBtn, 'Inline handover CODE button rendered right beside CODE pill');
  inlineBtn.click();
  inlineBtn.click();
  await tick(20);
  assert.equal(markCalls, 1, 'inFlight lock prevents duplicate markCodeReturned calls');
  resolveMark();
  await tick(100);

  const handedBadge = host.querySelector('[data-code-handed-over="item_01"]');
  assert.ok(handedBadge, 'Handed-over badge rendered with actor & timestamp');
  assert.match(handedBadge.textContent, /Nguyễn Sales/);
  destroySales();

  // Part B: Pilot Accountant Persona -> sees 'Chế độ Chỉ xem (Chưa nghiệm thu)' on finance/edit,
  // can send 2-way comments on Pilot, and API errors show red banner while keeping draft text intact
  const hostAcc = doc.createElement('div');
  doc.body.appendChild(hostAcc);
  let failNextComment = true;
  const commentCalls = [];

  const destroyAcc = renderOpsOrderDetailView(hostAcc, {
    doc,
    actor: {
      email: 'book.timestravel@gmail.com',
      name: 'Kế toán Pilot',
      pilotPersonaActive: 'accountant',
      isPilotPersonaReadOnly: true,
      isAccountant: true,
      canViewFinancialColumns: true
    },
    bootstrap: {
      actor: {
        email: 'book.timestravel@gmail.com',
        name: 'Kế toán Pilot',
        pilotPersonaActive: 'accountant',
        isPilotPersonaReadOnly: true,
        isAccountant: true,
        canViewFinancialColumns: true
      },
      config: { activeDataEnv: 'pilot' }
    },
    state: { suppliersCache: [] },
    client: {
      getOrderDetail: async () => ({
        order: { orderCode: 'TIMESBK5555', status: 'confirmed', dataEnv: 'pilot', bookingDate: '2026-12-01', guestRepName: 'Khách A', totalReceivable: 5250000 },
        items: [currentItem]
      }),
      listOrderComments: async () => ({ comments: [] }),
      listSuppliers: async () => ({ suppliers: [] }),
      listVouchers: async () => ({ vouchers: [] }),
      addOrderComment: async (pl) => {
        commentCalls.push(pl);
        if (failNextComment) {
          throw new Error('Mất kết nối máy chủ tạm thời');
        }
        return {
          ok: true,
          comment: { commentId: 'CMT_99', body: pl.body, authorName: 'Kế toán Pilot', createdAt: '2026-12-02T05:00:00.000Z' }
        };
      }
    },
    getHotelRoomTypes: async () => ({ options: ['Duplex'], hasCatalogRooms: true, matchedHotelId: 'h1', loadError: false }),
    onToast: () => {},
    navigate: () => {}
  }, { orderCode: 'TIMESBK5555', openComments: true });
  await tick(100);

  // Explicit 'Chế độ Chỉ xem (Chưa nghiệm thu)' banner and finance button label
  const roBanner = hostAcc.querySelector('[data-persona-readonly-banner="true"]');
  assert.ok(roBanner);
  assert.match(roBanner.textContent, /Chế độ Chỉ xem \(Chưa nghiệm thu\)/);
  const finBtn = hostAcc.querySelector('[data-action="open-finance-drawer"]');
  assert.match(finBtn.textContent, /Chế độ Chỉ xem \(Chưa nghiệm thu\)/);

  // Pilot Accountant comment notice + edit request button available on isolated Pilot
  assert.ok(hostAcc.querySelector('[data-pilot-accountant-comment-banner="true"]'));
  assert.ok(hostAcc.querySelector('[data-edit-req-action="open"]'));

  // API error must surface explicit red banner AND keep draft textarea intact
  const ta = hostAcc.querySelector('[data-field="commentBody"]');
  ta.value = 'Sales kiểm tra lại phụ thu đêm 24/12 giúp chị';
  ta.dispatchEvent(new win.Event('input', { bubbles: true }));
  hostAcc.querySelector('[data-action="send-comment"]').click();
  await tick(60);

  assert.equal(commentCalls.length, 1);
  const errBanner = hostAcc.querySelector('[data-comment-error-banner="true"]');
  assert.equal(errBanner.hidden, false, 'Error banner must be visible on API error');
  assert.match(errBanner.textContent, /Mất kết nối máy chủ tạm thời/);
  assert.equal(ta.value, 'Sales kiểm tra lại phụ thu đêm 24/12 giúp chị', 'Draft text must be preserved for retry');

  // Retry succeeds -> comment rendered & draft cleared
  failNextComment = false;
  hostAcc.querySelector('[data-action="send-comment"]').click();
  await tick(60);
  assert.equal(commentCalls.length, 2);
  assert.ok(hostAcc.querySelector('[data-comment-id="CMT_99"]'));
  assert.equal(hostAcc.querySelector('[data-field="commentBody"]').value, '');
  destroyAcc();
}));
