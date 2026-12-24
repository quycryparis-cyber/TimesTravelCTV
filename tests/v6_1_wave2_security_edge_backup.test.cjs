const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');

function makeMockKv() {
  const store = new Map();
  return {
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, String(v)); },
    async delete(k) { store.delete(k); }
  };
}

function makeTestRsaPem() {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
}

test('v6.1 Wave 2: _middleware redirects bare pages.dev -> ctv.timestravel.vn (301) & enforces CORS + payload ceiling', async () => {
  const { onRequest } = await import('../functions/_middleware.js');
  // 1. Canonical 301 redirect from main pages.dev
  const res301 = await onRequest({
    request: new Request('https://timestravel-ctv.pages.dev/#hotel/abc'),
    env: { PUBLIC_ORIGIN: 'https://ctv.timestravel.vn' },
    next: async () => new Response('ok')
  });
  assert.equal(res301.status, 301);
  assert.equal(res301.headers.get('Location'), 'https://ctv.timestravel.vn/');

  // 2. Rejects unauthorized foreign origin on /api/*
  const res403 = await onRequest({
    request: new Request('https://ctv.timestravel.vn/api/ctv-login', {
      method: 'POST',
      headers: { Origin: 'https://evil-attacker.example' }
    }),
    env: {},
    next: async () => new Response('ok')
  });
  assert.equal(res403.status, 403);

  // 3. Rejects oversized API payload > 16KB
  const res413 = await onRequest({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { Origin: 'https://ctv.timestravel.vn', 'Content-Length': '99999' }
    }),
    env: {},
    next: async () => new Response('ok')
  });
  assert.equal(res413.status, 413);
});

test('v6.1 Wave 2: /api/ctv-login & /api/ctv-refresh enforce Turnstile, 5-strike 429 lock, Custom Token, HttpOnly cookie & epoch revocation', async () => {
  const { onRequestPost: loginPost } = await import('../functions/api/ctv-login.js');
  const { onRequestPost: refreshPost, onRequestDelete: refreshDel } = await import('../functions/api/ctv-refresh.js');

  const kv = makeMockKv();
  const privateKey = makeTestRsaPem();
  const codesObj = {
    epoch: 2,
    codes: {
      TT2026: { group: 'general', status: 'active' },
      LINH26: { group: 'team_linh', status: 'active' },
      OLD25: { group: 'legacy', status: 'revoked' }
    }
  };
  const env = {
    TT_SEC_KV: kv,
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: privateKey,
    SESSION_HMAC_SECRET: 'super-secret-64-byte-test-hmac-key-timestravel-2026',
    TURNSTILE_SECRET_KEY: 'ts-secret',
    CTV_CODES_JSON: JSON.stringify(codesObj),
    CTV_VAULT_KEY: '03496f5e6cd4abcd'
  };
  const okTurnstileFetcher = async () => new Response(JSON.stringify({ success: true }), { status: 200 });

  // 1. 5 failed attempts from attacker IP -> 5th returns 429, 6th is locked out immediately even with valid code!
  for (let i = 1; i <= 5; i++) {
    const r = await loginPost({
      request: new Request('https://ctv.timestravel.vn/api/ctv-login', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '203.0.113.55', 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 'WRONG' + i, turnstileToken: 'valid-turnstile-token-1234' })
      }),
      env,
      fetcher: okTurnstileFetcher
    });
    assert.equal(r.status, i === 5 ? 429 : 401);
  }
  const locked = await loginPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-login', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '203.0.113.55', 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'TT2026', turnstileToken: 'valid-turnstile-token-1234' })
    }),
    env,
    fetcher: okTurnstileFetcher
  });
  assert.equal(locked.status, 429, 'Locked IP must stay blocked even if valid code is guessed later');

  // 2. Clean CTV IP with group code LINH26 -> 200 + Firebase Custom Token + HttpOnly cookie!
  const okRes = await loginPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-login', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.12', 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'linh26', turnstileToken: 'valid-turnstile-token-1234' })
    }),
    env,
    fetcher: okTurnstileFetcher
  });
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.equal(okJson.ok, true);
  assert.equal(okJson.group, 'team_linh');
  assert.equal(okJson.vaultKey, '03496f5e6cd4abcd');
  assert.equal(okJson.customToken.split('.').length, 3, 'Must mint real 3-part RS256 Firebase Custom Token');
  const setCookie = okRes.headers.get('Set-Cookie') || '';
  assert.ok(setCookie.includes('HttpOnly') && setCookie.includes('Secure') && setCookie.includes('Max-Age=7776000'));

  // 3. Silent /api/ctv-refresh succeeds with cookie & revokes immediately when epoch bumps!
  const cookiePair = setCookie.split(';')[0];
  const refOk = await refreshPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-refresh', {
      method: 'POST',
      headers: { Cookie: cookiePair }
    }),
    env
  });
  assert.equal(refOk.status, 200);
  const refRevoked = await refreshPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-refresh', {
      method: 'POST',
      headers: { Cookie: cookiePair }
    }),
    env: { ...env, CTV_CODES_JSON: JSON.stringify({ ...codesObj, epoch: 3 }) }
  });
  assert.equal(refRevoked.status, 401, 'Bumping epoch must immediately revoke old HttpOnly cookies');

  const delRes = await refreshDel();
  assert.ok((delRes.headers.get('Set-Cookie') || '').includes('Max-Age=0'));
});

