'use strict';

/**
 * Times Travel CTV v6.11.46 — Thẻ 32, Batch 2, Mục #11 M11 ([11.1] PA A & [11.2])
 * Acceptance tests (6 cases + Fail-Closed / Forbidden Sheet / RBAC / Hygiene) for
 * Web -> Google Sheet `NGUỒN HÀNG` (`1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20`),
 * tab `KS TOÀN QUỐC` (`gid=1901000001`, A5:T1000, sole match key Column T = `ID WEB`).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;

const MASTER_SHEET_ID = '1q7UoFMxJuRDv9nFxftRk5lcj0p7djBlpHCjVtWTTK20';
const FORBIDDEN_PRICE_SHEET_ID = '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY';

function makeRsa(kid = 'kid-v61146-m11') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v61146-m11-shared');

async function mintJwt(edgeAuth, { uid, email, role = 'staff', isSuperAdmin = false, isStaff = true }) {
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

function makeKsHeaderRow(colSLabel = 'MÃ NCC WEB', colTLabel = 'ID WEB') {
  const row = new Array(20).fill('');
  row[0] = 'MIỀN';
  row[1] = 'KHU VỰC';
  row[2] = 'HẠNG SAO';
  row[3] = 'TÊN KHÁCH SẠN';
  row[4] = 'LOẠI HÌNH';
  row[5] = 'EMAIL ĐẶT PHÒNG';
  row[12] = 'MÃ TOURKIT';
  row[15] = 'LINK BẢNG GIÁ';
  row[17] = 'TTKS ID';
  row[18] = colSLabel;
  row[19] = colTLabel;
  return row;
}

function makeKsDataRow({
  mien = 'Miền Trung',
  region = 'Đà Nẵng',
  star = '5*',
  name = 'Khách sạn Mẫu',
  type = 'Resort',
  email = 'rsvn@sample.vn',
  tourkit = '',
  productLink = '',
  ttks = '',
  colS = '',
  colT = '',
  extraCols = {}
} = {}) {
  const row = new Array(20).fill('');
  row[0] = mien;
  row[1] = region;
  row[2] = star;
  row[3] = name;
  row[4] = type;
  row[5] = email;
  row[12] = tourkit;
  row[15] = productLink;
  row[17] = ttks;
  row[18] = colS;
  row[19] = colT;
  for (const [idxStr, val] of Object.entries(extraCols)) {
    const idx = Number(idxStr);
    if (Number.isInteger(idx) && idx >= 0 && idx < 20) row[idx] = val;
  }
  return row;
}

function makeEmailHeaderRow() {
  return ['Mã NCC', 'Tên cơ sở', 'Loại dịch vụ', 'Khu vực', 'To', 'CC', 'Trạng thái', 'TTKS ID', 'ID NCC'];
}

function makeNccHeaderRow() {
  return ['Mã NCC', 'Nhà cung cấp', 'Loại dịch vụ', 'Phạm vi', 'Quỹ', 'Link', 'Trạng thái', 'Ghi chú', 'ID NCC'];
}

function makeMockPlatform(edgeAuth, pubJwk, {
  ksGrid = null,
  emailGrid = null,
  nccGrid = null,
  ksTabTitle = 'KS TOÀN QUỐC',
  onSheetsFetch = null
} = {}) {
  const docs = new Map();
  const sheetsRequests = [];
  const sheetsWriteCalls = [];
  const sheetsBatchUpdates = [];
  let txSeq = 1;

  // Stateful grids so live apply + idempotent re-run tests can observe real cell mutations
  const state = {
    ksGrid: ksGrid ? structuredClone(ksGrid) : [makeKsHeaderRow()],
    emailGrid: emailGrid ? structuredClone(emailGrid) : [makeEmailHeaderRow()],
    nccGrid: nccGrid ? structuredClone(nccGrid) : [makeNccHeaderRow()]
  };

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);
  const listCollection = (col) => {
    const out = [];
    const pref = `${col}/`;
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(pref) && !k.slice(pref.length).includes('/')) {
        out.push({ id: k.slice(pref.length), data: structuredClone(v) });
      }
    }
    return out;
  };

  function colLettersToIndex(letters) {
    let idx = 0;
    const up = String(letters || '').toUpperCase();
    for (let i = 0; i < up.length; i += 1) {
      idx = idx * 26 + (up.charCodeAt(i) - 64);
    }
    return idx - 1;
  }

  function applyRangeToGrid(rangeStr, values) {
    const m = /^'?([^'!]+)'?!([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/i.exec(String(rangeStr || '').trim());
    if (!m) return;
    const rawTab = m[1].replace(/''/g, "'");
    const startCol = colLettersToIndex(m[2]);
    const startRow = Number(m[3]);
    let targetGrid = null;
    let baseRow = 1;
    if (rawTab === ksTabTitle || rawTab === 'KS TOÀN QUỐC') {
      targetGrid = state.ksGrid;
      baseRow = 5;
    } else if (rawTab === 'EMAIL NHÀ CUNG CẤP') {
      targetGrid = state.emailGrid;
      baseRow = 3;
    } else if (rawTab === 'NCC DỊCH VỤ') {
      targetGrid = state.nccGrid;
      baseRow = 3;
    }
    if (!targetGrid) return;
    for (let rOff = 0; rOff < (values || []).length; rOff += 1) {
      const idx = (startRow + rOff) - baseRow;
      if (idx < 0) continue;
      while (targetGrid.length <= idx) targetGrid.push([]);
      const rowVals = Array.isArray(values[rOff]) ? values[rOff] : [];
      for (let cOff = 0; cOff < rowVals.length; cOff += 1) {
        targetGrid[idx][startCol + cOff] = rowVals[cOff];
      }
    }
  }

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2026-12-29T05:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v61146-m11-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      sheetsRequests.push({ url, method, body: init.body || '' });
      if (method !== 'GET') {
        sheetsWriteCalls.push({ url, method, body: init.body || '' });
      }
      if (typeof onSheetsFetch === 'function') {
        const custom = await onSheetsFetch(url, init);
        if (custom) return custom;
      }
      if (url.includes('fields=sheets.properties')) {
        return new Response(JSON.stringify({
          sheets: [
            { properties: { sheetId: 1901000001, title: ksTabTitle } },
            { properties: { sheetId: 2026122007, title: 'EMAIL NHÀ CUNG CẤP' } },
            { properties: { sheetId: 2026122731, title: 'NCC DỊCH VỤ' } }
          ]
        }), { status: 200 });
      }
      if (url.includes('/values:batchGet')) {
        const parsedUrl = new URL(url);
        const requestedRanges = parsedUrl.searchParams.getAll('ranges');
        const valueRanges = requestedRanges.map((rng) => {
          if (rng.includes(ksTabTitle) || rng.includes('KS TOÀN QUỐC')) {
            return { range: rng, values: structuredClone(state.ksGrid) };
          }
          if (rng.includes('NCC DỊCH VỤ')) {
            return { range: rng, values: structuredClone(state.nccGrid) };
          }
          return { range: rng, values: structuredClone(state.emailGrid) };
        });
        return new Response(JSON.stringify({ valueRanges }), { status: 200 });
      }
      if (url.includes('/values:batchUpdate')) {
        const payload = JSON.parse(init.body || '{}');
        sheetsBatchUpdates.push({ url, payload });
        for (const item of (payload.data || [])) {
          applyRangeToGrid(item.range, item.values);
        }
        return new Response(JSON.stringify({ totalUpdatedCells: (payload.data || []).length }), { status: 200 });
      }
      if (url.includes('/values/')) {
        return new Response(JSON.stringify({ values: structuredClone(state.ksGrid) }), { status: 200 });
      }
      return new Response(JSON.stringify({ values: [] }), { status: 200 });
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
    listCollection,
    fetcher,
    sheetsRequests,
    sheetsWriteCalls,
    sheetsBatchUpdates
  };
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa-ops@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    SUPPLIER_MASTER_SHEET_ID: MASTER_SHEET_ID,
    ...extra
  };
}

function seedStaff(platform) {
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
  platform.setDoc('portal_admins/delegate@timestravel.vn', {
    email: 'delegate@timestravel.vn',
    staffId: 'NV002',
    name: 'Uy Quyen Dong Bo',
    staffRole: 'product',
    isProduct: true,
    active: true,
    permissions: { ops_access: true, ops_suppliers: true, ops_ks_toan_quoc_sync: true }
  });
  platform.setDoc('portal_admins/sp@timestravel.vn', {
    email: 'sp@timestravel.vn',
    staffId: 'NV003',
    name: 'Phong San Pham',
    staffRole: 'product',
    isProduct: true,
    active: true,
    permissions: { ops_access: true, ops_suppliers: true }
  });
  platform.setDoc('portal_admins/sales@timestravel.vn', {
    email: 'sales@timestravel.vn',
    staffId: 'NV010',
    name: 'Sales',
    staffRole: 'sales',
    active: true,
    permissions: { ops_access: true }
  });
  platform.setDoc('portal_admins/ktth@timestravel.vn', {
    email: 'ktth@timestravel.vn',
    staffId: 'NV005',
    name: 'Ke Toan Tong Hop',
    staffRole: 'accountant_general',
    isAccountant: true,
    active: true,
    permissions: { ops_access: true, ops_finance: true }
  });
  platform.setDoc('portal_admins/operator@timestravel.vn', {
    email: 'operator@timestravel.vn',
    staffId: 'NV008',
    name: 'Dieu Hanh',
    staffRole: 'operator',
    isOperator: true,
    active: true,
    permissions: { ops_access: true }
  });
}

async function callApi(opsSuppliers, env, platform, jwt, body, extraHeaders = {}) {
  const req = new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
  const res = await opsSuppliers.onRequestPost({
    request: req,
    env,
    fetcher: platform.fetcher,
    nowMs: Date.parse('2026-12-29T05:00:00Z')
  });
  const data = await res.json();
  return { status: res.status, data };
}

/* ============================================================================
 * CA 1: Exact 1-row match by Column T (ID WEB) -> update ONLY single cell S<row>,
 *       preserve 100% of columns A..R and T; NOOP (0 writes) when S already matches.
 * ============================================================================ */
