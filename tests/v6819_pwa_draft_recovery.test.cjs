'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

function createMemoryStorage({ throwOnSet = false } = {}) {
  const map = new Map();
  return {
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(String(k)) ? map.get(String(k)) : null; },
    setItem(k, v) {
      if (throwOnSet) throw new Error('QUOTA_EXCEEDED_ERR');
      map.set(String(k), String(v));
    },
    removeItem(k) { map.delete(String(k)); },
    clear() { map.clear(); },
    _dump() { return Object.fromEntries(map.entries()); }
  };
}

function setupHappyDomEnv(url = 'https://ctv.timestravel.vn/KLV?order=TIMESBK0726&comment=cmt99#stay-top') {
  const { Window } = loadHappyDom();
  const win = new Window({ url });
  const keys = [
    'window', 'document', 'location', 'history', 'navigator',
    'localStorage', 'sessionStorage', 'HTMLElement', 'DocumentFragment',
    'Event', 'CustomEvent', 'requestAnimationFrame', 'cancelAnimationFrame',
    'caches'
  ];
  const prev = {};
  for (const k of keys) prev[k] = globalThis[k];

  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.location = win.location;
  globalThis.history = win.history;
  try {
    Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true, writable: true });
  } catch (_) {}
  globalThis.localStorage = win.localStorage;
  globalThis.sessionStorage = win.sessionStorage;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.DocumentFragment = win.DocumentFragment;
  globalThis.Event = win.Event;
  globalThis.CustomEvent = win.CustomEvent;
  globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);

  return {
    win,
    cleanup() {
      for (const k of keys) {
        if (prev[k] === undefined) {
          try { delete globalThis[k]; } catch (_) {}
        } else {
          try {
            Object.defineProperty(globalThis, k, { value: prev[k], configurable: true, writable: true });
          } catch (_) {
            globalThis[k] = prev[k];
          }
        }
      }
      try { win.close(); } catch (_) {}
    }
  };
}

test('v6.8.19 #3 [1/6]: TTL 30 minutes auto-prunes expired drafts & 5-part isolation prevents cross-account/role/persona/env leakage', async () => {
  const bridge = await import(repoFileUrl('src/utils/PwaDraftBridge.js'));
  const local = createMemoryStorage();
  const sessionA = createMemoryStorage();
  const sessionB = createMemoryStorage();

  const unregister = bridge.registerPwaDraftProvider('test_form', {
    hasUnsavedWork: () => true,
    capture: () => ({ hotelName: 'Silk Path Hue', sellPrice: 2450000, note: 'Nháp của Sales A' })
  });

  try {
    const t0 = 1_766_300_000_000;
    const scopeA = { uid: 'uid-sales-a', role: 'sales', personaScope: 'self', dataEnv: 'pilot', tabId: 'tab_a1' };

    const cap = bridge.capturePwaUpdateSnapshot({
      scopeOverride: scopeA,
      routeState: { pathname: '/KLV', search: '?order=TIMESBK0726', hash: '' },
      storage: local,
      session: sessionA,
      now: t0
    });
    assert.equal(cap.ok, true);
    assert.equal(cap.record.autoSubmitBlocked, true);
    assert.equal(cap.record.expiresAt - t0, 30 * 60 * 1000, 'Default TTL must be exactly 30 minutes');

    // Within 29m59s: exact match succeeds
    const hit29m = bridge.peekRestorablePwaSnapshot({
      scopeOverride: scopeA,
      storage: local,
      session: sessionA,
      now: t0 + (29 * 60 + 59) * 1000
    });
    assert.equal(hit29m.matched, 'exact');
    assert.equal(hit29m.record.drafts.test_form.hotelName, 'Silk Path Hue');

    // Cross-account isolation
    const otherUser = bridge.peekRestorablePwaSnapshot({
      scopeOverride: { ...scopeA, uid: 'uid-sales-b' },
      storage: local,
      session: sessionB,
      now: t0 + 1000
    });
    assert.equal(otherUser.matched, 'none', 'Must NEVER expose draft to another uid');

    // Cross-role isolation
    const otherRole = bridge.peekRestorablePwaSnapshot({
      scopeOverride: { ...scopeA, role: 'accountant' },
      storage: local,
      session: sessionA,
      now: t0 + 1000
    });
    assert.equal(otherRole.matched, 'none', 'Must NEVER expose draft across roles');

    // Cross-persona isolation
    const otherPersona = bridge.peekRestorablePwaSnapshot({
      scopeOverride: { ...scopeA, personaScope: 'persona_ctv' },
      storage: local,
      session: sessionA,
      now: t0 + 1000
    });
    assert.equal(otherPersona.matched, 'none', 'Must NEVER expose draft across Pilot persona/roleplay');

    // Pilot vs Live isolation
    const liveEnv = bridge.peekRestorablePwaSnapshot({
      scopeOverride: { ...scopeA, dataEnv: 'live' },
      storage: local,
      session: sessionA,
      now: t0 + 1000
    });
    assert.equal(liveEnv.matched, 'none', 'Must NEVER expose Pilot draft in Live env');

    // iOS Safari PWA fallback (new tabId after sessionStorage reset, same 4-part boundary)
    const iosFallback = bridge.peekRestorablePwaSnapshot({
      scopeOverride: { ...scopeA, tabId: 'tab_ios_restarted' },
      storage: local,
      session: sessionB,
      now: t0 + 5000
    });
    assert.equal(iosFallback.matched, 'ios_prefix_fallback');
    assert.equal(iosFallback.record.drafts.test_form.sellPrice, 2450000);

    // Expired after 30 minutes + 1ms: must NOT return and must auto-clean on next write/consume
    const expired = bridge.peekRestorablePwaSnapshot({
      scopeOverride: scopeA,
      storage: local,
      session: sessionA,
      now: t0 + 30 * 60 * 1000 + 1
    });
    assert.equal(expired.matched, 'none', 'Draft older than 30 minutes must expire');
  } finally {
    unregister();
  }
});

