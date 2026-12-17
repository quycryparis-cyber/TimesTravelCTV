const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

function makeMockKv() {
  const store = new Map();
  let puts = 0;
  let deletes = 0;
  return {
    get counts() { return { puts, deletes }; },
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { puts++; store.set(k, String(v)); },
    async delete(k) { deletes++; store.delete(k); }
  };
}

function makeMockEdgeCache() {
  const map = new Map();
  return {
    async match(req) {
      const hit = map.get(req.url);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      map.set(req.url, res.clone());
    }
  };
}

function makeTestRsaPem() {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
}

test('v6.2 Scale 2,000 Users: 2,000 clean CTV logins cause ZERO KV deletes (eliminates 1,000 delete/day cliff)', async () => {
  const { onRequestPost: loginPost } = await import('../functions/api/ctv-login.js');
  const kv = makeMockKv();
  const privateKey = makeTestRsaPem();
  const env = {
    TT_SEC_KV: kv,
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: privateKey,
    SESSION_HMAC_SECRET: 'scale-test-hmac-secret-2026-timestravel',
    TURNSTILE_SECRET_KEY: 'ts-secret',
    CTV_CODES_JSON: JSON.stringify({ epoch: 1, codes: { TT2026: { group: 'general', status: 'active' } } }),
    CTV_VAULT_KEY: 'vault_scale_test'
  };
  const okTs = async () => new Response(JSON.stringify({ success: true }), { status: 200 });

  // Simulate 2,000 distinct CTV logins (in batches of 200 for fast execution)
  for (let b = 0; b < 10; b++) {
    const batch = Array.from({ length: 200 }, (_, i) => {
      const n = b * 200 + i;
      return loginPost({
        request: new Request('https://ctv.timestravel.vn/api/ctv-login', {
          method: 'POST',
          headers: { 'CF-Connecting-IP': `10.${(n >> 8) & 255}.${n & 255}.1`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: 'TT2026', turnstileToken: 'valid-ts-token-123456' })
        }),
        env,
        fetcher: okTs
      });
    });
    const results = await Promise.all(batch);
    for (const r of results) assert.equal(r.status, 200);
  }
  assert.equal(kv.counts.deletes, 0, 'Clean logins must perform 0 KV deletes');
  assert.equal(kv.counts.puts, 0, 'Clean logins must perform 0 KV puts');
});

