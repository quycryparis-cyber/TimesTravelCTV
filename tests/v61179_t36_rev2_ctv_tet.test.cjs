'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

function buildCtvPortalDom(url = 'https://ctv.timestravel.vn/') {
  const { Window } = loadHappyDom();
  const win = new Window({ url, width: 1366, height: 768 });
  const doc = win.document;
  doc.documentElement.dataset.entry = 'hub';
  doc.head.innerHTML = '<meta name="theme-color" content="#133C31">';
  doc.body.className = 'prompt4 tt-quiet-luxury';
  doc.body.innerHTML = [
    '<header class="mast tt-mast-ql" data-tt-scope="header">',
    '  <div class="wrap mast-inner">',
    '    <a class="brand brand-home" href="./#hub">',
    '      <span class="tt-wordmark-wrap"><span class="tt-wordmark tt-wordmark-light">times travel<span>.</span></span><small class="tt-wordmark-slogan">DU LỊCH NÂNG TẦM TRẢI NGHIỆM</small></span>',
    '      <span class="brand-meta tt-brand-meta-ql"><span class="brand-name">BẢNG GIÁ CTV TIMES TRAVEL</span></span>',
    '    </a>',
    '    <div class="mast-right"><button id="tt-drawer-open" class="tt-icon-btn">Menu</button></div>',
    '  </div>',
    '  <div class="tt-company-strip" id="tt-company-strip" data-tt-strip-layout="v6105"><div class="wrap tt-company-strip-inner"></div></div>',
    '</header>',
    '<aside id="tt-side-drawer" class="tt-side-drawer"><div class="tt-drawer-body"><details class="tt-drawer-acc" open><summary>Sản phẩm</summary></details></div></aside>',
    '<main class="wrap">',
    '  <section id="tt-benchmark-hub" class="tt-benchmark-hub"></section>',
    '  <footer class="company-footer"><p>Times Travel</p></footer>',
    '</main>'
  ].join('');
  return { win, doc };
}

