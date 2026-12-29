'use strict';

/**
 * v6.11.51 (Thẻ 33 — Đợt 2/2, M02 — Chốt [2.1] & [2.2] Chọn B)
 * Desktop Supplier Directory 7-Column Fixed Table + 8 Short Service Labels + Overflow '⋯' Popover
 *  1. Desktop table (.tt-sup-dir-table-wrap > table.tt-sup-dir-table) uses table-layout: fixed + <colgroup>
 *     with exact 7 column percentages: 8% / 28.5% / 8% / 14% / 20% / 10% / 11.5% (= 100%)
 *  2. Loại DV column maps all 8 short labels (Khách sạn, Vé vui chơi, Vé MB, Xe, Tour, Nhà hàng, Du thuyền, Thanh toán)
 *     while filter dropdown, DB payload & Mobile (.tt-sup-cards) preserve 100% original full labels
 *  3. Email column inserts <wbr> after '@' for clean break + Bảng giá column stacks vertically
 *  4. Thao tác column keeps 'Theo dõi số đêm' prominent + groups 'Xác minh / Bỏ xác minh' & 'Sửa' inside '⋯' popover
 *     (outside-click & Escape close, single open menu at a time, last-row .is-dropup anti-clip, strict RBAC)
 *  5. Mobile (.tt-sup-cards) untouched 100%, 0 Unicode Emoji, 0 External CDN, 0 hardcoded staff IDs
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
const STAFF_ID_RE = /\bNV0(?:0[1-9]|1[0-9]|2[0-9])\b/;

function withDom(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    const keys = [
      'window', 'document', 'Event', 'Node', 'HTMLElement',
      'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'
    ];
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

function makeAll8ServiceSuppliers() {
  return [
    {
      supplierCode: 'KS0001',
      shortSupplierCode: 'KS0001',
      facilityId: 'fac-ks-1',
      name: 'SUN TROPICAL VILLAGE 5*',
      serviceType: 'hotel',
      location: 'Phú Quốc',
      bookingEmail: 'reservations.phuquoc@newworldhotels.com',
      bookingCcEmails: ['sales.pq@newworldhotels.com'],
      emailVerified: false,
      priceSheetStatus: 'HAS_PRICE_SHEET',
      priceSheetUrl: 'https://sheets.timestravel.vn/ks0001'
    },
    {
      supplierCode: 'VE001',
      shortSupplierCode: 'VE001',
      facilityId: 'fac-ve-1',
      name: 'SUN WORLD BÀ NÀ HILLS',
      serviceType: 'ticket',
      location: 'Đà Nẵng',
      bookingEmail: 'booking@banahills.vn',
      emailVerified: true,
      priceSheetStatus: 'HAS_PRICE_SHEET',
      priceSheetUrl: 'https://sheets.timestravel.vn/ve001'
    },
    {
      supplierCode: 'VMB01',
      shortSupplierCode: 'VMB01',
      facilityId: 'fac-vmb-1',
      name: 'ĐẠI LÝ VÉ MÁY BAY TIMES',
      serviceType: 'flight',
      location: 'Hà Nội',
      bookingEmail: 'ticket@airline-partner.vn',
      emailVerified: true,
      priceSheetStatus: 'NO_PRICE_NEEDED',
      noPriceNeeded: true
    },
    {
      supplierCode: 'XE01',
      shortSupplierCode: 'XE01',
      facilityId: 'fac-xe-1',
      name: 'NHÀ XE LIMOUSINE MIỀN TRUNG',
      serviceType: 'car',
      location: 'Đà Nẵng',
      bookingEmail: 'ops@xemientrung.vn',
      emailVerified: false,
      priceSheetStatus: 'NOT_PRICED_YET'
    },
    {
      supplierCode: 'TOUR001',
      shortSupplierCode: 'TOUR001',
      facilityId: 'fac-tour-1',
      name: 'LANDTOUR ĐÀ NẴNG - HUẾ',
      serviceType: 'landtour',
      location: 'Huế',
      bookingEmail: 'landtour@centralvn.vn',
      emailVerified: true,
      priceSheetStatus: 'HAS_PRICE_SHEET',
      priceSheetUrl: 'https://sheets.timestravel.vn/tour001'
    },
    {
      supplierCode: 'NH01',
      shortSupplierCode: 'NH01',
      facilityId: 'fac-nh-1',
      name: 'NHÀ HÀNG HẢI SẢN BÉ MẶN',
      serviceType: 'restaurant',
      location: 'Đà Nẵng',
      bookingEmail: 'booking@beman.vn',
      emailVerified: false,
      priceSheetStatus: 'NO_PRICE_NEEDED',
      noPriceNeeded: true
    },
    {
      supplierCode: 'DT01',
      shortSupplierCode: 'DT01',
      facilityId: 'fac-dt-1',
      name: 'DU THUYỀN AMBASSADOR HẠ LONG',
      serviceType: 'cruise',
      location: 'Quảng Ninh',
      bookingEmail: 'rsvn@ambassadorcruise.vn',
      emailVerified: true,
      priceSheetStatus: 'HAS_PRICE_SHEET',
      priceSheetUrl: 'https://sheets.timestravel.vn/dt01'
    },
    {
      supplierCode: 'TT01',
      shortSupplierCode: 'TT01',
      facilityId: 'fac-tt-1',
      name: 'ĐỐI TÁC THANH TOÁN TINGEE',
      serviceType: 'payment_partner',
      location: 'TP. Hồ Chí Minh',
      bookingEmail: '',
      emailVerified: false,
      priceSheetStatus: 'NO_PRICE_NEEDED',
      noPriceNeeded: true
    }
  ];
}

function makeMockClient(suppliers, calls = []) {
  return {
    async listSuppliers() {
      return {
        ok: true,
        suppliers,
        ambiguousSyncQueue: [],
        totalFacilities: suppliers.length,
        codedCount: suppliers.length,
        missingBookingEmailCount: suppliers.filter((s) => !s.bookingEmail).length
      };
    },
    async updateSupplier(code, patch) {
      calls.push({ fn: 'updateSupplier', code, patch });
      const target = suppliers.find((s) => s.supplierCode === code);
      if (target && patch && typeof patch === 'object') {
        Object.assign(target, patch);
      }
      return { ok: true, supplier: target || { supplierCode: code, ...patch } };
    },
    async getSupplierCommitBoard(code) {
      calls.push({ fn: 'getSupplierCommitBoard', code });
      return {
        ok: true,
        supplierCode: code,
        contract: { hasCommitContract: false, lockBatches: [] },
        reconciliation: { actualSoldNights: 0 },
        nightTrackingOrders: []
      };
    }
  };
}

test('v6.11.51 [1/5] Desktop 7-col fixed table (.tt-sup-dir-table) + <colgroup> exact widths (8/28.5/8/14/20/10/11.5%) + CSS contract', withDom(1366, 768, async (win, doc) => {
  const { renderOpsSuppliersView, SUPPLIER_DESKTOP_COL_WIDTHS } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const suppliers = makeAll8ServiceSuppliers();
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { isSuperAdmin: true, staffRole: 'super_admin' },
    client: makeMockClient(suppliers),
    onToast() {}
  });

  // Table wrapper & class contract
  const wrap = host.querySelector('.tt-sup-table-wrap.tt-sup-dir-table-wrap');
  assert.ok(wrap, 'Must render .tt-sup-table-wrap.tt-sup-dir-table-wrap');
  const table = wrap.querySelector('table.tt-ol-table.tt-sup-dir-table');
  assert.ok(table, 'Must render table.tt-ol-table.tt-sup-dir-table');

  // Exact <colgroup> 7 columns summing to 100%
  const cols = Array.from(table.querySelectorAll('colgroup col'));
  assert.equal(cols.length, 7, 'Must render exactly 7 <col> entries');
  const widths = cols.map((c) => c.style.width);
  assert.deepEqual(widths, ['8%', '28.5%', '8%', '14%', '20%', '10%', '11.5%']);
  const totalPct = widths.reduce((sum, w) => sum + parseFloat(w), 0);
  assert.equal(totalPct, 100, '7 column widths must sum strictly to 100%');
  assert.equal(SUPPLIER_DESKTOP_COL_WIDTHS.length, 7);

  // Exact 7 headers matching IMG_04
  const headers = Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent.trim());
  assert.deepEqual(headers, [
    'Mã NCC',
    'Tên cơ sở / NCC',
    'Loại DV',
    'Bảng giá',
    'Email nhận booking',
    'Trạng thái',
    'Thao tác'
  ]);

  // Verify CSS contract in assets/ops-list-suppliers.css
  const css = readRepo('assets/ops-list-suppliers.css');
  assert.match(css, /\.tt-sup-dir-table\s*\{[\s\S]*table-layout:\s*fixed;/);
  assert.match(css, /\.tt-sup-dir-table-wrap\s*\{[\s\S]*overflow:\s*visible;/);
  assert.match(css, /\.tt-sup-dir-table\s+\.tt-price-cell\s*\{[\s\S]*flex-direction:\s*column;/);
  assert.match(css, /\.tt-sup-dir-table\s+\.tt-sup-dir-email\s*\{[\s\S]*overflow-wrap:\s*anywhere;/);
  assert.match(css, /\.tt-sup-action-menu\.is-dropup\s*\{[\s\S]*bottom:\s*calc\(100%\s*\+\s*4px\)/);
  assert.match(css, /@media\s*\(min-width:\s*960px\)\s+and\s+\(max-width:\s*1365px\)/);

  handle.destroy();
}));

test('v6.11.51 [2/5] Loại DV maps all 8 short labels on Desktop while Filter dropdown & Mobile (.tt-sup-cards) preserve original full labels', withDom(1280, 800, async (win, doc) => {
  const {
    renderOpsSuppliersView,
    SUPPLIER_DESKTOP_SERVICE_SHORT_LABELS,
    getSupplierDesktopServiceShortLabel
  } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  // Pure mapper contract for all 8 required short labels + raw Vietnamese strings
  const expectedMap = [
    ['hotel', 'Khách sạn'],
    ['ticket', 'Vé vui chơi'],
    ['flight', 'Vé MB'],
    ['car', 'Xe'],
    ['landtour', 'Tour'],
    ['restaurant', 'Nhà hàng'],
    ['cruise', 'Du thuyền'],
    ['payment_partner', 'Thanh toán']
  ];
  for (const [key, shortLabel] of expectedMap) {
    assert.equal(SUPPLIER_DESKTOP_SERVICE_SHORT_LABELS[key], shortLabel);
    assert.equal(getSupplierDesktopServiceShortLabel(key), shortLabel);
  }
  assert.equal(getSupplierDesktopServiceShortLabel('Khách sạn / Resort / Villa (KS)'), 'Khách sạn');
  assert.equal(getSupplierDesktopServiceShortLabel('Vé tham quan'), 'Vé vui chơi');
  assert.equal(getSupplierDesktopServiceShortLabel('Vé máy bay'), 'Vé MB');
  assert.equal(getSupplierDesktopServiceShortLabel('Hãng xe'), 'Xe');
  assert.equal(getSupplierDesktopServiceShortLabel('Tour / Landtour'), 'Tour');
  assert.equal(getSupplierDesktopServiceShortLabel('Đối tác thanh toán'), 'Thanh toán');

  const suppliers = makeAll8ServiceSuppliers();
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { isSuperAdmin: true, staffRole: 'super_admin' },
    client: makeMockClient(suppliers),
    onToast() {}
  });

  // Desktop rows show exact 8 short labels + full label preserved in title attribute
  const codeToShort = {
    KS0001: ['Khách sạn', 'Khách sạn / Resort / Villa (KS)'],
    VE001: ['Vé vui chơi', 'Vé tham quan (VE)'],
    VMB01: ['Vé MB', 'Vé máy bay (VMB)'],
    XE01: ['Xe', 'Hãng xe (XE)'],
    TOUR001: ['Tour', 'Tour / Landtour (TOUR)'],
    NH01: ['Nhà hàng', 'Nhà hàng (NH)'],
    DT01: ['Du thuyền', 'Du thuyền (DT)'],
    TT01: ['Thanh toán', 'Đối tác thanh toán (TT)']
  };
  for (const [code, [shortLbl, fullLbl]] of Object.entries(codeToShort)) {
    const row = host.querySelector(`.tt-sup-dir-table tbody tr[data-short-code="${code}"]`);
    assert.ok(row, `Missing Desktop row for ${code}`);
    const svcCell = row.querySelector('.tt-sup-dir-svc-label');
    assert.equal(svcCell.textContent.trim(), shortLbl, `Desktop row ${code} must show short label "${shortLbl}"`);
    assert.equal(svcCell.getAttribute('title'), fullLbl, `Desktop row ${code} title must keep full label "${fullLbl}"`);
  }

  // Filter dropdown MUST still keep original full labels (untouched DB/filter contract)
  const filterPanel = host.querySelector('[data-sup-filter-panel="1"]');
  const filterOptionTexts = Array.from(filterPanel.querySelectorAll('option')).map((o) => o.textContent.trim());
  assert.ok(filterOptionTexts.includes('Khách sạn / Resort / Villa (KS)'), 'Filter must keep full hotel label');
  assert.ok(filterOptionTexts.includes('Vé tham quan (VE)'), 'Filter must keep full ticket label');
  assert.ok(filterOptionTexts.includes('Vé máy bay (VMB)'), 'Filter must keep full flight label');
  assert.ok(filterOptionTexts.includes('Hãng xe (XE)'), 'Filter must keep full car label');
  assert.ok(filterOptionTexts.includes('Tour / Landtour (TOUR)'), 'Filter must keep full landtour label');
  assert.ok(filterOptionTexts.includes('Đối tác thanh toán (TT)'), 'Filter must keep full payment_partner label');

  // Mobile cards (.tt-sup-cards) MUST remain 100% untouched (full labels, Số đêm & Commit, Sửa, 0 '⋯' menu)
  const mobileHotelCard = host.querySelector('.tt-sup-cards .tt-sup-card[data-short-code="KS0001"]');
  assert.ok(mobileHotelCard);
  assert.equal(
    mobileHotelCard.querySelector('.tt-sup-svc-pill').textContent.trim(),
    'Khách sạn / Resort / Villa (KS)',
    'Mobile card must preserve original full service label'
  );
  assert.equal(
    mobileHotelCard.querySelector('[data-sup-action="row-more-menu"]'),
    null,
    'Mobile card must NOT inject Desktop ⋯ popover menu'
  );
  assert.ok(mobileHotelCard.textContent.includes('Số đêm & Commit'), 'Mobile card keeps original primary button');
  assert.ok(mobileHotelCard.querySelector('[data-sup-action="edit"]'), 'Mobile card keeps original inline Sửa button');

  handle.destroy();
}));

test('v6.11.51 [3/5] Email column inserts <wbr> cleanly after @ (preserves textContent) & Bảng giá keeps badge/link/toggle intact', withDom(1920, 1080, async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const suppliers = makeAll8ServiceSuppliers();
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { isSuperAdmin: true, staffRole: 'super_admin' },
    client: makeMockClient(suppliers),
    onToast() {}
  });

  const row = host.querySelector('.tt-sup-dir-table tbody tr[data-short-code="KS0001"]');
  assert.ok(row);

  // Email <wbr> right after '@' while preserving exact textContent
  const emailDiv = row.querySelector('.tt-sup-td-email .tt-sup-dir-email');
  assert.ok(emailDiv);
  const wbr = emailDiv.querySelector('wbr');
  assert.ok(wbr, 'Email cell must insert <wbr> right after @ for clean wrapping');
  assert.equal(wbr.previousSibling.textContent, 'reservations.phuquoc@');
  assert.equal(wbr.nextSibling.textContent, 'newworldhotels.com +1 CC');
  assert.equal(emailDiv.textContent, 'reservations.phuquoc@newworldhotels.com +1 CC');

  // Price cell keeps all 3 elements inside .tt-price-cell
  const priceTd = row.querySelector('.tt-sup-td-price');
  assert.ok(priceTd.querySelector('.tt-price-cell'));
  assert.equal(priceTd.querySelector('[data-price-sheet-status]').getAttribute('data-price-sheet-status'), 'HAS_PRICE_SHEET');
  assert.equal(priceTd.querySelector('[data-price-sheet-link="true"]').getAttribute('href'), 'https://sheets.timestravel.vn/ks0001');
  assert.ok(priceTd.querySelector('[data-action="toggle-no-price-needed"]'));

  handle.destroy();
}));

test('v6.11.51 [4/5] Thao tác (Chốt [2.2] Chọn B): Theo dõi số đêm + ⋯ popover (Xác minh/Sửa, outside click, Esc, last-row dropup & RBAC)', withDom(1366, 768, async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  // Part A: Founder (canCreateSupplier = true)
  const calls = [];
  const suppliers = makeAll8ServiceSuppliers();
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { isSuperAdmin: true, staffRole: 'super_admin' },
    client: makeMockClient(suppliers, calls),
    onToast() {}
  });

  const ksRow = host.querySelector('.tt-sup-dir-table tbody tr[data-short-code="KS0001"]');
  const veRow = host.querySelector('.tt-sup-dir-table tbody tr[data-short-code="VE001"]');
  const ttRow = host.querySelector('.tt-sup-dir-table tbody tr[data-short-code="TT01"]'); // last row (sorted by code: DT01..XE01 -> wait check actual last row!)
  const allRows = Array.from(host.querySelectorAll('.tt-sup-dir-table tbody tr'));
  const lastRow = allRows[allRows.length - 1];
  const firstRow = allRows[0];

  // Primary button reads full 'Theo dõi số đêm' for hotel and 'Chi tiết' for non-hotel
  const ksDetailBtn = ksRow.querySelector('.tt-sup-dir-detail-btn');
  assert.equal(ksDetailBtn.textContent.trim(), 'Theo dõi số đêm');
  assert.equal(veRow.querySelector('.tt-sup-dir-detail-btn').textContent.trim(), 'Chi tiết');

  // Popover menu is closed by default; Xác minh and Sửa live inside menu (NOT inline outside)
  const ksMoreBtn = ksRow.querySelector('[data-sup-action="row-more-menu"]');
  const ksMenu = ksRow.querySelector('.tt-sup-action-menu');
  assert.ok(ksMoreBtn && ksMenu);
  assert.equal(ksMoreBtn.textContent.trim(), '\u22EF');
  assert.equal(ksMenu.hidden, true);
  assert.equal(ksMoreBtn.getAttribute('aria-expanded'), 'false');
  assert.ok(ksMenu.querySelector('[data-sup-action="toggle-verify"]').textContent.trim() === 'Xác minh');
  assert.ok(ksMenu.querySelector('[data-sup-action="edit"]').textContent.trim() === 'Sửa');
  // Non-email supplier TT01 has ONLY 'Sửa' inside ⋯ menu (no Xác minh button)
  const ttMenu = ttRow.querySelector('.tt-sup-action-menu');
  assert.equal(ttMenu.querySelector('[data-sup-action="toggle-verify"]'), null);
  assert.ok(ttMenu.querySelector('[data-sup-action="edit"]'));

  // Last row menu carries .is-dropup so it is never clipped at bottom edge; first row does not
  assert.equal(lastRow.querySelector('.tt-sup-action-menu').classList.contains('is-dropup'), true, 'Last row popover must drop upward');
  assert.equal(firstRow.querySelector('.tt-sup-action-menu').classList.contains('is-dropup'), false, 'First row popover drops downward');

  // Click ⋯ opens KS0001 menu; clicking VE001 ⋯ automatically closes KS0001 menu
  ksMoreBtn.click();
  assert.equal(ksMenu.hidden, false);
  assert.equal(ksMoreBtn.getAttribute('aria-expanded'), 'true');
  assert.equal(ksRow.classList.contains('has-open-menu'), true);

  const veMoreBtn = veRow.querySelector('[data-sup-action="row-more-menu"]');
  const veMenu = veRow.querySelector('.tt-sup-action-menu');
  veMoreBtn.click();
  assert.equal(ksMenu.hidden, true, 'Opening another row menu must close the previous one');
  assert.equal(veMenu.hidden, false);
  assert.equal(veMenu.querySelector('[data-sup-action="toggle-verify"]').textContent.trim(), 'Bỏ xác minh');

  // Pressing Escape closes active menu
  doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(veMenu.hidden, true, 'Escape must close active ⋯ menu');
  assert.equal(veMoreBtn.getAttribute('aria-expanded'), 'false');

  // Re-open and click outside -> closes active menu
  ksMoreBtn.click();
  assert.equal(ksMenu.hidden, false);
  doc.body.click();
  assert.equal(ksMenu.hidden, true, 'Clicking outside must close active ⋯ menu');

  // Clicking Xác minh inside ⋯ triggers updateSupplier(KS0001, { emailVerified: true })
  ksMoreBtn.click();
  ksMenu.querySelector('[data-sup-action="toggle-verify"]').click();
  await tick(35);
  assert.ok(
    calls.some((c) => c.fn === 'updateSupplier' && c.code === 'KS0001' && c.patch.emailVerified === true),
    'Clicking Xác minh in ⋯ menu must call updateSupplier with emailVerified=true'
  );

  // Clicking Sửa inside ⋯ opens Edit modal
  const ksRowAfterReload = host.querySelector('.tt-sup-dir-table tbody tr[data-short-code="KS0001"]');
  ksRowAfterReload.querySelector('[data-sup-action="row-more-menu"]').click();
  ksRowAfterReload.querySelector('[data-sup-action="edit"]').click();
  await tick(20);
  const editModal = doc.querySelector('.tt-ol-modal-backdrop');
  assert.ok(editModal && editModal.textContent.includes('KS0001'), 'Clicking Sửa in ⋯ must open supplier edit modal');
  doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await tick(15);

  // Clicking Theo dõi số đêm opens Detail V2 modal for KS0001
  host.querySelector('.tt-sup-dir-table tbody tr[data-short-code="KS0001"] .tt-sup-dir-detail-btn').click();
  await tick(35);
  assert.ok(doc.querySelector('[data-sup-detail-modal-v2="true"]'), 'Clicking Theo dõi số đêm must open detail modal');

  handle.destroy();

  // Part B: Restricted RBAC roles (Sales, Manager, Accountant, RO Persona) -> NO ⋯ / Xác minh / Sửa, keeps Theo dõi số đêm
  const restrictedActors = [
    { label: 'Sales', actor: { staffRole: 'sales', isSales: true } },
    { label: 'Manager', actor: { staffRole: 'manager', isManager: true } },
    { label: 'Accountant', actor: { staffRole: 'accountant', isAccountant: true } },
    { label: 'RO Founder Persona', actor: { isSuperAdmin: true, isPilotPersonaReadOnly: true, pilotPersonaActive: 'founder' } }
  ];
  for (const { label, actor } of restrictedActors) {
    const rHost = doc.createElement('div');
    doc.body.appendChild(rHost);
    const rHandle = await renderOpsSuppliersView(rHost, {
      doc,
      actor,
      client: makeMockClient(makeAll8ServiceSuppliers()),
      onToast() {}
    });
    const rRow = rHost.querySelector('.tt-sup-dir-table tbody tr[data-short-code="KS0001"]');
    assert.ok(rRow, `${label}: must render Desktop row`);
    assert.equal(rRow.querySelector('.tt-sup-dir-detail-btn').textContent.trim(), 'Theo dõi số đêm');
    assert.equal(rRow.querySelector('[data-sup-action="row-more-menu"]'), null, `${label}: must NOT render ⋯ button`);
    assert.equal(rRow.querySelector('[data-sup-action="toggle-verify"]'), null, `${label}: must NOT render Xác minh`);
    assert.equal(rRow.querySelector('[data-sup-action="edit"]'), null, `${label}: must NOT render Sửa`);
    rHandle.destroy();
  }
}));

test('v6.11.51 [5/5] Hygiene: Zero Unicode Emoji, Zero External CDN, Zero hardcoded staff IDs in owned files', () => {
  for (const rel of [
    'src/views/ops/OpsSuppliersView.js',
    'assets/ops-list-suppliers.css',
    'tests/v61151_t33_b2_suppliers.test.cjs'
  ]) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
  const testSrc = readRepo('tests/v61151_t33_b2_suppliers.test.cjs');
  assert.equal(STAFF_ID_RE.test(testSrc), false, 'Test file must contain 0 hardcoded staff IDs');
});
