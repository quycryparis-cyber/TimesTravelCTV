'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

let Window;
try {
  ({ Window } = require(__pWork('tools', 'node_modules', 'happy-dom')));
} catch (_) {
  ({ Window } = require('happy-dom'));
}

function makeMockKv() {
  const store = new Map();
  let puts = 0;
  let gets = 0;
  let deletes = 0;
  return {
    store,
    get counts() { return { gets, puts, deletes, keys: store.size }; },
    async get(k) { gets++; return store.has(k) ? store.get(k) : null; },
    async put(k, v) { puts++; store.set(k, String(v)); },
    async delete(k) { deletes++; store.delete(k); }
  };
}

function makeTestRsaKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid-v66', alg: 'RS256', use: 'sig' };
  return { pem, pubJwk };
}

test('v6.6 Auth 1: /api/ctv-login preserves group codes (0 KV delete) & guides TIMES160120 to personal signup (403, 0 rate-limit strike)', async () => {
  const { onRequestPost: loginPost } = await import(pathToFileURL(path.join(ROOT, 'functions/api/ctv-login.js')).href);
  const kv = makeMockKv();
  const { pem } = makeTestRsaKeyPair();
  const env = {
    TT_SEC_KV: kv,
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v66-test-hmac-secret-timestravel-ctv-edge',
    TURNSTILE_SECRET_KEY: 'ts-secret',
    CTV_CODES_JSON: JSON.stringify({
      epoch: 2,
      codes: {
        TT2026: { group: 'general', status: 'active' }
      }
    }),
    CTV_VAULT_KEY: 'vault_v66_abc'
  };
  const okTs = async () => new Response(JSON.stringify({ success: true }), { status: 200 });

  // 1. TIMES160120 (shared signup code, not in CTV_CODES_JSON) -> 403 REGISTRATION_REQUIRED without burning strikes
  for (let i = 0; i < 6; i++) {
    const res = await loginPost({
      request: new Request('https://ctv.timestravel.vn/api/ctv-login', {
        method: 'POST',
        headers: { 'CF-Connecting-IP': '198.51.100.88', 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: i % 2 === 0 ? 'TIMES160120' : 'times160120', turnstileToken: 'valid-ts-token-1234' })
      }),
      env,
      fetcher: okTs
    });
    assert.equal(res.status, 403);
    const json = await res.json();
    assert.equal(json.ok, false);
    assert.equal(json.error, 'REGISTRATION_REQUIRED');
    assert.equal(json.requiresPersonalAccount, true);
    assert.equal(json.signupCode, 'TIMES160120');
    assert.match(json.message, /TIMES160120/);
  }
  assert.equal(kv.counts.puts, 0, 'TIMES160120 must NOT record rate-limit strikes');
  assert.equal(kv.counts.deletes, 0, 'TIMES160120 must perform 0 KV deletes');

  // 2. Group code TT2026 from same IP immediately succeeds with exact contract shape
  const okRes = await loginPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-login', {
      method: 'POST',
      headers: { 'CF-Connecting-IP': '198.51.100.88', 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'TT2026', turnstileToken: 'valid-ts-token-1234' })
    }),
    env,
    fetcher: okTs
  });
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.deepEqual(
    Object.keys(okJson).sort(),
    ['customToken', 'epoch', 'expiresAt', 'group', 'ok', 'vaultKey'],
    'Group code JSON response shape must remain 100% preserved'
  );
  assert.equal(okJson.ok, true);
  assert.equal(okJson.group, 'general');
  assert.equal(okJson.vaultKey, 'vault_v66_abc');
  assert.equal(kv.counts.deletes, 0, 'Clean group login must perform 0 KV deletes');
});

