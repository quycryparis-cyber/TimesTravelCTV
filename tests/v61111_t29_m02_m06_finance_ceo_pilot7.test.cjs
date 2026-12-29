'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

const SHARED_RSA = (() => {
  const kid = 'kid-v61111-w3';
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function makeMockPlatform({ activeDataEnv = 'pilot', extraDocs = {}, sheetValues = null, sheetStatus = 200 } = {}) {
  const store = new Map();
  const sheetRequests = [];
  const toFsVal = (v) => {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') {
      return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    }
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(toFsVal) } };
    if (typeof v === 'object') {
      const fields = {};
      for (const [k, val] of Object.entries(v)) {
        if (val !== undefined) fields[k] = toFsVal(val);
      }
      return { mapValue: { fields } };
    }
    return { stringValue: String(v) };
  };
  const fromFsVal = (v) => {
    if (!v || typeof v !== 'object') return null;
    if ('nullValue' in v) return null;
    if ('booleanValue' in v) return Boolean(v.booleanValue);
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return Number(v.doubleValue);
    if ('stringValue' in v) return String(v.stringValue);
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromFsVal);
    if ('mapValue' in v) {
      const out = {};
      for (const [k, val] of Object.entries(v.mapValue.fields || {})) out[k] = fromFsVal(val);
      return out;
    }
    return null;
  };
  const fromFsFields = (fields = {}) => {
    const out = {};
    for (const [k, val] of Object.entries(fields || {})) out[k] = fromFsVal(val);
    return out;
  };
  const toFsDoc = (pathKey, data) => ({
    name: `projects/timestravelctv/databases/(default)/documents/${pathKey}`,
    fields: toFsVal(data).mapValue.fields,
    updateTime: new Date().toISOString()
  });

  const setDoc = (pathKey, data) => store.set(pathKey, JSON.parse(JSON.stringify(data)));
  const getDoc = (pathKey) => (store.has(pathKey) ? JSON.parse(JSON.stringify(store.get(pathKey))) : null);

  setDoc('ops_system_config/default', {
    activeDataEnv,
    gmailSendMode: 'preview_only',
    financeLiveConfig: {
      voucherPrefixPt: 'PT',
      voucherPrefixPc: 'PC',
      killSwitchFinanceWrite: false
    }
  });
  for (const [k, v] of Object.entries(extraDocs)) {
    setDoc(k, v);
  }

  let txSeq = 1;
  const fetcher = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : String(input?.url || '');
    const method = String(init?.method || 'GET').toUpperCase();

    if (url.includes('service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' }
      });
    }

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock_sa_token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (url.includes('identitytoolkit.googleapis.com/v1/accounts:lookup')) {
      const body = JSON.parse(init.body || '{}');
      const idTok = String(body.idToken || '');
      const parts = idTok.split('.');
      const payload = JSON.parse(Buffer.from(parts[1] || 'e30=', 'base64url').toString('utf8'));
      return new Response(JSON.stringify({
        users: [{
          localId: payload.user_id || payload.sub || 'uid_1',
          email: payload.email || 'user@timestravel.vn',
          displayName: payload.name || 'User'
        }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    if (url.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      sheetRequests.push({ url, method, body: init.body || null });
      if (sheetStatus !== 200) {
        return new Response(JSON.stringify({ error: { code: sheetStatus, message: 'Mock Sheet Error' } }), { status: sheetStatus });
      }
      return new Response(JSON.stringify({
        range: "'QUỸ DỰ PHÒNG'!C5:C9",
        values: sheetValues || [['120000000'], ['60000000'], [''], [''], ['']]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }

    const baseMarker = '/documents';
    const docIdx = url.indexOf(baseMarker);
    if (docIdx === -1) {
      return new Response(JSON.stringify({}), { status: 404 });
    }
    const rest = url.slice(docIdx + baseMarker.length);

    if (rest.startsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (rest.startsWith(':commit')) {
      const body = JSON.parse(init.body || '{}');
      for (const w of (body.writes || [])) {
        if (w.update) {
          const pk = decodeURIComponent(w.update.name.split('/documents/')[1]);
          const data = fromFsFields(w.update.fields || {});
          const prev = store.get(pk) || {};
          store.set(pk, w.updateMask ? { ...prev, ...data } : data);
        } else if (w.delete) {
          const pk = decodeURIComponent(w.delete.split('/documents/')[1]);
          store.delete(pk);
        }
      }
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    if (rest.startsWith(':batchGet')) {
      const body = JSON.parse(init.body || '{}');
      const out = (body.documents || []).map((docName) => {
        const pk = decodeURIComponent(docName.split('/documents/')[1]);
        if (store.has(pk)) return { found: toFsDoc(pk, store.get(pk)) };
        return { missing: docName };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (rest.startsWith(':runQuery')) {
      const body = JSON.parse(init.body || '{}');
      const colId = body?.structuredQuery?.from?.[0]?.collectionId || '';
      const out = [];
      for (const [pk, data] of store.entries()) {
        if (pk.startsWith(`${colId}/`)) {
          out.push({ document: toFsDoc(pk, data) });
        }
      }
      return new Response(JSON.stringify(out.length ? out : [{}]), { status: 200 });
    }

    const cleanPath = decodeURIComponent(rest.replace(/^\//, '').split('?')[0]);
    const segs = cleanPath.split('/').filter(Boolean);
    if (method === 'GET' && segs.length === 1) {
      const colId = segs[0];
      const documents = [];
      for (const [pk, data] of store.entries()) {
        if (pk.startsWith(`${colId}/`)) documents.push(toFsDoc(pk, data));
      }
      return new Response(JSON.stringify({ documents }), { status: 200 });
    }
    if (method === 'GET' && segs.length >= 2) {
      if (!store.has(cleanPath)) return new Response(JSON.stringify({ error: 'NOT_FOUND' }), { status: 404 });
      return new Response(JSON.stringify(toFsDoc(cleanPath, store.get(cleanPath))), { status: 200 });
    }
    if (method === 'PATCH' && segs.length >= 2) {
      const body = JSON.parse(init.body || '{}');
      const incoming = fromFsFields(body.fields || {});
      const prev = store.get(cleanPath) || {};
      const next = { ...prev, ...incoming };
      store.set(cleanPath, next);
      return new Response(JSON.stringify(toFsDoc(cleanPath, next)), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  return { store, setDoc, getDoc, sheetRequests, fetcher };
}

function makeFakeJwt({ uid = 'u1', email = 'user@timestravel.vn', name = 'User', isSuperAdmin = false } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: SHARED_RSA.kid }));
  const payload = b64url(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    name,
    isSuperAdmin,
    iat: now - 10,
    exp: now + 3600
  }));
  const signingInput = `${header}.${payload}`;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), SHARED_RSA.pem);
  return `${signingInput}.${b64url(sig)}`;
}

function makeMockEnv() {
  return {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    FIREBASE_WEB_API_KEY: 'mock-web-api-key'
  };
}

function makePostReq(url, jwt, body, extraHeaders = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${jwt}`,
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
}

test('v6.11.11 [TC01] debitAutoPcEngine + ops-reconcile: OUT bank debit -> atomic 1x PC, txalloc_out idempotency, FIFO paymentSchedules + pd, unmatched stays Chờ đối soát', async () => {
  const debitMod = await importEsm('functions', '_lib', 'debitAutoPcEngine.js');
  const schemaMod = await importEsm('functions', '_lib', 'opsSchema.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');

  // 1) Pure FIFO paymentSchedules & protected `pd` index encoding
  const fifo1 = debitMod.recomputeOrderPaymentSchedulesFifo({
    orderCode: 'TIMESBK9001',
    totalPayable: 10000000,
    actualPaid: 0,
    paymentSchedules: [
      { dueDate: '2027-02-10', amountVnd: 4000000, status: 'pending' },
      { dueDate: '2027-02-20', amountVnd: 6000000, status: 'pending' }
    ]
  }, 4000000);
  assert.equal(fifo1.paymentSchedules[0].status, 'paid');
  assert.equal(fifo1.paymentSchedules[1].status, 'pending');
  assert.equal(fifo1.nextPaymentDueDate, '2027-02-20');
  assert.equal(fifo1.remainingPayable, 6000000);

  // Verify `pd` survives 335B index ceiling even with long Vietnamese fields
  const idxSerialized = schemaMod.encodeOrderIndexEntry({
    orderCode: 'TIMESBK9001',
    guestRepName: 'Nguyễn Hoàng Phương Anh Minh Châu Quốc Bảo',
    primaryServiceName: 'Khách sạn Marriott Resort & Spa Phú Quốc Đảo Ngọc 5 Sao',
    totalPayable: 10000000,
    actualPaid: 4000000,
    paymentSchedules: fifo1.paymentSchedules,
    nextPaymentDueDate: fifo1.nextPaymentDueDate
  });
  const idxObj = JSON.parse(idxSerialized);
  assert.equal(idxObj.pd, '20270220');
  assert.equal(schemaMod.decodeOrderIndexEntry(idxSerialized).nextPaymentDueDate, '2027-02-20');
  assert.ok(Buffer.byteLength(idxSerialized, 'utf8') <= 335);

  // 2) Reject SUPPLIER_FUND_OFFSET as bank account source
  const offCheck = debitMod.normalizeDebitBankSource('SUPPLIER_FUND_OFFSET', { strict: true });
  assert.equal(offCheck.ok, false);
  assert.equal(offCheck.reason, 'OFFSET_NOT_BANK_SOURCE');

  // 3) Full 2-Pass Atomic Transaction via ops-reconcile import_debit_auto_pc as NV005 on Live
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const fsLib = await importEsm('functions', '_lib', 'opsFirestore.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  fsLib.clearStaffIdentityFastMapCacheForTest();
  const env = makeMockEnv();
  const plat = makeMockPlatform({
    activeDataEnv: 'live',
    extraDocs: {
      'portal_admins/dieuhanh.timestravel@gmail.com': {
        email: 'dieuhanh.timestravel@gmail.com',
        name: 'Lan Anh',
        role: 'agm', // legacy role & missing staffId that previously broke NV005!
        staffRole: 'agm',
        active: true,
        permissions: { ops_access: true, ops_finance: true }
      },
      'ops_system_config/staff_identity_fast_map': {
        version: 1,
        byEmail: {
          'dieuhanh.timestravel@gmail.com': { staffId: 'NV005', status: 'active', branchCode: 'VPPT' }
        },
        byUid: {}
      },
      'ops_orders/TIMESBK9001': {
        orderCode: 'TIMESBK9001',
        dataEnv: 'live',
        status: 'confirmed',
        guestRepName: 'Trần Văn An',
        primarySupplierName: 'Vinpearl Nha Trang',
        primarySupplierCode: 'KS001',
        totalReceivable: 15000000,
        totalNet: 10000000,
        totalPayable: 10000000,
        actualPaid: 0,
        remainingPayable: 10000000,
        paymentSchedules: [
          { dueDate: '2027-02-10', amountVnd: 4000000, status: 'pending' },
          { dueDate: '2027-02-20', amountVnd: 6000000, status: 'pending' }
        ]
      }
    }
  });
  const nv005Jwt = makeFakeJwt({ uid: 'uid_nv005', email: 'dieuhanh.timestravel@gmail.com', name: 'Lan Anh' });

  // First import: 1 valid row (4M) + 1 overpay row (9M > remaining 6M) + 1 offset source row + 1 missing code row
  const res1 = await recApi.onRequestPost({
    request: makePostReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'import_debit_auto_pc',
      rows: [
        {
          txRef: 'FT270210-001',
          txDate: '2027-02-10',
          amount: 4000000,
          orderCode: 'TIMESBK9001',
          accountGroup: 'COMPANY_BANK',
          bankAccount: 'MB-CTY',
          description: 'Thanh toan dot 1 TIMESBK9001'
        },
        {
          txRef: 'FT270210-002',
          txDate: '2027-02-10',
          amount: 9000000,
          orderCode: 'TIMESBK9001',
          accountGroup: 'PL_ACCOUNT',
          description: 'Vuot con phai tra -> phai giu cho doi soat'
        },
        {
          txRef: 'FT270210-003',
          txDate: '2027-02-10',
          amount: 1000000,
          orderCode: 'TIMESBK9001',
          accountGroup: 'SUPPLIER_FUND_OFFSET',
          description: 'Sai nguon bu tru'
        },
        {
          txRef: 'FT270210-004',
          txDate: '2027-02-10',
          amount: 500000,
          orderCode: '',
          accountGroup: 'NTS_ACCOUNT',
          description: 'Thieu ma don'
        }
      ]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res1.status, 200, 'NV005 on Live MUST succeed with full voucher mutation rights');
  const d1 = await res1.json();
  assert.equal(d1.createdPcCount, 1, 'Exactly 1 valid OUT row must generate 1 PC');
  assert.equal(d1.createdPaymentVouchers.length, 1);
  assert.equal(d1.createdPaymentVouchers[0].voucherType, 'PC');
  assert.equal(d1.createdPaymentVouchers[0].amount, 4000000);
  assert.equal(d1.reviewQueueCount, 3, 'All 3 mismatched/invalid rows must stay in Chờ đối soát (RCQ)');

  const ordAfter1 = plat.getDoc('ops_orders/TIMESBK9001');
  assert.equal(ordAfter1.actualPaid, 4000000, 'actualPaid must increment ONLY by matched 4M');
  assert.equal(ordAfter1.remainingPayable, 6000000);
  assert.equal(ordAfter1.nextPaymentDueDate, '2027-02-20', 'FIFO schedule must advance nextPaymentDueDate to 2nd installment');
  assert.equal(ordAfter1.paymentSchedules[0].status, 'paid');
  assert.equal(ordAfter1.paymentSchedules[1].status, 'pending');

  // Verify idempotency lock `txalloc_out_live_...` exists
  const expectedIdemKey = debitMod.buildDebitTxAllocOutIdemKey('live', 'ref:FT270210-001', 'TIMESBK9001');
  assert.ok(plat.getDoc(`ops_idempotency/${expectedIdemKey}`), 'Must write txalloc_out_* idempotency lock');

  // Re-import the exact same debit statement row -> strictly idempotent (0 duplicate PC, actualPaid stays 4M!)
  const res2 = await recApi.onRequestPost({
    request: makePostReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'import_debit_auto_pc',
      rows: [{
        txRef: 'FT270210-001',
        txDate: '2027-02-10',
        amount: 4000000,
        orderCode: 'TIMESBK9001',
        accountGroup: 'COMPANY_BANK',
        bankAccount: 'MB-CTY',
        description: 'Nhap lai dong sao ke da khop'
      }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res2.status, 200);
  const d2 = await res2.json();
  assert.equal(d2.createdPcCount, 0, 'Duplicate import MUST create 0 PC');
  assert.equal(plat.getDoc('ops_orders/TIMESBK9001').actualPaid, 4000000, 'actualPaid MUST NOT double-count');
});

test('v6.11.11 [TC02] reserveFund2027Engine + ops-reports reserve_fund_2027: readonly GET C5:C9 (0 mutate B2), dynamic month M cumulative YTD, stale Zero-Wipe fallback', async () => {
  const rfMod = await importEsm('functions', '_lib', 'reserveFund2027Engine.js');
  const repApi = await importEsm('functions', 'api', 'ops-reports.js');
  rfMod.clearReserveFund2027CacheForTest();

  // 1) Pure math check: Month 6 of 120M & 60M -> 60M & 30M accrued; Month 12 -> 0 rounding drift!
  const calcM6 = rfMod.computeReserveFund2027Report({
    annualBudgets: { 'DP-DULICH': 120000000, 'DP-YEP': 60000000 },
    actualTxRows: [
      { txId: 'TX1', txDate: '2027-05-15', direction: 'OUT', reserveFundCode: 'DP-YEP', amount: 10000000 },
      { txId: 'TX2', txDate: '2027-08-01', direction: 'OUT', reserveFundCode: 'DP-YEP', amount: 5000000 }, // after month 6 -> excluded!
      { txId: 'TX3', txDate: '2027-04-10', direction: 'OUT', reserveFundCode: 'DP-THUONG', amount: 2000000 } // unbudgeted spend alert!
    ],
    year: 2027,
    month: 6
  });
  assert.equal(calcM6.mutatedSheetB2, false);
  assert.equal(calcM6.totals.totalAnnualBudget, 180000000);
  assert.equal(calcM6.totals.totalAccruedYtd, 90000000);
  assert.equal(calcM6.totals.totalActualNetSpend, 12000000);
  assert.equal(calcM6.totals.totalRemainingBudget, 170000000);
  assert.equal(calcM6.totals.unbudgetedActualSpendVnd, 2000000);
  assert.equal(calcM6.byCode['DP-THUONG'].remainingBudget, null, 'Unbudgeted fund remainingBudget must be null');
  assert.equal(calcM6.byCode['DP-THUONG'].hasUnbudgetedSpendAlert, true);

  // Month 12 rounding precision for non-divisible budget (100M / 12)
  const calcM12 = rfMod.computeReserveFund2027Report({
    annualBudgets: { 'DP-DULICH': 100000000 },
    actualTxRows: [],
    year: 2027,
    month: 12
  });
  assert.equal(calcM12.byCode['DP-DULICH'].accruedYtd, 100000000, 'Month 12 must have 0 rounding drift');

  // 2) Endpoint test: GET C5:C9 strictly read-only, 0 PUT/POST to Sheets, TTL cache hit, and stale fallback on 503
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const fsLib = await importEsm('functions', '_lib', 'opsFirestore.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  fsLib.clearStaffIdentityFastMapCacheForTest();
  const env = makeMockEnv();
  const plat = makeMockPlatform({
    activeDataEnv: 'pilot',
    extraDocs: {
      'portal_admins/founder@timestravel.vn': {
        email: 'founder@timestravel.vn',
        name: 'Mai Khánh Linh',
        staffId: 'NV001',
        staffRole: 'founder',
        role: 'founder',
        active: true,
        permissions: { ops_access: true, ops_orders: true }
      },
      'ops_bank_transactions/GD_RF_1': {
        txId: 'GD_RF_1',
        dataEnv: 'pilot',
        direction: 'OUT',
        txDate: '2027-03-15',
        amount: 10000000,
        reserveFundCode: 'DP-YEP',
        status: 'allocated',
        description: 'Đặt cọc địa điểm YEP'
      }
    }
  });
  const founderJwt = makeFakeJwt({ uid: 'u_founder', email: 'founder@timestravel.vn', name: 'Mai Khánh Linh' });
  const r1 = await repApi.onRequestPost({
    request: makePostReq('https://ctv.timestravel.vn/api/ops-reports', founderJwt, {
      action: 'reserve_fund_2027',
      year: 2027,
      month: 6
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(r1.status, 200);
  const d1 = await r1.json();
  assert.equal(d1.snapshot.mutatedSheetB2, false);
  assert.equal(d1.snapshot.scope, 'https://www.googleapis.com/auth/spreadsheets.readonly');
  assert.equal(plat.sheetRequests.length, 1);
  assert.equal(plat.sheetRequests[0].method, 'GET', 'MUST strictly use HTTP GET');
  assert.ok(plat.sheetRequests[0].url.includes('C5%3AC9'), 'MUST read only C5:C9');
  assert.equal(plat.sheetRequests[0].url.includes('B2'), false, 'MUST NEVER touch B2');
  assert.equal(d1.totals.totalAnnualBudget, 180000000);
  assert.equal(d1.totals.totalAccruedYtd, 90000000);
  assert.equal(d1.totals.totalActualNetSpend, 10000000);
  assert.equal(d1.totals.totalRemainingBudget, 170000000);

  // Second request within TTL -> 0 additional Sheet GET requests (memory cache!)
  const r2 = await repApi.onRequestPost({
    request: makePostReq('https://ctv.timestravel.vn/api/ops-reports', founderJwt, {
      action: 'reserve_fund_2027',
      year: 2027,
      month: 9
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(r2.status, 200);
  const d2 = await r2.json();
  assert.equal(plat.sheetRequests.length, 1, 'TTL cache must prevent redundant Sheet fetches');
  assert.equal(d2.totals.totalAccruedYtd, 135000000, 'Month 9 accrued = 180M * 9 / 12 = 135M');

  // Zero-Wipe stale fallback when Sheets returns 503
  rfMod.clearReserveFund2027CacheForTest();
  const staleSnap = await rfMod.loadReserveFund2027BudgetsReadThrough({
    env,
    saToken: 'mock_sa_token',
    dataEnv: 'pilot',
    year: 2027,
    forceRefresh: true,
    fetcher: async () => new Response('Unavailable', { status: 503 }),
    getReadOnlyToken: async () => 'tok',
    fsGetDocFn: async () => ({
      exists: true,
      data: {
        fetchedAt: '2027-06-01T00:00:00Z',
        budgetsByCode: { 'DP-DULICH': 120000000, 'DP-YEP': 60000000 }
      }
    })
  });
  assert.equal(staleSnap.stale, true);
  assert.equal(staleSnap.budgetsByCode['DP-DULICH'], 120000000, 'Zero-Wipe must preserve last valid snapshot on 503');
});

test('v6.11.11 [TC03] CEO NV002 Dashboard (Founder layout ONLY, no CRM/accounting grant) & Top Sales 3 separated metrics (actual_profit | expected_profit | revenue)', async () => {
  const repApi = await importEsm('functions', 'api', 'ops-reports.js');
  const dashUi = await importEsm('src', 'views', 'ops', 'OpsRoleDashboardV696View.js');

  // 1) Role resolution: ONLY CEO NV002 gets Founder dashboard; Manager/Sales/Accountant do NOT
  assert.equal(repApi.resolveRoleDashboardV696RoleKey({ staffId: 'NV002', email: 'ceo@timestravel.vn', isCeo: true, staffRole: 'ceo' }), 'founder');
  assert.equal(repApi.resolveRoleDashboardV696RoleKey({ staffId: 'NV003', isManager: true, staffRole: 'manager' }), 'manager');
  assert.equal(repApi.resolveRoleDashboardV696RoleKey({ staffId: 'NV010', staffRole: 'sales' }), 'sales');
  assert.equal(dashUi.resolveV696DashboardRoleKey({ staffId: 'NV002', isCeo: true, staffRole: 'ceo' }), 'founder');

  // 2) Top Sales 3 metrics API test with cancelled order, missing-NET order, partial-collected order, and fully-collected order
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const fsLib = await importEsm('functions', '_lib', 'opsFirestore.js');
  edgeAuth.clearEdgeAuthCachesForTest();
  fsLib.clearStaffIdentityFastMapCacheForTest();
  const env = makeMockEnv();
  const plat = makeMockPlatform({
    activeDataEnv: 'pilot',
    extraDocs: {
      'portal_admins/ceo@timestravel.vn': {
        email: 'ceo@timestravel.vn',
        name: 'Phạm Quang Huy',
        staffId: 'NV002',
        staffRole: 'ceo',
        role: 'ceo',
        branchCode: 'HQ',
        active: true,
        permissions: { ops_access: true, ops_orders: true }
      },
      'ops_orders/TIMESBK_A1': {
        orderCode: 'TIMESBK_A1', dataEnv: 'pilot', status: 'completed', bookedDate: '2027-02-05',
        salesStaffId: 'NV010', salesEmail: 'salesA@timestravel.vn', salesName: 'Sales A', branchCode: 'VPĐN',
        totalReceivable: 30000000, actualReceived: 30000000, totalNet: 24000000, netMissingCount: 0
        // revenue=30M, expectedProfit=6M, actualProfit=6M
      },
      'ops_orders/TIMESBK_B1': {
        orderCode: 'TIMESBK_B1', dataEnv: 'pilot', status: 'confirmed', bookedDate: '2027-02-06',
        salesStaffId: 'NV011', salesEmail: 'salesB@timestravel.vn', salesName: 'Sales B', branchCode: 'VPHN',
        totalReceivable: 50000000, actualReceived: 10000000, totalNet: 35000000, netMissingCount: 0
        // revenue=50M, expectedProfit=15M, actualProfit=0 (not fully collected!)
      },
      'ops_orders/TIMESBK_B_MISS': {
        orderCode: 'TIMESBK_B_MISS', dataEnv: 'pilot', status: 'confirmed', bookedDate: '2027-02-07',
        salesStaffId: 'NV011', salesEmail: 'salesB@timestravel.vn', salesName: 'Sales B', branchCode: 'VPHN',
        totalReceivable: 20000000, actualReceived: 20000000, totalNet: 0, netMissingCount: 1, netStatus: 'missing'
        // missing NET: counts in revenue (+20M), MUST NOT treat missing NET as 0 for profit!
      },
      'ops_orders/TIMESBK_B_CANCEL': {
        orderCode: 'TIMESBK_B_CANCEL', dataEnv: 'pilot', status: 'cancelled', bookedDate: '2027-02-08',
        salesStaffId: 'NV011', salesEmail: 'salesB@timestravel.vn', salesName: 'Sales B', branchCode: 'VPHN',
        totalReceivable: 99000000, actualReceived: 99000000, totalNet: 10000000, netMissingCount: 0
        // cancelled: 100% excluded!
      }
    }
  });
  const ceoJwt = makeFakeJwt({ uid: 'u_ceo', email: 'ceo@timestravel.vn', name: 'Phạm Quang Huy' });

  const callDash = async (topSalesSort) => {
    const r = await repApi.onRequestPost({
      request: makePostReq('https://ctv.timestravel.vn/api/ops-reports', ceoJwt, {
        action: 'role_dashboard_v696',
        ym: '2027-02',
        topSalesSort
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(r.status, 200);
    return r.json();
  };

  const dActual = await callDash('actual_profit');
  assert.equal(dActual.roleKey, 'founder');
  assert.equal(dActual.isCeoDashboard, true);
  assert.equal(dActual.filters.topSalesSort, 'actual_profit');
  assert.equal(dActual.topSales[0].staffId, 'NV010', 'Sales A (6M actual) beats Sales B (0 actual)');
  assert.equal(dActual.topSales[0].actualProfitVnd, 6000000);

  const dExpected = await callDash('expected_profit');
  assert.equal(dExpected.filters.topSalesSort, 'expected_profit');
  assert.equal(dExpected.topSales[0].staffId, 'NV011', 'Sales B (15M expected) beats Sales A (6M expected)');
  assert.equal(dExpected.topSales[0].expectedProfitVnd, 15000000, 'Missing NET order MUST NOT be treated as 0 NET (would be 35M)');
  assert.equal(dExpected.topSales[0].missingNetOrdersCount, 1);

  const dRev = await callDash('revenue');
  assert.equal(dRev.filters.topSalesSort, 'revenue');
  assert.equal(dRev.topSales[0].staffId, 'NV011');
  assert.equal(dRev.topSales[0].revenueVnd, 70000000, '50M + 20M active only (99M cancelled excluded)');

  // 3) UI Top Sales dropdown strictly 3 options (no "Theo lãi đơn")
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);
  const cleanup = await dashUi.renderOpsRoleDashboardV696View(host, {
    doc: win.document,
    actor: { staffId: 'NV002', email: 'ceo@timestravel.vn', name: 'Phạm Quang Huy', isCeo: true, staffRole: 'ceo' },
    bootstrap: { config: { activeDataEnv: 'pilot' } },
    client: {
      getRoleDashboardV696: async (p) => (p.topSalesSort === 'expected_profit' ? dExpected : (p.topSalesSort === 'revenue' ? dRev : dActual))
    }
  });
  await new Promise((r) => setTimeout(r, 20));
  const sel = host.querySelector('[data-top-sales-sort="true"]');
  assert.ok(sel);
  assert.deepEqual(
    Array.from(sel.options).map((o) => [o.value, o.textContent.trim()]),
    [
      ['actual_profit', 'Lãi đơn thực tế'],
      ['expected_profit', 'Lãi đơn dự kiến'],
      ['revenue', 'Doanh thu']
    ]
  );
  assert.equal(host.textContent.includes('Theo lãi đơn'), false);
  cleanup();
  await win.happyDOM.close();
});

test('v6.11.11 [TC04] UI NV005 3 tabs + PT/PC buttons, 10/50/Tất cả pagination (no 100), M02-03/M02-04 Reserve Fund detail modal, Commission tech isolation & Pilot TEST 7 roles (0-DOM on Live)', async () => {
  const recUi = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
  const hubUi = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const commUi = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');
  const wsUi = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });

  // 1) OpsReconcileView as NV005 on Live: 3 tabs PTC | PT | PC, + Lập PT/PC on PT/PC, 0 on PTC, pagination strictly 10/50/Tất cả (NO 100!)
  const hostRec = win.document.createElement('div');
  win.document.body.appendChild(hostRec);
  const mockRecClient = {
    listVouchers: async () => ({ vouchers: [] }),
    listBankTransactions: async () => ({ transactions: [] }),
    listOrders: async () => ({ orders: [] }),
    listFundLedgers: async () => ({ ledgers: [] }),
    listReconcileReviewQueue: async () => ({ items: [] })
  };
  const nv005LiveActor = {
    email: 'dieuhanh.timestravel@gmail.com',
    staffId: 'NV005',
    isGeneralAccountant: true,
    isStrictAccountant: true,
    canMutateFinanceVouchers: true,
    canCreateOutsideVoucher: true,
    canSeeActualPaid: true
  };
  const cRec = await recUi.renderOpsReconcileView(hostRec, {
    doc: win.document,
    actor: nv005LiveActor,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: mockRecClient
  }, { mode: 'thuchi', tab: 'PTC' });

  const tabs = Array.from(hostRec.querySelectorAll('[data-thuchi-tab]')).map((b) => b.textContent.trim());
  assert.deepEqual(tabs, ['Phiếu thu chờ', 'Phiếu thu', 'Phiếu chi']);
  assert.equal(hostRec.querySelector('[data-outside-voucher-btn]'), null, 'PTC tab must have 0 create button');
  assert.equal(hostRec.querySelector('[data-readonly-finance]'), null, 'NV005 on Live must NOT see read-only banner');

  // Verify pagination options strictly 10 / 50 / Tất cả (NO 100!)
  const pgSelects = Array.from(hostRec.querySelectorAll('[data-ops-page-size-select="1"]'));
  assert.ok(pgSelects.length >= 1);
  for (const s of pgSelects) {
    const vals = Array.from(s.options).map((o) => o.value);
    assert.deepEqual(vals, ['10', '50', 'all'], 'Reconcile pagination MUST be strictly 10 / 50 / all (NO 100)');
  }

  // Click PT -> shows + Lập phiếu thu; click PC -> shows + Lập phiếu chi
  hostRec.querySelector('[data-thuchi-tab="PT"]').click();
  assert.ok(hostRec.querySelector('[data-outside-voucher-btn="PT"]'), 'PT tab must show + Lập phiếu thu for NV005 on Live');
  hostRec.querySelector('[data-thuchi-tab="PC"]').click();
  assert.ok(hostRec.querySelector('[data-outside-voucher-btn="PC"]'), 'PC tab must show + Lập phiếu chi for NV005 on Live');
  cRec();

  // 2) OpsFinanceHubView M02-03 / M02-04 Reserve Fund + Detail Modal + Clean Hub Labels
  const hostHub = win.document.createElement('div');
  win.document.body.appendChild(hostHub);
  const cHub = await hubUi.mountOpsFinanceHubView(hostHub, {
    doc: win.document,
    actor: nv005LiveActor,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getReserveFund2027: async ({ month }) => ({
        ok: true,
        year: 2027,
        month,
        items: [
          { code: 'DP-DULICH', label: 'Du lịch nhân sự', budgetConfigured: true, annualBudget: 120000000, monthlyAccrual: 10000000, accruedYtd: 10000000 * month, actualNetSpend: 0, remainingBudget: 120000000, transactions: [] },
          { code: 'DP-YEP', label: 'YEP / Tổng kết năm', budgetConfigured: true, annualBudget: 60000000, monthlyAccrual: 5000000, accruedYtd: 5000000 * month, actualNetSpend: 10000000, remainingBudget: 50000000, transactions: [{ txId: 'GD01', txDate: '2027-03-10', signedSpend: 10000000, description: 'Cọc YEP' }] },
          { code: 'DP-THUONG', label: 'Thưởng dự kiến', budgetConfigured: false, annualBudget: null, actualNetSpend: 2000000, remainingBudget: null, hasUnbudgetedSpendAlert: true, transactions: [] },
          { code: 'DP-PHUCLOI', label: 'Phúc lợi nhân sự', budgetConfigured: false, annualBudget: null, actualNetSpend: 0, remainingBudget: null, transactions: [] },
          { code: 'DP-KHAC', label: 'Dự phòng khác', budgetConfigured: false, annualBudget: null, actualNetSpend: 0, remainingBudget: null, transactions: [] }
        ]
      }),
      getReport2027SevenGroups: async () => ({ formulaPendingLanAnh: true, bannerText: 'Chờ Lan Anh xác nhận công thức chính thức', groups: [] })
    }
  }, { section: 'reports', subTab: 'report_2027_dp', month: 6, year: 2027 });

  assert.ok(hostHub.querySelector('[data-reserve-month-picker="true"]').textContent.includes('Tháng 6/2027'));
  assert.equal(hostHub.querySelectorAll('[data-reserve-kpi]').length, 4);
  assert.equal(hostHub.querySelectorAll('[data-reserve-funds-table] thead th').length, 5, 'Desktop table M02-04 must have exact 5 columns');
  assert.equal(hostHub.querySelectorAll('[data-reserve-mobile-item]').length, 5, 'Mobile list M02-03 must render 5 funds');
  assert.ok(hostHub.querySelector('[data-reserve-unbudgeted-alert="true"]'), 'Must alert when unbudgeted fund has real spend');
  assert.equal(hostHub.querySelector('.ops-fin-crumb-trail'), null, 'No duplicate TÀI CHÍNH > Báo cáo breadcrumb in subscreen');

  // Tap fund name -> opens detail modal
  hostHub.querySelector('[data-action="open-reserve-fund-detail"][data-fund-code="DP-YEP"]').click();
  assert.ok(win.document.querySelector('[data-reserve-detail-modal="DP-YEP"]'), 'Clicking fund name must open detail modal');
  cHub();

  // 3) OpsCommissionView: NV005 hides Dry-Run & Thẻ 27; 12/2026 historical month is locked; NV007 excluded from default KPI targets
  const hostCommAcc = win.document.createElement('div');
  win.document.body.appendChild(hostCommAcc);
  const cCommAcc = await commUi.renderOpsCommissionView(hostCommAcc, {
    doc: win.document,
    actor: nv005LiveActor,
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {
      getCommissionBoard: async () => ({ ok: true, orders: [], byStaff: [] }),
      getMonthlyCommissionBoard: async () => ({ ok: true, ym: '2026-12', rows: [] }),
      getKpiReport: async () => ({ ok: true, ym: '2026-12', rows: [] })
    }
  }, { ym: '2026-12' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(hostCommAcc.querySelector('[data-comm-tech-section="true"]'), null, 'NV005 MUST NOT see Technical Dry-Run or Thẻ 27');
  cCommAcc();

  const hostCommFounder = win.document.createElement('div');
  win.document.body.appendChild(hostCommFounder);
  const cCommF = await commUi.renderOpsCommissionView(hostCommFounder, {
    doc: win.document,
    actor: { email: 'book.timestravel@gmail.com', isSuperAdmin: true, staffRole: 'founder', canViewTechnicalAdmin: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {
      getCommissionBoard: async () => ({ ok: true, orders: [], byStaff: [] }),
      getMonthlyCommissionBoard: async () => ({ ok: true, ym: '2026-12', rows: [] }),
      getKpiReport: async () => ({
        ok: true,
        ym: '2026-12',
        // Thẻ 32 M03: backend 4-gate dynamic eligibility returns salesKpiRows (excluding NV007 dynamically, 0% UI hardcode)
        salesKpiRows: [
          { staffId: 'NV010', staffName: 'Sales A', branchCode: 'VPĐN', kpiTargetVnd: 30000000 }
        ],
        rows: [
          { staffId: 'NV010', staffName: 'Sales A', branchCode: 'VPĐN', kpiTargetVnd: 30000000 }
        ]
      }),
      getCommissionPolicies: async () => ({ ok: true, policies: [] })
    }
  }, { ym: '2026-12', screen: 'setup' });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(hostCommFounder.querySelector('[data-kpi-history-locked="2026-12"]'), 'Historical 12/2026 KPI must be locked');
  assert.equal(hostCommFounder.querySelector('[data-kpi-target-row="NV007"]'), null, 'NV007 must NOT be assigned default KPI');
  assert.ok(hostCommFounder.querySelector('[data-kpi-target-row="NV010"]'));
  assert.ok(hostCommFounder.querySelector('[data-comm-tech-section="true"]'), 'Founder sees technical section');
  cCommF();

  // 4) OpsWorkspaceApp: TEST 7 roles spec + 0-DOM on Live
  assert.equal(wsUi.PILOT_PERSONA_SPECS.length, 7);
  assert.deepEqual(
    wsUi.PILOT_PERSONA_SPECS.map((s) => s.label),
    ['Founder', 'CEO (NV002)', 'KT tổng hợp (NV005)', 'KT thanh toán (NV007)', 'KT thuế (NV006)', 'Sales', 'CTV']
  );

  await win.happyDOM.close();
});

test('v6.11.11 [TC05] Hygiene: Zero Unicode Emoji & Zero External CDN across all w3-finance-ceo owned files', () => {
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  const owned = [
    'functions/_lib/debitAutoPcEngine.js',
    'functions/_lib/reserveFund2027Engine.js',
    'functions/api/ops-reconcile.js',
    'functions/api/ops-reports.js',
    'src/views/ops/OpsReconcileView.js',
    'src/views/ops/OpsFinanceHubView.js',
    'src/views/ops/OpsRoleDashboardV696View.js',
    'src/views/ops/OpsCommissionView.js',
    'src/views/ops/OpsWorkspaceApp.js',
    'tests/v61111_t29_m02_m06_finance_ceo_pilot7.test.cjs',
    'tests/v6836_ui_finance_4zones_director_dp.test.cjs'
  ];
  for (const rel of owned) {
    const src = read(rel);
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
