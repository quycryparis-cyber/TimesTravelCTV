const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const LIVE_RECONCILE_SHEET_ID = '1TestReconcile2027SheetIdAbc123456';

function readText(...parts) {
  return fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
}

async function importEsm(...parts) {
  return import(pathToFileURL(path.join(ROOT, ...parts)).href);
}

function makeRsa() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const pubJwk = publicKey.export({ format: 'jwk' });
  pubJwk.kid = 'k_v6843_w3';
  pubJwk.alg = 'RS256';
  pubJwk.use = 'sig';
  return { pem, pubJwk, kid: pubJwk.kid };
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
    FB_SA_PRIVATE_KEY: pem,
    RECONCILE_2027_SHEET_ID: LIVE_RECONCILE_SHEET_ID
  };
}

function makeReq(url, jwt, body, extraHeaders = {}) {
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${jwt}`,
      Origin: 'https://ctv.timestravel.vn',
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
}

function makeMockPlatform(edgeAuth, pubJwk) {
  const docs = new Map();
  const sheetsBatchUpdates = [];
  const docBase = 'projects/timestravelctv/databases/(default)/documents/';

  function toFsVal(v) {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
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
  }

  function toFields(obj) {
    const out = {};
    for (const [k, v] of Object.entries(obj || {})) {
      if (v !== undefined) out[k] = toFsVal(v);
    }
    return out;
  }

  function toPayload(pathStr, data) {
    return {
      name: `${docBase}${pathStr}`,
      fields: toFields(data),
      updateTime: '2027-02-01T00:00:00Z'
    };
  }

  function relPath(fullName) {
    const idx = fullName.indexOf('/documents/');
    return idx >= 0 ? fullName.slice(idx + '/documents/'.length) : fullName;
  }

  let txSeq = 1;
  const fetcher = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = (init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa_tok_v6843', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/') && url.includes(':batchUpdate')) {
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
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response(JSON.stringify({}), { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const names = Array.isArray(payload.documents) ? payload.documents : [];
      const rows = names.map((dn) => {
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
      return new Response(JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2027-02-01T00:00:00Z' })) }), { status: 200 });
    }
    if (url.includes('/documents:runQuery')) {
      const payload = JSON.parse(init.body || '{}');
      const q = payload.structuredQuery || {};
      const colId = q.from?.[0]?.collectionId || '';
      const f = q.where?.fieldFilter;
      const out = [];
      for (const [k, v] of docs.entries()) {
        if (!k.startsWith(`${colId}/`)) continue;
        if (f && f.field?.fieldPath) {
          const expected = f.value?.stringValue ?? f.value?.integerValue ?? f.value?.booleanValue;
          if (String(v?.[f.field.fieldPath] ?? '') !== String(expected ?? '')) continue;
        }
        out.push({ document: toPayload(k, v) });
      }
      return new Response(JSON.stringify(out.length ? out : [{ readTime: '2027-02-01T00:00:00Z' }]), { status: 200 });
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
    sheetsBatchUpdates,
    setDoc(rel, data) { docs.set(rel, JSON.parse(JSON.stringify(data))); },
    getDoc(rel) { return docs.get(rel); },
    listPrefix(prefix) {
      const out = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(prefix)) out.push({ id: k.slice(prefix.length), path: k, data: v });
      }
      return out;
    }
  };
}

function seed3RoleUsers(plat) {
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com',
    name: 'Super Admin',
    role: 'super_admin',
    staffRole: 'super_admin',
    staffId: 'NV001',
    active: true
  });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    name: 'Founder',
    role: 'founder',
    staffRole: 'founder',
    staffId: 'NV002',
    active: true
  });
  plat.setDoc('portal_admins/nv005@timestravel.vn', {
    email: 'nv005@timestravel.vn',
    name: 'Kế toán Tổng hợp NV005',
    role: 'accountant',
    staffRole: 'ops_accountant',
    staffId: 'NV005',
    branchCode: 'HQ',
    active: true,
    permissions: { ops_finance: true, ops_commissions: true }
  });
  plat.setDoc('portal_admins/nv006@timestravel.vn', {
    email: 'nv006@timestravel.vn',
    name: 'Kế toán Thuế NV006',
    role: 'accountant_tax',
    staffRole: 'accountant_tax',
    staffId: 'NV006',
    branchCode: 'HQ',
    active: true,
    permissions: { col_BK: true, ops_vat_only: true }
  });
  plat.setDoc('portal_admins/nv007@timestravel.vn', {
    email: 'nv007@timestravel.vn',
    name: 'Kế toán Thanh toán NV007',
    role: 'accountant_payment',
    staffRole: 'accountant_payment',
    staffId: 'NV007',
    branchCode: 'HQ',
    active: true,
    permissions: { col_BL: true, ops_payment_only: true }
  });
}

test('v6.8.43 [TC01] OpsReconcileView & ops-reconcile expose exact 2027 L/M/N/O, W/X/Y/Z + TK PL AC/AD with ZERO stale Q/X text', async () => {
  const recViewSrc = readText('src', 'views', 'ops', 'OpsReconcileView.js');
  const recApiSrc = readText('functions', 'api', 'ops-reconcile.js');
  const recViewMod = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
  const recApiMod = await importEsm('functions', 'api', 'ops-reconcile.js');

  assert.equal(recViewSrc.includes('cột gợi ý Q/X'), false, 'Stale text "cột gợi ý Q/X" must be removed from OpsReconcileView.js');
  assert.equal(recViewSrc.includes('Q/X chỉ đọc'), false, 'Stale text "Q/X chỉ đọc" must be removed from OpsReconcileView.js');

  assert.deepEqual(recViewMod.RECONCILE_2027_V23_1_UI_SPEC.standardCols, { confirm: 'L', suggest: 'M', category: 'N', note: 'O' });
  assert.deepEqual(recViewMod.RECONCILE_2027_V23_1_UI_SPEC.plCols, {
    confirm: 'W',
    suggest: 'X',
    category: 'Y',
    note: 'Z',
    webVoucherCode: 'AC',
    webSyncStatus: 'AD'
  });
  assert.ok(recViewSrc.includes('AC (Mã PT/PC Web)'));
  assert.ok(recViewSrc.includes('AD (Trạng thái đồng bộ)'));
  assert.ok(recViewSrc.includes('Việc cần xử lý trước khóa kỳ'));
  assert.ok(recViewSrc.includes('Số dư đầu kỳ 2027'));

  assert.equal(recApiMod.RECONCILE_2027_V23_1_SPEC.phuongLinhWebVoucherCodeCol, 'AC');
  assert.equal(recApiMod.RECONCILE_2027_V23_1_SPEC.phuongLinhWebSyncStatusCol, 'AD');
  assert.ok(recApiMod.RECONCILE_2027_EDITABLE_SHEET_COLS.includes('AC'));
  assert.ok(recApiMod.RECONCILE_2027_EDITABLE_SHEET_COLS.includes('AD'));

  // Test dryRun sync_reconcile_2027_sheet_row writes AC & AD on TK PL, and blocks AC/AD on COMPANY_BANK
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);
  seed3RoleUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });
  const nv005Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv005', email: 'nv005@timestravel.vn', role: 'accountant' });

  const rPl = await recApiMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'sync_reconcile_2027_sheet_row',
      sourceGroup: 'PL_ACCOUNT',
      rowIndex: 18,
      confirmedCode: 'TIMESBK000127: 5,000,000',
      category30: 'Thu khác',
      note: 'Khớp TK PL',
      webVoucherCode: 'PT2027-0018',
      webSyncStatus: 'Đã đồng bộ Web',
      dryRun: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPl.status, 200);
  const jPl = await rPl.json();
  const ranges = new Map(jPl.batchUpdatePayload.data.map((d) => [d.range, d.values[0][0]]));
  assert.equal(ranges.get("'TK PL'!W18"), 'TIMESBK000127: 5,000,000');
  assert.equal(ranges.get("'TK PL'!Y18"), 'Thu khác');
  assert.equal(ranges.get("'TK PL'!Z18"), 'Khớp TK PL');
  assert.equal(ranges.get("'TK PL'!AC18"), 'PT2027-0018');
  assert.equal(ranges.get("'TK PL'!AD18"), 'Đã đồng bộ Web');

  const rStdBad = await recApiMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'sync_reconcile_2027_sheet_row',
      sourceGroup: 'COMPANY_BANK',
      rowIndex: 18,
      cells: { AC: 'PT2027-0018' },
      dryRun: true
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rStdBad.status, 400);
  assert.equal((await rStdBad.json()).error, 'COLUMN_NOT_WHITELISTED');

  // Zero-Emoji check on reconcile files
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  assert.equal(emojiRe.test(recViewSrc), false, 'Zero Emoji in OpsReconcileView.js');
  assert.equal(emojiRe.test(recApiSrc), false, 'Zero Emoji in ops-reconcile.js');
});

test('v6.8.43 [TC02] ops-reconcile hard-blocks NV006 & NV007 (403 ACCOUNTING_SUBROLE_FORBIDDEN), checklist blocks close on blockers & opening balances never create fake 2027 flow', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const recApiMod = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seed3RoleUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', killSwitchFinanceWrite: false });

  // Seed material blockers for period 2027-02
  plat.setDoc('ops_bank_transactions/GD_UNMATCHED_1', {
    txId: 'GD_UNMATCHED_1',
    dataEnv: 'live',
    txDate: '2027-02-10',
    direction: 'IN',
    amount: 5000000,
    allocatedAmount: 0,
    remainingAmount: 5000000,
    status: 'unallocated'
  });
  plat.setDoc('ops_vouchers_cash/PC_TRANSFERRED_1', {
    voucherNo: 'PC_TRANSFERRED_1',
    dataEnv: 'live',
    voucherDate: '2027-02-11',
    recordType: 'payment_request',
    paymentStatus: 'transferred',
    reconciled: false,
    amount: 4200000,
    orderCode: 'TIMESBK000201'
  });
  plat.setDoc('ops_vouchers_cash/ADV_UNSETTLED_1', {
    voucherNo: 'ADV_UNSETTLED_1',
    dataEnv: 'live',
    voucherDate: '2027-02-05',
    recordType: 'advance_request',
    status: 'approved',
    dueDate: '2027-02-15',
    amount: 3000000,
    orderCode: 'TIMESBK000201'
  });
  plat.setDoc('ops_fund_ledgers/OFF_PENDING_1', {
    ledgerEntryId: 'OFF_PENDING_1',
    dataEnv: 'live',
    recordType: 'supplier_credit_offset',
    status: 'pending_approval',
    creditCode: 'CT000001',
    orderCode: 'TIMESBK000201',
    amount: 1000000,
    createdAt: '2027-02-12T08:00:00Z'
  });
  plat.setDoc('ops_orders/TIMESBK000201', {
    orderCode: 'TIMESBK000201',
    dataEnv: 'live',
    status: 'confirmed',
    bookedDate: '2027-02-08',
    guestRepName: 'Khach Thieu NET',
    totalReceivable: 10000000,
    actualReceived: 10000000,
    accountGroup: 'COMPANY_BANK',
    netMissingCount: 1,
    orderProfit: null
  });

  const nv005Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv005', email: 'nv005@timestravel.vn', role: 'accountant' });
  const nv006Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv006', email: 'nv006@timestravel.vn', role: 'accountant_tax' });
  const nv007Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv007', email: 'nv007@timestravel.vn', role: 'accountant_payment' });

  // 1) NV006 & NV007 HARD-BLOCKED (403 ACCOUNTING_SUBROLE_FORBIDDEN) on reconcile mutations & pre-close checklist
  for (const [label, jwt] of [['NV006', nv006Jwt], ['NV007', nv007Jwt]]) {
    for (const actionPayload of [
      { action: 'get_period_pre_close_checklist', ym: '2027-02' },
      { action: 'save_opening_balances_2027', bankAccounts: [{ accountGroup: 'COMPANY_BANK', balanceVnd: 100000000 }] },
      { action: 'allocate', txId: 'GD_UNMATCHED_1', allocations: [{ orderCode: 'TIMESBK000201', amount: 5000000 }] }
    ]) {
      const rDeny = await recApiMod.onRequestPost({
        request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, actionPayload),
        env,
        fetcher: plat.fetcher
      });
      assert.equal(rDeny.status, 403, `${label} must be 403 on ${actionPayload.action}`);
      const jDeny = await rDeny.json();
      assert.equal(jDeny.error, 'ACCOUNTING_SUBROLE_FORBIDDEN');
    }
  }

  // 2) NV005 gets pre-close checklist -> canClosePeriod === false with 5 material blockers
  const rChk = await recApiMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'get_period_pre_close_checklist',
      ym: '2027-02'
    }),
    env,
    fetcher: plat.fetcher,
    nowMs: Date.parse('2027-02-28T03:00:00Z')
  });
  assert.equal(rChk.status, 200);
  const jChk = await rChk.json();
  assert.equal(jChk.ok, true);
  assert.equal(jChk.canClosePeriod, false);
  assert.equal(jChk.counts.UNMATCHED_BANK_TX, 1);
  assert.equal(jChk.counts.PENDING_TRANSFERRED_NO_STMT, 1);
  assert.equal(jChk.counts.UNSETTLED_ADVANCES, 1);
  assert.equal(jChk.counts.PENDING_CREDIT_OFFSETS, 1);
  assert.equal(jChk.counts.UNISSUED_VAT_DUE, 1);
  assert.equal(jChk.counts.MISSING_NET_ORDERS, 1);
  assert.equal(jChk.materialBlockers.length, 5, '5 material items block close; UNISSUED_VAT_DUE is non-material');

  // With approved exceptions covering the 5 material items -> canClosePeriod === true
  const rChkEx = await recApiMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'get_period_pre_close_checklist',
      ym: '2027-02',
      approvedExceptions: [
        'UNMATCHED_BANK_TX',
        'PENDING_TRANSFERRED_NO_STMT',
        'UNSETTLED_ADVANCES',
        'PENDING_CREDIT_OFFSETS',
        'MISSING_NET_ORDERS'
      ]
    }),
    env,
    fetcher: plat.fetcher,
    nowMs: Date.parse('2027-02-28T03:00:00Z')
  });
  assert.equal(rChkEx.status, 200);
  const jChkEx = await rChkEx.json();
  assert.equal(jChkEx.canClosePeriod, true);
  assert.equal(jChkEx.materialBlockers.length, 0);

  // 3) save_opening_balances_2027 writes to ops_system_config/opening_balances_2027 with ZERO fake 2027 revenue/cashflow
  const vouchersBefore = plat.listPrefix('ops_vouchers_cash/').length;
  const bankTxBefore = plat.listPrefix('ops_bank_transactions/').length;
  const rOpen = await recApiMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', nv005Jwt, {
      action: 'save_opening_balances_2027',
      asOfDate: '2027-01-01',
      bankAccounts: [
        { accountGroup: 'COMPANY_BANK', accountName: 'TCB Công ty', balanceVnd: 250000000 },
        { accountGroup: 'PL_ACCOUNT', accountName: 'VCB PL', balanceVnd: 80000000 }
      ],
      customerReceivables: [{ orderCode: 'TIMESBK2699', customerName: 'Khach 2026', amountVnd: 15000000 }],
      supplierPayables: [{ supplierCode: 'KS001', supplierName: 'Vinpearl', amountVnd: 12000000 }],
      supplierCredits: [{ creditCode: 'CT000001', supplierCode: 'KS001', amountVnd: 5000000 }],
      note: 'Chốt số dư 31/12/2026'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rOpen.status, 200);
  const jOpen = await rOpen.json();
  assert.equal(jOpen.ok, true);
  assert.equal(jOpen.docId, 'opening_balances_2027');
  assert.equal(jOpen.collection, 'ops_system_config');
  assert.equal(jOpen.affects2027Revenue, false);
  assert.equal(jOpen.affects2027Cashflow, false);
  const savedDoc = plat.getDoc('ops_system_config/opening_balances_2027');
  assert.ok(savedDoc);
  assert.equal(savedDoc.affects2027Revenue, false);
  assert.equal(savedDoc.affects2027Cashflow, false);
  assert.equal(savedDoc.totals.bankAccountsVnd, 330000000);
  assert.equal(savedDoc.totals.customerReceivablesVnd, 15000000);
  assert.equal(savedDoc.totals.supplierPayablesVnd, 12000000);
  assert.equal(savedDoc.totals.supplierCreditsVnd, 5000000);
  assert.equal(plat.listPrefix('ops_vouchers_cash/').length, vouchersBefore, 'Must NOT create fake vouchers');
  assert.equal(plat.listPrefix('ops_bank_transactions/').length, bankTxBefore, 'Must NOT create fake bank txs');
});

test('v6.8.43 [TC03] ops-orders strips forbidden fields for NV006 (Tax) & NV007 (Payment) on list/detail/lookup while preserving NV005', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seed3RoleUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });

  const sampleOrder = {
    orderCode: 'TIMESBK000301',
    dataEnv: 'live',
    status: 'confirmed',
    guestRepName: 'Nguyễn Văn B',
    branchCode: 'VPĐN',
    totalReceivable: 20000000,
    actualReceived: 20000000,
    totalNet: 16000000,
    orderProfit: 4000000,
    salesCommissionAmount: 600000,
    commission: 600000,
    totalPayable: 16000000,
    actualPaid: 8000000,
    remainingPayable: 8000000,
    kpiRank: 1,
    itemIds: ['ITEM_301_1'],
    updatedAtEpoch: 1799000000000
  };
  plat.setDoc('ops_orders/TIMESBK000301', sampleOrder);
  plat.setDoc('ops_order_items/ITEM_301_1', {
    itemId: 'ITEM_301_1',
    orderCode: 'TIMESBK000301',
    serviceType: 'hotel',
    supplierName: 'Furama Đà Nẵng',
    unitNet: 8000000,
    itemNetTotal: 16000000,
    totalReceivable: 20000000,
    roomLines: [{ roomName: 'Ocean Deluxe', qty: 2, unitNet: 8000000 }]
  });
  plat.setDoc('ops_order_index/live_manifest', { activeBuckets: ['live_active_0'] });
  plat.setDoc('ops_order_index/live_active_0', { entries: { TIMESBK000301: opsSchema.encodeOrderIndexEntry(sampleOrder) } });

  const nv005Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv005', email: 'nv005@timestravel.vn', role: 'accountant' });
  const nv006Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv006', email: 'nv006@timestravel.vn', role: 'accountant_tax' });
  const nv007Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv007', email: 'nv007@timestravel.vn', role: 'accountant_payment' });

  // 1) detail for NV006 -> strips totalNet, unitNet, orderProfit, commission, totalPayable, actualPaid
  const rDetTax = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', nv006Jwt, { action: 'detail', orderCode: 'TIMESBK000301' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rDetTax.status, 200);
  const jDetTax = await rDetTax.json();
  assert.equal(jDetTax.order.totalReceivable, 20000000);
  assert.equal(jDetTax.order.actualReceived, 20000000);
  for (const k of ['totalNet', 'orderProfit', 'commission', 'salesCommissionAmount', 'totalPayable', 'actualPaid', 'remainingPayable']) {
    assert.equal(jDetTax.order[k], undefined, `NV006 detail.order must NOT receive ${k}`);
  }
  assert.equal(jDetTax.items[0].unitNet, undefined, 'NV006 detail.items must NOT receive unitNet');
  assert.equal(jDetTax.items[0].roomLines[0].unitNet, undefined, 'NV006 detail.roomLines must NOT receive unitNet');

  // 2) detail for NV007 -> keeps totalPayable/actualPaid/remainingPayable, strips orderProfit/commission/totalNet/unitNet/kpiRank
  const rDetPay = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', nv007Jwt, { action: 'detail', orderCode: 'TIMESBK000301' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rDetPay.status, 200);
  const jDetPay = await rDetPay.json();
  assert.equal(jDetPay.order.totalPayable, 16000000);
  assert.equal(jDetPay.order.actualPaid, 8000000);
  assert.equal(jDetPay.order.remainingPayable, 8000000);
  for (const k of ['orderProfit', 'commission', 'salesCommissionAmount', 'totalNet', 'unitNet', 'kpiRank']) {
    assert.equal(jDetPay.order[k], undefined, `NV007 detail.order must NOT receive ${k}`);
  }
  assert.equal(jDetPay.items[0].unitNet, undefined);

  // 3) list & lookup_order_or_quote for NV006 & NV007
  const rListTax = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', nv006Jwt, { action: 'list', q: 'TIMESBK000301' }),
    env,
    fetcher: plat.fetcher
  });
  const jListTax = await rListTax.json();
  assert.equal(jListTax.orders.length, 1);
  assert.equal(jListTax.orders[0].totalNet, undefined);
  assert.equal(jListTax.orders[0].orderProfit, undefined);
  assert.equal(jListTax.orders[0].actualPaid, undefined);

  const rLookPay = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', nv007Jwt, { action: 'lookup_order_or_quote', orderCode: 'TIMESBK000301' }),
    env,
    fetcher: plat.fetcher
  });
  const jLookPay = await rLookPay.json();
  assert.equal(jLookPay.order.orderProfit, undefined);
  assert.equal(jLookPay.order.totalNet, undefined);
  assert.equal(jLookPay.order.actualPaid, 8000000);
  assert.equal(jLookPay.items[0].unitNet, undefined);

  // 4) NV005 General Accountant still receives full fields
  const rDetGen = await ordersMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-orders', nv005Jwt, { action: 'detail', orderCode: 'TIMESBK000301' }),
    env,
    fetcher: plat.fetcher
  });
  const jDetGen = await rDetGen.json();
  assert.equal(jDetGen.order.totalNet, 16000000);
  assert.equal(jDetGen.order.orderProfit, 4000000);
  assert.equal(jDetGen.order.actualPaid, 8000000);
});

test('v6.8.43 [TC04] ops-commissions returns 403 ACCOUNTING_SUBROLE_FORBIDDEN for NV006 & NV007 and 403 KPI_FORBIDDEN for NV005 KPI mutation', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const commMod = await importEsm('functions', 'api', 'ops-commissions.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seed3RoleUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });

  const nv005Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv005', email: 'nv005@timestravel.vn', role: 'accountant' });
  const nv006Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv006', email: 'nv006@timestravel.vn', role: 'accountant_tax' });
  const nv007Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv007', email: 'nv007@timestravel.vn', role: 'accountant_payment' });

  for (const [label, jwt] of [['NV006', nv006Jwt], ['NV007', nv007Jwt]]) {
    for (const action of ['board', 'list_policies', 'simulate_commission_2027']) {
      const r = await commMod.onRequestPost({
        request: makeReq('https://ctv.timestravel.vn/api/ops-commissions', jwt, { action }),
        env,
        fetcher: plat.fetcher
      });
      assert.equal(r.status, 403, `${label} must be 403 on ops-commissions ${action}`);
      assert.equal((await r.json()).error, 'ACCOUNTING_SUBROLE_FORBIDDEN');
    }
  }

  // NV005 allowed on board, blocked 403 KPI_FORBIDDEN on save_kpi_targets
  const rGenBoard = await commMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-commissions', nv005Jwt, { action: 'board' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rGenBoard.status, 200);

  const rGenKpi = await commMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-commissions', nv005Jwt, { action: 'save_kpi_targets', ym: '2027-02', targets: {} }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rGenKpi.status, 403);
  assert.equal((await rGenKpi.json()).error, 'KPI_FORBIDDEN');
});

test('v6.8.43 [TC05] ops-reports blocks NV006/NV007 from P&L/7-group/KPI and accounting_3role_summary separates HQ & 4 branches with 3-role isolation', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const repMod = await importEsm('functions', 'api', 'ops-reports.js');
  const { pem, pubJwk, kid } = SHARED_RSA;
  const plat = makeMockPlatform(edgeAuth, pubJwk);
  const env = makeEnv(pem);

  seed3RoleUsers(plat);
  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live' });

  // Seed HQ + 4 branches orders
  plat.setDoc('ops_orders/TIMESBK401', {
    orderCode: 'TIMESBK401',
    dataEnv: 'live',
    status: 'confirmed',
    branchCode: 'HQ',
    checkIn: '2027-02-10',
    totalReceivable: 30000000,
    actualReceived: 30000000,
    totalNet: 24000000,
    totalPayable: 24000000,
    actualPaid: 14000000,
    orderProfit: 6000000,
    netMissingCount: 0,
    accountGroup: 'COMPANY_BANK'
  });
  plat.setDoc('ops_orders/TIMESBK402', {
    orderCode: 'TIMESBK402',
    dataEnv: 'live',
    status: 'confirmed',
    branchCode: 'VPĐN',
    checkIn: '2027-02-12',
    totalReceivable: 15000000,
    actualReceived: 15000000,
    totalNet: 12000000,
    totalPayable: 12000000,
    actualPaid: 12000000,
    orderProfit: 3000000,
    netMissingCount: 0,
    accountGroup: 'COMPANY_BANK'
  });
  plat.setDoc('ops_orders/TIMESBK403', {
    orderCode: 'TIMESBK403',
    dataEnv: 'live',
    status: 'confirmed',
    branchCode: 'VPHN',
    checkIn: '2027-02-15',
    totalReceivable: 10000000,
    actualReceived: 5000000,
    totalNet: 8000000,
    totalPayable: 8000000,
    actualPaid: 0,
    orderProfit: 2000000,
    netMissingCount: 0
  });
  plat.setDoc('ops_invoice_requests/INV_402', {
    requestId: 'INV_402',
    dataEnv: 'live',
    orderCode: 'TIMESBK402',
    status: 'issued',
    totalAmount: 15000000
  });
  plat.setDoc('ops_vouchers_cash/PT_401', {
    voucherNo: 'PT_401',
    dataEnv: 'live',
    voucherType: 'PT',
    orderCode: 'TIMESBK401',
    branchCode: 'HQ',
    voucherDate: '2027-02-10',
    amount: 30000000,
    status: 'active'
  });
  plat.setDoc('ops_vouchers_cash/PC_401', {
    voucherNo: 'PC_401',
    dataEnv: 'live',
    voucherType: 'PC',
    orderCode: 'TIMESBK401',
    branchCode: 'HQ',
    voucherDate: '2027-02-11',
    amount: 14000000,
    status: 'active',
    paymentStatus: 'transferred',
    category30: 'THANH_TOAN_NCC'
  });

  const founderJwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-founder', email: 'founder@timestravel.vn', role: 'founder' });
  const nv005Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv005', email: 'nv005@timestravel.vn', role: 'accountant' });
  const nv006Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv006', email: 'nv006@timestravel.vn', role: 'accountant_tax' });
  const nv007Jwt = await mintJwt(edgeAuth, pem, kid, { uid: 'u-nv007', email: 'nv007@timestravel.vn', role: 'accountant_payment' });

  // 1) Block NV006 & NV007 from P&L / 7-group / smart dashboard / KPI / export
  for (const [label, jwt] of [['NV006', nv006Jwt], ['NV007', nv007Jwt]]) {
    for (const action of ['finance_dashboard', 'report_2027_seven_groups', 'smart_dashboard', 'list_kpi_targets', 'excel_export_data']) {
      const r = await repMod.onRequestPost({
        request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwt, { action, ym: '2027-02' }),
        env,
        fetcher: plat.fetcher
      });
      assert.equal(r.status, 403, `${label} must be 403 on ${action}`);
      assert.equal((await r.json()).error, 'ACCOUNTING_SUBROLE_FORBIDDEN');
    }
  }

  // NV005 still blocked 403 KPI_FORBIDDEN on save_kpi_targets
  const rKpiGen = await repMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', nv005Jwt, { action: 'save_kpi_targets', ym: '2027-02', targets: {} }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rKpiGen.status, 403);
  const kpiErr = (await rKpiGen.json()).error;
  assert.ok(['KPI_FORBIDDEN', 'KPI_TARGET_WRITE_FORBIDDEN'].includes(kpiErr), `Unexpected error: ${kpiErr}`);

  // 2) accounting_3role_summary for Founder & NV005 -> general_management with HQ + 4 branches, profit, cashflow, 7-group
  for (const jwt of [founderJwt, nv005Jwt]) {
    const r = await repMod.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-reports', jwt, { action: 'accounting_3role_summary', month: '2027-02' }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.viewTier, 'general_management');
    assert.equal(j.hq.branchCode, 'HQ');
    assert.equal(j.hq.orderProfit, 6000000);
    assert.equal(j.branches.length, 4);
    assert.deepEqual(j.branches.map((b) => b.branchCode), ['VPĐN', 'VPHN', 'VPPT', 'ONLINE']);
    assert.equal(j.byBranch['VPĐN'].orderProfit, 3000000);
    assert.equal(j.byBranch.VPHN.orderProfit, 2000000);
    assert.equal(j.totals.orderProfit, 11000000);
    assert.equal(j.cashflow.netCashFlowVnd, 16000000);
    assert.equal(j.sevenGroups.length, 7);
  }

  // 3) accounting_3role_summary for NV006 -> strictly VAT-only (ZERO NET/profit/commission/payable/cashflow)
  const rTax = await repMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', nv006Jwt, { action: 'accounting_3role_summary', month: '2027-02' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rTax.status, 200);
  const jTax = await rTax.json();
  assert.equal(jTax.viewTier, 'tax_vat_only');
  assert.equal(jTax.byBranch['VPĐN'].vatIssuedCount, 1);
  assert.equal(jTax.hq.companyBankPaidNeedsVatCount, 1);
  assert.equal(jTax.cashflow, undefined);
  assert.equal(jTax.sevenGroups, undefined);
  for (const forbidden of ['totalNet', 'orderProfit', 'totalPayable', 'actualPaid', 'remainingPayable', 'netCashFlowVnd', 'commission']) {
    assert.equal(jTax.hq[forbidden], undefined, `NV006 summary.hq must NOT contain ${forbidden}`);
    assert.equal(jTax.totals[forbidden], undefined, `NV006 summary.totals must NOT contain ${forbidden}`);
  }

  // 4) accounting_3role_summary for NV007 -> strictly payment-only (ZERO profit/commission/NET/KPI)
  const rPay = await repMod.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reports', nv007Jwt, { action: 'accounting_3role_summary', month: '2027-02' }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPay.status, 200);
  const jPay = await rPay.json();
  assert.equal(jPay.viewTier, 'payment_unc_only');
  assert.equal(jPay.hq.totalPayable, 24000000);
  assert.equal(jPay.hq.actualPaid, 14000000);
  assert.equal(jPay.hq.remainingPayable, 10000000);
  assert.equal(jPay.hq.paymentTransferredCount, 1);
  assert.equal(jPay.sevenGroups, undefined);
  for (const forbidden of ['orderProfit', 'totalNet', 'commission', 'kpiRank', 'kpiTargetVnd']) {
    assert.equal(jPay.hq[forbidden], undefined, `NV007 summary.hq must NOT contain ${forbidden}`);
    assert.equal(jPay.totals[forbidden], undefined, `NV007 summary.totals must NOT contain ${forbidden}`);
  }
});

test('v6.8.43 [TC06] OpsWorkspaceApp exposes accountant_tax & accountant_payment Pilot personas and enforces 3-role nav/tab isolation + Zero-Emoji/CDN', async () => {
  const wsMod = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const wsSrc = readText('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  const taxPersona = wsMod.PILOT_PERSONA_SPECS.find((p) => p.value === 'accountant_tax');
  const payPersona = wsMod.PILOT_PERSONA_SPECS.find((p) => p.value === 'accountant_payment');
  assert.ok(taxPersona, 'PILOT_PERSONA_SPECS must include accountant_tax');
  assert.ok(taxPersona.label.includes('NV006'));
  assert.ok(payPersona, 'PILOT_PERSONA_SPECS must include accountant_payment');
  assert.ok(payPersona.label.includes('NV007'));

  const taxActor = { staffId: 'NV006', staffRole: 'accountant_tax', isAccountant: true, isTaxAccountant: true, email: 'nv006@timestravel.vn' };
  const payActor = { staffId: 'NV007', staffRole: 'accountant_payment', isAccountant: true, isPaymentAccountant: true, email: 'nv007@timestravel.vn' };
  const genActor = { staffId: 'NV005', staffRole: 'ops_accountant', isAccountant: true, isGeneralAccountant: true, email: 'nv005@timestravel.vn' };

  // NV006 Tax (Thẻ 33 M05): 3-item nav (Dashboard, Orders, Finance -> VAT); NO Suppliers, Quick-Order, Commissions, Reconcile, Reports, AI/Gmail
  assert.equal(wsMod.canAccessOpsRoute('dashboard', taxActor), true);
  assert.equal(wsMod.canAccessOpsRoute('suppliers', taxActor), false);
  assert.equal(wsMod.canAccessOpsRoute('orders', taxActor), true);
  assert.equal(wsMod.canAccessOpsRoute('finance', taxActor), true);
  assert.equal(wsMod.canAccessFinanceSubTab('invoices', taxActor), true);
  assert.equal(wsMod.canAccessOpsRoute('quick-order', taxActor), false);
  assert.equal(wsMod.canAccessOpsRoute('commissions', taxActor), false);
  assert.equal(wsMod.canAccessOpsRoute('reconcile', taxActor), false);
  assert.equal(wsMod.canAccessOpsRoute('reports', taxActor), false);
  assert.equal(wsMod.canAccessManagementRoute('gmail-connect', taxActor), false);

  // NV007 Payment (v6.9.6 T23-M01 img_07-08): 4-item nav (Dashboard Payment, Suppliers, Orders, Finance -> Payment); NO Quick-Order, Commissions, Reconcile, Reports, VAT, AI/Gmail
  assert.equal(wsMod.canAccessOpsRoute('dashboard', payActor), true);
  assert.equal(wsMod.canAccessOpsRoute('orders', payActor), true);
  assert.equal(wsMod.canAccessOpsRoute('finance', payActor), true);
  assert.equal(wsMod.canAccessOpsRoute('suppliers', payActor), true);
  assert.equal(wsMod.canAccessFinanceSubTab('vouchers', payActor), true);
  assert.equal(wsMod.canAccessOpsRoute('quick-order', payActor), false);
  assert.equal(wsMod.canAccessOpsRoute('commissions', payActor), false);
  assert.equal(wsMod.canAccessOpsRoute('reconcile', payActor), false);
  assert.equal(wsMod.canAccessOpsRoute('reports', payActor), false);
  assert.equal(wsMod.canAccessFinanceSubTab('invoices', payActor), false);
  assert.equal(wsMod.canAccessManagementRoute('gmail-connect', payActor), false);

  // NV005 General: keeps Dashboard, Reconcile, Commissions, Reports, VAT, 4-item nav (NO Quick-Order), AI/Gmail hidden & KPI menu hidden
  assert.equal(wsMod.canAccessOpsRoute('dashboard', genActor), true);
  assert.equal(wsMod.canAccessOpsRoute('quick-order', genActor), false);
  assert.equal(wsMod.canAccessOpsRoute('reconcile', genActor), true);
  assert.equal(wsMod.canAccessOpsRoute('commissions', genActor), true);
  assert.equal(wsMod.canAccessOpsRoute('reports', genActor), true);
  assert.equal(wsMod.canAccessManagementRoute('gmail-connect', genActor), false);
  assert.equal(wsMod.canAccessManagementRoute('kpi', genActor), false);

  // Zero-Emoji & Zero-CDN audit across all 6 owned source files
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;
  for (const rel of [
    ['functions', 'api', 'ops-reconcile.js'],
    ['functions', 'api', 'ops-reports.js'],
    ['functions', 'api', 'ops-orders.js'],
    ['functions', 'api', 'ops-commissions.js'],
    ['src', 'views', 'ops', 'OpsReconcileView.js'],
    ['src', 'views', 'ops', 'OpsWorkspaceApp.js']
  ]) {
    const src = readText(...rel);
    assert.equal(emojiRe.test(src), false, `Zero Emoji violated in ${rel.join('/')}`);
    assert.equal(cdnRe.test(src), false, `External CDN violated in ${rel.join('/')}`);
  }
  assert.equal(wsSrc.includes('Kế toán Thuế'), true);
  assert.equal(wsSrc.includes('Kế toán Thanh toán'), true);
});