test('M37 [1/6]: Live default-ON (CTV_TET_LIVE_DEFAULT_ENABLED = true) + clean kill-switch (?tet_preview=0/false, config=false, localStorage=0) restores #133C31', async () => {
  const mod = await import(repoFileUrl('src/utils/CtvTetTheme.js'));
  assert.equal(mod.CTV_TET_LIVE_DEFAULT_ENABLED, true, 'CTV Tết 2027 must default ON for Live');
  assert.equal(mod.isTetPreviewDisabledQuery('?tet_preview=0'), true);
  assert.equal(mod.isTetPreviewDisabledQuery('?tet_preview=false'), true);
  assert.equal(mod.isTetPreviewDisabledQuery('?tet_preview=1'), false);
  assert.equal(mod.isTetPreviewDisabledQuery(''), false);

  // 1) Default Live on CTV Portal with empty config: {} -> ACTIVE by default
  const liveEnv = buildCtvPortalDom('https://ctv.timestravel.vn/');
  liveEnv.win.requestAnimationFrame = () => 1;
  liveEnv.win.cancelAnimationFrame = () => {};
  try {
    const ctrl = mod.initCtvTetTheme({ doc: liveEnv.doc, win: liveEnv.win, config: {} });
    assert.equal(ctrl.ok, true);
    assert.equal(mod.isCtvTetThemeActive(), true, 'Default Live must be ON');
    assert.equal(ctrl.isActive(), true);
    assert.equal(liveEnv.doc.body.classList.contains(mod.CTV_TET_THEME_CLASS), true, 'body must have tt-ctv-tet-2027 on default Live');
    assert.ok(liveEnv.doc.querySelector('[data-ctv-tet-layer="header-blossoms"]'), 'Header blossoms mount on default Live');
    assert.ok(liveEnv.doc.querySelector('.tt-ctv-tet-fireworks-canvas'), 'Fireworks canvas mounts on default Live');
    assert.ok(liveEnv.doc.getElementById('tt-ctv-tet-footer-bar'), 'Footer pause bar mounts on default Live');
    assert.ok(liveEnv.doc.getElementById('tt-ctv-tet-drawer-section'), 'Drawer toggle controls mount on default Live');
    assert.equal(liveEnv.doc.querySelector('meta[name="theme-color"]').getAttribute('content'), '#7D142C', 'Ruby theme-color applied on default Live');

    // Pure override checks
    assert.equal(mod.isCtvTetThemeActive({ search: '', config: {} }), true);
    assert.equal(mod.isCtvTetThemeActive({ search: '', config: { ctvTet2027ThemeEnabled: true } }), true);
    assert.equal(mod.isCtvTetThemeActive({ search: '', config: { ctvTet2027ThemeEnabled: false } }), false);
    assert.equal(mod.isCtvTetThemeActive({ search: '', ctvTet2027ThemeEnabled: false }), false);
    assert.equal(mod.isCtvTetThemeActive({ search: '?tet_preview=0', config: {} }), false);
    assert.equal(mod.isCtvTetThemeActive({ search: '?tet_preview=false', config: { ctvTet2027ThemeEnabled: true } }), false);
    assert.equal(mod.isCtvTetThemeActive({ search: '', config: {}, localOverride: '0' }), false);
  } finally {
    mod.destroyCtvTetTheme();
    liveEnv.win.close();
  }

  // 2) Explicit admin kill-switch config: { ctvTet2027ThemeEnabled: false } -> ZERO Tết DOM & #133C31 preserved
  const cfgKillEnv = buildCtvPortalDom('https://ctv.timestravel.vn/');
  try {
    const ctrl = mod.initCtvTetTheme({ doc: cfgKillEnv.doc, win: cfgKillEnv.win, config: { ctvTet2027ThemeEnabled: false } });
    assert.equal(ctrl.ok, true);
    assert.equal(mod.isCtvTetThemeActive(), false);
    assert.equal(cfgKillEnv.doc.body.classList.contains(mod.CTV_TET_THEME_CLASS), false);
    assert.equal(cfgKillEnv.doc.querySelector('[data-ctv-tet-layer="header-blossoms"]'), null);
    assert.equal(cfgKillEnv.doc.querySelector('.tt-ctv-tet-fireworks-canvas'), null);
    assert.equal(cfgKillEnv.doc.getElementById('tt-ctv-tet-footer-bar'), null);
    assert.equal(cfgKillEnv.doc.getElementById('tt-ctv-tet-drawer-section'), null);
    assert.equal(cfgKillEnv.doc.querySelector('meta[name="theme-color"]').getAttribute('content'), '#133C31');
  } finally {
    mod.destroyCtvTetTheme();
    cfgKillEnv.win.close();
  }

  // 3) Direct ctvTet2027ThemeEnabled: false option -> OFF & #133C31 preserved
  const optKillEnv = buildCtvPortalDom('https://ctv.timestravel.vn/');
  try {
    mod.initCtvTetTheme({ doc: optKillEnv.doc, win: optKillEnv.win, ctvTet2027ThemeEnabled: false });
    assert.equal(mod.isCtvTetThemeActive(), false);
    assert.equal(optKillEnv.doc.body.classList.contains(mod.CTV_TET_THEME_CLASS), false);
    assert.equal(optKillEnv.doc.querySelector('[data-ctv-tet-layer="header-blossoms"]'), null);
    assert.equal(optKillEnv.doc.querySelector('.tt-ctv-tet-fireworks-canvas'), null);
    assert.equal(optKillEnv.doc.getElementById('tt-ctv-tet-footer-bar'), null);
    assert.equal(optKillEnv.doc.querySelector('meta[name="theme-color"]').getAttribute('content'), '#133C31');
  } finally {
    mod.destroyCtvTetTheme();
    optKillEnv.win.close();
  }

  // 4) URL ?tet_preview=0 -> OFF & #133C31 preserved
  const queryKillEnv = buildCtvPortalDom('https://ctv.timestravel.vn/?tet_preview=0');
  try {
    mod.initCtvTetTheme({ doc: queryKillEnv.doc, win: queryKillEnv.win, config: { ctvTet2027ThemeEnabled: true } });
    assert.equal(mod.isCtvTetThemeActive(), false);
    assert.equal(queryKillEnv.doc.body.classList.contains(mod.CTV_TET_THEME_CLASS), false);
    assert.equal(queryKillEnv.doc.querySelector('[data-ctv-tet-layer="header-blossoms"]'), null);
    assert.equal(queryKillEnv.doc.querySelector('.tt-ctv-tet-fireworks-canvas'), null);
    assert.equal(queryKillEnv.doc.getElementById('tt-ctv-tet-footer-bar'), null);
    assert.equal(queryKillEnv.doc.getElementById('tt-ctv-tet-drawer-section'), null);
    assert.equal(queryKillEnv.doc.querySelector('meta[name="theme-color"]').getAttribute('content'), '#133C31');
  } finally {
    mod.destroyCtvTetTheme();
    queryKillEnv.win.close();
  }

  // 5) localStorage['tt_ctv_tet_2027_enabled'] === '0' -> user toggle OFF keeps #133C31 while drawer button remains accessible
  const lsOffEnv = buildCtvPortalDom('https://ctv.timestravel.vn/');
  try {
    lsOffEnv.win.localStorage.setItem(mod.CTV_TET_LS_ENABLED, '0');
    mod.initCtvTetTheme({ doc: lsOffEnv.doc, win: lsOffEnv.win, config: {} });
    assert.equal(mod.isCtvTetThemeActive(), false);
    assert.equal(lsOffEnv.doc.body.classList.contains(mod.CTV_TET_THEME_CLASS), false);
    assert.equal(lsOffEnv.doc.querySelector('[data-ctv-tet-layer="header-blossoms"]'), null);
    assert.equal(lsOffEnv.doc.querySelector('.tt-ctv-tet-fireworks-canvas'), null);
    assert.equal(lsOffEnv.doc.getElementById('tt-ctv-tet-footer-bar'), null);
    assert.equal(lsOffEnv.doc.querySelector('meta[name="theme-color"]').getAttribute('content'), '#133C31');
    const drawerBtn = lsOffEnv.doc.querySelector('#tt-ctv-tet-drawer-section [data-ctv-tet-action="toggle-theme"]');
    assert.ok(drawerBtn, 'Drawer toggle button stays accessible when eligible so user can turn Tết back ON');
    assert.equal(drawerBtn.textContent, 'Bật giao diện Tết 2027');
  } finally {
    mod.destroyCtvTetTheme();
    lsOffEnv.win.close();
  }
});

