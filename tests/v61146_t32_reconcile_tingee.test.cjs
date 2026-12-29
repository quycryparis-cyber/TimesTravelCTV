'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { repoFileUrl } = require('./_portable.cjs');

const ROOT = path.resolve(__dirname, '..');
const importEsm = (...parts) => import(repoFileUrl(...parts));

const LIVE_RECONCILE_SHEET_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';

function makeRsa(kid = 'kid-v61146-t32-rec') {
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

function makeMockPlatform(edgeAuth, pubJwk, sheetTabsData = {}) {
  const docs = new Map();
  const calls = [];
  const sheetsBatchGets = [];
  const sheetsBatchUpdates = [];
  const sheetTabs = new Map(Object.entries(sheetTabsData));
  let sheetsForceErrorStatus = 0;
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);
  const listPrefix = (prefix) => {
    const out = [];
    for (const [k, v] of docs.entries()) {
      if (k.startsWith(prefix)) out.push({ id: k.slice(prefix.length), data: structuredClone(v) });
    }
    return out;
  };
  const setSheetsError = (statusCode) => { sheetsForceErrorStatus = statusCode; };
  const setSheetTabRows = (tabName, rows) => sheetTabs.set(tabName, structuredClone(rows));

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2027-01-20T06:00:00Z'
    };
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    calls.push({ url, method, body: init.body || '' });

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-t32-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      if (sheetsForceErrorStatus > 0) {
        return new Response(JSON.stringify({ error: { code: sheetsForceErrorStatus, message: 'SIMULATED_SHEETS_ERROR' } }), {
          status: sheetsForceErrorStatus
        });
      }
      if (url.includes('/values:batchGet')) {
        const parsedUrl = new URL(url);
        const ranges = parsedUrl.searchParams.getAll('ranges');
        sheetsBatchGets.push({ url, ranges });
        const valueRanges = ranges.map((rg) => {
          const m = /^'?([^'!]+)'?!/.exec(rg);
          const tab = m ? m[1] : '';
          return { range: rg, values: structuredClone(sheetTabs.get(tab) || []) };
        });
        return new Response(JSON.stringify({ spreadsheetId: LIVE_RECONCILE_SHEET_ID, valueRanges }), { status: 200 });
      }
      if (url.includes('/values:batchUpdate')) {
        const payload = JSON.parse(init.body || '{}');
        sheetsBatchUpdates.push({ url, payload });
        return new Response(
          JSON.stringify({
            spreadsheetId: LIVE_RECONCILE_SHEET_ID,
            totalUpdatedCells: Array.isArray(payload.data) ? payload.data.length : 0
          }),
          { status: 200 }
        );
      }
      if (url.includes(':append')) {
        const payload = JSON.parse(init.body || '{}');
        sheetsBatchUpdates.push({ url, payload });
        return new Response(JSON.stringify({ updates: { updatedRange: "'ĐỐI SOÁT QR TINGEE'!A2:O2" } }), { status: 200 });
      }
      if (url.includes('?fields=sheets')) {
        return new Response(JSON.stringify({ sheets: [{ properties: { sheetId: 192775602, title: 'ĐỐI SOÁT QR TINGEE' } }] }), { status: 200 });
      }
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (url.endsWith(':runQuery')) {
      const reqBody = JSON.parse(init.body || '{}');
      const col = reqBody?.structuredQuery?.from?.[0]?.collectionId || '';
      const ff = reqBody?.structuredQuery?.where?.fieldFilter || null;
      const prefix = `${col}/`;
      const matched = [];
      for (const [k, v] of docs.entries()) {
        if (!k.startsWith(prefix)) continue;
        if (ff?.field?.fieldPath) {
          const val = v?.[ff.field.fieldPath];
          if (ff.op === 'EQUAL') {
            const target = ff.value?.stringValue ?? ff.value?.booleanValue ?? ff.value?.integerValue;
            if (String(val ?? '') !== String(target ?? '')) continue;
          } else if (ff.op === 'IN') {
            const arr = (ff.value?.arrayValue?.values || []).map((x) => String(x.stringValue ?? x.integerValue ?? ''));
            if (!arr.includes(String(val ?? ''))) continue;
          }
        }
        matched.push({ document: toPayload(k, v) });
      }
      return new Response(JSON.stringify(matched.length ? matched : [{ readTime: '2027-01-20T06:00:00Z' }]), { status: 200 });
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
      return new Response(JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2027-01-20T06:00:01Z' })) }), { status: 200 });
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

  return {
    docs,
    calls,
    sheetsBatchGets,
    sheetsBatchUpdates,
    setDoc,
    getDoc,
    listPrefix,
    setSheetsError,
    setSheetTabRows,
    fetcher
  };
}

function seedRoles(plat) {
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Founder',
    staffId: 'NV001',
    role: 'super_admin',
    staffRole: 'super_admin',
    active: true,
    permissions: { col_BY: true, col_BZ: true, col_BT: true }
  });
  plat.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', {
    email: 'dieuhanh.timestravel@gmail.com',
    name: 'Lan Anh',
    staffId: 'NV005',
    role: 'accountant_general',
    staffRole: 'accountant_general',
    active: true,
    permissions: { ops_access: true, ops_finance: true, col_AO: true, col_AP: true, col_BT: true, col_BZ: true, canClassifyCashflow: true }
  });
  plat.setDoc('portal_admins/thanhtoan@timestravel.vn', {
    email: 'thanhtoan@timestravel.vn',
    name: 'Phuong Linh',
    staffId: 'NV007',
    role: 'accountant_payment',
    staffRole: 'accountant_payment',
    active: true,
    permissions: { ops_access: true, col_BL: true, col_BY: true, col_BZ: false }
  });
  plat.setDoc('portal_admins/thue@timestravel.vn', {
    email: 'thue@timestravel.vn',
    name: 'Ke toan Thue',
    staffId: 'NV006',
    role: 'accountant_tax',
    staffRole: 'accountant_tax',
    active: true,
    permissions: { ops_access: true, col_BK: true, col_BZ: false }
  });
  plat.setDoc('portal_admins/sales12@timestravel.vn', {
    email: 'sales12@timestravel.vn',
    name: 'Le Trinh',
    staffId: 'NV014',
    role: 'sales',
    staffRole: 'sales',
    active: true,
    permissions: { ops_access: true, col_BZ: false }
  });
}

