'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const FORBIDDEN_PRICE_SHEET_ID = '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY';
const CREDIT_2027_SHEET_ID = '16EhguxB7H6duNHSt9_50t_wZXAKShW4Y7T5LCSupEtI';

const LOCKED_EXISTING_COLLECTIONS = new Set([
  'ops_fund_ledgers',
  'ops_suppliers',
  'ops_orders',
  'ops_counters',
  'ops_audit_logs',
  'ops_system_config',
  'ops_idempotency',
  'portal_admins'
]);

function makeRsa(kid = 'kid-v6843-m06') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, { uid, email, role = 'sales', isSuperAdmin = false }) {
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
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeMockPlatform(edgeAuth, pubJwk, sheetHook = null) {
  const docs = new Map();
  const writtenCollections = new Set();
  const sheetRequests = [];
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
      updateTime: '2026-12-25T02:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    const prefix = 'projects/timestravelctv/databases/(default)/documents/';

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6843-m06-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      const parsedBody = init.body ? JSON.parse(init.body) : null;
      sheetRequests.push({ method, url, body: parsedBody });
      if (typeof sheetHook === 'function') {
        return sheetHook({ method, url, body: parsedBody });
      }
      return new Response(JSON.stringify({ values: [] }), { status: 200 });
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
        const rel = full.startsWith(prefix) ? full.slice(prefix.length) : full;
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.startsWith(prefix) ? w.update.name.slice(prefix.length) : w.update.name;
          writtenCollections.add(rel.split('/')[0]);
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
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
    return new Response(JSON.stringify({ error: `UNMOCKED:${method}:${url}` }), { status: 404 });
  }

  return { docs, writtenCollections, sheetRequests, setDoc, getDoc, listCol, fetcher };
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa-ops@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    ...extra
  };
}

function makeReq(jwt, body, extraHeaders = {}) {
  return new Request('https://ctv.timestravel.vn/api/ops-suppliers', {
    method: 'POST',
    headers: {
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json',
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
}

async function seedActors(edgeAuth, plat) {
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  plat.setDoc('portal_admins/nv005@timestravel.vn', {
    email: 'nv005@timestravel.vn',
    name: 'Lan Anh (KT Tổng hợp)',
    staffId: 'NV005',
    staffRole: 'accountant_general',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true, ops_finance: true }
  });
  plat.setDoc('portal_admins/nv006@timestravel.vn', {
    email: 'nv006@timestravel.vn',
    name: 'Thuế VAT (NV006)',
    staffId: 'NV006',
    staffRole: 'accountant_tax',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true, col_BK: true }
  });
  plat.setDoc('portal_admins/nv007@timestravel.vn', {
    email: 'nv007@timestravel.vn',
    name: 'Thanh toán UNC (NV007)',
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true, col_BL: true }
  });
  plat.setDoc('portal_admins/sales@timestravel.vn', {
    email: 'sales@timestravel.vn',
    name: 'Sales 1',
    staffId: 'NV010',
    staffRole: 'sales',
    branch: 'Đà Nẵng',
    active: true,
    permissions: { ops_access: true }
  });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Founder Admin',
    staffId: 'NV001',
    staffRole: 'super_admin',
    branch: 'HQ',
    active: true,
    permissions: { ops_access: true }
  });

  plat.setDoc('ops_suppliers/KS0001', { supplierCode: 'KS0001', name: 'Vinpearl Resort Nha Trang', serviceType: 'hotel' });
  plat.setDoc('ops_suppliers/KS0002', { supplierCode: 'KS0002', name: 'Vinpearl Resort Phú Quốc (Pháp nhân riêng)', serviceType: 'hotel' });

  plat.setDoc('ops_orders/TIMESBK001027', {
    orderCode: 'TIMESBK001027',
    dataEnv: 'pilot',
    supplierCode: 'KS0001',
    totalReceivable: 6500000,
    actualReceived: 6500000,
    totalPayable: 5300000,
    actualPaid: 0
  });
  plat.setDoc('ops_orders/TIMESBK002027', {
    orderCode: 'TIMESBK002027',
    dataEnv: 'pilot',
    supplierCode: 'KS0002',
    totalReceivable: 8000000,
    actualReceived: 8000000,
    totalPayable: 6000000,
    actualPaid: 0
  });

  return {
    nv005Jwt: await mintJwt(edgeAuth, { uid: 'u-nv005', email: 'nv005@timestravel.vn', role: 'accountant_general' }),
    nv006Jwt: await mintJwt(edgeAuth, { uid: 'u-nv006', email: 'nv006@timestravel.vn', role: 'accountant_tax' }),
    nv007Jwt: await mintJwt(edgeAuth, { uid: 'u-nv007', email: 'nv007@timestravel.vn', role: 'accountant_payment' }),
    salesJwt: await mintJwt(edgeAuth, { uid: 'u-sales', email: 'sales@timestravel.vn', role: 'sales' }),
    adminJwt: await mintJwt(edgeAuth, { uid: 'u-admin', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true })
  };
}

