'use strict';

/**
 * Times Travel CTV v6.11.46 (The 32 Batch 1 — Wave 1 w1-reports-kpi-api)
 * Comprehensive RS256 Edge API & Unit Test Suite for:
 *   - functions/api/ops-reports.js (M08 4-source Mau 6 + statementDate + fsRunQuery + debtScopeNote;
 *     M03 4-gate dynamic KPI 0% hardcode + 2-way Row-68 col E sync + Firestore-First Sheet-Second + Zero-Wipe)
 *   - functions/api/ops-commissions.js (M05 isTestData exclusion + M03 overall KPI formula)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

function makeRsa(kid = 'kid-v61146-t32-w1-rep') {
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

function makeReq(endpoint, token, body, extraHeaders = {}) {
  return new Request(`https://ctv.timestravel.vn${endpoint}`, {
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

function makeEnv(pem, extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'edge@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    SESSION_HMAC_SECRET: 'v61146-t32-reports-kpi-secret',
    ...extra
  };
}

function makeMockPlatform(edgeAuth, pubJwk, { supportRunQuery = true } = {}) {
  const docs = new Map();
  const fsCalls = [];
  const sheetsCalls = [];
  const gsheetState = {
    sheetsMetaByFile: new Map(),
    valuesByFileAndRange: new Map(),
    forcedReadStatus: 0,
    forcedWriteStatus: 0,
    batchUpdateBodies: [],
    appendBodies: []
  };
  let txSeq = 1;
  const projectPrefix = 'projects/timestravelctv/databases/(default)/documents/';

  const setDoc = (rel, data) => docs.set(rel, structuredClone(data));
  const getDoc = (rel) => (docs.has(rel) ? structuredClone(docs.get(rel)) : null);
  const delDoc = (rel) => docs.delete(rel);

  function toFsDoc(relPath, obj) {
    const fields = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: projectPrefix + relPath,
      fields,
      updateTime: '2027-01-20T10:00:00Z'
    };
  }

  function relPath(full) {
    return full.startsWith(projectPrefix) ? full.slice(projectPrefix.length) : full;
  }

  function applyFieldFilter(docData, filter) {
    if (!filter || !filter.field?.fieldPath) return true;
    const fp = filter.field.fieldPath;
    const op = String(filter.op || 'EQUAL').toUpperCase();
    const expected = edgeAuth.parseFirestoreDoc({ fields: { v: filter.value } })?.v;
    const actual = docData?.[fp];
    if (op === 'EQUAL') return String(actual ?? '') === String(expected ?? '');
    if (op === 'IN' && Array.isArray(expected)) return expected.map(String).includes(String(actual ?? ''));
    return true;
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v61146-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }

    if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) {
      const reqBody = init.body ? JSON.parse(init.body) : null;
      sheetsCalls.push({ url, method, body: reqBody });
      const m = url.match(/\/spreadsheets\/([^/?:]+)/);
      const sid = m ? decodeURIComponent(m[1]) : '';

      if (method === 'POST' && url.includes('/values:batchUpdate')) {
        if (gsheetState.forcedWriteStatus) {
          return new Response(JSON.stringify({ error: { code: gsheetState.forcedWriteStatus } }), { status: gsheetState.forcedWriteStatus });
        }
        gsheetState.batchUpdateBodies.push(reqBody);
        return new Response(JSON.stringify({ totalUpdatedCells: (reqBody?.data || []).length }), { status: 200 });
      }
      if (method === 'POST' && url.includes(':append')) {
        if (gsheetState.forcedWriteStatus) {
          return new Response(JSON.stringify({ error: { code: gsheetState.forcedWriteStatus } }), { status: gsheetState.forcedWriteStatus });
        }
        gsheetState.appendBodies.push({ url, body: reqBody });
        return new Response(JSON.stringify({ updates: { updatedRows: (reqBody?.values || []).length } }), { status: 200 });
      }
      if (url.includes('/values/')) {
        if (gsheetState.forcedReadStatus) {
          return new Response(JSON.stringify({ error: { code: gsheetState.forcedReadStatus } }), { status: gsheetState.forcedReadStatus });
        }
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
      if (gsheetState.forcedReadStatus) {
        return new Response(JSON.stringify({ error: { code: gsheetState.forcedReadStatus } }), { status: gsheetState.forcedReadStatus });
      }
      const sheets = gsheetState.sheetsMetaByFile.get(sid) || [];
      return new Response(JSON.stringify({ spreadsheetId: sid, sheets }), { status: 200 });
    }

    if (url.includes('firestore.googleapis.com')) {
      fsCalls.push({ url, method });
    }

    if (url.endsWith(':runQuery') && method === 'POST') {
      if (!supportRunQuery) {
        return new Response(JSON.stringify({ error: 'RUN_QUERY_DISABLED' }), { status: 404 });
      }
      const body = JSON.parse(init.body || '{}');
      const sq = body.structuredQuery || {};
      const col = sq.from?.[0]?.collectionId || '';
      const limit = Number(sq.limit) || 2000;
      const filter = sq.where?.fieldFilter || null;
      const out = [];
      const pfx = `${col}/`;
      for (const [k, v] of docs.entries()) {
        if (!k.startsWith(pfx) || k.slice(pfx.length).includes('/')) continue;
        if (!applyFieldFilter(v, filter)) continue;
        out.push({ document: toFsDoc(k, v) });
        if (out.length >= limit) break;
      }
      return new Response(JSON.stringify(out), { status: 200 });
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
        const rel = relPath(full);
        return docs.has(rel) ? { found: toFsDoc(rel, docs.get(rel)) } : { missing: full };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update?.name) {
          const rel = relPath(w.update.name);
          const parsed = edgeAuth.parseFirestoreDoc(w.update) || {};
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = { ...docs.get(rel) };
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        } else if (w.delete) {
          docs.delete(relPath(w.delete));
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

  return { docs, fsCalls, sheetsCalls, gsheetState, setDoc, getDoc, delDoc, fetcher };
}

async function seedStandardActors(edgeAuth, plat, pem, kid, { dataEnv = 'live' } = {}) {
  plat.setDoc('ops_system_config/default', { activeDataEnv: dataEnv, financeLiveConfig: {} });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Founder',
    staffId: 'NV001',
    staffRole: 'super_admin',
    branchCode: 'HQ',
    active: true
  });
  plat.setDoc('portal_admins/kt@timestravel.vn', {
    email: 'kt@timestravel.vn',
    name: 'Lan Anh',
    staffId: 'NV005',
    staffRole: 'accountant_general',
    branchCode: 'HQ',
    active: true,
    permissions: { ops_access: true, ops_finance: true, ops_commissions: true }
  });
  plat.setDoc('portal_admins/mgr@timestravel.vn', {
    email: 'mgr@timestravel.vn',
    name: 'Kieu Giang',
    staffId: 'NV013',
    staffRole: 'manager',
    branchCode: 'VPĐN',
    branch: 'Đà Nẵng',
    active: true
  });
  plat.setDoc('portal_admins/sales16@timestravel.vn', {
    email: 'sales16@timestravel.vn',
    name: 'Sales 16',
    staffId: 'NV016',
    staffRole: 'sales',
    branchCode: 'VPĐN',
    branch: 'Đà Nẵng',
    active: true
  });

  return {
    founderJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u-f', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true }),
    accJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u-la', email: 'kt@timestravel.vn', role: 'accountant_general' }),
    mgrJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u-m', email: 'mgr@timestravel.vn', role: 'manager' }),
    salesJwt: await mintJwt(edgeAuth, pem, kid, { uid: 'u-s', email: 'sales16@timestravel.vn', role: 'sales' })
  };
}

test('T32 W1 [TC01] M08 finance_dashboard: 4 fundAccountGroups (2k/3k/5k/7k=17k, remove NTS -> 0 & 12k), strict statementDate filter, poison & isTestData exclusions', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk, { supportRunQuery: true });
  const env = makeEnv(pem);
  const { founderJwt, accJwt } = await seedStandardActors(edgeAuth, plat, pem, kid, { dataEnv: 'live' });

  // Order with checkIn in 2027-02 (different month!) whose deposit landed on statementDate 2027-01-12
  plat.setDoc('ops_orders/TIMESBK2701', {
    orderCode: 'TIMESBK2701',
    dataEnv: 'live',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales16@timestravel.vn',
    checkIn: '2027-02-20',
    bookedDate: '2026-12-28',
    totalReceivable: 10000000,
    actualReceived: 2000,
    totalNet: 7000000,
    totalPayable: 7000000,
    actualPaid: 0,
    orderProfit: 3000000,
    netMissingCount: 0
  });
  // Order in 2027-01 with customer & supplier debt
  plat.setDoc('ops_orders/TIMESBK2702', {
    orderCode: 'TIMESBK2702',
    dataEnv: 'live',
    status: 'confirmed',
    branchCode: 'VPĐN',
    salesEmail: 'sales16@timestravel.vn',
    checkIn: '2027-01-18',
    bookedDate: '2027-01-05',
    totalReceivable: 50000000,
    actualReceived: 20000000,
    totalNet: 35000000,
    totalPayable: 35000000,
    actualPaid: 10000000,
    orderProfit: 15000000,
    netMissingCount: 0
  });
  // Draft order & Test order -> MUST be excluded from real debt & PnL
  plat.setDoc('ops_orders/TIMESBK_DRAFT', {
    orderCode: 'TIMESBK_DRAFT',
    dataEnv: 'live',
    status: 'draft',
    branchCode: 'VPĐN',
    checkIn: '2027-01-18',
    totalReceivable: 99000000,
    actualReceived: 0,
    totalNet: 70000000,
    totalPayable: 70000000,
    actualPaid: 0
  });
  plat.setDoc('ops_orders/TIMESBK_TEST', {
    orderCode: 'TIMESBK_TEST',
    dataEnv: 'live',
    status: 'confirmed',
    isTestData: true,
    branchCode: 'VPĐN',
    checkIn: '2027-01-19',
    totalReceivable: 88000000,
    actualReceived: 4000,
    totalNet: 60000000,
    totalPayable: 60000000,
    actualPaid: 0,
    orderProfit: 28000000
  });

  // 4 verified bank receipts in 2027-01: 2.000 / 3.000 / 5.000 / 7.000 -> total 17.000
  plat.setDoc('ops_vouchers_cash/PT_COMP', {
    voucherNo: 'PT0001', voucherType: 'PT', status: 'confirmed', dataEnv: 'live',
    orderCode: 'TIMESBK2701', // checkIn is 2027-02, MUST still count in 2027-01 via statementDate!
    fundAccountGroup: 'COMPANY_BANK', amount: 2000, statementDate: '2027-01-12', bankTxId: 'TX_C1', isVerified: true
  });
  plat.setDoc('ops_vouchers_cash/PT_PL', {
    voucherNo: 'PT0002', voucherType: 'PT', status: 'confirmed', dataEnv: 'live',
    fundAccountGroup: 'PL_ACCOUNT', amount: 3000, statementDate: '2027-01-13', bankTxId: 'TX_P1', isVerified: true
  });
  plat.setDoc('ops_vouchers_cash/PT_NTS', {
    voucherNo: 'PT0003', voucherType: 'PT', status: 'confirmed', dataEnv: 'live',
    fundAccountGroup: 'NTS_ACCOUNT', amount: 5000, statementDate: '2027-01-14', bankTxId: 'TX_N1', isVerified: true
  });
  plat.setDoc('ops_vouchers_cash/PT_OTHER', {
    voucherNo: 'PT0004', voucherType: 'PT', status: 'confirmed', dataEnv: 'live',
    fundAccountGroup: 'OTHER_SOURCE', amount: 7000, statementDate: '2027-01-15', bankTxId: 'TX_O1', isVerified: true
  });
  // Verified bank payment PC in PL_ACCOUNT = 1.500
  plat.setDoc('ops_vouchers_cash/PC_PL_PAID', {
    voucherNo: 'PC0001', voucherType: 'PC', status: 'paid', disbursementStatus: 'matched_paid', dataEnv: 'live',
    fundAccountGroup: 'PL_ACCOUNT', amount: 1500, statementDate: '2027-01-16', linkedBankTxId: 'TX_P_OUT', waitingBankStatement: false
  });

  // Poison records that MUST ALL be excluded from confirmedCashIn / confirmedCashOut:
  plat.setDoc('ops_vouchers_cash/PTC_NOISE', {
    voucherNo: 'PTC0001', voucherType: 'PTC', status: 'pending', dataEnv: 'live',
    fundAccountGroup: 'COMPANY_BANK', amount: 99000, statementDate: '2027-01-12'
  });
  plat.setDoc('ops_vouchers_cash/CQ_NOISE', {
    voucherNo: 'CQ0001', voucherType: 'CQ', status: 'confirmed', dataEnv: 'live',
    fundAccountGroup: 'COMPANY_BANK', amount: 88000, statementDate: '2027-01-12', bankTxId: 'TX_CQ'
  });
  plat.setDoc('ops_vouchers_cash/OFFSET_NOISE', {
    voucherNo: 'PC0002', voucherType: 'PC', status: 'paid', dataEnv: 'live',
    fundAccountGroup: 'SUPPLIER_FUND_OFFSET', amount: 77000, statementDate: '2027-01-12', bankTxId: 'TX_OFF'
  });
  plat.setDoc('ops_vouchers_cash/PAYREQ_NOISE', {
    voucherNo: 'PC0003', voucherType: 'PC', recordKind: 'payment_request', status: 'confirmed', dataEnv: 'live',
    fundAccountGroup: 'COMPANY_BANK', amount: 66000, statementDate: '2027-01-12', bankTxId: 'TX_PR'
  });
  plat.setDoc('ops_vouchers_cash/ADV_NOISE', {
    voucherNo: 'PC0004', voucherType: 'PC', recordKind: 'advance_request', status: 'confirmed', dataEnv: 'live',
    fundAccountGroup: 'COMPANY_BANK', amount: 55000, statementDate: '2027-01-12', bankTxId: 'TX_ADV'
  });
  plat.setDoc('ops_vouchers_cash/WAITING_STMT', {
    voucherNo: 'PC0005', voucherType: 'PC', status: 'approved_pending_transfer', waitingBankStatement: true, dataEnv: 'live',
    fundAccountGroup: 'COMPANY_BANK', amount: 44000, voucherDate: '2027-01-12'
  });
  plat.setDoc('ops_vouchers_cash/VOIDED_NOISE', {
    voucherNo: 'PT0099', voucherType: 'PT', status: 'voided', dataEnv: 'live',
    fundAccountGroup: 'COMPANY_BANK', amount: 33000, statementDate: '2027-01-12', bankTxId: 'TX_V'
  });
  plat.setDoc('ops_vouchers_cash/FEB_STMT', {
    voucherNo: 'PT0100', voucherType: 'PT', status: 'confirmed', dataEnv: 'live',
    orderCode: 'TIMESBK2702', // order checkIn is 2027-01, but statementDate is 2027-02 -> MUST NOT appear in 2027-01!
    fundAccountGroup: 'COMPANY_BANK', amount: 22000, statementDate: '2027-02-02', bankTxId: 'TX_FEB', isVerified: true
  });
  plat.setDoc('ops_vouchers_cash/PT_TEST_1001', {
    voucherNo: 'PT1001', voucherType: 'PT', status: 'confirmed', isTestData: true, dataEnv: 'live',
    fundAccountGroup: 'COMPANY_BANK', amount: 4000, statementDate: '2027-01-15', bankTxId: 'TX_TEST', isVerified: true
  });

  // 1. ALL = 17.000 IN, 1.500 OUT, net 15.500 (0 noise, 0 Feb statementDate, 0 isTestData)
  const callDash = async (jwt, extra = {}, headers = {}) => {
    const res = await reportsMod.onRequestPost({
      request: makeReq('/api/ops-reports', jwt, {
        action: 'finance_dashboard',
        dataEnv: 'live',
        periodMode: 'month',
        month: '2027-01',
        ...extra
      }, headers),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 200);
    return res.json();
  };

  const allJson = await callDash(founderJwt, { fundAccountGroup: 'ALL' });
  assert.equal(allJson.fundAccountGroup, 'ALL');
  assert.equal(allJson.confirmedCashFlow.confirmedCashIn, 17000);
  assert.equal(allJson.confirmedCashFlow.actualReceived, 17000);
  assert.equal(allJson.confirmedCashFlow.confirmedCashOut, 1500);
  assert.equal(allJson.confirmedCashFlow.actualPaid, 1500);
  assert.equal(allJson.confirmedCashFlow.netCashFlow, 15500);
  assert.equal(allJson.confirmedCashFlow.dateBasis, 'statement_tx_date');

  // 2. Filter each of 4 real sources individually
  assert.equal((await callDash(founderJwt, { fundAccountGroup: 'COMPANY_BANK' })).confirmedCashFlow.confirmedCashIn, 2000);
  const plJson = await callDash(founderJwt, { fundAccountGroup: 'PL_ACCOUNT' });
  assert.equal(plJson.confirmedCashFlow.confirmedCashIn, 3000);
  assert.equal(plJson.confirmedCashFlow.confirmedCashOut, 1500);
  assert.equal(plJson.confirmedCashFlow.netCashFlow, 1500);
  assert.equal((await callDash(founderJwt, { fundAccountGroup: 'NTS_ACCOUNT' })).confirmedCashFlow.confirmedCashIn, 5000);
  assert.equal((await callDash(founderJwt, { fundAccountGroup: 'OTHER_SOURCE' })).confirmedCashFlow.confirmedCashIn, 7000);

  // 3. Remove NTS -> NTS = 0, ALL = 12.000
  plat.delDoc('ops_vouchers_cash/PT_NTS');
  assert.equal((await callDash(founderJwt, { fundAccountGroup: 'NTS_ACCOUNT' })).confirmedCashFlow.confirmedCashIn, 0);
  assert.equal((await callDash(founderJwt, { fundAccountGroup: 'ALL' })).confirmedCashFlow.confirmedCashIn, 12000);

  // 4. Debt stays strictly on valid non-draft/non-test orders (TIMESBK2702: 30M receivable, 25M payable) regardless of fundAccountGroup!
  const ntsDebtCheck = await callDash(founderJwt, { fundAccountGroup: 'NTS_ACCOUNT' });
  assert.equal(ntsDebtCheck.businessDebt.customerReceivableVnd, 30000000);
  assert.equal(ntsDebtCheck.businessDebt.supplierPayableVnd, 25000000);
  assert.equal(ntsDebtCheck.businessDebt.filteredByFundAccountGroup, false);
  assert.ok(ntsDebtCheck.debtScopeNote.includes('TK NTS'));
  assert.equal(ntsDebtCheck.businessDebt.debtScopeNote, ntsDebtCheck.debtScopeNote);

  // 5. M05 includeTestData toggle: real Founder sees test record (12k + 4k = 16k; only_test = 4k), Accountant & Pilot Persona CANNOT toggle!
  const founderWithTest = await callDash(founderJwt, { fundAccountGroup: 'ALL', includeTestData: true });
  assert.equal(founderWithTest.includeTestData, true);
  assert.equal(founderWithTest.confirmedCashFlow.confirmedCashIn, 16000);
  assert.ok(Array.isArray(founderWithTest.testDataRecords) && founderWithTest.testDataRecords.some((r) => r.voucherNo === 'PT1001' || r.orderCode === 'TIMESBK27_TEST'));
  const founderOnlyTest = await callDash(founderJwt, { fundAccountGroup: 'ALL', testDataMode: 'only_test' });
  assert.equal(founderOnlyTest.confirmedCashFlow.confirmedCashIn, 4000);

  const accTryTest = await callDash(accJwt, { fundAccountGroup: 'ALL', includeTestData: true });
  assert.equal(accTryTest.includeTestData, false);
  assert.equal(accTryTest.confirmedCashFlow.confirmedCashIn, 12000);
  assert.deepEqual(accTryTest.testDataRecords, []);

  // Pilot Persona header on live is hard-blocked (403); on pilot it succeeds (200) but CANNOT toggle includeTestData!
  const livePersonaRes = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', founderJwt, {
      action: 'finance_dashboard',
      dataEnv: 'live',
      periodMode: 'month',
      month: '2027-01',
      fundAccountGroup: 'ALL',
      includeTestData: true
    }, { 'X-TT-Pilot-Persona': 'founder' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(livePersonaRes.status, 403);

  // Pilot environment with real SuperAdmin using X-TT-Pilot-Persona: 'founder' -> includeTestData forced false
  const platPilot = makeMockPlatform(edgeAuth, pubJwk, { supportRunQuery: true });
  const { founderJwt: pilotSuperAdminJwt } = await seedStandardActors(edgeAuth, platPilot, pem, kid, { dataEnv: 'pilot' });
  platPilot.setDoc('ops_vouchers_cash/PT_PILOT_REAL', {
    voucherNo: 'PTPR1', voucherType: 'PT', status: 'confirmed', dataEnv: 'pilot',
    fundAccountGroup: 'COMPANY_BANK', amount: 5000, statementDate: '2027-01-12', bankTxId: 'TXPR1', isVerified: true
  });
  platPilot.setDoc('ops_vouchers_cash/PT_PILOT_TEST', {
    voucherNo: 'PTPT1', voucherType: 'PT', status: 'confirmed', dataEnv: 'pilot',
    fundAccountGroup: 'COMPANY_BANK', amount: 9000, statementDate: '2027-01-12', bankTxId: 'TXPT1', isVerified: true,
    isTestData: true
  });
  const pilotPersonaRes = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', pilotSuperAdminJwt, {
      action: 'finance_dashboard',
      dataEnv: 'pilot',
      periodMode: 'month',
      month: '2027-01',
      fundAccountGroup: 'ALL',
      includeTestData: true
    }, { 'X-TT-Pilot-Persona': 'founder' }),
    env,
    fetcher: platPilot.fetcher
  });
  assert.equal(pilotPersonaRes.status, 200);
  const pilotPersonaJson = await pilotPersonaRes.json();
  assert.equal(pilotPersonaJson.canToggleTestData, false);
  assert.equal(pilotPersonaJson.includeTestData, false);
  assert.equal(pilotPersonaJson.confirmedCashFlow.confirmedCashIn, 5000);

  // Smart Dashboard also exposes debtScopeNote when filtered to a single fundAccountGroup
  const smartNtsRes = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', founderJwt, {
      action: 'smart_dashboard',
      dataEnv: 'live',
      period: '2027-01',
      dateFrom: '2027-01-01',
      dateTo: '2027-01-31',
      fundAccountGroup: 'NTS_ACCOUNT'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(smartNtsRes.status, 200);
  const smartNtsJson = await smartNtsRes.json();
  assert.ok(String(smartNtsJson.debtScopeNote || '').includes('TK NTS'));
});

test('T32 W1 [TC02] M08 fsRunQuery subrequest budget (4 data queries, <=10 total/50) & dataTruncatedWarning when collection hits 2000 limit', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk, { supportRunQuery: true });
  const env = makeEnv(pem);
  const { founderJwt } = await seedStandardActors(edgeAuth, plat, pem, kid, { dataEnv: 'live' });

  const callsBefore = plat.fsCalls.length;
  const okRes = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', founderJwt, { action: 'finance_dashboard', dataEnv: 'live', periodMode: 'month', month: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  const dashCalls = plat.fsCalls.slice(callsBefore);
  const runQueryCalls = dashCalls.filter((c) => c.method === 'POST' && c.url.endsWith(':runQuery'));
  const fullCollectionGetCalls = dashCalls.filter((c) => c.method === 'GET' && /\/documents\/(ops_orders|ops_vouchers_cash|ops_bank_transactions|ops_operating_closures)(\?|$)/.test(c.url));
  assert.equal(runQueryCalls.length, 4, `Expected exactly 4 :runQuery data subrequests, got ${runQueryCalls.length}`);
  assert.equal(fullCollectionGetCalls.length, 0, 'Must NOT perform full-collection GET scans when :runQuery is available');
  assert.ok(dashCalls.length <= 10, `Total Firestore subrequests including auth+config must stay <= 10 (cap 50), got ${dashCalls.length}`);
  assert.equal(okJson.dataTruncatedWarning, false);
  assert.deepEqual(okJson.truncatedCollections, []);

  // Seed 2000 vouchers in live -> MUST trigger dataTruncatedWarning: true & truncatedCollections: ['ops_vouchers_cash']
  for (let i = 1; i <= 2000; i++) {
    plat.setDoc(`ops_vouchers_cash/PT_BULK_${i}`, {
      voucherNo: `PTB${i}`, voucherType: 'PT', status: 'confirmed', dataEnv: 'live',
      fundAccountGroup: 'COMPANY_BANK', amount: 1000, statementDate: '2027-01-10', bankTxId: `TXB${i}`, isVerified: true
    });
  }
  const truncRes = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', founderJwt, { action: 'finance_dashboard', dataEnv: 'live', periodMode: 'month', month: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(truncRes.status, 200);
  const truncJson = await truncRes.json();
  assert.equal(truncJson.dataTruncatedWarning, true);
  assert.ok(truncJson.truncatedCollections.includes('ops_vouchers_cash'));
  assert.equal(truncJson.queryLimit, 2000);
});

test('T32 W1 [TC03] M03 Dynamic 4-Gate KPI Eligibility (0% hardcode): VPĐN 01/2027 exact 6 Sales, separated Manager, isolated conflicts + 5 dynamic test cases', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { founderJwt } = await seedStandardActors(edgeAuth, plat, pem, kid, { dataEnv: 'pilot' });

  // Prevent bg sheet sync via fresh TTL
  const fresh = Date.now();
  plat.setDoc('ops_system_config/kpi_bg_sync_meta_cf2027_pilot', { lastSyncedAtMs: fresh, lastSyncedAt: new Date(fresh).toISOString() });

  const profiles = [
    { staffId: 'NV001', fullName: 'Founder', staffRole: 'founder', branchCode: 'HQ', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV002', fullName: 'CEO', staffRole: 'ceo', branchCode: 'HQ', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV005', fullName: 'KT Tong Hop', staffRole: 'accountant_general', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV006', fullName: 'KT Thue', staffRole: 'accountant_tax', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV007', fullName: 'KT Thanh Toan', staffRole: 'accountant_payment', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV011', fullName: 'Operator 11', staffRole: 'tour_operator', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV012', fullName: 'Sales 12', staffRole: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV013', fullName: 'Kieu Giang', staffRole: 'manager', isBranchManager: true, branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV014', fullName: 'Sales 14', staffRole: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV015', fullName: 'Sales 15 No KPI', staffRole: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV016', fullName: 'Sales 16', staffRole: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV017', fullName: 'Sales 17', staffRole: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV018', fullName: 'Sales 18', staffRole: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true },
    { staffId: 'NV021', fullName: 'Conflict 21', staffRole: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true, crossTabStatusConflict: true },
    { staffId: 'NV028', fullName: 'Paused 28', staffRole: 'sales', branchCode: 'VPĐN', status: 'TẠM NGHỈ', isPaused: true, isWorking: false }
  ];
  for (const p of profiles) plat.setDoc(`ops_staff_profiles/${p.staffId}`, p);

  const policies = [
    { staffId: 'NV005', role: 'accountant_general', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'NO_KPI', ruleStatus: 'READY', dataEnv: 'pilot' },
    { staffId: 'NV011', role: 'tour_operator', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'REWARD_ONLY_NO_PENALTY', ruleStatus: 'READY', dataEnv: 'pilot' },
    { staffId: 'NV012', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', ruleStatus: 'READY', dataEnv: 'pilot' },
    { staffId: 'NV013', role: 'manager', isBranchManager: true, branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'KPI_ELIGIBILITY_GATE', ruleStatus: 'READY', dataEnv: 'pilot' },
    { staffId: 'NV014', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', ruleStatus: 'READY', dataEnv: 'pilot' },
    { staffId: 'NV015', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'NO_KPI', ruleStatus: 'READY', dataEnv: 'pilot' },
    { staffId: 'NV016', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', ruleStatus: 'READY', dataEnv: 'pilot' },
    { staffId: 'NV017', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', ruleStatus: 'READY', dataEnv: 'pilot' },
    { staffId: 'NV018', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', ruleStatus: 'READY', dataEnv: 'pilot' },
    { staffId: 'NV021', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', exceptionCode: 'PENDING_APPROVAL', dataEnv: 'pilot' }
  ];
  for (const pol of policies) plat.setDoc(`ops_commission_policies_private/pilot__${pol.staffId}`, pol);

  // Seed partial KPI targets (NV016 assigned 80M; others unassigned -> MUST be null + 'Chưa giao KPI', NEVER 0!)
  plat.setDoc('ops_kpi_targets/pilot_2027-01', {
    docId: 'pilot_2027-01',
    dataEnv: 'pilot',
    ym: '2027-01',
    targets: {
      NV016: { ym: '2027-01', staffId: 'NV016', branchCode: 'VPĐN', kpiTargetVnd: 80000000, lastSyncedSheetTargetVnd: 80000000, sheetSyncState: 'synced' }
    },
    targetsByCompositeKey: {
      NV016__VPĐN: { ym: '2027-01', staffId: 'NV016', branchCode: 'VPĐN', compositeKey: 'NV016__VPĐN', kpiTargetVnd: 80000000, lastSyncedSheetTargetVnd: 80000000, sheetSyncState: 'synced' }
    }
  });

  const callList = async (extra = {}) => {
    const res = await reportsMod.onRequestPost({
      request: makeReq('/api/ops-reports', founderJwt, { action: 'list_kpi_targets', dataEnv: 'pilot', ym: '2027-01', branchCode: 'VPĐN', ...extra }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 200);
    return res.json();
  };

  // Base case: VPĐN 01/2027 yields exact 6 Sales + 1 separated Manager + 1 excluded conflict
  const base = await callList();
  assert.deepEqual(base.salesKpiRows.map((r) => r.staffId), ['NV011', 'NV012', 'NV014', 'NV016', 'NV017', 'NV018']);
  assert.deepEqual(base.managerKpiRows.map((r) => r.staffId), ['NV013']);
  assert.equal(base.managerKpiRows[0].kpiTargetVnd, null);
  assert.equal(base.managerKpiRows[0].kpiStatusLabel, 'Chưa giao KPI');
  assert.deepEqual(base.excludedConflictStaff.map((r) => r.staffId), ['NV021']);
  assert.equal(base.salesKpiRows.find((r) => r.staffId === 'NV016').kpiTargetVnd, 80000000);
  assert.equal(base.salesKpiRows.find((r) => r.staffId === 'NV017').kpiTargetVnd, null);
  assert.equal(base.salesKpiRows.find((r) => r.staffId === 'NV017').kpiStatusLabel, 'Chưa giao KPI');

  // Dynamic Case 1: Add new active Sales NV099 -> automatically appears with kpiTargetVnd: null & 'Chưa giao KPI'
  plat.setDoc('ops_staff_profiles/NV099', { staffId: 'NV099', fullName: 'New Sales 99', staffRole: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true });
  plat.setDoc('ops_commission_policies_private/pilot__NV099', { staffId: 'NV099', role: 'sales', branchCode: 'VPĐN', effectiveFrom: '2027-01-01', kpiGroup: 'PENALTY_95', ruleStatus: 'READY', dataEnv: 'pilot' });
  const added = await callList();
  assert.equal(added.salesKpiRows.length, 7);
  const r99 = added.salesKpiRows.find((r) => r.staffId === 'NV099');
  assert.equal(r99.kpiTargetVnd, null);
  assert.equal(r99.kpiStatusLabel, 'Chưa giao KPI');

  // Dynamic Case 2: Rename NV099 -> reflected dynamically
  plat.setDoc('ops_staff_profiles/NV099', { staffId: 'NV099', fullName: 'New Sales 99 Renamed', staffRole: 'sales', branchCode: 'VPĐN', status: 'ĐANG LÀM', isWorking: true });
  assert.equal((await callList()).salesKpiRows.find((r) => r.staffId === 'NV099').staffName, 'New Sales 99 Renamed');

  // Dynamic Case 3: NV099 departs -> disappears dynamically
  plat.setDoc('ops_staff_profiles/NV099', { staffId: 'NV099', fullName: 'New Sales 99 Renamed', staffRole: 'sales', branchCode: 'VPĐN', status: 'ĐÃ NGHỈ', isWorking: false, isDeparted: true });
  assert.equal((await callList()).salesKpiRows.find((r) => r.staffId === 'NV099'), undefined);

  // Dynamic Case 4: Mid-month branch transfer Dual-Key (NV016 has VPĐN 40M AND VPHN 60M in same month!)
  plat.setDoc('ops_kpi_targets/pilot_2027-01', {
    docId: 'pilot_2027-01',
    dataEnv: 'pilot',
    ym: '2027-01',
    targets: { NV016: { ym: '2027-01', staffId: 'NV016', branchCode: 'VPHN', kpiTargetVnd: 60000000 } },
    targetsByCompositeKey: {
      NV016__VPĐN: { ym: '2027-01', staffId: 'NV016', staffName: 'Sales 16', branchCode: 'VPĐN', compositeKey: 'NV016__VPĐN', kpiTargetVnd: 40000000 },
      NV016__VPHN: { ym: '2027-01', staffId: 'NV016', staffName: 'Sales 16', branchCode: 'VPHN', compositeKey: 'NV016__VPHN', kpiTargetVnd: 60000000 }
    }
  });
  const allBranches = await callList({ branchCode: '' });
  const nv16Rows = allBranches.salesKpiRows.filter((r) => r.staffId === 'NV016');
  assert.equal(nv16Rows.length, 2, 'Mid-month branch transfer MUST preserve both VPĐN & VPHN Dual-Key rows');
  assert.equal(nv16Rows.find((r) => r.branchCode === 'VPĐN').kpiTargetVnd, 40000000);
  assert.equal(nv16Rows.find((r) => r.branchCode === 'VPHN').kpiTargetVnd, 60000000);
});

test('T32 W1 [TC04] M03 True 2-Way Cashflow Row-68 Sync (A68:E2500): blank clear, Firestore-First -> batchUpdate col E / append A69:E, 409 conflict/dup/formula, Zero-Wipe & retry', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const kpiSync = await importEsm('functions', '_lib', 'kpiSheetSync.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem, { OPS_KPI_SHEET_WRITE_EXT03_ENABLED: 'true' });
  const { founderJwt } = await seedStandardActors(edgeAuth, plat, pem, kid, { dataEnv: 'pilot' });
  plat.setDoc('ops_system_config/default', {
    ...(plat.getDoc('ops_system_config/default') || {}),
    financeLiveConfig: {
      ...(plat.getDoc('ops_system_config/default')?.financeLiveConfig || {}),
      kpiSheetWriteExt03Enabled: true
    }
  });

  plat.gsheetState.sheetsMetaByFile.set(kpiSync.CASHFLOW_2026_2027_SHEET_ID, [
    { properties: { sheetId: Number(kpiSync.CASHFLOW_KPI_TAB_GID), title: 'KPI và hoa hồng' } }
  ]);
  const sheetKey = `${kpiSync.CASHFLOW_2026_2027_SHEET_ID}::'KPI và hoa hồng'!A68:E2500`;
  plat.gsheetState.valuesByFileAndRange.set(sheetKey, [
    ['Kỳ (YYYY-MM)', 'VP nguồn', 'Mã NV', 'Tên', 'KPI CEO = LN KH'],
    ['2027-01', 'VPĐN', 'NV016', 'Sales 16', '80.000.000'],
    ['2027-01', 'VPĐN', 'NV018', 'Sales 18', '=SUM(E69:E69)']
  ]);

  // 1. Initial pull Sheet -> Web reads A68:E2500 and syncs NV016 = 80M with baseline
  const list1 = await (await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', founderJwt, { action: 'list_kpi_targets', dataEnv: 'pilot', ym: '2027-01' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(list1.ok, true);
  assert.equal(list1.bgSync.readRange, 'A68:E2500');
  assert.equal(list1.targets.NV016.kpiTargetVnd, 80000000);
  assert.equal(list1.targetsByCompositeKey.NV016__VPĐN.sheetSyncState, 'synced');
  assert.equal(list1.targetsByCompositeKey.NV016__VPĐN.lastSyncedSheetTargetVnd, 80000000);

  // 2. Founder saves NV016 = 95M (update existing col E69) + NV017 = 60M (append A69:E)
  const save1Res = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', founderJwt, {
      action: 'save_kpi_targets',
      dataEnv: 'pilot',
      periodYm: '2027-01',
      merge: true,
      targets: [
        { staffId: 'NV016', staffName: 'Sales 16', branchCode: 'VPĐN', kpiTargetVnd: 95000000 },
        { staffId: 'NV017', staffName: 'Sales 17', branchCode: 'VPĐN', kpiTargetVnd: 60000000 }
      ]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(save1Res.status, 200);
  const save1 = await save1Res.json();
  assert.equal(save1.sheetWriteSucceeded, true);
  assert.equal(save1.sheetSyncState, 'synced');
  assert.equal(save1.sheetWriteSummary.updatedColECellsCount, 1);
  assert.equal(save1.sheetWriteSummary.appendedRowsCount, 1);
  assert.equal(plat.gsheetState.batchUpdateBodies[0].data[0].range, "'KPI và hoa hồng'!E69");
  assert.deepEqual(plat.gsheetState.batchUpdateBodies[0].data[0].values, [[95000000]]);
  assert.ok(plat.gsheetState.appendBodies[0].url.includes(encodeURIComponent("'KPI và hoa hồng'!A69:E")));
  assert.deepEqual(plat.gsheetState.appendBodies[0].body.values, [['2027-01', 'VP Đà Nẵng', 'NV017', 'Sales 17', 60000000]]);

  // 3. Sheet clears cell E for NV016 ("") while Web is 'synced' -> Web auto-clears to null ('Chưa giao KPI', NOT locked 1-way!)
  plat.gsheetState.valuesByFileAndRange.set(sheetKey, [
    ['Kỳ (YYYY-MM)', 'VP nguồn', 'Mã NV', 'Tên', 'KPI CEO = LN KH'],
    ['2027-01', 'VPĐN', 'NV016', 'Sales 16', ''],
    ['2027-01', 'VPĐN', 'NV017', 'Sales 17', '60.000.000']
  ]);
  // Expire bg sync TTL so next list reads Sheet fresh
  plat.setDoc('ops_system_config/kpi_bg_sync_meta_cf2027_pilot', { lastSyncedAtMs: 0, lastContentSha256: 'stale' });
  const listCleared = await (await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', founderJwt, { action: 'list_kpi_targets', dataEnv: 'pilot', ym: '2027-01' }),
    env,
    fetcher: plat.fetcher
  })).json();
  assert.equal(listCleared.targetsByCompositeKey.NV016__VPĐN.kpiTargetVnd, null);
  assert.equal(listCleared.targetsByCompositeKey.NV016__VPĐN.kpiStatusLabel, 'Chưa giao KPI');
  assert.equal(listCleared.targets.NV016, undefined, 'Cleared null KPI must not masquerade as 0 in positive targets map');

  // 4. Concurrent edit conflict -> HTTP 409 KPI_SHEET_CONFLICT (All-or-Nothing, 0 mutation)
  // Web baseline for NV017 is 60M, Sheet changed externally to 72M!
  plat.gsheetState.valuesByFileAndRange.set(sheetKey, [
    ['Kỳ (YYYY-MM)', 'VP nguồn', 'Mã NV', 'Tên', 'KPI CEO = LN KH'],
    ['2027-01', 'VPĐN', 'NV016', 'Sales 16', ''],
    ['2027-01', 'VPĐN', 'NV017', 'Sales 17', '72.000.000']
  ]);
  const conflictRes = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', founderJwt, {
      action: 'save_kpi_targets',
      dataEnv: 'pilot',
      periodYm: '2027-01',
      merge: true,
      targets: [{ staffId: 'NV017', staffName: 'Sales 17', branchCode: 'VPĐN', kpiTargetVnd: 65000000 }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(conflictRes.status, 409);
  const conflictJson = await conflictRes.json();
  assert.equal(conflictJson.error, 'KPI_SHEET_CONFLICT');
  assert.equal(conflictJson.allOrNothingAborted, true);
  assert.equal(conflictJson.conflicts.length, 1);
  assert.equal(conflictJson.conflicts[0].sheetValue, 72000000);
  assert.equal(conflictJson.conflicts[0].webValue, 65000000);
  // Firestore untouched (still 60M!)
  assert.equal(plat.getDoc('ops_kpi_targets/pilot_2027-01').targets.NV017.kpiTargetVnd, 60000000);

  // 5. Force overwrite resolves conflict cleanly -> 200 synced
  const forcedRes = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', founderJwt, {
      action: 'save_kpi_targets',
      dataEnv: 'pilot',
      periodYm: '2027-01',
      merge: true,
      forceOverwriteStaffIds: ['NV017'],
      targets: [{ staffId: 'NV017', staffName: 'Sales 17', branchCode: 'VPĐN', kpiTargetVnd: 65000000 }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(forcedRes.status, 200);
  assert.equal((await forcedRes.json()).targets.NV017.kpiTargetVnd, 65000000);

  // 6. Formula cell protection on col E -> 409 FORMULA_CELL_PROTECTED
  plat.gsheetState.valuesByFileAndRange.set(sheetKey, [
    ['Kỳ (YYYY-MM)', 'VP nguồn', 'Mã NV', 'Tên', 'KPI CEO = LN KH'],
    ['2027-01', 'VPĐN', 'NV018', 'Sales 18', '=SUM(E69:E69)']
  ]);
  const formulaRes = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', founderJwt, {
      action: 'save_kpi_targets',
      dataEnv: 'pilot',
      periodYm: '2027-01',
      merge: true,
      targets: [{ staffId: 'NV018', staffName: 'Sales 18', branchCode: 'VPĐN', kpiTargetVnd: 50000000 }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(formulaRes.status, 409);
  assert.ok((await formulaRes.json()).error.startsWith('FORMULA_CELL_PROTECTED'));

  // 7. Duplicate composite key on Sheet -> 409 KPI_SHEET_DUPLICATE_KEY
  plat.gsheetState.valuesByFileAndRange.set(sheetKey, [
    ['Kỳ (YYYY-MM)', 'VP nguồn', 'Mã NV', 'Tên', 'KPI CEO = LN KH'],
    ['2027-01', 'VPĐN', 'NV017', 'Sales 17', '65.000.000'],
    ['2027-01', 'VPĐN', 'NV017', 'Sales 17', '70.000.000']
  ]);
  const dupRes = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', founderJwt, {
      action: 'save_kpi_targets',
      dataEnv: 'pilot',
      periodYm: '2027-01',
      merge: true,
      targets: [{ staffId: 'NV017', staffName: 'Sales 17', branchCode: 'VPĐN', kpiTargetVnd: 75000000 }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(dupRes.status, 409);
  assert.equal((await dupRes.json()).error, 'KPI_SHEET_DUPLICATE_KEY');

  // 8. Zero-Wipe when Sheets write returns HTTP 429 -> Firestore keeps data with pending_writeback + sheetWriteWarning; retry succeeds!
  plat.gsheetState.valuesByFileAndRange.set(sheetKey, [
    ['Kỳ (YYYY-MM)', 'VP nguồn', 'Mã NV', 'Tên', 'KPI CEO = LN KH'],
    ['2027-01', 'VPĐN', 'NV017', 'Sales 17', '65.000.000']
  ]);
  plat.gsheetState.forcedWriteStatus = 429;
  const err429Res = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', founderJwt, {
      action: 'save_kpi_targets',
      dataEnv: 'pilot',
      periodYm: '2027-01',
      merge: true,
      targets: [{ staffId: 'NV017', staffName: 'Sales 17', branchCode: 'VPĐN', kpiTargetVnd: 88000000 }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(err429Res.status, 200);
  const err429Json = await err429Res.json();
  assert.equal(err429Json.sheetWriteSucceeded, false);
  assert.equal(err429Json.sheetSyncState, 'pending_writeback');
  assert.ok(err429Json.sheetWriteWarning.includes('429'));
  assert.equal(plat.getDoc('ops_kpi_targets/pilot_2027-01').targets.NV017.kpiTargetVnd, 88000000, 'Zero-Wipe must preserve Firestore data');

  // Retry succeeds once Sheets recovers
  plat.gsheetState.forcedWriteStatus = 0;
  const retryRes = await reportsMod.onRequestPost({
    request: makeReq('/api/ops-reports', founderJwt, {
      action: 'save_kpi_targets',
      dataEnv: 'pilot',
      periodYm: '2027-01',
      retrySheetWriteback: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(retryRes.status, 200);
  const retryJson = await retryRes.json();
  assert.equal(retryJson.sheetWriteSucceeded, true);
  assert.equal(retryJson.sheetSyncState, 'synced');
});

test('T32 W1 [TC05] M03 + M05 ops-commissions.js: excludes isTestData from profit/KPI/commission/QR & computes exact overall KPI denominator (excludes Chưa giao KPI, NO_KPI, Manager)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  const { founderJwt } = await seedStandardActors(edgeAuth, plat, pem, kid, { dataEnv: 'pilot' });

  // Policies: NV016 & NV017 assigned KPI (100M each), NV018 unassigned KPI ('Chưa giao KPI'), NV015 NO_KPI, NV013 Manager
  plat.setDoc('ops_commission_policies_private/pilot__NV016', {
    policyId: 'pilot__NV016', dataEnv: 'pilot', staffId: 'NV016', salesEmail: 'sales16@timestravel.vn',
    effectiveFrom: '2027-01-01', version: 1, flatRatePct: 20, kpiGroup: 'PENALTY_95', kpiTargetVnd: 100000000
  });
  plat.setDoc('ops_commission_policies_private/pilot__NV017', {
    policyId: 'pilot__NV017', dataEnv: 'pilot', staffId: 'NV017', salesEmail: 'sales17@timestravel.vn',
    effectiveFrom: '2027-01-01', version: 1, flatRatePct: 20, kpiGroup: 'PENALTY_95', kpiTargetVnd: 100000000
  });
  plat.setDoc('ops_commission_policies_private/pilot__NV018', {
    policyId: 'pilot__NV018', dataEnv: 'pilot', staffId: 'NV018', salesEmail: 'sales18@timestravel.vn',
    effectiveFrom: '2027-01-01', version: 1, flatRatePct: 20, kpiGroup: 'PENALTY_95', kpiTargetVnd: null
  });
  plat.setDoc('ops_commission_policies_private/pilot__NV015', {
    policyId: 'pilot__NV015', dataEnv: 'pilot', staffId: 'NV015', salesEmail: 'sales15@timestravel.vn',
    effectiveFrom: '2027-01-01', version: 1, flatRatePct: 20, kpiGroup: 'NO_KPI', kpiTargetVnd: 100000000
  });
  plat.setDoc('ops_commission_policies_private/pilot__NV013', {
    policyId: 'pilot__NV013', dataEnv: 'pilot', staffId: 'NV013', salesEmail: 'mgr@timestravel.vn',
    effectiveFrom: '2027-01-01', version: 1, role: 'manager', isBranchManager: true, flatRatePct: 20, kpiTargetVnd: 50000000
  });

  // Real orders in 2027-01:
  // NV016 = 120M profit, NV017 = 80M profit -> assigned eligible profit = 200M / 200M target = 100%!
  // NV018 (Chưa giao KPI) = 50M profit -> MUST NOT enter KPI numerator!
  // NV015 (NO_KPI) = 40M profit -> MUST NOT enter KPI numerator or denominator!
  // NV013 (Manager) = 30M profit -> MUST NOT enter Sales KPI numerator or denominator!
  // TEST order for NV016 (isTestData: true, 90M profit) -> MUST be 100% excluded!
  plat.setDoc('ops_orders/ORD16_REAL', {
    orderCode: 'ORD16_REAL', dataEnv: 'pilot', status: 'confirmed', bookedDate: '2027-01-05', eligibleDate: '2027-01-10',
    staffId: 'NV016', salesEmail: 'sales16@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 200000000, actualReceived: 200000000, totalNet: 80000000, totalPayable: 80000000, orderProfit: 120000000, netMissingCount: 0
  });
  plat.setDoc('ops_orders/ORD16_TEST', {
    orderCode: 'ORD16_TEST', dataEnv: 'pilot', status: 'confirmed', isTestData: true, bookedDate: '2027-01-06', eligibleDate: '2027-01-10',
    staffId: 'NV016', salesEmail: 'sales16@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 150000000, actualReceived: 150000000, totalNet: 60000000, totalPayable: 60000000, orderProfit: 90000000, netMissingCount: 0
  });
  plat.setDoc('ops_orders/ORD17_REAL', {
    orderCode: 'ORD17_REAL', dataEnv: 'pilot', status: 'confirmed', bookedDate: '2027-01-07', eligibleDate: '2027-01-12',
    staffId: 'NV017', salesEmail: 'sales17@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 130000000, actualReceived: 130000000, totalNet: 50000000, totalPayable: 50000000, orderProfit: 80000000, netMissingCount: 0
  });
  plat.setDoc('ops_orders/ORD18_UNASSIGNED', {
    orderCode: 'ORD18_UNASSIGNED', dataEnv: 'pilot', status: 'confirmed', bookedDate: '2027-01-08', eligibleDate: '2027-01-13',
    staffId: 'NV018', salesEmail: 'sales18@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 90000000, actualReceived: 90000000, totalNet: 40000000, totalPayable: 40000000, orderProfit: 50000000, netMissingCount: 0
  });
  plat.setDoc('ops_orders/ORD15_NOKPI', {
    orderCode: 'ORD15_NOKPI', dataEnv: 'pilot', status: 'confirmed', bookedDate: '2027-01-09', eligibleDate: '2027-01-14',
    staffId: 'NV015', salesEmail: 'sales15@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 70000000, actualReceived: 70000000, totalNet: 30000000, totalPayable: 30000000, orderProfit: 40000000, netMissingCount: 0
  });
  plat.setDoc('ops_orders/ORD13_MGR', {
    orderCode: 'ORD13_MGR', dataEnv: 'pilot', status: 'confirmed', bookedDate: '2027-01-09', eligibleDate: '2027-01-14',
    staffId: 'NV013', salesEmail: 'mgr@timestravel.vn', branchCode: 'VPĐN',
    totalReceivable: 50000000, actualReceived: 50000000, totalNet: 20000000, totalPayable: 20000000, orderProfit: 30000000, netMissingCount: 0
  });

  const res = await commMod.onRequestPost({
    request: makeReq('/api/ops-commissions', founderJwt, { action: 'monthly_board', dataEnv: 'pilot', ym: '2027-01' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const mb = await res.json();

  const row16 = mb.rows.find((r) => r.staffId === 'NV016');
  assert.equal(row16.eligibleProfitVnd, 120000000, 'isTestData order (90M) MUST be excluded from NV016 profit');
  assert.equal(mb.summary.excludedTestOrdersCount, 1);

  const row18 = mb.rows.find((r) => r.staffId === 'NV018');
  assert.equal(row18.kpiTargetVnd, null);
  assert.equal(row18.kpiStatusLabel, 'Chưa giao KPI');

  // Exact overall KPI formula: (120M + 80M) / (100M + 100M) = 200M / 200M = 100%
  assert.equal(mb.summary.kpiAssignedStaffCount, 2);
  assert.equal(mb.summary.overallKpiEligibleProfitVnd, 200000000);
  assert.equal(mb.summary.overallKpiTargetVnd, 200000000);
  assert.equal(mb.summary.overallKpiPct, 100);
  assert.equal(mb.summary.overallKpiStatusLabel, '100%');

  // Also check computeCommission2027Batch excludes isTestData while preserving real Dec 2026 orders
  const batchRes = commMod.computeCommission2027Batch({
    payoutPeriod: '2027-01',
    rules: [
      { staffId: 'NV016', role: 'sales', branch: 'VPĐN', flatRatePct: 20, kpiGroup: 'PENALTY_95', kpiTargetVnd: 100000000 },
      { staffId: 'NV015', role: 'sales', branch: 'VPĐN', flatRatePct: 20, kpiGroup: 'NO_KPI' }
    ],
    orders: [
      { orderCode: 'REAL_DEC26', staffId: 'NV016', bookingDate: '2026-12-20', eligibleDate: '2027-01-10', isFullyPaid: true, orderProfitVnd: 10000000 },
      { orderCode: 'TEST_JAN27', staffId: 'NV016', bookingDate: '2027-01-05', eligibleDate: '2027-01-10', isFullyPaid: true, isTestData: true, orderProfitVnd: 50000000 },
      { orderCode: 'REAL_JAN27', staffId: 'NV016', bookingDate: '2027-01-05', eligibleDate: '2027-01-10', isFullyPaid: true, orderProfitVnd: 80000000 },
      { orderCode: 'NOKPI_JAN27', staffId: 'NV015', bookingDate: '2027-01-05', eligibleDate: '2027-01-10', isFullyPaid: true, orderProfitVnd: 60000000 }
    ]
  });
  assert.equal(batchRes.summary.excludedTestOrdersCount, 1);
  assert.equal(batchRes.rows.find((r) => r.regime === 'LEGACY_2026').orderProfitVnd, 10000000, 'Real Dec 2026 order MUST be preserved');
  assert.equal(batchRes.rows.find((r) => r.staffId === 'NV016' && r.regime === 'NEW_2027').orderProfitVnd, 80000000);
  assert.equal(batchRes.summary.overallKpiEligibleProfitVnd, 80000000);
  assert.equal(batchRes.summary.overallKpiTargetVnd, 100000000);
  assert.equal(batchRes.summary.overallKpiPct, 80);
});

test('T32 W1 [TC06] Static Hygiene: Zero Unicode Emoji, Zero External CDN & Zero hardcoded 6-staff list across owned files', () => {
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /https?:\/\/(?:cdn\.|fonts\.googleapis\.com|fonts\.gstatic\.com|unpkg\.com|jsdelivr\.net|cdnjs\.cloudflare\.com)/i;

  for (const rel of [
    'functions/api/ops-reports.js',
    'functions/api/ops-commissions.js',
    'tests/v61146_t32_reports_kpi_api.test.cjs'
  ]) {
    const src = readRepo(rel);
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${rel}`);
  }

  // Verify ops-reports.js has NO hardcoded list of the 6 VPĐN sales staff IDs
  const repSrc = readRepo('functions/api/ops-reports.js');
  assert.equal(repSrc.includes("['NV011', 'NV012'"), false);
  assert.equal(repSrc.includes('["NV011", "NV012"'), false);
});
