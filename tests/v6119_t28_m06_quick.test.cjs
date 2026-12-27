'use strict';

/**
 * Times Travel CTV v6.11.9 (T28-M06 — Đợt 2)
 * Comprehensive E2E & Contract Test Suite for Quick Order V10 (src/views/ops/OpsQuickOrderView.js):
 *   1. Hygiene (0 Emoji, 0 CDN) & public exports preserved
 *   2. Header V10: 3 tabs, unified "Mã đơn / Mã báo giá" + "Tìm mã" + "Đã có mã, điền sau", readonly GMT+7 "Ngày đặt: DD/MM/YYYY"
 *   3. Unified COD label (0 UI label "CODE" on form), payload carries supplierCodeRef
 *   4. Customer block: CTV never overwrites "Khách nhận phòng *", mandatory guestRepName, dynamic child/infant age inputs
 *   5. [6.1] Mandatory real catalog supplier (blocks submit with exact message when missing), 0 "+ Tạo NCC" / "+ Lưu tạm", catalogProducts suggestions
 *   6. Room line multiplication formula ("2 phòng × 2 đêm = 14.800.000đ"), "+ Hạng phòng", "+ Loại giường" (>= 2 rooms only, sum === total)
 *   7. 9 V10 Surcharge presets (0 "/lần"), free-editable name, formula, adds sell to Phải thu & NET to Lợi nhuận (14.8M + 1M = 15.8M, profit 800k)
 *   8. [6.2] "+ Voucher NCC" hidden when 0 AVAILABLE stock, shown & multi-select when AVAILABLE, preserves leading zeros, NEVER adds to Phải thu, previews "Áp dụng voucher số: ..." inside Email NCC only, sends supplierVouchers in payload
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, { timeout = 2500, step = 20, label = 'condition' } = {}) {
  const started = Date.now();
  for (;;) {
    let val;
    try { val = fn(); } catch (_) { val = false; }
    if (val) return val;
    if (Date.now() - started > timeout) throw new Error(`waitFor timeout: ${label}`);
    await tick(step);
  }
}

const EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

const SUP_NO_VOUCHER = {
  supplierCode: 'KS_SHILLA',
  name: 'Shilla Monogram Đà Nẵng',
  supplierName: 'Shilla Monogram Đà Nẵng',
  serviceType: 'hotel',
  region: 'Đà Nẵng',
  bookingEmail: 'booking@shilla.invalid',
  emailVerified: true,
  catalogProducts: [
    { id: 'p1', name: 'Superior Partial Ocean View', defaultSell: 3700000, defaultNet: 3500000 }
  ]
};

const SUP_WITH_VOUCHER = {
  supplierCode: 'KS_ANYA',
  name: 'Anya Premier Quy Nhơn',
  supplierName: 'Anya Premier Quy Nhơn',
  serviceType: 'hotel',
  region: 'Quy Nhơn',
  bookingEmail: 'booking@anya.invalid',
  emailVerified: true,
  catalogProducts: []
};

async function mountQuickV10({ params = {}, suppliers = [SUP_NO_VOUCHER, SUP_WITH_VOUCHER], vouchersBySup = {}, clientOverrides = {} } = {}) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 900 });
  const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent'];
  const prev = {};
  for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
  globalThis.window = win;
  globalThis.document = win.document;
  for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent']) {
    if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
  }

  const mod = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);

  const rec = {
    created: [],
    emailPreviews: [],
    toasts: [],
    voucherQueries: [],
    upsertProductCalls: []
  };

  const client = {
    listSuppliers: async () => ({ suppliers }),
    searchCustomers: async () => ({
      customers: [
        { customerId: 'c_ctv_1', profileCode: 'C0001', customerType: 'CTV', ctvName: 'CTV mẫu A', defaultGuestRepName: 'CTV mẫu A', phone: '0909111222' }
      ]
    }),
    listSupplierVouchers: async ({ supplierCode }) => {
      rec.voucherQueries.push(supplierCode);
      return { vouchers: vouchersBySup[supplierCode] || [] };
    },
    listSupplierProducts: async ({ supplierCode }) => {
      const sup = suppliers.find((s) => s.supplierCode === supplierCode);
      return { products: sup?.catalogProducts || [] };
    },
    upsertSupplierProduct: async (payload) => {
      rec.upsertProductCalls.push(payload);
      return { ok: true };
    },
    createQuickOrder: async (payload) => {
      rec.created.push(payload);
      return {
        ok: true,
        order: {
          orderCode: 'TIMESBK6119',
          totalReceivable: payload.totalReceivable,
          remainingReceivable: payload.totalReceivable,
          actualReceived: 0,
          pricingStatus: payload.totalReceivable ? 'COMPLETE' : 'PENDING_PRICE'
        },
        items: [{ itemId: 'item_01' }]
      };
    },
    ...clientOverrides
  };

  const ctx = {
    doc: win.document,
    client,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', staffId: 'NV010' },
    bootstrap: { actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' }, config: { activeDataEnv: 'pilot' } },
    state: { suppliersCache: suppliers.slice(), catalogHotels: [] },
    onToast: (msg, type) => rec.toasts.push({ msg, type }),
    onOpenEmailPreview: (p) => rec.emailPreviews.push(p),
    onOpenOrderDetail: () => {},
    navigate: () => {},
    getHotelRoomTypes: async () => ({ options: ['Superior Partial Ocean View', 'Deluxe Ocean View'], hasCatalogRooms: true, loadError: false })
  };

  const dispose = mod.renderOpsQuickOrderView(host, ctx, params);

  const q = (sel) => host.querySelector(sel);
  const qa = (sel) => Array.from(host.querySelectorAll(sel));
  const fire = (el, type) => el.dispatchEvent(new win.Event(type, { bubbles: true }));
  const typeInto = (el, val) => { el.value = val; fire(el, 'input'); };
  const click = (el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  const mousedown = (el) => el.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));

  async function cleanup() {
    try { dispose(); } catch (_) { /* ignore */ }
    for (const k of keys) {
      if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
      else delete globalThis[k];
    }
    try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
  }

  return { win, host, rec, q, qa, fire, typeInto, click, mousedown, cleanup };
}

