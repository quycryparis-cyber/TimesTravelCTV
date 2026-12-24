'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { Window } = require('./_portable.cjs').loadHappyDom();

const ROOT = path.resolve(__dirname, '..');
const modUrl = (...parts) => pathToFileURL(path.join(ROOT, ...parts)).href;

function withDom(url = 'https://timestravel.vn/') {
  const win = new Window({ url });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    CustomEvent: globalThis.CustomEvent,
    localStorage: globalThis.localStorage
  };
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.Node = win.Node;
  globalThis.CustomEvent = win.CustomEvent;
  globalThis.localStorage = win.localStorage;
  return {
    win,
    restore: async () => {
      Object.assign(globalThis, prev);
      await win.close();
    }
  };
}

test('v6.8.24 Landtour [1/7]: All 6 pilot Da Nang tours match exact 6 WebP images without Rung Dua / NHS / Vinpearl confusion', async () => {
  const {
    PILOT_LANDTOUR_ITINERARY_IMAGES,
    resolveLandtourItineraryImage,
    resolveLandtourItineraryKey
  } = await import(modUrl('src', 'views', 'LandtourDocViewer.js'));

  assert.equal(Object.keys(PILOT_LANDTOUR_ITINERARY_IMAGES).length, 6);

  const cases = [
    {
      row: { id: 'lt-1', title: 'Đà Nẵng – Chùa Linh Ứng – Ngũ Hành Sơn – Hội An', departure: '16:00–21:00' },
      key: 'dn-ngu-hanh-son-hoi-an',
      url: 'assets/landtour-itineraries/dn-ngu-hanh-son-hoi-an.webp'
    },
    {
      row: { id: 'lt-2', title: 'Đà Nẵng – Cù Lao Chàm 1 ngày' },
      key: 'dn-cu-lao-cham',
      url: 'assets/landtour-itineraries/dn-cu-lao-cham.webp'
    },
    {
      row: { id: 'lt-3', title: 'Đà Nẵng – Huế 1 ngày' },
      key: 'dn-hue',
      url: 'assets/landtour-itineraries/dn-hue.webp'
    },
    {
      row: { id: 'lt-4', title: 'Đà Nẵng – Rừng Dừa – Hội An' },
      key: 'dn-rung-dua-hoi-an',
      url: 'assets/landtour-itineraries/dn-rung-dua-hoi-an.webp'
    },
    {
      row: { id: 'lt-5', title: 'Suối Khoáng Nóng Núi Thần Tài – Đà Nẵng' },
      key: 'dn-nui-than-tai',
      url: 'assets/landtour-itineraries/dn-nui-than-tai.webp'
    },
    {
      row: { id: 'lt-6', title: 'Đà Nẵng – Bà Nà Hills 1 ngày' },
      key: 'dn-ba-na-hills',
      url: 'assets/landtour-itineraries/dn-ba-na-hills.webp'
    }
  ];

  for (const c of cases) {
    assert.equal(resolveLandtourItineraryKey(c.row), c.key, `Expected key ${c.key} for ${c.row.title}`);
    const img = resolveLandtourItineraryImage(c.row, null);
    assert.ok(img, `Expected itinerary image for ${c.row.title}`);
    assert.equal(img.tourKey, c.key);
    assert.equal(img.url, c.url);
    assert.equal(img.source, 'pilot_asset');
  }

  // Non-pilot tours must return null (fallback to PDF)
  const nonPilot = [
    { id: 'lt-vin', title: 'Đà Nẵng – Vinpearl Nam Hội An 1 ngày' },
    { id: 'lt-vinw', title: 'VinWonders Nam Hội An' },
    { id: 'lt-pq', title: 'Tour 4 đảo Phú Quốc 1 ngày' },
    { id: 'lt-nt', title: 'Nha Trang – Hòn Mun – Làng Chài' }
  ];
  for (const row of nonPilot) {
    assert.equal(resolveLandtourItineraryKey(row), null, `Non-pilot tour ${row.title} must not match pilot key`);
    assert.equal(resolveLandtourItineraryImage(row, null), null, `Non-pilot tour ${row.title} must fallback to PDF (null)`);
  }
});

