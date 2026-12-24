'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));

function makeRsa(kid = 'kid-v6836-reconcile-2027') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa('kid-v6836-reconcile-2027');
const LIVE_RECONCILE_SHEET_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';
const FORBIDDEN_TEMPLATE_1 = '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY';
const FORBIDDEN_TEMPLATE_2 = '1Va-ROpyY1vH_UizSIiF3dku5yeMfdjwllgJ4Sd93JEI';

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
    RECONCILE_2027_SHEET_ID: LIVE_RECONCILE_SHEET_ID,
    ...extra
  };
}

function makeReq(url, jwt, body, extraHeaders = {}) {
  return new Request(url, {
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

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const calls = [];
  const sheetsBatchUpdates = [];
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
  const listPrefix = (prefix) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(prefix)) out.push({ id: k.slice(prefix.length), data: structuredClone(v) });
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
      updateTime: '2027-01-15T06:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url, method, body: init.body || '' });

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v6836-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes('/values:batchUpdate')) {
      const payload = JSON.parse(init.body || '{}');
      sheetsBatchUpdates.push({ url, headers: init.headers, payload });
      return new Response(
        JSON.stringify({
          spreadsheetId: LIVE_RECONCILE_SHEET_ID,
          totalUpdatedCells: Array.isArray(payload.data) ? payload.data.length : 0,
          totalUpdatedRows: 1
        }),
        { status: 200 }
      );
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
          if (w.updateMask?.fieldPaths?.length && docs.has(rel)) {
            const cur = docs.get(rel);
            for (const fp of w.updateMask.fieldPaths) cur[fp] = parsed[fp];
            docs.set(rel, cur);
          } else {
            docs.set(rel, parsed);
          }
        } else if (w.delete) {
          const rel = w.delete.split('/documents/')[1] || '';
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2027-01-15T06:00:01Z' })) }), { status: 200 });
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

  return { docs, calls, sheetsBatchUpdates, setDoc, getDoc, countPrefix, listPrefix, fetcher };
}

function seedBaseUsers(plat) {
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder Linh',
    role: 'super_admin',
    staffRole: 'founder',
    active: true
  });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Super Admin',
    role: 'super_admin',
    staffRole: 'super_admin',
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

test('v6.8.36 [TC01] Backward-compat RECONCILE_2027_SPEC + RECONCILE_2027_V23_1_SPEC + M/Q/X read-only suggestion blocking', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  // Backward compat untouched
  assert.equal(reconcileMod.RECONCILE_2027_SPEC.companySuggestCol, 'Q');
  assert.equal(reconcileMod.RECONCILE_2027_SPEC.phuongLinhSuggestCol, 'X');

  // New v23.1 spec exported with exact mapping
  const v23 = reconcileMod.RECONCILE_2027_V23_1_SPEC;
  assert.equal(v23.version, '23.1');
  assert.equal(v23.companyConfirmCol, 'L');
  assert.equal(v23.companySuggestCol, 'M');
  assert.equal(v23.companyCategoryCol, 'N');
  assert.equal(v23.companyNoteCol, 'O');
  assert.equal(v23.phuongLinhConfirmCol, 'W');
  assert.equal(v23.phuongLinhSuggestCol, 'X');
  assert.equal(v23.phuongLinhCategoryCol, 'Y');
  assert.equal(v23.phuongLinhNoteCol, 'Z');
  assert.equal(v23.sharedRight.reviewStatusCol, 'AF');
  assert.equal(v23.sharedRight.allocationControlCol, 'AG');
  assert.equal(v23.sharedRight.directorPartyCol, 'AI');
  assert.equal(v23.sharedRight.reserveFundCodeCol, 'AJ');
  assert.equal(v23.sharedRight.reserveFundFormulaRange, 'AK:AM');
  assert.deepEqual(v23.realSourceIds, ['COMPANY_BANK', 'PL_ACCOUNT', 'NTS_ACCOUNT', 'OTHER_SOURCE']);
  assert.equal(v23.offsetSource.id, 'SUPPLIER_FUND_OFFSET');
  assert.equal(v23.maxRowsPerTab, 5000);
  assert.equal(v23.summaryMaxRows, 10005);

  seedBaseUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });
  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });

  for (const col of ['M', 'Q', 'X']) {
    const res = await reconcileMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
        action: 'reconcile_confirm_yellow_cell',
        sourceColumn: col,
        amountVnd: 2000000,
        yellowCellValue: 'TIMESBK2701',
        txDateIso: '2027-01-10',
        bankAccountKey: 'TCB-CTY',
        txRefNormalized: `FT27_${col}`
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(res.status, 400, `Column ${col} must be rejected`);
    const json = await res.json();
    assert.equal(json.error, 'SUGGESTION_COLUMN_READONLY');
  }
  assert.equal(plat.countPrefix('ops_vouchers_cash/'), 0);
});