test('v6.8.43 M06 [1/7]: CT000001 monotonic codes, exact-NCC isolation, companyWideSummary & expiring-first autoSuggestOffsets (5.3tr - 1tr = 4.3tr)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const { nv005Jwt, nv007Jwt } = await seedActors(edgeAuth, plat);
  const nowMs = Date.parse('2027-02-01T03:00:00Z');

  // Create CT000001 on KS0001 (expires later: 2027-06-30)
  const c1Res = await supMod.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'create_supplier_credit',
      supplierCode: 'KS0001',
      creditType: 'overpayment_cancel',
      amountVnd: 600000,
      expiresAt: '2027-06-30',
      isOpening2027: true,
      note: 'Số dư đầu kỳ 2027'
    }),
    env,
    nowMs,
    fetcher: plat.fetcher
  });
  assert.equal(c1Res.status, 200);
  const c1 = await c1Res.json();
  assert.equal(c1.creditCode, 'CT000001');
  assert.equal(c1.affectsBankCashflow, false);
  assert.equal(c1.credit.recordKind, 'supplier_credit');
  assert.equal(c1.credit.openingVnd, 600000);
  assert.equal(c1.credit.additionsVnd, 0);

  // Create CT000002 on KS0001 (expires EARLIER: 2027-02-20 -> expiring soon & MUST be suggested first!)
  const c2Res = await supMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'create_supplier_credit',
      supplierCode: 'KS0001',
      creditType: 'deposit_retention',
      amountVnd: 400000,
      expiresAt: '2027-02-20',
      note: 'Giữ cọc sắp hết hạn'
    }),
    env,
    nowMs: nowMs + 1000,
    fetcher: plat.fetcher
  });
  assert.equal(c2Res.status, 200);
  const c2 = await c2Res.json();
  assert.equal(c2.creditCode, 'CT000002');
  assert.equal(c2.credit.additionsVnd, 400000);

  // Create CT000003 on DIFFERENT legal entity KS0002 (must NEVER merge with KS0001!)
  const c3Res = await supMod.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'create_supplier_credit',
      supplierCode: 'KS0002',
      creditType: 'incentive',
      amountVnd: 2000000,
      expiresAt: '2027-02-15'
    }),
    env,
    nowMs: nowMs + 2000,
    fetcher: plat.fetcher
  });
  assert.equal(c3Res.status, 200);
  assert.equal((await c3Res.json()).creditCode, 'CT000003');

  // List with autoSuggestOffsets for KS0001 payable 5,300,000 -> total credit 1,000,000 (CT000002 first, then CT000001), remainingBankPay = 4,300,000
  const listRes = await supMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'list_supplier_credits',
      suggestForSupplierCode: 'KS0001',
      payableAmountVnd: 5300000
    }),
    env,
    nowMs: nowMs + 3000,
    fetcher: plat.fetcher
  });
  assert.equal(listRes.status, 200);
  const list = await listRes.json();
  assert.equal(list.companyWideSummary.totalCreditsCount, 3);
  assert.equal(list.companyWideSummary.totalOpeningVnd, 600000);
  assert.equal(list.companyWideSummary.totalAdditionsVnd, 2400000);
  assert.equal(list.companyWideSummary.totalRemainingVnd, 3000000);
  assert.equal(list.companyWideSummary.expiringSoonCount, 2); // CT000002 & CT000003 within 30 days
  assert.equal(list.bySupplier.length, 2, 'KS0001 and KS0002 must stay strictly separate');

  const sug = list.autoSuggestOffsets;
  assert.equal(sug.supplierCode, 'KS0001');
  assert.equal(sug.payableAmountVnd, 5300000);
  assert.equal(sug.totalSuggestedOffsetVnd, 1000000);
  assert.equal(sug.remainingBankPayVnd, 4300000);
  assert.equal(sug.splitFormulaText, '5.300.000đ - 1.000.000đ = 4.300.000đ');
  assert.deepEqual(
    sug.items.map((x) => ({ code: x.creditCode, offset: x.suggestedOffsetVnd })),
    [
      { code: 'CT000002', offset: 400000 }, // expires 2027-02-20 FIRST
      { code: 'CT000001', offset: 600000 }  // expires 2027-06-30 SECOND
    ]
  );

  // Zero new Firestore collections & 0 bank transactions
  assert.equal(plat.listCol('ops_bank_transactions').length, 0);
  for (const col of plat.writtenCollections) {
    assert.ok(LOCKED_EXISTING_COLLECTIONS.has(col), `Unexpected new collection written: ${col}`);
  }
});

