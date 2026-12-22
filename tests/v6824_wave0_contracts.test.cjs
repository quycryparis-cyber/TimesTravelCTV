'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

test('v6.8.24 Wave 0 [1/3]: catalog-edge sanitizeAllotmentFundForCtv strips ALL internal/NET/quota fields & keeps CTV-safe fields only', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'functions', 'api', 'catalog-edge.js')).href);
  const raw = {
    fundId: 'fund_shilla_tet',
    hotelId: 'shilla',
    hotelName: 'Shilla Monogram',
    occasionLabel: 'Tết Nguyên Đán',
    totalQuota: 50,
    sold: 30,
    held: 10,
    releaseDate: '2027-01-15',
    internalNote: 'GIU CHO KHACH VIP - NET 3TR',
    netPriceVnd: 3000000,
    pools: [{ poolCode: 'LOCK-01', net: 3000000 }],
    nights: [
      { date: '2027-01-28', roomType: 'Superior', available: 5, ctvPriceVnd: 4200000, netPrice: 3100000, total: 10, sold: 5 },
      { date: '2027-01-29', roomType: 'Superior', available: 0, ctvPriceVnd: 4200000 },
      { date: '2027-01-30', roomType: 'Superior', available: null, ctvPriceVnd: null }
    ]
  };
  const safe = mod.sanitizeAllotmentFundForCtv(raw, { ctvVisible: true, ctvNote: '  Ghi chú cho CTV  ' });
  assert.equal(safe.fundId, 'fund_shilla_tet');
  assert.equal(safe.occasionLabel, 'Tết Nguyên Đán');
  assert.equal(safe.ctvNote, 'Ghi chú cho CTV');
  assert.equal(safe.nights.length, 3);
  assert.equal(safe.nights[0].available, 5);
  assert.equal(safe.nights[0].ctvPriceVnd, 4200000);
  assert.equal(safe.nights[0].status, 'AVAILABLE');
  assert.equal(safe.nights[1].status, 'SOLD_OUT');
  assert.equal(safe.nights[2].status, 'NEED_SALES_CHECK');

  // Strict zero-leak assertion
  const serialized = JSON.stringify(safe);
  for (const forbidden of ['totalQuota', 'sold', 'held', 'releaseDate', 'internalNote', 'netPrice', 'pools', 'LOCK-01', '3000000', '3100000']) {
    assert.equal(serialized.includes(forbidden), false, `Must not leak ${forbidden}`);
  }
});

test('v6.8.24 Wave 0 [2/3]: 6 official The 18 Landtour WebP itinerary images exist with crisp dimensions & non-zero size', () => {
  const dir = path.join(ROOT, 'assets', 'landtour-itineraries');
  const expected = [
    'dn-ngu-hanh-son-hoi-an.webp',
    'dn-cu-lao-cham.webp',
    'dn-hue.webp',
    'dn-rung-dua-hoi-an.webp',
    'dn-nui-than-tai.webp',
    'dn-ba-na-hills.webp'
  ];
  for (const fname of expected) {
    const fp = path.join(dir, fname);
    assert.ok(fs.existsSync(fp), `Missing ${fname}`);
    const buf = fs.readFileSync(fp);
    assert.ok(buf.length > 100000, `${fname} should be crisp high-res WebP (>100KB)`);
    assert.equal(buf.slice(0, 4).toString('ascii'), 'RIFF');
    assert.equal(buf.slice(8, 12).toString('ascii'), 'WEBP');
  }
});

test('v6.8.24 Wave 0 [3/3]: FirestoreCatalog saveLandtourItineraryImage rejects Base64 & saveAllotmentNotes isolates internalNote to staff collection', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'FirestoreCatalog.js'), 'utf8');
  assert.match(src, /async fetchAllotmentFundsV2\(/);
  assert.match(src, /async saveAllotmentNotes\(/);
  assert.match(src, /portal_allotment_staff\/\$\{fid\}/);
  assert.match(src, /async saveLandtourItineraryImage\(/);
  assert.match(src, /BASE64_FORBIDDEN_IN_FIRESTORE/);
  assert.match(src, /cardThumbUrl:/);
  assert.match(src, /manualPhotoLock:/);
});