function makeStandardSheetRow({ date = '', debit = '', credit = '', content = '', txRef = '', category = '', colU = '', colV = '' } = {}) {
  const arr = new Array(30).fill('');
  arr[2] = date;     // C
  arr[4] = debit;    // E
  arr[5] = credit;   // F
  arr[8] = content;  // I
  arr[9] = txRef;    // J
  arr[13] = category; // N
  arr[20] = colU;    // U
  arr[21] = colV;    // V
  return arr;
}

function makePlSheetRow({ date = '', txRef = '', debit = '', credit = '', content = '', colU = 'MBB', colW = '', categoryY = '', colAC = '', colAD = '' } = {}) {
  const arr = new Array(30).fill('');
  arr[3] = date;       // D
  arr[5] = txRef;      // F
  arr[8] = debit;      // I
  arr[9] = credit;     // J
  arr[10] = content;   // K
  arr[20] = colU;      // U (Partner Bank - PROTECTED!)
  arr[22] = colW;      // W (Confirmed code - PROTECTED from voucher writeback!)
  arr[24] = categoryY; // Y (Category)
  arr[28] = colAC;     // AC (Web voucher code)
  arr[29] = colAD;     // AD (Web sync status)
  return arr;
}

test('T32-W1 [TC01]: Unified canonical PC counter (PC0001..PC0002) across BOTH import_debit_auto_pc (:3174) and reconcile_confirm_yellow_cell (:6373)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  seedRoles(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });
  plat.setDoc('ops_orders/TIMESBK3200', {
    orderCode: 'TIMESBK3200',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Khach Canonical PC',
    totalReceivable: 12000000,
    totalNet: 9000000,
    totalPayable: 9000000,
    actualPaid: 0,
    remainingPayable: 9000000
  });

  const nv005Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv005', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant_general' });

  // Call 1: import_debit_auto_pc -> MUST allocate PC0001 (defaultStart: 1, padWidth: 4 — NOT PC1001!)
  const r1 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'import_debit_auto_pc',
      rows: [{
        txRef: 'FT_CANON_01',
        txDate: '2027-01-12',
        amount: 4000000,
        orderCode: 'TIMESBK3200',
        fundAccountGroup: 'COMPANY_BANK',
        description: 'Chi dot 1 TIMESBK3200'
      }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(r1.status, 200);
  const j1 = await r1.json();
  assert.equal(j1.createdPcCount, 1);
  assert.equal(j1.createdPaymentVouchers[0].voucherNo, 'PC0001');

  // Call 2: reconcile_confirm_yellow_cell (OUT) -> MUST continue SAME counter at PC0002!
  const r2 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'reconcile_confirm_yellow_cell',
      sourceColumn: 'L',
      direction: 'OUT',
      amountVnd: 5000000,
      yellowCellValue: 'TIMESBK3200: 5000000',
      txDateIso: '2027-01-14',
      bankAccountKey: 'MB-CTY',
      txRefNormalized: 'FT_CANON_02'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(r2.status, 200);
  const j2 = await r2.json();
  assert.equal(j2.voucherNo, 'PC0002');
  assert.equal(plat.getDoc('ops_counters/live_PC').currentSeq, 2);
});

