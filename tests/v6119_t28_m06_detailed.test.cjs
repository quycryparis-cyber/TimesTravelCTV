'use strict';

/**
 * v6.11.9 — Đợt 2 (Thẻ 28, #6 / T28-M06):
 *  - OpsDetailedOrderView.js V10:
 *      * Header 3 tabs (Booking | Dịch vụ lẻ | Tour), unified Mã đơn / Mã báo giá + Đã có mã, điền sau
 *      * Read-only GMT+7 Ngày đặt with SVG lock icon (0 Emoji), + Ghi chú nội bộ, Tài chính + Xem chi tiết, Mobile bottom bar
 *      * Dynamic child & infant age inputs ONLY when TE > 0 / EB > 0
 *      * Inline "+ Thêm dịch vụ" 16-type V10 picker (8 Main + 6 Group + 2 Supplement), always below last service card
 *      * Unified COD label (0 CODE), per-service Gửi email inline panel, 9 V10 surcharge presets (0 "/lần")
 *      * Mandatory real catalog supplier for Main/Group services (0 "+ Tạo NCC"), catalogProducts suggestions
 *      * group_commission ([6.3]): adds to Tổng phải chi & reduces Lợi nhuận ONCE, 0 to Tổng phải thu
 *      * + Voucher NCC ([6.2]): ONLY shown when supplier has AVAILABLE stock, multi-select A11/A12, 0 double-count, payload supplierVouchers
 *  - OpsSuppliersView.js:
 *      * Hard RBAC ([6.1]): Sales hides + Tạo NCC, Sửa NCC & Supplier Products CRUD; Founder & Product see full CRUD
 *      * Voucher Refund Review ([6.2]): getSupplierVoucherStatusMeta(CANCELLED_PENDING_REFUND_REVIEW) -> "Đơn đã hủy – Chờ kiểm tra hoàn kho"
 *        & restore_to_stock / forfeit_used buttons ONLY for Founder / Product / Accountant (hidden for Sales)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));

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

function withDom(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage']) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

// ============================================================================
// 1. Hygiene & V10 Catalog Constants
// ============================================================================
test('v6.11.9 [1/7] Hygiene (0 Emoji, 0 CDN) & Canonical 16 service types (8+6+2) + 9 V10 surcharge presets (0 /lần)', async () => {
  for (const rel of [
    'src/views/ops/OpsDetailedOrderView.js',
    'src/views/ops/OpsSuppliersView.js',
    'tests/v6119_t28_m06_detailed.test.cjs'
  ]) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }

  const mod = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  assert.equal(mod.DETAILED_SERVICE_GROUPS_V10.length, 3);
  assert.equal(mod.DETAILED_SERVICE_GROUPS_V10[0].label, 'DỊCH VỤ CHÍNH');
  assert.equal(mod.DETAILED_SERVICE_GROUPS_V10[0].items.length, 8);
  assert.equal(mod.DETAILED_SERVICE_GROUPS_V10[1].label, 'DỊCH VỤ ĐOÀN');
  assert.equal(mod.DETAILED_SERVICE_GROUPS_V10[1].items.length, 6);
  assert.equal(mod.DETAILED_SERVICE_GROUPS_V10[2].label, 'BỔ SUNG');
  assert.equal(mod.DETAILED_SERVICE_GROUPS_V10[2].items.length, 2);
  assert.equal(mod.DETAILED_SERVICE_TYPES_V10.length, 16);

  assert.deepEqual(
    mod.DETAILED_SERVICE_TYPES_V10.map((x) => x.value),
    [
      'hotel', 'voucher', 'car', 'ticket', 'restaurant', 'flight', 'ticket_series', 'landtour',
      'tour_guide', 'water', 'mc', 'team_building', 'gala_dinner', 'group_commission',
      'surcharge', 'other'
    ]
  );

  // Catalog supplier required for 8 Main + 5 Group; NOT required for group_commission, surcharge, other
  assert.equal(mod.isCatalogSupplierRequiredV10('hotel'), true);
  assert.equal(mod.isCatalogSupplierRequiredV10('flight'), true);
  assert.equal(mod.isCatalogSupplierRequiredV10('tour_guide'), true);
  assert.equal(mod.isCatalogSupplierRequiredV10('gala_dinner'), true);
  assert.equal(mod.isCatalogSupplierRequiredV10('group_commission'), false);
  assert.equal(mod.isCatalogSupplierRequiredV10('surcharge'), false);
  assert.equal(mod.isCatalogSupplierRequiredV10('other'), false);

  // Exact 9 V10 surcharge presets (0 "/lần")
  assert.deepEqual(
    mod.DETAILED_SURCHARGE_PRESETS_V10.map((p) => p.label),
    [
      'Trẻ em',
      'Người lớn thứ 3',
      'Giường phụ',
      'Nhận phòng sớm',
      'Trả phòng muộn',
      'Bữa ăn / Gala',
      'Lễ / Tết',
      'Set up phòng',
      'Khác'
    ]
  );
  for (const p of mod.DETAILED_SURCHARGE_PRESETS_V10) {
    assert.equal(p.unitLabel.includes('lần'), false, 'Surcharge preset must never use "/lần"');
  }
});

// ============================================================================
// 2. V10 Header, 3 Tabs, Read-only Lock Date, Dynamic Age Slots & Inline 16-Type Picker
// ============================================================================
test('v6.11.9 [2/7] OpsDetailedOrderView V10: 3 tabs, locked GMT+7 date, dynamic TE/EB age slots, inline 16-type "+ Thêm dịch vụ" always at bottom', withDom(1280, 900, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' },
    state: { suppliersCache: [] },
    client: { listSuppliers: async () => ({ suppliers: [] }) },
    onToast() {}
  }, {
    guestRepName: 'Nguyễn Văn A',
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS001',
      supplierName: 'Shilla Monogram Đà Nẵng',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      roomLines: [{ roomName: 'Superior Partial Ocean View', qty: 2, unitSell: 3700000, unitNet: 3500000 }],
      expanded: true
    }]
  });

  // 1. 3 Order Type Tabs
  const tabs = Array.from(host.querySelectorAll('[data-order-type-tab]'));
  assert.deepEqual(tabs.map((t) => t.textContent.trim()), ['Booking', 'Dịch vụ lẻ', 'Tour']);
  tabs[2].click();
  assert.equal(tabs[2].getAttribute('aria-selected'), 'true');
  assert.equal(host.querySelector('[data-field="orderType"]').value, 'TOUR_GROUP');

  // 2. Unified Mã đơn / Mã báo giá + checkbox "Đã có mã, điền sau"
  assert.ok(host.querySelector('[data-field="existingOrderLookup"]'));
  assert.ok(host.querySelector('[data-attach-later-label="true"]').textContent.includes('Đã có mã, điền sau'));

  // 3. Read-only GMT+7 Ngày đặt with inline SVG lock icon (0 Emoji)
  const bdBox = host.querySelector('[data-booking-date-box="true"]');
  assert.ok(bdBox);
  assert.match(bdBox.querySelector('[data-booking-date-display="true"]').textContent, /GMT\+7/);
  assert.ok(bdBox.querySelector('svg[data-lock-icon="true"]'), 'Must render SVG lock icon next to Ngày đặt');

  // 4. Dynamic TE / EB age slots: initially 0 -> hidden & 0 inputs
  const ageSlotsHost = host.querySelector('[data-guest-age-slots="true"]');
  assert.equal(ageSlotsHost.hidden, true);
  assert.equal(ageSlotsHost.querySelectorAll('input').length, 0);

  const teInp = host.querySelector('[data-field="guestChildren"]');
  teInp.value = '2';
  teInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.equal(ageSlotsHost.hidden, false);
  assert.equal(ageSlotsHost.querySelectorAll('[data-guest-child-age-slot]').length, 2);

  const ebInp = host.querySelector('[data-field="guestInfants"]');
  ebInp.value = '1';
  ebInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.equal(ageSlotsHost.querySelectorAll('[data-guest-infant-age-slot]').length, 1);

  teInp.value = '0';
  teInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  ebInp.value = '0';
  ebInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.equal(ageSlotsHost.hidden, true);
  assert.equal(ageSlotsHost.querySelectorAll('input').length, 0);

  // 5. Inline "+ Thêm dịch vụ" opens 16 types in 3 groups right in place, without losing guest name input
  const pickerPanel = host.querySelector('[data-service-picker-panel="true"]');
  assert.equal(pickerPanel.hidden, true);
  const addSvcBtn = host.querySelector('[data-action="add-service"]');
  addSvcBtn.click();
  assert.equal(pickerPanel.hidden, false);

  const opts = Array.from(pickerPanel.querySelectorAll('[data-add-service-type]'));
  assert.equal(opts.length, 16, 'Inline picker must expose all 16 V10 service types');
  assert.equal(pickerPanel.querySelectorAll('[data-service-group="main"]').length, 8);
  assert.equal(pickerPanel.querySelectorAll('[data-service-group="group"]').length, 6);
  assert.equal(pickerPanel.querySelectorAll('[data-service-group="supplement"]').length, 2);

  // Pick "Hãng xe" (car) -> new card inserted immediately ABOVE "+ Thêm dịch vụ"
  pickerPanel.querySelector('[data-add-service-type="car"]').click();
  assert.equal(pickerPanel.hidden, true);
  assert.equal(host.querySelectorAll('[data-service-index]').length, 2);
  assert.equal(host.querySelector('[data-field="guestRepName"]').value, 'Nguyễn Văn A', 'Existing form input must not be lost');

  // Verify DOM order: servicesHost precedes addServiceWrap (so "+ Thêm dịch vụ" is ALWAYS below the last service card)
  const mainChildren = Array.from(host.querySelector('.ops-do-main').children);
  const idxServices = mainChildren.findIndex((el) => el.classList.contains('ops-do-services'));
  const idxAddWrap = mainChildren.findIndex((el) => el.getAttribute('data-add-service-wrap') === 'true');
  assert.ok(idxServices >= 0 && idxAddWrap === idxServices + 1, '"+ Thêm dịch vụ" must always sit directly below the last service card');

  // Mobile finance detail toggle & bottom bar buttons
  assert.ok(host.querySelector('[data-action="toggle-finance-detail"]'));
  assert.ok(host.querySelector('[data-action="cancel-order-mobile"]'));
  assert.ok(host.querySelector('[data-action="save-order-mobile"]'));

  handle.destroy();
}));

// ============================================================================
// 3. COD Label, Per-Service Email Panel, 9 Surcharge Presets (0 "/lần"), Mandatory Real Catalog Supplier
// ============================================================================
test('v6.11.9 [3/7] COD label (0 CODE), per-service email panel, 9 surcharge presets (0 /lần), mandatory real catalog supplier & 0 "+ Tạo NCC"', withDom(1280, 900, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const created = [];

  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'sales', isSales: true, email: 'sales1@timestravel.vn' },
    state: {
      suppliersCache: [
        {
          supplierCode: 'XE001',
          name: 'Nhà xe Minh Toàn',
          serviceType: 'car',
          bookingEmail: 'xe@minhtoan.vn',
          emailVerified: true,
          catalogProducts: [
            { productId: 'p1', name: 'Xe 16 chỗ đón sân bay', unit: 'Chuyến', defaultSellVnd: 1200000 }
          ]
        }
      ]
    },
    client: {
      listSuppliers: async () => ({ suppliers: [] }),
      createDetailedOrder: async (payload) => { created.push(payload); return { orderCode: 'TIMESBK9001', items: [] }; }
    },
    onToast() {}
  }, {
    guestRepName: 'Khách Kiểm Thử',
    items: [{
      serviceType: 'car',
      supplierCode: '',
      supplierName: 'Xe nhập tay không có mã',
      tempSupplierName: 'Xe nhập tay không có mã',
      roomLines: [{ roomName: 'Xe 16 chỗ', qty: 1, unitSell: 1200000, unitNet: 900000 }],
      expanded: true
    }]
  });

  // 1. ZERO "+ Tạo NCC" button for Sales
  assert.equal(host.textContent.includes('+ Tạo NCC'), false, 'Detailed Order view must NEVER show + Tạo NCC');

  // 2. Unified COD label (ZERO "CODE" label)
  const codLbl = host.querySelector('[data-field-label="cod"]');
  assert.ok(codLbl);
  assert.equal(codLbl.textContent.trim(), 'COD');
  const codInp = host.querySelector('[data-field="supplierCodeRef"]');
  assert.equal(codInp.placeholder, 'Nhập COD');
  assert.equal(host.textContent.includes('Nhập CODE'), false);

  // 3. Per-service "Gửi email" button toggles THAT service's email panel
  const emailPanel = host.querySelector('[data-service-email-panel="true"]');
  assert.equal(emailPanel.hidden, true);
  host.querySelector('[data-action="toggle-service-email"]').click();
  assert.equal(host.querySelector('[data-service-email-panel="true"]').hidden, false);

  // 4. Add surcharge -> 9 V10 presets, 0 "/lần" label anywhere
  host.querySelector('[data-action="add-surcharge"]').click();
  const scPreset = host.querySelector('[data-field="surchargePreset"]');
  assert.equal(scPreset.options.length, 9);
  const scSec = host.querySelector('[data-surcharges-section="true"]');
  assert.ok(scSec.textContent.includes('Số lượng'));
  assert.ok(scSec.textContent.includes('Số đêm'));
  assert.ok(scSec.textContent.includes('Giá bán'));
  assert.ok(scSec.textContent.includes('NET'));
  assert.equal(scSec.textContent.includes('/lần'), false, 'Surcharge UI must NOT contain "/lần"');
  assert.equal(scSec.textContent.includes('Đêm / lần'), false, 'Surcharge UI must NOT contain "Đêm / lần"');

  // 5. Missing real catalog supplierCode blocks save for main/group services!
  host.querySelector('[data-action="save-order"]').click();
  await tick(30);
  assert.equal(created.length, 0, 'Main/group service without real catalog supplierCode must block save');
  const errEl = host.querySelector('.ops-alert-red');
  assert.equal(errEl.hidden, false);
  assert.match(errEl.textContent, /bắt buộc chọn Nhà cung cấp có thật trong danh mục/i);

  handle.destroy();
}));

// ============================================================================
// 4. Hoa hồng cho đoàn (group_commission — [6.3]) Financial Accounting
// ============================================================================
test('v6.11.9 [4/7] group_commission ([6.3]): adds to Tổng phải chi & reduces Lợi nhuận ONCE, adds 0 to Tổng phải thu', withDom(1280, 900, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const created = [];

  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' },
    state: { suppliersCache: [] },
    client: {
      listSuppliers: async () => ({ suppliers: [] }),
      createDetailedOrder: async (payload) => { created.push(payload); return { orderCode: 'TIMESTD9002', items: [] }; }
    },
    onToast() {}
  }, {
    orderType: 'TOUR_GROUP',
    guestRepName: 'Đoàn Công Ty ABC',
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS001',
      supplierName: 'Shilla Monogram Đà Nẵng',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      roomLines: [{ roomName: 'Superior', qty: 2, unitSell: 3700000, unitNet: 3500000 }], // Sell 14.8M, NET 14.0M
      expanded: true
    }]
  });

  // Add Hoa hồng cho đoàn via inline 16-type picker
  host.querySelector('[data-action="add-service"]').click();
  host.querySelector('[data-add-service-type="group_commission"]').click();

  const commCard = host.querySelector('[data-group-commission-card="true"]');
  assert.ok(commCard, 'Must render dedicated group_commission card');
  assert.ok(
    commCard.querySelector('[data-group-commission-notice="true"]').textContent.includes(
      'Khoản phải chi của đơn (giảm lợi nhuận đơn, không cộng phải thu khách)'
    )
  );

  // Enter 500.000đ group commission cost
  const commInp = commCard.querySelector('[data-group-commission-amount="true"]');
  commInp.value = '500000';
  commInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(20);

  // Verify Finance Summary:
  // Phải thu = 14.800.000đ (UNCHANGED — 0 added from group_commission)
  // Tổng phải chi = 14.000.000 + 500.000 = 14.500.000đ (added ONCE)
  // Lợi nhuận = 14.800.000 - 14.500.000 = 300.000đ (reduced ONCE)
  assert.equal(host.querySelector('[data-summary-row="total-receivable"] .ops-do-sum-val').textContent.trim(), '14.800.000đ');
  assert.equal(host.querySelector('[data-summary-row="group-commission-cost"] .ops-do-sum-val').textContent.trim(), '500.000đ');
  assert.equal(host.querySelector('[data-summary-row="total-payable"] .ops-do-sum-val').textContent.trim(), '14.500.000đ');
  assert.equal(host.querySelector('[data-summary-row="order-profit"] .ops-do-sum-val').textContent.trim(), '300.000đ');

  // Submit & inspect payload
  host.querySelector('[data-action="save-order"]').click();
  await waitFor(() => created.length === 1, { label: 'createDetailedOrder with group_commission' });
  assert.equal(created[0].totalReceivable, 14800000);
  assert.equal(created[0].totalPayable, 14500000);
  assert.equal(created[0].groupCommissionCostVnd, 500000);
  const commItem = created[0].items.find((it) => it.serviceType === 'group_commission');
  assert.ok(commItem);
  assert.equal(commItem.sellingAmount, 0);
  assert.equal(commItem.netAmount, 500000);
  assert.equal(commItem.isOrderCostOnly, true);

  handle.destroy();
}));

// ============================================================================
// 5. + Voucher NCC ([6.2]): Conditional Visibility, Multi-Select, 0 Double-Count, Payload
// ============================================================================
test('v6.11.9 [5/7] + Voucher NCC ([6.2]): hidden when NCC has 0 vouchers; shown & multi-select A11/A12 when stocked; 0 revenue double-count', withDom(1280, 900, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  // Part A: NCC without voucher stock -> "+ Voucher NCC" MUST NOT exist in DOM
  const hostNoStock = doc.createElement('div');
  doc.body.appendChild(hostNoStock);
  const hNo = renderOpsDetailedOrderView(hostNoStock, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' },
    state: { suppliersCache: [] },
    client: {
      listSuppliers: async () => ({ suppliers: [] }),
      listSupplierVouchers: async () => ({ ok: true, vouchers: [] })
    },
    onToast() {}
  }, {
    guestRepName: 'Khách A',
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS_NO_VCH',
      supplierName: 'Khách sạn Không Voucher',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      roomLines: [{ roomName: 'Deluxe', qty: 1, unitSell: 3000000, unitNet: 2600000 }],
      expanded: true
    }]
  });
  await tick(40);
  assert.equal(hostNoStock.querySelector('[data-action="toggle-voucher-picker"]'), null, 'Must HIDE + Voucher NCC when supplier has 0 available vouchers');
  hNo.destroy();

  // Part B: NCC with AVAILABLE voucher stock -> "+ Voucher NCC" appears, multi-select A11 & A12, 0 revenue double-count
  const hostStock = doc.createElement('div');
  doc.body.appendChild(hostStock);
  const created = [];
  const hYes = renderOpsDetailedOrderView(hostStock, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn' },
    state: { suppliersCache: [] },
    client: {
      listSuppliers: async () => ({ suppliers: [] }),
      listSupplierVouchers: async () => ({
        ok: true,
        vouchers: [
          { voucherKey: 'SVCH__KS_ANYA__A11', voucherCode: 'A11', supplierCode: 'KS_ANYA', supplierName: 'Anya Premier Quy Nhơn', status: 'AVAILABLE' },
          { voucherKey: 'SVCH__KS_ANYA__A12', voucherCode: 'A12', supplierCode: 'KS_ANYA', supplierName: 'Anya Premier Quy Nhơn', status: 'AVAILABLE' },
          { voucherKey: 'SVCH__KS_ANYA__A99', voucherCode: 'A99', supplierCode: 'KS_ANYA', supplierName: 'Anya Premier Quy Nhơn', status: 'USED' }
        ]
      }),
      createDetailedOrder: async (payload) => { created.push(payload); return { orderCode: 'TIMESBK9003', items: [] }; }
    },
    onToast() {}
  }, {
    guestRepName: 'Khách Voucher',
    items: [{
      serviceType: 'hotel',
      supplierCode: 'KS_ANYA',
      supplierName: 'Anya Premier Quy Nhơn',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      roomLines: [{ roomName: 'Deluxe Ocean', qty: 1, unitSell: 3000000, unitNet: 2500000 }], // 6.000.000đ total
      expanded: true
    }]
  });

  const vBtn = await waitFor(() => hostStock.querySelector('[data-action="toggle-voucher-picker"]'), { label: '+ Voucher NCC button' });
  assert.equal(hostStock.querySelector('[data-summary-row="total-receivable"] .ops-do-sum-val').textContent.trim(), '6.000.000đ');

  vBtn.click();
  const vPanel = hostStock.querySelector('[data-voucher-picker-panel="true"]');
  assert.ok(vPanel);
  // Only AVAILABLE A11 & A12 rendered (USED A99 excluded)
  assert.equal(vPanel.querySelectorAll('[data-voucher-checkbox]').length, 2);

  const cbA11 = vPanel.querySelector('[data-voucher-code="A11"]');
  const cbA12 = vPanel.querySelector('[data-voucher-code="A12"]');
  cbA11.checked = true;
  cbA11.dispatchEvent(new win.Event('change', { bubbles: true }));
  cbA12.checked = true;
  cbA12.dispatchEvent(new win.Event('change', { bubbles: true }));

  assert.equal(vPanel.querySelector('[data-voucher-selected-summary="true"]').textContent.trim(), 'Đã chọn: 2 voucher (A11, A12)');
  vPanel.querySelector('[data-action="confirm-voucher-picker"]').click();

  // Revenue stays 6.000.000đ (NEVER double-counted!)
  assert.equal(hostStock.querySelector('[data-summary-row="total-receivable"] .ops-do-sum-val').textContent.trim(), '6.000.000đ');
  assert.ok(hostStock.querySelector('[data-attached-vouchers-bar="true"]').textContent.includes('A11, A12'));

  // Service email panel previews "Áp dụng voucher số: A11, A12"
  hostStock.querySelector('[data-action="toggle-service-email"]').click();
  assert.equal(
    hostStock.querySelector('[data-voucher-email-preview="true"]').textContent.trim(),
    'Áp dụng voucher số: A11, A12'
  );

  // Submit & verify supplierVouchers in payload
  hostStock.querySelector('[data-action="save-order"]').click();
  await waitFor(() => created.length === 1, { label: 'save order with supplierVouchers' });
  assert.equal(created[0].totalReceivable, 6000000);
  assert.deepEqual(created[0].items[0].supplierVoucherCodes, ['A11', 'A12']);
  assert.deepEqual(created[0].items[0].supplierVoucherKeys, ['SVCH__KS_ANYA__A11', 'SVCH__KS_ANYA__A12']);
  assert.equal(created[0].items[0].supplierVouchers.length, 2);

  hYes.destroy();
}));

// ============================================================================
// 6. OpsSuppliersView RBAC ([6.1]): Sales Hides + Tạo NCC & Supplier Products CRUD; Founder/Product Has Full CRUD
// ============================================================================
test('v6.11.9 [6/7] OpsSuppliersView RBAC ([6.1]): Sales hides + Tạo NCC & Supplier Products CRUD; Founder & Product manage Danh mục Sản phẩm thuộc NCC', withDom(1280, 860, async (win, doc) => {
  const { renderOpsSuppliersView, canManageSuppliers } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  assert.equal(canManageSuppliers({ staffRole: 'sales', isSales: true }), false);
  assert.equal(canManageSuppliers({ isSuperAdmin: true, pilotPersonaActive: 'sales' }), false);
  assert.equal(canManageSuppliers({ isCtv: true }), false);
  assert.equal(canManageSuppliers({ isSuperAdmin: true, staffRole: 'super_admin' }), true);
  assert.equal(canManageSuppliers({ isProduct: true, staffRole: 'product' }), true);

  const mockSup = { supplierCode: 'KK001', shortSupplierCode: 'KK001', name: 'KKday Việt Nam', serviceType: 'ticket', region: 'Toàn quốc', bookingEmail: 'b2b@kkday.vn', emailVerified: true };
  let productsStore = [
    { productId: 'prod_1', name: 'Vé Bà Nà Hills Người lớn', code: 'BNH-NL', unit: 'Vé', defaultSellVnd: 950000 }
  ];
  const apiCalls = [];
  const makeClient = () => ({
    async listSuppliers() { return { ok: true, suppliers: [mockSup] }; },
    async listSupplierProducts(params) {
      apiCalls.push({ fn: 'listSupplierProducts', params });
      return { ok: true, products: productsStore.slice() };
    },
    async upsertSupplierProduct(payload) {
      apiCalls.push({ fn: 'upsertSupplierProduct', payload });
      productsStore.push({ productId: 'prod_2', ...payload });
      return { ok: true };
    },
    async deleteSupplierProduct(payload) {
      apiCalls.push({ fn: 'deleteSupplierProduct', payload });
      productsStore = productsStore.filter((p) => p.productId !== payload.productId);
      return { ok: true };
    }
  });

  // A. Sales: hides + Tạo NCC, hides Sửa, opens detail -> read-only Danh mục Sản phẩm thuộc NCC (0 add/edit/delete buttons)
  const salesHost = doc.createElement('div');
  doc.body.appendChild(salesHost);
  const hSales = await renderOpsSuppliersView(salesHost, {
    doc,
    actor: { staffRole: 'sales', isSales: true, email: 'sales1@timestravel.vn' },
    client: makeClient(),
    onToast() {}
  });
  assert.equal(salesHost.querySelector('[data-sup-action="create"]'), null, 'Sales must NOT see + Tạo NCC');
  assert.equal(salesHost.querySelector('[data-sup-action="edit"]'), null, 'Sales must NOT see Sửa NCC');

  salesHost.querySelector('.tt-sup-name-btn').click();
  const salesProdSec = await waitFor(() => doc.querySelector('[data-supplier-products-section="true"]'), { label: 'sales products section' });
  await waitFor(() => salesProdSec.textContent.includes('Vé Bà Nà Hills Người lớn'), { label: 'sales sees product read-only' });
  assert.equal(doc.querySelector('[data-sup-detail-action="edit-profile"]'), null, 'Sales must NOT see Sửa hồ sơ');
  assert.equal(salesProdSec.querySelector('[data-supplier-product-action="add"]'), null, 'Sales must NOT see + Thêm sản phẩm');
  assert.equal(salesProdSec.querySelector('[data-supplier-product-action="edit"]'), null, 'Sales must NOT see Sửa sản phẩm');
  assert.equal(salesProdSec.querySelector('[data-supplier-product-action="delete"]'), null, 'Sales must NOT see Xóa sản phẩm');
  hSales.destroy();

  // B. Phòng Sản phẩm: sees + Tạo NCC, Sửa, and full CRUD on Danh mục Sản phẩm thuộc NCC
  const prodHost = doc.createElement('div');
  doc.body.appendChild(prodHost);
  const hProd = await renderOpsSuppliersView(prodHost, {
    doc,
    actor: { staffRole: 'product', isProduct: true, email: 'product@timestravel.vn' },
    client: makeClient(),
    onToast() {}
  });
  assert.ok(prodHost.querySelector('[data-sup-action="create"]'), 'Product dept must see + Tạo NCC');
  assert.ok(prodHost.querySelector('[data-sup-action="edit"]'), 'Product dept must see Sửa NCC');

  prodHost.querySelector('.tt-sup-name-btn').click();
  const prodSec = await waitFor(() => doc.querySelector('[data-supplier-products-section="true"]'), { label: 'product dept products section' });
  await waitFor(() => prodSec.querySelector('[data-supplier-product-action="add"]'), { label: '+ Thêm sản phẩm button' });

  // Add new product
  prodSec.querySelector('[data-supplier-product-action="add"]').click();
  prodSec.querySelector('[data-product-field="name"]').value = 'Vé VinWonders Nam Hội An';
  prodSec.querySelector('[data-product-field="unit"]').value = 'Vé';
  prodSec.querySelector('[data-product-field="defaultSellVnd"]').value = '600000';
  prodSec.querySelector('[data-supplier-product-action="save"]').click();
  await waitFor(() => apiCalls.some((c) => c.fn === 'upsertSupplierProduct'), { label: 'upsertSupplierProduct called' });
  assert.equal(apiCalls.find((c) => c.fn === 'upsertSupplierProduct').payload.name, 'Vé VinWonders Nam Hội An');

  // Delete product
  const delBtn = await waitFor(() => prodSec.querySelector('[data-supplier-product-action="delete"][data-product-id="prod_1"]'), { label: 'delete product btn' });
  delBtn.click();
  await waitFor(() => apiCalls.some((c) => c.fn === 'deleteSupplierProduct'), { label: 'deleteSupplierProduct called' });
  assert.deepEqual(apiCalls.find((c) => c.fn === 'deleteSupplierProduct').payload, { supplierCode: 'KK001', productId: 'prod_1' });

  hProd.destroy();
}));

// ============================================================================
// 7. OpsSuppliersView Voucher NCC Refund Review ([6.2]): CANCELLED_PENDING_REFUND_REVIEW
// ============================================================================
test('v6.11.9 [7/7] OpsSuppliersView Voucher NCC ([6.2]): CANCELLED_PENDING_REFUND_REVIEW label + restore_to_stock / forfeit_used RBAC', withDom(1280, 860, async (win, doc) => {
  const { renderOpsSuppliersView, getSupplierVoucherStatusMeta, canReviewCancelledSupplierVoucher } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  // 1. Meta status check
  const meta = getSupplierVoucherStatusMeta({ status: 'CANCELLED_PENDING_REFUND_REVIEW' });
  assert.equal(meta.status, 'CANCELLED_PENDING_REFUND_REVIEW');
  assert.equal(meta.label, 'Đơn đã hủy – Chờ kiểm tra hoàn kho');
  assert.equal(meta.tone, 'amber');

  // 2. RBAC helper check
  assert.equal(canReviewCancelledSupplierVoucher({ staffRole: 'sales', isSales: true }), false);
  assert.equal(canReviewCancelledSupplierVoucher({ isCtv: true }), false);
  assert.equal(canReviewCancelledSupplierVoucher({ isSuperAdmin: true, staffRole: 'super_admin' }), true);
  assert.equal(canReviewCancelledSupplierVoucher({ isProduct: true, staffRole: 'product' }), true);
  assert.equal(canReviewCancelledSupplierVoucher({ isAccountant: true, staffRole: 'ops_accountant' }), true);

  const reviewCalls = [];
  const cancelledVoucher = {
    voucherKey: 'SVCH__KS_ANYA__A11',
    voucherCode: 'A11',
    supplierCode: 'KS_ANYA',
    supplierName: 'Anya Premier Quy Nhơn',
    status: 'CANCELLED_PENDING_REFUND_REVIEW',
    cancelledFromOrderCode: 'TIMESBK0999'
  };

  const makeVoucherClient = () => ({
    async listSuppliers() { return { ok: true, suppliers: [] }; },
    async listSupplierFunds() { return { ok: true, funds: [], unverifiedProfiles: [] }; },
    async listCommitPoolContracts() { return { ok: true, contracts: [] }; },
    async listSupplierVouchers() { return { ok: true, vouchers: [cancelledVoucher] }; },
    async reviewCancelledSupplierVoucher(payload) {
      reviewCalls.push(payload);
      return { ok: true };
    }
  });

  // A. Sales sees ZERO review buttons
  const salesHost = doc.createElement('div');
  doc.body.appendChild(salesHost);
  const hSales = await renderOpsSuppliersView(salesHost, {
    doc,
    actor: { staffRole: 'sales', isSales: true, email: 'sales1@timestravel.vn' },
    client: makeVoucherClient(),
    onToast() {}
  }, { mode: 'fund_voucher', fundTab: 'voucher' });
  await tick(50);
  assert.equal(salesHost.querySelector('[data-voucher-action="restore-to-stock"]'), null, 'Sales must NOT see Xác nhận hoàn kho');
  assert.equal(salesHost.querySelector('[data-voucher-action="forfeit-used"]'), null, 'Sales must NOT see Đánh dấu đã dùng / không hoàn');
  hSales.destroy();

  // B. Phòng Sản phẩm & Kế toán see label + both review buttons and dispatch exact decisions
  for (const [roleLabel, actor, actionAttr, expectedDecision] of [
    ['Product', { staffRole: 'product', isProduct: true, email: 'product@timestravel.vn' }, 'restore-to-stock', 'restore_to_stock'],
    ['Accountant', { staffRole: 'ops_accountant', isAccountant: true, isStrictAccountant: true, canSeeActualPaid: true, email: 'ketoan@timestravel.vn' }, 'forfeit-used', 'forfeit_used']
  ]) {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const h = await renderOpsSuppliersView(host, {
      doc,
      actor,
      client: makeVoucherClient(),
      onToast() {}
    }, { mode: 'fund_voucher', fundTab: 'voucher' });

    const row = await waitFor(() => host.querySelector('[data-voucher-status="CANCELLED_PENDING_REFUND_REVIEW"]'), { label: `${roleLabel} sees pending review voucher` });
    assert.ok(row.textContent.includes('Đơn đã hủy – Chờ kiểm tra hoàn kho'));
    const btn = row.querySelector(`[data-voucher-action="${actionAttr}"]`);
    assert.ok(btn, `${roleLabel} must see ${actionAttr} button`);
    btn.click();
    await waitFor(() => reviewCalls.some((c) => c.decision === expectedDecision), { label: `${roleLabel} calls reviewCancelledSupplierVoucher(${expectedDecision})` });
    const call = reviewCalls.find((c) => c.decision === expectedDecision);
    assert.deepEqual(call, { voucherKey: 'SVCH__KS_ANYA__A11', decision: expectedDecision });
    h.destroy();
  }
}));