test('v6.1 Wave 2: /api/sync-claims maps all 10 live ADMIN_PERMISSIONS into Custom Claims', async () => {
  const { onRequestPost } = await import('../functions/api/sync-claims.js');
  const { ADMIN_PERMISSIONS } = await import('../src/FirestoreCatalog.js');
  const privateKey = makeTestRsaPem();
  let capturedClaims = null;

  const mockFetcher = async (url, init) => {
    if (url.includes('accounts:lookup')) {
      return new Response(JSON.stringify({ users: [{ localId: 'uid_linh', email: 'linh@timestravel.vn' }] }), { status: 200 });
    }
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token' }), { status: 200 });
    }
    if (url.includes('/portal_admins/')) {
      return new Response(JSON.stringify({
        fields: {
          active: { booleanValue: true },
          staffRole: { stringValue: 'product_staff' },
          permissions: {
            mapValue: {
              fields: {
                design_media: { booleanValue: true },
                edit_hotel_sync: { booleanValue: true }
              }
            }
          }
        }
      }), { status: 200 });
    }
    if (url.includes('accounts:update')) {
      capturedClaims = JSON.parse(JSON.parse(init.body).customAttributes);
      return new Response(JSON.stringify({ localId: 'uid_linh' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const res = await onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/sync-claims', {
      method: 'POST',
      headers: { Authorization: 'Bearer fake-id-token' }
    }),
    env: {
      FB_PROJECT_ID: 'timestravelctv',
      FB_WEB_API_KEY: 'AIzaTest',
      FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
      FB_SA_PRIVATE_KEY: privateKey
    },
    fetcher: mockFetcher
  });
  assert.equal(res.status, 200);
  assert.equal(capturedClaims.perm_design_media, true);
  assert.equal(capturedClaims.perm_edit_hotel_sync, true);
  assert.equal(capturedClaims.perm_approve_ctv, false);
  for (const p of ADMIN_PERMISSIONS) {
    assert.equal(typeof capturedClaims[`perm_${p.key}`], 'boolean', `Must emit boolean custom claim for ${p.key}`);
  }
});

