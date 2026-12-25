'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const { resolveRepo, resolveWork, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();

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
    localStorage: globalThis.localStorage,
    fetch: globalThis.fetch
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

function makeRsaFixture(kid = 'kid-v6844-r2') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

async function mintAdminToken(rsa, email = 'book.timestravel@gmail.com') {
  const edgeAuth = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));
  edgeAuth.clearEdgeAuthCachesForTest();
  const now = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: 'uid-admin-v6844',
      user_id: 'uid-admin-v6844',
      email,
      isSuperAdmin: email === 'book.timestravel@gmail.com',
      iat: now - 5,
      exp: now + 3600
    },
    rsa.pem,
    { kid: rsa.kid }
  );
}

function createMockR2() {
  const store = new Map();
  let putCalls = 0;
  return {
    store,
    get putCalls() { return putCalls; },
    async head(key) {
      const hit = store.get(key);
      return hit ? { size: hit.size, httpEtag: hit.httpEtag } : null;
    },
    async put(key, bytes, opts = {}) {
      putCalls++;
      const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      store.set(key, {
        bytes: buf,
        size: buf.byteLength,
        httpEtag: `"etag-${key.length}-${buf.byteLength}"`,
        httpMetadata: opts.httpMetadata || {},
        async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); }
      });
    },
    async get(key) {
      return store.get(key) || null;
    },
    async delete(key) {
      store.delete(key);
    }
  };
}

function createMockCache() {
  const map = new Map();
  const deleted = [];
  return {
    map,
    deleted,
    async match(req) {
      const hit = map.get(typeof req === 'string' ? req : req.url);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      map.set(typeof req === 'string' ? req : req.url, res.clone());
    },
    async delete(req) {
      const u = typeof req === 'string' ? req : req.url;
      deleted.push(u);
      return map.delete(u);
    }
  };
}

function toFsFieldsObj(edgeAuth, obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
  }
  return { fields };
}

function createMockFirestore(edgeAuth, initialDocs = {}) {
  const docs = new Map();
  for (const [k, v] of Object.entries(initialDocs)) {
    docs.set(k, {
      fields: toFsFieldsObj(edgeAuth, v).fields,
      updateTime: '2026-12-25T01:00:00Z'
    });
  }

  return {
    docs,
    getParsed(path) {
      const d = docs.get(path);
      return d ? edgeAuth.parseFirestoreDoc(d) : null;
    },
    async handle(url, init = {}) {
      const u = new URL(String(url));
      const m = u.pathname.match(/\/documents\/(.+)$/);
      if (!m) return new Response('{}', { status: 404 });
      const rawPath = decodeURIComponent(m[1]);
      const method = String(init.method || 'GET').toUpperCase();

      // List collection (e.g., portal_media?pageSize=100)
      if (method === 'GET' && !rawPath.includes('/')) {
        const prefix = `${rawPath}/`;
        const documents = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
            documents.push({
              name: `projects/timestravelctv/databases/(default)/documents/${k}`,
              fields: v.fields,
              updateTime: v.updateTime
            });
          }
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }

      if (method === 'GET') {
        const hit = docs.get(rawPath);
        if (!hit) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify({
          name: `projects/timestravelctv/databases/(default)/documents/${rawPath}`,
          fields: hit.fields,
          updateTime: hit.updateTime
        }), { status: 200 });
      }

      if (method === 'PATCH') {
        const parsedBody = JSON.parse(String(init.body || '{}'));
        const maskPaths = u.searchParams.getAll('updateMask.fieldPaths');
        const prev = docs.get(rawPath) || { fields: {}, updateTime: '2026-12-25T01:00:00Z' };
        let nextFields;
        if (maskPaths.length > 0) {
          nextFields = { ...prev.fields };
          for (const fp of maskPaths) {
            if (parsedBody.fields && Object.prototype.hasOwnProperty.call(parsedBody.fields, fp)) {
              nextFields[fp] = parsedBody.fields[fp];
            }
          }
        } else {
          nextFields = { ...(parsedBody.fields || {}) };
        }
        const nextDoc = { fields: nextFields, updateTime: new Date().toISOString() };
        docs.set(rawPath, nextDoc);
        return new Response(JSON.stringify({
          name: `projects/timestravelctv/databases/(default)/documents/${rawPath}`,
          ...nextDoc
        }), { status: 200 });
      }

      return new Response('{}', { status: 405 });
    }
  };
}

// 1. extractDriveFolderId helper coverage
test('v6.8.44 [1/8]: extractDriveFolderId handles /drive/folders, /drive/u/0/folders, ?id=, raw IDs, and rejects single-file URLs', async () => {
  const { extractDriveFolderId } = await import(repoFileUrl('functions', 'api', 'media-migrate-r2.js'));
  const fid = '1AbCdEfGhIjKlMnOpQrStUvWxYz';

  assert.equal(extractDriveFolderId(`https://drive.google.com/drive/folders/${fid}?usp=sharing`), fid);
  assert.equal(extractDriveFolderId(`https://drive.google.com/drive/u/0/folders/${fid}`), fid);
  assert.equal(extractDriveFolderId(`https://drive.google.com/drive/u/2/folders/${fid}/`), fid);
  assert.equal(extractDriveFolderId(`https://drive.google.com/open?id=${fid}`), fid);
  assert.equal(extractDriveFolderId(`https://drive.google.com/folderview?id=${fid}&usp=drive_link`), fid);
  assert.equal(extractDriveFolderId(fid), fid);

  assert.equal(extractDriveFolderId(`https://drive.google.com/file/d/${fid}/view`), '');
  assert.equal(extractDriveFolderId(`https://lh3.googleusercontent.com/d/${fid}=w1200`), '');
  assert.equal(extractDriveFolderId('https://example.com/gallery'), '');
});

