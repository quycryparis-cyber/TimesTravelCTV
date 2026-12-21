'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { Window } = __pHappyDom();

function createDomEnv(url = 'https://ctv.timestravel.vn/#hub', width = 1280, height = 800) {
  const win = new Window({ url, width, height });
  win.innerWidth = width;
  win.innerHeight = height;
  const prevGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    location: globalThis.location,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    localStorage: globalThis.localStorage,
    File: globalThis.File,
    Blob: globalThis.Blob,
    FileReader: globalThis.FileReader
  };
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    location: win.location,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    localStorage: win.localStorage,
    File: win.File,
    Blob: win.Blob,
    FileReader: win.FileReader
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

test('v6.8.19 #13 [1/6]: FirestoreCatalog._patchDoc extracts HTTP + firestoreStatus + detail for 429, 400, 403 and distinguishes 12s AbortError timeout', async () => {
  const {
    FirestoreCatalog,
    measureFirestorePatchBodyBytes,
    measureDesignFirestoreBodyBytes
  } = await import(__pUrl('src', 'FirestoreCatalog.js'));

  // 1a. 429 RESOURCE_EXHAUSTED
  const fs429 = new FirestoreCatalog({
    projectId: 'timestravelctv',
    fetcher: async () => ({
      ok: false,
      status: 429,
      text: async () => JSON.stringify({
        error: {
          code: 429,
          status: 'RESOURCE_EXHAUSTED',
          message: 'Quota exceeded for firestore.googleapis.com write requests.'
        }
      })
    })
  });
  await assert.rejects(
    () => fs429._patchDoc('portal_public/design', { json: '{}' }, 'tok'),
    (err) => {
      assert.equal(err.code, 'FIRESTORE_WRITE_ERROR');
      assert.equal(err.status, 429);
      assert.equal(err.httpStatus, 429);
      assert.equal(err.firestoreStatus, 'RESOURCE_EXHAUSTED');
      assert.match(err.detail, /Quota exceeded/);
      assert.match(err.message, /FIRESTORE_WRITE_ERROR/);
      assert.match(err.message, /429/);
      assert.match(err.message, /RESOURCE_EXHAUSTED/);
      assert.match(err.message, /Quota exceeded/);
      return true;
    }
  );

  // 1b. 400 INVALID_ARGUMENT (1 MiB limit error from Firestore)
  const fs400 = new FirestoreCatalog({
    projectId: 'timestravelctv',
    fetcher: async () => ({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({
        error: {
          code: 400,
          status: 'INVALID_ARGUMENT',
          message: 'Document exceeds maximum size of 1,048,576 bytes.'
        }
      })
    })
  });
  await assert.rejects(
    () => fs400._patchDoc('portal_public/design', { json: '{}' }, 'tok'),
    (err) => {
      assert.equal(err.code, 'FIRESTORE_WRITE_ERROR');
      assert.equal(err.status, 400);
      assert.equal(err.httpStatus, 400);
      assert.equal(err.firestoreStatus, 'INVALID_ARGUMENT');
      assert.match(err.message, /400/);
      assert.match(err.message, /INVALID_ARGUMENT/);
      assert.match(err.message, /1,048,576 bytes/);
      return true;
    }
  );

  // 1c. 403 PERMISSION_DENIED
  const fs403 = new FirestoreCatalog({
    projectId: 'timestravelctv',
    fetcher: async () => ({
      ok: false,
      status: 403,
      text: async () => JSON.stringify({
        error: {
          code: 403,
          status: 'PERMISSION_DENIED',
          message: 'Missing or insufficient permissions.'
        }
      })
    })
  });
  await assert.rejects(
    () => fs403._patchDoc('portal_public/design_history', { json: '{}' }, 'tok'),
    (err) => {
      assert.equal(err.code, 'FORBIDDEN');
      assert.equal(err.status, 403);
      assert.equal(err.httpStatus, 403);
      assert.equal(err.firestoreStatus, 'PERMISSION_DENIED');
      assert.match(err.message, /403/);
      assert.match(err.message, /PERMISSION_DENIED/);
      return true;
    }
  );

  // 1d. AbortError (12s timeout)
  const fsTimeout = new FirestoreCatalog({
    projectId: 'timestravelctv',
    signalMs: 12000,
    fetcher: async () => {
      const e = new Error('The operation was aborted.');
      e.name = 'AbortError';
      throw e;
    }
  });
  await assert.rejects(
    () => fsTimeout._patchDoc('portal_public/design', { json: '{}' }, 'tok'),
    (err) => {
      assert.equal(err.code, 'FIRESTORE_WRITE_TIMEOUT');
      assert.equal(err.isTimeout, true);
      assert.equal(err.httpStatus, 408);
      assert.equal(err.firestoreStatus, 'DEADLINE_EXCEEDED');
      assert.match(err.message, /AbortError/);
      assert.match(err.message, /12s/);
      return true;
    }
  );

  // 1e. Exact UTF-8 HTTP PATCH body measurement accounts for double-escaping & Vietnamese UTF-8
  const sampleDesign = {
    updatedAt: '2026-12-21T10:00:00.000Z',
    note: 'Ưu đãi nghỉ dưỡng "Đặc biệt" — Đà Nẵng & Phú Quốc'
  };
  const innerJson = JSON.stringify(sampleDesign);
  const directUtf8 = new TextEncoder().encode(innerJson).length;
  const patchBodyBytes = measureDesignFirestoreBodyBytes(sampleDesign, sampleDesign.updatedAt);
  const manualPatchBody = JSON.stringify({
    fields: {
      updatedAt: { stringValue: sampleDesign.updatedAt },
      json: { stringValue: innerJson }
    }
  });
  const expectedUtf8 = new TextEncoder().encode(manualPatchBody).length;
  assert.equal(patchBodyBytes, expectedUtf8);
  assert.ok(patchBodyBytes > directUtf8, 'Firestore HTTP body must exceed inner JSON UTF-8 bytes due to fields wrapper and double-escaping');
  assert.equal(
    measureFirestorePatchBodyBytes({ updatedAt: sampleDesign.updatedAt, json: innerJson }),
    expectedUtf8
  );
});