test('M11 [Ca 1/6]: Exact 1-row match by Column T updates ONLY cell S<row>, preserves 100% A..R & T, and NOOPs when already synced', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const row6Before = makeKsDataRow({
    mien: 'Miền Trung',
    region: 'Đà Nẵng',
    star: '5*',
    name: 'FOUR POINTS BY SHERATON DANANG',
    type: 'Khách sạn biển',
    email: 'manual-sp@fourpoints.vn',
    tourkit: 'TK-DN-001',
    productLink: 'https://docs.google.com/spreadsheets/d/x/edit#gid=111222',
    ttks: 'TTKS-0001',
    colS: 'NCC-000001',
    colT: 'fac_fourpoints_dn',
    extraCols: { 6: 'Ghi chu tay Phong SP', 10: 'COMMIT 2027', 16: 'NB-001' }
  });

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    ksGrid: [makeKsHeaderRow(), row6Before]
  });
  const env = makeEnv();

  // 1a) S differs (NCC-000001 -> KS0001) with different Web name/region/email -> MUST touch ONLY S6!
  const res1 = await opsSuppliers.syncHotelToKsToanQuocTab({
    env,
    saToken: 'sa-tok',
    supplierDoc: {
      supplierCode: 'KS0001',
      facilityId: 'fac_fourpoints_dn',
      serviceType: 'hotel',
      name: 'FOUR POINTS DANANG RENAMED ON WEB',
      region: 'Quảng Nam',
      mien: 'Miền Nam',
      starRating: '4*',
      bookingEmail: 'other@fourpoints.vn',
      active: true
    },
    dryRun: false,
    fetcher: platform.fetcher
  });

  assert.equal(res1.ok, true);
  assert.equal(res1.pushed, true);
  assert.equal(res1.writeCallsCount, 1);
  assert.equal(res1.plannedUpdates.length, 1);
  assert.equal(res1.plannedAppends.length, 0);
  assert.equal(res1.conflicts.length, 0);
  assert.equal(res1.plannedUpdates[0].range, "'KS TOÀN QUỐC'!S6");
  assert.equal(res1.plannedUpdates[0].previousCode, 'NCC-000001');
  assert.equal(res1.plannedUpdates[0].supplierCode, 'KS0001');

  // Verify ONLY 1 single cell range S6 was sent to Sheets batchUpdate
  assert.equal(platform.sheetsBatchUpdates.length, 1);
  assert.deepEqual(platform.sheetsBatchUpdates[0].payload.data, [
    { range: "'KS TOÀN QUỐC'!S6", values: [['KS0001']] }
  ]);

  // Verify 100% of columns A..R (0..17) and T (19) are byte-for-byte unchanged
  const row6After = platform.state.ksGrid[1];
  for (let col = 0; col <= 17; col += 1) {
    assert.equal(row6After[col], row6Before[col], `Column index ${col} (A..R) must remain 100% untouched`);
  }
  assert.equal(row6After[18], 'KS0001', 'Column S6 must be updated to KS0001');
  assert.equal(row6After[19], 'fac_fourpoints_dn', 'Column T6 (ID WEB) must remain immutable');

  // 1b) Re-run when S6 === KS0001 -> MUST be NOOP with 0 HTTP write calls!
  const writeCountBefore = platform.sheetsWriteCalls.length;
  const res2 = await opsSuppliers.syncHotelToKsToanQuocTab({
    env,
    saToken: 'sa-tok',
    supplierDoc: {
      supplierCode: 'KS0001',
      facilityId: 'fac_fourpoints_dn',
      serviceType: 'hotel',
      name: 'FOUR POINTS DANANG RENAMED ON WEB',
      region: 'Đà Nẵng',
      active: true
    },
    dryRun: false,
    fetcher: platform.fetcher
  });
  assert.equal(res2.ok, true);
  assert.equal(res2.pushed, false);
  assert.equal(res2.writeCallsCount, 0);
  assert.equal(res2.plannedUpdates.length, 0);
  assert.equal(res2.skippedNoops.length, 1);
  assert.equal(res2.skippedNoops[0].rowNumber, 6);
  assert.equal(platform.sheetsWriteCalls.length, writeCountBefore, 'NOOP must produce 0 Sheets write calls');

  // 1c) Also verify through writeSupplierMasterTabsToSheet (update flow): updates S6 only on KS TOÀN QUỐC
  platform.state.ksGrid[1][18] = 'NCC-000001';
  const wbRes = await opsSuppliers.writeSupplierMasterTabsToSheet({
    env,
    saToken: 'sa-tok',
    supplierDoc: {
      supplierCode: 'KS0001',
      facilityId: 'fac_fourpoints_dn',
      serviceType: 'hotel',
      name: 'FOUR POINTS DANANG',
      region: 'Đà Nẵng',
      active: true
    },
    isCreate: false,
    fetcher: platform.fetcher
  });
  assert.equal(wbRes.ok, true);
  assert.equal(wbRes.syncedKsToanQuocTab, true);
  assert.equal(wbRes.ksToanQuocSync.plannedUpdates[0].range, "'KS TOÀN QUỐC'!S6");
  assert.equal(platform.state.ksGrid[1][18], 'KS0001');
  assert.equal(platform.state.ksGrid[1][6], 'Ghi chu tay Phong SP');
});

