'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const ROOT = path.resolve(__dirname, '..');
const readRepo = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const importEsm = (...parts) => import(pathToFileURL(path.join(ROOT, ...parts)).href);

function makeRsa(kid = 'kid-v695-comm') {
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

function makeEnv(pem) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };
}

function makeReq(jwt, body) {
  return new Request('https://ctv.timestravel.vn/api/ops-commissions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${jwt}`,
      Origin: 'https://ctv.timestravel.vn'
    },
    body: JSON.stringify(body)
  });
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
      return new Response(JSON.stringify({ access_token: 'sa_tok_v695', expires_in: 3600 }), { status: 200 });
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
      return new Response(JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2027-01-20T00:00:00Z' })) }), { status: 200 });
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

function seedUsers(plat) {
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', financeLiveConfig: {} });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn', name: 'Founder', staffRole: 'founder', staffId: 'NV001', branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/nv005@timestravel.vn', {
    email: 'nv005@timestravel.vn', name: 'Kế toán Tổng hợp', staffRole: 'ops_accountant', staffId: 'NV005', branchCode: 'HQ', active: true,
    permissions: { ops_finance: true, ops_commissions: true }
  });
  plat.setDoc('portal_admins/nv006@timestravel.vn', {
    email: 'nv006@timestravel.vn', name: 'Kế toán Thuế', staffRole: 'accountant_tax', staffId: 'NV006', branchCode: 'HQ', active: true,
    permissions: { ops_vat_only: true }
  });
  plat.setDoc('portal_admins/nv007@timestravel.vn', {
    email: 'nv007@timestravel.vn', name: 'Kế toán Thanh toán', staffRole: 'accountant_payment', staffId: 'NV007', branchCode: 'HQ', active: true,
    permissions: { ops_payment_only: true }
  });
  plat.setDoc('portal_admins/mgr.hn@timestravel.vn', {
    email: 'mgr.hn@timestravel.vn', name: 'Quản lý HN', staffRole: 'manager', staffId: 'NV003', branchCode: 'VPHN', active: true
  });
  plat.setDoc('portal_admins/sales.a@timestravel.vn', {
    email: 'sales.a@timestravel.vn', name: 'Sales A', staffRole: 'sales', staffId: 'NV010', branchCode: 'VPHN', active: true
  });
  plat.setDoc('portal_admins/sales.b@timestravel.vn', {
    email: 'sales.b@timestravel.vn', name: 'Sales B', staffRole: 'sales', staffId: 'NV011', branchCode: 'VPĐN', active: true
  });
  plat.setDoc('ops_staff_profiles/NV010', {
    staffId: 'NV010', fullName: 'Sales A', email: 'sales.a@timestravel.vn', branchCode: 'VPHN', staffRole: 'sales'
  });
  plat.setDoc('ops_staff_profiles/NV011', {
    staffId: 'NV011', fullName: 'Sales B', email: 'sales.b@timestravel.vn', branchCode: 'VPĐN', staffRole: 'sales'
  });
  plat.setDoc('ops_staff_profiles/NV012', {
    staffId: 'NV012', fullName: 'Sales C', email: 'sales.c@timestravel.vn', branchCode: 'VPPT', staffRole: 'sales'
  });
}

function makeDomEnv(width = 1280) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  win.innerWidth = width;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);
  return { win, doc, root, host };
}

function settle(ms = 40) {
  return new Promise((r) => setTimeout(r, ms));
}

test('v6.9.5 [TC01] computeMonthlyTieredCommission: full progressive tier catch-up 99M (20% = 19.8M) -> 100M (25% = 25M) => catchUpDelta = +5.2M (zero double payout)', async () => {
  const fin = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  const policy = {
    staffId: 'NV010',
    retentionPct: 5,
    profitTiers: [
      { label: 'Bậc 1', minProfitVnd: 0, maxProfitVnd: 49999999, ratePct: 15 },
      { label: 'Bậc 2', minProfitVnd: 50000000, maxProfitVnd: 99999999, ratePct: 20 },
      { label: 'Bậc 3', minProfitVnd: 100000000, maxProfitVnd: null, ratePct: 25 }
    ]
  };

  // Phase 1: 99,000,000 eligible profit -> 20% = 19,800,000
  const phase1 = fin.computeMonthlyTieredCommission({
    eligibleOrders: [
      { orderCode: 'TIMESBK001', totalReceivable: 150000000, totalPayable: 51000000, baseProfit: 99000000 }
    ],
    policy,
    alreadyCreditedCommission: 0
  });
  assert.equal(phase1.ok, true);
  assert.equal(phase1.appliedRatePct, 20);
  assert.equal(phase1.fullTierCommission, 19800000);
  assert.equal(phase1.catchUpDelta, 19800000);

  // Phase 2: +1,000,000 eligible profit (total 100,000,000) jumps full month to 25% = 25,000,000
  // Already credited = 19,800,000 => catchUpDelta = +5,200,000 (NEVER pays 25M on top of 19.8M!)
  const phase2 = fin.computeMonthlyTieredCommission({
    eligibleOrders: [
      { orderCode: 'TIMESBK001', totalReceivable: 150000000, totalPayable: 51000000, baseProfit: 99000000 },
      { orderCode: 'TIMESBK002', totalReceivable: 11000000, totalPayable: 10000000, baseProfit: 1000000 }
    ],
    policy,
    alreadyCreditedCommission: 19800000,
    kpiPct: 105,
    bonusVnd: 500000,
    penaltyVnd: 0,
    retentionPct: policy.retentionPct
  });
  assert.equal(phase2.ok, true);
  assert.equal(phase2.totalEligibleProfitVnd, 100000000);
  assert.equal(phase2.appliedRatePct, 25);
  assert.equal(phase2.fullTierCommission, 25000000);
  assert.equal(phase2.alreadyCreditedCommission, 19800000);
  assert.equal(phase2.catchUpDelta, 5200000, 'Catch-up delta must be exactly +5,200,000 VND with zero double payout');
  assert.equal(phase2.retentionPct, 5);
  assert.equal(phase2.retentionAmount, Math.round((25000000 + 500000) * 0.05));
  assert.equal(phase2.netPayout, 25500000 - phase2.retentionAmount);
});

