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

const SHARED_RSA = (() => {
  const kid = 'kid-v6842-gmail';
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

function makePlatform(edgeAuth) {
  const docs = new Map();
  const gmailSentRaw = [];
  let txSeq = 1;

  const setDoc = (p, d) => docs.set(p, structuredClone(d));
  const getDoc = (p) => (docs.has(p) ? structuredClone(docs.get(p)) : null);

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-25T01:30:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6842-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.includes('gmail.googleapis.com')) {
      const body = JSON.parse(init.body || '{}');
      gmailSentRaw.push(body.raw || url);
      return new Response(JSON.stringify({ id: `gmsg_${gmailSentRaw.length}`, threadId: `gthr_${gmailSentRaw.length}` }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) return new Response('{}', { status: 200 });
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const merged = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) merged[fp] = parsed[fp];
            docs.set(rel, merged);
          } else {
            docs.set(rel, parsed);
          }
        } else if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2026-12-25T01:30:00Z' })) }), { status: 200 });
    }
    const prefix = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(prefix)) {
      const relWithQuery = url.slice(prefix.length);
      const [rawRelPath, queryStr = ''] = relWithQuery.split('?');
      const relPath = decodeURIComponent(rawRelPath);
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
      if (method === 'PATCH' && segs.length === 2) {
        const body = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc(body);
        const params = new URLSearchParams(queryStr);
        const mask = params.getAll('updateMask.fieldPaths');
        if (mask.length && docs.has(relPath)) {
          const merged = { ...docs.get(relPath) };
          for (const fp of mask) merged[fp] = parsed[fp];
          docs.set(relPath, merged);
        } else {
          docs.set(relPath, parsed);
        }
        return new Response(JSON.stringify(toPayload(relPath, docs.get(relPath))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ ok: false, error: 'UNMOCKED_URL', url }), { status: 404 });
  }

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    OPS_OAUTH_MASTER_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    GOOGLE_OAUTH_CLIENT_ID: 'test-client-id-123',
    GOOGLE_OAUTH_CLIENT_SECRET: 'SUPER_SECRET_CLIENT_VALUE_DO_NOT_LEAK'
  };

  return { docs, gmailSentRaw, setDoc, getDoc, fetcher, env };
}

function makeReq(url, jwt, bodyObj, extraHeaders = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      ...extraHeaders
    },
    body: JSON.stringify(bodyObj)
  });
}

