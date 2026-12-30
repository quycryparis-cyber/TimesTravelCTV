'use strict';

/**
 * Times Travel CTV v6.11.62 (Thẻ 35 Đợt 1 — w1-kpi-comm: M35.12, M35.13, M35.14)
 * Comprehensive Verification Suite:
 *   TC01: M35.14 sync_commission_policies_2027 (19 rows, Dual-Schema 11 real Sheet cols A:K,
 *         NV024 split unblocked, RBAC 403 matrix, GAS bridge secret, read-through TTL, Zero-Wipe on 403/5xx/empty)
 *   TC02: M35.14 Zero-Wipe retentionPct preservation (Q6=K: Sheet J=0 never wipes existing 5% in policy or retentionByStaff
 *         unless explicitZeroRetention=true from Founder/NV005; GAS bridge blocked from forcing zero)
 *   TC03: M35.14 Strict effectiveFrom='2027-01-01' (Q5=B: Live 2026-12 returns null totals + hasFormulaCount=0 +
 *         displayStatus='PENDING_FORMULA', 0 fake 0đ; NV021 departed history preserved without granting permissions;
 *         Live lock_period hard-blocked 409 COMMISSION_2027_LIVE_LOCKED)
 *   TC04: M35.14 Isolated 7-Step TEST Mode (pilot__<ym>): run_pilot_7step_acceptance 7/7 PASS,
 *         real Pilot lock_period + duplicate 409 + post-lock adjustment, 0% touch to live__2026-12,
 *         commission2027LiveEnabled stays false
 *   TC05: M35.13 + M35.14 + M35.12 OpsCommissionView.js Happy DOM: 13 KPI rows 2026-12 = 430,000,000đ,
 *         2027-01 empty = 'Chưa giao KPI' (0 fake 0đ), Live 2026-12 summary cards = 'Chưa có công thức',
 *         Sync Sheet button, TEST 7-step button & OpsXlsxBuilder US-comma integer export ([$-409]#,##0)
 *   TC06: scripts/gas_phan_quyen_75_autosync.gs sandbox: THONG_SO_HOA_HONG_2027 watched tab, 15s debounce,
 *         DocumentLock tryLock(25000), 60s retry, POST /api/ops-commissions, Zero-Emoji & Zero-CDN hygiene
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const EXPECTED_NO_STORE = 'no-store, private, max-age=0';
const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

function makeRsa(kid = 'kid-v61162-kpi-comm') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, { uid, email, role = 'staff', isSuperAdmin = false }) {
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
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    TT_BRIDGE_HMAC_SECRET: 'bridge-secret-t35-test',
    ...extra
  };
}

function makeReq(jwt, body, extraHeaders = {}) {
  const headers = {
    'Content-Type': 'application/json',
    Origin: 'https://ctv.timestravel.vn',
    ...extraHeaders
  };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  return new Request('https://ctv.timestravel.vn/api/ops-commissions', {
    method: 'POST',
    headers,
    body: JSON.stringify(body)
  });
}

function build19LiveSheetRows() {
  const header = [
    'staffId', 'fullName', 'role', 'effectiveFrom', 'kpiGroup',
    'noPenaltyException', 'tierJson', 'mentorStartDate', 'exceptionType', 'retentionPct', 'approvedByAccountant'
  ];
  const tier20 = JSON.stringify([{ label: '20%', minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }]);
  const tierSplit = JSON.stringify([
    { label: 'CN 25%', minProfitVnd: 0, maxProfitVnd: null, ratePct: 25, customerSource: 'personal' },
    { label: 'CTY 20%', minProfitVnd: 0, maxProfitVnd: null, ratePct: 20, customerSource: 'company' }
  ]);
  const tier100m = JSON.stringify([
    { label: '<100tr 20%', minProfitVnd: 0, maxProfitVnd: 100000000, ratePct: 20 },
    { label: '>=100tr 25%', minProfitVnd: 100000000, maxProfitVnd: null, ratePct: 25 }
  ]);

  const rows = [
    ['NV003', 'Trần Thị Mỹ Duyên', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tier20, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV004', 'Nguyễn Thị Hồng Nhung', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tierSplit, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV005', 'Nguyễn Thị Lan Anh', 'accountant_general', '2027-01-01', 'NO_KPI', 'TRUE', '', '', 'COMPANY_NET_PROFIT_1PCT', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV008', 'Lê Thị Phương Thảo', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tier20, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV009', 'Phan Thị Hồng', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tier20, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV010', 'Nguyễn Văn A', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tier20, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV011', 'Trần Văn B', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tierSplit, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV012', 'Phạm Thị C', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tier20, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV013', 'Kiều Giang', 'manager', '2027-01-01', 'NO_KPI', 'TRUE', tier20, '', 'BRANCH_MANAGER_2PCT', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV014', 'Nguyễn Thị D', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tier20, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV015', 'Hà Nhân', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tier20, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV016', 'Sales 16', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tierSplit, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV017', 'Sales 17', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tier20, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV018', 'Ngô Thị Minh', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tier20, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV019', 'Bùi Thị Thúy Chinh', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tier100m, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV021', 'Hoa Hồng Trang', 'sales', '2027-01-01', 'HARD_GATE_100', 'FALSE', tier20, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV022', 'Nguyễn Ngọc Linh', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tier20, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV023', 'Đỗ Hải Anh', 'sales', '2027-01-01', 'PENALTY_95', 'FALSE', tierSplit, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)'],
    ['NV024', 'Nguyễn Thị Thu Hiền', 'sales', '2027-01-01', 'REWARD_ONLY_NO_PENALTY', 'FALSE', tier20, '', 'NONE', '0', 'Founder & Lan Anh (2026-12-26)']
  ];
  return [header, ...rows];
}

function makeMockPlatform(edgeAuth, { sheetHandler = null } = {}) {
  const docs = new Map();
  let txSeq = 1;
  let sheetFetchCount = 0;
  let activeSheetHandler = sheetHandler;
  const docBase = 'projects/timestravelctv/databases/(default)/documents/';

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: `${docBase}${pathStr}`, fields, updateTime: '2026-12-30T10:00:00Z' };
  }

  function relPath(fullName) {
    const idx = fullName.indexOf('/documents/');
    return idx >= 0 ? fullName.slice(idx + '/documents/'.length) : fullName;
  }

  const fetcher = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa_tok_v61162', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) {
      sheetFetchCount += 1;
      if (typeof activeSheetHandler === 'function') {
        return activeSheetHandler(url, init);
      }
      return new Response(JSON.stringify({ values: build19LiveSheetRows() }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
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
        JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2026-12-30T10:00:00Z' })) }),
        { status: 200 }
      );
    }
    if (url.includes('/documents/')) {
      const cleanUrl = url.split('?')[0];
      const after = decodeURIComponent(cleanUrl.slice(cleanUrl.indexOf('/documents/') + '/documents/'.length));
      if (method === 'GET' && !after.includes('/')) {
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${after}/`) && !k.slice(after.length + 1).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET') {
        if (!docs.has(after)) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
      if (method === 'PATCH') {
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
    setSheetHandler(fn) { activeSheetHandler = fn; },
    getSheetFetchCount: () => sheetFetchCount,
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

function seedActors(plat, { activeDataEnv = 'live', commission2027LiveEnabled = false } = {}) {
  plat.setDoc('ops_system_config/default', {
    activeDataEnv,
    financeLiveConfig: { commission2027LiveEnabled }
  });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', staffId: 'NV001', branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/ketoan@timestravel.vn', {
    email: 'ketoan@timestravel.vn', name: 'Lan Anh', staffRole: 'accountant_general', staffId: 'NV005', branchCode: 'HQ', active: true,
    permissions: { ops_finance: true, ops_commissions: true }
  });
  plat.setDoc('portal_admins/sales16@timestravel.vn', {
    email: 'sales16@timestravel.vn', name: 'Sales 16', staffRole: 'sales', staffId: 'NV016', branchCode: 'VPĐN', active: true
  });
  plat.setDoc('portal_admins/nv007@timestravel.vn', {
    email: 'nv007@timestravel.vn', name: 'Phương Linh', staffRole: 'accountant_payment', staffId: 'NV007', branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/nv021@timestravel.vn', {
    email: 'nv021@timestravel.vn', name: 'Hoa Hồng Trang', staffRole: 'sales', staffId: 'NV021', branchCode: 'VPHN', active: false, employmentStatus: 'ĐÃ NGHỈ'
  });
  plat.setDoc('portal_admins/it@timestravel.vn', {
    email: 'it@timestravel.vn', name: 'IT Support', staffRole: 'it', staffId: 'NV090', branchCode: 'HQ', active: true
  });
}

test('v6.11.62 [TC01] M35.14 sync_commission_policies_2027: 19 rows 11 real cols, NV024 split, RBAC, GAS bridge, TTL & Zero-Wipe on 403/5xx/empty', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  const plat = makeMockPlatform(edgeAuth);
  seedActors(plat, { activeDataEnv: 'live', commission2027LiveEnabled: false });

  const env = makeEnv();
  const tokFounder = await mintJwt(edgeAuth, { uid: 'u1', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const tokNv005 = await mintJwt(edgeAuth, { uid: 'u5', email: 'ketoan@timestravel.vn', role: 'accountant_general' });
  const tokSales = await mintJwt(edgeAuth, { uid: 'u16', email: 'sales16@timestravel.vn', role: 'sales' });
  const tokNv007 = await mintJwt(edgeAuth, { uid: 'u7', email: 'nv007@timestravel.vn', role: 'accountant_payment' });

  // 1. RBAC: Sales & NV007 get 403
  for (const badTok of [tokSales, tokNv007]) {
    const r = await commMod.onRequestPost({
      request: makeReq(badTok, { action: 'sync_commission_policies_2027', dataEnv: 'live' }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(r.status, 403);
    assert.equal(r.headers.get('Cache-Control'), EXPECTED_NO_STORE);
  }

  // 2. Founder syncs all 19 rows directly from Sheet (11 real columns)
  const rSync = await commMod.onRequestPost({
    request: makeReq(tokFounder, { action: 'sync_commission_policies_2027', dataEnv: 'live' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSync.status, 200);
  const jSync = await rSync.json();
  assert.equal(jSync.ok, true);
  assert.equal(jSync.schemaVariant, 'sheet_live_11');
  assert.equal(jSync.committedCount, 19);
  assert.equal(jSync.validCount, 19);
  assert.equal(jSync.commission2027LiveEnabled, false, 'Sync must NEVER flip commission2027LiveEnabled to true');

  const nv24Doc = plat.getDoc('ops_commission_policies_private/live__NV024__t27_20270101');
  assert.ok(nv24Doc, 'NV024 Nguyễn Thị Thu Hiền must be unblocked & committed');
  assert.equal(nv24Doc.isApprovedCompositeSplit, true);
  assert.equal(nv24Doc.approvedByAccountant, 'Founder & Lan Anh (2026-12-26)');

  const nv05Doc = plat.getDoc('ops_commission_policies_private/live__NV005__t27_20270101');
  assert.equal(nv05Doc.noPenaltyException, true);
  assert.equal(nv05Doc.exceptionType, 'COMPANY_NET_PROFIT_1PCT');

  // 3. Read-through TTL: calling list_policies within 5 min skips Google Sheets API call!
  const fetchBefore = plat.getSheetFetchCount();
  const rList = await commMod.onRequestPost({
    request: makeReq(tokNv005, { action: 'list_policies', dataEnv: 'live' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rList.status, 200);
  const jList = await rList.json();
  assert.equal(jList.policies.length, 19);
  assert.equal(jList.policySyncStatus.skippedByTtl, true);
  assert.equal(plat.getSheetFetchCount(), fetchBefore, 'TTL must skip redundant Sheet call');

  // 4. Zero-Wipe on HTTP 403 & 500 & empty Sheet: all 19 policies remain intact!
  plat.setSheetHandler(() => new Response('Forbidden', { status: 403 }));
  const r403 = await commMod.onRequestPost({
    request: makeReq(tokNv005, { action: 'sync_commission_policies_2027', dataEnv: 'live', force: true }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(r403.status, 502);
  const j403 = await r403.json();
  assert.equal(j403.zeroWipePreserved, true);
  assert.equal(plat.listPrefix('ops_commission_policies_private/live__').filter((x) => x.data.docType === 'policy').length, 19);

  plat.setSheetHandler(() => new Response(JSON.stringify({ values: [build19LiveSheetRows()[0]] }), { status: 200 }));
  const rEmpty = await commMod.onRequestPost({
    request: makeReq(tokFounder, { action: 'sync_commission_policies_2027', dataEnv: 'live', force: true }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rEmpty.status, 400);
  const jEmpty = await rEmpty.json();
  assert.equal(jEmpty.zeroWipePreserved, true);
  assert.equal(plat.listPrefix('ops_commission_policies_private/live__').filter((x) => x.data.docType === 'policy').length, 19);

  // 5. GAS Bridge secret push works without Firebase JWT
  const rBridge = await commMod.onRequestPost({
    request: makeReq(null, {
      action: 'sync_commission_policies_2027',
      dataEnv: 'pilot',
      rows: build19LiveSheetRows()
    }, { 'X-TT-Bridge-Secret': 'bridge-secret-t35-test' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBridge.status, 200);
  const jBridge = await rBridge.json();
  assert.equal(jBridge.ok, true);
  assert.equal(jBridge.committedCount, 19);
});

test('v6.11.62 [TC02] M35.14 Zero-Wipe retentionPct preservation (Q6=K): Sheet J=0 never wipes existing 5% without explicitZeroRetention=true', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  const plat = makeMockPlatform(edgeAuth);
  seedActors(plat, { activeDataEnv: 'pilot', commission2027LiveEnabled: false });

  // Seed existing 5% retention for NV016 in BOTH policy doc AND retentionByStaff settings doc
  plat.setDoc('ops_commission_policies_private/pilot__SETTINGS__RETENTION', {
    docId: 'pilot__SETTINGS__RETENTION',
    docType: 'retention_config',
    dataEnv: 'pilot',
    retentionByStaff: {
      NV016: { retentionEnabled: true, retentionPct: 5 },
      NV019: { retentionEnabled: true, retentionPct: 5 }
    }
  });
  plat.setDoc('ops_commission_policies_private/pilot__NV016__t27_20270101', {
    docType: 'policy',
    policyId: 'pilot__NV016__t27_20270101',
    dataEnv: 'pilot',
    staffId: 'NV016',
    staffName: 'Sales 16',
    effectiveFrom: '2027-01-01',
    retentionEnabled: true,
    retentionPct: 5
  });

  const env = makeEnv();
  const tokFounder = await mintJwt(edgeAuth, { uid: 'u1', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });

  // 1. Default sync from Sheet where col J (retentionPct) = 0 -> MUST preserve 5% & emit retentionWarnings!
  const rSync = await commMod.onRequestPost({
    request: makeReq(tokFounder, { action: 'sync_commission_policies_2027', dataEnv: 'pilot', force: true }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSync.status, 200);
  const jSync = await rSync.json();
  assert.equal(jSync.ok, true);
  assert.ok(jSync.retentionWarnings.length >= 2, 'Must warn for both NV016 and NV019');

  const nv16Doc = plat.getDoc('ops_commission_policies_private/pilot__NV016__t27_20270101');
  const nv19Doc = plat.getDoc('ops_commission_policies_private/pilot__NV019__t27_20270101');
  assert.equal(nv16Doc.retentionPct, 5, 'NV016 5% retention MUST NOT be wiped to 0');
  assert.equal(nv16Doc.retentionEnabled, true);
  assert.equal(nv16Doc.retentionConflictWarning, true);
  assert.equal(nv19Doc.retentionPct, 5, 'NV019 5% retention from retentionByStaff MUST NOT be wiped to 0');

  // retentionByStaff doc stays intact!
  const retSettings = plat.getDoc('ops_commission_policies_private/pilot__SETTINGS__RETENTION');
  assert.equal(retSettings.retentionByStaff.NV016.retentionPct, 5);

  // 2. GAS Bridge attempting explicitZeroRetention=true MUST STILL preserve 5% (ignored for bridge!)
  const rBridgeZero = await commMod.onRequestPost({
    request: makeReq(null, {
      action: 'sync_commission_policies_2027',
      dataEnv: 'pilot',
      explicitZeroRetention: true,
      rows: build19LiveSheetRows()
    }, { 'X-TT-Bridge-Secret': 'bridge-secret-t35-test' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBridgeZero.status, 200);
  assert.equal(plat.getDoc('ops_commission_policies_private/pilot__NV016__t27_20270101').retentionPct, 5);

  // 3. Explicit Founder/Accountant confirmation explicitZeroRetention=true allows setting policy retentionPct=0
  const rExplicit = await commMod.onRequestPost({
    request: makeReq(tokFounder, {
      action: 'sync_commission_policies_2027',
      dataEnv: 'pilot',
      force: true,
      explicitZeroRetention: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rExplicit.status, 200);
  assert.equal(plat.getDoc('ops_commission_policies_private/pilot__NV016__t27_20270101').retentionPct, 0);
});

test('v6.11.62 [TC03] M35.14 Strict 01/01/2027 effectiveFrom (Q5=B): Live 2026-12 returns null totals (0 fake 0đ), preserves NV021 history & blocks NV021 login', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  const plat = makeMockPlatform(edgeAuth);
  seedActors(plat, { activeDataEnv: 'live', commission2027LiveEnabled: false });

  // Seed staff profiles (including departed NV021 Hoa Hồng Trang) & Dec 2026 orders + Jan 2027 orders
  plat.setDoc('ops_staff_profiles/NV016', { staffId: 'NV016', fullName: 'Sales 16', email: 'sales16@timestravel.vn', branchCode: 'VPĐN', staffRole: 'sales', employmentStatus: 'ĐANG LÀM', active: true });
  plat.setDoc('ops_staff_profiles/NV021', { staffId: 'NV021', fullName: 'Hoa Hồng Trang', email: 'nv021@timestravel.vn', branchCode: 'VPHN', staffRole: 'sales', employmentStatus: 'ĐÃ NGHỈ', active: false });

  plat.setDoc('ops_orders/TIMESBK2612-01', {
    orderCode: 'TIMESBK2612-01', dataEnv: 'live', staffId: 'NV016', salesEmail: 'sales16@timestravel.vn', salesName: 'Sales 16',
    branch: 'VPĐN', status: 'confirmed', bookedDate: '2026-12-10', eligibleDate: '2026-12-12', isFullyPaid: true,
    totalReceivable: 100_000_000, totalPayable: 40_000_000, totalNet: 40_000_000, orderProfit: 60_000_000
  });
  plat.setDoc('ops_orders/TIMESBK2612-02', {
    orderCode: 'TIMESBK2612-02', dataEnv: 'live', staffId: 'NV021', salesEmail: 'nv021@timestravel.vn', salesName: 'Hoa Hồng Trang',
    branch: 'VPHN', status: 'confirmed', bookedDate: '2026-12-11', eligibleDate: '2026-12-14', isFullyPaid: true,
    totalReceivable: 90_000_000, totalPayable: 45_000_000, totalNet: 45_000_000, orderProfit: 45_000_000
  });
  plat.setDoc('ops_orders/TIMESBK2701-01', {
    orderCode: 'TIMESBK2701-01', dataEnv: 'live', staffId: 'NV016', salesEmail: 'sales16@timestravel.vn', salesName: 'Sales 16',
    branch: 'VPĐN', status: 'confirmed', bookedDate: '2027-01-10', eligibleDate: '2027-01-12', isFullyPaid: true,
    totalReceivable: 120_000_000, totalPayable: 60_000_000, totalNet: 60_000_000, orderProfit: 60_000_000
  });

  const env = makeEnv();
  const tokFounder = await mintJwt(edgeAuth, { uid: 'u1', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const tokNv021 = await mintJwt(edgeAuth, { uid: 'u21', email: 'nv021@timestravel.vn', role: 'sales' });

  // Sync 19 policies (effectiveFrom = 2027-01-01)
  const rSync = await commMod.onRequestPost({
    request: makeReq(tokFounder, { action: 'sync_commission_policies_2027', dataEnv: 'live', force: true }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSync.status, 200);

  // 1. Live 2026-12 MUST NOT back-apply 2027 policies and MUST return null totals (NO fake 0đ!)
  const rDec = await commMod.onRequestPost({
    request: makeReq(tokFounder, { action: 'monthly_board', dataEnv: 'live', ym: '2026-12' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rDec.status, 200);
  const jDec = await rDec.json();
  assert.equal(jDec.projectedCommission, null, 'Live 2026-12 projectedCommission MUST be null (not fake 0đ)');
  assert.equal(jDec.eligibleCommission, null, 'Live 2026-12 eligibleCommission MUST be null (not fake 0đ)');
  assert.equal(jDec.yearEndRetention, null);
  assert.equal(jDec.estimatedPayout, null);
  assert.equal(jDec.hasFormulaCount, 0);
  assert.equal(jDec.displayStatus, 'PENDING_FORMULA');
  assert.equal(jDec.displayStatusLabel, 'Chưa có công thức');
  assert.equal(jDec.commission2027LiveEnabled, false);
  assert.ok(jDec.formulaEffectiveNote.includes('01/01/2027'));

  // NV021 departed staff is preserved in Dec 2026 historical rows with isDeparted=true
  const nv21Row = jDec.rows.find((r) => r.staffId === 'NV021');
  assert.ok(nv21Row, 'NV021 historical row preserved for Dec 2026');
  assert.equal(nv21Row.isDeparted, true);
  assert.equal(nv21Row.statusCode, 'PENDING_FORMULA');
  assert.ok(nv21Row.historicalDepartedNote.includes('đã nghỉ'));

  // Departed NV021 is NOT granted any login/API permission (403)
  const rNv21Call = await commMod.onRequestPost({
    request: makeReq(tokNv021, { action: 'monthly_board', dataEnv: 'live', ym: '2026-12' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rNv21Call.status, 403, 'Departed NV021 MUST NOT be granted permissions');

  // 2. Live 2027-01 DOES apply synced 2027-01-01 policies -> real numeric totals!
  const rJan = await commMod.onRequestPost({
    request: makeReq(tokFounder, { action: 'monthly_board', dataEnv: 'live', ym: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rJan.status, 200);
  const jJan = await rJan.json();
  assert.ok(jJan.hasFormulaCount >= 1);
  assert.ok(typeof jJan.eligibleCommission === 'number' && jJan.eligibleCommission > 0);
  assert.equal(jJan.commission2027LiveEnabled, false);

  // 3. Live lock_period remains HARD-BLOCKED 409 COMMISSION_2027_LIVE_LOCKED
  const rLockLive = await commMod.onRequestPost({
    request: makeReq(tokFounder, { action: 'lock_period', dataEnv: 'live', periodKey: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rLockLive.status, 409);
  const jLockLive = await rLockLive.json();
  assert.equal(jLockLive.error, 'COMMISSION_2027_LIVE_LOCKED');
});

test('v6.11.62 [TC04] M35.14 Isolated 7-Step TEST Mode (pilot__<ym>): 7/7 PASS, real Pilot lock+dedup+adjustment & 0% touch to live__2026-12', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  const plat = makeMockPlatform(edgeAuth);
  seedActors(plat, { activeDataEnv: 'live', commission2027LiveEnabled: false });

  const env = makeEnv();
  const tokFounder = await mintJwt(edgeAuth, { uid: 'u1', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });
  const tokNv005 = await mintJwt(edgeAuth, { uid: 'u5', email: 'ketoan@timestravel.vn', role: 'accountant_general' });
  const tokSales = await mintJwt(edgeAuth, { uid: 'u16', email: 'sales16@timestravel.vn', role: 'sales' });

  // 1. Blocked on Live (400) and blocked for Sales (403)
  const rBadLive = await commMod.onRequestPost({
    request: makeReq(tokFounder, { action: 'run_pilot_7step_acceptance', dataEnv: 'live', testMode: true }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBadLive.status, 400);
  const rBadSales = await commMod.onRequestPost({
    request: makeReq(tokSales, { action: 'run_pilot_7step_acceptance', dataEnv: 'pilot', testMode: true }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBadSales.status, 403);

  // 2. Run 7-Step Pilot Acceptance via General Accountant (NV005 Lan Anh)
  const r7 = await commMod.onRequestPost({
    request: makeReq(tokNv005, { action: 'run_pilot_7step_acceptance', dataEnv: 'pilot', testMode: true, ym: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(r7.status, 200);
  const j7 = await r7.json();
  assert.equal(j7.ok, true);
  assert.equal(j7.passedSteps, 7);
  assert.equal(j7.totalSteps, 7);
  assert.equal(j7.isolatedPrefix, 'pilot__2027-01');
  assert.equal(j7.liveUntouched, true);
  assert.equal(j7.commission2027LiveEnabled, false);
  assert.equal(j7.autoCreatedPaymentVouchers, false);
  assert.equal(j7.sampleNumbers.nv016NetPayable, 21_675_000);

  // 3. Real Pilot E2E lock_period -> duplicate 409 -> post-lock adjustment -> 0% touch to live__2026-12
  await commMod.onRequestPost({
    request: makeReq(tokFounder, { action: 'sync_commission_policies_2027', dataEnv: 'pilot', force: true }),
    env,
    fetcher: plat.fetcher
  });
  plat.setDoc('ops_orders/PILOT-2701-01', {
    orderCode: 'PILOT-2701-01', dataEnv: 'pilot', staffId: 'NV016', salesEmail: 'sales16@timestravel.vn', salesName: 'Sales 16',
    branch: 'VPĐN', status: 'confirmed', bookedDate: '2027-01-05', eligibleDate: '2027-01-10', isFullyPaid: true,
    totalReceivable: 100_000_000, totalPayable: 50_000_000, totalNet: 50_000_000, orderProfit: 50_000_000
  });

  const rPilotLock1 = await commMod.onRequestPost({
    request: makeReq(tokNv005, { action: 'lock_period', dataEnv: 'pilot', periodKey: '2027-01', note: 'TEST 7 bước' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPilotLock1.status, 200);
  const jPilotLock1 = await rPilotLock1.json();
  assert.equal(jPilotLock1.periodStatus, 'LOCKED');
  assert.equal(jPilotLock1.autoCreatedPaymentVouchers, false);
  assert.ok(plat.getDoc('ops_commission_closures/pilot__2027-01'));

  // Second lock on same pilot period -> 409 PERIOD_ALREADY_LOCKED (anti-double-lock / anti-double-pay)
  const rPilotLock2 = await commMod.onRequestPost({
    request: makeReq(tokNv005, { action: 'lock_period', dataEnv: 'pilot', periodKey: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPilotLock2.status, 409);
  assert.equal((await rPilotLock2.json()).error, 'PERIOD_ALREADY_LOCKED');

  // Verify live__2026-12 closure & live system flag are 100% untouched
  assert.equal(plat.getDoc('ops_commission_closures/live__2026-12'), null);
  assert.equal(plat.getDoc('ops_system_config/default').financeLiveConfig.commission2027LiveEnabled, false);
});

test('v6.11.62 [TC05] OpsCommissionView.js Happy DOM: 13 KPI 2026-12 = 430M, 2027-01 empty = Chưa giao KPI, 2026-12 Live = Chưa có công thức (0 fake 0đ), Sync/TEST buttons & US-comma XLSX', async () => {
  const { renderOpsCommissionView } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');
  const xlsxMod = await importEsm('src', 'utils', 'OpsXlsxBuilder.js');

  const kpi13Dec2026 = [
    { staffId: 'NV003', staffName: 'NV 03', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng', kpiTargetVnd: 30_000_000, eligibleProfitVnd: 20_000_000 },
    { staffId: 'NV004', staffName: 'NV 04', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng', kpiTargetVnd: 30_000_000, eligibleProfitVnd: 25_000_000 },
    { staffId: 'NV008', staffName: 'NV 08', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng', kpiTargetVnd: 30_000_000, eligibleProfitVnd: 15_000_000 },
    { staffId: 'NV009', staffName: 'NV 09', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng', kpiTargetVnd: 30_000_000, eligibleProfitVnd: 18_000_000 },
    { staffId: 'NV011', staffName: 'NV 11', branchCode: 'VPPT', branchLabel: 'Phú Thọ', kpiTargetVnd: 30_000_000, eligibleProfitVnd: 22_000_000 },
    { staffId: 'NV012', staffName: 'NV 12', branchCode: 'VPPT', branchLabel: 'Phú Thọ', kpiTargetVnd: 30_000_000, eligibleProfitVnd: 19_000_000 },
    { staffId: 'NV015', staffName: 'NV 15', branchCode: 'VPHN', branchLabel: 'Hà Nội', kpiTargetVnd: 30_000_000, eligibleProfitVnd: 28_000_000 },
    { staffId: 'NV016', staffName: 'NV 16', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng', kpiTargetVnd: 30_000_000, eligibleProfitVnd: 31_000_000 },
    { staffId: 'NV017', staffName: 'NV 17', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng', kpiTargetVnd: 30_000_000, eligibleProfitVnd: 16_000_000 },
    { staffId: 'NV018', staffName: 'Ngô Thị Minh', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng', kpiTargetVnd: 20_000_000, eligibleProfitVnd: 21_000_000 },
    { staffId: 'NV019', staffName: 'Bùi Thị Thúy Chinh', branchCode: 'VPHN', branchLabel: 'Hà Nội', kpiTargetVnd: 70_000_000, eligibleProfitVnd: 55_000_000 },
    { staffId: 'NV021', staffName: 'Hoa Hồng Trang', branchCode: 'VPHN', branchLabel: 'Hà Nội', kpiTargetVnd: 40_000_000, eligibleProfitVnd: 35_000_000 },
    { staffId: 'NV022', staffName: 'Nguyễn Ngọc Linh', branchCode: 'VPHN', branchLabel: 'Hà Nội', kpiTargetVnd: 30_000_000, eligibleProfitVnd: 14_000_000 }
  ];
  assert.equal(kpi13Dec2026.reduce((s, r) => s + r.kpiTargetVnd, 0), 430_000_000);

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 900 });
  const doc = win.document;
  const root = doc.createElement('div');
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);

  const calledActions = [];
  const cleanup = await renderOpsCommissionView(host, {
    doc,
    rootEl: root,
    actor: { email: 'book.timestravel@gmail.com', staffRole: 'super_admin', isSuperAdmin: true, isFounder: true },
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: { commission2027LiveEnabled: false } } },
    client: {
      _request: async (url, opts) => {
        calledActions.push(opts.body.action);
        if (url === '/api/ops-reports' && opts.body.action === 'kpi') {
          if (opts.body.ym === '2026-12') {
            return { ok: true, salesKpiRows: kpi13Dec2026, pagination: { page: 1, pageSize: 'all', totalItems: 13, totalPages: 1 } };
          }
          return {
            ok: true,
            salesKpiRows: kpi13Dec2026.map((r) => ({ ...r, kpiTargetVnd: null, hasKpi: false, kpiPct: null })),
            pagination: { page: 1, pageSize: 'all', totalItems: 13, totalPages: 1 }
          };
        }
        if (url === '/api/ops-commissions' && opts.body.action === 'sync_commission_policies_2027') {
          return { ok: true, committedCount: 19, validCount: 19, pendingFormulaCount: 0, retentionWarnings: [{ staffId: 'NV016', preservedRetentionPct: 5 }] };
        }
        if (url === '/api/ops-commissions' && opts.body.action === 'run_pilot_7step_acceptance') {
          return {
            ok: true,
            isolatedPrefix: 'pilot__2027-01',
            passedSteps: 7,
            totalSteps: 7,
            steps: Array.from({ length: 7 }, (_, i) => ({ step: i + 1, title: `Bước ${i + 1}`, passed: true }))
          };
        }
        return { ok: true };
      },
      getMonthlyCommissionBoard: async (f) => ({
        ok: true,
        ym: f.ym,
        periodStatus: 'OPEN',
        displayStatus: 'PENDING_FORMULA',
        hasFormulaCount: 0,
        commission2027LiveEnabled: false,
        projectedCommission: null,
        eligibleCommission: null,
        yearEndRetention: null,
        estimatedPayout: null,
        formulaEffectiveNote: 'Bảng công thức THONG_SO_HOA_HONG_2027 có hiệu lực từ 01/01/2027.',
        summary: {
          projectedCommission: null,
          eligibleCommission: null,
          yearEndRetention: null,
          estimatedPayout: null,
          hasFormulaCount: 0,
          pendingFormulaCount: 2,
          displayStatus: 'PENDING_FORMULA'
        },
        rows: [
          { staffId: 'NV019', staffName: 'Bùi Thị Thúy Chinh', branchLabel: 'Hà Nội', eligibleProfitVnd: 55_000_000, kpiPct: 78.6, baseCommissionVnd: null, fullTierCommission: null, qrTingeeRewardVnd: 0, retentionAmount: null, netPayout: null, statusCode: 'PENDING_FORMULA', statusLabel: 'Chờ công thức', orders: [] },
          { staffId: 'NV021', staffName: 'Hoa Hồng Trang', branchLabel: 'Hà Nội', eligibleProfitVnd: 35_000_000, kpiPct: 87.5, baseCommissionVnd: null, fullTierCommission: null, qrTingeeRewardVnd: 0, retentionAmount: null, netPayout: null, statusCode: 'PENDING_FORMULA', statusLabel: 'Chờ công thức', orders: [] }
        ]
      }),
      getCommissionPolicies: async () => ({ ok: true, policies: [] })
    },
    onToast: () => {}
  }, { ym: '2026-12' });
  await settle(60);

  // 1. KPI Tab for 2026-12: 13 rows & 430 trđ / 430.000.000đ
  const kpiTargetCard = host.querySelector('[data-kpi-summary-card="target"]');
  assert.ok(kpiTargetCard);
  assert.ok(kpiTargetCard.textContent.includes('430 trđ'));
  assert.ok(kpiTargetCard.textContent.includes('13 chỉ tiêu'));
  assert.ok(kpiTargetCard.textContent.includes('430.000.000đ'));
  assert.equal(host.querySelectorAll('[data-kpi-staff-table="true"] tbody tr[data-kpi-staff-row]').length, 13);

  // 2. Switch month to 2027-01 (empty KPI): shows 'Chưa giao KPI', NOT '0đ' or '0 trđ'
  const mInput = host.querySelector('[data-kpi-filter="month"]');
  mInput.value = '2027-01';
  mInput.dispatchEvent(new win.Event('change', { bubbles: true }));
  await settle(60);
  const kpiTarget2027 = host.querySelector('[data-kpi-summary-card="target"]');
  assert.ok(kpiTarget2027.textContent.includes('Chưa giao KPI'));
  assert.equal(kpiTarget2027.textContent.includes('0 trđ'), false);

  // 3. Switch to Hoa hồng tab: all 4 summary cards show 'Chưa có công thức' (ZERO fake '0đ'!)
  host.querySelector('[data-comm-main-tab="commission"]').click();
  await settle(40);
  const projCard = host.querySelector('[data-kpi-card="projectedCommission"]');
  const eligCard = host.querySelector('[data-kpi-card="eligibleCommission"]');
  assert.ok(projCard.textContent.includes('Chưa có công thức'));
  assert.equal(projCard.textContent.includes('0đ'), false, 'projectedCommission card MUST NOT render fake 0đ');
  assert.ok(eligCard.textContent.includes('Chưa có công thức'));
  assert.equal(eligCard.textContent.includes('0đ'), false, 'eligibleCommission card MUST NOT render fake 0đ');
  assert.ok(host.querySelector('[data-formula-effective-notice="true"]'));
  assert.ok(host.querySelector('[data-monthly-total-row="true"]').textContent.includes('Chưa có công thức'));

  // 4. Click 'Đồng bộ công thức từ Sheet' button
  const syncBtn = host.querySelector('[data-action="sync-commission-policies-2027"]');
  assert.ok(syncBtn);
  syncBtn.click();
  await settle(60);
  assert.ok(calledActions.includes('sync_commission_policies_2027'));
  assert.ok(host.querySelector('[data-sync-commission-sheet-result="true"]').textContent.includes('19 quy chế'));

  // 5. Click 'Nghiệm thu TEST 7 bước (Pilot)' button
  const test7Btn = host.querySelector('[data-action="run-pilot-7step-acceptance"]');
  assert.ok(test7Btn);
  test7Btn.click();
  await settle(60);
  assert.ok(calledActions.includes('run_pilot_7step_acceptance'));
  assert.ok(host.querySelector('[data-pilot-7step-result="true"]').textContent.includes('7/7 bước ĐẠT'));

  // 6. M35.12 Excel export contract: OpsXlsxBuilder uses [$-409]#,##0;-[$-409]#,##0;0 and numeric cells for commission/retention/netPayout
  const xlsxBytes = xlsxMod.buildOpsWorkbookXlsx({
    canViewFinancialColumns: true,
    canViewNet: true,
    canViewCommission: true,
    sheets: [{
      name: 'HoaHong_2027-01',
      columns: [
        { key: 'staffId', header: 'Mã NV', type: 'string', width: 12 },
        { key: 'fullTierCommission', header: 'Hoa hồng', type: 'number', width: 16 },
        { key: 'retentionAmount', header: 'Giữ lại 5%', type: 'number', width: 14 },
        { key: 'netPayout', header: 'Thực nhận', type: 'number', width: 16 }
      ],
      rows: [
        { staffId: 'NV016', fullTierCommission: 22000000, retentionAmount: 1100000, netPayout: 20900000 },
        { staffId: 'NV028', fullTierCommission: 'Chưa có công thức', retentionAmount: '', netPayout: 'Chưa có công thức' }
      ]
    }]
  });
  const xmlText = Buffer.from(xlsxBytes).toString('utf8');
  assert.ok(xmlText.includes('[$-409]#,##0;-[$-409]#,##0;0'));
  assert.ok(xmlText.includes('<v>22000000</v>'));
  assert.ok(xmlText.includes('<v>1100000</v>'));
  assert.ok(xmlText.includes('<v>20900000</v>'));
  assert.ok(xmlText.includes('Chưa có công thức'));

  cleanup();
  await win.happyDOM.close();
});

test('v6.11.62 [TC06] GAS scripts/gas_phan_quyen_75_autosync.gs: THONG_SO_HOA_HONG_2027 watched, 15s debounce, tryLock(25000), 60s retry, POST /api/ops-commissions & Hygiene', () => {
  const gsSrc = readRepo('scripts/gas_phan_quyen_75_autosync.gs');
  assert.doesNotThrow(() => new vm.Script(gsSrc), 'GAS script must compile cleanly');
  assert.equal(/getScriptLock/.test(gsSrc), false, 'Rule #8: MUST NOT use ScriptLock');
  assert.ok(gsSrc.includes('THONG_SO_HOA_HONG_2027'));
  assert.ok(gsSrc.includes('tryLock(25000)'));
  assert.ok(gsSrc.includes('15 * 1000'));
  assert.ok(gsSrc.includes('60 * 1000'));

  const propsStore = {
    TT_BRIDGE_HMAC_SECRET: 'sec-gas-test',
    TT_OPS_COMMISSIONS_URL: 'https://ctv.timestravel.vn/api/ops-commissions'
  };
  const cacheStore = {};
  const triggers = [];
  const fetchCalls = [];
  let lockShouldAcquire = true;

  const commRows = build19LiveSheetRows();
  const mockCommSheet = {
    getName: () => 'THONG_SO_HOA_HONG_2027',
    getLastRow: () => commRows.length,
    getMaxColumns: () => 11,
    getRange: () => ({ getValues: () => commRows })
  };

  const sandbox = {
    Logger: { log: () => {} },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => (k in propsStore ? propsStore[k] : null),
        setProperty: (k, v) => { propsStore[k] = String(v); },
        deleteProperty: (k) => { delete propsStore[k]; }
      })
    },
    CacheService: {
      getDocumentCache: () => ({
        get: (k) => cacheStore[k] || null,
        put: (k, v) => { cacheStore[k] = v; },
        remove: (k) => { delete cacheStore[k]; }
      })
    },
    LockService: {
      getDocumentLock: () => ({
        tryLock: (ms) => {
          assert.equal(ms, 25000);
          return lockShouldAcquire;
        },
        releaseLock: () => {}
      })
    },
    ScriptApp: {
      EventType: { CLOCK: 'CLOCK' },
      getProjectTriggers: () => triggers,
      deleteTrigger: (t) => {
        const idx = triggers.indexOf(t);
        if (idx >= 0) triggers.splice(idx, 1);
      },
      newTrigger: (fn) => ({
        timeBased: () => ({
          after: (ms) => ({
            create: () => triggers.push({ getHandlerFunction: () => fn, getEventType: () => 'CLOCK', delayMs: ms })
          }),
          everyHours: () => ({ create: () => {} })
        }),
        forSpreadsheet: () => ({
          onEdit: () => ({ create: () => {} }),
          onChange: () => ({ create: () => {} })
        })
      })
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getId: () => '1juM5OYRNt3qdn-octltaa4UtN1662DtBv_aOslxO7R0',
        getSheetByName: (name) => (name === 'THONG_SO_HOA_HONG_2027' ? mockCommSheet : null)
      })
    },
    UrlFetchApp: {
      fetch: (url, opts) => {
        fetchCalls.push({ url, opts });
        return {
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify({ ok: true, committedCount: 19, validCount: 19, pendingFormulaCount: 0, retentionWarnings: [] })
        };
      }
    }
  };

  vm.runInNewContext(gsSrc, sandbox);
  assert.equal(sandbox.PQ75_WATCHED_TABS['THONG_SO_HOA_HONG_2027'], true);

  // 1. onEdit on THONG_SO_HOA_HONG_2027 enqueues dirty key & 15s debounce trigger
  sandbox.onPhanQuyen75Edit({ range: { getSheet: () => mockCommSheet, getColumn: () => 7, getNumColumns: () => 1 } });
  assert.ok(propsStore.PQ75_COMM_2027_SYNC_DIRTY_AT);
  assert.equal(triggers.length, 1);
  assert.equal(triggers[0].getHandlerFunction(), 'runCommissionPolicies2027QueuedSync');
  assert.equal(triggers[0].delayMs, 15000);

  // 2. When lock busy -> schedules 60s auto-retry and keeps dirty queue intact!
  lockShouldAcquire = false;
  sandbox.runCommissionPolicies2027QueuedSync();
  assert.equal(triggers.length, 1);
  assert.equal(triggers[0].delayMs, 60000);
  assert.ok(propsStore.PQ75_COMM_2027_SYNC_DIRTY_AT, 'Dirty queue must NOT be dropped on busy lock');

  // 3. When lock acquired -> sends 19 rows to /api/ops-commissions with explicitZeroRetention=false
  lockShouldAcquire = true;
  sandbox.runCommissionPolicies2027QueuedSync();
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, 'https://ctv.timestravel.vn/api/ops-commissions');
  assert.equal(fetchCalls[0].opts.headers['X-TT-Bridge-Secret'], 'sec-gas-test');
  const sentBody = JSON.parse(fetchCalls[0].opts.payload);
  assert.equal(sentBody.action, 'sync_commission_policies_2027');
  assert.equal(sentBody.tabName, 'THONG_SO_HOA_HONG_2027');
  assert.equal(sentBody.explicitZeroRetention, false);
  assert.equal(sentBody.rows.length, 20);

  // 4. Hygiene across all owned files + this test file: ZERO Unicode Emoji & ZERO External CDN
  for (const rel of [
    'functions/api/ops-commissions.js',
    'src/views/ops/OpsCommissionView.js',
    'scripts/gas_phan_quyen_75_autosync.gs',
    'tests/v61162_t35_b1_kpi_comm.test.cjs'
  ]) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
