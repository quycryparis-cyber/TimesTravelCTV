'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

const ALLOWED_EXISTING_COLLECTIONS = new Set([
  'ops_vouchers_cash',
  'ops_orders',
  'ops_order_items',
  'ops_order_index',
  'ops_suppliers',
  'ops_bank_transactions',
  'ops_fund_ledgers',
  'ops_system_config',
  'ops_audit_logs',
  'ops_counters',
  'ops_idempotency',
  'ops_operating_closures',
  'portal_admins'
]);

function makeRsa(kid = 'kid-v6843-w3-pay') {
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

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const writtenCollections = new Set();
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);
  const listCol = (col) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(`${col}/`)) out.push({ id: k.slice(col.length + 1), data: structuredClone(v) });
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
      updateTime: '2027-03-10T03:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6843-w3-token', expires_in: 3600 }), { status: 200 });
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
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      const out = (body.documents || []).map((full) => {
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      const prefix = 'projects/timestravelctv/databases/(default)/documents/';
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          const col = rel.split('/')[0];
          writtenCollections.add(col);
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const merged = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) merged[fp] = parsed[fp];
            docs.set(rel, merged);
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

    const docPrefix = 'https://firestore.googleapis.com/v1/projects/timestravelctv/databases/(default)/documents/';
    if (url.startsWith(docPrefix)) {
      const rest = url.slice(docPrefix.length);
      const [pathPart] = rest.split('?');
      const segs = pathPart.split('/').map((s) => decodeURIComponent(s));
      if (segs.length === 1 && method === 'GET') {
        const col = segs[0];
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`)) list.push(toPayload(k, v));
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (segs.length === 2 && method === 'GET') {
        const rel = `${segs[0]}/${segs[1]}`;
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNMOCKED:${method}:${url}` }), { status: 404 });
  }

  return { docs, writtenCollections, setDoc, getDoc, listCol, fetcher };
}

function makeEnv(pem) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };
}

function makeReq(token, body, extraHeaders = {}) {
  return new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
}

async function seedActors(edgeAuth, plat, pem, kid) {
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  plat.setDoc('portal_admins/nv005@timestravel.vn', {
    email: 'nv005@timestravel.vn',
    name: 'Kế toán Tổng hợp NV005',
    staffId: 'NV005',
    staffRole: 'ops_accountant',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true, ops_finance: true }
  });
  plat.setDoc('portal_admins/nv006@timestravel.vn', {
    email: 'nv006@timestravel.vn',
    name: 'Kế toán Thuế NV006',
    staffId: 'NV006',
    staffRole: 'accountant_tax',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true, col_BK: true, ops_vat_only: true }
  });
  plat.setDoc('portal_admins/nv007@timestravel.vn', {
    email: 'nv007@timestravel.vn',
    name: 'Kế toán Thanh toán NV007',
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true, col_BL: true, ops_payment_only: true }
  });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder Mai Khánh Linh',
    staffRole: 'founder',
    branch: 'Hà Nội',
    active: true,
    permissions: { ops_access: true }
  });
  plat.setDoc('portal_admins/sales@timestravel.vn', {
    email: 'sales@timestravel.vn',
    name: 'Sales A',
    staffRole: 'sales',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true }
  });

  return {
    nv005Jwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv005', email: 'nv005@timestravel.vn' }),
    nv006Jwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv006', email: 'nv006@timestravel.vn' }),
    nv007Jwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_nv007', email: 'nv007@timestravel.vn' }),
    founderJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_founder', email: 'founder@timestravel.vn' }),
    superAdminJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_sa', email: 'book.timestravel@gmail.com', isSuperAdmin: true }),
    salesJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u_sales', email: 'sales@timestravel.vn' })
  };
}

function assertNoForbiddenKeysDeep(obj, forbiddenKeys) {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    for (const el of obj) assertNoForbiddenKeysDeep(el, forbiddenKeys);
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    assert.equal(forbiddenKeys.has(k), false, `Forbidden field leaked into NV007 response: ${k}`);
    if (v && typeof v === 'object') assertNoForbiddenKeysDeep(v, forbiddenKeys);
  }
}

