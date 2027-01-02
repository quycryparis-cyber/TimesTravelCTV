'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const COMMIT_2027_SHEET_ID = '10lXnOzDVFjl7C1ixXWYgkcK3vvDWp4Yd8izudN1olXQ';

function makeRsa(kid = 'kid-v695-suppliers') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, { uid, email, role = 'sales', isSuperAdmin = false }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat,
      exp: iat + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa-ops@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    ...extra
  };
}

function makeReq(jwt, body, extraHeaders = {}) {
  return new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`,
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
}

function makeMockPlatform(edgeAuth, pubJwk, sheetHook = null) {
  const docs = new Map();
  const sheetRequests = [];
  const counters = {
    batchGetCalls: 0,
    orderIndexBatchGetCalls: 0,
    runQueryCalls: 0,
    orderItemsListCalls: 0
  };
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-26T00:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    const prefix = 'projects/timestravelctv/databases/(default)/documents/';

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v695-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      const parsedBody = init.body ? JSON.parse(init.body) : null;
      sheetRequests.push({ method, url, body: parsedBody });
      if (typeof sheetHook === 'function') {
        return sheetHook({ method, url, body: parsedBody });
      }
      return new Response(JSON.stringify({ valueRanges: [] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':runQuery')) {
      counters.runQueryCalls += 1;
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      counters.batchGetCalls += 1;
      const body = JSON.parse(init.body || '{}');
      const reqDocs = Array.isArray(body.documents) ? body.documents : [];
      if (reqDocs.some((d) => String(d).includes('/ops_order_index/'))) {
        counters.orderIndexBatchGetCalls += 1;
      }
      const out = reqDocs.map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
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
            const cur = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        } else if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const docMatch = /\/documents\/([^?]+)/.exec(url);
    if (docMatch && method === 'GET') {
      const rel = decodeURIComponent(docMatch[1]);
      if (rel === 'ops_order_items') counters.orderItemsListCalls += 1;
      if (rel.includes('/')) {
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
      const documents = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(`${rel}/`)) documents.push(toPayload(k, v));
      }
      return new Response(JSON.stringify({ documents }), { status: 200 });
    }

    if (docMatch && method === 'PATCH') {
      const rel = decodeURIComponent(docMatch[1]);
      const parsed = edgeAuth.parseFirestoreDoc(JSON.parse(init.body || '{}'));
      docs.set(rel, { ...(docs.get(rel) || {}), ...parsed });
      return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
    }

    return new Response('{}', { status: 404 });
  }

  return { docs, setDoc, getDoc, sheetRequests, counters, fetcher };
}

async function seedAllRoleActors(edgeAuth, plat) {
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', name: 'Mai Khánh Linh', staffRole: 'super_admin', staffId: 'NV001', active: true
  });
  plat.setDoc('portal_admins/product@timestravel.vn', {
    email: 'product@timestravel.vn', name: 'Phòng Sản Phẩm', staffRole: 'product', staffId: 'NV002', active: true
  });
  plat.setDoc('portal_admins/manager@timestravel.vn', {
    email: 'manager@timestravel.vn', name: 'Quản lý ĐN', staffRole: 'manager', staffId: 'NV003', active: true
  });
  plat.setDoc('portal_admins/sales@timestravel.vn', {
    email: 'sales@timestravel.vn', name: 'Sales A', staffRole: 'sales', staffId: 'NV004', active: true
  });
  plat.setDoc('portal_admins/nv005@timestravel.vn', {
    email: 'nv005@timestravel.vn', name: 'Lan Anh (KT Tổng hợp)', staffRole: 'accountant_general', staffId: 'NV005', active: true
  });
  plat.setDoc('portal_admins/nv006@timestravel.vn', {
    email: 'nv006@timestravel.vn', name: 'Kế toán Thuế', staffRole: 'accountant_tax', staffId: 'NV006', active: true
  });
  plat.setDoc('portal_admins/nv007@timestravel.vn', {
    email: 'nv007@timestravel.vn', name: 'Kế toán Thanh toán', staffRole: 'accountant_payment', staffId: 'NV007', active: true
  });

  return {
    founderJwt: await mintJwt(edgeAuth, { uid: 'u-founder', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true }),
    productJwt: await mintJwt(edgeAuth, { uid: 'u-prod', email: 'product@timestravel.vn', role: 'product' }),
    managerJwt: await mintJwt(edgeAuth, { uid: 'u-mgr', email: 'manager@timestravel.vn', role: 'manager' }),
    salesJwt: await mintJwt(edgeAuth, { uid: 'u-sales', email: 'sales@timestravel.vn', role: 'sales' }),
    nv005Jwt: await mintJwt(edgeAuth, { uid: 'u-nv005', email: 'nv005@timestravel.vn', role: 'accountant_general' }),
    nv006Jwt: await mintJwt(edgeAuth, { uid: 'u-nv006', email: 'nv006@timestravel.vn', role: 'accountant_tax' }),
    nv007Jwt: await mintJwt(edgeAuth, { uid: 'u-nv007', email: 'nv007@timestravel.vn', role: 'accountant_payment' }),
    ctvJwt: await mintJwt(edgeAuth, { uid: 'u-ctv', email: 'ctv1@gmail.com', role: 'ctv' })
  };
}

async function waitFor(fn, { timeout = 2000, step = 15, label = 'cond' } = {}) {
  const start = Date.now();
  for (;;) {
    let v;
    try { v = fn(); } catch (_) { v = false; }
    if (v) return v;
    if (Date.now() - start > timeout) throw new Error(`waitFor timeout: ${label}`);
    await tick(step);
  }
}

function withDom(fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 860 });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

/* ==================== TEST 1: RBAC canManageSuppliers (T23-M16 + T23-M10) ==================== */

test('v6.9.5 [1/6] RBAC canManageSuppliers (RS256): blocks 403 Manager/Sales/3 Accountants/CTV/Persona & allows ONLY Founder & Product', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const tokens = await seedAllRoleActors(edgeAuth, plat);

  plat.setDoc('ops_suppliers/KS0001', {
    supplierCode: 'KS0001',
    name: 'Khách sạn Mẫu 1',
    serviceType: 'hotel',
    region: 'Đà Nẵng',
    active: true
  });

  // 1) Denied roles MUST get 403 on create_supplier AND update
  const deniedList = [
    ['Manager', tokens.managerJwt],
    ['Sales', tokens.salesJwt],
    ['NV005 General Accountant', tokens.nv005Jwt],
    ['NV006 Tax Accountant', tokens.nv006Jwt],
    ['NV007 Payment Accountant', tokens.nv007Jwt],
    ['CTV', tokens.ctvJwt]
  ];
  for (const [label, jwt] of deniedList) {
    const resCreate = await supMod.onRequestPost({
      request: makeReq(jwt, {
        action: 'create_supplier',
        name: `Test Create By ${label}`,
        serviceType: 'hotel',
        region: 'Đà Nẵng'
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(resCreate.status, 403, `${label} MUST be blocked 403 on create_supplier`);

    const resUpdate = await supMod.onRequestPost({
      request: makeReq(jwt, {
        action: 'update',
        supplierCode: 'KS0001',
        patch: { notes: `Edited by ${label}` }
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(resUpdate.status, 403, `${label} MUST be blocked 403 on update`);
  }

  // Manager ALSO blocked on map_commit_2027_product & sync_supplier_emails_from_sheet
  const mgrMap = await supMod.onRequestPost({
    request: makeReq(tokens.managerJwt, { action: 'map_commit_2027_product', productCode: 'PRC', supplierCode: 'KS0001' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(mgrMap.status, 403, 'Manager MUST be blocked 403 on map_commit_2027_product');

  // Read-Only Pilot Persona (even Founder JWT) blocked 403
  const roPersona = await supMod.onRequestPost({
    request: makeReq(
      tokens.founderJwt,
      { action: 'create_supplier', name: 'RO Test Hotel', serviceType: 'hotel', region: 'Huế' },
      { 'X-TT-Pilot-Persona': 'founder' }
    ),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(roPersona.status, 403, 'Read-Only Persona MUST be blocked 403');

  // 2) Founder & Product SUCCEED on create_supplier (201) & update (200)
  const founderCreate = await supMod.onRequestPost({
    request: makeReq(tokens.founderJwt, {
      action: 'create_supplier',
      name: 'InterContinental Đà Nẵng',
      serviceType: 'hotel',
      region: 'Đà Nẵng',
      bookingEmail: 'rsvn@icdn.vn'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(founderCreate.status, 201, 'Founder MUST be allowed to create_supplier');
  const fcJson = await founderCreate.json();
  assert.equal(fcJson.ok, true);
  assert.equal(fcJson.supplier.supplierCode, 'KS0002', 'Must skip existing KS0001 and NEVER overwrite it');

  const prodCreate = await supMod.onRequestPost({
    request: makeReq(tokens.productJwt, {
      action: 'create_supplier',
      name: 'Xe Limousine Hội An',
      serviceType: 'car',
      region: 'Quảng Nam',
      bookingEmail: 'ops@xe-hoian.vn'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(prodCreate.status, 201, 'Product MUST be allowed to create_supplier');
  assert.equal((await prodCreate.json()).supplier.supplierCode, 'XE0001');

  const prodUpdate = await supMod.onRequestPost({
    request: makeReq(tokens.productJwt, {
      action: 'update',
      supplierCode: 'KS0001',
      patch: { bookingEmail: 'verified@mau1.vn', emailVerified: true }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(prodUpdate.status, 200, 'Product MUST be allowed to update supplier');
});

/* ==================== TEST 2: create_supplier Dedup, Prefix Auto-Code & 0 Auto-Seed AG29 ==================== */

test('v6.9.5 [2/6] create_supplier: dedupe code & normalized name, auto-code skips existing (no overwrite), & ZERO auto-seed AG29 ([11.1])', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const { founderJwt } = await seedAllRoleActors(edgeAuth, plat);

  // Pre-seed KS0001 manually to verify auto-counter skips without overwriting
  plat.setDoc('ops_suppliers/KS0001', {
    supplierCode: 'KS0001',
    name: 'Existing Original Hotel',
    serviceType: 'hotel',
    region: 'Đà Nẵng',
    active: true
  });

  // Verify AG29 is NEVER auto-created on startup/list
  const listBefore = await (await supMod.onRequestPost({
    request: makeReq(founderJwt, { action: 'list' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(listBefore.suppliers.some((s) => s.supplierCode === 'AG29'), false, 'System must NEVER auto-create AG29');

  // Auto-code skips KS0001 -> allocates KS0002, preserving KS0001 intact
  const autoHotel = await supMod.onRequestPost({
    request: makeReq(founderJwt, {
      action: 'create_supplier',
      name: 'New Beach Resort',
      serviceType: 'hotel',
      region: 'Phú Quốc'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(autoHotel.status, 201);
  assert.equal((await autoHotel.json()).supplier.supplierCode, 'KS0002');
  assert.equal(plat.getDoc('ops_suppliers/KS0001').name, 'Existing Original Hotel');

  // Duplicate normalized name + same region + same serviceType -> 409 DUPLICATE_UNLINKED_SUPPLIER
  const dupName = await supMod.onRequestPost({
    request: makeReq(founderJwt, {
      action: 'create_supplier',
      name: '  new   beach   resort ',
      serviceType: 'hotel',
      region: 'Phu Quoc'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(dupName.status, 409);
  assert.equal((await dupName.json()).error, 'DUPLICATE_UNLINKED_SUPPLIER');

  // Duplicate explicit code -> 409 SUPPLIER_CODE_EXISTS
  const dupCode = await supMod.onRequestPost({
    request: makeReq(founderJwt, {
      action: 'create_supplier',
      supplierCode: 'KS0001',
      name: 'Different Name',
      serviceType: 'hotel',
      region: 'Hà Nội'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(dupCode.status, 409);
  assert.equal((await dupCode.json()).error, 'SUPPLIER_CODE_EXISTS');

  // Auto prefixes across service types (LT, VE, MB)
  const ltRes = await (await supMod.onRequestPost({
    request: makeReq(founderJwt, { action: 'create_supplier', name: 'Landtour Tây Bắc', serviceType: 'landtour', region: 'Sapa' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(ltRes.supplier.supplierCode, 'LT0001');

  const veRes = await (await supMod.onRequestPost({
    request: makeReq(founderJwt, { action: 'create_supplier', name: 'Vé VinWonders', serviceType: 'ticket', region: 'Phú Quốc' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(veRes.supplier.supplierCode, 'VE0001');

  // Founder manually creating AG29 (flight supplier) works when Founder explicitly requests it!
  const manualAg29 = await supMod.onRequestPost({
    request: makeReq(founderJwt, {
      action: 'create_supplier',
      supplierCode: 'AG29',
      name: 'Đại lý Vé máy bay AG29',
      serviceType: 'flight',
      region: 'Hà Nội',
      bookingEmail: 'ticket@ag29.vn'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(manualAg29.status, 201, 'Founder manual creation of AG29 must succeed without rejection');
  assert.equal((await manualAg29.json()).supplier.supplierCode, 'AG29');
});

/* ==================== TEST 3: Commit 2027 Engine (D4 + [10.1] + [10.2]) ==================== */

test('v6.9.5 [3/6] commit2027Engine: manifest + 1 fsBatchGetDocs (>1250 orders, <=17 subreq, 0 Composite Index), early-bird 2026->2027 split, 3 units, 0 fuzzy match (PRC Prince Đà Nẵng), Web vs Sheet parallel & Zero-Wipe 403/5xx + Quỹ Ôm Pilot isolation', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const engine = await importEsm('functions', '_lib', 'commit2027Engine.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // Direct unit check on stay-night splitter: 2027-03-31 -> 2027-04-03 (2 rooms) = 2 Q1 + 4 Q2 (checkout 04-03 excluded)
  const sp = engine.splitStayNightsByMonthAndQuarter('2027-03-31', '2027-04-03', 2, 2027, 12_000_000);
  assert.equal(sp.totalNightsInYear, 6);
  assert.equal(sp.byMonth.T3, 2);
  assert.equal(sp.byMonth.T4, 4);
  assert.equal(sp.byQuarter.Q1, 2);
  assert.equal(sp.byQuarter.Q2, 4);
  assert.equal(sp.revenueVndByQuarter.Q1, 4_000_000);
  assert.equal(sp.revenueVndByQuarter.Q2, 8_000_000);

  let mockSheetStatus = 200;
  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, () => {
    if (mockSheetStatus === 403) {
      return new Response(JSON.stringify({ error: { code: 403, message: 'Permission denied' } }), { status: 403 });
    }
    if (mockSheetStatus === 500) {
      return new Response(JSON.stringify({ error: { code: 500, message: 'Internal Google Sheets error' } }), { status: 500 });
    }
    return new Response(JSON.stringify({ valueRanges: [] }), { status: 200 });
  });
  const env = makeEnv();
  const { founderJwt, salesJwt } = await seedAllRoleActors(edgeAuth, plat);

  // Seed canonical suppliers (Notice KS0099 is named "Prince Đà Nẵng" to PROVE 0 fuzzy match for unmapped PRC!)
  plat.setDoc('ops_suppliers/KS0001', { supplierCode: 'KS0001', shortSupplierCode: 'KS001', name: 'Khách sạn A', region: 'Phú Quốc', serviceType: 'hotel', active: true });
  plat.setDoc('ops_suppliers/KS0002', { supplierCode: 'KS0002', shortSupplierCode: 'KS002', name: 'Resort B', region: 'Đà Nẵng', serviceType: 'hotel', active: true });
  plat.setDoc('ops_suppliers/KS0003', { supplierCode: 'KS0003', shortSupplierCode: 'KS003', name: 'Khách sạn D Voucher', region: 'Nha Trang', serviceType: 'hotel', active: true });
  plat.setDoc('ops_suppliers/KS0004', { supplierCode: 'KS0004', shortSupplierCode: 'KS004', name: 'Khách sạn F Top ACC', region: 'Sa Pa', serviceType: 'hotel', active: true });
  plat.setDoc('ops_suppliers/KS0099', { supplierCode: 'KS0099', shortSupplierCode: 'KS099', name: 'Prince Đà Nẵng', region: 'Đà Nẵng', serviceType: 'hotel', active: true });

  // Seed Sheet Commit 2027 snapshot with all 3 units (Đêm, trđ, VC), Top ACC, and unmapped "PRC Prince Đà Nẵng"
  plat.setDoc('ops_system_config/commit_2027_snapshot', {
    snapshotId: 'commit_2027_snapshot',
    sourceSheetId: COMMIT_2027_SHEET_ID,
    syncedAt: new Date().toISOString(),
    summaryRows: [
      { productCode: 'SP_A', hotelName: 'Khách sạn A', tourkitCode: 'KS0001', category: 'commit', unit: 'Đêm', commitAmount: 1000, soldAmount: 120, remainingAmount: 880, contractStatus: 'Đã chốt' },
      { productCode: 'SP_B', hotelName: 'Resort B', tourkitCode: 'KS0002', category: 'commit', unit: 'trđ', commitAmount: 6720, soldAmount: 335, remainingAmount: 6385, contractStatus: 'Đang chốt' },
      { productCode: 'SP_D', hotelName: 'Khách sạn D Voucher', tourkitCode: 'KS0003', category: 'voucher', unit: 'VC', commitAmount: 40, soldAmount: 7, remainingAmount: 33, contractStatus: 'Đã mua' },
      { productCode: 'SP_F', hotelName: 'Khách sạn F Top ACC', tourkitCode: 'KS0004', category: 'top_acc', unit: 'Đêm', commitAmount: null, soldAmount: null, remainingAmount: null, contractStatus: 'Đang theo dõi' },
      // PRC Prince Đà Nẵng has NO canonical supplierCode & NO explicit mapping -> MUST emit mappingWarning, NEVER fuzzy match KS0099!
      { productCode: 'PRC', hotelName: 'PRC Prince Đà Nẵng', tourkitCode: '', category: 'commit', unit: 'Đêm', commitAmount: 500, soldAmount: 95, remainingAmount: 405, contractStatus: 'Đang chốt' }
    ],
    monthlyRows: [
      { productCode: 'SP_A', hotelName: 'Khách sạn A', unit: 'Đêm', soldYear: 120, monthsByStayDate: { T1: 50, T2: 40, T3: 30 } },
      { productCode: 'SP_B', hotelName: 'Resort B', unit: 'trđ', soldYear: 335, monthsByStayDate: { T1: 112, T4: 223 } }
    ],
    milestones: [
      { hotelName: 'Resort B', period: 'Q1/2027', baseTargetMillion: 1000, effectiveTargetMillion: 1000, soldMillion: 112, projectedGapMillion: 888 }
    ]
  });

  // Seed ops_order_index/pilot_manifest + 2026 & 2027 shards containing 1,255 total orders (> 1,200 cap!)
  const shard2026NovEntries = {};
  // Early-bird order booked 2026-11-15, staying 2027-03-31 -> 2027-04-03 (2 rooms => 2 Q1 + 4 Q2 = 6 nights) for KS0001
  shard2026NovEntries.TIMESBK000126 = opsSchema.encodeOrderIndexEntry({
    orderCode: 'TIMESBK000126',
    status: 'confirmed',
    bookedDate: '2026-11-15',
    checkIn: '2027-03-31',
    checkOut: '2027-04-03',
    totalRooms: 2,
    primarySupplierCode: 'KS0001',
    primarySupplierCodeRef: 'CONF-2026-EB',
    totalPayable: 12_000_000,
    totalReceivable: 15_000_000,
    guestRepName: 'Khách Early Bird'
  });

  // Legacy order missing `sc` in shard -> must resolve via bounded fallback on ops_orders (NOT by hotel name!)
  shard2026NovEntries.TIMESBK000226 = opsSchema.encodeOrderIndexEntry({
    orderCode: 'TIMESBK000226',
    status: 'confirmed',
    bookedDate: '2026-11-20',
    checkIn: '2027-02-10',
    checkOut: '2027-02-14',
    totalRooms: 1,
    primarySupplierCode: '', // legacy missing sc!
    primarySupplierCodeRef: 'CONF-LEGACY-SC',
    primaryServiceName: 'Khách sạn A',
    totalPayable: 8_000_000,
    guestRepName: 'Khách Legacy SC'
  });
  plat.setDoc('ops_orders/TIMESBK000226', {
    orderCode: 'TIMESBK000226',
    supplierCode: 'KS0001',
    checkIn: '2027-02-10',
    checkOut: '2027-02-14'
  });

  // Legacy order missing `sc` AND missing supplierCode in ops_orders, named "Prince Đà Nẵng" -> MUST NEVER fuzzy match KS0099!
  shard2026NovEntries.TIMESBK000326 = opsSchema.encodeOrderIndexEntry({
    orderCode: 'TIMESBK000326',
    status: 'confirmed',
    bookedDate: '2026-11-22',
    checkIn: '2027-05-01',
    checkOut: '2027-05-04',
    totalRooms: 1,
    primarySupplierCode: '',
    primarySupplierCodeRef: 'CONF-NO-SC',
    primaryServiceName: 'Prince Đà Nẵng'
  });
  plat.setDoc('ops_orders/TIMESBK000326', {
    orderCode: 'TIMESBK000326',
    supplierCode: '',
    primaryServiceName: 'Prince Đà Nẵng'
  });

  // 2027 shard p1 (700 orders) & p2 (555 orders) => 1,258 total index entries (> 1,200 cap!)
  const shard2027JanP1 = {};
  // Revenue order for Resort B (KS0002): 350M VND = 350 trđ (vs Sheet 335 trđ => variance +15 trđ!)
  shard2027JanP1.TIMESBK010027 = opsSchema.encodeOrderIndexEntry({
    orderCode: 'TIMESBK010027',
    status: 'confirmed',
    bookedDate: '2027-01-05',
    checkIn: '2027-01-10',
    checkOut: '2027-01-15',
    totalRooms: 5,
    primarySupplierCode: 'KS0002',
    primarySupplierCodeRef: 'CONF-RESORTB-1',
    totalPayable: 350_000_000,
    guestRepName: 'Đoàn Resort B'
  });
  // Voucher order for KS0003: 9 vouchers (vs Sheet 7 VC => variance +2 VC!)
  shard2027JanP1.TIMESBK010127 = opsSchema.encodeOrderIndexEntry({
    orderCode: 'TIMESBK010127',
    status: 'confirmed',
    bookedDate: '2027-01-08',
    checkIn: '2027-02-01',
    checkOut: '2027-02-02',
    totalRooms: 9,
    primarySupplierCode: 'KS0003',
    primarySupplierCodeRef: 'CONF-VCH-1',
    allotmentTag: 'voucher',
    guestRepName: 'Khách Voucher D'
  });
  // Unconfirmed order (empty CODE) for KS0001 -> MUST NOT count into webSold!
  shard2027JanP1.TIMESBK010227 = opsSchema.encodeOrderIndexEntry({
    orderCode: 'TIMESBK010227',
    status: 'waiting_supplier',
    bookedDate: '2027-01-09',
    checkIn: '2027-01-20',
    checkOut: '2027-01-25',
    totalRooms: 4,
    primarySupplierCode: 'KS0001',
    primarySupplierCodeRef: ''
  });
  // Add 697 other 2026-staying / other-supplier orders to push total scanned > 1,250!
  for (let i = 1; i <= 697; i += 1) {
    const oc = `TIMESBK27A${String(i).padStart(4, '0')}`;
    shard2027JanP1[oc] = opsSchema.encodeOrderIndexEntry({
      orderCode: oc,
      status: 'confirmed',
      bookedDate: '2027-01-10',
      checkIn: '2026-12-20',
      checkOut: '2026-12-22',
      totalRooms: 1,
      primarySupplierCode: 'KS0001',
      primarySupplierCodeRef: `OLD-${i}`
    });
  }

  const shard2027JanP2 = {};
  // 115 nights confirmed for KS0001 in Jan 2027 (plus 6 early-bird + 4 legacy = 125 nights Web vs 120 Sheet => variance +5!)
  shard2027JanP2.TIMESBK020027 = opsSchema.encodeOrderIndexEntry({
    orderCode: 'TIMESBK020027',
    status: 'confirmed',
    bookedDate: '2027-01-12',
    checkIn: '2027-01-15',
    checkOut: '2027-01-20',
    totalRooms: 23, // 23 rooms * 5 nights = 115 nights
    primarySupplierCode: 'KS0001',
    primarySupplierCodeRef: 'CONF-BIG-115'
  });
  for (let i = 1; i <= 554; i += 1) {
    const oc = `TIMESBK27B${String(i).padStart(4, '0')}`;
    shard2027JanP2[oc] = opsSchema.encodeOrderIndexEntry({
      orderCode: oc,
      status: 'cancelled',
      bookedDate: '2027-01-12',
      checkIn: '2027-03-01',
      checkOut: '2027-03-03',
      totalRooms: 1,
      primarySupplierCode: 'KS0001',
      primarySupplierCodeRef: `CANC-${i}`
    });
  }

  plat.setDoc('ops_order_index/pilot_manifest', {
    dataEnv: 'pilot',
    monthParts: {
      '2026-11': { activePart: 1, totalParts: 1 },
      '202701': { activePart: 2, totalParts: 2 }
    },
    totalOrders: 1258
  });
  plat.setDoc('ops_order_index/pilot_m_2026-11_p1', { entries: shard2026NovEntries });
  plat.setDoc('ops_order_index/pilot_m_202701_p1', { entries: shard2027JanP1 });
  plat.setDoc('ops_order_index/pilot_m_202701_p2', { entries: shard2027JanP2 });

  // Call get_commit_2027_board as Founder
  const res = await supMod.onRequestPost({
    request: makeReq(founderJwt, { action: 'get_commit_2027_board', year: 2027, includePendingCodeOrders: false }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const board = await res.json();

  // Verify D4 telemetry: 1 fsBatchGetDocs for shards, >1200 scanned, <=17 subrequests, 0 runQuery, 0 ops_order_items drain!
  assert.equal(board.indexTelemetry.hasManifest, true);
  assert.equal(board.indexTelemetry.batchGetCalls, 1, 'Must read all 2026-2027 shards in ONE single fsBatchGetDocs call');
  assert.equal(plat.counters.orderIndexBatchGetCalls, 1);
  assert.equal(plat.counters.runQueryCalls, 0, 'Must use ZERO Composite Index queries');
  assert.equal(plat.counters.orderItemsListCalls, 0, 'Must NOT drain ops_order_items when manifest exists');
  assert.ok(board.indexTelemetry.totalIndexEntriesScanned > 1200, 'Must break maxDocs: 1200 ceiling');
  assert.ok(board.indexTelemetry.subrequestCount <= 17, `Subrequests (${board.indexTelemetry.subrequestCount}) must stay <= 17`);
  assert.equal(board.indexTelemetry.unattributedLegacyOrdersCount, 1, 'Legacy order without supplierCode must NOT fuzzy-match by name');

  // Verify [10.1] Independent Web vs Sheet tracking & variance on all 3 units
  const rowA = board.rows.find((r) => r.productCode === 'SP_A');
  assert.equal(rowA.unitDisplay, 'Đêm');
  assert.equal(rowA.sheetSold, 120);
  assert.equal(rowA.webSold, 125, '115 (Jan) + 6 (2026 early-bird 31/03->03/04) + 4 (legacy fallback) = 125 nights');
  assert.equal(rowA.variance, 5);
  assert.equal(rowA.quarterlyWeb.Q1, 121, '115 (Jan) + 4 (Feb) + 2 (31/03) = 121 Q1 nights');
  assert.equal(rowA.quarterlyWeb.Q2, 4, '4 nights in April (01/04 & 02/04 * 2 rooms)');

  const rowB = board.rows.find((r) => r.productCode === 'SP_B');
  assert.equal(rowB.unitDisplay, 'trđ');
  assert.equal(rowB.sheetSold, 335);
  assert.equal(rowB.webSold, 350);
  assert.equal(rowB.variance, 15);

  const rowD = board.rows.find((r) => r.productCode === 'SP_D');
  assert.equal(rowD.unitDisplay, 'VC');
  assert.equal(rowD.sheetSold, 7);
  assert.equal(rowD.webSold, 9);
  assert.equal(rowD.variance, 2);

  // Verify strict 3-unit separation (NEVER summed together!)
  assert.equal(board.unitTotals.nights.commitTotal, 1500, '1000 (SP_A) + 500 (PRC) = 1500 nights ONLY (excludes 6720 trđ & 40 VC)');
  assert.equal(board.unitTotals.revenue.commitMillion, 6720);
  assert.equal(board.unitTotals.voucher.commitTotal, 40);

  // Verify PRC Prince Đà Nẵng: 0 fuzzy-match -> explicit mappingWarning & needsSupplierCodeMapping
  const rowPrc = board.rows.find((r) => r.productCode === 'PRC');
  assert.equal(rowPrc.isMapped, false, 'PRC Prince Đà Nẵng must NEVER fuzzy-match KS0099 by name');
  assert.equal(rowPrc.needsSupplierCodeMapping, true);
  assert.equal(rowPrc.mappingWarning, 'Chờ ghép mã NCC');
  assert.equal(rowPrc.webSold, null);
  assert.equal(rowPrc.sheetSold, 95);
  assert.equal(rowPrc.variance, null);

  // Verify [10.2] Per-file least-privilege + Quỹ Ôm strictly Pilot-isolated (never overwrites original!)
  assert.equal(board.filePermissions.leastPrivilegeEnforced, true);
  assert.equal(board.filePermissions.quyOmPilotIsolated, true);
  assert.equal(board.filePermissions.overwriteOriginalBlocked, true);
  const quyOmPerm = board.filePermissions.files.find((f) => f.fileKey === 'quy_om_allotment');
  assert.equal(quyOmPerm.pilotIsolated, true);
  assert.equal(quyOmPerm.overwriteOriginalBlocked, true);
  assert.equal(quyOmPerm.liveWriteBlocked, true);

  // Verify [10.2] Zero-Wipe on Google Sheets 403 & 500 errors
  for (const failCode of [403, 500]) {
    mockSheetStatus = failCode;
    const degRes = await supMod.onRequestPost({
      request: makeReq(founderJwt, { action: 'get_commit_2027_board', forceRefresh: true, year: 2027, includePendingCodeOrders: false }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(degRes.status, 200);
    const degBoard = await degRes.json();
    assert.equal(degBoard.sheetDegraded, true, `HTTP ${failCode} must set sheetDegraded=true`);
    assert.equal(degBoard.zeroWipeProtected, true, `HTTP ${failCode} must enforce Zero-Wipe`);
    assert.equal(degBoard.rows.length, 5, `HTTP ${failCode} must preserve all 5 snapshot rows (0 wipe!)`);
    assert.equal(degBoard.rows.find((r) => r.productCode === 'SP_A').webSold, 125, 'Web tracking remains live during Sheet outage');
    assert.equal(plat.getDoc('ops_system_config/commit_2027_snapshot').summaryRows.length, 5, 'Firestore snapshot untouched');
  }

  // Verify Sales privacy: no % đạt, no milestones
  mockSheetStatus = 200;
  const salesBoard = await (await supMod.onRequestPost({
    request: makeReq(salesJwt, { action: 'get_commit_2027_board', skipReadThrough: true }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(salesBoard.canViewPerformanceAndMilestones, false);
  assert.equal(salesBoard.milestones.length, 0);
  assert.equal(salesBoard.rows.every((r) => r.percentAchieved === null), true);
});

/* ==================== TEST 4: UI 6-Button 2x3 Grid, + Tạo NCC RBAC, Chưa làm giá 3-Group & M11.09 ==================== */

test('v6.9.5 [4/6] OpsSuppliersView UI: strict 6-button 2x3 grid, + Tạo NCC outside grid (Founder/Product only), Chưa làm giá 3 groups 0% overlap & M11.09 dynamic email labels', withDom(async (win, doc) => {
  const supView = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const { renderOpsSuppliersView, classifyUnpricedSupplierBuckets, getSupplierEmailFieldLabels } = supView;

  const suppliersFixture = [
    { supplierCode: 'KS0001', shortSupplierCode: 'KS001', name: 'KS Có Bảng Giá', serviceType: 'hotel', region: 'Phú Quốc', bookingEmail: 'rsvn@ks1.vn', emailVerified: true, priceSheetStatus: 'HAS_PRICE_SHEET', hasCommit: true, fundGroups: ['commit'] },
    { supplierCode: 'KS0002', shortSupplierCode: 'KS002', name: 'KS Hết Hạn Giá', serviceType: 'hotel', region: 'Đà Nẵng', bookingEmail: 'rsvn@ks2.vn', emailVerified: true, priceSheetStatus: 'PRICE_EXPIRED' },
    { supplierCode: 'KS0003', shortSupplierCode: 'KS003', name: 'KS Chưa Có Giá Web', serviceType: 'hotel', region: 'Sa Pa', bookingEmail: '', priceSheetStatus: 'NOT_PRICED_YET' },
    { supplierCode: 'DV0001', shortSupplierCode: 'VE001', name: 'Vé Tham Quan D', serviceType: 'ticket', region: 'Hà Nội', bookingEmail: '', priceSheetStatus: 'PRICED_UNLINKED' }
  ];

  // Pure unit proof: 0% overlap between expiredPrice and noWebPrice
  const buckets = classifyUnpricedSupplierBuckets(suppliersFixture);
  assert.deepEqual(buckets.expiredPrice.map((s) => s.supplierCode), ['KS0002']);
  assert.deepEqual(buckets.noWebPrice.map((s) => s.supplierCode), ['KS0003', 'DV0001']);
  assert.deepEqual(buckets.missingEmail.map((s) => s.supplierCode), ['KS0003', 'DV0001']);
  const expiredSet = new Set(buckets.expiredPrice.map((s) => s.supplierCode));
  assert.equal(buckets.noWebPrice.some((s) => expiredSet.has(s.supplierCode)), false, '0% overlap between expiredPrice & noWebPrice');

  // M11.09 label check
  assert.equal(getSupplierEmailFieldLabels('hotel').toLabel, 'Email đặt phòng (To)');
  assert.equal(getSupplierEmailFieldLabels('hotel').ccLabel, 'Email đặt phòng (CC)');
  assert.equal(getSupplierEmailFieldLabels('flight').toLabel, 'Email đặt dịch vụ (To)');
  assert.equal(getSupplierEmailFieldLabels('flight').ccLabel, 'Email đặt dịch vụ (CC)');

  const makeMockClient = () => ({
    async listSuppliers() {
      return { ok: true, suppliers: suppliersFixture, totalFacilities: 4, codedCount: 4, missingBookingEmailCount: 2 };
    },
    async createSupplier(payload) { return { ok: true, supplier: { ...payload, supplierCode: 'KS0004' } }; }
  });

  // 1) Founder sees 6-button 2x3 grid + "+ Tạo NCC" OUTSIDE the 6-button grid!
  const hostFounder = doc.createElement('div');
  doc.body.appendChild(hostFounder);
  const fHandle = await renderOpsSuppliersView(hostFounder, {
    doc,
    actor: { isSuperAdmin: true, staffRole: 'super_admin', email: 'book.timestravel@gmail.com' },
    client: makeMockClient(),
    onToast() {}
  });

  const grid = hostFounder.querySelector('[data-sup-6grid="2x3"]');
  assert.ok(grid, 'Must render 6-button 2x3 grid');
  assert.equal(grid.style.gridTemplateColumns, 'repeat(3, minmax(0, 1fr))');
  const gridButtons = Array.from(grid.querySelectorAll('button'));
  assert.equal(gridButtons.length, 6, 'Mode grid MUST have strictly 6 buttons (2x3)');
  assert.deepEqual(
    gridButtons.map((b) => b.textContent.trim()),
    ['Danh mục NCC', 'Commit / Top ACC', 'Quỹ & Voucher', 'Cấn trừ NCC', 'Theo dõi số đêm', 'Chưa làm giá']
  );

  const createBtn = hostFounder.querySelector('[data-sup-action="create"]');
  assert.ok(createBtn, 'Founder MUST see "+ Tạo NCC" button');
  assert.equal(createBtn.textContent.trim(), '+ Tạo NCC');
  assert.equal(grid.contains(createBtn), false, '"+ Tạo NCC" MUST sit OUTSIDE the 6-button grid');

  // Open Create modal and verify live M11.09 Email label switch (Hotel -> Flight)
  createBtn.click();
  const svcSel = await waitFor(() => doc.querySelector('[data-sup-field="serviceType"]'), { label: 'serviceType select' });
  const toLbl = doc.querySelector('[data-sup-email-to-label="true"]');
  const ccLbl = doc.querySelector('[data-sup-email-cc-label="true"]');
  assert.equal(toLbl.textContent, 'Email đặt phòng (To)');
  assert.equal(ccLbl.textContent, 'Email đặt phòng (CC)');
  svcSel.value = 'flight';
  svcSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  assert.equal(toLbl.textContent, 'Email đặt dịch vụ (To)');
  assert.equal(ccLbl.textContent, 'Email đặt dịch vụ (CC)');
  doc.querySelector('[data-sup-modal-close="true"]').click();

  // Switch to Tab "Chưa làm giá" -> 3 sub-groups on 1 single row, 0% overlap
  grid.querySelector('[data-sup-mode="unpriced"]').click();
  const unpTabs = await waitFor(() => hostFounder.querySelector('[data-unpriced-subtabs="true"]'), { label: 'Chưa làm giá 3 sub-tabs' });
  assert.equal(unpTabs.style.gridTemplateColumns, 'repeat(3, minmax(0, 1fr))');
  const unpBtns = Array.from(unpTabs.querySelectorAll('[data-unpriced-group]'));
  assert.deepEqual(unpBtns.map((b) => b.getAttribute('data-unpriced-group')), ['expired_price', 'no_web_price', 'missing_email']);
  assert.ok(unpBtns[0].textContent.includes('Giá hết hiệu lực'));
  assert.ok(unpBtns[1].textContent.includes('Chưa có giá trên web'));
  assert.ok(unpBtns[2].textContent.includes('Thiếu email booking'));

  // Active default tab = Giá hết hiệu lực -> ONLY KS0002
  const expRows = Array.from(hostFounder.querySelectorAll('[data-unpriced-table="expired_price"] tbody tr'));
  assert.deepEqual(expRows.map((r) => r.getAttribute('data-unpriced-row')), ['KS0002']);

  // Click Chưa có giá trên web -> ONLY DV0001 & KS0003 (sorted by code, 0 overlap with KS0002!)
  unpBtns[1].click();
  const noPriceRows = Array.from(hostFounder.querySelectorAll('[data-unpriced-table="no_web_price"] tbody tr'));
  assert.deepEqual(noPriceRows.map((r) => r.getAttribute('data-unpriced-row')), ['DV0001', 'KS0003']);
  // Verify non-hotel row uses M11.09 "Chưa có email đặt dịch vụ" and hotel row uses "Chưa có email đặt phòng"
  assert.ok(noPriceRows[0].textContent.includes('Chưa có email đặt dịch vụ'));
  assert.ok(noPriceRows[1].textContent.includes('Chưa có email đặt phòng'));
  fHandle.destroy();

  // 2) Product sees "+ Tạo NCC"; Manager, Sales, Accountants, CTV & Read-Only Persona MUST NOT see "+ Tạo NCC"
  const prodHost = doc.createElement('div');
  doc.body.appendChild(prodHost);
  const pHandle = await renderOpsSuppliersView(prodHost, {
    doc,
    actor: { isProduct: true, staffRole: 'product' },
    client: makeMockClient(),
    onToast() {}
  });
  assert.ok(prodHost.querySelector('[data-sup-action="create"]'), 'Product MUST see "+ Tạo NCC"');
  pHandle.destroy();

  const hiddenRoles = [
    { label: 'Manager', actor: { isManager: true, staffRole: 'manager' } },
    { label: 'Sales', actor: { isSales: true, staffRole: 'sales' } },
    { label: 'General Accountant', actor: { isAccountant: true, staffRole: 'accountant_general' } },
    { label: 'Tax Accountant', actor: { isTaxAccountant: true, staffRole: 'accountant_tax' } },
    { label: 'Payment Accountant', actor: { isPaymentAccountant: true, staffRole: 'accountant_payment' } },
    { label: 'CTV', actor: { isCtv: true, role: 'ctv' } },
    { label: 'RO Persona', actor: { isSuperAdmin: true, isPilotPersonaReadOnly: true, pilotPersonaActive: 'founder' } }
  ];
  for (const { label, actor } of hiddenRoles) {
    const h = doc.createElement('div');
    doc.body.appendChild(h);
    const handle = await renderOpsSuppliersView(h, { doc, actor, client: makeMockClient(), onToast() {} });
    assert.equal(h.querySelector('[data-sup-action="create"]'), null, `${label} MUST NOT see "+ Tạo NCC" button`);
    handle.destroy();
  }
}));

/* ==================== TEST 5: OpsCommit2027View Sidecar UI (img_27 & img_28) ==================== */

test('v6.9.5 [5/6] OpsCommit2027View sidecar UI: 4 KPI cards, 3 sub-tabs, filters, Desktop 12-col + Mobile 5-col, Web vs Sheet parallel, PRC mapping warning & Zero-Wipe banner', withDom(async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  const boardFixture = {
    ok: true,
    syncStatus: 'synced',
    syncedAt: '2026-12-26T09:30:00Z',
    targetYear: 2027,
    canViewPerformanceAndMilestones: true,
    canMapProduct: true,
    sheetDegraded: true,
    zeroWipeProtected: true,
    lastSyncErrorCode: 'SHEETS_HTTP_403',
    unmappedCount: 1,
    unitTotals: {
      nights: { unit: 'Đêm', unitDisplay: 'Đêm', commitTotal: 2000, sheetSoldTotal: 220, webSoldTotal: 225, remainingTotal: 1780, varianceTotal: 5 },
      revenue: { unit: 'VND', unitDisplay: 'trđ', commitMillion: 11000, sheetSoldMillion: 370, webSoldMillion: 385, remainingMillion: 10630, varianceMillion: 15 },
      voucher: { unit: 'Voucher', unitDisplay: 'VC', commitTotal: 40, sheetSoldTotal: 7, webSoldTotal: 9, remainingTotal: 33, varianceTotal: 2 }
    },
    filePermissions: {
      leastPrivilegeEnforced: true,
      quyOmPilotIsolated: true,
      files: [
        { fileKey: 'commit_2027', fileName: 'THEO DÕI COMMIT 2027', accessLevel: 'READ_ONLY', pilotIsolated: false },
        { fileKey: 'supplier_credit_2027', fileName: 'Cấn trừ NCC 2027', accessLevel: 'READ_WRITE_JM_ONLY', pilotIsolated: false },
        { fileKey: 'quy_om_allotment', fileName: 'Quỹ Ôm', accessLevel: 'PILOT_ISOLATED_ONLY', pilotIsolated: true }
      ]
    },
    rows: [
      {
        productCode: 'SP_A', supplierCode: 'KS0001', shortSupplierCode: 'KS001', supplierName: 'Khách sạn A', sourceHotelName: 'Khách sạn A',
        region: 'Phú Quốc', category: 'commit', categoryLabel: 'Commit', unit: 'Đêm', unitDisplay: 'Đêm',
        commitDisplay: 1000, sheetSold: 120, webSold: 125, variance: 5, hasVariance: true, remainingDisplay: 880, percentAchieved: 12,
        quarterly: { Q1: 120, Q2: null, Q3: null, Q4: null }, contractStatus: 'Đã chốt', isMapped: true, needsSupplierCodeMapping: false, mappingWarning: '',
        webOrders: [{ orderCode: 'TIMESBK000126', guestRepName: 'Anh Minh', checkIn: '2027-03-31', checkOut: '2027-04-03', rooms: 2, nights2027: 6, supplierCodeRef: 'CONF-1' }]
      },
      {
        productCode: 'SP_B', supplierCode: 'KS0002', shortSupplierCode: 'KS002', supplierName: 'Resort B', sourceHotelName: 'Resort B',
        region: 'Đà Nẵng', category: 'commit', categoryLabel: 'Commit', unit: 'VND', unitDisplay: 'trđ',
        commitDisplay: 6720, sheetSold: 335, webSold: 350, variance: 15, hasVariance: true, remainingDisplay: 6385, percentAchieved: 5,
        quarterly: { Q1: 112, Q2: 223, Q3: null, Q4: null }, contractStatus: 'Đang chốt', isMapped: true, needsSupplierCodeMapping: false, mappingWarning: '', webOrders: []
      },
      {
        productCode: 'SP_D', supplierCode: 'KS0003', shortSupplierCode: 'KS003', supplierName: 'Khách sạn D', sourceHotelName: 'Khách sạn D',
        region: 'Nha Trang', category: 'voucher', categoryLabel: 'Voucher', unit: 'Voucher', unitDisplay: 'VC',
        commitDisplay: 40, sheetSold: 7, webSold: 9, variance: 2, hasVariance: true, remainingDisplay: 33, percentAchieved: 17.5,
        quarterly: { Q1: 7, Q2: null, Q3: null, Q4: null }, contractStatus: 'Đã mua', isMapped: true, needsSupplierCodeMapping: false, mappingWarning: '', webOrders: []
      },
      {
        productCode: 'SP_F', supplierCode: 'KS0004', shortSupplierCode: 'KS004', supplierName: 'Khách sạn F', sourceHotelName: 'Khách sạn F',
        region: 'Sa Pa', category: 'top_acc', categoryLabel: 'Top ACC', unit: 'Đêm', unitDisplay: 'Đêm',
        commitDisplay: null, sheetSold: null, webSold: 0, variance: null, hasVariance: false, remainingDisplay: null, percentAchieved: null,
        quarterly: { Q1: null, Q2: null, Q3: null, Q4: null }, contractStatus: 'Đang theo dõi', isMapped: true, needsSupplierCodeMapping: false, mappingWarning: '', webOrders: []
      },
      {
        productCode: 'PRC', supplierCode: '', sourceHotelName: 'PRC Prince Đà Nẵng', region: 'Đà Nẵng',
        category: 'commit', categoryLabel: 'Commit', unit: 'Đêm', unitDisplay: 'Đêm',
        commitDisplay: 500, sheetSold: 95, webSold: null, variance: null, hasVariance: false, remainingDisplay: 405, percentAchieved: 19,
        quarterly: { Q1: 95, Q2: null, Q3: null, Q4: null }, contractStatus: 'Đang chốt', isMapped: false, needsSupplierCodeMapping: true, mappingWarning: 'Chờ ghép mã NCC', webOrders: []
      }
    ],
    mappedItems: [],
    unmappedItems: [],
    monthlyRows: [],
    milestones: [{ hotelName: 'Resort B', period: 'Q1/2027', baseTargetMillion: 1000, effectiveTargetMillion: 1000, soldMillion: 112, projectedGapMillion: 888 }]
  };

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { isSuperAdmin: true, staffRole: 'super_admin' },
    client: {
      async listSuppliers() { return { ok: true, suppliers: [{ supplierCode: 'KS0001', shortSupplierCode: 'KS001', name: 'Khách sạn A', serviceType: 'hotel' }] }; },
      async getCommit2027Board() { return boardFixture; }
    },
    onToast() {}
  }, { mode: 'commit_2027' });

  const c27 = await waitFor(() => host.querySelector('[data-ops-commit2027-view]'), { label: 'OpsCommit2027View mounted' });

  // 3 strictly separated KPI unit groups (ĐÊM PHÒNG | DOANH THU trđ | VOUCHER VC)
  const kpiGroups = Array.from(c27.querySelectorAll('[data-commit2027-kpi-group]'));
  assert.equal(kpiGroups.length, 3);
  assert.ok(c27.querySelector('[data-commit2027-kpi-group="nights"]').textContent.includes('ĐÊM PHÒNG'));
  assert.ok(c27.querySelector('[data-commit2027-kpi-group="revenue"]').textContent.includes('DOANH THU (trđ)'));
  assert.ok(c27.querySelector('[data-commit2027-kpi-group="voucher"]').textContent.includes('VOUCHER (VC)'));

  // 3 Sub-tabs + Desktop Filters + Export Excel (and ZERO unit filter buttons!)
  const subTabs = Array.from(c27.querySelectorAll('[data-commit2027-tab]'));
  assert.deepEqual(subTabs.map((b) => b.textContent.trim()), ['Tổng hợp', 'Theo tháng', 'Mốc chỉ tiêu']);
  assert.ok(c27.querySelector('[data-commit2027-filter="search"]'));
  assert.ok(c27.querySelector('[data-commit2027-filter="year"]'));
  assert.ok(c27.querySelector('[data-commit2027-filter="group"]'));
  assert.ok(c27.querySelector('[data-commit2027-filter="region"]'));
  assert.ok(c27.querySelector('[data-commit2027-action="export-excel"]'));
  assert.equal(c27.querySelector('[data-commit2027-unit-filter]'), null, 'Unit filter must be completely removed');

  // Desktop V3 grouped table (M03-01: Web | Sheet independent columns) & Mobile compact cards
  const deskHeaders = Array.from(c27.querySelectorAll('[data-commit2027-desktop-table="true"] thead th')).map((t) => t.textContent.trim());
  assert.deepEqual(deskHeaders, [
    'Khách sạn / NCC', 'Đơn vị', 'Commit / Mua', 'Đã bán', 'Còn lại', 'Chênh lệch', '',
    'Web', 'Sheet', 'Web', 'Sheet'
  ]);
  const mobCards = Array.from(c27.querySelectorAll('[data-commit2027-mobile-card]'));
  assert.equal(mobCards.length, 5);

  // Clean "Chờ ghép mã" label (0 inline <select> on rows) + em-dash for insufficient data
  const rowAEl = c27.querySelector('[data-commit2027-row="SP_A"]');
  const rowPrcEl = c27.querySelector('[data-commit2027-row="PRC"]');
  assert.ok(rowPrcEl.querySelector('[data-commit2027-mapping-warning="true"]').textContent.includes('Chờ ghép mã'));
  assert.equal(rowPrcEl.querySelector('select'), null, 'Must NOT render inline mapping <select> inside table row');

  const rowFEl = c27.querySelector('[data-commit2027-row="SP_F"]');
  assert.ok(rowFEl.textContent.includes('—'), 'Insufficient data / Top ACC must show em-dash —');

  // Degraded Sheet Zero-Wipe banner & least-privilege Quỹ Ôm Pilot strip
  assert.ok(c27.querySelector('[data-commit2027-degraded-banner="true"]').textContent.includes('Zero-Wipe'));
  assert.ok(c27.querySelector('[data-commit2027-permissions-strip="true"]').textContent.includes('Quỹ Ôm: Pilot cô lập'));

  // Clicking "Xem chi tiết >" opens 3-tab NCC Detail modal with separate Sheet/Web sources and order TIMESBK000126
  rowAEl.querySelector('[data-commit2027-action="view-detail"]').click();
  const detailModal = await waitFor(() => host.querySelector('[data-commit2027-detail-modal="true"]'), { label: 'NCC detail modal' });
  assert.ok(detailModal.querySelector('[data-commit2027-detail-sources="true"]').textContent.includes('120'));
  assert.ok(detailModal.querySelector('[data-commit2027-detail-sources="true"]').textContent.includes('125'));
  assert.ok(detailModal.querySelector('[data-commit2027-detail-sources="true"]').textContent.includes('Lệch +5'));
  detailModal.querySelector('[data-commit2027-detail-tab="orders"]').click();
  const ordersTab = await waitFor(() => host.querySelector('[data-commit2027-detail-orders="true"]'), { label: 'orders tab' });
  assert.ok(ordersTab.textContent.includes('TIMESBK000126'));

  handle.destroy();
}));

/* ==================== TEST 6: Hygiene (0 Emoji, 0 External CDN, 0 Auto-Seed AG29) ==================== */

test('v6.9.5 [6/6] Hygiene: Zero Unicode Emoji, Zero External CDN & Zero auto-seed AG29 across all 5 owned files', () => {
  const prodFiles = [
    'functions/_lib/commit2027Engine.js',
    'functions/api/ops-suppliers.js',
    'src/views/ops/OpsCommit2027View.js',
    'src/views/ops/OpsSuppliersView.js'
  ];
  const allOwned = [...prodFiles, 'tests/v695_suppliers_6grid_commit2027.test.cjs'];

  for (const rel of allOwned) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Found prohibited Unicode Emoji in ${rel}`);
    assert.equal(/https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)/i.test(src), false, `Found external CDN in ${rel}`);
  }
  for (const rel of prodFiles) {
    const src = readRepo(rel);
    assert.equal(/supplierCode\s*:\s*['"]AG29['"]/.test(src), false, `Production file ${rel} must NEVER auto-create/seed AG29`);
  }
});