test('v6.6 Auth 2: /api/ctv-otp enforces single-key rate limit, Email/Zalo channels, HMAC verify, brute-force lock & Fallback A2', async () => {
  const otpMod = await import(pathToFileURL(path.join(ROOT, 'functions/api/ctv-otp.js')).href);
  const { verifyHmacToken } = await import(pathToFileURL(path.join(ROOT, 'functions/_lib/edgeAuth.js')).href);
  otpMod.clearOtpRamCacheForTest();

  const kv = makeMockKv();
  const { pem } = makeTestRsaKeyPair();
  const hmacSecret = 'v66-otp-hmac-secret-key-2026-timestravel';
  const baseEnv = {
    TT_SEC_KV: kv,
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    OTP_HMAC_SECRET: hmacSecret,
    GAS_WEB_APP_URL: 'https://script.google.com/macros/s/AKfycbTestRelay/exec'
  };

  // 1. Capabilities endpoint
  const capNoZalo = await (await otpMod.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp?action=capabilities'),
    env: baseEnv
  })).json();
  assert.deepEqual(capNoZalo, { ok: true, email: true, zalo: false });

  const capWithZalo = await (await otpMod.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp?action=capabilities'),
    env: { ...baseEnv, ZALO_ZNS_ACCESS_TOKEN: 'zns-tok', ZALO_OTP_TEMPLATE_ID: 'tpl-99' }
  })).json();
  assert.deepEqual(capWithZalo, { ok: true, email: true, zalo: true });

  // 2. Rejects non-VN phone and invalid invite codes
  const badPhoneRes = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({ action: 'send', email: 'ctv1@example.com', phone: '012345', fullName: 'Nguyen Van A', inviteCode: 'TIMES160120' })
    }),
    env: baseEnv
  });
  assert.equal(badPhoneRes.status, 400);

  const badInviteFetcher = async (url) => {
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };
  const badInvRes = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({ action: 'send', email: 'ctv1@example.com', phone: '0969024222', fullName: 'Nguyen Van A', inviteCode: 'FAKECODE99' })
    }),
    env: baseEnv,
    fetcher: badInviteFetcher
  });
  assert.equal(badInvRes.status, 403);

  // 3. Fallback A2 when GAS Email relay fails/throttled: refunds cooldown & returns FALLBACK_MANUAL_VERIFY
  let baseNow = 1_760_000_000_000;
  const failingGasFetcher = async () => new Response(JSON.stringify({ ok: false, quotaExceeded: true }), { status: 503 });
  const fbRes = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({ action: 'send', email: 'ctv1@example.com', phone: '+84 969.024.222', fullName: 'Nguyen Van A', inviteCode: 'TIMES160120', channel: 'email' })
    }),
    env: baseEnv,
    fetcher: failingGasFetcher,
    nowMs: baseNow
  });
  assert.equal(fbRes.status, 200);
  const fbJson = await fbRes.json();
  assert.equal(fbJson.ok, true);
  assert.equal(fbJson.deliveryStatus, 'FALLBACK_MANUAL_VERIFY');
  assert.ok(fbJson.fallbackToken);
  const verifiedFb = await verifyHmacToken(fbJson.fallbackToken, hmacSecret, Math.floor(baseNow / 1000));
  assert.equal(verifiedFb.manualVerify, true);
  assert.equal(verifiedFb.phone, '0969024222');
  assert.equal(kv.counts.puts, 0, 'Fallback A2 must refund cooldown and not write penalty to KV');

  // 4. Immediately after Fallback A2 (cooldown was refunded!), live GAS relay recovers and delivers Email OTP!
  let capturedGasBody = null;
  const liveRelayFetcher = async (url, init) => {
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok' }), { status: 200 });
    }
    if (url.includes('/portal_ctv_invites/VIPINV26')) {
      return new Response(JSON.stringify({
        fields: {
          code: { stringValue: 'VIPINV26' },
          active: { booleanValue: true },
          status: { stringValue: 'ACTIVE' },
          maxUses: { integerValue: '10' },
          usedCount: { integerValue: '2' }
        }
      }), { status: 200 });
    }
    if (url.includes('script.google.com')) {
      capturedGasBody = JSON.parse(init.body);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    if (url.includes('business.openapi.zalo.me')) {
      return new Response(JSON.stringify({ error: 0, message: 'Success' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const sendRes = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({ action: 'send', email: 'ctv1@example.com', phone: '0969024222', fullName: 'Nguyen Van A', inviteCode: 'VIPINV26', channel: 'email' })
    }),
    env: baseEnv,
    fetcher: liveRelayFetcher,
    nowMs: baseNow + 2000
  });
  assert.equal(sendRes.status, 200);
  const sendJson = await sendRes.json();
  assert.equal(sendJson.deliveryStatus, 'SENT');
  assert.equal(sendJson.inviteCode, 'VIPINV26');
  assert.ok(sendJson.otpChallengeToken);
  assert.equal(capturedGasBody.action, 'sendCtvOtpEmail');
  assert.equal(capturedGasBody.email, 'ctv1@example.com');
  assert.match(capturedGasBody.otpCode, /^\d{6}$/);
  assert.ok(capturedGasBody.sig && capturedGasBody.ts);

  // Only 1 KV key `otp_gate:<targetHash>` is ever created for this target!
  assert.equal(kv.store.size, 1);
  const [onlyKvKey] = [...kv.store.keys()];
  assert.ok(onlyKvKey.startsWith('otp_gate:'), `KV key must be otp_gate:<targetHash>, got ${onlyKvKey}`);

  // 5. Cooldown 60s enforced in Isolate RAM with ZERO extra KV writes!
  const putsBeforeFlood = kv.counts.puts;
  const cooldownRes = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({ action: 'send', email: 'ctv1@example.com', phone: '0969024222', fullName: 'Nguyen Van A', inviteCode: 'TIMES160120' })
    }),
    env: baseEnv,
    fetcher: liveRelayFetcher,
    nowMs: baseNow + 15_000
  });
  assert.equal(cooldownRes.status, 429);
  assert.equal(kv.counts.puts, putsBeforeFlood, 'Isolate RAM cooldown block must cause 0 KV writes');

  // 6. Expired challenge (+601s) rejected; valid OTP within 600s succeeds & returns otpProofToken
  const expiredVerify = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({
        action: 'verify',
        email: 'ctv1@example.com',
        phone: '0969024222',
        otpCode: capturedGasBody.otpCode,
        otpChallengeToken: sendJson.otpChallengeToken
      })
    }),
    env: baseEnv,
    nowMs: baseNow + 2000 + 605_000
  });
  assert.equal(expiredVerify.status, 401);

  const okVerify = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({
        action: 'verify',
        email: 'ctv1@example.com',
        phone: '0969024222',
        otpCode: capturedGasBody.otpCode,
        otpChallengeToken: sendJson.otpChallengeToken
      })
    }),
    env: baseEnv,
    nowMs: baseNow + 20_000
  });
  assert.equal(okVerify.status, 200);
  const okVerifyJson = await okVerify.json();
  assert.equal(okVerifyJson.ok, true);
  assert.equal(okVerifyJson.verified, true);
  const proof = await verifyHmacToken(okVerifyJson.otpProofToken, hmacSecret, Math.floor((baseNow + 20_000) / 1000));
  assert.equal(proof.typ, 'otp_proof');
  assert.equal(proof.inviteCode, 'VIPINV26');

  // 7. Brute-force protection: 5 wrong OTP guesses lock target with 429 on single KV key
  for (let i = 1; i <= 5; i++) {
    const wrong = await otpMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
        method: 'POST',
        body: JSON.stringify({
          action: 'verify',
          email: 'ctv1@example.com',
          phone: '0969024222',
          otpCode: '000000' === capturedGasBody.otpCode ? '999999' : '000000',
          otpChallengeToken: sendJson.otpChallengeToken
        })
      }),
      env: baseEnv,
      nowMs: baseNow + 25_000 + i
    });
    assert.equal(wrong.status, i === 5 ? 429 : 401);
  }
  const lockedEvenWithRightOtp = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({
        action: 'verify',
        email: 'ctv1@example.com',
        phone: '0969024222',
        otpCode: capturedGasBody.otpCode,
        otpChallengeToken: sendJson.otpChallengeToken
      })
    }),
    env: baseEnv,
    nowMs: baseNow + 30_000
  });
  assert.equal(lockedEvenWithRightOtp.status, 429);
  assert.equal(kv.store.size, 1, 'Still strictly 1 KV key otp_gate:<targetHash> after send + verify + brute-force lock');
});

