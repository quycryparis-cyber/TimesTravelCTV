'use strict';

/**
 * Times Travel CTV v6.11.99 — Verification Suite (P0 Item #10 + Item #11a/b/d)
 * Covers:
 *   - TC01 (Item #10): ops-email.js reads request.text() ONCE (never request.clone().text()),
 *                      HMAC actions work even if request.clone throws/missing, returns 400 INVALID_JSON,
 *                      logs safe HMAC reason codes (GAS_SIGNATURE_MISSING / GAS_TIMESTAMP_SKEW / GAS_SIGNATURE_INVALID)
 *                      with 0 secret leakage; wrangler.toml enables observability; cron worker logs concise safe JSON.
 *   - TC02 (Item #11a): OpsOrderDetailView & OpsOrderListView enforce col_CM / canCancelRefundOrder UI guard
 *                       so Sales/non-CM users NEVER see Duyệt hủy / Từ chối hủy / Xác nhận chuyển Đã hủy / Hủy đơn / Hoàn hủy.
 *   - TC03 (Item #11b): Company desk mailbox (op@timestravel.vn) prioritizes Op Timestravel BEFORE portal_admins personal name
 *                       when Gmail SendAs is empty, while keeping real SendAs #1 priority.
 *   - TC04 (Item #11b): Customer email gold border has table-layout:fixed; EmailSignatureSanitizer clamps wide 2-col table/img
 *                       with max-width:100% without breaking desktop; OpsEmailPreviewView wraps Booking NCC & Reply NCC & Customer
 *                       body + signature in unified #D6AB61 gold border.
 *   - TC05 (Item #11d): OpsGmailConnectGuideView & ops-email.js eliminate Internal vs Testing 7-day contradictions,
 *                       drop hardcoded "Dự án GCP hiện ở External / No organization", and show op@timestravel.vn / Op Timestravel note.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.com|jsdelivr\.net|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;
const FORBIDDEN_ENV_VAR_RE = /\b(?:ZALO_APP_SECRET|ZALO_OTP_TEMPLATE_ID|ZALO_APP_ID|ZALO_APP_CREDENTIALS|OPS_OAUTH_MASTER_KEY|GOOGLE_OAUTH_CLIENT_ID|GOOGLE_OAUTH_CLIENT_SECRET)\b/;
const LEGACY_DOMAIN_RE = new RegExp('github\\.io', 'i');

const SHARED_RSA = (() => {
  const kid = 'kid-v61199-cron-rbac';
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

function hmacHex(secret, message) {
  return crypto.createHmac('sha256', secret).update(message, 'utf8').digest('hex');
}

function makePlatform(edgeAuth, { sendAsByEmail = {}, envOverrides = {} } = {}) {
  const docs = new Map();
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
      updateTime: '2027-01-02T07:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({
        access_token: 'mock-access-v61199',
        refresh_token: 'mock-refresh-v61199',
        expires_in: 3600
      }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    const sendAsMatch = /gmail\.googleapis\.com\/gmail\/v1\/users\/me\/settings\/sendAs\/([^?]+)/.exec(url);
    if (sendAsMatch) {
      const addr = decodeURIComponent(sendAsMatch[1]).toLowerCase();
      if (Object.prototype.hasOwnProperty.call(sendAsByEmail, addr)) {
        const val = sendAsByEmail[addr];
        if (val && typeof val === 'object' && val.status) {
          return new Response(JSON.stringify({ error: { code: val.status } }), { status: val.status });
        }
        return new Response(JSON.stringify({ sendAsEmail: addr, displayName: val }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { code: 403 } }), { status: 403 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) return new Response('{}', { status: 200 });
    if (url.endsWith(':runQuery')) {
      return new Response(JSON.stringify([{ readTime: '2027-01-02T07:00:00Z' }]), { status: 200 });
    }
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
          docs.set(rel, parsed);
        }
      }
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: '2027-01-02T07:00:00Z' })) }), { status: 200 });
    }
    const prefix = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(prefix)) {
      const relWithQuery = url.slice(prefix.length);
      const [rawRelPath] = relWithQuery.split('?');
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
        docs.set(relPath, { ...(docs.get(relPath) || {}), ...parsed });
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
    GOOGLE_OAUTH_CLIENT_ID: 'gid-v61199',
    GOOGLE_OAUTH_CLIENT_SECRET: 'gsec-v61199',
    OPS_GAS_WEBHOOK_SECRET: 'super-secret-cron-hmac-v61199-do-not-log',
    ...envOverrides
  };

  return { docs, setDoc, getDoc, fetcher, env };
}

// ============================================================================
// TC01: Item #10 — Single-read request.text() in ops-email.js + HMAC reason codes + Cron Worker observability/logging
// ============================================================================
test('v6.11.99 [TC01] Item #10: ops-email.js reads request.text() ONCE (no clone 401 fallthrough), logs safe HMAC reasons, wrangler observability + cron safe logs', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const cronWorker = (await importEsm('workers', 'ops-email-cron', 'index.js')).default;
  const plat = makePlatform(edgeAuth);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', gmailSendMode: 'pilot_allowlist' });
  plat.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Sales Mot',
    staffRole: 'sales',
    active: true
  });

  // Static guard: onRequestPost must NOT call request.clone()
  const opsEmailSrc = readRepo('functions/api/ops-email.js');
  const postFnIdx = opsEmailSrc.indexOf('export async function onRequestPost');
  const postFnSlice = opsEmailSrc.slice(postFnIdx, postFnIdx + 3500);
  assert.equal(postFnSlice.includes('request.clone'), false, 'onRequestPost MUST NOT use request.clone()');

  // 1) Even when request.clone() throws (simulating Cloudflare stream edge case), valid HMAC gas_poll_active_threads MUST return 200 (NEVER 401 MISSING_AUTH_TOKEN!)
  const rawBody = JSON.stringify({ action: 'gas_poll_active_threads' });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = hmacHex(plat.env.OPS_GAS_WEBHOOK_SECRET, `${ts}.${rawBody}`);
  let textReads = 0;
  const singleReadReq = {
    headers: new Headers({
      'Content-Type': 'application/json',
      'X-TT-Gas-Timestamp': ts,
      'X-TT-Gas-Signature': sig
    }),
    clone() {
      throw new Error('Clone disabled in test to prove single-read');
    },
    async text() {
      textReads += 1;
      if (textReads > 1) throw new Error('Body already consumed');
      return rawBody;
    }
  };
  const pollRes = await emailMod.onRequestPost({ request: singleReadReq, env: plat.env, fetcher: plat.fetcher });
  assert.equal(pollRes.status, 200, 'Cron HMAC poll MUST succeed without falling through to 401 MISSING_AUTH_TOKEN');
  assert.equal(textReads, 1, 'request.text() MUST be read exactly once');
  const pollJson = JSON.parse(await pollRes.text());
  assert.equal(pollJson.ok, true);

  // 2) Invalid JSON returns 400 INVALID_JSON
  const badJsonRes = await emailMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-valid-json'
    }),
    env: plat.env,
    fetcher: plat.fetcher
  });
  assert.equal(badJsonRes.status, 400);
  assert.equal(JSON.parse(await badJsonRes.text()).error, 'INVALID_JSON');

  // 3) HMAC failures return clear reason codes & NEVER log secret!
  const warns = [];
  const origWarn = console.warn;
  console.warn = (...args) => warns.push(args.join(' '));
  try {
    // Missing signature
    const rMiss = await emailMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: rawBody
      }),
      env: plat.env,
      fetcher: plat.fetcher
    });
    assert.equal(rMiss.status, 401);
    assert.equal(JSON.parse(await rMiss.text()).error, 'GAS_SIGNATURE_MISSING');

    // Timestamp skew (> 300s)
    const oldTs = String(Math.floor(Date.now() / 1000) - 3600);
    const oldSig = hmacHex(plat.env.OPS_GAS_WEBHOOK_SECRET, `${oldTs}.${rawBody}`);
    const rSkew = await emailMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-TT-Gas-Timestamp': oldTs,
          'X-TT-Gas-Signature': oldSig
        },
        body: rawBody
      }),
      env: plat.env,
      fetcher: plat.fetcher
    });
    assert.equal(rSkew.status, 401);
    assert.equal(JSON.parse(await rSkew.text()).error, 'GAS_TIMESTAMP_SKEW');

    // Invalid signature
    const rBadSig = await emailMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-TT-Gas-Timestamp': ts,
          'X-TT-Gas-Signature': 'deadbeef00000000000000000000000000000000000000000000000000000000'
        },
        body: rawBody
      }),
      env: plat.env,
      fetcher: plat.fetcher
    });
    assert.equal(rBadSig.status, 401);
    assert.equal(JSON.parse(await rBadSig.text()).error, 'GAS_SIGNATURE_INVALID');
  } finally {
    console.warn = origWarn;
  }
  const allWarnText = warns.join('\n');
  assert.ok(allWarnText.includes('GAS_SIGNATURE_MISSING'));
  assert.ok(allWarnText.includes('GAS_TIMESTAMP_SKEW'));
  assert.ok(allWarnText.includes('GAS_SIGNATURE_INVALID'));
  assert.equal(allWarnText.includes(plat.env.OPS_GAS_WEBHOOK_SECRET), false, 'NEVER log HMAC secret');

  // 4) Normal Firebase actor POST action reuses parsedBody cleanly (no double body read)
  const jwt = await mintJwt(edgeAuth, { uid: 'u_s1', email: 'sales1@timestravel.vn', role: 'sales' });
  const rAuth = await emailMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-email', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get_mail_connection_status' })
    }),
    env: plat.env,
    fetcher: plat.fetcher
  });
  assert.equal(rAuth.status, 200);
  assert.equal(JSON.parse(await rAuth.text()).ok, true);

  // 5) wrangler.toml observability check (0 secrets)
  const wranglerToml = readRepo('workers/ops-email-cron/wrangler.toml');
  assert.match(wranglerToml, /\[observability\]/);
  assert.match(wranglerToml, /enabled\s*=\s*true/);
  assert.match(wranglerToml, /head_sampling_rate\s*=\s*1/);
  assert.equal(wranglerToml.includes('OPS_GAS_WEBHOOK_SECRET'), false, 'wrangler.toml MUST NOT contain secret');

  // 6) Cron worker scheduled() logs concise safe JSON (status, error, scannedCount, updatedCount, skipped, reason; 0 secret/header)
  const logs = [];
  const origLog = console.log;
  const origFetch = globalThis.fetch;
  console.log = (...args) => logs.push(args.join(' '));
  globalThis.fetch = async (url, init) => {
    assert.ok(String(url).endsWith('/api/ops-email'));
    assert.ok(init.headers['X-TT-Gas-Signature']);
    assert.ok(init.headers['X-TT-Gas-Timestamp']);
    return new Response(JSON.stringify({
      ok: true,
      scannedCount: 4,
      updatedCount: 2,
      skipped: false,
      reason: 'ok'
    }), { status: 200 });
  };
  try {
    let pending = null;
    await cronWorker.scheduled(
      { cron: '*/5 * * * *' },
      { OPS_GAS_WEBHOOK_SECRET: 'cron-secret-never-logged', OPS_API_BASE_URL: 'https://ctv.timestravel.vn' },
      { waitUntil(p) { pending = p; } }
    );
    await pending;
  } finally {
    console.log = origLog;
    globalThis.fetch = origFetch;
  }
  assert.equal(logs.length, 1);
  assert.equal(logs[0].includes('cron-secret-never-logged'), false, 'Worker log MUST NOT leak secret');
  assert.equal(logs[0].includes('X-TT-Gas-Signature'), false, 'Worker log MUST NOT leak signature header');
  const loggedJson = JSON.parse(logs[0].replace(/^poll_active_threads:\s*/, ''));
  assert.deepEqual(loggedJson, {
    status: 200,
    error: '',
    scannedCount: 4,
    updatedCount: 2,
    skipped: false,
    reason: 'ok'
  });
});

