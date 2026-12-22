'use strict';
const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');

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

function makeFixed12SampleHotels() {
  return [
    // 10 Top Account
    { id: 'f12-01', hotelName: 'Park Hyatt Phú Quốc', area: 'Miền Nam', province: 'Phú Quốc', minPrice: 6500000, status: 'PUBLISHED' },
    { id: 'f12-02', hotelName: 'Silk Path Grand Sa Pa', area: 'Miền Bắc', province: 'Sa Pa', minPrice: 2200000, status: 'PUBLISHED' },
    { id: 'f12-03', hotelName: 'InterContinental Đà Nẵng Sun Peninsula Resort', area: 'Miền Trung', province: 'Đà Nẵng', minPrice: 9800000, status: 'PUBLISHED' },
    { id: 'f12-04', hotelName: 'Moire Hội An', area: 'Miền Trung', province: 'Quảng Nam', minPrice: 3100000, status: 'PUBLISHED' },
    { id: 'f12-05', hotelName: 'New World Hoiana Hotel', area: 'Miền Trung', province: 'Quảng Nam', minPrice: 2400000, status: 'PUBLISHED' },
    { id: 'f12-06', hotelName: 'New World Hoiana Beach Resort', area: 'Miền Trung', province: 'Quảng Nam', minPrice: 3400000, status: 'PUBLISHED' },
    { id: 'f12-07', hotelName: 'Hoi An Marriott Resort & Spa', area: 'Miền Trung', province: 'Quảng Nam', minPrice: 3200000, status: 'PUBLISHED' },
    { id: 'f12-08', hotelName: 'Zannier Bãi San Hô', area: 'Miền Trung', province: 'Phú Yên', minPrice: 8900000, status: 'PUBLISHED' },
    { id: 'f12-09', hotelName: 'Regent Phú Quốc', area: 'Miền Nam', province: 'Phú Quốc', minPrice: 10500000, status: 'PUBLISHED' },
    { id: 'f12-10', hotelName: 'InterContinental Phú Quốc Long Beach Resort', area: 'Miền Nam', province: 'Phú Quốc', minPrice: 4100000, status: 'PUBLISHED' },
    // 2 Commit (unverified quota -> must show 'Chưa có chỉ tiêu', never balance 0)
    { id: 'f12-11', hotelName: 'Namia River Retreat Hội An', area: 'Miền Trung', province: 'Quảng Nam', minPrice: 5200000, status: 'PUBLISHED' },
    { id: 'f12-12', hotelName: 'Silk Path Grand Huế', area: 'Miền Trung', province: 'Huế', minPrice: 1950000, status: 'PUBLISHED' }
  ];
}

