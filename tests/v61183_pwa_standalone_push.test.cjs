'use strict';

/**
 * Times Travel CTV v6.11.83 — Standalone Installed PWA Push Test Suite (Desktop + Android + iOS 16.4+)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const loadEsm = (...parts) => import(repoFileUrl(...parts));
const VALID_VAPID = 'BKHqVAYLXiZmNXIjrZClkETNO-Yj6VutTjbMYgJdao2ZedEVOPe0qrXkr5HgY3VcTWCCL0PA46KIW9b40bBDh54';

test('v6.11.83 [1/3] performHardUpdate preserves active PushSubscription via update() instead of unregister()', async () => {
  const { Window } = loadHappyDom();
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.location = win.location;
  try {
    const pwaMod = await loadEsm('assets', 'pwa.js');
    let updateCalls = 0;
    let unregisterCalls = 0;
    const mockNav = {
      onLine: true,
      serviceWorker: {
        async getRegistrations() {
          return [{
            pushManager: { async getSubscription() { return { endpoint: 'https://fcm.googleapis.com/fcm/send/live-sub' }; } },
            async update() { updateCalls += 1; },
            async unregister() { unregisterCalls += 1; return true; }
          }];
        }
      }
    };
    const mockCaches = { async keys() { return ['old-shell']; }, async delete() { return true; } };
    const navigated = [];
    const res = await pwaMod.performHardUpdate('6.11.83', {
      navigatorObj: mockNav,
      cachesObj: mockCaches,
      fetcher: async () => new Response(JSON.stringify({ version: '6.11.83' }), { status: 200 }),
      currentHref: 'https://ctv.timestravel.vn/KLV',
      navigate: (u) => navigated.push(u)
    });
    assert.equal(res.ok, true);
    assert.equal(updateCalls, 1, 'Must call r.update() in-place when active PushSubscription exists');
    assert.equal(unregisterCalls, 0, 'Must NEVER call r.unregister() when active PushSubscription exists');
    assert.equal(navigated.length, 1);
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
  }
});

test('v6.11.83 [2/3] Standalone PWA enablePush auto-registers /sw.js across Desktop, Android & iOS 16.4+ standalone', async () => {
  const pm = await loadEsm('src', 'PushManager.js');
  const platforms = [
    {
      name: 'Desktop Standalone PWA',
      ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
      standalone: false,
      matchStandalone: true,
      expectedPlatform: 'web'
    },
    {
      name: 'Android Chrome WebAPK',
      ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
      standalone: false,
      matchStandalone: true,
      expectedPlatform: 'android'
    },
    {
      name: 'iPhone iOS 17.5 Home Screen PWA',
      ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
      standalone: true,
      matchStandalone: true,
      expectedPlatform: 'ios'
    }
  ];

  for (const pf of platforms) {
    let swRegistered = 0;
    const regObj = { scope: 'https://ctv.timestravel.vn/' };
    const nav = {
      userAgent: pf.ua,
      standalone: pf.standalone,
      serviceWorker: {
        async getRegistration() { return null; },
        async register(url) { assert.equal(url, '/sw.js'); swRegistered += 1; return regObj; },
        ready: Promise.resolve(regObj)
      }
    };
    const win = {
      isSecureContext: true,
      location: { origin: 'https://ctv.timestravel.vn', pathname: '/KLV' },
      PushManager: function () {},
      matchMedia: () => ({ matches: pf.matchStandalone })
    };
    const notifications = { permission: 'default', requestPermission: async () => 'granted' };
    const messagingSdk = {
      isSupported: async () => true,
      getMessaging: () => ({}),
      getToken: async () => `fcm_tok_${pf.expectedPlatform}_12345678901234567890`
    };
    const storageMap = new Map();
    const storage = {
      getItem: (k) => storageMap.get(k) || null,
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k)
    };
    const res = await pm.enablePush({
      firebaseApp: { name: 'mock-app' },
      vapidKey: VALID_VAPID,
      register: async (dev) => {
        assert.equal(dev.platform, pf.expectedPlatform);
        return { ok: true };
      },
      nav,
      win,
      notifications,
      messagingSdk,
      storage
    });
    assert.equal(res.ok, true, `${pf.name} must succeed`);
    assert.equal(swRegistered, 1, `${pf.name} must auto-register /sw.js when missing`);
  }
});

test('v6.11.83 [3/3] verifyLivePushSubscription detects dead/wiped subscription so PWA never shows fake Enabled', async () => {
  const pm = await loadEsm('src', 'PushManager.js');
  const dead = await pm.verifyLivePushSubscription({
    nav: {
      serviceWorker: {
        async getRegistration() {
          return { pushManager: { async getSubscription() { return null; } } };
        }
      }
    }
  });
  assert.deepEqual(dead, { checked: true, hasLiveSubscription: false });

  const live = await pm.verifyLivePushSubscription({
    nav: {
      serviceWorker: {
        async getRegistration() {
          return { pushManager: { async getSubscription() { return { endpoint: 'https://fcm.googleapis.com/fcm/send/ok' }; } } };
        }
      }
    }
  });
  assert.deepEqual(live, { checked: true, hasLiveSubscription: true });
});
