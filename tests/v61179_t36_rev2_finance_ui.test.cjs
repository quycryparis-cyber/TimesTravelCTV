'use strict';

/**
 * Times Travel CTV v6.11.79 (Thẻ 36 Rev2 — Worker rev2-w2-finance-ui)
 * Comprehensive Verification Suite for all 8 Founder Rev2 Finance UI Mockups:
 *   TC01: Tổng quan Tài chính (Desktop 1-row menu + compact "{N} việc cần xử lý ›" pill + Làm mới,
 *         NO dark black bar, NO 3 duplicate desktop quick buttons; Mobile 4 quick buttons + compact pill
 *         on PHÂN HỆ TÀI CHÍNH row + 5 rows; ZERO LIVE env pills in Live mode, PILOT kept in Pilot mode).
 *   TC02: Công nợ (NO duplicate H1, Desktop single-row combined bar [Công nợ Khách & NCC | Công nợ Giám đốc]
 *         + divider + [Phải thu khách | Phải trả NCC], hides side tabs on Giám đốc; comma VND KPIs;
 *         ZERO repeated "Chế độ Chỉ xem" banners across Finance views while RBAC locks & 24h warnings stay intact).
 *   TC03: Lương & hoa hồng (NO duplicate outer sub-tabs, NO duplicate "KPI & Hoa hồng" H1;
 *         EXACTLY 3 horizontal tabs [KPI | Lương & Bảo hiểm | Hoa hồng]; KPI default;
 *         Lương & Bảo hiểm tab #2 without Phân bổ chi phí; Thiết lập strictly INSIDE Hoa hồng for Founder only
 *         with all 4 sub-pills functional; unified 5-metric Desktop KPI card & 3-metric Mobile card).
 *   TC04: Phân loại chi -> Phân bổ chi phí (2 subtabs [Danh sách chi | Phân bổ chi phí];
 *         NO duplicate header in Danh sách chi; ZERO fake 74,400,000đ live data;
 *         real ops_vouchers_cash multi-period calculation, 4 summary metrics, exact 8 desktop columns + TỔNG,
 *         mobile cards, detail modal with schedule + tx link + lock state + reconciliation mismatch warning,
 *         and RBAC-gated "+ Tạo phân bổ").
 *   TC05: Hygiene — ZERO Unicode Emoji & ZERO external CDN across all touched files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

const OWNED_FILES = [
  'src/views/ops/OpsFinanceHubView.js',
  'src/views/ops/OpsCommissionView.js',
  'src/views/ops/OpsReconcileView.js',
  'src/views/ops/OpsInvoiceView.js',
  'src/views/ops/OpsTaxQueueView.js',
  'src/views/ops/OpsFinanceDrawer.js',
  'src/views/ops/OpsOutsideVoucherModal.js',
  'assets/ops-finance.css',
  'assets/ops-tax-vat.css',
  'tests/v61179_t36_rev2_finance_ui.test.cjs'
];

const ACTOR_FOUNDER = {
  email: 'book.timestravel@gmail.com',
  staffId: 'NV001',
  staffRole: 'super_admin',
  isSuperAdmin: true,
  isFounder: true,
  isFounderViewer: true,
  canSeeActualPaid: true,
  canMutateFinanceVouchers: false,
  canClassifyCashflow: true
};

const ACTOR_KTTH = {
  email: 'dieuhanh.timestravel@gmail.com',
  staffId: 'NV005',
  staffRole: 'accountant_general',
  accountingSubrole: 'accountant_general',
  isGeneralAccountant: true,
  isAccountant: true,
  isStrictAccountant: true,
  canSeeActualPaid: true,
  canMutateFinanceVouchers: true,
  canCreateOutsideVoucher: true,
  canClassifyCashflow: true,
  permissions: { col_BZ: true, col_AO: true }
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

function makeUnifiedSummaryFixture() {
  return {
    ok: true,
    hasData: true,
    periodType: 'month',
    periodKey: '2026-12',
    periodLabel: 'Tháng 12/2026',
    office: 'ALL',
    mode: 'compare',
    groups: [
      { id: 'GROUP_I_REVENUE', roman: 'I', label: 'I. Thu', unit: 'VND', projected: { TOTAL: 115534000 }, actual: { TOTAL: 4000 }, subRows: [] },
      {
        id: 'GROUP_II_COSTS',
        roman: 'II',
        label: 'II. Chi phí',
        unit: 'VND',
        projected: { TOTAL: 32954000 },
        actual: { TOTAL: 0 },
        subRows: [
          { key: 'paid', label: 'Đã chi', projected: { TOTAL: 0 }, actual: { TOTAL: 0 } },
          { key: 'remaining_payable', label: 'Còn phải chi', projected: { TOTAL: 32954000 }, actual: { TOTAL: 32954000 } }
        ]
      },
      { id: 'GROUP_IV_REMAINING_RECEIVABLE', roman: 'IV', label: 'IV. Còn phải thu', unit: 'VND', projected: { TOTAL: 115530000 }, actual: { TOTAL: 115530000 }, subRows: [] },
      { id: 'GROUP_VII_COMPANY_NET_PL', roman: 'VII', label: 'VII. Lỗ / Lãi công ty', unit: 'VND', projected: { TOTAL: 3880000 }, actual: { TOTAL: 0 }, subRows: [] }
    ],
    drilldownByGroup: {}
  };
}

// ============================================================================
// TC01: Tổng quan Tài chính (1-row nav, compact tasks pill, 0 black bar, 0 LIVE pills)
// ============================================================================
test('v6.11.79 [TC01] Tổng quan Tài chính: 1-row nav, compact "{N} việc cần xử lý ›" pill (0 black bar), 0 LIVE pills in Live mode & PILOT preserved in Pilot mode', withDom(1366, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const client = {
    getFinanceHubSummary: async () => ({
      ok: true,
      summary: {
        counts: {
          recheckOrdersCount: 5,
          pendingReceiptsCount: 10,
          unallocatedTxCount: 6,
          reviewQueueCount: 5,
          pendingVatCount: 2,
          overdueDebtCount: 4
        }
      }
    }),
    getUnifiedSummaryReport: async () => makeUnifiedSummaryFixture()
  };

  // 1. Live mode: ZERO LIVE env pills
  const cleanupLive = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client
  }, { section: 'hub' });
  await tick(60);

  // Exact 1-row top nav pills
  const navLabels = Array.from(host.querySelectorAll('.ops-fin-unified-pills .ops-fin-unified-pill')).map((b) => b.textContent.trim());
  assert.deepEqual(navLabels, [
    'Tổng quan',
    'Thanh toán',
    'Đề nghị chi',
    'Phân loại chi',
    'Đối soát',
    'Công nợ',
    'Lương & hoa hồng',
    'Báo cáo'
  ]);

  // NO black VIỆC CỦA TÔI bar! Compact "{N} việc cần xử lý ›" pill present & dynamic (5+10+6+5+2 = 28)
  assert.equal(host.querySelector('.ops-ov-tasks-pill'), null, 'Bulky dark black bar MUST be removed');
  const deskTaskPill = host.querySelector('.ops-ov-tasks-pill-desktop');
  const mobTaskPill = host.querySelector('.ops-ov-tasks-pill-mobile');
  assert.ok(deskTaskPill && mobTaskPill);
  assert.equal(deskTaskPill.textContent.trim(), '28 việc cần xử lý \u203a');
  assert.equal(mobTaskPill.textContent.trim(), '28 việc cần xử lý \u203a');
  assert.ok(host.querySelector('[data-overview-subsystems-head="true"]').contains(mobTaskPill), 'Mobile compact pill must sit on PHÂN HỆ TÀI CHÍNH heading row');

  // Clicking compact pill toggles expandable tasks drawer
  deskTaskPill.click();
  await tick(20);
  const drawerEl = host.querySelector('[data-finance-tasks-drawer="true"]');
  assert.ok(drawerEl, 'Clicking compact tasks pill must expand task list');
  const taskRows = Array.from(drawerEl.querySelectorAll('.ops-fin-m1-task-row'));
  assert.equal(taskRows.length, 6, 'Tasks drawer must render all 6 task rows');
  const recheckRow = drawerEl.querySelector('[data-hub-task="recheck"]');
  const commissionRow = drawerEl.querySelector('[data-hub-task="commission"]');
  assert.equal(recheckRow.classList.contains('is-has-pending'), true, 'Pending row (count > 0) must carry .is-has-pending');
  assert.equal(recheckRow.querySelector('.ops-fin-m1-task-badge').classList.contains('is-active'), true);
  assert.equal(commissionRow.classList.contains('is-has-pending'), false, 'Zero-count row must NOT carry .is-has-pending');
  assert.equal(commissionRow.querySelector('.ops-fin-m1-task-badge').textContent.trim(), '0');
  for (const r of taskRows) {
    assert.ok(r.querySelector('.ops-fin-m1-task-chev'), 'Every task row must render a chevron SVG with .ops-fin-m1-task-chev');
  }
  const finCss = readRepo('assets/ops-finance.css');
  assert.ok(finCss.includes('#tt-ops-root .ops-ov-tasks-drawer .ops-fin-m1-task-row'), 'CSS must override light-surface task row');
  assert.ok(finCss.includes('#tt-ops-root.tt-tet-2027 .ops-ov-tasks-drawer .ops-fin-m1-task-row'), 'CSS must protect task row under Tet theme');
  assert.ok(finCss.includes('color: #1E293B;') && finCss.includes('background: #F8FAFC;'), 'Normal task row must have dark text on soft light background');
  assert.ok(finCss.includes('background: #FFF7ED;') && finCss.includes('color: #7C2D12;'), 'Pending task row must use warm high-contrast highlight');
  assert.ok(finCss.includes('background: #E2E8F0;') && finCss.includes('color: #334155;'), 'Zero badge must have dark readable text');
  assert.ok(finCss.includes('background: #C2410C;') && finCss.includes('color: #FFFFFF;'), 'Active badge must have bold contrast');
  assert.ok(host.querySelector('.ops-ov-tasks-pill-grp-desktop .ops-ov-help-btn-desktop'), 'Desktop ? guide button must sit beside tasks pill');
  assert.ok(host.querySelector('.ops-ov-tasks-pill-grp-mobile .ops-ov-help-btn-mobile'), 'Mobile ? guide button must sit beside tasks pill');

  // Desktop quick actions separated into mobile-only container (.ops-ov-mobile-quick-row hidden on >=1024px in CSS)
  assert.ok(host.querySelector('[data-overview-mobile-quick-actions="true"]'));
  assert.ok(finCss.includes('.ops-ov-mobile-quick-row'), 'CSS must hide duplicate mobile quick actions on desktop');

  // ZERO LIVE env pills in Live mode!
  assert.equal(host.querySelector('.ops-fin-mobile-env-pill'), null, 'Mobile LIVE pill MUST NOT render in Live mode');
  assert.equal(host.querySelector('.ops-ov-env-pill'), null, 'Desktop LIVE pill MUST NOT render in Live mode');

  // 6-row Desktop Báo cáo nhanh table + 5-row Mobile list with comma-formatted VND
  const deskRows = host.querySelectorAll('[data-overview-quick-table="desktop"] tbody tr');
  assert.equal(deskRows.length, 6);
  assert.ok(host.textContent.includes('115,534,000đ'));
  assert.ok(host.textContent.includes('32,954,000đ'));
  assert.equal(host.querySelectorAll('[data-overview-quick-list="mobile"] [data-overview-mobile-row]').length, 5);
  assert.ok(host.querySelector('[data-overdue-pill="true"]').textContent.includes('4 quá hạn'));

  cleanupLive();

  // 2. Pilot mode: PILOT pills MUST remain visible
  const cleanupPilot = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client
  }, { section: 'hub' });
  await tick(60);

  const pilotDesk = host.querySelector('.ops-ov-env-pill.is-pilot');
  const pilotMob = host.querySelector('.ops-fin-mobile-env-pill.is-pilot');
  assert.ok(pilotDesk && pilotDesk.textContent.trim() === 'PILOT');
  assert.ok(pilotMob && pilotMob.textContent.trim() === 'PILOT');
  cleanupPilot();
}));

// ============================================================================
// TC02: Công nợ single-row desktop bar & ZERO "Chế độ Chỉ xem" banners across Finance views
// ============================================================================
test('v6.11.79 [TC02] Công nợ single-row desktop bar, 0 duplicate H1, comma VND & ZERO "Chế độ Chỉ xem" banners across Finance views (keeping RBAC & warnings intact)', withDom(1366, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const invMod = await importEsm('src', 'views', 'ops', 'OpsInvoiceView.js');
  const taxMod = await importEsm('src', 'views', 'ops', 'OpsTaxQueueView.js');
  const drawerMod = await importEsm('src', 'views', 'ops', 'OpsFinanceDrawer.js');

  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const tomorrowIso = new Date(Date.now() + 8 * 3_600_000).toISOString();
  const ordersFixture = [
    {
      orderCode: 'TIMESBK4826',
      guestRepName: 'Khách A',
      primaryServiceName: 'KOI RESORT & RESIDENCE DA NANG',
      totalReceivable: 15000000,
      actualReceived: 15000000,
      totalPayable: 32948000,
      actualPaid: 0,
      status: 'confirmed',
      paymentDeadline: tomorrowIso
    }
  ];

  const cleanupDebts = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      listOrders: async () => ({ ok: true, orders: ordersFixture }),
      listVouchers: async () => ({ ok: true, vouchers: [] }),
      listBankTransactions: async () => ({ ok: true, transactions: [] }),
      listDirectorDebt: async () => ({ ok: true, openingBalanceStatus: 'PENDING_VERIFICATION', openingVerified: false, parties: [], agreements: [] })
    }
  }, { section: 'debts', subTab: 'customer_supplier_debt', debtTab: 'PAYABLE' });
  await tick(80);

  // 1. NO duplicate "Công nợ" H1
  const h1s = Array.from(host.querySelectorAll('h1')).map((x) => x.textContent.trim());
  assert.equal(h1s.includes('Công nợ'), false, 'Duplicate H1 "Công nợ" MUST be removed');

  // 2. Single combined bar contains BOTH primary subtabs AND Phải thu/Phải trả tabs
  const combinedBar = host.querySelector('[data-debts-combined-bar="true"]');
  assert.ok(combinedBar);
  assert.ok(combinedBar.querySelector('[data-zone-subtab="customer_supplier_debt"]'));
  assert.ok(combinedBar.querySelector('[data-zone-subtab="director_debt"]'));
  assert.ok(combinedBar.querySelector('.ops-debts-vdiv'));
  assert.ok(combinedBar.querySelector('[data-debt-tab="RECEIVABLE"]'));
  assert.ok(combinedBar.querySelector('[data-debt-tab="PAYABLE"]'));

  // 3. ZERO "Chế độ Chỉ xem" banner, comma-formatted VND KPI
  assert.equal(host.querySelector('.ops-fin-readonly-strip'), null, 'Công nợ MUST NOT render Chế độ Chỉ xem banner');
  assert.equal(host.textContent.includes('Chế độ Chỉ xem'), false);
  assert.ok(host.textContent.includes('32,948,000đ'), 'Công nợ KPI must format VND with commas');

  // 4. Switching to Công nợ Giám đốc hides [Phải thu khách | Phải trả NCC] AND preserves CEO Debt opening lock!
  combinedBar.querySelector('[data-zone-subtab="director_debt"]').click();
  await tick(80);
  assert.equal(host.querySelector('[data-debt-tab="RECEIVABLE"]'), null, 'Must hide Phải thu khách on Công nợ Giám đốc');
  assert.equal(host.querySelector('[data-debt-tab="PAYABLE"]'), null, 'Must hide Phải trả NCC on Công nợ Giám đốc');
  assert.ok(host.querySelector('[data-ceo-debt-opening-lock-banner="true"]'), 'CEO Debt 01/01/2027 opening lock banner MUST stay intact');

  cleanupDebts();

  // 5. Verify InvoiceView, TaxQueueView & FinanceDrawer also have 0 "Chế độ Chỉ xem" banners for Founder viewer
  const invHost = doc.createElement('div');
  doc.body.appendChild(invHost);
  const cleanInv = await invMod.renderOpsInvoiceView(invHost, {
    doc,
    actor: ACTOR_FOUNDER,
    client: { listInvoices: async () => ({ ok: true, items: [] }), listOrders: async () => ({ ok: true, orders: [] }) }
  }, {});
  await tick(40);
  assert.equal(invHost.textContent.includes('Chế độ Chỉ xem'), false, 'OpsInvoiceView must not render Chế độ Chỉ xem');
  cleanInv();

  const taxHost = doc.createElement('div');
  doc.body.appendChild(taxHost);
  const cleanTax = await taxMod.renderOpsTaxQueueView(taxHost, {
    doc,
    actor: ACTOR_FOUNDER,
    client: { listVatQueue: async () => ({ ok: true, items: [] }) }
  }, {});
  await tick(40);
  assert.equal(taxHost.textContent.includes('Chế độ chỉ xem'), false, 'OpsTaxQueueView must not render Chế độ chỉ xem');
  cleanTax();

  const drawerHost = doc.createElement('div');
  doc.body.appendChild(drawerHost);
  const cleanDrawer = drawerMod.openOpsFinanceDrawer(
    { orderCode: 'TIMESBK1', totalReceivable: 1000000, actualReceived: 0, totalPayable: 500000, actualPaid: 0, isLocked: true },
    {
      doc,
      actor: ACTOR_FOUNDER,
      client: { listVouchers: async () => ({ ok: true, vouchers: [] }) }
    },
    drawerHost
  );
  await tick(40);
  assert.equal(drawerHost.textContent.includes('Chế độ Chỉ xem'), false, 'OpsFinanceDrawer must not render Chế độ Chỉ xem');
  assert.ok(drawerHost.textContent.includes('Đơn đã khóa bởi Kế toán'), 'Genuine order lock warning MUST stay intact');
  if (typeof cleanDrawer === 'function') cleanDrawer();
}));

// ============================================================================
// TC03: Lương & hoa hồng — EXACT 3 horizontal tabs, Thiết lập inside Hoa hồng
// ============================================================================
test('v6.11.79 [TC03] Lương & hoa hồng: EXACT 3 tabs [KPI | Lương & Bảo hiểm | Hoa hồng], 0 outer subtabs, 0 duplicate H1, Thiết lập strictly inside Hoa hồng', withDom(1366, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const mockKpiRows = [
    { staffId: 'NV016', staffName: 'Kiều Phương Thảo', branchCode: 'VPPT', branchLabel: 'VPPT', kpiTargetVnd: 40000000, eligibleProfitVnd: 0, expectedProfitVnd: 280000, actualProfitVnd: 0, missingNetCount: 1 },
    { staffId: 'NV017', staffName: 'Phùng Đức Toàn', branchCode: 'VPPT', branchLabel: 'VPPT', kpiTargetVnd: 35000000, eligibleProfitVnd: 0, expectedProfitVnd: 0, actualProfitVnd: 0, missingNetCount: 0 }
  ];

  const client = {
    _request: async (url, opts) => {
      if (url === '/api/ops-reports' && (opts.body.action === 'kpi' || opts.body.action === 'list_kpi_targets')) {
        return { ok: true, ym: '2026-12', salesKpiRows: mockKpiRows, managerKpiRows: [] };
      }
      return { ok: true };
    },
    getMonthlyCommissionBoard: async () => ({ ok: true, ym: '2026-12', rows: [], summary: {} }),
    getCommissionPolicies: async () => ({ ok: true, policies: [] })
  };

  // 1. Founder view via Finance Hub
  const cleanupFounder = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: { commission2027LiveEnabled: false } } },
    client
  }, { section: 'payroll_commissions', ym: '2026-12' });
  await tick(80);

  // NO duplicate outer sub-tab bar & NO duplicate "KPI & Hoa hồng" H1
  assert.equal(host.querySelector('[data-zone-subtabs="payroll_commissions"]'), null, 'Outer duplicate sub-tab bar MUST be removed');
  assert.equal(host.querySelector('h1.ops-comm-hero-title'), null, 'Duplicate "KPI & Hoa hồng" H1 MUST be removed');

  // EXACTLY 3 horizontal tabs in order, KPI active by default
  const mainTabs = Array.from(host.querySelectorAll('[data-comm-main-tab]'));
  assert.deepEqual(mainTabs.map((b) => b.textContent.trim()), ['KPI', 'Lương & Bảo hiểm', 'Hoa hồng']);
  assert.equal(mainTabs[0].classList.contains('is-active'), true, 'KPI must be default active tab');
  assert.equal(host.querySelector('[data-comm-main-tab="setup"]'), null, 'Thiết lập MUST NOT be a 4th top-level tab');

  // Unified 5-metric desktop KPI card + compact mobile KPI summary card
  const deskKpiCard = host.querySelector('[data-kpi-summary-desktop="true"]');
  assert.ok(deskKpiCard);
  assert.equal(deskKpiCard.querySelectorAll('[data-kpi-summary-card]').length, 5);
  assert.ok(deskKpiCard.textContent.includes('75,000,000đ'));
  const mobKpiCard = host.querySelector('[data-kpi-summary-mobile="true"]');
  assert.ok(mobKpiCard && mobKpiCard.textContent.includes('2 NV'));

  // Tab #2: Lương & Bảo hiểm (WITHOUT Phân bổ chi phí!)
  mainTabs[1].click();
  await tick(30);
  const payrollPanel = host.querySelector('[data-payroll-insurance-panel="true"]');
  assert.ok(payrollPanel, 'Tab #2 must render Bảng lương & Bảo hiểm nhân sự');
  assert.equal(host.querySelector('[data-multi-period-cost-panel="true"]'), null, 'Phân bổ chi phí MUST NOT live in Lương & Bảo hiểm');

  // Tab #3: Hoa hồng -> Founder sees Thiết lập strictly INSIDE Hoa hồng with all 4 setup sub-pills functional!
  host.querySelector('[data-comm-main-tab="commission"]').click();
  await tick(30);
  const setupToggle = host.querySelector('[data-comm-subview="setup"]');
  assert.ok(setupToggle, 'Founder must see Thiết lập toggle inside Hoa hồng tab');
  setupToggle.click();
  await tick(50);
  const setupPills = Array.from(host.querySelectorAll('[data-setup-subpill]')).map((b) => b.textContent.trim());
  assert.deepEqual(setupPills, ['Chỉ tiêu KPI', 'Quy chế hoa hồng', 'Mentor – Mentee', 'Giữ lại 5% & LN cty']);

  cleanupFounder();

  // 2. KTTH (non-Founder): still sees exact 3 tabs, and ZERO Thiết lập sub-toggle inside Hoa hồng!
  const cleanupKtth = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_KTTH,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client
  }, { section: 'payroll_commissions', ym: '2026-12' });
  await tick(80);
  const ktthTabs = Array.from(host.querySelectorAll('[data-comm-main-tab]')).map((b) => b.textContent.trim());
  assert.deepEqual(ktthTabs, ['KPI', 'Lương & Bảo hiểm', 'Hoa hồng']);
  host.querySelector('[data-comm-main-tab="commission"]').click();
  await tick(30);
  assert.equal(host.querySelector('[data-comm-subview="setup"]'), null, 'Non-Founder MUST NOT see Thiết lập inside Hoa hồng');

  cleanupKtth();
}));

// ============================================================================
// TC04: Phân loại chi -> Phân bổ chi phí (2 subtabs, 4 metrics, 8 cols, 0 fake 74.4M)
// ============================================================================
test('v6.11.79 [TC04] Phân loại chi -> Phân bổ chi phí: 2 subtabs, 0 fake 74.4M live data, 4 metrics, 8 exact columns + TỔNG, detail drawer reconciliation warning & RBAC', withDom(1366, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  // 1. Empty live database -> ZERO fake 74,400,000đ data!
  const cleanupEmpty = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      listCashflowClassify: async () => ({ ok: true, items: [], categories: [] }),
      listVouchers: async () => ({ ok: true, vouchers: [] })
    }
  }, { section: 'cashflow_classify', subTab: 'unclassified' });
  await tick(60);

  // Subtabs: [Danh sách chi | Phân bổ chi phí] & NO duplicate 'Phân loại chi' H1 inside Danh sách chi
  const cfSubTabs = Array.from(host.querySelectorAll('[data-zone-subtabs="cashflow_classify"] [data-zone-subtab]')).map((b) => b.textContent.trim());
  assert.deepEqual(cfSubTabs, ['Danh sách chi', 'Phân bổ chi phí']);
  assert.equal(host.querySelector('h1.ops-m07-page-title'), null, 'Duplicate H1 "Phân loại chi" MUST be removed');

  // Switch to Phân bổ chi phí on empty live DB
  host.querySelector('[data-zone-subtab="cost_allocation"]').click();
  await tick(60);
  assert.equal(host.textContent.includes('74,400,000'), false, 'MUST NEVER show fake 74,400,000đ live data');
  assert.equal(host.textContent.includes('PC-VD01'), false, 'MUST NEVER show fake PC-VD01 live data');
  assert.equal(host.querySelector('[data-action="create-cost-allocation"]'), null, 'Founder read-only MUST NOT see + Tạo phân bổ');
  cleanupEmpty();

  // 2. Real ops_vouchers_cash multi-period records for KTTH (canMutate = true)
  const realVouchers = [
    {
      id: 'v_alloc_1',
      voucherNo: 'PC0101',
      voucherType: 'PC',
      reason: 'Internet văn phòng',
      branchOffice: 'VPHN',
      voucherDate: '2027-01-02',
      statementDate: '2027-01-02',
      bankTxId: 'TX_BANK_001',
      amount: 12000000,
      verifiedPaidVnd: 12000000,
      allocationPeriods: 12,
      allocationStartMonth: '2027-01',
      status: 'active'
    },
    {
      id: 'v_alloc_2',
      voucherNo: 'PC0102',
      voucherType: 'PC',
      reason: 'Thuê văn phòng',
      branchOffice: 'VPDN',
      voucherDate: '2027-01-05',
      statementDate: '',
      amount: 60000000,
      verifiedPaidVnd: 45000000, // Intentional mismatch vs approved 60,000,000đ!
      allocationPeriods: 6,
      allocationStartMonth: '2027-01',
      isLocked: true,
      status: 'active'
    },
    {
      // Non-allocation single-period PC MUST be excluded!
      id: 'v_single_1',
      voucherNo: 'PC0199',
      voucherType: 'PC',
      reason: 'Chi văn phòng phẩm 1 lần',
      amount: 500000,
      allocationPeriods: 1,
      status: 'active'
    }
  ];

  const cleanupReal = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_KTTH,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      listVouchers: async () => ({ ok: true, vouchers: realVouchers }),
      createVoucher: async () => ({ ok: true })
    }
  }, { section: 'cashflow_classify', subTab: 'cost_allocation', ym: '2027-01' });
  await tick(80);

  // + Tạo phân bổ visible for KTTH (canMutate=true)
  assert.ok(host.querySelector('[data-action="create-cost-allocation"]'), 'KTTH must see + Tạo phân bổ');

  // 4 summary metrics
  const mTotal = host.querySelector('[data-cost-alloc-metric="total"]');
  const mMonth = host.querySelector('[data-cost-alloc-metric="this_month"]');
  const mAlloc = host.querySelector('[data-cost-alloc-metric="allocated"]');
  const mRem = host.querySelector('[data-cost-alloc-metric="remaining"]');
  assert.ok(mTotal.textContent.includes('72,000,000đ'));
  assert.ok(mMonth.textContent.includes('11,000,000đ'));
  assert.ok(mAlloc.textContent.includes('11,000,000đ'));
  assert.ok(mRem.textContent.includes('61,000,000đ'));

  // Exact 8 desktop columns in order
  const ths = Array.from(host.querySelectorAll('[data-cost-alloc-table="true"] thead th')).map((th) => th.textContent.trim());
  assert.deepEqual(ths, [
    'Khoản chi / mã phiếu',
    'Ngày chi',
    'Kỳ phân bổ',
    'Đã chi thật',
    'Chi phí tháng này',
    'Đã phân bổ',
    'Còn phân bổ',
    'Trạng thái'
  ]);

  // Single-period PC0199 excluded; 2 real rows + TỔNG footer row rendered
  assert.equal(host.querySelectorAll('[data-cost-alloc-row]').length, 2);
  assert.equal(host.querySelector('[data-cost-alloc-row="PC0199"]'), null);
  assert.ok(host.querySelector('[data-cost-alloc-total-row="true"]').textContent.includes('57,000,000đ'));

  // Mobile cards rendered
  assert.equal(host.querySelectorAll('[data-cost-alloc-mobile-card]').length, 2);

  // Open detail drawer on PC0102 -> verifies period schedule, lock state & reconciliation warning!
  host.querySelector('[data-cost-alloc-row="PC0102"] [data-action="open-cost-alloc-detail"]').click();
  await tick(30);
  const modal = doc.querySelector('[data-cost-alloc-detail-modal="PC0102"]');
  assert.ok(modal, 'Detail drawer must open for PC0102');
  assert.equal(modal.querySelector('[data-cost-alloc-lock-state="locked"]').textContent.trim(), 'Kỳ đã khóa');
  assert.ok(modal.querySelector('[data-cost-alloc-reconcile-warning="true"]'), 'Mismatch between approved 60M and paid 45M MUST show reconciliation warning');
  assert.equal(modal.querySelectorAll('[data-alloc-schedule-ym]').length, 6);

  cleanupReal();
}));

// ============================================================================
// TC05: Hygiene — ZERO Unicode Emoji & ZERO External CDN
// ============================================================================
test('v6.11.79 [TC05] Hygiene: ZERO Unicode Emoji & ZERO external CDN across all 10 owned files', () => {
  for (const rel of OWNED_FILES) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Found Unicode Emoji in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Found external CDN URL in ${rel}`);
  }
});