test('v6.1 Wave 2: /api/submit-ticket enforces 8KB cap & 5 req/10m anti-spam + /api/media-upload supports Dual R2 & GDrive', async () => {
  const { onRequestPost: ticketPost } = await import('../functions/api/submit-ticket.js');
  const { onRequestPost: mediaPost } = await import('../functions/api/media-upload.js');

  const kv = makeMockKv();
  const privateKey = makeTestRsaPem();
  const env = {
    TT_SEC_KV: kv,
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: privateKey
  };
  const mockFetcher = async (url) => {
    if (url.includes('oauth2.googleapis.com')) return new Response(JSON.stringify({ access_token: 'sa-tok' }), { status: 200 });
    return new Response(JSON.stringify({ name: 'doc' }), { status: 200 });
  };

  // Oversized > 8KB ticket rejected
  const huge = await ticketPost({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok' },
      body: JSON.stringify({ name: 'Test', phone: '0969024222', notes: 'x'.repeat(9000) })
    }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(huge.status, 413);

  // 5 valid tickets pass, 6th returns 429
  for (let i = 1; i <= 6; i++) {
    const r = await ticketPost({
      request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '192.0.2.88', Authorization: 'Bearer tok' },
        body: JSON.stringify({ name: 'CTV Test', phone: '0969024222', notes: 'Hỏi phòng ' + i })
      }),
      env,
      fetcher: mockFetcher
    });
    assert.equal(r.status, i <= 5 ? 201 : 429);
  }

  // Dual media-upload: tests both 0-card gdrive & R2 dual driver!
  // Updated per The 20 #8 P0: strict RS256 + portal_admins RBAC on media-upload.js
  const sampleDataUrl = 'data:image/webp;base64,' + Buffer.from('RIFFxxxxWEBP').toString('base64');
  let r2PutKey = null;
  const r2Res = await mediaPost({
    request: new Request('https://ctv.timestravel.vn/api/media-upload', {
      method: 'POST',
      headers: { Authorization: 'Bearer h.p.s', 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl: sampleDataUrl, folder: 'banners', fileName: 'hero' })
    }),
    env: {
      FIREBASE_PROJECT_ID: 'timestravelctv',
      FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
      FB_SA_PRIVATE_KEY: privateKey,
      MEDIA_DRIVER: 'r2',
      R2_PUBLIC_BASE: 'https://media.timestravel.vn',
      TT_MEDIA_R2: { put: async (k) => { r2PutKey = k; } }
    },
    fetcher: mockFetcher,
    verifyFn: async () => ({ uid: 'u-sa', email: 'book.timestravel@gmail.com', isSuperAdmin: true, iat: Math.floor(Date.now() / 1000) })
  });
  assert.equal(r2Res.status, 200);
  const r2Json = await r2Res.json();
  assert.ok(r2Json.url.startsWith('https://media.timestravel.vn/banners/'));
  assert.ok(r2PutKey);
});

test('v6.1 Wave 2: CacheStore v8 + portal_public/stamp cuts warm session public reads from 7 -> 1 read', async () => {
  const { MemoryCacheStore, CACHE_SCHEMA_VERSION } = await import('../src/CacheStore.js');
  const { FirestoreCatalog } = await import('../src/FirestoreCatalog.js');
  assert.ok(CACHE_SCHEMA_VERSION >= 8);

  let fetchCalls = 0;
  const fakeFetcher = async (url) => {
    fetchCalls++;
    if (url.includes('/portal_public/stamp')) {
      return new Response(JSON.stringify({ fields: { publicHash: { stringValue: 'pub-h1' }, updatedAt: { stringValue: '2026-12-16T13:00:00Z' } } }), { status: 200 });
    }
    return new Response(JSON.stringify({ fields: { json: { stringValue: '[]' } } }), { status: 200 });
  };
  const cat = new FirestoreCatalog({ projectId: 'timestravelctv', fetcher: fakeFetcher });
  const cache = new MemoryCacheStore();

  // Cold boot: fetches stamp + 7 docs
  await cat.fetchPublicContent({ idbCache: cache });
  const coldCalls = fetchCalls;
  assert.ok(coldCalls >= 7);

  // Warm boot with matching stamp: ONLY 1 read (portal_public/stamp)!
  fetchCalls = 0;
  await cat.fetchPublicContent({ idbCache: cache });
  assert.equal(fetchCalls, 1, 'Warm session with unchanged portal_public/stamp must make exactly 1 Firestore read');

  // Authenticated upgrade & _getDoc authTokenProvider injection (required by firestore.rules v6.0)
  const capturedAuth = [];
  const authedFetcher = async (url, init) => {
    capturedAuth.push({ url, auth: init?.headers?.Authorization || init?.headers?.authorization || null });
    if (url.includes('/portal_public/stamp')) {
      return new Response(JSON.stringify({ fields: { publicHash: { stringValue: 'pub-h1' } } }), { status: 200 });
    }
    if (url.includes('/portal_private/directory')) return new Response('{}', { status: 404 });
    if (url.includes('/portal_public/directory')) {
      return new Response(JSON.stringify({ fields: { json: { stringValue: JSON.stringify({ staff: [{ name: 'Sale A', phone: '0969024222' }] }) } } }), { status: 200 });
    }
    if (url.includes('/portal_allotment_visibility')) {
      return new Response(JSON.stringify({ documents: [{ name: 'projects/x/databases/(default)/documents/portal_allotment_visibility/f1', fields: { fundId: { stringValue: 'f1' }, ctvVisible: { booleanValue: true } } }] }), { status: 200 });
    }
    return new Response(JSON.stringify({ fields: { json: { stringValue: '[]' }, itemsJson: { stringValue: '[]' } } }), { status: 200 });
  };
  const authedCat = new FirestoreCatalog({ projectId: 'timestravelctv', fetcher: authedFetcher });
  authedCat.setAuthTokenProvider(async () => 'fb-id-tok-123');

  const pub = await authedCat.fetchPublicContent({ idbCache: cache });
  assert.equal(pub.directory.staff[0].name, 'Sale A', 'Authenticated boot must bypass unauth IDB entry and fallback to portal_public/directory');
  await authedCat.fetchIndex('vk1');
  await authedCat.fetchMedia('h1');
  await authedCat.fetchCtvVisibleAllotmentFunds();
  const protectedCalls = capturedAuth.filter((x) => !x.url.includes('/portal_public/stamp'));
  assert.ok(protectedCalls.length >= 4);
  assert.ok(protectedCalls.every((x) => x.auth === 'Bearer fb-id-tok-123'), 'Every protected Firestore REST read must carry Bearer idToken');
});