test('v6.8.36 [TC02] list_transactions_paginated: pagination, 4 real sources vs SUPPLIER_FUND_OFFSET, 30 categories, color filter, 5000/10005 & 80% warning', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seedBaseUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });

  // Seed 62 transactions across 4 real sources + separated SUPPLIER_FUND_OFFSET
  for (let i = 1; i <= 55; i++) {
    plat.setDoc(`ops_bank_transactions/GD${String(i).padStart(4, '0')}`, {
      txId: `GD${String(i).padStart(4, '0')}`,
      dataEnv: 'live',
      direction: i % 2 === 0 ? 'OUT' : 'IN',
      amount: 1000000 * i,
      allocatedAmount: i <= 30 ? 1000000 * i : 0,
      remainingAmount: i <= 30 ? 0 : 1000000 * i,
      status: i <= 30 ? 'allocated' : 'unallocated',
      fundAccountGroup: 'COMPANY_BANK',
      category30Id: i % 2 === 0 ? 'THANH_TOAN_NCC' : 'THU_KHAC',
      category30Label: i % 2 === 0 ? 'Thanh toán NCC' : 'Thu khác',
      txDate: `2027-01-${String((i % 28) + 1).padStart(2, '0')}`,
      sheetRowIndex: i === 55 ? 4100 : i + 1, // triggers 80% per-tab warning (>= 4000)
      description: `Giao dich ${i}`
    });
  }
  plat.setDoc('ops_bank_transactions/GD0056', {
    txId: 'GD0056',
    dataEnv: 'live',
    direction: 'IN',
    amount: 5000000,
    allocatedAmount: 0,
    remainingAmount: 5000000,
    fundAccountGroup: 'OTHER_SOURCE',
    statusColumnLabel: 'Công nợ Linh Huy', // legacy label -> normalizes to CONG_NO_GIAM_DOC
    directorParty: 'Mai Khánh Linh',
    txDate: '2027-01-20',
    sheetRowIndex: 4200, // combined 4100 + 4200 = 8300 >= 8004 (80% of 10005 summary!)
    description: 'Khach CK qua GD'
  });
  plat.setDoc('ops_bank_transactions/GD0057', {
    txId: 'GD0057',
    dataEnv: 'live',
    direction: 'OUT',
    amount: 3000000,
    allocatedAmount: 0,
    remainingAmount: 3000000,
    fundAccountGroup: 'SUPPLIER_FUND_OFFSET',
    isSupplierFundOffset: true,
    category30Id: 'BU_TRU_CONG_NO_QUY',
    category30Label: 'Bù trừ công nợ/quỹ',
    rowColorState: 'red',
    txDate: '2027-01-21',
    description: 'Bu tru quy NCC Vinpearl'
  });

  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });

  // 1) Page 1 default pageSize=50 (clamped max 200)
  const rPage1 = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'list_transactions_paginated',
      page: 1,
      pageSize: 50
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPage1.status, 200);
  const j1 = await rPage1.json();
  assert.equal(j1.ok, true);
  assert.equal(j1.totalItems, 57);
  assert.equal(j1.items.length, 50);
  assert.equal(j1.totalPages, 2);
  assert.equal(j1.hasNextPage, true);
  assert.equal(j1.sourceBreakdown.realSources.COMPANY_BANK, 55);
  assert.equal(j1.sourceBreakdown.realSources.OTHER_SOURCE, 1);
  assert.equal(j1.sourceBreakdown.supplierFundOffset.count, 1);
  assert.equal(j1.sourceBreakdown.supplierFundOffset.separatedFromRealSources, true);
  assert.equal(j1.capacity.maxRows, 5000);
  assert.equal(j1.capacity.warnCapacity80, true);
  assert.equal(j1.capacity.summaryMaxRows, 10005);
  assert.equal(j1.capacity.summaryWarnCapacity80, true);
  assert.equal(j1.reconcile2027V23Spec.version, '23.1');

  // 2) Filter SUPPLIER_FUND_OFFSET (separated from 4 real sources)
  const rOffset = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'list_transactions_paginated',
      sourceGroup: 'SUPPLIER_FUND_OFFSET',
      rowColorState: 'red',
      search: 'vinpearl'
    }),
    env,
    fetcher: plat.fetcher
  });
  const jOff = await rOffset.json();
  assert.equal(jOff.totalItems, 1);
  assert.equal(jOff.items[0].txId, 'GD0057');
  assert.equal(jOff.items[0].effectiveSourceGroup, 'SUPPLIER_FUND_OFFSET');

  // 3) Filter by legacy category 'Công nợ Linh Huy' -> matches normalized 'Công nợ Giám đốc'
  const rDir = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'list_transactions_paginated',
      category30: 'Công nợ Linh Huy'
    }),
    env,
    fetcher: plat.fetcher
  });
  const jDir = await rDir.json();
  assert.equal(jDir.totalItems, 1);
  assert.equal(jDir.items[0].txId, 'GD0056');
  assert.equal(jDir.items[0].category30Id, 'CONG_NO_GIAM_DOC');
  assert.equal(jDir.items[0].category30Label, 'Công nợ Giám đốc');
});

