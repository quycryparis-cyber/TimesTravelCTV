'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;

const AGKK_SHEET_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';

function makeRsa(kid = 'kid-v61112-agkk') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
}

const SHARED_RSA = makeRsa();

async function mintJwt(edgeAuth, { uid, email, role = 'sales', isSuperAdmin = false }) {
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
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeEnv(extra = {}) {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa-ops@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem,
    ALLOWED_ORIGINS: 'https://ctv.timestravel.vn',
    RECONCILE_2027_SHEET_ID: AGKK_SHEET_ID,
    ...extra
  };
}

function makeReq(jwt, body, extraHeaders = {}) {
  return new Request('https://ctv.timestravel.vn/api/ops-reconcile', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://ctv.timestravel.vn',
      Authorization: `Bearer ${jwt}`,
      ...extraHeaders
    },
    body: JSON.stringify(body)
  });
}

function makeMockPlatform(edgeAuth, pubJwk, sheetHook = null) {
  const docs = new Map();
  const sheetRequests = [];
  let txSeq = 1;

  const setDoc = (pathStr, data) => docs.set(pathStr, structuredClone(data));
  const getDoc = (pathStr) => (docs.has(pathStr) ? structuredClone(docs.get(pathStr)) : null);

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return {
      name: `projects/timestravelctv/databases/(default)/documents/${pathStr}`,
      fields,
      updateTime: '2027-01-15T00:00:00Z'
    };
  }

  function fromFirestoreFields(fields = {}) {
    return edgeAuth.parseFirestoreDoc({ fields }) || {};
  }

  async function fetcher(urlInput, init = {}) {
    const url = String(urlInput);
    const method = String(init.method || 'GET').toUpperCase();
    const prefix = 'projects/timestravelctv/databases/(default)/documents/';

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa-v61112-token', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    }
    if (url.includes('sheets.googleapis.com/v4/spreadsheets/')) {
      const parsedBody = init.body ? JSON.parse(init.body) : null;
      sheetRequests.push({ method, url, body: parsedBody });
      if (typeof sheetHook === 'function') {
        return sheetHook({ method, url, body: parsedBody });
      }
      return new Response(JSON.stringify({ totalUpdatedCells: 5, responses: [] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const reqBody = JSON.parse(init.body || '{}');
      const reqDocs = Array.isArray(reqBody.documents) ? reqBody.documents : [];
      const out = reqDocs.map((fullName) => {
        const rel = fullName.includes(prefix) ? fullName.slice(fullName.indexOf(prefix) + prefix.length) : fullName;
        if (docs.has(rel)) return { found: toPayload(rel, docs.get(rel)) };
        return { missing: fullName };
      });
      return new Response(JSON.stringify(out), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const reqBody = JSON.parse(init.body || '{}');
      const writes = Array.isArray(reqBody.writes) ? reqBody.writes : [];
      for (const w of writes) {
        if (w.update && w.update.name) {
          const fullName = w.update.name;
          const rel = fullName.includes(prefix) ? fullName.slice(fullName.indexOf(prefix) + prefix.length) : fullName;
          const obj = fromFirestoreFields(w.update.fields || {});
          docs.set(rel, obj);
        } else if (w.delete) {
          const rel = w.delete.includes(prefix) ? w.delete.slice(w.delete.indexOf(prefix) + prefix.length) : w.delete;
          docs.delete(rel);
        }
      }
      return new Response(JSON.stringify({ writeResults: writes.map(() => ({ updateTime: '2027-01-15T00:00:00Z' })) }), { status: 200 });
    }

    const docIdx = url.indexOf('/documents/');
    if (docIdx >= 0) {
      const after = decodeURIComponent(url.slice(docIdx + '/documents/'.length).split('?')[0]);
      const parts = after.split('/').filter(Boolean);
      if (method === 'GET' && parts.length === 1) {
        const col = parts[0];
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${col}/`)) {
            list.push(toPayload(k, v));
          }
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET' && parts.length === 2) {
        const rel = `${parts[0]}/${parts[1]}`;
        if (!docs.has(rel)) return new Response('{}', { status: 404 });
        return new Response(JSON.stringify(toPayload(rel, docs.get(rel))), { status: 200 });
      }
    }

    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }

  return { docs, setDoc, getDoc, fetcher, sheetRequests };
}

async function withDom(fn) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = win;
  globalThis.document = win.document;
  try {
    return await fn(win, win.document);
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    win.close();
  }
}

async function waitFor(predicate, { timeoutMs = 2000, label = 'condition' } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = predicate();
    if (val) return val;
    await tick(15);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

/* ============================================================================
 * 1. ENGINE PURE INVARIANTS: 7 METRICS, CARRY-FORWARD, EMPTY STATE, DIFF, BANK RULES
 * ============================================================================ */

test('T29-M05 [1/9] 7 metrics exact formula (20+100-35+5-10+0=80tr & 100-20-15=65tr), empty state null, & month carry-forward', async () => {
  const engine = await importEsm('functions', '_lib', 'agKkFundEngine.js');

  // Empty state -> hasData=false, 7 metrics strictly null (NEVER coerced to 0), diff strictly null
  const emptyRes = engine.computeAgKkLedgerSummary({
    supplierCode: 'AG',
    period: '2027-01',
    transactions: [],
    supplierReport: null
  });
  assert.equal(emptyRes.ok, true);
  assert.equal(emptyRes.hasData, false);
  assert.equal(emptyRes.emptyStateLabel, 'Chưa có dữ liệu');
  assert.equal(emptyRes.summary.closingBalanceVnd, null);
  assert.equal(emptyRes.summary.openingBalanceVnd, null);
  assert.equal(emptyRes.summary.topupVnd, null);
  assert.equal(emptyRes.summary.allocatedVnd, null);
  assert.equal(emptyRes.summary.refundAllocationVnd, null);
  assert.equal(emptyRes.summary.supplierRefundVnd, null);
  assert.equal(emptyRes.summary.netAdjustmentVnd, null);
  assert.equal(emptyRes.summary.balanceDiffVnd, null);
  assert.equal(emptyRes.summary.balanceDiffLabel, 'Chưa nhập báo cáo');

  // Scenario A (exact M05-01 / M05-02): 20 + 100 - 35 + 5 - 10 + 0 = 80tr
  const txsA = [
    { supplierCode: 'AG', txType: 'OPENING_BALANCE', period: '2027-01', txDate: '2027-01-01', amountVnd: 20_000_000, signedAmountVnd: 20_000_000, status: 'posted' },
    { supplierCode: 'AG', txType: 'TOPUP', period: '2027-01', txDate: '2027-01-05', amountVnd: 100_000_000, signedAmountVnd: 100_000_000, status: 'posted' },
    {
      supplierCode: 'AG',
      txType: 'ALLOCATE',
      period: '2027-01',
      txDate: '2027-01-08',
      amountVnd: 35_000_000,
      signedAmountVnd: -35_000_000,
      allocations: [
        { orderCode: 'TIMESDVL0127', amountVnd: 20_000_000, pcVoucherNo: 'PC0010' },
        { orderCode: 'TIMESDVL0128', amountVnd: 15_000_000, pcVoucherNo: 'PC0010' }
      ],
      status: 'posted'
    },
    { supplierCode: 'AG', txType: 'REFUND_ALLOCATION', period: '2027-01', txDate: '2027-01-15', amountVnd: 5_000_000, signedAmountVnd: 5_000_000, orderCode: 'TIMESDVL0128', status: 'posted' },
    { supplierCode: 'AG', txType: 'SUPPLIER_REFUND', period: '2027-01', txDate: '2027-01-16', amountVnd: 10_000_000, signedAmountVnd: -10_000_000, bankStatementCreditMatched: true, status: 'posted' },
    // Future month Feb & March + other supplier KK must NOT leak into AG 2027-01!
    { supplierCode: 'AG', txType: 'TOPUP', period: '2027-02', txDate: '2027-02-02', amountVnd: 50_000_000, signedAmountVnd: 50_000_000, status: 'posted' },
    { supplierCode: 'AG', txType: 'ALLOCATE', period: '2027-03', txDate: '2027-03-04', amountVnd: 99_000_000, signedAmountVnd: -99_000_000, status: 'posted' },
    { supplierCode: 'KK', txType: 'TOPUP', period: '2027-01', txDate: '2027-01-06', amountVnd: 77_000_000, signedAmountVnd: 77_000_000, status: 'posted' }
  ];

  const janNoReport = engine.computeAgKkLedgerSummary({ supplierCode: 'AG', period: '2027-01', transactions: txsA, supplierReport: null });
  assert.equal(janNoReport.ok, true);
  assert.equal(janNoReport.hasData, true);
  assert.equal(janNoReport.summary.openingBalanceVnd, 20_000_000);
  assert.equal(janNoReport.summary.topupVnd, 100_000_000);
  assert.equal(janNoReport.summary.allocatedVnd, 35_000_000);
  assert.equal(janNoReport.summary.refundAllocationVnd, 5_000_000);
  assert.equal(janNoReport.summary.supplierRefundVnd, 10_000_000);
  assert.equal(janNoReport.summary.netAdjustmentVnd, 0);
  assert.equal(janNoReport.summary.closingBalanceVnd, 80_000_000);
  assert.equal(janNoReport.summary.bankDebitCount, 1, '1 topup = 1 bank debit only');
  assert.equal(janNoReport.summary.bankDebitTotalVnd, 100_000_000);
  assert.equal(janNoReport.summary.bankCreditCount, 1, 'supplier refund with bank match = 1 bank credit');
  assert.equal(janNoReport.summary.bankCreditTotalVnd, 10_000_000);
  assert.equal(janNoReport.summary.balanceDiffVnd, null, 'Without supplier report, diff must be null (NOT 80tr)');

  // With supplier report 79tr -> diff = 80tr - 79tr = 1tr
  const janWithReport = engine.computeAgKkLedgerSummary({
    supplierCode: 'AG',
    period: '2027-01',
    transactions: txsA,
    supplierReport: { reportedBalanceVnd: 79_000_000 }
  });
  assert.equal(janWithReport.summary.supplierReportedBalanceVnd, 79_000_000);
  assert.equal(janWithReport.summary.balanceDiffVnd, 1_000_000);

  // Month carry-forward: Feb 2027 opening MUST equal Jan 2027 closing (80tr), and ignore March (-99tr)!
  const febRes = engine.computeAgKkLedgerSummary({ supplierCode: 'AG', period: '2027-02', transactions: txsA });
  assert.equal(febRes.summary.openingBalanceVnd, 80_000_000);
  assert.equal(febRes.summary.topupVnd, 50_000_000);
  assert.equal(febRes.summary.allocatedVnd, 0);
  assert.equal(febRes.summary.closingBalanceVnd, 130_000_000);

  // Scenario B: 1 topup 100tr split across 2 orders (20tr + 15tr) => 65tr remaining, 1 bank debit 100tr only
  const txsB = [
    { supplierCode: 'KK', txType: 'TOPUP', period: '2027-01', txDate: '2027-01-03', amountVnd: 100_000_000, signedAmountVnd: 100_000_000, status: 'posted' },
    { supplierCode: 'KK', txType: 'ALLOCATE', period: '2027-01', txDate: '2027-01-04', amountVnd: 20_000_000, signedAmountVnd: -20_000_000, orderCode: 'TIMESDVL0201', status: 'posted' },
    { supplierCode: 'KK', txType: 'ALLOCATE', period: '2027-01', txDate: '2027-01-05', amountVnd: 15_000_000, signedAmountVnd: -15_000_000, orderCode: 'TIMESDVL0202', status: 'posted' }
  ];
  const kkRes = engine.computeAgKkLedgerSummary({ supplierCode: 'KK', period: '2027-01', transactions: txsB });
  assert.equal(kkRes.summary.openingBalanceVnd, 0);
  assert.equal(kkRes.summary.topupVnd, 100_000_000);
  assert.equal(kkRes.summary.allocatedVnd, 35_000_000);
  assert.equal(kkRes.summary.closingBalanceVnd, 65_000_000);
  assert.equal(kkRes.summary.bankDebitCount, 1);
  assert.equal(kkRes.summary.bankDebitTotalVnd, 100_000_000);
  assert.equal(kkRes.summary.bankCreditTotalVnd, 0);
});

/* ============================================================================
 * 2. ACCOUNTING RULES: REFUND_ALLOCATION NO BANK CREDIT, SUPPLIER_REFUND CONDITIONAL BANK, ADJUSTMENT VALIDATION
 * ============================================================================ */

test('T29-M05 [2/9] Accounting invariants: refund_allocation creates 0 bank credit, supplier_refund needs bank match, adjustment requires reason+evidence+approver', async () => {
  const engine = await importEsm('functions', '_lib', 'agKkFundEngine.js');

  const refAlloc = engine.validateAgKkTransactionInput({
    supplierCode: 'AG',
    txType: 'REFUND_ALLOCATION',
    period: '2027-01',
    txDate: '2027-01-15',
    amountVnd: 5_000_000,
    orderCode: 'TIMESDVL0127'
  });
  assert.equal(refAlloc.ok, true);
  assert.equal(refAlloc.normalized.signedAmountVnd, 5_000_000);
  assert.equal(refAlloc.normalized.createsBankCredit, false);
  assert.equal(refAlloc.normalized.bankCashflowImpactVnd, 0);

  const supRefNoBank = engine.validateAgKkTransactionInput({
    supplierCode: 'AG',
    txType: 'SUPPLIER_REFUND',
    period: '2027-01',
    txDate: '2027-01-16',
    amountVnd: 10_000_000,
    bankStatementCreditMatched: false
  });
  assert.equal(supRefNoBank.ok, true);
  assert.equal(supRefNoBank.normalized.signedAmountVnd, -10_000_000);
  assert.equal(supRefNoBank.normalized.createsBankCredit, false);
  assert.equal(supRefNoBank.normalized.bankCashflowImpactVnd, 0);

  const supRefWithBank = engine.validateAgKkTransactionInput({
    supplierCode: 'AG',
    txType: 'SUPPLIER_REFUND',
    period: '2027-01',
    txDate: '2027-01-16',
    amountVnd: 10_000_000,
    bankStatementCreditMatched: true
  });
  assert.equal(supRefWithBank.ok, true);
  assert.equal(supRefWithBank.normalized.createsBankCredit, true);
  assert.equal(supRefWithBank.normalized.bankCashflowImpactVnd, 10_000_000);

  // Adjustment missing reason / evidenceRef / approvedBy -> 400
  const badAdj = engine.validateAgKkTransactionInput({
    supplierCode: 'AG',
    txType: 'ADJUSTMENT',
    period: '2027-01',
    amountVnd: 500_000,
    reason: 'Lệch tỷ giá'
  });
  assert.equal(badAdj.ok, false);
  assert.equal(badAdj.status, 400);
  assert.equal(badAdj.code, 'ADJUSTMENT_REQUIRES_REASON_EVIDENCE_APPROVER');

  const okAdj = engine.validateAgKkTransactionInput({
    supplierCode: 'AG',
    txType: 'ADJUSTMENT',
    period: '2027-01',
    amountVnd: 500_000,
    adjustmentDirection: 'DECREASE',
    reason: 'Phí dịch vụ NCC xác nhận',
    evidenceRef: 'DOC-AG-2027-01',
    approvedBy: 'NV001 Founder'
  });
  assert.equal(okAdj.ok, true);
  assert.equal(okAdj.normalized.signedAmountVnd, -500_000);
});

/* ============================================================================
 * 3. OPENING BALANCE RULE: FORBID A3 OVERWRITE + FAIL-CLOSED 409 DUPLICATE_OPENING_BALANCE_ROW
 * ============================================================================ */

test('T29-M05 [3/9] Opening Balance Rule [5.1]: forbids A3 / row < 7 write & Fail-Closed 409 DUPLICATE_OPENING_BALANCE_ROW', async () => {
  const engine = await importEsm('functions', '_lib', 'agKkFundEngine.js');

  const a3Attempt = engine.validateAgKkTransactionInput({
    supplierCode: 'AG',
    txType: 'OPENING_BALANCE',
    targetCell: 'A3',
    amountVnd: 20_000_000
  });
  assert.equal(a3Attempt.ok, false);
  assert.equal(a3Attempt.status, 400);
  assert.equal(a3Attempt.code, 'FORBIDDEN_PROTECTED_ROW_WRITE');

  const row3Attempt = engine.validateAgKkTransactionInput({
    supplierCode: 'AG',
    txType: 'OPENING_BALANCE',
    sheetRowIndex: 3,
    amountVnd: 20_000_000
  });
  assert.equal(row3Attempt.ok, false);
  assert.equal(row3Attempt.status, 400);
  assert.equal(row3Attempt.code, 'FORBIDDEN_PROTECTED_ROW_WRITE');

  // 2 opening balance rows for AG -> 409 DUPLICATE_OPENING_BALANCE_ROW
  const dupSubmit = engine.validateAgKkTransactionInput(
    { supplierCode: 'AG', txType: 'OPENING_BALANCE', period: '2027-01', amountVnd: 10_000_000, clientRequestId: 'ob-2' },
    {
      existingTransactions: [
        { supplierCode: 'AG', txType: 'OPENING_BALANCE', period: '2027-01', amountVnd: 20_000_000, status: 'posted', idemKey: 'ob-1' }
      ]
    }
  );
  assert.equal(dupSubmit.ok, false);
  assert.equal(dupSubmit.status, 409);
  assert.equal(dupSubmit.code, 'DUPLICATE_OPENING_BALANCE_ROW');

  // Sheet snapshot with 2 "Số dư đầu kỳ" rows >= row 7 -> 409 DUPLICATE_OPENING_BALANCE_ROW
  const rawRows = [
    ['ĐỐI SOÁT AG'],
    ['Số dư đầu kỳ', 'Nạp quỹ', 'Trừ quỹ'],
    ['=SUM(G7:G500)', '=SUM(D7:D500)'],
    ['STK: CHƯA XÁC MINH'],
    [],
    ['Ngày', 'Nghiệp vụ', 'Mã đơn', 'Nạp', 'Trừ', 'Hoàn', 'Số tiền', 'Trạng thái web', 'Mã PC', 'Kiểm tra', 'Ghi chú', 'ID phân bổ', 'Mã dòng sao kê'],
    ['2027-01-01', 'Số dư đầu kỳ', '', '', '', '', '20000000', '', '', '', 'Lan Anh chốt'],
    ['2027-01-02', 'Số dư đầu kỳ', '', '', '', '', '5000000', '', '', '', 'Dòng trùng']
  ];
  const snap = engine.parseAgKkSheetSnapshot(rawRows, { supplierCode: 'AG' });
  assert.equal(snap.a4Unverified, true);
  assert.equal(snap.duplicateOpeningBalance, true);
  assert.equal(snap.status, 409);
  assert.equal(snap.errorCode, 'DUPLICATE_OPENING_BALANCE_ROW');
});

/* ============================================================================
 * 4. NARROW 2-RANGE DISJOINT SHEET WRITE (H:J & L:M, ROW >= 7) + PRE-WRITE ANCHOR CHECK
 * ============================================================================ */

test('T29-M05 [4/9] Sheet write-back builds strictly 2 disjoint ranges H:J & L:M (row >= 7), preserves K & row 3, blocks anchor drift', async () => {
  const engine = await importEsm('functions', '_lib', 'agKkFundEngine.js');

  const built = engine.buildAgKkSheetBatchUpdate({
    supplierCode: 'AG',
    rowWrites: [
      {
        rowIndex: 7,
        actualRowAG: ['2027-01-08', 'Phân bổ quỹ', 'TIMESDVL0127', '', '20000000', '', '20000000'],
        expectedAnchor: { date: '2027-01-08', orderCode: 'TIMESDVL0127', amountVnd: 20_000_000 },
        valuesHJ: ['Đã khớp', 'PC0010', 'OK'],
        valuesLM: ['ALLOC-001', 'STMT-889']
      }
    ]
  });
  assert.equal(built.ok, true);
  assert.equal(built.batchUpdatePayload.data.length, 2);
  assert.equal(built.batchUpdatePayload.data[0].range, "'ĐỐI SOÁT AG'!H7:J7");
  assert.deepEqual(built.batchUpdatePayload.data[0].values, [['Đã khớp', 'PC0010', 'OK']]);
  assert.equal(built.batchUpdatePayload.data[1].range, "'ĐỐI SOÁT AG'!L7:M7");
  assert.deepEqual(built.batchUpdatePayload.data[1].values, [['ALLOC-001', 'STMT-889']]);

  // Safety guard MUST reject merged H7:M7 (would touch protected col K!) and row < 7 (A3 / H6)
  assert.throws(
    () => engine.assertAgKkBatchUpdateSafety({ data: [{ range: "'ĐỐI SOÁT AG'!H7:M7", values: [['a', 'b', 'c', 'OVERWRITE_K', 'd', 'e']] }] }),
    (err) => err.code === 'FORBIDDEN_PROTECTED_COLUMN_WRITE'
  );
  assert.throws(
    () => engine.assertAgKkBatchUpdateSafety({ data: [{ range: "'ĐỐI SOÁT AG'!K7:K7", values: [['OVERWRITE_K']] }] }),
    (err) => err.code === 'FORBIDDEN_PROTECTED_COLUMN_WRITE'
  );
  assert.throws(
    () => engine.assertAgKkBatchUpdateSafety({ data: [{ range: "'ĐỐI SOÁT AG'!A3:A3", values: [['999']] }] }),
    (err) => err.code === 'FORBIDDEN_PROTECTED_ROW_WRITE'
  );
  assert.throws(
    () => engine.assertAgKkBatchUpdateSafety({ data: [{ range: "'ĐỐI SOÁT AG'!H6:J6", values: [['a', 'b', 'c']] }] }),
    (err) => err.code === 'FORBIDDEN_PROTECTED_ROW_WRITE'
  );

  // Pre-write anchor mismatch when row shifted -> 409 SHEET_ANCHOR_MISMATCH
  const drifted = engine.buildAgKkSheetBatchUpdate({
    supplierCode: 'AG',
    rowWrites: [
      {
        rowIndex: 7,
        actualRowAG: ['2027-01-09', 'Phân bổ quỹ', 'TIMESDVL9999', '', '9000000', '', '9000000'],
        expectedAnchor: { date: '2027-01-08', orderCode: 'TIMESDVL0127', amountVnd: 20_000_000 },
        valuesHJ: ['Đã khớp', 'PC0010', 'OK'],
        valuesLM: ['ALLOC-001', 'STMT-889']
      }
    ]
  });
  assert.equal(drifted.ok, false);
  assert.equal(drifted.status, 409);
  assert.equal(drifted.code, 'SHEET_ANCHOR_MISMATCH');
});

/* ============================================================================
 * 5. API INTEGRATION: FAIL-CLOSED LIVE 423 vs PILOT TEST, DUPLICATE OPENING 409, REPORT DEDUP, AG vs KK ISOLATION
 * ============================================================================ */

test('T29-M05 [5/9] API Live Fail-Closed 423 SUPPLIER_BANK_UNVERIFIED vs Pilot full flow, report re-import 0 duplicates, & AG/KK isolation', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const api = await importEsm('functions', 'api', 'ops-reconcile.js');
  const env = makeEnv();
  const mock = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);

  mock.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', {
    active: true,
    staffId: 'NV005',
    staffRole: 'accountant_general',
    role: 'accountant_general',
    name: 'Nguyễn Thị Lan Anh'
  });

  const nv005Jwt = await mintJwt(edgeAuth, {
    uid: 'uid-nv005',
    email: 'dieuhanh.timestravel@gmail.com',
    role: 'accountant_general'
  });

  // 1) LIVE + A4="CHƯA XÁC MINH" -> read returns 200 (liveWriteLocked=true), write returns 423 SUPPLIER_BANK_UNVERIFIED
  mock.setDoc('ops_system_config/default', { activeDataEnv: 'live', reconcile2027SheetId: AGKK_SHEET_ID });

  const liveReadRes = await api.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'get_agkk_fund_ledger',
      supplierCode: 'AG',
      period: '2027-01',
      dataEnv: 'live',
      sheetA4Text: 'STK pháp nhân: CHƯA XÁC MINH'
    }),
    env,
    fetcher: mock.fetcher
  });
  assert.equal(liveReadRes.status, 200);
  const liveReadJson = await liveReadRes.json();
  assert.equal(liveReadJson.bankVerification.liveWriteLocked, true);
  assert.equal(liveReadJson.canMutate, false);
  assert.equal(liveReadJson.supplier.gid, 2026122303);
  assert.ok(liveReadJson.supplier.sheetUrl.includes('gid=2026122303'));

  const liveWriteRes = await api.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'submit_agkk_transaction',
      supplierCode: 'AG',
      period: '2027-01',
      dataEnv: 'live',
      txType: 'TOPUP',
      amountVnd: 100_000_000,
      sheetA4Text: 'STK pháp nhân: CHƯA XÁC MINH'
    }),
    env,
    fetcher: mock.fetcher
  });
  assert.equal(liveWriteRes.status, 423);
  const liveWriteJson = await liveWriteRes.json();
  assert.equal(liveWriteJson.error, 'SUPPLIER_BANK_UNVERIFIED');

  // 2) PILOT + A4="CHƯA XÁC MINH" -> allows full business testing!
  mock.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', reconcile2027SheetId: AGKK_SHEET_ID });

  // Opening balance 20tr
  const rOb1 = await api.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'submit_agkk_transaction',
      supplierCode: 'AG',
      period: '2027-01',
      txType: 'OPENING_BALANCE',
      txDate: '2027-01-01',
      amountVnd: 20_000_000,
      clientRequestId: 'ob-ag-1',
      sheetA4Text: 'CHƯA XÁC MINH'
    }),
    env,
    fetcher: mock.fetcher
  });
  assert.equal(rOb1.status, 200);

  // 2nd opening balance on same AG -> 409 DUPLICATE_OPENING_BALANCE_ROW
  const rOb2 = await api.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'submit_agkk_transaction',
      supplierCode: 'AG',
      period: '2027-01',
      txType: 'OPENING_BALANCE',
      txDate: '2027-01-02',
      amountVnd: 10_000_000,
      clientRequestId: 'ob-ag-2'
    }),
    env,
    fetcher: mock.fetcher
  });
  assert.equal(rOb2.status, 409);
  assert.equal((await rOb2.json()).error, 'DUPLICATE_OPENING_BALANCE_ROW');

  // Topup 100tr + Allocate 20tr & 15tr + Refund allocation 5tr + Supplier refund 10tr -> 80tr
  await api.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'submit_agkk_transaction',
      supplierCode: 'AG',
      period: '2027-01',
      txType: 'TOPUP',
      txDate: '2027-01-05',
      amountVnd: 100_000_000,
      clientRequestId: 'topup-ag-1'
    }),
    env,
    fetcher: mock.fetcher
  });
  await api.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'submit_agkk_transaction',
      supplierCode: 'AG',
      period: '2027-01',
      txType: 'ALLOCATE',
      txDate: '2027-01-08',
      allocations: [
        { orderCode: 'TIMESDVL0127', amountVnd: 20_000_000, pcVoucherNo: 'PC0010' },
        { orderCode: 'TIMESDVL0128', amountVnd: 15_000_000, pcVoucherNo: 'PC0010' }
      ],
      clientRequestId: 'alloc-ag-1'
    }),
    env,
    fetcher: mock.fetcher
  });
  await api.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'submit_agkk_transaction',
      supplierCode: 'AG',
      period: '2027-01',
      txType: 'REFUND_ALLOCATION',
      txDate: '2027-01-15',
      amountVnd: 5_000_000,
      orderCode: 'TIMESDVL0128',
      clientRequestId: 'refalloc-ag-1'
    }),
    env,
    fetcher: mock.fetcher
  });
  await api.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'submit_agkk_transaction',
      supplierCode: 'AG',
      period: '2027-01',
      txType: 'SUPPLIER_REFUND',
      txDate: '2027-01-16',
      amountVnd: 10_000_000,
      bankStatementCreditMatched: true,
      clientRequestId: 'supref-ag-1'
    }),
    env,
    fetcher: mock.fetcher
  });

  // Import supplier report TWICE -> 2nd time imports 0 rows, skips 2 duplicates!
  const reportPayload = {
    action: 'import_agkk_supplier_report',
    supplierCode: 'AG',
    period: '2027-01',
    reportedBalanceVnd: 79_000_000,
    rows: [
      { orderCode: 'TIMESDVL0127', amountVnd: 20_000_000, txDate: '2027-01-08' },
      { orderCode: 'TIMESDVL0327', amountVnd: 1_000_000, txDate: '2027-01-12' }
    ]
  };
  const rImp1 = await api.onRequestPost({ request: makeReq(nv005Jwt, reportPayload), env, fetcher: mock.fetcher });
  assert.equal(rImp1.status, 200);
  const jImp1 = await rImp1.json();
  assert.equal(jImp1.importedCount, 2);
  assert.equal(jImp1.skippedDuplicates, 0);
  assert.equal(jImp1.summary.closingBalanceVnd, 80_000_000);
  assert.equal(jImp1.summary.supplierReportedBalanceVnd, 79_000_000);
  assert.equal(jImp1.summary.balanceDiffVnd, 1_000_000);

  const rImp2 = await api.onRequestPost({ request: makeReq(nv005Jwt, reportPayload), env, fetcher: mock.fetcher });
  assert.equal(rImp2.status, 200);
  const jImp2 = await rImp2.json();
  assert.equal(jImp2.importedCount, 0, 'Re-importing identical supplier report must insert 0 duplicates');
  assert.equal(jImp2.skippedDuplicates, 2);
  assert.equal(jImp2.totalReportRows, 2);

  // KK ledger must be 100% isolated (empty) & point to gid=2026122304!
  const kkRes = await api.onRequestPost({
    request: makeReq(nv005Jwt, { action: 'get_agkk_fund_ledger', supplierCode: 'KK', period: '2027-01' }),
    env,
    fetcher: mock.fetcher
  });
  assert.equal(kkRes.status, 200);
  const kkJson = await kkRes.json();
  assert.equal(kkJson.hasData, false);
  assert.equal(kkJson.summary.closingBalanceVnd, null);
  assert.equal(kkJson.supplier.gid, 2026122304);
  assert.ok(kkJson.supplier.sheetUrl.includes('gid=2026122304'));
});

/* ============================================================================
 * 6. API RECONCILE SHEET WRITE-BACK: ONLY H:J & L:M, ANCHOR CHECK, DEDUP KEY
 * ============================================================================ */

test('T29-M05 [6/9] API reconcile_agkk_sheet pushes ONLY 2 disjoint ranges H:J & L:M (row >= 7), protects K, blocks anchor drift & dup key', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const api = await importEsm('functions', 'api', 'ops-reconcile.js');
  const env = makeEnv();
  const mock = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);

  mock.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', reconcile2027SheetId: AGKK_SHEET_ID });
  mock.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', {
    active: true,
    staffId: 'NV005',
    staffRole: 'accountant_general',
    name: 'Nguyễn Thị Lan Anh'
  });

  const nv005Jwt = await mintJwt(edgeAuth, {
    uid: 'uid-nv005',
    email: 'dieuhanh.timestravel@gmail.com',
    role: 'accountant_general'
  });

  const sheetSnapshotRows = [
    ['ĐỐI SOÁT AG'],
    ['Số dư đầu kỳ', 'Nạp quỹ', 'Trừ quỹ'],
    ['=SUM(G7:G500)'],
    ['STK: CHƯA XÁC MINH'],
    [],
    ['Ngày', 'Nghiệp vụ', 'Mã đơn', 'Nạp', 'Trừ', 'Hoàn', 'Số tiền', 'Trạng thái web', 'Mã PC', 'Kiểm tra', 'Ghi chú', 'ID phân bổ', 'Mã dòng sao kê'],
    ['2027-01-01', 'Số dư đầu kỳ', '', '', '', '', '20000000', '', '', '', 'Giữ nguyên ghi chú K7', '', ''],
    ['2027-01-08', 'Phân bổ quỹ', 'TIMESDVL0127', '', '20000000', '', '20000000', '', '', '', 'Ghi chú tay của KT K8', '', ''],
    ['2027-01-09', 'Phân bổ quỹ', 'TIMESDVL0128', '', '15000000', '', '15000000', 'Đã khớp', 'PC0010', 'OK', 'K9', 'ALLOC-EXISTING', 'STMT-EXISTING']
  ];

  // Live write to Google Sheets API via values:batchUpdate on Pilot
  const pushRes = await api.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'reconcile_agkk_sheet',
      supplierCode: 'AG',
      sheetSnapshotRows,
      rows: [
        {
          rowIndex: 8,
          expectedAnchor: { date: '2027-01-08', orderCode: 'TIMESDVL0127', amountVnd: 20_000_000 },
          valuesHJ: ['Đã khớp', 'PC0010', 'OK'],
          valuesLM: ['ALLOC-008', 'STMT-008']
        }
      ]
    }),
    env,
    fetcher: mock.fetcher
  });
  assert.equal(pushRes.status, 200);
  const pushJson = await pushRes.json();
  assert.equal(pushJson.pushed, true);
  assert.equal(mock.sheetRequests.length, 1);
  assert.ok(mock.sheetRequests[0].url.includes('/values:batchUpdate'));
  const sentData = mock.sheetRequests[0].body.data;
  assert.equal(sentData.length, 2);
  assert.equal(sentData[0].range, "'ĐỐI SOÁT AG'!H8:J8");
  assert.equal(sentData[1].range, "'ĐỐI SOÁT AG'!L8:M8");
  assert.equal(sentData.some((d) => d.range.includes('K')), false, 'Column K must NEVER be touched');

  // Duplicate sync key (Col L + Col M already on row 9) -> 409 DUPLICATE_AGKK_SYNC_KEY
  const dupKeyRes = await api.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'reconcile_agkk_sheet',
      supplierCode: 'AG',
      sheetSnapshotRows,
      rows: [
        {
          rowIndex: 8,
          expectedAnchor: { date: '2027-01-08', orderCode: 'TIMESDVL0127', amountVnd: 20_000_000 },
          valuesHJ: ['Đã khớp', 'PC0010', 'OK'],
          valuesLM: ['ALLOC-EXISTING', 'STMT-EXISTING']
        }
      ]
    }),
    env,
    fetcher: mock.fetcher
  });
  assert.equal(dupKeyRes.status, 409);
  assert.equal((await dupKeyRes.json()).error, 'DUPLICATE_AGKK_SYNC_KEY');
});

/* ============================================================================
 * 7. RBAC: SALES 403, NV006/NV007 403, READ-ONLY VIEWER 403 ON WRITE, NV005 & FOUNDER OK
 * ============================================================================ */

test('T29-M05 [7/9] RBAC: Sales 403, NV006/NV007 403, read-only persona 403 on write, NV005 & Founder OK', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const api = await importEsm('functions', 'api', 'ops-reconcile.js');
  const env = makeEnv();
  const mock = makeMockPlatform(edgeAuth, SHARED_RSA.pubJwk);

  mock.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', reconcile2027SheetId: AGKK_SHEET_ID });
  mock.setDoc('portal_admins/sales1@timestravel.vn', { active: true, staffId: 'NV010', staffRole: 'sales', role: 'sales' });
  mock.setDoc('portal_admins/thue@timestravel.vn', { active: true, staffId: 'NV006', staffRole: 'accountant_tax', role: 'accountant_tax' });
  mock.setDoc('portal_admins/thanhtoan@timestravel.vn', { active: true, staffId: 'NV007', staffRole: 'accountant_payment', role: 'accountant_payment' });
  mock.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', { active: true, staffId: 'NV005', staffRole: 'accountant_general', role: 'accountant_general' });
  mock.setDoc('portal_admins/book.timestravel@gmail.com', { active: true, staffId: 'NV001', staffRole: 'super_admin', role: 'super_admin' });

  const salesJwt = await mintJwt(edgeAuth, { uid: 'uid-sales', email: 'sales1@timestravel.vn', role: 'sales' });
  const taxJwt = await mintJwt(edgeAuth, { uid: 'uid-nv006', email: 'thue@timestravel.vn', role: 'accountant_tax' });
  const payJwt = await mintJwt(edgeAuth, { uid: 'uid-nv007', email: 'thanhtoan@timestravel.vn', role: 'accountant_payment' });
  const nv005Jwt = await mintJwt(edgeAuth, { uid: 'uid-nv005', email: 'dieuhanh.timestravel@gmail.com', role: 'accountant_general' });
  const founderJwt = await mintJwt(edgeAuth, { uid: 'uid-founder', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true });

  // Sales blocked 403 on read & write
  const salesRead = await api.onRequestPost({
    request: makeReq(salesJwt, { action: 'get_agkk_fund_ledger', supplierCode: 'AG', period: '2027-01' }),
    env,
    fetcher: mock.fetcher
  });
  assert.equal(salesRead.status, 403);

  // NV006 & NV007 blocked 403
  const taxRead = await api.onRequestPost({
    request: makeReq(taxJwt, { action: 'get_agkk_fund_ledger', supplierCode: 'AG', period: '2027-01' }),
    env,
    fetcher: mock.fetcher
  });
  assert.equal(taxRead.status, 403);

  const payRead = await api.onRequestPost({
    request: makeReq(payJwt, { action: 'get_agkk_fund_ledger', supplierCode: 'AG', period: '2027-01' }),
    env,
    fetcher: mock.fetcher
  });
  assert.equal(payRead.status, 403);

  // Read-only persona (without X-TT-Pilot-Test-Mode: interactive) -> read 200 (canMutate=false), write 403!
  const roRead = await api.onRequestPost({
    request: makeReq(founderJwt, { action: 'get_agkk_fund_ledger', supplierCode: 'AG', period: '2027-01' }, { 'X-TT-Pilot-Persona': 'accountant' }),
    env,
    fetcher: mock.fetcher
  });
  assert.equal(roRead.status, 200);
  assert.equal((await roRead.json()).canMutate, false);

  const roWrite = await api.onRequestPost({
    request: makeReq(founderJwt, {
      action: 'submit_agkk_transaction',
      supplierCode: 'AG',
      period: '2027-01',
      txType: 'TOPUP',
      amountVnd: 1_000_000
    }, { 'X-TT-Pilot-Persona': 'accountant' }),
    env,
    fetcher: mock.fetcher
  });
  assert.equal(roWrite.status, 403);

  // NV005 & Founder can read and write on Pilot
  const nv005Write = await api.onRequestPost({
    request: makeReq(nv005Jwt, {
      action: 'submit_agkk_transaction',
      supplierCode: 'AG',
      period: '2027-01',
      txType: 'TOPUP',
      amountVnd: 5_000_000,
      clientRequestId: 'rbac-nv005'
    }),
    env,
    fetcher: mock.fetcher
  });
  assert.equal(nv005Write.status, 200);

  const founderWrite = await api.onRequestPost({
    request: makeReq(founderJwt, {
      action: 'submit_agkk_transaction',
      supplierCode: 'KK',
      period: '2027-01',
      txType: 'TOPUP',
      amountVnd: 8_000_000,
      clientRequestId: 'rbac-founder'
    }),
    env,
    fetcher: mock.fetcher
  });
  assert.equal(founderWrite.status, 200);
});

/* ============================================================================
 * 8. UI 1-SCREEN 2-TAB M05-01 & M05-02 IN OpsSuppliersView.js
 * ============================================================================ */

test('T29-M05 [8/9] OpsSuppliersView 1-screen 2-tab M05-01/M05-02: fixed 7 metrics, in-place tab switch, AG/KK gids, live bank banner, 0 DỮ LIỆU MINH HỌA', () => withDom(async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  const ledgerCalls = [];
  const fixturesBySupplier = {
    AG: {
      ok: true,
      dataEnv: 'pilot',
      hasData: true,
      supplier: {
        code: 'AG',
        shortLabel: 'AG · Thế Giới Vé Rẻ',
        name: 'Thế Giới Vé Rẻ',
        tabName: 'ĐỐI SOÁT AG',
        gid: 2026122303,
        sheetId: AGKK_SHEET_ID,
        sheetUrl: `https://docs.google.com/spreadsheets/d/${AGKK_SHEET_ID}/edit#gid=2026122303`
      },
      period: '2027-01',
      summary: {
        openingBalanceVnd: 20_000_000,
        topupVnd: 100_000_000,
        allocatedVnd: 35_000_000,
        refundAllocationVnd: 5_000_000,
        supplierRefundVnd: 10_000_000,
        netAdjustmentVnd: 0,
        closingBalanceVnd: 80_000_000,
        supplierReportedBalanceVnd: 79_000_000,
        balanceDiffVnd: 1_000_000,
        pendingReconcileCount: 1,
        matchedReconcileCount: 1
      },
      bankVerification: {
        isBankUnverified: true,
        liveWriteLocked: false,
        warningMessage: 'STK AG chưa xác minh — đang chạy kiểm thử trên Pilot.'
      },
      canMutate: true,
      canMutateRole: true,
      transactions: [
        { id: 'tx3', txType: 'SUPPLIER_REFUND', txLabel: 'NCC hoàn tiền', txDate: '2027-01-16', amountVnd: 10_000_000, signedAmountVnd: -10_000_000, note: 'Đã khớp sao kê' },
        { id: 'tx2', txType: 'REFUND_ALLOCATION', txLabel: 'Hoàn phân bổ', txDate: '2027-01-15', amountVnd: 5_000_000, signedAmountVnd: 5_000_000, orderCode: 'TIMESDVL0127', note: 'Theo mã đơn nội bộ' },
        { id: 'tx1', txType: 'ALLOCATE', txLabel: 'Phân bổ quỹ', txDate: '2027-01-08', amountVnd: 35_000_000, signedAmountVnd: -35_000_000, orderCodes: ['TIMESDVL0127', 'TIMESDVL0128'], pcVoucherNo: 'PC0010', note: '2 đơn đã duyệt' }
      ],
      reconcileItems: [
        { orderCode: 'TIMESDVL0327', timesRecordedVnd: null, supplierReportedVnd: 1_000_000, diffVnd: -1_000_000, status: 'PENDING_REVIEW', statusLabel: 'Chờ xử lý' },
        { orderCode: 'TIMESDVL0127', timesRecordedVnd: 20_000_000, supplierReportedVnd: 20_000_000, diffVnd: 0, status: 'MATCHED', statusLabel: 'Đã khớp' }
      ],
      reconcileCounts: { total: 2, matched: 1, pending: 1 }
    },
    KK: {
      ok: true,
      dataEnv: 'live',
      hasData: false,
      emptyStateLabel: 'Chưa có dữ liệu',
      supplier: {
        code: 'KK',
        shortLabel: 'KK · KKday',
        name: 'KKday',
        tabName: 'ĐỐI SOÁT KK',
        gid: 2026122304,
        sheetId: AGKK_SHEET_ID,
        sheetUrl: `https://docs.google.com/spreadsheets/d/${AGKK_SHEET_ID}/edit#gid=2026122304`
      },
      period: '2027-01',
      summary: {
        openingBalanceVnd: null,
        topupVnd: null,
        allocatedVnd: null,
        refundAllocationVnd: null,
        supplierRefundVnd: null,
        netAdjustmentVnd: null,
        closingBalanceVnd: null,
        supplierReportedBalanceVnd: null,
        balanceDiffVnd: null,
        pendingReconcileCount: 0,
        matchedReconcileCount: 0
      },
      bankVerification: {
        isBankUnverified: true,
        liveWriteLocked: true,
        warningMessage: 'STK của KK · KKday chưa được xác minh — Live đang khóa ghi sổ thật (chỉ cho xem).'
      },
      canMutate: false,
      canMutateRole: true,
      transactions: [],
      reconcileItems: [],
      reconcileCounts: { total: 0, matched: 0, pending: 0 }
    }
  };

  const client = {
    async listSuppliers() { return { ok: true, suppliers: [] }; },
    async listSupplierFunds() { return { ok: true, funds: [] }; },
    async listCommitPoolContracts() { return { ok: true, contracts: [] }; },
    async listSupplierVouchers() { return { ok: true, vouchers: [] }; },
    async getAgKkFundLedger(payload) {
      ledgerCalls.push(payload);
      return structuredClone(fixturesBySupplier[payload.supplierCode || 'AG']);
    }
  };

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { email: 'dieuhanh.timestravel@gmail.com', staffId: 'NV005', staffRole: 'accountant_general', isStrictAccountant: true, isAccountant: true, canSeeActualPaid: true },
    client,
    onToast() {}
  }, { mode: 'fund_voucher', fundTab: 'money_fund', agkkMode: true, agkkSupplier: 'AG', agkkPeriod: '2027-01' });

  const screen = await waitFor(() => host.querySelector('[data-agkk-screen="true"]'), { label: 'AG/KK screen' });
  await waitFor(() => screen.querySelector('[data-agkk-metric="closing"]')?.textContent === '80.000.000đ', { label: '80tr summary loaded' });

  // Zero "DỮ LIỆU MINH HỌA"
  assert.equal(screen.textContent.includes('DỮ LIỆU MINH HỌA'), false);

  // 7 metrics on M05-01
  assert.equal(screen.querySelector('[data-agkk-metric="closing"]').textContent, '80.000.000đ');
  assert.equal(screen.querySelector('[data-agkk-metric="opening"]').textContent, '20.000.000đ');
  assert.equal(screen.querySelector('[data-agkk-metric="topup"]').textContent, '100.000.000đ');
  assert.equal(screen.querySelector('[data-agkk-metric="allocated"]').textContent, '35.000.000đ');
  assert.equal(screen.querySelector('[data-agkk-metric="refund_allocation"]').textContent, '5.000.000đ');
  assert.equal(screen.querySelector('[data-agkk-metric="supplier_refund"]').textContent, '10.000.000đ');
  assert.equal(screen.querySelector('[data-agkk-metric="net_adjustment"]').textContent, '0đ');

  // 4 history action buttons
  assert.ok(screen.querySelector('[data-agkk-action="topup"]'));
  assert.ok(screen.querySelector('[data-agkk-action="allocate"]'));
  assert.ok(screen.querySelector('[data-agkk-action="refund_allocation"]'));
  assert.ok(screen.querySelector('[data-agkk-action="supplier_refund"]'));

  // Signed amounts (+ / −) and Detail modal opens Adjustment button
  const txList = screen.querySelector('[data-agkk-tx-list="true"]');
  assert.ok(txList.textContent.includes('−10.000.000đ'));
  assert.ok(txList.textContent.includes('+5.000.000đ'));
  assert.ok(txList.textContent.includes('−35.000.000đ'));

  screen.querySelector('[data-agkk-tx-detail="tx1"]').click();
  const detModal = await waitFor(() => doc.querySelector('[data-agkk-modal="tx-detail"]'), { label: 'tx detail modal' });
  assert.ok(detModal.textContent.includes('PC0010'));
  assert.ok(detModal.querySelector('[data-agkk-action="open-adjustment"]'), 'Adjustment button revealed inside detail modal');
  doc.querySelector('[data-sup-modal-close="true"]').click();

  // Switch in-place to Tab 2: Đối soát NCC (M05-02)
  host.querySelector('[data-agkk-tab="reconcile"]').click();
  const recPanel = await waitFor(() => host.querySelector('[data-agkk-tab-panel="reconcile"]'), { label: 'M05-02 reconcile tab' });
  // Summary stays fixed at 80tr!
  assert.equal(host.querySelector('[data-agkk-metric="closing"]').textContent, '80.000.000đ');
  assert.equal(recPanel.querySelector('[data-agkk-metric="supplier_reported_balance"]').textContent, '79.000.000đ');
  assert.equal(recPanel.querySelector('[data-agkk-metric="balance_diff"]').textContent, '1.000.000đ');
  assert.ok(recPanel.querySelector('[data-agkk-pending-count-note="true"]').textContent.includes('1 giao dịch cần kiểm tra'));
  const agSheetLink = recPanel.querySelector('[data-agkk-open-sheet="true"]');
  assert.ok(agSheetLink.getAttribute('href').includes('gid=2026122303'), 'AG must link to gid=2026122303');
  assert.ok(recPanel.textContent.includes('TIMESDVL0327'));
  assert.ok(recPanel.textContent.includes('Chưa ghi'));
  assert.ok(recPanel.textContent.includes('TIMESDVL0127'));
  assert.ok(recPanel.textContent.includes('Chưa ghi sổ khoản lệch đến khi xác nhận.'));

  // Switch supplier to KK · KKday while staying on Tab 2 (Đối soát NCC) -> empty state "—" + Live bank unverified banner + gid=2026122304!
  host.querySelector('[data-agkk-supplier="KK"]').click();
  await waitFor(() => host.querySelector('[data-agkk-screen="true"]')?.getAttribute('data-agkk-active-supplier') === 'KK'
    && host.querySelector('[data-agkk-metric="closing"]')?.textContent === '—', { label: 'KK empty state loaded' });
  assert.equal(host.querySelector('[data-agkk-screen="true"]').getAttribute('data-agkk-active-tab'), 'reconcile', 'Must keep active tab when switching AG/KK');
  assert.ok(host.querySelector('[data-agkk-empty-state="true"]').textContent.includes('Chưa có dữ liệu'));
  const liveBanner = host.querySelector('[data-agkk-bank-unverified-banner="true"]');
  assert.ok(liveBanner);
  assert.equal(liveBanner.getAttribute('data-live-locked'), 'true');
  assert.equal(host.querySelector('[data-agkk-action="import-report"]').disabled, true, 'Live write locked must disable import button');
  const kkSheetLink = host.querySelector('[data-agkk-open-sheet="true"]');
  assert.ok(kkSheetLink.getAttribute('href').includes('gid=2026122304'), 'KK must link to gid=2026122304');

  handle.destroy();
}));

/* ============================================================================
 * 9. HYGIENE: 0 EMOJI / 0 EXTERNAL CDN ON ALL OWNED PRODUCTION FILES
 * ============================================================================ */

test('T29-M05 [9/9] Hygiene: 0 Emoji & 0 external CDN across AG/KK owned production files', () => {
  const ownedProdFiles = [
    'functions/_lib/agKkFundEngine.js',
    'functions/api/ops-reconcile.js',
    'src/views/ops/OpsSuppliersView.js'
  ];
  for (const rel of ownedProdFiles) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Found disallowed emoji/pictograph in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Found disallowed external CDN URL in ${rel}`);
  }
});