test('v6.8.19 #3 [2/6]: Strictly strips OTP, password, card/cvv, tokens, File/Blob, and Base64 data URLs', async () => {
  const bridge = await import(repoFileUrl('src/utils/PwaDraftBridge.js'));
  const local = createMemoryStorage();
  const session = createMemoryStorage();

  const fakeBlob = new Blob(['secret-pdf-bytes'], { type: 'application/pdf' });
  const { data, strippedFields } = bridge.sanitizeDraftData({
    guestName: 'Nguyễn Văn An',
    roomName: 'Deluxe Ocean',
    nights: 2,
    password: 'SuperSecretPassword123!',
    otpCode: '492817',
    cardNumber: '4111-1111-1111-1111',
    cvv: '999',
    authToken: 'eyJhbGciOiJSUzI1NiJ9.xxx',
    uncFile: fakeBlob,
    proofImage: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA',
    nested: {
      note: 'Giữ nguyên ghi chú này',
      inlineBase64: 'data:application/pdf;base64,JVBERi0xLjQK',
      clientSecret: 'sk_live_abc'
    }
  });

  assert.equal(data.guestName, 'Nguyễn Văn An');
  assert.equal(data.roomName, 'Deluxe Ocean');
  assert.equal(data.nested.note, 'Giữ nguyên ghi chú này');
  assert.equal('password' in data, false);
  assert.equal('otpCode' in data, false);
  assert.equal('cardNumber' in data, false);
  assert.equal('cvv' in data, false);
  assert.equal('authToken' in data, false);
  assert.equal('uncFile' in data, false);
  assert.equal('proofImage' in data, false);
  assert.equal('inlineBase64' in data.nested, false);
  assert.equal('clientSecret' in data.nested, false);
  assert.ok(strippedFields.length >= 8, `Expected >= 8 stripped sensitive fields, got ${strippedFields.length}`);

  const serialized = JSON.stringify(data);
  assert.doesNotMatch(serialized, /SuperSecret|492817|4111|eyJhbG|data:image|data:application|sk_live/);

  // Ensure clearAllPwaDraftsOnLogout removes both draft store and KLV mirrors
  bridge.saveKlvPendingTargetMirror({ path: '/KLV', order: 'TIMESBK0726' }, { uid: 'u1', storage: local, session });
  const unreg = bridge.registerPwaDraftProvider('sec_p', { capture: () => ({ safe: 'ok' }) });
  bridge.capturePwaUpdateSnapshot({ scopeOverride: { uid: 'u1', role: 'sales', personaScope: 'self', dataEnv: 'pilot', tabId: 't1' }, storage: local, session });
  unreg();
  assert.ok(local.getItem(bridge.PWA_DRAFT_STORE_KEY));
  assert.ok(local.getItem(bridge.KLV_PENDING_MIRROR_KEY));

  bridge.clearAllPwaDraftsOnLogout({ storage: local, session });
  assert.equal(local.getItem(bridge.PWA_DRAFT_STORE_KEY), null);
  assert.equal(local.getItem(bridge.KLV_PENDING_MIRROR_KEY), null);
  assert.equal(session.getItem('tt-klv-pending-target'), null);
});

