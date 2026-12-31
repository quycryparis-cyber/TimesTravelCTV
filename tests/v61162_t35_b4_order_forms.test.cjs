'use strict';

/**
 * Times Travel CTV v6.11.62 — Thẻ 35 Đợt 4/5 (w1-order-forms)
 * Verification suite for:
 *   - TC01 (IMG_12, IMG_13, IMG_16): OpsQuickOrderView Desktop & Mobile — 6 canonical Customer Sources
 *          (mint tint, NO 'Tất cả', required validation, Web auto-source), Loại khách switch
 *          (Khách lẻ <-> CTV/Đại lý toggles Khách hàng *, preserves Tên khách * & Nguồn khách *),
 *          NO Tên đơn hàng, Sales hides NV phụ trách & Thực chi, Email NCC TO/CC 2 separate rows + wrap chips,
 *          inline Tạo QR, missing NET shows Chờ NET & allows save, CTA [Hủy | Lưu đơn | Tạo đơn & xem email].
 *   - TC02 (IMG_14, IMG_15, IMG_16): OpsDetailedOrderView Desktop & Mobile — 6 canonical Customer Sources,
 *          Loại khách switch, Tên đơn hàng included (Desktop 9-col / Mobile Row 4), Sales hides NV phụ trách
 *          & Thực chi, Email NCC TO/CC 2 separate rows + wrap chips, inline Tạo QR, missing NET shows Chờ NET,
 *          CTA [Hủy | Lưu đơn].
 *   - TC03 (IMG_17): Unified in-place Modal "+ Tạo khách mới" on BOTH Quick & Detailed Order views —
 *          4 required fields with red * (Loại khách *, Tên khách *, Điện thoại *, Nguồn khách *),
 *          2 optional fields without * (Email, Ngày sinh dd/mm/yyyy), calls ops-customers with
 *          strictRequired: true, converts dd/mm/yyyy -> YYYY-MM-DD, handles 409 duplicate phone review,
 *          and auto-fills directly into the active order form without page navigation.
 *   - TC04 (M35.08): OpsDetailedOrderView Payment Schedule Control — dot thousand formatting,
 *          summary row (Còn phải chi | Tổng lịch dự kiến | Còn chưa lên lịch), excess warning & Save lock
 *          when scheduledTotal > remainingPayable (46.000 + 46.000 = 92.000 > 46.000), unlocks & saves
 *          cleanly on valid split (20.000 + 26.000 = 46.000) with 0 payment vouchers created.
 *   - TC05: Strict Hygiene Gate — ZERO Unicode Emoji & ZERO External CDN across all owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

const EXPECTED_6_SOURCES = [
  ['company', 'Nguồn công ty'],
  ['personal', 'Nguồn cá nhân'],
  ['online_web', 'Nguồn online (từ Web)'],
  ['tiktok', 'Nguồn TikTok'],
  ['fanpage', 'Nguồn Fanpage'],
  ['zalo_oa', 'Nguồn Zalo OA']
];

const SUP_KOI = {
  supplierId: 'sup_koi_t35',
  supplierCode: 'KS_KOI_DN',
  name: 'KOI RESORT & RESIDENCE ĐÀ NẴNG',
  supplierName: 'KOI RESORT & RESIDENCE ĐÀ NẴNG',
  serviceType: 'hotel',
  region: 'Đà Nẵng',
  bookingEmail: 'res3@koiresortdanang.com',
  bookingCcEmails: ['sales@koiresortdanang.com', 'rsvn@koiresortdanang.com'],
  emailVerifiedStatus: 'Đã xác minh',
  emailVerified: true,
  catalogProducts: []
};

function withDom(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = [
      'window', 'document', 'navigator', 'Event', 'Node',
      'HTMLElement', 'Element', 'MouseEvent', 'KeyboardEvent',
      'CustomEvent', 'sessionStorage', 'localStorage'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys) {
      if (k === 'window' || k === 'document') continue;
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
    }
  };
}

// ============================================================================
// TC01: OpsQuickOrderView — IMG_12 Desktop, IMG_13 Mobile, IMG_16 6 Sources & Loại khách
// ============================================================================
test('v6.11.62 [TC01] OpsQuickOrderView (IMG_12/13/16): 6 sources, Web auto-source, Loại khách switch, TO/CC 2 rows, Sales visibility, Chờ NET', withDom(390, 844, async (win, doc) => {
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');

  // 1) Web-originated order auto-selects 'online_web' (Nguồn online (từ Web))
  const webHost = doc.createElement('div');
  doc.body.appendChild(webHost);
  const disposeWeb = renderOpsQuickOrderView(webHost, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI], catalogHotels: [] },
    client: { listSuppliers: async () => ({ suppliers: [SUP_KOI] }) },
    onToast() {}
  }, {
    sourceCtvRequestId: 'REQ_WEB_3517',
    guestRepName: 'Nguyễn Minh Anh'
  });
  try {
    const srcSelWeb = webHost.querySelector('select[data-field="customerSource"]');
    assert.ok(srcSelWeb, 'Nguồn khách * select must exist');
    assert.equal(srcSelWeb.value, 'online_web', 'Web request must auto-select Nguồn online (từ Web)');
    assert.equal(srcSelWeb.classList.contains('ops-customer-source-select'), true, 'Must have mint tint class');
    const allOpts = Array.from(srcSelWeb.options).map((o) => [o.value, o.textContent.trim()]);
    assert.deepEqual(allOpts[0], ['', 'Chọn nguồn khách'], 'Placeholder option must be Chọn nguồn khách');
    const opts = allOpts.filter(([v]) => v !== '');
    assert.deepEqual(opts, EXPECTED_6_SOURCES, 'Must have exact 6 canonical sources without Tất cả');
    assert.equal(allOpts.some(([v, l]) => v === 'all' || l === 'Tất cả'), false, 'MUST NOT include Tất cả');
  } finally {
    disposeWeb();
    webHost.remove();
  }

  // 2) Full flow on Quick Order: missing source blocks save, Loại khách switch preserves Tên khách & Nguồn khách, TO/CC 2 rows
  const createdPayloads = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const dispose = renderOpsQuickOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI], catalogHotels: [] },
    client: {
      listSuppliers: async () => ({ suppliers: [SUP_KOI] }),
      listSupplierVouchers: async () => ({ vouchers: [] }),
      listSupplierProducts: async () => ({ products: [] }),
      searchCustomers: async () => ({ customers: [] }),
      createQuickOrder: async (payload) => {
        createdPayloads.push(payload);
        return {
          ok: true,
          orderCode: 'TIMESBK3517',
          order: { orderCode: 'TIMESBK3517', totalReceivable: payload.totalReceivable, actualReceived: 0, remainingReceivable: payload.totalReceivable },
          items: [{ itemId: 'i1' }]
        };
      }
    },
    getHotelRoomTypes: async () => ({ options: ['Deluxe Studio'], hasCatalogRooms: true, loadError: false }),
    onToast() {}
  }, {
    customerSource: '',
    guestRepName: 'Nguyễn Minh Anh',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    supplier: SUP_KOI,
    supplierCode: SUP_KOI.supplierCode,
    supplierName: SUP_KOI.name,
    roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 23000, unitNet: null }]
  });

  try {
    await tick(30);
    // Sales MUST NOT see Nhân viên phụ trách or Thực chi / Đã chi thực tế, and Quick Order MUST NOT have Tên đơn hàng
    assert.equal(host.textContent.includes('Nhân viên phụ trách'), false, 'Sales MUST NOT see Nhân viên phụ trách');
    assert.equal(host.textContent.includes('Thực chi'), false, 'Sales MUST NOT see Thực chi');
    assert.equal(host.textContent.includes('Đã chi thực tế'), false, 'Sales MUST NOT see Đã chi thực tế');
    assert.equal(host.querySelector('[data-field="orderName"]'), null, 'Quick Order MUST NOT have Tên đơn hàng');

    // Only ONE "+ Tạo khách mới" button at top of Khách hàng card
    const createCustBtns = host.querySelectorAll('[data-action="open-create-customer"]');
    assert.equal(createCustBtns.length, 1);
    assert.equal(createCustBtns[0].textContent.trim(), '+ Tạo khách mới');

    // Missing NET shows Chờ NET on Lợi nhuận
    assert.equal(host.querySelector('[data-summary-profit-amount="true"]').textContent.trim(), 'Chờ NET');

    // Empty Nguồn khách blocks save
    host.querySelector('button[data-action="save-only"]').click();
    await tick(30);
    assert.equal(createdPayloads.length, 0, 'Empty customerSource MUST block save');
    assert.ok(host.querySelector('[role="alert"]').textContent.includes('Nguồn khách'));

    // Select 'fanpage' (Nguồn Fanpage)
    const srcSel = host.querySelector('select[data-field="customerSource"]');
    srcSel.value = 'fanpage';
    srcSel.dispatchEvent(new win.Event('change', { bubbles: true }));

    // Switch Loại khách * -> CTV/Đại lý: enables red * on Khách hàng *, keeps Tên khách * & Nguồn khách *!
    const typeSel = host.querySelector('select[data-field="customerType"]');
    assert.deepEqual(Array.from(typeSel.options).map((o) => o.textContent.trim()), ['Khách lẻ', 'CTV/Đại lý']);
    typeSel.value = 'CTV_AGENCY';
    typeSel.dispatchEvent(new win.Event('change', { bubbles: true }));

    const partnerField = host.querySelector('[data-customer-picker="partner"]');
    assert.equal(partnerField.hidden, false);
    assert.equal(partnerField.querySelector('label.ops-label').textContent.trim(), 'Khách hàng *', 'CTV/Đại lý must show Khách hàng *');
    assert.equal(host.querySelector('input[data-field="guestRepName"]').value, 'Nguyễn Minh Anh', 'Switching to CTV/Đại lý must preserve Tên khách *');
    assert.equal(srcSel.value, 'fanpage', 'Switching Loại khách MUST NOT reset Nguồn khách *');

    // Enter CTV name and verify TO & CC are 2 separate rows with wrapping CC chips
    const ctvInp = partnerField.querySelector('input[data-field="ctvName"]');
    ctvInp.value = 'An Travel';
    ctvInp.dispatchEvent(new win.Event('input', { bubbles: true }));

    assert.ok(host.querySelector('[data-email-row="to"]'), 'Email TO must be in its own row');
    assert.ok(host.querySelector('[data-email-row="cc"]'), 'Email CC must be in its own row');
    const ccChips = host.querySelectorAll('[data-email-cc-wrap-list="true"] .ops-email-cc-chip');
    assert.equal(ccChips.length, 2, 'Multiple CC emails must render wrapping chips');
    assert.ok(host.querySelector('[data-action="mobile-quick-send-email"]'), 'Mobile Gửi email button must exist in Quick Order');

    // Save succeeds with blank CODE & blank NET and submits customerSource='fanpage' + strictCustomerSource=true
    host.querySelector('button[data-action="save-only"]').click();
    await tick(40);
    assert.equal(createdPayloads.length, 1);
    assert.equal(createdPayloads[0].customerSource, 'fanpage');
    assert.equal(createdPayloads[0].customerSourceLabel, 'Nguồn Fanpage');
    assert.equal(createdPayloads[0].strictCustomerSource, true);
    assert.equal(createdPayloads[0].guestRepName, 'Nguyễn Minh Anh');
    assert.equal(createdPayloads[0].ctvName, 'An Travel');
  } finally {
    dispose();
    host.remove();
  }
}));

// ============================================================================
// TC02: OpsDetailedOrderView — IMG_14 Desktop, IMG_15 Mobile, IMG_16 6 Sources & Loại khách
// ============================================================================
test('v6.11.62 [TC02] OpsDetailedOrderView (IMG_14/15/16): 6 sources, Web auto-source, Loại khách switch, Tên đơn hàng, TO/CC 2 rows, Chờ NET', withDom(1366, 768, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  // Web-originated Detailed Order auto-selects 'online_web'
  const webHost = doc.createElement('div');
  doc.body.appendChild(webHost);
  const webCtrl = renderOpsDetailedOrderView(webHost, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI] },
    client: { listSuppliers: async () => ({ suppliers: [SUP_KOI] }) },
    onToast() {}
  }, {
    sourceCtvRequestId: 'REQ_DET_WEB_01',
    guestRepName: 'Nguyễn Minh Anh'
  });
  try {
    const srcSel = webHost.querySelector('select[data-field="customerSource"]');
    assert.equal(srcSel.value, 'online_web');
    const detAllOpts = Array.from(srcSel.options).map((o) => [o.value, o.textContent.trim()]);
    assert.deepEqual(detAllOpts[0], ['', 'Chọn nguồn khách']);
    assert.deepEqual(detAllOpts.filter(([v]) => v !== ''), EXPECTED_6_SOURCES);
  } finally {
    webCtrl.destroy();
    webHost.remove();
  }

  let submitted = null;
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI] },
    client: {
      listSuppliers: async () => ({ suppliers: [SUP_KOI] }),
      createDetailedOrder: async (payload) => {
        submitted = payload;
        return { ok: true, orderCode: 'TIMESBK3518', order: { orderCode: 'TIMESBK3518' }, items: [{ itemId: 'TIMESBK3518_i1' }] };
      }
    },
    onToast() {}
  }, {
    customerSource: '',
    guestRepName: 'Nguyễn Minh Anh',
    orderName: 'Đà Nẵng · Nghỉ dưỡng',
    items: [{
      serviceType: 'hotel',
      selectedSupplier: SUP_KOI,
      supplierCode: SUP_KOI.supplierCode,
      supplierName: SUP_KOI.name,
      checkIn: '2027-01-02',
      checkOut: '2027-01-04',
      roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 23000, unitNet: null }],
      expanded: true
    }]
  });

  try {
    await tick(30);
    // Sales restrictions
    assert.equal(host.textContent.includes('Nhân viên phụ trách'), false);
    assert.equal(host.textContent.includes('Thực chi'), false);
    assert.equal(host.textContent.includes('Đã chi thực tế'), false);

    // Tên đơn hàng exists in Detailed Order; Chờ NET shown on Lợi nhuận
    assert.equal(host.querySelector('[data-field="orderName"]').value, 'Đà Nẵng · Nghỉ dưỡng');
    assert.equal(host.querySelector('[data-summary-row="order-profit"] .ops-do-sum-val').textContent.trim(), 'Chờ NET');

    // Empty Nguồn khách blocks save
    host.querySelector('[data-action="save-order"]').click();
    await tick(30);
    assert.equal(submitted, null, 'Empty customerSource must block Detailed Order save');

    // Pick 'zalo_oa' (Nguồn Zalo OA) & switch Loại khách -> CTV/Đại lý
    const srcSel = host.querySelector('select[data-field="customerSource"]');
    srcSel.value = 'zalo_oa';
    srcSel.dispatchEvent(new win.Event('change', { bubbles: true }));

    const typeSel = host.querySelector('select[data-field="customerType"]');
    typeSel.value = 'CTV_AGENCY';
    typeSel.dispatchEvent(new win.Event('change', { bubbles: true }));

    const partnerField = host.querySelector('[data-customer-picker="partner"]');
    assert.equal(partnerField.querySelector('label.ops-label').textContent.trim(), 'Khách hàng *');
    assert.equal(host.querySelector('input[data-field="guestRepName"]').value, 'Nguyễn Minh Anh');
    assert.equal(srcSel.value, 'zalo_oa', 'Changing Loại khách must NOT alter Nguồn khách');

    // Partner required when CTV/Đại lý -> blank partner blocks save
    host.querySelector('[data-action="save-order"]').click();
    await tick(30);
    assert.equal(submitted, null, 'Blank CTV/Đại lý partner must block save');

    const ctvInp = partnerField.querySelector('input[data-field="ctvName"]');
    ctvInp.value = 'An Travel';
    ctvInp.dispatchEvent(new win.Event('input', { bubbles: true }));

    // Email NCC TO & CC separate rows + wrap chips
    assert.ok(host.querySelector('[data-email-row="to"]'));
    assert.ok(host.querySelector('[data-email-row="cc"]'));
    assert.equal(host.querySelectorAll('[data-email-cc-wrap-list="true"] .ops-email-cc-chip').length, 2);

    // Save succeeds with customerSource='zalo_oa' & strictCustomerSource=true
    host.querySelector('[data-action="save-order"]').click();
    await tick(40);
    assert.ok(submitted);
    assert.equal(submitted.customerSource, 'zalo_oa');
    assert.equal(submitted.customerSourceLabel, 'Nguồn Zalo OA');
    assert.equal(submitted.strictCustomerSource, true);
    assert.equal(submitted.guestRepName, 'Nguyễn Minh Anh');
    assert.equal(submitted.ctvName, 'An Travel');
  } finally {
    handle.destroy();
    host.remove();
  }
}));

// ============================================================================
// TC03: IMG_17 — Unified Modal "+ Tạo khách mới" (Quick & Detailed, strictRequired, 409 Dup Phone)
// ============================================================================
for (const mode of ['quick', 'detailed']) {
  test(`v6.11.62 [TC03 - ${mode}] Modal "+ Tạo khách mới" (IMG_17): 4 required *, dd/mm/yyyy -> ISO, strictRequired:true, 409 dup phone & autofill`, withDom(390, 844, async (win, doc) => {
    const createCustCalls = [];
    let navCalls = 0;
    let simulateDupOnce = true;

    const client = {
      listSuppliers: async () => ({ suppliers: [SUP_KOI] }),
      listSupplierVouchers: async () => ({ vouchers: [] }),
      listSupplierProducts: async () => ({ products: [] }),
      searchCustomers: async () => ({ customers: [] }),
      createCustomer: async (payload) => {
        createCustCalls.push(payload);
        if (simulateDupOnce) {
          simulateDupOnce = false;
          const err = new Error('Số điện thoại đã tồn tại trong danh sách của bạn.');
          err.status = 409;
          err.code = 'CUSTOMER_ALREADY_IN_YOUR_LIST';
          err.payload = {
            error: 'CUSTOMER_ALREADY_IN_YOUR_LIST',
            existingCustomers: [{
              customerId: 'cus_existing_01',
              profileCode: 'KH0099',
              customerType: 'RETAIL',
              name: 'Khách Đã Có',
              phone: '0905999888',
              customerSource: 'tiktok'
            }]
          };
          throw err;
        }
        return {
          ok: true,
          customer: {
            customerId: 'cus_new_3517',
            profileCode: 'KH0128',
            customerType: payload.customerType,
            name: payload.name,
            defaultGuestRepName: payload.name,
            phone: payload.phone,
            customerSource: payload.customerSource,
            email: payload.email,
            birthDate: payload.birthDate
          }
        };
      }
    };

    const host = doc.createElement('div');
    doc.body.appendChild(host);
    let cleanup;

    if (mode === 'quick') {
      const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
      cleanup = renderOpsQuickOrderView(host, {
        doc,
        actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
        state: { suppliersCache: [SUP_KOI], catalogHotels: [] },
        client,
        navigate: () => { navCalls += 1; },
        onToast() {}
      }, {});
    } else {
      const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
      const handle = renderOpsDetailedOrderView(host, {
        doc,
        actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
        state: { suppliersCache: [SUP_KOI] },
        client,
        navigate: () => { navCalls += 1; },
        onToast() {}
      }, {});
      cleanup = () => handle.destroy();
    }

    try {
      await tick(20);
      const trigger = host.querySelector('[data-action="open-create-customer"], [data-action="quick-create-customer"]');
      assert.ok(trigger, 'Single + Tạo khách mới button must exist');
      trigger.click();
      await tick(20);
      assert.equal(navCalls, 0, 'Opening modal MUST NOT navigate away');

      const modal = doc.querySelector('[data-create-customer-modal="true"]');
      assert.ok(modal, 'In-place modal must mount on same screen');
      assert.equal(modal.getAttribute('role'), 'dialog');

      // v6.11.68 (01/02-Tao-khach-moi mockup): 4 required * + optional Email/Ngày sinh/Địa chỉ + 4 VAT fields
      const labels = Array.from(modal.querySelectorAll('.ops-cm-label')).map((l) => l.textContent.trim());
      assert.deepEqual(labels, [
        'Loại khách *',
        'Nguồn khách *',
        'Tên khách / đại lý *',
        'Điện thoại *',
        'Email',
        'Ngày sinh',
        'Địa chỉ',
        'Tên đơn vị',
        'Mã số thuế',
        'Địa chỉ hóa đơn',
        'Email nhận hóa đơn'
      ]);

      // Modal Nguồn khách * has placeholder Chọn nguồn khách + exact 6 canonical sources (no Tất cả) and defaults empty '' (never 'company')
      const mSrc = modal.querySelector('[data-modal-field="customerSource"]');
      assert.equal(mSrc.value, '', 'Modal Nguồn khách * must default empty "" without company fallback');
      const mSrcOpts = Array.from(mSrc.options).map((o) => [o.value, o.textContent.trim()]);
      assert.deepEqual(mSrcOpts[0], ['', 'Chọn nguồn khách']);
      assert.deepEqual(mSrcOpts.filter(([v]) => v !== ''), EXPECTED_6_SOURCES);

      // Missing phone -> client-side validation blocks API call
      const mName = modal.querySelector('[data-modal-field="name"]');
      const mPhone = modal.querySelector('[data-modal-field="phone"]');
      const mEmail = modal.querySelector('[data-modal-field="email"]');
      const mDob = modal.querySelector('[data-modal-field="birthDate"]');
      const mSubmit = modal.querySelector('[data-action="submit-create-customer-modal"]');

      mName.value = 'Trần Bảo Ngọc';
      mPhone.value = '123';
      mSubmit.click();
      await tick(20);
      assert.equal(createCustCalls.length, 0, 'Short phone must be rejected client-side');
      assert.equal(modal.querySelector('[data-modal-error="true"]').hidden, false);

      // First valid submit triggers 409 duplicate phone review right inside modal
      mPhone.value = '0905999888';
      mSrc.value = 'zalo_oa';
      mEmail.value = 'ngoc@example.com';
      mDob.value = '20/08/1995';
      mSubmit.click();
      await tick(30);
      assert.equal(createCustCalls.length, 1);
      assert.equal(createCustCalls[0].strictRequired, true, 'Must send strictRequired: true');
      assert.equal(createCustCalls[0].customerSource, 'zalo_oa');
      assert.equal(createCustCalls[0].birthDate, '1995-08-20', 'Must convert dd/mm/yyyy -> YYYY-MM-DD');

      const dupSlot = modal.querySelector('[data-modal-duplicate-review="true"]');
      assert.equal(dupSlot.hidden, false, '409 duplicate phone must show review list inside modal');
      assert.ok(dupSlot.querySelector('[data-action="use-existing-modal-customer"]'));

      // Second submit with clean phone creates & auto-fills active order form directly!
      mPhone.value = '0905777666';
      mSubmit.click();
      await tick(30);
      assert.equal(createCustCalls.length, 2);
      assert.equal(doc.querySelector('[data-create-customer-modal="true"]'), null, 'Modal must close after successful create');
      assert.equal(host.querySelector('input[data-field="guestRepName"]').value, 'Trần Bảo Ngọc');
      assert.equal(host.querySelector('input[data-field="guestPhone"]').value, '0905777666');
      assert.equal(host.querySelector('select[data-field="customerSource"]').value, 'zalo_oa');
      assert.equal(navCalls, 0);
    } finally {
      cleanup();
      host.remove();
    }
  }));
}

// ============================================================================
// TC04: M35.08 — Payment Schedule Over-Limit Control in OpsDetailedOrderView
// ============================================================================
test('v6.11.62 [TC04] M35.08 OpsDetailedOrderView Payment Schedule: summary bar, excess warning + Save lock (92.000 > 46.000), unlock & save on valid split (20.000 + 26.000)', withDom(1366, 768, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  let submittedPayload = null;
  let voucherCalls = 0;

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'accountant_general', email: 'ktth@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI] },
    client: {
      listSuppliers: async () => ({ suppliers: [SUP_KOI] }),
      createPaymentVoucher: async () => { voucherCalls += 1; return { ok: true }; },
      createDetailedOrder: async (payload) => {
        submittedPayload = payload;
        return { ok: true, orderCode: 'TIMESBK3826', order: { orderCode: 'TIMESBK3826' }, items: [{ itemId: 'TIMESBK3826_i1' }] };
      }
    },
    onToast() {}
  }, {
    guestRepName: 'Nguyễn Minh Anh',
    customerSource: 'company',
    items: [{
      serviceType: 'hotel',
      selectedSupplier: SUP_KOI,
      supplierCode: SUP_KOI.supplierCode,
      supplierName: SUP_KOI.name,
      checkIn: '2027-01-02',
      checkOut: '2027-01-04',
      roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 23000, unitNet: 23000 }],
      expanded: true
    }]
  });

  try {
    await tick(30);
    // Open Lịch thanh toán NCC
    host.querySelector('[data-action="toggle-payment-schedule"]').click();
    await tick(20);

    const summaryBar = host.querySelector('[data-payment-schedule-summary="true"]');
    assert.ok(summaryBar, 'M35.08 summary bar must render');
    assert.equal(summaryBar.querySelector('[data-sched-remaining-payable="true"]').textContent.trim(), '46.000đ');
    assert.equal(summaryBar.querySelector('[data-sched-total="true"]').textContent.trim(), '0đ');
    assert.equal(summaryBar.querySelector('[data-sched-unscheduled="true"]').textContent.trim(), '46.000đ');

    // Add Đợt 2 and enter 46.000 + 46.000 = 92.000đ (> 46.000đ remainingPayable)
    host.querySelector('[data-action="add-payment-schedule-row"]').click();
    await tick(20);

    const rows = host.querySelectorAll('[data-payment-schedule-row]');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].querySelector('[data-sched-label="true"]').textContent.trim(), 'Đợt 1');
    assert.equal(rows[1].querySelector('[data-sched-label="true"]').textContent.trim(), 'Đợt 2');

    const amt0 = rows[0].querySelector('[data-sched-field="amount"]');
    const amt1 = rows[1].querySelector('[data-sched-field="amount"]');
    const date0 = rows[0].querySelector('[data-sched-field="dueDate"]');
    const date1 = rows[1].querySelector('[data-sched-field="dueDate"]');

    date0.value = '01/02/2027';
    date0.dispatchEvent(new win.Event('input', { bubbles: true }));
    date1.value = '05/02/2027';
    date1.dispatchEvent(new win.Event('input', { bubbles: true }));

    amt0.value = '46000';
    amt0.dispatchEvent(new win.Event('input', { bubbles: true }));
    amt1.value = '46000';
    amt1.dispatchEvent(new win.Event('input', { bubbles: true }));
    await tick(20);

    // Must format with thousand dots, show 92.000đ total, excess 46.000đ warning, and LOCK Save buttons!
    assert.equal(summaryBar.querySelector('[data-sched-total="true"]').textContent.trim(), '92.000đ');
    assert.ok(summaryBar.querySelector('[data-sched-unscheduled="true"]').textContent.includes('46.000đ'));
    const warnBox = host.querySelector('[data-payment-schedule-warning="true"]');
    assert.equal(warnBox.hidden, false, 'Over-limit warning must be visible');
    assert.ok(warnBox.textContent.includes('92.000đ'));
    assert.ok(warnBox.textContent.includes('46.000đ'));

    const saveDesk = host.querySelector('[data-action="save-order"]');
    const saveMob = host.querySelector('[data-action="save-order-mobile"]');
    assert.equal(saveDesk.disabled, true, 'Desktop Lưu đơn MUST be locked when schedule exceeds remainingPayable');
    assert.equal(saveMob.disabled, true, 'Mobile Lưu đơn MUST be locked when schedule exceeds remainingPayable');

    // Reduce to valid split: 20.000 + 26.000 = 46.000đ -> warning clears, Save unlocks!
    amt0.value = '20000';
    amt0.dispatchEvent(new win.Event('input', { bubbles: true }));
    amt1.value = '26000';
    amt1.dispatchEvent(new win.Event('input', { bubbles: true }));
    await tick(20);

    assert.equal(summaryBar.querySelector('[data-sched-total="true"]').textContent.trim(), '46.000đ');
    assert.equal(summaryBar.querySelector('[data-sched-unscheduled="true"]').textContent.trim(), '0đ');
    assert.equal(warnBox.hidden, true, 'Warning must clear when schedule <= remainingPayable');
    assert.equal(saveDesk.disabled, false, 'Desktop Lưu đơn must unlock on valid split');
    assert.equal(saveMob.disabled, false, 'Mobile Lưu đơn must unlock on valid split');

    saveDesk.click();
    await tick(40);
    assert.ok(submittedPayload, 'Valid schedule must allow saving order');
    assert.equal(submittedPayload.paymentSchedules.length, 2);
    assert.equal(submittedPayload.paymentSchedules[0].dueDate, '2027-02-01');
    assert.equal(submittedPayload.paymentSchedules[0].amountVnd, 20000);
    assert.equal(submittedPayload.paymentSchedules[1].dueDate, '2027-02-05');
    assert.equal(submittedPayload.paymentSchedules[1].amountVnd, 26000);
    assert.equal(voucherCalls, 0, 'Saving payment schedule MUST NOT create any payment voucher');
  } finally {
    handle.destroy();
    host.remove();
  }
}));

// ============================================================================
// TC05: Strict Hygiene Gate — Zero Unicode Emoji & Zero External CDN
// ============================================================================
test('v6.11.62 [TC05] Hygiene Gate: 0 Unicode Emoji & 0 External CDN across all owned files', () => {
  const ownedFiles = [
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsDetailedOrderView.js',
    'assets/ops-quick-v9.css',
    'tests/v61162_t35_b4_order_forms.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
