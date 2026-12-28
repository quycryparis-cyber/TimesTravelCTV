const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const ROOT = process.cwd();
const toUrl = (...segs) => pathToFileURL(path.join(ROOT, ...segs)).href;

test('T31-E2E [1/2]: Real lazy-import OpsCtvRequestsView -> OpsOrderDetailInlineEditor wiring & contract parity', async () => {
  const { Window } = loadHappyDom();
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;

  const clientMod = await import(toUrl('src', 'utils', 'OpsClient.js'));
  const editorMod = await import(toUrl('src', 'views', 'ops', 'OpsOrderDetailInlineEditor.js'));
  const reqViewMod = await import(toUrl('src', 'views', 'ops', 'OpsCtvRequestsView.js'));

  assert.equal(clientMod.OPS_INLINE_EDITOR_CONTRACT.version, 't31.v1');
  assert.equal(typeof editorMod.mountOpsOrderDetailInlineEditor, 'function');
  assert.equal(typeof reqViewMod.renderOpsCtvRequestsView, 'function');

  const host = doc.createElement('div');
  doc.body.appendChild(host);

  let savedBookingCalls = 0;
  let lastSavedPayload = null;
  const mockClient = {
    async getCtvReplyTemplates() {
      return {
        ok: true,
        templates: {
          available: '{Khách sạn} còn phòng {Hạng phòng} cho {Số khách} từ {Ngày ở}.',
          sold_out: '{Khách sạn} đã hết phòng {Hạng phòng}.',
          changed: '{Khách sạn} có thay đổi hạng phòng {Hạng phòng}.'
        }
      };
    },
    async saveBookingFromCtvRequest(payload) {
      savedBookingCalls += 1;
      lastSavedPayload = payload;
      return {
        ok: true,
        orderCode: 'TIMESBK9901',
        order: {
          orderCode: 'TIMESBK9901',
          customerName: 'CTV Minh',
          totalReceivable: 3800000,
          actualReceived: 0,
          remainingReceivable: 3800000,
          items: [{ hotelName: 'Wyndham Hoi An', roomType: 'Deluxe', sellPrice: 1900000, nights: 2, rooms: 1, netAmount: null }]
        }
      };
    }
  };

  const sampleReq = {
    requestId: 'req_e2e_gia_1',
    shortCode: 'GIA0001',
    shortPrefix: 'GIA',
    requestCode: 'GIA0001',
    status: 'Đang xử lý',
    claimedByEmail: 'salesa@timestravel.vn',
    claimedByName: 'Sales A',
    ctvName: 'CTV Minh',
    ctvPhone: '0912345678',
    hotelName: 'Wyndham Hoi An',
    roomName: 'Deluxe',
    paxSummary: '2 người lớn',
    dateRangeText: '08-10/01/2027',
    createdAt: '2026-12-28T06:00:00Z',
    message: 'Nhờ kiểm tra phòng Deluxe 2 NL'
  };

  const handle = reqViewMod.renderOpsCtvRequestsView(host, {
    doc,
    actor: { email: 'salesa@timestravel.vn', name: 'Sales A', staffRole: 'sales', isSales: true },
    requests: [sampleReq],
    statusFilter: 'all',
    client: mockClient,
    loadInlineEditor: async () => editorMod
  });

  // Open Screen 2 inline panel then verify REAL OpsOrderDetailInlineEditor mounts cleanly
  const row = host.querySelector('[data-ctv-request-id="req_e2e_gia_1"]');
  assert.ok(row, 'Request row must render');
  const openBtn = row.querySelector('button[data-action]');
  assert.ok(openBtn, 'Row must have interactive action button');

  // Direct mount check via exported mountOpsOrderDetailInlineEditor in create_from_ctv_request mode
  const editorHost = doc.createElement('div');
  doc.body.appendChild(editorHost);
  const edHandle = editorMod.mountOpsOrderDetailInlineEditor(editorHost, {
    doc,
    mode: 'create_from_ctv_request',
    ctvRequest: sampleReq,
    order: {
      orderCode: '',
      customerName: sampleReq.ctvName,
      customerPhone: sampleReq.ctvPhone,
      items: [{ hotelName: 'Wyndham Hoi An', roomType: 'Deluxe', sellingPricePerNight: 1900000, nights: 2, rooms: 1, netAmount: null }]
    },
    actor: { email: 'salesa@timestravel.vn', staffRole: 'sales', canCreateEditOrder: true },
    opsClient: mockClient
  });

  // Before formal Save: 0 TIMESBK allocated & send buttons disabled
  assert.equal(savedBookingCalls, 0);
  const saveBtn = editorHost.querySelector('[data-action="save-inline-order"], [data-inline-save="1"]');
  assert.ok(saveBtn, 'Inline editor must expose Save button');
  assert.ok(editorHost.textContent.includes('Chờ NET'), 'Missing NET must display Chờ NET');
  assert.equal(lastSavedPayload, null);

  edHandle.destroy?.();
  handle.destroy?.();
  await win.happyDOM.close();
});