test('v6.8.36 [TC03] preview_multi_code_allocation: :/=/; parsing, order verification, category-direction check, partial surplus & Exception 21.5', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seedBaseUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });
  plat.setDoc('ops_orders/TIMESBK2701', {
    orderCode: 'TIMESBK2701',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Khach 1',
    totalReceivable: 5000000,
    actualReceived: 0,
    remainingReceivable: 5000000
  });
  plat.setDoc('ops_orders/TIMESTD2702', {
    orderCode: 'TIMESTD2702',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Khach 2',
    totalReceivable: 4000000,
    actualReceived: 0,
    remainingReceivable: 4000000
  });

  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });

  // 1) Partial surplus with mixed `:` / `=` / `;` -> green_partial_surplus + normalized cell text
  const rSurplus = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'preview_multi_code_allocation',
      rawCell: 'TIMESBK2701: 3000000; TIMESTD2702 = 2000000',
      expectedAmount: 6500000,
      direction: 'IN',
      accountGroup: 'OTHER_SOURCE',
      category30: 'Công nợ Giám đốc',
      directorParty: 'Mai Khánh Linh'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSurplus.status, 200);
  const jSurplus = await rSurplus.json();
  assert.equal(jSurplus.valid, true);
  assert.equal(jSurplus.rowColorState, 'green_partial_surplus');
  assert.equal(jSurplus.isPartialSurplus, true);
  assert.equal(jSurplus.surplusAmount, 1500000);
  assert.equal(jSurplus.normalizedCellText, 'TIMESBK2701: 3,000,000\nTIMESTD2702: 2,000,000');
  assert.equal(jSurplus.directorException.isDualPosting, true);
  assert.equal(jSurplus.missingOrderCodes.length, 0);

  // 2) Wrong category direction (Thanh toán NCC is OUT-only, sent with IN) + missing order -> red
  const rBad = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'preview_multi_code_allocation',
      rawCell: 'TIMESDVL9999: 1000000',
      expectedAmount: 1000000,
      direction: 'IN',
      category30: 'Thanh toán NCC'
    }),
    env,
    fetcher: plat.fetcher
  });
  const jBad = await rBad.json();
  assert.equal(jBad.valid, false);
  assert.equal(jBad.rowColorState, 'red');
  assert.equal(jBad.categoryValidation.errorCode, 'CATEGORY_DIRECTION_MISMATCH');
  assert.deepEqual(jBad.missingOrderCodes, ['TIMESDVL9999']);

  // 3) Empty incomplete cell -> white
  const rEmpty = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'preview_multi_code_allocation',
      rawCell: '',
      expectedAmount: 1000000,
      direction: 'IN'
    }),
    env,
    fetcher: plat.fetcher
  });
  const jEmpty = await rEmpty.json();
  assert.equal(jEmpty.rowColorState, 'white');
});