test('v6.1 Wave 2: Self-hosted Firebase Auth, strict CSP _headers, firestore.rules v6.0, Backup 3-2-1 Integrity Guard & 4KB Redirect Bridge', async () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'assets/vendor/firebase-auth.esm.js')));
  const headers = fs.readFileSync(path.join(ROOT, '_headers'), 'utf8');
  assert.ok(headers.includes("script-src 'self' https://challenges.cloudflare.com"));
  assert.ok(headers.includes('Cross-Origin-Opener-Policy: same-origin-allow-popups'));
  assert.ok(headers.includes('https://docs.google.com'));

  const rulesPath = __pWork("RC6", "SOURCE-PRIVATE", "firebase", "firestore.rules");
  if (fs.existsSync(rulesPath)) {
    const rules = fs.readFileSync(rulesPath, 'utf8');
    assert.ok(rules.includes('match /portal_private/{docId}'), 'SEC-3 private directory rule must exist');
    assert.ok(rules.includes('match /portal_ctv_rewards/{uid}'), 'SEC-4 separate CTV rewards rule must exist');
    assert.ok(rules.includes("request.auth.token.get('perm_' + perm, false) == true"), 'Custom Claims 0-read fast path must exist');
    assert.ok(rules.includes("allow get: if isSignedIn() && docId in ['index', 'stamp'];"), 'SEC-1 must require auth on portal_vault meta');
  }

  const backupScript = __pWork("RC6", "SOURCE-PRIVATE", "backup", "export_firestore_backup.mjs");
  if (fs.existsSync(backupScript)) {
    const { evaluateBackupIntegrity } = await import('file:///' + backupScript.replace(/\\/g, '/'));
    assert.equal(evaluateBackupIntegrity({ hotelCount: 320, prevHotelCount: 319 }).ok, true);
    assert.equal(evaluateBackupIntegrity({ hotelCount: 250, prevHotelCount: 320 }).ok, false, 'Must abort if hotels < 300');
    assert.equal(evaluateBackupIntegrity({ hotelCount: 305, prevHotelCount: 370 }).ok, false, 'Must abort if drop > 15%');
  }

  const bridgePath = __pWork("RC6", "SOURCE-PRIVATE", "redirect-bridge", "index.html");
  if (fs.existsSync(bridgePath)) {
    const html = fs.readFileSync(bridgePath, 'utf8');
    assert.ok(html.length < 4096, 'Redirect bridge must be under 4KB');
    assert.ok(html.includes('https://ctv.timestravel.vn/'));
  }

  const initMod = await import('../functions/__/firebase/init.json.js');
  const initRes = await initMod.onRequestGet({ env: {} });
  assert.equal(initRes.status, 200);
  const initJson = await initRes.json();
  assert.equal(initJson.authDomain, 'ctv.timestravel.vn');
  assert.equal(initJson.projectId, 'timestravelctv');
});