// 2. crawl_drive_folder: recursive BFS + nextPageToken + shortcuts + 125+ photos + 403 SA hint
test('v6.8.44 [2/8]: crawl_drive_folder crawls nested subfolders, nextPageToken pages, shortcuts, 125+ photos (0 truncation) & 403 SA hint', async () => {
  const migMod = await import(repoFileUrl('functions', 'api', 'media-migrate-r2.js'));
  const edgeAuth = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));
  edgeAuth.clearEdgeAuthCachesForTest();

  const rsa = makeRsaFixture('kid-v6844-crawl');
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'ctv-drive-bot@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem,
    TT_BRIDGE_HMAC_SECRET: 'bridge-secret-v6844',
    TT_MEDIA_R2: createMockR2()
  };

  // Build Drive tree:
  // ROOT_FOLDER: 2 root images + 1 video (non-image) + ACCOMMODATION folder + shortcut to POOL_TARGET folder
  // ACCOMMODATION: Deluxe Ocean subfolder (with 2 pages via nextPageToken: 70 + 50 = 120 images!) + 1 image shortcut
  // POOL_TARGET: 5 images + 1 PDF (non-image)
  // Total images = 2 + 120 + 1 + 5 = 128 images across 4 folders!
  const deluxePage1 = Array.from({ length: 70 }, (_, i) => ({
    id: `1DeluxeImgP1_${String(i + 1).padStart(4, '0')}AAAA`,
    name: `Deluxe_${i + 1}.jpg`,
    mimeType: 'image/jpeg',
    modifiedTime: '2026-12-01T10:00:00Z',
    imageMediaMetadata: { width: 1920, height: 1280 }
  }));
  const deluxePage2 = Array.from({ length: 50 }, (_, i) => ({
    id: `1DeluxeImgP2_${String(i + 1).padStart(4, '0')}BBBB`,
    name: `Deluxe_Extra_${i + 1}.webp`,
    mimeType: 'image/webp',
    modifiedTime: '2026-12-02T10:00:00Z',
    imageMediaMetadata: { width: 1600, height: 1066 }
  }));
  const poolImgs = Array.from({ length: 5 }, (_, i) => ({
    id: `1PoolImg_${String(i + 1).padStart(6, '0')}CCCC`,
    name: `Pool_${i + 1}.png`,
    mimeType: 'image/png',
    modifiedTime: '2026-12-03T10:00:00Z',
    imageMediaMetadata: { width: 1800, height: 1200 }
  }));

  const fetcher = async (url) => {
    const s = String(url);
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-drive-token-123' }), { status: 200 });
    }
    if (s.includes('/drive/v3/files/1PrivateFolder403XYZ')) {
      return new Response(JSON.stringify({ error: { code: 403, message: 'Forbidden' } }), { status: 403 });
    }
    if (s.includes('/drive/v3/files/1RootHotelFolder12345')) {
      return new Response(JSON.stringify({
        id: '1RootHotelFolder12345',
        name: 'Bliss Resort',
        mimeType: 'application/vnd.google-apps.folder',
        trashed: false
      }), { status: 200 });
    }
    if (s.includes('/drive/v3/files?')) {
      const u = new URL(s);
      const q = u.searchParams.get('q') || '';
      const pageToken = u.searchParams.get('pageToken') || '';
      if (q.includes("'1RootHotelFolder12345' in parents")) {
        return new Response(JSON.stringify({
          files: [
            { id: '1RootImg000000000001', name: 'Flycam_1.jpg', mimeType: 'image/jpeg', imageMediaMetadata: { width: 2000, height: 1200 } },
            { id: '1RootImg000000000002', name: 'Flycam_2.jpg', mimeType: 'image/jpeg', imageMediaMetadata: { width: 2000, height: 1200 } },
            { id: '1RootVid000000000001', name: 'Intro.mp4', mimeType: 'video/mp4' },
            { id: '1SubAccommFolder1111', name: 'ACCOMMODATION', mimeType: 'application/vnd.google-apps.folder' },
            {
              id: '1ShortcutPoolFolder1',
              name: 'POOL & BEACH',
              mimeType: 'application/vnd.google-apps.shortcut',
              shortcutDetails: { targetId: '1PoolTargetFolder222', targetMimeType: 'application/vnd.google-apps.folder' }
            }
          ]
        }), { status: 200 });
      }
      if (q.includes("'1SubAccommFolder1111' in parents")) {
        return new Response(JSON.stringify({
          files: [
            { id: '1SubDeluxeFolder3333', name: 'Deluxe Ocean', mimeType: 'application/vnd.google-apps.folder' },
            {
              id: '1ShortcutImgWrap4444',
              name: 'Suite_Highlight.jpg',
              mimeType: 'application/vnd.google-apps.shortcut',
              shortcutDetails: { targetId: '1ShortcutImgTarget555', targetMimeType: 'image/jpeg' }
            }
          ]
        }), { status: 200 });
      }
      if (q.includes("'1SubDeluxeFolder3333' in parents")) {
        if (!pageToken) {
          return new Response(JSON.stringify({ files: deluxePage1, nextPageToken: 'PAGE_2_TOK' }), { status: 200 });
        }
        return new Response(JSON.stringify({ files: deluxePage2 }), { status: 200 });
      }
      if (q.includes("'1PoolTargetFolder222' in parents")) {
        return new Response(JSON.stringify({
          files: [
            ...poolImgs,
            { id: '1BrochurePdf00000001', name: 'Factsheet.pdf', mimeType: 'application/pdf' }
          ]
        }), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  };

  // Crawl full nested folder
  const res = await migMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/media-migrate-r2', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TT-Bridge-Secret': 'bridge-secret-v6844' },
      body: JSON.stringify({
        action: 'crawl_drive_folder',
        hotelId: 'h-bliss',
        driveUrl: 'https://drive.google.com/drive/u/0/folders/1RootHotelFolder12345?usp=sharing'
      })
    }),
    env,
    fetcher
  });
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.ok, true);
  assert.equal(j.mediaStatus, 'READY');
  assert.equal(j.totalFolders, 4);
  assert.equal(j.totalPhotos, 128, 'Must discover all 128 photos across nested subfolders and pagination with 0 truncation at 30/40/60/80');
  assert.equal(j.nonImageCount, 2, 'Must count skipped mp4 + pdf');

  const deluxeSample = j.discoveredPhotos.find(p => p.id === '1DeluxeImgP2_0050BBBB');
  assert.ok(deluxeSample, 'Last image on page 2 of nested Deluxe Ocean subfolder must be present');
  assert.equal(deluxeSample.group, 'Deluxe Ocean');
  assert.equal(deluxeSample.folderPath, 'ACCOMMODATION / Deluxe Ocean');

  const shortcutImg = j.discoveredPhotos.find(p => p.id === '1ShortcutImgTarget555');
  assert.ok(shortcutImg, 'Shortcut image targetId must be resolved');
  assert.equal(shortcutImg.group, 'ACCOMMODATION');

  const rootImg = j.discoveredPhotos.find(p => p.id === '1RootImg000000000001');
  assert.equal(rootImg.group, 'Tổng quan');
  assert.equal(rootImg.folderPath, 'Tổng quan');

  const poolSummary = j.folderSummary.find(s => s.name === 'POOL & BEACH');
  assert.equal(poolSummary.count, 5);

  // 403 Private Drive returns graceful DRIVE_PRIVATE_403 with exact serviceAccountEmail hint
  const res403 = await migMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/media-migrate-r2', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TT-Bridge-Secret': 'bridge-secret-v6844' },
      body: JSON.stringify({
        action: 'crawl_drive_folder',
        hotelId: 'h-priv',
        driveUrl: 'https://drive.google.com/drive/folders/1PrivateFolder403XYZ'
      })
    }),
    env,
    fetcher
  });
  assert.equal(res403.status, 200);
  const j403 = await res403.json();
  assert.equal(j403.mediaStatus, 'DRIVE_PRIVATE_403');
  assert.equal(j403.serviceAccountEmail, 'ctv-drive-bot@timestravelctv.iam.gserviceaccount.com');
  assert.match(j403.hint, /ctv-drive-bot@timestravelctv\.iam\.gserviceaccount\.com/);
});