test('v6.2 Scale 2,000 Concurrent Users: /api/catalog-edge achieves >99% Edge Cache HIT (<25 Firestore reads total) & enforces SEC-1/SEC-3', async () => {
  const { onRequestGet, clearCatalogEdgeCacheForTest } = await import('../functions/api/catalog-edge.js');
  const { signHmacToken, clearEdgeAuthCachesForTest, SESSION_COOKIE_NAME } = await import('../functions/_lib/edgeAuth.js');

  clearCatalogEdgeCacheForTest();
  clearEdgeAuthCachesForTest();

  const privateKey = makeTestRsaPem();
  const secret = 'scale-test-hmac-secret-2026-timestravel';
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: privateKey,
    SESSION_HMAC_SECRET: secret,
    CTV_CODES_JSON: JSON.stringify({ epoch: 2, codes: { TT2026: { group: 'general', status: 'active' } } }),
    CTV_VAULT_KEY: 'vault_scale_test'
  };

  let oauthCalls = 0;
  let firestoreReads = 0;
  const mockFetcher = async (url) => {
    if (url.includes('oauth2.googleapis.com/token')) {
      oauthCalls++;
      return new Response(JSON.stringify({ access_token: 'sa-tok-1' }), { status: 200 });
    }
    firestoreReads++;
    if (url.endsWith('/portal_public/stamp')) {
      return new Response(JSON.stringify({ fields: { publicHash: { stringValue: 'pub-v62' }, updatedAt: { stringValue: '2026-12-17' } } }), { status: 200 });
    }
    if (url.endsWith('/meta/stamp')) {
      return new Response(JSON.stringify({ fields: { indexHash: { stringValue: 'idx-v62' }, hotelCount: { integerValue: '321' } } }), { status: 200 });
    }
    if (url.endsWith('/meta/index')) {
      return new Response(JSON.stringify({ fields: { revision: { stringValue: 'r62' }, indexHash: { stringValue: 'idx-v62' }, itemsJson: { stringValue: JSON.stringify([{ id: 'h1', hotelName: 'Shilla' }]) } } }), { status: 200 });
    }
    if (url.includes('/hotels/')) {
      return new Response(JSON.stringify({ fields: { revision: { stringValue: 'r62' }, productJson: { stringValue: JSON.stringify({ id: 'h1', hotelName: 'Shilla', programs: [] }) } } }), { status: 200 });
    }
    if (url.includes('/portal_media/')) {
      return new Response(JSON.stringify({ fields: { hotelId: { stringValue: 'h1' }, mediaHash: { stringValue: 'mh1' } } }), { status: 200 });
    }
    if (url.includes('/portal_private/directory')) {
      return new Response(JSON.stringify({ fields: { json: { stringValue: JSON.stringify({ staff: [{ name: 'Ms Linh', phone: '0969024222' }] }) } } }), { status: 200 });
    }
    if (url.includes('/portal_allotment_visibility')) {
      return new Response(JSON.stringify({ documents: [] }), { status: 200 });
    }
    return new Response(JSON.stringify({ fields: { json: { stringValue: '{}' } } }), { status: 200 });
  };

  const edgeCache = makeMockEdgeCache();

  // 1. Security SEC-1: unauthenticated request to index & hotel_full MUST return 401
  const unauthIdx = await onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=index'),
    env, fetcher: mockFetcher, edgeCache
  });
  assert.equal(unauthIdx.status, 401);

  const unauthHotel = await onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=hotel_full&id=h1'),
    env, fetcher: mockFetcher, edgeCache
  });
  assert.equal(unauthHotel.status, 401);

  // 2. Security SEC-3: unauthenticated public_bundle MUST NOT return staff directory phones
  const unauthBundle = await onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=public_bundle'),
    env, fetcher: mockFetcher, edgeCache
  });
  assert.equal(unauthBundle.status, 200);
  const unauthJson = await unauthBundle.json();
  assert.equal(unauthJson.directory, null, 'Staff directory must stay hidden from unauthenticated callers');

  // 3. Mint valid HttpOnly cookie & fire 2,000 CONCURRENT CTV requests (stamp + public_bundle + index + hotel_full)
  const validSess = await signHmacToken({
    uid: 'ctv_code_general', group: 'general', epoch: 2,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600
  }, secret);
  const cookieHeader = `${SESSION_COOKIE_NAME}=${encodeURIComponent(validSess)}`;

  const endpoints = [
    'https://ctv.timestravel.vn/api/catalog-edge?type=stamp',
    'https://ctv.timestravel.vn/api/catalog-edge?type=public_bundle&rev=pub-v62',
    'https://ctv.timestravel.vn/api/catalog-edge?type=index&rev=idx-v62',
    'https://ctv.timestravel.vn/api/catalog-edge?type=hotel_full&id=h1&h=abc&mh=mh1'
  ];

  let hits = 0;
  const totalRequests = 2000;
  const responses = await Promise.all(Array.from({ length: totalRequests }, (_, i) => {
    const targetUrl = endpoints[i % endpoints.length];
    return onRequestGet({
      request: new Request(targetUrl, { headers: { Cookie: cookieHeader } }),
      env, fetcher: mockFetcher, edgeCache
    });
  }));

  for (const res of responses) {
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Cache-Control'), 'private, no-store');
    if (String(res.headers.get('X-TT-Edge-Cache') || '').startsWith('HIT')) hits++;
  }

  const hitRatio = hits / totalRequests;
  assert.ok(hitRatio > 0.99, `Expected >99% Edge Cache HIT ratio, got ${(hitRatio * 100).toFixed(2)}%`);
  assert.equal(oauthCalls, 1, 'SA OAuth token must be fetched only ONCE across 2,000 concurrent requests');
  assert.ok(firestoreReads <= 25, `Expected <=25 total Firestore reads for 2,000 concurrent calls, got ${firestoreReads}`);

  // 4. Revoked epoch cookie MUST return 401 immediately
  const revokedSess = await signHmacToken({
    uid: 'ctv_code_general', group: 'general', epoch: 1,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600
  }, secret);
  const revRes = await onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=index', {
      headers: { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(revokedSess)}` }
    }),
    env, fetcher: mockFetcher, edgeCache
  });
  assert.equal(revRes.status, 401);
});

test('v6.2 Scale Fallback: FirestoreCatalog transparently falls back to Firestore REST when /api/catalog-edge returns 404', async () => {
  const { FirestoreCatalog } = await import('../src/FirestoreCatalog.js');
  let edgeTries = 0;
  let fsTries = 0;
  const client = new FirestoreCatalog({
    projectId: 'timestravelctv',
    edgeBase: '/api/catalog-edge',
    fetcher: async (url) => {
      if (String(url).startsWith('/api/catalog-edge')) {
        edgeTries++;
        return new Response('Not Found', { status: 404 });
      }
      fsTries++;
      return new Response(JSON.stringify({
        fields: { publicHash: { stringValue: 'fallback-ok' }, updatedAt: { stringValue: '2026-12-17' } }
      }), { status: 200 });
    }
  });
  const st = await client.fetchPublicStamp();
  assert.equal(st.publicHash, 'fallback-ok');
  assert.equal(edgeTries, 1);
  assert.equal(fsTries, 1);
});