/* ============================================================================
 * CA 2: Column T not found (0 matches) -> append 1 new row after last real row
 *       with B, D, S, T required + A, C, F ONLY when real Web data exists (no fabrication);
 *       keep E and G..R empty; 2nd run is idempotent NOOP (0 duplicate rows).
 * ============================================================================ */
test('M11 [Ca 2/6]: New ID WEB appends 1 row (B/D/S/T + real-only A/C/F, empty E/G..R) and 2nd run is idempotent NOOP', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const existingRow6 = makeKsDataRow({
    mien: 'Miền Bắc',
    region: 'Hà Nội',
    star: '5*',
    name: 'DUSIT LE PALAIS TU HOA',
    colS: 'KS0001',
    colT: 'fac_dusit_hn'
  });

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    ksGrid: [makeKsHeaderRow(), existingRow6]
  });
  const env = makeEnv();
  seedStaff(platform);
  platform.setDoc('ops_suppliers/KS0001', {
    supplierCode: 'KS0001',
    facilityId: 'fac_dusit_hn',
    serviceType: 'hotel',
    name: 'DUSIT LE PALAIS TU HOA',
    region: 'Hà Nội',
    active: true
  });
  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid-founder-ca2', email: 'founder@timestravel.vn', isSuperAdmin: true });

  // 2a) Hotel WITH real A (mien), C (starRating), F (bookingEmail) via create API -> writeSupplierMasterTabsToSheet
  const createFull = await callApi(opsSuppliers, env, platform, founderJwt, {
    action: 'create',
    name: 'PULLMAN DANANG BEACH RESORT',
    serviceType: 'hotel',
    region: 'Đà Nẵng',
    mien: 'Miền Trung',
    starRating: '5*',
    bookingEmail: 'rsvn@pullman-danang.vn',
    facilityId: 'fac_pullman_dn_new'
  });
  assert.equal(createFull.status, 201);
  assert.equal(createFull.data.masterSheetWriteback.ok, true);
  assert.equal(createFull.data.masterSheetWriteback.syncedEmailTab, true);
  assert.equal(createFull.data.masterSheetWriteback.syncedKsToanQuocTab, true);
  assert.equal(createFull.data.masterSheetWriteback.syncedNccDichVuTab, false);

  const appendedFull = createFull.data.masterSheetWriteback.ksToanQuocSync.plannedAppends[0];
  assert.equal(appendedFull.rowNumber, 7);
  assert.equal(appendedFull.range, "'KS TOÀN QUỐC'!A7:T7");
  const row7 = platform.state.ksGrid[2];
  assert.equal(row7.length, 20);
  assert.equal(row7[0], 'Miền Trung');
  assert.equal(row7[1], 'Đà Nẵng');
  assert.equal(row7[2], '5*');
  assert.equal(row7[3], 'PULLMAN DANANG BEACH RESORT');
  assert.equal(row7[4], '', 'Col E must stay empty');
  assert.equal(row7[5], 'rsvn@pullman-danang.vn');
  for (let c = 6; c <= 17; c += 1) {
    assert.equal(row7[c], '', `Col index ${c} (G..R) must stay empty on append`);
  }
  assert.equal(row7[18], createFull.data.supplier.supplierCode);
  assert.equal(row7[19], 'fac_pullman_dn_new');

  // 2b) Hotel WITHOUT mien / starRating / bookingEmail (even though name contains "5*" & region is "Đà Nẵng"):
  //     A, C, F MUST remain empty "" (NEVER infer/fabricate!)
  const resMinimal = await opsSuppliers.syncHotelToKsToanQuocTab({
    env,
    saToken: 'sa-tok',
    supplierDoc: {
      supplierCode: 'KS0099',
      facilityId: 'fac_minimal_dn_5s',
      serviceType: 'hotel',
      name: 'NEW BEACH HOTEL 5*',
      region: 'Đà Nẵng',
      active: true
    },
    dryRun: false,
    fetcher: platform.fetcher
  });
  assert.equal(resMinimal.ok, true);
  assert.equal(resMinimal.pushed, true);
  assert.equal(resMinimal.plannedAppends.length, 1);
  assert.equal(resMinimal.plannedAppends[0].rowNumber, 8);
  const row8 = platform.state.ksGrid[3];
  assert.equal(row8[0], '', 'A (Miền) must stay empty when Web lacks real mien (NO inference from Đà Nẵng)');
  assert.equal(row8[1], 'Đà Nẵng', 'B (Khu vực) required');
  assert.equal(row8[2], '', 'C (Hạng sao) must stay empty when Web lacks real starRating (NO parsing from name 5*)');
  assert.equal(row8[3], 'NEW BEACH HOTEL 5*', 'D (Tên KS) required');
  assert.equal(row8[4], '', 'E must stay empty');
  assert.equal(row8[5], '', 'F (Email) must stay empty when Web lacks bookingEmail');
  for (let c = 6; c <= 17; c += 1) {
    assert.equal(row8[c], '', `Col index ${c} (G..R) must stay empty`);
  }
  assert.equal(row8[18], 'KS0099');
  assert.equal(row8[19], 'fac_minimal_dn_5s');

  // 2c) Run 2nd time against updated sheet -> MUST be idempotent NOOP (0 duplicate rows, 0 HTTP writes)
  const rowsBeforeRerun = platform.state.ksGrid.length;
  const writesBeforeRerun = platform.sheetsWriteCalls.length;
  const resRerun = await opsSuppliers.syncHotelToKsToanQuocTab({
    env,
    saToken: 'sa-tok',
    supplierDoc: {
      supplierCode: 'KS0099',
      facilityId: 'fac_minimal_dn_5s',
      serviceType: 'hotel',
      name: 'NEW BEACH HOTEL 5*',
      region: 'Đà Nẵng',
      active: true
    },
    dryRun: false,
    fetcher: platform.fetcher
  });
  assert.equal(resRerun.ok, true);
  assert.equal(resRerun.pushed, false);
  assert.equal(resRerun.writeCallsCount, 0);
  assert.equal(resRerun.plannedAppends.length, 0);
  assert.equal(resRerun.plannedUpdates.length, 0);
  assert.equal(resRerun.skippedNoops.length, 1);
  assert.equal(resRerun.skippedNoops[0].rowNumber, 8);
  assert.equal(platform.state.ksGrid.length, rowsBeforeRerun, 'Idempotent re-run must NEVER duplicate rows');
  assert.equal(platform.sheetsWriteCalls.length, writesBeforeRerun, 'Idempotent re-run must make 0 Sheets write calls');
});

