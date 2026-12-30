'use strict';

/**
 * Times Travel CTV v6.11.58 — Quick Order Upgrade Test Suite
 * Verifies Items #1, #3, #4, #5 & Chị Linh's Desktop + Mobile Mockups:
 *   TC01: ITEM 1 — Sales (canCreateEditOrder: true, non-Founder) sees "+ Thêm dịch vụ",
 *         clicking adds service #2 inline on same screen (0 page navigation), submits items[] with both services;
 *         hidden on read-only persona.
 *   TC02: ITEM 4 — Per-room-line "Số đêm *" (Desktop & Mobile 390px):
 *         2 room lines (1×2×2.9M = 5.8M + 1×1×2.35M = 2.35M) -> 8.150.000đ sell, 5.950.000đ NET,
 *         2.200.000đ profit, "2 phòng · 3 đêm phòng", payload roomLines[0].nights === 2 & roomLines[1].nights === 1;
 *         0 separate check-in/check-out date inputs per room line; CODE & NET optional at save.
 *   TC03: ITEM 3 — Desktop Horizontal Layout 1:1, NO "Tên đơn hàng" in Quick Order,
 *         asterisk "*" strictly ONLY on required fields, 6-metric bottom summary & 3 footer buttons.
 *   TC04: ITEM 5 — "Email NCC" To & CC directly visible (NOT collapsed in <details>) on Desktop & Mobile,
 *         auto-fills verified supplier, immediately clears stale email on supplier switch/clear,
 *         "Lưu đơn" saves bookingEmailOverride & bookingCcOverride and NEVER calls sendItemEmail.
 *   TC05: Strict Hygiene Gate — 0 Unicode Emoji, 0 External CDN.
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

const SUP_KOI = {
  supplierId: 'sup_koi_001',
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

const SUP_SHILLA = {
  supplierId: 'sup_shilla_002',
  supplierCode: 'KS_SHILLA_DN',
  name: 'SHILLA MONOGRAM ĐÀ NẴNG',
  supplierName: 'SHILLA MONOGRAM ĐÀ NẴNG',
  serviceType: 'hotel',
  region: 'Đà Nẵng',
  bookingEmail: 'rsvn@shilla.vn',
  bookingCcEmails: ['ops@shilla.vn'],
  emailVerifiedStatus: 'Đã xác minh',
  emailVerified: true,
  catalogProducts: []
};

const SUP_UNVERIFIED = {
  supplierId: 'sup_unver_003',
  supplierCode: 'KS_UNVER_03',
  name: 'HOTEL CHƯA XÁC MINH',
  supplierName: 'HOTEL CHƯA XÁC MINH',
  serviceType: 'hotel',
  region: 'Huế',
  bookingEmail: 'unverified@example.com',
  bookingCcEmails: ['cc-unver@example.com'],
  emailVerifiedStatus: 'Chờ xác minh',
  emailVerified: false,
  catalogProducts: []
};

const SUP_CAR = {
  supplierId: 'sup_car_004',
  supplierCode: 'XE_DN_04',
  name: 'XE DU LỊCH ĐÀ NẴNG',
  supplierName: 'XE DU LỊCH ĐÀ NẴNG',
  serviceType: 'car',
  region: 'Đà Nẵng',
  bookingEmail: 'xe@dn.vn',
  bookingCcEmails: ['dieuhanh@dn.vn'],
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

function makeBaseCtx(doc, overrides = {}) {
  const createdPayloads = [];
  let sendEmailCalls = 0;
  let navCalls = 0;
  let handoffCalls = 0;
  let emailPreviewCalls = 0;
  const ctx = {
    doc,
    actor: {
      email: 'sales1@timestravel.vn',
      staffRole: 'sales',
      staffId: 'NV012',
      canCreateEditOrder: true,
      ...(overrides.actor || {})
    },
    bootstrap: {
      actor: {
        email: 'sales1@timestravel.vn',
        staffRole: 'sales',
        staffId: 'NV012',
        canCreateEditOrder: true,
        ...(overrides.actor || {})
      },
      config: { activeDataEnv: 'pilot' }
    },
    state: {
      suppliersCache: [SUP_KOI, SUP_SHILLA, SUP_UNVERIFIED, SUP_CAR],
      catalogHotels: []
    },
    client: {
      listSuppliers: async () => ({ suppliers: [SUP_KOI, SUP_SHILLA, SUP_UNVERIFIED, SUP_CAR] }),
      listSupplierVouchers: async () => ({ vouchers: [] }),
      listSupplierProducts: async () => ({ products: [] }),
      searchCustomers: async () => ({ customers: [] }),
      createQuickOrder: async (payload) => {
        createdPayloads.push(payload);
        return { ok: true, orderCode: 'TIMESBK5801', order: { orderCode: 'TIMESBK5801', totalReceivable: payload.totalReceivable }, items: payload.items || [payload.item] };
      },
      sendItemEmail: async () => { sendEmailCalls += 1; return { ok: true }; },
      sendSupplierEmail: async () => { sendEmailCalls += 1; return { ok: true }; },
      ...(overrides.client || {})
    },
    getHotelRoomTypes: async (sup) => {
      const c = String(sup?.supplierCode || '').toUpperCase();
      if (c === 'KS_KOI_DN') return { options: ['Harmony Suite Beach', 'Deluxe'], hasCatalogRooms: true, loadError: false };
      if (c === 'KS_SHILLA_DN') return { options: ['Superior Partial Ocean View', 'Deluxe Ocean'], hasCatalogRooms: true, loadError: false };
      return { options: [], hasCatalogRooms: false, loadError: false };
    },
    navigate: () => { navCalls += 1; },
    onHandoffToDetailed: () => { handoffCalls += 1; },
    onOpenDetailedOrder: () => { handoffCalls += 1; },
    onOpenEmailPreview: () => { emailPreviewCalls += 1; },
    onToast() {}
  };
  return {
    ctx,
    getCreatedPayloads: () => createdPayloads,
    getSendEmailCalls: () => sendEmailCalls,
    getNavCalls: () => navCalls,
    getHandoffCalls: () => handoffCalls,
    getEmailPreviewCalls: () => emailPreviewCalls
  };
}

// ============================================================================
// TC01: ITEM 1 — Inline "+ Thêm dịch vụ" for Sales (0 page navigation)
// ============================================================================
test('v6.11.58 [TC01] Sales (canCreateEditOrder: true, non-Founder) sees "+ Thêm dịch vụ", adds service #2 inline (0 navigation), submits items[]', withDom(1440, 900, async (win, doc) => {
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const harness = makeBaseCtx(doc, {
    actor: { staffRole: 'sales', canCreateEditOrder: true, isSuperAdmin: false }
  });

  const dispose = renderOpsQuickOrderView(host, harness.ctx, {
    guestRepName: 'Nguyễn Minh Anh',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    supplier: SUP_KOI,
    supplierCode: SUP_KOI.supplierCode,
    supplierName: SUP_KOI.name,
    roomLines: [{ roomName: 'Harmony Suite Beach', qty: 1, nights: 2, unitSell: 2900000, unitNet: 2000000 }]
  });

  try {
    await tick(30);
    const addSvcBtn = host.querySelector('button[data-action="add-service"]');
    assert.ok(addSvcBtn, 'Sales with canCreateEditOrder: true MUST see "+ Thêm dịch vụ" button');
    assert.equal(addSvcBtn.hidden, false);
    assert.equal(addSvcBtn.disabled, false);
    assert.equal(addSvcBtn.textContent.trim(), '+ Thêm dịch vụ');

    assert.equal(host.querySelectorAll('[data-quick-service-index]').length, 1);

    // Click "+ Thêm dịch vụ" -> adds service #2 inline on same screen, 0 navigation
    addSvcBtn.click();
    await tick(20);
    assert.equal(harness.getNavCalls(), 0, 'MUST NOT navigate away');
    assert.equal(harness.getHandoffCalls(), 0, 'MUST NOT handoff to detailed page');

    const svcCards = host.querySelectorAll('[data-quick-service-index]');
    assert.equal(svcCards.length, 2, 'Service #2 MUST render inline right below service #1');
    const svc2 = host.querySelector('[data-quick-service-index="1"]');
    assert.ok(svc2.textContent.includes('02 / '), 'Service #2 header MUST display 02 / prefix');

    // Switch Service #2 to car, pick SUP_CAR, enter sell 1.400.000 & NET 1.100.000
    const svc2TypeSel = svc2.querySelector('select[data-field="serviceType"]');
    svc2TypeSel.value = 'car';
    svc2TypeSel.dispatchEvent(new win.Event('change', { bubbles: true }));
    await tick(20);

    const svc2After = host.querySelector('[data-quick-service-index="1"]');
    const svc2SupInp = svc2After.querySelector('input[data-field="supplierName"]');
    svc2SupInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
    await tick(20);
    const carOpt = svc2After.querySelector('[data-supplier-option="XE_DN_04"]');
    assert.ok(carOpt, 'Service #2 supplier dropdown must list catalog suppliers');
    carOpt.dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
    await tick(20);

    // Verified email auto-filled on Service #2
    assert.equal(svc2After.querySelector('input[data-field="bookingEmail"]').value, 'xe@dn.vn');
    assert.equal(svc2After.querySelector('input[data-field="supplierCc"]').value, 'dieuhanh@dn.vn');

    const svc2SellInp = svc2After.querySelector('input[data-field="nonHotelSellTotal"]');
    svc2SellInp.value = '1.400.000';
    svc2SellInp.dispatchEvent(new win.Event('input', { bubbles: true }));
    const svc2NetInp = svc2After.querySelector('input[data-field="nonHotelNetTotal"]');
    svc2NetInp.value = '1.100.000';
    svc2NetInp.dispatchEvent(new win.Event('input', { bubbles: true }));

    // Combined totals: 5.800.000 + 1.400.000 = 7.200.000 sell; 4.000.000 + 1.100.000 = 5.100.000 NET; 2.100.000 profit
    assert.equal(host.querySelector('[data-receivable-value="true"]').textContent.trim(), '7.200.000đ');
    assert.equal(host.querySelector('[data-summary-payable-total="true"]').textContent.trim(), '5.100.000đ');
    assert.equal(host.querySelector('[data-summary-profit-amount="true"]').textContent.trim(), '2.100.000đ');

    // Click "Lưu đơn" -> creates order with BOTH services in payload.items[], 0 email sent
    host.querySelector('button[data-action="save-only"]').click();
    await tick(40);
    const payloads = harness.getCreatedPayloads();
    assert.equal(payloads.length, 1);
    assert.equal(Array.isArray(payloads[0].items), true);
    assert.equal(payloads[0].items.length, 2, 'createQuickOrder payload MUST submit both services in items[]');
    assert.equal(payloads[0].items[0].supplierCode, 'KS_KOI_DN');
    assert.equal(payloads[0].items[1].supplierCode, 'XE_DN_04');
    assert.equal(harness.getSendEmailCalls(), 0, 'Lưu đơn MUST NOT auto-send email');
    assert.equal(harness.getEmailPreviewCalls(), 0, 'Lưu đơn MUST NOT open email preview');
  } finally {
    dispose();
    host.remove();
  }

  // Read-only persona MUST hide "+ Thêm dịch vụ"
  const hostRo = doc.createElement('div');
  doc.body.appendChild(hostRo);
  const roHarness = makeBaseCtx(doc, { actor: { isPilotPersonaReadOnly: true, pilotPersonaActive: 'accountant' } });
  const disposeRo = renderOpsQuickOrderView(hostRo, roHarness.ctx, {});
  try {
    const roAddBtn = hostRo.querySelector('button[data-action="add-service"]');
    assert.equal(roAddBtn.hidden, true, 'Read-only persona MUST hide "+ Thêm dịch vụ"');
  } finally {
    disposeRo();
    hostRo.remove();
  }
}));

// ============================================================================
// TC02: ITEM 4 — Per-Room-Line "Số đêm *" & Exact Calculations (Desktop & Mobile)
// ============================================================================
test('v6.11.58 [TC02] 2 room lines with different Số đêm (1×2×2.9M + 1×1×2.35M) -> 8.150.000đ sell, 5.950.000đ NET, 2.200.000đ profit, 2 phòng · 3 đêm phòng, submits roomLines[i].nights', withDom(1440, 900, async (win, doc) => {
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const harness = makeBaseCtx(doc);

  const dispose = renderOpsQuickOrderView(host, harness.ctx, {
    guestRepName: 'Nguyễn Minh Anh',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    supplier: SUP_KOI,
    supplierCode: SUP_KOI.supplierCode,
    supplierName: SUP_KOI.name,
    roomLines: [
      { roomName: 'Harmony Suite Beach', qty: 1, nights: 2, bedType: 'Double', unitSell: 2900000, unitNet: 2000000 }
    ]
  });

  try {
    await tick(30);
    // Add room line #2 via "+ Hạng phòng"
    host.querySelector('[data-quick-action="add-room-line"]').click();
    await tick(20);

    const line0 = host.querySelector('[data-quick-room-line="0"]');
    const line1 = host.querySelector('[data-quick-room-line="1"]');
    assert.ok(line0 && line1, 'Both room lines rendered');

    // NO separate check-in / check-out date inputs inside room lines!
    assert.equal(line0.querySelectorAll('input[type="date"]').length, 0, 'NO date inputs per room line');
    assert.equal(line1.querySelectorAll('input[type="date"]').length, 0, 'NO date inputs per room line');

    // Line 1 defaults to 2 nights; user edits Line 2 Số đêm * -> 1, price 2.350.000, NET 1.950.000
    const nights0Inp = line0.querySelector('input[data-room-line-nights="true"]');
    const nights1Inp = line1.querySelector('input[data-room-line-nights="true"]');
    assert.equal(nights0Inp.value, '2');
    assert.equal(nights1Inp.value, '2', 'New room line defaults to service nights (2)');

    const room1Inp = line1.querySelector('input[data-field="roomTypeSelect"], input[data-field="roomName"]');
    room1Inp.value = 'Deluxe';
    room1Inp.dispatchEvent(new win.Event('input', { bubbles: true }));

    nights1Inp.value = '1';
    nights1Inp.dispatchEvent(new win.Event('input', { bubbles: true }));

    const sell1Inp = line1.querySelector('input[data-field="unitSell"]');
    sell1Inp.value = '2.350.000';
    sell1Inp.dispatchEvent(new win.Event('input', { bubbles: true }));

    const net1Inp = line1.querySelector('input[data-field="unitNet"]');
    net1Inp.value = '1.950.000';
    net1Inp.dispatchEvent(new win.Event('input', { bubbles: true }));

    // Per-line amounts
    assert.equal(line0.querySelector('[data-room-line-amount="true"]').textContent.trim(), '5.800.000đ');
    assert.equal(line1.querySelector('[data-room-line-amount="true"]').textContent.trim(), '2.350.000đ');

    // Service footer summary & Bottom 6-metric summary
    assert.equal(host.querySelector('[data-rooms-total-meta="true"]').textContent.trim(), '2 phòng · 3 đêm phòng');
    assert.equal(host.querySelector('[data-rooms-total-val="true"]').textContent.trim(), '8.150.000đ');
    assert.equal(host.querySelector('[data-summary-room-total="true"]').textContent.trim(), '8.150.000đ');
    assert.equal(host.querySelector('[data-summary-surcharge-total="true"]').textContent.trim(), '0đ');
    assert.equal(host.querySelector('[data-summary-adjustment-total="true"]').textContent.trim(), '0đ');
    assert.equal(host.querySelector('[data-receivable-value="true"]').textContent.trim(), '8.150.000đ');
    assert.equal(host.querySelector('[data-summary-payable-total="true"]').textContent.trim(), '5.950.000đ');
    assert.equal(host.querySelector('[data-summary-profit-amount="true"]').textContent.trim(), '2.200.000đ');

    // CODE is blank (optional) -> Save succeeds and submits explicit roomLines[i].nights!
    assert.equal(host.querySelector('input[data-field="supplierCodeRef"]').value, '');
    host.querySelector('button[data-action="save-only"]').click();
    await tick(40);

    const payloads = harness.getCreatedPayloads();
    assert.equal(payloads.length, 1, 'Blank CODE MUST NOT block save');
    assert.equal(payloads[0].totalReceivable, 8150000);
    assert.equal(payloads[0].item.roomLines.length, 2);
    assert.equal(payloads[0].item.roomLines[0].nights, 2);
    assert.equal(payloads[0].item.roomLines[0].sellTotal, 5800000);
    assert.equal(payloads[0].item.roomLines[1].nights, 1);
    assert.equal(payloads[0].item.roomLines[1].sellTotal, 2350000);
  } finally {
    dispose();
    host.remove();
  }
}));

test('v6.11.58 [TC02-Mobile] Mobile 390px: Số đêm * right next to Số phòng * (4-col row), 1 phòng × 2 đêm = 5.800.000đ, blank NET optional', withDom(390, 844, async (win, doc) => {
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const harness = makeBaseCtx(doc);

  const dispose = renderOpsQuickOrderView(host, harness.ctx, {
    guestRepName: 'Nguyễn Minh Anh',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    supplier: SUP_KOI,
    supplierCode: SUP_KOI.supplierCode,
    supplierName: SUP_KOI.name,
    roomLines: [{ roomName: 'Harmony Suite Beach', qty: 1, nights: 2, bedType: 'Double', unitSell: 2900000, unitNet: null }]
  });

  try {
    await tick(30);
    const singleRow = host.querySelector('[data-quick-room-line="0"] .ops-qv10-bed-single-row');
    assert.ok(singleRow, 'Mobile single-bed row exists');
    const colLabels = Array.from(singleRow.querySelectorAll('label.ops-label')).map((l) => l.textContent.trim());
    assert.deepEqual(colLabels, ['Số phòng *', 'Số đêm *', 'Loại giường', 'Giường phụ']);
    assert.equal(host.querySelector('[data-rooms-total-meta="true"]').textContent.trim(), '1 phòng × 2 đêm');
    assert.equal(host.querySelector('[data-rooms-total-val="true"]').textContent.trim(), '5.800.000đ');

    // Mobile Email card title & To/CC visible
    assert.equal(host.querySelector('[data-email-card-title="true"]').textContent.trim(), 'Email nhà cung cấp');
    assert.equal(host.querySelector('[data-email-to-label="true"]').textContent.trim(), 'To (Người nhận)');

    // Blank NET + blank CODE -> save succeeds
    host.querySelector('button[data-action="save-only"]').click();
    await tick(40);
    assert.equal(harness.getCreatedPayloads().length, 1, 'Blank NET & CODE MUST NOT block save');
    assert.equal(harness.getCreatedPayloads()[0].item.roomLines[0].unitNet, null);
  } finally {
    dispose();
    host.remove();
  }
}));

// ============================================================================
// TC03: ITEM 3 — NO "Tên đơn hàng" in Quick Order & Strict Asterisk "*" Only on Required Fields
// ============================================================================
test('v6.11.58 [TC03] Desktop Layout: NO Tên đơn hàng, "*" strictly ONLY on required fields, 6-metric bar & 3 footer buttons', withDom(1440, 900, async (_win, doc) => {
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const harness = makeBaseCtx(doc);

  const dispose = renderOpsQuickOrderView(host, harness.ctx, {
    guestRepName: 'Nguyễn Minh Anh',
    checkIn: '2027-01-02',
    checkOut: '2027-01-04',
    supplier: SUP_KOI,
    supplierCode: SUP_KOI.supplierCode,
    supplierName: SUP_KOI.name,
    roomLines: [{ roomName: 'Harmony Suite Beach', qty: 1, nights: 2, unitSell: 2900000, unitNet: 2000000 }]
  });

  try {
    await tick(30);
    // 1. ZERO Tên đơn hàng
    assert.equal(host.querySelector('[data-field="orderName"]'), null, 'Quick Order MUST NOT render orderName input');
    assert.equal(host.textContent.includes('Tên đơn hàng'), false, 'Quick Order MUST NOT show Tên đơn hàng text');

    // 2. Required legend & 8-column room head
    assert.equal(host.querySelector('[data-required-legend="true"]').textContent.trim(), '* Thông tin bắt buộc');
    const headTexts = Array.from(host.querySelectorAll('[data-v58-room-head="true"] > span'))
      .map((s) => s.textContent.trim())
      .filter(Boolean);
    assert.deepEqual(headTexts, [
      'Hạng phòng *',
      'Số phòng *',
      'Số đêm *',
      'Loại giường',
      'Giường phụ',
      'Giá bán / đêm',
      'NET / đêm',
      'Thành tiền'
    ]);

    // 3. Required fields HAVE "*" ; Optional fields have NO "*"
    const custCard = host.querySelector('[data-qv10-card="customer"]');
    const custLabels = Array.from(custCard.querySelectorAll('label.ops-label'))
      .filter((l) => !l.closest('[hidden]'))
      .map((l) => l.textContent.trim());
    assert.ok(custLabels.includes('Loại khách *'));
    assert.ok(custLabels.includes('Tên khách *'));
    assert.ok(custLabels.includes('Khách hàng'));
    assert.ok(custLabels.includes('Điện thoại'));
    assert.ok(custLabels.includes('Người lớn'));
    assert.ok(custLabels.includes('Trẻ em'));
    assert.ok(custLabels.includes('Em bé'));
    for (const optLbl of ['Khách hàng', 'Điện thoại', 'Người lớn', 'Trẻ em', 'Em bé']) {
      assert.equal(custLabels.includes(`${optLbl} *`), false, `${optLbl} must NOT have *`);
    }

    const svcMeta = host.querySelector('[data-service-meta-grid="true"]');
    const metaLabels = Array.from(svcMeta.querySelectorAll('label.ops-label')).map((l) => l.textContent.trim());
    assert.ok(metaLabels.includes('Loại dịch vụ *'));
    assert.ok(metaLabels.includes('Nhà cung cấp *'));
    assert.ok(metaLabels.includes('Nhận phòng \u2192 Trả phòng *'));
    assert.ok(metaLabels.includes('CODE'));
    assert.equal(metaLabels.includes('CODE *'), false, 'CODE must NOT have *');

    // Optional email & internal note labels have NO "*"
    const emailCard = host.querySelector('[data-qv10-card="email-supplier"]');
    assert.equal(emailCard.querySelector('[data-email-to-label="true"]').textContent.trim(), 'To');
    assert.equal(emailCard.querySelector('[data-email-cc-label="true"]').textContent.trim(), 'CC');
    assert.equal(emailCard.querySelector('[data-email-cc-label="true"]').textContent.includes('*'), false);

    // 4. Bottom summary card: 6 metrics + footer note + 3 buttons
    const metrics = Array.from(host.querySelectorAll('[data-summary-metrics-row="true"] .ops-v58-metric-label')).map((e) => e.textContent.trim());
    assert.deepEqual(metrics, [
      'Tổng dịch vụ',
      'Phụ thu',
      'Giảm giá / điều chỉnh',
      'Tổng phải thu',
      'Tổng phải chi',
      'Lợi nhuận'
    ]);
    assert.equal(host.querySelector('[data-quick-footer-note="true"]').textContent.trim(), 'Giá minh họa \u00b7 CODE và NET có thể bổ sung sau');
    assert.equal(host.querySelector('button[data-action="cancel-order"]').textContent.trim(), 'Hủy');
    assert.equal(host.querySelector('button[data-action="save-only"]').textContent.trim(), 'Lưu đơn');
    assert.equal(host.querySelector('button[data-action="save-and-email"]').textContent.trim(), 'Tạo đơn & xem email');
  } finally {
    dispose();
    host.remove();
  }
}));

// ============================================================================
// TC04: ITEM 5 — Uncollapsed Email NCC (To & CC), Verified Auto-Fill, Zero Stale Email on Switch, Save Without Auto-Send
// ============================================================================
for (const [vpLabel, vw, vh] of [['Desktop 1440px', 1440, 900], ['Mobile 390px', 390, 844]]) {
  test(`v6.11.58 [TC04 - ${vpLabel}] Email NCC To & CC directly visible (0 <details>), verified auto-fill, zero stale email on supplier switch, Lưu đơn never auto-sends`, withDom(vw, vh, async (win, doc) => {
    const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const harness = makeBaseCtx(doc);

    const dispose = renderOpsQuickOrderView(host, harness.ctx, {
      guestRepName: 'Nguyễn Minh Anh',
      checkIn: '2027-01-02',
      checkOut: '2027-01-04'
    });

    try {
      await tick(30);
      const toInp = host.querySelector('input[data-field="bookingEmail"]');
      const ccInp = host.querySelector('input[data-field="supplierCc"]');
      assert.ok(toInp && ccInp, 'To and CC inputs MUST exist');
      assert.equal(toInp.closest('details'), null, 'To input MUST NOT be collapsed inside <details>');
      assert.equal(ccInp.closest('details'), null, 'CC input MUST NOT be collapsed inside <details>');
      assert.equal(toInp.closest('[hidden]'), null, 'To input MUST be directly visible');
      assert.equal(ccInp.closest('[hidden]'), null, 'CC input MUST be directly visible');

      // 1. Pick verified Supplier A (KOI) -> auto-fills To & CC + verified badge
      const supInp = host.querySelector('input[data-field="supplierName"]');
      supInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(20);
      host.querySelector('[data-supplier-option="KS_KOI_DN"]').dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
      await tick(30);
      assert.equal(toInp.value, 'booking@hotel.com');
      assert.equal(ccInp.value, 'sales@hotel.com');
      assert.ok(host.querySelector('[data-supplier-verified-badge="true"]').textContent.includes('NCC đã xác minh'));

      // 2. Switch directly to verified Supplier B (SHILLA) -> IMMEDIATELY wipes KOI & fills SHILLA (0 stale email!)
      supInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(20);
      host.querySelector('[data-supplier-option="KS_SHILLA_DN"]').dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
      await tick(30);
      assert.equal(toInp.value, 'rsvn@shilla.vn', 'Switched supplier To MUST replace old supplier immediately');
      assert.equal(ccInp.value, 'ops@shilla.vn', 'Switched supplier CC MUST replace old supplier immediately');
      assert.equal(toInp.value.includes('hotel.com'), false);
      assert.equal(ccInp.value.includes('hotel.com'), false);

      // 3. Switch to unverified Supplier C -> IMMEDIATELY wipes SHILLA & leaves BOTH blank!
      supInp.dispatchEvent(new win.Event('focus', { bubbles: true }));
      await tick(20);
      host.querySelector('[data-supplier-option="KS_UNVER_03"]').dispatchEvent(new win.MouseEvent('mousedown', { bubbles: true }));
      await tick(30);
      assert.equal(toInp.value, '', 'Unverified supplier MUST wipe old To and stay blank');
      assert.equal(ccInp.value, '', 'Unverified supplier MUST wipe old CC and stay blank');

      // 4. Edit custom To & CC and click "Lưu đơn" -> saves overrides WITHOUT sending email!
      toInp.value = 'custom-rsvn@huehotel.vn';
      toInp.dispatchEvent(new win.Event('input', { bubbles: true }));
      ccInp.value = 'manager@huehotel.vn; sales2@huehotel.vn';
      ccInp.dispatchEvent(new win.Event('input', { bubbles: true }));

      host.querySelector('button[data-action="save-only"]').click();
      await tick(40);
      const payloads = harness.getCreatedPayloads();
      assert.equal(payloads.length, 1);
      assert.equal(payloads[0].item.bookingEmailOverride, 'custom-rsvn@huehotel.vn');
      assert.deepEqual(payloads[0].item.bookingCcOverride, ['manager@huehotel.vn', 'sales2@huehotel.vn']);
      assert.equal(harness.getSendEmailCalls(), 0, 'Lưu đơn MUST NOT call sendItemEmail / sendSupplierEmail');
      assert.equal(harness.getEmailPreviewCalls(), 0, 'Lưu đơn MUST NOT open email preview');
    } finally {
      dispose();
      host.remove();
    }
  }));
}

// ============================================================================
// TC05: Strict Hygiene Gate — Zero Emoji & Zero External CDN
// ============================================================================
test('v6.11.58 [TC05] Hygiene Gate: 0 Unicode Emoji & 0 External CDN across owned files', () => {
  const owned = [
    'src/views/ops/OpsQuickOrderView.js',
    'tests/v61158_quick_order_layout_nights_tocc.test.cjs'
  ];
  for (const rel of owned) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
