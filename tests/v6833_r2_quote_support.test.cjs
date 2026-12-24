'use strict';

/**
 * v6.8.33 Wave 1 (w1-quote-link-hub) — Thẻ 20 Batch 1 (#4 Combo, #7, #8 Media, #10, #15 link, #16 UI)
 * Covers:
 * 1. POST /api/media-upload: strict RS256 Bearer x -> 401, CTV/Sales -> 403, X-TT-Pilot-Persona -> 403, missing SA -> 503,
 *    import_drive_url SSRF block (127.0.0.1 / 169.254.169.254) + Google Drive 302 -> *.googleusercontent.com allowed,
 *    delete_r2 purges caches.default for BOTH canonicalUrl & requestOriginUrl, CORS allows X-TT-Pilot-Persona.
 * 2. POST /api/hotel-media: CORS allows X-TT-Pilot-Persona & assertMediaWriteAuthorized blocks Sales/CTV/Persona (403).
 * 3. MediaUploader.js & BenchmarkHub.js: forwards X-TT-Pilot-Persona, localizes SERVICE_UNAVAILABLE (0 raw leak),
 *    stagedUploads never mutates album on mid-batch failure, Retry button recovers with inFlight lock.
 * 4. QuoteShareClient.js & functions/q/[[token]].js & functions/api/quote-share.js:
 *    #tt-quote-share-sheet-backdrop appended to document.body with z-index: 1000010, disables create button when price missing,
 *    410 Gone page clean (0 hotline Times Travel, 0 default CTV phone/Zalo, 0 NET/profit).
 * 5. ComboQuoteView.js: displays sur.galaNotes[] (including FB package note) without adding to grandTotal.
 * 6. SupportIntake.js & AdminDashboard.js: submits via /api/submit-ticket (action: submit_support_intake, TT-XXXXXX),
 *    replaces static CSKH tab with unified Góp ý & hỗ trợ list link and real GMT+7 'Hôm nay' date filter.
 * 7. Zero-Emoji & Zero-CDN hygiene across all owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readSrc = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');

const SAMPLE_PNG_DATAURL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

function makeRsa(kid = 'kid-v6833-w1') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

async function mintJwt(edgeAuth, rsa, { uid = 'u-1', email = 'book.timestravel@gmail.com', role = 'super_admin', isSuperAdmin = false } = {}) {
  const now = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      user_id: uid,
      email,
      role,
      isSuperAdmin,
      iat: now - 5,
      exp: now + 3600
    },
    rsa.pem,
    { kid: rsa.kid }
  );
}

function makeMockR2() {
  const store = new Map();
  return {
    store,
    async put(key, bytes, opts = {}) {
      store.set(key, { bytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), httpMetadata: opts.httpMetadata || {} });
    },
    async delete(key) {
      store.delete(key);
    }
  };
}

function makeDomEnv(url = 'https://ctv.timestravel.vn/') {
  const win = new Window({ url });
  const keys = [
    'window', 'document', 'navigator', 'location', 'localStorage', 'sessionStorage',
    'HTMLElement', 'Node', 'Event', 'CustomEvent', 'File', 'Blob', 'FileReader', 'Image'
  ];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  for (const k of keys) {
    Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
  }
  return {
    win,
    doc: win.document,
    cleanup() {
      for (const [k, desc] of prev.entries()) {
        if (desc) Object.defineProperty(globalThis, k, desc);
        else delete globalThis[k];
      }
      try { win.close(); } catch (_) {}
    }
  };
}

test('v6.8.33 [1/7] #7 & #8: POST /api/media-upload enforces RS256/RBAC/Persona/SA, blocks SSRF, allows Drive 302, purges 2 origins & exposes CORS X-TT-Pilot-Persona', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const uploadMod = await importEsm('functions', 'api', 'media-upload.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const rsa = makeRsa('kid-media-w1');
  const r2 = makeMockR2();
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem,
    MEDIA_DRIVER: 'r2',
    R2_PUBLIC_BASE: 'https://ctv.timestravel.vn/api/media-img',
    TT_MEDIA_R2: r2
  };

  const adminDocs = {
    'sales@timestravel.vn': { active: true, staffRole: 'sales', permissions: { design_media: true } },
    'ctv@example.com': null,
    'prod@timestravel.vn': { active: true, staffRole: 'product_staff', permissions: { design_media: true } }
  };

  const baseFetcher = async (url, init) => {
    const s = String(url);
    if (s.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [rsa.pubJwk] }), { status: 200 });
    }
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-w1' }), { status: 200 });
    }
    if (s.includes('/ops_account_locks/')) {
      return new Response('{}', { status: 404 });
    }
    if (s.includes('/portal_admins/')) {
      const email = decodeURIComponent(s.split('/portal_admins/')[1].split('?')[0]).toLowerCase();
      const rec = adminDocs[email];
      if (!rec) return new Response('{}', { status: 404 });
      const fields = {};
      for (const [k, v] of Object.entries(rec)) fields[k] = edgeAuth.toFirestoreValue(v);
      return new Response(JSON.stringify({ fields }), { status: 200 });
    }
    if (s.startsWith('https://drive.google.com/')) {
      assert.equal(init.redirect, 'manual');
      return new Response(null, { status: 302, headers: { Location: 'https://lh3.googleusercontent.com/d/1AbCdEfGhIjKlMnOp=w1600' } });
    }
    if (s.startsWith('https://lh3.googleusercontent.com/')) {
      assert.equal(init.redirect, 'manual');
      return new Response(new Uint8Array(256).fill(5), { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    }
    return new Response('{}', { status: 404 });
  };

  // CORS preflight allows X-TT-Pilot-Persona
  const optRes = await uploadMod.onRequestOptions({
    request: new Request('https://ctv.timestravel.vn/api/media-upload', {
      method: 'OPTIONS',
      headers: { Origin: 'https://ctv.timestravel.vn' }
    }),
    env
  });
  assert.equal(optRes.status, 204);
  assert.match(optRes.headers.get('Access-Control-Allow-Headers') || '', /X-TT-Pilot-Persona/);

  // 1. Forged Bearer x -> 401
  const r401 = await uploadMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/media-upload', {
      method: 'POST',
      headers: { Authorization: 'Bearer x', 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl: SAMPLE_PNG_DATAURL })
    }),
    env,
    fetcher: baseFetcher
  });
  assert.equal(r401.status, 401);

  // 2. CTV & Sales -> 403
  const ctvTok = await mintJwt(edgeAuth, rsa, { uid: 'u-ctv', email: 'ctv@example.com', role: 'ctv' });
  const salesTok = await mintJwt(edgeAuth, rsa, { uid: 'u-sales', email: 'sales@timestravel.vn', role: 'sales' });
  for (const tok of [ctvTok, salesTok]) {
    const r403 = await uploadMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/media-upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl: SAMPLE_PNG_DATAURL })
      }),
      env,
      fetcher: baseFetcher
    });
    assert.equal(r403.status, 403);
  }

  // 3. SuperAdmin with X-TT-Pilot-Persona: ctv or sales -> 403
  const saTok = await mintJwt(edgeAuth, rsa, { uid: 'u-sa', email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  for (const p of ['ctv', 'sales']) {
    const rPers = await uploadMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/media-upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${saTok}`, 'X-TT-Pilot-Persona': p, 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataUrl: SAMPLE_PNG_DATAURL })
      }),
      env,
      fetcher: baseFetcher
    });
    assert.equal(rPers.status, 403);
  }

  // 4. Missing Service Account -> 503
  const r503 = await uploadMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/media-upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl: SAMPLE_PNG_DATAURL })
    }),
    env: { FIREBASE_PROJECT_ID: 'timestravelctv', MEDIA_DRIVER: 'r2', TT_MEDIA_R2: r2 },
    fetcher: baseFetcher
  });
  assert.equal(r503.status, 503);

  // 5. import_drive_url blocks SSRF (127.0.0.1, 169.254.169.254) -> 400 SSRF_URL_BLOCKED
  for (const badUrl of ['http://127.0.0.1/a.jpg', 'https://127.0.0.1/a.jpg', 'https://169.254.169.254/latest/meta-data/']) {
    const rSsrf = await uploadMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/media-upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${saTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'import_drive_url', sourceUrl: badUrl })
      }),
      env,
      fetcher: baseFetcher
    });
    assert.equal(rSsrf.status, 400, `Expected 400 SSRF block for ${badUrl}`);
    assert.equal((await rSsrf.json()).error, 'SSRF_URL_BLOCKED');
  }

  // 6. import_drive_url allows Google Drive 302 -> *.googleusercontent.com
  const drive302Res = await uploadMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/media-upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'import_drive_url',
        sourceUrl: 'https://drive.google.com/uc?id=1AbCdEfGhIjKlMnOp',
        folder: 'hotels_sea'
      })
    }),
    env,
    fetcher: baseFetcher
  });
  assert.equal(drive302Res.status, 200);
  const drive302Json = await drive302Res.json();
  assert.equal(drive302Json.ok, true);
  assert.ok(r2.store.has(drive302Json.key));

  // 7. delete_r2 purges caches.default on BOTH canonicalUrl & requestOriginUrl
  const purged = [];
  const edgeCache = {
    async delete(req) {
      purged.push(typeof req === 'string' ? req : req.url);
      return true;
    }
  };
  const delRes = await uploadMod.onRequestPost({
    request: new Request('https://preview.timestravelctv-app.pages.dev/api/media-upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'delete_r2', key: drive302Json.key })
    }),
    env,
    edgeCache,
    fetcher: baseFetcher
  });
  assert.equal(delRes.status, 200);
  const encodedKey = encodeURIComponent(drive302Json.key);
  assert.ok(
    purged.includes(`https://ctv.timestravel.vn/api/media-img?k=${encodedKey}`),
    `Canonical URL must be purged, got: ${JSON.stringify(purged)}`
  );
  assert.ok(
    purged.includes(`https://preview.timestravelctv-app.pages.dev/api/media-img?k=${encodedKey}`),
    `Request origin URL must be purged, got: ${JSON.stringify(purged)}`
  );
});

test('v6.8.33 [2/7] #8: /api/hotel-media allows X-TT-Pilot-Persona in CORS and blocks Sales & Pilot Persona writes (403)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const hotelMedia = await importEsm('functions', 'api', 'hotel-media.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const optRes = await hotelMedia.onRequestOptions({
    request: new Request('https://ctv.timestravel.vn/api/hotel-media', {
      method: 'OPTIONS',
      headers: { Origin: 'https://ctv.timestravel.vn' }
    }),
    env: {}
  });
  assert.equal(optRes.status, 204);
  assert.match(optRes.headers.get('Access-Control-Allow-Headers') || '', /X-TT-Pilot-Persona/);

  const rsa = makeRsa('kid-hm-w1');
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: rsa.pem
  };
  const fetcher = async (url) => {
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
    if (s.includes('/portal_admins/sales%40timestravel.vn')) {
      return new Response(JSON.stringify({
        fields: {
          active: edgeAuth.toFirestoreValue(true),
          staffRole: edgeAuth.toFirestoreValue('sales'),
          permissions: edgeAuth.toFirestoreValue({ design_media: true })
        }
      }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  // Sales even with stale design_media flag MUST be blocked (403)
  const salesTok = await mintJwt(edgeAuth, rsa, { uid: 'u-sales', email: 'sales@timestravel.vn', role: 'sales' });
  const rSales = await hotelMedia.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/hotel-media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ hotelId: 'h-1', orderedUrls: ['https://ctv.timestravel.vn/api/media-img?k=a.webp'] })
    }),
    env,
    fetcher
  });
  assert.equal(rSales.status, 403);

  // SuperAdmin with X-TT-Pilot-Persona: ctv MUST be blocked (403)
  const saTok = await mintJwt(edgeAuth, rsa, { uid: 'u-sa', email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  const rPers = await hotelMedia.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/hotel-media', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saTok}`, 'X-TT-Pilot-Persona': 'ctv', 'Content-Type': 'application/json' },
      body: JSON.stringify({ hotelId: 'h-1', orderedUrls: ['https://ctv.timestravel.vn/api/media-img?k=a.webp'] })
    }),
    env,
    fetcher
  });
  assert.equal(rPers.status, 403);
});

test('v6.8.33 [3/7] #7: MediaUploader forwards X-TT-Pilot-Persona, localizes SERVICE_UNAVAILABLE, and BenchmarkHub uses stagedUploads + Retry with inFlight lock', async (t) => {
  const dom = makeDomEnv('https://ctv.timestravel.vn/#hub');
  t.after(dom.cleanup);

  const { compressAndUploadMedia, localizeMediaError } = await importEsm('src', 'utils', 'MediaUploader.js');
  dom.win.sessionStorage.setItem('tt_ops_pilot_persona', 'ctv');

  // Verify Vietnamese localization never leaks raw SERVICE_UNAVAILABLE
  const vi503 = localizeMediaError('SERVICE_UNAVAILABLE', 503);
  assert.equal(vi503.includes('SERVICE_UNAVAILABLE'), false);
  assert.match(vi503, /gián đoạn|Thử lại/i);

  const capturedHeaders = [];
  const gifBytes = new Uint8Array([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00,
    0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00,
    0x00, 0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02,
    0x44, 0x01, 0x00, 0x3b
  ]);
  const tinyGif = new dom.win.File([gifBytes], 'sea-octopus.gif', { type: 'image/gif' });

  await assert.rejects(
    () => compressAndUploadMedia(tinyGif, {
      preset: 'anim',
      idToken: 'tok-abc',
      fetcher: async (_url, init) => {
        capturedHeaders.push(init.headers);
        return {
          ok: false,
          status: 503,
          json: async () => ({ ok: false, error: 'SERVICE_UNAVAILABLE' })
        };
      }
    }),
    (err) => {
      assert.equal(err.code, 'MEDIA_UPLOAD_FAILED');
      assert.equal(err.message.includes('SERVICE_UNAVAILABLE'), false, 'Must NEVER leak raw SERVICE_UNAVAILABLE to UI');
      assert.match(err.message, /Thử lại|Thử tải ảnh lại/i);
      return true;
    }
  );
  assert.equal(capturedHeaders[0]['X-TT-Pilot-Persona'], 'ctv', 'MediaUploader must forward X-TT-Pilot-Persona');

  // Verify BenchmarkHub source invariants for stagedUploads, rollback & Retry with inFlight lock
  const bhSrc = readSrc('src', 'views', 'BenchmarkHub.js');
  assert.match(bhSrc, /const stagedUploads = new Map\(\)/);
  assert.match(bhSrc, /let uploadInFlight = false/);
  assert.match(bhSrc, /if \(uploadInFlight\) return/);
  assert.match(bhSrc, /data-tt-pm-retry-upload/);
  assert.match(bhSrc, /working = prevWorkingSnapshot/);
});

test('v6.8.33 [4/7] #10 & #15: QuoteShareClient mounts backdrop on document.body with z-index 1000010, disables create without valid price, and /q/ 410 page has 0 phone/hotline', async (t) => {
  const dom = makeDomEnv('https://ctv.timestravel.vn/');
  t.after(dom.cleanup);

  const { openQuoteShareSheet, hasValidQuotePriceForShare } = await importEsm('src', 'utils', 'QuoteShareClient.js');
  const viewerMod = await importEsm('functions', 'q', '[[token]].js');

  // 1. Missing price -> create button locked disabled
  assert.equal(hasValidQuotePriceForShare({ hotelName: 'Resort A', quoteText: 'Chưa đủ giá', grandTotal: null }), false);
  const sheetInvalid = openQuoteShareSheet({
    doc: dom.doc,
    getSnapshot: () => ({ hotelName: 'Resort A', quoteText: 'Chưa đủ giá', grandTotal: null, displayGrandTotal: '' }),
    getToken: async () => 'tok'
  });
  const backdrop = dom.doc.getElementById('tt-quote-share-sheet-backdrop');
  assert.ok(backdrop, '#tt-quote-share-sheet-backdrop must exist');
  assert.equal(backdrop.parentNode, dom.doc.body, 'Backdrop must mount directly onto document.body');
  assert.equal(backdrop.style.zIndex, '1000010', 'z-index must be 1000010 (> Combo modal 999995)');
  const createBtnInvalid = backdrop.querySelector('[data-share-action="create-link"]');
  assert.equal(createBtnInvalid.disabled, true, 'Create link button must be disabled when quote lacks valid price');
  sheetInvalid.close();

  // 2. Valid price -> create button enabled
  const sheetValid = openQuoteShareSheet({
    doc: dom.doc,
    getSnapshot: () => ({ hotelName: 'Resort A', quoteText: 'Tổng: 4.190.000đ', grandTotal: 4190000, displayGrandTotal: '4.190.000đ' }),
    getToken: async () => 'tok'
  });
  const createBtnValid = dom.doc.querySelector('[data-share-action="create-link"]');
  assert.equal(createBtnValid.disabled, false, 'Create link button must be enabled when quote has valid price');
  sheetValid.close();

  // 3. /q/<invalid-or-expired> -> HTTP 410 Gone, 0 Times Travel hotline, 0 phone/Zalo/CTV default identity, 0 NET
  const ssr410 = await viewerMod.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/q/invalid-expired-token-123456'),
    params: { token: ['invalid-expired-token-123456'] },
    env: {},
    fetcher: async () => new Response('{}', { status: 404 })
  });
  assert.equal(ssr410.status, 410);
  const html410 = await ssr410.text();
  assert.match(html410, /Báo giá không còn khả dụng\. Vui lòng liên hệ người gửi\./);
  assert.doesNotMatch(html410, /0969|0356|hotline|zalo|times\s*travel|giá\s*net|lợi\s*nhuận/i);
  assert.equal(html410.includes('Tải PDF'), false);
});

test('v6.8.33 [5/7] #4 Combo: ComboQuoteView displays sur.galaNotes[] (incl. FB package note) without adding to grandTotal', async (t) => {
  const dom = makeDomEnv('https://ctv.timestravel.vn/');
  t.after(dom.cleanup);

  const { mountComboQuoteView } = await importEsm('src', 'views', 'ComboQuoteView.js');
  const host = dom.doc.createElement('div');
  dom.doc.body.appendChild(host);

  const galaHotel = {
    id: 'h-radisson-gala',
    hotelName: 'Radisson Blu Resort Cam Ranh',
    programs: [{
      id: 'p-fb-gala',
      title: 'Gói Full Board (FB) Đông 2026',
      kind: 'promo',
      prices: [{
        rows: [{
          room: 'Deluxe Ocean View',
          rates: [{
            amount: 4190000,
            unit: 'VND/room/night',
            cellStatus: 'PRICE',
            colLabel: '01/12/2026 - 31/12/2026',
            period: { periods: [{ from: '2026-12-01', to: '2026-12-31' }], blackouts: [], weekdayCodes: [] }
          }]
        }]
      }]
    }]
  };

  const view = mountComboQuoteView(host, {
    hotels: [galaHotel],
    initial: {
      hotelId: 'h-radisson-gala',
      fromDate: '2026-12-24',
      toDate: '2026-12-25',
      adults: 2,
      children: 0,
      adultProfit: 0,
      profit: { adult: 0, child: 0, infant: 0 },
      selectedRoomOptions: [{
        roomName: 'Deluxe Ocean View',
        programId: 'p-fb-gala',
        programTitle: 'Gói Full Board (FB) Đông 2026',
        roomCost: 4190000,
        manualRoomCost: true,
        galaNotes: [
          {
            label: 'Gala Dinner 24/12',
            dates: ['24/12/2026'],
            adultAmount: 2650000,
            adultsCount: 2,
            adultTotalForStay: 5300000,
            childPolicySummary: 'Trẻ em 6-11 tuổi: 1.325.000đ/bé',
            includedInPackage: false,
            noteText: 'Gala Dinner 24/12: 2.650.000đ/NL (2 NL: 5.300.000đ) — chưa cộng vào tổng phòng.'
          },
          {
            label: 'Gói FB 24/12',
            dates: ['24/12/2026'],
            includedInPackage: true,
            noteText: 'Gói FB đã bao gồm bữa tối Gala, không cộng thêm.'
          }
        ]
      }]
    }
  });
  t.after(() => view.destroy());

  const sp = view.getSanitizedPayload();
  assert.equal(sp.grandTotal, 4190000, 'Gala notes MUST NOT be added into grandTotal');
  assert.equal(sp.galaNotes.length, 2);

  const galaBox = host.querySelector('[data-combo-gala-notes="1"]');
  assert.ok(galaBox && !galaBox.hidden, 'ComboQuoteView must render visible galaNotes box');
  assert.match(galaBox.textContent || '', /Lưu ý bữa tối Gala \(chưa cộng vào tổng\)/);
  assert.match(galaBox.textContent || '', /2\.650\.000đ\/NL/);
  assert.match(galaBox.textContent || '', /Gói FB đã bao gồm bữa tối Gala/);

  const previewArea = host.querySelector('[data-combo-zalo-preview="1"]');
  assert.match(previewArea.value, /Lưu ý bữa tối Gala \(chưa cộng vào tổng\)/);
  assert.match(previewArea.value, /4\.190\.000đ/);
});

test('v6.8.33 [6/7] #16: SupportIntake submits via /api/submit-ticket (submit_support_intake -> TT-XXXXXX) & AdminDashboard redirects CSKH to unified list with GMT+7 date filter', async (t) => {
  const dom = makeDomEnv('https://ctv.timestravel.vn/');
  t.after(dom.cleanup);

  // Prepare dialog stub for SupportIntake
  dom.doc.body.innerHTML = '<dialog id="tt-support-modal"><div id="tt-support-body"></div></dialog><div id="admin-host"></div>';
  const dlg = dom.doc.getElementById('tt-support-modal');
  dlg.showModal = () => { dlg.open = true; };
  dlg.close = () => { dlg.open = false; };

  const { openSupportModal } = await importEsm('src', 'views', 'SupportIntake.js');
  const { renderAdminDashboard, resolveAdminDateRangeVn, UNIFIED_SUPPORT_LIST_URL } = await importEsm('src', 'views', 'AdminDashboard.js');

  const apiCalls = [];
  let onSubmitReceived = null;
  openSupportModal({
    initialType: 'add_price',
    user: { logged: true, uid: 'u-ctv-9', email: 'ctv9@example.com', getToken: async () => 'tok-ctv-9' },
    transport: async (url, init) => {
      apiCalls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({
        ok: true,
        id: 'sup_srv_01',
        requestId: 'sup_srv_01',
        requestCode: 'TT-998877',
        ownerTeam: 'product',
        slaMinutes: 240
      }), { status: 201 });
    },
    onSubmit: async (payload) => {
      onSubmitReceived = payload;
      return payload;
    }
  });

  const form = dlg.querySelector('form');
  const hotelInp = form.querySelector('input');
  const contentTa = form.querySelector('textarea');
  hotelInp.value = 'Silk Path Grand Sa Pa';
  contentTa.value = 'Nhờ cập nhật thêm bảng giá 2027 cho hạng Duplex';
  await form.onsubmit({ preventDefault() {} });

  assert.equal(apiCalls.length, 1);
  assert.equal(apiCalls[0].url, '/api/submit-ticket');
  assert.equal(apiCalls[0].body.action, 'submit_support_intake');
  assert.match(apiCalls[0].body.requestCode, /^TT-[A-F0-9]{6}$/);
  assert.equal(onSubmitReceived.requestCode, 'TT-998877');
  assert.equal(onSubmitReceived.serverPersisted, true);
  assert.match(dlg.querySelector('.tt-support-status').textContent || '', /TT-998877/);

  // AdminDashboard: GMT+7 'Hôm nay' across UTC day rollover (2026-12-24T17:30:00Z = 2026-12-25 00:30 GMT+7)
  const vnToday = resolveAdminDateRangeVn('today', { nowMs: Date.parse('2026-12-24T17:30:00Z') });
  assert.equal(vnToday.from, '2026-12-25');
  assert.equal(vnToday.to, '2026-12-25');
  assert.equal(vnToday.timezone, 'Asia/Ho_Chi_Minh');

  let openedSupportTarget = null;
  let refreshedPayload = null;
  const adminHost = dom.doc.getElementById('admin-host');
  renderAdminDashboard(adminHost, {
    data: {
      role: 'admin',
      range: { type: 'today' },
      metrics: { requests: 1, bookings: 1, conversion: 1 },
      requests: [],
      tickets: []
    },
    actions: {
      refresh: async (q) => { refreshedPayload = q; return 'OK'; },
      openSupportList: (target) => { openedSupportTarget = target; }
    }
  });

  // Trigger refresh filter -> passes real GMT+7 from/to
  const applyBtn = Array.from(adminHost.querySelectorAll('button')).find((b) => b.textContent.includes('Áp dụng khoảng thời gian'));
  assert.ok(applyBtn);
  await applyBtn.onclick();
  assert.equal(refreshedPayload.range, 'today');
  assert.equal(refreshedPayload.timezone, 'Asia/Ho_Chi_Minh');
  assert.match(refreshedPayload.from, /^\d{4}-\d{2}-\d{2}$/);

  // Click unified 'Góp ý & hỗ trợ' tab (replaces legacy static CSKH tab)
  const supportTabBtn = Array.from(adminHost.querySelectorAll('button')).find((b) => b.textContent.includes('Góp ý & hỗ trợ'));
  assert.ok(supportTabBtn, 'AdminDashboard must expose unified Góp ý & hỗ trợ tab');
  supportTabBtn.click();
  const unifiedLink = adminHost.querySelector('[data-unified-support-link="1"]');
  assert.ok(unifiedLink && unifiedLink.getAttribute('href') === UNIFIED_SUPPORT_LIST_URL);
  adminHost.querySelector('[data-open-unified-support="1"]').click();
  assert.deepEqual(openedSupportTarget, { tab: 'ctv_requests', category: 'support_feedback' });
});

test('v6.8.33 [7/7] Hygiene: Zero-Emoji & Zero-CDN across all w1-quote-link-hub owned files', () => {
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  const files = [
    ['src', 'utils', 'MediaUploader.js'],
    ['src', 'utils', 'QuoteShareClient.js'],
    ['src', 'views', 'BenchmarkHub.js'],
    ['src', 'views', 'ComboQuoteView.js'],
    ['src', 'views', 'SupportIntake.js'],
    ['src', 'views', 'AdminDashboard.js'],
    ['functions', 'api', 'quote-share.js'],
    ['functions', 'q', '[[token]].js'],
    ['functions', 'api', 'media-upload.js'],
    ['functions', 'api', 'hotel-media.js']
  ];
  for (const parts of files) {
    const txt = readSrc(...parts);
    assert.equal(strictEmojiRe.test(txt), false, `Zero-Emoji violation in ${parts.join('/')}`);
    assert.equal(cdnRe.test(txt), false, `Zero-CDN violation in ${parts.join('/')}`);
  }
});