// 3. Chunked ingest_hotel_drive (125 photos across 6 chunks) + Zero-Wipe preservation + meta/index update
test('v6.8.44 [3/8]: chunked ingest_hotel_drive persists 125+ R2 photos with Zero-Wipe & preserves manual cover override in meta/index', async () => {
  const migMod = await import(repoFileUrl('functions', 'api', 'media-migrate-r2.js'));
  const edgeAuth = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));
  edgeAuth.clearEdgeAuthCachesForTest();

  const rsa = makeRsaFixture('kid-v6844-ingest');
  const r2 = createMockR2();
  const edgeCache = createMockCache();
  const vaultKey = 'vk-test-6844';

  const fsStore = createMockFirestore(edgeAuth, {
    'portal_media/h-secret': {
      hotelId: 'h-secret',
      customUploads: [{ id: 'cu-1', url: 'https://ctv.timestravel.vn/api/media-img?k=hotels_h-secret%2Fcustom1.webp' }],
      hiddenIds: ['1ChunkPhoto_0001AAAA'],
      pinnedOrder: ['cu-1', '1ChunkPhoto_0002AAAA'],
      orderedUrls: ['https://ctv.timestravel.vn/api/media-img?k=hotels_h-secret%2Fcustom1.webp'],
      coverId: 'cu-1',
      cardThumbUrl: 'https://ctv.timestravel.vn/api/media-img?k=hotels_h-secret%2Fcard-thumb.webp',
      manualPhotoLock: true,
      photoMeta: {
        'https://ctv.timestravel.vn/api/media-img?k=hotels_h-secret%2Fcustom1.webp': {
          roomLabel: 'Ocean Villa',
          roomLabelVerified: true
        }
      },
      drivePhotos: [{ id: '1StaleOldPhoto000001', url: 'https://lh3.googleusercontent.com/d/1StaleOldPhoto000001=w1200' }]
    },
    [`portal_vault/${vaultKey}/meta/index`]: {
      itemsJson: JSON.stringify([
        { id: 'h-secret', hotelName: 'The Secret Côn Đảo', thumbnail: 'https://ctv.timestravel.vn/api/media-img?k=hotels_h-secret%2Fmanual-cover.webp', albumCount: 2, ac: 2, hasAlbum: true }
      ])
    }
  });

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem,
    CTV_VAULT_KEY: vaultKey,
    TT_BRIDGE_HMAC_SECRET: 'bridge-secret-v6844',
    R2_PUBLIC_BASE: 'https://ctv.timestravel.vn/api/media-img',
    TT_MEDIA_R2: r2
  };

  const fetcher = async (url, init) => {
    const s = String(url);
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-fs-tok' }), { status: 200 });
    }
    if (s.includes('firestore.googleapis.com')) {
      return fsStore.handle(url, init);
    }
    if (s.includes('lh3.googleusercontent.com') || s.includes('drive.google.com/thumbnail')) {
      return new Response(new Uint8Array(256).fill(11), { status: 200, headers: { 'Content-Type': 'image/webp' } });
    }
    return new Response('{}', { status: 404 });
  };

  const allPhotos = Array.from({ length: 125 }, (_, i) => ({
    id: `1ChunkPhoto_${String(i + 1).padStart(4, '0')}AAAA`,
    name: `Photo_${i + 1}`,
    group: i < 50 ? 'Deluxe Ocean' : (i < 100 ? 'Pool Villa' : 'Lobby & Pool'),
    folderPath: i < 50 ? 'ACCOMMODATION / Deluxe Ocean' : (i < 100 ? 'ACCOMMODATION / Pool Villa' : 'Lobby & Pool'),
    w: 1600,
    h: 1066,
    m: 1735000000 + i
  }));

  const chunkSize = 25;
  const totalChunks = Math.ceil(allPhotos.length / chunkSize);
  let lastJson = null;

  for (let ci = 0; ci < totalChunks; ci++) {
    const slice = allPhotos.slice(ci * chunkSize, (ci + 1) * chunkSize);
    const res = await migMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/media-migrate-r2', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-TT-Bridge-Secret': 'bridge-secret-v6844' },
        body: JSON.stringify({
          action: 'ingest_hotel_drive',
          hotelId: 'h-secret',
          sourceUrl: 'https://drive.google.com/drive/folders/1SecretFolder123456',
          trackedFolderIds: ['1SecretFolder123456', '1SubDeluxe', '1SubVilla'],
          drivePhotos: slice,
          persistToFirestore: true,
          mode: ci === 0 ? 'replace' : 'append',
          chunkIndex: ci,
          totalChunks,
          isFinalChunk: ci === totalChunks - 1
        })
      }),
      env,
      edgeCache,
      fetcher
    });
    assert.equal(res.status, 200);
    lastJson = await res.json();
    assert.equal(lastJson.ok, true);
    assert.equal(lastJson.persisted, true);
  }

  assert.equal(lastJson.totalPersistedPhotos, 125);
  assert.equal(lastJson.indexUpdated, true);
  assert.equal(r2.store.size, 125);

  const savedMedia = fsStore.getParsed('portal_media/h-secret');
  assert.equal(savedMedia.drivePhotos.length, 125);
  assert.equal(savedMedia.folderSummary.length, 3);
  assert.equal(savedMedia.mediaStatus, 'READY');
  assert.equal(savedMedia.sourceType, 'DRIVE');
  assert.match(savedMedia.drivePhotos[124].url, /\/api\/media-img\?k=drive%2F1ChunkPhoto_0125AAAA\.webp/);
  assert.equal(savedMedia.drivePhotos[0].folderPath, 'ACCOMMODATION / Deluxe Ocean');

  // STRICT Zero-Wipe checks!
  assert.equal(savedMedia.customUploads.length, 1);
  assert.equal(savedMedia.customUploads[0].id, 'cu-1');
  assert.deepEqual(savedMedia.hiddenIds, ['1ChunkPhoto_0001AAAA']);
  assert.deepEqual(savedMedia.pinnedOrder, ['cu-1', '1ChunkPhoto_0002AAAA']);
  assert.deepEqual(savedMedia.orderedUrls, ['https://ctv.timestravel.vn/api/media-img?k=hotels_h-secret%2Fcustom1.webp']);
  assert.equal(savedMedia.coverId, 'cu-1');
  assert.equal(savedMedia.cardThumbUrl, 'https://ctv.timestravel.vn/api/media-img?k=hotels_h-secret%2Fcard-thumb.webp');
  assert.equal(savedMedia.manualPhotoLock, true);
  assert.equal(savedMedia.photoMeta['https://ctv.timestravel.vn/api/media-img?k=hotels_h-secret%2Fcustom1.webp'].roomLabel, 'Ocean Villa');

  // meta/index updated albumCount (125 - 1 hidden + 1 custom = 125) WITHOUT overwriting manual thumbnail!
  const idxDoc = fsStore.getParsed(`portal_vault/${vaultKey}/meta/index`);
  const idxItems = JSON.parse(idxDoc.itemsJson);
  assert.equal(idxItems[0].albumCount, 125);
  assert.equal(idxItems[0].ac, 125);
  assert.equal(idxItems[0].hasAlbum, true);
  assert.equal(idxItems[0].thumbnail, 'https://ctv.timestravel.vn/api/media-img?k=hotels_h-secret%2Fmanual-cover.webp', 'Must NOT overwrite manual cover thumbnail');

  // Stamp bumped
  const stampDoc = fsStore.getParsed('portal_public/stamp');
  assert.ok(stampDoc && stampDoc.publicHash.startsWith('r2-'));
});

