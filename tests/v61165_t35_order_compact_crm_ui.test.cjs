'use strict';

/**
 * Times Travel CTV v6.11.65 — Thẻ 35 Wave 1 (w1-v65-order-compact-ui)
 * Verification suite for:
 *   - TC01: Shared Desktop outer padding compact (6px 16px 10px) & Finance hubs full-width 1360px; Mobile <= 767px untouched
 *   - TC02: Hạng mục 1 & 2 — Compact Desktop 1366x768 CSS rhythm for Quick & Detailed orders (font-size >= 13px, #tt-ops-root internalNote visible)
 *   - TC03: Hạng mục 3 — Compact Sửa đơn Desktop + expanded Col 2 minmax(230px, 1.95fr) + wrap pill/trigger + dynamic title on partnerInput/retailInput
 *   - TC04: Hạng mục 10a — Switching VAT Doanh nghiệp -> Cá nhân wipes taxCode/companyName/companyAddress/mstLookupState/mstLookupMessage/verifiedGdt
 *   - TC05: Hạng mục 14 — UX "+ Tạo khách mới" across all 3 order views: 409 duplicate + "Dùng hồ sơ này", double-submit lock, auto-select & Nguồn khách sync, OrderDetail searchCustomers non-5xx error display
 *   - TC06: Strict Hygiene Gate — 0 Unicode Emoji & 0 External CDN across all 7 owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

const SUP_KOI = {
  supplierId: 'sup_koi_v65',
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
    orderCode: 'TIMESBK6501',
    orderName: 'KOI RESORT & RESIDENCE ĐÀ NẴNG',
    status: 'unpaid',
    pricingStatus: 'COMPLETE',
    dataEnv: 'live',
    bookingDate: '2026-12-30',
    createdAt: '2026-12-30T04:31:00.000Z',
    customerType: 'CTV',
    customerMode: 'CTV_AGENCY',
    customerId: 'cus_ctv_long_65',
    partnerCustomerId: 'cus_ctv_long_65',
    ctvId: 'cus_ctv_long_65',
    ctvName: 'Công ty TNHH Du lịch & Lữ hành Quốc tế Ánh Dương Miền Trung',
    ctvProfileCode: 'C998877',
    guestRepName: 'Nguyễn Minh Anh',
    guestPhone: '0905123456',
    customerSource: 'zalo_oa',
    salesUid: 'uid_nv002',
    salesStaffId: 'NV002',
    salesEmail: 'linh.nguyen@timestravel.vn',
    salesName: 'Nguyễn Thị Phương Linh',
    branch: 'Trụ sở',
    branchCode: 'HQ',
    totalReceivable: 4000000,
    actualReceived: 0,
    totalPayable: 3600000,
    actualPaid: 0,
    accountingNote: '',
    isLocked: false,
    ...overrides
  };
}

function makeItems(overrides = {}) {
  return [{
    itemId: 'item_koi_v65',
    serviceType: 'hotel',
    supplierCode: SUP_KOI.supplierCode,
    supplierName: SUP_KOI.name,
    supplierCodeRef: 'CODE65',
    supplierCodes: ['CODE65'],
    verifiedSupplierEmail: SUP_KOI.bookingEmail,
    supplierCc: SUP_KOI.bookingCcEmails,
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
      unitSell: 2000000,
      unitNet: 1800000,
      netStatus: 'set'
    }],
    surcharges: [],
    uncFiles: [],
    ...overrides
  }];
}

// ============================================================================
// TC01: Shared Desktop Frame & Finance Hubs Full-Width (1360px)
// ============================================================================
test('v6.11.65 [TC01] Shared Desktop frame: .ops-main compact padding & Finance hubs .ops-view-host = 1360px inside @media (min-width: 1024px)', () => {
  const wsCss = readRepo('assets/ops-workspace.css');
  assert.match(
    wsCss,
    /@media\s*\(\s*min-width:\s*1024px\s*\)\s*\{[\s\S]*\.ops-main:has\(\.ops-quick-wrap,\s*\.ops-detailed-wrap,\s*\.ops-detail-wrap\)[\s\S]*padding:\s*[46]px\s+16px\s+(?:6|10)px/i,
    '.ops-main:has(.ops-quick-wrap, .ops-detailed-wrap, .ops-detail-wrap) must set compact padding inside @media (min-width: 1024px)'
  );
  assert.match(
    wsCss,
    /@media\s*\(\s*min-width:\s*1024px\s*\)\s*\{[\s\S]*\.ops-view-host:has\(\.ops-fin-hub-v696,\s*\.ops-reconcile-wrap,\s*\.ops-fin-wrap,\s*\[data-finance-hub-root\][^)]*\.ops-r696-page[^)]*\)\s*\{[^}]*max-width:\s*1360px/i,
    'Finance & Dashboard hub containers must expand .ops-view-host to max-width: 1360px on Desktop >= 1024px'
  );
});

// ============================================================================
// TC02: Hạng mục 1 & 2 — Compact Desktop 1366x768 for Quick & Detailed Orders
// ============================================================================
test('v6.11.65 [TC02] Quick & Detailed Desktop 1366x768 compact spacing, 32-34px inputs, 42-54px notes with #tt-ops-root prefix, 38px QR, 34px footer buttons & Mobile untouched', withDom(1366, 768, async (win, doc) => {
  const quickCss = readRepo('assets/ops-quick-v9.css');
  const quickJs = readRepo('src/views/ops/OpsQuickOrderView.js');
  const detJs = readRepo('src/views/ops/OpsDetailedOrderView.js');

  // Verify ops-quick-v9.css v6.11.64+ remains strictly inside @media (min-width: 1024px)
  const v64Start = quickCss.lastIndexOf('/*', quickCss.indexOf('v6.11.64'));
  const afterV64 = quickCss.slice(v64Start).replace(/\/\*[\s\S]*?\*\//g, '').trim();
  assert.match(afterV64, /^@media\s*\(\s*min-width:\s*1024px\s*\)\s*\{/, 'All Desktop compact rules in ops-quick-v9.css must stay inside @media (min-width: 1024px)');

  // Quick Order compact tokens (v6.11.68+ tightened further to guarantee <= 768px fit)
  assert.match(quickJs, /\.ops-qv10-topbar\s*\{[^}]*margin-bottom:\s*[24]px/i);
  assert.match(quickJs, /\.ops-qv10-controls-bar\s*\{[^}]*padding:\s*[345]px\s+1[02]px;[^}]*margin-bottom:\s*[46]px/i);
  assert.match(quickJs, /\.ops-qv10-card\s*\{[^}]*padding:\s*[568]px\s+1[124]px/i);
  assert.match(quickJs, /\.ops-v58-room-head\s*\{[^}]*padding:\s*4px\s+10px;[\s\S]*margin-bottom:\s*4px/i);
  assert.match(quickJs, /\.ops-v58-email-note-row\s*\{[\s\S]*padding:\s*[568]px\s+1[124]px/i);
  assert.match(quickJs, /#tt-ops-root\s+\.ops-qv10-shell\.ops-v58-quick\s+\.ops-v58-internal-note-card\s+textarea\[data-field="internalNote"\]\[hidden\]/i);
  assert.match(quickJs, /\.ops-v58-internal-note-card\s+textarea\s*\{[^}]*min-height:\s*(?:36|44|54)px;[^}]*height:\s*(?:36|44|54)px/i);
  assert.match(quickJs, /\.ops-qv10-inline-qr-trigger\s*\{[^}]*min-height:\s*(?:34|38)px/i);
  assert.match(quickJs, /\.ops-v58-summary-footer\s*\{[^}]*margin-top:\s*[246]px/i);
  assert.match(quickJs, /\.ops-v58-actions-row\s+\.ops-qv10-btn-primary\s*\{[^}]*min-height:\s*(?:32|34)px/i);

  // Detailed Order compact tokens
  assert.match(detJs, /\.ops-do-wrap,\.ops-detailed-wrap\{[^}]*gap:6px/i);
  assert.match(detJs, /\.ops-do-controls-bar\{[^}]*padding:5px 12px/i);
  assert.match(detJs, /\.ops-do-order-name-field\{[^}]*padding:4px 0/i);
  assert.match(detJs, /\.ops-do-card\{padding:8px 14px/i);
  assert.match(detJs, /\.ops-do-card \.ops-input,\.ops-do-card \.ops-select\{height:34px;min-height:34px;padding:4px 10px;font-size:13px/i);
  assert.match(detJs, /\.ops-do-v64-comm-card\{[^}]*padding:[68]px 1[24]px/i);
  assert.match(detJs, /#tt-ops-root \.ops-do-wrap\.ops-detailed-wrap \.ops-do-v64-int-note-col \.ops-field\[hidden\]/i);
  assert.match(detJs, /\.ops-do-v64-int-note-col textarea\{[^}]*min-height:(?:42|54)px;height:(?:42|54)px/i);
  assert.match(detJs, /\.ops-do-summary-card\{padding:[68]px 1[24]px\}/i);
  assert.match(detJs, /\.ops-do-inline-qr-trigger\{[^}]*min-height:38px/i);
  assert.match(detJs, /\.ops-do-sched-footer-btn\{[^}]*min-height:34px/i);

  // Mount both views at 1366x768 and confirm all core action controls render
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

  const qHost = doc.createElement('div');
  doc.body.appendChild(qHost);
  const disposeQ = renderOpsQuickOrderView(qHost, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI], catalogHotels: [] },
    client: { listSuppliers: async () => ({ suppliers: [SUP_KOI] }) },
    onToast() {}
  }, {});
  try {
    await tick(20);
    assert.ok(qHost.querySelector('textarea[data-field="internalNote"]'));
    assert.ok(qHost.querySelector('[data-action="toggle-quick-inline-qr"]'));
    assert.ok(qHost.querySelector('button[data-action="save-and-email"]'));
  } finally {
    disposeQ();
    qHost.remove();
  }

  const dHost = doc.createElement('div');
  doc.body.appendChild(dHost);
  const detH = renderOpsDetailedOrderView(dHost, {
    doc,
    actor: { staffRole: 'sales', email: 'sales1@timestravel.vn', canCreateEditOrder: true },
    state: { suppliersCache: [SUP_KOI] },
    client: { listSuppliers: async () => ({ suppliers: [SUP_KOI] }) },
    onToast() {}
  }, {});
  try {
    await tick(20);
    assert.ok(dHost.querySelector('textarea[data-field="internalNote"]'));
    assert.ok(dHost.querySelector('[data-action="toggle-detailed-inline-qr"]'));
    assert.ok(dHost.querySelector('[data-action="toggle-payment-schedule-footer"]'));
    assert.ok(dHost.querySelector('button[data-action="save-order"]'));
  } finally {
    detH.destroy();
    dHost.remove();
  }
}));

// ============================================================================
// TC03: Hạng mục 3 — Sửa đơn Compact Desktop & Fix Long CTV Name Truncation
// ============================================================================
test('v6.11.65 [TC03] Sửa đơn Desktop compact vertical spacing, Col 2 minmax(230px, 1.95fr), pill wrapping & dynamic title on partnerInput/retailInput', withDom(1366, 768, async (win, doc) => {
  const wsCss = readRepo('assets/ops-workspace.css');
  const detailJs = readRepo('src/views/ops/OpsOrderDetailView.js');

  // Compact vertical rhythm assertions
  assert.match(wsCss, /\.ops-od-v32-header\.is-desktop-v64\s*\{[^}]*margin-bottom:\s*6px/i);
  assert.match(wsCss, /\.ops-od-v32-main-col,\s*:where\(#tt-ops-root\)\s+\.ops-od-m01-main-col\s*\{[^}]*gap:\s*6px/i);
  assert.match(wsCss, /\.ops-od-v32-subtotal-bar\s*\{[^}]*padding:\s*6px\s+12px/i);
  assert.match(wsCss, /\.ops-od-v59-fin-card\.is-desktop\s*\{[^}]*padding:\s*8px\s+14px/i);
  assert.match(wsCss, /\.ops-od-v59-fin-box\s*\{[^}]*min-height:\s*44px/i);
  assert.match(wsCss, /\.ops-od-v59-fin-act-btn\s*\{[^}]*min-height:\s*44px/i);
  assert.match(wsCss, /\.ops-od-v59-util-strip\.is-desktop\s*\{[^}]*padding:\s*6px\s+14px/i);
  assert.match(wsCss, /\.ops-od-v32-sticky-bar\s*\{[^}]*margin:\s*6px\s+0\s+0;[^}]*padding:\s*6px\s+14px/i);

  // Expanded Col 2 (minmax(230px, 1.95fr)) on BOTH workspace CSS and inline style
  const EXPECTED_COL2_RE = /\.ops-od-v62-cust-grid\.is-desktop\.is-has-assignee\s*\{[^}]*grid-template-columns:\s*minmax\(\d+px,\s*0\.72fr\)\s+minmax\(230px,\s*1\.95fr\)\s+minmax\(\d+px,\s*1\.1fr\)\s+minmax\(\d+px,\s*0\.78fr\)\s+minmax\(\d+px,\s*0\.95fr\)\s+minmax\(200px,\s*1\.3fr\)/i;
  assert.match(wsCss, EXPECTED_COL2_RE, 'assets/ops-workspace.css must expand Col 2 to minmax(230px, 1.95fr)');
  assert.match(detailJs, EXPECTED_COL2_RE, 'OpsOrderDetailView.js must expand Col 2 to minmax(230px, 1.95fr)');

  // Wrapping on readonly pill & select trigger span (no text-overflow: ellipsis)
  const pillMatch = /:where\(#tt-ops-root\)\s+\.ops-od-v59-cust-select-trigger\s*>\s*span\s*\{([^}]*)\}/i.exec(wsCss);
  assert.ok(pillMatch);
  assert.match(pillMatch[1], /white-space:\s*normal/i);
  assert.match(pillMatch[1], /overflow-wrap:\s*anywhere/i);
  assert.doesNotMatch(pillMatch[1], /text-overflow:\s*ellipsis/i);

  const readonlyPillMatch = /:where\(#tt-ops-root\)\s+\.ops-od-v59-cust-readonly-pill\s*\{([^}]*)\}/i.exec(wsCss);
  assert.ok(readonlyPillMatch);
  assert.match(readonlyPillMatch[1], /white-space:\s*normal/i);
  assert.match(readonlyPillMatch[1], /overflow-wrap:\s*anywhere/i);

  // Runtime check: dynamic title attribute on partnerInput & retailInput
  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);

  const longCtvName = 'Công ty TNHH Du lịch & Lữ hành Quốc tế Ánh Dương Miền Trung';
  const cleanup = renderOpsOrderDetailView(host, {
    doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, isFounderViewer: true, canCreateEditOrder: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: {
      async getOrderDetail() {
        return { ok: true, order: makeOrder({ ctvName: longCtvName, ctvProfileCode: 'C998877' }), items: makeItems(), uncAlerts: [] };
      },
      async listSuppliers() { return { ok: true, suppliers: [SUP_KOI] }; },
      async listCustomers() { return { ok: true, customers: [] }; },
      async searchCustomers() { return { ok: true, customers: [] }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK6501' });

  try {
    await tick(75);
    const partnerInp = host.querySelector('input[data-field="ctvName"]');
    assert.ok(partnerInp, 'partnerInput must render');
    assert.equal(partnerInp.value, `${longCtvName} (C998877)`);
    assert.equal(partnerInp.title, `${longCtvName} (C998877)`, 'partnerInput.title must mirror full CTV name + code');

    // Typing updates partnerInput.title dynamically
    partnerInp.value = 'CTV Hoàng Gia Travel Đà Nẵng Miền Trung';
    partnerInp.dispatchEvent(new win.Event('input', { bubbles: true }));
    assert.equal(partnerInp.title, 'CTV Hoàng Gia Travel Đà Nẵng Miền Trung');

    // Switch to Retail -> retailInput.title updates dynamically
    const typeSel = host.querySelector('select[data-field="customerType"]');
    typeSel.value = 'RETAIL';
    typeSel.dispatchEvent(new win.Event('change', { bubbles: true }));
    const retailInp = host.querySelector('input[data-field="retailCustomerName"]');
    retailInp.value = 'Nguyễn Thị Thanh Hương Khách VIP';
    retailInp.dispatchEvent(new win.Event('input', { bubbles: true }));
    assert.equal(retailInp.title, 'Nguyễn Thị Thanh Hương Khách VIP');
  } finally {
    cleanup();
    root.remove();
  }
}));

// ============================================================================
// TC04: Hạng mục 10a — VAT Doanh nghiệp -> Cá nhân resets all company fields
// ============================================================================
test('v6.11.65 [TC04] VAT toggle business -> individual wipes taxCode, companyName, companyAddress, mstLookupState=idle, mstLookupMessage & verifiedGdt=false', withDom(1366, 768, async (win, doc) => {
  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);

  const toasts = [];
  let submittedVatPayload = null;
  const cleanup = renderOpsOrderDetailView(host, {
    doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, isFounderViewer: true, canCreateEditOrder: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: {
      async getOrderDetail() {
        return { ok: true, order: makeOrder({ customerType: 'RETAIL', customerMode: 'RETAIL' }), items: makeItems(), uncAlerts: [] };
      },
      async listSuppliers() { return { ok: true, suppliers: [SUP_KOI] }; },
      async listCustomers() { return { ok: true, customers: [] }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; },
      async listInvoiceRequests() { return { ok: true, requests: [] }; },
      async lookupTaxCode(mst) {
        return {
          ok: true,
          found: true,
          verifiedGdt: true,
          taxCode: mst,
          companyName: 'CÔNG TY TNHH DU LỊCH ÁNH DƯƠNG',
          companyAddress: '123 Nguyễn Văn Linh, Đà Nẵng',
          verificationStatus: 'verified_gdt'
        };
      },
      async requestInvoice(p) {
        submittedVatPayload = p;
        return { ok: true, request: { ...p, status: 'pending' } };
      }
    },
    navigate: () => {},
    onToast: (msg, type) => toasts.push({ msg, type })
  }, { orderCode: 'TIMESBK6501' });

  try {
    await tick(75);
    // Open inline VAT panel
    host.querySelector('[data-action="request-vat"]').click();
    await tick(45);

    const taxInp = host.querySelector('[data-inline-vat-form="true"] [data-vat-field="taxCode"]');
    assert.ok(taxInp, 'Inline VAT form must open');
    taxInp.value = '0109069440';
    taxInp.dispatchEvent(new win.Event('input', { bubbles: true }));

    // Trigger MST lookup to populate companyName, companyAddress, mstLookupMessage & verifiedGdt
    host.querySelector('[data-action="lookup-inline-vat-mst"]').click();
    await tick(55);

    assert.equal(host.querySelector('[data-vat-field="companyName"]').value, 'CÔNG TY TNHH DU LỊCH ÁNH DƯƠNG');
    assert.equal(host.querySelector('[data-vat-field="companyAddress"]').value, '123 Nguyễn Văn Linh, Đà Nẵng');
    assert.ok(host.querySelector('[data-inline-vat-mst-status="found"]'), 'MST lookup status must show found');

    // Switch buyer type from Doanh nghiệp (business) -> Cá nhân (individual)
    const indivBtn = host.querySelector('[data-buyer-type="individual"]');
    assert.ok(indivBtn, 'Cá nhân toggle button must exist');
    indivBtn.click();
    await tick(35);

    assert.equal(host.querySelector('[data-vat-field="taxCode"]').value, '', 'taxCode must be cleared on business -> individual');
    assert.equal(host.querySelector('[data-vat-field="companyName"]').value, '', 'companyName must be cleared on business -> individual');
    assert.equal(host.querySelector('[data-vat-field="companyAddress"]').value, '', 'companyAddress must be cleared on business -> individual');
    assert.equal(host.querySelector('[data-inline-vat-mst-status]'), null, 'mstLookupMessage feedback must be cleared on business -> individual');

    // Attempting to submit now must warn missing Tên người mua (proving no stale company name left in state!)
    toasts.length = 0;
    const submitVatBtn = host.querySelector('[data-action="submit-inline-vat"]');
    assert.ok(submitVatBtn);
    submitVatBtn.click();
    await tick(35);
    assert.equal(submittedVatPayload, null, 'Submit must be blocked because old companyName was wiped');
    assert.ok(toasts.some((t) => t.msg.includes('Tên người mua')));
  } finally {
    cleanup();
    root.remove();
  }
}));

// ============================================================================
// TC05: Hạng mục 14 — UX "+ Tạo khách mới" across all 3 order views
// ============================================================================
test('v6.11.65 [TC05] + Tạo khách mới UX across Quick, Detailed & OrderDetail: 409 dup reuse, saving lock, auto Nguồn khách sync, non-5xx searchCustomers error shown', withDom(1366, 768, async (win, doc) => {
  const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
  const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');

  const existingDup = {
    customerId: 'cus_exist_409',
    profileCode: 'K4090',
    customerType: 'RETAIL',
    name: 'Trần Khách Cũ',
    defaultGuestRepName: 'Trần Khách Cũ',
    phone: '0909409409',
    customerSource: 'tiktok'
  };

  // --- Part A: Quick & Detailed modal (409 singular existingCustomer + saving lock + create success sync) ---
  for (const mode of ['quick', 'detailed']) {
    let createCalls = 0;
    let resolvePendingCreate = null;
    let nextBehavior = 'dup409';

    const client = {
      listSuppliers: async () => ({ suppliers: [SUP_KOI] }),
      listSupplierVouchers: async () => ({ vouchers: [] }),
      listSupplierProducts: async () => ({ products: [] }),
      searchCustomers: async () => ({ customers: [] }),
      createCustomer: async (payload) => {
        createCalls += 1;
        if (nextBehavior === 'dup409') {
          const e = new Error('Số điện thoại đã có trong danh sách của bạn.');
          e.status = 409;
          e.code = 'CUSTOMER_ALREADY_IN_YOUR_LIST';
          e.payload = { error: 'CUSTOMER_ALREADY_IN_YOUR_LIST', existingCustomer: existingDup };
          throw e;
        }
        return new Promise((resolve) => {
          resolvePendingCreate = () => resolve({
            ok: true,
            customer: {
              customerId: 'cus_new_65',
              profileCode: 'K6501',
              customerType: payload.customerType,
              name: payload.name,
              phone: payload.phone,
              customerSource: payload.customerSource
            }
          });
        });
      }
    };

    const host = doc.createElement('div');
    doc.body.appendChild(host);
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
      // 1) Open modal & trigger 409 CUSTOMER_ALREADY_IN_YOUR_LIST with singular existingCustomer
      const openBtn = mode === 'quick'
        ? host.querySelector('.ops-qv10-link-crimson')
        : host.querySelector('[data-action="quick-create-customer"]');
      openBtn.click();
      await tick(20);

      let modal = doc.querySelector('[data-create-customer-modal="true"]');
      assert.ok(modal, `${mode}: create customer modal must open`);
      modal.querySelector('[data-modal-field="name"]').value = 'Khách Trùng SĐT';
      modal.querySelector('[data-modal-field="phone"]').value = '0909409409';
      modal.querySelector('[data-modal-field="customerSource"]').value = 'fanpage';
      modal.querySelector('[data-action="submit-create-customer-modal"]').click();
      await tick(35);

      const useExistingBtn = modal.querySelector('[data-action="use-existing-modal-customer"]');
      assert.ok(useExistingBtn, `${mode}: 409 singular existingCustomer must show "Dùng hồ sơ này" button`);
      assert.equal(useExistingBtn.textContent.trim(), 'Dùng hồ sơ này');
      useExistingBtn.click();
      await tick(25);

      assert.equal(doc.querySelector('[data-create-customer-modal="true"]'), null, `${mode}: modal closes after choosing existing profile`);
      assert.equal(host.querySelector('input[data-field="retailCustomerName"]').value, 'Trần Khách Cũ (K4090)');
      assert.equal(host.querySelector('select[data-field="customerSource"]').value, 'tiktok', `${mode}: Nguồn khách auto-synced from reused profile`);

      // 2) Double-submit saving lock & create success auto-fills customer + Nguồn khách
      nextBehavior = 'pendingSuccess';
      createCalls = 0;
      openBtn.click();
      await tick(20);
      modal = doc.querySelector('[data-create-customer-modal="true"]');
      modal.querySelector('[data-modal-field="name"]').value = 'Lê Khách Mới';
      modal.querySelector('[data-modal-field="phone"]').value = '0912345678';
      modal.querySelector('[data-modal-field="customerSource"]').value = 'zalo_oa';
      const subBtn = modal.querySelector('[data-action="submit-create-customer-modal"]');
      subBtn.click();
      subBtn.click(); // rapid double-click
      await tick(20);
      assert.equal(createCalls, 1, `${mode}: saving lock must prevent duplicate API call on double-click`);
      assert.equal(subBtn.disabled, true);

      resolvePendingCreate();
      await tick(30);
      assert.equal(host.querySelector('input[data-field="retailCustomerName"]').value, 'Lê Khách Mới (K6501)');
      assert.equal(host.querySelector('select[data-field="customerSource"]').value, 'zalo_oa', `${mode}: Nguồn khách synced after creation`);
    } finally {
      dispose();
      host.remove();
    }
  }

  // --- Part B: OrderDetail (searchCustomers non-5xx error shown + 409 reuse + saving lock + create success) ---
  let detailSearchMode = 'forbidden403';
  let detailCreateCalls = 0;
  let detailResolveCreate = null;
  let detailCreateMode = 'dup409';

  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const hostD = doc.createElement('div');
  root.appendChild(hostD);
  doc.body.appendChild(root);

  const cleanupD = renderOpsOrderDetailView(hostD, {
    doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, isFounderViewer: true, canCreateEditOrder: true },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: {
      async getOrderDetail() {
        return { ok: true, order: makeOrder({ customerType: 'RETAIL', customerMode: 'RETAIL', customerSource: '' }), items: makeItems(), uncAlerts: [] };
      },
      async listSuppliers() { return { ok: true, suppliers: [SUP_KOI] }; },
      async listCustomers() { return { ok: true, customers: [] }; },
      async listOrderComments() { return { ok: true, comments: [], unreadCount: 0 }; },
      async listVouchers() { return { ok: true, vouchers: [] }; },
      async searchCustomers() {
        if (detailSearchMode === 'forbidden403') {
          const e = new Error('Tài khoản chưa được cấp quyền tra cứu CRM.');
          e.status = 403;
          throw e;
        }
        return { ok: true, customers: [] };
      },
      async createCustomer(payload) {
        detailCreateCalls += 1;
        if (detailCreateMode === 'dup409') {
          const e = new Error('SĐT trùng trong danh sách khách hàng.');
          e.status = 409;
          e.code = 'CUSTOMER_ALREADY_IN_YOUR_LIST';
          e.payload = { error: 'CUSTOMER_ALREADY_IN_YOUR_LIST', existingCustomers: [existingDup] };
          throw e;
        }
        return new Promise((resolve) => {
          detailResolveCreate = () => resolve({
            ok: true,
            customer: {
              customerId: 'cus_od_new_65',
              profileCode: 'K6599',
              customerType: payload.customerType,
              name: payload.name,
              phone: payload.phone,
              customerSource: payload.customerSource
            }
          });
        });
      }
    },
    navigate: () => {},
    onToast: () => {}
  }, { orderCode: 'TIMESBK6501' });

  try {
    await tick(75);
    // 1) searchCustomers 403 (non-network/non-5xx) shows clear error reason, never dies silently
    hostD.querySelector('[data-action="open-create-customer-modal"]').click();
    await tick(25);
    let form = doc.querySelector('[data-create-customer-form="true"]');
    assert.ok(form);
    form.querySelector('[data-cc-field="name"]').value = 'Phạm Test Lỗi';
    form.querySelector('[data-cc-field="phone"]').value = '0909111222';
    form.querySelector('[data-cc-field="customerSource"]').value = 'fanpage';
    form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await tick(35);

    const errBox = form.querySelector('[data-cc-error-box="true"]');
    assert.equal(errBox.hidden, false, 'OrderDetail must display clear error when searchCustomers throws non-5xx error');
    assert.ok(errBox.textContent.includes('Tài khoản chưa được cấp quyền tra cứu CRM.'));
    assert.equal(detailCreateCalls, 0, 'Must not proceed to createCustomer on 403 search error');

    // 2) 409 CUSTOMER_ALREADY_IN_YOUR_LIST with existingCustomers shows "Dùng hồ sơ này"
    detailSearchMode = 'empty';
    detailCreateMode = 'dup409';
    form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await tick(40);
    const useBtnD = form.querySelector('[data-action="use-existing-duplicate-customer"]');
    assert.ok(useBtnD, 'OrderDetail 409 must show reuse button');
    assert.equal(useBtnD.textContent.trim(), 'Dùng hồ sơ này');
    useBtnD.click();
    await tick(35);
    assert.equal(hostD.querySelector('select[data-field="customerSource"]').value, 'tiktok');

    // 3) Double-submit lock + success selects created customer & fills Nguồn khách
    detailCreateMode = 'pendingSuccess';
    detailCreateCalls = 0;
    hostD.querySelector('[data-action="open-create-customer-modal"]').click();
    await tick(25);
    form = doc.querySelector('[data-create-customer-form="true"]');
    form.querySelector('[data-cc-field="name"]').value = 'Đặng Khách Mới';
    form.querySelector('[data-cc-field="phone"]').value = '0988777666';
    form.querySelector('[data-cc-field="customerSource"]').value = 'personal';
    form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
    await tick(30);
    assert.equal(detailCreateCalls, 1, 'OrderDetail modal saving lock must block double submit');
    detailResolveCreate();
    await tick(45);
    assert.equal(hostD.querySelector('input[data-field="retailCustomerName"]').value, 'Đặng Khách Mới (K6599)');
    assert.equal(hostD.querySelector('select[data-field="customerSource"]').value, 'personal');
  } finally {
    cleanupD();
    root.remove();
  }
}));

// ============================================================================
// TC06: Strict Hygiene Gate (0 Unicode Emoji, 0 External CDN)
// ============================================================================
test('v6.11.65 [TC06] Strict Hygiene Gate: ZERO Unicode Emoji & ZERO external CDN across all 7 owned files', () => {
  const owned = [
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsDetailedOrderView.js',
    'src/views/ops/OpsOrderDetailView.js',
    'src/views/ops/OpsOrderDetailInlineEditor.js',
    'assets/ops-quick-v9.css',
    'assets/ops-workspace.css',
    'tests/v61165_t35_order_compact_crm_ui.test.cjs'
  ];
  for (const rel of owned) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