test('T32-W1 [TC02]: Match-First PCxxxx (0 duplicate PC), partial->paid DNC sync, txdebit_use_* anti-reuse, 1 batchGet + 1 batchUpdate (TK công ty U/V & TK PL AC/AD protecting U/W) & Zero-Wipe', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, pubJwk, {
    'TK công ty': [
      makeStandardSheetRow({ date: '2027-01-15', debit: '3,000,000', txRef: 'FT_MATCH_01', content: 'PC0001 TIMESBK3201 DOT 1' }),
      makeStandardSheetRow({ date: '2027-01-16', debit: '2,000,000', txRef: 'FT_MATCH_02', content: 'PC0001 TIMESBK3201 DOT 2' })
    ],
    'TK PL': [
      makePlSheetRow({ date: '2027-01-17', txRef: 'FT_PL_OUT_01', debit: '1,500,000', content: 'PC0002 CHI MKT', colU: 'Techcombank', colW: 'KEEP_W', colAC: '', colAD: '' }),
      makePlSheetRow({ date: '2027-01-18', txRef: 'FT_PL_CONFLICT', debit: '1,000,000', content: 'PC0003 CHI VP', colU: 'Vietcombank', colW: 'KEEP_W2', colAC: 'PC9999', colAD: 'Đã chi' })
    ]
  });
  const env = makeEnv(pem);
  seedRoles(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });
  plat.setDoc('ops_orders/TIMESBK3201', {
    orderCode: 'TIMESBK3201',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Khach Match First',
    totalReceivable: 8000000,
    totalNet: 5000000,
    totalPayable: 5000000,
    actualPaid: 0,
    remainingPayable: 5000000,
    paymentSchedules: [
      { dueDate: '2027-01-15', amountVnd: 3000000, status: 'pending' },
      { dueDate: '2027-01-25', amountVnd: 2000000, status: 'pending' }
    ]
  });
  plat.setDoc('ops_vouchers_cash/PC0001', {
    voucherNo: 'PC0001',
    voucherType: 'PC',
    dataEnv: 'live',
    orderCode: 'TIMESBK3201',
    disbursementProposalNo: 'DNC0001',
    fundAccountGroup: 'COMPANY_BANK',
    accountGroup: 'COMPANY_BANK',
    amount: 5000000,
    actualPaidVnd: 0,
    remainingToPayVnd: 5000000,
    status: 'approved_pending_transfer',
    disbursementStatus: 'approved_pending_transfer',
    waitingBankStatement: true
  });
  plat.setDoc('ops_disbursement_proposals/DNC0001', {
    proposalNo: 'DNC0001',
    dataEnv: 'live',
    orderCode: 'TIMESBK3201',
    linkedPcVoucherNo: 'PC0001',
    fundAccountGroup: 'COMPANY_BANK',
    amount: 5000000,
    actualPaidVnd: 0,
    remainingToPayVnd: 5000000,
    status: 'approved_pending_transfer'
  });
  plat.setDoc('ops_vouchers_cash/PC0002', {
    voucherNo: 'PC0002',
    voucherType: 'PC',
    dataEnv: 'live',
    orderCode: '',
    disbursementProposalNo: 'DNC0002',
    fundAccountGroup: 'PL_ACCOUNT',
    accountGroup: 'PL_ACCOUNT',
    amount: 1500000,
    actualPaidVnd: 0,
    remainingToPayVnd: 1500000,
    status: 'approved_pending_transfer',
    disbursementStatus: 'approved_pending_transfer',
    waitingBankStatement: true
  });
  plat.setDoc('ops_disbursement_proposals/DNC0002', {
    proposalNo: 'DNC0002',
    dataEnv: 'live',
    orderCode: '',
    linkedPcVoucherNo: 'PC0002',
    fundAccountGroup: 'PL_ACCOUNT',
    amount: 1500000,
    status: 'approved_pending_transfer'
  });
  plat.setDoc('ops_vouchers_cash/PC0003', {
    voucherNo: 'PC0003',
    voucherType: 'PC',
    dataEnv: 'live',
    orderCode: '',
    fundAccountGroup: 'PL_ACCOUNT',
    amount: 1000000,
    actualPaidVnd: 0,
    remainingToPayVnd: 1000000,
    status: 'approved_pending_transfer',
    disbursementStatus: 'approved_pending_transfer',
    waitingBankStatement: true
  });

  const nv005Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv005', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant_general' });

  // Batch 1: Match partial PC0001 (3M/5M on TK công ty) + full PC0002 (1.5M on TK PL) + conflict AC on PC0003 (TK PL) in ONE call!
  const callsBefore = plat.calls.length;
  const rBatch1 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'import_debit_auto_pc',
      syncToSheet: true,
      rows: [
        {
          txRef: 'FT_MATCH_01',
          txDate: '2027-01-15',
          amount: 3000000,
          fundAccountGroup: 'COMPANY_BANK',
          sourceTabGid: 1503,
          description: 'Chuyen khoan PC0001 TIMESBK3201 dot 1'
        },
        {
          txRef: 'FT_PL_OUT_01',
          txDate: '2027-01-17',
          amount: 1500000,
          fundAccountGroup: 'PL_ACCOUNT',
          sourceTabGid: 1504,
          description: 'Chi marketing PC0002'
        },
        {
          txRef: 'FT_PL_CONFLICT',
          txDate: '2027-01-18',
          amount: 1000000,
          fundAccountGroup: 'PL_ACCOUNT',
          sourceTabGid: 1504,
          description: 'Chi van phong PC0003'
        }
      ]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBatch1.status, 200);
  const jB1 = await rBatch1.json();
  assert.equal(jB1.createdPcCount, 0, 'Match-First MUST create 0 duplicate PC!');
  assert.equal(jB1.matchedPcCount, 3);
  assert.equal(jB1.sheetWriteback.ok, true);
  assert.equal(jB1.sheetWriteback.batchGetCalls, 1, 'Must use strictly 1 values:batchGet');
  assert.equal(jB1.sheetWriteback.batchUpdateCalls, 1, 'Must use strictly 1 values:batchUpdate');

  // Verify subrequest budget (reconcile + 1 batchGet + 1 batchUpdate <= 14/50, excluding cold-start JWKS/OAuth cache warmups)
  const batchCalls = plat.calls.slice(callsBefore);
  const operationalSubreqs = batchCalls.filter(
    (c) => !c.url.includes('oauth2.googleapis.com') && !c.url.includes('securetoken@system.gserviceaccount.com') && !c.url.includes('/portal_admins/') && !c.url.includes('/ops_account_locks/') && !c.url.includes('/ops_system_config/')
  ).length;
  assert.ok(operationalSubreqs <= 14, `Operational reconcile+Sheet subrequest count ${operationalSubreqs} must be <= 14/50`);
  assert.ok(batchCalls.length <= 22, `Even cold-start total subrequests ${batchCalls.length} must stay far below 50`);

  // Verify exact Sheet writeback ranges: TK công ty U2:V2 & TK PL AC2:AD2 (NEVER U or W on TK PL, NEVER overwrite conflicting AC3=PC9999!)
  const updateData = plat.sheetsBatchUpdates[0].payload.data;
  const rangesWritten = updateData.map((d) => d.range);
  assert.ok(rangesWritten.includes("'TK công ty'!U2:V2"));
  assert.ok(rangesWritten.includes("'TK PL'!AC2:AD2"));
  assert.equal(rangesWritten.some((r) => r.includes("'TK PL'!U") || r.includes("'TK PL'!W")), false, 'TK PL U/W MUST NEVER be touched!');
  assert.equal(rangesWritten.some((r) => r.includes("'TK PL'!AC3")), false, 'Non-empty conflicting TK PL AC3 (PC9999) MUST NOT be overwritten!');
  assert.equal(jB1.sheetWriteback.skippedConflicts[0].reason, 'CONFLICT_NONEMPTY_AC');

  // Verify PC0001 & DNC0001 partial_paid + FIFO schedule advanced
  const pc1After1 = plat.getDoc('ops_vouchers_cash/PC0001');
  const dnc1After1 = plat.getDoc('ops_disbursement_proposals/DNC0001');
  const ordAfter1 = plat.getDoc('ops_orders/TIMESBK3201');
  assert.equal(pc1After1.status, 'partial_paid');
  assert.equal(pc1After1.actualPaidVnd, 3000000);
  assert.equal(pc1After1.remainingToPayVnd, 2000000);
  assert.equal(dnc1After1.status, 'partial_paid');
  assert.equal(ordAfter1.actualPaid, 3000000);
  assert.equal(ordAfter1.paymentSchedules[0].status, 'paid');
  assert.equal(ordAfter1.nextPaymentDueDate, '2027-01-25');

  // Verify anti-reuse lock `txdebit_use_live_...` is active & blocks reusing FT_MATCH_01 for another PC!
  const lock1Key = recApi.buildTxDebitUseLockKey('live', 'ref:FT_MATCH_01');
  assert.equal(plat.getDoc(`ops_idempotency/${lock1Key}`).status, 'active');
  assert.equal(plat.getDoc(`ops_idempotency/${lock1Key}`).voucherNo, 'PC0001');

  const rReuse = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'import_debit_auto_pc',
      rows: [{
        txRef: 'FT_MATCH_01',
        txDate: '2027-01-15',
        amount: 3000000,
        fundAccountGroup: 'COMPANY_BANK',
        description: 'Co tinh dung lai FT_MATCH_01 cho PC0002'
      }]
    }),
    env,
    fetcher: plat.fetcher
  });
  const jReuse = await rReuse.json();
  assert.equal(jReuse.matchedPcCount, 0);
  assert.equal(jReuse.createdPcCount, 0);
  assert.equal(jReuse.skippedDuplicates[0].reason, 'TX_DEBIT_ALREADY_USED');

  // Batch 2: Match remaining 2M on PC0001 with Sheets returning 429 -> Firestore commits `paid`, Zero-Wipe keeps `pending_writeback`!
  plat.setSheetsError(429);
  const rBatch2 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'import_debit_auto_pc',
      syncToSheet: true,
      rows: [{
        txRef: 'FT_MATCH_02',
        txDate: '2027-01-16',
        amount: 2000000,
        fundAccountGroup: 'COMPANY_BANK',
        sourceTabGid: 1503,
        description: 'Thanh toan dot 2 PC0001 TIMESBK3201'
      }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBatch2.status, 200);
  const jB2 = await rBatch2.json();
  assert.equal(jB2.createdPcCount, 0);
  assert.equal(jB2.matchedPcCount, 1);
  assert.equal(jB2.sheetWriteback.ok, false);
  assert.equal(jB2.sheetWriteback.status, 'pending_writeback');
  assert.equal(plat.getDoc('ops_vouchers_cash/PC0001').status, 'paid');
  assert.equal(plat.getDoc('ops_disbursement_proposals/DNC0001').status, 'paid');
  assert.equal(plat.getDoc('ops_orders/TIMESBK3201').actualPaid, 5000000);
  assert.equal(plat.getDoc('ops_vouchers_cash/PC0001').sheetWritebackStatus, 'pending_writeback');
});