test('v6.9.5 [TC02] Missing policy -> INSUFFICIENT_DATA ("Chưa đủ dữ liệu", NEVER default 15/20/25%), missing NET -> "Thiếu NET", & preview_policy dry-run writes 0 DB docs', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const fin = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  // Direct pure helper checks
  const noPolicyRes = fin.computeMonthlyTieredCommission({
    eligibleOrders: [{ orderCode: 'ORD1', totalReceivable: 50000000, totalPayable: 10000000, baseProfit: 40000000 }],
    policy: null
  });
  assert.equal(noPolicyRes.ok, false);
  assert.equal(noPolicyRes.status, 'INSUFFICIENT_DATA');
  assert.equal(noPolicyRes.statusLabel, 'Chưa đủ dữ liệu');
  assert.equal(noPolicyRes.appliedRatePct, null, 'Must NEVER default to 15/20/25% when no policy exists');
  assert.equal(noPolicyRes.fullTierCommission, null);
  assert.equal(noPolicyRes.netPayout, null);

  const missingNetRes = fin.computeMonthlyTieredCommission({
    eligibleOrders: [{ orderCode: 'ORD_NONET', totalReceivable: 30000000, totalPayable: null, netMissingCount: 1 }],
    policy: { profitTiers: [{ minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }] }
  });
  assert.equal(missingNetRes.ok, false);
  assert.equal(missingNetRes.status, 'MISSING_NET');
  assert.equal(missingNetRes.statusLabel, 'Thiếu NET');
  assert.equal(missingNetRes.fullTierCommission, null);

  // Full Edge API monthly_board & preview_policy check
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  seedUsers(plat);

  // Policy ONLY for NV010 (Sales A) & NV012 (Sales C); NO policy for NV011 (Sales B) and NO ALL policy!
  plat.setDoc('ops_commission_policies/live__NV010__v001', {
    policyId: 'live__NV010__v001',
    dataEnv: 'live',
    staffId: 'NV010',
    effectiveFrom: '2027-01-01',
    version: 1,
    retentionPct: 5,
    profitTiers: [
      { label: 'Bậc 1', minProfitVnd: 0, maxProfitVnd: 99999999, ratePct: 20 },
      { label: 'Bậc 2', minProfitVnd: 100000000, maxProfitVnd: null, ratePct: 25 }
    ]
  });
  plat.setDoc('ops_commission_policies/live__NV012__v001', {
    policyId: 'live__NV012__v001',
    dataEnv: 'live',
    staffId: 'NV012',
    effectiveFrom: '2027-01-01',
    version: 1,
    profitTiers: [{ label: 'Bậc chuẩn', minProfitVnd: 0, maxProfitVnd: null, ratePct: 20 }]
  });

  // Orders in 2027-01:
  // NV010: 99M + 1M = 100M with 19.8M alreadyCredited -> catchUpDelta = +5.2M
  plat.setDoc('ops_orders/TIMESBK2701', {
    orderCode: 'TIMESBK2701', dataEnv: 'live', status: 'confirmed', bookedDate: '2027-01-05',
    staffId: 'NV010', salesEmail: 'sales.a@timestravel.vn', salesName: 'Sales A', branchCode: 'VPHN',
    totalReceivable: 150000000, actualReceived: 150000000, totalPayable: 51000000, totalNet: 51000000, orderProfit: 99000000,
    alreadyCreditedCommission: 19800000, netMissingCount: 0
  });
  plat.setDoc('ops_orders/TIMESBK2702', {
    orderCode: 'TIMESBK2702', dataEnv: 'live', status: 'confirmed', bookedDate: '2027-01-18',
    staffId: 'NV010', salesEmail: 'sales.a@timestravel.vn', salesName: 'Sales A', branchCode: 'VPHN',
    totalReceivable: 11000000, actualReceived: 11000000, totalPayable: 10000000, totalNet: 10000000, orderProfit: 1000000,
    netMissingCount: 0
  });
  // NV011: NO policy -> MUST return INSUFFICIENT_DATA ('Chưa đủ dữ liệu')
  plat.setDoc('ops_orders/TIMESBK2703', {
    orderCode: 'TIMESBK2703', dataEnv: 'live', status: 'confirmed', bookedDate: '2027-01-10',
    staffId: 'NV011', salesEmail: 'sales.b@timestravel.vn', salesName: 'Sales B', branchCode: 'VPĐN',
    totalReceivable: 30000000, actualReceived: 30000000, totalPayable: 11000000, totalNet: 11000000, orderProfit: 19000000,
    netMissingCount: 0
  });
  // NV012: Has policy, missing NET -> MUST return MISSING_NET ('Thiếu NET')
  plat.setDoc('ops_orders/TIMESBK2704', {
    orderCode: 'TIMESBK2704', dataEnv: 'live', status: 'confirmed', bookedDate: '2027-01-12',
    staffId: 'NV012', salesEmail: 'sales.c@timestravel.vn', salesName: 'Sales C', branchCode: 'VPPT',
    totalReceivable: 25000000, actualReceived: 25000000, totalPayable: null, totalNet: null, orderProfit: null,
    netMissingCount: 1
  });

  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv005', email: 'nv005@timestravel.vn', role: 'accountant' });
  const rBoard = await commMod.onRequestPost({
    request: makeReq(accJwt, { action: 'monthly_board', ym: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBoard.status, 200);
  const jBoard = await rBoard.json();
  assert.equal(jBoard.ok, true);
  assert.equal(jBoard.rows.length, 3, 'Monthly board returns exactly 1 row per staff');

  const rowA = jBoard.rows.find((r) => r.staffId === 'NV010');
  const rowB = jBoard.rows.find((r) => r.staffId === 'NV011');
  const rowC = jBoard.rows.find((r) => r.staffId === 'NV012');

  assert.equal(rowA.eligibleProfitVnd, 100000000);
  assert.equal(rowA.appliedRatePct, 25);
  assert.equal(rowA.fullTierCommission, 25000000);
  assert.equal(rowA.alreadyCreditedCommission, 19800000);
  assert.equal(rowA.catchUpDelta, 5200000, 'monthly_board must compute full progressive catch-up delta +5.2M');
  assert.equal(rowA.orders.length, 2);
  assert.ok(['READY', 'READY_TO_LOCK'].includes(rowA.statusCode), `Unexpected statusCode: ${rowA.statusCode}`);
  assert.ok(['Sẵn sàng chốt', 'Chờ chốt'].includes(rowA.statusLabel), `Unexpected statusLabel: ${rowA.statusLabel}`);

  assert.ok(['PENDING_FORMULA', 'INSUFFICIENT_DATA'].includes(rowB.statusCode), `Unexpected rowB statusCode: ${rowB.statusCode}`);
  assert.ok(['Chờ công thức', 'Chưa đủ dữ liệu'].includes(rowB.statusLabel), `Unexpected rowB statusLabel: ${rowB.statusLabel}`);
  assert.equal(rowB.appliedRatePct, null);
  assert.equal(rowB.fullTierCommission, null);

  assert.equal(rowC.statusCode, 'MISSING_NET');
  assert.equal(rowC.statusLabel, 'Thiếu NET');
  assert.equal(rowC.fullTierCommission, null);

  // preview_policy MUST NOT write to Firestore (0 DB writes)
  const writesBefore = plat.getWriteCount();
  const rPrev = await commMod.onRequestPost({
    request: makeReq(accJwt, {
      action: 'preview_policy',
      staffId: 'NV010',
      sampleProfitVnd: 40000000,
      policy: {
        staffId: 'NV010',
        retentionPct: 5,
        profitTiers: [{ label: 'Khách cá nhân', customerSource: 'self_found', minProfitVnd: 0, maxProfitVnd: null, ratePct: 25 }]
      }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPrev.status, 200);
  const jPrev = await rPrev.json();
  assert.equal(jPrev.dryRun, true);
  assert.equal(jPrev.persisted, false);
  assert.equal(jPrev.preview.fullTierCommission, 10000000);
  assert.equal(jPrev.preview.retentionAmount, 500000);
  assert.equal(jPrev.preview.netPayout, 9500000);
  assert.equal(plat.getWriteCount(), writesBefore, 'preview_policy must NEVER write to Firestore');
});

test('v6.9.5 [TC03] Real RS256 Privacy Lock: Sales passing colleague staffId/salesEmail gets 403 COMMISSION_SCOPE_FORBIDDEN on list_policies/monthly_board/board/list_adjustments; own scope leaks 0 colleagues; NV006/NV007 remain 403 ACCOUNTING_SUBROLE_FORBIDDEN', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  seedUsers(plat);

  plat.setDoc('ops_commission_policies/live__ALL__v001', {
    policyId: 'live__ALL__v001', dataEnv: 'live', staffId: 'ALL', effectiveFrom: '2027-01-01', version: 1,
    profitTiers: [{ label: 'Chung', minProfitVnd: 0, maxProfitVnd: null, ratePct: 15 }]
  });
  plat.setDoc('ops_commission_policies/live__NV010__v001', {
    policyId: 'live__NV010__v001', dataEnv: 'live', staffId: 'NV010', salesEmail: 'sales.a@timestravel.vn', effectiveFrom: '2027-01-01', version: 1,
    profitTiers: [{ label: 'Riêng A', minProfitVnd: 0, maxProfitVnd: null, ratePct: 25 }]
  });
  plat.setDoc('ops_commission_policies/live__NV011__v001', {
    policyId: 'live__NV011__v001', dataEnv: 'live', staffId: 'NV011', salesEmail: 'sales.b@timestravel.vn', effectiveFrom: '2027-01-01', version: 1,
    profitTiers: [{ label: 'Riêng B bí mật', minProfitVnd: 0, maxProfitVnd: null, ratePct: 30 }]
  });
  plat.setDoc('ops_orders/TIMESBK_A1', {
    orderCode: 'TIMESBK_A1', dataEnv: 'live', status: 'confirmed', bookedDate: '2027-01-08',
    staffId: 'NV010', salesEmail: 'sales.a@timestravel.vn', salesName: 'Sales A', branchCode: 'VPHN',
    totalReceivable: 50000000, actualReceived: 50000000, totalPayable: 10000000, totalNet: 10000000, orderProfit: 40000000, netMissingCount: 0
  });
  plat.setDoc('ops_orders/TIMESBK_B1', {
    orderCode: 'TIMESBK_B1', dataEnv: 'live', status: 'confirmed', bookedDate: '2027-01-09',
    staffId: 'NV011', salesEmail: 'sales.b@timestravel.vn', salesName: 'Sales B', branchCode: 'VPĐN',
    totalReceivable: 80000000, actualReceived: 80000000, totalPayable: 20000000, totalNet: 20000000, orderProfit: 60000000, netMissingCount: 0
  });
  plat.setDoc('ops_commission_adjustments/live__adj_a', {
    adjustmentId: 'adj_a', dataEnv: 'live', periodKey: '2027-01', staffId: 'NV010', salesEmail: 'sales.a@timestravel.vn', status: 'PENDING_APPROVAL', deltaVnd: -100000
  });
  plat.setDoc('ops_commission_adjustments/live__adj_b', {
    adjustmentId: 'adj_b', dataEnv: 'live', periodKey: '2027-01', staffId: 'NV011', salesEmail: 'sales.b@timestravel.vn', status: 'PENDING_APPROVAL', deltaVnd: -900000
  });

  const salesAJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-sales-a', email: 'sales.a@timestravel.vn', role: 'sales' });
  const nv006Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv006', email: 'nv006@timestravel.vn', role: 'accountant_tax' });
  const nv007Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv007', email: 'nv007@timestravel.vn', role: 'accountant_payment' });

  // 1) Sales A requesting colleague NV011 or sales.b@timestravel.vn -> 403 COMMISSION_SCOPE_FORBIDDEN across ALL read actions
  for (const payload of [
    { action: 'list_policies', staffId: 'NV011' },
    { action: 'list_policies', salesEmail: 'sales.b@timestravel.vn' },
    { action: 'monthly_board', ym: '2027-01', staffId: 'NV011' },
    { action: 'monthly_board', ym: '2027-01', salesEmail: 'sales.b@timestravel.vn' },
    { action: 'board', staffId: 'NV011' },
    { action: 'board', salesEmail: 'sales.b@timestravel.vn' },
    { action: 'list_adjustments', staffId: 'NV011' },
    { action: 'preview_policy', staffId: 'NV011', sampleProfitVnd: 10000000 }
  ]) {
    const res = await commMod.onRequestPost({ request: makeReq(salesAJwt, payload), env, fetcher: plat.fetcher });
    assert.equal(res.status, 403, `Sales A must receive 403 on ${JSON.stringify(payload)}`);
    const json = await res.json();
    assert.equal(json.error, 'COMMISSION_SCOPE_FORBIDDEN');
  }

  // 2) Sales A calling list_policies WITHOUT staffId -> ONLY own (NV010) + ALL, ZERO NV011!
  const rOwnPol = await commMod.onRequestPost({ request: makeReq(salesAJwt, { action: 'list_policies' }), env, fetcher: plat.fetcher });
  assert.equal(rOwnPol.status, 200);
  const jOwnPol = await rOwnPol.json();
  const polStaffIds = jOwnPol.policies.map((p) => p.staffId).sort();
  assert.deepEqual(polStaffIds, ['ALL', 'NV010'], 'Sales A must ONLY see own policy + ALL, never NV011');
  assert.equal(JSON.stringify(jOwnPol).includes('NV011'), false);

  // 3) Sales A calling monthly_board WITHOUT staffId -> ONLY own row & 0 colleagues in staffDirectory
  const rOwnBoard = await commMod.onRequestPost({ request: makeReq(salesAJwt, { action: 'monthly_board', ym: '2027-01' }), env, fetcher: plat.fetcher });
  assert.equal(rOwnBoard.status, 200);
  const jOwnBoard = await rOwnBoard.json();
  assert.equal(jOwnBoard.scope, 'self');
  assert.equal(jOwnBoard.rows.length, 1);
  assert.equal(jOwnBoard.rows[0].staffId, 'NV010');
  assert.equal(JSON.stringify(jOwnBoard).includes('NV011'), false, 'monthly_board must NEVER leak NV011 to Sales A');
  assert.equal(JSON.stringify(jOwnBoard).includes('TIMESBK_B1'), false);

  // 4) Sales A calling list_adjustments -> ONLY adj_a, ZERO adj_b
  const rOwnAdj = await commMod.onRequestPost({ request: makeReq(salesAJwt, { action: 'list_adjustments' }), env, fetcher: plat.fetcher });
  assert.equal(rOwnAdj.status, 200);
  const jOwnAdj = await rOwnAdj.json();
  assert.deepEqual(jOwnAdj.adjustments.map((a) => a.adjustmentId), ['adj_a']);

  // 5) NV006 Tax & NV007 Payment remain HARD-BLOCKED (403 ACCOUNTING_SUBROLE_FORBIDDEN) on ALL new actions!
  for (const [label, jwt] of [['NV006', nv006Jwt], ['NV007', nv007Jwt]]) {
    for (const action of ['monthly_board', 'preview_policy', 'lock_period', 'list_adjustments', 'review_adjustment']) {
      const rDeny = await commMod.onRequestPost({
        request: makeReq(jwt, { action, ym: '2027-01', periodKey: '2027-01' }),
        env,
        fetcher: plat.fetcher
      });
      assert.equal(rDeny.status, 403, `${label} must remain 403 on ${action}`);
      assert.equal((await rDeny.json()).error, 'ACCOUNTING_SUBROLE_FORBIDDEN');
    }
  }
});

test('v6.9.5 [TC04] [13.1] Immutable lock_period (409 PERIOD_ALREADY_LOCKED, 0 PC vouchers) + post-lock variance creates PENDING_APPROVAL adjustment (autoDeducted=false, autoPaid=false) reviewed ONLY by General Accountant/Founder', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  seedUsers(plat);

  plat.setDoc('ops_commission_policies/live__NV010__v001', {
    policyId: 'live__NV010__v001', dataEnv: 'live', staffId: 'NV010', effectiveFrom: '2027-01-01', version: 1, retentionPct: 5,
    profitTiers: [{ label: '25%', minProfitVnd: 0, maxProfitVnd: null, ratePct: 25 }]
  });
  plat.setDoc('ops_orders/TIMESBK_L1', {
    orderCode: 'TIMESBK_L1', dataEnv: 'live', status: 'confirmed', bookedDate: '2027-01-06',
    staffId: 'NV010', salesEmail: 'sales.a@timestravel.vn', salesName: 'Sales A', branchCode: 'VPHN',
    totalReceivable: 60000000, actualReceived: 60000000, totalPayable: 20000000, totalNet: 20000000, orderProfit: 40000000, netMissingCount: 0
  });

  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv005', email: 'nv005@timestravel.vn', role: 'accountant' });
  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-founder', email: 'founder@timestravel.vn', role: 'founder' });
  const mgrJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-mgr', email: 'mgr.hn@timestravel.vn', role: 'manager' });
  const salesAJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-sales-a', email: 'sales.a@timestravel.vn', role: 'sales' });

  // Sales cannot lock period
  const rSalesLock = await commMod.onRequestPost({
    request: makeReq(salesAJwt, { action: 'lock_period', periodKey: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSalesLock.status, 403);
  assert.equal((await rSalesLock.json()).error, 'COMMISSION_LOCK_FORBIDDEN');

  // v6.11.0: lock_period on Live MUST be blocked 409 COMMISSION_2027_LIVE_LOCKED until commission2027LiveEnabled === true
  const rLiveLocked = await commMod.onRequestPost({
    request: makeReq(accJwt, { action: 'lock_period', periodKey: '2027-01', note: 'Chưa mở cờ Live' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rLiveLocked.status, 409);
  assert.equal((await rLiveLocked.json()).error, 'COMMISSION_2027_LIVE_LOCKED');

  // Enable commission2027LiveEnabled to verify immutable closure & zero auto PC creation once Founder signs off EXT-04
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'live',
    dataEnv: 'live',
    financeLiveConfig: { commission2027LiveEnabled: true }
  });

  // 1) General Accountant locks period 2027-01 -> saved in ops_commission_closures, ZERO PC payment vouchers created!
  const vouchersBefore = plat.listPrefix('ops_vouchers_cash/').length;
  const rLock = await commMod.onRequestPost({
    request: makeReq(accJwt, { action: 'lock_period', periodKey: '2027-01', note: 'Chốt kỳ tháng 01/2027' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rLock.status, 200);
  const jLock = await rLock.json();
  assert.equal(jLock.ok, true);
  assert.equal(jLock.periodStatus, 'LOCKED');
  assert.equal(jLock.autoCreatedPaymentVouchers, false);
  assert.equal(jLock.paymentVouchersCreated, 0);
  assert.equal(plat.listPrefix('ops_vouchers_cash/').length, vouchersBefore, 'Locking commission period MUST NEVER auto-create PC payment vouchers');

  const savedClosure = plat.getDoc('ops_commission_closures/live__2027-01');
  assert.ok(savedClosure);
  assert.equal(savedClosure.periodStatus, 'LOCKED');
  assert.equal(savedClosure.immutable, true);
  assert.equal(savedClosure.staffSnapshots[0].lockedCommission, 10000000);

  // 2) Re-locking same period MUST fail 409 PERIOD_ALREADY_LOCKED without mutating snapshot!
  const rRelock = await commMod.onRequestPost({
    request: makeReq(accJwt, { action: 'lock_period', periodKey: '2027-01', note: 'Thử ghi đè' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rRelock.status, 409);
  assert.equal((await rRelock.json()).error, 'PERIOD_ALREADY_LOCKED');

  // 3) Simulate post-lock cancellation on TIMESBK_L1 -> monthly_board STILL shows immutable locked 10,000,000 AND detects variance!
  const cancelledOrder = plat.getDoc('ops_orders/TIMESBK_L1');
  cancelledOrder.status = 'cancelled';
  plat.setDoc('ops_orders/TIMESBK_L1', cancelledOrder);

  const rAfterCancel = await commMod.onRequestPost({
    request: makeReq(accJwt, { action: 'monthly_board', ym: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  const jAfterCancel = await rAfterCancel.json();
  assert.equal(jAfterCancel.periodStatus, 'LOCKED');
  assert.equal(jAfterCancel.rows[0].fullTierCommission, 10000000, 'Locked period snapshot MUST remain 100% immutable (never retroactively overwritten)');
  assert.equal(jAfterCancel.rows[0].statusLabel, 'Đã chốt');
  assert.equal(jAfterCancel.detectedVariances.length, 1);
  assert.equal(jAfterCancel.detectedVariances[0].deltaVnd, -10000000);
  assert.equal(jAfterCancel.detectedVariances[0].status, 'PENDING_APPROVAL');
  assert.equal(jAfterCancel.detectedVariances[0].autoDeducted, false);
  assert.equal(jAfterCancel.detectedVariances[0].autoPaid, false);

  // 4) Record locked-period adjustment via create_adjustment -> PENDING_APPROVAL, autoDeducted=false, autoPaid=false, closure untouched
  const rAdj = await commMod.onRequestPost({
    request: makeReq(accJwt, {
      action: 'create_adjustment',
      periodKey: '2027-01',
      staffId: 'NV010',
      orderCode: 'TIMESBK_L1',
      reason: 'Hủy đơn sau khi kỳ 2027-01 đã chốt'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rAdj.status, 200);
  const jAdj = await rAdj.json();
  assert.equal(jAdj.adjustment.status, 'PENDING_APPROVAL');
  assert.equal(jAdj.adjustment.deltaVnd, -10000000);
  assert.equal(jAdj.adjustment.autoDeducted, false);
  assert.equal(jAdj.adjustment.autoPaid, false);
  assert.equal(jAdj.adjustment.lockedPeriodUntouched, true);
  assert.deepEqual(plat.getDoc('ops_commission_closures/live__2027-01').staffSnapshots[0].lockedCommission, 10000000);

  // 5) list_adjustments returns the pending adjustment; Manager & Sales CANNOT review it (403); Founder CAN approve!
  const rListAdj = await commMod.onRequestPost({
    request: makeReq(founderJwt, { action: 'list_adjustments', periodKey: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rListAdj.status, 200);
  const jListAdj = await rListAdj.json();
  assert.equal(jListAdj.pendingCount, 1);
  const adjDocId = jListAdj.adjustments[0].adjustmentDocId;

  for (const deniedJwt of [salesAJwt, mgrJwt]) {
    const rRevDeny = await commMod.onRequestPost({
      request: makeReq(deniedJwt, { action: 'review_adjustment', adjustmentDocId: adjDocId, decision: 'approve' }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(rRevDeny.status, 403);
    assert.equal((await rRevDeny.json()).error, 'COMMISSION_ADJUSTMENT_REVIEW_FORBIDDEN');
  }

  const rRevOk = await commMod.onRequestPost({
    request: makeReq(founderJwt, { action: 'review_adjustment', adjustmentDocId: adjDocId, decision: 'approve', note: 'Đồng ý chuyển trừ kỳ sau' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rRevOk.status, 200);
  const jRevOk = await rRevOk.json();
  assert.equal(jRevOk.adjustment.status, 'APPROVED');
  assert.equal(jRevOk.adjustment.autoDeducted, false);
  assert.equal(jRevOk.adjustment.autoPaid, false);
  assert.equal(jRevOk.adjustment.lockedPeriodUntouched, true);
  assert.equal(plat.listPrefix('ops_vouchers_cash/').length, vouchersBefore, 'Approving adjustment MUST NEVER auto-create PC vouchers');
  assert.equal(plat.getDoc('ops_commission_closures/live__2027-01').staffSnapshots[0].lockedCommission, 10000000, 'Locked closure remains 100% immutable after adjustment approval');
});

test('v6.9.5 [TC05] UI DOM 3 Screens: Screen 1 (Bảng hoa hồng tháng 1 row/NV + adjustments), Screen 2 (Cách tính hoa hồng + preview/save), Screen 3 (Hoa hồng của tôi private Sales)', async () => {
  const { renderOpsCommissionView } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');

  const monthlyFixture = {
    ok: true,
    scope: 'company',
    ym: '2027-01',
    periodKey: '2027-01',
    periodStatus: 'OPEN',
    canLockPeriod: true,
    canReviewAdjustments: true,
    canEditPolicies: true,
    projectedCommission: 18600000,
    eligibleCommission: 14300000,
    yearEndRetention: 715000,
    estimatedPayout: 13585000,
    summary: {
      projectedCommission: 18600000,
      eligibleCommission: 14300000,
      yearEndRetention: 715000,
      estimatedPayout: 13585000,
      missingNetOrdersCount: 1,
      staffCount: 3
    },
    rows: [
      {
        staffId: 'NV010', staffName: 'Sales A', salesEmail: 'sales.a@timestravel.vn', branchCode: 'VPHN', branchLabel: 'Hà Nội',
        policySourceLabel: 'Quy chế riêng', eligibleProfitVnd: 40000000, kpiPct: 105, appliedRatePct: 25,
        fullTierCommission: 10000000, bonusPenaltyNetVnd: 500000, retentionAmount: 525000, netPayout: 9975000,
        statusCode: 'READY_TO_LOCK', statusLabel: 'Chờ chốt',
        orders: [{ orderCode: 'TIMESBK00127', guestRepName: 'Khach 1', baseProfit: 40000000, missingNet: false, eligibilityStatus: 'eligible', eligibilityLabel: 'Đủ tiền · chờ chốt', estimatedCommissionVnd: 10000000 }]
      },
      {
        staffId: 'NV011', staffName: 'Sales B', salesEmail: 'sales.b@timestravel.vn', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng',
        policySourceLabel: 'Quy chế riêng', eligibleProfitVnd: 19000000, kpiPct: 100, appliedRatePct: 20,
        fullTierCommission: 3800000, bonusPenaltyNetVnd: 0, retentionAmount: 190000, netPayout: 3610000,
        statusCode: 'READY_TO_LOCK', statusLabel: 'Chờ chốt',
        orders: [{ orderCode: 'TIMESBK00227', guestRepName: 'Khach 2', baseProfit: 19000000, missingNet: false, eligibilityStatus: 'eligible', eligibilityLabel: 'Đủ tiền · chờ chốt', estimatedCommissionVnd: 3800000 }]
      },
      {
        staffId: 'NV012', staffName: 'Sales C', salesEmail: 'sales.c@timestravel.vn', branchCode: 'VPPT', branchLabel: 'Phú Thọ',
        policySourceLabel: 'Chưa khai báo', eligibleProfitVnd: null, kpiPct: 85, appliedRatePct: null,
        fullTierCommission: null, bonusPenaltyNetVnd: null, retentionAmount: null, netPayout: null,
        statusCode: 'MISSING_NET', statusLabel: 'Thiếu NET',
        orders: [{ orderCode: 'TIMESBK00327', guestRepName: 'Khach 3', baseProfit: null, missingNet: true, eligibilityStatus: 'missing_net', eligibilityLabel: 'Thiếu NET', estimatedCommissionVnd: null }]
      }
    ],
    staffDirectory: [
      { staffId: 'NV010', staffName: 'Sales A', branchCode: 'VPHN', branchLabel: 'Hà Nội', policyScope: 'personal', policySourceLabel: 'Quy chế riêng' },
      { staffId: 'NV011', staffName: 'Sales B', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng', policyScope: 'personal', policySourceLabel: 'Quy chế riêng' },
      { staffId: 'NV012', staffName: 'Sales C', branchCode: 'VPPT', branchLabel: 'Phú Thọ', policyScope: 'none', policySourceLabel: 'Chưa khai báo' }
    ],
    adjustments: [
      { adjustmentId: 'adj_01', adjustmentDocId: 'live__adj_01', periodKey: '2026-12', staffId: 'NV010', staffName: 'Sales A', orderCode: 'TIMESBK9901', lockedCommission: 5000000, recomputedCommission: 3500000, deltaVnd: -1500000, status: 'PENDING_APPROVAL', statusLabel: 'Chờ Kế toán / Founder duyệt', reason: 'Hủy sau chốt kỳ' }
    ],
    detectedVariances: [],
    warningBanner: '1 đơn thiếu NET: chưa tính tiền. Duyệt đơn ≠ chốt hoa hồng ≠ đã chi. Không tự phát sinh phiếu chi.'
  };

  // --- SCREEN 1 & SCREEN 2 (Founder / General Accountant) ---
  const envAdmin = makeDomEnv(1280);
  const clientCalls = [];
  const cleanupAdmin = await renderOpsCommissionView(envAdmin.host, {
    doc: envAdmin.doc,
    rootEl: envAdmin.root,
    actor: { email: 'founder@timestravel.vn', isFounderViewer: true, canViewAllBranches: true },
    client: {
      getCommissionBoard: async () => ({ ok: true, ruleConfigured: true, orders: [] }),
      getMonthlyCommissionBoard: async (f) => { clientCalls.push({ action: 'monthly_board', f }); return monthlyFixture; },
      getCommissionPolicies: async () => ({
        ok: true,
        policies: [{ policyId: 'live__NV010__v001', staffId: 'NV010', staffName: 'Sales A', effectiveFrom: '2027-01-01', version: 1, retentionPct: 5, profitTiers: [{ label: 'Khách cá nhân', customerSource: 'self_found', minProfitVnd: 0, maxProfitVnd: null, ratePct: 25 }] }]
      }),
      previewCommissionPolicy: async (p) => {
        clientCalls.push({ action: 'preview_policy', p });
        return { ok: true, dryRun: true, persisted: false, preview: { ok: true, appliedRatePct: 25, fullTierCommission: 10000000, retentionAmount: 500000, netPayout: 9500000 } };
      },
      saveCommissionPolicy: async (p) => { clientCalls.push({ action: 'save_policy', p }); return { ok: true }; },
      lockCommissionPeriod: async (p) => { clientCalls.push({ action: 'lock_period', p }); return { ok: true, periodStatus: 'LOCKED' }; },
      reviewCommissionAdjustment: async (p) => { clientCalls.push({ action: 'review_adjustment', p }); return { ok: true }; }
    },
    onToast: () => {}
  }, { ym: '2027-01', screen: 'commission' });
  await settle(60);

  // Verify Screen 1 ("Hoa hồng" / Bảng hoa hồng tháng)
  assert.ok(envAdmin.host.querySelector('[data-comm-screen="monthly_board"]'));
  assert.ok(envAdmin.host.querySelector('[data-kpi-card="projectedCommission"]').textContent.includes('18.600.000đ'));
  assert.ok(envAdmin.host.querySelector('[data-kpi-card="eligibleCommission"]').textContent.includes('14.300.000đ'));
  assert.ok(envAdmin.host.querySelector('[data-kpi-card="yearEndRetention"]').textContent.includes('715.000đ'));
  assert.ok(envAdmin.host.querySelector('[data-kpi-card="estimatedPayout"]').textContent.includes('13.585.000đ'));
  assert.equal(envAdmin.host.querySelectorAll('[data-comm-main-tab]').length, 3, 'Founder has 3 main tabs: KPI | Hoa hồng | Thiết lập');
  assert.equal(envAdmin.host.querySelectorAll('[data-monthly-staff-table="true"] tbody tr[data-staff-row-id]').length, 3, '1 row per staff');
  assert.ok(envAdmin.host.querySelector('[data-monthly-total-row="true"]').textContent.includes('TỔNG'));
  assert.ok(envAdmin.host.querySelector('[data-step-separation-warning="true"]').textContent.includes('Duyệt đơn ≠ chốt hoa hồng ≠ đã chi. Không tự phát sinh phiếu chi.'));
  assert.equal(envAdmin.host.querySelectorAll('[data-monthly-mobile-cards="true"] .ops-comm-mobile-card').length, 3, 'Mobile cards rendered for all 3 staff');

  // Clicking staff row opens detail modal with order list & QR Tingee line
  envAdmin.host.querySelector('tr[data-staff-row-id="NV010"]').click();
  await settle(20);
  const staffModal = envAdmin.root.querySelector('[data-modal="staff-commission-detail"]');
  assert.ok(staffModal, 'Clicking staff row opens order breakdown modal');
  assert.ok(staffModal.textContent.includes('TIMESBK00127'));
  assert.ok(staffModal.querySelector('[data-comm-line="qr_tingee"]'));
  staffModal.querySelector('.ops-modal-close').click();

  // Verify [13.1] adjustments section & Approve button
  const adjSec = envAdmin.host.querySelector('[data-adjustments-section="true"]');
  assert.ok(adjSec);
  adjSec.querySelector('[data-action="approve-adjustment"]').click();
  await settle(50);
  assert.equal(clientCalls.some((c) => c.action === 'review_adjustment' && c.p.decision === 'approve'), true);

  // Verify "Kiểm tra & chốt kỳ" confirmation modal triggers lockCommissionPeriod
  envAdmin.host.querySelector('[data-action="lock-commission-period"]').click();
  await settle(20);
  const lockModal = envAdmin.root.querySelector('[data-modal="lock-commission-period"]');
  assert.ok(lockModal, 'Lock period confirmation modal opens');
  assert.ok(lockModal.textContent.includes('KHÔNG tự phát sinh phiếu chi'));
  lockModal.querySelector('[data-action="confirm-lock-period"]').click();
  await settle(50);
  assert.equal(clientCalls.some((c) => c.action === 'lock_period' && c.p.periodKey === '2027-01'), true);

  // Switch to Tab "Thiết lập" -> sub-pill "Quy chế hoa hồng"
  envAdmin.host.querySelector('[data-comm-main-tab="setup"]').click();
  await settle(60);
  envAdmin.host.querySelector('[data-setup-subpill="policy"]').click();
  await settle(60);
  assert.ok(envAdmin.host.querySelector('[data-comm-screen="policy_config"]'));
  assert.ok(envAdmin.host.querySelector('[data-policy-staff-sidebar="true"]').textContent.includes('Quy chế chung'));
  assert.ok(envAdmin.host.querySelector('[data-policy-staff-sidebar="true"]').textContent.includes('Sales C'));

  // Select NV010, click "Xem thử kết quả" -> updates preview output; click "Lưu phiên bản mới" -> saves policy
  envAdmin.host.querySelector('[data-policy-staff="NV010"]').click();
  await settle(20);
  assert.ok(envAdmin.host.querySelector('[data-policy-effective-badge="true"]').textContent.includes('01/01/2027'));
  envAdmin.host.querySelector('[data-action="preview-commission-policy"]').click();
  await settle(50);
  assert.equal(clientCalls.some((c) => c.action === 'preview_policy'), true);
  assert.ok(envAdmin.host.querySelector('[data-policy-preview-output="true"]').textContent.includes('10.000.000đ'));

  envAdmin.host.querySelector('[data-action="save-commission-policy"]').click();
  await settle(50);
  assert.equal(clientCalls.some((c) => c.action === 'save_policy' && c.p.staffId === 'NV010'), true);

  cleanupAdmin();
  await envAdmin.win.happyDOM.close();

  // --- SCREEN 3 (Sales Private View — 2 tabs KPI | Hoa hồng, ZERO "của tôi", M03-07/08) ---
  const envSales = makeDomEnv(390);
  const cleanupSales = await renderOpsCommissionView(envSales.host, {
    doc: envSales.doc,
    rootEl: envSales.root,
    actor: { email: 'sales.a@timestravel.vn', staffId: 'NV010', staffRole: 'sales', isSales: true },
    client: {
      getCommissionBoard: async () => ({ ok: true, orders: [] }),
      getMonthlyCommissionBoard: async () => ({
        ok: true,
        scope: 'self',
        ym: '2027-01',
        summary: { projectedCommission: 12400000, eligibleCommission: 10500000, lockedCommission: 0, paidCommission: 0, yearEndRetention: 525000, estimatedPayout: 9975000 },
        rows: [{
          staffId: 'NV010', staffName: 'Sales A', salesEmail: 'sales.a@timestravel.vn', kpiPct: 105,
          kpiTargetVnd: 40000000, eligibleProfitVnd: 42000000, projectedProfitVnd: 45000000,
          projectedCommission: 12400000, eligibleCommission: 10500000, fullTierCommission: 10500000, lockedCommission: 0, paidCommission: 0,
          retentionAmount: 525000, qrTingeeRewardVnd: 200000, netPayout: 10175000, statusCode: 'READY_TO_LOCK', statusLabel: 'Chờ chốt',
          orders: [
            { orderCode: 'TIMESBK00127', eligibilityStatus: 'eligible', eligibilityLabel: 'Đủ tiền · chờ chốt', missingNet: false, estimatedCommissionVnd: 1200000 },
            { orderCode: 'TIMESBK00227', eligibilityStatus: 'pending_collection', eligibilityLabel: 'Chưa đủ thu', missingNet: false, estimatedCommissionVnd: null },
            { orderCode: 'TIMESBK00327', eligibilityStatus: 'missing_net', eligibilityLabel: 'Thiếu NET', missingNet: true, estimatedCommissionVnd: null }
          ]
        }]
      }),
      getCommissionPolicies: async () => ({ ok: true, policies: [] })
    },
    onToast: () => {}
  }, { ym: '2027-01', screen: 'commission' });
  await settle(60);

  assert.ok(envSales.host.querySelector('[data-comm-screen="personal_commission"]'), 'Sales renders personal commission screen');
  const salesTabs = Array.from(envSales.host.querySelectorAll('[data-comm-main-tab]')).map((b) => b.textContent.trim());
  assert.deepEqual(salesTabs, ['KPI', 'Hoa hồng'], 'Sales has strictly 2 tabs KPI | Hoa hồng');
  assert.equal(envSales.host.textContent.toLowerCase().includes('của tôi'), false, 'Sales UI MUST NEVER contain "của tôi"');
  assert.equal(envSales.host.querySelector('[data-action="lock-commission-period"]'), null, 'Sales MUST NOT see lock period button');
  assert.ok(envSales.host.querySelector('[data-personal-comm-hero="true"]').textContent.includes('10.175.000đ'));
  assert.ok(envSales.host.querySelector('[data-comm-line="qr_tingee"]').textContent.includes('Thưởng điểm QR Tingee'));

  // Expand Chi tiết hoa hồng từng đơn -> all 3 orders rendered & filterable
  envSales.host.querySelector('[data-personal-nav="order_breakdown"]').click();
  await settle(20);
  assert.equal(envSales.host.querySelectorAll('[data-my-order-code]').length, 3, 'All 3 own orders rendered');

  envSales.host.querySelector('[data-my-orders-filter="eligible"]').click();
  await settle(20);
  assert.equal(envSales.host.querySelectorAll('[data-my-order-code]').length, 1);
  assert.ok(envSales.host.querySelector('[data-my-order-code="TIMESBK00127"]'));

  envSales.host.querySelector('[data-my-orders-filter="pending"]').click();
  await settle(20);
  assert.equal(envSales.host.querySelectorAll('[data-my-order-code]').length, 2);

  // Clicking "Căn cứ tính theo quy chế" opens personal policy modal
  envSales.host.querySelector('[data-personal-nav="policy_basis"]').click();
  await settle(40);
  const myPolModal = envSales.root.querySelector('[data-modal="personal-commission-policy"]');
  assert.ok(myPolModal, 'Sales policy detail modal opens');
  assert.ok(myPolModal.textContent.includes('Căn cứ tính theo quy chế'));
  myPolModal.querySelector('.ops-modal-close').click();

  cleanupSales();
  await envSales.win.happyDOM.close();
});

test('v6.9.5 [TC06] Hygiene Guard: Zero Unicode Emoji & Zero External CDN across all 3 owned files', () => {
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'functions/api/ops-commissions.js',
    'src/views/ops/OpsCommissionView.js',
    'tests/v695_commissions_monthly_tiered.test.cjs'
  ]) {
    const txt = readRepo(rel);
    assert.equal(strictEmojiRe.test(txt), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(txt), false, `Zero-CDN violation in ${rel}`);
  }
});
