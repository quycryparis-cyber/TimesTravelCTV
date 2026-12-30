'use strict';

/**
 * Times Travel CTV v6.11.58 — Frontend UI Tests
 * Covers:
 *  TC01: canActorRequestVat RBAC for NV007 (BX=TRUE independent of BK=FALSE) on own & assigned-scope orders,
 *        deny when BX=FALSE / CTV / read-only persona, isInvoiceAccountant(nv007) === false,
 *        and non-VAT restriction preserved on other Sales' orders
 *  TC02: OpsWorkspaceApp.canAccessFinanceSubTab('invoices', ...) for NV007 with BX vs legacy payActor without BX,
 *        plus OpsInvoiceView mounted as NV007 (+ Yêu cầu xuất VAT, edit/submit pending/returned, ZERO XUẤT VAT)
 *  TC03: OpsOrderDetailView mounted as NV007 — Yêu cầu xuất VAT button, inline VAT form with editable
 *        Số tiền yêu cầu xuất VAT (defaults to Tổng phải thu, validated > 0 and <= Tổng phải thu, submits requestedAmount),
 *        read-only lock on processing/issued, ZERO XUẤT VAT button
 *  TC04: OpsOrderDetailView mounted as Sales (canCreateEditOrder: true) — + Thêm dịch vụ visible & opens modal inline
 *        without page redirect, Email NCC (To/CC) directly visible (uncollapsed), per-room-line Số đêm calculation
 *        (2 nights + 1 night = 8.150.000đ) & preserved on save
 *  TC05: Policy Hygiene Gate — ZERO Unicode Emoji & ZERO External CDN across all 5 owned files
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
const tick = (ms = 55) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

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

const NV007_BX_ACTOR = {
  uid: 'uid_nv007',
  staffId: 'NV007',
  staffRole: 'accountant_payment',
  accountingSubrole: 'accountant_payment',
  isAccountant: true,
  isPaymentAccountant: true,
  email: 'ketoan.thanhtoan@timestravel.vn',
  rbacSource: 'phan_quyen_78col_a_bz',
  canRequestVatInvoice: true,
  canManageVatInvoice: false,
  canManagePaymentUnc: true,
  canCreateEditOrder: true,
  permissions: {
    col_BX: true,
    col_BK: false,
    col_BL: true,
    canRequestVatInvoice: true,
    canManageVatInvoice: false
  }
};

const SALES_ACTOR = {
  uid: 'uid_sales_01',
  staffId: 'NV012',
  staffRole: 'sales',
  isSales: true,
  email: 'sales12@timestravel.vn',
  rbacSource: 'phan_quyen_78col_a_bz',
  canCreateEditOrder: true,
  canRequestVatInvoice: true,
  canManageVatInvoice: false
};

const SAMPLE_SUPPLIERS = [
  {
    supplierCode: 'KS0088',
    facilityId: 'fac_furama',
    name: 'FURAMA RESORT 5*',
    serviceType: 'hotel',
    region: 'Đà Nẵng',
    bookingEmail: 'res@furamavietnam.com',
    supplierCc: ['sales.cc@furamavietnam.com'],
    emailVerifiedStatus: 'Đã xác minh',
    roomTypes: ['Garden Superior', 'Lagoon Deluxe']
  }
];

const SAMPLE_CUSTOMERS = [
  {
    customerId: 'cus_v58_01',
    profileCode: 'K0058',
    customerType: 'RETAIL',
    name: 'Nguyễn Minh Anh',
    phone: '0905111222',
    email: 'minhanh@example.vn'
  }
];

function makeOrder(overrides = {}) {
  return {
    orderCode: 'TIMESBK5801',
    orderName: 'FURAMA RESORT 5*',
    status: 'unpaid',
    pricingStatus: 'COMPLETE',
    bookingDate: '2026-12-30',
    createdAt: '2026-12-30T02:00:00.000Z',
    customerType: 'RETAIL',
    customerId: 'cus_v58_01',
    retailCustomerId: 'cus_v58_01',
    retailCustomerName: 'Nguyễn Minh Anh',
    retailProfileCode: 'K0058',
    guestRepName: 'Nguyễn Minh Anh',
    guestPhone: '0905111222',
    salesUid: 'uid_sales_01',
    salesStaffId: 'NV012',
    salesEmail: 'sales12@timestravel.vn',
    salesName: 'Sales 12',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    totalReceivable: 8150000,
    actualReceived: 0,
    totalPayable: 6200000,
    actualPaid: 0,
    accountingNote: '',
    isLocked: false,
    ...overrides
  };
}

function makeMultiNightHotelItems() {
  return [{
    itemId: 'item_furama_01',
    serviceType: 'hotel',
    supplierCode: 'KS0088',
    supplierName: 'FURAMA RESORT 5*',
    supplierCodeRef: 'FUR-5801',
    supplierCodes: ['FUR-5801'],
    verifiedSupplierEmail: 'res@furamavietnam.com',
    supplierCc: ['sales.cc@furamavietnam.com'],
    bookingEmailOverride: '',
    bookingCcOverride: ['sales.cc@furamavietnam.com'],
    checkIn: '2027-02-01',
    checkOut: '2027-02-03',
    nights: 2,
    adults: 4,
    children: 0,
    infants: 0,
    roomsCount: 2,
    itemStatus: 'draft_unsent',
    roomLines: [
      {
        roomName: 'Garden Superior',
        qty: 1,
        nights: 2,
        bedType: 'Double',
        hasExtraBed: false,
        extraBed: false,
        unitSell: 2900000,
        unitNet: 2200000,
        netStatus: 'set'
      },
      {
        roomName: 'Lagoon Deluxe',
        qty: 1,
        nights: 1,
        bedType: 'Twin',
        hasExtraBed: false,
        extraBed: false,
        unitSell: 2350000,
        unitNet: 1800000,
        netStatus: 'set'
      }
    ],
    surcharges: [],
    uncFiles: []
  }];
}

// ============================================================================
// TC01: canActorRequestVat & isInvoiceAccountant RBAC Contract
// ============================================================================
test('v6.11.58 [TC01] canActorRequestVat allows NV007 (BX=TRUE, BK=FALSE) on own & assigned-scope orders, blocks BX=FALSE/CTV/read-only, keeps isInvoiceAccountant(nv007) strictly false', async () => {
  const inlineMod = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailInlineEditor.js');
  const invMod = await loadEsm('src', 'views', 'ops', 'OpsInvoiceView.js');

  const ownOrder = makeOrder({
    salesUid: 'uid_nv007',
    salesStaffId: 'NV007',
    salesEmail: 'ketoan.thanhtoan@timestravel.vn'
  });
  const assignedOtherOrder = makeOrder({
    salesUid: 'uid_sales_01',
    salesStaffId: 'NV012',
    salesEmail: 'sales12@timestravel.vn'
  });

  // NV007 with BX=TRUE, BK=FALSE can request VAT on BOTH own and assigned-scope orders
  assert.equal(inlineMod.canActorRequestVat(NV007_BX_ACTOR, ownOrder), true);
  assert.equal(inlineMod.canActorRequestVat(NV007_BX_ACTOR, assignedOtherOrder), true);

  // Also works when granted via permissions.col_BX === true
  const nv007PermOnly = {
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    isPaymentAccountant: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    permissions: { col_BX: true, col_BK: false }
  };
  assert.equal(inlineMod.canActorRequestVat(nv007PermOnly, assignedOtherOrder), true);

  // Non-VAT restriction on OTHER Sales' orders remains strictly intact
  assert.equal(inlineMod.canPaymentAccountantEditOwnOrder(NV007_BX_ACTOR, ownOrder), true);
  assert.equal(inlineMod.isPaymentAccountantRestrictedOnOrder(NV007_BX_ACTOR, ownOrder), false);
  assert.equal(inlineMod.canPaymentAccountantEditOwnOrder(NV007_BX_ACTOR, assignedOtherOrder), false);
  assert.equal(inlineMod.isPaymentAccountantRestrictedOnOrder(NV007_BX_ACTOR, assignedOtherOrder), true);

  // Denied when BX=FALSE
  const nv007NoBx = {
    ...NV007_BX_ACTOR,
    canRequestVatInvoice: false,
    permissions: { col_BX: false, col_BK: false, canRequestVatInvoice: false }
  };
  assert.equal(inlineMod.canActorRequestVat(nv007NoBx, ownOrder), false);
  assert.equal(inlineMod.canActorRequestVat(nv007NoBx, assignedOtherOrder), false);

  // Denied for CTV and read-only personas
  assert.equal(inlineMod.canActorRequestVat({ staffRole: 'ctv', isCtv: true, canRequestVatInvoice: true }, assignedOtherOrder), false);
  assert.equal(inlineMod.canActorRequestVat({ ...NV007_BX_ACTOR, isPersonaReadOnly: true }, assignedOtherOrder), false);

  // NV007 is NEVER treated as Tax/Issue Invoice Accountant
  assert.equal(invMod.isInvoiceAccountant(NV007_BX_ACTOR), false);
  assert.equal(invMod.isInvoiceAccountant(nv007PermOnly), false);
});

// ============================================================================
// TC02: OpsWorkspaceApp Finance SubTab & OpsInvoiceView for NV007
// ============================================================================
test('v6.11.58 [TC02] OpsWorkspaceApp.canAccessFinanceSubTab(invoices) grants NV007 with BX while legacy payActor stays false; OpsInvoiceView lets NV007 request/edit with ZERO XUẤT VAT', async () => {
  const wsMod = await loadEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const invMod = await loadEsm('src', 'views', 'ops', 'OpsInvoiceView.js');

  const legacyPayActor = {
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    isAccountant: true,
    isPaymentAccountant: true,
    email: 'nv007@timestravel.vn'
  };
  const nv007ColBxOnly = {
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    isAccountant: true,
    isPaymentAccountant: true,
    email: 'nv007@timestravel.vn',
    permissions: { col_BX: true, col_BK: false }
  };

  assert.equal(wsMod.canAccessFinanceSubTab('invoices', NV007_BX_ACTOR), true);
  assert.equal(wsMod.canAccessFinanceSubTab('invoices', nv007ColBxOnly), true);
  assert.equal(wsMod.canAccessFinanceSubTab('invoices', legacyPayActor), false);

  // Mount OpsInvoiceView as NV007 with a pending and a returned request
  const env = makeDomEnv(1366, 840);
  const submittedPayloads = [];
  const cleanup = await invMod.renderOpsInvoiceView(env.host, {
    doc: env.doc,
    actor: NV007_BX_ACTOR,
    client: {
      async listInvoiceRequests() {
        return {
          ok: true,
          requests: [
            {
              requestId: 'vat_req_58_1',
              orderCode: 'TIMESBK5801',
              status: 'returned',
              taxCode: '0401234567',
              companyName: 'Công ty TNHH Times Travel',
              companyAddress: 'Đà Nẵng',
              buyerEmail: 'vat@congty.vn',
              requestedInvoiceAmount: 8150000,
              totalReceivable: 8150000,
              lockVersion: 1
            }
          ],
          unrequestedCompanyOrders: []
        };
      },
      async listOrders() {
        return { ok: true, orders: [makeOrder()] };
      },
      async getOrderDetail() {
        return { ok: true, order: makeOrder(), items: makeMultiNightHotelItems() };
      },
      async requestInvoice(payload) {
        submittedPayloads.push(payload);
        return { ok: true, request: { ...payload, status: 'pending', lockVersion: 2 } };
      }
    },
    onToast: () => {}
  }, {});
  await tick(70);

  // Sees "+ Yêu cầu xuất VAT" button
  const addVatBtn = env.host.querySelector('[data-action="toggle-vat-request-form"]');
  assert.ok(addVatBtn, 'NV007 with BX=TRUE must see + Yêu cầu xuất VAT in OpsInvoiceView');
  assert.ok(addVatBtn.textContent.includes('Yêu cầu xuất VAT'));

  // ZERO XUẤT VAT / issue / accept / export-excel buttons for NV007
  assert.equal(env.host.querySelector('[data-action="issue-vat-invoice"]'), null, 'NV007 must NEVER see Xuất HĐ / XUẤT VAT');
  assert.equal(env.host.querySelector('[data-action="accept-vat-processing"]'), null, 'NV007 must NEVER see Tiếp nhận');
  assert.equal(env.host.querySelector('[data-action="export-vat-excel-2tabs"]'), null, 'NV007 must NEVER see Xuất Excel VAT');

  // Can open returned request to edit and submit
  const editReqBtn = env.host.querySelector('[data-action="edit-vat-request"]');
  assert.ok(editReqBtn, 'NV007 must be able to edit returned VAT request');
  editReqBtn.click();
  await tick(60);

  const formEl = env.host.querySelector('[data-vat-sales-form="true"] form');
  assert.ok(formEl, 'Clicking edit opens VAT request form');
  const submitBtn = formEl.querySelector('button[type="submit"]');
  assert.ok(submitBtn && submitBtn.disabled === false, 'Submit button must be enabled for returned request');

  cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC03: OpsOrderDetailView mounted as NV007 — Inline VAT Form & Lock States
// ============================================================================
test('v6.11.58 [TC03] OpsOrderDetailView as NV007: Yêu cầu xuất VAT inline form with editable requestedAmount, validation, submit payload, processing/issued lock, ZERO XUẤT VAT', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  const env = makeDomEnv(1366, 840);
  const vatCalls = [];
  const cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: NV007_BX_ACTOR,
    client: {
      async getOrderDetail() {
        return {
          ok: true,
          order: makeOrder({ totalReceivable: 8150000 }),
          items: makeMultiNightHotelItems(),
          uncAlerts: []
        };
      },
      async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; },
      async listInvoiceRequests() { return { ok: true, requests: [] }; },
      async requestInvoice(payload) {
        vatCalls.push(payload);
        return {
          ok: true,
          request: {
            requestId: 'vat_inline_58',
            status: 'pending',
            lockVersion: 1,
            requestedAmount: payload.requestedAmount,
            requestedInvoiceAmount: payload.requestedAmount
          }
        };
      }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK5801' });
  await tick(80);

  // 1. Sees Yêu cầu xuất VAT button (even on assigned-scope other Sales' order)
  const vatBtn = env.host.querySelector('[data-action="request-vat"]');
  assert.ok(vatBtn, 'NV007 (BX=TRUE) must see Yêu cầu xuất VAT button in Order Detail');
  assert.equal(vatBtn.textContent.trim(), 'Yêu cầu xuất VAT');
  assert.equal(env.host.querySelector('[data-action="issue-vat-invoice"]'), null, 'ZERO XUẤT VAT button in Order Detail');

  // 2. Opens inline VAT form with all required fields including Số tiền yêu cầu xuất VAT defaulted to Tổng phải thu
  vatBtn.click();
  await tick(60);

  const vatForm = env.host.querySelector('[data-inline-vat-form="true"]');
  assert.ok(vatForm, 'Inline VAT form must open on click');
  const mstInp = vatForm.querySelector('[data-vat-field="taxCode"]');
  const compInp = vatForm.querySelector('[data-vat-field="companyName"]');
  const addrInp = vatForm.querySelector('[data-vat-field="companyAddress"]');
  const emailInp = vatForm.querySelector('[data-vat-field="buyerEmail"]');
  const amtInp = vatForm.querySelector('[data-vat-field="requestedAmount"]');
  const noteInp = vatForm.querySelector('[data-vat-field="note"]');
  const submitBtn = vatForm.querySelector('[data-action="submit-inline-vat"]');

  assert.ok(mstInp && compInp && addrInp && emailInp && amtInp && noteInp && submitBtn);
  assert.equal(amtInp.readOnly, false, 'requestedAmount must be editable when not locked');
  assert.equal(amtInp.value, '8.150.000', 'requestedAmount must default to Tổng phải thu formatted with dots');

  // 3. Over-limit validation (> Tổng phải thu) shows inline warning and disables submit
  amtInp.value = '9000000';
  amtInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  const warnOver = vatForm.querySelector('[data-vat-amount-warning="exceeds"]');
  assert.ok(warnOver && warnOver.hidden === false, 'Warning must appear when requestedAmount > Tổng phải thu');
  assert.equal(submitBtn.disabled, true, 'Submit button must disable when requestedAmount > Tổng phải thu');

  // 4. Zero / invalid validation (<= 0) shows inline warning and disables submit
  amtInp.value = '0';
  amtInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  const warnZero = vatForm.querySelector('[data-vat-amount-warning="invalid"]');
  assert.ok(warnZero && warnZero.hidden === false, 'Warning must appear when requestedAmount <= 0');
  assert.equal(submitBtn.disabled, true);

  // 5. Valid edited requestedAmount (5.000.000đ) submits cleanly to requestInvoice
  mstInp.value = '0401999888';
  mstInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  compInp.value = 'Công ty CP Du Lịch Biển Xanh';
  compInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  addrInp.value = '123 Võ Nguyên Giáp, Đà Nẵng';
  addrInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  emailInp.value = 'hoadon@bienxanh.vn';
  emailInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  amtInp.value = '5000000';
  amtInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  assert.equal(amtInp.value, '5.000.000', 'requestedAmount formats with VND dots');
  assert.equal(submitBtn.disabled, false);

  noteInp.value = 'Xuất phần khách sạn trước';
  noteInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  submitBtn.click();
  await tick(70);

  assert.equal(vatCalls.length, 1, 'requestInvoice must be called once');
  assert.equal(vatCalls[0].orderCode, 'TIMESBK5801');
  assert.equal(vatCalls[0].taxCode, '0401999888');
  assert.equal(vatCalls[0].requestedAmount, 5000000);
  assert.equal(vatCalls[0].requestedInvoiceAmount, 5000000);

  cleanup();
  await env.win.happyDOM.close();

  // 6. Locked read-only state for both 'processing' and 'issued'
  for (const lockedStatus of ['processing', 'issued']) {
    const envLock = makeDomEnv(1366, 840);
    const cleanLock = renderOpsOrderDetailView(envLock.host, {
      doc: envLock.doc,
      actor: NV007_BX_ACTOR,
      client: {
        async getOrderDetail() {
          return {
            ok: true,
            order: makeOrder({ invoiceStatus: lockedStatus, vatStatus: lockedStatus }),
            items: makeMultiNightHotelItems(),
            vatRequest: {
              requestId: `vat_${lockedStatus}`,
              status: lockedStatus,
              taxCode: '0401999888',
              companyName: 'Công ty CP Du Lịch Biển Xanh',
              companyAddress: '123 Võ Nguyên Giáp',
              buyerEmail: 'hoadon@bienxanh.vn',
              requestedAmount: 5000000,
              invoiceNumber: lockedStatus === 'issued' ? '0000123' : ''
            },
            uncAlerts: []
          };
        },
        async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
        async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
        async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
        async listVouchers() { return { ok: true, vouchers: [] }; }
      },
      navigate: () => {},
      onToast: () => {}
    }, { orderCode: 'TIMESBK5801' });
    await tick(70);

    const lockedVatBtn = envLock.host.querySelector('[data-action="request-vat"]');
    assert.ok(lockedVatBtn);
    lockedVatBtn.click();
    await tick(40);

    const formBox = envLock.host.querySelector('[data-inline-vat-form="true"]');
    assert.ok(formBox, `${lockedStatus}: inline VAT form opens in read-only mode`);
    const statusBanner = formBox.querySelector('[data-inline-vat-status]');
    assert.ok(statusBanner.textContent.includes('Chỉ xem — đã khóa chỉnh sửa'), `${lockedStatus}: must show read-only banner`);
    assert.equal(formBox.querySelector('[data-action="submit-inline-vat"]'), null, `${lockedStatus}: submit button must be hidden`);
    assert.equal(envLock.host.querySelector('[data-action="issue-vat-invoice"]'), null, `${lockedStatus}: ZERO XUẤT VAT button`);

    for (const inp of formBox.querySelectorAll('[data-vat-field]')) {
      assert.equal(inp.readOnly, true, `${lockedStatus}: input ${inp.getAttribute('data-vat-field')} must be readOnly`);
    }
    assert.equal(formBox.querySelector('[data-vat-field="requestedAmount"]').value, '5.000.000');

    cleanLock();
    await envLock.win.happyDOM.close();
  }
});

// ============================================================================
// TC04: Sales OrderDetailView — + Thêm dịch vụ, Uncollapsed Email To/CC, Per-room-line Nights
// ============================================================================
test('v6.11.58 [TC04] OpsOrderDetailView as Sales: + Thêm dịch vụ inline modal (0 redirect), uncollapsed Email NCC To/CC, per-room-line Số đêm (2 + 1 = 8.150.000đ) preserved on save', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  const env = makeDomEnv(1366, 840);
  let navigateCalls = 0;
  const savedItemPayloads = [];
  const savedHeaderPayloads = [];

  const cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: SALES_ACTOR,
    client: {
      async getOrderDetail() {
        return {
          ok: true,
          order: makeOrder({ totalReceivable: 8150000 }),
          items: makeMultiNightHotelItems(),
          uncAlerts: []
        };
      },
      async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; },
      async updateOrderHeader(code, patch) {
        savedHeaderPayloads.push({ code, patch });
        return { ok: true, order: { ...makeOrder(), ...patch } };
      },
      async upsertOrderItem(code, payload) {
        savedItemPayloads.push({ code, payload: JSON.parse(JSON.stringify(payload)) });
        return { ok: true, item: payload };
      }
    },
    navigate: () => { navigateCalls += 1; },
    onToast: () => {}
  }, { orderCode: 'TIMESBK5801' });
  await tick(80);

  // 1. "+ Thêm dịch vụ" button is visible for Sales on unlocked order & opens modal inline (ZERO navigation away)
  const addSvcBtn = env.host.querySelector('[data-action="add-service"]');
  assert.ok(addSvcBtn, 'Sales with canCreateEditOrder must see + Thêm dịch vụ on unlocked order');
  assert.equal(addSvcBtn.textContent.trim(), '+ Thêm dịch vụ');
  addSvcBtn.click();
  await tick(30);
  assert.equal(navigateCalls, 0, 'Clicking + Thêm dịch vụ must NOT navigate away');
  const modalEl = env.doc.querySelector('.ops-modal-title');
  assert.ok(modalEl && modalEl.textContent.includes('Thêm dịch vụ'), 'Add Service modal must open directly on current screen');
  env.doc.querySelector('.ops-modal-close').click();
  await tick(20);

  // 2. Email NCC (To & CC) is directly visible (uncollapsed <details open>) without clicking expand
  const emailDetails = env.host.querySelector('details[data-item-email-collapse="item_furama_01"]');
  assert.ok(emailDetails, 'Email NCC section must exist');
  assert.equal(emailDetails.open, true, 'Email NCC (To / CC) must be OPEN by default (uncollapsed)');
  const toInp = emailDetails.querySelector('[data-field="bookingEmailTo"]');
  const ccInp = emailDetails.querySelector('[data-field="bookingEmailCc"]');
  assert.ok(toInp && ccInp, 'Both To and CC inputs must be directly visible');
  assert.equal(toInp.value, 'res@furamavietnam.com');
  assert.equal(ccInp.value, 'sales.cc@furamavietnam.com');

  // 3. Per-room-line Số đêm calculation: 1 × 2 nights × 2.900.000 + 1 × 1 night × 2.350.000 = 8.150.000đ
  const lineNightsInputs = Array.from(env.host.querySelectorAll('[data-field="lineNights"][data-room-line-nights="true"]'));
  assert.equal(lineNightsInputs.length, 2, 'Both hotel room lines must expose editable per-line Số đêm');
  assert.equal(lineNightsInputs[0].value, '2');
  assert.equal(lineNightsInputs[1].value, '1');

  const subtotalVal = env.host.querySelector('[data-item-subtotal-value="item_furama_01"]');
  assert.equal(subtotalVal.textContent.trim(), '8.150.000đ', 'Subtotal must compute 2*2.900.000 + 1*2.350.000 = 8.150.000đ');
  const subtotalFormula = env.host.querySelector('[data-item-subtotal-formula="item_furama_01"]');
  assert.ok(subtotalFormula.textContent.includes('3 đêm phòng'), 'Subtotal formula must reflect 3 room-nights');

  const totalNetEl = env.host.querySelector('[data-m01-fin-val="total_net"]');
  assert.equal(totalNetEl.textContent.trim(), '6.200.000đ', 'Total NET must compute 2*2.200.000 + 1*1.800.000 = 6.200.000đ');
  const profitEl = env.host.querySelector('[data-m01-fin-val="order_profit"]');
  assert.equal(profitEl.textContent.trim(), '1.950.000đ', 'Profit must compute 8.150.000 - 6.200.000 = 1.950.000đ');

  // 4. Editing line #2 nights from 1 -> 2 updates totals live (8.150.000 + 2.350.000 = 10.500.000đ), then reverting back to 1 and saving preserves [2, 1]
  lineNightsInputs[1].value = '2';
  lineNightsInputs[1].dispatchEvent(new env.win.Event('input', { bubbles: true }));
  assert.equal(subtotalVal.textContent.trim(), '10.500.000đ');
  assert.equal(totalNetEl.textContent.trim(), '8.000.000đ');

  lineNightsInputs[1].value = '1';
  lineNightsInputs[1].dispatchEvent(new env.win.Event('input', { bubbles: true }));
  assert.equal(subtotalVal.textContent.trim(), '8.150.000đ');

  const saveBtn = env.host.querySelector('[data-action="save-order-changes"]');
  assert.ok(saveBtn);
  saveBtn.click();
  await tick(80);

  assert.equal(savedItemPayloads.length, 1, 'Saving order persists modified service item');
  assert.equal(savedItemPayloads[0].payload.roomLines[0].nights, 2, 'roomLines[0].nights must stay 2 on save');
  assert.equal(savedItemPayloads[0].payload.roomLines[1].nights, 1, 'roomLines[1].nights must stay 1 on save');
  assert.equal(savedItemPayloads[0].payload.sellingAmount, 8150000);
  assert.equal(savedItemPayloads[0].payload.netAmount, 6200000);

  cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC05: Zero Emoji & Zero External CDN across all 5 owned files
// ============================================================================
test('v6.11.58 [TC05] Static Hygiene: ZERO Unicode Emoji and ZERO External CDN across all 5 owned files', () => {
  const ownedFiles = [
    ['src', 'views', 'ops', 'OpsOrderDetailInlineEditor.js'],
    ['src', 'views', 'ops', 'OpsOrderDetailView.js'],
    ['src', 'views', 'ops', 'OpsInvoiceView.js'],
    ['src', 'views', 'ops', 'OpsWorkspaceApp.js'],
    ['tests', 'v61158_nv007_vat_and_add_service_ui.test.cjs']
  ];
  for (const rel of ownedFiles) {
    const src = fs.readFileSync(path.join(ROOT, ...rel), 'utf8');
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero Unicode Emoji violated in ${rel.join('/')}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Zero External CDN violated in ${rel.join('/')}`);
  }
});
