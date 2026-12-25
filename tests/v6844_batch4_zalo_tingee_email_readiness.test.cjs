'use strict';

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
const FORBIDDEN_ENV_VAR_RE = /\b(?:ZALO_APP_SECRET|ZALO_OTP_TEMPLATE_ID|ZALO_APP_ID|ZALO_APP_CREDENTIALS|OPS_OAUTH_MASTER_KEY|GOOGLE_OAUTH_CLIENT_ID|GOOGLE_OAUTH_CLIENT_SECRET)\b/;

const SHARED_RSA = (() => {
  const kid = 'kid-v6844-readiness';
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

async function mintJwt(edgeAuth, { uid, email, role = 'sales', isSuperAdmin = false }) {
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

function makeEmailPlatform(edgeAuth, envOverrides = {}) {
  const docs = new Map();
  const setDoc = (p, d) => docs.set(p, structuredClone(d));

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-25T03:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6844-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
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
    return new Response(JSON.stringify({ ok: false, error: 'UNMOCKED_URL', url }), { status: 404 });
  }

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    OPS_OAUTH_MASTER_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    GOOGLE_OAUTH_CLIENT_ID: 'v6844-google-client-id',
    GOOGLE_OAUTH_CLIENT_SECRET: 'SUPER_SECRET_GOOGLE_CLIENT_V6844',
    ...envOverrides
  };

  return { docs, setDoc, fetcher, env };
}

test('v6.8.44 [1/3] ctv-otp.js: public capabilities returns only 8 safe keys (0 zaloReadiness); Founder admin_readiness returns full Zalo OA/ZNS readiness with 0 secret leaks', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const otpMod = await importEsm('functions', 'api', 'ctv-otp.js');
  const plat = makeEmailPlatform(edgeAuth);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', { active: true, staffRole: 'super_admin', isSuperAdmin: true, name: 'Founder' });
  plat.setDoc('portal_admins/sales1@timestravel.vn', { active: true, staffRole: 'sales', name: 'Sales Mot' });

  const founderJwt = await mintJwt(edgeAuth, { uid: 'u_founder', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const salesJwt = await mintJwt(edgeAuth, { uid: 'u_s1', email: 'sales1@timestravel.vn', role: 'sales' });

  async function callCapabilities(envOverrides = {}, url = 'https://ctv.timestravel.vn/api/ctv-otp?action=capabilities') {
    const res = await otpMod.onRequestGet({
      request: new Request(url, { method: 'GET' }),
      env: { ...plat.env, ...envOverrides },
      fetcher: plat.fetcher
    });
    const text = await res.text();
    return { status: res.status, text, body: JSON.parse(text) };
  }

  async function callAdminReadiness(envOverrides = {}, token = founderJwt) {
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await otpMod.onRequestGet({
      request: new Request('https://ctv.timestravel.vn/api/ctv-otp?action=admin_readiness', { method: 'GET', headers }),
      env: { ...plat.env, ...envOverrides },
      fetcher: plat.fetcher
    });
    const text = await res.text();
    return { status: res.status, text, body: JSON.parse(text) };
  }

  // Public 0-Auth capabilities: strictly 8 safe keys, ZERO zaloReadiness & ZERO env var names
  const rCap = await callCapabilities();
  assert.equal(rCap.status, 200);
  assert.deepEqual(
    Object.keys(rCap.body).sort(),
    ['challengeTtlSec', 'cooldownSec', 'dataEnv', 'email', 'ok', 'pilotSimBannedOnLive', 'zalo', 'zaloPilotSim']
  );
  assert.equal(rCap.body.zaloReadiness, undefined, 'Public capabilities must NEVER return zaloReadiness');
  assert.equal(FORBIDDEN_ENV_VAR_RE.test(rCap.text), false, 'Public capabilities must NEVER leak env var names');

  // Non-Founder & anonymous blocked 403 on admin_readiness
  const rAnon = await callAdminReadiness({}, '');
  assert.equal(rAnon.status, 403);
  assert.equal(rAnon.body.error, 'TECHNICAL_ADMIN_FORBIDDEN');
  const rSales = await callAdminReadiness({}, salesJwt);
  assert.equal(rSales.status, 403);
  assert.equal(rSales.body.error, 'TECHNICAL_ADMIN_FORBIDDEN');

  // A. Empty Zalo env on Live (Founder admin_readiness)
  const rEmpty = await callAdminReadiness();
  assert.equal(rEmpty.status, 200);
  assert.equal(rEmpty.body.ok, true);
  assert.equal(rEmpty.body.email, true);
  assert.equal(rEmpty.body.zalo, false);
  assert.equal(rEmpty.body.zaloPilotSim, false);
  assert.equal(rEmpty.body.dataEnv, 'live');
  assert.equal(rEmpty.body.pilotSimBannedOnLive, true);
  assert.equal(rEmpty.body.challengeTtlSec, 900);
  assert.equal(rEmpty.body.cooldownSec, 60);

  const zrEmpty = rEmpty.body.zaloReadiness;
  assert.ok(zrEmpty, 'Founder admin_readiness must include zaloReadiness');
  assert.equal(zrEmpty.oaPackageActive, true);
  assert.equal(zrEmpty.oaPackageLabel, 'Zalo OA Gói Tăng trưởng (25/12/2026 – 24/12/2027)');
  assert.equal(zrEmpty.hasAppId, false);
  assert.equal(zrEmpty.hasAppSecret, false);
  assert.equal(zrEmpty.hasTemplateId, false);
  assert.equal(zrEmpty.hasAccessOrRefreshToken, false);
  assert.equal(zrEmpty.zaloPilotMode, 'off');
  assert.equal(zrEmpty.liveDeliveryReady, false);
  assert.equal(zrEmpty.steps.length, 5);
  assert.equal(zrEmpty.steps[0].id, 'ZALO_OA_PACKAGE');
  assert.equal(zrEmpty.steps[0].status, 'PASS');
  assert.equal(zrEmpty.steps[1].id, 'ZALO_APP_CREDENTIALS');
  assert.equal(zrEmpty.steps[1].status, 'BLOCKED');
  assert.equal(zrEmpty.steps[4].id, 'ZALO_LIVE_DELIVERY');
  assert.equal(zrEmpty.steps[4].status, 'PENDING');
  assert.equal(zrEmpty.blockedAtStep, 'ZALO_APP_CREDENTIALS');
  assert.ok(zrEmpty.nextActionVi && zrEmpty.nextActionVi.length > 10);

  // B. Partial env #1: App ID + App Secret set -> blocked at ZALO_OTP_TEMPLATE (0 secret leak)
  const secretAppId = 'ZALO_APP_ID_SECRET_9911';
  const secretAppSec = 'ZALO_APP_SECRET_DO_NOT_LEAK_8822';
  const rPart1 = await callAdminReadiness({
    ZALO_APP_ID: secretAppId,
    ZALO_APP_SECRET: secretAppSec,
    ZALO_OTP_PILOT_MODE: 'pilot'
  });
  assert.equal(rPart1.body.zalo, false);
  assert.equal(rPart1.body.zaloReadiness.hasAppId, true);
  assert.equal(rPart1.body.zaloReadiness.hasAppSecret, true);
  assert.equal(rPart1.body.zaloReadiness.hasTemplateId, false);
  assert.equal(rPart1.body.zaloReadiness.zaloPilotMode, 'pilot');
  assert.equal(rPart1.body.zaloReadiness.blockedAtStep, 'ZALO_OTP_TEMPLATE');
  assert.equal(rPart1.text.includes(secretAppId), false, 'Must NEVER leak ZALO_APP_ID');
  assert.equal(rPart1.text.includes(secretAppSec), false, 'Must NEVER leak ZALO_APP_SECRET');

  // C. Partial env #2: App ID + App Secret + Template ID -> blocked at ZALO_OAUTH_TOKEN
  const secretTpl = 'ZALO_TPL_SECRET_7733';
  const rPart2 = await callAdminReadiness({
    ZALO_APP_ID: secretAppId,
    ZALO_APP_SECRET: secretAppSec,
    ZALO_OTP_TEMPLATE_ID: secretTpl
  });
  assert.equal(rPart2.body.zalo, false);
  assert.equal(rPart2.body.zaloReadiness.hasTemplateId, true);
  assert.equal(rPart2.body.zaloReadiness.hasAccessOrRefreshToken, false);
  assert.equal(rPart2.body.zaloReadiness.blockedAtStep, 'ZALO_OAUTH_TOKEN');
  assert.equal(rPart2.text.includes(secretTpl), false, 'Must NEVER leak ZALO_OTP_TEMPLATE_ID');

  // D. Full Live env -> NONE_READY, zalo: true, 0 secret leaks
  const secretRefresh = 'ZALO_REFRESH_SECRET_6644';
  const rFull = await callAdminReadiness({
    ZALO_APP_ID: secretAppId,
    ZALO_APP_SECRET: secretAppSec,
    ZALO_OTP_TEMPLATE_ID: secretTpl,
    ZALO_ZNS_REFRESH_TOKEN: secretRefresh
  });
  assert.equal(rFull.status, 200);
  assert.equal(rFull.body.zalo, true);
  assert.equal(rFull.body.zaloReadiness.liveDeliveryReady, true);
  assert.equal(rFull.body.zaloReadiness.hasAccessOrRefreshToken, true);
  assert.equal(rFull.body.zaloReadiness.blockedAtStep, 'NONE_READY');
  assert.equal(rFull.body.zaloReadiness.steps.every((s) => s.status === 'PASS'), true);
  for (const sec of [secretAppId, secretAppSec, secretTpl, secretRefresh]) {
    assert.equal(rFull.text.includes(sec), false, `Must NEVER leak secret ${sec}`);
  }
});

test('v6.8.44 [2/3] ops-email.js get_mail_connection_status: strips infra readiness for Sales, exposes full emailReadiness for real Founder with 0 secret leaks', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');

  const founderJwt = await mintJwt(edgeAuth, { uid: 'u_founder', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const salesJwt = await mintJwt(edgeAuth, { uid: 'u_s1', email: 'sales1@timestravel.vn', role: 'sales' });

  const callStatus = async (plat, jwt = founderJwt) => {
    const res = await emailMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-email', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${jwt}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ action: 'get_mail_connection_status' })
      }),
      env: plat.env,
      fetcher: plat.fetcher
    });
    const text = await res.text();
    return { status: res.status, text, body: JSON.parse(text) };
  };

  // A. External + preview_only + unconnected mailbox (Founder gets full emailReadiness; Sales gets personal status with infra stripped)
  const platExt = makeEmailPlatform(edgeAuth);
  platExt.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  platExt.setDoc('portal_admins/book.timestravel@gmail.com', { active: true, staffRole: 'super_admin', isSuperAdmin: true, name: 'Founder', branch: 'HQ' });
  platExt.setDoc('portal_admins/sales1@timestravel.vn', { active: true, staffRole: 'sales', name: 'Sales Mot', branch: 'HQ' });

  const rSalesExt = await callStatus(platExt, salesJwt);
  assert.equal(rSalesExt.status, 200);
  assert.equal(rSalesExt.body.ok, true);
  assert.equal(rSalesExt.body.connected, false);
  assert.equal(rSalesExt.body.canConnect, true);
  assert.equal(rSalesExt.body.canSendEmailNow, false);
  assert.equal(rSalesExt.body.emailReadiness, undefined, 'Sales must NOT receive emailReadiness');
  assert.equal(rSalesExt.body.oauthConfigured, undefined, 'Sales must NOT receive oauthConfigured');
  assert.equal(rSalesExt.body.gmailSendMode, undefined, 'Sales must NOT receive gmailSendMode');

  const rExt = await callStatus(platExt, founderJwt);
  assert.equal(rExt.status, 200);
  assert.equal(rExt.body.ok, true);
  assert.equal(rExt.body.connected, false);
  assert.equal(rExt.body.gmailSendMode, 'preview_only');
  assert.equal(rExt.body.requiredDomain, '@timestravel.vn');

  const erExt = rExt.body.emailReadiness;
  assert.ok(erExt, 'Founder must receive emailReadiness');
  assert.equal(erExt.hasMasterKey, true);
  assert.equal(erExt.hasOauthClient, true);
  assert.equal(erExt.gmailSendMode, 'preview_only');
  assert.equal(erExt.requiredDomain, '@timestravel.vn');
  assert.equal(erExt.workspaceInternalConfigured, false);
  assert.equal(erExt.connectedMailboxCount, 0);
  assert.equal(erExt.steps.length, 5);
  assert.equal(erExt.steps[0].id, 'OAUTH_MASTER_KEY');
  assert.equal(erExt.steps[0].status, 'PASS');
  assert.equal(erExt.steps[1].id, 'OAUTH_CLIENT_CONFIG');
  assert.equal(erExt.steps[1].status, 'PASS');
  assert.equal(erExt.steps[2].id, 'WORKSPACE_INTERNAL_AUDIENCE');
  assert.equal(erExt.steps[2].status, 'PENDING');
  assert.ok(erExt.steps[2].detail.includes('External'));
  assert.equal(erExt.steps[3].id, 'STAFF_MAILBOX_CONNECTED');
  assert.equal(erExt.steps[3].status, 'PENDING');
  assert.equal(erExt.steps[4].id, 'GMAIL_LIVE_SEND_MODE');
  assert.equal(erExt.steps[4].status, 'PENDING');
  assert.equal(erExt.blockedAtStep, 'WORKSPACE_INTERNAL_AUDIENCE');
  assert.ok(erExt.nextActionVi && erExt.nextActionVi.length > 10);

  for (const secret of [
    platExt.env.OPS_OAUTH_MASTER_KEY,
    platExt.env.GOOGLE_OAUTH_CLIENT_ID,
    platExt.env.GOOGLE_OAUTH_CLIENT_SECRET
  ]) {
    assert.equal(rExt.text.includes(secret), false, `Must NEVER leak secret ${secret}`);
  }

  // B. Missing OPS_OAUTH_MASTER_KEY -> blocked at OAUTH_MASTER_KEY
  const platNoKey = makeEmailPlatform(edgeAuth, { OPS_OAUTH_MASTER_KEY: '' });
  platNoKey.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  platNoKey.setDoc('portal_admins/book.timestravel@gmail.com', { active: true, staffRole: 'super_admin', isSuperAdmin: true, name: 'Founder', branch: 'HQ' });
  const rNoKey = await callStatus(platNoKey, founderJwt);
  assert.equal(rNoKey.body.emailReadiness.hasMasterKey, false);
  assert.equal(rNoKey.body.emailReadiness.blockedAtStep, 'OAUTH_MASTER_KEY');

  // C. Workspace Internal + live + connected mailbox -> NONE_READY
  const platLive = makeEmailPlatform(edgeAuth);
  platLive.setDoc('ops_system_config/default', {
    activeDataEnv: 'live',
    gmailSendMode: 'live',
    gmailOauthAudience: 'internal'
  });
  platLive.setDoc('portal_admins/book.timestravel@gmail.com', { active: true, staffRole: 'super_admin', isSuperAdmin: true, name: 'Founder', branch: 'HQ' });
  const encTok = await gmailAdapter.encryptSecretPayload(
    { refreshToken: 'LIVE_REFRESH_TOK_V6844', accessToken: 'LIVE_ACCESS_TOK_V6844', expiresAt: Date.now() + 3600_000 },
    platLive.env
  );
  platLive.setDoc('ops_mail_credentials/founder@timestravel.vn', {
    companyEmail: 'founder@timestravel.vn',
    ownerLoginEmail: 'book.timestravel@gmail.com',
    allowedLoginEmails: ['book.timestravel@gmail.com'],
    mailboxScope: 'personal',
    active: true,
    verified: true,
    encryptedTokens: encTok,
    tokenHealth: { isTestingModeWarning: false, warningMessage: '' }
  });

  const rLive = await callStatus(platLive, founderJwt);
  assert.equal(rLive.status, 200);
  assert.equal(rLive.body.connected, true);
  assert.equal(rLive.body.canSendEmailNow, true);
  assert.equal(rLive.body.gmailSendMode, 'live');
  assert.equal(rLive.body.emailReadiness.workspaceInternalConfigured, true);
  assert.equal(rLive.body.emailReadiness.connectedMailboxCount, 1);
  assert.equal(rLive.body.emailReadiness.blockedAtStep, 'NONE_READY');
  assert.equal(rLive.body.emailReadiness.steps.every((s) => s.status === 'PASS'), true);

  for (const secret of [
    'encryptedTokens',
    'LIVE_REFRESH_TOK_V6844',
    'LIVE_ACCESS_TOK_V6844',
    platLive.env.OPS_OAUTH_MASTER_KEY,
    platLive.env.GOOGLE_OAUTH_CLIENT_SECRET
  ]) {
    assert.equal(rLive.text.includes(secret), false, `Must NEVER leak secret ${secret}`);
  }
});

