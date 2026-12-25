'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const ROOT = path.resolve(__dirname, '..');
const { Window } = loadHappyDom();

const SAMPLE_BA_NA_CLEAN = Object.freeze({
  id: 'lt-53e9fce8a4ed',
  kind: 'landtour',
  title: 'ĐN – BÀ NÀ HILLS',
  destination: 'Đà Nẵng',
  departure: '08:00 – 16:30',
  validPeriod: '20/09/2026 – 31/12/2026',
  validFrom: '2026-09-20',
  validTo: '2026-12-31',
  coverUrl: 'https://ctv.timestravel.vn/api/media-img?k=landtour-covers%2Fbana.webp',
  scheduleImageUrl: 'assets/landtour-itineraries/dn-ba-na-hills.webp',
  shortDesc: 'Cầu Vàng, Làng Pháp và Fantasy Park trọn ngày.',
  prices: [
    { label: 'Khách Việt Nam (Có Buffet)', retailPrice: 1320000, agencyPrice: 1270000, unit: 'khách' },
    { label: 'Khách Việt Nam (Không Buffet)', retailPrice: 1020000, agencyPrice: 970000, unit: 'khách' },
    { label: 'Khách Quốc tế (Có Buffet)', retailPrice: 1420000, agencyPrice: 1370000, unit: 'khách' },
    { label: 'Khách Quốc tế (Không Buffet)', retailPrice: 1120000, agencyPrice: 1070000, unit: 'khách' },
    { label: 'Em bé dưới 1m', retailPrice: 0, agencyPrice: 0, unit: 'khách' }
  ],
  includes: 'Xe đưa đón trung tâm Đà Nẵng, HDV, vé cáp treo.',
  active: true
});

const SAMPLE_BA_NA_GARBLED = Object.freeze({
  id: 'lt-53e9fce8a4ed',
  kind: 'landtour',
  title: 'ĐN – BÀ NÀ Khách Việt Nam Khách Quốc tế Trẻ em Việt Nam Trẻ em Quốc tế',
  destination: 'Đà Nẵng',
  validPeriod: 'Cập nhật từ Google Sheet',
  driveUrl: 'https://drive.google.com/file/d/sampleBanaDoc/view',
  itineraryImages: ['https://ctv.timestravel.vn/api/media-img?k=landtours%2Fbana-extra.webp'],
  prices: [
    { label: 'Người lớn', retailPrice: 1320000, agencyPrice: 1270000, unit: 'khách' }
  ],
  updatedAt: '2026-12-25T10:00:00.000Z',
  active: true
});

const SAMPLE_OTHER_TOUR = Object.freeze({
  id: 'lt-cu-lao-cham',
  kind: 'landtour',
  title: 'ĐN – CÙ LAO CHÀM',
  destination: 'Đà Nẵng',
  validPeriod: '01/01/2026 – 31/12/2026',
  prices: [{ label: 'Người lớn', retailPrice: 600000, agencyPrice: 540000, unit: 'khách' }],
  active: true
});