/* ============================================================================
 * CA 3: Duplicate >= 2 rows sharing the same Column T (ID WEB) OR missing T
 *       -> STOP writing immediately (0 overwrites), push to conflicts[] and
 *       Founder review queue (ops_reconcile_review_queue + ops_audit_logs).
 * ============================================================================ */
test('M11 [Ca 3/6]: Duplicate >= 2 rows for same ID WEB (and missing facilityId) stop writes and queue Founder conflict tickets', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const dupRow6 = makeKsDataRow({ name: 'HOTEL DUP A', colS: 'NCC-000010', colT: 'fac_dup_t' });
  const dupRow7 = makeKsDataRow({ name: 'HOTEL DUP B', colS: 'NCC-000011', colT: 'fac_dup_t' });
  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    ksGrid: [makeKsHeaderRow(), dupRow6, dupRow7]
  });
  const env = makeEnv();
  seedStaff(platform);
  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid-founder-ca3', email: 'founder@timestravel.vn', isSuperAdmin: true });

  const res = await callApi(opsSuppliers, env, platform, founderJwt, {
    action: 'sync_ks_toan_quoc_by_id_web',
    dryRun: false,
    suppliers: [
      { supplierCode: 'KS0010', facilityId: 'fac_dup_t', serviceType: 'hotel', name: 'HOTEL DUP WEB', region: 'Đà Nẵng', active: true },
      { supplierCode: 'KS0012', facilityId: '', serviceType: 'hotel', name: 'HOTEL MISSING ID WEB', region: 'Huế', active: true }
    ]
  });

  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  assert.equal(res.data.pushed, false);
  assert.equal(res.data.writeCallsCount, 0);
  assert.equal(platform.sheetsWriteCalls.length, 0, 'Must make 0 Sheets writes on conflicts');
  assert.equal(res.data.plannedUpdates.length, 0);
  assert.equal(res.data.plannedAppends.length, 0);
  assert.equal(res.data.conflicts.length, 2);

  const dupConflict = res.data.conflicts.find((c) => c.status === 'DUPLICATE_T_IN_SHEET');
  const missingTConflict = res.data.conflicts.find((c) => c.status === 'MISSING_FACILITY_ID');
  assert.ok(dupConflict, 'Must report DUPLICATE_T_IN_SHEET');
  assert.equal(dupConflict.type, 'SUPPLIER_KS_TOAN_QUOC_CONFLICT');
  assert.deepEqual(dupConflict.rowNumbers, [6, 7]);
  assert.deepEqual(dupConflict.existingCodes, ['NCC-000010', 'NCC-000011']);
  assert.ok(missingTConflict, 'Must report MISSING_FACILITY_ID');
  assert.equal(missingTConflict.supplierCode, 'KS0012');

  // Verify Founder review queue tickets in ops_reconcile_review_queue + audit log in ops_audit_logs
  const reviewQueue = platform.listCollection('ops_reconcile_review_queue');
  assert.equal(reviewQueue.length, 2);
  assert.ok(reviewQueue.every((t) => t.data.type === 'SUPPLIER_KS_TOAN_QUOC_CONFLICT'));
  assert.ok(reviewQueue.every((t) => t.data.targetRole === 'founder' && t.data.status === 'OPEN'));
  assert.equal(res.data.queuedConflictTicketIds.length, 2);

  const auditLogs = platform.listCollection('ops_audit_logs');
  assert.ok(auditLogs.some((a) => a.data.action === 'SUPPLIER_KS_TOAN_QUOC_CONFLICT'));

  // Verify both original sheet rows were NOT overwritten
  assert.equal(platform.state.ksGrid[1][18], 'NCC-000010');
  assert.equal(platform.state.ksGrid[2][18], 'NCC-000011');
});

