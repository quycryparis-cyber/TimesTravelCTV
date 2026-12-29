'use strict';

/**
 * Times Travel CTV v6.11.53 — Order Detail UX & Reliability Verification Suite (Worker w-v53-detail)
 * Covers:
 *   TC01 (#2): Service "⋯" dropdown menu — opaque #FFFFFF background, z-index 2500, elevated card/head .is-menu-open,
 *              click-outside & Escape close, preserves 4 actions & RBAC
 *   TC02 (#3): Zero Chỉnh sửa / Đóng toggle buttons in Customer & Service cards (OpsOrderDetailView & OpsOrderDetailInlineEditor),
 *              always-direct inline editing, single unified Lưu thay đổi button saving Customer + dirty Service 2 while keeping Service 1 100% intact
 *   TC03 (#4): Chứng từ của đơn — removes both verbose explanation lines & wasted whitespace when empty, preserves tabs & voucher rows when N > 0
 *   TC04 (#5): Quick-clear "×" button in Supplier Picker (Đổi NCC & Thêm dịch vụ modals) + shared .ops-sup-input-wrap / .ops-sup-clear-btn CSS
 *   TC05 (#6A): Tổng phải thu = 100.000.000đ when selling price entered (50M × 1 × 2) even if NET missing & stale pricingStatus === 'PENDING_PRICE'
 *   TC06 (#7): Đặt lịch thanh toán NCC modal — Mobile 2-line / Desktop 1-row structure, sticky footer, scrollable list, save 1 & 3 installments across year, 0 auto-voucher
 *   TC07: Policy hygiene (0 Unicode Emoji, 0 External CDN, :where(#tt-ops-root) scoping, preserves .tt-net-inline-dd / .ops-vat-* / .ops-alert)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const ROOT = path.resolve(__dirname, '..');
const loadEsm = (...segs) => import(`${pathToFileURL(path.join(ROOT, ...segs)).href}?t=${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

const SAMPLE_CUSTOMERS = [
  {
    customerId: 'cus_retail_01',
    profileCode: 'K0001',
    customerType: 'RETAIL',
    name: 'Linh founder',
    phone: '0969024222',
    email: 'linh@example.vn'
  },
  {
    customerId: 'cus_ctv_01',
    ctvId: 'cus_ctv_01',
    ctvUid: 'uid_ctv_antravel',
    profileCode: 'C0001',
    customerType: 'CTV',
    ctvName: 'An Travel',
    name: 'An Travel',
    phone: '0912333444'
  }
];

const SAMPLE_SUPPLIERS = [
  {
    supplierCode: 'KS0001',
    facilityId: 'fac_wyndham',
    name: 'Wyndham Hoi An Royal Beachfront Resort & Spa 5*',
    serviceType: 'hotel',
    region: 'Quảng Nam',
    bookingEmail: 'res@wyndhamhoian.vn',
    emailVerifiedStatus: 'Đã xác minh'
  },
  {
    supplierCode: 'KS0002',
    facilityId: 'fac_angsana',
    name: 'Angsana Lăng Cô 5*',
    serviceType: 'hotel',
    region: 'Huế',
    bookingEmail: 'reservations-langco@angsana.com',
    emailVerifiedStatus: 'Đã xác minh'
  }
];

function makeDomEnv(width = 390, height = 844) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
  win.innerWidth = width;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);
  return { win, doc, root, host };
}

function makeOrder(overrides = {}) {
  return {
    orderCode: 'TIMESBK3226',
    orderName: 'Đơn thử nghiệm v6.11.53',
    status: 'unpaid',
    bookingDate: '2026-12-29',
    createdAt: '2026-12-29T07:30:00.000Z',
    customerType: 'RETAIL',
    customerId: 'cus_retail_01',
    retailCustomerId: 'cus_retail_01',
    retailCustomerName: 'Linh founder',
    retailProfileCode: 'K0001',
    guestRepName: 'Linh founder',
    guestPhone: '0969024222',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Mai Khánh Linh',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    totalReceivable: 5800000,
    actualReceived: 0,
    totalPayable: 3000000,
    actualPaid: 0,
    accountingNote: 'Ghi chú ban đầu',
    isLocked: false,
    ...overrides
  };
}

function makeTwoItems() {
  return [
    {
      itemId: 'item_01',
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      supplierName: 'Wyndham Hoi An Royal Beachfront Resort & Spa 5*',
      supplierCodeRef: '22242',
      supplierCodes: ['22242'],
      checkIn: '2026-12-30',
      checkOut: '2027-01-01',
      nights: 2,
      adults: 2,
      children: 0,
      infants: 0,
      roomsCount: 1,
      itemStatus: 'confirmed',
      roomLines: [{
        roomName: 'Superior Room King/Twin',
        qty: 1,
        nights: 2,
        bedType: 'Double',
        unitSell: 1900000,
        unitNet: 1500000,
        netStatus: 'set'
      }],
      surcharges: [],
      uncFiles: []
    },
    {
      itemId: 'item_02',
      serviceType: 'hotel',
      supplierCode: 'KS0002',
      supplierName: 'Angsana Lăng Cô 5*',
      supplierCodeRef: '',
      supplierCodes: [],
      checkIn: '2027-01-01',
      checkOut: '2027-01-03',
      nights: 2,
      adults: 2,
      children: 0,
      infants: 0,
      roomsCount: 1,
      itemStatus: 'draft_unsent',
      roomLines: [{
        roomName: 'Hạng phòng tiêu chuẩn',
        qty: 1,
        nights: 2,
        bedType: 'Double',
        unitSell: 1000000,
        unitNet: null,
        netStatus: 'missing'
      }],
      surcharges: [],
      uncFiles: []
    }
  ];
}

// ============================================================================
// TC01 (#2): Service "⋯" dropdown menu — opaque background, high z-index, close on outside click & Esc
// ============================================================================

test('v6.11.53 [TC01] #2 Service ⋯ menu: solid #FFFFFF CSS, elevated card/head .is-menu-open, 4 actions preserved, closes on outside click & Esc', async () => {
  const css = fs.readFileSync(path.join(ROOT, 'assets/ops-workspace.css'), 'utf8');
  assert.ok(css.includes('.ops-od-v32-svc-menu'), 'CSS must define .ops-od-v32-svc-menu');
  assert.ok(css.includes('background: #FFFFFF !important;'), 'Menu must enforce opaque #FFFFFF background');
  assert.ok(css.includes('opacity: 1 !important;'), 'Menu must enforce opacity: 1 !important');
  assert.ok(css.includes('z-index: 2500 !important;'), 'Menu must enforce z-index: 2500 !important');
  assert.ok(css.includes('.ops-od-v32-svc-card.is-menu-open'), 'Card must elevate stacking context on .is-menu-open');
  assert.ok(css.includes('.ops-od-v32-svc-head.is-menu-open'), 'Card header must elevate stacking context on .is-menu-open');
  assert.ok(css.includes('z-index: 1200 !important;'), 'Open card/head must use z-index: 1200 !important');
  assert.ok(css.includes('min-height: 40px;'), 'Menu items must have min-height: 40px');
  assert.ok(css.includes('padding: 9px 14px;'), 'Menu items must have padding: 9px 14px');

  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const env = makeDomEnv(390, 844);

  const cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true },
    client: {
      async getOrderDetail() { return { ok: true, order: makeOrder(), items: makeTwoItems(), uncAlerts: [] }; },
      async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    onOpenEmailPreview: () => {},
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3226' });
  await tick(70);

  const card1 = env.host.querySelector('[data-m01-service-card="item_01"]');
  const head1 = card1.querySelector('.ops-od-v32-svc-head');
  const moreBtn1 = card1.querySelector('[data-action="service-menu"][data-item-id="item_01"]');
  assert.ok(moreBtn1, '⋯ menu button must exist on service 1');

  // Open menu
  moreBtn1.click();
  await tick(20);
  const menu = card1.querySelector('[data-card-menu="item_01"]');
  assert.ok(menu, 'Dropdown menu must open');
  assert.ok(menu.classList.contains('ops-od-v32-svc-menu'), 'Dropdown menu must carry .ops-od-v32-svc-menu');
  assert.ok(card1.classList.contains('is-menu-open'), 'Service card must get .is-menu-open');
  assert.ok(head1.classList.contains('is-menu-open'), 'Service head must get .is-menu-open');

  // Verify all 4 standard actions exist
  assert.ok(menu.querySelector('[data-action="item-email"]'), 'Menu must keep Gửi/Xem email');
  assert.ok(menu.querySelector('[data-action="edit-item-supplier"]'), 'Menu must keep Đổi NCC');
  assert.ok(menu.querySelector('[data-action="item-unc"]'), 'Menu must keep Chứng từ UNC');
  assert.ok(menu.querySelector('[data-action="request-cancel-item"]'), 'Menu must keep Yêu cầu hủy (#HUY)');

  // Escape closes cleanly and strips .is-menu-open
  env.doc.dispatchEvent(new env.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await tick(15);
  assert.equal(card1.querySelector('[data-card-menu="item_01"]'), null, 'Escape must close menu');
  assert.equal(card1.classList.contains('is-menu-open'), false, 'Escape must clear .is-menu-open on card');
  assert.equal(head1.classList.contains('is-menu-open'), false, 'Escape must clear .is-menu-open on head');

  // Reopen then click outside -> closes cleanly
  moreBtn1.click();
  await tick(15);
  assert.ok(card1.querySelector('[data-card-menu="item_01"]'));
  env.doc.body.click();
  await tick(15);
  assert.equal(card1.querySelector('[data-card-menu="item_01"]'), null, 'Click outside must close menu');
  assert.equal(card1.classList.contains('is-menu-open'), false, 'Click outside must clear .is-menu-open');

  cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC02 (#3): Zero Chỉnh sửa / Đóng toggle buttons + Direct edit + Single Lưu thay đổi preserving Service 1
// ============================================================================

test('v6.11.53 [TC02] #3 Direct-edit UX: 0 Chỉnh sửa/Đóng buttons, single Lưu thay đổi saves Customer + Service 2 while keeping Service 1 100% intact', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const { mountOpsOrderDetailInlineEditor } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailInlineEditor.js');

  // Part A: OpsOrderDetailView (Mobile 390px & Desktop 1366px)
  const persistedOrder = makeOrder();
  const persistedItems = makeTwoItems();
  const savedHeaderCalls = [];
  const savedItemCalls = [];

  const env = makeDomEnv(1366, 840);
  const cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    client: {
      async getOrderDetail() {
        return {
          ok: true,
          order: JSON.parse(JSON.stringify(persistedOrder)),
          items: JSON.parse(JSON.stringify(persistedItems)),
          uncAlerts: []
        };
      },
      async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async updateOrderHeader(code, patch) {
        savedHeaderCalls.push({ code, patch: JSON.parse(JSON.stringify(patch)) });
        Object.assign(persistedOrder, patch);
        return { ok: true, order: persistedOrder };
      },
      async upsertOrderItem(code, item) {
        savedItemCalls.push({ code, item: JSON.parse(JSON.stringify(item)) });
        const idx = persistedItems.findIndex((x) => x.itemId === item.itemId);
        if (idx >= 0) persistedItems[idx] = JSON.parse(JSON.stringify(item));
        return { ok: true, item };
      },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    onOpenEmailPreview: () => {},
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3226' });
  await tick(70);

  // Zero redundant edit/close/per-card save buttons
  assert.equal(env.host.querySelector('[data-action="edit-customer-inline"]'), null, 'Customer Chỉnh sửa button must be removed');
  assert.equal(env.host.querySelector('[data-action="save-customer-inline"]'), null, 'Per-card Lưu khách hàng button must be removed');
  assert.equal(env.host.querySelector('[data-action="cancel-customer-inline"]'), null, 'Per-card Hủy khách hàng button must be removed');
  assert.equal(env.host.querySelector('[data-action="edit-service"]'), null, 'Service Chỉnh sửa button must be removed');
  assert.equal(env.host.querySelector('[data-action="close-edit-service"]'), null, 'Service Đóng button must be removed');
  assert.equal(env.host.querySelector('[data-action="save-service-item"]'), null, 'Per-card Lưu dịch vụ button must be removed');

  const custAndSvcBtns = Array.from(env.host.querySelectorAll('[data-m01-block="customer"] button, [data-m01-service-card] button'));
  for (const b of custAndSvcBtns) {
    const txt = String(b.textContent || '').trim();
    assert.notEqual(txt, 'Chỉnh sửa', 'No Chỉnh sửa button may exist on Customer/Service cards');
    assert.notEqual(txt, 'Đóng', 'No Đóng button may exist on Customer/Service cards');
    assert.notEqual(txt, 'Đóng chỉnh sửa', 'No Đóng chỉnh sửa button may exist');
  }

  // Strictly ONE global Lưu thay đổi button
  const saveOrderBtns = env.host.querySelectorAll('[data-action="save-order-changes"]');
  assert.equal(saveOrderBtns.length, 1, 'Must have strictly 1 unified Lưu thay đổi button for the entire order');

  // Business buttons & immutable info preserved
  assert.ok(env.host.querySelector('[data-action="handover-code-inline"][data-item-id="item_01"]'), 'Gửi / Bàn giao CODE preserved');
  assert.ok(env.host.querySelector('[data-action="send-supplier-email"][data-item-id="item_01"]'), 'Gửi NCC preserved');
  assert.ok(env.host.querySelector('[data-action="send-customer-email"][data-item-id="item_01"]'), 'Gửi khách preserved');
  assert.ok(env.host.querySelector('[data-action="add-service"]'), '+ Thêm dịch vụ preserved');
  assert.ok(env.host.querySelector('[data-ops-order-ctv-offer="1"]'), 'Read-only Ưu đãi CTV preserved');

  // Edit Customer directly (NO Chỉnh sửa click needed) & Service 2 directly (NO auto-save on typing!)
  const guestInp = env.host.querySelector('[data-customer-inline-field="guestRepName"]');
  const phoneInp = env.host.querySelector('[data-customer-inline-field="guestPhone"]');
  assert.ok(guestInp && phoneInp, 'Customer name & phone must be immediately editable');
  guestInp.value = 'Nguyễn Minh Anh';
  guestInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  phoneInp.value = '0905888999';
  phoneInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  const card2 = env.host.querySelector('[data-m01-service-card="item_02"]');
  const code2 = card2.querySelector('[data-inline-field="supplierCodeRef"]');
  const adults2 = card2.querySelector('[data-field="adults"]');
  const sell2 = card2.querySelector('[data-inline-field="unitSell"]');
  const net2 = card2.querySelector('[data-inline-field="unitNet"]');
  assert.ok(code2 && adults2 && sell2 && net2, 'Service 2 fields must be immediately editable');

  code2.value = 'ANG-9988';
  code2.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  adults2.value = '3';
  adults2.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  sell2.value = '2500000';
  sell2.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  net2.value = '1800000';
  net2.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  // Verify ZERO auto-save while typing
  assert.equal(savedHeaderCalls.length, 0, 'Must NOT auto-save header while typing');
  assert.equal(savedItemCalls.length, 0, 'Must NOT auto-save items while typing');

  // Click the SINGLE Lưu thay đổi button once
  saveOrderBtns[0].click();
  await tick(70);

  // Verify Customer + ONLY Service 2 saved, Service 1 100% untouched!
  assert.equal(savedItemCalls.length, 1, 'Must save ONLY dirty Service 2');
  assert.equal(savedItemCalls[0].item.itemId, 'item_02');
  assert.equal(savedItemCalls[0].item.supplierCodeRef, 'ANG-9988');
  assert.equal(savedItemCalls[0].item.adults, 3);
  assert.equal(savedItemCalls[0].item.roomLines[0].unitSell, 2500000);
  assert.equal(savedItemCalls[0].item.roomLines[0].unitNet, 1800000);

  assert.equal(savedHeaderCalls.length, 1, 'Header saved in same unified Lưu thay đổi click');
  assert.equal(savedHeaderCalls[0].patch.guestRepName, 'Nguyễn Minh Anh');
  assert.equal(savedHeaderCalls[0].patch.guestPhone, '0905888999');
  assert.equal(savedHeaderCalls[0].patch.totalReceivable, 8800000, 'Total receivable = 3.8M (S1) + 5.0M (S2)');
  assert.equal(savedHeaderCalls[0].patch.orderCode, undefined, 'orderCode immutable');
  assert.equal(savedHeaderCalls[0].patch.bookingDate, undefined, 'bookingDate immutable');

  // Service 1 remained 100% intact
  assert.equal(persistedItems[0].supplierCodeRef, '22242');
  assert.equal(persistedItems[0].roomLines[0].unitSell, 1900000);
  assert.equal(persistedItems[0].roomLines[0].unitNet, 1500000);

  cleanup();
  await env.win.happyDOM.close();

  // Part B: OpsOrderDetailInlineEditor also has 0 Chỉnh sửa/Đóng toggle buttons and preserves Service 1
  const envEd = makeDomEnv(1280, 840);
  const edItemsSaved = [];
  const edHeadersSaved = [];
  const ed = mountOpsOrderDetailInlineEditor(envEd.host, {
    doc: envEd.doc,
    mode: 'edit_existing',
    isMobile: false,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    order: makeOrder(),
    items: makeTwoItems(),
    client: {
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async updateOrderHeader(code, patch) { edHeadersSaved.push({ code, patch }); return { ok: true }; },
      async upsertOrderItem(code, item) { edItemsSaved.push({ code, item }); return { ok: true }; }
    }
  });
  await tick(30);

  assert.equal(envEd.host.querySelector('[data-action="toggle-edit-customer"]'), null, 'InlineEditor must not render customer Chỉnh sửa toggle');
  assert.equal(envEd.host.querySelector('[data-action="toggle-edit-service"]'), null, 'InlineEditor must not render service Chỉnh sửa toggle');
  const edCode2 = envEd.host.querySelector('[data-inline-field="supplierCodeRef"][data-item-id="item_02"]');
  edCode2.value = 'ED-CODE-2';
  edCode2.dispatchEvent(new envEd.win.Event('input', { bubbles: true }));
  envEd.host.querySelector('[data-action="save-inline-order"]').click();
  await tick(50);

  assert.equal(edItemsSaved.length, 1, 'InlineEditor must save ONLY dirty Service 2');
  assert.equal(edItemsSaved[0].item.itemId, 'item_02');
  assert.equal(edHeadersSaved.length, 1);

  ed.destroy();
  await envEd.win.happyDOM.close();
});

// ============================================================================
// TC03 (#4): Chứng từ của đơn — strips 2 redundant explanation lines & dead space, keeps voucher rows when N > 0
// ============================================================================

test('v6.11.53 [TC03] #4 Chứng từ của đơn: removes redundant caption & empty-state sentence, preserves tabs & voucher list when N > 0', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  // 3a. Empty vouchers (0 PTC, 0 PT, 0 PC) — Founder view
  const envEmpty = makeDomEnv(390, 844);
  const cleanEmpty = renderOpsOrderDetailView(envEmpty.host, {
    doc: envEmpty.doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true },
    client: {
      async getOrderDetail() { return { ok: true, order: makeOrder(), items: makeTwoItems(), uncAlerts: [] }; },
      async listSuppliers() { return { ok: true, suppliers: [] }; },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3226' });
  await tick(70);

  const vCard = envEmpty.host.querySelector('[data-ops-linked-vouchers="true"]');
  assert.ok(vCard, 'Chứng từ của đơn card must render');
  assert.ok(vCard.textContent.includes('Chứng từ của đơn'));
  assert.ok(vCard.querySelector('[data-action="jump-linked-finance"]'), 'Mở Tài chính / Phiếu thu-chi button preserved');
  assert.equal(vCard.querySelectorAll('[data-voucher-tab]').length, 3, 'Founder sees 3 voucher count tabs');
  assert.equal(vCard.textContent.includes('Góc nhìn Kế toán'), false, 'Redundant caption must be removed');
  assert.equal(vCard.textContent.includes('Chỉ các phiếu liên quan đơn này'), false, 'Redundant caption must be removed');
  assert.equal(vCard.textContent.includes('Chưa có Phiếu thu chờ'), false, 'Redundant empty-state sentence must be removed');
  assert.equal(vCard.children.length, 2, 'Empty voucher card must only contain head + tabBar (0 trailing empty block)');

  cleanEmpty();
  await envEmpty.win.happyDOM.close();

  // 3b. Non-empty vouchers (N > 0) — renders rows properly
  const envFull = makeDomEnv(390, 844);
  const cleanFull = renderOpsOrderDetailView(envFull.host, {
    doc: envFull.doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true },
    client: {
      async getOrderDetail() { return { ok: true, order: makeOrder(), items: makeTwoItems(), uncAlerts: [] }; },
      async listSuppliers() { return { ok: true, suppliers: [] }; },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() {
        return {
          ok: true,
          vouchers: [
            { voucherNo: 'PT-2026-001', voucherType: 'PT', orderCode: 'TIMESBK3226', amount: 3000000, voucherDate: '2026-12-29', status: 'confirmed' },
            { voucherNo: 'PC-2026-001', voucherType: 'PC', orderCode: 'TIMESBK3226', amount: 1500000, voucherDate: '2026-12-29', status: 'paid' }
          ]
        };
      }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3226' });
  await tick(70);

  const vCardFull = envFull.host.querySelector('[data-ops-linked-vouchers="true"]');
  assert.ok(vCardFull.querySelector('[data-voucher-tab="PT"]').textContent.includes('(1)'));
  assert.ok(vCardFull.querySelector('[data-voucher-tab="PC"]').textContent.includes('(1)'));
  assert.ok(vCardFull.querySelector('[data-linked-voucher-no="PT-2026-001"]'), 'PT voucher row must render');
  vCardFull.querySelector('[data-voucher-tab="PC"]').click();
  await tick(20);
  assert.ok(envFull.host.querySelector('[data-linked-voucher-no="PC-2026-001"]'), 'Switching tab to PC renders PC row');

  cleanFull();
  await envFull.win.happyDOM.close();
});

// ============================================================================
// TC04 (#5): Quick-clear "×" button on Supplier Picker in Đổi NCC & Thêm dịch vụ modals
// ============================================================================

test('v6.11.53 [TC04] #5 Supplier quick-clear × button works in Đổi NCC & Thêm dịch vụ modals + shared CSS classes', async () => {
  const css = fs.readFileSync(path.join(ROOT, 'assets/ops-workspace.css'), 'utf8');
  assert.ok(css.includes('.ops-sup-input-wrap'), 'Shared .ops-sup-input-wrap CSS must exist');
  assert.ok(css.includes('.ops-sup-clear-btn'), 'Shared .ops-sup-clear-btn CSS must exist');
  assert.ok(css.includes('width: 28px;') && css.includes('height: 28px;'), 'Clear button size must be 28x28');

  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const env = makeDomEnv(390, 844);

  const cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    client: {
      async getOrderDetail() { return { ok: true, order: makeOrder(), items: makeTwoItems(), uncAlerts: [] }; },
      async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3226' });
  await tick(70);

  // 4a. Open Đổi NCC modal from ⋯ menu
  env.host.querySelector('[data-action="service-menu"][data-item-id="item_01"]').click();
  await tick(15);
  env.host.querySelector('[data-action="edit-item-supplier"]').click();
  await tick(25);

  const modal1 = env.doc.querySelector('.ops-modal');
  assert.ok(modal1, 'Đổi NCC modal must open');
  const supWrap1 = modal1.querySelector('.ops-sup-input-wrap');
  const supInp1 = supWrap1.querySelector('input');
  const clearBtn1 = supWrap1.querySelector('.ops-sup-clear-btn');
  assert.ok(supWrap1 && supInp1 && clearBtn1, 'Đổi NCC modal must have .ops-sup-input-wrap + .ops-sup-clear-btn');
  assert.equal(clearBtn1.hidden, false, 'Clear button visible when supplier is pre-filled');

  clearBtn1.click();
  await tick(20);
  assert.equal(supInp1.value, '', 'Clicking × clears supplier input');
  assert.equal(clearBtn1.hidden, true, 'Clicking × hides clear button when empty');
  const dd1 = modal1.querySelector('.ops-sup-picker-menu');
  assert.equal(dd1.hidden, false, 'Clicking × opens supplier suggestion dropdown immediately');
  modal1.querySelector('.ops-modal-close').click();
  await tick(20);

  // 4b. Open Thêm dịch vụ modal
  env.host.querySelector('[data-action="add-service"]').click();
  await tick(25);
  const modal2 = env.doc.querySelector('.ops-modal');
  assert.ok(modal2, 'Thêm dịch vụ modal must open');
  const supWrap2 = modal2.querySelector('.ops-sup-input-wrap');
  const supInp2 = supWrap2.querySelector('input');
  const clearBtn2 = supWrap2.querySelector('.ops-sup-clear-btn');
  assert.ok(supWrap2 && supInp2 && clearBtn2, 'Thêm dịch vụ modal must have .ops-sup-input-wrap + .ops-sup-clear-btn');
  assert.equal(clearBtn2.hidden, true, 'Clear button hidden when input initially empty');

  supInp2.value = 'Angsana';
  supInp2.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  await tick(15);
  assert.equal(clearBtn2.hidden, false, 'Clear button appears after typing');

  clearBtn2.click();
  await tick(20);
  assert.equal(supInp2.value, '', 'Clicking × clears input in Thêm dịch vụ');
  assert.equal(clearBtn2.hidden, true, 'Clear button hides again when empty');
  assert.equal(modal2.querySelector('.ops-sup-picker-menu').hidden, false, 'Dropdown opens immediately after clearing');

  cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC05 (#6A): Tổng phải thu = 100.000.000đ when selling price entered despite missing NET & stale PENDING_PRICE
// ============================================================================

test('v6.11.53 [TC05] #6A Tổng phải thu shows 100.000.000đ (NOT Chờ giá bán) when selling price exists even if NET missing & pricingStatus=PENDING_PRICE', async () => {
  const { renderOpsOrderDetailView, computeOrderDetailFinancials } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  const pendingWithSellOrder = makeOrder({
    orderCode: 'TIMESBK3226',
    pricingStatus: 'PENDING_PRICE',
    totalReceivable: null,
    totalPayable: null,
    actualReceived: 0,
    actualPaid: 0
  });
  const missingNetItem = [{
    itemId: 'item_langs',
    serviceType: 'hotel',
    supplierCode: 'KS0002',
    supplierName: 'ANGSANA LĂNG CÔ 5*',
    checkIn: '2027-01-01',
    checkOut: '2027-01-03',
    nights: 2,
    adults: 2,
    children: 0,
    roomsCount: 1,
    itemStatus: 'draft_unsent',
    roomLines: [{
      roomName: 'Hạng phòng tiêu chuẩn',
      qty: 1,
      nights: 2,
      bedType: 'Double',
      unitSell: 50000000,
      unitNet: null,
      netStatus: 'missing'
    }],
    surcharges: [],
    uncFiles: []
  }];

  // 5a. Pure calculator unit verification
  const calc = computeOrderDetailFinancials(pendingWithSellOrder, missingNetItem);
  assert.equal(calc.isPendingPrice, false, 'isPendingPrice MUST be false when active services have selling price');
  assert.equal(calc.totalReceivable, 100000000, 'totalReceivable MUST equal 50M × 1 × 2 = 100.000.000');
  assert.equal(calc.hasCompleteNet, false, 'hasCompleteNet remains false when NET is missing');
  assert.equal(calc.orderProfit, null, 'orderProfit remains null (Chờ NET) when NET is missing');

  // Truly unpriced order still resolves to isPendingPrice = true
  const trulyUnpricedItems = [{
    ...missingNetItem[0],
    roomLines: [{ ...missingNetItem[0].roomLines[0], unitSell: null }]
  }];
  const calcUnpriced = computeOrderDetailFinancials(pendingWithSellOrder, trulyUnpricedItems);
  assert.equal(calcUnpriced.isPendingPrice, true, 'Truly unpriced order keeps isPendingPrice = true');
  assert.equal(calcUnpriced.totalReceivable, null);

  // 5b. Full DOM verification on renderOpsOrderDetailView (matches IMG_4705 + IMG_4706)
  const env = makeDomEnv(1280, 840);
  const headerSaves = [];
  const cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true },
    client: {
      async getOrderDetail() {
        return {
          ok: true,
          order: JSON.parse(JSON.stringify(pendingWithSellOrder)),
          items: JSON.parse(JSON.stringify(missingNetItem)),
          uncAlerts: []
        };
      },
      async upsertOrderItem(_oc, item) {
        // Simulate stale server returning PENDING_PRICE on item save while NET is still missing
        return { ok: true, item, order: { ...pendingWithSellOrder, pricingStatus: 'PENDING_PRICE' } };
      },
      async updateOrderHeader(oc, patch) {
        headerSaves.push({ oc, patch });
        return { ok: true, order: { ...pendingWithSellOrder, ...patch } };
      },
      async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3226' });
  await tick(70);

  const fin = env.host.querySelector('[data-m01-finance-card="true"]');
  assert.equal(fin.querySelector('[data-m01-fin-val="total_receivable"]').textContent.trim(), '100.000.000đ', 'Tổng phải thu must show 100.000.000đ');
  assert.equal(fin.querySelector('[data-pricing-status="PENDING_PRICE"]'), null, 'Must NOT show Chờ giá bán badge');
  assert.equal(fin.querySelector('[data-m01-fin-val="remaining_receivable"]').textContent.trim(), '100.000.000đ');
  assert.equal(fin.querySelector('[data-m01-fin-val="total_net"]').textContent.trim(), 'Chờ NET');
  assert.equal(fin.querySelector('[data-m01-fin-val="total_payable"]').textContent.trim(), 'Chờ NET');
  assert.equal(fin.querySelector('[data-m01-fin-val="order_profit"]').textContent.trim(), 'Chờ NET', 'Lợi nhuận must show Chờ NET (NOT Chờ giá bán)');
  assert.equal(env.host.querySelector('[data-action="open-payment-qr"]').disabled, false, 'Tạo QR must be enabled when totalReceivable = 100M');

  // Edit selling price slightly & click Lưu thay đổi -> syncs totalReceivable + pricingStatus='COMPLETE'
  const sellInp = env.host.querySelector('[data-inline-field="unitSell"][data-item-id="item_langs"]');
  sellInp.value = '55000000';
  sellInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  await tick(20);
  assert.equal(fin.querySelector('[data-m01-fin-val="total_receivable"]').textContent.trim(), '110.000.000đ');

  env.host.querySelector('[data-action="save-order-changes"]').click();
  await tick(70);
  assert.equal(headerSaves.length, 1);
  assert.equal(headerSaves[0].patch.totalReceivable, 110000000);
  assert.equal(headerSaves[0].patch.pricingStatus, 'COMPLETE');
  assert.equal(env.host.querySelector('[data-m01-fin-val="total_receivable"]').textContent.trim(), '110.000.000đ');

  cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC06 (#7): Modal Đặt lịch thanh toán NCC — Mobile 2-line / Desktop 1-row, save 1 & 3 installments, 0 auto-voucher
// ============================================================================

test('v6.11.53 [TC06] #7 Đặt lịch thanh toán NCC modal: 2-row Mobile / 1-row Desktop CSS, save 1 & 3 installments across year, 0 auto-voucher', async () => {
  const css = fs.readFileSync(path.join(ROOT, 'assets/ops-workspace.css'), 'utf8');
  assert.ok(css.includes('.ops-modal.ops-pay-sched-modal'), 'Modal class must exist');
  assert.ok(css.includes('.ops-pay-sched-list'), 'Scrollable list class must exist');
  assert.ok(css.includes('.ops-pay-sched-line1') && css.includes('.ops-pay-sched-line2'), '2-line mobile / display:contents desktop wrappers must exist');
  assert.ok(css.includes('display: contents;'), 'Desktop layout uses display:contents for single horizontal row');
  assert.ok(css.includes('.ops-pay-sched-footer') && css.includes('position: sticky;'), 'Sticky footer must keep Hủy & Lưu lịch thanh toán visible');

  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const env = makeDomEnv(390, 844);
  const savedSchedules = [];
  let voucherCreateCalls = 0;

  const cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, canManagePaymentUnc: true },
    client: {
      async getOrderDetail() { return { ok: true, order: makeOrder(), items: makeTwoItems(), uncAlerts: [] }; },
      async savePaymentSchedule(oc, payload) {
        savedSchedules.push({ oc, payload: JSON.parse(JSON.stringify(payload)) });
        return {
          ok: true,
          paymentSchedules: payload.schedules,
          nextPaymentDueDate: payload.schedules[0]?.dueDate || ''
        };
      },
      async createVoucher() { voucherCreateCalls += 1; return { ok: true }; },
      async createPaymentVoucher() { voucherCreateCalls += 1; return { ok: true }; },
      async listSuppliers() { return { ok: true, suppliers: [] }; },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3226' });
  await tick(70);

  // Open modal & save 1 installment
  env.host.querySelector('[data-action="open-detail-payment-schedule"]').click();
  await tick(25);

  let modal = env.doc.querySelector('.ops-modal.ops-pay-sched-modal');
  assert.ok(modal, 'Payment schedule modal must have .ops-pay-sched-modal');
  let rows = modal.querySelectorAll('[data-schedule-draft-row]');
  assert.equal(rows.length, 1, 'Starts with 1 compact installment row');
  assert.ok(rows[0].querySelector('.ops-pay-sched-line1 [data-field="schedule-label"]'));
  assert.ok(rows[0].querySelector('.ops-pay-sched-line1 [data-field="schedule-due-date"]'));
  assert.ok(rows[0].querySelector('.ops-pay-sched-line1 [data-field="schedule-amount"]'));
  assert.ok(rows[0].querySelector('.ops-pay-sched-line2 [data-field="schedule-note"]'));
  assert.ok(rows[0].querySelector('.ops-pay-sched-line2 [data-action="remove-schedule-installment"]'));

  const d0 = rows[0].querySelector('[data-field="schedule-due-date"]');
  const a0 = rows[0].querySelector('[data-field="schedule-amount"]');
  const n0 = rows[0].querySelector('[data-field="schedule-note"]');
  d0.value = '2026-12-31';
  d0.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  a0.value = '1500000';
  a0.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  n0.value = 'Cọc đợt 1';
  n0.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  modal.querySelector('[data-detail-payment-schedule-modal="true"]').dispatchEvent(new env.win.Event('submit', { bubbles: true, cancelable: true }));
  await tick(60);

  assert.equal(savedSchedules.length, 1);
  assert.equal(savedSchedules[0].payload.schedules.length, 1);
  assert.equal(savedSchedules[0].payload.schedules[0].dueDate, '2026-12-31');
  assert.equal(savedSchedules[0].payload.schedules[0].amountVnd, 1500000);
  assert.equal(voucherCreateCalls, 0, 'Saving schedule MUST NEVER auto-create a payment voucher');

  // Reopen, add to 4 installments, delete #2 -> save 3 installments crossing month/year boundary
  env.host.querySelector('[data-action="open-detail-payment-schedule"]').click();
  await tick(25);
  modal = env.doc.querySelector('.ops-modal.ops-pay-sched-modal');
  const addBtn = modal.querySelector('[data-action="add-schedule-installment"]');
  addBtn.click();
  addBtn.click();
  addBtn.click();
  await tick(20);
  assert.equal(modal.querySelectorAll('[data-schedule-draft-row]').length, 4);

  // Remove row index 1 -> 3 rows left
  modal.querySelectorAll('[data-action="remove-schedule-installment"]')[1].click();
  await tick(20);
  rows = modal.querySelectorAll('[data-schedule-draft-row]');
  assert.equal(rows.length, 3);

  const dates3 = ['2026-12-31', '2027-01-15', '2027-02-05'];
  const amts3 = ['1000000', '1000000', '1000000'];
  const notes3 = ['Đợt cuối năm', 'Đợt đầu năm mới', 'Đợt tất toán'];
  rows.forEach((r, idx) => {
    const di = r.querySelector('[data-field="schedule-due-date"]');
    const ai = r.querySelector('[data-field="schedule-amount"]');
    const ni = r.querySelector('[data-field="schedule-note"]');
    di.value = dates3[idx];
    di.dispatchEvent(new env.win.Event('input', { bubbles: true }));
    ai.value = amts3[idx];
    ai.dispatchEvent(new env.win.Event('input', { bubbles: true }));
    ni.value = notes3[idx];
    ni.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  });

  modal.querySelector('[data-detail-payment-schedule-modal="true"]').dispatchEvent(new env.win.Event('submit', { bubbles: true, cancelable: true }));
  await tick(60);

  assert.equal(savedSchedules.length, 2);
  assert.deepEqual(savedSchedules[1].payload.schedules.map((s) => s.dueDate), dates3);
  assert.deepEqual(savedSchedules[1].payload.schedules.map((s) => s.amountVnd), [1000000, 1000000, 1000000]);
  assert.equal(voucherCreateCalls, 0, 'Multi-installment schedule save MUST NEVER auto-create a payment voucher');

  cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC07: Policy Hygiene (0 Emoji, 0 CDN, :where(#tt-ops-root) CSS scoping, untouched forbidden classes)
// ============================================================================

test('v6.11.53 [TC07] Policy hygiene: 0 Unicode Emoji, 0 External CDN, :where(#tt-ops-root) scoping, preserves forbidden CSS classes', () => {
  const owned = [
    'src/views/ops/OpsOrderDetailView.js',
    'src/views/ops/OpsOrderDetailInlineEditor.js',
    'assets/ops-workspace.css',
    'tests/v61153_order_detail_ux.test.cjs'
  ];
  for (const rel of owned) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }

  const css = fs.readFileSync(path.join(ROOT, 'assets/ops-workspace.css'), 'utf8');
  assert.ok(css.includes('.ops-vat-sales-card'), 'Existing .ops-vat-* styles preserved');
  assert.ok(css.includes('.ops-alert'), 'Existing .ops-alert styles preserved');

  const v53Idx = css.indexOf('v6.11.53 — Order Detail UX Polish');
  assert.ok(v53Idx > 0, 'v6.11.53 CSS section must exist');
  const v53Block = css.slice(v53Idx);
  const unscoped = v53Block
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('.ops-'));
  assert.equal(unscoped.length, 0, `All new CSS selectors must be scoped under :where(#tt-ops-root), found: ${unscoped.join(', ')}`);
});
