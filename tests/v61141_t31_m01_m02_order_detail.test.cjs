'use strict';

/**
 * Times Travel CTV v6.11.41 (T31-1 M01 & T31-2 M02 — Worker w41-m01-m02-orders)
 * Happy DOM verification suite:
 *   TC01: M01 Order Detail (TIMESBK2526) — single financial block (Founder 8 rows / Sales 6 rows),
 *         exactly 1 Tạo QR button (Desktop & Mobile), prominent orderCode (20-22px) + copy button,
 *         full Vietnam date+time (28/12/2026 · 14:35) across formats, hotel name & CODE inside service card
 *   TC02: M02 Customer inline edit — 0 raw RETAIL text/input, strictly 2 choices (Khách lẻ | Cộng tác viên / Đại lý),
 *         scoped listCustomers filtering, separate guestRepName & guestPhone (never auto-switches customerType),
 *         saves customerId / ctvId / ctvUid / customerType / ctvName & reopens matching the exact saved customer
 *   TC03: M02 parity in "Sửa thông tin đơn" modal & OpsOrderDetailInlineEditor
 *   TC04: Hygiene (0 Unicode Emoji, 0 External CDN) & 3-schema isCheckboxRbacSourceClient parity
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
const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

const OWNED_FILES = [
  'src/views/ops/OpsOrderDetailView.js',
  'src/views/ops/OpsOrderDetailInlineEditor.js',
  'tests/v61141_t31_m01_m02_order_detail.test.cjs'
];

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

function makeDomEnv(width = 1366, height = 820) {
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

const SAMPLE_CUSTOMERS = [
  {
    customerId: 'cus_retail_01',
    profileCode: 'K001',
    customerType: 'RETAIL',
    name: 'Nguyễn Thị Lan',
    aliasName: 'Chị Lan Đà Nẵng',
    phone: '0905111222',
    email: 'lan@example.vn'
  },
  {
    customerId: 'cus_retail_02',
    profileCode: 'K002',
    customerType: 'RETAIL',
    name: 'Trần Minh Quân',
    phone: '0905333444'
  },
  {
    customerId: 'cus_ctv_01',
    ctvId: 'cus_ctv_01',
    ctvUid: 'uid_ctv_antravel',
    profileCode: 'C001',
    customerType: 'CTV',
    ctvName: 'An Travel',
    name: 'An Travel',
    phone: '0912000111',
    email: 'an.travel@example.vn'
  },
  {
    customerId: 'cus_agency_02',
    ctvId: 'cus_agency_02',
    ctvUid: 'uid_agency_sun',
    profileCode: 'D002',
    customerType: 'AGENCY',
    ctvName: 'Sun Tours Đại Lý',
    name: 'Sun Tours Đại Lý',
    phone: '0988777666'
  }
];

function makeTimesBk2526Order(overrides = {}) {
  return {
    orderCode: 'TIMESBK2526',
    orderName: 'Wyndham Hoi An Royal Beachfront Resort & Spa',
    status: 'confirmed',
    bookingDate: '2026-12-28',
    createdAt: '2026-12-28T07:35:00.000Z',
    customerType: 'RETAIL',
    customerId: 'cus_retail_01',
    retailCustomerId: 'cus_retail_01',
    retailCustomerName: 'Chị Lan Đà Nẵng',
    retailProfileCode: 'K001',
    guestRepName: 'Nguyễn Văn Hùng',
    guestPhone: '0909888777',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Sales 1',
    branch: 'Đà Nẵng',
    totalReceivable: 12000000,
    actualReceived: 5000000,
    totalPayable: 9600000,
    actualPaid: 3000000,
    accountingNote: 'Ghi chú nội bộ kế toán TIMESBK2526',
    hasAccountingNote: true,
    ...overrides
  };
}

function makeTimesBk2526Items() {
  return [{
    itemId: 'item_2526',
    serviceType: 'hotel',
    supplierName: 'Wyndham Hoi An Royal Beachfront Resort & Spa',
    supplierCodeRef: 'CONF-2526',
    supplierCodes: ['CONF-2526'],
    checkIn: '2027-01-10',
    checkOut: '2027-01-12',
    nights: 2,
    roomsCount: 1,
    roomLines: [{
      roomName: 'Deluxe Ocean View',
      qty: 1,
      nights: 2,
      unitSell: 6000000,
      unitNet: 4800000,
      netStatus: 'entered'
    }]
  }];
}

function countQrButtons(container) {
  const btns = Array.from(container.querySelectorAll('button'));
  return btns.filter((b) => String(b.textContent || '').trim() === 'Tạo QR');
}

// ============================================================================
// TC01: T31-1 (M01) — TIMESBK2526 Single Finance Block, Single QR, Big Code,
//       Vietnam Date+Time, Hotel Name & CODE inside Service Card
// ============================================================================

test('v6.11.41 [TC01] M01 TIMESBK2526: single finance block (8 rows Founder / 6 rows Sales), single Tạo QR, prominent orderCode, date+time VN, hotel & CODE inside service card', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const {
    extractVietnamTimeHhMmM01,
    formatVietnamOrderDateTimeM01,
    formatOrderBookingDateTimeDisplayM01
  } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailInlineEditor.js');

  // Unit verification of Vietnam Date+Time helper across all formats
  assert.equal(extractVietnamTimeHhMmM01('2026-12-28T07:35:00.000Z'), '14:35');
  assert.equal(extractVietnamTimeHhMmM01('14:35 28/12/2026'), '14:35');
  assert.equal(extractVietnamTimeHhMmM01('28/12/2026, 14:35'), '14:35');
  assert.equal(extractVietnamTimeHhMmM01('28/12/2026 · 14:35'), '14:35');
  assert.equal(extractVietnamTimeHhMmM01('2026-12-28'), '');
  assert.equal(formatVietnamOrderDateTimeM01('2026-12-28T07:35:00.000Z'), '28/12/2026 · 14:35');
  assert.equal(formatVietnamOrderDateTimeM01('14:35 28/12/2026'), '28/12/2026 · 14:35');
  assert.equal(formatVietnamOrderDateTimeM01('28/12/2026, 14:35'), '28/12/2026 · 14:35');
  assert.equal(formatVietnamOrderDateTimeM01('2026-12-28'), '28/12/2026');
  assert.equal(formatOrderBookingDateTimeDisplayM01({ bookingDate: '2026-12-28', createdAt: '2026-12-28T07:35:00.000Z' }), '28/12/2026 · 14:35');
  assert.equal(formatOrderBookingDateTimeDisplayM01({ createdAt: '2026-12-28T07:35:00.000Z' }), '28/12/2026 · 14:35');
  assert.equal(formatOrderBookingDateTimeDisplayM01({ bookingDate: '2026-12-28' }), '28/12/2026');

  // Desktop Founder (8 rows)
  const envDesk = makeDomEnv(1366, 820);
  const cleanupDesk = renderOpsOrderDetailView(envDesk.host, {
    doc: envDesk.doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true },
    bootstrap: { config: { activeDataEnv: 'pilot' } },
    client: {
      async getOrderDetail() {
        return { ok: true, order: makeTimesBk2526Order(), items: makeTimesBk2526Items(), uncAlerts: [] };
      },
      async listSuppliers() { return { ok: true, suppliers: [] }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK2526' });
  await tick(70);

  // 1. Exactly 1 financial block & ZERO legacy duplicate 3-KPI grid/strip
  assert.equal(envDesk.host.querySelectorAll('[data-m01-finance-card="true"]').length, 1, 'Must render exactly 1 M01 finance card');
  assert.equal(envDesk.host.querySelector('.ops-od-kpi-grid'), null, 'Legacy duplicate 3-KPI grid must be removed');
  assert.equal(envDesk.host.querySelector('[data-ops-receivable-strip="true"]'), null, 'Legacy duplicate receivable strip must be removed');

  // Founder keeps all 8 financial rows + inline edit Tổng thu
  const finCard = envDesk.host.querySelector('[data-m01-finance-card="true"]');
  for (const k of ['total_receivable', 'actual_received', 'remaining_receivable', 'total_net', 'total_payable', 'actual_paid', 'remaining_payable', 'order_profit']) {
    assert.ok(finCard.querySelector(`[data-m01-fin-row="${k}"]`), `Founder must see finance row ${k}`);
  }
  assert.ok(finCard.querySelector('[data-action="edit-total-receivable-inline"]'), 'Founder can edit Tổng phải thu inline');

  // 2. Exactly 1 Tạo QR button on the entire screen & works 100%
  const deskQrBtns = countQrButtons(envDesk.host);
  assert.equal(deskQrBtns.length, 1, 'Desktop must render EXACTLY 1 Tạo QR button');
  assert.equal(envDesk.host.querySelectorAll('[data-action="open-payment-qr"]').length, 1);
  assert.equal(deskQrBtns[0].disabled, false, 'Tạo QR must be enabled when remainingReceivable > 0');

  // 3. Prominent orderCode (22px, bold) + copy button; hotel name NOT floating in identity header
  const codeEl = envDesk.host.querySelector('[data-ops-order-code="TIMESBK2526"]');
  assert.ok(codeEl, 'Prominent orderCode must render');
  assert.equal(codeEl.textContent.trim(), 'TIMESBK2526');
  assert.equal(parseInt(codeEl.style.fontSize, 10) >= 20, true, 'orderCode font-size must be >= 20px');
  assert.ok(envDesk.host.querySelector('[data-copy-order-code="TIMESBK2526"]'), 'Copy button must sit next to orderCode');
  const idRow = codeEl.closest('.ops-od-identity-row');
  assert.equal(idRow.textContent.includes('Wyndham Hoi An'), false, 'Hotel name must NOT float in top identity row replacing orderCode');

  // 4. Booking Date + Vietnam Time displayed clearly ONCE in top header (28/12/2026 · 14:35) — 0 duplicate Ngày đặt / Ngày tạo in customer card!
  const topDateEl = envDesk.host.querySelector('[data-m01-order-datetime="true"]');
  assert.ok(topDateEl && topDateEl.textContent.includes('28/12/2026 · 14:35'), 'Header must display full VN date + time');
  assert.equal(envDesk.host.querySelectorAll('[data-order-info-field="bookingDate"]').length, 1, 'Booking date must appear strictly ONCE (no duplication)');
  assert.equal(envDesk.host.querySelector('[data-order-info-field="createdDate"]'), null, 'Duplicate Ngày tạo line must be removed (Thẻ 32 M04/M14)');
  assert.equal(envDesk.host.textContent.includes('Ngày tạo:'), false, 'Rendered DOM must NOT contain duplicate Ngày tạo:');
  assert.equal(envDesk.host.querySelector('[data-action="edit-order-info"]'), null, 'Legacy Sửa thông tin đơn modal button must be removed (Thẻ 32 M14)');

  // 5. Hotel Name & direct inline CODE input strictly inside the service card (1:1 IMG_30/IMG_31)
  const svcCard = envDesk.host.querySelector('[data-m01-service-card="item_2526"]');
  assert.ok(svcCard, 'Service card must render');
  assert.equal(svcCard.querySelector('[data-service-hotel-name="item_2526"]').textContent.trim(), 'Wyndham Hoi An Royal Beachfront Resort & Spa');
  const codeField = svcCard.querySelector('[data-ops-item-code="item_2526"]');
  assert.ok(codeField, 'CODE input must sit inside service card');
  assert.equal(String(codeField.value || codeField.textContent || '').includes('CONF-2526'), true);

  cleanupDesk();
  await envDesk.win.happyDOM.close();

  // Mobile Sales (6 rows + single Tạo QR in sticky bottom bar)
  const envMob = makeDomEnv(390, 844);
  const cleanupMob = renderOpsOrderDetailView(envMob.host, {
    doc: envMob.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    bootstrap: { config: { activeDataEnv: 'pilot' } },
    client: {
      async getOrderDetail() {
        return { ok: true, order: makeTimesBk2526Order(), items: makeTimesBk2526Items(), uncAlerts: [] };
      },
      async listSuppliers() { return { ok: true, suppliers: [] }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK2526' });
  await tick(70);

  const mobQrBtns = countQrButtons(envMob.host);
  assert.equal(mobQrBtns.length, 1, 'Mobile must also render EXACTLY 1 Tạo QR button (in sticky bar only)');
  assert.ok(envMob.host.querySelector('[data-m01-mobile-sticky-bar="true"] [data-action="open-payment-qr"]'));
  assert.equal(envMob.host.querySelector('[data-m01-fin-row="actual_paid"]'), null, 'Sales sees 6 rows');
  assert.equal(envMob.host.querySelector('[data-m01-fin-row="remaining_payable"]'), null, 'Sales sees 6 rows');

  cleanupMob();
  await envMob.win.happyDOM.close();
});

// ============================================================================
// TC02: T31-2 (M02) — Inline Khách hàng → Chỉnh sửa: 0 raw RETAIL, 2 choices,
//       scoped filtering, separate guestRepName/guestPhone, save customerId & reload
// ============================================================================

test('v6.11.41 [TC02] M02 Customer inline edit: no raw RETAIL, 2 choices (Khách lẻ | Cộng tác viên / Đại lý), scoped listCustomers, separate guest inputs, saves customerId & reopens matching customer', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const env = makeDomEnv(1366, 820);

  let persistedOrder = makeTimesBk2526Order();
  const listCustomerCalls = [];
  const updateHeaderCalls = [];

  const mockClient = {
    async getOrderDetail() {
      return { ok: true, order: { ...persistedOrder }, items: makeTimesBk2526Items(), uncAlerts: [] };
    },
    async listCustomers(params) {
      listCustomerCalls.push(params);
      // Intentionally return mixed list to prove strict client-side mode filtering too
      return { ok: true, customers: SAMPLE_CUSTOMERS };
    },
    async updateOrderHeader(code, patch) {
      updateHeaderCalls.push({ code, patch });
      persistedOrder = { ...persistedOrder, ...patch };
      return { ok: true, order: persistedOrder };
    },
    async listSuppliers() { return { ok: true, suppliers: [] }; },
    async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
    async listVouchers() { return { ok: true, vouchers: [] }; }
  };

  let cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    client: mockClient,
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK2526' });
  await tick(70);

  // Read-only customer block MUST NOT display raw "RETAIL"
  const custBlockBefore = env.host.querySelector('[data-m01-block="customer"]');
  assert.equal(custBlockBefore.textContent.includes('RETAIL'), false, 'Read-only customer block must NEVER display raw RETAIL');

  // Click Khách hàng -> Chỉnh sửa
  custBlockBefore.querySelector('[data-action="edit-customer-inline"]').click();
  await tick(60);

  // Re-query live DOM after renderAll()
  const custBlock = env.host.querySelector('[data-m01-block="customer"]');

  // Must NOT render any <input type="text"> with value "RETAIL" and must NOT display raw RETAIL
  const textInputs = Array.from(custBlock.querySelectorAll('input[type="text"], input:not([type])'));
  for (const inp of textInputs) {
    assert.notEqual(inp.value.trim().toUpperCase(), 'RETAIL', 'No text input may show raw RETAIL');
  }
  assert.equal(custBlock.textContent.includes('RETAIL'), false, 'Inline editor UI must NEVER display raw RETAIL text');

  // Strictly 2 options in Loại khách select: Khách lẻ | Cộng tác viên / Đại lý
  const typeSel = custBlock.querySelector('select[data-field="customerType"]');
  assert.ok(typeSel, 'customerType must be a <select>');
  const optLabels = Array.from(typeSel.options).map((o) => o.textContent.trim());
  assert.deepEqual(optLabels, ['Khách lẻ', 'Cộng tác viên / Đại lý']);
  assert.equal(typeSel.value, 'RETAIL');

  // In Khách lẻ mode: retail picker visible, partner picker hidden
  const retailWrap = custBlock.querySelector('[data-customer-picker="retail"]');
  const partnerWrap = custBlock.querySelector('[data-customer-picker="partner"]');
  assert.equal(retailWrap.hidden, false);
  assert.equal(partnerWrap.hidden, true);

  // Focus retail picker -> dropdown lists ONLY RETAIL customers (never CTV/AGENCY)
  const retailInp = retailWrap.querySelector('[data-field="retailCustomerName"]');
  retailInp.dispatchEvent(new env.win.Event('focus', { bubbles: true }));
  await tick(60);
  const retailOpts = Array.from(retailWrap.querySelectorAll('[data-customer-option-id]'));
  assert.equal(retailOpts.length, 2, 'Retail dropdown must show ONLY 2 RETAIL customers');
  assert.deepEqual(retailOpts.map((b) => b.getAttribute('data-customer-option-id')), ['cus_retail_01', 'cus_retail_02']);

  // Separate guestRepName & guestPhone inputs exist; typing into them MUST NOT change customerType
  const guestNameInp = custBlock.querySelector('[data-field="guestRepName"]');
  const guestPhoneInp = custBlock.querySelector('[data-field="guestPhone"]');
  assert.ok(guestNameInp && guestPhoneInp);
  guestNameInp.value = 'Lê Quốc Bảo';
  guestNameInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  guestPhoneInp.value = '0935999888';
  guestPhoneInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  assert.equal(typeSel.value, 'RETAIL', 'Editing guestRepName/guestPhone must NOT auto-change customerType');

  // Switch Loại khách to Cộng tác viên / Đại lý
  typeSel.value = 'CTV';
  typeSel.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  await tick(60);

  assert.equal(retailWrap.hidden, true, 'Switching to CTV/Đại lý must hide Khách lẻ picker');
  assert.equal(partnerWrap.hidden, false, 'Switching to CTV/Đại lý must show CTV/Đại lý picker');
  assert.ok(listCustomerCalls.some((c) => c.customerMode === 'CTV_AGENCY'), 'Must call listCustomers scoped to CTV_AGENCY');

  // Partner dropdown lists ONLY CTV & AGENCY customers (never RETAIL)
  const partnerOpts = Array.from(partnerWrap.querySelectorAll('[data-customer-option-id]'));
  assert.equal(partnerOpts.length, 2, 'Partner dropdown must show ONLY CTV/AGENCY customers');
  assert.deepEqual(partnerOpts.map((b) => b.getAttribute('data-customer-option-id')), ['cus_ctv_01', 'cus_agency_02']);

  // Pick An Travel (cus_ctv_01)
  partnerOpts[0].click();
  await tick(30);

  // Guest name & phone remain intact and separate!
  assert.equal(guestNameInp.value, 'Lê Quốc Bảo', 'Selecting CTV must NOT overwrite guestRepName');
  assert.equal(guestPhoneInp.value, '0935999888', 'Selecting CTV must NOT overwrite guestPhone');

  // Save inline customer changes
  custBlock.querySelector('[data-action="save-customer-inline"]').click();
  await tick(60);

  assert.equal(updateHeaderCalls.length, 1);
  const savedPatch = updateHeaderCalls[0].patch;
  assert.equal(savedPatch.customerType, 'CTV');
  assert.equal(savedPatch.customerId, 'cus_ctv_01');
  assert.equal(savedPatch.partnerCustomerId, 'cus_ctv_01');
  assert.equal(savedPatch.ctvId, 'cus_ctv_01');
  assert.equal(savedPatch.ctvUid, 'uid_ctv_antravel');
  assert.equal(savedPatch.ctvName, 'An Travel');
  assert.equal(savedPatch.guestRepName, 'Lê Quốc Bảo');
  assert.equal(savedPatch.guestPhone, '0935999888');

  // Reopen the order fresh -> verify it auto-selects the exact saved CTV customer (no duplicate created)
  cleanup();
  cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    client: mockClient,
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK2526' });
  await tick(70);

  const reopenedCustBlockBefore = env.host.querySelector('[data-m01-block="customer"]');
  assert.ok(reopenedCustBlockBefore.textContent.includes('Cộng tác viên / Đại lý'));
  assert.ok(reopenedCustBlockBefore.textContent.includes('An Travel'));
  reopenedCustBlockBefore.querySelector('[data-action="edit-customer-inline"]').click();
  await tick(70);

  const reopenedCustBlock = env.host.querySelector('[data-m01-block="customer"]');

  const reopenedTypeSel = reopenedCustBlock.querySelector('select[data-field="customerType"]');
  assert.equal(reopenedTypeSel.value, 'CTV', 'Reopened order must stay in CTV mode');
  const reopenedPartnerChip = reopenedCustBlock.querySelector('[data-partner-chip="true"]');
  assert.equal(reopenedPartnerChip.getAttribute('data-selected-customer-id'), 'cus_ctv_01', 'Reopened order must auto-select saved customerId');
  const matchedOpt = reopenedCustBlock.querySelector('[data-customer-option-id="cus_ctv_01"]');
  assert.equal(matchedOpt?.getAttribute('data-selected'), 'true', 'Dropdown must highlight saved customerId');

  // Switch back to Khách lẻ, pick cus_retail_02, save -> verifies clean RETAIL payload
  reopenedTypeSel.value = 'RETAIL';
  reopenedTypeSel.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  await tick(60);
  reopenedCustBlock.querySelector('[data-customer-option-id="cus_retail_02"]').click();
  await tick(30);
  reopenedCustBlock.querySelector('[data-action="save-customer-inline"]').click();
  await tick(60);

  assert.equal(updateHeaderCalls.length, 2);
  const retailPatch = updateHeaderCalls[1].patch;
  assert.equal(retailPatch.customerType, 'RETAIL');
  assert.equal(retailPatch.customerId, 'cus_retail_02');
  assert.equal(retailPatch.retailCustomerId, 'cus_retail_02');
  assert.equal(retailPatch.ctvId, '');
  assert.equal(retailPatch.ctvUid, '');
  assert.equal(retailPatch.ctvName, '');

  cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC03: M02 + M14 Parity: Legacy Modal Removed + Inline 5-Field Editor & OpsOrderDetailInlineEditor
// ============================================================================

test('v6.11.41 [TC03] M02 + M14 parity: legacy Sửa thông tin đơn modal removed, 5-field inline customer edit & OpsOrderDetailInlineEditor', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const { mountOpsOrderDetailInlineEditor } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailInlineEditor.js');

  // 3a. OpsOrderDetailView: NO legacy modal button; inline edit handles orderName + AGENCY switch
  const envInline = makeDomEnv(1366, 820);
  const inlinePatches = [];
  const cleanupInline = renderOpsOrderDetailView(envInline.host, {
    doc: envInline.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    client: {
      async getOrderDetail() {
        return { ok: true, order: makeTimesBk2526Order(), items: makeTimesBk2526Items(), uncAlerts: [] };
      },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async updateOrderHeader(code, patch) { inlinePatches.push({ code, patch }); return { ok: true }; },
      async listSuppliers() { return { ok: true, suppliers: [] }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK2526' });
  await tick(70);

  assert.equal(envInline.host.querySelector('[data-action="edit-order-info"]'), null, 'Legacy Sửa thông tin đơn modal button must be removed');
  envInline.host.querySelector('[data-action="edit-customer-inline"]').click();
  await tick(50);

  const editForm = envInline.host.querySelector('[data-customer-inline-editor="true"]');
  assert.ok(editForm, 'Inline customer editor must open directly inside Khách hàng card');
  assert.equal(editForm.textContent.includes('RETAIL'), false, 'Inline editor must NEVER display raw RETAIL');
  const orderNameInp = editForm.querySelector('[data-customer-inline-field="orderName"]');
  assert.ok(orderNameInp, 'Inline editor must expose orderName field');
  orderNameInp.value = 'Combo Wyndham 3N2Đ';
  orderNameInp.dispatchEvent(new envInline.win.Event('input', { bubbles: true }));

  const inlineTypeSel = editForm.querySelector('select[data-field="customerType"]');
  assert.deepEqual(
    Array.from(inlineTypeSel.options).map((o) => o.textContent.trim()),
    ['Khách lẻ', 'Cộng tác viên / Đại lý']
  );

  inlineTypeSel.value = 'CTV';
  inlineTypeSel.dispatchEvent(new envInline.win.Event('change', { bubbles: true }));
  await tick(60);
  editForm.querySelector('[data-customer-option-id="cus_agency_02"]').click();
  await tick(30);
  editForm.querySelector('[data-action="save-customer-inline"]').click();
  await tick(70);

  assert.equal(inlinePatches.length, 1);
  assert.equal(inlinePatches[0].patch.orderName, 'Combo Wyndham 3N2Đ');
  assert.equal(inlinePatches[0].patch.orderNameLocked, true);
  assert.equal(inlinePatches[0].patch.customerId, 'cus_agency_02');
  assert.equal(inlinePatches[0].patch.customerType, 'AGENCY');
  assert.equal(inlinePatches[0].patch.ctvUid, 'uid_agency_sun');
  assert.equal(inlinePatches[0].patch.ctvName, 'Sun Tours Đại Lý');
  cleanupInline();
  await envInline.win.happyDOM.close();

  // 3b. OpsOrderDetailInlineEditor inline customer edit
  const envEd = makeDomEnv(1366, 820);
  const edPatches = [];
  const ed = mountOpsOrderDetailInlineEditor(envEd.host, {
    doc: envEd.doc,
    mode: 'edit_existing',
    isMobile: false,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    order: makeTimesBk2526Order(),
    items: makeTimesBk2526Items(),
    client: {
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async updateOrderHeader(code, patch) { edPatches.push({ code, patch }); return { ok: true }; },
      async upsertOrderItem() { return { ok: true }; }
    }
  });

  // Prominent orderCode & full VN date+time in inline editor
  assert.ok(envEd.host.querySelector('[data-m01-order-datetime="true"]').textContent.includes('28/12/2026 · 14:35'));
  envEd.host.querySelector('[data-action="toggle-edit-customer"]').click();
  await tick(50);

  const edCustBlock = envEd.host.querySelector('[data-m01-block="customer"]');
  assert.equal(edCustBlock.textContent.includes('RETAIL'), false, 'InlineEditor customer block must NEVER display raw RETAIL');
  const edTypeSel = edCustBlock.querySelector('select[data-customer-field="customerType"]');
  assert.ok(edTypeSel);
  edTypeSel.value = 'CTV';
  edTypeSel.dispatchEvent(new envEd.win.Event('change', { bubbles: true }));
  await tick(60);
  edCustBlock.querySelector('[data-customer-option-id="cus_ctv_01"]').click();
  await tick(30);
  envEd.host.querySelector('[data-action="save-inline-order"]').click();
  await tick(60);

  assert.equal(edPatches.length, 1);
  assert.equal(edPatches[0].patch.customerId, 'cus_ctv_01');
  assert.equal(edPatches[0].patch.ctvUid, 'uid_ctv_antravel');
  assert.equal(edPatches[0].patch.customerType, 'CTV');
  ed.destroy();
  await envEd.win.happyDOM.close();
});

// ============================================================================
// TC04: Hygiene (0 Emoji, 0 CDN) & 3-Schema isCheckboxRbacSourceClient Parity
// ============================================================================

test('v6.11.41 [TC04] Policy hygiene (0 Unicode Emoji, 0 External CDN) & isCheckboxRbacSourceClient 75/76/78-col parity', async () => {
  const { isCheckboxRbacSourceClient } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailInlineEditor.js');

  assert.equal(isCheckboxRbacSourceClient('phan_quyen_75col_a_bw'), true);
  assert.equal(isCheckboxRbacSourceClient('phan_quyen_76col_a_bx'), true);
  assert.equal(isCheckboxRbacSourceClient('phan_quyen_78col_a_bz'), true);
  assert.equal(isCheckboxRbacSourceClient('legacy_other'), false);

  for (const rel of OWNED_FILES) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