test('M37 [2/6]: syncCtvTetConfig({}) keeps Live ON, false turns OFF, true turns back ON + user toggle OFF/ON restores cleanly', async () => {
  const mod = await import(repoFileUrl('src/utils/CtvTetTheme.js'));
  const { win, doc } = buildCtvPortalDom('https://ctv.timestravel.vn/?tet_preview=1');

  let rafCount = 0;
  let cafCount = 0;
  win.requestAnimationFrame = () => ++rafCount;
  win.cancelAnimationFrame = () => { cafCount += 1; };

  try {
    const events = [];
    const ctrl = mod.initCtvTetTheme({
      doc,
      win,
      config: {},
      onChange: (st, reason) => events.push({ active: st.active, paused: st.paused, reason })
    });

    assert.equal(ctrl.ok, true);
    assert.equal(mod.isCtvTetThemeActive(), true, '?tet_preview=1 must activate theme');
    assert.equal(doc.body.classList.contains('tt-ctv-tet-2027'), true);
    assert.equal(doc.querySelector('meta[name="theme-color"]').getAttribute('content'), '#7D142C');

    // Header blossoms (desktop left, desktop right, mobile-right)
    const decor = doc.querySelector('[data-ctv-tet-layer="header-blossoms"]');
    assert.ok(decor, 'Header blossom layer must mount');
    assert.ok(decor.querySelector('.tt-ctv-tet-blossom--left'), 'Desktop left blossom SVG present');
    assert.ok(decor.querySelector('.tt-ctv-tet-blossom--right'), 'Desktop right blossom SVG present');
    assert.ok(decor.querySelector('.tt-ctv-tet-blossom--mobile-right'), 'Mobile right-only blossom SVG present');

    // Edge fireworks canvas
    const canvas = doc.querySelector('canvas.tt-ctv-tet-fireworks-canvas');
    assert.ok(canvas, 'Fireworks canvas must mount');
    assert.equal(ctrl.getState().fireworksRunning, true);
    assert.ok(rafCount >= 1, 'Fireworks loop should start via requestAnimationFrame');

    // Subtle footer pause button above footer.company-footer (matching IMG_4810.jpg)
    const footerBar = doc.getElementById('tt-ctv-tet-footer-bar');
    const footerEl = doc.querySelector('footer.company-footer');
    assert.ok(footerBar, 'Footer pause bar must mount');
    assert.equal(footerBar.nextElementSibling, footerEl, 'Footer pause bar must sit directly above footer.company-footer');
    const footerPauseBtn = footerBar.querySelector('[data-ctv-tet-action="toggle-pause"]');
    assert.equal(footerPauseBtn.textContent, 'Tạm dừng hiệu ứng');

    // Side drawer controls inside #tt-side-drawer (0 extra top bar)
    const drawerSec = doc.getElementById('tt-ctv-tet-drawer-section');
    assert.ok(drawerSec, 'Side drawer Tết section must mount inside #tt-side-drawer');
    assert.ok(doc.getElementById('tt-side-drawer').contains(drawerSec));
    const drawerThemeBtn = drawerSec.querySelector('[data-ctv-tet-action="toggle-theme"]');
    const drawerPauseBtn = drawerSec.querySelector('[data-ctv-tet-action="toggle-pause"]');
    assert.equal(drawerThemeBtn.textContent, 'Tắt giao diện Tết 2027');
    assert.equal(drawerPauseBtn.textContent, 'Tạm dừng hiệu ứng');

    // Toggle OFF cleanly restores normal CTV Portal without altering data/layout
    const offState = mod.toggleCtvTetThemeEnabled(false);
    assert.equal(offState.active, false);
    assert.equal(mod.isCtvTetThemeActive(), false);
    assert.equal(win.localStorage.getItem(mod.CTV_TET_LS_ENABLED), '0');
    assert.equal(doc.body.classList.contains('tt-ctv-tet-2027'), false, 'body class cleanly removed on toggle OFF');
    assert.equal(doc.querySelector('[data-ctv-tet-layer="header-blossoms"]'), null, 'Header blossoms cleanly removed on toggle OFF');
    assert.equal(doc.querySelector('.tt-ctv-tet-fireworks-canvas'), null, 'Fireworks canvas cleanly removed on toggle OFF');
    assert.equal(doc.getElementById('tt-ctv-tet-footer-bar'), null, 'Footer pause bar cleanly removed on toggle OFF');
    assert.equal(doc.querySelector('meta[name="theme-color"]').getAttribute('content'), '#133C31', 'Original emerald theme-color restored');
    assert.ok(cafCount >= 1, 'Animation frame cancelled when toggled OFF');

    // Drawer button remains so user can toggle back ON in preview/config mode
    assert.equal(drawerThemeBtn.textContent, 'Bật giao diện Tết 2027');
    assert.equal(drawerPauseBtn.hidden, true);

    // Toggle back ON restores cleanly
    const onAgain = mod.toggleCtvTetThemeEnabled(true);
    assert.equal(onAgain.active, true);
    assert.equal(win.localStorage.getItem(mod.CTV_TET_LS_ENABLED), '1');
    assert.equal(doc.body.classList.contains('tt-ctv-tet-2027'), true);
    assert.ok(doc.querySelector('.tt-ctv-tet-fireworks-canvas'));
    assert.ok(events.some((e) => e.reason === 'toggle-enabled'));
  } finally {
    mod.destroyCtvTetTheme();
    win.close();
  }

  // Also test syncCtvTetConfig({}) keeps Live ON, false kills Live & restores #133C31, true turns back ON
  const env2 = buildCtvPortalDom('https://ctv.timestravel.vn/');
  env2.win.requestAnimationFrame = () => 1;
  env2.win.cancelAnimationFrame = () => {};
  try {
    mod.initCtvTetTheme({ doc: env2.doc, win: env2.win, config: {} });
    assert.equal(mod.isCtvTetThemeActive(), true, 'Live starts ON by default');
    assert.equal(env2.doc.body.classList.contains('tt-ctv-tet-2027'), true);
    assert.equal(env2.doc.querySelector('meta[name="theme-color"]').getAttribute('content'), '#7D142C');

    // Server hydration without ctvTet2027ThemeEnabled key keeps Live ON
    const keepOn = mod.syncCtvTetConfig({});
    assert.equal(keepOn.active, true, 'syncCtvTetConfig({}) must keep Live Tết ON');
    assert.equal(env2.doc.body.classList.contains('tt-ctv-tet-2027'), true);

    // Explicit kill-switch false turns OFF and unmounts all Tết DOM + restores #133C31
    const killed = mod.syncCtvTetConfig({ ctvTet2027ThemeEnabled: false });
    assert.equal(killed.active, false, 'syncCtvTetConfig({ ctvTet2027ThemeEnabled: false }) must turn OFF');
    assert.equal(killed.eligible, false);
    assert.equal(env2.doc.body.classList.contains('tt-ctv-tet-2027'), false);
    assert.equal(env2.doc.querySelector('[data-ctv-tet-layer="header-blossoms"]'), null);
    assert.equal(env2.doc.querySelector('.tt-ctv-tet-fireworks-canvas'), null);
    assert.equal(env2.doc.getElementById('tt-ctv-tet-footer-bar'), null);
    assert.equal(env2.doc.getElementById('tt-ctv-tet-drawer-section'), null);
    assert.equal(env2.doc.querySelector('meta[name="theme-color"]').getAttribute('content'), '#133C31');

    // Explicit true turns back ON cleanly
    const synced = mod.syncCtvTetConfig({ ctvTet2027ThemeEnabled: true });
    assert.equal(synced.active, true, 'Admin runtime flag ctvTet2027ThemeEnabled === true must turn theme back ON');
    assert.equal(env2.doc.body.classList.contains('tt-ctv-tet-2027'), true);
    assert.ok(env2.doc.querySelector('[data-ctv-tet-layer="header-blossoms"]'));
    assert.ok(env2.doc.querySelector('.tt-ctv-tet-fireworks-canvas'));
    assert.ok(env2.doc.getElementById('tt-ctv-tet-footer-bar'));
    assert.equal(env2.doc.querySelector('meta[name="theme-color"]').getAttribute('content'), '#7D142C');
  } finally {
    mod.destroyCtvTetTheme();
    env2.win.close();
  }
});

