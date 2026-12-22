'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6826-bridge') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v6826-shared');

async function mintJwt(edgeAuth, { uid, email, role = 'super_admin', isSuperAdmin = false }) {
  const now = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      iat: now - 5,
      exp: now + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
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
      updateTime: '2026-12-22T10:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6826-token', expires_in: 3600 }), { status: 200 });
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
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.delete) {
          const rel = w.delete.startsWith(prefix) ? w.delete.slice(prefix.length) : w.delete;
          docs.delete(rel);
        } else if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    const marker = '/databases/(default)/documents/';
    const idx = url.indexOf(marker);
    if (idx >= 0) {
      const [rawRel] = url.slice(idx + marker.length).split('?');
      const rel = decodeURIComponent(rawRel);
      if (method === 'GET' && !rel.includes('/')) {
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(rel + '/') && !k.slice(rel.length + 1).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET') {
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response('{}', { status: 404 });
  }

  return { docs, setDoc, getDoc, fetcher };
}

function makeSupReq(jwt, bodyObj) {
  return new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
    method: 'POST',
    headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(bodyObj)
  });
}

function makeBaseEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    ...extra
  };
}

test('v6.8.26 [TC01] #18 Short 3-digit codes (KS001..KS1000, XE001..KHAC001), legacyCodes[], no re-assign, and preview_short_code_mapping (columnATouched=false)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeBaseEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  db.setDoc('portal_admins/prod@timestravel.vn', {
    email: 'prod@timestravel.vn',
    name: 'Sản phẩm',
    staffRole: 'product',
    active: true
  });
  const jwt = await mintJwt(edgeAuth, { uid: 'u_prod', email: 'prod@timestravel.vn', role: 'product' });

  // 1) Create with codeFormat: 'short_v6826' across prefixes + verify KS999 -> KS1000 boundary
  db.setDoc('ops_counters/global_KS', { counterId: 'global_KS', prefix: 'KS', currentSeq: 998 });
  const c999 = await (await supMod.onRequestPost({
    request: makeSupReq(jwt, {
      action: 'create',
      codeFormat: 'short_v6826',
      supplier: { name: 'Hotel 999', serviceType: 'hotel', region: 'Đà Nẵng', facilityId: 'fac_999', legacySupplierCode: 'NCC-000999' }
    }),
    env,
    fetcher: db.fetcher
  })).json();
  assert.equal(c999.ok, true);
  assert.equal(c999.supplier.supplierCode, 'KS999');
  assert.equal(c999.supplier.shortSupplierCode, 'KS999');
  assert.deepEqual(c999.supplier.legacyCodes, ['NCC-000999']);

  const c1000 = await (await supMod.onRequestPost({
    request: makeSupReq(jwt, {
      action: 'create',
      codeFormat: 'short_v6826',
      supplier: { name: 'Hotel 1000', serviceType: 'hotel', region: 'Huế', facilityId: 'fac_1000' }
    }),
    env,
    fetcher: db.fetcher
  })).json();
  assert.equal(c1000.ok, true);
  assert.equal(c1000.supplier.supplierCode, 'KS1000');
  assert.equal(c1000.supplier.shortSupplierCode, 'KS1000');

  const cCar = await (await supMod.onRequestPost({
    request: makeSupReq(jwt, {
      action: 'create',
      codeFormat: 'short_v6826',
      supplier: { name: 'Xe Đà Nẵng', serviceType: 'car', region: 'Đà Nẵng' }
    }),
    env,
    fetcher: db.fetcher
  })).json();
  assert.equal(cCar.supplier.supplierCode, 'XE001');

  // 2) Assign short codes to legacy records without touching already-mapped KS999/KS1000
  db.setDoc('ops_suppliers/NCC-000070', {
    supplierCode: 'NCC-000070',
    facilityId: 'fac_shilla',
    name: 'Shilla Monogram',
    serviceType: 'hotel',
    active: true
  });
  db.setDoc('ops_suppliers/NCC-000071', {
    supplierCode: 'NCC-000071',
    facilityId: 'fac_shilla', // duplicate facilityId for preview detection
    name: 'Shilla Monogram Dup',
    serviceType: 'hotel',
    active: true
  });

  // Preview mapping BEFORE assigning: columnATouched MUST be false and detect duplicate facilityId
  const prevRes = await (await supMod.onRequestPost({
    request: makeSupReq(jwt, { action: 'preview_short_code_mapping' }),
    env,
    fetcher: db.fetcher
  })).json();
  assert.equal(prevRes.ok, true);
  assert.equal(prevRes.columnATouched, false);
  assert.ok(prevRes.duplicateCount >= 1);
  assert.ok(prevRes.rows.some((r) => r.proposedShortCode === 'KS999' && r.status === 'ALREADY_MAPPED'));

  // Apply assign_short_codes_v6826 -> preserves KS999/KS1000, assigns KS1001 & KS1002 (never resets!) and saves legacyCodes
  const assignRes = await (await supMod.onRequestPost({
    request: makeSupReq(jwt, { action: 'assign_short_codes_v6826', dryRun: false }),
    env,
    fetcher: db.fetcher
  })).json();
  assert.equal(assignRes.ok, true);
  assert.equal(assignRes.columnATouched, false);
  assert.equal(assignRes.skippedAlreadyMappedCount, 3); // KS999, KS1000, XE001
  assert.equal(assignRes.assignedCount, 2);
  const ncc70 = db.getDoc('ops_suppliers/NCC-000070');
  assert.equal(ncc70.shortSupplierCode, 'KS1001');
  assert.ok(ncc70.legacyCodes.includes('NCC-000070'));
});