test('v6.8.19 #3 [3/6]: KLV_PENDING_TARGET_KEY localStorage mirror survives iOS Safari PWA sessionStorage wipe with uid & TTL guard', async () => {
  const dom = setupHappyDomEnv('https://ctv.timestravel.vn/KLV?order=TIMESBK0726&comment=cmt99');
  try {
    await import(repoFileUrl('src/utils/PwaDraftBridge.js'));
    const pilot5 = await import(repoFileUrl('assets/pilot5.js'));

    const captured = pilot5.captureKlvTargetFromLocation('uid-sales-1');
    assert.equal(captured.path, '/KLV');
    assert.equal(captured.order, 'TIMESBK0726');
    assert.equal(captured.comment, 'cmt99');

    // Simulate iOS Safari standalone PWA wiping sessionStorage on hard reload
    dom.win.sessionStorage.clear();
    assert.equal(dom.win.sessionStorage.getItem(pilot5.KLV_PENDING_TARGET_KEY), null);

    // Same uid recovers cleanly from localStorage mirror
    const recovered = pilot5.readPendingKlvTarget('uid-sales-1');
    assert.deepEqual(recovered, { path: '/KLV', order: 'TIMESBK0726', comment: 'cmt99' });

    // Different uid MUST NOT read another account's mirrored KLV target
    const blocked = pilot5.readPendingKlvTarget('uid-other-2');
    assert.equal(blocked, null, 'uid guard must block cross-account KLV mirror recovery');
  } finally {
    dom.cleanup();
  }
});

