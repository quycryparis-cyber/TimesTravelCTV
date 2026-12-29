/**
 * Times Travel CTV v6.8.39 — Tingee Open API, Payment Endpoint & Webhook Tests
 * Verifies all 6 locked rules from Chị Linh (Tin 1 – Gửi IT):
 *   1. Official company MB account 9991995119999 — CÔNG TY TNHH TIMES TRAVEL VIỆT NAM
 *   2. Sales-only QR creation; CTV strictly blocked (403) + CTV quote-share paymentQr stripped
 *   3. Amount > 0 && <= remainingReceivable; changing amount replaces old QR without changing totalReceivable
 *   4. Order/Quote code binding (no duplicate order) + CTV-price QR mode
 *   5. Webhook HMAC-SHA512 + atomic 5x retry dedup (code '02') + exact PT vs under/over/expired/wrong-memo PTC + max +1 QR point/root order
 *   6. UAT vs Live separation + Live auto-receipt default OFF (503) + Live missing creds fail-closed (503) + 6-point UAT checklist
 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function loadEsm(relPath) {
  return import(pathToFileURL(path.join(ROOT, relPath)).href);
}

// Minimal in-memory Firestore REST mock compatible with opsFirestore.js
function createInMemoryFirestoreHarness(seedDocs = {}) {
  const store = new Map();
  for (const [key, val] of Object.entries(seedDocs)) {
    store.set(key, JSON.parse(JSON.stringify(val)));
  }

  function toFsVal(v) {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsVal) } };
    if (typeof v === 'object') {
      const fields = {};
      for (const [k, fv] of Object.entries(v)) {
        if (fv !== undefined) fields[k] = toFsVal(fv);
      }
      return { mapValue: { fields } };
    }
    return { stringValue: String(v) };
  }

  function fromFsVal(node) {
    if (!node || typeof node !== 'object') return null;
    if ('nullValue' in node) return null;
    if ('booleanValue' in node) return Boolean(node.booleanValue);
    if ('integerValue' in node) return Number(node.integerValue);
    if ('doubleValue' in node) return Number(node.doubleValue);
    if ('stringValue' in node) return String(node.stringValue);
    if ('arrayValue' in node) return (node.arrayValue.values || []).map(fromFsVal);
    if ('mapValue' in node) {
      const out = {};
      for (const [k, fv] of Object.entries(node.mapValue.fields || {})) out[k] = fromFsVal(fv);
      return out;
    }
    return null;
  }

  function makeFsDoc(name, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = toFsVal(v);
    }
    return { name, fields, updateTime: '2026-12-24T12:00:00.000Z' };
  }

  function parseRelFromName(fullName) {
    const idx = String(fullName || '').indexOf('/documents/');
    return idx >= 0 ? fullName.slice(idx + '/documents/'.length) : fullName;
  }

  const tingeeApiCalls = [];

  async function fetcher(url, opts = {}) {
    const u = String(url);
    const method = String(opts.method || 'GET').toUpperCase();

    // Tingee Open API mock
    if (u.includes('tingee.vn/v1/')) {
      const reqBody = opts.body ? JSON.parse(opts.body) : {};
      tingeeApiCalls.push({ url: u, headers: opts.headers || {}, body: reqBody });
      if (u.endsWith('/v1/generate-dynamic-qr')) {
        const billId = `TBILL_${tingeeApiCalls.length}_${reqBody.amount}`;
        return new Response(JSON.stringify({
          code: '00',
          message: 'Success',
          data: {
            billId,
            qrAccount: reqBody.vaAccountNumber || reqBody.accountNumber,
            referenceLabelCode: reqBody.content || reqBody.purpose,
            qrCode: `00020101021238570010A00000072701270006970422011399919951199990208QRIBFTTA53037045407${reqBody.amount}5802VN6304ABCD`,
            qrCodeImage: '',
            expiresAt: '2026-12-25T12:00:00.000Z'
          }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (u.endsWith('/v1/delete-dynamic-qr')) {
        return new Response(JSON.stringify({ code: '00', message: 'Deleted' }), { status: 200 });
      }
      if (u.endsWith('/v1/transaction/get-paging')) {
        return new Response(JSON.stringify({ code: '00', message: 'Success', data: { items: [{ transactionCode: 'FT_PAGE_1', amount: 1000000 }] } }), { status: 200 });
      }
      return new Response(JSON.stringify({ code: '00', message: 'OK', data: {} }), { status: 200 });
    }

    // Firebase JWKS public key mock for verifyFirebaseIdTokenEdge
    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [seedDocs.__mockJwk] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    // Google OAuth token mock (if needed)
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }

    // Firestore REST endpoints
    if (u.includes('firestore.googleapis.com/v1/')) {
      if (u.includes(':beginTransaction')) {
        return new Response(JSON.stringify({ transaction: 'mock-tx-1' }), { status: 200 });
      }
      if (u.includes(':batchGet')) {
        const reqBody = JSON.parse(opts.body || '{}');
        const out = (reqBody.documents || []).map((dn) => {
          const rel = parseRelFromName(dn);
          if (store.has(rel)) return { found: makeFsDoc(dn, store.get(rel)) };
          return { missing: dn };
        });
        return new Response(JSON.stringify(out), { status: 200 });
      }
      if (u.includes(':commit')) {
        const reqBody = JSON.parse(opts.body || '{}');
        for (const w of (reqBody.writes || [])) {
          if (w.update) {
            const rel = parseRelFromName(w.update.name);
            const obj = {};
            for (const [k, fv] of Object.entries(w.update.fields || {})) obj[k] = fromFsVal(fv);
            store.set(rel, obj);
          } else if (w.delete) {
            store.delete(parseRelFromName(w.delete));
          }
        }
        return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
      }
      if (u.includes(':rollback')) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      const docPart = decodeURIComponent(u.split('/documents/')[1]?.split('?')[0] || '');
      const segs = docPart.split('/').filter(Boolean);
      if (method === 'GET' && segs.length === 1) {
        // List collection
        const col = segs[0];
        const documents = [];
        for (const [k, v] of store.entries()) {
          if (k.startsWith(`${col}/`)) {
            documents.push(makeFsDoc(`projects/timestravelctv/databases/(default)/documents/${k}`, v));
          }
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET' && segs.length >= 2) {
        const rel = segs.join('/');
        if (!store.has(rel)) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(makeFsDoc(`projects/timestravelctv/databases/(default)/documents/${rel}`, store.get(rel))), { status: 200 });
      }
      if (method === 'PATCH' && segs.length >= 2) {
        const rel = segs.join('/');
        const reqBody = JSON.parse(opts.body || '{}');
        const obj = {};
        for (const [k, fv] of Object.entries(reqBody.fields || {})) obj[k] = fromFsVal(fv);
        store.set(rel, obj);
        return new Response(JSON.stringify(makeFsDoc(`projects/timestravelctv/databases/(default)/documents/${rel}`, obj)), { status: 200 });
      }
    }
    throw new Error(`Unexpected fetch in mock: ${method} ${u}`);
  }

  return { store, fetcher, tingeeApiCalls };
}

// Generate an ephemeral RSA key pair once for mocking Google SA & Firebase JWT signing cleanly
async function makeMockEnv(overrides = {}) {
  const { generateKeyPairSync, createSign } = require('node:crypto');
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'mock-kid-1', alg: 'RS256', use: 'sig' };
  const signJwt = (email, uid) => {
    const nowSec = Math.floor(Date.now() / 1000);
    const b64u = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
    const header = b64u({ alg: 'RS256', typ: 'JWT', kid: 'mock-kid-1' });
    const payload = b64u({
      iss: 'https://securetoken.google.com/timestravelctv',
      aud: 'timestravelctv',
      sub: uid,
      user_id: uid,
      email,
      email_verified: true,
      auth_time: nowSec - 60,
      iat: nowSec - 60,
      exp: nowSec + 3600
    });
    const sig = createSign('RSA-SHA256').update(`${header}.${payload}`).sign(privateKey).toString('base64url');
    return `${header}.${payload}.${sig}`;
  };
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_WEB_API_KEY: 'mock-web-api-key',
    FB_SA_CLIENT_EMAIL: 'mock@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    TINGEE_CLIENT_ID_UAT: 'uat-client-id',
    TINGEE_SECRET_UAT: 'uat-super-secret-token-12345',
    __mockJwk: pubJwk,
    __signJwt: signJwt,
    ...overrides
  };
}

test('Rule #1 & #5: Tingee HMAC-SHA512 request, webhook & deeplink redirect signatures verify strictly', async () => {
  const client = await loadEsm('functions/_lib/tingeeClient.js');
  assert.equal(client.TINGEE_OFFICIAL_COMPANY_ACCOUNT.bankName, 'MBB');
  assert.equal(client.TINGEE_OFFICIAL_COMPANY_ACCOUNT.bankBin, '970422');
  assert.equal(client.TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountNumber, '9991995119999');
  assert.equal(client.TINGEE_OFFICIAL_COMPANY_ACCOUNT.accountHolder, 'CÔNG TY TNHH TIMES TRAVEL VIỆT NAM');

  const nowMs = Date.UTC(2026, 11, 24, 12, 0, 0);
  const rawBody = JSON.stringify({ amount: 5000000, content: 'TIMESBK000123' });
  const headers = await client.buildTingeeAuthHeaders('uat-client', 'sec-key', rawBody, nowMs);
  assert.equal(headers['x-client-id'], 'uat-client');
  assert.match(headers['x-request-timestamp'], /^\d{17}$/);
  assert.match(headers['x-signature'], /^[a-f0-9]{128}$/);

  const okCheck = await client.verifyTingeeWebhookSignature({
    rawBody,
    timestamp: headers['x-request-timestamp'],
    signature: headers['x-signature'],
    secret: 'sec-key',
    nowMs: nowMs + 5000
  });
  assert.equal(okCheck.ok, true);

  // Tampered body MUST fail 401
  const badSig = await client.verifyTingeeWebhookSignature({
    rawBody: rawBody.replace('5000000', '5000001'),
    timestamp: headers['x-request-timestamp'],
    signature: headers['x-signature'],
    secret: 'sec-key',
    nowMs: nowMs + 5000
  });
  assert.equal(badSig.ok, false);
  assert.equal(badSig.status, 401);

  // Timestamp skew > 300s MUST fail 401
  const stale = await client.verifyTingeeWebhookSignature({
    rawBody,
    timestamp: headers['x-request-timestamp'],
    signature: headers['x-signature'],
    secret: 'sec-key',
    nowMs: nowMs + 400_000
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.error, 'TINGEE_WEBHOOK_TIMESTAMP_SKEW');

  // Deeplink redirect signature verification (alphabetically sorted JSON)
  const redirParams = {
    accountNumber: '9991995119999',
    amount: 3000000,
    bankBin: '970422',
    bankName: 'MBB',
    content: 'TIMESBK000123',
    deepLinkStatus: 'success',
    transactionDate: '20261224120000'
  };
  const sig = await client.computeTingeeHmacSha512Hex(JSON.stringify(redirParams), 'sec-key');
  const redirOk = await client.verifyTingeeDeeplinkRedirectSignature({ ...redirParams, signature: sig }, 'sec-key');
  assert.equal(redirOk.ok, true);
  assert.equal(redirOk.deepLinkStatus, 'success');
});

test('Rule #2, #3, #4, #6: /api/tingee-payment blocks CTV (403), validates >0 & <=remaining, replaces old QR without changing totalReceivable, fails-closed on Live without creds', async () => {
  const paymentApi = await loadEsm('functions/api/tingee-payment.js');
  const quoteShare = await loadEsm('functions/api/quote-share.js');
  const env = await makeMockEnv();
  const nowMs = Date.UTC(2026, 11, 24, 12, 0, 0);

  const harness = createInMemoryFirestoreHarness({
    __mockJwk: env.__mockJwk,
    'ops_system_config/default': { activeDataEnv: 'pilot', tingeeAutoReceiptLiveEnabled: false },
    'portal_admins/sales1@timestravel.vn': {
      email: 'sales1@timestravel.vn',
      name: 'Sales Mot',
      staffRole: 'sales',
      staffId: 'NV001',
      active: true,
      canAccessOps: true
    },
    'portal_admins/founder@timestravel.vn': {
      email: 'founder@timestravel.vn',
      name: 'Founder',
      role: 'super_admin',
      staffRole: 'super_admin',
      isSuperAdmin: true,
      staffId: 'NV000',
      active: true,
      canAccessOps: true
    },
    'ctv_accounts/u-ctv-1': {
      uid: 'u-ctv-1',
      email: 'ctv1@gmail.com',
      name: 'CTV Mot',
      status: 'approved'
    },
    'ops_orders/TIMESBK000501': {
      orderCode: 'TIMESBK000501',
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: 10000000,
      actualReceived: 2000000,
      customerRefundPaid: 0,
      remainingReceivable: 8000000,
      salesEmail: 'sales1@timestravel.vn',
      salesName: 'Sales Mot',
      salesStaffId: 'NV001',
      customerType: 'CTV'
    }
  });
  const salesTok = env.__signJwt('sales1@timestravel.vn', 'u-sales-1');
  const founderTok = env.__signJwt('founder@timestravel.vn', 'u-founder-1');
  const ctvTok = env.__signJwt('ctv1@gmail.com', 'u-ctv-1');

  // 1) CTV MUST get 403 TINGEE_QR_CTV_FORBIDDEN
  const ctvReq = new Request('https://ctv.timestravel.vn/api/tingee-payment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ctvTok}` },
    body: JSON.stringify({ action: 'create_dynamic_qr', orderCode: 'TIMESBK000501', amount: 3000000 })
  });
  const ctvRes = await paymentApi.onRequestPost({ request: ctvReq, env, fetcher: harness.fetcher, nowMs });
  assert.equal(ctvRes.status, 403);
  const ctvJson = await ctvRes.json();
  assert.equal(ctvJson.error, 'TINGEE_QR_CTV_FORBIDDEN');

  // CTV quote snapshot MUST strip paymentQr completely
  const strippedSnap = quoteShare.sanitizePublicQuoteSnapshot({
    hotelName: 'Bliss Hoi An',
    paymentQr: { enabled: true, amount: 5000000, qrCode: '000201010212' }
  }, { allowPaymentQr: false });
  assert.equal(strippedSnap.paymentQr, null);

  // Sales quote snapshot preserves sanitized paymentQr
  const allowedSnap = quoteShare.sanitizePublicQuoteSnapshot({
    hotelName: 'Bliss Hoi An',
    paymentQr: { enabled: true, amount: 5000000, qrCode: '000201010212', memo: 'BG000099' }
  }, { allowPaymentQr: true });
  assert.equal(allowedSnap.paymentQr.enabled, true);
  assert.equal(allowedSnap.paymentQr.amount, 5000000);
  assert.equal(allowedSnap.paymentQr.accountNumber, '9991995119999');

  // 2) Sales amount > remainingReceivable (9M > 8M) MUST fail 400 AMOUNT_EXCEEDS_REMAINING
  const overReq = new Request('https://ctv.timestravel.vn/api/tingee-payment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${salesTok}` },
    body: JSON.stringify({ action: 'create_dynamic_qr', orderCode: 'TIMESBK000501', amount: 9000000 })
  });
  const overRes = await paymentApi.onRequestPost({ request: overReq, env, fetcher: harness.fetcher, nowMs });
  assert.equal(overRes.status, 400);
  assert.equal((await overRes.json()).error, 'AMOUNT_EXCEEDS_REMAINING');

  // 3) Sales creates deposit QR #1 (3,000,000đ at CTV price) -> succeeds & binds to TIMESBK000501
  const qr1Req = new Request('https://ctv.timestravel.vn/api/tingee-payment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${salesTok}` },
    body: JSON.stringify({ action: 'create_dynamic_qr', orderCode: 'TIMESBK000501', amount: 3000000, payerType: 'CTV', touchpoint: 'order_detail' })
  });
  const qr1Res = await paymentApi.onRequestPost({ request: qr1Req, env, fetcher: harness.fetcher, nowMs });
  assert.equal(qr1Res.status, 200);
  const qr1 = await qr1Res.json();
  assert.equal(qr1.ok, true);
  assert.equal(qr1.amount, 3000000);
  assert.equal(qr1.pricingMode, 'CTV_PRICE');
  assert.equal(qr1.orderCode, 'TIMESBK000501');
  assert.equal(qr1.companyAccount.accountNumber, '9991995119999');
  assert.ok(qr1.deeplinks.apps.length >= 6);

  // 4) Sales edits deposit amount to 5,000,000đ -> replaces QR #1 (calls delete-dynamic-qr + marks REPLACED) & totalReceivable stays 10,000,000đ!
  const qr2Req = new Request('https://ctv.timestravel.vn/api/tingee-payment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${salesTok}` },
    body: JSON.stringify({ action: 'create_dynamic_qr', orderCode: 'TIMESBK000501', amount: 5000000, replaceIntentId: qr1.paymentIntentId })
  });
  const qr2Res = await paymentApi.onRequestPost({ request: qr2Req, env, fetcher: harness.fetcher, nowMs: nowMs + 1000 });
  assert.equal(qr2Res.status, 200);
  const qr2 = await qr2Res.json();
  assert.equal(qr2.amount, 5000000);
  assert.deepEqual(qr2.replacedIntentIds, [qr1.paymentIntentId]);
  assert.equal(harness.store.get(`ops_qr_webhook_events/TINGEE_INTENT__${qr1.paymentIntentId}`).status, 'REPLACED');
  assert.equal(harness.store.get('ops_orders/TIMESBK000501').totalReceivable, 10000000);
  assert.ok(harness.tingeeApiCalls.some((c) => c.url.endsWith('/v1/delete-dynamic-qr')));

  // 5) Live without TINGEE_CLIENT_ID_LIVE / TINGEE_SECRET_LIVE MUST fail-closed 503
  const liveReq = new Request('https://ctv.timestravel.vn/api/tingee-payment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${salesTok}` },
    body: JSON.stringify({ action: 'create_dynamic_qr', orderCode: 'TIMESBK000501', amount: 3000000, tingeeEnv: 'live' })
  });
  const liveRes = await paymentApi.onRequestPost({ request: liveReq, env, fetcher: harness.fetcher, nowMs });
  assert.equal(liveRes.status, 503);
  assert.equal((await liveRes.json()).error, 'TINGEE_NOT_CONFIGURED_ON_LIVE');

  // 6) T23-M16: config_status blocks Sales (403 TECHNICAL_ADMIN_FORBIDDEN) & returns full 6-item checklist for real Founder
  const salesCfgReq = new Request('https://ctv.timestravel.vn/api/tingee-payment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${salesTok}` },
    body: JSON.stringify({ action: 'config_status' })
  });
  const salesCfgRes = await paymentApi.onRequestPost({ request: salesCfgReq, env, fetcher: harness.fetcher, nowMs });
  assert.equal(salesCfgRes.status, 403);
  assert.equal((await salesCfgRes.json()).error, 'TECHNICAL_ADMIN_FORBIDDEN');

  const cfgReq = new Request('https://ctv.timestravel.vn/api/tingee-payment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${founderTok}` },
    body: JSON.stringify({ action: 'config_status' })
  });
  const cfgRes = await paymentApi.onRequestPost({ request: cfgReq, env, fetcher: harness.fetcher, nowMs });
  assert.equal(cfgRes.status, 200);
  const cfgJson = await cfgRes.json();
  assert.equal(cfgJson.webhookUrl, 'https://ctv.timestravel.vn/api/tingee-webhook');
  assert.equal(cfgJson.tingeeAutoReceiptLiveEnabled, false);
  assert.equal(cfgJson.uatChecklist.length, 6);
});

test('Rule #5 & #6: /api/tingee-webhook auto-issues PT on exact match, awards max +1 QR point at 100%, deduplicates 5x retries, routes mismatch/overpayment/expired to PTC, blocks Live when OFF', async () => {
  const client = await loadEsm('functions/_lib/tingeeClient.js');
  const webhook = await loadEsm('functions/api/tingee-webhook.js');
  const env = await makeMockEnv({
    TINGEE_CLIENT_ID_LIVE: 'live-client-id',
    TINGEE_SECRET_LIVE: 'live-secret-token-99999'
  });
  const nowMs = Date.UTC(2026, 11, 24, 12, 0, 0);

  const harness = createInMemoryFirestoreHarness({
    'ops_system_config/default': { activeDataEnv: 'pilot', tingeeAutoReceiptLiveEnabled: false },
    'ops_orders/TIMESBK000701': {
      orderCode: 'TIMESBK000701',
      rootOrderCode: 'TIMESBK000701',
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: 10000000,
      actualReceived: 0,
      customerRefundPaid: 0,
      remainingReceivable: 10000000,
      dynamicQrReceivedTotal: 0,
      salesEmail: 'sales1@timestravel.vn',
      salesName: 'Sales Mot',
      salesStaffId: 'NV001'
    },
    'ops_qr_webhook_events/TINGEE_INTENT__INT1': {
      recordType: 'TINGEE_QR_INTENT',
      paymentIntentId: 'INT1',
      orderCode: 'TIMESBK000701',
      billId: 'BILL_DEP_4M',
      amount: 4000000,
      expiresAt: '2026-12-25T12:00:00.000Z',
      status: 'PENDING_PAYMENT'
    },
    'ops_qr_webhook_events/TINGEE_INTENT__INT2': {
      recordType: 'TINGEE_QR_INTENT',
      paymentIntentId: 'INT2',
      orderCode: 'TIMESBK000701',
      billId: 'BILL_BAL_6M',
      amount: 6000000,
      expiresAt: '2026-12-25T12:00:00.000Z',
      status: 'PENDING_PAYMENT'
    },
    'ops_qr_webhook_events/TINGEE_INTENT__INT_EXP': {
      recordType: 'TINGEE_QR_INTENT',
      paymentIntentId: 'INT_EXP',
      orderCode: 'TIMESBK000701',
      billId: 'BILL_EXPIRED',
      amount: 1000000,
      expiresAt: '2026-12-20T12:00:00.000Z',
      status: 'PENDING_PAYMENT'
    }
  });

  async function sendWebhook(payload, { clientId = 'uat-client-id', secret = 'uat-super-secret-token-12345', badSig = false } = {}) {
    const rawBody = JSON.stringify(payload);
    const hdrs = await client.buildTingeeAuthHeaders(clientId, secret, rawBody, nowMs);
    if (badSig) hdrs['x-signature'] = 'a'.repeat(128);
    const req = new Request('https://ctv.timestravel.vn/api/tingee-webhook', {
      method: 'POST',
      headers: hdrs,
      body: rawBody
    });
    const res = await webhook.onRequestPost({ request: req, env, fetcher: harness.fetcher, nowMs });
    return { status: res.status, json: await res.json() };
  }

  // 1) Tingee Portal URL Validation (`plainToken` -> `encryptedToken` HMAC-SHA256 hex, 0 accounting writes)
  const challengeReq = new Request('https://ctv.timestravel.vn/api/tingee-webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-client-id': 'live-client-id' },
    body: JSON.stringify({ event: 'url-validation', plainToken: 'tingee_plain_token_abc123', timestamp: nowMs })
  });
  const challengeRes = await webhook.onRequestPost({ request: challengeReq, env, fetcher: harness.fetcher, nowMs });
  assert.equal(challengeRes.status, 200);
  const challengeJson = await challengeRes.json();
  const expectedEnc = await client.computeTingeeHmacSha256Hex('tingee_plain_token_abc123', 'live-secret-token-99999');
  assert.equal(challengeJson.plainToken, 'tingee_plain_token_abc123');
  assert.equal(challengeJson.encryptedToken, expectedEnc);
  assert.equal(harness.store.get('ops_orders/TIMESBK000701').actualReceived, 0);

  // 1b) Invalid signature on real transaction -> 401 & 0 writes
  const badRes = await sendWebhook({ bank: 'MBB', accountNumber: '9991995119999', transactionCode: 'FT_BAD', amount: 4000000 }, { badSig: true });
  assert.equal(badRes.status, 401);

  // 2) Live webhook when tingeeAutoReceiptLiveEnabled = false -> 503 TINGEE_AUTO_RECEIPT_LIVE_OFF
  const liveOff = await sendWebhook(
    { bank: 'MBB', accountNumber: '9991995119999', transactionCode: 'FT_LIVE_OFF', amount: 4000000, dataEnv: 'live' },
    { clientId: 'live-client-id', secret: 'live-secret-token-99999' }
  );
  assert.equal(liveOff.status, 503);
  assert.equal(liveOff.json.error, 'TINGEE_AUTO_RECEIPT_LIVE_OFF');

  // 3) Installment 1 exact match (4,000,000đ) -> Auto PT, remaining = 6M, NO QR point yet until 100% paid (Thẻ 32 M08 [8.2] A)
  const dep = await sendWebhook({
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_DEP_001',
    amount: 4000000,
    content: 'TIMESBK000701',
    billId: 'BILL_DEP_4M'
  });
  assert.equal(dep.status, 200);
  assert.equal(dep.json.code, '00');
  assert.equal(dep.json.autoIssuedPt, true);
  assert.equal(dep.json.remainingReceivableAfter, 6000000);
  assert.equal(dep.json.qrPointAwarded, false);
  assert.equal(harness.store.get('ops_orders/TIMESBK000701').sheetSyncPending, true);

  // 4) Retry 5 times with same FT_DEP_001 -> code '02' Duplicate, 0 duplicate PT!
  for (let i = 0; i < 5; i++) {
    const dup = await sendWebhook({
      bank: 'MBB',
      accountNumber: '9991995119999',
      transactionCode: 'FT_DEP_001',
      amount: 4000000,
      content: 'TIMESBK000701',
      billId: 'BILL_DEP_4M'
    });
    assert.equal(dup.status, 200);
    assert.equal(dup.json.code, '02');
    assert.equal(dup.json.idempotent, true);
  }
  assert.equal(harness.store.get('ops_orders/TIMESBK000701').actualReceived, 4000000);

  // 5) Underpayment vs QR intent (3,500,000 != 6,000,000) -> PTC Chờ đối soát
  const under = await sendWebhook({
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_UNDER_002',
    amount: 3500000,
    content: 'TIMESBK000701',
    billId: 'BILL_BAL_6M'
  });
  assert.equal(under.status, 200);
  assert.equal(under.json.autoIssuedPt, false);
  assert.equal(under.json.routingOutcome, 'UNDERPAYMENT_VS_QR_TO_PTC');

  // 6) Expired QR -> PTC Chờ đối soát
  const exp = await sendWebhook({
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_EXP_003',
    amount: 1000000,
    content: 'TIMESBK000701',
    billId: 'BILL_EXPIRED'
  });
  assert.equal(exp.status, 200);
  assert.equal(exp.json.autoIssuedPt, false);
  assert.equal(exp.json.routingOutcome, 'EXPIRED_QR_TO_PTC');

  // 7) Wrong memo / unmatched order -> PTC Chờ đối soát
  const wrongMemo = await sendWebhook({
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_WRONG_004',
    amount: 2000000,
    content: 'CHUYEN TIEN DU LICH KHONG MA'
  });
  assert.equal(wrongMemo.status, 200);
  assert.equal(wrongMemo.json.autoIssuedPt, false);
  assert.equal(wrongMemo.json.routingOutcome, 'UNMATCHED_ORDER_TO_PTC');

  // 8) Installment 2 exact match (6,000,000đ) -> completes 100% via dynamic QR -> Auto PT, awards +1 QR point at 100% completion (max 1/root order)!
  const bal = await sendWebhook({
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_BAL_005',
    amount: 6000000,
    content: 'TIMESBK000701',
    billId: 'BILL_BAL_6M'
  });
  assert.equal(bal.status, 200);
  assert.equal(bal.json.code, '00');
  assert.equal(bal.json.autoIssuedPt, true);
  assert.equal(bal.json.remainingReceivableAfter, 0);
  assert.equal(bal.json.qrPointAwarded, true);
  assert.equal(harness.store.get('ops_sales_points_summary/NV001').qrPaidPoints, 1);
  assert.equal(harness.store.get('ops_sales_points_summary/NV001').deductedFromCommission, false);

  // 9) Overpayment after order already paid -> PTC Chờ đối soát, 0 extra QR point
  const overAfter = await sendWebhook({
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_OVER_006',
    amount: 500000,
    content: 'TIMESBK000701',
    vaAccountNumber: '9991995119999',
    billId: 'EXTRA_BILL'
  });
  assert.equal(overAfter.status, 200);
  assert.equal(overAfter.json.autoIssuedPt, false);
  assert.equal(overAfter.json.routingOutcome, 'OVERPAYMENT_TO_PTC');
  assert.equal(harness.store.get('ops_sales_points_summary/NV001').qrPaidPoints, 1);
});
