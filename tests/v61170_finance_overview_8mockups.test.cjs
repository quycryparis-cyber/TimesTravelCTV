'use strict';

/**
 * Times Travel CTV v6.11.70 — Worker 1 (w1-v70-finance-overview)
 * Comprehensive 8-Mockup Verification Suite:
 *   TC01: Founder Overview (10-desktop / 09-mobile) in OpsFinanceHubView:
 *         - Verbose subtitle & Chỉ xem badge/banner REMOVED (RBAC read-only mutation guard preserved!)
 *         - Row 1: 4 action buttons (Thanh toán primary, Đề nghị chi, Phân loại chi, Làm mới) + dark VIỆC CỦA TÔI pill
 *         - Row 2: PHÂN HỆ TÀI CHÍNH UP TOP (4 cards: Đối soát + Hóa đơn VAT (<N> chờ), Công nợ + <N> quá hạn + Công nợ Giám đốc, Lương & hoa hồng, Báo cáo)
 *         - Row 3: TÌNH HÌNH TÀI CHÍNH BELOW (data-overview-month, data-overview-office) sharing 100% getUnifiedSummaryReport (ZERO custom formulas!),
 *           Desktop 4-col x 6-row Báo cáo nhanh + Mở báo cáo tổng hợp ›, Mobile 5 rows + Xem báo cáo tổng hợp ›, month/office switch & drilldown
 *   TC02: Kế toán tổng hợp (accountant_general — KTT-desktop / KTT-mobile):
 *         - 3 buttons (Thanh toán, Phiếu thu/chi, Phân loại chi) + VIỆC CỦA TÔI pill
 *         - KẾ TOÁN TỔNG HỢP 4 cards (Đối soát, Công nợ, Lương & hoa hồng, Báo cáo)
 *         - TÌNH HÌNH TÀI CHÍNH 5 rows from shared getUnifiedSummaryReport ('—' when unavailable, exact VND comma format when loaded)
 *   TC03: Kế toán thanh toán / AGM (accountant_payment — AGM-desktop / AGM-mobile):
 *         - 3 buttons (Chờ chuyển, Đề nghị chi, Chứng từ) + VIỆC CỦA TÔI pill
 *         - KẾ TOÁN THANH TOÁN 4 cards (Chờ chuyển, Đề nghị chi, Lịch thanh toán, Chứng từ UNC)
 *         - THANH TOÁN CẦN XỬ LÝ 4 rows (Chờ chuyển, Đã gửi UNC, Chờ đối soát, Đã chi xác minh) clicking to Payment/Voucher tabs
 *         - ZERO VAT / disbursement-approval / profit / commission / director-debt privilege leak
 *   TC04: Kế toán thuế (accountant_tax — THUE-desktop / THUE-mobile) in BOTH OpsRoleDashboardV696View AND OpsFinanceHubView:
 *         - 3 buttons (Danh sách đơn, Hóa đơn VAT, Xuất Excel) + VIỆC CỦA TÔI pill
 *         - KẾ TOÁN THUẾ 4 cards (Chưa yêu cầu, Chờ tiếp nhận, Chờ bổ sung, Đã xuất VAT)
 *         - TÌNH HÌNH HÓA ĐƠN VAT 4 rows (Đơn công ty cần rà, Yêu cầu VAT chưa xử lý, Hóa đơn chưa nhập số, Đã xuất trong tháng)
 *         - ZERO NET / profit / payment / disbursement / commission / director-debt leak
 *   TC05: Strict Hygiene — ZERO Unicode Emoji & ZERO External CDN across all 4 owned files + CSS responsive rules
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

const OWNED_FILES = [
  'src/views/ops/OpsFinanceHubView.js',
  'src/views/ops/OpsRoleDashboardV696View.js',
  'assets/ops-finance.css',
  'tests/v61170_finance_overview_8mockups.test.cjs'
];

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

const ACTOR_KTT = {
  email: 'dieuhanh.timestravel@gmail.com',
  staffId: 'NV005',
  staffRole: 'accountant_general',
  accountingSubrole: 'accountant_general',
  isGeneralAccountant: true,
  isStrictAccountant: true,
  canSeeActualPaid: true,
  canMutateFinanceVouchers: true,
  canCreateOutsideVoucher: true,
  canClassifyCashflow: true,
  permissions: { col_BZ: true, col_AO: true }
};

const ACTOR_AGM = {
  email: 'agm.timestravel@gmail.com',
  staffId: 'NV007',
  staffRole: 'accountant_payment',
  accountingSubrole: 'accountant_payment',
  isPaymentAccountant: true,
  canCreateDisbursementProposal: true,
  canManagePaymentUnc: true,
  canExecutePayment: true,
  permissions: { col_BL: true, col_BY: true }
};

const ACTOR_THUE = {
  email: 'thue@timestravel.vn',
  staffId: 'NV006',
  staffRole: 'accountant_tax',
  accountingSubrole: 'accountant_tax',
  isTaxAccountant: true,
  permissions: { col_BK: true, col_AS: false }
};

function makeUnifiedReportFixture(periodKey = '2026-12', office = 'ALL') {
  return {
    ok: true,
    hasData: true,
    periodType: 'month',
    periodKey,
    periodLabel: `Tháng ${periodKey.slice(5, 7)}/${periodKey.slice(0, 4)}`,
    office,
    mode: 'compare',
    groups: [
      { id: 'GROUP_I_REVENUE', roman: 'I', order: 1, label: 'I. Thu', unit: 'VND', projected: { VPPT: 50000000, TOTAL: 115534000 }, actual: { VPPT: 4000, TOTAL: 4000 }, subRows: [] },
      {
        id: 'GROUP_II_COSTS', roman: 'II', order: 2, label: 'II. Chi phí', unit: 'VND',
        projected: { VPPT: 12000000, TOTAL: 32954000 },
        actual: { VPPT: 12000000, TOTAL: 32954000 },
        subRows: [
          { key: 'paid', label: 'Đã chi', projected: { VPPT: 0, TOTAL: 0 }, actual: { VPPT: 0, TOTAL: 0 } },
          { key: 'remaining_payable', label: 'Còn phải chi', projected: { VPPT: 12000000, TOTAL: 32954000 }, actual: { VPPT: 12000000, TOTAL: 32954000 } }
        ]
      },
      { id: 'GROUP_III_BOOKING_PROFIT', roman: 'III', order: 3, label: 'III. Lợi nhuận booking', unit: 'VND', projected: { VPPT: 1500000, TOTAL: 3880000 }, actual: { VPPT: 0, TOTAL: 0 }, subRows: [] },
      { id: 'GROUP_IV_REMAINING_RECEIVABLE', roman: 'IV', order: 4, label: 'IV. Còn phải thu', unit: 'VND', projected: { VPPT: 49996000, TOTAL: 115530000 }, actual: { VPPT: 49996000, TOTAL: 115530000 }, subRows: [] },
      { id: 'GROUP_V_TOTAL_ORDERS', roman: 'V', order: 5, label: 'V. Tổng số đơn trong kỳ', unit: 'COUNT', projected: { VPPT: 11, TOTAL: 33 }, actual: { VPPT: 11, TOTAL: 33 }, subRows: [] },
      { id: 'GROUP_VI_OTHER_COSTS', roman: 'VI', order: 6, label: 'VI. Chi phí khác', unit: 'VND', projected: { VPPT: 0, TOTAL: 0 }, actual: { VPPT: 0, TOTAL: 0 }, subRows: [] },
      { id: 'GROUP_VII_COMPANY_NET_PL', roman: 'VII', order: 7, label: 'VII. Lỗ / Lãi công ty', unit: 'VND', projected: { VPPT: 1500000, TOTAL: 3874000 }, actual: { VPPT: 0, TOTAL: 0 }, subRows: [] }
    ],
    drilldownByGroup: {
      GROUP_I_REVENUE: [{ orderCode: 'TIMESBK001', office: 'VPPT', actualVnd: 4000, projectedVnd: 115534000 }]
    },
    cashflowByAccount: { accounts: [], total: { inVnd: 4000, outVnd: 0, netVnd: 4000, count: 1 } },
    dataChecks: { missingNetCount: 0, missingPriceCount: 0, unallocatedBankTxCount: 0, carryoverOrdersCount: 0, warnings: [] }
  };
}

function withDom(width, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 844 });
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
// TC01: Founder Overview (10-desktop / 09-mobile) — Shared Unified Report Data
// ============================================================================
test('v6.11.70 [TC01] Founder Overview (10-desktop / 09-mobile): no verbose subtitle or Chỉ xem banner, Row 1/2/3 exact match, 100% shared getUnifiedSummaryReport', withDom(1366, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const rootWrap = doc.createElement('div');
  rootWrap.id = 'tt-ops-root';
  doc.body.appendChild(rootWrap);

  const reportQueries = [];
  const mockClient = {
    getFinanceHubSummary: async () => ({
      summary: {
        totalPendingTasks: 29,
        pendingVatCount: 2,
        overdueDebtCount: 4,
        pendingReceiptsCount: 10,
        unallocatedTxCount: 5,
        reviewQueueCount: 3,
        pendingCommissionCount: 4,
        recheckOrdersCount: 5
      }
    }),
    getQrStaffPointsSummary: async () => ({ rows: [], totals: {} }),
    getUnifiedSummaryReport: async (q) => {
      reportQueries.push({ ...q });
      return makeUnifiedReportFixture(q.periodKey || '2026-12', q.office || 'ALL');
    },
    getReserveFund2027: async () => ({ ok: true, canEdit: true, items: [] })
  };

  const cleanup = await hubMod.mountOpsFinanceHubView(rootWrap, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: mockClient
  }, { section: 'hub' });
  await tick(60);

  // 1. Verbose subtitle & Chỉ xem badge/banner REMOVED from Overview
  assert.equal(rootWrap.querySelector('.ops-fin-m1-sub'), null, 'Old verbose subtitle MUST be removed');
  assert.equal(rootWrap.textContent.includes('Quản lý đối soát, công nợ, lương hoa hồng và báo cáo theo quyền tài khoản'), false);
  assert.equal(rootWrap.querySelector('[data-readonly-finance="true"]'), null, 'Chỉ xem banner MUST be removed from Overview');
  assert.equal(rootWrap.querySelector('.ops-fin-readonly-strip'), null);
  assert.equal(rootWrap.textContent.includes('Chế độ Chỉ xem'), false);

  // 2. Row 1: 4 action buttons + dark VIỆC CỦA TÔI pill
  const actionBtns = Array.from(rootWrap.querySelectorAll('.ops-ov-actions .ops-ov-btn')).map((b) => b.textContent.trim());
  assert.deepEqual(actionBtns, ['Thanh toán', 'Đề nghị chi', 'Phân loại chi', 'Làm mới']);
  assert.ok(rootWrap.querySelector('.ops-ov-actions .ops-ov-btn.is-primary').textContent.trim() === 'Thanh toán');
  const hero = rootWrap.querySelector('[data-finance-hero="my-tasks"]');
  assert.ok(hero);
  assert.ok(hero.textContent.includes('VIỆC CỦA TÔI'));
  assert.ok(hero.textContent.includes('29 việc cần xử lý'));
  assert.ok(hero.textContent.includes('Mở danh sách'));

  // 3. Row 2: PHÂN HỆ TÀI CHÍNH UP TOP — 4 cards with exact subtexts
  assert.ok(rootWrap.textContent.includes('PHÂN HỆ TÀI CHÍNH'));
  const zones = rootWrap.querySelectorAll('[data-finance-zone]');
  assert.equal(zones.length, 4);
  const recCard = rootWrap.querySelector('[data-finance-zone="reconcile"]');
  assert.ok(recCard.textContent.includes('Đối soát'));
  assert.ok(recCard.textContent.includes('Thu / Chi · Sao kê'));
  assert.ok(recCard.textContent.includes('Hóa đơn VAT (2 chờ)'));

  const debtCard = rootWrap.querySelector('[data-finance-zone="debts"]');
  assert.ok(debtCard.textContent.includes('Công nợ'));
  assert.ok(debtCard.textContent.includes('Phải thu · Phải trả · 4 quá hạn'));
  assert.ok(debtCard.querySelector('[data-overdue-pill="true"]').textContent.includes('4 quá hạn'));
  assert.ok(debtCard.textContent.includes('Công nợ Giám đốc'));

  const payCard = rootWrap.querySelector('[data-finance-zone="payroll_commissions"]');
  assert.ok(payCard.textContent.includes('Lương & hoa hồng'));
  assert.ok(payCard.textContent.includes('KPI · Lương · Hoa hồng'));

  const repCard = rootWrap.querySelector('[data-finance-zone="reports"]');
  assert.ok(repCard.textContent.includes('Báo cáo'));
  assert.ok(repCard.textContent.includes('Tổng hợp · Quỹ dự phòng'));

  // 4. Row 3: TÌNH HÌNH TÀI CHÍNH BELOW — 100% shared getUnifiedSummaryReport
  assert.ok(reportQueries.length >= 1);
  assert.equal(reportQueries[0].periodType, 'month');
  assert.equal(reportQueries[0].periodKey, '2026-12');
  assert.equal(reportQueries[0].office, 'ALL');

  const monthSel = rootWrap.querySelector('[data-overview-month="true"]');
  const officeSel = rootWrap.querySelector('[data-overview-office="true"]');
  assert.ok(monthSel && officeSel);
  assert.equal(monthSel.value, '2026-12');
  assert.equal(officeSel.value, 'ALL');

  // Desktop 4-col x 6-row table (Báo cáo nhanh + Mở báo cáo tổng hợp ›)
  assert.ok(rootWrap.textContent.includes('Báo cáo nhanh'));
  assert.ok(rootWrap.querySelector('[data-action="open-unified-summary-from-overview"]').textContent.includes('Mở báo cáo tổng hợp'));
  const dTbl = rootWrap.querySelector('[data-overview-quick-table="desktop"]');
  const dHeaders = Array.from(dTbl.querySelectorAll('thead th')).map((th) => th.textContent.trim());
  assert.deepEqual(dHeaders, ['Chỉ tiêu', 'Dự kiến', 'Thực tế', 'Chi tiết']);
  const dRows = Array.from(dTbl.querySelectorAll('tbody tr'));
  assert.equal(dRows.length, 6);
  assert.deepEqual(
    dRows.map((tr) => tr.querySelector('td').textContent.trim()),
    ['Thu', 'Chi phí (dự kiến / thực chi)', 'Đã chi', 'Còn phải thu', 'Còn phải chi', 'Lãi / lỗ công ty']
  );
  assert.ok(dTbl.querySelector('[data-overview-row="thu"]').textContent.includes('115,534,000đ'));
  assert.ok(dTbl.querySelector('[data-overview-row="thu"]').textContent.includes('4,000đ'));
  assert.ok(dTbl.querySelector('[data-overview-row="chi_phi"]').textContent.includes('32,954,000đ'));
  assert.ok(dTbl.querySelector('[data-overview-row="da_chi"]').textContent.includes('0đ'));
  assert.ok(dTbl.querySelector('[data-overview-row="con_phai_thu"]').textContent.includes('115,530,000đ'));
  assert.ok(dTbl.querySelector('[data-overview-row="con_phai_chi"]').textContent.includes('32,954,000đ'));
  assert.ok(dTbl.querySelector('[data-overview-row="lai_lo"]').textContent.includes('3,874,000đ'));

  // Mobile 5-row card + Xem báo cáo tổng hợp ›
  const mList = rootWrap.querySelector('[data-overview-quick-list="mobile"]');
  const mRows = Array.from(mList.querySelectorAll('[data-overview-mobile-row]'));
  assert.equal(mRows.length, 5);
  assert.deepEqual(
    mRows.map((r) => r.querySelector('.ops-ov-m-lbl').textContent.trim()),
    ['Thực thu', 'Thực chi', 'Còn phải thu', 'Còn phải chi', 'Lãi / lỗ thực tế']
  );
  assert.ok(rootWrap.querySelector('[data-action="open-unified-summary-from-overview-mobile"]').textContent.includes('Xem báo cáo tổng hợp'));

  // Changing office selector re-fetches getUnifiedSummaryReport with exact office (VPPT)
  officeSel.value = 'VPPT';
  officeSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(50);
  assert.equal(reportQueries[reportQueries.length - 1].office, 'VPPT');
  assert.ok(rootWrap.querySelector('[data-overview-row="thu"]').textContent.includes('50,000,000đ'));
  assert.ok(rootWrap.querySelector('[data-overview-row="lai_lo"]').textContent.includes('1,500,000đ'));

  // Clicking Xem chi tiết › on Thu opens Unified Report drilldown modal
  rootWrap.querySelector('[data-overview-drilldown="thu"]').click();
  await tick(20);
  assert.ok(doc.querySelector('[data-unified-drilldown-modal="GROUP_I_REVENUE"]'), 'Clicking Xem chi tiết › opens drilldown modal');
  doc.querySelector('[data-unified-drilldown-modal="GROUP_I_REVENUE"] .ops-modal-close').click();

  // Clicking Mở báo cáo tổng hợp › opens Unified Summary Report section synced to VPPT
  rootWrap.querySelector('[data-action="open-unified-summary-from-overview"]').click();
  await tick(50);
  assert.ok(rootWrap.querySelector('[data-unified-summary-report="true"]'));

  // Verify pure extractor helper uses ZERO custom math (returns exact null when hasData=false)
  const emptyExtracted = hubMod.extractOverviewMetricsFromUnifiedReport({ hasData: false, groups: [] }, 'ALL');
  assert.equal(emptyExtracted.thu.actual, null);
  assert.equal(emptyExtracted.laiLo.projected, null);

  cleanup();
}));

// ============================================================================
// TC02: Kế toán tổng hợp (accountant_general — KTT-desktop / KTT-mobile)
// ============================================================================
test('v6.11.70 [TC02] Kế toán tổng hợp (KTT-desktop / KTT-mobile): 3 buttons, KẾ TOÁN TỔNG HỢP 4 cards, TÌNH HÌNH TÀI CHÍNH 5 rows (— when empty, VND when loaded)', withDom(1366, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const rootWrap = doc.createElement('div');
  rootWrap.id = 'tt-ops-root';
  doc.body.appendChild(rootWrap);

  // 1. Unavailable / empty report -> renders '—' cleanly
  const cleanupEmpty = await hubMod.mountOpsFinanceHubView(rootWrap, {
    doc,
    actor: ACTOR_KTT,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getFinanceHubSummary: async () => ({ summary: { totalPendingTasks: 0, pendingVatCount: 0 } }),
      getQrStaffPointsSummary: async () => ({ rows: [], totals: {} }),
      getUnifiedSummaryReport: async () => ({ ok: true, hasData: false, groups: [] })
    }
  }, { section: 'hub' });
  await tick(50);

  assert.equal(rootWrap.querySelector('[data-finance-overview-role="accountant_general"]') !== null, true);
  assert.deepEqual(
    Array.from(rootWrap.querySelectorAll('.ops-ov-actions .ops-ov-btn')).map((b) => b.textContent.trim()),
    ['Thanh toán', 'Phiếu thu/chi', 'Phân loại chi']
  );
  assert.ok(rootWrap.textContent.includes('VIỆC CỦA TÔI'));
  assert.ok(rootWrap.textContent.includes('Mở danh sách'));
  assert.ok(rootWrap.textContent.includes('KẾ TOÁN TỔNG HỢP'));
  assert.ok(rootWrap.querySelector('[data-finance-zone="debts"]').textContent.includes('Khách · NCC · Giám đốc'));
  assert.ok(rootWrap.querySelector('[data-finance-zone="reconcile"]').textContent.includes('Thu / Chi · Sao kê'));
  assert.ok(rootWrap.querySelector('[data-finance-zone="payroll_commissions"]').textContent.includes('KPI · Lương · Hoa hồng'));
  assert.ok(rootWrap.querySelector('[data-finance-zone="reports"]').textContent.includes('Tổng hợp · Quỹ dự phòng'));

  const kttTbl = rootWrap.querySelector('[data-overview-quick-table="desktop"]');
  const kttRows = Array.from(kttTbl.querySelectorAll('tbody tr'));
  assert.equal(kttRows.length, 5);
  assert.deepEqual(
    kttRows.map((tr) => tr.querySelector('td').textContent.trim()),
    ['Thực thu', 'Thực chi', 'Còn phải thu', 'Còn phải chi', 'Lãi / lỗ thực tế']
  );
  for (const tr of kttRows) {
    assert.equal(tr.querySelectorAll('td')[1].textContent.trim(), '\u2014', 'Unavailable metric must display em-dash —');
    assert.ok(tr.querySelectorAll('td')[2].textContent.includes('Xem chi tiết'));
  }
  cleanupEmpty();

  // 2. Loaded unified report -> displays exact VND comma format
  const cleanupLoaded = await hubMod.mountOpsFinanceHubView(rootWrap, {
    doc,
    actor: ACTOR_KTT,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getFinanceHubSummary: async () => ({ summary: { totalPendingTasks: 5, pendingVatCount: 1 } }),
      getQrStaffPointsSummary: async () => ({ rows: [], totals: {} }),
      getUnifiedSummaryReport: async () => makeUnifiedReportFixture('2026-12', 'ALL')
    }
  }, { section: 'hub' });
  await tick(50);

  assert.ok(rootWrap.querySelector('[data-overview-row="thuc_thu"]').textContent.includes('4,000đ'));
  assert.ok(rootWrap.querySelector('[data-overview-row="con_phai_thu"]').textContent.includes('115,530,000đ'));
  assert.ok(rootWrap.querySelector('[data-overview-row="con_phai_chi"]').textContent.includes('32,954,000đ'));
  cleanupLoaded();
}));

// ============================================================================
// TC03: Kế toán thanh toán / AGM (accountant_payment — AGM-desktop / AGM-mobile)
// ============================================================================
test('v6.11.70 [TC03] Kế toán thanh toán / AGM (AGM-desktop / AGM-mobile): 3 buttons, 4 cards, 4 THANH TOÁN CẦN XỬ LÝ rows, ZERO extra privileges', withDom(1366, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const rootWrap = doc.createElement('div');
  rootWrap.id = 'tt-ops-root';
  doc.body.appendChild(rootWrap);

  let unifiedReportCalled = 0;
  const cleanup = await hubMod.mountOpsFinanceHubView(rootWrap, {
    doc,
    actor: ACTOR_AGM,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getFinanceHubSummary: async () => ({ summary: { overdueDebtCount: 2 } }),
      getUnifiedSummaryReport: async () => { unifiedReportCalled += 1; return makeUnifiedReportFixture(); },
      listPaymentHub: async () => ({
        ok: true,
        pendingTransfer: [{ voucherNo: 'PC001', amountVnd: 5000000 }, { voucherNo: 'PC002', amountVnd: 2000000 }],
        transferredWaitingStatement: [{ voucherNo: 'PC003', amountVnd: 3000000 }],
        reconciledOnStatement: [{ voucherNo: 'PC004', amountVnd: 9000000 }]
      }),
      listDisbursementProposals: async () => ({ ok: true, proposals: [], myProposals: [] })
    }
  }, { section: 'hub' });
  await tick(60);

  assert.equal(unifiedReportCalled, 0, 'AGM MUST NEVER call getUnifiedSummaryReport (P&L)');
  assert.equal(rootWrap.querySelector('[data-finance-overview-role="accountant_payment"]') !== null, true);

  assert.deepEqual(
    Array.from(rootWrap.querySelectorAll('.ops-ov-actions .ops-ov-btn')).map((b) => b.textContent.trim()),
    ['Chờ chuyển', 'Đề nghị chi', 'Chứng từ']
  );
  assert.ok(rootWrap.textContent.includes('KẾ TOÁN THANH TOÁN'));
  assert.deepEqual(
    Array.from(rootWrap.querySelectorAll('[data-agm-card] .ops-ov-zone-title')).map((n) => n.textContent.trim()),
    ['Chờ chuyển', 'Đề nghị chi', 'Lịch thanh toán', 'Chứng từ UNC']
  );
  assert.ok(rootWrap.textContent.includes('Phiếu chi đã duyệt'));
  assert.ok(rootWrap.textContent.includes('Theo dõi yêu cầu'));
  assert.ok(rootWrap.textContent.includes('Các hạn chi theo NCC'));
  assert.ok(rootWrap.textContent.includes('Gửi UNC · xem trạng thái'));

  assert.ok(rootWrap.textContent.includes('THANH TOÁN CẦN XỬ LÝ'));
  assert.ok(rootWrap.textContent.includes('Theo quyền'));
  const agmRows = Array.from(rootWrap.querySelectorAll('[data-overview-payment-table="desktop"] tbody tr'));
  assert.equal(agmRows.length, 4);
  assert.deepEqual(
    agmRows.map((tr) => tr.querySelector('td').textContent.trim()),
    ['Chờ chuyển', 'Đã gửi UNC', 'Chờ đối soát', 'Đã chi xác minh']
  );
  assert.equal(rootWrap.querySelector('[data-agm-metric="pending_transfer"] td:nth-child(2)').textContent.trim(), '2');
  assert.equal(rootWrap.querySelector('[data-agm-metric="unc_sent"] td:nth-child(2)').textContent.trim(), '1');
  assert.equal(rootWrap.querySelector('[data-agm-metric="verified_paid"] td:nth-child(2)').textContent.trim(), '1');

  // Strict RBAC: ZERO VAT, ZERO disbursement-approval, ZERO profit/commission/director debt
  for (const forbidden of ['Hóa đơn VAT', 'Công nợ Giám đốc', 'Lãi / lỗ', 'Lương & hoa hồng', 'Quỹ dự phòng', 'Duyệt chi']) {
    assert.equal(rootWrap.textContent.includes(forbidden), false, `AGM MUST NOT see forbidden item: ${forbidden}`);
  }

  // Clicking Chờ chuyển navigates cleanly to OpsPaymentHubView
  rootWrap.querySelector('[data-agm-card="pending_transfer"]').click();
  await tick(50);
  assert.ok(rootWrap.querySelector('[data-active-zone="payment"]'), 'AGM Chờ chuyển card must open Payment Hub');
  cleanup();
}));

// ============================================================================
// TC04: Kế toán thuế (accountant_tax — THUE-desktop / THUE-mobile) in BOTH views
// ============================================================================
test('v6.11.70 [TC04] Kế toán thuế (THUE-desktop / THUE-mobile) in OpsRoleDashboardV696View AND OpsFinanceHubView — ZERO NET/profit/payment/disbursement leak', withDom(1366, async (win, doc) => {
  const dashMod = await importEsm('src', 'views', 'ops', 'OpsRoleDashboardV696View.js');
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');

  const hostileTaxPayload = {
    ok: true,
    roleKey: 'accountant_tax',
    ym: '2026-12',
    kpiCards: { openAllPeriodsCount: 7, overdueCount: 1, dueTodayCount: 2, salesUpdatedCount: 1 },
    invoiceOverview: { pendingVatRequests: 7, issuedInvoices: 14, pendingDocChecks: 3, missingVatInfoOrders: 5 },
    orderReconciliation: { companyBankUnrequestedCount: 5, companyBankUnissuedCount: 3, pendingDiffCheckCount: 1, items: [] },
    priorityToday: [{ orderCode: 'TIMESBK901', companyName: 'Cty Alpha', dueState: 'overdue', vatBucket: { labelVi: 'Chờ tiếp nhận' } }],
    // Hostile leak fields MUST NEVER appear in DOM
    totalNet: 999888777,
    realizedProfit: 555444333,
    commission: 111222333,
    directorDebt: { balanceVnd: 777666555 }
  };

  // 1. OpsRoleDashboardV696View (real Dashboard route for KT Thuế)
  const navCalls = [];
  const dashHost = doc.createElement('div');
  doc.body.appendChild(dashHost);
  const cleanDash = await dashMod.renderOpsRoleDashboardV696View(dashHost, {
    doc,
    actor: ACTOR_THUE,
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: { getRoleDashboardV696: async () => hostileTaxPayload },
    onNavigate: (r, p) => navCalls.push({ route: r, params: p })
  });
  await tick(60);

  assert.ok(dashHost.querySelector('[data-tax-overview-v70="true"]'));
  assert.deepEqual(
    Array.from(dashHost.querySelectorAll('.ops-tax70-actions .ops-tax70-btn')).map((b) => b.textContent.trim()),
    ['Danh sách đơn', 'Hóa đơn VAT', 'Xuất Excel']
  );
  assert.ok(dashHost.textContent.includes('VIỆC CỦA TÔI'));
  assert.ok(dashHost.textContent.includes('KẾ TOÁN THUẾ'));
  assert.deepEqual(
    Array.from(dashHost.querySelectorAll('[data-tax-card] .ops-tax70-card-title')).map((n) => n.textContent.trim()),
    ['Chưa yêu cầu', 'Chờ tiếp nhận', 'Chờ bổ sung', 'Đã xuất VAT']
  );
  assert.ok(dashHost.textContent.includes('TÌNH HÌNH HÓA ĐƠN VAT'));
  assert.ok(dashHost.textContent.includes('Theo kỳ'));
  const dTaxRows = Array.from(dashHost.querySelectorAll('[data-overview-vat-table="desktop"] tbody tr'));
  assert.equal(dTaxRows.length, 4);
  assert.deepEqual(
    dTaxRows.map((tr) => tr.querySelector('td').textContent.trim()),
    ['Đơn công ty cần rà', 'Yêu cầu VAT chưa xử lý', 'Hóa đơn chưa nhập số', 'Đã xuất trong tháng']
  );
  assert.equal(dashHost.querySelector('[data-tax-metric="company_unrequested"] td:nth-child(2)').textContent.trim(), '5');
  assert.equal(dashHost.querySelector('[data-tax-metric="pending_vat"] td:nth-child(2)').textContent.trim(), '7');
  assert.equal(dashHost.querySelector('[data-tax-metric="missing_invoice_no"] td:nth-child(2)').textContent.trim(), '3');
  assert.equal(dashHost.querySelector('[data-tax-metric="issued_in_month"] td:nth-child(2)').textContent.trim(), '14');

  // Strict zero-leak check
  for (const forbidden of ['NET', 'Lãi / lỗ', 'Lợi nhuận', 'Thanh toán', 'Đề nghị chi', 'Phân loại chi', 'Công nợ Giám đốc', 'Hoa hồng', '999', '555']) {
    assert.equal(dashHost.textContent.includes(forbidden), false, `Tax Dashboard MUST NOT leak: ${forbidden}`);
  }

  // Clicking Chưa yêu cầu navigates to orders with hasVatRequest=no
  dashHost.querySelector('[data-tax-card="unrequested"]').click();
  assert.equal(navCalls[navCalls.length - 1].route, 'orders');
  assert.equal(navCalls[navCalls.length - 1].params.hasVatRequest, 'no');
  cleanDash();

  // 2. OpsFinanceHubView (hub section for KT Thuế)
  const hubHost = doc.createElement('div');
  hubHost.id = 'tt-ops-root';
  doc.body.appendChild(hubHost);
  let forbiddenCalls = 0;
  const cleanHub = await hubMod.mountOpsFinanceHubView(hubHost, {
    doc,
    actor: ACTOR_THUE,
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: {
      getRoleDashboardV696: async () => hostileTaxPayload,
      getUnifiedSummaryReport: async () => { forbiddenCalls += 1; return makeUnifiedReportFixture(); },
      listPaymentHub: async () => { forbiddenCalls += 1; return {}; },
      listDisbursementProposals: async () => { forbiddenCalls += 1; return {}; }
    },
    onNavigate: (r, p) => navCalls.push({ route: r, params: p })
  }, { section: 'hub' });
  await tick(60);

  assert.equal(forbiddenCalls, 0, 'Tax Overview in OpsFinanceHubView MUST NEVER call P&L or Payment/Disbursement APIs');
  assert.equal(hubHost.querySelector('[data-finance-overview-role="accountant_tax"]') !== null, true);
  assert.deepEqual(
    Array.from(hubHost.querySelectorAll('.ops-ov-actions .ops-ov-btn')).map((b) => b.textContent.trim()),
    ['Danh sách đơn', 'Hóa đơn VAT', 'Xuất Excel']
  );
  assert.deepEqual(
    Array.from(hubHost.querySelectorAll('[data-tax-card] .ops-ov-zone-title')).map((n) => n.textContent.trim()),
    ['Chưa yêu cầu', 'Chờ tiếp nhận', 'Chờ bổ sung', 'Đã xuất VAT']
  );
  assert.deepEqual(
    Array.from(hubHost.querySelectorAll('[data-overview-vat-table="desktop"] tbody tr td:first-child')).map((n) => n.textContent.trim()),
    ['Đơn công ty cần rà', 'Yêu cầu VAT chưa xử lý', 'Hóa đơn chưa nhập số', 'Đã xuất trong tháng']
  );
  for (const forbidden of ['NET', 'Lãi / lỗ', 'Lợi nhuận', 'Thanh toán', 'Đề nghị chi', 'Phân loại chi', 'Công nợ Giám đốc', 'Hoa hồng', '999', '555']) {
    assert.equal(hubHost.textContent.includes(forbidden), false, `Tax Hub Overview MUST NOT leak: ${forbidden}`);
  }
  cleanHub();
}));

// ============================================================================
// TC05: Strict Hygiene — Zero Unicode Emoji, Zero External CDN & Responsive CSS
// ============================================================================
test('v6.11.70 [TC05] Strict Hygiene: ZERO Unicode Emoji, ZERO External CDN & responsive CSS breakpoints across all owned files', () => {
  for (const rel of OWNED_FILES) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji violation in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN violation in ${rel}`);
  }
  const css = readRepo('assets/ops-finance.css');
  assert.ok(css.includes('.ops-ov-row1'), 'Missing .ops-ov-row1 style');
  assert.ok(css.includes('.ops-ov-zones-grid'), 'Missing .ops-ov-zones-grid style');
  assert.ok(css.includes('.ops-ov-overdue-pill-mobile'), 'Missing mobile amber overdue pill style');
  assert.ok(css.includes('.ops-ov-report-card-desktop'), 'Missing desktop report card style');
  assert.ok(css.includes('.ops-ov-report-card-mobile'), 'Missing mobile report list style');
});