/* ============================================================================
 * CA 4: Supplier code S conflicts with another T (both Case 1 update conflict
 *       and Case 2 append conflict) -> STOP writing, queue Founder exception,
 *       NEVER auto-merge by hotel name, Tourkit code (Col M), or alias!
 * ============================================================================ */
test('M11 [Ca 4/6]: Code S conflicting with another T halts writes, queues Founder exception, and NEVER merges by name/Tourkit/alias', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // Row 6 has T=fac_target_a, S=NCC-000050
  // Row 7 has T=fac_other_b, S=KS0050 (already owns KS0050!)
  // Row 8 has T=fac_other_c, S=KS0060, D='SHERATON GRAND DANANG', M='TK-SH-01' (same name/Tourkit as Web hotel with T=fac_new_c)
  const row6 = makeKsDataRow({ name: 'HOTEL TARGET A', colS: 'NCC-000050', colT: 'fac_target_a' });
  const row7 = makeKsDataRow({ name: 'HOTEL OTHER B', colS: 'KS0050', colT: 'fac_other_b' });
  const row8 = makeKsDataRow({ name: 'SHERATON GRAND DANANG', tourkit: 'TK-SH-01', colS: 'KS0060', colT: 'fac_other_c' });
  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, {
    ksGrid: [makeKsHeaderRow(), row6, row7, row8]
  });
  const env = makeEnv();
  seedStaff(platform);
  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid-founder-ca4', email: 'founder@timestravel.vn', isSuperAdmin: true });

  const res = await callApi(opsSuppliers, env, platform, founderJwt, {
    action: 'sync_ks_toan_quoc_by_id_web',
    dryRun: false,
    suppliers: [
      // Case 1 conflict: T matches row 6, but desired S=KS0050 belongs to row 7 (fac_other_b)
      { supplierCode: 'KS0050', facilityId: 'fac_target_a', serviceType: 'hotel', name: 'HOTEL TARGET A', region: 'Đà Nẵng', active: true },
      // Case 2 conflict: T=fac_new_c not on sheet, same hotel name & Tourkit as row 8, and S=KS0060 already exists on row 8
      { supplierCode: 'KS0060', facilityId: 'fac_new_c', serviceType: 'hotel', name: 'SHERATON GRAND DANANG', region: 'Đà Nẵng', active: true }
    ]
  });

  assert.equal(res.status, 200);
  assert.equal(res.data.pushed, false);
  assert.equal(res.data.writeCallsCount, 0);
  assert.equal(platform.sheetsWriteCalls.length, 0, 'Must perform 0 Sheets writes when S conflicts');
  assert.equal(res.data.conflicts.length, 2);

  const c1 = res.data.conflicts.find((c) => c.status === 'CONFLICT_S_ASSIGNED_TO_OTHER_T');
  const c2 = res.data.conflicts.find((c) => c.status === 'CONFLICT_S_ALREADY_EXISTS');
  assert.ok(c1, 'Case 1 S conflict must emit CONFLICT_S_ASSIGNED_TO_OTHER_T');
  assert.equal(c1.targetRowNumber, 6);
  assert.equal(c1.conflictingRows[0].rowNumber, 7);
  assert.equal(c1.conflictingRows[0].colT, 'fac_other_b');

  assert.ok(c2, 'Case 2 S conflict must emit CONFLICT_S_ALREADY_EXISTS');
  assert.equal(c2.conflictingRows[0].rowNumber, 8);
  assert.equal(c2.conflictingRows[0].colT, 'fac_other_c');

  // Verify Founder review queue recorded both exceptions
  const queue = platform.listCollection('ops_reconcile_review_queue');
  assert.equal(queue.length, 2);
  assert.ok(queue.some((q) => q.data.conflictStatus === 'CONFLICT_S_ASSIGNED_TO_OTHER_T'));
  assert.ok(queue.some((q) => q.data.conflictStatus === 'CONFLICT_S_ALREADY_EXISTS'));

  // Verify no sheet rows were overwritten or appended
  assert.equal(platform.state.ksGrid.length, 4);
  assert.equal(platform.state.ksGrid[1][18], 'NCC-000050');
  assert.equal(platform.state.ksGrid[2][18], 'KS0050');
  assert.equal(platform.state.ksGrid[3][18], 'KS0060');
  assert.equal(platform.state.ksGrid[3][19], 'fac_other_c');
});

/* ============================================================================
 * CA 5: Preserve 336 existing (S,T) pairs + 50 Commit/Voucher/Top Account hotels
 *       + 25 hidden/alias backup rows (blank S & T) + blank row R209,
 *       HARD-BLOCK all 7 service suppliers (serviceType !== 'hotel' & VMB/VE/XE/NH/TOUR/DT/TT)
 *       from KS TOÀN QUỐC while keeping EMAIL NHÀ CUNG CẤP & NCC DỊCH VỤ intact,
 *       plus Fail-Closed header check & FORBIDDEN_PRICE_SHEET block!
 * ============================================================================ */