test('v6.8.24 Landtour [2/7]: normalizeLandtourScheduleDisplay updates 16:00-21:00 -> 13:30-21:00 ONLY on Ngu Hanh Son - Hoi An & keeps prices 100% intact', async () => {
  const { normalizeLandtourScheduleDisplay } = await import(modUrl('src', 'views', 'LandtourDocViewer.js'));

  const nhs = {
    id: 'lt-nhs',
    title: 'Đà Nẵng – Ngũ Hành Sơn – Hội An (16:00 - 21:00)',
    departure: '16h00 - 21h00',
    shortDesc: 'Khởi hành 16:00–21:00 hằng ngày, tham quan Chùa Linh Ứng.',
    prices: [
      { label: 'Người lớn (16:00–21:00)', retailPrice: 450000, agencyPrice: 380000, unit: 'khách' },
      { label: 'Trẻ em 1m-1m4 (16:00 - 21:00)', retailPrice: 225000, agencyPrice: 190000, unit: 'khách' }
    ]
  };
  const normNhs = normalizeLandtourScheduleDisplay(nhs);
  assert.equal(normNhs.departure, '13:30–21:00');
  assert.ok(normNhs.title.includes('13:30–21:00'));
  assert.ok(normNhs.shortDesc.includes('13:30–21:00'));
  assert.equal(normNhs.prices[0].label, 'Người lớn (13:30–21:00)');
  assert.equal(normNhs.prices[1].label, 'Trẻ em 1m-1m4 (13:30–21:00)');
  // Price numbers must be 100% untouched
  assert.equal(normNhs.prices[0].retailPrice, 450000);
  assert.equal(normNhs.prices[0].agencyPrice, 380000);
  assert.equal(normNhs.prices[1].retailPrice, 225000);
  assert.equal(normNhs.prices[1].agencyPrice, 190000);
  // Pure function: input object not mutated
  assert.equal(nhs.departure, '16h00 - 21h00');

  // Other tours must NOT have their time changed
  const otherTours = [
    { id: 'lt-rd', title: 'Đà Nẵng – Rừng Dừa – Hội An', departure: '16:00–21:00', prices: [{ label: 'Chiều 16:00–21:00', retailPrice: 500000, agencyPrice: 420000 }] },
    { id: 'lt-bn', title: 'Đà Nẵng – Bà Nà Hills', departure: '16:00 - 21:00', prices: [{ label: 'Combo đêm 16:00 - 21:00', retailPrice: 950000, agencyPrice: 850000 }] },
    { id: 'lt-vin', title: 'Đà Nẵng – Vinpearl Nam Hội An', departure: '16:00–21:00', prices: [{ label: 'Vé chiều 16:00–21:00', retailPrice: 600000, agencyPrice: 520000 }] }
  ];
  for (const t of otherTours) {
    const out = normalizeLandtourScheduleDisplay(t);
    assert.equal(out.departure, t.departure, `Other tour ${t.title} must keep original departure`);
    assert.equal(out.prices[0].label, t.prices[0].label, `Other tour ${t.title} must keep original option label`);
  }
});

test('v6.8.24 Landtour [3/7]: Admin designOverrides priority with ?v=<rev> cache-busting & strict Base64 rejection', async () => {
  const { resolveLandtourItineraryImage } = await import(modUrl('src', 'views', 'LandtourDocViewer.js'));

  const tour = { id: 'lt-hue', title: 'Đà Nẵng – Huế 1 ngày' };
  const overrides = {
    'dn-hue': {
      url: 'https://cdn.timestravel.vn/landtour-itineraries/hue-new.webp',
      rev: '2026122201',
      updatedBy: 'admin@timestravel.vn'
    }
  };
  const resolved = resolveLandtourItineraryImage(tour, overrides);
  assert.equal(resolved.source, 'admin_override');
  assert.equal(resolved.url, 'https://cdn.timestravel.vn/landtour-itineraries/hue-new.webp?v=2026122201');
  assert.equal(resolved.rev, '2026122201');

  // Also works when passed full design object { landtourItineraryImages: ... }
  const viaDesign = resolveLandtourItineraryImage(tour, { landtourItineraryImages: overrides });
  assert.equal(viaDesign.url, 'https://cdn.timestravel.vn/landtour-itineraries/hue-new.webp?v=2026122201');

  // Base64 override must be ignored and fall back to pilot asset
  const base64Override = {
    'dn-hue': { url: 'data:image/webp;base64,AAAA', rev: '999' }
  };
  const safeRes = resolveLandtourItineraryImage(tour, base64Override);
  assert.equal(safeRes.source, 'pilot_asset');
  assert.equal(safeRes.url, 'assets/landtour-itineraries/dn-hue.webp');
});

