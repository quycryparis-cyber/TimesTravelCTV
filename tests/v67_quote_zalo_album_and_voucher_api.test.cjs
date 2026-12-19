'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl, loadHappyDom } = require('./_portable.cjs');

function makeMockEdgeCache() {
  const map = new Map();
  const deletedUrls = [];
  return {
    map,
    deletedUrls,
    async match(req) {
      const hit = map.get(req.url);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      map.set(req.url, res.clone());
    },
    async delete(req) {
      deletedUrls.push(req.url);
      return map.delete(req.url);
    }
  };
}

function makeTestRsaPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicJwk = publicKey.export({ format: 'jwk' });
  publicJwk.kid = 'test-kid-v67';
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';
  return { privatePem, publicJwk };
}

async function mintTestFirebaseIdToken(privatePem, {
  projectId = 'timestravelctv',
  uid = 'uid-test-1',
  email = 'book.timestravel@gmail.com',
  role = 'super_admin',
  expOffsetSec = 3600,
  kid = 'test-kid-v67',
  extra = {}
} = {}) {
  const { signRs256Jwt } = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));
  const now = Math.floor(Date.now() / 1000);
  return signRs256Jwt(
    {
      iss: `https://securetoken.google.com/${projectId}`,
      aud: projectId,
      sub: uid,
      user_id: uid,
      email,
      role,
      iat: now - 10,
      exp: now + expOffsetSec,
      ...extra
    },
    privatePem,
    { kid }
  );
}

/* ============================================================================
 * 1. AlbumLinkValidator.js (Blacklist, Normalization, Priority & Multi-URL)
 * ============================================================================ */

test('1. AlbumLinkValidator: normalizes Google Drive folder /u/N/ paths and strips leading text/punctuation', async () => {
  const { normalizeCustomerAlbumUrl } = await import(repoFileUrl('src', 'utils', 'AlbumLinkValidator.js'));

  assert.equal(
    normalizeCustomerAlbumUrl('https://drive.google.com/drive/u/0/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz'),
    'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz'
  );
  assert.equal(
    normalizeCustomerAlbumUrl('Album ảnh: https://drive.google.com/drive/u/2/folders/1FolderId999?usp=sharing&hl=vi.'),
    'https://drive.google.com/drive/folders/1FolderId999?usp=sharing'
  );
  assert.equal(
    normalizeCustomerAlbumUrl('Xem tại (https://drive.google.com/drive/mobile/u/1/folders/1MobFolder_42?resourcekey=0-rk&usp=sharing)'),
    'https://drive.google.com/drive/folders/1MobFolder_42?resourcekey=0-rk&usp=sharing'
  );
});

test('2. AlbumLinkValidator: permits Google Photos shares & valid external HTTPS album pages', async () => {
  const { normalizeCustomerAlbumUrl } = await import(repoFileUrl('src', 'utils', 'AlbumLinkValidator.js'));

  assert.equal(
    normalizeCustomerAlbumUrl('https://photos.app.goo.gl/AbCdEfGh12345'),
    'https://photos.app.goo.gl/AbCdEfGh12345'
  );
  assert.equal(
    normalizeCustomerAlbumUrl('https://photos.google.com/u/0/share/AF1QipXYZ123?key=secretKey99'),
    'https://photos.google.com/share/AF1QipXYZ123?key=secretKey99'
  );
  assert.equal(
    normalizeCustomerAlbumUrl('https://www.centarahotelsresorts.com/centara/cvd'),
    'https://www.centarahotelsresorts.com/centara/cvd'
  );
});

test('3. AlbumLinkValidator: blocks 100% of blacklisted internal/NET/sheet/file/non-https URLs', async () => {
  const { normalizeCustomerAlbumUrl } = await import(repoFileUrl('src', 'utils', 'AlbumLinkValidator.js'));

  const forbidden = [
    'https://docs.google.com/spreadsheets/d/1SheetNetPrice123/edit#gid=0',
    'https://script.google.com/macros/s/AKfycb123/exec',
    'https://drive.google.com/file/d/1SingleFileId123/view?usp=sharing',
    'https://drive.google.com/uc?export=view&id=1SingleFileId123',
    'https://lh3.googleusercontent.com/d/1SingleFileId123=w1200',
    'https://doc-00-aa.googleusercontent.com/docs/securesc/abc',
    'https://ctv.timestravel.vn/#hotel/h1',
    'https://quycryparis-cyber.github.io/TimesTravelCTV/',
    'https://example.github.io/album',
    'https://localhost:8788/album',
    'https://127.0.0.1/album',
    'https://timestravelctv.firebaseio.com/secret.json',
    'https://firestore.googleapis.com/v1/projects/timestravelctv',
    'http://drive.google.com/drive/folders/1HttpInsecureFolder',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>'
  ];

  for (const raw of forbidden) {
    assert.equal(normalizeCustomerAlbumUrl(raw), '', `Expected blocked URL to return empty string: ${raw}`);
  }
});

