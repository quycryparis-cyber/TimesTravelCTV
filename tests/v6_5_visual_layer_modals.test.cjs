'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

let Window;
try {
  ({ Window } = require(__pWork('tools', 'node_modules', 'happy-dom')));
} catch (_) {
  ({ Window } = require('happy-dom'));
}

test('v6.5 LayerOverrides: Zero-FOUC CSS cascade (0,2,0 -> 0,3,0), CSS/XSS injection neutralization, Price Guard, Quota Guard & 3-Way Rebase', async () => {
  const {
    makeGroupKey,
    makeItemKey,
    compileLayerOverridesCss,
    checkDesignPayloadBudget,
    rebaseDesignKeyLevel3Way,
    normalizeDesignSchemaV65
  } = await import('../src/utils/LayerOverrides.js');

  // 1. Backward-compatible schema normalization from v6.4.0
  const norm = normalizeDesignSchemaV65({ designRev: 4, zones: { home_top: [] } });
  assert.deepEqual(norm.layerOverrides, { groups: {}, items: {} });
  assert.deepEqual(norm.dynamicZones, {});
  assert.deepEqual(norm.historyIndex, []);

  // 2. Group vs Item specificity & malicious selector injection protection
  const gKey = makeGroupKey('tickets', 'card-cta');
  const iKey = makeItemKey('tickets', 'card-cta', 'tk-3');
  const evilKey = makeItemKey('tickets', 'card-cta', '"] { position:fixed; inset:0; z-index:99999 } </style><script>alert(1)</script> /*');

  const css = compileLayerOverridesCss({
    groups: {
      [gKey]: { bg: '#ea580c', col: '#ffffff', rad: 999, fsD: 15, fsM: 13, vis: 'hidden' }
    },
    items: {
      [iKey]: { bg: '#133C31', fw: 800, in: 'fade-up', loop: 'pulse-soft', hov: 'lift-up' },
      [evilKey]: { bg: 'red; position:fixed; url(javascript:alert(1))', col: '#111111' }
    }
  });

  assert.ok(css.includes('[data-tt-scope="tickets"] [data-tt-slot="card-cta"]'), 'Group rule must emit (0,2,0)');
  assert.ok(css.includes('[data-tt-scope="tickets"] [data-tt-entity-id="tk-3"] [data-tt-slot="card-cta"]'), 'Item rule must emit (0,3,0)');
  assert.ok(css.includes(':not([data-tt-sheet-locked]):not(.tt-price-cell):not([data-tt-price-guard="1"])'), 'vis:hidden must exclude price-protected nodes');
  assert.ok(!css.includes('z-index:99999'), 'Malicious attribute selector breakout must be hex-escaped');
  assert.ok(!css.includes('</style>') && !css.includes('<script>'), 'HTML </style> breakout inside CSS must be hex-escaped');
  assert.ok(!css.includes('javascript:'), 'Malicious CSS property injection must be dropped');

  // 3. Quota Guard rejects oversized raw Base64 (> 42 KB) and > 750 KB payloads
  const bigDataUrl = 'data:image/webp;base64,' + 'A'.repeat(50_000);
  const badBudget = checkDesignPayloadBudget({
    layerOverrides: { items: { [iKey]: { src: bigDataUrl } } }
  });
  assert.equal(badBudget.ok, false);
  assert.equal(badBudget.hasOversizedDataUrl, true);

  const cleanBudget = checkDesignPayloadBudget(norm);
  assert.equal(cleanBudget.ok, true);

  // 4. Key-Level 3-Way Rebase merges non-overlapping concurrent edits cleanly
  const base = { designRev: 2, layerOverrides: { groups: {}, items: {} }, dynamicZones: {} };
  const adminA = {
    designRev: 2,
    layerOverrides: { groups: { [gKey]: { bg: '#ea580c' } }, items: {} },
    dynamicZones: {}
  };
  const serverFromAdminB = {
    designRev: 3,
    layerOverrides: { groups: {}, items: {} },
    dynamicZones: { 'tickets:after-callout': [{ id: 'mzb_1', type: 'static_image' }] }
  };
  const rebased = rebaseDesignKeyLevel3Way(base, adminA, serverFromAdminB);
  assert.equal(rebased.ok, true);
  assert.equal(rebased.conflictKeys.length, 0);
  assert.equal(rebased.merged.layerOverrides.groups[gKey].bg, '#ea580c');
  assert.equal(rebased.merged.dynamicZones['tickets:after-callout'].length, 1);
});

