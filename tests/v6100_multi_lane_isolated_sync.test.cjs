'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

function makeRsaFixture(kid = 'kid-v6100') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

function createMockR2() {
  const store = new Map();
  return {
    store,
    async head(k) { const h = store.get(k); return h ? { size: h.size, httpEtag: h.httpEtag } : null; },
    async put(k, bytes) {
      const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      store.set(k, { bytes: buf, size: buf.byteLength, httpEtag: '"e1"' });
    },
    async get(k) { return store.get(k) || null; }
  };
}

test('v6.10.0 [1/5]: upsertMediaThumbsLaneDoc writes isolated meta/media_thumbs with CAS retry & Zero-Wipe preservation', async () => {
  const { upsertMediaThumbsLaneDoc } = await import(repoFileUrl('functions', 'api', 'media-migrate-r2.js'));
  const edgeAuth = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));
  const vaultKey = 'vk-v6100-lane';
  const lanePath = `portal_vault/${vaultKey}/meta/media_thumbs`;

  let stored = {
    fields: {
      thumbsJson: edgeAuth.toFirestoreValue(JSON.stringify({
        'hotel-a': {
          thumbnail: 'https://ctv.timestravel.vn/api/media-img?k=a.webp',
          albumCount: 15,
          ac: 15,
          manualPhotoLock: true
        }
      }))
    },
    updateTime: '2026-12-26T00:00:00Z'
  };
  let patchCount = 0;

  const fetcher = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = String(init.method || 'GET').toUpperCase();
    assert.ok(u.pathname.includes(encodeURIComponent(vaultKey) + '/meta/media_thumbs') || u.pathname.includes(`${vaultKey}/meta/media_thumbs`));
    if (method === 'GET') {
      return new Response(JSON.stringify(stored), { status: 200 });
    }
    if (method === 'PATCH') {
      patchCount++;
      // Simulate 1 transient CAS conflict on first attempt -> must retry & succeed on attempt 2!
      if (patchCount === 1) {
        stored = { ...stored, updateTime: '2026-12-26T00:00:05Z' };
        return new Response(JSON.stringify({ error: { code: 409 } }), { status: 409 });
      }
      const parsed = JSON.parse(String(init.body || '{}'));
      stored = { fields: { ...stored.fields, ...parsed.fields }, updateTime: '2026-12-26T00:00:06Z' };
      return new Response(JSON.stringify(stored), { status: 200 });
    }
    return new Response('{}', { status: 405 });
  };

  const res = await upsertMediaThumbsLaneDoc({
    fsBase: 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents',
    vaultKey,
    saToken: 'tok-test',
    fetcher,
    updatesByHotelId: {
      'hotel-a': { thumbnail: 'https://ctv.timestravel.vn/api/media-img?k=auto-override.webp', albumCount: 22, respectManualLock: true },
      'hotel-b': { thumbnail: 'https://ctv.timestravel.vn/api/media-img?k=b.webp', albumCount: 42, hasAlbum: true, ms: 'READY' }
    }
  });

  assert.equal(res.ok, true);
  assert.equal(patchCount, 2, 'Must retry cleanly once on 409 CAS conflict');
  assert.equal(res.totalCount, 2);
  const savedMap = JSON.parse(edgeAuth.parseFirestoreDoc(stored).thumbsJson);
  assert.equal(savedMap['hotel-a'].thumbnail, 'https://ctv.timestravel.vn/api/media-img?k=a.webp', 'manualPhotoLock must protect manual cover');
  assert.equal(savedMap['hotel-a'].albumCount, 22);
  assert.equal(savedMap['hotel-b'].thumbnail, 'https://ctv.timestravel.vn/api/media-img?k=b.webp');
  assert.equal(savedMap['hotel-b'].albumCount, 42);
});

