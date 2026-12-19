'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

test('RC5: suggestCatalog matches D and Đ across provinces and hotels', async () => {
  const { suggestCatalog, normalize } = await import(pathToFileURL(path.join(ROOT, 'src/PortalData.js')).href);
  assert.equal(normalize('Đà Nẵng'), 'da nang');
  assert.equal(normalize('Dà Lạt'), 'da lat');
  const items = [
    { id: 'h1', hotelName: 'Shilla Monogram Danang', province: 'Đà Nẵng', area: 'Miền Trung', status: 'PUBLISHED', stars: 5 },
    { id: 'h2', hotelName: 'Delasea Hạ Long', province: 'Quảng Ninh', area: 'Miền Bắc', status: 'PUBLISHED', stars: 5 },
    { id: 'h3', hotelName: 'Dusit Princess Moonrise', province: 'Phú Quốc', area: 'Miền Nam', status: 'PUBLISHED', stars: 5 },
    { id: 'h4', hotelName: 'Ana Mandara Villas Đà Lạt', province: 'Đà Lạt', area: 'Miền Trung', status: 'PUBLISHED', stars: 5 },
    { id: 'h5', hotelName: 'Citadines Marina Hạ Long 5*', province: 'Quảng Ninh', area: 'Miền Bắc', status: 'PUBLISHED', stars: 5 }
  ];
  const resD = suggestCatalog(items, 'D');
  const provNames = resD.provinces.map(p => p.name);
  assert.ok(provNames.includes('Đà Nẵng'), 'D should match Đà Nẵng');
  assert.ok(provNames.includes('Đà Lạt'), 'D should match Đà Lạt');
  const hotelNames = resD.hotels.map(h => h.hotelName);
  assert.ok(hotelNames.includes('Delasea Hạ Long'), 'D should match Delasea');
  assert.ok(hotelNames.includes('Dusit Princess Moonrise'), 'D should match Dusit');
  assert.ok(hotelNames.includes('Shilla Monogram Danang'), 'D should match Đà Nẵng hotel');

  const resDD = suggestCatalog(items, 'Đà');
  assert.ok(resDD.provinces.some(p => p.name === 'Đà Nẵng'));
  assert.ok(resDD.provinces.some(p => p.name === 'Đà Lạt'));
});

test('RC5: PricingEngine calculates reference Sheet 3 product when allowReference=true while keeping strict mode default', async () => {
  const { quoteStay } = await import(pathToFileURL(path.join(ROOT, 'src/PricingEngine.js')).href);
  const citadinesSample = {
    id: 'a'.repeat(32),
    hotelName: 'CITADINES MARINA HẠ LONG 5*',
    status: 'PUBLISHED',
    reviewLocks: ['UNIT_UNRESOLVED'],
    programs: [{
      title: 'GIÁ HỢP ĐỒNG 2026',
      kind: 'contract',
      quoteMode: 'reference_only',
      reviewLocks: ['UNIT_UNRESOLVED'],
      includes: [{ text: 'Ăn sáng buffet cho 2 người lớn' }],
      children: [{ text: 'Trẻ dưới 6 tuổi miễn phí ngủ chung' }],
      surcharges: [],
      conditions: [],
      prices: [{
        rows: [{
          room: 'Studio Twin',
          occupancy: '',
          rates: [{
            amount: 1650000,
            unit: '',
            cellStatus: 'PRICE',
            market: null,
            segment: null,
            period: { periods: [{ from: '2026-01-02', to: '2026-12-30', conflict: false }], blackouts: [], weekdayCodes: [] }
          }]
        }]
      }]
    }]
  };

  // Strict default mode MUST still reject reference_only
  const strictRes = quoteStay(citadinesSample, { from: '2026-12-14', to: '2026-12-16', rooms: 1, adults: 2, ages: [], market: 'domestic', segment: 'FIT', margin: 0, marginType: 'total' });
  assert.equal(strictRes.ok, false);
  assert.equal(strictRes.offers.length, 0);

  // RC5 allowReference=true MUST calculate cleanly and mark isReference=true
  const refRes = quoteStay(citadinesSample, { from: '2026-12-14', to: '2026-12-16', rooms: 1, adults: 2, ages: [], market: 'domestic', segment: 'FIT', margin: 100000, marginType: 'night' }, { allowReference: true });
  assert.equal(refRes.ok, true);
  assert.equal(refRes.offers.length, 1);
  assert.equal(refRes.offers[0].isReference, true);
  assert.equal(refRes.offers[0].ctvTotal, 3300000);
  assert.equal(refRes.offers[0].markupTotal, 200000);
  assert.equal(refRes.offers[0].customerTotal, 3500000);
  assert.equal(refRes.offers[0].nights.length, 2);
});

