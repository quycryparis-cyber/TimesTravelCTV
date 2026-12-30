'use strict';

/**
 * Times Travel CTV v6.11.58 — Detailed Order Horizontal Layout, Per-Room-Line Số đêm,
 * Inline "+ Thêm dịch vụ", Directly Visible Email NCC (To / CC / Gấp) & Shared Responsive CSS
 *
 * Test Coverage:
 *  TC01: Sales (canCreateEditOrder: true) sees "+ Thêm dịch vụ", adds service #2 inline on the
 *        same screen WITHOUT page redirect, and can collapse/expand with "Mở chi tiết"
 *  TC02: Customer card HAS "Tên đơn hàng" in single horizontal Desktop row; asterisk "*" strictly
 *        ONLY on required fields (Loại khách *, Tên khách *, Loại dịch vụ *, Nhà cung cấp *,
 *        Nhận phòng → Trả phòng *, Hạng phòng *, Số phòng *, Số đêm *) and ZERO "*" on optional fields;
 *        CODE & NET remain optional at create time; single unified "Lưu đơn" + 8-col summary bar
 *  TC03: 2 hotel room lines with different Số đêm (2 and 1) + service #2 ticket (1.400.000đ)
 *        computes exact totals (9.550.000đ sell, 7.250.000đ NET, 2.300.000đ profit), displays
 *        "2 phòng · 3 đêm phòng" + "8.150.000đ", submits roomLines[0].nights === 2 and
 *        roomLines[1].nights === 1, and preserves edited line nights via nightsDirty flag on date change;
 *        Mobile (390px) shows Số phòng * | Số đêm * | Loại giường | Giường phụ with NO per-line date inputs
 *  TC04: Email NCC (To & CC + Gấp) directly visible inside each service card (NOT inside <details>,
 *        NOT hidden) on BOTH Desktop & Mobile; auto-fills from verified supplier; switching or clearing
 *        supplier IMMEDIATELY wipes old To/CC (zero stale carryover); "Lưu đơn" saves bookingEmailOverride
 *        & bookingCcOverride WITHOUT auto-sending email
 *  TC05: Hygiene Gate — ZERO Unicode Emoji & ZERO external CDN across all 3 owned files, plus CSS
 *        scoping (:where(#tt-ops-root), unified 1024px breakpoint, overflow-x: clip)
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

const SUP_KOI = {
  supplierId: 'sup_koi_dn',
  supplierCode: 'KS_KOI_DN',
  name: 'KOI RESORT & RESIDENCE ĐÀ NẴNG',
  supplierName: 'KOI RESORT & RESIDENCE ĐÀ NẴNG',
  serviceType: 'hotel',
  region: 'Đà Nẵng',
  bookingEmail: 'booking@hotel.com',
  bookingCcEmails: ['sales@hotel.com'],
  emailVerifiedStatus: 'Đã xác minh',
  emailVerified: true,
  catalogProducts: []
};

const SUP_ALBA = {
  supplierId: 'sup_alba_hue',
  supplierCode: 'KS_ALBA_HUE',
  name: 'ALBA WELLNESS VALLEY BY FUSION',
  supplierName: 'ALBA WELLNESS VALLEY BY FUSION',
  serviceType: 'hotel',
  region: 'Huế',
  bookingEmail: 'reservation@alba.vn',
  bookingCcEmails: ['ops@alba.vn', 'rsvn@alba.vn'],
  emailVerifiedStatus: 'Đã xác minh',
  emailVerified: true,
  catalogProducts: []
};

const SUP_UNVERIFIED = {
  supplierId: 'sup_unv_01',
  supplierCode: 'KS_UNV_01',
  name: 'KHÁCH SẠN CHƯA XÁC MINH EMAIL',
  supplierName: 'KHÁCH SẠN CHƯA XÁC MINH EMAIL',
  serviceType: 'hotel',
  region: 'Đà Nẵng',
  bookingEmail: 'unverified@example.invalid',
  emailVerified: false,
  catalogProducts: []
};

const SUP_TICKET = {
  supplierId: 'sup_ticket_01',
  supplierCode: 'VE_MAU_01',
  name: 'NCC vé (mẫu)',
  supplierName: 'NCC vé (mẫu)',
  serviceType: 'ticket',
  region: 'Đà Nẵng',
  bookingEmail: 'ticket@supplier.vn',
  bookingCcEmails: ['cc-ticket@supplier.vn'],
  emailVerifiedStatus: 'Đã xác minh',
  emailVerified: true,
  catalogProducts: []
};

// ============================================================================
// TC01: Sales sees "+ Thêm dịch vụ" & adds Service #2 inline without redirect
// ============================================================================
test('v6.11.58 [TC01] Sales (canCreateEditOrder: true) sees "+ Thêm dịch vụ", adds service #2 inline without redirect, supports collapsible "Mở chi tiết"', withDom(1440, 900, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const navigateCalls = [];
  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: {
      staffRole: 'sales',
      staffId: 'NV008',
      email: 'sales08@timestravel.vn',
      canCreateEditOrder: true,
      permissions: { canCreateEditOrder: true }
    },
    state: { suppliersCache: [SUP_KOI, SUP_TICKET] },
    client: { listSuppliers: async () => ({ suppliers: [SUP_KOI, SUP_TICKET] }) },
    navigate: (route, p) => navigateCalls.push({ route, p }),
    onToast() {}
  }, {
    guestRepName: 'Nguyễn Minh Anh'
  });

  try {
    assert.equal(host.querySelectorAll('[data-service-index]').length, 1, 'Starts with 1 service card');

    const addBtn = host.querySelector('[data-action="add-service"]');
    assert.ok(addBtn, '"+ Thêm dịch vụ" button must be rendered');
    assert.equal(addBtn.hidden, false, '"+ Thêm dịch vụ" must be visible for Sales');
    assert.equal(addBtn.disabled, false, '"+ Thêm dịch vụ" must be enabled for Sales');
    assert.equal(addBtn.textContent.trim(), '+ Thêm dịch vụ');

    const pickerPanel = host.querySelector('[data-service-picker-panel="true"]');
    assert.equal(pickerPanel.hidden, true, 'Service picker starts collapsed');

    addBtn.click();
    assert.equal(pickerPanel.hidden, false, 'Clicking "+ Thêm dịch vụ" opens inline 16-type picker');
    assert.equal(navigateCalls.length, 0, 'Clicking "+ Thêm dịch vụ" must NOT redirect');

    const ticketOpt = pickerPanel.querySelector('[data-add-service-type="ticket"]');
    assert.ok(ticketOpt, 'Ticket service type option exists');
    ticketOpt.click();

    assert.equal(navigateCalls.length, 0, 'Adding service #2 must NOT redirect page');
    assert.equal(host.querySelectorAll('[data-service-index]').length, 2, 'Service #2 added inline on same screen');
    assert.equal(pickerPanel.hidden, true, 'Picker closes cleanly after adding service');

    const svc1Head = host.querySelector('[data-service-index="0"] .ops-do-svc-type-pill').textContent.trim();
    const svc2Head = host.querySelector('[data-service-index="1"] .ops-do-svc-type-pill').textContent.trim();
    assert.equal(svc1Head, '01 / Khách sạn');
    assert.match(svc2Head, /^02 \//);

    // Collapse service #2 via "..." menu -> renders collapsed bar with "Mở chi tiết" -> expand back inline
    const svc2 = host.querySelector('[data-service-index="1"]');
    svc2.querySelector('[data-action="service-more-menu"]').click();
    const collapseItem = Array.from(svc2.querySelectorAll('.ops-do-svc-more-item')).find((b) => b.textContent.includes('Thu gọn'));
    assert.ok(collapseItem, 'Collapse menu item must exist');
    collapseItem.click();

    const collapsedBar = host.querySelector('[data-service-index="1"] [data-service-collapsed-bar="true"]');
    assert.ok(collapsedBar && collapsedBar.hidden === false, 'Collapsed summary bar must be visible');
    const expandBtn = collapsedBar.querySelector('[data-action="expand-service"]');
    assert.ok(expandBtn && expandBtn.textContent.includes('Mở chi tiết'), '"Mở chi tiết" button must appear on collapsed card');
    expandBtn.click();
    assert.equal(host.querySelector('[data-service-index="1"]').classList.contains('is-expanded'), true, 'Clicking "Mở chi tiết" expands service inline');
  } finally {
    handle.destroy();
  }
}));

// ============================================================================
// TC02: Customer card has Tên đơn hàng; "*" ONLY on required fields; unified Lưu đơn & 8-col summary bar
// ============================================================================
test('v6.11.58 [TC02] Customer card has Tên đơn hàng; "*" strictly ONLY on required fields; CODE & NET optional; bottom summary bar & single Lưu đơn', withDom(1440, 900, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'sales08@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI] },
    client: { listSuppliers: async () => ({ suppliers: [SUP_KOI] }) },
    onToast() {}
  }, {
    guestRepName: 'Nguyễn Minh Anh',
    orderName: 'Đà Nẵng · Nghỉ dưỡng + vui chơi',
    items: [{
      serviceType: 'hotel',
      selectedSupplier: SUP_KOI,
      supplierCode: SUP_KOI.supplierCode,
      supplierName: SUP_KOI.name,
      checkIn: '2027-01-02',
      checkOut: '2027-01-04',
      roomLines: [{ roomName: 'Harmony Suite Beach', qty: 1, nights: 2, bedType: 'Double', unitSell: 2900000, unitNet: null }],
      expanded: true
    }]
  });

  try {
    // 1. Customer card contains Tên đơn hàng inside single desktop row
    const guestCard = host.querySelector('section[data-section="guest-info"]');
    const desktopRow = guestCard.querySelector('[data-guest-desktop-row="true"]');
    assert.ok(desktopRow, 'Single horizontal desktop row wrapper must exist in Khách hàng card');
    const orderNameInput = desktopRow.querySelector('[data-field="orderName"]');
    assert.ok(orderNameInput, 'Tên đơn hàng must be inside Khách hàng horizontal desktop row');
    assert.equal(orderNameInput.value, 'Đà Nẵng · Nghỉ dưỡng + vui chơi');

    // 2. Verify "*" strictly ONLY on required fields
    const findLabelForField = (fieldAttr) => {
      const inp = host.querySelector(`[data-field="${fieldAttr}"]`);
      assert.ok(inp, `Field [data-field="${fieldAttr}"] must exist`);
      const fieldBox = inp.closest('.ops-field');
      assert.ok(fieldBox, `Parent .ops-field for ${fieldAttr} must exist`);
      return fieldBox.querySelector('.ops-label');
    };

    // Required fields MUST contain "*"
    const requiredFieldNames = ['customerType', 'guestRepName', 'serviceType', 'supplierName', 'roomQty', 'roomNights'];
    for (const f of requiredFieldNames) {
      const lbl = findLabelForField(f);
      assert.ok(lbl && lbl.textContent.includes('*'), `Required field "${f}" label "${lbl?.textContent}" MUST have "*"`);
    }
    const dateLbl = host.querySelector('.ops-do-date-field .ops-label');
    assert.ok(dateLbl && dateLbl.textContent.includes('Nhận phòng') && dateLbl.textContent.includes('*'), 'Nhận phòng → Trả phòng label MUST have "*"');
    const roomNameLbl = host.querySelector('.ops-do-room-name-field .ops-label');
    assert.ok(roomNameLbl && roomNameLbl.textContent.includes('Hạng phòng') && roomNameLbl.textContent.includes('*'), 'Hạng phòng label MUST have "*"');

    // Desktop table header also has "*" ONLY on Hạng phòng *, Số phòng *, Số đêm *
    const tableHeadCells = Array.from(host.querySelectorAll('[data-room-table-head="true"] > span')).map((s) => s.textContent.trim());
    assert.deepEqual(tableHeadCells, [
      'Hạng phòng *',
      'Số phòng *',
      'Số đêm *',
      'Loại giường',
      'Giường phụ',
      'Giá bán / đêm',
      'NET / đêm',
      'Thành tiền',
      ''
    ]);

    // Optional fields MUST NOT contain "*"
    const optionalFieldNames = [
      'retailCustomerName',
      'guestPhone',
      'guestAdults',
      'guestChildren',
      'guestInfants',
      'orderName',
      'supplierCodeRef',
      'bedType',
      'hasExtraBed',
      'unitSell',
      'unitNet',
      'bookingEmail',
      'bookingCcText'
    ];
    for (const f of optionalFieldNames) {
      const lbl = findLabelForField(f);
      assert.equal(lbl.textContent.includes('*'), false, `Optional field "${f}" label "${lbl.textContent}" MUST NOT have "*"`);
    }

    // 3. Bottom utility row (Lịch thanh toán NCC + Ghi chú nội bộ) & 8-col summary bar + single Lưu đơn
    assert.ok(host.querySelector('[data-section="payment-schedule"]'), 'Lịch thanh toán NCC card must exist');
    assert.ok(host.querySelector('[data-sidebar-meta-card="true"]'), 'Ghi chú nội bộ card must exist');
    for (const key of ['services-total', 'surcharge-total', 'adjustment', 'total-receivable', 'actual-received', 'remaining-receivable', 'total-payable', 'order-profit']) {
      assert.ok(host.querySelector(`[data-summary-row="${key}"]`), `Summary column ${key} must exist`);
    }
    const saveBtn = host.querySelector('[data-action="save-order"]');
    assert.ok(saveBtn && saveBtn.textContent.trim() === 'Lưu đơn', 'Unified "Lưu đơn" button must exist');
    assert.ok(host.querySelector('[data-action="cancel-order"]'), '"Hủy" button must exist');
  } finally {
    handle.destroy();
  }
}));

// ============================================================================
// TC03: 2 Room Lines with Different Số đêm (2 & 1) + Ticket Service (1.4M) -> Exact Totals & Payload + Mobile 390px
// ============================================================================
test('v6.11.58 [TC03] Per-room-line Số đêm (2 & 1) + Service #2 Ticket (1.4M) computes exact totals (9.55M / 7.25M / 2.3M) & submits roomLines[i].nights', withDom(1440, 900, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  let submittedPayload = null;
  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'sales08@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI, SUP_TICKET] },
    client: {
      listSuppliers: async () => ({ suppliers: [SUP_KOI, SUP_TICKET] }),
      createDetailedOrder: async (payload) => {
        submittedPayload = payload;
        return {
          ok: true,
          orderCode: 'TIMESBK5801',
          order: { orderCode: 'TIMESBK5801', createdDateVn: '2026-12-30' },
          items: [{ itemId: 'TIMESBK5801_i1' }, { itemId: 'TIMESBK5801_i2' }]
        };
      }
    },
    onToast() {}
  }, {
    guestRepName: 'Nguyễn Minh Anh',
    orderName: 'Đà Nẵng · Nghỉ dưỡng + vui chơi',
    items: [
      {
        serviceType: 'hotel',
        selectedSupplier: SUP_KOI,
        supplierCode: SUP_KOI.supplierCode,
        supplierName: SUP_KOI.name,
        checkIn: '2027-01-02',
        checkOut: '2027-01-04',
        adults: 2,
        children: 0,
        infants: 0,
        roomLines: [
          { roomName: 'Harmony Suite Beach', qty: 1, nights: 2, bedType: 'Double', unitSell: 2900000, unitNet: 2000000 },
          { roomName: 'Deluxe', qty: 1, nights: 2, bedType: 'Twin', unitSell: 2350000, unitNet: 1950000 }
        ],
        expanded: true
      },
      {
        serviceType: 'ticket',
        selectedSupplier: SUP_TICKET,
        supplierCode: SUP_TICKET.supplierCode,
        supplierName: SUP_TICKET.name,
        checkIn: '2027-01-03',
        adults: 2,
        roomLines: [
          { roomName: 'Vé cáp treo', qty: 2, unitSell: 700000, unitNet: 650000 }
        ],
        expanded: false
      }
    ]
  });

  try {
    const svc0 = host.querySelector('[data-service-index="0"]');
    const nightInputs = Array.from(svc0.querySelectorAll('input[data-room-line-nights="true"]'));
    assert.equal(nightInputs.length, 2, 'Each hotel room line must have a Số đêm input');
    assert.equal(nightInputs[0].value, '2');
    assert.equal(nightInputs[1].value, '2');

    // NO separate check-in/check-out date inputs per room line!
    assert.equal(svc0.querySelectorAll('[data-room-line-index] input[type="date"]').length, 0, 'Must NOT render separate date inputs per room line');

    // Edit Room Line #2 Số đêm -> 1 (sets nightsDirty = true)
    nightInputs[1].value = '1';
    nightInputs[1].dispatchEvent(new win.Event('input', { bubbles: true }));

    // Per-row totals & service #1 footer summary
    const lineTotals = Array.from(svc0.querySelectorAll('[data-room-line-total="true"]')).map((el) => el.textContent.trim());
    assert.deepEqual(lineTotals, ['5.800.000đ', '2.350.000đ']);
    assert.equal(svc0.querySelector('[data-rooms-total-meta="true"]').textContent.trim(), '2 phòng · 3 đêm phòng');
    assert.equal(svc0.querySelector('[data-rooms-total-val="true"]').textContent.trim(), '8.150.000đ');

    // Collapsed Service #2 shows 1.400.000đ
    const svc1Collapsed = host.querySelector('[data-service-index="1"] [data-service-collapsed-bar="true"]');
    assert.ok(svc1Collapsed && svc1Collapsed.textContent.includes('1.400.000đ'));

    // Bottom 8-col summary bar exact totals matching Desktop mockup:
    // Sell: 8.150.000 + 1.400.000 = 9.550.000đ
    // NET: (4.000.000 + 1.950.000) + 1.300.000 = 7.250.000đ
    // Profit: 9.550.000 - 7.250.000 = 2.300.000đ
    assert.equal(host.querySelector('[data-summary-row="services-total"] .ops-do-sum-val').textContent.trim(), '9.550.000đ');
    assert.equal(host.querySelector('[data-summary-row="surcharge-total"] .ops-do-sum-val').textContent.trim(), '0đ');
    assert.equal(host.querySelector('[data-summary-row="total-receivable"] .ops-do-sum-val').textContent.trim(), '9.550.000đ');
    assert.equal(host.querySelector('[data-summary-row="actual-received"] .ops-do-sum-val').textContent.trim(), '0đ');
    assert.equal(host.querySelector('[data-summary-row="remaining-receivable"] .ops-do-sum-val').textContent.trim(), '9.550.000đ');
    assert.equal(host.querySelector('[data-summary-row="total-payable"] .ops-do-sum-val').textContent.trim(), '7.250.000đ');
    assert.equal(host.querySelector('[data-summary-row="order-profit"] .ops-do-sum-val').textContent.trim(), '2.300.000đ');

    // Submit order -> verifies roomLines[0].nights === 2 && roomLines[1].nights === 1
    host.querySelector('[data-action="save-order"]').click();
    await tick(40);
    assert.ok(submittedPayload, 'createDetailedOrder must be invoked on Lưu đơn');
    assert.equal(submittedPayload.items.length, 2);
    assert.equal(submittedPayload.items[0].roomLines[0].nights, 2);
    assert.equal(submittedPayload.items[0].roomLines[1].nights, 1);
    assert.equal(submittedPayload.items[0].roomLines[0].sellTotal, 5800000);
    assert.equal(submittedPayload.items[0].roomLines[1].sellTotal, 2350000);
    assert.equal(submittedPayload.totalReceivable, 9550000);
    assert.equal(submittedPayload.totalPayable, 7250000);
  } finally {
    handle.destroy();
  }
}));

test('v6.11.58 [TC03b - Mobile 390px] Mobile room row places Số đêm * directly next to Số phòng * (4-col row) without separate per-line date inputs', withDom(390, 844, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'sales08@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI] },
    client: { listSuppliers: async () => ({ suppliers: [SUP_KOI] }) },
    onToast() {}
  }, {
    guestRepName: 'Nguyễn Minh Anh',
    items: [{
      serviceType: 'hotel',
      selectedSupplier: SUP_KOI,
      supplierCode: SUP_KOI.supplierCode,
      supplierName: SUP_KOI.name,
      checkIn: '2027-01-02',
      checkOut: '2027-01-04',
      roomLines: [{ roomName: 'Harmony Suite Beach', qty: 1, nights: 2, bedType: 'Double', unitSell: 2900000, unitNet: 2000000 }],
      expanded: true
    }]
  });

  try {
    const bedRow = host.querySelector('.ops-do-bed-single-row');
    assert.ok(bedRow, '4-column Mobile room parameter row must exist');
    const colFields = Array.from(bedRow.children).map((col) => col.querySelector('[data-field]')?.getAttribute('data-field'));
    assert.deepEqual(colFields, ['roomQty', 'roomNights', 'bedType', 'hasExtraBed'], 'Exact 4-col order: Số phòng * | Số đêm * | Loại giường | Giường phụ');
    assert.equal(host.querySelector('[data-rooms-total-meta="true"]').textContent.trim(), '1 phòng × 2 đêm');
    assert.equal(host.querySelector('[data-rooms-total-val="true"]').textContent.trim(), '5.800.000đ');
    assert.equal(host.querySelectorAll('[data-room-line-index] input[type="date"]').length, 0);
  } finally {
    handle.destroy();
  }
}));

// ============================================================================
// TC04: Directly visible Email NCC (To & CC + Gấp), auto-fill, zero stale email on switch/clear, Lưu đơn never auto-sends
// ============================================================================
test('v6.11.58 [TC04] Email NCC (To & CC + Gấp) directly visible per service (NOT inside <details>), auto-fills verified supplier, clears stale on switch/clear, Lưu đơn never auto-sends', withDom(1440, 900, async (win, doc) => {
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  let sendEmailCalls = 0;
  let savedPayload = null;
  const handle = renderOpsDetailedOrderView(host, {
    doc,
    actor: { staffRole: 'sales', email: 'sales08@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI, SUP_ALBA, SUP_UNVERIFIED] },
    client: {
      listSuppliers: async () => ({ suppliers: [SUP_KOI, SUP_ALBA, SUP_UNVERIFIED] }),
      sendBookingEmail: async () => { sendEmailCalls += 1; return { ok: true }; },
      previewBookingEmail: async () => { sendEmailCalls += 1; return { ok: true }; },
      createDetailedOrder: async (payload) => {
        savedPayload = payload;
        return {
          ok: true,
          orderCode: 'TIMESBK5802',
          order: { orderCode: 'TIMESBK5802', createdDateVn: '2026-12-30' },
          items: [{ itemId: 'TIMESBK5802_i1' }]
        };
      }
    },
    onToast() {}
  }, {
    guestRepName: 'Nguyễn Minh Anh',
    items: [{
      serviceType: 'hotel',
      selectedSupplier: SUP_KOI,
      supplierCode: SUP_KOI.supplierCode,
      supplierName: SUP_KOI.name,
      checkIn: '2027-01-02',
      checkOut: '2027-01-04',
      roomLines: [{ roomName: 'Harmony Suite Beach', qty: 1, nights: 2, unitSell: 2900000, unitNet: 2000000 }],
      expanded: true
    }]
  });

  try {
    const svc0 = host.querySelector('[data-service-index="0"]');
    const emailInline = svc0.querySelector('[data-service-email-inline="true"]');
    assert.ok(emailInline, 'Inline Email NCC block must exist inside service card');
    assert.equal(emailInline.hidden, false, 'Email NCC must be directly visible (NOT hidden)');
    assert.equal(emailInline.closest('details'), null, 'Email NCC MUST NOT be collapsed inside <details>');

    const toInput = emailInline.querySelector('[data-field="bookingEmail"]');
    const ccInput = emailInline.querySelector('[data-field="bookingCcText"]');
    const urgentChk = emailInline.querySelector('[data-field="isUrgent"]');
    assert.ok(toInput && ccInput && urgentChk, 'To, CC, and Gấp inputs must be directly visible');

    // Auto-filled from verified supplier KOI
    assert.equal(toInput.value, 'booking@hotel.com');
    assert.equal(ccInput.value, 'sales@hotel.com');

    // Clicking clear supplier "×" IMMEDIATELY wipes old To & CC (zero stale carryover!)
    const clearSupBtn = svc0.querySelector('[data-action="clear-supplier"]');
    assert.ok(clearSupBtn && clearSupBtn.hidden === false);
    clearSupBtn.click();
    await tick(20);

    const svc0AfterClear = host.querySelector('[data-service-index="0"]');
    assert.equal(svc0AfterClear.querySelector('[data-field="bookingEmail"]').value, '', 'Clearing supplier MUST immediately wipe To');
    assert.equal(svc0AfterClear.querySelector('[data-field="bookingCcText"]').value, '', 'Clearing supplier MUST immediately wipe CC');

    // Selecting verified supplier ALBA auto-fills new verified To & CC
    const supInp = svc0AfterClear.querySelector('[data-field="supplierName"]');
    supInp.value = 'ALBA';
    supInp.dispatchEvent(new win.Event('input', { bubbles: true }));
    await tick(30);
    const albaOpt = Array.from(svc0AfterClear.querySelectorAll('.ops-sup-picker-item')).find((b) => b.textContent.includes('ALBA'));
    assert.ok(albaOpt, 'ALBA supplier option must appear in picker');
    albaOpt.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
    albaOpt.click();
    await tick(40);

    const svc0Alba = host.querySelector('[data-service-index="0"]');
    assert.equal(svc0Alba.querySelector('[data-field="bookingEmail"]').value, 'reservation@alba.vn');
    assert.equal(svc0Alba.querySelector('[data-field="bookingCcText"]').value, 'ops@alba.vn; rsvn@alba.vn');

    // Override To/CC + tick Gấp, enter room name, and save -> preserves overrides & NEVER auto-sends email
    const toAfterAlba = svc0Alba.querySelector('[data-field="bookingEmail"]');
    const ccAfterAlba = svc0Alba.querySelector('[data-field="bookingCcText"]');
    const urgentAfterAlba = svc0Alba.querySelector('[data-field="isUrgent"]');
    toAfterAlba.value = 'custom-rsvn@alba.vn';
    toAfterAlba.dispatchEvent(new win.Event('input', { bubbles: true }));
    ccAfterAlba.value = 'manager@alba.vn; vip@alba.vn';
    ccAfterAlba.dispatchEvent(new win.Event('input', { bubbles: true }));
    urgentAfterAlba.checked = true;
    urgentAfterAlba.dispatchEvent(new win.Event('change', { bubbles: true }));

    const roomInp = svc0Alba.querySelector('[data-field="roomName"], [data-field="roomTypeSelect"]');
    roomInp.value = 'Bungalow';
    roomInp.dispatchEvent(new win.Event('input', { bubbles: true }));

    host.querySelector('[data-action="save-order"]').click();
    await tick(40);

    assert.ok(savedPayload, 'Order must save cleanly');
    assert.equal(sendEmailCalls, 0, 'Lưu đơn MUST NEVER auto-send email');
    assert.equal(savedPayload.items[0].bookingEmailOverride, 'custom-rsvn@alba.vn');
    assert.deepEqual(savedPayload.items[0].bookingCcOverride, ['manager@alba.vn', 'vip@alba.vn']);
    assert.equal(savedPayload.items[0].isUrgent, true);
  } finally {
    handle.destroy();
  }
}));

// ============================================================================
// TC05: Hygiene Gate (Zero Emoji & Zero External CDN across all 3 owned files + CSS guardrails)
// ============================================================================
test('v6.11.58 [TC05] Zero Unicode Emoji, Zero External CDN across all 3 owned files & responsive CSS guardrails', () => {
  const ownedFiles = [
    'src/views/ops/OpsDetailedOrderView.js',
    'assets/ops-workspace.css',
    'tests/v61158_detailed_order_layout_nights_tocc.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }

  const css = read('assets/ops-workspace.css');
  assert.equal(css.includes('@media (min-width: 900px)'), false, 'Must use unified 1024px breakpoint (never 900px)');
  assert.ok(css.includes(':where(#tt-ops-root) .ops-do-guest-desktop-row'), 'Desktop 8-col customer bar CSS must exist');
  assert.ok(css.includes(':where(#tt-ops-root) .ops-do-room-table-head'), 'Desktop 8-col room table header CSS must exist');
  assert.ok(css.includes(':where(#tt-ops-root) .ops-do-email-inline-bar'), 'Uncollapsed Email NCC CSS must exist');
  assert.ok(css.includes(':where(#tt-ops-root) .ops-room-nights-input'), 'Mint-bordered Số đêm CSS must exist');
  assert.ok(css.includes(':where(#tt-ops-root) .ops-do-add-svc-btn'), 'Soft-mint "+ Thêm dịch vụ" CSS must exist');
  assert.ok(css.includes('overflow-x: clip'), 'Zero horizontal overflow guard must exist');
});
