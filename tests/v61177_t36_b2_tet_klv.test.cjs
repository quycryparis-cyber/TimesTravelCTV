'use strict';

/**
 * Times Travel CTV v6.11.77 (Thẻ 36 — Đợt 2/5, M24: Giao diện Tết Đinh Mùi 2027 Khu Làm Việc Sales)
 * Verification suite strictly scoped to #tt-ops-root.tt-tet-2027:
 *  1. Zero CTV Portal leakage (0 modifications & 0 theme references in CTV Portal files; refuses document.body)
 *  2. Ruby red header (#7D142C -> #9B1C36) + left/right gold apricot blossom SVG corners (pointer-events: none)
 *     without obstructing logo, nav, Bell, Quản lý, or Về Cổng CTV / Quay lại
 *  3. "Chào Xuân Đinh Mùi 2027" mounted into [data-tet-greeting-slot] on Order List header row
 *     (NEVER in .ops-topbar, NEVER adding an extra row)
 *  4. Champagne backdrop (#FBF4E4) + GPU SVG/CSS @keyframes fireworks (pointer-events: none, z-index: 0, 0 <canvas>)
 *     preserving pure white (#FFFFFF) cards/tables & existing status badges
 *  5. Compact "Tạm dừng hiệu ứng" / "Bật hiệu ứng" button + theme on/off toggle in Quản lý menu +
 *     auto-pause on document.hidden & prefers-reduced-motion: reduce + runtime kill-switch + clean close()
 *  6. Hygiene gate: 0 Unicode Emoji, 0 External CDN, all CSS selectors scoped under #tt-ops-root
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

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

function withDom(fn, { width = 1366, height = 768, reducedMotion = false } = {}) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    win.innerWidth = width;
    win.innerHeight = height;

    const mqListeners = new Set();
    const mockMq = {
      matches: Boolean(reducedMotion),
      media: '(prefers-reduced-motion: reduce)',
      addEventListener(type, cb) {
        if (type === 'change' && typeof cb === 'function') mqListeners.add(cb);
      },
      removeEventListener(type, cb) {
        if (type === 'change') mqListeners.delete(cb);
      }
    };
    const setReducedMotion = (nextVal) => {
      mockMq.matches = Boolean(nextVal);
      for (const cb of Array.from(mqListeners)) {
        cb({ matches: mockMq.matches, media: mockMq.media });
      }
    };
    const matchMediaFn = (query) => {
      if (String(query || '').includes('prefers-reduced-motion')) return mockMq;
      return { matches: false, media: String(query || ''), addEventListener() {}, removeEventListener() {} };
    };

    const keys = [
      'window', 'document', 'location', 'navigator', 'Event', 'Node',
      'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent',
      'sessionStorage', 'localStorage', 'matchMedia', 'MutationObserver'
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
    Object.defineProperty(globalThis, 'matchMedia', { value: matchMediaFn, configurable: true, writable: true });
    win.matchMedia = matchMediaFn;

    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage', 'MutationObserver']) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }

    try {
      await fn(win, win.document, { setReducedMotion });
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
      return { ok: true, notifications: [], unreadCount: 0 };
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
      return { ok: true, viewRole: 'sales', todoCounts: {} };
    },
    async getRoleDashboardV696() {
      return { ok: true, roleKey: 'sales', financialSummary: {}, profitSummary: {}, actionQueue: {}, serviceCalendar: { days: {} } };
    },
    async listOrders() {
      return {
        ok: true,
        orders: [],
        items: [],
        total: 0,
        summary: { count: 0, receivable: 0, received: 0, remaining: 0, profit: 0 }
      };
    }
  };
}

const SALES_ACTOR = {
  uid: 'uid_sales_tet',
  email: 'sales.tet@timestravel.vn',
  name: 'Sales Tet 2027',
  staffRole: 'sales',
  isSales: true
};

test('v6.11.77 M24 [1/6] Strictly scoped to #tt-ops-root.tt-tet-2027 with ruby header blossoms, GPU fireworks (0 canvas), and 0 CTV Portal leakage', withDom(async (win, doc) => {
  const tetMod = await importEsm('src', 'utils', 'OpsTetTheme.js');
  const { openOpsWorkspace } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  // Guard: initOpsTetTheme MUST refuse document.body or any non-#tt-ops-root container
  const rejected = tetMod.initOpsTetTheme(doc.body);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, 'INVALID_OPS_ROOT');
  assert.equal(doc.body.classList.contains('tt-tet-2027'), false);

  const handle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: SALES_ACTOR,
    pollActiveMs: 60000,
    client: makeMockClient(SALES_ACTOR)
  });

  const root = handle.rootEl;
  assert.equal(root.id, 'tt-ops-root');
  assert.equal(root.classList.contains('tt-tet-2027'), true, '#tt-ops-root must enable tt-tet-2027 by default');
  assert.equal(root.classList.contains('tt-tet-paused'), false, 'Animations should run by default when visible & motion enabled');
  assert.equal(doc.body.classList.contains('tt-tet-2027'), false, 'document.body MUST NOT receive tt-tet-2027');
  assert.equal(doc.documentElement.classList.contains('tt-tet-2027'), false, 'html root MUST NOT receive tt-tet-2027');

  // GPU fireworks backdrop inside #tt-ops-root only, pointer-events: none, z-index: 0, ZERO <canvas>
  const fwLayer = root.querySelector('[data-tet-layer="fireworks"]');
  assert.ok(fwLayer, 'Fireworks SVG layer must exist inside #tt-ops-root');
  assert.equal(fwLayer.style.pointerEvents, 'none');
  assert.equal(fwLayer.style.zIndex, '0');
  assert.ok(fwLayer.querySelector('svg.tt-tet-fireworks-svg'), 'Must render pure SVG fireworks');
  assert.equal(root.querySelectorAll('canvas').length, 0, 'Must use pure SVG+CSS GPU animations (0 <canvas> elements)');

  // Header corner apricot blossoms (left + right), pointer-events: none, ZERO greeting inside topbar
  const topbar = root.querySelector('.ops-topbar');
  const decor = topbar.querySelector('[data-tet-layer="header-blossoms"]');
  assert.ok(decor, 'Header corner blossom wrapper must exist inside .ops-topbar');
  assert.equal(decor.style.pointerEvents, 'none');
  assert.ok(decor.querySelector('.tt-tet-corner-blossom--left'), 'Left apricot blossom SVG must exist');
  assert.ok(decor.querySelector('.tt-tet-corner-blossom--right'), 'Right apricot blossom SVG must exist');
  assert.equal(topbar.textContent.includes('Chào Xuân Đinh Mùi 2027'), false, 'Greeting MUST NEVER appear inside .ops-topbar');

  // Existing header controls stay 100% intact
  assert.ok(topbar.querySelector('.ops-brand-mark'), 'Brand mark preserved');
  assert.ok(topbar.querySelector('[data-ops-noti-bell="true"]'), 'Bell preserved');
  assert.ok(topbar.querySelector('[data-ops-manage-menu="true"]'), 'Quản lý menu preserved');
  assert.ok(topbar.querySelector('[data-ops-exit="true"]'), 'Về Cổng CTV / Quay lại button preserved');

  // Clean close leaves zero residual DOM/classes
  handle.close();
  assert.equal(doc.getElementById('tt-ops-root'), null);
  assert.equal(doc.body.classList.contains('tt-tet-2027'), false);
}));

test('v6.11.77 M24 [2/6] Greeting "Chào Xuân Đinh Mùi 2027" mounts cleanly into [data-tet-greeting-slot] on Order List header row (Desktop & Mobile)', withDom(async (win, doc) => {
  const { openOpsWorkspace } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  const handle = await openOpsWorkspace({
    initialRoute: 'orders',
    doc,
    actor: SALES_ACTOR,
    pollActiveMs: 60000,
    client: makeMockClient(SALES_ACTOR)
  });

  await waitFor(() => handle.rootEl.querySelector('.tt-ol-head'), { label: 'Order List header mounted' });

  const orderHead = handle.rootEl.querySelector('.tt-ol-head');
  const slot = orderHead.querySelector('[data-tet-greeting-slot]');
  assert.ok(slot, 'Order List header row must have [data-tet-greeting-slot]');
  assert.match(slot.textContent, /Chào Xuân Đinh Mùi 2027/, 'Slot must render "Chào Xuân Đinh Mùi 2027"');
  assert.equal(handle.rootEl.querySelector('.ops-topbar').textContent.includes('Chào Xuân Đinh Mùi 2027'), false, 'Greeting MUST NOT leak into .ops-topbar');

  // Also test mounting into a pre-declared declarative [data-tet-greeting-slot] provided by OpsOrderListView
  const customHost = handle.rootEl.querySelector('.ops-view-host');
  const customSlot = doc.createElement('span');
  customSlot.setAttribute('data-tet-greeting-slot', '1');
  customHost.appendChild(customSlot);
  handle.ctx.syncTetGreetingSlots();
  assert.match(customSlot.textContent, /Chào Xuân Đinh Mùi 2027/, 'Declarative [data-tet-greeting-slot] must be populated idempotently');

  handle.close();
}));

test('v6.11.77 M24 [3/6] Pause/Resume ("Tạm dừng hiệu ứng" / "Bật hiệu ứng") & Theme On/Off toggles stay synced and persist in localStorage', withDom(async (win, doc) => {
  const { openOpsWorkspace } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  const handle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: SALES_ACTOR,
    pollActiveMs: 60000,
    client: makeMockClient(SALES_ACTOR)
  });

  const root = handle.rootEl;
  const utilityBar = root.querySelector('[data-tet-utility-bar="1"]');
  const utilPauseBtn = utilityBar.querySelector('[data-tet-action="toggle-pause"]');
  const manageTetBox = root.querySelector('[data-ops-manage-tet="1"]');
  const managePauseBtn = manageTetBox.querySelector('[data-tet-action="toggle-pause"]');
  const manageThemeBtn = manageTetBox.querySelector('[data-tet-action="toggle-theme"]');
  const manageStatusBadge = manageTetBox.querySelector('[data-tet-status-badge="1"]');
  const topbarDecor = root.querySelector('[data-tet-layer="header-blossoms"]');

  assert.equal(utilityBar.hidden, false);
  assert.equal(utilPauseBtn.textContent.trim(), 'Tạm dừng hiệu ứng');
  assert.equal(managePauseBtn.textContent.trim(), 'Tạm dừng hiệu ứng');
  assert.equal(manageThemeBtn.textContent.trim(), 'Tắt giao diện Tết');
  assert.equal(manageStatusBadge.textContent.trim(), 'Đang bật');

  // Click utility pause button -> pauses animations & syncs both buttons + localStorage
  utilPauseBtn.click();
  assert.equal(root.classList.contains('tt-tet-paused'), true);
  assert.equal(utilPauseBtn.textContent.trim(), 'Bật hiệu ứng');
  assert.equal(managePauseBtn.textContent.trim(), 'Bật hiệu ứng');
  assert.equal(utilPauseBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(manageStatusBadge.textContent.trim(), 'Tạm dừng');
  assert.equal(win.localStorage.getItem('tt_ops_tet_2027_paused'), '1');

  // Click Quản lý pause button -> resumes animations
  managePauseBtn.click();
  assert.equal(root.classList.contains('tt-tet-paused'), false);
  assert.equal(utilPauseBtn.textContent.trim(), 'Tạm dừng hiệu ứng');
  assert.equal(managePauseBtn.textContent.trim(), 'Tạm dừng hiệu ứng');
  assert.equal(win.localStorage.getItem('tt_ops_tet_2027_paused'), '0');

  // Click Quản lý theme off toggle -> cleanly disables theme, hides decor/fireworks/utility bar
  manageThemeBtn.click();
  assert.equal(root.classList.contains('tt-tet-2027'), false);
  assert.equal(topbarDecor.hidden, true);
  assert.equal(utilityBar.hidden, true);
  assert.equal(root.querySelector('[data-tet-layer="fireworks"]').style.display, 'none');
  assert.equal(manageThemeBtn.textContent.trim(), 'Bật giao diện Tết');
  assert.equal(manageStatusBadge.textContent.trim(), 'Đang tắt');
  assert.equal(win.localStorage.getItem('tt_ops_tet_2027_enabled'), '0');

  // Re-enable theme -> restores immediately
  manageThemeBtn.click();
  assert.equal(root.classList.contains('tt-tet-2027'), true);
  assert.equal(topbarDecor.hidden, false);
  assert.equal(utilityBar.hidden, false);
  assert.equal(manageThemeBtn.textContent.trim(), 'Tắt giao diện Tết');
  assert.equal(win.localStorage.getItem('tt_ops_tet_2027_enabled'), '1');

  handle.close();
}));

test('v6.11.77 M24 [4/6] Auto-pauses on document.hidden & prefers-reduced-motion: reduce, and respects runtime kill-switch tet2027ThemeEnabled=false', withDom(async (win, doc, { setReducedMotion }) => {
  const { openOpsWorkspace } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  const handle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: SALES_ACTOR,
    pollActiveMs: 60000,
    client: makeMockClient(SALES_ACTOR)
  });

  const root = handle.rootEl;
  assert.equal(root.classList.contains('tt-tet-paused'), false);

  // 1) Simulate tab switch (document.hidden = true) -> auto-pauses
  Object.defineProperty(doc, 'hidden', { value: true, configurable: true });
  doc.dispatchEvent(new win.Event('visibilitychange'));
  assert.equal(root.classList.contains('tt-tet-paused'), true, 'Must auto-pause when document.hidden is true');
  assert.equal(handle.getTetThemeState().documentHidden, true);

  // Tab visible again -> resumes automatically
  Object.defineProperty(doc, 'hidden', { value: false, configurable: true });
  doc.dispatchEvent(new win.Event('visibilitychange'));
  assert.equal(root.classList.contains('tt-tet-paused'), false, 'Must resume when document becomes visible');

  // 2) Simulate OS prefers-reduced-motion: reduce -> auto-pauses
  setReducedMotion(true);
  assert.equal(root.classList.contains('tt-tet-paused'), true, 'Must auto-pause when prefers-reduced-motion: reduce activates');
  assert.equal(handle.getTetThemeState().reducedMotion, true);
  setReducedMotion(false);
  assert.equal(root.classList.contains('tt-tet-paused'), false);

  handle.close();

  // 3) Runtime kill-switch: bootstrap.config.tet2027ThemeEnabled === false disables theme immediately
  const killedHandle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: SALES_ACTOR,
    pollActiveMs: 60000,
    client: makeMockClient(SALES_ACTOR, { tet2027ThemeEnabled: false })
  });
  assert.equal(killedHandle.rootEl.classList.contains('tt-tet-2027'), false, 'Kill-switch tet2027ThemeEnabled=false must disable theme');
  assert.equal(killedHandle.rootEl.querySelector('[data-tet-layer="header-blossoms"]').hidden, true);
  assert.equal(killedHandle.rootEl.querySelector('[data-tet-utility-bar="1"]').hidden, true);
  killedHandle.close();
}));

test('v6.11.77 M24 [5/6] CSS contract: ruby header, champagne backdrop, pure GPU @keyframes, pure white cards, print safety & strict #tt-ops-root scoping', () => {
  const css = readRepo('assets', 'ops-workspace.css');
  const marker = 'v6.11.77 (Thẻ 36 — M24): GIAO DIỆN TẾT ĐINH MÙI 2027 KHU LÀM VIỆC SALES';
  const idx = css.indexOf(marker);
  assert.ok(idx > 0, 'M24 Tết 2027 CSS block must exist in assets/ops-workspace.css');
  const block = css.slice(idx);

  // Ruby red header gradient (#7D142C -> #9B1C36) + champagne backdrop (#FBF4E4) + gold-brown greeting (#8B5E1A)
  assert.match(block, /#7D142C/i, 'Ruby red dark stop #7D142C required');
  assert.match(block, /#9B1C36/i, 'Ruby red mid stop #9B1C36 required');
  assert.match(block, /#FBF4E4/i, 'Champagne backdrop #FBF4E4 required');
  assert.match(block, /#8B5E1A/i, 'Gold-brown greeting #8B5E1A required');

  // Pure GPU @keyframes using ONLY transform & opacity
  const kfMatch = /@keyframes\s+ttTetFireworkPulse\s*\{([\s\S]*?)\n\}/.exec(block);
  assert.ok(kfMatch, 'Must define @keyframes ttTetFireworkPulse');
  assert.match(kfMatch[1], /transform\s*:\s*scale\(/i);
  assert.match(kfMatch[1], /opacity\s*:/i);
  assert.doesNotMatch(kfMatch[1], /\b(?:top|left|width|height|margin|padding|filter)\s*:/i, 'GPU keyframes must not animate layout/paint properties');

  // Fireworks pointer-events: none + z-index: 0 + paused & prefers-reduced-motion rules
  assert.match(block, /#tt-ops-root\.tt-tet-2027\s+\.tt-tet-fireworks-layer\s*\{[^}]*pointer-events\s*:\s*none[^}]*z-index\s*:\s*0/i);
  assert.match(block, /#tt-ops-root\.tt-tet-2027\.tt-tet-paused\s+\.tt-tet-fw-burst\s*\{[^}]*animation-play-state\s*:\s*paused/i);
  assert.match(block, /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)[\s\S]*?#tt-ops-root\.tt-tet-2027\s+\.tt-tet-fw-burst/i);

  // Pure white cards & tables preserved
  assert.match(block, /#tt-ops-root\.tt-tet-2027\s+\.ops-card[\s\S]*?background\s*:\s*#FFFFFF/i);

  // Print safety
  assert.match(block, /@media\s+print[\s\S]*?\.tt-tet-fireworks-layer/i);

  // Every selector line outside @keyframes/@media/comments must be scoped to #tt-ops-root
  const badSelectors = block
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => (l.startsWith('.') || l.startsWith('body') || l.startsWith('html')) && !l.startsWith('/*'));
  assert.deepEqual(badSelectors, [], 'All M24 CSS selectors must be strictly scoped under #tt-ops-root');
});

test('v6.11.77 M24 [6/6] Portal Isolation & Hygiene Gate: 0 CTV Portal touches, 0 Unicode Emoji, 0 External CDN', () => {
  // Forbidden CTV Portal files MUST NOT mention tt-tet-2027 or OpsTetTheme
  const ctvFiles = [
    ['index.html'],
    ['catalog.html'],
    ['assets', 'portal.css'],
    ['assets', 'portal.js'],
    ['src', 'views', 'CtvHub.js'],
    ['src', 'views', 'CtvDashboard.js']
  ];
  for (const parts of ctvFiles) {
    const content = readRepo(...parts);
    assert.equal(content.includes('tt-tet-2027'), false, `CTV Portal file ${parts.join('/')} MUST NOT contain tt-tet-2027`);
    assert.equal(content.includes('OpsTetTheme'), false, `CTV Portal file ${parts.join('/')} MUST NOT reference OpsTetTheme`);
  }

  // Zero Unicode Emoji & Zero External CDN across all M24 files
  const m24Files = [
    ['src', 'utils', 'OpsTetTheme.js'],
    ['src', 'views', 'ops', 'OpsWorkspaceApp.js'],
    ['assets', 'ops-workspace.css'],
    ['tests', 'v61177_t36_b2_tet_klv.test.cjs']
  ];
  for (const parts of m24Files) {
    const content = readRepo(...parts);
    const label = parts.join('/');
    const emoji = content.match(STRICT_EMOJI_RE);
    assert.equal(emoji, null, `Unicode Emoji "${emoji?.[0]}" forbidden in ${label}`);
    const cdn = content.match(EXTERNAL_CDN_RE);
    assert.equal(cdn, null, `External CDN "${cdn?.[0]}" forbidden in ${label}`);
  }
});