test('4. AlbumLinkValidator: handles multi-URL strings safely & obeys extractSafeCustomerAlbumUrl priority', async () => {
  const { normalizeCustomerAlbumUrl, extractSafeCustomerAlbumUrl } = await import(repoFileUrl('src', 'utils', 'AlbumLinkValidator.js'));

  // Sheet link + valid Drive folder in the same cell -> rejects Sheet, keeps Drive folder
  assert.equal(
    normalizeCustomerAlbumUrl('Sheet NET: https://docs.google.com/spreadsheets/d/1net | Album: https://drive.google.com/drive/u/0/folders/1SafeAlbum99'),
    'https://drive.google.com/drive/folders/1SafeAlbum99'
  );
  // Hotel site + Drive folder -> prefers dedicated Drive folder album
  assert.equal(
    normalizeCustomerAlbumUrl('Web: https://resort.vn | Album: https://drive.google.com/drive/folders/1SafeAlbum99'),
    'https://drive.google.com/drive/folders/1SafeAlbum99'
  );
  // Two different destinations of same tier -> rejected as ambiguous
  assert.equal(
    normalizeCustomerAlbumUrl('https://drive.google.com/drive/folders/1FirstFolder https://drive.google.com/drive/folders/2SecondFolder'),
    ''
  );
  assert.equal(
    normalizeCustomerAlbumUrl('https://resort-a.vn/gallery https://resort-b.vn/gallery'),
    ''
  );
  // Priority order skips invalid/blacklisted candidates
  assert.equal(
    extractSafeCustomerAlbumUrl(
      'https://docs.google.com/spreadsheets/d/1net',
      'https://drive.google.com/file/d/1file/view',
      'https://drive.google.com/drive/u/0/folders/1FromMediaDoc',
      'https://photos.app.goo.gl/FallbackPhoto'
    ),
    'https://drive.google.com/drive/folders/1FromMediaDoc'
  );
});

/* ============================================================================
 * 2. CtvTools.js (Scoped Zalo Quote Album Line & Async loadMedia Hydration)
 * ============================================================================ */

function makeSampleHotelAndDetail({ detailAlbumUrl = '', hotelAlbumUrl = '' } = {}) {
  const hotel = {
    id: 'h-bliss-01',
    hotelName: 'Bliss Hoi An Beach Resort',
    fullHotelName: 'Bliss Hoi An Beach Resort & Wellness',
    stars: 5,
    province: 'Quảng Nam',
    address: 'Bãi biển Bình Minh, Thăng Bình',
    albumUrl: hotelAlbumUrl
  };
  const detail = {
    id: 'h-bliss-01',
    address: 'Bãi biển Bình Minh, Thăng Bình',
    albumUrl: detailAlbumUrl,
    programs: [
      {
        id: 'prog-2026',
        title: 'Bảng giá 2026',
        expired: false,
        includes: ['Ăn sáng buffet hàng ngày cho 02 khách'],
        children: ['Trẻ dưới 6 tuổi miễn phí ngủ chung giường'],
        conditions: ['Không hoàn hủy sau khi xác nhận'],
        prices: [
          {
            rows: [
              {
                room: 'Deluxe Garden View',
                rates: [
                  {
                    amount: 2200000,
                    colLabel: '01/01/2026 - 31/12/2026',
                    period: { periods: [{ from: '2026-01-01', to: '2026-12-31' }], blackouts: [] }
                  }
                ]
              }
            ]
          }
        ]
      }
    ]
  };
  return { hotel, detail };
}

test('5. CtvTools renderClientQuoteText: inserts normalized Album line IMMEDIATELY above verbatim CLOSING', async () => {
  const { buildClientQuoteModel, renderClientQuoteText } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));
  const { CLOSING } = await import(repoFileUrl('src', 'PortalData.js'));
  const { hotel, detail } = makeSampleHotelAndDetail({
    detailAlbumUrl: 'Album ảnh: https://drive.google.com/drive/u/0/folders/1BlissAlbumFolder?usp=sharing'
  });

  const { vm, policies } = buildClientQuoteModel({
    hotel,
    detail,
    roomName: 'Deluxe Garden View',
    programTitle: 'Bảng giá 2026',
    fromDate: '2026-06-10',
    toDate: '2026-06-12',
    rooms: 1,
    adults: 2,
    roomTotal: 4400000,
    roomPerNight: 2200000,
    rateStatus: 'EXACT'
  });

  const text = renderClientQuoteText({ vm, policies, hotel, detail });
  const lines = text.split('\n');
  const closingIdx = lines.indexOf(CLOSING);
  assert.ok(closingIdx > 0, 'CLOSING line must appear verbatim');
  assert.equal(
    lines[closingIdx - 1],
    'Album ảnh khách sạn: https://drive.google.com/drive/folders/1BlissAlbumFolder?usp=sharing',
    'Album line must appear immediately above CLOSING'
  );
  assert.equal(lines[closingIdx], 'Giá báo thời điểm hiện tại, check lại trước khi chuyển khoản ạ.');
});