test('v6.8.36 [TC04] Partial surplus holding voucher (allowPartialSurplus: true) & closed-period 409 PERIOD_CLOSED_USE_ADJUSTMENT', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seedBaseUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });
  plat.setDoc('ops_orders/TIMESBK2710', {
    orderCode: 'TIMESBK2710',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Khach Du',
    totalReceivable: 5000000,
    actualReceived: 0,
    remainingReceivable: 5000000
  });
  // Freeze 2027-01 period
  plat.setDoc('ops_operating_closures/live_period_2027-01', {
    closureId: 'live_period_2027-01',
    dataEnv: 'live',
    periodKey: '2027-01',
    status: 'closed',
    frozenSnapshot: true
  });

  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });

  // 1) Closed period 2027-01 -> 409 PERIOD_CLOSED_USE_ADJUSTMENT on yellow cell confirm
  const rClosed = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'L',
      amountVnd: 5000000,
      yellowCellValue: 'TIMESBK2710: 5000000',
      txDateIso: '2027-01-18',
      bankAccountKey: 'TCB-CTY',
      txRefNormalized: 'FT270118CLOSED'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rClosed.status, 409);
  const jClosed = await rClosed.json();
  assert.equal(jClosed.error, 'PERIOD_CLOSED_USE_ADJUSTMENT');

  // 2) Closed period 2027-01 -> 409 PERIOD_CLOSED_USE_ADJUSTMENT on allocate
  plat.setDoc('ops_bank_transactions/GD_CLOSED', {
    txId: 'GD_CLOSED',
    dataEnv: 'live',
    direction: 'IN',
    amount: 5000000,
    allocatedAmount: 0,
    remainingAmount: 5000000,
    txDate: '2027-01-19',
    accountGroup: 'COMPANY_BANK'
  });
  const rAllocClosed = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'allocate',
      txId: 'GD_CLOSED',
      allocations: [{ orderCode: 'TIMESBK2710', amount: 5000000 }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rAllocClosed.status, 409);
  assert.equal((await rAllocClosed.json()).error, 'PERIOD_CLOSED_USE_ADJUSTMENT');

  // 3) Open period 2027-02 with allowPartialSurplus: true (6.5tr received, 5tr allocated -> PT 5tr + PTC pending 1.5tr)
  const rOpenSurplus = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'L',
      amountVnd: 6500000,
      yellowCellValue: 'TIMESBK2710: 5000000',
      allowPartialSurplus: true,
      txDateIso: '2027-02-05',
      bankAccountKey: 'TCB-CTY',
      txRefNormalized: 'FT270205SURPLUS'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rOpenSurplus.status, 200);
  const jSurplus = await rOpenSurplus.json();
  assert.equal(jSurplus.action, 'ISSUE_RECEIPT');
  assert.equal(jSurplus.isPartialSurplus, true);
  assert.equal(jSurplus.surplusAmount, 1500000);
  assert.equal(jSurplus.rowColorState, 'green_partial_surplus');
  assert.equal(jSurplus.createdVouchers.length, 1);
  assert.equal(jSurplus.createdVouchers[0].amount, 5000000);
  assert.ok(jSurplus.surplusPendingVoucher, 'Must create pending holding voucher for surplus');
  assert.equal(jSurplus.surplusPendingVoucher.amount, 1500000);
  assert.equal(jSurplus.surplusPendingVoucher.status, 'pending');
  assert.equal(jSurplus.surplusPendingVoucher.pendingReason, 'PARTIAL_SURPLUS_REMAINDER');
  assert.equal(plat.getDoc('ops_orders/TIMESBK2710').actualReceived, 5000000);
  assert.equal(plat.getDoc(`ops_bank_transactions/${jSurplus.txId}`).remainingAmount, 1500000);
});

test('v6.8.36 [TC05] Exception 21.5: OTHER_SOURCE dual posting (booking PT + DIRECTOR_DEBT) vs COMPANY_BANK repayment (NO double-credit booking!)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seedBaseUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });
  plat.setDoc('ops_orders/TIMESBK2720', {
    orderCode: 'TIMESBK2720',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Khach Ngoai Le 21.5',
    totalReceivable: 10000000,
    actualReceived: 0,
    remainingReceivable: 10000000
  });

  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });

  // Case A: Customer pays 4tr into Director account (OTHER_SOURCE + Công nợ Giám đốc + Mai Khánh Linh + booking code in L)
  const rDual = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'L',
      fundAccountGroup: 'OTHER_SOURCE',
      category30: 'Công nợ Giám đốc',
      directorParty: 'Mai Khánh Linh',
      amountVnd: 4000000,
      yellowCellValue: 'TIMESBK2720: 4000000',
      txDateIso: '2027-02-10',
      bankAccountKey: 'NGUON-KHAC-LINH',
      txRefNormalized: 'FT270210EX215'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rDual.status, 200);
  const jDual = await rDual.json();
  assert.equal(jDual.action, 'ISSUE_RECEIPT');
  assert.equal(jDual.exception215Applied, true);
  assert.equal(jDual.createdVouchers.length, 1);
  assert.equal(plat.getDoc('ops_orders/TIMESBK2720').actualReceived, 4000000);
  assert.ok(jDual.directorDebtEntry);
  assert.equal(jDual.directorDebtEntry.ledgerType, 'DIRECTOR_DEBT');
  assert.equal(jDual.directorDebtEntry.directorParty, 'Mai Khánh Linh');
  assert.equal(jDual.directorDebtEntry.signedDelta, 4000000);
  assert.equal(plat.getDoc(`ops_fund_ledgers/${jDual.directorDebtEntry.ledgerEntryId}`).signedDelta, 4000000);

  // Case B: Director remits 4tr back to COMPANY_BANK (IN) -> ONLY reduces director debt, NEVER double-credits booking!
  const rRemit = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'L',
      fundAccountGroup: 'COMPANY_BANK',
      category30: 'Công nợ Giám đốc',
      directorParty: 'Mai Khánh Linh',
      amountVnd: 4000000,
      yellowCellValue: 'TIMESBK2720: 4000000', // even if accidentally pasted, MUST NOT double-credit booking!
      txDateIso: '2027-02-11',
      bankAccountKey: 'TCB-CTY',
      txRefNormalized: 'FT270211REMIT'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rRemit.status, 200);
  const jRemit = await rRemit.json();
  assert.equal(jRemit.action, 'REDUCE_DIRECTOR_DEBT');
  assert.equal(jRemit.bookingCredited, false);
  assert.equal(jRemit.createdVouchers.length, 0);
  assert.equal(jRemit.directorDebtDelta, -4000000);
  assert.equal(jRemit.directorDebtEntry.ledgerType, 'DIRECTOR_DEBT');
  assert.equal(jRemit.directorDebtEntry.signedDelta, -4000000);
  // Booking actualReceived MUST stay 4,000,000 (NOT 8,000,000!)
  assert.equal(plat.getDoc('ops_orders/TIMESBK2720').actualReceived, 4000000);
  // Net director debt across the 2 entries = +4tr - 4tr = 0
  const debtEntries = plat.listPrefix('ops_fund_ledgers/').filter((x) => x.data.ledgerType === 'DIRECTOR_DEBT');
  assert.equal(debtEntries.length, 2);
  const netDebt = debtEntries.reduce((s, e) => s + Number(e.data.signedDelta || 0), 0);
  assert.equal(netDebt, 0);
});

