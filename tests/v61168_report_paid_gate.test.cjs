'use strict';

/**
 * Times Travel CTV v6.11.68 (w1-v68-report-paid-gate)
 * Verification Suite:
 *   TC01: Schema Gate (opsFinanceSchema.js) — BLOCKED_CASH_VOUCHER_STATUSES, isVerifiedBankCashVoucher,
 *         isVerifiedCashVoucher, isPartialPaidPaymentVoucher, getVerifiedVoucherCashAmountVnd,
 *         getUnpaidPaymentAmountVnd, resolveVerifiedPaymentOutflowEvents, computeThreeFinancialMetrics
 *   TC02: computeUnifiedSummaryReport — Unreconciled PC0001 (2,000d Cho chuyen / uncSent / Cho doi soat)
 *         stays ONLY in Con phai chi (0 thuc chi, 0 lo/lai thuc te, 0 dong tien), cross-month Dec->Jan,
 *         partial_paid single & multi-tx allocations/matchedPayments, bank re-import 1x idempotency
 *   TC03: All Report Paths (ops-reports.js) — handleFinanceDashboard Path A & B, handleExcelExportData,
 *         computeCanonicalPeriodMetrics, handleWorkspaceDashboard, handleRoleDashboardV696 (Founder/KTTH/KTTT)
 *   TC04: ops-vouchers.js — DNC submit bell label ('De nghi chi', never 'Binh luan'),
 *         executeDoubleLockedIssuePcForDnc & legacy create explicit unreconciled fields, tracking-only uncSent
 *   TC05: ADOS & AGM Guard + Desktop Compactness (>= 1024px ONLY) in OpsFinanceHubView.js & OpsCommissionView.js
 *   TC06: Strict Hygiene — ZERO Unicode Emoji & ZERO External CDN across all 6 owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const OWNED_FILES = [
  'functions/_lib/opsFinanceSchema.js',
  'functions/api/ops-reports.js',
  'functions/api/ops-vouchers.js',
  'src/views/ops/OpsFinanceHubView.js',
  'src/views/ops/OpsCommissionView.js',
  'tests/v61168_report_paid_gate.test.cjs'
];

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

const SHARED_RSA = (() => {
  const kid = 'kid-v61168-w1-paid-gate';
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid
  };
})();

async function mintJwt(edgeAuth, { uid, email, role = 'staff', isSuperAdmin = false }) {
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
    SHARED_RSA.pem,
    { kid: SHARED_RSA.kid }
  );
}

function makeEnv() {
  return {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: SHARED_RSA.pem
  };
}

function makeMockPlatform(edgeAuth) {
  const docs = new Map();
  let txSeq = 1;
  const docBase = 'projects/timestravelctv/databases/(default)/documents/';

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: `${docBase}${pathStr}`, fields, updateTime: '2026-12-31T08:00:00Z' };
  }

  function relPath(fullName) {
    const idx = fullName.indexOf('/documents/');
    return idx >= 0 ? fullName.slice(idx + '/documents/'.length) : fullName;
  }

  const fetcher = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = String(init.method || 'GET').toUpperCase();

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'sa_tok_v61168', expires_in: 3600 }), { status: 200 });
    }
    if (url.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ keys: [SHARED_RSA.pubJwk] }), { status: 200 });
    }
    if (url.endsWith(':beginTransaction')) {
      return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    }
    if (url.endsWith(':rollback')) {
      return new Response('{}', { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      const payload = JSON.parse(init.body || '{}');
      const rows = (payload.documents || []).map((dn) => {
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
      return new Response(
        JSON.stringify({ writeResults: (payload.writes || []).map(() => ({ updateTime: '2026-12-31T08:00:00Z' })) }),
        { status: 200 }
      );
    }
    if (url.endsWith(':runQuery')) {
      const payload = JSON.parse(init.body || '{}');
      const col = payload?.structuredQuery?.from?.[0]?.collectionId || '';
      const list = [];
      for (const [k, v] of docs.entries()) {
        if (k.startsWith(`${col}/`) && !k.slice(col.length + 1).includes('/')) {
          list.push({ document: toPayload(k, v) });
        }
      }
      return new Response(JSON.stringify(list.length ? list : [{}]), { status: 200 });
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
    setDoc(rel, data) { docs.set(rel, JSON.parse(JSON.stringify(data))); },
    getDoc(rel) { return docs.has(rel) ? JSON.parse(JSON.stringify(docs.get(rel))) : null; }
  };
}

// ============================================================================
// TC01: Schema Gate (opsFinanceSchema.js)
// ============================================================================
test('v6.11.68 [TC01] opsFinanceSchema.js: Reconciled-only PC gate, partial_paid actualPaidVnd, cross-month & computeThreeFinancialMetrics', async () => {
  const fin = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  for (const st of ['approved_pending_transfer', 'waiting_statement', 'transferred_waiting_statement', 'pending_transfer', 'pending_reconcile', 'waiting_reconcile', 'unpaid', 'transferred']) {
    assert.equal(fin.BLOCKED_CASH_VOUCHER_STATUSES.has(st), true, `BLOCKED_CASH_VOUCHER_STATUSES must include ${st}`);
  }

  // Unreconciled PC0001 variants MUST ALL return false
  const pcPendingTransfer = {
    voucherNo: 'PC0001',
    voucherType: 'PC',
    voucherScope: 'operating_expense',
    opexGroup: 'OPEX_OTHER',
    amount: 2000,
    approvedAmountVnd: 2000,
    actualPaidVnd: 0,
    remainingToPayVnd: 2000,
    voucherDate: '2026-12-28',
    createdAt: '2026-12-28T09:00:00Z',
    statementDate: '',
    status: 'approved_pending_transfer',
    disbursementStatus: 'approved_pending_transfer',
    waitingBankStatement: true,
    isReconciled: false,
    reconcileStatus: 'pending',
    isPaid: false,
    paymentStatus: 'unpaid',
    isVerified: false,
    verificationStatus: 'pending'
  };
  const pcWithUncSent = { ...pcPendingTransfer, uncSent: true, uncSentAt: '2026-12-28T10:00:00Z' };
  const pcWaitingReconcile = {
    ...pcPendingTransfer,
    status: 'transferred_waiting_statement',
    disbursementStatus: 'transferred_waiting_statement',
    waitingReconcile: true,
    transferredWaitingStatement: true
  };
  const pcBareUnreconciled = {
    voucherNo: 'PC0001',
    voucherType: 'PC',
    status: 'active',
    amount: 2000,
    voucherDate: '2026-12-28',
    createdAt: '2026-12-28T09:00:00Z'
  };

  for (const sample of [pcPendingTransfer, pcWithUncSent, pcWaitingReconcile, pcBareUnreconciled]) {
    assert.equal(fin.isVerifiedBankCashVoucher(sample), false, `isVerifiedBankCashVoucher must reject unreconciled PC: ${JSON.stringify(sample)}`);
    assert.equal(fin.isVerifiedCashVoucher(sample), false, `isVerifiedCashVoucher must reject unreconciled PC: ${JSON.stringify(sample)}`);
    assert.equal(fin.getVerifiedVoucherCashAmountVnd(sample), 0);
    assert.equal(fin.resolveVerifiedPaymentOutflowEvents(sample).length, 0);
    assert.equal(fin.getUnpaidPaymentAmountVnd(sample), 2000);
  }

  // Reconciled PC0001 (matched on bank statement in Jan 2027) -> PASSES
  const pcMatchedJan = {
    ...pcPendingTransfer,
    status: 'paid',
    disbursementStatus: 'matched_paid',
    waitingBankStatement: false,
    isReconciled: true,
    reconcileStatus: 'reconciled',
    isPaid: true,
    paymentStatus: 'paid',
    isVerified: true,
    verificationStatus: 'verified',
    actualPaidVnd: 2000,
    remainingToPayVnd: 0,
    linkedBankTxId: 'GD0009',
    statementDate: '2027-01-05'
  };
  assert.equal(fin.isVerifiedBankCashVoucher(pcMatchedJan), true);
  assert.equal(fin.isVerifiedCashVoucher(pcMatchedJan), true);
  assert.equal(fin.getVerifiedVoucherCashAmountVnd(pcMatchedJan), 2000);
  assert.equal(fin.getUnpaidPaymentAmountVnd(pcMatchedJan), 0);
  const matchedEvs = fin.resolveVerifiedPaymentOutflowEvents(pcMatchedJan);
  assert.equal(matchedEvs.length, 1);
  assert.equal(matchedEvs[0].statementDate, '2027-01-05');
  assert.equal(matchedEvs[0].amountVnd, 2000);

  // Partial-paid PC -> allows ONLY actualPaidVnd (4M of 10M), remaining 6M stays unpaid
  const pcPartial = {
    voucherNo: 'PC0002',
    voucherType: 'PC',
    voucherScope: 'operating_expense',
    opexGroup: 'OPEX_OFFICE',
    amount: 10000000,
    actualPaidVnd: 4000000,
    remainingToPayVnd: 6000000,
    status: 'partial_paid',
    disbursementStatus: 'partial_paid',
    waitingBankStatement: true,
    linkedBankTxId: 'GD0010',
    statementDate: '2027-01-10',
    isVerified: true,
    verificationStatus: 'verified'
  };
  assert.equal(fin.isPartialPaidPaymentVoucher(pcPartial), true);
  assert.equal(fin.isVerifiedBankCashVoucher(pcPartial), true);
  assert.equal(fin.isVerifiedCashVoucher(pcPartial), true);
  assert.equal(fin.getVerifiedVoucherCashAmountVnd(pcPartial), 4000000);
  assert.equal(fin.getUnpaidPaymentAmountVnd(pcPartial), 6000000);

  // computeThreeFinancialMetrics: unreconciled PC0001 contributes 0 OPEX; partial_paid contributes ONLY 4M
  const mUnrec = fin.computeThreeFinancialMetrics([], [pcPendingTransfer, pcWithUncSent, pcWaitingReconcile], {});
  assert.equal(mUnrec.operatingExpenseTotal, 0, 'Unreconciled PCs must contribute 0 operatingExpenseTotal');
  const mPartial = fin.computeThreeFinancialMetrics([], [pcPendingTransfer, pcPartial], {});
  assert.equal(mPartial.operatingExpenseTotal, 4000000, 'Partial-paid PC must contribute ONLY actualPaidVnd (4M, not 10M)');
});

// ============================================================================
// TC02: computeUnifiedSummaryReport — PC0001, uncSent, Cho doi soat, Cross-Month, Partial-Paid, Idempotency
// ============================================================================
test('v6.11.68 [TC02] computeUnifiedSummaryReport: Unreconciled PC0001 -> 0 thuc chi/0 P&L/2k con chi, Cross-Month Dec->Jan, Partial-Paid & Re-import 1x', async () => {
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');
  const byId = (rep, id) => rep.groups.find((g) => g.id === id);
  const subByKey = (g, k) => g.subRows.find((s) => s.key === k);

  // 1. Unreconciled PC0001 (2,000d Cho chuyen) in Dec 2026
  const pcPending = {
    voucherId: 'PC0001',
    voucherNo: 'PC0001',
    voucherType: 'PC',
    direction: 'OUT',
    voucherScope: 'operating_expense',
    opexGroup: 'OPEX_OFFICE',
    reconcileCategory30: 'VAN_PHONG_DICH_VU',
    branchCode: 'VPPT',
    amount: 2000,
    actualPaidVnd: 0,
    remainingToPayVnd: 2000,
    voucherDate: '2026-12-28',
    createdAt: '2026-12-28T09:00:00Z',
    statementDate: '',
    status: 'approved_pending_transfer',
    disbursementStatus: 'approved_pending_transfer',
    waitingBankStatement: true,
    isReconciled: false,
    reconcileStatus: 'pending',
    isPaid: false,
    paymentStatus: 'unpaid',
    isVerified: false,
    verificationStatus: 'pending',
    accountGroup: 'COMPANY_BANK'
  };

  for (const [label, pcVariant] of [
    ['Cho chuyen', pcPending],
    ['uncSent: true checkbox', { ...pcPending, uncSent: true, uncSentAt: '2026-12-28T10:00:00Z' }],
    ['Cho doi soat', { ...pcPending, status: 'transferred_waiting_statement', disbursementStatus: 'transferred_waiting_statement', waitingReconcile: true, transferredWaitingStatement: true }]
  ]) {
    const rep = reportsMod.computeUnifiedSummaryReport({
      periodType: 'month',
      periodKey: '2026-12',
      office: 'ALL',
      mode: 'actual',
      orders: [],
      vouchers: [pcVariant]
    });
    assert.equal(subByKey(byId(rep, 'GROUP_II_COSTS'), 'paid').actual.TOTAL, 0, `${label}: Da chi MUST be 0`);
    assert.equal(subByKey(byId(rep, 'GROUP_II_COSTS'), 'remaining_payable').actual.TOTAL, 2000, `${label}: Con phai chi MUST be 2,000`);
    assert.equal(rep.kpi.actual.paidVnd, 0, `${label}: KPI paidVnd MUST be 0`);
    assert.equal(rep.kpi.actual.companyNetProfitLossVnd, 0, `${label}: Lo/Lai thuc te MUST be 0 (NEVER -2,000)`);
    assert.equal(byId(rep, 'GROUP_VII_COMPANY_NET_PL').actual.TOTAL, 0, `${label}: Group VII actual MUST be 0`);
    assert.equal(rep.cashflowByAccount.total.outVnd, 0, `${label}: Dong tien chi MUST be 0`);
  }

  // Also test CHI_PHI_KHAC (Group VI) unreconciled PC -> 0 actual Group VI, 0 actual P&L, 2,000 Con phai chi!
  const pcOtherUnrec = { ...pcPending, voucherNo: 'PC0009', voucherId: 'PC0009', opexGroup: 'OPEX_OTHER', reconcileCategory30: 'CHI_PHI_KHAC' };
  const repOtherUnrec = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2026-12',
    office: 'ALL',
    mode: 'actual',
    orders: [],
    vouchers: [pcOtherUnrec]
  });
  assert.equal(byId(repOtherUnrec, 'GROUP_VI_OTHER_COSTS').actual.TOTAL, 0);
  assert.equal(subByKey(byId(repOtherUnrec, 'GROUP_II_COSTS'), 'remaining_payable').actual.TOTAL, 2000);
  assert.equal(repOtherUnrec.kpi.actual.companyNetProfitLossVnd, 0);

  // 2. Cross-month attribution: Approved in Dec (2026-12-28), matched on bank statement in Jan (2027-01-05)
  const pcMatchedJan = {
    ...pcPending,
    status: 'paid',
    disbursementStatus: 'matched_paid',
    waitingBankStatement: false,
    isReconciled: true,
    reconcileStatus: 'reconciled',
    isPaid: true,
    paymentStatus: 'paid',
    isVerified: true,
    verificationStatus: 'verified',
    actualPaidVnd: 2000,
    remainingToPayVnd: 0,
    linkedBankTxId: 'GD_JAN_01',
    txFingerprint: 'FP_JAN_01',
    statementDate: '2027-01-05'
  };

  const repDec = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2026-12',
    office: 'ALL',
    mode: 'actual',
    orders: [],
    vouchers: [pcMatchedJan]
  });
  assert.equal(repDec.kpi.actual.paidVnd, 0, 'Dec Thuc chi MUST be 0 when statementDate is Jan');
  assert.equal(repDec.kpi.actual.companyNetProfitLossVnd, 0, 'Dec Lo/Lai thuc te MUST be 0');
  assert.equal(repDec.cashflowByAccount.total.outVnd, 0, 'Dec Dong tien chi MUST be 0');
  assert.equal(subByKey(byId(repDec, 'GROUP_II_COSTS'), 'remaining_payable').actual.TOTAL, 2000, 'Dec Con phai chi = 2,000 before Jan statement match');

  const repJan = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    office: 'ALL',
    mode: 'actual',
    orders: [],
    vouchers: [pcMatchedJan]
  });
  assert.equal(repJan.kpi.actual.paidVnd, 2000, 'Jan Thuc chi MUST be 2,000 on statementDate Jan');
  assert.equal(repJan.kpi.actual.companyNetProfitLossVnd, -2000, 'Jan Lo/Lai thuc te MUST be -2,000');
  assert.equal(repJan.cashflowByAccount.total.outVnd, 2000, 'Jan Dong tien chi MUST be 2,000');
  assert.equal(subByKey(byId(repJan, 'GROUP_II_COSTS'), 'remaining_payable').actual.TOTAL, 0, 'Jan Con phai chi = 0 after full match');

  // 3. Partial-paid multi-tx split across Dec (4M) + Jan (3M) out of 10M total, WITH re-imported duplicate allocation!
  const pcPartialMulti = {
    voucherId: 'PC0050',
    voucherNo: 'PC0050',
    voucherType: 'PC',
    direction: 'OUT',
    voucherScope: 'operating_expense',
    opexGroup: 'OPEX_OFFICE',
    reconcileCategory30: 'THUE_VAN_PHONG',
    branchCode: 'VPHN',
    amount: 10000000,
    actualPaidVnd: 7000000,
    remainingToPayVnd: 3000000,
    voucherDate: '2026-12-20',
    createdAt: '2026-12-20T08:00:00Z',
    statementDate: '2027-01-05',
    status: 'partial_paid',
    disbursementStatus: 'partial_paid',
    waitingBankStatement: true,
    linkedBankTxId: 'GD_P2',
    isVerified: true,
    verificationStatus: 'verified',
    accountGroup: 'COMPANY_BANK'
  };
  const paymentAllocations = [
    { allocationId: 'A1', voucherNo: 'PC0050', direction: 'OUT', status: 'ACTIVE', amount: 4000000, txDate: '2026-12-28', txId: 'GD_P1', txFingerprint: 'FP_P1', fundAccountGroup: 'COMPANY_BANK' },
    // Duplicate re-imported bank statement row with same txFingerprint -> MUST be deduplicated 1x!
    { allocationId: 'A1_DUP', voucherNo: 'PC0050', direction: 'OUT', status: 'ACTIVE', amount: 4000000, txDate: '2026-12-28', txId: 'GD_P1_REIMP', txFingerprint: 'FP_P1', fundAccountGroup: 'COMPANY_BANK' },
    { allocationId: 'A2', voucherNo: 'PC0050', direction: 'OUT', status: 'ACTIVE', amount: 3000000, txDate: '2027-01-05', txId: 'GD_P2', txFingerprint: 'FP_P2', fundAccountGroup: 'PL_ACCOUNT' }
  ];

  // Also pass duplicate pcPartialMulti in vouchers array to verify voucher-level idempotency!
  const repPartDec = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2026-12',
    office: 'ALL',
    mode: 'actual',
    orders: [],
    vouchers: [pcPartialMulti, { ...pcPartialMulti }],
    paymentAllocations
  });
  assert.equal(repPartDec.kpi.actual.paidVnd, 4000000, 'Dec partial_paid = 4M (1x idempotent despite re-import)');
  assert.equal(subByKey(byId(repPartDec, 'GROUP_II_COSTS'), 'remaining_payable').actual.TOTAL, 6000000, 'Dec remaining = 6M (10M - 4M)');
  assert.equal(repPartDec.cashflowByAccount.byAccount.COMPANY_BANK.outVnd, 4000000);
  assert.equal(repPartDec.kpi.actual.companyNetProfitLossVnd, -4000000);

  const repPartJan = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    office: 'ALL',
    mode: 'actual',
    orders: [],
    vouchers: [pcPartialMulti],
    paymentAllocations
  });
  assert.equal(repPartJan.kpi.actual.paidVnd, 3000000, 'Jan partial_paid = 3M');
  assert.equal(subByKey(byId(repPartJan, 'GROUP_II_COSTS'), 'remaining_payable').actual.TOTAL, 3000000, 'Jan remaining = 3M (10M - 7M)');
  assert.equal(repPartJan.cashflowByAccount.byAccount.PL_ACCOUNT.outVnd, 3000000);
  assert.equal(repPartJan.kpi.actual.companyNetProfitLossVnd, -3000000);
});

// ============================================================================
// TC03: All Other Report Paths in ops-reports.js (Finance Dashboard, Excel, Canonical, Workspace, Role Dashboard)
// ============================================================================
test('v6.11.68 [TC03] All report paths (finance_dashboard, excel_export_data, computeCanonicalPeriodMetrics, workspace_dashboard, role_dashboard_v696) enforce reconciled-only PC gate', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  const plat = makeMockPlatform(edgeAuth);
  const env = makeEnv();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'live', financeLiveConfig: {} });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', staffId: 'NV001', branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', {
    email: 'dieuhanh.timestravel@gmail.com', name: 'Lan Anh', staffRole: 'accountant_general', staffId: 'NV005', branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/agm.timestravel@gmail.com', {
    email: 'agm.timestravel@gmail.com', name: 'Phuong Linh', staffRole: 'accountant_payment', staffId: 'NV007', branchCode: 'HQ', active: true
  });

  // Seed unreconciled PC0001 (2,000d, Cho chuyen, Dec 2026) + cross-month PC0002 (5,000d, issued Dec, matched Jan 2027)
  const pcUnrec = {
    voucherId: 'PC0001',
    voucherNo: 'PC0001',
    voucherType: 'PC',
    voucherScope: 'operating_expense',
    opexGroup: 'OPEX_OFFICE',
    businessCategory: 'OPEX_OFFICE',
    dataEnv: 'live',
    branchCode: 'VPPT',
    amount: 2000,
    actualPaidVnd: 0,
    remainingToPayVnd: 2000,
    voucherDate: '2026-12-28',
    createdAt: '2026-12-28T09:00:00Z',
    statementDate: '',
    status: 'approved_pending_transfer',
    disbursementStatus: 'approved_pending_transfer',
    waitingBankStatement: true,
    isReconciled: false,
    reconcileStatus: 'pending',
    isPaid: false,
    paymentStatus: 'unpaid',
    isVerified: false,
    verificationStatus: 'pending',
    uncSent: true,
    fundAccountGroup: 'COMPANY_BANK',
    accountGroup: 'COMPANY_BANK'
  };
  const pcCrossMonth = {
    voucherId: 'PC0002',
    voucherNo: 'PC0002',
    voucherType: 'PC',
    voucherScope: 'operating_expense',
    opexGroup: 'OPEX_OFFICE',
    businessCategory: 'OPEX_OFFICE',
    dataEnv: 'live',
    branchCode: 'VPPT',
    amount: 5000,
    actualPaidVnd: 5000,
    remainingToPayVnd: 0,
    voucherDate: '2026-12-29',
    createdAt: '2026-12-29T09:00:00Z',
    statementDate: '2027-01-05',
    status: 'paid',
    disbursementStatus: 'matched_paid',
    waitingBankStatement: false,
    isReconciled: true,
    reconcileStatus: 'reconciled',
    isPaid: true,
    paymentStatus: 'paid',
    isVerified: true,
    verificationStatus: 'verified',
    linkedBankTxId: 'GD_JAN_5K',
    fundAccountGroup: 'COMPANY_BANK',
    accountGroup: 'COMPANY_BANK'
  };
  plat.setDoc('ops_vouchers_cash/PC0001', pcUnrec);
  plat.setDoc('ops_vouchers_cash/PC0002', pcCrossMonth);
  // Also seed supplier-payment PCs for KTTT (accountant_payment excludes OPEX):
  // PC0003: unreconciled 3,000d in Dec -> 0 confirmedPaid; PC0004: cross-month 7,000d issued Dec, matched Jan -> 7,000 in Jan only
  plat.setDoc('ops_vouchers_cash/PC0003', {
    voucherId: 'PC0003',
    voucherNo: 'PC0003',
    voucherType: 'PC',
    voucherScope: 'order_payment',
    businessCategory: 'ORDER_SUPPLIER_PAYMENT',
    orderCode: 'TIMESBK-901',
    dataEnv: 'live',
    branchCode: 'VPPT',
    amount: 3000,
    actualPaidVnd: 0,
    remainingToPayVnd: 3000,
    voucherDate: '2026-12-28',
    createdAt: '2026-12-28T09:00:00Z',
    statementDate: '',
    status: 'approved_pending_transfer',
    disbursementStatus: 'approved_pending_transfer',
    waitingBankStatement: true,
    isReconciled: false,
    reconcileStatus: 'pending',
    isPaid: false,
    paymentStatus: 'unpaid',
    isVerified: false,
    verificationStatus: 'pending',
    appliedToOrderCash: false,
    fundAccountGroup: 'COMPANY_BANK',
    accountGroup: 'COMPANY_BANK'
  });
  plat.setDoc('ops_vouchers_cash/PC0004', {
    voucherId: 'PC0004',
    voucherNo: 'PC0004',
    voucherType: 'PC',
    voucherScope: 'order_payment',
    businessCategory: 'ORDER_SUPPLIER_PAYMENT',
    orderCode: 'TIMESBK-901',
    dataEnv: 'live',
    branchCode: 'VPPT',
    amount: 7000,
    actualPaidVnd: 7000,
    remainingToPayVnd: 0,
    voucherDate: '2026-12-29',
    createdAt: '2026-12-29T09:00:00Z',
    statementDate: '2027-01-06',
    status: 'paid',
    disbursementStatus: 'matched_paid',
    waitingBankStatement: false,
    isReconciled: true,
    reconcileStatus: 'reconciled',
    isPaid: true,
    paymentStatus: 'paid',
    isVerified: true,
    verificationStatus: 'verified',
    appliedToOrderCash: true,
    linkedBankTxId: 'GD_JAN_7K',
    fundAccountGroup: 'COMPANY_BANK',
    accountGroup: 'COMPANY_BANK'
  });

  const callReports = async (jwt, body) => {
    const req = new Request('https://ctv.timestravel.vn/api/ops-reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
      body: JSON.stringify(body)
    });
    const res = await reportsMod.onRequestPost({ request: req, env, fetcher: plat.fetcher });
    return { status: res.status, json: await res.json() };
  };

  const founderJwt = await mintJwt(edgeAuth, { uid: 'u_fd', email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  const ktthJwt = await mintJwt(edgeAuth, { uid: 'u_ktth', email: 'dieuhanh.timestravel@gmail.com' });
  const ktttJwt = await mintJwt(edgeAuth, { uid: 'u_kttt', email: 'agm.timestravel@gmail.com' });

  // 1. handleFinanceDashboard (Dec 2026 -> 0 paid, 0 OPEX; Jan 2027 -> 5,000 paid, 5,000 OPEX)
  const fdDec = await callReports(founderJwt, { action: 'finance_dashboard', dataEnv: 'live', periodType: 'month', month: '2026-12' });
  assert.equal(fdDec.status, 200);
  assert.equal(fdDec.json.metrics.operatingExpenseTotal, 0, 'finance_dashboard Dec Path A OPEX MUST be 0');
  assert.equal(fdDec.json.confirmedCashFlow.confirmedCashOut, 0, 'finance_dashboard Dec Path B confirmedCashOut MUST be 0');
  assert.equal(fdDec.json.confirmedCashFlow.actualPaid, 0, 'finance_dashboard Dec Path B actualPaid MUST be 0');

  const fdJan = await callReports(founderJwt, { action: 'finance_dashboard', dataEnv: 'live', periodType: 'month', month: '2027-01' });
  assert.equal(fdJan.status, 200);
  assert.equal(fdJan.json.metrics.operatingExpenseTotal, 5000, 'finance_dashboard Jan Path A OPEX MUST be 5,000');
  assert.equal(fdJan.json.confirmedCashFlow.confirmedCashOut, 12000, 'finance_dashboard Jan Path B confirmedCashOut MUST be 5k OPEX + 7k supplier = 12,000');
  assert.equal(fdJan.json.confirmedCashFlow.actualPaid, 12000, 'finance_dashboard Jan Path B actualPaid MUST be 12,000');

  // 2. handleExcelExportData (Dec 2026 -> 0 actualPaid)
  const exDec = await callReports(founderJwt, { action: 'excel_export_data', dataEnv: 'live', periodType: 'month', month: '2026-12' });
  assert.equal(exDec.status, 200);
  const finSheet = exDec.json.sheets.find((s) => s.name === 'TongHopTaiChinh');
  assert.ok(finSheet);
  const thucChiRow = finSheet.rows.find((r) => r.metric === 'Thuc chi');
  assert.equal(thucChiRow.value, 0, 'Excel TongHopTaiChinh Dec Thuc chi MUST be 0');

  // 3. computeCanonicalPeriodMetrics (Dec -> 0 paid, 0 opex; Jan -> 5,000 paid, 5,000 opex)
  const canonDec = reportsMod.computeCanonicalPeriodMetrics({
    orders: [],
    vouchers: [pcUnrec, pcCrossMonth],
    filters: { dateFrom: '2026-12-01', dateTo: '2026-12-31' },
    scope: { mode: 'company' }
  });
  assert.equal(canonDec.actualPaidVnd, 0, 'Canonical Dec actualPaidVnd MUST be 0');
  assert.equal(canonDec.operatingExpenseVnd, 0, 'Canonical Dec operatingExpenseVnd MUST be 0');

  const canonJan = reportsMod.computeCanonicalPeriodMetrics({
    orders: [],
    vouchers: [pcUnrec, pcCrossMonth],
    filters: { dateFrom: '2027-01-01', dateTo: '2027-01-31' },
    scope: { mode: 'company' }
  });
  assert.equal(canonJan.actualPaidVnd, 5000, 'Canonical Jan actualPaidVnd MUST be 5,000');
  assert.equal(canonJan.operatingExpenseVnd, 5000, 'Canonical Jan operatingExpenseVnd MUST be 5,000');

  // 4. handleWorkspaceDashboard (Dec -> 0 opex, 0 actualPaid; Jan -> 5,000 opex, 5,000 actualPaid)
  const wsDec = await callReports(founderJwt, { action: 'workspace_dashboard', dataEnv: 'live', mode: 'custom', fromIso: '2026-12-01', toIso: '2026-12-31' });
  assert.equal(wsDec.status, 200);
  assert.equal(wsDec.json.finance4Groups.group3OperatingExpenses.totalOpex, 0, 'workspace_dashboard Dec OPEX MUST be 0');
  assert.equal(wsDec.json.finance4Groups.group2CashAndDebt.actualPaid, 0, 'workspace_dashboard Dec actualPaid MUST be 0');

  const wsJan = await callReports(founderJwt, { action: 'workspace_dashboard', dataEnv: 'live', mode: 'custom', fromIso: '2027-01-01', toIso: '2027-01-31' });
  assert.equal(wsJan.status, 200);
  assert.equal(wsJan.json.finance4Groups.group3OperatingExpenses.totalOpex, 5000, 'workspace_dashboard Jan OPEX MUST be 5,000');
  assert.equal(wsJan.json.finance4Groups.group2CashAndDebt.actualPaid, 12000, 'workspace_dashboard Jan actualPaid MUST be 12,000');

  // 5. handleRoleDashboardV696 across Founder, KTTH (NV005), and KTTT (NV007)
  const rdFdDec = await callReports(founderJwt, { action: 'role_dashboard_v696', dataEnv: 'live', period: 'custom', dateFrom: '2026-12-01', dateTo: '2026-12-31' });
  assert.equal(rdFdDec.status, 200);
  assert.equal(rdFdDec.json.costAndProfit?.operatingExpense ?? 0, 0, 'role_dashboard_v696 Founder Dec OPEX MUST be 0');

  const rdKtthDec = await callReports(ktthJwt, { action: 'role_dashboard_v696', dataEnv: 'live', period: 'custom', dateFrom: '2026-12-01', dateTo: '2026-12-31' });
  assert.equal(rdKtthDec.status, 200);
  assert.equal(rdKtthDec.json.costAndProfit.operatingExpense, 0, 'role_dashboard_v696 KTTH Dec OPEX MUST be 0');

  const rdKtthJan = await callReports(ktthJwt, { action: 'role_dashboard_v696', dataEnv: 'live', period: 'custom', dateFrom: '2027-01-01', dateTo: '2027-01-31' });
  assert.equal(rdKtthJan.status, 200);
  assert.equal(rdKtthJan.json.costAndProfit.operatingExpense, 5000, 'role_dashboard_v696 KTTH Jan OPEX MUST be 5,000');

  const rdKtttDec = await callReports(ktttJwt, { action: 'role_dashboard_v696', dataEnv: 'live', period: 'custom', dateFrom: '2026-12-01', dateTo: '2026-12-31' });
  assert.equal(rdKtttDec.status, 200);
  assert.equal(rdKtttDec.json.actualCashflow.confirmedPaid, 0, 'role_dashboard_v696 KTTT Dec confirmedPaid MUST be 0');

  const rdKtttJan = await callReports(ktttJwt, { action: 'role_dashboard_v696', dataEnv: 'live', period: 'custom', dateFrom: '2027-01-01', dateTo: '2027-01-31' });
  assert.equal(rdKtttJan.status, 200);
  assert.equal(rdKtttJan.json.actualCashflow.confirmedPaid, 7000, 'role_dashboard_v696 KTTT Jan confirmedPaid MUST be 7,000');
});

// ============================================================================
// TC04: ops-vouchers.js — Explicit Unreconciled PC Fields, Tracking-Only uncSent, DNC Bell Label
// ============================================================================
test('v6.11.68 [TC04] ops-vouchers.js: executeDoubleLockedIssuePcForDnc & legacy create write explicit unreconciled fields, uncSent is tracking-only, DNC bell uses De nghi chi', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersMod = await importEsm('functions', 'api', 'ops-vouchers.js');

  edgeAuth.clearEdgeAuthCachesForTest();
  const plat = makeMockPlatform(edgeAuth);
  const env = makeEnv();

  plat.setDoc('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: { voucherPrefixPc: 'PC' } });
  plat.setDoc('portal_admins/book.timestravel@gmail.com', {
    email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', staffId: 'NV001', branchCode: 'HQ', active: true
  });
  plat.setDoc('portal_admins/agm.timestravel@gmail.com', {
    email: 'agm.timestravel@gmail.com', name: 'Phuong Linh', staffRole: 'accountant_payment', staffId: 'NV007', branchCode: 'HQ', active: true,
    canCreateDisbursementProposal: true,
    permissions: { col_BY: true, col_BL: true }
  });
  plat.setDoc('ops_staff_profiles/NV007', {
    staffId: 'NV007', fullName: 'Phuong Linh', email: 'agm.timestravel@gmail.com', staffRole: 'accountant_payment', branchCode: 'HQ', active: true,
    canCreateDisbursementProposal: true,
    permissions: { col_BY: true, col_BL: true }
  });
  plat.setDoc('portal_admins/dieuhanh.timestravel@gmail.com', {
    email: 'dieuhanh.timestravel@gmail.com', name: 'Lan Anh', staffRole: 'accountant_general', staffId: 'NV005', branchCode: 'HQ', active: true,
    isStrictAccountant: true, isGeneralAccountant: true, isAccountant: true
  });

  const postVouchers = async (jwt, body) => {
    const req = new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
      body: JSON.stringify(body)
    });
    const res = await vouchersMod.onRequestPost({ request: req, env, fetcher: plat.fetcher });
    return { status: res.status, json: await res.json() };
  };

  const fdJwt = await mintJwt(edgeAuth, { uid: 'u_fd', email: 'book.timestravel@gmail.com', isSuperAdmin: true });
  const plJwt = await mintJwt(edgeAuth, { uid: 'u_pl', email: 'agm.timestravel@gmail.com' });
  const laJwt = await mintJwt(edgeAuth, { uid: 'u_la', email: 'dieuhanh.timestravel@gmail.com' });

  // 1. Submit DNC -> check bell notification label uses 'Đề nghị chi' (never 'Bình luận')
  const subRes = await postVouchers(plJwt, {
    action: 'submit_disbursement_proposal',
    dataEnv: 'pilot',
    disbursementKind: 'outside_order',
    supplierName: 'Nha cung cap mau',
    amountVnd: 2000,
    fundAccountGroup: 'COMPANY_BANK',
    content: 'Chi phi van phong'
  });
  assert.equal(subRes.status, 200, JSON.stringify(subRes.json));
  const dncNo = subRes.json.proposalNo;
  const notiDoc = plat.getDoc(`ops_notifications/${subRes.json.notificationId}`);
  assert.ok(notiDoc, 'DNC submit must create bell notification doc');
  assert.equal(notiDoc.label, 'Đề nghị chi');
  assert.equal(notiDoc.typeLabel, 'Đề nghị chi');
  assert.equal(notiDoc.notificationLabel, 'Đề nghị chi');
  assert.notEqual(notiDoc.label, 'Bình luận');
  assert.notEqual(notiDoc.groupLabel, 'Bình luận');

  // 2. Approve DNC -> executeDoubleLockedIssuePcForDnc writes all explicit unreconciled fields
  const appRes = await postVouchers(fdJwt, {
    action: 'approve_disbursement_proposal',
    dataEnv: 'pilot',
    proposalNo: dncNo
  });
  assert.equal(appRes.status, 200, JSON.stringify(appRes.json));
  const pcNo = appRes.json.voucherNo;
  const pcDoc = plat.getDoc(`ops_vouchers_cash/${pcNo}`);
  assert.ok(pcDoc);
  assert.equal(pcDoc.isReconciled, false);
  assert.equal(pcDoc.reconcileStatus, 'pending');
  assert.equal(pcDoc.isPaid, false);
  assert.equal(pcDoc.paymentStatus, 'unpaid');
  assert.equal(pcDoc.isVerified, false);
  assert.equal(pcDoc.verificationStatus, 'pending');
  assert.equal(pcDoc.actualPaidVnd, 0);
  assert.equal(pcDoc.remainingToPayVnd, 2000);
  assert.equal(pcDoc.statementDate, '');

  // 3. Toggle uncSent -> strictly tracking-only (never flips isReconciled/isPaid/actualPaidVnd/status)
  const uncRes = await postVouchers(plJwt, {
    action: 'toggle_pc_unc_sent',
    dataEnv: 'pilot',
    voucherNo: pcNo,
    uncSent: true
  });
  assert.equal(uncRes.status, 200, JSON.stringify(uncRes.json));
  const pcAfterUnc = plat.getDoc(`ops_vouchers_cash/${pcNo}`);
  assert.equal(pcAfterUnc.uncSent, true);
  assert.equal(pcAfterUnc.isReconciled, false);
  assert.equal(pcAfterUnc.isPaid, false);
  assert.equal(pcAfterUnc.actualPaidVnd, 0);
  assert.equal(pcAfterUnc.status, 'approved_pending_transfer');

  // 4. Legacy create PC (outside order) -> writes all explicit unreconciled fields
  const legacyRes = await postVouchers(laJwt, {
    action: 'create',
    dataEnv: 'pilot',
    voucherType: 'PC',
    voucherScope: 'operating_expense',
    opexGroup: 'OPEX_OFFICE',
    amount: 3500,
    partyName: 'Van phong pham',
    reason: 'Mua giay in'
  });
  assert.equal(legacyRes.status, 200, JSON.stringify(legacyRes.json));
  const legacyPcNo = legacyRes.json.voucherNo || legacyRes.json.voucher?.voucherNo;
  const legacyPc = plat.getDoc(`ops_vouchers_cash/${legacyPcNo}`);
  assert.ok(legacyPc);
  assert.equal(legacyPc.isReconciled, false);
  assert.equal(legacyPc.reconcileStatus, 'pending');
  assert.equal(legacyPc.isPaid, false);
  assert.equal(legacyPc.paymentStatus, 'unpaid');
  assert.equal(legacyPc.isVerified, false);
  assert.equal(legacyPc.verificationStatus, 'pending');
  assert.equal(legacyPc.actualPaidVnd, 0);
  assert.equal(legacyPc.remainingToPayVnd, 3500);
  assert.equal(legacyPc.statementDate, '');
});

// ============================================================================
// TC05: ADOS & AGM Guard + Desktop Compactness (>= 1024px ONLY)
// ============================================================================
test('v6.11.68 [TC05] OpsFinanceHubView & OpsCommissionView: ADOS excluded from accountant_payment, AGM defaults to pending_transfer, Desktop >=1024px compact layout', async () => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const commMod = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');

  // 1. ADOS NEVER misclassified as accountant_payment
  assert.notEqual(
    hubMod.resolveAccountingSubroleUi({
      email: 'ados@timestravel.vn',
      staffRole: 'manager',
      isPaymentAccountant: true,
      permissions: { col_BL: true, ops_payment_only: true }
    }),
    'accountant_payment',
    'ados@timestravel.vn MUST NEVER be classified as accountant_payment'
  );
  assert.notEqual(
    hubMod.resolveAccountingSubroleUi({
      email: 'ADOS@TIMESTRAVEL.VN',
      accountingSubrole: 'accountant_payment'
    }),
    'accountant_payment',
    'ados@timestravel.vn case-insensitive MUST NEVER be classified as accountant_payment'
  );

  // 2. AGM (accountant_payment) defaults to { zone: 'payment', subTab: 'pending_transfer' } on default Finance entry
  const agmActor = {
    email: 'agm.timestravel@gmail.com',
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    accountingSubrole: 'accountant_payment',
    isPaymentAccountant: true
  };
  assert.equal(hubMod.resolveAccountingSubroleUi(agmActor), 'accountant_payment');
  assert.deepEqual(hubMod.resolveZoneAndSubTab('', '', agmActor), { zone: 'payment', subTab: 'pending_transfer' });
  assert.deepEqual(hubMod.resolveZoneAndSubTab('overview', '', agmActor), { zone: 'payment', subTab: 'pending_transfer' });
  assert.deepEqual(hubMod.resolveZoneAndSubTab('payment', '', agmActor), { zone: 'payment', subTab: 'pending_transfer' });

  // 3. OpsCommissionView Happy DOM Desktop Compactness (>= 1024px rules + single header + single filter strip)
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1366, height: 768 });
  const doc = win.document;
  const hostComm = doc.createElement('div');
  doc.body.appendChild(hostComm);

  const cleanupComm = await commMod.renderOpsCommissionView(hostComm, {
    doc,
    actor: {
      email: 'book.timestravel@gmail.com',
      staffId: 'NV001',
      staffRole: 'super_admin',
      isSuperAdmin: true,
      isFounderViewer: true
    },
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      listKpiTargets: async () => ({
        ok: true,
        rows: [
          { staffId: 'NV010', staffName: 'Kieu Phuong Thao', branchCode: 'VPPT', branchLabel: 'VPPT', kpiTargetVnd: 40000000, eligibleProfitVnd: 0, kpiPct: 0, diffVnd: -40000000 },
          { staffId: 'NV011', staffName: 'Phung Duc Toan', branchCode: 'VPPT', branchLabel: 'VPPT', kpiTargetVnd: 35000000, eligibleProfitVnd: 0, kpiPct: 0, diffVnd: -35000000 }
        ],
        pagination: { page: 1, pageSize: 10, totalItems: 2, totalPages: 1 }
      }),
      listCommissionsMonthly: async () => ({ ok: true, rows: [], summary: {} }),
      listCommissions: async () => ({ ok: true, orders: [], byStaff: [] })
    }
  }, { month: '2026-12' });
  await settle(50);

  const compactHero = hostComm.querySelector('[data-comm-compact-header="true"]');
  assert.ok(compactHero, 'OpsCommissionView must render single compact header row');
  assert.ok(compactHero.querySelector('[data-comm-main-tabs="true"]'), 'Main tabs [KPI | Hoa hong | Thiet lap] must sit inside compact header row');
  assert.ok(compactHero.querySelector('[data-action="export-monthly-excel"]'), 'Xuat Excel button must sit inside compact header row');

  const filterStrip = hostComm.querySelector('.ops-comm-filter-strip');
  assert.ok(filterStrip);
  assert.ok(filterStrip.querySelector('input[type="month"][data-kpi-filter="month"]'), 'Month input in single filter strip');
  assert.ok(filterStrip.querySelector('select[data-kpi-filter="branch"]'), 'Branch select in single filter strip');
  assert.ok(filterStrip.querySelector('input[data-kpi-filter="search"]'), 'Search input in single filter strip');
  assert.ok(filterStrip.querySelector('[data-server-page-size="true"]'), 'Hien thi 10 dong select in single filter strip');
  assert.equal(hostComm.querySelectorAll('[data-server-page-size="true"]').length, 1, 'No duplicate page-size selector');

  const commStyleEl = doc.getElementById('ops-comm-v6110-styles');
  assert.ok(commStyleEl && commStyleEl.textContent.includes('@media (min-width: 1024px)'), 'Desktop compact CSS must be strictly scoped to >= 1024px');
  assert.ok(commStyleEl.textContent.includes('width:150px !important'), 'Month input width:150px !important overrides global width:100%');
  assert.ok(commStyleEl.textContent.includes('padding:8px 12px'), 'Compact 4-cell KPI strip padding: 8px 12px');

  cleanupComm();
  hostComm.remove();

  // 4. OpsFinanceHubView Unified Report & Reserve Funds Desktop Compactness (>= 1024px)
  const hostHub = doc.createElement('div');
  doc.body.appendChild(hostHub);
  const cleanupHub = await hubMod.mountOpsFinanceHubView(hostHub, {
    doc,
    actor: {
      email: 'dieuhanh.timestravel@gmail.com',
      staffId: 'NV005',
      staffRole: 'accountant_general',
      accountingSubrole: 'accountant_general',
      isGeneralAccountant: true,
      isStrictAccountant: true
    },
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getUnifiedSummaryReport: async () => ({
        ok: true, hasData: false, periodType: 'month', periodKey: '2026-12', periodLabel: 'Thang 12/2026', groups: [], cashflowByAccount: { accounts: [] }, dataChecks: { warnings: [] }
      }),
      getReserveFund2027: async () => ({ ok: true, canEdit: true, items: [] }),
      getReport2027SevenGroups: async () => ({ groups: [] })
    }
  }, { section: 'reports' });
  await settle(50);

  const urHeader = hostHub.querySelector('[data-unified-compact-header="true"]');
  assert.ok(urHeader, 'Bao cao tong hop must render single merged compact header');
  assert.ok(urHeader.querySelector('[data-report-view-switch="true"]'), 'View switch inside compact header');
  assert.ok(urHeader.querySelector('[data-action="export-unified-summary-xlsx"][data-surface="desktop"]'), 'Export Excel button inside compact header');

  const hubStyleEl = doc.getElementById('ops-reserve-fund-m02-style');
  assert.ok(hubStyleEl && hubStyleEl.textContent.includes('@media (min-width: 1024px)'), 'Hub Desktop compact CSS must be strictly scoped to >= 1024px');
  assert.ok(hubStyleEl.textContent.includes('[data-unified-period-picker="true"] { width: 150px;'), 'Unified report month picker compact 150px on Desktop');

  cleanupHub();
  hostHub.remove();
  await win.happyDOM.close();
});

// ============================================================================
// TC06: Strict Hygiene — Zero Unicode Emoji & Zero External CDN
// ============================================================================
test('v6.11.68 [TC06] Strict Hygiene: ZERO Unicode Emoji & ZERO External CDN across all 6 owned files', () => {
  for (const rel of OWNED_FILES) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN found in ${rel}`);
  }
});