test('v6.8.26 [1]: Voucher – Commit catalog includes all 12 fixed hotels (10 Top Account + 2 Commit) + File Chuẩn Voucher table hotels, 1 facility = 1 card, no fabricated labels', async () => {
  const {
    createBenchmarkHub,
    resolveVoucherCatalogHotelsWithFundGroups,
    resolveVoucherCommitQuotaMeta,
    VOUCHER_COMMIT_SECTION_TITLE
  } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));
  const { FIXED_12_VOUCHER_COMMIT_HOTELS } = await import(__pUrl('src', 'utils', 'VoucherCatalogManager.js'));

  assert.equal(VOUCHER_COMMIT_SECTION_TITLE, 'Voucher – Commit');
  assert.equal(FIXED_12_VOUCHER_COMMIT_HOTELS.length, 12);

  const fixed12 = makeFixed12SampleHotels();
  const realVoucherHotel = {
    id: 'h-voucher-sheet1',
    hotelName: 'Resort Voucher File Chuẩn',
    area: 'Miền Trung',
    province: 'Đà Nẵng',
    minPrice: 2300000,
    status: 'PUBLISHED',
    programs: [{ title: 'Bảng giá Voucher 2026', expired: false }]
  };
  const regularHotel = {
    id: 'h-regular-no-voucher',
    hotelName: 'Khách sạn Thường Không Voucher',
    area: 'Miền Bắc',
    province: 'Hà Nội',
    minPrice: 1400000,
    status: 'PUBLISHED',
    programs: [{ title: 'Bảng giá hợp đồng 2026', expired: false }]
  };
  // Duplicate ID must collapse to 1 card per facility
  const dupNamia = { ...fixed12[10] };

  const allInput = [...fixed12, dupNamia, realVoucherHotel, regularHotel];
  const resolved = resolveVoucherCatalogHotelsWithFundGroups(allInput, null, { isStaff: false, nowDate: '2026-12-22' });
  assert.equal(resolved.length, 13, 'Must include exact 12 fixed hotels + 1 real Voucher table hotel, deduping duplicates and excluding regular hotel');
  assert.equal(resolved.some((h) => h.id === 'h-regular-no-voucher'), false);

  // Top Account NEVER counts toward Commit quota
  for (let i = 0; i < 10; i++) {
    const meta = resolveVoucherCommitQuotaMeta(fixed12[i]);
    assert.equal(meta.group, 'top_account', `${fixed12[i].hotelName} must be top_account`);
    assert.equal(meta.countsTowardCommitQuota, false, `${fixed12[i].hotelName} must NEVER count toward Commit quota`);
    assert.equal(meta.quotaLabel, '');
  }

  // Namia & Silk Path Huế are Commit and show 'Chưa có chỉ tiêu' when unverified
  for (const commitHotel of [fixed12[10], fixed12[11]]) {
    const meta = resolveVoucherCommitQuotaMeta(commitHotel);
    assert.equal(meta.group, 'commit');
    assert.equal(meta.countsTowardCommitQuota, true);
    assert.equal(meta.quotaLabel, 'Chưa có chỉ tiêu');
  }

  // Render BenchmarkHub DOM and verify title, 1-card-per-facility, quota labels & Rule [4.4] truthfulness
  await withDomWindow('https://ctv.timestravel.vn/', async (win) => {
    win.innerWidth = 1280;
    const host = win.document.createElement('section');
    win.document.body.appendChild(host);

    const hub = createBenchmarkHub(host, {
      loadDetail: async (id) => ({ id, hotelName: id, programs: [] })
    });
    hub.setData({
      hotels: allInput,
      siteContent: { design: { voucherCatalog: { includedIds: [], excludedIds: [] } }, deals: [], inventory: [], landtours: [], tickets: [] }
    });
    hub.setTab('voucher');

    const titleEl = host.querySelector('[data-tt-scope="voucher"] [data-tt-slot="sec-title"]');
    assert.ok(titleEl, 'Voucher – Commit section heading must render');
    assert.equal(titleEl.textContent, 'Voucher – Commit (13 khách sạn)');

    const leftCards = [...host.querySelectorAll('.tt-split-left [data-tt-hotel-card]')];
    const rightRows = [...host.querySelectorAll('.tt-split-right .tt-vc-row')];
    assert.equal(leftCards.length, 13, 'Left pane must render 1 card per facility (13 total, no duplicates)');
    assert.equal(rightRows.length, 13, 'Right pane must render 1 row per facility (13 total, no duplicates)');

    // Top Account rows have data-tt-commit-quota-counted="0" and no fabricated Commit/Voucher badge
    const parkHyattRow = host.querySelector('.tt-vc-row[data-tt-entity-id="f12-01"]');
    assert.ok(parkHyattRow);
    assert.equal(parkHyattRow.getAttribute('data-tt-commit-quota-counted'), '0');
    assert.doesNotMatch(parkHyattRow.textContent, /\bCommit\b|\bVoucher\b/, 'Must not fabricate Commit/Voucher badge when source specialTypes is empty');

    // Namia & Silk Path Huế rows show 'Chưa có chỉ tiêu' and never fabricate 0 balance
    for (const cid of ['f12-11', 'f12-12']) {
      const row = host.querySelector(`.tt-vc-row[data-tt-entity-id="${cid}"]`);
      assert.ok(row, `Row for ${cid} must exist`);
      assert.equal(row.getAttribute('data-tt-commit-quota-counted'), '1');
      assert.match(row.textContent, /Chưa có chỉ tiêu/);
      assert.doesNotMatch(row.textContent, /Số dư\s*0|Còn\s*0/i);
    }

    // Clicking a card opens that hotel's detail view directly
    host.querySelector('.tt-vc-row[data-tt-entity-id="f12-11"]').click();
    assert.equal(hub.getState().selectedId, 'f12-11');
  });
});