test('6. CtvTools renderClientQuoteText: omits album line cleanly when missing or blacklisted (no blank line or placeholder)', async () => {
  const { buildClientQuoteModel, renderClientQuoteText } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));
  const { CLOSING } = await import(repoFileUrl('src', 'PortalData.js'));
  const { hotel, detail } = makeSampleHotelAndDetail({
    detailAlbumUrl: 'https://docs.google.com/spreadsheets/d/1InternalNetSheet/edit',
    hotelAlbumUrl: 'https://lh3.googleusercontent.com/d/1ThumbOnly=w1200'
  });

  const { vm, policies } = buildClientQuoteModel({
    hotel,
    detail,
    roomName: 'Deluxe Garden View',
    programTitle: 'Bảng giá 2026',
    fromDate: '2026-06-10',
    toDate: '2026-06-12',
    rooms: 1,
    adults: 2,
    roomTotal: 4400000,
    roomPerNight: 2200000,
    rateStatus: 'EXACT'
  });

  const text = renderClientQuoteText({ vm, policies, hotel, detail });
  assert.ok(!text.includes('Album ảnh khách sạn:'), 'Must omit album line when all candidates are blocked');
  assert.ok(!text.includes('Đang cập nhật'), 'Must never print placeholder text');
  assert.ok(!text.includes('spreadsheets'), 'Must never leak Google Sheets URL');
  assert.ok(text.endsWith(`\n\n${CLOSING}`), 'Must keep exact spacing before CLOSING with no extra empty line');
});

test('7. CtvTools Scope Isolation: buildFbPostText & PDF builder do NOT inject Zalo album line', async () => {
  const { buildFbPostText, buildClientQuoteModel, buildClientQuotePdfNode } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));
  const { Window } = loadHappyDom();
  const win = new Window();
  const { hotel, detail } = makeSampleHotelAndDetail({
    detailAlbumUrl: 'https://drive.google.com/drive/folders/1BlissAlbumFolder'
  });

  const fbText = buildFbPostText({ hotel, detail, templateId: 'luxury' });
  assert.ok(!fbText.includes('Album ảnh khách sạn:'), 'Facebook post generator must stay isolated');

  const { vm, policies } = buildClientQuoteModel({
    hotel,
    detail,
    roomName: 'Deluxe Garden View',
    programTitle: 'Bảng giá 2026',
    fromDate: '2026-06-10',
    toDate: '2026-06-12',
    rooms: 1,
    adults: 2,
    roomTotal: 4400000,
    roomPerNight: 2200000,
    rateStatus: 'EXACT'
  });
  const pdfNode = buildClientQuotePdfNode({ vm, policies, doc: win.document });
  assert.ok(!pdfNode.textContent.includes('Album ảnh khách sạn:'), 'PDF quote output must stay isolated');
});