test('M37 [3/6]: Tết Hero Carousel Slide renders exact 3 serif lines + artwork & BenchmarkHub prepends ONLY when active', async () => {
  const mod = await import(repoFileUrl('src/utils/CtvTetTheme.js'));
  const hubSrc = read('src/views/BenchmarkHub.js');
  const { win, doc } = buildCtvPortalDom('https://ctv.timestravel.vn/?tet_preview=1');

  try {
    const slide = mod.renderCtvTetHeroSlide({ doc });
    assert.ok(slide, 'renderCtvTetHeroSlide must return a DOM element');
    assert.equal(slide.classList.contains('tt-ctv-tet-hero-slide'), true);
    assert.equal(slide.getAttribute('data-ctv-tet-slide'), 'ctv-tet-2027');

    assert.equal(slide.querySelector('.tt-ctv-tet-hero-eyebrow')?.textContent, 'CHÀO XUÂN ĐINH MÙI · 2027');
    assert.equal(slide.querySelector('.tt-ctv-tet-hero-title')?.textContent, 'Du xuân rực rỡ');
    assert.equal(slide.querySelector('.tt-ctv-tet-hero-sub')?.textContent, 'Đón Tết như mơ');

    // Verify approved cache-busted WebP hero artwork (Desktop: 1600x494 [2340:722]; Mobile: 1080x661 [1604:981])
    const heroImg = slide.querySelector('img.tt-ctv-tet-hero-img');
    assert.ok(heroImg, 'Approved hero WebP image must be rendered');
    assert.equal(heroImg.getAttribute('src'), './assets/tet-2027-hero-desktop.webp?v=v6.11.91');
    assert.equal(Number(heroImg.getAttribute('width')), 1600);
    assert.equal(Number(heroImg.getAttribute('height')), 494);
    const mobSource = slide.querySelector('picture source[media="(max-width: 768px)"]');
    assert.ok(mobSource, 'Mobile <source> must point to cache-busted mobile goat artwork');
    assert.equal(mobSource.getAttribute('srcset'), './assets/tet-2027-hero-mobile.webp?v=v6.11.91');

    // Verify WebP binary files exist on disk
    assert.equal(fs.existsSync(resolveRepo('assets/tet-2027-hero-desktop.webp')), true);
    assert.equal(fs.existsSync(resolveRepo('assets/tet-2027-hero-mobile.webp')), true);

    // Verify banner long golden firework rays layer (Desktop + Mobile SVGs, zero round dots)
    assert.ok(mod.CTV_TET_BANNER_FIREWORKS?.desktop?.length === 3, 'Must export 3 desktop banner firework bursts');
    assert.ok(mod.CTV_TET_BANNER_FIREWORKS?.mobile?.length === 3, 'Must export 3 mobile banner firework bursts');
    const bfwLayer = slide.querySelector('.tt-ctv-tet-banner-fireworks[data-ctv-tet-layer="banner-fireworks"]');
    assert.ok(bfwLayer, 'Banner fireworks layer must mount inside hero slide');
    assert.ok(bfwLayer.querySelector('.tt-ctv-tet-banner-fw-svg--desktop'), 'Desktop banner fireworks SVG must exist');
    assert.ok(bfwLayer.querySelector('.tt-ctv-tet-banner-fw-svg--mobile'), 'Mobile banner fireworks SVG must exist');
    assert.equal(bfwLayer.querySelectorAll('circle').length, 0, 'Banner fireworks must draw golden rays ONLY (0 circles)');
    assert.ok(bfwLayer.querySelectorAll('line.tt-ctv-tet-banner-ray').length >= 60, 'Banner fireworks must render long golden ray lines');

    // Verify Desktop (12 gems) + Mobile (14 gems) in-place 4-point diamond horn sparkle layer
    assert.ok(Array.isArray(mod.CTV_TET_DIAMOND_SPARKLES) && mod.CTV_TET_DIAMOND_SPARKLES.length === 12, 'Must export 12 desktop diamond sparkle coordinates');
    assert.ok(Array.isArray(mod.CTV_TET_MOBILE_DIAMOND_SPARKLES) && mod.CTV_TET_MOBILE_DIAMOND_SPARKLES.length === 14, 'Must export 14 mobile diamond sparkle coordinates');
    const sparkleLayer = slide.querySelector('.tt-ctv-tet-diamond-sparkles[data-ctv-tet-layer="diamond-sparkles"]');
    assert.ok(sparkleLayer, 'Diamond sparkle layer must mount inside hero slide');
    const deskStars = [...sparkleLayer.querySelectorAll('[data-diamond-variant="desktop"] .tt-ctv-tet-diamond-star')];
    assert.equal(deskStars.length, 12, 'Must render all 12 desktop in-place diamond stars');
    const deskDelays = new Set();
    for (let i = 0; i < deskStars.length; i += 1) {
      const star = deskStars[i];
      const gem = mod.CTV_TET_DIAMOND_SPARKLES[i];
      assert.equal(star.getAttribute('data-gem-id'), gem.id);
      assert.equal(star.style.left, `${gem.x}%`);
      assert.equal(star.style.top, `${gem.y}%`);
      assert.ok(gem.x >= 79 && gem.x <= 89, `Desktop gem ${gem.id} X must sit on goat horn (79%-89%), got ${gem.x}%`);
      assert.ok(gem.y >= 12 && gem.y <= 38, `Desktop gem ${gem.id} Y must sit on goat horn (12%-38%), got ${gem.y}%`);
      assert.ok(star.querySelector('svg.tt-ctv-tet-diamond-star-svg path'), `Desktop gem ${gem.id} must render 4-point star SVG`);
      deskDelays.add(gem.delay);
    }
    assert.equal(deskDelays.size, 12, 'All 12 desktop diamond stars must have staggered twinkle delays');

    const mobStars = [...sparkleLayer.querySelectorAll('[data-diamond-variant="mobile"] .tt-ctv-tet-diamond-star')];
    assert.equal(mobStars.length, 14, 'Must render all 14 mobile in-place diamond stars');
    const mobDelays = new Set();
    for (let i = 0; i < mobStars.length; i += 1) {
      const star = mobStars[i];
      const gem = mod.CTV_TET_MOBILE_DIAMOND_SPARKLES[i];
      assert.equal(star.getAttribute('data-gem-id'), gem.id);
      assert.equal(star.style.left, `${gem.x}%`);
      assert.equal(star.style.top, `${gem.y}%`);
      assert.ok(gem.x >= 69 && gem.x <= 87, `Mobile gem ${gem.id} X must sit on goat horn (69%-87%), got ${gem.x}%`);
      assert.ok(gem.y >= 15 && gem.y <= 31, `Mobile gem ${gem.id} Y must sit on goat horn (15%-31%), got ${gem.y}%`);
      assert.ok(star.querySelector('svg.tt-ctv-tet-diamond-star-svg path'), `Mobile gem ${gem.id} must render 4-point star SVG`);
      mobDelays.add(gem.delay);
    }
    assert.equal(mobDelays.size, 14, 'All 14 mobile diamond stars must have staggered twinkle delays');

    // Verify BenchmarkHub.js wiring contract & always-slide-0 on fresh/initial render when Tết is active
    assert.ok(hubSrc.includes("from '../utils/CtvTetTheme.js'"), 'BenchmarkHub must import CtvTetTheme.js');
    assert.ok(hubSrc.includes('const showCtvTet = isCtvTetThemeActive();'), 'BenchmarkHub renderHeroSlider must gate on isCtvTetThemeActive()');
    assert.ok(hubSrc.includes('__ctvTet2027Slide: true, id: CTV_TET_SLIDE_ID'), 'BenchmarkHub must prepend __ctvTet2027Slide when active');
    assert.ok(hubSrc.includes('renderCtvTetHeroSlide({ doc: document })'), 'BenchmarkHub drawSlide must render Tết slide via renderCtvTetHeroSlide');
    assert.ok(hubSrc.includes('refreshTetSlide()'), 'BenchmarkHub must expose refreshTetSlide() for instant toggle re-render');
    assert.ok(hubSrc.includes('if (showCtvTet && !sliderUserInteracted && !sliderAutoplayTicked)'), 'BenchmarkHub must keep ctv-tet-2027 at slide 0 on initial/fresh render');
    assert.ok(hubSrc.includes('sliderUserInteracted = true;'), 'BenchmarkHub arrows/dots must mark user interaction');
    assert.ok(hubSrc.includes('sliderAutoplayTicked = true;'), 'BenchmarkHub autoplay tick must mark autoplay progression');
  } finally {
    mod.destroyCtvTetTheme();
    win.close();
  }
});

