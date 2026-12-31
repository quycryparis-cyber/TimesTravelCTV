'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const REPO = path.resolve(__dirname, '..');
const pUrl = (...parts) => pathToFileURL(path.join(REPO, ...parts)).href;

// Real magic-byte fixtures
const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, // RIFF
  0x1A, 0x00, 0x00, 0x00, // size
  0x57, 0x45, 0x42, 0x50, // WEBP
  0x56, 0x50, 0x38, 0x20, // VP8
  0x0E, 0x00, 0x00, 0x00, 0x30, 0x01, 0x00, 0x9D, 0x01, 0x2A, 0x01, 0x00, 0x01, 0x00
]);

const JPEG_BYTES = new Uint8Array([
  0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xFF, 0xD9
]);

const PDF_BYTES = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');
const SPOOFED_HTML_BYTES = new TextEncoder().encode('<html><script>alert(1)</script></html>');

function makeRsaFixture(kid = 'kid-v61176') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

async function mintToken(rsa, { email = 'book.timestravel@gmail.com', uid = 'uid-v61176', isSuperAdmin = false } = {}) {
  const edgeAuth = await import(pUrl('functions', '_lib', 'edgeAuth.js'));
  const now = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      user_id: uid,
      email,
      isSuperAdmin: isSuperAdmin || email === 'book.timestravel@gmail.com',
      iat: now - 5,
      exp: now + 3600
    },
    rsa.pem,
    { kid: rsa.kid }
  );
}

function createMockR2() {
  const store = new Map();
  return {
    store,
    async put(key, bytes, opts = {}) {
      const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      store.set(key, {
        bytes: buf,
        size: buf.byteLength,
        httpMetadata: opts.httpMetadata || {},
        customMetadata: opts.customMetadata || {},
        async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); }
      });
    },
    async get(key) {
      return store.get(key) || null;
    },
    async delete(key) {
      store.delete(key);
    }
  };
}

function createBasicAuthFetcher(rsa, extraHandler) {
  return async (url, init) => {
    const s = String(url);
    if (s.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [rsa.pubJwk] }), { status: 200 });
    }
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-v61176' }), { status: 200 });
    }
    if (s.includes('/ops_account_locks/')) {
      return new Response('{}', { status: 404 });
    }
    if (typeof extraHandler === 'function') {
      return extraHandler(url, init);
    }
    return new Response('{}', { status: 404 });
  };
}