// ============================================================================
// TC02: Item #11a — UI guard col_CM / canCancelRefundOrder in OpsOrderDetailView & OpsOrderListView
// ============================================================================
test('v6.11.99 [TC02] Item #11a: OpsOrderDetailView & OpsOrderListView enforce col_CM / canCancelRefundOrder UI guard', async () => {
  const { renderOpsOrderDetailView } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const { renderOpsOrderListView } = await importEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  const sampleOrder = {
    orderCode: 'TIMESBK9901',
    dataEnv: 'pilot',
    status: 'waiting_supplier',
    cancelRequestStatus: 'pending_approval',
    cancelRequestedBy: 'sales1@timestravel.vn',
    cancelRequestedReason: 'Khách đổi lịch',
    guestRepName: 'Trần Văn An',
    salesEmail: 'sales1@timestravel.vn',
    createdByEmail: 'sales1@timestravel.vn',
    branchCode: 'HQ',
    checkIn: '2027-03-10',
    checkOut: '2027-03-12',
    totalReceivable: 5000000,
    actualReceived: 0,
    itemIds: ['it_9901']
  };
  const sampleItems = [{
    itemId: 'it_9901',
    orderCode: 'TIMESBK9901',
    serviceType: 'hotel',
    supplierCode: 'KS_KOI',
    supplierName: 'KOI Resort',
    itemStatus: 'waiting_supplier',
    checkIn: '2027-03-10',
    checkOut: '2027-03-12',
    nights: 2,
    cancelHistory: [{ reason: 'Khách đổi lịch', requestedAt: '2027-01-02T05:00:00Z' }],
    roomLines: [{ roomName: 'Deluxe', qty: 1, nights: 2, netPrice: 2000000, sellingPrice: 2500000 }]
  }];

  async function mountDetailForActor(actor) {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
    const doc = win.document;
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const cleanup = renderOpsOrderDetailView(host, {
      doc,
      window: win,
      actor,
      bootstrap: { actor, config: { activeDataEnv: 'pilot' } },
      onToast: () => {},
      navigate: () => {},
      onOpenFinanceDrawer: () => {},
      client: {
        getOrderDetail: async () => ({ ok: true, order: sampleOrder, items: sampleItems, comments: [], vouchers: [] }),
        listOrderComments: async () => ({ ok: true, comments: [] }),
        listSuppliers: async () => ({ ok: true, suppliers: [] })
      }
    }, { orderCode: 'TIMESBK9901' });
    await sleep(50);
    const hasApprove = Boolean(host.querySelector('[data-action="open-approve-cancel-modal"], [data-action="banner-approve-cancel"]'));
    const hasReject = Boolean(host.querySelector('[data-action="open-reject-cancel-modal"], [data-action="banner-reject-cancel"]'));
    const hasConfirmCancelText = host.textContent.includes('Xác nhận chuyển Đã hủy');
    if (typeof cleanup === 'function') cleanup();
    await win.happyDOM.close();
    return { hasApprove, hasReject, hasConfirmCancelText };
  }

  // 1) Sales/Operator actor with col_CM: false MUST NOT see Duyệt hủy / Từ chối hủy / Xác nhận chuyển Đã hủy
  const salesNoCm = await mountDetailForActor({
    email: 'sales1@timestravel.vn',
    staffRole: 'sales',
    isOperator: true,
    canApproveCancel: true,
    canCancelRefundOrder: false,
    hasLiveCmHeader: true,
    permissions: { col_CM: false, canApproveCancel: true }
  });
  assert.equal(salesNoCm.hasApprove, false, 'Actor with col_CM=false MUST NOT see Duyệt hủy');
  assert.equal(salesNoCm.hasReject, false, 'Actor with col_CM=false MUST NOT see Từ chối hủy');
  assert.equal(salesNoCm.hasConfirmCancelText, false, 'Actor with col_CM=false MUST NOT see Xác nhận chuyển Đã hủy');

  // 2) Actor with col_CM: true DOES see Duyệt hủy / Từ chối hủy / Xác nhận chuyển Đã hủy
  const withCm = await mountDetailForActor({
    email: 'ktth@timestravel.vn',
    staffRole: 'accountant',
    isAccountant: true,
    canCancelRefundOrder: true,
    hasLiveCmHeader: true,
    permissions: { col_CM: true }
  });
  assert.equal(withCm.hasApprove, true, 'Actor with col_CM=true MUST see Duyệt hủy');
  assert.equal(withCm.hasReject, true, 'Actor with col_CM=true MUST see Từ chối hủy');
  assert.equal(withCm.hasConfirmCancelText, true, 'Actor with col_CM=true MUST see Xác nhận chuyển Đã hủy');

  // 3) OpsOrderListView: KTTH/Admin with col_CM=false hides Hủy đơn & Hoàn hủy; col_CM=true shows them
  async function checkListMenuActions(actor, orderStatus) {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1440, height: 900 });
    const doc = win.document;
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const listOrder = { ...sampleOrder, status: orderStatus };
    const cleanup = renderOpsOrderListView(host, {
      doc,
      window: win,
      actor,
      bootstrap: { actor, config: { activeDataEnv: 'pilot' } },
      onToast: () => {},
      navigate: () => {},
      onOpenOrderDetail: () => {},
      onOpenFinanceDrawer: () => {},
      client: {
        listOrders: async () => ({ ok: true, orders: [listOrder], total: 1 })
      }
    });
    await sleep(60);
    const moreBtn = host.querySelector('.tt-ol-more-btn');
    assert.ok(moreBtn, 'Expected row action menu button');
    moreBtn.click();
    await sleep(20);
    const hasCancelOrder = Boolean(doc.querySelector('[data-menu-action="cancel-order"]'));
    const hasUncancelOrder = Boolean(doc.querySelector('[data-menu-action="uncancel-order"]'));
    if (typeof cleanup === 'function') cleanup();
    await win.happyDOM.close();
    return { hasCancelOrder, hasUncancelOrder };
  }

  const ktthNoCmActive = await checkListMenuActions({
    email: 'ktth@timestravel.vn',
    staffId: 'NV005',
    staffRole: 'accountant',
    accountingSubrole: 'general',
    isAccountant: true,
    isGeneralAccountant: true,
    canApproveCancel: true,
    canCancelRefundOrder: false,
    hasLiveCmHeader: true,
    permissions: { col_CM: false, canApproveCancel: true }
  }, 'waiting_supplier');
  assert.equal(ktthNoCmActive.hasCancelOrder, false, 'col_CM=false MUST hide Hủy đơn on Order List');

  const ktthNoCmCancelled = await checkListMenuActions({
    email: 'ktth@timestravel.vn',
    staffId: 'NV005',
    staffRole: 'accountant',
    accountingSubrole: 'general',
    isAccountant: true,
    isGeneralAccountant: true,
    canCancelRefundOrder: false,
    hasLiveCmHeader: true,
    permissions: { col_CM: false }
  }, 'cancelled');
  assert.equal(ktthNoCmCancelled.hasUncancelOrder, false, 'col_CM=false MUST hide Hoàn hủy on Order List');

  const ktthWithCmActive = await checkListMenuActions({
    email: 'ktth@timestravel.vn',
    staffId: 'NV005',
    staffRole: 'accountant',
    accountingSubrole: 'general',
    isAccountant: true,
    isGeneralAccountant: true,
    canCancelRefundOrder: true,
    hasLiveCmHeader: true,
    permissions: { col_CM: true }
  }, 'waiting_supplier');
  assert.equal(ktthWithCmActive.hasCancelOrder, true, 'col_CM=true MUST show Hủy đơn on Order List');

  const ktthWithCmCancelled = await checkListMenuActions({
    email: 'ktth@timestravel.vn',
    staffId: 'NV005',
    staffRole: 'accountant',
    accountingSubrole: 'general',
    isAccountant: true,
    isGeneralAccountant: true,
    canCancelRefundOrder: true,
    hasLiveCmHeader: true,
    permissions: { col_CM: true }
  }, 'cancelled');
  assert.equal(ktthWithCmCancelled.hasUncancelOrder, true, 'col_CM=true MUST show Hoàn hủy on Order List');
});