// 4. audit_all_hotels_media summary
test('v6.8.44 [4/8]: audit_all_hotels_media summarizes totalHotels, withDriveLinkCount, likelyTruncatedCount, nonR2PendingCount', async () => {
  const migMod = await import(repoFileUrl('functions', 'api', 'media-migrate-r2.js'));
  const edgeAuth = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));
  edgeAuth.clearEdgeAuthCachesForTest();

  const rsa = makeRsaFixture('kid-v6844-audit');
  const vaultKey = 'vk-audit-6844';
  const makeDriveArr = (n, onR2 = true) => Array.from({ length: n }, (_, i) => ({
    id: `1Img${String(i).padStart(12, '0')}`,
    group: 'Room',
    url: onR2
      ? `https://ctv.timestravel.vn/api/media-img?k=drive%2F1Img${String(i).padStart(12, '0')}.webp`
      : `https://lh3.googleusercontent.com/d/1Img${String(i).padStart(12, '0')}=w1200`
  }));

  const fsStore = createMockFirestore(edgeAuth, {
    'portal_media/h-trunc': {
      hotelId: 'h-trunc',
      sourceUrl: 'https://drive.google.com/drive/folders/1TruncFolder123456',
      drivePhotos: makeDriveArr(35, true),
      trackedFolderIds: ['1TruncFolder123456'],
      mediaStatus: 'READY'
    },
    'portal_media/h-full': {
      hotelId: 'h-full',
      sourceUrl: 'https://drive.google.com/drive/folders/1FullFolder1234567',
      drivePhotos: makeDriveArr(120, true),
      folderSummary: [{ name: 'Room', path: 'Room', count: 80 }, { name: 'Pool', path: 'Pool', count: 40 }],
      mediaStatus: 'READY'
    },
    'portal_media/h-nonr2': {
      hotelId: 'h-nonr2',
      sourceUrl: 'https://drive.google.com/drive/folders/1NonR2Folder123456',
      drivePhotos: makeDriveArr(2, false),
      mediaStatus: 'READY'
    },
    [`portal_vault/${vaultKey}/meta/index`]: {
      itemsJson: JSON.stringify([
        { id: 'h-trunc', hotelName: 'Resort Truncated 35' },
        { id: 'h-full', hotelName: 'Resort Full 120' },
        { id: 'h-nonr2', hotelName: 'Resort Non R2' },
        { id: 'h-nolink', hotelName: 'Resort No Link' }
      ])
    }
  });

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem,
    CTV_VAULT_KEY: vaultKey,
    TT_BRIDGE_HMAC_SECRET: 'bridge-secret-v6844'
  };

  const fetcher = async (url, init) => {
    const s = String(url);
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-audit-tok' }), { status: 200 });
    }
    if (s.includes('firestore.googleapis.com')) {
      return fsStore.handle(url, init);
    }
    return new Response('{}', { status: 404 });
  };

  const res = await migMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/media-migrate-r2', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-TT-Bridge-Secret': 'bridge-secret-v6844' },
      body: JSON.stringify({ action: 'audit_all_hotels_media' })
    }),
    env,
    fetcher
  });
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.ok, true);
  assert.equal(j.totalHotels, 4);
  assert.equal(j.withDriveLinkCount, 3);
  assert.equal(j.likelyTruncatedCount, 2, 'h-trunc (35) and h-nonr2 (2) must be flagged as likelyTruncated');
  assert.equal(j.nonR2PendingCount, 1);

  const truncRow = j.hotels.find(h => h.hotelId === 'h-trunc');
  assert.equal(truncRow.needsDeepSync, true);
  const fullRow = j.hotels.find(h => h.hotelId === 'h-full');
  assert.equal(fullRow.needsDeepSync, false);
  assert.equal(fullRow.r2Count, 120);
  assert.equal(fullRow.folderCount, 2);
});