test('v6.11.9 [Q1] Static hygiene (0 Emoji, 0 CDN) & public exports preserved', async () => {
  const src = read('src/views/ops/OpsQuickOrderView.js');
  assert.equal(EMOJI_RE.test(src), false, 'OpsQuickOrderView must have 0 Unicode Emoji');
  assert.equal(CDN_RE.test(src), false, 'OpsQuickOrderView must have 0 external CDN');

  const mod = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  assert.equal(typeof mod.renderOpsQuickOrderView, 'function');
  assert.equal(Array.isArray(mod.QUICK_ORDER_SURCHARGE_PRESETS_V10), true);
  assert.equal(mod.QUICK_ORDER_SURCHARGE_PRESETS_V10.length, 9);
});

test('v6.11.9 [Q2] Header V10, readonly GMT+7 booking date, 100% COD label (0 CODE on form), and 0 "+ Tạo NCC"', async () => {
  const m = await mountQuickV10();
  try {
    // 3 tabs
    const tabs = m.qa('[role="tab"]').map((b) => b.textContent.trim());
    assert.deepEqual(tabs, ['Booking', 'Dịch vụ lẻ', 'Tour']);

    // Unified code input + Tìm mã + Đã có mã, điền sau
    assert.equal(m.q('[data-field="orderOrQuoteCode"]').placeholder, 'Mã đơn / Mã báo giá');
    assert.equal(m.q('[data-action="lookup-order-or-quote"]').textContent.trim(), 'Tìm mã');
    assert.ok(m.q('[data-attach-later-label]').textContent.includes('Đã có mã, điền sau'));

    // Readonly GMT+7 date pill (no input, no edit toggle)
    const datePill = m.q('[data-booking-date-readonly="true"]');
    assert.ok(datePill, 'readonly booking date badge present');
    assert.match(datePill.textContent, /Ngày đặt:\s*\d{2}\/\d{2}\/\d{4}/);
    assert.equal(datePill.querySelector('input'), null, 'booking date must be read-only (no input)');

    // COD label 100%, ZERO UI label "CODE" anywhere in rendered DOM
    const codLabel = m.q('[data-field-label="supplierCodeRef"]');
    const codInput = m.q('[data-field="supplierCodeRef"]');
    assert.equal(codLabel.textContent.trim(), 'COD');
    assert.equal(codInput.placeholder, 'Nhập COD');
    assert.equal(/\bCODE\b/.test(m.host.textContent), false, 'Must have 0 UI occurrences of CODE');
    assert.equal(/\bCODE\b/.test(m.host.innerHTML), false, 'Must have 0 placeholder/label occurrences of CODE');

    // ZERO "+ Tạo NCC" or "+ Lưu tạm" anywhere in DOM or supplier dropdown
    const supInput = m.q('[data-field="supplierName"]');
    m.typeInto(supInput, 'Khách sạn không có trong DM');
    await tick(30);
    assert.equal(m.host.textContent.includes('+ Tạo NCC'), false, 'Sales must never see + Tạo NCC');
    assert.equal(m.host.textContent.includes('Tạo NCC'), false, 'Sales must never see Tạo NCC');
    assert.equal(m.host.textContent.includes('Lưu tạm'), false, 'Must never offer temporary supplier save');
  } finally {
    await m.cleanup();
  }
});