test('v6.8.43 M06 [2/7]: Cross-NCC 409, Over-allocation 409, and Concurrent Double-Allocation 409 guards', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const { nv005Jwt, nv007Jwt } = await seedActors(edgeAuth, plat);

  // Seed CT000001 on KS0001 with 1,000,000
  const crRes = await supMod.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'create_supplier_credit',
      supplierCode: 'KS0001',
      creditType: 'kickback',
      amountVnd: 1000000
    }),
    env,
    fetcher: plat.fetcher
  });
  const { creditId, creditCode } = await crRes.json();

  // 1. Cross-NCC offset (KS0001 credit -> KS0002 booking) -> 409 CROSS_SUPPLIER_OFFSET_FORBIDDEN
  const crossRes = await supMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'propose_supplier_credit_offset',
      creditId,
      targetOrderCode: 'TIMESBK002027',
      targetSupplierCode: 'KS0002',
      amountVnd: 500000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(crossRes.status, 409);
  assert.equal((await crossRes.json()).error, 'CROSS_SUPPLIER_OFFSET_FORBIDDEN');

  // Even if caller lies about targetSupplierCode='KS0001' while order TIMESBK002027 belongs to KS0002 -> STILL 409 CROSS_SUPPLIER_OFFSET_FORBIDDEN!
  const crossOrderMismatch = await supMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'propose_supplier_credit_offset',
      creditId,
      targetOrderCode: 'TIMESBK002027',
      targetSupplierCode: 'KS0001',
      amountVnd: 500000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(crossOrderMismatch.status, 409);
  assert.equal((await crossOrderMismatch.json()).error, 'CROSS_SUPPLIER_OFFSET_FORBIDDEN');

  // 2. Over-allocation (1,200,000 > 1,000,000) -> 409 CREDIT_OVER_ALLOCATION
  const overRes = await supMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'propose_supplier_credit_offset',
      creditCode,
      targetOrderCode: 'TIMESBK001027',
      targetSupplierCode: 'KS0001',
      amountVnd: 1200000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(overRes.status, 409);
  assert.equal((await overRes.json()).error, 'CREDIT_OVER_ALLOCATION');

  // 3. First valid proposal reserves 700,000 (version 1 -> 2, available 1,000,000 -> 300,000)
  const p1Res = await supMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'propose_supplier_credit_offset',
      creditCode,
      targetOrderCode: 'TIMESBK001027',
      targetSupplierCode: 'KS0001',
      amountVnd: 700000,
      expectedRemainingVnd: 1000000,
      expectedVersion: 1
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(p1Res.status, 200);
  const p1 = await p1Res.json();
  assert.equal(p1.status, 'pending_approval');
  assert.equal(p1.deductedFromBankPayable, false);

  // Target order MUST NOT be deducted while proposal is still pending_approval!
  const orderBeforeApprove = plat.getDoc('ops_orders/TIMESBK001027');
  assert.equal(orderBeforeApprove.creditOffsetApprovedVnd, undefined);

  // 4. Concurrent double-allocation with stale expectedRemainingVnd (1,000,000) -> 409 CONCURRENT_CREDIT_ALLOCATION
  const staleRes = await supMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'propose_supplier_credit_offset',
      creditCode,
      targetOrderCode: 'TIMESBK001027',
      targetSupplierCode: 'KS0001',
      amountVnd: 300000,
      expectedRemainingVnd: 1000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(staleRes.status, 409);
  assert.equal((await staleRes.json()).error, 'CONCURRENT_CREDIT_ALLOCATION');

  // 5. Concurrent lock exhaustion without expectedRemainingVnd (asking 500,000 while 700,000 pending out of 1,000,000) -> 409 CONCURRENT_CREDIT_ALLOCATION
  const lockRes = await supMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'propose_supplier_credit_offset',
      creditCode,
      targetOrderCode: 'TIMESBK001027',
      targetSupplierCode: 'KS0001',
      amountVnd: 500000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(lockRes.status, 409);
  assert.equal((await lockRes.json()).error, 'CONCURRENT_CREDIT_ALLOCATION');
});

