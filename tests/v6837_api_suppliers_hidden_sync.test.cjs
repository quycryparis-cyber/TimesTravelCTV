'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

function makeRsa(kid = 'kid-v6837-b3') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v6837-b3-shared');
const LIVE_SUPPLIER_MASTER_SHEET_ID = '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20';
const FORBIDDEN_PRICE_SHEET_ID = '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY';
const FORBIDDEN_TEMPLATE_SHEET_ID = '1Va-ROpyY1vH_UizSIiF3dku5yeMfdjwllgJ4Sd93JEI';
const BRIDGE_SECRET = 'v6837_bridge_hmac_secret_super_strong_0123456789';

async function mintJwt(edgeAuth, { uid, email, role = 'ctv', isSuperAdmin = false, isStaff = false }) {
  const now = Math.floor(Date.now() / 1000);
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      isStaff,
      ctvApproved: true,
      approvalStatus: 'APPROVED',
      iat: now - 5,
      exp: now + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeMockPlatform(edgeAuth, pubJwk, { sheetsGetRanges = null } = {}) {
  const docs = new Map();
  const sheetsBatchUpdates = [];
  const sheetsBatchGets = [];
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);
  const listPrefix = (prefix) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(prefix)) out.push({ id: k.slice(prefix.length), data: structuredClone(v) });
    }
    return out;
  };

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-24T09:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6837-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('/values:batchUpdate')) {
      const payload = JSON.parse(init.body || '{}');
      sheetsBatchUpdates.push({ url, payload });
      return new Response(
        JSON.stringify({
          spreadsheetId: LIVE_SUPPLIER_MASTER_SHEET_ID,
          totalUpdatedCells: Array.isArray(payload.data) ? payload.data.length * 3 : 0
        }),
        { status: 200 }
      );
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('/values:batchGet')) {
      sheetsBatchGets.push({ url });
      if (sheetsGetRanges) {
        return new Response(JSON.stringify({ valueRanges: sheetsGetRanges }), { status: 200 });
      }
      return new Response(JSON.stringify({ valueRanges: [] }), { status: 200 });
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

  return { docs, sheetsBatchUpdates, sheetsBatchGets, setDoc, getDoc, listPrefix, fetcher };
}

function makeBaseEnv(extra = {}) {
  const kvStore = new Map();
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    SUPPLIER_MASTER_SHEET_ID: LIVE_SUPPLIER_MASTER_SHEET_ID,
    CTV_VAULT_KEY: 'vault_v6837_test',
    TT_BRIDGE_HMAC_SECRET: BRIDGE_SECRET,
    TT_SEC_KV: {
      async get(k) { return kvStore.has(k) ? kvStore.get(k) : null; },
      async put(k, v) { kvStore.set(k, String(v)); }
    },
    ...extra
  };
}

function makeSupReq(jwt, bodyObj, extraHeaders = {}) {
  return new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      ...extraHeaders
    },
    body: JSON.stringify(bodyObj)
  });
}

