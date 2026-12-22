'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6825-reconcile-2027') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v6825-reconcile-2027');

async function mintJwt(edgeAuth, pem, kid, { uid, email, role = 'sales', isSuperAdmin = false, iat = Math.floor(Date.now() / 1000) - 5 }) {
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

function makeEnv(pem, extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    ...extra
  };
}

function makeReq(url, jwt, body) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const calls = [];
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);
  const countPrefix = (prefix) => {
    let n = 0;
    for (const k of docs.keys()) {
      if (k.startsWith(prefix)) n += 1;
    }
    return n;
  };

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2027-01-05T06:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url, method, body: init.body || '' });

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6825-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const names = Array.isArray(payload.documents) ? payload.documents : [];
      const rows = names.map((fullName) => {
        const rel = fullName.split('/documents/')[1] || '';
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: fullName };
      });
      return new Response(JSON.stringify(rows), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const payload = JSON.parse(init.body || '{}');
      for (const w of (payload.writes || [])) {
        if (w.update?.name) {
          const rel = w.update.name.split('/documents/')[1] || '';
          const parsed = edgeAuth.parseFirestoreDoc(w.update);
          docs.set(rel, parsed);
        } else if (w.delete) {
          const rel = w.delete.split('/documents/')[1] || '';
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2027-01-05T06:00:01Z' })) }), { status: 200 });
    }
    if (url.includes('/documents/')) {
      const after = decodeURIComponent(url.split('/documents/')[1].split('?')[0]);
      const parts = after.split('/').filter(Boolean);
      if (method === 'GET' && parts.length === 1) {
        const prefix = `${parts[0]}/`;
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET' && parts.length >= 2) {
        if (!docs.has(after)) return new Response(JSON.stringify({ error: { code: 404, message: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
      if (method === 'PATCH' && parts.length >= 2) {
        const body = JSON.parse(init.body || '{}');
        const parsed = edgeAuth.parseFirestoreDoc({ name: `projects/timestravelctv/databases/(default)/documents/${after}`, fields: body.fields || {} });
        const prev = docs.get(after) || {};
        docs.set(after, { ...prev, ...parsed });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: 'UNHANDLED_URL', url }), { status: 500 });
  }

  return { docs, calls, setDoc, getDoc, countPrefix, fetcher };
}

function seedBaseUsers(plat) {
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder Linh',
    role: 'super_admin',
    staffRole: 'founder',
    active: true
  });
  plat.setDoc('portal_admins/ketoan@timestravel.vn', {
    email: 'ketoan@timestravel.vn',
    name: 'Lan Anh',
    role: 'accountant',
    staffRole: 'ops_accountant',
    active: true,
    permissions: { ops_access: true }
  });
  plat.setDoc('portal_admins/sales1@timestravel.vn', {
    email: 'sales1@timestravel.vn',
    name: 'Sales 1',
    role: 'sales',
    staffRole: 'sales',
    active: true,
    permissions: { ops_access: true }
  });
}

test('v6.8.25 [TC01] RECONCILE_2027_SPEC contract, paste > 500 rows (650 rows) supported, 80% warning at 4000 rows & 5000 limit', async () => {
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const spec = reconcileMod.RECONCILE_2027_SPEC;

  assert.equal(spec.startDate, '2027-01-01');
  assert.equal(spec.maxRows, 5000);
  assert.equal(spec.warnThresholdRatio, 0.8);
  assert.equal(spec.warnRows, 4000);
  assert.equal(spec.companyPasteRange, 'A2:J5000');
  assert.equal(spec.phuongLinhPasteRange, 'A2:U5000');
  assert.equal(spec.companyConfirmCol, 'L');
  assert.equal(spec.phuongLinhConfirmCol, 'W');
  assert.equal(spec.companySuggestCol, 'Q');
  assert.equal(spec.phuongLinhSuggestCol, 'X');
  assert.equal(spec.companyReasonCol, 'R');
  assert.equal(spec.phuongLinhReasonCol, 'AA');
  assert.equal(spec.emailScanEnabled, false);
  assert.equal(spec.tourkitEnabled, false);

  // Paste beyond legacy 500 rows (650 rows) -> OK, supportedBeyond500 = true, warnCapacity80 = false
  const cap650 = reconcileMod.evaluateReconcile2027Capacity(650);
  assert.equal(cap650.exceedsLegacy500, true);
  assert.equal(cap650.supportedBeyond500, true);
  assert.equal(cap650.warnCapacity80, false);
  assert.equal(cap650.status, 'OK');
  assert.equal(cap650.usagePct, 13);

  // At 80% threshold (4000 rows) -> warnCapacity80 = true, WARNING_80
  const cap4000 = reconcileMod.evaluateReconcile2027Capacity(4000);
  assert.equal(cap4000.warnCapacity80, true);
  assert.equal(cap4000.overCapacity, false);
  assert.equal(cap4000.status, 'WARNING_80');
  assert.equal(cap4000.usagePct, 80);
  assert.ok(cap4000.warningMessage.includes('80%'));

  // Beyond 5000 rows (5001 rows) -> OVER_CAPACITY
  const cap5001 = reconcileMod.evaluateReconcile2027Capacity(5001);
  assert.equal(cap5001.overCapacity, true);
  assert.equal(cap5001.supportedBeyond500, false);
  assert.equal(cap5001.status, 'OVER_CAPACITY');
});

test('v6.8.25 [TC02] Block suggestion columns Q/X (SUGGESTION_COLUMN_READONLY) & reject invalid column with 0 writes', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seedBaseUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });

  for (const col of ['Q', 'X']) {
    const res = await reconcileMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
        action: 'reconcile_confirm_yellow_cell',
        sourceColumn: col,
        amountVnd: 3000000,
        yellowCellValue: 'TIMESBK2701',
        txDateIso: '2027-01-10',
        bankAccountKey: 'TCB-CTY',
        txRefNormalized: 'FT270110Q1'
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 400);
    const json = await res.json();
    assert.equal(json.ok, false);
    assert.equal(json.error, 'SUGGESTION_COLUMN_READONLY');
    assert.equal(json.autoSendToCustomer, false);
    assert.equal(json.autoVatFromPaymentDate, false);
  }

  // Invalid column (e.g. 'A')
  const resInvalid = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'A',
      amountVnd: 3000000,
      yellowCellValue: 'TIMESBK2701'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(resInvalid.status, 400);
  const jInv = await resInvalid.json();
  assert.equal(jInv.error, 'INVALID_CONFIRM_COLUMN');
  assert.equal(plat.countPrefix('ops_vouchers_cash/'), 0, 'Must perform 0 voucher writes');
});

