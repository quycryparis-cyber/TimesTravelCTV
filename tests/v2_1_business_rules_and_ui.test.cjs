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

test('v2.1: Zero emoji icons and zero technical status banners across all public HTML and JS files', () => {
  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}]/u;
  const walk = (d) => {
    let out = [];
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      if (['.git', '_work', 'node_modules', 'tests'].includes(ent.name)) continue;
      const full = path.join(d, ent.name);
      if (ent.isDirectory()) out = out.concat(walk(full));
      else if (/\.(html|js)$/i.test(ent.name)) out.push(full);
    }
    return out;
  };
  for (const f of walk(ROOT)) {
    const content = fs.readFileSync(f, 'utf8');
    assert.equal(emojiRx.test(content), false, 'Emoji found in public file: ' + f);
  }
  for (const htmlFile of ['index.html', 'catalog.html']) {
    const html = fs.readFileSync(path.join(ROOT, htmlFile), 'utf8');
    assert.doesNotMatch(html, /id="tt-gate-mode"/, 'Technical Firebase status pill must be removed');
    assert.doesNotMatch(html, /id="p5-auth-mode-badge"/, 'Technical auth badge must be removed');
    assert.match(html, /id="gate-tab-admin"/, 'Admin tab must be on login screen');
    assert.match(html, /id="tt-design-open"/, 'Design button must be present');
    assert.match(html, /id="tt-ai-connect-open"/, 'AI & Email connect button must be present');
  }
});

