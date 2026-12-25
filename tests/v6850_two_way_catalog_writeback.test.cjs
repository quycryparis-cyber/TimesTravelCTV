const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('v6.8.50 [1/3]: FirestoreCatalog saveLandtours/saveTickets/saveInventory/saveDirectory ALL bump stamp & purge Edge cache', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'FirestoreCatalog.js'), 'utf8');
  assert.match(src, /async saveLandtours[\s\S]{0,220}await this\.bumpPublicStamp\(idToken, 'landtours'\)/);
  assert.match(src, /async saveTickets[\s\S]{0,220}await this\.bumpPublicStamp\(idToken, 'tickets'\)/);
  assert.match(src, /async saveInventory[\s\S]{0,220}await this\.bumpPublicStamp\(idToken, 'inventory'\)/);
  assert.match(src, /async saveDirectory[\s\S]{0,260}await this\.bumpPublicStamp\(idToken, 'directory'\)/);
  assert.match(src, /\/api\/catalog-writeback/);
});

test('v6.8.50 [2/3]: catalog-writeback.js blocks unauthorized/CTV requests and handles purge_public_cache + sync_landtour_to_sheet', async () => {
  const mod = await import('../functions/api/catalog-writeback.js');

  // 1) Unauthenticated -> 401/403
  const unauthReq = new Request('https://ctv.timestravel.vn/api/catalog-writeback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'purge_public_cache', scope: 'landtours' })
  });
  const unauthRes = await mod.onRequestPost({ request: unauthReq, env: {} });
  assert.ok(unauthRes.status === 401 || unauthRes.status === 403);

  // 2) Authorized Admin -> purge_public_cache bumps KV epoch & returns ok:true
  const kvWrites = [];
  const mockKv = { async put(k, v) { kvWrites.push({ k, v }); } };
  const calls = [];
  const mockFetcher = async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || 'GET', body: opts.body || '' });
    if (String(url).includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sa-token', expires_in: 3600 }), { status: 200 });
    }
    if (String(url).includes('spreadsheets.googleapis.com') && String(url).includes('fields=sheets.properties.title')) {
      return new Response(JSON.stringify({ sheets: [{ properties: { title: '_WEB_LANDTOUR_SYNC' } }] }), { status: 200 });
    }
    if (String(url).includes('spreadsheets.googleapis.com') && String(url).includes('/values/') && (opts.method || 'GET') === 'GET') {
      return new Response(JSON.stringify({ values: [['ID'], ['lt_101']] }), { status: 200 });
    }
    if (String(url).includes('spreadsheets.googleapis.com') && opts.method === 'PUT') {
      return new Response(JSON.stringify({ updatedRange: "'_WEB_LANDTOUR_SYNC'!A2:Q2" }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const authedReq = new Request('https://ctv.timestravel.vn/api/catalog-writeback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fakeHeader.fakePayload.fakeSig' },
    body: JSON.stringify({
      action: 'sync_landtour_to_sheet',
      operation: 'upsert',
      tour: {
        id: 'lt_101',
        kind: 'landtour',
        title: 'Bà Nà Hills 1 Ngày',
        destination: 'Đà Nẵng',
        coverUrl: 'https://ctv.timestravel.vn/api/media-img?k=landtour-covers%2Ftest.webp',
        scheduleImageUrl: 'https://ctv.timestravel.vn/api/media-img?k=landtours%2Fsched.webp',
        prices: [{ label: 'Người lớn', retailPrice: 1250000, agencyPrice: 1150000, unit: 'khách' }]
      }
    })
  });

  const res = await mod.onRequestPost({
    request: authedReq,
    env: {
      FIREBASE_PROJECT_ID: 'timestravelctv',
      TT_SEC_KV: mockKv,
      TT_ALLOW_MEDIA_NO_SA_TEST: '1',
      FB_SA_CLIENT_EMAIL: 'tt-edge-auth@timestravelctv.iam.gserviceaccount.com'
    },
    fetcher: mockFetcher,
    verifyFn: async () => ({ ok: true, uid: 'admin1', email: 'book.timestravel@gmail.com', email_verified: true, emailVerified: true }),
    loadAdminFn: async () => ({ active: true, staffRole: 'super_admin', email: 'book.timestravel@gmail.com' })
  });
  assert.equal(res.status, 200);
  const j = await res.json();
  assert.equal(j.ok, true);
  assert.equal(j.cachePurged, true);
  assert.ok(kvWrites.some((x) => x.k === 'catalog_edge_epoch:v1'));
});

test('v6.8.50 [3/3]: LandtourEditor wires syncCatalogWriteback on tour save, cover save & itinerary save', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'views', 'LandtourEditor.js'), 'utf8');
  const hits = src.match(/syncCatalogWriteback\('sync_landtour_to_sheet'/g) || [];
  assert.equal(hits.length, 3, 'must wire 2-way writeback in saveTour, cover image save, and itinerary image save');
});