test('M11 [Ca 5/6]: Preserves 336 pairs + 50 Commit/Voucher/TopAcc + 25 hidden rows + R209, blocks 7 service prefixes, preserves 2 existing tabs & blocks File Chuan', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // Build realistic KS TOÀN QUỐC grid starting at Row 5:
  // - Rows 6..208 (203 active pairs)
  // - Row 209 (1 completely blank row R209)
  // - Rows 210..342 (133 active pairs) -> Total 336 existing pairs (50 tagged Commit/Voucher/Top Account)
  // - Rows 343..367 (25 hidden/alias backup rows with content in A..R and BLANK S & T)
  const ksGrid = [makeKsHeaderRow()];
  const webSuppliers = [];

  for (let i = 1; i <= 203; i += 1) {
    const code = `KS${String(i).padStart(4, '0')}`;
    const fid = `fac_live_${String(i).padStart(4, '0')}`;
    const isTop50 = i <= 50;
    ksGrid.push(makeKsDataRow({
      name: `HOTEL LIVE ${i}`,
      region: 'Đà Nẵng',
      colS: code,
      colT: fid,
      extraCols: isTop50 ? { 10: 'COMMIT + VOUCHER + TOP ACCOUNT' } : {}
    }));
    webSuppliers.push({
      supplierCode: code,
      facilityId: fid,
      serviceType: 'hotel',
      name: `HOTEL LIVE ${i}`,
      region: 'Đà Nẵng',
      hasCommit: isTop50,
      hasVoucher: isTop50,
      hasTopAccount: isTop50,
      active: true
    });
  }

  // Row 209 (grid index 204 = Row 5 + 204 = 209) -> completely blank separator row R209!
  assert.equal(5 + ksGrid.length, 209, 'Blank separator row MUST be exact Row 209');
  ksGrid.push([]);

  for (let i = 204; i <= 336; i += 1) {
    const code = `KS${String(i).padStart(4, '0')}`;
    const fid = `fac_live_${String(i).padStart(4, '0')}`;
    ksGrid.push(makeKsDataRow({
      name: `HOTEL LIVE ${i}`,
      region: 'Phú Quốc',
      colS: code,
      colT: fid
    }));
    webSuppliers.push({
      supplierCode: code,
      facilityId: fid,
      serviceType: 'hotel',
      name: `HOTEL LIVE ${i}`,
      region: 'Phú Quốc',
      active: true
    });
  }

  // 25 hidden / alias backup rows (Rows 343..367) with content in A..R and BOTH S & T blank
  for (let h = 1; h <= 25; h += 1) {
    ksGrid.push(makeKsDataRow({
      name: `HIDDEN ALIAS BACKUP ${h}`,
      region: 'Hội An',
      tourkit: `TK-ALIAS-${h}`,
      colS: '',
      colT: ''
    }));
  }
  assert.equal(5 + (ksGrid.length - 1), 367, 'Last hidden backup row must be Row 367');

  // Add 1 brand-new hotel (must append at Row 368, NEVER overwriting R209 or 25 hidden rows!)
  webSuppliers.push({
    supplierCode: 'KS0337',
    facilityId: 'fac_live_0337',
    serviceType: 'hotel',
    name: 'NEW HOTEL 337',
    region: 'Nha Trang',
    mien: 'Miền Trung',
    starRating: '5*',
    bookingEmail: 'booking@hotel337.vn',
    active: true
  });

  // Add ALL 7 service supplier prefixes (both genuine serviceTypes AND a spoofed hotel type with VMB prefix!)
  const blockedServiceSuppliers = [
    { supplierCode: 'VMB01', facilityId: 'fac_vmb01', serviceType: 'flight', name: 'AG29', region: 'Hà Nội', active: true },
    { supplierCode: 'VE001', facilityId: 'fac_ve001', serviceType: 'ticket', name: 'KKDAY', region: 'Đà Nẵng', active: true },
    { supplierCode: 'XE01', facilityId: 'fac_xe01', serviceType: 'car', name: 'Nhà xe Limousine', region: 'Đà Nẵng', active: true },
    { supplierCode: 'NH01', facilityId: 'fac_nh01', serviceType: 'restaurant', name: 'Nhà hàng Hải Sản', region: 'Hội An', active: true },
    { supplierCode: 'TOUR001', facilityId: 'fac_tour001', serviceType: 'landtour', name: 'Landtour PQ', region: 'Phú Quốc', active: true },
    { supplierCode: 'DT01', facilityId: 'fac_dt01', serviceType: 'cruise', name: 'Ambassador Cruise', region: 'Hạ Long', active: true },
    { supplierCode: 'TT01', facilityId: 'fac_tt01', serviceType: 'payment_partner', name: 'Tingee', region: 'HCM', active: true },
    { supplierCode: 'VMB99', facilityId: 'fac_spoof_vmb', serviceType: 'hotel', name: 'Spoofed Flight As Hotel', region: 'HN', active: true }
  ];
  for (const svc of blockedServiceSuppliers) webSuppliers.push(svc);

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, { ksGrid });
  const env = makeEnv();

  const res = await opsSuppliers.syncHotelToKsToanQuocTab({
    env,
    saToken: 'sa-tok',
    suppliers: webSuppliers,
    dryRun: false,
    fetcher: platform.fetcher
  });

  assert.equal(res.ok, true);
  assert.equal(res.pushed, true);
  assert.equal(res.writeCallsCount, 1);
  assert.equal(res.skippedNoops.length, 336, 'All 336 existing pairs (incl. 50 Commit/Voucher/TopAcc) must be untouched NOOPs');
  assert.equal(res.excludedNonHotels.length, 8, 'All 7 service prefixes + spoofed VMB99 must be strictly excluded');
  assert.equal(res.conflicts.length, 0);
  assert.equal(res.plannedUpdates.length, 0);
  assert.equal(res.plannedAppends.length, 1);
  assert.equal(res.plannedAppends[0].rowNumber, 368, 'Append MUST land at Row 368 (after Row 367), never R209 or 25 hidden rows');
  assert.equal(res.plannedAppends[0].range, "'KS TOÀN QUỐC'!A368:T368");

  // Verify preservedBlankRows captured exact R209 (1 empty) + 25 hidden/alias rows (25 blank S&T) = 26 rows
  assert.equal(res.summary.preservedEmptyRowCount, 1);
  assert.equal(res.summary.preservedBlankStCount, 25);
  assert.equal(res.preservedBlankRows.length, 26);
  assert.ok(res.preservedBlankRows.some((r) => r.rowNumber === 209 && r.kind === 'blank_row'));
  assert.deepEqual(platform.state.ksGrid[204], [], 'Row 209 MUST remain completely blank');
  assert.equal(platform.state.ksGrid[362][3], 'HIDDEN ALIAS BACKUP 25', '25th hidden row (Row 367) must remain untouched');
  assert.equal(platform.state.ksGrid[362][18], '');
  assert.equal(platform.state.ksGrid[362][19], '');
  assert.equal(platform.state.ksGrid[1][10], 'COMMIT + VOUCHER + TOP ACCOUNT', '50 Commit/Voucher/TopAcc metadata preserved');

  // Verify non-hotel writeSupplierMasterTabsToSheet still syncs EMAIL NHÀ CUNG CẤP + NCC DỊCH VỤ and NEVER touches KS TOÀN QUỐC!
  const svcWriteRes = await opsSuppliers.writeSupplierMasterTabsToSheet({
    env,
    saToken: 'sa-tok',
    supplierDoc: blockedServiceSuppliers[0],
    isCreate: true,
    fetcher: platform.fetcher
  });
  assert.equal(svcWriteRes.ok, true);
  assert.equal(svcWriteRes.syncedEmailTab, true);
  assert.equal(svcWriteRes.syncedNccDichVuTab, true);
  assert.equal(svcWriteRes.syncedKsToanQuocTab, false);
  const lastBatchRanges = platform.sheetsBatchUpdates[platform.sheetsBatchUpdates.length - 1].payload.data.map((d) => d.range);
  assert.ok(lastBatchRanges.some((r) => r.includes('EMAIL NHÀ CUNG CẤP')));
  assert.ok(lastBatchRanges.some((r) => r.includes('NCC DỊCH VỤ')));
  assert.equal(lastBatchRanges.some((r) => r.includes('KS TOÀN QUỐC')), false, 'Service supplier MUST NEVER write to KS TOÀN QUỐC');

  // Fail-Closed Header Check: wrong Row 5 header -> 0 writes & error KS_TOAN_QUOC_HEADER_MISMATCH
  const badHdrRes = await opsSuppliers.syncHotelToKsToanQuocTab({
    env,
    saToken: 'sa-tok',
    suppliers: [webSuppliers[0]],
    ksValues: [makeKsHeaderRow('MÃ NCC WEB', 'GHI CHÚ SAI'), makeKsDataRow({ colS: 'KS0001', colT: 'fac_live_0001' })],
    dryRun: false,
    fetcher: platform.fetcher
  });
  assert.equal(badHdrRes.ok, false);
  assert.equal(badHdrRes.error, 'KS_TOAN_QUOC_HEADER_MISMATCH');
  assert.equal(badHdrRes.writeCallsCount, 0);

  // FORBIDDEN_PRICE_SHEET (File Chuẩn) guard: MUST throw 403 FORBIDDEN_PRICE_SHEET
  await assert.rejects(
    () => opsSuppliers.syncHotelToKsToanQuocTab({
      env,
      saToken: 'sa-tok',
      sheetId: FORBIDDEN_PRICE_SHEET_ID,
      suppliers: [webSuppliers[0]],
      dryRun: true,
      fetcher: platform.fetcher
    }),
    (err) => err?.code === 'FORBIDDEN_PRICE_SHEET' && err?.status === 403
  );
  await assert.rejects(
    () => opsSuppliers.writeSupplierMasterTabsToSheet({
      env,
      saToken: 'sa-tok',
      sheetId: FORBIDDEN_PRICE_SHEET_ID,
      supplierDoc: webSuppliers[0],
      dryRun: true,
      fetcher: platform.fetcher
    }),
    (err) => err?.code === 'FORBIDDEN_PRICE_SHEET' && err?.status === 403
  );
});