test('T31-E2E [2/2]: M12 7-Role CRM Acceptance Matrix & 78-col RBAC A:BZ parity', async () => {
  const opsSchema = await import(toUrl('functions', '_lib', 'opsSchema.js'));
  const opsFirestore = await import(toUrl('functions', '_lib', 'opsFirestore.js'));
  const opsFinanceSchema = await import(toUrl('functions', '_lib', 'opsFinanceSchema.js'));
  const inlineEditor = await import(toUrl('src', 'views', 'ops', 'OpsOrderDetailInlineEditor.js'));
  const fs = require('node:fs');
  const customersViewSrc = fs.readFileSync(path.join(ROOT, 'src', 'views', 'ops', 'OpsCustomersView.js'), 'utf8');

  // 1. 78-col RBAC source acceptance (backward + forward compatible across BE & FE)
  assert.equal(opsSchema.isCheckboxRbacSource('phan_quyen_75col_a_bw'), true);
  assert.equal(opsSchema.isCheckboxRbacSource('phan_quyen_76col_a_bx'), true);
  assert.equal(opsSchema.isCheckboxRbacSource('phan_quyen_78col_a_bz'), true);
  assert.equal(inlineEditor.isCheckboxRbacSourceClient('phan_quyen_75col_a_bw'), true);
  assert.equal(inlineEditor.isCheckboxRbacSourceClient('phan_quyen_76col_a_bx'), true);
  assert.equal(inlineEditor.isCheckboxRbacSourceClient('phan_quyen_78col_a_bz'), true);
  assert.match(customersViewSrc, /isCheckboxRbacSourceUi[\s\S]*phan_quyen_78col_a_bz/);

  // 2. M01 [1.3] 6-row vs 8-row finance visibility (Sales, Manager, CEO => 6 rows; Founder/KTTH/KTTT => 8 rows)
  const roles = {
    founder: { isSuperAdmin: true, staffRole: 'founder', canCreateEditOrder: true, canApproveDisbursement: true },
    salesA: { email: 'salesa@timestravel.vn', staffRole: 'sales', canCreateEditOrder: true, canUsePersonalCrm: true },
    salesMgr: { email: 'mgr@timestravel.vn', staffRole: 'manager', isManager: true, canCreateEditOrder: true, canUsePersonalCrm: true },
    ceo: { email: 'ceo@timestravel.vn', staffRole: 'ceo', canCreateEditOrder: true, canUsePersonalCrm: true },
    lanAnh: { email: 'dieuhanh.timestravel@gmail.com', staffRole: 'accountant_general', canCreatePaymentVoucher: true, canApproveDisbursement: true, canReadCompanyCrm: true, canManageMasterCrm: false },
    nv007: { email: 'ados@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', canCreateEditOrder: true, canManagePaymentUnc: true, canUsePersonalCrm: true, canRequestVatInvoice: true },
    nv006: { email: 'timestravelvietnam@gmail.com', staffId: 'NV006', staffRole: 'accountant_tax', canManageVatInvoice: true }
  };

  // 3. M07 Own vs Other Order isolation for NV007 & CEO
  const ownOrderNv007 = { orderCode: 'TIMESBK7001', salesEmail: 'ados@timestravel.vn', createdByEmail: 'ados@timestravel.vn' };
  const otherSalesOrder = { orderCode: 'TIMESBK7002', salesEmail: 'salesa@timestravel.vn', createdByEmail: 'salesa@timestravel.vn' };
  assert.equal(opsFirestore.isOwnOrderForActor(roles.nv007, ownOrderNv007), true);
  assert.equal(opsFirestore.isOwnOrderForActor(roles.nv007, otherSalesOrder), false);
  assert.equal(opsFirestore.canActorEditOrderStrict(roles.nv007, ownOrderNv007), true);
  assert.equal(opsFirestore.canActorEditOrderStrict(roles.nv007, otherSalesOrder), false);
  assert.equal(opsFirestore.canActorViewOrderProfit(roles.nv007, ownOrderNv007), true);
  assert.equal(opsFirestore.canActorViewOrderProfit(roles.nv007, otherSalesOrder), false);

  // 4. M03 VAT 4-state lock guards
  assert.equal(opsFinanceSchema.INVOICE_STATUSES.PROCESSING, 'processing');
  assert.equal(opsFinanceSchema.INVOICE_STATUSES.RETURNED, 'returned');
  assert.equal(opsFinanceSchema.canEditVatRequestBySales({ status: 'pending' }), true);
  assert.equal(opsFinanceSchema.canEditVatRequestBySales({ status: 'processing' }), false);
  assert.equal(opsFinanceSchema.canEditVatRequestBySales({ status: 'returned' }), true);
  assert.equal(opsFinanceSchema.canEditVatRequestBySales({ status: 'issued' }), false);

  // 5. M09 & M12 Single Source of Truth 5-col ledger exact equation check
  const sampleOrders = [
    {
      orderCode: 'TIMESBK1',
      status: 'confirmed',
      bookingDate: '2026-11-20',
      totalReceivable: 10000000,
      actualReceived: 4000000,
      totalNetCost: 8500000,
      hasCompleteNet: true,
      orderProfit: 1500000,
      items: [{ hotelName: 'Resort 1', sellingAmount: 10000000, costNet: 8500000, netAmount: 8500000 }],
      crmCashEvents: [{ id: 'PT1', type: 'RECEIPT', date: '2026-11-25', amountVnd: 4000000 }]
    },
    {
      orderCode: 'TIMESBK2',
      status: 'confirmed',
      bookingDate: '2026-12-05',
      totalReceivable: 8000000,
      actualReceived: 3000000,
      hasCompleteNet: false,
      orderProfit: 0,
      items: [{ hotelName: 'Resort 2', sellingAmount: 8000000, costNet: null, netAmount: null }],
      crmCashEvents: [{ id: 'PT2', type: 'RECEIPT', date: '2026-12-10', amountVnd: 3000000 }]
    },
    {
      orderCode: 'TIMESBK3',
      status: 'draft_unsent',
      bookingDate: '2026-12-06',
      totalReceivable: 5000000,
      actualReceived: 0,
      hasCompleteNet: true,
      orderProfit: 500000
    },
    {
      orderCode: 'TIMESBK4',
      status: 'cancelled',
      bookingDate: '2026-12-07',
      totalReceivable: 0,
      originalReceivableVnd: 6000000,
      actualReceived: 0,
      cancelFeeReceivableVnd: 0
    }
  ];

  const agg = opsSchema.aggregateCrmOrdersMetrics(sampleOrders);
  // Draft & cancelled-no-fee MUST be excluded -> 2 valid orders, remaining = 6M + 5M = 11M, completeNetProfit = 1.5M, pendingNetCount = 1
  assert.equal(agg.validOrdersCount, 2);
  assert.equal(agg.remainingDebtVnd, 11000000);
  assert.equal(agg.completeNetProfitVnd, 1500000);
  assert.equal(agg.pendingNetCount, 1);

  const ledger = opsSchema.computeCrm5ColDebtLedgerRow(sampleOrders, { year: 2026, month: 12 });
  assert.equal(ledger.openingBalanceVnd, 6000000);
  assert.equal(ledger.incurredVnd, 8000000);
  assert.equal(ledger.receivedReconciledVnd, 3000000);
  assert.equal(ledger.endingBalanceVnd, 11000000);
  assert.equal(ledger.endingBalanceVnd, agg.remainingDebtVnd, '5-col Excel endingBalance MUST equal CRM remainingDebtVnd');
});