test('T32-W1 [TC03]: 5-Step handleReverseAllocation for BOTH outside-order (orderCode === "") and order PC, released_by_reversal re-match, FIFO recompute & conditional Sheet clear', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, pubJwk, {
    'TK PL': [
      makePlSheetRow({ date: '2027-01-20', txRef: 'FT_PL_REV_01', debit: '2,500,000', content: 'PC0009 MKT', colU: 'ACB', colW: 'PROTECT_W', colAC: 'PC0009', colAD: 'Đã chi' })
    ],
    'TK công ty': [
      makeStandardSheetRow({ date: '2027-01-21', debit: '4,000,000', txRef: 'FT_ORD_REV_01', content: 'PC0011', colU: 'PC0011', colV: 'Đã chi' })
    ]
  });
  const env = makeEnv(pem);
  seedRoles(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });

  // Outside-order PC0009 + DNC0009 (orderCode === '')
  const fpPl = 'ref:FT_PL_REV_01';
  const lockPlKey = recApi.buildTxDebitUseLockKey('live', fpPl);
  plat.setDoc('ops_vouchers_cash/PC0009', {
    voucherNo: 'PC0009',
    voucherType: 'PC',
    dataEnv: 'live',
    orderCode: '',
    disbursementProposalNo: 'DNC0009',
    fundAccountGroup: 'PL_ACCOUNT',
    amount: 2500000,
    actualPaidVnd: 2500000,
    remainingToPayVnd: 0,
    status: 'paid',
    disbursementStatus: 'matched_paid',
    waitingBankStatement: false,
    linkedBankTxId: 'GD0009',
    matchedBankTxIds: ['GD0009'],
    sourceTabGid: 1504,
    txFingerprint: fpPl
  });
  plat.setDoc('ops_disbursement_proposals/DNC0009', {
    proposalNo: 'DNC0009',
    dataEnv: 'live',
    orderCode: '',
    linkedPcVoucherNo: 'PC0009',
    amount: 2500000,
    actualPaidVnd: 2500000,
    remainingToPayVnd: 0,
    status: 'paid'
  });
  plat.setDoc('ops_vouchers_cash/PC0010', {
    voucherNo: 'PC0010',
    voucherType: 'PC',
    dataEnv: 'live',
    orderCode: '',
    disbursementProposalNo: 'DNC0010',
    fundAccountGroup: 'PL_ACCOUNT',
    amount: 2500000,
    actualPaidVnd: 0,
    remainingToPayVnd: 2500000,
    status: 'approved_pending_transfer',
    disbursementStatus: 'approved_pending_transfer',
    waitingBankStatement: true
  });
  plat.setDoc('ops_disbursement_proposals/DNC0010', {
    proposalNo: 'DNC0010',
    dataEnv: 'live',
    orderCode: '',
    linkedPcVoucherNo: 'PC0010',
    amount: 2500000,
    status: 'approved_pending_transfer'
  });
  plat.setDoc('ops_bank_transactions/GD0009', {
    txId: 'GD0009',
    dataEnv: 'live',
    direction: 'OUT',
    amount: 2500000,
    allocatedAmount: 2500000,
    remainingAmount: 0,
    status: 'allocated',
    fundAccountGroup: 'PL_ACCOUNT',
    txRef: 'FT_PL_REV_01',
    bankTxRef: 'FT_PL_REV_01',
    tier1RefKey: fpPl,
    txFingerprint: fpPl,
    sourceTabGid: 1504,
    txDate: '2027-01-20',
    linkedVoucherNo: 'PC0009'
  });
  plat.setDoc('ops_payment_allocations/ALLOC_OUT_09', {
    allocationId: 'ALLOC_OUT_09',
    txId: 'GD0009',
    voucherNo: 'PC0009',
    disbursementProposalNo: 'DNC0009',
    orderCode: '',
    dataEnv: 'live',
    direction: 'OUT',
    amount: 2500000,
    status: 'ACTIVE',
    fundAccountGroup: 'PL_ACCOUNT',
    sourceTabGid: 1504,
    txRef: 'FT_PL_REV_01',
    txFingerprint: fpPl,
    txDate: '2027-01-20'
  });
  plat.setDoc(`ops_idempotency/${lockPlKey}`, {
    idempotencyKey: lockPlKey,
    dataEnv: 'live',
    status: 'active',
    voucherNo: 'PC0009',
    txFingerprint: fpPl
  });

  const nv005Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv005', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant_general' });

  // 1) Reverse outside-order allocation (orderCode === '') -> NO 404 ORDER_NOT_FOUND!
  const rRevOutside = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'reverse_allocation',
      allocationId: 'ALLOC_OUT_09',
      reversalMode: 'REVERSE_NOW',
      reason: 'Noi nham PC0009, doi sang PC0010'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rRevOutside.status, 200, 'Outside-order reversal MUST NOT throw 404 ORDER_NOT_FOUND');
  const jRevOut = await rRevOutside.json();
  assert.equal(jRevOut.ok, true);
  assert.equal(jRevOut.order, null);
  assert.equal(jRevOut.voucher.voucherNo, 'PC0009', 'PC0009 code MUST be preserved');
  assert.equal(jRevOut.voucher.status, 'approved_pending_transfer');
  assert.equal(jRevOut.voucher.actualPaidVnd, 0);
  assert.equal(jRevOut.voucher.reversalHistory.length, 1);
  assert.equal(jRevOut.disbursementProposal.status, 'approved_pending_transfer');
  assert.equal(jRevOut.releasedDebitLock.status, 'released_by_reversal');
  assert.equal(jRevOut.releasedDebitLock.previousVoucherNo, 'PC0009');
  assert.equal(jRevOut.releasedDebitLock.releaseCount, 1);
  assert.equal(jRevOut.sheetReversal.ok, true);
  assert.equal(plat.sheetsBatchUpdates[0].payload.data[0].range, "'TK PL'!AC2:AD2");
  assert.deepEqual(plat.sheetsBatchUpdates[0].payload.data[0].values, [['', '']]);

  // 2) Re-match released FT_PL_REV_01 onto PC0010 -> succeeds & preserves releaseCount=1!
  plat.setSheetTabRows('TK PL', [
    makePlSheetRow({ date: '2027-01-20', txRef: 'FT_PL_REV_01', debit: '2,500,000', content: 'PC0010 MKT', colU: 'ACB', colW: 'PROTECT_W', colAC: '', colAD: '' })
  ]);
  const rRematch = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'import_debit_auto_pc',
      syncToSheet: true,
      rows: [{
        txRef: 'FT_PL_REV_01',
        txDate: '2027-01-20',
        amount: 2500000,
        fundAccountGroup: 'PL_ACCOUNT',
        sourceTabGid: 1504,
        description: 'Noi lai dung PC0010'
      }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rRematch.status, 200);
  const jRematch = await rRematch.json();
  assert.equal(jRematch.matchedPcCount, 1);
  assert.equal(plat.getDoc('ops_vouchers_cash/PC0010').status, 'paid');
  assert.equal(plat.getDoc('ops_disbursement_proposals/DNC0010').status, 'paid');
  assert.equal(plat.getDoc(`ops_idempotency/${lockPlKey}`).status, 'active');
  assert.equal(plat.getDoc(`ops_idempotency/${lockPlKey}`).voucherNo, 'PC0010');
  assert.equal(plat.getDoc(`ops_idempotency/${lockPlKey}`).releaseCount, 1);

  // 3) Order disbursement reversal with Sheets 503 -> recomputes FIFO & tags pending_reversal_sync (Zero-Wipe)!
  plat.setDoc('ops_orders/TIMESBK3211', {
    orderCode: 'TIMESBK3211',
    dataEnv: 'live',
    status: 'confirmed',
    totalReceivable: 10000000,
    totalNet: 8000000,
    totalPayable: 8000000,
    actualPaid: 8000000,
    remainingPayable: 0,
    nextPaymentDueDate: '',
    paymentSchedules: [
      { dueDate: '2027-01-10', amountVnd: 4000000, status: 'paid' },
      { dueDate: '2027-01-25', amountVnd: 4000000, status: 'paid' }
    ]
  });
  plat.setDoc('ops_vouchers_cash/PC0011', {
    voucherNo: 'PC0011',
    voucherType: 'PC',
    dataEnv: 'live',
    orderCode: 'TIMESBK3211',
    disbursementProposalNo: 'DNC0011',
    fundAccountGroup: 'COMPANY_BANK',
    amount: 8000000,
    actualPaidVnd: 8000000,
    remainingToPayVnd: 0,
    status: 'paid',
    sourceTabGid: 1503
  });
  plat.setDoc('ops_disbursement_proposals/DNC0011', {
    proposalNo: 'DNC0011',
    dataEnv: 'live',
    orderCode: 'TIMESBK3211',
    linkedPcVoucherNo: 'PC0011',
    amount: 8000000,
    actualPaidVnd: 8000000,
    status: 'paid'
  });
  plat.setDoc('ops_bank_transactions/GD0011', {
    txId: 'GD0011',
    dataEnv: 'live',
    direction: 'OUT',
    amount: 4000000,
    allocatedAmount: 4000000,
    remainingAmount: 0,
    status: 'allocated',
    fundAccountGroup: 'COMPANY_BANK',
    txRef: 'FT_ORD_REV_01',
    txDate: '2027-01-21',
    sourceTabGid: 1503
  });
  plat.setDoc('ops_payment_allocations/ALLOC_ORD_11', {
    allocationId: 'ALLOC_ORD_11',
    txId: 'GD0011',
    voucherNo: 'PC0011',
    disbursementProposalNo: 'DNC0011',
    orderCode: 'TIMESBK3211',
    dataEnv: 'live',
    direction: 'OUT',
    amount: 4000000,
    status: 'ACTIVE',
    fundAccountGroup: 'COMPANY_BANK',
    sourceTabGid: 1503,
    txRef: 'FT_ORD_REV_01',
    txDate: '2027-01-21'
  });

  plat.setSheetsError(503);
  const rRevOrd = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'reverse_allocation',
      allocationId: 'ALLOC_ORD_11',
      reversalMode: 'REVERSE_NOW',
      reason: 'Dao dot 2 do sai chung tu'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rRevOrd.status, 200);
  const jRevOrd = await rRevOrd.json();
  assert.equal(jRevOrd.voucher.status, 'partial_paid');
  assert.equal(jRevOrd.voucher.actualPaidVnd, 4000000);
  assert.equal(jRevOrd.disbursementProposal.status, 'partial_paid');
  assert.equal(jRevOrd.order.actualPaid, 4000000);
  assert.equal(jRevOrd.order.remainingPayable, 4000000);
  assert.equal(jRevOrd.order.paymentSchedules[0].status, 'paid');
  assert.equal(jRevOrd.order.paymentSchedules[1].status, 'pending');
  assert.equal(jRevOrd.order.nextPaymentDueDate, '2027-01-25');
  assert.equal(jRevOrd.sheetReversal.ok, false);
  assert.equal(jRevOrd.allocation.sheetWritebackStatus, 'pending_reversal_sync');
});

