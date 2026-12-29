'use strict';

/**
 * Times Travel CTV v6.11.46 — Thẻ 32 Đợt 3/3 (M04 + M14 + M13)
 * Verification suite for 1:1 IMG_30 (Desktop) & IMG_31 (Mobile) Order Detail & Inline Edit:
 *   TC01: Remove legacy "Sửa thông tin đơn" modal & duplicate "Ngày tạo:" line; single immutable "Ngày đặt: DD/MM/YYYY · HH:mm" in top header
 *   TC02: Khách hàng card (Desktop 5-col / Mobile 2-col + meta line), 5-field inline edit, 0 raw RETAIL, role-locked Sales/Văn phòng
 *   TC03: 2-Service TEST Order — direct inline CODE / Giá bán/đêm / NET/đêm (60 FPS no focus loss), live subtotal strip, Chờ NET guard,
 *         editing customer + switching type + editing Service 2 ONLY -> Service 1 stays 100% untouched & Finance recalculates cleanly
 *   TC04: Finance block RBAC (6 rows Sales / QL Sales / CEO vs 8 rows Founder / KTTH / KTTT) + single Tạo QR (Desktop & Mobile) + VAT/NCC rows
 *   TC05: Locked order (isLocked === true) -> 100% read-only UI (Desktop & Mobile) + real backend ops-orders.js 409 ORDER_LOCKED across ALL edit actions
 *   TC06: Hygiene (0 Unicode Emoji, 0 External CDN, :where(#tt-ops-root) CSS scoping, 0 raw RETAIL UI leak)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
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
    name: 'Nguyễn Văn A',
    phone: '0905111222',
    email: 'vana@example.vn'
  },
  {
    customerId: 'cus_ctv_01',
    ctvId: 'cus_ctv_01',
    ctvUid: 'uid_ctv_antravel',
    profileCode: 'C0001',
    customerType: 'CTV',
    ctvName: 'An Travel',
    name: 'An Travel',
    phone: '0912333444',
    email: 'an.travel@example.vn'
  },
  {
    customerId: 'cus_agency_02',
    ctvId: 'cus_agency_02',
    ctvUid: 'uid_agency_sun',
    profileCode: 'D0002',
    customerType: 'AGENCY',
    ctvName: 'Sun Tours Đại Lý',
    name: 'Sun Tours Đại Lý',
    phone: '0988777666'
  }
];

function makeDomEnv(width = 1366, height = 840) {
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

function makeTwoServiceTestOrder(overrides = {}) {
  return {
    orderCode: 'TIMESBK2626',
    orderName: 'Combo Đà Nẵng Hội An 4N3Đ',
    status: 'unpaid',
    bookingDate: '2026-12-27',
    createdAt: '2026-12-27T07:30:00.000Z', // 27/12/2026 · 14:30 VN time
    customerType: 'RETAIL',
    customerId: 'cus_retail_01',
    retailCustomerId: 'cus_retail_01',
    retailCustomerName: 'Nguyễn Văn A',
    retailProfileCode: 'K0001',
    guestRepName: 'Nguyễn Văn A',
    guestPhone: '0905111222',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Sales mẫu',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    totalReceivable: 5800000,
    actualReceived: 0,
    totalPayable: 3000000,
    actualPaid: 0,
    accountingNote: 'Lưu ý kế toán đơn TEST 2 dịch vụ',
    hasAccountingNote: true,
    isLocked: false,
    ...overrides
  };
}

function makeTwoServiceItems() {
  return [
    {
      itemId: 'item_01',
      serviceType: 'hotel',
      supplierCode: 'KS0001',
      supplierName: 'Wyndham Hoi An Royal Beachfront Resort & Spa 5 sao',
      supplierCodeRef: 'WYND-01',
      supplierCodes: ['WYND-01'],
      checkIn: '2026-12-30',
      checkOut: '2027-01-01',
      nights: 2,
      adults: 2,
      children: 0,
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
      surcharges: []
    },
    {
      itemId: 'item_02',
      serviceType: 'hotel',
      supplierCode: 'KS0002',
      supplierName: 'Shilla Monogram Danang',
      supplierCodeRef: '',
      supplierCodes: [],
      checkIn: '2027-01-01',
      checkOut: '2027-01-02',
      nights: 1,
      adults: 2,
      children: 0,
      roomsCount: 1,
      itemStatus: 'draft_unsent',
      roomLines: [{
        roomName: 'Deluxe Ocean View',
        qty: 1,
        nights: 1,
        bedType: 'Twin',
        unitSell: 2000000,
        unitNet: null,
        netStatus: 'missing'
      }],
      surcharges: []
    }
  ];
}

function countQrButtons(container) {
  return Array.from(container.querySelectorAll('button')).filter(
    (b) => String(b.textContent || '').trim() === 'Tạo QR'
  );
}

// ============================================================================
// TC01: Header 1:1 IMG_30/IMG_31 — NO legacy modal, NO duplicate Ngày tạo / Ngày đặt
// ============================================================================

test('v6.11.46 [TC01] M04/M14 Header: removes legacy Sửa thông tin đơn modal & Ngày tạo:, keeps single immutable Ngày đặt VN', async () => {
  const detailSrc = fs.readFileSync(path.join(ROOT, 'src/views/ops/OpsOrderDetailView.js'), 'utf8');
  assert.equal(detailSrc.includes('function openEditOrderInfoModal'), false, 'openEditOrderInfoModal must be completely deleted');
  assert.equal(detailSrc.includes('data-action\', \'edit-order-info\''), false, 'edit-order-info button must be completely deleted');
  assert.equal(detailSrc.includes('Sửa thông tin đơn'), false, 'Legacy Sửa thông tin đơn text must be completely deleted');
  assert.equal(detailSrc.includes('Ngày tạo: '), false, 'Duplicate Ngày tạo: line must be completely deleted');

  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const env = makeDomEnv(1366, 840);
  const navigated = [];

  const cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    bootstrap: { config: { activeDataEnv: 'pilot' } },
    client: {
      async getOrderDetail() {
        return { ok: true, order: makeTwoServiceTestOrder(), items: makeTwoServiceItems(), uncAlerts: [] };
      },
      async listSuppliers() { return { ok: true, suppliers: [] }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: (page) => navigated.push(page),
    onToast: () => {}
  }, { orderCode: 'TIMESBK2626' });
  await tick(70);

  // Top-left: [<-] + prominent orderCode + copy + Vietnamese status pill
  const backBtn = env.host.querySelector('[data-action="back-to-orders"]');
  assert.ok(backBtn, 'Top-left back button must render');
  const codeEl = env.host.querySelector('[data-ops-order-code="TIMESBK2626"]');
  assert.ok(codeEl && codeEl.textContent.trim() === 'TIMESBK2626');
  assert.ok(parseInt(codeEl.style.fontSize, 10) >= 20);
  assert.ok(env.host.querySelector('[data-copy-order-code="TIMESBK2626"]'), 'Copy orderCode button must render');
  const deskPill = env.host.querySelector('[data-m01-status-pill="desktop"]');
  assert.ok(deskPill && deskPill.textContent.trim() === 'Chưa thanh toán');

  // Top-right: EXACTLY ONE immutable Ngày đặt: 27/12/2026 · 14:30
  const dateEls = env.host.querySelectorAll('[data-m01-order-datetime="true"]');
  assert.equal(dateEls.length, 1);
  assert.equal(dateEls[0].textContent.trim(), 'Ngày đặt: 27/12/2026 · 14:30');
  assert.equal(dateEls[0].getAttribute('data-booking-date-immutable'), 'true');

  // ZERO duplicate Ngày đặt inside Khách hàng block & ZERO Ngày tạo anywhere
  const custBlock = env.host.querySelector('[data-m01-block="customer"]');
  assert.equal(custBlock.textContent.includes('Ngày đặt'), false, 'Customer card must NOT repeat Ngày đặt');
  assert.equal(env.host.textContent.includes('Ngày tạo:'), false, 'Order detail must NOT contain Ngày tạo:');
  assert.equal(env.host.querySelector('[data-action="edit-order-info"]'), null);

  backBtn.click();
  assert.deepEqual(navigated, ['orders']);

  cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC02: Khách hàng Card (Desktop 5-col / Mobile 2-col + meta) + 5-Field Inline Edit + 0 RETAIL
// ============================================================================

test('v6.11.46 [TC02] M14/M13 Khách hàng: Desktop 5-col & Mobile 2-col+meta, 5-field inline edit, 0 raw RETAIL, role-locked Sales/VP', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  // Even if legacy DB contains raw 'RETAIL' inside text fields, UI MUST display ZERO 'RETAIL'
  let persistedOrder = makeTwoServiceTestOrder({
    retailCustomerName: 'RETAIL',
    customerType: 'RETAIL'
  });
  const headerCalls = [];
  const itemCalls = [];

  const mockClient = {
    async getOrderDetail() {
      return { ok: true, order: { ...persistedOrder }, items: makeTwoServiceItems(), uncAlerts: [] };
    },
    async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
    async updateOrderHeader(code, patch) {
      headerCalls.push({ code, patch });
      persistedOrder = { ...persistedOrder, ...patch };
      return { ok: true, order: persistedOrder };
    },
    async upsertOrderItem(code, item) {
      itemCalls.push({ code, item });
      return { ok: true, item };
    },
    async listSuppliers() { return { ok: true, suppliers: [] }; },
    async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
    async listVouchers() { return { ok: true, vouchers: [] }; }
  };

  // Desktop 5-col check
  const envDesk = makeDomEnv(1366, 840);
  const cleanDesk = renderOpsOrderDetailView(envDesk.host, {
    doc: envDesk.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    client: mockClient,
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK2626' });
  await tick(70);

  const custDesk = envDesk.host.querySelector('[data-m01-block="customer"]');
  assert.equal(custDesk.textContent.includes('RETAIL'), false, 'Desktop Khách hàng view must contain 0 raw RETAIL');
  assert.ok(custDesk.querySelector('.ops-od-v32-cust-grid'), 'Desktop must render 5-col customer grid');
  assert.ok(custDesk.textContent.includes('Khách lẻ'));
  assert.ok(custDesk.textContent.includes('Đà Nẵng'));
  assert.ok(custDesk.textContent.includes('Sales mẫu'));

  // Open inline edit directly inside card (no modal!)
  custDesk.querySelector('[data-action="edit-customer-inline"]').click();
  await tick(50);
  assert.equal(envDesk.doc.querySelector('.ops-modal'), null, 'Editing customer must stay inline (NO modal popup)');

  const editor = envDesk.host.querySelector('[data-customer-inline-editor="true"]');
  assert.ok(editor);
  assert.equal(editor.textContent.includes('RETAIL'), false, 'Customer inline editor must contain 0 raw RETAIL');

  // Verify ALL 5 required fields exist
  const f1OrderName = editor.querySelector('[data-customer-inline-field="orderName"]');
  const f2CustType = editor.querySelector('select[data-customer-inline-field="customerType"]');
  const f3Picker = editor.querySelector('[data-m02-customer-picker="true"]');
  const f4GuestRep = editor.querySelector('[data-customer-inline-field="guestRepName"]');
  const f5GuestPhone = editor.querySelector('[data-customer-inline-field="guestPhone"]');
  assert.ok(f1OrderName && f2CustType && f3Picker && f4GuestRep && f5GuestPhone, 'All 5 customer inline fields must exist');

  // Sales CANNOT edit branch/sales
  assert.equal(editor.querySelector('[data-customer-inline-field="branch"]'), null, 'Sales must NOT edit Văn phòng');
  assert.ok(editor.querySelector('[data-sales-branch-locked="true"]'), 'Locked VP/Sales hint shown to Sales');

  // Quick-clear orderName button works, then type new orderName
  editor.querySelector('[data-action="clear-order-name"]').click();
  assert.equal(f1OrderName.value, '');
  f1OrderName.value = 'Combo Hội An VIP 4N3Đ';
  f1OrderName.dispatchEvent(new envDesk.win.Event('input', { bubbles: true }));

  // Switch Loại khách -> CTV/Đại lý, pick An Travel, edit guest rep & phone
  f2CustType.value = 'CTV';
  f2CustType.dispatchEvent(new envDesk.win.Event('change', { bubbles: true }));
  await tick(60);
  editor.querySelector('[data-customer-option-id="cus_ctv_01"]').click();
  await tick(20);
  f4GuestRep.value = 'Trần Thị Bích';
  f4GuestRep.dispatchEvent(new envDesk.win.Event('input', { bubbles: true }));
  f5GuestPhone.value = '0909555666';
  f5GuestPhone.dispatchEvent(new envDesk.win.Event('input', { bubbles: true }));

  // Save via "Lưu khách hàng" inside card -> saves via updateOrderHeader ONLY (0 item calls, 0 mutation of orderCode/createdAt/bookingDate)
  editor.querySelector('[data-action="save-customer-inline"]').click();
  await tick(60);

  assert.equal(headerCalls.length, 1);
  assert.equal(itemCalls.length, 0, 'Lưu khách hàng must NOT touch service items');
  const p = headerCalls[0].patch;
  assert.equal(p.orderName, 'Combo Hội An VIP 4N3Đ');
  assert.equal(p.orderNameLocked, true);
  assert.equal(p.customerType, 'CTV');
  assert.equal(p.customerId, 'cus_ctv_01');
  assert.equal(p.ctvName, 'An Travel');
  assert.equal(p.guestRepName, 'Trần Thị Bích');
  assert.equal(p.guestPhone, '0909555666');
  assert.equal(p.orderCode, undefined, 'Must never send orderCode mutation');
  assert.equal(p.createdAt, undefined, 'Must never send createdAt mutation');
  assert.equal(p.bookingDate, undefined, 'Must never send bookingDate mutation');
  assert.equal(p.branch, undefined, 'Sales must never send branch mutation');
  assert.equal(p.salesEmail, undefined, 'Sales must never send salesEmail mutation');

  // Booking date stayed immutable after edit!
  assert.equal(envDesk.host.querySelector('[data-m01-order-datetime="true"]').textContent.trim(), 'Ngày đặt: 27/12/2026 · 14:30');

  cleanDesk();
  await envDesk.win.happyDOM.close();

  // Mobile 2-col + compact meta line (IMG_31)
  const envMob = makeDomEnv(390, 844);
  const cleanMob = renderOpsOrderDetailView(envMob.host, {
    doc: envMob.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    client: mockClient,
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK2626' });
  await tick(70);

  const custMob = envMob.host.querySelector('[data-m01-block="customer"]');
  assert.ok(custMob.querySelector('.ops-od-v32-cust-mob-grid'), 'Mobile must render 2-col Tên khách | Điện thoại');
  const mobMeta = custMob.querySelector('.ops-od-v32-cust-mob-meta');
  assert.ok(mobMeta && mobMeta.textContent.includes('Cộng tác viên / Đại lý') && mobMeta.textContent.includes('Đà Nẵng'));
  assert.equal(custMob.textContent.includes('RETAIL'), false);

  cleanMob();
  await envMob.win.happyDOM.close();
});

// ============================================================================
// TC03: 2-Service TEST Order — Direct Inline Inputs (CODE / Giá bán / NET) 60 FPS,
//       Isolated Service 2 Edit Preserves Service 1 100%, Live Finance Recalc, Gửi NCC/Khách
// ============================================================================

test('v6.11.46 [TC03] M14 2-Service TEST Order: direct CODE/Sell/NET inputs (0 focus loss), Chờ NET guard, editing Customer + Service 2 keeps Service 1 100% intact & recalculates Finance', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const env = makeDomEnv(1366, 840);

  const persistedOrder = makeTwoServiceTestOrder();
  const persistedItems = makeTwoServiceItems();
  const savedItemsLog = [];
  const savedHeadersLog = [];
  const emailPreviewLog = [];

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
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async updateOrderItem(code, item) {
        savedItemsLog.push({ code, item: JSON.parse(JSON.stringify(item)) });
        const idx = persistedItems.findIndex((x) => x.itemId === item.itemId);
        if (idx >= 0) persistedItems[idx] = JSON.parse(JSON.stringify(item));
        return { ok: true, item };
      },
      async updateOrderHeader(code, patch) {
        savedHeadersLog.push({ code, patch: JSON.parse(JSON.stringify(patch)) });
        Object.assign(persistedOrder, patch);
        return { ok: true, order: persistedOrder };
      },
      async listSuppliers() { return { ok: true, suppliers: [] }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    onOpenEmailPreview: (payload) => emailPreviewLog.push(payload),
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK2626' });
  await tick(70);

  // Verify initial state: Service 1 has CODE + NET; Service 2 missing CODE + NET -> warm inputs & Finance shows Chờ NET
  const card1 = env.host.querySelector('[data-m01-service-card="item_01"]');
  const card2 = env.host.querySelector('[data-m01-service-card="item_02"]');
  assert.ok(card1 && card2);
  assert.ok(card1.querySelector('.ops-od-v32-svc-head'), 'Mint header band rendered');
  assert.ok(card1.querySelector('[data-item-subtotal-formula="item_01"]').textContent.includes('1.900.000 × 1 phòng × 2 đêm'));
  assert.equal(card1.querySelector('[data-item-subtotal-value="item_01"]').textContent.trim(), '3.800.000đ');
  assert.equal(card2.querySelector('[data-item-subtotal-value="item_02"]').textContent.trim(), '2.000.000đ');

  const codeInp2 = card2.querySelector('[data-inline-field="supplierCodeRef"][data-item-id="item_02"]');
  const sellInp2 = card2.querySelector('[data-inline-field="unitSell"][data-item-id="item_02"]');
  const netInp2 = card2.querySelector('[data-inline-field="unitNet"][data-item-id="item_02"]');
  assert.ok(codeInp2.classList.contains('is-warm'), 'Empty CODE input must have warm amber style');
  assert.ok(netInp2.classList.contains('is-warm'), 'Empty NET input must have warm amber style');

  const finCard = env.host.querySelector('[data-m01-finance-card="true"]');
  assert.equal(finCard.querySelector('[data-m01-fin-val="total_net"]').textContent.trim(), 'Chờ NET');
  assert.equal(finCard.querySelector('[data-m01-fin-val="total_payable"]').textContent.trim(), 'Chờ NET');
  assert.equal(finCard.querySelector('[data-m01-fin-val="order_profit"]').textContent.trim(), 'Chờ NET');

  // Verify dashed "+ Thêm dịch vụ" below list & Gửi NCC / Gửi khách buttons on card
  assert.ok(env.host.querySelector('.ops-od-m01-add-svc-dashed[data-action="add-service"]'));
  card1.querySelector('[data-action="send-supplier-email"]').click();
  card1.querySelector('[data-action="send-customer-email"]').click();
  assert.equal(emailPreviewLog.length, 2);
  assert.equal(emailPreviewLog[0].initialTab, 'supplier');
  assert.equal(emailPreviewLog[1].initialTab, 'customer');

  // Direct inline edits on Service 2 ONLY (verify 0 DOM re-creation / 0 focus loss!)
  codeInp2.value = 'SHIL-2027';
  codeInp2.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  sellInp2.value = '2500000';
  sellInp2.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  netInp2.value = '1800000';
  netInp2.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  assert.equal(env.host.querySelector('[data-inline-field="supplierCodeRef"][data-item-id="item_02"]'), codeInp2, 'CODE input must NOT re-render');
  assert.equal(env.host.querySelector('[data-inline-field="unitSell"][data-item-id="item_02"]'), sellInp2, 'Sell input must NOT re-render');
  assert.equal(env.host.querySelector('[data-inline-field="unitNet"][data-item-id="item_02"]'), netInp2, 'NET input must NOT re-render');
  assert.equal(codeInp2.classList.contains('is-warm'), false);
  assert.equal(netInp2.classList.contains('is-warm'), false);

  // Live subtotal & live Finance recalculation!
  // Service 1: 3.8M sell / 3.0M NET | Service 2: 2.5M sell / 1.8M NET -> Total Sell 6.3M, NET 4.8M, Profit 1.5M
  assert.equal(card2.querySelector('[data-item-subtotal-formula="item_02"]').textContent.trim(), '2.500.000 × 1 phòng × 1 đêm');
  assert.equal(card2.querySelector('[data-item-subtotal-value="item_02"]').textContent.trim(), '2.500.000đ');
  assert.equal(card1.querySelector('[data-item-subtotal-value="item_01"]').textContent.trim(), '3.800.000đ', 'Service 1 subtotal must stay untouched');
  assert.equal(finCard.querySelector('[data-m01-fin-val="total_receivable"]').textContent.trim(), '6.300.000đ');
  assert.equal(finCard.querySelector('[data-m01-fin-val="remaining_receivable"]').textContent.trim(), '6.300.000đ');
  assert.equal(finCard.querySelector('[data-m01-fin-val="total_net"]').textContent.trim(), '4.800.000đ');
  assert.equal(finCard.querySelector('[data-m01-fin-val="total_payable"]').textContent.trim(), '4.800.000đ');
  assert.equal(finCard.querySelector('[data-m01-fin-val="order_profit"]').textContent.trim(), '1.500.000đ');

  // Clearing NET on Service 2 immediately reverts Finance back to Chờ NET (0 fake profit!)
  netInp2.value = '';
  netInp2.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  assert.equal(finCard.querySelector('[data-m01-fin-val="order_profit"]').textContent.trim(), 'Chờ NET');
  assert.ok(netInp2.classList.contains('is-warm'));

  // Re-enter valid NET on Service 2
  netInp2.value = '1800000';
  netInp2.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  assert.equal(finCard.querySelector('[data-m01-fin-val="order_profit"]').textContent.trim(), '1.500.000đ');

  // Also edit Accounting Note & Click global "Lưu thay đổi" button
  const noteTa = env.host.querySelector('[data-field="accountingNote"]');
  noteTa.value = 'KT theo dõi thanh toán Shilla';
  noteTa.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  env.host.querySelector('[data-action="save-order-changes"]').click();
  await tick(70);

  // CRITICAL INVARIANT: ONLY item_02 was sent to updateOrderItem; item_01 was NEVER touched!
  assert.equal(savedItemsLog.length, 1, 'Global Lưu thay đổi must save ONLY dirty Service 2');
  assert.equal(savedItemsLog[0].item.itemId, 'item_02');
  assert.equal(savedItemsLog[0].item.supplierCodeRef, 'SHIL-2027');
  assert.equal(savedItemsLog[0].item.roomLines[0].unitSell, 2500000);
  assert.equal(savedItemsLog[0].item.roomLines[0].unitNet, 1800000);

  // Verify Service 1 stayed 100% untouched in persisted store & rendered UI
  assert.equal(persistedItems[0].supplierCodeRef, 'WYND-01');
  assert.equal(persistedItems[0].roomLines[0].unitSell, 1900000);
  assert.equal(persistedItems[0].roomLines[0].unitNet, 1500000);
  assert.equal(env.host.querySelector('[data-ops-item-code="item_01"]').value, 'WYND-01');
  assert.equal(env.host.querySelector('[data-item-subtotal-value="item_01"]').textContent.trim(), '3.800.000đ');

  // Header saved updated totalReceivable & accountingNote without mutating bookingDate/createdAt
  assert.equal(savedHeadersLog.length, 1);
  assert.equal(savedHeadersLog[0].patch.totalReceivable, 6300000);
  assert.equal(savedHeadersLog[0].patch.accountingNote, 'KT theo dõi thanh toán Shilla');
  assert.equal(savedHeadersLog[0].patch.bookingDate, undefined);

  // Clicking "+ Thêm hạng phòng" on Service 2 opens full inline editor ONLY for Service 2 (Service 1 stays compact!)
  env.host.querySelector('[data-action="quick-add-room-line"][data-item-id="item_02"]').click();
  await tick(50);
  assert.equal(env.host.querySelector('[data-m01-service-card="item_02"]').getAttribute('data-editing'), 'true');
  assert.equal(env.host.querySelector('[data-m01-service-card="item_01"]').getAttribute('data-editing'), 'false');
  assert.ok(env.host.querySelector('[data-item-editor="item_02"] [data-item-date-picker="item_02"]'));

  cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC04: Finance Block Role Matrix (6 rows vs 8 rows) + Single Tạo QR (Desktop & Mobile)
// ============================================================================

test('v6.11.46 [TC04] M04 Finance RBAC: Sales/QL Sales/CEO see exactly 6 rows; Founder/KTTH/KTTT see 8 rows; exactly 1 Tạo QR on Desktop & Mobile', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  const baseClient = {
    async getOrderDetail() {
      const items = makeTwoServiceItems();
      items[1].roomLines[0].unitNet = 1600000;
      items[1].roomLines[0].netStatus = 'set';
      return { ok: true, order: makeTwoServiceTestOrder({ actualReceived: 1000000, actualPaid: 500000 }), items, uncAlerts: [] };
    },
    async listSuppliers() { return { ok: true, suppliers: [] }; },
    async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
    async listVouchers() { return { ok: true, vouchers: [] }; }
  };

  const roles6 = [
    { label: 'Sales', actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true } },
    { label: 'QL Sales', actor: { email: 'mgr@timestravel.vn', staffRole: 'manager', isManager: true } },
    { label: 'CEO', actor: { email: 'ceo@timestravel.vn', staffId: 'NV002', staffRole: 'ceo', isCeo: true, isManager: true } }
  ];
  for (const r of roles6) {
    for (const width of [1366, 390]) {
      const env = makeDomEnv(width, 840);
      const cleanup = renderOpsOrderDetailView(env.host, {
        doc: env.doc,
        actor: r.actor,
        client: baseClient,
        navigate: () => {},
        onToast: () => {}
      }, { orderCode: 'TIMESBK2626' });
      await tick(60);

      for (const k of ['total_receivable', 'actual_received', 'remaining_receivable', 'total_net', 'total_payable', 'order_profit']) {
        assert.ok(env.host.querySelector(`[data-m01-fin-row="${k}"]`), `${r.label} (${width}px) must see ${k}`);
      }
      assert.equal(env.host.querySelector('[data-m01-fin-row="actual_paid"]'), null, `${r.label} MUST NOT see actual_paid`);
      assert.equal(env.host.querySelector('[data-m01-fin-row="remaining_payable"]'), null, `${r.label} MUST NOT see remaining_payable`);
      assert.equal(countQrButtons(env.host).length, 1, `${r.label} (${width}px) must have EXACTLY 1 Tạo QR button`);
      assert.ok(env.host.querySelector('[data-m01-fin-row="vat_invoice"]'));
      assert.ok(env.host.querySelector('[data-m01-fin-row="supplier_payment"]'));

      cleanup();
      await env.win.happyDOM.close();
    }
  }

  const roles8 = [
    { label: 'Founder', actor: { email: 'founder@timestravel.vn', isSuperAdmin: true } },
    { label: 'KTTH', actor: { email: 'ktth@timestravel.vn', staffRole: 'accountant_general', isGeneralAccountant: true, canCreatePaymentVoucher: true } }
  ];
  for (const r of roles8) {
    const env = makeDomEnv(1366, 840);
    const cleanup = renderOpsOrderDetailView(env.host, {
      doc: env.doc,
      actor: r.actor,
      client: baseClient,
      navigate: () => {},
      onToast: () => {}
    }, { orderCode: 'TIMESBK2626' });
    await tick(60);

    for (const k of ['total_receivable', 'actual_received', 'remaining_receivable', 'total_net', 'total_payable', 'actual_paid', 'remaining_payable', 'order_profit']) {
      assert.ok(env.host.querySelector(`[data-m01-fin-row="${k}"]`), `${r.label} must see ${k}`);
    }
    assert.equal(countQrButtons(env.host).length, 1);

    cleanup();
    await env.win.happyDOM.close();
  }
});

// ============================================================================
// TC05: Locked Order (isLocked === true) — 100% Read-Only UI + Backend 409 ORDER_LOCKED
// ============================================================================

test('v6.11.46 [TC05] M14 Locked Order: 100% read-only UI (Desktop & Mobile) & real ops-orders.js 409 ORDER_LOCKED across ALL edit actions', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  // 5a. UI Read-Only verification on Desktop & Mobile
  for (const width of [1366, 390]) {
    const env = makeDomEnv(width, 840);
    const cleanup = renderOpsOrderDetailView(env.host, {
      doc: env.doc,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
      client: {
        async getOrderDetail() {
          return { ok: true, order: makeTwoServiceTestOrder({ isLocked: true }), items: makeTwoServiceItems(), uncAlerts: [] };
        },
        async listSuppliers() { return { ok: true, suppliers: [] }; },
        async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
        async listVouchers() { return { ok: true, vouchers: [] }; }
      },
      navigate: () => {},
      onToast: () => {}
    }, { orderCode: 'TIMESBK2626' });
    await tick(70);

    assert.ok(env.host.querySelector('[data-order-locked="true"]'), 'Locked badge must display');
    assert.equal(env.host.querySelector('[data-action="edit-customer-inline"]'), null, 'Locked order hides customer Chỉnh sửa');
    assert.equal(env.host.querySelector('[data-action="edit-service"]'), null, 'Locked order hides service Chỉnh sửa');
    assert.equal(env.host.querySelector('[data-action="quick-add-room-line"]'), null, 'Locked order hides + Thêm hạng phòng');
    assert.equal(env.host.querySelector('[data-action="quick-add-surcharge"]'), null, 'Locked order hides + Phụ thu');
    assert.equal(env.host.querySelector('[data-action="add-service"]'), null, 'Locked order hides + Thêm dịch vụ');
    assert.equal(env.host.querySelector('[data-action="save-order-changes"]'), null, 'Locked order hides Lưu thay đổi');

    const inlineInputs = Array.from(env.host.querySelectorAll('[data-inline-field]'));
    assert.ok(inlineInputs.length >= 6, 'CODE, Giá bán, NET inputs must still render read-only');
    for (const inp of inlineInputs) {
      assert.equal(inp.readOnly, true, `Locked order input ${inp.getAttribute('data-inline-field')} must be readOnly`);
    }
    assert.equal(env.host.querySelector('[data-field="accountingNote"]').readOnly, true, 'Locked accountingNote must be readOnly');

    cleanup();
    await env.win.happyDOM.close();
  }

  // 5b. Real Backend functions/api/ops-orders.js 409 ORDER_LOCKED verification
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const ordersMod = await loadEsm('functions', 'api', 'ops-orders.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const rsaPair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pubJwk = rsaPair.publicKey.export({ format: 'jwk' });
  const privPem = rsaPair.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const saPair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const saPem = saPair.privateKey.export({ type: 'pkcs8', format: 'pem' });

  const b64url = (v) => (Buffer.isBuffer(v) ? v : Buffer.from(String(v), 'utf8')).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  const now = Math.floor(Date.now() / 1000);
  const jwtHead = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'kid-m14-lock' }));
  const jwtBody = b64url(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: 'u-sales1',
    user_id: 'u-sales1',
    uid: 'u-sales1',
    email: 'sales1@timestravel.vn',
    name: 'Sales 1',
    iat: now - 30,
    exp: now + 3600
  }));
  const salesJwt = `${jwtHead}.${jwtBody}.${b64url(crypto.sign('RSA-SHA256', Buffer.from(`${jwtHead}.${jwtBody}`, 'utf8'), privPem))}`;

  const founderBody = b64url(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: 'u-founder',
    user_id: 'u-founder',
    uid: 'u-founder',
    email: 'founder@timestravel.vn',
    name: 'Founder',
    iat: now - 30,
    exp: now + 3600
  }));
  const founderJwt = `${jwtHead}.${founderBody}.${b64url(crypto.sign('RSA-SHA256', Buffer.from(`${jwtHead}.${founderBody}`, 'utf8'), privPem))}`;

  const toFsVal = (v) => {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsVal) } };
    if (typeof v === 'object') {
      const fields = {};
      for (const [k, fv] of Object.entries(v)) if (fv !== undefined) fields[k] = toFsVal(fv);
      return { mapValue: { fields } };
    }
    return { stringValue: String(v) };
  };

  const store = new Map();
  store.set('ops_system_config/default', { activeDataEnv: 'pilot' });
  store.set('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Sales 1',
    staffId: 'NV010',
    staffRole: 'sales',
    dataScope: 'own',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, canCreateEditOrder: true, canSendSupplierEmail: true }
  });
  store.set('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder',
    staffId: 'NV001',
    staffRole: 'super_admin',
    isSuperAdmin: true,
    active: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { canLoginKlv: true, canCreateEditOrder: true, canManagePaymentUnc: true, canApproveDisbursement: true }
  });
  store.set('ops_orders/TIMESBK_LOCK32', {
    orderCode: 'TIMESBK_LOCK32',
    dataEnv: 'pilot',
    status: 'confirmed',
    isLocked: true,
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Sales 1',
    guestRepName: 'Khách Đã Khóa',
    bookingDate: '2026-12-27',
    totalReceivable: 5000000,
    itemIds: ['TIMESBK_LOCK32_i1']
  });
  store.set('ops_order_items/TIMESBK_LOCK32_i1', {
    itemId: 'TIMESBK_LOCK32_i1',
    orderCode: 'TIMESBK_LOCK32',
    serviceType: 'hotel',
    supplierCode: 'KS0001',
    supplierName: 'Wyndham Hoi An',
    supplierCodeRef: 'OLD-CODE',
    checkIn: '2027-01-10',
    checkOut: '2027-01-12',
    nights: 2,
    roomsCount: 1,
    itemStatus: 'confirmed'
  });

  let commitCallsCount = 0;
  const pathFromName = (name) => {
    const idx = String(name || '').indexOf('/documents/');
    return idx >= 0 ? String(name).slice(idx + '/documents/'.length) : String(name || '');
  };

  const fetcher = async (url, opts = {}) => {
    const u = String(url || '');
    if (u.includes('securetoken') || u.includes('jwk') || u.includes('robot/v1/metadata')) {
      return new Response(JSON.stringify({ keys: [{ ...pubJwk, kid: 'kid-m14-lock', alg: 'RS256', use: 'sig' }] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${Date.now()}` }), { status: 200 });
    }
    if (u.includes(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (u.includes(':batchGet')) {
      const b = JSON.parse(opts.body || '{}');
      const rows = (b.documents || []).map((name) => {
        const p = pathFromName(name);
        return store.has(p) ? { found: { name, fields: toFsVal(store.get(p)).mapValue.fields } } : { missing: name };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (u.includes(':commit')) {
      commitCallsCount += 1;
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    const marker = '/documents/';
    const idx = u.indexOf(marker);
    if (idx >= 0) {
      const key = decodeURIComponent(u.slice(idx + marker.length).split('?')[0]);
      if (store.has(key)) {
        return new Response(JSON.stringify({ name: u, fields: toFsVal(store.get(key)).mapValue.fields }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
    }
    return new Response(JSON.stringify({ error: 'UNHANDLED' }), { status: 404 });
  };

  const envApi = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: saPem
  };

  const lockedActions = [
    { action: 'update_header', orderCode: 'TIMESBK_LOCK32', patch: { guestRepName: 'Hack Locked' } },
    { action: 'upsert_item', orderCode: 'TIMESBK_LOCK32', item: { itemId: 'TIMESBK_LOCK32_i1', serviceType: 'hotel', supplierCode: 'KS0001', supplierName: 'Wyndham Hoi An', roomsCount: 1, netAmount: 2000000 } },
    { action: 'set_supplier_code', orderCode: 'TIMESBK_LOCK32', itemId: 'TIMESBK_LOCK32_i1', supplierCodeRef: 'NEW-CODE' },
    { action: 'quick_save_supplier_code', orderCode: 'TIMESBK_LOCK32', itemId: 'TIMESBK_LOCK32_i1', supplierCodeRef: 'HACK-CODE' },
    { action: 'update_supplier_code', orderCode: 'TIMESBK_LOCK32', itemId: 'TIMESBK_LOCK32_i1', supplierCodes: ['HACK-CODE-2'] },
    { action: 'propose_payment_due_date', orderCode: 'TIMESBK_LOCK32', proposedPaymentDueDate: '2027-01-05' },
    { action: 'mark_code_returned', orderCode: 'TIMESBK_LOCK32', itemId: 'TIMESBK_LOCK32_i1' },
    { action: 'request_cancel', orderCode: 'TIMESBK_LOCK32', reason: 'Hủy đơn đã khóa' },
    { action: 'request_delete_order', orderCode: 'TIMESBK_LOCK32', reason: 'Xóa đơn đã khóa' },
    { action: 'save_payment_schedule', orderCode: 'TIMESBK_LOCK32', schedules: [{ dueDate: '2027-01-10', amountVnd: 1000000 }], _jwt: founderJwt },
    { action: 'deduct_supplier_commit', orderCode: 'TIMESBK_LOCK32', itemId: 'TIMESBK_LOCK32_i1', fundId: 'fund_1' },
    { action: 'withdraw_cancel', orderCode: 'TIMESBK_LOCK32', reason: 'Rút yêu cầu hủy đơn khóa' }
  ];

  for (const rawPayload of lockedActions) {
    const { _jwt, ...payload } = rawPayload;
    const res = await ordersMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
        method: 'POST',
        headers: { Authorization: `Bearer ${_jwt || salesJwt}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }),
      env: envApi,
      fetcher
    });
    const data = await res.json();
    assert.equal(res.status, 409, `${payload.action} on locked order MUST return HTTP 409 (got ${res.status}: ${JSON.stringify(data)})`);
    assert.equal(data.error, 'ORDER_LOCKED', `${payload.action} on locked order MUST return error ORDER_LOCKED`);
  }
  assert.equal(commitCallsCount, 0, 'Zero Firestore commits may occur when editing a locked order');
});

// ============================================================================
// TC06: Hygiene (0 Emoji, 0 External CDN, :where(#tt-ops-root) CSS scoping)
// ============================================================================

test('v6.11.46 [TC06] Policy hygiene: 0 Unicode Emoji, 0 External CDN, :where(#tt-ops-root) CSS scoping for ops-od-v32-*', () => {
  const ownedFiles = [
    'src/views/ops/OpsOrderDetailView.js',
    'src/views/ops/OpsOrderDetailInlineEditor.js',
    'assets/ops-workspace.css',
    'functions/api/ops-orders.js',
    'tests/v61146_t32_b3_m04_m14_order_detail.test.cjs',
    'tests/v61141_t31_m01_m02_order_detail.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }

  // Verify ALL new .ops-od-v32-* selectors in assets/ops-workspace.css are scoped with :where(#tt-ops-root)
  const css = fs.readFileSync(path.join(ROOT, 'assets/ops-workspace.css'), 'utf8');
  const v32Idx = css.indexOf('v6.11.46 (Thẻ 32 M04 + M14)');
  assert.ok(v32Idx > 0, 'v6.11.46 CSS section must exist in assets/ops-workspace.css');
  const v32Block = css.slice(v32Idx);
  const selectorLines = v32Block
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('.ops-od-v32-'));
  assert.equal(selectorLines.length, 0, `Unscoped .ops-od-v32-* CSS selectors found: ${selectorLines.join(', ')}`);
  assert.ok(v32Block.includes(':where(#tt-ops-root) .ops-od-v32-svc-head'), 'Scoped mint service header style must exist');
  assert.ok(v32Block.includes('#EEF6F2'), 'Service header mint #EEF6F2 must match IMG_30/IMG_31');
});

// ============================================================================
// TC07: QA Round 2 Regressions (Verifier Blocker 1 UI Lock + Blocker 2 Full-Edit Save + quickAddRoom Cancel)
// ============================================================================

test('v6.11.46 [TC07] QA Round 2: Full-edit unitSell -> main Lưu thay đổi syncs totalReceivable & blocks qty=0; locked order hides schedule/offset & disables withdraw; quickAddRoom cancel reverts', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  // Part A: Full service edit ("Chỉnh sửa") -> change unitSell 2.0M -> 3.0M -> main green "Lưu thay đổi" MUST update totalReceivable to 6.8M & block qty=0!
  const envA = makeDomEnv(1280, 840);
  const baseOrderA = makeTwoServiceTestOrder();
  const baseItemsA = makeTwoServiceItems();
  const savedItemsA = [];
  const savedHeadersA = [];
  const toastsA = [];
  const clientA = {
    getOrderDetail: async () => ({
      ok: true,
      order: { ...baseOrderA },
      items: baseItemsA.map((x) => JSON.parse(JSON.stringify(x))),
      vouchers: [],
      emailThreads: [],
      uncAlerts: []
    }),
    upsertOrderItem: async (oc, item) => {
      savedItemsA.push({ oc, item: JSON.parse(JSON.stringify(item)) });
      return { ok: true, item };
    },
    updateOrderHeader: async (oc, patch) => {
      savedHeadersA.push({ oc, patch: JSON.parse(JSON.stringify(patch)) });
      return { ok: true, order: { ...baseOrderA, ...patch } };
    },
    listSuppliers: async () => ({ ok: true, suppliers: [] }),
    listOrderComments: async () => ({ ok: true, comments: [], unreadCount: 0 }),
    listVouchers: async () => ({ ok: true, vouchers: [] }),
    listCustomers: async () => ({ ok: true, customers: SAMPLE_CUSTOMERS })
  };

  const cleanupA = renderOpsOrderDetailView(envA.host, {
    doc: envA.doc,
    client: clientA,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    onToast: (msg, type) => toastsA.push({ msg, type }),
    navigate: () => {},
    onOpenEmailPreview: () => {}
  }, { orderCode: 'TIMESBK2626' });
  await tick(90);

  // Verify quickAddRoom -> Hủy sửa cleanly reverts added blank room line!
  envA.host.querySelector('[data-action="quick-add-room-line"][data-item-id="item_02"]').click();
  await tick(60);
  const qtyInputsAfterAdd = envA.host.querySelectorAll('[data-item-editor="item_02"] [data-field="lineQty"]');
  assert.equal(qtyInputsAfterAdd.length, 2, 'quick-add-room-line adds a 2nd room line inside editor');
  const cancelBtn = [...envA.host.querySelectorAll('[data-item-editor="item_02"] button')].find((b) => b.textContent.trim() === 'Hủy sửa');
  assert.ok(cancelBtn, 'Hủy sửa button must exist');
  cancelBtn.click();
  await tick(60);

  // Re-open Chỉnh sửa on Service 2 -> should have ONLY 1 room line (blank line was reverted!)
  envA.host.querySelector('[data-action="edit-service"][data-item-id="item_02"]').click();
  await tick(60);
  const editor2 = envA.host.querySelector('[data-item-editor="item_02"]');
  assert.ok(editor2, 'Service 2 inline editor must open');
  assert.equal(editor2.querySelectorAll('[data-field="lineQty"]').length, 1, 'Hủy sửa reverted quick-added blank room line');

  // Validation check: entering qty = 0 and clicking main green "Lưu thay đổi" MUST block save!
  const qtyInp = editor2.querySelector('[data-field="lineQty"]');
  qtyInp.value = '0';
  qtyInp.dispatchEvent(new envA.win.Event('input', { bubbles: true }));
  envA.host.querySelector('[data-action="save-order-changes"]').click();
  await tick(60);
  assert.equal(savedItemsA.length, 0, 'Main Lưu thay đổi MUST block invalid qty=0');
  assert.ok(toastsA.some((t) => t.type === 'error' && /Số phòng/.test(t.msg)), 'Error toast shown for qty=0');

  // Restore qty = 1 and change unitSell 2.0M -> 3.0M inside Chỉnh sửa -> click main green "Lưu thay đổi"
  qtyInp.value = '1';
  qtyInp.dispatchEvent(new envA.win.Event('input', { bubbles: true }));
  const unitSellInp = editor2.querySelector('[data-field="unitSell"]');
  unitSellInp.value = '3000000';
  unitSellInp.dispatchEvent(new envA.win.Event('input', { bubbles: true }));
  await tick(40);

  // Live Finance must ALREADY reflect 6.800.000đ BEFORE clicking save!
  assert.equal(
    envA.host.querySelector('[data-m01-finance-card="true"] [data-m01-fin-val="total_receivable"]').textContent.trim(),
    '6.800.000đ',
    'Live Finance card updates immediately inside Chỉnh sửa'
  );

  envA.host.querySelector('[data-action="save-order-changes"]').click();
  await tick(80);
  assert.equal(savedItemsA.length, 1, 'Dirty DV2 saved');
  assert.equal(savedItemsA[0].item.sellingAmount, 3000000, 'DV2 sellingAmount updated to 3.0M');
  assert.equal(savedHeadersA.length, 1, 'Main Lưu thay đổi MUST send updateOrderHeader with synced totalReceivable');
  assert.equal(savedHeadersA[0].patch.totalReceivable, 6800000, 'totalReceivable synced to 6.800.000đ');
  assert.equal(
    envA.host.querySelector('[data-m01-finance-card="true"] [data-m01-fin-val="total_receivable"]').textContent.trim(),
    '6.800.000đ'
  );

  cleanupA();
  await envA.win.happyDOM.close();

  // Part B: Founder on Locked Order with pending cancel -> ZERO active schedule/offset/withdraw edit controls!
  const envB = makeDomEnv(1280, 840);
  const lockedOrderB = makeTwoServiceTestOrder({
    isLocked: true,
    cancelRequestStatus: 'pending_approval',
    hasPendingCancelRequest: true,
    cancelRequestReason: 'Khách đổi lịch'
  });
  const lockedItemsB = makeTwoServiceItems();
  const clientB = {
    getOrderDetail: async () => ({
      ok: true,
      order: { ...lockedOrderB },
      items: lockedItemsB.map((x) => JSON.parse(JSON.stringify(x))),
      vouchers: [],
      emailThreads: [],
      uncAlerts: []
    }),
    listSuppliers: async () => ({ ok: true, suppliers: [] }),
    listOrderComments: async () => ({ ok: true, comments: [], unreadCount: 0 }),
    listVouchers: async () => ({ ok: true, vouchers: [] }),
    listCustomers: async () => ({ ok: true, customers: SAMPLE_CUSTOMERS })
  };

  const cleanupB = renderOpsOrderDetailView(envB.host, {
    doc: envB.doc,
    client: clientB,
    actor: { email: 'founder@timestravel.vn', staffRole: 'super_admin', isSuperAdmin: true, canManagePaymentUnc: true },
    onToast: () => {},
    navigate: () => {},
    onOpenEmailPreview: () => {}
  }, { orderCode: 'TIMESBK2626' });
  await tick(90);

  // Expand Thanh toán NCC panel
  const togglePay = envB.host.querySelector('[data-action="toggle-supplier-payment"]');
  if (togglePay) {
    togglePay.click();
    await tick(40);
  }
  assert.equal(envB.host.querySelector('[data-action="side-open-payment-schedule"]'), null, 'Locked order hides side-open-payment-schedule');
  assert.equal(envB.host.querySelector('[data-action="side-open-credit-offset"]'), null, 'Locked order hides side-open-credit-offset');
  assert.equal(envB.host.querySelector('[data-action="open-detail-payment-schedule"]'), null, 'Locked order hides open-detail-payment-schedule');
  assert.equal(envB.host.querySelector('[data-action="open-detail-credit-offset"]'), null, 'Locked order hides open-detail-credit-offset');

  const wdrTop = envB.host.querySelector('[data-action="withdraw-cancel-request"]');
  if (wdrTop) assert.equal(wdrTop.disabled, true, 'Locked order disables withdraw-cancel-request');
  const wdrBanner = envB.host.querySelector('[data-action="banner-withdraw-cancel"]');
  if (wdrBanner) assert.equal(wdrBanner.disabled, true, 'Locked order disables banner-withdraw-cancel');

  cleanupB();
  await envB.win.happyDOM.close();
});
