'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const REPO = path.resolve(__dirname, '..');
const pUrl = (...parts) => pathToFileURL(path.join(REPO, ...parts)).href;

function createMockR2() {
  const store = new Map();
  let putCalls = 0;
  let getCalls = 0;
  return {
    store,
    get putCalls() { return putCalls; },
    get getCalls() { return getCalls; },
    async head(key) {
      const hit = store.get(key);
      return hit ? { size: hit.size, httpEtag: hit.httpEtag } : null;
    },
    async put(key, bytes, opts = {}) {
      putCalls++;
      const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      store.set(key, {
        bytes: buf,
        size: buf.byteLength,
        httpEtag: `"etag-${key.length}-${buf.byteLength}"`,
        httpMetadata: opts.httpMetadata || {},
        async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); }
      });
    },
    async get(key) {
      getCalls++;
      return store.get(key) || null;
    },
    async delete(key) {
      store.delete(key);
    }
  };
}

function createMockCache() {
  const map = new Map();
  return {
    map,
    async match(req) {
      const hit = map.get(req.url);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      map.set(req.url, res.clone());
    },
    async delete(req) {
      return map.delete(req.url);
    }
  };
}

test('v6.8.33 [1/4]: canonicalPhotoDedupeKey maps raw Drive URL and R2 drive/<id>.jpg URL to identical gdrive:<id> key (0 duplicates)', async () => {
  const { canonicalPhotoDedupeKey, dedupePhotoUrls } = await import(pUrl('src', 'utils', 'HotelPhotoStandards.js'));
  const driveId = '1dy01hJ2AwP1PmI70XCwcuT4b8mU3r11C';
  const rawLh3 = `https://lh3.googleusercontent.com/d/${driveId}=w1200`;
  const r2Url = `https://ctv.timestravel.vn/api/media-img?k=drive%2F${driveId}.webp`;
  const proxyUrl = `https://ctv.timestravel.vn/api/media-img?driveId=${driveId}&w=1200`;

  assert.equal(canonicalPhotoDedupeKey(rawLh3), `gdrive:${driveId}`);
  assert.equal(canonicalPhotoDedupeKey(r2Url), `gdrive:${driveId}`);
  assert.equal(canonicalPhotoDedupeKey(proxyUrl), `gdrive:${driveId}`);

  const deduped = dedupePhotoUrls([r2Url, rawLh3, proxyUrl]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0], r2Url);
});

test('v6.8.33 [2/4]: media-img auto-mirrors drive/<id>.jpg and ?driveId=<id> into R2 on first miss, then serves straight from R2', async () => {
  const imgMod = await import(pUrl('functions', 'api', 'media-img.js'));
  const r2 = createMockR2();
  const edgeCache = createMockCache();
  const driveId = '1dy01hJ2AwP1PmI70XCwcuT4b8mU3r11C';
  const fakeJpg = new Uint8Array(320).fill(9);
  let driveFetches = 0;

  const fetcher = async () => {
    driveFetches++;
    return new Response(fakeJpg, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
  };

  // First request on deterministic R2 key drive/<id>.webp before backfill -> auto-mirrors from Drive into R2!
  const url = `https://ctv.timestravel.vn/api/media-img?k=drive%2F${driveId}.webp`;
  const r1 = await imgMod.onRequestGet({
    request: new Request(url),
    env: { TT_MEDIA_R2: r2 },
    edgeCache,
    fetcher
  });
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('x-media-source'), 'drive-auto-mirrored-r2');
  assert.equal(driveFetches, 1);
  assert.equal(r2.store.has(`drive/${driveId}.webp`), true);

  // Subsequent request on ?driveId=... with cold edge cache -> hits R2 directly (0 Drive fetches!)
  const r2Res = await imgMod.onRequestGet({
    request: new Request(`https://ctv.timestravel.vn/api/media-img?driveId=${driveId}`),
    env: { TT_MEDIA_R2: r2 },
    edgeCache: createMockCache(),
    fetcher
  });
  assert.equal(r2Res.status, 200);
  assert.equal(r2Res.headers.get('x-media-source'), 'cloudflare-r2');
  assert.equal(driveFetches, 1, 'Must serve from R2 without re-fetching Google Drive');
});

