'use strict';

/**
 * Times Travel CTV v6.11.34 (Thẻ 31 Batch 2/2 — Worker w2-order-detail-vat-ui)
 * Comprehensive verification suite covering:
 *   TC01: OpsOrderDetailInlineEditor 60 FPS local DOM updates, Desktop/Mobile (IMG_01/IMG_02), Chờ NET when any service misses NET, inline Customer/Service edit
 *   TC02: OpsOrderDetailInlineEditor M04.2 create_from_ctv_request (4 actions disabled before Save -> unlocked after saveBookingFromCtvRequest, 0 auto-email) & 409 ORDER_LOCKED / VAT_LOCKED_PROCESSING / VAT_STALE_VERSION readOnly preservation
 *   TC03: OpsOrderDetailView M01 [1.3] 6 rows (Sales/Manager/CEO) vs 8 rows (Founder/KTTH/KTTT), Sales propose_payment_due_date, M01 [1.4] Ghi chú cho kế toán readOnly rules, Mobile sticky bar
 *   TC04: OpsOrderDetailView M03 inline VAT form under Hóa đơn VAT (BX gated, 4-state lock/unlock, 0 issue button for Sales) & OpsInvoiceView 4 states + explicit Tiếp nhận / Mở xử lý & Trả lại yêu cầu (browsing never auto-locks)
 *   TC05: M07 Zero hardcoded NV007 (own order vs other Sales' order in Detail & List) + OpsOrderListView accounting note SVG icon & tooltip + Manager canSeeActualPaid=false
 *   TC06: Hygiene (0 Unicode Emoji, 0 External CDN, 0 hardcoded NV007 staffId checks) & OPS_INLINE_EDITOR_CONTRACT parity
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
  'src/views/ops/OpsOrderDetailInlineEditor.js',
  'src/views/ops/OpsOrderDetailView.js',
  'src/views/ops/OpsOrderListView.js',
  'src/views/ops/OpsInvoiceView.js',
  'tests/v61134_t31_b2_order_detail_vat_ui.test.cjs'
];

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

function makeDomEnv(width = 1366, height = 800) {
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

// ============================================================================
// TC01: OpsOrderDetailInlineEditor — 60 FPS, Chờ NET, Desktop/Mobile, Inline Edit
// ============================================================================

test('v6.11.34 [TC01] OpsOrderDetailInlineEditor: 60 FPS local DOM updates, Chờ NET when 1 of 2 services misses NET, inline edit, Desktop vs Mobile', async () => {
  const { mountOpsOrderDetailInlineEditor } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailInlineEditor.js');
  const env = makeDomEnv(1366, 800);

  const editor = mountOpsOrderDetailInlineEditor(env.host, {
    doc: env.doc,
    mode: 'edit_existing',
    isMobile: false,
    actor: { uid: 'u_sales1', email: 'sales1@timestravel.vn', name: 'Sales Mẫu', staffRole: 'sales', canRequestVatInvoice: true },
    order: {
      orderCode: 'TIMESBK2626',
      status: 'unpaid',
      bookingDate: '2026-12-27',
      guestRepName: 'Nguyễn Văn A',
      guestPhone: '0901234567',
      customerType: 'RETAIL',
      branch: 'Đà Nẵng',
      salesName: 'Sales mẫu',
      salesEmail: 'sales1@timestravel.vn',
      actualReceived: 0,
      accountingNote: 'Khách chuyển khoản trước 15h'
    },
    items: [
      {
        itemId: 'i1',
        serviceType: 'hotel',
        supplierName: 'Wyndham Hoi An Royal Beachfront Resort & Spa',
        checkIn: '2026-12-30',
        checkOut: '2027-01-01',
        nights: 2,
        roomsCount: 1,
        roomTypeName: 'Superior Room King/Twin',
        bedType: 'Double',
        sellPricePerNight: 1900000,
        netPricePerNight: 1500000,
        netAmount: 3000000
      },
      {
        itemId: 'i2',
        serviceType: 'hotel',
        supplierName: 'Shilla Monogram Đà Nẵng',
        checkIn: '2027-01-01',
        checkOut: '2027-01-02',
        nights: 1,
        roomsCount: 1,
        roomTypeName: 'Deluxe Ocean',
        bedType: 'Twin',
        sellPricePerNight: 2500000,
        netPricePerNight: null,
        netAmount: null
      }
    ],
    client: {},
    onSaved: () => {},
    onCancel: () => {}
  });

  // Order code on top, hotel name inside service card
  assert.equal(env.host.querySelector('[data-m01-order-code="TIMESBK2626"]').textContent, 'TIMESBK2626');
  const hNameEl = env.host.querySelector('[data-service-hotel-name="i1"]');
  assert.equal(String(hNameEl.value ?? hNameEl.textContent ?? '').trim(), 'Wyndham Hoi An Royal Beachfront Resort & Spa');

  // M01 [1.2]: Service 2 missing NET -> ALL 3 show "Chờ NET" (NEVER 0 profit!)
  assert.equal(env.host.querySelector('[data-fin-value="total_net"]').textContent, 'Chờ NET');
  assert.equal(env.host.querySelector('[data-fin-value="total_payable"]').textContent, 'Chờ NET');
  assert.equal(env.host.querySelector('[data-fin-value="order_profit"]').textContent, 'Chờ NET');

  // Sales sees 6 rows (NO actual_paid / remaining_payable)
  assert.equal(env.host.querySelector('[data-fin-row="actual_paid"]'), null);
  assert.equal(env.host.querySelector('[data-fin-row="remaining_payable"]'), null);

  // 60 FPS local DOM update check: typing into CODE, Giá bán/đêm, NET/đêm MUST NOT re-create input DOM nodes!
  const codeInp1 = env.host.querySelector('[data-inline-field="supplierCodeRef"][data-item-id="i1"]');
  const sellInp1 = env.host.querySelector('[data-inline-field="sellPricePerNight"][data-item-id="i1"]');
  const netInp2 = env.host.querySelector('[data-inline-field="netPricePerNight"][data-item-id="i2"]');

  codeInp1.value = 'CONF-8899';
  codeInp1.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  sellInp1.value = '2000000';
  sellInp1.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  netInp2.value = '2000000';
  netInp2.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  // Verify exact same DOM input references survived (0 full re-render on keystroke)
  assert.equal(env.host.querySelector('[data-inline-field="supplierCodeRef"][data-item-id="i1"]'), codeInp1);
  assert.equal(env.host.querySelector('[data-inline-field="sellPricePerNight"][data-item-id="i1"]'), sellInp1);
  assert.equal(env.host.querySelector('[data-inline-field="netPricePerNight"][data-item-id="i2"]'), netInp2);

  // Totals updated immediately: Sell = 2M*2 + 2.5M*1 = 6.5M; NET = 1.5M*2 + 2M*1 = 5M; Profit = 1.5M
  assert.equal(env.host.querySelector('[data-fin-value="total_receivable"]').textContent, '6.500.000đ');
  assert.equal(env.host.querySelector('[data-fin-value="total_net"]').textContent, '5.000.000đ');
  assert.equal(env.host.querySelector('[data-fin-value="total_payable"]').textContent, '5.000.000đ');
  assert.equal(env.host.querySelector('[data-fin-value="order_profit"]').textContent, '1.500.000đ');

  // v6.11.53 Point #3: Customer & Service fields are directly editable inline without Chỉnh sửa toggle buttons
  assert.equal(env.host.querySelector('[data-action="toggle-edit-customer"]'), null);
  assert.equal(env.host.querySelector('[data-action="toggle-edit-service"]'), null);
  assert.ok(env.host.querySelector('[data-customer-field="guestRepName"]'), 'Customer fields must be directly editable inline inputs');
  assert.ok(env.host.querySelector('[data-customer-field="guestPhone"]'));
  assert.ok(env.host.querySelector('[data-service-field="supplierName"][data-item-id="i1"]'));
  assert.ok(env.host.querySelector('[data-service-field="roomTypeName"][data-item-id="i1"]'));

  assert.equal(editor.getDirtyState().dirty, true);
  editor.destroy();

  // Mobile layout check (IMG_02): sticky bottom bar + status pill in Finance card + no duplicate Còn phải thu inside card
  const envMob = makeDomEnv(390, 844);
  const mobEd = mountOpsOrderDetailInlineEditor(envMob.host, {
    doc: envMob.doc,
    mode: 'edit_existing',
    isMobile: true,
    actor: { uid: 'u_sales1', email: 'sales1@timestravel.vn', staffRole: 'sales' },
    order: { orderCode: 'TIMESBK2626', status: 'unpaid', totalReceivable: 3800000, actualReceived: 0 },
    items: [{ itemId: 'i1', serviceType: 'hotel', supplierName: 'Wyndham', nights: 2, roomsCount: 1, sellPricePerNight: 1900000, netPricePerNight: null }],
    client: {},
    onSaved: () => {},
    onCancel: () => {}
  });
  const finCardMob = envMob.host.querySelector('[data-m01-finance-card="true"]');
  assert.ok(finCardMob.querySelector('[data-m01-status-pill="mobile-finance-card"]'), 'Mobile status pill must be inside Finance card header');
  assert.equal(finCardMob.querySelector('[data-fin-row="remaining_receivable"]'), null, 'Mobile must NOT duplicate Còn phải thu inside Finance card');
  const stickyBar = envMob.host.querySelector('[data-m01-mobile-sticky-bar="true"]');
  assert.ok(stickyBar, 'Mobile sticky bottom bar must render');
  assert.equal(stickyBar.querySelector('[data-fin-value="remaining_receivable"]').textContent, '3.800.000đ');
  assert.ok(stickyBar.querySelector('[data-action="create-qr"]'));
  assert.ok(stickyBar.querySelector('[data-action="save-inline-order"]'));
  mobEd.destroy();

  await env.win.happyDOM.close();
  await envMob.win.happyDOM.close();
});

// ============================================================================
// TC02: M04.2 create_from_ctv_request + 409 ORDER_LOCKED / VAT_LOCKED_PROCESSING preservation
// ============================================================================

test('v6.11.34 [TC02] M04.2 create_from_ctv_request disables 4 actions before Save, unlocks after TIMESBK (0 auto-email), and 409 keeps typed text readOnly', async () => {
  const { mountOpsOrderDetailInlineEditor } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailInlineEditor.js');
  const env = makeDomEnv(1366, 800);

  let saveFromCtvCalls = 0;
  let emailSentCalls = 0;
  let savedCallbackPayload = null;
  let forceNextOrderLock409 = false;
  let forceNextVat409Code = '';

  const mockClient = {
    async saveBookingFromCtvRequest(reqId, draft) {
      saveFromCtvCalls += 1;
      assert.equal(reqId, 'GIA0001');
      assert.ok(Array.isArray(draft.items) && draft.items.length === 1);
      return {
        ok: true,
        orderCode: 'TIMESBK9901',
        order: { ...draft, orderCode: 'TIMESBK9901' },
        items: draft.items
      };
    },
    async updateOrderHeader() {
      if (forceNextOrderLock409) {
        throw Object.assign(new Error('Đơn hàng đã bị khóa sổ.'), { status: 409, code: 'ORDER_LOCKED' });
      }
      return { ok: true };
    },
    async upsertOrderItem() {
      return { ok: true };
    },
    async requestVatInvoice() {
      if (forceNextVat409Code) {
        throw Object.assign(new Error('Kế toán thuế đã tiếp nhận xử lý VAT.'), { status: 409, code: forceNextVat409Code });
      }
      return { ok: true, request: { status: 'pending', lockVersion: 1 } };
    }
  };

  const ed = mountOpsOrderDetailInlineEditor(env.host, {
    doc: env.doc,
    mode: 'create_from_ctv_request',
    isMobile: false,
    actor: { uid: 'u_s1', email: 'sales1@timestravel.vn', name: 'Sales 1', staffRole: 'sales', canRequestVatInvoice: true },
    order: {},
    ctvRequest: {
      requestId: 'GIA0001',
      shortCode: 'GIA0001',
      ctvName: 'Kiều Giang',
      hotelName: 'Hoi An Marriott Resort & Spa',
      checkIn: '2027-01-08',
      checkOut: '2027-01-10',
      roomsCount: 1,
      roomTypeName: 'Deluxe Ocean',
      sellPricePerNight: 2400000
    },
    client: mockClient,
    onSaved: (res) => { savedCallbackPayload = res; },
    onCancel: () => {},
    onSendSupplier: () => { emailSentCalls += 1; },
    onSendCustomer: () => { emailSentCalls += 1; }
  });

  // Before Save: all 4 actions requiring TIMESBK are disabled
  for (const act of ['email_supplier', 'email_customer', 'qr', 'vat']) {
    const btn = env.host.querySelector(`[data-requires-order-code="${act}"]`);
    assert.ok(btn, `Action ${act} must exist`);
    assert.equal(btn.disabled, true, `Action ${act} MUST be disabled before TIMESBK save`);
  }

  // Click Lưu đơn -> receives TIMESBK9901 -> unlocks 4 buttons, NEVER auto-sends email!
  env.host.querySelector('[data-action="save-inline-order"]').click();
  await tick(40);

  assert.equal(saveFromCtvCalls, 1);
  assert.equal(emailSentCalls, 0, 'Saving from CTV request MUST NOT auto-send any email');
  assert.equal(savedCallbackPayload?.orderCode, 'TIMESBK9901');
  assert.equal(env.host.querySelector('[data-m01-order-code="TIMESBK9901"]').textContent, 'TIMESBK9901');

  for (const act of ['email_supplier', 'email_customer', 'qr', 'vat']) {
    const btn = env.host.querySelector(`[data-requires-order-code="${act}"]`);
    assert.equal(btn.disabled, false, `Action ${act} MUST unlock after receiving TIMESBK`);
  }

  // Test 409 VAT_LOCKED_PROCESSING: preserves typed VAT text, sets readOnly=true, shows conflict banner with Copy & Reload
  env.host.querySelector('[data-action="toggle-inline-vat"]').click();
  const mstInp = env.host.querySelector('[data-vat-field="taxCode"]');
  const compInp = env.host.querySelector('[data-vat-field="companyName"]');
  mstInp.value = '0109876554';
  mstInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  compInp.value = 'CÔNG TY GIỮ NGUYÊN CHỮ';
  compInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  forceNextVat409Code = 'VAT_LOCKED_PROCESSING';
  env.host.querySelector('[data-action="submit-inline-vat"]').click();
  await tick(40);

  assert.ok(env.host.querySelector('[data-conflict-banner="VAT_LOCKED_PROCESSING"]'));
  assert.equal(compInp.value, 'CÔNG TY GIỮ NGUYÊN CHỮ', '409 VAT conflict MUST NOT clear typed text');
  assert.equal(compInp.readOnly, true, '409 VAT conflict MUST set inputs to readOnly = true');
  assert.ok(env.host.querySelector('[data-action="copy-unsaved-draft"]'));
  assert.ok(env.host.querySelector('[data-action="reload-latest"]'));

  // Test 409 ORDER_LOCKED: preserves accountingNote & CODE text, sets readOnly=true, shows conflict banner
  const noteTa = env.host.querySelector('[data-field="accountingNote"]');
  noteTa.value = 'Ghi chú quan trọng không được mất khi 409';
  noteTa.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  forceNextOrderLock409 = true;
  env.host.querySelector('[data-action="save-inline-order"]').click();
  await tick(40);

  assert.ok(env.host.querySelector('[data-conflict-banner="ORDER_LOCKED"]'));
  assert.equal(noteTa.value, 'Ghi chú quan trọng không được mất khi 409', '409 ORDER_LOCKED MUST NOT reset form');
  assert.equal(noteTa.readOnly, true, '409 ORDER_LOCKED MUST switch inputs to readOnly = true');

  ed.destroy();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC03: OpsOrderDetailView — M01 [1.3] 6 vs 8 rows, [1.4] Accounting Note, Mobile sticky bar
// ============================================================================

test('v6.11.34 [TC03] OpsOrderDetailView: 6 rows (Sales/Manager/CEO) vs 8 rows (Founder/KTTH/KTTT), Ghi chú kế toán readOnly rules, Mobile sticky bar', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  const makeMockClient = (orderOverrides = {}) => {
    let proposedCalls = 0;
    return {
      getProposedCalls: () => proposedCalls,
      async getOrderDetail() {
        return {
          ok: true,
          order: {
            orderCode: 'TIMESBK3101',
            orderName: 'Wyndham Hoi An',
            status: 'confirmed',
            bookingDate: '2026-12-27',
            guestRepName: 'Nguyễn Văn A',
            guestPhone: '0901234567',
            salesEmail: 'sales1@timestravel.vn',
            salesName: 'Sales 1',
            totalReceivable: 10000000,
            actualReceived: 4000000,
            totalPayable: 8000000,
            actualPaid: 2000000,
            accountingNote: 'Lưu ý chia 2 đợt chi NCC',
            hasAccountingNote: true,
            ...orderOverrides
          },
          items: [{
            itemId: 'TIMESBK3101_i1',
            serviceType: 'hotel',
            supplierName: 'Wyndham Hoi An',
            checkIn: '2027-01-10',
            checkOut: '2027-01-12',
            nights: 2,
            roomLines: [{ roomName: 'Superior', qty: 1, nights: 2, unitNet: 4000000, netStatus: 'entered' }]
          }],
          uncAlerts: [],
          paymentSchedules: [],
          creditOffsetProposals: []
        };
      },
      async listSuppliers() { return { ok: true, suppliers: [] }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; },
      async listInvoiceRequests() { return { ok: true, requests: [] }; },
      async _request(url, init) {
        if (url === '/api/ops-orders' && init?.body?.action === 'propose_payment_due_date') {
          proposedCalls += 1;
          return { ok: true, proposedPaymentDueDate: init.body.proposedPaymentDueDate };
        }
        return { ok: true };
      }
    };
  };

  // 3a. Sales, Quản lý Sales (isManager), and CEO all see 6 rows (NO actual_paid / remaining_payable)
  const roles6 = [
    { label: 'Sales', actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, canRequestVatInvoice: true } },
    { label: 'Quản lý Sales', actor: { email: 'mgr@timestravel.vn', staffRole: 'manager', isManager: true } },
    { label: 'CEO', actor: { email: 'ceo@timestravel.vn', staffId: 'NV002', staffRole: 'ceo', isCeo: true, isManager: true } }
  ];
  for (const r of roles6) {
    const env = makeDomEnv(1366, 800);
    const client = makeMockClient();
    const cleanup = renderOpsOrderDetailView(env.host, {
      doc: env.doc,
      actor: r.actor,
      client,
      navigate: () => {},
      onToast: () => {}
    }, { orderCode: 'TIMESBK3101' });
    await tick(60);

    const finCard = env.host.querySelector('[data-m01-finance-card="true"]');
    assert.ok(finCard, `${r.label} must render M01 Finance card`);
    assert.equal(finCard.querySelector('[data-m01-fin-row="actual_paid"]'), null, `${r.label} MUST NOT see Đã chi (thực chi)`);
    assert.equal(finCard.querySelector('[data-m01-fin-row="remaining_payable"]'), null, `${r.label} MUST NOT see Còn phải chi`);
    assert.ok(finCard.querySelector('[data-m01-fin-row="total_receivable"]'));
    assert.ok(finCard.querySelector('[data-m01-fin-row="total_net"]'));
    assert.ok(finCard.querySelector('[data-m01-fin-row="total_payable"]'));
    assert.ok(finCard.querySelector('[data-m01-fin-row="order_profit"]'));

    if (r.label === 'Sales') {
      // Sales can edit Ghi chú cho kế toán when unlocked
      const noteTa = env.host.querySelector('[data-field="accountingNote"]');
      assert.equal(noteTa.readOnly, false, 'Sales can edit accountingNote on unlocked order');
      // Sales can propose supplier payment due date (NO disbursement approval)
      finCard.querySelector('[data-action="toggle-supplier-payment"]').click();
      await tick(20);
      const dueInp = env.host.querySelector('[data-field="proposedPaymentDueDate"]');
      assert.ok(dueInp, 'Sales sees propose payment due date input');
      assert.equal(env.host.querySelector('[data-action="side-open-vouchers"]'), null, 'Sales must NOT see PC disbursement button');
      dueInp.value = '2027-01-08';
      dueInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
      env.host.querySelector('[data-action="submit-propose-due-date"]').click();
      await tick(30);
      assert.equal(client.getProposedCalls(), 1);
    }

    cleanup();
    await env.win.happyDOM.close();
  }

  // 3b. Founder, KTTH, KTTT see 8 rows (INCLUDING actual_paid & remaining_payable) + KTTH accountingNote is readOnly
  const roles8 = [
    { label: 'Founder', actor: { email: 'founder@timestravel.vn', isSuperAdmin: true }, noteReadOnly: false },
    { label: 'KTTH', actor: { email: 'ktth@timestravel.vn', staffRole: 'accountant_general', isGeneralAccountant: true, canCreatePaymentVoucher: true }, noteReadOnly: true },
    { label: 'KTTT', actor: { email: 'kttt@timestravel.vn', staffRole: 'accountant_payment', isPaymentAccountant: true, canManagePaymentUnc: true }, noteReadOnly: true }
  ];
  for (const r of roles8) {
    const env = makeDomEnv(1366, 800);
    const cleanup = renderOpsOrderDetailView(env.host, {
      doc: env.doc,
      actor: r.actor,
      client: makeMockClient(),
      navigate: () => {},
      onToast: () => {}
    }, { orderCode: 'TIMESBK3101' });
    await tick(60);

    const finCard = env.host.querySelector('[data-m01-finance-card="true"]');
    assert.ok(finCard.querySelector('[data-m01-fin-row="actual_paid"]'), `${r.label} MUST see Đã chi (thực chi)`);
    assert.ok(finCard.querySelector('[data-m01-fin-row="remaining_payable"]'), `${r.label} MUST see Còn phải chi`);
    const noteTa = env.host.querySelector('[data-field="accountingNote"]');
    assert.equal(noteTa.readOnly, r.noteReadOnly, `${r.label} accountingNote readOnly must be ${r.noteReadOnly}`);
    cleanup();
    await env.win.happyDOM.close();
  }

  // 3c. Locked order makes Sales accountingNote readOnly + Mobile viewport renders sticky bottom bar without duplicating Còn phải thu
  const envMob = makeDomEnv(390, 844);
  const cleanupMob = renderOpsOrderDetailView(envMob.host, {
    doc: envMob.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    client: makeMockClient({ isLocked: true }),
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3101' });
  await tick(60);
  assert.equal(envMob.host.querySelector('[data-field="accountingNote"]').readOnly, true, 'Locked order MUST make accountingNote readOnly');
  const mobFin = envMob.host.querySelector('[data-m01-finance-card="true"]');
  assert.ok(mobFin.querySelector('[data-m01-status-pill="mobile-finance-card"]'));
  assert.equal(envMob.host.querySelectorAll('[data-m01-fin-row="remaining_receivable"]').length, 1, 'Mobile order detail must NOT duplicate Còn phải thu');
  assert.ok(mobFin.querySelector('[data-m01-fin-row="remaining_receivable"]'), 'Mobile Tổng đơn card renders single Còn phải thu');
  assert.ok(envMob.host.querySelector('[data-m01-mobile-sticky-bar="true"]'));
  cleanupMob();
  await envMob.win.happyDOM.close();
});

// ============================================================================
// TC04: M03 Inline VAT under Hóa đơn VAT + OpsInvoiceView 4-state workflow
// ============================================================================

test('v6.11.34 [TC04] M03: OpsOrderDetailView inline VAT form (BX gated, readOnly when processing/issued, unlocked when returned) & OpsInvoiceView 4 states (no auto-lock on browse)', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const { renderOpsInvoiceView } = await loadEsm('src', 'views', 'ops', 'OpsInvoiceView.js');

  // 4a. Inline VAT inside OpsOrderDetailView
  let navigatedPages = [];
  let vatSubmittedPayloads = [];
  const makeVatDetailClient = (vatStatus = 'pending') => ({
    async getOrderDetail() {
      return {
        ok: true,
        order: {
          orderCode: 'TIMESBK3201',
          status: 'confirmed',
          salesEmail: 'sales1@timestravel.vn',
          totalReceivable: 5000000,
          actualReceived: 5000000,
          invoiceStatus: vatStatus,
          vatRequest: {
            requestId: 'VAT-TIMESBK3201',
            orderCode: 'TIMESBK3201',
            status: vatStatus,
            lockVersion: 2,
            taxCode: '0109876554',
            companyName: 'CÔNG TY ABC',
            companyAddress: '123 Lê Duẩn',
            buyerEmail: 'kt@abc.vn',
            note: 'Xuất sớm'
          }
        },
        items: [{ itemId: 'i1', serviceType: 'hotel', supplierName: 'Hotel A', nights: 1 }],
        uncAlerts: []
      };
    },
    async listSuppliers() { return { ok: true, suppliers: [] }; },
    async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
    async listVouchers() { return { ok: true, vouchers: [] }; },
    async requestVatInvoice(p) {
      vatSubmittedPayloads.push(p);
      return { ok: true, request: { ...p, status: 'pending', lockVersion: 3 } };
    }
  });

  // Sales WITH BX=true opens inline VAT form (NO page navigation!) and submits on returned status
  const envSalesVat = makeDomEnv(1366, 800);
  const c1 = renderOpsOrderDetailView(envSalesVat.host, {
    doc: envSalesVat.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', rbacSource: 'phan_quyen_76col_a_bx', canRequestVatInvoice: true },
    client: makeVatDetailClient('returned'),
    navigate: (p) => navigatedPages.push(p),
    onToast: () => {}
  }, { orderCode: 'TIMESBK3201' });
  await tick(60);

  const vatBtn = envSalesVat.host.querySelector('[data-action="request-vat"]');
  assert.ok(vatBtn, 'Sales with BX=true must see Yêu cầu VAT button');
  vatBtn.click();
  await tick(20);

  assert.equal(navigatedPages.length, 0, 'Clicking Yêu cầu VAT MUST NOT navigate to another page');
  const vatForm = envSalesVat.host.querySelector('[data-inline-vat-form="true"]');
  assert.ok(vatForm, 'Inline VAT form must open right below Hóa đơn VAT');
  assert.equal(vatForm.querySelector('[data-vat-field="taxCode"]').readOnly, false, 'returned status must unlock VAT form for Sales');
  assert.equal(vatForm.querySelector('[data-action="issue-vat-invoice"]'), null, 'Sales MUST NEVER see issue VAT button');
  vatForm.querySelector('[data-action="submit-inline-vat"]').click();
  await tick(30);
  assert.equal(vatSubmittedPayloads.length, 1);
  assert.equal(vatSubmittedPayloads[0].expectedLockVersion, 2);
  c1();
  await envSalesVat.win.happyDOM.close();

  // Processing status locks VAT inputs readOnly=true for Sales
  const envProc = makeDomEnv(1366, 800);
  const c2 = renderOpsOrderDetailView(envProc.host, {
    doc: envProc.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', rbacSource: 'phan_quyen_76col_a_bx', canRequestVatInvoice: true },
    client: makeVatDetailClient('processing'),
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3201' });
  await tick(60);
  envProc.host.querySelector('[data-action="request-vat"]').click();
  await tick(20);
  assert.equal(envProc.host.querySelector('[data-vat-field="taxCode"]').readOnly, true, 'processing status must lock inline VAT inputs readOnly=true');
  assert.equal(envProc.host.querySelector('[data-action="submit-inline-vat"]'), null, 'processing status must hide submit VAT button');
  c2();
  await envProc.win.happyDOM.close();

  // Sales WITHOUT BX (canRequestVatInvoice: false) must NOT see Yêu cầu VAT button
  const envNoBx = makeDomEnv(1366, 800);
  const c3 = renderOpsOrderDetailView(envNoBx.host, {
    doc: envNoBx.doc,
    actor: { email: 'sales2@timestravel.vn', staffRole: 'sales', rbacSource: 'phan_quyen_76col_a_bx', canRequestVatInvoice: false },
    client: makeVatDetailClient('pending'),
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3201' });
  await tick(60);
  assert.equal(envNoBx.host.querySelector('[data-action="request-vat"]'), null, 'Sales without BX must NOT see Yêu cầu VAT button');
  c3();
  await envNoBx.win.happyDOM.close();

  // 4b. OpsInvoiceView 4 states + explicit Tiếp nhận / Mở xử lý & Trả lại yêu cầu (browsing NEVER auto-locks!)
  const envInv = makeDomEnv(1366, 800);
  let acceptCalls = [];
  let returnCalls = [];
  const invClient = {
    async listVatQueues() {
      return {
        ok: true,
        requestedQueue: [
          { requestId: 'VAT-O1', orderCode: 'TIMESBK4001', status: 'pending', lockVersion: 1, taxCode: '0109876554', companyName: 'CTY 1', companyAddress: 'ĐN', buyerEmail: 'a@b.vn', totalReceivable: 5000000 },
          { requestId: 'VAT-O2', orderCode: 'TIMESBK4002', status: 'processing', lockVersion: 2, taxCode: '0109876554', companyName: 'CTY 2', companyAddress: 'HN', buyerEmail: 'b@b.vn', totalReceivable: 6000000 },
          { requestId: 'VAT-O3', orderCode: 'TIMESBK4003', status: 'returned', lockVersion: 3, taxCode: '0109876554', companyName: 'CTY 3', companyAddress: 'HCM', buyerEmail: 'c@b.vn', totalReceivable: 7000000 },
          { requestId: 'VAT-O4', orderCode: 'TIMESBK4004', status: 'issued', invoiceNumber: '0000123', lockVersion: 4, taxCode: '0109876554', companyName: 'CTY 4', companyAddress: 'ĐN', buyerEmail: 'd@b.vn', totalReceivable: 8000000 }
        ],
        companyBankUnrequestedQueue: []
      };
    },
    async listOrders() { return { ok: true, orders: [] }; },
    async acceptVatInvoice(reqId, payload) { acceptCalls.push({ reqId, payload }); return { ok: true }; },
    async returnVatInvoice(reqId, payload) { returnCalls.push({ reqId, payload }); return { ok: true }; }
  };

  const cInv = await renderOpsInvoiceView(envInv.host, {
    doc: envInv.doc,
    actor: { email: 'tax@timestravel.vn', staffRole: 'accountant_tax', isTaxAccountant: true, canManageVatInvoice: true, rbacSource: 'phan_quyen_76col_a_bx' },
    client: invClient,
    onToast: () => {}
  });
  await tick(60);

  // Browsing list MUST NOT auto-call acceptVatInvoice!
  assert.equal(acceptCalls.length, 0, 'Browsing VAT list MUST NEVER auto-lock requests to processing');

  // Verify 3 pending-tab states rendered clearly
  assert.ok(envInv.host.querySelector('[data-vat-order="TIMESBK4001"] [data-vat-status="pending"]').textContent.includes('Chờ tiếp nhận'));
  assert.ok(envInv.host.querySelector('[data-vat-order="TIMESBK4002"] [data-vat-status="processing"]').textContent.includes('Đang xử lý'));
  assert.ok(envInv.host.querySelector('[data-vat-order="TIMESBK4003"] [data-vat-status="returned"]').textContent.includes('Trả lại yêu cầu'));

  // Click explicit "Tiếp nhận / Mở xử lý" on pending card
  envInv.host.querySelector('[data-vat-order="TIMESBK4001"] [data-action="accept-vat-processing"]').click();
  await tick(40);
  assert.equal(acceptCalls.length, 1);
  assert.equal(acceptCalls[0].reqId, 'VAT-O1');

  // Click "Trả lại yêu cầu" on processing card -> modal with reason -> submits returnVatInvoice
  envInv.host.querySelector('[data-vat-order="TIMESBK4002"] [data-action="return-vat-request"]').click();
  await tick(20);
  const retModal = envInv.root.querySelector('[data-vat-return-modal="true"]');
  assert.ok(retModal, 'Return VAT modal must open');
  const reasonTa = retModal.querySelector('[data-field="returnReason"]');
  reasonTa.value = 'Sai địa chỉ xuất hóa đơn';
  retModal.querySelector('[data-action="confirm-return-vat"]').click();
  await tick(40);
  assert.equal(returnCalls.length, 1);
  assert.equal(returnCalls[0].reqId, 'VAT-O2');
  assert.equal(returnCalls[0].payload.reason, 'Sai địa chỉ xuất hóa đơn');

  // Switch to Đã xuất tab -> shows "Đã xuất VAT"
  envInv.host.querySelector('[data-vat-tab="ISSUED"]').click();
  await tick(20);
  assert.ok(envInv.host.querySelector('[data-vat-order="TIMESBK4004"] [data-vat-status="issued"]').textContent.includes('Đã xuất VAT'));

  cInv();
  await envInv.win.happyDOM.close();
});

// ============================================================================
// TC05: M07 Own vs Other Order for Payment Accountant + OpsOrderListView Accounting Note Icon & Manager no ActualPaid
// ============================================================================

test('v6.11.34 [TC05] M07 Own vs Other Order for Payment Accountant (0 NV007 hardcode) & OpsOrderListView accounting note SVG icon + Manager hides Đã chi', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  const ktttActorWithGAl = {
    uid: 'u_kttt_pl',
    email: 'phuonglinh@timestravel.vn',
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    accountingSubrole: 'accountant_payment',
    isPaymentAccountant: true,
    rbacSource: 'phan_quyen_76col_a_bx',
    canCreateEditOrder: true,
    canViewNetCost: true,
    canManagePaymentUnc: true,
    canRequestVatInvoice: true,
    canSeeActualPaid: true
  };

  // 5a. Detail View — Own order -> FULL edit, + Thêm dịch vụ, NET/Profit, Yêu cầu VAT
  const envOwn = makeDomEnv(1366, 800);
  const cOwn = renderOpsOrderDetailView(envOwn.host, {
    doc: envOwn.doc,
    actor: ktttActorWithGAl,
    client: {
      async getOrderDetail() {
        return {
          ok: true,
          order: {
            orderCode: 'TIMESBK7001',
            status: 'confirmed',
            salesUid: 'u_kttt_pl',
            salesEmail: 'phuonglinh@timestravel.vn',
            totalReceivable: 12000000,
            actualReceived: 6000000,
            totalPayable: 9000000,
            actualPaid: 3000000
          },
          items: [{ itemId: 'i1', serviceType: 'hotel', supplierName: 'Resort Own', nights: 2, roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitNet: 4500000, netStatus: 'entered' }] }],
          uncAlerts: []
        };
      },
      async listSuppliers() { return { ok: true, suppliers: [] }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK7001' });
  await tick(60);
  assert.ok(envOwn.host.querySelector('[data-action="add-service"]'), 'KTTT on OWN order must see + Thêm dịch vụ');
  assert.ok(envOwn.host.querySelector('[data-m01-fin-row="order_profit"]'), 'KTTT on OWN order must see Lợi nhuận');
  assert.ok(envOwn.host.querySelector('[data-action="request-vat"]'), 'KTTT on OWN order (BX=TRUE) must see Yêu cầu VAT');
  assert.equal(envOwn.host.querySelector('[data-field="accountingNote"]').readOnly, false, 'KTTT on OWN order can edit accountingNote');
  cOwn();
  await envOwn.win.happyDOM.close();

  // 5b. Detail View — Other Sales' order -> hides NET/Profit, hides + Thêm dịch vụ, hides Yêu cầu VAT
  const envOther = makeDomEnv(1366, 800);
  const cOther = renderOpsOrderDetailView(envOther.host, {
    doc: envOther.doc,
    actor: ktttActorWithGAl,
    client: {
      async getOrderDetail() {
        return {
          ok: true,
          order: {
            orderCode: 'TIMESBK7002',
            status: 'confirmed',
            salesUid: 'u_sales_other',
            salesEmail: 'other.sales@timestravel.vn',
            totalReceivable: 12000000,
            actualReceived: 6000000,
            totalPayable: 9000000,
            actualPaid: 3000000
          },
          items: [{ itemId: 'i1', serviceType: 'hotel', supplierName: 'Resort Other', nights: 2, roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, unitNet: 4500000, netStatus: 'entered' }] }],
          uncAlerts: []
        };
      },
      async listSuppliers() { return { ok: true, suppliers: [] }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK7002' });
  await tick(60);
  assert.equal(envOther.host.querySelector('[data-action="add-service"]'), null, 'KTTT on OTHER order must NOT see + Thêm dịch vụ');
  assert.equal(envOther.host.querySelector('[data-m01-fin-row="order_profit"]'), null, 'KTTT on OTHER order must NOT see Lợi nhuận');
  assert.ok(envOther.host.querySelector('[data-action="request-vat"]'), 'KTTT with BX=TRUE (v6.11.58) sees Yêu cầu xuất VAT on assigned-scope order without unlocking other fields');
  assert.equal(envOther.host.querySelector('[data-field="accountingNote"]').readOnly, true, 'KTTT on OTHER order must have readOnly accountingNote');
  cOther();
  await envOther.win.happyDOM.close();

  // 5c. OpsOrderListView: Accounting Note SVG icon + KTTT own vs other order + Manager hides Đã chi
  const listOrdersData = [
    {
      orderCode: 'TIMESBK8001',
      orderName: 'Đơn của Phương Linh',
      status: 'confirmed',
      bookedDate: '2026-12-27',
      checkIn: '2027-01-10',
      checkOut: '2027-01-12',
      salesUid: 'u_kttt_pl',
      salesEmail: 'phuonglinh@timestravel.vn',
      salesName: 'Phương Linh',
      totalReceivable: 10000000,
      actualReceived: 5000000,
      remainingReceivable: 5000000,
      totalPayable: 8000000,
      actualPaid: 2000000,
      orderProfit: 2000000,
      hasAccountingNote: true,
      accountingNote: 'Cần lưu ý chia 2 lần chi'
    },
    {
      orderCode: 'TIMESBK8002',
      orderName: 'Đơn của Sales khác',
      status: 'confirmed',
      bookedDate: '2026-12-27',
      checkIn: '2027-01-14',
      checkOut: '2027-01-16',
      salesUid: 'u_other',
      salesEmail: 'other@timestravel.vn',
      salesName: 'Sales Khác',
      totalReceivable: 15000000,
      actualReceived: 15000000,
      remainingReceivable: 0,
      totalPayable: 12000000,
      actualPaid: 4000000,
      orderProfit: 3000000,
      hasAccountingNote: false
    }
  ];

  // KTTT list view: icon on TIMESBK8001 (not 8002), own-order profit badge on 8001 (not 8002), own popover vs 3-item KTTT popover
  resetOpsOrderListState();
  const envListKttt = makeDomEnv(1366, 800);
  const hKttt = await renderOpsOrderListView(envListKttt.host, {
    doc: envListKttt.doc,
    actor: ktttActorWithGAl,
    client: {
      async listOrders() { return { ok: true, orders: listOrdersData, total: listOrdersData.length }; },
      async listPendingAttachVouchers() { return { ok: true, items: [] }; }
    }
  });
  await tick(60);

  const rowOwn = envListKttt.host.querySelector('tr[data-order-code="TIMESBK8001"]');
  const rowOther = envListKttt.host.querySelector('tr[data-order-code="TIMESBK8002"]');
  const noteIconOwn = rowOwn.querySelector('[data-has-accounting-note="true"]');
  assert.ok(noteIconOwn, 'Row with hasAccountingNote=true must render accounting note SVG icon');
  assert.equal(noteIconOwn.getAttribute('title'), 'Có ghi chú cho kế toán');
  assert.equal(rowOther.querySelector('[data-has-accounting-note="true"]'), null, 'Row without accounting note must not render icon');
  assert.ok(rowOwn.querySelector('[data-own-order-profit="true"]'), 'KTTT own order shows own profit badge');
  assert.equal(rowOther.querySelector('[data-own-order-profit="true"]'), null, 'KTTT other Sales order hides profit');

  // Other order 3-dot menu keeps strict 3-item KTTT menu
  rowOther.querySelector('.tt-ol-more-btn').click();
  await tick(20);
  assert.equal(envListKttt.host.querySelectorAll('[data-kttt-menu="true"] [data-kttt-menu-item]').length, 3);
  // Own order 3-dot menu opens own-order full actions (QR, VAT...)
  rowOwn.querySelector('.tt-ol-more-btn').click();
  await tick(20);
  assert.ok(envListKttt.host.querySelector('[data-own-order-actions="true"]'));
  hKttt.destroy();
  await envListKttt.win.happyDOM.close();

  // Manager list view: canSeeActualPaid=false -> NO Đã chi / Còn chi in desktop table
  resetOpsOrderListState();
  const envListMgr = makeDomEnv(1366, 800);
  const hMgr = await renderOpsOrderListView(envListMgr.host, {
    doc: envListMgr.doc,
    actor: { email: 'mgr@timestravel.vn', staffRole: 'manager', isManager: true, branch: 'Đà Nẵng', branchCode: 'VPĐN' },
    client: {
      async listOrders() { return { ok: true, orders: listOrdersData, total: listOrdersData.length }; },
      async listPendingAttachVouchers() { return { ok: true, items: [] }; }
    }
  });
  await tick(60);
  assert.equal(envListMgr.host.querySelector('[data-fin-line="actual_paid"]'), null, 'Manager MUST NOT see Đã chi in Order List');
  assert.equal(envListMgr.host.querySelector('[data-fin-line="remaining_payable"]'), null, 'Manager MUST NOT see Còn chi in Order List');
  hMgr.destroy();
  resetOpsOrderListState();
  await envListMgr.win.happyDOM.close();
});

// ============================================================================
// TC06: Hygiene (0 Emoji, 0 External CDN, 0 Hardcoded NV007) & Contract Parity
// ============================================================================

test('v6.11.34 [TC06] Hygiene: 0 Emoji Unicode, 0 External CDN, 0 hardcoded NV007 checks, and OPS_INLINE_EDITOR_CONTRACT parity', async () => {
  const { OPS_INLINE_EDITOR_CONTRACT } = await loadEsm('src', 'utils', 'OpsClient.js');
  const inlineMod = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailInlineEditor.js');

  assert.equal(typeof inlineMod[OPS_INLINE_EDITOR_CONTRACT.exportName], 'function');

  for (const rel of OWNED_FILES) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN URL found in ${rel}`);
    if (rel.startsWith('src/')) {
      assert.equal(/(?:staffId|sid)\s*===\s*['"]NV007['"]/.test(src), false, `Hardcoded NV007 check found in ${rel}`);
    }
  }
});
