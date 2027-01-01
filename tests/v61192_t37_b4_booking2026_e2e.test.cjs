'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const REPO = path.resolve(__dirname, '..');

const SHARED_RSA = (() => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'kid_t37_b4', alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid: 'kid_t37_b4' };
})();

async function importEsm(...parts) {
  return import(pathToFileURL(path.join(REPO, ...parts)).href);
}

function makeMockPlatform() {
  const docs = new Map();
  const sheetsBatchGetRanges = [];
  const sheetsValueUpdates = [];
  const tabRows = {};
  let maxGridCols = 41;

  const toVal = (v) => {
    if (v === null || v === undefined) return { nullValue: null };
    if (typeof v === 'boolean') return { booleanValue: v };
    if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
    if (typeof v === 'string') return { stringValue: v };
    if (Array.isArray(v)) return { arrayValue: { values: v.map(toVal) } };
    if (typeof v === 'object') {
      const fields = {};
      for (const [k, val] of Object.entries(v)) {
        if (val !== undefined) fields[k] = toVal(val);
      }
      return { mapValue: { fields } };
    }
    return { stringValue: String(v) };
  };

  const fromVal = (fv) => {
    if (!fv || typeof fv !== 'object') return null;
    if ('nullValue' in fv) return null;
    if ('booleanValue' in fv) return fv.booleanValue;
    if ('integerValue' in fv) return Number(fv.integerValue);
    if ('doubleValue' in fv) return Number(fv.doubleValue);
    if ('stringValue' in fv) return fv.stringValue;
    if ('arrayValue' in fv) return (fv.arrayValue?.values || []).map(fromVal);
    if ('mapValue' in fv) {
      const o = {};
      for (const [k, val] of Object.entries(fv.mapValue?.fields || {})) o[k] = fromVal(val);
      return o;
    }
    return null;
  };

  const toDocJson = (fullPath, obj) => {
    const fields = {};
    for (const [k, val] of Object.entries(obj || {})) {
      if (val !== undefined) fields[k] = toVal(val);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${fullPath}`,
      fields,
      createTime: '2027-01-01T00:00:00Z',
      updateTime: '2027-01-01T00:00:00Z'
    };
  };

  const fromDocJson = (d) => {
    const o = {};
    for (const [k, v] of Object.entries(d?.fields || {})) o[k] = fromVal(v);
    return o;
  };

  const setDoc = (docPath, data) => docs.set(docPath, JSON.parse(JSON.stringify(data)));
  const getDoc = (docPath) => docs.get(docPath) || null;
  const listCol = (col) => Array.from(docs.entries()).filter(([k]) => k.startsWith(`${col}/`) && !k.slice(col.length + 1).includes('/')).map(([k, v]) => ({ id: k.slice(col.length + 1), data: v }));

  const makeRes = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    async json() { return body; },
    async text() { return typeof body === 'string' ? body : JSON.stringify(body); }
  });

  const fetcher = async (url, opts = {}) => {
    const u = String(url);
    const method = String(opts.method || 'GET').toUpperCase();
    const rawBody = opts.body ? (typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body) : null;

    if (u.includes('oauth2.googleapis.com/token')) {
      return makeRes(200, { access_token: 'mock-sa-token', expires_in: 3600 });
    }
    if (u.includes('googleapis.com/service_accounts/v1/jwk/') || u.includes('googleapis.com/robot/v1/metadata/jwk/')) {
      return makeRes(200, { keys: [SHARED_RSA.pubJwk] });
    }
    if (u.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      if (u.includes('/values:batchGet')) {
        const parsed = new URL(u);
        const ranges = parsed.searchParams.getAll('ranges');
        for (const r of ranges) sheetsBatchGetRanges.push(r);
        if (ranges.some((r) => /!A\d+:AO/.test(r)) && maxGridCols < 41) {
          return makeRes(400, { error: { message: 'Range exceeds grid limits. Max columns: ' + maxGridCols } });
        }
        if (ranges.some((r) => /!A\d+:AN/.test(r)) && maxGridCols < 40) {
          return makeRes(400, { error: { message: 'Range exceeds grid limits. Max columns: ' + maxGridCols } });
        }
        const valueRanges = ranges.map((r) => {
          const m = r.match(/^'([^']+)'!/);
          const tab = m ? m[1] : '';
          return { range: r, values: tabRows[tab] || [] };
        });
        return makeRes(200, { valueRanges });
      }
      if (u.includes('/values:batchUpdate')) {
        sheetsValueUpdates.push(rawBody);
        return makeRes(200, { totalUpdatedCells: rawBody?.data?.length || 0 });
      }
      if (u.includes(':batchUpdate')) {
        return makeRes(200, { replies: [] });
      }
      return makeRes(200, { sheets: [] });
    }
    if (u.includes(':beginTransaction')) {
      return makeRes(200, { transaction: 'mock-tx-1' });
    }
    if (u.includes(':batchGet')) {
      const out = (rawBody?.documents || []).map((name) => {
        const p = name.replace(/^projects\/[^/]+\/databases\/\(default\)\/documents\//, '');
        if (docs.has(p)) return { found: toDocJson(p, docs.get(p)) };
        return { missing: name };
      });
      return makeRes(200, out);
    }
    if (u.includes(':commit')) {
      for (const w of rawBody?.writes || []) {
        if (w.update?.name) {
          const p = w.update.name.replace(/^projects\/[^/]+\/databases\/\(default\)\/documents\//, '');
          docs.set(p, fromDocJson(w.update));
        } else if (w.delete) {
          const p = w.delete.replace(/^projects\/[^/]+\/databases\/\(default\)\/documents\//, '');
          docs.delete(p);
        }
      }
      return makeRes(200, { writeResults: [] });
    }
    if (u.includes(':runQuery')) {
      const colId = rawBody?.structuredQuery?.from?.[0]?.collectionId || '';
      const matched = listCol(colId).map((x) => ({ document: toDocJson(`${colId}/${x.id}`, x.data) }));
      return makeRes(200, matched.length ? matched : [{ readTime: '2027-01-01T00:00:00Z' }]);
    }
    const docMatch = u.match(/\/documents\/(.+?)(?:\?|$)/);
    if (docMatch) {
      const p = decodeURIComponent(docMatch[1]);
      if (method === 'GET') {
        if (docs.has(p)) return makeRes(200, toDocJson(p, docs.get(p)));
        const colItems = listCol(p);
        if (colItems.length > 0 || !p.includes('/')) {
          return makeRes(200, { documents: colItems.map((x) => toDocJson(`${p}/${x.id}`, x.data)) });
        }
        return makeRes(404, { error: { status: 'NOT_FOUND' } });
      }
      if (method === 'PATCH' || method === 'POST') {
        const prev = docs.get(p) || {};
        const next = { ...prev, ...fromDocJson(rawBody) };
        docs.set(p, next);
        return makeRes(200, toDocJson(p, next));
      }
      if (method === 'DELETE') {
        docs.delete(p);
        return makeRes(200, {});
      }
    }
    return makeRes(200, {});
  };

  return {
    docs,
    setDoc,
    getDoc,
    listCol,
    tabRows,
    sheetsBatchGetRanges,
    sheetsValueUpdates,
    setMaxGridCols: (n) => { maxGridCols = n; },
    fetcher
  };
}

function makeEnv() {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    OPS_BRIDGE_HMAC_SECRET: '0123456789abcdef0123456789abcdef',
    RECONCILE_2027_SHEET_ID: '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc'
  };
}

function makeAuthHeaders(email, role = 'accountant_general', uid = '') {
  const now = Math.floor(Date.now() / 1000);
  const sub = uid || `uid_${email}`;
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: SHARED_RSA.kid })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub,
    user_id: sub,
    email,
    email_verified: true,
    role,
    iat: now - 10,
    exp: now + 3600
  })).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  const sig = signer.sign(SHARED_RSA.pem).toString('base64url');
  return {
    'content-type': 'application/json',
    authorization: `Bearer ${header}.${payload}.${sig}`
  };
}

function makeStandardRow41({ date = '03/01/2027', debit = '', credit = '', partnerH = 'Khach', desc = '', txRef = '', confirm = '', category = '', note = '', reserveAJ = '', an = false, ao = '' } = {}) {
  const row = new Array(41).fill('');
  row[2] = date;
  row[4] = debit;
  row[5] = credit;
  row[7] = partnerH;
  row[8] = desc;
  row[9] = txRef;
  row[11] = confirm;
  row[13] = category;
  row[14] = note;
  row[35] = reserveAJ;
  row[39] = an ? 'TRUE' : 'FALSE';
  row[40] = ao;
  return row;
}

function seedRoles(plat, { dataEnv = 'pilot', writebackLive = false } = {}) {
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: dataEnv,
    booking2026SheetWritebackLive: writebackLive,
    attendanceEnabledLive: false,
    payrollEnabledLive: false,
    reconcile2027SheetId: '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc',
    pilotAccountantEmails: ['dieuhanh.timestravel@gmail.com'],
    financeLiveConfig: {
      voucherPrefixPt: 'PT',
      voucherPrefixPc: 'PC',
      vatRuleConfigured: true,
      vatRate: 0.08,
      vatMethod: 'margin_included',
      commissionRuleConfigured: true,
      salesCommissionRatePct: 20,
      companyRetainPct: 80
    }
  });
  plat.setDoc('ops_staff_profiles/NV001', { staffId: 'NV001', email: 'founder@timestravel.vn', role: 'founder', isSuperAdmin: true, active: true, canLogin: true, canViewReconcile: true, canViewBooking2026: true });
  plat.setDoc('ops_staff_profiles/NV005', {
    staffId: 'NV005',
    uid: 'u-nv005',
    email: 'dieuhanh.timestravel@gmail.com',
    role: 'accountant',
    accountingSubrole: 'accountant_general',
    isStrictAccountant: true,
    canMutateFinanceVouchers: true,
    canReconcileBank: true,
    canApprovePaymentRequest: true,
    canCreateReceiptVoucher: true,
    canCreatePaymentVoucher: true,
    active: true,
    canLogin: true,
    employmentStatus: 'active',
    rbacLocked: true,
    rbacSource: 'phan_quyen_75col_a_bw',
    staffName: 'Lan Anh'
  });
  plat.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', {
    email: 'dieuhanh.timestravel@gmail.com',
    uid: 'u-nv005',
    staffId: 'NV005',
    role: 'accountant',
    accountingSubrole: 'accountant_general',
    active: true,
    isSuperAdmin: false
  });
  plat.setDoc('ops_staff_profiles/NV006', { staffId: 'NV006', email: 'tax@timestravel.vn', role: 'accountant', accountingSubrole: 'accountant_tax', active: true, canLogin: true });
  plat.setDoc('ops_staff_profiles/NV007', { staffId: 'NV007', email: 'ados@timestravel.vn', role: 'accountant', accountingSubrole: 'accountant_payment', active: true, canLogin: true });
  plat.setDoc('ops_staff_profiles/NV021', { staffId: 'NV021', email: 'sales@timestravel.vn', role: 'sales', active: true, canLogin: true });
}

test('KT37.05 Wave 0: schema AN:AO helpers, pure/mixed conflict guards & reserve fund isolation', async () => {
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');
  const fin = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  const rf = await importEsm('functions', '_lib', 'reserveFund2027Engine.js');

  for (const key of ['COMPANY_BANK', 'PL_ACCOUNT', 'NTS_ACCOUNT', 'OTHER_SOURCE']) {
    assert.equal(schema.RECONCILE_2027_4TAB_COLS[key].booking2026Col, 'AN');
    assert.equal(schema.RECONCILE_2027_4TAB_COLS[key].booking2026AmountCol, 'AO');
  }

  // Pure AN=TRUE
  const pure = fin.parseBooking2026Cell('TRUE', '', 3000000);
  assert.equal(pure.ok, true);
  assert.equal(pure.isPureBooking2026, true);
  assert.equal(pure.booking2026AmountVnd, 3000000);
  assert.equal(pure.allocatable2027Vnd, 0);

  // Mixed 10M = 6M (2026) + 4M (2027)
  const mixed = fin.parseBooking2026Cell('FALSE', '6,000,000', 10000000);
  assert.equal(mixed.ok, true);
  assert.equal(mixed.isMixedBooking2026, true);
  assert.equal(mixed.booking2026AmountVnd, 6000000);
  assert.equal(mixed.allocatable2027Vnd, 4000000);

  const rem = fin.computeMixedBooking2026Remaining({ txAmountVnd: 10000000, booking2026AmountVnd: 6000000, allocated2027Vnd: 4000000 });
  assert.equal(rem.remainingAmount, 0);
  assert.equal(rem.isFullyReconciled, true);

  // Conflict: AN=TRUE + AO>0 < txAmount
  const conflict = fin.parseBooking2026Cell(true, 6000000, 10000000);
  assert.equal(conflict.ok, false);

  // Reserve fund conflict
  const rfConflict = fin.validateBooking2026ReserveConflict({ isBooking2026: true, booking2026AmountVnd: 3000000, reserveFundCode: 'DP-YEP' });
  assert.equal(rfConflict.ok, false);

  // Reserve fund engine excludes pure 2026 and caps mixed 2026+2027
  const report = rf.computeReserveFund2027Report({
    year: 2027,
    month: 1,
    annualBudgets: { 'DP-YEP': 12000000 },
    actualTxRows: [
      { txId: 'TX_PURE', txDate: '2027-01-05', direction: 'OUT', amount: 2000000, reserveFundCode: 'DP-YEP', isBooking2026: true, isPureBooking2026: true },
      { txId: 'TX_MIX', txDate: '2027-01-06', direction: 'OUT', amount: 5000000, booking2026AmountVnd: 3000000, isMixedBooking2026: true, booking2026Classification: 'MIXED_2026_2027', reserveFundCode: 'DP-YEP' },
      { txId: 'TX_2027', txDate: '2027-01-07', direction: 'OUT', amount: 1000000, reserveFundCode: 'DP-YEP' }
    ]
  });
  assert.equal(report.byCode['DP-YEP'].actualOut, 3000000);
});

test('KT37.05 Acceptance #1-#9: validateReconcile2027StatementRow, 3-step width fallback & GAS v6.11.92', async () => {
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const fin = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  // #1 Pure IN Booking 2026 -> NOT auto PTC, classified Booking 2026
  const pureIn = recApi.validateReconcile2027StatementRow('TK công ty', makeStandardRow41({
    date: '03/01/2027', credit: '3,000,000', partnerH: 'Khach 2026', txRef: 'FT_B26_IN', an: true
  }), 2);
  assert.equal(pureIn.isPureBooking2026, true);
  assert.equal(pureIn.isAutoPtcCandidate, false);
  assert.equal(pureIn.allocatable2027Vnd, 0);

  // #2 Pure OUT Booking 2026 -> NOT PC candidate
  const pureOut = recApi.validateReconcile2027StatementRow('TK công ty', makeStandardRow41({
    date: '04/01/2027', debit: '2,500,000', partnerH: 'NCC 2026', txRef: 'FT_B26_OUT', an: true
  }), 3);
  assert.equal(pureOut.isPureBooking2026, true);
  assert.equal(pureOut.allocatable2027Vnd, 0);

  // #3 Uncoded 2027 IN -> still auto PTC, never auto-ticked
  const uncoded27 = recApi.validateReconcile2027StatementRow('TK công ty', makeStandardRow41({
    date: '05/01/2027', credit: '1,200,000', partnerH: 'Khach 2027', txRef: 'FT_2027_UNC', an: false
  }), 4);
  assert.equal(uncoded27.isBooking2026, false);
  assert.equal(uncoded27.isAutoPtcCandidate, true);

  // #5 Mixed 10M = 6M (AO) + 4M (2027)
  const mixed = recApi.validateReconcile2027StatementRow('TK công ty', makeStandardRow41({
    date: '06/01/2027', credit: '10,000,000', partnerH: 'Khach Mix', txRef: 'FT_MIX_01', confirm: 'TIMESBK9901: 4,000,000', ao: '6,000,000'
  }), 5);
  assert.equal(mixed.isMixedBooking2026, true);
  assert.equal(mixed.booking2026AmountVnd, 6000000);
  assert.equal(mixed.allocatable2027Vnd, 4000000);

  // Dynamic header folding matches Vietnamese AN/AO
  const hdr = fin.resolveReconcile2027DynamicHeaders([
    ['STT', 'NGÀY', 'MÃ XÁC NHẬN', 'MỤC THU/CHI', 'GHI CHÚ', 'BOOKING 2026', 'TIỀN BOOKING 2026 (VND)']
  ], { tabName: 'TK công ty' });
  assert.equal(hdr.ok, true);
  assert.equal(hdr.columns.booking2026Col, 'F');
  assert.equal(hdr.columns.booking2026AmountCol, 'G');

  // GAS v6.11.92 syntax & AN/AO non-skip guard
  const gasCode = fs.readFileSync(path.join(REPO, 'scripts', 'gas_reconcile_2027_autosync.gs'), 'utf8');
  assert.match(gasCode, /TT_R27_SCRIPT_VERSION_\s*=\s*'v6\.11\.92'/);
  assert.match(gasCode, /TT_R27_MAX_COLS_\s*=\s*41/);
  const sandbox = {
    Logger: { log() {} },
    Utilities: { getUuid: () => 'u1' },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => '' }) },
    LockService: { getDocumentLock: () => ({}), getScriptLock: () => ({}) },
    CacheService: { getScriptCache: () => ({}) },
    SpreadsheetApp: {},
    ScriptApp: {},
    UrlFetchApp: {}
  };
  vm.createContext(sandbox);
  new vm.Script(gasCode).runInContext(sandbox);
  assert.equal(sandbox.ttR27IsTerminalGreenRow_('PT1001', 'Đã khớp', 1, 'FALSE', ''), true);
  assert.equal(sandbox.ttR27IsTerminalGreenRow_('PT1001', 'Đã khớp', 1, 'TRUE', ''), false);
  assert.equal(sandbox.ttR27IsTerminalGreenRow_('PT1001', 'Đã khớp', 1, 'FALSE', '6000000'), false);
});

test('KT37.05 Unified Reports: bank cashflow = 2026 + 2027 + other while P&L excludes 2026', async () => {
  const reports = await importEsm('functions', 'api', 'ops-reports.js');

  const res = reports.computeUnifiedSummaryReport({
    periodType: 'month',
    year: 2027,
    month: 1,
    orders: [
      { orderCode: 'TIMESBK2027A', dataEnv: 'live', status: 'confirmed', bookingDate: '2027-01-05', totalReceivable: 4000000, totalNet: 3000000, actualReceived: 4000000, actualPaid: 3000000, netMissingCount: 0, orderProfit: 1000000 }
    ],
    vouchers: [
      { voucherNo: 'PT2027A', dataEnv: 'live', voucherType: 'PT', status: 'approved', amount: 4000000, orderCode: 'TIMESBK2027A', statementDate: '2027-01-06', fundAccountGroup: 'COMPANY_BANK', bankTxId: 'TX_MIX' },
      { voucherNo: 'PC2027A', dataEnv: 'live', voucherType: 'PC', status: 'paid', amount: 3000000, actualPaidVnd: 3000000, orderCode: 'TIMESBK2027A', statementDate: '2027-01-07', fundAccountGroup: 'COMPANY_BANK', bankTxId: 'TX_OUT_27' }
    ],
    bankTransactions: [
      { txId: 'TX_PURE_IN', dataEnv: 'live', txDate: '2027-01-03', direction: 'IN', amount: 3000000, fundAccountGroup: 'COMPANY_BANK', isBooking2026: true, isPureBooking2026: true, booking2026AmountVnd: 3000000, allocatable2027Vnd: 0, booking2026Classification: 'PURE_2026' },
      { txId: 'TX_PURE_OUT', dataEnv: 'live', txDate: '2027-01-04', direction: 'OUT', amount: 2500000, fundAccountGroup: 'COMPANY_BANK', isBooking2026: true, isPureBooking2026: true, booking2026AmountVnd: 2500000, allocatable2027Vnd: 0, booking2026Classification: 'PURE_2026' },
      { txId: 'TX_MIX', dataEnv: 'live', txDate: '2027-01-06', direction: 'IN', amount: 10000000, fundAccountGroup: 'COMPANY_BANK', isBooking2026: true, isMixedBooking2026: true, booking2026AmountVnd: 6000000, allocatable2027Vnd: 4000000, booking2026Classification: 'MIXED_2026_2027' }
    ]
  });

  // Bank cashflow keeps full real bank money: IN = 3M (pure 2026) + 6M (mixed 2026) + 4M (2027) = 13M; OUT = 2.5M (pure 2026) + 3M (2027) = 5.5M
  assert.equal(res.cashflowByAccount.booking2026InVnd, 9000000);
  assert.equal(res.cashflowByAccount.booking2026OutVnd, 2500000);
  assert.equal(res.cashflowByAccount.booking2026NetVnd, 6500000);
  assert.equal(res.cashflowByAccount.total.inVnd, 13000000);
  assert.equal(res.cashflowByAccount.total.outVnd, 5500000);
  assert.equal(res.cashflowByAccount.business2027InVnd, 4000000);
  assert.equal(res.cashflowByAccount.business2027OutVnd, 3000000);
});

test('KT37.05 UI RBAC & AdminSheetSyncHubCard #3/#8 + KT37.04 global invariants', async () => {
  const ui = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
  const hub = await importEsm('src', 'views', 'AdminSheetSyncHubCard.js');
  const clientSrc = fs.readFileSync(path.join(REPO, 'src', 'utils', 'OpsClient.js'), 'utf8');

  assert.match(clientSrc, /listBooking2026\s*\(/);
  assert.match(clientSrc, /classifyBooking2026\s*\(/);

  // Strict RBAC visibility & editability
  assert.equal(ui.canActorViewBooking2026({ staffId: 'NV001', isSuperAdmin: true, role: 'founder' }), true);
  assert.equal(ui.canActorEditBooking2026({ staffId: 'NV001', isSuperAdmin: true, role: 'founder' }), false);
  assert.equal(ui.canActorViewBooking2026({ staffId: 'NV005', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant', accountingSubrole: 'accountant_general', isStrictAccountant: true, canMutateFinanceVouchers: true }), true);
  assert.equal(ui.canActorEditBooking2026({ staffId: 'NV005', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant', accountingSubrole: 'accountant_general', isStrictAccountant: true, canMutateFinanceVouchers: true }), true);
  assert.equal(ui.canActorEditBooking2026({ staffId: 'NV005', accountingSubrole: 'accountant_general', isStrictAccountant: true }), false);
  assert.equal(ui.canActorViewBooking2026({ staffId: 'NV007', accountingSubrole: 'accountant_payment' }), false);
  assert.equal(ui.canActorViewBooking2026({ staffId: 'NV006', accountingSubrole: 'accountant_tax' }), false);
  assert.equal(ui.canActorViewBooking2026({ staffId: 'NV021', role: 'sales' }), false);

  // Mixed local allocation preview (0 false red warning!)
  const localMixed = ui.parseMultiCodeAllocationLocal('TIMESBK9901: 4,000,000', 10000000, { booking2026AmountVnd: 6000000 });
  assert.equal(localMixed.ok, true);
  assert.equal(localMixed.surplusToPendingVnd, 0);
  assert.equal(localMixed.booking2026AmountVnd, 6000000);
  assert.equal(localMixed.allocatable2027Vnd, 4000000);
  assert.equal(localMixed.rowColor, 'green');

  // AdminSheetSyncHubCard item #3 & #8 updated cleanly
  const item3 = hub.SHEET_SYNC_REGISTRY_V6816.find((x) => x.no === 3);
  const item8 = hub.SHEET_SYNC_REGISTRY_V6816.find((x) => x.no === 8);
  assert.match(item3.scriptFile, /gas_phan_quyen_75_autosync\.gs/);
  assert.match(item8.scriptFile, /gas_reconcile_2027_autosync\.gs/);
  assert.equal(item8.key, 'ops_reconcile_2027');

  // KT37.04 global cross-check: core modules from Batches 1-3 remain intact
  assert.equal(fs.existsSync(path.join(REPO, 'functions', '_lib', 'opsAttendanceCore.js')), true);
  assert.equal(fs.existsSync(path.join(REPO, 'functions', 'api', 'ops-attendance.js')), true);
  assert.equal(fs.existsSync(path.join(REPO, 'functions', '_lib', 'opsPayrollCore.js')), true);
  assert.equal(fs.existsSync(path.join(REPO, 'functions', 'api', 'ops-payroll.js')), true);
  assert.equal(fs.existsSync(path.join(REPO, 'src', 'views', 'ops', 'OpsAttendanceView.js')), true);
  assert.equal(fs.existsSync(path.join(REPO, 'src', 'views', 'ops', 'OpsPayrollInsuranceView.js')), true);
  assert.equal(fs.existsSync(path.join(REPO, 'scripts', 'reconcile_2027_sheet_formulas_an_ao.md')), true);
  // P2-1 check: persona preview denied on UI to match backend 403
  assert.equal(ui.canActorViewBooking2026({ staffId: 'NV005', pilotPersonaActive: 'accountant_general' }), false);
});

test('KT37.05 P0-1 E2E: mixed PTC keeps GROSS amount (10M = 6M 2026 + 4M 2027) -> list=4M -> approve/convert 4M OK, 5M blocked 409', async () => {
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const vchApi = await importEsm('functions', 'api', 'ops-vouchers.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  edgeAuth.clearEdgeAuthCachesForTest();

  const plat = makeMockPlatform();
  const env = makeEnv();
  seedRoles(plat, { dataEnv: 'pilot', writebackLive: false });

  plat.setDoc('ops_bank_transactions/GD_MIX_P01', {
    txId: 'GD_MIX_P01',
    canonicalTxCode: 'GD_MIX_P01',
    dataEnv: 'pilot',
    direction: 'IN',
    accountGroup: 'COMPANY_ACCOUNT',
    fundAccountGroup: 'COMPANY_BANK',
    amount: 10000000,
    allocatedAmount: 0,
    remainingAmount: 10000000,
    txDate: '2027-01-08',
    txRef: 'FT_MIX_P01',
    status: 'unallocated',
    linkedVoucherNo: 'PTC0901',
    linkedVoucherNos: ['PTC0901']
  });
  plat.setDoc('ops_vouchers_cash/PTC0901', {
    voucherNo: 'PTC0901',
    voucherType: 'PTC',
    dataEnv: 'pilot',
    status: 'pending',
    bankTxId: 'GD_MIX_P01',
    linkedBankTxId: 'GD_MIX_P01',
    amount: 10000000,
    allocatedAmount: 0,
    remainingAmount: 10000000,
    signedAmount: 10000000,
    voucherDate: '2027-01-08',
    txDate: '2027-01-08',
    statementDate: '2027-01-08',
    accountGroup: 'COMPANY_ACCOUNT',
    fundAccountGroup: 'COMPANY_BANK'
  });
  plat.setDoc('ops_orders/TIMESBK2027P01', {
    orderCode: 'TIMESBK2027P01',
    dataEnv: 'pilot',
    status: 'confirmed',
    totalReceivable: 10000000,
    actualReceived: 0,
    remainingReceivable: 10000000,
    confirmedAccountMask: 0
  });

  // Step 1: Lan Anh marks mixed 6M Booking 2026 + 4M Booking 2027
  const clsRes = await recApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-reconcile', {
      method: 'POST',
      headers: makeAuthHeaders('dieuhanh.timestravel@gmail.com', 'accountant_general', 'u-nv005'),
      body: JSON.stringify({
        action: 'classify_booking_2026',
        txId: 'GD_MIX_P01',
        mode: 'MIXED_2026_2027',
        booking2026AmountVnd: 6000000,
        orderRef: 'OLD2026-088',
        note: '6tr don 2026 + 4tr don 2027',
        dataEnv: 'pilot',
        syncToSheet: false
      })
    }),
    env,
    fetcher: plat.fetcher
  });
  const clsJson = await clsRes.json();
  assert.equal(clsRes.status, 200, JSON.stringify(clsJson));
  const ptcAfter = plat.getDoc('ops_vouchers_cash/PTC0901');
  assert.equal(ptcAfter.amount, 10000000, 'Mixed PTC must keep GROSS bank amount 10M');
  assert.equal(ptcAfter.booking2026AmountVnd, 6000000);
  assert.equal(ptcAfter.allocatable2027Vnd, 4000000);
  assert.equal(ptcAfter.remainingAmount, 4000000);

  // Step 2: list vouchers shows 4,000,000 VND (NOT 0 VND!)
  const listRes = await vchApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
      method: 'POST',
      headers: makeAuthHeaders('dieuhanh.timestravel@gmail.com', 'accountant_general', 'u-nv005'),
      body: JSON.stringify({ action: 'list', voucherType: 'PTC', dataEnv: 'pilot' })
    }),
    env,
    fetcher: plat.fetcher
  });
  const listJson = await listRes.json();
  assert.equal(listRes.status, 200);
  assert.equal(listJson.summary.totalPendingReceiptAmount, 4000000);

  // Step 3: approve_pending_receipt for 5M MUST fail 409 BOOKING_2026_PORTION_LOCKED
  const overRes = await vchApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
      method: 'POST',
      headers: makeAuthHeaders('dieuhanh.timestravel@gmail.com', 'accountant_general', 'u-nv005'),
      body: JSON.stringify({ action: 'approve_pending_receipt', voucherNo: 'PTC0901', orderCode: 'TIMESBK2027P01', amount: 5000000, dataEnv: 'pilot' })
    }),
    env,
    fetcher: plat.fetcher
  });
  const overJson = await overRes.json();
  assert.equal(overRes.status, 409, JSON.stringify(overJson));
  assert.equal(overJson.error, 'BOOKING_2026_PORTION_LOCKED');

  // Step 4: approve_pending_receipt for 4M MUST succeed cleanly!
  const okRes = await vchApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
      method: 'POST',
      headers: makeAuthHeaders('dieuhanh.timestravel@gmail.com', 'accountant_general', 'u-nv005'),
      body: JSON.stringify({ action: 'approve_pending_receipt', voucherNo: 'PTC0901', orderCode: 'TIMESBK2027P01', amount: 4000000, dataEnv: 'pilot' })
    }),
    env,
    fetcher: plat.fetcher
  });
  const okJson = await okRes.json();
  assert.equal(okRes.status, 200, JSON.stringify(okJson));
  assert.equal(okJson.ok, true);
  assert.equal(plat.getDoc('ops_orders/TIMESBK2027P01').actualReceived, 4000000);
});