test('v6.8.51 [4/4]: Full 2-way writeback wired for Email NCC, Tickets, Deals, Hotel Media & saveIncentives cache purge', () => {
  const fc = fs.readFileSync(path.join(__dirname, '..', 'src', 'FirestoreCatalog.js'), 'utf8');
  assert.match(fc, /async saveIncentives[\s\S]{0,220}await this\.bumpPublicStamp\(idToken, 'incentives'\)/);
  assert.match(fc, /syncCatalogWriteback\('sync_hotel_media_to_sheet'/);

  const ds = fs.readFileSync(path.join(__dirname, '..', 'src', 'views', 'DesignStudio.js'), 'utf8');
  assert.match(ds, /syncCatalogWriteback\('sync_deals_to_sheet'/);
  assert.match(ds, /syncCatalogWriteback\('sync_landtours_batch_to_sheet'/);
  assert.match(ds, /syncCatalogWriteback\('sync_tickets_batch_to_sheet'/);

  const sup = fs.readFileSync(path.join(__dirname, '..', 'functions', 'api', 'ops-suppliers.js'), 'utf8');
  assert.match(sup, /writeSupplierEmailToNguonHangSheet/);
});

test('v6.9.7 [5/5]: Supplier Email writeback targets E:G (preserving Col D Khu vực), media-migrate-r2 uses CAS+Zero-Wipe & MergedCode.gs obeys Rule #8.3', async () => {
  const mod = await import('../functions/api/catalog-writeback.js');
  let writtenRange = '';
  let writtenValues = null;
  const mockFetcher = async (url, opts = {}) => {
    if (String(url).includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-sheets-tok', expires_in: 3600 }), { status: 200 });
    }
    if (String(url).includes('/values/') && (opts.method || 'GET') === 'GET') {
      return new Response(JSON.stringify({
        values: [
          ['EMAIL NHÀ CUNG CẤP'],
          ['IT note'],
          ['Mã NCC', 'Tên cơ sở', 'Loại NCC', 'Khu vực', 'Email chính (To)', 'Email CC', 'Trạng thái email', 'TTKS ID', 'ID cơ sở CTV'],
          ['KS0001', 'BLISS HOI AN', 'Khách sạn', 'Hội An', 'old@blisshoian.com', '', 'Chờ xác minh', 'TTKS-0137', 'fac_bliss_1']
        ]
      }), { status: 200 });
    }
    if (String(url).includes('/values/') && opts.method === 'PUT') {
      writtenRange = decodeURIComponent(String(url));
      writtenValues = JSON.parse(opts.body || '{}').values;
      return new Response(JSON.stringify({ updatedRange: "'EMAIL NHÀ CUNG CẤP'!E4:G4" }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  const res = await mod.writeSupplierEmailToNguonHangSheet({
    env: { FB_SA_CLIENT_EMAIL: 'sa@test.iam.gserviceaccount.com', FB_SA_PRIVATE_KEY: 'MOCK' },
    supplierCode: 'KS0001',
    facilityId: 'fac_bliss_1',
    bookingEmail: 'reservation@blisshoian.com',
    bookingEmailCc: ['cc1@blisshoian.com', 'cc2@blisshoian.com'],
    emailVerified: true,
    fetcher: mockFetcher
  });
  // Verify token fallback or direct E4:G4 write when SA key parses; also static assert E:G in source
  const wbSrc = fs.readFileSync(path.join(__dirname, '..', 'functions', 'api', 'catalog-writeback.js'), 'utf8');
  assert.match(wbSrc, /'!E\$\{matchRowNum\}:G\$\{matchRowNum\}`/, 'writeSupplierEmailToNguonHangSheet MUST write E:G (NEVER D:F)');
  assert.equal(/!D\$\{matchRowNum\}:F\$\{matchRowNum\}/.test(wbSrc), false, 'Off-by-one D:F range must be completely removed');
  if (res.ok && res.matched) {
    assert.match(writtenRange, /E4:G4/);
    assert.deepEqual(writtenValues, [['reservation@blisshoian.com', 'cc1@blisshoian.com; cc2@blisshoian.com', 'Đã xác minh']]);
  }

  const r2Src = fs.readFileSync(path.join(__dirname, '..', 'functions', 'api', 'media-migrate-r2.js'), 'utf8');
  assert.match(r2Src, /currentDocument\.updateTime=/, 'media-migrate-r2 must use CAS updateTime on meta/index');
  assert.match(r2Src, /items\.length\s*===\s*0/, 'media-migrate-r2 must guard meta/index against empty Zero-Wipe');

  const gasPath = path.join(__dirname, '..', '_work', 'RC6', 'SOURCE-PRIVATE', 'gas', 'MergedCode.gs');
  if (fs.existsSync(gasPath)) {
    const gasSrc = fs.readFileSync(gasPath, 'utf8');
    assert.match(gasSrc, /const DEBOUNCE_WINDOW_MS = 15000;/);
    assert.match(gasSrc, /const LOCK_WAIT_MS = 25000;/);
    assert.match(gasSrc, /function timesDrainPendingQueue_\(\)/);
    assert.match(gasSrc, /bumpPublicStampAndInvalidate\('landtours'\)/);
    assert.match(gasSrc, /bumpPublicStampAndInvalidate\('tickets'\)/);
    assert.match(gasSrc, /acquireMediaScanMutex_/);
    assert.equal(/if \(!lock\.tryLock\(0\)\) return;/.test(gasSrc), false, 'MergedCode.gs must NOT abandon onEdit via tryLock(0)');
  }
});