test('v2.1: Business rules 1A-2B-3A-4A-5A-6B exact verification in PricingEngine', async () => {
  const { quoteStay, quoteText, QUOTE_CLOSING } = await import(pathToFileURL(path.join(ROOT, 'src/PricingEngine.js')).href);

  const hotel = {
    id: 'h1',
    hotelName: 'Resort Test 5*',
    status: 'PUBLISHED',
    programs: [{
      title: 'Giá Hợp Đồng 2026',
      kind: 'contract',
      quoteMode: 'reference_only',
      includes: [{ text: 'Ăn sáng buffet' }],
      children: [{ text: 'Trẻ 6-11 tuổi phụ thu theo bảng' }],
      surcharges: [],
      conditions: [],
      prices: [{
        rows: [
          {
            room: 'Deluxe Twin',
            occupancy: '',
            rates: [{ amount: 1500000, unit: '', cellStatus: 'PRICE', market: null, segment: null, period: { periods: [{ from: '2026-01-01', to: '2026-12-31', conflict: false }], blackouts: [], weekdayCodes: [] } }]
          },
          {
            room: '2-Bedroom Pool Villa',
            occupancy: '4 người lớn',
            rates: [{ amount: 6800000, unit: '', cellStatus: 'PRICE', market: null, segment: null, period: { periods: [{ from: '2026-01-01', to: '2026-12-31', conflict: false }], blackouts: [], weekdayCodes: [] } }]
          }
        ]
      }]
    }]
  };

  // 1A + 2B + 3A: Standard room exact price (no auto markup), VND/room/night, Domestic/FIT default
  const r1 = quoteStay(hotel, { from: '2026-12-29', to: '2026-12-31', rooms: 1, adults: 2, ages: [], market: 'domestic', segment: 'FIT', margin: 0, marginType: 'total' }, { allowReference: true });
  assert.equal(r1.ok, true);
  const std = r1.offers.find(o => o.room === 'Deluxe Twin');
  assert.equal(std.customerTotal, 3000000, '1A: Must keep exact Sheet 3 price');
  assert.equal(std.unit, 'VND/room/night', '2B: Standard room defaults to VND/room/night');
  const villa = r1.offers.find(o => o.room === '2-Bedroom Pool Villa');
  assert.equal(villa.unit, 'VND/villa/night', '2B: Villa auto-defaults to VND/villa/night');

  // 3A: Default domestic/FIT must NOT match inbound
  const rInbound = quoteStay(hotel, { from: '2026-12-29', to: '2026-12-31', rooms: 1, adults: 2, ages: [], market: 'inbound', segment: 'FIT', margin: 0, marginType: 'total' }, { allowReference: true });
  assert.equal(rInbound.ok, false, '3A: Unspecified table defaults to domestic/FIT, not inbound');

  // 4A: Stay spanning 2026-12-30 -> 2027-01-02 (2 valid 2026 nights + 1 missing 2027 night)
  const r4a = quoteStay(hotel, { from: '2026-12-30', to: '2027-01-02', rooms: 1, adults: 2, ages: [], market: 'domestic', segment: 'FIT', margin: 0, marginType: 'total' }, { allowReference: true });
  assert.equal(r4a.ok, false, '4A: Must NOT emit full total when 1 night is missing');
  assert.ok(r4a.partialOffers.length >= 1, '4A: Must return partialOffers with valid nights');
  const po = r4a.partialOffers.find(o => o.room === 'Deluxe Twin');
  assert.equal(po.customerTotal, null, '4A: Partial stay must NOT show trip total');
  assert.equal(po.nights[0].customerPrice, 1500000);
  assert.equal(po.nights[1].customerPrice, 1500000);
  assert.equal(po.nights[2].needsCheck, true);
  assert.equal(po.nights[2].label, 'Cần kiểm tra giá');

  // 5A: Valid nights + child with unknown surcharge -> base total + mandatory note in offer & copy text
  const r5a = quoteStay(hotel, { from: '2026-12-29', to: '2026-12-31', rooms: 1, adults: 2, ages: [8], market: 'domestic', segment: 'FIT', margin: 0, marginType: 'total' }, { allowReference: true });
  assert.equal(r5a.ok, true);
  const o5a = r5a.offers.find(o => o.room === 'Deluxe Twin');
  assert.equal(o5a.surchargeUnconfirmed, true);
  assert.equal(o5a.customerTotal, 3000000);
  const copyStr = quoteText(hotel, { from: '2026-12-29', to: '2026-12-31', rooms: 1 }, o5a);
  assert.match(copyStr, /Tổng tiền phòng cơ bản/);
  assert.match(copyStr, /Chưa gồm phụ thu cần xác nhận/);
  assert.ok(copyStr.includes(QUOTE_CLOSING));

  // 2B: Cruise / Combo missing explicit occupancy must NOT apply standard room default
  const cruise = { id: 'c1', hotelName: 'Du thuyền Ambassador 5*', status: 'PUBLISHED', programs: [{ title: 'Combo 2N1Đ', kind: 'package', quoteMode: 'reference_only', prices: [{ rows: [{ room: 'Deluxe Cabin', occupancy: '', rates: [{ amount: 3500000, unit: '', cellStatus: 'PRICE', period: { periods: [{ from: '2026-01-01', to: '2026-12-31' }] } }] }] }] }] };
  const rCruise = quoteStay(cruise, { from: '2026-12-29', to: '2026-12-30', rooms: 1, adults: 2, ages: [], market: 'domestic', segment: 'FIT', margin: 0, marginType: 'total' }, { allowReference: true });
  assert.equal(rCruise.ok, false, '2B: Cruise/Combo missing explicit occupancy must require separate check');
});

