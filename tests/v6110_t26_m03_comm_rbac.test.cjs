'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const importEsm = (...parts) => import(pathToFileURL(path.join(ROOT, ...parts)).href);

function makeRsa(kid = 'kid-v6110-comm-rbac') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid };
}

const SHARED_RSA = makeRsa();
const EXPECTED_NO_STORE = 'no-store, private, max-age=0';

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

function makeEnv(pem) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };
}

function makeReq(jwt, body, { rawBody = null, origin = 'https://ctv.timestravel.vn' } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (jwt) headers.Authorization = `Bearer ${jwt}`;
  if (origin) headers.Origin = origin;
  return new Request('https://ctv.timestravel.vn/api/ops-commissions', {
    method: 'POST',
    headers,
    body: rawBody !== null ? rawBody : JSON.stringify(body)
  });
}

function assertNoStore(res, ctxLabel = '') {
  assert.equal(
    res.headers.get('Cache-Control'),
    EXPECTED_NO_STORE,
    `Response ${ctxLabel} (status ${res.status}) MUST carry Cache-Control: ${EXPECTED_NO_STORE}`
  );
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  let writeCount = 0;
  let txSeq = 1;
  const docBase = 'projects/timestravelctv/databases/(default)/documents/';

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: `${docBase}${pathStr}`, fields, updateTime: '2027-02-01T00:00:00Z' };
  }

  function relPath(fullName) {
    const idx = fullName.indexOf('/documents/');
    return idx >= 0 ? fullName.slice(idx + '/documents/'.length) : fullName;
  }

  const fetcher = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa_tok_v6110', expires_in: 3600 }), { status: 200 });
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
        JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2027-02-01T00:00:00Z' })) }),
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

function seed7RoleActors(plat, { activeDataEnv = 'pilot', commission2027LiveEnabled = false } = {}) {
  plat.setDoc('ops_system_config/default', {
    activeDataEnv,
    financeLiveConfig: { commission2027LiveEnabled }
  });

  // 1. Founder (SuperAdmin)
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', staffId: 'NV001', branchCode: 'HQ', active: true
  });
  // 2. General Accountant (NV005 Lan Anh)
  plat.setDoc('portal_admins/ketoan@timestravel.vn', {
    email: 'ketoan@timestravel.vn', name: 'Lan Anh', staffRole: 'accountant_general', staffId: 'NV005', branchCode: 'HQ', active: true,
    permissions: { ops_finance: true, ops_commissions: true }
  });
  // 3. Branch Manager (NV013 Kiều Giang) — intentionally poisoned with canViewAllBranches-like staffRole 'director' / 'agm' or manager
  plat.setDoc('portal_admins/smdn@timestravel.vn', {
    email: 'smdn@timestravel.vn', name: 'Kiều Giang', staffRole: 'manager', staffId: 'NV013', branchCode: 'VPĐN', active: true,
    canViewAllBranches: true
  });
  // 4. Sales (NV016)
  plat.setDoc('portal_admins/sales16@timestravel.vn', {
    email: 'sales16@timestravel.vn', name: 'Sales 16', staffRole: 'sales', staffId: 'NV016', branchCode: 'VPHN', active: true
  });
  // 5. Payment Accountant (NV007 Phương Linh)
  plat.setDoc('portal_admins/nv007@timestravel.vn', {
    email: 'nv007@timestravel.vn', name: 'Phương Linh', staffRole: 'accountant_payment', staffId: 'NV007', branchCode: 'HQ', active: true,
    permissions: { ops_payment_only: true }
  });
  // 6. IT
  plat.setDoc('portal_admins/it@timestravel.vn', {
    email: 'it@timestravel.vn', name: 'IT Support', staffRole: 'it', staffId: 'NV090', branchCode: 'HQ', active: true
  });
  // 7a. Tax Accountant (NV006)
  plat.setDoc('portal_admins/nv006@timestravel.vn', {
    email: 'nv006@timestravel.vn', name: 'Kế toán Thuế', staffRole: 'accountant_tax', staffId: 'NV006', branchCode: 'HQ', active: true,
    permissions: { ops_vat_only: true }
  });
  // 7b. Product Staff
  plat.setDoc('portal_admins/product@timestravel.vn', {
    email: 'product@timestravel.vn', name: 'Phòng Sản phẩm', staffRole: 'product_staff', staffId: 'NV050', branchCode: 'HQ', active: true
  });
  // 7c. CTV
  plat.setDoc('portal_admins/ctv@timestravel.vn', {
    email: 'ctv@timestravel.vn', name: 'CTV Test', staffRole: 'ctv', staffId: 'CTV001', branchCode: 'VPĐN', active: true
  });

  // Staff profiles
  plat.setDoc('ops_staff_profiles/NV013', {
    staffId: 'NV013', fullName: 'Kiều Giang', email: 'smdn@timestravel.vn', branchCode: 'VPĐN', staffRole: 'manager'
  });
  plat.setDoc('ops_staff_profiles/NV016', {
    staffId: 'NV016', fullName: 'Sales 16', email: 'sales16@timestravel.vn', branchCode: 'VPHN', staffRole: 'sales'
  });
  plat.setDoc('ops_staff_profiles/NV019', {
    staffId: 'NV019', fullName: 'Sales 19', email: 'sales19@timestravel.vn', branchCode: 'VPĐN', staffRole: 'sales'
  });
  plat.setDoc('ops_staff_profiles/NV021', {
    staffId: 'NV021', fullName: 'Sales 21', email: 'sales21@timestravel.vn', branchCode: 'VPHN', staffRole: 'sales'
  });
  plat.setDoc('ops_staff_profiles/NV005', {
    staffId: 'NV005', fullName: 'Lan Anh', email: 'ketoan@timestravel.vn', branchCode: 'HQ', staffRole: 'accountant_general'
  });
}

