'use strict';

/**
 * Times Travel CTV v6.11.62 (Thẻ 35 — Đợt 3/5, M35.10):
 *  1. Topbar cleanup (Desktop 1366x768 & Mobile): removes wide pushChipBtn from .ops-topbar-right,
 *     keeps existing Bell + Quản lý + email chip + Về Cổng CTV, keeps Bell popover free of push controls.
 *  2. Moves Web Push opt-in into "Quản lý -> Thông báo điện thoại" for BOTH Sales (including minimal RBAC)
 *     and Quản trị/Founder without expanding Sales admin permissions.
 *  3. Preserves [data-ops-push-btn="1"] and [data-ops-push-note="1"] contracts (v61159), one-time opt-in
 *     per device with clear "Đã bật" / "Chưa bật" status badge, shared-device UID isolation, and Fail-Closed
 *     states (missing FCM_WEB_PUSH_VAPID_KEY, iOS non-standalone guide, denied permission).
 *  4. PushManager.js helpers (fetchWebPushConfig reachable flag, fetchOpsPushDeviceStatus,
 *     getLocalPushDeviceSnapshot, unregisterOpsPushDevice) + Zero-KB CTV isolation.
 *  5. CSS Desktop 1366x768 no-clip / no-overlap topbar rules + Mobile <=767px untouched + ZERO Unicode Emoji.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

async function waitFor(fn, { timeout = 2500, step = 15, label = 'condition' } = {}) {
  const started = Date.now();
  for (;;) {
    let val;
    try { val = fn(); } catch (_) { val = false; }
    if (val) return val;
    if (Date.now() - started > timeout) throw new Error(`waitFor timeout: ${label}`);
    await tick(step);
  }
}

function withDom(fn, { width = 1366, height = 768 } = {}) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = [
      'window', 'document', 'location', 'navigator', 'Event', 'Node',
      'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent',
      'sessionStorage', 'localStorage'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: win.document, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'location', { value: win.location, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'navigator', {
      value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/136.0.0.0', platform: 'Win32' },
      configurable: true,
      writable: true
    });
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage']) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

function makeMockClient(actor, configOverride = {}) {
  return {
    async getBootstrap() {
      return {
        ok: true,
        actor,
        config: { activeDataEnv: 'live', gmailSendMode: 'live', ...configOverride }
      };
    },
    async listOpsNotifications() {
      return { ok: true, notifications: [], unreadCount: 1 };
    },
    async listUnifiedCtvRequests() {
      return { ok: true, items: [], counts: { actionableCount: 0 } };
    },
    async checkOverdueCtvRequests30m() {
      return { ok: true, overdueCount: 0 };
    },
    async fetchCatalogIndex() {
      return [];
    },
    async getWorkspaceDashboard() {
      return { ok: true, viewRole: actor.isSuperAdmin ? 'founder' : 'sales', todoCounts: {} };
    },
    async getRoleDashboardV696() {
      return { ok: true, roleKey: actor.isSuperAdmin ? 'founder' : 'sales', financialSummary: {}, profitSummary: {}, actionQueue: {}, serviceCalendar: { days: {} } };
    }
  };
}

test('v6.11.62 M35.10 [1/5] Topbar removes pushChipBtn & bell popover stays clean; Quản lý -> Thông báo điện thoại works for Quản trị & Sales (zero extra admin perms)', withDom(async (win, doc) => {
  const { openOpsWorkspace } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  // 1) Admin / Founder at 1366x768
  const adminActor = {
    uid: 'uid_admin_1',
    email: 'book.timestravel@gmail.com',
    name: 'Quản trị',
    staffRole: 'super_admin',
    isSuperAdmin: true,
    canViewStaff: true
  };
  let adminEnableCalls = 0;
  const adminHandle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: adminActor,
    pollActiveMs: 60000,
    getToken: async () => 'tok-admin',
    firebaseApp: { name: 'mock-app' },
    pushApi: {
      PUSH_TOKEN_STORAGE_KEY: 'tt_ops_push_token_v1',
      PUSH_BOUND_UID_STORAGE_KEY: 'tt_push_bound_uid_v1',
      supportPush: () => ({ ok: true, platform: 'web', permission: 'default' }),
      fetchWebPushConfig: async () => ({ enabled: true, vapidPublicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFg', mode: 'configured', reachable: true }),
      enablePush: async () => {
        adminEnableCalls += 1;
        return { ok: true, platform: 'web', message: 'Thiết bị này đã bật thông báo điện thoại. Chuông Web và email vẫn hoạt động độc lập.' };
      }
    },
    client: makeMockClient(adminActor)
  });

  await waitFor(() => adminHandle.rootEl.querySelector('[data-ops-push-btn="1"]')?.getAttribute('data-push-state') === 'default', { label: 'admin push button ready' });

  const topbarRight = adminHandle.rootEl.querySelector('.ops-topbar-right');
  const manageWrap = adminHandle.rootEl.querySelector('.ops-manage-wrap');
  const managePop = adminHandle.rootEl.querySelector('.ops-manage-pop');
  const notiPop = adminHandle.rootEl.querySelector('.ops-noti-pop');

  // Direct child of topbarRight MUST NOT contain push button; Bell exists; Bell popover has NO push panel
  assert.equal(topbarRight.querySelector(':scope > [data-ops-push-btn="1"]'), null, 'Topbar MUST NOT have standalone push button');
  assert.equal(topbarRight.querySelector('.ops-push-chip-btn'), null, 'Old .ops-push-chip-btn MUST be removed');
  assert.ok(topbarRight.querySelector('[data-ops-noti-bell="true"]'), 'Topbar MUST retain notification bell');
  assert.equal(notiPop.querySelector('[data-ops-push-btn="1"]'), null, 'Bell popover stays independent from push opt-in');
  assert.equal(manageWrap.hidden, false, 'Quản lý menu visible for Quản trị');

  // All 5 desktop primary nav tabs + Yêu cầu CTV present with full untruncated Vietnamese text
  const navLabels = Array.from(adminHandle.rootEl.querySelectorAll('.ops-desktop-nav .ops-nav-btn')).map((b) => b.textContent.trim());
  assert.deepEqual(navLabels, ['Dashboard', 'Nhà cung cấp', 'Đơn hàng', 'Tạo nhanh', 'Tài chính']);
  assert.equal(adminHandle.rootEl.querySelector('.ops-ctv-req-nav-btn').hidden, false);

  // Inside Quản lý -> Thông báo điện thoại: initial state Chưa bật -> click -> Đã bật (1-time opt-in)
  const pushBox = managePop.querySelector('[data-ops-manage-push="1"]');
  const pushBtn = managePop.querySelector('[data-ops-push-btn="1"]');
  const pushBadge = managePop.querySelector('[data-ops-push-status-badge="1"]');
  assert.ok(pushBox && pushBtn && pushBadge, 'Thông báo điện thoại box must live inside .ops-manage-pop');
  assert.match(pushBox.textContent, /Thông báo điện thoại/);
  assert.equal(pushBadge.textContent.trim(), 'Chưa bật');
  assert.equal(pushBtn.disabled, false);

  pushBtn.click();
  await waitFor(() => adminEnableCalls === 1 && pushBtn.getAttribute('data-push-state') === 'enabled', { label: 'admin push enabled' });
  assert.equal(pushBadge.textContent.trim(), 'Đã bật');
  assert.equal(pushBtn.textContent.trim(), 'Đã bật thông báo');
  assert.equal(pushBtn.disabled, true, 'Button disabled after enabling once on this device');
  adminHandle.close();

  // 2) Restricted Sales (78-col checkbox RBAC with minimal permissions — 0 admin routes!)
  const restrictedSales = {
    uid: 'uid_sales_min',
    email: 'sales.min@timestravel.vn',
    name: 'Minh Sales',
    staffRole: 'sales',
    isSales: true,
    rbacSource: 'phan_quyen_78col_a_bz',
    canCreateEditOrder: true,
    canViewStaff: false,
    canViewTechnicalAdmin: false,
    canExportReports: false,
    canApproveCommission: false
  };
  let salesEnableCalls = 0;
  const salesHandle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: restrictedSales,
    pollActiveMs: 60000,
    getToken: async () => 'tok-sales',
    firebaseApp: { name: 'mock-app' },
    pushApi: {
      PUSH_TOKEN_STORAGE_KEY: 'tt_ops_push_token_v1',
      PUSH_BOUND_UID_STORAGE_KEY: 'tt_push_bound_uid_v1',
      supportPush: () => ({ ok: true, platform: 'web', permission: 'default' }),
      fetchWebPushConfig: async () => ({ enabled: true, vapidPublicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFg', mode: 'configured', reachable: true }),
      enablePush: async () => {
        salesEnableCalls += 1;
        return { ok: true, platform: 'web', message: 'Đã bật thông báo điện thoại.' };
      }
    },
    client: makeMockClient(restrictedSales)
  });

  await waitFor(() => salesHandle.rootEl.querySelector('.ops-manage-pop [data-ops-push-btn="1"]')?.getAttribute('data-push-state') === 'default', { label: 'sales push ready' });

  const sManageWrap = salesHandle.rootEl.querySelector('.ops-manage-wrap');
  const sManagePop = salesHandle.rootEl.querySelector('.ops-manage-pop');
  assert.equal(sManageWrap.hidden, false, 'Quản lý menu MUST be visible for Sales');
  assert.equal(salesHandle.rootEl.querySelector('.ops-topbar-right > [data-ops-push-btn="1"]'), null, 'Sales topbar MUST NOT have standalone push button');

  // Verify Sales gets ZERO extra admin routes
  assert.equal(sManagePop.querySelector('[data-manage-route="staff"]'), null, 'Sales MUST NOT gain staff route');
  assert.equal(sManagePop.querySelector('[data-manage-route="go-live"]'), null, 'Sales MUST NOT gain go-live route');
  assert.equal(sManagePop.querySelector('[data-manage-route="kpi"]'), null, 'Sales MUST NOT gain kpi route');

  // Verify Sales can enable Thông báo điện thoại in Quản lý menu
  const sPushBtn = sManagePop.querySelector('[data-ops-push-btn="1"]');
  const sPushBadge = sManagePop.querySelector('[data-ops-push-status-badge="1"]');
  assert.equal(sPushBadge.textContent.trim(), 'Chưa bật');
  sPushBtn.click();
  await waitFor(() => salesEnableCalls === 1 && sPushBtn.getAttribute('data-push-state') === 'enabled', { label: 'sales push enabled' });
  assert.equal(sPushBadge.textContent.trim(), 'Đã bật');
  assert.equal(sPushBtn.textContent.trim(), 'Đã bật thông báo');
  salesHandle.close();
}));

test('v6.11.62 M35.10 [2/5] Fail-Closed states: missing FCM_WEB_PUSH_VAPID_KEY, iOS non-standalone guide, denied permission & shared-device UID isolation', withDom(async (win, doc) => {
  const { openOpsWorkspace } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const salesActor = { uid: 'uid_s_fc', email: 'sales.fc@timestravel.vn', name: 'Sales FC', staffRole: 'sales', isSales: true };

  // A) Server missing FCM_WEB_PUSH_VAPID_KEY -> Fail-Closed "Chưa cấu hình"
  const unconfHandle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: salesActor,
    pollActiveMs: 60000,
    getToken: async () => 'tok-fc',
    pushApi: {
      supportPush: () => ({ ok: true, platform: 'web', permission: 'default' }),
      fetchWebPushConfig: async () => ({ enabled: false, vapidPublicKey: '', mode: 'not_configured', reachable: true }),
      enablePush: async () => ({ ok: false, reason: 'PUSH_NOT_CONFIGURED', message: 'Thiếu FCM_WEB_PUSH_VAPID_KEY' })
    },
    client: makeMockClient(salesActor)
  });

  await waitFor(() => unconfHandle.rootEl.querySelector('[data-ops-push-btn="1"]')?.getAttribute('data-push-state') === 'not_configured', { label: 'not_configured state' });
  assert.equal(unconfHandle.rootEl.querySelector('[data-ops-push-status-badge="1"]').textContent.trim(), 'Chưa cấu hình');
  assert.match(unconfHandle.rootEl.querySelector('[data-ops-push-note="1"]').textContent, /FCM_WEB_PUSH_VAPID_KEY/);
  assert.match(unconfHandle.rootEl.querySelector('[data-ops-push-note="1"]').textContent, /Chuông Web và email/);
  unconfHandle.close();

  // B) iOS Safari (not added to Home Screen) -> guides user to Add to Home Screen & keeps managePop open on click
  const iosHandle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: salesActor,
    pollActiveMs: 60000,
    pushApi: {
      supportPush: () => ({
        ok: false,
        reason: 'IOS_HOME_SCREEN_REQUIRED',
        platform: 'ios',
        message: 'Trên iPhone/iPad (iOS 16.4+), bấm Chia sẻ -> Thêm vào MH chính, mở App Times Travel từ màn hình chính rồi vào Quản lý -> Thông báo điện thoại để bật.'
      })
    },
    client: makeMockClient(salesActor)
  });
  await waitFor(() => iosHandle.rootEl.querySelector('[data-ops-push-btn="1"]')?.getAttribute('data-push-state') === 'ios_guide', { label: 'ios_guide state' });
  assert.equal(iosHandle.rootEl.querySelector('[data-ops-push-status-badge="1"]').textContent.trim(), 'Chưa bật');
  assert.match(iosHandle.rootEl.querySelector('[data-ops-push-note="1"]').textContent, /Thêm vào MH chính/);
  iosHandle.rootEl.querySelector('[data-ops-push-btn="1"]').click();
  await tick(20);
  assert.equal(iosHandle.rootEl.querySelector('.ops-manage-pop').hidden, false, 'Clicking iOS guide keeps Quản lý popover open');
  assert.equal(iosHandle.rootEl.querySelector('.ops-noti-pop').hidden, true, 'Bell popover stays closed');
  iosHandle.close();

  // C) Shared-device UID isolation: token bound to uid_other MUST NOT show Đã bật for uid_s_fc
  win.localStorage.setItem('tt_ops_push_token_v1', 'fcm-token-of-other-user-1234567890');
  win.localStorage.setItem('tt_push_bound_uid_v1', 'uid_other_user');
  const sharedHandle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: salesActor,
    pollActiveMs: 60000,
    pushApi: {
      PUSH_TOKEN_STORAGE_KEY: 'tt_ops_push_token_v1',
      PUSH_BOUND_UID_STORAGE_KEY: 'tt_push_bound_uid_v1',
      supportPush: () => ({ ok: true, platform: 'web', permission: 'granted' })
    },
    client: makeMockClient(salesActor)
  });
  await waitFor(() => sharedHandle.rootEl.querySelector('[data-ops-push-status-badge="1"]'), { label: 'shared status badge' });
  await tick(40);
  assert.equal(sharedHandle.rootEl.querySelector('[data-ops-push-btn="1"]').getAttribute('data-push-state'), 'default');
  assert.equal(sharedHandle.rootEl.querySelector('[data-ops-push-status-badge="1"]').textContent.trim(), 'Chưa bật');
  sharedHandle.close();
}));

test('v6.11.62 M35.10 [3/5] PushManager.js helpers: fetchWebPushConfig reachable, fetchOpsPushDeviceStatus, getLocalPushDeviceSnapshot & Zero-KB CTV isolation', async () => {
  const pushMgr = await importEsm('src', 'PushManager.js');

  // 1) fetchWebPushConfig distinguishes reachable not_configured vs network failure
  const unconfRes = await pushMgr.fetchWebPushConfig({
    idToken: 'tok-1',
    fetcher: async () => new Response(JSON.stringify({ ok: true, webPush: { enabled: false, vapidPublicKey: '', mode: 'not_configured' } }), { status: 200 })
  });
  assert.equal(unconfRes.enabled, false);
  assert.equal(unconfRes.reachable, true);
  assert.equal(unconfRes.mode, 'not_configured');

  const offlineRes = await pushMgr.fetchWebPushConfig({
    idToken: 'tok-1',
    fetcher: async () => { throw new Error('network down'); }
  });
  assert.equal(offlineRes.enabled, false);
  assert.equal(offlineRes.reachable, false);

  // 2) fetchOpsPushDeviceStatus calls /api/ops-push directly with Bearer token
  const statusCalls = [];
  const devStatus = await pushMgr.fetchOpsPushDeviceStatus({
    idToken: 'tok-2',
    fetcher: async (url, init) => {
      statusCalls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({
        ok: true,
        webPushConfigured: true,
        activeDeviceCount: 2,
        maxDevicesPerUid: 6,
        devices: [{ tokenHash: 'h1', platform: 'ios' }]
      }), { status: 200 });
    }
  });
  assert.equal(statusCalls[0].url, '/api/ops-push');
  assert.equal(statusCalls[0].body.action, 'device_status');
  assert.equal(statusCalls[0].headers.Authorization, 'Bearer tok-2');
  assert.equal(devStatus.ok, true);
  assert.equal(devStatus.webPushConfigured, true);
  assert.equal(devStatus.activeDeviceCount, 2);

  // 3) getLocalPushDeviceSnapshot + unregisterOpsPushDevice clears both storage keys
  const mem = new Map([
    [pushMgr.PUSH_TOKEN_STORAGE_KEY, 'tok-device-abc12345678901234567890'],
    [pushMgr.PUSH_BOUND_UID_STORAGE_KEY, 'uid_sales_1']
  ]);
  const fakeStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k)
  };
  const snapSame = pushMgr.getLocalPushDeviceSnapshot({
    nav: { userAgent: 'Mozilla/5.0 Chrome/136', serviceWorker: {} },
    win: { isSecureContext: true, PushManager: {} },
    notifications: { permission: 'granted', requestPermission: async () => 'granted' },
    storage: fakeStorage,
    expectedUid: 'uid_sales_1'
  });
  assert.equal(snapSame.enabledOnThisDevice, true);
  assert.equal(snapSame.statusLabel, 'Đã bật');

  const snapOther = pushMgr.getLocalPushDeviceSnapshot({
    nav: { userAgent: 'Mozilla/5.0 Chrome/136', serviceWorker: {} },
    win: { isSecureContext: true, PushManager: {} },
    notifications: { permission: 'granted', requestPermission: async () => 'granted' },
    storage: fakeStorage,
    expectedUid: 'uid_sales_2'
  });
  assert.equal(snapOther.enabledOnThisDevice, false);
  assert.equal(snapOther.statusLabel, 'Chưa bật');

  await pushMgr.unregisterOpsPushDevice({
    idToken: 'tok-2',
    storage: fakeStorage,
    fetcher: async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
  });
  assert.equal(mem.has(pushMgr.PUSH_TOKEN_STORAGE_KEY), false);
  assert.equal(mem.has(pushMgr.PUSH_BOUND_UID_STORAGE_KEY), false);

  // 4) Zero-KB CTV Isolation: src/PushManager.js MUST NOT import OpsClient or src/views/ops/*
  const pushSrc = read('src', 'PushManager.js');
  assert.doesNotMatch(pushSrc, /^\s*import\s+[^;]*?(?:OpsClient|views\/ops)/im);
});

test('v6.11.62 M35.10 [4/5] CSS Desktop 1366x768 no-clip / zero-overlap topbar rules & Mobile <=767px preservation', () => {
  const css = read('assets', 'ops-workspace.css');
  const m35Idx = css.indexOf('v6.11.62 (Thẻ 35 — M35.10)');
  assert.ok(m35Idx > 0, 'M35.10 CSS block must exist in assets/ops-workspace.css');
  const m35Block = css.slice(m35Idx);

  // Management Push box rules
  assert.ok(m35Block.includes('#tt-ops-root .ops-manage-push-box'));
  assert.ok(m35Block.includes('#tt-ops-root .ops-manage-push-status.is-on'));
  assert.ok(m35Block.includes('#tt-ops-root .ops-manage-push-action.is-enabled'));

  // Desktop >=1024px non-shrinking topbar left & nav so KHU LÀM VIỆC never collides with Dashboard and Tài chính never clips
  assert.match(m35Block, /@media\s*\(\s*min-width\s*:\s*1024px\s*\)/);
  assert.match(m35Block, /#tt-ops-root\s+\.ops-topbar-left\s*\{[^}]*flex-shrink\s*:\s*0/s);
  assert.match(m35Block, /#tt-ops-root\s+\.ops-brand-wrap\s*\{[^}]*flex-direction\s*:\s*column[^}]*flex-shrink\s*:\s*0/s);
  assert.match(m35Block, /#tt-ops-root\s+\.ops-desktop-nav\s*\{[^}]*flex-shrink\s*:\s*0/s);
  assert.match(m35Block, /#tt-ops-root\s+\.ops-desktop-nav\s+\.ops-nav-btn\s*\{[^}]*flex-shrink\s*:\s*0[^}]*white-space\s*:\s*nowrap[^}]*overflow\s*:\s*visible[^}]*text-overflow\s*:\s*clip/s);
  assert.match(m35Block, /#tt-ops-root\s+\.ops-ctv-req-nav-btn\s*\{[^}]*flex-shrink\s*:\s*0[^}]*white-space\s*:\s*nowrap[^}]*overflow\s*:\s*visible/s);

  // Mobile <=767px rules remain 100% intact
  assert.match(css, /@media\s*\(max-width\s*:\s*767px\)[\s\S]*?#tt-ops-root\s+\.ops-brand-mark\s*\{[^}]*white-space\s*:\s*nowrap[^}]*overflow\s*:\s*visible[^}]*text-overflow\s*:\s*clip/s);
  assert.match(css, /#tt-ops-root\s+\.ops-exit-btn\s+\.ops-exit-lbl-mobile\s*\{\s*display\s*:\s*inline;/s);
});

test('v6.11.62 M35.10 [5/5] Hygiene Gate: ZERO Unicode Emoji & ZERO external CDN across all owned files', () => {
  const ownedFiles = [
    ['src', 'views', 'ops', 'OpsWorkspaceApp.js'],
    ['src', 'PushManager.js'],
    ['assets', 'ops-workspace.css'],
    ['tests', 'v61162_t35_b3_menu_push.test.cjs']
  ];
  for (const parts of ownedFiles) {
    const content = read(...parts);
    const rel = parts.join('/');
    const emojiHit = content.match(STRICT_EMOJI_RE);
    assert.equal(emojiHit, null, `Forbidden Unicode Emoji "${emojiHit?.[0]}" in ${rel}`);
    const cdnHit = content.match(EXTERNAL_CDN_RE);
    assert.equal(cdnHit, null, `Forbidden external CDN "${cdnHit?.[0]}" in ${rel}`);
  }
});
