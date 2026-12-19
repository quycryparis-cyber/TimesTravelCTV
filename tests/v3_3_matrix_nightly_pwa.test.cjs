'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const read = p => fs.readFileSync(p, 'utf8');

test('v3.3 UI: 3-column regional hotel directory matrix (North/Central/South), header Home button & single-row Danh mục KS tab', () => {
  const html = read(__pRepo("index.html"));
  const p4 = read(__pRepo("assets", "prompt4.js"));
  const css = read(__pRepo("assets", "prompt4.css"));

  // Header always-visible Home button + single-row nav with Danh mục KS
  assert.match(html, /id="mast-home-btn"[^>]*>Trang chủ<\/button>/);
  assert.match(html, /data-route="catalog">Danh mục KS<\/a>/);
  assert.match(html, /id="tt-matrix-region-pills"/);

  // 3-column matrix renderer & styles
  assert.match(p4, /MIỀN BẮC/);
  assert.match(p4, /MIỀN TRUNG/);
  assert.match(p4, /MIỀN NAM/);
  assert.match(p4, /tt-matrix-grid/);
  assert.match(p4, /go\('hub',h\.id,null,\{from:'catalog'\}\)/);
  assert.match(p4, /history\.state\?\.from==='catalog'/);
  assert.match(css, /\.tt-matrix-grid\{[\s\S]*?grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(css, /\.tt-matrix-col\.north \.tt-matrix-head/);
  assert.match(css, /\.tt-matrix-col\.central \.tt-matrix-head/);
  assert.match(css, /\.tt-matrix-col\.south \.tt-matrix-head/);
});

test('v3.3 Nightly Quote: per-1-room-per-night rate on every night row and multiplied total at bottom for 2 rooms x 3 nights', async () => {
  const { quoteStay, quoteText } = await import(__pUrl("src", "PricingEngine.js"));
  const p4 = read(__pRepo("assets", "prompt4.js"));

  assert.match(p4, /Đơn giá \/ 1 phòng \/ đêm/);
  assert.match(p4, /Đơn giá \/ 1 villa \/ đêm/);
  assert.match(p4, /tt-quote-headline-sub/);

  const hotel = {
    id: 'test-hotel-2rooms',
    hotelName: 'TEST HOTEL 5*',
    status: 'PUBLISHED',
    programs: [{
      id: 'p1',
      title: 'Giá hợp đồng 2026',
      kind: 'contract',
      quoteMode: 'reference_only',
      prices: [{
        rows: [{
          room: 'Deluxe Room',
          occupancy: '2 NL',
          rates: [{
            amount: 4000000,
            unit: 'VND/room/night',
            cellStatus: 'PRICE',
            market: 'domestic',
            segment: 'FIT',
            period: { periods: [{ from: '2026-12-01', to: '2026-12-31', conflict: false }], blackouts: [], weekdayCodes: [] }
          }]
        }]
      }]
    }]
  };

  const job = { from: '2026-12-14', to: '2026-12-17', rooms: 2, adults: 4, childAges: [], market: 'domestic', segment: 'FIT', markup: 0, markupMode: 'night' };
  const res = quoteStay(hotel, job, { allowReference: true });
  assert.equal(res.ok, true);
  assert.equal(res.offers.length, 1);
  const offer = res.offers[0];
  assert.equal(offer.nights.length, 3);
  for (const n of offer.nights) {
    // Strictly 1-room/night rate (4.000.000), NOT 8.000.000!
    assert.equal(n.perUnitCustomer, 4000000);
  }
  // Multiplied total at bottom: 2 rooms x 3 nights x 4.000.000 = 24.000.000
  assert.equal(offer.customerTotal, 24000000);

  const txt = quoteText(hotel, job, offer);
  assert.match(txt, /2026-12-14: 4\.000\.000 ₫\/phòng\/đêm/);
  assert.match(txt, /Tổng giá báo khách \(2 phòng × 3 đêm\): 24\.000\.000 ₫/);
});

test('v3.3 PWA Auto-Update: controllerchange reload & visibility update check + sw.js v3.3-pro-1', () => {
  const pwa = read(__pRepo("assets", "pwa.js"));
  const sw = read(__pRepo("sw.js"));
  // v4.10: controllerchange auto-reload removed to prevent mid-session reloads; updates use mandatory 1-button version.json popup + reg.update()
  assert.match(pwa, /showForceUpdateModal/);
  assert.match(pwa, /reg\.update\(\)/);
  assert.match(sw, /v\d+\.\d+-pro-\d+/);
});