test('v6.11.9 [Q3] Customer block: CTV never overwrites guestRepName, dynamic child/infant age inputs strictly follow counts', async () => {
  const m = await mountQuickV10();
  try {
    // Initially children = 0, infants = 0 -> age box hidden, 0 age inputs
    assert.equal(m.q('[data-child-ages-box]').hidden, true);
    assert.equal(m.qa('[data-child-age-input], [data-infant-age-input]').length, 0);

    // Select CTV/Đại lý and type guest name first -> selecting CTV partner must NOT overwrite Khách nhận phòng *
    m.typeInto(m.q('[data-field="guestRepName"]'), 'Nguyễn Văn A');
    const custTypeSel = m.q('[data-field="customerType"]');
    custTypeSel.value = 'CTV';
    m.fire(custTypeSel, 'change');
    m.typeInto(m.q('[data-field="ctvName"]'), 'CTV mẫu A');
    assert.equal(m.q('[data-field="guestRepName"]').value, 'Nguyễn Văn A');

    // Increment Trẻ em to 2 -> exactly 2 child age inputs appear with labels "Tuổi trẻ em 1", "Tuổi trẻ em 2"
    m.click(m.q('[data-pax-inc="children"]'));
    m.click(m.q('[data-pax-inc="children"]'));
    assert.equal(m.q('[data-child-ages-box]').hidden, false);
    const childAgeInputs = m.qa('[data-child-age-input]');
    assert.equal(childAgeInputs.length, 2);
    assert.ok(m.q('[data-child-ages-grid]').textContent.includes('Tuổi trẻ em 1'));
    assert.ok(m.q('[data-child-ages-grid]').textContent.includes('Tuổi trẻ em 2'));

    // Increment Em bé to 1 -> 1 infant age input also appears
    m.click(m.q('[data-pax-inc="infants"]'));
    assert.equal(m.qa('[data-infant-age-input]').length, 1);
    assert.ok(m.q('[data-child-ages-grid]').textContent.includes('Tuổi em bé 1'));

    // Reset Trẻ em & Em bé back to 0 -> age box hides & 0 inputs remain
    m.typeInto(m.q('[data-pax-field="children"]'), '0');
    m.typeInto(m.q('[data-pax-field="infants"]'), '0');
    assert.equal(m.q('[data-child-ages-box]').hidden, true);
    assert.equal(m.qa('[data-child-age-input], [data-infant-age-input]').length, 0);
  } finally {
    await m.cleanup();
  }
});

test('v6.11.9 [Q4] [6.1] Blocks save when catalog supplier is missing; supports catalogProducts quick-pick without mutating master NCC', async () => {
  const m = await mountQuickV10();
  try {
    m.typeInto(m.q('[data-field="guestRepName"]'), 'Nguyễn Văn A');
    // Type free-text supplier without selecting from catalog
    m.typeInto(m.q('[data-field="supplierName"]'), 'Khách sạn Tự Gõ');
    m.click(m.q('[data-action="save-only"]'));
    await tick(50);

    assert.equal(m.rec.created.length, 0, 'Must block saving without real catalog supplier');
    const errEl = m.q('.ops-alert-red');
    assert.equal(errEl.hidden, false);
    assert.equal(
      errEl.textContent.trim(),
      'Vui lòng chọn Nhà cung cấp có thật trong danh mục (liên hệ Phòng Sản phẩm nếu thiếu NCC).'
    );

    // Select real supplier WITH catalogProducts
    m.typeInto(m.q('[data-field="supplierName"]'), 'Shilla');
    await tick(30);
    const shillaOpt = m.q('[data-supplier-option="KS_SHILLA"]');
    assert.ok(shillaOpt, 'Shilla appears in catalog dropdown');
    m.mousedown(shillaOpt);
    await waitFor(() => m.q('[data-supplier-catalog-products]').hidden === false, { label: 'catalogProducts shown' });
    const chip = m.q('[data-catalog-product-pick="Superior Partial Ocean View"]');
    assert.ok(chip, 'catalog product suggestion chip rendered');
    m.click(chip);
    assert.equal(m.q('[data-field="unitSell"]').value, '3.700.000');
    assert.equal(m.q('[data-field="unitNet"]').value, '3.500.000');
    assert.equal(m.rec.upsertProductCalls.length, 0, 'Quick Order must NEVER write to supplier master products');
  } finally {
    await m.cleanup();
  }
});

