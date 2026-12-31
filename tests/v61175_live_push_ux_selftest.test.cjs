'use strict';

/**
 * Times Travel CTV v6.11.75 — Live Push UX Guard (Zalo/In-App, iOS < 16.4) & Live Self-Test Push
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const loadEsm = (...parts) => import(repoFileUrl(...parts));

test('v6.11.75 [1/3] PushManager blocks Zalo/Messenger in-app browsers & iOS < 16.4 with actionable guides', async () => {
  const pm = await loadEsm('src', 'PushManager.js');

  // Zalo on iPhone
  const zaloIos = pm.supportPush({
    nav: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Zalo/24.06', standalone: false },
    win: { isSecureContext: true, PushManager: function () {} },
    notifications: { permission: 'default', requestPermission: async () => 'granted' }
  });
  assert.equal(zaloIos.ok, false);
  assert.equal(zaloIos.reason, 'IN_APP_BROWSER_BLOCKED');
  assert.equal(zaloIos.inAppName, 'Zalo');
  assert.match(zaloIos.message, /Safari/i);

  // Zalo on Android
  const zaloAndroid = pm.supportPush({
    nav: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36 Zalo/24.06' },
    win: { isSecureContext: true, PushManager: function () {} },
    notifications: { permission: 'default', requestPermission: async () => 'granted' }
  });
  assert.equal(zaloAndroid.ok, false);
  assert.equal(zaloAndroid.reason, 'IN_APP_BROWSER_BLOCKED');
  assert.match(zaloAndroid.message, /Chrome/i);

  // iOS 16.3 (< 16.4)
  const oldIos = pm.supportPush({
    nav: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 Version/16.3 Mobile/15E148 Safari/604.1', standalone: false },
    win: { isSecureContext: true, PushManager: function () {} },
    notifications: { permission: 'default', requestPermission: async () => 'granted' }
  });
  assert.equal(oldIos.ok, false);
  assert.equal(oldIos.reason, 'IOS_VERSION_TOO_OLD');
  assert.match(oldIos.message, /16\.4/);

  // iOS 16.4+ in Safari (not standalone yet)
  const safariIos = pm.supportPush({
    nav: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_4 like Mac OS X) AppleWebKit/605.1.15 Version/16.4 Mobile/15E148 Safari/604.1', standalone: false },
    win: { isSecureContext: true, PushManager: function () {}, matchMedia: () => ({ matches: false }) },
    notifications: { permission: 'default', requestPermission: async () => 'granted' }
  });
  assert.equal(safariIos.ok, false);
  assert.equal(safariIos.reason, 'IOS_HOME_SCREEN_REQUIRED');
});

test('v6.11.75 [2/3] sw.js handles self_test push with ✅ icon, renotify:true & click routing to /KLV', async () => {
  const swCode = fs.readFileSync(resolveRepo('sw.js'), 'utf8');
  const listeners = {};
  const shown = [];
  const opened = [];
  const sandbox = {
    URL,
    Request: function () {},
    Response: function () {},
    Set,
    Promise,
    self: {
      location: { origin: 'https://ctv.timestravel.vn' },
      registration: {
        scope: 'https://ctv.timestravel.vn/',
        showNotification: async (title, opts) => { shown.push({ title, opts }); }
      },
      clients: {
        matchAll: async () => [],
        openWindow: async (u) => { opened.push(u); }
      },
      addEventListener: (type, fn) => { listeners[type] = fn; }
    }
  };
  sandbox.addEventListener = sandbox.self.addEventListener;
  vm.runInNewContext(swCode, sandbox);

  const waits = [];
  listeners.push({
    data: {
      json: () => ({
        data: {
          ttPush: '1',
          ttView: 'self_test',
          deliveryId: 'SELF_TEST_1',
          body: 'Thông báo đẩy Times Travel đang hoạt động bình thường trên máy này.'
        }
      })
    },
    waitUntil: (p) => waits.push(p)
  });
  await Promise.all(waits);

  assert.equal(shown.length, 1);
  assert.equal(shown[0].title, '✅ Kiểm tra thông báo điện thoại');
  assert.equal(shown[0].opts.renotify, true);

  const clickWaits = [];
  listeners.notificationclick({
    notification: { close: () => {}, data: shown[0].opts.data },
    waitUntil: (p) => clickWaits.push(p)
  });
  await Promise.all(clickWaits);
  assert.equal(opened[0], 'https://ctv.timestravel.vn/KLV');
});

test('v6.11.75 [3/3] sendSelfTestWebPush targets strictly owner uid devices and creates zero Firestore data pollution', async () => {
  const fcm = await loadEsm('functions', '_lib', 'fcmEdgePush.js');
  const edgeAuth = await loadEsm('functions', '_lib', 'edgeAuth.js');
  const crypto = require('node:crypto');
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const fcmCalls = [];
  const fsWrites = [];
  const deviceDocs = [
    {
      name: 'projects/timestravelctv/databases/(default)/documents/ops_push_devices/dev_sales_a',
      fields: {
        uid: edgeAuth.toFirestoreValue('uid_sales_a'),
        token: edgeAuth.toFirestoreValue('tok_sales_a_phone_12345678901234567890'),
        active: edgeAuth.toFirestoreValue(true)
      }
    },
    {
      name: 'projects/timestravelctv/databases/(default)/documents/ops_push_devices/dev_sales_b',
      fields: {
        uid: edgeAuth.toFirestoreValue('uid_sales_b'),
        token: edgeAuth.toFirestoreValue('tok_sales_b_phone_12345678901234567890'),
        active: edgeAuth.toFirestoreValue(true)
      }
    }
  ];

  const fetcher = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-fcm-tok', expires_in: 3600 }), { status: 200 });
    }
    if (u.includes('fcm.googleapis.com/v1/projects/')) {
      fcmCalls.push(JSON.parse(init.body || '{}').message);
      return new Response(JSON.stringify({ name: 'projects/timestravelctv/messages/m1' }), { status: 200 });
    }
    if (u.includes('firestore.googleapis.com/v1/') && u.includes('/ops_push_devices')) {
      return new Response(JSON.stringify({ documents: deviceDocs }), { status: 200 });
    }
    if (u.includes(':commit')) {
      fsWrites.push(JSON.parse(init.body || '{}'));
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    return new Response('{}', { status: 200 });
  };

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    FCM_WEB_PUSH_VAPID_KEY: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U'
  };

  const res = await fcm.sendSelfTestWebPush(
    env,
    'sa-tok',
    { uid: 'uid_sales_a', deviceToken: 'tok_sales_a_phone_12345678901234567890', dataEnv: 'live' },
    { fetcher, nowMs: 1700000000000 }
  );

  assert.equal(res.ok, true);
  assert.equal(res.sentCount, 1);
  assert.equal(fcmCalls.length, 1);
  assert.equal(fcmCalls[0].token, 'tok_sales_a_phone_12345678901234567890');
  assert.equal(fcmCalls[0].data.ttView, 'self_test');
  assert.equal(fsWrites.length, 0);
});
