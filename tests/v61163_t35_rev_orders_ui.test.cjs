'use strict';

/**
 * Times Travel CTV v6.11.63 — Thẻ 35 Revision (w1-order-ui-v63)
 * Verification suite for Chị Linh's post-v6.11.62 UI & Customer Source fixes:
 *   - TC01 (IMG_10 Desktop Wide): .ops-detail-wrap >= 1340px, .ops-view-host.is-wide-detail >= 1360px
 *          (keeping default .ops-view-host 1120px), hostEl toggles is-wide-detail on mount/destroy,
 *          and .ops-od-v62-cust-grid.is-desktop.is-has-assignee col 6 >= 200px (no clipping NVPT).
 *   - TC02 (2-Option Loại khách & No Default 'company'): Modal "+ Tạo khách mới" (Quick, Detailed,
 *          and Order Detail) strictly has 2 Loại khách options (Khách lẻ, CTV/Đại lý — NO 3rd Đại lý),
 *          maps initialCustomerType='AGENCY' -> 'CTV', and defaults Nguồn khách to "" ("Chọn nguồn khách"),
 *          NEVER falling back to 'company'.
 *   - TC03 (Auto-fill Customer Source from Profile): Picking Customer A ('fanpage') -> fills 'fanpage';
 *          switching to Customer B ('zalo_oa') -> updates to 'zalo_oa'; switching to Customer C (empty source)
 *          -> resets to "" (never keeps old source, never defaults 'company'), displays reminder
 *          "Hồ sơ khách chưa có Nguồn khách — vui lòng chọn bổ sung (*)", and blocks save until chosen.
 *          Verified on ALL 3 flows: OpsQuickOrderView, OpsDetailedOrderView, and OpsOrderDetailView (both Retail & CTV).
 *   - TC04 (Preserve Legacy Saved Order Source): Opening an existing saved order in OpsOrderDetailView
 *          keeps its saved customerSource 100% intact (both non-empty and legacy empty ""), never mutating on open.
 *   - TC05 (Strict Hygiene Gate): ZERO Unicode Emoji & ZERO external CDN across all owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
const MISSING_SOURCE_REMINDER = 'Hồ sơ khách chưa có Nguồn khách — vui lòng chọn bổ sung (*)';

const SUP_KOI = {
  supplierId: 'sup_koi_v63',
  supplierCode: 'KS_KOI_DN',
  name: 'KOI RESORT & RESIDENCE ĐÀ NẴNG',
  supplierName: 'KOI RESORT & RESIDENCE ĐÀ NẴNG',
  serviceType: 'hotel',
  region: 'Đà Nẵng',
  bookingEmail: 'res3@koiresortdanang.com',
  bookingCcEmails: ['sales@koiresortdanang.com'],
  emailVerifiedStatus: 'Đã xác minh',
  emailVerified: true,
  roomTypes: ['Deluxe Studio'],
  catalogProducts: []
};

const RETAIL_CUSTOMERS = [
  {
    customerId: 'cus_ret_a',
    profileCode: 'K1001',
    customerType: 'RETAIL',
    name: 'Nguyễn Văn A',
    defaultGuestRepName: 'Nguyễn Văn A',
    phone: '0905111001',
    customerSource: 'fanpage'
  },
  {
    customerId: 'cus_ret_b',
    profileCode: 'K1002',
    customerType: 'RETAIL',
    name: 'Trần Thị B',
    defaultGuestRepName: 'Trần Thị B',
    phone: '0905111002',
    customerSource: 'zalo_oa'
  },
  {
    customerId: 'cus_ret_c',
    profileCode: 'K1003',
    customerType: 'RETAIL',
    name: 'Lê Hoàng C',
    defaultGuestRepName: 'Lê Hoàng C',
    phone: '0905111003',
    customerSource: ''
  }
];

const PARTNER_CUSTOMERS = [
  {
    customerId: 'cus_ctv_a',
    profileCode: 'C2001',
    customerType: 'CTV',
    name: 'An Travel',
    ctvName: 'An Travel',
    phone: '0912222001',
    customerSource: 'tiktok'
  },
  {
    customerId: 'cus_ctv_b',
    profileCode: 'D2002',
    customerType: 'AGENCY',
    name: 'Biển Xanh Agency',
    ctvName: 'Biển Xanh Agency',
    phone: '0912222002',
    customerSource: 'personal'
  },
  {
    customerId: 'cus_ctv_c',
    profileCode: 'C2003',
    customerType: 'CTV',
    name: 'CTV Chưa Có Nguồn',
    ctvName: 'CTV Chưa Có Nguồn',
    phone: '0912222003'
  }
];

const ALL_CUSTOMERS = [...RETAIL_CUSTOMERS, ...PARTNER_CUSTOMERS];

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

function makeSavedOrder(overrides = {}) {
  return {
    orderCode: 'TIMESBK3826',
    orderName: 'KOI RESORT & RESIDENCE ĐÀ NẴNG',
    status: 'unpaid',
    pricingStatus: 'COMPLETE',
    dataEnv: 'live',
    bookingDate: '2026-12-30',
    createdAt: '2026-12-30T04:31:00.000Z',
    customerType: 'RETAIL',
    customerId: 'cus_ret_a',
    retailCustomerId: 'cus_ret_a',
    retailCustomerName: 'Nguyễn Văn A',
    retailProfileCode: 'K1001',
    guestRepName: 'Nguyễn Văn A',
    guestPhone: '0905111001',
    customerSource: 'fanpage',
    salesUid: 'uid_nv002',
    salesStaffId: 'NV002',
    salesEmail: 'linh.nguyen@timestravel.vn',
    salesName: 'NV002 · Nguyễn Thị Phương Linh',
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

function makeSavedItems() {
  return [{
    itemId: 'item_koi_v63',
    serviceType: 'hotel',
    supplierCode: SUP_KOI.supplierCode,
    supplierName: SUP_KOI.name,
    supplierCodeRef: 'TEST',
    supplierCodes: ['TEST'],
    verifiedSupplierEmail: SUP_KOI.bookingEmail,
    supplierCc: SUP_KOI.bookingCcEmails,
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
      unitSell: 23000,
      unitNet: 23000,
      netStatus: 'set'
    }],
    surcharges: [],
    uncFiles: []
  }];
}

// ============================================================================
// TC01: Desktop Wide Layout (IMG_10) — 1340px / 1360px & NVPT col >= 200px
// ============================================================================
test('v6.11.63 [TC01] Desktop Order Detail wide layout: .ops-detail-wrap >= 1340px, .ops-view-host.is-wide-detail >= 1360px, NVPT col >= 200px, mount/destroy class toggle', withDom(1366, 768, async (win, doc) => {
  const cssSrc = readRepo('assets/ops-workspace.css');
  const detailWrapMatch = /\.ops-detail-wrap\s*\{[^}]*max-width:\s*(\d+)px/i.exec(cssSrc);
  assert.ok(detailWrapMatch, '.ops-detail-wrap max-width rule must exist');
  assert.ok(Number(detailWrapMatch[1]) >= 1340, `.ops-detail-wrap max-width must be >= 1340px (got ${detailWrapMatch[1]}px)`);

  const defaultHostMatch = /\.ops-view-host\s*\{[^}]*max-width:\s*(\d+)px/i.exec(cssSrc);
  assert.ok(defaultHostMatch && Number(defaultHostMatch[1]) === 1120, 'Default .ops-view-host must remain 1120px for other views');

  const wideHostMatch = /\.ops-view-host\.is-wide-detail\s*,\s*\.ops-view-host:has\(\.ops-detail-wrap\)\s*\{[^}]*max-width:\s*(\d+)px/i.exec(cssSrc);
  assert.ok(wideHostMatch, '.ops-view-host.is-wide-detail, .ops-view-host:has(.ops-detail-wrap) rule must exist');
  assert.ok(Number(wideHostMatch[1]) >= 1360, `Wide detail host max-width must be >= 1360px (got ${wideHostMatch[1]}px)`);

  const detailJsSrc = readRepo('src/views/ops/OpsOrderDetailView.js');
  const assigneeGridMatch = /\.ops-od-v62-cust-grid\.is-desktop\.is-has-assignee\s*\{[^}]*grid-template-columns:\s*([^;]+);/i.exec(detailJsSrc);
  assert.ok(assigneeGridMatch, '.ops-od-v62-cust-grid.is-desktop.is-has-assignee rule must exist');
  const cols = assigneeGridMatch[1].match(/minmax\(\s*(\d+)px\s*,\s*[\d.]+fr\s*\)/g) || [];
  assert.equal(cols.length, 6, 'Desktop customer grid with assignee must define 6 columns');
  const col6MinPx = Number(/minmax\(\s*(\d+)px/i.exec(cols[5])[1]);
  assert.ok(col6MinPx >= 200, `Column 6 (Nhân viên phụ trách) min width must be >= 200px (got ${col6MinPx}px)`);

  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  host.className = 'ops-view-host';
  root.appendChild(host);
  doc.body.appendChild(root);

  const destroy = renderOpsOrderDetailView(host, {
    doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, isFounderViewer: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: {
      async getOrderDetail() { return { ok: true, order: makeSavedOrder(), items: makeSavedItems(), uncAlerts: [] }; },
      async listSuppliers() { return { ok: true, suppliers: [SUP_KOI] }; },
      async listCustomers() { return { ok: true, customers: ALL_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });

  assert.equal(host.classList.contains('is-wide-detail'), true, 'Mount must add is-wide-detail class to hostEl');
  await tick(70);

  const assigneePill = host.querySelector('[data-order-info-field="assignee"] .ops-od-v59-cust-readonly-pill');
  assert.ok(assigneePill, 'Nhân viên phụ trách pill must render for Founder');
  assert.ok(assigneePill.textContent.includes('NV002 · Nguyễn Thị Phương Linh'));

  destroy();
  assert.equal(host.classList.contains('is-wide-detail'), false, 'destroy() must remove is-wide-detail class from hostEl');
  root.remove();
}));

// ============================================================================
// TC02: Modal "+ Tạo khách mới" strictly 2 Loại khách options & NO default 'company'
// ============================================================================
test('v6.11.63 [TC02] Modal "+ Tạo khách mới": strictly 2 Loại khách (Khách lẻ, CTV/Đại lý), AGENCY->CTV, default Nguồn khách "" (never company)', withDom(1366, 768, async (win, doc) => {
  const { openOrderCreateCustomerModal, renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  // 1) Direct call to openOrderCreateCustomerModal with initialCustomerType='AGENCY' & no initialCustomerSource
  let createCalls = 0;
  const directModal = openOrderCreateCustomerModal({
    doc,
    initialCustomerType: 'AGENCY',
    client: {
      async createCustomer() { createCalls += 1; return { ok: true }; }
    }
  });
  try {
    const typeSel = directModal.dialog.querySelector('[data-modal-field="customerType"]');
    const typeOpts = Array.from(typeSel.options).map((o) => [o.value, o.textContent.trim()]);
    assert.deepEqual(typeOpts, [
      ['RETAIL', 'Khách lẻ'],
      ['CTV', 'CTV/Đại lý']
    ], 'Modal Loại khách must have strictly 2 options without duplicate Đại lý');
    assert.equal(typeSel.value, 'CTV', 'initialCustomerType=AGENCY must map to CTV');

    const srcSel = directModal.dialog.querySelector('[data-modal-field="customerSource"]');
    assert.equal(srcSel.value, '', 'Modal Nguồn khách must default to "" (not company)');
    assert.equal(srcSel.options[0].textContent.trim(), 'Chọn nguồn khách');

    // Trying to submit without picking Nguồn khách must fail validation
    directModal.dialog.querySelector('[data-modal-field="name"]').value = 'Khách Test';
    directModal.dialog.querySelector('[data-modal-field="phone"]').value = '0905123456';
    directModal.dialog.querySelector('[data-action="submit-create-customer-modal"]').click();
    await tick(25);
    assert.equal(createCalls, 0, 'Submitting modal without Nguồn khách must be blocked');
    assert.equal(directModal.dialog.querySelector('[data-modal-error="true"]').hidden, false);
  } finally {
    directModal.close();
  }

  // 2) Opening modal from Quick Order & Detailed Order starts with "" Nguồn khách & 2 Loại khách options
  for (const mode of ['quick', 'detailed']) {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    let dispose;
    if (mode === 'quick') {
      dispose = renderOpsQuickOrderView(host, {
        doc,
        actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
        state: { suppliersCache: [SUP_KOI], catalogHotels: [] },
        client: { listSuppliers: async () => ({ suppliers: [SUP_KOI] }) },
        onToast() {}
      }, {});
    } else {
      const h = renderOpsDetailedOrderView(host, {
        doc,
        actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
        state: { suppliersCache: [SUP_KOI] },
        client: { listSuppliers: async () => ({ suppliers: [SUP_KOI] }) },
        onToast() {}
      }, {});
      dispose = () => h.destroy();
    }
    try {
      const formTypeSel = host.querySelector('select[data-field="customerType"]');
      assert.equal(formTypeSel.options.length, 2, `${mode} form customerType select must have strictly 2 options`);

      host.querySelector('[data-action="open-create-customer"], [data-action="quick-create-customer"]').click();
      await tick(20);
      const modal = doc.querySelector('[data-create-customer-modal="true"]');
      assert.ok(modal, `${mode} modal must open`);
      const mType = modal.querySelector('[data-modal-field="customerType"]');
      const mSrc = modal.querySelector('[data-modal-field="customerSource"]');
      assert.deepEqual(
        Array.from(mType.options).map((o) => [o.value, o.textContent.trim()]),
        [['RETAIL', 'Khách lẻ'], ['CTV', 'CTV/Đại lý']]
      );
      assert.equal(mSrc.value, '', `${mode} modal Nguồn khách must default to "" (never company)`);
      modal.querySelector('[data-action="close-create-customer-modal"]').click();
    } finally {
      dispose();
      host.remove();
    }
  }

  // 3) Opening modal from Order Detail on legacy empty-source order starts with "" Nguồn khách & 2 Loại khách options
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const detailHost = doc.createElement('div');
  root.appendChild(detailHost);
  doc.body.appendChild(root);
  const disposeDetail = renderOpsOrderDetailView(detailHost, {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, canCreateEditOrder: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: {
      async getOrderDetail() { return { ok: true, order: makeSavedOrder({ customerSource: '' }), items: makeSavedItems(), uncAlerts: [] }; },
      async listSuppliers() { return { ok: true, suppliers: [SUP_KOI] }; },
      async listCustomers() { return { ok: true, customers: ALL_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });
  try {
    await tick(70);
    detailHost.querySelector('[data-action="open-create-customer-modal"]').click();
    await tick(25);
    const modal = doc.querySelector('[data-create-customer-modal="true"]');
    assert.ok(modal);
    const selType = modal.querySelector('[data-cc-field="customerType"]');
    assert.deepEqual(
      Array.from(selType.options).map((o) => [o.value, o.textContent.trim()]),
      [['RETAIL', 'Khách lẻ'], ['CTV', 'CTV/Đại lý']]
    );
    const selSrc = modal.querySelector('[data-cc-field="customerSource"]');
    assert.equal(selSrc.value, '', 'OrderDetail modal Nguồn khách must default to "" (never company)');
    assert.equal(selSrc.options[0].textContent.trim(), 'Chọn nguồn khách');
  } finally {
    disposeDetail();
    root.remove();
  }
}));

// ============================================================================
// TC03: Auto-fill Customer Source from Selected Customer (Quick, Detailed, Detail)
// ============================================================================
for (const viewMode of ['quick', 'detailed']) {
  test(`v6.11.63 [TC03 - ${viewMode}] Selecting Customer A (fanpage) -> B (zalo_oa) -> C (empty) auto-updates Nguồn khách, shows reminder & blocks save until selected`, withDom(1366, 768, async (win, doc) => {
    const toasts = [];
    const savedPayloads = [];
    const client = {
      listSuppliers: async () => ({ suppliers: [SUP_KOI] }),
      listSupplierVouchers: async () => ({ vouchers: [] }),
      listSupplierProducts: async () => ({ products: [] }),
      searchCustomers: async (_q, opts = {}) => {
        if (opts.customerMode === 'CTV_AGENCY') return { customers: PARTNER_CUSTOMERS };
        if (opts.customerType === 'RETAIL') return { customers: RETAIL_CUSTOMERS };
        return { customers: ALL_CUSTOMERS };
      },
      createQuickOrder: async (payload) => {
        savedPayloads.push(payload);
        return { ok: true, orderCode: 'TIMESBK6301', order: { orderCode: 'TIMESBK6301', totalReceivable: 46000 }, items: [{ itemId: 'i1' }] };
      },
      createDetailedOrder: async (payload) => {
        savedPayloads.push(payload);
        return { ok: true, orderCode: 'TIMESBK6302', order: { orderCode: 'TIMESBK6302', totalReceivable: 46000 }, items: [{ itemId: 'i1' }] };
      }
    };

    const host = doc.createElement('div');
    doc.body.appendChild(host);
    let dispose;
    if (viewMode === 'quick') {
      const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
      dispose = renderOpsQuickOrderView(host, {
        doc,
        actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
        state: { suppliersCache: [SUP_KOI], catalogHotels: [] },
        client,
        getHotelRoomTypes: async () => ({ options: ['Deluxe Studio'], hasCatalogRooms: true, loadError: false }),
        onToast: (msg, lvl) => toasts.push({ msg, lvl })
      }, {
        checkIn: '2027-01-02',
        checkOut: '2027-01-04',
        supplier: SUP_KOI,
        supplierCode: SUP_KOI.supplierCode,
        supplierName: SUP_KOI.name,
        roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 23000, unitNet: 20000 }]
      });
    } else {
      const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
      const handle = renderOpsDetailedOrderView(host, {
        doc,
        actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
        state: { suppliersCache: [SUP_KOI] },
        client,
        onToast: (msg, lvl) => toasts.push({ msg, lvl })
      }, {
        items: [{
          serviceType: 'hotel',
          selectedSupplier: SUP_KOI,
          supplierCode: SUP_KOI.supplierCode,
          supplierName: SUP_KOI.name,
          checkIn: '2027-01-02',
          checkOut: '2027-01-04',
          roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 23000, unitNet: 20000 }],
          expanded: true
        }]
      });
      dispose = () => handle.destroy();
    }

    try {
      await tick(30);
      const retailInp = host.querySelector('input[data-field="retailCustomerName"]');
      const retailDd = host.querySelector('[data-retail-crm-dropdown="true"]');
      const srcSel = host.querySelector('select[data-field="customerSource"]');
      const srcHint = host.querySelector('[data-customer-source-hint="true"]');
      const saveBtn = host.querySelector(viewMode === 'quick' ? 'button[data-action="save-only"]' : 'button[data-action="save-order"]');

      // 1) Pick Retail Customer A (fanpage) -> auto-fills fanpage
      retailInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(40);
      let items = Array.from(retailDd.querySelectorAll('button.ops-combo-item'));
      assert.equal(items.length, 3);
      items[0].dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      await tick(20);
      assert.equal(srcSel.value, 'fanpage', `${viewMode}: Customer A must auto-fill fanpage`);
      assert.equal(srcHint.hidden, true);

      // 2) Switch to Retail Customer B (zalo_oa) -> auto-updates to zalo_oa
      retailInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(40);
      items = Array.from(retailDd.querySelectorAll('button.ops-combo-item'));
      items[1].dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      await tick(20);
      assert.equal(srcSel.value, 'zalo_oa', `${viewMode}: switching to Customer B must auto-update to zalo_oa`);
      assert.equal(srcHint.hidden, true);

      // 3) Switch to Retail Customer C (empty source) -> resets to "", shows reminder & blocks save!
      retailInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(40);
      items = Array.from(retailDd.querySelectorAll('button.ops-combo-item'));
      items[2].dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      await tick(20);
      assert.equal(srcSel.value, '', `${viewMode}: Customer C without source must reset Nguồn khách to "" (never old source or company)`);
      assert.equal(srcHint.hidden, false);
      assert.equal(srcHint.textContent.trim(), MISSING_SOURCE_REMINDER);
      assert.ok(toasts.some((t) => t.msg === MISSING_SOURCE_REMINDER));

      saveBtn.click();
      await tick(30);
      assert.equal(savedPayloads.length, 0, `${viewMode}: Save MUST be blocked when Nguồn khách is empty after selecting Customer C`);

      // 4) Switch to CTV/Đại lý and verify Partner A (tiktok) -> Partner B (personal) -> Partner C (empty)
      const typeSel = host.querySelector('select[data-field="customerType"]');
      typeSel.value = 'CTV_AGENCY';
      typeSel.dispatchEvent(new win.Event('change', { bubbles: true }));
      await tick(20);

      const ctvInp = host.querySelector('input[data-field="ctvName"]');
      const partnerDd = host.querySelector('[data-partner-crm-dropdown="true"]');
      ctvInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(40);
      let pItems = Array.from(partnerDd.querySelectorAll('button.ops-combo-item'));
      assert.equal(pItems.length, 3);
      pItems[0].dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      await tick(20);
      assert.equal(srcSel.value, 'tiktok', `${viewMode}: Partner A must auto-fill tiktok`);
      assert.equal(srcHint.hidden, true);

      ctvInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(40);
      pItems = Array.from(partnerDd.querySelectorAll('button.ops-combo-item'));
      pItems[1].dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      await tick(20);
      assert.equal(srcSel.value, 'personal', `${viewMode}: Partner B must auto-update to personal`);

      ctvInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(40);
      pItems = Array.from(partnerDd.querySelectorAll('button.ops-combo-item'));
      pItems[2].dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      await tick(20);
      assert.equal(srcSel.value, '', `${viewMode}: Partner C without source must reset Nguồn khách to ""`);
      assert.equal(srcHint.hidden, false);

      // Select valid source manually -> hint clears & save succeeds
      srcSel.value = 'tiktok';
      srcSel.dispatchEvent(new win.Event('change', { bubbles: true }));
      assert.equal(srcHint.hidden, true);
      saveBtn.click();
      await tick(40);
      assert.equal(savedPayloads.length, 1);
      assert.equal(savedPayloads[0].customerSource, 'tiktok');
    } finally {
      dispose();
      host.remove();
    }
  }));
}

test('v6.11.63 [TC03 - OrderDetail] Sửa đơn: selecting Customer A (fanpage) -> B (zalo_oa) -> C (empty) updates Nguồn khách, shows reminder & blocks save until selected', withDom(1366, 768, async (win, doc) => {
  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const toasts = [];
  const patches = [];

  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);

  const destroy = renderOpsOrderDetailView(host, {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, canCreateEditOrder: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: {
      async getOrderDetail() {
        return { ok: true, order: makeSavedOrder({ customerSource: 'company' }), items: makeSavedItems(), uncAlerts: [] };
      },
      async listSuppliers() { return { ok: true, suppliers: [SUP_KOI] }; },
      async listCustomers() { return { ok: true, customers: ALL_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; },
      async updateOrderHeader(code, patch) {
        patches.push({ code, patch });
        return { ok: true, order: { ...makeSavedOrder(), ...patch } };
      }
    },
    navigate: () => {},
    onToast: (msg, lvl) => toasts.push({ msg, lvl })
  }, { orderCode: 'TIMESBK3826' });

  try {
    await tick(70);
    const srcSel = host.querySelector('select[data-field="customerSource"]');
    const srcHint = host.querySelector('[data-customer-source-hint="true"]');
    const retailInp = host.querySelector('input[data-field="retailCustomerName"]');
    const retailWrap = host.querySelector('[data-customer-picker="retail"]');

    // Initial saved order keeps 'company' untouched
    assert.equal(srcSel.value, 'company');
    assert.equal(srcHint.hidden, true);

    // Pick Retail Customer A (fanpage)
    retailInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
    await tick(50);
    retailWrap.querySelector('[data-customer-option-id="cus_ret_a"]').click();
    await tick(25);
    assert.equal(srcSel.value, 'fanpage');
    assert.equal(srcHint.hidden, true);

    // Switch to Retail Customer B (zalo_oa)
    retailInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
    await tick(50);
    retailWrap.querySelector('[data-customer-option-id="cus_ret_b"]').click();
    await tick(25);
    assert.equal(srcSel.value, 'zalo_oa');
    assert.equal(srcHint.hidden, true);

    // Switch to Retail Customer C (empty source) -> resets to "", shows reminder & blocks save!
    retailInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
    await tick(50);
    retailWrap.querySelector('[data-customer-option-id="cus_ret_c"]').click();
    await tick(25);
    assert.equal(srcSel.value, '', 'OrderDetail must reset Nguồn khách to "" when picked customer has no source');
    assert.equal(srcHint.hidden, false);
    assert.equal(srcHint.textContent.trim(), MISSING_SOURCE_REMINDER);
    assert.ok(toasts.some((t) => t.msg === MISSING_SOURCE_REMINDER));

    host.querySelector('[data-action="save-order-changes"]').click();
    await tick(40);
    assert.equal(patches.length, 0, 'OrderDetail save MUST be blocked until user selects Nguồn khách for Customer C');

    // User manually selects Nguồn Fanpage -> saves cleanly
    srcSel.value = 'fanpage';
    srcSel.dispatchEvent(new win.Event('change', { bubbles: true }));
    assert.equal(srcHint.hidden, true);
    host.querySelector('[data-action="save-order-changes"]').click();
    await tick(50);
    assert.equal(patches.length, 1);
    assert.equal(patches[0].patch.customerSource, 'fanpage');
  } finally {
    destroy();
    root.remove();
  }
}));

// ============================================================================
// TC04: Opening Old Saved Orders Preserves 100% Stored customerSource
// ============================================================================
test('v6.11.63 [TC04] Opening saved order preserves 100% stored customerSource (both non-empty & legacy empty "") without auto-overwriting', withDom(1366, 768, async (win, doc) => {
  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  for (const storedSource of ['personal', '']) {
    const root = doc.createElement('div');
    root.id = 'tt-ops-root';
    const host = doc.createElement('div');
    root.appendChild(host);
    doc.body.appendChild(root);

    // Note: cus_ret_a in ALL_CUSTOMERS has customerSource='fanpage', DIFFERENT from storedSource!
    // Opening the saved order MUST keep storedSource ('personal' or ''), NEVER overwrite with 'fanpage' or 'company'!
    const destroy = renderOpsOrderDetailView(host, {
      doc,
      actor: { email: 'founder@timestravel.vn', isSuperAdmin: true },
      bootstrap: { config: { activeDataEnv: 'live' } },
      client: {
        async getOrderDetail() {
          return {
            ok: true,
            order: makeSavedOrder({ customerId: 'cus_ret_a', retailCustomerId: 'cus_ret_a', customerSource: storedSource }),
            items: makeSavedItems(),
            uncAlerts: []
          };
        },
        async listSuppliers() { return { ok: true, suppliers: [SUP_KOI] }; },
        async listCustomers() { return { ok: true, customers: ALL_CUSTOMERS }; },
        async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
        async listVouchers() { return { ok: true, vouchers: [] }; }
      },
      navigate: () => {},
      onToast: () => {}
    }, { orderCode: 'TIMESBK3826' });

    try {
      await tick(80);
      const srcSel = host.querySelector('select[data-field="customerSource"]');
      assert.equal(srcSel.value, storedSource, `Opening saved order with customerSource="${storedSource}" MUST preserve it untouched`);
    } finally {
      destroy();
      root.remove();
    }
  }
}));

// ============================================================================
// TC05: Strict Hygiene Gate — 0 Unicode Emoji & 0 External CDN
// ============================================================================
test('v6.11.63 [TC05] Hygiene Gate: 0 Unicode Emoji & 0 External CDN across all owned files', () => {
  const ownedFiles = [
    'assets/ops-workspace.css',
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsDetailedOrderView.js',
    'src/views/ops/OpsOrderDetailView.js',
    'src/views/ops/OpsOrderDetailInlineEditor.js',
    'tests/v61163_t35_rev_orders_ui.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