// 5. hotel-media.js saves 150+ photos + folderName/folderPath while keeping portal_public/design slim < 460 B
test('v6.8.44 [5/8]: hotel-media.js saves 160 orderedUrls + 100 customUploads + folderName/folderPath in photoMeta while design slim < 460 B', async () => {
  const hmMod = await import(repoFileUrl('functions', 'api', 'hotel-media.js'));
  const edgeAuth = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));
  edgeAuth.clearEdgeAuthCachesForTest();

  const rsa = makeRsaFixture('kid-v6844-hm');
  const adminTok = await mintAdminToken(rsa);
  const fsStore = createMockFirestore(edgeAuth, {
    'portal_public/design': {
      json: JSON.stringify({ hotelMedia: {}, designRev: 10 })
    }
  });

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem
  };

  const fetcher = async (url, init) => {
    const s = String(url);
    if (s.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [rsa.pubJwk] }), { status: 200 });
    }
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-hm-tok' }), { status: 200 });
    }
    if (s.includes('/ops_account_locks/')) {
      return new Response('{}', { status: 404 });
    }
    if (s.includes('firestore.googleapis.com')) {
      return fsStore.handle(url, init);
    }
    return new Response('{}', { status: 404 });
  };

  const orderedUrls = Array.from({ length: 160 }, (_, i) => `https://ctv.timestravel.vn/api/media-img?k=drive%2F1Photo${String(i + 1).padStart(6, '0')}.webp`);
  const customUploads = Array.from({ length: 100 }, (_, i) => `https://ctv.timestravel.vn/api/media-img?k=hotels_h160%2Fup_${i + 1}.webp`);
  const photoMeta = {};
  for (let i = 0; i < 160; i++) {
    photoMeta[orderedUrls[i]] = {
      roomLabel: `Deluxe Room ${i + 1}`,
      roomLabelVerified: i < 5,
      folderName: i < 80 ? 'Deluxe Ocean' : 'Pool & Beach',
      folderPath: i < 80 ? 'ACCOMMODATION / Deluxe Ocean' : 'FACILITIES / Pool & Beach'
    };
  }

  const res = await hmMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/hotel-media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminTok}` },
      body: JSON.stringify({
        hotelId: 'h-big160',
        orderedUrls,
        customUploads,
        photoMeta,
        coverFit: 'cover',
        coverPosition: '50% 50%'
      })
    }),
    env,
    edgeCache: createMockCache(),
    fetcher
  });

  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.ok, true);

  const savedMedia = fsStore.getParsed('portal_media/h-big160');
  assert.equal(savedMedia.orderedUrls.length, 160, 'Must persist all 160 orderedUrls without 80-cap truncation');
  assert.equal(savedMedia.customUploads.length, 100, 'Must persist 100 customUploads up to 120 cap');
  assert.equal(Object.keys(savedMedia.photoMeta).length, 160);
  assert.equal(savedMedia.photoMeta[orderedUrls[0]].folderName, 'Deluxe Ocean');
  assert.equal(savedMedia.photoMeta[orderedUrls[0]].folderPath, 'ACCOMMODATION / Deluxe Ocean');

  // Verify slim entry in portal_public/design stays strictly < 460 B
  const designDoc = fsStore.getParsed('portal_public/design');
  const designObj = JSON.parse(designDoc.json);
  const slimBytes = Buffer.byteLength(JSON.stringify(designObj.hotelMedia['h-big160']), 'utf8');
  assert.ok(slimBytes < 460, `Slim entry must stay < 460 B (got ${slimBytes} B)`);
});

// 6. BenchmarkHub Folder Filter Pills + 1-click Drive->R2 Sync button (happy-dom)
test('v6.8.44 [6/8]: BenchmarkHub Album renders Folder Filter Pills, filters gallery & triggers chunked Drive->R2 sync button', async () => {
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    const { createBenchmarkHub } = await import(repoFileUrl('src', 'views', 'BenchmarkHub.js'));
    const host = win.document.createElement('section');
    const lb = win.document.createElement('dialog');
    lb.id = 'tt-lightbox';
    const lbBody = win.document.createElement('div');
    lbBody.id = 'tt-lightbox-body';
    lb.appendChild(lbBody);
    win.document.body.append(host, lb);

    const apiCalls = [];
    let syncedMediaReloads = 0;

    globalThis.fetch = async (url, init) => {
      if (String(url).includes('/api/media-migrate-r2')) {
        const body = JSON.parse(String(init.body || '{}'));
        apiCalls.push(body);
        if (body.action === 'crawl_drive_folder') {
          const discoveredPhotos = Array.from({ length: 45 }, (_, i) => ({
            id: `1SyncImg${String(i + 1).padStart(6, '0')}`,
            name: `Img_${i + 1}`,
            group: i < 20 ? 'Deluxe Ocean' : 'Infinity Pool',
            folderPath: i < 20 ? 'ACCOMMODATION / Deluxe Ocean' : 'Infinity Pool',
            url: `https://lh3.googleusercontent.com/d/1SyncImg${String(i + 1).padStart(6, '0')}=w1400`
          }));
          return new Response(JSON.stringify({
            ok: true,
            mediaStatus: 'READY',
            totalFolders: 3,
            totalPhotos: 45,
            trackedFolderIds: ['1RootF', '1SubA', '1SubB'],
            discoveredPhotos
          }), { status: 200 });
        }
        if (body.action === 'ingest_hotel_drive') {
          return new Response(JSON.stringify({
            ok: true,
            migratedCount: body.drivePhotos.length,
            reusedR2Count: 0,
            failedIds: [],
            photos: body.drivePhotos
          }), { status: 200 });
        }
      }
      return new Response('{}', { status: 404 });
    };

    const hub = createBenchmarkHub(host, {
      canManagePhotos: () => true,
      getIdToken: async () => 'fake-admin-jwt',
      loadDetail: async (id) => ({
        id,
        hotelName: 'Resort Multi Folder',
        albumUrl: 'https://drive.google.com/drive/folders/1MultiFolder123456',
        programs: []
      }),
      loadMedia: async () => {
        syncedMediaReloads++;
        return {
          sourceUrl: 'https://drive.google.com/drive/folders/1MultiFolder123456',
          drivePhotos: [
            { id: 'p1', name: 'Lobby 1', group: 'Lobby', url: 'https://ctv.timestravel.vn/api/media-img?k=drive%2Fp1.webp' },
            { id: 'p2', name: 'Deluxe 1', group: 'Deluxe Ocean', url: 'https://ctv.timestravel.vn/api/media-img?k=drive%2Fp2.webp' },
            { id: 'p3', name: 'Deluxe 2', group: 'Deluxe Ocean', url: 'https://ctv.timestravel.vn/api/media-img?k=drive%2Fp3.webp' }
          ]
        };
      }
    });

    hub.setData({
      hotels: [{ id: 'h-mf', hotelName: 'Resort Multi Folder', province: 'Đà Nẵng' }],
      siteContent: { design: { hotelMedia: {} }, deals: [], inventory: [], landtours: [], tickets: [] }
    });
    hub.openHotel('h-mf');
    await new Promise(r => setTimeout(r, 30));

    // Switch to Album tab
    const albumTab = [...host.querySelectorAll('button')].find(b => /Album ảnh/.test(b.textContent));
    assert.ok(albumTab, 'Album tab button must render');
    albumTab.click();
    await new Promise(r => setTimeout(r, 30));

    // Verify Folder Filter Pills rendered (Tất cả + Lobby + Deluxe Ocean)
    const filterBar = host.querySelector('.tt-album-filter-bar');
    assert.ok(filterBar, 'Filter bar must render when groups.size >= 2');
    const pills = [...filterBar.querySelectorAll('.tt-album-pill')];
    assert.equal(pills.length, 3);
    assert.equal(pills[0].textContent, 'Tất cả (3)');
    assert.equal(pills[0].classList.contains('is-active'), true);
    assert.equal(host.querySelectorAll('.tt-album-group').length, 2);

    // Click 'Deluxe Ocean (2)' pill -> filters to 1 group, 2 tiles, updates is-active
    const deluxePill = pills.find(p => p.getAttribute('data-tt-album-folder') === 'Deluxe Ocean');
    assert.ok(deluxePill);
    deluxePill.click();
    assert.equal(deluxePill.classList.contains('is-active'), true);
    assert.equal(pills[0].classList.contains('is-active'), false);
    assert.equal(host.querySelectorAll('.tt-album-group').length, 1);
    assert.equal(host.querySelectorAll('.tt-album-tile').length, 2);

    // Click tile -> opens Lightbox cleanly
    host.querySelector('.tt-album-tile').click();
    assert.equal(lbBody.querySelector('.tt-lb-img').src, 'https://ctv.timestravel.vn/api/media-img?k=drive%2Fp2.webp');

    // Click 1-click "Đồng bộ đủ ảnh Drive → R2" button
    const syncBtn = host.querySelector('[data-tt-album-r2-sync-btn="1"]');
    assert.ok(syncBtn, '1-click Drive->R2 sync button must render for canManagePhotos');
    assert.equal(syncBtn.textContent, 'Đồng bộ đủ ảnh Drive → R2');

    const reloadsBefore = syncedMediaReloads;
    await syncBtn.click();
    await new Promise(r => setTimeout(r, 40));

    assert.equal(apiCalls[0].action, 'crawl_drive_folder');
    // 45 photos / 20 per chunk = 3 chunks (replace, append, append with isFinalChunk)
    const ingestCalls = apiCalls.filter(c => c.action === 'ingest_hotel_drive');
    assert.equal(ingestCalls.length, 3);
    assert.equal(ingestCalls[0].mode, 'replace');
    assert.equal(ingestCalls[0].isFinalChunk, false);
    assert.equal(ingestCalls[1].mode, 'append');
    assert.equal(ingestCalls[2].mode, 'append');
    assert.equal(ingestCalls[2].isFinalChunk, true);
    assert.equal(ingestCalls[2].persistToFirestore, true);
    assert.ok(syncedMediaReloads > reloadsBefore, 'Must reload hotel media after sync completes');

    const statusEl = host.querySelector('[data-tt-album-r2-status="1"]');
    assert.match(statusEl.textContent, /Quét thấy 3 thư mục · 45 ảnh -> Đã đẩy R2 45\/45/);
  });
});

