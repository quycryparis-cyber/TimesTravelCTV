'use strict';

/**
 * Times Travel CTV v6.11.59 — Thẻ 34 Đợt 2/2 — Hạng mục M34.04
 * Thông báo Phiếu thu qua Chuông Web + Web Push 1 lần/phiếu cho đúng Sales phụ trách
 *
 * Covers all 4 receipt sources + negative PTC/PC guards + dedup + Spark quota batch stamp + 0 PII:
 *   1. Tingee QR webhook (Route B PT with STAFF_PROFILES/{staffId} fallback + bumpNotifStamp; Route A PTC = 0).
 *   2. MB VietQR webhook (Route B PT bell+push+stamp + 2x replay dedup; Route A PTC = 0).
 *   3. ops-vouchers.js (create_receipt PT = bell+push+stamp; PTC & PC = 0; approve_pending_receipt = bell+push+stamp).
 *   4. ops-reconcile.js:
 *      (a) import_reconcile_sheet: PASS_IN -> bell+push per PT + EXACTLY 1 bumpNotifStamp at end of batch; FAIL_IN_PTC -> 0.
 *      (b) reconcile_confirm_yellow_cell: IN PT -> bell+push+stamp; surplus PTC & OUT PC -> 0; L1 reopen -> 0 dup.
 *      (c) allocate: IN -> bell+push+stamp with deterministic key ALLOC_<txId>_<orderCode>; 2x call -> 1x only; surplus PTC & OUT -> 0.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl } = require('./_portable.cjs');

const loadEsm = (...parts) => import(repoFileUrl(...parts));

const VALID_VAPID = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';

function makeRsa(kid = 'kid-m3404') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

async function mintJwt(edgeAuth, pem, kid, { uid, email, name = '' }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      name: name || email,
      email_verified: true,
      iat,
      exp: iat + 3600
    },
    pem,
    { kid }
  );
}

function createHarness(edgeAuth, pubJwk, seedDocs = {}) {
  const store = new Map();
  for (const [k, v] of Object.entries(seedDocs)) {
    store.set(k, structuredClone(v));
  }
  const fcmCalls = [];
  const commitWriteLog = [];
  let txSeq = 1;

  function toFsDoc(fullName, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: fullName, fields, updateTime: '2026-12-30T10:00:00.000Z' };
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
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('fcm.googleapis.com/v1/projects/')) {
      const reqBody = JSON.parse(init.body || '{}');
      fcmCalls.push({ url: u, headers: init.headers || {}, body: reqBody });
      return new Response(JSON.stringify({ name: `projects/timestravelctv/messages/m3404_${fcmCalls.length}` }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      return new Response(JSON.stringify({ sheets: [{ properties: { title: 'ĐỐI SOÁT QR TINGEE' } }], updates: { updatedRange: 'A2:O2' } }), { status: 200 });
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
            const rel = relFromName(w.delete);
            store.delete(rel);
            commitWriteLog.push({ op: 'delete', rel });
          } else if (w.update?.name) {
            const rel = relFromName(w.update.name);
            const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
            if (w.updateMask?.fieldPaths?.length && store.has(rel)) {
              const cur = store.get(rel);
              for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
              store.set(rel, cur);
            } else {
              store.set(rel, parsed);
            }
            commitWriteLog.push({ op: 'set', rel });
          }
        }
        return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
      }
      if (u.endsWith(':runQuery')) {
        return new Response(JSON.stringify([]), { status: 200 });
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
            const cur = store.get(rel);
            for (const fp of mask) cur[fp] = parsed[fp];
            store.set(rel, cur);
          } else {
            store.set(rel, parsed);
          }
          commitWriteLog.push({ op: 'patch', rel });
          return new Response(JSON.stringify(toFsDoc(`projects/timestravelctv/databases/(default)/documents/${rel}`, store.get(rel))), { status: 200 });
        }
      }
    }
    throw new Error(`Unexpected fetch in M34.04 mock: ${method} ${u}`);
  }

  return { store, fcmCalls, commitWriteLog, fetcher };
}

function callJsonApi(mod, pathStr, jwt, body, env, fetcher, extraCtx = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  return mod.onRequestPost({
    request: new Request(`https://ctv.timestravel.vn${pathStr}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    }),
    env,
    fetcher,
    ...extraCtx
  });
}

function listBellDocs(store) {
  return [...store.entries()]
    .filter(([k]) => k.startsWith('ops_notifications/'))
    .map(([k, v]) => ({ key: k, ...v }));
}

function assertZeroPii(payloadObj, forbiddenSnippets = []) {
  const str = JSON.stringify(payloadObj || {});
  for (const s of forbiddenSnippets) {
    assert.ok(!str.includes(s), `MUST NOT leak PII/sensitive string "${s}" in push/bell payload`);
  }
}

test('M34.04 Source 1 — Tingee QR webhook: Route B PT resolves owner via STAFF_PROFILES/{staffId} fallback + Bell + Push + bumpNotifStamp; Route A PTC emits 0', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const webhookApi = await loadEsm('functions', 'api', 'tingee-webhook.js');
  const tingeeClient = await loadEsm('functions', '_lib', 'tingeeClient.js');
  const bridge = await loadEsm('functions', '_lib', 'opsCtvNotificationBridge.js');

  const { pem, pubJwk } = makeRsa('kid-m3404-tingee');
  edgeAuth.clearEdgeAuthCachesForTest();
  bridge.clearNotifStampCacheForTest();

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    FCM_WEB_PUSH_VAPID_KEY: VALID_VAPID,
    TINGEE_CLIENT_ID_UAT: 'uat-cid',
    TINGEE_SECRET_UAT: 'uat-secret-m3404'
  };

  // Order has salesEmail NOT matching staffMap (legacy alias) & NO salesUid, only salesStaffId='NV041'
  const harness = createHarness(edgeAuth, pubJwk, {
    'ops_system_config/default': { activeDataEnv: 'pilot', tingeeAutoReceiptLiveEnabled: false },
    'ops_staff_profiles/NV041': {
      staffId: 'NV041',
      fullName: 'Sales Fallback A',
      email: 'sales41@timestravel.vn',
      uid: 'uid_sales_41',
      branch: 'VP Đà Nẵng',
      branchCode: 'VPĐN',
      status: 'active'
    },
    'ops_push_devices/dev_41': {
      tokenHash: 'dev_41',
      token: 'fcm_token_sales_41_m3404_abcdef',
      uid: 'uid_sales_41',
      email: 'sales41@timestravel.vn',
      staffId: 'NV041',
      active: true
    },
    'ops_push_devices/dev_other_99': {
      tokenHash: 'dev_other_99',
      token: 'fcm_token_other_sales_99_xyz',
      uid: 'uid_sales_99',
      email: 'sales99@timestravel.vn',
      staffId: 'NV099',
      active: true
    },
    'ops_orders/TIMESBK340401': {
      orderCode: 'TIMESBK340401',
      rootOrderCode: 'TIMESBK340401',
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: 10000000,
      actualReceived: 0,
      remainingReceivable: 10000000,
      guestRepName: 'Khach Bi Mat Tingee',
      guestPhone: '0901112223',
      salesEmail: 'legacy-unmapped@oldmail.test',
      salesStaffId: 'NV041'
    },
    'ops_qr_webhook_events/TINGEE_INTENT__INT3404': {
      recordType: 'TINGEE_QR_INTENT',
      paymentIntentId: 'INT3404',
      orderCode: 'TIMESBK340401',
      billId: 'BILL_3404_A',
      amount: 4000000,
      dataEnv: 'pilot',
      expiresAt: '2026-12-31T23:59:59.000Z',
      status: 'PENDING_PAYMENT'
    }
  });

  const nowMs = Date.UTC(2026, 11, 30, 10, 0, 0);

  // 1) Route A (PTC — manual transfer with no intent) -> 0 Bell, 0 Push, 0 Stamp
  const ptcBody = JSON.stringify({
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_TINGEE_PTC_01',
    amount: 2000000,
    content: 'CHUYEN KHOAN KHONG QR'
  });
  const ptcHdrs = await tingeeClient.buildTingeeAuthHeaders('uat-cid', 'uat-secret-m3404', ptcBody, nowMs);
  const ptcWaits = [];
  const ptcRes = await webhookApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/tingee-webhook', { method: 'POST', headers: ptcHdrs, body: ptcBody }),
    env,
    fetcher: harness.fetcher,
    nowMs,
    waitUntil: (p) => ptcWaits.push(p)
  });
  await Promise.all(ptcWaits);
  const ptcJson = await ptcRes.json();
  assert.equal(ptcRes.status, 200);
  assert.equal(ptcJson.voucherType, 'PTC');
  assert.equal(listBellDocs(harness.store).length, 0, 'Tingee Route A PTC MUST emit 0 bell');
  assert.equal(harness.fcmCalls.length, 0, 'Tingee Route A PTC MUST emit 0 push');
  assert.equal(harness.store.has('ops_system_config/notif_stamp_pilot'), false, 'Tingee Route A PTC MUST NOT bump notif_stamp');

  // 2) Route B (PT — exact match) -> resolves uid_sales_41 via STAFF_PROFILES/NV041 + Bell + Push + bumpNotifStamp
  const ptBody = JSON.stringify({
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_TINGEE_PT_01',
    amount: 4000000,
    content: 'TIMESBK340401',
    billId: 'BILL_3404_A'
  });
  const ptHdrs = await tingeeClient.buildTingeeAuthHeaders('uat-cid', 'uat-secret-m3404', ptBody, nowMs);
  const ptWaits = [];
  const ptRes = await webhookApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/tingee-webhook', { method: 'POST', headers: ptHdrs, body: ptBody }),
    env,
    fetcher: harness.fetcher,
    nowMs,
    waitUntil: (p) => ptWaits.push(p)
  });
  await Promise.all(ptWaits);
  const ptJson = await ptRes.json();
  assert.equal(ptRes.status, 200);
  assert.equal(ptJson.autoIssuedPt, true);

  const bells = listBellDocs(harness.store);
  assert.equal(bells.length, 1);
  assert.equal(bells[0].targetUid, 'uid_sales_41', 'Bell must target resolved uid_sales_41');
  assert.equal(bells[0].ptNo, ptJson.voucherNo);
  assertZeroPii(bells[0], ['Khach Bi Mat Tingee', '0901112223', '9991995119999']);

  assert.equal(harness.fcmCalls.length, 1);
  assert.equal(harness.fcmCalls[0].body.message.token, 'fcm_token_sales_41_m3404_abcdef');
  assert.equal(harness.fcmCalls[0].body.message.data.title, 'Đã thu tiền QR');
  assert.equal(harness.fcmCalls[0].body.message.data.body, 'TIMESBK340401 · 4.000.000đ');
  assertZeroPii(harness.fcmCalls[0].body, ['Khach Bi Mat Tingee', '0901112223', '9991995119999']);

  const stampDoc = harness.store.get('ops_system_config/notif_stamp_pilot');
  assert.ok(stampDoc && stampDoc.rev > 0, 'Tingee Route B MUST bump notif_stamp_pilot');
  const [uKey41] = await bridge.computeRecipientStampKeys({ uid: 'uid_sales_41' });
  assert.equal(stampDoc.byRecipient[uKey41], stampDoc.rev);
  assert.equal(stampDoc.broadcastRev, 0, 'Must bump only targeted Sales recipient, not broadcast');
});

test('M34.04 Source 2 — MB VietQR webhook: Route B PT emits Bell + Push + bumpNotifStamp (1x dedup, 0 PII); Route A PTC emits 0', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const mbApi = await loadEsm('functions', 'api', 'mb-vietqr-webhook.js');
  const bridge = await loadEsm('functions', '_lib', 'opsCtvNotificationBridge.js');

  const { pem, pubJwk } = makeRsa('kid-m3404-mb');
  edgeAuth.clearEdgeAuthCachesForTest();
  bridge.clearNotifStampCacheForTest();

  const mbSecret = 'mb-secret-m3404-test';
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    FCM_WEB_PUSH_VAPID_KEY: VALID_VAPID,
    MB_PAYGATE_WEBHOOK_SECRET: mbSecret
  };

  const harness = createHarness(edgeAuth, pubJwk, {
    'ops_system_config/default': { activeDataEnv: 'pilot', mbAutoReceiptLiveEnabled: false },
    'ops_push_devices/dev_mb_a': {
      tokenHash: 'dev_mb_a',
      token: 'fcm_mb_sales_a_token_123456',
      uid: 'uid_mb_sales_a',
      email: 'mbsalesa@timestravel.vn',
      staffId: 'NV051',
      active: true
    },
    'ops_push_devices/dev_mb_b': {
      tokenHash: 'dev_mb_b',
      token: 'fcm_mb_sales_b_token_999999',
      uid: 'uid_mb_sales_b',
      email: 'mbsalesb@timestravel.vn',
      staffId: 'NV052',
      active: true
    },
    'ops_orders/TIMESBK340402': {
      orderCode: 'TIMESBK340402',
      rootOrderCode: 'TIMESBK340402',
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: 5000000,
      actualReceived: 0,
      remainingReceivable: 5000000,
      guestRepName: 'Khach MB Bi Mat',
      guestPhone: '0912345678',
      salesUid: 'uid_mb_sales_a',
      salesEmail: 'mbsalesa@timestravel.vn',
      salesStaffId: 'NV051'
    }
  });

  const nowMs = Date.UTC(2026, 11, 30, 11, 0, 0);
  const tsSec = String(Math.floor(nowMs / 1000));

  async function fireMb(payload) {
    const raw = JSON.stringify(payload);
    const sig = await mbApi.computeMbWebhookHmacHex(raw, tsSec, mbSecret);
    const waits = [];
    const res = await mbApi.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/mb-vietqr-webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-MB-Timestamp': tsSec,
          'X-MB-Signature': sig
        },
        body: raw
      }),
      env,
      fetcher: harness.fetcher,
      nowMs,
      waitUntil: (p) => waits.push(p)
    });
    await Promise.all(waits);
    return { status: res.status, json: await res.json() };
  }

  // 1) Route A (PTC — manual transfer without dynamic QR) -> 0 Bell, 0 Push, 0 Stamp
  const ptcRes = await fireMb({
    dataEnv: 'pilot',
    bankAccount: '9991995119999',
    bankRef: 'MB_MANUAL_PTC_01',
    amount: 2000000,
    memo: 'TIMESBK340402 CHUYEN TAY',
    isVerifiedDynamicQr: false
  });
  assert.equal(ptcRes.status, 200);
  assert.equal(ptcRes.json.voucherType, 'PTC');
  assert.equal(listBellDocs(harness.store).length, 0, 'MB Route A PTC MUST emit 0 bell');
  assert.equal(harness.fcmCalls.length, 0, 'MB Route A PTC MUST emit 0 push');
  assert.equal(harness.store.has('ops_system_config/notif_stamp_pilot'), false);

  // 2) Route B (PT — exact dynamic QR full payment) -> Bell + Push + Stamp (0 PII)
  const ptPayload = {
    dataEnv: 'pilot',
    bankAccount: '9991995119999',
    bankRef: 'MB_QR_PT_01',
    qrRef: 'QR_MB_340402',
    amount: 5000000,
    memo: 'TIMESBK340402',
    isVerifiedDynamicQr: true
  };
  const ptRes = await fireMb(ptPayload);
  assert.equal(ptRes.status, 200);
  assert.equal(ptRes.json.autoIssuedPt, true);

  assert.equal(listBellDocs(harness.store).length, 1);
  assert.equal(listBellDocs(harness.store)[0].targetUid, 'uid_mb_sales_a');
  assert.equal(listBellDocs(harness.store)[0].ptNo, ptRes.json.voucherNo);
  assert.equal(harness.fcmCalls.length, 1);
  assert.equal(harness.fcmCalls[0].body.message.token, 'fcm_mb_sales_a_token_123456');
  assert.equal(harness.fcmCalls[0].body.message.data.title, 'Đã thu tiền QR');
  assert.equal(harness.fcmCalls[0].body.message.data.body, 'TIMESBK340402 · 5.000.000đ');
  assertZeroPii(harness.fcmCalls[0].body, ['Khach MB Bi Mat', '0912345678', '9991995119999']);

  const stampDoc = harness.store.get('ops_system_config/notif_stamp_pilot');
  assert.ok(stampDoc && stampDoc.rev > 0);
  const [uKeyMbA] = await bridge.computeRecipientStampKeys({ uid: 'uid_mb_sales_a' });
  assert.equal(stampDoc.byRecipient[uKeyMbA], stampDoc.rev);

  // 3) Replay identical MB webhook 2nd time -> 0 duplicate Bell, 0 duplicate Push
  const replay = await fireMb(ptPayload);
  assert.equal(replay.status, 200);
  assert.equal(replay.json.idempotent, true);
  assert.equal(listBellDocs(harness.store).length, 1);
  assert.equal(harness.fcmCalls.length, 1);
});

test('M34.04 Source 3 — ops-vouchers.js: create_receipt PT emits Bell+Push+Stamp; PTC & PC emit 0; approve_pending_receipt emits Bell+Push+Stamp', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersApi = await loadEsm('functions', 'api', 'ops-vouchers.js');
  const bridge = await loadEsm('functions', '_lib', 'opsCtvNotificationBridge.js');

  const { pem, pubJwk, kid } = makeRsa('kid-m3404-vch');
  edgeAuth.clearEdgeAuthCachesForTest();
  bridge.clearNotifStampCacheForTest();

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    FCM_WEB_PUSH_VAPID_KEY: VALID_VAPID
  };

  const harness = createHarness(edgeAuth, pubJwk, {
    'ops_system_config/default': { activeDataEnv: 'pilot' },
    'portal_admins/dieuhanh.timestravel@gmail.com': {
      email: 'dieuhanh.timestravel@gmail.com',
      name: 'Nguyễn Thị Lan Anh',
      staffRole: 'accountant',
      staffId: 'NV005',
      active: true,
      canAccessOps: true
    },
    'ops_push_devices/dev_vch_sales': {
      tokenHash: 'dev_vch_sales',
      token: 'fcm_vch_sales_token_abc123',
      uid: 'uid_vch_sales',
      email: 'salesvch@timestravel.vn',
      staffId: 'NV061',
      active: true
    },
    'ops_push_devices/dev_vch_other': {
      tokenHash: 'dev_vch_other',
      token: 'fcm_vch_other_token_xyz999',
      uid: 'uid_vch_other',
      email: 'other@timestravel.vn',
      staffId: 'NV062',
      active: true
    },
    'ops_orders/TIMESBK340403': {
      orderCode: 'TIMESBK340403',
      rootOrderCode: 'TIMESBK340403',
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: 9000000,
      totalNetCost: 7000000,
      actualReceived: 0,
      remainingReceivable: 9000000,
      actualPaid: 0,
      guestRepName: 'Khach Voucher Bi Mat',
      guestPhone: '0933344455',
      salesUid: 'uid_vch_sales',
      salesEmail: 'salesvch@timestravel.vn',
      salesStaffId: 'NV061'
    }
  });

  const lanAnhJwt = await mintJwt(edgeAuth, pem, kid, {
    uid: 'uid_nv005',
    email: 'dieuhanh.timestravel@gmail.com',
    name: 'Nguyễn Thị Lan Anh'
  });

  // 1) Create PTC (pending receipt) -> 0 Bell, 0 Push, 0 Stamp
  const wPtc = [];
  const resPtc = await callJsonApi(vouchersApi, '/api/ops-vouchers', lanAnhJwt, {
    action: 'create',
    voucher: {
      voucherType: 'PTC',
      orderCode: 'TIMESBK340403',
      amount: 2000000,
      accountGroup: 'COMPANY_BANK',
      voucherDate: '2026-12-30',
      reason: 'Tien vao cho doi soat'
    },
    clientRequestId: 'req_m3404_ptc_01'
  }, env, harness.fetcher, { waitUntil: (p) => wPtc.push(p) });
  await Promise.all(wPtc);
  const ptcJson = await resPtc.json();
  assert.equal(resPtc.status, 200);
  assert.equal(ptcJson.voucher.voucherType, 'PTC');
  assert.equal(listBellDocs(harness.store).length, 0, 'Create PTC MUST emit 0 bell');
  assert.equal(harness.fcmCalls.length, 0, 'Create PTC MUST emit 0 push');
  assert.equal(harness.store.has('ops_system_config/notif_stamp_pilot'), false);

  // 2) Create PC (payment voucher) -> 0 Bell, 0 Push, 0 Stamp
  const wPc = [];
  const resPc = await callJsonApi(vouchersApi, '/api/ops-vouchers', lanAnhJwt, {
    action: 'create',
    voucher: {
      voucherType: 'PC',
      orderCode: 'TIMESBK340403',
      amount: 1000000,
      accountGroup: 'COMPANY_BANK',
      voucherDate: '2026-12-30',
      reason: 'Chi coc NCC'
    },
    clientRequestId: 'req_m3404_pc_01'
  }, env, harness.fetcher, { waitUntil: (p) => wPc.push(p) });
  await Promise.all(wPc);
  assert.equal(resPc.status, 200);
  assert.equal(listBellDocs(harness.store).length, 0, 'Create PC MUST emit 0 bell');
  assert.equal(harness.fcmCalls.length, 0, 'Create PC MUST emit 0 push');
  assert.equal(harness.store.has('ops_system_config/notif_stamp_pilot'), false);

  // 3) Create real PT (create_receipt) on order -> 1 Bell + 1 Push + bumpNotifStamp (0 PII)
  const wPt = [];
  const resPt = await callJsonApi(vouchersApi, '/api/ops-vouchers', lanAnhJwt, {
    action: 'create_receipt',
    voucher: {
      voucherType: 'PT',
      orderCode: 'TIMESBK340403',
      amount: 3000000,
      accountGroup: 'COMPANY_BANK',
      voucherDate: '2026-12-30',
      reason: 'Thu dot 1 khach chuyen khoan',
      confirmIndependentInstallment: true,
      independentInstallmentReason: 'Dot thu doc lap voi PTC cho'
    },
    clientRequestId: 'req_m3404_pt_01'
  }, env, harness.fetcher, { waitUntil: (p) => wPt.push(p) });
  await Promise.all(wPt);
  const ptJson = await resPt.json();
  assert.equal(resPt.status, 200);
  assert.equal(ptJson.voucher.voucherType, 'PT');
  assert.equal(listBellDocs(harness.store).length, 1, 'Create real PT MUST emit 1 bell');
  assert.equal(listBellDocs(harness.store)[0].targetUid, 'uid_vch_sales');
  assert.equal(harness.fcmCalls.length, 1, 'Create real PT MUST emit 1 push');
  assert.equal(harness.fcmCalls[0].body.message.token, 'fcm_vch_sales_token_abc123');
  assert.equal(harness.fcmCalls[0].body.message.data.title, 'Đã thu tiền chuyển khoản');
  assert.equal(harness.fcmCalls[0].body.message.data.body, 'TIMESBK340403 · 3.000.000đ · Đã đối soát');
  assertZeroPii(harness.fcmCalls[0].body, ['Khach Voucher Bi Mat', '0933344455']);

  const stampAfterCreate = harness.store.get('ops_system_config/notif_stamp_pilot');
  assert.ok(stampAfterCreate && stampAfterCreate.rev > 0, 'Create real PT MUST bump notif_stamp');
  const revAfterCreate = stampAfterCreate.rev;

  // 4) Approve PTC -> PT -> 2nd Bell + 2nd Push + bumpNotifStamp rev advances
  const wApp = [];
  const resApp = await callJsonApi(vouchersApi, '/api/ops-vouchers', lanAnhJwt, {
    action: 'approve_pending_receipt',
    ptcVoucherNo: ptcJson.voucherNo,
    orderCode: 'TIMESBK340403',
    bankTxRef: 'FT_APP_3404',
    txDate: '2026-12-30',
    clientRequestId: 'req_m3404_approve_01'
  }, env, harness.fetcher, { waitUntil: (p) => wApp.push(p) });
  await Promise.all(wApp);
  const appJson = await resApp.json();
  assert.equal(resApp.status, 200);
  assert.equal(appJson.holdPending, false);
  assert.equal(listBellDocs(harness.store).length, 2, 'approve_pending_receipt MUST emit bell');
  assert.equal(harness.fcmCalls.length, 2, 'approve_pending_receipt MUST emit push');
  assert.equal(harness.fcmCalls[1].body.message.token, 'fcm_vch_sales_token_abc123');
  const stampAfterApprove = harness.store.get('ops_system_config/notif_stamp_pilot');
  assert.ok(stampAfterApprove.rev > revAfterCreate, 'approve_pending_receipt MUST bump notif_stamp');
});

test('M34.04 Source 4a — ops-reconcile import_reconcile_sheet: PASS_IN emits Bell+Push & SINGLE batch bumpNotifStamp; FAIL_IN_PTC emits 0', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileApi = await loadEsm('functions', 'api', 'ops-reconcile.js');
  const bridge = await loadEsm('functions', '_lib', 'opsCtvNotificationBridge.js');

  const { pem, pubJwk, kid } = makeRsa('kid-m3404-rec-imp');
  edgeAuth.clearEdgeAuthCachesForTest();
  bridge.clearNotifStampCacheForTest();

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    FCM_WEB_PUSH_VAPID_KEY: VALID_VAPID
  };

  const harness = createHarness(edgeAuth, pubJwk, {
    'ops_system_config/default': { activeDataEnv: 'pilot' },
    'portal_admins/dieuhanh.timestravel@gmail.com': {
      email: 'dieuhanh.timestravel@gmail.com',
      name: 'Nguyễn Thị Lan Anh',
      staffRole: 'accountant',
      staffId: 'NV005',
      active: true,
      canAccessOps: true
    },
    'ops_push_devices/dev_rec_a': {
      tokenHash: 'dev_rec_a',
      token: 'fcm_rec_sales_a_token',
      uid: 'uid_rec_a',
      email: 'reca@timestravel.vn',
      staffId: 'NV071',
      active: true
    },
    'ops_push_devices/dev_rec_b': {
      tokenHash: 'dev_rec_b',
      token: 'fcm_rec_sales_b_token',
      uid: 'uid_rec_b',
      email: 'recb@timestravel.vn',
      staffId: 'NV072',
      active: true
    },
    'ops_push_devices/dev_rec_c': {
      tokenHash: 'dev_rec_c',
      token: 'fcm_rec_sales_c_token',
      uid: 'uid_rec_c',
      email: 'recc@timestravel.vn',
      staffId: 'NV073',
      active: true
    },
    'ops_orders/TIMESBK340411': {
      orderCode: 'TIMESBK340411',
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: 4000000,
      actualReceived: 0,
      remainingReceivable: 4000000,
      guestRepName: 'Khach Import A Bi Mat',
      guestPhone: '0944411122',
      salesUid: 'uid_rec_a',
      salesEmail: 'reca@timestravel.vn',
      salesStaffId: 'NV071'
    },
    'ops_orders/TIMESBK340412': {
      orderCode: 'TIMESBK340412',
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: 6000000,
      actualReceived: 0,
      remainingReceivable: 6000000,
      guestRepName: 'Khach Import B Bi Mat',
      guestPhone: '0944433344',
      salesUid: 'uid_rec_b',
      salesEmail: 'recb@timestravel.vn',
      salesStaffId: 'NV072'
    },
    'ops_orders/TIMESBK340413': {
      orderCode: 'TIMESBK340413',
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: 1000000,
      actualReceived: 0,
      remainingReceivable: 1000000,
      salesUid: 'uid_rec_c',
      salesEmail: 'recc@timestravel.vn',
      salesStaffId: 'NV073'
    }
  });

  const lanAnhJwt = await mintJwt(edgeAuth, pem, kid, {
    uid: 'uid_nv005',
    email: 'dieuhanh.timestravel@gmail.com',
    name: 'Nguyễn Thị Lan Anh'
  });

  const waits = [];
  const res = await callJsonApi(reconcileApi, '/api/ops-reconcile', lanAnhJwt, {
    action: 'import_reconcile_sheet',
    dataEnv: 'pilot',
    sourceType: 've_mb',
    rows: [
      {
        direction: 'IN',
        amount: 4000000,
        txDate: '2026-12-30',
        bankAccount: '9991995119999',
        accountGroup: 'COMPANY_BANK',
        bankTxRef: 'IMP_PASS_A_01',
        orderCode: 'TIMESBK340411',
        description: 'Khach CK TIMESBK340411'
      },
      {
        direction: 'IN',
        amount: 2500000,
        txDate: '2026-12-30',
        bankAccount: '9991995119999',
        accountGroup: 'COMPANY_BANK',
        bankTxRef: 'IMP_PASS_B_02',
        orderCode: 'TIMESBK340412',
        description: 'Khach CK TIMESBK340412'
      },
      {
        // Overpayment > 1.000.000đ -> FAIL_IN_PTC -> MUST emit 0 bell / 0 push!
        direction: 'IN',
        amount: 9500000,
        txDate: '2026-12-30',
        bankAccount: '9991995119999',
        accountGroup: 'COMPANY_BANK',
        bankTxRef: 'IMP_FAIL_C_03',
        orderCode: 'TIMESBK340413',
        description: 'Khach CK du tien TIMESBK340413'
      }
    ]
  }, env, harness.fetcher, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);

  const json = await res.json();
  assert.equal(res.status, 200);
  assert.equal(json.createdPtCount, 2);
  assert.equal(json.createdPtcCount, 1);

  const bells = listBellDocs(harness.store);
  assert.equal(bells.length, 2, 'Only 2 PASS_IN PT rows emit bells (FAIL_IN_PTC emits 0)');
  const bellTargets = new Set(bells.map((b) => b.targetUid));
  assert.deepEqual(bellTargets, new Set(['uid_rec_a', 'uid_rec_b']));
  assert.ok(!bellTargets.has('uid_rec_c'), 'FAIL_IN_PTC owner MUST NOT receive bell');

  assert.equal(harness.fcmCalls.length, 2, 'Only 2 PASS_IN PT rows emit Web Push');
  const pushTokens = new Set(harness.fcmCalls.map((c) => c.body.message.token));
  assert.deepEqual(pushTokens, new Set(['fcm_rec_sales_a_token', 'fcm_rec_sales_b_token']));
  assertZeroPii(harness.fcmCalls, ['Khach Import A Bi Mat', '0944411122', 'Khach Import B Bi Mat', '0944433344']);

  // Verify Spark quota protection: bumpNotifStamp wrote ops_system_config/notif_stamp_pilot EXACTLY 1 TIME for the whole batch!
  const stampWrites = harness.commitWriteLog.filter((w) => w.rel === 'ops_system_config/notif_stamp_pilot');
  assert.equal(stampWrites.length, 1, 'import_reconcile_sheet MUST call bumpNotifStamp EXACTLY ONCE at end of batch');
  const stampDoc = harness.store.get('ops_system_config/notif_stamp_pilot');
  const [uKeyA] = await bridge.computeRecipientStampKeys({ uid: 'uid_rec_a' });
  const [uKeyB] = await bridge.computeRecipientStampKeys({ uid: 'uid_rec_b' });
  const [uKeyC] = await bridge.computeRecipientStampKeys({ uid: 'uid_rec_c' });
  assert.equal(stampDoc.byRecipient[uKeyA], stampDoc.rev);
  assert.equal(stampDoc.byRecipient[uKeyB], stampDoc.rev);
  assert.equal(stampDoc.byRecipient[uKeyC], undefined, 'FAIL_IN_PTC owner must NOT be stamped');
});

test('M34.04 Source 4b — ops-reconcile reconcile_confirm_yellow_cell: IN PT emits Bell+Push+Stamp (surplus PTC = 0, L1 reopen = 0 dup); OUT PC = 0', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileApi = await loadEsm('functions', 'api', 'ops-reconcile.js');
  const bridge = await loadEsm('functions', '_lib', 'opsCtvNotificationBridge.js');

  const { pem, pubJwk, kid } = makeRsa('kid-m3404-yellow');
  edgeAuth.clearEdgeAuthCachesForTest();
  bridge.clearNotifStampCacheForTest();

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    FCM_WEB_PUSH_VAPID_KEY: VALID_VAPID
  };

  const harness = createHarness(edgeAuth, pubJwk, {
    'ops_system_config/default': { activeDataEnv: 'pilot' },
    'portal_admins/dieuhanh.timestravel@gmail.com': {
      email: 'dieuhanh.timestravel@gmail.com',
      name: 'Nguyễn Thị Lan Anh',
      staffRole: 'accountant',
      staffId: 'NV005',
      active: true,
      canAccessOps: true
    },
    'ops_push_devices/dev_yel_a': {
      tokenHash: 'dev_yel_a',
      token: 'fcm_yellow_sales_a_token',
      uid: 'uid_yel_a',
      email: 'yela@timestravel.vn',
      staffId: 'NV081',
      active: true
    },
    'ops_orders/TIMESBK340421': {
      orderCode: 'TIMESBK340421',
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: 3000000,
      totalNetCost: 2200000,
      actualReceived: 0,
      remainingReceivable: 3000000,
      actualPaid: 0,
      guestRepName: 'Khach O Vang Bi Mat',
      guestPhone: '0955566677',
      salesUid: 'uid_yel_a',
      salesEmail: 'yela@timestravel.vn',
      salesStaffId: 'NV081'
    }
  });

  const lanAnhJwt = await mintJwt(edgeAuth, pem, kid, {
    uid: 'uid_nv005',
    email: 'dieuhanh.timestravel@gmail.com',
    name: 'Nguyễn Thị Lan Anh'
  });

  // 1) Direction IN with partial surplus (3.5tr for 3tr order -> 1 PT 3tr + 1 surplus PTC 500k)
  const wIn = [];
  const resIn = await callJsonApi(reconcileApi, '/api/ops-reconcile', lanAnhJwt, {
    action: 'reconcile_confirm_yellow_cell',
    dataEnv: 'pilot',
    direction: 'IN',
    sourceColumn: 'L',
    yellowCellValue: 'TIMESBK340421:3000000',
    allowPartialSurplus: true,
    bankAccountKey: '9991995119999',
    accountGroup: 'COMPANY_BANK',
    txRefNormalized: 'YEL_IN_3404_01',
    txDateIso: '2026-12-30',
    amountVnd: 3500000,
    description: 'Khach chuyen du 500k'
  }, env, harness.fetcher, { waitUntil: (p) => wIn.push(p) });
  await Promise.all(wIn);
  const inJson = await resIn.json();
  assert.equal(resIn.status, 200);
  assert.equal(inJson.isPartialSurplus, true);
  assert.ok(inJson.surplusPendingVoucher && inJson.surplusPendingVoucher.voucherType === 'PTC');

  assert.equal(listBellDocs(harness.store).length, 1, 'Only the PT emits 1 bell (surplus PTC emits 0)');
  assert.equal(listBellDocs(harness.store)[0].targetUid, 'uid_yel_a');
  assert.equal(harness.fcmCalls.length, 1, 'Only the PT emits 1 push (surplus PTC emits 0)');
  assert.equal(harness.fcmCalls[0].body.message.token, 'fcm_yellow_sales_a_token');
  assert.equal(harness.fcmCalls[0].body.message.data.title, 'Đã thu tiền chuyển khoản');
  assert.equal(harness.fcmCalls[0].body.message.data.body, 'TIMESBK340421 · 3.000.000đ · Đã đối soát');
  assertZeroPii(harness.fcmCalls[0].body, ['Khach O Vang Bi Mat', '0955566677']);
  assert.ok(harness.store.get('ops_system_config/notif_stamp_pilot')?.rev > 0);

  // 2) Repeat same yellow cell confirm (L1 reopen) -> 0 duplicate bell, 0 duplicate push
  const wReopen = [];
  const resReopen = await callJsonApi(reconcileApi, '/api/ops-reconcile', lanAnhJwt, {
    action: 'reconcile_confirm_yellow_cell',
    dataEnv: 'pilot',
    direction: 'IN',
    sourceColumn: 'L',
    yellowCellValue: 'TIMESBK340421:3000000',
    allowPartialSurplus: true,
    bankAccountKey: '9991995119999',
    accountGroup: 'COMPANY_BANK',
    txRefNormalized: 'YEL_IN_3404_01',
    txDateIso: '2026-12-30',
    amountVnd: 3500000,
    description: 'Khach chuyen du 500k'
  }, env, harness.fetcher, { waitUntil: (p) => wReopen.push(p) });
  await Promise.all(wReopen);
  const reopenJson = await resReopen.json();
  assert.equal(resReopen.status, 200);
  assert.equal(reopenJson.reopenedExisting, true);
  assert.equal(listBellDocs(harness.store).length, 1);
  assert.equal(harness.fcmCalls.length, 1);

  // 3) Direction OUT (PC) -> 0 Bell, 0 Push
  const wOut = [];
  const resOut = await callJsonApi(reconcileApi, '/api/ops-reconcile', lanAnhJwt, {
    action: 'reconcile_confirm_yellow_cell',
    dataEnv: 'pilot',
    direction: 'OUT',
    sourceColumn: 'L',
    yellowCellValue: 'TIMESBK340421',
    bankAccountKey: '9991995119999',
    accountGroup: 'COMPANY_BANK',
    txRefNormalized: 'YEL_OUT_3404_02',
    txDateIso: '2026-12-30',
    amountVnd: 2000000,
    description: 'Chi NCC TIMESBK340421'
  }, env, harness.fetcher, { waitUntil: (p) => wOut.push(p) });
  await Promise.all(wOut);
  assert.equal(resOut.status, 200);
  assert.equal(listBellDocs(harness.store).length, 1, 'OUT yellow cell PC MUST emit 0 bell');
  assert.equal(harness.fcmCalls.length, 1, 'OUT yellow cell PC MUST emit 0 push');
});

test('M34.04 Source 4c — ops-reconcile allocate: IN emits Bell+Push+Stamp with deterministic key ALLOC_<txId>_<orderCode> (2x call -> 1x only); surplus PTC & OUT = 0', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileApi = await loadEsm('functions', 'api', 'ops-reconcile.js');
  const bridge = await loadEsm('functions', '_lib', 'opsCtvNotificationBridge.js');

  const { pem, pubJwk, kid } = makeRsa('kid-m3404-alloc');
  edgeAuth.clearEdgeAuthCachesForTest();
  bridge.clearNotifStampCacheForTest();

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    FCM_WEB_PUSH_VAPID_KEY: VALID_VAPID
  };

  const harness = createHarness(edgeAuth, pubJwk, {
    'ops_system_config/default': { activeDataEnv: 'pilot' },
    'portal_admins/dieuhanh.timestravel@gmail.com': {
      email: 'dieuhanh.timestravel@gmail.com',
      name: 'Nguyễn Thị Lan Anh',
      staffRole: 'accountant',
      staffId: 'NV005',
      active: true,
      canAccessOps: true
    },
    'ops_push_devices/dev_alloc_a': {
      tokenHash: 'dev_alloc_a',
      token: 'fcm_alloc_sales_a_token',
      uid: 'uid_alloc_a',
      email: 'alloca@timestravel.vn',
      staffId: 'NV088',
      active: true
    },
    'ops_orders/TIMESBK340431': {
      orderCode: 'TIMESBK340431',
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: 5000000,
      totalNetCost: 3500000,
      actualReceived: 0,
      remainingReceivable: 5000000,
      actualPaid: 0,
      guestRepName: 'Khach Phan Bo Bi Mat',
      guestPhone: '0966677788',
      salesUid: 'uid_alloc_a',
      salesEmail: 'alloca@timestravel.vn',
      salesStaffId: 'NV088'
    },
    'ops_bank_transactions/GD3404': {
      txId: 'GD3404',
      canonicalTxCode: 'GD3404',
      dataEnv: 'pilot',
      direction: 'IN',
      amount: 3500000,
      allocatedAmount: 0,
      remainingAmount: 3500000,
      status: 'unallocated',
      accountGroup: 'COMPANY_BANK',
      bankAccount: '9991995119999',
      txRef: 'BANK_ALLOC_IN_01',
      txDate: '2026-12-30'
    },
    'ops_bank_transactions/GD3405_OUT': {
      txId: 'GD3405_OUT',
      canonicalTxCode: 'GD3405_OUT',
      dataEnv: 'pilot',
      direction: 'OUT',
      amount: 2000000,
      allocatedAmount: 0,
      remainingAmount: 2000000,
      status: 'unallocated',
      accountGroup: 'COMPANY_BANK',
      bankAccount: '9991995119999',
      txRef: 'BANK_ALLOC_OUT_02',
      txDate: '2026-12-30'
    }
  });

  const lanAnhJwt = await mintJwt(edgeAuth, pem, kid, {
    uid: 'uid_nv005',
    email: 'dieuhanh.timestravel@gmail.com',
    name: 'Nguyễn Thị Lan Anh'
  });

  // 1) Allocate IN with partial surplus (3tr allocated + 500k surplus PTC)
  const w1 = [];
  const res1 = await callJsonApi(reconcileApi, '/api/ops-reconcile', lanAnhJwt, {
    action: 'allocate',
    txId: 'GD3404',
    allowPartialSurplus: true,
    allocations: [{ orderCode: 'TIMESBK340431', amount: 3000000 }]
  }, env, harness.fetcher, { waitUntil: (p) => w1.push(p) });
  await Promise.all(w1);
  const j1 = await res1.json();
  assert.equal(res1.status, 200);
  assert.ok(j1.surplusPendingVoucher && j1.surplusPendingVoucher.voucherType === 'PTC');

  const expectedDedupId = 'PUSH_TINGEE__ALLOC_GD3404_TIMESBK340431__uid_alloc_a';
  const bells1 = listBellDocs(harness.store);
  assert.equal(bells1.length, 1, 'Allocate IN emits 1 bell (surplus PTC emits 0)');
  assert.equal(bells1[0].notificationId, expectedDedupId, 'Must use deterministic key ALLOC_<txId>_<orderCode>');
  assert.equal(bells1[0].ptNo, 'ALLOC_GD3404_TIMESBK340431');
  assert.equal(harness.fcmCalls.length, 1);
  assert.equal(harness.fcmCalls[0].body.message.token, 'fcm_alloc_sales_a_token');
  assert.equal(harness.fcmCalls[0].body.message.data.deliveryId, expectedDedupId);
  assertZeroPii(harness.fcmCalls[0].body, ['Khach Phan Bo Bi Mat', '0966677788']);
  assert.ok(harness.store.get('ops_system_config/notif_stamp_pilot')?.rev > 0);

  // 2) Call allocate a 2nd time on same (GD3404, TIMESBK340431) via rebind/retry -> STILL ONLY 1 Bell & 1 Push!
  const w2 = [];
  const res2 = await callJsonApi(reconcileApi, '/api/ops-reconcile', lanAnhJwt, {
    action: 'allocate',
    txId: 'GD3404',
    rebindExistingAllocations: true,
    allocations: [{ orderCode: 'TIMESBK340431', amount: 3000000 }]
  }, env, harness.fetcher, { waitUntil: (p) => w2.push(p) });
  await Promise.all(w2);
  assert.equal(res2.status, 200);
  assert.equal(listBellDocs(harness.store).length, 1, 'Duplicate allocate 2x MUST keep exactly 1 bell');
  assert.equal(harness.fcmCalls.length, 1, 'Duplicate allocate 2x MUST send push ONLY ONCE');

  // 3) Allocate OUT (supplier payment) -> 0 Bell, 0 Push
  const wOut = [];
  const resOut = await callJsonApi(reconcileApi, '/api/ops-reconcile', lanAnhJwt, {
    action: 'allocate',
    txId: 'GD3405_OUT',
    allocations: [{ orderCode: 'TIMESBK340431', amount: 2000000 }]
  }, env, harness.fetcher, { waitUntil: (p) => wOut.push(p) });
  await Promise.all(wOut);
  assert.equal(resOut.status, 200);
  assert.equal(listBellDocs(harness.store).length, 1, 'Allocate OUT MUST emit 0 bell');
  assert.equal(harness.fcmCalls.length, 1, 'Allocate OUT MUST emit 0 push');
});
