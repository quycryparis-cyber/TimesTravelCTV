'use strict';
const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { Window } = __pHappyDom();

const OWNED_FILES = [
  'src/utils/LayerOverrides.js',
  'src/views/VisualEditor.js',
  'src/views/ve/LayerInspector.js',
  'assets/visual-editor.css',
  'tests/v68_visual_editor.test.cjs'
];

function createDomEnv(url = 'https://ctv.timestravel.vn/#hub', width = 1280, height = 800) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const prevGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Event: globalThis.Event,
    KeyboardEvent: globalThis.KeyboardEvent,
    CustomEvent: globalThis.CustomEvent,
    localStorage: globalThis.localStorage
  };
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    Event: win.Event,
    KeyboardEvent: win.KeyboardEvent,
    CustomEvent: win.CustomEvent,
    localStorage: win.localStorage
  });
  win.confirm = () => true;
  return {
    win,
    cleanup() {
      Object.assign(globalThis, prevGlobals);
      win.close();
    }
  };
}

test('v6.8 VisualEditor [1/5]: LayerOverrides supports 10 VN fonts + 6 legacy aliases + safe badgeBg/backgroundColor/fieldStyles & 0-CDN lazy WOFF2', async () => {
  const { VN_FONT_CATALOG } = await import(__pUrl('src', 'utils', 'FontRegistry.js'));
  const {
    FONT_FAMILY_TOKENS,
    resolveLayerFontToken,
    safeCssColor,
    sanitizeFieldStyle,
    compileLayerOverridesCss,
    compileBannerFieldStylesCss,
    mountCompiledLayerCss
  } = await import(__pUrl('src', 'utils', 'LayerOverrides.js'));

  // 1. All 10 Vietnamese fonts exist in FONT_FAMILY_TOKENS
  assert.equal(VN_FONT_CATALOG.length, 10);
  for (const font of VN_FONT_CATALOG) {
    assert.ok(FONT_FAMILY_TOKENS[font.id], `FONT_FAMILY_TOKENS must support ${font.id}`);
    assert.equal(resolveLayerFontToken(font.id), font.id);
  }

  // 2. 100% backward compatibility with v6.5 legacy aliases
  assert.equal(FONT_FAMILY_TOKENS.default, '');
  assert.match(FONT_FAMILY_TOKENS.sans, /Be Vietnam Pro/);
  assert.match(FONT_FAMILY_TOKENS.serif, /Playfair Display/);
  assert.match(FONT_FAMILY_TOKENS.rounded, /Nunito/);
  assert.match(FONT_FAMILY_TOKENS.display, /Playfair Display/);
  assert.match(FONT_FAMILY_TOKENS.mono, /monospace/);
  assert.equal(resolveLayerFontToken('serif'), 'playfair_display');
  assert.equal(resolveLayerFontToken('rounded'), 'nunito');
  assert.equal(resolveLayerFontToken('sans'), 'be_vietnam_pro');
  assert.equal(resolveLayerFontToken('default'), '');

  // 3. Safe color / badgeBg / backgroundColor sanitizer blocks CSS & XSS injections
  assert.equal(safeCssColor('#15803D'), '#15803D');
  assert.equal(safeCssColor('#dc2626'), '#dc2626');
  assert.equal(safeCssColor('rgb(19, 60, 49)'), 'rgb(19, 60, 49)');
  assert.equal(safeCssColor('rgba(220, 38, 38, 0.9)'), 'rgba(220, 38, 38, 0.9)');
  assert.equal(safeCssColor('red; position:fixed; z-index:99999'), '');
  assert.equal(safeCssColor('url(javascript:alert(1))'), '');

  const cleanedField = sanitizeFieldStyle({
    color: '#FFFFFF',
    badgeBg: '#DC2626',
    fontFamily: 'montserrat'
  });
  assert.deepEqual(cleanedField, {
    color: '#FFFFFF',
    backgroundColor: '#DC2626',
    fontFamily: 'montserrat'
  });

  const evilField = sanitizeFieldStyle({
    color: 'expression(alert(1))',
    backgroundColor: '#123; </style><script>alert(1)</script>',
    fontFamily: 'evil_font'
  });
  assert.deepEqual(evilField, {});

  // 4. compileLayerOverridesCss & compileBannerFieldStylesCss emit safe CSS
  const loCss = compileLayerOverridesCss({
    groups: { 'tickets::card-title': { ff: 'merriweather', col: '#133C31' } },
    items: { 'home::banner-badge::new_1': { badgeBg: '#15803D', color: '#FFFFFF', fontFamily: 'lora' } }
  });
  assert.match(loCss, /Merriweather/);
  assert.match(loCss, /background:#15803D !important/);
  assert.match(loCss, /Lora/);

  const bannerCss = compileBannerFieldStylesCss({
    homeBanners: [
      {
        id: 'new_1',
        badgeBg: '#DC2626',
        fieldStyles: {
          title: { color: '#FFFFFF', fontFamily: 'playfair_display' },
          badge: { color: '#FFF7ED', backgroundColor: '#DC2626', fontFamily: 'montserrat' }
        }
      }
    ]
  });
  assert.match(bannerCss, /\[data-tt-banner-slot="new_1"\] \.tt-hb-title\{[^}]*color:#FFFFFF !important[^}]*Playfair Display/);
  assert.match(bannerCss, /\[data-tt-banner-slot="new_1"\] \.tt-hb-badge\{[^}]*background-color:#DC2626 !important[^}]*Montserrat/);

  // 5. mountCompiledLayerCss mounts both rules & self-hosted WOFF2 @font-face (0 CDN)
  const env = createDomEnv();
  try {
    mountCompiledLayerCss(
      { groups: { 'home::hero-title': { ff: 'roboto' } }, items: {} },
      {
        doc: env.win.document,
        design: {
          homeBanners: [{ id: 'new_1', fieldStyles: { title: { fontFamily: 'playfair_display', color: '#FFFFFF' } } }]
        }
      }
    );
    const compiledEl = env.win.document.getElementById('tt-ve-compiled-css');
    const fontsEl = env.win.document.getElementById('tt-lazy-fonts');
    assert.ok(compiledEl && compiledEl.textContent.includes('Playfair Display'));
    assert.ok(fontsEl, 'mountCompiledLayerCss must inject #tt-lazy-fonts for used web fonts');
    assert.match(fontsEl.textContent, /\.\/assets\/vendor\/fonts\/roboto-400-vietnamese\.woff2/);
    assert.match(fontsEl.textContent, /\.\/assets\/vendor\/fonts\/playfair-display-700-vietnamese\.woff2/);
    assert.equal(fontsEl.textContent.includes('fonts.googleapis.com'), false);
    assert.equal(fontsEl.textContent.includes('fonts.gstatic.com'), false);
  } finally {
    env.cleanup();
  }
});

test('v6.8 VisualEditor [2/5]: Banner Quick Edit has inline [Màu chữ | 10 Font VN] in all 4 fields + [Màu nền] on Nhãn góc trái & Hero Slider support', async () => {
  const env = createDomEnv();
  try {
    env.win.document.body.innerHTML = `
      <main class="wrap" data-tt-scope="home">
        <section class="tt-slider"><div class="tt-slide" data-tt-entity-id="s1"><h2>Slide 1</h2></div></section>
        <div class="tt-hb-grid">
          <article class="tt-hb-card" data-tt-banner-slot="new_1" data-tt-entity-id="new_1">
            <span class="tt-hb-badge" data-tt-slot="banner-badge">KHÁCH SẠN MỚI</span>
            <h3 class="tt-hb-title" data-tt-slot="banner-title">Shilla Monogram</h3>
            <p class="tt-hb-desc" data-tt-slot="banner-desc">Đà Nẵng · 5 sao</p>
            <span class="tt-hb-cta" data-tt-slot="banner-cta">Xem bảng giá</span>
          </article>
        </div>
      </main>
    `;

    const { setVendorLoadersForTest } = await import(__pUrl('src', 'utils', 'lazyVendor.js'));
    setVendorLoadersForTest({
      loadSortable: async () => ({ create: () => ({ destroy() {} }) }),
      loadDomPurify: async () => null
    });

    const { VN_FONT_CATALOG } = await import(__pUrl('src', 'utils', 'FontRegistry.js'));
    const { mountVisualEditor } = await import(__pUrl('src', 'views', 'VisualEditor.js'));

    let liveDesign = {
      designRev: 1,
      heroSlides: [{ id: 's1', badge: 'HOT', title: 'Slide Ban Đầu', subtitle: 'Mô tả', ctaText: 'Xem ngay', mediaType: 'image', mediaUrl: '' }],
      homeBanners: [],
      zones: {},
      dynamicZones: {},
      layerOverrides: { groups: {}, items: {} }
    };

    const ed = mountVisualEditor({
      getSiteContent: () => ({ design: liveDesign }),
      getHotels: () => [{ id: 'h1', hotelName: 'Shilla Monogram', province: 'Đà Nẵng' }],
      adminEmail: 'book.timestravel@gmail.com',
      getAdminToken: async () => 'tok',
      onPreviewDesign: (next) => { liveDesign = structuredClone(next); }
    });

    // Click Banner card -> opens "Sửa nhanh Banner" drawer
    env.win.document.querySelector('[data-tt-banner-slot="new_1"]').click();
    const drawer = env.win.document.querySelector('.tt-ve-drawer');
    assert.ok(drawer, 'Clicking banner card must open Sửa nhanh Banner drawer');

    // Verify all 4 fields have inline [Màu chữ] + [10 Font VN] INSIDE the same .tt-ve-inline-input-shell
    const expectedFields = ['title', 'subtitle', 'badge', 'ctaText'];
    for (const fk of expectedFields) {
      const fieldWrap = drawer.querySelector(`[data-ve-styled-field="${fk}"]`);
      assert.ok(fieldWrap, `Banner field "${fk}" must render wrapped inline styled field`);
      const shell = fieldWrap.querySelector('.tt-ve-inline-input-shell');
      assert.ok(shell, `Field "${fk}" must render .tt-ve-inline-input-shell`);
      assert.ok(shell.querySelector(`[data-banner-inspector-field="${fk}"]`), `Field "${fk}" must contain text input`);
      assert.ok(shell.querySelector(`[data-ve-inline-action="color"][data-ve-inline-field="${fk}"]`), `Field "${fk}" must have inline Màu chữ button`);
      assert.ok(shell.querySelector(`[data-ve-inline-action="font"][data-ve-inline-field="${fk}"]`), `Field "${fk}" must have inline 10 Font button`);

      const bgBtn = shell.querySelector(`[data-ve-inline-action="bg"][data-ve-inline-field="${fk}"]`);
      if (fk === 'badge') {
        assert.ok(bgBtn, 'Nhãn góc trái (badge) MUST have extra Màu nền button');
      } else {
        assert.equal(bgBtn, null, `Field "${fk}" should not have badge bg button`);
      }
    }

    // Open Font picker on Title -> must display exact 10 Vietnamese font names from VN_FONT_CATALOG
    const titleWrap = drawer.querySelector('[data-ve-styled-field="title"]');
    titleWrap.querySelector('[data-ve-inline-action="font"]').click();
    const fontOpts = [...titleWrap.querySelectorAll('.tt-ve-font-opt')];
    assert.equal(fontOpts.length, 10, 'Font popover must display all 10 Vietnamese fonts');
    assert.deepEqual(
      fontOpts.map((b) => b.textContent.trim()),
      VN_FONT_CATALOG.map((f) => f.label)
    );

    // Pick Playfair Display -> triggers ensureFontsLoaded -> injects self-hosted WOFF2, updates design & CSS
    titleWrap.querySelector('[data-font-id="playfair_display"]').click();
    const banner1 = liveDesign.homeBanners.find((b) => b.id === 'new_1');
    assert.equal(banner1.fieldStyles.title.fontFamily, 'playfair_display');
    assert.equal(liveDesign.layerOverrides.items['home::banner-title::new_1'].ff, 'playfair_display');
    const lazyFonts = env.win.document.getElementById('tt-lazy-fonts');
    assert.ok(lazyFonts && lazyFonts.textContent.includes('./assets/vendor/fonts/playfair-display-400-vietnamese.woff2'));
    assert.equal(lazyFonts.textContent.includes('fonts.googleapis.com'), false);

    // Pick Text Color on Title (#DC2626)
    titleWrap.querySelector('[data-ve-inline-action="color"]').click();
    titleWrap.querySelector('[data-swatch-hex="#DC2626"]').click();
    const bannerAfterCol = liveDesign.homeBanners.find((b) => b.id === 'new_1');
    assert.equal(bannerAfterCol.fieldStyles.title.color, '#DC2626');
    assert.equal(liveDesign.layerOverrides.items['home::banner-title::new_1'].col, '#DC2626');

    // Switch Badge Background Color on Nhãn góc trái: Green (#15803D) -> Red (#DC2626)
    const badgeWrap = drawer.querySelector('[data-ve-styled-field="badge"]');
    badgeWrap.querySelector('[data-ve-inline-action="bg"]').click();
    badgeWrap.querySelector('[data-bg-swatch-hex="#15803D"]').click();
    let badgeBanner = liveDesign.homeBanners.find((b) => b.id === 'new_1');
    assert.equal(badgeBanner.badgeBg, '#15803D');
    assert.equal(badgeBanner.fieldStyles.badge.backgroundColor, '#15803D');
    assert.equal(liveDesign.layerOverrides.items['home::banner-badge::new_1'].bg, '#15803D');

    badgeWrap.querySelector('[data-ve-inline-action="bg"]').click();
    badgeWrap.querySelector('[data-bg-swatch-hex="#DC2626"]').click();
    badgeBanner = liveDesign.homeBanners.find((b) => b.id === 'new_1');
    assert.equal(badgeBanner.badgeBg, '#DC2626');
    assert.equal(badgeBanner.fieldStyles.badge.backgroundColor, '#DC2626');
    assert.match(env.win.document.getElementById('tt-ve-compiled-css').textContent, /#DC2626/);

    // Verify Hero Slider drawer also mounts inline [color | font] (+ [bg] on badge)
    const sliderBtn = [...env.win.document.querySelectorAll('#tt-ve-dock button')].find((b) => b.textContent.includes('Hero Slider'));
    sliderBtn.click();
    const heroDrawer = env.win.document.querySelector('.tt-ve-drawer');
    assert.ok(heroDrawer.querySelector('[data-ve-styled-field="badge"] [data-ve-inline-action="bg"]'));
    assert.ok(heroDrawer.querySelector('[data-ve-styled-field="title"] [data-ve-inline-action="font"]'));

    ed.destroy();
    setVendorLoadersForTest(null);
  } finally {
    env.cleanup();
  }
});

test('v6.8 VisualEditor [3/5]: LayerInspector has inline [Màu chữ | 10 Font VN] in Quick Bar & Tab 1, 10-font dropdown & legacy alias compatibility', async () => {
  const env = createDomEnv();
  try {
    env.win.document.body.innerHTML = `
      <main class="wrap">
        <section data-tt-scope="tickets">
          <article data-tt-entity-id="tk-1" data-tt-slot="card">
            <button type="button" class="action p4primary" data-tt-slot="card-cta">Xem bảng giá vé 1:1</button>
          </article>
        </section>
      </main>
    `;

    const { setVendorLoadersForTest } = await import(__pUrl('src', 'utils', 'lazyVendor.js'));
    setVendorLoadersForTest({
      loadSortable: async () => ({ create: () => ({ destroy() {} }) }),
      loadDomPurify: async () => null
    });

    const { VN_FONT_CATALOG } = await import(__pUrl('src', 'utils', 'FontRegistry.js'));
    const { mountVisualEditor } = await import(__pUrl('src', 'views', 'VisualEditor.js'));

    // Pre-populate legacy v6.5 alias 'serif' on tickets::card-cta::tk-1 to verify backward compat
    let liveDesign = {
      designRev: 1,
      zones: {},
      dynamicZones: {},
      layerOverrides: {
        groups: {},
        items: { 'tickets::card-cta::tk-1': { ff: 'serif', col: '#133C31' } }
      }
    };

    const ed = mountVisualEditor({
      getSiteContent: () => ({ design: liveDesign }),
      getHotels: () => [],
      adminEmail: 'book.timestravel@gmail.com',
      getAdminToken: async () => 'tok',
      onPreviewDesign: (next) => { liveDesign = structuredClone(next); }
    });

    env.win.document.querySelector('[data-tt-slot="card-cta"]').click();
    const drawer = env.win.document.querySelector('.tt-ve-drawer');
    assert.ok(drawer, 'LayerInspector drawer must open on layer click');

    // Quick Bar text field has inline [Màu chữ] + [10 Font VN]
    const quickBar = drawer.querySelector('[data-ve-quick-bar="1"]');
    assert.ok(quickBar.querySelector('[data-quick-field="txt"]'));
    assert.ok(quickBar.querySelector('[data-ve-inline-action="color"]'));
    assert.ok(quickBar.querySelector('[data-ve-inline-action="font"]'));

    // Tab 1 text field has inline [Màu chữ] + [10 Font VN]
    const tabPane = drawer.querySelector('.tt-ve-li-pane');
    assert.ok(tabPane.querySelector('[data-li-field="txt"]'));
    assert.ok(tabPane.querySelector('[data-ve-inline-action="color"]'));
    assert.ok(tabPane.querySelector('[data-ve-inline-action="font"]'));

    // Tab 1 font dropdown has default + all 10 Vietnamese fonts & maps legacy 'serif' -> 'playfair_display'
    const ffSelect = tabPane.querySelector('select[data-li-field="ff"]');
    assert.ok(ffSelect, 'Tab 1 must render select[data-li-field="ff"]');
    assert.equal(ffSelect.options.length, 11, 'Font dropdown must have default + 10 Vietnamese fonts');
    assert.equal(ffSelect.value, 'playfair_display', 'Legacy alias "serif" must map cleanly to "playfair_display"');
    const optValues = [...ffSelect.options].slice(1).map((o) => o.value);
    assert.deepEqual(optValues, VN_FONT_CATALOG.map((f) => f.id));

    // Change font via inline Quick Bar button -> selects 'lora' & loads self-hosted WOFF2
    quickBar.querySelector('[data-ve-inline-action="font"]').click();
    quickBar.querySelector('[data-font-id="lora"]').click();
    assert.equal(liveDesign.layerOverrides.items['tickets::card-cta::tk-1'].ff, 'lora');
    assert.equal(ffSelect.value, 'lora');
    assert.match(env.win.document.getElementById('tt-lazy-fonts').textContent, /lora-400-vietnamese\.woff2/);

    ed.destroy();
    setVendorLoadersForTest(null);
  } finally {
    env.cleanup();
  }
});

test('v6.8 VisualEditor [4/5]: Ctrl+Z / Ctrl+Y / Cmd+Shift+Z work across 50 steps without focus lock while preserving native text input Undo', async () => {
  const env = createDomEnv();
  try {
    env.win.document.body.innerHTML = `
      <main class="wrap" data-tt-scope="home">
        <div class="tt-hb-grid">
          <article class="tt-hb-card" data-tt-banner-slot="new_1" data-tt-entity-id="new_1">
            <span class="tt-hb-badge" data-tt-slot="banner-badge">MỚI</span>
            <h3 class="tt-hb-title" data-tt-slot="banner-title">Tiêu đề gốc</h3>
          </article>
        </div>
      </main>
    `;

    const { setVendorLoadersForTest } = await import(__pUrl('src', 'utils', 'lazyVendor.js'));
    setVendorLoadersForTest({
      loadSortable: async () => ({ create: () => ({ destroy() {} }) }),
      loadDomPurify: async () => null
    });

    const { mountVisualEditor, MAX_UNDO_STEPS } = await import(__pUrl('src', 'views', 'VisualEditor.js'));
    assert.equal(MAX_UNDO_STEPS, 50);

    let liveDesign = {
      designRev: 1,
      homeBanners: [],
      zones: {},
      dynamicZones: {},
      layerOverrides: { groups: {}, items: {} }
    };

    const ed = mountVisualEditor({
      getSiteContent: () => ({ design: liveDesign }),
      getHotels: () => [],
      adminEmail: 'book.timestravel@gmail.com',
      getAdminToken: async () => 'tok',
      onPreviewDesign: (next) => { liveDesign = structuredClone(next); }
    });

    env.win.document.querySelector('[data-tt-banner-slot="new_1"]').click();

    const getTitleWrap = () => env.win.document.querySelector('.tt-ve-drawer [data-ve-styled-field="title"]');
    const getBadgeWrap = () => env.win.document.querySelector('.tt-ve-drawer [data-ve-styled-field="badge"]');

    // Step 1: Change title font to playfair_display
    getTitleWrap().querySelector('[data-ve-inline-action="font"]').click();
    getTitleWrap().querySelector('[data-font-id="playfair_display"]').click();
    assert.equal(liveDesign.homeBanners.find((b) => b.id === 'new_1').fieldStyles.title.fontFamily, 'playfair_display');

    // Step 2: Change badge bg to red #DC2626
    getBadgeWrap().querySelector('[data-ve-inline-action="bg"]').click();
    getBadgeWrap().querySelector('[data-bg-swatch-hex="#DC2626"]').click();
    assert.equal(liveDesign.homeBanners.find((b) => b.id === 'new_1').badgeBg, '#DC2626');

    // Step 3: Change title color via native <input type="color"> (focus stays on color input!)
    getTitleWrap().querySelector('[data-ve-inline-action="color"]').click();
    const colorPicker = getTitleWrap().querySelector('input[type="color"]');
    colorPicker.value = '#14284b';
    colorPicker.dispatchEvent(new env.win.Event('change', { bubbles: true }));
    assert.equal(liveDesign.homeBanners.find((b) => b.id === 'new_1').fieldStyles.title.color.toLowerCase(), '#14284b');

    // Press Ctrl+Z directly on the <input type="color"> (NO blur!) -> MUST Undo Step 3!
    const evCtrlZOnColor = new env.win.KeyboardEvent('keydown', {
      key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true, cancelable: true
    });
    colorPicker.dispatchEvent(evCtrlZOnColor);
    assert.equal(evCtrlZOnColor.defaultPrevented, true, 'Ctrl+Z on <input type="color"> must trigger editor Undo');
    assert.equal(liveDesign.homeBanners.find((b) => b.id === 'new_1').fieldStyles?.title?.color, undefined);

    // Press Ctrl+Z directly on the reopened drawer's font button -> MUST Undo Step 2 (badgeBg)!
    const fontBtnAfterReopen = getTitleWrap().querySelector('[data-ve-inline-action="font"]');
    const evCtrlZOnBtn = new env.win.KeyboardEvent('keydown', {
      key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true, cancelable: true
    });
    fontBtnAfterReopen.dispatchEvent(evCtrlZOnBtn);
    assert.equal(evCtrlZOnBtn.defaultPrevented, true);
    assert.equal(liveDesign.homeBanners.find((b) => b.id === 'new_1').badgeBg, undefined);

    // Press Ctrl+Y -> MUST Redo Step 2 (badgeBg = #DC2626)!
    const evCtrlY = new env.win.KeyboardEvent('keydown', {
      key: 'y', code: 'KeyY', ctrlKey: true, bubbles: true, cancelable: true
    });
    env.win.document.querySelector('.tt-ve-drawer').dispatchEvent(evCtrlY);
    assert.equal(evCtrlY.defaultPrevented, true, 'Ctrl+Y must trigger editor Redo');
    assert.equal(liveDesign.homeBanners.find((b) => b.id === 'new_1').badgeBg, '#DC2626');

    // Press Cmd+Shift+Z -> MUST Redo Step 3 (title color = #14284B)!
    const evCmdShiftZ = new env.win.KeyboardEvent('keydown', {
      key: 'Z', code: 'KeyZ', metaKey: true, shiftKey: true, bubbles: true, cancelable: true
    });
    env.win.document.dispatchEvent(evCmdShiftZ);
    assert.equal(evCmdShiftZ.defaultPrevented, true, 'Cmd+Shift+Z must trigger editor Redo');
    assert.equal(liveDesign.homeBanners.find((b) => b.id === 'new_1').fieldStyles.title.color.toLowerCase(), '#14284b');

    // Press Ctrl+Z while actively typing in <input type="text"> -> MUST NOT hijack native text Undo!
    const textInput = getTitleWrap().querySelector('input[type="text"]');
    const evCtrlZInText = new env.win.KeyboardEvent('keydown', {
      key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true, cancelable: true
    });
    textInput.dispatchEvent(evCtrlZInText);
    assert.equal(evCtrlZInText.defaultPrevented, false, 'Ctrl+Z inside <input type="text"> must preserve native text Undo');
    assert.equal(liveDesign.homeBanners.find((b) => b.id === 'new_1').fieldStyles.title.color.toLowerCase(), '#14284b');

    // Stress test 50-step history limit via 52 sequential font/color changes + full Ctrl+Z / Ctrl+Y walk
    const cycleFonts = ['be_vietnam_pro', 'inter', 'lora', 'montserrat', 'merriweather', 'roboto', 'nunito'];
    for (let i = 0; i < 52; i++) {
      const fId = cycleFonts[i % cycleFonts.length];
      const tw = getTitleWrap();
      tw.querySelector('[data-ve-inline-action="font"]').click();
      tw.querySelector(`[data-font-id="${fId}"]`).click();
    }
    const undoBtn = [...env.win.document.querySelectorAll('#tt-ve-dock button')].find((b) => b.textContent.includes('Hoàn tác'));
    assert.ok(undoBtn.textContent.includes('(49)'), `50-step history cap must hold index 49, got ${undoBtn.textContent}`);

    // Undo 10 steps via Ctrl+Z on document, then Redo 5 steps via Ctrl+Y
    for (let i = 0; i < 10; i++) {
      env.win.document.dispatchEvent(new env.win.KeyboardEvent('keydown', {
        key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true, cancelable: true
      }));
    }
    assert.ok(undoBtn.textContent.includes('(39)'), `Expected index 39 after 10 Ctrl+Z, got ${undoBtn.textContent}`);
    for (let i = 0; i < 5; i++) {
      env.win.document.dispatchEvent(new env.win.KeyboardEvent('keydown', {
        key: 'y', code: 'KeyY', ctrlKey: true, bubbles: true, cancelable: true
      }));
    }
    assert.ok(undoBtn.textContent.includes('(44)'), `Expected index 44 after 5 Ctrl+Y, got ${undoBtn.textContent}`);

    ed.destroy();
    setVendorLoadersForTest(null);
  } finally {
    env.cleanup();
  }
});

test('v6.8 VisualEditor [5/5]: Preserves 4 pure exports, #tt-ve-dock, 0 Emoji Unicode & 0 Google Fonts CDN across all OWNED_FILES', async () => {
  const veMod = await import(__pUrl('src', 'views', 'VisualEditor.js'));
  for (const fnName of ['computeWcagContrast', 'createEditorHistory', 'buildPublishedDesignPayload', 'restoreFromHistorySnapshot']) {
    assert.equal(typeof veMod[fnName], 'function', `VisualEditor must preserve pure export ${fnName}`);
  }

  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /fonts\.googleapis\.com|fonts\.gstatic\.com/i;
  for (const rel of OWNED_FILES) {
    const src = fs.readFileSync(__pRepo(...rel.split('/')), 'utf8');
    assert.equal(emojiRx.test(src), false, `Disallowed Emoji Unicode found in ${rel}`);
    if (rel !== 'tests/v68_visual_editor.test.cjs') {
      assert.equal(cdnRx.test(src), false, `Disallowed Google Fonts CDN reference found in ${rel}`);
    }
  }
});
