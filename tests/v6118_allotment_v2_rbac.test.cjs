'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo: __pRepo, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');

const { Window } = __pHappyDom();

function mountDom(url = 'https://ctv.timestravel.vn/#hub', width = 390) {
  const win = new Window({ url, width, height: 844 });
  const keys = ['window', 'document', 'navigator', 'HTMLElement', 'Node', 'Event', 'CustomEvent', 'requestAnimationFrame'];
  const prev = new Map();
  for (const k of keys) prev.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  const setG = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  setG('window', win);
  setG('document', win.document);
  setG('navigator', win.navigator);
  setG('HTMLElement', win.HTMLElement);
  setG('Node', win.Node);
  setG('Event', win.Event);
  setG('CustomEvent', win.CustomEvent);
  setG('requestAnimationFrame', (cb) => setTimeout(cb, 0));
  const cleanup = () => {
    for (const [k, d] of prev.entries()) {
      if (d) Object.defineProperty(globalThis, k, d);
      else delete globalThis[k];
    }
    try { win.close(); } catch (_) {}
  };
  return { win, doc: win.document, cleanup };
}

function makeFsField(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(makeFsField) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) fields[k] = makeFsField(v);
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function makeFsDoc(name, obj) {
  const fields = {};
  for (const [k, v] of Object.entries(obj || {})) fields[k] = makeFsField(v);
  return { name, fields };
}

async function makeSignedEdgeCookie(env, payload) {
  const edgeAuth = await import(__pUrl('functions', '_lib', 'edgeAuth.js'));
  const secret = env.SESSION_HMAC_SECRET || env.FB_SA_PRIVATE_KEY;
  const nowSec = Math.floor(Date.now() / 1000);
  const token = await edgeAuth.signHmacToken({ epoch: 1, iat: nowSec, exp: nowSec + 3600, ...payload }, secret);
  return `${edgeAuth.SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`;
}

