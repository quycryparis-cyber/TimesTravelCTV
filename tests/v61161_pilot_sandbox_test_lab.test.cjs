'use strict';

/**
 * Times Travel CTV v6.11.61 — Founder Isolated Pilot Sandbox Test Lab
 * Verifies:
 *   1. RBAC 403 for Sales, CTV, Accountant, Read-Only Persona; 200 for Founder / Admin
 *   2. Hard 403 SANDBOX_EXTERNAL_EMAIL_FORBIDDEN for customer/supplier external emails
 *   3. Backward compatibility: test_push_simulation still 403 on Live; default allowCrossEnvDevices=false
 *      still blocks live-pinned devices in Pilot; allowCrossEnvDevices=true delivers ONLY to target Sales
 *      (0 leak to Sales B, 0 push to locked accounts)
 *   4. pilot_sandbox_status returns webPushConfigured, activeDataEnv, prioritized staffDevices (incl. Founder), sandboxDocCounts
 *   5. All 6 sandbox test cases on activeDataEnv === 'live':
 *      - ctv_created (named + unnamedFallback)
 *      - customer_confirmed
 *      - customer_replied
 *      - receipt_qr_verified (+1 QR point idempotency max 1/root order + 'Đã thu tiền QR')
 *      - receipt_bank_reconciled (0 QR point + 'Đã thu tiền chuyển khoản')
 *      - replaced_qr_late_payment (REPLACED -> PTC via classifyTingeeCreditEvent, 0 auto-PT, 0 push, 0 QR point, preserves legacyBillId)
 *   6. Zero Live contamination + 1-click pilot_sandbox_cleanup deletes 100% sandbox docs and touches 0 live docs
 *   7. OpsClient methods (pilotSandboxStatus, pilotSandboxRunCase, pilotSandboxCleanup)
 *   8. OpsGoLiveSettingsView DOM rendering (Founder vs Sales, 6 cases + run-all + cleanup, Zero Emoji & Zero CDN)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const loadEsm = (...parts) => import(repoFileUrl(...parts));
const { Window } = loadHappyDom();
const VALID_VAPID = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';

const SHARED_RSA = (() => {
  const kid = 'kid-v61161-sandbox';
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

async function mintJwt(edgeAuth, { uid, email, name = '' }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      user_id: uid,
      email,
      name: name || email,
      email_verified: true,
      iat,
      exp: iat + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function decodeBase64UrlToUtf8(b64u) {
  const norm = String(b64u || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  return Buffer.from(norm + pad, 'base64').toString('utf8');
}

function createSandboxHarness(edgeAuth, seedDocs = {}) {
  const store = new Map();
  for (const [k, v] of Object.entries(seedDocs)) {
    store.set(k, structuredClone(v));
  }
  const fcmCalls = [];
  const gmailCalls = [];
  let txSeq = 1;

  function toFsDoc(fullName, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: fullName, fields, updateTime: '2026-12-30T13:00:00.000Z' };
  }

  function relFromName(fullName) {
    const marker = '/documents/';
    const idx = String(fullName || '').indexOf(marker);
    return idx >= 0 ? fullName.slice(idx + marker.length) : fullName;
  }

  async function fetcher(urlInput, init = {}) {
    const u = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (u.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-oauth-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('gmail.googleapis.com/gmail/v1/users/me/messages/send')) {
      const reqBody = JSON.parse(init.body || '{}');
      gmailCalls.push({
        raw: reqBody.raw || '',
        mimeText: decodeBase64UrlToUtf8(reqBody.raw || '')
      });
      return new Response(JSON.stringify({ id: `gm_sb_${gmailCalls.length}`, threadId: `th_sb_${gmailCalls.length}` }), { status: 200 });
    }
    if (u.includes('fcm.googleapis.com/v1/projects/')) {
      const reqBody = JSON.parse(init.body || '{}');
      fcmCalls.push(reqBody.message || {});
      return new Response(JSON.stringify({ name: `projects/timestravelctv/messages/sb_${fcmCalls.length}` }), { status: 200 });
    }
    if (u.includes('firestore.googleapis.com/v1/')) {
      if (u.endsWith(':beginTransaction')) {
        return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
      }
      if (u.endsWith(':rollback')) {
        return new Response('{}', { status: 200 });
      }
      if (u.endsWith(':batchGet')) {
        const body = JSON.parse(init.body || '{}');
        const out = (body.documents || []).map((dn) => {
          const rel = relFromName(dn);
          if (store.has(rel)) return { found: toFsDoc(dn, store.get(rel)) };
          return { missing: dn };
        });
        return new Response(JSON.stringify(out), { status: 200 });
      }
      if (u.endsWith(':commit')) {
        const body = JSON.parse(init.body || '{}');
        for (const w of (body.writes || [])) {
          if (w.delete) {
            store.delete(relFromName(w.delete));
          } else if (w.update?.name) {
            const rel = relFromName(w.update.name);
            const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
            if (w.updateMask?.fieldPaths?.length && store.has(rel)) {
              const cur = structuredClone(store.get(rel));
              for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
              store.set(rel, cur);
            } else {
              store.set(rel, parsed);
            }
          }
        }
        return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
      }
      const marker = '/databases/(default)/documents/';
      const idx = u.indexOf(marker);
      if (idx >= 0) {
        const [rawRel, qs] = u.slice(idx + marker.length).split('?');
        const rel = decodeURIComponent(rawRel);
        if (method === 'GET' && !rel.includes('/')) {
          const documents = [];
          for (const [k, v] of store.entries()) {
            if (k.startsWith(`${rel}/`) && !k.slice(rel.length + 1).includes('/')) {
              documents.push(toFsDoc(`projects/timestravelctv/databases/(default)/documents/${k}`, v));
            }
          }
          return new Response(JSON.stringify({ documents }), { status: 200 });
        }
        if (method === 'GET') {
          if (!store.has(rel)) return new Response('{}', { status: 404 });
          return new Response(JSON.stringify(toFsDoc(`projects/timestravelctv/databases/(default)/documents/${rel}`, store.get(rel))), { status: 200 });
        }
        if (method === 'PATCH') {
          const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}')) || {};
          const params = new URLSearchParams(qs || '');
          const mask = params.getAll('updateMask.fieldPaths');
          if (mask.length && store.has(rel)) {
            const cur = structuredClone(store.get(rel));
            for (const fp of mask) cur[fp] = parsed[fp];
            store.set(rel, cur);
          } else {
            store.set(rel, parsed);
          }
          return new Response(JSON.stringify(toFsDoc(`projects/timestravelctv/databases/(default)/documents/${rel}`, store.get(rel))), { status: 200 });
        }
      }
    }
    throw new Error(`Unexpected fetch in v61161 test: ${method} ${u}`);
  }

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    OPS_OAUTH_MASTER_KEY: 'a'.repeat(64),
    GOOGLE_OAUTH_CLIENT_ID: 'gmail-cid',
    GOOGLE_OAUTH_CLIENT_SECRET: 'gmail-csec',
    FCM_WEB_PUSH_VAPID_KEY: VALID_VAPID
  };

  return { store, fcmCalls, gmailCalls, fetcher, env };
}

function callOpsPush(opsPushMod, jwt, body, env, fetcher, extraHeaders = {}, nowMs = 1767100000000) {
  const headers = { 'Content-Type': 'application/json', ...extraHeaders };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  return opsPushMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-push', {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    }),
    env,
    fetcher,
    nowMs
  });
}

test('V61161-01: Cross-env device isolation — default allowCrossEnvDevices=false blocks live devices on pilot; true sends ONLY to target Sales and respects account locks', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const fcm = await loadEsm('functions', '_lib', 'fcmEdgePush.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const h = createSandboxHarness(edgeAuth, {
    'ops_push_devices/dev_sales_a_live': {
      token: 'fcm_tok_sales_a_live_iphone',
      uid: 'uid_sales_a',
      email: 'salesa@timestravel.vn',
      staffId: 'NV010',
      platform: 'ios',
      dataEnv: 'live',
      active: true
    },
    'ops_push_devices/dev_sales_b_live': {
      token: 'fcm_tok_sales_b_live_android',
      uid: 'uid_sales_b',
      email: 'salesb@timestravel.vn',
      staffId: 'NV011',
      platform: 'android',
      dataEnv: 'live',
      active: true
    },
    'ops_push_devices/dev_locked_live': {
      token: 'fcm_tok_locked_live_phone',
      uid: 'uid_locked',
      email: 'locked@timestravel.vn',
      staffId: 'NV012',
      platform: 'ios',
      dataEnv: 'live',
      active: true
    },
    'ops_account_locks/live_registry': {
      byUid: { uid_locked: { locked: true } }
    }
  });

  // 1) Default allowCrossEnvDevices=false on pilot MUST skip live devices for BOTH functions
  const blockedCtv = await fcm.sendOpsCtvRequestWebPush(
    h.env,
    'sa-tok',
    { dataEnv: 'pilot', eventKind: 'created', eventId: 'evt_block_1', requestId: 'req_1', shortCode: 'YC01', recipientUid: 'uid_sales_a' },
    { fetcher: h.fetcher }
  );
  assert.equal(blockedCtv.skipped, true);
  assert.equal(blockedCtv.reason, 'NO_REGISTERED_DEVICES');

  const blockedPay = await fcm.sendTingeePaymentWebPush(
    h.env,
    'sa-tok',
    { dataEnv: 'pilot', ptNo: 'PT_BLK_1', orderCode: 'TESTPILOT1', ownerUid: 'uid_sales_a', amountReceived: 2000000, receiptSource: 'qr' },
    { fetcher: h.fetcher }
  );
  assert.equal(blockedPay.skipped, true);
  assert.equal(blockedPay.reason, 'NO_REGISTERED_DEVICES');
  assert.equal(h.fcmCalls.length, 0);

  // 2) allowCrossEnvDevices=true delivers ONLY to Sales A's live device (0 leak to Sales B!)
  const okPay = await fcm.sendTingeePaymentWebPush(
    h.env,
    'sa-tok',
    {
      dataEnv: 'pilot',
      ptNo: 'PT_CROSS_1',
      orderCode: 'TESTPILOT3826',
      ownerUid: 'uid_sales_a',
      amountReceived: 5000000,
      receiptSource: 'qr',
      allowCrossEnvDevices: true
    },
    { fetcher: h.fetcher }
  );
  assert.equal(okPay.ok, true);
  assert.equal(okPay.sentCount, 1);
  assert.equal(h.fcmCalls.length, 1);
  assert.equal(h.fcmCalls[0].token, 'fcm_tok_sales_a_live_iphone');
  assert.equal(h.fcmCalls[0].data.title, 'Đã thu tiền QR');
  assert.equal(h.fcmCalls[0].data.body, 'TESTPILOT3826 · 5.000.000đ');

  // 3) Locked live account MUST still be blocked even with allowCrossEnvDevices=true
  const lockedRes = await fcm.sendTingeePaymentWebPush(
    h.env,
    'sa-tok',
    {
      dataEnv: 'pilot',
      ptNo: 'PT_CROSS_LOCKED',
      orderCode: 'TESTPILOT3826',
      ownerUid: 'uid_locked',
      ownerEmail: 'locked@timestravel.vn',
      amountReceived: 1000000,
      receiptSource: 'qr',
      allowCrossEnvDevices: true
    },
    { fetcher: h.fetcher }
  );
  assert.equal(lockedRes.skipped, true);
  assert.equal(lockedRes.reason, 'ACCOUNT_LOCKED');
  assert.equal(h.fcmCalls.length, 1);
});

test('V61161-02: RBAC 403 (Sales/CTV/Accountant/Read-Only), External Email 403, and legacy test_push_simulation 403 on Live', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const opsPush = await loadEsm('functions', 'api', 'ops-push.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const h = createSandboxHarness(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'live', gmailSendMode: 'live' },
    'portal_admins/book.timestravel@gmail.com': {
      email: 'book.timestravel@gmail.com',
      name: 'Chị Linh Founder',
      staffRole: 'super_admin',
      staffId: 'NV001',
      active: true
    },
    'ops_staff_profiles/NV010': {
      staffId: 'NV010',
      uid: 'uid_sales_a',
      email: 'salesa@timestravel.vn',
      fullName: 'Sales A',
      staffRole: 'sales',
      status: 'active'
    },
    'ops_staff_profiles/NV005': {
      staffId: 'NV005',
      uid: 'uid_acc',
      email: 'ketoan@timestravel.vn',
      fullName: 'Kế toán Lan Anh',
      staffRole: 'accountant',
      status: 'active'
    }
  });

  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid_founder', email: 'book.timestravel@gmail.com', name: 'Chị Linh' });
  const salesJwt = await mintJwt(edgeAuth, { uid: 'uid_sales_a', email: 'salesa@timestravel.vn', name: 'Sales A' });
  const accJwt = await mintJwt(edgeAuth, { uid: 'uid_acc', email: 'ketoan@timestravel.vn', name: 'Lan Anh' });
  const ctvJwt = await mintJwt(edgeAuth, { uid: 'uid_ctv', email: 'ctv_ngoai@gmail.com', name: 'CTV Ngoài' });

  // Sales / Accountant / CTV -> 403 on all 3 sandbox actions
  for (const [label, jwt] of [['Sales', salesJwt], ['Accountant', accJwt], ['CTV', ctvJwt]]) {
    for (const action of ['pilot_sandbox_status', 'pilot_sandbox_run_case', 'pilot_sandbox_cleanup']) {
      const res = await callOpsPush(opsPush, jwt, { action, testCase: 'ctv_created' }, h.env, h.fetcher);
      assert.equal(res.status, 403, `${label} must get 403 on ${action}`);
    }
  }

  // Read-only persona -> 403
  const roRes = await callOpsPush(
    opsPush,
    founderJwt,
    { action: 'pilot_sandbox_run_case', testCase: 'ctv_created' },
    h.env,
    h.fetcher,
    { 'X-TT-Pilot-Persona': 'sales' }
  );
  assert.equal(roRes.status, 403, 'Read-only persona must get 403');

  // Legacy test_push_simulation STILL 403 on Live (T29-M01 invariant preserved!)
  const simLiveRes = await callOpsPush(
    opsPush,
    founderJwt,
    { action: 'test_push_simulation', orderCode: 'TIMESBK000999' },
    h.env,
    h.fetcher
  );
  assert.equal(simLiveRes.status, 403);
  const simLiveJson = await simLiveRes.json();
  assert.equal(simLiveJson.error, 'LIVE_PUSH_SIMULATION_FORBIDDEN');

  // External customer / supplier emails MUST be blocked 403 SANDBOX_EXTERNAL_EMAIL_FORBIDDEN
  for (const extEmail of ['khachthat@gmail.com', 'booking@intercontinental-danang.com', 'evil@timestravel.vn.attacker.com']) {
    const extRes = await callOpsPush(
      opsPush,
      founderJwt,
      { action: 'pilot_sandbox_run_case', testCase: 'ctv_created', targetEmail: extEmail, sendTestEmail: true },
      h.env,
      h.fetcher
    );
    assert.equal(extRes.status, 403, `External email ${extEmail} must be blocked 403`);
    const extJson = await extRes.json();
    assert.equal(extJson.error, 'SANDBOX_EXTERNAL_EMAIL_FORBIDDEN');
  }
  assert.equal(h.gmailCalls.length, 0, '0 emails sent for blocked external addresses');
});

test('V61161-03: Full 6-case Pilot Sandbox on activeDataEnv=live, cross-env push, idempotent +1 QR point, 0 Live mutation & 1-click cleanup', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const gmailAdapter = await loadEsm('functions', '_lib', 'opsGmailAdapter.js');
  const opsPush = await loadEsm('functions', 'api', 'ops-push.js');
  const bridge = await loadEsm('functions', '_lib', 'opsCtvNotificationBridge.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  bridge.clearNotifStampCacheForTest();

  const tempEnv = { OPS_OAUTH_MASTER_KEY: 'a'.repeat(64) };
  const encryptedTokens = await gmailAdapter.encryptSecretPayload({ refreshToken: 'mock-refresh' }, tempEnv);

  const h = createSandboxHarness(edgeAuth, {
    'ops_system_config/default': { activeDataEnv: 'live', gmailSendMode: 'live' },
    'ops_mail_credentials/booking@timestravel.vn': {
      companyEmail: 'booking@timestravel.vn',
      mailboxScope: 'shared_desk',
      active: true,
      verified: true,
      encryptedTokens
    },
    'portal_admins/book.timestravel@gmail.com': {
      email: 'book.timestravel@gmail.com',
      uid: 'uid_founder',
      name: 'Chị Linh Founder',
      staffRole: 'super_admin',
      staffId: 'NV001',
      active: true
    },
    'ops_staff_profiles/NV010': {
      staffId: 'NV010',
      uid: 'uid_sales_a',
      email: 'salesa@timestravel.vn',
      fullName: 'Sales A',
      staffRole: 'sales',
      status: 'active'
    },
    'ops_staff_profiles/NV011': {
      staffId: 'NV011',
      uid: 'uid_sales_b',
      email: 'salesb@timestravel.vn',
      fullName: 'Sales B',
      staffRole: 'sales',
      status: 'active'
    },
    // Devices registered while system is LIVE (dataEnv: 'live')
    'ops_push_devices/dev_sales_a_iphone': {
      token: 'fcm_tok_sales_a_iphone_live',
      uid: 'uid_sales_a',
      email: 'salesa@timestravel.vn',
      staffId: 'NV010',
      platform: 'ios',
      dataEnv: 'live',
      active: true
    },
    'ops_push_devices/dev_sales_b_android': {
      token: 'fcm_tok_sales_b_android_live',
      uid: 'uid_sales_b',
      email: 'salesb@timestravel.vn',
      staffId: 'NV011',
      platform: 'android',
      dataEnv: 'live',
      active: true
    },
    // Real LIVE docs that MUST NEVER be modified or deleted!
    'ops_orders/TIMESBK999001': {
      orderCode: 'TIMESBK999001',
      dataEnv: 'live',
      status: 'confirmed',
      totalReceivable: 15000000
    },
    'ops_vouchers_cash/PT0001': {
      voucherNo: 'PT0001',
      voucherType: 'PT',
      dataEnv: 'live',
      orderCode: 'TIMESBK999001',
      amount: 15000000
    },
    'ops_sales_points_ledger/QR_PAID__TIMESBK999001': {
      entryId: 'QR_PAID__TIMESBK999001',
      dataEnv: 'live',
      orderCode: 'TIMESBK999001',
      pointsDelta: 1
    },
    // Even a live doc with a suspicious ID MUST NEVER be deleted by cleanup!
    'ops_notifications/TESTPILOT_LIVE_CANARY': {
      notificationId: 'TESTPILOT_LIVE_CANARY',
      dataEnv: 'live',
      isSandboxTest: true,
      title: 'Live Canary Must Survive'
    }
  });

  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid_founder', email: 'book.timestravel@gmail.com', name: 'Chị Linh Founder' });

  // 0. Check pilot_sandbox_status
  const statusRes = await callOpsPush(opsPush, founderJwt, { action: 'pilot_sandbox_status' }, h.env, h.fetcher);
  assert.equal(statusRes.status, 200);
  const statusJson = await statusRes.json();
  assert.equal(statusJson.ok, true);
  assert.equal(statusJson.webPushConfigured, true);
  assert.equal(statusJson.activeDataEnv, 'live');
  assert.equal(statusJson.sandboxDocCounts.total, 0);
  assert.ok(statusJson.staffDevices.some((s) => s.email === 'book.timestravel@gmail.com'), 'Founder must always be in staffDevices');
  assert.ok(statusJson.staffDevices[0].deviceCount > 0, 'Push-enabled staff must sort first');

  const targetPayload = {
    targetUid: 'uid_sales_a',
    targetEmail: 'salesa@timestravel.vn',
    targetStaffId: 'NV010',
    targetName: 'Sales A',
    amount: 5000000,
    sendTestEmail: true
  };

  // Case 1a: ctv_created (named)
  const c1Res = await callOpsPush(opsPush, founderJwt, { action: 'pilot_sandbox_run_case', testCase: 'ctv_created', ...targetPayload }, h.env, h.fetcher, {}, 1767100001000);
  assert.equal(c1Res.status, 200);
  const c1 = await c1Res.json();
  assert.equal(c1.dataEnv, 'pilot');
  assert.equal(c1.privacyCheck.ok, true);
  assert.equal(c1.emailResult.sent, true);
  assert.ok(c1.emailResult.subject.startsWith('[PILOT] '));
  assert.equal(c1.webPushResult.sentCount, 1);
  assert.equal(h.fcmCalls.at(-1).token, 'fcm_tok_sales_a_iphone_live');
  assert.ok(c1.pushCopy.title.includes('Minh Anh'));

  // Case 1b: ctv_created (unnamedFallback=true)
  const c1uRes = await callOpsPush(opsPush, founderJwt, { action: 'pilot_sandbox_run_case', testCase: 'ctv_created', ...targetPayload, unnamedFallback: true, sendTestEmail: false }, h.env, h.fetcher, {}, 1767100002000);
  assert.equal(c1uRes.status, 200);
  const c1u = await c1uRes.json();
  assert.equal(c1u.pushCopy.title, 'Yêu cầu mới – CTV gửi yêu cầu');
  assert.equal(c1u.emailResult.sent, false);
  assert.equal(c1u.webPushResult.sentCount, 1);

  // Case 2: customer_confirmed
  const c2Res = await callOpsPush(opsPush, founderJwt, { action: 'pilot_sandbox_run_case', testCase: 'customer_confirmed', ...targetPayload }, h.env, h.fetcher, {}, 1767100003000);
  assert.equal(c2Res.status, 200);
  const c2 = await c2Res.json();
  assert.equal(c2.dataEnv, 'pilot');
  assert.equal(c2.shortCode, 'TESTYC02');
  assert.equal(c2.webPushResult.sentCount, 1);
  assert.equal(c2.privacyCheck.ok, true);
  assert.equal(c2.pushCopy.title, 'Khách đã chốt đơn');
  assert.equal(c2.pushCopy.body, 'Nguyễn Minh Anh · KOI Đà Nẵng · 02–04/01');

  // Case 3: customer_replied
  const c3Res = await callOpsPush(opsPush, founderJwt, { action: 'pilot_sandbox_run_case', testCase: 'customer_replied', ...targetPayload }, h.env, h.fetcher, {}, 1767100004000);
  assert.equal(c3Res.status, 200);
  const c3 = await c3Res.json();
  assert.equal(c3.dataEnv, 'pilot');
  assert.equal(c3.orderCode, 'TESTPILOT3826');
  assert.equal(c3.webPushResult.sentCount, 1);
  assert.equal(c3.pushCopy.title, 'Có phản hồi mới');
  assert.equal(c3.pushCopy.body, 'Minh Anh · TESTPILOT3826 · KOI Đà Nẵng');

  // Case 4a: receipt_qr_verified (1st run -> +1 QR point, Push 'Đã thu tiền QR')
  const c4aRes = await callOpsPush(opsPush, founderJwt, { action: 'pilot_sandbox_run_case', testCase: 'receipt_qr_verified', ...targetPayload }, h.env, h.fetcher, {}, 1767100005000);
  assert.equal(c4aRes.status, 200);
  const c4a = await c4aRes.json();
  assert.equal(c4a.dataEnv, 'pilot');
  assert.equal(c4a.voucherType, 'PT');
  assert.ok(c4a.voucherNo.startsWith('PT_TEST_QR_'));
  assert.equal(c4a.qrPointDelta, 1);
  assert.equal(c4a.qrPointIdempotent, false);
  assert.equal(c4a.pushCopy.title, 'Đã thu tiền QR');
  assert.equal(c4a.pushCopy.body, 'TESTPILOT3826 · 5.000.000đ');
  assert.equal(c4a.webPushResult.sentCount, 1);

  // Case 4b: receipt_qr_verified (2nd run on same root order TESTPILOT3826 -> 0 extra QR point!)
  const c4bRes = await callOpsPush(opsPush, founderJwt, { action: 'pilot_sandbox_run_case', testCase: 'receipt_qr_verified', ...targetPayload }, h.env, h.fetcher, {}, 1767100006000);
  assert.equal(c4bRes.status, 200);
  const c4b = await c4bRes.json();
  assert.equal(c4b.qrPointDelta, 0, 'Idempotency QR_PAID__TESTPILOT3826 must cap at max 1 point per root order');
  assert.equal(c4b.qrPointIdempotent, true);

  // Case 5: receipt_bank_reconciled (0 QR point, Push 'Đã thu tiền chuyển khoản')
  const c5Res = await callOpsPush(opsPush, founderJwt, { action: 'pilot_sandbox_run_case', testCase: 'receipt_bank_reconciled', ...targetPayload }, h.env, h.fetcher, {}, 1767100007000);
  assert.equal(c5Res.status, 200);
  const c5 = await c5Res.json();
  assert.equal(c5.dataEnv, 'pilot');
  assert.ok(c5.voucherNo.startsWith('PT_TEST_CK_'));
  assert.equal(c5.qrPointDelta, 0);
  assert.equal(c5.pushCopy.title, 'Đã thu tiền chuyển khoản');
  assert.equal(c5.pushCopy.body, 'TESTPILOT3826 · 5.000.000đ · Đã đối soát');
  assert.equal(c5.webPushResult.sentCount, 1);

  // Case 6: replaced_qr_late_payment (REPLACED -> PTC, 0 auto-PT, 0 Push, 0 QR point, keeps legacyBillId)
  const fcmBeforeC6 = h.fcmCalls.length;
  const c6Res = await callOpsPush(opsPush, founderJwt, { action: 'pilot_sandbox_run_case', testCase: 'replaced_qr_late_payment', ...targetPayload }, h.env, h.fetcher, {}, 1767100008000);
  assert.equal(c6Res.status, 200);
  const c6 = await c6Res.json();
  assert.equal(c6.dataEnv, 'pilot');
  assert.equal(c6.route, 'PTC');
  assert.equal(c6.reasonCode, 'REPLACED_OR_CANCELLED_QR_TO_PTC');
  assert.equal(c6.autoIssuePt, false);
  assert.equal(c6.pushSentCount, 0);
  assert.equal(c6.qrPointDelta, 0);
  assert.ok(c6.voucherNo.startsWith('PTC_TEST_REPLACED_'));
  assert.ok(c6.legacyBillId.startsWith('BILL_OLD_TESTPILOT3826_'));
  assert.equal(h.fcmCalls.length, fcmBeforeC6, 'REPLACED QR -> PTC must fire 0 FCM pushes');

  // Verify 0 pushes leaked to Sales B's live device across all 6 cases!
  assert.equal(
    h.fcmCalls.some((m) => m.token === 'fcm_tok_sales_b_android_live'),
    false,
    'MUST NEVER leak any sandbox push to Sales B'
  );
  // Verify 0 Cc headers on all sandbox emails
  assert.ok(h.gmailCalls.length >= 3);
  for (const gm of h.gmailCalls) {
    const [hdr] = gm.mimeText.split('\r\n\r\n');
    assert.equal(/^cc:/im.test(hdr), false, 'Sandbox emails must have 0 Cc header');
  }
  // Verify Live notif_stamp untouched (only pilot stamp bumped)
  assert.equal(h.store.has('ops_system_config/notif_stamp_live'), false, 'Sandbox MUST NOT touch notif_stamp_live');
  assert.equal(h.store.has('ops_system_config/notif_stamp_pilot'), true);

  // Verify status now reflects sandbox docs created
  const midStatus = await (await callOpsPush(opsPush, founderJwt, { action: 'pilot_sandbox_status' }, h.env, h.fetcher)).json();
  assert.ok(midStatus.sandboxDocCounts.total > 0);
  assert.equal(midStatus.sandboxDocCounts.orders, 1);
  assert.equal(midStatus.sandboxDocCounts.salesPointsLedger, 1);
  assert.equal(midStatus.sandboxDocCounts.vouchers, 4); // 2 QR PT + 1 CK PT + 1 REPLACED PTC

  // 1-Click Cleanup: deletes 100% sandbox pilot docs, touches 0 live docs!
  const cleanRes = await callOpsPush(opsPush, founderJwt, { action: 'pilot_sandbox_cleanup' }, h.env, h.fetcher);
  assert.equal(cleanRes.status, 200);
  const cleanJson = await cleanRes.json();
  assert.equal(cleanJson.ok, true);
  assert.equal(cleanJson.dataEnv, 'pilot');
  assert.equal(cleanJson.deletedByCollection.orders, 1);
  assert.equal(cleanJson.deletedByCollection.vouchers, 4);
  assert.equal(cleanJson.deletedByCollection.salesPointsLedger, 1);
  assert.ok(cleanJson.deletedByCollection.notifications >= 7);
  assert.ok(cleanJson.deletedByCollection.pushDeliveries >= 7);

  // Confirm 0 sandbox docs remain
  const afterStatus = await (await callOpsPush(opsPush, founderJwt, { action: 'pilot_sandbox_status' }, h.env, h.fetcher)).json();
  assert.equal(afterStatus.sandboxDocCounts.total, 0);

  // Confirm ALL real Live docs (including the live canary!) survived 100% intact
  assert.equal(h.store.has('ops_orders/TIMESBK999001'), true);
  assert.equal(h.store.has('ops_vouchers_cash/PT0001'), true);
  assert.equal(h.store.has('ops_sales_points_ledger/QR_PAID__TIMESBK999001'), true);
  assert.equal(h.store.has('ops_notifications/TESTPILOT_LIVE_CANARY'), true, 'Live doc MUST NEVER be deleted by Pilot Sandbox cleanup');
});

test('V61161-04: OpsClient exposes pilotSandboxStatus, pilotSandboxRunCase, pilotSandboxCleanup', async () => {
  const { OpsClient } = await loadEsm('src', 'utils', 'OpsClient.js');
  const calls = [];
  const client = new OpsClient({
    getToken: async () => 'fake-id-token',
    transport: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body || '{}') });
      return new Response(JSON.stringify({ ok: true, echo: true }), { status: 200 });
    }
  });

  await client.pilotSandboxStatus();
  await client.pilotSandboxRunCase({ testCase: 'receipt_qr_verified', targetEmail: 'salesa@timestravel.vn', amount: 3000000 });
  await client.pilotSandboxCleanup();

  assert.equal(calls.length, 3);
  assert.equal(calls[0].url, '/api/ops-push');
  assert.equal(calls[0].body.action, 'pilot_sandbox_status');
  assert.equal(calls[1].body.action, 'pilot_sandbox_run_case');
  assert.equal(calls[1].body.testCase, 'receipt_qr_verified');
  assert.equal(calls[2].body.action, 'pilot_sandbox_cleanup');
});

test('V61161-05: OpsGoLiveSettingsView renders Pilot Sandbox card for Founder (not Sales), executes all 6 cases + cleanup, and stays Zero-Emoji & Zero-CDN', async () => {
  const { renderOpsGoLiveSettingsView } = await loadEsm('src', 'views', 'ops', 'OpsGoLiveSettingsView.js');
  const glSrc = fs.readFileSync(resolveRepo('src/views/ops/OpsGoLiveSettingsView.js'), 'utf8');

  // Zero Unicode Emoji & Zero External CDN hygiene check
  assert.equal(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(glSrc), false, 'OpsGoLiveSettingsView must have 0 Unicode Emoji');
  assert.equal(/https?:\/\/(?:cdn\.|unpkg\.com|jsdelivr\.net|cdnjs\.|fonts\.googleapis\.com)/i.test(glSrc), false, 'OpsGoLiveSettingsView must have 0 external CDN');

  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;

  const ranCases = [];
  let cleanupCalled = 0;
  const mockClient = {
    getGoLiveStatus: async () => ({
      ok: true,
      activeDataEnv: 'live',
      gates: [],
      passedCount: 7,
      totalGates: 7,
      config: { activeDataEnv: 'live' }
    }),
    getBootstrap: async () => ({
      ok: true,
      config: { activeDataEnv: 'live' }
    }),
    pilotSandboxStatus: async () => ({
      ok: true,
      webPushConfigured: true,
      activeDataEnv: 'live',
      staffDevices: [
        {
          uid: 'uid_founder',
          email: 'book.timestravel@gmail.com',
          staffId: 'NV001',
          name: 'Chị Linh Founder',
          deviceCount: 1,
          platforms: ['ios']
        },
        {
          uid: 'uid_sales_no_push',
          email: 'sales02@timestravel.vn',
          staffId: 'NV020',
          name: 'Sales Chưa Bật Push',
          deviceCount: 0,
          platforms: []
        }
      ],
      sandboxDocCounts: { total: ranCases.length }
    }),
    pilotSandboxRunCase: async (payload) => {
      ranCases.push(payload);
      return {
        ok: true,
        testCase: payload.testCase,
        dataEnv: 'pilot',
        target: { email: payload.targetEmail },
        pushCopy: { title: `Tiêu đề ${payload.testCase}`, body: `Nội dung ${payload.testCase}` },
        emailResult: { sent: payload.sendTestEmail, status: payload.sendTestEmail ? 'sent' : 'skipped', to: payload.targetEmail },
        bellResult: { written: true, status: 'written' },
        webPushResult: { sentCount: payload.testCase === 'replaced_qr_late_payment' ? 0 : 1 },
        privacyCheck: { ok: true },
        voucherNo: payload.testCase.startsWith('receipt_') ? 'PT_TEST_1' : (payload.testCase === 'replaced_qr_late_payment' ? 'PTC_TEST_1' : ''),
        voucherType: payload.testCase === 'replaced_qr_late_payment' ? 'PTC' : 'PT',
        qrPointDelta: payload.testCase === 'receipt_qr_verified' ? 1 : 0,
        route: payload.testCase === 'replaced_qr_late_payment' ? 'PTC' : '',
        reasonCode: payload.testCase === 'replaced_qr_late_payment' ? 'REPLACED_OR_CANCELLED_QR_TO_PTC' : '',
        legacyBillId: payload.testCase === 'replaced_qr_late_payment' ? 'BILL_OLD_TESTPILOT3826_1' : ''
      };
    },
    pilotSandboxCleanup: async () => {
      cleanupCalled += 1;
      ranCases.length = 0;
      return { ok: true, dataEnv: 'pilot', totalDeleted: 6, deletedByCollection: {} };
    }
  };

  // 1) Founder sees full Pilot Sandbox Lab card
  const hostFounder = doc.createElement('div');
  const destroyFounder = await renderOpsGoLiveSettingsView(hostFounder, {
    doc,
    actor: { uid: 'uid_founder', email: 'book.timestravel@gmail.com', isSuperAdmin: true, staffRole: 'super_admin' },
    client: mockClient,
    bootstrap: { config: { activeDataEnv: 'live' } },
    onToast: () => {}
  });

  const sbSection = hostFounder.querySelector('[data-section="pilot-sandbox-lab"]');
  assert.ok(sbSection, 'Founder must see pilot-sandbox-lab section');
  assert.ok(sbSection.textContent.includes('0 giao dịch thật'), 'Safety banner must highlight 0 real transactions');
  const selectEl = sbSection.querySelector('[data-field="sandbox-target-staff"]');
  assert.ok(selectEl && selectEl.options.length === 2);
  assert.ok(selectEl.options[0].textContent.includes('1 thiết bị Push'));
  assert.ok(selectEl.options[1].textContent.includes('Chưa bật Push'));

  // Verify all 6 case buttons exist
  for (const c of ['ctv_created', 'customer_confirmed', 'customer_replied', 'receipt_qr_verified', 'receipt_bank_reconciled', 'replaced_qr_late_payment']) {
    assert.ok(sbSection.querySelector(`[data-action="sandbox-run-${c}"]`), `Missing button for ${c}`);
  }

  // Click "Chạy trọn bộ 6 ca TEST"
  const runAllBtn = sbSection.querySelector('[data-action="sandbox-run-all-6"]');
  assert.ok(runAllBtn);
  runAllBtn.click();
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(ranCases.length, 6, 'Run all 6 must execute all 6 sandbox cases');
  const resultRows = hostFounder.querySelectorAll('[data-sandbox-result-row]');
  assert.equal(resultRows.length, 6, 'Evidence table must render all 6 result rows');

  // Click "Dọn sạch dữ liệu TEST Pilot"
  const cleanBtn = hostFounder.querySelector('[data-action="sandbox-cleanup"]');
  assert.ok(cleanBtn);
  cleanBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(cleanupCalled, 1);
  assert.equal(hostFounder.querySelectorAll('[data-sandbox-result-row]').length, 0);
  destroyFounder();

  // 2) Sales MUST NOT see Pilot Sandbox Lab card
  const hostSales = doc.createElement('div');
  const destroySales = await renderOpsGoLiveSettingsView(hostSales, {
    doc,
    actor: { uid: 'uid_sales', email: 'sales02@timestravel.vn', isSuperAdmin: false, staffRole: 'sales' },
    client: mockClient,
    bootstrap: { config: { activeDataEnv: 'live' } },
    onToast: () => {}
  });
  assert.equal(hostSales.querySelector('[data-section="pilot-sandbox-lab"]'), null, 'Sales must NOT see Pilot Sandbox card');
  destroySales();
});