test('v6.5 MediaEdge: CSP media-src/frame-src, GIF Edge upload & Byte-Level Animated GIF/VP8X WebP bypass', async () => {
  const headersTxt = fs.readFileSync(path.join(ROOT, '_headers'), 'utf8');
  assert.match(headersTxt, /media-src 'self' blob: https:\/\/media\.timestravel\.vn https:;/);
  assert.ok(!/media-src[^;]*data:/i.test(headersTxt), 'media-src must not allow data:');
  assert.ok(headersTxt.includes('https://drive.google.com') && headersTxt.includes('https://player.vimeo.com'));

  const { isAnimatedImageBuffer } = await import('../src/utils/ImageCompressor.js');
  const { MEDIA_PRESETS } = await import('../src/utils/MediaUploader.js');
  assert.ok(MEDIA_PRESETS.anim && MEDIA_PRESETS.anim.maxBytes >= 1_500_000);

  // GIF89a header
  const gif89 = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00]);
  assert.equal(isAnimatedImageBuffer(gif89), true);

  // Animated WebP with VP8X animation flag bit 0x02 at byte 20 (even when ICCP chunk precedes ANIM)
  const vp8xAnim = new Uint8Array(30);
  vp8xAnim.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  vp8xAnim.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
  vp8xAnim.set([0x56, 0x50, 0x38, 0x58], 12); // VP8X
  vp8xAnim[20] = 0x02 | 0x20; // Animation + ICCP bits
  assert.equal(isAnimatedImageBuffer(vp8xAnim), true);

  // Static VP8X WebP (bit 0x02 off)
  const vp8xStatic = new Uint8Array(vp8xAnim);
  vp8xStatic[20] = 0x20;
  assert.equal(isAnimatedImageBuffer(vp8xStatic), false);

  // Edge /api/media-upload accepts image/gif
  // Updated per The 20 #8 P0: strict RS256 + portal_admins RBAC on media-upload.js
  const { onRequestPost } = await import('../functions/api/media-upload.js');
  let putKey = '';
  const req = new Request('https://ctv.timestravel.vn/api/media-upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer h.p.s' },
    body: JSON.stringify({
      dataUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
      fileName: 'promo-banner',
      folder: 'anim'
    })
  });
  const res = await onRequestPost({
    request: req,
    env: {
      MEDIA_DRIVER: 'r2',
      R2_PUBLIC_BASE: 'https://media.timestravel.vn',
      TT_MEDIA_R2: { async put(k) { putKey = k; } }
    },
    verifyFn: async () => ({ uid: 'u-sa', email: 'book.timestravel@gmail.com', isSuperAdmin: true }),
    loadAdminFn: async () => ({ active: true, staffRole: 'super_admin' })
  });
  const json = await res.json();
  assert.equal(res.status, 200);
  assert.equal(json.ok, true);
  assert.ok(putKey.endsWith('.gif'), 'Uploaded animated GIF must preserve .gif extension');
});