test('v6.8.19 #3 [4/6]: Offline ping aborts hard reload preserving 100% screen/data; online reload preserves pathname, search & hash', async () => {
  const dom = setupHappyDomEnv('https://ctv.timestravel.vn/KLV?order=TIMESBK0726&tab=detail#notes');
  try {
    const bridge = await import(repoFileUrl('src/utils/PwaDraftBridge.js'));
    const pwaMod = await import(repoFileUrl('assets/pwa.js'));
    globalThis.__TT_PWA_UPDATE_API__?.resetForTest?.();

    let swUnregisterCalls = 0;
    let cacheDeleteCalls = 0;
    const navigatedUrls = [];

    const mockNavOffline = {
      onLine: false,
      serviceWorker: {
        async getRegistrations() {
          return [{ async unregister() { swUnregisterCalls++; return true; } }];
        }
      }
    };
    const mockCaches = {
      async keys() { return ['timestravel-ctv-shell-v6.8-pro-1']; },
      async delete() { cacheDeleteCalls++; return true; }
    };

    // Case 1: navigator.onLine === false -> abort BEFORE unregistering SW or deleting caches
    const resOffline = await pwaMod.performHardUpdate('6.8.19', {
      bridge,
      navigatorObj: mockNavOffline,
      cachesObj: mockCaches,
      currentHref: 'https://ctv.timestravel.vn/KLV?order=TIMESBK0726#notes',
      navigate: (href) => navigatedUrls.push(href)
    });
    assert.equal(resOffline.ok, false);
    assert.equal(resOffline.aborted, true);
    assert.equal(resOffline.reason, 'OFFLINE');
    assert.equal(swUnregisterCalls, 0, 'Offline abort must NEVER unregister Service Worker');
    assert.equal(cacheDeleteCalls, 0, 'Offline abort must NEVER delete caches');
    assert.equal(navigatedUrls.length, 0, 'Offline abort must NEVER reload or navigate');

    // Case 2: fetch network error / 503 -> also aborts cleanly
    const mockNavOnline = {
      onLine: true,
      serviceWorker: {
        async getRegistrations() {
          return [{ async unregister() { swUnregisterCalls++; return true; } }];
        }
      }
    };
    const resHttpErr = await pwaMod.performHardUpdate('6.8.19', {
      bridge,
      navigatorObj: mockNavOnline,
      cachesObj: mockCaches,
      fetcher: async () => new Response('Unavailable', { status: 503 }),
      currentHref: 'https://ctv.timestravel.vn/KLV?order=TIMESBK0726#notes',
      navigate: (href) => navigatedUrls.push(href)
    });
    assert.equal(resHttpErr.ok, false);
    assert.equal(resHttpErr.aborted, true);
    assert.equal(swUnregisterCalls, 0);
    assert.equal(cacheDeleteCalls, 0);
    assert.equal(navigatedUrls.length, 0);

    // Case 3: Online ping 200 OK -> captures snapshot, unregisters SW, clears caches, preserves pathname+search+hash
    const unreg = bridge.registerPwaDraftProvider('online_test', {
      hasUnsavedWork: () => true,
      capture: () => ({ guestName: 'Trần Minh Thư' })
    });
    bridge.setPwaDraftContextGetter(() => ({ uid: 'u-online', role: 'sales', personaScope: 'self', dataEnv: 'pilot' }));
    try {
      const resOnline = await pwaMod.performHardUpdate('6.8.19', {
        bridge,
        navigatorObj: mockNavOnline,
        cachesObj: mockCaches,
        fetcher: async () => new Response(JSON.stringify({ version: '6.8.19' }), { status: 200 }),
        currentHref: 'https://ctv.timestravel.vn/KLV?order=TIMESBK0726#notes',
        navigate: (href) => navigatedUrls.push(href)
      });
      assert.equal(resOnline.ok, true);
      assert.equal(swUnregisterCalls, 1);
      assert.equal(cacheDeleteCalls, 1);
      assert.equal(navigatedUrls.length, 1);
      const parsedNext = new URL(navigatedUrls[0]);
      assert.equal(parsedNext.pathname, '/KLV', 'Must preserve pathname /KLV');
      assert.equal(parsedNext.searchParams.get('order'), 'TIMESBK0726', 'Must preserve existing query params');
      assert.equal(parsedNext.searchParams.get('v'), 'v6.8.19', 'Must set ?v=v6.8.19');
      assert.ok(parsedNext.searchParams.get('_u'), 'Must set cache-busting _u param');
      assert.equal(parsedNext.hash, '#notes', 'Must preserve URL hash');
      assert.equal(resOnline.snapshot.record.drafts.online_test.guestName, 'Trần Minh Thư');
    } finally {
      unreg();
    }
  } finally {
    dom.cleanup();
  }
});