test('v6.8.24 Landtour [4/7]: mountLandtourDocViewer renders responsive vertical image, Lightbox zoom, Zalo Web Share using exact image & PDF fallback for non-pilot', async () => {
  const { mountLandtourDocViewer } = await import(modUrl('src', 'views', 'LandtourDocViewer.js'));
  const env = withDom();
  try {
    // 1. Pilot tour with Admin override -> image mode + Lightbox + Zalo share
    const article = env.win.document.createElement('article');
    article.className = 'tt-lt-article';
    const metaP = env.win.document.createElement('p');
    metaP.className = 'tt-lt-meta';
    metaP.textContent = 'Đà Nẵng · 16:00 - 21:00';
    const host = env.win.document.createElement('div');
    article.append(metaP, host);
    env.win.document.body.append(article);

    let fetchedUrl = '';
    let sharedPayload = null;
    const mockFetch = async (u) => {
      fetchedUrl = String(u);
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'image/webp' },
        arrayBuffer: async () => new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]).buffer
      };
    };
    const mockNav = {
      canShare: ({ files }) => Array.isArray(files) && files.length === 1,
      share: async (payload) => { sharedPayload = payload; }
    };

    const ltNhs = {
      id: 'lt-nhs',
      title: 'Đà Nẵng – Chùa Linh Ứng – Ngũ Hành Sơn – Hội An',
      departure: '16:00–21:00'
    };
    const handle = mountLandtourDocViewer(host, ltNhs, {
      useItineraryImage: true,
      designOverrides: {
        'dn-ngu-hanh-son-hoi-an': {
          url: 'https://cdn.timestravel.vn/itineraries/nhs-v2.webp',
          rev: 'rev42'
        }
      },
      fetchImpl: mockFetch,
      navigatorObj: mockNav
    });

    assert.equal(handle.status, 'IMAGE_READY');
    assert.equal(handle.mode, 'image');
    assert.equal(metaP.textContent, 'Đà Nẵng · 13:30–21:00');

    const img = host.querySelector('img.tt-lt-itinerary-img');
    assert.ok(img, 'Itinerary <img> must render');
    assert.equal(img.src, 'https://cdn.timestravel.vn/itineraries/nhs-v2.webp?v=rev42');
    assert.equal(img.style.width, '100%');
    assert.equal(img.style.height, 'auto');
    assert.equal(img.style.display, 'block');

    const stage = host.querySelector('.tt-lt-img-stage');
    assert.equal(stage.style.maxWidth, '720px');

    // Click image -> Lightbox opens
    img.click();
    const lb = env.win.document.querySelector('.tt-lt-img-lightbox');
    assert.ok(lb, 'Clicking itinerary image must open Lightbox modal');
    assert.equal(lb.querySelector('img.tt-lt-img-lightbox-pic').src, img.src);

    // Share Zalo uses exact same image URL + Web Share File
    const shareRes = await handle.shareItinerary();
    assert.equal(shareRes.ok, true);
    assert.equal(shareRes.method, 'web_share');
    assert.equal(fetchedUrl, 'https://cdn.timestravel.vn/itineraries/nhs-v2.webp?v=rev42');
    assert.ok(sharedPayload && sharedPayload.files && sharedPayload.files.length === 1);
    assert.equal(sharedPayload.files[0].type, 'image/webp');
    assert.ok(sharedPayload.files[0].name.endsWith('.webp'));

    handle.destroy();
    assert.equal(env.win.document.querySelector('.tt-lt-img-lightbox'), null, 'destroy() must remove open Lightbox');

    // 2. Non-pilot tour with Google Doc URL -> keeps PDF fallback
    const hostPdf = env.win.document.createElement('div');
    const hPdf = mountLandtourDocViewer(hostPdf, {
      id: 'lt-pq',
      title: 'Tour Phú Quốc 4 Đảo',
      docUrl: 'https://docs.google.com/document/d/1_uk4Ce6_X5h0Y_Q1h2P8/edit'
    }, { useItineraryImage: true });
    assert.equal(hPdf.status, 'READY_IDLE');
    assert.equal(hostPdf.querySelector('img.tt-lt-itinerary-img'), null);
    assert.ok(hostPdf.textContent.includes('Mở tài liệu gốc'));
    hPdf.destroy();
  } finally {
    await env.restore();
  }
});