test('v6.8.19 #13 [2/6]: Base64 inline fallback is disabled by default in MediaUploader and 0 allowTinyInlineFallback:true in VisualEditor & MediaBlockModal', async () => {
  const { compressAndUploadMedia } = await import(__pUrl('src', 'utils', 'MediaUploader.js'));

  const veSrc = fs.readFileSync(__pRepo('src', 'views', 'VisualEditor.js'), 'utf8');
  const mbmSrc = fs.readFileSync(__pRepo('src', 'views', 've', 'MediaBlockModal.js'), 'utf8');
  assert.equal(/allowTinyInlineFallback\s*:\s*true/.test(veSrc), false, 'VisualEditor.js must never enable allowTinyInlineFallback: true');
  assert.equal(/allowTinyInlineFallback\s*:\s*true/.test(mbmSrc), false, 'MediaBlockModal.js must never enable allowTinyInlineFallback: true');

  const env = createDomEnv('https://ctv.timestravel.vn/#hub');
  try {
    // 1x1 tiny animated GIF (< 1 KB) — even when tiny, upload failure MUST throw and NEVER return data:image/
    const gifBytes = new Uint8Array([
      0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00,
      0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00,
      0x00, 0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02,
      0x44, 0x01, 0x00, 0x3b
    ]);
    const tinyGif = new env.win.File([gifBytes], 'tiny.gif', { type: 'image/gif' });

    await assert.rejects(
      () => compressAndUploadMedia(tinyGif, {
        preset: 'anim',
        idToken: 'admin-tok',
        fetcher: async () => ({
          ok: false,
          status: 503,
          json: async () => ({ ok: false, error: 'R2_UNAVAILABLE' })
        })
      }),
      (err) => {
        assert.equal(err.code, 'MEDIA_UPLOAD_FAILED');
        assert.match(err.message, /R2_UNAVAILABLE/);
        assert.match(err.message, /Thử tải ảnh lại/);
        return true;
      }
    );
  } finally {
    env.cleanup();
  }
});

