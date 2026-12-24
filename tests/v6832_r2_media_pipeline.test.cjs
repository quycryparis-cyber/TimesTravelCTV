'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const REPO = path.resolve(__dirname, '..');
const pUrl = (...parts) => pathToFileURL(path.join(REPO, ...parts)).href;

// Minimal valid 1x1 WebP/PNG Base64 fixture
const SAMPLE_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const SAMPLE_PNG_DATAURL = `data:image/png;base64,${SAMPLE_PNG_B64}`;

// Updated per The 20 #8 P0: strict RS256 + portal_admins RBAC on media-upload.js
function makeRsaFixture(kid = 'kid-v6832-r2') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

async function mintAdminToken(rsa, email = 'book.timestravel@gmail.com') {
  const edgeAuth = await import(pUrl('functions', '_lib', 'edgeAuth.js'));
  edgeAuth.clearEdgeAuthCachesForTest();
  const now = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: 'uid-admin-r2',
      user_id: 'uid-admin-r2',
      email,
      isSuperAdmin: email === 'book.timestravel@gmail.com',
      iat: now - 5,
      exp: now + 3600
    },
    rsa.pem,
    { kid: rsa.kid }
  );
}

function createAuthAwareFetcher(rsa, upstreamHandler) {
  return async (url, init) => {
    const s = String(url);
    if (s.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [rsa.pubJwk] }), { status: 200 });
    }
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-v6832' }), { status: 200 });
    }
    if (s.includes('/ops_account_locks/')) {
      return new Response('{}', { status: 404 });
    }
    if (typeof upstreamHandler === 'function') {
      return upstreamHandler(url, init);
    }
    return new Response('{}', { status: 404 });
  };
}

function createMockR2() {
  const store = new Map();
  let getCalls = 0;
  return {
    store,
    get getCalls() { return getCalls; },
    async put(key, bytes, opts = {}) {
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
  const deletedUrls = [];
  return {
    map,
    deletedUrls,
    async match(req) {
      const hit = map.get(req.url);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      map.set(req.url, res.clone());
    },
    async delete(req) {
      const u = typeof req === 'string' ? req : req.url;
      deletedUrls.push(u);
      return map.delete(u);
    }
  };
}

test('v6.8.32 [1/4]: POST /api/media-upload stores binary to R2, returns /api/media-img?k=... and GET/HEAD serves + caches with 0 repeat R2 ops + delete purges Edge cache', async () => {
  const uploadMod = await import(pUrl('functions', 'api', 'media-upload.js'));
  const imgMod = await import(pUrl('functions', 'api', 'media-img.js'));

  const rsa = makeRsaFixture('kid-v6832-1');
  const adminTok = await mintAdminToken(rsa);
  const authFetcher = createAuthAwareFetcher(rsa);
  const r2 = createMockR2();
  const edgeCache = createMockCache();
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem,
    MEDIA_DRIVER: 'r2',
    R2_PUBLIC_BASE: 'https://ctv.timestravel.vn/api/media-img',
    TT_MEDIA_R2: r2
  };

  // 1. Upload local file
  const upReq = new Request('https://ctv.timestravel.vn/api/media-upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
    body: JSON.stringify({ dataUrl: SAMPLE_PNG_DATAURL, fileName: 'bliss_test.png', folder: 'hotels_bliss01' })
  });
  const upRes = await uploadMod.onRequestPost({ request: upReq, env, fetcher: authFetcher });
  assert.equal(upRes.status, 200);
  const upJson = await upRes.json();
  assert.equal(upJson.ok, true);
  assert.equal(upJson.driver, 'r2');
  assert.ok(upJson.url.startsWith('https://ctv.timestravel.vn/api/media-img?k=hotels_bliss01%2F'));
  assert.equal(r2.store.has(upJson.key), true);

  // 2. First GET hits R2 and populates Edge Cache
  const getRes1 = await imgMod.onRequestGet({
    request: new Request(upJson.url, { method: 'GET' }),
    env,
    edgeCache
  });
  assert.equal(getRes1.status, 200);
  assert.equal(getRes1.headers.get('content-type'), 'image/png');
  assert.match(getRes1.headers.get('cache-control') || '', /max-age=31536000/);
  assert.equal(getRes1.headers.get('x-media-source'), 'cloudflare-r2');
  assert.equal(r2.getCalls, 1);
  const body1 = new Uint8Array(await getRes1.arrayBuffer());
  assert.ok(body1.byteLength > 20);

  // 3. Second GET hits Edge Cache -> 0 extra R2 Class B reads!
  const getRes2 = await imgMod.onRequestGet({
    request: new Request(upJson.url, { method: 'GET' }),
    env,
    edgeCache
  });
  assert.equal(getRes2.status, 200);
  assert.equal(r2.getCalls, 1, 'Second GET must be served from Cloudflare Edge Cache with 0 extra R2 reads');

  // 4. Delete uploaded R2 object cleanly & purge Edge Cache
  const delReq = new Request('https://ctv.timestravel.vn/api/media-upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
    body: JSON.stringify({ action: 'delete_r2', key: upJson.key })
  });
  const delRes = await uploadMod.onRequestPost({ request: delReq, env, edgeCache, fetcher: authFetcher });
  assert.equal(delRes.status, 200);
  assert.equal(r2.store.has(upJson.key), false);
  assert.equal(edgeCache.map.has(upJson.url), false, 'Edge Cache entry must be purged on delete_r2');

  // 5. Traversal key must be blocked with 400
  const badRes = await imgMod.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/media-img?k=../secret.png'),
    env,
    edgeCache
  });
  assert.equal(badRes.status, 400);
});

