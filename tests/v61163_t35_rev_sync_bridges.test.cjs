'use strict';

/**
 * Times Travel CTV v6.11.63 — M35.01 Auto 30-min TTL Read-Through Supplier Phone Sync
 * & M35.11/M35.18 Reconcile 2027 Connection Diagnostics (`w1-sync-v63`)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const MASTER_SHEET_ID = '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20';
const RECONCILE_BRIDGE_SHEET_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';
const FORBIDDEN_PRICE_SHEET_ID = '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY';
const VOCO_FACILITY_ID = 'c4cf1bd493a24b28f5a6fcf1a9765004';
const SA_EMAIL = 'sa-ops-v63@timestravelctv.iam.gserviceaccount.com';

function makeRsa(kid = 'kid-v61163-sync') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, { uid, email, role = 'super_admin', isSuperAdmin = true }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    {
      aud: 'timestravelctv',
      iss: 'https://securetoken.google.com/timestravelctv',
      sub: uid,
      email,
      role,
      isSuperAdmin,
      isStaff: true,
      iat,
      exp: iat + 3600
    },
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeKsHeaderRow() {
  const r = new Array(20).fill('');
  r[0] = 'MIỀN';
  r[1] = 'KHU VỰC';
  r[2] = 'HẠNG SAO';
  r[3] = 'TÊN KHÁCH SẠN';
  r[5] = 'EMAIL ĐẶT PHÒNG / LIÊN HỆ';
  r[6] = 'SĐT / LIÊN HỆ KS';
  r[7] = 'PHỤ TRÁCH NGUỒN';
  r[18] = 'MÃ NCC WEB';
  r[19] = 'ID WEB';
  return r;
}

function makeKsRow({ region = 'ĐÀ NẴNG', name = '', phone = '', colS = '', colT = '' } = {}) {
  const r = new Array(20).fill('');
  r[0] = 'Miền Trung';
  r[1] = region;
  r[2] = '5*';
  r[3] = name;
  r[6] = phone;
  r[18] = colS;
  r[19] = colT;
  return r;
}

function makeCommitHeaderRow() {
  const r = new Array(24).fill('');
  r[0] = 'PHÂN LOẠI';
  r[1] = 'KHU VỰC';
  r[2] = 'TÊN KHÁCH SẠN / RESORT';
  r[5] = 'SĐT / LIÊN HỆ KS';
  r[21] = 'MÃ NCC WEB';
  return r;
}

function makeCommitRow({ name = '', phoneF = '', colV = '' } = {}) {
  const r = new Array(24).fill('');
  r[0] = 'COMMIT';
  r[1] = 'ĐÀ NẴNG';
  r[2] = name;
  r[5] = phoneF;
  r[21] = colV;
  return r;
}

function makeKsKhacHeaderRow() {
  const r = new Array(10).fill('');
  r[2] = 'MÃ NCC WEB';
  r[5] = 'TÊN KS CHUẨN';
  r[8] = 'SĐT / LIÊN HỆ';
  return r;
}

/**
 * Build realistic KS TOÀN QUỐC values starting at row 5 (index 0 = header row 5,
 * index 362 = real sheet row 367 containing VOCO BA NA HILLS 5* / KS0007 / G367 = "0236 3886 999").
 */
function buildKsGridWithVocoAtRow367(vocoPhone = '0236 3886 999') {
  const rows = [makeKsHeaderRow()];
  // Pad rows 6..366 (361 filler rows) so index 362 corresponds strictly to Sheet row 367
  for (let rowNum = 6; rowNum < 367; rowNum += 1) {
    rows.push([]);
  }
  rows.push(makeKsRow({
    region: 'ĐÀ NẴNG',
    name: 'VOCO BA NA HILLS 5*',
    phone: vocoPhone,
    colS: 'KS0007',
    colT: VOCO_FACILITY_ID
  }));
  return rows;
}

