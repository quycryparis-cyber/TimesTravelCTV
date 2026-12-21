'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const importEsm = (...segs) => import(pathToFileURL(path.join(ROOT, ...segs)).href);

function makeTestRsaKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'kid-v6812', alg: 'RS256', use: 'sig' };
  return { pem, pubJwk };
}

async function mintFirebaseToken(pem, { uid = 'uid_sales_1', email = 'sales08@timestravel.vn', role = 'sales' } = {}) {
  const { signRs256Jwt } = await importEsm('functions', '_lib', 'edgeAuth.js');
  const now = Math.floor(Date.now() / 1000);
  return signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      user_id: uid,
      email,
      email_verified: true,
      role,
      isStaff: true,
      isSuperAdmin: email === 'book.timestravel@gmail.com',
      iat: now - 5,
      exp: now + 3600
    },
    pem,
    { kid: 'kid-v6812' }
  );
}

function createInMemoryFirestore({ pubJwk, edgeAuth }) {
  const docs = new Map();
  let txSeq = 1;

  function setDoc(relPath, obj) {
    docs.set(relPath, structuredClone(obj));
  }
  function getDoc(relPath) {
    return docs.has(relPath) ? structuredClone(docs.get(relPath)) : null;
  }
  function toFsDoc(relPath, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${relPath}`,
      fields,
      updateTime: new Date().toISOString()
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-tok-v6812', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    const prefix = 'projects/timestravelctv/databases/(default)/documents/';
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (docs.has(rel)) return { found: toFsDoc(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const merged = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) merged[fp] = parsed[fp];
            docs.set(rel, merged);
          } else {
            docs.set(rel, parsed);
          }
        } else if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: (body.writes || []).map(() => ({ updateTime: new Date().toISOString() })) }), { status: 200 });
    }

    const baseUrl = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(baseUrl)) {
      const [rawRel] = url.slice(baseUrl.length).split('?');
      const rel = decodeURIComponent(rawRel);
      const segs = rel.split('/').filter(Boolean);
      if (method === 'GET' && segs.length === 1) {
        const col = segs[0];
        const documents = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`) && k.slice(col.length + 1).indexOf('/') === -1) {
            documents.push(toFsDoc(k, v));
          }
        }
        return new Response(JSON.stringify({ documents }), { status: 200 });
      }
      if (method === 'GET') {
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'PATCH') {
        const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}'));
        const qs = new URL(url).searchParams.getAll('updateMask.fieldPaths');
        if (qs.length && docs.has(rel)) {
          const merged = { ...docs.get(rel) };
          for (const fp of qs) merged[fp] = parsed[fp];
          docs.set(rel, merged);
        } else {
          docs.set(rel, parsed);
        }
        return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
      }
      if (method === 'DELETE') {
        docs.delete(rel);
        return new Response('{}', { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

test('v6.8.12 [TC01] #12 OpsClient reads data.product & prog.prices[].rows[].room + 3-tier fail-closed auto_link_catalog_hotels', async () => {
  const opsClientMod = await importEsm('src', 'utils', 'OpsClient.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // 1. Verify star suffix stripping & room extraction from real /api/catalog-edge shape { ok: true, product }
  assert.equal(
    opsSchema.normalizeCatalogMatchName('Shilla Monogram Quảng Nam Đà Nẵng 5*'),
    opsSchema.normalizeCatalogMatchName('Shilla Monogram Quảng Nam Đà Nẵng')
  );

  const client = new opsClientMod.OpsClient({
    baseUrl: 'https://ctv.timestravel.vn',
    getToken: async () => 'tok_test',
    transport: async () => new Response(JSON.stringify({
      ok: true,
      product: {
        id: 'h_shilla_01',
        hotelName: 'Shilla Monogram Quảng Nam Đà Nẵng',
        programs: [{
          title: 'Hợp đồng 2027',
          prices: [{
            rows: [
              { room: 'Superior Twin' },
              { room: 'Deluxe Ocean View' },
              { room: 'Superior Twin' }
            ]
          }]
        }]
      }
    }), { status: 200 })
  });
  const detail = await client.fetchHotelCatalogFull('h_shilla_01');
  assert.equal(detail.id, 'h_shilla_01', 'fetchHotelCatalogFull must read data.product');
  const extracted = opsClientMod.extractRoomTypesFromHotelObject(detail);
  assert.deepEqual(extracted, ['Superior Twin', 'Deluxe Ocean View']);

  // 2. 3-tier auto_link_catalog_hotels: exact 1-1 links Shilla 5*, ambiguous stays in ambiguousReview
  const { pem, pubJwk } = makeTestRsaKeyPair();
  const db = createInMemoryFirestore({ pubJwk, edgeAuth });
  db.setDoc('portal_admins/book.timestravel@gmail.com', { email: 'book.timestravel@gmail.com', name: 'Mai Khánh Linh', staffRole: 'super_admin', active: true });
  db.setDoc('ops_suppliers/KS0070', { supplierCode: 'KS0070', name: 'Shilla Monogram Quảng Nam Đà Nẵng 5*', serviceType: 'hotel', dataEnv: 'pilot', active: true });
  db.setDoc('ops_suppliers/KS0099', { supplierCode: 'KS0099', name: 'Vinpearl Resort', serviceType: 'hotel', dataEnv: 'pilot', active: true });
  const adminTok = await mintFirebaseToken(pem, { uid: 'uid_founder', email: 'book.timestravel@gmail.com', role: 'super_admin' });
  const env = { FB_PROJECT_ID: 'timestravelctv', FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com', FB_SA_PRIVATE_KEY: pem };

  const res = await supMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'auto_link_catalog_hotels',
        dryRun: false,
        chunkSize: 50,
        catalogHotels: [
          { id: 'h_shilla_01', hotelName: 'Shilla Monogram Quảng Nam Đà Nẵng' },
          { id: 'h_vp_pq', hotelName: 'Vinpearl Resort' },
          { id: 'h_vp_nt', hotelName: 'Vinpearl Resort 5*' }
        ]
      })
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.matchedCount, 1);
  assert.equal(data.matched[0].supplierCode, 'KS0070');
  assert.equal(data.matched[0].catalogHotelId, 'h_shilla_01');
  assert.equal(data.ambiguousCount, 1, 'Duplicate normalized catalog candidates must NEVER auto-link');
  assert.equal(db.getDoc('ops_suppliers/KS0070').catalogHotelId, 'h_shilla_01');
  assert.equal(db.getDoc('ops_suppliers/KS0099').catalogHotelId, undefined);
});

test('v6.8.12 [TC02] #14 Short profile codes C/D/K (monotonic, +84 search, 409 DUPLICATE_PHONE_REVIEW, 2 random anti-hardcode rounds)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const custMod = await importEsm('functions', 'api', 'ops-customers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk } = makeTestRsaKeyPair();
  const db = createInMemoryFirestore({ pubJwk, edgeAuth });
  db.setDoc('portal_admins/sales08@timestravel.vn', { email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', staffRole: 'sales', active: true });
  const salesTok = await mintFirebaseToken(pem, { uid: 'uid_s08', email: 'sales08@timestravel.vn', role: 'sales' });
  const env = { FB_PROJECT_ID: 'timestravelctv', FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com', FB_SA_PRIVATE_KEY: pem };

  const specs = [
    { type: 'CTV', pfx: 'C' },
    { type: 'AGENCY', pfx: 'D' },
    { type: 'RETAIL', pfx: 'K' }
  ];
  const createdPhones = [];
  for (let round = 1; round <= 2; round++) {
    for (const sp of specs) {
      const randTag = crypto.randomBytes(3).toString('hex');
      const phone = `09${String(crypto.randomInt(10000000, 99999999))}`;
      createdPhones.push({ phone, type: sp.type, randTag });
      const res = await custMod.onRequestPost({
        request: new Request('https://ctv.timestravel.vn/api/ops-customers', {
          method: 'POST',
          headers: { Authorization: `Bearer ${salesTok}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'create',
            customer: {
              customerType: sp.type,
              defaultGuestRepName: `Khách ${sp.type} ${randTag}`,
              phone
            }
          })
        }),
        env,
        fetcher: db.fetcher
      });
      assert.ok(res.status === 200 || res.status === 201);
      const j = await res.json();
      assert.equal(j.ok, true);
      assert.equal(j.customer.profileCode, `${sp.pfx}${String(round).padStart(4, '0')}`);
      assert.equal(j.customer.customerCode, j.customer.profileCode);
    }
  }

  // Duplicate phone with different name -> 409 DUPLICATE_PHONE_REVIEW (NEVER auto-merge!)
  const existingPhone = createdPhones[0].phone;
  const dupRes = await custMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-customers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'create',
        customer: {
          customerType: 'CTV',
          defaultGuestRepName: 'Người Khác Trùng Số',
          phone: `+84${existingPhone.slice(1)}`
        }
      })
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(dupRes.status, 409);
  const dupJson = await dupRes.json();
  assert.equal(dupJson.error, 'DUPLICATE_PHONE_REVIEW');
  assert.ok(Array.isArray(dupJson.existingCustomers) && dupJson.existingCustomers.length >= 1);

  // Search by +84 format matches 0... stored phone
  const searchRes = await custMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-customers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'search', q: `+84${existingPhone.slice(1)}` })
    }),
    env,
    fetcher: db.fetcher
  });
  const searchJson = await searchRes.json();
  assert.equal(searchJson.ok, true);
  assert.equal(searchJson.customers.length, 1);
});

test('v6.8.12 [TC03] #4, #7, #8 & Pilot A-Z End-to-End: issue BG -> lookup_by_code -> claim atomic (409) -> Pilot simulated email -> mark_code_returned', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const quoteShareMod = await importEsm('functions', 'api', 'quote-share.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const emailMod = await importEsm('functions', 'api', 'ops-email.js');
  const configMod = await importEsm('functions', 'api', 'ops-config.js');
  const { issueQuoteCode } = await importEsm('src', 'utils', 'QuoteShareClient.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // Offline fail-safe check (#7.1 A): network error returns offline=true and NEVER fabricates fake BG code
  const offlineRes = await issueQuoteCode({
    snapshot: { hotelName: 'Shilla Monogram' },
    getToken: async () => 'tok_offline_test',
    transport: async () => { throw new Error('NETWORK_DOWN'); }
  });
  assert.equal(offlineRes.ok, false);
  assert.equal(offlineRes.offline, true);
  assert.equal(offlineRes.quoteCode, '');

  const { pem, pubJwk } = makeTestRsaKeyPair();
  const db = createInMemoryFirestore({ pubJwk, edgeAuth });
  db.setDoc('portal_admins/sales08@timestravel.vn', { email: 'sales08@timestravel.vn', name: 'Ngọc Hoa', staffRole: 'sales', active: true });
  db.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', { email: 'dieuhanh.timestravel@gmail.com', name: 'Lan Anh', staffRole: 'accountant', active: true });
  db.setDoc('portal_orders/REQ_PILOT_01', {
    requestId: 'REQ_PILOT_01',
    requestKind: 'CONFIRM_BOOKING',
    status: 'Mới nhận',
    hotelName: 'Shilla Monogram Quảng Nam Đà Nẵng',
    roomName: 'Superior Twin',
    fromDate: '2026-12-22',
    toDate: '2026-12-24',
    rooms: 1,
    adults: 2,
    totalReceivable: 7800000,
    ctvUid: 'uid_ctv_01',
    ctvName: 'CTV Minh Anh',
    guestRepName: 'Nguyễn Minh Quân',
    assignedSalesEmail: 'sales08@timestravel.vn'
  });

  const salesTok = await mintFirebaseToken(pem, { uid: 'uid_s08', email: 'sales08@timestravel.vn', role: 'sales' });
  const ctvTok = await mintFirebaseToken(pem, { uid: 'uid_ctv_01', email: 'ctv.minhanh@gmail.com', role: 'ctv' });
  const accTok = await mintFirebaseToken(pem, { uid: 'uid_acc', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant' });
  const env = {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    OPS_GMAIL_SEND_MODE: 'preview_only'
  };

  // 1. Issue BG code idempotently & lookup_by_code preserves baseCtvTotal vs clientSellingTotal
  const issueRes = await quoteShareMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/quote-share', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ctvTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'issue_code',
        idempotencyKey: 'idem_bg_v6812_01',
        snapshot: {
          quoteType: 'stay',
          hotelName: 'Shilla Monogram Quảng Nam Đà Nẵng',
          fromDate: '2026-12-22',
          toDate: '2026-12-24',
          nights: 2,
          roomsSummary: 'Superior Twin',
          quoteText: 'Báo giá khách 8.500.000đ'
        },
        internalMeta: {
          baseCtvTotal: 7800000,
          clientSellingTotal: 8500000,
          ctvUid: 'uid_ctv_01',
          ctvName: 'CTV Minh Anh',
          ctvProfileCode: 'C0001'
        }
      })
    }),
    env,
    fetcher: db.fetcher
  });
  assert.ok(issueRes.status === 200 || issueRes.status === 201);
  const issued = await issueRes.json();
  assert.match(issued.quoteCode, /^BG\d{6}$/);

  const lookupRes = await quoteShareMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/quote-share', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'lookup_by_code', quoteCode: issued.quoteCode })
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(lookupRes.status, 200);
  const looked = await lookupRes.json();
  assert.equal(looked.quote.baseCtvTotal, 7800000, 'Phải thu Times must come from baseCtvTotal');
  assert.equal(looked.quote.clientSellingTotal, 8500000, 'Client selling price kept separate');

  // 2. Claim CTV request atomically on Pilot -> creates TIMESBK + second claim returns 409 ALREADY_CLAIMED_BY_SALES
  const claim1 = await ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'claim_ctv_request', requestId: 'REQ_PILOT_01' })
    }),
    env,
    fetcher: db.fetcher
  });
  assert.ok(claim1.status === 200 || claim1.status === 201);
  const claimed = await claim1.json();
  assert.match(claimed.orderCode, /^TIMESBK\d+/);
  assert.ok(claimed.firstItemId);

  const claim2 = await ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'claim_ctv_request', requestId: 'REQ_PILOT_01' })
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(claim2.status, 409);
  assert.equal((await claim2.json()).error, 'ALREADY_CLAIMED_BY_SALES');

  // 3. Pilot A-Z send_item_email succeeds in PILOT_SIMULATED mode (no external Gmail needed)
  const sendRes = await emailMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-email', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'send_item_email',
        orderCode: claimed.orderCode,
        itemId: claimed.firstItemId,
        to: 'booking@shillamonogram.example',
        subject: `Booking ${claimed.orderCode}`,
        bodyText: 'Vui lòng xác nhận booking pilot'
      })
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(sendRes.status, 200);
  const sent = await sendRes.json();
  assert.equal(sent.ok, true);
  assert.equal(sent.deliveryMode, 'PILOT_SIMULATED');

  // 4. Mark CODE returned per service returns ready-to-copy Zalo/Email template
  const retRes = await ordersMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${salesTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'mark_code_returned',
        orderCode: claimed.orderCode,
        itemId: claimed.firstItemId,
        supplierCodeRef: 'SHL-998877',
        paymentDeadline: '17:00 ngày 20/12/2026'
      })
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(retRes.status, 200);
  const retJson = await retRes.json();
  assert.equal(retJson.ok, true);
  assert.ok(retJson.returnTemplateText.includes('SHL-998877'));

  // 5. Accountant bootstrap on Pilot reports pilotEndToEndReady & canAccountantEnterSampleData = true
  const bootRes = await configMod.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-config', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'bootstrap' })
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(bootRes.status, 200);
  const boot = await bootRes.json();
  assert.equal(boot.pilotEndToEndReady, true);
  assert.equal(boot.pilotCapabilities.canAccountantEnterSampleData, true);
});

test('v6.8.12 [TC04] UI contracts (#12 no manualRoomReason / no verbose warning, #14 CTV/ Đại lý) & 4-file version parity', () => {
  const ver = JSON.parse(read('version.json')).version;
  assert.match(ver, /^6\.8\.(1[2-9]|[2-9]\d)$/);
  assert.ok(read('assets/pwa.js').includes(`const APP_VERSION='${ver}'`));
  assert.ok(read('src/utils/lazyVendor.js').includes(`VENDOR_VER = '${ver}'`));
  const swTxt = read('sw.js');
  assert.ok(swTxt.includes(`VENDOR_CACHE='timestravel-ctv-vendor-v${ver}'`));
  assert.ok(swTxt.includes(`'v${ver}','v${ver}-pro'`));

  for (const rel of ['src/views/ops/OpsQuickOrderView.js', 'src/views/ops/OpsDetailedOrderView.js', 'src/views/ops/OpsOrderDetailView.js']) {
    const src = read(rel);
    assert.equal(src.includes('Chưa có hạng phòng trong bảng giá — nhập tay'), false, `${rel} must remove verbose manual room warning`);
    assert.equal(src.includes('Lý do nhập tay hạng phòng'), false, `${rel} must remove manualRoomReason input`);
  }
  assert.ok(read('src/views/ops/OpsQuickOrderView.js').includes('CTV/ Đại lý'));
  assert.ok(read('src/views/ops/OpsDetailedOrderView.js').includes('CTV/ Đại lý'));
  assert.ok(read('src/views/ops/OpsOrderListView.js').includes('Yêu cầu CTV'));
});
