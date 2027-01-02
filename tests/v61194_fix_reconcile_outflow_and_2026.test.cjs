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
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'kid_v61194', alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid: 'kid_v61194' };
})();

async function importEsm(...parts) {
  return import(pathToFileURL(path.join(REPO, ...parts)).href);
}

function makeMockPlatform() {
  const docs = new Map();
  const sheetsValueUpdates = [];
  const tabRows = {};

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
  const listCol = (col) => Array.from(docs.entries())
    .filter(([k]) => k.startsWith(`${col}/`) && !k.slice(col.length + 1).includes('/'))
    .map(([k, v]) => ({ id: k.slice(col.length + 1), data: v }));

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
        if (!p.includes('/')) {
          return makeRes(200, { documents: listCol(p).map((x) => toDocJson(`${p}/${x.id}`, x.data)) });
        }
        if (docs.has(p)) return makeRes(200, toDocJson(p, docs.get(p)));
        return makeRes(404, { error: { status: 'NOT_FOUND' } });
      }
      if (method === 'PATCH') {
        const cur = docs.get(p) || {};
        docs.set(p, { ...cur, ...fromDocJson(rawBody) });
        return makeRes(200, toDocJson(p, docs.get(p)));
      }
    }
    return makeRes(200, {});
  };

  return {
    docs,
    setDoc,
    getDoc,
    listCol,
    setSheetTab: (tab, rows) => { tabRows[tab] = rows; },
    sheetsValueUpdates,
    fetcher
  };
}

function makeEnv() {
  return {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    RECONCILE_2027_SHEET_ID: '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc',
    TT_BRIDGE_HMAC_SECRET: 'test_bridge_hmac_secret_v61194_0123456789'
  };
}

function mintJwt({ email = 'dieuhanh.timestravel@gmail.com', uid = 'u-nv005', name = 'Lan Anh' } = {}) {
  const b64u = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const header = b64u({ alg: 'RS256', typ: 'JWT', kid: SHARED_RSA.kid });
  const payload = b64u({
    iss: 'https://securetoken.google.com/timestravelctv',
    aud: 'timestravelctv',
    sub: uid,
    user_id: uid,
    email,
    email_verified: true,
    name,
    iat: nowSec - 10,
    exp: nowSec + 3600
  });
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), SHARED_RSA.pem).toString('base64url');
  return `${header}.${payload}.${sig}`;
}