function makeMockPlatform(edgeAuth, pubJwk, {
  ksGrid = null,
  commitGrid = null,
  ksKhacGrid = null,
  sheetsStatus = 200
} = {}) {
  const docs = new Map();
  let txSeq = 1;
  let sheetsBatchGetCalls = 0;

  const state = {
    ksGrid: ksGrid ? structuredClone(ksGrid) : buildKsGridWithVocoAtRow367(),
    commitGrid: commitGrid ? structuredClone(commitGrid) : [makeCommitHeaderRow()],
    ksKhacGrid: ksKhacGrid ? structuredClone(ksKhacGrid) : [makeKsKhacHeaderRow()],
    sheetsStatus
  };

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
      updateTime: '2026-12-31T00:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v61163-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('/values:batchGet')) {
      sheetsBatchGetCalls += 1;
      if (state.sheetsStatus !== 200) {
        return new Response(JSON.stringify({ error: { code: state.sheetsStatus, message: 'Forbidden' } }), {
          status: state.sheetsStatus
        });
      }
      const parsedUrl = new URL(url);
      const requestedRanges = parsedUrl.searchParams.getAll('ranges');
      const valueRanges = requestedRanges.map((rng) => {
        if (rng.includes('KS TOÀN QUỐC')) return { range: rng, values: structuredClone(state.ksGrid) };
        if (rng.includes('COMMIT - VOUCHER - TOP ACCOUNT')) return { range: rng, values: structuredClone(state.commitGrid) };
        return { range: rng, values: structuredClone(state.ksKhacGrid) };
      });
      return new Response(JSON.stringify({ valueRanges }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) return new Response('{}', { status: 200 });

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
          if (k.startsWith(`${rel}/`) && !k.slice(rel.length + 1).includes('/')) {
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
    return new Response(JSON.stringify({ error: `UNHANDLED_${url}` }), { status: 500 });
  }

  return {
    docs,
    state,
    setDoc,
    getDoc,
    fetcher,
    getSheetsBatchGetCalls: () => sheetsBatchGetCalls,
    resetSheetsBatchGetCalls: () => { sheetsBatchGetCalls = 0; }
  };
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: SA_EMAIL,
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    SUPPLIER_MASTER_SHEET_ID: MASTER_SHEET_ID,
    ...extra
  };
}

function seedBase(platform) {
  platform.setDoc('ops_system_config/default', { activeDataEnv: 'live', supplierMasterSheetId: MASTER_SHEET_ID });
  platform.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    staffId: 'NV001',
    name: 'Founder',
    staffRole: 'founder',
    isSuperAdmin: true,
    active: true,
    permissions: { ops_access: true, ops_suppliers: true, ops_finance: true }
  });
}

