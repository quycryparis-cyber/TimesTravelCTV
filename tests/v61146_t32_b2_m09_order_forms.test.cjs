'use strict';

/**
 * Times Travel CTV v6.11.46 — Thẻ 32, Batch 2/3 — Worker b2-m09-order-forms (#9 M09 A..E)
 * Happy DOM E2E & Contract Test Suite for OpsQuickOrderView.js, OpsDetailedOrderView.js & assets/ops-workspace.css:
 *   TC01: Hygiene (0 Unicode Emoji, 0 External CDN), DB06 :where(#tt-ops-root) CSS scoping, unified 1024px breakpoint & 0-KB CTV isolation
 *   TC02: M09-A & M09-C (OpsDetailedOrderView Mobile & Desktop): 0 "KHU LÀM VIỆC", 0 "Tạo đơn nhanh",
 *         pill "Ngày đặt" with SVG lock at header top-right, 1-row toolbar [Booking|Dịch vụ lẻ|Tour] + [Mã đơn/Mã báo giá|Tìm mã|Đã có mã, điền sau],
 *         2 separate cards Khách hàng & Dịch vụ, Tên đơn hàng clean at bottom of Khách hàng, Desktop right Tài chính sidebar preserved
 *   TC03: M09-B (Both Quick & Detailed, Mobile & Desktop): Loại dịch vụ (~62%, default Khách sạn) + CODE (~38%, 0 COD) on 1 row,
 *         Nhà cung cấp full-width row below, switching Loại dịch vụ switches fields safely without losing saved/other-service data,
 *         Quick Order has 0 Tên đơn hàng
 *   TC04: M09-D (Both Quick & Detailed, IMG_19..IMG_22): 0 duplicate Phòng/Số phòng input, single Số phòng in 3-col Mobile / 6-col Desktop,
 *         Không thêm option, Giá bán/đêm | NET/đêm (Chờ NET), mint calc pill (2 phòng × 2 đêm / 14.800.000đ),
 *         + Loại giường ONLY visible when >= 2 rooms, all 9 surcharge groups preserved
 *   TC05: M09-E (IMG_23, Both Quick & Detailed): 0 duplicate "+ Tạo mới" buttons, strictly 1 "+ Tạo khách mới" button in Khách hàng header
 *         that opens Retail create panel in RETAIL mode and CTV/Agency create panel in CTV_AGENCY mode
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
      try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
    }
  };
}

const MOCK_HOTEL_SUP = {
  supplierCode: 'KS_SHILLA',
  name: 'Shilla Monogram Đà Nẵng',
  supplierName: 'Shilla Monogram Đà Nẵng',
  serviceType: 'hotel',
  region: 'Đà Nẵng',
  bookingEmail: 'booking@shilla.invalid',
  emailVerified: true,
  catalogProducts: []
};

const MOCK_CAR_SUP = {
  supplierCode: 'XE_MINHTOAN',
  name: 'Nhà xe Minh Toàn',
  supplierName: 'Nhà xe Minh Toàn',
  serviceType: 'car',
  region: 'Đà Nẵng',
  bookingEmail: 'xe@minhtoan.invalid',
  emailVerified: true,
  catalogProducts: []
};

// ============================================================================
// TC01: Hygiene, DB06 CSS Scoping, Unified 1024px Breakpoint & 0-KB CTV Isolation
// ============================================================================
test('T32-M09 [TC01] Hygiene (0 Emoji, 0 CDN), DB06 :where(#tt-ops-root) CSS scoping, unified 1024px breakpoint & 0-KB CTV isolation', () => {
  const ownedFiles = [
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsDetailedOrderView.js',
    'assets/ops-workspace.css',
    'tests/v61146_t32_b2_m09_order_forms.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }

  const css = read('assets/ops-workspace.css');
  assert.equal(css.includes('@media (min-width: 900px)'), false, 'Must use unified 1024px breakpoint (no 900px)');
  assert.ok(css.includes(':where(#tt-ops-root) .ops-do-type-code-row'), 'M09 CSS must be scoped under :where(#tt-ops-root)');
  assert.ok(css.includes(':where(#tt-ops-root) .ops-qv10-type-code-row'), 'M09 Quick Order CSS must be scoped under :where(#tt-ops-root)');
  assert.ok(css.includes(':where(#tt-ops-root) .ops-do-bed-single-row'), 'M09 room row CSS must be scoped under :where(#tt-ops-root)');
  assert.ok(css.includes('overflow-x: clip'), 'M09 wrapper must guard against horizontal overflow on mobile 375-430px');
  assert.ok(css.includes('@media (min-width: 1024px)') && css.includes('@media (max-width: 1023px)'), 'M09 CSS must use unified 1024px breakpoint');

  // Zero-KB CTV isolation
  for (const ctvRel of ['src/views/CtvHub.js', 'src/views/BenchmarkHub.js', 'src/views/TicketsViewV25.js', 'sw.js']) {
    if (fs.existsSync(resolveRepo(ctvRel))) {
      const ctvSrc = read(ctvRel);
      assert.equal(ctvSrc.includes('OpsQuickOrderView'), false, `${ctvRel} must NOT import OpsQuickOrderView`);
      assert.equal(ctvSrc.includes('OpsDetailedOrderView'), false, `${ctvRel} must NOT import OpsDetailedOrderView`);
    }
  }
});

// ============================================================================
// TC02: M09-A & M09-C — Header, Ngày đặt Pill, 1-Row Toolbar, 2 Separate Cards & Right Finance Sidebar
// ============================================================================
test('T32-M09 [TC02] M09-A & M09-C: OpsDetailedOrderView header (0 KHU LÀM VIỆC, 0 Tạo đơn nhanh, Ngày đặt top-right SVG lock, 1-row toolbar), 2 separate cards & right Tài chính sidebar', withDom(1366, 860, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', staffId: 'NV010' },
    state: { suppliersCache: [MOCK_HOTEL_SUP] },
    client: { listSuppliers: async () => ({ suppliers: [MOCK_HOTEL_SUP] }) },
    onToast() {}
  }, {
    guestRepName: 'Nguyễn Văn A',
    items: [{
      serviceType: 'hotel',
      supplierCode: MOCK_HOTEL_SUP.supplierCode,
      supplierName: MOCK_HOTEL_SUP.name,
      selectedSupplier: MOCK_HOTEL_SUP,
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      roomLines: [{ roomName: 'Superior Partial Ocean View', qty: 2, bedType: 'Twin', unitSell: 3700000, unitNet: 3500000 }],
      expanded: true
    }]
  });

  try {
    // 1. ZERO redundant eyebrow "KHU LÀM VIỆC" & ZERO redundant "Tạo đơn nhanh" button
    assert.equal(host.textContent.includes('KHU LÀM VIỆC'), false, 'Must remove redundant KHU LÀM VIỆC label');
    assert.equal(host.querySelector('[data-action="switch-quick-order"]'), null, 'Must remove redundant Tạo đơn nhanh button');
    assert.equal(host.textContent.includes('Tạo đơn nhanh'), false, 'Must have 0 Tạo đơn nhanh button text');

    // 2. Pill "Ngày đặt" with SVG lock icon sits at header top-right (same row as H1 "Tạo đơn chi tiết")
    const topRow = host.querySelector('header.ops-do-topbar [data-header-top-row="true"]');
    assert.ok(topRow, 'Header top row must exist');
    assert.equal(topRow.querySelector('.ops-do-title').textContent.trim(), 'Tạo đơn chi tiết');
    const bdPill = topRow.querySelector('[data-booking-date-box="true"]');
    assert.ok(bdPill, 'Ngày đặt pill must sit inside header top row (Phương án A)');
    assert.ok(bdPill.querySelector('svg[data-lock-icon="true"]'), 'Ngày đặt pill must contain SVG lock icon (0 Emoji)');
    assert.equal(bdPill.querySelector('input'), null, 'Ngày đặt pill must be read-only (0 input)');
    assert.match(bdPill.textContent, /Ngày đặt:\s*\d{2}\/\d{2}\/\d{4}/);

    // 3. Single compact toolbar row: 3 tabs + [Mã đơn / Mã báo giá | Tìm mã | Đã có mã, điền sau]
    const controlsBar = host.querySelector('header.ops-do-topbar [data-controls-bar="true"]');
    assert.ok(controlsBar, 'Controls bar must exist inside header');
    const tabs = Array.from(controlsBar.querySelectorAll('[data-order-type-tab]')).map((b) => b.textContent.trim());
    assert.deepEqual(tabs, ['Booking', 'Dịch vụ lẻ', 'Tour']);
    const codeInp = controlsBar.querySelector('input[data-field="existingOrderLookup"]');
    assert.equal(codeInp.placeholder, 'Mã đơn / Mã báo giá');
    assert.equal(controlsBar.querySelector('[data-action="lookup-unified-code"]').textContent.trim(), 'Tìm mã');
    assert.ok(controlsBar.querySelector('[data-attach-later-label="true"]').textContent.includes('Đã có mã, điền sau'));
    assert.equal(controlsBar.querySelector('[data-existing-feedback="true"]').hidden, true, 'Zero empty feedback box initially');

    // 4. Two separate cards Khách hàng & Dịch vụ + Tên đơn hàng cleanly placed in row 2 of Khách hàng
    const guestCard = host.querySelector('section[data-section="guest-info"]');
    const svcCard = host.querySelector('article[data-service-index="0"]');
    assert.ok(guestCard && svcCard, 'Must render 2 separate cards: Khách hàng & Dịch vụ');
    assert.notEqual(guestCard, svcCard);
    assert.equal(guestCard.contains(svcCard), false, 'Dịch vụ card must remain a separate sibling card');
    const gRow2 = guestCard.querySelector('[data-guest-row-2="true"]');
    assert.ok(gRow2, 'Row 2 inside Khách hàng must group pax + Tên đơn hàng');
    const orderNameInp = gRow2.querySelector('input[data-field="orderName"]');
    assert.ok(orderNameInp, 'Tên đơn hàng must sit inside Khách hàng card row 2');
    assert.equal(orderNameInp.placeholder, 'Tự gợi ý hoặc nhập tên đơn');

    // 5. Desktop right Tài chính sidebar column preserved (IMG_20)
    const sidebar = host.querySelector('aside.ops-do-summary-col');
    assert.ok(sidebar, 'Desktop right Tài chính sidebar column must be preserved');
    assert.equal(sidebar.querySelector('[data-booking-date-box="true"]'), null, 'Ngày đặt must move out of sidebar up to header top-right');
    assert.ok(sidebar.querySelector('[data-action="toggle-internal-note"]'), '+ Ghi chú nội bộ stays available in sidebar');
    assert.ok(sidebar.querySelector('[data-section="finance-summary"]'), 'Tài chính summary card stays in right sidebar');
    assert.equal(sidebar.querySelector('[data-summary-row="total-receivable"] .ops-do-sum-val').textContent.trim(), '14.800.000đ');
    assert.ok(sidebar.querySelector('[data-action="save-order"]'));
    assert.ok(sidebar.querySelector('[data-action="cancel-order"]'));
  } finally {
    handle.destroy();
  }
}));

// ============================================================================
// TC03: M09-B — Loại dịch vụ (~62%) + CODE (~38%, 0 COD) on 1 Row, Nhà cung cấp Full-Width Below, Safe Type Switch & 0 Tên đơn hàng on Quick Order
// ============================================================================
test('T32-M09 [TC03] M09-B: Loại dịch vụ + CODE same row (0 COD), Nhà cung cấp full-width row below, safe service switch, Quick Order has 0 Tên đơn hàng', withDom(390, 844, async (win, doc) => {
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  // --- A. Quick Order (Mobile 390px) ---
  const qHost = doc.createElement('div');
  doc.body.appendChild(qHost);
  const qDispose = renderOpsQuickOrderView(qHost, {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', staffId: 'NV010' },
    bootstrap: { actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' }, config: { activeDataEnv: 'pilot' } },
    state: { suppliersCache: [MOCK_HOTEL_SUP, MOCK_CAR_SUP], catalogHotels: [] },
    client: {
      listSuppliers: async () => ({ suppliers: [MOCK_HOTEL_SUP, MOCK_CAR_SUP] }),
      listSupplierVouchers: async () => ({ vouchers: [] }),
      listSupplierProducts: async () => ({ products: [] }),
      searchCustomers: async () => ({ customers: [] })
    },
    onToast() {},
    getHotelRoomTypes: async () => ({ options: ['Superior Partial Ocean View'], hasCatalogRooms: true, loadError: false })
  }, {
    guestRepName: 'Trần Thị Mai',
    supplier: MOCK_HOTEL_SUP,
    supplierCode: MOCK_HOTEL_SUP.supplierCode,
    supplierName: MOCK_HOTEL_SUP.name,
    supplierCodeRef: 'SHL-2026',
    roomLines: [{ roomName: 'Superior Partial Ocean View', qty: 1, unitSell: 3700000, unitNet: 3500000 }]
  });

  try {
    // Quick Order MUST NOT add Tên đơn hàng
    assert.equal(qHost.querySelector('[data-field="orderName"]'), null, 'Quick Order must NOT have orderName input');
    assert.equal(qHost.textContent.includes('Tên đơn hàng'), false, 'Quick Order must NOT show Tên đơn hàng');

    // Row 1: Loại dịch vụ (default hotel / Khách sạn) + CODE (0 COD)
    const qTypeCodeRow = qHost.querySelector('[data-service-type-code-row="true"]');
    const qSupFullRow = qHost.querySelector('[data-supplier-full-row="true"]');
    assert.ok(qTypeCodeRow && qSupFullRow, 'Quick Order must have separate Loại dịch vụ+CODE row and Nhà cung cấp full-width row');
    assert.equal(qTypeCodeRow.nextElementSibling, qSupFullRow, 'Nhà cung cấp row must sit immediately below Loại dịch vụ + CODE row');

    const qSvcSel = qTypeCodeRow.querySelector('select[data-field="serviceType"]');
    const qCodeLbl = qTypeCodeRow.querySelector('[data-field-label="supplierCodeRef"]');
    const qCodeInp = qTypeCodeRow.querySelector('input[data-field="supplierCodeRef"]');
    assert.ok(qSvcSel && qCodeLbl && qCodeInp);
    assert.equal(qSvcSel.value, 'hotel', 'Default Loại dịch vụ on Booking must be hotel (Khách sạn)');
    assert.equal(qSvcSel.options[qSvcSel.selectedIndex].textContent.trim(), 'Khách sạn');
    assert.equal(qCodeLbl.textContent.trim(), 'CODE');
    assert.equal(qCodeInp.placeholder, 'Nhập CODE');
    assert.equal(/\bCOD\b/.test(qHost.textContent), false, 'Quick Order must have 0 COD text');
    assert.equal(/Nhập COD\b/.test(qHost.innerHTML), false, 'Quick Order must have 0 Nhập COD placeholder');
    assert.ok(qSupFullRow.querySelector('input[data-field="supplierName"]'), 'Nhà cung cấp must sit inside its own full-width row');

    // Switch Loại dịch vụ: hotel -> car -> ticket -> hotel without losing guest name, CODE, or room lines!
    qSvcSel.value = 'car';
    qSvcSel.dispatchEvent(new win.Event('change', { bubbles: true }));
    assert.equal(qHost.querySelector('[data-quick-room-lines="true"]').hidden, true, 'Hotel room lines hide on car service');
    assert.equal(qHost.querySelector('[data-non-hotel-fields="true"]').hidden, false, 'Non-hotel fields show on car service');
    assert.equal(qHost.querySelector('input[data-field="guestRepName"]').value, 'Trần Thị Mai', 'Customer data preserved');
    assert.equal(qHost.querySelector('input[data-field="supplierCodeRef"]').value, 'SHL-2026', 'CODE preserved');

    qSvcSel.value = 'ticket';
    qSvcSel.dispatchEvent(new win.Event('change', { bubbles: true }));
    assert.equal(qHost.querySelector('[data-quick-ticket-section="true"]').hidden, false, 'Ticket section shows on ticket service');

    qSvcSel.value = 'hotel';
    qSvcSel.dispatchEvent(new win.Event('change', { bubbles: true }));
    assert.equal(qHost.querySelector('[data-quick-room-lines="true"]').hidden, false, 'Hotel room lines restored on hotel');
    assert.equal(qHost.querySelector('[data-field="unitSell"]').value, '3.700.000', 'Previously entered hotel room price preserved');
  } finally {
    qDispose();
    qHost.remove();
  }

  // --- B. Detailed Order (2 services: switching #0 does NOT lose #1 or order fields) ---
  const dHost = doc.createElement('div');
  doc.body.appendChild(dHost);
  const dHandle = renderOpsDetailedOrderView(dHost, {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', staffId: 'NV010' },
    state: { suppliersCache: [MOCK_HOTEL_SUP, MOCK_CAR_SUP] },
    client: { listSuppliers: async () => ({ suppliers: [MOCK_HOTEL_SUP, MOCK_CAR_SUP] }) },
    onToast() {}
  }, {
    guestRepName: 'Lê Hoàng Nam',
    orderName: 'Đơn Đà Nẵng 3N2Đ',
    items: [
      {
        serviceType: 'hotel',
        supplierCode: MOCK_HOTEL_SUP.supplierCode,
        supplierName: MOCK_HOTEL_SUP.name,
        selectedSupplier: MOCK_HOTEL_SUP,
        supplierCodeRef: 'CONF-KS-01',
        checkIn: '2026-12-29',
        checkOut: '2026-12-31',
        roomLines: [{ roomName: 'Superior', qty: 1, unitSell: 3700000, unitNet: 3500000 }],
        expanded: true
      },
      {
        serviceType: 'car',
        supplierCode: MOCK_CAR_SUP.supplierCode,
        supplierName: MOCK_CAR_SUP.name,
        selectedSupplier: MOCK_CAR_SUP,
        supplierCodeRef: 'CONF-XE-02',
        checkIn: '2026-12-29',
        checkOut: '2026-12-29',
        roomLines: [{ roomName: 'Xe 16 chỗ đón sân bay', qty: 1, unitSell: 1200000, unitNet: 900000 }],
        expanded: true
      }
    ]
  });

  try {
    const svc0 = dHost.querySelector('[data-service-index="0"]');
    const dTypeCodeRow = svc0.querySelector('[data-service-type-code-row="true"]');
    const dSupFullRow = svc0.querySelector('[data-supplier-full-row="true"]');
    assert.ok(dTypeCodeRow && dSupFullRow, 'Detailed Order must have Loại dịch vụ + CODE row and Nhà cung cấp full-width row');
    assert.equal(dTypeCodeRow.nextElementSibling, dSupFullRow, 'Nhà cung cấp row must sit immediately below Loại dịch vụ + CODE row');

    const dSvcSel = dTypeCodeRow.querySelector('select[data-field="serviceType"]');
    const dCodeLbl = dTypeCodeRow.querySelector('[data-field-label="supplierCodeRef"]');
    const dCodeInp = dTypeCodeRow.querySelector('input[data-field="supplierCodeRef"]');
    assert.equal(dSvcSel.value, 'hotel');
    assert.equal(dCodeLbl.textContent.trim(), 'CODE');
    assert.equal(dCodeInp.placeholder, 'Nhập CODE');
    assert.equal(/\bCOD\b/.test(dHost.textContent), false, 'Detailed Order must have 0 COD text');
    assert.equal(/Nhập COD\b/.test(dHost.innerHTML), false, 'Detailed Order must have 0 Nhập COD placeholder');

    // Switch service #0 from hotel -> flight -> verify service #1 (car) & order fields remain 100% untouched
    dSvcSel.value = 'flight';
    dSvcSel.dispatchEvent(new win.Event('change', { bubbles: true }));
    const svc0After = dHost.querySelector('[data-service-index="0"]');
    const svc1After = dHost.querySelector('[data-service-index="1"]');
    assert.equal(svc0After.getAttribute('data-service-type'), 'flight');
    assert.equal(svc0After.querySelector('input[data-field="supplierCodeRef"]').value, 'CONF-KS-01', 'Service #0 CODE preserved');
    assert.equal(svc1After.getAttribute('data-service-type'), 'car', 'Service #1 type untouched');
    assert.equal(svc1After.querySelector('input[data-field="supplierCodeRef"]').value, 'CONF-XE-02', 'Service #1 CODE untouched');
    assert.equal(svc1After.querySelector('input[data-field="roomName"]').value, 'Xe 16 chỗ đón sân bay', 'Service #1 room/desc untouched');
    assert.equal(dHost.querySelector('input[data-field="guestRepName"]').value, 'Lê Hoàng Nam');
    assert.equal(dHost.querySelector('input[data-field="orderName"]').value, 'Đơn Đà Nẵng 3N2Đ');
  } finally {
    dHandle.destroy();
    dHost.remove();
  }
}));

// ============================================================================
// TC04: M09-D — Room Block (IMG_19..IMG_22): 0 Duplicate Phòng, Single Số phòng, Không thêm, Chờ NET, Mint Calc Pill, + Loại giường >= 2, 9 Surcharges
// ============================================================================
test('T32-M09 [TC04] M09-D: Zero duplicate Phòng/Số phòng, single Số phòng input, Chờ NET, mint calc pill, + Loại giường ONLY >= 2 rooms & 9 surcharge presets on both views', withDom(390, 844, async (win, doc) => {
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  // --- A. Quick Order ---
  const qHost = doc.createElement('div');
  doc.body.appendChild(qHost);
  const qDispose = renderOpsQuickOrderView(qHost, {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', staffId: 'NV010' },
    bootstrap: { actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' }, config: { activeDataEnv: 'pilot' } },
    state: { suppliersCache: [MOCK_HOTEL_SUP], catalogHotels: [] },
    client: {
      listSuppliers: async () => ({ suppliers: [MOCK_HOTEL_SUP] }),
      listSupplierVouchers: async () => ({ vouchers: [] }),
      listSupplierProducts: async () => ({ products: [] }),
      searchCustomers: async () => ({ customers: [] })
    },
    onToast() {},
    getHotelRoomTypes: async () => ({ options: ['Superior Partial Ocean View'], hasCatalogRooms: true, loadError: false })
  }, {
    supplier: MOCK_HOTEL_SUP,
    supplierCode: MOCK_HOTEL_SUP.supplierCode,
    supplierName: MOCK_HOTEL_SUP.name,
    checkIn: '2026-12-29',
    checkOut: '2026-12-31',
    guestRepName: 'Nguyễn Văn A',
    roomLines: [{ roomName: 'Superior Partial Ocean View', qty: 1, bedType: 'Twin', unitSell: 3700000, unitNet: null }]
  });

  try {
    const qRoomLine = qHost.querySelector('[data-quick-room-line="0"]');
    // Strictly 1 room-quantity input (ZERO duplicate top-right Số phòng!)
    const qQtyInputs = qRoomLine.querySelectorAll('input[data-field="roomQty"], input[data-bed-field="qty"]');
    assert.equal(qQtyInputs.length, 1, 'Quick Order single-bed row must have STRICTLY 1 Số phòng input');

    // Extra bed option text "Không thêm" preserved; NET missing -> Chờ NET
    const qEbSel = qRoomLine.querySelector('select[data-bed-field="extraBed"]');
    assert.equal(qEbSel.options[0].textContent.trim(), 'Không thêm');
    const qNetInp = qRoomLine.querySelector('input[data-field="unitNet"]');
    assert.equal(qNetInp.placeholder, 'Chờ NET');
    assert.equal(qHost.querySelector('[data-summary-payable-total]').textContent.trim(), 'Chờ NET');

    // At 1 room: + Loại giường MUST be hidden
    const qAddBedBtn = qRoomLine.querySelector('[data-quick-action="add-bed-row"]');
    assert.equal(qAddBedBtn.hidden, true, 'Quick Order + Loại giường must be hidden at 1 room');
    assert.equal(qHost.querySelectorAll('[data-quick-action="add-bed-row-bar"]:not([hidden])').length, 0, '0 duplicate visible + Loại giường');

    // Change to 2 rooms -> mint calc pill updates to "2 phòng × 2 đêm" + "14.800.000đ" AND + Loại giường appears
    qQtyInputs[0].value = '2';
    qQtyInputs[0].dispatchEvent(new win.Event('input', { bubbles: true }));
    const qCalc = qRoomLine.querySelector('[data-room-calc-line="true"]');
    assert.equal(qCalc.hidden, false);
    assert.ok(qCalc.textContent.includes('2 phòng × 2 đêm'));
    assert.ok(qCalc.textContent.includes('14.800.000đ'));
    assert.equal(qHost.querySelector('[data-rooms-total-meta="true"]').textContent.trim(), '2 phòng × 2 đêm');
    assert.equal(qHost.querySelector('[data-rooms-total-val="true"]').textContent.trim(), '14.800.000đ');
    assert.equal(qAddBedBtn.hidden, false, 'Quick Order + Loại giường must appear when >= 2 rooms');

    // Open + Phụ thu -> 9 surcharge presets intact
    qHost.querySelector('[data-quick-action="toggle-surcharge-panel"]').click();
    assert.equal(qHost.querySelectorAll('[data-surcharge-preset]').length, 9, 'Quick Order must preserve all 9 surcharge presets');
  } finally {
    qDispose();
    qHost.remove();
  }

  // --- B. Detailed Order ---
  const dHost = doc.createElement('div');
  doc.body.appendChild(dHost);
  const dHandle = renderOpsDetailedOrderView(dHost, {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', staffId: 'NV010' },
    state: { suppliersCache: [MOCK_HOTEL_SUP] },
    client: { listSuppliers: async () => ({ suppliers: [MOCK_HOTEL_SUP] }) },
    onToast() {}
  }, {
    guestRepName: 'Nguyễn Văn A',
    items: [{
      serviceType: 'hotel',
      supplierCode: MOCK_HOTEL_SUP.supplierCode,
      supplierName: MOCK_HOTEL_SUP.name,
      selectedSupplier: MOCK_HOTEL_SUP,
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      roomLines: [{ roomName: 'Superior Partial Ocean View', qty: 1, bedType: 'Twin', unitSell: 3700000, unitNet: null }],
      expanded: true
    }]
  });

  try {
    const dRoomLine = dHost.querySelector('[data-room-line-index="0"]');
    // Strictly 1 room-quantity input (ZERO duplicate top-right Phòng!)
    const dQtyInputs = dRoomLine.querySelectorAll('input[data-field="roomQty"], input[data-bed-field="qty"]');
    assert.equal(dQtyInputs.length, 1, 'Detailed Order single-bed row must have STRICTLY 1 Số phòng input');
    assert.equal(dRoomLine.querySelector('[data-action="add-room-surcharge"]'), null, 'Redundant per-room surcharge clutter removed');

    // Extra bed "Không thêm" + NET "Chờ NET"
    const dEbSel = dRoomLine.querySelector('select[data-bed-field="extraBed"]');
    assert.equal(dEbSel.options[0].textContent.trim(), 'Không thêm');
    assert.equal(dRoomLine.querySelector('input[data-field="unitNet"]').placeholder, 'Chờ NET');
    assert.equal(dHost.querySelector('[data-summary-row="total-payable"] .ops-do-sum-val').textContent.trim(), 'Chờ NET');

    // At 1 room: + Loại giường MUST be hidden
    const dAddBedBtn = dRoomLine.querySelector('[data-action="add-bed-row"]');
    assert.equal(dAddBedBtn.hidden, true, 'Detailed Order + Loại giường must be hidden at 1 room');

    // Change to 2 rooms -> mint calc pill + desktop inline total + "+ Loại giường" visible
    dQtyInputs[0].value = '2';
    dQtyInputs[0].dispatchEvent(new win.Event('input', { bubbles: true }));
    const dCalc = dRoomLine.querySelector('[data-room-calc-line="true"]');
    assert.equal(dCalc.hidden, false);
    assert.ok(dCalc.textContent.includes('2 phòng × 2 đêm'));
    assert.ok(dCalc.textContent.includes('14.800.000đ'));
    assert.equal(dHost.querySelector('[data-rooms-total-meta="true"]').textContent.trim(), '2 phòng × 2 đêm');
    assert.equal(dHost.querySelector('[data-rooms-total-val="true"]').textContent.trim(), '14.800.000đ');
    assert.equal(dAddBedBtn.hidden, false, 'Detailed Order + Loại giường must appear when >= 2 rooms');

    // Click + Loại giường -> splits 2 rooms into 1 Double + 1 Twin (sum = 2)
    dAddBedBtn.click();
    const splitRows = dRoomLine.querySelectorAll('[data-bed-config-row]');
    assert.equal(splitRows.length, 2);
    const splitSum = Array.from(splitRows).reduce((s, r) => s + Number(r.querySelector('[data-bed-field="qty"]').value), 0);
    assert.equal(splitSum, 2);

    // Click + Phụ thu -> 9 surcharge presets preserved
    dHost.querySelector('[data-action="add-surcharge"]').click();
    assert.equal(dHost.querySelector('select[data-field="surchargePreset"]').options.length, 9, 'Detailed Order must preserve all 9 surcharge presets');
  } finally {
    dHandle.destroy();
    dHost.remove();
  }
}));

// ============================================================================
// TC05: M09-E (IMG_23) — Zero Duplicate "+ Tạo mới" Buttons, Single "+ Tạo khách mới" Opens Matching Form
// ============================================================================
test('T32-M09 [TC05] M09-E: Zero duplicate "+ Tạo mới" buttons, strictly 1 "+ Tạo khách mới" opening exact form by Loại khách on BOTH views', withDom(390, 844, async (win, doc) => {
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  const createdRecords = [];
  const createCustomerMock = async (cust) => {
    createdRecords.push(cust);
    const isRetail = cust.customerType === 'RETAIL';
    return {
      ok: true,
      customer: {
        customerId: isRetail ? 'cust_ret_m09' : 'cust_ag_m09',
        profileCode: isRetail ? 'K0901' : 'D0902',
        customerType: cust.customerType,
        aliasName: cust.name,
        ctvName: isRetail ? '' : cust.name,
        defaultGuestRepName: cust.name,
        phone: cust.phone
      }
    };
  };

  for (const kind of ['quick', 'detailed']) {
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const cleanup = kind === 'quick'
      ? renderOpsQuickOrderView(host, {
        doc,
        actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', staffId: 'NV010' },
        bootstrap: { actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' }, config: { activeDataEnv: 'pilot' } },
        state: { suppliersCache: [MOCK_HOTEL_SUP], catalogHotels: [] },
        client: {
          listSuppliers: async () => ({ suppliers: [MOCK_HOTEL_SUP] }),
          listSupplierVouchers: async () => ({ vouchers: [] }),
          listSupplierProducts: async () => ({ products: [] }),
          searchCustomers: async () => ({ customers: [] }),
          createCustomer: createCustomerMock
        },
        onToast() {}
      }, {})
      : renderOpsDetailedOrderView(host, {
        doc,
        actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', staffId: 'NV010' },
        state: { suppliersCache: [MOCK_HOTEL_SUP] },
        client: {
          listSuppliers: async () => ({ suppliers: [MOCK_HOTEL_SUP] }),
          searchCustomers: async () => ({ customers: [] }),
          createCustomer: createCustomerMock
        },
        onToast() {}
      }, {});

    try {
      // 1. ZERO duplicate "+ Tạo mới" buttons anywhere
      assert.equal(host.querySelector('[data-action="quick-create-retail"]'), null, `${kind}: duplicate quick-create-retail must be removed`);
      assert.equal(host.querySelector('[data-action="quick-create-partner"]'), null, `${kind}: duplicate quick-create-partner must be removed`);
      const allBtns = Array.from(host.querySelectorAll('button'));
      const dupTaoMoi = allBtns.filter((b) => b.textContent.trim() === '+ Tạo mới');
      assert.equal(dupTaoMoi.length, 0, `${kind}: must have 0 "+ Tạo mới" buttons`);

      // 2. Strictly ONE "+ Tạo khách mới" button inside Khách hàng card header
      const createCustBtns = allBtns.filter((b) => b.textContent.trim() === '+ Tạo khách mới');
      assert.equal(createCustBtns.length, 1, `${kind}: must have strictly 1 "+ Tạo khách mới" button`);
      const createBtn = createCustBtns[0];

      // 3. In RETAIL mode -> clicking opens Retail panel ONLY & creates RETAIL customer
      const custSel = host.querySelector('select[data-field="customerType"]');
      assert.equal(custSel.value, 'RETAIL');
      createBtn.click();
      assert.equal(host.querySelector('[data-retail-create-panel="true"]').hidden, false, `${kind}: retail panel opens`);
      assert.equal(host.querySelector('[data-partner-create-panel="true"]').hidden, true, `${kind}: partner panel stays hidden`);
      host.querySelector('input[data-field="newRetailName"]').value = `Khách Lẻ ${kind}`;
      host.querySelector('input[data-field="newRetailPhone"]').value = '0901234567';
      host.querySelector('[data-action="save-new-retail"]').click();
      await waitFor(() => host.querySelector('input[data-field="retailCustomerName"]').value.includes('K0901'), { label: `${kind} retail linked` });

      // 4. Switch to CTV_AGENCY -> clicking opens Partner panel ONLY & creates AGENCY partner
      custSel.value = 'CTV_AGENCY';
      custSel.dispatchEvent(new win.Event('change', { bubbles: true }));
      createBtn.click();
      assert.equal(host.querySelector('[data-partner-create-panel="true"]').hidden, false, `${kind}: partner panel opens`);
      assert.equal(host.querySelector('[data-retail-create-panel="true"]').hidden, true, `${kind}: retail panel stays hidden`);
      host.querySelector('select[data-field="newPartnerSubType"]').value = 'AGENCY';
      host.querySelector('input[data-field="newPartnerName"]').value = `Đại lý ${kind}`;
      host.querySelector('input[data-field="newPartnerPhone"]').value = '0909876543';
      host.querySelector('[data-action="save-new-partner"]').click();
      await waitFor(() => host.querySelector('input[data-field="ctvName"]').value.includes('D0902'), { label: `${kind} agency linked` });
    } finally {
      if (typeof cleanup === 'function') cleanup();
      else cleanup.destroy();
      host.remove();
    }
  }

  assert.equal(createdRecords.length, 4, 'Both RETAIL and AGENCY creation succeeded via single + Tạo khách mới on both views');
}));