test('v6.8.26 [2]: /api/voucher-catalog GET & POST expose sectionTitle="Voucher – Commit" and fixed12Count=12 with Zero-Wipe preservation', async () => {
  const { onRequestGet, onRequestPost } = await import(__pUrl('functions', 'api', 'voucher-catalog.js'));
  const { signRs256Jwt, clearEdgeAuthCachesForTest } = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  clearEdgeAuthCachesForTest();

  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicJwk = publicKey.export({ format: 'jwk' });
  publicJwk.kid = 'kid-v6826-vc';
  publicJwk.alg = 'RS256';
  publicJwk.use = 'sig';

  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: privatePem,
    CTV_VAULT_KEY: 'vk_v6826_test'
  };

  const baseDesign = {
    designRev: 10,
    homeBanners: [{ id: 'b1', title: 'Keep Me' }],
    voucherCatalog: { includedIds: ['f12-01'], excludedIds: [] }
  };

  const patches = [];
  const fetcher = async (url, init = {}) => {
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200 });
    }
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-v6826' }), { status: 200 });
    }
    if (url.endsWith('/portal_public/design') && method === 'GET') {
      return new Response(JSON.stringify({
        fields: { json: { stringValue: JSON.stringify(baseDesign) } }
      }), { status: 200 });
    }
    if (method === 'PATCH') {
      patches.push({ url, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  };

  // GET metadata
  const getRes = await onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', { method: 'GET' }),
    env,
    fetcher
  });
  assert.equal(getRes.status, 200);
  const getData = await getRes.json();
  assert.equal(getData.ok, true);
  assert.equal(getData.sectionTitle, 'Voucher – Commit');
  assert.equal(getData.fixed12Count, 12);
  assert.deepEqual(getData.voucherCatalog.includedIds, ['f12-01']);
  assert.equal(patches.length, 0, 'GET must never write to Firestore');

  // POST metadata + Zero-Wipe preservation
  const now = Math.floor(Date.now() / 1000);
  const idToken = await signRs256Jwt({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: 'uid-super-v6826',
    email: 'book.timestravel@gmail.com',
    iat: now - 10,
    exp: now + 3600
  }, privatePem, { kid: publicJwk.kid });

  const postRes = await onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/voucher-catalog', {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ includedIds: ['f12-01', 'f12-11'], excludedIds: [] })
    }),
    env,
    fetcher
  });
  assert.equal(postRes.status, 200);
  const postData = await postRes.json();
  assert.equal(postData.ok, true);
  assert.equal(postData.sectionTitle, 'Voucher – Commit');
  assert.equal(postData.fixed12Count, 12);
  assert.equal(patches.length, 2);
  const writtenDesign = JSON.parse(patches[0].body.fields.json.stringValue);
  assert.deepEqual(writtenDesign.homeBanners, baseDesign.homeBanners, 'Zero-Wipe must preserve sibling homeBanners');
});

test('v6.8.26 [3]: Zero-Emoji guard across all 3 owned files', () => {
  const emojiRx = /\p{Extended_Pictographic}/u;
  const owned = [
    __pRepo('src', 'views', 'BenchmarkHub.js'),
    __pRepo('functions', 'api', 'voucher-catalog.js'),
    __pRepo('tests', 'v6826_voucher_commit.test.cjs')
  ];
  for (const fp of owned) {
    const src = fs.readFileSync(fp, 'utf8');
    const m = src.match(emojiRx);
    assert.equal(m, null, `Disallowed emoji found in ${fp}: ${m ? m[0] : ''}`);
  }
});