test('v6.10.0 [2/5]: mergeMediaThumbsIntoIndexItems overlays isolated Media Lane cleanly onto Hotels Price Lane (Zero-Wipe)', async () => {
  const { mergeMediaThumbsIntoIndexItems } = await import(repoFileUrl('functions', 'api', 'catalog-edge.js'));
  const indexItems = [
    { id: 'h1', hotelName: 'Bliss Hội An', minPrice: 2530000, thumbnail: 'https://old.example/a.jpg', albumCount: 10, ac: 10 },
    { id: 'h2', hotelName: 'Furama Đà Nẵng', minPrice: 4450000, thumbnail: 'https://ctv.timestravel.vn/api/media-img?k=furama.webp', albumCount: 400, ac: 400 }
  ];
  const thumbsMap = {
    h1: {
      thumbnail: 'https://ctv.timestravel.vn/api/media-img?k=bliss-r2.webp',
      cardThumbUrl: 'https://ctv.timestravel.vn/api/media-img?k=bliss-card.webp',
      albumCount: 402,
      ac: 402,
      hasAlbum: true,
      ms: 'READY',
      mh: 'mrev-999'
    },
    h2: {
      thumbnail: '',
      albumCount: 401
    }
  };

  const merged = mergeMediaThumbsIntoIndexItems(indexItems, thumbsMap);
  assert.equal(merged[0].minPrice, 2530000, 'Price Lane minPrice must be 100% preserved');
  assert.equal(merged[0].thumbnail, 'https://ctv.timestravel.vn/api/media-img?k=bliss-card.webp', 'cardThumbUrl from Media Lane takes priority');
  assert.equal(merged[0].albumCount, 402);
  assert.equal(merged[0].mh, 'mrev-999');
  assert.equal(merged[1].thumbnail, 'https://ctv.timestravel.vn/api/media-img?k=furama.webp', 'Empty thumbnail in Media Lane must NEVER blank existing thumbnail');
  assert.equal(merged[1].albumCount, 401);

  // Null/missing media_thumbs falls back seamlessly to original index items
  assert.deepEqual(mergeMediaThumbsIntoIndexItems(indexItems, null), indexItems);
});