async function makeSignedBridgeReq({ bridgeMod, edgeAuth, domain, workbookId, payload, secret = BRIDGE_SECRET, nonce = '' }) {
  const ts = String(Math.floor(Date.now() / 1000));
  const usedNonce = nonce || `nonce_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const rawBody = JSON.stringify({ domain, workbookId, ...payload });
  const bodySha256 = await edgeAuth.sha256HexEdge(rawBody);
  const canonical = bridgeMod.buildBridgeCanonicalString({
    timestamp: ts,
    nonce: usedNonce,
    domain,
    workbookId,
    bodySha256
  });
  const sig = await edgeAuth.hmacSha256HexEdge(canonical, secret);
  return new Request('https://ctv.timestravel.vn/api/ops-sheet-bridge', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-TT-Timestamp': ts,
      'X-TT-Nonce': usedNonce,
      'X-TT-Domain': domain,
      'X-TT-Workbook-Id': workbookId,
      'X-TT-Signature': sig
    },
    body: rawBody
  });
}

test('v6.8.37 [1/6] export_prefix_audit preserves KS001 no-dash & groups KS/V/TOUR/VE/XE/KHAC/legacy without re-numbering', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeBaseEnv();
  db.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Sales 1',
    staffRole: 'sales',
    active: true
  });

  db.setDoc('ops_suppliers/KS001', { supplierCode: 'KS001', name: 'Four Points Đà Nẵng', serviceType: 'hotel', active: true });
  db.setDoc('ops_suppliers/KS-002', { supplierCode: 'KS-002', name: 'Shilla Monogram', serviceType: 'hotel', active: true });
  db.setDoc('ops_suppliers/V001', { supplierCode: 'V001', name: 'Villa Mỹ Khê', serviceType: 'hotel', active: true });
  db.setDoc('ops_suppliers/TOUR001', { supplierCode: 'TOUR001', name: 'Landtour Hội An', serviceType: 'landtour', active: true });
  db.setDoc('ops_suppliers/VE001', { supplierCode: 'VE001', name: 'SunWorld Bà Nà', serviceType: 'ticket', active: true });
  db.setDoc('ops_suppliers/XE001', { supplierCode: 'XE001', name: 'Nhà xe Miền Trung', serviceType: 'car', active: true });
  db.setDoc('ops_suppliers/KHAC001', { supplierCode: 'KHAC001', name: 'Nhà hàng Sông Hàn', serviceType: 'other', active: true });
  db.setDoc('ops_suppliers/NCC-000010', { supplierCode: 'NCC-000010', name: 'Legacy Partner', serviceType: 'hotel', active: true });
  // Alias redirect MUST be excluded
  db.setDoc('ops_suppliers/NCC-000001', {
    supplierCode: 'NCC-000001',
    isAliasRedirect: true,
    supersededByCode: 'KS001',
    active: false
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'u_sales', email: 'sales1@timestravel.vn', role: 'sales' });
  const res = await supMod.onRequestPost({
    request: makeSupReq(jwt, { action: 'export_prefix_audit' }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(res.status, 200);
  const body = await res.json();

  assert.equal(body.ok, true);
  assert.equal(body.totalSuppliers, 8);
  assert.equal(body.preserveNoDashCodes, true);
  assert.ok(typeof body.summaryText === 'string' && body.summaryText.includes('KS001'));

  const byPrefix = Object.fromEntries(body.prefixes.map((p) => [p.prefix, p]));
  assert.deepEqual(Object.keys(byPrefix), ['KS', 'V', 'TOUR', 'VE', 'XE', 'KHAC', 'legacy']);
  assert.equal(byPrefix.KS.count, 2);
  assert.equal(byPrefix.KS.noDashCount, 1);
  assert.ok(byPrefix.KS.sampleCodes.includes('KS001'));
  assert.ok(byPrefix.KS.sampleCodes.includes('KS-002'));
  assert.equal(byPrefix.V.count, 1);
  assert.equal(byPrefix.V.noDashCount, 1);
  assert.equal(byPrefix.TOUR.count, 1);
  assert.equal(byPrefix.VE.count, 1);
  assert.equal(byPrefix.XE.count, 1);
  assert.equal(byPrefix.KHAC.count, 1);
  assert.equal(byPrefix.legacy.count, 1);
  assert.equal(byPrefix.legacy.noDashCount, 0);

  // Confirm KS001 doc was NEVER mutated or re-numbered
  assert.equal(db.getDoc('ops_suppliers/KS001').supplierCode, 'KS001');
});

test('v6.8.37 [2/6] preview_4tab_sheet_sync & sync_4tab_sheet update trailing columns only by facilityId, preserve E/F/G & block forbidden/arbitrary/Persona 403', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeBaseEnv();
  db.setDoc('ops_system_config/default', { activeDataEnv: 'pilot' });
  db.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Super Admin',
    staffRole: 'super_admin',
    active: true
  });
  db.setDoc('portal_admins/prod@timestravel.vn', {
    email: 'prod@timestravel.vn',
    name: 'Product Staff',
    staffRole: 'product',
    active: true
  });
  db.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Sales 1',
    staffRole: 'sales',
    active: true
  });

  db.setDoc('ops_suppliers/KS001', {
    supplierCode: 'KS001',
    facilityId: 'fac-four-points-1026729019',
    name: 'Four Points Đà Nẵng',
    serviceType: 'hotel',
    fundGroups: ['commit', 'quy_om'],
    hasCommit: true,
    hasQuyOm: true,
    catalogHidden: false,
    active: true
  });
  db.setDoc('ops_suppliers/KS002', {
    supplierCode: 'KS002',
    facilityId: 'fac-hidden-909090909',
    name: 'Old Hidden Resort',
    serviceType: 'hotel',
    fundGroups: ['voucher'],
    hasVoucher: true,
    catalogHidden: true,
    active: true
  });

  const prodJwt = await mintJwt(edgeAuth, { uid: 'u_prod', email: 'prod@timestravel.vn', role: 'product' });
  const superJwt = await mintJwt(edgeAuth, { uid: 'u_sa', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const salesJwt = await mintJwt(edgeAuth, { uid: 'u_sales', email: 'sales1@timestravel.vn', role: 'sales' });

  const sheetRowsByTab = {
    ks_toan_quoc: {
      headers: ['Mã NCC', 'Tên KS', 'Khu vực', 'Loại', 'To', 'CC', 'Status', 'Link', 'ID cơ sở'],
      rows: [
        ['KS001', 'Four Points Đà Nẵng', 'Đà Nẵng', 'hotel', 'rsvn@fp.vn', 'cc@fp.vn', 'Đã xác minh', 'https://sheet/fp', 'fac-four-points-1026729019'],
        ['KS999', 'Four Points Đà Nẵng', 'Đà Nẵng', 'hotel', 'wrong@fp.vn', '', '', '', ''] // Missing facilityId -> MUST NOT match by name/row index!
      ]
    },
    commit_voucher_top_account: {
      headers: ['Mã NCC', 'Tên KS', 'Khu vực', 'Loại', 'To', 'CC', 'Status', 'Ghi chú', 'ID cơ sở'],
      rows: [
        ['KS001', 'Four Points', 'Đà Nẵng', 'hotel', 'rsvn@fp.vn', 'cc@fp.vn', 'Đã xác minh', 'Note tay', 'fac-four-points-1026729019'],
        ['KS002', 'Old Hidden Resort', 'Huế', 'hotel', 'old@hid.vn', '', 'Đã xác minh', 'Note 2', 'fac-hidden-909090909']
      ]
    },
    email_ncc: {
      headers: ['Mã NCC', 'Tên KS', 'Khu vực', 'Loại', 'To', 'CC', 'Status', 'TTKS', 'ID cơ sở'],
      rows: [
        ['KS001', 'Four Points', 'Đà Nẵng', 'hotel', 'rsvn@fp.vn', 'dos@fp.vn', 'Đã xác minh', 'TTKS01', 'fac-four-points-1026729019']
      ]
    },
    ncc_chua_co_gia: {
      headers: ['Mã NCC', 'Tên KS', 'Khu vực', 'Loại', 'To', 'CC', 'Status', 'Phụ trách', 'ID cơ sở'],
      rows: [
        ['KS002', 'Old Hidden Resort', 'Huế', 'hotel', 'old@hid.vn', '', 'Chờ xác minh', 'Linh', 'fac-hidden-909090909']
      ]
    }
  };

  // 1) Preview (dryRun=true, pushed=false, 0 Sheets API writes)
  const prevRes = await supMod.onRequestPost({
    request: makeSupReq(prodJwt, { action: 'preview_4tab_sheet_sync', sheetRowsByTab }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(prevRes.status, 200);
  const prev = await prevRes.json();

  assert.equal(prev.ok, true);
  assert.equal(prev.sheetId, LIVE_SUPPLIER_MASTER_SHEET_ID);
  assert.equal(prev.dryRun, true);
  assert.equal(prev.pushed, false);
  assert.equal(prev.tabs.length, 4);
  assert.deepEqual(
    prev.tabs.map((t) => [t.key, t.sheetTab, t.gid]),
    [
      ['ks_toan_quoc', 'KS TOÀN QUỐC', '1901000001'],
      ['commit_voucher_top_account', 'COMMIT - VOUCHER - TOP ACCOUNT', '1901000002'],
      ['email_ncc', 'EMAIL NHÀ CUNG CẤP', '2026122007'],
      ['ncc_chua_co_gia', 'NCC CHƯA CÓ GIÁ', '2026122206']
    ]
  );
  assert.equal(prev.tabs[0].matchedCount, 1); // Only row with valid facilityId matched, row 3 without facilityId skipped!
  assert.equal(prev.tabs[1].matchedCount, 2);
  assert.equal(prev.tabs[2].matchedCount, 1);
  assert.equal(prev.tabs[3].matchedCount, 1);
  assert.equal(db.sheetsBatchUpdates.length, 0);

  // Assert EVERY update targets trailing cols J..L ONLY (NEVER E/F/G!) and preserves KS001 no-dash & hidden status
  for (const tab of prev.tabs) {
    assert.equal(tab.protectedColumnsPreserved, true);
    assert.deepEqual(tab.trailingHeaders, ['Mã NCC Web', 'Nhóm quỹ Web', 'Trạng thái ẩn File Chuẩn']);
    for (const u of tab.batchUpdates) {
      assert.match(u.range, /!J\d+:L\d+$/, `Range ${u.range} must write strictly to trailing J:L, never E/F/G`);
      assert.equal(/![A-I]\d+/.test(u.range), false, `Protected columns A..I touched in ${u.range}`);
    }
  }
  const hiddenRowUpdate = prev.tabs[3].batchUpdates.find((u) => !u.isHeaderRow);
  assert.deepEqual(hiddenRowUpdate.values, [['KS002', 'Voucher', 'Đang ẩn trên File Chuẩn']]);
  const ks001Update = prev.tabs[0].batchUpdates.find((u) => !u.isHeaderRow);
  assert.deepEqual(ks001Update.values, [['KS001', 'Commit, Quỹ Ôm', 'Đang hiển thị']]);

  // 2) Execute sync_4tab_sheet (dryRun=false -> pushes via Sheets v4 values:batchUpdate + writes audit log)
  const syncRes = await supMod.onRequestPost({
    request: makeSupReq(prodJwt, { action: 'sync_4tab_sheet', dryRun: false, sheetRowsByTab }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(syncRes.status, 200);
  const syncBody = await syncRes.json();
  assert.equal(syncBody.ok, true);
  assert.equal(syncBody.dryRun, false);
  assert.equal(syncBody.pushed, true);
  assert.equal(syncBody.totalUpdates, prev.totalUpdates);
  assert.equal(db.sheetsBatchUpdates.length, 1);
  assert.equal(db.sheetsBatchUpdates[0].payload.data.length, syncBody.totalUpdates);
  assert.ok(db.listPrefix('ops_audit_logs/').some((a) => a.data.action === 'sync_4tab_sheet'));

  // 3) Security: block forbidden price sheet (403)
  const forbidPriceRes = await supMod.onRequestPost({
    request: makeSupReq(prodJwt, { action: 'sync_4tab_sheet', dryRun: false, sheetId: FORBIDDEN_PRICE_SHEET_ID, sheetRowsByTab }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(forbidPriceRes.status, 403);

  // 4) Security: block forbidden template sheet (403)
  const forbidTplRes = await supMod.onRequestPost({
    request: makeSupReq(prodJwt, { action: 'preview_4tab_sheet_sync', sheetId: FORBIDDEN_TEMPLATE_SHEET_ID, sheetRowsByTab }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(forbidTplRes.status, 403);

  // 5) Security: block unauthorized arbitrary body.sheetId when env.SUPPLIER_MASTER_SHEET_ID is set (403)
  const arbitraryRes = await supMod.onRequestPost({
    request: makeSupReq(prodJwt, { action: 'sync_4tab_sheet', dryRun: false, sheetId: '1ARBITRARY_EVIL_SHEET_ID_999', sheetRowsByTab }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(arbitraryRes.status, 403);
  assert.equal((await arbitraryRes.json()).error, 'UNAUTHORIZED_SHEET_ID');

  // 6) Security: block Pilot Persona read-only (founder / accountant -> 403)
  const personaRes = await supMod.onRequestPost({
    request: makeSupReq(superJwt, { action: 'sync_4tab_sheet', dryRun: false, sheetRowsByTab }, { 'X-TT-Pilot-Persona': 'founder' }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(personaRes.status, 403);
  assert.equal((await personaRes.json()).error, 'PERSONA_PREVIEW_READ_ONLY');

  // 7) Security: block non-Admin/non-Product (Sales -> 403)
  const salesRes = await supMod.onRequestPost({
    request: makeSupReq(salesJwt, { action: 'preview_4tab_sheet_sync', sheetRowsByTab }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(salesRes.status, 403);
});

test('v6.8.37 [3/6] ops-sheet-bridge supplier_emails reads E(To)/F(CC)/G(Status) from EMAIL NHÀ CUNG CẤP while preserving KS001 no-dash', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const bridgeMod = await importEsm('functions', 'api', 'ops-sheet-bridge.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const db = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeBaseEnv({
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: JSON.stringify({ supplier_emails: [LIVE_SUPPLIER_MASTER_SHEET_ID] })
  });

  db.setDoc('ops_suppliers/KS001', {
    supplierCode: 'KS001',
    facilityId: 'fac-ks001',
    name: 'Four Points Đà Nẵng',
    serviceType: 'hotel',
    fundGroups: ['commit'],
    hasCommit: true,
    active: true
  });
  db.setDoc('ops_facilities/fac-ks001', {
    facilityId: 'fac-ks001',
    supplierCode: 'KS001',
    active: true
  });

  const req = await makeSignedBridgeReq({
    bridgeMod,
    edgeAuth,
    domain: 'supplier_emails',
    workbookId: LIVE_SUPPLIER_MASTER_SHEET_ID,
    payload: {
      headers: ['Mã NCC', 'Tên cơ sở', 'Khu vực', 'Loại', 'To', 'CC', 'Status', 'TTKS', 'ID cơ sở'],
      rows: [
        {
          'Mã NCC': 'KS001',
          'Tên cơ sở': 'Four Points Đà Nẵng',
          To: 'rsvn@fourpoints.vn',
          CC: 'dos@fourpoints.vn; sales@fourpoints.vn',
          Status: 'Đã xác minh',
          'ID cơ sở': 'fac-ks001'
        }
      ]
    }
  });

  const res = await bridgeMod.onRequestPost({ request: req, env, fetcher: db.fetcher });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.preserveNoDashCodes, true);
  assert.equal(body.sourceTab, 'EMAIL NHÀ CUNG CẤP');
  assert.deepEqual(body.sourceColumns, { To: 'E', CC: 'F', Status: 'G' });
  assert.equal(body.writtenCount, 1);

  const saved = db.getDoc('ops_suppliers/KS001');
  assert.equal(saved.supplierCode, 'KS001'); // No-dash preserved, zero bulk re-numbering!
  assert.equal(saved.bookingEmail, 'rsvn@fourpoints.vn');
  assert.deepEqual(saved.bookingCcEmails, ['dos@fourpoints.vn', 'sales@fourpoints.vn']);
  assert.equal(saved.emailVerified, true);
  assert.equal(saved.emailVerifiedStatus, 'Đã xác minh');
  assert.deepEqual(saved.fundGroups, ['commit']);
});

test('v6.8.37 [4/6] catalog_visibility_sync preserves SunWorld collapsed + rowGroups, marks catalogHidden preserving funds/history & invalidates Edge cache', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const bridgeMod = await importEsm('functions', 'api', 'ops-sheet-bridge.js');
  const edgeMod = await importEsm('functions', 'api', 'catalog-edge.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  edgeMod.clearCatalogEdgeCacheForTest();

  const db = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeBaseEnv({
    OPS_BRIDGE_WORKBOOK_ALLOWLIST: JSON.stringify({
      catalog_visibility_sync: ['WB_VISIBILITY_BRIDGE_01']
    })
  });

  // Seed supplier KS001 (hidden tab gid=909090909) with active Commit + Allotment + history!
  db.setDoc('ops_suppliers/KS001', {
    supplierCode: 'KS001',
    facilityId: 'furama-old-909090909',
    gid: '909090909',
    name: 'Furama Old Tab',
    serviceType: 'hotel',
    bookingEmail: 'rsvn@furama.vn',
    fundGroups: ['commit', 'quy_om'],
    hasCommit: true,
    hasQuyOm: true,
    notes: 'Lịch sử nội bộ quan trọng',
    active: true
  });
  db.setDoc('ops_facilities/furama-old-909090909', {
    facilityId: 'furama-old-909090909',
    supplierCode: 'KS001',
    active: true
  });
  db.setDoc('ops_supplier_commits/KS001', {
    supplierCode: 'KS001',
    hasCommitContract: true,
    totalCommitQuota: 150
  });
  db.setDoc('portal_public/stamp', {
    publicHash: 'old_hash_1',
    updatedAt: '2026-12-20T00:00:00Z'
  });

  // SunWorld tab (gid=555111222):
  // Row 12 (idx 11): actively user-hidden price row -> MUST be excluded!
  // Rows 13-15 (idx 12..14): SunWorld collapsed '+' note rowGroup -> MUST NEVER be hidden!
  // Row 16 (idx 15): hiddenByFilter personal filter view -> MUST NEVER be hidden!
  const rowMetadata = Array.from({ length: 16 }, () => ({}));
  rowMetadata[11] = { hiddenByUser: true };
  rowMetadata[12] = { hiddenByUser: true };
  rowMetadata[13] = { hiddenByUser: true };
  rowMetadata[14] = { hiddenByUser: true };
  rowMetadata[15] = { hiddenByUser: true, hiddenByFilter: true };
  const rowGroups = [
    { range: { dimension: 'ROWS', startIndex: 12, endIndex: 15 }, depth: 1, collapsed: true }
  ];

  const req = await makeSignedBridgeReq({
    bridgeMod,
    edgeAuth,
    domain: 'catalog_visibility_sync',
    workbookId: 'WB_VISIBILITY_BRIDGE_01',
    payload: {
      hiddenTabGids: ['909090909'],
      hiddenPriceRowsByGid: {
        '555111222': { rowMetadata, rowGroups }
      }
    }
  });

  const res = await bridgeMod.onRequestPost({ request: req, env, fetcher: db.fetcher });
  assert.equal(res.status, 200);
  const body = await res.json();

  assert.equal(body.ok, true);
  assert.equal(body.domain, 'catalog_visibility_sync');
  assert.deepEqual(body.hiddenTabGids, ['909090909']);
  assert.deepEqual(body.hiddenPriceRowsByGid['555111222'].activeHiddenRows, [12]);
  assert.deepEqual(body.hiddenPriceRowsByGid['555111222'].groupedCollapsedRows, [13, 14, 15]);
  assert.deepEqual(body.hiddenPriceRowsByGid['555111222'].filterHiddenRows, [16]);
  assert.deepEqual(body.activeHiddenPriceRowsByGid['555111222'], [12]);
  assert.deepEqual(body.markedHiddenSupplierCodes, ['KS001']);
  assert.equal(body.preservedSupplierFundsAndHistory, true);
  assert.equal(body.edgeCacheInvalidated, true);
  assert.ok(Number(body.edgeEpoch) > 0);

  // Verify portal_public/stamp updated
  const stamp = db.getDoc('portal_public/stamp');
  assert.deepEqual(stamp.hiddenTabGids, ['909090909']);
  assert.deepEqual(stamp.hiddenPriceRowsByGid['555111222'], [12]);

  // Verify KS001 marked catalogHidden: true while code, commit funds, allotment, notes & commit doc are 100% preserved!
  const sup = db.getDoc('ops_suppliers/KS001');
  assert.equal(sup.catalogHidden, true);
  assert.equal(sup.active, true);
  assert.equal(sup.supplierCode, 'KS001');
  assert.deepEqual(sup.fundGroups, ['commit', 'quy_om']);
  assert.equal(sup.hasCommit, true);
  assert.equal(sup.hasQuyOm, true);
  assert.equal(sup.notes, 'Lịch sử nội bộ quan trọng');
  assert.equal(db.getDoc('ops_facilities/furama-old-909090909').catalogHidden, true);
  assert.equal(db.getDoc('ops_supplier_commits/KS001').totalCommitQuota, 150);
});

test('v6.8.37 [5/6] catalog-edge dynamic hidden GID filtering hides tabs in type=index & returns 404 HOTEL_HIDDEN on type=hotel_full for CTV while keeping Ops/Staff intact', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const edgeMod = await importEsm('functions', 'api', 'catalog-edge.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  edgeMod.clearCatalogEdgeCacheForTest();

  // Unit tests for isHotelHiddenByVisibility
  const dynSet = new Set(['909090909']);
  assert.equal(edgeMod.isHotelHiddenByVisibility({ id: 'h-1', gid: '1806463916' }, dynSet), true);
  assert.equal(edgeMod.isHotelHiddenByVisibility({ id: 'furama-909090909', gid: '909090909' }, dynSet), true);
  assert.equal(edgeMod.isHotelHiddenByVisibility({ id: 'h-2', gid: '12345', sheetHidden: true }, dynSet), true);
  assert.equal(edgeMod.isHotelHiddenByVisibility({ id: 'h-3', gid: '1026729019' }, dynSet), false);

  const db = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeBaseEnv();
  const vault = env.CTV_VAULT_KEY;

  db.setDoc('portal_public/stamp', {
    publicHash: 'pub_vis_2',
    hiddenTabGids: ['909090909'],
    updatedAt: '2026-12-24T09:00:00Z'
  });
  db.setDoc(`portal_vault/${vault}/meta/index`, {
    revision: 'rev_vis_1',
    indexHash: 'idx_vis_1',
    schemaVersion: 2,
    itemsJson: JSON.stringify([
      { id: 'four-points-1026729019', gid: '1026729019', hotelName: 'Four Points Active', minPrice: 2150000 },
      { id: 'furama-old-909090909', gid: '909090909', hotelName: 'Furama Dynamically Hidden', minPrice: 3100000 },
      { id: 'legacy-1806463916', gid: '1806463916', hotelName: 'Legacy Static Hidden', minPrice: 1900000 },
      { id: 'flagged-hidden', gid: '777888', sheetHidden: true, hotelName: 'Sheet Flagged Hidden', minPrice: 2500000 }
    ])
  });
  db.setDoc(`portal_vault/${vault}/hotels/furama-old-909090909`, {
    revision: 'rev_h1',
    productJson: JSON.stringify({
      id: 'furama-old-909090909',
      gid: '909090909',
      hotelName: 'Furama Dynamically Hidden',
      programs: [{ id: 'p1', title: 'COMMIT 2027' }]
    })
  });
  db.setDoc('portal_media/furama-old-909090909', {
    hotelId: 'furama-old-909090909',
    gid: '909090909',
    mediaStatus: 'READY'
  });

  const ctvJwt = await mintJwt(edgeAuth, { uid: 'ctv_001', email: 'ctv1@gmail.com', role: 'ctv' });
  const staffJwt = await mintJwt(edgeAuth, { uid: 'staff_001', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true, isStaff: true });

  // 1) type=index filters out dynamically hidden + statically hidden + sheetHidden tabs
  const idxRes = await edgeMod.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=index', {
      headers: { Authorization: `Bearer ${ctvJwt}` }
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(idxRes.status, 200);
  const idxBody = await idxRes.json();
  assert.equal(idxBody.ok, true);
  assert.equal(idxBody.items.length, 1);
  assert.equal(idxBody.items[0].gid, '1026729019');

  // 2) type=hotel_full returns 404 HOTEL_HIDDEN for CTV readers
  const ctvFullRes = await edgeMod.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=hotel_full&id=furama-old-909090909', {
      headers: { Authorization: `Bearer ${ctvJwt}` }
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(ctvFullRes.status, 404);
  const ctvFullBody = await ctvFullRes.json();
  assert.equal(ctvFullBody.ok, false);
  assert.equal(ctvFullBody.error, 'HOTEL_HIDDEN');

  // 3) type=hotel_full keeps internal Ops/Staff data intact (200 with product)
  const staffFullRes = await edgeMod.onRequestGet({
    request: new Request('https://ctv.timestravel.vn/api/catalog-edge?type=hotel_full&id=furama-old-909090909', {
      headers: { Authorization: `Bearer ${staffJwt}` }
    }),
    env,
    fetcher: db.fetcher
  });
  assert.equal(staffFullRes.status, 200);
  const staffFullBody = await staffFullRes.json();
  assert.equal(staffFullBody.ok, true);
  assert.equal(staffFullBody.product.gid, '909090909');
  assert.equal(staffFullBody.catalogHidden, true);
});

test('v6.8.37 [6/6] Parser extractActiveHiddenPriceRowNumbers & parse() skip user-hidden rows while preserving SunWorld collapsed + rowGroups & filter views + Hygiene', async () => {
  const Parser = require(resolveRepo('src', 'Parser.js'));
  assert.equal(typeof Parser.extractActiveHiddenPriceRowNumbers, 'function');

  const cell = (text, number = null) => ({ text: String(text), number, links: [] });
  const prelude = Array.from({ length: 10 }, (_, i) => (
    i === 0 ? [cell('TÊN KHÁCH SẠN'), cell('SUNWORLD BA NA TEST')] : [cell('')]
  ));

  // Rows 11..17 (0-based 10..16):
  // Row 11 (idx 10): PROMO 2027
  // Row 12 (idx 11): HẠNG PHÒNG | 01/01/2027 - 31/03/2027
  // Row 13 (idx 12): Deluxe Active -> 2.000.000 (visible)
  // Row 14 (idx 13): Deluxe User Hidden -> 1.500.000 (hiddenByUser: true -> MUST BE SKIPPED!)
  // Row 15 (idx 14): SunWorld Grouped Row -> 1.800.000 (hiddenByUser: true INSIDE collapsed '+' rowGroup -> MUST BE KEPT!)
  // Row 16 (idx 15): Filter Hidden Row -> 1.900.000 (hiddenByUser: true + hiddenByFilter: true -> MUST BE KEPT!)
  const rows = [
    ...prelude,
    [cell('PROMO 2027')],
    [cell('HẠNG PHÒNG'), cell('01/01/2027 - 31/03/2027')],
    [cell('Deluxe Active'), cell('2.000.000', 2000000)],
    [cell('Deluxe User Hidden'), cell('1.500.000', 1500000)],
    [cell('SunWorld Grouped Row'), cell('1.800.000', 1800000)],
    [cell('Filter Hidden Row'), cell('1.900.000', 1900000)]
  ];

  const rowMetadata = Array.from({ length: rows.length }, () => ({}));
  rowMetadata[13] = { hiddenByUser: true };
  rowMetadata[14] = { hiddenByUser: true };
  rowMetadata[15] = { hiddenByUser: true, hiddenByFilter: true };

  const rowGroups = [
    { range: { dimension: 'ROWS', startIndex: 14, endIndex: 15 }, depth: 1, collapsed: true }
  ];

  const extracted = Parser.extractActiveHiddenPriceRowNumbers({ rowMetadata, rowGroups });
  assert.deepEqual(extracted.activeHiddenRows, [14]);
  assert.deepEqual(extracted.groupedCollapsedRows, [15]);
  assert.deepEqual(extracted.filterHiddenRows, [16]);

  const parsed = Parser.parse({
    gid: 555111222,
    title: 'SUNWORLD BA NA TEST',
    hidden: false,
    rows,
    merges: [],
    rowMetadata,
    rowGroups
  });

  const roomNames = parsed.programs[0].prices[0].rows.map((r) => r.room);
  assert.deepEqual(roomNames, ['Deluxe Active', 'SunWorld Grouped Row', 'Filter Hidden Row']);
  assert.equal(roomNames.includes('Deluxe User Hidden'), false);

  // Zero-Emoji & forbidden legacy domain hygiene across all owned files
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  for (const rel of [
    'functions/api/ops-suppliers.js',
    'functions/api/ops-sheet-bridge.js',
    'functions/api/catalog-edge.js',
    'src/Parser.js',
    'tests/v6837_api_suppliers_hidden_sync.test.cjs'
  ]) {
    const txt = readText(rel);
    assert.equal(emojiRe.test(txt), false, `Zero-Emoji violated in ${rel}`);
    assert.equal(/github\.io|www\.timestravel\.vn/i.test(txt), false, `Forbidden legacy domain found in ${rel}`);
  }
});