test('v6.8.42 [1/4] Backend get_mail_connection_status: safe status with 0 secret leak, read-only persona allowed, connected/warning/unconnected states', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const plat = makePlatform(edgeAuth);

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/sales1@timestravel.vn', { active: true, staffRole: 'sales', name: 'Sales Mot', branch: 'HQ' });
  plat.setDoc('portal_admins/sales2@timestravel.vn', { active: true, staffRole: 'sales', name: 'Sales Hai', branch: 'HQ' });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', { active: true, staffRole: 'super_admin', isSuperAdmin: true, name: 'Super Admin' });

  const encTok = await gmailAdapter.encryptSecretPayload(
    { refreshToken: 'SECRET_REFRESH_TOKEN_999', accessToken: 'SECRET_ACCESS_TOKEN_888', expiresAt: Date.now() + 3600_000 },
    plat.env
  );
  plat.setDoc('ops_mail_credentials/sales1@timestravel.vn', {
    companyEmail: 'sales1@timestravel.vn',
    ownerLoginEmail: 'sales1@timestravel.vn',
    allowedLoginEmails: ['sales1@timestravel.vn', 'book.timestravel@gmail.com'],
    mailboxScope: 'personal',
    active: true,
    verified: true,
    encryptedTokens: encTok,
    tokenHealth: {
      isTestingModeWarning: true,
      warningMessage: 'Token ở chế độ Testing, hết hạn sau 7 ngày.'
    },
    connectedAt: '2026-12-20T08:00:00Z',
    updatedAt: '2026-12-24T09:00:00Z'
  });

  const sales1Jwt = await mintJwt(edgeAuth, { uid: 'u_s1', email: 'sales1@timestravel.vn', role: 'sales' });
  const sales2Jwt = await mintJwt(edgeAuth, { uid: 'u_s2', email: 'sales2@timestravel.vn', role: 'sales' });
  const adminJwt = await mintJwt(edgeAuth, { uid: 'u_sa', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });

  const callStatus = async (jwt, headers = {}) => {
    const res = await emailMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-email', jwt, { action: 'get_mail_connection_status' }, headers),
      env: plat.env,
      fetcher: plat.fetcher
    });
    const text = await res.text();
    return { status: res.status, text, body: JSON.parse(text) };
  };

  // 1. Connected Sales user with testing warning — T23-M16 strips technical oauthConfigured/emailReadiness, 0 secret leak
  const rConnected = await callStatus(sales1Jwt);
  assert.equal(rConnected.status, 200);
  assert.equal(rConnected.body.ok, true);
  assert.equal(rConnected.body.connected, true);
  assert.equal(rConnected.body.canSendEmailNow, false);
  assert.equal(rConnected.body.oauthConfigured, undefined);
  assert.equal(rConnected.body.emailReadiness, undefined);
  assert.equal(rConnected.body.requiredDomain, '@timestravel.vn');
  assert.equal(rConnected.body.primaryMailbox.companyEmail, 'sales1@timestravel.vn');
  assert.equal(rConnected.body.tokenHealth.isTestingModeWarning, true);
  assert.equal(
    rConnected.body.tokenHealth.permanentModeRecommended,
    'Google Workspace Internal (0đ phí, vĩnh viễn không hết hạn 7 ngày)'
  );
  assert.equal(rConnected.body.canConnect, true);

  // 1b. Real Founder (canViewTechnicalAdmin=true) retains oauthConfigured & emailReadiness
  const rFounder = await callStatus(adminJwt);
  assert.equal(rFounder.status, 200);
  assert.equal(rFounder.body.oauthConfigured, true);

  for (const secret of [
    'encryptedTokens',
    'SECRET_REFRESH_TOKEN_999',
    'SECRET_ACCESS_TOKEN_888',
    'SUPER_SECRET_CLIENT_VALUE_DO_NOT_LEAK',
    plat.env.OPS_OAUTH_MASTER_KEY
  ]) {
    assert.equal(rConnected.text.includes(secret), false, `Must NEVER expose secret: ${secret}`);
  }

  // 2. Unconnected user
  const rUnconnected = await callStatus(sales2Jwt);
  assert.equal(rUnconnected.status, 200);
  assert.equal(rUnconnected.body.connected, false);
  assert.deepEqual(rUnconnected.body.mailboxes, []);
  assert.equal(rUnconnected.body.primaryMailbox, null);
  assert.equal(rUnconnected.body.canConnect, true);

  // 3. Read-only persona (accountant preview on Pilot) MUST succeed (200) without mutating & canConnect === false
  const rReadOnly = await callStatus(adminJwt, { 'X-TT-Pilot-Persona': 'accountant' });
  assert.equal(rReadOnly.status, 200);
  assert.equal(rReadOnly.body.ok, true);
  assert.equal(rReadOnly.body.connected, true);
  assert.equal(rReadOnly.body.canConnect, false, 'Read-only persona must NOT be allowed to start OAuth');
  assert.equal(rReadOnly.text.includes('encryptedTokens'), false);
});