async function mintAllTokens(edgeAuth, pem, kid) {
  return {
    founder: await mintJwt(edgeAuth, pem, kid, { uid: 'u-founder', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true }),
    nv005: await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv005', email: 'ketoan@timestravel.vn', role: 'accountant_general' }),
    mgr: await mintJwt(edgeAuth, pem, kid, { uid: 'u-mgr', email: 'smdn@timestravel.vn', role: 'manager' }),
    sales16: await mintJwt(edgeAuth, pem, kid, { uid: 'u-s16', email: 'sales16@timestravel.vn', role: 'sales' }),
    nv007: await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv007', email: 'nv007@timestravel.vn', role: 'accountant_payment' }),
    it: await mintJwt(edgeAuth, pem, kid, { uid: 'u-it', email: 'it@timestravel.vn', role: 'it' }),
    nv006: await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv006', email: 'nv006@timestravel.vn', role: 'accountant_tax' }),
    product: await mintJwt(edgeAuth, pem, kid, { uid: 'u-prod', email: 'product@timestravel.vn', role: 'product_staff' }),
    ctv: await mintJwt(edgeAuth, pem, kid, { uid: 'u-ctv', email: 'ctv@timestravel.vn', role: 'ctv' })
  };
}

test('v6.11.0 [TC01] Full 7-Role × Action RBAC Matrix + Cache-Control: no-store on 100% of responses (200/400/401/403/409)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  seed7RoleActors(plat, { activeDataEnv: 'pilot' });
  const tok = await mintAllTokens(edgeAuth, pem, kid);

  // 400 INVALID_JSON -> must carry Cache-Control: no-store
  const rBadJson = await commMod.onRequestPost({
    request: makeReq(tok.founder, null, { rawBody: '{invalid-json' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBadJson.status, 400);
  assertNoStore(rBadJson, '400 INVALID_JSON');

  // 401 Unauthenticated -> must carry Cache-Control: no-store
  const rUnauth = await commMod.onRequestPost({
    request: makeReq('', { action: 'monthly_board' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rUnauth.status, 401);
  assertNoStore(rUnauth, '401 AUTH_REQUIRED');

  // 403 Denied roles: NV006 Tax, Product, CTV -> 403 on 100% of actions!
  const allActions = [
    'board',
    'monthly_board',
    'list_policies',
    'save_policy',
    'preview_policy',
    'lock_period',
    'simulate_commission_2027',
    'payment_approved_payouts',
    'migrate_policies_to_private',
    'save_mentorship_config',
    'save_retention_config',
    'save_company_net_profit',
    'get_commission_settings',
    'list_adjustments'
  ];

  for (const [roleName, jwt] of [['NV006', tok.nv006], ['Product', tok.product], ['CTV', tok.ctv]]) {
    for (const action of allActions) {
      const res = await commMod.onRequestPost({
        request: makeReq(jwt, { action, ym: '2027-01', periodKey: '2027-01', dataEnv: 'pilot' }),
        env,
        fetcher: plat.fetcher
      });
      assert.equal(res.status, 403, `${roleName} MUST receive 403 on ${action}`);
      assertNoStore(res, `${roleName} ${action}`);
    }
  }

  // NV007 Payment Accountant: 403 on ALL commission/policy/sim actions; 200 ONLY on payment_approved_payouts & build_payout_voucher_description!
  const nv007Blocked = [
    'board',
    'monthly_board',
    'list_policies',
    'save_policy',
    'preview_policy',
    'lock_period',
    'simulate_commission_2027',
    'migrate_policies_to_private',
    'save_mentorship_config',
    'save_retention_config',
    'save_company_net_profit',
    'get_commission_settings',
    'list_adjustments'
  ];
  for (const action of nv007Blocked) {
    const res = await commMod.onRequestPost({
      request: makeReq(tok.nv007, { action, ym: '2027-01', periodKey: '2027-01', dataEnv: 'pilot' }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 403, `NV007 MUST be 403 on ${action}`);
    assertNoStore(res, `NV007 ${action}`);
  }
  const rNv007Allowed = await commMod.onRequestPost({
    request: makeReq(tok.nv007, { action: 'payment_approved_payouts', periodKey: '2027-01', dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rNv007Allowed.status, 200);
  assertNoStore(rNv007Allowed, 'NV007 payment_approved_payouts');

  // IT role: 403 on 100% actions on LIVE; 200 ONLY on simulate_commission_2027 on PILOT!
  for (const action of ['monthly_board', 'board', 'list_policies', 'save_policy', 'lock_period', 'payment_approved_payouts', 'simulate_commission_2027']) {
    const rItLive = await commMod.onRequestPost({
      request: makeReq(tok.it, { action, dataEnv: 'live', ym: '2027-01', periodKey: '2027-01' }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(rItLive.status, 403, `IT MUST be 403 on LIVE ${action}`);
    assertNoStore(rItLive, `IT live ${action}`);
  }
  for (const action of ['monthly_board', 'board', 'list_policies', 'save_policy', 'preview_policy', 'lock_period', 'payment_approved_payouts']) {
    const rItPilotBlocked = await commMod.onRequestPost({
      request: makeReq(tok.it, { action, dataEnv: 'pilot', ym: '2027-01', periodKey: '2027-01' }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(rItPilotBlocked.status, 403, `IT MUST be 403 on PILOT ${action}`);
    assertNoStore(rItPilotBlocked, `IT pilot ${action}`);
  }
  const rItPilotSim = await commMod.onRequestPost({
    request: makeReq(tok.it, { action: 'simulate_commission_2027', dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rItPilotSim.status, 200, 'IT MUST be allowed simulate_commission_2027 on PILOT');
  assertNoStore(rItPilotSim, 'IT pilot simulate_commission_2027');
  const jItSim = await rItPilotSim.json();
  assert.equal(jItSim.ok, true);
  assert.equal(jItSim.dryRun, true);

  // NV005 General Accountant: canEditPolicies === false -> 403 on save_policy / migrate_policies_to_private / save_mentorship_config / save_retention_config!
  for (const founderOnlyAction of ['save_policy', 'migrate_policies_to_private', 'save_mentorship_config', 'save_retention_config']) {
    const rAccBlocked = await commMod.onRequestPost({
      request: makeReq(tok.nv005, { action: founderOnlyAction, dataEnv: 'pilot', policy: { staffId: 'NV016', flatRatePct: 20 } }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(rAccBlocked.status, 403, `NV005 MUST be 403 on Founder-only ${founderOnlyAction}`);
    assertNoStore(rAccBlocked, `NV005 ${founderOnlyAction}`);
  }
  const rAccListPol = await commMod.onRequestPost({
    request: makeReq(tok.nv005, { action: 'list_policies', dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rAccListPol.status, 200);
  assertNoStore(rAccListPol, 'NV005 list_policies');
  assert.equal((await rAccListPol.json()).canEditPolicies, false, 'canEditPolicies must be FALSE for NV005 (Founder only)');

  const rFounderListPol = await commMod.onRequestPost({
    request: makeReq(tok.founder, { action: 'list_policies', dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rFounderListPol.status, 200);
  assertNoStore(rFounderListPol, 'Founder list_policies');
  assert.equal((await rFounderListPol.json()).canEditPolicies, true, 'canEditPolicies must be TRUE for Founder');
});

test('v6.11.0 [TC02] NV007 Strict 7-Field Allowlist on payment_approved_payouts (0% profit/rate/KPI leak) + Clean PC Description', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const fin = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  seed7RoleActors(plat, { activeDataEnv: 'live' });
  const tok = await mintAllTokens(edgeAuth, pem, kid);

  // Seed locked closure containing sensitive profit, rate, KPI, mentor, and retention fields
  plat.setDoc('ops_commission_closures/live__2027-01', {
    closureId: 'live__2027-01',
    dataEnv: 'live',
    periodKey: '2027-01',
    periodStatus: 'LOCKED',
    staffSnapshots: [
      {
        voucherNo: 'PC0108',
        orderCode: 'TIMESBK0127',
        staffId: 'NV019',
        staffName: 'Sales 19',
        eligibleProfitVnd: 105000000,
        tierRatePct: 25,
        appliedRatePct: 25,
        kpiPct: 112.5,
        mentorBonusVnd: 1000000,
        retentionPct: 5,
        retained5PctVnd: 1312500,
        netPayableThisPeriodVnd: 24937500,
        payoutStatus: 'approved_waiting_payment'
      }
    ]
  });

  const res = await commMod.onRequestPost({
    request: makeReq(tok.nv007, { action: 'payment_approved_payouts', dataEnv: 'live', periodKey: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  assertNoStore(res, 'NV007 payment_approved_payouts');
  const json = await res.json();
  assert.equal(json.ok, true);
  assert.equal(json.rows.length, 1);

  const row = json.rows[0];
  assert.deepEqual(
    Object.keys(row).sort(),
    [...fin.COMMISSION_PAYOUT_ALLOWLIST_FIELDS].sort(),
    'NV007 row MUST contain EXACTLY the 7 allowlisted keys'
  );
  assert.equal(row.voucherNo, 'PC0108');
  assert.equal(row.orderCode, 'TIMESBK0127');
  assert.equal(row.periodKey, '2027-01');
  assert.equal(row.staffId, 'NV019');
  assert.equal(row.staffName, 'Sales 19');
  assert.equal(row.approvedPayoutVnd, 24937500);
  assert.equal(row.payoutStatus, 'approved_waiting_payment');

  const rawBodyStr = JSON.stringify(json);
  for (const forbidden of ['eligibleProfitVnd', 'orderProfitVnd', 'tierRatePct', 'appliedRatePct', 'kpiPct', 'mentorBonusVnd', 'retained5PctVnd', '105000000']) {
    assert.equal(rawBodyStr.includes(forbidden), false, `NV007 response MUST NEVER leak ${forbidden}`);
  }

  // Clean PC description helper
  const rDesc = await commMod.onRequestPost({
    request: makeReq(tok.nv007, {
      action: 'build_payout_voucher_description',
      dataEnv: 'live',
      periodKey: '2027-01',
      staffId: 'NV019',
      staffName: 'Sales 19',
      approvedPayoutVnd: 24937500
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rDesc.status, 200);
  assertNoStore(rDesc, 'NV007 build_payout_voucher_description');
  const jDesc = await rDesc.json();
  assert.ok(jDesc.description.includes('NV019'));
  assert.equal(jDesc.description.includes('%'), false);
  assert.equal(jDesc.description.toLowerCase().includes('lợi nhuận'), false);
  assert.equal(jDesc.description.toLowerCase().includes('kpi'), false);
});

test('v6.11.0 [TC03] Manager (NV013) ZERO-LEAK isolation: commissionScope === "self", staffDirectory hides 100% of other Sales metadata/policyScope, colleague query -> 403', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  seed7RoleActors(plat, { activeDataEnv: 'pilot' });
  const tok = await mintAllTokens(edgeAuth, pem, kid);

  // Seed policies & orders for NV013 (Manager VPĐN) AND NV019 (Sales VPĐN in same branch!) AND NV016 (VPHN)
  plat.setDoc('ops_commission_policies_private/pilot__NV013__v001', {
    policyId: 'pilot__NV013__v001', dataEnv: 'pilot', staffId: 'NV013', salesEmail: 'smdn@timestravel.vn',
    effectiveFrom: '2027-01-01', version: 1, flatRatePct: 20, isBranchManager: true, branchKpiTargetVnd: 200000000, branchManagerBonusPct: 2
  });
  plat.setDoc('ops_commission_policies_private/pilot__NV019__v001', {
    policyId: 'pilot__NV019__v001', dataEnv: 'pilot', staffId: 'NV019', salesEmail: 'sales19@timestravel.vn',
    effectiveFrom: '2027-01-01', version: 1, flatRatePct: 25
  });
  plat.setDoc('ops_orders/BK_MGR_1', {
    orderCode: 'BK_MGR_1', dataEnv: 'pilot', status: 'confirmed', bookedDate: '2027-01-05',
    staffId: 'NV013', salesEmail: 'smdn@timestravel.vn', salesName: 'Kiều Giang', branchCode: 'VPĐN',
    totalReceivable: 40000000, actualReceived: 40000000, totalPayable: 20000000, totalNet: 20000000, orderProfit: 20000000, netMissingCount: 0
  });
  plat.setDoc('ops_orders/BK_S19_1', {
    orderCode: 'BK_S19_1', dataEnv: 'pilot', status: 'confirmed', bookedDate: '2027-01-06',
    staffId: 'NV019', salesEmail: 'sales19@timestravel.vn', salesName: 'Sales 19', branchCode: 'VPĐN',
    totalReceivable: 90000000, actualReceived: 90000000, totalPayable: 30000000, totalNet: 30000000, orderProfit: 60000000, netMissingCount: 0
  });

  // 1) Manager monthly_board -> scope === 'self', ONLY NV013 in rows AND ONLY NV013 in staffDirectory (ZERO NV019/NV016!)
  const rMgrBoard = await commMod.onRequestPost({
    request: makeReq(tok.mgr, { action: 'monthly_board', ym: '2027-01', dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rMgrBoard.status, 200);
  assertNoStore(rMgrBoard, 'Manager monthly_board');
  const jMgrBoard = await rMgrBoard.json();
  assert.equal(jMgrBoard.scope, 'self');
  assert.equal(jMgrBoard.canEditPolicies, false);
  assert.deepEqual(jMgrBoard.rows.map((r) => r.staffId), ['NV013']);
  assert.deepEqual(jMgrBoard.staffDirectory.map((d) => d.staffId), ['NV013'], 'Manager staffDirectory MUST hide 100% of other Sales metadata/policyScope');
  assert.equal(JSON.stringify(jMgrBoard).includes('NV019'), false, 'Manager MUST NOT see colleague NV019 in same branch');
  assert.equal(JSON.stringify(jMgrBoard).includes('BK_S19_1'), false);

  // 2) Manager requesting colleague NV019 explicitly -> 403 COMMISSION_SCOPE_FORBIDDEN
  for (const action of ['monthly_board', 'board', 'list_policies', 'list_adjustments']) {
    const rCol = await commMod.onRequestPost({
      request: makeReq(tok.mgr, { action, staffId: 'NV019', ym: '2027-01', dataEnv: 'pilot' }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(rCol.status, 403, `Manager requesting NV019 on ${action} MUST get 403`);
    assertNoStore(rCol, `Manager colleague ${action}`);
    assert.equal((await rCol.json()).error, 'COMMISSION_SCOPE_FORBIDDEN');
  }
});

test('v6.11.0 [TC04] Private Policy Store (ops_commission_policies_private): copy-on-read fallback, copy-on-write, idempotent migrate_policies_to_private & settings audit logs', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  seed7RoleActors(plat, { activeDataEnv: 'pilot' });
  const tok = await mintAllTokens(edgeAuth, pem, kid);

  // Seed legacy policy ONLY in old ops_commission_policies
  plat.setDoc('ops_commission_policies/pilot__NV016__v001', {
    policyId: 'pilot__NV016__v001', dataEnv: 'pilot', staffId: 'NV016', effectiveFrom: '2027-01-01', version: 1,
    flatRatePct: 20, kpiGroup: 'PENALTY_95', kpiTargetVnd: 100000000
  });

  // 1) Copy-on-read fallback sees legacy policy without losing data
  const rRead1 = await commMod.onRequestPost({
    request: makeReq(tok.founder, { action: 'list_policies', dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rRead1.status, 200);
  const jRead1 = await rRead1.json();
  assert.equal(jRead1.policies.length, 1);
  assert.equal(jRead1.policies[0].staffId, 'NV016');
  assert.equal(jRead1.policies[0].fallbackFromLegacy, true);

  // 2) Copy-on-write: Founder saves policy -> writes 100% into ops_commission_policies_private (NEVER mutates legacy!)
  const rSave = await commMod.onRequestPost({
    request: makeReq(tok.founder, {
      action: 'save_policy',
      dataEnv: 'pilot',
      policy: {
        policyId: 'pilot__NV016__v001',
        staffId: 'NV016',
        effectiveFrom: '2027-01-01',
        version: 2,
        flatRatePct: 22,
        kpiGroup: 'PENALTY_95',
        kpiTargetVnd: 100000000,
        retentionEnabled: true,
        retentionPct: 5
      }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSave.status, 200);
  assertNoStore(rSave, 'Founder save_policy');
  const jSave = await rSave.json();
  assert.equal(jSave.storageCollection, 'ops_commission_policies_private');
  assert.equal(plat.getDoc('ops_commission_policies_private/pilot__NV016__v001').flatRatePct, 22);
  assert.equal(plat.getDoc('ops_commission_policies_private/pilot__NV016__v001').version, 2);
  assert.equal(plat.getDoc('ops_commission_policies_private/pilot__NV016__v001').updatedBy, 'book.timestravel@gmail.com');
  assert.equal(plat.getDoc('ops_commission_policies/pilot__NV016__v001').flatRatePct, 20, 'Legacy collection must remain untouched');

  // 3) Idempotent migrate_policies_to_private: seed another legacy doc, migrate twice
  plat.setDoc('ops_commission_policies/pilot__NV019__v001', {
    policyId: 'pilot__NV019__v001', dataEnv: 'pilot', staffId: 'NV019', effectiveFrom: '2027-01-01', version: 1,
    profitTiers: [
      { minProfitVnd: 0, maxProfitVnd: 100000000, ratePct: 20 },
      { minProfitVnd: 100000000, maxProfitVnd: null, ratePct: 25 }
    ]
  });
  const rMig1 = await commMod.onRequestPost({
    request: makeReq(tok.founder, { action: 'migrate_policies_to_private', dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rMig1.status, 200);
  const jMig1 = await rMig1.json();
  assert.equal(jMig1.migratedCount, 1);
  assert.equal(jMig1.skippedCount, 1);
  assert.ok(plat.getDoc('ops_commission_policies_private/pilot__NV019__v001'));

  const rMig2 = await commMod.onRequestPost({
    request: makeReq(tok.founder, { action: 'migrate_policies_to_private', dataEnv: 'pilot' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rMig2.status, 200);
  const jMig2 = await rMig2.json();
  assert.equal(jMig2.migratedCount, 0, 'Second migration run MUST be 100% idempotent');
  assert.equal(jMig2.skippedCount, 2);

  // 4) Settings configs (Mentor -> Mentee, Per-Sales Retention, NV005 Company Net Profit) with audit logs
  const rMentor = await commMod.onRequestPost({
    request: makeReq(tok.founder, {
      action: 'save_mentorship_config',
      dataEnv: 'pilot',
      mentorshipPairs: [{ mentorStaffId: 'NV019', menteeStaffId: 'NV016', startDate: '2026-09-01' }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rMentor.status, 200);

  const rRet = await commMod.onRequestPost({
    request: makeReq(tok.founder, {
      action: 'save_retention_config',
      dataEnv: 'pilot',
      retentionByStaff: { NV016: { retentionEnabled: true, retentionPct: 5 }, NV019: { retentionEnabled: false, retentionPct: 0 } }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rRet.status, 200);

  // NV005 confirms prior-month company net profit
  const rCoProfit = await commMod.onRequestPost({
    request: makeReq(tok.nv005, {
      action: 'save_company_net_profit',
      dataEnv: 'pilot',
      periodKey: '2027-01',
      confirmedCompanyNetProfitPrevMonth: 500000000,
      confirmed: true,
      note: 'Đã chốt BCTC tháng 12/2026'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rCoProfit.status, 200);

  const rGetSettings = await commMod.onRequestPost({
    request: makeReq(tok.nv005, { action: 'get_commission_settings', dataEnv: 'pilot', periodKey: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rGetSettings.status, 200);
  const jSet = await rGetSettings.json();
  assert.equal(jSet.mentorshipPairs.length, 1);
  assert.equal(jSet.retentionByStaff.NV016.retentionEnabled, true);
  assert.equal(jSet.companyNetProfitConfig.confirmedCompanyNetProfitPrevMonth, 500000000);

  const auditActions = plat.listPrefix('ops_audit_logs/').map((a) => a.data.action);
  for (const expectedAction of ['save_commission_policy', 'migrate_policies_to_private', 'save_mentorship_config', 'save_retention_config', 'save_company_net_profit']) {
    assert.ok(auditActions.includes(expectedAction), `Audit log must record ${expectedAction}`);
  }
});

test('v6.11.0 [TC05] lock_period Live 409 COMMISSION_2027_LIVE_LOCKED, Pilot bookingMonthLedger persistence, QR Tingee separate line (0% retention), pagination & Single Engine Parity', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  seed7RoleActors(plat, { activeDataEnv: 'live', commission2027LiveEnabled: false });
  const tok = await mintAllTokens(edgeAuth, pem, kid);

  // 1) Live lock_period when commission2027LiveEnabled !== true -> 409 COMMISSION_2027_LIVE_LOCKED (0 DB writes!)
  const writesBeforeLiveLock = plat.getWriteCount();
  const rLiveLock = await commMod.onRequestPost({
    request: makeReq(tok.founder, { action: 'lock_period', dataEnv: 'live', periodKey: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rLiveLock.status, 409);
  assertNoStore(rLiveLock, '409 COMMISSION_2027_LIVE_LOCKED');
  const jLiveLock = await rLiveLock.json();
  assert.equal(jLiveLock.error, 'COMMISSION_2027_LIVE_LOCKED');
  assert.equal(jLiveLock.liveBlocked, true);
  assert.equal(plat.getWriteCount(), writesBeforeLiveLock, 'Blocked Live lock_period MUST write 0 DB docs');

  // 2) Seed Pilot dataset for 2027-01 & 2027-02 (NV016 <95% + QR Tingee 0% retention + NV019 2-wave late payment + NV005 1%)
  plat.setDoc('ops_commission_policies_private/pilot__NV016__v001', {
    policyId: 'pilot__NV016__v001', dataEnv: 'pilot', staffId: 'NV016', salesEmail: 'sales16@timestravel.vn',
    effectiveFrom: '2027-01-01', version: 1, flatRatePct: 20, kpiGroup: 'PENALTY_95', kpiTargetVnd: 100000000, retentionEnabled: true, retentionPct: 5
  });
  plat.setDoc('ops_commission_policies_private/pilot__NV019__v001', {
    policyId: 'pilot__NV019__v001', dataEnv: 'pilot', staffId: 'NV019', salesEmail: 'sales19@timestravel.vn',
    effectiveFrom: '2027-01-01', version: 1, retentionEnabled: false, retentionPct: 0,
    profitTiers: [
      { minProfitVnd: 0, maxProfitVnd: 100000000, ratePct: 20, label: '<100tr (20%)' },
      { minProfitVnd: 100000000, maxProfitVnd: null, ratePct: 25, label: '>=100tr (25%)' }
    ]
  });
  plat.setDoc('ops_commission_policies_private/pilot__NV005__v001', {
    policyId: 'pilot__NV005__v001', dataEnv: 'pilot', staffId: 'NV005', salesEmail: 'ketoan@timestravel.vn',
    effectiveFrom: '2027-01-01', version: 1, role: 'accountant_general', exceptionType: 'COMPANY_NET_PROFIT_1PCT', exceptionRatePct: 1
  });
  plat.setDoc('ops_commission_policies_private/pilot__SETTINGS__COMPANY_PROFIT__2027-01', {
    docType: 'company_net_profit', dataEnv: 'pilot', periodKey: '2027-01', confirmedCompanyNetProfitPrevMonth: 500000000, confirmed: true
  });
  // QR Tingee summary for NV016: 215 pts -> 200,000 VND reward (0% retention!), 15 pts carry-over
  plat.setDoc('ops_sales_points_summary/NV016', {
    staffId: 'NV016', availablePoints: 215, qrPaidPoints: 215, qrRedeemedPoints: 0
  });
  // Orders in 2027-01:
  plat.setDoc('ops_orders/ORD_NV16_01', {
    orderCode: 'ORD_NV16_01', dataEnv: 'pilot', status: 'confirmed', bookedDate: '2027-01-10', eligibleDate: '2027-01-20',
    staffId: 'NV016', salesEmail: 'sales16@timestravel.vn', salesName: 'Sales 16', branchCode: 'VPHN',
    totalReceivable: 150000000, actualReceived: 150000000, totalPayable: 55100000, totalNet: 55100000, orderProfit: 94900000, netMissingCount: 0
  });
  plat.setDoc('ops_orders/ORD_NV19_W1', {
    orderCode: 'ORD_NV19_W1', dataEnv: 'pilot', status: 'confirmed', bookedDate: '2027-01-05', eligibleDate: '2027-01-15',
    staffId: 'NV019', salesEmail: 'sales19@timestravel.vn', salesName: 'Sales 19', branchCode: 'VPĐN',
    totalReceivable: 100000000, actualReceived: 100000000, totalPayable: 40000000, totalNet: 40000000, orderProfit: 60000000, netMissingCount: 0
  });

  // 3) Compare monthly_board vs simulate_commission_2027 -> 100% Single Engine Parity!
  const rMb1 = await commMod.onRequestPost({
    request: makeReq(tok.founder, { action: 'monthly_board', dataEnv: 'pilot', ym: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rMb1.status, 200);
  assertNoStore(rMb1, 'monthly_board 2027-01');
  const jMb1 = await rMb1.json();
  assert.equal(jMb1.engine, 'computeCommission2027Engine');

  const rSim1 = await commMod.onRequestPost({
    request: makeReq(tok.founder, {
      action: 'simulate_commission_2027',
      dataEnv: 'pilot',
      payoutPeriod: '2027-01',
      confirmedCompanyNetProfitPrevMonth: 500000000,
      companyNetProfitPrevMonthConfirmed: true,
      qrTingeeRewardByStaff: { NV016: { payoutVnd: 200000, pointsRedeemed: 200, carryOverPoints: 15 } },
      rules: [
        { staffId: 'NV016', role: 'sales', branch: 'VPHN', flatRatePct: 20, kpiGroup: 'PENALTY_95', kpiTargetVnd: 100000000, retentionEnabled: true, retentionPct: 5 },
        { staffId: 'NV019', role: 'sales', branch: 'VPĐN', retentionEnabled: false, tiers: [{ minProfitVnd: 0, maxProfitVnd: 100000000, ratePct: 20 }, { minProfitVnd: 100000000, maxProfitVnd: null, ratePct: 25 }] },
        { staffId: 'NV005', role: 'accountant_general', branch: 'HQ', exceptionType: 'COMPANY_NET_PROFIT_1PCT', exceptionRatePct: 1 }
      ],
      orders: [
        { orderCode: 'ORD_NV16_01', staffId: 'NV016', branch: 'VPHN', bookingDate: '2027-01-10', eligibleDate: '2027-01-20', isFullyPaid: true, orderProfitVnd: 94900000 },
        { orderCode: 'ORD_NV19_W1', staffId: 'NV019', branch: 'VPĐN', bookingDate: '2027-01-05', eligibleDate: '2027-01-15', isFullyPaid: true, orderProfitVnd: 60000000 }
      ]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSim1.status, 200);
  const jSim1 = await rSim1.json();

  for (const sid of ['NV016', 'NV019', 'NV005']) {
    const mbRow = jMb1.rows.find((r) => r.staffId === sid);
    const simRow = jSim1.rows.find((r) => r.staffId === sid);
    assert.ok(mbRow && simRow, `Both monthly_board & simulate_commission_2027 must contain ${sid}`);
    assert.equal(mbRow.grossCommissionVnd, simRow.grossCommissionVnd, `${sid} grossCommissionVnd parity`);
    assert.equal(mbRow.retained5PctVnd, simRow.retained5PctVnd, `${sid} retained5PctVnd parity`);
    assert.equal(mbRow.qrTingeeRewardVnd, simRow.qrTingeeRewardVnd, `${sid} qrTingeeRewardVnd parity`);
    assert.equal(mbRow.netPayableThisPeriodVnd, simRow.netPayableThisPeriodVnd, `${sid} netPayableThisPeriodVnd parity`);
  }

  // Verify NV016 QR Tingee separate line exact math:
  // 94.9M * 20% = 18,980,000 - 5,000 penalty = 18,975,000 gross; 5% retention = 948,750; +200,000 QR Tingee (0% retention) = 18,226,250
  const mb16 = jMb1.rows.find((r) => r.staffId === 'NV016');
  assert.equal(mb16.qrTingeeLineLabel, 'Thưởng điểm QR Tingee');
  assert.equal(mb16.qrTingeeRewardVnd, 200000);
  assert.equal(mb16.retained5PctVnd, 948750);
  assert.equal(mb16.netPayableThisPeriodVnd, 18226250);

  // 4) Lock period 2027-01 on Pilot -> persists immutable bookingMonthLedger in ops_commission_closures!
  const rPilotLock = await commMod.onRequestPost({
    request: makeReq(tok.nv005, { action: 'lock_period', dataEnv: 'pilot', periodKey: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPilotLock.status, 200);
  assertNoStore(rPilotLock, 'Pilot lock_period 2027-01');
  const savedClosure = plat.getDoc('ops_commission_closures/pilot__2027-01');
  assert.ok(savedClosure.bookingMonthLedger);
  assert.equal(savedClosure.bookingMonthLedger.NV019['2027-01'].cumulativeProfitVnd, 60000000);
  assert.equal(savedClosure.bookingMonthLedger.NV019['2027-01'].cumulativeCreditedVnd, 12000000);

  // 5) Late 2027-01 order settled in 2027-02 (+45M -> total 105M >= 100M -> 25% = 26.25M; delta = +14.25M, 0 double-count!)
  plat.setDoc('ops_orders/ORD_NV19_W2', {
    orderCode: 'ORD_NV19_W2', dataEnv: 'pilot', status: 'confirmed', bookedDate: '2027-01-25', eligibleDate: '2027-02-05',
    staffId: 'NV019', salesEmail: 'sales19@timestravel.vn', salesName: 'Sales 19', branchCode: 'VPĐN',
    totalReceivable: 65000000, actualReceived: 65000000, totalPayable: 20000000, totalNet: 20000000, orderProfit: 45000000, netMissingCount: 0
  });
  const rMb2 = await commMod.onRequestPost({
    request: makeReq(tok.founder, { action: 'monthly_board', dataEnv: 'pilot', ym: '2027-02' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rMb2.status, 200);
  const jMb2 = await rMb2.json();
  const mb19W2 = jMb2.rows.find((r) => r.staffId === 'NV019');
  assert.equal(mb19W2.retroactiveAdjustmentVnd, 14250000, '2027-02 monthly_board reads persisted 2027-01 bookingMonthLedger for exact +14.25M catch-up');

  // 6) Server-side pagination (pageSize: 10 | 50 | 'all')
  for (let i = 1; i <= 12; i++) {
    const sid = `NV2${String(i).padStart(2, '0')}`;
    plat.setDoc(`ops_orders/ORD_PG_${i}`, {
      orderCode: `ORD_PG_${i}`, dataEnv: 'pilot', status: 'confirmed', bookedDate: '2027-03-05',
      staffId: sid, salesEmail: `pg${i}@timestravel.vn`, salesName: `Sales PG ${i}`, branchCode: 'VPHN',
      totalReceivable: 20000000, actualReceived: 20000000, totalPayable: 10000000, totalNet: 10000000, orderProfit: 10000000, netMissingCount: 0
    });
  }
  const rPg1 = await commMod.onRequestPost({
    request: makeReq(tok.founder, { action: 'monthly_board', dataEnv: 'pilot', ym: '2027-03', page: 1, pageSize: 10 }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPg1.status, 200);
  const jPg1 = await rPg1.json();
  assert.equal(jPg1.rows.length, 10);
  assert.equal(jPg1.pagination.page, 1);
  assert.equal(jPg1.pagination.pageSize, 10);
  assert.equal(jPg1.pagination.hasNext, true);
  assert.ok(jPg1.pagination.totalRows >= 12);

  const rPg2 = await commMod.onRequestPost({
    request: makeReq(tok.founder, { action: 'monthly_board', dataEnv: 'pilot', ym: '2027-03', page: 2, pageSize: 10 }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPg2.status, 200);
  const jPg2 = await rPg2.json();
  assert.equal(jPg2.pagination.page, 2);
  assert.equal(jPg2.pagination.hasPrev, true);
  assert.equal(jPg1.rows.length + jPg2.rows.length, jPg1.pagination.totalRows);

  const rPgAll = await commMod.onRequestPost({
    request: makeReq(tok.founder, { action: 'monthly_board', dataEnv: 'pilot', ym: '2027-03', pageSize: 'all' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPgAll.status, 200);
  const jPgAll = await rPgAll.json();
  assert.equal(jPgAll.pagination.pageSize, 'all');
  assert.equal(jPgAll.rows.length, jPg1.pagination.totalRows);

  // 7) Static guard: Zero raw canViewAllBranches escalation, Zero Emoji, uses computeCommission2027Engine
  const apiSrc = fs.readFileSync(path.join(ROOT, 'functions/api/ops-commissions.js'), 'utf8');
  assert.equal(/actor\?\.canViewAllBranches/.test(apiSrc), false, 'canViewAllBranches vulnerability must be completely removed');
  assert.ok(apiSrc.includes('computeCommission2027Engine('));
  assert.equal(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(apiSrc), false, 'Zero Emoji in ops-commissions.js');
});