test('v6.8.19 #13 [3/6]: MediaBlockModal slider upload failure shows inline red error + "Thử tải ảnh lại" button, 0 data:image/ in block, and retry recovers cleanly', async () => {
  const env = createDomEnv('https://ctv.timestravel.vn/#hub');
  try {
    const { openMediaBlockModal } = await import(__pUrl('src', 'views', 've', 'MediaBlockModal.js'));

    const sliderBlock = {
      id: 'mzb_slider_1',
      type: 'media_slider',
      title: 'Ưu đãi tháng 12',
      widthPct: 100,
      columns: 3,
      autoplayMs: 4500,
      items: [
        {
          id: 'sl_1',
          badge: 'HOT',
          title: 'Slide 1',
          subtitle: 'Mô tả',
          imageUrl: 'https://media.timestravel.vn/original-slide.webp',
          actionType: 'tab',
          target: 'hotels'
        }
      ]
    };

    let shouldFailUpload = true;
    let uploadAttempts = 0;
    const statuses = [];
    const commits = [];

    const modalCtrl = openMediaBlockModal({
      doc: env.win.document,
      block: sliderBlock,
      hostKind: 'anchor',
      hostId: 'home:after-hero',
      ctx: {
        getAdminToken: async () => 'admin-tok',
        fetcher: async () => {
          uploadAttempts++;
          if (shouldFailUpload) {
            return {
              ok: false,
              status: 502,
              json: async () => ({ ok: false, error: 'R2_GATEWAY_TIMEOUT' })
            };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({ ok: true, driver: 'r2', url: 'https://media.timestravel.vn/anim/retry-ok.gif' })
          };
        }
      },
      onStatus: (m) => statuses.push(m),
      onCommit: (m) => commits.push(m)
    });

    const uploadField = env.win.document.querySelector('.tt-ve-slide-item-ed .tt-ve-upload-field');
    assert.ok(uploadField, 'Slider item must render .tt-ve-upload-field');
    const urlInput = uploadField.querySelector('input[type="text"]');
    const animInput = uploadField.querySelector('input[type="file"][accept="image/gif,image/webp"]');
    const errBox = uploadField.querySelector('[data-ve-upload-error="1"]');
    const retryBtn = uploadField.querySelector('[data-ve-upload-retry="1"]');
    assert.ok(animInput && errBox && retryBtn, 'Upload field must have anim input, error box and retry button');
    assert.equal(errBox.hidden, true, 'Error box starts hidden');

    // Trigger animated GIF upload that fails with 502 R2_GATEWAY_TIMEOUT
    const gifBytes = new Uint8Array([
      0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00,
      0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00,
      0x00, 0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02,
      0x44, 0x01, 0x00, 0x3b
    ]);
    const tinyGif = new env.win.File([gifBytes], 'promo.gif', { type: 'image/gif' });
    Object.defineProperty(animInput, 'files', { configurable: true, value: [tinyGif] });
    await animInput.onchange();

    assert.equal(uploadAttempts, 1);
    assert.equal(errBox.hidden, false, 'Red error box must become visible right at the image field');
    assert.match(errBox.textContent, /R2_GATEWAY_TIMEOUT/);
    assert.equal(retryBtn.hidden, false, 'Retry button must be visible on upload failure');
    assert.equal(retryBtn.textContent.trim(), 'Thử tải ảnh lại');
    assert.equal(sliderBlock.items[0].imageUrl, 'https://media.timestravel.vn/original-slide.webp', 'Failed upload must preserve previous URL and never assign data:image/');
    assert.equal(JSON.stringify(sliderBlock).includes('data:image/'), false, 'Slider block must contain 0 data:image/ strings');

    // Manual paste of data:image/ Base64 into URL input must also be blocked
    urlInput.value = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB';
    urlInput.onchange();
    assert.equal(sliderBlock.items[0].imageUrl, 'https://media.timestravel.vn/original-slide.webp');
    assert.equal(JSON.stringify(sliderBlock).includes('data:image/'), false);

    // Trigger another failed upload so retry target is armed, then flip server to healthy & click "Thử tải ảnh lại"
    Object.defineProperty(animInput, 'files', { configurable: true, value: [tinyGif] });
    await animInput.onchange();
    shouldFailUpload = false;
    retryBtn.click();
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(uploadAttempts, 3);
    assert.equal(errBox.hidden, true, 'Successful retry must clear red error box');
    assert.equal(sliderBlock.items[0].imageUrl, 'https://media.timestravel.vn/anim/retry-ok.gif');
    assert.equal(urlInput.value, 'https://media.timestravel.vn/anim/retry-ok.gif');
    assert.equal(JSON.stringify(sliderBlock).includes('data:image/'), false);

    modalCtrl.close();
  } finally {
    env.cleanup();
  }
});