test('8. CtvTools openClientQuoteModal: hydrates album asynchronously via loadMedia() and updates Zalo preview & copy text', async () => {
  const { Window } = loadHappyDom();
  const win = new Window();
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = win.document;
  globalThis.window = win;

  try {
    win.document.body.innerHTML = `
      <dialog id="tt-quote-builder-modal">
        <h2 id="tt-quote-builder-title"></h2>
        <div id="tt-quote-builder-body"></div>
      </dialog>
    `;
    const dlg = win.document.getElementById('tt-quote-builder-modal');
    dlg.showModal = () => { dlg.open = true; };
    dlg.close = () => { dlg.open = false; };

    const { openClientQuoteModal } = await import(repoFileUrl('src', 'views', 'CtvTools.js'));
    const { hotel, detail } = makeSampleHotelAndDetail();

    let loadMediaCalls = 0;
    let copiedText = '';
    openClientQuoteModal({
      hotel,
      detail,
      initial: { fromDate: '2026-06-10', toDate: '2026-06-12', rooms: 1, adults: 2 },
      loadMedia: async () => {
        loadMediaCalls++;
        return { sourceUrl: 'https://drive.google.com/drive/u/0/folders/1AsyncMediaAlbum88' };
      },
      onCopy: async (txt) => { copiedText = txt; }
    });

    const ta = win.document.querySelector('#tt-quote-builder-body textarea');
    assert.ok(ta, 'Preview textarea must be rendered');
    assert.ok(!ta.value.includes('Album ảnh khách sạn:'), 'Before async loadMedia resolves, no album line yet');

    await new Promise((r) => setTimeout(r, 25));

    assert.equal(loadMediaCalls, 1, 'loadMedia must be invoked once when initial album is missing');
    assert.ok(
      ta.value.includes('Album ảnh khách sạn: https://drive.google.com/drive/folders/1AsyncMediaAlbum88'),
      'Preview textarea must update with normalized album URL once loadMedia resolves'
    );

    const copyBtn = win.document.querySelector('[data-tt-copy-quote-zalo="1"]');
    await copyBtn.onclick();
    assert.ok(
      copiedText.includes('Album ảnh khách sạn: https://drive.google.com/drive/folders/1AsyncMediaAlbum88'),
      'Copied Zalo text must contain the hydrated album URL'
    );
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

/* ============================================================================
 * 3. catalog-edge.js (invalidatePublicEdgeCaches & Staff-Only ?fresh=1)
 * ============================================================================ */

test('9. catalog-edge.js: invalidatePublicEdgeCaches clears MEM_CACHE and 4 synthetic edgeCache entries', async () => {
  const {
    onRequestGet,
    clearCatalogEdgeCacheForTest,
    invalidatePublicEdgeCaches
  } = await import(repoFileUrl('functions', 'api', 'catalog-edge.js'));
  const { signHmacToken, clearEdgeAuthCachesForTest, SESSION_COOKIE_NAME } = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));

  clearCatalogEdgeCacheForTest();
  clearEdgeAuthCachesForTest();

  const { privatePem } = makeTestRsaPair();
  const secret = 'edge-inv-secret-v67';
  const vaultKey = 'vk_abcdef123456';
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: privatePem,
    SESSION_HMAC_SECRET: secret,
    CTV_CODES_JSON: JSON.stringify({ epoch: 1, codes: {} }),
    CTV_VAULT_KEY: vaultKey
  };

  let fsStampReads = 0;
  let publicHashVal = 'hash-v1';
  const mockFetcher = async (url) => {
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok' }), { status: 200 });
    }
    if (url.endsWith('/portal_public/stamp')) {
      fsStampReads++;
      return new Response(JSON.stringify({
        fields: { publicHash: { stringValue: publicHashVal }, updatedAt: { stringValue: '2026-12-19' } }
      }), { status: 200 });
    }
    if (url.includes('/portal_allotment_visibility')) {
      return new Response(JSON.stringify({ documents: [] }), { status: 200 });
    }
    return new Response(JSON.stringify({ fields: { json: { stringValue: '{}' } } }), { status: 200 });
  };

  const edgeCache = makeMockEdgeCache();
  const sess = await signHmacToken({
    uid: 'ctv_1', group: 'general', epoch: 1,
    iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600
  }, secret);
  const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(sess)}`;

  // Warm authed + anon stamp & public_bundle
  await onRequestGet({ request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=stamp', { headers: { Cookie: cookie } }), env, fetcher: mockFetcher, edgeCache });
  await onRequestGet({ request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=stamp'), env, fetcher: mockFetcher, edgeCache });
  await onRequestGet({ request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=public_bundle', { headers: { Cookie: cookie } }), env, fetcher: mockFetcher, edgeCache });
  await onRequestGet({ request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=public_bundle'), env, fetcher: mockFetcher, edgeCache });

  assert.equal(fsStampReads, 2);

  // Confirm HIT-MEM before invalidation
  const hitRes = await onRequestGet({ request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=stamp', { headers: { Cookie: cookie } }), env, fetcher: mockFetcher, edgeCache });
  assert.equal(hitRes.headers.get('X-TT-Edge-Cache'), 'HIT-MEM');

  // Invalidate
  publicHashVal = 'hash-v2';
  await invalidatePublicEdgeCaches({ edgeCache, vaultKey });

  const expectedDeleted = [
    `https://tt-edge-cache.internal/v62/${encodeURIComponent('stamp:authed:vk_abcde')}`,
    `https://tt-edge-cache.internal/v62/${encodeURIComponent('stamp:anon')}`,
    `https://tt-edge-cache.internal/v62/${encodeURIComponent('public_bundle:authed:latest')}`,
    `https://tt-edge-cache.internal/v62/${encodeURIComponent('public_bundle:anon:latest')}`
  ];
  for (const expUrl of expectedDeleted) {
    assert.ok(edgeCache.deletedUrls.includes(expUrl), `Expected synthetic cache delete for ${expUrl}`);
  }

  // Next request MUST miss and load hash-v2
  const afterRes = await onRequestGet({ request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=stamp', { headers: { Cookie: cookie } }), env, fetcher: mockFetcher, edgeCache });
  assert.equal(afterRes.headers.get('X-TT-Edge-Cache'), 'MISS');
  const afterJson = await afterRes.json();
  assert.equal(afterJson.publicStamp.publicHash, 'hash-v2');
});