function mountDom(url = 'https://ctv.timestravel.vn/#hub') {
  const win = new Window({ url, width: 1280, height: 860 });
  win.innerWidth = 1280;
  win.innerHeight = 860;
  const keys = [
    'window', 'document', 'navigator', 'HTMLElement', 'Node',
    'Event', 'CustomEvent', 'KeyboardEvent', 'localStorage',
    'sessionStorage', 'requestAnimationFrame'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  setG('window', win);
  setG('document', win.document);
  setG('navigator', win.navigator);
  setG('HTMLElement', win.HTMLElement);
  setG('Node', win.Node);
  setG('Event', win.Event);
  setG('CustomEvent', win.CustomEvent);
  setG('KeyboardEvent', win.KeyboardEvent);
  setG('localStorage', win.localStorage);
  setG('sessionStorage', win.sessionStorage);
  setG('requestAnimationFrame', (cb) => setTimeout(cb, 0));
  return {
    win,
    doc: win.document,
    cleanup: () => {
      for (const [k, d] of prev.entries()) {
        if (d) Object.defineProperty(globalThis, k, d);
        else delete globalThis[k];
      }
      try { win.close(); } catch (_) {}
    }
  };
}

function makeFsDocJson(obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (typeof v === 'string') fields[k] = { stringValue: v };
    else if (typeof v === 'boolean') fields[k] = { booleanValue: v };
    else if (typeof v === 'number') fields[k] = Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  return { name: 'projects/timestravelctv/databases/(default)/documents/mock', fields };
}

test('v6.9.3 [1/6] T23-M12: Ba Na +0d & +200k adds markup ONLY to retailPrice, keeps agencyPrice unchanged & Em be stays Lien he across BenchmarkHub & buildLandtourPostText', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await import(repoFileUrl('src', 'views', 'BenchmarkHub.js'));
  const { buildLandtourPostText } = await import(repoFileUrl('src', 'views', 'LandtourEditor.js'));

  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  const baNa = structuredClone(SAMPLE_BA_NA_CLEAN);
  const hub = createBenchmarkHub(host, {
    user: { uid: 'ctv1', email: 'ctv@example.com', role: 'ctv' },
    canWriteContent: () => false,
    onCopy: () => {},
    onAskSales: () => {}
  });
  hub.setData({
    hotels: [],
    siteContent: {
      design: { heroEnabled: false },
      deals: [],
      inventory: [],
      landtours: [baNa],
      tickets: [],
      incentives: {}
    }
  });
  hub.openLandtour('lt-53e9fce8a4ed');

  // Verify markup bar label renamed to 'Cộng lãi / khách lẻ:'
  const markupLbl = host.querySelector('.tt-lt-article .tt-markup-lbl');
  assert.ok(markupLbl, 'Landtour detail must render markup bar label');
  assert.match(markupLbl.textContent, /Cộng lãi \/ khách lẻ/i);

  // Verify +0d table values
  const readPriceRows = () => [...host.querySelectorAll('.tt-lt-price-table tbody tr')].map((tr) => ({
    label: tr.querySelector('th')?.textContent || '',
    retail: tr.querySelector('.tt-lt-retail-cell')?.textContent || '',
    agency: tr.querySelector('.tt-lt-agency-cell')?.textContent || ''
  }));

  const rows0 = readPriceRows();
  assert.equal(rows0.length, 5);
  assert.match(rows0[0].retail, /^1\.320\.000\s*[₫đ]$/);
  assert.match(rows0[0].agency, /^1\.270\.000\s*[₫đ]$/);
  assert.equal(rows0[4].retail, 'Liên hệ');
  assert.equal(rows0[4].agency, 'Liên hệ');

  // Verify post text at +0d
  const post0 = buildLandtourPostText(baNa, 0);
  assert.match(post0, /Hiệu lực áp dụng: 20\/09\/2026 – 31\/12\/2026/);
  assert.match(post0, /Khách Việt Nam \(Có Buffet\): 1\.320\.000\s*[₫đ]\/khách/);
  assert.match(post0, /Em bé dưới 1m: Liên hệ/);
  assert.doesNotMatch(post0, /1\.270\.000/, 'Post text must never leak agencyPrice');

  // Apply +200.000d markup via CurrencyMarkupInput input box
  const markupInput = host.querySelector('.tt-lt-article .tt-markup-custom');
  assert.ok(markupInput, 'Markup input must be present');
  markupInput.value = '200000';
  markupInput.dispatchEvent(new dom.win.Event('input', { bubbles: true }));
  markupInput.dispatchEvent(new dom.win.Event('change', { bubbles: true }));

  const rows200 = readPriceRows();
  assert.match(rows200[0].retail, /^1\.520\.000\s*[₫đ]$/, 'Retail must increase from 1.320.000d to 1.520.000d');
  assert.match(rows200[0].agency, /^1\.270\.000\s*[₫đ]$/, 'Agency/CTV price must stay 1.270.000d');
  assert.match(rows200[1].retail, /^1\.220\.000\s*[₫đ]$/);
  assert.match(rows200[1].agency, /^970\.000\s*[₫đ]$/);
  assert.match(rows200[2].retail, /^1\.620\.000\s*[₫đ]$/);
  assert.match(rows200[2].agency, /^1\.370\.000\s*[₫đ]$/);
  assert.match(rows200[3].retail, /^1\.320\.000\s*[₫đ]$/);
  assert.match(rows200[3].agency, /^1\.070\.000\s*[₫đ]$/);
  assert.equal(rows200[4].retail, 'Liên hệ', 'Em be with retailPrice=0 must stay Lien he, never 200.000d');
  assert.equal(rows200[4].agency, 'Liên hệ');

  // Verify buildLandtourPostText at +200k matches web retail column 100%
  const post200 = buildLandtourPostText(baNa, 200000);
  assert.match(post200, /Khách Việt Nam \(Có Buffet\): 1\.520\.000\s*[₫đ]\/khách/);
  assert.match(post200, /Khách Quốc tế \(Có Buffet\): 1\.620\.000\s*[₫đ]\/khách/);
  assert.match(post200, /Em bé dưới 1m: Liên hệ/);
  assert.doesNotMatch(post200, /1\.270\.000|1\.470\.000|200\.000/, 'Must not leak agencyPrice, agency+markup, or raw markup');

  // Verify missing/placeholder validPeriod displays 'Đang cập nhật'
  const postMissingPeriod = buildLandtourPostText({ ...baNa, validPeriod: 'Cập nhật từ Google Sheet', validFrom: '', validTo: '' }, 0);
  assert.match(postMissingPeriod, /Hiệu lực áp dụng: Đang cập nhật/);
});

