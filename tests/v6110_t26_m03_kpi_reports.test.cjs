/**
 * Times Travel CTV v6.11.0 (The 26 Dot 2 - #3 T26-M03 Wave 1 - t26-b2-kpi-api)
 * Comprehensive RS256 API & Unit Test Suite for `functions/api/ops-reports.js`:
 *   TC01: 7-role Default-Deny RBAC matrix across list_kpi_targets / kpi / save_kpi_targets / dry_run_kpi_sheet_sync
 *         + poisoned canViewAllBranches escalation defense (Manager, Sales, Product, IT, CTV)
 *   TC02: save_kpi_targets hard-locked EXCLUSIVELY to Founder/SuperAdmin (403 KPI_TARGET_WRITE_FORBIDDEN for Manager/NV005/NV006/NV007/Sales/IT/Product/CTV)
 *         + stamps manualOverride: true, editedByFounder: true, source: 'founder_manual'
 *   TC03: Write-Collision protection: >= 2027-01 reads EXCLUSIVELY from CASHFLOW_2026_2027_SHEET_ID (gid=2026102601),
 *         legacy DEFAULT_KPI_SHEET_ID is STRICTLY BLOCKED from overwriting any >= 2027-01 period,
 *         100% 2026 historical preservation + Founder manual overrides never overwritten by Sheet sync
 *   TC04: Cache-Control: no-store, private, max-age=0 enforced on EVERY KPI response (200, 400, 401, 403)
 *   TC05: Server-side pagination 10 / 50 / all (0) with { items, pagination: { page, pageSize, totalItems, totalPages } }
 *         while preserving backward-compatible fields (targets, rows, staffRows, kpiRows, staffList)
 *   TC06: dry_run_kpi_sheet_sync (Founder & NV005 only; Fail-Closed writeEnabled=false until EXT-03; logs to ops_kpi_sheet_sync_logs;
 *         blocks forbidden tab, pre-2027 period, and formula cells '=')
 *   TC07: Static Zero Unicode Emoji & Zero External CDN hygiene on owned files
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6110-m03-kpi') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'sales', isSuperAdmin = false }) {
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
    pem,
    { kid }
  );
}

function makeReq(token, body, extraHeaders = {}) {
  return new Request('https://ctv.timestravel.vn/api/ops-reports', {
    method: 'POST',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const sheetsCalls = [];
  const gsheetState = {
    sheetsMetaByFile: new Map(),
    valuesByFileAndRange: new Map()
  };
  let txSeq = 1;
  const projectPrefix = 'projects/timestravelctv/databases/(default)/documents/';

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);

  function toFsDoc(relPath, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: projectPrefix + relPath,
      fields,
      updateTime: '2026-12-26T10:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6110-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }

    if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) {
      sheetsCalls.push({ url, method });
      const m = url.match(/\/spreadsheets\/([^/?:]+)/);
      const sid = m ? decodeURIComponent(m[1]) : '';
      if (url.includes('/values/')) {
        const rawRange = decodeURIComponent(url.split('/values/')[1].split('?')[0]);
        const exact = gsheetState.valuesByFileAndRange.get(`${sid}::${rawRange}`);
        if (exact !== undefined) {
          return new Response(JSON.stringify({ range: rawRange, values: exact }), { status: 200 });
        }
        const tabPart = rawRange.split('!')[0].replace(/^'|'$/g, '');
        for (const [k, vals] of gsheetState.valuesByFileAndRange.entries()) {
          if (k.startsWith(`${sid}::`) && k.includes(tabPart)) {
            return new Response(JSON.stringify({ range: rawRange, values: vals }), { status: 200 });
          }
        }
        return new Response(JSON.stringify({ range: rawRange, values: [] }), { status: 200 });
      }
      const sheets = gsheetState.sheetsMetaByFile.get(sid) || [];
      return new Response(JSON.stringify({ spreadsheetId: sid, sheets }), { status: 200 });
    }

    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(projectPrefix) ? full.slice(projectPrefix.length) : full;
        if (docs.has(rel)) return { found: toFsDoc(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(projectPrefix) ? w.update.name.slice(projectPrefix.length) : w.update.name;
          const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        } else if (w.delete) {
          const rel = w.delete.startsWith(projectPrefix) ? w.delete.slice(projectPrefix.length) : w.delete;
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }

    const marker = '/databases/(default)/documents/';
    const idx = url.indexOf(marker);
    if (idx >= 0) {
      const rest = url.slice(idx + marker.length);
      const [rawPath, qs = ''] = rest.split('?');
      const rel = decodeURIComponent(rawPath);
      if (method === 'GET') {
        if (!rel.includes('/')) {
          const list = [];
          const pfx = `${rel}/`;
          for (const [k, v] of docs.entries()) {
            if (k.startsWith(pfx) && !k.slice(pfx.length).includes('/')) {
              list.push(toFsDoc(k, v));
            }
          }
          return new Response(JSON.stringify({ documents: list }), { status: 200 });
        }
        if (docs.has(rel)) return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
        return new Response('{}', { status: 404 });
      }
      if (method === 'PATCH') {
        const body = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc(body) || {};
        const params = new URLSearchParams(qs);
        const mask = params.getAll('updateMask.fieldPaths');
        if (mask.length && docs.has(rel)) {
          const cur = { ...docs.get(rel) };
          for (const fp of mask) cur[fp] = parsed[fp];
          docs.set(rel, cur);
        } else {
          docs.set(rel, parsed);
        }
        return new Response(JSON.stringify(toFsDoc(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED:${method}:${url}` }), { status: 404 });
  }

  return { docs, sheetsCalls, gsheetState, setDoc, getDoc, fetcher };
}

function makeEnv(pem, extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v6110-m03-kpi-secret',
    ...extra
  };
}

async function seedActorsAndKpi(edgeAuth, plat, pem, kid, { dataEnv = 'pilot' } = {}) {
  plat.setDoc('ops_system_config/default', { activeDataEnv: dataEnv, financeLiveConfig: {} });
  // Prevent background sheet sync during RBAC tests via fresh TTL meta
  const freshNow = Date.now();
  plat.setDoc(`ops_system_config/kpi_bg_sync_meta_${dataEnv}`, {
    lastSyncedAtMs: freshNow,
    lastSyncedAt: new Date(freshNow).toISOString()
  });
  plat.setDoc(`ops_system_config/kpi_bg_sync_meta_cf2027_${dataEnv}`, {
    lastSyncedAtMs: freshNow,
    lastSyncedAt: new Date(freshNow).toISOString()
  });

  const actors = [
    { key: 'superAdmin', email: 'book.timestravel@gmail.com', staffId: 'NV001', staffRole: 'super_admin', branchCode: 'HQ', isSuperAdmin: true },
    { key: 'founder', email: 'founder@timestravel.vn', staffId: 'NV002', staffRole: 'founder', branchCode: 'HQ' },
    { key: 'nv005', email: 'nv005@timestravel.vn', staffId: 'NV005', staffRole: 'accountant_general', branchCode: 'HQ', permissions: { ops_finance: true, ops_commissions: true } },
    { key: 'nv006', email: 'nv006@timestravel.vn', staffId: 'NV006', staffRole: 'accountant_tax', branchCode: 'HQ', permissions: { ops_vat_only: true, col_BK: true } },
    { key: 'nv007', email: 'nv007@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', branchCode: 'HQ', permissions: { ops_payment_only: true, col_BL: true } },
    { key: 'managerDn', email: 'nv013@timestravel.vn', staffId: 'NV013', staffRole: 'manager', branchCode: 'VPĐN', branch: 'Đà Nẵng', canViewAllBranches: true },
    { key: 'salesDn', email: 'nv016@timestravel.vn', staffId: 'NV016', staffRole: 'sales', branchCode: 'VPĐN', branch: 'Đà Nẵng', canViewAllBranches: true },
    { key: 'salesHn', email: 'nv019@timestravel.vn', staffId: 'NV019', staffRole: 'sales', branchCode: 'VPHN', branch: 'Hà Nội' },
    { key: 'product', email: 'prod@timestravel.vn', staffId: 'NV030', staffRole: 'product', branchCode: 'VPĐN', canViewAllBranches: true },
    { key: 'it', email: 'it@timestravel.vn', staffId: 'NV031', staffRole: 'it', branchCode: 'HQ', permissions: { ops_access: true }, canViewAllBranches: true },
    { key: 'ctv', email: 'ctv@external.example', staffId: '', staffRole: 'ctv', branchCode: '', notAdmin: true }
  ];

  const jwts = {};
  for (const a of actors) {
    if (!a.notAdmin) {
      plat.setDoc(`portal_admins/${a.email}`, {
        email: a.email,
        name: a.key,
        staffId: a.staffId,
        staffRole: a.staffRole,
        role: a.staffRole,
        branchCode: a.branchCode,
        branch: a.branch || a.branchCode,
        canViewAllBranches: a.canViewAllBranches === true,
        active: true,
        permissions: a.permissions || { ops_access: true, ops_orders: true }
      });
    }
    if (a.staffId) {
      plat.setDoc(`ops_staff_profiles/${a.staffId}`, {
        staffId: a.staffId,
        fullName: `Nhan su ${a.staffId}`,
        email: a.email,
        branchCode: a.branchCode,
        staffRole: a.staffRole,
        active: true
      });
    }
    jwts[a.key] = await mintJwt(edgeAuth, pem, kid, {
      uid: `uid_${a.key}`,
      email: a.email,
      role: a.staffRole,
      isSuperAdmin: a.isSuperAdmin === true
    });
  }

  plat.setDoc(`ops_kpi_targets/${dataEnv}_2027-01`, {
    docId: `${dataEnv}_2027-01`,
    dataEnv,
    ym: '2027-01',
    periodYm: '2027-01',
    source: 'cashflow_sheet_2026_2027',
    targets: {
      NV016: { ym: '2027-01', periodYm: '2027-01', staffId: 'NV016', staffName: 'Sales DN 16', branchCode: 'VPĐN', kpiTargetVnd: 100000000, targetVnd: 100000000, targetProfitVnd: 100000000 },
      NV017: { ym: '2027-01', periodYm: '2027-01', staffId: 'NV017', staffName: 'Sales DN 17', branchCode: 'VPĐN', kpiTargetVnd: 110000000, targetVnd: 110000000, targetProfitVnd: 110000000 },
      NV019: { ym: '2027-01', periodYm: '2027-01', staffId: 'NV019', staffName: 'Sales HN 19', branchCode: 'VPHN', kpiTargetVnd: 120000000, targetVnd: 120000000, targetProfitVnd: 120000000 },
      NV021: { ym: '2027-01', periodYm: '2027-01', staffId: 'NV021', staffName: 'Sales PT 21', branchCode: 'VPPT', kpiTargetVnd: 90000000, targetVnd: 90000000, targetProfitVnd: 90000000 }
    }
  });

  return jwts;
}

test('v6.11.0 [TC01] 7-role Default-Deny RBAC matrix + poisoned canViewAllBranches escalation defense', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // Direct unit guard against poisoned canViewAllBranches on resolveActorScope & resolveKpiRbacForActor
  assert.equal(
    reportsMod.resolveActorScope({ staffRole: 'manager', isManager: true, canViewAllBranches: true }),
    'branch',
    'Poisoned canViewAllBranches MUST NOT escalate Manager to company'
  );
  assert.equal(
    reportsMod.resolveActorScope({ staffRole: 'sales', canViewAllBranches: true }),
    'self',
    'Poisoned canViewAllBranches MUST NOT escalate Sales to company'
  );
  assert.equal(
    reportsMod.resolveActorScope({ staffRole: 'product', isProduct: true, canViewAllBranches: true }),
    'self',
    'Poisoned canViewAllBranches MUST NOT escalate Product to company'
  );
  assert.equal(
    reportsMod.resolveActorScope({ staffRole: 'it', isIt: true, canViewAllBranches: true }),
    'self',
    'Poisoned canViewAllBranches MUST NOT escalate IT to company'
  );
  assert.equal(
    reportsMod.resolveKpiRbacForActor({ staffRole: 'manager', isManager: true, canViewAllBranches: true }, 'pilot').kpiScope,
    'branch'
  );
  assert.equal(
    reportsMod.resolveKpiRbacForActor({ staffRole: 'product', isProduct: true, canViewAllBranches: true }, 'pilot').canReadKpi,
    false
  );
  assert.equal(
    reportsMod.resolveKpiRbacForActor({ staffRole: 'it', isIt: true, canViewAllBranches: true }, 'live').canReadKpi,
    false
  );

  // Full end-to-end HTTP test across all 7 roles on both list_kpi_targets & kpi alias
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const jwts = await seedActorsAndKpi(edgeAuth, plat, pem, kid, { dataEnv: 'pilot' });

  // 1. Founder & SuperAdmin -> company scope (4 targets), canEdit: true
  for (const key of ['founder', 'superAdmin']) {
    const res = await reportsMod.onRequestPost({
      request: makeReq(jwts[key], { action: 'kpi', periodYm: '2027-01' }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Cache-Control'), 'no-store, private, max-age=0');
    const json = await res.json();
    assert.equal(json.kpiScope, 'company');
    assert.equal(json.canEdit, true);
    assert.equal(json.targetCount, 4);
  }

  // 2. General Accountant NV005 -> company scope (4 targets), canEdit: false, canDryRunSync: true
  const accRes = await reportsMod.onRequestPost({
    request: makeReq(jwts.nv005, { action: 'list_kpi_targets', ym: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(accRes.status, 200);
  const accJson = await accRes.json();
  assert.equal(accJson.kpiScope, 'company');
  assert.equal(accJson.canEdit, false);
  assert.equal(accJson.canDryRunSync, true);
  assert.equal(accJson.targetCount, 4);

  // 3. Manager VPĐN (even trying to pass branchCode='VPHN' & having poisoned canViewAllBranches) -> strictly branch VPĐN only, canEdit: false
  const mgrRes = await reportsMod.onRequestPost({
    request: makeReq(jwts.managerDn, { action: 'list_kpi_targets', ym: '2027-01', branchCode: 'VPHN' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(mgrRes.status, 200);
  const mgrJson = await mgrRes.json();
  assert.equal(mgrJson.kpiScope, 'branch');
  assert.equal(mgrJson.branchFilter, 'VPĐN');
  assert.equal(mgrJson.canEdit, false);
  assert.equal(mgrJson.targetCount, 2);
  assert.deepEqual(Object.keys(mgrJson.targets).sort(), ['NV016', 'NV017']);
  assert.equal(mgrJson.targets.NV019, undefined, 'Manager VPĐN must NEVER see VPHN KPI');

  // 4. Sales NV016 -> strictly self only (NV016), 0 peers, staffList empty
  const salesRes = await reportsMod.onRequestPost({
    request: makeReq(jwts.salesDn, { action: 'list_kpi_targets', ym: '2027-01', branchCode: 'VPHN' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(salesRes.status, 200);
  const salesJson = await salesRes.json();
  assert.equal(salesJson.kpiScope, 'self');
  assert.equal(salesJson.canEdit, false);
  assert.equal(salesJson.targetCount, 1);
  assert.deepEqual(Object.keys(salesJson.targets), ['NV016']);
  assert.deepEqual(salesJson.staffList, []);

  // 5. NV007, NV006, Product, CTV, IT (pilot & live) -> 403 on EVERY KPI action
  for (const deniedKey of ['nv007', 'nv006', 'product', 'ctv', 'it']) {
    for (const action of ['list_kpi_targets', 'kpi', 'save_kpi_targets', 'dry_run_kpi_sheet_sync']) {
      for (const dataEnv of ['pilot', 'live']) {
        const res = await reportsMod.onRequestPost({
          request: makeReq(jwts[deniedKey], { action, ym: '2027-01', dataEnv, staffId: 'NV016', targetVnd: 99000000 }),
          env,
          fetcher: plat.fetcher
        });
        assert.equal(res.status, 403, `${deniedKey} on ${action} (${dataEnv}) MUST be 403, got ${res.status}`);
        assert.equal(
          res.headers.get('Cache-Control'),
          'no-store, private, max-age=0',
          `403 response for ${deniedKey}/${action} MUST include Cache-Control: no-store`
        );
      }
    }
  }
});

test('v6.11.0 [TC02] save_kpi_targets hard-locked to Founder/SuperAdmin (403 KPI_TARGET_WRITE_FORBIDDEN) + stamps founder_manual flags', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const jwts = await seedActorsAndKpi(edgeAuth, plat, pem, kid, { dataEnv: 'pilot' });

  // Manager, NV005, NV006, NV007, Sales, IT, Product -> 403 KPI_TARGET_WRITE_FORBIDDEN
  for (const key of ['managerDn', 'nv005', 'nv006', 'nv007', 'salesDn', 'it', 'product']) {
    const res = await reportsMod.onRequestPost({
      request: makeReq(jwts[key], {
        action: 'save_kpi_targets',
        periodYm: '2027-01',
        staffId: 'NV016',
        branchCode: 'VPĐN',
        kpiTargetVnd: 150000000
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 403, `${key} MUST receive 403 on save_kpi_targets`);
    assert.equal(res.headers.get('Cache-Control'), 'no-store, private, max-age=0');
    const json = await res.json();
    assert.equal(json.error, 'KPI_TARGET_WRITE_FORBIDDEN', `${key} MUST get KPI_TARGET_WRITE_FORBIDDEN`);
  }

  // Founder succeeds and stamps manualOverride: true, editedByFounder: true, source: 'founder_manual'
  const founderSave = await reportsMod.onRequestPost({
    request: makeReq(jwts.founder, {
      action: 'save_kpi_targets',
      periodYm: '2027-01',
      staffId: 'NV016',
      branchCode: 'VPĐN',
      kpiTargetVnd: 155000000,
      note: 'Founder dieu chinh tay'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(founderSave.status, 200);
  assert.equal(founderSave.headers.get('Cache-Control'), 'no-store, private, max-age=0');
  const savedJson = await founderSave.json();
  assert.equal(savedJson.ok, true);
  assert.equal(savedJson.source, 'founder_manual');
  assert.equal(savedJson.manualOverride, true);
  assert.equal(savedJson.editedByFounder, true);
  assert.equal(savedJson.targets.NV016.kpiTargetVnd, 155000000);
  assert.equal(savedJson.targets.NV016.manualOverride, true);
  assert.equal(savedJson.targets.NV016.editedByFounder, true);
  assert.equal(savedJson.targets.NV016.source, 'founder_manual');

  const storedDoc = plat.getDoc('ops_kpi_targets/pilot_2027-01');
  assert.equal(storedDoc.targets.NV016.manualOverride, true);
  assert.equal(storedDoc.targets.NV016.editedByFounder, true);
  assert.equal(storedDoc.targets.NV016.source, 'founder_manual');
  assert.equal(storedDoc.targets.NV017.kpiTargetVnd, 110000000, 'Single-row upsert must preserve other staff targets');
});

test('v6.11.0 [TC03] Write-Collision Guard: Cashflow 2026-2027 (gid=2026102601) for >=2027-01, legacy blocked on 2027, 2026 & Founder manual preserved', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const kpiSync = await importEsm('functions', '_lib', 'kpiSheetSync.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const LEGACY_SHEET_ID = '1LmMi5qyHJkoZUDf1hsTeUXoEObHyZfpjHT3XgjrSzj0';

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder',
    staffId: 'NV001',
    staffRole: 'founder',
    branchCode: 'HQ',
    active: true
  });
  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u_f', email: 'founder@timestravel.vn' });

  // Seed historical 2026-10 doc (MUST remain 100% untouched by 2027 Cashflow sync!)
  plat.setDoc('ops_kpi_targets/pilot_2026-10', {
    docId: 'pilot_2026-10',
    dataEnv: 'pilot',
    ym: '2026-10',
    source: 'legacy_2026_history',
    targets: {
      NV016: { ym: '2026-10', staffId: 'NV016', branchCode: 'VPĐN', kpiTargetVnd: 75000000, targetVnd: 75000000 }
    }
  });

  // Seed 2027-01 doc with Founder manual override for NV016 (155M) & non-manual NV017 (110M)
  plat.setDoc('ops_kpi_targets/pilot_2027-01', {
    docId: 'pilot_2027-01',
    dataEnv: 'pilot',
    ym: '2027-01',
    source: 'founder_manual',
    hasFounderManualOverrides: true,
    targets: {
      NV016: {
        ym: '2027-01',
        periodYm: '2027-01',
        staffId: 'NV016',
        branchCode: 'VPĐN',
        kpiTargetVnd: 155000000,
        targetVnd: 155000000,
        manualOverride: true,
        editedByFounder: true,
        source: 'founder_manual'
      },
      NV017: {
        ym: '2027-01',
        periodYm: '2027-01',
        staffId: 'NV017',
        branchCode: 'VPĐN',
        kpiTargetVnd: 110000000,
        targetVnd: 110000000,
        manualOverride: false,
        source: 'cashflow_sheet_2026_2027'
      }
    }
  });

  // 1. Direct guard test: forcing legacy sheet on 2027-01 MUST be blocked with 0 Sheets calls
  const blockedRes = await reportsMod.maybeRunLazyBackgroundKpiSync({
    env,
    saToken: 'sa-v6110-token',
    targetEnv: 'pilot',
    requestedYm: '2027-01',
    initialKpiDoc: plat.getDoc('ops_kpi_targets/pilot_2027-01'),
    metaDoc: null,
    config: { activeDataEnv: 'pilot', financeLiveConfig: {} },
    fetcher: plat.fetcher,
    sheetIdOverride: LEGACY_SHEET_ID
  });
  assert.equal(blockedRes.bgSync.status, 'blocked_legacy_overwrite');
  assert.equal(blockedRes.bgSync.blockedByGuard, true);
  assert.equal(plat.sheetsCalls.length, 0, 'Legacy sheet MUST NOT even be called for >= 2027-01');

  // 2. Legacy 2026 sheet containing poisoned 2027-01 row MUST skip 2027-01 while syncing 2026-11 cleanly
  plat.gsheetState.valuesByFileAndRange.set(
    `${LEGACY_SHEET_ID}::'KPI giao theo tháng'!A1:D1000`,
    [
      ['Kỳ', 'Mã nhân viên', 'Văn phòng', 'KPI được giao (VND)'],
      ['2026-11', 'NV016', 'VPĐN', '85000000'],
      ['2027-01', 'NV016', 'VPĐN', '1000000'], // poisoned 2027 row inside legacy sheet!
      ['2027-01', 'NV017', 'VPĐN', '2000000']
    ]
  );
  const res2026 = await reportsMod.onRequestPost({
    request: makeReq(founderJwt, { action: 'list_kpi_targets', ym: '2026-11' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res2026.status, 200);
  const json2026 = await res2026.json();
  assert.equal(json2026.targets.NV016.kpiTargetVnd, 85000000);
  assert.equal(json2026.bgSync.blockedLegacy2027Count, 2, 'Legacy sync MUST block all >= 2027-01 rows');
  assert.equal(
    plat.getDoc('ops_kpi_targets/pilot_2027-01').targets.NV016.kpiTargetVnd,
    155000000,
    'Legacy sheet MUST NEVER overwrite 2027-01 doc'
  );
  assert.equal(
    plat.getDoc('ops_kpi_targets/pilot_2027-01').targets.NV017.kpiTargetVnd,
    110000000,
    'Legacy sheet MUST NEVER overwrite non-manual 2027-01 staff either'
  );

  // 3. Cashflow 2026-2027 Sheet (gid=2026102601) sync for 2027-01:
  //    - Reads EXCLUSIVELY from CASHFLOW_2026_2027_SHEET_ID
  //    - Preserves Founder manual override NV016 = 155M (even though Sheet says 100 trđ)
  //    - Updates non-manual NV017 -> 130M & adds new NV018 -> 95M
  //    - Preserves 2026-10 history 100% untouched
  plat.gsheetState.sheetsMetaByFile.set(kpiSync.CASHFLOW_2026_2027_SHEET_ID, [
    { properties: { sheetId: Number(kpiSync.CASHFLOW_KPI_TAB_GID), title: 'KPI 2027' } }
  ]);
  plat.gsheetState.valuesByFileAndRange.set(
    `${kpiSync.CASHFLOW_2026_2027_SHEET_ID}::'KPI 2027'!A1:Z300`,
    [
      ['BẢNG GIAO CHỈ TIÊU KPI 2027 (ĐVT: trđ)'],
      ['Mã NV', 'Nhân viên', 'Văn phòng', 'T1 2027', 'T2 2027'],
      ['NV016', 'Sales 16', 'VPĐN', '100', '105'],
      ['NV017', 'Sales 17', 'VPĐN', '130', '135'],
      ['NV018', 'Sales 18', '', '95', '100'] // merged branch carried forward -> VPĐN
    ]
  );

  const callsBefore2027 = plat.sheetsCalls.length;
  const res2027 = await reportsMod.onRequestPost({
    request: makeReq(founderJwt, { action: 'list_kpi_targets', periodYm: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res2027.status, 200);
  const json2027 = await res2027.json();
  assert.equal(json2027.sourceSheetId, kpiSync.CASHFLOW_2026_2027_SHEET_ID);
  assert.equal(json2027.sourceGid, kpiSync.CASHFLOW_KPI_TAB_GID);
  assert.equal(json2027.bgSync.status, 'synced');
  assert.equal(json2027.bgSync.source, 'cashflow_sheet_2026_2027');
  assert.equal(json2027.bgSync.skippedManualOverridesCount, 1);

  const newSheetsCalls = plat.sheetsCalls.slice(callsBefore2027);
  assert.ok(newSheetsCalls.length >= 2);
  assert.ok(
    newSheetsCalls.every((c) => c.url.includes(kpiSync.CASHFLOW_2026_2027_SHEET_ID)),
    '2027 sync MUST call ONLY CASHFLOW_2026_2027_SHEET_ID'
  );

  // Verify Founder manual override NV016 = 155M is 100% preserved
  assert.equal(json2027.targets.NV016.kpiTargetVnd, 155000000);
  assert.equal(json2027.targets.NV016.manualOverride, true);
  assert.equal(json2027.targets.NV016.source, 'founder_manual');
  // Verify non-manual NV017 updated to 130M & NV018 added with carried-forward VPĐN branch
  assert.equal(json2027.targets.NV017.kpiTargetVnd, 130000000);
  assert.equal(json2027.targets.NV018.kpiTargetVnd, 95000000);
  assert.equal(json2027.targets.NV018.branchCode, 'VPĐN');
  // Verify 2027-02 also synced cleanly
  assert.equal(plat.getDoc('ops_kpi_targets/pilot_2027-02').targets.NV016.kpiTargetVnd, 105000000);
  // Verify 2026-10 history 100% untouched
  assert.equal(plat.getDoc('ops_kpi_targets/pilot_2026-10').targets.NV016.kpiTargetVnd, 75000000);
  assert.equal(plat.getDoc('ops_kpi_targets/pilot_2026-10').source, 'legacy_2026_history');
});

test('v6.11.0 [TC04] Server-side pagination 10 / 50 / all (0) with backward-compatible fields + Cache-Control: no-store', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const jwts = await seedActorsAndKpi(edgeAuth, plat, pem, kid, { dataEnv: 'pilot' });

  // Seed 55 KPI staff targets in 2027-03 (exceeds both 10 and 50 page sizes)
  const bigTargets = {};
  for (let i = 1; i <= 55; i++) {
    const sid = `NV${String(100 + i)}`;
    bigTargets[sid] = {
      ym: '2027-03',
      periodYm: '2027-03',
      staffId: sid,
      staffName: `Sales ${sid}`,
      branchCode: i % 2 === 0 ? 'VPĐN' : 'VPHN',
      kpiTargetVnd: 80000000 + i * 1000000,
      targetVnd: 80000000 + i * 1000000
    };
  }
  plat.setDoc('ops_kpi_targets/pilot_2027-03', {
    docId: 'pilot_2027-03',
    dataEnv: 'pilot',
    ym: '2027-03',
    periodYm: '2027-03',
    targets: bigTargets
  });

  // Note: Thẻ 32 M03 4-gate dynamic filter includes only 55 target rows + 2 eligible Sales (NV016/NV019) = 57 rows (excludes non-KPI roles & separates Manager NV013)
  // 1. pageSize = 10, page = 1
  const p10 = await reportsMod.onRequestPost({
    request: makeReq(jwts.founder, { action: 'list_kpi_targets', ym: '2027-03', page: 1, pageSize: 10 }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(p10.status, 200);
  assert.equal(p10.headers.get('Cache-Control'), 'no-store, private, max-age=0');
  const j10 = await p10.json();
  assert.equal(j10.items.length, 10);
  assert.equal(j10.rows.length, 10);
  assert.equal(j10.staffRows.length, 10);
  assert.equal(j10.kpiRows.length, 10);
  assert.equal(j10.pagination.page, 1);
  assert.equal(j10.pagination.pageSize, 10);
  assert.equal(j10.pagination.totalItems, 57);
  assert.equal(j10.pagination.totalPages, 6);
  assert.equal(j10.targetCount, 55, 'Backward-compatible targetCount remains intact');

  // 2. pageSize = 10, page = 6 (last page: 7 items)
  const pLast = await (await reportsMod.onRequestPost({
    request: makeReq(jwts.founder, { action: 'list_kpi_targets', ym: '2027-03', page: 6, pageSize: 10 }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(pLast.items.length, 7);
  assert.equal(pLast.pagination.page, 6);

  // 3. pageSize = 50, page = 1 & page = 2
  const p50_1 = await (await reportsMod.onRequestPost({
    request: makeReq(jwts.founder, { action: 'list_kpi_targets', ym: '2027-03', page: 1, pageSize: 50 }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(p50_1.items.length, 50);
  assert.equal(p50_1.pagination.pageSize, 50);
  assert.equal(p50_1.pagination.totalPages, 2);

  const p50_2 = await (await reportsMod.onRequestPost({
    request: makeReq(jwts.founder, { action: 'list_kpi_targets', ym: '2027-03', page: 2, pageSize: 50 }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(p50_2.items.length, 7);
  assert.equal(p50_2.pagination.page, 2);

  // 4. pageSize = 'all' and pageSize = 0 -> returns all 57 eligible Sales items
  for (const allSize of ['all', 0]) {
    const pAll = await (await reportsMod.onRequestPost({
      request: makeReq(jwts.founder, { action: 'list_kpi_targets', ym: '2027-03', pageSize: allSize }),
      env,
      fetcher: plat.fetcher
    })).json();
    assert.equal(pAll.items.length, 57);
    assert.equal(pAll.pagination.pageSize, 'all');
    assert.equal(pAll.pagination.totalPages, 1);
  }

  // 5. Unauthenticated (401) KPI request STILL includes Cache-Control: no-store
  const unauthRes = await reportsMod.onRequestPost({
    request: makeReq('', { action: 'list_kpi_targets', ym: '2027-03' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(unauthRes.status, 401);
  assert.equal(unauthRes.headers.get('Cache-Control'), 'no-store, private, max-age=0');
});

test('v6.11.0 [TC05] dry_run_kpi_sheet_sync: Founder/NV005 allowed, Fail-Closed writeEnabled=false until EXT-03, logs to ops_kpi_sheet_sync_logs', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const kpiSync = await importEsm('functions', '_lib', 'kpiSheetSync.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const jwts = await seedActorsAndKpi(edgeAuth, plat, pem, kid, { dataEnv: 'pilot' });

  // Seed an eligible order in 2027-01 for NV016
  plat.setDoc('ops_orders/TIMESBK2701', {
    orderCode: 'TIMESBK2701',
    dataEnv: 'pilot',
    status: 'confirmed',
    salesEmail: 'nv016@timestravel.vn',
    salesStaffId: 'NV016',
    branchCode: 'VPĐN',
    totalReceivable: 150000000,
    totalNet: 90000000,
    totalPayable: 90000000,
    orderProfit: 60000000,
    netMissingCount: 0,
    bookedDate: '2027-01-12'
  });

  // 1. Manager & Sales blocked 403 KPI_SYNC_DRY_RUN_FORBIDDEN
  for (const denied of ['managerDn', 'salesDn', 'nv006', 'nv007', 'product', 'it']) {
    const r = await reportsMod.onRequestPost({
      request: makeReq(jwts[denied], { action: 'dry_run_kpi_sheet_sync', periodYm: '2027-01' }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(r.status, 403);
    assert.equal(r.headers.get('Cache-Control'), 'no-store, private, max-age=0');
    assert.equal((await r.json()).error, 'KPI_SYNC_DRY_RUN_FORBIDDEN');
  }

  // 2. Founder calls dry_run_kpi_sheet_sync even passing writeEnabled: true -> MUST stay Fail-Closed dryRun: true, canWrite: false
  const founderDry = await reportsMod.onRequestPost({
    request: makeReq(jwts.founder, {
      action: 'dry_run_kpi_sheet_sync',
      periodYm: '2027-01',
      writeEnabled: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(founderDry.status, 200);
  assert.equal(founderDry.headers.get('Cache-Control'), 'no-store, private, max-age=0');
  const fJson = await founderDry.json();
  assert.equal(fJson.ok, true);
  assert.equal(fJson.dryRun, true);
  assert.equal(fJson.canWrite, false);
  assert.equal(fJson.writeEnabled, false, 'Fail-Closed until EXT-03 is explicitly approved');
  assert.equal(fJson.sheetId, kpiSync.CASHFLOW_2026_2027_SHEET_ID);
  assert.equal(fJson.targetTabName, kpiSync.WEB_KPI_SYNC_TAB_NAME);
  assert.deepEqual(fJson.protectedColumns, ['F', 'G', 'H', 'I']);
  assert.ok(fJson.blockedReasons.includes('EXT_03_WRITE_LOCKED_DRY_RUN'));
  assert.ok(fJson.logId);
  const nv016Row = fJson.previewRows.find((r) => r.staffId === 'NV016');
  assert.ok(nv016Row);
  assert.equal(nv016Row.kpiTargetVnd, 100000000);
  assert.equal(nv016Row.eligibleProfitVnd, 60000000);
  assert.equal(nv016Row.kpiPct, 60);

  // Verify log persisted to ops_kpi_sheet_sync_logs
  const logDoc = plat.getDoc(`ops_kpi_sheet_sync_logs/${fJson.logId}`);
  assert.ok(logDoc, 'Dry-run must write log to OPS_COLLECTIONS.KPI_SHEET_SYNC_LOGS');
  assert.equal(logDoc.dryRun, true);
  assert.equal(logDoc.canWrite, false);
  assert.equal(logDoc.periodYm, '2027-01');
  assert.equal(logDoc.targetTabName, '_WEB_KPI_SYNC_2027');

  // 3. NV005 General Accountant is also allowed to run dry_run_kpi_sheet_sync
  const nv005Dry = await reportsMod.onRequestPost({
    request: makeReq(jwts.nv005, { action: 'dry_run_kpi_sheet_sync', periodYm: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(nv005Dry.status, 200);
  assert.equal((await nv005Dry.json()).dryRun, true);

  // 4. Hard guards: forbidden tab, pre-2027 period, formula cell '=' -> 400 with Cache-Control: no-store
  const badTab = await reportsMod.onRequestPost({
    request: makeReq(jwts.founder, { action: 'dry_run_kpi_sheet_sync', periodYm: '2027-01', tabName: 'KPI 2027' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(badTab.status, 400);
  assert.equal(badTab.headers.get('Cache-Control'), 'no-store, private, max-age=0');
  assert.ok((await badTab.json()).blockedReasons.includes('FORBIDDEN_TARGET_TAB'));

  const badPeriod = await reportsMod.onRequestPost({
    request: makeReq(jwts.founder, { action: 'dry_run_kpi_sheet_sync', periodYm: '2026-12' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(badPeriod.status, 400);
  assert.ok((await badPeriod.json()).blockedReasons.includes('PRE_2027_PERIOD_PROTECTED'));

  const badFormula = await reportsMod.onRequestPost({
    request: makeReq(jwts.founder, {
      action: 'dry_run_kpi_sheet_sync',
      periodYm: '2027-01',
      existingTargetSampleRows: [['NV016', '=SUM(F2:I2)']]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(badFormula.status, 400);
  assert.ok((await badFormula.json()).blockedReasons.some((r) => r.startsWith('FORMULA_CELL_DETECTED')));
});

test('v6.11.0 [TC06] Static Hygiene: Zero Unicode Emoji & Zero External CDN across owned files', () => {
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'functions/api/ops-reports.js',
    'tests/v6110_t26_m03_kpi_reports.test.cjs'
  ]) {
    const content = read(rel);
    assert.equal(strictEmojiRe.test(content), false, `Zero-Emoji violation in ${rel}`);
    if (!rel.startsWith('tests/')) {
      assert.equal(cdnRe.test(content), false, `Zero-CDN violation in ${rel}`);
    }
  }
});