test('v6.11.8 #7 [1/6]: Fixture 2/0/2 across 3 nights + another occasion fund with middle-night stock MUST NEVER cross-pool; unverified room stays inquiryOnly alongside verified room in 1 (hotelId+fundId) card', async () => {
  const {
    buildAllotmentCardsV2,
    filterCtvSellableAllotment,
    extractAllotmentOccasions
  } = await import(__pUrl('src', 'AllotmentEngine.js'));

  const funds = [
    // Fund 1 (same hotelId + fundId split across two input docs for 2 room categories -> MUST merge into 1 card)
    {
      fundId: 'fund_30_4',
      hotelId: 'ks_marriott',
      hotelName: 'Marriott Non Nước 5*',
      roomType: 'Deluxe Ocean',
      occasionLabel: '30/4',
      ctvVisible: true,
      nights: [
        { date: '2027-04-30', roomType: 'Deluxe Ocean', available: 2, status: 'AVAILABLE', ctvPriceVnd: 4100000 },
        { date: '2027-05-01', roomType: 'Deluxe Ocean', available: 0, status: 'SOLD_OUT', ctvPriceVnd: 4100000 },
        { date: '2027-05-02', roomType: 'Deluxe Ocean', available: 2, status: 'AVAILABLE', ctvPriceVnd: 4100000 }
      ]
    },
    {
      fundId: 'fund_30_4',
      hotelId: 'ks_marriott',
      hotelName: 'Marriott Non Nước 5*',
      roomType: 'Premier Suite',
      occasionLabel: '30/4',
      ctvVisible: true,
      nights: [
        { date: '2027-04-30', roomType: 'Premier Suite', available: null, status: 'NEED_SALES_CHECK', ctvPriceVnd: null },
        { date: '2027-05-01', roomType: 'Premier Suite', available: null, status: 'NEED_SALES_CHECK', ctvPriceVnd: null },
        { date: '2027-05-02', roomType: 'Premier Suite', available: null, status: 'NEED_SALES_CHECK', ctvPriceVnd: null }
      ]
    },
    // Fund 2 (SAME hotel, DIFFERENT fundId/occasion) has plenty of rooms on the middle night 2027-05-01!
    {
      fundId: 'fund_other_batch',
      hotelId: 'ks_marriott',
      hotelName: 'Marriott Non Nước 5*',
      roomType: 'Deluxe Ocean',
      occasionLabel: '', // missing -> MUST map to 'Khác'
      ctvVisible: true,
      nights: [
        { date: '2027-05-01', roomType: 'Deluxe Ocean', available: 6, status: 'AVAILABLE', ctvPriceVnd: 3900000 }
      ]
    }
  ];

  // 1) Occasion chips: 'Tất cả', '30/4', 'Khác' (NEVER defaults unlabeled fund to 'Ngày thường')
  const occs = extractAllotmentOccasions(funds, { isStaff: false });
  assert.deepEqual(occs.map((o) => o.label), ['Tất cả', '30/4', 'Khác']);

  // 2) Card grouping by (hotelId + fundId): 2 cards total (fund_30_4 merged into 1 card with 2 roomGroups; fund_other_batch separate)
  const cardsBrowse = buildAllotmentCardsV2(funds, { isStaff: false, filterOccasion: 'all' });
  assert.equal(cardsBrowse.length, 2, 'Two docs sharing (ks_marriott + fund_30_4) must merge into 1 card');

  const card304 = cardsBrowse.find((c) => c.fundId === 'fund_30_4');
  assert.equal(card304.compositeKey, 'ks_marriott__fund_30_4');
  assert.equal(card304.roomGroups.length, 2, '1 card must hold both roomGroups vertically');
  const rgDeluxe = card304.roomGroups.find((rg) => rg.roomType === 'Deluxe Ocean');
  const rgSuite = card304.roomGroups.find((rg) => rg.roomType === 'Premier Suite');
  assert.equal(rgDeluxe.directSellable, true, 'Verified Deluxe Ocean roomGroup must remain directSellable in browse mode');
  assert.equal(rgDeluxe.inquiryOnly, false);
  assert.equal(rgSuite.directSellable, false, 'Unverified Premier Suite must NOT be directSellable');
  assert.equal(rgSuite.inquiryOnly, true, 'Unverified Premier Suite must be inquiryOnly (Hỏi Sales)');

  const cardOther = cardsBrowse.find((c) => c.fundId === 'fund_other_batch');
  assert.equal(cardOther.occasionLabel, 'Khác');
  assert.equal(cardOther.occasionType, 'other');

  // 3) Strict 3-night stay check (2027-04-30 -> 2027-05-03):
  //    Fixture 2/0/2 has 0 rooms on middle night 2027-05-01; fund_other_batch has 6 rooms on 2027-05-01.
  //    MUST NOT cross-pool across funds/occasions or room types!
  const cardsStay3 = buildAllotmentCardsV2(funds, {
    isStaff: false,
    checkIn: '2027-04-30',
    checkOut: '2027-05-03',
    roomsNeeded: 1
  });
  assert.equal(
    cardsStay3.every((c) => c.directSellable === false),
    true,
    'Neither fund can be directSellable for 3-night stay 2/0/2 (ZERO cross-fund pooling)'
  );
  const sellableStay3 = filterCtvSellableAllotment(cardsBrowse, {
    checkIn: '2027-04-30',
    checkOut: '2027-05-03',
    roomsNeeded: 1,
    keepInquiryOnly: false
  });
  assert.equal(sellableStay3.length, 0, 'filterCtvSellableAllotment must reject 2/0/2 across 3 nights without borrowing middle night from another fund');

  // 4) Single-night stay on 2027-05-01 (checkout 2027-05-02): ONLY fund_other_batch qualifies, fund_30_4 does not
  const sellableMid = filterCtvSellableAllotment(cardsBrowse, {
    checkIn: '2027-05-01',
    checkOut: '2027-05-02',
    roomsNeeded: 2,
    keepInquiryOnly: false
  });
  assert.equal(sellableMid.length, 1);
  assert.equal(sellableMid[0].fundId, 'fund_other_batch');
});