test('v6.10.0 [3/5]: ingest_hotel_drive persists Media Lane (meta/media_thumbs) even when meta/index is locked by Hotels Price Lane (409)', async () => {
  const migMod = await import(repoFileUrl('functions', 'api', 'media-migrate-r2.js'));
  const edgeAuth = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));
  edgeAuth.clearEdgeAuthCachesForTest();
  const rsa = makeRsaFixture('kid-v6100-decouple');
  const vaultKey = 'vk-decouple';
  const r2 = createMockR2();
  let mediaThumbsSaved = null;

  const fetcher = async (url, init = {}) => {
    const s = String(url);
    const method = String(init.method || 'GET').toUpperCase();
    if (s.includes('oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 'sa-tok' }), { status: 200 });
    if (s.includes('lh3.googleusercontent.com')) return new Response(new Uint8Array(128).fill(7), { status: 200, headers: { 'Content-Type': 'image/webp' } });
    if (s.includes('portal_media/h-bliss')) {
      if (method === 'GET') return new Response('{}', { status: 404 });
      return new Response('{}', { status: 200 });
    }
    if (s.includes('/meta/media_thumbs')) {
      if (method === 'GET') return new Response('{}', { status: 404 });
      mediaThumbsSaved = JSON.parse(String(init.body || '{}'));
      return new Response(JSON.stringify(mediaThumbsSaved), { status: 200 });
    }
    if (s.includes('/meta/index')) {
      if (method === 'GET') {
        return new Response(JSON.stringify({
          fields: { itemsJson: edgeAuth.toFirestoreValue(JSON.stringify([{ id: 'h-bliss', hotelName: 'Bliss' }])) },
          updateTime: '2026-12-26T00:00:00Z'
        }), { status: 200 });
      }
      // Simulate Hotels Price Lane holding meta/index with constant 409 conflicts!
      return new Response(JSON.stringify({ error: { code: 409 } }), { status: 409 });
    }
    if (s.includes('portal_public/stamp')) return new Response('{}', { status: 200 });
    return new Response('{}', { status: 404 });
  };

  const res = await migMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/media-migrate-r2', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TT-Bridge-Secret': 'sec-6100' },
      body: JSON.stringify({
        action: 'ingest_hotel_drive',
        hotelId: 'h-bliss',
        drivePhotos: [{ id: '1PhotoDecouple000001', name: 'P1.jpg' }],
        persistToFirestore: true,
        isFinalChunk: true
      })
    }),
    env: {
      FIREBASE_PROJECT_ID: 'timestravelctv',
      FB_SA_CLIENT_EMAIL: 'bot@timestravelctv.iam.gserviceaccount.com',
      FB_SA_PRIVATE_KEY: rsa.pem,
      CTV_VAULT_KEY: vaultKey,
      TT_BRIDGE_HMAC_SECRET: 'sec-6100',
      R2_PUBLIC_BASE: 'https://ctv.timestravel.vn/api/media-img',
      TT_MEDIA_R2: r2
    },
    fetcher
  });

  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.ok, true);
  assert.equal(j.mediaThumbsUpdated, true, 'Isolated Media Lane MUST succeed independently');
  assert.equal(j.indexUpdated, false, 'Blocked meta/index mirror MUST NOT fail the Media Lane request');
  assert.ok(mediaThumbsSaved, 'meta/media_thumbs document must be written');
  const map = JSON.parse(edgeAuth.parseFirestoreDoc(mediaThumbsSaved).thumbsJson);
  assert.equal(map['h-bliss'].albumCount, 1);
  assert.match(map['h-bliss'].thumbnail, /1PhotoDecouple000001\.webp/);
});

test('v6.10.0 [4/5]: scripts/gas_nguon_hang_autosync.gs uses isolated CacheService lane lease mutex (zero ScriptLock)', () => {
  const src = fs.readFileSync(resolveRepo('scripts', 'gas_nguon_hang_autosync.gs'), 'utf8');
  assert.match(src, /ttNguonHangAcquireLaneLock_/);
  assert.match(src, /TT_NH_LANE_LOCK_/);
  assert.match(src, /ttNguonHangReleaseLaneLock_/);
  assert.doesNotMatch(src, /LockService\.getScriptLock\(\)/, 'Standalone Nguon Hang autosync must NOT share global ScriptLock');
});

test('v6.10.0 [5/5]: PWA 6-file version sync & zero Ops files in sw.js URLS', () => {
  const ver = JSON.parse(fs.readFileSync(resolveRepo('version.json'), 'utf8')).version;
  assert.match(ver, /^6\.10\.\d+$/);
  const sw = fs.readFileSync(resolveRepo('sw.js'), 'utf8');
  assert.ok(sw.includes(`timestravel-ctv-vendor-v${ver}`), `sw.js VENDOR_CACHE must match v${ver}`);
  assert.ok(sw.includes(`'v${ver}'`), `sw.js VERSIONS must contain 'v${ver}'`);
  assert.doesNotMatch(sw, /src\/views\/ops\//, 'Zero Ops views allowed in public sw.js precache URLS');
  assert.ok(fs.readFileSync(resolveRepo('assets', 'pwa.js'), 'utf8').includes(`APP_VERSION='${ver}'`));
  assert.ok(fs.readFileSync(resolveRepo('src', 'utils', 'lazyVendor.js'), 'utf8').includes(`VENDOR_VER = '${ver}'`));
  assert.ok(fs.readFileSync(resolveRepo('index.html'), 'utf8').includes(`?v=v${ver}`));
  assert.ok(fs.readFileSync(resolveRepo('catalog.html'), 'utf8').includes(`?v=v${ver}`));
});