function makeReq(url, jwt, bodyObj) {
  return new Request(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`
    },
    body: JSON.stringify(bodyObj)
  });
}

function seedCoreStaffAndConfig(plat, { dataEnv = 'live' } = {}) {
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: dataEnv,
    reconcile2027SheetId: '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc',
    booking2026SheetWritebackLive: true,
    pilotAccountantEmails: ['dieuhanh.timestravel@gmail.com'],
    financeLiveConfig: {
      voucherPrefixPt: 'PT',
      voucherPrefixPc: 'PC',
      booking2026SheetWritebackLive: true
    }
  });
  plat.setDoc('ops_staff_profiles/NV005', {
    staffId: 'NV005',
    uid: 'u-nv005',
    email: 'dieuhanh.timestravel@gmail.com',
    staffName: 'Lan Anh',
    role: 'accountant',
    staffRole: 'accountant',
    accountingSubrole: 'accountant_general',
    isStrictAccountant: true,
    isGeneralAccountant: true,
    isAccountant: true,
    canMutateFinanceVouchers: true,
    canReconcileBank: true,
    canApprovePaymentRequest: true,
    canCreateReceiptVoucher: true,
    canCreatePaymentVoucher: true,
    active: true,
    canLogin: true,
    employmentStatus: 'active',
    rbacLocked: true,
    rbacSource: 'phan_quyen_75col_a_bw'
  });
  plat.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', {
    email: 'dieuhanh.timestravel@gmail.com',
    staffId: 'NV005',
    role: 'accountant',
    accountingSubrole: 'accountant_general',
    isStrictAccountant: true,
    active: true
  });
  plat.setDoc('ops_staff_profiles/NV001', {
    staffId: 'NV001',
    uid: 'u-founder',
    email: 'founder@timestravel.vn',
    staffName: 'Linh Founder',
    role: 'founder',
    staffRole: 'founder',
    isFounderViewer: true,
    isSuperAdmin: true,
    canViewReconcile: true,
    canViewBooking2026: true,
    active: true,
    canLogin: true
  });
  plat.setDoc('portal_admins/founder@timestravel.vn', {
    email: 'founder@timestravel.vn',
    staffId: 'NV001',
    role: 'founder',
    isSuperAdmin: true,
    active: true
  });
  plat.setDoc('ops_staff_profiles/NV014', {
    staffId: 'NV014',
    uid: 'u-sales',
    email: 'sales12@timestravel.vn',
    staffName: 'Sales 12',
    role: 'sales',
    staffRole: 'sales',
    branchCode: 'HQ',
    active: true,
    canLogin: true
  });
  plat.setDoc('portal_admins/sales12@timestravel.vn', {
    email: 'sales12@timestravel.vn',
    staffId: 'NV014',
    role: 'sales',
    active: true
  });
}

function makeStandardSheetRow({
  date = '02/01/2027',
  debit = '',
  credit = '',
  partnerH = '',
  content = '',
  txRef = '',
  confirm = '',
  suggest = '',
  category = '',
  an = '',
  ao = ''
} = {}) {
  const arr = Array(41).fill('');
  arr[2] = date;      // C
  arr[3] = date;      // D
  arr[4] = debit;     // E (Chi)
  arr[5] = credit;    // F (Thu)
  arr[7] = partnerH;  // H (Đối tác / Thụ hưởng)
  arr[8] = content;   // I (Nội dung)
  arr[9] = txRef;     // J (Mã bút toán)
  arr[11] = confirm;  // L (Xác nhận)
  arr[12] = suggest;  // M (Gợi ý chỉ đọc)
  arr[13] = category; // N (Mục Thu/Chi)
  arr[39] = an;       // AN (Booking 2026 thuần)
  arr[40] = ao;       // AO (Tiền Booking 2026 hỗn hợp)
  return arr;
}

// Exact 10 real Live v6.11.93 rows on TK công ty:
//   6 OUT rows totaling 120,667,338đ (including AG 92,286,338đ)
//   4 IN rows totaling 24,890,000đ
const LIVE_10_ROWS_TK_CONG_TY = [
  // 6 OUT rows (col E): 92,286,338 + 11,840,000 + 8,500,000 + 4,220,000 + 3,800,000 + 21,000 = 120,667,338
  { date: '02/01/2027', debit: '92.286.338', credit: '', partnerH: 'CONG TY TNHH THE GIOI VE RE', content: 'MBCT Ag29 up', txRef: 'FT270102OUT01' },
  { date: '02/01/2027', debit: '11.840.000', credit: '', partnerH: 'CONG TY CP VINPEARL', content: 'TT phong khach doan', txRef: 'FT270102OUT02' },
  { date: '02/01/2027', debit: '8.500.000', credit: '', partnerH: 'FLC HOTELS RESORTS', content: 'Thanh toan coc phong', txRef: 'FT270102OUT03' },
  { date: '02/01/2027', debit: '4.220.000', credit: '', partnerH: 'SUN WORLD BA NA', content: 'Ve cap treo doan', txRef: 'FT270102OUT04' },
  { date: '02/01/2027', debit: '3.800.000', credit: '', partnerH: 'NHA XE HOANG LONG', content: 'Chi phi xe dua don', txRef: 'FT270102OUT05' },
  { date: '02/01/2027', debit: '21.000', credit: '', partnerH: 'MB BANK', content: 'Phi chuyen tien lien ngan hang', txRef: 'FT270102OUT06' },
  // 4 IN rows (col F): 10,500,000 + 6,890,000 + 4,500,000 + 3,000,000 = 24,890,000
  { date: '02/01/2027', debit: '', credit: '10.500.000', partnerH: 'NGUYEN MINH ANH', content: 'CK dat coc tour Da Nang', txRef: 'FT270102IN01' },
  { date: '02/01/2027', debit: '', credit: '6.890.000', partnerH: 'TRAN THI LAN', content: 'Chuyen khoan tien phong', txRef: 'FT270102IN02' },
  { date: '02/01/2027', debit: '', credit: '4.500.000', partnerH: 'LE QUANG HUY', content: 'Thanh toan combo Phu Quoc', txRef: 'FT270102IN03' },
  { date: '02/01/2027', debit: '', credit: '3.000.000', partnerH: 'PHAM THU HA', content: 'Coc ve may bay', txRef: 'FT270102IN04' }
];

function loadGasSandbox() {
  const gsPath = path.join(REPO, 'scripts', 'gas_reconcile_2027_autosync.gs');
  const code = fs.readFileSync(gsPath, 'utf8');
  const ctx = {
    Logger: { log: () => {} },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      getUuid: () => 'uuid-mock-1',
      computeDigest: () => [],
      computeHmacSha256Signature: () => [],
      newBlob: (s) => ({ getBytes: () => Buffer.from(String(s)) })
    }
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return ctx;
}

test('v6.11.94 [TC01] Real 10 rows TK công ty (6 OUT 120.667.338đ incl. AG 92.286.338đ + 4 IN 24.890.000đ): exact E/F & PL I/J mapping, 0 OUT->PTC, AG classified NAP_QUY_NCC', async () => {
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const bridgeApi = await importEsm('functions', 'api', 'ops-sheet-bridge.js');

  const sheetRows = LIVE_10_ROWS_TK_CONG_TY.map((r) => makeStandardSheetRow(r));
  const parsed = sheetRows.map((arr, i) => recApi.validateReconcile2027StatementRow('TK công ty', arr, i + 2));

  const outRows = parsed.filter((r) => r.direction === 'OUT');
  const inRows = parsed.filter((r) => r.direction === 'IN');
  assert.equal(outRows.length, 6, 'Must identify exactly 6 OUT rows from col E');
  assert.equal(inRows.length, 4, 'Must identify exactly 4 IN rows from col F');
  assert.equal(outRows.reduce((s, r) => s + r.amountVnd, 0), 120667338, 'Exact 6 OUT total = 120,667,338đ');
  assert.equal(inRows.reduce((s, r) => s + r.amountVnd, 0), 24890000, 'Exact 4 IN total = 24,890,000đ');

  // Verify AG row (92,286,338đ OUT) classified as AG supplier topup -> NAP_QUY_NCC
  const agRow = parsed[0];
  assert.equal(agRow.direction, 'OUT');
  assert.equal(agRow.amountVnd, 92286338);
  assert.equal(agRow.isAutoPtcCandidate, undefined);
  assert.equal(agRow.isSupplierFundTopup, true);
  assert.equal(agRow.supplierTopupCode, 'AG');
  assert.equal(agRow.suggestedCategory30Id, 'NAP_QUY_NCC');
  assert.equal(agRow.suggestedCategory30Label, 'Nạp quỹ NCC');

  // Verify TK PL col I (Chi) -> OUT and col J (Thu) -> IN
  const plOut = Array(41).fill('');
  plOut[3] = '02/01/2027'; plOut[5] = 'PLREF01'; plOut[8] = '92.286.338'; plOut[10] = 'MBCT Ag29 up'; plOut[14] = 'CONG TY TNHH THE GIOI VE RE';
  const plOutParsed = recApi.validateReconcile2027StatementRow('TK PL', plOut, 2);
  assert.equal(plOutParsed.direction, 'OUT');
  assert.equal(plOutParsed.amountVnd, 92286338);
  assert.equal(plOutParsed.supplierTopupCode, 'AG');

  const plIn = Array(41).fill('');
  plIn[3] = '02/01/2027'; plIn[5] = 'PLREF02'; plIn[9] = '5.500.000'; plIn[10] = 'Khach ck'; plIn[14] = 'NGUYEN A';
  const plInParsed = recApi.validateReconcile2027StatementRow('TK PL', plIn, 3);
  assert.equal(plInParsed.direction, 'IN');
  assert.equal(plInParsed.amountVnd, 5500000);
  assert.equal(plInParsed.isAutoPtcCandidate, true);

  // Verify sync_reconcile_2027_sheet creates ONLY 4 PTCs (from 4 IN rows) and ZERO PTCs from the 6 OUT rows!
  const plat = makeMockPlatform();
  const env = makeEnv();
  seedCoreStaffAndConfig(plat, { dataEnv: 'live' });
  plat.setSheetTab('TK công ty', sheetRows);

  const jwt = mintJwt({ email: 'dieuhanh.timestravel@gmail.com', uid: 'u-nv005' });
  const res = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'live',
      tabs: ['TK công ty']
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.issuedPtcCount, 4, 'ONLY the 4 IN rows become PTC (0 OUT rows!)');
  const allVouchers = plat.listCol('ops_vouchers_cash');
  assert.equal(allVouchers.length, 4, 'Total vouchers created must be exactly 4 PTCs');
  assert.ok(allVouchers.every((v) => v.data.voucherType === 'PTC' && v.data.amount <= 10500000));
  assert.equal(allVouchers.reduce((s, v) => s + v.data.amount, 0), 24890000, 'PTC total = 24,890,000đ (0 outflow leaked)');

  // Verify bridge row parser maps col E -> OUT & recognizes AG topup even if direction omitted or formatted with dots
  const bridgeAg = bridgeApi.parseReconcile2027V23BridgeRow({
    sheetTab: 'TK công ty',
    txDate: '02/01/2027',
    E: '92.286.338',
    F: '',
    H: 'CONG TY TNHH THE GIOI VE RE',
    description: 'MBCT Ag29 up',
    bankTxRef: 'FT270102OUT01'
  }, { dataEnv: 'live' });
  assert.equal(bridgeAg.ok, true);
  assert.equal(bridgeAg.direction, 'OUT');
  assert.equal(bridgeAg.amount, 92286338);
  assert.equal(bridgeAg.debitVnd, 92286338);
  assert.equal(bridgeAg.creditVnd, 0);
  assert.equal(bridgeAg.isSupplierFundTopup, true);
  assert.equal(bridgeAg.supplierTopupCode, 'AG');
  assert.equal(bridgeAg.category30Id, 'NAP_QUY_NCC');
  assert.equal(bridgeAg.category30Label, 'Nạp quỹ NCC');
});

test('v6.11.94 [TC02] Hard 409 OUTFLOW_NOT_ALLOWED_AS_RECEIPT on approve_pending_receipt, convert_pending_to_order, create, allocate & PTC list filtering', async () => {
  const vchApi = await importEsm('functions', 'api', 'ops-vouchers.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');

  const plat = makeMockPlatform();
  const env = makeEnv();
  seedCoreStaffAndConfig(plat, { dataEnv: 'live' });

  plat.setDoc('ops_orders/TIMESBK202701', {
    orderCode: 'TIMESBK202701',
    dataEnv: 'live',
    status: 'confirmed',
    totalReceivable: 150000000,
    actualReceived: 0,
    remainingReceivable: 150000000,
    totalPayable: 100000000,
    actualPaid: 0,
    branchCode: 'HQ'
  });

  // Outflow bank tx (AG 92,286,338đ)
  plat.setDoc('ops_bank_transactions/GD0001', {
    txId: 'GD0001',
    dataEnv: 'live',
    direction: 'OUT',
    debitVnd: 92286338,
    creditVnd: 0,
    amount: 92286338,
    allocatedAmount: 0,
    remainingAmount: 92286338,
    bankPayerName: 'CONG TY TNHH THE GIOI VE RE',
    description: 'MBCT Ag29 up',
    txDate: '2027-01-02',
    txRef: 'FT270102OUT01',
    fundAccountGroup: 'COMPANY_BANK',
    status: 'unallocated'
  });
  // Corrupted bank tx mistakenly labeled IN even though debit > 0 && credit === 0
  plat.setDoc('ops_bank_transactions/GD0002', {
    txId: 'GD0002',
    dataEnv: 'live',
    direction: 'IN',
    debitVnd: 11840000,
    creditVnd: 0,
    amount: 11840000,
    allocatedAmount: 0,
    remainingAmount: 11840000,
    description: 'TT phong khach doan',
    txDate: '2027-01-02',
    txRef: 'FT270102OUT02',
    fundAccountGroup: 'COMPANY_BANK',
    status: 'unallocated'
  });
  // Legit miscreated PTCs pointing to OUTFLOWs + 1 legit IN PTC
  plat.setDoc('ops_vouchers_cash/PTC0001', {
    voucherNo: 'PTC0001',
    voucherType: 'PTC',
    dataEnv: 'live',
    direction: 'OUT',
    amount: 92286338,
    remainingAmount: 92286338,
    linkedBankTxId: 'GD0001',
    status: 'pending',
    voucherDate: '2027-01-02'
  });
  plat.setDoc('ops_vouchers_cash/PTC0002', {
    voucherNo: 'PTC0002',
    voucherType: 'PTC',
    dataEnv: 'live',
    // Even if direction was missing on PTC, linkedBankTxId GD0001 is OUT!
    amount: 92286338,
    remainingAmount: 92286338,
    linkedBankTxId: 'GD0001',
    status: 'pending',
    voucherDate: '2027-01-02'
  });
  plat.setDoc('ops_vouchers_cash/PTC0003', {
    voucherNo: 'PTC0003',
    voucherType: 'PTC',
    dataEnv: 'live',
    direction: 'IN',
    amount: 10500000,
    remainingAmount: 10500000,
    status: 'pending',
    voucherDate: '2027-01-02'
  });

  const jwt = mintJwt({ email: 'dieuhanh.timestravel@gmail.com', uid: 'u-nv005' });

  // 1) handleListVouchers (PTC filter) must hide BOTH outflow-tainted PTCs and keep ONLY PTC0003
  const rList = await vchApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', jwt, {
      action: 'list',
      dataEnv: 'live',
      voucherType: 'PTC'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rList.status, 200);
  const jList = await rList.json();
  assert.deepEqual(jList.vouchers.map((v) => v.voucherNo), ['PTC0003']);
  assert.equal(jList.summary.pendingReceiptCount, 1);
  assert.equal(jList.summary.totalPendingReceiptAmount, 10500000);
  assert.equal(jList.summary.blockedOutflowPtcCount, 2);

  // 2) approve_pending_receipt on PTC0001 & PTC0002 -> 409 OUTFLOW_NOT_ALLOWED_AS_RECEIPT
  for (const ptcNo of ['PTC0001', 'PTC0002']) {
    const rApp = await vchApi.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', jwt, {
        action: 'approve_pending_receipt',
        dataEnv: 'live',
        voucherNo: ptcNo,
        orderCode: 'TIMESBK202701'
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(rApp.status, 409, `${ptcNo} approve must be blocked 409`);
    const jApp = await rApp.json();
    assert.equal(jApp.error, 'OUTFLOW_NOT_ALLOWED_AS_RECEIPT');
  }

  // 3) convert_pending_to_order on PTC0002 -> 409 OUTFLOW_NOT_ALLOWED_AS_RECEIPT
  const rConv = await vchApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', jwt, {
      action: 'convert_pending_to_order',
      dataEnv: 'live',
      ptcVoucherNo: 'PTC0002',
      allocations: [{ orderCode: 'TIMESBK202701', amount: 92286338 }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rConv.status, 409);
  assert.equal((await rConv.json()).error, 'OUTFLOW_NOT_ALLOWED_AS_RECEIPT');

  // 4) create PT/PTC linked to OUTFLOW bank tx -> 409 OUTFLOW_NOT_ALLOWED_AS_RECEIPT
  const rCreate = await vchApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-vouchers', jwt, {
      action: 'create',
      dataEnv: 'live',
      voucherType: 'PT',
      orderCode: 'TIMESBK202701',
      bankTxId: 'GD0001',
      amount: 92286338
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rCreate.status, 409);
  assert.equal((await rCreate.json()).error, 'OUTFLOW_NOT_ALLOWED_AS_RECEIPT');

  // 5) handleAllocate with OUTFLOW requested as receipt OR corrupted debit marked IN -> 409 OUTFLOW_NOT_ALLOWED_AS_RECEIPT
  const rAlloc1 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, {
      action: 'allocate',
      dataEnv: 'live',
      txId: 'GD0001',
      asReceipt: true,
      allocations: [{ orderCode: 'TIMESBK202701', amount: 92286338 }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rAlloc1.status, 409);
  assert.equal((await rAlloc1.json()).error, 'OUTFLOW_NOT_ALLOWED_AS_RECEIPT');

  const rAlloc2 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, {
      action: 'allocate',
      dataEnv: 'live',
      txId: 'GD0002',
      allocations: [{ orderCode: 'TIMESBK202701', amount: 11840000 }]
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rAlloc2.status, 409);
  assert.equal((await rAlloc2.json()).error, 'OUTFLOW_NOT_ALLOWED_AS_RECEIPT');

  // Order actualReceived MUST remain 0
  assert.equal(plat.getDoc('ops_orders/TIMESBK202701').actualReceived, 0);

  // 6) list_transactions enriches AG outflow and forces direction='OUT' on corrupted GD0002
  const rTxList = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, {
      action: 'list_transactions',
      dataEnv: 'live'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rTxList.status, 200);
  const jTxList = await rTxList.json();
  const gd1 = jTxList.transactions.find((t) => t.txId === 'GD0001');
  const gd2 = jTxList.transactions.find((t) => t.txId === 'GD0002');
  assert.equal(gd1.direction, 'OUT');
  assert.equal(gd1.supplierTopupCode, 'AG');
  assert.equal(gd1.category30Id, 'NAP_QUY_NCC');
  assert.equal(gd2.direction, 'OUT', 'Corrupted debit-only tx forced to OUT');
});

test('v6.11.94 [TC03] Frontend OpsReconcileView: Phiếu thu chờ strictly IN-only (4 rows, 0 OUT), Tiền thừa chờ ONLY when allocated > 0 && remaining > 0, Chi chờ đối soát in PC tab with AG NAP_QUY_NCC', async () => {
  const ui = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');

  const txs = LIVE_10_ROWS_TK_CONG_TY.map((r, i) => {
    const isOut = Boolean(r.debit);
    const amt = Number(String(isOut ? r.debit : r.credit).replace(/\./g, ''));
    return {
      txId: `GD${String(i + 1).padStart(4, '0')}`,
      gdCode: `GD${String(i + 1).padStart(4, '0')}`,
      direction: isOut ? 'OUT' : 'IN',
      debitVnd: isOut ? amt : 0,
      creditVnd: isOut ? 0 : amt,
      amount: amt,
      allocatedAmount: 0,
      remainingAmount: amt,
      bankPayerName: r.partnerH,
      description: r.content,
      txDate: '2027-01-02',
      txRef: r.txRef,
      fundAccountGroup: 'COMPANY_BANK',
      status: 'unallocated'
    };
  });

  // Add 1 true surplus IN transaction (allocatedAmount: 5_000_000, remainingAmount: 2_000_000)
  const surplusInTx = {
    txId: 'GD0011',
    gdCode: 'GD0011',
    direction: 'IN',
    debitVnd: 0,
    creditVnd: 7000000,
    amount: 7000000,
    allocatedAmount: 5000000,
    remainingAmount: 2000000,
    bankPayerName: 'KHACH THUA TIEN',
    description: 'Chuyen du 2tr sau khi gan don',
    txDate: '2027-01-02',
    txRef: 'FT270102IN05',
    fundAccountGroup: 'COMPANY_BANK',
    status: 'partial'
  };

  // Add 1 poisoned outflow PTC that MUST be excluded from Phiếu thu chờ
  const poisonedOutPtc = {
    voucherNo: 'PTC9999',
    voucherType: 'PTC',
    direction: 'OUT',
    amount: 92286338,
    remainingAmount: 92286338,
    linkedBankTxId: 'GD0001',
    status: 'pending'
  };

  const part = ui.partitionReconcilePendingFeedsUi({
    vouchers: [poisonedOutPtc],
    transactions: [...txs, surplusInTx],
    canSeeActualPaid: true
  });

  // 1) Phiếu thu chờ has ONLY the 5 IN rows (4 fresh + 1 partial surplus), ZERO OUT rows!
  assert.equal(part.ptcList.length, 0, 'Poisoned OUT PTC must be excluded');
  assert.equal(part.ptcFeedAll.length, 5, 'Only 5 IN rows in Phiếu thu chờ (0 OUT rows)');
  assert.ok(part.ptcFeedAll.every((e) => e.tx.direction === 'IN'));
  assert.equal(part.pendingOutflowTxs.length, 6, 'All 6 OUT rows routed to Chi chờ đối soát');
  assert.equal(part.pendingOutflowTxs.reduce((s, t) => s + t.remainingAmount, 0), 120667338);

  // 2) Verify "Tiền thừa chờ" badge rule: ONLY when allocatedAmount > 0 && remainingAmount > 0
  for (const freshIn of part.unallocInTxs.filter((t) => t.allocatedAmount === 0)) {
    assert.equal(ui.isTrueSurplusPendingUi(freshIn), false);
    const st = ui.resolvePendingInflowStatusUi(freshIn, { isPtcVoucher: false });
    assert.notEqual(st.label, 'Tiền thừa chờ', 'Fresh unallocated IN row MUST NOT be labeled Tiền thừa chờ');
    assert.equal(st.label, 'Chờ đối soát');
  }
  assert.equal(ui.isTrueSurplusPendingUi(surplusInTx), true);
  assert.equal(ui.resolvePendingInflowStatusUi(surplusInTx, { isPtcVoucher: false }).label, 'Tiền thừa chờ');

  // 3) Verify OUT rows in Chi chờ đối soát: AG -> Nạp quỹ NCC, others -> Chi khác, status = Chờ đối soát chi, NEVER Thu khác / Tiền thừa chờ
  const agUi = part.pendingOutflowTxs.find((t) => t.txId === 'GD0001');
  assert.equal(agUi.pendingOutflowMeta.categoryLabel, 'Nạp quỹ NCC');
  assert.equal(agUi.pendingOutflowMeta.supplierTopupCode, 'AG');
  assert.equal(agUi.pendingOutflowMeta.statusLabel, 'Chờ đối soát chi');
  for (const outTx of part.pendingOutflowTxs) {
    assert.notEqual(outTx.pendingOutflowMeta.categoryLabel, 'Thu khác');
    assert.notEqual(outTx.pendingOutflowMeta.statusLabel, 'Tiền thừa chờ');
    assert.equal(outTx.pendingOutflowMeta.statusLabel, 'Chờ đối soát chi');
  }
});

test('v6.11.94 [TC04] Booking 2026 2-way (AN:AO) same-ID Web <-> Sheet, RBAC Lan Anh only, history log, 0 statement tamper & 0 2027 PT/PC', async () => {
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const bridgeApi = await importEsm('functions', 'api', 'ops-sheet-bridge.js');

  const plat = makeMockPlatform();
  const env = makeEnv();
  seedCoreStaffAndConfig(plat, { dataEnv: 'live' });

  const origRow = makeStandardSheetRow({
    date: '02/01/2027',
    credit: '10.500.000',
    partnerH: 'NGUYEN MINH ANH',
    content: 'CK dat coc tour Da Nang 2026',
    txRef: 'FT270102B26'
  });
  plat.setSheetTab('TK công ty', [origRow]);

  const lanAnhJwt = mintJwt({ email: 'dieuhanh.timestravel@gmail.com', uid: 'u-nv005' });
  const founderJwt = mintJwt({ email: 'founder@timestravel.vn', uid: 'u-founder' });
  const salesJwt = mintJwt({ email: 'sales12@timestravel.vn', uid: 'u-sales' });

  // Step 1: Sync from Sheet -> creates GD0001 + PTC0001 + canonicalTxLockId
  const rSync = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', lanAnhJwt, {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'live',
      tabs: ['TK công ty']
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSync.status, 200);
  const txListBefore = plat.listCol('ops_bank_transactions');
  assert.equal(txListBefore.length, 1);
  const txId = txListBefore[0].id;
  const origDesc = txListBefore[0].data.description;
  const origAmt = txListBefore[0].data.amount;

  // Step 2: Founder & Sales BLOCKED 403 from classify_booking_2026
  for (const blockedJwt of [founderJwt, salesJwt]) {
    const rBlk = await recApi.onRequestPost({
      request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', blockedJwt, {
        action: 'classify_booking_2026',
        dataEnv: 'live',
        txId,
        mode: 'PURE_2026'
      }),
      env,
      fetcher: plat.fetcher
    });
    assert.equal(rBlk.status, 403);
    assert.equal((await rBlk.json()).error, 'BOOKING_2026_LAN_ANH_ONLY');
  }

  // Step 3: Lan Anh classifies as MIXED_2026_2027 (AO = 4,000,000) -> writes AN=false, AO=4000000 to Sheet, 0 statement tamper!
  const rMixed = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', lanAnhJwt, {
      action: 'classify_booking_2026',
      dataEnv: 'live',
      txId,
      mode: 'MIXED_2026_2027',
      booking2026AmountVnd: 4000000,
      orderRef: 'BK2026-88',
      note: 'Tach 4tr don 2026'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rMixed.status, 200);
  const jMixed = await rMixed.json();
  assert.equal(jMixed.transaction.booking2026Classification, 'MIXED_2026_2027');
  assert.equal(jMixed.transaction.booking2026AmountVnd, 4000000);
  assert.equal(jMixed.transaction.allocatable2027Vnd, 6500000);
  assert.equal(jMixed.transaction.description, origDesc, 'Original bank description must NEVER be modified');
  assert.equal(jMixed.transaction.amount, origAmt, 'Original bank amount must NEVER be modified');
  assert.equal(jMixed.sheetWriteback.pushed, true);
  assert.equal(jMixed.sheetWriteback.anVal, false);
  assert.equal(jMixed.sheetWriteback.aoVal, 4000000);

  // Step 4: Lan Anh classifies as PURE_2026 (AN = true) -> leaves 2027 queue, appears in list_booking_2026, 0 PT/PC created
  const rPure = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', lanAnhJwt, {
      action: 'classify_booking_2026',
      dataEnv: 'live',
      txId,
      mode: 'PURE_2026',
      orderRef: 'BK2026-88',
      note: '100% don 2026'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPure.status, 200);
  const jPure = await rPure.json();
  assert.equal(jPure.transaction.isPureBooking2026, true);
  assert.equal(jPure.transaction.remainingAmount, 0);
  assert.equal(jPure.sheetWriteback.anVal, true);
  assert.equal(jPure.sheetWriteback.aoVal, '');
  assert.equal(plat.listCol('ops_vouchers_cash').filter((v) => v.data.voucherType === 'PT' || v.data.voucherType === 'PC').length, 0);

  // Visible & searchable in list_booking_2026 (Founder read-only allowed), hidden from 2027 list_transactions
  const rB26List = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', founderJwt, {
      action: 'list_booking_2026',
      dataEnv: 'live',
      search: 'BK2026-88'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rB26List.status, 200);
  const jB26List = await rB26List.json();
  assert.equal(jB26List.items.length, 1);
  assert.equal(jB26List.items[0].txId, txId);
  assert.equal(jB26List.canEdit, false);

  const rTx2027 = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', lanAnhJwt, {
      action: 'list_transactions',
      dataEnv: 'live'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal((await rTx2027.json()).transactions.length, 0, 'PURE_2026 removed from 2027 pending queue');

  // Step 5: Bridge 2-way sync for same bankTxRef MUST reuse the exact SAME txId (no duplicate doc!)
  const bridgeBody = JSON.stringify({
    domain: 'reconcile_2027_v23',
    workbookId: env.RECONCILE_2027_SHEET_ID,
    dataEnv: 'live',
    forceUpsert: true,
    rows: [{
      sheetTab: 'TK công ty',
      sheetRowIndex: 2,
      txDate: '2027-01-02',
      direction: 'IN',
      credit: '10.500.000',
      bankTxRef: 'FT270102B26',
      bankPayerName: 'NGUYEN MINH ANH',
      description: 'CK dat coc tour Da Nang 2026',
      AN: 'TRUE',
      AO: ''
    }]
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const nonce = 'nonce_v61194_b26_same_id_01';
  const bodySha = crypto.createHash('sha256').update(bridgeBody).digest('hex');
  const sig = crypto.createHmac('sha256', env.TT_BRIDGE_HMAC_SECRET)
    .update(`${ts}\n${nonce}\nreconcile_2027_v23\n${env.RECONCILE_2027_SHEET_ID}\n${bodySha}`)
    .digest('hex');
  const rBridge = await bridgeApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/ops-sheet-bridge', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TT-Timestamp': ts,
        'X-TT-Nonce': nonce,
        'X-TT-Domain': 'reconcile_2027_v23',
        'X-TT-Workbook-Id': env.RECONCILE_2027_SHEET_ID,
        'X-TT-Signature': sig
      },
      body: bridgeBody
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBridge.status, 200);
  assert.equal(plat.listCol('ops_bank_transactions').length, 1, 'Same txId reused 2-way Web <-> Sheet (0 duplicate tx doc!)');
  assert.equal(plat.listCol('ops_bank_transactions')[0].id, txId);

  // Step 6: Unmark requires reason (Lan Anh only) + logs history
  const rUnmarkNoReason = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', lanAnhJwt, {
      action: 'classify_booking_2026',
      dataEnv: 'live',
      txId,
      mode: 'NONE_2027'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rUnmarkNoReason.status, 400);
  assert.equal((await rUnmarkNoReason.json()).error, 'BOOKING_2026_REASON_REQUIRED');

  const rUnmarkOk = await recApi.onRequestPost({
    request: makeReq('https://ctv.timestravel.vn/api/ops-reconcile', lanAnhJwt, {
      action: 'classify_booking_2026',
      dataEnv: 'live',
      txId,
      mode: 'NONE_2027',
      reason: 'Nham don 2027, tra ve hang cho'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rUnmarkOk.status, 200);
  const jUnmark = await rUnmarkOk.json();
  assert.equal(jUnmark.transaction.booking2026Classification, 'NONE_2027');
  assert.equal(jUnmark.transaction.remainingAmount, 10500000);
  assert.ok(jUnmark.transaction.booking2026History.length >= 3, 'Full audit history recorded');
  assert.equal(jUnmark.transaction.booking2026History.at(-1).reason, 'Nham don 2027, tra ve hang cho');
});

test('v6.11.94 [TC05] Money paste normalization (no blind x1000), broken suggested code TIMESTD42 0 guard, & QR Tingee dedup / mismatch blocks', async () => {
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const gas = loadGasSandbox();

  // 1) Money parsing on mapped money columns only (both Backend & GAS)
  assert.equal(recApi.parseSheetMoneyVnd('11.840.000'), 11840000);
  assert.equal(recApi.parseSheetMoneyVnd('21.000'), 21000);
  assert.equal(recApi.parseSheetMoneyVnd('11.840.000,00'), 11840000);
  assert.equal(recApi.parseSheetMoneyVnd('92,286,338'), 92286338);
  assert.equal(recApi.parseSheetMoneyVnd('21'), 21, 'MUST NOT blindly multiply 21 by 1000');
  assert.equal(recApi.parseSheetMoneyVnd('02/01/2027'), 0, 'Date string NEVER parsed as money');

  assert.equal(gas.ttR27ParseVnd_('11.840.000'), 11840000);
  assert.equal(gas.ttR27ParseVnd_('21.000'), 21000);
  assert.equal(gas.ttR27ParseVnd_('11.840.000,00'), 11840000);
  assert.equal(gas.ttR27ParseVnd_('21'), 21, 'GAS MUST NOT blindly multiply 21 by 1000');

  const rawStmtRow = makeStandardSheetRow({
    date: '02/01/2027 14:35:00',
    debit: '11.840.000',
    credit: '',
    partnerH: 'NCC TEST',
    content: 'TT 21.000 don 02/01/2027',
    txRef: 'FT270102.001'
  });
  const normBackend = recApi.normalizeMappedStatementMoneyRow('TK công ty', rawStmtRow);
  assert.equal(normBackend[4], 11840000);
  assert.equal(normBackend[2], '02/01/2027 14:35:00', 'Date/time preserved verbatim');
  assert.equal(normBackend[8], 'TT 21.000 don 02/01/2027', 'Description preserved verbatim');
  assert.equal(normBackend[9], 'FT270102.001', 'TxRef preserved verbatim');

  const normGas = gas.ttR27NormalizeMappedMoneyRow_('TK công ty', rawStmtRow, null);
  assert.equal(normGas[4], 11840000);
  assert.equal(normGas[2], '02/01/2027 14:35:00');
  assert.equal(normGas[8], 'TT 21.000 don 02/01/2027');
  assert.equal(normGas[9], 'FT270102.001');

  // 2) Broken suggested code guard ("TIMESTD42 0") in both Backend & GAS
  const brokenInspect = recApi.inspectSuggestedOrderCodes('MBVCB CK TIMESTD42 0 khach chuyen');
  assert.deepEqual(brokenInspect.codes, [], 'MUST NOT mis-merge TIMESTD42 0 into TIMESTD420 or emit truncated TIMESTD42');
  assert.deepEqual(brokenInspect.brokenFragments, ['TIMESTD42 0']);
  assert.deepEqual(Array.from(gas.ttR27ExtractSuggestedOrderCodes_('MBVCB CK TIMESTD42 0 khach chuyen')), []);

  // Valid codes still extracted cleanly (including when followed by date, formatted money, or 10-digit phone)
  assert.deepEqual(recApi.extractSuggestedOrderCodes('CK thanh toan TIMESTD420'), ['TIMESTD420']);
  assert.deepEqual(recApi.extractSuggestedOrderCodes('CK TIMESTD42 01/05/2027'), ['TIMESTD42']);
  assert.deepEqual(recApi.extractSuggestedOrderCodes('TIMESTD42: 5.000.000'), ['TIMESTD42']);
  assert.deepEqual(recApi.extractSuggestedOrderCodes('TIMESTD42 0901234567'), ['TIMESTD42']);
  assert.deepEqual(Array.from(gas.ttR27ExtractSuggestedOrderCodes_('CK TIMESTD420 va TIMESBK1001')), ['TIMESTD420', 'TIMESBK1001']);

  // 3) QR Tingee cross-reconcile match & mismatch guards
  const existingLock = {
    source: 'tingee_webhook',
    sourceGroup: 'COMPANY_BANK',
    voucherType: 'PT',
    voucherNo: 'PT1001',
    orderCode: 'TIMESBK9901',
    amountVnd: 5000000,
    statementVerified: false,
    sheetRowIndex: 0
  };
  const okQr = recApi.evaluateTingeeQrStatementReconcileMatch({
    row: { direction: 'IN', sourceGroup: 'COMPANY_BANK', amountVnd: 5000000, confirmedCodeCell: 'TIMESBK9901', rowIndex: 2 },
    existingLock
  });
  assert.equal(okQr.ok, true);
  assert.equal(okQr.rowColorState, 'green');
  assert.equal(okQr.qrReconcileStatusLabel, 'Đã đối soát QR');
  assert.equal(okQr.voucherNo, 'PT1001');
  assert.equal(okQr.createSecondPt, false);
  assert.equal(okQr.qrPointsDelta, 0);
  assert.equal(okQr.revenueDelta, 0);

  // Amount mismatch -> RED blocked!
  const amtMismatch = recApi.evaluateTingeeQrStatementReconcileMatch({
    row: { direction: 'IN', sourceGroup: 'COMPANY_BANK', amountVnd: 4500000, confirmedCodeCell: 'TIMESBK9901', rowIndex: 2 },
    existingLock
  });
  assert.equal(amtMismatch.ok, false);
  assert.equal(amtMismatch.errorCode, 'QR_TINGEE_AMOUNT_MISMATCH');
  assert.equal(amtMismatch.rowColorState, 'red');
  assert.equal(amtMismatch.queueForReview, true);

  // Order mismatch -> RED blocked!
  const ordMismatch = recApi.evaluateTingeeQrStatementReconcileMatch({
    row: { direction: 'IN', sourceGroup: 'COMPANY_BANK', amountVnd: 5000000, confirmedCodeCell: 'TIMESBK9999', rowIndex: 2 },
    existingLock
  });
  assert.equal(ordMismatch.ok, false);
  assert.equal(ordMismatch.errorCode, 'QR_TINGEE_ORDER_MISMATCH');
  assert.equal(ordMismatch.rowColorState, 'red');

  // Duplicate bankRef on another row -> RED blocked!
  const dupRef = recApi.evaluateTingeeQrStatementReconcileMatch({
    row: { direction: 'IN', sourceGroup: 'COMPANY_BANK', amountVnd: 5000000, confirmedCodeCell: 'TIMESBK9901', rowIndex: 9 },
    existingLock: { ...existingLock, statementVerified: true, sheetRowIndex: 2 }
  });
  assert.equal(dupRef.ok, false);
  assert.equal(dupRef.errorCode, 'DUPLICATE_TX_REF');
  assert.equal(dupRef.rowColorState, 'red');
});

test('v6.11.94 [TC06] Hygiene: 0 Unicode Emoji & 0 External CDN in all owned modified files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const cdnRe = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)/i;
  const files = [
    'src/views/ops/OpsReconcileView.js',
    'functions/api/ops-reconcile.js',
    'functions/api/ops-sheet-bridge.js',
    'functions/api/ops-vouchers.js',
    'scripts/gas_reconcile_2027_autosync.gs',
    'tests/v61194_fix_reconcile_outflow_and_2026.test.cjs'
  ];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(REPO, rel), 'utf8');
    assert.equal(emojiRe.test(text), false, `${rel} must contain 0 Unicode Emoji`);
    assert.equal(cdnRe.test(text), false, `${rel} must contain 0 external CDN links`);
  }
});
