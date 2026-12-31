'use strict';

/**
 * Times Travel CTV v6.11.64 — Thẻ 35 Desktop 1:1 Pixel-Exact Quick & Detailed Order Forms
 * Verification suite (w1-quick-detail-v64):
 *   - TC01: Wide host class `is-wide-order-form` toggled on mount/destroy for BOTH Quick & Detailed,
 *           `.ops-quick-wrap` / `.ops-detailed-wrap` max-width 1340px & `.ops-view-host.is-wide-order-form` 1360px
 *           strictly scoped inside `@media (min-width: 1024px)`.
 *   - TC02: Customer 8-column horizontal row on Desktop with wide Pax steppers (>= 112px >= 110px,
 *           visible `-` and `+` buttons), 2 customer types (Khách lẻ, CTV/Đại lý), 6 canonical sources,
 *           auto customerSource sync from profile (empty -> reminder & save block, never defaults 'company'),
 *           and dynamic child/infant age inputs only when children > 0 or infants > 0.
 *   - TC03: Full-width forest green `#134E3A` `+ Thêm dịch vụ` button + 3-column horizontal Email NCC
 *           + Ghi chú cho nhà cung cấp + Ghi chú nội bộ (`minmax(420px, 1.9fr) minmax(240px, 1fr) minmax(240px, 1fr)`)
 *           with zero empty rows/cols on Desktop, and both notes preserved in submit payloads.
 *   - TC04: 7-column horizontal Summary Card + mint `#E6F4EC` Lợi nhuận + prominent `#134E3A` `Tạo QR` button
 *           + Bottom Action Bar (`Hủy | Lưu đơn | Tạo đơn & xem email` for Quick; `Tên đơn hàng` row 1 +
 *           `Đặt lịch NCC | Hủy | Lưu đơn` for Detailed where `Đặt lịch NCC` toggles payment schedule panel)
 *           + Sales/Net permission checks.
 *   - TC05: 100% Mobile CSS preservation (no unscoped desktop layout rules leaking to <= 767px)
 *           + Strict Hygiene Gate (0 Unicode Emoji, 0 External CDN).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 35) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
const MISSING_SOURCE_REMINDER = 'Hồ sơ khách chưa có Nguồn khách — vui lòng chọn bổ sung (*)';

const SUP_KOI = {
  supplierId: 'sup_koi_v64',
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
    customerId: 'cus_v64_a',
    profileCode: 'K6401',
    customerType: 'RETAIL',
    name: 'Nguyễn Minh Anh',
    defaultGuestRepName: 'Nguyễn Minh Anh',
    phone: '0905123001',
    customerSource: 'fanpage'
  },
  {
    customerId: 'cus_v64_empty',
    profileCode: 'K6402',
    customerType: 'RETAIL',
    name: 'Trần Chưa Có Nguồn',
    defaultGuestRepName: 'Trần Chưa Có Nguồn',
    phone: '0905123002',
    customerSource: ''
  }
];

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
// TC01: Wide host class `is-wide-order-form` & 1340px / 1360px Desktop Widths
// ============================================================================
test('v6.11.64 [TC01] Wide host class is-wide-order-form toggled on mount/destroy & 1340px/1360px Desktop CSS rules', withDom(1366, 768, async (win, doc) => {
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  const cssSrc = readRepo('assets/ops-quick-v9.css');
  assert.match(cssSrc, /@media\s*\(\s*min-width:\s*1024px\s*\)\s*\{[\s\S]*\.ops-view-host\.is-wide-order-form[\s\S]*max-width:\s*1360px/i);
  assert.match(cssSrc, /@media\s*\(\s*min-width:\s*1024px\s*\)\s*\{[\s\S]*\.ops-quick-wrap[\s\S]*\.ops-detailed-wrap[\s\S]*max-width:\s*1340px/i);

  // Quick Order mount/destroy
  const qHost = doc.createElement('div');
  qHost.className = 'ops-view-host';
  doc.body.appendChild(qHost);
  const disposeQuick = renderOpsQuickOrderView(qHost, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI], catalogHotels: [] },
    client: { listSuppliers: async () => ({ suppliers: [SUP_KOI] }) },
    onToast() {}
  }, {});
  assert.equal(qHost.classList.contains('is-wide-order-form'), true, 'Quick mount must add is-wide-order-form to hostEl');
  assert.ok(qHost.querySelector('.ops-quick-wrap'), 'Quick root must have .ops-quick-wrap class');
  disposeQuick();
  assert.equal(qHost.classList.contains('is-wide-order-form'), false, 'Quick destroy must remove is-wide-order-form from hostEl');
  qHost.remove();

  // Detailed Order mount/destroy
  const dHost = doc.createElement('div');
  dHost.className = 'ops-view-host';
  doc.body.appendChild(dHost);
  const detHandle = renderOpsDetailedOrderView(dHost, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI] },
    client: { listSuppliers: async () => ({ suppliers: [SUP_KOI] }) },
    onToast() {}
  }, {});
  assert.equal(dHost.classList.contains('is-wide-order-form'), true, 'Detailed mount must add is-wide-order-form to hostEl');
  assert.ok(dHost.querySelector('.ops-detailed-wrap'), 'Detailed root must have .ops-detailed-wrap class');
  detHandle.destroy();
  assert.equal(dHost.classList.contains('is-wide-order-form'), false, 'Detailed destroy must remove is-wide-order-form from hostEl');
  dHost.remove();
}));

// ============================================================================
// TC02: 8-Col Customer Row, >= 110px Steppers, 2 Customer Types, Auto Source & Child Ages
// ============================================================================
test('v6.11.64 [TC02] Customer 8-col Desktop row: Pax steppers >= 112px with visible +/- buttons, 2 customer types, auto customerSource & child age inputs', withDom(1366, 768, async (win, doc) => {
  const quickSrc = readRepo('src/views/ops/OpsQuickOrderView.js');
  const detailSrc = readRepo('src/views/ops/OpsDetailedOrderView.js');
  const cssSrc = readRepo('assets/ops-quick-v9.css');

  // Verify 8 columns & >= 110px min-width on the 3 pax columns in BOTH Quick & Detailed CSS
  const quickCustMatch = /\.ops-v58-cust-row\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*([^;]+);/i.exec(quickSrc);
  assert.ok(quickCustMatch, 'Quick Desktop .ops-v58-cust-row grid must exist');
  const quickCols = quickCustMatch[1].match(/minmax\(\s*(\d+)px\s*,\s*[\d.]+fr\s*\)/g) || [];
  assert.equal(quickCols.length, 8, 'Quick Customer Desktop row must have 8 columns');
  for (let i = 5; i < 8; i += 1) {
    const px = Number(/minmax\(\s*(\d+)px/i.exec(quickCols[i])[1]);
    assert.ok(px >= 112, `Quick pax col ${i + 1} min width must be >= 112px (got ${px}px)`);
  }

  const detCustMatch = /\.ops-do-wrap\.ops-detailed-wrap\s+\.ops-do-guest-card\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*([^;]+);/i.exec(cssSrc);
  assert.ok(detCustMatch, 'Detailed Desktop 8-col customer grid must exist in ops-quick-v9.css');
  const detCols = detCustMatch[1].match(/minmax\(\s*(\d+)px\s*,\s*[\d.]+fr\s*\)/g) || [];
  assert.equal(detCols.length, 8, 'Detailed Customer Desktop row must have 8 columns');
  for (let i = 5; i < 8; i += 1) {
    const px = Number(/minmax\(\s*(\d+)px/i.exec(detCols[i])[1]);
    assert.ok(px >= 112, `Detailed pax col ${i + 1} min width must be >= 112px (got ${px}px)`);
  }

  // Verify stepper min-width >= 112px and step buttons explicitly visible (NOT display:none)
  assert.match(cssSrc, /\.ops-do-guest-desktop-row\s+\.ops-do-stepper\s*\{[^}]*min-width:\s*112px/i);
  assert.match(cssSrc, /\.ops-do-guest-desktop-row\s+\.ops-do-step-btn\s*\{[^}]*display:\s*inline-flex\s*!important/i);
  assert.doesNotMatch(detailSrc, /\.ops-do-guest-desktop-row\s+\.ops-do-step-btn\s*\{\s*display:\s*none/i);

  // Runtime check on both Quick & Detailed: 2 Loại khách, auto source sync, and dynamic child age inputs
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  for (const mode of ['quick', 'detailed']) {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const client = {
      listSuppliers: async () => ({ suppliers: [SUP_KOI] }),
      listSupplierVouchers: async () => ({ vouchers: [] }),
      listSupplierProducts: async () => ({ products: [] }),
      searchCustomers: async () => ({ customers: RETAIL_CUSTOMERS })
    };
    let dispose;
    if (mode === 'quick') {
      dispose = renderOpsQuickOrderView(host, {
        doc,
        actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
        state: { suppliersCache: [SUP_KOI], catalogHotels: [] },
        client,
        onToast() {}
      }, {});
    } else {
      const h = renderOpsDetailedOrderView(host, {
        doc,
        actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
        state: { suppliersCache: [SUP_KOI] },
        client,
        onToast() {}
      }, {});
      dispose = () => h.destroy();
    }

    try {
      await tick(25);
      // 2 customer types
      const typeSel = host.querySelector('select[data-field="customerType"]');
      assert.deepEqual(Array.from(typeSel.options).map((o) => o.textContent.trim()), ['Khách lẻ', 'CTV/Đại lý']);

      // 3 steppers with - and + buttons
      const stepBtns = host.querySelectorAll(mode === 'quick' ? '.ops-qv10-step-btn' : '.ops-do-step-btn');
      assert.equal(stepBtns.length, 6, `${mode}: must render 6 stepper buttons (-/+ for NL, TE, EB)`);

      // Auto-sync customerSource from selected customer profile (fanpage -> empty reminder)
      const retailInp = host.querySelector('input[data-field="retailCustomerName"]');
      const retailDd = host.querySelector('[data-retail-crm-dropdown="true"]');
      const srcSel = host.querySelector('select[data-field="customerSource"]');
      const srcHint = host.querySelector('[data-customer-source-hint="true"]');

      retailInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(35);
      let ddBtns = Array.from(retailDd.querySelectorAll('button.ops-combo-item'));
      ddBtns[0].dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      await tick(15);
      assert.equal(srcSel.value, 'fanpage');

      retailInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(35);
      ddBtns = Array.from(retailDd.querySelectorAll('button.ops-combo-item'));
      ddBtns[1].dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      await tick(15);
      assert.equal(srcSel.value, '', `${mode}: empty customer source must reset to "" (never auto-assign company)`);
      assert.equal(srcHint.hidden, false);
      assert.equal(srcHint.textContent.trim(), MISSING_SOURCE_REMINDER);

      // Dynamic child age input appears ONLY when Trẻ em > 0
      const childAgeSel = mode === 'quick' ? '[data-child-age-input]' : '[data-guest-child-age-slot]';
      assert.equal(host.querySelectorAll(childAgeSel).length, 0, `${mode}: 0 child age inputs when children === 0`);
      // Click + on Trẻ em (3rd button index 3: NL-, NL+, TE-, TE+)
      stepBtns[3].click();
      await tick(15);
      assert.equal(host.querySelectorAll(childAgeSel).length, 1, `${mode}: 1 child age input when children === 1`);
    } finally {
      dispose();
      host.remove();
    }
  }
}));

// ============================================================================
// TC03: Full-Width Forest Green `+ Thêm dịch vụ` & 3-Col Horizontal Email NCC + Ghi chú NCC + Ghi chú nội bộ
// ============================================================================
test('v6.11.64 [TC03] Full-width forest green + Thêm dịch vụ & 3-col horizontal Email NCC + Ghi chú NCC + Ghi chú nội bộ (0 empty rows/cols)', withDom(1366, 768, async (win, doc) => {
  const quickSrc = readRepo('src/views/ops/OpsQuickOrderView.js');
  const detailSrc = readRepo('src/views/ops/OpsDetailedOrderView.js');
  const cssSrc = readRepo('assets/ops-quick-v9.css');

  // Verify exact 3-column template on Desktop in CSS for BOTH views
  const THREE_COL_RE = /grid-template-columns:\s*minmax\(420px,\s*1\.9fr\)\s+minmax\(240px,\s*1fr\)\s+minmax\(240px,\s*1fr\)/i;
  assert.match(quickSrc, THREE_COL_RE, 'Quick inline Desktop CSS must use 3-col horizontal Email/Notes grid');
  assert.match(detailSrc, THREE_COL_RE, 'Detailed inline Desktop CSS must use 3-col horizontal Email/Notes grid');
  assert.match(cssSrc, THREE_COL_RE, 'ops-quick-v9.css must use 3-col horizontal Email/Notes grid');

  // Verify full-width forest green #134E3A on + Thêm dịch vụ
  assert.match(cssSrc, /\.ops-quick-wrap\s+\.ops-v58-add-service-btn,\s*\.ops-do-wrap\.ops-detailed-wrap\s+\.ops-do-add-svc-btn\s*\{[^}]*width:\s*100%;[^}]*background:\s*#134e3a/i);

  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  // 1) Quick Order runtime check: 3 cols + payloads preserve supplierNote & internalNote
  let quickPayload = null;
  const qHost = doc.createElement('div');
  doc.body.appendChild(qHost);
  const disposeQuick = renderOpsQuickOrderView(qHost, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI], catalogHotels: [] },
    client: {
      listSuppliers: async () => ({ suppliers: [SUP_KOI] }),
      listSupplierVouchers: async () => ({ vouchers: [] }),
      listSupplierProducts: async () => ({ products: [] }),
      createQuickOrder: async (p) => { quickPayload = p; return { ok: true, orderCode: 'TIMESBK6401', order: { orderCode: 'TIMESBK6401', totalReceivable: 4000000 }, items: [{ itemId: 'i1' }] }; }
    },
    onToast() {}
  }, {
    guestRepName: 'Nguyễn Minh Anh',
    customerSource: 'company',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    supplier: SUP_KOI,
    supplierCode: SUP_KOI.supplierCode,
    supplierName: SUP_KOI.name,
    roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 2000000, unitNet: 1800000 }]
  });

  try {
    await tick(25);
    const addBtn = qHost.querySelector('button[data-action="add-service"]');
    assert.ok(addBtn);
    assert.equal(addBtn.textContent.trim(), '+ Thêm dịch vụ');

    const commRow = qHost.querySelector('[data-email-note-row="true"]');
    assert.ok(commRow, 'Quick 3-column email/notes row must exist');
    assert.ok(commRow.querySelector('[data-quick-email-main-col="true"] [data-email-row="to"]'));
    assert.ok(commRow.querySelector('[data-quick-email-main-col="true"] [data-email-row="cc"]'));
    const supNoteTa = commRow.querySelector('[data-quick-supplier-note-col="true"] textarea[data-field="supplierNote"]');
    const intNoteTa = commRow.querySelector('[data-qv10-card="internal-note"] textarea[data-field="internalNote"]');
    assert.ok(supNoteTa, 'Quick supplierNote textarea must be in Col 2');
    assert.ok(intNoteTa, 'Quick internalNote textarea must be in Col 3');

    supNoteTa.value = 'Yêu cầu tầng cao view biển';
    supNoteTa.dispatchEvent(new win.Event('input', { bubbles: true }));
    intNoteTa.value = 'Khách VIP đã chốt cọc';
    intNoteTa.dispatchEvent(new win.Event('input', { bubbles: true }));

    qHost.querySelector('button[data-action="save-only"]').click();
    await tick(35);
    assert.ok(quickPayload);
    const savedQuickSupNote = quickPayload.supplierNote || quickPayload.items?.[0]?.supplierNote || quickPayload.email?.customNote || '';
    assert.equal(savedQuickSupNote, 'Yêu cầu tầng cao view biển');
    assert.equal(quickPayload.internalNote, 'Khách VIP đã chốt cọc');
  } finally {
    disposeQuick();
    qHost.remove();
  }

  // 2) Detailed Order runtime check: 3-col comm card below + Thêm dịch vụ + both notes saved
  let detPayload = null;
  const dHost = doc.createElement('div');
  doc.body.appendChild(dHost);
  const detHandle = renderOpsDetailedOrderView(dHost, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI] },
    client: {
      listSuppliers: async () => ({ suppliers: [SUP_KOI] }),
      createDetailedOrder: async (p) => { detPayload = p; return { ok: true, orderCode: 'TIMESBK6402', order: { orderCode: 'TIMESBK6402' }, items: [{ itemId: 'i1' }] }; }
    },
    onToast() {}
  }, {
    guestRepName: 'Nguyễn Minh Anh',
    customerSource: 'company',
    orderName: 'Đà Nẵng',
    items: [{
      serviceType: 'hotel',
      selectedSupplier: SUP_KOI,
      supplierCode: SUP_KOI.supplierCode,
      supplierName: SUP_KOI.name,
      checkIn: '2027-01-02',
      checkOut: '2027-01-04',
      roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 2000000, unitNet: 1800000 }],
      expanded: true
    }]
  });

  try {
    await tick(25);
    const addBtn = dHost.querySelector('button[data-action="add-service"]');
    assert.ok(addBtn);
    assert.equal(addBtn.textContent.trim(), '+ Thêm dịch vụ');

    const commCard = dHost.querySelector('[data-detailed-comm-card="true"]');
    assert.ok(commCard, 'Detailed 3-column communication card must exist');
    assert.ok(commCard.querySelector('[data-detailed-email-col="true"] [data-email-row="to"]'));
    assert.ok(commCard.querySelector('[data-detailed-email-col="true"] [data-email-row="cc"]'));
    const supNoteTa = commCard.querySelector('[data-detailed-sup-note-col="true"] textarea[data-field="supplierNote"]');
    const intNoteTa = commCard.querySelector('[data-detailed-int-note-col="true"] textarea[data-field="internalNote"]');
    assert.ok(supNoteTa, 'Detailed supplierNote textarea must be in Col 2');
    assert.ok(intNoteTa, 'Detailed internalNote textarea must be in Col 3');

    supNoteTa.value = 'Ghép giường King cho khách';
    supNoteTa.dispatchEvent(new win.Event('input', { bubbles: true }));
    intNoteTa.value = 'Theo dõi thanh toán đợt 1';
    intNoteTa.dispatchEvent(new win.Event('input', { bubbles: true }));

    dHost.querySelector('button[data-action="save-order"]').click();
    await tick(35);
    assert.ok(detPayload);
    assert.equal(detPayload.items[0].supplierNote, 'Ghép giường King cho khách');
    assert.equal(detPayload.internalNote, 'Theo dõi thanh toán đợt 1');
  } finally {
    detHandle.destroy();
    dHost.remove();
  }
}));

// ============================================================================
// TC04: 7-Col Summary Bar + Prominent `Tạo QR` + Bottom Action Bars + Net Permission
// ============================================================================
test('v6.11.64 [TC04] 7-col Summary Bar with prominent Tạo QR, bottom action bars (Đặt lịch NCC on Detailed), and permission gates', withDom(1366, 768, async (win, doc) => {
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  // 1) Quick Order 7 cols + prominent Tạo QR + bottom footer
  const qHost = doc.createElement('div');
  doc.body.appendChild(qHost);
  const disposeQuick = renderOpsQuickOrderView(qHost, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI], catalogHotels: [] },
    client: { listSuppliers: async () => ({ suppliers: [SUP_KOI] }) },
    onToast() {}
  }, {
    guestRepName: 'Nguyễn Minh Anh',
    customerSource: 'company',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    supplier: SUP_KOI,
    supplierCode: SUP_KOI.supplierCode,
    supplierName: SUP_KOI.name,
    roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 2000000, unitNet: 1800000 }]
  });

  try {
    await tick(25);
    const metricsRow = qHost.querySelector('[data-summary-metrics-row="true"]');
    assert.equal(metricsRow.children.length, 7, 'Quick Summary row must have 7 direct columns (6 metrics + Tạo QR)');
    const qrCol = metricsRow.querySelector('[data-summary-qr-col="true"]');
    assert.ok(qrCol);
    assert.equal(qrCol.querySelector('[data-action="toggle-quick-inline-qr"]').textContent.trim(), 'Tạo QR');
    assert.equal(qHost.querySelector('[data-receivable-value="true"]').textContent.trim(), '4.000.000đ');
    assert.equal(qHost.querySelector('[data-summary-payable-total="true"]').textContent.trim(), '3.600.000đ');
    assert.equal(qHost.querySelector('[data-summary-profit-amount="true"]').textContent.trim(), '400.000đ');
    assert.equal(qHost.querySelector('[data-quick-footer-note="true"]').textContent.trim(), 'CODE và NET có thể bổ sung sau');
    assert.ok(qHost.querySelector('button[data-action="cancel-order"]'));
    assert.ok(qHost.querySelector('button[data-action="save-only"]'));
    assert.ok(qHost.querySelector('button[data-action="save-and-email"]'));
  } finally {
    disposeQuick();
    qHost.remove();
  }

  // 2) Detailed Order 7 cols + prominent Tạo QR + Tên đơn hàng + Đặt lịch NCC button in bottom bar
  const dHost = doc.createElement('div');
  doc.body.appendChild(dHost);
  const detHandle = renderOpsDetailedOrderView(dHost, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI] },
    client: { listSuppliers: async () => ({ suppliers: [SUP_KOI] }) },
    onToast() {}
  }, {
    guestRepName: 'Nguyễn Minh Anh',
    customerSource: 'company',
    orderName: 'Đà Nẵng',
    items: [{
      serviceType: 'hotel',
      selectedSupplier: SUP_KOI,
      supplierCode: SUP_KOI.supplierCode,
      supplierName: SUP_KOI.name,
      checkIn: '2027-01-02',
      checkOut: '2027-01-04',
      roomLines: [{ roomName: 'Deluxe Studio', qty: 1, nights: 2, bedType: 'Double', unitSell: 2000000, unitNet: 1800000 }],
      expanded: true
    }]
  });

  try {
    await tick(25);
    assert.equal(dHost.querySelector('[data-field="orderName"]').value, 'Đà Nẵng');
    assert.equal(dHost.querySelector('[data-summary-row="total-receivable"] .ops-do-sum-val').textContent.trim(), '4.000.000đ');
    assert.equal(dHost.querySelector('[data-summary-row="total-payable"] .ops-do-sum-val').textContent.trim(), '3.600.000đ');
    assert.equal(dHost.querySelector('[data-summary-row="order-profit"] .ops-do-sum-val').textContent.trim(), '400.000đ');
    const qrBtn = dHost.querySelector('[data-action="toggle-detailed-inline-qr"]');
    assert.ok(qrBtn);
    assert.equal(qrBtn.textContent.trim(), 'Tạo QR');
    assert.equal(dHost.querySelector('.ops-do-save-hint').textContent.trim(), 'CODE và NET có thể bổ sung sau');

    const schedFooterBtn = dHost.querySelector('[data-action="toggle-payment-schedule-footer"]');
    assert.ok(schedFooterBtn, 'Detailed bottom bar must include Đặt lịch NCC button');
    assert.equal(schedFooterBtn.textContent.trim(), 'Đặt lịch NCC');
    const schedCard = dHost.querySelector('[data-section="payment-schedule"]');
    assert.equal(schedCard.classList.contains('is-desktop-collapsed'), true, 'Closed payment schedule card must be collapsed on Desktop');

    // Clicking Đặt lịch NCC opens the payment schedule panel cleanly
    schedFooterBtn.click();
    await tick(20);
    assert.equal(schedCard.classList.contains('is-desktop-collapsed'), false);
    assert.equal(dHost.querySelector('[data-payment-schedule-panel="true"]').hidden, false);
    assert.ok(dHost.querySelector('[data-payment-schedule-summary="true"]'));
  } finally {
    detHandle.destroy();
    dHost.remove();
  }

  // 3) Permission gate: actor.canViewNet === false hides Tổng phải chi on BOTH Quick & Detailed
  for (const mode of ['quick', 'detailed']) {
    const h = doc.createElement('div');
    doc.body.appendChild(h);
    const restrictedActor = { staffRole: 'sales', email: 'restricted@timestravel.vn', canCreateEditOrder: true, canViewNet: false };
    let dispose;
    if (mode === 'quick') {
      dispose = renderOpsQuickOrderView(h, {
        doc, actor: restrictedActor, state: { suppliersCache: [SUP_KOI], catalogHotels: [] },
        client: { listSuppliers: async () => ({ suppliers: [SUP_KOI] }) }, onToast() {}
      }, {});
      const payEl = h.querySelector('[data-summary-payable-total="true"]')?.parentElement;
      assert.equal(payEl.hidden, true, 'Quick must hide Tổng phải chi when canViewNet === false');
    } else {
      const ctrl = renderOpsDetailedOrderView(h, {
        doc, actor: restrictedActor, state: { suppliersCache: [SUP_KOI] },
        client: { listSuppliers: async () => ({ suppliers: [SUP_KOI] }) }, onToast() {}
      }, {});
      dispose = () => ctrl.destroy();
      const payRow = h.querySelector('[data-summary-row="total-payable"]');
      assert.equal(payRow.hidden, true, 'Detailed must hide Tổng phải chi when canViewNet === false');
    }
    dispose();
    h.remove();
  }
}));

// ============================================================================
// TC05: Mobile CSS Preservation (<= 767px) & Strict Hygiene Gate (0 Emoji, 0 CDN)
// ============================================================================
test('v6.11.64 [TC05] Mobile CSS preservation (<= 767px untouched) & Hygiene Gate (0 Emoji, 0 CDN)', withDom(390, 844, async (win, doc) => {
  const cssSrc = readRepo('assets/ops-quick-v9.css');
  const v64CommentStart = cssSrc.lastIndexOf('/*', cssSrc.indexOf('v6.11.64'));
  assert.ok(v64CommentStart > 0, 'v6.11.64 CSS block must exist in assets/ops-quick-v9.css');
  const v64NoComments = cssSrc.slice(v64CommentStart).replace(/\/\*[\s\S]*?\*\//g, '').trim();
  assert.match(v64NoComments, /^@media\s*\(\s*min-width:\s*1024px\s*\)\s*\{/, 'v6.11.64 CSS block must start immediately with @media (min-width: 1024px) — ZERO unscoped rules allowed');

  // Verify existing Mobile media queries remain intact
  assert.match(cssSrc, /@media\s*\(\s*max-width:\s*640px\s*\)/);
  const detailSrc = readRepo('src/views/ops/OpsDetailedOrderView.js');
  assert.match(detailSrc, /@media\s*\(\s*max-width:\s*1023px\s*\)/);

  // Mobile runtime check on 390x844 viewport
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const mHost = doc.createElement('div');
  doc.body.appendChild(mHost);
  const ctrl = renderOpsDetailedOrderView(mHost, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI] },
    client: { listSuppliers: async () => ({ suppliers: [SUP_KOI] }) },
    onToast() {}
  }, {});
  try {
    await tick(20);
    assert.ok(mHost.querySelector('.ops-do-mobile-bar'), 'Mobile sticky bottom bar must remain intact');
    assert.ok(mHost.querySelector('[data-action="mobile-service-email"]'), 'Mobile Gửi email button must remain intact');
  } finally {
    ctrl.destroy();
    mHost.remove();
  }

  // Strict Hygiene Gate across all 4 owned files
  const ownedFiles = [
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsDetailedOrderView.js',
    'assets/ops-quick-v9.css',
    'tests/v61164_t35_quick_detailed_desktop.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
}));