test('v6.11.9 [Q5] Multiplication formula, + Loại giường (>=2 rooms only), 9 surcharge presets (0 /lần), exact totals & profit', async () => {
  const m = await mountQuickV10({
    params: {
      supplier: SUP_NO_VOUCHER,
      supplierCode: 'KS_SHILLA',
      supplierName: 'Shilla Monogram Đà Nẵng',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      guestRepName: 'Nguyễn Văn A',
      roomLines: [{ roomName: 'Superior Partial Ocean View', qty: 1 }]
    }
  });
  try {
    // When qty === 1 -> "+ Loại giường" must be hidden
    assert.equal(m.q('[data-quick-action="add-bed-row"]').hidden, true);
    assert.equal(m.q('[data-quick-action="add-bed-row-bar"]').hidden, true);

    // Change qty to 2, set Sell = 3.700.000, NET = 3.500.000
    m.typeInto(m.q('[data-field="roomQty"]'), '2');
    m.typeInto(m.q('[data-field="unitSell"]'), '3700000');
    m.typeInto(m.q('[data-field="unitNet"]'), '3500000');

    // Multiplication formula line right below room price
    const calcPill = m.q('[data-room-calc-line="true"]');
    assert.equal(calcPill.hidden, false);
    assert.ok(calcPill.textContent.includes('2 phòng × 2 đêm = 14.800.000đ'), calcPill.textContent);

    // "+ Loại giường" now visible because qty === 2 -> split into 1 Double + 1 Twin (sum stays 2, NOT 3)
    const addBedBtn = m.q('[data-quick-action="add-bed-row"]');
    assert.equal(addBedBtn.hidden, false);
    m.click(addBedBtn);
    const bedRows = m.qa('[data-bed-config-row]');
    assert.equal(bedRows.length, 2);
    const sumBeds = bedRows.reduce((s, r) => s + Number(r.querySelector('[data-bed-field="qty"]').value), 0);
    assert.equal(sumBeds, 2, 'Total allocated beds must always equal booked rooms (2)');

    // Open "+ Phụ thu" inline panel -> verify all 9 V10 presets & ZERO "/lần"
    m.click(m.q('[data-quick-action="toggle-surcharge-panel"]'));
    const panel = m.q('[data-surcharge-picker-panel="true"]');
    assert.equal(panel.hidden, false);
    const presetLabels = m.qa('[data-surcharge-preset]').map((b) => b.textContent.trim());
    assert.deepEqual(presetLabels, [
      'Trẻ em',
      'Người lớn thứ 3',
      'Giường phụ',
      'Nhận phòng sớm',
      'Trả phòng muộn',
      'Bữa ăn / Gala',
      'Lễ / Tết',
      'Set up phòng',
      'Khác'
    ]);
    assert.equal(panel.textContent.includes('/lần'), false, 'Surcharge labels must NOT contain /lần');
    assert.equal(m.host.textContent.includes('/lần'), false, 'Entire Quick Order form must NOT contain /lần');

    // Edit surcharge freely: "Bữa sáng trẻ em", qty=1, nights=2, sell=500000, net=500000
    m.typeInto(m.q('[data-surcharge-draft="label"]'), 'Bữa sáng trẻ em');
    m.typeInto(m.q('[data-surcharge-draft="qty"]'), '1');
    m.typeInto(m.q('[data-surcharge-draft="nights"]'), '2');
    m.typeInto(m.q('[data-surcharge-draft="unitSell"]'), '500000');
    m.typeInto(m.q('[data-surcharge-draft="unitNet"]'), '500000');
    assert.ok(m.q('[data-surcharge-draft-formula]').textContent.includes('500.000đ × 1 bé × 2 đêm'));
    assert.ok(m.q('[data-surcharge-draft-formula]').textContent.includes('1.000.000đ'));

    m.click(m.q('[data-action="confirm-add-surcharge"]'));
    assert.equal(panel.hidden, true);
    assert.equal(m.qa('[data-quick-surcharge-item]').length, 1);
    assert.ok(m.q('[data-surcharge-formula]').textContent.includes('500.000đ × 1 bé × 2 đêm = 1.000.000đ'));

    // Exact V10 Summary Totals (IMG_12 / IMG_13): Room 14.8M + Surcharge 1M = 15.8M, Profit = 800k
    assert.equal(m.q('[data-summary-room-total]').textContent.trim(), '14.800.000đ');
    assert.equal(m.q('[data-summary-surcharge-total]').textContent.trim(), '1.000.000đ');
    assert.equal(m.q('[data-receivable-value]').textContent.trim(), '15.800.000đ');
    assert.equal(m.q('[data-summary-profit-value]').textContent.trim(), 'Lợi nhuận 800.000đ');

    // Enter COD & Save -> check payload
    m.typeInto(m.q('[data-field="supplierCodeRef"]'), 'shl-9988');
    m.click(m.q('[data-action="save-only"]'));
    await waitFor(() => m.rec.created.length === 1, { label: 'order saved' });
    const p = m.rec.created[0];
    assert.equal(p.totalReceivable, 15800000);
    assert.equal(p.item.supplierCode, 'KS_SHILLA');
    assert.equal(p.item.supplierCodeRef, 'SHL-9988');
    assert.equal(p.item.surcharges.length, 1);
    assert.equal(p.item.surcharges[0].label, 'Bữa sáng trẻ em');
    assert.equal(p.item.surcharges[0].unitSell, 500000);
    assert.equal(p.item.surcharges[0].unitNet, 500000);
    assert.equal(p.item.surcharges[0].sellTotal, 1000000);
  } finally {
    await m.cleanup();
  }
});