test('v6.8.36 [TC06] Reversal-before-rebind when changing or clearing a confirmed wrong code (zero double-counting)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seedBaseUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });
  plat.setDoc('ops_orders/TIMESBK2731', {
    orderCode: 'TIMESBK2731',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Don Sai',
    totalReceivable: 3000000,
    actualReceived: 0,
    remainingReceivable: 3000000
  });
  plat.setDoc('ops_orders/TIMESBK2732', {
    orderCode: 'TIMESBK2732',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Don Dung',
    totalReceivable: 3000000,
    actualReceived: 0,
    remainingReceivable: 3000000
  });

  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });

  // 1) Initial confirmation mistakenly bound to TIMESBK2731
  const rFirst = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'L',
      amountVnd: 3000000,
      yellowCellValue: 'TIMESBK2731',
      txDateIso: '2027-02-12',
      bankAccountKey: 'TCB-CTY',
      txRefNormalized: 'FT270212REBIND'
    }),
    env,
    fetcher: plat.fetcher
  });
  const jFirst = await rFirst.json();
  assert.equal(jFirst.action, 'ISSUE_RECEIPT');
  const oldPt = jFirst.voucherNo;
  assert.equal(plat.getDoc('ops_orders/TIMESBK2731').actualReceived, 3000000);

  // 2) Rebind to TIMESBK2732 with rebindConfirmedCode: true -> voids oldPt, reverses TIMESBK2731, issues new PT for TIMESBK2732
  const rRebind = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'L',
      amountVnd: 3000000,
      yellowCellValue: 'TIMESBK2732',
      rebindConfirmedCode: true,
      reason: 'Gan nham ma don, doi sang TIMESBK2732',
      txDateIso: '2027-02-12',
      bankAccountKey: 'TCB-CTY',
      txRefNormalized: 'FT270212REBIND'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rRebind.status, 200);
  const jRebind = await rRebind.json();
  assert.equal(jRebind.action, 'REBOUND_AFTER_REVERSAL');
  assert.equal(jRebind.reversedBeforeRebind, true);
  assert.deepEqual(jRebind.voidedVoucherNos, [oldPt]);
  assert.notEqual(jRebind.voucherNo, oldPt);
  assert.equal(plat.getDoc(`ops_vouchers_cash/${oldPt}`).status, 'voided');
  assert.equal(plat.getDoc(`ops_vouchers_cash/${jRebind.voucherNo}`).status, 'active');
  assert.equal(plat.getDoc('ops_orders/TIMESBK2731').actualReceived, 0, 'Wrong order reversed to 0');
  assert.equal(plat.getDoc('ops_orders/TIMESBK2732').actualReceived, 3000000, 'Right order credited once');

  // 3) Clear confirmed code completely -> voids new PT and reverts TIMESBK2732 to 0
  const rClear = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'L',
      amountVnd: 3000000,
      clearConfirmedCode: true,
      reason: 'Xoa ma de cho kiem tra lai',
      txDateIso: '2027-02-12',
      bankAccountKey: 'TCB-CTY',
      txRefNormalized: 'FT270212REBIND'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rClear.status, 200);
  const jClear = await rClear.json();
  assert.equal(jClear.action, 'REVERSED_CLEARED');
  assert.deepEqual(jClear.voidedVoucherNos, [jRebind.voucherNo]);
  assert.equal(plat.getDoc(`ops_vouchers_cash/${jRebind.voucherNo}`).status, 'voided');
  assert.equal(plat.getDoc('ops_orders/TIMESBK2732').actualReceived, 0);
});