test('v6.8.19 #13 [4/6]: enforceDesignFirestoreBodyBudget trims inline history (2->1->0) when UTF-8 HTTP body > 850 KB and blocks unsafe/Base64 designs', async () => {
  const {
    enforceDesignFirestoreBodyBudget,
    FIRESTORE_DESIGN_BODY_LIMIT_BYTES
  } = await import(__pUrl('src', 'views', 'VisualEditor.js'));
  const { measureDesignFirestoreBodyBytes } = await import(__pUrl('src', 'FirestoreCatalog.js'));

  assert.equal(FIRESTORE_DESIGN_BODY_LIMIT_BYTES, 850 * 1024);

  // Build snapshots where each snapshot inflates to ~460 KB in Firestore HTTP body (accounting for double-escaping)
  const makeBigSnapshot = (tag, repeatCount = 450) => ({
    zones: {
      home_top: [
        {
          id: `blk_${tag}`,
          type: 'rich_text',
          html: (`<p data-tag="${tag}">Ưu đãi ${tag} ` + '"x"'.repeat(100)).repeat(repeatCount)
        }
      ]
    }
  });

  // Case A0: 3 snapshots (~325 KB each -> ~975 KB total) -> trims 3 -> 2 (~650 KB <= 850 KB)
  const payloadTrimTo2 = {
    designRev: 10,
    updatedAt: '2026-12-21T10:25:00.000Z',
    zones: { home_top: [{ id: 'cur0', type: 'rich_text', html: '<p>Current light design</p>' }] },
    dynamicZones: {},
    layerOverrides: { groups: {}, items: {} },
    historyIndex: [{ rev: 9 }, { rev: 8 }, { rev: 7 }],
    history: [
      { rev: 9, note: 'v9', snapshot: makeBigSnapshot('9', 350) },
      { rev: 8, note: 'v8', snapshot: makeBigSnapshot('8', 350) },
      { rev: 7, note: 'v7', snapshot: makeBigSnapshot('7', 350) }
    ]
  };
  assert.ok(measureDesignFirestoreBodyBytes(payloadTrimTo2) > FIRESTORE_DESIGN_BODY_LIMIT_BYTES);
  const resA0 = enforceDesignFirestoreBodyBudget(payloadTrimTo2);
  assert.equal(resA0.ok, true);
  assert.equal(resA0.trimmedHistoryFrom, 3);
  assert.equal(resA0.trimmedHistoryTo, 2, 'Should step down 3 -> 2 when 2 snapshots fit <= 850 KB');
  assert.equal(resA0.payload.history.length, 2);
  assert.equal(resA0.payload.historyIndex.length, 3);
  assert.ok(resA0.finalBodyBytes <= FIRESTORE_DESIGN_BODY_LIMIT_BYTES);

  // Case A: 3 snapshots (~485 KB each) -> 2 entries still ~970 KB (> 850 KB) -> steps down to 1 (~485 KB <= 850 KB)
  const payloadTrimTo1 = {
    designRev: 12,
    updatedAt: '2026-12-21T10:30:00.000Z',
    zones: { home_top: [{ id: 'cur', type: 'rich_text', html: '<p>Current light design</p>' }] },
    dynamicZones: {},
    layerOverrides: { groups: {}, items: {} },
    historyIndex: [
      { rev: 11, note: 'v11' },
      { rev: 10, note: 'v10' },
      { rev: 9, note: 'v9' }
    ],
    history: [
      { rev: 11, note: 'v11', snapshot: makeBigSnapshot('11', 520) },
      { rev: 10, note: 'v10', snapshot: makeBigSnapshot('10', 520) },
      { rev: 9, note: 'v9', snapshot: makeBigSnapshot('9', 520) }
    ]
  };
  assert.ok(measureDesignFirestoreBodyBytes(payloadTrimTo1) > FIRESTORE_DESIGN_BODY_LIMIT_BYTES);
  const resA = enforceDesignFirestoreBodyBudget(payloadTrimTo1);
  assert.equal(resA.ok, true);
  assert.equal(resA.trimmedHistoryFrom, 3);
  assert.equal(resA.trimmedHistoryTo, 1, 'Should step down 3 -> 2 (still >850KB) -> 1 (<=850KB)');
  assert.equal(resA.payload.history.length, 1);
  assert.equal(resA.payload.historyIndex.length, 3, 'Lightweight historyIndex must remain intact');
  assert.ok(resA.finalBodyBytes <= FIRESTORE_DESIGN_BODY_LIMIT_BYTES);

  // Case B: Current design is ~520 KB + 1 history entry ~520 KB -> trims 2 -> 1 -> 0 so current design still publishes safely!
  const mediumHtml = (`<p class="promo">"times" ` + 'A'.repeat(120)).repeat(3800);
  const payloadTrimTo0 = {
    designRev: 15,
    updatedAt: '2026-12-21T10:35:00.000Z',
    zones: { home_top: [{ id: 'cur_med', type: 'rich_text', html: mediumHtml }] },
    dynamicZones: {},
    layerOverrides: { groups: {}, items: {} },
    history: [
      { rev: 14, note: 'v14', snapshot: { zones: { home_top: [{ id: 'old14', html: mediumHtml }] } } },
      { rev: 13, note: 'v13', snapshot: { zones: { home_top: [{ id: 'old13', html: mediumHtml }] } } }
    ]
  };
  const resB = enforceDesignFirestoreBodyBudget(payloadTrimTo0);
  assert.equal(resB.ok, true);
  assert.equal(resB.trimmedHistoryFrom, 2);
  assert.equal(resB.trimmedHistoryTo, 0, 'Must trim down to 0 inline history when 1 entry still exceeds 850 KB');
  assert.equal(resB.payload.history.length, 0);
  assert.equal(resB.payload.historyIndex.length, 2, 'Auto-preserves lightweight historyIndex metadata even when saveDesignHistory failed');
  assert.ok(resB.finalBodyBytes <= FIRESTORE_DESIGN_BODY_LIMIT_BYTES);

  // Case C: Active design without history still > 850 KB AND contains leftover Base64 -> blocked with explicit reasons
  const hugeDesign = {
    designRev: 20,
    updatedAt: '2026-12-21T10:40:00.000Z',
    zones: { home_top: [{ id: 'huge', type: 'rich_text', html: 'X'.repeat(920 * 1024) }] },
    dynamicZones: {
      'home:after-hero': [{
        id: 'mzb_1',
        type: 'media_slider',
        items: [{ id: 'sl_1', imageUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQ' }]
      }]
    },
    layerOverrides: { groups: {}, items: {} },
    history: []
  };
  const resC = enforceDesignFirestoreBodyBudget(hugeDesign);
  assert.equal(resC.ok, false);
  assert.equal(resC.blocked, true);
  assert.equal(resC.reasons.length, 2);
  assert.match(resC.message, /Base64/);
  assert.match(resC.message, /850 KB/);
  assert.match(resC.message, /giữ nguyên bản cũ/);
});

test('v6.8.19 #13 [5/6]: VisualEditor publishNow Zero-Wipe on Firestore error (full non-truncated dock status + tooltip), Base64 block & auto history trim on cold-save failure', async () => {
  const env = createDomEnv('https://ctv.timestravel.vn/#hub');
  try {
    env.win.document.body.innerHTML = `
      <main class="wrap">
        <div data-tt-zone="home_top"></div>
        <div data-tt-anchor="home:after-hero"></div>
      </main>
    `;
    const { setVendorLoadersForTest } = await import(__pUrl('src', 'utils', 'lazyVendor.js'));
    setVendorLoadersForTest({
      loadSortable: async () => ({ create: () => ({ destroy() {} }) }),
      loadDomPurify: async () => null
    });

    const { mountVisualEditor, FIRESTORE_DESIGN_BODY_LIMIT_BYTES } = await import(__pUrl('src', 'views', 'VisualEditor.js'));
    const { FirestoreCatalog, measureDesignFirestoreBodyBytes } = await import(__pUrl('src', 'FirestoreCatalog.js'));

    // 5a. Firestore 429 RESOURCE_EXHAUSTED -> Zero-Wipe (server design unchanged) + full dock error with tooltip & wrapping
    const originalServerDesign = {
      designRev: 5,
      updatedAt: '2026-12-21T09:00:00.000Z',
      publishedBy: 'founder@timestravel.vn',
      zones: { home_top: [{ id: 'keep_me', type: 'rich_text', html: '<p>Bản live đang chạy ổn định</p>' }] },
      dynamicZones: {},
      layerOverrides: { groups: {}, items: {} },
      history: []
    };
    let liveServerDesign = structuredClone(originalServerDesign);
    let publishedCalls = 0;

    const failingFs = new FirestoreCatalog({
      projectId: 'timestravelctv',
      fetcher: async () => ({
        ok: false,
        status: 429,
        text: async () => JSON.stringify({
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message: 'Daily Spark write quota exceeded on portal_public/design'
          }
        })
      })
    });
    failingFs.fetchPublicContent = async () => ({ design: structuredClone(liveServerDesign) });
    failingFs.fetchDesignHistory = async () => ({ ok: true, entries: [] });
    failingFs.saveDesignHistory = async () => ({ ok: false, fallbackInline: true, status: 403 });

    const ed1 = mountVisualEditor({
      getSiteContent: () => ({ design: structuredClone(liveServerDesign) }),
      getHotels: () => [],
      adminEmail: 'staff@timestravel.vn',
      getAdminToken: async () => 'tok-1',
      firestore: failingFs,
      onPublished: () => { publishedCalls++; }
    });

    const pubBtn1 = [...env.win.document.querySelectorAll('#tt-ve-dock button')].find((b) => b.textContent.trim() === 'Xuất bản');
    pubBtn1.click();
    await new Promise((r) => setTimeout(r, 40));

    assert.equal(publishedCalls, 0, 'Failed publish must NOT trigger onPublished');
    assert.deepEqual(liveServerDesign, originalServerDesign, 'Zero-Wipe: server design must stay 100% untouched');
    const pill1 = env.win.document.querySelector('#tt-ve-dock .tt-ve-status-pill');
    assert.ok(pill1.classList.contains('is-error'), 'Status pill must enter error styling');
    assert.equal(pill1.getAttribute('role'), 'alert');
    assert.equal(pill1.style.whiteSpace, 'normal', 'Error status pill must wrap instead of truncating HTTP/Firestore code');
    assert.equal(pill1.title, pill1.textContent, 'Status pill must expose full message in title tooltip');
    assert.match(pill1.textContent, /429/);
    assert.match(pill1.textContent, /RESOURCE_EXHAUSTED/);
    assert.match(pill1.textContent, /bản cũ trên máy chủ vẫn giữ nguyên/);
    ed1.destroy();

    // 5b. Cold history fails (fallbackInline: true) + existing server history pushes body > 850 KB -> auto-trims inline history & publishes under 850 KB!
    const heavyChunk = (`<p>"slider" ` + 'B'.repeat(110)).repeat(2600);
    const serverWithHeavyHistory = {
      designRev: 8,
      updatedAt: '2026-12-21T09:30:00.000Z',
      zones: { home_top: [{ id: 'cur_blk', type: 'rich_text', html: '<p>Slider mới siêu nhẹ</p>' }] },
      dynamicZones: {
        'home:after-hero': [{
          id: 'mzb_s1',
          type: 'media_slider',
          items: [{ id: 'sl_1', imageUrl: 'https://media.timestravel.vn/sliders/s1.webp' }]
        }]
      },
      layerOverrides: { groups: {}, items: {} },
      history: [
        { rev: 7, note: 'v7', snapshot: { zones: { home_top: [{ id: 'h7', html: heavyChunk }] } } },
        { rev: 6, note: 'v6', snapshot: { zones: { home_top: [{ id: 'h6', html: heavyChunk }] } } },
        { rev: 5, note: 'v5', snapshot: { zones: { home_top: [{ id: 'h5', html: heavyChunk }] } } }
      ]
    };
    let savedPayload = null;
    const ed2 = mountVisualEditor({
      getSiteContent: () => ({ design: structuredClone(serverWithHeavyHistory) }),
      getHotels: () => [],
      adminEmail: 'staff@timestravel.vn',
      getAdminToken: async () => 'tok-2',
      firestore: {
        async fetchPublicContent() { return { design: structuredClone(serverWithHeavyHistory) }; },
        async fetchDesignHistory() { return { ok: true, entries: [] }; },
        async saveDesignHistory() { return { ok: false, fallbackInline: true, status: 403 }; },
        async saveDesign(payload) { savedPayload = structuredClone(payload); return payload; }
      }
    });

    const pubBtn2 = [...env.win.document.querySelectorAll('#tt-ve-dock button')].find((b) => b.textContent.trim() === 'Xuất bản');
    pubBtn2.click();
    await new Promise((r) => setTimeout(r, 40));

    assert.ok(savedPayload, 'Publish must succeed after auto-trimming inline history <= 850 KB');
    assert.ok(measureDesignFirestoreBodyBytes(savedPayload) <= FIRESTORE_DESIGN_BODY_LIMIT_BYTES);
    assert.ok(savedPayload.history.length < 3, 'Inline history must be trimmed down from bloated history');
    assert.ok(Array.isArray(savedPayload.historyIndex) && savedPayload.historyIndex.length >= 3, 'Lightweight historyIndex must be preserved');
    ed2.destroy();

    // 5c. Active design contains leftover data:image/ Base64 -> blocked before saveDesign (0 server writes, Zero-Wipe)
    let saveCalledForBase64 = 0;
    const base64Design = {
      designRev: 3,
      zones: {},
      dynamicZones: {
        'home:after-hero': [{
          id: 'mzb_b64',
          type: 'media_slider',
          items: [{ id: 'sl_bad', imageUrl: 'data:image/png;base64,AAAA' }]
        }]
      },
      layerOverrides: { groups: {}, items: {} },
      history: []
    };
    const ed3 = mountVisualEditor({
      getSiteContent: () => ({ design: structuredClone(base64Design) }),
      getHotels: () => [],
      adminEmail: 'staff@timestravel.vn',
      getAdminToken: async () => 'tok-3',
      firestore: {
        async fetchPublicContent() { return { design: structuredClone(base64Design) }; },
        async saveDesign() { saveCalledForBase64++; return base64Design; }
      }
    });
    const pubBtn3 = [...env.win.document.querySelectorAll('#tt-ve-dock button')].find((b) => b.textContent.trim() === 'Xuất bản');
    pubBtn3.click();
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(saveCalledForBase64, 0, 'Design containing data:image/ Base64 must NEVER be sent to saveDesign');
    const pill3 = env.win.document.querySelector('#tt-ve-dock .tt-ve-status-pill');
    assert.ok(pill3.classList.contains('is-error'));
    assert.match(pill3.textContent, /Base64/);
    ed3.destroy();

    setVendorLoadersForTest(null);
  } finally {
    env.cleanup();
  }
});

test('v6.8.19 #13 [6/6]: firestore.rules grants manage_voucher_catalog on portal_public/design_history & zero emoji/CDN/ops-import hygiene across OWNED_FILES', () => {
  const rulesPath = __pWork('RC6', 'SOURCE-PRIVATE', 'firebase', 'firestore.rules');
  const rulesSrc = fs.readFileSync(rulesPath, 'utf8');

  const designBlock = rulesSrc.match(/match \/portal_public\/design\s*\{[\s\S]*?\}/);
  const histBlock = rulesSrc.match(/match \/portal_public\/design_history\s*\{[\s\S]*?\}/);
  assert.ok(designBlock, 'match /portal_public/design block must exist');
  assert.ok(histBlock, 'match /portal_public/design_history block must exist');
  assert.match(designBlock[0], /hasAdminPerm\('manage_voucher_catalog'\)/);
  assert.match(histBlock[0], /hasAdminPerm\('design_media'\)/);
  assert.match(histBlock[0], /hasAdminPerm\('manage_voucher_catalog'\)/, 'portal_public/design_history must match manage_voucher_catalog write permission of portal_public/design');

  const emojiRx = /\p{Extended_Pictographic}/u;
  const cdnRx = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com/i;
  const opsStaticImportRx = /import\s+[^;]*from\s+['"][^'"]*views\/ops\//;
  const ownedJsFiles = [
    'src/FirestoreCatalog.js',
    'src/views/VisualEditor.js',
    'src/views/ve/MediaBlockModal.js',
    'src/utils/MediaUploader.js',
    'tests/v6819_slider_firestore_guard.test.cjs'
  ];
  for (const rel of ownedJsFiles) {
    const src = fs.readFileSync(__pRepo(...rel.split('/')), 'utf8');
    assert.equal(emojiRx.test(src), false, `Disallowed Emoji Unicode in ${rel}`);
    if (rel !== 'tests/v6819_slider_firestore_guard.test.cjs') {
      assert.equal(cdnRx.test(src), false, `Disallowed external CDN in ${rel}`);
      assert.equal(opsStaticImportRx.test(src), false, `Disallowed static import of views/ops/ in ${rel}`);
    }
  }

  // Zero allowTinyInlineFallback: true across all Visual Editor / Design Studio upload entry points (13.2 A)
  for (const rel of [
    'src/views/VisualEditor.js',
    'src/views/ve/MediaBlockModal.js',
    'src/views/ve/LayerInspector.js',
    'src/views/DesignStudio.js'
  ]) {
    const src = fs.readFileSync(__pRepo(...rel.split('/')), 'utf8');
    assert.doesNotMatch(src, /allowTinyInlineFallback\s*:\s*true/, `${rel} must NEVER enable allowTinyInlineFallback: true`);
  }
});