test('v6.8.24 Landtour [5/7]: LandtourEditor itinerary panel enforces Admin-only RBAC, PNG/JPG/WebP accept, Mobile/Desktop preview, Cancel keeps old & Save persists rev without touching thumbnail', async () => {
  const { createLandtourItineraryImagePanel, canEditLandtourItineraryImage } = await import(modUrl('src', 'views', 'LandtourEditor.js'));
  const env = withDom();
  try {
    const tour = {
      id: 'lt-bana',
      title: 'Đà Nẵng – Bà Nà Hills',
      thumbnail: 'https://cdn.timestravel.vn/covers/bana-cover.webp'
    };

    // 1. CTV / non-admin must be strictly read-only
    assert.equal(canEditLandtourItineraryImage({ role: 'ctv', getAdminToken: async () => 'tok' }), false);
    assert.equal(canEditLandtourItineraryImage({ isAdmin: false, getAdminToken: async () => 'tok' }), false);
    const ctvPanel = createLandtourItineraryImagePanel(tour, { role: 'ctv' });
    assert.equal(ctvPanel.querySelector('[data-tt-itinerary-upload]'), null, 'CTV must NOT see upload/replace button');
    assert.equal(ctvPanel.querySelector('[data-tt-itinerary-save]'), null, 'CTV must NOT see Save button');
    assert.ok(ctvPanel.querySelector('[data-tt-itinerary-readonly]'), 'CTV must see read-only notice');

    // 2. Admin panel: check accept, Mobile/Desktop preview, Cancel, and Save
    let savedCall = null;
    let uploadCallCount = 0;
    const mockFirestore = {
      saveLandtourItineraryImage: async (tourKey, payload, tok) => {
        savedCall = { tourKey, payload, tok };
        return { tourKey, entry: payload };
      }
    };
    const mockUploader = async () => {
      uploadCallCount++;
      return { ok: true, url: 'https://cdn.timestravel.vn/landtour-itineraries/bana-2026.webp' };
    };

    const panel = createLandtourItineraryImagePanel(tour, {
      isAdmin: true,
      actorEmail: 'admin@timestravel.vn',
      getAdminToken: async () => 'admin-jwt-123',
      firestore: mockFirestore,
      uploader: mockUploader,
      revFactory: () => 'rev20261222'
    });
    env.win.document.body.append(panel);

    const fileIn = panel.querySelector('[data-tt-itinerary-file]');
    // Updated per v6.8.33 mobile gallery/HEIC support: accept="image/*"
    assert.ok(['image/*', 'image/png,image/jpeg,image/webp'].includes(fileIn.accept));
    const upBtn = panel.querySelector('[data-tt-itinerary-upload]');
    assert.equal(upBtn.textContent, 'Thay ảnh');
    const saveBtn = panel.querySelector('[data-tt-itinerary-save]');
    const cancelBtn = panel.querySelector('[data-tt-itinerary-cancel]');
    const previewImg = panel.querySelector('[data-tt-itinerary-preview]');
    const previewFrame = panel.querySelector('[data-tt-preview-frame]');

    // Mobile / Desktop preview toggle
    assert.equal(previewFrame.getAttribute('data-tt-preview-mode'), 'mobile');
    panel.querySelector('[data-tt-preview-toggle="desktop"]').click();
    assert.equal(previewFrame.getAttribute('data-tt-preview-mode'), 'desktop');
    assert.equal(previewFrame.style.maxWidth, '720px');

    const initialSrc = previewImg.src;
    assert.ok(initialSrc.includes('assets/landtour-itineraries/dn-ba-na-hills.webp'));

    // Simulate selecting a file then clicking Hủy -> keeps old image, 0 upload, 0 Firestore write
    const fakeFile = new File([new Uint8Array([1, 2, 3])], 'new-bana.webp', { type: 'image/webp' });
    Object.defineProperty(fileIn, 'files', { value: [fakeFile], configurable: true });
    fileIn.onchange();
    assert.equal(saveBtn.disabled, false);
    assert.equal(cancelBtn.disabled, false);

    cancelBtn.click();
    assert.equal(uploadCallCount, 0, 'Cancel must NOT upload');
    assert.equal(savedCall, null, 'Cancel must NOT write Firestore');
    assert.equal(previewImg.src, initialSrc, 'Cancel must restore previous saved image');
    assert.equal(saveBtn.disabled, true);

    // Select again and click Lưu -> uploads & saves with rev, thumbnail untouched!
    Object.defineProperty(fileIn, 'files', { value: [fakeFile], configurable: true });
    fileIn.onchange();
    await saveBtn.onclick();

    assert.equal(uploadCallCount, 1);
    assert.ok(savedCall, 'Save must call firestore.saveLandtourItineraryImage');
    assert.equal(savedCall.tourKey, 'dn-ba-na-hills');
    assert.equal(savedCall.payload.url, 'https://cdn.timestravel.vn/landtour-itineraries/bana-2026.webp');
    assert.equal(savedCall.payload.rev, 'rev20261222');
    assert.equal(savedCall.tok, 'admin-jwt-123');
    assert.equal(previewImg.src, 'https://cdn.timestravel.vn/landtour-itineraries/bana-2026.webp?v=rev20261222');
    assert.equal(tour.thumbnail, 'https://cdn.timestravel.vn/covers/bana-cover.webp', 'Cover thumbnail must NEVER be overwritten');
  } finally {
    await env.restore();
  }
});

