'use strict';

/**
 * Times Travel CTV v6.11.99 — Verification Suite (fix-reconcile-rbac-minor)
 * Covers:
 *  - #6 (OpsReconcileView.js): normalizeDateToIso returns '' on invalid dates (0 todayIso fallback);
 *        parseBankStatementLines parses unquoted CSV with comma thousands ("2027-01-02, OUT, 92,286,338, Noi dung"),
 *        quoted CSV ("92,286,338"), and TSV tab-separated while preserving rawTxDateTime & txRef.
 *  - #6 (gas_reconcile_2027_autosync.gs & ops-reconcile.js):
 *        Safe x1000 recovery ONLY when amount is positive int < 1000 AND exact adjacent balance diff matches
 *        (|balDelta| === amount * 1000, balDelta !== 0) with RECOVERED_X1000_BY_BALANCE_DIFF; otherwise keeps
 *        unchanged with SUSPECT_US_LOCALE_AMOUNT_LT_1000 (0 blind x1000).
 *        Formula M/X priority (`matchSource`: 'formula_mx' | 'regex_fallback' | 'ai_pending'; 0 overwrite of M/X, 0 fake AI).
 *  - #2 (OpsWorkspaceApp.js): canAccessFinanceSubTab('reserve_funds'|'reports', actor) & #reserve_funds URL gate
 *        block Sales (NV019) and QL VP (NV011) even when canViewPersonalReports === true (100% parity with
 *        ops-reports.js:14377 403 RESERVE_FUND_FORBIDDEN), while allowing Founder / CEO / General Accountant (NV005).
 *  - #3 (opsPayrollCore.js): buildPayrollObligationsFromClosedRun defaults to status='approved',
 *        statusLabel='Đã chốt — chờ chi', requiresFounderApproval=false, actualPaidVnd=0 (0 Founder approval step).
 *  - #17 (catalog.html): discreet footer [data-app-version-slot].tt-catalog-version-note updated by pwa.js with
 *        0 floating bottom-left #tt-app-version-badge.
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
const readRepo = (...parts) => fs.readFileSync(resolveRepo(...parts), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

const STRICT_EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

function loadGasContext(overrides = {}) {
  const gasCode = readRepo('scripts', 'gas_reconcile_2027_autosync.gs');
  const logs = [];
  const ctx = {
    Logger: { log: (m) => logs.push(String(m)) },
    ...overrides
  };
  vm.createContext(ctx);
  vm.runInContext(gasCode, ctx);
  return { ctx, logs };
}

test('v6.11.99 [#6 OpsReconcileView] normalizeDateToIso returns empty string on invalid dates (0 todayIso fallback) & parseBankStatementLines handles unquoted CSV comma thousands, quoted CSV, and TSV', async () => {
  const ui = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');

  // 1) normalizeDateToIso: valid formats work, invalid inputs STRICTLY return '' (NEVER todayIso!)
  assert.equal(ui.normalizeDateToIso('2027-01-02'), '2027-01-02');
  assert.equal(ui.normalizeDateToIso('02/01/2027 09:30:12'), '2027-01-02');
  assert.equal(ui.normalizeDateToIso('2027-01-15T14:20:00Z'), '2027-01-15');
  assert.equal(ui.normalizeDateToIso(''), '');
  assert.equal(ui.normalizeDateToIso(null), '');
  assert.equal(ui.normalizeDateToIso('not-a-date'), '');
  assert.equal(ui.normalizeDateToIso('31/02/2027'), '');
  assert.equal(ui.normalizeDateToIso('99/99/2027'), '');
  assert.equal(ui.normalizeDateToIso('4,630,039,647'), '');

  // 2) Unquoted CSV with comma thousands separators & spaces (4-col)
  const unquoted4 = ui.parseBankStatementLines('2027-01-02, OUT, 92,286,338, Noi dung', { defaultBankAccount: 'TK công ty' });
  assert.equal(unquoted4.length, 1);
  assert.equal(unquoted4[0].txDate, '2027-01-02');
  assert.equal(unquoted4[0].rawTxDateTime, '2027-01-02');
  assert.equal(unquoted4[0].direction, 'OUT');
  assert.equal(unquoted4[0].amount, 92286338);
  assert.equal(unquoted4[0].description, 'Noi dung');

  // 3) Unquoted CSV with comma thousands + decimals + datetime + txRef (6-col, no spaces)
  const unquoted6 = ui.parseBankStatementLines(
    '02/01/2027 09:30:12,OUT,92,286,338.00,TK cong ty,FT270102OUT01,MBCT Ag29 up',
    { defaultBankAccount: 'TK mặc định' }
  );
  assert.equal(unquoted6.length, 1);
  assert.equal(unquoted6[0].txDate, '2027-01-02');
  assert.equal(unquoted6[0].rawTxDateTime, '02/01/2027 09:30:12');
  assert.equal(unquoted6[0].direction, 'OUT');
  assert.equal(unquoted6[0].amount, 92286338);
  assert.equal(unquoted6[0].bankAccount, 'TK cong ty');
  assert.equal(unquoted6[0].txRef, 'FT270102OUT01');
  assert.equal(unquoted6[0].description, 'MBCT Ag29 up');

  // 4) Unquoted CSV with VN dot-thousands + decimal comma
  const unquotedVn = ui.parseBankStatementLines('02/01/2027, OUT, 11.840.000,00, TT phong khach doan');
  assert.equal(unquotedVn.length, 1);
  assert.equal(unquotedVn[0].amount, 11840000);
  assert.equal(unquotedVn[0].description, 'TT phong khach doan');

  // 5) Header CSV with unquoted comma thousands in debit & balance columns
  const headerCsv = [
    'Ngày giao dịch,Ghi nợ,Ghi có,Số dư,Mã bút toán,Nội dung',
    '02/01/2027 09:30:12,92,286,338,,500,000,000,FT270102H01,MBCT Ag29 up'
  ].join('\n');
  const parsedHdrCsv = ui.parseBankStatementLines(headerCsv);
  assert.equal(parsedHdrCsv.length, 1);
  assert.equal(parsedHdrCsv[0].txDate, '2027-01-02');
  assert.equal(parsedHdrCsv[0].rawTxDateTime, '02/01/2027 09:30:12');
  assert.equal(parsedHdrCsv[0].direction, 'OUT');
  assert.equal(parsedHdrCsv[0].amount, 92286338);
  assert.equal(parsedHdrCsv[0].txRef, 'FT270102H01');
  assert.equal(parsedHdrCsv[0].description, 'MBCT Ag29 up');

  // 6) Quoted CSV ("92,286,338")
  const quotedCsv = ui.parseBankStatementLines('02/01/2027 11:00:00, OUT, "92,286,338", TK cong ty, FT270102Q01, "Noi dung co, dau phay"');
  assert.equal(quotedCsv.length, 1);
  assert.equal(quotedCsv[0].txDate, '2027-01-02');
  assert.equal(quotedCsv[0].rawTxDateTime, '02/01/2027 11:00:00');
  assert.equal(quotedCsv[0].amount, 92286338);
  assert.equal(quotedCsv[0].txRef, 'FT270102Q01');
  assert.equal(quotedCsv[0].description, 'Noi dung co, dau phay');

  // 7) TSV tab-separated
  const tsvText = [
    'STT\tNgày giao dịch\tGhi nợ\tGhi có\tSố dư\tMã bút toán\tNội dung',
    '1\t02/01/2027 14:15:30\t92,286,338\t\t407,713,662\tFT270102T01\tMBCT Ag29 up'
  ].join('\n');
  const parsedTsv = ui.parseBankStatementLines(tsvText);
  assert.equal(parsedTsv.length, 1);
  assert.equal(parsedTsv[0].txDate, '2027-01-02');
  assert.equal(parsedTsv[0].rawTxDateTime, '02/01/2027 14:15:30');
  assert.equal(parsedTsv[0].amount, 92286338);
  assert.equal(parsedTsv[0].txRef, 'FT270102T01');

  // 8) Invalid date in pasted statement MUST stay '' (NEVER fabricated as todayIso!)
  const badDateRows = ui.parseBankStatementLines('ngay-sai, OUT, 92,286,338, Noi dung');
  assert.equal(badDateRows.length, 1);
  assert.equal(badDateRows[0].txDate, '');
  assert.equal(badDateRows[0].rawTxDateTime, 'ngay-sai');
  assert.equal(badDateRows[0].amount, 92286338);
});

test('v6.11.99 [#6 Balance-Diff 000 Recovery & M/X Priority] ops-reconcile.js and GAS recover x1000 ONLY on exact balance diff, warn without proof, and enforce formula_mx > regex_fallback > ai_pending', async () => {
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const { ctx: gas } = loadGasContext();

  // 1) Backend recoverLocaleAmountByBalanceDiff
  const okRec = recApi.recoverLocaleAmountByBalanceDiff(21, { prevBalanceVnd: 500000000, currBalanceVnd: 499979000 });
  assert.equal(okRec.recovered, true);
  assert.equal(okRec.amountVnd, 21000);
  assert.equal(okRec.originalAmountVnd, 21);
  assert.equal(okRec.flag, 'RECOVERED_X1000_BY_BALANCE_DIFF');
  assert.equal(okRec.balDelta, -21000);
  assert.equal(okRec.needsAccountantReview, true);

  const okRecNext = recApi.recoverLocaleAmountByBalanceDiff(500, { currBalanceVnd: 500500000, nextBalanceVnd: 500000000 });
  assert.equal(okRecNext.recovered, true);
  assert.equal(okRecNext.amountVnd, 500000);
  assert.equal(okRecNext.flag, 'RECOVERED_X1000_BY_BALANCE_DIFF');

  // Without balance evidence -> MUST NOT multiply blindly!
  const noProof = recApi.recoverLocaleAmountByBalanceDiff(21, {});
  assert.equal(noProof.recovered, false);
  assert.equal(noProof.amountVnd, 21);
  assert.equal(noProof.flag, 'SUSPECT_US_LOCALE_AMOUNT_LT_1000');

  // Mismatched balance diff -> MUST NOT multiply!
  const mismatch = recApi.recoverLocaleAmountByBalanceDiff(21, { prevBalanceVnd: 500000000, currBalanceVnd: 499950000 });
  assert.equal(mismatch.recovered, false);
  assert.equal(mismatch.amountVnd, 21);
  assert.equal(mismatch.flag, 'SUSPECT_US_LOCALE_AMOUNT_LT_1000');

  // Zero balance diff -> MUST NOT multiply!
  const zeroDiff = recApi.recoverLocaleAmountByBalanceDiff(21, { prevBalanceVnd: 500000000, currBalanceVnd: 500000000 });
  assert.equal(zeroDiff.recovered, false);
  assert.equal(zeroDiff.amountVnd, 21);
  assert.equal(zeroDiff.flag, 'SUSPECT_US_LOCALE_AMOUNT_LT_1000');

  // Normal amount >= 1000 -> untouched
  const normalAmt = recApi.recoverLocaleAmountByBalanceDiff(21000, { prevBalanceVnd: 500000000, currBalanceVnd: 499979000 });
  assert.equal(normalAmt.recovered, false);
  assert.equal(normalAmt.amountVnd, 21000);
  assert.equal(normalAmt.flag, '');

  // 2) GAS ttR27RecoverLocaleAmountByBalanceDiff_ parity
  const gasOk = gas.ttR27RecoverLocaleAmountByBalanceDiff_(21, { prevBalanceVnd: 500000000, currBalanceVnd: 499979000 });
  assert.equal(gasOk.recovered, true);
  assert.equal(gasOk.amountVnd, 21000);
  assert.equal(gasOk.flag, 'RECOVERED_X1000_BY_BALANCE_DIFF');

  const gasNoProof = gas.ttR27RecoverLocaleAmountByBalanceDiff_(21, {});
  assert.equal(gasNoProof.recovered, false);
  assert.equal(gasNoProof.amountVnd, 21);
  assert.equal(gasNoProof.flag, 'SUSPECT_US_LOCALE_AMOUNT_LT_1000');

  const gasMismatch = gas.ttR27RecoverLocaleAmountByBalanceDiff_(21, { prevBalanceVnd: 500000000, currBalanceVnd: 499990000 });
  assert.equal(gasMismatch.recovered, false);
  assert.equal(gasMismatch.amountVnd, 21);
  assert.equal(gasMismatch.flag, 'SUSPECT_US_LOCALE_AMOUNT_LT_1000');

  // 3) parseReconcile2027SheetTabRow & validateReconcile2027StatementRow balance-diff recovery + M/X matchSource
  const rowRecovered = recApi.parseReconcile2027SheetTabRow(
    'COMPANY_BANK',
    { C: '02/01/2027', E: '21', G: '499.979.000', H: 'MB BANK', I: 'Phi CK TIMESBK1001', J: 'FT270102FEE1', M: 'TIMESBK9999' },
    { prevBalanceVnd: 500000000 }
  );
  assert.equal(rowRecovered.amountVnd, 21000);
  assert.equal(rowRecovered.debitVnd, 21000);
  assert.equal(rowRecovered.amountRecoveryFlag, 'RECOVERED_X1000_BY_BALANCE_DIFF');
  assert.equal(rowRecovered.matchSource, 'formula_mx', 'Populated col M MUST take priority as formula_mx');
  assert.equal(rowRecovered.suggestedCodeCellReadOnly, 'TIMESBK9999', 'Col M MUST NEVER be overwritten by description regex');
  assert.deepEqual(rowRecovered.fallbackSuggestedCodes, []);
  assert.equal(rowRecovered.aiPending, false);

  const rowRegexFallback = recApi.parseReconcile2027SheetTabRow(
    'COMPANY_BANK',
    { C: '02/01/2027', F: '5.000.000', H: 'KHACH A', I: 'CK dat coc TIMESBK2002', J: 'FT270102IN2', M: '' }
  );
  assert.equal(rowRegexFallback.matchSource, 'regex_fallback');
  assert.equal(rowRegexFallback.suggestedCodeCellReadOnly, '', 'Empty col M stays empty (0 overwrite)');
  assert.deepEqual(rowRegexFallback.fallbackSuggestedCodes, ['TIMESBK2002']);
  assert.equal(rowRegexFallback.aiPending, false);

  const rowAiPending = recApi.parseReconcile2027SheetTabRow(
    'PL_ACCOUNT',
    { D: '02/01/2027', F: 'FT270102PL3', J: '3.000.000', K: 'MBCT270102 khach chuyen khoan TIMESTD42 0', O: 'KHACH B', X: '' }
  );
  assert.equal(rowAiPending.matchSource, 'ai_pending');
  assert.equal(rowAiPending.suggestedCodeCellReadOnly, '');
  assert.deepEqual(rowAiPending.fallbackSuggestedCodes, []);
  assert.equal(rowAiPending.aiPending, true);

  // Direct resolveReconcileSuggestionMatch guarantees aiInvoked === false (0 fake AI calls)
  const directPending = recApi.resolveReconcileSuggestionMatch({ suggestedCodeCellReadOnly: '', description: 'Chuyen khoan khong ma' });
  assert.equal(directPending.matchSource, 'ai_pending');
  assert.equal(directPending.aiPending, true);
  assert.equal(directPending.aiInvoked, false);

  // validateReconcile2027StatementRow with prevRowValues array
  const prevArr = Array(41).fill('');
  prevArr[6] = '500.000.000';
  const curArr = Array(41).fill('');
  curArr[2] = '02/01/2027';
  curArr[4] = '21';
  curArr[6] = '499.979.000';
  curArr[7] = 'MB BANK';
  curArr[8] = 'Phi chuyen tien';
  curArr[9] = 'FT270102FEE2';
  const valRec = recApi.validateReconcile2027StatementRow('COMPANY_BANK', curArr, 3, { prevRowValues: prevArr });
  assert.equal(valRec.ok, false); // OUT without confirmed code or category -> MISSING_CONFIRMED_CODE, yet amount recovered safely!
  assert.equal(valRec.amountVnd, 21000);
  assert.equal(valRec.amountRecoveryFlag, 'RECOVERED_X1000_BY_BALANCE_DIFF');
  assert.equal(valRec.matchSource, 'ai_pending');

  // 4) Full GAS syncReconcile2027AutoSync end-to-end check on balance diff + matchSource
  const pushedPayloads = [];
  const r1 = Array(41).fill('');
  r1[2] = '02/01/2027'; r1[5] = '10.000.000'; r1[6] = '500.000.000'; r1[7] = 'KHACH 1'; r1[8] = 'CK TIMESBK1001'; r1[9] = 'FT270102G1'; r1[12] = 'TIMESBK1001';
  const r2 = Array(41).fill('');
  r2[2] = '02/01/2027'; r2[4] = '21'; r2[6] = '499.979.000'; r2[7] = 'MB BANK'; r2[8] = 'Phi CK TIMESBK2002'; r2[9] = 'FT270102G2'; r2[12] = '';
  const r3 = Array(41).fill('');
  r3[2] = '02/01/2027'; r3[4] = '50'; r3[6] = '499.978.950'; r3[7] = 'MB BANK'; r3[8] = 'Phi le khong ma'; r3[9] = 'FT270102G3'; r3[12] = '';
  const header = Array(41).fill('');
  header[4] = 'Ghi nợ'; header[5] = 'Ghi có'; header[6] = 'Số dư';

  const mockSheet = {
    getName: () => 'TK công ty',
    getLastRow: () => 4,
    getLastColumn: () => 41,
    getRange: (r) => ({
      getDisplayValues: () => (r === 1 ? [header] : [r1, r2, r3])
    })
  };
  const propsStore = { TT_BRIDGE_HMAC_SECRET: 'test_bridge_hmac_secret_v61199_0123456789', TT_R27_DATA_ENV: 'pilot' };
  const { ctx: gasFull } = loadGasContext({
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      getUuid: () => 'nonce-v61199',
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
  });

  const syncRes = gasFull.syncReconcile2027AutoSync('TK công ty', { forceSync: true });
  assert.equal(syncRes.status, 200);
  assert.equal(pushedPayloads.length, 1);
  const pushedRows = pushedPayloads[0].rows;
  assert.equal(pushedRows.length, 3);
  // Row 1: formula M populated -> formula_mx
  assert.equal(pushedRows[0].matchSource, 'formula_mx');
  assert.equal(pushedRows[0].suggestedCode, 'TIMESBK1001');
  assert.equal(pushedRows[0].amountVnd, 10000000);
  // Row 2: 21 with exact -21000 balDiff -> recovered 21000 + RECOVERED_X1000_BY_BALANCE_DIFF + regex_fallback
  assert.equal(pushedRows[1].amountVnd, 21000);
  assert.equal(pushedRows[1].debitVnd, 21000);
  assert.equal(pushedRows[1].amountRecoveryFlag, 'RECOVERED_X1000_BY_BALANCE_DIFF');
  assert.equal(pushedRows[1].matchSource, 'regex_fallback');
  assert.deepEqual(Array.from(pushedRows[1].fallbackSuggestedCodes), ['TIMESBK2002']);
  assert.equal(pushedRows[1].suggestedCode, '');
  // Row 3: 50 with -50 balDiff (NOT -50000!) -> stays 50 + SUSPECT_US_LOCALE_AMOUNT_LT_1000 + ai_pending
  assert.equal(pushedRows[2].amountVnd, 50);
  assert.equal(pushedRows[2].amountRecoveryFlag, 'SUSPECT_US_LOCALE_AMOUNT_LT_1000');
  assert.equal(pushedRows[2].matchSource, 'ai_pending');
  assert.equal(pushedRows[2].aiPending, true);
});

test('v6.11.99 [#2 OpsWorkspaceApp RBAC] #reserve_funds & reports URL gate blocks Sales (NV019) & QL VP (NV011) even with canViewPersonalReports=true, matching ops-reports 403 RESERVE_FUND_FORBIDDEN', async () => {
  const ws = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  // Sales NV019 with checkbox RBAC + canViewPersonalReports: true
  const salesNv019 = {
    staffId: 'NV019',
    email: 'chinh@timestravel.vn',
    role: 'sales',
    staffRole: 'sales',
    isSales: true,
    rbacSource: 'phan_quyen_75col_a_bw',
    canCreateEditOrder: true,
    canViewPersonalReports: true,
    canExportReports: false
  };

  // Manager / QL VP NV011 with checkbox RBAC + canViewPersonalReports: true + canExportReports: true
  const qlNv011Checkbox = {
    staffId: 'NV011',
    email: 'ql@timestravel.vn',
    role: 'manager',
    staffRole: 'manager',
    isManager: true,
    rbacSource: 'phan_quyen_75col_a_bw',
    canViewPersonalReports: true,
    canExportReports: true
  };

  // Manager / QL VP NV011 legacy role
  const qlNv011Legacy = {
    staffId: 'NV011',
    email: 'ql@timestravel.vn',
    role: 'manager',
    staffRole: 'manager',
    isManager: true,
    canViewPersonalReports: true
  };

  // KT Thuế NV006 & KT Thanh toán NV007
  const taxNv006 = {
    staffId: 'NV006',
    email: 'tax@timestravel.vn',
    role: 'accountant_tax',
    staffRole: 'accountant_tax',
    accountingSubrole: 'accountant_tax',
    isTaxAccountant: true,
    rbacSource: 'phan_quyen_75col_a_bw',
    canViewPersonalReports: true
  };
  const payNv007 = {
    staffId: 'NV007',
    email: 'pay@timestravel.vn',
    role: 'accountant_payment',
    staffRole: 'accountant_payment',
    accountingSubrole: 'accountant_payment',
    isPaymentAccountant: true,
    rbacSource: 'phan_quyen_75col_a_bw',
    canViewPersonalReports: true,
    canManagePaymentUnc: true
  };

  // Allowed roles: Founder NV001, CEO NV002, General Accountant NV005
  const founderNv001 = { staffId: 'NV001', email: 'book.timestravel@gmail.com', role: 'super_admin', isSuperAdmin: true, isFounder: true, rbacSource: 'phan_quyen_75col_a_bw' };
  const ceoNv002 = { staffId: 'NV002', email: 'ceo@timestravel.vn', role: 'ceo', isCeo: true, rbacSource: 'phan_quyen_75col_a_bw' };
  const lanAnhNv005 = {
    staffId: 'NV005',
    email: 'dieuhanh.timestravel@gmail.com',
    role: 'accountant_general',
    staffRole: 'accountant_general',
    accountingSubrole: 'accountant_general',
    isGeneralAccountant: true,
    isStrictAccountant: true,
    rbacSource: 'phan_quyen_75col_a_bw',
    canExportReports: true,
    canCollectReconcile: true
  };

  // 1) Sales NV019: blocked on BOTH reserve_funds and company reports, still allowed personal commissions & kpi
  assert.equal(ws.canAccessReserveFundsRoute(salesNv019), false);
  assert.equal(ws.canAccessFinanceSubTab('reserve_funds', salesNv019), false);
  assert.equal(ws.canAccessFinanceSubTab('reserve-funds', salesNv019), false);
  assert.equal(ws.canAccessFinanceSubTab('reports', salesNv019), false);
  assert.equal(ws.canAccessOpsRoute('reserve_funds', salesNv019), false);
  assert.equal(ws.canAccessOpsRoute('reserve-funds', salesNv019), false);
  assert.equal(ws.canAccessFinanceSubTab('commissions', salesNv019), true, 'Sales keeps personal commissions access');

  // 2) QL VP NV011 (both checkbox & legacy): strictly blocked on #reserve_funds (matches API 403 RESERVE_FUND_FORBIDDEN)
  for (const ql of [qlNv011Checkbox, qlNv011Legacy]) {
    assert.equal(ws.canAccessReserveFundsRoute(ql), false);
    assert.equal(ws.canAccessFinanceSubTab('reserve_funds', ql), false);
    assert.equal(ws.canAccessFinanceSubTab('reserve-funds', ql), false);
    assert.equal(ws.canAccessOpsRoute('reserve_funds', ql), false);
    assert.equal(ws.canAccessOpsRoute('reserve-funds', ql), false);
  }
  assert.equal(ws.canAccessFinanceSubTab('reports', qlNv011Checkbox), true, 'QL with canExportReports still views general reports');

  // 3) Tax NV006 & Payment NV007 strictly blocked on reserve_funds
  assert.equal(ws.canAccessFinanceSubTab('reserve_funds', taxNv006), false);
  assert.equal(ws.canAccessOpsRoute('reserve_funds', taxNv006), false);
  assert.equal(ws.canAccessFinanceSubTab('reserve_funds', payNv007), false);
  assert.equal(ws.canAccessOpsRoute('reserve_funds', payNv007), false);

  // 4) Founder NV001, CEO NV002, KT Tổng hợp NV005 strictly ALLOWED
  for (const okActor of [founderNv001, ceoNv002, lanAnhNv005]) {
    assert.equal(ws.canAccessReserveFundsRoute(okActor), true);
    assert.equal(ws.canAccessFinanceSubTab('reserve_funds', okActor), true);
    assert.equal(ws.canAccessOpsRoute('reserve_funds', okActor), true);
  }

  // 5) Deep-link object carries requiresReserveFundsRbac: true AND requiresReportsRbac: true
  const dl1 = ws.resolveFinanceDeepLink('reserve_funds', {});
  assert.equal(dl1.requiresReserveFundsRbac, true);
  assert.equal(dl1.requiresReportsRbac, true);
  const dl2 = ws.resolveFinanceDeepLink('finance', { subTab: 'reserve_funds' });
  assert.equal(dl2.requiresReserveFundsRbac, true);
});

test('v6.11.99 [#3 opsPayrollCore] buildPayrollObligationsFromClosedRun defaults DNC proposals to approved (Đã chốt — chờ chi, requiresFounderApproval=false, 0 extra Founder step)', async () => {
  const core = await importEsm('functions', '_lib', 'opsPayrollCore.js');

  const closedRun = {
    docId: 'pilot__2027-01',
    dataEnv: 'pilot',
    ym: '2027-01',
    version: 1,
    status: 'CLOSED',
    lines: [
      {
        staffId: 'NV010',
        name: 'Sales Test',
        costCenterOffice: 'VPPT',
        netPayM: 11800000,
        agencyInsurancePayableVnd: 1200000,
        pitTaxVnd: 0
      }
    ]
  };

  const out = core.buildPayrollObligationsFromClosedRun({
    closedRun,
    actor: { email: 'dieuhanh.timestravel@gmail.com', name: 'Lan Anh', staffId: 'NV005' },
    nowIso: '2027-01-31T10:00:00Z'
  });

  assert.equal(out.obligations.length, 2, '1 salary + 1 agency insurance obligation');
  assert.equal(out.dncProposals.length, 2);
  for (const prop of out.dncProposals) {
    assert.equal(prop.status, 'approved');
    assert.equal(prop.statusLabel, 'Đã chốt — chờ chi');
    assert.equal(prop.requiresFounderApproval, false);
    assert.equal(prop.approvalSource, 'lan_anh_payroll_close');
    assert.equal(prop.approvedAmountVnd, prop.amountVnd);
    assert.equal(prop.actualPaidVnd, 0, 'Zero virtual Da chi before bank proof');
  }
});

test('v6.11.99 [#17 catalog.html] contains discreet footer [data-app-version-slot].tt-catalog-version-note with 0 floating #tt-app-version-badge & Hygiene Gate', async () => {
  const catalogHtml = readRepo('catalog.html');
  const curVer = JSON.parse(readRepo('version.json')).version;

  assert.ok(
    catalogHtml.includes('<div data-app-version-slot class="tt-catalog-version-note">Phiên bản v'),
    'catalog.html must contain discreet [data-app-version-slot].tt-catalog-version-note'
  );
  assert.equal(catalogHtml.includes('id="tt-app-version-badge"'), false, 'catalog.html must NOT have floating bottom-left #tt-app-version-badge');

  // Verify assets/pwa.js renderVersionBadge() populates catalog.html slot cleanly without adding any floating badge
  const win = new Window({ url: 'https://ctv.timestravel.vn/catalog.html' });
  win.document.write(catalogHtml);
  win.document.close();

  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevNav = globalThis.navigator;
  const prevLoc = globalThis.location;
  const prevLs = globalThis.localStorage;
  globalThis.window = win;
  globalThis.document = win.document;
  Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true, writable: true });
  globalThis.location = win.location;
  globalThis.localStorage = win.localStorage;

  try {
    const pwaMod = await import(`${repoFileUrl('assets', 'pwa.js')}?v61199cat=1`);
    pwaMod.renderVersionBadge();

    assert.equal(win.document.getElementById('tt-app-version-badge'), null, 'Zero floating #tt-app-version-badge in catalog.html');
    const slot = win.document.querySelector('footer.company-footer [data-app-version-slot].tt-catalog-version-note');
    assert.ok(slot, 'Footer version slot must exist inside footer.company-footer');
    assert.equal(slot.textContent, `Phiên bản v${curVer}`);
    assert.equal(slot.getAttribute('data-app-version'), curVer);
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true, writable: true });
    globalThis.location = prevLoc;
    globalThis.localStorage = prevLs;
    try { await win.happyDOM.close(); } catch (_) {}
  }

  // Hygiene Gate across ALL 7 owned files: 0 Unicode Emoji & 0 External CDN
  const ownedFiles = [
    ['src', 'views', 'ops', 'OpsReconcileView.js'],
    ['functions', 'api', 'ops-reconcile.js'],
    ['scripts', 'gas_reconcile_2027_autosync.gs'],
    ['src', 'views', 'ops', 'OpsWorkspaceApp.js'],
    ['functions', '_lib', 'opsPayrollCore.js'],
    ['catalog.html'],
    ['tests', 'v61199_reconcile_rbac_minor.test.cjs']
  ];
  for (const parts of ownedFiles) {
    const content = readRepo(...parts);
    const rel = parts.join('/');
    assert.equal(STRICT_EMOJI_RE.test(content), false, `Unicode Emoji forbidden in ${rel}`);
    if (rel !== 'tests/v61199_reconcile_rbac_minor.test.cjs') {
      assert.equal(EXTERNAL_CDN_RE.test(content), false, `External CDN forbidden in ${rel}`);
    }
  }
});
