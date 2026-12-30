'use strict';

/**
 * Times Travel CTV v6.11.62 — Thẻ 35 Đợt 4/5:
 *   - M35.17: Sửa đơn Desktop (IMG_10) & Mobile (IMG_11) + 6 Nguồn khách chuẩn + Modal + Tạo khách mới (IMG_17) + QR tại chỗ
 *   - M35.08: Modal Đặt lịch thanh toán NCC (IMG_04 fix: nhãn cột, dd/mm/yyyy, phân nghìn, mặc định Còn phải chi, chặn vượt & khóa Lưu)
 *   - M35.09: Inline Yêu cầu xuất VAT (IMG_05 fix: Cá nhân/Doanh nghiệp, Tra cứu MST + auto blur, không tìm thấy vẫn nhập tay, phân quyền chặt)
 *   - Hygiene: ZERO Unicode Emoji & ZERO external CDN across all owned files.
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
const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

function makeDomEnv(width = 1366, height = 768) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);
  return { win, doc, root, host };
}

const SAMPLE_SUPPLIERS = [
  {
    supplierCode: 'KS_KOI_3826',
    facilityId: 'fac_koi_dn',
    name: 'KOI RESORT & RESIDENCE DA NANG',
    serviceType: 'hotel',
    region: 'Đà Nẵng',
    bookingEmail: 'res3@koiresortdanang.com',
    supplierCc: ['sales@koiresortdanang.com', 'rsvn@koiresortdanang.com'],
    emailVerifiedStatus: 'Đã xác minh',
    roomTypes: ['Deluxe Studio', 'Harmony Suite Beach']
  }
];

const SAMPLE_CUSTOMERS = [
  {
    customerId: 'cus_minhanh',
    profileCode: 'K3826',
    customerType: 'RETAIL',
    name: 'Nguyễn Minh Anh',
    phone: '0905123456',
    customerSource: 'company'
  },
  {
    customerId: 'cus_antravel',
    profileCode: 'C1001',
    customerType: 'CTV',
    name: 'An Travel',
    ctvName: 'An Travel',
    phone: '0912000111',
    customerSource: 'company'
  }
];

function makeOrder3826(overrides = {}) {
  return {
    orderCode: 'TIMESBK3826',
    orderName: 'KOI RESORT & RESIDENCE DA NANG',
    status: 'unpaid',
    pricingStatus: 'COMPLETE',
    dataEnv: 'live',
    bookingDate: '2026-12-30',
    createdAt: '2026-12-30T04:31:00.000Z',
    customerType: 'RETAIL',
    customerId: 'cus_minhanh',
    retailCustomerId: 'cus_minhanh',
    retailCustomerName: 'Nguyễn Minh Anh',
    retailProfileCode: 'K3826',
    guestRepName: 'Nguyễn Minh Anh',
    guestPhone: '0905123456',
    customerSource: '',
    salesUid: 'uid_sales_1',
    salesStaffId: 'NV010',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Nhân viên A',
    branch: 'Trụ sở',
    branchCode: 'HQ',
    totalReceivable: 46000,
    actualReceived: 0,
    totalPayable: 46000,
    actualPaid: 0,
    accountingNote: '',
    isLocked: false,
    ...overrides
  };
}

function makeItems3826(overrides = {}) {
  return [{
    itemId: 'item_koi_3826',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI_3826',
    supplierName: 'KOI RESORT & RESIDENCE DA NANG',
    supplierCodeRef: 'TEST',
    supplierCodes: ['TEST'],
    codeReturnedToCtv: true,
    codeReturnedAt: '2026-12-30T05:55:00.000Z',
    verifiedSupplierEmail: 'res3@koiresortdanang.com',
    supplierCc: ['sales@koiresortdanang.com', 'rsvn@koiresortdanang.com'],
    bookingCcOverride: ['sales@koiresortdanang.com', 'rsvn@koiresortdanang.com'],
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    nights: 2,
    adults: 2,
    children: 0,
    infants: 0,
    roomsCount: 1,
    itemStatus: 'confirmed',
    roomLines: [{
      roomName: 'Deluxe Studio',
      qty: 1,
      nights: 2,
      bedType: 'Double',
      hasExtraBed: false,
      extraBed: false,
      unitSell: 23000,
      unitNet: 23000,
      netStatus: 'set'
    }],
    surcharges: [],
    uncFiles: [],
    ...overrides
  }];
}

const EXPECTED_6_SOURCES = [
  ['company', 'Nguồn công ty'],
  ['personal', 'Nguồn cá nhân'],
  ['online_web', 'Nguồn online (từ Web)'],
  ['tiktok', 'Nguồn TikTok'],
  ['fanpage', 'Nguồn Fanpage'],
  ['zalo_oa', 'Nguồn Zalo OA']
];

// ============================================================================
// TC01: M35.17 Desktop (IMG_10) — 6 Sources, Legacy Empty, Role RBAC, Required *
// ============================================================================
test('v6.11.62 [TC01] M35.17 Desktop (IMG_10): + Tạo khách mới, 6 Nguồn khách (legacy empty preserved), switch Loại khách keeps source, Sales hides Nhân viên phụ trách & Thực chi', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  const headerPatches = [];
  const makeClient = (ordOverrides = {}) => ({
    async getOrderDetail() {
      return { ok: true, order: makeOrder3826(ordOverrides), items: makeItems3826(), uncAlerts: [] };
    },
    async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
    async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
    async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
    async listVouchers() { return { ok: true, vouchers: [] }; },
    async updateOrderHeader(code, patch) {
      headerPatches.push({ code, patch });
      return { ok: true, order: { ...makeOrder3826(ordOverrides), ...patch } };
    }
  });

  // 1) Founder Desktop: 6 columns including Nhân viên phụ trách, single + Tạo khách mới button, legacy empty customerSource stays ''
  const envFounder = makeDomEnv(1366, 768);
  const cleanFounder = renderOpsOrderDetailView(envFounder.host, {
    doc: envFounder.doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, isFounderViewer: true, canManagePaymentUnc: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: makeClient({ customerSource: '' }),
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });
  await tick(75);

  const custCard = envFounder.host.querySelector('[data-m01-block="customer"]');
  const createCustBtns = envFounder.host.querySelectorAll('[data-action="open-create-customer-modal"]');
  assert.equal(createCustBtns.length, 1, 'Strictly 1 + Tạo khách mới button at top of Khách hàng');
  assert.ok(custCard.querySelector('.ops-od-v59-cust-head').contains(createCustBtns[0]));
  assert.equal(createCustBtns[0].textContent.trim(), '+ Tạo khách mới');

  const primaryRow = custCard.querySelector('[data-customer-primary-row="true"]');
  assert.ok(primaryRow.classList.contains('is-desktop') && primaryRow.classList.contains('is-has-assignee'));
  assert.ok(primaryRow.querySelector('[data-field="customerType"]'));
  assert.ok(primaryRow.querySelector('[data-field="retailCustomerName"]'));
  assert.ok(primaryRow.querySelector('[data-field="guestRepName"]'));
  assert.ok(primaryRow.querySelector('[data-field="guestPhone"]'));
  assert.ok(primaryRow.querySelector('[data-order-info-field="assignee"]'));

  const srcSel = primaryRow.querySelector('select[data-field="customerSource"]');
  assert.ok(srcSel, 'Nguồn khách select must exist in primary customer row');
  assert.equal(srcSel.value, '', 'Legacy empty order MUST keep customerSource empty (never auto-assign)');

  const nonEmptyOpts = Array.from(srcSel.options)
    .filter((o) => o.value !== '')
    .map((o) => [o.value, o.textContent.trim()]);
  assert.deepEqual(nonEmptyOpts, EXPECTED_6_SOURCES, 'Dropdown must contain exact 6 sources without Tất cả');
  assert.equal(Array.from(srcSel.options).some((o) => o.value === 'all' || /tất cả/i.test(o.textContent)), false);

  // Select Nguồn TikTok, then switch Loại khách to CTV/Đại lý -> Nguồn khách MUST NOT reset!
  srcSel.value = 'tiktok';
  srcSel.dispatchEvent(new envFounder.win.Event('change', { bubbles: true }));
  const typeSel = primaryRow.querySelector('select[data-field="customerType"]');
  typeSel.value = 'CTV';
  typeSel.dispatchEvent(new envFounder.win.Event('change', { bubbles: true }));
  await tick(20);
  assert.equal(srcSel.value, 'tiktok', 'Switching Loại khách must NOT alter Nguồn khách');

  // Required red * stars present on required labels, NOT on CODE / NET
  assert.ok(custCard.querySelectorAll('.ops-req-star').length >= 3);
  const svcCard = envFounder.host.querySelector('[data-m01-service-card="item_koi_3826"]');
  assert.ok(svcCard.querySelectorAll('.ops-req-star').length >= 5, 'Service card shows required * on supplier, dates, room, qty, nights');

  // Desktop Tổng đơn has forest green Tạo QR + Yêu cầu xuất VAT + Đặt lịch NCC + single Lưu thay đổi
  const finStrip = envFounder.host.querySelector('[data-fin-desktop-strip="true"]');
  const qrBtn = finStrip.querySelector('[data-action="open-payment-qr"]');
  assert.ok(qrBtn && qrBtn.classList.contains('ops-od-v62-qr-forest-btn'), 'Desktop Tạo QR has forest green styling');
  assert.ok(finStrip.querySelector('[data-action="request-vat"]'));
  assert.ok(finStrip.querySelector('[data-action="toggle-supplier-payment"]'));
  assert.equal(envFounder.host.querySelectorAll('[data-action="save-order-changes"]').length, 1);

  // Save persists customerSource = 'tiktok'
  envFounder.host.querySelector('[data-action="save-order-changes"]').click();
  await tick(75);
  assert.equal(headerPatches.length, 1);
  assert.equal(headerPatches[0].patch.customerSource, 'tiktok');
  assert.equal(headerPatches[0].patch.customerSourceLabel, 'Nguồn TikTok');

  cleanFounder();
  await envFounder.win.happyDOM.close();

  // 2) Sales Desktop: ZERO Nhân viên phụ trách & ZERO Thực chi / actual_paid
  const envSales = makeDomEnv(1366, 768);
  const cleanSales = renderOpsOrderDetailView(envSales.host, {
    doc: envSales.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, dataScope: 'own', canCreateEditOrder: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: makeClient({ actualPaid: 20000, customerSource: 'fanpage' }),
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });
  await tick(75);

  const salesTxt = envSales.host.textContent || '';
  assert.equal(salesTxt.includes('Nhân viên phụ trách'), false, 'Sales MUST NOT see Nhân viên phụ trách');
  assert.equal(envSales.host.querySelector('[data-order-info-field="assignee"]'), null);
  assert.equal(envSales.host.querySelector('[data-m01-fin-row="actual_paid"]'), null, 'Sales MUST NOT see actual_paid');
  assert.equal(envSales.host.querySelector('select[data-field="customerSource"]').value, 'fanpage');

  cleanSales();
  await envSales.win.happyDOM.close();
});

// ============================================================================
// TC02: M35.17 Mobile (IMG_11) — 3-Row Customer, TO/CC 2 Rows, Còn phải thu + Tạo QR
// ============================================================================
test('v6.11.62 [TC02] M35.17 Mobile (IMG_11): 3-row Khách hàng, TO/CC 2 rows, Còn phải thu + forest-green Tạo QR right beside it, mint Lợi nhuận, single Lưu thay đổi', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  const env = makeDomEnv(390, 844);
  const cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, canCreateEditOrder: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: {
      async getOrderDetail() {
        return { ok: true, order: makeOrder3826({ customerSource: 'company' }), items: makeItems3826(), uncAlerts: [] };
      },
      async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });
  await tick(75);

  const custGrid = env.host.querySelector('[data-customer-primary-row="true"]');
  assert.ok(custGrid.classList.contains('is-mobile'));
  assert.ok(custGrid.querySelector('.ops-od-v62-cell-type'));
  assert.ok(custGrid.querySelector('.ops-od-v62-cell-customer'));
  assert.ok(custGrid.querySelector('.ops-od-v62-cell-guest'));
  assert.ok(custGrid.querySelector('.ops-od-v62-cell-phone'));
  assert.ok(custGrid.querySelector('.ops-od-v62-cell-source'));
  assert.equal(custGrid.querySelector('.ops-od-v62-cell-assignee'), null, 'Sales Mobile hides Nhân viên phụ trách');

  // Separated TO & CC 2 rows
  assert.ok(env.host.querySelector('.ops-od-v59-email-rows [data-field="bookingEmailTo"]'));
  assert.ok(env.host.querySelector('.ops-od-v59-email-rows textarea[data-field="bookingEmailCc"]'));

  // Mobile Còn phải thu summary bar has forest-green Tạo QR right beside it (visible without opening drawer!)
  const mobSummary = env.host.querySelector('.ops-od-v62-mob-rem-sum');
  assert.ok(mobSummary, 'Mobile Còn phải thu top bar rendered');
  assert.equal(mobSummary.querySelector('[data-m01-fin-val="remaining_receivable"]').textContent.trim(), '46.000đ');
  const mobQrBtn = mobSummary.querySelector('[data-action="open-payment-qr"]');
  assert.ok(mobQrBtn && mobQrBtn.classList.contains('ops-od-v62-qr-forest-btn'), 'Forest-green Tạo QR sits directly inside Còn phải thu bar');

  // Clicking Tạo QR unfolds inline QR on same screen (0 modal!)
  mobQrBtn.click();
  await tick(50);
  assert.equal(env.doc.querySelector('[data-tt-ops-qr-modal-backdrop="1"]'), null);
  assert.ok(env.host.querySelector('[data-order-detail-inline-qr-slot="true"] [data-qr-block="order-payment-qr"]'));

  // Mint Lợi nhuận strip + single Lưu thay đổi
  assert.ok(env.host.querySelector('.ops-od-v59-mob-profit-card'));
  assert.equal(env.host.querySelectorAll('[data-action="save-order-changes"]').length, 1);

  cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC03: M35.17 Modal + Tạo khách mới (IMG_17) — 4 Required *, Duplicate Phone, In-Place Select
// ============================================================================
test('v6.11.62 [TC03] M35.17 Modal + Tạo khách mới (IMG_17): 4 required *, duplicate phone warning & reuse, creates customer in-place and binds to order', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  const createdPayloads = [];
  let navigateCount = 0;

  const env = makeDomEnv(1366, 768);
  const cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, canCreateEditOrder: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: {
      async getOrderDetail() { return { ok: true, order: makeOrder3826(), items: makeItems3826(), uncAlerts: [] }; },
      async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async searchCustomers(q) {
        const hit = SAMPLE_CUSTOMERS.filter((c) => c.phone.includes(String(q || '')));
        return { ok: true, customers: hit };
      },
      async createCrmCustomer(payload) {
        createdPayloads.push(payload);
        return {
          ok: true,
          customer: {
            customerId: 'cus_new_999',
            profileCode: 'K9999',
            customerType: payload.customerType,
            name: payload.name,
            phone: payload.phone,
            customerSource: payload.customerSource
          }
        };
      },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: () => { navigateCount += 1; },
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });
  await tick(75);

  env.host.querySelector('[data-action="open-create-customer-modal"]').click();
  await tick(30);
  assert.equal(navigateCount, 0, 'Opening + Tạo khách mới stays on current page');

  const modal = env.doc.querySelector('[data-create-customer-modal="true"]');
  assert.ok(modal, 'Modal + Tạo khách mới rendered');
  assert.equal(modal.querySelectorAll('.ops-req-star').length, 4, 'Modal MUST mark exactly 4 required fields with red *');

  const ccSrcSel = modal.querySelector('[data-cc-field="customerSource"]');
  const ccSrcOpts = Array.from(ccSrcSel.options).filter((o) => o.value !== '').map((o) => [o.value, o.textContent.trim()]);
  assert.deepEqual(ccSrcOpts, EXPECTED_6_SOURCES);

  // Duplicate phone check blocks duplicate creation (0905123456 already belongs to Nguyễn Minh Anh)
  const ccName = modal.querySelector('[data-cc-field="name"]');
  const ccPhone = modal.querySelector('[data-cc-field="phone"]');
  const ccForm = modal.querySelector('[data-create-customer-form="true"]');
  ccName.value = 'Khách Trùng SĐT';
  ccPhone.value = '0905123456';
  ccSrcSel.value = 'zalo_oa';
  ccForm.dispatchEvent(new env.win.Event('submit', { bubbles: true, cancelable: true }));
  await tick(50);

  assert.equal(createdPayloads.length, 0, 'Duplicate phone MUST NOT create duplicate profile');
  const dupBox = modal.querySelector('[data-cc-duplicate-box="true"]');
  assert.equal(dupBox.hidden, false, 'Duplicate warning box must appear');
  assert.ok(dupBox.querySelector('[data-action="use-existing-duplicate-customer"]'));

  // New unique phone creates customer and selects into order in-place
  ccName.value = 'Trần Hoàng Nam';
  ccPhone.value = '0988777666';
  ccSrcSel.value = 'zalo_oa';
  ccForm.dispatchEvent(new env.win.Event('submit', { bubbles: true, cancelable: true }));
  await tick(60);

  assert.equal(createdPayloads.length, 1);
  assert.equal(createdPayloads[0].strictRequired, true);
  assert.equal(createdPayloads[0].customerSource, 'zalo_oa');
  assert.equal(createdPayloads[0].sourceLabel, 'Nguồn Zalo OA');
  assert.equal(env.doc.querySelector('[data-create-customer-modal="true"]'), null, 'Modal closes on success');
  assert.equal(env.host.querySelector('[data-field="guestRepName"]').value, 'Trần Hoàng Nam');
  assert.equal(env.host.querySelector('[data-field="guestPhone"]').value, '0988777666');
  assert.equal(env.host.querySelector('select[data-field="customerSource"]').value, 'zalo_oa');

  cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC04: M35.17 QR tại chỗ — Default Remaining, Explicit Sửa số tiền, No Order Receivable Mutation
// ============================================================================
test('v6.11.62 [TC04] M35.17 Inline QR: defaults to Còn phải thu (7M of 10M), explicit Sửa số tiền button, editing QR amount preserves order totalReceivable & old QR intent reconciliation', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const qrMod = await loadEsm('src', 'utils', 'OpsVietQr.js');

  const qrApiCalls = [];
  const env = makeDomEnv(1366, 768);
  const cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: {
      async getOrderDetail() {
        return {
          ok: true,
          order: makeOrder3826({ totalReceivable: 10000000, actualReceived: 3000000, remainingReceivable: 7000000 }),
          items: makeItems3826({ roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 5000000, unitNet: 4000000, netStatus: 'set' }] }),
          uncAlerts: []
        };
      },
      async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; },
      async createTingeeDynamicQr(args) {
        qrApiCalls.push(args);
        const built = qrMod.buildVietQrPayload({
          dataEnv: 'live',
          bankAccount: qrMod.OFFICIAL_COMPANY_MB_ACCOUNT,
          amount: args.amount,
          orderCode: args.orderCode,
          allowOverRemaining: true
        });
        return {
          ok: true,
          paymentIntentId: `int_${args.amount}_${qrApiCalls.length}`,
          billId: `QRD_${qrApiCalls.length}`,
          amount: args.amount,
          memo: args.orderCode,
          qrCode: built.qrPayload,
          status: 'PENDING_PAYMENT'
        };
      }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });
  await tick(75);

  env.host.querySelector('[data-action="open-payment-qr"]').click();
  await tick(60);

  const qrSlot = env.host.querySelector('[data-order-detail-inline-qr-slot="true"]');
  assert.ok(qrSlot);
  assert.equal(qrApiCalls.length, 1);
  assert.equal(qrApiCalls[0].amount, 7000000, 'Existing order QR defaults to Còn phải thu (7.000.000đ)');

  const editAmtBtn = qrSlot.querySelector('[data-qr-edit-amount-btn="1"]');
  assert.ok(editAmtBtn, 'Explicit Sửa số tiền button must exist');
  assert.equal(editAmtBtn.textContent.trim(), 'Sửa số tiền');
  editAmtBtn.click();

  const amtInp = qrSlot.querySelector('[data-qr-amount-input="1"]');
  assert.equal(amtInp.value, '7.000.000');
  amtInp.value = '2000000';
  amtInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  await tick(20);

  qrSlot.querySelector('[data-qr-update-btn="1"]').click();
  await tick(60);

  assert.equal(qrApiCalls.length, 2);
  assert.equal(qrApiCalls[1].amount, 2000000);
  assert.equal(qrApiCalls[1].replaceIntentId, 'int_7000000_1', 'Links previous intent for reconciliation without erasing old QR audit');
  assert.equal(env.host.querySelector('[data-m01-fin-val="total_receivable"]').textContent.trim(), '10.000.000đ', 'Editing QR amount MUST NOT mutate order totalReceivable');
  assert.equal(env.host.querySelector('[data-m01-fin-val="remaining_receivable"]').textContent.trim(), '7.000.000đ', 'Editing QR amount MUST NOT mutate order remainingReceivable');
  assert.ok(qrSlot.querySelector('[data-qr-copy-image="1"]'));
  assert.ok(qrSlot.querySelector('[data-qr-copy-memo="1"]'));

  cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC05: M35.08 Modal Đặt lịch thanh toán NCC (IMG_04 Fix)
// ============================================================================
test('v6.11.62 [TC05] M35.08 Payment Schedule Modal: column headers, dd/mm/yyyy, formatted amount (0 type=number), defaults to remainingPayable, live summary, blocks over-limit & disables save', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  const savedSchedules = [];
  let pcCreated = 0;

  const env = makeDomEnv(1366, 768);
  const cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, canManagePaymentUnc: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: {
      async getOrderDetail() {
        // totalPayable = 100.000, actualPaid = 54.000 -> remainingPayable = 46.000!
        return {
          ok: true,
          order: makeOrder3826({ totalReceivable: 120000, totalPayable: 100000, actualPaid: 54000 }),
          items: makeItems3826({ roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 60000, unitNet: 50000, netStatus: 'set' }] }),
          paymentSchedules: [],
          uncAlerts: []
        };
      },
      async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; },
      async savePaymentSchedule(code, payload) {
        savedSchedules.push({ code, payload });
        return { ok: true, paymentSchedules: payload.schedules, nextPaymentDueDate: payload.schedules[0]?.dueDate || '' };
      },
      async createVoucher() { pcCreated += 1; return { ok: true }; }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });
  await tick(75);

  // Open Payment Schedule modal
  env.host.querySelector('[data-action="open-detail-payment-schedule"]').click();
  await tick(35);

  const modalForm = env.doc.querySelector('[data-detail-payment-schedule-modal="true"]');
  assert.ok(modalForm, 'Payment schedule modal rendered');

  // Column headers present
  const colHead = modalForm.querySelector('[data-schedule-column-headers="true"]');
  assert.ok(colHead);
  assert.ok(colHead.textContent.includes('Đợt'));
  assert.ok(colHead.textContent.includes('Ngày thanh toán (dd/mm/yyyy)'));
  assert.ok(colHead.textContent.includes('Số tiền'));
  assert.ok(colHead.textContent.includes('Ghi chú'));

  // ZERO raw <input type="number"> or <input type="date">
  assert.equal(modalForm.querySelector('input[type="number"]'), null, 'Must NOT use raw <input type="number"> for schedule amount');
  assert.equal(modalForm.querySelector('input[type="date"]'), null, 'Must use dd/mm/yyyy text input instead of mm/dd/yyyy date input');

  // Row 1 initializes to remainingPayable (46.000), NOT totalPayable (100.000)!
  const row0Amt = modalForm.querySelector('[data-schedule-draft-row="0"] [data-field="schedule-amount"]');
  assert.equal(row0Amt.value, '46.000', 'Đợt 1 must default to remainingPayable formatted with thousands separator');
  assert.equal(modalForm.querySelector('[data-schedule-summary="remaining-payable"]').textContent.trim(), '46.000đ');
  assert.equal(modalForm.querySelector('[data-schedule-summary="scheduled-total"]').textContent.trim(), '46.000đ');
  assert.equal(modalForm.querySelector('[data-schedule-summary="unscheduled-remaining"]').textContent.trim(), '0đ');

  const saveBtn = modalForm.querySelector('[data-action="submit-payment-schedule"]');
  const overWarn = modalForm.querySelector('[data-schedule-over-limit-warning="true"]');
  assert.equal(saveBtn.disabled, false);
  assert.equal(overWarn.hidden, true);

  // Add Đợt 2 and enter 46000 -> total = 92.000 > 46.000 -> red warning naming excess 46.000đ & saveBtn DISABLED!
  modalForm.querySelector('[data-action="add-schedule-installment"]').click();
  await tick(20);
  const row1Amt = modalForm.querySelector('[data-schedule-draft-row="1"] [data-field="schedule-amount"]');
  row1Amt.value = '46000';
  row1Amt.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  assert.equal(row1Amt.value, '46.000', 'Amount formats live with thousands separator');
  assert.equal(modalForm.querySelector('[data-schedule-summary="scheduled-total"]').textContent.trim(), '92.000đ');
  assert.equal(overWarn.hidden, false, 'Red over-limit warning must appear');
  assert.ok(overWarn.textContent.includes('46.000đ'), 'Warning must state exact excess amount');
  assert.equal(saveBtn.disabled, true, 'Lưu lịch thanh toán MUST be hard-disabled when over limit');

  // Reduce Đợt 1 = 20.000 & Đợt 2 = 26.000 + valid dd/mm/yyyy dates -> re-enables & saves cleanly with 0 PC created!
  const row0Amt2 = modalForm.querySelector('[data-schedule-draft-row="0"] [data-field="schedule-amount"]');
  const row0Date = modalForm.querySelector('[data-schedule-draft-row="0"] [data-field="schedule-due-date"]');
  const row1Date = modalForm.querySelector('[data-schedule-draft-row="1"] [data-field="schedule-due-date"]');
  row0Amt2.value = '20000';
  row0Amt2.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  row1Amt.value = '26000';
  row1Amt.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  row0Date.value = '30/12/2026';
  row0Date.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  row1Date.value = '05/01/2027';
  row1Date.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  assert.equal(overWarn.hidden, true);
  assert.equal(saveBtn.disabled, false);
  modalForm.dispatchEvent(new env.win.Event('submit', { bubbles: true, cancelable: true }));
  await tick(60);

  assert.equal(savedSchedules.length, 1);
  assert.equal(savedSchedules[0].payload.paymentScheduleBasis, 'remaining_payable');
  assert.deepEqual(
    savedSchedules[0].payload.schedules.map((s) => ({ dueDate: s.dueDate, amountVnd: s.amountVnd })),
    [
      { dueDate: '2026-12-30', amountVnd: 20000 },
      { dueDate: '2027-01-05', amountVnd: 26000 }
    ]
  );
  assert.equal(pcCreated, 0, 'Saving payment schedule MUST NEVER create payment voucher (PC)');

  cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC06: M35.09 Inline Yêu cầu xuất VAT (IMG_05 Fix) — BuyerType, Tra cứu MST, Blur, Manual Fallback
// ============================================================================
test('v6.11.62 [TC06] M35.09 Inline VAT: Doanh nghiệp/Cá nhân toggle, Tra cứu MST button + blur auto-fill, not-found manual fallback, partial amount preserves order total, Sales has 0 issue button', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  const lookupCalls = [];
  const vatSubmits = [];

  const env = makeDomEnv(1366, 768);
  const cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, canRequestVatInvoice: true, canManageVatInvoice: false },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: {
      async getOrderDetail() {
        return { ok: true, order: makeOrder3826({ totalReceivable: 46000 }), items: makeItems3826(), uncAlerts: [] };
      },
      async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; },
      async listInvoiceRequests() { return { ok: true, requests: [] }; },
      async lookupTaxCode(code) {
        lookupCalls.push(code);
        if (code === '0109069440') {
          return {
            ok: true,
            found: true,
            taxCode: '0109069440',
            companyName: 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM',
            companyAddress: 'Tầng 5, Đà Nẵng',
            verificationStatus: 'verified_gdt'
          };
        }
        return { ok: true, found: false, reason: 'NOT_FOUND' };
      },
      async requestInvoice(payload) {
        vatSubmits.push(payload);
        return { ok: true, request: { requestId: 'vat_62_1', status: 'pending', ...payload } };
      }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });
  await tick(75);

  // Open Inline VAT form
  env.host.querySelector('[data-action="request-vat"]').click();
  await tick(50);

  let vatForm = env.host.querySelector('[data-inline-vat-form="true"]');
  assert.ok(vatForm, 'Inline VAT form opens');
  assert.equal(env.host.querySelector('[data-action="issue-vat-invoice"]'), null, 'Sales must have ZERO issue VAT button');

  // 1) Default buyerType is Doanh nghiệp, Tra cứu MST button sits next to MST input
  const toggleWrap = vatForm.querySelector('[data-vat-buyer-type-toggle="true"]');
  assert.ok(toggleWrap);
  assert.equal(toggleWrap.getAttribute('data-buyer-type-value'), 'business');
  const mstInp = vatForm.querySelector('[data-vat-field="taxCode"]');
  const lookupBtn = vatForm.querySelector('[data-action="lookup-inline-vat-mst"]');
  assert.ok(mstInp && lookupBtn && lookupBtn.textContent.trim() === 'Tra cứu MST');

  // 2) Blur with valid 10-digit MST (0109069440) auto-triggers lookup & fills Tên đơn vị + Địa chỉ!
  mstInp.value = '0109069440';
  mstInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  mstInp.dispatchEvent(new env.win.Event('blur', { bubbles: true }));
  await tick(60);

  vatForm = env.host.querySelector('[data-inline-vat-form="true"]');
  assert.deepEqual(lookupCalls, ['0109069440']);
  assert.equal(vatForm.querySelector('[data-vat-field="companyName"]').value, 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM');
  assert.equal(vatForm.querySelector('[data-vat-field="companyAddress"]').value, 'Tầng 5, Đà Nẵng');
  assert.equal(vatForm.querySelector('[data-inline-vat-mst-status="found"]') !== null, true);

  // 3) Not-found MST (0100109106 valid checksum but mock returns NOT_FOUND) displays clear notice & allows manual entry!
  const mstInp2 = vatForm.querySelector('[data-vat-field="taxCode"]');
  mstInp2.value = '0100109106';
  mstInp2.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  vatForm.querySelector('[data-action="lookup-inline-vat-mst"]').click();
  await tick(60);

  vatForm = env.host.querySelector('[data-inline-vat-form="true"]');
  assert.ok(vatForm.querySelector('[data-inline-vat-mst-status="not_found"]'), 'Not-found status shown');
  assert.equal(vatForm.querySelector('[data-vat-field="companyName"]').readOnly, false, 'Manual entry remains enabled');

  // 4) Switch to Cá nhân -> MST becomes optional, name label changes to Tên người mua *, submit succeeds WITHOUT MST & partial amount!
  vatForm.querySelector('[data-buyer-type="individual"]').click();
  await tick(40);
  vatForm = env.host.querySelector('[data-inline-vat-form="true"]');
  assert.equal(vatForm.querySelector('[data-vat-buyer-type-toggle="true"]').getAttribute('data-buyer-type-value'), 'individual');
  assert.ok(vatForm.textContent.includes('Tên người mua *'), 'Label changes to Tên người mua * when Cá nhân');

  const indTax = vatForm.querySelector('[data-vat-field="taxCode"]');
  const indName = vatForm.querySelector('[data-vat-field="companyName"]');
  const indAmt = vatForm.querySelector('[data-vat-field="requestedAmount"]');
  indTax.value = '';
  indTax.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  indName.value = 'Nguyễn Minh Anh';
  indName.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  indAmt.value = '30000';
  indAmt.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  vatForm.querySelector('[data-action="submit-inline-vat"]').click();
  await tick(60);

  assert.equal(vatSubmits.length, 1, 'Individual VAT request submits cleanly without MST');
  assert.equal(vatSubmits[0].buyerType, 'individual');
  assert.equal(vatSubmits[0].taxCode, '');
  assert.equal(vatSubmits[0].buyerName, 'Nguyễn Minh Anh');
  assert.equal(vatSubmits[0].requestedAmount, 30000);
  assert.equal(env.host.querySelector('[data-m01-fin-val="total_receivable"]').textContent.trim(), '46.000đ', 'Partial VAT amount MUST NOT change order totalReceivable');

  cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC07: Policy Hygiene Gate — ZERO Unicode Emoji & ZERO External CDN
// ============================================================================
test('v6.11.62 [TC07] Policy Hygiene Gate: ZERO Unicode Emoji and ZERO External CDN across all 4 owned files + test suite', () => {
  const files = [
    'src/views/ops/OpsOrderDetailView.js',
    'src/views/ops/OpsOrderDetailInlineEditor.js',
    'src/views/ops/OpsEmailPreviewView.js',
    'src/utils/OpsVietQr.js',
    'tests/v61162_t35_b4_order_detail.test.cjs'
  ];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
