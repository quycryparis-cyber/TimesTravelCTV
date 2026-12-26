'use strict';

/**
 * Times Travel CTV v6.11.6 (Thẻ 27 Đợt 2 — #2 T27-M02 — w2-kpi-api-ui)
 * End-to-End Edge API & Happy DOM Verification Suite:
 *   TC01: ops-commissions.js `staff_identity_mapping_audit` (baseline fixtures, custom rows dry-run,
 *         stored ops_staff_identity_mapping, Founder-only RBAC 403 COMMISSION_RBAC_FORBIDDEN, no-store)
 *   TC02: ops-commissions.js `validate_thong_so_hoa_hong_2027` (11-col schema, PENDING_FORMULA never 0%,
 *         default dryRun=true, commitToPrivateStore guarded by real Founder + non-pilotPersona + errorCount===0)
 *   TC03: ops-commissions.js `run_commission_2027_mock_acceptance` (10/10 synthetic mock edge cases, 0 DB touch,
 *         Founder & IT Pilot allowed; IT Live & Sales/Manager/NV005/NV007/NV006/Product/CTV -> 403)
 *   TC04: ops-reports.js `dry_run_kpi_sheet_sync` (idempotencyKeys, newRows, skippedDuplicateKeys, dedupedCount,
 *         Dual Fail-Closed Gate writeEnabled && commission2027LiveEnabled, legacy backward compatibility)
 *   TC05: OpsCommissionView.js Happy DOM (Founder T27 collapsible block + Mapping Audit + 10/10 Mock Acceptance +
 *         Dry-Run idempotency/dedupedCount; IT Pilot allowed mock only; IT Live/Sales/Manager/Accountant hidden;
 *         Zero Unicode Emoji & Zero External CDN hygiene)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const EXPECTED_NO_STORE = 'no-store, private, max-age=0';
const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

function makeRsa(kid = 'kid-v6116-t27-m02') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'staff', isSuperAdmin = false }) {
  const iat = Math.floor(Date.now() / 1000) - 5;
  return edgeAuth.signRs256Jwt(
    {
      iss: 'https://securetoken.google.com/timestravelctv',
      aud: 'timestravelctv',
      sub: uid,
      user_id: uid,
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

function makeEnv(pem, extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    ...extra
  };
}

function makeReq(endpoint, jwt, body, extraHeaders = {}) {
  const headers = {
    'Content-Type': 'application/json',
    Origin: 'https://ctv.timestravel.vn',
    ...extraHeaders
  };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  return new Request(`https://ctv.timestravel.vn${endpoint}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
}

function assertNoStore(res, label = '') {
  assert.equal(
    res.headers.get('Cache-Control'),
    EXPECTED_NO_STORE,
    `${label} (status ${res.status}) MUST carry Cache-Control: ${EXPECTED_NO_STORE}`
  );
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  let writeCount = 0;
  let readCount = 0;
  let txSeq = 1;
  const docBase = 'projects/timestravelctv/databases/(default)/documents/';

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: `${docBase}${pathStr}`, fields, updateTime: '2027-01-20T00:00:00Z' };
  }

  function relPath(fullName) {
    const idx = fullName.indexOf('/documents/');
    return idx >= 0 ? fullName.slice(idx + '/documents/'.length) : fullName;
  }

  const fetcher = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa_tok_v6116', expires_in: 3600 }), { status: 200 });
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
    if (url.endsWith(':batchGet')) {
      readCount += 1;
      const payload = JSON.parse(init.body || '{}');
      const rows = (payload.documents || []).map((dn) => {
        const rel = relPath(dn);
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: dn };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const payload = JSON.parse(init.body || '{}');
      for (const w of (payload.writes || [])) {
        writeCount += 1;
        if (w.delete) {
          docs.delete(relPath(w.delete));
        } else if (w.update?.name) {
          const rel = relPath(w.update.name);
          const parsed = edgeAuth.parseFirestoreDoc({ fields: w.update.fields || {} });
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            docs.set(rel, { ...docs.get(rel), ...parsed });
          } else {
            docs.set(rel, parsed);
          }
        }
      }
      return new Response(
        JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2027-01-20T00:00:00Z' })) }),
        { status: 200 }
      );
    }
    if (url.includes('/documents/')) {
      const cleanUrl = url.split('?')[0];
      const after = decodeURIComponent(cleanUrl.slice(cleanUrl.indexOf('/documents/') + '/documents/'.length));
      if (method === 'GET' && !after.includes('/')) {
        readCount += 1;
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${after}/`) && !k.slice(after.length + 1).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET') {
        readCount += 1;
        if (!docs.has(after)) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
      if (method === 'PATCH') {
        writeCount += 1;
        const payload = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc({ fields: payload.fields || {} });
        docs.set(after, { ...(docs.get(after) || {}), ...parsed });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNHANDLED ${method} ${url}` }), { status: 500 });
  };

  return {
    fetcher,
    docs,
    getWriteCount: () => writeCount,
    getReadCount: () => readCount,
    setDoc(rel, data) { docs.set(rel, JSON.parse(JSON.stringify(data))); },
    getDoc(rel) { return docs.has(rel) ? JSON.parse(JSON.stringify(docs.get(rel))) : null; },
    listPrefix(prefix) {
      const out = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(prefix)) out.push({ id: k.slice(prefix.length), path: k, data: JSON.parse(JSON.stringify(v)) });
      }
      return out;
    }
  };
}

function seedActors(plat, { activeDataEnv = 'pilot', financeLiveConfig = {} } = {}) {
  plat.setDoc('ops_system_config/default', {
    activeDataEnv,
    financeLiveConfig: { commission2027LiveEnabled: false, ...financeLiveConfig }
  });

  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', staffId: 'NV001', branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/ketoan@timestravel.vn', {
    email: 'ketoan@timestravel.vn', name: 'Lan Anh', staffRole: 'accountant_general', staffId: 'NV005', branchCode: 'HQ', active: true,
    permissions: { ops_finance: true, ops_commissions: true }
  });
  plat.setDoc('portal_admins/smdn@timestravel.vn', {
    email: 'smdn@timestravel.vn', name: 'Kiều Giang', staffRole: 'manager', staffId: 'NV013', branchCode: 'VPĐN', active: true,
    canViewAllBranches: true
  });
  plat.setDoc('portal_admins/sales16@timestravel.vn', {
    email: 'sales16@timestravel.vn', name: 'Sales 16', staffRole: 'sales', staffId: 'NV016', branchCode: 'VPĐN', active: true
  });
  plat.setDoc('portal_admins/nv007@timestravel.vn', {
    email: 'nv007@timestravel.vn', name: 'Phương Linh', staffRole: 'accountant_payment', staffId: 'NV007', branchCode: 'HQ', active: true,
    permissions: { ops_payment_only: true }
  });
  plat.setDoc('portal_admins/nv006@timestravel.vn', {
    email: 'nv006@timestravel.vn', name: 'Kế toán Thuế', staffRole: 'accountant_tax', staffId: 'NV006', branchCode: 'HQ', active: true,
    permissions: { ops_vat_only: true }
  });
  plat.setDoc('portal_admins/product@timestravel.vn', {
    email: 'product@timestravel.vn', name: 'Phòng Sản phẩm', staffRole: 'product_staff', staffId: 'NV050', branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/ctv@timestravel.vn', {
    email: 'ctv@timestravel.vn', name: 'CTV Test', staffRole: 'ctv', staffId: 'CTV001', branchCode: 'VPĐN', active: true
  });
  plat.setDoc('portal_admins/it@timestravel.vn', {
    email: 'it@timestravel.vn', name: 'IT Support', staffRole: 'it', staffId: 'NV090', branchCode: 'HQ', active: true
  });
}

async function mintAllTokens(edgeAuth, pem, kid) {
  return {
    founder: await mintJwt(edgeAuth, pem, kid, { uid: 'u-founder', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true }),
    nv005: await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv005', email: 'ketoan@timestravel.vn', role: 'accountant_general' }),
    mgr: await mintJwt(edgeAuth, pem, kid, { uid: 'u-mgr', email: 'smdn@timestravel.vn', role: 'manager' }),
    sales16: await mintJwt(edgeAuth, pem, kid, { uid: 'u-s16', email: 'sales16@timestravel.vn', role: 'sales' }),
    nv007: await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv007', email: 'nv007@timestravel.vn', role: 'accountant_payment' }),
    nv006: await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv006', email: 'nv006@timestravel.vn', role: 'accountant_tax' }),
    product: await mintJwt(edgeAuth, pem, kid, { uid: 'u-prod', email: 'product@timestravel.vn', role: 'product_staff' }),
    ctv: await mintJwt(edgeAuth, pem, kid, { uid: 'u-ctv', email: 'ctv@timestravel.vn', role: 'ctv' }),
    it: await mintJwt(edgeAuth, pem, kid, { uid: 'u-it', email: 'it@timestravel.vn', role: 'it' })
  };
}

function makeDomEnv(width = 1280) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 900 });
  win.innerWidth = width;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);
  return { win, doc, root, host };
}

test('v6.11.6 [TC01] ops-commissions.js staff_identity_mapping_audit: Founder-only RBAC 403 matrix, baseline fixtures fallback, dry-run rows & live collection read', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  seedActors(plat, { activeDataEnv: 'pilot' });
  const tok = await mintAllTokens(edgeAuth, pem, kid);

  // 1. All non-Founder roles MUST receive 403 COMMISSION_RBAC_FORBIDDEN with Cache-Control: no-store
  for (const [roleName, jwt, dataEnv] of [
    ['Sales', tok.sales16, 'pilot'],
    ['Manager', tok.mgr, 'pilot'],
    ['NV005', tok.nv005, 'pilot'],
    ['NV007', tok.nv007, 'pilot'],
    ['NV006', tok.nv006, 'pilot'],
    ['Product', tok.product, 'pilot'],
    ['CTV', tok.ctv, 'pilot'],
    ['IT-Pilot', tok.it, 'pilot'],
    ['IT-Live', tok.it, 'live']
  ]) {
    const res = await commMod.onRequestPost({
      request: makeReq('/api/ops-commissions', jwt, { action: 'staff_identity_mapping_audit', dataEnv }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 403, `${roleName} MUST get 403 on staff_identity_mapping_audit`);
    assertNoStore(res, `${roleName} staff_identity_mapping_audit`);
    const j = await res.json();
    assert.equal(j.ok, false);
    assert.equal(j.error, 'COMMISSION_RBAC_FORBIDDEN', `${roleName} MUST get COMMISSION_RBAC_FORBIDDEN`);
  }

  // 2. Founder calls when ops_staff_identity_mapping is empty -> baseline T27 fixtures with source='t27_baseline_fixtures'
  const writesBefore = plat.getWriteCount();
  const rBaseline = await commMod.onRequestPost({
    request: makeReq('/api/ops-commissions', tok.founder, { action: 'staff_identity_mapping_audit', dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBaseline.status, 200);
  assertNoStore(rBaseline, 'Founder staff_identity_mapping_audit baseline');
  const jBase = await rBaseline.json();
  assert.equal(jBase.ok, true);
  assert.equal(jBase.source, 't27_baseline_fixtures');
  assert.equal(jBase.collection, 'ops_staff_identity_mapping');
  assert.equal(jBase.commission2027LiveEnabled, false);
  assert.equal(jBase.requiresFounderApproval, true);
  assert.equal(jBase.summary.lockedHistoricalDepartedCount, 1);
  assert.equal(jBase.summary.lockedHistoricalCashflowAliasCount, 4);
  assert.equal(jBase.summary.blockedMissingEmailCount, 1);
  assert.equal(jBase.historicalLocks.length, 5);
  assert.equal(jBase.blockedRecords.length, 1);
  assert.ok(jBase.activeMappings.length >= 10);
  assert.equal(jBase.conflicts.length, 1);
  assert.equal(jBase.conflicts[0].code, 'MISSING_VERIFIED_EMAIL');
  assert.equal(plat.getWriteCount(), writesBefore, 'Audit MUST perform 0 DB writes');

  // 3. Founder passes custom rows for dry-run conflict guard testing (NV024 reassign + duplicate email + valid staff)
  const rCustom = await commMod.onRequestPost({
    request: makeReq('/api/ops-commissions', tok.founder, {
      action: 'staff_identity_mapping_audit',
      dataEnv: 'pilot',
      rows: [
        { staffId: 'NV024', staffName: 'Mock Reassign Attempt', email: 'reuse@pilot.test', emailVerified: true },
        { staffId: 'NV040', staffName: 'Mock Dup A', email: 'dup@pilot.test', emailVerified: true },
        { staffId: 'NV041', staffName: 'Mock Dup B', email: 'dup@pilot.test', emailVerified: true },
        { staffId: 'NV042', staffName: 'Mock Clean', email: 'clean42@pilot.test', emailVerified: true }
      ]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rCustom.status, 200);
  assertNoStore(rCustom, 'Founder staff_identity_mapping_audit custom');
  const jCustom = await rCustom.json();
  assert.equal(jCustom.source, 'request_rows_dry_run');
  assert.equal(jCustom.activeMappings.length, 1);
  assert.equal(jCustom.activeMappings[0].staffId, 'NV042');
  assert.ok(jCustom.conflicts.some((c) => c.staffId === 'NV024' && c.code === 'HISTORICAL_CODE_REASSIGN_FORBIDDEN'));
  assert.equal(jCustom.summary.conflictDuplicateEmailCount, 2);

  // 4. Seed real ops_staff_identity_mapping doc -> reads directly from collection
  plat.setDoc('ops_staff_identity_mapping/NV016', {
    dataEnv: 'pilot',
    staffId: 'NV016',
    webStaffUid: 'uid_stored_016',
    staffName: 'Mock Stored 16',
    email: 'stored16@pilot.test',
    emailVerified: true
  });
  const rStored = await commMod.onRequestPost({
    request: makeReq('/api/ops-commissions', tok.founder, { action: 'staff_identity_mapping_audit', dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rStored.status, 200);
  const jStored = await rStored.json();
  assert.equal(jStored.source, 'ops_staff_identity_mapping');
  assert.equal(jStored.auditOk, true);
  assert.equal(jStored.activeMappings.length, 1);
  assert.equal(jStored.activeMappings[0].webStaffUid, 'uid_stored_016');
});

test('v6.11.6 [TC02] ops-commissions.js validate_thong_so_hoa_hong_2027: RBAC 403, PENDING_FORMULA (never 0%), default dryRun=true & guarded commitToPrivateStore', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  const kpiSync = await importEsm('functions', '_lib', 'kpiSheetSync.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  seedActors(plat, { activeDataEnv: 'pilot' });
  const tok = await mintAllTokens(edgeAuth, pem, kid);

  const sampleGrid = [
    [...kpiSync.THONG_SO_HOA_HONG_2027_COLUMNS, 'Ghi chú tự do'],
    ['NV016', 'Mock Sales 16', 'sales', 'VPĐN', '2027-01-01', '', 'PENALTY_95', '', '20', '5', 'NONE', 'Bỏ qua cột này'],
    ['NV017', 'Mock Sales 17', 'sales', 'VPĐN', '2027-01-01', '', 'PENALTY_95', '', '', '5', 'NONE', 'Thiếu công thức'],
    ['NV018', 'Mock Sales 18', 'sales', 'VPĐN', '2027-01-01', '', 'NO_KPI', '', '0', '0', 'NONE', '0 không tự ép 0%']
  ];

  // 1. All non-Founder roles -> 403 COMMISSION_RBAC_FORBIDDEN
  for (const [roleName, jwt, dataEnv] of [
    ['Sales', tok.sales16, 'pilot'],
    ['Manager', tok.mgr, 'pilot'],
    ['NV005', tok.nv005, 'pilot'],
    ['NV007', tok.nv007, 'pilot'],
    ['NV006', tok.nv006, 'pilot'],
    ['Product', tok.product, 'pilot'],
    ['CTV', tok.ctv, 'pilot'],
    ['IT-Pilot', tok.it, 'pilot'],
    ['IT-Live', tok.it, 'live']
  ]) {
    const res = await commMod.onRequestPost({
      request: makeReq('/api/ops-commissions', jwt, {
        action: 'validate_thong_so_hoa_hong_2027',
        dataEnv,
        rows: sampleGrid
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 403, `${roleName} MUST get 403 on validate_thong_so_hoa_hong_2027`);
    assertNoStore(res, `${roleName} validate_thong_so_hoa_hong_2027`);
    assert.equal((await res.json()).error, 'COMMISSION_RBAC_FORBIDDEN');
  }

  // 2. Founder default dryRun=true: validates 11 columns, keeps PENDING_FORMULA (null, NEVER 0%), writes 0 docs!
  const writesBeforeDry = plat.getWriteCount();
  const rDry = await commMod.onRequestPost({
    request: makeReq('/api/ops-commissions', tok.founder, {
      action: 'validate_thong_so_hoa_hong_2027',
      dataEnv: 'pilot',
      rows: sampleGrid
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rDry.status, 200);
  assertNoStore(rDry, 'Founder validate_thong_so_hoa_hong_2027 dryRun');
  const jDry = await rDry.json();
  assert.equal(jDry.ok, true);
  assert.equal(jDry.validationOk, true);
  assert.equal(jDry.dryRun, true);
  assert.equal(jDry.committed, false);
  assert.equal(jDry.commission2027LiveEnabled, false);
  assert.equal(jDry.targetCollection, 'ops_commission_policies_private');
  assert.equal(jDry.validCount, 1);
  assert.equal(jDry.pendingFormulaCount, 2);
  assert.equal(jDry.errorCount, 0);
  assert.deepEqual(jDry.ignoredFreeTextColumns, ['Ghi chú tự do']);
  for (const pr of jDry.pendingFormulaRows) {
    assert.equal(pr.ruleStatus, 'PENDING_FORMULA');
    assert.equal(pr.ruleStatusLabel, 'Chờ công thức');
    assert.equal(pr.effectiveRatePct, null, 'Missing formula MUST NEVER default to 0%');
    assert.equal(pr.flatRatePct, null);
  }
  assert.equal(plat.getWriteCount(), writesBeforeDry, 'Default dryRun=true MUST write 0 Firestore docs');

  // 3. Founder commitToPrivateStore=true BLOCKED when Pilot Persona header is active (403, 0 writes)
  const rPersonaCommit = await commMod.onRequestPost({
    request: makeReq('/api/ops-commissions', tok.founder, {
      action: 'validate_thong_so_hoa_hong_2027',
      dataEnv: 'pilot',
      rows: sampleGrid,
      commitToPrivateStore: true
    }, { 'X-TT-Pilot-Persona': 'founder' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPersonaCommit.status, 403, 'Pilot Persona MUST NOT commit to ops_commission_policies_private');
  assertNoStore(rPersonaCommit, 'Persona commit blocked');
  assert.equal(plat.getWriteCount(), writesBeforeDry);

  // 4. Founder commitToPrivateStore=true BLOCKED when errorCount > 0 (e.g. NV024 historical code) -> 400, 0 writes
  const badRows = [
    kpiSync.THONG_SO_HOA_HONG_2027_COLUMNS,
    ['NV024', 'Departed NV024', 'sales', 'VPĐN', '2027-01-01', '', 'PENALTY_95', '', '20', '5', 'NONE']
  ];
  const rErrCommit = await commMod.onRequestPost({
    request: makeReq('/api/ops-commissions', tok.founder, {
      action: 'validate_thong_so_hoa_hong_2027',
      dataEnv: 'pilot',
      rows: badRows,
      commitToPrivateStore: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rErrCommit.status, 400);
  assertNoStore(rErrCommit, 'Error commit blocked');
  const jErrCommit = await rErrCommit.json();
  assert.equal(jErrCommit.ok, false);
  assert.equal(jErrCommit.error, 'VALIDATION_ERRORS_BLOCK_COMMIT');
  assert.equal(jErrCommit.committed, false);
  assert.equal(plat.getWriteCount(), writesBeforeDry, 'Error batch MUST write 0 docs');

  // 5. Real Founder commitToPrivateStore=true with errorCount===0 -> writes into ops_commission_policies_private
  const rCommit = await commMod.onRequestPost({
    request: makeReq('/api/ops-commissions', tok.founder, {
      action: 'validate_thong_so_hoa_hong_2027',
      dataEnv: 'pilot',
      rows: sampleGrid,
      commitToPrivateStore: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rCommit.status, 200);
  assertNoStore(rCommit, 'Founder commitToPrivateStore');
  const jCommit = await rCommit.json();
  assert.equal(jCommit.ok, true);
  assert.equal(jCommit.dryRun, false);
  assert.equal(jCommit.committed, true);
  assert.equal(jCommit.committedCount, 3);
  assert.equal(jCommit.commission2027LiveEnabled, false);

  const savedNv16 = plat.getDoc('ops_commission_policies_private/pilot__NV016__t27_20270101');
  const savedNv17 = plat.getDoc('ops_commission_policies_private/pilot__NV017__t27_20270101');
  assert.ok(savedNv16);
  assert.equal(savedNv16.flatRatePct, 20);
  assert.equal(savedNv16.ruleStatus, 'READY');
  assert.ok(savedNv17);
  assert.equal(savedNv17.ruleStatus, 'PENDING_FORMULA');
  assert.equal(savedNv17.ruleStatusLabel, 'Chờ công thức');
  assert.equal(savedNv17.flatRatePct, null);
  assert.equal(savedNv17.effectiveRatePct, null);
  assert.equal(savedNv17.policyMissing, true);

  const audits = plat.listPrefix('ops_audit_logs/').map((a) => a.data.action);
  assert.ok(audits.includes('commit_thong_so_hoa_hong_2027'));
});

test('v6.11.6 [TC03] ops-commissions.js run_commission_2027_mock_acceptance: Founder & IT Pilot OK (10/10 cases, 0 DB writes), IT Live & other roles 403', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  seedActors(plat, { activeDataEnv: 'pilot' });
  const tok = await mintAllTokens(edgeAuth, pem, kid);

  // 1. Founder -> 200, 10/10 cases passed, 0 DB writes
  const writesBefore = plat.getWriteCount();
  const rFounder = await commMod.onRequestPost({
    request: makeReq('/api/ops-commissions', tok.founder, { action: 'run_commission_2027_mock_acceptance', dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rFounder.status, 200);
  assertNoStore(rFounder, 'Founder run_commission_2027_mock_acceptance');
  const jFounder = await rFounder.json();
  assert.equal(jFounder.ok, true);
  assert.equal(jFounder.mockDataOnly, true);
  assert.equal(jFounder.dbTouched, false);
  assert.equal(jFounder.commission2027LiveEnabled, false);
  assert.equal(jFounder.requiresFounderApproval, true);
  assert.equal(jFounder.totalCases, 10);
  assert.equal(jFounder.passedCases, 10);
  assert.equal(jFounder.failedCases, 0);
  assert.equal(jFounder.cases.length, 10);
  assert.equal(plat.getWriteCount(), writesBefore, 'Mock acceptance MUST write 0 DB docs');

  // 2. IT on Pilot -> 200, 10/10 cases passed, 0 DB writes
  const rItPilot = await commMod.onRequestPost({
    request: makeReq('/api/ops-commissions', tok.it, { action: 'run_commission_2027_mock_acceptance', dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rItPilot.status, 200, 'IT on Pilot MUST be allowed run_commission_2027_mock_acceptance');
  assertNoStore(rItPilot, 'IT Pilot run_commission_2027_mock_acceptance');
  const jItPilot = await rItPilot.json();
  assert.equal(jItPilot.ok, true);
  assert.equal(jItPilot.totalCases, 10);
  assert.equal(jItPilot.passedCases, 10);
  assert.equal(jItPilot.commission2027LiveEnabled, false);
  assert.equal(jItPilot.requiresFounderApproval, true);
  assert.equal(plat.getWriteCount(), writesBefore);

  // 3. IT on Live -> 403 COMMISSION_RBAC_FORBIDDEN
  const rItLive = await commMod.onRequestPost({
    request: makeReq('/api/ops-commissions', tok.it, { action: 'run_commission_2027_mock_acceptance', dataEnv: 'live' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rItLive.status, 403, 'IT on Live MUST get 403');
  assertNoStore(rItLive, 'IT Live run_commission_2027_mock_acceptance');
  assert.equal((await rItLive.json()).error, 'COMMISSION_RBAC_FORBIDDEN');

  // 4. Sales, Manager, NV005, NV007, NV006, Product, CTV -> 403 COMMISSION_RBAC_FORBIDDEN
  for (const [roleName, jwt] of [
    ['Sales', tok.sales16],
    ['Manager', tok.mgr],
    ['NV005', tok.nv005],
    ['NV007', tok.nv007],
    ['NV006', tok.nv006],
    ['Product', tok.product],
    ['CTV', tok.ctv]
  ]) {
    const res = await commMod.onRequestPost({
      request: makeReq('/api/ops-commissions', jwt, { action: 'run_commission_2027_mock_acceptance', dataEnv: 'pilot' }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 403, `${roleName} MUST get 403 on run_commission_2027_mock_acceptance`);
    assertNoStore(res, `${roleName} run_commission_2027_mock_acceptance`);
    assert.equal((await res.json()).error, 'COMMISSION_RBAC_FORBIDDEN');
  }
});

test('v6.11.6 [TC04] ops-reports.js dry_run_kpi_sheet_sync: idempotencyKey anti-duplicate, Dual Fail-Closed Gate & legacy compatibility', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem, { OPS_KPI_SHEET_WRITE_EXT03_ENABLED: 'true' });
  // EXT-03 is enabled in BOTH config & env, BUT commission2027LiveEnabled is FALSE -> Dual Fail-Closed Gate MUST keep dryRun=true, canWrite=false!
  seedActors(plat, {
    activeDataEnv: 'pilot',
    financeLiveConfig: {
      kpiSheetWriteExt03Enabled: true,
      commission2027LiveEnabled: false
    }
  });
  const tok = await mintAllTokens(edgeAuth, pem, kid);

  const sampleRows = [
    { staffId: 'NV016', staffName: 'Mock Sales 16', branchCode: 'VPĐN', kpiTargetVnd: 100000000, eligibleProfitVnd: 110000000, approvedCommissionVnd: 22500000, kpiPct: 110 },
    { staffId: 'NV017', staffName: 'Mock Sales 17', branchCode: 'VPĐN', kpiTargetVnd: 100000000, eligibleProfitVnd: 80000000, approvedCommissionVnd: null, ruleStatus: 'PENDING_FORMULA', kpiPct: 80 },
    // Intra-batch duplicate key -> MUST be deduplicated!
    { staffId: 'NV016', staffName: 'Mock Sales 16 dup', branchCode: 'VPĐN', kpiTargetVnd: 100000000, eligibleProfitVnd: 110000000, approvedCommissionVnd: 22500000, kpiPct: 110 }
  ];

  // 1. Run 1 with writeEnabled=true but commission2027LiveEnabled=false -> MUST stay dryRun=true, canWrite=false!
  const r1 = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', tok.founder, {
      action: 'dry_run_kpi_sheet_sync',
      periodYm: '2027-01',
      writeEnabled: true,
      rows: sampleRows
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(r1.status, 200);
  assertNoStore(r1, 'dry_run_kpi_sheet_sync run1');
  const j1 = await r1.json();
  assert.equal(j1.ok, true);
  assert.equal(j1.dryRun, true, 'Dual Fail-Closed gate MUST stay dryRun=true while commission2027LiveEnabled=false');
  assert.equal(j1.canWrite, false, 'Dual Fail-Closed gate MUST keep canWrite=false while commission2027LiveEnabled=false');
  assert.equal(j1.commission2027LiveEnabled, false);
  assert.equal(j1.targetTabName, '_WEB_KPI_SYNC_2027');
  assert.ok(j1.blockedReasons.includes('COMMISSION_2027_LIVE_LOCKED'));
  assert.deepEqual(j1.idempotencyKeys, ['2027-01::NV016::VPĐN', '2027-01::NV017::VPĐN', '2027-01::NV016::VPĐN']);
  assert.equal(j1.newRows.length, 2);
  assert.equal(j1.dedupedCount, 1);
  assert.deepEqual(j1.skippedDuplicateKeys, ['2027-01::NV016::VPĐN']);
  assert.equal(j1.newRows[1].approvedCommissionVnd, null);
  assert.equal(j1.newRows[1].ruleStatusLabel, 'Chờ công thức');

  // 2. Run 2 passing existingSyncedKeys from Run 1 -> 100% deduplicated (newRows.length === 0, dedupedCount === 2)
  const r2 = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', tok.founder, {
      action: 'dry_run_kpi_sheet_sync',
      periodYm: '2027-01',
      rows: sampleRows.slice(0, 2),
      existingSyncedKeys: j1.nextSyncedKeys
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(r2.status, 200);
  assertNoStore(r2, 'dry_run_kpi_sheet_sync run2');
  const j2 = await r2.json();
  assert.equal(j2.ok, true);
  assert.equal(j2.dryRun, true);
  assert.equal(j2.canWrite, false);
  assert.equal(j2.newRows.length, 0);
  assert.equal(j2.dedupedCount, 2);
  assert.ok(j2.blockedReasons.includes('EXT_03_WRITE_LOCKED_DRY_RUN'));
  assert.ok(j2.blockedReasons.includes('EXT_KPI2027_WRITE_LOCKED_DRY_RUN'));
  assert.ok(j2.blockedReasons.includes('COMMISSION_2027_LIVE_LOCKED'));

  // 3. Forbidden tab & forbidden columns F:I blocked with HTTP 400
  const rBadCols = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', tok.founder, {
      action: 'dry_run_kpi_sheet_sync',
      periodYm: '2027-01',
      rows: sampleRows.slice(0, 1),
      targetRange: '_WEB_KPI_SYNC_2027!A2:G50'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBadCols.status, 400);
  assertNoStore(rBadCols, 'dry_run_kpi_sheet_sync bad cols');
  assert.ok((await rBadCols.json()).blockedReasons.some((b) => b.startsWith('FORBIDDEN_COLUMNS_F_TO_I')));

  // 4. Verifier R1 Regression: When BOTH EXT-03 & commission2027LiveEnabled=true & writeEnabled=true,
  // logDoc persists syncedKeys -> subsequent call WITHOUT body.existingSyncedKeys auto-deduplicates 100% from server KPI_SHEET_SYNC_LOGS!
  seedActors(plat, {
    activeDataEnv: 'pilot',
    financeLiveConfig: {
      kpiSheetWriteExt03Enabled: true,
      commission2027LiveEnabled: true
    }
  });
  const rLive1 = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', tok.founder, {
      action: 'dry_run_kpi_sheet_sync',
      periodYm: '2027-02',
      writeEnabled: true,
      rows: sampleRows.slice(0, 2)
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rLive1.status, 200);
  const jLive1 = await rLive1.json();
  assert.equal(jLive1.dryRun, false);
  assert.equal(jLive1.canWrite, true);
  assert.equal(jLive1.newRows.length, 2);

  // Second call omits body.existingSyncedKeys -> server reads syncedKeys from ops_kpi_sheet_sync_logs and dedups both!
  const rLive2 = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', tok.founder, {
      action: 'dry_run_kpi_sheet_sync',
      periodYm: '2027-02',
      writeEnabled: true,
      rows: sampleRows.slice(0, 2)
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rLive2.status, 200);
  const jLive2 = await rLive2.json();
  assert.equal(jLive2.newRows.length, 0, 'Server KPI_SHEET_SYNC_LOGS syncedKeys MUST auto-deduplicate repeat run');
  assert.equal(jLive2.dedupedCount, 2);
  assert.deepEqual(jLive2.skippedDuplicateKeys, ['2027-02::NV016::VPĐN', '2027-02::NV017::VPĐN']);
});

test('v6.11.6 [TC05] OpsCommissionView.js Happy DOM: Founder & IT Pilot T27 collapsible block, Mapping Audit, 10/10 Mock Acceptance, Dry-Run dedupedCount, Sales hidden & Zero Emoji/CDN', async () => {
  const { renderOpsCommissionView } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');
  const sim = await importEsm('functions', '_lib', 'staffIdentityMapping.js');
  const kpiSync = await importEsm('functions', '_lib', 'kpiSheetSync.js');
  const opsFinance = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  const fx = sim.buildDefaultT27HistoricalLockFixtures();
  const auditPayload = (() => {
    const res = sim.validateStaffIdentityMappingBatch(fx.allRecords, []);
    return {
      ok: true,
      auditOk: res.ok,
      source: 't27_baseline_fixtures',
      collection: 'ops_staff_identity_mapping',
      totalRows: res.totalRows,
      summary: res.summary,
      activeMappings: res.activeVerifiedRecords,
      historicalLocks: res.lockedHistoricalRecords,
      blockedRecords: res.blockedRecords,
      conflicts: res.conflicts,
      commission2027LiveEnabled: false,
      requiresFounderApproval: true
    };
  })();
  const mockAcceptancePayload = {
    ...kpiSync.runCommission2027MockAcceptanceMatrix({
      computeCommission2027Engine: opsFinance.computeCommission2027Engine,
      resolveCommissionRbacRole: opsFinance.resolveCommissionRbacRole
    }),
    commission2027LiveEnabled: false,
    requiresFounderApproval: true
  };

  // 1. Founder sees T27 collapsible block, clicks Mapping Audit + 10/10 Mock Acceptance + Dry-Run _WEB_KPI_SYNC_2027 with dedupedCount
  const founderCalls = [];
  const envF = makeDomEnv(1280);
  const cleanF = await renderOpsCommissionView(envF.host, {
    doc: envF.doc,
    rootEl: envF.root,
    actor: { email: 'book.timestravel@gmail.com', staffRole: 'super_admin', isSuperAdmin: true, isFounder: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: { commission2027LiveEnabled: false } } },
    client: {
      _request: async (url, opts) => {
        founderCalls.push({ url, action: opts.body.action });
        if (opts.body.action === 'kpi') return { ok: true, items: [] };
        if (opts.body.action === 'staff_identity_mapping_audit') return auditPayload;
        if (opts.body.action === 'run_commission_2027_mock_acceptance') return mockAcceptancePayload;
        if (opts.body.action === 'dry_run_kpi_sheet_sync') {
          return {
            ok: true,
            dryRun: true,
            canWrite: false,
            writeEnabled: false,
            commission2027LiveEnabled: false,
            targetTabName: '_WEB_KPI_SYNC_2027',
            rowCount: 3,
            newRowCount: 2,
            dedupedCount: 1,
            idempotencyKeys: ['2027-01::NV016::VPĐN', '2027-01::NV017::VPĐN', '2027-01::NV016::VPĐN'],
            skippedDuplicateKeys: ['2027-01::NV016::VPĐN']
          };
        }
        return { ok: true };
      },
      getMonthlyCommissionBoard: async () => ({ ok: true, scope: 'company', ym: '2027-01', rows: [], staffDirectory: [] }),
      getCommissionPolicies: async () => ({ ok: true, policies: [] })
    },
    onToast: () => {}
  }, { ym: '2027-01' });
  await settle(50);

  // No second module/tab added: strictly 3 main tabs!
  const founderTabs = Array.from(envF.host.querySelectorAll('[data-comm-main-tab]')).map((b) => b.textContent.trim());
  assert.deepEqual(founderTabs, ['KPI', 'Hoa hồng', 'Thiết lập']);

  const auditBlock = envF.host.querySelector('[data-tt-t27-comm-audit="1"]');
  assert.ok(auditBlock, 'Founder MUST see [data-tt-t27-comm-audit="1"]');
  assert.ok(auditBlock.textContent.includes('Nghiệm thu Thẻ 27 — Mapping Định danh, Quy chế 11 cột & Ca biên 2027 (Dữ liệu giả)'));
  assert.ok(
    auditBlock.querySelector('[data-t27-live-lock-status="1"]').textContent.includes(
      'Đang khóa tiền thật (commission2027LiveEnabled = false) — Chỉ chạy thử nghiệm & chờ Founder duyệt'
    )
  );

  // Click Mapping Audit button
  auditBlock.querySelector('[data-action="t27-staff-identity-mapping-audit"]').click();
  await settle(50);
  assert.ok(founderCalls.some((c) => c.action === 'staff_identity_mapping_audit'));
  const mapRes = envF.host.querySelector('[data-t27-mapping-audit-result="1"]');
  assert.ok(mapRes);
  assert.ok(mapRes.textContent.includes('NV024'));
  assert.ok(mapRes.textContent.includes('CF2026_HIST_01'));
  assert.ok(mapRes.textContent.includes('MISSING_VERIFIED_EMAIL'));

  // Click 10/10 Mock Acceptance button
  envF.host.querySelector('[data-action="t27-run-mock-acceptance"]').click();
  await settle(50);
  assert.ok(founderCalls.some((c) => c.action === 'run_commission_2027_mock_acceptance'));
  const mockRes = envF.host.querySelector('[data-t27-mock-acceptance-result="1"]');
  assert.ok(mockRes);
  assert.equal(mockRes.querySelector('[data-t27-mock-summary]').getAttribute('data-t27-mock-summary'), '10/10');
  assert.equal(mockRes.querySelectorAll('tr[data-t27-mock-case]').length, 10);
  assert.equal(mockRes.querySelectorAll('tr[data-t27-mock-passed="true"]').length, 10);

  // Navigate to Thiết lập -> Dry-Run _WEB_KPI_SYNC_2027 displays idempotencyKey & dedupedCount
  envF.host.querySelector('[data-comm-main-tab="setup"]').click();
  await settle(50);
  envF.host.querySelector('[data-action="dry-run-kpi-sheet-sync"]').click();
  await settle(50);
  const dryBox = envF.host.querySelector('[data-dry-run-sheet-result="true"]');
  assert.ok(dryBox);
  assert.equal(dryBox.getAttribute('data-dry-run-deduped-count'), '1');
  assert.ok(dryBox.textContent.includes('idempotencyKey'));
  assert.ok(dryBox.textContent.includes('bỏ qua 1 trùng'));
  cleanF();
  await envF.win.happyDOM.close();

  // 2. IT on Pilot sees ONLY T27 block with Mock Acceptance button (0 calls to monthly_board/kpi; 0 Mapping Audit button)
  const itCalls = [];
  const envItPilot = makeDomEnv(1280);
  const cleanItP = await renderOpsCommissionView(envItPilot.host, {
    doc: envItPilot.doc,
    rootEl: envItPilot.root,
    actor: { email: 'it@timestravel.vn', staffId: 'NV090', staffRole: 'it', isIt: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: { commission2027LiveEnabled: false } } },
    client: {
      _request: async (url, opts) => {
        itCalls.push({ url, action: opts.body.action });
        if (opts.body.action === 'run_commission_2027_mock_acceptance') return mockAcceptancePayload;
        throw new Error(`IT Pilot MUST NOT call ${opts.body.action}`);
      }
    },
    onToast: () => {}
  }, { ym: '2027-01', dataEnv: 'pilot' });
  await settle(40);
  assert.equal(itCalls.length, 0, 'IT Pilot initial render makes 0 KPI/Commission API calls');
  assert.ok(envItPilot.host.querySelector('[data-tt-t27-comm-audit="1"]'));
  assert.equal(envItPilot.host.querySelector('[data-action="t27-staff-identity-mapping-audit"]'), null, 'IT Pilot MUST NOT see Founder-only Mapping Audit button');
  envItPilot.host.querySelector('[data-action="t27-run-mock-acceptance"]').click();
  await settle(40);
  assert.deepEqual(itCalls.map((c) => c.action), ['run_commission_2027_mock_acceptance']);
  assert.equal(envItPilot.host.querySelectorAll('tr[data-t27-mock-passed="true"]').length, 10);
  cleanItP();
  await envItPilot.win.happyDOM.close();

  // 3. IT on Live -> hard denied (0 API calls, 0 T27 block)
  const envItLive = makeDomEnv(1280);
  let itLiveApiCalls = 0;
  const cleanItL = await renderOpsCommissionView(envItLive.host, {
    doc: envItLive.doc,
    rootEl: envItLive.root,
    actor: { email: 'it@timestravel.vn', staffId: 'NV090', staffRole: 'it', isIt: true },
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: { commission2027LiveEnabled: false } } },
    client: { _request: async () => { itLiveApiCalls += 1; return { ok: true }; } }
  }, { ym: '2027-01', dataEnv: 'live' });
  await settle(30);
  assert.ok(envItLive.host.querySelector('[data-comm-access-denied="true"]'));
  assert.equal(envItLive.host.querySelector('[data-tt-t27-comm-audit="1"]'), null);
  assert.equal(itLiveApiCalls, 0);
  cleanItL();
  await envItLive.win.happyDOM.close();

  // 4. Sales, Manager, NV005 General Accountant, NV007 Payment Accountant -> T27 block completely hidden (null)
  for (const [label, actorObj] of [
    ['Sales', { email: 'sales16@timestravel.vn', staffId: 'NV016', staffRole: 'sales', isSales: true }],
    ['Manager', { email: 'smdn@timestravel.vn', staffId: 'NV013', staffRole: 'manager', isManager: true, branchCode: 'VPĐN' }],
    ['NV005', { email: 'ketoan@timestravel.vn', staffId: 'NV005', staffRole: 'accountant_general', isGeneralAccountant: true, isAccountant: true }],
    ['NV007', { email: 'nv007@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', isPaymentAccountant: true }]
  ]) {
    const envRole = makeDomEnv(1280);
    const cleanRole = await renderOpsCommissionView(envRole.host, {
      doc: envRole.doc,
      rootEl: envRole.root,
      actor: actorObj,
      bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: { commission2027LiveEnabled: false } } },
      client: {
        _request: async () => ({ ok: true, items: [], rows: [] }),
        getMonthlyCommissionBoard: async () => ({ ok: true, scope: 'self', ym: '2027-01', rows: [] })
      }
    }, { ym: '2027-01' });
    await settle(40);
    assert.equal(
      envRole.host.querySelector('[data-tt-t27-comm-audit="1"]'),
      null,
      `${label} MUST NOT see [data-tt-t27-comm-audit="1"]`
    );
    cleanRole();
    await envRole.win.happyDOM.close();
  }

  // 5. Static Hygiene: Zero Unicode Emoji, Zero External CDN, and no simulate-commission-2027 regression
  const uiSrc = readRepo('src/views/ops/OpsCommissionView.js');
  assert.equal(uiSrc.includes('simulate-commission-2027'), false);
  assert.equal(uiSrc.includes('simulate_commission_2027'), false);

  for (const rel of [
    'functions/api/ops-commissions.js',
    'functions/api/ops-reports.js',
    'src/views/ops/OpsCommissionView.js',
    'tests/v6116_t27_m02_api_ui_wiring.test.cjs'
  ]) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    if (!rel.startsWith('tests/')) {
      assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
    }
  }
});