/* ============================================================================
 * CA 6: Dry-run mode (exported functions + Founder-only API `dry_run_sync_ks_toan_quoc`)
 *       returns full plan with 0 Sheets writes & 0 Firestore writes,
 *       enforces strict RBAC (Founder / authorized only), and passes 0 Emoji / 0 CDN hygiene!
 * ============================================================================ */
test('M11 [Ca 6/6]: Dry-run returns full plan with 0 write calls, enforces Founder RBAC (403 others), blocks File Chuan & passes Hygiene', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSuppliers = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const ksGrid = [
    makeKsHeaderRow(),
    makeKsDataRow({ name: 'HOTEL UPDATE', colS: 'NCC-000001', colT: 'fac_upd_1' }),
    makeKsDataRow({ name: 'HOTEL NOOP', colS: 'KS0002', colT: 'fac_noop_2' }),
    [], // blank row (Row 8)
    makeKsDataRow({ name: 'HOTEL DUP A', colS: 'KS0003', colT: 'fac_dup_3' }),
    makeKsDataRow({ name: 'HOTEL DUP B', colS: 'KS0004', colT: 'fac_dup_3' })
  ];

  const platform = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, { ksGrid });
  const env = makeEnv();
  seedStaff(platform);

  // Seed Firestore suppliers covering update + noop + append + conflict + excluded non-hotel
  platform.setDoc('ops_suppliers/KS0001', { supplierCode: 'KS0001', facilityId: 'fac_upd_1', serviceType: 'hotel', name: 'HOTEL UPDATE', region: 'Đà Nẵng', active: true });
  platform.setDoc('ops_suppliers/KS0002', { supplierCode: 'KS0002', facilityId: 'fac_noop_2', serviceType: 'hotel', name: 'HOTEL NOOP', region: 'Huế', active: true });
  platform.setDoc('ops_suppliers/KS0003', { supplierCode: 'KS0003', facilityId: 'fac_dup_3', serviceType: 'hotel', name: 'HOTEL DUP', region: 'Hội An', active: true });
  platform.setDoc('ops_suppliers/KS0090', { supplierCode: 'KS0090', facilityId: 'fac_new_90', serviceType: 'hotel', name: 'HOTEL NEW 90', region: 'Sapa', mien: 'Miền Bắc', starRating: '4*', active: true });
  platform.setDoc('ops_suppliers/VMB01', { supplierCode: 'VMB01', facilityId: 'fac_vmb01', serviceType: 'flight', name: 'AG29', region: 'Hà Nội', active: true });

  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid-founder-ca6', email: 'founder@timestravel.vn', isSuperAdmin: true });
  const delegateJwt = await mintJwt(edgeAuth, { uid: 'uid-delegate-ca6', email: 'delegate@timestravel.vn', role: 'product' });
  const productJwt = await mintJwt(edgeAuth, { uid: 'uid-sp-ca6', email: 'sp@timestravel.vn', role: 'product' });
  const salesJwt = await mintJwt(edgeAuth, { uid: 'uid-sales-ca6', email: 'sales@timestravel.vn', role: 'sales' });
  const ktJwt = await mintJwt(edgeAuth, { uid: 'uid-kt-ca6', email: 'ktth@timestravel.vn', role: 'accountant_general' });
  const opJwt = await mintJwt(edgeAuth, { uid: 'uid-op-ca6', email: 'operator@timestravel.vn', role: 'operator' });

  // 6a) Founder calls `dry_run_sync_ks_toan_quoc` (even passing dryRun: false -> MUST still force dryRun: true & 0 writes!)
  const dryRes = await callApi(opsSuppliers, env, platform, founderJwt, {
    action: 'dry_run_sync_ks_toan_quoc',
    dryRun: false
  });
  assert.equal(dryRes.status, 200);
  assert.equal(dryRes.data.ok, true);
  assert.equal(dryRes.data.dryRun, true);
  assert.equal(dryRes.data.pushed, false);
  assert.equal(dryRes.data.writeCallsCount, 0);
  assert.equal(platform.sheetsWriteCalls.length, 0, 'Dry-run API must execute strictly 0 Sheets write calls');
  assert.equal(platform.listCollection('ops_reconcile_review_queue').length, 0, 'Dry-run must NOT mutate ops_reconcile_review_queue');
  assert.equal(dryRes.data.plannedUpdates.length, 1);
  assert.equal(dryRes.data.plannedUpdates[0].range, "'KS TOÀN QUỐC'!S6");
  assert.equal(dryRes.data.plannedAppends.length, 1);
  assert.equal(dryRes.data.plannedAppends[0].rowNumber, 11);
  assert.equal(dryRes.data.skippedNoops.length, 1);
  assert.equal(dryRes.data.conflicts.length, 1);
  assert.equal(dryRes.data.conflicts[0].status, 'DUPLICATE_T_IN_SHEET');
  assert.equal(dryRes.data.preservedBlankRows.length, 1);
  assert.equal(dryRes.data.preservedBlankRows[0].rowNumber, 8);
  assert.equal(dryRes.data.excludedNonHotels.length, 1);
  assert.equal(dryRes.data.excludedNonHotels[0].supplierCode, 'VMB01');

  // 6b) Exported `writeSupplierMasterTabsToSheet({ dryRun: true })` -> 0 write calls!
  const wbDry = await opsSuppliers.writeSupplierMasterTabsToSheet({
    env,
    saToken: 'sa-tok',
    supplierDoc: platform.getDoc('ops_suppliers/KS0090'),
    isCreate: true,
    dryRun: true,
    fetcher: platform.fetcher
  });
  assert.equal(wbDry.ok, true);
  assert.equal(wbDry.dryRun, true);
  assert.equal(wbDry.pushed, false);
  assert.equal(wbDry.writeCallsCount, 0);
  assert.equal(wbDry.syncedKsToanQuocTab, true);
  assert.equal(wbDry.ksToanQuocSync.plannedAppends.length, 1);
  assert.equal(platform.sheetsWriteCalls.length, 0, 'writeSupplierMasterTabsToSheet(dryRun:true) must execute 0 Sheets writes');

  // 6c) Explicitly authorized delegate (`permissions.ops_ks_toan_quoc_sync: true`) -> 200
  const delRes = await callApi(opsSuppliers, env, platform, delegateJwt, {
    action: 'dry_run_sync_ks_toan_quoc'
  });
  assert.equal(delRes.status, 200);
  assert.equal(delRes.data.dryRun, true);

  // 6d) Strict RBAC: unauthorized roles (Product without permission, Sales, Accountant, Operator, Read-only Persona) -> 403!
  for (const [label, jwt] of [
    ['Product (no delegation)', productJwt],
    ['Sales', salesJwt],
    ['Accountant General', ktJwt],
    ['Operator', opJwt]
  ]) {
    const blocked = await callApi(opsSuppliers, env, platform, jwt, {
      action: 'dry_run_sync_ks_toan_quoc'
    });
    assert.equal(blocked.status, 403, `${label} must be blocked 403 on Founder-only dry_run_sync_ks_toan_quoc`);
  }

  // Read-only Persona preview header -> 403 even with Founder JWT
  const personaBlocked = await callApi(opsSuppliers, env, platform, founderJwt, {
    action: 'dry_run_sync_ks_toan_quoc'
  }, { 'X-TT-Pilot-Persona': 'sales' });
  assert.equal(personaBlocked.status, 403, 'Read-only Persona preview must be blocked 403');

  // FORBIDDEN_PRICE_SHEET via API -> 403
  const forbiddenApi = await callApi(opsSuppliers, env, platform, founderJwt, {
    action: 'dry_run_sync_ks_toan_quoc',
    sheetId: FORBIDDEN_PRICE_SHEET_ID
  });
  assert.equal(forbiddenApi.status, 403);
  assert.equal(forbiddenApi.data.error, 'FORBIDDEN_PRICE_SHEET');

  // 6e) Hygiene Gate: 0 Unicode Emoji & 0 External CDN in owned files
  for (const relPath of [
    'functions/api/ops-suppliers.js',
    'tests/v61146_t32_b2_m11_suppliers_sync.test.cjs'
  ]) {
    const src = readText(relPath);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `${relPath} must have 0 Unicode Emoji`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `${relPath} must have 0 External CDN links`);
  }
});