test('v6.11.8 #7 [2/6]: Dual-Read Fail-Closed prevents ctvVisible leak across 2 hotels sharing same fundId & defaults new funds OFF; catalog-edge paginates 300x2', async () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    CTV_VAULT_KEY: 'vault-v6118',
    SESSION_HMAC_SECRET: 'test-edge-secret-v6118-32bytes-min!!',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };

  const catalogEdge = await import(__pUrl('functions', 'api', 'catalog-edge.js'));
  catalogEdge.clearCatalogEdgeCacheForTest();

  // Visibility page 1 + page 2 (testing nextPageToken pagination pageSize=300, maxPages=2)
  const visPage1 = [
    // Legacy doc keyed by bare fundId='tet_shared', tied to hotelId='ks_alpha'
    makeFsDoc('projects/timestravelctv/databases/(default)/documents/portal_allotment_visibility/tet_shared', {
      fundId: 'tet_shared',
      hotelId: 'ks_alpha',
      hotelName: 'Alpha Beach Resort',
      ctvVisible: true,
      occasionLabel: 'Tết Dương',
      ctvNote: 'Chỉ mở cho Alpha'
    })
  ];
  const visPage2 = [
    // Composite doc on page 2 for ks_gamma__fund_p2
    makeFsDoc('projects/timestravelctv/databases/(default)/documents/portal_allotment_visibility/ks_gamma__fund_p2', {
      compositeKey: 'ks_gamma__fund_p2',
      hotelId: 'ks_gamma',
      fundId: 'fund_p2',
      ctvVisible: true,
      occasionLabel: 'Hè'
    })
  ];

  const rawFunds = [
    // 1. Alpha with legacy fundId='tet_shared' -> matches legacy doc hotelId -> VISIBLE!
    {
      fundId: 'tet_shared',
      hotelId: 'ks_alpha',
      hotelName: 'Alpha Beach Resort',
      netPrice: 2100000,
      internalNote: 'SECRET_ALPHA_NOTE',
      nights: [
        { date: '2027-06-10', roomType: 'Deluxe', available: 4, status: 'AVAILABLE', ctvPriceVnd: 2900000, sold: 3, held: 1, netPrice: 2100000 }
      ]
    },
    // 2. Beta ALSO uses fundId='tet_shared' (collision!) and even has rawFund.ctvVisible=true -> MUST stay HIDDEN (Fail-Closed)!
    {
      fundId: 'tet_shared',
      hotelId: 'ks_beta',
      hotelName: 'Beta City Hotel',
      ctvVisible: true, // MUST BE IGNORED!
      nights: [
        { date: '2027-06-10', roomType: 'Superior', available: 5, status: 'AVAILABLE', ctvPriceVnd: 1900000 }
      ]
    },
    // 3. Brand new synced fund with NO visibility doc (even with rawFund.ctvVisible=true) -> MUST default OFF!
    {
      fundId: 'fund_brand_new',
      hotelId: 'ks_new',
      hotelName: 'Brand New Resort',
      ctvVisible: true, // MUST BE IGNORED!
      nights: [
        { date: '2027-06-10', roomType: 'Villa', available: 3, status: 'AVAILABLE', ctvPriceVnd: 6500000 }
      ]
    },
    // 4. Gamma matched via page 2 composite key ks_gamma__fund_p2 -> VISIBLE with occasion 'Hè'!
    {
      fundId: 'fund_p2',
      hotelId: 'ks_gamma',
      hotelName: 'Gamma Retreat',
      nights: [
        { date: '2027-06-15', roomType: 'Garden', available: 2, status: 'AVAILABLE', ctvPriceVnd: 2500000 }
      ]
    }
  ];

  const visUrls = [];
  const mockFetcher = async (url) => {
    const s = String(url);
    if (s.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (s.includes('portal_public/allotment_sync_status')) {
      return new Response(JSON.stringify(makeFsDoc('sync', { ok: true, lastSuccessAt: '2027-06-01T08:00:00Z', fundCount: 4 })), { status: 200 });
    }
    if (s.includes('portal_allotment_visibility')) {
      visUrls.push(s);
      if (s.includes('pageToken=tok-page-2')) {
        return new Response(JSON.stringify({ documents: visPage2 }), { status: 200 });
      }
      return new Response(JSON.stringify({ documents: visPage1, nextPageToken: 'tok-page-2' }), { status: 200 });
    }
    if (s.includes('portal_allotment_ctv') || s.includes('portal_allotment_staff')) {
      const docs = rawFunds.map((f, i) => makeFsDoc(`col/${f.hotelId}_${f.fundId}_${i}`, {
        fundId: f.fundId,
        hotelId: f.hotelId,
        json: JSON.stringify(f),
        internalNote: f.internalNote || ''
      }));
      return new Response(JSON.stringify({ documents: docs }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const ctvCookie = await makeSignedEdgeCookie(env, { uid: 'ctv-99', group: 'ctv' });
  const resp = await catalogEdge.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=allotment_v2', { headers: { Cookie: ctvCookie } }),
    env,
    fetcher: mockFetcher
  });
  assert.equal(resp.status, 200);
  const json = await resp.json();

  // Pagination verified: pageSize=300 and followed pageToken=tok-page-2
  assert.ok(visUrls.some((u) => u.includes('pageSize=300')), 'Must request pageSize=300 for portal_allotment_visibility');
  assert.ok(visUrls.some((u) => u.includes('pageToken=tok-page-2')), 'Must follow nextPageToken to page 2');

  // Dual-Read Fail-Closed verified: ONLY ks_alpha & ks_gamma visible; ks_beta (same fundId!) and ks_new (no doc) HIDDEN!
  const returnedHotelIds = json.funds.map((f) => f.hotelId).sort();
  assert.deepEqual(returnedHotelIds, ['ks_alpha', 'ks_gamma']);

  const alpha = json.funds.find((f) => f.hotelId === 'ks_alpha');
  assert.equal(alpha.occasionLabel, 'Tết Dương');
  const serialized = JSON.stringify(json.funds);
  assert.equal(serialized.includes('SECRET_ALPHA_NOTE'), false, 'CTV payload MUST NOT leak internalNote');
  assert.equal(serialized.includes('2100000'), false, 'CTV payload MUST NOT leak NET price');
  assert.equal(serialized.includes('"sold"'), false, 'CTV payload MUST NOT leak sold count');
  assert.equal(serialized.includes('"held"'), false, 'CTV payload MUST NOT leak held count');

  const gamma = json.funds.find((f) => f.hotelId === 'ks_gamma');
  assert.equal(gamma.occasionLabel, 'Hè');
});

test('v6.11.8 #7 [3/6]: catalog-writeback.js enforces HARD 403 ALLOTMENT_VISIBILITY_FORBIDDEN for Sales/Accountant/Manager/CTV/Persona while allowing Founder/Admin/Product & purging Edge Cache', async () => {
  const wbMod = await import(__pUrl('functions', 'api', 'catalog-writeback.js'));

  const makePost = (bodyObj, extraHeaders = {}) => new Request('https://ctv.timestravel.vn/api/catalog-writeback', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer hdr.payload.sig',
      ...extraHeaders
    },
    body: JSON.stringify(bodyObj)
  });

  const makeEnv = (kvWrites) => ({
    FIREBASE_PROJECT_ID: 'timestravelctv',
    TT_ALLOW_MEDIA_NO_SA_TEST: '1',
    TT_SEC_KV: { async put(k, v) { kvWrites.push({ k, v }); } }
  });

  // 1) Blocked roles on update_allotment_visibility -> HARD 403 ALLOTMENT_VISIBILITY_FORBIDDEN
  const forbiddenRoles = [
    { label: 'sales', email: 'sales08@timestravel.vn', adminDoc: { active: true, staffRole: 'sales' } },
    { label: 'accountant', email: 'kt@timestravel.vn', adminDoc: { active: true, staffRole: 'accountant' } },
    { label: 'manager_non_product', email: 'smhn@timestravel.vn', adminDoc: { active: true, staffRole: 'manager' } },
    { label: 'ctv', email: 'ctv123@gmail.com', adminDoc: null }
  ];

  for (const tc of forbiddenRoles) {
    const kvWrites = [];
    let fsWriteCount = 0;
    const res = await wbMod.onRequestPost({
      request: makePost({
        action: 'update_allotment_visibility',
        hotelId: 'ks_mnn',
        fundId: 'f_tet',
        ctvVisible: true,
        occasionLabel: 'Tết Âm'
      }),
      env: makeEnv(kvWrites),
      saToken: 'mock-sa',
      fetcher: async () => { fsWriteCount += 1; return new Response('{}', { status: 200 }); },
      verifyFn: async () => ({ uid: `u-${tc.label}`, email: tc.email }),
      loadAdminFn: async () => tc.adminDoc
    });
    assert.equal(res.status, 403, `Role ${tc.label} MUST be blocked with HTTP 403`);
    const j = await res.json();
    assert.equal(j.ok, false);
    assert.equal(j.error, 'ALLOTMENT_VISIBILITY_FORBIDDEN', `Role ${tc.label} MUST receive ALLOTMENT_VISIBILITY_FORBIDDEN`);
    assert.equal(fsWriteCount, 0, `Blocked role ${tc.label} MUST perform 0 Firestore writes`);
  }

  // 2) Pilot Persona preview header MUST also be blocked 403
  const personaRes = await wbMod.onRequestPost({
    request: makePost(
      { action: 'update_allotment_visibility', hotelId: 'ks_mnn', fundId: 'f_tet', ctvVisible: true },
      { 'X-TT-Pilot-Persona': 'sales' }
    ),
    env: makeEnv([]),
    saToken: 'mock-sa',
    verifyFn: async () => ({ uid: 'u-founder', email: 'book.timestravel@gmail.com', isSuperAdmin: true }),
    loadAdminFn: async () => ({ active: true, staffRole: 'super_admin' })
  });
  assert.equal(personaRes.status, 403);
  assert.equal((await personaRes.json()).error, 'ALLOTMENT_VISIBILITY_FORBIDDEN');

  // 3) Allowed roles: Founder & Phòng Sản phẩm (product_staff) -> 200 OK, writes composite key `${hotelId}__${fundId}`, purges cache immediately
  for (const allowed of [
    { email: 'book.timestravel@gmail.com', adminDoc: { active: true, staffRole: 'super_admin' }, isSuperAdmin: true },
    { email: 'sp@timestravel.vn', adminDoc: { active: true, staffRole: 'product_staff' }, isSuperAdmin: false },
    { email: 'ops.sp@timestravel.vn', adminDoc: { active: true, staffRole: 'ops_product' }, isSuperAdmin: false }
  ]) {
    const kvWrites = [];
    const fsPatches = [];
    const res = await wbMod.onRequestPost({
      request: makePost({
        action: 'update_allotment_visibility',
        hotelId: 'ks_mnn',
        fundId: 'f_tet',
        hotelName: 'Marriott Non Nước 5*',
        ctvVisible: true,
        occasionLabel: 'Tết Dương'
      }),
      env: makeEnv(kvWrites),
      saToken: 'mock-sa',
      fetcher: async (url, init = {}) => {
        fsPatches.push({ url: String(url), method: init.method || 'GET', body: init.body || '' });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
      verifyFn: async () => ({ uid: 'u-ok', email: allowed.email, isSuperAdmin: allowed.isSuperAdmin }),
      loadAdminFn: async () => allowed.adminDoc
    });
    assert.equal(res.status, 200, `${allowed.email} must succeed with 200`);
    const j = await res.json();
    assert.equal(j.ok, true);
    assert.equal(j.compositeKey, 'ks_mnn__f_tet');
    assert.equal(j.ctvVisible, true);
    assert.equal(j.occasionLabel, 'Tết Dương');
    assert.equal(j.cachePurged, true);
    assert.ok(fsPatches.some((p) => p.url.includes('portal_allotment_visibility/ks_mnn__f_tet') && p.method === 'PATCH'));
    assert.ok(kvWrites.some((x) => x.k === 'catalog_edge_epoch:v1'), 'Must bump Edge KV cache epoch immediately');
  }
});

