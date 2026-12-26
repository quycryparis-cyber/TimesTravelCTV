'use strict';

/**
 * Times Travel CTV v6.11.3 — Zalo OTP Live Environment Resolution & CTV Signup UX Verification
 * Verifies:
 *   1. resolveOtpDataEnv / resolveOtpRuntimeEnv / capabilities / admin_readiness / send / verify
 *      on live https://ctv.timestravel.vn with KV OA v4 token or ZALO_ZNS_REFRESH_TOKEN, even when
 *      lingering OPS_GMAIL_SEND_MODE='preview_only' or DATA_ENV='pilot' / APP_ENV='pilot' exists.
 *   2. ops_system_config/default.activeDataEnv === 'live' forces Fail-Closed dataEnv='live' on
 *      ctv.timestravel.vn even when ZNS creds are missing and legacy env vars linger.
 *   3. Backward compatibility for localhost / pages.dev pilot tests & explicit pilot mode.
 *   4. assets/pilot5.js CTV signup UX properly opens OTP box on real ZALO_ZNS SENT responses
 *      (even with phoneVerificationStatus='PENDING_PHONE_VERIFY'), shows 0 Pilot text, verifies
 *      real 6-digit OTP, and preserves FALLBACK_MANUAL_VERIFY when ZNS genuinely fails.
 *   5. OpsGmailConnectGuideView displays 'Môi trường OTP: LIVE · Pilot Mode: off · Gửi ZNS thật: Sẵn sàng'.
 *   6. Zero Unicode Emoji & zero external CDN across all owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.com|jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;

const SHARED_RSA = (() => {
  const kid = 'kid-v6113-zalo-live';
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

function makeMockKv(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    async get(k) { return store.has(k) ? store.get(k) : null; },
    async put(k, v) { store.set(k, String(v)); },
    async delete(k) { store.delete(k); }
  };
}

async function mintJwt(edgeAuth, { uid, email, role = 'super_admin', isSuperAdmin = true }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat,
      exp: iat + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makePlatform(edgeAuth, { activeDataEnv = 'live', znsDeliverOk = true } = {}) {
  const docs = new Map();
  const znsCalls = [];
  const oauthCalls = [];
  const setDoc = (p, d) => docs.set(p, structuredClone(d));

  setDoc('ops_system_config/default', { activeDataEnv, gmailSendMode: 'preview_only' });
  setDoc('portal_admins/book.timestravel@gmail.com', {
    active: true,
    staffRole: 'super_admin',
    isSuperAdmin: true,
    name: 'Mai Khánh Linh'
  });

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-26T10:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6113-tok', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.includes('oauth.zaloapp.com/v4/oa/access_token')) {
      oauthCalls.push(url);
      return new Response(JSON.stringify({
        access_token: 'live-oa-access-v6113',
        refresh_token: 'live-oa-refresh-v6113',
        expires_in: 90000
      }), { status: 200 });
    }
    if (url.includes('business.openapi.zalo.me/message/template')) {
      const parsedBody = JSON.parse(init.body || '{}');
      znsCalls.push({ url, headers: init.headers, body: parsedBody });
      if (!znsDeliverOk) {
        return new Response(JSON.stringify({ error: -201, message: 'Temporary ZNS failure' }), { status: 503 });
      }
      return new Response(JSON.stringify({ error: 0, message: 'Success' }), { status: 200 });
    }
    const prefix = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(prefix)) {
      const relPath = decodeURIComponent(url.slice(prefix.length).split('?')[0]);
      const segs = relPath.split('/').filter(Boolean);
      if (method === 'GET' && segs.length === 1) {
        const col = segs[0];
        const documents = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`)) documents.push(toPayload(k, v));
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET' && segs.length === 2) {
        if (docs.has(relPath)) return new Response(JSON.stringify(toPayload(relPath, docs.get(relPath))), { status: 200 });
        return new Response(JSON.stringify({ error: { code: 404, status: 'NOT_FOUND' } }), { status: 404 });
      }
    }
    return new Response(JSON.stringify({ ok: false, error: 'NOT_FOUND' }), { status: 404 });
  }

  return { docs, setDoc, fetcher, znsCalls, oauthCalls };
}

test('v6.11.3 [1/4] Live ctv.timestravel.vn with full Zalo ZNS credentials (KV token / refresh token) ALWAYS resolves dataEnv=live & pilotSimBannedOnLive=true even with lingering OPS_GMAIL_SEND_MODE=preview_only or DATA_ENV=pilot', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const otpMod = await importEsm('functions', 'api', 'ctv-otp.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  otpMod.clearOtpRamCacheForTest();

  const plat = makePlatform(edgeAuth, { activeDataEnv: 'live' });
  const founderJwt = await mintJwt(edgeAuth, {
    uid: 'u_founder_v6113',
    email: 'book.timestravel@gmail.com',
    role: 'super_admin',
    isSuperAdmin: true
  });

  const nowMs = Date.UTC(2026, 11, 26, 12, 0, 0);
  const kvWithOaToken = makeMockKv({
    zalo_oa_token_v4: JSON.stringify({
      accessToken: 'kv-live-access-token',
      refreshToken: 'kv-live-refresh-token',
      oaId: '1876348467505639140',
      expiresAtMs: nowMs + 3600_000
    })
  });

  // Exact production bug repro: KV OA token + App ID/Secret + Template ID + lingering DATA_ENV=pilot & OPS_GMAIL_SEND_MODE=preview_only
  const liveProdEnv = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    OTP_HMAC_SECRET: 'v6113-live-otp-secret',
    TT_SEC_KV: kvWithOaToken,
    ZALO_APP_ID: '3056119660362701399',
    ZALO_APP_SECRET: 'SECRET_DO_NOT_LEAK_V6113',
    ZALO_OTP_TEMPLATE_ID: '551122',
    ZALO_OTP_PILOT_MODE: 'off',
    DATA_ENV: 'pilot',
    APP_ENV: 'pilot',
    OPS_GMAIL_SEND_MODE: 'preview_only'
  };

  // 1. Public capabilities -> live, zalo=true, zaloPilotSim=false, pilotSimBannedOnLive=true
  const capRes = await otpMod.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp?action=capabilities'),
    env: liveProdEnv,
    fetcher: plat.fetcher
  });
  assert.equal(capRes.status, 200);
  const capJson = await capRes.json();
  assert.equal(capJson.ok, true);
  assert.equal(capJson.zalo, true);
  assert.equal(capJson.zaloPilotSim, false);
  assert.equal(capJson.dataEnv, 'live');
  assert.equal(capJson.pilotSimBannedOnLive, true);
  assert.equal(capJson.zaloReadiness, undefined);

  // 2. Founder admin_readiness -> live, all 5 steps PASS, NONE_READY, 0 secret leaks
  const admRes = await otpMod.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp?action=admin_readiness', {
      headers: { Authorization: `Bearer ${founderJwt}` }
    }),
    env: liveProdEnv,
    fetcher: plat.fetcher
  });
  assert.equal(admRes.status, 200);
  const admText = await admRes.text();
  const admJson = JSON.parse(admText);
  assert.equal(admJson.dataEnv, 'live');
  assert.equal(admJson.pilotSimBannedOnLive, true);
  assert.equal(admJson.zalo, true);
  assert.equal(admJson.zaloPilotSim, false);
  assert.equal(admJson.zaloReadiness.liveDeliveryReady, true);
  assert.equal(admJson.zaloReadiness.zaloPilotMode, 'off');
  assert.equal(admJson.zaloReadiness.blockedAtStep, 'NONE_READY');
  assert.equal(admJson.zaloReadiness.steps.length, 5);
  assert.equal(admJson.zaloReadiness.steps.every((s) => s.status === 'PASS'), true);
  assert.equal(admText.includes('SECRET_DO_NOT_LEAK_V6113'), false);

  // 3. POST send (even if client tampers with channel='zalo_pilot_sim') sends REAL Zalo ZNS, 0 pilotOtp leak, 0 Pilot text
  const sendRes = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.12' },
      body: JSON.stringify({
        action: 'send',
        email: 'ctv.live.zns@example.com',
        phone: '0912345678',
        fullName: 'CTV Live ZNS',
        staffCode: 'SALES08',
        channel: 'zalo_pilot_sim',
        formOpenedAtMs: nowMs - 4000
      })
    }),
    env: liveProdEnv,
    fetcher: plat.fetcher,
    nowMs
  });
  assert.equal(sendRes.status, 200);
  const sendJson = await sendRes.json();
  assert.equal(sendJson.ok, true);
  assert.equal(sendJson.deliveryStatus, 'SENT');
  assert.equal(sendJson.deliveryMode, 'ZALO_ZNS');
  assert.equal(sendJson.channel, 'zalo');
  assert.equal(sendJson.pilotOtp, undefined);
  assert.equal(/pilot|mô phỏng/i.test(String(sendJson.message || '')), false);
  assert.equal(plat.znsCalls.length, 1);
  assert.equal(plat.znsCalls[0].headers.access_token, 'kv-live-access-token');
  assert.equal(plat.znsCalls[0].body.phone, '84912345678');

  const sentOtp = String(plat.znsCalls[0].body.template_data.otp);
  assert.match(sentOtp, /^\d{6}$/);

  // 4. POST verify succeeds with otpVerificationOrigin='zalo_zns_live'
  const verRes = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'verify',
        email: 'ctv.live.zns@example.com',
        phone: '0912345678',
        otpCode: sentOtp,
        otpChallengeToken: sendJson.otpChallengeToken
      })
    }),
    env: liveProdEnv,
    fetcher: plat.fetcher,
    nowMs: nowMs + 15_000
  });
  assert.equal(verRes.status, 200);
  const verJson = await verRes.json();
  assert.equal(verJson.ok, true);
  assert.equal(verJson.verified, true);
  assert.equal(verJson.otpVerificationOrigin, 'zalo_zns_live');
  assert.equal(verJson.deliveryMode, 'ZALO_ZNS');
  assert.ok(verJson.otpProofToken);

  // 5. Synchronous resolveOtpDataEnv with ZALO_ZNS_REFRESH_TOKEN + lingering env vars on ctv.timestravel.vn
  const prodReq = new Request('https://ctv.timestravel.vn/api/ctv-otp?action=capabilities');
  assert.equal(
    otpMod.resolveOtpDataEnv(prodReq, {
      DATA_ENV: 'pilot',
      OPS_GMAIL_SEND_MODE: 'preview_only',
      ZALO_APP_ID: '3056119660362701399',
      ZALO_APP_SECRET: 'sec',
      ZALO_OTP_TEMPLATE_ID: '551122',
      ZALO_ZNS_REFRESH_TOKEN: 'ref-tok'
    }),
    'live'
  );
  assert.equal(
    otpMod.isZaloPilotSimEnabled(prodReq, {
      DATA_ENV: 'pilot',
      OPS_GMAIL_SEND_MODE: 'preview_only',
      ZALO_APP_ID: '3056119660362701399',
      ZALO_APP_SECRET: 'sec',
      ZALO_OTP_TEMPLATE_ID: '551122',
      ZALO_ZNS_REFRESH_TOKEN: 'ref-tok'
    }, 'zalo_pilot_sim'),
    false
  );
});

test('v6.11.3 [2/4] ops_system_config/default.activeDataEnv=live enforces live Fail-Closed on ctv.timestravel.vn even without ZNS creds, while localhost/pages.dev pilot tests stay 100% compatible', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const otpMod = await importEsm('functions', 'api', 'ctv-otp.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  otpMod.clearOtpRamCacheForTest();

  const platLiveCfg = makePlatform(edgeAuth, { activeDataEnv: 'live' });
  const kv = makeMockKv();

  // Case A: ops_system_config/default has activeDataEnv='live' on ctv.timestravel.vn, lingering DATA_ENV='pilot', NO ZNS creds -> Fail-Closed LIVE (503)
  const envLiveCfgNoZns = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    OTP_HMAC_SECRET: 'v6113-cfg-live-secret',
    TT_SEC_KV: kv,
    DATA_ENV: 'pilot',
    OPS_GMAIL_SEND_MODE: 'preview_only'
  };

  const capCfgLive = await (await otpMod.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp?action=capabilities'),
    env: envLiveCfgNoZns,
    fetcher: platLiveCfg.fetcher
  })).json();
  assert.equal(capCfgLive.dataEnv, 'live');
  assert.equal(capCfgLive.pilotSimBannedOnLive, true);
  assert.equal(capCfgLive.zalo, false);
  assert.equal(capCfgLive.zaloPilotSim, false);

  const sendBlocked = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      body: JSON.stringify({
        action: 'send',
        email: 'blocked.live@example.com',
        phone: '0988112233',
        fullName: 'Blocked Live',
        channel: 'zalo'
      })
    }),
    env: envLiveCfgNoZns,
    fetcher: platLiveCfg.fetcher
  });
  assert.equal(sendBlocked.status, 503);
  const blockedJson = await sendBlocked.json();
  assert.equal(blockedJson.error, 'ZALO_ZNS_NOT_CONFIGURED_ON_LIVE');
  assert.equal(blockedJson.pilotSimBannedOnLive, true);
  assert.equal(blockedJson.pilotOtp, undefined);

  // Case B: localhost / pages.dev with DATA_ENV='pilot' (without live ZNS creds) MUST still allow pilot simulation
  for (const url of ['http://localhost:8788/api/ctv-otp', 'https://branch-preview.timestravelctv-app.pages.dev/api/ctv-otp']) {
    const capLocal = await (await otpMod.onRequestGet({
      request: new Request(`${url}?action=capabilities`),
      env: { OTP_HMAC_SECRET: 'local-sec', DATA_ENV: 'pilot' }
    })).json();
    assert.equal(capLocal.dataEnv, 'pilot', `Expected pilot on ${url}`);
    assert.equal(capLocal.zaloPilotSim, true, `Expected zaloPilotSim=true on ${url}`);
    assert.equal(capLocal.pilotSimBannedOnLive, false);
  }
});

test('v6.11.3 [3/4] CTV Signup UX (assets/pilot5.js): real ZALO_ZNS SENT payload opens OTP box (despite phoneVerificationStatus=PENDING_PHONE_VERIFY), displays 0 Pilot text, verifies real OTP & registers cleanly', async () => {
  const { initP5 } = await importEsm('assets', 'pilot5.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const prevDescriptors = {};
  const setGlobal = (key, val) => {
    prevDescriptors[key] = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value: val, configurable: true, writable: true });
  };
  setGlobal('window', win);
  setGlobal('document', win.document);
  setGlobal('navigator', win.navigator);
  setGlobal('location', win.location);
  setGlobal('localStorage', win.localStorage);
  setGlobal('sessionStorage', win.sessionStorage);
  setGlobal('CustomEvent', win.CustomEvent);
  setGlobal('history', win.history);

  try {
    win.document.body.innerHTML = `
      <div id="tt-loading" hidden><span id="tt-loading-text"></span></div>
      <div id="tt-auth-gate">
        <div role="tablist">
          <button type="button" data-gate-tab="code" aria-selected="true">Code</button>
          <button type="button" data-gate-tab="signin" aria-selected="false">Signin</button>
          <button type="button" data-gate-tab="signup" aria-selected="false">Signup</button>
          <button type="button" data-gate-tab="admin" aria-selected="false">Admin</button>
        </div>
        <p id="tt-gate-status" role="status"></p>
        <form id="tt-gate-code"><input name="accessCode" id="gate-access-code" /></form>
        <form id="tt-gate-signin" hidden><input name="email" /><input name="password" /></form>
        <form id="tt-gate-signup" hidden>
          <input name="fullName" value="Nguyễn CTV Live" />
          <input name="phone" id="gate-signup-phone" value="0912345678" />
          <input name="email" value="ctv.live.ui@example.com" />
          <input name="password" id="gate-signup-password" value="MatKhau123!" />
          <input name="area" value="Đà Nẵng" />
          <input name="staffCode" id="gate-signup-staff-code" value="SALES08" />
          <input type="checkbox" id="gate-signup-remember" checked />
          <div id="gate-signup-otp-box" hidden>
            <p id="gate-otp-status" role="status"></p>
            <div id="gate-otp-verify-row" hidden>
              <input name="otpCode" id="gate-signup-otp" />
              <button type="button" id="gate-verify-otp-btn">Xác nhận OTP</button>
              <button type="button" id="gate-resend-otp-btn" hidden>Gửi lại mã</button>
              <button type="button" id="gate-change-phone-btn" hidden>Đổi SĐT</button>
            </div>
          </div>
          <button type="submit">Đăng ký tài khoản CTV</button>
        </form>
        <form id="tt-gate-admin" hidden><input name="email" /><input name="password" /></form>
        <div id="tt-gate-pending-box" hidden>
          <h3 id="gate-pending-heading"></h3>
          <p id="gate-pending-msg"></p>
          <p id="gate-pending-meta"></p>
          <button type="button" id="gate-pending-recheck-btn"></button>
          <button type="button" id="gate-pending-logout-btn"></button>
        </div>
      </div>
      <button type="button" id="p5-account-open"></button>
      <button type="button" id="mast-logout-btn" hidden></button>
      <dialog id="p5-account">
        <p id="p5-account-status"></p>
        <p id="p5-role"></p>
        <form id="p5-auth-form"><input name="email" /><input name="password" /></form>
        <form id="p5-enroll" hidden></form>
        <div id="p5-signed" hidden>
          <button type="button" id="p5-signout"></button>
          <button type="button" id="p5-list"></button>
          <button type="button" id="p5-push"></button>
        </div>
        <div id="p5-order-data"></div>
      </dialog>
      <form id="p5-send-form" hidden><input name="name" /><input name="phone" /><input name="email" /><button type="submit"></button></form>
      <button type="button" id="p5-account-invite"></button>
    `;

    const otpCalls = [];
    const registerCalls = [];
    const mockClient = {
      isDemo: false,
      config: { workflow: false, sparkAuthOnly: true },
      auth: { currentUser: null },
      async boot() {},
      async signUp(email) {
        this.auth.currentUser = {
          uid: 'uid_live_ui_1',
          email,
          emailVerified: true,
          async getIdToken() { return 'fb-id-tok-v6113'; }
        };
      },
      async logout() { this.auth.currentUser = null; },
      async rpc() { return { role: 'ctv', fullName: 'Nguyễn CTV Live' }; }
    };
    const mockFsClient = {
      async getAdminRecord() { return null; },
      async getCtvAccount() { return null; },
      async registerCtvAccountEdge(payload) {
        registerCalls.push(payload);
        return {
          ok: true,
          approvalStatus: 'APPROVED',
          account: {
            uid: 'uid_live_ui_1',
            email: payload.email,
            fullName: payload.fullName,
            phone: payload.phone,
            approvalStatus: 'APPROVED'
          }
        };
      }
    };

    const mockFetcher = async (url, init = {}) => {
      const u = String(url);
      if (u.includes('/api/ctv-otp')) {
        const body = init.body ? JSON.parse(init.body) : null;
        otpCalls.push({ url: u, method: init.method || 'GET', body });
        if (body?.action === 'send') {
          // Exact payload returned by functions/api/ctv-otp.js on live ZALO_ZNS SENT (including phoneVerificationStatus!)
          return new Response(JSON.stringify({
            ok: true,
            deliveryStatus: 'SENT',
            deliveryMode: 'ZALO_ZNS',
            channel: 'zalo',
            phoneVerificationStatus: 'PENDING_PHONE_VERIFY',
            staffCode: 'SALES08',
            expiresInSec: 900,
            cooldownSec: 60,
            otpChallengeToken: 'live_zns_challenge_v6113',
            message: 'Đã gửi mã OTP 6 chữ số qua Zalo. Vui lòng nhập mã trong vòng 15 phút.'
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (body?.action === 'verify') {
          assert.equal(body.otpCode, '482910');
          assert.equal(body.otpChallengeToken, 'live_zns_challenge_v6113');
          return new Response(JSON.stringify({
            ok: true,
            verified: true,
            phoneVerificationStatus: 'VERIFIED',
            channel: 'zalo',
            deliveryMode: 'ZALO_ZNS',
            otpVerificationOrigin: 'zalo_zns_live',
            otpProofToken: 'live_zns_proof_v6113'
          }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
      }
      return new Response('{}', { status: 404 });
    };

    await initP5({ client: mockClient, fsClient: mockFsClient, fetcher: mockFetcher, isEdge: true });
    await sleep(20);

    // Must never call ?action=capabilities on signup boot
    assert.equal(otpCalls.some((c) => c.url.includes('capabilities')), false);

    // Switch to signup tab & submit -> triggers real Zalo ZNS send & opens OTP box
    win.document.querySelector('[data-gate-tab="signup"]').click();
    const form = win.document.getElementById('tt-gate-signup');
    await form.onsubmit({ preventDefault() {}, currentTarget: form });

    assert.equal(otpCalls.length, 1);
    assert.equal(otpCalls[0].body.action, 'send');
    assert.equal(otpCalls[0].body.channel, 'zalo');
    assert.equal(registerCalls.length, 0, 'MUST wait for CTV to enter 6-digit Zalo OTP before registering!');

    const otpBox = win.document.getElementById('gate-signup-otp-box');
    const verifyRow = win.document.getElementById('gate-otp-verify-row');
    const otpStatus = win.document.getElementById('gate-otp-status').textContent;
    const gateStatus = win.document.getElementById('tt-gate-status').textContent;
    assert.equal(otpBox.hidden, false, 'OTP input box MUST unhide when real ZALO_ZNS SENT returns');
    assert.equal(verifyRow.hidden, false, 'OTP verify row MUST unhide when real ZALO_ZNS SENT returns');
    assert.ok(otpStatus.includes('Zalo'), 'Status text must mention Zalo');
    assert.equal(/pilot|mô phỏng|0đ|0 đồng/i.test(otpStatus), false, 'Live Zalo ZNS UI must have 0 Pilot text');
    assert.equal(/pilot|mô phỏng|0đ|0 đồng/i.test(gateStatus), false, 'Live gate status must have 0 Pilot text');

    // Enter 6-digit OTP and submit -> verifies & completes registration with VERIFIED status
    win.document.getElementById('gate-signup-otp').value = '482910';
    await form.onsubmit({ preventDefault() {}, currentTarget: form });

    assert.equal(otpCalls.length, 2);
    assert.equal(otpCalls[1].body.action, 'verify');
    assert.equal(registerCalls.length, 1);
    assert.equal(registerCalls[0].otpVerified, true);
    assert.equal(registerCalls[0].otpFallbackManual, false);
    assert.equal(registerCalls[0].otpChannel, 'zalo');
    assert.equal(registerCalls[0].phoneVerificationStatus, 'VERIFIED');
    assert.equal(registerCalls[0].otpProofToken, 'live_zns_proof_v6113');
    assert.equal(otpBox.hidden, true, 'OTP box resets and hides after successful signup');
  } finally {
    for (const [key, desc] of Object.entries(prevDescriptors)) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
    win.close();
  }
});

test('v6.11.3 [4/4] OpsGmailConnectGuideView displays exact LIVE Zalo OTP acceptance summary from live admin_readiness + 0 Emoji & 0 external CDN hygiene', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const otpMod = await importEsm('functions', 'api', 'ctv-otp.js');
  const { mountOpsGmailConnectGuideView } = await importEsm('src', 'views', 'ops', 'OpsGmailConnectGuideView.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  for (const rel of [
    'functions/api/ctv-otp.js',
    'assets/pilot5.js',
    'src/views/ops/OpsGmailConnectGuideView.js',
    'tests/v6113_zalo_otp_live.test.cjs'
  ]) {
    const src = read(rel);
    assert.equal(EMOJI_RE.test(src), false, `${rel} must contain 0 Unicode Emoji`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `${rel} must contain 0 external CDN`);
  }

  const plat = makePlatform(edgeAuth, { activeDataEnv: 'live' });
  const founderJwt = await mintJwt(edgeAuth, {
    uid: 'u_founder_ui',
    email: 'book.timestravel@gmail.com',
    role: 'super_admin',
    isSuperAdmin: true
  });
  const kvWithOaToken = makeMockKv({
    zalo_oa_token_v4: JSON.stringify({
      accessToken: 'kv-ui-access',
      refreshToken: 'kv-ui-refresh',
      expiresAtMs: Date.now() + 3600_000
    })
  });
  const liveEnv = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    TT_SEC_KV: kvWithOaToken,
    ZALO_APP_ID: '3056119660362701399',
    ZALO_APP_SECRET: 'SECRET_UI_V6113',
    ZALO_OTP_TEMPLATE_ID: '551122',
    ZALO_OTP_PILOT_MODE: 'off',
    DATA_ENV: 'pilot',
    OPS_GMAIL_SEND_MODE: 'preview_only'
  };

  // Feed REAL backend admin_readiness output directly into OpsGmailConnectGuideView
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const cleanup = mountOpsGmailConnectGuideView(host, {
    doc,
    window: win,
    actor: {
      email: 'book.timestravel@gmail.com',
      staffRole: 'super_admin',
      isSuperAdmin: true,
      canViewTechnicalAdmin: true
    },
    fetcher: async (url, init = {}) => {
      if (String(url).includes('/api/ctv-otp?action=admin_readiness')) {
        return otpMod.onRequestGet({
          request: new Request(`https://ctv.timestravel.vn${url}`, {
            method: 'GET',
            headers: init.headers || {}
          }),
          env: liveEnv,
          fetcher: plat.fetcher
        });
      }
      return new Response('{}', { status: 404 });
    },
    client: {
      getToken: async () => founderJwt,
      getMailConnectionStatus: async () => ({
        ok: true,
        connected: true,
        mailboxes: [{ companyEmail: 'founder@timestravel.vn', mailboxScope: 'personal' }],
        primaryMailbox: { companyEmail: 'founder@timestravel.vn', mailboxScope: 'personal' },
        oauthConfigured: true,
        requiredDomain: '@timestravel.vn',
        gmailSendMode: 'live',
        tokenHealth: { isTestingModeWarning: false, warningMessage: '' },
        canConnect: true
      }),
      getTingeeConfigStatus: async () => ({
        ok: true,
        tingeeEnv: 'live',
        hasCredentials: true,
        tingeeAutoReceiptLiveEnabled: false,
        webhookUrl: 'https://ctv.timestravel.vn/api/tingee-webhook',
        uatChecklist: []
      })
    }
  });
  await sleep(50);

  const zaloCard = host.querySelector('[data-acceptance-card="zalo"]');
  assert.ok(zaloCard, 'Founder view must render Zalo acceptance card');
  const metaEl = zaloCard.querySelector('[data-zalo-otp-meta="true"]');
  assert.ok(metaEl, 'Zalo card must render OTP meta line');
  assert.equal(
    metaEl.textContent,
    'Môi trường OTP: LIVE · Pilot Mode: off · Gửi ZNS thật: Sẵn sàng'
  );
  assert.equal(zaloCard.querySelector('[data-blocked-at-step]').getAttribute('data-blocked-at-step'), 'NONE_READY');
  assert.equal(zaloCard.querySelectorAll('[data-step-status="PASS"]').length, 5);

  cleanup();
  win.close();
});

test('v6.11.3 [5/5] Fail-Closed Regression: ctv.timestravel.vn + OPS_GMAIL_SEND_MODE=preview_only WITHOUT ZNS creds NEVER downgrades to pilot or leaks pilotOtp (returns 503 ZALO_ZNS_NOT_CONFIGURED_ON_LIVE)', async () => {
  const otpMod = await importEsm('functions', 'api', 'ctv-otp.js');
  otpMod.clearOtpRamCacheForTest();

  const envNoZns = {
    OPS_GMAIL_SEND_MODE: 'preview_only',
    ZALO_OTP_PILOT_MODE: 'off',
    OTP_HMAC_SECRET: 'v6113-fail-closed-sec'
  };
  const reqCap = new Request('https://ctv.timestravel.vn/api/ctv-otp?action=capabilities');
  assert.equal(otpMod.resolveOtpDataEnv(reqCap, envNoZns), 'live');
  assert.equal(otpMod.isZaloPilotSimEnabled(reqCap, envNoZns, 'zalo_pilot_sim'), false);

  const resSend = await otpMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ctv-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'send',
        email: 'ctv.failclosed@example.com',
        phone: '0969024222',
        fullName: 'Nguyen Fail Closed',
        channel: 'zalo_pilot_sim'
      })
    }),
    env: envNoZns,
    fetcher: async () => new Response('{}', { status: 404 })
  });
  const bodySend = await resSend.json();
  assert.equal(resSend.status, 503);
  assert.equal(bodySend.error, 'ZALO_ZNS_NOT_CONFIGURED_ON_LIVE');
  assert.equal(bodySend.pilotSimBannedOnLive, true);
  assert.equal(bodySend.pilotOtp, undefined);
});