test('v6.8.43 [TC01] 3-role RBAC: NV006 hard-blocked 403; NV007 stripped of profit/commission/NET/KPI while retaining receivable/payable/offset', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { nv006Jwt, nv007Jwt, superAdminJwt } = await seedActors(edgeAuth, plat, pem, kid);

  plat.setDoc('ops_orders/TIMESBK000501', {
    orderCode: 'TIMESBK000501',
    dataEnv: 'pilot',
    status: 'confirmed',
    guestRepName: 'Khách Đoàn ABC',
    supplierCode: 'SUP_KS01',
    supplierName: 'KS Biển Xanh',
    paymentDueDate: '2027-03-10',
    totalReceivable: 15000000,
    actualReceived: 15000000,
    totalPayable: 12000000,
    totalNet: 12000000,
    actualPaid: 4000000,
    creditOffsetVnd: 1000000,
    orderProfit: 3000000,
    profitVnd: 3000000,
    commission: 450000,
    salesCommissionAmount: 450000,
    kpiRank: 1,
    items: [{ itemId: 'it_1', unitNet: 12000000 }]
  });

  // 1) NV006 Tax Accountant is HARD-BLOCKED 403 ACCOUNTING_SUBROLE_FORBIDDEN on all payment/advance/PT-PC/director/reserve actions
  for (const action of [
    'list_payment_hub',
    'create_payment_request',
    'mark_payment_transferred',
    'create_advance_request',
    'approve_advance_request',
    'settle_advance_request',
    'create',
    'approve_pending_receipt',
    'list_director_debt',
    'list_reserve_funds'
  ]) {
    const res = await vouchersMod.onRequestPost({
      request: makeReq(nv006Jwt, { action }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 403, `NV006 must be blocked 403 for ${action}`);
    const body = await res.json();
    assert.equal(body.error, 'ACCOUNTING_SUBROLE_FORBIDDEN', `NV006 error code for ${action}`);
  }

  // 2) NV007 Payment Accountant CAN read list_payment_hub, and ALL restricted fields are stripped!
  const nowMs = Date.parse('2027-03-10T03:00:00Z');
  const hubRes = await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, { action: 'list_payment_hub', nowMs }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(hubRes.status, 200);
  const hubBody = await hubRes.json();
  assert.equal(hubBody.ok, true);
  assert.equal(hubBody.codBuckets.today.length, 1);

  const codRow = hubBody.codBuckets.today[0];
  assert.equal(codRow.totalReceivable, 15000000);
  assert.equal(codRow.actualReceived, 15000000);
  assert.equal(codRow.totalPayable, 12000000);
  assert.equal(codRow.actualPaid, 4000000);
  assert.equal(codRow.creditOffsetVnd, 1000000);
  assert.equal(codRow.remainingPayable, 7000000);

  const forbiddenForNv007 = new Set([
    'orderProfit', 'profitVnd', 'profit', 'grossProfit', 'accountingGrossProfit',
    'commission', 'commissionAmount', 'salesCommissionAmount', 'totalNet', 'unitNet', 'kpiRank'
  ]);
  assertNoForbiddenKeysDeep(hubBody, forbiddenForNv007);

  // 3) NV007 is blocked 403 ACCOUNTING_SUBROLE_FORBIDDEN from approve_advance_request, director_debt, reserve_funds
  for (const action of ['approve_advance_request', 'list_director_debt', 'list_reserve_funds']) {
    const res = await vouchersMod.onRequestPost({
      request: makeReq(nv007Jwt, { action, advanceId: 'ADV00001' }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 403, `NV007 must be blocked 403 for ${action}`);
    assert.equal((await res.json()).error, 'ACCOUNTING_SUBROLE_FORBIDDEN');
  }

  // 4) Read-only Pilot Persona accountant_payment can read list_payment_hub (stripped) but is blocked 403 from mutations
  const roHub = await vouchersMod.onRequestPost({
    request: makeReq(superAdminJwt, { action: 'list_payment_hub', nowMs }, { 'X-TT-Pilot-Persona': 'accountant_payment' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(roHub.status, 200);
  assertNoForbiddenKeysDeep(await roHub.json(), forbiddenForNv007);

  const roMut = await vouchersMod.onRequestPost({
    request: makeReq(
      superAdminJwt,
      { action: 'create_payment_request', orderCode: 'TIMESBK000501', amountVnd: 1000000 },
      { 'X-TT-Pilot-Persona': 'accountant_payment' }
    ),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(roMut.status, 403);
});

test('v6.8.43 [TC02] COD real-date buckets: future-month bookings land in future (NEVER overdue/today) + search & sourceFilter', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { nv007Jwt } = await seedActors(edgeAuth, plat, pem, kid);

  // Fixed VN today = 2027-03-10
  const nowMs = Date.parse('2027-03-10T03:00:00Z');
  const seedOrder = (code, dueDate, supName) => {
    plat.setDoc(`ops_orders/${code}`, {
      orderCode: code,
      dataEnv: 'pilot',
      status: 'confirmed',
      supplierName: supName,
      paymentDueDate: dueDate,
      totalReceivable: 10000000,
      actualReceived: 10000000,
      totalPayable: 8000000,
      actualPaid: 0
    });
  };

  seedOrder('TIMESBK_OVER', '2027-03-07', 'KS Quá Hạn');
  seedOrder('TIMESBK_TODAY', '2027-03-10', 'KS Hôm Nay');
  seedOrder('TIMESBK_7D', '2027-03-15', 'KS Trong 7 Ngày');
  seedOrder('TIMESBK_NEXT_MONTH', '2027-04-20', 'KS Tháng Sau');

  const res = await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, { action: 'list_payment_hub', nowMs }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const data = await res.json();

  assert.deepEqual(data.codBuckets.overdue.map((x) => x.orderCode), ['TIMESBK_OVER']);
  assert.deepEqual(data.codBuckets.today.map((x) => x.orderCode), ['TIMESBK_TODAY']);
  assert.deepEqual(data.codBuckets.next_7_days.map((x) => x.orderCode), ['TIMESBK_7D']);
  assert.deepEqual(data.codBuckets.future.map((x) => x.orderCode), ['TIMESBK_NEXT_MONTH']);
  assert.equal(data.codBuckets.future[0].isDueOrOverdue, false, 'Future-month booking must NEVER be tagged due/overdue');
  assert.equal(data.codSummary.futureCount, 1);

  // Single search `q` filters cleanly
  const searchRes = await (await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, { action: 'list_payment_hub', nowMs, q: 'Tháng Sau' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(searchRes.codBuckets.overdue.length, 0);
  assert.equal(searchRes.codBuckets.future.length, 1);
  assert.equal(searchRes.codBuckets.future[0].orderCode, 'TIMESBK_NEXT_MONTH');
});

test('v6.8.43 [TC03] Đủ thu mới chi: 409 INSUFFICIENT_CUSTOMER_RECEIPT blocked until approved Advance or Credit Offset covers disbursement', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { nv005Jwt, nv007Jwt } = await seedActors(edgeAuth, plat, pem, kid);

  plat.setDoc('ops_orders/TIMESBK_GATE01', {
    orderCode: 'TIMESBK_GATE01',
    dataEnv: 'pilot',
    status: 'confirmed',
    totalReceivable: 10000000,
    actualReceived: 2000000,
    totalPayable: 8000000,
    actualPaid: 0
  });

  // 1) Unpaid customer receipt -> 409 INSUFFICIENT_CUSTOMER_RECEIPT
  const blockedRes = await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'create_payment_request',
      orderCode: 'TIMESBK_GATE01',
      supplierCode: 'SUP_A',
      amountVnd: 8000000,
      sourceGroup: 'COMPANY_ACCOUNT'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(blockedRes.status, 409);
  const blockedBody = await blockedRes.json();
  assert.equal(blockedBody.error, 'INSUFFICIENT_CUSTOMER_RECEIPT');
  assert.equal(blockedBody.shortfallVnd, 6000000);

  // 2) NV007 creates booking_advance for 6,000,000 (still pending_approval -> STILL blocked!)
  const advCreateRes = await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'create_advance_request',
      advanceType: 'booking_advance',
      orderCode: 'TIMESBK_GATE01',
      amountVnd: 6000000,
      dueDate: '2027-03-20',
      reason: 'Ứng giữ phòng khách doanh nghiệp đã ký HĐ'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(advCreateRes.status, 200);
  const advId = (await advCreateRes.json()).advanceId;

  const stillBlocked = await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'create_payment_request',
      orderCode: 'TIMESBK_GATE01',
      supplierCode: 'SUP_A',
      amountVnd: 8000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(stillBlocked.status, 409);

  // 3) NV005 General Accountant approves the advance -> now create_payment_request SUCCEEDS!
  const apprRes = await vouchersMod.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'approve_advance_request',
      advanceId: advId,
      decision: 'approve',
      approvalNote: 'Đồng ý bảo lãnh ứng booking'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(apprRes.status, 200);

  const okRes = await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'create_payment_request',
      orderCode: 'TIMESBK_GATE01',
      supplierCode: 'SUP_A',
      amountVnd: 8000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.paymentRequest.fundedBy, 'approved_advance');
  assert.equal(okBody.paymentRequest.approvedAdvanceVnd, 6000000);

  // 4) Credit offset covers shortfall cleanly
  plat.setDoc('ops_orders/TIMESBK_OFFSET01', {
    orderCode: 'TIMESBK_OFFSET01',
    dataEnv: 'pilot',
    status: 'confirmed',
    totalReceivable: 5300000,
    actualReceived: 4300000,
    totalPayable: 5300000,
    actualPaid: 0
  });
  const offsetRes = await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'create_payment_request',
      orderCode: 'TIMESBK_OFFSET01',
      supplierCode: 'SUP_B',
      amountVnd: 5300000,
      creditOffsetVnd: 1000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(offsetRes.status, 200);
  assert.equal((await offsetRes.json()).paymentRequest.netBankPayNeeded, 4300000);
});

test('v6.8.43 [TC04] M15B #1 duplicate payment 409 vs partial payments & multi-order UNC + M15B #2 beneficiary bank change lock & audit trail', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { nv007Jwt } = await seedActors(edgeAuth, plat, pem, kid);

  plat.setDoc('ops_suppliers/SUP_KS01', {
    supplierCode: 'SUP_KS01',
    name: 'Khách sạn Biển Xanh',
    bankAccountNumber: '190011223344',
    bankName: 'Techcombank',
    bankAccountHolder: 'CONG TY KS BIEN XANH'
  });
  plat.setDoc('ops_orders/TIMESBK_M01', {
    orderCode: 'TIMESBK_M01',
    dataEnv: 'pilot',
    status: 'confirmed',
    totalReceivable: 12000000,
    actualReceived: 12000000,
    totalPayable: 10000000,
    actualPaid: 0
  });
  plat.setDoc('ops_orders/TIMESBK_M02', {
    orderCode: 'TIMESBK_M02',
    dataEnv: 'pilot',
    status: 'confirmed',
    totalReceivable: 8000000,
    actualReceived: 8000000,
    totalPayable: 6000000,
    actualPaid: 0
  });

  // 1) First partial payment 4,000,000 succeeds
  const firstRes = await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'create_payment_request',
      orderCode: 'TIMESBK_M01',
      itemId: 'room_1',
      supplierCode: 'SUP_KS01',
      amountVnd: 4000000,
      beneficiaryBank: { bankAccountNumber: '190011223344', bankName: 'Techcombank', bankAccountHolder: 'CONG TY KS BIEN XANH' }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(firstRes.status, 200);

  // 2) Exact duplicate -> 409 DUPLICATE_PAYMENT_REQUEST
  const dupRes = await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'create_payment_request',
      orderCode: 'TIMESBK_M01',
      itemId: 'room_1',
      supplierCode: 'SUP_KS01',
      amountVnd: 4000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(dupRes.status, 409);
  assert.equal((await dupRes.json()).error, 'DUPLICATE_PAYMENT_REQUEST');

  // 3) Second partial payment with different amount (6,000,000) -> ALLOWED (no false duplicate block!)
  const partialRes = await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'create_payment_request',
      orderCode: 'TIMESBK_M01',
      itemId: 'room_2',
      supplierCode: 'SUP_KS01',
      amountVnd: 6000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(partialRes.status, 200);

  // 4) Multi-order UNC spanning TIMESBK_M01 + TIMESBK_M02 -> ALLOWED cleanly
  const multiRes = await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'create_payment_request',
      orderCodes: ['TIMESBK_M01', 'TIMESBK_M02'],
      supplierCode: 'SUP_KS01',
      amountVnd: 9000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(multiRes.status, 200);
  const multiBody = await multiRes.json();
  assert.deepEqual(multiBody.paymentRequest.orderCodes, ['TIMESBK_M01', 'TIMESBK_M02']);

  // 5) M15B #2 Beneficiary bank changed without 2-step verification -> 409 BENEFICIARY_BANK_CHANGED_VERIFY_REQUIRED
  const bankBlocked = await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'create_payment_request',
      orderCode: 'TIMESBK_M02',
      supplierCode: 'SUP_KS01',
      amountVnd: 5000000,
      beneficiaryBank: { bankAccountNumber: '999988887777', bankName: 'Techcombank', bankAccountHolder: 'CONG TY KS BIEN XANH' }
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(bankBlocked.status, 409);
  const bankBlockedBody = await bankBlocked.json();
  assert.equal(bankBlockedBody.error, 'BENEFICIARY_BANK_CHANGED_VERIFY_REQUIRED');
  assert.equal(bankBlockedBody.changes[0].field, 'bankAccountNumber');

  // 6) With bankChangeVerifiedByTwoStep: true + bankChangeAuditNote -> 200 OK + audit trail records old & new bank details!
  const bankVerified = await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'create_payment_request',
      orderCode: 'TIMESBK_M02',
      supplierCode: 'SUP_KS01',
      amountVnd: 5000000,
      beneficiaryBank: { bankAccountNumber: '999988887777', bankName: 'Techcombank', bankAccountHolder: 'CONG TY KS BIEN XANH' },
      bankChangeVerifiedByTwoStep: true,
      bankChangeAuditNote: 'Đã gọi điện hotline kế toán KS Biển Xanh và nhận công văn đổi STK'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(bankVerified.status, 200);
  const audits = plat.listCol('ops_audit_logs').map((x) => x.data);
  const bankAudit = audits.find((a) => a.action === 'payment_request_bank_change_verified');
  assert.ok(bankAudit, 'Audit log must record verified beneficiary bank change');
  const auditDetail = JSON.parse(bankAudit.detailJson || '{}');
  assert.equal(auditDetail.approvedBank.bankAccountNumber, '190011223344');
  assert.equal(auditDetail.incomingBank.bankAccountNumber, '999988887777');
  assert.ok(auditDetail.bankChangeAuditNote.includes('công văn đổi STK'));
});

test('v6.8.43 [TC05] 3-stage workflow + Advance lifecycle (0 double expense) + zero corruption of legacy list/computeThreeFinancialMetrics & zero new collections', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const finSchema = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { nv005Jwt, nv007Jwt, founderJwt } = await seedActors(edgeAuth, plat, pem, kid);

  plat.setDoc('ops_orders/TIMESBK_WF01', {
    orderCode: 'TIMESBK_WF01',
    dataEnv: 'pilot',
    status: 'confirmed',
    totalReceivable: 10000000,
    actualReceived: 10000000,
    totalPayable: 7000000,
    totalNet: 7000000,
    orderProfit: 3000000,
    netMissingCount: 0,
    actualPaid: 0
  });

  // 1) Create payment request -> sits in pendingTransfer
  const createPr = await (await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'create_payment_request',
      orderCode: 'TIMESBK_WF01',
      supplierCode: 'SUP_WF',
      amountVnd: 7000000,
      sourceGroup: 'COMPANY_ACCOUNT'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(createPr.ok, true);

  let hub = await (await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, { action: 'list_payment_hub' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(hub.pendingTransfer.length, 1);
  assert.equal(hub.transferredWaitingStatement.length, 0);
  assert.equal(hub.reconciledOnStatement.length, 0);

  // 2) Mark transferred -> moves to transferredWaitingStatement with uncRef, affectsCashflow: false
  const trRes = await (await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'mark_payment_transferred',
      requestId: createPr.requestId,
      uncRef: 'UNC-20270310-88',
      bankAccountKey: 'COMPANY_ACCOUNT',
      orderCodes: ['TIMESBK_WF01']
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(trRes.ok, true);
  assert.equal(trRes.affectsCashflow, false);
  assert.equal(trRes.paymentRequest.workflowStatus, 'transferred_waiting_statement');
  assert.equal(trRes.paymentRequest.uncRef, 'UNC-20270310-88');

  hub = await (await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, { action: 'list_payment_hub' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(hub.pendingTransfer.length, 0);
  assert.equal(hub.transferredWaitingStatement.length, 1);
  assert.equal(hub.reconciledOnStatement.length, 0);

  // 3) Matching reconciled bank transaction -> moves to reconciledOnStatement
  plat.setDoc('ops_bank_transactions/GD9001', {
    txId: 'GD9001',
    dataEnv: 'pilot',
    direction: 'OUT',
    amount: 7000000,
    uncRef: 'UNC-20270310-88',
    reconciled: true
  });
  hub = await (await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, { action: 'list_payment_hub' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(hub.transferredWaitingStatement.length, 0);
  assert.equal(hub.reconciledOnStatement.length, 1);
  assert.equal(hub.reconciledOnStatement[0].reconciledBankTxId, 'GD9001');

  // 4) Staff Advance lifecycle: create (NV005 outside-order) -> approve (Founder) -> overdue check -> settle (noDoubleExpense: true)
  const adv1 = await (await vouchersMod.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'create_advance_request',
      advanceType: 'staff_advance',
      staffId: 'NV012',
      staffName: 'Nguyễn Minh',
      amountVnd: 3500000,
      dueDate: '2027-03-05',
      reason: 'Tạm ứng đi khảo sát resort Phú Quốc'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(adv1.ok, true);

  const nowMs = Date.parse('2027-03-10T03:00:00Z');
  hub = await (await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, { action: 'list_payment_hub', nowMs }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(hub.advanceSummary.pendingApprovalCount, 1);
  assert.equal(hub.advanceSummary.activeAdvanceTotalVnd, 0);

  // Founder approves -> activeAdvanceTotalVnd = 3,500,000 & overdueAdvanceCount = 1 (due 2027-03-05 < 2027-03-10)
  const apprAdv = await vouchersMod.onRequestPost({
    request: makeReq(founderJwt, { action: 'approve_advance_request', advanceId: adv1.advanceId, decision: 'approve' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(apprAdv.status, 200);

  hub = await (await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, { action: 'list_payment_hub', nowMs }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(hub.advanceSummary.pendingApprovalCount, 0);
  assert.equal(hub.advanceSummary.activeAdvanceTotalVnd, 3500000);
  assert.equal(hub.advanceSummary.overdueAdvanceCount, 1);

  // Settle advance -> noDoubleExpense: true, settledTotalVnd = 3,500,000, 0 extra PC vouchers
  const voucherCountBeforeSettle = plat.listCol('ops_vouchers_cash').length;
  const settleRes = await (await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'settle_advance_request',
      advanceId: adv1.advanceId,
      settlementVoucherNo: 'PT000999',
      settledAmountVnd: 3500000,
      refundAmountVnd: 500000,
      settlementNote: 'Hoàn ứng kèm hóa đơn công tác'
    }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(settleRes.ok, true);
  assert.equal(settleRes.noDoubleExpense, true);
  assert.equal(settleRes.advanceRequest.status, 'settled');
  assert.equal(plat.listCol('ops_vouchers_cash').length, voucherCountBeforeSettle, 'Settlement must NOT create duplicate expense vouchers');

  hub = await (await vouchersMod.onRequestPost({
    request: makeReq(nv007Jwt, { action: 'list_payment_hub', nowMs }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(hub.advanceSummary.activeAdvanceTotalVnd, 0);
  assert.equal(hub.advanceSummary.settledTotalVnd, 3500000);

  // 5) Legacy action='list' & computeThreeFinancialMetrics are 100% uncorrupted by payment_request / advance_request docs
  const legacyList = await (await vouchersMod.onRequestPost({
    request: makeReq(nv005Jwt, { action: 'list' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(legacyList.vouchers.length, 0, 'payment_request & advance_request must NOT pollute legacy voucher list');

  const allOrders = plat.listCol('ops_orders').map((r) => r.data);
  const allVouchersRaw = plat.listCol('ops_vouchers_cash').map((r) => r.data);
  const mWithout = finSchema.computeThreeFinancialMetrics(allOrders, [], {});
  const mWith = finSchema.computeThreeFinancialMetrics(allOrders, allVouchersRaw, {});
  assert.deepEqual(mWith, mWithout, 'payment_request & advance_request must NEVER corrupt computeThreeFinancialMetrics');

  // 6) Verify ZERO new Firestore collections created
  for (const col of plat.writtenCollections) {
    assert.ok(ALLOWED_EXISTING_COLLECTIONS.has(col), `Unexpected Firestore collection written: ${col}`);
  }
});

test('v6.8.43 [TC06] UI Contract: OpsPaymentHubView compact toolbar, separate Yêu cầu chi / Ứng tiền / Cấn trừ NCC buttons, NV007 default tab & NV006 hidden', async () => {
  const payMod = await importEsm('src', 'views', 'ops', 'OpsPaymentHubView.js');
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });

  const mockHubPayload = {
    ok: true,
    pendingTransfer: [{ requestId: 'PAYREQ00001', orderCode: 'TIMESBK01', orderCodes: ['TIMESBK01'], supplierName: 'KS A', amountVnd: 5000000, creditOffsetVnd: 0, sourceGroup: 'COMPANY_ACCOUNT', workflowStatus: 'pending_transfer' }],
    transferredWaitingStatement: [{ requestId: 'PAYREQ00002', orderCode: 'TIMESBK02', orderCodes: ['TIMESBK02'], supplierName: 'KS B', amountVnd: 3000000, creditOffsetVnd: 0, sourceGroup: 'COMPANY_ACCOUNT', uncRef: 'UNC002', workflowStatus: 'transferred_waiting_statement' }],
    reconciledOnStatement: [{ requestId: 'PAYREQ00003', orderCode: 'TIMESBK03', orderCodes: ['TIMESBK03'], supplierName: 'KS C', amountVnd: 2000000, creditOffsetVnd: 0, sourceGroup: 'COMPANY_ACCOUNT', uncRef: 'UNC003', reconciledBankTxId: 'GD300', workflowStatus: 'reconciled_on_statement' }],
    codBuckets: {
      overdue: [{ orderCode: 'TIMESBK_OV', supplierName: 'KS Quá Hạn', dueDate: '2027-03-01', codLabel: 'Quá hạn 9 ngày', isDueOrOverdue: true, totalReceivable: 10000000, actualReceived: 10000000, totalPayable: 8000000, actualPaid: 0, creditOffsetVnd: 0, remainingPayable: 8000000, sufficientReceiptOk: true }],
      today: [],
      next_7_days: [],
      future: [{ orderCode: 'TIMESBK_FUT', supplierName: 'KS Tháng Sau', dueDate: '2027-04-20', codLabel: 'Tương lai (còn 41 ngày)', isDueOrOverdue: false, totalReceivable: 9000000, actualReceived: 0, totalPayable: 7000000, actualPaid: 0, creditOffsetVnd: 0, remainingPayable: 7000000, sufficientReceiptOk: false, sufficientReceiptShortfallVnd: 7000000 }]
    },
    codSummary: { overdueCount: 1, overdueTotalVnd: 8000000, todayCount: 0, todayTotalVnd: 0, next7DaysCount: 0, next7DaysTotalVnd: 0, futureCount: 1, futureTotalVnd: 7000000 },
    advanceSummary: { pendingApprovalCount: 1, activeAdvanceTotalVnd: 3000000, overdueAdvanceCount: 0, settledTotalVnd: 1500000 },
    advances: [
      { advanceId: 'ADV00001', advanceType: 'booking_advance', orderCode: 'TIMESBK_FUT', amountVnd: 4000000, dueDate: '2027-03-25', status: 'pending_approval' },
      { advanceId: 'ADV00002', advanceType: 'staff_advance', staffName: 'Nguyễn Minh', amountVnd: 3000000, dueDate: '2027-03-30', status: 'approved' }
    ]
  };

  let offsetCallbackCalled = 0;
  const mockClient = {
    listPaymentHub: async () => mockHubPayload,
    listInvoices: async () => ({ requests: [] }),
    listVouchers: async () => ({ vouchers: [] }),
    listOrders: async () => ({ orders: [] }),
    listBankTransactions: async () => ({ transactions: [] }),
    listFundLedgers: async () => ({ ledgers: [] }),
    listReconcileReviewQueue: async () => ({ items: [] })
  };

  // 1) Mount OpsFinanceHubView as NV007 Payment Accountant -> defaults straight to Thanh toán (OpsPaymentHubView)!
  const hostNv007 = win.document.createElement('div');
  win.document.body.appendChild(hostNv007);
  const cNv007 = await hubMod.mountOpsFinanceHubView(hostNv007, {
    doc: win.document,
    actor: { email: 'nv007@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', isPaymentAccountant: true, canExecutePayment: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: mockClient,
    onOpenSupplierCreditOffset: () => { offsetCallbackCalled += 1; }
  });

  assert.ok(hostNv007.querySelector('[data-ops-payment-hub="v6843"]'), 'NV007 must land directly on Thanh toán (OpsPaymentHubView)');
  assert.equal(hostNv007.querySelector('[data-zone-nav-btn="reports"]'), null, 'NV007 must NOT see Reports/Reserve/P&L tab');
  assert.equal(hostNv007.querySelector('[data-zone-nav-btn="payroll_commissions"]'), null, 'NV007 must NOT see Payroll/Commissions tab');
  assert.equal(hubMod.canViewDirectorDebtUi({ staffId: 'NV007', staffRole: 'accountant_payment' }), false);

  // Verify compact toolbar: 1 search input, 1 source dropdown, 1 Filter button, 3 SEPARATE top-level buttons!
  const toolbar = hostNv007.querySelector('[data-payment-toolbar="true"]');
  assert.ok(toolbar);
  assert.equal(toolbar.querySelectorAll('input[data-payment-search="true"]').length, 1);
  assert.equal(toolbar.querySelectorAll('select[data-payment-source-filter="true"]').length, 1);
  assert.equal(toolbar.querySelectorAll('button[data-action="apply-payment-filter"]').length, 1);

  const btnPay = toolbar.querySelector('button[data-top-action="payment-request"]');
  const btnAdv = toolbar.querySelector('button[data-top-action="advance-request"]');
  const btnOff = toolbar.querySelector('button[data-top-action="supplier-credit-offset"]');
  assert.ok(btnPay && btnPay.textContent.includes('Yêu cầu chi'));
  assert.ok(btnAdv && btnAdv.textContent.includes('Ứng tiền'));
  assert.ok(btnOff && btnOff.textContent.includes('Cấn trừ NCC'));
  assert.equal(btnAdv.closest('select'), null, 'Ứng tiền must be a separate top-level button, NOT inside a dropdown');
  assert.equal(btnOff.closest('select'), null, 'Cấn trừ NCC must be a separate top-level button, NOT inside a dropdown');

  // Clicking Cấn trừ NCC fires callback cleanly
  btnOff.click();
  assert.equal(offsetCallbackCalled, 1);

  // Verify 4 COD buckets, 3 workflow tabs, 4 advance stats, and NV007 does NOT get Approve Advance button
  assert.equal(hostNv007.querySelectorAll('[data-cod-bucket]').length, 4);
  assert.equal(hostNv007.querySelectorAll('[data-workflow-tab]').length, 3);
  assert.equal(hostNv007.querySelectorAll('[data-advance-stat]').length, 4);
  assert.equal(hostNv007.querySelector('[data-action="approve-advance"]'), null, 'NV007 must NOT see Approve Advance button');
  assert.ok(hostNv007.querySelector('[data-action="settle-advance"]'), 'NV007 CAN see Settle Advance button');
  cNv007();

  // 2) Mount OpsFinanceHubView as NV006 Tax Accountant -> Payment Hub is COMPLETELY HIDDEN!
  const hostNv006 = win.document.createElement('div');
  win.document.body.appendChild(hostNv006);
  const cNv006 = await hubMod.mountOpsFinanceHubView(hostNv006, {
    doc: win.document,
    actor: { email: 'nv006@timestravel.vn', staffId: 'NV006', staffRole: 'accountant_tax', isTaxAccountant: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: mockClient
  }, { section: 'payment' });
  assert.equal(hostNv006.querySelector('[data-ops-payment-hub="v6843"]'), null, 'NV006 must NEVER render Payment Hub');
  assert.equal(hostNv006.querySelector('[data-finance-payment-tab="true"]'), null, 'NV006 must NEVER see Thanh toán tab');
  cNv006();

  // 3) Mount OpsPaymentHubView as NV005 General Accountant -> sees Approve Advance button
  const hostNv005 = win.document.createElement('div');
  win.document.body.appendChild(hostNv005);
  const cNv005 = await payMod.mountOpsPaymentHubView(hostNv005, {
    doc: win.document,
    actor: { email: 'nv005@timestravel.vn', staffId: 'NV005', staffRole: 'ops_accountant', isGeneralAccountant: true, isStrictAccountant: true },
    client: mockClient
  });
  assert.ok(hostNv005.querySelector('[data-action="approve-advance"]'), 'NV005 must see Approve Advance button');
  cNv005();

  await win.happyDOM.close();
});

test('v6.8.43 [TC07] Zero Unicode Emoji & Zero External CDN across all 5 owned files', () => {
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'functions/api/ops-vouchers.js',
    'src/views/ops/OpsPaymentHubView.js',
    'src/views/ops/OpsFinanceHubView.js',
    'assets/ops-finance.css',
    'tests/v6843_payment_cod_advance_m03.test.cjs'
  ]) {
    const src = read(rel);
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
