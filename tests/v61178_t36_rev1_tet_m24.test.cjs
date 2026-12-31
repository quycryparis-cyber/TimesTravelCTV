'use strict';

/**
 * Times Travel CTV v6.11.78 (Thẻ 36 — Rev 1: M24 Tết Đinh Mùi 2027 KLV Banner + Real Fireworks
 * + Mobile Version Badge Fix + Global `.ops-main` Compact Padding + M23 Mobile Summary Wrap)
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

function makeSeededRng(seed = 2027) {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0x100000000;
  };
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

    let nextRafId = 1;
    const activeRafs = new Map();
    const rafStats = { scheduled: 0, cancelled: 0 };
    const mockRaf = (cb) => {
      const id = nextRafId;
      nextRafId += 1;
      rafStats.scheduled += 1;
      activeRafs.set(id, cb);
      return id;
    };
    const mockCaf = (id) => {
      if (activeRafs.delete(id)) rafStats.cancelled += 1;
    };

    const keys = [
      'window', 'document', 'location', 'navigator', 'Event', 'Node',
      'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent',
      'sessionStorage', 'localStorage', 'matchMedia', 'MutationObserver',
      'requestAnimationFrame', 'cancelAnimationFrame'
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
    Object.defineProperty(globalThis, 'requestAnimationFrame', { value: mockRaf, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'cancelAnimationFrame', { value: mockCaf, configurable: true, writable: true });
    win.matchMedia = matchMediaFn;
    win.requestAnimationFrame = mockRaf;
    win.cancelAnimationFrame = mockCaf;

    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage', 'MutationObserver']) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }

    try {
      await fn(win, win.document, { setReducedMotion, activeRafs, rafStats });
    } finally {
      activeRafs.clear();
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
    async listSuppliers() {
      return { ok: true, suppliers: [] };
    },
    async listStaffDirectory() {
      return { ok: true, staff: [] };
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
  uid: 'uid_sales_tet_rev1',
  email: 'sales.tet@timestravel.vn',
  name: 'Sales Tet 2027',
  staffRole: 'sales',
  isSales: true,
  canCreateEditOrder: true,
  permissions: { ops_orders: true, canCreateEditOrder: true }
};

test('v6.11.78 Rev1 M24 [1/5] Real firework burst physics: viewport-safe coordinates on Desktop (1366x768) & Mobile (390x844), radial expansion + gravity + fade-to-0', async () => {
  const tetMod = await importEsm('src', 'utils', 'OpsTetTheme.js');
  const rng = makeSeededRng(20270201);

  // Verify viewport-relative 12%-88% X and 10%-48% Y bounds on BOTH Desktop & Mobile
  for (const vp of [{ w: 1366, h: 768 }, { w: 390, h: 844 }]) {
    for (let i = 0; i < 30; i += 1) {
      const burst = tetMod.createFireworkBurst({ viewportWidth: vp.w, viewportHeight: vp.h, rng });
      assert.ok(burst.x >= vp.w * 0.12 - 0.05 && burst.x <= vp.w * 0.88 + 0.05, `Burst X=${burst.x} out of 12%-88% for ${vp.w}px`);
      assert.ok(burst.y >= vp.h * 0.10 - 0.05 && burst.y <= vp.h * 0.48 + 0.05, `Burst Y=${burst.y} out of 10%-48% for ${vp.h}px`);
      assert.ok(burst.particles.length >= 18 && burst.particles.length <= 26, `Particle count ${burst.particles.length} must be in 18..26`);
      for (const p of burst.particles) {
        assert.ok(tetMod.OPS_TET_FIREWORK_PALETTE.includes(p.color), `Unexpected particle color ${p.color}`);
        assert.equal(p.alpha, 1);
      }
    }
  }

  // Step physics: verify radial expansion, drag deceleration, downward gravity, and full fade to alpha = 0
  const burst = tetMod.createFireworkBurst({ viewportWidth: 390, viewportHeight: 844, x: 195, y: 180, particleCount: 22, rng });
  const initialAvgVy = burst.particles.reduce((acc, p) => acc + p.vy, 0) / burst.particles.length;
  const initialAvgSpeed = burst.particles.reduce((acc, p) => acc + Math.hypot(p.vx, p.vy), 0) / burst.particles.length;

  let particles = burst.particles;
  for (let step = 0; step < 6; step += 1) {
    particles = tetMod.stepFireworkParticles(particles, 0.05);
  }

  const avgDist = particles.reduce((acc, p) => acc + Math.hypot(p.x - burst.x, p.y - burst.y), 0) / particles.length;
  const avgVyAfter = particles.reduce((acc, p) => acc + p.vy, 0) / particles.length;
  const avgSpeedAfter = particles.reduce((acc, p) => acc + Math.hypot(p.vx, p.vy), 0) / particles.length;
  const avgAlphaMid = particles.reduce((acc, p) => acc + p.alpha, 0) / particles.length;

  assert.ok(avgDist > 10, `Particles must expand radially outward (avgDist=${avgDist.toFixed(2)})`);
  assert.ok(avgVyAfter > initialAvgVy + 10, `Gravity must increase downward vy (${initialAvgVy.toFixed(2)} -> ${avgVyAfter.toFixed(2)})`);
  assert.ok(avgSpeedAfter < initialAvgSpeed, `Drag must damp radial burst speed (${initialAvgSpeed.toFixed(2)} -> ${avgSpeedAfter.toFixed(2)})`);
  assert.ok(avgAlphaMid > 0 && avgAlphaMid < 1, `Particles must fade smoothly mid-flight (avgAlpha=${avgAlphaMid.toFixed(3)})`);

  // Advance 2.5s total -> every particle must reach alpha === 0 cleanly
  for (let step = 0; step < 45; step += 1) {
    particles = tetMod.stepFireworkParticles(particles, 0.05);
  }
  assert.equal(particles.every((p) => p.alpha === 0), true, 'All particles must fade completely to alpha === 0');
});

test('v6.11.78 Rev1 M24 [2/5] Canvas fireworks engine mounts strictly inside #tt-ops-root (z-index: 45, pointer-events: none) and stops immediately on pause/hidden/reduced-motion/disabled/destroy', withDom(async (win, doc, { setReducedMotion, activeRafs, rafStats }) => {
  const tetMod = await importEsm('src', 'utils', 'OpsTetTheme.js');

  // Verify all backwards-compatible exports exist
  for (const exportName of [
    'OPS_TET_ROOT_ID', 'OPS_TET_THEME_CLASS', 'OPS_TET_PAUSED_CLASS', 'OPS_TET_GREETING_TEXT',
    'getOpsTetState', 'buildTetCornerBlossomSvg', 'buildTetFireworksSvg',
    'toggleTetAnimationPaused', 'toggleTetThemeEnabled', 'mountTetGreetingSlot', 'initOpsTetTheme',
    'buildTetWelcomeBannerMarkup', 'createFireworkBurst', 'stepFireworkParticles'
  ]) {
    assert.ok(exportName in tetMod, `Expected export ${exportName} in OpsTetTheme.js`);
  }

  // Must refuse document.body
  const rejected = tetMod.initOpsTetTheme(doc.body);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, 'INVALID_OPS_ROOT');

  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  doc.body.appendChild(root);

  const handle = tetMod.initOpsTetTheme(root, { enabled: true });
  assert.equal(handle.ok, true);

  const fwLayer = root.querySelector('[data-tet-layer="fireworks"]');
  assert.ok(fwLayer, 'Fireworks layer must mount inside #tt-ops-root');
  assert.equal(fwLayer.style.position, 'fixed');
  assert.equal(fwLayer.style.pointerEvents, 'none');
  assert.equal(fwLayer.style.zIndex, '45');
  const canvas = fwLayer.querySelector('canvas.tt-tet-fireworks-canvas');
  assert.ok(canvas, 'HTML5 canvas.tt-tet-fireworks-canvas must exist');
  assert.equal(canvas.style.pointerEvents, 'none');
  assert.equal(tetMod.getOpsTetState().fireworksActive, true);
  assert.ok(rafStats.scheduled >= 1, 'requestAnimationFrame loop must start when active');

  // Pause -> loop stops & cancels RAF immediately
  tetMod.toggleTetAnimationPaused(true);
  assert.equal(tetMod.getOpsTetState().fireworksActive, false);
  assert.equal(activeRafs.size, 0, 'All pending RAF frames must cancel on pause');
  assert.equal(root.classList.contains('tt-tet-paused'), true);

  // Resume -> restarts RAF
  tetMod.toggleTetAnimationPaused(false);
  assert.equal(tetMod.getOpsTetState().fireworksActive, true);
  assert.equal(activeRafs.size, 1);

  // Tab hidden -> auto-stops RAF immediately
  Object.defineProperty(doc, 'hidden', { value: true, configurable: true });
  doc.dispatchEvent(new win.Event('visibilitychange'));
  assert.equal(tetMod.getOpsTetState().fireworksActive, false);
  assert.equal(activeRafs.size, 0);

  // Tab visible -> resumes RAF
  Object.defineProperty(doc, 'hidden', { value: false, configurable: true });
  doc.dispatchEvent(new win.Event('visibilitychange'));
  assert.equal(tetMod.getOpsTetState().fireworksActive, true);

  // OS prefers-reduced-motion: reduce -> auto-stops RAF immediately
  setReducedMotion(true);
  assert.equal(tetMod.getOpsTetState().fireworksActive, false);
  assert.equal(activeRafs.size, 0);
  setReducedMotion(false);
  assert.equal(tetMod.getOpsTetState().fireworksActive, true);

  // Disable theme -> stops RAF & hides fireworks layer
  tetMod.toggleTetThemeEnabled(false);
  assert.equal(tetMod.getOpsTetState().fireworksActive, false);
  assert.equal(fwLayer.style.display, 'none');
  tetMod.toggleTetThemeEnabled(true);
  assert.equal(tetMod.getOpsTetState().fireworksActive, true);

  // Destroy -> cleans up DOM, classes & RAF completely
  handle.destroy();
  assert.equal(tetMod.getOpsTetState().fireworksActive, false);
  assert.equal(activeRafs.size, 0);
  assert.equal(root.querySelector('[data-tet-layer="fireworks"]'), null);
  assert.equal(root.classList.contains('tt-tet-2027'), false);
}));

test('v6.11.78 Rev1 M24 [3/5] Dedicated Welcome Banner mounts first inside .ops-main (Dashboard & Orders only), removes inline [data-tet-greeting-slot] from Order List', withDom(async (win, doc) => {
  const { openOpsWorkspace } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const { OPS_TET_STAR_CHAR } = await importEsm('src', 'utils', 'OpsTetTheme.js');

  const handle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: SALES_ACTOR,
    pollActiveMs: 60000,
    client: makeMockClient(SALES_ACTOR)
  });

  const root = handle.rootEl;
  const mainEl = root.querySelector('main.ops-main');
  const viewHost = mainEl.querySelector('.ops-view-host');
  const banner = mainEl.querySelector('.tt-tet-welcome-banner[data-tet-banner="1"]');

  assert.ok(banner, '.tt-tet-welcome-banner[data-tet-banner="1"] must exist inside main.ops-main');
  assert.equal(mainEl.firstElementChild, banner, 'Welcome banner must be the FIRST child inside main.ops-main');
  assert.equal(banner.nextElementSibling, viewHost, 'Welcome banner must sit immediately before .ops-view-host');
  assert.equal(banner.hidden, false, 'Welcome banner must be visible on dashboard');

  const stars = banner.querySelectorAll('.tt-tet-star');
  const title = banner.querySelector('.tt-tet-welcome-title');
  assert.equal(stars.length, 2, 'Welcome banner must have 2 flanking gold stars');
  assert.equal(stars[0].textContent, OPS_TET_STAR_CHAR);
  assert.equal(stars[1].textContent, OPS_TET_STAR_CHAR);
  assert.equal(title.textContent, 'Chào Xuân Đinh Mùi 2027');
  assert.equal(banner.querySelector('[data-tet-action="toggle-pause"]'), null, 'Pause button must NOT clutter centered welcome banner');

  // Navigate to orders (and ctv_requests tab): banner stays visible AND [data-tet-greeting-slot] is GONE from Order List
  await handle.navigate('orders', {});
  await waitFor(() => root.querySelector('.tt-ol-head'), { label: 'Order List header mounted' });
  assert.equal(banner.hidden, false, 'Welcome banner must be visible on orders route');
  assert.equal(root.querySelectorAll('[data-tet-greeting-slot]').length, 0, '[data-tet-greeting-slot] MUST be removed from Order List');

  await handle.navigate('orders', { tab: 'ctv_requests' });
  assert.equal(banner.hidden, false, 'Welcome banner must stay visible on orders/ctv_requests tab');

  // Navigate to non-banner routes -> banner MUST be hidden (0px height)
  for (const r of ['quick-order', 'create-order', 'suppliers', 'finance']) {
    await handle.navigate(r, {});
    assert.equal(banner.hidden, true, `Welcome banner MUST be hidden on route "${r}"`);
  }

  // Return to dashboard -> banner re-appears; disable theme -> hides
  await handle.navigate('dashboard', {});
  assert.equal(banner.hidden, false);
  handle.toggleTetThemeEnabled(false);
  assert.equal(banner.hidden, true, 'Welcome banner must hide when Tết theme is disabled');
  handle.toggleTetThemeEnabled(true);
  assert.equal(banner.hidden, false);

  // Subtle utility pause button stays accessible inside bottom utility bar
  const utilPause = root.querySelector('[data-tet-utility-bar="1"] [data-tet-action="toggle-pause"]');
  assert.ok(utilPause, 'Bottom utility pause button must remain accessible');
  utilPause.click();
  assert.equal(handle.getTetThemeState().paused, true);
  assert.equal(utilPause.textContent.trim(), 'Bật hiệu ứng');
  utilPause.click();
  assert.equal(handle.getTetThemeState().paused, false);

  handle.close();
}));

test('v6.11.78 Rev1 M24 [4/5] CSS contracts: ruby serif banner (no box/border/pill), canvas z-index 45, global .ops-main compact padding (Desktop + Mobile), M23 mobile summary wrap & mobile version badge', () => {
  const opsCss = readRepo('assets', 'ops-workspace.css');
  const pwaCss = readRepo('assets', 'pwa.css');
  const orderListJs = readRepo('src', 'views', 'ops', 'OpsOrderListView.js');

  // 1. Welcome banner style contract (ruby serif, #8C1628, 20px desktop / 17px mobile, gold stars #C9972C, zero box/border/frame)
  const m24Idx = opsCss.indexOf('v6.11.77 (Thẻ 36 — M24): GIAO DIỆN TẾT ĐINH MÙI 2027 KHU LÀM VIỆC SALES');
  assert.ok(m24Idx > 0);
  const m24Block = opsCss.slice(m24Idx);

  assert.match(m24Block, /#tt-ops-root\.tt-tet-2027\s+\.tt-tet-welcome-banner:not\(\[hidden\]\)\s*\{[^}]*background\s*:\s*transparent[^}]*border\s*:\s*0[^}]*border-radius\s*:\s*0[^}]*box-shadow\s*:\s*none[^}]*padding\s*:\s*4px\s+12px\s+2px[^}]*margin\s*:\s*0\s+auto\s+2px/is);
  assert.match(m24Block, /#tt-ops-root\.tt-tet-2027\s+\.tt-tet-welcome-title\s*\{[^}]*font-family\s*:\s*Georgia,\s*'Times New Roman',\s*'Noto Serif',\s*serif[^}]*font-weight\s*:\s*700[^}]*font-size\s*:\s*20px[^}]*color\s*:\s*#8C1628[^}]*letter-spacing\s*:\s*0\.02em/is);
  assert.match(m24Block, /#tt-ops-root\.tt-tet-2027\s+\.tt-tet-star\s*\{[^}]*color\s*:\s*#C9972C[^}]*font-size\s*:\s*13px/is);
  assert.match(m24Block, /@media\s*\(\s*max-width\s*:\s*767px\s*\)[\s\S]*?#tt-ops-root\.tt-tet-2027\s+\.tt-tet-welcome-title\s*\{[^}]*font-size\s*:\s*17px/i);
  assert.match(m24Block, /#tt-ops-root\.tt-tet-2027\s+\.tt-tet-fireworks-layer\s*\{[^}]*position\s*:\s*fixed[^}]*pointer-events\s*:\s*none[^}]*z-index\s*:\s*45/i);
  assert.match(m24Block, /#tt-ops-root\.tt-tet-2027\s+\.tt-tet-fireworks-canvas\s*\{[^}]*pointer-events\s*:\s*none/i);

  // All M24 CSS selectors must remain strictly scoped under #tt-ops-root
  const badSelectors = m24Block
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => (l.startsWith('.') || l.startsWith('body') || l.startsWith('html')) && !l.startsWith('/*'));
  assert.deepEqual(badSelectors, [], 'All M24 CSS selectors must stay strictly scoped under #tt-ops-root');

  // 2. Global .ops-main compact padding includes all 11 required page classes on Desktop & Mobile
  const requiredCompactSelectors = [
    '.ops-fin-hub-page', '.ops-rec-page', '.ops-comm-page', '.ops-tax-view',
    '.ops-payhub-v65', '.ops-staff-page', '.ops-loy-page', '.ops-quyom-rooming-view',
    '.tt-ctvr-root', '.ops-qv9-shell', '.ops-do-page'
  ];
  const mobileCompactMatch = /@media\s*\(\s*max-width\s*:\s*767px\s*\)\s*\{([\s\S]*?padding\s*:\s*6px\s+10px\s+16px;[\s\S]*?)\n\}/.exec(opsCss);
  assert.ok(mobileCompactMatch, 'Mobile @media (max-width: 767px) compact .ops-main padding: 6px 10px 16px rule must exist');
  const desktopCompactMatch = /@media\s*\(\s*min-width\s*:\s*1024px\s*\)\s*\{([\s\S]*?padding\s*:\s*10px\s+18px\s+18px;)/.exec(opsCss);
  assert.ok(desktopCompactMatch, 'Desktop @media (min-width: 1024px) compact .ops-main rule must exist');

  for (const sel of requiredCompactSelectors) {
    assert.ok(mobileCompactMatch[1].includes(sel), `Mobile compact .ops-main:has(...) missing ${sel}`);
    assert.ok(desktopCompactMatch[1].includes(sel), `Desktop compact .ops-main:has(...) missing ${sel}`);
  }

  // 3. M23 Mobile summary bar wraps gracefully without ellipsis truncation & [data-tet-greeting-slot] removed
  assert.equal(orderListJs.includes('data-tet-greeting-slot'), false, 'OpsOrderListView.js must not contain data-tet-greeting-slot');
  assert.match(orderListJs, /\.tt-ol-sum-mob-k\{[^}]*white-space:normal;[^}]*word-break:break-word;/);
  assert.match(orderListJs, /\.tt-ol-sum-mob-v\{[^}]*white-space:normal;[^}]*word-break:break-word;/);
  assert.doesNotMatch(orderListJs, /\.tt-ol-sum-mob-[kv]\{[^}]*text-overflow:ellipsis/);

  // 4. Mobile version badge in assets/pwa.css
  assert.match(
    pwaCss,
    /@media\s*\(\s*max-width\s*:\s*1023px\s*\)\s*\{\s*body:has\(#tt-ops-root\)\s+\.tt-app-version-badge\s*\{[^}]*bottom\s*:\s*calc\([12]px\s*\+\s*env\(safe-area-inset-bottom,\s*0px\)\)[^}]*left\s*:\s*4px[^}]*padding\s*:\s*(?:0|1px)\s+5px[^}]*font-size\s*:\s*(?:8\.5|9)px[^}]*line-height\s*:\s*(?:1\.15|1\.2)[^}]*opacity\s*:\s*\.72/is
  );
});

test('v6.11.78 Rev1 M24 [5/5] Zero CTV Portal leakage & Hygiene Gate (0 Unicode Emoji, 0 External CDN)', () => {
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
    assert.equal(content.includes('tt-tet-welcome-banner'), false, `CTV Portal file ${parts.join('/')} MUST NOT reference tt-tet-welcome-banner`);
  }

  const ownedFiles = [
    ['src', 'utils', 'OpsTetTheme.js'],
    ['src', 'views', 'ops', 'OpsWorkspaceApp.js'],
    ['src', 'views', 'ops', 'OpsOrderListView.js'],
    ['assets', 'ops-workspace.css'],
    ['assets', 'pwa.css'],
    ['tests', 'v61178_t36_rev1_tet_m24.test.cjs']
  ];
  for (const parts of ownedFiles) {
    const content = readRepo(...parts);
    const label = parts.join('/');
    const emoji = content.match(STRICT_EMOJI_RE);
    assert.equal(emoji, null, `Unicode Emoji/Dingbat "${emoji?.[0]}" forbidden in ${label}`);
    if (label !== 'tests/v61178_t36_rev1_tet_m24.test.cjs') {
      const cdn = content.match(EXTERNAL_CDN_RE);
      assert.equal(cdn, null, `External CDN "${cdn?.[0]}" forbidden in ${label}`);
    }
  }
});