test('v6.11.9 [Q6] [6.2] "+ Voucher NCC" hidden without AVAILABLE stock; multi-select when available, 0 addition to Receivable, isolated preview in Email NCC', async () => {
  const vouchersBySup = {
    KS_SHILLA: [
      { voucherKey: 'SVCH__KS_SHILLA__USED1', voucherCode: 'USED1', supplierCode: 'KS_SHILLA', status: 'ISSUED' }
    ],
    KS_ANYA: [
      { voucherKey: 'SVCH__KS_ANYA__A11', voucherCode: 'A11', supplierCode: 'KS_ANYA', status: 'AVAILABLE', conditionNote: 'Voucher 1 đêm' },
      { voucherKey: 'SVCH__KS_ANYA__0012', voucherCode: '0012', supplierCode: 'KS_ANYA', status: 'AVAILABLE', conditionNote: 'Voucher 1 đêm' },
      { voucherKey: 'SVCH__KS_ANYA__USED9', voucherCode: 'USED9', supplierCode: 'KS_ANYA', status: 'USED', conditionNote: 'Đã dùng' }
    ]
  };

  const m = await mountQuickV10({
    vouchersBySup,
    params: {
      supplier: SUP_NO_VOUCHER,
      supplierCode: 'KS_SHILLA',
      supplierName: 'Shilla Monogram Đà Nẵng',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      guestRepName: 'Nguyễn Văn A',
      roomLines: [{ roomName: 'Superior Partial Ocean View', qty: 1, unitSell: 3000000 }]
    }
  });

  try {
    // 1. KS_SHILLA only has ISSUED voucher (0 AVAILABLE) -> "+ Voucher NCC" MUST stay hidden
    await waitFor(() => m.rec.voucherQueries.includes('KS_SHILLA'), { label: 'queried shilla vouchers' });
    await tick(30);
    assert.equal(m.q('[data-quick-action="toggle-supplier-voucher-panel"]').hidden, true, '+ Voucher NCC hidden when 0 AVAILABLE');
    assert.equal(m.q('[data-supplier-voucher-email-preview]').hidden, true);

    // 2. Switch to KS_ANYA (has 2 AVAILABLE: A11, 0012 + 1 USED)
    m.typeInto(m.q('[data-field="supplierName"]'), 'Anya');
    await tick(30);
    m.mousedown(m.q('[data-supplier-option="KS_ANYA"]'));
    await waitFor(() => m.q('[data-quick-action="toggle-supplier-voucher-panel"]').hidden === false, { label: '+ Voucher NCC visible for Anya' });

    // Enter room sell = 4.000.000 x 1 room x 2 nights = 8.000.000đ
    m.typeInto(m.q('[data-field="unitSell"]'), '4000000');
    assert.equal(m.q('[data-receivable-value]').textContent.trim(), '8.000.000đ');

    // Open "+ Voucher NCC" inline panel -> lists ONLY A11 and 0012 (never USED9)
    m.click(m.q('[data-quick-action="toggle-supplier-voucher-panel"]'));
    const vPanel = m.q('[data-supplier-voucher-panel="true"]');
    assert.equal(vPanel.hidden, false);
    assert.ok(m.q('[data-voucher-option="A11"]'));
    assert.ok(m.q('[data-voucher-option="0012"]'));
    assert.equal(m.q('[data-voucher-option="USED9"]'), null, 'USED voucher must not be selectable');

    // Multi-select A11 & 0012
    const chkA11 = m.q('[data-voucher-checkbox="A11"]');
    const chk0012 = m.q('[data-voucher-checkbox="0012"]');
    chkA11.checked = true;
    m.fire(chkA11, 'change');
    chk0012.checked = true;
    m.fire(chk0012, 'change');

    const vSummary = m.q('[data-supplier-voucher-summary="true"]');
    assert.ok(vSummary.textContent.includes('Đã chọn: 2 voucher (A11, 0012)'));
    assert.ok(vSummary.textContent.includes('Gắn voucher vào dịch vụ trong đơn. Không cộng lại giá phòng đã nhập.'));

    // Confirm attach
    m.click(m.q('[data-action="confirm-supplier-vouchers"]'));
    assert.equal(vPanel.hidden, true);
    assert.equal(m.q('[data-attached-vouchers-bar]').hidden, false);
    assert.ok(m.q('[data-attached-vouchers-bar]').textContent.includes('Đã chọn: 2 voucher (A11, 0012)'));

    // CRITICAL: Total Receivable MUST stay 8.000.000đ (vouchers NEVER add to receivable)
    assert.equal(m.q('[data-receivable-value]').textContent.trim(), '8.000.000đ');

    // Email NCC preview line shows "Áp dụng voucher số: A11, 0012" strictly inside Email NCC card
    const emailCard = m.q('[data-qv10-card="email-supplier"]');
    const custCard = m.q('[data-qv10-card="customer"]');
    const emailPreviewEl = m.q('[data-supplier-voucher-email-preview="true"]');
    assert.equal(emailPreviewEl.hidden, false);
    assert.equal(emailPreviewEl.textContent.trim(), 'Áp dụng voucher số: A11, 0012');
    assert.equal(emailCard.contains(emailPreviewEl), true);
    assert.equal(custCard.textContent.includes('Áp dụng voucher số'), false, 'Voucher line must stay isolated from customer section');

    // Submit via "Tạo đơn & xem email" -> payload & email handoff carry supplierVouchers with leading zero intact
    m.click(m.q('[data-action="save-and-email"]'));
    await waitFor(() => m.rec.created.length === 1 && m.rec.emailPreviews.length === 1, { label: 'create & open email' });

    const payload = m.rec.created[0];
    assert.equal(payload.totalReceivable, 8000000);
    assert.deepEqual(
      payload.item.supplierVouchers.map((v) => v.voucherCode),
      ['A11', '0012']
    );
    assert.deepEqual(
      m.rec.emailPreviews[0].supplierVouchers.map((v) => v.voucherCode),
      ['A11', '0012']
    );
    assert.equal(m.rec.emailPreviews[0].fromQuickOrder, true);
  } finally {
    await m.cleanup();
  }
});