test('10. catalog-edge.js: ?fresh=1 bypasses cache ONLY for staff roles (super_admin/admin/product_staff/sales) and is ignored for CTV & anon', async () => {
  const { onRequestGet, clearCatalogEdgeCacheForTest } = await import(repoFileUrl('functions', 'api', 'catalog-edge.js'));
  const { signHmacToken, clearEdgeAuthCachesForTest, SESSION_COOKIE_NAME } = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));

  clearCatalogEdgeCacheForTest();
  clearEdgeAuthCachesForTest();

  const { privatePem } = makeTestRsaPair();
  const secret = 'fresh-bypass-secret-v67';
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: privatePem,
    SESSION_HMAC_SECRET: secret,
    CTV_CODES_JSON: JSON.stringify({ epoch: 1, codes: {} }),
    CTV_VAULT_KEY: 'vk_fresh99'
  };

  let revCounter = 1;
  const mockFetcher = async (url) => {
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok' }), { status: 200 });
    }
    if (url.endsWith('/portal_public/stamp')) {
      return new Response(JSON.stringify({
        fields: { publicHash: { stringValue: `stamp-${revCounter}` }, updatedAt: { stringValue: '2026-12-19' } }
      }), { status: 200 });
    }
    if (url.endsWith('/portal_public/design')) {
      return new Response(JSON.stringify({
        fields: { json: { stringValue: JSON.stringify({ designRev: revCounter }) } }
      }), { status: 200 });
    }
    if (url.includes('/portal_allotment_visibility')) {
      return new Response(JSON.stringify({ documents: [] }), { status: 200 });
    }
    return new Response(JSON.stringify({ fields: { json: { stringValue: '{}' } } }), { status: 200 });
  };

  const edgeCache = makeMockEdgeCache();
  const makeCookie = async (group) => {
    const t = await signHmacToken({
      uid: `u_${group}`, group, epoch: 1,
      iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600
    }, secret);
    return `${SESSION_COOKIE_NAME}=${encodeURIComponent(t)}`;
  };

  const ctvCookie = await makeCookie('general');
  const staffCookie = await makeCookie('product_staff');

  // Seed caches at revCounter=1
  await onRequestGet({ request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=stamp', { headers: { Cookie: ctvCookie } }), env, fetcher: mockFetcher, edgeCache });
  await onRequestGet({ request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=public_bundle', { headers: { Cookie: ctvCookie } }), env, fetcher: mockFetcher, edgeCache });
  await onRequestGet({ request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=stamp'), env, fetcher: mockFetcher, edgeCache });

  // Advance upstream data to revCounter=2
  revCounter = 2;

  // Anonymous ?fresh=1 MUST still get cached rev 1
  const anonFresh = await onRequestGet({ request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=stamp&fresh=1'), env, fetcher: mockFetcher, edgeCache });
  assert.equal(anonFresh.headers.get('X-TT-Edge-Cache'), 'HIT-MEM');
  assert.equal((await anonFresh.json()).publicStamp.publicHash, 'stamp-1');

  // CTV ?fresh=1 MUST still get cached rev 1 on both stamp and public_bundle
  const ctvStampFresh = await onRequestGet({ request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=stamp&fresh=1', { headers: { Cookie: ctvCookie } }), env, fetcher: mockFetcher, edgeCache });
  assert.equal(ctvStampFresh.headers.get('X-TT-Edge-Cache'), 'HIT-MEM');
  assert.equal((await ctvStampFresh.json()).publicStamp.publicHash, 'stamp-1');

  const ctvBundleFresh = await onRequestGet({ request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=public_bundle&fresh=1', { headers: { Cookie: ctvCookie } }), env, fetcher: mockFetcher, edgeCache });
  assert.equal(ctvBundleFresh.headers.get('X-TT-Edge-Cache'), 'HIT-MEM');
  assert.equal((await ctvBundleFresh.json()).design.designRev, 1);

  // Staff (?fresh=1) MUST bypass read, fetch rev 2, AND update cache so subsequent normal read gets rev 2
  const staffStampFresh = await onRequestGet({ request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=stamp&fresh=1', { headers: { Cookie: staffCookie } }), env, fetcher: mockFetcher, edgeCache });
  assert.equal(staffStampFresh.headers.get('X-TT-Edge-Cache'), 'BYPASS');
  assert.equal((await staffStampFresh.json()).publicStamp.publicHash, 'stamp-2');

  const staffBundleFresh = await onRequestGet({ request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=public_bundle&fresh=1', { headers: { Cookie: staffCookie } }), env, fetcher: mockFetcher, edgeCache });
  assert.equal(staffBundleFresh.headers.get('X-TT-Edge-Cache'), 'BYPASS');
  assert.equal((await staffBundleFresh.json()).design.designRev, 2);

  // Subsequent CTV read now receives updated rev 2 from repopulated cache
  const afterCtv = await onRequestGet({ request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=public_bundle', { headers: { Cookie: ctvCookie } }), env, fetcher: mockFetcher, edgeCache });
  assert.equal(afterCtv.headers.get('X-TT-Edge-Cache'), 'HIT-MEM');
  assert.equal((await afterCtv.json()).design.designRev, 2);
});

/* ============================================================================
 * 4. POST /api/voucher-catalog (RS256 Auth, Real-Time RBAC, Validation, Zero-Wipe)
 * ============================================================================ */

function buildVoucherApiHarness({
  adminDocs = {},
  designGetStatus = 200,
  designJsonStr = null,
  rawDesignDoc = null
} = {}) {
  const { privatePem, publicJwk } = makeTestRsaPair();
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: privatePem,
    CTV_VAULT_KEY: 'vk_vouch01'
  };
  const patches = [];
  const edgeCache = makeMockEdgeCache();

  const defaultDesign = {
    designRev: 7,
    heroSlides: [{ id: 's1', img: 'https://media.timestravel.vn/hero1.webp' }],
    homeBanners: [{ id: 'b1', title: 'Banner Phu Quoc', active: true }],
    zones: { home_top: { visible: true, blocks: ['hero'] } },
    dynamicZones: { promo_strip: { items: [{ id: 'd1' }] } },
    layerOverrides: { groups: { g1: { hidden: false } }, items: {} },
    hotelMedia: { 'h-shilla': { coverUrl: 'https://media.timestravel.vn/shilla.webp' } },
    theme: { bannerBg: '#133C31', copperAccent: '#C47B5B' },
    aiMailConfig: { enabled: true, provider: 'gmail' },
    history: [{ rev: 6, at: '2026-12-01T00:00:00Z' }]
  };

  const fetcher = async (url, init = {}) => {
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200 });
    }
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-voucher-tok' }), { status: 200 });
    }
    if (url.includes('/portal_admins/')) {
      const encodedEmail = url.split('/portal_admins/')[1];
      const email = decodeURIComponent(encodedEmail).toLowerCase();
      const doc = adminDocs[email];
      if (!doc) return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
      return new Response(JSON.stringify({ fields: doc }), { status: 200 });
    }
    if (url.endsWith('/portal_public/design') && method === 'GET') {
      if (designGetStatus !== 200) {
        return new Response(JSON.stringify({ error: { code: designGetStatus } }), { status: designGetStatus });
      }
      if (rawDesignDoc) {
        return new Response(JSON.stringify(rawDesignDoc), { status: 200 });
      }
      const jsonVal = designJsonStr !== null ? designJsonStr : JSON.stringify(defaultDesign);
      return new Response(JSON.stringify({
        fields: {
          updatedAt: { stringValue: '2026-12-18T00:00:00Z' },
          json: { stringValue: jsonVal }
        }
      }), { status: 200 });
    }
    if (method === 'PATCH') {
      patches.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  return { privatePem, publicJwk, env, fetcher, patches, edgeCache, defaultDesign };
}

test('11. /api/voucher-catalog OPTIONS: returns 204 CORS headers for allowed origin and 403 for disallowed origin', async () => {
  const { onRequestOptions } = await import(repoFileUrl('functions', 'api', 'voucher-catalog.js'));

  const okRes = await onRequestOptions({
    request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
      method: 'OPTIONS',
      headers: { Origin: 'https://ctv.timestravel.vn' }
    }),
    env: {}
  });
  assert.equal(okRes.status, 204);
  assert.equal(okRes.headers.get('Access-Control-Allow-Origin'), 'https://ctv.timestravel.vn');

  const badRes = await onRequestOptions({
    request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example.com' }
    }),
    env: {}
  });
  assert.equal(badRes.status, 403);
});

test('12. /api/voucher-catalog POST: returns 401 AUTH_REQUIRED on missing, expired, or forged RS256 token', async () => {
  const { onRequestPost } = await import(repoFileUrl('functions', 'api', 'voucher-catalog.js'));
  const { clearEdgeAuthCachesForTest } = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));
  clearEdgeAuthCachesForTest();

  const h = buildVoucherApiHarness();

  // Missing Authorization header
  const rMissing = await onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
      method: 'POST',
      body: JSON.stringify({ includedIds: ['h1'], excludedIds: [] })
    }),
    env: h.env, fetcher: h.fetcher, edgeCache: h.edgeCache
  });
  assert.equal(rMissing.status, 401);
  assert.equal((await rMissing.json()).error, 'AUTH_REQUIRED');

  // Expired RS256 token
  const expiredTok = await mintTestFirebaseIdToken(h.privatePem, { expOffsetSec: -60 });
  const rExpired = await onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
      method: 'POST',
      headers: { Authorization: `Bearer ${expiredTok}` },
      body: JSON.stringify({ includedIds: ['h1'], excludedIds: [] })
    }),
    env: h.env, fetcher: h.fetcher, edgeCache: h.edgeCache
  });
  assert.equal(rExpired.status, 401);
  assert.equal((await rExpired.json()).error, 'AUTH_REQUIRED');

  // Forged signature signed by different RSA keypair
  const { privatePem: roguePem } = makeTestRsaPair();
  const forgedTok = await mintTestFirebaseIdToken(roguePem);
  const rForged = await onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
      method: 'POST',
      headers: { Authorization: `Bearer ${forgedTok}` },
      body: JSON.stringify({ includedIds: ['h1'], excludedIds: [] })
    }),
    env: h.env, fetcher: h.fetcher, edgeCache: h.edgeCache
  });
  assert.equal(rForged.status, 401);
  assert.equal((await rForged.json()).error, 'AUTH_REQUIRED');
  assert.equal(h.patches.length, 0);
});