test('v6.9.3 [2/6] T23-M12: QuotePdfBuilder reads sellingPrice/retailWithMarkup (0 em-dash, 0 fake lineTotal, 0 agencyPrice/markup leak) & shows validPeriod', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { buildGenericServiceQuotePdfDocument } = await import(repoFileUrl('src', 'views', 'QuotePdfBuilder.js'));

  const pdfNode = buildGenericServiceQuotePdfDocument({
    kind: 'landtour',
    title: 'ĐN – BÀ NÀ HILLS',
    subtitle: 'Đà Nẵng · 08:00 – 16:30',
    destination: 'Đà Nẵng',
    validPeriod: '20/09/2026 – 31/12/2026',
    rows: [
      { label: 'Khách Việt Nam (Có Buffet)', sellingPrice: 1520000, agencyPrice: 1270000, markup: 200000, unit: 'khách' },
      { label: 'Khách Việt Nam (Không Buffet)', retailWithMarkup: 1220000, agencyPrice: 970000, unit: 'khách' },
      { label: 'Khách Quốc tế (Có Buffet)', price: 1620000, unit: 'khách' },
      { label: 'Khách Quốc tế (Không Buffet)', unitPrice: 1320000, unit: 'khách' },
      { label: 'Em bé dưới 1m', sellingPrice: 0, agencyPrice: 0, unit: 'khách' }
    ],
    notes: ['Xe đưa đón trung tâm Đà Nẵng.'],
    createdAt: new Date('2026-12-20T09:00:00+07:00'),
    doc: dom.doc
  });

  const text = pdfNode.textContent || '';
  assert.match(text, /HIỆU LỰC ÁP DỤNG/);
  assert.match(text, /20\/09\/2026 – 31\/12\/2026/);
  assert.match(text, /1\.520\.000đ/);
  assert.match(text, /1\.220\.000đ/);
  assert.match(text, /1\.620\.000đ/);
  assert.match(text, /1\.320\.000đ/);
  assert.match(text, /Liên hệ/);

  // Must NOT leak agencyPrice or markup
  assert.doesNotMatch(text, /1\.270\.000|970\.000|200\.000/, 'PDF must never leak agencyPrice or markup');

  // Unit-rate table without selected guest count: 3 columns, NO THÀNH TIỀN column, NO em-dash in cells
  const headers = [...pdfNode.querySelectorAll('.tt-pdf-cost-table thead th')].map((th) => th.textContent.trim());
  assert.deepEqual(headers, ['ĐỐI TƯỢNG / HẠNG MỤC', 'ĐƠN VỊ', 'ĐƠN GIÁ']);
  assert.equal(headers.includes('THÀNH TIỀN'), false, 'Must not fabricate fake THÀNH TIỀN when pax count not chosen');

  const bodyCells = [...pdfNode.querySelectorAll('.tt-pdf-cost-table tbody td')].map((td) => td.textContent.trim());
  assert.equal(bodyCells.includes('—'), false, 'Price cells must never display em-dash');

  // Missing validPeriod falls back to 'Đang cập nhật'
  const pdfMissingPeriod = buildGenericServiceQuotePdfDocument({
    kind: 'landtour',
    title: 'ĐN – CÙ LAO CHÀM',
    destination: 'Đà Nẵng',
    rows: [{ label: 'Người lớn', sellingPrice: 650000, unit: 'khách' }],
    notes: [],
    doc: dom.doc
  });
  assert.match(pdfMissingPeriod.textContent || '', /Đang cập nhật/);
});