test('RC5: PortalSource localStorage cache hydrates immediately and batchDetail caches results', async () => {
  const { PortalSource } = await import(pathToFileURL(path.join(ROOT, 'src/PortalData.js')).href);
  const memStore = new Map();
  const storage = {
    get length() { return memStore.size; },
    key: i => [...memStore.keys()][i] ?? null,
    getItem: k => memStore.has(k) ? memStore.get(k) : null,
    setItem: (k, v) => memStore.set(k, String(v)),
    removeItem: k => memStore.delete(k)
  };
  const endpoint = 'https://script.google.com/macros/s/' + 'A'.repeat(40) + '/exec';
  const id1 = '1'.repeat(32), id2 = '2'.repeat(32);
  let calls = [];
  const fetcher = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body.action);
    if (body.action === 'catalog') {
      return { ok: true, status: 200, json: async () => ({ ok: true, revision: 'rev-1', items: [
        { id: id1, hotelName: 'Hotel One', area: 'Miền Bắc', province: 'Hà Nội', status: 'PUBLISHED' },
        { id: id2, hotelName: 'Hotel Two', area: 'Miền Trung', province: 'Đà Nẵng', status: 'PUBLISHED', pricingStatus: 'CONTACT_SALES' }
      ] }) };
    }
    if (body.action === 'batchDetail') {
      return { ok: true, status: 200, json: async () => ({ ok: true, revision: 'rev-1', products: [
        { id: id1, hotelName: 'Hotel One', status: 'PUBLISHED', programs: [] },
        { id: id2, hotelName: 'Hotel Two', status: 'PUBLISHED', pricingStatus: 'CONTACT_SALES', programs: [] }
      ] }) };
    }
    return { ok: false, status: 404, json: async () => ({ ok: false, status: 404 }) };
  };

  const s1 = new PortalSource({ endpoint, fetcher, storage, cacheStorage: storage });
  s1.setCode('TTCTV_mock_code_12345678901234567890');
  const items = await s1.catalog();
  assert.equal(items.length, 2);
  const batch = await s1.batchDetail([id1, id2]);
  assert.equal(batch.size, 2);
  assert.deepEqual(calls, ['catalog', 'batchDetail']);

  // Second visit: hydrateFromCache + batchDetail MUST hit cache with 0 network calls!
  calls = [];
  const s2 = new PortalSource({ endpoint, fetcher, storage, cacheStorage: storage });
  assert.equal(s2.hydrateFromCache(), true);
  assert.equal(s2.items.length, 2);
  const batchCached = await s2.batchDetail([id1, id2]);
  assert.equal(batchCached.size, 2);
  assert.equal(calls.length, 0, 'Cached batchDetail must make 0 network calls');
});