test('v6.8.26 [TC02] #21 All 6 price sheet statuses in list_suppliers/get_supplier + filter + RBAC for noPriceNeeded (Sales/Operator 403)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeBaseEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  db.setDoc('portal_admins/sales@timestravel.vn', { email: 'sales@timestravel.vn', name: 'Sales A', staffRole: 'sales', active: true });
  db.setDoc('portal_admins/op@timestravel.vn', { email: 'op@timestravel.vn', name: 'Dieu hanh', staffRole: 'operator', active: true });
  db.setDoc('portal_admins/prod@timestravel.vn', { email: 'prod@timestravel.vn', name: 'San pham', staffRole: 'product', active: true });

  db.setDoc('ops_suppliers/KS001', { supplierCode: 'KS001', shortSupplierCode: 'KS001', facilityId: 'f1', name: 'Active Priced', serviceType: 'hotel', active: true });
  db.setDoc('ops_suppliers/KS002', { supplierCode: 'KS002', shortSupplierCode: 'KS002', facilityId: 'f2', name: 'Not Priced', serviceType: 'hotel', active: true });
  db.setDoc('ops_suppliers/KS003', { supplierCode: 'KS003', shortSupplierCode: 'KS003', facilityId: '', name: 'Unlinked Priced', serviceType: 'hotel', hasUnlinkedPriceSheet: true, active: true });
  db.setDoc('ops_suppliers/KS004', { supplierCode: 'KS004', shortSupplierCode: 'KS004', facilityId: 'f4', name: 'Expired Priced', serviceType: 'hotel', active: true });
  db.setDoc('ops_suppliers/KS005', { supplierCode: 'KS005', shortSupplierCode: 'KS005', facilityId: 'f5', name: 'Unknown Source', serviceType: 'hotel', active: true });
  db.setDoc('ops_suppliers/KS006', { supplierCode: 'KS006', shortSupplierCode: 'KS006', facilityId: 'f6', name: 'No Price Needed', serviceType: 'hotel', noPriceNeeded: true, active: true });

  const catalogByFacilityId = {
    f1: { periods: [{ validTo: '2027-12-31' }], sheetUrl: 'https://docs.google.com/spreadsheets/d/active' },
    f4: { periods: [{ validTo: '2025-12-31' }], sheetUrl: 'https://docs.google.com/spreadsheets/d/expired' },
    f5: { periods: [{ validTo: '' }], sheetUrl: 'https://docs.google.com/spreadsheets/d/unknown' }
  };

  const salesJwt = await mintJwt(edgeAuth, { uid: 'u_sales', email: 'sales@timestravel.vn', role: 'sales' });
  const opJwt = await mintJwt(edgeAuth, { uid: 'u_op', email: 'op@timestravel.vn', role: 'operator' });
  const prodJwt = await mintJwt(edgeAuth, { uid: 'u_prod', email: 'prod@timestravel.vn', role: 'product' });

  // List all 6 statuses
  const listAll = await (await supMod.onRequestPost({
    request: makeSupReq(salesJwt, { action: 'list_suppliers', catalogByFacilityId, nowIso: '2026-12-22' }),
    env,
    fetcher: db.fetcher
  })).json();
  assert.equal(listAll.ok, true);
  assert.equal(listAll.priceSheetStatusCounts.HAS_PRICE_SHEET, 1);
  assert.equal(listAll.priceSheetStatusCounts.NOT_PRICED_YET, 1);
  assert.equal(listAll.priceSheetStatusCounts.PRICED_UNLINKED, 1);
  assert.equal(listAll.priceSheetStatusCounts.PRICE_EXPIRED, 1);
  assert.equal(listAll.priceSheetStatusCounts.PRICE_SOURCE_UNKNOWN, 1);
  assert.equal(listAll.priceSheetStatusCounts.NO_PRICE_NEEDED, 1);

  // Filter by NOT_PRICED_YET
  const listUnpriced = await (await supMod.onRequestPost({
    request: makeSupReq(salesJwt, { action: 'list_suppliers', priceSheetStatus: 'NOT_PRICED_YET', catalogByFacilityId, nowIso: '2026-12-22' }),
    env,
    fetcher: db.fetcher
  })).json();
  assert.deepEqual(listUnpriced.suppliers.map((s) => s.supplierCode), ['KS002']);

  // get_supplier returns evaluated priceSheetStatus
  const get1 = await (await supMod.onRequestPost({
    request: makeSupReq(salesJwt, { action: 'get_supplier', supplierCode: 'KS001', catalogByFacilityId, nowIso: '2026-12-22' }),
    env,
    fetcher: db.fetcher
  })).json();
  assert.equal(get1.supplier.priceSheetStatus, 'HAS_PRICE_SHEET');

  // Sales & Operator CANNOT edit noPriceNeeded -> 403
  const salesEdit = await supMod.onRequestPost({
    request: makeSupReq(salesJwt, { action: 'update', supplierCode: 'KS002', patch: { noPriceNeeded: true } }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(salesEdit.status, 403);

  const opEdit = await supMod.onRequestPost({
    request: makeSupReq(opJwt, { action: 'update', supplierCode: 'KS002', patch: { noPriceNeeded: true } }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(opEdit.status, 403);
  assert.equal((await opEdit.json()).error, 'FORBIDDEN_NO_PRICE_NEEDED_ROLE');

  // Product CAN edit noPriceNeeded -> 200
  const prodEdit = await supMod.onRequestPost({
    request: makeSupReq(prodJwt, { action: 'update', supplierCode: 'KS002', patch: { noPriceNeeded: true } }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(prodEdit.status, 200);
  assert.equal((await prodEdit.json()).supplier.noPriceNeeded, true);
});

test('v6.8.26 [TC03] Hard-block Pilot (403), Zero-Wipe (409), 1-way Live 3-trailing-cols payload & NCC CHƯA CÓ GIÁ (gid=2026122206) auto-removal', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  const bridgeMod = await importEsm('functions', 'api', 'ops-sheet-bridge.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const secret = 'test-v6826-bridge-secret-minimum-32-bytes-long-key';
  const wb2Id = '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20';
  const env = makeBaseEnv({
    TT_BRIDGE_HMAC_SECRET: secret,
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: JSON.stringify({
      nguon_hang_live_sync: [wb2Id],
      unpriced_suppliers_sheet: [wb2Id]
    })
  });
  db.setDoc('portal_admins/admin@timestravel.vn', { email: 'admin@timestravel.vn', name: 'Admin', staffRole: 'super_admin', active: true });
  const jwt = await mintJwt(edgeAuth, { uid: 'u_admin', email: 'admin@timestravel.vn', isSuperAdmin: true });

  // 1) Pure helpers & API block Pilot with 403 PILOT_SYNC_TO_LIVE_SHEET_BLOCKED
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  const pilotLiveSync = await supMod.onRequestPost({
    request: makeSupReq(jwt, { action: 'build_nguon_hang_live_sync_payload' }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(pilotLiveSync.status, 403);
  assert.equal((await pilotLiveSync.json()).error, 'PILOT_SYNC_TO_LIVE_SHEET_BLOCKED');

  const pilotUnpriced = await supMod.onRequestPost({
    request: makeSupReq(jwt, { action: 'build_unpriced_suppliers_sheet_payload' }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(pilotUnpriced.status, 403);
  assert.equal((await pilotUnpriced.json()).error, 'PILOT_SYNC_TO_LIVE_SHEET_BLOCKED');

  // 2) Switch to LIVE with 0 suppliers -> Zero-Wipe 409 ZERO_WIPE_EMPTY_CATALOG_ABORT
  db.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  const emptyRes = await supMod.onRequestPost({
    request: makeSupReq(jwt, { action: 'build_nguon_hang_live_sync_payload', dataEnv: 'live' }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(emptyRes.status, 409);
  assert.equal((await emptyRes.json()).error, 'ZERO_WIPE_EMPTY_CATALOG_ABORT');

  // 3) Seed Live suppliers and test bridge endpoints (Pilot 403, Live 200)
  db.setDoc('ops_suppliers/KS001', {
    supplierCode: 'KS001',
    shortSupplierCode: 'KS001',
    facilityId: 'fac_shilla',
    name: 'Shilla Monogram',
    serviceType: 'hotel',
    region: 'Quảng Nam',
    fundGroups: ['commit', 'top_account'],
    hasCommit: true,
    hasTopAccount: true,
    active: true
  });
  db.setDoc('ops_suppliers/KS002', {
    supplierCode: 'KS002',
    shortSupplierCode: 'KS002',
    facilityId: 'fac_new_unpriced',
    name: 'New Unpriced Hotel',
    serviceType: 'hotel',
    region: 'Đà Nẵng',
    fundGroups: [],
    active: true
  });

  let nonceSeq = 1;
  const postBridge = async (domain, payload) => {
    const ts = Math.floor(Date.now() / 1000);
    const nonce = `v6826_nonce_${Date.now()}_${nonceSeq++}`;
    const rawBody = JSON.stringify(payload);
    const bodyHash = await edgeAuth.sha256HexEdge(rawBody);
    const canonical = bridgeMod.buildBridgeCanonicalString({
      timestamp: ts, nonce, domain, workbookId: wb2Id, bodySha256: bodyHash
    });
    const sig = await edgeAuth.hmacSha256HexEdge(canonical, secret);
    return bridgeMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-sheet-bridge', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-TT-Timestamp': String(ts),
          'X-TT-Nonce': nonce,
          'X-TT-Domain': domain,
          'X-TT-Workbook-Id': wb2Id,
          'X-TT-Signature': sig
        },
        body: rawBody
      }),
      env,
      fetcher: db.fetcher
    });
  };

  // Bridge rejects Pilot dataEnv even when system is live
  const brPilot = await postBridge('nguon_hang_live_sync', { domain: 'nguon_hang_live_sync', workbookId: wb2Id, dataEnv: 'pilot', rows: [] });
  assert.equal(brPilot.status, 403);
  assert.equal((await brPilot.json()).error, 'PILOT_SYNC_TO_LIVE_SHEET_BLOCKED');

  const catalogByFacilityId = {
    fac_shilla: { periods: [{ validTo: '2027-12-31' }], sheetUrl: 'https://docs.google.com/spreadsheets/d/shilla' }
  };

  // Bridge LIVE nguon_hang_live_sync -> 2 tabs, 3 trailing cols only, Col U protected
  const brLive = await postBridge('nguon_hang_live_sync', {
    domain: 'nguon_hang_live_sync',
    workbookId: wb2Id,
    dataEnv: 'live',
    rows: [],
    meta: { catalogByFacilityId, nowIso: '2026-12-22' }
  });
  assert.equal(brLive.status, 200);
  const brLiveJson = await brLive.json();
  assert.equal(brLiveJson.writeMode, 'trailing_3_cols_only');
  assert.equal(brLiveJson.protectedColU, true);
  assert.deepEqual(brLiveJson.trailingColumns, ['Mã NCC Web Live', 'Nhóm Quỹ Web Live', 'Trạng thái Bảng giá']);
  assert.equal(brLiveJson.tabs['KS TOÀN QUỐC'].rowCount, 2);
  assert.equal(brLiveJson.tabs['COMMIT - VOUCHER - TOP ACCOUNT'].rowCount, 1);
  assert.deepEqual(brLiveJson.tabs['COMMIT - VOUCHER - TOP ACCOUNT'].rows[0].trailingValues, ['KS001', 'Commit, Top Account', 'Có bảng giá']);

  // Bridge LIVE unpriced_suppliers_sheet (gid=2026122206): KS001 auto-removed once priced; KS002 kept with preserved assignee/note/history
  const brUnpriced = await postBridge('unpriced_suppliers_sheet', {
    domain: 'unpriced_suppliers_sheet',
    workbookId: wb2Id,
    dataEnv: 'live',
    rows: [
      { shortSupplierCode: 'KS001', facilityId: 'fac_shilla', assignee: 'Chị Linh', note: 'Đang ghép giá', history: '[2026-12-01] Thêm mới' },
      { shortSupplierCode: 'KS002', facilityId: 'fac_new_unpriced', assignee: 'Product A', note: 'Chờ HĐ 2027', history: '[2026-12-10] Đưa vào chờ' }
    ],
    meta: { catalogByFacilityId, nowIso: '2026-12-22' }
  });
  assert.equal(brUnpriced.status, 200);
  const brUnpJson = await brUnpriced.json();
  assert.equal(brUnpJson.tabName, 'NCC CHƯA CÓ GIÁ');
  assert.equal(brUnpJson.gid, 2026122206);
  assert.equal(brUnpJson.pendingCount, 1);
  assert.equal(brUnpJson.rows[0].shortSupplierCode, 'KS002');
  assert.equal(brUnpJson.rows[0].assignee, 'Product A');
  assert.equal(brUnpJson.rows[0].note, 'Chờ HĐ 2027');
  assert.equal(brUnpJson.removedResolvedCount, 1);
  assert.equal(brUnpJson.removedResolved[0].shortSupplierCode, 'KS001');
  assert.equal(brUnpJson.removedResolved[0].assignee, 'Chị Linh');
});

test('v6.8.26 [TC04] GAS OpsEdgeSheetBridge.gs: vm.Script PASS, Rule #9 @version v6.8.26, _v6_8_26 triggers + _v6_8_21 wrappers, Col U untouched, gid=2026122206, Zero-Emoji/Zero-CDN', () => {
  const gasSrc = read('_work/RC6/SOURCE-PRIVATE/gas/OpsEdgeSheetBridge.gs');
  new vm.Script(gasSrc, { filename: 'OpsEdgeSheetBridge.gs' });

  const headerLines = gasSrc.split(/\r?\n/).slice(0, 10).join('\n');
  assert.ok(headerLines.includes('@version   v6.8.26'), 'Lines 1-10 must stamp @version v6.8.26');

  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'functions/api/ops-suppliers.js',
    'functions/api/ops-sheet-bridge.js',
    '_work/RC6/SOURCE-PRIVATE/gas/OpsEdgeSheetBridge.gs'
  ]) {
    const src = read(rel);
    assert.equal(strictEmojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${rel}`);
  }

  // Mock 21-column grid where Col U (index 20) = 'MÃ NỘI BỘ' MUST NEVER BE TOUCHED!
  const make21ColRow = (colA, colE, colI, colU) => {
    const row = Array(21).fill('');
    row[0] = colA;
    row[4] = colE;
    row[8] = colI;
    row[20] = colU;
    return row;
  };
  const ksGrid = [
    make21ColRow('Mã NCC', 'Email đặt dịch vụ', 'ID cơ sở', 'MÃ NỘI BỘ'),
    make21ColRow('NCC-000070', 'rsvn@shilla.vn', 'fac_shilla', 'INTERNAL_U_KEEP_ME')
  ];
  const unpricedGrid = [
    ['Mã NCC Web Live', 'ID cơ sở', 'Tên cơ sở', 'Khu vực', 'Trạng thái Bảng giá', 'Phụ trách', 'Ghi chú', 'Lịch sử']
  ];
  const writes = [];

  const makeMockSheet = (name, gid, grid) => ({
    getName: () => name,
    getSheetId: () => gid,
    getLastRow: () => grid.length,
    getLastColumn: () => grid.reduce((m, r) => Math.max(m, r.length), 0),
    clearContents: () => { grid.length = 0; },
    getRange: (row, col, numRows, numCols) => ({
      getDisplayValues: () => {
        const out = [];
        for (let r = 0; r < numRows; r++) {
          const src = grid[row - 1 + r] || [];
          const line = [];
          for (let c = 0; c < numCols; c++) line.push(src[col - 1 + c] ?? '');
          out.push(line);
        }
        return out;
      },
      setValues: (vals) => {
        writes.push({ name, row, col, numRows, numCols });
        for (let r = 0; r < vals.length; r++) {
          while (grid.length < row - 1 + r + 1) grid.push([]);
          for (let c = 0; c < vals[r].length; c++) {
            grid[row - 1 + r][col - 1 + c] = vals[r][c];
          }
        }
      }
    })
  });

  const shKs = makeMockSheet('KS TOÀN QUỐC', 1001, ksGrid);
  const shUnpriced = makeMockSheet('NCC CHƯA CÓ GIÁ', 2026122206, unpricedGrid);
  const sheetList = [shKs, shUnpriced];
  const ss = {
    getId: () => '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20',
    getSheets: () => sheetList,
    getSheetByName: (n) => sheetList.find((s) => s.getName() === n) || null
  };

  const sandbox = {
    Logger: { log: () => {} },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {} }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (_alg, str) => Array.from(crypto.createHash('sha256').update(String(str), 'utf8').digest()),
      computeHmacSha256Signature: (msg, key) => Array.from(crypto.createHmac('sha256', String(key)).update(String(msg), 'utf8').digest()),
      newBlob: (str) => ({ getBytes: () => Array.from(Buffer.from(String(str), 'utf8')) }),
      getUuid: () => 'uuid-v6826'
    },
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    ScriptApp: {
      getProjectTriggers: () => [],
      deleteTrigger: () => {},
      newTrigger: (fnName) => {
        const builder = {
          forSpreadsheet: () => builder,
          onEdit: () => builder,
          onChange: () => builder,
          timeBased: () => builder,
          everyMinutes: () => builder,
          create: () => ({ fnName })
        };
        return builder;
      }
    }
  };
  vm.createContext(sandbox);
  new vm.Script(gasSrc, { filename: 'OpsEdgeSheetBridge.gs' }).runInContext(sandbox);

  assert.equal(sandbox.GAS_SCRIPT_VERSION, 'v6.8.26');
  assert.equal(typeof sandbox.onBridgeEdit_v6_8_26, 'function');
  assert.equal(typeof sandbox.onBridgeChange_v6_8_26, 'function');
  assert.equal(typeof sandbox.onBridgeFormulaDeltaCheck_v6_8_26, 'function');
  assert.equal(typeof sandbox.onBridgeEdit_v6_8_21, 'function');
  assert.equal(typeof sandbox.onBridgeChange_v6_8_21, 'function');
  assert.equal(typeof sandbox.onBridgeFormulaDeltaCheck_v6_8_21, 'function');

  // Pilot payload blocked in GAS
  assert.throws(() => sandbox.applyNguonHangLiveTrailingColumns_(ss, { dataEnv: 'pilot', totalSuppliers: 1 }), /PILOT_SYNC_TO_LIVE_SHEET_BLOCKED/);
  // Zero-Wipe blocked in GAS
  assert.throws(() => sandbox.applyNguonHangLiveTrailingColumns_(ss, { dataEnv: 'live', totalSuppliers: 0 }), /ZERO_WIPE_EMPTY_CATALOG_ABORT/);

  // Apply LIVE 3 trailing columns -> MUST write strictly at Col 22..24 (NEVER touch Col U = 21 or Email Col E = 5!)
  const applyRes = sandbox.applyNguonHangLiveTrailingColumns_(ss, {
    dataEnv: 'live',
    totalSuppliers: 1,
    tabs: {
      'KS TOÀN QUỐC': {
        rows: [{
          facilityId: 'fac_shilla',
          shortSupplierCode: 'KS001',
          trailingValues: ['KS001', 'Commit, Top Account', 'Có bảng giá']
        }]
      }
    }
  });
  assert.equal(applyRes.ok, true);
  assert.equal(applyRes.protectedColUTouched, false);
  assert.equal(ksGrid[1][20], 'INTERNAL_U_KEEP_ME', 'Col U MÃ NỘI BỘ must NEVER be overwritten');
  assert.equal(ksGrid[1][4], 'rsvn@shilla.vn', 'Email To must NEVER be overwritten');
  assert.equal(ksGrid[1][21], 'KS001');
  assert.equal(ksGrid[1][22], 'Commit, Top Account');
  assert.equal(ksGrid[1][23], 'Có bảng giá');
  assert.ok(writes.every((w) => w.name !== 'KS TOÀN QUỐC' || w.col > 21), 'All writes to KS TOÀN QUỐC must be strictly after Col U (21)');

  // Apply unpriced sheet by gid=2026122206
  const unpRes = sandbox.applyUnpricedSuppliersSheet_(ss, {
    dataEnv: 'live',
    totalSuppliers: 2,
    removedResolvedCount: 1,
    rows: [{
      shortSupplierCode: 'KS002',
      facilityId: 'fac_new',
      supplierName: 'KS Mới',
      region: 'Đà Nẵng',
      priceSheetLabel: 'Chưa làm giá',
      assignee: 'Product A',
      note: 'Ưu tiên',
      history: '[2026-12-22] Chờ giá'
    }]
  });
  assert.equal(unpRes.ok, true);
  assert.equal(unpRes.gid, 2026122206);
  assert.equal(unpRes.writtenCount, 1);
  assert.equal(unpricedGrid.length, 2);
  assert.equal(unpricedGrid[1][0], 'KS002');
});