async function callList(opsSuppliers, env, platform, jwt, body = {}, nowMs = Date.parse('2026-12-31T01:00:00Z')) {
  const req = new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`
    },
    body: JSON.stringify({ action: 'list', ...body })
  });
  const res = await opsSuppliers.onRequestPost({
    request: req,
    env,
    fetcher: platform.fetcher,
    nowMs
  });
  const data = await res.json();
  return { status: res.status, data };
}

/* ============================================================================
 * 1. M35.01: VOCO KS0007 (G367 = "0236 3886 999") auto read-through in handleList
 * ============================================================================ */
test('M35.01 [TC01]: handleList read-through pulls VOCO BA NA HILLS 5* (KS0007 / G367 = "0236 3886 999") immediately & persists to Firestore + ops_meta', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    ksGrid: buildKsGridWithVocoAtRow367('0236 3886 999')
  });
  const env = makeEnv();
  seedBase(platform);
  platform.setDoc('ops_suppliers/KS0007', {
    supplierCode: 'KS0007',
    shortSupplierCode: 'KS0007',
    facilityId: VOCO_FACILITY_ID,
    serviceType: 'hotel',
    name: 'VOCO BA NA HILLS 5*',
    region: 'ĐÀ NẴNG',
    phone: '',
    phoneRawText: '',
    active: true
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'uid-v63-1', email: 'founder@timestravel.vn', isSuperAdmin: true });
  const t0 = Date.parse('2026-12-31T01:00:00Z');
  const res = await callList(opsSuppliers, env, platform, jwt, {}, t0);

  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  assert.equal(platform.getSheetsBatchGetCalls(), 1, 'Should invoke Google Sheets values:batchGet once');

  const voco = res.data.suppliers.find((s) => s.supplierCode === 'KS0007');
  assert.ok(voco, 'VOCO KS0007 must be returned in handleList');
  assert.equal(voco.phoneRawText, '0236 3886 999', 'handleList must return synced phoneRawText immediately');
  assert.equal(voco.phone, '0236 3886 999');
  assert.equal(voco.phoneSource, 'ks_toan_quoc');

  // Persisted to ops_suppliers & ops_meta/supplier_phone_sync_state
  const savedSup = platform.getDoc('ops_suppliers/KS0007');
  assert.equal(savedSup.phoneRawText, '0236 3886 999');
  const savedMeta = platform.getDoc('ops_meta/supplier_phone_sync_state');
  assert.ok(savedMeta, 'ops_meta/supplier_phone_sync_state must be persisted');
  assert.equal(savedMeta.lastSyncedAt, new Date(t0).toISOString());
  assert.equal(savedMeta.lastErrorStatus, 0);

  // phoneSyncMeta diagnostic & zero secret leak
  assert.equal(res.data.phoneSyncMeta.status, 'synced');
  assert.equal(res.data.phoneSyncMeta.lastErrorStatus, 0);
  assert.equal(res.data.phoneSyncMeta.sheetId, MASTER_SHEET_ID);
  assert.equal(res.data.phoneSyncMeta.serviceAccountEmail, SA_EMAIL);
  assert.equal(JSON.stringify(res.data.phoneSyncMeta).includes('BEGIN PRIVATE KEY'), false);
});

/* ============================================================================
 * 2. M35.01: 30-min TTL Cache (0 Sheets API calls within 30m, refreshes after 30m)
 * ============================================================================ */
test('M35.01 [TC02]: Within 30-min TTL handleList serves cached state with 0 Sheets calls; refreshes after 30 min; skips on hasInlineCatalog or missing SA creds', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    ksGrid: buildKsGridWithVocoAtRow367('0236 3886 999')
  });
  const env = makeEnv();
  seedBase(platform);
  platform.setDoc('ops_suppliers/KS0007', {
    supplierCode: 'KS0007',
    facilityId: VOCO_FACILITY_ID,
    serviceType: 'hotel',
    name: 'VOCO BA NA HILLS 5*',
    phone: '',
    active: true
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'uid-v63-2', email: 'founder@timestravel.vn', isSuperAdmin: true });
  const t0 = Date.parse('2026-12-31T02:00:00Z');

  // Call 1: cold start -> syncs from Sheets
  const r1 = await callList(opsSuppliers, env, platform, jwt, {}, t0);
  assert.equal(r1.status, 200);
  assert.equal(r1.data.phoneSyncMeta.status, 'synced');
  assert.equal(platform.getSheetsBatchGetCalls(), 1);

  // Call 2: +15 minutes (< 30 min TTL) -> MUST use cache, 0 Sheets API calls!
  const t15 = t0 + 15 * 60 * 1000;
  const r2 = await callList(opsSuppliers, env, platform, jwt, {}, t15);
  assert.equal(r2.status, 200);
  assert.equal(r2.data.phoneSyncMeta.status, 'cached');
  assert.equal(platform.getSheetsBatchGetCalls(), 1, 'Must NOT call Sheets API while within 30-min TTL');
  assert.equal(r2.data.suppliers.find((s) => s.supplierCode === 'KS0007').phoneRawText, '0236 3886 999');

  // Call 3: +31 minutes (>= 30 min TTL) with updated phone on Sheet -> refreshes immediately
  platform.state.ksGrid = buildKsGridWithVocoAtRow367('0236 3886 999 / +84 905 111 222 (Lễ tân)');
  const t31 = t0 + 31 * 60 * 1000;
  const r3 = await callList(opsSuppliers, env, platform, jwt, {}, t31);
  assert.equal(r3.status, 200);
  assert.equal(r3.data.phoneSyncMeta.status, 'synced');
  assert.equal(platform.getSheetsBatchGetCalls(), 2);
  assert.equal(
    r3.data.suppliers.find((s) => s.supplierCode === 'KS0007').phoneRawText,
    '0236 3886 999 / +84 905 111 222 (Lễ tân)'
  );

  // Direct helper checks: hasInlineCatalog=true and missing SA creds skip with 0 network calls
  let networkCalled = false;
  const guardFetcher = async () => { networkCalled = true; throw new Error('SHOULD_NOT_FETCH'); };
  const skipInline = await opsSuppliers.maybeReadThroughSyncSupplierPhones(env, 'tok', [], guardFetcher, { hasInlineCatalog: true });
  assert.equal(skipInline.phoneSyncMeta.status, 'skipped');
  assert.equal(networkCalled, false);

  const skipNoCreds = await opsSuppliers.maybeReadThroughSyncSupplierPhones(
    { SUPPLIER_MASTER_SHEET_ID: MASTER_SHEET_ID },
    'tok',
    [],
    guardFetcher,
    {}
  );
  assert.equal(skipNoCreds.phoneSyncMeta.status, 'skipped');
  assert.equal(networkCalled, false);
});

/* ============================================================================
 * 3. M35.01: Fail-Closed & Zero-Wipe on Sheets 403 + 10-min error cooldown
 * ============================================================================ */
test('M35.01 [TC03]: Sheets 403 is Fail-Closed & Zero-Wipe (handleList stays 200, preserves existing SĐT, records lastErrorStatus=403, enforces 10-min cooldown, 0 private key leak)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, { sheetsStatus: 403 });
  const env = makeEnv();
  seedBase(platform);
  platform.setDoc('ops_suppliers/KS0007', {
    supplierCode: 'KS0007',
    facilityId: VOCO_FACILITY_ID,
    serviceType: 'hotel',
    name: 'VOCO BA NA HILLS 5*',
    phone: '0236 3886 999',
    phoneRawText: '0236 3886 999',
    active: true
  });

  const jwt = await mintJwt(edgeAuth, { uid: 'uid-v63-3', email: 'founder@timestravel.vn', isSuperAdmin: true });
  const t0 = Date.parse('2026-12-31T03:00:00Z');

  // Call 1: Sheets returns 403 -> handleList MUST still succeed 200 and preserve existing SĐT
  const r1 = await callList(opsSuppliers, env, platform, jwt, {}, t0);
  assert.equal(r1.status, 200);
  assert.equal(r1.data.ok, true);
  assert.equal(platform.getSheetsBatchGetCalls(), 1);

  const voco = r1.data.suppliers.find((s) => s.supplierCode === 'KS0007');
  assert.equal(voco.phoneRawText, '0236 3886 999', 'Zero-Wipe: existing SĐT must be preserved on Sheets 403');
  assert.equal(platform.getDoc('ops_suppliers/KS0007').phoneRawText, '0236 3886 999');

  assert.equal(r1.data.phoneSyncMeta.status, 'sheet_error');
  assert.equal(r1.data.phoneSyncMeta.lastErrorStatus, 403);
  assert.equal(r1.data.phoneSyncMeta.sheetId, MASTER_SHEET_ID);
  assert.equal(r1.data.phoneSyncMeta.serviceAccountEmail, SA_EMAIL);
  assert.equal(r1.data.phoneSyncMeta.zeroWipeProtected, true);
  const serializedMeta = JSON.stringify(r1.data.phoneSyncMeta);
  assert.equal(serializedMeta.includes('PRIVATE KEY'), false);
  assert.equal(serializedMeta.includes('sa-v61163-token'), false);

  // Meta doc recorded lastErrorStatus=403 & lastErrorAt
  const metaDoc = platform.getDoc('ops_meta/supplier_phone_sync_state');
  assert.equal(metaDoc.lastErrorStatus, 403);
  assert.equal(metaDoc.lastErrorAt, new Date(t0).toISOString());

  // Call 2: +5 minutes (< 10 min error cooldown) -> 0 Sheets calls, returns sheet_error with cooldownActive=true
  const r2 = await callList(opsSuppliers, env, platform, jwt, {}, t0 + 5 * 60 * 1000);
  assert.equal(r2.status, 200);
  assert.equal(platform.getSheetsBatchGetCalls(), 1, 'Must respect 10-min error cooldown');
  assert.equal(r2.data.phoneSyncMeta.status, 'sheet_error');
  assert.equal(r2.data.phoneSyncMeta.lastErrorStatus, 403);
  assert.equal(r2.data.phoneSyncMeta.cooldownActive, true);
});

/* ============================================================================
 * 4. M35.01: planSupplierPhonesThreeTierSync matches KS0007 by supplierCode,
 *            shortSupplierCode, and facilityId while preserving all formats
 * ============================================================================ */
test('M35.01 [TC04]: planSupplierPhonesThreeTierSync matches KS0007 via supplierCode, shortSupplierCode, or facilityId and preserves verbatim strings', async () => {
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');

  const ksValues = [
    makeKsHeaderRow(),
    makeKsRow({ name: 'VOCO A', phone: '0236 3886 999', colS: 'KS0007', colT: VOCO_FACILITY_ID }),
    makeKsRow({ name: 'VOCO B', phone: '+84 236 3886 999 / 0905 777 888 (Sale Nga)', colS: 'KS0008', colT: 'fac-b-only' }),
    makeKsRow({ name: 'VOCO C', phone: '0236 3999 000 (Lễ tân)', colS: '', colT: 'fac-id-match-only' })
  ];
  const commitValues = [
    makeCommitHeaderRow(),
    makeCommitRow({ name: 'VOCO A', phoneF: '+84 912 345 678 (Commit)', colV: 'KS0007' })
  ];

  // Case 1: Match by supplierCode === 'KS0007'
  const p1 = opsSuppliers.planSupplierPhonesThreeTierSync({
    suppliers: [{ supplierCode: 'KS0007', name: 'VOCO BA NA HILLS 5*', phone: '', active: true }],
    ksValues,
    commitValues
  });
  assert.equal(p1.updates.length, 1);
  assert.equal(p1.updates[0].nextDoc.phoneRawText, '0236 3886 999');
  assert.equal(p1.updates[0].nextDoc.commitContactPhone, '+84 912 345 678 (Commit)');

  // Case 2: Match by shortSupplierCode === 'KS0007' on legacy NCC doc
  const p2 = opsSuppliers.planSupplierPhonesThreeTierSync({
    suppliers: [{ supplierCode: 'NCC-000367', shortSupplierCode: 'KS0007', name: 'VOCO BA NA HILLS 5*', phone: '', active: true }],
    ksValues,
    commitValues
  });
  assert.equal(p2.updates.length, 1);
  assert.equal(p2.updates[0].supplierCode, 'NCC-000367');
  assert.equal(p2.updates[0].nextDoc.phoneRawText, '0236 3886 999');

  // Case 3: Match by facilityId === 'c4cf1bd493a24b28f5a6fcf1a9765004' (even when supplierCode differs)
  const p3 = opsSuppliers.planSupplierPhonesThreeTierSync({
    suppliers: [
      { supplierCode: 'NCC-000999', facilityId: VOCO_FACILITY_ID, name: 'VOCO BA NA HILLS 5*', phone: '', active: true },
      { supplierCode: 'KS0008', name: 'VOCO B', phone: '', active: true },
      { supplierCode: 'NCC-000888', facilityId: 'fac-id-match-only', name: 'VOCO C', phone: '', active: true }
    ],
    ksValues,
    commitValues: [makeCommitHeaderRow()]
  });
  const map3 = new Map(p3.updates.map((u) => [u.supplierCode, u.nextDoc]));
  assert.equal(map3.get('NCC-000999').phoneRawText, '0236 3886 999');
  assert.equal(map3.get('KS0008').phoneRawText, '+84 236 3886 999 / 0905 777 888 (Sale Nga)');
  assert.equal(map3.get('NCC-000888').phoneRawText, '0236 3999 000 (Lễ tân)');
});

/* ============================================================================
 * 5. M35.11 & M35.18: getReconcile2027ConnectionDiagnostics + Fail-Closed intact
 * ============================================================================ */
test('M35.11 & M35.18 [TC05]: getReconcile2027ConnectionDiagnostics reports clear missing/config/forbidden/env steps & preserves Fail-Closed writable check with 0 secret leaks', async () => {
  const fsLib = await importEsm('functions', '_lib', 'opsFirestore.js');

  // Fail-Closed check MUST stay 100% intact
  assert.equal(fsLib.resolveReconcile2027WritableSheetId({}, {}).ok, false);
  assert.equal(fsLib.resolveReconcile2027WritableSheetId({}, { reconcile2027SheetId: RECONCILE_BRIDGE_SHEET_ID }).ok, false);
  assert.equal(fsLib.resolveReconcile2027WritableSheetId({ RECONCILE_2027_SHEET_ID: RECONCILE_BRIDGE_SHEET_ID }, {}).ok, true);
  assert.equal(fsLib.resolveReconcile2027WritableSheetId({ RECONCILE_2027_SHEET_ID: FORBIDDEN_PRICE_SHEET_ID }, {}).ok, false);

  // Case A: Missing both env & config
  const dMissing = fsLib.getReconcile2027ConnectionDiagnostics({}, {});
  assert.equal(dMissing.configured, false);
  assert.equal(dMissing.source, 'missing');
  assert.equal(dMissing.sheetId, '');
  assert.equal(dMissing.expectedSheetId, RECONCILE_BRIDGE_SHEET_ID);
  assert.equal(dMissing.serviceAccountEmail, '');
  assert.ok(Array.isArray(dMissing.missingSteps) && dMissing.missingSteps.length >= 2);
  assert.ok(dMissing.missingSteps.some((s) => s.includes('RECONCILE_2027_SHEET_ID') && s.includes(RECONCILE_BRIDGE_SHEET_ID)));
  assert.ok(dMissing.missingSteps.some((s) => s.includes('FB_SA_CLIENT_EMAIL')));

  // Case B: Only Firestore config has bridge ID, env missing -> Fail-Closed (configured=false, source='config')
  const dConfigOnly = fsLib.getReconcile2027ConnectionDiagnostics(
    { FB_SA_CLIENT_EMAIL: SA_EMAIL, FB_SA_PRIVATE_KEY: SHARED_RSA.pem },
    { reconcile2027SheetId: RECONCILE_BRIDGE_SHEET_ID }
  );
  assert.equal(dConfigOnly.configured, false);
  assert.equal(dConfigOnly.source, 'config');
  assert.equal(dConfigOnly.sheetId, RECONCILE_BRIDGE_SHEET_ID);
  assert.equal(dConfigOnly.expectedSheetId, RECONCILE_BRIDGE_SHEET_ID);
  assert.equal(dConfigOnly.serviceAccountEmail, SA_EMAIL);
  assert.ok(dConfigOnly.missingSteps.some((s) => s.includes('RECONCILE_2027_SHEET_ID')));
  assert.ok(dConfigOnly.missingSteps.some((s) => s.includes(SA_EMAIL)));
  assert.equal(JSON.stringify(dConfigOnly).includes('PRIVATE KEY'), false, 'MUST NEVER leak private key');

  // Case C: Forbidden sheet ID in env -> Fail-Closed (configured=false)
  const dForbidden = fsLib.getReconcile2027ConnectionDiagnostics(
    { RECONCILE_2027_SHEET_ID: FORBIDDEN_PRICE_SHEET_ID, FB_SA_CLIENT_EMAIL: SA_EMAIL },
    {}
  );
  assert.equal(dForbidden.configured, false);
  assert.equal(dForbidden.source, 'env');
  assert.equal(dForbidden.sheetId, FORBIDDEN_PRICE_SHEET_ID);
  assert.ok(dForbidden.missingSteps.some((s) => s.includes('cấm ghi') && s.includes(RECONCILE_BRIDGE_SHEET_ID)));

  // Case D: Fully configured via env + SA email -> configured=true, missingSteps=[]
  const dConfigured = fsLib.getReconcile2027ConnectionDiagnostics(
    {
      RECONCILE_2027_SHEET_ID: RECONCILE_BRIDGE_SHEET_ID,
      FB_SA_CLIENT_EMAIL: SA_EMAIL,
      FB_SA_PRIVATE_KEY: SHARED_RSA.pem
    },
    {}
  );
  assert.equal(dConfigured.configured, true);
  assert.equal(dConfigured.source, 'env');
  assert.equal(dConfigured.sheetId, RECONCILE_BRIDGE_SHEET_ID);
  assert.equal(dConfigured.expectedSheetId, RECONCILE_BRIDGE_SHEET_ID);
  assert.equal(dConfigured.serviceAccountEmail, SA_EMAIL);
  assert.deepEqual(dConfigured.missingSteps, []);
  assert.equal(JSON.stringify(dConfigured).includes('PRIVATE KEY'), false, 'MUST NEVER leak private key');
});

/* ============================================================================
 * 6. Hygiene: ZERO Unicode Emoji across all 3 owned files
 * ============================================================================ */
test('v6.11.63 Hygiene [TC06]: ZERO Unicode Emoji across owned files', () => {
  const ownedFiles = [
    'functions/api/ops-suppliers.js',
    'functions/_lib/opsFirestore.js',
    'tests/v61163_t35_rev_sync_bridges.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = readRepo(rel);
    const match = STRICT_EMOJI_RE.exec(src);
    assert.equal(match, null, `Found forbidden Unicode Emoji in ${rel}: ${match ? match[0] : ''}`);
  }
});