test('RC5: HTML shells have no overlapping magnifying glass SVG, have autocomplete, loading, and install app guide', () => {
  for (const file of ['index.html', 'catalog.html']) {
    const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.match(html, /meta name="times-release" content="(?:p6-rc5|v\d+\.\d+-(?:rc\d+|pro))"/, file + ' must have release tag');
    assert.doesNotMatch(html, /class="location-control"><svg/, file + ' must not have magnifying glass SVG in location-control');
    assert.match(html, /id="query-suggestions"/, file + ' must have autocomplete dropdown');
    assert.match(html, /id="tt-loading"/, file + ' must have loading overlay');
    assert.match(html, /id="gate-install-btn"/, file + ' must have install button on auth gate');
    assert.match(html, /id="tt-install-guide"/, file + ' must have install guide modal');
    assert.match(html, /id="mast-install-btn"/, file + ' must have header install button');
  }
});

test('RC5: Apps Script FULL_COPY fast path skips getSheets() on cached reads and supports batchDetail', () => {
  const gasRoot = __pWork("RC5", "SOURCE-PRIVATE", "gas");
  if (!fs.existsSync(gasRoot)) return;
  const props = new Map([
    ['CTV_MODE', 'FULL_COPY'],
    ['CTV_QA_BOOK', 'fake-Copy-Book-12345678'],
    ['CTV_PRODUCTION_BOOK', 'fake-Prod-Book-12345678'],
    ['CTV_ALLOWLIST', 'ALL_CATALOG'],
    ['CTV_APPROVE_ALL_COPY', 'YES'],
    ['CTV_SECRET', 'a-rc5-test-secret-of-32-chars-12345']
  ]);
  let getSheetsCalls = 0, openByIdCalls = 0;
  const cacheMap = new Map();
  const tabs = new Map();
  const makeSheet = (name, rows, id = 0) => ({
    getName: () => name, getSheetId: () => id, isSheetHidden: () => name.startsWith('_'),
    getLastRow: () => rows.length, getLastColumn: () => rows[0]?.length || 1, getMaxRows: () => 5000,
    hideSheet() {},
    getRange(r, c, n, m) {
      const grid = () => Array.from({ length: n }, (_, i) => Array.from({ length: m }, (_, j) => rows[r - 1 + i]?.[c - 1 + j] ?? ''));
      return {
        getValues: grid, getDisplayValues: () => grid().map(x => x.map(String)),
        setValues(vals) { vals.forEach((x, i) => { rows[r - 1 + i] = rows[r - 1 + i] || []; x.forEach((y, j) => rows[r - 1 + i][c - 1 + j] = y); }); },
        clearContent() { for (let i = 0; i < n; i++) if (rows[r - 1 + i]) for (let j = 0; j < m; j++) rows[r - 1 + i][c - 1 + j] = ''; },
        createTextFinder(v) { return { matchEntireCell() { return this; }, findAll: () => grid().flatMap((x, i) => x[0] === v ? [{ getRow: () => r + i }] : []) }; }
      };
    }
  });
  const book = {
    getName: () => 'TEST RC1 - Copy', getId: () => props.get('CTV_QA_BOOK'),
    getSheets: () => { getSheetsCalls++; return [...tabs.values()]; },
    getSheetByName: n => tabs.get(n) || null,
    insertSheet: n => { const s = makeSheet(n, [], 0); tabs.set(n, s); return s; }
  };
  const ctx = vm.createContext({
    Date, console: { warn() {} },
    CacheService: { getScriptCache: () => ({ get: k => cacheMap.get(k) ?? null, put: (k, v) => cacheMap.set(k, v), remove: k => cacheMap.delete(k) }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props.get(k) ?? null, getProperties: () => Object.fromEntries(props.entries()), setProperty: (k, v) => props.set(k, String(v)), deleteProperty: k => props.delete(k) }) },
    Utilities: {
      computeDigest: (_, x) => [...crypto.createHash('sha256').update(x).digest()],
      computeHmacSha256Signature: (x, k) => [...crypto.createHmac('sha256', k).update(x).digest()],
      DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 }, getUuid: crypto.randomUUID
    },
    SpreadsheetApp: { openById: () => { openByIdCalls++; return book; }, flush() {} },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    TimesSheet: { parse: () => { throw Error('NO_PUBLIC_PRICE'); } }
  });
  for (const f of ['Config', 'SyncEngine', 'WebAppApi']) vm.runInContext(fs.readFileSync(path.join(gasRoot, f + '.gs'), 'utf8'), ctx);
  const code = 'TTCTV_fast_rc5_test_code_1234567890';
  ctx.code = code;
  const codeHash = vm.runInContext("CTV.hash(code,'access-code')", ctx);
  tabs.set('_ACCESS_CONTROL', makeSheet('_ACCESS_CONTROL', [
    ['codeHash', 'scopes', 'expiresAt', 'revoked', 'productIds', 'mode'],
    [codeHash, 'catalog:read detail:read inventory:read', '2099-01-01T00:00:00Z', false, '*', 'FULL_COPY']
  ]));
  const p1 = { id: 'a'.repeat(32), hotelName: 'Hotel Alpha', area: 'Miền Bắc', province: 'Hà Nội', status: 'PUBLISHED', programs: [] };
  const p2 = { id: 'b'.repeat(32), hotelName: 'Hotel Beta', area: 'Miền Trung', province: 'Đà Nẵng', status: 'PUBLISHED', pricingStatus: 'CONTACT_SALES', programs: [] };
  const catPayload = JSON.stringify({ revision: 'rev-rc5', updatedAt: new Date().toISOString(), items: [p1, p2] });
  const catSha = crypto.createHash('sha256').update(catPayload).digest('hex');
  tabs.set('_WEB_DB_CATALOG', makeSheet('_WEB_DB_CATALOG', [['revision', 'part', 'sha256', 'payload'], ['rev-rc5', 0, catSha, '~' + catPayload]]));
  const s1 = JSON.stringify(p1), s2 = JSON.stringify(p2);
  tabs.set('_WEB_DB_ITEMS', makeSheet('_WEB_DB_ITEMS', [
    ['productId', 'updatedAt', 'sha256', 'part', 'parts', 'payload'],
    [p1.id, '2026-12-13T00:00:00Z', crypto.createHash('sha256').update(s1).digest('hex'), 0, 1, '~' + s1],
    [p2.id, '2026-12-13T00:00:00Z', crypto.createHash('sha256').update(s2).digest('hex'), 0, 1, '~' + s2]
  ]));
  props.set(vm.runInContext("CTV.key(CTV.config(),'ACTIVE')", ctx), 'rev-rc5');

  const call = (body) => {
    ctx.e = { parameter: {}, postData: { contents: JSON.stringify(body) } };
    return vm.runInContext("CTVWeb.handle('POST', e)", ctx);
  };

  const cat1 = call({ action: 'catalog', accessCode: code });
  assert.equal(cat1.ok, true);
  assert.equal(cat1.version, 'RC5-fast-302');
  assert.equal(cat1.items.length, 2);
  assert.equal(getSheetsCalls, 0, 'FULL_COPY catalog must NEVER call book.getSheets()');

  // Second ping & catalog must hit CacheService with ZERO openById() calls!
  openByIdCalls = 0;
  const ping2 = call({ action: 'ping', accessCode: code });
  assert.equal(ping2.ok, true);
  assert.equal(openByIdCalls, 0, 'Cached ping must not open Spreadsheet');
  const cat2 = call({ action: 'catalog', accessCode: code });
  assert.equal(cat2.items.length, 2);
  assert.equal(openByIdCalls, 0, 'Cached catalog must not open Spreadsheet');

  // batchDetail fetches both products in 1 call and caches them
  const bd = call({ action: 'batchDetail', accessCode: code, publicIds: [p1.id, p2.id] });
  assert.equal(bd.ok, true);
  assert.equal(bd.products.length, 2);
  openByIdCalls = 0;
  const bdCached = call({ action: 'batchDetail', accessCode: code, publicIds: [p1.id, p2.id] });
  assert.equal(bdCached.products.length, 2);
  assert.equal(openByIdCalls, 0, 'Cached batchDetail must not open Spreadsheet');
});