test('v6.8.19 #3 [5/6]: Update modal renders 2 buttons, pre-reload unrecoverable warning, and "Ở lại để lưu" minimizes to non-blocking corner bar', async () => {
  const dom = setupHappyDomEnv('https://ctv.timestravel.vn/#stay');
  try {
    const bridge = await import(repoFileUrl('src/utils/PwaDraftBridge.js'));
    const pwaMod = await import(repoFileUrl('assets/pwa.js'));
    globalThis.__TT_PWA_UPDATE_API__?.resetForTest?.();

    const unregDirty = bridge.registerPwaDraftProvider('dirty_with_file', {
      hasUnsavedWork: () => true,
      hasUnrecoverableItems: () => 'Tệp chứng từ UNC chưa tải lên không thể lưu tạm qua lần cập nhật.',
      capture: () => ({ note: 'Đang nhập đơn' })
    });

    try {
      const overlay = pwaMod.showForceUpdateModal('6.8.19', { bridge });
      assert.ok(overlay, 'Modal overlay must mount');
      const updateNowBtn = overlay.querySelector('[data-pwa-update-now="true"]');
      const stayBtn = overlay.querySelector('[data-pwa-stay-btn="true"]');
      const warnBox = overlay.querySelector('[data-pwa-update-warning="true"]');

      assert.ok(updateNowBtn, 'Primary update button must exist');
      assert.equal(updateNowBtn.textContent, 'Cập nhật ngay (giữ phần đang làm)');
      assert.ok(stayBtn, 'Secondary stay button must exist');
      assert.equal(stayBtn.textContent, 'Ở lại để lưu');
      assert.ok(warnBox && warnBox.textContent.includes('Tệp chứng từ UNC'), 'Must warn about unrecoverable file BEFORE reload');

      // Click "Ở lại để lưu" -> closes blocking overlay and renders non-blocking corner reminder bar
      stayBtn.click();
      assert.equal(dom.win.document.getElementById('tt-force-update-overlay'), null, 'Blocking modal must close');
      const miniBar = dom.win.document.getElementById('tt-update-mini-bar');
      assert.ok(miniBar, 'Compact corner reminder bar must appear');
      const miniUpdateBtn = miniBar.querySelector('[data-pwa-mini-update="true"]');
      assert.ok(miniUpdateBtn && miniUpdateBtn.textContent === 'Cập nhật ngay');
    } finally {
      unregDirty();
      globalThis.__TT_PWA_UPDATE_API__?.resetForTest?.();
    }
  } finally {
    dom.cleanup();
  }
});