test('v6.9.3 [3/6] T23-M12 + [12.1]: Expired Landtour locks order button, keeps details & Ask Sales for new price; validPeriod editor RBAC & confirmation modal', async (t) => {
  const dom = mountDom();
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await import(repoFileUrl('src', 'views', 'BenchmarkHub.js'));

  const expiredTour = {
    ...structuredClone(SAMPLE_BA_NA_CLEAN),
    id: 'lt-expired-1',
    validPeriod: '01/01/2025 – 31/12/2025',
    validFrom: '2025-01-01',
    validTo: '2025-12-31'
  };

  // 1) Sales user: cannot see Sửa hiệu lực, expired tour locks cart button, keeps Ask Sales new price clickable
  let askedSales = null;
  const hostSales = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostSales);
  const hubSales = createBenchmarkHub(hostSales, {
    user: { uid: 's1', email: 'sales06@timestravel.vn', staffRole: 'sales' },
    canWriteContent: () => false,
    openBookingModal: (payload) => { askedSales = payload; },
    onAskSales: (info) => { askedSales = info; }
  });
  hubSales.setData({
    hotels: [],
    siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [expiredTour], tickets: [], incentives: {} }
  });
  hubSales.openLandtour('lt-expired-1');

  assert.equal(hostSales.querySelector('[data-tt-edit-valid-period="1"]'), null, 'Sales must NOT see Sửa hiệu lực button');
  assert.ok(hostSales.querySelector('[data-tt-landtour-expired-badge="1"]'), 'Expired badge must be shown');
  assert.match(hostSales.querySelector('[data-tt-landtour-expired-alert="1"]')?.textContent || '', /Hết hiệu lực/);

  const lockedCartBtn = hostSales.querySelector('[data-tt-add-to-cart="landtour"]');
  assert.ok(lockedCartBtn);
  assert.equal(lockedCartBtn.disabled, true, 'Old-price checkout/cart button must be locked when expired');
  assert.equal(lockedCartBtn.getAttribute('data-tt-expired-locked'), '1');

  const askNewPriceBtn = hostSales.querySelector('[data-tt-ask-sales-new-price="1"]');
  assert.ok(askNewPriceBtn, 'Ask Sales for new price button must remain available');
  assert.equal(askNewPriceBtn.disabled, false);
  assert.match(askNewPriceBtn.textContent, /Hỏi Sales kiểm tra giá mới/);
  askNewPriceBtn.click();
  assert.ok(askedSales !== null, 'Clicking Ask Sales new price must open inquiry modal');
  assert.match(String(askedSales.extraBody || ''), /hết hạn|kiểm tra giá mới/i);

  // 2) Founder sees Sửa hiệu lực, opens modal, requires confirmation step before invoking writeback
  const writebackPayloads = [];
  const hostFounder = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostFounder);
  const founderTour = structuredClone(expiredTour);
  const hubFounder = createBenchmarkHub(hostFounder, {
    user: { uid: 'f1', email: 'book.timestravel@gmail.com', staffRole: 'super_admin', isSuperAdmin: true },
    canWriteContent: () => true,
    onUpdateLandtourValidPeriod: async (payload) => {
      writebackPayloads.push(payload);
      return {
        ok: true,
        ...payload,
        validPeriodUpdatedBy: 'book.timestravel@gmail.com',
        validPeriodUpdatedAt: '2026-12-25T16:00:00.000Z',
        sheetSyncStatus: 'synced'
      };
    }
  });
  hubFounder.setData({
    hotels: [],
    siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [founderTour], tickets: [], incentives: {} }
  });
  hubFounder.openLandtour('lt-expired-1');

  const editBtn = hostFounder.querySelector('[data-tt-edit-valid-period="1"]');
  assert.ok(editBtn, 'Founder must see Sửa hiệu lực button');
  editBtn.click();

  const modal = dom.doc.querySelector('[data-tt-valid-period-modal="1"]');
  assert.ok(modal, 'Clicking Sửa hiệu lực must open date range modal');
  const fromIn = modal.querySelector('[data-tt-valid-from-input="1"]');
  const toIn = modal.querySelector('[data-tt-valid-to-input="1"]');
  fromIn.value = '2027-01-01';
  toIn.value = '2027-12-31';
  fromIn.dispatchEvent(new dom.win.Event('input', { bubbles: true }));
  toIn.dispatchEvent(new dom.win.Event('input', { bubbles: true }));

  // Step 1: click 'Tiếp tục xác nhận' -> must show confirm box & NOT save yet
  modal.querySelector('[data-tt-valid-next-btn="1"]').click();
  assert.equal(modal.querySelector('[data-tt-valid-confirm-box="1"]').hidden, false);
  assert.equal(writebackPayloads.length, 0, 'Must require explicit confirmation before saving');

  // Step 2: click 'Xác nhận lưu' -> saves and clears expired warning
  await modal.querySelector('[data-tt-valid-confirm-save="1"]').onclick();
  assert.equal(writebackPayloads.length, 1);
  assert.equal(writebackPayloads[0].tourId, 'lt-expired-1');
  assert.equal(writebackPayloads[0].validFrom, '2027-01-01');
  assert.equal(writebackPayloads[0].validTo, '2027-12-31');
  assert.equal(writebackPayloads[0].validPeriod, '01/01/2027 – 31/12/2027');
  assert.match(hostFounder.querySelector('[data-tt-landtour-valid-text="1"]')?.textContent || '', /01\/01\/2027 – 31\/12\/2027/);
  assert.equal(hostFounder.querySelector('[data-tt-landtour-expired-badge="1"]'), null, 'Updated future validPeriod must clear expired state');

  // 3) Pilot Persona hides edit button even for Founder account
  dom.win.sessionStorage.setItem('tt_ops_pilot_persona', 'sales');
  hubFounder.openLandtour('lt-expired-1');
  assert.equal(hostFounder.querySelector('[data-tt-edit-valid-period="1"]'), null, 'Pilot persona must hide Sửa hiệu lực');
  dom.win.sessionStorage.removeItem('tt_ops_pilot_persona');
});