test('T32-W1 [TC04]: 2-Way Cashflow Classify (BZ RBAC 200/403, 409 SHEET_CATEGORY_CONFLICT keep_web | keep_sheet, col N vs Y, 0 change to amount/status)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform(edgeAuth, pubJwk, {
    'TK PL': [
      makePlSheetRow({ date: '2027-01-22', txRef: 'FT_CF_PL_01', debit: '1,200,000', content: 'PC0020', colU: 'MBB', colW: 'W_SAFE', categoryY: 'Văn phòng & dịch vụ', colAC: 'PC0020', colAD: 'Đã chi' })
    ]
  });
  const env = makeEnv(pem);
  seedRoles(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });
  plat.setDoc('ops_bank_transactions/GD0020', {
    txId: 'GD0020',
    dataEnv: 'live',
    direction: 'OUT',
    amount: 1200000,
    allocatedAmount: 1200000,
    remainingAmount: 0,
    status: 'allocated',
    fundAccountGroup: 'PL_ACCOUNT',
    sourceTabGid: 1504,
    sheetTab: 'TK PL',
    txRef: 'FT_CF_PL_01',
    bankTxRef: 'FT_CF_PL_01',
    txFingerprint: 'ref:FT_CF_PL_01',
    txDate: '2027-01-22',
    linkedVoucherNo: 'PC0020',
    category30Label: '',
    lastSyncedSheetCategory: ''
  });
  plat.setDoc('ops_vouchers_cash/PC0020', {
    voucherNo: 'PC0020',
    voucherType: 'PC',
    dataEnv: 'live',
    amount: 1200000,
    status: 'paid',
    disbursementStatus: 'matched_paid',
    disbursementStatusLabel: 'Đã chi'
  });

  const nv005Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv005', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant_general' });
  const nv007Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv007', email: 'thanhtoan@timestravel.vn', role: 'accountant_payment' });
  const nv006Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv006', email: 'thue@timestravel.vn', role: 'accountant_tax' });
  const salesJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-sales', email: 'sales12@timestravel.vn', role: 'sales' });

  // 1) RBAC BZ wall: NV007, NV006, Sales -> 403 CASHFLOW_CLASSIFY_FORBIDDEN
  for (const [label, jwt] of [['NV007', nv007Jwt], ['NV006', nv006Jwt], ['Sales', salesJwt]]) {
    const denyRes = await recApi.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, { action: 'list_cashflow_classify' }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(denyRes.status, 403, `${label} must be denied BZ cashflow classify`);
    assert.equal((await denyRes.json()).error, 'CASHFLOW_CLASSIFY_FORBIDDEN');
  }

  // 2) NV005 (BZ=TRUE) lists items & categories
  const rList = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, { action: 'list_cashflow_classify' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rList.status, 200);
  const jList = await rList.json();
  assert.ok(jList.categories.length >= 25);
  assert.ok(jList.outCategories.length >= 15);
  assert.equal(jList.items.length, 1);
  assert.equal(jList.items[0].categoryCol, 'Y');

  // 3) Conflict detection: Sheet Y2 already has 'Văn phòng & dịch vụ' while expectedSheetCategory is '' & Web chooses 'Marketing' -> 409 SHEET_CATEGORY_CONFLICT!
  const rConflict = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'save_cashflow_classify',
      txId: 'GD0020',
      category30: 'Marketing',
      expectedSheetCategory: ''
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rConflict.status, 409);
  const jConf = await rConflict.json();
  assert.equal(jConf.error, 'SHEET_CATEGORY_CONFLICT');
  assert.equal(jConf.categoryCol, 'Y');
  assert.equal(jConf.sheetCategory, 'Văn phòng & dịch vụ');
  assert.deepEqual(jConf.resolutionOptions, ['keep_web', 'keep_sheet']);

  // 4) Resolution keep_web: writes ONLY 'TK PL'!Y2, keeps amount=1200000 & status='paid'/'Đã chi' & 0 new vouchers!
  const vouchersBefore = plat.listPrefix('ops_vouchers_cash/').length;
  const rKeepWeb = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'save_cashflow_classify',
      txId: 'GD0020',
      category30: 'Marketing',
      expectedSheetCategory: '',
      resolution: 'keep_web'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rKeepWeb.status, 200);
  const jWeb = await rKeepWeb.json();
  assert.equal(jWeb.categorySyncStatus, 'synced');
  assert.equal(jWeb.batchUpdatePayload.data[0].range, "'TK PL'!Y2");
  assert.equal(plat.listPrefix('ops_vouchers_cash/').length, vouchersBefore, 'Must NOT create new voucher');
  const pc20 = plat.getDoc('ops_vouchers_cash/PC0020');
  assert.equal(pc20.amount, 1200000);
  assert.equal(pc20.status, 'paid');
  assert.equal(pc20.disbursementStatusLabel, 'Đã chi');

  // 5) Resolution keep_sheet: adopts Sheet value without calling values:batchUpdate!
  const updatesBeforeKeepSheet = plat.sheetsBatchUpdates.length;
  const rKeepSheet = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'save_cashflow_classify',
      txId: 'GD0020',
      category30: 'Marketing',
      expectedSheetCategory: 'Marketing',
      resolution: 'keep_sheet'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rKeepSheet.status, 200);
  const jSheet = await rKeepSheet.json();
  assert.equal(jSheet.category30Label, 'Văn phòng & dịch vụ');
  assert.equal(plat.sheetsBatchUpdates.length, updatesBeforeKeepSheet, 'keep_sheet MUST NOT overwrite Sheet');

  // 6) sync_reconcile_2027_sheet_row HARD-BLOCKS TK PL col U!
  const rPlU = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'sync_reconcile_2027_sheet_row',
      sourceGroup: 'PL_ACCOUNT',
      rowIndex: 2,
      cells: { U: 'PC0020' },
      dryRun: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPlU.status, 403);
  assert.equal((await rPlU.json()).error, 'PROTECTED_PL_BANK_COLUMN_FORBIDDEN');
});