test('v6.8.33 [3/4]: POST /api/media-migrate-r2 supports GAS Flow 1 ingest_hotel_drive + deduplicated R2 reuse & private Drive reporting', async () => {
  const migMod = await import(pUrl('functions', 'api', 'media-migrate-r2.js'));
  const r2 = createMockR2();
  const env = {
    TT_MEDIA_R2: r2,
    TT_BRIDGE_HMAC_SECRET: 'test-bridge-secret-xyz',
    R2_PUBLIC_BASE: 'https://ctv.timestravel.vn/api/media-img'
  };
  const okId = '1dy01hJ2AwP1PmI70XCwcuT4b8mU3r11C';
  const privId = '1PrivateDeniedFileId1234567890';
  let okFetches = 0;

  const fetcher = async (url) => {
    if (String(url).includes(okId)) {
      okFetches++;
      return new Response(new Uint8Array(400).fill(5), { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    }
    return new Response('Forbidden', { status: 403, headers: { 'Content-Type': 'text/html' } });
  };

  // Unauthorized without secret or token -> 401
  const unauth = await migMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/media-migrate-r2', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'ingest_hotel_drive', hotelId: 'h1', drivePhotos: [] })
    }),
    env,
    fetcher
  });
  assert.equal(unauth.status, 401);

  // Authorized via GAS X-TT-Bridge-Secret -> mirrors okId to R2, reports privId cleanly
  const res1 = await migMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/media-migrate-r2', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TT-Bridge-Secret': 'test-bridge-secret-xyz' },
      body: JSON.stringify({
        action: 'ingest_hotel_drive',
        hotelId: 'h1',
        drivePhotos: [
          { id: okId, name: 'Pool', group: 'POOL', url: `https://lh3.googleusercontent.com/d/${okId}=w1200` },
          { id: privId, name: 'Private', group: 'ROOM', url: `https://lh3.googleusercontent.com/d/${privId}=w1200` }
        ]
      })
    }),
    env,
    fetcher
  });
  assert.equal(res1.status, 200);
  const j1 = await res1.json();
  assert.equal(j1.ok, true);
  assert.equal(j1.migratedCount, 1);
  assert.equal(j1.reusedR2Count, 0);
  assert.equal(j1.failedIds.length, 1);
  assert.equal(j1.failedIds[0].driveId, privId);
  assert.equal(j1.photos[0].url, `https://ctv.timestravel.vn/api/media-img?k=drive%2F${okId}.webp`);

  // Second call for same okId -> reuses R2 (0 extra Drive fetches!)
  const res2 = await migMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/media-migrate-r2', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TT-Bridge-Secret': 'test-bridge-secret-xyz' },
      body: JSON.stringify({
        action: 'ingest_hotel_drive',
        hotelId: 'h1',
        drivePhotos: [{ id: okId, name: 'Pool' }]
      })
    }),
    env,
    fetcher
  });
  const j2 = await res2.json();
  assert.equal(j2.migratedCount, 0);
  assert.equal(j2.reusedR2Count, 1);
  assert.equal(okFetches, 1);
});

test('v6.8.33 [4/4]: Source invariants — Mobile accept="image/*" and DesignStudio bulk R2 migration UI', () => {
  const bhSrc = fs.readFileSync(path.join(REPO, 'src', 'views', 'BenchmarkHub.js'), 'utf8');
  assert.match(bhSrc, /fileIn\.accept = 'image\/\*'/);
  assert.match(bhSrc, /cardThumbFileIn\.accept = 'image\/\*'/);

  const dsSrc = fs.readFileSync(path.join(REPO, 'src', 'views', 'DesignStudio.js'), 'utf8');
  assert.match(dsSrc, /data-tt-r2-migrate-btn/);
  assert.match(dsSrc, /\/api\/media-migrate-r2/);

  const upSrc = fs.readFileSync(path.join(REPO, 'functions', 'api', 'media-upload.js'), 'utf8');
  assert.match(upSrc, /edgeCache\.delete/);
});
