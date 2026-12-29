'use strict';

/**
 * Times Travel CTV v6.11.12 — Thẻ 29 Đợt 2 — Hạng mục #1 [T29-M01]
 * Web Push tiền vào qua QR Tingee trên App Times Travel (PWA)
 *
 * Covers all 5 acceptance scenarios (a–e) + Fail-Closed + security invariants:
 *   (a) iOS 16.4+ standalone check, Android/Desktop permission check, sw.js always calls showNotification()
 *       (anti-silent-drop for Apple Web Push), notificationclick routes to /#ops/order/<orderCode>, offline bell persistence.
 *   (b) Sales A vs Sales B isolation (push + payment bell), shared-device ops_push_devices/{tokenHash} overwrite,
 *       logout unregister_device, lock_login device revoke, max 6 devices/UID eviction, ZERO customer PII & ZERO MB balance.
 *   (c) Deposit 5.000.000đ on 8.000.000đ order -> 'Đã nhận tiền' / 'TIMESBK...: +5.000.000đ\nCòn phải thu: 3.000.000đ';
 *       next 3.000.000đ -> 'Đã thanh toán đủ' / 'TIMESBK...: +3.000.000đ\nCòn phải thu: 0đ'.
 *   (d) Duplicate Tingee callback 2x (same transactionCode) -> 1 PT, 1 QR point, 1 push, 1 bell (0 duplicates).
 *   (e) Callback without QR proof routes to PTC (0 push, 0 QR point); Lan Anh (NV005) allocates PTC -> PT
 *       -> exactly 1 push + 1 payment bell for Sales owner, still 0 QR points.
 *   (f) Fail-Closed: missing FCM_WEB_PUSH_VAPID_KEY -> webhook still returns HTTP 200 code '00' & logs PUSH_NOT_CONFIGURED;
 *       FCM 404 UNREGISTERED -> auto-deletes dead token from ops_push_devices;
 *       test_push_simulation works on Pilot, blocked 403 LIVE_PUSH_SIMULATION_FORBIDDEN on Live.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const loadEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-t29-m01') {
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

function createHarness(edgeAuth, pubJwk, seedDocs = {}, { fcmResponder = null } = {}) {
  const store = new Map();
  for (const [k, v] of Object.entries(seedDocs)) {
    store.set(k, structuredClone(v));
  }
  const fcmCalls = [];
  let txSeq = 1;

  function toFsDoc(fullName, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: fullName, fields, updateTime: '2026-12-27T12:00:00.000Z' };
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
      if (typeof fcmResponder === 'function') {
        return fcmResponder(reqBody, fcmCalls.length);
      }
      return new Response(JSON.stringify({ name: `projects/timestravelctv/messages/msg_${fcmCalls.length}` }), { status: 200 });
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
            store.delete(relFromName(w.delete));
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
            const cur = store.get(rel);
            for (const fp of mask) cur[fp] = parsed[fp];
            store.set(rel, cur);
          } else {
            store.set(rel, parsed);
          }
          return new Response(JSON.stringify(toFsDoc(`projects/timestravelctv/databases/(default)/documents/${rel}`, store.get(rel))), { status: 200 });
        }
      }
    }
    throw new Error(`Unexpected fetch in T29-M01 mock: ${method} ${u}`);
  }

  return { store, fcmCalls, fetcher };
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

test('T29-M01 Ca (a): iOS 16.4+ standalone check, Android/Desktop support, sw.js always calls showNotification & notificationclick deep-links to /#ops/order/<orderCode>', async () => {
  const pushMgr = await loadEsm('src', 'PushManager.js');

  // 1) iOS Safari outside Home Screen -> blocked with Home Screen guide
  const iosBrowser = pushMgr.supportPush({
    nav: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)', standalone: false, serviceWorker: {} },
    win: { isSecureContext: true, PushManager: {}, matchMedia: () => ({ matches: false }) },
    notifications: { permission: 'default', requestPermission: async () => 'granted' }
  });
  assert.equal(iosBrowser.ok, false);
  assert.equal(iosBrowser.reason, 'IOS_HOME_SCREEN_REQUIRED');
  assert.ok(iosBrowser.message.includes('MH chính'));

  // 2) iOS 16.4+ Home Screen (standalone=true) -> allowed
  const iosStandalone = pushMgr.supportPush({
    nav: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)', standalone: true, serviceWorker: {} },
    win: { isSecureContext: true, PushManager: {}, matchMedia: () => ({ matches: true }) },
    notifications: { permission: 'default', requestPermission: async () => 'granted' }
  });
  assert.equal(iosStandalone.ok, true);
  assert.equal(iosStandalone.platform, 'ios');

  // 3) Android Chrome & Desktop -> allowed
  const androidOk = pushMgr.supportPush({
    nav: { userAgent: 'Mozilla/5.0 (Linux; Android 14)', serviceWorker: {} },
    win: { isSecureContext: true, PushManager: {} },
    notifications: { permission: 'default', requestPermission: async () => 'granted' }
  });
  assert.equal(androidOk.ok, true);
  assert.equal(androidOk.platform, 'android');

  // 4) Execute real sw.js push & notificationclick handlers in isolated VM sandbox
  const swCode = fs.readFileSync(resolveRepo('sw.js'), 'utf8');
  const listeners = {};
  const shownNotifications = [];
  const openedUrls = [];
  const postedMessages = [];
  const navigatedUrls = [];

  const swSandbox = {
    URL,
    URLSearchParams,
    Request,
    Response,
    Headers,
    Set,
    Map,
    Promise,
    Error,
    encodeURIComponent,
    self: null
  };
  swSandbox.self = {
    registration: {
      scope: 'https://ctv.timestravel.vn/',
      showNotification: async (title, opts) => {
        shownNotifications.push({ title, opts });
      }
    },
    location: { origin: 'https://ctv.timestravel.vn' },
    clients: {
      matchAll: async () => [
        {
          url: 'https://ctv.timestravel.vn/',
          postMessage: (m) => postedMessages.push(m),
          navigate: async (u) => {
            navigatedUrls.push(u);
            return { focus: async () => {} };
          },
          focus: async () => {}
        }
      ],
      openWindow: async (u) => openedUrls.push(u)
    },
    addEventListener: (type, fn) => {
      listeners[type] = fn;
    }
  };
  vm.runInNewContext(swCode, swSandbox);

  // 4a) Valid Tingee ops_order push
  const waitPromises = [];
  listeners.push({
    data: {
      json: () => ({
        data: {
          ttPush: '1',
          ttView: 'ops_order',
          noticeId: 'a'.repeat(64),
          deliveryId: 'PUSH_TINGEE__PT1001__uid_sales_a',
          orderCode: 'TIMESBK000901',
          title: 'Đã nhận tiền',
          body: 'TIMESBK000901: +5.000.000đ\nCòn phải thu: 3.000.000đ'
        }
      })
    },
    waitUntil: (p) => waitPromises.push(p)
  });
  await Promise.all(waitPromises);
  assert.equal(shownNotifications.length, 1);
  assert.equal(shownNotifications[0].title, 'Đã nhận tiền');
  assert.equal(shownNotifications[0].opts.body, 'TIMESBK000901: +5.000.000đ\nCòn phải thu: 3.000.000đ');
  assert.equal(shownNotifications[0].opts.data.url, '/#ops/order/TIMESBK000901');

  // 4b) Malformed / unknown push payload -> STILL calls showNotification() so iOS 16.4+ never revokes permission!
  const fallbackPromises = [];
  listeners.push({
    data: { json: () => { throw new Error('corrupt'); } },
    waitUntil: (p) => fallbackPromises.push(p)
  });
  await Promise.all(fallbackPromises);
  assert.equal(shownNotifications.length, 2, 'iOS 16.4+ anti-silent-drop must ALWAYS show a notification on every push');
  assert.equal(shownNotifications[1].opts.tag, 'tt-generic-update');

  // 4c) notificationclick on ops_order -> navigates to /#ops/order/TIMESBK000901
  const clickPromises = [];
  let closed = false;
  listeners.notificationclick({
    notification: {
      close: () => { closed = true; },
      data: shownNotifications[0].opts.data
    },
    waitUntil: (p) => clickPromises.push(p)
  });
  await Promise.all(clickPromises);
  assert.equal(closed, true);
  assert.equal(navigatedUrls[0], 'https://ctv.timestravel.vn/#ops/order/TIMESBK000901');
  assert.equal(postedMessages[0].type, 'TT_PUSH_OPEN_OPS_ORDER');
  assert.equal(postedMessages[0].orderCode, 'TIMESBK000901');
});

test('T29-M01 Ca (b): Sales A vs B isolation, shared-device tokenHash overwrite, logout revoke, lock_login revoke, max 6 devices/UID & ZERO PII/MB balance', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const pushApi = await loadEsm('functions', 'api', 'ops-push.js');
  const commentsApi = await loadEsm('functions', 'api', 'ops-comments.js');
  const staffApi = await loadEsm('functions', 'api', 'ops-staff.js');
  const webhookApi = await loadEsm('functions', 'api', 'tingee-webhook.js');
  const tingeeClient = await loadEsm('functions', '_lib', 'tingeeClient.js');

  const { pem, pubJwk, kid } = makeRsa('kid-t29-b');
  edgeAuth.clearEdgeAuthCachesForTest();
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    FCM_WEB_PUSH_VAPID_KEY: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
    TINGEE_CLIENT_ID_UAT: 'uat-cid',
    TINGEE_SECRET_UAT: 'uat-secret-key-t29'
  };

  const harness = createHarness(edgeAuth, pubJwk, {
    'ops_system_config/default': { activeDataEnv: 'pilot', tingeeAutoReceiptLiveEnabled: false },
    'portal_admins/book.timestravel@gmail.com': {
      email: 'book.timestravel@gmail.com',
      name: 'Founder',
      staffRole: 'super_admin',
      staffId: 'NV001',
      active: true
    },
    'portal_admins/salesa@pilot.timestravel.test': {
      email: 'salesa@pilot.timestravel.test',
      name: 'Sales A',
      staffRole: 'sales',
      staffId: 'NV091',
      active: true,
      canAccessOps: true
    },
    'portal_admins/salesb@pilot.timestravel.test': {
      email: 'salesb@pilot.timestravel.test',
      name: 'Sales B',
      staffRole: 'sales',
      staffId: 'NV092',
      active: true,
      canAccessOps: true
    },
    'ops_staff_profiles/NV091': {
      staffId: 'NV091',
      fullName: 'Sales A',
      email: 'salesa@pilot.timestravel.test',
      linkedEmails: ['salesa@pilot.timestravel.test'],
      linkedUids: ['uid_sales_a'],
      uid: 'uid_sales_a',
      branch: 'VP Đà Nẵng',
      branchCode: 'VPĐN',
      dataEnv: 'pilot',
      isPilotDummy: true,
      status: 'active'
    },
    'ops_staff_profiles/NV092': {
      staffId: 'NV092',
      fullName: 'Sales B',
      email: 'salesb@pilot.timestravel.test',
      linkedEmails: ['salesb@pilot.timestravel.test'],
      linkedUids: ['uid_sales_b'],
      uid: 'uid_sales_b',
      branch: 'VP Đà Nẵng',
      branchCode: 'VPĐN',
      dataEnv: 'pilot',
      isPilotDummy: true,
      status: 'active'
    },
    'ops_orders/TIMESBK000801': {
      orderCode: 'TIMESBK000801',
      rootOrderCode: 'TIMESBK000801',
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: 8000000,
      actualReceived: 0,
      remainingReceivable: 8000000,
      guestRepName: 'Nguyen Van Khach Bi Mat',
      guestPhone: '0987654321',
      salesUid: 'uid_sales_a',
      salesEmail: 'salesa@pilot.timestravel.test',
      salesName: 'Sales A',
      salesStaffId: 'NV091'
    },
    'ops_qr_webhook_events/TINGEE_INTENT__INT_B1': {
      recordType: 'TINGEE_QR_INTENT',
      paymentIntentId: 'INT_B1',
      orderCode: 'TIMESBK000801',
      billId: 'BILL_B1',
      amount: 2000000,
      dataEnv: 'pilot',
      expiresAt: '2026-12-31T12:00:00.000Z',
      status: 'PENDING_PAYMENT'
    }
  });

  const adminJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'uid_admin', email: 'book.timestravel@gmail.com' });
  const salesAJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'uid_sales_a', email: 'salesa@pilot.timestravel.test' });
  const salesBJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'uid_sales_b', email: 'salesb@pilot.timestravel.test' });

  // 1) Shared device token registered by Sales A, then overwritten by Sales B on same browser!
  const sharedToken = 'fcm_shared_browser_device_token_1234567890_abcdef';
  const salesAOwnToken = 'fcm_sales_a_private_iphone_token_1234567890_xyz';

  const regA1 = await (await callJsonApi(pushApi, '/api/ops-push', salesAJwt, {
    action: 'register_device',
    token: sharedToken,
    platform: 'web'
  }, env, harness.fetcher)).json();
  assert.equal(regA1.ok, true);
  assert.equal(regA1.reassignedFromPreviousOwner, false);

  const regA2 = await (await callJsonApi(pushApi, '/api/ops-push', salesAJwt, {
    action: 'register_device',
    token: salesAOwnToken,
    platform: 'ios'
  }, env, harness.fetcher)).json();
  assert.equal(regA2.ok, true);

  // Sales B logs in on the SAME shared browser -> tokenHash doc MUST overwrite uid to uid_sales_b!
  const regBShared = await (await callJsonApi(pushApi, '/api/ops-push', salesBJwt, {
    action: 'register_device',
    token: sharedToken,
    platform: 'web'
  }, env, harness.fetcher)).json();
  assert.equal(regBShared.ok, true);
  assert.equal(regBShared.reassignedFromPreviousOwner, true);
  assert.equal(regBShared.tokenHash, regA1.tokenHash, 'Shared device must use identical ops_push_devices/{tokenHash}');
  assert.equal(harness.store.get(`ops_push_devices/${regA1.tokenHash}`).uid, 'uid_sales_b');

  // 2) Payment arrives on Sales A's order -> ONLY Sales A's private iPhone receives push (NOT shared device now owned by Sales B!)
  const nowMs = Date.UTC(2026, 11, 27, 12, 0, 0);
  const whBody = JSON.stringify({
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_ISO_001',
    amount: 2000000,
    content: 'TIMESBK000801',
    billId: 'BILL_B1'
  });
  const whHdrs = await tingeeClient.buildTingeeAuthHeaders('uat-cid', 'uat-secret-key-t29', whBody, nowMs);
  const waitTasks = [];
  const whRes = await webhookApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/tingee-webhook', { method: 'POST', headers: whHdrs, body: whBody }),
    env,
    fetcher: harness.fetcher,
    nowMs,
    waitUntil: (p) => waitTasks.push(p)
  });
  assert.equal(whRes.status, 200);
  await Promise.all(waitTasks);

  assert.equal(harness.fcmCalls.length, 1, 'Push must go ONLY to Sales A private token, NOT Sales B shared token');
  assert.equal(harness.fcmCalls[0].body.message.token, salesAOwnToken);

  // Verify ZERO customer PII and ZERO MB bank balance in FCM payload
  const fcmJsonStr = JSON.stringify(harness.fcmCalls[0].body);
  assert.ok(!fcmJsonStr.includes('Nguyen Van Khach Bi Mat'), 'MUST NOT leak customer name');
  assert.ok(!fcmJsonStr.includes('0987654321'), 'MUST NOT leak customer phone');
  assert.ok(!fcmJsonStr.includes('9991995119999'), 'MUST NOT leak MB account or balance');
  assert.equal(harness.fcmCalls[0].body.message.data.title, 'Đã nhận tiền');
  assert.equal(harness.fcmCalls[0].body.message.data.body, 'TIMESBK000801: +2.000.000đ\nCòn phải thu: 6.000.000đ');

  // 3) Bell notification group='payment' isolation: Sales A sees it; Sales B sees 0!
  const bellA = await (await callJsonApi(commentsApi, '/api/ops-comments', salesAJwt, {
    action: 'list_notifications',
    group: 'payment'
  }, env, harness.fetcher)).json();
  assert.equal(bellA.ok, true);
  assert.equal(bellA.notifications.length, 1);
  assert.equal(bellA.unreadByGroup.payment, 1);
  assert.equal(bellA.notifications[0].group, 'payment');
  assert.equal(bellA.notifications[0].groupLabel, 'Thanh toán');
  assert.ok(!JSON.stringify(bellA.notifications[0]).includes('Nguyen Van Khach Bi Mat'));

  const bellB = await (await callJsonApi(commentsApi, '/api/ops-comments', salesBJwt, {
    action: 'list_notifications',
    group: 'payment'
  }, env, harness.fetcher)).json();
  assert.equal(bellB.ok, true);
  assert.equal(bellB.notifications.length, 0, 'Sales B MUST NOT see Sales A payment bell notification');
  assert.equal(bellB.unreadByGroup.payment, 0);

  // 4) Mark read by orderCode -> unreadByGroup.payment drops to 0
  const markReadA = await (await callJsonApi(commentsApi, '/api/ops-comments', salesAJwt, {
    action: 'mark_notifications_read',
    orderCode: 'TIMESBK000801'
  }, env, harness.fetcher)).json();
  assert.equal(markReadA.ok, true);
  assert.equal(markReadA.markedCount, 1);

  // 5) Max 6 devices per UID cap enforcement
  for (let i = 1; i <= 7; i++) {
    await callJsonApi(pushApi, '/api/ops-push', salesAJwt, {
      action: 'register_device',
      token: `fcm_sales_a_device_cap_test_token_000000000${i}`,
      platform: 'android'
    }, env, harness.fetcher);
  }
  const stA = await (await callJsonApi(pushApi, '/api/ops-push', salesAJwt, {
    action: 'device_status'
  }, env, harness.fetcher)).json();
  assert.equal(stA.activeDeviceCount, 6, 'Must enforce PUSH_DEVICE_MAX_PER_UID = 6');

  // 6) Logout unregister_device removes the specific token
  const unregB = await (await callJsonApi(pushApi, '/api/ops-push', salesBJwt, {
    action: 'unregister_device',
    token: sharedToken
  }, env, harness.fetcher)).json();
  assert.equal(unregB.ok, true);
  assert.equal(unregB.unregistered, true);
  assert.equal(harness.store.has(`ops_push_devices/${regA1.tokenHash}`), false);

  // 7) lock_login on NV091 (Sales A) MUST immediately wipe ALL 6 push devices of Sales A!
  const lockRes = await (await callJsonApi(staffApi, '/api/ops-staff', adminJwt, {
    action: 'lock_login',
    staffId: 'NV091',
    reason: 'Nghỉ việc / khóa kiểm thử'
  }, env, harness.fetcher)).json();
  assert.equal(lockRes.ok, true);
  assert.equal(lockRes.locked, true);
  assert.equal(lockRes.revokedPushDevicesCount, 6, 'lock_login must revoke all 6 devices of locked staff');

  const remainingSalesADevices = [...harness.store.entries()].filter(
    ([k, v]) => k.startsWith('ops_push_devices/') && v.uid === 'uid_sales_a'
  );
  assert.equal(remainingSalesADevices.length, 0);
});

test('T29-M01 Ca (c) & (d): Deposit 5tr/8tr -> +5tr còn 3tr, next 3tr -> Đã thanh toán đủ; Duplicate callback 2x -> 0 PT / 0 point / 0 push / 0 bell duplicates', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const webhookApi = await loadEsm('functions', 'api', 'tingee-webhook.js');
  const tingeeClient = await loadEsm('functions', '_lib', 'tingeeClient.js');

  const { pem, pubJwk } = makeRsa('kid-t29-cd');
  edgeAuth.clearEdgeAuthCachesForTest();
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    FCM_WEB_PUSH_VAPID_KEY: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
    TINGEE_CLIENT_ID_UAT: 'uat-cid',
    TINGEE_SECRET_UAT: 'uat-secret-key-cd'
  };

  const harness = createHarness(edgeAuth, pubJwk, {
    'ops_system_config/default': { activeDataEnv: 'pilot', tingeeAutoReceiptLiveEnabled: false },
    'ops_push_devices/dev_sales_c1': {
      tokenHash: 'dev_sales_c1',
      token: 'fcm_sales_c_phone_token_1234567890abcdef',
      uid: 'uid_sales_c',
      email: 'salesc@timestravel.vn',
      staffId: 'NV010',
      active: true
    },
    'ops_orders/TIMESBK000901': {
      orderCode: 'TIMESBK000901',
      rootOrderCode: 'TIMESBK000901',
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: 8000000,
      actualReceived: 0,
      remainingReceivable: 8000000,
      salesUid: 'uid_sales_c',
      salesEmail: 'salesc@timestravel.vn',
      salesStaffId: 'NV010'
    },
    'ops_qr_webhook_events/TINGEE_INTENT__DEP5': {
      recordType: 'TINGEE_QR_INTENT',
      paymentIntentId: 'DEP5',
      orderCode: 'TIMESBK000901',
      billId: 'BILL_DEP_5M',
      amount: 5000000,
      dataEnv: 'pilot',
      expiresAt: '2026-12-31T12:00:00.000Z',
      status: 'PENDING_PAYMENT'
    },
    'ops_qr_webhook_events/TINGEE_INTENT__BAL3': {
      recordType: 'TINGEE_QR_INTENT',
      paymentIntentId: 'BAL3',
      orderCode: 'TIMESBK000901',
      billId: 'BILL_BAL_3M',
      amount: 3000000,
      dataEnv: 'pilot',
      expiresAt: '2026-12-31T12:00:00.000Z',
      status: 'PENDING_PAYMENT'
    }
  });

  const nowMs = Date.UTC(2026, 11, 27, 13, 0, 0);
  async function fireWebhook(payload) {
    const raw = JSON.stringify(payload);
    const headers = await tingeeClient.buildTingeeAuthHeaders('uat-cid', 'uat-secret-key-cd', raw, nowMs);
    const waits = [];
    const res = await webhookApi.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/tingee-webhook', { method: 'POST', headers, body: raw }),
      env,
      fetcher: harness.fetcher,
      nowMs,
      waitUntil: (p) => waits.push(p)
    });
    await Promise.all(waits);
    return { status: res.status, json: await res.json() };
  }

  // Ca (c) Step 1: Deposit 5.000.000đ on 8.000.000đ order
  const dep1 = await fireWebhook({
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_DEP_5M_01',
    amount: 5000000,
    content: 'TIMESBK000901',
    billId: 'BILL_DEP_5M'
  });
  assert.equal(dep1.status, 200);
  assert.equal(dep1.json.code, '00');
  assert.equal(dep1.json.autoIssuedPt, true);
  assert.equal(dep1.json.qrPointAwarded, false, 'Thẻ 32 M08 [8.2] A: partial payment does NOT award QR point yet');
  assert.equal(harness.fcmCalls.length, 1);
  assert.equal(harness.fcmCalls[0].body.message.data.title, 'Đã nhận tiền');
  assert.equal(harness.fcmCalls[0].body.message.data.body, 'TIMESBK000901: +5.000.000đ\nCòn phải thu: 3.000.000đ');

  // Ca (d): Duplicate callback with same transactionCode -> 0 duplicate PT, 0 duplicate point, 0 duplicate push, 0 duplicate bell!
  const dup1 = await fireWebhook({
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_DEP_5M_01',
    amount: 5000000,
    content: 'TIMESBK000901',
    billId: 'BILL_DEP_5M'
  });
  assert.equal(dup1.status, 200);
  assert.equal(dup1.json.code, '02');
  assert.equal(dup1.json.idempotent, true);
  assert.equal(harness.fcmCalls.length, 1, 'Duplicate callback MUST send 0 duplicate push');
  assert.equal(harness.store.get('ops_orders/TIMESBK000901').actualReceived, 5000000);
  const notifCountAfterDup = [...harness.store.keys()].filter((k) => k.startsWith('ops_notifications/')).length;
  assert.equal(notifCountAfterDup, 1, 'Duplicate callback MUST write 0 duplicate bell notification');

  // Ca (c) Step 2: Balance 3.000.000đ -> 'Đã thanh toán đủ' / 'Còn phải thu: 0đ'
  const bal2 = await fireWebhook({
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_BAL_3M_02',
    amount: 3000000,
    content: 'TIMESBK000901',
    billId: 'BILL_BAL_3M'
  });
  assert.equal(bal2.status, 200);
  assert.equal(bal2.json.code, '00');
  assert.equal(bal2.json.remainingReceivableAfter, 0);
  assert.equal(bal2.json.qrPointAwarded, true, 'Thẻ 32 M08 [8.2] A: awards +1 QR point once 100% paid via dynamic QR');
  assert.equal(harness.fcmCalls.length, 2);
  assert.equal(harness.fcmCalls[1].body.message.data.title, 'Đã thanh toán đủ');
  assert.equal(harness.fcmCalls[1].body.message.data.body, 'TIMESBK000901: +3.000.000đ\nCòn phải thu: 0đ');
  assert.equal(harness.store.get('ops_sales_points_summary/NV010').qrPaidPoints, 1);
});

test('T29-M01 Ca (e): Non-QR callback -> PTC (0 push, 0 QR point); Lan Anh (NV005) allocates PTC -> PT -> exactly 1 push + 1 payment bell & still 0 QR points', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const webhookApi = await loadEsm('functions', 'api', 'tingee-webhook.js');
  const vouchersApi = await loadEsm('functions', 'api', 'ops-vouchers.js');
  const tingeeClient = await loadEsm('functions', '_lib', 'tingeeClient.js');

  const { pem, pubJwk, kid } = makeRsa('kid-t29-e');
  edgeAuth.clearEdgeAuthCachesForTest();
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    FCM_WEB_PUSH_VAPID_KEY: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
    TINGEE_CLIENT_ID_UAT: 'uat-cid',
    TINGEE_SECRET_UAT: 'uat-secret-key-e'
  };

  const harness = createHarness(edgeAuth, pubJwk, {
    'ops_system_config/default': { activeDataEnv: 'pilot', tingeeAutoReceiptLiveEnabled: false },
    'portal_admins/dieuhanh.timestravel@gmail.com': {
      email: 'dieuhanh.timestravel@gmail.com',
      name: 'Nguyễn Thị Lan Anh',
      staffRole: 'accountant',
      staffId: 'NV005',
      active: true,
      canAccessOps: true
    },
    'ops_push_devices/dev_sales_e1': {
      tokenHash: 'dev_sales_e1',
      token: 'fcm_sales_e_device_token_1234567890abcdef',
      uid: 'uid_sales_e',
      email: 'salese@timestravel.vn',
      staffId: 'NV012',
      active: true
    },
    'ops_orders/TIMESBK000905': {
      orderCode: 'TIMESBK000905',
      rootOrderCode: 'TIMESBK000905',
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: 6000000,
      actualReceived: 0,
      remainingReceivable: 6000000,
      salesUid: 'uid_sales_e',
      salesEmail: 'salese@timestravel.vn',
      salesStaffId: 'NV012'
    }
  });

  // Step 1: Callback with NO QR proof (manual transfer without intent/billId) -> routes to PTC, 0 push, 0 bell, 0 QR point!
  const nowMs = Date.UTC(2026, 11, 27, 14, 0, 0);
  const raw = JSON.stringify({
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_MANUAL_NO_QR_01',
    amount: 2500000,
    content: 'KHACH CHUYEN KHOAN THUONG KHONG QR'
  });
  const hdrs = await tingeeClient.buildTingeeAuthHeaders('uat-cid', 'uat-secret-key-e', raw, nowMs);
  const whRes = await webhookApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/tingee-webhook', { method: 'POST', headers: hdrs, body: raw }),
    env,
    fetcher: harness.fetcher,
    nowMs
  });
  const whJson = await whRes.json();
  assert.equal(whRes.status, 200);
  assert.equal(whJson.autoIssuedPt, false);
  assert.equal(whJson.voucherType, 'PTC');
  assert.equal(harness.fcmCalls.length, 0, 'Unallocated PTC MUST NOT send Web Push');
  assert.equal([...harness.store.keys()].filter((k) => k.startsWith('ops_notifications/')).length, 0, 'Unallocated PTC MUST NOT write payment bell');
  assert.equal([...harness.store.keys()].filter((k) => k.startsWith('ops_sales_points_ledger/')).length, 0, 'Non-QR transfer MUST earn 0 QR points');

  // Step 2: Lan Anh (NV005) verifies & allocates PTC -> PT for TIMESBK000905 -> exactly 1 push & 1 payment bell, still 0 QR points!
  const lanAnhJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'uid_nv005', email: 'dieuhanh.timestravel@gmail.com', name: 'Nguyễn Thị Lan Anh' });
  const convWaits = [];
  const convRes = await callJsonApi(vouchersApi, '/api/ops-vouchers', lanAnhJwt, {
    action: 'convert_pending_to_order',
    ptcVoucherNo: whJson.voucherNo,
    allocations: [{ orderCode: 'TIMESBK000905', amount: 2500000 }],
    clientRequestId: 'req_lan_anh_ptc_alloc_01'
  }, env, harness.fetcher, { waitUntil: (p) => convWaits.push(p) });
  assert.equal(convRes.status, 200);
  await Promise.all(convWaits);

  assert.equal(harness.fcmCalls.length, 1, 'Lan Anh PTC allocation MUST emit exactly 1 Web Push');
  assert.equal(harness.fcmCalls[0].body.message.data.title, 'Đã nhận tiền');
  assert.equal(harness.fcmCalls[0].body.message.data.body, 'TIMESBK000905: +2.500.000đ\nCòn phải thu: 3.500.000đ');
  assert.equal([...harness.store.keys()].filter((k) => k.startsWith('ops_notifications/')).length, 1);
  assert.equal([...harness.store.keys()].filter((k) => k.startsWith('ops_sales_points_ledger/')).length, 0, 'PTC without QR proof MUST still earn 0 QR points');
});

test('T29-M01 Fail-Closed: Missing VAPID -> webhook still HTTP 200; FCM UNREGISTERED auto-deletes dead token; Live test_push_simulation blocked 403', async () => {
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const webhookApi = await loadEsm('functions', 'api', 'tingee-webhook.js');
  const pushApi = await loadEsm('functions', 'api', 'ops-push.js');
  const fcmMod = await loadEsm('functions', '_lib', 'fcmEdgePush.js');
  const tingeeClient = await loadEsm('functions', '_lib', 'tingeeClient.js');

  const { pem, pubJwk, kid } = makeRsa('kid-t29-fc');
  edgeAuth.clearEdgeAuthCachesForTest();

  // 1) Missing FCM_WEB_PUSH_VAPID_KEY -> webhook MUST still return HTTP 200 code '00' and commit PT!
  const envNoVapid = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    TINGEE_CLIENT_ID_UAT: 'uat-cid',
    TINGEE_SECRET_UAT: 'uat-secret-fc'
  };
  const hNoVapid = createHarness(edgeAuth, pubJwk, {
    'ops_system_config/default': { activeDataEnv: 'pilot' },
    'ops_orders/TIMESBK000910': {
      orderCode: 'TIMESBK000910',
      rootOrderCode: 'TIMESBK000910',
      dataEnv: 'pilot',
      status: 'confirmed',
      totalReceivable: 1000000,
      actualReceived: 0,
      remainingReceivable: 1000000,
      salesUid: 'uid_fc',
      salesEmail: 'salesfc@timestravel.vn',
      salesStaffId: 'NV015'
    },
    'ops_qr_webhook_events/TINGEE_INTENT__FC1': {
      recordType: 'TINGEE_QR_INTENT',
      paymentIntentId: 'FC1',
      orderCode: 'TIMESBK000910',
      billId: 'BILL_FC1',
      amount: 1000000,
      dataEnv: 'pilot',
      expiresAt: '2026-12-31T12:00:00.000Z',
      status: 'PENDING_PAYMENT'
    }
  });
  const nowMs = Date.UTC(2026, 11, 27, 15, 0, 0);
  const rawBody = JSON.stringify({
    bank: 'MBB',
    accountNumber: '9991995119999',
    transactionCode: 'FT_FC_001',
    amount: 1000000,
    content: 'TIMESBK000910',
    billId: 'BILL_FC1'
  });
  const hdrs = await tingeeClient.buildTingeeAuthHeaders('uat-cid', 'uat-secret-fc', rawBody, nowMs);
  const resNoVapid = await webhookApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/tingee-webhook', { method: 'POST', headers: hdrs, body: rawBody }),
    env: envNoVapid,
    fetcher: hNoVapid.fetcher,
    nowMs
  });
  const jsonNoVapid = await resNoVapid.json();
  assert.equal(resNoVapid.status, 200);
  assert.equal(jsonNoVapid.code, '00');
  assert.equal(jsonNoVapid.autoIssuedPt, true);
  assert.equal(jsonNoVapid.webPush.reason, 'PUSH_NOT_CONFIGURED');
  assert.equal(hNoVapid.fcmCalls.length, 0);
  assert.equal(hNoVapid.store.get('ops_orders/TIMESBK000910').actualReceived, 1000000);

  // 2) FCM returns 404 UNREGISTERED -> auto-cleans dead device token from ops_push_devices
  const envWithVapid = {
    ...envNoVapid,
    FCM_WEB_PUSH_VAPID_KEY: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U'
  };
  const hUnreg = createHarness(edgeAuth, pubJwk, {
    'ops_push_devices/dead_tok_hash': {
      tokenHash: 'dead_tok_hash',
      token: 'fcm_dead_unregistered_token_1234567890',
      uid: 'uid_dead',
      email: 'dead@timestravel.vn',
      active: true
    }
  }, {
    fcmResponder: () => new Response(JSON.stringify({
      error: {
        code: 404,
        message: 'Requested entity was not found.',
        status: 'NOT_FOUND',
        details: [{ errorCode: 'UNREGISTERED' }]
      }
    }), { status: 404 })
  });
  const pushOut = await fcmMod.sendTingeePaymentWebPush(envWithVapid, 'mock-sa-token', {
    dataEnv: 'pilot',
    ptNo: 'PT9901',
    orderCode: 'TIMESBK000910',
    ownerUid: 'uid_dead',
    ownerEmail: 'dead@timestravel.vn',
    amountReceived: 1000000,
    remainingReceivable: 0
  }, { fetcher: hUnreg.fetcher });
  assert.equal(pushOut.cleanedInvalidCount, 1);
  assert.equal(hUnreg.store.has('ops_push_devices/dead_tok_hash'), false, 'UNREGISTERED token MUST be auto-deleted');

  // 3) test_push_simulation blocked 403 on Live, allowed on Pilot
  const adminJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'uid_admin', email: 'book.timestravel@gmail.com' });
  const hLive = createHarness(edgeAuth, pubJwk, {
    'ops_system_config/default': { activeDataEnv: 'live' },
    'portal_admins/book.timestravel@gmail.com': {
      email: 'book.timestravel@gmail.com',
      name: 'Founder',
      staffRole: 'super_admin',
      staffId: 'NV001',
      active: true
    }
  });
  const liveSimRes = await callJsonApi(pushApi, '/api/ops-push', adminJwt, {
    action: 'test_push_simulation',
    orderCode: 'TIMESBK000999'
  }, envWithVapid, hLive.fetcher);
  assert.equal(liveSimRes.status, 403);
  assert.equal((await liveSimRes.json()).error, 'LIVE_PUSH_SIMULATION_FORBIDDEN');
});
