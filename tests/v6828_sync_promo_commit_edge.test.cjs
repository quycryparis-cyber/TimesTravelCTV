const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');

test('v6.8.28 [1/4]: catalog-edge Global KV Epoch invalidates VN PoP when GAS hits US PoP', async () => {
  const edgeMod = await import('../functions/api/catalog-edge.js');
  const { onRequestGet, onRequestPost, clearCatalogEdgeCacheForTest } = edgeMod;
  clearCatalogEdgeCacheForTest();

  const kvStore = new Map();
  const sharedKv = {
    async get(k) { return kvStore.has(k) ? kvStore.get(k) : null; },
    async put(k, v) { kvStore.set(k, String(v)); }
  };

  const makeMockEdgeCache = () => {
    const store = new Map();
    return {
      async match(req) {
        const hit = store.get(req.url);
        return hit ? hit.clone() : null;
      },
      async put(req, res) { store.set(req.url, res.clone()); },
      async delete(req) { return store.delete(req.url); }
    };
  };

  const usPopCache = makeMockEdgeCache();
  const vnPopCache = makeMockEdgeCache();
  let currentPublicHash = 'pub-v1';

  const fakeEnv = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'test@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: 'unused-with-custom-fetcher',
    CTV_VAULT_KEY: 'a'.repeat(64),
    TT_BRIDGE_HMAC_SECRET: 'test-bridge-secret-0123456789abcdef',
    TT_SEC_KV: sharedKv
  };

  const mockFetcher = async (url) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('/portal_public/stamp')) {
      return new Response(JSON.stringify({
        fields: {
          publicHash: { stringValue: currentPublicHash },
          updatedAt: { stringValue: '2026-12-23T08:00:00Z' }
        }
      }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 404 });
  };

  // Generate a temporary RSA keypair so getCachedGoogleSaAccessToken signs JWT cleanly
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  fakeEnv.FB_SA_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' });

  // 1. VN PoP caches stamp v1
  const r1 = await onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=stamp'),
    env: fakeEnv,
    fetcher: mockFetcher,
    edgeCache: vnPopCache
  });
  assert.equal(r1.status, 200);
  const d1 = await r1.json();
  assert.equal(d1.publicStamp.publicHash, 'pub-v1');

  // 2. Simulate Firestore update + GAS US server posting invalidate to US PoP (NOT VN PoP!)
  currentPublicHash = 'pub-v2-fresh-331';
  const bodyStr = JSON.stringify({ action: 'invalidate', hotelId: '' });
  const nowSec = Math.floor(Date.now() / 1000);
  const nonce = 'nonce-' + crypto.randomBytes(8).toString('hex');
  const bodyHash = crypto.createHash('sha256').update(bodyStr).digest('hex');
  const canonical = `${nowSec}\n${nonce}\ncatalog_invalidate\n${bodyHash}`;
  const sig = crypto.createHmac('sha256', fakeEnv.TT_BRIDGE_HMAC_SECRET).update(canonical).digest('hex');

  const invRes = await onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TT-Timestamp': String(nowSec),
        'X-TT-Nonce': nonce,
        'X-TT-Signature': sig
      },
      body: bodyStr
    }),
    env: fakeEnv,
    edgeCache: usPopCache,
    nowMs: Date.now()
  });
  assert.equal(invRes.status, 200);
  const invJson = await invRes.json();
  assert.equal(invJson.ok, true);
  assert.ok(invJson.edgeEpoch && invJson.edgeEpoch !== '0', 'must bump global KV epoch');

  // 3. Simulate fresh isolate on VN PoP (VN PoP edgeCache STILL holds old stamp:anon key, but reads new KV epoch!)
  clearCatalogEdgeCacheForTest();
  const r2 = await onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=stamp'),
    env: fakeEnv,
    fetcher: mockFetcher,
    edgeCache: vnPopCache
  });
  assert.equal(r2.status, 200);
  const d2 = await r2.json();
  assert.equal(d2.publicStamp.publicHash, 'pub-v2-fresh-331', 'VN PoP must serve fresh data via global KV epoch');
});

test('v6.8.28 [2/4]: isSurchargeColumn keeps COMMIT 2026 header with inbound surcharge note & blocks real surcharge columns', async () => {
  const { isSurchargeColumn } = await import('../src/PricingEngine.js');

  assert.equal(
    isSurchargeColumn(
      'COMMIT 2026 Thị trường: khách du lịch Nội địa, Người nước ngoài sinh sống tại Việt Nam (khách inbound phụ thu thêm 100,000vnd/phòng/đêm trên bảng giá dưới đây)',
      null
    ),
    false,
    'COMMIT 2026 header with parenthetical inbound surcharge note must remain a valid room-rate column'
  );
  assert.equal(
    isSurchargeColumn('GIÁ NGÀY ĐẶC BIỆT Y-2026 AUG: 29+30+31 SEP: 01 DEC: 31 (YÊU CẦU TỐI THIỂU 2 ĐÊM)', null),
    false
  );
  assert.equal(
    isSurchargeColumn('GIÁ TỪ 01/12-31/12/2026 · KHUYẾN MÃI Ở TỪ 2 ĐÊM · 2 đêm liên tiếp', null),
    false
  );
  // Real surcharge columns must STILL be blocked
  assert.equal(isSurchargeColumn('PHỤ THU GIƯỜNG PHỤ / EXTRA BED', null), true);
  assert.equal(isSurchargeColumn('Phụ thu trẻ em 6-11 tuổi', null), true);
  assert.equal(isSurchargeColumn('Gala Dinner 31/12', null), true);
  assert.equal(isSurchargeColumn('Cut-Off Days', null), true);
});