test('v6.8.25 [TC03] Yellow cell L/W atomic split (8tr = 3tr + 5tr) succeeds vs mismatched (3tr + 4tr) holds pending with 0 partial writes', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seedBaseUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });
  plat.setDoc('ops_orders/TIMESBK2701', {
    orderCode: 'TIMESBK2701',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Khach Split 1',
    totalReceivable: 3000000,
    actualReceived: 0,
    remainingReceivable: 3000000
  });
  plat.setDoc('ops_orders/TIMESBK2702', {
    orderCode: 'TIMESBK2702',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Khach Split 2',
    totalReceivable: 5000000,
    actualReceived: 0,
    remainingReceivable: 5000000
  });

  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });

  // 1) Mismatched split (3tr + 4tr != 8tr) -> HOLD_PENDING, 0 partial writes!
  const resMismatch = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'L',
      amountVnd: 8000000,
      yellowCellValue: 'TIMESBK2701:3000000; TIMESBK2702:4000000',
      txDateIso: '2027-01-12',
      bankAccountKey: 'TCB-CTY',
      txRefNormalized: 'FT270112MISMATCH',
      sheetRowIndex: 620
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(resMismatch.status, 200);
  const jMismatch = await resMismatch.json();
  assert.equal(jMismatch.ok, true);
  assert.equal(jMismatch.holdPending, true);
  assert.equal(jMismatch.action, 'HOLD_PENDING');
  assert.equal(jMismatch.reason, 'ALLOCATION_SUM_MISMATCH');
  assert.equal(jMismatch.partialWrites, 0);
  assert.equal(jMismatch.createdVouchers.length, 0);
  assert.equal(jMismatch.autoVatFromPaymentDate, false);
  assert.equal(jMismatch.autoSendToCustomer, false);
  assert.equal(plat.countPrefix('ops_vouchers_cash/'), 0, '0 PT created on mismatch');
  assert.equal(plat.getDoc('ops_orders/TIMESBK2701').actualReceived, 0, 'Order 1 untouched');
  assert.equal(plat.getDoc('ops_orders/TIMESBK2702').actualReceived, 0, 'Order 2 untouched');

  // 2) Exact 1 VND mismatch (3tr + 4,999,999 != 8tr) -> HOLD_PENDING, 0 partial writes!
  const resOneVnd = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'L',
      amountVnd: 8000000,
      allocations: [
        { orderCode: 'TIMESBK2701', amountVnd: 3000000 },
        { orderCode: 'TIMESBK2702', amountVnd: 4999999 }
      ],
      txDateIso: '2027-01-12',
      bankAccountKey: 'TCB-CTY',
      txRefNormalized: 'FT270112ONEVND'
    }),
    env,
    fetcher: plat.fetcher
  });
  const jOneVnd = await resOneVnd.json();
  assert.equal(jOneVnd.holdPending, true);
  assert.equal(jOneVnd.reason, 'ALLOCATION_SUM_MISMATCH');
  assert.equal(plat.countPrefix('ops_vouchers_cash/'), 0);

  // 3) Valid exact split (8tr = 3tr + 5tr) at row 650 (beyond 500) -> Atomic ISSUE_RECEIPT with 2 PT!
  const resOk = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'L',
      amountVnd: 8000000,
      yellowCellValue: 'TIMESBK2701:3000000; TIMESBK2702:5000000',
      txDateIso: '2027-01-12',
      bankAccountKey: 'TCB-CTY',
      txRefNormalized: 'FT270112SPLIT8M',
      sheetRowIndex: 650,
      totalSheetRows: 4050
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(resOk.status, 200);
  const jOk = await resOk.json();
  assert.equal(jOk.ok, true);
  assert.equal(jOk.action, 'ISSUE_RECEIPT');
  assert.equal(jOk.holdPending, false);
  assert.equal(jOk.reopenedExisting, false);
  assert.equal(jOk.voucherNos.length, 2);
  assert.equal(jOk.createdVouchers.length, 2);
  assert.equal(jOk.autoVatFromPaymentDate, false);
  assert.equal(jOk.autoSendToCustomer, false);
  assert.equal(jOk.capacity.warnCapacity80, true);
  assert.equal(plat.getDoc('ops_orders/TIMESBK2701').actualReceived, 3000000);
  assert.equal(plat.getDoc('ops_orders/TIMESBK2702').actualReceived, 5000000);

  // 4) Replay exact same L1 tuple -> REOPEN_EXISTING (0 duplicate PT!)
  const resReplay = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'L',
      amountVnd: 8000000,
      yellowCellValue: 'TIMESBK2701:3000000; TIMESBK2702:5000000',
      txDateIso: '2027-01-12',
      bankAccountKey: 'TCB-CTY',
      txRefNormalized: 'FT270112SPLIT8M'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(resReplay.status, 200);
  const jReplay = await resReplay.json();
  assert.equal(jReplay.reopenedExisting, true);
  assert.equal(jReplay.action, 'REOPEN_EXISTING');
  assert.deepEqual(jReplay.voucherNos, jOk.voucherNos);
  assert.equal(jReplay.createdVouchers.length, 0);
  assert.equal(jReplay.autoVatFromPaymentDate, false);
  assert.equal(jReplay.autoSendToCustomer, false);
  assert.equal(plat.countPrefix('ops_vouchers_cash/'), 2, 'Must NOT create duplicate PTs on L1 replay');
});