test('v6.9.3 [4/6] T23-M12 API: update_landtour_valid_period allows Founder/Product, blocks Sales 403, patches only Col F + P:Q in Sheet, and marks pending_retry on 429/5xx', async () => {
  const wbMod = await import(repoFileUrl('functions', 'api', 'catalog-writeback.js'));

  const baseEnv = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    TT_ALLOW_MEDIA_NO_SA_TEST: '1',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com'
  };

  const makeReq = (bodyObj, extraHeaders = {}) => new Request('https://ctv.timestravel.vn/api/catalog-writeback', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer hdr.pay.sig',
      ...extraHeaders
    },
    body: JSON.stringify(bodyObj)
  });

  // 1) Sales -> 403
  const salesRes = await wbMod.onRequestPost({
    request: makeReq({ action: 'update_landtour_valid_period', tourId: 'lt-53e9fce8a4ed', validFrom: '2027-01-01', validTo: '2027-12-31' }),
    env: baseEnv,
    saToken: 'mock-fs-tok',
    sheetsToken: 'mock-sh-tok',
    verifyFn: async () => ({ uid: 's1', email: 'sales06@timestravel.vn' }),
    loadAdminFn: async () => ({ active: true, staffRole: 'sales', permissions: { manage_requests: true } })
  });
  assert.equal(salesRes.status, 403, 'Sales must be blocked 403 from editing validPeriod');

  // 2) Product staff WITHOUT write_content or inventory_flights -> 403
  const prodNoPermRes = await wbMod.onRequestPost({
    request: makeReq({ action: 'update_landtour_valid_period', tourId: 'lt-53e9fce8a4ed', validFrom: '2027-01-01', validTo: '2027-12-31' }),
    env: baseEnv,
    saToken: 'mock-fs-tok',
    sheetsToken: 'mock-sh-tok',
    verifyFn: async () => ({ uid: 'p0', email: 'designer@timestravel.vn' }),
    loadAdminFn: async () => ({ active: true, staffRole: 'product_staff', permissions: { design_media: true, write_content: false, inventory_flights: false } })
  });
  assert.equal(prodNoPermRes.status, 403);

  // 3) Product staff WITH inventory_flights -> 200 OK, synced, partial update ONLY Col F + Col P:Q
  const kvWrites = [];
  const sheetBatchBodies = [];
  let savedLandtoursJson = '';
  const mockFetcherOk = async (url, opts = {}) => {
    const u = String(url);
    const m = String(opts.method || 'GET').toUpperCase();
    if (u.includes('/portal_public/landtours_index') && m === 'GET') {
      return new Response(JSON.stringify(makeFsDocJson({
        json: JSON.stringify([SAMPLE_BA_NA_GARBLED, SAMPLE_BA_NA_CLEAN, SAMPLE_OTHER_TOUR])
      })), { status: 200 });
    }
    if (u.includes('/portal_public/landtours_index') && m === 'PATCH') {
      const parsed = JSON.parse(opts.body);
      savedLandtoursJson = parsed.fields.json.stringValue;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com') && u.includes('fields=sheets.properties.title')) {
      return new Response(JSON.stringify({ sheets: [{ properties: { title: '_WEB_LANDTOUR_SYNC' } }] }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com') && u.includes('/values/') && m === 'GET') {
      return new Response(JSON.stringify({ values: [['ID'], ['lt-cu-lao-cham'], ['lt-53e9fce8a4ed']] }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com') && u.includes('values:batchUpdate') && m === 'POST') {
      sheetBatchBodies.push(JSON.parse(opts.body));
      return new Response(JSON.stringify({ totalUpdatedCells: 3 }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const prodOkRes = await wbMod.onRequestPost({
    request: makeReq({
      action: 'update_landtour_valid_period',
      tourId: 'lt-53e9fce8a4ed',
      validFrom: '2027-01-01',
      validTo: '2027-06-30'
    }),
    env: { ...baseEnv, TT_SEC_KV: { async put(k, v) { kvWrites.push({ k, v }); } } },
    saToken: 'mock-fs-tok',
    sheetsToken: 'mock-sh-tok',
    fetcher: mockFetcherOk,
    verifyFn: async () => ({ uid: 'p1', email: 'sales12@timestravel.vn' }),
    loadAdminFn: async () => ({ active: true, staffRole: 'product_staff', permissions: { inventory_flights: true } })
  });
  assert.equal(prodOkRes.status, 200);
  const prodBody = await prodOkRes.json();
  assert.equal(prodBody.ok, true);
  assert.equal(prodBody.validPeriod, '01/01/2027 – 30/06/2027');
  assert.equal(prodBody.validFrom, '2027-01-01');
  assert.equal(prodBody.validTo, '2027-06-30');
  assert.equal(prodBody.validPeriodUpdatedBy, 'sales12@timestravel.vn');
  assert.ok(prodBody.validPeriodUpdatedAt);
  assert.equal(prodBody.sheetSyncStatus, 'synced');
  assert.ok(kvWrites.some((x) => x.k === 'catalog_edge_epoch:v1'));

  // Verify ONLY row 3 Col F and Col P:Q were written to Sheet (never prices Col I or row 2!)
  assert.equal(sheetBatchBodies.length, 1);
  const ranges = sheetBatchBodies[0].data.map((d) => d.range);
  assert.deepEqual(ranges, ["'_WEB_LANDTOUR_SYNC'!F3", "'_WEB_LANDTOUR_SYNC'!P3:Q3"]);
  assert.equal(sheetBatchBodies[0].data[0].values[0][0], '01/01/2027 – 30/06/2027');

  // Verify saved Firestore JSON is deduplicated and preserves clean ĐN – BÀ NÀ HILLS + all 5 price rows
  const savedList = JSON.parse(savedLandtoursJson);
  assert.equal(savedList.length, 2);
  const savedBaNa = savedList.find((x) => x.id === 'lt-53e9fce8a4ed');
  assert.equal(savedBaNa.title, 'ĐN – BÀ NÀ HILLS');
  assert.equal(savedBaNa.prices.length, 5);
  assert.equal(savedBaNa.sheetSyncStatus, 'synced');
  assert.equal(savedBaNa.validPeriodUpdatedBy, 'sales12@timestravel.vn');

  // 4) Google Sheets 429 error -> Firestore still saves 200 OK with sheetSyncStatus: 'pending_retry'
  let savedPendingJson = '';
  const mockFetcher429 = async (url, opts = {}) => {
    const u = String(url);
    const m = String(opts.method || 'GET').toUpperCase();
    if (u.includes('/portal_public/landtours_index') && m === 'GET') {
      return new Response(JSON.stringify(makeFsDocJson({ json: JSON.stringify([SAMPLE_BA_NA_CLEAN]) })), { status: 200 });
    }
    if (u.includes('/portal_public/landtours_index') && m === 'PATCH') {
      savedPendingJson = JSON.parse(opts.body).fields.json.stringValue;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com') && u.includes('fields=sheets.properties.title')) {
      return new Response(JSON.stringify({ sheets: [{ properties: { title: '_WEB_LANDTOUR_SYNC' } }] }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com') && u.includes('/values/') && m === 'GET') {
      return new Response(JSON.stringify({ values: [['ID'], ['lt-53e9fce8a4ed']] }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com') && u.includes('values:batchUpdate')) {
      return new Response(JSON.stringify({ error: { code: 429, message: 'Quota exceeded' } }), { status: 429 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const retryRes = await wbMod.onRequestPost({
    request: makeReq({
      action: 'update_landtour_valid_period',
      tourId: 'lt-53e9fce8a4ed',
      validFrom: '2027-02-01',
      validTo: '2027-08-31'
    }),
    env: baseEnv,
    saToken: 'mock-fs-tok',
    sheetsToken: 'mock-sh-tok',
    fetcher: mockFetcher429,
    verifyFn: async () => ({ uid: 'f1', email: 'book.timestravel@gmail.com', isSuperAdmin: true })
  });
  assert.equal(retryRes.status, 200);
  const retryBody = await retryRes.json();
  assert.equal(retryBody.ok, true);
  assert.equal(retryBody.sheetSyncStatus, 'pending_retry');
  assert.equal(JSON.parse(savedPendingJson)[0].sheetSyncStatus, 'pending_retry');
});

test('v6.9.3 [5/6] T23-M18 + [18.1]: Consistent dedupeLandtoursById across FirestoreCatalog/catalog-edge/catalog-writeback + Founder-only dedupe_landtours_safe with backup snapshot', async () => {
  const fcMod = await import(repoFileUrl('src', 'FirestoreCatalog.js'));
  const edgeMod = await import(repoFileUrl('functions', 'api', 'catalog-edge.js'));
  const wbMod = await import(repoFileUrl('functions', 'api', 'catalog-writeback.js'));

  const dupOrderA = [structuredClone(SAMPLE_BA_NA_GARBLED), structuredClone(SAMPLE_BA_NA_CLEAN), structuredClone(SAMPLE_OTHER_TOUR)];
  const dupOrderB = [structuredClone(SAMPLE_BA_NA_CLEAN), structuredClone(SAMPLE_BA_NA_GARBLED), structuredClone(SAMPLE_OTHER_TOUR)];

  for (const [label, fn] of [
    ['FirestoreCatalog', fcMod.dedupeLandtoursById],
    ['catalog-edge', edgeMod.dedupeLandtoursById],
    ['catalog-writeback', wbMod.dedupeLandtoursById]
  ]) {
    for (const input of [dupOrderA, dupOrderB]) {
      const out = fn(input);
      assert.equal(out.length, 2, `${label} must deduplicate to 2 tours`);
      const baNa = out.find((x) => x.id === 'lt-53e9fce8a4ed');
      assert.ok(baNa, `${label} must NEVER delete lt-53e9fce8a4ed entirely`);
      assert.equal(baNa.title, 'ĐN – BÀ NÀ HILLS', `${label} must keep clean title over garbled duplicate`);
      assert.equal(baNa.prices.length, 5, `${label} must keep all 5 price groups`);
      assert.equal(baNa.driveUrl, SAMPLE_BA_NA_GARBLED.driveUrl, `${label} must preserve missing driveUrl from sibling`);
      assert.ok(Array.isArray(baNa.itineraryImages) && baNa.itineraryImages.length === 1, `${label} must preserve itineraryImages`);
    }
  }

  // Verify catalog-edge GET ?type=public_bundle deduplicates landtours_index at Edge layer too
  edgeMod.clearCatalogEdgeCacheForTest();
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  });
  const edgeRes = await edgeMod.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=public_bundle'),
    env: {
      FIREBASE_PROJECT_ID: 'timestravelctv',
      FB_SA_CLIENT_EMAIL: 'edge-dedupe-test@timestravelctv.iam.gserviceaccount.com',
      FB_SA_PRIVATE_KEY: privateKey
    },
    fetcher: async (url) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'mock-edge-sa-tok', expires_in: 3600 }), { status: 200 });
      }
      if (u.includes('/portal_public/landtours_index')) {
        return new Response(JSON.stringify(makeFsDocJson({ json: JSON.stringify(dupOrderA) })), { status: 200 });
      }
      return new Response(JSON.stringify(makeFsDocJson({ json: '[]' })), { status: 200 });
    }
  });
  assert.equal(edgeRes.status, 200);
  const edgeJson = await edgeRes.json();
  assert.equal(edgeJson.ok, true);
  assert.equal(edgeJson.landtours.length, 2, 'Edge public_bundle must return deduplicated landtours');
  assert.equal(edgeJson.landtours.find((x) => x.id === 'lt-53e9fce8a4ed')?.title, 'ĐN – BÀ NÀ HILLS');
  edgeMod.clearCatalogEdgeCacheForTest();

  // Test dedupe_landtours_safe RBAC (non-Founder -> 403)
  const baseEnv = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    TT_ALLOW_MEDIA_NO_SA_TEST: '1',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com'
  };
  const prodDeny = await wbMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/catalog-writeback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer a.b.c' },
      body: JSON.stringify({ action: 'dedupe_landtours_safe' })
    }),
    env: baseEnv,
    saToken: 'mock-fs-tok',
    verifyFn: async () => ({ uid: 'p1', email: 'sales12@timestravel.vn' }),
    loadAdminFn: async () => ({ active: true, staffRole: 'product_staff', permissions: { write_content: true } })
  });
  assert.equal(prodDeny.status, 403, 'dedupe_landtours_safe must be Founder-only');

  // Test dedupe_landtours_safe Founder execution: writes backup to ops_test_cleanup_backups BEFORE writing landtours_index
  const writeSequence = [];
  const mockFetcherDedupe = async (url, opts = {}) => {
    const u = String(url);
    const m = String(opts.method || 'GET').toUpperCase();
    if (u.includes('/portal_public/landtours_index') && m === 'GET') {
      return new Response(JSON.stringify(makeFsDocJson({ json: JSON.stringify(dupOrderA) })), { status: 200 });
    }
    if (u.includes('/ops_test_cleanup_backups/') && m === 'PATCH') {
      writeSequence.push({ target: 'backup', url: u, body: JSON.parse(opts.body) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (u.includes('/portal_public/landtours_index') && m === 'PATCH') {
      writeSequence.push({ target: 'landtours_index', url: u, body: JSON.parse(opts.body) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const founderRes = await wbMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/catalog-writeback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer a.b.c' },
      body: JSON.stringify({ action: 'dedupe_landtours_safe' })
    }),
    env: baseEnv,
    saToken: 'mock-fs-tok',
    fetcher: mockFetcherDedupe,
    verifyFn: async () => ({ uid: 'f1', email: 'book.timestravel@gmail.com', isSuperAdmin: true })
  });
  assert.equal(founderRes.status, 200);
  const founderBody = await founderRes.json();
  assert.equal(founderBody.ok, true);
  assert.equal(founderBody.backupCollection, 'ops_test_cleanup_backups');
  assert.match(founderBody.backupSha256, /^[a-f0-9]{64}$/);
  assert.equal(founderBody.beforeCount, 3);
  assert.equal(founderBody.afterCount, 2);
  assert.equal(founderBody.removedCount, 1);
  assert.deepEqual(founderBody.duplicateIds, ['lt-53e9fce8a4ed']);

  // Verify strict order: backup snapshot FIRST, then landtours_index
  assert.equal(writeSequence.length, 2);
  assert.equal(writeSequence[0].target, 'backup');
  assert.equal(writeSequence[1].target, 'landtours_index');
  const backupSnapshot = JSON.parse(writeSequence[0].body.fields.snapshotJson.stringValue);
  assert.equal(backupSnapshot.length, 3, 'Backup snapshot must contain full original 3-item array');
  const writtenClean = JSON.parse(writeSequence[1].body.fields.json.stringValue);
  assert.equal(writtenClean.length, 2);
  assert.equal(writtenClean.find((x) => x.id === 'lt-53e9fce8a4ed')?.title, 'ĐN – BÀ NÀ HILLS');

  // Fail-closed test: backup failure MUST abort and NEVER write landtours_index
  let indexTouchedOnBackupFail = false;
  const failBackupRes = await wbMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/catalog-writeback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer a.b.c' },
      body: JSON.stringify({ action: 'dedupe_landtours_safe' })
    }),
    env: baseEnv,
    saToken: 'mock-fs-tok',
    fetcher: async (url, opts = {}) => {
      const u = String(url);
      const m = String(opts.method || 'GET').toUpperCase();
      if (u.includes('/portal_public/landtours_index') && m === 'GET') {
        return new Response(JSON.stringify(makeFsDocJson({ json: JSON.stringify(dupOrderA) })), { status: 200 });
      }
      if (u.includes('/ops_test_cleanup_backups/') && m === 'PATCH') {
        return new Response(JSON.stringify({ error: 'BACKUP_ERROR' }), { status: 500 });
      }
      if (u.includes('/portal_public/landtours_index') && m === 'PATCH') {
        indexTouchedOnBackupFail = true;
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
    verifyFn: async () => ({ uid: 'f1', email: 'book.timestravel@gmail.com', isSuperAdmin: true })
  });
  assert.equal(failBackupRes.status, 502);
  assert.equal(indexTouchedOnBackupFail, false, 'Backup failure must abort before modifying landtours_index');
});

test('v6.9.3 [6/6] Static policy: Zero Unicode Emoji & Zero external CDN across all worker owned files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;
  const ownedFiles = [
    ['src', 'views', 'LandtourEditor.js'],
    ['functions', 'api', 'catalog-edge.js'],
    ['functions', 'api', 'catalog-writeback.js'],
    ['tests', 'v693_landtour_markup_dedupe.test.cjs']
  ];
  for (const parts of ownedFiles) {
    const src = fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
    assert.equal(emojiRx.test(src), false, `Found disallowed Unicode Emoji in ${parts.join('/')}`);
    assert.equal(cdnRx.test(src), false, `Found disallowed external CDN in ${parts.join('/')}`);
  }
});