test('v6.8.42 [2/4] T21-M14 handleSimulatePilotSend: transitions item -> waiting_supplier, updates order & sharded index, 0 real Gmail calls, blocks Live', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const plat = makePlatform(edgeAuth);

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' });
  plat.setDoc('portal_admins/sales1@timestravel.vn', { active: true, staffRole: 'sales', name: 'Sales Mot', branch: 'HQ' });
  plat.setDoc('ops_suppliers/KS0100', { supplierCode: 'KS0100', name: 'Sheraton Grand', bookingEmail: 'res@sheraton.vn', emailVerified: true });

  const orderCode = 'TIMESBK0826';
  const itemId = 'item_0826_1';
  plat.setDoc(`ops_orders/${orderCode}`, {
    orderCode,
    dataEnv: 'pilot',
    status: 'draft_unsent',
    guestRepName: 'Anh Tuan',
    createdByEmail: 'sales1@timestravel.vn',
    branchCode: 'HQ',
    bookedDate: '2026-12-25',
    itemIds: [itemId]
  });
  plat.setDoc(`ops_order_items/${itemId}`, {
    itemId,
    orderCode,
    dataEnv: 'pilot',
    serviceType: 'hotel',
    supplierCode: 'KS0100',
    supplierName: 'Sheraton Grand',
    itemStatus: 'draft_unsent',
    checkIn: '2027-01-10',
    checkOut: '2027-01-12'
  });

  // Also seed a Live order to verify hard block
  plat.setDoc('ops_orders/TIMESBK9999', {
    orderCode: 'TIMESBK9999',
    dataEnv: 'live',
    status: 'draft_unsent',
    guestRepName: 'Khach Live',
    createdByEmail: 'sales1@timestravel.vn',
    itemIds: ['item_live_1']
  });
  plat.setDoc('ops_order_items/item_live_1', {
    itemId: 'item_live_1',
    orderCode: 'TIMESBK9999',
    dataEnv: 'live',
    itemStatus: 'draft_unsent'
  });

  const salesJwt = await mintJwt(edgeAuth, { uid: 'u_s1', email: 'sales1@timestravel.vn', role: 'sales' });

  // 1. Simulated error must NOT transition item or order
  const errRes = await emailMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-email', salesJwt, {
      action: 'simulate_pilot_send',
      orderCode,
      itemId,
      to: 'res@sheraton.vn',
      outcome: 'error'
    }),
    env: plat.env,
    fetcher: plat.fetcher
  });
  assert.equal(errRes.status, 200);
  assert.equal(plat.getDoc(`ops_order_items/${itemId}`).itemStatus, 'draft_unsent');
  assert.equal(plat.getDoc(`ops_orders/${orderCode}`).status, 'draft_unsent');

  // 2. Simulated success MUST atomically transition item + order + sharded index with 0 real Gmail calls
  const okRes = await emailMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-email', salesJwt, {
      action: 'simulate_pilot_send',
      orderCode,
      itemId,
      to: 'res@sheraton.vn',
      subject: 'TIMES TRAVEL | TIMESBK0826',
      bodyText: 'Dear Team,',
      outcome: 'success'
    }),
    env: plat.env,
    fetcher: plat.fetcher
  });
  const okBody = await okRes.json();
  assert.equal(okRes.status, 200);
  assert.equal(okBody.ok, true);
  assert.equal(okBody.simulated, true);
  assert.equal(okBody.sent, false);
  assert.equal(okBody.itemStatus, 'waiting_supplier');
  assert.equal(okBody.orderStatus, 'waiting_supplier');
  assert.equal(okBody.emailSentMode, 'pilot_sim');
  assert.ok(okBody.emailSentAt);

  const savedItem = plat.getDoc(`ops_order_items/${itemId}`);
  assert.equal(savedItem.itemStatus, 'waiting_supplier');
  assert.equal(savedItem.emailSentMode, 'pilot_sim');
  assert.ok(savedItem.emailSentAt);

  const savedOrder = plat.getDoc(`ops_orders/${orderCode}`);
  assert.equal(savedOrder.status, 'waiting_supplier', 'Order must transition to waiting_supplier immediately');

  // Verify sharded ops_order_index was synced so Dashboard reflects waiting_supplier immediately
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const indexKeys = [...plat.docs.keys()].filter((k) => k.startsWith('ops_order_index/'));
  assert.ok(indexKeys.length >= 2, 'Expected ops_order_index manifest + active/month shards to be updated');
  const rawActiveEntry = indexKeys
    .filter((k) => k.includes('_active_'))
    .map((k) => plat.getDoc(k)?.entries?.[orderCode])
    .find(Boolean);
  assert.ok(rawActiveEntry, 'Active shard must contain TIMESBK0826 summary');
  const decodedActiveEntry = opsSchema.decodeOrderIndexEntry(rawActiveEntry);
  assert.equal(decodedActiveEntry.status, 'waiting_supplier', 'Active shard status must be waiting_supplier');

  assert.equal(plat.gmailSentRaw.length, 0, 'MUST strictly send 0 real Gmail messages');

  // 3. Live order must be blocked 403 PILOT_ONLY_SIMULATION
  const liveBlock = await emailMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-email', salesJwt, {
      action: 'simulate_pilot_send',
      orderCode: 'TIMESBK9999',
      itemId: 'item_live_1',
      to: 'res@sheraton.vn',
      outcome: 'success'
    }),
    env: plat.env,
    fetcher: plat.fetcher
  });
  assert.equal(liveBlock.status, 403);
  assert.equal((await liveBlock.json()).error, 'PILOT_ONLY_SIMULATION');
});

