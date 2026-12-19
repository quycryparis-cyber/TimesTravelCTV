'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

test('v2.0: FirestoreCatalog hashes vaultKey and PortalSource loads instantly from Firestore with 0 Apps Script calls', async () => {
  const { FirestoreCatalog, sha256Hex, normalizeMediaUrl, youtubeEmbedUrl } = await import(pathToFileURL(path.join(ROOT, 'src/FirestoreCatalog.js')).href);
  const { PortalSource } = await import(pathToFileURL(path.join(ROOT, 'src/PortalData.js')).href);

  const code = 'TTCTV_fast_firestore_test_code_123456';
  const vk = await sha256Hex(code);
  assert.equal(vk.length, 64);

  let gasCalls = 0, fsCalls = 0;
  const fsFetcher = async (url) => {
    fsCalls++;
    if (url.endsWith(`/portal_vault/${vk}/meta/index`)) {
      return { ok: true, status: 200, json: async () => ({ fields: {
        revision: { stringValue: 'fs-rev-1' },
        itemsJson: { stringValue: JSON.stringify([{ id: 'a'.repeat(32), hotelName: 'Citadines Test', area: 'Miền Bắc', province: 'Hạ Long', status: 'PUBLISHED', minPrice: 1500000 }]) }
      } }) };
    }
    if (url.endsWith(`/portal_vault/${vk}/hotels/${'a'.repeat(32)}`)) {
      return { ok: true, status: 200, json: async () => ({ fields: {
        revision: { stringValue: 'fs-rev-1' },
        productJson: { stringValue: JSON.stringify({ id: 'a'.repeat(32), hotelName: 'Citadines Test', status: 'PUBLISHED', programs: [] }) }
      } }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const gasFetcher = async () => { gasCalls++; return { ok: false, status: 500, json: async () => ({}) }; };

  const fsClient = new FirestoreCatalog({ projectId: 'timestravelctv', fetcher: fsFetcher });
  const src = new PortalSource({ endpoint: 'https://script.google.com/macros/s/' + 'B'.repeat(40) + '/exec', fetcher: gasFetcher, cacheStorage: null, firestore: fsClient });
  src.setCode(code);

  const items = await src.catalog();
  assert.equal(items.length, 1);
  assert.equal(items[0].minPrice, 1500000);
  const det = await src.detail('a'.repeat(32));
  assert.equal(det.hotelName, 'Citadines Test');
  assert.equal(gasCalls, 0, 'Must read directly from Firestore without hitting slow Apps Script');
  assert.equal(fsCalls, 2);

  assert.equal(normalizeMediaUrl('https://drive.google.com/file/d/1ABCdef_99/view?usp=sharing'), 'https://lh3.googleusercontent.com/d/1ABCdef_99=w1200');
  assert.equal(youtubeEmbedUrl('https://youtu.be/dQw4w9WgXcQ'), 'https://www.youtube.com/embed/dQw4w9WgXcQ?autoplay=0&rel=0');
});

test('v2.0: BenchmarkHub CTV markup (+100k..+500k) updates rate tables and customer post text with mandatory closing', async () => {
  const { applyMarkupToTables, buildCustomerPostText, buildFlightPostText } = await import(pathToFileURL(path.join(ROOT, 'src/views/BenchmarkHub.js')).href);
  const { CLOSING } = await import(pathToFileURL(path.join(ROOT, 'src/PortalData.js')).href);

  const tables = [{ title: 'Promo', columns: ['Hạng phòng', 'Số khách', 'Kỳ 1'], rows: [['Deluxe', '2 NL', 1500000]] }];
  const marked = applyMarkupToTables(tables, 300000);
  assert.equal(marked[0].rows[0][2], 1800000);
  assert.equal(tables[0].rows[0][2], 1500000, 'Original table must remain immutable');

  const post = buildCustomerPostText(
    { hotelName: 'CITADINES MARINA HẠ LONG 5*', stars: 5, province: 'Hạ Long', minPrice: 1500000 },
    { programs: [{ title: 'Hợp đồng 2026', prices: [{ rows: [{ room: 'Deluxe Twin', rates: [{ amount: 1500000 }] }] }], includes: [{ text: 'Ăn sáng buffet' }] }] },
    200000
  );
  assert.match(post, /1\.700\.000/);
  assert.ok(post.includes(CLOSING), 'Customer post must include mandatory closing quote');

  const flPost = buildFlightPostText({ route: 'Hà Nội ⇄ Đà Nẵng', airline: 'Vietnam Airlines', rowsText: 'T6 18/12 | VN163 | T2 21/12 | VN164 | 10 | 2850000' }, 150000);
  assert.match(flPost, /3\.000\.000/);
  assert.ok(flPost.includes(CLOSING));
});

test('v2.0: GmailDealWatcher manual mode filters spam, catches Stop Sales & Hot Deals, redacts NET/emails', () => {
  const gwPath = __pWork("RC6", "SOURCE-PRIVATE", "gas", "GmailDealWatcher.gs");
  if (!fs.existsSync(gwPath)) return;
  const ctx = vm.createContext({ Date });
  vm.runInContext(fs.readFileSync(gwPath, 'utf8'), ctx);
  const watcher = vm.runInContext('CTVGmailWatcher', ctx);
  const catalog = [{ id: 'h1', hotelName: 'SHILLA MONOGRAM ĐÀ NẴNG 5*' }, { id: 'h2', hotelName: 'CITADINES MARINA HẠ LONG 5*' }];

  const spam = watcher.classifyManual({ subject: 'Shopee Flash Sale 9.9 unsubscribe', body: 'Click unsubscribe newsletter' }, catalog);
  assert.equal(spam.skip, true, 'Spam newsletter must be skipped');

  const stop = watcher.classifyManual({
    subject: 'STOP SALES - Citadines Marina Ha Long 24/12/2026 - 02/01/2027',
    body: 'Thông báo dừng bán phòng ngày 24/12/2026 - 02/01/2027. Liên hệ sales@hotel.com, giá NET 1.200.000đ.'
  }, catalog);
  assert.equal(stop.skip, false);
  assert.equal(stop.kind, 'STOP_SALES');
  assert.equal(stop.hotelId, 'h2');
  assert.match(stop.stopDates, /24\/12\/2026/);
  assert.doesNotMatch(stop.summary, /sales@hotel\.com|NET/i, 'Must redact email and NET rate');

  const deal = watcher.classifyManual({
    subject: 'Promotion Shilla Monogram giảm 15% đặt sớm 2027',
    body: 'Chương trình ưu đãi đặc biệt cho khách nội địa FIT.'
  }, catalog);
  assert.equal(deal.skip, false);
  assert.equal(deal.kind, 'HOT_DEAL');
  assert.equal(deal.hotelId, 'h1');
});

test('v2.0: HTML & CSS fix iOS double date overlap, include Benchmark Hub, Design Studio, Post Modal & Lightbox', () => {
  const css = fs.readFileSync(path.join(ROOT, 'assets/prompt4.css'), 'utf8');
  assert.match(css, /\.date-control\s+\.date-vn\s*\{\s*display:\s*none\s*!important/, 'iOS .date-vn overlay must be hidden');
  assert.match(css, /\.tt-split\{/, '2-column benchmark layout must be styled');
  assert.match(css, /@keyframes ttKenBurns/, 'Ken Burns slider animation must be present');

  for (const file of ['index.html', 'catalog.html']) {
    const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.match(html, /meta name="times-release" content="v\d+\.\d+-(?:rc\d+|pro)"/);
    assert.match(html, /id="tt-benchmark-hub"/);
    assert.match(html, /id="tt-design-studio"/);
    assert.match(html, /id="tt-post-modal"/);
    assert.match(html, /id="tt-lightbox"/);
  }
});