// ============================================================================
// TC03: Item #11b — Desk mailbox op@timestravel.vn prioritizes Op Timestravel BEFORE portal_admins personal name
// ============================================================================
test('v6.11.99 [TC03] Item #11b: op@timestravel.vn resolves Op Timestravel BEFORE portal_admins personal name when SendAs empty; real SendAs still #1', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');

  const plat = makePlatform(edgeAuth, {
    sendAsByEmail: { 'op@timestravel.vn': { status: 403 } }
  });
  plat.setDoc('portal_admins/op@timestravel.vn', {
    email: 'op@timestravel.vn',
    name: 'Nguyễn Thị Ngọc Bích',
    displayName: 'Nguyễn Thị Ngọc Bích',
    staffId: 'NV009',
    active: true
  });
  plat.setDoc('portal_admins/ngocbich@timestravel.vn', {
    email: 'ngocbich@timestravel.vn',
    name: 'Nguyễn Thị Ngọc Bích',
    displayName: 'Nguyễn Thị Ngọc Bích',
    staffId: 'NV009',
    active: true
  });

  // 1) Desk mailbox op@timestravel.vn with empty SendAs + personal name in portal_admins & stale cred.displayName -> MUST resolve "Op Timestravel"
  const deskRes = await emailMod.resolveSenderFromHeader({
    env: plat.env,
    saToken: 'mock-sa',
    cred: {
      companyEmail: 'op@timestravel.vn',
      displayName: 'Nguyễn Thị Ngọc Bích',
      sendAsDisplayName: '',
      oauthScope: 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly'
    },
    actor: { email: 'op@timestravel.vn', name: 'Nguyễn Thị Ngọc Bích' },
    accessToken: 'mock-token',
    fetcher: plat.fetcher
  });
  assert.equal(deskRes.displayName, 'Op Timestravel', 'Company desk mailbox MUST prioritize Op Timestravel over personal portal_admins name');
  assert.equal(deskRes.fromHeader, 'Op Timestravel <op@timestravel.vn>');
  assert.equal(deskRes.sendAsConsentHint, true);

  // 2) When Gmail SendAs IS configured -> real SendAs wins #1
  const platReal = makePlatform(edgeAuth, {
    sendAsByEmail: { 'op@timestravel.vn': 'Times Travel - Phòng Điều Hành' }
  });
  const realSendAsRes = await emailMod.resolveSenderFromHeader({
    env: platReal.env,
    saToken: 'mock-sa',
    cred: {
      companyEmail: 'op@timestravel.vn',
      displayName: '',
      sendAsDisplayName: '',
      oauthScope: 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.settings.basic'
    },
    actor: { email: 'op@timestravel.vn', name: 'Nguyễn Thị Ngọc Bích' },
    accessToken: 'mock-token',
    fetcher: platReal.fetcher
  });
  assert.equal(realSendAsRes.displayName, 'Times Travel - Phòng Điều Hành', 'Real Gmail SendAs displayName MUST remain #1 priority');
  assert.equal(realSendAsRes.sendAsConsentHint, false);

  // 3) Personal non-desk mailbox still uses portal_admins personal name when SendAs empty
  const personalRes = await emailMod.resolveSenderFromHeader({
    env: plat.env,
    saToken: 'mock-sa',
    cred: { companyEmail: 'ngocbich@timestravel.vn', displayName: '', sendAsDisplayName: '' },
    actor: { email: 'ngocbich@timestravel.vn', name: 'Nguyễn Thị Ngọc Bích' },
    accessToken: '',
    fetcher: plat.fetcher
  });
  assert.equal(personalRes.displayName, 'Nguyễn Thị Ngọc Bích');
});