test('v6.5 MediaZoneRuntime & BenchmarkHub: 8 responsive media blocks, tickets:after-callout slot, 1-click button override & capture link reset', async () => {
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const prevGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    localStorage: globalThis.localStorage
  };
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    localStorage: win.localStorage
  });

  try {
    const {
      MEDIA_BLOCK_TEMPLATES,
      createDefaultMediaBlock,
      renderMediaBlockElement,
      parseVideoEmbedInfo,
      preDisposeMediaInPane
    } = await import('../src/utils/MediaZoneRuntime.js');
    const {
      makeGroupKey,
      makeItemKey,
      mountCompiledLayerCss,
      applyStructuralOverrides,
      ensureLayerActionCaptureInstalled
    } = await import('../src/utils/LayerOverrides.js');
    const { createBenchmarkHub } = await import('../src/views/BenchmarkHub.js');

    assert.equal(MEDIA_BLOCK_TEMPLATES.length, 8);
    for (const tpl of MEDIA_BLOCK_TEMPLATES) {
      const blk = createDefaultMediaBlock(tpl.type, { widthPct: 72 });
      const domNode = renderMediaBlockElement(blk, { doc: win.document });
      assert.ok(domNode, `Template ${tpl.type} must render DOM node`);
    }

    // Google Drive & YouTube Shorts video parsing
    const gdInfo = parseVideoEmbedInfo('https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view?usp=sharing');
    assert.equal(gdInfo.kind, 'gdrive_preview');
    assert.equal(gdInfo.embedUrl, 'https://drive.google.com/file/d/1AbCdEfGhIjKlMn/preview');
    const shortsInfo = parseVideoEmbedInfo('https://www.youtube.com/shorts/dQw4w9WgXcQ');
    assert.equal(shortsInfo.kind, 'youtube_shorts');
    assert.equal(shortsInfo.aspectRatio, '9/16');

    // Mount BenchmarkHub on Tickets tab -> verify tickets:after-callout sits between Mr. Toàn callout and .tt-lt-grid
    const host = win.document.createElement('section');
    win.document.body.appendChild(host);

    const gCta = makeGroupKey('tickets', 'card-cta');
    const iCta2 = makeItemKey('tickets', 'card-cta', 'tk-2');
    const layerOverrides = {
      groups: { [gCta]: { txt: 'Xem bảng giá vé 1:2', bg: '#ea580c' } },
      items: {
        [iCta2]: {
          txt: 'Đặt VIP qua Zalo',
          act: { mode: 'override', type: 'copy', target: 'VIP-ZALO-0348191188' }
        }
      }
    };
    mountCompiledLayerCss(layerOverrides, { doc: win.document });

    let copiedText = '';
    ensureLayerActionCaptureInstalled({
      doc: win.document,
      onNavigate: ({ type, target }) => {
        if (type === 'copy') copiedText = target;
      }
    });

    const hub = createBenchmarkHub(host, {});
    hub.setData({
      hotels: [{ id: 'h1', hotelName: 'Shilla Monogram', province: 'Đà Nẵng', minPrice: 3000000 }],
      siteContent: {
        design: {
          layerOverrides,
          dynamicZones: {
            'tickets:after-callout': [createDefaultMediaBlock('video_slider_combo')]
          }
        },
        tickets: [
          { id: 'tk-1', title: 'Fansipan Legend', destination: 'Sa Pa', prices: [{ label: 'NL', agencyPrice: 800000 }], active: true },
          { id: 'tk-2', title: 'Bà Nà Hills', destination: 'Đà Nẵng', prices: [{ label: 'NL', agencyPrice: 900000 }], active: true }
        ]
      }
    });

    hub.setTab('tickets');

    const callout = host.querySelector('.tt-desk-callout');
    const anchorAfterCallout = host.querySelector('[data-tt-anchor="tickets:after-callout"]');
    const grid = host.querySelector('.tt-lt-grid');
    assert.ok(callout && anchorAfterCallout && grid, 'Tickets pane must render callout, tickets:after-callout anchor, and ticket grid');
    assert.equal(callout.nextElementSibling, anchorAfterCallout, 'tickets:after-callout must sit directly below Mr. Toàn callout bar');
    assert.ok(anchorAfterCallout.querySelector('.tt-mzb-video_slider_combo'), 'Combo video + horizontal slider must render inside tickets:after-callout');

    // Verify group text override on tk-1 and item override + capture action on tk-2
    const btn1 = host.querySelector('[data-tt-entity-id="tk-1"] [data-tt-slot="card-cta"]');
    const btn2 = host.querySelector('[data-tt-entity-id="tk-2"] [data-tt-slot="card-cta"]');
    assert.equal(btn1.textContent.trim(), 'Xem bảng giá vé 1:2');
    assert.equal(btn2.textContent.trim(), 'Đặt VIP qua Zalo');

    // Price cell/line must remain untouched and guarded
    const priceLine = host.querySelector('[data-tt-entity-id="tk-1"] .tt-lt-price');
    assert.equal(priceLine.getAttribute('data-tt-price-guard'), '1');

    // Clicking btn2 triggers overridden copy action WITHOUT opening ticket detail table (no double action!)
    btn2.click();
    assert.equal(copiedText, 'VIP-ZALO-0348191188');
    assert.equal(host.querySelector('.tt-ticket-detail-card'), null, 'Capture override must prevent native ticket detail open');

    // Resetting item override immediately restores group/original behavior without F5
    const cleared = { groups: {}, items: {} };
    applyStructuralOverrides(host, cleared, { scope: 'tickets' });
    assert.equal(btn1.textContent.trim(), 'Chọn vé');
    assert.equal(btn2.textContent.trim(), 'Chọn vé');

    // preDisposeMediaInPane releases video decoder src
    const vid = win.document.createElement('video');
    vid.setAttribute('src', 'https://media.timestravel.vn/autumn-forest.mp4');
    host.appendChild(vid);
    preDisposeMediaInPane(host);
    assert.equal(vid.hasAttribute('src'), false, 'Video src must be stripped before DOM disposal');
  } finally {
    Object.assign(globalThis, prevGlobals);
    win.close();
  }
});