test('v6.8.32 [2/4]: POST /api/media-upload action=import_drive_url imports Drive image into R2 & rejects Drive folders', async () => {
  const uploadMod = await import(pUrl('functions', 'api', 'media-upload.js'));
  const rsa = makeRsaFixture('kid-v6832-2');
  const adminTok = await mintAdminToken(rsa);
  const r2 = createMockR2();
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem,
    MEDIA_DRIVER: 'r2',
    R2_PUBLIC_BASE: 'https://ctv.timestravel.vn/api/media-img',
    TT_MEDIA_R2: r2
  };
  const fakeImgBytes = new Uint8Array(256).fill(7);
  const mockFetcher = createAuthAwareFetcher(rsa, async (url) => {
    assert.match(String(url), /lh3\.googleusercontent\.com\/d\/1dy01hJ2AwP1PmI70XCwcuT4b8mU3r11C=w1600/);
    return new Response(fakeImgBytes, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
  });

  // Drive file import -> stores permanently into R2
  const impReq = new Request('https://ctv.timestravel.vn/api/media-upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
    body: JSON.stringify({
      action: 'import_drive_url',
      sourceUrl: 'https://drive.google.com/file/d/1dy01hJ2AwP1PmI70XCwcuT4b8mU3r11C/view?usp=sharing',
      folder: 'hotels_bliss01'
    })
  });
  const impRes = await uploadMod.onRequestPost({ request: impReq, env, fetcher: mockFetcher });
  assert.equal(impRes.status, 200);
  const impJson = await impRes.json();
  assert.equal(impJson.ok, true);
  assert.equal(impJson.importedFrom, 'google_drive');
  assert.equal(impJson.driveId, '1dy01hJ2AwP1PmI70XCwcuT4b8mU3r11C');
  assert.equal(r2.store.has(impJson.key), true);

  // Drive folder URL -> 400 DRIVE_FOLDER_NOT_SINGLE_IMAGE
  const folderReq = new Request('https://ctv.timestravel.vn/api/media-upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
    body: JSON.stringify({
      action: 'import_drive_url',
      sourceUrl: 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz'
    })
  });
  const folderRes = await uploadMod.onRequestPost({ request: folderReq, env, fetcher: mockFetcher });
  assert.equal(folderRes.status, 400);
  assert.equal((await folderRes.json()).error, 'DRIVE_FOLDER_NOT_SINGLE_IMAGE');
});

test('v6.8.32 [3/4]: GET /api/media-img?driveId=... proxies Drive image with same-origin Edge cache', async () => {
  const imgMod = await import(pUrl('functions', 'api', 'media-img.js'));
  const edgeCache = createMockCache();
  const fakeImgBytes = new Uint8Array(512).fill(42);
  let upstreamCalls = 0;
  const mockFetcher = async () => {
    upstreamCalls++;
    return new Response(fakeImgBytes, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
  };
  const url = 'https://ctv.timestravel.vn/api/media-img?driveId=1dy01hJ2AwP1PmI70XCwcuT4b8mU3r11C&w=1200';
  const r1 = await imgMod.onRequestGet({ request: new Request(url), env: {}, edgeCache, fetcher: mockFetcher });
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('x-media-source'), 'drive-edge-proxy');
  assert.equal(upstreamCalls, 1);

  const r2 = await imgMod.onRequestGet({ request: new Request(url), env: {}, edgeCache, fetcher: mockFetcher });
  assert.equal(r2.status, 200);
  assert.equal(upstreamCalls, 1, 'Cached Drive proxy response must not re-fetch upstream');
});

test('v6.8.32 [4/4]: Source invariants — DesignStudio ticket uploadCtx, BenchmarkHub R2 uploader + ticket thumb, hotel-media >140 URL limit, wrangler R2 active', () => {
  const dsSrc = fs.readFileSync(path.join(REPO, 'src', 'views', 'DesignStudio.js'), 'utf8');
  assert.match(dsSrc, /makeMediaPicker\('Ảnh bìa vé vui chơi \(Thumbnail\)'.*uploadCtxFor\('ticket'\)\)/);

  const bhSrc = fs.readFileSync(path.join(REPO, 'src', 'views', 'BenchmarkHub.js'), 'utf8');
  assert.match(bhSrc, /import \{ compressAndUploadMedia, importDriveImageToMedia, deleteUploadedR2Media, localizeMediaError \} from '\.\.\/utils\/MediaUploader\.js'/);
  assert.doesNotMatch(bhSrc, /compressed\.mimeType|compressed\.base64/, 'Broken compressed.mimeType/base64 fallback must be removed');
  assert.match(bhSrc, /tt-tkv2-park-thumb/, 'Tickets pane must render tk.thumbnail when present');
  assert.match(bhSrc, /data-tt-pm-drive-import-btn/, 'Hotel photo modal must include direct Drive-to-R2 import button');

  const hmSrc = fs.readFileSync(path.join(REPO, 'functions', 'api', 'hotel-media.js'), 'utf8');
  assert.match(hmSrc, /thumb\.length <= 280/, 'hotel-media slim entry must allow R2/CDN URLs up to 280 chars');

  const wrSrc = fs.readFileSync(path.join(REPO, 'wrangler.toml'), 'utf8');
  assert.match(wrSrc, /\[\[r2_buckets\]\]/);
  assert.match(wrSrc, /MEDIA_DRIVER = "r2"/);
});