test('v6.8.36 [TC07] sync_reconcile_2027_sheet_row: strict Accountant ONLY, Pilot Persona 403, formula-col block, forbidden sheet wall, dryRun & live push', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reconcileMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seedBaseUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', killSwitchFinanceWrite: false });

  const accJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-acc', email: 'ketoan@timestravel.vn', role: 'accountant' });
  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-founder', email: 'founder@timestravel.vn', role: 'super_admin', isSuperAdmin: true });
  const adminJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-admin', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });

  // 1) Founder blocked 403 ACCOUNTANT_ONLY_MUTATION
  const rFounder = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', founderJwt, {
      action: 'sync_reconcile_2027_sheet_row',
      sourceGroup: 'COMPANY_BANK',
      rowIndex: 12,
      cells: { L: 'TIMESBK2701: 3,000,000' },
      dryRun: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rFounder.status, 403);
  assert.equal((await rFounder.json()).error, 'ACCOUNTANT_ONLY_MUTATION');

  // 2) SuperAdmin with Pilot Persona=accountant blocked 403 (read-only preview!)
  const rPersona = await reconcileMod.onRequestPost({
    request: makeReq(
      'https://ctv.timestravel.vn/api/ops-reconcile',
      adminJwt,
      {
        action: 'sync_reconcile_2027_sheet_row',
        sourceGroup: 'COMPANY_BANK',
        rowIndex: 12,
        cells: { L: 'TIMESBK2701: 3,000,000' },
        dryRun: true
      },
      { 'X-TT-Pilot-Persona': 'accountant' }
    ),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPersona.status, 403);
  assert.equal((await rPersona.json()).reason, 'PERSONA_PREVIEW_READ_ONLY');

  // 3) Formula columns MUST be blocked 403 FORMULA_COLUMN_WRITE_FORBIDDEN
  for (const badCol of ['M', 'P', 'Q', 'R', 'S', 'X', 'AE', 'AF', 'AG', 'AH', 'AK', 'AL', 'AM']) {
    const rBadCol = await reconcileMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
        action: 'sync_reconcile_2027_sheet_row',
        sourceGroup: 'COMPANY_BANK',
        rowIndex: 12,
        cells: { [badCol]: 'HACK' },
        dryRun: true
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(rBadCol.status, 403, `Formula column ${badCol} must be blocked 403`);
    const jBad = await rBadCol.json();
    assert.equal(jBad.error, 'FORMULA_COLUMN_WRITE_FORBIDDEN');
    assert.deepEqual(jBad.blockedColumns, [badCol]);
  }

  // 4) Forbidden template sheet IDs blocked 403 FORBIDDEN_TEMPLATE_SHEET_WRITE
  for (const badSheet of [FORBIDDEN_TEMPLATE_1, FORBIDDEN_TEMPLATE_2]) {
    const rForb = await reconcileMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
        action: 'sync_reconcile_2027_sheet_row',
        sheetId: badSheet,
        sourceGroup: 'COMPANY_BANK',
        rowIndex: 12,
        cells: { L: 'TIMESBK2701' },
        dryRun: true
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(rForb.status, 403);
    assert.equal((await rForb.json()).error, 'FORBIDDEN_TEMPLATE_SHEET_WRITE');
  }

  // 5) dryRun: true returns exact A1 batchUpdate payload without calling Sheets API
  const rDry = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'sync_reconcile_2027_sheet_row',
      sourceGroup: 'PL_ACCOUNT',
      rowIndex: 25,
      confirmedCode: 'TIMESBK2701: 3,000,000',
      category30: 'Công nợ Linh Huy', // normalizes to Công nợ Giám đốc
      note: 'Da doi soat',
      directorParty: 'Mai Khánh Linh',
      reserveFundCode: 'DP-YEP',
      dryRun: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rDry.status, 200);
  const jDry = await rDry.json();
  assert.equal(jDry.dryRun, true);
  assert.equal(jDry.pushed, false);
  assert.equal(jDry.sheetId, LIVE_RECONCILE_SHEET_ID);
  assert.equal(jDry.tabName, 'TK PL');
  assert.equal(plat.sheetsBatchUpdates.length, 0);
  const rangeMap = new Map(jDry.batchUpdatePayload.data.map((d) => [d.range, d.values[0][0]]));
  assert.equal(rangeMap.get("'TK PL'!W25"), 'TIMESBK2701: 3,000,000');
  assert.equal(rangeMap.get("'TK PL'!Y25"), 'Công nợ Giám đốc');
  assert.equal(rangeMap.get("'TK PL'!Z25"), 'Da doi soat');
  assert.equal(rangeMap.get("'TK PL'!AI25"), 'Mai Khánh Linh');
  assert.equal(rangeMap.get("'TK PL'!AJ25"), 'DP-YEP');

  // 6) dryRun: false pushes to Google Sheets REST API v4 & logs audit
  const rPush = await reconcileMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', accJwt, {
      action: 'sync_reconcile_2027_sheet_row',
      sourceGroup: 'COMPANY_BANK',
      rowIndex: 15,
      cells: { L: 'TIMESBK2701: 3,000,000', N: 'Thanh toán NCC', O: 'OK' },
      dryRun: false
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPush.status, 200);
  const jPush = await rPush.json();
  assert.equal(jPush.pushed, true);
  assert.equal(plat.sheetsBatchUpdates.length, 1);
  assert.equal(plat.sheetsBatchUpdates[0].payload.data[0].range, "'TK công ty'!L15");
  assert.ok(plat.countPrefix('ops_audit_logs/') >= 1, 'Must log audit entry on sheet writeback');
});