// 7. DesignStudio Tab 3 Bulk 332-Hotel Deep Sync button
test('v6.8.44 [7/8]: DesignStudio Tab 3 renders [data-tt-r2-deep-sync-btn] alongside existing buttons and executes deep sync loop', async () => {
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    const { renderDesignStudio } = await import(repoFileUrl('src', 'views', 'DesignStudio.js'));
    const host = win.document.createElement('section');
    win.document.body.appendChild(host);

    const calls = [];
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('/api/media-migrate-r2')) {
        const body = JSON.parse(String(init.body || '{}'));
        calls.push(body);
        if (body.action === 'audit_all_hotels_media') {
          return new Response(JSON.stringify({
            ok: true,
            totalHotels: 2,
            withDriveLinkCount: 2,
            likelyTruncatedCount: 1,
            hotels: [
              { hotelId: 'h1', hotelName: 'Resort 1', sourceUrl: 'https://drive.google.com/drive/folders/1F111111111111', hasDriveLink: true },
              { hotelId: 'h2', hotelName: 'Resort 2', sourceUrl: 'https://drive.google.com/drive/folders/1F222222222222', hasDriveLink: true }
            ]
          }), { status: 200 });
        }
        if (body.action === 'crawl_drive_folder') {
          const count = body.hotelId === 'h1' ? 25 : 10;
          return new Response(JSON.stringify({
            ok: true,
            mediaStatus: 'READY',
            totalFolders: 4,
            totalPhotos: count,
            trackedFolderIds: ['f1', 'f2', 'f3', 'f4'],
            discoveredPhotos: Array.from({ length: count }, (_, i) => ({
              id: `1Ds_${body.hotelId}_${String(i).padStart(6, '0')}`,
              group: 'Room'
            }))
          }), { status: 200 });
        }
        if (body.action === 'ingest_hotel_drive') {
          return new Response(JSON.stringify({
            ok: true,
            migratedCount: body.drivePhotos.length,
            reusedR2Count: 0,
            failedIds: []
          }), { status: 200 });
        }
        if (body.action === 'finalize_indexes') {
          return new Response(JSON.stringify({ ok: true, hasMore: false }), { status: 200 });
        }
      }
      return new Response('{}', { status: 404 });
    };

    renderDesignStudio(host, {
      isSuperAdmin: true,
      initialTab: 'hotels',
      getAdminToken: async () => 'fake-admin-tok',
      hotels: [{ id: 'h1', hotelName: 'Resort 1' }],
      siteContent: { design: { hotelMedia: {} }, deals: [], inventory: [], landtours: [], tickets: [] },
      onSave: async () => ({ ok: true })
    });

    const box = host.querySelector('[data-tt-r2-migration-box="1"]');
    assert.ok(box, 'R2 migration box must exist');
    assert.ok(box.querySelector('[data-tt-r2-scan-btn="1"]'), 'Existing scan button preserved');
    assert.ok(box.querySelector('[data-tt-r2-migrate-btn="1"]'), 'Existing migrate button preserved');

    const deepBtn = box.querySelector('[data-tt-r2-deep-sync-btn="1"]');
    assert.ok(deepBtn, 'New deep sync button must exist');
    assert.equal(deepBtn.textContent, 'Quét sâu 332 KS (đủ thư mục Drive) → R2');

    await deepBtn.click();
    await new Promise(r => setTimeout(r, 40));

    assert.equal(calls[0].action, 'audit_all_hotels_media');
    assert.equal(calls.filter(c => c.action === 'crawl_drive_folder').length, 2);
    // h1 (25 -> 2 chunks) + h2 (10 -> 1 chunk) = 3 ingest calls
    assert.equal(calls.filter(c => c.action === 'ingest_hotel_drive').length, 3);
    assert.equal(calls[calls.length - 1].action, 'finalize_indexes');

    const status = box.querySelector('[data-tt-r2-migrate-status="1"]');
    assert.match(status.textContent, /KS 2\/2 · Đã đẩy 35 ảnh từ 8 thư mục lên R2/);
  });
});