test('13. /api/voucher-catalog POST: real-time RBAC blocks admin without manage_voucher_catalog (even with design_media=true), sales, inactive admin & CTV with 403 FORBIDDEN_VOUCHER_CATALOG', async () => {
  const { onRequestPost } = await import(repoFileUrl('functions', 'api', 'voucher-catalog.js'));
  const { clearEdgeAuthCachesForTest } = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));
  clearEdgeAuthCachesForTest();

  const h = buildVoucherApiHarness({
    adminDocs: {
      'admin.nomvc@timestravel.vn': {
        active: { booleanValue: true },
        staffRole: { stringValue: 'admin' },
        perm_design_media: { booleanValue: true },
        perm_manage_voucher_catalog: { booleanValue: false }
      },
      'sales.user@timestravel.vn': {
        active: { booleanValue: true },
        staffRole: { stringValue: 'sales' },
        perm_manage_voucher_catalog: { booleanValue: true }
      },
      'revoked.admin@timestravel.vn': {
        active: { booleanValue: false },
        staffRole: { stringValue: 'admin' },
        perm_manage_voucher_catalog: { booleanValue: true }
      }
    }
  });

  const deniedCallers = [
    { email: 'admin.nomvc@timestravel.vn', role: 'admin' },
    { email: 'sales.user@timestravel.vn', role: 'sales' },
    { email: 'revoked.admin@timestravel.vn', role: 'admin' },
    { email: 'ctv.normal@gmail.com', role: 'ctv' }
  ];

  for (const caller of deniedCallers) {
    const tok = await mintTestFirebaseIdToken(h.privatePem, { email: caller.email, role: caller.role });
    const res = await onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
        method: 'POST',
        headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ includedIds: ['h1'], excludedIds: [] })
      }),
      env: h.env, fetcher: h.fetcher, edgeCache: h.edgeCache
    });
    assert.equal(res.status, 403, `Expected 403 for ${caller.email}`);
    assert.equal((await res.json()).error, 'FORBIDDEN_VOUCHER_CATALOG');
  }
  assert.equal(h.patches.length, 0, 'Forbidden callers must never write to Firestore');
});

