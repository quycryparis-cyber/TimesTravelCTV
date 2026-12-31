'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo: __pRepo, repoFileUrl: __pUrl } = require('./_portable.cjs');

function withMockBrowserEnv({
  webpSupported = true,
  hasToBlob = true,
  blobSizeForQuality = null,
  hostname = 'ctv.timestravel.vn',
  useObjectUrl = true
} = {}, fn) {
  const prev = {
    document: globalThis.document,
    location: globalThis.location,
    Image: globalThis.Image,
    FileReader: globalThis.FileReader,
    createImageBitmap: globalThis.createImageBitmap,
    URL: globalThis.URL,
    sessionStorage: globalThis.sessionStorage
  };

  const toBlobCalls = [];
  const createdObjectUrls = [];
  const revokedObjectUrls = [];
  let fileReaderReadAsDataUrlCalls = 0;

  const mockCtx = {
    fillStyle: '',
    fillRect() {},
    drawImage() {}
  };

  const mockDoc = {
    createElement(tag) {
      if (tag === 'canvas') {
        const canvas = {
          width: 0,
          height: 0,
          getContext() { return mockCtx; },
          toDataURL(mime) {
            return `data:${mime || 'image/jpeg'};base64,ZmFrZQ==`;
          }
        };
        if (hasToBlob) {
          canvas.toBlob = (cb, mime, quality) => {
            toBlobCalls.push({ w: canvas.width, h: canvas.height, mime, quality });
            if (mime === 'image/webp' && !webpSupported) {
              // Simulate Safari/iOS returning image/png when image/webp is requested
              cb(new Blob([new Uint8Array(64)], { type: 'image/png' }));
              return;
            }
            const sz = typeof blobSizeForQuality === 'function'
              ? blobSizeForQuality({ w: canvas.width, h: canvas.height, mime, quality })
              : 1024;
            cb(new Blob([new Uint8Array(Math.max(16, sz))], { type: mime }));
          };
        }
        return canvas;
      }
      return {};
    }
  };

  class MockImage {
    constructor() {
      this.naturalWidth = 2400;
      this.naturalHeight = 1600;
      this.width = 2400;
      this.height = 1600;
    }
    set src(val) {
      this._src = val;
      queueMicrotask(() => this.onload?.());
    }
    get src() {
      return this._src;
    }
  }

  class MockFileReader {
    readAsDataURL(blob) {
      fileReaderReadAsDataUrlCalls++;
      const mime = (blob && blob.type) || 'application/octet-stream';
      queueMicrotask(() => {
        this.result = `data:${mime};base64,bW9jaw==`;
        this.onload?.();
      });
    }
  }

  const origURL = globalThis.URL;
  const mockURL = useObjectUrl
    ? {
        createObjectURL(blob) {
          const u = `blob:mock/${createdObjectUrls.length + 1}`;
          createdObjectUrls.push({ url: u, blob });
          return u;
        },
        revokeObjectURL(u) {
          revokedObjectUrls.push(u);
        }
      }
    : {};

  const store = new Map();
  const mockSessionStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };

  Object.defineProperty(globalThis, 'document', { value: mockDoc, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'location', { value: { hostname }, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'Image', { value: MockImage, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'FileReader', { value: MockFileReader, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'createImageBitmap', { value: undefined, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'URL', { value: mockURL, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'sessionStorage', { value: mockSessionStorage, configurable: true, writable: true });

  const state = {
    toBlobCalls,
    createdObjectUrls,
    revokedObjectUrls,
    get fileReaderReadAsDataUrlCalls() { return fileReaderReadAsDataUrlCalls; },
    sessionStorage: mockSessionStorage
  };

  return Promise.resolve()
    .then(() => fn(state))
    .finally(() => {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete globalThis[k];
        else Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
      }
      if (origURL) Object.defineProperty(globalThis, 'URL', { value: origURL, configurable: true, writable: true });
    });
}

test('v6.11.76 [1/6] ImageCompressor: skips full arrayBuffer() for JPEG, slices <=64KB for GIF/WebP, uses ObjectURL & revokes it', async () => {
  const { compressImageFile, resetWebpSupportCacheForTest } = await import(__pUrl('src', 'utils', 'ImageCompressor.js'));
  resetWebpSupportCacheForTest();

  await withMockBrowserEnv({ webpSupported: true }, async (env) => {
    // 1. JPEG file must NOT call file.arrayBuffer() or file.slice()
    let jpegArrayBufferCalls = 0;
    let jpegSliceCalls = 0;
    const jpegFile = new Blob([new Uint8Array(2048)], { type: 'image/jpeg' });
    jpegFile.name = 'iphone_photo.jpg';
    jpegFile.arrayBuffer = async () => { jpegArrayBufferCalls++; return new ArrayBuffer(2048); };
    jpegFile.slice = (...args) => { jpegSliceCalls++; return Blob.prototype.slice.apply(jpegFile, args); };

    const out = await compressImageFile(jpegFile, { maxDim: 1600, quality: 0.82, skipDataUrl: true });
    assert.equal(jpegArrayBufferCalls, 0, 'JPEG must NOT read full file.arrayBuffer() into RAM');
    assert.equal(jpegSliceCalls, 0, 'JPEG must NOT slice header bytes');
    assert.equal(out.dataUrl, '', 'skipDataUrl: true must skip blobToDataUrl');
    assert.ok(out.blob instanceof Blob, 'Result must include compressed Blob');
    assert.equal(out.mime, 'image/webp');
    assert.equal(env.fileReaderReadAsDataUrlCalls, 0, 'skipDataUrl + ObjectURL must perform 0 FileReader Base64 reads');
    assert.equal(env.createdObjectUrls.length, 1, 'loadViaImageElement must prefer URL.createObjectURL');
    assert.equal(env.revokedObjectUrls.length, 1, 'release() must revoke the ObjectURL');

    // 2. WebP file inspects ONLY <= 64 KB header via file.slice(0, 65536)
    let webpFullAbCalls = 0;
    let webpSliceArgs = null;
    const rawWebp = new Uint8Array(128_000);
    // Static RIFF....WEBP header (not animated)
    rawWebp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50], 0);
    const webpFile = new Blob([rawWebp], { type: 'image/webp' });
    webpFile.name = 'static_pic.webp';
    webpFile.arrayBuffer = async () => { webpFullAbCalls++; return rawWebp.buffer; };
    webpFile.slice = (start, end) => {
      webpSliceArgs = [start, end];
      return Blob.prototype.slice.call(webpFile, start, end);
    };

    const outWebp = await compressImageFile(webpFile, { maxDim: 1200, quality: 0.8 });
    assert.equal(webpFullAbCalls, 0, 'WebP must NOT call full file.arrayBuffer() when slice() is available');
    assert.deepEqual(webpSliceArgs, [0, 65536], 'WebP header inspection must slice strictly [0, 65536]');
    assert.ok(outWebp.dataUrl.startsWith('data:image/webp;base64,'), 'Default skipDataUrl=false must still return dataUrl');
    assert.ok(outWebp.blob instanceof Blob, 'Default skipDataUrl=false must also return blob');
  });
});

test('v6.11.76 [2/6] ImageCompressor: Safari/iOS WebP support cache avoids wasted WebP->PNG encode on every pass & converges in <=3 passes', async () => {
  const { compressImageFile, detectWebpEncodeSupport, resetWebpSupportCacheForTest } = await import(__pUrl('src', 'utils', 'ImageCompressor.js'));
  resetWebpSupportCacheForTest();

  await withMockBrowserEnv({
    webpSupported: false,
    blobSizeForQuality: ({ w, quality }) => Math.round(w * quality * 500)
  }, async (env) => {
    const supported = await detectWebpEncodeSupport();
    assert.equal(supported, false);
    const probeWebpCalls = env.toBlobCalls.filter(c => c.mime === 'image/webp').length;
    assert.equal(probeWebpCalls, 1, '2x2 probe must run exactly once');

    const f1 = new Blob([new Uint8Array(5000)], { type: 'image/jpeg' });
    f1.name = 'safari_1.jpg';
    const r1 = await compressImageFile(f1, { maxDim: 1600, quality: 0.82, maxBytes: 280 * 1024, skipDataUrl: true });
    assert.equal(r1.mime, 'image/jpeg');
    assert.equal(r1.fileName, 'safari_1.jpg');

    const f2 = new Blob([new Uint8Array(5000)], { type: 'image/jpeg' });
    f2.name = 'safari_2.jpg';
    await compressImageFile(f2, { maxDim: 1600, quality: 0.82, maxBytes: 280 * 1024, skipDataUrl: true });

    const totalWebpCalls = env.toBlobCalls.filter(c => c.mime === 'image/webp').length;
    assert.equal(totalWebpCalls, 1, 'Cached false WebP support must NEVER retry image/webp on subsequent encodes');
    const jpegCalls = env.toBlobCalls.filter(c => c.mime === 'image/jpeg').length;
    assert.ok(jpegCalls <= 6, `Adaptive loop with maxAttempts=3 must finish 2 photos in <=6 JPEG encodes, got ${jpegCalls}`);
  });
});

test('v6.11.76 [3/6] MediaUploader: runWithConcurrency caps parallelism at 3, preserves input order & handles stopOnError cleanly', async () => {
  const { runWithConcurrency } = await import(__pUrl('src', 'utils', 'MediaUploader.js'));

  let inFlight = 0;
  let peakInFlight = 0;
  const delays = [45, 10, 35, 5, 25, 15, 20];
  const out = await runWithConcurrency(delays, 3, async (ms, idx) => {
    inFlight++;
    if (inFlight > peakInFlight) peakInFlight = inFlight;
    await new Promise(r => setTimeout(r, ms));
    inFlight--;
    return `item-${idx}-${ms}`;
  });

  assert.equal(peakInFlight, 3, 'Peak concurrency must reach 3 and never exceed 3');
  assert.deepEqual(
    out,
    delays.map((ms, idx) => `item-${idx}-${ms}`),
    'Output array must strictly preserve input order'
  );

  // stopOnError: false captures per-item error without aborting others
  const partial = await runWithConcurrency([1, 2, 3, 4], 2, async (n) => {
    if (n === 2) throw new Error('BOOM_2');
    return n * 10;
  }, { stopOnError: false });
  assert.equal(partial[0], 10);
  assert.equal(partial[1].ok, false);
  assert.equal(partial[1].error.message, 'BOOM_2');
  assert.equal(partial[2], 30);
  assert.equal(partial[3], 40);

  // stopOnError: true rejects with first error
  await assert.rejects(
    () => runWithConcurrency([1, 2, 3], 2, async (n) => {
      if (n === 1) throw new Error('FAIL_FAST');
      return n;
    }, { stopOnError: true }),
    /FAIL_FAST/
  );
});

test('v6.11.76 [4/6] MediaUploader: compressAndUploadMedia sends binary FormData on Edge & falls back cleanly to JSON/GAS when needed', async () => {
  const { resetWebpSupportCacheForTest } = await import(__pUrl('src', 'utils', 'ImageCompressor.js'));
  const { compressAndUploadMedia } = await import(__pUrl('src', 'utils', 'MediaUploader.js'));

  // Case A: Binary FormData upload on Edge origin (no Content-Type: application/json, forwards X-TT-Pilot-Persona)
  resetWebpSupportCacheForTest();
  await withMockBrowserEnv({ webpSupported: true, hasToBlob: true }, async (env) => {
    env.sessionStorage.setItem('tt_ops_pilot_persona', 'founder');
    let capturedInit = null;
    const file = new Blob([new Uint8Array(1024)], { type: 'image/jpeg' });
    file.name = 'hotel_room.jpg';

    const res = await compressAndUploadMedia(file, {
      preset: 'hotel',
      folder: 'hotels_abc',
      idToken: 'tok-edge-1',
      fetcher: async (url, init) => {
        capturedInit = { url, init };
        return new Response(JSON.stringify({
          ok: true,
          url: 'https://ctv.timestravel.vn/api/media-img?k=hotels_abc%2Fhotel_room.webp',
          driver: 'r2',
          key: 'hotels_abc/hotel_room.webp'
        }), { status: 200 });
      }
    });

    assert.equal(res.ok, true);
    assert.equal(capturedInit.url, '/api/media-upload');
    assert.ok(capturedInit.init.body instanceof FormData, 'Edge upload must send binary FormData when Blob+FormData exist');
    assert.equal(capturedInit.init.headers['Content-Type'], undefined, 'FormData upload must NOT set Content-Type: application/json');
    assert.equal(capturedInit.init.headers.Authorization, 'Bearer tok-edge-1');
    assert.equal(capturedInit.init.headers['X-TT-Pilot-Persona'], 'founder');
    assert.equal(capturedInit.init.body.get('folder'), 'hotels_abc');
    assert.equal(capturedInit.init.body.get('fileName'), 'hotel_room.webp');
    assert.ok(capturedInit.init.body.get('file') instanceof Blob);
    assert.equal(env.fileReaderReadAsDataUrlCalls, 0, 'Binary Edge upload must NOT perform Base64 encoding');
  });

  // Case B: No canvas.toBlob (JSDOM/Node fallback) -> falls back to JSON { dataUrl, fileName, folder }
  resetWebpSupportCacheForTest();
  await withMockBrowserEnv({ webpSupported: false, hasToBlob: false }, async () => {
    let capturedJson = null;
    let capturedHeaders = null;
    const file = new Blob([new Uint8Array(512)], { type: 'image/jpeg' });
    file.name = 'legacy_fallback.jpg';

    const res = await compressAndUploadMedia(file, {
      preset: 'banner',
      idToken: 'tok-edge-2',
      fetcher: async (_url, init) => {
        capturedHeaders = init.headers;
        capturedJson = JSON.parse(init.body);
        return new Response(JSON.stringify({
          ok: true,
          url: 'https://ctv.timestravel.vn/api/media-img?k=banners%2Flegacy_fallback.jpg',
          driver: 'r2'
        }), { status: 200 });
      }
    });

    assert.equal(res.ok, true);
    assert.equal(capturedHeaders['Content-Type'], 'application/json');
    assert.ok(capturedJson.dataUrl.startsWith('data:image/jpeg;base64,'));
    assert.equal(capturedJson.folder, 'banners');
  });

  // Case C: Edge upload fails -> lazily converts compressed.blob to dataUrl for GAS fallback
  resetWebpSupportCacheForTest();
  await withMockBrowserEnv({ webpSupported: true, hasToBlob: true }, async (env) => {
    let gasDataUrl = '';
    const file = new Blob([new Uint8Array(512)], { type: 'image/jpeg' });
    file.name = 'gas_fallback.jpg';

    const res = await compressAndUploadMedia(file, {
      preset: 'hotel',
      idToken: 'tok-edge-3',
      webhookUrl: 'https://script.google.com/macros/s/fake/exec',
      fetcher: async () => new Response(JSON.stringify({ ok: false, error: 'R2_UNAVAILABLE' }), { status: 503 }),
      firestore: {
        async uploadWebMedia(_wh, _tok, dataUrl) {
          gasDataUrl = dataUrl;
          return { ok: true, url: 'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMnOpQrSt=w1200' };
        }
      }
    });

    assert.equal(res.ok, true);
    assert.equal(res.driver, 'gas_gdrive');
    assert.ok(gasDataUrl.startsWith('data:image/webp;base64,'), 'GAS fallback must lazily convert compressed.blob to dataUrl');
    assert.equal(env.fileReaderReadAsDataUrlCalls, 1);
  });
});

test('v6.11.76 [5/6] OpsClient: uploadUncFile uses multipart FormData for fileBlob and keeps JSON dataBase64 compatibility', async () => {
  const { OpsClient } = await import(__pUrl('src', 'utils', 'OpsClient.js'));

  const calls = [];
  const client = new OpsClient({
    getToken: async () => 'tok-ops-unc',
    transport: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ ok: true, fileId: 'unc_123' }), { status: 200 });
    }
  });

  // 1. Binary FormData path when fileBlob is supplied
  const receiptBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/webp' });
  const r1 = await client.uploadUncFile({
    orderCode: 'TT-2026-001',
    itemId: 'item_1',
    fileName: 'unc_receipt.webp',
    mimeType: 'image/webp',
    fileBlob: receiptBlob
  });
  assert.equal(r1.ok, true);
  assert.equal(calls[0].url, '/api/ops-media');
  assert.ok(calls[0].init.body instanceof FormData, 'fileBlob must send multipart FormData');
  assert.equal(calls[0].init.headers['Content-Type'], undefined, 'FormData must NOT set Content-Type: application/json');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok-ops-unc');
  assert.equal(calls[0].init.body.get('action'), 'upload_unc');
  assert.equal(calls[0].init.body.get('orderCode'), 'TT-2026-001');
  assert.equal(calls[0].init.body.get('itemId'), 'item_1');
  assert.equal(calls[0].init.body.get('fileName'), 'unc_receipt.webp');
  assert.ok(calls[0].init.body.get('file') instanceof Blob);

  // 2. Legacy JSON dataBase64 path stays 100% intact
  const r2 = await client.uploadUncFile({
    orderCode: 'TT-2026-002',
    itemId: 'item_2',
    fileName: 'unc_legacy.pdf',
    mimeType: 'application/pdf',
    dataBase64: 'JVBERi0xLjQK'
  });
  assert.equal(r2.ok, true);
  assert.equal(calls[1].init.headers['Content-Type'], 'application/json');
  const parsed = JSON.parse(calls[1].init.body);
  assert.equal(parsed.action, 'upload_unc');
  assert.equal(parsed.dataBase64, 'JVBERi0xLjQK');
});