test('T32-W1 [TC05]: tingee-webhook.js deletes billIdFromContent, parses transactionInfos[] (tingeeBillId/tingeeTransactionId/bankStatementCode), enforces 100% dynamic QR rule (4tr/5tr = 0pt, mixed manual = 0pt)', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'functions', 'api', 'tingee-webhook.js'), 'utf8');
  assert.equal(src.includes('billIdFromContent'), false, 'billIdFromContent MUST be completely deleted from tingee-webhook.js');

  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const webhookApi = await importEsm('functions', 'api', 'tingee-webhook.js');
  const { pem, pubJwk } = SHARED_RSA;
  const secret = 't32-tingee-webhook-secret';
  const clientId = 't32-tingee-client-live';
  const env = makeEnv(pem, {
    TINGEE_CLIENT_ID_LIVE: clientId,
    TINGEE_SECRET_LIVE: secret,
    TINGEE_VA_ACCOUNT_LIVE: 'VQRQAORXB8695'
  });
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', tingeeAutoReceiptLiveEnabled: true });
  plat.setDoc('ops_orders/TIMESBK3250', {
    orderCode: 'TIMESBK3250',
    dataEnv: 'live',
    status: 'confirmed',
    salesEmail: 'sales12@timestravel.vn',
    salesStaffId: 'NV014',
    salesName: 'Le Trinh',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    totalReceivable: 5000000,
    actualReceived: 0,
    dynamicQrReceivedTotal: 0
  });
  plat.setDoc('ops_qr_webhook_events/TINGEE_INTENT__T32_4M', {
    recordType: 'TINGEE_QR_INTENT',
    paymentIntentId: 'T32_4M',
    dataEnv: 'live',
    orderCode: 'TIMESBK3250',
    amount: 4000000,
    billId: 'BILL_T32_4M',
    qrAccount: 'VQRQAORXB8695',
    status: 'PENDING_PAYMENT',
    expiresAt: '2027-02-01T00:00:00Z'
  });
  plat.setDoc('ops_orders/TIMESBK3251', {
    orderCode: 'TIMESBK3251',
    dataEnv: 'live',
    status: 'confirmed',
    salesEmail: 'sales12@timestravel.vn',
    salesStaffId: 'NV014',
    salesName: 'Le Trinh',
    totalReceivable: 5000000,
    actualReceived: 3000000, // 3M already paid via manual bank transfer!
    dynamicQrReceivedTotal: 0,
    hasManualNonQrReceipt: true
  });
  plat.setDoc('ops_qr_webhook_events/TINGEE_INTENT__T32_MIX2M', {
    recordType: 'TINGEE_QR_INTENT',
    paymentIntentId: 'T32_MIX2M',
    dataEnv: 'live',
    orderCode: 'TIMESBK3251',
    amount: 2000000,
    billId: 'BILL_T32_MIX2M',
    qrAccount: 'VQRQAORXB8695',
    status: 'PENDING_PAYMENT',
    expiresAt: '2027-02-01T00:00:00Z'
  });

  const nowMs = Date.parse('2027-01-15T10:00:00Z');
  const postWebhook = async (payload) => {
    const raw = JSON.stringify(payload);
    const ts = String(nowMs);
    const sig = crypto.createHmac('sha512', secret).update(`${ts}:${raw}`).digest('hex');
    const res = await webhookApi.onRequestPost({
      request: new Request('https://ctv.timestravel.vn/api/tingee-webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-client-id': clientId,
          'x-request-timestamp': ts,
          'x-signature': sig
        },
        body: raw
      }),
      env,
      fetcher: plat.fetcher,
      nowMs
    });
    return { status: res.status, json: await res.json() };
  };

  // 1) transactionInfos[] array payload: 4tr / 5tr -> confirms 4tr, remaining 1tr, separates 3 IDs, qrPointAwarded: false!
  const rArr = await postWebhook({
    bank: 'MBB',
    accountNumber: '9991995119999',
    vaAccountNumber: 'VQRQAORXB8695',
    billId: 'BILL_T32_4M',
    transactionInfos: [{
      transactionId: 'TINGEE_TX_ID_9001',
      code: 'FT270115_COLJ_01',
      amount: 4000000,
      content: 'TIMESBK3250 thanh toan dot 1',
      transactionDate: '2027-01-15T10:00:00+07:00'
    }]
  });
  assert.equal(rArr.status, 200);
  assert.equal(rArr.json.autoIssuedPt, true);
  assert.equal(rArr.json.tingeeBillId, 'BILL_T32_4M');
  assert.equal(rArr.json.tingeeTransactionId, 'TINGEE_TX_ID_9001');
  assert.equal(rArr.json.bankStatementCode, 'FT270115_COLJ_01');
  assert.equal(rArr.json.actualReceivedAfter, 4000000);
  assert.equal(rArr.json.remainingReceivableAfter, 1000000);
  assert.equal(rArr.json.qrPointAwarded, false, '4tr/5tr partial MUST NOT award QR point');

  const ptDoc = plat.getDoc(`ops_vouchers_cash/${rArr.json.voucherNo}`);
  assert.equal(ptDoc.tingeeBillId, 'BILL_T32_4M');
  assert.equal(ptDoc.tingeeTransactionId, 'TINGEE_TX_ID_9001');
  assert.equal(ptDoc.bankStatementCode, 'FT270115_COLJ_01');

  // 2) Spoofed QRD billId inside manual transfer memo (NO billId field, NO intent) -> routes to PTC, 0 billId inferred!
  const rSpoof = await postWebhook({
    bank: 'MBB',
    accountNumber: '9991995119999',
    vaAccountNumber: 'VQRQAORXB8695',
    transactionCode: 'FT270115_SPOOF',
    amount: 1000000,
    content: 'TIMESBK3250 QRD20270115FAKE99'
  });
  assert.equal(rSpoof.status, 200);
  assert.equal(rSpoof.json.autoIssuedPt, false);
  assert.equal(rSpoof.json.tingeeBillId, '', 'Must NOT infer billId from transfer content!');
  assert.equal(rSpoof.json.qrPointAwarded, false);

  // 3) Mixed order (3M manual + 2M QR = 5M/5M, remaining = 0) -> allReceiptsViaDynamicQr: false -> qrPointAwarded: false!
  const rMix = await postWebhook({
    bank: 'MBB',
    accountNumber: '9991995119999',
    vaAccountNumber: 'VQRQAORXB8695',
    billId: 'BILL_T32_MIX2M',
    transactionInfos: [{
      transactionId: 'TINGEE_TX_ID_9002',
      code: 'FT270115_COLJ_02',
      amount: 2000000,
      content: 'TIMESBK3251 dot 2',
      transactionDate: '2027-01-15'
    }]
  });
  assert.equal(rMix.status, 200);
  assert.equal(rMix.json.autoIssuedPt, true);
  assert.equal(rMix.json.remainingReceivableAfter, 0);
  assert.equal(rMix.json.allReceiptsViaDynamicQr, false);
  assert.equal(rMix.json.qrPointAwarded, false, 'Mixed manual + QR order MUST NOT award QR point');
});