test('v6.11.8 #7 [4/6]: catalog-writeback.js action=update_allotment_notes allows Sales to save internalNote & ctvNote but HARD BLOCKS ctvVisible/occasionLabel tampering & blocks CTV', async () => {
  const wbMod = await import(__pUrl('functions', 'api', 'catalog-writeback.js'));
  const makePost = (bodyObj) => new Request('https://ctv.timestravel.vn/api/catalog-writeback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer hdr.payload.sig' },
    body: JSON.stringify(bodyObj)
  });

  // 1) Sales saves internalNote + ctvNote cleanly
  const fsPatches = [];
  const kvWrites = [];
  const okRes = await wbMod.onRequestPost({
    request: makePost({
      action: 'update_allotment_notes',
      hotelId: 'ks_mnn',
      fundId: 'f_tet',
      internalNote: 'Ưu tiên đoàn 10 phòng',
      ctvNote: 'Áp dụng từ 2 đêm'
    }),
    env: {
      FIREBASE_PROJECT_ID: 'timestravelctv',
      TT_ALLOW_MEDIA_NO_SA_TEST: '1',
      TT_SEC_KV: { async put(k, v) { kvWrites.push({ k, v }); } }
    },
    saToken: 'mock-sa',
    fetcher: async (url, init = {}) => {
      fsPatches.push({ url: String(url), method: init.method || 'GET', body: String(init.body || '') });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
    verifyFn: async () => ({ uid: 'u-sales', email: 'sales08@timestravel.vn' }),
    loadAdminFn: async () => ({ active: true, staffRole: 'sales' })
  });
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.equal(okJson.ok, true);
  assert.equal(okJson.compositeKey, 'ks_mnn__f_tet');
  const visPatch = fsPatches.find((p) => p.url.includes('portal_allotment_visibility/ks_mnn__f_tet'));
  const staffPatch = fsPatches.find((p) => p.url.includes('portal_allotment_staff/ks_mnn__f_tet'));
  assert.ok(visPatch && !visPatch.body.includes('internalNote') && !visPatch.body.includes('ctvVisible'), 'Visibility doc must NOT receive internalNote or ctvVisible');
  assert.ok(staffPatch && staffPatch.body.includes('internalNote'), 'Staff doc must store internalNote');
  assert.ok(kvWrites.some((x) => x.k === 'catalog_edge_epoch:v1'));

  // 2) Sales trying to smuggle ctvVisible or occasionLabel through update_allotment_notes -> 403 ALLOTMENT_VISIBILITY_FORBIDDEN!
  for (const sneaky of [
    { action: 'update_allotment_notes', hotelId: 'ks_mnn', fundId: 'f_tet', ctvNote: 'ok', ctvVisible: true },
    { action: 'update_allotment_notes', hotelId: 'ks_mnn', fundId: 'f_tet', ctvNote: 'ok', occasionLabel: 'Tết Âm' }
  ]) {
    const badRes = await wbMod.onRequestPost({
      request: makePost(sneaky),
      env: { FIREBASE_PROJECT_ID: 'timestravelctv', TT_ALLOW_MEDIA_NO_SA_TEST: '1' },
      saToken: 'mock-sa',
      verifyFn: async () => ({ uid: 'u-sales', email: 'sales08@timestravel.vn' }),
      loadAdminFn: async () => ({ active: true, staffRole: 'sales' })
    });
    assert.equal(badRes.status, 403);
    assert.equal((await badRes.json()).error, 'ALLOTMENT_VISIBILITY_FORBIDDEN');
  }

  // 3) CTV trying to call update_allotment_notes -> 403 FORBIDDEN
  const ctvRes = await wbMod.onRequestPost({
    request: makePost({ action: 'update_allotment_notes', hotelId: 'ks_mnn', fundId: 'f_tet', ctvNote: 'hack' }),
    env: { FIREBASE_PROJECT_ID: 'timestravelctv', TT_ALLOW_MEDIA_NO_SA_TEST: '1' },
    saToken: 'mock-sa',
    verifyFn: async () => ({ uid: 'u-ctv', email: 'ctv@gmail.com' }),
    loadAdminFn: async () => null
  });
  assert.equal(ctvRes.status, 403);
});