test('M37 [4/6]: Real Edge Fireworks physics (4%-18% & 82%-96% X margins, 0.42-0.50 opacity, expand + gravity + fade to 0) & auto-pause triggers', async () => {
  const mod = await import(repoFileUrl('src/utils/CtvTetTheme.js'));

  // Desktop 1366x768 margin placement (left 4%-18%, right 82%-96%)
  for (let i = 0; i < 12; i += 1) {
    const side = i % 2 === 0 ? 'left' : 'right';
    const b = mod.createCtvEdgeFireworkBurst({ viewportWidth: 1366, viewportHeight: 768, side });
    const xPct = b.x / 1366;
    if (side === 'left') {
      assert.ok(xPct >= 0.04 && xPct <= 0.181, `Desktop left margin burst out of 4%-18% band: ${(xPct * 100).toFixed(1)}%`);
    } else {
      assert.ok(xPct >= 0.819 && xPct <= 0.961, `Desktop right margin burst out of 82%-96% band: ${(xPct * 100).toFixed(1)}%`);
    }
    assert.ok(b.peakOpacity >= 0.42 && b.peakOpacity <= 0.50, `Peak opacity must be 0.42-0.50, got ${b.peakOpacity}`);
    assert.ok(b.particles.length >= 14 && b.particles.length <= 26);
  }

  // Mobile 390x844 edge/upper-margin placement
  const mb = mod.createCtvEdgeFireworkBurst({ viewportWidth: 390, viewportHeight: 844, side: 'right' });
  assert.equal(mb.isMobile, true);
  assert.ok(mb.x / 390 >= 0.819 && mb.x / 390 <= 0.961);
  assert.ok(mb.y / 844 >= 0.119 && mb.y / 844 <= 0.441);

  // Physics integration: radial expansion + downward gravity + smooth fade to 0
  const burst = mod.createCtvEdgeFireworkBurst({ viewportWidth: 1366, viewportHeight: 768, side: 'left', rng: () => 0.5 });
  const initial = burst.particles;
  const step1 = mod.stepCtvFireworkParticles(initial, 0.1);
  const movedDist = step1.reduce((acc, p) => acc + Math.hypot(p.x - p.originX, p.y - p.originY), 0) / step1.length;
  assert.ok(movedDist > 2, `Particles must expand radially outward (avg dist=${movedDist.toFixed(2)})`);

  // Check downward gravity pulls vy positively over time
  const avgVy0 = initial.reduce((s, p) => s + p.vy, 0) / initial.length;
  const avgVy1 = step1.reduce((s, p) => s + p.vy, 0) / step1.length;
  assert.ok(avgVy1 > avgVy0, `Gravity must increase average vy (${avgVy0.toFixed(2)} -> ${avgVy1.toFixed(2)})`);

  // Advance until fully faded to alpha === 0
  let cur = step1;
  for (let i = 0; i < 40; i += 1) {
    cur = mod.stepCtvFireworkParticles(cur, 0.1);
  }
  assert.equal(cur.every((p) => p.alpha === 0), true, 'All particles must fade smoothly to alpha === 0');

  // Auto-pause: click Tạm dừng hiệu ứng, document.hidden, prefers-reduced-motion
  const { win, doc } = buildCtvPortalDom('https://ctv.timestravel.vn/?tet_preview=1');
  let motionMatches = false;
  let motionListener = null;
  win.matchMedia = () => ({
    get matches() { return motionMatches; },
    addEventListener: (_ev, fn) => { motionListener = fn; },
    removeEventListener: () => {}
  });
  win.requestAnimationFrame = () => 1;
  win.cancelAnimationFrame = () => {};

  try {
    const ctrl = mod.initCtvTetTheme({ doc, win, config: {} });
    assert.equal(ctrl.getState().paused, false);
    assert.equal(ctrl.getState().fireworksRunning, true);

    // 1) Click footer Tạm dừng hiệu ứng button
    const pauseBtn = doc.querySelector('#tt-ctv-tet-footer-bar [data-ctv-tet-action="toggle-pause"]');
    pauseBtn.click();
    assert.equal(ctrl.getState().paused, true);
    assert.equal(ctrl.getState().fireworksRunning, false);
    assert.equal(doc.body.classList.contains('tt-ctv-tet-paused'), true);
    assert.equal(pauseBtn.textContent, 'Bật hiệu ứng');
    assert.equal(win.localStorage.getItem(mod.CTV_TET_LS_PAUSED), '1');

    // Resume
    pauseBtn.click();
    assert.equal(ctrl.getState().paused, false);
    assert.equal(ctrl.getState().fireworksRunning, true);
    assert.equal(pauseBtn.textContent, 'Tạm dừng hiệu ứng');

    // 2) document.hidden -> visibilitychange
    Object.defineProperty(doc, 'hidden', { configurable: true, get: () => true });
    doc.dispatchEvent(new win.Event('visibilitychange'));
    assert.equal(ctrl.getState().paused, true, 'Must auto-pause when document.hidden === true');
    assert.equal(ctrl.getState().fireworksRunning, false);

    Object.defineProperty(doc, 'hidden', { configurable: true, get: () => false });
    doc.dispatchEvent(new win.Event('visibilitychange'));
    assert.equal(ctrl.getState().paused, false, 'Must resume when document visible again');

    // 3) prefers-reduced-motion: reduce
    motionMatches = true;
    if (motionListener) motionListener({ matches: true });
    assert.equal(ctrl.getState().paused, true, 'Must auto-pause on prefers-reduced-motion: reduce');
    assert.equal(ctrl.getState().fireworksRunning, false);
  } finally {
    mod.destroyCtvTetTheme();
    win.close();
  }
});