test('v6.6 Auth 3: Server 403 Lock on PENDING_APPROVAL/REJECTED + Legacy Grace Rule + 90d Cookie + 485 Tran Hung Dao Directory + Firestore Rules', async () => {
  const { signRs256Jwt, signHmacToken, clearEdgeAuthCachesForTest, SESSION_COOKIE_NAME } = await import(
    pathToFileURL(path.join(ROOT, 'functions/_lib/edgeAuth.js')).href
  );
  const { onRequestPost: syncClaimsPost } = await import(
    pathToFileURL(path.join(ROOT, 'functions/api/sync-claims.js')).href
  );
  const { onRequestPost: refreshPost } = await import(
    pathToFileURL(path.join(ROOT, 'functions/api/ctv-refresh.js')).href
  );
  const { onRequestGet: catalogEdgeGet, clearCatalogEdgeCacheForTest } = await import(
    pathToFileURL(path.join(ROOT, 'functions/api/catalog-edge.js')).href
  );

  clearEdgeAuthCachesForTest();
  clearCatalogEdgeCacheForTest();

  const { pem, pubJwk } = makeTestRsaKeyPair();
  const secret = 'v66-edge-session-secret-timestravel';
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_WEB_API_KEY: 'AIzaTestKeyV66',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: secret,
    CTV_CODES_JSON: JSON.stringify({ epoch: 2, codes: { TT2026: { group: 'general', status: 'active' } } }),
    CTV_VAULT_KEY: 'vault_v66_secure'
  };

  let ctvDocsByUid = {
    uid_pending: { approvalStatus: 'PENDING_APPROVAL' },
    uid_rejected: { approvalStatus: 'REJECTED' },
    uid_approved: { approvalStatus: 'APPROVED' }
    // uid_legacy intentionally absent -> Legacy Grace Rule!
  };
  const updatedClaimsByUid = {};

  const mockFetcher = async (url, init) => {
    if (url.includes('service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-v66' }), { status: 200 });
    }
    if (url.includes('accounts:lookup')) {
      const tok = JSON.parse(init.body).idToken;
      const map = {
        'tok-pending': { localId: 'uid_pending', email: 'newctv@gmail.com' },
        'tok-legacy': { localId: 'uid_legacy', email: 'oldctv@gmail.com' },
        'tok-approved': { localId: 'uid_approved', email: 'approvedctv@gmail.com' }
      };
      return new Response(JSON.stringify({ users: [map[tok]] }), { status: 200 });
    }
    if (url.includes('/portal_admins/')) {
      return new Response('{}', { status: 404 });
    }
    if (url.includes('/portal_ctv_accounts/')) {
      const uid = decodeURIComponent(url.split('/portal_ctv_accounts/')[1].split('?')[0]);
      const rec = ctvDocsByUid[uid];
      if (!rec) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify({
        fields: { approvalStatus: { stringValue: rec.approvalStatus } }
      }), { status: 200 });
    }
    if (url.includes('accounts:update')) {
      const b = JSON.parse(init.body);
      updatedClaimsByUid[b.localId] = JSON.parse(b.customAttributes);
      return new Response(JSON.stringify({ localId: b.localId }), { status: 200 });
    }
    if (url.endsWith('/meta/index')) {
      return new Response(JSON.stringify({
        fields: {
          revision: { stringValue: 'r66' },
          indexHash: { stringValue: 'idx66' },
          itemsJson: { stringValue: JSON.stringify([{ id: 'h1', hotelName: 'HAIAN Riverfront' }]) }
        }
      }), { status: 200 });
    }
    if (url.includes('/portal_private/directory')) {
      return new Response(JSON.stringify({
        fields: {
          json: {
            stringValue: JSON.stringify({
              offices: [
                { city: 'Hà Nội', address: '415 Nguyễn Khang, Cầu Giấy, Hà Nội' },
                { city: 'Phú Thọ', address: 'LA18 Khu đô thị Thương Mại Việt Trì, Phú Thọ' },
                { city: 'Đà Nẵng', address: '465 Trần Hưng Đạo, Sơn Trà, Đà Nẵng' }
              ],
              staff: [{ name: 'Mai Khánh Linh', phone: '0969.024.222' }]
            })
          }
        }
      }), { status: 200 });
    }
    if (url.includes('/portal_allotment_visibility')) {
      return new Response(JSON.stringify({ documents: [] }), { status: 200 });
    }
    return new Response(JSON.stringify({ fields: { json: { stringValue: '[]' } } }), { status: 200 });
  };

  // 1. sync-claims for PENDING_APPROVAL CTV -> sets ctvAccess=false, ctvApproved=false, clears cookie
  const syncPendingRes = await syncClaimsPost({
    request: new Request('https://ctv.timestravel.vn/api/sync-claims', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-pending' }
    }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(syncPendingRes.status, 200);
  const syncPendingJson = await syncPendingRes.json();
  assert.equal(syncPendingJson.ctvApproved, false);
  assert.equal(syncPendingJson.approvalStatus, 'PENDING_APPROVAL');
  assert.equal(updatedClaimsByUid.uid_pending.ctvAccess, false);
  assert.equal(updatedClaimsByUid.uid_pending.ctvApproved, false);
  assert.equal(updatedClaimsByUid.uid_pending.approvalStatus, 'PENDING_APPROVAL');
  assert.ok((syncPendingRes.headers.get('Set-Cookie') || '').includes('Max-Age=0'));

  // 2. sync-claims for Legacy CTV (no portal_ctv_accounts doc) -> Legacy Grace Rule APPROVED + 90-day personal cookie!
  const syncLegacyRes = await syncClaimsPost({
    request: new Request('https://ctv.timestravel.vn/api/sync-claims', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-legacy' }
    }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(syncLegacyRes.status, 200);
  const syncLegacyJson = await syncLegacyRes.json();
  assert.equal(syncLegacyJson.ctvApproved, true);
  assert.equal(syncLegacyJson.approvalStatus, 'APPROVED');
  assert.equal(updatedClaimsByUid.uid_legacy.ctvAccess, true);
  assert.equal(updatedClaimsByUid.uid_legacy.ctvApproved, true);
  const legacyCookie = syncLegacyRes.headers.get('Set-Cookie') || '';
  assert.ok(legacyCookie.includes('HttpOnly') && legacyCookie.includes('Max-Age=7776000'));

  // 3. 90-day personal cookie refreshes via /api/ctv-refresh on iOS Safari; revokes immediately if later REJECTED
  const syncApprovedRes = await syncClaimsPost({
    request: new Request('https://ctv.timestravel.vn/api/sync-claims', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-approved' }
    }),
    env,
    fetcher: mockFetcher
  });
  const approvedCookiePair = (syncApprovedRes.headers.get('Set-Cookie') || '').split(';')[0];
  const refOk = await refreshPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-refresh', {
      method: 'POST',
      headers: { Cookie: approvedCookiePair }
    }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(refOk.status, 200);
  const refOkJson = await refOk.json();
  assert.equal(refOkJson.uid, 'uid_approved');
  assert.equal(refOkJson.customToken.split('.').length, 3);

  ctvDocsByUid.uid_approved = { approvalStatus: 'REJECTED' };
  const refRejected = await refreshPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-refresh', {
      method: 'POST',
      headers: { Cookie: approvedCookiePair }
    }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(refRejected.status, 403);
  ctvDocsByUid.uid_approved = { approvalStatus: 'APPROVED' };

  // 4. /api/catalog-edge: Guest -> 401 AUTH_REQUIRED; PENDING_APPROVAL JWT -> 403 ACCOUNT_PENDING_APPROVAL (even with stale group cookie!); APPROVED -> 200 + 485 Tran Hung Dao
  const nowSec = Math.floor(Date.now() / 1000);
  const makeFbJwt = (sub, extraClaims) => signRs256Jwt(
    {
      iss: 'https://securetoken.google.com/timestravelctv',
      aud: 'timestravelctv',
      sub,
      email: `${sub}@gmail.com`,
      iat: nowSec,
      exp: nowSec + 3600,
      ...extraClaims
    },
    pem,
    { kid: 'test-kid-v66' }
  );

  const guestIdx = await catalogEdgeGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=index'),
    env,
    fetcher: mockFetcher
  });
  assert.equal(guestIdx.status, 401);
  assert.equal((await guestIdx.json()).error, 'AUTH_REQUIRED');

  const pendingJwt = await makeFbJwt('uid_pending', {
    role: 'ctv',
    ctvAccess: false,
    ctvApproved: false,
    approvalStatus: 'PENDING_APPROVAL'
  });
  const staleOtherUserCookie = await signHmacToken(
    { uid: 'ctv_code_general', group: 'general', epoch: 2, iat: nowSec, exp: nowSec + 3600 },
    secret
  );
  const pendingIdx = await catalogEdgeGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=index', {
      headers: {
        Authorization: `Bearer ${pendingJwt}`,
        Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(staleOtherUserCookie)}`
      }
    }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(pendingIdx.status, 403, 'PENDING_APPROVAL user must receive 403 ACCOUNT_PENDING_APPROVAL even if stale cookie exists');
  assert.equal((await pendingIdx.json()).error, 'ACCOUNT_PENDING_APPROVAL');

  const approvedJwt = await makeFbJwt('uid_approved', {
    role: 'ctv',
    ctvAccess: true,
    ctvApproved: true,
    approvalStatus: 'APPROVED'
  });
  const approvedBundleRes = await catalogEdgeGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=public_bundle&rev=v66'),
    env,
    fetcher: mockFetcher
  });
  assert.equal((await approvedBundleRes.json()).directory, null);

  const authedBundleRes = await catalogEdgeGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=public_bundle&rev=v66', {
      headers: { Authorization: `Bearer ${approvedJwt}` }
    }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(authedBundleRes.status, 200);
  const authedBundle = await authedBundleRes.json();
  const dnOffice = authedBundle.directory.offices.find((o) => o.city === 'Đà Nẵng');
  const hnOffice = authedBundle.directory.offices.find((o) => o.city === 'Hà Nội');
  const ptOffice = authedBundle.directory.offices.find((o) => o.city === 'Phú Thọ');
  assert.equal(dnOffice.address, '485 Trần Hưng Đạo, Phường An Hải, Đà Nẵng');
  assert.equal(hnOffice.address, '415 Nguyễn Khang, Cầu Giấy, Hà Nội');
  assert.equal(ptOffice.address, 'LA18 Khu đô thị Thương Mại Việt Trì, Phú Thọ');

  // 5. Verify active (non-comment) firestore.rules enforce isApprovedPortalViewer(), design_history & portal_ctv_invites
  const rulesRaw = fs.readFileSync(__pWork("RC6", "SOURCE-PRIVATE", "firebase", "firestore.rules"), 'utf8');
  const activeRules = rulesRaw
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n');
  assert.match(activeRules, /function\s+isApprovedPortalViewer\s*\(\)/);
  assert.match(activeRules, /portal_ctv_accounts\/\$\(request\.auth\.uid\)/);
  for (const pathPattern of [
    /match\s+\/portal_auth_meta\/\{docId\}\s*\{\s*allow\s+get:\s*if\s+isApprovedPortalViewer\(\);/,
    /match\s+\/portal_vault\/\{vaultKey\}\/meta\/\{docId\}\s*\{\s*allow\s+get:\s*if\s+isApprovedPortalViewer\(\)\s*&&\s*docId\s+in\s+\['index',\s*'stamp'\];/,
    /match\s+\/portal_vault\/\{vaultKey\}\/hotels\/\{hotelId\}\s*\{\s*allow\s+get:\s*if\s+isApprovedPortalViewer\(\);/,
    /match\s+\/portal_media\/\{hotelId\}\s*\{\s*allow\s+get:\s*if\s+isApprovedPortalViewer\(\);/,
    /match\s+\/portal_private\/\{docId\}\s*\{\s*allow\s+get:\s*if\s+isApprovedPortalViewer\(\);/,
    /match\s+\/portal_public\/directory\s*\{\s*allow\s+get:\s*if\s+isApprovedPortalViewer\(\);/,
    /match\s+\/portal_public\/design_history\s*\{[\s\S]*?allow\s+write:\s*if\s+hasAdminPerm\('design_media'\)/,
    /match\s+\/portal_ctv_invites\/\{code\}\s*\{[\s\S]*?hasAdminPerm\('approve_ctv'\)/
  ]) {
    assert.match(activeRules, pathPattern);
  }
});

test('v6.6 Auth 4 (DOM E2E): HTML labels "Tra kỳ nghỉ/ Tính combo", TIMES160120 redirect, OTP signup -> #tt-auth-gate lock, recheck approval & cache wipe on user switch/logout', async () => {
  const entries = fs.readdirSync(ROOT);
  assert.ok(entries.includes('index.html'), 'index.html must stay lowercase');

  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const catalogHtml = fs.readFileSync(path.join(ROOT, 'catalog.html'), 'utf8');
  const pilot5Src = fs.readFileSync(path.join(ROOT, 'assets/pilot5.js'), 'utf8');

  // Static button label "Tra kỳ nghỉ/ Tính combo" & ?v=v6.5 preservation & zero VisualEditor static import & zero emoji
  assert.match(indexHtml, /data-drawer-route="stay">Tra kỳ nghỉ\/ Tính combo<\/button>/);
  assert.match(indexHtml, /data-route="stay">Tra kỳ nghỉ\/ Tính combo<\/a>/);
  assert.match(indexHtml, /id="p4-to-stay"[^>]*>Tra kỳ nghỉ\/ Tính combo<\/button>/);
  assert.match(catalogHtml, /data-route="stay">Tra kỳ nghỉ\/ Tính combo<\/a>/);
  assert.match(catalogHtml, /id="p4-to-stay"[^>]*>Tra kỳ nghỉ\/ Tính combo<\/button>/);
  const idxVer = indexHtml.match(/\?v=v6\.[6-9]\b/)?.[0];
  assert.ok(idxVer && catalogHtml.includes(idxVer), 'Must align ?v=v6.x across index.html & catalog.html');
  assert.doesNotMatch(pilot5Src, /VisualEditor\.js|views\/ve\//, 'pilot5.js must have 0 static VisualEditor imports');
  for (const [name, content] of [['index.html', indexHtml], ['catalog.html', catalogHtml], ['assets/pilot5.js', pilot5Src]]) {
    assert.equal(/\p{Extended_Pictographic}/u.test(content), false, `${name} must contain 0 emojis`);
  }

  // Mount real index.html in happy-dom and run initP5 end-to-end
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  win.document.write(indexHtml);
  const globalKeys = [
    'window',
    'document',
    'location',
    'history',
    'HTMLElement',
    'Node',
    'Event',
    'CustomEvent',
    'localStorage',
    'sessionStorage'
  ];
  const prevDescriptors = {};
  for (const k of globalKeys) {
    prevDescriptors[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, {
      value: k === 'window' ? win : win[k],
      configurable: true,
      writable: true
    });
  }

  try {
    const pilotMod = await import(pathToFileURL(path.join(ROOT, 'assets/pilot5.js')).href);
    const { canUnlockCtvVault } = await import(pathToFileURL(path.join(ROOT, 'src/FirestoreCatalog.js')).href);

    let currentFbUser = null;
    const ctvAccounts = new Map();
    const deletedIdbNames = [];
    let cookieDeleteCalls = 0;
    const dispatchedFbEvents = [];

    document.addEventListener('times-firebase-user', (ev) => {
      dispatchedFbEvents.push(ev.detail);
    });

    const prevIdb = globalThis.indexedDB;
    globalThis.indexedDB = {
      deleteDatabase(name) {
        deletedIdbNames.push(name);
        const req = {};
        queueMicrotask(() => { if (typeof req.onsuccess === 'function') req.onsuccess(); });
        return req;
      }
    };

    try {
      const mockClient = {
        isDemo: false,
        remember: true,
        config: { workflow: false, sparkAuthOnly: true, vapidKey: '' },
        auth: { get currentUser() { return currentFbUser; } },
        async boot() {},
        async refreshEdgeSession() { return null; },
        async syncAdminClaimsEdge() {
          const doc = currentFbUser ? ctvAccounts.get(currentFbUser.uid) : null;
          const approved = !doc || doc.approvalStatus === 'APPROVED';
          return { ok: true, updated: true, ctvApproved: approved, approvalStatus: approved ? 'APPROVED' : 'PENDING_APPROVAL', vaultKey: approved ? 'vk_approved_90d' : '' };
        },
        async loginShortCodeEdge({ code }) {
          if (String(code).toUpperCase() === 'TIMES160120') {
            throw Object.assign(new Error('REGISTRATION_REQUIRED'), { status: 403 });
          }
          throw Object.assign(new Error('INVALID_CODE'), { status: 401 });
        },
        async signUp(email) {
          currentFbUser = {
            uid: 'uid_new_ctv',
            email,
            emailVerified: false,
            async getIdToken() { return 'tok_new_ctv'; },
            async reload() {}
          };
          return currentFbUser;
        },
        async signIn(email) {
          currentFbUser = {
            uid: email.startsWith('approved') ? 'uid_approved_ctv' : 'uid_new_ctv',
            email,
            emailVerified: true,
            async getIdToken() { return 'tok_' + currentFbUser.uid; },
            async reload() {}
          };
          return currentFbUser;
        },
        async logout() {
          currentFbUser = null;
        },
        async rpc() {
          return { ok: true, role: 'ctv', profile: { fullName: 'CTV Test', role: 'ctv' } };
        }
      };

      const mockFsClient = {
        async getAdminRecord() { return null; },
        async getCtvAccount(uid) { return ctvAccounts.get(uid) || null; },
        async createCtvAccount(uid, data) {
          const rec = { ...data, uid, approvalStatus: 'PENDING_APPROVAL' };
          ctvAccounts.set(uid, rec);
          return rec;
        },
        async validateCtvInviteCode(code) {
          return { valid: String(code).toUpperCase() === 'TIMES160120', code: 'TIMES160120' };
        }
      };

      const mockUiFetcher = async (url, init) => {
        if (String(url).includes('/api/ctv-otp?action=capabilities')) {
          return new Response(JSON.stringify({ ok: true, email: true, zalo: true }), { status: 200 });
        }
        if (String(url).includes('/api/ctv-otp')) {
          const body = JSON.parse(init.body);
          if (body.action === 'send') {
            return new Response(JSON.stringify({
              ok: true,
              deliveryStatus: 'SENT',
              channel: body.channel,
              inviteCode: body.inviteCode,
              cooldownSec: 60,
              otpChallengeToken: 'chal_tok_v66',
              message: 'Đã gửi mã OTP 6 chữ số.'
            }), { status: 200 });
          }
          if (body.action === 'verify') {
            if (body.otpCode === '654321' && body.otpChallengeToken === 'chal_tok_v66') {
              return new Response(JSON.stringify({ ok: true, verified: true, otpProofToken: 'proof_tok_v66' }), { status: 200 });
            }
            return new Response(JSON.stringify({ ok: false, verified: false, message: 'Mã OTP chưa đúng.' }), { status: 401 });
          }
        }
        if (String(url).includes('/api/ctv-refresh') && init?.method === 'DELETE') {
          cookieDeleteCalls++;
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response('{}', { status: 404 });
      };

      await pilotMod.initP5({
        client: mockClient,
        fsClient: mockFsClient,
        fetcher: mockUiFetcher,
        isEdge: true
      });

      // Step A: Entering TIMES160120 in #tt-gate-code redirects to #tt-gate-signup and pre-fills TIMES160120 + detects Zalo capability
      document.getElementById('gate-tab-code').click();
      document.getElementById('gate-access-code').value = 'TIMES160120';
      await document.getElementById('tt-gate-code').onsubmit({
        preventDefault() {},
        currentTarget: document.getElementById('tt-gate-code')
      });
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(document.getElementById('tt-gate-signup').hidden, false, 'Must switch to #tt-gate-signup tab');
      assert.equal(document.getElementById('gate-signup-invite').value, 'TIMES160120', 'Must pre-fill TIMES160120');
      assert.equal(document.getElementById('gate-otp-zalo-opt').hidden, false, 'Must auto-unhide Zalo OTP radio when capabilities report zalo: true');

      // Step B: Seed stale pricing caches in localStorage & sessionStorage to verify they get wiped upon PENDING_APPROVAL login
      localStorage.setItem('vaultKey', 'old_secret_vault');
      localStorage.setItem('tt_p4_access_code', 'old_p4_code');
      localStorage.setItem('ctv_access_code', 'old_code');
      localStorage.setItem('tt-ctv-cache-v5:https://script.google.com/exec', '{"items":[1,2,3]}');
      localStorage.setItem('tt-ctv-d5:r1:h1', '{"programs":[]}');
      sessionStorage.setItem('tt_p4_access_code', 'old_sess_code');

      // Fill personal signup form, send OTP, verify 654321, and submit
      const signupForm = document.getElementById('tt-gate-signup');
      signupForm.elements.namedItem('fullName').value = 'Trần Minh CTV';
      signupForm.elements.namedItem('phone').value = '+84 912.345.678';
      signupForm.elements.namedItem('email').value = 'minh.ctv@gmail.com';
      signupForm.elements.namedItem('password').value = 'SecretPass123';
      signupForm.elements.namedItem('area').value = 'Đà Nẵng';

      await document.getElementById('gate-send-otp-btn').onclick();
      assert.equal(document.getElementById('gate-otp-verify-row').hidden, false, 'OTP input row must unhide after send');
      document.getElementById('gate-signup-otp').value = '654321';

      await signupForm.onsubmit({ preventDefault() {}, currentTarget: signupForm });

      // CRITICAL SECURITY ASSERTION: #tt-auth-gate MUST STAY VISIBLE for PENDING_APPROVAL!
      const gate = document.getElementById('tt-auth-gate');
      const pendingBox = document.getElementById('tt-gate-pending-box');
      assert.equal(gate.hidden, false, 'CRITICAL: #tt-auth-gate MUST NOT hide for PENDING_APPROVAL CTV');
      assert.equal(document.body.classList.contains('auth-locked'), true);
      assert.equal(pendingBox.hidden, false, 'Pending approval status panel must be visible');
      assert.equal(
        document.getElementById('gate-pending-msg').textContent,
        'Tài khoản của bạn đã đăng ký thành công và đang chờ Quản trị viên (chị Linh) phê duyệt mở quyền xem bảng giá CTV'
      );
      assert.equal(document.getElementById('gate-pending-recheck-btn').textContent, 'Kiểm tra lại trạng thái duyệt');
      assert.equal(document.getElementById('gate-pending-logout-btn').textContent, 'Đăng xuất');

      // Verify CustomEvent('times-firebase-user') locks vault in prompt4.js
      const lastEv = dispatchedFbEvents[dispatchedFbEvents.length - 1];
      assert.equal(lastEv.approvalStatus, 'PENDING_APPROVAL');
      assert.equal(lastEv.ctvApproved, false);
      assert.equal(canUnlockCtvVault(lastEv), false, 'canUnlockCtvVault must return false for PENDING_APPROVAL event detail');

      // Verify all sensitive pricing caches were wiped
      assert.equal(localStorage.getItem('vaultKey'), null);
      assert.equal(localStorage.getItem('tt_p4_access_code'), null);
      assert.equal(localStorage.getItem('ctv_access_code'), null);
      assert.equal(localStorage.getItem('tt-ctv-cache-v5:https://script.google.com/exec'), null);
      assert.equal(localStorage.getItem('tt-ctv-d5:r1:h1'), null);
      assert.equal(sessionStorage.getItem('tt_p4_access_code'), null);
      assert.ok(deletedIdbNames.includes('TimesTravelCache') && deletedIdbNames.includes('portal_hotels'));
      assert.ok(cookieDeleteCalls >= 1);

      // Step C: Admin (chị Linh) approves account -> clicking "Kiểm tra lại trạng thái duyệt" unlocks #tt-auth-gate immediately!
      ctvAccounts.set('uid_new_ctv', { ...ctvAccounts.get('uid_new_ctv'), approvalStatus: 'APPROVED' });
      await document.getElementById('gate-pending-recheck-btn').onclick();
      assert.equal(gate.hidden, true, 'Approved CTV must unlock #tt-auth-gate after recheck');
      assert.equal(pendingBox.hidden, true);
      const approvedEv = dispatchedFbEvents[dispatchedFbEvents.length - 1];
      assert.equal(approvedEv.approvalStatus, 'APPROVED');
      assert.equal(approvedEv.ctvApproved, true);
      assert.equal(canUnlockCtvVault(approvedEv), true);

      // Step D: Clicking Logout wipes cache + deletes cookie + re-locks #tt-auth-gate
      localStorage.setItem('vaultKey', 'approved_vault_123');
      const prevCookieDeletes = cookieDeleteCalls;
      await document.getElementById('mast-logout-btn').onclick();
      assert.equal(gate.hidden, false, 'Logout must re-lock #tt-auth-gate');
      assert.equal(localStorage.getItem('vaultKey'), null, 'Logout must wipe vaultKey');
      assert.ok(cookieDeleteCalls > prevCookieDeletes, 'Logout must call DELETE /api/ctv-refresh');
    } finally {
      globalThis.indexedDB = prevIdb;
    }
  } finally {
    for (const k of globalKeys) {
      if (prevDescriptors[k]) {
        Object.defineProperty(globalThis, k, prevDescriptors[k]);
      } else {
        delete globalThis[k];
      }
    }
    await win.happyDOM.close();
  }
});