test('T32-W1 [TC06]: Direct 4-tab Bridge (rejects legacy summary tabs), Tingee Q:AE AA7 formula guard, AG/KK A3:G3 lock & 0 Unicode Emoji hygiene', async () => {
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const bridgeApi = await importEsm('functions', 'api', 'ops-sheet-bridge.js');
  const agkk = await importEsm('functions', '_lib', 'agKkFundEngine.js');

  // 1) Bridge rejects legacy summary tabs and reads TK PL webVoucherCode strictly from AC (NEVER U!)
  const badSummary = bridgeApi.parseReconcile2027V23BridgeRow({
    sheetTab: 'Tổng hợp thu chi',
    txDate: '2027-01-15',
    direction: 'OUT',
    amount: 1000000
  });
  assert.equal(badSummary.ok, false);
  assert.equal(badSummary.error, 'INVALID_RECONCILE_2027_TAB');

  const plRow = bridgeApi.parseReconcile2027V23BridgeRow({
    gid: 1504,
    txDate: '2027-01-15',
    direction: 'OUT',
    amount: 2000000,
    U: 'Vietcombank',
    AC: 'PC0055',
    AD: 'Đã chi',
    Y: 'Chi phí văn phòng'
  });
  assert.equal(plRow.ok, true);
  assert.equal(plRow.sourceTabGid, 1504);
  assert.equal(plRow.voucherCodeCol, 'AC');
  assert.equal(plRow.categoryCol, 'Y');
  assert.equal(plRow.webVoucherCode, 'PC0055', 'TK PL must read webVoucherCode from AC, NEVER from U');
  assert.equal(plRow.partnerBankColU, 'Vietcombank');

  // 2) Tingee Q:AE block: AA7 formula protected & col U counted ONLY when AC === 'Đã đối soát'
  assert.throws(
    () => recApi.assertTingeePackageFormulaAA7Protected(["'ĐỐI SOÁT QR TINGEE'!Q7:AE7"]),
    (err) => err?.code === 'TINGEE_AA7_FORMULA_PROTECTED'
  );
  assert.throws(
    () => recApi.assertTingeePackageFormulaAA7Protected(["'ĐỐI SOÁT QR TINGEE'!AA7"]),
    (err) => err?.code === 'TINGEE_AA7_FORMULA_PROTECTED'
  );
  const safePkg = recApi.buildTingeePackageSafeWriteRanges(7, {
    packageCode: 'HENO-2027-01',
    actualPaidVnd: 5000000,
    reconcileStatus: 'Đã đối soát'
  });
  assert.equal(safePkg.formulaAA7Protected, true);
  assert.equal(safePkg.batchUpdatePayload.data.some((d) => /!AA\d/.test(d.range)), false);

  const qaeEval = recApi.evaluateTingeePackageBlockQAE([
    { rowIndex: 7, S: 'PKG1', U: 5000000, AC: 'Đã đối soát', AA: '=IF(Y7-Z7>0,Y7-Z7,0)' },
    { rowIndex: 8, S: 'PKG2', U: 3000000, AC: 'Chờ đối soát', AA: '=IF(Y8-Z8>0,Y8-Z8,0)' },
    { rowIndex: 9, S: 'PKG3', U: 2000000, AC: '', AA: '=IF(Y9-Z9>0,Y9-Z9,0)' }
  ]);
  assert.equal(qaeEval.reconciledCashOutflowVnd, 5000000, 'ONLY AC === "Đã đối soát" enters cash outflow');
  assert.equal(qaeEval.excludedUnreconciledVnd, 5000000);
  assert.equal(qaeEval.includedCount, 1);
  assert.equal(qaeEval.excludedCount, 2);

  // 3) AG/KK: A3:G3 strictly locked & fund deduct/refund/offset produce 0 bank cashflow
  assert.throws(
    () => agkk.assertAgKkBatchUpdateSafety({ data: [{ range: "'ĐỐI SOÁT AG'!A3:G3", values: [['x']] }] }),
    (err) => err?.code === 'FORBIDDEN_PROTECTED_ROW_WRITE'
  );
  assert.throws(
    () => agkk.assertAgKkBatchUpdateSafety({ data: [{ range: "'ĐỐI SOÁT KK'!A:G", values: [['x']] }] }),
    (err) => err?.code === 'FORBIDDEN_PROTECTED_ROW_WRITE'
  );
  const badA3G3Input = agkk.validateAgKkTransactionInput({
    supplierCode: 'AG',
    txType: 'TOPUP',
    amountVnd: 1000000,
    targetRange: "'ĐỐI SOÁT AG'!A3:G3"
  });
  assert.equal(badA3G3Input.ok, false);
  assert.equal(badA3G3Input.code, 'FORBIDDEN_PROTECTED_ROW_WRITE');

  for (const kind of ['ALLOCATE', 'REFUND_ALLOCATION', 'CAN_TRU', 'OFFSET', 'SUPPLIER_CREDIT_OFFSET']) {
    const cf = agkk.doesAgKkTxGenerateBankCashflow(kind);
    assert.equal(cf.generatesBankCashflow, false, `${kind} MUST NOT auto-generate bank cashflow`);
    assert.equal(cf.createsBankDebit, false);
    assert.equal(cf.createsBankCredit, false);
  }
  const offsetTx = agkk.validateAgKkTransactionInput({
    supplierCode: 'KK',
    txType: 'CAN_TRU',
    amountVnd: 2500000,
    orderCode: 'TIMESBK3299',
    txDate: '2027-01-15'
  });
  assert.equal(offsetTx.ok, true);
  assert.equal(offsetTx.normalized.createsBankDebit, false);
  assert.equal(offsetTx.normalized.createsBankCredit, false);
  assert.equal(offsetTx.normalized.bankCashflowImpactVnd, 0);

  // 4) Zero Unicode Emoji across all 5 owned files + this test file
  const emojiRe = /\p{Extended_Pictographic}/u;
  const ownedFiles = [
    'functions/api/ops-reconcile.js',
    'functions/api/ops-sheet-bridge.js',
    'functions/api/tingee-webhook.js',
    'functions/_lib/agKkFundEngine.js',
    'tests/v692_qr_tracking_points_sheet_sync.test.cjs',
    'tests/v61146_t32_reconcile_tingee.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const m = emojiRe.exec(content);
    assert.equal(m, null, `Found forbidden Unicode Emoji in ${rel}: ${m ? m[0] : ''}`);
  }
});
