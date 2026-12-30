'use strict';

/**
 * Times Travel CTV v6.11.55 — Order Detail 1:1 Mockup (Mobile & Desktop) + Unified Sticky Save Bar + Whole-Order Save
 * Covers:
 *   TC01: Unified Sticky Bottom Save Bar (Mobile 390x844 & Desktop 1366x840) — position: sticky (never fixed/bottom:0/z-index:45),
 *         strictly 1 Lưu thay đổi button as last child of wrap, live Chưa lưu / Có thay đổi chưa lưu <-> Đã lưu / Đã đồng bộ status,
 *         single Tạo QR preserved inside Tổng đơn, locked & read-only RBAC handling
 *   TC02: 1:1 Mockup Layout (Mobile & Desktop) — 0 Chỉnh sửa/Đóng/per-card Lưu buttons, 2-col Khách hàng, 1-row service header with
 *         nights pill + opaque ⋯ menu, Date & CODE on same row + Desktop readOnly Số đêm, 3 equal Pax cols, 0 duplicate SL vs Số phòng,
 *         0 manual Số đêm input on hotel room lines, multi-bed split on qty>=2, compact surcharge, live #EEF6F1 subtotal strip,
 *         collapsible Email đặt phòng (To/CC) closed by default, right-rail order (Tổng đơn -> Ghi chú -> Chứng từ -> Lịch thanh toán NCC)
 *   TC03: End-to-End Whole-Order Save & Persistence — simultaneously edit Customer + Accounting Note + Service 1 + Service 2,
 *         0 auto-save & 0 auto-email while typing, 1-click Lưu thay đổi persists all changes cleanly without mutating lock/RBAC/vouchers,
 *         fresh reopen matches 100% and syncs identically to OpsEmailPreviewView (Gửi khách) with 0 NET leak
 *   TC04: Policy Hygiene & CSS Scoping Gate — 0 Unicode Emoji, 0 External CDN, :where(#tt-ops-root) scoping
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
const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

const SAMPLE_CUSTOMERS = [
  {
    customerId: 'cus_retail_55',
    profileCode: 'K0055',
    customerType: 'RETAIL',
    name: 'Linh founder',
    phone: '0969024222',
    email: 'linh@example.vn'
  }
];

const SAMPLE_SUPPLIERS = [
  {
    supplierCode: 'KS0055',
    facilityId: 'fac_alacarte',
    name: 'À LA CARTE 4*',
    serviceType: 'hotel',
    region: 'Đà Nẵng',
    bookingEmail: 'booking@alacartedanangbeach.com',
    emailVerifiedStatus: 'Đã xác minh',
    roomTypes: ['Delight with Balcony', 'Light Plus', 'Highlight Suite']
  },
  {
    supplierCode: 'KS0056',
    facilityId: 'fac_angsana',
    name: 'ANGSANA LĂNG CÔ 5*',
    serviceType: 'hotel',
    region: 'Huế',
    bookingEmail: 'res@angsana.vn',
    emailVerifiedStatus: 'Đã xác minh',
    roomTypes: ['Garden Balcony Grand', 'Seaview Junior Suite']
  }
];

function makeDomEnv(width = 390, height = 844) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
  win.innerWidth = width;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);
  return { win, doc, root, host };
}

function makeOrder(overrides = {}) {
  return {
    orderCode: 'TIMESBK5501',
    orderName: 'À LA CARTE 4*',
    status: 'unpaid',
    pricingStatus: 'COMPLETE',
    bookingDate: '2026-12-30',
    createdAt: '2026-12-30T01:00:00.000Z',
    customerType: 'RETAIL',
    customerId: 'cus_retail_55',
    retailCustomerId: 'cus_retail_55',
    retailCustomerName: 'Linh founder',
    retailProfileCode: 'K0055',
    guestRepName: 'Linh founder',
    guestPhone: '0969024222',
    salesEmail: 'sales1@timestravel.vn',
    salesName: 'Mai Khánh Linh',
    branch: 'Đà Nẵng',
    branchCode: 'VPĐN',
    totalReceivable: 400000,
    actualReceived: 0,
    totalPayable: 0,
    actualPaid: 0,
    accountingNote: '',
    isLocked: false,
    ...overrides
  };
}

function makeSingleAlacarteItem() {
  return [{
    itemId: 'item_alc_01',
    serviceType: 'hotel',
    supplierCode: 'KS0055',
    supplierName: 'À LA CARTE 4*',
    supplierCodeRef: '',
    supplierCodes: [],
    verifiedSupplierEmail: 'booking@alacartedanangbeach.com',
    checkIn: '2027-01-01',
    checkOut: '2027-01-03',
    nights: 2,
    adults: 2,
    children: 0,
    infants: 0,
    roomsCount: 1,
    itemStatus: 'draft_unsent',
    roomLines: [{
      roomName: 'Delight with Balcony',
      qty: 1,
      nights: 2,
      bedType: 'Double',
      hasExtraBed: false,
      extraBed: false,
      unitSell: 200000,
      unitNet: null,
      netStatus: 'missing'
    }],
    surcharges: [],
    uncFiles: []
  }];
}

function makeTwoServiceItems() {
  return [
    makeSingleAlacarteItem()[0],
    {
      itemId: 'item_ang_02',
      serviceType: 'hotel',
      supplierCode: 'KS0056',
      supplierName: 'ANGSANA LĂNG CÔ 5*',
      supplierCodeRef: 'ANG-100',
      supplierCodes: ['ANG-100'],
      verifiedSupplierEmail: 'res@angsana.vn',
      checkIn: '2027-01-03',
      checkOut: '2027-01-05',
      nights: 2,
      adults: 2,
      children: 0,
      infants: 0,
      roomsCount: 1,
      itemStatus: 'confirmed',
      roomLines: [{
        roomName: 'Garden Balcony Grand',
        qty: 1,
        nights: 2,
        bedType: 'Double',
        hasExtraBed: false,
        extraBed: false,
        unitSell: 1500000,
        unitNet: 1200000,
        netStatus: 'set'
      }],
      surcharges: [],
      uncFiles: []
    }
  ];
}

// ============================================================================
// TC01: Unified Sticky Save Bar (Mobile & Desktop) + CSS position:sticky + Dirty Indicator + QR + RBAC
// ============================================================================

test('v6.11.55 [TC01] Sticky Save Bar (Mobile 390px & Desktop 1366px): position:sticky (never fixed/z-index:45), single Lưu thay đổi, live dirty status, Tạo QR in Tổng đơn, locked & read-only RBAC', async () => {
  const css = fs.readFileSync(path.join(ROOT, 'assets/ops-workspace.css'), 'utf8');
  const viewSrc = fs.readFileSync(path.join(ROOT, 'src/views/ops/OpsOrderDetailView.js'), 'utf8');

  // CSS contract: strictly position:sticky + z-index:120; ZERO position:fixed + bottom:0 + z-index:45
  assert.ok(css.includes(':where(#tt-ops-root) .ops-od-m01-sticky-bar'), 'CSS must scope .ops-od-m01-sticky-bar');
  assert.ok(css.includes('position: sticky;') && css.includes('z-index: 120;'), 'Sticky bar must use position:sticky and z-index:120');
  assert.ok(css.includes('bottom: -24px;') && css.includes('bottom: -36px;'), 'Sticky bar must align cleanly with .ops-main bottom padding on Mobile (-24px) & Desktop (-36px)');
  assert.equal(/\.ops-od-m01-sticky-bar\s*\{[^}]*position:\s*fixed/i.test(viewSrc), false, 'Inline style must NEVER use position:fixed on .ops-od-m01-sticky-bar');
  assert.equal(/\.ops-od-m01-sticky-bar\s*\{[^}]*z-index:\s*45/i.test(viewSrc), false, 'Inline style must NEVER use z-index:45 on .ops-od-m01-sticky-bar');

  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  for (const cfg of [
    { label: 'Mobile', width: 390, height: 844, cleanText: 'Đã lưu', dirtyText: 'Chưa lưu' },
    { label: 'Desktop', width: 1366, height: 840, cleanText: 'Đã đồng bộ', dirtyText: 'Có thay đổi chưa lưu' }
  ]) {
    const env = makeDomEnv(cfg.width, cfg.height);
    const cleanup = renderOpsOrderDetailView(env.host, {
      doc: env.doc,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
      client: {
        async getOrderDetail() { return { ok: true, order: makeOrder(), items: makeSingleAlacarteItem(), uncAlerts: [] }; },
        async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
        async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
        async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
        async listVouchers() { return { ok: true, vouchers: [] }; }
      },
      navigate: () => {},
      onToast: () => {}
    }, { orderCode: 'TIMESBK5501' });
    await tick(70);

    // Strictly 1 sticky save bar & strictly 1 Lưu thay đổi button inside it (as LAST child of wrap)
    const stickyBars = env.host.querySelectorAll('[data-order-sticky-save-bar="true"]');
    assert.equal(stickyBars.length, 1, `${cfg.label}: must render strictly 1 sticky save bar`);
    const stickyBar = stickyBars[0];
    assert.equal(stickyBar.parentElement.lastElementChild, stickyBar, `${cfg.label}: sticky save bar must be the last child of wrap`);
    assert.equal(stickyBar.hidden, false);

    const saveBtns = env.host.querySelectorAll('[data-action="save-order-changes"]');
    assert.equal(saveBtns.length, 1, `${cfg.label}: must render strictly 1 Lưu thay đổi button`);
    assert.ok(stickyBar.contains(saveBtns[0]), `${cfg.label}: Lưu thay đổi button must live inside sticky save bar`);
    assert.equal(env.host.querySelector('.ops-od-v32-side-col [data-action="save-order-changes"]'), null, `${cfg.label}: side column must NOT render duplicate save button`);

    // Tạo QR preserved inside Tổng đơn card (strictly 1 on entire page)
    const qrBtns = env.host.querySelectorAll('[data-action="open-payment-qr"]');
    assert.equal(qrBtns.length, 1, `${cfg.label}: must preserve strictly 1 Tạo QR button`);
    assert.ok(env.host.querySelector('[data-m01-finance-card="true"]').contains(qrBtns[0]), `${cfg.label}: Tạo QR must sit inside Tổng đơn card`);

    // Dirty indicator starts clean and flips immediately on any input edit
    const statusEl = stickyBar.querySelector('[data-order-dirty-status="true"]');
    assert.ok(statusEl);
    assert.equal(statusEl.getAttribute('data-order-dirty-state'), 'clean');
    assert.equal(statusEl.textContent.trim(), cfg.cleanText);

    const codeInp = env.host.querySelector('[data-inline-field="supplierCodeRef"]');
    codeInp.value = 'ALC-999';
    codeInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
    assert.equal(statusEl.getAttribute('data-order-dirty-state'), 'dirty', `${cfg.label}: editing CODE must flip sticky bar to dirty immediately`);
    assert.equal(statusEl.textContent.trim(), cfg.dirtyText);

    cleanup();
    await env.win.happyDOM.close();
  }

  // Locked order -> sticky bar renders locked banner (both Desktop & Mobile attrs) and 0 Lưu thay đổi button
  const envLocked = makeDomEnv(390, 844);
  const cleanLocked = renderOpsOrderDetailView(envLocked.host, {
    doc: envLocked.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    client: {
      async getOrderDetail() { return { ok: true, order: makeOrder({ isLocked: true }), items: makeSingleAlacarteItem(), uncAlerts: [] }; },
      async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK5501' });
  await tick(70);

  const lockedBar = envLocked.host.querySelector('[data-order-sticky-save-bar="true"]');
  assert.equal(lockedBar.hidden, false);
  assert.equal(envLocked.host.querySelector('[data-action="save-order-changes"]'), null);
  assert.ok(lockedBar.querySelector('[data-order-locked-readonly-banner="true"][data-order-locked-mobile="true"]'));
  cleanLocked();
  await envLocked.win.happyDOM.close();

  // Read-only non-locked actor -> sticky bar is hidden
  const envRo = makeDomEnv(1366, 840);
  const cleanRo = renderOpsOrderDetailView(envRo.host, {
    doc: envRo.doc,
    actor: { email: 'viewer@timestravel.vn', isPersonaReadOnly: true },
    client: {
      async getOrderDetail() { return { ok: true, order: makeOrder({ isLocked: false }), items: makeSingleAlacarteItem(), uncAlerts: [] }; },
      async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
      async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK5501' });
  await tick(70);

  assert.equal(envRo.host.querySelector('[data-order-sticky-save-bar="true"]').hidden, true, 'Read-only non-locked actor hides sticky save bar');
  assert.equal(envRo.host.querySelector('[data-action="save-order-changes"]'), null);
  cleanRo();
  await envRo.win.happyDOM.close();
});

// ============================================================================
// TC02: 1:1 Mockup Structure (Mobile & Desktop) — No Duplicate SL/Số đêm, Collapsed Email, Opaque ⋯ Menu
// ============================================================================

test('v6.11.55 [TC02] 1:1 Mockup Structure (Mobile & Desktop): 0 duplicate SL/Số đêm, Date+CODE same row, Desktop readOnly Số đêm, collapsed Email To/CC, multi-bed split on qty>=2', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  for (const width of [390, 1366]) {
    const env = makeDomEnv(width, 844);
    const cleanup = renderOpsOrderDetailView(env.host, {
      doc: env.doc,
      actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, canManagePaymentUnc: true },
      client: {
        async getOrderDetail() { return { ok: true, order: makeOrder(), items: makeSingleAlacarteItem(), uncAlerts: [] }; },
        async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
        async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
        async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
        async listVouchers() { return { ok: true, vouchers: [] }; }
      },
      navigate: () => {},
      onToast: () => {}
    }, { orderCode: 'TIMESBK5501' });
    await tick(70);

    // 1. Zero Chỉnh sửa / Đóng / per-card Lưu buttons
    const custAndSvcBtns = Array.from(env.host.querySelectorAll('[data-m01-block="customer"] button, [data-m01-service-card] button'));
    for (const b of custAndSvcBtns) {
      const txt = String(b.textContent || '').trim();
      assert.notEqual(txt, 'Chỉnh sửa');
      assert.notEqual(txt, 'Đóng');
      assert.notEqual(txt, 'Lưu');
    }

    // 2. Khách hàng 2-col primary row (Tên khách | Điện thoại)
    const primaryRow = env.host.querySelector('[data-m01-block="customer"] [data-customer-primary-row="true"]');
    assert.ok(primaryRow, `${width}px: Khách hàng must render 2-col Tên khách | Điện thoại primary row`);
    assert.ok(primaryRow.querySelector('[data-field="guestRepName"]'));
    assert.ok(primaryRow.querySelector('[data-field="guestPhone"]'));

    // 3. Service header: bold name + light-green "2 đêm" pill + ⋯ menu
    const card = env.host.querySelector('[data-m01-service-card="item_alc_01"]');
    assert.equal(card.querySelector('[data-service-hotel-name="item_alc_01"]').textContent.trim(), 'À LA CARTE 4*');
    assert.equal(card.querySelector('[data-item-nights-pill="item_alc_01"]').textContent.trim(), '2 đêm');

    // ⋯ menu opens with solid white class & .is-menu-open
    card.querySelector('[data-action="service-menu"]').click();
    await tick(15);
    assert.ok(card.classList.contains('is-menu-open'));
    assert.ok(card.querySelector('.ops-od-v32-svc-menu'));
    env.doc.body.click();
    await tick(15);

    // 4. Row 1: Date + CODE on same grid + readOnly computed Số đêm
    const r1 = card.querySelector('.ops-od-v32-svc-r1.is-direct-edit');
    assert.ok(r1.querySelector('[data-item-date-picker="item_alc_01"]'));
    assert.equal(r1.querySelector('.tt-drp-label').textContent.trim(), '01/01 → 03/01');
    const codeInp = r1.querySelector('[data-inline-field="supplierCodeRef"]');
    assert.ok(codeInp && codeInp.classList.contains('is-warm'));
    const computedNights = r1.querySelector('[data-computed-nights="true"]');
    assert.ok(computedNights, 'Computed Số đêm input must exist');
    assert.equal(computedNights.readOnly, true, 'Số đêm must be strictly readOnly');
    assert.equal(computedNights.value, '2');

    // 5. Row 2: 3 equal Pax cols + conditional Tuổi bé
    const paxGrid = card.querySelector('.ops-od-v55-pax-grid');
    assert.equal(paxGrid.querySelectorAll('input[type="number"]').length, 3);
    assert.equal(card.querySelector('[data-item-child-ages="item_alc_01"]').hidden, true);

    // 6. Room line: ZERO .ops-lines-header, ZERO duplicate SL table on 1 room, ZERO manual Số đêm (lineNights) input!
    assert.equal(card.querySelector('.ops-lines-header'), null, 'Legacy .ops-lines-header must be deleted');
    assert.equal(card.querySelector('[data-field="lineNights"]'), null, 'Manual Số đêm input on hotel room line must be deleted');
    const roomBlock = card.querySelector('[data-room-line-block="0"]');
    assert.ok(roomBlock);
    assert.equal(roomBlock.querySelectorAll('[data-field="lineQty"]').length, 1, 'Must have strictly ONE Số phòng input');
    assert.equal(roomBlock.querySelector('[data-bed-config-table="true"]').hidden, true, 'Single-room order must NOT show duplicate SL sub-table');
    assert.equal(roomBlock.querySelector('[data-action="add-bed-row"]').hidden, true, '+ Chia loại giường hidden when qty=1');
    assert.ok(roomBlock.querySelector('[data-field="bedType"]'));
    assert.ok(roomBlock.querySelector('[data-field="hasExtraBed"]'));
    assert.ok(roomBlock.querySelector('[data-inline-field="unitSell"]'));
    const netInp = roomBlock.querySelector('[data-inline-field="unitNet"]');
    assert.ok(netInp && netInp.classList.contains('is-warm') && netInp.placeholder === 'Nhập NET');

    // Increasing Số phòng to 2 reveals + Chia loại giường & updates subtotal live!
    const qtyInp = roomBlock.querySelector('[data-field="lineQty"]');
    qtyInp.value = '2';
    qtyInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
    assert.equal(roomBlock.querySelector('[data-action="add-bed-row"]').hidden, false, '+ Chia loại giường appears when qty >= 2');
    assert.equal(card.querySelector('[data-item-subtotal-formula="item_alc_01"]').textContent.trim(), '200.000 × 2 phòng × 2 đêm');
    assert.equal(card.querySelector('[data-item-subtotal-value="item_alc_01"]').textContent.trim(), '800.000đ');

    // Clicking + Chia loại giường expands split rows cleanly
    roomBlock.querySelector('[data-action="add-bed-row"]').click();
    assert.equal(roomBlock.querySelector('[data-bed-config-table="true"]').hidden, false);
    assert.equal(roomBlock.querySelectorAll('[data-bed-config-row]').length, 2);

    // 7. Collapsible Email đặt phòng (To / CC) closed by default, opens inline on toggle, preserves Gửi NCC & Gửi khách
    const emailCollapse = card.querySelector('details.ops-od-v32-email-collapse[data-item-email-collapse="item_alc_01"]');
    assert.ok(emailCollapse, 'Email To/CC must be wrapped in <details class="ops-od-v32-email-collapse">');
    assert.equal(emailCollapse.open, false, 'Email To/CC must be closed by default');
    assert.ok(emailCollapse.querySelector('[data-item-email-fields="item_alc_01"]'), 'Email inputs remain in DOM for compatibility');
    emailCollapse.open = true;
    emailCollapse.dispatchEvent(new env.win.Event('toggle'));
    assert.equal(emailCollapse.open, true);

    assert.ok(card.querySelector('[data-action="quick-add-room-line"]'));
    assert.ok(card.querySelector('[data-action="quick-add-surcharge"]'));
    assert.ok(card.querySelector('[data-action="send-supplier-email"]'));
    assert.ok(card.querySelector('[data-action="send-customer-email"]'));

    // 8. Right column contains Tổng đơn, Ghi chú cho kế toán, Chứng từ của đơn, Lịch thanh toán NCC
    const sideCol = env.host.querySelector('.ops-od-v32-side-col');
    assert.ok(sideCol.querySelector('[data-m01-finance-card="true"]'));
    assert.ok(sideCol.querySelector('[data-ops-accounting-note-card="true"]'));
    assert.ok(sideCol.querySelector('[data-ops-linked-vouchers="true"]'));
    assert.ok(sideCol.querySelector('[data-ops-payment-schedules-section="true"]'));

    cleanup();
    await env.win.happyDOM.close();
  }
});

// ============================================================================
// TC03: End-to-End Whole-Order Save, Reload Persistence & OpsEmailPreviewView (Gửi khách) Sync
// ============================================================================

test('v6.11.55 [TC03] Whole-Order Save E2E: edit Customer + Accounting Note + Service 1 + Service 2 -> 1-click Save -> 0 emails -> reload 100% persisted -> synced to Gửi khách', async () => {
  const { renderOpsOrderDetailView } = await loadEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const { renderOpsEmailPreviewView } = await loadEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');

  let persistedOrder = makeOrder({
    totalReceivable: 3400000,
    actualReceived: 0,
    isLocked: false
  });
  let persistedItems = makeTwoServiceItems();
  const persistedVouchers = [
    { voucherNo: 'PT-5501', voucherType: 'PT', orderCode: 'TIMESBK5501', amount: 1000000, voucherDate: '2026-12-30', status: 'confirmed' }
  ];
  const headerCalls = [];
  const itemCalls = [];
  let emailSendCalls = 0;

  const mockClient = {
    async getOrderDetail() {
      return {
        ok: true,
        order: JSON.parse(JSON.stringify(persistedOrder)),
        items: JSON.parse(JSON.stringify(persistedItems)),
        uncAlerts: []
      };
    },
    async listSuppliers() { return { ok: true, suppliers: SAMPLE_SUPPLIERS }; },
    async listCustomers() { return { ok: true, customers: SAMPLE_CUSTOMERS }; },
    async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
    async listVouchers() { return { ok: true, vouchers: JSON.parse(JSON.stringify(persistedVouchers)) }; },
    async updateOrderHeader(code, patch) {
      headerCalls.push({ code, patch: JSON.parse(JSON.stringify(patch)) });
      persistedOrder = { ...persistedOrder, ...patch };
      return { ok: true, order: JSON.parse(JSON.stringify(persistedOrder)) };
    },
    async upsertOrderItem(code, item) {
      itemCalls.push({ code, item: JSON.parse(JSON.stringify(item)) });
      const idx = persistedItems.findIndex((x) => x.itemId === item.itemId);
      if (idx >= 0) persistedItems[idx] = JSON.parse(JSON.stringify(item));
      return { ok: true, item: JSON.parse(JSON.stringify(item)) };
    },
    async sendSupplierEmail() { emailSendCalls += 1; return { ok: true }; },
    async sendCustomerEmail() { emailSendCalls += 1; return { ok: true }; },
    async sendEmail() { emailSendCalls += 1; return { ok: true }; }
  };

  const env = makeDomEnv(1366, 840);
  let cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    client: mockClient,
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK5501' });
  await tick(70);

  // Starts clean
  const statusEl = () => env.host.querySelector('[data-order-dirty-status="true"]');
  assert.equal(statusEl().getAttribute('data-order-dirty-state'), 'clean');

  // 1. Edit Customer Name & Phone
  const guestNameInp = env.host.querySelector('[data-customer-inline-field="guestRepName"]');
  const guestPhoneInp = env.host.querySelector('[data-customer-inline-field="guestPhone"]');
  guestNameInp.value = 'Nguyễn Thị Mai';
  guestNameInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  guestPhoneInp.value = '0905123456';
  guestPhoneInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  // 2. Edit Accounting Note
  const noteTa = env.host.querySelector('[data-field="accountingNote"]');
  noteTa.value = 'Thanh toán 2 đợt trước 15/01';
  noteTa.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  // 3. Edit Service 1 (À LA CARTE 4*): Sell 2.5M, Qty 2, Bed Twin, ExtraBed Có, CODE ALC-7788, Email To/CC
  const card1 = env.host.querySelector('[data-m01-service-card="item_alc_01"]');
  const sell1 = card1.querySelector('[data-inline-field="unitSell"]');
  const qty1 = card1.querySelector('[data-field="lineQty"]');
  const bed1 = card1.querySelector('[data-field="bedType"]');
  const eb1 = card1.querySelector('[data-field="hasExtraBed"]');
  const code1 = card1.querySelector('[data-inline-field="supplierCodeRef"]');
  const emailTo1 = card1.querySelector('[data-field="bookingEmailTo"]');
  const emailCc1 = card1.querySelector('[data-field="bookingEmailCc"]');

  sell1.value = '2500000';
  sell1.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  qty1.value = '2';
  qty1.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  bed1.value = 'Twin';
  bed1.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  eb1.value = 'yes';
  eb1.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  code1.value = 'ALC-7788';
  code1.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  emailTo1.value = 'res@alacarte.vn';
  emailTo1.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  emailCc1.value = 'sales@alacarte.vn';
  emailCc1.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  // 4. Edit Service 2 (ANGSANA LĂNG CÔ 5*): Sell 3.0M, NET 2.2M, Adults 4
  const card2 = env.host.querySelector('[data-m01-service-card="item_ang_02"]');
  const sell2 = card2.querySelector('[data-inline-field="unitSell"]');
  const net2 = card2.querySelector('[data-inline-field="unitNet"]');
  const adults2 = card2.querySelector('[data-field="adults"]');

  sell2.value = '3000000';
  sell2.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  net2.value = '2200000';
  net2.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  adults2.value = '4';
  adults2.dispatchEvent(new env.win.Event('input', { bubbles: true }));

  // Verify live calculations & ZERO auto-save / ZERO auto-email before clicking Save!
  // Service 1: 2.5M × 2 rooms × 2 nights = 10.0M | Service 2: 3.0M × 1 room × 2 nights = 6.0M -> Total = 16.0M
  assert.equal(statusEl().getAttribute('data-order-dirty-state'), 'dirty');
  assert.equal(statusEl().textContent.trim(), 'Có thay đổi chưa lưu');
  assert.equal(env.host.querySelector('[data-m01-fin-val="total_receivable"]').textContent.trim(), '16.000.000đ');
  assert.equal(headerCalls.length, 0, 'Must NOT auto-save header while typing');
  assert.equal(itemCalls.length, 0, 'Must NOT auto-save items while typing');
  assert.equal(emailSendCalls, 0, 'Must NOT auto-send any email while typing');

  // Click single Lưu thay đổi button ONCE
  env.host.querySelector('[data-action="save-order-changes"]').click();
  await tick(90);

  // Verify whole-order save succeeded cleanly
  assert.equal(itemCalls.length, 2, 'Both dirty services saved in 1 click');
  assert.equal(headerCalls.length, 1, 'Order header saved in same 1 click');
  assert.equal(headerCalls[0].patch.guestRepName, 'Nguyễn Thị Mai');
  assert.equal(headerCalls[0].patch.guestPhone, '0905123456');
  assert.equal(headerCalls[0].patch.accountingNote, 'Thanh toán 2 đợt trước 15/01');
  assert.equal(headerCalls[0].patch.totalReceivable, 16000000);
  assert.equal(headerCalls[0].patch.pricingStatus, 'COMPLETE');
  assert.equal(headerCalls[0].patch.isLocked, undefined, 'Must not alter lock state');
  assert.equal(headerCalls[0].patch.orderCode, undefined, 'Must not alter orderCode');
  assert.equal(headerCalls[0].patch.bookingDate, undefined, 'Must not alter bookingDate');
  assert.equal(emailSendCalls, 0, 'Saving order MUST NEVER auto-send email');
  assert.equal(persistedVouchers.length, 1, 'Vouchers must stay 100% untouched');
  assert.equal(statusEl().getAttribute('data-order-dirty-state'), 'clean', 'Sticky bar flips back to Đã đồng bộ after save');

  // Close & reopen order fresh from persisted store -> verify 100% persistence!
  cleanup();
  cleanup = renderOpsOrderDetailView(env.host, {
    doc: env.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    client: mockClient,
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK5501' });
  await tick(80);

  assert.equal(env.host.querySelector('[data-customer-inline-field="guestRepName"]').value, 'Nguyễn Thị Mai');
  assert.equal(env.host.querySelector('[data-customer-inline-field="guestPhone"]').value, '0905123456');
  assert.equal(env.host.querySelector('[data-field="accountingNote"]').value, 'Thanh toán 2 đợt trước 15/01');
  assert.equal(env.host.querySelector('[data-m01-fin-val="total_receivable"]').textContent.trim(), '16.000.000đ');

  const reCard1 = env.host.querySelector('[data-m01-service-card="item_alc_01"]');
  assert.equal(reCard1.querySelector('[data-inline-field="supplierCodeRef"]').value, 'ALC-7788');
  assert.equal(reCard1.querySelector('[data-field="lineQty"]').value, '2');
  assert.equal(reCard1.querySelector('[data-field="bedType"]').value, 'Twin');
  assert.equal(reCard1.querySelector('[data-field="hasExtraBed"]').value, 'yes');
  assert.equal(reCard1.querySelector('[data-inline-field="unitSell"]').value, '2.500.000');
  assert.equal(reCard1.querySelector('[data-field="bookingEmailTo"]').value, 'res@alacarte.vn');
  assert.equal(reCard1.querySelector('[data-field="bookingEmailCc"]').value, 'sales@alacarte.vn');
  assert.equal(reCard1.querySelector('[data-item-subtotal-value="item_alc_01"]').textContent.trim(), '10.000.000đ');

  const reCard2 = env.host.querySelector('[data-m01-service-card="item_ang_02"]');
  assert.equal(reCard2.querySelector('[data-field="adults"]').value, '4');
  assert.equal(reCard2.querySelector('[data-inline-field="unitSell"]').value, '3.000.000');
  assert.equal(reCard2.querySelector('[data-inline-field="unitNet"]').value, '2.200.000');
  assert.equal(reCard2.querySelector('[data-item-subtotal-value="item_ang_02"]').textContent.trim(), '6.000.000đ');

  cleanup();

  // Sync verification: open OpsEmailPreviewView (Gửi khách) with the exact saved order -> shows 16.000.000đ & Nguyễn Thị Mai, 0 NET leak!
  const emailCleanup = renderOpsEmailPreviewView(env.host, {
    doc: env.doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    bootstrap: { config: { activeDataEnv: 'live', gmailSendMode: 'live' } },
    client: {
      ...mockClient,
      async previewBookingEmail({ orderCode }) {
        return { preview: { subject: `KS | ${orderCode}`, bodyText: `Dear Team,\n- Mã nội bộ: ${orderCode}`, to: 'res@alacarte.vn', itemStatus: 'confirmed', dataEnv: 'live', cc: [] } };
      },
      async previewCustomerEmail({ orderCode }) {
        return { ok: true, orderCode, to: 'khach@example.vn', subject: `TIMES TRAVEL | ${orderCode}`, bodyText: '' };
      }
    },
    onOpenOrderDetail: () => {},
    navigate: () => {},
    onToast: () => {}
  }, {
    orderCode: 'TIMESBK5501',
    itemId: 'item_alc_01',
    items: JSON.parse(JSON.stringify(persistedItems)),
    initialTab: 'customer',
    mode: 'compose'
  });
  await tick(90);

  const emailBodyEl = env.host.querySelector('[data-customer-field="bodyText"]');
  assert.ok(emailBodyEl, 'OpsEmailPreviewView must render [data-customer-field="bodyText"]');
  const renderedEmailText = String(emailBodyEl.value || '');
  assert.ok(renderedEmailText.includes('16.000.000'), 'Gửi khách preview must reflect saved totalReceivable 16.000.000đ');
  assert.ok(renderedEmailText.includes('Nguyễn Thị Mai'), 'Gửi khách preview must reflect saved customer name');
  assert.equal(renderedEmailText.includes('2.200.000'), false, 'Gửi khách preview MUST NEVER leak NET price');
  assert.equal(renderedEmailText.includes('Thanh toán 2 đợt trước 15/01'), false, 'Gửi khách preview MUST NEVER leak internal accounting note');

  if (typeof emailCleanup === 'function') emailCleanup();
  await env.win.happyDOM.close();
});

// ============================================================================
// TC04: Policy Hygiene & CSS Scoping Gate
// ============================================================================

test('v6.11.55 [TC04] Hygiene Gate: 0 Unicode Emoji, 0 External CDN, :where(#tt-ops-root) scoping for all ops-od-v55-* selectors', () => {
  const ownedFiles = [
    'src/views/ops/OpsOrderDetailView.js',
    'assets/ops-workspace.css',
    'tests/v61155_order_detail_mockup.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }

  const css = fs.readFileSync(path.join(ROOT, 'assets/ops-workspace.css'), 'utf8');
  const v55Idx = css.indexOf('v6.11.55 — Order Detail 1:1 Mockup');
  assert.ok(v55Idx > 0, 'v6.11.55 CSS section must exist');
  const v55Block = css.slice(v55Idx);
  const unscoped = v55Block
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('.ops-od-v55-') || l.startsWith('.ops-od-v32-') || l.startsWith('.ops-od-m01-'));
  assert.equal(unscoped.length, 0, `Unscoped selectors in v6.11.55 CSS: ${unscoped.join(', ')}`);
});