test('v6.8.44 [3/3] OpsGmailConnectGuideView DOM smoke: Founder renders 3-gate Acceptance Center & refresh; Sales hides infra/playbook/LIVE buttons with 0 admin API calls; 0 emoji/CDN/env var names', async () => {
  const guideSrc = read('src/views/ops/OpsGmailConnectGuideView.js');
  assert.equal(EMOJI_RE.test(guideSrc), false, 'OpsGmailConnectGuideView must contain 0 Unicode Emoji');
  assert.equal(EXTERNAL_CDN_RE.test(guideSrc), false, 'OpsGmailConnectGuideView must contain 0 external CDN');
  assert.equal(FORBIDDEN_ENV_VAR_RE.test(guideSrc), false, 'OpsGmailConnectGuideView must contain 0 static env var names');

  const { mountOpsGmailConnectGuideView } = await importEsm('src', 'views', 'ops', 'OpsGmailConnectGuideView.js');
  const { buildTingeeUatChecklist } = await importEsm('functions', '_lib', 'tingeeClient.js');

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  let gmailCalls = 0;
  let zaloCalls = 0;
  let tingeeCalls = 0;
  let readyPhase = false;

  const mockFetcher = async (url) => {
    if (String(url).includes('/api/ctv-otp?action=admin_readiness')) {
      zaloCalls += 1;
      return new Response(JSON.stringify({
        ok: true,
        email: true,
        zalo: readyPhase,
        zaloPilotSim: false,
        dataEnv: 'live',
        zaloReadiness: {
          oaPackageActive: true,
          oaPackageLabel: 'Zalo OA Gói Tăng trưởng (25/12/2026 – 24/12/2027)',
          hasAppId: readyPhase,
          hasAppSecret: readyPhase,
          hasTemplateId: readyPhase,
          hasAccessOrRefreshToken: readyPhase,
          zaloPilotMode: 'off',
          liveDeliveryReady: readyPhase,
          blockedAtStep: readyPhase ? 'NONE_READY' : 'ZALO_APP_CREDENTIALS',
          nextActionVi: readyPhase
            ? 'Cổng Zalo OA / ZNS OTP đã sẵn sàng gửi mã OTP thật cho CTV.'
            : 'Quản trị viên bổ sung thông số Zalo OA để hoàn tất.',
          steps: [
            { id: 'ZALO_OA_PACKAGE', label: 'Gói Zalo OA Tăng trưởng', status: 'PASS', detail: 'Đã nâng cấp Gói Tăng trưởng 25/12/2026 – 24/12/2027' },
            { id: 'ZALO_APP_CREDENTIALS', label: 'Thông số Zalo App', status: readyPhase ? 'PASS' : 'BLOCKED', detail: 'Thông số App' },
            { id: 'ZALO_OTP_TEMPLATE', label: 'Mẫu ZNS OTP', status: readyPhase ? 'PASS' : 'BLOCKED', detail: 'Mẫu ZNS' },
            { id: 'ZALO_OAUTH_TOKEN', label: 'OAuth OA v4', status: readyPhase ? 'PASS' : 'BLOCKED', detail: 'Token OA v4' },
            { id: 'ZALO_LIVE_DELIVERY', label: 'Gửi ZNS thật', status: readyPhase ? 'PASS' : 'PENDING', detail: 'Fail-Closed' }
          ]
        }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('{}', { status: 404 });
  };

  const cleanup1 = mountOpsGmailConnectGuideView(host, {
    doc,
    window: win,
    actor: { email: 'book.timestravel@gmail.com', staffRole: 'super_admin', isSuperAdmin: true, canViewTechnicalAdmin: true },
    fetcher: mockFetcher,
    onToast: () => {},
    client: {
      getToken: async () => 'founder-token',
      getMailConnectionStatus: async () => {
        gmailCalls += 1;
        return {
          ok: true,
          connected: readyPhase,
          mailboxes: readyPhase ? [{ companyEmail: 'founder@timestravel.vn', mailboxScope: 'personal' }] : [],
          primaryMailbox: readyPhase ? { companyEmail: 'founder@timestravel.vn', mailboxScope: 'personal' } : null,
          oauthConfigured: true,
          requiredDomain: '@timestravel.vn',
          gmailSendMode: readyPhase ? 'live' : 'preview_only',
          tokenHealth: { isTestingModeWarning: false, warningMessage: '' },
          canConnect: true,
          emailReadiness: {
            hasMasterKey: true,
            hasOauthClient: true,
            gmailSendMode: readyPhase ? 'live' : 'preview_only',
            requiredDomain: '@timestravel.vn',
            workspaceInternalConfigured: readyPhase,
            connectedMailboxCount: readyPhase ? 1 : 0,
            blockedAtStep: readyPhase ? 'NONE_READY' : 'WORKSPACE_INTERNAL_AUDIENCE',
            nextActionVi: readyPhase ? 'Sẵn sàng gửi Live.' : 'Chuyển Google Workspace Internal.',
            steps: [
              { id: 'OAUTH_MASTER_KEY', label: 'Master Key', status: 'PASS', detail: 'OK' },
              { id: 'OAUTH_CLIENT_CONFIG', label: 'OAuth Client', status: 'PASS', detail: 'OK' },
              { id: 'WORKSPACE_INTERNAL_AUDIENCE', label: 'Workspace Internal', status: readyPhase ? 'PASS' : 'PENDING', detail: 'Internal' },
              { id: 'STAFF_MAILBOX_CONNECTED', label: 'Hộp thư NV', status: readyPhase ? 'PASS' : 'PENDING', detail: '@timestravel.vn' },
              { id: 'GMAIL_LIVE_SEND_MODE', label: 'Live Mode', status: readyPhase ? 'PASS' : 'PENDING', detail: 'live' }
            ]
          }
        };
      },
      getTingeeConfigStatus: async () => {
        tingeeCalls += 1;
        const statusSummary = {
          tingeeEnv: readyPhase ? 'live' : 'uat',
          hasCredentials: readyPhase,
          hasUatCredentials: true,
          hasLiveCredentials: readyPhase,
          tingeeAutoReceiptLiveEnabled: readyPhase,
          webhookUrl: 'https://ctv.timestravel.vn/api/tingee-webhook'
        };
        return {
          ok: true,
          ...statusSummary,
          uatChecklist: buildTingeeUatChecklist(statusSummary)
        };
      }
    }
  });
  await sleep(40);

  const center = host.querySelector('[data-ops-live-acceptance-center="v6844"]');
  assert.ok(center, 'Founder must render [data-ops-live-acceptance-center="v6844"]');
  assert.ok(center.textContent.includes('Nghiệm thu Trạng thái Kết nối Live (Email · Zalo OTP · Tingee M24)'));

  const gmailCard = center.querySelector('[data-acceptance-card="gmail"]');
  const zaloCard = center.querySelector('[data-acceptance-card="zalo"]');
  const tingeeCard = center.querySelector('[data-acceptance-card="tingee"]');
  assert.ok(gmailCard && zaloCard && tingeeCard, 'Must render all 3 acceptance cards');

  assert.equal(gmailCard.querySelectorAll('[data-acceptance-step]').length, 5);
  assert.ok(gmailCard.textContent.includes('Đang dừng ở bước: WORKSPACE_INTERNAL_AUDIENCE'));

  assert.equal(zaloCard.querySelectorAll('[data-acceptance-step]').length, 5);
  assert.ok(zaloCard.querySelector('[data-zalo-oa-package="true"]').textContent.includes('Zalo OA Gói Tăng trưởng (25/12/2026 – 24/12/2027)'));
  assert.ok(zaloCard.textContent.includes('Đang dừng ở bước: ZALO_APP_CREDENTIALS'));

  assert.equal(tingeeCard.querySelectorAll('[data-acceptance-step]').length, 6, 'Tingee card must render 6-point UAT checklist');
  assert.ok(tingeeCard.textContent.includes('https://ctv.timestravel.vn/api/tingee-webhook'));
  assert.equal(tingeeCard.querySelector('[data-tingee-env]').getAttribute('data-tingee-env'), 'uat');

  assert.equal(gmailCalls, 1);
  assert.equal(zaloCalls, 1);
  assert.equal(tingeeCalls, 1);

  // Trigger "Làm mới nghiệm thu 3 cổng" after enabling Live readiness
  readyPhase = true;
  const refreshAllBtn = center.querySelector('[data-ops-acceptance-refresh="true"]');
  assert.ok(refreshAllBtn);
  assert.ok(refreshAllBtn.textContent.includes('Làm mới nghiệm thu 3 cổng'));
  refreshAllBtn.click();
  await sleep(40);

  assert.equal(gmailCalls, 2);
  assert.equal(zaloCalls, 2);
  assert.equal(tingeeCalls, 2);
  assert.equal(gmailCard.querySelector('[data-blocked-at-step]').getAttribute('data-blocked-at-step'), 'NONE_READY');
  assert.equal(zaloCard.querySelector('[data-blocked-at-step]').getAttribute('data-blocked-at-step'), 'NONE_READY');
  assert.equal(tingeeCard.querySelector('[data-tingee-env]').getAttribute('data-tingee-env'), 'live');
  cleanup1();

  // Graceful handling of 403 + offline for Founder without crashing
  const host2 = doc.createElement('div');
  doc.body.appendChild(host2);
  const cleanup2 = mountOpsGmailConnectGuideView(host2, {
    doc,
    window: win,
    actor: { email: 'book.timestravel@gmail.com', staffRole: 'super_admin', isSuperAdmin: true, canViewTechnicalAdmin: true },
    fetcher: async () => { throw new Error('Offline network'); },
    onToast: () => {},
    client: {
      getMailConnectionStatus: async () => ({
        ok: true,
        connected: false,
        mailboxes: [],
        primaryMailbox: null,
        oauthConfigured: true,
        requiredDomain: '@timestravel.vn',
        gmailSendMode: 'preview_only',
        tokenHealth: { isTestingModeWarning: false, warningMessage: '' },
        canConnect: true
      }),
      getTingeeConfigStatus: async () => {
        const err = new Error('Forbidden');
        err.status = 403;
        throw err;
      }
    }
  });
  await sleep(40);
  const center2 = host2.querySelector('[data-ops-live-acceptance-center="v6844"]');
  assert.ok(center2.querySelector('[data-acceptance-card="zalo"]').textContent.includes('Offline network'));
  assert.ok(center2.querySelector('[data-acceptance-card="tingee"]').textContent.includes('403'));
  cleanup2();

  // Sales user: ZERO acceptance center, ZERO playbook, ZERO LIVE/RESET box, ZERO admin calls
  let salesZaloCalls = 0;
  let salesTingeeCalls = 0;
  const host3 = doc.createElement('div');
  doc.body.appendChild(host3);
  const cleanup3 = mountOpsGmailConnectGuideView(host3, {
    doc,
    window: win,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', canViewTechnicalAdmin: false },
    fetcher: async () => { salesZaloCalls += 1; return new Response('{}', { status: 403 }); },
    onToast: () => {},
    client: {
      getMailConnectionStatus: async () => ({
        ok: true,
        connected: false,
        mailboxes: [],
        primaryMailbox: null,
        requiredDomain: '@timestravel.vn',
        canConnect: true,
        canSendEmailNow: false,
        tokenHealth: { isTestingModeWarning: false, warningMessage: '' }
      }),
      getTingeeConfigStatus: async () => { salesTingeeCalls += 1; throw Object.assign(new Error('Forbidden'), { status: 403 }); },
      enableSoftLaunchLive: async () => ({ ok: true }),
      resetPre2027TestData: async () => ({ ok: true })
    }
  });
  await sleep(40);
  assert.equal(host3.querySelector('[data-ops-live-acceptance-center="v6844"]'), null, 'Sales must NOT see Acceptance Center');
  assert.equal(host3.querySelector('[data-gmail-section="zalo-tingee-playbook"]'), null, 'Sales must NOT see technical Playbook');
  assert.equal(host3.querySelector('[data-ops-soft-launch-live-box="true"]'), null, 'Sales must NOT see LIVE/RESET 2027 box');
  assert.equal(salesZaloCalls, 0, 'Sales must make 0 calls to Zalo admin_readiness');
  assert.equal(salesTingeeCalls, 0, 'Sales must make 0 calls to Tingee config_status');
  assert.ok(host3.querySelector('[data-gmail-action="connect"]'), 'Sales still keeps personal Gmail connect button');
  cleanup3();
  win.close();
});