test('v6.8.25 [TC04] Dec deposit + Jan final balance: does NOT re-issue Dec PT, autoVatFromPaymentDate=false, autoSendToCustomer=false', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seedBaseUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });
  plat.setDoc('ops_orders/TIMESBK2612', {
    orderCode: 'TIMESBK2612',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Khach Coc T12',
    totalReceivable: 8000000,
    actualReceived: 3000000,
    remainingReceivable: 5000000
  });
  // Existing Dec 2026 deposit PT + L1 lock
  const decKey = await reconcileMod.computeReconcile2027L1KeyAsync({
    bankAccountKey: 'VCB-PL',
    txRefNormalized: 'FT261220DEP',
    txDateIso: '2026-12-20',
    direction: 'IN',
    amountVnd: 3000000
  });
  plat.setDoc('ops_counters/live_PT', {
    prefix: 'PT',
    startNumber: 1001,
    currentSeq: 1001
  });
  plat.setDoc('ops_vouchers_cash/PT1001', {
    voucherNo: 'PT1001',
    voucherType: 'PT',
    status: 'active',
    dataEnv: 'live',
    orderCode: 'TIMESBK2612',
    amount: 3000000,
    txDate: '2026-12-20'
  });
  plat.setDoc(`ops_idempotency/rec_l1_live_${decKey}`, {
    reconcileIdemKey: decKey,
    voucherNo: 'PT1001',
    voucherNos: ['PT1001'],
    txId: 'GD0001'
  });

  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });

  // Re-submitting Dec deposit -> REOPEN_EXISTING (does not re-issue old PT1001)
  const rDecReplay = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'W',
      amountVnd: 3000000,
      yellowCellValue: 'TIMESBK2612',
      txDateIso: '2026-12-20',
      bankAccountKey: 'VCB-PL',
      txRefNormalized: 'FT261220DEP'
    }),
    env,
    fetcher: plat.fetcher
  });
  const jDec = await rDecReplay.json();
  assert.equal(jDec.reopenedExisting, true);
  assert.equal(jDec.voucherNo, 'PT1001');
  assert.equal(jDec.autoVatFromPaymentDate, false);
  assert.equal(jDec.autoSendToCustomer, false);

  // Paying remaining 5tr in Jan 2027 via yellow cell W -> issues 1 new PT for 5tr only, preserves PT1001
  const rJan = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'W',
      amountVnd: 5000000,
      yellowCellValue: 'TIMESBK2612',
      txDateIso: '2027-01-05',
      bankAccountKey: 'VCB-PL',
      txRefNormalized: 'FT270105BAL'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rJan.status, 200);
  const jJan = await rJan.json();
  assert.equal(jJan.action, 'ISSUE_RECEIPT');
  assert.equal(jJan.reopenedExisting, false);
  assert.equal(jJan.preservedPriorReceipts, true);
  assert.equal(jJan.createdVouchers.length, 1);
  assert.equal(jJan.createdVouchers[0].amount, 5000000);
  assert.equal(jJan.createdVouchers[0].autoVatFromPaymentDate, false);
  assert.equal(jJan.createdVouchers[0].autoSendToCustomer, false);
  assert.equal(jJan.autoVatFromPaymentDate, false);
  assert.equal(jJan.autoSendToCustomer, false);
  assert.equal(plat.getDoc('ops_orders/TIMESBK2612').actualReceived, 8000000);
  assert.equal(plat.getDoc('ops_orders/TIMESBK2612').remainingReceivable, 0);
  assert.equal(plat.getDoc('ops_vouchers_cash/PT1001').amount, 3000000, 'Prior Dec PT untouched');
});