test('v6.8.43 M06 [3/7]: 3-Role RBAC (NV006 blocked 403, NV007 propose only + self-approve blocked 403, NV005 approve idempotent 409 double-approve, 0 fake bank cashflow)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const { nv005Jwt, nv006Jwt, nv007Jwt, salesJwt, adminJwt } = await seedActors(edgeAuth, plat);

  // 1. NV006 Tax Accountant is HARD-BLOCKED (403 ACCOUNTING_SUBROLE_FORBIDDEN) on ALL 5 credit actions
  for (const act of [
    'list_supplier_credits',
    'create_supplier_credit',
    'propose_supplier_credit_offset',
    'approve_supplier_credit_offset',
    'sync_supplier_credits_sheet_2027'
  ]) {
    const r = await supMod.onRequestPost({
      request: makeReq(nv006Jwt, { action: act, supplierCode: 'KS0001', creditType: 'incentive', amountVnd: 100000, proposalId: 'CTOFF000001' }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(r.status, 403, `NV006 must be blocked on ${act}`);
    assert.equal((await r.json()).error, 'ACCOUNTING_SUBROLE_FORBIDDEN');
  }

  // Sales is also blocked 403
  const salesRes = await supMod.onRequestPost({
    request: makeReq(salesJwt, { action: 'list_supplier_credits' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(salesRes.status, 403);

  // 2. NV005 creates credit 1,000,000; NV007 proposes 1,000,000 offset on TIMESBK001027 (payable 5,300,000)
  const cr = await (await supMod.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'create_supplier_credit',
      supplierCode: 'KS0001',
      creditType: 'overpayment_cancel',
      amountVnd: 1000000
    }),
    env,
    fetcher: plat.fetcher
  })).json();

  const propRes = await supMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'propose_supplier_credit_offset',
      creditCode: cr.creditCode,
      targetOrderCode: 'TIMESBK001027',
      targetSupplierCode: 'KS0001',
      amountVnd: 1000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(propRes.status, 200);
  const prop = await propRes.json();
  assert.equal(prop.status, 'pending_approval');

  // 3. NV007 tries to self-approve -> 403 ACCOUNTING_SUBROLE_FORBIDDEN
  const selfApp = await supMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'approve_supplier_credit_offset',
      proposalId: prop.proposalId,
      decision: 'approve'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(selfApp.status, 403);
  assert.equal((await selfApp.json()).error, 'ACCOUNTING_SUBROLE_FORBIDDEN');

  // 4. Read-only Pilot Persona ('accountant') tries to approve -> 403 PERSONA_PREVIEW_READ_ONLY
  const personaApp = await supMod.onRequestPost({
    request: makeReq(adminJwt, {
      action: 'approve_supplier_credit_offset',
      proposalId: prop.proposalId,
      decision: 'approve'
    }, { 'X-TT-Pilot-Persona': 'accountant' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(personaApp.status, 403);
  assert.equal((await personaApp.json()).error, 'PERSONA_PREVIEW_READ_ONLY');

  // 5. NV005 (Lan Anh — General Accountant) approves cleanly -> balance 0, order remainingBankPayVnd = 4,300,000, 0 bank cashflow
  const appRes = await supMod.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'approve_supplier_credit_offset',
      proposalId: prop.proposalId,
      decision: 'approve'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(appRes.status, 200);
  const appJson = await appRes.json();
  assert.equal(appJson.status, 'approved');
  assert.equal(appJson.deductedFromBankPayable, true);
  assert.equal(appJson.affectsBankCashflow, false);
  assert.equal(appJson.createsBankStatement, false);
  assert.equal(appJson.balance.remainingVnd, 0);
  assert.equal(appJson.orderUpdate.creditOffsetApprovedVnd, 1000000);
  assert.equal(appJson.orderUpdate.remainingBankPayVnd, 4300000);
  assert.equal(plat.listCol('ops_bank_transactions').length, 0);

  // 6. Double-approval guard -> 409 OFFSET_ALREADY_APPROVED (NEVER double-subtracts!)
  const doubleApp = await supMod.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'approve_supplier_credit_offset',
      proposalId: prop.proposalId,
      decision: 'approve'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(doubleApp.status, 409);
  assert.equal((await doubleApp.json()).error, 'OFFSET_ALREADY_APPROVED');

  const finalOrder = plat.getDoc('ops_orders/TIMESBK001027');
  assert.equal(finalOrder.creditOffsetApprovedVnd, 1000000);
  assert.equal(finalOrder.remainingBankPayVnd, 4300000);
});

test('v6.8.43 M06 [4/7]: Rejecting a pending offset proposal cleanly releases reserved balance back for reuse', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);
  const env = makeEnv();
  const { nv005Jwt, nv007Jwt } = await seedActors(edgeAuth, plat);

  const cr = await (await supMod.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'create_supplier_credit',
      supplierCode: 'KS0001',
      creditType: 'deposit_retention',
      amountVnd: 1000000
    }),
    env,
    fetcher: plat.fetcher
  })).json();

  const p1 = await (await supMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'propose_supplier_credit_offset',
      creditCode: cr.creditCode,
      targetOrderCode: 'TIMESBK001027',
      targetSupplierCode: 'KS0001',
      amountVnd: 1000000
    }),
    env,
    fetcher: plat.fetcher
  })).json();

  const rejRes = await supMod.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'approve_supplier_credit_offset',
      proposalId: p1.proposalId,
      decision: 'reject',
      note: 'Sai chứng từ đối chiếu'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rejRes.status, 200);
  const rejJson = await rejRes.json();
  assert.equal(rejJson.status, 'rejected');
  assert.equal(rejJson.credit.reservedPendingVnd, 0);
  assert.equal(rejJson.credit.availableRemainingVnd, 1000000);

  // Now NV007 can propose again cleanly
  const p2Res = await supMod.onRequestPost({
    request: makeReq(nv007Jwt, {
      action: 'propose_supplier_credit_offset',
      creditCode: cr.creditCode,
      targetOrderCode: 'TIMESBK001027',
      targetSupplierCode: 'KS0001',
      amountVnd: 1000000
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(p2Res.status, 200);
});

test('v6.8.43 M06 [5/7]: Sheet 2027 A:I <-> J:M sync (preserves Col E, blocks forbidden sheet, dryRun preview, Fail-Closed on 403/404)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const supMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  let mockSheetMode = 'ok';
  const plat = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk, ({ method, url }) => {
    if (mockSheetMode === '403') {
      return new Response(JSON.stringify({ error: { code: 403, message: 'The caller does not have permission' } }), { status: 403 });
    }
    if (mockSheetMode === '404') {
      return new Response(JSON.stringify({ error: { code: 404, message: 'Requested entity was not found' } }), { status: 404 });
    }
    if (method === 'GET' && url.includes(CREDIT_2027_SHEET_ID)) {
      return new Response(JSON.stringify({
        values: [
          ['STT', 'Mã NCC', 'Tên NCC', 'Loại', 'Cột E gốc (giữ nguyên)', 'Số tiền 2027', 'Hạn dùng', 'Đơn gốc', 'Ghi chú'],
          ['1', 'KS0001', 'Vinpearl Resort Nha Trang', 'Trả thừa / Hủy booking', '=SUM(E1:E1) GIỮ NGUYÊN', 1500000, '2027-08-31', 'TIMESBK000926', 'Dư đầu kỳ 2027'],
          ['2', 'KS0002', 'Vinpearl Resort Phú Quốc', 'Giữ cọc', 2500000, '', '30/09/2027', '', 'Giữ cọc lễ']
        ]
      }), { status: 200 });
    }
    if (method === 'POST' && url.includes(':batchUpdate')) {
      return new Response(JSON.stringify({ totalUpdatedRows: 2 }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  });
  const env = makeEnv();
  const { nv005Jwt } = await seedActors(edgeAuth, plat);

  // 1. Forbidden price sheet MUST be hard-blocked 403
  const forbRes = await supMod.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'sync_supplier_credits_sheet_2027',
      sheetId: FORBIDDEN_PRICE_SHEET_ID
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(forbRes.status, 403);
  assert.equal((await forbRes.json()).error, 'FORBIDDEN_PRICE_SHEET');

  // 2. dryRun preview mode: reads A:I, proposes J:M writeback, touches 0 Firestore docs and 0 Sheet writes
  const dryRes = await supMod.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'sync_supplier_credits_sheet_2027',
      dryRun: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(dryRes.status, 200);
  const dryJson = await dryRes.json();
  assert.equal(dryJson.dryRun, true);
  assert.equal(dryJson.sheetId, CREDIT_2027_SHEET_ID);
  assert.equal(dryJson.preserveColE, true);
  assert.equal(dryJson.colETouched, false);
  assert.equal(dryJson.totalParsed, 2);
  assert.equal(dryJson.toCreateCount, 2);
  assert.equal(dryJson.writeBackPreview[0].range, 'J2:M2');
  assert.equal(dryJson.writeBackPreview[1].range, 'J3:M3');
  assert.equal(plat.sheetRequests.filter((r) => r.method === 'POST').length, 0);

  // 3. Full sync: creates CT000001 & CT000002, writes ONLY J:M (NEVER touching Col E / A:I!)
  const syncRes = await supMod.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'sync_supplier_credits_sheet_2027',
      dryRun: false
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(syncRes.status, 200);
  const syncJson = await syncRes.json();
  assert.equal(syncJson.createdCount, 2);
  assert.equal(syncJson.writebackAppliedCount, 2);
  assert.equal(syncJson.preserveColE, true);
  assert.equal(syncJson.colETouched, false);
  assert.equal(syncJson.affects2027BankCashflow, false);

  const wbReq = plat.sheetRequests.find((r) => r.method === 'POST' && r.url.includes(':batchUpdate'));
  assert.ok(wbReq, 'Must send values:batchUpdate to Sheet 2027');
  assert.ok(wbReq.url.includes(CREDIT_2027_SHEET_ID));
  assert.equal(wbReq.body.data.length, 2);
  for (const item of wbReq.body.data) {
    assert.match(item.range, /^J\d+:M\d+$/, `Writeback MUST be strictly J:M (never touching Col E), got ${item.range}`);
    assert.equal(item.values[0].length, 4);
    assert.equal(item.values[0][2], 'Đã đồng bộ Web');
    assert.match(item.values[0][3], /^CT\d{6}$/);
  }
  assert.deepEqual(wbReq.body.data[0].values, [[0, 1500000, 'Đã đồng bộ Web', 'CT000001']]);
  assert.deepEqual(wbReq.body.data[1].values, [[0, 2500000, 'Đã đồng bộ Web', 'CT000002']]);

  // 4. Fail-Closed on Google Sheets 403 -> 403 SHEET_PERMISSION_REQUIRED naming Sheet ID & Service Account
  mockSheetMode = '403';
  const res403 = await supMod.onRequestPost({
    request: makeReq(nv005Jwt, { action: 'sync_supplier_credits_sheet_2027', dryRun: false }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res403.status, 403);
  const j403 = await res403.json();
  assert.equal(j403.error, 'SHEET_PERMISSION_REQUIRED');
  assert.equal(j403.failClosed, true);
  assert.equal(j403.sheetId, CREDIT_2027_SHEET_ID);
  assert.ok(j403.message.includes(CREDIT_2027_SHEET_ID));
  assert.ok(j403.message.includes('sa-ops@timestravelctv.iam.gserviceaccount.com'));

  // 5. Fail-Closed on Google Sheets 404 -> 403 SHEET_PERMISSION_REQUIRED
  mockSheetMode = '404';
  const res404 = await supMod.onRequestPost({
    request: makeReq(nv005Jwt, { action: 'sync_supplier_credits_sheet_2027', dryRun: true }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res404.status, 403);
  assert.equal((await res404.json()).error, 'SHEET_PERMISSION_REQUIRED');
});

async function waitFor(fn, { timeout = 2000, step = 15, label = 'cond' } = {}) {
  const start = Date.now();
  for (;;) {
    let v;
    try { v = fn(); } catch (_) { v = false; }
    if (v) return v;
    if (Date.now() - start > timeout) throw new Error(`waitFor timeout: ${label}`);
    await tick(step);
  }
}

function withDom(fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 860 });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

test('v6.8.43 M06 [6/7]: OpsSuppliersView UI — Khoản dư & Cấn trừ NCC (CT) sub-tab, expiring-first auto-suggest, NV005 approve vs NV007 propose-only vs NV006 hidden, & Fail-Closed 403 banner', withDom(async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  const calls = [];
  const mockClient = {
    async listSuppliers() {
      return { ok: true, suppliers: [{ supplierCode: 'KS0001', name: 'Vinpearl Nha Trang', serviceType: 'hotel' }] };
    },
    async listSupplierCredits(filter = {}) {
      calls.push({ fn: 'listSupplierCredits', filter });
      return {
        ok: true,
        credits: [
          {
            creditId: 'SCRED__pilot__CT000001',
            creditCode: 'CT000001',
            supplierCode: 'KS0001',
            supplierName: 'Vinpearl Nha Trang',
            creditType: 'overpayment_cancel',
            openingVnd: 1000000,
            additionsVnd: 0,
            allocationsVnd: 0,
            refundsVnd: 0,
            remainingVnd: 1000000,
            availableRemainingVnd: 1000000,
            expiresAt: '2027-03-15',
            version: 1
          }
        ],
        proposals: [
          {
            proposalId: 'CTOFF000001',
            creditCode: 'CT000001',
            supplierCode: 'KS0001',
            targetOrderCode: 'TIMESBK001027',
            amountVnd: 1000000,
            status: 'pending_approval'
          }
        ],
        bySupplier: [
          { supplierCode: 'KS0001', supplierName: 'Vinpearl Nha Trang', remainingVnd: 1000000, creditsCount: 1 }
        ],
        companyWideSummary: {
          totalCreditsCount: 1,
          totalOpeningVnd: 1000000,
          totalAdditionsVnd: 0,
          totalAllocatedVnd: 0,
          totalRefundedVnd: 0,
          totalRemainingVnd: 1000000,
          pendingProposalsCount: 1,
          expiringSoonCount: 1
        },
        autoSuggestOffsets: filter.suggestForSupplierCode
          ? {
            supplierCode: filter.suggestForSupplierCode,
            payableAmountVnd: filter.payableAmountVnd,
            totalSuggestedOffsetVnd: 1000000,
            remainingBankPayVnd: Math.max(0, Number(filter.payableAmountVnd || 0) - 1000000),
            splitFormulaText: '5.300.000đ - 1.000.000đ = 4.300.000đ',
            items: [{ creditCode: 'CT000001', expiresAt: '2027-03-15', suggestedOffsetVnd: 1000000, creditRemainingAfterVnd: 0 }]
          }
          : null
      };
    },
    async createSupplierCredit(payload) {
      calls.push({ fn: 'createSupplierCredit', payload });
      return { ok: true, creditCode: 'CT000002' };
    },
    async proposeSupplierCreditOffset(payload) {
      calls.push({ fn: 'proposeSupplierCreditOffset', payload });
      return { ok: true, proposalId: 'CTOFF000002', status: 'pending_approval' };
    },
    async approveSupplierCreditOffset(payload) {
      calls.push({ fn: 'approveSupplierCreditOffset', payload });
      return { ok: true, status: payload.decision === 'reject' ? 'rejected' : 'approved' };
    },
    async syncSupplierCreditsSheet2027() {
      const err = new Error(`Chưa có quyền truy cập Sheet ${CREDIT_2027_SHEET_ID} cho sa@timestravelctv.iam.gserviceaccount.com`);
      err.status = 403;
      err.code = 'SHEET_PERMISSION_REQUIRED';
      err.data = {
        error: 'SHEET_PERMISSION_REQUIRED',
        sheetId: CREDIT_2027_SHEET_ID,
        serviceAccountEmail: 'sa@timestravelctv.iam.gserviceaccount.com',
        message: err.message
      };
      throw err;
    }
  };

  // 1. NV006 Tax Accountant MUST NOT see Khoản dư & Cấn trừ NCC (CT) button or subview
  const taxHost = doc.createElement('div');
  doc.body.appendChild(taxHost);
  const taxHandle = await renderOpsSuppliersView(taxHost, {
    doc,
    actor: { email: 'nv006@timestravel.vn', staffId: 'NV006', staffRole: 'accountant_tax', isTaxAccountant: true },
    client: mockClient,
    onToast() {}
  }, { mode: 'credit_offset' });
  await tick(30);
  assert.equal(taxHost.querySelector('[data-supplier-subview-btn="credit_offset"]'), null, 'NV006 must not see CT tab');
  taxHandle.destroy();

  // 2. NV007 Payment Accountant sees CT tab & Propose modal with auto-suggest, but NO Approve button
  const payHost = doc.createElement('div');
  doc.body.appendChild(payHost);
  const payHandle = await renderOpsSuppliersView(payHost, {
    doc,
    actor: { email: 'nv007@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', isPaymentAccountant: true },
    client: mockClient,
    onToast() {}
  }, { mode: 'credit_offset' });
  const payView = await waitFor(() => payHost.querySelector('[data-supplier-subview="credit_offset"] [data-ct-panel="true"]'), { label: 'NV007 CT panel' });
  assert.ok(payView.querySelector('[data-ct-action="open-propose"]'), 'NV007 can open propose modal');
  assert.equal(payView.querySelector('[data-ct-action="approve-proposal"]'), null, 'NV007 must NEVER see Approve button');

  // Test auto-suggest in Propose modal
  payView.querySelector('[data-ct-action="open-propose"]').click();
  const propModal = await waitFor(() => doc.querySelector('[data-ct-modal="propose"]'), { label: 'propose modal' });
  propModal.querySelector('[data-ct-field="targetSupplierCode"]').value = 'KS0001';
  propModal.querySelector('[data-ct-field="payableAmountVnd"]').value = '5300000';
  propModal.querySelector('[data-ct-action="auto-suggest"]').click();
  const sugBox = await waitFor(() => {
    const b = propModal.querySelector('[data-ct-autosuggest-box="true"]');
    return b && !b.hidden ? b : null;
  }, { label: 'auto-suggest preview' });
  assert.ok(sugBox.textContent.includes('5.300.000đ - 1.000.000đ = 4.300.000đ'));
  doc.querySelector('[data-sup-modal-close="true"]').click();
  payHandle.destroy();

  // 3. NV005 General Accountant sees Approve button & Sync Sheet 2027 (honest Fail-Closed 403 banner)
  const genHost = doc.createElement('div');
  doc.body.appendChild(genHost);
  const genHandle = await renderOpsSuppliersView(genHost, {
    doc,
    actor: { email: 'nv005@timestravel.vn', staffId: 'NV005', staffRole: 'accountant_general', isGeneralAccountant: true, isAccountant: true },
    client: mockClient,
    onToast() {}
  }, { mode: 'credit_offset' });
  const genView = await waitFor(() => genHost.querySelector('[data-supplier-subview="credit_offset"] [data-ct-panel="true"]'), { label: 'NV005 CT panel' });
  assert.ok(genView.querySelector('[data-ct-company-summary="true"]').textContent.includes('1.000.000đ'));
  assert.ok(genView.querySelector('[data-ct-credit-row="CT000001"]'));

  // Approve button works for NV005
  genView.querySelector('[data-ct-action="approve-proposal"]').click();
  await waitFor(() => calls.some((c) => c.fn === 'approveSupplierCreditOffset'), { label: 'approve called' });
  assert.equal(calls.find((c) => c.fn === 'approveSupplierCreditOffset').payload.proposalId, 'CTOFF000001');

  // Sync Sheet 2027 triggers honest Fail-Closed 403 banner with Sheet ID
  genView.querySelector('[data-ct-action="sync-sheet-2027"]').click();
  const banner = await waitFor(() => genHost.querySelector('[data-ct-sheet-banner="true"]'), { label: 'Fail-Closed 403 banner' });
  assert.equal(banner.getAttribute('data-ct-sheet-error-code'), 'SHEET_PERMISSION_REQUIRED');
  assert.ok(banner.textContent.includes(CREDIT_2027_SHEET_ID));
  assert.ok(banner.textContent.includes('Fail-Closed'));
  genHandle.destroy();
}));

test('v6.8.43 M06 [7/7]: Zero Emoji & Zero external CDN hygiene across all 3 owned files', () => {
  for (const rel of [
    'functions/api/ops-suppliers.js',
    'src/views/ops/OpsSuppliersView.js',
    'tests/v6843_supplier_credit_offset_m06.test.cjs'
  ]) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Found prohibited Unicode Emoji in ${rel}`);
    assert.equal(/https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)/i.test(src), false, `Found external CDN in ${rel}`);
  }
});
