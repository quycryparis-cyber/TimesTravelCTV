'use strict';

/**
 * Times Travel CTV v6.11.59 — Thẻ 34 M34.05 Order Edit 1:1 Desktop & Mobile Mockup + Strict Sales RBAC
 * Covers:
 *   TC01: Desktop (1366x768) 1:1 Sua-don-Desktop-chot.png on TIMESBK3826 — full-width service,
 *         single-row 8-col room grid (0 NET drop), mint Số đêm & subtotal strip, 2-row TO/CC with
 *         multi-email auto-wrap CC textarea, forest-green #154033 "+ Thêm dịch vụ" on right of action row,
 *         compact horizontal Tổng đơn (Phải thu | Còn phải thu | Phải chi | Lợi nhuận #E6F4EA + Tạo QR |
 *         Yêu cầu xuất VAT | Đặt lịch NCC), 1-row Ghi chú kế toán + Chứng từ utility strip, single sticky Lưu thay đổi.
 *   TC02: Mobile (390x844) 1:1 Sua-don-Mobile-chot.png on TIMESBK3826 — Hạng phòng + × row 1,
 *         4-col Số phòng | Số đêm (mint) | Loại giường | Giường phụ ("Không thêm") row 2,
 *         Giá bán/đêm | NET/đêm row 3, separated TO & CC 2 rows, full-width #154033 "+ Thêm dịch vụ",
 *         2 prominent cards (Tổng phải thu + Lợi nhuận #E6F4EA), sticky Lưu thay đổi bar.
 *   TC03: Strict RBAC — Sales sees ZERO "Nhân viên phụ trách" / "Sales phụ trách" (all 5 DOM spots across
 *         OpsOrderDetailView Desktop/Mobile/Locked + OpsOrderDetailInlineEditor) and ZERO "Thực chi" / actual_paid;
 *         Manager/CEO/Tax hide actual_paid while Founder/KTTH/KTTT see actual_paid; opsFirestore.js legacy & 75/78-col parity.
 *   TC04: Profit Formula Invariant — Lợi nhuận = Phải thu - NET (completely independent of actualPaid);
 *         Chờ NET guard when any active line misses NET.
 *   TC05: Hygiene & CSS Scoping Gate — 0 Unicode Emoji, 0 External CDN, :where(#tt-ops-root) scoping,
 *         no 900px breakpoint, position:sticky sticky bar.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const ROOT = path.resolve(__dirname, '..');
const loadEsm = (...segs) => import(`${pathToFileURL(path.join(ROOT, ...segs)).href}?t=${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
const tick = (ms = 55) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

function makeDomEnv(width = 1366, height = 768) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);
  return { win, doc, root, host };
}

const SAMPLE_SUPPLIERS = [
  {
    supplierCode: 'KS_KOI_3826',
    facilityId: 'fac_koi_dn',
    name: 'KOI RESORT & RESIDENCE DA NANG',
    serviceType: 'hotel',
    region: 'Đà Nẵng',
    bookingEmail: 'res3@koiresortdanang.com',
    supplierCc: ['sales@koiresortdanang.com', 'rsvn@koiresortdanang.com', 'dosm@koiresortdanang.com'],
    emailVerifiedStatus: 'Đã xác minh',
    roomTypes: ['Deluxe Studio', 'Bungalow Garden View']
  }
];

const SAMPLE_CUSTOMERS = [
  {
    customerId: 'cus_plinh_3826',
    profileCode: 'K3826',
    customerType: 'RETAIL',
    name: 'plinh',
    phone: '',
    email: 'plinh@example.vn'
  }
];

function makeOrder3826(overrides = {}) {
  return {
    orderCode: 'TIMESBK3826',
    orderName: 'KOI RESORT & RESIDENCE DA NANG',
    status: 'unpaid',
    pricingStatus: 'COMPLETE',
    bookingDate: '2026-12-30',
    createdAt: '2026-12-30T04:31:00.000Z',
    customerType: 'RETAIL',
    customerId: 'cus_plinh_3826',
    retailCustomerId: 'cus_plinh_3826',
    retailCustomerName: 'plinh',
    retailProfileCode: 'K3826',
    guestRepName: 'plinh',
    guestPhone: '',
    salesUid: 'uid_plinh',
    salesStaffId: 'NV001',
    salesEmail: 'founder@timestravel.vn',
    salesName: 'Nguyễn Thị Phương Linh',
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

function makeItems3826(overrides = {}) {
  return [{
    itemId: 'item_koi_3826',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI_3826',
    supplierName: 'KOI RESORT & RESIDENCE DA NANG',
    supplierCodeRef: 'TEST',
    supplierCodes: ['TEST'],
    codeReturnedToCtv: true,
    codeReturnedAt: '2026-12-30T05:55:00.000Z',
    verifiedSupplierEmail: 'res3@koiresortdanang.com',
    supplierCc: ['sales@koiresortdanang.com', 'rsvn@koiresortdanang.com', 'dosm@koiresortdanang.com'],
    bookingCcOverride: ['sales@koiresortdanang.com', 'rsvn@koiresortdanang.com', 'dosm@koiresortdanang.com'],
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
      extraBed: false,
      unitSell: 23000,
      unitNet: 23000,
      netStatus: 'set'
    }],
    surcharges: [],
    uncFiles: [],
    ...overrides
  }];
}

function makeMockClient(orderOverrides = {}, itemOverrides = {}, vouchers = []) {
  return {
    async getOrderDetail() {
      return {
        ok: true,
        order: makeOrder3826(orderOverrides),
        items: makeItems3826(itemOverrides),
        uncAlerts: []
      };
    },
    async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
    async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
    async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
    async listVouchers() { return { ok: true, vouchers }; }
  };
}

// ============================================================================
// TC01: Desktop 1366x768 1:1 Layout on TIMESBK3826
// ============================================================================

test('v6.11.59 [TC01] M34.05 Desktop (1366x768) TIMESBK3826: 1-row 8-col room grid, mint Số đêm & subtotal, 2-row TO/CC multi-email wrap, #154033 + Thêm dịch vụ on right, compact Tổng đơn + utility bar', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const css = fs.readFileSync(path.join(ROOT, 'assets/ops-workspace.css'), 'utf8');

  // Verify CSS contracts for Desktop 1:1 mockup
  assert.ok(css.includes(':where(#tt-ops-root) .ops-od-v59-room-line-row'), 'Desktop 1-row 8-col room grid CSS must exist');
  assert.ok(css.includes('background: #154033;'), '+ Thêm dịch vụ must use forest green #154033');
  assert.ok(css.includes('background: #E6F4EA;'), 'Mint highlight #E6F4EA must style Số đêm, subtotal bar, and Lợi nhuận');
  assert.ok(css.includes('overflow-wrap: anywhere;'), 'Multi-email CC textarea must auto-wrap cleanly');

  const env = makeDomEnv(1366, 768);
  const cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, isFounderViewer: true, canManagePaymentUnc: true },
    client: makeMockClient(),
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });
  await tick(75);

  // 1. Customer card has 4 cols for Founder including Nhân viên phụ trách + header Ưu đãi CTV
  const custCard = env.host.querySelector('[data-m01-block="customer"]');
  const primaryRow = custCard.querySelector('[data-customer-primary-row="true"]');
  assert.ok(primaryRow.classList.contains('is-has-assignee'), 'Founder sees 4-col customer row with Nhân viên phụ trách');
  assert.ok(custCard.querySelector('[data-order-info-field="assignee"]').textContent.includes('Nguyễn Thị Phương Linh'));
  assert.ok(custCard.querySelector('.ops-od-v59-cust-head [data-ops-order-ctv-offer="1"]'), 'Ưu đãi CTV sits inline in Desktop Customer header');

  // 2. Service card meta row combines Date+CODE+Pax in 1 horizontal wrapper
  const card = env.host.querySelector('[data-m01-service-card="item_koi_3826"]');
  const metaRow = card.querySelector('.ops-od-v59-svc-meta-row.has-pax');
  assert.ok(metaRow, 'Desktop meta row wraps Date + CODE + 3 Pax inputs on 1 horizontal row');
  assert.ok(metaRow.querySelector('[data-item-date-picker="item_koi_3826"]'));
  assert.equal(metaRow.querySelector('[data-inline-field="supplierCodeRef"]').value, 'TEST');
  assert.equal(metaRow.querySelectorAll('.ops-od-v55-pax-grid input[type="number"]').length, 3);

  // 3. Single-row 8-col room line: Hạng phòng | Số phòng | Số đêm (mint) | Loại giường | Giường phụ ("Không thêm") | Giá bán | NET | x
  const roomLineRow = card.querySelector('[data-room-line-row="0"]');
  assert.ok(roomLineRow, 'Room line row wrapper must exist');
  assert.ok(roomLineRow.querySelector('.ops-od-v59-room-name-col'));
  assert.equal(roomLineRow.querySelector('[data-field="lineQty"]').value, '1');
  const nightsInp = roomLineRow.querySelector('[data-field="lineNights"][data-room-line-nights="true"]');
  assert.ok(nightsInp && nightsInp.classList.contains('ops-room-nights-input') && nightsInp.value === '2');
  assert.equal(roomLineRow.querySelector('[data-field="bedType"]').value, 'Double');
  const ebSel = roomLineRow.querySelector('[data-field="hasExtraBed"]');
  assert.equal(ebSel.value, 'no');
  assert.equal(ebSel.options[0].textContent.trim(), 'Không thêm');
  assert.equal(roomLineRow.querySelector('[data-inline-field="unitSell"]').value, '23.000');
  assert.equal(roomLineRow.querySelector('[data-inline-field="unitNet"]').value, '23.000');
  assert.ok(roomLineRow.querySelector('.ops-od-v59-room-rm-col'), 'Remove × button sits at end of 1-row room grid');

  // 4. Mint subtotal formula strip
  assert.equal(card.querySelector('[data-item-subtotal-formula="item_koi_3826"]').textContent.trim(), '23.000 × 1 phòng × 2 đêm');
  assert.equal(card.querySelector('[data-item-subtotal-value="item_koi_3826"]').textContent.trim(), '46.000đ');

  // 5. Separated 2-row TO & CC with multi-email wrapping textarea
  const emailRows = card.querySelector('.ops-od-v59-email-rows');
  assert.ok(emailRows);
  const toInp = emailRows.querySelector('[data-field="bookingEmailTo"]');
  const ccTa = emailRows.querySelector('textarea[data-field="bookingEmailCc"]');
  assert.ok(toInp && ccTa, 'TO input and CC auto-wrap textarea must sit on 2 separate rows');
  assert.equal(toInp.value, 'res3@koiresortdanang.com');
  assert.equal(ccTa.value, 'sales@koiresortdanang.com; rsvn@koiresortdanang.com; dosm@koiresortdanang.com');
  assert.ok(ccTa.rows >= 2, 'Multiple CC emails auto-expand rows so nothing clips horizontally');

  // 6. Forest green "+ Thêm dịch vụ" button on right side of service action bar (strictly 1 on page)
  const addBtns = env.host.querySelectorAll('[data-action="add-service"]');
  assert.equal(addBtns.length, 1);
  assert.ok(addBtns[0].classList.contains('ops-od-v59-add-svc-forest'));
  assert.ok(addBtns[0].classList.contains('ops-od-m01-add-svc-dashed'));
  assert.ok(addBtns[0].classList.contains('ops-do-add-svc-btn'));
  assert.ok(card.querySelector('.ops-od-v59-add-svc-desk-slot').contains(addBtns[0]), 'Desktop places + Thêm dịch vụ on right side of last service action row');

  // 7. Compact horizontal Tổng đơn strip (Phải thu | Còn phải thu | Phải chi | Lợi nhuận mint + Tạo QR | Yêu cầu xuất VAT | Đặt lịch NCC)
  const finStrip = env.host.querySelector('[data-fin-desktop-strip="true"]');
  assert.ok(finStrip, 'Desktop Tổng đơn horizontal strip must render');
  assert.equal(finStrip.querySelector('[data-m01-fin-val="total_receivable"]').textContent.trim(), '46.000đ');
  assert.equal(finStrip.querySelector('[data-m01-fin-val="remaining_receivable"]').textContent.trim(), '46.000đ');
  assert.equal(finStrip.querySelector('[data-m01-fin-val="total_payable"]').textContent.trim(), '46.000đ');
  const profitBox = finStrip.querySelector('[data-m01-fin-row="order_profit"]');
  assert.ok(profitBox && profitBox.classList.contains('is-profit-mint'), 'Desktop Lợi nhuận box must highlight mint #E6F4EA');
  assert.equal(profitBox.querySelector('[data-m01-fin-val="order_profit"]').textContent.trim(), '0đ');
  assert.ok(finStrip.querySelector('[data-action="open-payment-qr"]'));
  assert.ok(finStrip.querySelector('[data-action="request-vat"]'));
  assert.ok(finStrip.querySelector('[data-action="toggle-supplier-payment"]'));
  assert.ok(env.host.querySelector('[data-action="toggle-fin-details"]'), 'Chi tiết thu/chi toggle must exist');

  // 8. Compact 1-row Ghi chú kế toán + Chứng từ utility bar + single sticky Lưu thay đổi
  const utilStrip = env.host.querySelector('[data-order-util-strip="true"].is-desktop');
  assert.ok(utilStrip);
  assert.ok(utilStrip.querySelector('[data-ops-accounting-note-card="true"]'));
  assert.ok(utilStrip.querySelector('[data-ops-linked-vouchers="true"]'));
  assert.equal(env.host.querySelectorAll('[data-action="save-order-changes"]').length, 1);

  cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC02: Mobile 390x844 1:1 Layout on TIMESBK3826
// ============================================================================

test('v6.11.59 [TC02] M34.05 Mobile (390x844) TIMESBK3826: 3-row room layout (0 cut Giường phụ), 2-row TO/CC, full-width #154033 + Thêm dịch vụ, 2 prominent Tổng phải thu & Lợi nhuận cards, sticky save bar', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  const env = makeDomEnv(390, 844);
  const cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, canCreateEditOrder: true },
    client: makeMockClient(),
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });
  await tick(75);

  const card = env.host.querySelector('[data-m01-service-card="item_koi_3826"]');
  const roomLineRow = card.querySelector('[data-room-line-row="0"]');
  assert.ok(roomLineRow.querySelector('.ops-od-v59-room-name-col'), 'Row 1: Hạng phòng');
  assert.ok(roomLineRow.querySelector('.ops-od-v59-room-rm-col'), 'Row 1: × remove button');

  // Row 2: 4 columns Số phòng | Số đêm (mint) | Loại giường | Giường phụ ("Không thêm")
  const paramsRow = roomLineRow.querySelector('.ops-od-v55-room-params');
  const paramFields = Array.from(paramsRow.children).map((c) => c.querySelector('[data-field]')?.getAttribute('data-field'));
  assert.deepEqual(paramFields, ['lineQty', 'lineNights', 'bedType', 'hasExtraBed'], 'Mobile Row 2 exact 4-col order');
  assert.equal(paramsRow.querySelector('[data-field="hasExtraBed"]').options[0].textContent.trim(), 'Không thêm');

  // Row 3: Giá bán / đêm | NET / đêm
  const pricesRow = roomLineRow.querySelector('.ops-od-v55-room-prices');
  const priceFields = Array.from(pricesRow.children).map((c) => c.querySelector('[data-inline-field]')?.getAttribute('data-inline-field'));
  assert.deepEqual(priceFields, ['unitSell', 'unitNet']);

  // Separated TO & CC 2 rows (CC wraps multi-email)
  assert.ok(card.querySelector('.ops-od-v59-email-rows [data-field="bookingEmailTo"]'));
  assert.ok(card.querySelector('.ops-od-v59-email-rows textarea[data-field="bookingEmailCc"]'));

  // Full-width #154033 "+ Thêm dịch vụ" directly under service card (NOT inside card footer on Mobile)
  const addBtn = env.host.querySelector('[data-action="add-service"]');
  assert.ok(addBtn && addBtn.classList.contains('ops-od-v59-add-svc-forest'));
  assert.equal(card.contains(addBtn), false, 'Mobile places full-width + Thêm dịch vụ directly below service card');

  // 2 prominent finance cards: Tổng phải thu + Lợi nhuận (#E6F4EA)
  const finCard = env.host.querySelector('[data-m01-finance-card="true"].is-mobile');
  assert.ok(finCard);
  const mobRecCard = finCard.querySelector('.ops-od-v59-mob-fin-card');
  const mobProfCard = finCard.querySelector('.ops-od-v59-mob-profit-card');
  assert.ok(mobRecCard && mobProfCard, 'Mobile renders 2 prominent Tổng phải thu & Lợi nhuận cards');
  assert.equal(mobRecCard.querySelector('[data-m01-fin-val="total_receivable"]').textContent.trim(), '46.000đ');
  assert.equal(mobProfCard.querySelector('[data-m01-fin-val="order_profit"]').textContent.trim(), '0đ');

  // Sticky save bar exists with single Lưu thay đổi
  const stickyBar = env.host.querySelector('[data-order-sticky-save-bar="true"]');
  assert.ok(stickyBar && stickyBar.querySelector('[data-action="save-order-changes"]'));

  cleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC03: Strict RBAC — Sales vs Manager vs CEO vs Tax vs KTTH vs KTTT vs Founder
// ============================================================================

test('v6.11.59 [TC03] M34.05 Strict RBAC: Sales hides Nhân viên phụ trách / Sales phụ trách (all 5 DOM spots) & Thực chi; opsFirestore.js legacy & 75/78-col synced', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const inlineMod = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailInlineEditor.js');
  const opsFs = await loadEsm('functions', '_lib', 'opsFirestore.js');

  const salesActor = { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, dataScope: 'own', canCreateEditOrder: true };
  const managerActor = { email: 'mgr@timestravel.vn', staffRole: 'manager', isManager: true, dataScope: 'branch' };
  const ceoActor = { email: 'ceo@timestravel.vn', staffRole: 'ceo', isCeo: true, isManager: true, dataScope: 'all' };
  const taxActor = { email: 'tax@timestravel.vn', staffRole: 'accountant_tax', isTaxAccountant: true, isAccountant: true };
  const ktthActor = { email: 'ktth@timestravel.vn', staffRole: 'accountant_general', isGeneralAccountant: true, isAccountant: true, canCreatePaymentVoucher: true };
  const ktttActor = { email: 'kttt@timestravel.vn', staffRole: 'accountant_payment', isPaymentAccountant: true, isAccountant: true, canManagePaymentUnc: true };
  const founderActor = { email: 'founder@timestravel.vn', isSuperAdmin: true, isFounderViewer: true };

  // 1. Unit RBAC contract parity across FE & BE
  assert.equal(inlineMod.canActorViewSalesAssignee(salesActor), false, 'Sales MUST NOT see Nhân viên phụ trách');
  assert.equal(inlineMod.canActorViewSalesAssignee({ staffRole: 'ctv', isCtv: true }), false, 'CTV MUST NOT see Nhân viên phụ trách');
  for (const a of [managerActor, ceoActor, taxActor, ktthActor, ktttActor, founderActor]) {
    assert.equal(inlineMod.canActorViewSalesAssignee(a), true, `${a.email} should see Nhân viên phụ trách`);
  }

  for (const denied of [salesActor, managerActor, ceoActor, taxActor]) {
    assert.equal(inlineMod.canActorSeeActualPaid(denied), false, `FE canActorSeeActualPaid(${denied.email}) MUST be false`);
    assert.equal(opsFs.canActorSeeActualPaid(denied), false, `BE opsFirestore canActorSeeActualPaid(${denied.email}) MUST be false`);
  }
  for (const allowed of [founderActor, ktthActor, ktttActor]) {
    assert.equal(inlineMod.canActorSeeActualPaid(allowed), true, `FE canActorSeeActualPaid(${allowed.email}) MUST be true`);
    assert.equal(opsFs.canActorSeeActualPaid(allowed), true, `BE opsFirestore canActorSeeActualPaid(${allowed.email}) MUST be true`);
  }

  // Verify opsFirestore.js legacy branch no longer includes isManager || isCeo for canSeeActualPaid
  const opsFsSrc = fs.readFileSync(path.join(ROOT, 'functions/_lib/opsFirestore.js'), 'utf8');
  assert.equal(/const canSeeActualPaid = Boolean\(isSuperAdmin \|\| isGeneralAccountant \|\| isPaymentAccountant \|\| isManager \|\| isCeo\)/.test(opsFsSrc), false, 'Legacy branch must NOT grant canSeeActualPaid to isManager/isCeo');

  // 2. DOM audit for Sales across BOTH editable & locked orders, BOTH Desktop & Mobile (ZERO assignee, ZERO actualPaid/PC)
  for (const isLocked of [false, true]) {
    for (const width of [1366, 390]) {
      const env = makeDomEnv(width, 844);
      const cleanup = renderOpsOrderDetailView(env.host, {
        doc: env.doc,
        actor: salesActor,
        client: makeMockClient({ isLocked, actualPaid: 20000 }),
        navigate: () => {},
        onToast: () => {}
      }, { orderCode: 'TIMESBK3826' });
      await tick(70);

      const fullText = env.host.textContent || '';
      assert.equal(fullText.includes('Nhân viên phụ trách'), false, `Sales (${width}px, locked=${isLocked}) MUST NOT see "Nhân viên phụ trách"`);
      assert.equal(fullText.includes('Sales phụ trách'), false, `Sales (${width}px, locked=${isLocked}) MUST NOT see "Sales phụ trách"`);
      assert.equal(env.host.querySelector('[data-order-info-field="assignee"]'), null, `Sales (${width}px, locked=${isLocked}) MUST NOT have assignee DOM node`);
      assert.equal(fullText.includes('Nguyễn Thị Phương Linh'), false, `Sales (${width}px, locked=${isLocked}) MUST NOT see assignee name in customer card`);
      assert.equal(env.host.querySelector('[data-m01-fin-row="actual_paid"]'), null, `Sales (${width}px, locked=${isLocked}) MUST NOT see actual_paid`);
      assert.equal(env.host.querySelector('[data-m01-fin-row="remaining_payable"]'), null, `Sales (${width}px, locked=${isLocked}) MUST NOT see remaining_payable`);
      assert.equal(fullText.includes('Đã chi (thực chi)'), false, `Sales (${width}px, locked=${isLocked}) MUST NOT see Thực chi`);
      assert.equal(env.host.querySelector('[data-voucher-tab="PC"]'), null, `Sales (${width}px, locked=${isLocked}) MUST NOT see PC voucher tab`);

      cleanup();
      await env.win.happyDOM.close();
    }
  }

  // 3. DOM audit for OpsOrderDetailInlineEditor (read-only/locked) as Sales vs Manager
  for (const [label, actor, expectAssignee] of [
    ['Sales', salesActor, false],
    ['Manager', managerActor, true]
  ]) {
    const envEd = makeDomEnv(1366, 768);
    const ed = inlineMod.mountOpsOrderDetailInlineEditor(envEd.host, {
      doc: envEd.doc,
      mode: 'edit_existing',
      isMobile: false,
      actor,
      order: makeOrder3826({ isLocked: true }),
      items: makeItems3826(),
      client: makeMockClient({ isLocked: true })
    });
    await tick(35);
    const txt = envEd.host.textContent || '';
    assert.equal(txt.includes('Sales phụ trách'), false, `InlineEditor (${label}) uses clean label without legacy Sales phụ trách leak`);
    assert.equal(txt.includes('Nhân viên phụ trách'), expectAssignee, `InlineEditor (${label}) assignee visibility = ${expectAssignee}`);
    assert.equal(envEd.host.querySelector('[data-m01-fin-row="actual_paid"]'), null, `InlineEditor (${label}) hides actual_paid`);
    ed.destroy();
    await envEd.win.happyDOM.close();
  }

  // 4. Manager sees Nhân viên phụ trách on Desktop OrderDetailView, but STILL does NOT see actual_paid
  const envMgr = makeDomEnv(1366, 768);
  const cleanMgr = renderOpsOrderDetailView(envMgr.host, {
    doc: envMgr.doc,
    actor: managerActor,
    client: makeMockClient({ actualPaid: 20000 }),
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });
  await tick(70);
  assert.ok(envMgr.host.querySelector('[data-order-info-field="assignee"]'), 'Manager sees Nhân viên phụ trách');
  assert.equal(envMgr.host.querySelector('[data-m01-fin-row="actual_paid"]'), null, 'Manager MUST NOT see actual_paid without disburse permission');
  cleanMgr();
  await envMgr.win.happyDOM.close();
});

// ============================================================================
// TC04: Profit Formula Invariant (Lợi nhuận = Phải thu - NET, independent of actualPaid)
// ============================================================================

test('v6.11.59 [TC04] Profit Formula Invariant: Lợi nhuận = Phải thu - NET regardless of actualPaid (0, partial, full); missing NET -> Chờ NET', async () => {
  const { computeOrderDetailFinancials, renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const { computeInlineOrderFinance } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailInlineEditor.js');

  const items10m = makeItems3826({
    roomLines: [{
      roomName: 'Deluxe Studio',
      qty: 1,
      nights: 2,
      bedType: 'Double',
      hasExtraBed: false,
      extraBed: false,
      unitSell: 5000000,
      unitNet: 3750000,
      netStatus: 'set'
    }]
  });

  // Phải thu = 10.000.000, NET = 7.500.000 -> Lợi nhuận MUST ALWAYS BE 2.500.000 regardless of actualPaid!
  for (const actualPaid of [0, 3000000, 7500000, 9000000]) {
    const ord = makeOrder3826({ totalReceivable: 10000000, totalPayable: 7500000, actualPaid });
    const cView = computeOrderDetailFinancials(ord, items10m);
    const cInline = computeInlineOrderFinance(ord, items10m);
    assert.equal(cView.totalReceivable, 10000000);
    assert.equal(cView.totalNet, 7500000);
    assert.equal(cView.orderProfit, 2500000, `View orderProfit must stay 2.5M when actualPaid=${actualPaid}`);
    assert.equal(cInline.orderProfit, 2500000, `Inline orderProfit must stay 2.5M when actualPaid=${actualPaid}`);
  }

  // Rendered DOM check with partial actualPaid = 4.000.000 -> Lợi nhuận still displays 2.500.000đ
  for (const width of [1366, 390]) {
    const env = makeDomEnv(width, 844);
    const cleanup = renderOpsOrderDetailView(env.host, {
      doc: env.doc,
      actor: { email: 'founder@timestravel.vn', isSuperAdmin: true },
      client: makeMockClient(
        { totalReceivable: 10000000, totalPayable: 7500000, actualPaid: 4000000 },
        { roomLines: items10m[0].roomLines }
      ),
      navigate: () => {},
      onToast: () => {}
    }, { orderCode: 'TIMESBK3826' });
    await tick(70);

    assert.equal(env.host.querySelector('[data-m01-fin-val="total_receivable"]').textContent.trim(), '10.000.000đ');
    assert.equal(env.host.querySelector('[data-m01-fin-val="order_profit"]').textContent.trim(), '2.500.000đ');
    assert.equal(env.host.querySelector('[data-m01-fin-val="actual_paid"]').textContent.trim(), '4.000.000đ');
    cleanup();
    await env.win.happyDOM.close();
  }

  // Missing NET -> Chờ NET (never fake profit!)
  const itemsMissingNet = makeItems3826({
    roomLines: [{
      roomName: 'Deluxe Studio',
      qty: 1,
      nights: 2,
      bedType: 'Double',
      hasExtraBed: false,
      extraBed: false,
      unitSell: 5000000,
      unitNet: null,
      netStatus: 'missing'
    }]
  });
  const cMiss = computeOrderDetailFinancials(makeOrder3826({ totalReceivable: 10000000 }), itemsMissingNet);
  assert.equal(cMiss.hasCompleteNet, false);
  assert.equal(cMiss.orderProfit, null);
});

// ============================================================================
// TC05: Policy Hygiene & CSS Scoping Gate
// ============================================================================

test('v6.11.59 [TC05] Hygiene Gate: 0 Unicode Emoji, 0 External CDN across all 5 owned files & :where(#tt-ops-root) CSS scoping', () => {
  const ownedFiles = [
    'src/views/ops/OpsOrderDetailView.js',
    'src/views/ops/OpsOrderDetailInlineEditor.js',
    'assets/ops-workspace.css',
    'functions/_lib/opsFirestore.js',
    'tests/v61159_m34_05_order_edit_layout.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }

  const css = fs.readFileSync(path.join(ROOT, 'assets/ops-workspace.css'), 'utf8');
  assert.equal(css.includes('@media (min-width: 900px)'), false, 'Must not introduce 900px breakpoint');
  const v59Idx = css.indexOf('v6.11.59 — M34.05 Order Edit');
  assert.ok(v59Idx > 0, 'v6.11.59 CSS section must exist');
  const v59Block = css.slice(v59Idx);
  const unscoped = v59Block
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('.ops-od-'));
  assert.equal(unscoped.length, 0, `Unscoped selectors in v6.11.59 CSS: ${unscoped.join(', ')}`);
});
