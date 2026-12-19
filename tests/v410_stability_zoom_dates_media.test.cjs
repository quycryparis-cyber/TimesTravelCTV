'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = p => fs.readFileSync(p, 'utf8');

test('v4.10 Stability & Session-Only Login: no visibilitychange refresh/reload, sessionStorage & browserSessionPersistence enforced', () => {
  const p4 = read(__pRepo("assets", "prompt4.js"));
  const pwa = read(__pRepo("assets", "pwa.js"));
  const p5 = read(__pRepo("assets", "pilot5.js"));
  const rc = read(__pRepo("src", "RequestClient.js"));

  // Never trigger DOM-destroying refresh() on visibilitychange or 20s polling
  assert.doesNotMatch(p4, /visibilitychange',\(\)=>\{if\(document\.visibilityState==='visible'\)refresh\(\);\}\)/);
  assert.doesNotMatch(p4, /setInterval\(\(\)=>\{if\(document\.visibilityState==='visible'\)refresh\(\);\},20000\)/);
  assert.match(p4, /refresh\(false,\{background:true\}\)/);

  // Never auto-reload on SW controllerchange mid-session
  assert.doesNotMatch(pwa, /controllerchange',\(\)=>\{[\s\S]*?location\.reload\(\)/);

  // Session-only login persistence (closing tab or Web App requires fresh login)
  assert.match(p4, /source\.storage=sessionStorage/);
  assert.match(rc, /this\.mod\.browserSessionPersistence/);
  assert.doesNotMatch(rc, /remember\?this\.mod\.browserLocalPersistence/);
  assert.match(p5, /sessionStorage\.getItem\(SESSION_HINT_KEY\)/);
  assert.match(p5, /sessionStorage\.setItem\(SESSION_HINT_KEY/);
});

test('v4.10->v5.2 Ticket/Flight Search Hide, Native 1:1 Mirror & Clean 2-Tab Bar', () => {
  const css = read(__pRepo("assets", "prompt4.css"));
  const bh = read(__pRepo("src", "views", "BenchmarkHub.js"));

  // v5.2.0: Fullscreen modal & Xem toàn bảng giá removed in favor of inline True 1:1 Mirror Engine
  assert.match(bh, /renderSheetMirrorTable/);
  assert.doesNotMatch(bh, /Xem toàn bảng giá/);

  // Hotel search bar & "0 khách sạn" hidden on Vé máy bay & Vé vui chơi
  assert.match(bh, /const hideHotelSearch = state\.tab === 'tickets' \|\| state\.tab === 'flights_link'/);
  assert.match(css, /\.tt-split\.tt-split-full \.tt-split-left\{display:none !important\}/);

  // v5.2.0: Detail tab bar simplified to Bảng giá & Chính sách + Album ảnh (N)
  assert.doesNotMatch(bh, /Mở Album gốc/);
  assert.doesNotMatch(bh, /Sao chép link ảnh/);
});

test('v4.10 Angel Beach (01/09 - 31/12 under HỢP ĐỒNG 2026) & =HYPERLINK() album extraction in Parser.gs + PricingEngine.js + SyncEngine.gs', async () => {
  // 1. Parser.gs structuredPeriod inherits year 2026 / 2027 for year-less dd/mm - dd/mm
  const parser = require(__pWork("RC6", "SOURCE-PRIVATE", "gas", "Parser.gs"));
  const sp2026 = parser.structuredPeriod(['01/09 – 31/12'], 2026);
  assert.deepEqual(sp2026.periods, [{ from: '2026-09-01', to: '2026-12-31', conflict: false }]);

  const sp2027 = parser.structuredPeriod(['MÙA THẤP ĐIỂM · 01/01 – 28/02 03/09 – 31/12'], 2027);
  assert.deepEqual(sp2027.periods, [
    { from: '2027-01-01', to: '2027-02-28', conflict: false },
    { from: '2027-09-03', to: '2027-12-31', conflict: false }
  ]);

  // 2. PricingEngine.js quotes Angel Beach on 2026-12-24 even on legacy empty-period JSON + flags holiday surcharge note!
  const { quoteStay } = await import(__pUrl("src", "PricingEngine.js"));
  const angelMock = {
    id: '548b4915dd309337799865478f436373',
    hotelName: 'ANGEL BEACH HOTEL 4*',
    status: 'PUBLISHED',
    updatedAt: new Date().toISOString(),
    programs: [{
      title: 'HỢP ĐỒNG 2026',
      kind: 'contract',
      quoteMode: 'reference_only',
      prices: [{
        rows: [{
          room: 'STANDARD NO WINDOW',
          occupancy: '2 NL',
          rates: [
            { amount: 750000, unit: 'VND/room/night', colLabel: '01/09 – 31/12', cellStatus: 'PRICE', period: { periods: [], blackouts: [], days: '', weekdayCodes: [] } },
            { amount: null, unit: null, displayText: 'Phụ thu 250,000/đêm/phòng', colLabel: 'LỄ TẾT 24/12/2026 – 25/12/2026', cellStatus: 'TEXT_BENEFIT', period: { periods: [{ from: '2026-12-24', to: '2026-12-25', conflict: false }], blackouts: [], days: '', weekdayCodes: [] } }
          ]
        }]
      }],
      includes: [], children: [], surcharges: [], conditions: [], notes: []
    }]
  };
  const q = quoteStay(angelMock, { from: '2026-12-24', to: '2026-12-25', rooms: 1, adults: 2, childAges: [], market: 'domestic', segment: 'FIT', markup: 0, markupMode: 'night' }, { allowReference: true, approved: true, stale: false });
  assert.equal(q.offers.length, 1, 'Angel Beach 2026-12-24 MUST quote cleanly!');
  assert.equal(q.offers[0].customerTotal, 750000);
  assert.equal(q.offers[0].surchargeUnconfirmed, true);
  assert.ok(q.offers[0].surcharges.some(s => /250,000/.test(s)), 'Holiday surcharge note must be attached');

  // 3. SyncEngine.gs reads =HYPERLINK() formulas for Album URLs & MergedCode.gs compiles cleanly
  const syncSrc = read(__pWork("RC6", "SOURCE-PRIVATE", "gas", "SyncEngine.gs"));
  assert.ok(syncSrc.includes('HYPERLINK'), 'SyncEngine must parse =HYPERLINK() formulas');
  assert.match(syncSrc, /topRng\.getFormulas\(\)/);
  const merged = read(__pWork("RC6", "SOURCE-PRIVATE", "gas", "MergedCode.gs"));
  new vm.Script(merged, { filename: 'MergedCode.gs' });
  assert.match(merged, /function SYNC_V52_SPOT_CHECK_NOW\(\)/);
});