test('M37 [5/6]: CSS Desktop 2-corner vs Mobile right-only blossom rule, ruby header, gold border, champagne backdrop & z-index:40 canvas', () => {
  const css = read('assets/ctv-tet-2027.css');

  // Strict scoping to body.tt-ctv-tet-2027 & zero KLV leakage
  assert.ok(!css.includes('#tt-ops-root'), 'CTV Tết CSS must NEVER touch #tt-ops-root');
  assert.ok(!css.includes('tt-tet-2027'), 'CTV Tết CSS must NEVER collide with KLV .tt-tet-2027 class');

  // Ruby header & golden bottom border
  assert.ok(css.includes('#7D142C') && css.includes('#9B1C36'), 'Header must use deep ruby gradient #7D142C -> #9B1C36');
  assert.ok(css.includes('#D4AF37'), 'Header must have thin golden bottom border #D4AF37');

  // Champagne backdrop & crisp white cards
  assert.ok(css.includes('#FBF4E4'), 'Body backdrop must use soft warm champagne #FBF4E4');
  assert.ok(css.includes('#FFFFFF'), 'Cards/nav/content must remain crisp white #FFFFFF');

  // Desktop (>= 769px) 2-corner blossoms vs Mobile (<= 768px) right-only branch
  assert.ok(css.includes('@media (min-width: 769px)'), 'Must define desktop >= 769px media query');
  assert.ok(css.includes('@media (max-width: 768px)'), 'Must define mobile <= 768px media query');
  const mobileBlock = css.slice(css.indexOf('@media (max-width: 768px)'), css.indexOf('/* ============================================================================\n * 4.'));
  assert.ok(mobileBlock.includes('.tt-ctv-tet-blossom--left') && mobileBlock.includes('display: none !important'), 'Mobile MUST hide left desktop blossom branch');
  assert.ok(mobileBlock.includes('.tt-ctv-tet-blossom--mobile-right') && mobileBlock.includes('display: block'), 'Mobile MUST show ONLY right-side mobile blossom branch');

  // Desktop diamond goat aspect ratio (2340 / 722), #4A040E border rim & in-place twinkle + banner fireworks (NO gradient sweep)
  const cssNoComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(cssNoComments.includes('background: #4A040E !important;'), 'Slider background must match deep maroon banner rim');
  assert.ok(cssNoComments.includes('aspect-ratio: 2340 / 722;'), 'Desktop hero slide must match 2340:722 diamond goat aspect ratio');
  assert.ok(cssNoComments.includes('@keyframes ttCtvTetDiamondTwinkle'), 'Must define in-place diamond twinkle keyframes');
  assert.ok(cssNoComments.includes('@keyframes ttCtvTetBannerRay'), 'Must define banner golden firework ray keyframes');
  assert.ok(cssNoComments.includes('body.tt-ctv-tet-2027.tt-ctv-tet-paused .tt-ctv-tet-diamond-sparkles'), 'Paused state must stop diamond sparkles');
  assert.ok(cssNoComments.includes('body.tt-ctv-tet-2027.tt-ctv-tet-paused .tt-ctv-tet-banner-fireworks'), 'Paused state must stop banner fireworks');
  assert.ok(!/background-position|sweep|translateX\(/i.test(cssNoComments), 'Must NOT use a gradient sweep or horizontal slide across the horn');

  // Mobile (<= 768px): full uncropped 1604/981 goat banner, toggle mobile diamond sparkles & fireworks ON, compact outer-edge arrows
  const mobileHeroIdx = css.indexOf('aspect-ratio: 1604 / 981;');
  assert.ok(mobileHeroIdx > 0, 'Mobile hero slide must keep exact 1604:981 goat aspect ratio');
  const mobileHeroEnd = css.indexOf('@media (max-width: 400px)', mobileHeroIdx);
  const mobileHeroSection = css.slice(mobileHeroIdx - 220, mobileHeroEnd > mobileHeroIdx ? mobileHeroEnd : mobileHeroIdx + 2400);
  assert.ok(mobileHeroSection.includes('min-height: 0;') && mobileHeroSection.includes('max-height: none;'), 'Mobile hero slide must not clamp/crop height');
  assert.ok(mobileHeroSection.includes('object-fit: contain;'), 'Mobile hero image must render 100% uncropped');
  assert.ok(mobileHeroSection.includes('.tt-ctv-tet-diamond-group--desktop') && mobileHeroSection.includes('display: none !important;'), 'Mobile must hide desktop diamond coordinate set');
  assert.ok(mobileHeroSection.includes('.tt-ctv-tet-diamond-group--mobile') && mobileHeroSection.includes('display: block !important;'), 'Mobile must show mobile diamond coordinate set');
  assert.ok(mobileHeroSection.includes('.tt-ctv-tet-banner-fw-svg--mobile') && mobileHeroSection.includes('display: block !important;'), 'Mobile must show mobile banner fireworks SVG');
  assert.ok(mobileHeroSection.includes('.tt-slider .tt-slide-arrow') && mobileHeroSection.includes('width: 28px;') && mobileHeroSection.includes('left: 6px;') && mobileHeroSection.includes('right: 6px;'), 'Mobile slider arrows must be compact at outer edges so text stays uncovered');

  // Fireworks canvas positioning & pointer-events: none & reduced-motion
  assert.ok(css.includes('.tt-ctv-tet-fireworks-canvas'));
  assert.ok(css.includes('position: fixed;') && css.includes('inset: 0;') && css.includes('pointer-events: none !important;') && css.includes('z-index: 40;'));
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'));
  const rmBlock = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.ok(rmBlock.includes('.tt-ctv-tet-diamond-sparkles'), 'prefers-reduced-motion must disable diamond sparkles too');
  assert.ok(rmBlock.includes('.tt-ctv-tet-banner-fireworks'), 'prefers-reduced-motion must disable banner fireworks too');

  // Item #6: High-contrast #tt-bell-t29-bar buttons overriding white-on-white mast-right rule
  const p4Css = read('assets/prompt4.css');
  const pilot5Src = read('assets/pilot5.js');
  assert.ok(p4Css.includes('#tt-hdr-noti-pop #tt-bell-t29-bar button.action.soft'), 'prompt4.css must override mast-right .action.soft inside #tt-bell-t29-bar');
  assert.ok(p4Css.includes('color:#133C31 !important;') && p4Css.includes('background:#133C31 !important;'), 'prompt4.css must define high-contrast normal & active button colors for #tt-bell-t29-bar');
  assert.ok(p4Css.includes('#tt-bell-push-btn.is-push-enabled') && p4Css.includes('color:#065F46 !important;'), 'prompt4.css must style enabled push button with crisp emerald contrast');
  assert.ok(css.includes('#tt-bell-t29-bar button.tt-bell-tab-btn[aria-pressed="true"]') && css.includes('#7D142C'), 'ctv-tet-2027.css must style active bell filter tab in crisp ruby under Tết theme');
  assert.ok(pilot5Src.includes("tabAll.setAttribute('aria-pressed','true')") && pilot5Src.includes("pushBtn.setAttribute('data-push-enabled','1')"), 'pilot5.js must set initial aria-pressed and data-push-enabled on #tt-bell-t29-bar controls');
});

test('M37 [6/6]: Zero Unicode Emoji, Zero external CDN, Zero KLV/catalog.html leakage & index.html + prompt4.js wiring', async () => {
  const jsSrc = read('src/utils/CtvTetTheme.js');
  const cssSrc = read('assets/ctv-tet-2027.css');
  const idxHtml = read('index.html');
  const p4Src = read('assets/prompt4.js');

  // Zero Unicode Emoji (Extended_Pictographic)
  const emojiRx = /\p{Extended_Pictographic}/u;
  assert.equal(emojiRx.test(jsSrc), false, 'CtvTetTheme.js must contain ZERO Unicode emoji');
  assert.equal(emojiRx.test(cssSrc), false, 'ctv-tet-2027.css must contain ZERO Unicode emoji');

  // Zero external CDN URLs
  const urlRx = /https?:\/\//i;
  assert.equal(urlRx.test(jsSrc), false, 'CtvTetTheme.js must contain ZERO external CDN URLs');
  assert.equal(urlRx.test(cssSrc), false, 'ctv-tet-2027.css must contain ZERO external CDN URLs');

  // Zero KLV / #tt-ops-root / Ops* imports & zero round firework dots (ctx.arc)
  assert.ok(!/OpsTetTheme|OpsClient|src\/views\/ops\//i.test(jsSrc), 'CtvTetTheme.js must NEVER import Ops/KLV modules');
  assert.ok(!/ctx\.arc\s*\(/i.test(jsSrc), 'Fireworks renderer must draw slender golden rays ONLY (0 round dots)');
  assert.ok(!/ctvTet2027ThemeEnabled\s*:\s*true/i.test(p4Src), 'prompt4.js must NEVER default-enable ctvTet2027ThemeEnabled on Live');

  // Portal guard refuses KLV & catalog.html even with ?tet_preview=1
  const mod = await import(repoFileUrl('src/utils/CtvTetTheme.js'));
  const klvEnv = buildCtvPortalDom('https://ctv.timestravel.vn/KLV?tet_preview=1');
  klvEnv.doc.documentElement.dataset.entry = 'klv';
  try {
    const r = mod.initCtvTetTheme({ doc: klvEnv.doc, win: klvEnv.win, config: { ctvTet2027ThemeEnabled: true } });
    assert.equal(r.ok, false, 'Must refuse to initialize on /KLV');
    assert.equal(klvEnv.doc.body.classList.contains('tt-ctv-tet-2027'), false);
  } finally {
    mod.destroyCtvTetTheme();
    klvEnv.win.close();
  }

  const catEnv = buildCtvPortalDom('https://ctv.timestravel.vn/catalog.html?tet_preview=1');
  try {
    const r = mod.initCtvTetTheme({ doc: catEnv.doc, win: catEnv.win, config: { ctvTet2027ThemeEnabled: true } });
    assert.equal(r.ok, false, 'Must refuse to initialize on catalog.html');
    assert.equal(catEnv.doc.body.classList.contains('tt-ctv-tet-2027'), false);
  } finally {
    mod.destroyCtvTetTheme();
    catEnv.win.close();
  }

  // index.html wiring & CRLF preservation
  assert.match(idxHtml, /\.\/assets\/ctv-tet-2027\.css\?v=v\d+\.\d+\.\d+/, 'index.html must load ctv-tet-2027.css');
  assert.equal((idxHtml.replace(/\r\n/g, '').match(/\n/g) || []).length, 0, 'index.html must preserve 100% CRLF line endings');

  // prompt4.js boot & config sync wiring
  assert.ok(p4Src.includes("from '../src/utils/CtvTetTheme.js'"), 'prompt4.js must import CtvTetTheme.js');
  assert.ok(p4Src.includes('initCtvTetTheme('), 'prompt4.js must call initCtvTetTheme() on boot');
  assert.ok(p4Src.includes('syncCtvTetConfig(d)'), 'prompt4.js must sync siteContent.design config into CtvTetTheme');
});