// 8. GAS standalone script + MergedCode.gs invariants, vm.Script execution, Rule #8 triggers & Zero Emoji
test('v6.8.44 [8/8]: GAS scripts pass vm.Script, fixed Rule #8 trigger names, nextPageToken pagination, 25-chunk push & Zero Emoji', () => {
  const gasPath = resolveRepo('scripts', 'gas_hotel_drive_r2_sync.gs');
  const gasSrc = fs.readFileSync(gasPath, 'utf8');

  // 1. Valid JS syntax via vm.Script
  const script = new vm.Script(gasSrc, { filename: 'gas_hotel_drive_r2_sync.gs' });
  const sandbox = {
    Logger: { log() {} },
    Utilities: { sleep() {} },
    Date,
    Math,
    JSON,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    encodeURIComponent
  };
  vm.createContext(sandbox);
  script.runInContext(sandbox);

  // 2. Fixed Rule #8 trigger handlers (and NO versioned duplicate handler names)
  assert.equal(typeof sandbox.timesHotelDriveR2OnEdit_, 'function');
  assert.equal(typeof sandbox.timesHotelDriveR2OnChange_, 'function');
  assert.equal(typeof sandbox.timesHotelDriveR2DailySync_, 'function');
  assert.doesNotMatch(gasSrc, /timesHotelDriveR2(?:OnEdit|OnChange|DailySync)_?v\d+/i, 'Must NEVER create versioned duplicate trigger handlers');

  // 2b. Strict Lock Isolation: NEVER call LockService.getScriptLock() (zero contention with Ma.gs onSync/onChange)
  const gasCodeOnly = gasSrc.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
  assert.doesNotMatch(gasCodeOnly, /getScriptLock\s*\(/, 'HotelDriveR2Sync must NEVER call LockService.getScriptLock()');
  let docLockCount = 0;
  const mockCacheMap = new Map();
  sandbox.CacheService = {
    getScriptCache: () => ({
      get: (k) => (mockCacheMap.has(k) ? mockCacheMap.get(k) : null),
      put: (k, v) => { mockCacheMap.set(k, String(v)); },
      remove: (k) => { mockCacheMap.delete(k); }
    })
  };
  sandbox.LockService = {
    getScriptLock: () => { throw new Error('FORBIDDEN_SCRIPT_LOCK_CALL'); },
    getDocumentLock: () => ({
      tryLock: () => { docLockCount++; return true; },
      releaseLock: () => {}
    })
  };

  // Non-Drive cell edit must exit immediately WITHOUT touching any lock
  const skipEditRes = sandbox.timesHotelDriveR2OnEdit_({
    value: '1.500.000',
    range: {
      getNumRows: () => 1,
      getNumColumns: () => 1,
      getDisplayValue: () => '1.500.000',
      getSheet: () => ({ getName: () => 'SP_SILK PATH' }),
      getRow: () => 12
    }
  });
  assert.equal(skipEditRes.skipped, true);
  assert.equal(skipEditRes.reason, 'NO_DRIVE_LINK_IN_EDITED_CELL');
  assert.equal(docLockCount, 0, 'Non-Drive edit must acquire ZERO locks');

  // FORMAT changeType must exit immediately WITHOUT touching any lock
  const skipFormatRes = sandbox.timesHotelDriveR2OnChange_({ changeType: 'FORMAT' });
  assert.equal(skipFormatRes.skipped, true);
  assert.equal(skipFormatRes.reason, 'IGNORED_CHANGE_TYPE_FORMAT');
  assert.equal(docLockCount, 0, 'FORMAT change must acquire ZERO locks');

  // Isolated CacheService mutex enforces single-runner exclusivity cleanly without ScriptLock
  const tok1 = sandbox.ttDriveR2AcquireIsolatedMutex_('unit1');
  assert.ok(tok1, 'First isolated mutex acquire must succeed');
  const tok2 = sandbox.ttDriveR2AcquireIsolatedMutex_('unit2');
  assert.equal(tok2, '', 'Second concurrent isolated mutex acquire must be blocked');
  sandbox.ttDriveR2ReleaseIsolatedMutex_(tok1);
  const tok3 = sandbox.ttDriveR2AcquireIsolatedMutex_('unit3');
  assert.ok(tok3, 'Mutex acquire after release must succeed');
  sandbox.ttDriveR2ReleaseIsolatedMutex_(tok3);

  // 3. Test recursive scanDriveFolderRecursive_ with nextPageToken pagination & 130 photos
  const page1 = Array.from({ length: 80 }, (_, i) => ({
    id: `1GasP1_${String(i + 1).padStart(6, '0')}`,
    name: `Room_${i + 1}.jpg`,
    mimeType: 'image/jpeg'
  }));
  const page2 = Array.from({ length: 50 }, (_, i) => ({
    id: `1GasP2_${String(i + 1).padStart(6, '0')}`,
    name: `Room_Extra_${i + 1}.jpg`,
    mimeType: 'image/jpeg'
  }));

  const scanRes = sandbox.scanDriveFolderRecursive_('1GasRoot12345678', {
    fetchFn: (url) => {
      if (url.includes('/files/1GasRoot12345678?')) {
        return { code: 200, text: JSON.stringify({ id: '1GasRoot12345678', mimeType: 'application/vnd.google-apps.folder' }) };
      }
      if (url.includes('1GasRoot12345678')) {
        return {
          code: 200,
          text: JSON.stringify({
            files: [{ id: '1GasSubRoom12345', name: 'Deluxe Room', mimeType: 'application/vnd.google-apps.folder' }]
          })
        };
      }
      if (url.includes('1GasSubRoom12345')) {
        if (!url.includes('pageToken=')) {
          return { code: 200, text: JSON.stringify({ files: page1, nextPageToken: 'GAS_NEXT_2' }) };
        }
        return { code: 200, text: JSON.stringify({ files: page2 }) };
      }
      return { code: 404, text: '{}' };
    }
  });
  assert.equal(scanRes.mediaStatus, 'READY');
  assert.equal(scanRes.drivePhotos.length, 130);
  assert.equal(scanRes.drivePhotos[129].group, 'Deluxe Room');
  assert.equal(scanRes.drivePhotos[129].folderPath, 'Deluxe Room');

  // 4. Test chunked pushHotelPhotosToR2Chunked_ (130 / 25 = 6 chunks)
  const sentPayloads = [];
  const pushRes = sandbox.pushHotelPhotosToR2Chunked_(
    'h-gas-130',
    'https://drive.google.com/drive/folders/1GasRoot12345678',
    scanRes.drivePhotos,
    scanRes.trackedFolderIds,
    {
      config: { secret: 'sec-123', baseUrl: 'https://ctv.timestravel.vn' },
      postFn: (url, payload, secret) => {
        assert.equal(url, 'https://ctv.timestravel.vn/api/media-migrate-r2');
        assert.equal(secret, 'sec-123');
        sentPayloads.push(payload);
        return { code: 200, json: { ok: true, migratedCount: payload.drivePhotos.length, reusedR2Count: 0, photos: payload.drivePhotos } };
      }
    }
  );
  assert.equal(pushRes.ok, true);
  assert.equal(pushRes.chunksSent, 6);
  assert.equal(sentPayloads[0].mode, 'replace');
  assert.equal(sentPayloads[0].isFinalChunk, false);
  assert.equal(sentPayloads[5].mode, 'append');
  assert.equal(sentPayloads[5].isFinalChunk, true);

  // 5. Check MergedCode.gs upgrades if present in _work
  const mergedPath = resolveWork('RC6', 'SOURCE-PRIVATE', 'gas', 'MergedCode.gs');
  if (fs.existsSync(mergedPath)) {
    const mergedSrc = fs.readFileSync(mergedPath, 'utf8');
    assert.match(mergedSrc, /maxDepth\)\s*\|\|\s*6/);
    assert.match(mergedSrc, /maxFolders\)\s*\|\|\s*120/);
    assert.match(mergedSrc, /maxPhotos\)\s*\|\|\s*350/);
    assert.match(mergedSrc, /pushHotelDrivePhotosToR2_/);
    assert.match(mergedSrc, /nextPageToken/);
  }

  // 6. Strict Zero-Emoji across all modified & newly created files
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  const checkedFiles = [
    resolveRepo('scripts', 'gas_hotel_drive_r2_sync.gs'),
    resolveRepo('functions', 'api', 'hotel-media.js'),
    resolveRepo('functions', 'api', 'media-migrate-r2.js'),
    resolveRepo('src', 'views', 'BenchmarkHub.js'),
    resolveRepo('src', 'views', 'DesignStudio.js')
  ];
  for (const f of checkedFiles) {
    assert.equal(emojiRe.test(fs.readFileSync(f, 'utf8')), false, `Disallowed emoji found in ${f}`);
  }
});
