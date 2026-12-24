/**
 * Times Travel CTV v6.8.40 — Zalo OTP 5-Layer Cloudflare Anti-Bot/Anti-Spam + Auto-Refresh OA v4 + Tingee M24 Upgrades Tests
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const loadEsm = (relPath) => import(pathToFileURL(path.join(ROOT, relPath)).href);

function createMockKv() {
  const map = new Map();
  return {
    map,
    async get(k) { return map.has(k) ? map.get(k) : null; },
    async put(k, v) { map.set(k, String(v)); },
    async delete(k) { map.delete(k); }
  };
}

test('Zalo OTP Anti-Bot [1/3]: Honeypot, instant bot dwell (<1.2s), and Pre-ZNS duplicate-phone block with 0 ZNS calls', async () => {
  const otp = await loadEsm('functions/api/ctv-otp.js');
  otp.clearOtpRamCacheForTest();
  const { generateKeyPairSync } = require('node:crypto');
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  let znsCalls = 0;
  const fetcher = async (url) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('ops_lookup_index/phone__0969024222')) {
      return new Response(JSON.stringify({
        name: 'projects/timestravelctv/databases/(default)/documents/ops_lookup_index/phone__0969024222',
        fields: { ctvUid: { stringValue: 'existing-ctv-uid' }, active: { booleanValue: true }, status: { stringValue: 'ACTIVE' } }
      }), { status: 200 });
    }
    if (u.includes('firestore.googleapis.com')) {
      return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
    }
    if (u.includes('business.openapi.zalo.me')) {
      znsCalls += 1;
      return new Response(JSON.stringify({ error: 0, message: 'Success' }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  };

  const kv = createMockKv();
  const env = {
    OTP_HMAC_SECRET: 'test-otp-secret-123',
    ZALO_ZNS_ACCESS_TOKEN: 'live-zns-token',
    ZALO_OTP_TEMPLATE_ID: '345678',
    FB_SA_CLIENT_EMAIL: 'mock@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    TT_SEC_KV: kv
  };
  const nowMs = Date.UTC(2026, 11, 24, 12, 0, 0);

  // 1) Honeypot filled -> 403 BOT_BEHAVIOR_BLOCKED, 0 ZNS calls
  const rHp = await otp.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
      body: JSON.stringify({ action: 'send', email: 'bot@test.com', phone: '0912345678', fullName: 'Bot', channel: 'zalo', websiteHp: 'http://spam.link' })
    }),
    env,
    fetcher,
    nowMs
  });
  assert.equal(rHp.status, 403);
  assert.equal((await rHp.json()).error, 'BOT_BEHAVIOR_BLOCKED');
  assert.equal(znsCalls, 0);

  // 2) Instant bot dwell (<1200ms) -> 403 BOT_BEHAVIOR_BLOCKED, 0 ZNS calls
  const rFast = await otp.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
      body: JSON.stringify({ action: 'send', email: 'bot2@test.com', phone: '0912345678', fullName: 'Bot', channel: 'zalo', formOpenedAtMs: nowMs - 250 })
    }),
    env,
    fetcher,
    nowMs
  });
  assert.equal(rFast.status, 403);
  assert.equal((await rFast.json()).error, 'BOT_BEHAVIOR_BLOCKED');
  assert.equal(znsCalls, 0);

  // 3) Already registered CTV phone (0969024222) -> 409 DUPLICATE_PHONE_BLOCKED BEFORE ZNS, 0 ZNS calls!
  const rDup = await otp.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
      body: JSON.stringify({ action: 'send', email: 'newuser@test.com', phone: '0969024222', fullName: 'Dup User', channel: 'zalo', formOpenedAtMs: nowMs - 5000 })
    }),
    env,
    fetcher,
    nowMs
  });
  assert.equal(rDup.status, 409);
  assert.equal((await rDup.json()).error, 'DUPLICATE_PHONE_BLOCKED');
  assert.equal(znsCalls, 0);
});

test('Zalo OTP Anti-Spam [2/3]: Per-Phone shield blocks email rotation (max 3/15m) & Per-IP shield blocks multi-phone spraying (max 5/15m)', async () => {
  const otp = await loadEsm('functions/api/ctv-otp.js');
  otp.clearOtpRamCacheForTest();
  let znsCalls = 0;
  const fetcher = async (url) => {
    if (String(url).includes('business.openapi.zalo.me')) {
      znsCalls += 1;
      return new Response(JSON.stringify({ error: 0, message: 'Success' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };
  const kv = createMockKv();
  const env = {
    OTP_HMAC_SECRET: 'test-otp-secret-123',
    ZALO_ZNS_ACCESS_TOKEN: 'live-zns-token',
    ZALO_OTP_TEMPLATE_ID: '345678',
    TT_SEC_KV: kv
  };
  const baseMs = Date.UTC(2026, 11, 24, 12, 0, 0);

  // Rotate 4 different emails targeting SAME phone (spaced 65s apart to pass 60s cooldown) -> 4th MUST be blocked 429 OTP_PHONE_RATE_LIMITED
  for (let i = 0; i < 3; i++) {
    const t = baseMs + i * 65_000;
    const res = await otp.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': `10.0.0.${i + 1}` },
        body: JSON.stringify({ action: 'send', email: `rot${i}@mail.com`, phone: '0981112223', fullName: 'Test', channel: 'zalo', formOpenedAtMs: t - 5000 })
      }),
      env,
      fetcher,
      nowMs: t
    });
    assert.equal(res.status, 200);
  }
  const blockedPhone = await otp.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.0.0.99' },
      body: JSON.stringify({ action: 'send', email: 'rot4@mail.com', phone: '0981112223', fullName: 'Test', channel: 'zalo', formOpenedAtMs: baseMs + 200_000 })
    }),
    env,
    fetcher,
    nowMs: baseMs + 210_000
  });
  assert.equal(blockedPhone.status, 429);
  assert.equal((await blockedPhone.json()).error, 'OTP_PHONE_RATE_LIMITED');
  assert.equal(znsCalls, 3);

  // Same IP spraying 6 DIFFERENT phones -> 6th MUST be blocked 429 OTP_IP_RATE_LIMITED
  for (let i = 0; i < 5; i++) {
    const res = await otp.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.77' },
        body: JSON.stringify({ action: 'send', email: `spray${i}@mail.com`, phone: `098765432${i}`, fullName: 'Spray', channel: 'zalo', formOpenedAtMs: baseMs - 5000 })
      }),
      env,
      fetcher,
      nowMs: baseMs + i * 2000
    });
    assert.equal(res.status, 200);
  }
  const blockedIp = await otp.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.77' },
      body: JSON.stringify({ action: 'send', email: 'spray6@mail.com', phone: '0987654329', fullName: 'Spray', channel: 'zalo', formOpenedAtMs: baseMs - 5000 })
    }),
    env,
    fetcher,
    nowMs: baseMs + 15_000
  });
  assert.equal(blockedIp.status, 429);
  assert.equal((await blockedIp.json()).error, 'OTP_IP_RATE_LIMITED');
});

test('Zalo OA v4 Auto-Refresh [3/3] + Tingee M24 UUID v4, 6 compact statuses & strict no-static-fallback', async () => {
  const otp = await loadEsm('functions/api/ctv-otp.js');
  const tingee = await loadEsm('functions/_lib/tingeeClient.js');
  otp.clearOtpRamCacheForTest();

  let oauthCalls = 0;
  let znsTokensUsed = [];
  const fetcher = async (url, opts) => {
    const u = String(url);
    if (u.includes('oauth.zaloapp.com/v4/oa/access_token')) {
      oauthCalls += 1;
      return new Response(JSON.stringify({
        access_token: `fresh-oa-tok-${oauthCalls}`,
        refresh_token: `rotated-refresh-${oauthCalls}`,
        expires_in: 90000
      }), { status: 200 });
    }
    if (u.includes('business.openapi.zalo.me/message/template')) {
      znsTokensUsed.push(opts.headers.access_token);
      return new Response(JSON.stringify({ error: 0, message: 'Success' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const kv = createMockKv();
  const env = {
    OTP_HMAC_SECRET: 'test-otp-secret-123',
    ZALO_APP_ID: '123456789',
    ZALO_APP_SECRET: 'zalo-app-secret',
    ZALO_ZNS_REFRESH_TOKEN: 'initial-refresh-tok',
    ZALO_OTP_TEMPLATE_ID: '345678',
    TT_SEC_KV: kv
  };
  const nowMs = Date.UTC(2026, 11, 24, 12, 0, 0);

  const res = await otp.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.1' },
      body: JSON.stringify({ action: 'send', email: 'ctv_refresh@mail.com', phone: '0911223344', fullName: 'CTV Moi', channel: 'zalo', formOpenedAtMs: nowMs - 4000 })
    }),
    env,
    fetcher,
    nowMs
  });
  assert.equal(res.status, 200);
  assert.equal(oauthCalls, 1);
  assert.deepEqual(znsTokensUsed, ['fresh-oa-tok-1']);
  const cachedKv = JSON.parse(kv.map.get('zalo_oa_token_v4'));
  assert.equal(cachedKv.refreshToken, 'rotated-refresh-1');

  // Tingee M24 checks: 6 compact status labels + strict rejection on incomplete API response
  assert.equal(tingee.formatTingeeStatusLabel('PENDING_PAYMENT'), 'Chờ thanh toán');
  assert.equal(tingee.formatTingeeStatusLabel('PARTIALLY_PAID'), 'Đã thu một phần');
  assert.equal(tingee.formatTingeeStatusLabel('PAID'), 'Đủ thu');
  assert.equal(tingee.formatTingeeStatusLabel('NEEDS_RECONCILE'), 'Cần đối soát');
  assert.equal(tingee.formatTingeeStatusLabel('EXPIRED'), 'QR hết hạn');
  assert.equal(tingee.formatTingeeStatusLabel('CANCELLED'), 'Đã hủy');

  const cfg = tingee.resolveTingeeEnvConfig({ TINGEE_CLIENT_ID_UAT: 'c1', TINGEE_SECRET_UAT: 's1' }, {}, 'uat');
  const badApi = await tingee.tingeeGenerateDynamicQr({
    config: cfg,
    amount: 1000000,
    content: 'TIMESBK000999',
    fetcher: async () => new Response(JSON.stringify({ code: '00', data: { qrCode: '000201' } }), { status: 200 }) // missing qrAccount & billId!
  });
  assert.equal(badApi.ok, false);
  assert.equal(badApi.error, 'TINGEE_INCOMPLETE_QR_RESPONSE');

  // Signed Tingee test-url ping probe MUST return HTTP 200 { code: '00', ping: true } without touching Firestore
  const webhook = await loadEsm('functions/api/tingee-webhook.js');
  const pingBody = JSON.stringify({ event: 'PING', timestamp: nowMs });
  const pingHdrs = await tingee.buildTingeeAuthHeaders('c1', 's1', pingBody, nowMs);
  const pingRes = await webhook.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/tingee-webhook', { method: 'POST', headers: pingHdrs, body: pingBody }),
    env: { TINGEE_CLIENT_ID_UAT: 'c1', TINGEE_SECRET_UAT: 's1' },
    nowMs
  });
  assert.equal(pingRes.status, 200);
  const pingJson = await pingRes.json();
  assert.equal(pingJson.code, '00');
  assert.equal(pingJson.ping, true);
});
