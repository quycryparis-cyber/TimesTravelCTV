'use strict';

/**
 * Times Travel CTV v6.11.77 (Thẻ 36 Batch 5/5 — Worker b5-ledger-be)
 * Comprehensive Verification Suite for M07, M10, M13, M14, M15, M16, M17:
 *   TC01: M13 CEO Debt 2-Way (company_owes_director vs director_owes_company, principal vs interest,
 *         immutable CNGD-2027-001, scoped 423 CEO_DEBT_OPENING_UNVERIFIED without blocking normal vouchers, bankTxRef dedup)
 *   TC02: M14/M15 Suppliers, Vouchers, Credit Offset & M21 optional public hotel fields (checkInTime/checkOutTime/address/publicPhone)
 *   TC03: M16 Reserve Fund Single Source (_QUY_DP_PHAN_BO_2027, 0đ diff on DP-YEP 20M, default current VN month,
 *         'Chưa đặt ngân sách' label, 3-layer link into computeUnifiedSummaryReport with 0% double-count in Cashflow/P&L/1% Lan Anh)
 *   TC04: M07 GROUP_II_COSTS drilldown in 'actual' mode (0 unpaid/pending PCs) & M10 save_kpi_targets (NV005 Lan Anh + kpiVersion/snapshotHistory + explicit copyFromYm)
 *   TC05: M17 Lan Anh Monthly Report 4 independent date axes, year-2001 checkOut placeholder guard,
 *         prepaid allocationSchedule, and V3..V10 identities (V6=V3-V4, V7=V3-V4-V5, V8=V9+V10) across Month/Quarter/Year
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));

const SHARED_RSA = (() => {
  const kid = 'kid-v61177-b5-ledger-be';
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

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

function makeEnv() {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem
  };
}

function makeMockPlatform(edgeAuth) {
  const docs = new Map();
  let txSeq = 1;
  const docBase = 'projects/timestravelctv/databases/(default)/documents/';

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: `${docBase}${pathStr}`, fields, updateTime: '2027-01-15T08:00:00Z' };
  }

  function relPath(fullName) {
    const idx = fullName.indexOf('/documents/');
    return idx >= 0 ? fullName.slice(idx + '/documents/'.length) : fullName;
  }

  const fetcher = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa_tok_v61177_b5', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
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
        JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2027-01-15T08:00:00Z' })) }),
        { status: 200 }
      );
    }
    if (url.endsWith(':runQuery')) {
      const payload = JSON.parse(init.body || '{}');
      const col = payload?.structuredQuery?.from?.[0]?.collectionId || '';
      const list = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(`${col}/`) && !k.slice(col.length + 1).includes('/')) {
          list.push({ document: toPayload(k, v) });
        }
      }
      return new Response(JSON.stringify(list.length ? list : [{}]), { status: 200 });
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
    setDoc(rel, data) { docs.set(rel, JSON.parse(JSON.stringify(data))); },
    getDoc(rel) { return docs.has(rel) ? JSON.parse(JSON.stringify(docs.get(rel))) : null; }
  };
}

function makeReq(url, token, body) {
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      Origin: 'https://ctv.timestravel.vn'
    },
    body: JSON.stringify(body)
  });
}

async function seedStandardActors(edgeAuth, plat) {
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: {} });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn', name: 'Mai Khánh Linh', staffId: 'NV001', staffRole: 'founder', branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', {
    email: 'dieuhanh.timestravel@gmail.com', name: 'Nguyễn Thị Lan Anh', staffId: 'NV005', staffRole: 'accountant_general', accountingSubrole: 'accountant_general', isGeneralAccountant: true, isStrictAccountant: true, isAccountant: true, branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/agm.timestravel@gmail.com', {
    email: 'agm.timestravel@gmail.com', name: 'Phương Linh', staffId: 'NV007', staffRole: 'accountant_payment', accountingSubrole: 'accountant_payment', isPaymentAccountant: true, branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/sales01@timestravel.vn', {
    email: 'sales01@timestravel.vn', name: 'Sales A', staffId: 'NV016', staffRole: 'sales', branchCode: 'VPĐN', active: true
  });
  return {
    founderJwt: await mintJwt(edgeAuth, { uid: 'u_fd', email: 'founder@timestravel.vn', isSuperAdmin: true }),
    lanAnhJwt: await mintJwt(edgeAuth, { uid: 'u_nv005', email: 'dieuhanh.timestravel@gmail.com' }),
    nv007Jwt: await mintJwt(edgeAuth, { uid: 'u_nv007', email: 'agm.timestravel@gmail.com' }),
    salesJwt: await mintJwt(edgeAuth, { uid: 'u_sales', email: 'sales01@timestravel.vn' })
  };
}

// ============================================================================
// TC01: M13 CEO Debt 2-Way, Immutable CNGD-2027-001 & Scoped Opening Lock
// ============================================================================
test('v6.11.77 [TC01] M13 CEO Debt 2-Way: scoped 423 lock on unverified opening (0 block on other vouchers), CNGD-2027-001, separate Payable vs Receivable & Principal vs Interest', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth);
  const env = makeEnv();
  const { founderJwt, lanAnhJwt, nv007Jwt, salesJwt } = await seedStandardActors(edgeAuth, plat);

  const postV = async (jwt, body) => {
    const res = await vouchersMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', jwt, body),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, json: await res.json() };
  };

  // 1. Before 01/01/2027 opening balance is verified -> CEO Debt mutations MUST return 423 CEO_DEBT_OPENING_UNVERIFIED
  const lockMv = await postV(lanAnhJwt, {
    action: 'record_director_debt_movement',
    directorParty: 'Mai Khánh Linh',
    debtDirection: 'company_owes_director',
    direction: 'IN',
    amount: 50000000
  });
  assert.equal(lockMv.status, 423);
  assert.equal(lockMv.json.error, 'CEO_DEBT_OPENING_UNVERIFIED');
  assert.equal(lockMv.json.scope, 'ceo_debt_only');
  assert.equal(lockMv.json.blocksOtherFinanceOps, false);

  const lockAgr = await postV(founderJwt, {
    action: 'create_ceo_debt_agreement',
    directorParty: 'Mai Khánh Linh',
    debtDirection: 'company_owes_director',
    principalVnd: 100000000
  });
  assert.equal(lockAgr.status, 423);
  assert.equal(lockAgr.json.error, 'CEO_DEBT_OPENING_UNVERIFIED');

  // 2. Scoped lock NEVER blocks normal income/expense vouchers!
  const normalVoucher = await postV(lanAnhJwt, {
    action: 'create',
    voucher: {
      voucherType: 'PT',
      amount: 12000000,
      category30: 'Thu khác',
      accountGroup: 'COMPANY_BANK',
      voucherDate: '2027-01-05'
    }
  });
  assert.equal(normalVoucher.status, 200, 'Normal voucher MUST NOT be blocked by CEO Debt opening lock');

  // 3. Sales & NV007 strictly blocked 403 on CEO Debt
  for (const blockedJwt of [salesJwt, nv007Jwt]) {
    const r = await postV(blockedJwt, {
      action: 'create_ceo_debt_agreement',
      directorParty: 'Mai Khánh Linh',
      debtDirection: 'company_owes_director',
      principalVnd: 10000000
    });
    assert.equal(r.status, 403);
  }

  // 4. Verify 01/01/2027 2-way opening balance for Mai Khánh Linh (Payable=100M, Receivable=20M — NEVER collapsed!)
  const obRes = await postV(founderJwt, {
    action: 'set_director_opening_balance',
    directorParty: 'Mai Khánh Linh',
    openingPayableVnd: 100000000,
    openingReceivableVnd: 20000000,
    openingBalanceStatus: 'VERIFIED',
    reason: 'Chốt dư đầu kỳ 01/01/2027 2 chiều'
  });
  assert.equal(obRes.status, 200);

  // 5. Create 2 immutable agreements CNGD-2027-001 (Payable) & CNGD-2027-002 (Receivable)
  const agr1 = await postV(lanAnhJwt, {
    action: 'create_ceo_debt_agreement',
    directorParty: 'Mai Khánh Linh',
    debtDirection: 'company_owes_director',
    principalVnd: 50000000,
    interestRatePct: 6,
    startDate: '2027-01-10',
    year: 2027
  });
  assert.equal(agr1.status, 200);
  assert.equal(agr1.json.agreementCode, 'CNGD-2027-001');
  assert.equal(agr1.json.immutableCode, true);
  assert.equal(agr1.json.agreement.directionKey, 'company_owes_director');

  const agr2 = await postV(founderJwt, {
    action: 'create_ceo_debt_agreement',
    directorParty: 'Mai Khánh Linh',
    debtDirection: 'director_owes_company',
    principalVnd: 30000000,
    startDate: '2027-01-12',
    year: 2027
  });
  assert.equal(agr2.status, 200);
  assert.equal(agr2.json.agreementCode, 'CNGD-2027-002');
  assert.equal(agr2.json.agreement.directionKey, 'director_owes_company');

  // 6. Record movements in BOTH directions + separate interest + bankTxRef dedup lock
  const mvPayIn = await postV(lanAnhJwt, {
    action: 'record_director_debt_movement',
    directorParty: 'Mai Khánh Linh',
    debtDirection: 'company_owes_director',
    agreementCode: 'CNGD-2027-001',
    direction: 'IN',
    amount: 40000000,
    isInterest: false,
    bankTxRef: 'FT27010001'
  });
  assert.equal(mvPayIn.status, 200);

  // Duplicate bankTxRef rejected 409
  const dupBankRef = await postV(lanAnhJwt, {
    action: 'record_director_debt_movement',
    directorParty: 'Mai Khánh Linh',
    debtDirection: 'company_owes_director',
    agreementCode: 'CNGD-2027-001',
    direction: 'IN',
    amount: 40000000,
    isInterest: false,
    bankTxRef: 'FT27010001'
  });
  assert.equal(dupBankRef.status, 409);
  assert.equal(dupBankRef.json.error, 'DUPLICATE_DIRECTOR_DEBT_BANK_REF');

  // Interest payment on CNGD-2027-001 (must NOT alter principal!)
  const mvPayInt = await postV(lanAnhJwt, {
    action: 'record_director_debt_movement',
    directorParty: 'Mai Khánh Linh',
    debtDirection: 'company_owes_director',
    agreementCode: 'CNGD-2027-001',
    direction: 'OUT',
    amount: 1500000,
    isInterest: true
  });
  assert.equal(mvPayInt.status, 200);

  // Receivable movement on CNGD-2027-002 (Company lends 15M -> OUT, CEO repays 5M -> IN)
  const mvRecOut = await postV(lanAnhJwt, {
    action: 'record_director_debt_movement',
    directorParty: 'Mai Khánh Linh',
    debtDirection: 'director_owes_company',
    agreementCode: 'CNGD-2027-002',
    direction: 'OUT',
    amount: 15000000,
    isInterest: false
  });
  assert.equal(mvRecOut.status, 200);

  const mvRecIn = await postV(lanAnhJwt, {
    action: 'record_director_debt_movement',
    directorParty: 'Mai Khánh Linh',
    debtDirection: 'director_owes_company',
    agreementCode: 'CNGD-2027-002',
    direction: 'IN',
    amount: 5000000,
    isInterest: false
  });
  assert.equal(mvRecIn.status, 200);

  // 7. Phạm Quang Huy is STILL unverified -> still locked 423 while Linh is unlocked!
  const huyLocked = await postV(lanAnhJwt, {
    action: 'record_director_debt_movement',
    directorParty: 'Phạm Quang Huy',
    debtDirection: 'company_owes_director',
    direction: 'IN',
    amount: 1000000
  });
  assert.equal(huyLocked.status, 423);
  assert.equal(huyLocked.json.error, 'CEO_DEBT_OPENING_UNVERIFIED');

  // 8. Verify list_director_debt returns separate 2-way ledgers & per-agreement sub-ledgers
  const listRes = await postV(founderJwt, { action: 'list_director_debt' });
  assert.equal(listRes.status, 200);
  const linh = listRes.json.parties.find((p) => p.name === 'Mai Khánh Linh');
  assert.equal(linh.twoWayBalance.companyOwesDirector.openingPrincipalVnd, 100000000);
  assert.equal(linh.twoWayBalance.companyOwesDirector.principalInVnd, 40000000);
  assert.equal(linh.twoWayBalance.companyOwesDirector.closingPrincipalVnd, 140000000, 'Interest 1.5M excluded from Payable principal');
  assert.equal(linh.twoWayBalance.companyOwesDirector.interestOutVnd, 1500000);
  assert.equal(linh.twoWayBalance.directorOwesCompany.openingPrincipalVnd, 20000000);
  assert.equal(linh.twoWayBalance.directorOwesCompany.principalOutVnd, 15000000);
  assert.equal(linh.twoWayBalance.directorOwesCompany.principalInVnd, 5000000);
  assert.equal(linh.twoWayBalance.directorOwesCompany.closingPrincipalVnd, 30000000, '20M + 15M - 5M = 30M Receivable');
  assert.deepEqual(listRes.json.agreementCodes, ['CNGD-2027-001', 'CNGD-2027-002']);
  const sub1 = listRes.json.agreements.find((a) => a.agreementCode === 'CNGD-2027-001');
  const sub2 = listRes.json.agreements.find((a) => a.agreementCode === 'CNGD-2027-002');
  assert.equal(sub1.remainingPrincipalVnd, 90000000); // 50M opening + 40M IN
  assert.equal(sub1.interestOutVnd, 1500000);
  assert.equal(sub2.remainingPrincipalVnd, 40000000); // 30M opening + 15M OUT - 5M IN
});

// ============================================================================
// TC02: M14/M15 Suppliers Voucher Lot Metadata, Credit Offset J:M (preserve E) & M21 Public Hotel Fields
// ============================================================================
test('v6.11.77 [TC02] M14/M15 & M21: ops-suppliers exposes optional public checkInTime/checkOutTime/address/publicPhone, full M15 voucher lot counters, & Credit Offset J:M preserving E', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const suppliersMod = await importEsm('functions', 'api', 'ops-suppliers.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth);
  const env = makeEnv();
  const { founderJwt, lanAnhJwt } = await seedStandardActors(edgeAuth, plat);

  const postSup = async (jwt, body) => {
    const res = await suppliersMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-suppliers', jwt, body),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, json: await res.json() };
  };

  // 1. Create supplier with optional public hotel fields (and another without them -> empty, NEVER guessed 14:00/12:00!)
  const sup1 = await postSup(founderJwt, {
    action: 'create',
    supplier: {
      name: 'KOI Resort & Residence Da Nang',
      serviceType: 'hotel',
      region: 'Đà Nẵng',
      phone: '0901112222 (Internal sales desk)',
      publicPhone: '0236 396 8888',
      address: '11 Trường Sa, Ngũ Hành Sơn, Đà Nẵng',
      checkInTime: '15:00',
      checkOutTime: '12:00'
    }
  });
  assert.equal(sup1.status, 201);
  const code1 = sup1.json.supplier.supplierCode;
  assert.equal(sup1.json.supplier.publicPhone, '0236 396 8888');
  assert.equal(sup1.json.supplier.publicHotelPhone, '0236 396 8888');
  assert.equal(sup1.json.supplier.address, '11 Trường Sa, Ngũ Hành Sơn, Đà Nẵng');
  assert.equal(sup1.json.supplier.checkInTime, '15:00');
  assert.equal(sup1.json.supplier.checkOutTime, '12:00');

  const sup2 = await postSup(founderJwt, {
    action: 'create',
    supplier: {
      name: 'Hotel Without Times',
      serviceType: 'hotel',
      region: 'Hà Nội'
    }
  });
  assert.equal(sup2.status, 201);
  assert.equal(sup2.json.supplier.checkInTime, '', 'Must NOT guess 14:00 when unset');
  assert.equal(sup2.json.supplier.checkOutTime, '', 'Must NOT guess 12:00 when unset');

  // Update public hotel fields cleanly
  const upd1 = await postSup(founderJwt, {
    action: 'update',
    supplierCode: code1,
    patch: { checkInTime: '14:30', publicPhone: '0236 396 9999' }
  });
  assert.equal(upd1.status, 200);
  assert.equal(upd1.json.supplier.checkInTime, '14:30');
  assert.equal(upd1.json.supplier.publicPhone, '0236 396 9999');
  assert.equal(upd1.json.supplier.publicHotelPhone, '0236 396 9999');

  // List exposes all public fields without breaking existing callers
  const listSup = await postSup(founderJwt, { action: 'list' });
  assert.equal(listSup.status, 200);
  const found1 = listSup.json.suppliers.find((s) => s.supplierCode === code1);
  assert.equal(found1.publicPhone, '0236 396 9999');
  assert.equal(found1.address, '11 Trường Sa, Ngũ Hành Sơn, Đà Nẵng');
  assert.equal(found1.checkInTime, '14:30');

  // 2. M15 Import Supplier Vouchers with full lot fields & check 6-counter lotSummary
  const impV = await postSup(lanAnhJwt, {
    action: 'import_supplier_vouchers',
    dataEnv: 'pilot',
    supplierId: code1,
    supplierName: 'KOI Resort & Residence Da Nang',
    lotId: 'LOT-KOI-2027-Q1',
    voucherCategory: 'Deluxe Garden View',
    validFrom: '2027-01-01',
    validTo: '2027-12-31',
    purchasePriceVnd: 1800000,
    purchaseSource: 'Hợp đồng mua buôn 2027',
    purchasedQty: 5,
    receivedQty: 3,
    codes: ['VCH-KOI-001', 'VCH-KOI-002', 'VCH-KOI-003']
  });
  assert.equal(impV.status, 200);
  assert.equal(impV.json.importedCount, 3);
  assert.equal(impV.json.vouchers[0].lotId, 'LOT-KOI-2027-Q1');
  assert.equal(impV.json.vouchers[0].voucherCategory, 'Deluxe Garden View');
  assert.equal(impV.json.vouchers[0].validFrom, '2027-01-01');
  assert.equal(impV.json.vouchers[0].validTo, '2027-12-31');
  assert.equal(impV.json.vouchers[0].isSupplierVoucher, true);
  assert.equal(impV.json.vouchers[0].promoVoucherIsolated, true);

  const listV = await postSup(lanAnhJwt, { action: 'list_supplier_vouchers', dataEnv: 'pilot', supplierId: code1 });
  assert.equal(listV.status, 200);
  assert.equal(listV.json.lotSummary.purchasedQty, 5);
  assert.equal(listV.json.lotSummary.receivedQty, 3);
  assert.equal(listV.json.lotSummary.availableCount, 3);
  assert.equal(listV.json.lotSummary.promoVoucherIsolated, true);

  // 3. M15 Credit Offset Sheet 2027 dry-run preserves col E & writes ONLY J:M
  const dryCredit = await postSup(lanAnhJwt, {
    action: 'sync_supplier_credits_sheet_2027',
    dataEnv: 'pilot',
    dryRun: true,
    rows: [
      ['STT', 'Mã NCC', 'Tên NCC', 'Loại', 'Cột E gốc (giữ nguyên)', 'Số tiền 2027', 'Hạn dùng', 'Đơn gốc', 'Ghi chú'],
      ['1', code1, 'KOI Resort', 'Trả thừa / Hủy booking', 'Bảo lưu nguyên cột E', 15000000, '2027-12-31', 'TIMESBK001', 'Dư đầu kỳ 2027']
    ]
  });
  assert.equal(dryCredit.status, 200);
  assert.equal(dryCredit.json.preserveColE, true);
  assert.equal(dryCredit.json.colETouched, false);
  assert.equal(dryCredit.json.writeBackPreview[0].colEPreserved, true);
  assert.match(dryCredit.json.writeBackPreview[0].range, /J\d+:M\d+$/);
});

// ============================================================================
// TC03: M16 Reserve Fund Single Source (_QUY_DP_PHAN_BO_2027), Default Current Month & 3-Layer Report Link
// ============================================================================
test('v6.11.77 [TC03] M16 Reserve Fund: 0đ diff DP-YEP 20M, default current VN month, Chưa đặt ngân sách, & 3-layer Unified Report link (0% double-count)', async () => {
  const rfMod = await importEsm('functions', '_lib', 'reserveFund2027Engine.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  // 1. Default month = current Vietnam month (NEVER hardcoded 6!)
  const mar2027Ms = Date.UTC(2027, 2, 15, 5, 0, 0); // 2027-03-15
  const rfMar = rfMod.computeReserveFund2027Report({
    annualBudgets: { 'DP-DULICH': 120000000, 'DP-YEP': 20000000 },
    year: 2027,
    nowMs: mar2027Ms
  });
  assert.equal(rfMar.month, 3, 'Default month MUST be current VN month (3), NEVER hardcoded 6');
  assert.equal(rfMar.singleSourceTabName, '_QUY_DP_PHAN_BO_2027');
  // DP-YEP 20M: floor(20M/12) = 1,666,666 for T1..T11, T12 = 1,666,674 (EXACT 0đ diff with _QUY_DP_PHAN_BO_2027!)
  assert.equal(rfMar.byCode['DP-YEP'].monthlyPlan[0], 1666666);
  assert.equal(rfMar.byCode['DP-YEP'].monthlyPlan[11], 1666674);
  assert.equal(rfMar.byCode['DP-YEP'].monthlyPlan.reduce((a, b) => a + b, 0), 20000000);
  assert.equal(rfMar.byCode['DP-YEP'].monthlyAccrual, 1666666);
  assert.equal(rfMar.byCode['DP-YEP'].accruedYtd, 1666666 * 3);
  // Unbudgeted funds show 'Chưa đặt ngân sách' (NEVER fake 0)
  assert.equal(rfMar.byCode['DP-THUONG'].budgetConfigured, false);
  assert.equal(rfMar.byCode['DP-THUONG'].annualBudget, null);
  assert.equal(rfMar.byCode['DP-THUONG'].budgetStatusLabel, 'Chưa đặt ngân sách');
  assert.equal(rfMar.byCode['DP-THUONG'].annualBudgetDisplay, 'Chưa đặt ngân sách');

  // 2. Sheet sync plan links QUỸ DỰ PHÒNG!D5:E... directly to _QUY_DP_PHAN_BO_2027!H:S (0 mutation B2)
  const plan = rfMod.buildReserveFundSheetSyncPlan({
    funds: [
      { code: 'DP-DULICH', label: 'Du lịch nhân sự', annualBudget: 120000000, fromMonth: 1, toMonth: 12 },
      { code: 'DP-YEP', label: 'YEP / Tổng kết năm', annualBudget: 20000000, fromMonth: 1, toMonth: 12 }
    ],
    year: 2027
  });
  assert.equal(plan.mutatedSheetB2, false);
  assert.ok(plan.mainFormulaRange.includes('D5:E'));
  assert.ok(plan.mainFormulasMatrix[1][0].includes("INDEX('_QUY_DP_PHAN_BO_2027'!$H3:$S3,1,$B$2)"));
  assert.ok(plan.statementAmFormula.includes('$A$5:$A$100'));

  // 3. 3-Layer Reserve Fund Link in computeUnifiedSummaryReport (0% double-deduction in Cashflow, P&L & 1% Lan Anh!)
  const rep = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    office: 'ALL',
    mode: 'compare',
    orders: [
      {
        orderCode: 'TIMESBK-RF-01',
        status: 'confirmed',
        bookingDate: '2027-01-05',
        checkIn: '2027-01-10',
        checkOut: '2027-01-12',
        branchCode: 'VPĐN',
        totalReceivable: 100000000,
        totalNet: 60000000,
        totalPayable: 60000000
      }
    ],
    vouchers: [
      {
        voucherId: 'PT-RF-01',
        voucherType: 'PT',
        direction: 'IN',
        orderCode: 'TIMESBK-RF-01',
        branchCode: 'VPĐN',
        amount: 100000000,
        statementDate: '2027-01-06',
        accountGroup: 'COMPANY_BANK',
        isReconciled: true,
        isVerified: true
      },
      {
        voucherId: 'PC-RF-01',
        voucherType: 'PC',
        direction: 'OUT',
        orderCode: 'TIMESBK-RF-01',
        branchCode: 'VPĐN',
        amount: 60000000,
        actualPaidVnd: 60000000,
        status: 'paid',
        isPaid: true,
        isReconciled: true,
        isVerified: true,
        linkedBankTxId: 'GD_SUP_01',
        statementDate: '2027-01-07',
        accountGroup: 'COMPANY_BANK',
        category30: 'THANH_TOAN_NCC'
      },
      // Verified bank debit for Reserve Fund DP-DULICH: 4,000,000đ
      {
        voucherId: 'PC-DP-01',
        voucherNo: 'PC-DP-01',
        voucherType: 'PC',
        direction: 'OUT',
        reconcileCategory30: 'QUY_DU_PHONG',
        reserveFundCode: 'DP-DULICH',
        branchCode: 'HQ',
        amount: 4000000,
        actualPaidVnd: 4000000,
        status: 'paid',
        isPaid: true,
        isReconciled: true,
        isVerified: true,
        linkedBankTxId: 'GD_DP_01',
        statementDate: '2027-01-15',
        accountGroup: 'COMPANY_BANK'
      }
    ],
    reserveFundBudgets: { 'DP-DULICH': 120000000, 'DP-YEP': 20000000 }
  });

  // Operating profit before reserve = 100M - 60M = 40M
  // RF_plan T1 = 10,000,000 (DP-DULICH) + 1,666,666 (DP-YEP) = 11,666,666
  // RF_actual T1 = 4,000,000 (verified bank debit)
  assert.equal(rep.reserveFundLink.managementAccrualVnd, 11666666);
  assert.equal(rep.reserveFundLink.actualReserveOutVnd, 4000000);
  assert.equal(rep.reserveFundLink.actualReserveNetVnd, 4000000);
  assert.equal(rep.reserveFundLink.yearEndReserveVarianceVnd, 11666666 - 4000000);
  // Cashflow includes 60M supplier + 4M RF_actual = 64M ONCE (NEVER 68M and NEVER includes 11.66M plan!)
  assert.equal(rep.cashflowByAccount.total.outVnd, 64000000, 'Cashflow out must count RF_actual ONCE (0% double-count)');
  assert.equal(rep.reserveFundLink.cashflowAlreadyIncludesReserveActual, true);
  assert.equal(rep.reserveFundLink.additionalCashflowReserveDeltaVnd, 0);
  // Projected P&L deducts ONLY RF_plan (40M - 11,666,666 = 28,333,334), NEVER both!
  const g7 = rep.groups.find((g) => g.id === 'GROUP_VII_COMPANY_NET_PL');
  assert.equal(g7.projected.TOTAL, 40000000 - 11666666);
  // Actual P&L deducts ONLY RF_actual (40M - 4,000,000 = 36,000,000), NEVER both!
  assert.equal(g7.actual.TOTAL, 36000000);
  // Separate plan/actual sub-rows
  const subAccrual = g7.subRows.find((s) => s.key === 'reserve_fund_accrual');
  const subActual = g7.subRows.find((s) => s.key === 'reserve_fund_actual_spend');
  assert.equal(subAccrual.projected.TOTAL, 11666666);
  assert.equal(subAccrual.actual.TOTAL, null);
  assert.equal(subActual.actual.TOTAL, 4000000);
  assert.equal(subActual.projected.TOTAL, null);
  // Lan Anh 1% bonus base = 36,000,000 -> 360,000 (0% double-deduction!)
  assert.equal(rep.reserveFundLink.lanAnhBonus.baseVnd, 36000000);
  assert.equal(rep.reserveFundLink.lanAnhBonus.bonusVnd, 360000);
  assert.equal(rep.reserveFundLink.lanAnhBonus.doubleDeductionPrevented, true);
  // Unconfigured fund inside reserveFundLink.byFund shows 'Chưa đặt ngân sách'
  const unconf = rep.reserveFundLink.byFund.find((f) => f.code === 'DP-THUONG');
  assert.equal(unconf.budgetStatusLabel, 'Chưa đặt ngân sách');
  assert.equal(unconf.periodAccrualVnd, null);
});

// ============================================================================
// TC04: M07 GROUP_II_COSTS Drilldown Thực tế & M10 save_kpi_targets (NV005 + kpiVersion/snapshotHistory)
// ============================================================================
test('v6.11.77 [TC04] M07 GROUP_II_COSTS drilldown in actual mode has 0 pending PCs; M10 save_kpi_targets opens NV005 Lan Anh + kpiVersion/snapshotHistory + explicit copyFromYm', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  // 1. M07: GROUP_II_COSTS drilldown in 'actual' mode MUST NEVER include unpaid/pending/UNC PCs!
  const repActual = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    office: 'ALL',
    mode: 'actual',
    orders: [],
    vouchers: [
      {
        voucherId: 'PC-PENDING-01',
        voucherNo: 'PC0001',
        voucherType: 'PC',
        direction: 'OUT',
        voucherScope: 'operating_expense',
        opexGroup: 'OPEX_OFFICE',
        reconcileCategory30: 'VAN_PHONG_DICH_VU',
        branchCode: 'VPPT',
        amount: 31754000,
        actualPaidVnd: 0,
        remainingToPayVnd: 31754000,
        voucherDate: '2027-01-10',
        status: 'approved_pending_transfer',
        disbursementStatus: 'approved_pending_transfer',
        waitingBankStatement: true,
        isReconciled: false,
        isPaid: false,
        isVerified: false,
        uncSent: true
      },
      {
        voucherId: 'PC-PAID-02',
        voucherNo: 'PC0002',
        voucherType: 'PC',
        direction: 'OUT',
        voucherScope: 'operating_expense',
        opexGroup: 'OPEX_OFFICE',
        reconcileCategory30: 'VAN_PHONG_DICH_VU',
        branchCode: 'VPPT',
        amount: 5000000,
        actualPaidVnd: 5000000,
        remainingToPayVnd: 0,
        voucherDate: '2027-01-10',
        statementDate: '2027-01-12',
        linkedBankTxId: 'GD_PAID_02',
        status: 'paid',
        isReconciled: true,
        isPaid: true,
        isVerified: true
      }
    ]
  });

  assert.equal(repActual.drilldownByGroup.GROUP_II_COSTS.length, 1, 'Actual mode GROUP_II_COSTS drilldown MUST contain ONLY verified paid PC0002');
  assert.equal(repActual.drilldownByGroup.GROUP_II_COSTS[0].voucherNo, 'PC0002');
  assert.equal(repActual.drilldownByGroup.GROUP_II_COSTS.some((r) => r.voucherNo === 'PC0001'), false, 'Pending PC0001 MUST NOT appear in actual drilldown');
  assert.equal(repActual.drilldownByGroup.GROUP_II_COSTS_REMAINING_PAYABLE.length, 1);
  assert.equal(repActual.drilldownByGroup.GROUP_II_COSTS_REMAINING_PAYABLE[0].voucherNo, 'PC0001');
  const g2 = repActual.groups.find((g) => g.id === 'GROUP_II_COSTS');
  const drillSumActual = repActual.drilldownByGroup.GROUP_II_COSTS.reduce((s, r) => s + r.paidVnd, 0);
  assert.equal(drillSumActual, g2.actual.TOTAL, 'Drilldown sum MUST equal GROUP_II_COSTS.actual.TOTAL');

  // 2. M10: save_kpi_targets allows NV005 Lan Anh, tracks kpiVersion & snapshotHistory, supports explicit copyFromYm, blocks Sales/NV007
  edgeAuth.clearEdgeAuthCachesForTest();
  const plat = makeMockPlatform(edgeAuth);
  const env = makeEnv();
  const { founderJwt, lanAnhJwt, nv007Jwt, salesJwt } = await seedStandardActors(edgeAuth, plat);

  const postRep = async (jwt, body) => {
    const res = await reportsMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwt, body),
      env,
      fetcher: plat.fetcher
    });
    return { status: res.status, json: await res.json() };
  };

  // Sales & NV007 blocked 403
  for (const blockedJwt of [salesJwt, nv007Jwt]) {
    const r = await postRep(blockedJwt, {
      action: 'save_kpi_targets',
      dataEnv: 'pilot',
      periodYm: '2027-01',
      skipSheetWriteback: true,
      targets: [{ staffId: 'NV016', branchCode: 'VPĐN', kpiTargetVnd: 100000000 }]
    });
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'KPI_TARGET_WRITE_FORBIDDEN');
  }

  // NV005 Lan Anh saves v1 for 2027-01 -> 200 OK, kpiVersion: 1, snapshotHistory length 1
  const saveV1 = await postRep(lanAnhJwt, {
    action: 'save_kpi_targets',
    dataEnv: 'pilot',
    periodYm: '2027-01',
    skipSheetWriteback: true,
    targets: [{ staffId: 'NV016', staffName: 'Sales A', branchCode: 'VPĐN', kpiTargetVnd: 120000000 }],
    note: 'Lan Anh nhập chỉ tiêu T1/2027'
  });
  assert.equal(saveV1.status, 200, JSON.stringify(saveV1.json));
  assert.equal(saveV1.json.kpiVersion, 1);
  assert.equal(saveV1.json.snapshotHistory.length, 1);
  assert.equal(saveV1.json.source, 'accountant_general_manual');
  assert.equal(saveV1.json.editedByAccountantGeneral, true);

  // Founder updates v2 for 2027-01 -> kpiVersion: 2, snapshotHistory length 2
  const saveV2 = await postRep(founderJwt, {
    action: 'save_kpi_targets',
    dataEnv: 'pilot',
    periodYm: '2027-01',
    skipSheetWriteback: true,
    targets: [{ staffId: 'NV016', staffName: 'Sales A', branchCode: 'VPĐN', kpiTargetVnd: 150000000 }],
    note: 'Founder điều chỉnh chỉ tiêu T1/2027'
  });
  assert.equal(saveV2.status, 200);
  assert.equal(saveV2.json.kpiVersion, 2);
  assert.equal(saveV2.json.snapshotHistory.length, 2);
  assert.equal(saveV2.json.source, 'founder_manual');

  // Explicit copyFromYm copies 2027-01 -> 2027-02
  const copyRes = await postRep(lanAnhJwt, {
    action: 'save_kpi_targets',
    dataEnv: 'pilot',
    periodYm: '2027-02',
    copyFromYm: '2027-01',
    skipSheetWriteback: true
  });
  assert.equal(copyRes.status, 200);
  assert.equal(copyRes.json.copiedFromYm, '2027-01');
  assert.equal(copyRes.json.targets.NV016.kpiTargetVnd, 150000000);
  assert.equal(copyRes.json.kpiVersion, 1);
});

// ============================================================================
// TC05: M17 Lan Anh Monthly Report — 4 Date Axes, Year-2001 Guard, Prepaid Allocation & V3-V10 across Month/Quarter/Year
// ============================================================================
test('v6.11.77 [TC05] M17 Monthly Report: 4 independent date axes, year-2001 checkOut guard, prepaid allocationSchedule, & V6=V3-V4 / V7=V3-V4-V5 / V8=V9+V10 across Month/Quarter/Year', async () => {
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  const orders = [
    // Order 1: Completed & fully collected in Jan 2027
    {
      orderCode: 'TIMESBK-M17-01',
      status: 'confirmed',
      bookingDate: '2027-01-05',
      checkIn: '2027-01-10',
      checkOut: '2027-01-12',
      branchCode: 'VPĐN',
      totalReceivable: 10000000,
      actualReceived: 10000000,
      totalNet: 8000000,
      totalPayable: 8000000
    },
    // Order 2: Placeholder checkOut <= 2001 -> MUST be flagged as invalid placeholder & counted in V5 (NOT completed!)
    {
      orderCode: 'TIMESBK-M17-2001',
      status: 'confirmed',
      bookingDate: '2027-01-08',
      checkIn: '2027-01-20',
      checkOut: '2001-01-01',
      branchCode: 'VPĐN',
      totalReceivable: 12000000,
      actualReceived: 4000000,
      totalNet: 9000000,
      totalPayable: 9000000
    },
    // Order 3: Cancelled in Jan 2027 -> counted in V3 & V4, excluded from V6 active orders!
    {
      orderCode: 'TIMESBK-M17-CAN',
      status: 'cancelled',
      bookingDate: '2027-01-09',
      checkIn: '2027-01-15',
      checkOut: '2027-01-17',
      branchCode: 'VPĐN',
      totalReceivable: 5000000,
      totalNet: 4000000
    },
    // Order 4: Booked in Feb 2027 (same Q1 & Year 2027)
    {
      orderCode: 'TIMESBK-M17-FEB',
      status: 'confirmed',
      bookingDate: '2027-02-02',
      checkIn: '2027-02-10',
      checkOut: '2027-02-12',
      branchCode: 'VPHN',
      totalReceivable: 20000000,
      actualReceived: 20000000,
      totalNet: 15000000,
      totalPayable: 15000000
    }
  ];

  const vouchers = [
    // Prepaid 12-month SMS/rent expense paid in Jan (24M), allocated 2M/month across 2027-01..2027-12
    {
      voucherId: 'PC-PREPAID-12M',
      voucherNo: 'PC0100',
      voucherType: 'PC',
      direction: 'OUT',
      voucherScope: 'operating_expense',
      opexGroup: 'OPEX_OFFICE',
      reconcileCategory30: 'THUE_VAN_PHONG',
      branchCode: 'HQ',
      amount: 24000000,
      actualPaidVnd: 24000000,
      status: 'paid',
      isPaid: true,
      isReconciled: true,
      isVerified: true,
      linkedBankTxId: 'GD_PREPAID_1',
      statementDate: '2027-01-05',
      benefitMonth: '2027-01',
      allocationSchedule: Array.from({ length: 12 }, (_, idx) => ({
        periodIndex: idx + 1,
        ym: `2027-${String(idx + 1).padStart(2, '0')}`,
        amount: 2000000
      }))
    }
  ];

  const repMonth = reportsMod.computeUnifiedSummaryReport({ periodType: 'month', periodKey: '2027-01', orders, vouchers, mode: 'compare' });
  const repQuarter = reportsMod.computeUnifiedSummaryReport({ periodType: 'quarter', periodKey: '2027-Q1', orders, vouchers, mode: 'compare' });
  const repYear = reportsMod.computeUnifiedSummaryReport({ periodType: 'year', periodKey: '2027', orders, vouchers, mode: 'compare' });

  // 4 date axes + year-2001 placeholder guard
  assert.deepEqual(repMonth.dateAxesModel.axes, ['bookingDate/kpiPeriod', 'serviceCompletionDate', 'bankTxDate', 'expensePeriod']);
  assert.equal(repMonth.dataChecks.invalidPlaceholderCheckOutCount, 1);
  assert.equal(repMonth.dataChecks.invalidPlaceholderCheckOutOrders[0].orderCode, 'TIMESBK-M17-2001');
  assert.ok(repMonth.dataChecks.warnings.some((w) => w.code === 'INVALID_PLACEHOLDER_CHECKOUT_DATE'));
  const badOrderDrill = repMonth.drilldownByGroup.GROUP_V_TOTAL_ORDERS.find((r) => r.orderCode === 'TIMESBK-M17-2001');
  assert.equal(badOrderDrill.dateAxes.serviceCompletionDate, '', 'Placeholder 2001 checkOut MUST be cleared to empty string');
  assert.equal(badOrderDrill.dateAxes.hasInvalidCheckOutPlaceholder, true);

  // Prepaid allocation schedule across Month (2M), Quarter (6M), Year (24M)
  assert.equal(repMonth.expensePeriodSummary.prepaidAllocatedTotalVnd, 2000000);
  assert.equal(repQuarter.expensePeriodSummary.prepaidAllocatedTotalVnd, 6000000);
  assert.equal(repYear.expensePeriodSummary.prepaidAllocatedTotalVnd, 24000000);

  // Algebraic identities V6=V3-V4, V7=V3-V4-V5, V8=V9+V10 hold identically across Month / Quarter / Year!
  for (const [label, r] of [['Month', repMonth], ['Quarter', repQuarter], ['Year', repYear]]) {
    assert.equal(r.v3ToV10.identitiesHold, true, `${label}: V3..V10 identities must hold across all 5 office cols`);
    const t = r.v3ToV10.total;
    assert.equal(t.v6, t.v3 - t.v4, `${label}: V6 === V3 - V4`);
    assert.equal(t.v7, t.v3 - t.v4 - t.v5, `${label}: V7 === V3 - V4 - V5`);
    assert.equal(t.v8, t.v9 + t.v10, `${label}: V8 === V9 + V10`);
  }
  // Exact counts for Jan 2027: V3=3 (2 active + 1 cancelled), V4=1, V6=2, V5=1 (2001 placeholder), V7=1, V9=1, V10=1, V8=2
  assert.equal(repMonth.v3ToV10.total.v3, 3);
  assert.equal(repMonth.v3ToV10.total.v4, 1);
  assert.equal(repMonth.v3ToV10.total.v6, 2);
  assert.equal(repMonth.v3ToV10.total.v5, 1);
  assert.equal(repMonth.v3ToV10.total.v7, 1);
  assert.equal(repMonth.v3ToV10.total.v9, 1);
  assert.equal(repMonth.v3ToV10.total.v10, 1);
  assert.equal(repMonth.v3ToV10.total.v8, 2);
  // Quarter Q1 includes Feb order: V3=4, V4=1, V6=3, V5=1, V7=2, V9=2, V10=1, V8=3
  assert.equal(repQuarter.v3ToV10.total.v3, 4);
  assert.equal(repQuarter.v3ToV10.total.v6, 3);
  assert.equal(repQuarter.v3ToV10.total.v7, 2);
  assert.equal(repYear.v3ToV10.total.v3, 4);
  assert.equal(repYear.v3ToV10.total.v6, 3);
});