test('v6.5 VisualEditor Pro, Isolated Floating Admin Modals & PWA 6.5.0 Sync', async () => {
  // 1. Verify 6-file version sync (>= 6.5.0) & Zero-KB CTV shell rules
  const verJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
  const curVer = verJson.version;
  const curMinor = curVer.split('.').slice(0, 2).join('.');
  assert.match(curVer, /^\d+\.\d+\.\d+$/);
  const pwaSrc = fs.readFileSync(path.join(ROOT, 'assets/pwa.js'), 'utf8');
  assert.ok(pwaSrc.includes(`APP_VERSION='${curVer}'`));
  const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.ok(swSrc.includes(`'v${curMinor}-pro-1'`) && swSrc.includes(`'v${curVer}'`));
  assert.ok(swSrc.includes('./src/utils/LayerOverrides.js') && swSrc.includes('./src/utils/MediaZoneRuntime.js'));
  assert.ok(!swSrc.includes('VisualEditor.js'), 'VisualEditor must NOT enter CTV service worker precache');
  const lazySrc = fs.readFileSync(path.join(ROOT, 'src/utils/lazyVendor.js'), 'utf8');
  assert.ok(lazySrc.includes(`VENDOR_VER = '${curVer}'`));
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const catalogHtml = fs.readFileSync(path.join(ROOT, 'catalog.html'), 'utf8');
  assert.ok(indexHtml.includes(`?v=v${curMinor}`) && catalogHtml.includes(`?v=v${curMinor}`));

  // 2. Verify Bottom-Left Pencil FAB, removal of #tt-design-open from admin drawer, and floating workspace modal CSS
  assert.ok(indexHtml.includes('id="tt-ve-fab"'), 'Bottom-left Pencil FAB must exist in index.html');
  assert.ok(indexHtml.includes('id="tt-floating-ws-backdrop"'), 'Floating workspace backdrop must exist');
  const adminDrawerMatch = indexHtml.match(/<details[^>]*id="tt-drawer-admin-group"[\s\S]*?<\/details>/);
  assert.ok(adminDrawerMatch, 'Admin group details must exist');
  assert.ok(!adminDrawerMatch[0].includes('Thiết kế giao diện &amp; Banner'), 'Old Design & Banner button must be removed from Admin menu');

  const p4Css = fs.readFileSync(path.join(ROOT, 'assets/prompt4.css'), 'utf8');
  assert.ok(p4Css.includes('.tt-floating-ws-modal') && p4Css.includes('transform:none !important'), 'Floating modal must enforce transform:none !important');

  // 3. E2E happy-dom test: DesignStudio singleTabMode + VisualEditor 3-state pause/resume + Cold History
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const prevGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    localStorage: win.localStorage
  };
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    localStorage: win.localStorage
  });
  win.confirm = () => true;

  try {
    const { renderDesignStudio } = await import('../src/views/DesignStudio.js');
    const dsHost = win.document.createElement('div');
    win.document.body.appendChild(dsHost);
    renderDesignStudio(dsHost, {
      initialTab: 'landtours',
      singleTabMode: true,
      isSuperAdmin: true,
      siteContent: { design: {}, landtours: [], tickets: [], deals: [], inventory: [], incentives: {} },
      hotels: [],
      getAdminToken: async () => 'tok',
      onUpdated: () => {}
    });
    const dsTabs = dsHost.querySelector('.ds-tabs');
    assert.equal(dsTabs.hidden, true, 'singleTabMode must hide multi-tab bar inside isolated pop-up');
    const allTabLabels = [...dsHost.querySelectorAll('.ds-tabs button')].map((b) => b.textContent);
    assert.ok(!allTabLabels.some((t) => t.includes('Giao diện, Màu sắc & Banner')), 'Old banners tab must be removed');

    // VisualEditor 3-state lifecycle & Cold History split
    win.document.body.innerHTML = `
      <main class="wrap">
        <section data-tt-scope="tickets">
          <div class="tt-dyn-anchor is-empty" data-tt-anchor="tickets:after-callout"></div>
          <article data-tt-entity-id="tk-1" data-tt-slot="card">
            <button type="button" class="action p4primary" data-tt-slot="card-cta">Xem bảng giá vé 1:1</button>
          </article>
        </section>
      </main>
    `;
    const { setVendorLoadersForTest } = await import('../src/utils/lazyVendor.js');
    setVendorLoadersForTest({
      loadSortable: async () => ({ create: () => ({ destroy() {} }) }),
      loadDomPurify: async () => null
    });
    const { mountVisualEditor } = await import('../src/views/VisualEditor.js');

    let serverDesign = { designRev: 1, zones: {}, dynamicZones: {}, layerOverrides: { groups: {}, items: {} }, history: [] };
    let coldHistorySaved = null;
    let savedMainDesign = null;

    const ed = mountVisualEditor({
      getSiteContent: () => ({ design: serverDesign }),
      getHotels: () => [],
      getTickets: () => [{ id: 'tk-1', title: 'Fansipan' }],
      adminEmail: 'book.timestravel@gmail.com',
      getAdminToken: async () => 'tok',
      firestore: {
        async fetchPublicContent() { return { design: structuredClone(serverDesign) }; },
        async saveDesignHistory(entries) { coldHistorySaved = structuredClone(entries); return { ok: true, fallbackInline: false }; },
        async fetchDesignHistory() { return { ok: true, entries: coldHistorySaved || [] }; },
        async saveDesign(payload) { savedMainDesign = structuredClone(payload); serverDesign = structuredClone(payload); return payload; }
      },
      onPreviewDesign: (next) => { serverDesign = structuredClone(next); }
    });

    assert.equal(ed.getStateMode(), 'EDIT_ACTIVE');
    assert.ok(win.document.getElementById('tt-ve-toolbox'), 'Draggable Left Toolbox must mount');

    // Pause to browse freely -> preserves active editor session, then resume
    ed.togglePauseBrowse();
    assert.equal(ed.getStateMode(), 'PAUSED_BROWSE');
    assert.equal(ed.isActive(), true);
    assert.equal(ed.isEditing(), false);
    ed.togglePauseBrowse();
    assert.equal(ed.getStateMode(), 'EDIT_ACTIVE');

    // Click button layer -> opens 5-tab LayerInspector -> publish writes Cold History
    const ctaBtn = win.document.querySelector('[data-tt-slot="card-cta"]');
    ctaBtn.click();
    assert.ok(win.document.querySelector('.tt-ve-drawer'), '1-Click on button must open LayerInspector drawer');

    const pubBtn = [...win.document.querySelectorAll('#tt-ve-dock button')].find((b) => b.textContent.trim() === 'Xuất bản');
    pubBtn.click();
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(Array.isArray(coldHistorySaved) && coldHistorySaved.length === 1, 'Publish must write full snapshot to cold design_history');
    assert.equal(savedMainDesign.designRev, 2);

    ed.destroy();
    setVendorLoadersForTest(null);
  } finally {
    Object.assign(globalThis, prevGlobals);
    win.close();
  }
});