test('v6.11.76 [1/4]: POST /api/media-upload supports binary multipart/form-data (WebP, JPEG, magic-byte validation, >1.6MB 413, Server-Timing, lazy GAS fallback)', async () => {
  const edgeAuth = await import(pUrl('functions', '_lib', 'edgeAuth.js'));
  const guards = await import(pUrl('functions', '_lib', 'opsPolicyGuards.js'));
  const uploadMod = await import(pUrl('functions', 'api', 'media-upload.js'));
  edgeAuth.clearEdgeAuthCachesForTest();
  guards.clearMediaAdminCacheForTest();

  const rsa = makeRsaFixture('kid-v61176-1');
  const adminTok = await mintToken(rsa);
  const authFetcher = createBasicAuthFetcher(rsa);
  const r2 = createMockR2();
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem,
    MEDIA_DRIVER: 'r2',
    R2_PUBLIC_BASE: 'https://ctv.timestravel.vn/api/media-img',
    TT_MEDIA_R2: r2
  };

  // 1a. Binary WebP upload with misleading .jpg filename -> magic bytes win (.webp + image/webp) + Server-Timing header
  const formWebp = new FormData();
  formWebp.append('file', new Blob([WEBP_BYTES], { type: 'image/jpeg' }), 'room_hero.jpg');
  formWebp.append('folder', 'hotels_fast01');
  formWebp.append('fileName', 'room_hero.jpg');

  const resWebp = await uploadMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/media-upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}` },
      body: formWebp
    }),
    env,
    fetcher: authFetcher
  });
  assert.equal(resWebp.status, 200);
  const stHeader = resWebp.headers.get('server-timing') || '';
  assert.match(stHeader, /auth;dur=\d+(\.\d+)?/);
  assert.match(stHeader, /parse;dur=\d+(\.\d+)?/);
  assert.match(stHeader, /r2;dur=\d+(\.\d+)?/);
  assert.match(stHeader, /total;dur=\d+(\.\d+)?/);

  const jsonWebp = await resWebp.json();
  assert.equal(jsonWebp.ok, true);
  assert.equal(jsonWebp.driver, 'r2');
  assert.ok(jsonWebp.key.endsWith('.webp'), `Expected .webp extension derived from magic bytes, got ${jsonWebp.key}`);
  const storedWebp = r2.store.get(jsonWebp.key);
  assert.ok(storedWebp, 'WebP object must be stored in R2');
  assert.equal(storedWebp.httpMetadata.contentType, 'image/webp');
  assert.deepEqual(Array.from(storedWebp.bytes), Array.from(WEBP_BYTES), 'Stored R2 bytes must match raw multipart bytes exactly');

  // 1b. Binary JPEG upload
  const formJpg = new FormData();
  formJpg.append('file', new Blob([JPEG_BYTES], { type: 'application/octet-stream' }), 'lobby.bin');
  formJpg.append('folder', 'hotels_fast01');
  formJpg.append('fileName', 'lobby');

  const resJpg = await uploadMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/media-upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}` },
      body: formJpg
    }),
    env,
    fetcher: authFetcher
  });
  assert.equal(resJpg.status, 200);
  const jsonJpg = await resJpg.json();
  assert.ok(jsonJpg.key.endsWith('.jpg'));
  assert.equal(r2.store.get(jsonJpg.key).httpMetadata.contentType, 'image/jpeg');

  // 1c. Magic-byte spoofing (HTML disguised as .webp) -> 400 UNSUPPORTED_IMAGE_FORMAT
  const formSpoof = new FormData();
  formSpoof.append('file', new Blob([SPOOFED_HTML_BYTES], { type: 'image/webp' }), 'fake.webp');
  formSpoof.append('folder', 'hotels_fast01');
  const resSpoof = await uploadMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/media-upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}` },
      body: formSpoof
    }),
    env,
    fetcher: authFetcher
  });
  assert.equal(resSpoof.status, 400);
  assert.equal((await resSpoof.json()).error, 'UNSUPPORTED_IMAGE_FORMAT');

  // 1d. Oversize > 1.6 MB -> 413 IMAGE_TOO_LARGE
  const hugeBytes = new Uint8Array(1_600_001);
  hugeBytes.set(JPEG_BYTES.subarray(0, 4), 0);
  const formHuge = new FormData();
  formHuge.append('file', new Blob([hugeBytes], { type: 'image/jpeg' }), 'huge.jpg');
  formHuge.append('folder', 'hotels_fast01');
  const resHuge = await uploadMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/media-upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}` },
      body: formHuge
    }),
    env,
    fetcher: authFetcher
  });
  assert.equal(resHuge.status, 413);
  assert.equal((await resHuge.json()).error, 'IMAGE_TOO_LARGE');

  // 1e. Dual driver converts multipart rawBytes to dataUrl lazily for GAS mirror
  let capturedGasPayload = null;
  const dualFetcher = createBasicAuthFetcher(rsa, async (url, init) => {
    if (String(url).includes('script.google.com/macros')) {
      capturedGasPayload = JSON.parse(init.body);
      return new Response(JSON.stringify({ ok: true, url: 'https://drive.google.com/file/d/abc123/view' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  });
  const formDual = new FormData();
  formDual.append('file', new Blob([WEBP_BYTES], { type: 'image/webp' }), 'dual_test.webp');
  formDual.append('folder', 'hotels_fast01');
  const resDual = await uploadMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/media-upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}` },
      body: formDual
    }),
    env: { ...env, MEDIA_DRIVER: 'dual', GAS_WEB_APP_URL: 'https://script.google.com/macros/s/test/exec' },
    fetcher: dualFetcher
  });
  assert.equal(resDual.status, 200);
  assert.ok(capturedGasPayload && capturedGasPayload.dataUrl.startsWith('data:image/webp;base64,'));
});

test('v6.11.76 [2/4]: assertMediaWriteAuthorized useFastCache caches portal_admins for 10s, uses 2s lock cache, still blocks X-TT-Pilot-Persona & fails closed 503 without caching errors', async () => {
  const edgeAuth = await import(pUrl('functions', '_lib', 'edgeAuth.js'));
  const guards = await import(pUrl('functions', '_lib', 'opsPolicyGuards.js'));
  edgeAuth.clearEdgeAuthCachesForTest();
  guards.clearMediaAdminCacheForTest();

  const rsa = makeRsaFixture('kid-v61176-2');
  const staffEmail = 'sales18timestravelhn@gmail.com';
  const staffTok = await mintToken(rsa, { email: staffEmail, uid: 'uid-nv024-fast' });
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem
  };

  let adminFetchCalls = 0;
  let lockFetchCalls = 0;
  let forceAdmin503 = false;

  const fetcher = async (url) => {
    const s = String(url);
    if (s.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [rsa.pubJwk] }), { status: 200 });
    }
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-cache' }), { status: 200 });
    }
    if (s.includes('/ops_account_locks/')) {
      lockFetchCalls += 1;
      return new Response('{}', { status: 404 });
    }
    if (s.includes(`/portal_admins/${encodeURIComponent(staffEmail)}`)) {
      adminFetchCalls += 1;
      if (forceAdmin503) {
        return new Response('Backend error', { status: 503 });
      }
      return new Response(JSON.stringify({
        fields: {
          active: { booleanValue: true },
          loginLocked: { booleanValue: false },
          staffRole: { stringValue: 'sales' },
          rbacSource: { stringValue: 'phan_quyen_75col_a_bw' },
          permissions: {
            mapValue: {
              fields: {
                grp_J: { booleanValue: true },
                canEditVisualMedia: { booleanValue: true },
                col_AT: { booleanValue: true },
                design_media: { booleanValue: true }
              }
            }
          }
        }
      }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  // 2a. Failure 503 must fail closed AND MUST NOT be cached
  forceAdmin503 = true;
  const rFail = await guards.assertMediaWriteAuthorized(
    new Request('https://ctv.timestravel.vn/api/media-upload', { headers: { Authorization: `Bearer ${staffTok}` } }),
    env,
    { fetcher, useFastCache: true }
  );
  assert.equal(rFail.ok, false);
  assert.equal(rFail.status, 503);
  assert.equal(adminFetchCalls, 1);

  // 2b. Once Firestore recovers, call succeeds and populates MEDIA_ADMIN_CACHE
  forceAdmin503 = false;
  const r1 = await guards.assertMediaWriteAuthorized(
    new Request('https://ctv.timestravel.vn/api/media-upload', { headers: { Authorization: `Bearer ${staffTok}` } }),
    env,
    { fetcher, useFastCache: true }
  );
  assert.equal(r1.ok, true);
  assert.equal(adminFetchCalls, 2);
  const locksAfterFirstOk = lockFetchCalls;

  // 2c. Rapid consecutive calls hit both MEDIA_ADMIN_CACHE (0 extra portal_admins reads) & 2s lock cache (0 extra lock reads)
  const r2 = await guards.assertMediaWriteAuthorized(
    new Request('https://ctv.timestravel.vn/api/media-upload', { headers: { Authorization: `Bearer ${staffTok}` } }),
    env,
    { fetcher, useFastCache: true }
  );
  const r3 = await guards.assertMediaWriteAuthorized(
    new Request('https://ctv.timestravel.vn/api/media-upload', { headers: { Authorization: `Bearer ${staffTok}` } }),
    env,
    { fetcher, useFastCache: true }
  );
  assert.equal(r2.ok, true);
  assert.equal(r3.ok, true);
  assert.equal(adminFetchCalls, 2, 'portal_admins must be fetched only once across rapid batch calls when useFastCache=true');
  assert.equal(lockFetchCalls, locksAfterFirstOk, 'ops_account_locks must reuse 2s TTL cache when useFastCache=true');

  // 2d. X-TT-Pilot-Persona is ALWAYS blocked in real time even when cache is warm
  const rPersona = await guards.assertMediaWriteAuthorized(
    new Request('https://ctv.timestravel.vn/api/media-upload', {
      headers: { Authorization: `Bearer ${staffTok}`, 'X-TT-Pilot-Persona': 'ctv' }
    }),
    env,
    { fetcher, useFastCache: true }
  );
  assert.equal(rPersona.ok, false);
  assert.equal(rPersona.status, 403);
  assert.equal(rPersona.reason, 'PILOT_PERSONA_MEDIA_BLOCKED');

  // 2e. Strict default (useFastCache: false) bypasses MEDIA_ADMIN_CACHE and hits Firestore directly
  const rStrict = await guards.assertMediaWriteAuthorized(
    new Request('https://ctv.timestravel.vn/api/hotel-media', { headers: { Authorization: `Bearer ${staffTok}` } }),
    env,
    { fetcher }
  );
  assert.equal(rStrict.ok, true);
  assert.equal(adminFetchCalls, 3, 'Default useFastCache=false must bypass MEDIA_ADMIN_CACHE');
});

test('v6.11.76 [3/4]: POST /api/ops-media supports binary multipart/form-data (WebP, JPEG, PDF), rejects spoofed magic bytes & >4MB, preserves RBAC & Order Lock', async () => {
  const edgeAuth = await import(pUrl('functions', '_lib', 'edgeAuth.js'));
  const opsMedia = await import(pUrl('functions', 'api', 'ops-media.js'));
  edgeAuth.clearEdgeAuthCachesForTest();

  const rsa = makeRsaFixture('kid-v61176-3');
  const ownerEmail = 'sales_owner@timestravel.vn';
  const otherSalesEmail = 'sales_other@timestravel.vn';
  const ownerTok = await mintToken(rsa, { email: ownerEmail, uid: 'uid-sales-owner' });
  const otherTok = await mintToken(rsa, { email: otherSalesEmail, uid: 'uid-sales-other' });

  const r2 = createMockR2();
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem,
    OPS_UNC_DRIVER: 'r2_private',
    TT_MEDIA_R2: r2
  };

  let orderLocked = false;
  let commitCount = 0;

  const fsDoc = (obj) => {
    const toVal = (v) => {
      if (v === null || v === undefined) return { nullValue: null };
      if (typeof v === 'boolean') return { booleanValue: v };
      if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
      if (typeof v === 'string') return { stringValue: v };
      if (Array.isArray(v)) return { arrayValue: { values: v.map(toVal) } };
      if (typeof v === 'object') {
        const fields = {};
        for (const [k, val] of Object.entries(v)) fields[k] = toVal(val);
        return { mapValue: { fields } };
      }
      return { stringValue: String(v) };
    };
    const fields = {};
    for (const [k, val] of Object.entries(obj)) fields[k] = toVal(val);
    return { fields };
  };

  const fetcher = createBasicAuthFetcher(rsa, async (url) => {
    const s = String(url);
    if (s.includes(`/portal_admins/${encodeURIComponent(ownerEmail)}`)) {
      return new Response(JSON.stringify(fsDoc({
        active: true,
        loginLocked: false,
        email: ownerEmail,
        name: 'Sales Owner',
        staffRole: 'sales',
        branch: 'Đà Nẵng'
      })), { status: 200 });
    }
    if (s.includes(`/portal_admins/${encodeURIComponent(otherSalesEmail)}`)) {
      return new Response(JSON.stringify(fsDoc({
        active: true,
        loginLocked: false,
        email: otherSalesEmail,
        name: 'Other Sales',
        staffRole: 'sales',
        branch: 'Hà Nội'
      })), { status: 200 });
    }
    if (s.includes('/ops_orders/TIMESBK9001')) {
      return new Response(JSON.stringify(fsDoc({
        orderCode: 'TIMESBK9001',
        dataEnv: 'pilot',
        salesEmail: ownerEmail,
        branch: 'Đà Nẵng',
        isLocked: orderLocked,
        itemIds: ['item_9001']
      })), { status: 200 });
    }
    if (s.includes('/ops_order_items/item_9001')) {
      return new Response(JSON.stringify(fsDoc({
        itemId: 'item_9001',
        orderCode: 'TIMESBK9001',
        uncFiles: []
      })), { status: 200 });
    }
    if (s.includes('/ops_system_config/')) {
      return new Response(JSON.stringify(fsDoc({ uncDriver: 'r2_private' })), { status: 200 });
    }
    if (s.includes(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: 'tx-v61176' }), { status: 200 });
    }
    if (s.includes(':commit')) {
      commitCount += 1;
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  });

  // 3a. Binary multipart WebP, JPEG, and PDF uploads succeed
  for (const [label, bytes, expectedMime, expectedExt] of [
    ['unc_photo.webp', WEBP_BYTES, 'image/webp', 'webp'],
    ['unc_receipt.jpg', JPEG_BYTES, 'image/jpeg', 'jpg'],
    ['unc_bank.pdf', PDF_BYTES, 'application/pdf', 'pdf']
  ]) {
    const form = new FormData();
    form.append('orderCode', 'TIMESBK9001');
    form.append('itemId', 'item_9001');
    form.append('fileName', label);
    form.append('file', new Blob([bytes]), label);

    const res = await opsMedia.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-media', {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerTok}` },
        body: form
      }),
      env,
      fetcher
    });
    assert.equal(res.status, 200, `${label} multipart upload must succeed`);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.file.mimeType, expectedMime);
    assert.ok(body.file.fileName.endsWith(`.${expectedExt}`));
    assert.equal(body.file.driver, 'r2_private');
    assert.equal(body.file.sizeBytes, bytes.length);
    const stored = r2.store.get(body.file.storageRef);
    assert.ok(stored, `R2 must contain ${body.file.storageRef}`);
    assert.equal(stored.httpMetadata.cacheControl, 'private, no-store');
    assert.deepEqual(Array.from(stored.bytes), Array.from(bytes));
  }
  assert.equal(commitCount, 3, 'Firestore transaction must commit once per valid UNC upload');

  // 3b. Spoofed magic bytes (HTML disguised as PDF) -> 400 INVALID_MAGIC_BYTES
  const formBad = new FormData();
  formBad.append('orderCode', 'TIMESBK9001');
  formBad.append('itemId', 'item_9001');
  formBad.append('fileName', 'spoof.pdf');
  formBad.append('file', new Blob([SPOOFED_HTML_BYTES], { type: 'application/pdf' }), 'spoof.pdf');
  const resBad = await opsMedia.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerTok}` },
      body: formBad
    }),
    env,
    fetcher
  });
  assert.equal(resBad.status, 400);
  assert.equal((await resBad.json()).error, 'INVALID_MAGIC_BYTES');

  // 3c. Oversize > 4 MB -> 413 FILE_TOO_LARGE
  const oversize = new Uint8Array(4 * 1024 * 1024 + 1);
  oversize.set(PDF_BYTES, 0);
  const formBig = new FormData();
  formBig.append('orderCode', 'TIMESBK9001');
  formBig.append('itemId', 'item_9001');
  formBig.append('file', new Blob([oversize]), 'big.pdf');
  const resBig = await opsMedia.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerTok}` },
      body: formBig
    }),
    env,
    fetcher
  });
  assert.equal(resBig.status, 413);
  assert.equal((await resBig.json()).error, 'FILE_TOO_LARGE');

  // 3d. RBAC preserved: out-of-scope Sales -> 403 ORDER_ACCESS_DENIED
  const formOther = new FormData();
  formOther.append('orderCode', 'TIMESBK9001');
  formOther.append('itemId', 'item_9001');
  formOther.append('file', new Blob([PDF_BYTES]), 'unc.pdf');
  const resOther = await opsMedia.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${otherTok}` },
      body: formOther
    }),
    env,
    fetcher
  });
  assert.equal(resOther.status, 403);
  assert.equal((await resOther.json()).error, 'ORDER_ACCESS_DENIED');

  // 3e. Order Lock preserved: isLocked=true -> 409 ORDER_LOCKED
  orderLocked = true;
  const formLocked = new FormData();
  formLocked.append('orderCode', 'TIMESBK9001');
  formLocked.append('itemId', 'item_9001');
  formLocked.append('file', new Blob([PDF_BYTES]), 'unc.pdf');
  const resLocked = await opsMedia.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerTok}` },
      body: formLocked
    }),
    env,
    fetcher
  });
  assert.equal(resLocked.status, 409);
  assert.equal((await resLocked.json()).error, 'ORDER_LOCKED');
});

