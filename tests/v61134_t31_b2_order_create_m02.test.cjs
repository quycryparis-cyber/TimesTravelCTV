'use strict';

/**
 * Times Travel CTV v6.11.34 (Thẻ 31 — Batch 2/2 — Worker w2-order-create-m02)
 * Happy DOM E2E & Contract Test Suite covering M02 [2.1] & [2.2] on BOTH
 * OpsQuickOrderView.js & OpsDetailedOrderView.js:
 *   1. Hygiene: Zero Unicode Emoji & Zero External CDN
 *   2. Exact 2 customerType options: 'Khách lẻ' (RETAIL) | 'Cộng tác viên/Đại lý' (CTV_AGENCY)
 *      (NO separate 3rd CTV / Đại lý option)
 *   3. Mutual exclusion:
 *      - RETAIL -> ONLY retail combobox visible; CTV/Agency combobox hidden + disabled + empty
 *      - CTV_AGENCY -> ONLY shared CTV/Agency combobox visible (includes both CTV & Agency in scope);
 *        retail combobox hidden + disabled + empty
 *      - Clicking/focusing combobox drops down actor's scoped list immediately & supports search by name, phone, or C/D/K code
 *   4. Switching customer type clears ALL mismatched links (ctvUid, ctvName, ctvProfileCode, partnerCustomerId, agencyId, retailCustomerId)
 *      and emits backward-compatible payload customerType ('RETAIL' | 'CTV' | 'AGENCY')
 *   5. Selecting a suggestion in 'Khách nhận phòng *' NEVER auto-switches 'Loại khách' (both directions)
 *      and keeps guestRepName / guestPhone as independent inputs
 *   6. Inline '+ Tạo mới' works without cross-Sales blocking (backend links verified duplicate phone to shared root customerId)
 *   7. 100% 'COD' -> 'CODE' and 'Nhập COD' -> 'Nhập CODE' (0 COD label/placeholder remnants)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

async function waitFor(fn, { timeout = 2500, step = 15, label = 'condition' } = {}) {
  const started = Date.now();
  for (;;) {
    let val;
    try { val = fn(); } catch (_) { val = false; }
    if (val) return val;
    if (Date.now() - started > timeout) throw new Error(`waitFor timeout: ${label}`);
    await tick(step);
  }
}

const MOCK_SUPPLIER = {
  supplierCode: 'KS_SHILLA',
  name: 'Shilla Monogram Đà Nẵng',
  supplierName: 'Shilla Monogram Đà Nẵng',
  serviceType: 'hotel',
  region: 'Đà Nẵng',
  bookingEmail: 'booking@shilla.invalid',
  emailVerified: true,
  catalogProducts: []
};

const SCOPED_CUSTOMERS = [
  {
    customerId: 'cust_ret_1',
    profileCode: 'K0015',
    customerType: 'RETAIL',
    aliasName: 'Trần Minh Quân',
    defaultGuestRepName: 'Trần Minh Quân',
    phone: '0911222333',
    email: 'quan@example.invalid'
  },
  {
    customerId: 'cust_ctv_1',
    profileCode: 'C0008',
    customerType: 'CTV',
    ctvUid: 'uid_ctv_8',
    ctvName: 'CTV Ngọc Lan',
    aliasName: 'CTV Ngọc Lan',
    defaultGuestRepName: 'CTV Ngọc Lan',
    phone: '0908111222',
    email: 'lan@ctv.invalid'
  },
  {
    customerId: 'cust_ag_9',
    profileCode: 'D0009',
    customerType: 'AGENCY',
    ctvUid: 'uid_ag_9',
    ctvName: 'Đại lý Biển Xanh',
    aliasName: 'Đại lý Biển Xanh',
    defaultGuestRepName: 'Đại lý Biển Xanh',
    phone: '0909333444',
    email: 'sales@bienxanh.invalid'
  }
];

function createDomEnv(width = 1366, height = 860) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
  const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
  const prev = {};
  for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
  globalThis.window = win;
  globalThis.document = win.document;
  for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage']) {
    if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
  }
  async function close() {
    for (const k of keys) {
      if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
      else delete globalThis[k];
    }
    try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
  }
  return { win, doc: win.document, close };
}

function makeSearchCustomersMock(rec) {
  return async (q = '', opts = {}) => {
    rec.searchCalls.push({ q, opts });
    const reqType = String(opts?.customerType || 'ALL').toUpperCase();
    const list = SCOPED_CUSTOMERS.filter((c) => {
      if (reqType === 'RETAIL') return c.customerType === 'RETAIL';
      if (reqType === 'CTV') return c.customerType === 'CTV';
      if (reqType === 'AGENCY') return c.customerType === 'AGENCY';
      return true; // 'ALL' returns full actor-scoped list (RETAIL + CTV + AGENCY)
    });
    return { ok: true, customers: list };
  };
}

// ============================================================================
// 1. Hygiene Check (0 Emoji, 0 External CDN)
// ============================================================================
test('v6.11.34 [T31-M02-01] Hygiene: 0 Unicode Emoji & 0 External CDN in owned M02 files', () => {
  for (const rel of [
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsDetailedOrderView.js',
    'tests/v61134_t31_b2_order_create_m02.test.cjs'
  ]) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});

// ============================================================================
// 2. OpsQuickOrderView — M02 [2.1]: 2 options, mutual exclusion, scoped combobox
// ============================================================================
test('v6.11.34 [T31-M02-02] OpsQuickOrderView: exact 2 customerType options, strict mutual exclusion & scoped combobox dropdowns (K / C / D)', async () => {
  const env = createDomEnv();
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const host = env.doc.createElement('div');
  env.doc.body.appendChild(host);
  const rec = { searchCalls: [], createdOrders: [], toasts: [] };

  const dispose = renderOpsQuickOrderView(host, {
    doc: env.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', staffId: 'NV010' },
    bootstrap: { actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' }, config: { activeDataEnv: 'pilot' } },
    state: { suppliersCache: [MOCK_SUPPLIER], catalogHotels: [] },
    client: {
      listSuppliers: async () => ({ suppliers: [MOCK_SUPPLIER] }),
      listSupplierVouchers: async () => ({ vouchers: [] }),
      listSupplierProducts: async () => ({ products: [] }),
      searchCustomers: makeSearchCustomersMock(rec)
    },
    onToast: (msg, type) => rec.toasts.push({ msg, type }),
    getHotelRoomTypes: async () => ({ options: ['Deluxe Ocean'], hasCatalogRooms: true, loadError: false })
  }, {});

  try {
    // 1. Exact 2 options on Loại khách
    const sel = host.querySelector('select[data-field="customerType"]');
    assert.ok(sel);
    const opts = Array.from(sel.options).map((o) => ({ value: o.value, text: o.textContent.trim() }));
    assert.deepEqual(opts, [
      { value: 'RETAIL', text: 'Khách lẻ' },
      { value: 'CTV_AGENCY', text: 'Cộng tác viên/Đại lý' }
    ]);

    // 2. Default RETAIL: retail picker visible & enabled; partner picker HIDDEN + disabled + empty
    const retailPicker = host.querySelector('[data-customer-picker="retail"]');
    const partnerPicker = host.querySelector('[data-customer-picker="partner"]');
    const retailInp = host.querySelector('input[data-field="retailCustomerName"]');
    const partnerInp = host.querySelector('input[data-field="ctvName"]');

    assert.equal(retailPicker.hidden, false);
    assert.equal(retailInp.disabled, false);
    assert.equal(partnerPicker.hidden, true);
    assert.equal(partnerPicker.style.display, 'none');
    assert.equal(partnerInp.disabled, true);
    assert.equal(partnerInp.value, '');

    // Focus/click retail combobox -> immediately lists actor's RETAIL customers only (K0015), excludes CTV/Agency
    retailInp.dispatchEvent(new env.win.Event('focus', { bubbles: true }));
    const retailItems = await waitFor(
      () => {
        const items = host.querySelectorAll('[data-retail-crm-dropdown="true"] button.ops-combo-item');
        return items.length > 0 ? Array.from(items) : null;
      },
      { label: 'quick retail combobox items' }
    );
    assert.equal(retailItems.length, 1);
    assert.ok(retailItems[0].textContent.includes('K0015'));
    assert.equal(retailItems.some((el) => el.textContent.includes('C0008') || el.textContent.includes('D0009')), false);

    // 3. Switch to CTV_AGENCY: partner picker visible & enabled; retail picker HIDDEN + disabled + empty
    sel.value = 'CTV_AGENCY';
    sel.dispatchEvent(new env.win.Event('change', { bubbles: true }));
    assert.equal(retailPicker.hidden, true);
    assert.equal(retailPicker.style.display, 'none');
    assert.equal(retailInp.disabled, true);
    assert.equal(retailInp.value, '');
    assert.equal(partnerPicker.hidden, false);
    assert.equal(partnerInp.disabled, false);

    // Focus partner combobox -> lists BOTH CTV (C0008) & Agency (D0009) in scope, excludes RETAIL (K0015)
    partnerInp.dispatchEvent(new env.win.Event('focus', { bubbles: true }));
    const partnerItems = await waitFor(
      () => {
        const items = host.querySelectorAll('[data-partner-crm-dropdown="true"] button.ops-combo-item');
        return items.length >= 2 ? Array.from(items) : null;
      },
      { label: 'quick shared CTV+Agency combobox items' }
    );
    const partnerTexts = partnerItems.map((el) => el.textContent);
    assert.ok(partnerTexts.some((t) => t.includes('C0008')));
    assert.ok(partnerTexts.some((t) => t.includes('D0009')));
    assert.equal(partnerTexts.some((t) => t.includes('K0015')), false);

    // Search by Agency code 'D0009' filters down to Agency
    partnerInp.value = 'D0009';
    partnerInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
    const filteredPartner = await waitFor(
      () => {
        const items = host.querySelectorAll('[data-partner-crm-dropdown="true"] button.ops-combo-item');
        return items.length === 1 && items[0].textContent.includes('D0009') ? items[0] : null;
      },
      { label: 'quick filter partner by D0009' }
    );
    assert.ok(filteredPartner.textContent.includes('Đại lý Biển Xanh'));
  } finally {
    dispose();
    await env.close();
  }
});

// ============================================================================
// 3. OpsQuickOrderView — M02 [2.2]: Link clearing, Guest suggestion no-switch, Create no-cross-block, CODE label
// ============================================================================
test('v6.11.34 [T31-M02-03] OpsQuickOrderView: switch wipes stale links, guest suggestion never changes customerType, create links shared root ID, 100% CODE label', async () => {
  const env = createDomEnv();
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const host = env.doc.createElement('div');
  env.doc.body.appendChild(host);
  const rec = { searchCalls: [], createdOrders: [], createdCustomers: [], toasts: [] };

  const dispose = renderOpsQuickOrderView(host, {
    doc: env.doc,
    actor: { email: 'sales2@timestravel.vn', staffRole: 'sales', staffId: 'NV011' },
    bootstrap: { actor: { email: 'sales2@timestravel.vn', staffRole: 'sales' }, config: { activeDataEnv: 'pilot' } },
    state: { suppliersCache: [MOCK_SUPPLIER], catalogHotels: [] },
    client: {
      listSuppliers: async () => ({ suppliers: [MOCK_SUPPLIER] }),
      listSupplierVouchers: async () => ({ vouchers: [] }),
      listSupplierProducts: async () => ({ products: [] }),
      searchCustomers: makeSearchCustomersMock(rec),
      createCustomer: async (cust) => {
        rec.createdCustomers.push(cust);
        return {
          ok: true,
          linkedToExistingMaster: true,
          notice: 'Đã có hồ sơ khách trong hệ thống — đã tự động liên kết với tên riêng của bạn.',
          customer: {
            customerId: 'root_shared_master_99',
            profileCode: cust.customerType === 'RETAIL' ? 'K0099' : 'C0099',
            customerType: cust.customerType,
            aliasName: cust.aliasName || cust.name,
            defaultGuestRepName: cust.defaultGuestRepName || cust.name,
            ctvName: cust.ctvName || '',
            phone: cust.phone
          }
        };
      },
      createQuickOrder: async (payload) => {
        rec.createdOrders.push(payload);
        return {
          ok: true,
          order: { orderCode: 'TIMESBK9101', totalReceivable: payload.totalReceivable || 5000000, remainingReceivable: 5000000, actualReceived: 0 },
          items: [{ itemId: 'it_1' }]
        };
      }
    },
    onToast: (msg, type) => rec.toasts.push({ msg, type }),
    getHotelRoomTypes: async () => ({ options: ['Deluxe Ocean'], hasCatalogRooms: true, loadError: false })
  }, {
    supplier: MOCK_SUPPLIER,
    supplierCode: MOCK_SUPPLIER.supplierCode,
    supplierName: MOCK_SUPPLIER.name,
    roomLines: [{ roomName: 'Deluxe Ocean', qty: 1, unitSell: 2500000, unitNet: 2000000 }]
  });

  try {
    // 1. 100% CODE label & placeholder (0 COD anywhere in rendered UI)
    const codeLbl = host.querySelector('[data-field-label="supplierCodeRef"]');
    const codeInp = host.querySelector('input[data-field="supplierCodeRef"]');
    assert.equal(codeLbl.textContent.trim(), 'CODE');
    assert.equal(codeInp.placeholder, 'Nhập CODE');
    assert.equal(/\bCOD\b/.test(host.textContent), false, 'QuickOrder textContent must have 0 COD');
    assert.equal(/Nhập COD\b/.test(host.innerHTML), false, 'QuickOrder innerHTML must have 0 Nhập COD');

    codeInp.value = 'CONF-Q-7788';
    codeInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));

    // 2. In RETAIL mode, picking a CTV suggestion on 'Khách nhận phòng *' MUST NOT switch Loại khách!
    const sel = host.querySelector('select[data-field="customerType"]');
    const guestInp = host.querySelector('input[data-field="guestRepName"]');
    const phoneInp = host.querySelector('input[data-field="guestPhone"]');

    guestInp.value = 'Ngọc Lan';
    guestInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
    const ctvGuestOpt = await waitFor(
      () => Array.from(host.querySelectorAll('[data-guest-crm-dropdown="true"] .ops-combo-item')).find((el) => el.textContent.includes('CTV Ngọc Lan')),
      { label: 'guest suggestion carrying CTV record' }
    );
    ctvGuestOpt.dispatchEvent(new env.win.MouseEvent('mousedown', { bubbles: true }));
    assert.equal(sel.value, 'RETAIL', 'Picking a CTV suggestion in Khách nhận phòng must NEVER change customerType from RETAIL');
    assert.equal(host.querySelector('[data-customer-picker="partner"]').hidden, true);
    assert.equal(guestInp.value, 'CTV Ngọc Lan');
    assert.equal(phoneInp.value, '0908111222');

    // 3. Create new Retail customer via single "+ Tạo khách mới" button (Thẻ 32 M09-E removed duplicate "+ Tạo mới")
    host.querySelector('[data-action="open-create-customer"]').click();
    const newRetName = host.querySelector('input[data-field="newRetailName"]');
    const newRetPhone = host.querySelector('input[data-field="newRetailPhone"]');
    newRetName.value = 'Anh Minh Sales B';
    newRetPhone.value = '0911222333';
    host.querySelector('[data-action="save-new-retail"]').click();
    await waitFor(() => host.querySelector('input[data-field="retailCustomerName"]').value.includes('K0099'), { label: 'new retail linked to shared master' });
    assert.equal(rec.createdCustomers[0].customerType, 'RETAIL');
    assert.ok(rec.toasts.some((t) => t.msg.includes('tự động liên kết')));

    // 4. Switch to CTV_AGENCY -> MUST wipe retailCustomerId; select Agency (D0009)
    sel.value = 'CTV_AGENCY';
    sel.dispatchEvent(new env.win.Event('change', { bubbles: true }));
    const partnerInp = host.querySelector('input[data-field="ctvName"]');
    partnerInp.dispatchEvent(new env.win.Event('focus', { bubbles: true }));
    const agencyOpt = await waitFor(
      () => Array.from(host.querySelectorAll('[data-partner-crm-dropdown="true"] button.ops-combo-item')).find((el) => el.textContent.includes('D0009')),
      { label: 'select Agency D0009' }
    );
    agencyOpt.dispatchEvent(new env.win.MouseEvent('mousedown', { bubbles: true }));
    assert.equal(sel.value, 'CTV_AGENCY');
    assert.ok(partnerInp.value.includes('Đại lý Biển Xanh'));

    // 5. In CTV_AGENCY mode, picking a RETAIL suggestion on 'Khách nhận phòng *' MUST NOT switch Loại khách or clear Agency!
    guestInp.value = 'Trần Minh';
    guestInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
    const retGuestOpt = await waitFor(
      () => Array.from(host.querySelectorAll('[data-guest-crm-dropdown="true"] .ops-combo-item')).find((el) => el.textContent.includes('Trần Minh Quân')),
      { label: 'guest suggestion carrying RETAIL record' }
    );
    retGuestOpt.dispatchEvent(new env.win.MouseEvent('mousedown', { bubbles: true }));
    assert.equal(sel.value, 'CTV_AGENCY', 'Picking RETAIL guest suggestion must NEVER change customerType from CTV_AGENCY');
    assert.equal(guestInp.value, 'Trần Minh Quân');
    assert.ok(partnerInp.value.includes('Đại lý Biển Xanh'));

    // 6. Save order -> backward-compatible payload: customerType='AGENCY', customerMode='CTV_AGENCY', retailCustomerId='', agencyId='cust_ag_9', supplierCodeRef='CONF-Q-7788'
    host.querySelector('[data-action="save-only"]').click();
    await waitFor(() => rec.createdOrders.length === 1, { label: 'quick order submitted in CTV_AGENCY mode' });
    const p1 = rec.createdOrders[0];
    assert.equal(p1.customerMode, 'CTV_AGENCY');
    assert.equal(p1.customerType, 'AGENCY');
    assert.equal(p1.partnerCustomerId, 'cust_ag_9');
    assert.equal(p1.agencyId, 'cust_ag_9');
    assert.equal(p1.retailCustomerId, '');
    assert.equal(p1.ctvUid, 'uid_ag_9');
    assert.equal(p1.guestRepName, 'Trần Minh Quân');
    assert.equal(p1.item.supplierCodeRef, 'CONF-Q-7788');

    // 7. Switch back to RETAIL -> MUST wipe ALL partner/agency/CTV links immediately!
    sel.value = 'RETAIL';
    sel.dispatchEvent(new env.win.Event('change', { bubbles: true }));
    host.querySelector('[data-action="save-only"]').click();
    await waitFor(() => rec.createdOrders.length === 2, { label: 'quick order submitted after switching back to RETAIL' });
    const p2 = rec.createdOrders[1];
    assert.equal(p2.customerMode, 'RETAIL');
    assert.equal(p2.customerType, 'RETAIL');
    assert.equal(p2.ctvUid, '');
    assert.equal(p2.ctvName, '');
    assert.equal(p2.ctvProfileCode, '');
    assert.equal(p2.partnerCustomerId, '');
    assert.equal(p2.agencyId, '');
  } finally {
    dispose();
    await env.close();
  }
});

// ============================================================================
// 4. OpsDetailedOrderView — M02 [2.1] & [2.2] & 100% CODE label
// ============================================================================
test('v6.11.34 [T31-M02-04] OpsDetailedOrderView: exact 2 options, mutual exclusion, scoped comboboxes, link clearing, guest suggestion no-switch, create no-cross-block, 100% CODE', async () => {
  const env = createDomEnv();
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = env.doc.createElement('div');
  env.doc.body.appendChild(host);
  const rec = { searchCalls: [], createdOrders: [], createdCustomers: [], toasts: [] };

  const handle = renderOpsDetailedOrderView(host, {
    doc: env.doc,
    actor: { email: 'sales2@timestravel.vn', staffRole: 'sales', staffId: 'NV011' },
    state: { suppliersCache: [MOCK_SUPPLIER] },
    client: {
      listSuppliers: async () => ({ suppliers: [MOCK_SUPPLIER] }),
      listSupplierVouchers: async () => ({ vouchers: [] }),
      listSupplierProducts: async () => ({ products: [] }),
      searchCustomers: makeSearchCustomersMock(rec),
      createCustomer: async (cust) => {
        rec.createdCustomers.push(cust);
        return {
          ok: true,
          linkedToExistingMaster: true,
          notice: 'Đã có hồ sơ khách trong hệ thống — đã tự động liên kết với tên riêng của bạn.',
          customer: {
            customerId: 'root_shared_partner_88',
            profileCode: cust.customerType === 'AGENCY' ? 'D0088' : 'C0088',
            customerType: cust.customerType,
            aliasName: cust.aliasName || cust.name,
            ctvName: cust.ctvName || cust.name,
            ctvUid: 'uid_partner_88',
            phone: cust.phone
          }
        };
      },
      createDetailedOrder: async (payload) => {
        rec.createdOrders.push(payload);
        return { ok: true, orderCode: 'TIMESBK9202', order: { orderCode: 'TIMESBK9202' } };
      }
    },
    onToast: (msg, type) => rec.toasts.push({ msg, type })
  }, {
    items: [{
      serviceType: 'hotel',
      supplierCode: MOCK_SUPPLIER.supplierCode,
      supplierName: MOCK_SUPPLIER.name,
      selectedSupplier: MOCK_SUPPLIER,
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      roomLines: [{ roomName: 'Deluxe Ocean', qty: 1, unitSell: 3000000, unitNet: 2500000 }],
      expanded: true
    }]
  });

  try {
    // 1. Exact 2 customerType options
    const sel = host.querySelector('select[data-field="customerType"]');
    assert.ok(sel);
    const opts = Array.from(sel.options).map((o) => ({ value: o.value, text: o.textContent.trim() }));
    assert.deepEqual(opts, [
      { value: 'RETAIL', text: 'Khách lẻ' },
      { value: 'CTV_AGENCY', text: 'Cộng tác viên/Đại lý' }
    ]);

    // 2. 100% CODE label & placeholder (0 COD in rendered UI)
    const codeLbl = host.querySelector('[data-field-label="supplierCodeRef"]');
    const codeInp = host.querySelector('input[data-field="supplierCodeRef"]');
    assert.equal(codeLbl.textContent.trim(), 'CODE');
    assert.equal(codeInp.placeholder, 'Nhập CODE');
    assert.equal(/\bCOD\b/.test(host.textContent), false, 'DetailedOrder textContent must have 0 COD');
    assert.equal(/Nhập COD\b/.test(host.innerHTML), false, 'DetailedOrder innerHTML must have 0 Nhập COD');

    codeInp.value = 'CONF-D-5566';
    codeInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));

    // 3. Default RETAIL: retail picker visible & enabled; partner picker HIDDEN + disabled
    const retailPicker = host.querySelector('[data-customer-picker="retail"]');
    const partnerPicker = host.querySelector('[data-customer-picker="partner"]');
    const retailInp = host.querySelector('input[data-field="retailCustomerName"]');
    const partnerInp = host.querySelector('input[data-field="ctvName"]');
    const guestInp = host.querySelector('input[data-field="guestRepName"]');
    const phoneInp = host.querySelector('input[data-field="guestPhone"]');

    assert.equal(retailPicker.hidden, false);
    assert.equal(retailInp.disabled, false);
    assert.equal(partnerPicker.hidden, true);
    assert.equal(partnerPicker.style.display, 'none');
    assert.equal(partnerInp.disabled, true);
    assert.equal(partnerInp.value, '');

    // Click retail combobox -> shows actor's RETAIL customer K0015 only -> select it
    retailInp.dispatchEvent(new env.win.Event('click', { bubbles: true }));
    const retItem = await waitFor(
      () => host.querySelector('[data-retail-crm-dropdown="true"] button.ops-combo-item'),
      { label: 'detailed retail combobox item' }
    );
    assert.ok(retItem.textContent.includes('K0015'));
    retItem.dispatchEvent(new env.win.MouseEvent('mousedown', { bubbles: true }));
    assert.ok(retailInp.value.includes('K0015'));

    // 4. In RETAIL mode, picking a CTV suggestion on 'Khách nhận phòng *' MUST NOT switch Loại khách!
    guestInp.value = 'Ngọc Lan';
    guestInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
    const guestCtvOpt = await waitFor(
      () => Array.from(host.querySelectorAll('[data-guest-crm-dropdown="true"] .ops-combo-item')).find((el) => el.textContent.includes('CTV Ngọc Lan')),
      { label: 'detailed guest suggestion carrying CTV record' }
    );
    guestCtvOpt.dispatchEvent(new env.win.MouseEvent('mousedown', { bubbles: true }));
    assert.equal(sel.value, 'RETAIL', 'DetailedOrder: Picking CTV suggestion in Khách nhận phòng must NEVER change customerType');
    assert.equal(partnerPicker.hidden, true);
    assert.equal(guestInp.value, 'CTV Ngọc Lan');
    assert.equal(phoneInp.value, '0908111222');

    // 5. Switch to CTV_AGENCY -> wipes retailCustomerId, hides retail picker, shows shared CTV/Agency picker
    sel.value = 'CTV_AGENCY';
    sel.dispatchEvent(new env.win.Event('change', { bubbles: true }));
    assert.equal(retailPicker.hidden, true);
    assert.equal(retailInp.disabled, true);
    assert.equal(retailInp.value, '');
    assert.equal(partnerPicker.hidden, false);
    assert.equal(partnerInp.disabled, false);

    // Create new Agency via single "+ Tạo khách mới" button (Thẻ 32 M09-E removed duplicate "+ Tạo mới")
    host.querySelector('[data-action="quick-create-customer"]').click();
    const subSel = host.querySelector('select[data-field="newPartnerSubType"]');
    subSel.value = 'AGENCY';
    host.querySelector('input[data-field="newPartnerName"]').value = 'Đại lý Sài Gòn Mới';
    host.querySelector('input[data-field="newPartnerPhone"]').value = '0909333444';
    host.querySelector('[data-action="save-new-partner"]').click();
    await waitFor(() => partnerInp.value.includes('D0088'), { label: 'new agency linked to shared master' });
    assert.equal(rec.createdCustomers[0].customerType, 'AGENCY');
    assert.ok(rec.toasts.some((t) => t.msg.includes('tự động liên kết')));

    // 6. In CTV_AGENCY mode, picking a RETAIL suggestion on 'Khách nhận phòng *' MUST NOT switch Loại khách!
    guestInp.value = 'Trần Minh';
    guestInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
    const guestRetOpt = await waitFor(
      () => Array.from(host.querySelectorAll('[data-guest-crm-dropdown="true"] .ops-combo-item')).find((el) => el.textContent.includes('Trần Minh Quân')),
      { label: 'detailed guest suggestion carrying RETAIL record' }
    );
    guestRetOpt.dispatchEvent(new env.win.MouseEvent('mousedown', { bubbles: true }));
    assert.equal(sel.value, 'CTV_AGENCY');
    assert.equal(guestInp.value, 'Trần Minh Quân');
    assert.ok(partnerInp.value.includes('D0088'));

    // 7. Submit Detailed Order in CTV_AGENCY (Agency) mode
    host.querySelector('[data-action="save-order"]').click();
    await waitFor(() => rec.createdOrders.length === 1, { label: 'detailed order saved in AGENCY mode' });
    const d1 = rec.createdOrders[0];
    assert.equal(d1.order.customerMode, 'CTV_AGENCY');
    assert.equal(d1.order.customerType, 'AGENCY');
    assert.equal(d1.order.partnerCustomerId, 'root_shared_partner_88');
    assert.equal(d1.order.agencyId, 'root_shared_partner_88');
    assert.equal(d1.order.retailCustomerId, '');
    assert.equal(d1.order.ctvUid, 'uid_partner_88');
    assert.equal(d1.order.ctvProfileCode, 'D0088');
    assert.equal(d1.order.guestRepName, 'Trần Minh Quân');
    assert.equal(d1.items[0].supplierCodeRef, 'CONF-D-5566');

    // 8. Switch back to RETAIL -> wipes ALL partner/CTV/Agency links & verify clean RETAIL payload
    sel.value = 'RETAIL';
    sel.dispatchEvent(new env.win.Event('change', { bubbles: true }));
    host.querySelector('[data-action="save-order"]').click();
    await waitFor(() => rec.createdOrders.length === 2, { label: 'detailed order saved after switching back to RETAIL' });
    const d2 = rec.createdOrders[1];
    assert.equal(d2.order.customerMode, 'RETAIL');
    assert.equal(d2.order.customerType, 'RETAIL');
    assert.equal(d2.order.ctvUid, '');
    assert.equal(d2.order.ctvName, '');
    assert.equal(d2.order.ctvProfileCode, '');
    assert.equal(d2.order.partnerCustomerId, '');
    assert.equal(d2.order.agencyId, '');
  } finally {
    handle.destroy();
    await env.close();
  }
});