test('v6.11.9 [Q7] Catalog sub-product quick-pick populates defaultSellVnd & defaultNetVnd from ops-suppliers API', async () => {
  const supEmptyInline = { ...SUP_NO_VOUCHER, catalogProducts: [] };
  const m = await mountQuickV10({
    suppliers: [supEmptyInline],
    params: {
      orderType: 'BOOKING',
      serviceType: 'hotel',
      supplier: supEmptyInline,
      supplierCode: 'KS_SHILLA',
      supplierName: 'Shilla Monogram Đà Nẵng',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31'
    },
    clientOverrides: {
      listSupplierProducts: async () => ({
        ok: true,
        products: [
          {
            productId: 'PRD01',
            name: 'Ocean Suite V10',
            defaultSellVnd: 5200000,
            defaultNetVnd: 4600000
          }
        ]
      })
    }
  });
  try {
    await waitFor(() => Boolean(m.q('[data-catalog-product-pick="Ocean Suite V10"]')), { label: 'catalog chip' });
    m.click(m.q('[data-catalog-product-pick="Ocean Suite V10"]'));
    assert.equal(m.q('[data-field="unitSell"]').value, '5.200.000');
    assert.equal(m.q('[data-field="unitNet"]').value, '4.600.000');
  } finally {
    await m.cleanup();
  }
});