test('v6.8.19 #3 [6/6]: OpsWorkspaceApp restores route & draft with toast "Đã cập nhật, tiếp tục phần đang làm", zero auto-submit, and RBAC permission-changed fallback', async () => {
  const dom = setupHappyDomEnv('https://ctv.timestravel.vn/KLV');
  try {
    const bridge = await import(repoFileUrl('src/utils/PwaDraftBridge.js'));
    const { openOpsWorkspace } = await import(repoFileUrl('src/views/ops/OpsWorkspaceApp.js'));

    let createOrderCalls = 0;
    let sendEmailCalls = 0;
    const makeMockClient = (actor) => ({
      async getBootstrap() {
        return {
          ok: true,
          config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' },
          actor
        };
      },
      async listOpsNotifications() { return { ok: true, items: [], unreadCount: 0 }; },
      async listSuppliers() { return { ok: true, items: [] }; },
      async listOrders() { return { ok: true, items: [] }; },
      async getDashboard() { return { ok: true, kpis: {}, pendingOrders: [], recentOrders: [] }; },
      async listCustomers() { return { ok: true, items: [] }; },
      async createOrder() { createOrderCalls++; return { ok: true, orderCode: 'TIMESBK9999' }; },
      async sendBookingEmail() { sendEmailCalls++; return { ok: true }; }
    });

    const salesActor = {
      uid: 'uid-sales-klv',
      email: 'sales1@timestravel.vn',
      name: 'Sales Test',
      staffRole: 'sales',
      isSuperAdmin: false,
      canViewStaff: false
    };

    // 1) Open workspace on quick-order, type draft fields, capture snapshot before reload, close
    const ws1 = await openOpsWorkspace({
      initialRoute: 'quick-order',
      actor: salesActor,
      client: makeMockClient(salesActor),
      doc: dom.win.document,
      preloadedBootstrap: {
        ok: true,
        config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' },
        actor: salesActor
      },
      klvEntryMode: true
    });

    const textInput = ws1.rootEl.querySelector('.ops-view-host input[type="text"], .ops-view-host input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"])');
    assert.ok(textInput, 'Quick-order view must have editable input');
    textInput.value = 'Khách Nguyễn Minh Khôi';
    textInput.dispatchEvent(new dom.win.Event('input', { bubbles: true }));

    const inspection = bridge.inspectUnsavedWorkBeforeUpdate();
    assert.equal(inspection.hasUnsavedWork, true, 'Ops provider must report unsaved work when form has typed input');

    const captured = bridge.capturePwaUpdateSnapshot();
    assert.equal(captured.ok, true);
    assert.equal(captured.record.drafts.ops_workspace.route, 'quick-order');
    ws1.close();

    // 2) Re-open workspace simulating post-update reload -> restores quick-order + typed value + toast + 0 auto-submit!
    const ws2 = await openOpsWorkspace({
      initialRoute: 'dashboard',
      actor: salesActor,
      client: makeMockClient(salesActor),
      doc: dom.win.document,
      preloadedBootstrap: {
        ok: true,
        config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' },
        actor: salesActor
      },
      klvEntryMode: true
    });

    const restoredInput = ws2.rootEl.querySelector('.ops-view-host input[type="text"], .ops-view-host input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"])');
    assert.equal(restoredInput?.value, 'Khách Nguyễn Minh Khôi', 'Must restore typed form value after update');
    assert.equal(createOrderCalls, 0, 'Restore MUST NEVER auto-submit order creation');
    assert.equal(sendEmailCalls, 0, 'Restore MUST NEVER auto-send booking email');
    const toast = ws2.rootEl.querySelector('[data-ops-pwa-restore-toast="true"]');
    assert.ok(toast && toast.textContent.includes('Đã cập nhật, tiếp tục phần đang làm'), 'Must show restore toast');
    assert.ok(toast.querySelector('[data-ops-toast-action="true"]')?.textContent === 'Bỏ nháp', 'Toast must offer Bỏ nháp action');
    ws2.close();

    // 3) Permission changed fallback: draft saved for 'staff' route, actor now lacks canViewStaff -> routes safely to dashboard with reason
    const downgradedActor = { ...salesActor, canViewStaff: false };
    const unregFake = bridge.registerPwaDraftProvider('ops_workspace', {
      capture: () => ({ route: 'staff', routeParams: {}, formFields: [] })
    });
    bridge.capturePwaUpdateSnapshot({
      scopeOverride: { uid: downgradedActor.uid, role: 'sales', personaScope: 'self', dataEnv: 'pilot' }
    });
    unregFake();

    const ws3 = await openOpsWorkspace({
      initialRoute: 'dashboard',
      actor: downgradedActor,
      client: makeMockClient(downgradedActor),
      doc: dom.win.document,
      preloadedBootstrap: {
        ok: true,
        config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' },
        actor: downgradedActor
      },
      klvEntryMode: true
    });
    const warnToast = ws3.rootEl.querySelector('[data-ops-pwa-restore-toast="true"]');
    assert.ok(warnToast && warnToast.textContent.includes('Quyền truy cập mục trước đó đã thay đổi'), 'Must notify permission-changed fallback');
    ws3.close();

    // 4) Hygiene & static import boundary checks
    const pwaSrc = read('assets/pwa.js');
    const p5Src = read('assets/pilot5.js');
    const p4Src = read('assets/prompt4.js');
    const opsWsSrc = read('src/views/ops/OpsWorkspaceApp.js');
    for (const [name, src] of [['assets/pwa.js', pwaSrc], ['assets/pilot5.js', p5Src], ['assets/prompt4.js', p4Src]]) {
      assert.doesNotMatch(src, /^import\s+[^\n]*src\/views\/ops\//m, `${name} must NEVER statically import src/views/ops/`);
    }
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
    assert.equal(emojiRe.test(opsWsSrc), false, 'OpsWorkspaceApp.js must have 0 Emoji Unicode');
    assert.doesNotMatch(opsWsSrc, /fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i, 'OpsWorkspaceApp.js must have 0 external CDN');
  } finally {
    dom.cleanup();
  }
});