test('v6.11.8 #7 [5/6]: BenchmarkHub renders 3-role UI (CTV clean vertical roomGroups + Xem thêm N đêm; Sales full table + notes without toggle; Founder/SP toggle + Dịp áp dụng)', async (t) => {
  const dom = mountDom('https://ctv.timestravel.vn/#hub', 390);
  t.after(dom.cleanup);

  const { createBenchmarkHub } = await import(__pUrl('src', 'views', 'BenchmarkHub.js'));

  const funds = [
    {
      fundId: 'f_summer',
      hotelId: 'ks_shilla',
      hotelName: 'Shilla Monogram Quảng Nam 5*',
      occasionLabel: 'Hè',
      ctvVisible: true,
      totalQuota: 10,
      sold: 3,
      held: 1,
      releaseDate: '2027-06-25',
      internalNote: 'Ghi chú riêng Sales',
      ctvNote: 'Hỗ trợ nhận phòng sớm',
      roomTypes: ['Deluxe Garden', 'Ocean Suite'],
      nights: [
        { date: '2027-07-01', roomType: 'Deluxe Garden', available: 6, status: 'AVAILABLE', ctvPriceVnd: 3200000, totalQuota: 10, sold: 3, held: 1 },
        { date: '2027-07-02', roomType: 'Deluxe Garden', available: 5, status: 'AVAILABLE', ctvPriceVnd: 3200000, totalQuota: 10, sold: 4, held: 1 },
        { date: '2027-07-03', roomType: 'Deluxe Garden', available: 4, status: 'AVAILABLE', ctvPriceVnd: 3200000, totalQuota: 10, sold: 5, held: 1 },
        { date: '2027-07-04', roomType: 'Deluxe Garden', available: 3, status: 'AVAILABLE', ctvPriceVnd: 3200000, totalQuota: 10, sold: 6, held: 1 },
        { date: '2027-07-05', roomType: 'Deluxe Garden', available: 2, status: 'AVAILABLE', ctvPriceVnd: 3200000, totalQuota: 10, sold: 7, held: 1 },
        { date: '2027-07-01', roomType: 'Ocean Suite', available: null, status: 'NEED_SALES_CHECK', ctvPriceVnd: null }
      ]
    },
    {
      fundId: 'f_draft_off',
      hotelId: 'ks_hyatt',
      hotelName: 'Hyatt Regency Đà Nẵng',
      occasionLabel: '',
      ctvVisible: false,
      nights: [
        { date: '2027-07-10', roomType: 'Guest Room', available: 4, status: 'AVAILABLE', ctvPriceVnd: 4500000 }
      ]
    }
  ];

  // A) CTV View
  const hostCtv = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostCtv);
  const hubCtv = createBenchmarkHub(hostCtv, {
    canViewPilotAllotment: () => false,
    canManageAllotmentVisibility: () => false,
    getCatalog: () => ({ fetchAllotmentFundsV2: async () => ({ roleScope: 'ctv', syncStatus: { ok: true }, funds }) })
  });
  hubCtv.setData({ hotels: [], siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} } });
  hubCtv.setTab('inventory');
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(hostCtv.textContent.includes('Dữ liệu minh họa'), false);
  assert.equal(hostCtv.textContent.includes('Xem quỹ'), false);
  assert.equal(hostCtv.querySelector('[data-tt-allot-stay-bar="1"]'), null);
  assert.equal(hostCtv.querySelector('[data-tt-allot-visibility-controls]'), null, 'CTV must NOT see visibility toggle or occasion editor');
  assert.equal(hostCtv.querySelectorAll('[data-tt-allot-fund]').length, 1, 'CTV must only see published Shilla card');

  const shillaCard = hostCtv.querySelector('[data-tt-allot-fund="f_summer"]');
  assert.equal(shillaCard.querySelectorAll('.tt-allotv2-hotel').length, 1, 'Hotel name shown exactly ONCE per card');
  const rgs = shillaCard.querySelectorAll('[data-tt-allot-room-group]');
  assert.equal(rgs.length, 1, 'T30-M03: CTV hides unverified NEED_SALES_CHECK Ocean Suite and renders only verified Deluxe Garden');
  const rgDeluxeEl = shillaCard.querySelector('[data-tt-allot-room-group="Deluxe Garden"]');
  const rgSuiteEl = shillaCard.querySelector('[data-tt-allot-room-group="Ocean Suite"]');
  assert.equal(rgDeluxeEl.querySelectorAll('.tt-allotv2-night-row').length, 3, 'Deluxe Garden collapses to first 3 nights');
  assert.equal(rgSuiteEl, null, 'Unverified NEED_SALES_CHECK Ocean Suite must be hidden on CTV view');

  // Click "Xem thêm 2 đêm" expands right inside the card!
  const expBtn = rgDeluxeEl.querySelector('[data-tt-allot-toggle-rg="Deluxe Garden"]');
  assert.equal(expBtn.textContent, 'Xem thêm 2 đêm');
  expBtn.click();
  assert.equal(
    hostCtv.querySelector('[data-tt-allot-room-group="Deluxe Garden"]').querySelectorAll('.tt-allotv2-night-row').length,
    5
  );
  assert.equal(hostCtv.querySelector('[data-tt-allot-toggle-rg="Deluxe Garden"]').textContent, 'Thu gọn');

  // B) Sales View: sees BOTH cards (including unpublished), BOTH roomGroups (including NEED_SALES_CHECK Ocean Suite), dual notes accordion, NO visibility toggle / occasion control
  const noteSaves = [];
  const hostSales = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostSales);
  const hubSales = createBenchmarkHub(hostSales, {
    canViewPilotAllotment: () => true,
    canManageAllotmentVisibility: () => false,
    onSaveAllotmentNotes: async (fid, payload, fundObj) => { noteSaves.push({ fid, payload, hotelId: fundObj?.hotelId }); },
    getCatalog: () => ({ fetchAllotmentFundsV2: async () => ({ roleScope: 'staff', syncStatus: { ok: true }, funds }) })
  });
  hubSales.setData({ hotels: [], siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} } });
  hubSales.setTab('inventory');
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(hostSales.querySelectorAll('[data-tt-allot-fund]').length, 2, 'Sales sees both published and unpublished funds');
  assert.equal(hostSales.querySelector('[data-tt-allot-fund="f_summer"]').querySelectorAll('[data-tt-allot-room-group]').length, 2, 'Sales sees both verified Deluxe Garden and unverified Ocean Suite');
  assert.ok(hostSales.querySelector('[data-tt-allot-room-group="Ocean Suite"] [data-tt-allot-rg-inquiry-badge="1"]'), 'Sales keeps Chỉ Hỏi Sales badge on unverified roomGroup');
  assert.equal(hostSales.querySelector('[data-tt-allot-visibility-controls]'), null, 'Sales MUST NOT see Hiển thị CTV toggle or Dịp áp dụng control');
  assert.match(hostSales.textContent, /Hạn nhả/);
  assert.match(hostSales.textContent, /Ghi chú nội bộ · CTV không thấy/);
  assert.match(hostSales.textContent, /Lưu ý cho CTV · Không bắt buộc/);
  hostSales.querySelector('[data-tt-allot-internal-note="f_summer"]').value = 'Sales ghi chú mới';
  hostSales.querySelector('[data-tt-allot-save-notes="f_summer"]').click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(noteSaves.length, 1);
  assert.equal(noteSaves[0].hotelId, 'ks_shilla');
  assert.equal(noteSaves[0].payload.internalNote, 'Sales ghi chú mới');

  // C) Founder / Phòng SP View: sees Hiển thị CTV toggle + Dịp áp dụng selector right next to it
  const configCalls = [];
  const hostAdmin = dom.doc.createElement('div');
  dom.doc.body.appendChild(hostAdmin);
  const hubAdmin = createBenchmarkHub(hostAdmin, {
    canViewPilotAllotment: () => true,
    canManageAllotmentVisibility: () => true,
    onUpdateAllotmentConfig: async (fundDoc, patch) => {
      configCalls.push({ hotelId: fundDoc.hotelId, fundId: fundDoc.fundId, patch });
      return { ok: true, ...patch };
    },
    getCatalog: () => ({ fetchAllotmentFundsV2: async () => ({ roleScope: 'staff', syncStatus: { ok: true }, funds }) })
  });
  hubAdmin.setData({ hotels: [], siteContent: { design: { heroEnabled: false }, deals: [], inventory: [], landtours: [], tickets: [], incentives: {} } });
  hubAdmin.setTab('inventory');
  await new Promise((r) => setTimeout(r, 30));

  assert.ok(hostAdmin.querySelector('[data-tt-allot-vis-toggle="f_draft_off"]'));
  assert.ok(hostAdmin.querySelector('[data-tt-allot-occasion-select="f_draft_off"]'));

  // Toggle Hiển thị CTV ON for f_draft_off
  hostAdmin.querySelector('[data-tt-allot-vis-toggle="f_draft_off"]').click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(configCalls.length, 1);
  assert.deepEqual(configCalls[0], { hotelId: 'ks_hyatt', fundId: 'f_draft_off', patch: { ctvVisible: true } });

  // Change Dịp áp dụng to 'Tết Âm' for f_draft_off
  const occSel = hostAdmin.querySelector('[data-tt-allot-occasion-select="f_draft_off"]');
  occSel.value = 'Tết Âm';
  occSel.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(configCalls.length, 2);
  assert.deepEqual(configCalls[1], { hotelId: 'ks_hyatt', fundId: 'f_draft_off', patch: { occasionLabel: 'Tết Âm' } });

  // Reset Dịp áp dụng back to 'Khác' -> MUST persist explicit 'Khác' so reload overrides Sheet default
  occSel.value = '';
  occSel.dispatchEvent(new dom.win.Event('change', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(configCalls.length, 3);
  assert.deepEqual(configCalls[2], { hotelId: 'ks_hyatt', fundId: 'f_draft_off', patch: { occasionLabel: 'Khác' } });
});

