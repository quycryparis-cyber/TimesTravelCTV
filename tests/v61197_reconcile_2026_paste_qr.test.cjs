'use strict';

/**
 * Times Travel CTV v6.11.97 — Worker Reconcile Verification Suite
 * Covers:
 *   - Mục 4: Strict separation of Thu chờ (4 GD = 24,890,000đ) vs Chi chờ (6 GD = 120,667,338đ),
 *            forbids combined 145,557,338đ / "Tiền chưa phân bổ", fixes "Chờ đối soát" count,
 *            verifies KPI click routing, table Trạng thái column width / scroll, and ops-vouchers finance_hub_summary.
 *   - Mục 5: Booking 2026 AN:AO 2-way sync (GAS forceIncludeRows on AN/AO edits even for terminal green rows,
 *            ops-sheet-bridge CONFLICT_PENDING_VERIFY ONLY on PENDING_SHEET_WRITEBACK, SYNCED accepts Sheet->Web,
 *            atomic PTC close on PURE_2026 & safe reopen on untick, 2027 PT/PC guard, MIXED AO untick).
 *   - Mục 6: TC1..TC5 — Paste money decimals (no 100x bug), datetime parsing (no todayIso fallback),
 *            multi-column TSV/CSV header support, GAS US-locale float <1000 warning & displayValue priority,
 *            rejecting MB/MBCT/MBVCB bank refs & newline/3-digit broken order fragments (TIMESTD42\n0, TIMESTD42 012),
 *            Tingee canonical lock blocking PTC & BOOKING_2026 (0 dual PT), multi-order QR_TINGEE_ORDER_MISMATCH,
 *            and MB VietQR shared canonical lock cross-reconciliation with ops-reconcile.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const REPO = resolveRepo('.');
const importEsm = (...parts) => import(repoFileUrl(...parts));

const SHARED_RSA = (() => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'kid_v61197', alg: 'RS256', use: 'sig' };
  return { pem, pubJwk, kid: 'kid_v61197' };
})();

function makeMockPlatform() {
  const docs = new Map();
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
      if (u.includes('/values:batchUpdate') || u.includes(':batchUpdate')) {
        return makeRes(200, { totalUpdatedCells: rawBody?.data?.length || 0, replies: [] });
      }
      return makeRes(200, { sheets: [] });
    }
    if (u.includes(':beginTransaction')) return makeRes(200, { transaction: 'mock-tx-1' });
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
    fetcher
  };
}

function makeEnv() {
  return {
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    RECONCILE_2027_SHEET_ID: '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc',
    TT_BRIDGE_HMAC_SECRET: 'test_bridge_hmac_secret_v61197_0123456789',
    TINGEE_CLIENT_ID_LIVE: 'tingee_live_client_v61197',
    TINGEE_SECRET_LIVE: 'tingee_secret_v61197_0123456789',
    MB_PAYGATE_WEBHOOK_SECRET: 'mb_secret_v61197_0123456789'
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

function makeAuthReq(url, jwt, bodyObj) {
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

function makeBridgeReq(env, payloadObj, nonce) {
  const rawBody = JSON.stringify(payloadObj);
  const ts = String(Math.floor(Date.now() / 1000));
  const bodySha = crypto.createHash('sha256').update(rawBody).digest('hex');
  const sig = crypto.createHmac('sha256', env.TT_BRIDGE_HMAC_SECRET)
    .update(`${ts}\n${nonce}\nreconcile_2027_v23\n${env.RECONCILE_2027_SHEET_ID}\n${bodySha}`)
    .digest('hex');
  return new Request('https://ctv.timestravel.vn/api/ops-sheet-bridge', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-TT-Timestamp': ts,
      'X-TT-Nonce': nonce,
      'X-TT-Domain': 'reconcile_2027_v23',
      'X-TT-Workbook-Id': env.RECONCILE_2027_SHEET_ID,
      'X-TT-Signature': sig
    },
    body: rawBody
  });
}

function seedCore(plat, { dataEnv = 'live' } = {}) {
  plat.setDoc('ops_system_config/default', {
    activeDataEnv: dataEnv,
    reconcile2027SheetId: '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc',
    booking2026SheetWritebackLive: true,
    tingeeAutoReceiptLiveEnabled: true,
    mbAutoReceiptLiveEnabled: true,
    pilotAccountantEmails: ['dieuhanh.timestravel@gmail.com'],
    financeLiveConfig: {
      voucherPrefixPt: 'PT',
      voucherPrefixPc: 'PC',
      booking2026SheetWritebackLive: true,
      tingeeAutoReceiptLiveEnabled: true,
      mbAutoReceiptLiveEnabled: true,
      companyBankAccounts: ['0123456789']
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
}

// 10 real Live rows: 6 OUT = 120,667,338đ + 4 IN = 24,890,000đ (sum 145,557,338đ MUST NEVER appear!)
const SAMPLE_10_TXS = [
  { txId: 'GD0001', gdCode: 'GD0001', direction: 'OUT', debitVnd: 92286338, creditVnd: 0, amount: 92286338, allocatedAmount: 0, remainingAmount: 92286338, bankPayerName: 'CONG TY TNHH THE GIOI VE RE', description: 'MBCT Ag29 up', txDate: '2027-01-02', txRef: 'FT270102OUT01', fundAccountGroup: 'COMPANY_BANK', status: 'unallocated', dataEnv: 'live' },
  { txId: 'GD0002', gdCode: 'GD0002', direction: 'OUT', debitVnd: 11840000, creditVnd: 0, amount: 11840000, allocatedAmount: 0, remainingAmount: 11840000, bankPayerName: 'CONG TY CP VINPEARL', description: 'TT phong khach doan', txDate: '2027-01-02', txRef: 'FT270102OUT02', fundAccountGroup: 'COMPANY_BANK', status: 'unallocated', dataEnv: 'live' },
  { txId: 'GD0003', gdCode: 'GD0003', direction: 'OUT', debitVnd: 8500000, creditVnd: 0, amount: 8500000, allocatedAmount: 0, remainingAmount: 8500000, bankPayerName: 'FLC HOTELS', description: 'Coc phong', txDate: '2027-01-02', txRef: 'FT270102OUT03', fundAccountGroup: 'COMPANY_BANK', status: 'unallocated', dataEnv: 'live' },
  { txId: 'GD0004', gdCode: 'GD0004', direction: 'OUT', debitVnd: 4220000, creditVnd: 0, amount: 4220000, allocatedAmount: 0, remainingAmount: 4220000, bankPayerName: 'SUN WORLD', description: 'Ve cap treo', txDate: '2027-01-02', txRef: 'FT270102OUT04', fundAccountGroup: 'COMPANY_BANK', status: 'unallocated', dataEnv: 'live' },
  { txId: 'GD0005', gdCode: 'GD0005', direction: 'OUT', debitVnd: 3800000, creditVnd: 0, amount: 3800000, allocatedAmount: 0, remainingAmount: 3800000, bankPayerName: 'NHA XE HOANG LONG', description: 'Xe dua don', txDate: '2027-01-02', txRef: 'FT270102OUT05', fundAccountGroup: 'COMPANY_BANK', status: 'unallocated', dataEnv: 'live' },
  { txId: 'GD0006', gdCode: 'GD0006', direction: 'OUT', debitVnd: 21000, creditVnd: 0, amount: 21000, allocatedAmount: 0, remainingAmount: 21000, bankPayerName: 'MB BANK', description: 'Phi chuyen tien', txDate: '2027-01-02', txRef: 'FT270102OUT06', fundAccountGroup: 'COMPANY_BANK', status: 'unallocated', dataEnv: 'live' },
  { txId: 'GD0007', gdCode: 'GD0007', direction: 'IN', debitVnd: 0, creditVnd: 10500000, amount: 10500000, allocatedAmount: 0, remainingAmount: 10500000, bankPayerName: 'NGUYEN MINH ANH', description: 'CK dat coc tour', txDate: '2027-01-02', txRef: 'FT270102IN01', fundAccountGroup: 'COMPANY_BANK', status: 'unallocated', dataEnv: 'live' },
  { txId: 'GD0008', gdCode: 'GD0008', direction: 'IN', debitVnd: 0, creditVnd: 6890000, amount: 6890000, allocatedAmount: 0, remainingAmount: 6890000, bankPayerName: 'TRAN THI LAN', description: 'CK tien phong', txDate: '2027-01-02', txRef: 'FT270102IN02', fundAccountGroup: 'COMPANY_BANK', status: 'unallocated', dataEnv: 'live' },
  { txId: 'GD0009', gdCode: 'GD0009', direction: 'IN', debitVnd: 0, creditVnd: 4500000, amount: 4500000, allocatedAmount: 0, remainingAmount: 4500000, bankPayerName: 'LE QUANG HUY', description: 'CK combo PQ', txDate: '2027-01-02', txRef: 'FT270102IN03', fundAccountGroup: 'COMPANY_BANK', status: 'unallocated', dataEnv: 'live' },
  { txId: 'GD0010', gdCode: 'GD0010', direction: 'IN', debitVnd: 0, creditVnd: 3000000, amount: 3000000, allocatedAmount: 0, remainingAmount: 3000000, bankPayerName: 'PHAM THU HA', description: 'Coc VMB', txDate: '2027-01-02', txRef: 'FT270102IN04', fundAccountGroup: 'COMPANY_BANK', status: 'unallocated', dataEnv: 'live' }
];

test('v6.11.97 [Mục 4] OpsReconcileView separates Thu chờ (4 GD 24.890.000đ) vs Chi chờ (6 GD 120.667.338đ), forbids 145.557.338đ, fixes Chờ đối soát & finance_hub_summary', async () => {
  const ui = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
  const vchApi = await importEsm('functions', 'api', 'ops-vouchers.js');

  // 1) Pure partition check: 4 IN = 24,890,000 + 6 OUT = 120,667,338 (no double count when PTC covers GD0007)
  const part1 = ui.partitionReconcilePendingFeedsUi({
    vouchers: [],
    transactions: SAMPLE_10_TXS,
    canSeeActualPaid: true
  });
  assert.equal(part1.pendingInGdCount, 4);
  assert.equal(part1.pendingInPtcCount, 0);
  assert.equal(part1.pendingInAmt, 24890000);
  assert.equal(part1.pendingOutCount, 6);
  assert.equal(part1.pendingOutAmt, 120667338);

  // With 1 PTC covering GD0007 -> still 24,890,000đ total (3 unalloc GD + 1 PTC, ZERO double count!)
  const part2 = ui.partitionReconcilePendingFeedsUi({
    vouchers: [{
      voucherNo: 'PTC0007',
      voucherType: 'PTC',
      direction: 'IN',
      amount: 10500000,
      remainingAmount: 10500000,
      linkedBankTxId: 'GD0007',
      status: 'pending'
    }],
    transactions: SAMPLE_10_TXS,
    canSeeActualPaid: true
  });
  assert.equal(part2.pendingInGdCount, 3);
  assert.equal(part2.pendingInPtcCount, 1);
  assert.equal(part2.pendingInAmt, 24890000);
  assert.equal(part2.pendingOutCount, 6);
  assert.equal(part2.pendingOutAmt, 120667338);

  // 2) Full DOM render check via Happy-DOM
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const host = win.document.createElement('div');
  host.id = 'tt-ops-root';
  win.document.body.appendChild(host);

  const cleanup = await ui.renderOpsReconcileView(host, {
    doc: win.document,
    actor: {
      email: 'dieuhanh.timestravel@gmail.com',
      name: 'Lan Anh',
      staffId: 'NV005',
      staffRole: 'accountant_general',
      isStrictAccountant: true,
      isGeneralAccountant: true,
      canMutateFinanceVouchers: true,
      canSeeActualPaid: true
    },
    bootstrap: { config: { activeDataEnv: 'live', reconcile2027SheetId: '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc' } },
    client: {
      listVouchers: async () => ({ vouchers: [] }),
      listBankTransactions: async () => ({ transactions: SAMPLE_10_TXS }),
      listOrders: async () => ({ orders: [] }),
      listFundLedgers: async () => ({ ledgers: [] }),
      listReconcileReviewQueue: async () => ({ items: [] }),
      getQrStaffPointsSummary: async () => ({ rows: [], totals: { qrPointsTotal: 0 } })
    }
  }, { mode: 'thuchi', tab: 'PTC' });
  await new Promise((r) => setTimeout(r, 30));

  const fullText = host.textContent;
  assert.equal(fullText.includes('145,557,338'), false, 'FORBIDDEN: combined IN+OUT 145,557,338 MUST NEVER appear');
  assert.equal(fullText.includes('145.557.338'), false, 'FORBIDDEN: combined IN+OUT 145.557.338 MUST NEVER appear');
  assert.equal(fullText.includes('Tiền chưa phân bổ'), false, 'FORBIDDEN: legacy merged label Tiền chưa phân bổ removed');

  const kpiChodoisoat = host.querySelector('[data-kpi-card="pending-ptc"]');
  assert.ok(kpiChodoisoat);
  assert.equal(kpiChodoisoat.textContent.includes('0 phiếu'), false, 'Chờ đối soát MUST NOT falsely display 0 phiếu when 10 GDs are pending');
  assert.ok(kpiChodoisoat.textContent.includes('10 GD'));

  const kpiIn = host.querySelector('[data-kpi-role="pending-in"]');
  assert.ok(kpiIn, 'Thu chờ KPI cell must exist');
  assert.equal(kpiIn.getAttribute('data-kpi-amount'), '24890000');
  assert.ok(kpiIn.textContent.includes('Thu chờ'));
  assert.ok(kpiIn.textContent.includes('24,890,000đ'));
  assert.ok(kpiIn.textContent.includes('4 GD · 0 phiếu PTC'));

  const kpiOut = host.querySelector('[data-kpi-role="pending-out"]');
  assert.ok(kpiOut, 'Chi chờ KPI cell must exist');
  assert.equal(kpiOut.getAttribute('data-kpi-amount'), '120667338');
  assert.ok(kpiOut.textContent.includes('Chi chờ'));
  assert.ok(kpiOut.textContent.includes('120,667,338đ'));
  assert.ok(kpiOut.textContent.includes('6 GD'));

  // Clicking Chi chờ switches to PC tab filtered to PENDING_OUTFLOW and renders wrapped scrollable table
  kpiOut.click();
  const outSec = host.querySelector('[data-pending-outflow-section="true"]');
  assert.ok(outSec, 'Clicking Chi chờ must show Chi chờ đối soát on PC tab');
  assert.equal(outSec.getAttribute('data-pending-outflow-count'), '6');
  assert.equal(outSec.getAttribute('data-pending-outflow-total'), '120667338');
  const outTableCard = outSec.querySelector('.ops-vch-table-card');
  assert.ok(outTableCard && outTableCard.style.overflowX === 'auto', 'Chi chờ table must sit inside scrollable ops-vch-table-card');
  const statusTh = Array.from(outSec.querySelectorAll('thead th')).find((th) => th.textContent.trim() === 'Trạng thái');
  assert.ok(statusTh && statusTh.style.whiteSpace === 'nowrap', 'Trạng thái column must not wrap/clip');

  // Clicking Thu chờ switches back to PTC tab
  kpiIn.click();
  assert.ok(host.querySelector('[data-vch-desktop-table="PTC"]'));
  if (typeof cleanup === 'function') cleanup();

  // 3) Backend finance_hub_summary separates IN GD / IN PTC / OUT GD and excludes isPureBooking2026
  const plat = makeMockPlatform();
  const env = makeEnv();
  seedCore(plat, { dataEnv: 'live' });
  for (const t of SAMPLE_10_TXS) {
    plat.setDoc(`ops_bank_transactions/${t.txId}`, t);
  }
  // Add a pure Booking 2026 tx + pure Booking 2026 PTC that MUST be excluded from all pending counts/amounts!
  plat.setDoc('ops_bank_transactions/GD_B26', {
    txId: 'GD_B26',
    dataEnv: 'live',
    direction: 'IN',
    amount: 50000000,
    allocatedAmount: 0,
    remainingAmount: 0,
    isPureBooking2026: true,
    booking2026Classification: 'PURE_2026',
    status: 'classified_booking_2026'
  });
  plat.setDoc('ops_vouchers_cash/PTC_B26', {
    voucherNo: 'PTC_B26',
    voucherType: 'PTC',
    dataEnv: 'live',
    direction: 'IN',
    amount: 50000000,
    remainingAmount: 0,
    isPureBooking2026: true,
    booking2026Classification: 'PURE_2026',
    status: 'classified_booking_2026'
  });
  // Add 1 active PTC covering GD0007 -> IN GD becomes 3 (14,390,000đ) + IN PTC becomes 1 (10,500,000đ) = 24,890,000đ
  plat.setDoc('ops_vouchers_cash/PTC0007', {
    voucherNo: 'PTC0007',
    voucherType: 'PTC',
    dataEnv: 'live',
    direction: 'IN',
    amount: 10500000,
    remainingAmount: 10500000,
    linkedBankTxId: 'GD0007',
    status: 'pending'
  });

  const jwt = mintJwt();
  const rHub = await vchApi.onRequestPost({
    request: makeAuthReq('https://ctv.timestravel.vn/api/ops-vouchers', jwt, {
      action: 'finance_hub_summary',
      dataEnv: 'live',
      ym: '2027-01'
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rHub.status, 200);
  const jHub = await rHub.json();
  assert.equal(jHub.pendingInPtcCount, 1);
  assert.equal(jHub.pendingInPtcAmount, 10500000);
  assert.equal(jHub.pendingInGdCount, 3);
  assert.equal(jHub.pendingInGdAmount, 14390000);
  assert.equal(jHub.pendingInPtcAmount + jHub.pendingInGdAmount, 24890000);
  assert.equal(jHub.pendingOutGdCount, 6);
  assert.equal(jHub.pendingOutGdAmount, 120667338);
  assert.equal(jHub.summary.pendingInGdAmount, 14390000);
  assert.equal(jHub.summary.pendingOutGdAmount, 120667338);
  assert.equal(jHub.pendingPtcCount, 1);
});

test('v6.11.97 [Mục 5] Booking 2026 AN:AO 2-way: GAS forceIncludeRows on AN/AO edit, Bridge SYNCED update + PTC close/reopen, PENDING conflict, 2027 PT guard & MIXED AO untick', async () => {
  const bridgeApi = await importEsm('functions', 'api', 'ops-sheet-bridge.js');
  const finSchema = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  // 1) GAS onReconcile2027Edit touching col AO (41) on a terminal green row (PT1001, Đã khớp, AO cleared "")
  // MUST pass forceIncludeRows and push the row (NOT skipped by ttR27IsTerminalGreenRow_!)
  const gasCode = fs.readFileSync(path.join(REPO, 'scripts', 'gas_reconcile_2027_autosync.gs'), 'utf8');
  const pushedPayloads = [];
  const greenMixedRow = Array(41).fill('');
  greenMixedRow[2] = '05/01/2027';
  greenMixedRow[5] = '10.000.000';
  greenMixedRow[7] = 'KHACH MIX';
  greenMixedRow[8] = 'CK hon hop 2026 2027';
  greenMixedRow[9] = 'FT270105MIX01';
  greenMixedRow[20] = 'PT1001';
  greenMixedRow[21] = 'Đã khớp';
  greenMixedRow[39] = 'FALSE';
  greenMixedRow[40] = ''; // AO cleared / unticked!

  const mockSheet = {
    getName: () => 'TK công ty',
    getLastRow: () => 2,
    getLastColumn: () => 41,
    getRange: (r, c, numR) => ({
      getDisplayValues: () => (r === 1 ? [Array(41).fill('')] : [greenMixedRow])
    })
  };
  const propsStore = {
    TT_BRIDGE_HMAC_SECRET: 'test_bridge_hmac_secret_v61197_0123456789',
    TT_R27_DATA_ENV: 'live'
  };
  const gasSandbox = {
    Logger: { log: () => {} },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      getUuid: () => 'nonce-gas-1',
      computeDigest: (_alg, str) => Array.from(crypto.createHash('sha256').update(String(str)).digest()),
      computeHmacSha256Signature: (str, sec) => Array.from(crypto.createHmac('sha256', String(sec)).update(String(str)).digest()),
      newBlob: (s) => ({ getBytes: () => Buffer.from(String(s)) })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => propsStore[k] || '',
        setProperty: (k, v) => { propsStore[k] = String(v); },
        deleteProperty: (k) => { delete propsStore[k]; }
      })
    },
    CacheService: {
      getScriptCache: () => {
        const m = new Map();
        return { get: (k) => m.get(k) || null, put: (k, v) => m.set(k, v), remove: (k) => m.delete(k) };
      }
    },
    LockService: {
      getDocumentLock: () => ({ tryLock: () => true, releaseLock: () => {} }),
      getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} })
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getId: () => '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc',
        getSheetByName: (n) => (n === 'TK công ty' ? mockSheet : null)
      }),
      getActiveSheet: () => mockSheet
    },
    ScriptApp: { getProjectTriggers: () => [] },
    UrlFetchApp: {
      fetch: (_url, opts) => {
        pushedPayloads.push(JSON.parse(opts.payload));
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ ok: true }) };
      }
    }
  };
  vm.createContext(gasSandbox);
  vm.runInContext(gasCode, gasSandbox);

  // Without forceInclude, terminal green row with blank AN/AO is skipped
  assert.equal(gasSandbox.ttR27IsTerminalGreenRow_('PT1001', 'Đã khớp', 1, 'FALSE', '', false), true);
  assert.equal(gasSandbox.ttR27IsTerminalGreenRow_('PT1001', 'Đã khớp', 1, 'FALSE', '', true), false);

  // Triggering onReconcile2027Edit on col AO (41), row 2 MUST push the row to Bridge!
  const editRes = gasSandbox.onReconcile2027Edit({
    range: {
      getSheet: () => mockSheet,
      getColumn: () => 41,
      getLastColumn: () => 41,
      getRow: () => 2,
      getLastRow: () => 2
    }
  });
  assert.equal(editRes.status, 200);
  assert.equal(pushedPayloads.length, 1, 'AN/AO edit on green row MUST push to bridge');
  assert.equal(pushedPayloads[0].rows.length, 1);
  assert.equal(pushedPayloads[0].rows[0].bankTxRef, 'FT270105MIX01');
  assert.equal(pushedPayloads[0].rows[0].booking2026EditedFromSheet, true);

  // 2) Bridge: SYNCED Web tx with open PTC -> Sheet marks AN=TRUE -> accepts update & closes PTC doc!
  const plat = makeMockPlatform();
  const env = makeEnv();
  seedCore(plat, { dataEnv: 'live' });
  const lockIdPtc = finSchema.buildCanonicalTxLockId('COMPANY_BANK', 'FT270105PTC01', 'live');
  plat.setDoc(`ops_reconcile_locks/${lockIdPtc}`, {
    lockId: lockIdPtc,
    canonicalTxLockId: lockIdPtc,
    txId: 'GD_B26_SYNC',
    voucherNo: 'PTC0501',
    voucherType: 'PTC',
    dataEnv: 'live'
  });
  plat.setDoc('ops_bank_transactions/GD_B26_SYNC', {
    txId: 'GD_B26_SYNC',
    canonicalTxCode: 'GD_B26_SYNC',
    canonicalTxLockId: lockIdPtc,
    dataEnv: 'live',
    direction: 'IN',
    amount: 5000000,
    allocatedAmount: 0,
    remainingAmount: 5000000,
    txDate: '2027-01-05',
    txRef: 'FT270105PTC01',
    linkedPtcVoucherNo: 'PTC0501',
    linkedVoucherNo: 'PTC0501',
    linkedVoucherNos: ['PTC0501'],
    booking2026Classification: 'NONE_2027',
    booking2026Version: 1,
    booking2026SyncState: 'SYNCED',
    status: 'pending_ptc'
  });
  plat.setDoc('ops_vouchers_cash/PTC0501', {
    voucherNo: 'PTC0501',
    voucherType: 'PTC',
    dataEnv: 'live',
    direction: 'IN',
    amount: 5000000,
    allocatedAmount: 0,
    remainingAmount: 5000000,
    linkedBankTxId: 'GD_B26_SYNC',
    status: 'pending'
  });

  // Step 2a: Sheet ticks AN=TRUE -> accepted (NOT conflict!), PTC0501 closed as classified_booking_2026!
  const rPure = await bridgeApi.onRequestPost({
    request: makeBridgeReq(env, {
      domain: 'reconcile_2027_v23',
      workbookId: env.RECONCILE_2027_SHEET_ID,
      dataEnv: 'live',
      forceUpsert: true,
      rows: [{
        sheetTab: 'TK công ty',
        sheetRowIndex: 2,
        txDate: '2027-01-05',
        direction: 'IN',
        credit: '5.000.000',
        bankTxRef: 'FT270105PTC01',
        description: 'CK booking 2026',
        AN: 'TRUE',
        AO: '',
        booking2026EditedFromSheet: true
      }]
    }, 'nonce_b26_pure_01'),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPure.status, 200);
  const jPure = await rPure.json();
  assert.equal(jPure.booking2026ConflictCount, 0, 'SYNCED state must accept Sheet->Web update without conflict');
  assert.equal(jPure.booking2026UpdatedPtcCount, 1);
  assert.equal(plat.getDoc('ops_bank_transactions/GD_B26_SYNC').status, 'classified_booking_2026');
  assert.equal(plat.getDoc('ops_bank_transactions/GD_B26_SYNC').booking2026SyncState, 'SYNCED');
  const ptcClosed = plat.getDoc('ops_vouchers_cash/PTC0501');
  assert.equal(ptcClosed.status, 'classified_booking_2026', 'Linked PTC MUST be closed when Sheet classifies PURE_2026');
  assert.equal(ptcClosed.remainingAmount, 0);
  assert.equal(ptcClosed.isPureBooking2026, true);
  assert.equal(ptcClosed.bookingYear, 2026);
  // Zero 2027 PT/PC created
  assert.equal(plat.listCol('ops_vouchers_cash').filter((v) => v.data.voucherType === 'PT' || v.data.voucherType === 'PC').length, 0);

  // Step 2b: Sheet unticks AN=FALSE -> safely reopens GD_B26_SYNC and PTC0501 back to pending!
  const rUntick = await bridgeApi.onRequestPost({
    request: makeBridgeReq(env, {
      domain: 'reconcile_2027_v23',
      workbookId: env.RECONCILE_2027_SHEET_ID,
      dataEnv: 'live',
      forceUpsert: true,
      rows: [{
        sheetTab: 'TK công ty',
        sheetRowIndex: 2,
        txDate: '2027-01-05',
        direction: 'IN',
        credit: '5.000.000',
        bankTxRef: 'FT270105PTC01',
        description: 'CK booking 2026',
        AN: 'FALSE',
        AO: '',
        booking2026EditedFromSheet: true
      }]
    }, 'nonce_b26_untick_02'),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rUntick.status, 200);
  const ptcReopened = plat.getDoc('ops_vouchers_cash/PTC0501');
  assert.equal(ptcReopened.status, 'pending', 'Untick AN=FALSE must safely reopen linked PTC');
  assert.equal(ptcReopened.remainingAmount, 5000000);
  assert.equal(ptcReopened.isPureBooking2026, false);
  assert.equal(plat.getDoc('ops_bank_transactions/GD_B26_SYNC').remainingAmount, 5000000);

  // Step 2c: PENDING_SHEET_WRITEBACK conflict guard STILL fires when Web writeback is pending!
  plat.setDoc('ops_bank_transactions/GD_B26_PEND', {
    txId: 'GD_B26_PEND',
    dataEnv: 'live',
    direction: 'IN',
    amount: 7000000,
    allocatedAmount: 0,
    remainingAmount: 0,
    txDate: '2027-01-05',
    txRef: 'FT270105PEND01',
    booking2026Classification: 'PURE_2026',
    isBooking2026: true,
    isPureBooking2026: true,
    booking2026AmountVnd: 7000000,
    booking2026Version: 2,
    booking2026SyncState: 'PENDING_SHEET_WRITEBACK',
    status: 'classified_booking_2026'
  });
  const lockIdPend = finSchema.buildCanonicalTxLockId('COMPANY_BANK', 'FT270105PEND01', 'live');
  plat.setDoc(`ops_reconcile_locks/${lockIdPend}`, {
    lockId: lockIdPend,
    txId: 'GD_B26_PEND',
    voucherType: 'BOOKING_2026',
    dataEnv: 'live'
  });
  const rPend = await bridgeApi.onRequestPost({
    request: makeBridgeReq(env, {
      domain: 'reconcile_2027_v23',
      workbookId: env.RECONCILE_2027_SHEET_ID,
      dataEnv: 'live',
      forceUpsert: true,
      rows: [{
        sheetTab: 'TK công ty',
        sheetRowIndex: 3,
        txDate: '2027-01-05',
        direction: 'IN',
        credit: '7.000.000',
        bankTxRef: 'FT270105PEND01',
        description: 'CK pending',
        AN: 'FALSE',
        AO: ''
      }]
    }, 'nonce_b26_pend_03'),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rPend.status, 200);
  const jPend = await rPend.json();
  assert.equal(jPend.booking2026ConflictCount, 1);
  assert.equal(plat.getDoc('ops_bank_transactions/GD_B26_PEND').booking2026SyncState, 'CONFLICT_PENDING_VERIFY');
  assert.equal(plat.getDoc('ops_bank_transactions/GD_B26_PEND').booking2026Classification, 'PURE_2026');

  // Step 2d: MIXED row with PT1001 (4M allocated, 6M AO) -> unticking AO to "" updates remainingAmount to 6M while keeping PT1001 intact;
  // AND attempting PURE_2026 on that PT1001 row is BLOCKED by 2027 voucher guard!
  const lockIdMix = finSchema.buildCanonicalTxLockId('COMPANY_BANK', 'FT270105MIX01', 'live');
  plat.setDoc(`ops_reconcile_locks/${lockIdMix}`, {
    lockId: lockIdMix,
    txId: 'GD_MIX_PT',
    voucherNo: 'PT1001',
    voucherType: 'PT',
    booking2026Classification: 'MIXED_2026_2027',
    booking2026AmountVnd: 6000000,
    dataEnv: 'live'
  });
  plat.setDoc('ops_bank_transactions/GD_MIX_PT', {
    txId: 'GD_MIX_PT',
    canonicalTxLockId: lockIdMix,
    dataEnv: 'live',
    direction: 'IN',
    amount: 10000000,
    allocatedAmount: 4000000,
    remainingAmount: 0,
    linkedVoucherNo: 'PT1001',
    linkedVoucherNos: ['PT1001'],
    txDate: '2027-01-05',
    txRef: 'FT270105MIX01',
    booking2026Classification: 'MIXED_2026_2027',
    isBooking2026: true,
    isMixedBooking2026: true,
    booking2026AmountVnd: 6000000,
    allocatable2027Vnd: 4000000,
    booking2026Version: 1,
    booking2026SyncState: 'SYNCED',
    status: 'allocated'
  });

  // Trying PURE_2026 on row with PT1001 -> BLOCKED as conflict!
  const rBlockPure = await bridgeApi.onRequestPost({
    request: makeBridgeReq(env, {
      domain: 'reconcile_2027_v23',
      workbookId: env.RECONCILE_2027_SHEET_ID,
      dataEnv: 'live',
      forceUpsert: true,
      rows: [{
        sheetTab: 'TK công ty',
        sheetRowIndex: 4,
        txDate: '2027-01-05',
        direction: 'IN',
        credit: '10.000.000',
        bankTxRef: 'FT270105MIX01',
        description: 'CK mix',
        AN: 'TRUE',
        AO: '',
        booking2026EditedFromSheet: true
      }]
    }, 'nonce_b26_block_pure_04'),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rBlockPure.status, 200);
  assert.equal((await rBlockPure.json()).booking2026ConflictCount, 1);
  assert.equal(plat.getDoc('ops_bank_transactions/GD_MIX_PT').booking2026Classification, 'MIXED_2026_2027');

  // Reset syncState to SYNCED, then untick AO to "" -> accepted! remainingAmount becomes 6,000,000, PT1001 preserved!
  plat.setDoc('ops_bank_transactions/GD_MIX_PT', {
    ...plat.getDoc('ops_bank_transactions/GD_MIX_PT'),
    booking2026SyncState: 'SYNCED'
  });
  const rUntickAo = await bridgeApi.onRequestPost({
    request: makeBridgeReq(env, {
      domain: 'reconcile_2027_v23',
      workbookId: env.RECONCILE_2027_SHEET_ID,
      dataEnv: 'live',
      forceUpsert: true,
      rows: [{
        sheetTab: 'TK công ty',
        sheetRowIndex: 4,
        txDate: '2027-01-05',
        direction: 'IN',
        credit: '10.000.000',
        bankTxRef: 'FT270105MIX01',
        description: 'CK mix',
        AN: 'FALSE',
        AO: '',
        booking2026EditedFromSheet: true
      }]
    }, 'nonce_b26_untick_ao_05'),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rUntickAo.status, 200);
  const jUntickAo = await rUntickAo.json();
  assert.equal(jUntickAo.booking2026ConflictCount, 0);
  const txAfterAo = plat.getDoc('ops_bank_transactions/GD_MIX_PT');
  assert.equal(txAfterAo.booking2026Classification, 'NONE_2027');
  assert.equal(txAfterAo.allocatedAmount, 4000000);
  assert.equal(txAfterAo.remainingAmount, 6000000);
  assert.equal(txAfterAo.linkedVoucherNo, 'PT1001');
  assert.equal(txAfterAo.status, 'partial');
});

test('v6.11.97 [Mục 6 — TC1..TC3] Paste money (no 100x), datetime (no todayIso fallback), multi-col TSV, GAS US-locale float warning, MB/MBCT/MBVCB & broken order fragments', async () => {
  const ui = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');

  // TC1: Decimal money parsing (ZERO 100x multiplication!)
  assert.equal(ui.parseMoney('11.840.000,00'), 11840000);
  assert.equal(ui.parseMoney('92,286,338.00'), 92286338);
  assert.equal(ui.parseMoney('21.000'), 21000);
  assert.equal(ui.parseMoney('21,000'), 21000);
  assert.equal(ui.parseMoney('11840000.00'), 11840000);
  assert.equal(Number.isNaN(ui.parseMoney('15/01/2027')), true);

  // TC2: Datetime parsing (no todayIso fallback!) + multi-column header TSV preserving rawTxDateTime & txRef
  assert.equal(ui.normalizeDateToIso('15/01/2027 09:30:12'), '2027-01-15');
  assert.equal(ui.normalizeDateToIso('2027-01-15 09:30:12'), '2027-01-15');

  const multiColTsv = [
    'STT\tNgày giao dịch\tGhi nợ\tGhi có\tSố dư\tĐối tác\tMã bút toán\tNội dung',
    '1\t15/01/2027 09:30:12\t11.840.000,00\t\t500.000.000\tVINPEARL\tFT270115.001\tTT phong khach doan',
    '2\t15/01/2027 10:15:00\t\t92,286,338.00\t592.286.338\tKHACH DOAN\tFT270115.002\tCK dat coc'
  ].join('\n');
  const parsedRows = ui.parseBankStatementLines(multiColTsv, { defaultBankAccount: 'TK công ty' });
  assert.equal(parsedRows.length, 2);
  assert.equal(parsedRows[0].txDate, '2027-01-15');
  assert.equal(parsedRows[0].rawTxDateTime, '15/01/2027 09:30:12');
  assert.equal(parsedRows[0].direction, 'OUT');
  assert.equal(parsedRows[0].amount, 11840000);
  assert.equal(parsedRows[0].txRef, 'FT270115.001');
  assert.equal(parsedRows[1].txDate, '2027-01-15');
  assert.equal(parsedRows[1].rawTxDateTime, '15/01/2027 10:15:00');
  assert.equal(parsedRows[1].direction, 'IN');
  assert.equal(parsedRows[1].amount, 92286338);
  assert.equal(parsedRows[1].txRef, 'FT270115.002');

  // GAS float < 1000 warning & displayValue string preference
  const gasCode = fs.readFileSync(path.join(REPO, 'scripts', 'gas_reconcile_2027_autosync.gs'), 'utf8');
  const logs = [];
  const gasCtx = { Logger: { log: (m) => logs.push(String(m)) } };
  vm.createContext(gasCtx);
  vm.runInContext(gasCode, gasCtx);
  assert.equal(gasCtx.ttR27ParseVnd_(21, '21.000'), 21000, 'Must prefer displayValue string "21.000" -> 21000');
  assert.equal(gasCtx.ttR27ParseVnd_(21), 21, 'Must NEVER blindly multiply numeric 21 by 1000');
  assert.ok(logs.some((l) => l.includes('SUSPECT_US_LOCALE_FLOAT_LT_1000')), 'Must log warning for numeric float < 1000');
  const suspectChk = gasCtx.ttR27DetectSuspectLocaleMoney_(21, '21');
  assert.equal(suspectChk.suspect, true);
  assert.equal(suspectChk.warningCode, 'SUSPECT_US_LOCALE_AMOUNT_LT_1000');

  // TC3: Block MB/MBCT/MBVCB bank refs & capture newline / 3-digit broken order fragments
  const mbCheck = recApi.inspectSuggestedOrderCodes('MBCT270115 chuyen tien MB123456 MBVCB998811');
  assert.deepEqual(mbCheck.codes, [], 'MB/MBCT/MBVCB bank refs MUST NOT be detected as order codes');
  assert.deepEqual(Array.from(gasCtx.ttR27ExtractSuggestedOrderCodes_('MBCT270115 chuyen tien MB123456 MBVCB998811')), []);

  const nlBroken = recApi.inspectSuggestedOrderCodes('CK thanh toan TIMESTD42\n0 khach hang');
  assert.deepEqual(nlBroken.codes, [], 'Newline-broken TIMESTD42\\n0 must NOT emit truncated TIMESTD42');
  assert.deepEqual(nlBroken.brokenFragments, ['TIMESTD42 0']);
  assert.deepEqual(Array.from(gasCtx.ttR27ExtractSuggestedOrderCodes_('CK thanh toan TIMESTD42\n0 khach hang')), []);

  const d3Broken = recApi.inspectSuggestedOrderCodes('CK thanh toan TIMESTD42 012 khach hang');
  assert.deepEqual(d3Broken.codes, [], '3-digit split TIMESTD42 012 must NOT emit truncated TIMESTD42');
  assert.deepEqual(d3Broken.brokenFragments, ['TIMESTD42 012']);
  assert.deepEqual(Array.from(gasCtx.ttR27ExtractSuggestedOrderCodes_('CK thanh toan TIMESTD42 012 khach hang')), []);
});

test('v6.11.97 [Mục 6 — TC4..TC5] Tingee blocks duplicate PT when canonical lock is PTC or BOOKING_2026, multi-order QR_TINGEE_ORDER_MISMATCH, & MB VietQR canonical lock dedup', async () => {
  const tingeeApi = await importEsm('functions', 'api', 'tingee-webhook.js');
  const mbApi = await importEsm('functions', 'api', 'mb-vietqr-webhook.js');
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const finSchema = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  // TC4a: Tingee webhook hits existing PTC canonical lock -> code '02' Duplicate, ZERO 2nd PT!
  const plat = makeMockPlatform();
  const env = makeEnv();
  seedCore(plat, { dataEnv: 'live' });
  plat.setDoc('ops_orders/TIMESBK9901', {
    orderCode: 'TIMESBK9901',
    dataEnv: 'live',
    status: 'confirmed',
    totalReceivable: 5000000,
    actualReceived: 0,
    remainingReceivable: 5000000
  });
  const canonLockPtc = finSchema.buildCanonicalTxLockId('COMPANY_BANK', 'FT270115QR01', 'live');
  plat.setDoc(`ops_reconcile_locks/${canonLockPtc}`, {
    lockId: canonLockPtc,
    canonicalTxLockId: canonLockPtc,
    dataEnv: 'live',
    voucherType: 'PTC',
    voucherNo: 'PTC0088',
    amountVnd: 5000000
  });

  const tingeeClient = await importEsm('functions', '_lib', 'tingeeClient.js');
  const nowMs = Date.UTC(2027, 0, 15, 10, 0, 0);
  const signTingee = async (bodyObj) => {
    const raw = JSON.stringify(bodyObj);
    const hdrs = await tingeeClient.buildTingeeAuthHeaders(env.TINGEE_CLIENT_ID_LIVE, env.TINGEE_SECRET_LIVE, raw, nowMs);
    return new Request('https://ctv.timestravel.vn/api/tingee-webhook', {
      method: 'POST',
      headers: hdrs,
      body: raw
    });
  };

  const rTingeePtc = await tingeeApi.onRequestPost({
    request: await signTingee({
      dataEnv: 'live',
      clientId: env.TINGEE_CLIENT_ID_LIVE,
      transactionCode: 'FT270115QR01',
      bank: 'MBB',
      bankName: 'MB',
      accountNumber: '9991995119999',
      amount: 5000000,
      content: 'TIMESBK9901 thanh toan',
      transactionDate: '20270115100000'
    }),
    env,
    fetcher: plat.fetcher,
    nowMs
  });
  assert.equal(rTingeePtc.status, 200);
  const jTingeePtc = await rTingeePtc.json();
  assert.equal(jTingeePtc.code, '02', 'Tingee MUST return duplicate code 02 when canonical lock holds PTC');
  assert.equal(jTingeePtc.routingOutcome, 'CANONICAL_LOCK_EXISTING_PTC_SKIPPED');
  assert.equal(jTingeePtc.voucherNo, 'PTC0088');
  assert.equal(plat.listCol('ops_vouchers_cash').filter((v) => v.data.voucherType === 'PT').length, 0, 'ZERO 2nd PT created alongside PTC');

  // TC4b: Tingee webhook hits existing BOOKING_2026 canonical lock -> code '02' Duplicate, ZERO PT!
  const canonLockB26 = finSchema.buildCanonicalTxLockId('COMPANY_BANK', 'FT270115B26', 'live');
  plat.setDoc(`ops_reconcile_locks/${canonLockB26}`, {
    lockId: canonLockB26,
    canonicalTxLockId: canonLockB26,
    dataEnv: 'live',
    voucherType: 'BOOKING_2026',
    isPureBooking2026: true,
    amountVnd: 5000000
  });
  const rTingeeB26 = await tingeeApi.onRequestPost({
    request: await signTingee({
      dataEnv: 'live',
      clientId: env.TINGEE_CLIENT_ID_LIVE,
      transactionCode: 'FT270115B26',
      bank: 'MBB',
      bankName: 'MB',
      accountNumber: '9991995119999',
      amount: 5000000,
      content: 'TIMESBK9901 booking 2026',
      transactionDate: '20270115100500'
    }),
    env,
    fetcher: plat.fetcher,
    nowMs
  });
  assert.equal(rTingeeB26.status, 200);
  const jTingeeB26 = await rTingeeB26.json();
  assert.equal(jTingeeB26.code, '02');
  assert.equal(jTingeeB26.routingOutcome, 'CANONICAL_LOCK_BOOKING_2026_SKIPPED');
  assert.equal(plat.listCol('ops_vouchers_cash').filter((v) => v.data.voucherType === 'PT').length, 0);

  // TC5a: evaluateTingeeQrStatementReconcileMatch blocks multi-order confirmedCodeCell with QR_TINGEE_ORDER_MISMATCH
  const multiOrdRes = recApi.evaluateTingeeQrStatementReconcileMatch({
    row: {
      direction: 'IN',
      sourceGroup: 'COMPANY_BANK',
      amountVnd: 5000000,
      confirmedCodeCell: 'TIMESBK9901, TIMESBK9902',
      rowIndex: 2
    },
    existingLock: {
      source: 'tingee_webhook',
      sourceGroup: 'COMPANY_BANK',
      voucherType: 'PT',
      voucherNo: 'PT1001',
      orderCode: 'TIMESBK9901',
      amountVnd: 5000000,
      statementVerified: false
    }
  });
  assert.equal(multiOrdRes.ok, false);
  assert.equal(multiOrdRes.errorCode, 'QR_TINGEE_ORDER_MISMATCH');
  assert.equal(multiOrdRes.rowColorState, 'red');
  assert.equal(multiOrdRes.createSecondPt, false);

  // TC5b: MB VietQR webhook writes shared ops_reconcile_locks (source='mb_vietqr_webhook'), and ops-reconcile
  // sync_reconcile_2027_sheet recognizes it as STATEMENT_VERIFIED_EXISTING_PT (0 duplicate PT!)
  const mbBody = JSON.stringify({
    dataEnv: 'live',
    eventType: 'CREDIT',
    bankAccount: '0123456789',
    bankRef: 'FT270115MBQR1',
    qrRef: 'QR_TIMESBK9901_1',
    isVerifiedDynamicQr: true,
    fundAccountGroup: 'COMPANY_BANK',
    amount: 5000000,
    txDate: '2027-01-15',
    description: 'TIMESBK9901 VietQR'
  });
  const mbTs = String(Math.floor(Date.now() / 1000));
  const mbSig = crypto.createHmac('sha256', env.MB_PAYGATE_WEBHOOK_SECRET).update(`${mbTs}.${mbBody}`).digest('hex');
  const rMb = await mbApi.onRequestPost({
    request: new Request('https://ctv.timestravel.vn/api/mb-vietqr-webhook', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-MB-Timestamp': mbTs,
        'X-MB-Signature': mbSig
      },
      body: mbBody
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rMb.status, 200);
  const jMb = await rMb.json();
  assert.equal(jMb.autoIssuedPt, true);
  const mbCanonLockId = finSchema.buildCanonicalTxLockId('COMPANY_BANK', 'FT270115MBQR1', 'live');
  const mbLockDoc = plat.getDoc(`ops_reconcile_locks/${mbCanonLockId}`);
  assert.ok(mbLockDoc, 'mb-vietqr-webhook must write shared canonical lock in ops_reconcile_locks');
  assert.equal(mbLockDoc.source, 'mb_vietqr_webhook');
  assert.equal(mbLockDoc.voucherNo, jMb.voucherNo);

  // Now run sync_reconcile_2027_sheet with matching bank statement row -> verifies existing PT, ZERO 2nd PT!
  const stmtRow = Array(41).fill('');
  stmtRow[2] = '15/01/2027';
  stmtRow[5] = '5.000.000';
  stmtRow[7] = 'KHACH QR';
  stmtRow[8] = 'TIMESBK9901 VietQR';
  stmtRow[9] = 'FT270115MBQR1';
  stmtRow[11] = 'TIMESBK9901';
  plat.setSheetTab('TK công ty', [stmtRow]);
  const jwt = mintJwt();
  const rSync = await recApi.onRequestPost({
    request: makeAuthReq('https://ctv.timestravel.vn/api/ops-reconcile', jwt, {
      action: 'sync_reconcile_2027_sheet',
      dataEnv: 'live',
      tabs: ['TK công ty']
    }),
    env,
    fetcher: plat.fetcher
  });
  assert.equal(rSync.status, 200);
  const allPts = plat.listCol('ops_vouchers_cash').filter((v) => v.data.voucherType === 'PT');
  assert.equal(allPts.length, 1, 'Statement sync over MB VietQR lock MUST NOT create a 2nd PT');
});

test('v6.11.97 [Hygiene] 0 Unicode Emoji & 0 External CDN in all owned modified files', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  const cdnRe = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)/i;
  const files = [
    'src/views/ops/OpsReconcileView.js',
    'functions/api/ops-reconcile.js',
    'functions/api/ops-sheet-bridge.js',
    'functions/api/ops-vouchers.js',
    'functions/api/tingee-webhook.js',
    'functions/api/mb-vietqr-webhook.js',
    'scripts/gas_reconcile_2027_autosync.gs',
    'tests/v61197_reconcile_2026_paste_qr.test.cjs'
  ];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(REPO, rel), 'utf8');
    assert.equal(emojiRe.test(text), false, `${rel} must contain 0 Unicode Emoji`);
    assert.equal(cdnRe.test(text), false, `${rel} must contain 0 external CDN links`);
  }
});
