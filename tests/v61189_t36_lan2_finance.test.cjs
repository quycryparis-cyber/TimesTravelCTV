'use strict';

/**
 * Times Travel CTV v6.11.89 (Thẻ 36 Lần 2 — worker-finance)
 * Verification Suite for Mrs. Linh 01/01/2027 Finance Feedback:
 *   TC01: Default current Vietnam month (Asia/Ho_Chi_Minh = 2027-01) across Overview (4 roles),
 *         Unified Summary Report (Month/Quarter/Year), and XLSX export — ZERO hardcoded '2026-12'/'12/2026'.
 *   TC02: Unified Summary Report removes duplicate bottom Quỹ dự phòng card ([data-unified-reserve-3layer])
 *         while preserving top [Quỹ dự phòng] tab switcher, 7-group table + Group VII sub-rows, and Cashflow modal note.
 *   TC03: End-to-end 11,666,666đ Reserve Fund calculation trace (140M = DP-DULICH 120M + DP-YEP 20M, T1..T11=11,666,666đ,
 *         T12=11,666,674đ +8đ remainder, 0đ drift) + 0% double-counting proof across reserveFundBudgets/reserveFunds merge,
 *         Group II/VI isolation, Group VII Projected vs Actual P&L, Cashflow, and Lan Anh 1% bonus.
 *   TC04: Strict Hygiene — ZERO Unicode Emoji, ZERO external CDN links, ZERO '2026-12'/'12/2026'/'2026-Q4' defaults.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

const ACTOR_FOUNDER = {
  email: 'book.timestravel@gmail.com',
  staffId: 'NV001',
  staffRole: 'super_admin',
  isSuperAdmin: true,
  isFounder: true,
  isFounderViewer: true,
  canSeeActualPaid: true,
  canMutateFinanceVouchers: false
};

const ACTOR_KTTH = {
  email: 'dieuhanh.timestravel@gmail.com',
  staffId: 'NV005',
  staffRole: 'accountant_general',
  accountingSubrole: 'accountant_general',
  isGeneralAccountant: true,
  isStrictAccountant: true,
  canSeeActualPaid: true,
  canMutateFinanceVouchers: true
};

const ACTOR_AGM = {
  email: 'agm.timestravel@gmail.com',
  staffId: 'NV007',
  staffRole: 'accountant_payment',
  accountingSubrole: 'accountant_payment',
  isPaymentAccountant: true,
  canSeeActualPaid: true,
  canMutateFinanceVouchers: false
};

const ACTOR_TAX = {
  email: 'thue.timestravel@gmail.com',
  staffId: 'NV008',
  staffRole: 'accountant_tax',
  accountingSubrole: 'accountant_tax',
  isTaxAccountant: true,
  canSeeActualPaid: false,
  canMutateFinanceVouchers: false
};

function withDom(width, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 900 });
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    const prevEvent = globalThis.Event;
    const prevCustomEvent = globalThis.CustomEvent;
    globalThis.window = win;
    globalThis.document = win.document;
    globalThis.Event = win.Event;
    globalThis.CustomEvent = win.CustomEvent;
    try {
      await fn(win, win.document);
    } finally {
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      globalThis.Event = prevEvent;
      globalThis.CustomEvent = prevCustomEvent;
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

// ============================================================================
// TC01: Default current Vietnam month (Asia/Ho_Chi_Minh = 2027-01), ZERO 2026-12
// ============================================================================
test('v6.11.89 [TC01] Overview & Unified Report default to current VN month (Asia/Ho_Chi_Minh), ZERO hardcoded 2026-12', withDom(1366, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  // 1. Timezone boundary: 2026-12-31T17:30:00Z is ALREADY 2027-01-01 00:30:00 Asia/Ho_Chi_Minh!
  const vnAtBoundary = hubMod.getCurrentVnYearMonth(Date.parse('2026-12-31T17:30:00Z'));
  assert.deepEqual(vnAtBoundary, { year: 2027, month: 1, ym: '2027-01' });

  const vnNow = hubMod.getCurrentVnYearMonth();
  const expectedQuarter = `${vnNow.year}-Q${Math.floor((vnNow.month - 1) / 3) + 1}`;

  // 2. Founder Overview defaults to current VN month (no params.periodKey / params.ym)
  const founderQueries = [];
  const hostFounder = doc.createElement('div');
  hostFounder.id = 'tt-ops-root';
  doc.body.appendChild(hostFounder);
  const cleanFounder = await hubMod.mountOpsFinanceHubView(hostFounder, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getUnifiedSummaryReport: async (q) => {
        founderQueries.push(q);
        return reportsMod.computeUnifiedSummaryReport({
          periodType: q.periodType || 'month',
          periodKey: q.periodKey || vnNow.ym,
          office: q.office || 'ALL',
          mode: q.mode || 'compare',
          orders: [],
          vouchers: []
        });
      }
    }
  }, { nowMs: Date.parse('2027-01-01T02:30:00Z') });
  await tick(50);

  assert.ok(founderQueries.length >= 1, 'Founder overview must call getUnifiedSummaryReport');
  assert.equal(founderQueries[0].periodKey, '2027-01', 'Overview query MUST default to 2027-01, NOT 2026-12');
  const monthSel = hostFounder.querySelector('[data-overview-month="true"]');
  assert.ok(monthSel, 'Overview month select must render');
  assert.equal(monthSel.value, '2027-01', 'Overview month dropdown MUST default to 2027-01');
  cleanFounder();
  hostFounder.remove();

  // 3. AGM Overview defaults to 2027-01 (not 2026-12)
  const agmYms = [];
  const hostAgm = doc.createElement('div');
  doc.body.appendChild(hostAgm);
  const cleanAgm = await hubMod.mountOpsFinanceHubView(hostAgm, {
    doc,
    actor: ACTOR_AGM,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      listPaymentHub: async (q) => { agmYms.push(q?.ym); return { ok: true, pendingTransfer: [], transferredWaitingStatement: [], reconciledOnStatement: [] }; },
      listDisbursementProposals: async () => ({ ok: true, items: [] })
    }
  }, { nowMs: Date.parse('2027-01-01T02:30:00Z') });
  await tick(50);
  assert.equal(agmYms[0], '2027-01', 'AGM overview MUST query 2027-01 by default');
  assert.equal(hostAgm.querySelector('[data-overview-month="true"]').value, '2027-01');
  cleanAgm();
  hostAgm.remove();

  // 4. Tax Accountant Overview defaults to 2027-01 (not 2026-12)
  const taxYms = [];
  const hostTax = doc.createElement('div');
  doc.body.appendChild(hostTax);
  const cleanTax = await hubMod.mountOpsFinanceHubView(hostTax, {
    doc,
    actor: ACTOR_TAX,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getRoleDashboardV696: async (q) => { taxYms.push(q?.ym); return { ok: true, kpiCards: {}, orderReconciliation: {}, invoiceOverview: {}, priorityToday: [] }; }
    }
  }, { nowMs: Date.parse('2027-01-01T02:30:00Z') });
  await tick(50);
  assert.equal(taxYms[0], '2027-01', 'Tax overview MUST query 2027-01 by default');
  assert.equal(hostTax.querySelector('[data-overview-month="true"]').value, '2027-01');
  cleanTax();
  hostTax.remove();

  // 5. Unified Summary Report defaults to current VN month/quarter/year on open & period type switch
  const urQueries = [];
  const hostUr = doc.createElement('div');
  doc.body.appendChild(hostUr);
  const cleanUr = await hubMod.mountOpsFinanceHubView(hostUr, {
    doc,
    actor: ACTOR_KTTH,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getUnifiedSummaryReport: async (q) => {
        urQueries.push({ ...q });
        return reportsMod.computeUnifiedSummaryReport({
          periodType: q.periodType,
          periodKey: q.periodKey,
          office: q.office || 'ALL',
          mode: q.mode || 'actual',
          orders: [],
          vouchers: []
        });
      }
    }
  }, { section: 'reports', subTab: 'unified_summary', nowMs: Date.parse('2027-01-01T02:30:00Z') });
  await tick(50);

  assert.equal(urQueries[0].periodType, 'month');
  assert.equal(urQueries[0].periodKey, '2027-01', 'Unified Report initial month MUST be 2027-01');
  assert.ok(hostUr.querySelector('[data-unified-period-picker="true"]').textContent.includes('01/2027'));

  hostUr.querySelector('[data-unified-period-type="quarter"]').click();
  await tick(40);
  assert.equal(urQueries[urQueries.length - 1].periodKey, '2027-Q1', 'Switching to Quarter MUST default to 2027-Q1, NOT 2026-Q4');

  hostUr.querySelector('[data-unified-period-type="year"]').click();
  await tick(40);
  assert.equal(urQueries[urQueries.length - 1].periodKey, '2027');

  hostUr.querySelector('[data-unified-period-type="month"]').click();
  await tick(40);
  assert.equal(urQueries[urQueries.length - 1].periodKey, '2027-01', 'Switching back to Month MUST default to 2027-01, NOT 2026-12');

  cleanUr();
  hostUr.remove();

  // 6. XLSX default fallback filename uses current VN month (not 2026-12)
  const xlsxOut = hubMod.exportUnifiedSummaryReportXlsx({ report: { groups: [] }, mode: 'actual', download: false });
  assert.equal(xlsxOut.ok, true);
  assert.ok(xlsxOut.filename.includes(vnNow.ym), `Expected filename to include ${vnNow.ym}, got ${xlsxOut.filename}`);
  assert.equal(xlsxOut.filename.includes('2026-12'), false);
  assert.ok(expectedQuarter.startsWith(String(vnNow.year)));
}));

// ============================================================================
// TC02: Unified Report removes duplicate bottom Quỹ dự phòng card, keeps tab & 7-group table
// ============================================================================
test('v6.11.89 [TC02] Unified Summary Report removes duplicate bottom Quỹ dự phòng block while keeping top tab, Group VII sub-rows & Cashflow modal', withDom(1366, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  const computedReport = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    office: 'ALL',
    mode: 'compare',
    orders: [
      {
        orderCode: 'TIMESBK-2701-01',
        status: 'confirmed',
        bookingDate: '2027-01-02',
        checkIn: '2027-01-05',
        checkOut: '2027-01-07',
        branchCode: 'VPĐN',
        totalReceivable: 100000000,
        totalNet: 60000000,
        totalPayable: 60000000
      }
    ],
    vouchers: [
      {
        voucherId: 'PT-2701-01',
        voucherType: 'PT',
        direction: 'IN',
        orderCode: 'TIMESBK-2701-01',
        branchCode: 'VPĐN',
        amount: 100000000,
        statementDate: '2027-01-03',
        accountGroup: 'COMPANY_BANK',
        isReconciled: true,
        isVerified: true
      },
      {
        voucherId: 'PC-2701-01',
        voucherType: 'PC',
        direction: 'OUT',
        orderCode: 'TIMESBK-2701-01',
        branchCode: 'VPĐN',
        amount: 60000000,
        actualPaidVnd: 60000000,
        status: 'paid',
        isPaid: true,
        isReconciled: true,
        isVerified: true,
        linkedBankTxId: 'GD_SUP_2701',
        statementDate: '2027-01-04',
        accountGroup: 'COMPANY_BANK',
        category30: 'THANH_TOAN_NCC'
      },
      {
        voucherId: 'PC-DP-2701',
        voucherNo: 'PC-DP-2701',
        voucherType: 'PC',
        direction: 'OUT',
        reconcileCategory30: 'QUY_DU_PHONG',
        reserveFundCode: 'DP-DULICH',
        branchCode: 'HQ',
        amount: 4000000,
        actualPaidVnd: 4000000,
        status: 'paid',
        isPaid: true,
        isReconciled: true,
        isVerified: true,
        linkedBankTxId: 'GD_DP_2701',
        statementDate: '2027-01-10',
        accountGroup: 'COMPANY_BANK'
      }
    ],
    reserveFundBudgets: { 'DP-DULICH': 120000000, 'DP-YEP': 20000000 }
  });

  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const cleanup = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getUnifiedSummaryReport: async (q) => ({ ...computedReport, mode: q.mode || 'compare' }),
      getReserveFund2027: async () => ({
        ok: true,
        canEdit: true,
        year: 2027,
        month: 1,
        items: [
          { code: 'DP-DULICH', label: 'Du lịch nhân sự', budgetConfigured: true, annualBudget: 120000000, accruedYtd: 10000000, actualNetSpend: 4000000, remainingBudget: 116000000, transactions: [] },
          { code: 'DP-YEP', label: 'YEP / Tổng kết năm', budgetConfigured: true, annualBudget: 20000000, accruedYtd: 1666666, actualNetSpend: 0, remainingBudget: 20000000, transactions: [] }
        ],
        totals: { totalAnnualBudget: 140000000, totalAccruedYtd: 11666666, totalActualNetSpend: 4000000, totalRemainingBudget: 136000000 }
      }),
      getReport2027SevenGroups: async () => ({ groups: [] })
    }
  }, { section: 'reports', subTab: 'unified_summary', mode: 'compare', periodType: 'month', periodKey: '2027-01' });
  await tick(60);

  // 1. Duplicate bottom Quỹ dự phòng card MUST NOT render!
  assert.equal(
    host.querySelector('[data-unified-reserve-3layer="true"]'),
    null,
    'Duplicate bottom Quỹ dự phòng section MUST be removed from Unified Summary Report'
  );
  assert.equal(
    host.querySelector('.ops-ur-rf-link-card'),
    null,
    'No .ops-ur-rf-link-card duplicate block may appear below the 7-group table'
  );

  // 2. All 7 groups & Group VII sub-rows remain intact inside the 7-group table!
  assert.equal(host.querySelectorAll('[data-unified-group-row]').length, 7);
  const rfAccrualRow = host.querySelector('[data-unified-subrow="reserve_fund_accrual"]');
  const rfSpendRow = host.querySelector('[data-unified-subrow="reserve_fund_actual_spend"]');
  const rfVarRow = host.querySelector('[data-unified-subrow="reserve_fund_variance"]');
  assert.ok(rfAccrualRow && rfAccrualRow.textContent.includes('11,666,666'), 'Group VII sub-row must keep Trích dự phòng 11,666,666');
  assert.ok(rfSpendRow && rfSpendRow.textContent.includes('4,000,000'), 'Group VII sub-row must keep Thực chi quỹ 4,000,000');
  assert.ok(rfVarRow && rfVarRow.textContent.includes('7,666,666'), 'Group VII sub-row must keep Chênh lệch 7,666,666');

  // 3. Cashflow modal still preserves the 0% double-counting note
  host.querySelector('[data-action="open-unified-cashflow"][data-surface="desktop"]').click();
  await tick(20);
  const cfModal = doc.querySelector('[data-unified-cashflow-modal="true"]');
  assert.ok(cfModal && cfModal.querySelector('[data-cashflow-reserve-note="true"]').textContent.includes('0% trừ kép'));
  cfModal.querySelector('.ops-modal-close').click();

  // 4. Top [Quỹ dự phòng] tab button still works & opens the dedicated Quỹ dự phòng panel!
  const reserveTabBtn = host.querySelector('[data-report-view-tab="reserve_funds"]');
  assert.ok(reserveTabBtn, 'Top [Quỹ dự phòng] tab button MUST stay intact');
  reserveTabBtn.click();
  await tick(60);
  assert.ok(host.querySelector('[data-reserve-funds-panel="true"]'), 'Clicking [Quỹ dự phòng] tab MUST mount Reserve Funds panel');

  cleanup();
  host.remove();
}));

// ============================================================================
// TC03: 11,666,666đ Reserve Fund trace & 0% double-counting proof
// ============================================================================
test('v6.11.89 [TC03] Reserve Fund 11,666,666đ trace (140M/12 + 8đ T12) & 0% double-deduction across budgets/catalog/P&L/Cashflow', async () => {
  const rfMod = await importEsm('functions', '_lib', 'reserveFund2027Engine.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  // 1. Exact schedule math: DP-DULICH 120M + DP-YEP 20M = 140M across fromMonth=1..toMonth=12
  const schedDuLich = rfMod.computeReserveFundMonthlySchedule({ annualBudget: 120000000, fromMonth: 1, toMonth: 12 });
  const schedYep = rfMod.computeReserveFundMonthlySchedule({ annualBudget: 20000000, fromMonth: 1, toMonth: 12 });
  assert.equal(schedDuLich.ok, true);
  assert.equal(schedYep.ok, true);
  assert.equal(schedDuLich.monthlyPlan[0], 10000000);
  assert.equal(schedYep.monthlyPlan[0], 1666666);
  assert.equal(schedYep.monthlyPlan[11], 1666674, 'Remainder +8đ goes to T12');
  assert.equal(schedDuLich.sumPlan + schedYep.sumPlan, 140000000);

  // T1 accrual = 10,000,000 + 1,666,666 = 11,666,666đ; T12 = 11,666,674đ; Year total = 140,000,000đ (0đ drift!)
  const accT1 = rfMod.computeReserveFundAccrualForPeriod({
    annualBudgets: { 'DP-DULICH': 120000000, 'DP-YEP': 20000000 },
    fundsCatalog: [
      { code: 'DP-DULICH', label: 'Du lịch nhân sự', annualBudget: 120000000, fromMonth: 1, toMonth: 12 },
      { code: 'DP-YEP', label: 'YEP / Tổng kết năm', annualBudget: 20000000, fromMonth: 1, toMonth: 12 }
    ],
    periodType: 'month',
    year: 2027,
    month: 1
  });
  assert.equal(accT1.managementAccrualVnd, 11666666, 'Merging annualBudgets + fundsCatalog by code MUST NOT double-count (must be 11,666,666, NOT 23,333,332)');
  assert.equal(accT1.totalAnnualBudgetVnd, 140000000);

  const accT12 = rfMod.computeReserveFundAccrualForPeriod({
    annualBudgets: { 'DP-DULICH': 120000000, 'DP-YEP': 20000000 },
    periodType: 'month',
    year: 2027,
    month: 12
  });
  assert.equal(accT12.managementAccrualVnd, 11666674);

  const accYear = rfMod.computeReserveFundAccrualForPeriod({
    annualBudgets: { 'DP-DULICH': 120000000, 'DP-YEP': 20000000 },
    periodType: 'year',
    year: 2027
  });
  assert.equal(accYear.managementAccrualVnd, 140000000);

  // 2. Full computeUnifiedSummaryReport verification: ZERO double-counting between Group II/VI, Group VII, Cashflow & 1% Lan Anh
  const rep = reportsMod.computeUnifiedSummaryReport({
    periodType: 'month',
    periodKey: '2027-01',
    office: 'ALL',
    mode: 'compare',
    orders: [
      {
        orderCode: 'TIMESBK-PROOF-01',
        status: 'confirmed',
        bookingDate: '2027-01-03',
        checkIn: '2027-01-08',
        checkOut: '2027-01-10',
        branchCode: 'VPĐN',
        totalReceivable: 100000000,
        totalNet: 60000000,
        totalPayable: 60000000
      }
    ],
    vouchers: [
      {
        voucherId: 'PT-P1',
        voucherType: 'PT',
        direction: 'IN',
        orderCode: 'TIMESBK-PROOF-01',
        branchCode: 'VPĐN',
        amount: 100000000,
        statementDate: '2027-01-04',
        accountGroup: 'COMPANY_BANK',
        isReconciled: true,
        isVerified: true
      },
      {
        voucherId: 'PC-P1',
        voucherType: 'PC',
        direction: 'OUT',
        orderCode: 'TIMESBK-PROOF-01',
        branchCode: 'VPĐN',
        amount: 60000000,
        actualPaidVnd: 60000000,
        status: 'paid',
        isPaid: true,
        isReconciled: true,
        isVerified: true,
        linkedBankTxId: 'GD_SUP_P1',
        statementDate: '2027-01-05',
        accountGroup: 'COMPANY_BANK',
        category30: 'THANH_TOAN_NCC'
      },
      {
        voucherId: 'PC-DP-P1',
        voucherNo: 'PC-DP-P1',
        voucherType: 'PC',
        direction: 'OUT',
        reconcileCategory30: 'QUY_DU_PHONG',
        reserveFundCode: 'DP-DULICH',
        branchCode: 'HQ',
        amount: 4000000,
        actualPaidVnd: 4000000,
        status: 'paid',
        isPaid: true,
        isReconciled: true,
        isVerified: true,
        linkedBankTxId: 'GD_DP_P1',
        statementDate: '2027-01-12',
        accountGroup: 'COMPANY_BANK'
      }
    ],
    reserveFundBudgets: { 'DP-DULICH': 120000000, 'DP-YEP': 20000000 },
    reserveFunds: [
      { code: 'DP-DULICH', label: 'Du lịch nhân sự', annualBudget: 120000000, fromMonth: 1, toMonth: 12 },
      { code: 'DP-YEP', label: 'YEP / Tổng kết năm', annualBudget: 20000000, fromMonth: 1, toMonth: 12 }
    ]
  });

  const byId = (id) => rep.groups.find((g) => g.id === id);
  // Group II & VI MUST strictly exclude reserve fund voucher (4M) and planned accrual (11.666.666)
  assert.equal(byId('GROUP_II_COSTS').actual.TOTAL, 60000000);
  assert.equal(byId('GROUP_II_COSTS').projected.TOTAL, 60000000);
  assert.equal(byId('GROUP_VI_OTHER_COSTS').actual.TOTAL, 0);
  assert.equal(byId('GROUP_VI_OTHER_COSTS').projected.TOTAL, 0);

  // Group VII: Operating Profit = 40M
  //   Projected = 40M - 11,666,666 (planned accrual ONCE) = 28,333,334
  //   Actual    = 40M - 4,000,000 (actual bank spend ONCE) = 36,000,000
  const g7 = byId('GROUP_VII_COMPANY_NET_PL');
  assert.equal(g7.projected.TOTAL, 28333334);
  assert.equal(g7.actual.TOTAL, 36000000);
  assert.equal(g7.subRows.find((s) => s.key === 'reserve_fund_accrual').projected.TOTAL, 11666666);
  assert.equal(g7.subRows.find((s) => s.key === 'reserve_fund_accrual').actual.TOTAL, null);
  assert.equal(g7.subRows.find((s) => s.key === 'reserve_fund_actual_spend').actual.TOTAL, 4000000);
  assert.equal(g7.subRows.find((s) => s.key === 'reserve_fund_actual_spend').projected.TOTAL, null);
  assert.equal(g7.subRows.find((s) => s.key === 'reserve_fund_variance').actual.TOTAL, 7666666);

  // Cashflow includes 60M supplier + 4M actual reserve spend = 64M ONCE (NEVER 68M, NEVER includes 11.666.666 plan!)
  assert.equal(rep.cashflowByAccount.total.outVnd, 64000000);
  assert.equal(rep.reserveFundLink.additionalCashflowReserveDeltaVnd, 0);
  assert.equal(rep.reserveFundLink.doubleDeductionPrevented, true);
  assert.equal(rep.reserveFundLink.lanAnhBonus.baseVnd, 36000000);
  assert.equal(rep.reserveFundLink.lanAnhBonus.bonusVnd, 360000);
});

// ============================================================================
// TC04: Strict Hygiene & Zero hardcoded 2026-12 in OpsFinanceHubView.js
// ============================================================================
test('v6.11.89 [TC04] Hygiene: ZERO Unicode Emoji, ZERO external CDN, ZERO hardcoded 2026-12/12/2026/2026-Q4 in OpsFinanceHubView.js', () => {
  const hubSrc = readRepo('src/views/ops/OpsFinanceHubView.js');
  const testSrc = readRepo('tests/v61189_t36_lan2_finance.test.cjs');
  for (const [name, src] of [
    ['src/views/ops/OpsFinanceHubView.js', hubSrc],
    ['tests/v61189_t36_lan2_finance.test.cjs', testSrc]
  ]) {
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${name}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN found in ${name}`);
  }
  assert.equal(/['"]2026-12['"]/.test(hubSrc), false, 'Hardcoded 2026-12 literal must not exist in OpsFinanceHubView.js');
  assert.equal(/['"]2026-Q4['"]/.test(hubSrc), false, 'Hardcoded 2026-Q4 literal must not exist in OpsFinanceHubView.js');
  assert.equal(/12\/2026/.test(hubSrc), false, 'Hardcoded 12/2026 literal must not exist in OpsFinanceHubView.js');
});