test('v6.8.25 [TC05] Kill-Switch 423 & RBAC 403 enforced on reconcile_confirm_yellow_cell', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seedBaseUsers(plat);
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: 'live',
    killSwitchFinanceWrite: true,
    killSwitchReason: 'Tam khoa doi soat 2027'
  });

  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });
  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-sales1', email: 'sales1@timestravel.vn', role: 'sales' });

  // Founder -> 403 ACCOUNTANT_ONLY_MUTATION
  const rFounder = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', founderJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'L',
      amountVnd: 2000000,
      yellowCellValue: 'TIMESBK2701'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rFounder.status, 403);
  assert.equal((await rFounder.json()).error, 'ACCOUNTANT_ONLY_MUTATION');

  // Sales -> 403 ACCOUNTANT_ONLY_MUTATION
  const rSales = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', salesJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'L',
      amountVnd: 2000000,
      yellowCellValue: 'TIMESBK2701'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSales.status, 403);
  assert.equal((await rSales.json()).error, 'ACCOUNTANT_ONLY_MUTATION');

  // Accountant with Kill-Switch ON -> 423 FOUNDER_KILL_SWITCH_FINANCE_WRITE
  const rAccKs = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'L',
      amountVnd: 2000000,
      yellowCellValue: 'TIMESBK2701'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rAccKs.status, 423);
  assert.equal((await rAccKs.json()).error, 'FOUNDER_KILL_SWITCH_FINANCE_WRITE');
});

test('v6.8.25 [TC06] OpsReconcileView Reconcile 2027 status strip, banner helper & Zero-Emoji audit', async () => {
  const viewMod = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
  const recViewSrc = read('src/views/ops/OpsReconcileView.js');
  const recApiSrc = read('functions/api/ops-reconcile.js');

  const stOk = viewMod.computeReconcile2027BannerState(650);
  assert.equal(stOk.counterLabel, '650 / 5.000 dòng');
  assert.equal(stOk.warnCapacity80, false);

  const stWarn = viewMod.computeReconcile2027BannerState(4000);
  assert.equal(stWarn.counterLabel, '4.000 / 5.000 dòng');
  assert.equal(stWarn.warnCapacity80, true);
  assert.ok(stWarn.warningText.includes('80%'));

  assert.ok(recViewSrc.includes('Đối soát 2027'));
  assert.ok(recViewSrc.includes('A2:J5000'));
  assert.ok(recViewSrc.includes('A2:U5000'));
  assert.ok(recViewSrc.includes('không đè cột K'));
  assert.ok(recViewSrc.includes('không đè cột V'));
  assert.ok(recViewSrc.includes('ô vàng xác nhận L'));
  assert.ok(recViewSrc.includes('không tự gửi Phiếu thu cho khách'));

  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  assert.equal(emojiRe.test(recViewSrc), false, 'Zero-Emoji in OpsReconcileView.js');
  assert.equal(emojiRe.test(recApiSrc), false, 'Zero-Emoji in ops-reconcile.js');
});
