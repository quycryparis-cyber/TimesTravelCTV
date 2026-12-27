'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const { Window } = __pHappyDom();

function mountDom(url = 'https://ctv.timestravel.vn/#hub', width = 1280) {
  const win = new Window({ url, width, height: 900 });
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'CustomEvent', 'requestAnimationFrame'];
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
  setG('requestAnimationFrame', (cb) => setTimeout(cb, 0));
  const cleanup = () => {
    for (const [k, d] of prev.entries()) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
    try { win.close(); } catch (_) {}
  };
  return { win, doc: win.document, cleanup };
}

function makeFsField(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(makeFsField) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) fields[k] = makeFsField(v);
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function makeFsDoc(name, obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) fields[k] = makeFsField(v);
  return { name, fields };
}

async function makeSignedEdgeCookie(env, payload) {
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const secret = env.SESSION_HMAC_SECRET || env.FB_SA_PRIVATE_KEY;
  const nowSec = Math.floor(Date.now() / 1000);
  const token = await edgeAuth.signHmacToken({ epoch: 1, iat: nowSec, exp: nowSec + 3600, ...payload }, secret);
  return `${edgeAuth.SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
}

test('v6.8.28 W1B [1/6]: catalog-edge type=allotment_v2 enforces >0 filter for CTV (including date range) while preserving full inventory for Staff', async () => {
  const crypto = require('node:crypto');
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    CTV_VAULT_KEY: 'vault-v6828',
    SESSION_HMAC_SECRET: 'test-edge-secret-v6828-32bytes-min!!',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };

  const catalogEdge = await import(__pUrl('functions', 'api', 'catalog-edge.js'));
  catalogEdge.clearCatalogEdgeCacheForTest();

  const visDocs = [
    makeFsDoc('projects/timestravelctv/databases/(default)/documents/portal_allotment_visibility/f_mixed', { fundId: 'f_mixed', ctvVisible: true, ctvNote: 'Mở bán' }),
    makeFsDoc('projects/timestravelctv/databases/(default)/documents/portal_allotment_visibility/f_zero', { fundId: 'f_zero', ctvVisible: true, ctvNote: '' }),
    makeFsDoc('projects/timestravelctv/databases/(default)/documents/portal_allotment_visibility/f_hidden', { fundId: 'f_hidden', ctvVisible: false })
  ];
  const rawFundList = [
    {
      fundId: 'f_mixed',
      hotelId: 'mnn',
      hotelName: 'Marriott Non Nước 5*',
      roomTypes: ['Deluxe Ocean', 'Pool Villa'],
      nights: [
        { date: '2027-06-10', roomType: 'Deluxe Ocean', available: 3, status: 'AVAILABLE', ctvPriceVnd: 3400000 },
        { date: '2027-06-11', roomType: 'Deluxe Ocean', available: 2, status: 'AVAILABLE', ctvPriceVnd: 3400000 },
        { date: '2027-06-10', roomType: 'Pool Villa', available: 0, status: 'SOLD_OUT', ctvPriceVnd: 9200000 },
        { date: '2027-06-12', roomType: 'Deluxe Ocean', available: null, status: 'NEED_SALES_CHECK', ctvPriceVnd: null }
      ]
    },
    {
      fundId: 'f_zero',
      hotelId: 'empty_ks',
      hotelName: 'Khách Sạn Đã Hết Quỹ',
      roomTypes: ['Superior'],
      nights: [
        { date: '2027-06-10', roomType: 'Superior', available: 0, status: 'SOLD_OUT', ctvPriceVnd: 1800000 }
      ]
    },
    {
      fundId: 'f_hidden',
      hotelId: 'secret_ks',
      hotelName: 'Quỹ Nội Bộ Chưa Mở',
      internalNote: 'Chi noi bo thay',
      nights: [
        { date: '2027-06-10', roomType: 'Suite', available: 5, status: 'AVAILABLE', ctvPriceVnd: 4500000 }
      ]
    }
  ];

  let fsCalls = 0;
  const mockFetcher = async (url) => {
    const s = String(url);
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (s.includes('portal_public/allotment_sync_status')) {
      fsCalls += 1;
      return new Response(JSON.stringify(makeFsDoc('sync', { ok: true, lastSuccessAt: '2027-06-01T08:00:00Z', fundCount: 3 })), { status: 200 });
    }
    if (s.includes('portal_allotment_visibility')) {
      fsCalls += 1;
      return new Response(JSON.stringify({ documents: visDocs }), { status: 200 });
    }
    if (s.includes('portal_allotment_ctv') || s.includes('portal_allotment_staff')) {
      fsCalls += 1;
      const docs = rawFundList.map((f) => makeFsDoc(`col/${f.fundId}`, { fundId: f.fundId, json: JSON.stringify(f), internalNote: f.internalNote || '' }));
      return new Response(JSON.stringify({ documents: docs }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const ctvCookie = await makeSignedEdgeCookie(env, { uid: 'ctv-1', group: 'ctv' });
  const staffCookie = await makeSignedEdgeCookie(env, { uid: 'sales-1', group: 'sales' });

  // 1. CTV base fetch: removes f_zero (0 rooms), f_hidden (unpublished), Pool Villa (0 rooms);
  //    keeps verified AVAILABLE nights directSellable=true AND marks NEED_SALES_CHECK night inquiryOnly=true (The 28 #7)
  const ctvResp = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=allotment_v2', { headers: { Cookie: ctvCookie } }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(ctvResp.status, 200);
  const ctvJson = await ctvResp.json();
  assert.equal(ctvJson.roleScope, 'ctv');
  assert.equal(ctvJson.funds.length, 1, 'CTV must hide 0-room and unpublished funds');
  assert.equal(ctvJson.funds[0].fundId, 'f_mixed');
  assert.equal(ctvJson.funds[0].occasionLabel, 'Khác', 'Unlabeled fund must map to Khác (NEVER Ngày thường)');
  assert.deepEqual(ctvJson.funds[0].roomTypes, ['Deluxe Ocean']);
  assert.equal(ctvJson.funds[0].nights.length, 3);
  const directNights = ctvJson.funds[0].nights.filter((n) => n.directSellable === true);
  const inquiryNights = ctvJson.funds[0].nights.filter((n) => n.inquiryOnly === true);
  assert.equal(directNights.length, 2);
  assert.ok(directNights.every((n) => n.status === 'AVAILABLE' && n.available > 0));
  assert.equal(inquiryNights.length, 1);
  assert.equal(inquiryNights[0].date, '2027-06-12');
  assert.equal(inquiryNights[0].status, 'NEED_SALES_CHECK');

  // 2. CTV stay-range query with roomsNeeded=3 (2027-06-11 only has 2 rooms -> filtered out with 0 extra Firestore reads!)
  const beforeRangeCalls = fsCalls;
  const ctvRangeResp = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=allotment_v2&checkIn=2027-06-10&checkOut=2027-06-12&roomsNeeded=3', { headers: { Cookie: ctvCookie } }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(fsCalls, beforeRangeCalls, 'Range filter on CTV allotment must reuse cache with 0 extra subrequests');
  const ctvRangeJson = await ctvRangeResp.json();
  assert.equal(ctvRangeJson.funds.length, 0, 'Insufficient rooms (2 < 3) on night 2 must exclude fund for CTV');

  // 3. Staff receives FULL inventory (all 3 funds including SOLD_OUT & hidden)
  const staffResp = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=allotment_v2', { headers: { Cookie: staffCookie } }),
    env,
    fetcher: mockFetcher
  });
  const staffJson = await staffResp.json();
  assert.equal(staffJson.roleScope, 'staff');
  assert.equal(staffJson.funds.length, 3, 'Sales/Admin must keep full inventory');
});

test('v6.8.28 W1B [2/6]: catalog-edge type=index returns compact effectiveRateWindows with 0 extra subrequests & unified minPrice', async () => {
  const crypto = require('node:crypto');
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    CTV_VAULT_KEY: 'vault-v6828-idx',
    SESSION_HMAC_SECRET: 'test-edge-secret-v6828-32bytes-min!!',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };

  const catalogEdge = await import(__pUrl('functions', 'api', 'catalog-edge.js'));
  catalogEdge.clearCatalogEdgeCacheForTest();

  const rawItems = [
    {
      id: 'h-mvillage',
      hotelName: 'M Village Premier Đà Nẵng',
      minPrice: 815000,
      effectiveRateWindows: [
        { f: '2025-01-01', t: '2025-12-31', b: '2025-11-30', p: 815000 },
        { f: '2026-01-01', t: '2027-12-31', b: '2027-12-31', p: 1050000 }
      ]
    },
    {
      id: 'h-radisson',
      hotelName: 'Radisson Blu Phú Quốc',
      minPrice: 1800000,
      effectiveRateWindows: [
        { f: '2025-01-01', t: '2027-12-31', b: '2025-06-30', p: 1800000 },
        { f: '2026-01-01', t: '2027-12-31', b: '2027-12-31', p: 2430000 }
      ]
    }
  ];

  let fsGetCount = 0;
  const mockFetcher = async (url) => {
    const s = String(url);
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (s.includes('meta/index')) {
      fsGetCount += 1;
      return new Response(JSON.stringify(makeFsDoc('meta/index', {
        revision: 'rev-6828',
        indexHash: 'hash-6828',
        schemaVersion: 6,
        itemsJson: JSON.stringify(rawItems)
      })), { status: 200 });
    }
    if (s.includes('meta/media_thumbs') || s.includes('portal_public/stamp') || s.includes('meta/stamp')) {
      return new Response('{}', { status: 404 });
    }
    return new Response('{}', { status: 404 });
  };

  const ctvCookie = await makeSignedEdgeCookie(env, { uid: 'ctv-2', group: 'ctv' });
  const res = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=index&rev=rev-6828', { headers: { Cookie: ctvCookie } }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(res.status, 200);
  assert.equal(fsGetCount, 1, 'type=index must execute exactly 1 Firestore read (0 extra subrequests)');
  const json = await res.json();
  assert.equal(json.items[0].minPrice, 1050000, 'M Village index minPrice must skip expired 815k and return 1.050k');
  assert.equal(json.items[0].effectiveRateWindows.length, 2);
  assert.equal(json.items[1].minPrice, 2430000, 'Radisson index minPrice must skip bookTo-expired 1.800k and return 2.430k');
});

test('v6.8.28 W1B [3/6]: computeUnifiedCardPrice unifies M Village (1.050k) & Radisson (2.430k) across Catalog, Recommended, and Detail in <5ms for 330 hotels', async (t) => {
  const dom = mountDom('https://ctv.timestravel.vn/#hub', 1280);
  t.after(dom.cleanup);

  const { createBenchmarkHub, computeUnifiedCardPrice, resolveEffectiveFromPriceForCard } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
  assert.equal(computeUnifiedCardPrice, resolveEffectiveFromPriceForCard);

  const today = '2026-06-15';
  const mv = {
    id: 'h-mv',
    hotelName: 'M Village Premier Đà Nẵng',
    province: 'Đà Nẵng',
    area: 'Miền Trung',
    minPrice: 815000,
    effectiveRateWindows: [
      { f: '2025-01-01', t: '2025-12-31', b: '2025-12-31', p: 815000 },
      { f: '2026-01-01', t: '2027-12-31', b: '2027-12-31', p: 1050000 }
    ]
  };
  const rad = {
    id: 'h-rad',
    hotelName: 'Radisson Blu Phú Quốc',
    province: 'Phú Quốc',
    area: 'Miền Nam',
    minPrice: 1800000,
    effectiveRateWindows: [
      { f: '2026-01-01', t: '2027-12-31', b: '2026-05-01', p: 1800000 },
      { f: '2026-01-01', t: '2027-12-31', b: '2027-12-31', p: 2430000 }
    ]
  };
  const expHotel = {
    id: 'h-exp',
    hotelName: 'Expired Resort',
    minPrice: 999000,
    effectiveRateWindows: [{ f: '2024-01-01', t: '2025-12-31', b: '2025-12-31', p: 999000 }]
  };

  assert.equal(computeUnifiedCardPrice(mv, today).amount, 1050000);
  assert.equal(computeUnifiedCardPrice(rad, today).amount, 2430000);
  assert.equal(computeUnifiedCardPrice(expHotel, today).status, 'EXPIRED');

  // Performance test: 330 hotels O(N) memoized < 5ms
  const hotels330 = [];
  for (let i = 0; i < 330; i++) {
    hotels330.push({
      id: `h-${i}`,
      hotelName: `Hotel ${i}`,
      minPrice: 800000 + i * 1000,
      effectiveRateWindows: [
        { f: '2025-01-01', t: '2025-12-31', b: '2025-12-31', p: 800000 + i * 1000 },
        { f: '2026-01-01', t: '2027-12-31', b: '2027-12-31', p: 1100000 + i * 1000 }
      ]
    });
  }
  const t0 = performance.now();
  for (const h of hotels330) computeUnifiedCardPrice(h, today);
  const coldMs = performance.now() - t0;
  const t1 = performance.now();
  for (const h of hotels330) computeUnifiedCardPrice(h, today);
  const warmMs = performance.now() - t1;
  assert.ok(coldMs < 20, `Cold 330-hotel compute must be < 20ms, got ${coldMs.toFixed(2)}ms`);
  assert.ok(warmMs < 5, `Memoized 330-hotel compute must be < 5ms, got ${warmMs.toFixed(2)}ms`);

  // DOM parity: Catalog card + synced minPrice (for Sản phẩm phù hợp) + Detail initial header match immediately
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);
  const hub = createBenchmarkHub(host, {
    loadDetail: async (id) => ({
      id,
      hotelName: id === 'h-mv' ? mv.hotelName : rad.hotelName,
      programs: [
        {
          title: 'CT 2026-2027',
          bookTo: '2027-12-31',
          prices: [{ rows: [{ room: 'Deluxe', rates: [{ amount: id === 'h-mv' ? 1050000 : 2430000, period: { periods: [{ from: '2026-01-01', to: '2027-12-31' }] } }] }] }]
        }
      ]
    })
  });
  hub.setData({
    hotels: [mv, rad],
    siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} }
  });
  assert.equal(mv.minPrice, 1050000, 'setData must sync minPrice for Recommended Products parity');
  assert.equal(rad.minPrice, 2430000);
  const mvCard = host.querySelector('[data-tt-hotel-card="h-mv"]');
  const radCard = host.querySelector('[data-tt-hotel-card="h-rad"]');
  assert.match(mvCard.textContent, /1\.050\.000/);
  assert.match(radCard.textContent, /2\.430\.000/);
  assert.equal(radCard.textContent.includes('Hết hạn'), false);

  hub.openHotel('h-rad');
  const hdStart = host.querySelector('.tt-hd-start');
  assert.match(hdStart.textContent, /2\.430\.000/, 'Detail header must immediately match Catalog price (2.430.000) before async detail settles');
});

test('v6.8.28 W1B [4/6]: BenchmarkHub Allotment CTV shows "Đang tải..." while loading, filters >0 by stay dates, and renders polite empty message + Tra giá Khách sạn CTA', async (t) => {
  const dom = mountDom('https://ctv.timestravel.vn/#hub', 1280);
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  let resolveFunds;
  const fundsPromise = new Promise((r) => { resolveFunds = r; });

  const hub = createBenchmarkHub(host, {
    canViewPilotAllotment: () => false,
    getCatalog: () => ({
      fetchAllotmentFundsV2: () => fundsPromise
    })
  });
  hub.setData({
    hotels: [{ id: 'h1', hotelName: 'Bliss Hội An', province: 'Quảng Nam', minPrice: 2100000 }],
    siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} }
  });
  hub.setTab('inventory');

  // While loading: MUST display 'Đang tải...' and NEVER flash '0 quỹ đang hiển thị'
  assert.ok(host.querySelector('[data-tt-allot-loading="1"]'));
  assert.match(host.textContent, /Đang tải\.\.\./);
  assert.equal(host.textContent.includes('0 quỹ đang hiển thị'), false);

  resolveFunds({
    roleScope: 'ctv',
    syncStatus: { ok: true, lastSuccessAt: '2027-06-01T08:00:00Z' },
    funds: [
      {
        fundId: 'f-open',
        hotelId: 'h1',
        hotelName: 'Bliss Hội An',
        roomType: 'Deluxe',
        ctvVisible: true,
        nights: [
          { date: '2027-07-01', roomType: 'Deluxe', available: 4, status: 'AVAILABLE', ctvPriceVnd: 2200000 },
          { date: '2027-07-02', roomType: 'Deluxe', available: 0, status: 'SOLD_OUT', ctvPriceVnd: 2200000 }
        ]
      },
      {
        fundId: 'f-soldout',
        hotelId: 'h2',
        hotelName: 'Sold Out Hotel',
        roomType: 'Standard',
        ctvVisible: true,
        nights: [
          { date: '2027-07-01', roomType: 'Standard', available: 0, status: 'SOLD_OUT', ctvPriceVnd: 1500000 }
        ]
      }
    ]
  });
  await new Promise((r) => setTimeout(r, 30));

  // Sold-out hotel and 0-room night are completely hidden for CTV; NO pre-date-selection stay bar on CTV view (The 28 #7)
  assert.equal(host.querySelector('[data-tt-allot-stay-bar="1"]'), null, 'CTV view must NOT show pre-date-selection stay bar');
  assert.ok(host.querySelector('[data-tt-allot-occasion-bar="1"]'), 'CTV view must immediately show real occasion chips');
  assert.ok(host.querySelector('[data-tt-allot-occ="other"]'), 'Unlabeled fund must create Khác occasion chip');
  assert.ok(host.querySelector('[data-tt-allot-fund="f-open"]'));
  assert.equal(host.querySelector('[data-tt-allot-fund="f-soldout"]'), null);
  assert.equal(host.querySelector('[data-tt-allot-nights="f-open"]').querySelectorAll('.tt-allotv2-night-row').length, 1);

  // Empty state (when no funds available for CTV) -> polite empty message + Tra giá Khách sạn CTA
  const hostEmpty = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostEmpty);
  const hubEmpty = createBenchmarkHub(hostEmpty, {
    canViewPilotAllotment: () => false,
    getCatalog: () => ({
      fetchAllotmentFundsV2: async () => ({ roleScope: 'ctv', syncStatus: { ok: true }, funds: [] })
    })
  });
  hubEmpty.setData({
    hotels: [{ id: 'h1', hotelName: 'Bliss Hội An', province: 'Quảng Nam', minPrice: 2100000 }],
    siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} }
  });
  hubEmpty.setTab('inventory');
  await new Promise((r) => setTimeout(r, 30));

  const emptyBox = hostEmpty.querySelector('[data-tt-allot-empty="1"]');
  assert.ok(emptyBox);
  assert.match(emptyBox.textContent, /Hiện chưa có quỹ phòng giữ chỗ phù hợp trong khoảng ngày bạn chọn/);
  const gotoHotels = emptyBox.querySelector('[data-tt-allot-goto-hotels="1"]');
  assert.ok(gotoHotels);
  gotoHotels.click();
  assert.ok(hostEmpty.querySelector('[data-tt-hotel-card="h1"]'), 'Clicking Tra giá Khách sạn must switch back to Hotels catalog');
});

test('v6.8.28 W1B [5/6]: Ticket Preview always exposes dedicated Ngày sử dụng vé input & fills date, destination, lines, total, ID CTV/BG without TIMESBK', async (t) => {
  const dom = mountDom('https://ctv.timestravel.vn/#hub', 1280);
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  const sent = [];
  const hub = createBenchmarkHub(host, {
    getUser: () => ({ ctvCode: 'C0123', email: 'ctv@example.com' }),
    getQuoteCode: () => 'BG000888',
    onSubmitTicketInquiry: async (payload) => { sent.push(payload); }
  });
  hub.setData({
    hotels: [],
    siteContent: {
      design: { heroEnabled: false },
      deals: [],
      inventory: [],
      landtours: [],
      tickets: [
        {
          id: 'tk-fansipan',
          title: 'Sun World Fansipan Legend',
          destination: 'Sa Pa',
          active: true,
          prices: [{ label: 'Cáp treo khứ hồi Người lớn', agencyPrice: 800000, retailPrice: 850000 }]
        }
      ],
      incentives: {}
    }
  });
  hub.setTab('tickets');
  host.querySelector('[data-tt-tkv2-add]').click();
  const globalTkDate = host.querySelector('[data-tt-tkv2-global-use-date="1"]');
  if (globalTkDate) {
    globalTkDate.value = '2027-02-14';
    globalTkDate.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  }
  host.querySelector('[data-tt-tkv2-open-preview="1"]').click();

  const prevDate = host.querySelector('[data-tt-tkv2-preview-use-date="1"]');
  assert.ok(prevDate, 'Preview must always render a dedicated Ngày sử dụng vé date input');
  prevDate.value = '2027-02-14';
  prevDate.dispatchEvent(new dom.win.Event('change', { bubbles: true }));

  const noteToggle = host.querySelector('[data-tt-tkv2-note-toggle]');
  noteToggle.click();
  const noteIn = host.querySelector('[data-tt-tkv2-note-input]');
  noteIn.value = 'Gửi QR sớm';
  noteIn.dispatchEvent(new dom.win.Event('input', { bubbles: true }));

  host.querySelector('[data-tt-tkv2-submit="1"]').click();
  await new Promise((r) => setTimeout(r, 20));
  // Updated for Thẻ 19 #9: ticket CTA opens unified SharedBookingRequestModal; click Web submit to dispatch
  const sbmWebBtn = dom.doc.querySelector('[data-tt-sbm="btn-web"]');
  if (sbmWebBtn) {
    sbmWebBtn.click();
    await new Promise((r) => setTimeout(r, 20));
  }

  assert.equal(sent.length, 1);
  assert.equal(sent[0].useDate, '2027-02-14');
  assert.equal(sent[0].ctvId, 'C0123');
  assert.equal(sent[0].quoteCode, 'BG000888');
  assert.match(sent[0].message, /14\/02\/2027/);
  assert.match(sent[0].message, /Sa Pa/);
  assert.match(sent[0].message, /C0123/);
  assert.match(sent[0].message, /BG000888/);
  assert.match(sent[0].message, /800\.000đ/);
  assert.match(sent[0].message, /Gửi QR sớm/);
  assert.equal(sent[0].message.includes('TIMESBK'), false);
});

test('v6.8.28 W1B [6/6]: Strangler facades for StopSalesBannerView & LandtourGridView fallback cleanly, delegate when present, preserve data-tt-slot, and enforce zero-emoji & zero-ops-import hygiene', async (t) => {
  const dom = mountDom('https://ctv.timestravel.vn/#hub', 1280);
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  const stopAlerts = [
    { id: 'st1', kind: 'STOP_SALES', active: true, title: 'Stop 1', stopDates: '01-03/05', hotelId: 'h1' },
    { id: 'st2', kind: 'STOP_SALES', active: true, title: 'Stop 2', stopDates: '05-06/05', hotelId: 'h1' },
    { id: 'st3', kind: 'STOP_SALES', active: true, title: 'Stop 3', stopDates: '10-12/05', hotelId: 'h1' }
  ];
  const landtours = [
    { id: 'lt1', kind: 'landtour', active: true, title: 'Bà Nà Hills 1 ngày', destination: 'Đà Nẵng', prices: [{ agencyPrice: 950000 }] }
  ];

  // 1. Standalone fallback mode (before W1C merge)
  const hubFallback = createBenchmarkHub(host, {});
  hubFallback.setData({
    hotels: [{ id: 'h1', hotelName: 'Hotel 1', province: 'Đà Nẵng', minPrice: 1200000 }],
    siteContent: { design: { heroEnabled: false }, deals: stopAlerts, inventory: [], landtours, tickets: [], incentives: {} }
  });
  assert.ok(host.querySelector('[data-tt-slot="stop-strip"]'));
  assert.equal(host.querySelectorAll('[data-tt-slot="stop-row"]').length, 2, 'Fallback Stop Sales collapses >=3 alerts to 2 rows');
  const moreBtn = host.querySelector('[data-tt-stop-more="1"]');
  assert.ok(moreBtn && moreBtn.textContent.includes('Xem thêm (+1)'));
  moreBtn.click();
  assert.equal(host.querySelectorAll('[data-tt-slot="stop-row"]').length, 3);

  hubFallback.setTab('landtours');
  assert.ok(host.querySelector('[data-tt-slot="card"]'));
  assert.ok(host.querySelector('[data-tt-slot="card-title"]'));

  // 2. Delegated W1C facade mode
  let stopDelegated = 0;
  let ltDelegated = 0;
  const host2 = dom.doc.createElement('div');
  dom.doc.body.appendChild(host2);
  const hubDelegated = createBenchmarkHub(host2, {
    stopSalesBannerView: {
      renderStopSalesBannerCompact: (elHost, list) => {
        stopDelegated = list.length;
        const p = dom.doc.createElement('div');
        p.setAttribute('data-w1c-stop-mounted', '1');
        elHost.appendChild(p);
      }
    },
    landtourGridView: {
      renderLandtourGridV2: (elHost, list) => {
        ltDelegated = list.length;
        const p = dom.doc.createElement('div');
        p.setAttribute('data-w1c-lt-mounted', '1');
        elHost.appendChild(p);
      }
    }
  });
  hubDelegated.setData({
    hotels: [{ id: 'h1', hotelName: 'Hotel 1', province: 'Đà Nẵng', minPrice: 1200000 }],
    siteContent: { design: { heroEnabled: false }, deals: stopAlerts, inventory: [], landtours, tickets: [], incentives: {} }
  });
  assert.equal(stopDelegated, 3);
  assert.ok(host2.querySelector('[data-w1c-stop-mounted="1"]'));
  assert.ok(host2.querySelector('[data-tt-slot="stop-strip"]'));

  hubDelegated.setTab('landtours');
  assert.equal(ltDelegated, 1);
  assert.ok(host2.querySelector('[data-w1c-lt-mounted="1"]'));

  // 3. Static hygiene: 0 Unicode Emoji, 0 static ops/ or VisualEditor imports
  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  for (const rel of [['src', 'views', 'BenchmarkHub.js'], ['functions', 'api', 'catalog-edge.js']]) {
    const src = fs.readFileSync(__pRepo(...rel), 'utf8');
    assert.equal(emojiRx.test(src), false, `Zero emoji required in ${rel.join('/')}`);
    assert.equal(/^\s*import\s+.*(?:ops\/|VisualEditor)/m.test(src), false, `Zero static ops/VisualEditor import in ${rel.join('/')}`);
  }
});
