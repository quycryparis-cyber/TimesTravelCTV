'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const { Window } = __pHappyDom();

function withDomWindow(url, fn) {
  const win = new Window({ url });
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    location: globalThis.location,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    localStorage: globalThis.localStorage
  };
  Object.assign(globalThis, {
    window: win,
    document: win.document,
    location: win.location,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    Event: win.Event,
    CustomEvent: win.CustomEvent,
    localStorage: win.localStorage
  });
  return Promise.resolve()
    .then(() => fn(win))
    .finally(() => {
      Object.assign(globalThis, prev);
      win.close();
    });
}

function makeTestRsaKeyPair(kid = 'kid-v6104') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}

async function mintSignedIdToken(edgeAuth, pem, kid, { uid, email, role = 'product_staff', isSuperAdmin = false }) {
  const nowSec = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat: nowSec - 10,
      exp: nowSec + 3600
    },
    pem,
    { kid }
  );
}

function createMockFirestore({ edgeAuth, pubJwk }) {
  const docs = new Map();
  function setDoc(docPath, dataObj) {
    const prev = docs.get(docPath);
    const ver = (prev ? prev.version : 0) + 1;
    docs.set(docPath, {
      data: structuredClone(dataObj),
      version: ver,
      updateTime: new Date(1_775_000_000_000 + ver * 1000).toISOString()
    });
  }
  function getDoc(docPath) {
    const rec = docs.get(docPath);
    return rec ? structuredClone(rec.data) : null;
  }
  function toFsDocPayload(docPath, rec) {
    const fields = {};
    for (const [k, v] of Object.entries(rec.data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${docPath}`,
      fields,
      updateTime: rec.updateTime
    };
  }
  function extractDocPath(urlStr) {
    const marker = '/databases/(default)/documents/';
    const idx = urlStr.indexOf(marker);
    if (idx < 0) return '';
    return decodeURIComponent(urlStr.slice(idx + marker.length).split('?')[0]);
  }
  async function fetcher(urlInput, init = {}) {
    const urlStr = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (urlStr.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v6104', expires_in: 3600 }), { status: 200 });
    }
    if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    const rel = extractDocPath(urlStr);
    if (!rel) return new Response('{}', { status: 404 });
    if (method === 'GET') {
      const rec = docs.get(rel);
      if (!rec) return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
      return new Response(JSON.stringify(toFsDocPayload(rel, rec)), { status: 200 });
    }
    if (method === 'PATCH') {
      const body = JSON.parse(init.body || '{}');
      const parsed = edgeAuth.parseFirestoreDoc({ fields: body.fields || {} }) || {};
      setDoc(rel, parsed);
      return new Response(JSON.stringify(toFsDocPayload(rel, docs.get(rel))), { status: 200 });
    }
    return new Response('{}', { status: 405 });
  }
  return { setDoc, getDoc, fetcher };
}

function build400PhotoPayload(hotelId = 'balcona-hotel-da-nang') {
  const orderedUrls = [];
  const photoMeta = {};
  for (let i = 1; i <= 400; i++) {
    const id = `1BalconaPhoto${String(i).padStart(6, '0')}XYZ`;
    const url = `https://ctv.timestravel.vn/api/media-img?k=drive%2F${id}.webp`;
    orderedUrls.push(url);
    photoMeta[`gdrive:${id}`] = {
      roomLabel: `Deluxe Ocean View #${i}`,
      roomLabelVerified: i <= 5
    };
  }
  return {
    hotelId,
    orderedUrls,
    thumbnail: orderedUrls[0],
    cardThumbUrl: orderedUrls[0],
    coverFit: 'cover',
    coverPosition: '50% 50%',
    photoMeta
  };
}

// 1. 400 R2 URLs + 400 photoMeta (~115 KB) passes _middleware.js + hotel-media.js (200 OK), prunes stale drivePhotos & updates Lane 1 media_thumbs
test('v6.10.4 [1/6]: 400 R2 URLs + 400 photoMeta (~115 KB) passes _middleware.js + hotel-media.js -> 200 OK & prunes stale drivePhotos', async () => {
  const mw = await import(__pUrl('functions', '_middleware.js'));
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const mediaMod = await import(__pUrl('functions', 'api', 'hotel-media.js'));
  const edgeMod = await import(__pUrl('functions', 'api', 'catalog-edge.js'));

  edgeAuth.clearEdgeAuthCachesForTest();
  edgeMod.clearCatalogEdgeCacheForTest();

  const { pem, pubJwk, kid } = makeTestRsaKeyPair('kid-v6104-400');
  const fsMock = createMockFirestore({ edgeAuth, pubJwk });
  const vaultKey = 'vault_v6104_400';
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    CTV_VAULT_KEY: vaultKey
  };

  const editorTok = await mintSignedIdToken(edgeAuth, pem, kid, {
    uid: 'ed-v6104',
    email: 'product@timestravel.vn',
    role: 'product_staff'
  });
  fsMock.setDoc('portal_admins/product@timestravel.vn', {
    email: 'product@timestravel.vn',
    staffRole: 'product_staff',
    active: true,
    permissions: { design_media: true }
  });
  fsMock.setDoc('portal_public/design', {
    updatedAt: '2026-12-25T00:00:00.000Z',
    json: JSON.stringify({ designRev: 5, hotelMedia: {} })
  });
  // Seed existing portal_media with stale/deleted drivePhotos & default-group bloat
  fsMock.setDoc('portal_media/balcona-hotel-da-nang', {
    hotelId: 'balcona-hotel-da-nang',
    drivePhotos: [
      { id: 'deleted-1', url: 'https://lh3.googleusercontent.com/d/1DeletedPhoto000001=w1200', group: 'Deluxe' },
      { id: 'redundant-2', url: 'https://ctv.timestravel.vn/api/media-img?k=drive%2F1BalconaPhoto000001XYZ.webp', group: 'Ảnh khách sạn' },
      { id: 'grouped-3', url: 'https://ctv.timestravel.vn/api/media-img?k=drive%2F1BalconaPhoto000002XYZ.webp', name: 'Pool Deck', group: 'Infinity Pool', folderPath: 'FACILITIES / Infinity Pool' }
    ]
  });

  const payload = build400PhotoPayload('balcona-hotel-da-nang');
  const rawBody = JSON.stringify(payload);
  const bodyBytes = Buffer.byteLength(rawBody, 'utf8');
  assert.ok(bodyBytes > 40_000 && bodyBytes < 262_144, `400-photo payload should be ~50-150 KB, got ${bodyBytes} B`);

  const req = new Request('https://ctv.timestravel.vn/api/hotel-media', {
    method: 'POST',
    headers: {
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${editorTok}`,
      'Content-Type': 'application/json',
      'Content-Length': String(bodyBytes)
    },
    body: rawBody
  });

  const res = await mw.onRequest({
    request: req,
    env,
    next: () => mediaMod.onRequestPost({
      request: req,
      env,
      fetcher: fsMock.fetcher,
      nowMs: 1_775_000_123_000
    })
  });

  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.equal(json.hotelId, 'balcona-hotel-da-nang');

  const storedMedia = fsMock.getDoc('portal_media/balcona-hotel-da-nang');
  assert.equal(storedMedia.orderedUrls.length, 400);
  assert.equal(Object.keys(storedMedia.photoMeta).length, 400);
  assert.ok(storedMedia.photoMeta['gdrive:1BalconaPhoto000001XYZ'], 'Must preserve canonicalPhotoDedupeKey format (no r2: prefix)');
  assert.equal(storedMedia.drivePhotos.length, 1, 'Stale deleted & redundant default-group drivePhotos must be pruned');
  assert.equal(storedMedia.drivePhotos[0].group, 'Infinity Pool');

  const storedDesign = JSON.parse(fsMock.getDoc('portal_public/design').json);
  const slimBytes = Buffer.byteLength(JSON.stringify(storedDesign.hotelMedia['balcona-hotel-da-nang']), 'utf8');
  assert.ok(slimBytes < 460, `Slim design entry must stay < 460 B (got ${slimBytes} B)`);

  // Verify v6.10.0 Lane 1 meta/media_thumbs mirrored cleanly
  const laneDoc = fsMock.getDoc(`portal_vault/${vaultKey}/meta/media_thumbs`);
  assert.ok(laneDoc && laneDoc.thumbsJson, 'Lane 1 meta/media_thumbs must be updated');
  const laneMap = JSON.parse(laneDoc.thumbsJson);
  assert.equal(laneMap['balcona-hotel-da-nang'].thumbnail, payload.orderedUrls[0]);

  // Explicit drivePhotos: [] clears remaining drivePhotos completely
  const clearReq = new Request('https://ctv.timestravel.vn/api/hotel-media', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${editorTok}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      hotelId: 'balcona-hotel-da-nang',
      drivePhotos: [],
      coverFit: 'cover'
    })
  });
  const clearRes = await mediaMod.onRequestPost({
    request: clearReq,
    env,
    fetcher: fsMock.fetcher,
    nowMs: 1_775_000_223_000
  });
  assert.equal(clearRes.status, 200);
  assert.equal(fsMock.getDoc('portal_media/balcona-hotel-da-nang').drivePhotos, undefined);
});

// 2. Payload > 262_144 B (both Content-Length via _middleware.js AND chunked without Content-Length via hotel-media.js) -> 413 PAYLOAD_TOO_LARGE
test('v6.10.4 [2/6]: Payload > 262_144 B returns 413 PAYLOAD_TOO_LARGE (with Content-Length AND chunked without Content-Length)', async () => {
  const mw = await import(__pUrl('functions', '_middleware.js'));
  const mediaMod = await import(__pUrl('functions', 'api', 'hotel-media.js'));

  assert.equal(mediaMod.MAX_HOTEL_MEDIA_PAYLOAD_BYTES, 262_144);

  // 2A: Middleware enforces 262_144 B ceiling on /api/hotel-media
  const mw413 = await mw.onRequest({
    request: new Request('https://ctv.timestravel.vn/api/hotel-media', {
      method: 'POST',
      headers: {
        Origin: 'https://ctv.timestravel.vn',
        'Content-Length': String(262_145)
      }
    }),
    env: {},
    next: async () => new Response('should-not-reach', { status: 200 })
  });
  assert.equal(mw413.status, 413);
  const mw413Json = await mw413.json();
  assert.equal(mw413Json.ok, false);
  assert.equal(mw413Json.error, 'PAYLOAD_TOO_LARGE');
  assert.equal(mw413Json.maxBytes, 262_144);

  // 2B: Unlisted standard route keeps strict 16_384 B ceiling
  const std413 = await mw.onRequest({
    request: new Request('https://ctv.timestravel.vn/api/submit-ticket', {
      method: 'POST',
      headers: { Origin: 'https://ctv.timestravel.vn', 'Content-Length': '20000' }
    }),
    env: {},
    next: async () => new Response('ok', { status: 200 })
  });
  assert.equal(std413.status, 413);

  // 2C: Chunked bypass attempt (NO Content-Length header, actual body > 262_144 bytes) -> blocked inside hotel-media.js with 413!
  const oversizedBody = JSON.stringify({
    hotelId: 'balcona-hotel-da-nang',
    orderedUrls: Array.from({ length: 400 }, (_, i) => `https://ctv.timestravel.vn/api/media-img?k=hotels%2F${'a'.repeat(700)}_${i}.webp`)
  });
  assert.ok(Buffer.byteLength(oversizedBody, 'utf8') > 262_144);

  const chunkedReq = new Request('https://ctv.timestravel.vn/api/hotel-media', {
    method: 'POST',
    headers: {
      Origin: 'https://ctv.timestravel.vn',
      Authorization: 'Bearer hdr.pay.sig',
      'Content-Type': 'application/json',
      'Transfer-Encoding': 'chunked'
    },
    body: oversizedBody
  });
  assert.equal(chunkedReq.headers.get('Content-Length'), null, 'Chunked request must have no Content-Length header');

  // Even if middleware sees cl=0 and passes through, hotel-media.js catches utf8ByteLength(rawText) > 262_144!
  const chunkedRes = await mw.onRequest({
    request: chunkedReq,
    env: { TT_ALLOW_MEDIA_NO_SA_TEST: '1' },
    next: () => mediaMod.onRequestPost({
      request: chunkedReq,
      env: { TT_ALLOW_MEDIA_NO_SA_TEST: '1' },
      verifyFn: async () => ({ ok: true, uid: 'u1', email: 'book.timestravel@gmail.com', isSuperAdmin: true }),
      loadAdminFn: async () => ({ active: true, staffRole: 'super_admin', email: 'book.timestravel@gmail.com' })
    })
  });
  assert.equal(chunkedRes.status, 413);
  const chunkedJson = await chunkedRes.json();
  assert.equal(chunkedJson.ok, false);
  assert.equal(chunkedJson.error, 'PAYLOAD_TOO_LARGE');
  assert.equal(chunkedJson.maxBytes, 262_144);
});

// 3. Base64 data:image/ URI is strictly rejected with 400 BASE64_FORBIDDEN
test('v6.10.4 [3/6]: Payload containing data:image/ returns 400 BASE64_FORBIDDEN', async () => {
  const mediaMod = await import(__pUrl('functions', 'api', 'hotel-media.js'));
  const authCtx = {
    env: { TT_ALLOW_MEDIA_NO_SA_TEST: '1' },
    verifyFn: async () => ({ ok: true, uid: 'u1', email: 'book.timestravel@gmail.com', isSuperAdmin: true }),
    loadAdminFn: async () => ({ active: true, staffRole: 'super_admin', email: 'book.timestravel@gmail.com' })
  };

  for (const badBody of [
    { hotelId: 'h-b64', orderedUrls: ['data:image/webp;base64,UklGRh4AAABXRUJQVlA4'] },
    { hotelId: 'h-b64', cardThumbUrl: 'data:image/png;base64,iVBORw0KGgo=' },
    { hotelId: 'h-b64', drivePhotos: [{ url: 'data:image/jpeg;base64,/9j/4AAQ' }] }
  ]) {
    const res = await mediaMod.onRequestPost({
      ...authCtx,
      request: new Request('https://ctv.timestravel.vn/api/hotel-media', {
        method: 'POST',
        headers: { Authorization: 'Bearer hdr.pay.sig', 'Content-Type': 'application/json' },
        body: JSON.stringify(badBody)
      })
    });
    assert.equal(res.status, 400);
    const j = await res.json();
    assert.equal(j.ok, false);
    assert.equal(j.error, 'BASE64_FORBIDDEN');
  }
});

// 4. saveHotelMediaOrder sends < 2 KB summary to sync_hotel_media_to_sheet (with photoCount, no 400-URL array) & catalog-writeback accepts it cleanly
test('v6.10.4 [4/6]: saveHotelMediaOrder sends < 2 KB sync_hotel_media_to_sheet summary (with photoCount, 0 orderedUrls/photoMeta) & catalog-writeback handles photoCount', async () => {
  const { FirestoreCatalog } = await import(__pUrl('src', 'FirestoreCatalog.js'));
  const wbMod = await import(__pUrl('functions', 'api', 'catalog-writeback.js'));

  const payload400 = build400PhotoPayload('balcona-hotel-da-nang');
  const calls = [];
  const cat = new FirestoreCatalog({
    projectId: 'timestravelctv',
    edgeBase: '/api/catalog-edge',
    fetcher: async (url, init = {}) => {
      const bodyStr = String(init.body || '');
      calls.push({ url: String(url), bodyStr, bytes: Buffer.byteLength(bodyStr, 'utf8') });
      if (String(url).includes('/api/hotel-media')) {
        return new Response(JSON.stringify({
          ok: true,
          hotelId: 'balcona-hotel-da-nang',
          mediaRev: 'mrev-1775000999000',
          cardThumbUrl: payload400.cardThumbUrl,
          manualPhotoLock: true,
          entry: { thumbnail: payload400.thumbnail, mediaRev: 'mrev-1775000999000' }
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  });

  await cat.saveHotelMediaOrder('balcona-hotel-da-nang', payload400, 'tok-admin-1');
  await new Promise((r) => setTimeout(r, 15));

  const wbCall = calls.find((c) => c.url.includes('/api/catalog-writeback'));
  assert.ok(wbCall, 'Must trigger background /api/catalog-writeback call');
  assert.ok(wbCall.bytes < 2048, `Writeback summary MUST be < 2 KB (got ${wbCall.bytes} B)`);

  const wbPayload = JSON.parse(wbCall.bodyStr);
  assert.equal(wbPayload.action, 'sync_hotel_media_to_sheet');
  assert.equal(wbPayload.hotelId, 'balcona-hotel-da-nang');
  assert.equal(wbPayload.photoCount, 400);
  assert.equal(wbPayload.thumbnail, payload400.thumbnail);
  assert.equal(wbPayload.cardThumbUrl, payload400.cardThumbUrl);
  assert.equal(wbPayload.mediaRev, 'mrev-1775000999000');
  assert.equal(wbPayload.coverFit, 'cover');
  assert.equal(wbPayload.coverPosition, '50% 50%');
  assert.equal(wbPayload.manualPhotoLock, true);
  assert.equal(wbPayload.orderedUrls, undefined, 'MUST NOT send 400-element orderedUrls to catalog-writeback');
  assert.equal(wbPayload.photoMeta, undefined, 'MUST NOT send 400-element photoMeta to catalog-writeback');

  // Verify functions/api/catalog-writeback.js writes photoCount = 400 cleanly to _WEB_HOTEL_MEDIA_SYNC without orderedUrls
  let writtenRow = null;
  const mockSheetFetcher = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('sheets.googleapis.com') && u.includes('fields=sheets.properties.title')) {
      return new Response(JSON.stringify({ sheets: [{ properties: { title: '_WEB_HOTEL_MEDIA_SYNC' } }] }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com') && u.includes('/values/') && (opts.method || 'GET') === 'GET') {
      return new Response(JSON.stringify({ values: [['Hotel ID'], ['balcona-hotel-da-nang']] }), { status: 200 });
    }
    if (u.includes('sheets.googleapis.com') && opts.method === 'PUT') {
      writtenRow = JSON.parse(opts.body || '{}').values?.[0] || null;
      return new Response(JSON.stringify({ updatedRange: "'_WEB_HOTEL_MEDIA_SYNC'!A2:I2" }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const wbRes = await wbMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/catalog-writeback', {
      method: 'POST',
      headers: { Authorization: 'Bearer hdr.pay.sig', 'Content-Type': 'application/json' },
      body: wbCall.bodyStr
    }),
    env: { TT_ALLOW_MEDIA_NO_SA_TEST: '1', FIREBASE_PROJECT_ID: 'timestravelctv' },
    saToken: 'mock-fs-tok',
    sheetsToken: 'mock-sheets-tok',
    fetcher: mockSheetFetcher,
    verifyFn: async () => ({ ok: true, uid: 'admin1', email: 'book.timestravel@gmail.com', isSuperAdmin: true }),
    loadAdminFn: async () => ({ active: true, staffRole: 'super_admin', email: 'book.timestravel@gmail.com' })
  });
  assert.equal(wbRes.status, 200);
  const wbJson = await wbRes.json();
  assert.equal(wbJson.ok, true);
  assert.equal(wbJson.photoCount, 400);
  assert.equal(wbJson.sheetWriteback.ok, true);
  assert.ok(Array.isArray(writtenRow));
  assert.equal(writtenRow[4], '400', 'Sheet row Col E (So anh sap xep) must receive 400 from photoCount summary');
});

// 5. BenchmarkHub.js: photoMeta merge at 3 points (modal/Album/Bento), cardThumbUrl sync on #1 reorder, isMediaMutationInFlight lock & draft preserved on error
test('v6.10.4 [5/6]: BenchmarkHub merges mediaDoc.photoMeta at 3 points, syncs cardThumbUrl on #1 reorder, blocks double-submit & preserves draft on error', async () => {
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    const { createBenchmarkHub, mergeHotelPhotoMeta } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
    const host = win.document.createElement('section');
    const lb = win.document.createElement('dialog');
    lb.id = 'tt-lightbox';
    const lbBody = win.document.createElement('div');
    lbBody.id = 'tt-lightbox-body';
    lb.appendChild(lbBody);
    win.document.body.append(host, lb);

    const u1 = 'https://ctv.timestravel.vn/api/media-img?k=drive%2F1BalconaFirst0001.webp';
    const u2 = 'https://ctv.timestravel.vn/api/media-img?k=drive%2F1BalconaSecond002.webp';
    const u3 = 'https://ctv.timestravel.vn/api/media-img?k=drive%2F1BalconaThird0003.webp';
    const oldCardThumb = 'https://ctv.timestravel.vn/api/media-img?k=drive%2F1BalconaOldCard99.webp';

    // Direct helper check: mediaDocInit.photoMeta takes priority over slimmed/older hm.photoMeta
    const mergedUnit = mergeHotelPhotoMeta(
      { photoMeta: { 'gdrive:1BalconaThird0003': { roomLabel: 'Legacy Old', roomLabelVerified: false } } },
      { photoMeta: { 'gdrive:1BalconaThird0003': { roomLabel: 'Deluxe Ocean View', roomLabelVerified: true } } }
    );
    assert.equal(mergedUnit['gdrive:1BalconaThird0003'].roomLabel, 'Deluxe Ocean View');
    assert.equal(mergedUnit['gdrive:1BalconaThird0003'].roomLabelVerified, true);

    const savedPayloads = [];
    let saveMode = 'ok';
    let releaseSlowSave = null;

    const hub = createBenchmarkHub(host, {
      canManagePhotos: () => true,
      loadDetail: async (id) => ({ id, hotelName: 'BALCONA HOTEL', programs: [] }),
      // Simulate Auto-Spillover Slimming: design.hotelMedia has NO photoMeta, full photoMeta lives in mediaDoc!
      loadMedia: async () => ({
        hotelId: 'balcona-h',
        mediaRev: 'mrev-1775000001000',
        orderedUrls: [u1, u2, u3],
        cardThumbUrl: oldCardThumb,
        photoMeta: {
          'gdrive:1BalconaThird0003': { roomLabel: 'Deluxe Ocean View', roomLabelVerified: true }
        }
      }),
      onSaveHotelPhotoOrder: async (hotelId, entryPatch) => {
        savedPayloads.push({ hotelId, entryPatch });
        if (saveMode === 'slow') {
          await new Promise((resolve) => { releaseSlowSave = resolve; });
          return { ok: true, mediaRev: 'mrev-1775000002000', entry: entryPatch };
        }
        if (saveMode === 'throw_err') {
          throw Object.assign(Error('DESIGN_CAS_CONFLICT'), { status: 409, code: 'DESIGN_CAS_CONFLICT' });
        }
        if (saveMode === 'ok_false') {
          return { ok: false, error: 'UPSTREAM_WRITE_FAILED', status: 502 };
        }
        return { ok: true, mediaRev: 'mrev-1775000003000', entry: entryPatch };
      }
    });

    hub.setData({
      hotels: [{ id: 'balcona-h', hotelName: 'BALCONA HOTEL', province: 'Đà Nẵng', cardThumbUrl: oldCardThumb, thumbnail: u1 }],
      siteContent: {
        design: {
          hotelMedia: {
            // Slimmed entry (NO photoMeta, NO orderedUrls — mimics post-Spillover design!)
            'balcona-h': { thumbnail: u1, cardThumbUrl: oldCardThumb, mediaRev: 'mrev-1775000001000' }
          }
        },
        deals: [],
        inventory: [],
        landtours: [],
        tickets: []
      }
    });

    hub.openHotel('balcona-h');
    await new Promise((r) => setTimeout(r, 30));

    // (A) Bento Gallery (line ~7344) MUST display verified room label from mediaDoc.photoMeta
    const bentoChips = [...host.querySelectorAll('.tt-bento-gallery .tt-photo-room-chip')].map((n) => n.textContent);
    assert.deepEqual(bentoChips, ['Deluxe Ocean View'], 'Bento gallery must render room label from merged mediaDoc.photoMeta');

    // Lightbox keeps raw uncropped image
    host.querySelector('.tt-bento-tile.main').click();
    const lbImg = lbBody.querySelector('.tt-lb-img');
    assert.ok(lbImg);
    assert.equal(lbImg.style.objectFit, '');
    assert.equal(lbImg.style.objectPosition, '');

    // (B) Album Grid (line ~7248) MUST also display verified room label from mediaDoc.photoMeta
    const albumTabBtn = host.querySelector('[data-tt-slot="tab-album"]');
    assert.ok(albumTabBtn);
    albumTabBtn.click();
    await new Promise((r) => setTimeout(r, 30));
    const albumChips = [...host.querySelectorAll('.tt-album-grid .tt-photo-room-chip')].map((n) => n.textContent);
    assert.deepEqual(albumChips, ['Deluxe Ocean View'], 'Album grid must render room label from merged mediaDoc.photoMeta');

    // (C) Open Photo Editor modal -> hydrate mediaDoc.photoMeta -> error preserves draft & keeps modal open -> double-click sends strictly 1 request -> #1 reorder syncs cardThumbUrl!
    const editBtn = host.querySelector('[data-tt-slot="edit-photo-btn"]');
    assert.ok(editBtn);
    editBtn.click();

    const dlg = win.document.getElementById('tt-photo-mgr-dialog');
    assert.ok(dlg);
    const roomIn3 = dlg.querySelector('[data-photo-room-label="3"]');
    const roomCb3 = dlg.querySelector('[data-photo-room-verified="3"]');
    assert.equal(roomIn3.value, 'Deluxe Ocean View', 'Modal must hydrate roomLabel from mediaDocInit.photoMeta');
    assert.equal(roomCb3.checked, true, 'Modal must hydrate roomLabelVerified from mediaDocInit.photoMeta');

    // Promote #2 (u2) to Cover #1 via "Đặt bìa" button (without touching separate card thumb picker)
    const setCoverBtns = [...dlg.querySelectorAll('.tt-pm-card .tt-pm-acts button')].filter((b) => b.textContent === 'Đặt bìa');
    assert.ok(setCoverBtns.length >= 1);
    setCoverBtns[0].click(); // Promotes u2 -> index 0

    // Preview card immediately reflects new #1 (u2), not stale oldCardThumb!
    const previewCardImg = dlg.querySelector('[data-tt-mobile-preview-card="1"] img');
    assert.equal(previewCardImg.src, u2, 'Mobile preview card must immediately follow new #1 cover');

    const saveBtn = [...dlg.querySelectorAll('button')].find((b) => b.textContent === 'Lưu thứ tự ảnh');
    const statusEl = dlg.querySelector('[role="status"]');
    assert.ok(saveBtn && statusEl);

    // (C1) Network/HTTP 409 error -> modal stays OPEN, draft preserved, stat NEVER shows "Đã lưu"
    saveMode = 'throw_err';
    await saveBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(win.document.getElementById('tt-photo-mgr-dialog'), 'Modal MUST stay open on error');
    assert.doesNotMatch(statusEl.textContent, /Đã lưu/, 'MUST NOT show "Đã lưu" when server fails');
    assert.match(statusEl.textContent, /409|Chưa lưu được/);
    // Draft order [u2, u1, u3] and roomLabel MUST stay intact after error
    const imgsAfterErr = [...dlg.querySelectorAll('.tt-pm-card .tt-pm-img')].map((i) => i.src);
    assert.deepEqual(imgsAfterErr, [u2, u1, u3], 'Draft order must remain 100% preserved after error');
    assert.equal(dlg.querySelector('[data-photo-room-label="3"]').value, 'Deluxe Ocean View', 'Draft roomLabel must remain preserved after error');

    // (C2) Server returns { ok: false } -> treated as failure, modal stays OPEN, NEVER shows "Đã lưu"
    saveMode = 'ok_false';
    await saveBtn.click();
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(win.document.getElementById('tt-photo-mgr-dialog'), 'Modal MUST stay open when response has ok:false');
    assert.doesNotMatch(statusEl.textContent, /Đã lưu/);

    // (C3) Double-submit guard (isMediaMutationInFlight): rapid double-click fires strictly 1 request!
    const beforeCount = savedPayloads.length;
    saveMode = 'slow';
    const pClick1 = saveBtn.click();
    saveBtn.disabled = false; // Simulate race / programmatic click before disabled attribute blocks click
    const pClick2 = saveBtn.click();
    assert.equal(savedPayloads.length - beforeCount, 1, 'Double-click during in-flight save MUST fire strictly 1 request');
    releaseSlowSave();
    await Promise.all([pClick1, pClick2]);
    await new Promise((r) => setTimeout(r, 25));

    // Verify final saved payload: preserved photoMeta (Zero-Wipe on 2nd save!) + synced cardThumbUrl = u2
    const lastSaved = savedPayloads[savedPayloads.length - 1];
    assert.equal(lastSaved.hotelId, 'balcona-h');
    assert.deepEqual(lastSaved.entryPatch.orderedUrls, [u2, u1, u3]);
    assert.equal(lastSaved.entryPatch.thumbnail, u2);
    assert.equal(lastSaved.entryPatch.cardThumbUrl, u2, 'Changing #1 cover without editing custom card thumb MUST sync cardThumbUrl to orderedUrls[0]');
    assert.equal(lastSaved.entryPatch.photoMeta['gdrive:1BalconaThird0003'].roomLabel, 'Deluxe Ocean View');
    assert.equal(lastSaved.entryPatch.photoMeta['gdrive:1BalconaThird0003'].roomLabelVerified, true);

    // Verify hotel list card & detail immediately reflect new cover u2 (from updated mediaCache & hotel list)
    const listCardImg = host.querySelector('.tt-split-left .tt-lc-thumb img');
    assert.ok(listCardImg);
    assert.equal(listCardImg.src, u2, 'Left hotel list card must immediately show new #1 cover u2');
  });
});

// 6. Zero-Emoji & Zero-CDN invariant across all 6 owned files
test('v6.10.4 [6/6]: Zero-Emoji & Zero-External-CDN invariant across owned files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  const cdnRe = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)/i;
  const owned = [
    __pRepo('functions', '_middleware.js'),
    __pRepo('functions', 'api', 'hotel-media.js'),
    __pRepo('functions', 'api', 'catalog-writeback.js'),
    __pRepo('src', 'FirestoreCatalog.js'),
    __pRepo('src', 'views', 'BenchmarkHub.js'),
    __pRepo('tests', 'v6104_media_payload.test.cjs')
  ];
  for (const f of owned) {
    const content = fs.readFileSync(f, 'utf8');
    assert.equal(emojiRe.test(content), false, `Disallowed emoji found in ${f}`);
    assert.equal(cdnRe.test(content), false, `Disallowed external CDN found in ${f}`);
  }
});