// ============================================================================
// TC04: Item #11b — Gold border table-layout:fixed, signature max-width:100% clamp, & preview gold border
// ============================================================================
test('v6.11.99 [TC04] Item #11b: Customer email gold frame table-layout:fixed + wide signature max-width:100% clamp + Preview gold frame (Booking/Reply/Customer)', async () => {
  const tplMod = await importEsm('functions', '_lib', 'opsEmailTemplates.js');
  const sanitizer = await importEsm('src', 'utils', 'EmailSignatureSanitizer.js');
  const previewMod = await importEsm('src', 'views', 'ops', 'OpsEmailPreviewView.js');

  // 1) Customer confirmation email gold border includes table-layout:fixed
  const custEmail = tplMod.buildCustomerConfirmationEmail({
    order: {
      orderCode: 'TIMESBK9904',
      guestRepName: 'Nguyễn Minh Quân',
      checkIn: '2027-03-10',
      checkOut: '2027-03-12',
      totalReceivable: 4500000,
      actualReceived: 0
    },
    item: {
      itemId: 'it_9904',
      serviceType: 'hotel',
      supplierName: 'KOI Resort Đà Nẵng',
      supplierCodeRef: 'KOI9904',
      checkIn: '2027-03-10',
      checkOut: '2027-03-12',
      nights: 2,
      adults: 2,
      roomLines: [{ roomName: 'Deluxe Ocean', qty: 1, nights: 2, bedType: 'Double' }]
    }
  });
  assert.ok(
    custEmail.bodyHtml.includes('data-tt-tet-frame="1"')
    && custEmail.bodyHtml.includes('table-layout:fixed')
    && custEmail.bodyHtml.includes('border:1px solid #D6AB61'),
    'Customer confirmation outer gold frame MUST include table-layout:fixed and #D6AB61 border'
  );

  // 2) EmailSignatureSanitizer clamps wide Founder/Book 2-col table & wide img to max-width: 100% without breaking desktop <=580px
  const wideFounderSig = [
    '<table width="760" cellpadding="0" cellspacing="0" border="0" style="min-width: 720px; border-collapse: collapse;">',
    '<tr><td width="180"><img src="https://ctv.timestravel.vn/assets/logo.png" width="720" alt="Banner"></td>',
    '<td width="580"><strong>Lê Mỹ Linh</strong></td></tr></table>'
  ].join('');
  const cleanWide = sanitizer.sanitizeEmailSignatureHtml(wideFounderSig);
  assert.ok(cleanWide.includes('width="100%"'), 'Oversized table width="760" must clamp to width="100%"');
  assert.ok(cleanWide.includes('max-width: 100%'), 'Table & img must include max-width: 100%');
  assert.equal(cleanWide.includes('min-width: 720px'), false, 'Oversized min-width on signature table must be stripped');
  assert.ok(cleanWide.includes('width="580"'), 'Oversized img width="720" must clamp to max 580');
  assert.ok(cleanWide.includes('height: auto'), 'Clamped img must preserve aspect ratio via height: auto');

  // Desktop 540px signature preserves width="540" while adding max-width: 100%
  const desktopSig = '<table width="540" cellpadding="0" cellspacing="0" border="0"><tr><td><img src="cid:logo1" width="110" alt="Logo"></td></tr></table>';
  const cleanDesktop = sanitizer.sanitizeEmailSignatureHtml(desktopSig);
  assert.ok(cleanDesktop.includes('width="540"'), 'Normal 540px desktop signature table width must remain intact');
  assert.ok(cleanDesktop.includes('max-width: 100%'), 'Normal 540px desktop signature must still clamp with max-width: 100%');

  // 3) OpsEmailPreviewView wraps Booking NCC, Customer Tab, and Reply NCC inside unified #D6AB61 gold border
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  try {
    const doc = win.document;
    const host = doc.createElement('div');
    host.id = 'tt-ops-root';
    doc.body.appendChild(host);

    const cleanupPreview = previewMod.renderOpsEmailPreviewView(host, {
      doc,
      actor: { email: 'op@timestravel.vn', staffRole: 'sales' },
      bootstrap: {
        actor: { email: 'op@timestravel.vn', staffRole: 'sales' },
        config: { activeDataEnv: 'pilot', gmailSendMode: 'pilot_allowlist' },
        allowedMailboxes: [{ companyEmail: 'op@timestravel.vn', displayName: 'Op Timestravel' }]
      },
      onToast: () => {},
      navigate: () => {},
      onOpenOrderDetail: () => {},
      client: {
        previewBookingEmail: async () => ({
          ok: true,
          orderCode: 'TIMESBK9904',
          itemId: 'it_9904',
          subject: 'TIMES TRAVEL | Đặt phòng KOI Resort',
          bodyText: 'Kính gửi Anh/Chị,\n- Mã nội bộ: TIMESBK9904',
          to: 'booking@koiresort.vn',
          hasSalesSignature: true,
          salesSignatureHtml: desktopSig,
          salesSignatureImages: []
        }),
        getOrderDetail: async () => ({
          ok: true,
          order: { orderCode: 'TIMESBK9904', guestRepName: 'Nguyễn Minh Quân', checkIn: '2027-03-10', checkOut: '2027-03-12', totalReceivable: 4500000 },
          items: [{ itemId: 'it_9904', orderCode: 'TIMESBK9904', supplierName: 'KOI Resort', checkIn: '2027-03-10', checkOut: '2027-03-12', roomLines: [] }]
        })
      }
    }, { orderCode: 'TIMESBK9904', itemId: 'it_9904' });
    await sleep(60);

    const bookingFrame = host.querySelector('[data-tt-tet-frame-preview="booking-ncc"]');
    assert.ok(bookingFrame, 'Booking NCC preview MUST render gold-bordered frame');
    assert.match(bookingFrame.getAttribute('style') || '', /#D6AB61/i, 'Booking NCC frame MUST use #D6AB61 gold border');
    assert.ok(bookingFrame.querySelector('[data-tet-email-header-preview="booking-ncc"]'), 'Booking NCC header MUST sit inside gold frame');
    assert.ok(bookingFrame.querySelector('[data-sales-sig-notice="true"]'), 'Booking NCC Sales signature MUST sit inside gold frame');

    const custFrame = host.querySelector('[data-tt-tet-frame-preview="customer-tab"]');
    assert.ok(custFrame, 'Customer tab preview MUST render gold-bordered frame');
    assert.match(custFrame.getAttribute('style') || '', /#D6AB61/i);
    assert.ok(custFrame.querySelector('[data-customer-sig-notice="true"]'), 'Customer tab Sales signature MUST sit inside gold frame');

    // Reply NCC modal also wraps Tet header + textarea + Sales signature inside #D6AB61 gold border
    const replyHandle = previewMod.openSupplierReplyModal(
      {
        doc,
        actor: { email: 'op@timestravel.vn', staffRole: 'sales' },
        bootstrap: { actor: { email: 'op@timestravel.vn', staffRole: 'sales' } },
        onToast: () => {},
        client: {
          getEmailSignature: async () => ({ ok: true, signature: { enabled: true, html: desktopSig, images: [] } })
        }
      },
      {
        order: { orderCode: 'TIMESBK9904', guestRepName: 'Nguyễn Minh Quân' },
        items: [{ itemId: 'it_9904', orderCode: 'TIMESBK9904', supplierName: 'KOI Resort', gmailThreadId: 'gthr_9904' }],
        itemId: 'it_9904',
        thread: { gmailThreadId: 'gthr_9904', to: 'booking@koiresort.vn', subject: 'Re: TIMESBK9904', messages: [] }
      }
    );
    await sleep(40);
    const replyFrame = doc.querySelector('[data-tt-tet-frame-preview="reply-ncc"]');
    assert.ok(replyFrame, 'Reply NCC modal MUST render gold-bordered frame');
    assert.match(replyFrame.getAttribute('style') || '', /#D6AB61/i, 'Reply NCC frame MUST use #D6AB61 gold border');
    assert.ok(replyFrame.querySelector('[data-tet-email-header-preview="reply-ncc"]'), 'Reply NCC header MUST sit inside gold frame');
    assert.ok(replyFrame.querySelector('[data-reply-field="body"]'), 'Reply NCC body textarea MUST sit inside gold frame');
    assert.ok(replyFrame.querySelector('[data-reply-sig-notice="true"]'), 'Reply NCC Sales signature MUST sit inside gold frame');

    replyHandle.close();
    if (typeof cleanupPreview === 'function') cleanupPreview();
  } finally {
    await win.happyDOM.close();
  }
});

// ============================================================================
// TC05: Item #11d — Unified Gmail Guide (0 contradiction Internal vs Testing 7d) + op@timestravel.vn note + hygiene
// ============================================================================
test('v6.11.99 [TC05] Item #11d: Zero Internal vs Testing 7-day contradiction in OpsGmailConnectGuideView & ops-email.js + op@timestravel.vn note + hygiene', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const gmailAdapter = await importEsm('functions', '_lib', 'opsGmailAdapter.js');
  const { mountOpsGmailConnectGuideView } = await importEsm('src', 'views', 'ops', 'OpsGmailConnectGuideView.js');

  // 1) Static hygiene & zero hardcoded "Dự án GCP hiện ở External / No organization"
  const guideSrc = readRepo('src/views/ops/OpsGmailConnectGuideView.js');
  const opsEmailSrc = readRepo('functions/api/ops-email.js');
  assert.equal(guideSrc.includes('Dự án GCP hiện ở External / No organization'), false);
  assert.equal(opsEmailSrc.includes('Dự án GCP hiện ở External / No organization'), false);
  assert.equal(EMOJI_RE.test(guideSrc), false, 'OpsGmailConnectGuideView must have 0 Unicode Emoji');
  assert.equal(EXTERNAL_CDN_RE.test(guideSrc), false, 'OpsGmailConnectGuideView must have 0 external CDN');
  assert.equal(FORBIDDEN_ENV_VAR_RE.test(guideSrc), false, 'OpsGmailConnectGuideView must have 0 forbidden env var names');
  assert.equal(LEGACY_DOMAIN_RE.test(guideSrc), false, 'OpsGmailConnectGuideView must have 0 legacy github.io links');

  // 2) Backend get_mail_connection_status: connected mailbox with isTestingModeWarning=false reports workspaceInternalConfigured=true
  const plat = makePlatform(edgeAuth);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', gmailSendMode: 'live' });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    staffRole: 'super_admin',
    isSuperAdmin: true,
    name: 'Founder',
    active: true
  });
  const encTok = await gmailAdapter.encryptSecretPayload({
    accessToken: 'acc99',
    refreshToken: 'ref99',
    expiresAt: Date.now() + 3600_000
  }, plat.env);
  plat.setDoc('ops_mail_credentials/op@timestravel.vn', {
    companyEmail: 'op@timestravel.vn',
    ownerLoginEmail: 'book.timestravel@gmail.com',
    allowedLoginEmails: ['book.timestravel@gmail.com'],
    mailboxScope: 'personal',
    active: true,
    verified: true,
    encryptedTokens: encTok,
    tokenHealth: { isTestingModeWarning: false, warningMessage: '' }
  });
  const founderJwt = await mintJwt(edgeAuth, { uid: 'u_f99', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const statusRes = await emailMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-email', {
      method: 'POST',
      headers: { Authorization: `Bearer ${founderJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get_mail_connection_status' })
    }),
    env: plat.env,
    fetcher: plat.fetcher
  });
  assert.equal(statusRes.status, 200);
  const statusJson = JSON.parse(await statusRes.text());
  assert.equal(statusJson.tokenHealth.isTestingModeWarning, false);
  assert.equal(statusJson.tokenHealth.workspaceInternalConfigured, true);
  assert.equal(statusJson.emailReadiness.workspaceInternalConfigured, true);
  assert.equal(statusJson.emailReadiness.blockedAtStep, 'NONE_READY');

  // 3) UI — Workspace Internal connected state: ZERO red warning / Testing 7-day contradiction + op@timestravel.vn note
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  try {
    const doc = win.document;
    const hostA = doc.createElement('div');
    doc.body.appendChild(hostA);
    const cleanupA = mountOpsGmailConnectGuideView(hostA, {
      doc,
      window: win,
      actor: { email: 'op@timestravel.vn', staffRole: 'sales', name: 'Nguyễn Thị Ngọc Bích' },
      navigate: () => {},
      onToast: () => {},
      client: {
        getMailConnectionStatus: async () => ({
          ok: true,
          connected: true,
          mailboxes: [{ companyEmail: 'op@timestravel.vn', mailboxScope: 'personal', tokenHealthWarning: false }],
          primaryMailbox: { companyEmail: 'op@timestravel.vn', mailboxScope: 'personal', tokenHealthWarning: false },
          oauthConfigured: true,
          requiredDomain: '@timestravel.vn',
          tokenHealth: { isTestingModeWarning: false, workspaceInternalConfigured: true, warningMessage: '' },
          canConnect: true
        })
      }
    });
    await sleep(40);

    const step3A = hostA.querySelector('[data-guide-step="3"]').textContent;
    assert.equal(step3A.includes('Google chưa xác minh ứng dụng này'), false, 'Workspace Internal Step 3 MUST NOT instruct unverified red warning');
    assert.equal(step3A.includes('không an toàn'), false);
    assert.ok(hostA.querySelector('[data-gmail-tier="workspace_internal"]'), 'Must display Workspace Internal tier');
    assert.equal(hostA.querySelector('[data-gmail-tier="external_testing"]'), null, 'MUST NOT show contradicting External – Testing card alongside Internal');
    assert.equal(hostA.querySelector('[data-gmail-faq="expired_7_days"]'), null, 'MUST NOT show contradicting 7-day Testing FAQ when in Internal mode');
    assert.ok(hostA.querySelector('[data-gmail-faq="op_desk_send_as"]'), 'Must show op@timestravel.vn SendAs FAQ');
    const opNoteText = hostA.querySelector('[data-gmail-op-desk-note="true"]').textContent;
    assert.ok(opNoteText.includes('op@timestravel.vn') && opNoteText.includes('Op Timestravel') && opNoteText.includes('3 quyền'));
    cleanupA();

    // 4) UI — External Testing warning state: consistent amber banner + Testing Step 3 + Testing FAQ (NO Workspace Internal "đang áp dụng" card)
    const hostB = doc.createElement('div');
    doc.body.appendChild(hostB);
    const cleanupB = mountOpsGmailConnectGuideView(hostB, {
      doc,
      window: win,
      actor: { email: 'op@timestravel.vn', staffRole: 'sales', name: 'Nguyễn Thị Ngọc Bích' },
      navigate: () => {},
      onToast: () => {},
      client: {
        getMailConnectionStatus: async () => ({
          ok: true,
          connected: true,
          mailboxes: [{ companyEmail: 'op@timestravel.vn', mailboxScope: 'personal', tokenHealthWarning: true }],
          primaryMailbox: { companyEmail: 'op@timestravel.vn', mailboxScope: 'personal', tokenHealthWarning: true },
          oauthConfigured: true,
          requiredDomain: '@timestravel.vn',
          tokenHealth: { isTestingModeWarning: true, workspaceInternalConfigured: false, warningMessage: 'Hết hạn sau 7 ngày.' },
          canConnect: true
        })
      }
    });
    await sleep(40);

    const step3B = hostB.querySelector('[data-guide-step="3"]').textContent;
    assert.ok(step3B.includes('Google chưa xác minh ứng dụng này'), 'Testing mode Step 3 MUST show unverified click-through guidance');
    const testingBanner = hostB.querySelector('[data-gmail-testing-mode-banner="true"]');
    assert.ok(testingBanner, 'Testing mode MUST display consistent amber Testing banner');
    assert.ok(testingBanner.textContent.includes('Hiện ứng dụng đang ở chế độ External – Testing (hết hạn sau 7 ngày, bấm gia hạn 1 chạm)'));
    assert.ok(hostB.querySelector('[data-gmail-tier="external_testing"]'));
    assert.equal(hostB.querySelector('[data-gmail-tier="workspace_internal"]'), null, 'MUST NOT show contradicting Workspace Internal card alongside Testing');
    assert.ok(hostB.querySelector('[data-gmail-faq="expired_7_days"]'));
    cleanupB();
  } finally {
    await win.happyDOM.close();
  }
});