test('v6.8.42 [3/4] OpsGmailConnectGuideView & OpsEmailPreviewView notice strip: DOM smoke, 4 steps, Workspace Internal 0đ, OAuth CTA, 0 emoji, 0 external CDN', async () => {
  // Static hygiene check on new/modified UI files
  const guideSrc = read('src/views/ops/OpsGmailConnectGuideView.js');
  const cssSrc = read('assets/ops-workspace.css');
  assert.equal(EMOJI_RE.test(guideSrc), false, 'OpsGmailConnectGuideView must contain 0 Unicode Emoji');
  assert.equal(EXTERNAL_CDN_RE.test(guideSrc), false, 'OpsGmailConnectGuideView must contain 0 external CDN');
  assert.equal(EMOJI_RE.test(cssSrc), false, 'ops-workspace.css must contain 0 Unicode Emoji');
  assert.equal(EXTERNAL_CDN_RE.test(cssSrc), false, 'ops-workspace.css must contain 0 external CDN');

  const { mountOpsGmailConnectGuideView } = await importEsm('src', 'views', 'ops', 'OpsGmailConnectGuideView.js');
  const { renderOpsEmailPreviewView } = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const openedUrls = [];
  win.open = (url) => {
    openedUrls.push(url);
    return { closed: false };
  };

  const oauthCalls = [];
  const navCalls = [];
  const testEmailCalls = [];

  // A. Unconnected state
  const cleanup1 = mountOpsGmailConnectGuideView(host, {
    doc,
    window: win,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', name: 'Sales Mot' },
    navigate: (route, params) => navCalls.push({ route, params }),
    onToast: () => {},
    client: {
      getMailConnectionStatus: async () => ({
        ok: true,
        connected: false,
        mailboxes: [],
        primaryMailbox: null,
        oauthConfigured: true,
        requiredDomain: '@timestravel.vn',
        tokenHealth: {
          isTestingModeWarning: false,
          warningMessage: '',
          permanentModeRecommended: 'Google Workspace Internal (0đ phí, vĩnh viễn không hết hạn 7 ngày)'
        },
        canConnect: true
      }),
      startGmailOAuth: async (payload) => {
        oauthCalls.push(payload);
        return { ok: true, authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=test123' };
      }
    }
  });
  await sleep(30);

  // Verify 4 steps, Workspace Internal comparison, FAQ accordion, badge & connect button
  assert.equal(host.querySelectorAll('[data-guide-step]').length, 4, 'Must render 4 numbered guide steps');
  assert.ok(host.querySelector('[data-gmail-tier="workspace_internal"]').textContent.includes('Google Workspace Internal'));
  assert.ok(host.querySelector('[data-gmail-tier="workspace_internal"]').textContent.includes('0đ phí'));
  assert.equal(host.querySelectorAll('details[data-gmail-faq]').length, 4, 'Must render 4 FAQ accordion items');
  assert.ok(host.querySelector('[data-gmail-status-badge="not_connected"]').textContent.includes('Chưa kết nối hộp thư @timestravel.vn'));

  const connectBtn = host.querySelector('[data-gmail-action="connect"]');
  assert.ok(connectBtn, 'Must render primary connect button');
  connectBtn.click();
  await sleep(20);
  assert.equal(oauthCalls.length, 1);
  assert.equal(oauthCalls[0].mailboxScope, 'personal');
  assert.equal(oauthCalls[0].loginHint, 'sales1@timestravel.vn');
  assert.equal(openedUrls[0], 'https://accounts.google.com/o/oauth2/v2/auth?state=test123');

  const sigBtn = host.querySelector('[data-gmail-action="open-signature"]');
  sigBtn.click();
  assert.equal(navCalls[0].route, 'email-signature');
  cleanup1();

  // B. Connected Testing 7-day warning state -> shows renew CTA + send-test button
  const cleanup2 = mountOpsGmailConnectGuideView(host, {
    doc,
    window: win,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' },
    navigate: (route) => navCalls.push({ route }),
    onToast: () => {},
    client: {
      getMailConnectionStatus: async () => ({
        ok: true,
        connected: true,
        mailboxes: [{ companyEmail: 'sales1@timestravel.vn', mailboxScope: 'personal', tokenHealthWarning: true }],
        primaryMailbox: { companyEmail: 'sales1@timestravel.vn', mailboxScope: 'personal', tokenHealthWarning: true },
        oauthConfigured: true,
        requiredDomain: '@timestravel.vn',
        tokenHealth: {
          isTestingModeWarning: true,
          warningMessage: 'Cần gia hạn mỗi 7 ngày.',
          permanentModeRecommended: 'Google Workspace Internal (0đ phí, vĩnh viễn không hết hạn 7 ngày)'
        },
        canConnect: true
      }),
      startGmailOAuth: async () => ({ ok: true, authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=renew' }),
      sendTestSignatureEmail: async (p) => { testEmailCalls.push(p); return { ok: true, message: 'OK' }; }
    }
  });
  await sleep(30);
  assert.ok(host.querySelector('[data-gmail-status-badge="connected_testing"]').textContent.includes('Cảnh báo chế độ Testing'));
  assert.ok(host.querySelector('[data-gmail-action="renew"]'), 'Must render prominent renew CTA');
  const sendTestBtn = host.querySelector('[data-gmail-action="send-test"]');
  assert.ok(sendTestBtn);
  sendTestBtn.click();
  await sleep(20);
  assert.equal(testEmailCalls.length, 1);
  cleanup2();

  // C. OpsEmailPreviewView notice strip navigates to 'gmail-connect' when mailboxes empty
  const previewHost = doc.createElement('div');
  doc.body.appendChild(previewHost);
  const previewNav = [];
  const cleanupPrev = renderOpsEmailPreviewView(previewHost, {
    doc,
    actor: { email: 'sales2@timestravel.vn', staffRole: 'sales' },
    bootstrap: { config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' }, allowedMailboxes: [] },
    navigate: (route) => previewNav.push(route),
    onOpenOrderDetail: () => {},
    onToast: () => {},
    client: {
      previewBookingEmail: async () => ({
        ok: true,
        orderCode: 'TIMESBK0826',
        itemId: 'i1',
        senderMailboxes: [],
        subject: 'TIMES TRAVEL | TIMESBK0826',
        bodyText: 'Dear Team,\n- Mã nội bộ: TIMESBK0826'
      })
    }
  }, { orderCode: 'TIMESBK0826', itemId: 'i1' });
  await sleep(30);
  const stripBtn = previewHost.querySelector('[data-gmail-connect-strip="true"] [data-action="open-gmail-connect-guide"]');
  assert.ok(stripBtn, 'OpsEmailPreviewView must show Gmail connect guide CTA when no mailbox connected');
  assert.equal(stripBtn.textContent, 'Hướng dẫn & Kết nối Gmail');
  stripBtn.click();
  assert.equal(previewNav[0], 'gmail-connect');
  cleanupPrev();
  win.close();
});

test('v6.8.42 [4/4] OpsWorkspaceApp: mounts gmail-connect menu item & T21-M16G Bell fixed footer Xóa tất cả', async () => {
  const { openOpsWorkspace } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  globalThis.window = win;
  globalThis.document = doc;

  let clearCalls = 0;
  let clearShouldFail = false;
  let confirmResult = true;
  const confirmPrompts = [];
  win.confirm = (msg) => {
    confirmPrompts.push(msg);
    return confirmResult;
  };

  let handle = null;
  try {
    const mockClient = {
      getBootstrap: async () => ({
        ok: true,
        config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' },
        actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, name: 'Sales Mot' }
      }),
      listOpsNotifications: async () => ({
        ok: true,
        unreadCount: 2,
        notifications: [
          { id: 'n1', orderCode: 'TIMESBK0826', kind: 'comment', message: 'Binh luan 1', read: false, createdAt: '2026-12-25T01:00:00Z' },
          { id: 'n2', orderCode: 'TIMESBK0827', kind: 'comment', message: 'Binh luan 2', read: false, createdAt: '2026-12-25T01:05:00Z' }
        ]
      }),
      listUnifiedCtvRequests: async () => ({ ok: true, counts: { actionableCount: 0 } }),
      fetchCatalogIndex: async () => [],
      getMailConnectionStatus: async () => ({
        ok: true,
        connected: false,
        mailboxes: [],
        primaryMailbox: null,
        oauthConfigured: true,
        requiredDomain: '@timestravel.vn',
        tokenHealth: { isTestingModeWarning: false, warningMessage: '', permanentModeRecommended: 'Google Workspace Internal (0đ phí, vĩnh viễn không hết hạn 7 ngày)' },
        canConnect: true
      }),
      clearAllOpsNotifications: async () => {
        clearCalls += 1;
        if (clearShouldFail) return { ok: false, error: 'CLEAR_FAILED', message: 'Lỗi xóa thử nghiệm' };
        return { ok: true, clearedCount: 2 };
      }
    };

    handle = await openOpsWorkspace({
      initialRoute: 'gmail-connect',
      doc,
      client: mockClient,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, name: 'Sales Mot' },
      preloadedBootstrap: {
        ok: true,
        config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' },
        actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, name: 'Sales Mot' }
      }
    });
    await sleep(50);

    // 1. Verify menu item `Kết nối Gmail & Hướng dẫn` with data-manage-route="gmail-connect"
    const gmailMenuBtn = handle.rootEl.querySelector('[data-manage-route="gmail-connect"]');
    assert.ok(gmailMenuBtn, 'Must mount data-manage-route="gmail-connect" in Quản lý menu');
    assert.equal(gmailMenuBtn.textContent, 'Kết nối Gmail & Hướng dẫn');
    assert.ok(handle.rootEl.querySelector('[data-gmail-connect-guide-view="true"]'), 'Route gmail-connect must render OpsGmailConnectGuideView');

    // 2. Verify Bell header retains "Đánh dấu đã đọc tất cả" AND fixed footer has "Xóa tất cả"
    const markAllBtn = handle.rootEl.querySelector('.ops-noti-head [data-ops-noti-mark-all="true"]');
    assert.ok(markAllBtn);
    assert.equal(markAllBtn.textContent, 'Đánh dấu đã đọc tất cả');

    const footerEl = handle.rootEl.querySelector('.ops-noti-popover .ops-noti-footer');
    assert.ok(footerEl, 'Bell popover must contain sticky .ops-noti-footer');
    const clearBtn = footerEl.querySelector('[data-action="clear-all-notifications"]');
    assert.ok(clearBtn, 'Footer must contain data-action="clear-all-notifications"');
    assert.equal(clearBtn.textContent, 'Xóa tất cả');
    assert.equal(handle.rootEl.querySelectorAll('.ops-noti-item').length, 2);

    // 3. Cancelling prompt does NOT call API or clear items
    confirmResult = false;
    clearBtn.click();
    await sleep(20);
    assert.equal(confirmPrompts[0], 'Xóa tất cả thông báo của bạn?');
    assert.equal(clearCalls, 0);
    assert.equal(handle.rootEl.querySelectorAll('.ops-noti-item').length, 2);

    // 4. Server failure keeps list & unread badge intact
    confirmResult = true;
    clearShouldFail = true;
    clearBtn.click();
    await sleep(30);
    assert.equal(clearCalls, 1);
    assert.equal(handle.rootEl.querySelectorAll('.ops-noti-item').length, 2);
    assert.equal(handle.rootEl.querySelector('[data-ops-noti-badge="true"]').textContent, '2');

    // 5. Confirmed & server ok clears list & unread count to 0
    clearShouldFail = false;
    clearBtn.click();
    await sleep(30);
    assert.equal(clearCalls, 2);
    assert.equal(handle.rootEl.querySelectorAll('.ops-noti-item').length, 0);
    assert.equal(handle.rootEl.querySelector('[data-ops-noti-badge="true"]').hidden, true);
  } finally {
    if (handle) handle.close();
    globalThis.window = prevWindow;
    globalThis.document = prevDocument;
    win.close();
  }
});
