'use strict';

/**
 * Times Travel CTV v6.11.64 — Thẻ 35 Revision (w1-edit-desktop-v64)
 * Pixel-exact verification suite for 03-Sua-don-desktop-CHOT.png (31/12/2026):
 *   - TC01: Wide shared host container (.ops-view-host.is-wide-detail / .is-wide-order-form / :has(...) = 1360px, .ops-detail-wrap = 1340px)
 *   - TC02: Single-row Desktop Order Header (back + orderCode + copy + status + ops actions + Ngày đặt + LIVE/TEST on ONE row; Mobile unchanged)
 *   - TC03: Customer Card 6-col wide Desktop (header + Tạo khách mới · Ưu đãi CTV: Không áp dụng; wide NVPT col; Sales RBAC preserved)
 *   - TC04: Service Card: left-aligned title + center handover pill + right ..., wide Pax steppers minmax(118px, 0.9fr) with -/+,
 *           inline Tuổi bé / Ngày sinh beside Em bé when Trẻ em > 0 or Em bé > 0 (and 5-col stretch when both 0),
 *           footer action row (Gửi NCC | Gửi khách | Mẫu bàn giao CODE + #134E3A + Thêm dịch vụ on right)
 *   - TC05: Compact 1-row Tổng đơn (Phải thu + Sửa | Còn phải thu | Phải chi | Lợi nhuận #E6F4EC | Tạo QR #134E3A | Yêu cầu VAT | Đặt lịch NCC)
 *           + 1-row Ghi chú kế toán + Chứng từ: Thu chờ (0) · Thu (0) · Chi (0) + Mở Tài chính + Sticky bottom bar
 *   - TC06: Strict Hygiene Gate (0 Unicode Emoji, 0 external CDN)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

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
  roomTypes: ['Deluxe Studio', 'Harmony Suite'],
  catalogProducts: []
};

const CUSTOMERS = [
  {
    customerId: 'cus_minhanh_v64',
    profileCode: 'K3826',
    customerType: 'RETAIL',
    name: 'Nguyễn Minh Anh',
    defaultGuestRepName: 'Nguyễn Minh Anh',
    phone: '0905123456',
    customerSource: 'company'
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

function makeOrder(overrides = {}) {
  return {
    orderCode: 'TIMESBK3826',
    orderName: 'KOI RESORT & RESIDENCE ĐÀ NẴNG',
    status: 'draft_unsent',
    pricingStatus: 'COMPLETE',
    dataEnv: 'live',
    bookingDate: '2026-12-30',
    createdAt: '2026-12-30T04:31:00.000Z',
    customerType: 'RETAIL',
    customerId: 'cus_minhanh_v64',
    retailCustomerId: 'cus_minhanh_v64',
    retailCustomerName: 'Nguyễn Minh Anh',
    guestRepName: 'Nguyễn Minh Anh',
    guestPhone: '',
    customerSource: 'company',
    salesUid: 'uid_nv002',
    salesStaffId: 'NV002',
    salesEmail: 'linh.nguyen@timestravel.vn',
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

function makeItems(overrides = {}) {
  return [{
    itemId: 'item_koi_v64',
    serviceType: 'hotel',
    supplierCode: SUP_KOI.supplierCode,
    supplierName: SUP_KOI.name,
    supplierCodeRef: 'TEST',
    supplierCodes: ['TEST'],
    codeReturnedToCtv: true,
    codeReturnedAt: '2026-12-30T05:55:00.000Z',
    verifiedSupplierEmail: SUP_KOI.bookingEmail,
    supplierCc: SUP_KOI.bookingCcEmails,
    bookingCcOverride: SUP_KOI.bookingCcEmails,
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
    uncFiles: [],
    ...overrides
  }];
}

function makeMockClient({ orderOverrides = {}, itemOverrides = {}, unreadCount = 1, vouchers = [] } = {}) {
  return {
    async getOrderDetail() {
      return {
        ok: true,
        order: makeOrder(orderOverrides),
        items: makeItems(itemOverrides),
        uncAlerts: []
      };
    },
    async listSuppliers() { return { ok: true, suppliers: [SUP_KOI] }; },
    async listCustomers() { return { ok: true, customers: CUSTOMERS }; },
    async listOrderComments() { return { ok: true, comments: [], unreadCount }; },
    async listVouchers() { return { ok: true, vouchers }; }
  };
}

// ============================================================================
// TC01: Shared Wide Container CSS (1360px / 1340px)
// ============================================================================
test('v6.11.64 [TC01] Shared wide host rules: .is-wide-detail & .is-wide-order-form & :has(...) = 1360px, .ops-detail-wrap = 1340px', () => {
  const css = readRepo('assets/ops-workspace.css');
  assert.ok(/\.ops-view-host\s*\{[^}]*max-width:\s*1120px/i.test(css), 'Default .ops-view-host remains 1120px');
  assert.ok(/\.ops-detail-wrap\s*\{[^}]*max-width:\s*1340px/i.test(css), '.ops-detail-wrap max-width is 1340px');

  const wideOrderMatch = /\.ops-view-host\.is-wide-detail\s*,\s*\.ops-view-host\.is-wide-order-form\s*,\s*\.ops-view-host:has\(\.ops-detail-wrap\)\s*,\s*\.ops-view-host:has\(\.ops-quick-wrap\)\s*,\s*\.ops-view-host:has\(\.ops-detailed-wrap\)(?:\s*,\s*\.ops-view-host:has\(\.ops-do-wrap\))?\s*\{[^}]*max-width:\s*1360px/i.test(css);
  assert.ok(wideOrderMatch, 'Wide host rule covering is-wide-detail, is-wide-order-form, :has(.ops-detail-wrap/.ops-quick-wrap/.ops-detailed-wrap) must set max-width: 1360px');
});

// ============================================================================
// TC02: Single-row Desktop Order Header vs Mobile Preserved
// ============================================================================
test('v6.11.64 [TC02] Desktop Order Header sits on ONE single horizontal row (code + actions + Ngày đặt + LIVE/TEST); Mobile keeps stacked layout', withDom(1366, 768, async (win, doc) => {
  const css = readRepo('assets/ops-workspace.css');
  assert.ok(
    /:where\(#tt-ops-root\)\s+\.ops-od-v32-subhead\.is-desktop-single-row\s*\{[^}]*flex-wrap:\s*nowrap/i.test(css),
    'Desktop single-row header CSS must enforce flex-wrap: nowrap'
  );
  assert.ok(
    /:where\(#tt-ops-root\)\s+\.ops-od-v32-subhead\.is-desktop-single-row\s+\.ops-od-v32-opsbar\s*\{[^}]*flex-wrap:\s*nowrap/i.test(css),
    'Desktop header opsbar CSS must enforce flex-wrap: nowrap'
  );

  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  host.className = 'ops-view-host';
  root.appendChild(host);
  doc.body.appendChild(root);

  const cleanup = renderOpsOrderDetailView(host, {
    doc,
    actor: {
      email: 'founder@timestravel.vn',
      isSuperAdmin: true,
      isFounderViewer: true,
      canApproveCancel: true,
      canLockOrder: true,
      canLockCtvOrderLoyalty: true
    },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: makeMockClient({ unreadCount: 1 }),
    navigate: () => {},
    onOpenFinanceDrawer: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });

  try {
    await tick(75);
    const subhead = host.querySelector('.ops-od-v32-subhead.is-desktop-single-row');
    assert.ok(subhead, 'Desktop header must render .ops-od-v32-subhead.is-desktop-single-row');

    const directKids = Array.from(subhead.children);
    assert.equal(directKids.length, 3, 'Single-row subhead must directly hold [left, opsbar, right] in 1 row');
    assert.ok(directKids[0].classList.contains('ops-od-v32-subhead-left'));
    assert.ok(directKids[1].classList.contains('ops-od-v32-opsbar'));
    assert.ok(directKids[2].classList.contains('ops-od-v32-subhead-right'));

    // Left: back + TIMESBK3826 + copy + status pill
    assert.ok(directKids[0].querySelector('[data-action="back-to-orders"]'));
    assert.equal(directKids[0].querySelector('[data-ops-order-code="TIMESBK3826"]').textContent.trim(), 'TIMESBK3826');
    assert.ok(directKids[0].querySelector('[data-copy-order-code="TIMESBK3826"]'));
    assert.equal(directKids[0].querySelector('[data-m01-status-pill="desktop"]').textContent.trim(), 'Chưa gửi');

    // Middle opsbar on SAME row: Khóa đơn, Yêu cầu hủy, Duyệt hủy, Tài chính / Phiếu thu-chi, Bình luận 1, ...
    assert.ok(directKids[1].querySelector('[data-action="toggle-order-lock"]'));
    assert.ok(directKids[1].querySelector('[data-action="open-request-cancel-modal"]'));
    assert.ok(directKids[1].querySelector('[data-action="open-approve-cancel-modal"]'));
    assert.equal(directKids[1].querySelector('[data-action="open-finance-drawer"]').textContent.trim(), 'Tài chính / Phiếu thu-chi');
    const cmtBtn = directKids[1].querySelector('[data-action="toggle-comments"]');
    assert.ok(cmtBtn && cmtBtn.textContent.includes('Bình luận') && cmtBtn.textContent.includes('1'));
    assert.ok(directKids[1].querySelector('[data-action="order-more-menu"]'));

    // Right on SAME row: Ngày đặt + LIVE pill
    assert.ok(directKids[2].textContent.includes('Ngày đặt:'));
    const envPill = directKids[2].querySelector('[data-order-env-pill="live"]');
    assert.ok(envPill && envPill.textContent.trim() === 'LIVE');
  } finally {
    cleanup();
    root.remove();
  }
}));

test('v6.11.64 [TC02b] Mobile (390x844) preserves stacked header & opsbar below subhead', withDom(390, 844, async (win, doc) => {
  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);

  const cleanup = renderOpsOrderDetailView(host, {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, canCreateEditOrder: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: makeMockClient(),
    navigate: () => {},
    onOpenFinanceDrawer: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });

  try {
    await tick(75);
    const subhead = host.querySelector('.ops-od-v32-subhead');
    assert.equal(subhead.classList.contains('is-desktop-single-row'), false);
    assert.equal(subhead.querySelector('.ops-od-v32-opsbar'), null, 'Mobile keeps opsbar outside subhead');
    assert.ok(host.querySelector('.ops-od-v32-header > .ops-od-v32-opsbar'), 'Mobile keeps opsbar as child of header');
  } finally {
    cleanup();
    root.remove();
  }
}));

// ============================================================================
// TC03: Customer Card 6-col wide Desktop + Header + Sales RBAC
// ============================================================================
test('v6.11.64 [TC03] Desktop Customer Card: header (+ Tạo khách mới · Ưu đãi CTV: Không áp dụng), 6 wide cols for Founder, 5 cols (0 NVPT) for Sales', withDom(1366, 768, async (win, doc) => {
  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  const mountForActor = async (actor) => {
    const root = doc.createElement('div');
    root.id = 'tt-ops-root';
    const host = doc.createElement('div');
    root.appendChild(host);
    doc.body.appendChild(root);
    const cleanup = renderOpsOrderDetailView(host, {
      doc,
      actor,
      bootstrap: { config: { activeDataEnv: 'live' } },
      client: makeMockClient(),
      navigate: () => {},
      onToast: () => {}
    }, { orderCode: 'TIMESBK3826' });
    await tick(75);
    return { root, host, cleanup };
  };

  // Founder sees all 6 columns including wide Nhân viên phụ trách
  const f = await mountForActor({ email: 'founder@timestravel.vn', isSuperAdmin: true, isFounderViewer: true });
  try {
    const headRight = f.host.querySelector('.ops-od-v62-cust-head-right');
    assert.ok(headRight.querySelector('[data-action="open-create-customer-modal"]'));
    assert.ok(headRight.textContent.includes('Ưu đãi CTV:'));
    assert.ok(headRight.textContent.includes('Không áp dụng'));

    const row = f.host.querySelector('[data-customer-primary-row="true"]');
    assert.ok(row.classList.contains('is-desktop') && row.classList.contains('is-has-assignee'));
    assert.equal(row.children.length, 6, 'Desktop customer row has 6 columns for Founder');
    assert.ok(row.querySelector('[data-order-info-field="assignee"]').textContent.includes('Nguyễn Thị Phương Linh · Trụ sở'));
    assert.equal(row.querySelector('select[data-field="customerSource"]').value, 'company');
  } finally {
    f.cleanup();
    f.root.remove();
  }

  // Sales sees 5 columns, ZERO Nhân viên phụ trách
  const s = await mountForActor({ email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, canCreateEditOrder: true });
  try {
    const row = s.host.querySelector('[data-customer-primary-row="true"]');
    assert.ok(row.classList.contains('is-desktop') && row.classList.contains('is-no-assignee'));
    assert.equal(row.children.length, 5, 'Desktop customer row has 5 columns for Sales (hides Nhân viên phụ trách)');
    assert.equal(s.host.querySelector('[data-order-info-field="assignee"]'), null);
  } finally {
    s.cleanup();
    s.root.remove();
  }
}));

// ============================================================================
// TC04: Service Card — Left Title, Wide Pax Steppers, Inline Child Ages, Footer Actions
// ============================================================================
test('v6.11.64 [TC04] Desktop Service Card: left-aligned title, center handover pill, wide pax steppers minmax(118px, 0.9fr), inline Tuổi bé/Ngày sinh when Trẻ em/Em bé > 0, footer buttons + #134E3A + Thêm dịch vụ', withDom(1366, 768, async (win, doc) => {
  const css = readRepo('assets/ops-workspace.css');
  assert.ok(
    /\.ops-od-v32-svc-head-top\.is-desktop-v64\s+\.ops-od-v32-svc-title\s*\{[^}]*text-align:\s*left/i.test(css),
    'Service title CSS must explicitly set text-align: left'
  );
  assert.ok(
    /\.ops-od-v59-svc-meta-row\.has-pax\s*\{[^}]*minmax\(118px,\s*0\.9fr\)\s+minmax\(118px,\s*0\.9fr\)\s+minmax\(118px,\s*0\.9fr\)/i.test(css),
    'Desktop Pax columns must reserve minmax(118px, 0.9fr) each for - / value / + steppers'
  );
  assert.ok(
    /\.ops-od-v59-svc-meta-row\.has-pax\.has-child-ages\s*\{[^}]*minmax\(118px,\s*0\.9fr\)\s+minmax\(118px,\s*0\.9fr\)\s+minmax\(118px,\s*0\.9fr\)\s+minmax\(/i.test(css),
    'Desktop meta row with child ages must define 6 inline columns including Tuổi bé / Ngày sinh'
  );
  assert.ok(
    /\.ops-od-v59-add-svc-desk-slot\s+\.ops-od-v59-add-svc-forest\s*\{[^}]*background:\s*#134E3A/i.test(css),
    '+ Thêm dịch vụ button must use forest green #134E3A on Desktop'
  );

  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);

  const cleanup = renderOpsOrderDetailView(host, {
    doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, isFounderViewer: true, canCreateEditOrder: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: makeMockClient({ itemOverrides: { adults: 2, children: 0, infants: 0 } }),
    navigate: () => {},
    onOpenEmailPreview: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });

  try {
    await tick(75);
    const card = host.querySelector('[data-m01-service-card="item_koi_v64"]');
    assert.ok(card);

    // 1. Header: left title | center handover pill | right ... menu
    const headTop = card.querySelector('.ops-od-v32-svc-head-top.is-desktop-v64');
    assert.ok(headTop);
    assert.equal(headTop.querySelector('.ops-od-v32-svc-title').textContent.trim(), 'KOI RESORT & RESIDENCE ĐÀ NẴNG');
    const centerSlot = headTop.querySelector('.ops-od-v64-svc-head-center');
    assert.ok(centerSlot && centerSlot.querySelector('[data-code-handed-over="item_koi_v64"]'), 'Handover pill must sit in center header slot');
    assert.ok(headTop.querySelector('.ops-od-svc-bar-right [data-action="service-menu"]'), '... menu sits on right');

    // 2. Date range displays DD/MM/YYYY - DD/MM/YYYY on Desktop
    assert.equal(card.querySelector('.tt-drp-label').textContent.trim(), '02/01/2027 - 04/01/2027');

    // 3. Pax steppers (- / input / +) + dynamic inline Tuổi bé / Ngày sinh
    const metaRow = card.querySelector('.ops-od-v59-svc-meta-row.has-pax');
    assert.ok(metaRow);
    assert.equal(metaRow.querySelectorAll('.ops-od-v64-pax-stepper').length, 3);
    assert.equal(metaRow.querySelectorAll('[data-action="pax-dec"]').length, 3);
    assert.equal(metaRow.querySelectorAll('[data-action="pax-inc"]').length, 3);

    const childAgesField = metaRow.querySelector('[data-item-child-ages="item_koi_v64"]');
    assert.ok(childAgesField, 'Tuổi bé / Ngày sinh must live inside metaRowWrap so it sits inline beside Em bé on Desktop');
    assert.equal(childAgesField.hidden, true, 'Hidden when children == 0 && infants == 0');
    assert.equal(metaRow.classList.contains('has-child-ages'), false, '5-column stretch when no children/infants');

    // Click + on Trẻ em -> reveals Tuổi bé / Ngày sinh inline!
    metaRow.querySelector('[data-action="pax-inc"][data-pax-field="children"]').click();
    assert.equal(metaRow.querySelector('input[data-field="children"]').value, '1');
    assert.equal(childAgesField.hidden, false, 'Reveals inline Tuổi bé / Ngày sinh when Trẻ em > 0');
    assert.equal(metaRow.classList.contains('has-child-ages'), true, 'Activates 6-column inline grid');

    // Decrement Trẻ em back to 0 -> hides again; increment Em bé -> reveals inline!
    metaRow.querySelector('[data-action="pax-dec"][data-pax-field="children"]').click();
    assert.equal(childAgesField.hidden, true);
    assert.equal(metaRow.classList.contains('has-child-ages'), false);

    metaRow.querySelector('[data-action="pax-inc"][data-pax-field="infants"]').click();
    assert.equal(metaRow.querySelector('input[data-field="infants"]').value, '1');
    assert.equal(childAgesField.hidden, false, 'Also reveals inline Tuổi bé / Ngày sinh when Em bé > 0');
    assert.equal(metaRow.classList.contains('has-child-ages'), true);

    // 4. Footer action row: Gửi NCC | Gửi khách | Mẫu bàn giao CODE (left) + #134E3A + Thêm dịch vụ (right)
    const actionsBar = card.querySelector('.ops-od-v59-svc-actions-bar');
    const leftActs = actionsBar.querySelector('.ops-od-v59-svc-actions-left');
    assert.equal(leftActs.querySelector('[data-action="send-supplier-email"]').textContent.trim(), 'Gửi NCC');
    assert.equal(leftActs.querySelector('[data-action="send-customer-email"]').textContent.trim(), 'Gửi khách');
    const tplBtn = leftActs.querySelector('[data-action="toggle-code-handover-template"]');
    assert.ok(tplBtn && tplBtn.textContent.trim() === 'Mẫu bàn giao CODE', 'Mẫu bàn giao CODE button sits right beside Gửi khách');

    const detailsEl = card.querySelector('[data-code-handover-details="item_koi_v64"]');
    assert.ok(detailsEl && detailsEl.classList.contains('is-desktop-btn-controlled'));
    assert.equal(detailsEl.open, false);
    tplBtn.click();
    assert.equal(detailsEl.open, true, 'Clicking Mẫu bàn giao CODE opens template panel');

    const rightAddSlot = actionsBar.querySelector('.ops-od-v59-add-svc-desk-slot');
    assert.ok(rightAddSlot && rightAddSlot.querySelector('[data-action="add-service"]').textContent.trim() === '+ Thêm dịch vụ');
  } finally {
    cleanup();
    root.remove();
  }
}));

// ============================================================================
// TC05: Card Tổng đơn 1 row + Compact 1-row Ghi chú kế toán + Sticky Save Bar
// ============================================================================
test('v6.11.64 [TC05] Desktop Tổng đơn 1-row strip + 1-row Ghi chú kế toán & Chứng từ bar + Sticky save bar (and Sales hides Chi / actual_paid)', withDom(1366, 768, async (win, doc) => {
  const css = readRepo('assets/ops-workspace.css');
  assert.ok(/\.ops-od-v59-fin-box\.is-profit-mint\s*\{[^}]*background:\s*#E6F4EC/i.test(css), 'Lợi nhuận box uses #E6F4EC mint');
  assert.ok(/\.ops-od-v59-fin-act-btn\.ops-od-v62-qr-forest-btn\s*\{[^}]*background:\s*#134E3A/i.test(css), 'Tạo QR uses #134E3A forest green');
  assert.ok(/\.ops-od-v32-sticky-bar\s+\.ops-od-v55-save-btn:not\(\.is-mobile\)\s*\{[^}]*background:\s*#9B1D3D/i.test(css), 'Lưu thay đổi uses burgundy #9B1D3D');

  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  // 1) Founder: sees Phải thu + Sửa | Còn phải thu | Phải chi | Lợi nhuận | Tạo QR | Yêu cầu VAT | Đặt lịch NCC + Chứng từ: Thu chờ (0) · Thu (0) · Chi (0) + Mở Tài chính
  const rootF = doc.createElement('div');
  rootF.id = 'tt-ops-root';
  const hostF = doc.createElement('div');
  rootF.appendChild(hostF);
  doc.body.appendChild(rootF);
  const cleanF = renderOpsOrderDetailView(hostF, {
    doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, isFounderViewer: true, canManagePaymentUnc: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: makeMockClient(),
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });

  try {
    await tick(75);
    const finStrip = hostF.querySelector('[data-fin-desktop-strip="true"]');
    assert.ok(finStrip);
    assert.ok(finStrip.querySelector('[data-action="edit-total-receivable-inline"]').textContent.trim() === 'Sửa');
    assert.equal(finStrip.querySelector('[data-m01-fin-val="total_receivable"]').textContent.trim(), '46.000đ');
    assert.equal(finStrip.querySelector('[data-m01-fin-val="remaining_receivable"]').textContent.trim(), '46.000đ');
    assert.equal(finStrip.querySelector('[data-m01-fin-val="total_payable"]').textContent.trim(), '46.000đ');
    assert.equal(finStrip.querySelector('[data-m01-fin-val="order_profit"]').textContent.trim(), '0đ');
    assert.equal(finStrip.querySelector('[data-action="open-payment-qr"]').textContent.trim(), 'Tạo QR');
    assert.equal(finStrip.querySelector('[data-action="request-vat"]').textContent.trim(), 'Yêu cầu VAT');
    assert.equal(finStrip.querySelector('[data-action="toggle-supplier-payment"]').textContent.trim(), 'Đặt lịch NCC');

    const utilBar = hostF.querySelector('[data-order-util-strip="true"].is-desktop');
    assert.ok(utilBar);
    assert.ok(utilBar.querySelector('textarea[data-field="accountingNote"]').placeholder === 'Nhập ghi chú...');
    const vCard = utilBar.querySelector('[data-ops-linked-vouchers="true"].is-desktop-inline-bar');
    assert.ok(vCard, 'Desktop linked vouchers must render compact inline bar');
    assert.equal(vCard.querySelector('[data-voucher-tab="PTC"]').textContent.trim(), 'Thu chờ (0)');
    assert.equal(vCard.querySelector('[data-voucher-tab="PT"]').textContent.trim(), 'Thu (0)');
    assert.equal(vCard.querySelector('[data-voucher-tab="PC"]').textContent.trim(), 'Chi (0)');
    assert.equal(vCard.querySelector('[data-action="jump-linked-finance"]').textContent.trim(), 'Mở Tài chính');

    const stickyBar = hostF.querySelector('[data-order-sticky-save-bar="true"]');
    assert.ok(stickyBar.textContent.includes('Đã lưu'));
    assert.equal(stickyBar.querySelector('[data-action="save-order-changes"]').textContent.trim(), 'Lưu thay đổi');
  } finally {
    cleanF();
    rootF.remove();
  }

  // 2) Sales: hides actual_paid & hides Chi (PC) tab in Chứng từ inline bar!
  const rootS = doc.createElement('div');
  rootS.id = 'tt-ops-root';
  const hostS = doc.createElement('div');
  rootS.appendChild(hostS);
  doc.body.appendChild(rootS);
  const cleanS = renderOpsOrderDetailView(hostS, {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, canCreateEditOrder: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: makeMockClient(),
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK3826' });

  try {
    await tick(75);
    assert.equal(hostS.querySelector('[data-m01-fin-row="actual_paid"]'), null, 'Sales MUST NOT see actual_paid');
    assert.equal(hostS.querySelector('[data-voucher-tab="PC"]'), null, 'Sales MUST NOT see Chi (PC) tab');
    assert.ok(hostS.querySelector('[data-voucher-tab="PTC"]'));
    assert.ok(hostS.querySelector('[data-voucher-tab="PT"]'));
  } finally {
    cleanS();
    rootS.remove();
  }
}));

// ============================================================================
// TC06: Strict Hygiene Gate — 0 Unicode Emoji & 0 External CDN
// ============================================================================
test('v6.11.64 [TC06] Strict Hygiene Gate: ZERO Unicode Emoji & ZERO external CDN across owned files', () => {
  const owned = [
    'src/views/ops/OpsOrderDetailView.js',
    'assets/ops-workspace.css',
    'tests/v61164_t35_edit_desktop.test.cjs'
  ];
  for (const rel of owned) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