test('14. /api/voucher-catalog POST: returns 400 OVERLAPPING_VOUCHER_IDS on overlap, 400 on invalid ID or >200 IDs', async () => {
  const { onRequestPost } = await import(repoFileUrl('functions', 'api', 'voucher-catalog.js'));
  const { clearEdgeAuthCachesForTest } = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));
  clearEdgeAuthCachesForTest();

  const h = buildVoucherApiHarness();
  const superTok = await mintTestFirebaseIdToken(h.privatePem, { email: 'book.timestravel@gmail.com' });

  // Overlap
  const rOverlap = await onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superTok}` },
      body: JSON.stringify({ includedIds: ['h1', 'h2'], excludedIds: ['h2', 'h3'] })
    }),
    env: h.env, fetcher: h.fetcher, edgeCache: h.edgeCache
  });
  assert.equal(rOverlap.status, 400);
  assert.equal((await rOverlap.json()).error, 'OVERLAPPING_VOUCHER_IDS');

  // Invalid characters in ID
  const rBadId = await onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superTok}` },
      body: JSON.stringify({ includedIds: ['../bad/path'], excludedIds: [] })
    }),
    env: h.env, fetcher: h.fetcher, edgeCache: h.edgeCache
  });
  assert.equal(rBadId.status, 400);

  // > 200 unique IDs
  const tooMany = Array.from({ length: 201 }, (_, i) => `hotel_${i}`);
  const rTooMany = await onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superTok}` },
      body: JSON.stringify({ includedIds: tooMany, excludedIds: [] })
    }),
    env: h.env, fetcher: h.fetcher, edgeCache: h.edgeCache
  });
  assert.equal(rTooMany.status, 400);
  assert.equal(h.patches.length, 0);
});

test('15. /api/voucher-catalog POST Zero-Wipe: returns 503 UPSTREAM_READ_FAILED on upstream 503 and performs ZERO overwrites', async () => {
  const { onRequestPost } = await import(repoFileUrl('functions', 'api', 'voucher-catalog.js'));
  const { clearEdgeAuthCachesForTest } = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));
  clearEdgeAuthCachesForTest();

  const h = buildVoucherApiHarness({ designGetStatus: 503 });
  const superTok = await mintTestFirebaseIdToken(h.privatePem, { email: 'book.timestravel@gmail.com' });

  const res = await onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superTok}` },
      body: JSON.stringify({ includedIds: ['h-vinpearl'], excludedIds: ['h-old'] })
    }),
    env: h.env, fetcher: h.fetcher, edgeCache: h.edgeCache
  });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, 'UPSTREAM_READ_FAILED');
  assert.equal(h.patches.length, 0, 'CRITICAL Zero-Wipe: MUST perform ZERO PATCH calls when reading design fails!');
});