test('v6.11.8 #7 [7/7 Verifier R1 Regression]: sanitizeCtvAllotmentExport preserves ctvPriceVnd & strips releaseDate; dual legacy+composite docs never duplicate nights', async () => {
  const { pathToFileURL } = require('node:url');
  const { sanitizeCtvAllotmentExport, buildAllotmentCardsV2, normalizeAllotmentOccasion } = await import(pathToFileURL(__pRepo('src', 'AllotmentEngine.js')).href);
  const safe = sanitizeCtvAllotmentExport({
    hotelId: 'ks_marriott',
    fundId: 'f_304',
    hotelName: 'Marriott Non Nước',
    occasionLabel: '30/4',
    ctvNote: 'Gồm ăn sáng',
    nights: [
      { date: '2027-04-30', roomType: 'Deluxe', available: 2, status: 'AVAILABLE', ctvPriceVnd: 3500000, releaseDate: '2027-04-20' }
    ]
  });
  assert.equal(safe.nights[0].ctvPriceVnd, 3500000, 'sanitizeCtvAllotmentExport MUST preserve ctvPriceVnd');
  assert.equal('releaseDate' in safe.nights[0], false, 'sanitizeCtvAllotmentExport MUST strip internal releaseDate');
  assert.equal(safe.occasionLabel, '30/4');

  // Dual legacy + composite fund docs in buildAllotmentCardsV2 must produce 1 night row, preserving price
  const cards = buildAllotmentCardsV2([
    {
      hotelId: 'ks_marriott',
      fundId: 'f_304',
      hotelName: 'Marriott Non Nước',
      ctvVisible: true,
      occasionLabel: 'Khác',
      nights: [{ date: '2027-04-30', roomType: 'Deluxe', available: 2, status: 'AVAILABLE', ctvPriceVnd: 3500000 }]
    },
    {
      hotelId: 'ks_marriott',
      fundId: 'f_304',
      hotelName: 'Marriott Non Nước',
      ctvVisible: true,
      occasionLabel: 'Khác',
      nights: [{ date: '2027-04-30', roomType: 'Deluxe', available: 2, status: 'AVAILABLE', ctvPriceVnd: null }]
    }
  ], { isStaff: false, todayIso: '2027-04-01' });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].roomGroups.length, 1);
  assert.equal(cards[0].roomGroups[0].nights.length, 1, 'Duplicate night rows must be deduplicated');
  assert.equal(cards[0].roomGroups[0].nights[0].ctvPriceVnd, 3500000, 'Merged night row must retain valid ctvPriceVnd');
  assert.equal(normalizeAllotmentOccasion('Khác').occasionLabel, 'Khác');

  // Verify BenchmarkHub.drawFunds merges bundle.visibility using vis.found (not dead matchedDocId)
  const bhSrc = fs.readFileSync(__pRepo('src', 'views', 'BenchmarkHub.js'), 'utf8');
  assert.match(bhSrc, /resolveAllotmentVisibilityEntry\(f,\s*visMap,\s*rawFunds\)/);
  assert.match(bhSrc, /if\s*\(!vis\s*\|\|\s*!vis\.found\)/);
  assert.equal(/matchedDocId/.test(bhSrc), false, 'BenchmarkHub must never check nonexistent vis.matchedDocId');
});

test('v6.11.8 #7 [6/6]: portal.css styles room group heading in terracotta #A35338 & zero emoji across owned files', () => {
  const css = fs.readFileSync(__pRepo('assets', 'portal.css'), 'utf8');
  assert.match(css, /\.tt-allotv2-rg-title\{[^}]*color:#A35338/i, 'Room group title must use #A35338');
  assert.match(css, /\.tt-allotv2-rg-dates\{[^}]*color:#64748B/i, 'Date line must use muted gray');

  const emojiRx = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{2604}\u{2606}-\u{27BF}\uFE0F]/u;
  for (const rel of [
    ['src', 'AllotmentEngine.js'],
    ['src', 'views', 'BenchmarkHub.js'],
    ['assets', 'portal.css'],
    ['functions', 'api', 'catalog-edge.js'],
    ['functions', 'api', 'catalog-writeback.js']
  ]) {
    const src = fs.readFileSync(__pRepo(...rel), 'utf8');
    assert.equal(emojiRx.test(src), false, `Zero emoji required in ${rel.join('/')}`);
  }
});