test('v6.8.24 Landtour [6/7]: VisualEditor opens Landtour itinerary drawer, updates live DOM on save & preserves landtourItineraryImages in history restore', async () => {
  const { mountVisualEditor, restoreFromHistorySnapshot } = await import(modUrl('src', 'views', 'VisualEditor.js'));
  const env = withDom();
  try {
    // Prepare live itinerary img on page
    const liveImg = env.win.document.createElement('img');
    liveImg.className = 'tt-lt-itinerary-img';
    liveImg.setAttribute('data-tt-tour-key', 'dn-cu-lao-cham');
    liveImg.src = 'assets/landtour-itineraries/dn-cu-lao-cham.webp';
    env.win.document.body.append(liveImg);

    let savedRecord = null;
    const ve = mountVisualEditor({
      isAdmin: true,
      actorEmail: 'admin@timestravel.vn',
      getAdminToken: async () => 've-token-1',
      getSiteContent: () => ({
        design: {
          designRev: 3,
          landtourItineraryImages: {}
        }
      }),
      getLandtours: () => [
        { id: 'lt-clc', title: 'Đà Nẵng – Cù Lao Chàm', thumbnail: 'https://cdn.timestravel.vn/covers/clc.webp' }
      ],
      firestore: {
        saveLandtourItineraryImage: async (tourKey, payload, tok) => {
          savedRecord = { tourKey, payload, tok };
          return { tourKey, entry: payload };
        }
      },
      landtourItineraryUploader: async () => ({
        ok: true,
        url: 'https://cdn.timestravel.vn/landtour-itineraries/clc-updated.webp'
      }),
      revFactory: () => 'rev999'
    });

    ve.openLandtourItineraryDrawer('dn-cu-lao-cham');
    const drawer = env.win.document.querySelector('.tt-ve-drawer');
    assert.ok(drawer, 'VisualEditor drawer must open');
    const fileIn = drawer.querySelector('[data-tt-itinerary-file]');
    const saveBtn = drawer.querySelector('[data-tt-itinerary-save]');
    const fakeFile = new File([new Uint8Array([1, 2, 3])], 'clc.png', { type: 'image/png' });
    Object.defineProperty(fileIn, 'files', { value: [fakeFile], configurable: true });
    fileIn.onchange();
    await saveBtn.onclick();

    assert.equal(savedRecord.tourKey, 'dn-cu-lao-cham');
    assert.equal(liveImg.src, 'https://cdn.timestravel.vn/landtour-itineraries/clc-updated.webp?v=rev999');

    // Zero-Wipe check on restoreFromHistorySnapshot
    const restored = restoreFromHistorySnapshot(
      {
        designRev: 4,
        landtourItineraryImages: { 'dn-cu-lao-cham': { url: 'https://cdn.timestravel.vn/x.webp', rev: 'rev999' } }
      },
      { rev: 3, snapshot: { theme: {} } },
      'admin@timestravel.vn'
    );
    assert.equal(restored.landtourItineraryImages['dn-cu-lao-cham'].rev, 'rev999');

    ve.destroy();
  } finally {
    await env.restore();
  }
});

test('v6.8.24 Landtour [7/7]: Zero Emoji & Zero Google Fonts CDN across all 4 owned files', () => {
  const owned = [
    ['src', 'views', 'LandtourDocViewer.js'],
    ['src', 'views', 'LandtourEditor.js'],
    ['src', 'views', 'VisualEditor.js'],
    ['tests', 'v6824_landtour_imgs.test.cjs']
  ];
  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /fonts\.googleapis\.com|fonts\.gstatic\.com/i;
  for (const parts of owned) {
    const src = fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
    assert.equal(emojiRx.test(src), false, `Disallowed Emoji in ${parts.join('/')}`);
    if (parts[0] !== 'tests') {
      assert.equal(cdnRx.test(src), false, `Disallowed Google Fonts CDN in ${parts.join('/')}`);
    }
  }
});