test('16. /api/voucher-catalog POST Zero-Wipe: returns 500 CORRUPT_DESIGN_JSON on corrupt doc.json and performs ZERO overwrites', async () => {
  const { onRequestPost } = await import(repoFileUrl('functions', 'api', 'voucher-catalog.js'));
  const { clearEdgeAuthCachesForTest } = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));
  clearEdgeAuthCachesForTest();

  const h = buildVoucherApiHarness({ designGetStatus: 200, designJsonStr: '{corrupt-not-valid-json' });
  const superTok = await mintTestFirebaseIdToken(h.privatePem, { email: 'book.timestravel@gmail.com' });

  const res = await onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
      method: 'POST',
      headers: { Authorization: `Bearer ${superTok}` },
      body: JSON.stringify({ includedIds: ['h-vinpearl'], excludedIds: [] })
    }),
    env: h.env, fetcher: h.fetcher, edgeCache: h.edgeCache
  });
  assert.equal(res.status, 500);
  assert.equal((await res.json()).error, 'CORRUPT_DESIGN_JSON');
  assert.equal(h.patches.length, 0, 'CRITICAL Zero-Wipe: MUST perform ZERO PATCH calls on corrupt JSON!');
});

test('17. /api/voucher-catalog POST Atomic Merge: preserves 100% of homeBanners/zones/hotelMedia/sibling fields, bumps stamp, invalidates edge caches (delegated product_staff)', async () => {
  const { onRequestPost } = await import(repoFileUrl('functions', 'api', 'voucher-catalog.js'));
  const { clearEdgeAuthCachesForTest } = await import(repoFileUrl('functions', '_lib', 'edgeAuth.js'));
  clearEdgeAuthCachesForTest();

  const h = buildVoucherApiHarness({
    adminDocs: {
      'product.lead@timestravel.vn': {
        active: { booleanValue: true },
        staffRole: { stringValue: 'product_staff' },
        perm_manage_voucher_catalog: { booleanValue: true }
      }
    }
  });
  const staffTok = await mintTestFirebaseIdToken(h.privatePem, {
    email: 'product.lead@timestravel.vn',
    role: 'product_staff'
  });

  const res = await onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        includedIds: ['h-vinpearl', 'h-vinpearl', 'h-shilla'],
        excludedIds: ['h-stop-01']
      })
    }),
    env: h.env, fetcher: h.fetcher, edgeCache: h.edgeCache
  });

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.designRev, 8);
  assert.deepEqual(data.voucherCatalog.includedIds, ['h-vinpearl', 'h-shilla']);
  assert.deepEqual(data.voucherCatalog.excludedIds, ['h-stop-01']);
  assert.equal(data.voucherCatalog.updatedBy, 'product.lead@timestravel.vn');
  assert.ok(data.voucherCatalog.updatedAt);
  assert.ok(data.publicHash.startsWith('voucherCatalog-'));

  // Verify Firestore PATCH calls (1. portal_public/design, 2. portal_public/stamp)
  assert.equal(h.patches.length, 2);
  const designPatch = h.patches[0];
  assert.ok(designPatch.url.endsWith('/portal_public/design'));
  const writtenDesign = JSON.parse(designPatch.body.fields.json.stringValue);

  // 100% sibling preservation check
  assert.deepEqual(writtenDesign.heroSlides, h.defaultDesign.heroSlides);
  assert.deepEqual(writtenDesign.homeBanners, h.defaultDesign.homeBanners);
  assert.deepEqual(writtenDesign.zones, h.defaultDesign.zones);
  assert.deepEqual(writtenDesign.dynamicZones, h.defaultDesign.dynamicZones);
  assert.deepEqual(writtenDesign.layerOverrides, h.defaultDesign.layerOverrides);
  assert.deepEqual(writtenDesign.hotelMedia, h.defaultDesign.hotelMedia);
  assert.deepEqual(writtenDesign.theme, h.defaultDesign.theme);
  assert.deepEqual(writtenDesign.aiMailConfig, h.defaultDesign.aiMailConfig);
  assert.deepEqual(writtenDesign.history, h.defaultDesign.history);
  assert.equal(writtenDesign.designRev, 8);
  assert.deepEqual(writtenDesign.voucherCatalog.includedIds, ['h-vinpearl', 'h-shilla']);

  // Verify stamp bump
  const stampPatch = h.patches[1];
  assert.ok(stampPatch.url.endsWith('/portal_public/stamp'));
  assert.equal(stampPatch.body.fields.scope.stringValue, 'voucherCatalog');
  assert.equal(stampPatch.body.fields.publicHash.stringValue, data.publicHash);

  // Verify 4 synthetic edge cache deletes were triggered
  assert.equal(h.edgeCache.deletedUrls.length, 4);
});