test('v6.8.36 [TC08] ops-sheet-bridge.js domain reconcile_2027_v23: 4 tabs, L/M/N/O & W/X/Y/Z & AF/AG/AI/AJ, legacy director normalize, 0 auto-issue from M/Q/X & firewall', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const bridgeMod = await importEsm('functions', 'api', 'ops-sheet-bridge.js');
  const { pem, pubJwk } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const secret = 'test-v6836-reconcile-2027-bridge-secret-32bytes';

  edgeAuth.clearEdgeAuthCachesForTest();
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });

  let nonceSeq = 1;
  const postBridge = async ({ workbookId, payload, customEnv = null }) => {
    const useEnv = customEnv || {
      FIREBASE_PROJECT_ID: 'timestravelctv',
      FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
      FB_SA_PRIVATE_KEY: pem,
      TT_BRIDGE_HMAC_SECRET: secret,
      RECONCILE_2027_SHEET_ID: LIVE_RECONCILE_SHEET_ID
    };
    const ts = Math.floor(Date.now() / 1000);
    const nonce = `v6836_b_nonce_${Date.now()}_${nonceSeq++}`;
    const rawBody = JSON.stringify(payload);
    const bodyHash = await edgeAuth.sha256HexEdge(rawBody);
    const canonical = bridgeMod.buildBridgeCanonicalString({
      timestamp: ts,
      nonce,
      domain: 'reconcile_2027_v23',
      workbookId,
      bodySha256: bodyHash
    });
    const sig = await edgeAuth.hmacSha256HexEdge(canonical, secret);
    return bridgeMod.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/ops-sheet-bridge', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-TT-Timestamp': String(ts),
          'X-TT-Nonce': nonce,
          'X-TT-Domain': 'reconcile_2027_v23',
          'X-TT-Workbook-Id': workbookId,
          'X-TT-Signature': sig
        },
        body: rawBody
      }),
      env: useEnv,
      fetcher: plat.fetcher
    });
  };

  // 1) Forbidden template sheet blocked 403
  const rForb = await postBridge({
    workbookId: FORBIDDEN_TEMPLATE_2,
    payload: { domain: 'reconcile_2027_v23', workbookId: FORBIDDEN_TEMPLATE_2, rows: [] }
  });
  assert.equal(rForb.status, 403);
  assert.equal((await rForb.json()).error, 'FORBIDDEN_TEMPLATE_SHEET_WRITE');

  // 2) Live Reconcile 2027 sheet ID WITHOUT env.RECONCILE_2027_SHEET_ID blocked 403
  const rUnconfigured = await postBridge({
    workbookId: LIVE_RECONCILE_SHEET_ID,
    payload: { domain: 'reconcile_2027_v23', workbookId: LIVE_RECONCILE_SHEET_ID, rows: [] },
    customEnv: {
      FIREBASE_PROJECT_ID: 'timestravelctv',
      FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
      FB_SA_PRIVATE_KEY: pem,
      TT_BRIDGE_HMAC_SECRET: secret
    }
  });
  assert.equal(rUnconfigured.status, 403);

  // 3) Valid inbound batch across all 4 tabs (TK công ty, TK PL, TK NTS, Nguồn khác) + offset category
  const rOk = await postBridge({
    workbookId: LIVE_RECONCILE_SHEET_ID,
    payload: {
      domain: 'reconcile_2027_v23',
      workbookId: LIVE_RECONCILE_SHEET_ID,
      dataEnv: 'live',
      rows: [
        {
          sheetTab: 'TK công ty',
          sheetRowIndex: 2,
          txDate: '2027-01-10',
          direction: 'IN',
          amount: 3000000,
          bankTxRef: 'FT27CTY01',
          L: '',
          M: 'TIMESBK2701: 3000000', // suggestion ONLY -> MUST NOT auto-issue!
          N: 'Thu khác',
          O: 'Cho ke toan xac nhan',
          AF: 'Chờ soát',
          AG: 'Trắng'
        },
        {
          sheetTab: 'TK PL',
          sheetRowIndex: 3,
          txDate: '2027-01-11',
          direction: 'OUT',
          amount: 2500000,
          bankTxRef: 'FT27PL01',
          W: '',
          X: 'TIMESBK2702', // suggestion ONLY -> MUST NOT auto-issue!
          Y: 'Quỹ dự phòng',
          Z: 'Chi YEP',
          AF: 'OK',
          AG: 'Xanh nhạt',
          AJ: 'DP-YEP'
        },
        {
          sheetTab: 'TK NTS',
          sheetRowIndex: 4,
          txDate: '2027-01-12',
          direction: 'OUT',
          amount: 1800000,
          bankTxRef: 'FT27NTS01',
          L: '',
          N: 'Bù trừ công nợ/quỹ', // separated into SUPPLIER_FUND_OFFSET!
          O: 'Bu tru NCC'
        },
        {
          sheetTab: 'Nguồn khác',
          sheetRowIndex: 5,
          txDate: '2027-01-13',
          direction: 'IN',
          amount: 5000000,
          bankTxRef: 'FT27NK01',
          L: 'TIMESBK2705: 5000000',
          M: 'TIMESBK2705',
          N: 'Công nợ Linh Huy', // legacy -> Công nợ Giám đốc
          O: 'Khach CK qua GD',
          AI: 'Mai Khánh Linh',
          AF: 'Đã soát',
          AG: 'Xanh nhạt'
        }
      ]
    }
  });
  assert.equal(rOk.status, 200);
  const jOk = await rOk.json();
  assert.equal(jOk.ok, true);
  assert.equal(jOk.txCount, 4);
  assert.equal(jOk.autoIssuedVouchersCount, 0);
  assert.equal(jOk.normalizedLegacyDirectorCategoryCount, 1);
  assert.equal(jOk.suggestionOnlySkippedAutoIssueCount, 2);
  assert.equal(jOk.offsetRowsCount, 1);
  assert.equal(jOk.tabRowCounts.COMPANY_BANK, 1);
  assert.equal(jOk.tabRowCounts.PL_ACCOUNT, 1);
  assert.equal(jOk.tabRowCounts.OTHER_SOURCE, 1);
  assert.equal(plat.countPrefix('ops_vouchers_cash/'), 0, 'Bridge ingest MUST NEVER auto-issue PT/PC from M/Q/X');

  const stored = plat.listPrefix('ops_bank_transactions/').map((x) => x.data);
  const ctyRow = stored.find((t) => t.bankTxRef === 'FT27CTY01');
  assert.equal(ctyRow.confirmedCodeCell, '');
  assert.equal(ctyRow.suggestedCodeReadOnly, 'TIMESBK2701: 3000000');
  assert.equal(ctyRow.autoReceiptIssued, false);

  const plRow = stored.find((t) => t.bankTxRef === 'FT27PL01');
  assert.equal(plRow.reserveFundCode, 'DP-YEP');
  assert.equal(plRow.suggestedCodeReadOnly, 'TIMESBK2702');
  assert.equal(plRow.sourceConfirmColumn, 'W');

  const ntsRow = stored.find((t) => t.bankTxRef === 'FT27NTS01');
  assert.equal(ntsRow.isSupplierFundOffset, true);
  assert.equal(ntsRow.effectiveSourceGroup, 'SUPPLIER_FUND_OFFSET');

  const nkRow = stored.find((t) => t.bankTxRef === 'FT27NK01');
  assert.equal(nkRow.category30Id, 'CONG_NO_GIAM_DOC');
  assert.equal(nkRow.category30Label, 'Công nợ Giám đốc');
  assert.equal(nkRow.directorParty, 'Mai Khánh Linh');
});