test('v6.8.28 [3/4]: parseFlexibleDateSpans parses English month abbreviations (AUG: 29+30+31 SEP: 01 DEC: 31) and 29+30+31/8', async () => {
  const { parseFlexibleDateSpans } = await import('../src/PricingEngine.js');

  const s1 = parseFlexibleDateSpans('GIÁ NGÀY ĐẶC BIỆT Y-2026 AUG: 29+30+31 SEP: 01 DEC: 31 (YÊU CẦU TỐI THIỂU 2 ĐÊM)', { fallbackYear: 2026 });
  const dates1 = s1.map(x => x.from);
  assert.ok(dates1.includes('2026-08-29'));
  assert.ok(dates1.includes('2026-08-30'));
  assert.ok(dates1.includes('2026-08-31'));
  assert.ok(dates1.includes('2026-09-01'));
  assert.ok(dates1.includes('2026-12-31'));

  const s2 = parseFlexibleDateSpans('LỄ TẾT 29+30+31/8 1/9 31/12', { fallbackYear: 2026 });
  const dates2 = s2.map(x => x.from);
  assert.ok(dates2.includes('2026-08-29'));
  assert.ok(dates2.includes('2026-08-30'));
  assert.ok(dates2.includes('2026-08-31'));
  assert.ok(dates2.includes('2026-09-01'));
  assert.ok(dates2.includes('2026-12-31'));
});

test('v6.8.28 [4/4]: healHotelProgramsV68 recovers inline COMMIT 2026 table from sheetMirror when GAS dropped it', async () => {
  const { healHotelProgramsV68 } = await import('../src/PricingEngine.js');

  const hotelFixture = {
    id: 'test-silkpath-commit',
    hotelName: 'Silk Path Grand Sapa Resort & Spa 5*',
    stayPeriod: '01/01/2026 - 31/12/2026',
    programs: [
      {
        id: 'p-promo',
        title: 'CHƯƠNG TRÌNH PROMOTION',
        kind: 'promo',
        prices: [
          {
            rows: [
              {
                room: 'Balcony Classic Garden',
                occupancy: '2 NL',
                rates: [{ amount: 2490000, unit: 'VND/room/night', colLabel: 'GIÁ TỪ 01/12-31/12/2026 · CN - T5', cellStatus: 'PRICE' }]
              }
            ]
          }
        ]
      }
    ],
    sheetMirror: {
      mv: 2,
      blocks: [
        { type: 'program_banner', text: 'CHƯƠNG TRÌNH PROMOTION' },
        {
          type: 'table',
          hr: 1,
          rows: [
            [{ c: 0, t: 'HẠNG PHÒNG' }, { c: 1, t: 'SỐ KHÁCH' }, { c: 2, t: 'GIÁ TỪ 01/12-31/12/2026 · CN - T5' }],
            [{ c: 0, t: 'Balcony Classic Garden' }, { c: 1, t: '2 NL' }, { c: 2, t: '2.490.000', n: 2490000 }]
          ]
        },
        { type: 'section_header', text: 'CHƯƠNG TRÌNH DỊCH VỤ BAO GỒM VÀ CHÍNH SÁCH NHƯ HỢP ĐỒNG ƯU ĐÃI HỢP ĐỒNG KHÔNG ÁP DỤNG CHO PROMOTION' },
        {
          type: 'table',
          hr: 1,
          rows: [
            [
              { c: 0, t: 'HẠNG PHÒNG' },
              { c: 1, t: 'SỐ KHÁCH TỐI ĐA/PHÒNG' },
              { c: 2, t: 'COMMIT 2026 Thị trường: khách du lịch Nội địa, Người nước ngoài sinh sống tại Việt Nam (khách inbound phụ thu thêm 100,000vnd/phòng/đêm trên bảng giá dưới đây)' },
              { c: 3, t: 'LỄ TẾT 29+30+31/8 1/9 31/12' }
            ],
            [
              { c: 0, t: 'Balcony Classic Garden' },
              { c: 1, t: '2 NL' },
              { c: 2, t: '2.150.000', n: 2150000 },
              { c: 3, t: '3.650.000', n: 3650000 }
            ],
            [
              { c: 0, t: 'Bungalow' },
              { c: 1, t: '4 NL' },
              { c: 2, t: '8.200.000', n: 8200000 },
              { c: 3, t: '9.900.000', n: 9900000 }
            ]
          ]
        }
      ]
    }
  };

  const healed = healHotelProgramsV68(hotelFixture);
  assert.equal(healed.programs.length, 2, 'must recover inline COMMIT 2026 without duplicating existing PROMOTION');
  const commitProg = healed.programs.find(p => p.kind === 'commit');
  assert.ok(commitProg, 'must classify recovered table as commit');
  const rooms = commitProg.prices[0].rows.map(r => r.room);
  assert.deepEqual(rooms, ['Balcony Classic Garden', 'Bungalow']);
  assert.equal(commitProg.prices[0].rows[0].rates[0].amount, 2150000);
});