test('v2.1: Search & suggestCatalog show ALL 27+ provinces (not capped at 4) and expand PQ/DN/TQ abbreviations', async () => {
  const { suggestCatalog, catalogView } = await import(pathToFileURL(path.join(ROOT, 'src/PortalData.js')).href);
  const provinces = ['Hà Nội', 'Hạ Long', 'Quảng Ninh', 'Hải Phòng', 'Ninh Bình', 'Sa Pa', 'Tuyên Quang', 'Đà Nẵng', 'Hội An', 'Huế', 'Nha Trang', 'Đà Lạt', 'Phú Quốc', 'Côn Đảo', 'Vũng Tàu - Hồ Tràm'];
  const items = provinces.map((p, i) => ({ id: 'h' + i, hotelName: 'Resort ' + p, province: p, area: 'Miền Trung', status: 'PUBLISHED' }));
  const allSug = suggestCatalog(items, '');
  assert.equal(allSug.provinces.length, provinces.length, 'Must return ALL provinces, never truncated to 4');
  const pqHits = catalogView(items, { q: 'PQ' });
  assert.ok(pqHits.some(x => x.province === 'Phú Quốc'), 'Typing PQ must match Phú Quốc');
  const tqHits = catalogView(items, { q: 'TQ' });
  assert.ok(tqHits.some(x => x.province === 'Tuyên Quang'), 'Typing TQ must match Tuyên Quang');
});

test('v2.1: Universal AI Webhook (aiPublishDeal) rejects unauthorized key and accepts valid key', () => {
  const gasDir = __pWork("RC6", "SOURCE-PRIVATE", "gas");
  if (!fs.existsSync(gasDir)) return;
  const secretKey = 'TTAI_valid_webhook_secret_key_12345678';
  const props = new Map([
    ['CTV_MODE', 'FULL_COPY'],
    ['CTV_QA_BOOK', 'fake-Book-1234567890'],
    ['CTV_PRODUCTION_BOOK', 'fake-Prod-1234567890'],
    ['CTV_ALLOWLIST', 'ALL_CATALOG'],
    ['CTV_SECRET', 'v21-test-secret-key-32-chars-minimum'],
    ['CTV_AI_WEBHOOK_HASH', crypto.createHash('sha256').update(secretKey).digest('hex')]
  ]);
  const appended = [];
  const inboxTab = { getLastRow: () => 1, isSheetHidden: () => true, hideSheet() {}, getRange: () => ({ setValues() {}, getValues: () => [] }), appendRow: r => appended.push(r) };
  const book = { getName: () => 'TEST RC1 - Book', getId: () => props.get('CTV_QA_BOOK'), getSheets: () => [inboxTab], getSheetByName: n => n === '_EMAIL_INBOX_DEALS' ? inboxTab : null, insertSheet: () => inboxTab };
  const ctx = vm.createContext({
    Date, console: { warn() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props.get(k) ?? null, setProperty: (k, v) => props.set(k, String(v)) }) },
    Utilities: {
      computeDigest: (_, x) => [...crypto.createHash('sha256').update(x).digest()],
      computeHmacSha256Signature: (x, k) => [...crypto.createHmac('sha256', k).update(x).digest()],
      DigestAlgorithm: { SHA_256: 1 }, Charset: { UTF_8: 1 }, getUuid: crypto.randomUUID
    },
    SpreadsheetApp: { openById: () => book, flush() {} },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) }
  });
  for (const f of ['Config', 'FirestoreSync', 'GmailDealWatcher', 'SyncEngine', 'WebAppApi']) {
    vm.runInContext(fs.readFileSync(path.join(gasDir, f + '.gs'), 'utf8'), ctx);
  }
  const post = (body) => { ctx.e = { parameter: {}, postData: { contents: JSON.stringify(body) } }; return vm.runInContext("CTVWeb.handle('POST', e)", ctx); };
  assert.equal(post({ action: 'aiPublishDeal', webhookKey: 'wrong_key_12345678', kind: 'HOT_DEAL', title: 'Test', summary: 'Test' }).status, 401);
  const ok = post({ action: 'aiPublishDeal', webhookKey: secretKey, kind: 'STOP_SALES', hotelName: 'Citadines', title: 'Stop Sales 31/12', summary: 'Dừng bán 31/12. Liên hệ a@b.com', source: 'claude-agent' });
  assert.equal(ok.status, 200);
  assert.equal(ok.deal.kind, 'STOP_SALES');
  assert.doesNotMatch(ok.deal.summary, /a@b\.com/);
  assert.equal(appended.length, 1);
});