test('v6.11.76 [4/4]: Backward compatibility — legacy JSON base64 upload still succeeds on /api/ops-media', async () => {
  const edgeAuth = await import(pUrl('functions', '_lib', 'edgeAuth.js'));
  const opsMedia = await import(pUrl('functions', 'api', 'ops-media.js'));
  edgeAuth.clearEdgeAuthCachesForTest();

  const rsa = makeRsaFixture('kid-v61176-4');
  const adminTok = await mintToken(rsa);
  const r2 = createMockR2();
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem,
    OPS_UNC_DRIVER: 'r2_private',
    TT_MEDIA_R2: r2
  };

  const fetcher = createBasicAuthFetcher(rsa, async (url) => {
    const s = String(url);
    if (s.includes('/ops_orders/TIMESBK9002')) {
      return new Response(JSON.stringify({
        fields: {
          orderCode: { stringValue: 'TIMESBK9002' },
          dataEnv: { stringValue: 'pilot' },
          isLocked: { booleanValue: false }
        }
      }), { status: 200 });
    }
    if (s.includes('/ops_order_items/item_9002')) {
      return new Response(JSON.stringify({
        fields: {
          itemId: { stringValue: 'item_9002' },
          orderCode: { stringValue: 'TIMESBK9002' }
        }
      }), { status: 200 });
    }
    if (s.includes('/ops_system_config/')) {
      return new Response(JSON.stringify({ fields: { uncDriver: { stringValue: 'r2_private' } } }), { status: 200 });
    }
    if (s.includes(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: 'tx-legacy-9002' }), { status: 200 });
    }
    if (s.includes(':commit')) {
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  });

  const res = await opsMedia.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
      body: JSON.stringify({
        action: 'upload_unc',
        orderCode: 'TIMESBK9002',
        itemId: 'item_9002',
        fileName: 'legacy.jpg',
        dataBase64: Buffer.from(JPEG_BYTES).toString('base64')
      })
    }),
    env,
    fetcher
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.file.mimeType, 'image/jpeg');
  assert.ok(r2.store.has(body.file.storageRef));
});