test('v6.11.76 [6/6] Source invariants: BenchmarkHub & DesignStudio parallel concurrency=3, OpsOrderDetailView auto-compress UNC images, 0 Unicode Emoji', () => {
  const bhSrc = fs.readFileSync(__pRepo('src', 'views', 'BenchmarkHub.js'), 'utf8');
  const dsSrc = fs.readFileSync(__pRepo('src', 'views', 'DesignStudio.js'), 'utf8');
  const opsViewSrc = fs.readFileSync(__pRepo('src', 'views', 'ops', 'OpsOrderDetailView.js'), 'utf8');

  assert.match(bhSrc, /runWithConcurrency\(files,\s*3,/);
  assert.match(dsSrc, /runWithConcurrency\(files,\s*3,/);
  assert.match(opsViewSrc, /compressImageFile\(f,\s*\{[\s\S]*maxDim:\s*1800[\s\S]*quality:\s*0\.84[\s\S]*maxBytes:\s*450\s*\*\s*1024[\s\S]*skipDataUrl:\s*true/);

  const emojiRx = /\p{Extended_Pictographic}/u;
  for (const parts of [
    ['src', 'utils', 'ImageCompressor.js'],
    ['src', 'utils', 'MediaUploader.js'],
    ['src', 'utils', 'OpsClient.js'],
    ['src', 'views', 'BenchmarkHub.js'],
    ['src', 'views', 'DesignStudio.js'],
    ['tests', 'v61176_r2_fast_upload_frontend.test.cjs']
  ]) {
    const src = fs.readFileSync(__pRepo(...parts), 'utf8');
    assert.equal(emojiRx.test(src), false, `Disallowed Unicode Emoji found in ${parts.join('/')}`);
  }
});
