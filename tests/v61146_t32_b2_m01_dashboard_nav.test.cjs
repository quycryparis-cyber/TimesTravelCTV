'use strict';

/**
 * Times Travel CTV v6.11.46 (Thẻ 32 Đợt 2/3 — b2-m01-dashboard-nav, Mục #1 M01 [1.1] Phương án A)
 * Real Happy DOM verification for standardized 3-layer Dashboard -> Workspace -> FinanceHub -> Reconcile navigation:
 *   TC01: OpsRoleDashboardV696View (Founder/Manager, NV005 General Accountant, NV007 Payment Accountant):
 *         - Đã thu -> finance/reconcile/PT (never PTC), carries ym/period/dateFrom/dateTo/branch/fundAccountGroup
 *         - Đã chi NCC -> finance/reconcile/PC (never PTC), carries ym/period/dateFrom/dateTo/branch/fundAccountGroup
 *         - Còn phải thu -> finance/debts/customer_supplier_debt (mode=congno, debtSide=customer, onlyRemainingPositive=true),
 *           carries ym/period/dateFrom/dateTo/branch and OMITS fundAccountGroup
 *   TC02: OpsDashboardView (Smart Dashboard — Founder & Accountant):
 *         - actual_received -> PT (never PTC or bogus tab:'all'), carries full filters
 *         - actual_paid -> PC (never PTC), carries full filters
 *         - debt_customer_receivable -> congno customer debt with onlyRemainingPositive:true & NO fundAccountGroup
 *   TC03: OpsReconcileView direct reception & filtering:
 *         - Accepts params.tab, params.voucherType, AND fallback params.direction ('in'->'PT', 'out'->'PC')
 *         - Filters PT/PC accurately by ym/dateFrom..dateTo, branch, fundAccountGroup; excludes PTC/unverified
 *         - In congno + debtSide:'customer' + onlyRemainingPositive:true: defaults to RECEIVABLE, shows ONLY
 *           remainingReceivable > 0 matching period & branch, and strictly ignores fundAccountGroup
 *   TC04: End-to-End 3-layer integration (OpsRoleDashboardV696View -> OpsWorkspaceApp -> OpsFinanceHubView -> OpsReconcileView)
 *         verifying zero dropped params across all 3 clicks (Đã thu, Đã chi NCC, Còn phải thu)
 *   TC05: Hygiene & 0-KB CTV isolation (0 Unicode Emoji, 0 External CDN, 0 CTV imports)
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 45) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

const ACTOR_FOUNDER = {
  email: 'book.timestravel@gmail.com',
  name: 'Founder Times',
  staffId: 'NV001',
  staffRole: 'super_admin',
  isSuperAdmin: true,
  isFounderViewer: true,
  canViewAllBranches: true,
  canSeeActualPaid: true
};

const ACTOR_NV005 = {
  email: 'dieuhanh.timestravel@gmail.com',
  name: 'Lan Anh',
  staffId: 'NV005',
  staffRole: 'accountant',
  accountingSubrole: 'accountant_general',
  isStrictAccountant: true,
  isGeneralAccountant: true,
  isAccountant: true,
  canMutateFinanceVouchers: true,
  canSeeActualPaid: true,
  canViewAllBranches: true
};

const ACTOR_NV007 = {
  email: 'kttt@timestravel.vn',
  name: 'Phương Linh',
  staffId: 'NV007',
  staffRole: 'accountant_payment',
  accountingSubrole: 'accountant_payment',
  isPaymentAccountant: true,
  canSeeActualPaid: true,
  canViewAllBranches: true
};

function withDom(fn, { width = 1280, height = 900 } = {}) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = [
      'window', 'document', 'Event', 'Node', 'HTMLElement',
      'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys.slice(2)) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

function makeFounderRoleFixture(ym = '2027-01', period = 'this_month') {
  return {
    ok: true,
    roleKey: 'founder',
    ym,
    filters: { ym, period },
    financialSummary: {
      totalReceivable: 500_000_000,
      actualReceived: 320_000_000,
      remainingReceivable: 180_000_000,
      totalNet: 380_000_000,
      actualPaid: 260_000_000,
      remainingPayable: 120_000_000,
      missingNetOrdersCount: 0
    },
    profitSummary: {
      projectedProfit: 120_000_000,
      realizedProfit: 95_000_000,
      operatingExpense: 25_000_000,
      realizedProfitAfterOpEx: 70_000_000
    },
    monthlyTrend: [],
    branchNetProfits: [],
    actionQueue: { overdueCtvRequests: 0, pendingReconcileReceipts: 1, missingNetOrders: 0 },
    serviceCalendar: { ym, days: {} },
    topSales: [],
    topLoyalCustomers: []
  };
}

function makeMixedFinanceFixture() {
  return {
    vouchers: [
      {
        voucherNo: 'PTC9001',
        voucherType: 'PTC',
        status: 'pending',
        amount: 4_000_000,
        orderCode: 'TIMESBK0101',
        branch: 'VPĐN',
        voucherDate: '2027-01-05',
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        partyName: 'Khách PTC chờ đối soát'
      },
      {
        voucherNo: 'PT9001',
        voucherType: 'PT',
        status: 'active',
        bankTxId: 'GD9001',
        isVerified: true,
        exportablePdf: true,
        amount: 12_000_000,
        orderCode: 'TIMESBK0101',
        branch: 'VPĐN',
        voucherDate: '2027-01-10',
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        partyName: 'Khách PT ĐN T1 Công ty'
      },
      {
        voucherNo: 'PT9002',
        voucherType: 'PT',
        status: 'active',
        bankTxId: 'GD9002',
        isVerified: true,
        exportablePdf: true,
        amount: 8_500_000,
        orderCode: 'TIMESBK0102',
        branch: 'VPHN',
        voucherDate: '2027-01-11',
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        partyName: 'Khách PT HN (sai VP)'
      },
      {
        voucherNo: 'PT9003',
        voucherType: 'PT',
        status: 'active',
        bankTxId: 'GD9003',
        isVerified: true,
        exportablePdf: true,
        amount: 7_000_000,
        orderCode: 'TIMESBK0103',
        branch: 'VPĐN',
        voucherDate: '2026-12-20',
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        partyName: 'Khách PT ĐN T12 (sai tháng)'
      },
      {
        voucherNo: 'PT9004',
        voucherType: 'PT',
        status: 'active',
        bankTxId: 'GD9004',
        isVerified: true,
        exportablePdf: true,
        amount: 6_000_000,
        orderCode: 'TIMESBK0104',
        branch: 'VPĐN',
        voucherDate: '2027-01-12',
        accountGroup: 'PL_ACCOUNT',
        fundAccountGroup: 'PL_ACCOUNT',
        partyName: 'Khách PT ĐN TK PL (sai nguồn tiền)'
      },
      {
        voucherNo: 'PT9005',
        voucherType: 'PT',
        status: 'pending_verify',
        isVerified: false,
        amount: 3_000_000,
        orderCode: 'TIMESBK0101',
        branch: 'VPĐN',
        voucherDate: '2027-01-12',
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        partyName: 'Khách PT chưa xác nhận'
      },
      {
        voucherNo: 'PC9001',
        voucherType: 'PC',
        status: 'paid',
        disbursementStatus: 'paid',
        reconciled: true,
        amount: 9_000_000,
        actualPaidVnd: 9_000_000,
        remainingToPayVnd: 0,
        orderCode: 'TIMESBK0101',
        branch: 'VPĐN',
        voucherDate: '2027-01-14',
        statementDate: '2027-01-14',
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        supplierName: 'NCC ĐN T1 Công ty'
      },
      {
        voucherNo: 'PC9002',
        voucherType: 'PC',
        status: 'paid',
        disbursementStatus: 'paid',
        reconciled: true,
        amount: 5_500_000,
        actualPaidVnd: 5_500_000,
        remainingToPayVnd: 0,
        orderCode: 'TIMESBK0102',
        branch: 'VPHN',
        voucherDate: '2027-01-14',
        statementDate: '2027-01-14',
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        supplierName: 'NCC HN (sai VP)'
      },
      {
        voucherNo: 'PC9003',
        voucherType: 'PC',
        status: 'paid',
        disbursementStatus: 'paid',
        reconciled: true,
        amount: 4_500_000,
        actualPaidVnd: 4_500_000,
        remainingToPayVnd: 0,
        orderCode: 'TIMESBK0104',
        branch: 'VPĐN',
        voucherDate: '2027-01-15',
        statementDate: '2027-01-15',
        accountGroup: 'PL_ACCOUNT',
        fundAccountGroup: 'PL_ACCOUNT',
        supplierName: 'NCC ĐN TK PL (sai nguồn tiền)'
      }
    ],
    orders: [
      {
        orderCode: 'TIMESBK_DEBT_OK1',
        guestRepName: 'Khách Nợ ĐN 1',
        primaryServiceName: 'Resort A Đà Nẵng',
        branchCode: 'VPĐN',
        bookedDate: '2027-01-08',
        status: 'confirmed',
        totalReceivable: 10_000_000,
        actualReceived: 4_000_000,
        totalPayable: 7_000_000,
        actualPaid: 2_000_000,
        fundAccountGroup: 'COMPANY_BANK'
      },
      {
        // Customer debt on VPĐN in 2027-01 paid partially via PL_ACCOUNT — MUST STILL APPEAR when Dashboard had COMPANY_BANK!
        orderCode: 'TIMESBK_DEBT_OK2_PL',
        guestRepName: 'Khách Nợ ĐN 2 (TK PL)',
        primaryServiceName: 'Resort B Đà Nẵng',
        branchCode: 'VPĐN',
        bookedDate: '2027-01-12',
        status: 'confirmed',
        totalReceivable: 8_000_000,
        actualReceived: 3_000_000,
        totalPayable: 6_000_000,
        actualPaid: 0,
        fundAccountGroup: 'PL_ACCOUNT'
      },
      {
        // Paid in full (remainingReceivable === 0) -> MUST BE EXCLUDED!
        orderCode: 'TIMESBK_PAID_ZERO',
        guestRepName: 'Khách Đã Thu Đủ',
        primaryServiceName: 'Resort C',
        branchCode: 'VPĐN',
        bookedDate: '2027-01-10',
        status: 'confirmed',
        totalReceivable: 5_000_000,
        actualReceived: 5_000_000,
        totalPayable: 4_000_000,
        actualPaid: 4_000_000
      },
      {
        // Overpaid refund-only order (remainingReceivable === 0, refundReq > 0) -> MUST BE EXCLUDED when onlyRemainingPositive=true!
        orderCode: 'TIMESBK_REFUND_ONLY',
        guestRepName: 'Khách Chờ Hoàn Dư',
        primaryServiceName: 'Resort D',
        branchCode: 'VPĐN',
        bookedDate: '2027-01-11',
        status: 'confirmed',
        totalReceivable: 4_000_000,
        actualReceived: 6_000_000,
        customerRefundRequired: 2_000_000,
        totalPayable: 3_000_000,
        actualPaid: 0
      },
      {
        // Cancelled order -> MUST BE EXCLUDED when onlyRemainingPositive=true!
        orderCode: 'TIMESBK_CANCELLED',
        guestRepName: 'Khách Đơn Hủy',
        primaryServiceName: 'Resort E',
        branchCode: 'VPĐN',
        bookedDate: '2027-01-11',
        status: 'cancelled',
        totalReceivable: 5_000_000,
        actualReceived: 0,
        totalPayable: 4_000_000,
        actualPaid: 0
      },
      {
        // Wrong branch (VPHN vs VPĐN) -> MUST BE EXCLUDED!
        orderCode: 'TIMESBK_WRONG_BRANCH',
        guestRepName: 'Khách Nợ Hà Nội',
        primaryServiceName: 'Resort HN',
        branchCode: 'VPHN',
        bookedDate: '2027-01-10',
        status: 'confirmed',
        totalReceivable: 12_000_000,
        actualReceived: 2_000_000,
        totalPayable: 9_000_000,
        actualPaid: 0
      },
      {
        // Wrong month (2026-12 vs 2027-01) -> MUST BE EXCLUDED!
        orderCode: 'TIMESBK_WRONG_MONTH',
        guestRepName: 'Khách Nợ T12',
        primaryServiceName: 'Resort Old',
        branchCode: 'VPĐN',
        bookedDate: '2026-12-22',
        status: 'confirmed',
        totalReceivable: 9_000_000,
        actualReceived: 1_000_000,
        totalPayable: 7_000_000,
        actualPaid: 0
      }
    ]
  };
}

test('T32-B2-M01 [TC01] OpsRoleDashboardV696View: Đã thu -> PT, Đã chi NCC -> PC, Còn phải thu -> Debts Customer (>0, no fundAccountGroup), preserving ym/period/dateRange/branch', withDom(async (win, doc) => {
  const { renderOpsRoleDashboardV696View } = await importEsm('src', 'views', 'ops', 'OpsRoleDashboardV696View.js');

  const navCalls = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const cleanup = await renderOpsRoleDashboardV696View(host, {
    doc,
    actor: ACTOR_FOUNDER,
    client: {
      getRoleDashboardV696: async (req) => makeFounderRoleFixture(req.ym || '2027-01', req.period || 'this_month')
    },
    onNavigate: (route, navParams) => navCalls.push({ route, navParams })
  }, {
    ym: '2027-01',
    period: 'this_month',
    branch: 'VPĐN',
    fundAccountGroup: 'COMPANY_BANK'
  });
  await tick(60);

  // 1) Click Đã thu -> PT (NOT PTC) with ym, period, dateFrom, dateTo, branch, fundAccountGroup
  host.querySelector('[data-kpi-card="actual_received"]').click();
  assert.equal(navCalls.length, 1);
  assert.equal(navCalls[0].route, 'finance');
  assert.equal(navCalls[0].navParams.section, 'reconcile');
  assert.equal(navCalls[0].navParams.subTab, 'reconcile_2027');
  assert.equal(navCalls[0].navParams.mode, 'thuchi');
  assert.equal(navCalls[0].navParams.tab, 'PT');
  assert.equal(navCalls[0].navParams.voucherType, 'PT');
  assert.equal(navCalls[0].navParams.direction, 'in');
  assert.equal(navCalls[0].navParams.ym, '2027-01');
  assert.equal(navCalls[0].navParams.period, 'this_month');
  assert.equal(navCalls[0].navParams.dateFrom, '2027-01-01');
  assert.equal(navCalls[0].navParams.dateTo, '2027-01-31');
  assert.equal(navCalls[0].navParams.branch, 'VPĐN');
  assert.equal(navCalls[0].navParams.branchCode, 'VPĐN');
  assert.equal(navCalls[0].navParams.fundAccountGroup, 'COMPANY_BANK');

  // 2) Click Đã chi NCC -> PC (NOT PTC) with full filters
  host.querySelector('[data-kpi-card="actual_paid"]').click();
  assert.equal(navCalls.length, 2);
  assert.equal(navCalls[1].route, 'finance');
  assert.equal(navCalls[1].navParams.section, 'reconcile');
  assert.equal(navCalls[1].navParams.subTab, 'reconcile_2027');
  assert.equal(navCalls[1].navParams.mode, 'thuchi');
  assert.equal(navCalls[1].navParams.tab, 'PC');
  assert.equal(navCalls[1].navParams.voucherType, 'PC');
  assert.equal(navCalls[1].navParams.direction, 'out');
  assert.equal(navCalls[1].navParams.ym, '2027-01');
  assert.equal(navCalls[1].navParams.period, 'this_month');
  assert.equal(navCalls[1].navParams.branch, 'VPĐN');
  assert.equal(navCalls[1].navParams.fundAccountGroup, 'COMPANY_BANK');

  // 3) Click Còn phải thu -> Tài chính -> Công nợ -> Công nợ khách hàng (>0), giữ ym/period/branch, KHÔNG fundAccountGroup!
  host.querySelector('[data-kpi-card="remaining_receivable"]').click();
  assert.equal(navCalls.length, 3);
  assert.equal(navCalls[2].route, 'finance');
  assert.equal(navCalls[2].navParams.section, 'debts');
  assert.equal(navCalls[2].navParams.subTab, 'customer_supplier_debt');
  assert.equal(navCalls[2].navParams.mode, 'congno');
  assert.equal(navCalls[2].navParams.debtSide, 'customer');
  assert.equal(navCalls[2].navParams.debtTab, 'RECEIVABLE');
  assert.equal(navCalls[2].navParams.onlyRemainingPositive, true);
  assert.equal(navCalls[2].navParams.ym, '2027-01');
  assert.equal(navCalls[2].navParams.period, 'this_month');
  assert.equal(navCalls[2].navParams.dateFrom, '2027-01-01');
  assert.equal(navCalls[2].navParams.dateTo, '2027-01-31');
  assert.equal(navCalls[2].navParams.branch, 'VPĐN');
  assert.equal(navCalls[2].navParams.branchCode, 'VPĐN');
  assert.equal(navCalls[2].navParams.fundAccountGroup, undefined, 'Còn phải thu MUST NOT carry fundAccountGroup');
  cleanup();

  // 4) Custom date range preservation on Founder Dashboard
  const customNav = [];
  const hostCustom = doc.createElement('div');
  doc.body.appendChild(hostCustom);
  const cCustom = await renderOpsRoleDashboardV696View(hostCustom, {
    doc,
    actor: ACTOR_FOUNDER,
    client: {
      getRoleDashboardV696: async () => makeFounderRoleFixture('2027-01', 'custom')
    },
    onNavigate: (route, navParams) => customNav.push({ route, navParams })
  }, {
    period: 'custom',
    dateFrom: '2027-01-05',
    dateTo: '2027-01-20',
    branch: 'VPHN',
    fundAccountGroup: 'PL_ACCOUNT'
  });
  await tick(50);
  hostCustom.querySelector('[data-kpi-card="actual_received"]').click();
  assert.equal(customNav[0].navParams.tab, 'PT');
  assert.equal(customNav[0].navParams.period, 'custom');
  assert.equal(customNav[0].navParams.dateFrom, '2027-01-05');
  assert.equal(customNav[0].navParams.dateTo, '2027-01-20');
  assert.equal(customNav[0].navParams.branch, 'VPHN');
  assert.equal(customNav[0].navParams.fundAccountGroup, 'PL_ACCOUNT');
  cCustom();

  // 5) NV005 General Accountant: Còn phải thu & Thực thu đã xác nhận & Phải thu khách
  const nv005Nav = [];
  const hostNv5 = doc.createElement('div');
  doc.body.appendChild(hostNv5);
  const cNv5 = await renderOpsRoleDashboardV696View(hostNv5, {
    doc,
    actor: ACTOR_NV005,
    client: {
      getRoleDashboardV696: async () => ({
        ok: true,
        roleKey: 'accountant_general',
        ym: '2027-01',
        filters: { ym: '2027-01', period: 'this_month' },
        financialOverview: { totalReceivable: 100_000_000, confirmedReceived: 70_000_000, remainingReceivable: 30_000_000, remainingPayable: 20_000_000, projectedProfit: 20_000_000, realizedProfit: 15_000_000 },
        costAndProfit: { operatingExpense: 5_000_000, realizedProfitAfterOpEx: 10_000_000, missingNetOrdersCount: 0, unallocatedCount: 0 },
        debts: { customerReceivable: 30_000_000, supplierPayable: 20_000_000, staffAdvance: 0, hasDirectorDebtBook: true },
        periodEndTasks: { pendingReconcileReceipts: 0, unallocatedItems: 0, missingNetOrders: 0, pendingCommissionApproval: 0, unclassifiedExpenses: 0 }
      })
    },
    onNavigate: (route, navParams) => nv005Nav.push({ route, navParams })
  }, { ym: '2027-01', period: 'this_month', branch: 'VPPT', fundAccountGroup: 'NTS_ACCOUNT' });
  await tick(50);

  hostNv5.querySelector('[data-kpi-card="confirmed_received"]').click();
  hostNv5.querySelector('[data-kpi-card="remaining_receivable"]').click();
  assert.equal(nv005Nav[0].navParams.tab, 'PT');
  assert.equal(nv005Nav[0].navParams.fundAccountGroup, 'NTS_ACCOUNT');
  assert.equal(nv005Nav[0].navParams.branch, 'VPPT');
  assert.equal(nv005Nav[1].navParams.section, 'debts');
  assert.equal(nv005Nav[1].navParams.debtSide, 'customer');
  assert.equal(nv005Nav[1].navParams.onlyRemainingPositive, true);
  assert.equal(nv005Nav[1].navParams.fundAccountGroup, undefined);
  cNv5();

  // 6) NV007 Payment Accountant: Thực thu đã xác nhận -> PT, Thực chi đã xác nhận -> PC
  const nv007Nav = [];
  const hostNv7 = doc.createElement('div');
  doc.body.appendChild(hostNv7);
  const cNv7 = await renderOpsRoleDashboardV696View(hostNv7, {
    doc,
    actor: ACTOR_NV007,
    client: {
      getRoleDashboardV696: async () => ({
        ok: true,
        roleKey: 'accountant_payment',
        ym: '2027-01',
        filters: { ym: '2027-01', period: 'this_month' },
        supplierPayments: { remainingPayable: 50_000_000, remainingCount: 2, dueTodayAmount: 0, dueTodayCount: 0, overdueAmount: 0, overdueCount: 0, dueNext7DaysAmount: 0, dueNext7DaysCount: 0, laterOrNoDueCount: 2 },
        paymentPriorities: [],
        actualCashflow: { confirmedReceived: 80_000_000, confirmedPaid: 40_000_000, pendingReconcileCash: 0, pendingDisbursementCount: 0 },
        fundSources: { companyBank: 1, plBank: 1, ntsBank: 1, otherBank: 1 },
        actionQueue: { paymentRequests: 0, unreconciledUnc: 0, missingDueDate: 0 },
        supplierFunds: { prepaidBalance: 0, activeVouchersCount: 0, incompleteAllocationsCount: 0 }
      })
    },
    onNavigate: (route, navParams) => nv007Nav.push({ route, navParams })
  }, { ym: '2027-01', period: 'this_month', branch: 'HQ', fundAccountGroup: 'COMPANY_BANK' });
  await tick(50);

  hostNv7.querySelector('[data-kpi-card="confirmed_received"]').click();
  hostNv7.querySelector('[data-kpi-card="confirmed_paid"]').click();
  assert.equal(nv007Nav[0].navParams.tab, 'PT');
  assert.equal(nv007Nav[0].navParams.branch, 'HQ');
  assert.equal(nv007Nav[1].navParams.tab, 'PC');
  assert.equal(nv007Nav[1].navParams.branch, 'HQ');
  cNv7();
}));

test('T32-B2-M01 [TC02] OpsDashboardView (Smart Dashboard): actual_received -> PT, actual_paid -> PC, debt_customer_receivable -> customer debt (>0, no fundAccountGroup)', withDom(async (win, doc) => {
  const { renderOpsDashboardView } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');

  for (const roleView of ['founder', 'accountant']) {
    const navCalls = [];
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const cleanup = await renderOpsDashboardView(host, {
      doc,
      actor: roleView === 'founder' ? ACTOR_FOUNDER : ACTOR_NV005,
      client: {
        getSmartDashboard: async () => ({
          ok: true,
          roleView,
          ym: '2027-01',
          filters: { periodYm: '2027-01' },
          summary: {
            revenueVnd: 300_000_000,
            costVnd: 220_000_000,
            profitVnd: 80_000_000,
            actualReceivedVnd: 210_000_000,
            actualPaidVnd: 150_000_000,
            remainingReceivableVnd: 90_000_000,
            opexVnd: 10_000_000
          },
          debts: {
            customerReceivableVnd: 90_000_000,
            supplierPayableVnd: 70_000_000,
            staffAdvanceVnd: 2_000_000
          },
          directorDebt: { balanceVnd: 0, partyCount: 2 }
        })
      },
      onNavigate: (route, navParams) => navCalls.push({ route, navParams })
    }, {
      legacySmart: true,
      roleView,
      ym: '2027-01',
      period: 'this_month',
      branch: 'VPĐN',
      fundAccountGroup: 'PL_ACCOUNT'
    });
    await tick(60);

    host.querySelector('[data-drilldown-key="actual_received"]').click();
    host.querySelector('[data-drilldown-key="actual_paid"]').click();
    host.querySelector('[data-drilldown-key="debt_customer_receivable"]').click();

    assert.equal(navCalls.length, 3, `${roleView}: 3 drilldown clicks fired`);

    // 1) actual_received -> PT (NEVER PTC or 'all')
    assert.equal(navCalls[0].route, 'finance');
    assert.equal(navCalls[0].navParams.section, 'reconcile');
    assert.equal(navCalls[0].navParams.subTab, 'reconcile_2027');
    assert.equal(navCalls[0].navParams.tab, 'PT');
    assert.equal(navCalls[0].navParams.voucherType, 'PT');
    assert.equal(navCalls[0].navParams.direction, 'in');
    assert.equal(navCalls[0].navParams.ym, '2027-01');
    assert.equal(navCalls[0].navParams.period, 'this_month');
    assert.equal(navCalls[0].navParams.branch, 'VPĐN');
    assert.equal(navCalls[0].navParams.fundAccountGroup, 'PL_ACCOUNT');

    // 2) actual_paid -> PC (NEVER PTC)
    assert.equal(navCalls[1].route, 'finance');
    assert.equal(navCalls[1].navParams.section, 'reconcile');
    assert.equal(navCalls[1].navParams.subTab, 'reconcile_2027');
    assert.equal(navCalls[1].navParams.tab, 'PC');
    assert.equal(navCalls[1].navParams.voucherType, 'PC');
    assert.equal(navCalls[1].navParams.direction, 'out');
    assert.equal(navCalls[1].navParams.ym, '2027-01');
    assert.equal(navCalls[1].navParams.branch, 'VPĐN');
    assert.equal(navCalls[1].navParams.fundAccountGroup, 'PL_ACCOUNT');

    // 3) debt_customer_receivable -> congno customer debt (>0), preserves ym/period/branch, OMITS fundAccountGroup
    assert.equal(navCalls[2].route, 'finance');
    assert.equal(navCalls[2].navParams.section, 'debts');
    assert.equal(navCalls[2].navParams.mode, 'congno');
    assert.equal(navCalls[2].navParams.debtSide, 'customer');
    assert.equal(navCalls[2].navParams.debtTab, 'RECEIVABLE');
    assert.equal(navCalls[2].navParams.onlyRemainingPositive, true);
    assert.equal(navCalls[2].navParams.ym, '2027-01');
    assert.equal(navCalls[2].navParams.period, 'this_month');
    assert.equal(navCalls[2].navParams.branch, 'VPĐN');
    assert.equal(navCalls[2].navParams.fundAccountGroup, undefined, `${roleView}: Customer debt MUST NOT pass fundAccountGroup`);

    cleanup();
    host.remove();
  }
}));

test('T32-B2-M01 [TC03] OpsReconcileView: direction fallback (in->PT, out->PC), ym/branch/fund filters on PT/PC, and congno customer >0 ignoring fundAccountGroup', withDom(async (win, doc) => {
  const { renderOpsReconcileView } = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
  const fixture = makeMixedFinanceFixture();
  const mockClient = {
    listVouchers: async () => ({ vouchers: fixture.vouchers }),
    listBankTransactions: async () => ({ transactions: [] }),
    listOrders: async () => ({ orders: fixture.orders }),
    listFundLedgers: async () => ({ ledgers: [] }),
    listReconcileReviewQueue: async () => ({ items: [] }),
    getQrStaffPointsSummary: async () => ({ rows: [], totals: { qrPointsTotal: 0 } })
  };

  // 1) Fallback direction='in' (even if legacy tab='all' is present) -> PT confirmed ONLY, filtered by ym+branch+fundAccountGroup
  const hostIn = doc.createElement('div');
  doc.body.appendChild(hostIn);
  const cIn = await renderOpsReconcileView(hostIn, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: mockClient
  }, {
    mode: 'thuchi',
    tab: 'all',
    direction: 'in',
    ym: '2027-01',
    period: 'this_month',
    dateFrom: '2027-01-01',
    dateTo: '2027-01-31',
    branch: 'VPĐN',
    fundAccountGroup: 'COMPANY_BANK'
  });
  await tick(60);

  assert.ok(hostIn.querySelector('[data-voucher-tab="receipt"].is-active'), 'direction=in MUST activate Phiếu thu (PT) tab');
  assert.equal(hostIn.querySelector('[data-voucher-tab="pending_receipt"].is-active'), null, 'MUST NOT fall back to PTC');
  assert.ok(hostIn.querySelector('[data-voucher-no="PT9001"]'), 'Matching verified PT9001 (VPĐN, 2027-01, COMPANY_BANK) renders');
  assert.equal(hostIn.querySelector('[data-voucher-no="PTC9001"]'), null, 'PTC9001 MUST NOT appear on PT tab');
  assert.equal(hostIn.querySelector('[data-voucher-no="PT9002"]'), null, 'Wrong branch VPHN excluded');
  assert.equal(hostIn.querySelector('[data-voucher-no="PT9003"]'), null, 'Wrong month 2026-12 excluded');
  assert.equal(hostIn.querySelector('[data-voucher-no="PT9004"]'), null, 'Wrong fundAccountGroup PL_ACCOUNT excluded');
  assert.equal(hostIn.querySelector('[data-voucher-no="PT9005"]'), null, 'Unverified pending_verify PT9005 excluded');
  assert.ok(hostIn.querySelector('[data-account-group-filter="COMPANY_BANK"].is-active'), 'COMPANY_BANK chip is active');
  cIn();
  hostIn.remove();

  // 2) Fallback direction='out' -> PC tab ONLY, filtered by ym+branch+fundAccountGroup
  const hostOut = doc.createElement('div');
  doc.body.appendChild(hostOut);
  const cOut = await renderOpsReconcileView(hostOut, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: mockClient
  }, {
    mode: 'thuchi',
    direction: 'out',
    ym: '2027-01',
    period: 'this_month',
    dateFrom: '2027-01-01',
    dateTo: '2027-01-31',
    branch: 'VPĐN',
    fundAccountGroup: 'COMPANY_BANK'
  });
  await tick(60);

  assert.ok(hostOut.querySelector('[data-voucher-tab="payment"].is-active'), 'direction=out MUST activate Phiếu chi (PC) tab');
  assert.equal(hostOut.querySelector('[data-voucher-tab="pending_receipt"].is-active'), null, 'MUST NOT fall back to PTC');
  assert.ok(hostOut.querySelector('[data-voucher-no="PC9001"]'), 'Matching PC9001 renders');
  assert.equal(hostOut.querySelector('[data-voucher-no="PC9002"]'), null, 'Wrong branch VPHN PC9002 excluded');
  assert.equal(hostOut.querySelector('[data-voucher-no="PC9003"]'), null, 'Wrong fundAccountGroup PL_ACCOUNT PC9003 excluded');
  cOut();
  hostOut.remove();

  // 3) Cong no customer debt with onlyRemainingPositive:true -> RECEIVABLE active, ONLY >0 in VPĐN 2027-01, IGNORES fundAccountGroup!
  const hostDebt = doc.createElement('div');
  doc.body.appendChild(hostDebt);
  const cDebt = await renderOpsReconcileView(hostDebt, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: mockClient
  }, {
    mode: 'congno',
    debtSide: 'customer',
    onlyRemainingPositive: true,
    ym: '2027-01',
    period: 'this_month',
    dateFrom: '2027-01-01',
    dateTo: '2027-01-31',
    branch: 'VPĐN',
    // Even if a caller mistakenly passes fundAccountGroup, congno MUST ignore it for customer debt!
    fundAccountGroup: 'COMPANY_BANK'
  });
  await tick(60);

  const viewNode = hostDebt.querySelector('[data-ops-reconcile-mode="congno"]');
  assert.ok(viewNode);
  assert.equal(viewNode.getAttribute('data-active-debt-tab'), 'RECEIVABLE');
  assert.equal(viewNode.getAttribute('data-filter-only-remaining-positive'), 'true');
  assert.equal(viewNode.getAttribute('data-filter-fund-group'), '', 'fundAccountGroup MUST be ignored in congno mode');
  assert.ok(hostDebt.querySelector('[data-debt-tab="RECEIVABLE"].is-active'), 'Phải thu khách tab is active');

  const renderedDebtCodes = Array.from(hostDebt.querySelectorAll('[data-debt-order]')).map((el) => el.getAttribute('data-debt-order'));
  assert.deepEqual(
    renderedDebtCodes,
    ['TIMESBK_DEBT_OK1', 'TIMESBK_DEBT_OK2_PL'],
    'MUST show ONLY remainingReceivable > 0 orders in VPĐN & 2027-01, including PL_ACCOUNT (ignoring bank filter) and excluding 0-balance / refund-only / cancelled / wrong-branch / wrong-month'
  );
  cDebt();
  hostDebt.remove();
}));

test('T32-B2-M01 [TC04] End-to-End 3-layer Workspace wiring (Dashboard -> OpsWorkspaceApp -> OpsFinanceHubView -> OpsReconcileView): zero dropped params', withDom(async (win, doc) => {
  const { openOpsWorkspace, resolveFinanceDeepLink } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const fixture = makeMixedFinanceFixture();

  // Pure deep-link resolver check
  const recLink = resolveFinanceDeepLink('finance', {
    section: 'reconcile',
    subTab: 'reconcile_2027',
    tab: 'PT',
    voucherType: 'PT',
    direction: 'in',
    ym: '2027-01',
    period: 'this_month',
    dateFrom: '2027-01-01',
    dateTo: '2027-01-31',
    branch: 'VPĐN',
    fundAccountGroup: 'COMPANY_BANK'
  });
  assert.equal(recLink.kind, 'finance_hub');
  assert.equal(recLink.section, 'reconcile');
  assert.equal(recLink.params.tab, 'PT');
  assert.equal(recLink.params.voucherType, 'PT');
  assert.equal(recLink.params.ym, '2027-01');
  assert.equal(recLink.params.branch, 'VPĐN');
  assert.equal(recLink.params.fundAccountGroup, 'COMPANY_BANK');

  const debtLink = resolveFinanceDeepLink('finance', {
    section: 'debts',
    subTab: 'customer_supplier_debt',
    mode: 'congno',
    debtSide: 'customer',
    onlyRemainingPositive: true,
    ym: '2027-01',
    period: 'this_month',
    branch: 'VPĐN'
  });
  assert.equal(debtLink.kind, 'finance_hub');
  assert.equal(debtLink.section, 'debts');
  assert.equal(debtLink.subTab, 'customer_supplier_debt');
  assert.equal(debtLink.params.debtSide, 'customer');
  assert.equal(debtLink.params.onlyRemainingPositive, true);
  assert.equal(debtLink.params.fundAccountGroup, undefined);

  // Full openOpsWorkspace E2E click-through from Dashboard
  const handle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    params: { ym: '2027-01', period: 'this_month', branch: 'VPĐN', fundAccountGroup: 'COMPANY_BANK' },
    doc,
    actor: ACTOR_FOUNDER,
    client: {
      getBootstrap: async () => ({ ok: true, actor: ACTOR_FOUNDER, config: { activeDataEnv: 'live', gmailSendMode: 'preview_only' } }),
      listOpsNotifications: async () => ({ ok: true, notifications: [], unreadCount: 0 }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } }),
      checkOverdueCtvRequests30m: async () => ({ ok: true, overdueCount: 0 }),
      fetchCatalogIndex: async () => [],
      getRoleDashboardV696: async (req) => makeFounderRoleFixture(req.ym || '2027-01', req.period || 'this_month'),
      getFinanceHubSummary: async () => ({ ok: true, summary: {} }),
      getQrStaffPointsSummary: async () => ({ ok: true, rows: [], totals: { qrPointsTotal: 0 } }),
      listVouchers: async () => ({ ok: true, vouchers: fixture.vouchers }),
      listBankTransactions: async () => ({ ok: true, transactions: [] }),
      listOrders: async () => ({ ok: true, orders: fixture.orders }),
      listFundLedgers: async () => ({ ok: true, ledgers: [] }),
      listReconcileReviewQueue: async () => ({ ok: true, items: [] })
    }
  });
  await tick(90);

  const viewHost = handle.rootEl.querySelector('.ops-view-host');

  // Flow A: Click Đã thu on Dashboard -> Finance -> Đối soát -> tab PT (NOT PTC) with exact filters
  handle.rootEl.querySelector('[data-kpi-card="actual_received"]').click();
  await tick(90);
  assert.equal(viewHost.getAttribute('data-ops-finance-section'), 'reconcile');
  assert.equal(viewHost.getAttribute('data-ops-finance-tab'), 'PT');
  assert.equal(viewHost.getAttribute('data-ops-filter-ym'), '2027-01');
  assert.equal(viewHost.getAttribute('data-ops-filter-branch'), 'VPĐN');
  assert.equal(viewHost.getAttribute('data-ops-filter-fund-group'), 'COMPANY_BANK');
  assert.ok(handle.rootEl.querySelector('[data-active-zone="reconcile"]'));
  assert.ok(handle.rootEl.querySelector('[data-voucher-tab="receipt"].is-active'), 'E2E Đã thu lands directly on PT tab');
  assert.equal(handle.rootEl.querySelector('[data-voucher-tab="pending_receipt"].is-active'), null);
  assert.ok(handle.rootEl.querySelector('[data-voucher-no="PT9001"]'));
  assert.equal(handle.rootEl.querySelector('[data-voucher-no="PTC9001"]'), null);
  assert.equal(handle.rootEl.querySelector('[data-voucher-no="PT9002"]'), null);
  assert.equal(handle.rootEl.querySelector('[data-voucher-no="PT9004"]'), null);

  // Flow B: Return to Dashboard -> Click Đã chi NCC -> Finance -> Đối soát -> tab PC (NOT PTC) with exact filters
  await handle.navigate('dashboard', { ym: '2027-01', period: 'this_month', branch: 'VPĐN', fundAccountGroup: 'COMPANY_BANK' });
  await tick(80);
  handle.rootEl.querySelector('[data-kpi-card="actual_paid"]').click();
  await tick(90);
  assert.equal(viewHost.getAttribute('data-ops-finance-section'), 'reconcile');
  assert.equal(viewHost.getAttribute('data-ops-finance-tab'), 'PC');
  assert.equal(viewHost.getAttribute('data-ops-filter-ym'), '2027-01');
  assert.equal(viewHost.getAttribute('data-ops-filter-branch'), 'VPĐN');
  assert.equal(viewHost.getAttribute('data-ops-filter-fund-group'), 'COMPANY_BANK');
  assert.ok(handle.rootEl.querySelector('[data-voucher-tab="payment"].is-active'), 'E2E Đã chi NCC lands directly on PC tab');
  assert.equal(handle.rootEl.querySelector('[data-voucher-tab="pending_receipt"].is-active'), null);
  assert.ok(handle.rootEl.querySelector('[data-voucher-no="PC9001"]'));
  assert.equal(handle.rootEl.querySelector('[data-voucher-no="PC9002"]'), null);
  assert.equal(handle.rootEl.querySelector('[data-voucher-no="PC9003"]'), null);

  // Flow C: Return to Dashboard -> Click Còn phải thu -> Finance -> Công nợ -> Công nợ khách hàng (>0, no bank filter)
  await handle.navigate('dashboard', { ym: '2027-01', period: 'this_month', branch: 'VPĐN', fundAccountGroup: 'COMPANY_BANK' });
  await tick(80);
  handle.rootEl.querySelector('[data-kpi-card="remaining_receivable"]').click();
  await tick(90);
  assert.equal(viewHost.getAttribute('data-ops-finance-section'), 'debts');
  assert.equal(viewHost.getAttribute('data-ops-finance-subtab'), 'customer_supplier_debt');
  assert.equal(viewHost.getAttribute('data-ops-finance-debt-side'), 'customer');
  assert.equal(viewHost.getAttribute('data-ops-finance-only-remaining-positive'), 'true');
  assert.equal(viewHost.getAttribute('data-ops-filter-ym'), '2027-01');
  assert.equal(viewHost.getAttribute('data-ops-filter-branch'), 'VPĐN');
  assert.equal(viewHost.getAttribute('data-ops-filter-fund-group'), null, 'E2E Còn phải thu MUST NOT carry bank account filter');
  assert.ok(handle.rootEl.querySelector('[data-active-zone="debts"][data-active-subtab="customer_supplier_debt"]'));
  assert.ok(handle.rootEl.querySelector('[data-debt-tab="RECEIVABLE"].is-active'));

  const e2eDebtCodes = Array.from(handle.rootEl.querySelectorAll('[data-debt-order]')).map((el) => el.getAttribute('data-debt-order'));
  assert.deepEqual(e2eDebtCodes, ['TIMESBK_DEBT_OK1', 'TIMESBK_DEBT_OK2_PL']);

  handle.close();
}));

test('T32-B2-M01 [TC05] Hygiene & 0-KB CTV Isolation across all owned files', () => {
  const ownedFiles = [
    'src/views/ops/OpsRoleDashboardV696View.js',
    'src/views/ops/OpsDashboardView.js',
    'src/views/ops/OpsReconcileView.js',
    'src/views/ops/OpsFinanceHubView.js',
    'src/views/ops/OpsWorkspaceApp.js',
    'tests/v61146_t32_b2_m01_dashboard_nav.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
    if (rel.startsWith('src/views/ops/')) {
      assert.equal(/from\s+['"][^'"]*(?:CtvHub|PricingEngine|ctv-portal|prompt4\.js)/i.test(src), false, `CTV isolation violation in ${rel}`);
    }
  }
});
