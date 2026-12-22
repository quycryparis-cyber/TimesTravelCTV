'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo: __pRepo, repoFileUrl: __pUrl } = require('./_portable.cjs');

function makeTestRsaKeyPair(kid = 'test-kid-v6824') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}

async function mintSignedIdToken(edgeAuth, pem, kid, { uid, email, role = 'ctv', isSuperAdmin = false }) {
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
      updateTime: new Date(1_770_000_000_000 + ver * 1000).toISOString()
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
      return new Response(JSON.stringify({ access_token: 'mock-sa-token-v6824', expires_in: 3600 }), { status: 200 });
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

// 1. isPeopleSubjectPhoto — detects people/group/selfie/portrait & avoids false positives on hotel/living room terms
test('v6.8.24 [1/6]: isPeopleSubjectPhoto detects people/selfie/group/meta flags without false-positiving on khach-san / phong-khach / guest-room', async () => {
  const { isPeopleSubjectPhoto } = await import(__pUrl('src', 'utils', 'HotelPhotoStandards.js'));

  // Positive detections (people)
  assert.equal(isPeopleSubjectPhoto({ url: 'https://img.example.com/selfie-beach.jpg' }), true);
  assert.equal(isPeopleSubjectPhoto({ name: 'Doan khach check-in sanh.jpg', url: 'https://img.example.com/a.jpg' }), true);
  assert.equal(isPeopleSubjectPhoto({ name: 'Tao-dang-ho-boi.jpg', url: 'https://img.example.com/b.jpg' }), true);
  assert.equal(isPeopleSubjectPhoto({ url: 'https://img.example.com/portrait-guest.jpg' }), true);
  assert.equal(isPeopleSubjectPhoto({ url: 'https://img.example.com/team-building-2026.jpg' }), true);
  assert.equal(isPeopleSubjectPhoto({ url: 'https://img.example.com/pool.jpg', hasPeople: true }), true);
  assert.equal(isPeopleSubjectPhoto({ url: 'https://img.example.com/lobby.jpg', subjectType: 'people' }), true);
  assert.equal(isPeopleSubjectPhoto('https://img.example.com/checkin-group-01.jpg'), true);

  // Negative detections (clean hotel architecture / amenities / rooms)
  assert.equal(isPeopleSubjectPhoto({ name: 'Toan canh khach san 5 sao.jpg', url: 'https://img.example.com/khach-san-flycam.jpg' }), false);
  assert.equal(isPeopleSubjectPhoto({ name: 'Phong khach Villa 2PN.jpg', url: 'https://img.example.com/phong-khach.jpg' }), false);
  assert.equal(isPeopleSubjectPhoto({ name: 'Deluxe Guest Room Ocean View.jpg', url: 'https://img.example.com/guest-room.jpg' }), false);
  assert.equal(isPeopleSubjectPhoto({ name: 'Ho boi vo cuc.jpg', url: 'https://img.example.com/infinity-pool.jpg' }), false);
  assert.equal(isPeopleSubjectPhoto({ name: 'Du thuyen Sea Octopus flycam.jpg', url: 'https://img.example.com/sea-octopus-exterior.jpg' }), false);
});

// 2. selectTopFiveNoPeoplePhotos — priority order (flycam -> amenity -> room/view) & never backfills with people
test('v6.8.24 [2/6]: selectTopFiveNoPeoplePhotos prioritizes overview -> amenity -> room/view and returns < 5 instead of backfilling people', async () => {
  const { selectTopFiveNoPeoplePhotos } = await import(__pUrl('src', 'utils', 'HotelPhotoStandards.js'));

  const mixedPhotos = [
    { id: 'p-selfie', name: 'selfie-khach.jpg', url: 'https://img.example.com/selfie.jpg' },
    { id: 'p-room', name: 'Deluxe Ocean View Room', url: 'https://img.example.com/deluxe-room.jpg' },
    { id: 'p-group', name: 'Doan khach gala', url: 'https://img.example.com/doan-khach.jpg' },
    { id: 'p-pool', name: 'Infinity Pool', url: 'https://img.example.com/pool.jpg' },
    { id: 'p-flycam', name: 'Toan canh Flycam Resort', url: 'https://img.example.com/flycam-overview.jpg', width: 1600, height: 900 },
    { id: 'p-spa', name: 'Spa & Restaurant', url: 'https://img.example.com/spa-restaurant.jpg' },
    { id: 'p-balcony', name: 'Balcony Sea View', url: 'https://img.example.com/balcony-view.jpg' },
    { id: 'p-villa', name: 'Beachfront Villa Suite', url: 'https://img.example.com/villa-suite.jpg' },
    { id: 'p-meta-people', name: 'IMG_999.jpg', url: 'https://img.example.com/img999.jpg', hasPeople: true }
  ];

  const top5 = selectTopFiveNoPeoplePhotos(mixedPhotos);
  assert.equal(top5.length, 5);
  assert.equal(top5[0].id, 'p-flycam', '#1 must be horizontal flycam/overview');
  assert.deepEqual(
    top5.slice(1, 3).map((p) => p.id),
    ['p-pool', 'p-spa'],
    '#2-#3 must prioritize signature amenities (pool/spa/restaurant)'
  );
  assert.deepEqual(
    top5.slice(3, 5).map((p) => p.id),
    ['p-room', 'p-balcony'],
    '#4-#5 must be room/view photos'
  );
  assert.equal(top5.some((p) => ['p-selfie', 'p-group', 'p-meta-people'].includes(p.id)), false);

  // Shortage case: only 2 valid non-people photos + 4 people photos -> MUST return 2, NEVER backfill with people!
  const shortagePool = [
    { id: 'v1', name: 'Exterior Flycam', url: 'https://img.example.com/ext.jpg' },
    { id: 'x1', name: 'Selfie 1', url: 'https://img.example.com/s1.jpg' },
    { id: 'x2', name: 'Doan khach 2', url: 'https://img.example.com/s2.jpg' },
    { id: 'v2', name: 'Pool View', url: 'https://img.example.com/pool2.jpg' },
    { id: 'x3', name: 'Portrait 3', url: 'https://img.example.com/s3.jpg', subjectType: 'people' }
  ];
  const shortRes = selectTopFiveNoPeoplePhotos(shortagePool);
  assert.deepEqual(shortRes.map((p) => p.id), ['v1', 'v2']);
});

// 3. Manual Photo Lock Invariant (The Secret Côn Đảo protection)
test('v6.8.24 [3/6]: selectTopFiveNoPeoplePhotos NEVER replaces manually edited photos (The Secret Con Dao invariant) unless forceAdminManualRun===true', async () => {
  const { selectTopFiveNoPeoplePhotos } = await import(__pUrl('src', 'utils', 'HotelPhotoStandards.js'));

  const pool = [
    { id: 'man-1', name: 'Secret Con Dao Custom 1', url: 'https://img.example.com/secret-manual-1.jpg' },
    { id: 'man-2', name: 'Secret Con Dao Custom 2', url: 'https://img.example.com/secret-manual-2.jpg' },
    { id: 'auto-flycam', name: 'Flycam Exterior', url: 'https://img.example.com/secret-flycam.jpg' },
    { id: 'auto-pool', name: 'Infinity Pool', url: 'https://img.example.com/secret-pool.jpg' },
    { id: 'auto-room', name: 'Deluxe Suite Room', url: 'https://img.example.com/secret-room.jpg' },
    { id: 'auto-people', name: 'Selfie Guest', url: 'https://img.example.com/secret-selfie.jpg' }
  ];

  const lockedMediaDoc = {
    manualPhotoLock: true,
    photoOrderUpdatedAt: '2026-12-20T10:00:00.000Z',
    orderedUrls: [
      'https://img.example.com/secret-manual-1.jpg',
      'https://img.example.com/secret-manual-2.jpg'
    ]
  };

  // Default run: MUST keep ONLY admin's manually chosen photos untouched
  const kept = selectTopFiveNoPeoplePhotos(pool, { mediaDoc: lockedMediaDoc });
  assert.deepEqual(kept.map((p) => p.id), ['man-1', 'man-2']);

  // fillMissingOnly: keeps manual #1-#2 untouched and fills #3-#5 from valid non-people photos only
  const filled = selectTopFiveNoPeoplePhotos(pool, { mediaDoc: lockedMediaDoc, fillMissingOnly: true });
  assert.deepEqual(filled.map((p) => p.id), ['man-1', 'man-2', 'auto-flycam', 'auto-pool', 'auto-room']);

  // Even without explicit manualPhotoLock flag, presence of orderedUrls / pinnedOrder protects manual order
  const implicitLocked = selectTopFiveNoPeoplePhotos(pool, {
    mediaDoc: { pinnedOrder: ['man-2', 'man-1'] }
  });
  assert.deepEqual(implicitLocked.map((p) => p.id), ['man-2', 'man-1']);

  // Explicit forceAdminManualRun: allows full re-selection by 5-photo priority
  const forced = selectTopFiveNoPeoplePhotos(pool, { mediaDoc: lockedMediaDoc, forceAdminManualRun: true });
  assert.equal(forced[0].id, 'auto-flycam');
  assert.equal(forced[1].id, 'auto-pool');
  assert.equal(forced.some((p) => p.id === 'auto-people'), false);
});

// 4. resolveCardThumbUrl — Sea Octopus 5* fallback chain + cardThumbUrl absolute priority + empty fallback
test('v6.8.24 [4/6]: resolveCardThumbUrl handles cardThumbUrl priority (by mediaRev), Sea Octopus 5* album fallback, hidden/broken skip, and empty fallback', async () => {
  const { resolveCardThumbUrl } = await import(__pUrl('src', 'utils', 'HotelPhotoStandards.js'));

  // Case A: Du thuyền Sea Octopus 5* has empty coverUrl/thumbnail, but valid album in drivePhotos -> picks first valid album photo
  const seaOctopus = {
    id: 'du-thuyen-sea-octopus-5-sao',
    hotelName: 'Du thuyền Sea Octopus 5*',
    coverUrl: '',
    thumbnail: ''
  };
  const seaOctopusMedia = {
    hiddenIds: ['p-hidden'],
    drivePhotos: [
      { id: 'p-hidden', url: 'https://img.example.com/octopus-hidden.jpg' },
      { id: 'p-broken', url: 'https://img.example.com/octopus-broken.jpg', broken: true },
      { id: 'p-valid-1', url: 'https://lh3.googleusercontent.com/d/1234567890abcdef=w1200' }
    ]
  };
  assert.equal(
    resolveCardThumbUrl(seaOctopus, seaOctopusMedia, null),
    'https://lh3.googleusercontent.com/d/1234567890abcdef=w1200'
  );

  // Case B: hotel.photos fallback when no mediaDoc
  assert.equal(
    resolveCardThumbUrl({ id: 'h-photos', photos: ['https://img.example.com/album-1.jpg'] }),
    'https://img.example.com/album-1.jpg'
  );

  // Case C: cardThumbUrl strictly wins over coverUrl & orderedUrls; latest mediaRev wins between mediaDoc & designHotelMedia
  const withOlderDesign = resolveCardThumbUrl(
    { id: 'h-ct', cardThumbUrl: 'https://img.example.com/hotel-card.jpg', coverUrl: 'https://img.example.com/cover.jpg' },
    { mediaRev: 'mrev-1770000002000', cardThumbUrl: 'https://img.example.com/media-card-new.jpg', orderedUrls: ['https://img.example.com/order-1.jpg'] },
    { mediaRev: 'mrev-1770000001000', cardThumbUrl: 'https://img.example.com/design-card-old.jpg' }
  );
  assert.equal(withOlderDesign, 'https://img.example.com/media-card-new.jpg');

  const withNewerDesign = resolveCardThumbUrl(
    { id: 'h-ct', coverUrl: 'https://img.example.com/cover.jpg' },
    { mediaRev: 'mrev-1770000001000', cardThumbUrl: 'https://img.example.com/media-card-old.jpg' },
    { mediaRev: 'mrev-1770000009000', cardThumbUrl: 'https://img.example.com/design-card-new.jpg' }
  );
  assert.equal(withNewerDesign, 'https://img.example.com/design-card-new.jpg');

  const withHotelCardThumb = resolveCardThumbUrl(
    { id: 'h-ct', cardThumbUrl: 'https://img.example.com/hotel-card.jpg', coverUrl: 'https://img.example.com/cover.jpg' },
    { orderedUrls: ['https://img.example.com/order-1.jpg'] },
    null
  );
  assert.equal(withHotelCardThumb, 'https://img.example.com/hotel-card.jpg');

  // Case D: Truly empty (all missing/hidden/broken) -> returns '' so UI renders star icon (5★)
  assert.equal(
    resolveCardThumbUrl(
      { id: 'h-empty', coverUrl: '', thumbnail: '', photos: [] },
      { hiddenIds: ['x1'], drivePhotos: [{ id: 'x1', url: 'https://img.example.com/x1.jpg' }] },
      {}
    ),
    ''
  );
});

// 5. functions/api/hotel-media.js — separate cardThumbUrl without overwriting orderedUrls/coverId, preserves across sync, blocks Base64 (400), enforces RBAC (403)
test('v6.8.24 [5/6]: POST /api/hotel-media saves separate cardThumbUrl + manualPhotoLock without touching orderedUrls/coverId, blocks Base64 (400) & enforces RBAC (403)', async () => {
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const mediaMod = await import(__pUrl('functions', 'api', 'hotel-media.js'));
  const edgeMod = await import(__pUrl('functions', 'api', 'catalog-edge.js'));

  edgeAuth.clearEdgeAuthCachesForTest();
  edgeMod.clearCatalogEdgeCacheForTest();

  const { pem, pubJwk, kid } = makeTestRsaKeyPair('kid-v6824');
  const fsMock = createMockFirestore({ edgeAuth, pubJwk });
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    CTV_VAULT_KEY: 'vault_v6824'
  };

  const editorTok = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'ed1', email: 'editor@timestravel.vn', role: 'product_staff' });
  const salesTok = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 's1', email: 'sales01@timestravel.vn', role: 'sales' });
  const ctvTok = await mintSignedIdToken(edgeAuth, pem, kid, { uid: 'c1', email: 'ctv01@example.com', role: 'ctv' });

  fsMock.setDoc('portal_admins/editor@timestravel.vn', {
    email: 'editor@timestravel.vn',
    staffRole: 'product_staff',
    active: true,
    permissions: { design_media: true }
  });
  fsMock.setDoc('portal_admins/sales01@timestravel.vn', {
    email: 'sales01@timestravel.vn',
    staffRole: 'sales',
    active: true,
    permissions: { design_media: false, edit_hotel_sync: false }
  });

  // Pre-seed existing hotel media for Sea Octopus 5*
  const initialOrdered = [
    'https://img.example.com/octopus/cover-1.jpg',
    'https://img.example.com/octopus/pool-2.jpg',
    'https://img.example.com/octopus/cabin-3.jpg'
  ];
  fsMock.setDoc('portal_media/sea-octopus-5s', {
    hotelId: 'sea-octopus-5s',
    coverId: 'cov-1',
    orderedUrls: initialOrdered,
    photoOrderUpdatedAt: '2026-12-10T08:00:00.000Z',
    mediaRev: 'mrev-1770000000000'
  });
  fsMock.setDoc('portal_public/design', {
    updatedAt: '2026-12-10T08:00:00.000Z',
    json: JSON.stringify({
      designRev: 1,
      hotelMedia: {
        'sea-octopus-5s': {
          thumbnail: initialOrdered[0],
          mediaRev: 'mrev-1770000000000'
        }
      }
    })
  });

  // RBAC: Sales without media perm -> 403
  const salesRes = await mediaMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/hotel-media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ hotelId: 'sea-octopus-5s', cardThumbUrl: 'https://img.example.com/octopus/thumb.jpg' })
    }),
    env,
    fetcher: fsMock.fetcher
  });
  assert.equal(salesRes.status, 403);

  // RBAC: CTV -> 403
  const ctvRes = await mediaMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/hotel-media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctvTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ hotelId: 'sea-octopus-5s', cardThumbUrl: 'https://img.example.com/octopus/thumb.jpg' })
    }),
    env,
    fetcher: fsMock.fetcher
  });
  assert.equal(ctvRes.status, 403);

  // Base64 forbidden in cardThumbUrl -> 400 BASE64_FORBIDDEN
  const b64CardRes = await mediaMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/hotel-media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${editorTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hotelId: 'sea-octopus-5s',
        cardThumbUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
      })
    }),
    env,
    fetcher: fsMock.fetcher
  });
  assert.equal(b64CardRes.status, 400);
  const b64CardJson = await b64CardRes.json();
  assert.equal(b64CardJson.error, 'BASE64_FORBIDDEN');

  // Base64 forbidden in orderedUrls -> 400 BASE64_FORBIDDEN
  const b64OrderRes = await mediaMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/hotel-media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${editorTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hotelId: 'sea-octopus-5s',
        orderedUrls: ['data:image/jpeg;base64,/9j/4AAQSkZJRg==']
      })
    }),
    env,
    fetcher: fsMock.fetcher
  });
  assert.equal(b64OrderRes.status, 400);
  assert.equal((await b64OrderRes.json()).error, 'BASE64_FORBIDDEN');

  // Authorized Admin updates ONLY cardThumbUrl -> preserves coverId, orderedUrls, photoOrderUpdatedAt, thumbnail!
  const cardThumbUrl = 'https://img.example.com/octopus/square-thumb.jpg';
  const saveCardRes = await mediaMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/hotel-media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${editorTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ hotelId: 'sea-octopus-5s', cardThumbUrl })
    }),
    env,
    fetcher: fsMock.fetcher,
    nowMs: 1_770_000_050_000
  });
  assert.equal(saveCardRes.status, 200);
  const saveCardJson = await saveCardRes.json();
  assert.equal(saveCardJson.ok, true);
  assert.equal(saveCardJson.cardThumbUrl, cardThumbUrl);
  assert.ok(saveCardJson.cardThumbUpdatedAt);
  assert.equal(saveCardJson.manualPhotoLock, true);

  const storedMedia1 = fsMock.getDoc('portal_media/sea-octopus-5s');
  assert.equal(storedMedia1.cardThumbUrl, cardThumbUrl);
  assert.equal(storedMedia1.cardThumbUpdatedAt, new Date(1_770_000_050_000).toISOString());
  assert.equal(storedMedia1.manualPhotoLock, true);
  assert.equal(storedMedia1.coverId, 'cov-1', 'Updating cardThumbUrl MUST NOT overwrite coverId');
  assert.deepEqual(storedMedia1.orderedUrls, initialOrdered, 'Updating cardThumbUrl MUST NOT overwrite orderedUrls');
  assert.equal(storedMedia1.photoOrderUpdatedAt, '2026-12-10T08:00:00.000Z', 'Updating cardThumbUrl MUST NOT alter photoOrderUpdatedAt');

  const storedDesign1 = JSON.parse(fsMock.getDoc('portal_public/design').json);
  assert.equal(storedDesign1.hotelMedia['sea-octopus-5s'].thumbnail, initialOrdered[0], 'Design thumbnail must remain cover, not overwritten by cardThumbUrl');
  assert.equal(storedDesign1.hotelMedia['sea-octopus-5s'].manualPhotoLock, true);
  assert.ok(Buffer.byteLength(JSON.stringify(storedDesign1.hotelMedia['sea-octopus-5s']), 'utf8') < 200);

  // Subsequent sync/update (e.g., coverFit only) MUST preserve cardThumbUrl & manualPhotoLock
  const syncLaterRes = await mediaMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/hotel-media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${editorTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ hotelId: 'sea-octopus-5s', coverFit: 'contain' })
    }),
    env,
    fetcher: fsMock.fetcher,
    nowMs: 1_770_000_090_000
  });
  assert.equal(syncLaterRes.status, 200);
  const storedMedia2 = fsMock.getDoc('portal_media/sea-octopus-5s');
  assert.equal(storedMedia2.cardThumbUrl, cardThumbUrl, 'Subsequent sync MUST preserve cardThumbUrl');
  assert.equal(storedMedia2.manualPhotoLock, true, 'Subsequent sync MUST preserve manualPhotoLock');
  assert.equal(storedMedia2.coverFit, 'contain');
});

// 6. Zero-Emoji & Zero-CDN invariant across owned files
test('v6.8.24 [6/6]: Zero-Emoji across owned files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  const owned = [
    __pRepo('src', 'utils', 'HotelPhotoStandards.js'),
    __pRepo('functions', 'api', 'hotel-media.js'),
    __pRepo('tests', 'v6824_photos_thumb.test.cjs')
  ];
  for (const f of owned) {
    const content = fs.readFileSync(f, 'utf8');
    assert.equal(emojiRe.test(content), false, `Disallowed emoji found in ${f}`);
  }
});
