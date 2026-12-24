'use strict';

/**
 * v6.8.38 BATCH4 (Thẻ 20 #5) — b4-ui-dashboard-smart
 * Real Happy DOM verification:
 *  1. Smart Dashboard 3-Role views (Founder / Accountant / Sales):
 *     - Founder quick-switcher syncs core metrics 100% with Accountant on identical filters
 *     - Separated Debt table: Business debts vs separate "Công nợ Giám đốc" row
 *     - Founder & Accountant see [data-smart-director-debt-row="1"]; Sales NEVER sees it
 *  2. Pure SVG Multi-Period Grouped Bar Chart (renderSmartMultiPeriodBarChart):
 *     - Defaults to Tháng (3 kỳ gần nhất), switches to 6 kỳ / Ngày / Năm
 *     - Negative values (profitVnd < 0) draw downward below zero axis (y >= zeroY, data-negative-bar="1")
 *     - Wrapped in .ops-smart-chart-scroll for smooth Mobile <= 767px swipe
 *  3. Single Web KPI Entry Point & "Chưa giao KPI" invariant:
 *     - Missing kpiTargetVnd renders exact "Chưa giao KPI"
 *     - Manager/SuperAdmin sees "Thiết lập KPI tháng", opens [data-smart-kpi-modal="1"], submits saveKpiTargets preserving leading zeros
 *     - Sales NEVER sees "Thiết lập KPI tháng"
 *  4. Drilldown [data-drilldown-key] -> onNavigate & OpsWorkspaceApp filter propagation
 *     (subTab: director_debt / debts, subview: fund_voucher, branch, fundAccountGroup, period, todoFilter)
 *  5. Scoped CSS palette (#12263A, #D96B27, #FBF8F3), Mobile <= 767px & Zero-Emoji / Zero-CDN hygiene
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 35) => new Promise((r) => setTimeout(r, ms));

const EMOJI_RE = /\p{Extended_Pictographic}/u;

function withDom(fn, { width = 1280, height = 900 } = {}) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    const keys = [
      'window', 'document', 'Event', 'Node', 'HTMLElement',
      'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys.slice(2)) {
      if (win[k]) {
        Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
      }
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

function makeSmartFixture({ roleView = 'founder', negativeProfit = false, kpiTargetVnd = null, periods = 3, granularity = 'month' } = {}) {
  const baseSeries = [
    { periodKey: '2026-10', label: 'T10/26', revenueVnd: 180_000_000, costVnd: 140_000_000, actualReceivedVnd: 170_000_000, actualPaidVnd: 135_000_000, profitVnd: 40_000_000 },
    { periodKey: '2026-11', label: 'T11/26', revenueVnd: 120_000_000, costVnd: 138_500_000, actualReceivedVnd: 115_000_000, actualPaidVnd: 130_000_000, profitVnd: negativeProfit ? -18_500_000 : 22_000_000 },
    { periodKey: '2026-12', label: 'T12/26', revenueVnd: 245_000_000, costVnd: 195_000_000, actualReceivedVnd: 220_000_000, actualPaidVnd: 185_000_000, profitVnd: 50_000_000 }
  ];
  const series = [];
  for (let i = 0; i < periods; i += 1) {
    const src = baseSeries[i % baseSeries.length];
    series.push({
      ...src,
      periodKey: granularity === 'year' ? String(2024 + i) : (granularity === 'day' ? `2026-12-${String(i + 1).padStart(2, '0')}` : `2026-${String((i % 12) + 1).padStart(2, '0')}`),
      label: granularity === 'year' ? String(2024 + i) : (granularity === 'day' ? `${String(i + 1).padStart(2, '0')}/12` : `T${(i % 12) + 1}/26`)
    });
  }
  return {
    ok: true,
    roleView,
    ym: '2026-12',
    summary: {
      revenueVnd: 245_000_000,
      costVnd: 195_000_000,
      profitVnd: negativeProfit ? -18_500_000 : 50_000_000,
      actualReceivedVnd: 220_000_000,
      actualPaidVnd: 185_000_000,
      remainingReceivableVnd: 25_000_000,
      opexVnd: 12_000_000,
      unreconciledCount: 4,
      supplierFundBalanceVnd: 68_000_000,
      supplierVoucherAvailableCount: 15,
      kpiTargetVnd,
      kpiAchievedVnd: 50_000_000
    },
    debts: {
      customerReceivableVnd: 25_000_000,
      supplierPayableVnd: 14_000_000,
      staffAdvanceVnd: 3_500_000
    },
    directorDebt: roleView === 'sales' ? null : {
      balanceVnd: 42_000_000,
      partyCount: 2
    },
    chart: {
      granularity,
      periodsCount: periods,
      series
    }
  };
}

test('v6.8.38 [1/5] Smart Dashboard 3 roles: Founder & Accountant see separated Công nợ Giám đốc + 100% synced core metrics; Sales strictly hides Công nợ Giám đốc', withDom(async (win, doc) => {
  const { renderOpsDashboardView } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');

  const smartCalls = [];
  const founderHost = doc.createElement('div');
  doc.body.appendChild(founderHost);

  const founderActor = {
    email: 'book.timestravel@gmail.com',
    name: 'Founder Times',
    staffRole: 'super_admin',
    isSuperAdmin: true,
    isFounderViewer: true,
    canViewAllBranches: true
  };

  const cleanupFounder = await renderOpsDashboardView(founderHost, {
    doc,
    actor: founderActor,
    client: {
      getSmartDashboard: async (req) => {
        smartCalls.push(req);
        return makeSmartFixture({ roleView: req.roleView || 'founder', periods: req.chartPeriods || 3, granularity: req.chartGranularity || 'month' });
      },
      getWorkspaceDashboard: async () => ({
        ok: true,
        viewMode: 'manager',
        ym: '2026-12',
        heroOrderProfit: { value: 50_000_000, completeNetOrdersCount: 12, totalOrdersCount: 12 },
        finance4Groups: {},
        branchProfitBreakdown: [],
        attentionPoints: { items: [] },
        topStaff: [],
        topCustomers: []
      }),
      getHotelRoomNightsReport: async () => ({ ok: true, rows: [], months: [] })
    },
    onNavigate: () => {},
    onToast: () => {}
  });
  await tick(60);

  // Founder view renders compact Dashboard (no big navy banner, no dark hero), lens dropdown, business debts & separated Công nợ Giám đốc
  assert.ok(founderHost.querySelector('[data-smart-dashboard="1"]'));
  assert.equal(founderHost.querySelector('[data-smart-dashboard="1"]').getAttribute('data-smart-role-view'), 'founder');
  assert.equal(founderHost.querySelector('.ops-smart-header'), null, 'Big navy banner removed in v6.8.41 T22-M02');
  assert.equal(founderHost.querySelector('.ops-dash-hero-dark'), null, 'Duplicate dark hero removed in v6.8.41 T22-M02');
  const lensSelect = founderHost.querySelector('select[data-smart-role-switcher="1"]');
  assert.ok(lensSelect, 'Founder sees compact 3-role lens dropdown');
  assert.ok(founderHost.querySelector('[data-smart-business-debt-group="1"]'), 'Business debt group rendered');
  const dirRowFounder = founderHost.querySelector('[data-smart-director-debt-row="1"]');
  assert.ok(dirRowFounder, 'Founder MUST see separated Công nợ Giám đốc row');
  assert.ok(dirRowFounder.textContent.includes('Công nợ Giám đốc'));
  assert.ok(dirRowFounder.textContent.includes('42.000.000đ'));
  const founderRevText = founderHost.querySelector('[data-drilldown-key="revenue"] .ops-smart-kpi-val').textContent.trim();
  const founderProfitText = founderHost.querySelector('[data-drilldown-key="profit"] .ops-smart-kpi-val').textContent.trim();

  // Switch Founder -> Accountant via compact lens dropdown: core numbers match 100% and Công nợ Giám đốc stays visible
  lensSelect.value = 'accountant';
  lensSelect.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(60);
  assert.equal(smartCalls[smartCalls.length - 1].roleView, 'accountant');
  assert.equal(founderHost.querySelector('[data-smart-dashboard="1"]').getAttribute('data-smart-role-view'), 'accountant');
  assert.equal(founderHost.querySelector('[data-drilldown-key="revenue"] .ops-smart-kpi-val').textContent.trim(), founderRevText);
  assert.equal(founderHost.querySelector('[data-drilldown-key="profit"] .ops-smart-kpi-val').textContent.trim(), founderProfitText);
  assert.ok(founderHost.querySelector('[data-smart-director-debt-row="1"]'), 'Accountant view MUST see Công nợ Giám đốc');

  // Switch Founder -> Sales preview: Công nợ Giám đốc disappears completely
  const lensSelect2 = founderHost.querySelector('select[data-smart-role-switcher="1"]');
  lensSelect2.value = 'sales';
  lensSelect2.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(60);
  assert.equal(founderHost.querySelector('[data-smart-director-debt-row="1"]'), null, 'Sales preview MUST hide Công nợ Giám đốc');
  assert.equal(founderHost.textContent.includes('Công nợ Giám đốc'), false, 'Sales preview MUST NOT contain Công nợ Giám đốc text');
  cleanupFounder();

  // Dedicated Accountant actor
  const accHost = doc.createElement('div');
  doc.body.appendChild(accHost);
  const cleanupAcc = await renderOpsDashboardView(accHost, {
    doc,
    actor: { email: 'kt@timestravel.vn', name: 'Kế toán A', staffRole: 'accountant', isAccountant: true, isStrictAccountant: true },
    client: {
      getSmartDashboard: async (req) => makeSmartFixture({ roleView: 'accountant', periods: req.chartPeriods || 3 }),
      getWorkspaceDashboard: async () => ({ ok: true, viewMode: 'manager', ym: '2026-12', finance4Groups: {}, attentionPoints: { items: [] } }),
      getHotelRoomNightsReport: async () => ({ ok: true, rows: [], months: [] })
    },
    onNavigate: () => {},
    onToast: () => {}
  });
  await tick(60);
  assert.ok(accHost.querySelector('[data-smart-director-debt-row="1"]'), 'Accountant actor MUST see Công nợ Giám đốc row');
  assert.equal(accHost.querySelector('[data-smart-role-switcher="1"]'), null, 'Accountant does not see Founder switcher');
  cleanupAcc();

  // Dedicated Sales actor: STRICTLY hidden Công nợ Giám đốc & Phải trả NCC
  const salesHost = doc.createElement('div');
  doc.body.appendChild(salesHost);
  const cleanupSales = await renderOpsDashboardView(salesHost, {
    doc,
    actor: { email: 'sales@timestravel.vn', name: 'Minh Sales', staffRole: 'sales', isSales: true, branchCode: 'VPĐN' },
    client: {
      getSmartDashboard: async () => makeSmartFixture({ roleView: 'sales', kpiTargetVnd: null }),
      getWorkspaceDashboard: async () => ({
        ok: true,
        viewMode: 'sales',
        ym: '2026-12',
        actorSummary: { name: 'Minh Sales', branchCode: 'VPĐN' },
        todoCounts: { unsentCount: 1, waitingCodeCount: 0, hasCodeUnreturnedCount: 2 },
        myMetrics: { totalReceivable: 245_000_000, orderProfit: 50_000_000, myKpiTargetVnd: null, myKpiPercent: null }
      })
    },
    onNavigate: () => {},
    onToast: () => {}
  });
  await tick(60);
  assert.equal(salesHost.querySelector('[data-smart-director-debt-row="1"]'), null, 'Sales actor MUST NOT see Công nợ Giám đốc');
  assert.equal(salesHost.querySelector('[data-drilldown-key="debt_supplier_payable"]'), null, 'Sales actor MUST NOT see Phải trả NCC');
  assert.equal(salesHost.textContent.includes('Công nợ Giám đốc'), false, 'Zero Công nợ Giám đốc text in Sales DOM');
  cleanupSales();
}));

test('v6.8.38 [2/5] Pure SVG Multi-Period Grouped Bar Chart: defaults to Tháng (3 kỳ gần nhất), switches to 6 kỳ / Ngày / Năm, draws negative profit below zero axis with .ops-smart-chart-scroll', withDom(async (win, doc) => {
  const { renderOpsDashboardView, renderSmartMultiPeriodBarChart } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');

  // 1. Direct SVG geometry verification with negative profitVnd < 0
  const chartNode = renderSmartMultiPeriodBarChart(doc, {
    roleView: 'founder',
    granularity: 'month',
    periodsCount: 3,
    series: [
      { periodKey: '2026-10', label: 'T10/26', revenueVnd: 150_000_000, costVnd: 110_000_000, profitVnd: 40_000_000 },
      { periodKey: '2026-11', label: 'T11/26', revenueVnd: 80_000_000, costVnd: 105_000_000, profitVnd: -25_000_000 },
      { periodKey: '2026-12', label: 'T12/26', revenueVnd: 200_000_000, costVnd: 160_000_000, profitVnd: 40_000_000 }
    ]
  });

  const scrollWrap = chartNode.querySelector('.ops-smart-chart-scroll[data-smart-chart-scroll="1"]');
  assert.ok(scrollWrap, 'Chart must be wrapped in .ops-smart-chart-scroll for Mobile horizontal scroll');
  const svg = scrollWrap.querySelector('svg[data-smart-chart-svg="1"]');
  assert.ok(svg, 'Pure SVG element rendered');
  const zeroAxis = svg.querySelector('line[data-zero-axis="1"]');
  assert.ok(zeroAxis, 'Zero baseline axis y=0 rendered');
  const zeroY = Number(zeroAxis.getAttribute('y1'));
  assert.equal(zeroY, Number(zeroAxis.getAttribute('y2')));
  assert.ok(Number.isFinite(zeroY) && zeroY > 30, 'zeroY positioned inside plot area');

  const negBars = Array.from(svg.querySelectorAll('rect[data-negative-bar="1"]'));
  assert.equal(negBars.length, 1, 'Exactly 1 negative bar drawn for T11/26 profitVnd=-25M');
  const negBar = negBars[0];
  const negY = Number(negBar.getAttribute('y'));
  const negH = Number(negBar.getAttribute('height'));
  assert.equal(negY, zeroY, 'Negative bar starts exactly at zeroY');
  assert.ok(negH > 4, 'Negative bar extends downward below zeroY');
  assert.ok(negY + negH > zeroY, 'Negative bar bottom lies strictly below axis 0');
  assert.equal(negBar.getAttribute('fill'), '#B91C1C', 'Negative bar uses crimson warning fill');

  const posBars = Array.from(svg.querySelectorAll('rect[data-negative-bar="0"]'));
  assert.ok(posBars.length >= 6, 'Positive bars rendered');
  for (const pb of posBars) {
    const py = Number(pb.getAttribute('y'));
    const ph = Number(pb.getAttribute('height'));
    assert.ok(py + ph <= zeroY + 0.5, 'Positive bar stays above zero axis');
  }

  // 2. Interactive switching inside renderOpsDashboardView (Tháng 3 kỳ -> 6 kỳ -> Ngày -> Năm)
  const calls = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const cleanup = await renderOpsDashboardView(host, {
    doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, canViewAllBranches: true },
    client: {
      getSmartDashboard: async (req) => {
        calls.push(req);
        return makeSmartFixture({
          roleView: req.roleView || 'founder',
          negativeProfit: true,
          periods: req.chartPeriods || 3,
          granularity: req.chartGranularity || 'month'
        });
      },
      getWorkspaceDashboard: async () => ({ ok: true, viewMode: 'manager', ym: '2026-12', finance4Groups: {}, attentionPoints: { items: [] } }),
      getHotelRoomNightsReport: async () => ({ ok: true, rows: [], months: [] })
    },
    onNavigate: () => {},
    onToast: () => {}
  });
  await tick(60);

  // Default: Tháng & 3 kỳ gần nhất
  assert.equal(calls[0].chartGranularity, 'month');
  assert.equal(calls[0].chartPeriods, 3);
  assert.ok(host.querySelector('[data-chart-granularity="month"]').classList.contains('is-active'));
  assert.ok(host.querySelector('[data-chart-periods="3"]').classList.contains('is-active'));
  assert.ok(host.querySelector('rect[data-negative-bar="1"]'), 'Negative bar present in mounted dashboard chart');

  // Expand to 6 kỳ
  host.querySelector('[data-chart-periods="6"]').click();
  await tick(60);
  assert.equal(calls[calls.length - 1].chartGranularity, 'month');
  assert.equal(calls[calls.length - 1].chartPeriods, 6);
  assert.equal(host.querySelector('svg[data-smart-chart-svg="1"]').getAttribute('data-periods-count'), '6');

  // Switch to Ngày
  host.querySelector('[data-chart-granularity="day"]').click();
  await tick(60);
  assert.equal(calls[calls.length - 1].chartGranularity, 'day');
  assert.equal(calls[calls.length - 1].chartPeriods, 7);

  // Switch to Năm
  host.querySelector('[data-chart-granularity="year"]').click();
  await tick(60);
  assert.equal(calls[calls.length - 1].chartGranularity, 'year');
  assert.equal(calls[calls.length - 1].chartPeriods, 3);

  cleanup();
}));

test('v6.8.38 [3/5] Single Web KPI entry point: missing KPI renders "Chưa giao KPI"; Manager opens modal & calls saveKpiTargets; Sales cannot see setup button', withDom(async (win, doc) => {
  const { renderOpsDashboardView } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');

  // 1. Sales: sees "Chưa giao KPI" and NO "Thiết lập KPI tháng" button
  const salesHost = doc.createElement('div');
  doc.body.appendChild(salesHost);
  const cleanupSales = await renderOpsDashboardView(salesHost, {
    doc,
    actor: { email: 'sales2@timestravel.vn', name: 'Lan Sales', staffRole: 'sales', isSales: true, branchCode: 'VPĐN' },
    client: {
      getSmartDashboard: async () => makeSmartFixture({ roleView: 'sales', kpiTargetVnd: null }),
      getWorkspaceDashboard: async () => ({
        ok: true,
        viewMode: 'sales',
        ym: '2026-12',
        actorSummary: { name: 'Lan Sales', branchCode: 'VPĐN' },
        todoCounts: {},
        myMetrics: { totalReceivable: 40_000_000, orderProfit: 8_000_000, myKpiTargetVnd: null, myKpiPercent: null }
      })
    },
    onNavigate: () => {},
    onToast: () => {}
  });
  await tick(60);

  const kpiCard = salesHost.querySelector('[data-drilldown-key="sales_kpi"]');
  assert.ok(kpiCard);
  assert.ok(kpiCard.textContent.includes('Chưa giao KPI'), 'Missing KPI MUST render exact "Chưa giao KPI"');
  assert.equal(salesHost.querySelector('[data-action="open-smart-kpi-modal"]'), null, 'Sales MUST NOT see Thiết lập KPI tháng button');
  cleanupSales();

  // 2. Manager: KPI setup moved to Menu Quản lý -> Thiết lập KPI tháng; opening modal via openKpiModal saves via saveKpiTargets
  const saveCalls = [];
  const mgrHost = doc.createElement('div');
  doc.body.appendChild(mgrHost);
  const cleanupMgr = await renderOpsDashboardView(mgrHost, {
    doc,
    actor: { email: 'mgr@timestravel.vn', name: 'Quản lý ĐN', staffRole: 'manager', isManager: true, branchCode: 'VPĐN' },
    client: {
      getSmartDashboard: async () => ({
        ...makeSmartFixture({ roleView: 'founder', kpiTargetVnd: null }),
        topStaff: [
          { staffId: '003', staffName: 'Trần A', staffEmail: 'a@timestravel.vn', branchCode: 'VPĐN', kpiTargetVnd: null, kpiPercent: null, orderProfit: 12_000_000, ordersCount: 4 }
        ]
      }),
      listKpiTargets: async () => ({
        ok: true,
        ym: '2026-12',
        targets: {},
        staffList: [{ staffId: '003', name: 'Trần A', email: 'a@timestravel.vn', branchCode: 'VPĐN' }]
      }),
      saveKpiTargets: async (payload) => {
        saveCalls.push(payload);
        return { ok: true, ym: payload.ym, targetCount: payload.targets.length };
      }
    },
    onNavigate: () => {},
    onToast: () => {}
  }, { openKpiModal: true });
  await tick(80);

  // Staff leaderboard row shows "Chưa giao KPI"
  assert.ok(mgrHost.querySelector('[data-top-staff-card="true"]').textContent.includes('Chưa giao KPI'));
  // Dashboard header no longer renders duplicate KPI button (moved to Menu Quản lý)
  assert.equal(mgrHost.querySelector('[data-action="open-smart-kpi-modal"]'), null);

  const modal = mgrHost.querySelector('[data-smart-kpi-modal="1"]');
  assert.ok(modal, 'Single KPI modal opens cleanly when triggered via openKpiModal');

  const row0 = modal.querySelector('[data-kpi-modal-row="0"]');
  assert.ok(row0);
  const idInp = row0.querySelector('[data-kpi-field="staffId"]');
  const targetInp = row0.querySelector('[data-kpi-field="kpiTargetVnd"]');
  assert.equal(idInp.value, '003', 'Leading zeros in staffId preserved');
  assert.equal(targetInp.placeholder, 'Chưa giao KPI');

  targetInp.value = '250000000';
  targetInp.dispatchEvent(new win.Event('input', { bubbles: true }));

  const saveBtn = modal.querySelector('[data-action="save-smart-kpi-modal"]');
  saveBtn.click();
  await tick(60);

  assert.equal(saveCalls.length, 1, 'saveKpiTargets invoked once');
  assert.equal(saveCalls[0].ym, '2026-12');
  assert.equal(saveCalls[0].targets[0].staffId, '003');
  assert.equal(saveCalls[0].targets[0].branchCode, 'VPĐN');
  assert.equal(saveCalls[0].targets[0].kpiTargetVnd, 250_000_000);
  assert.equal(mgrHost.querySelector('[data-smart-kpi-modal="1"]'), null, 'Modal closes after save');

  cleanupMgr();
}));

test('v6.8.38 [4/5] Drilldown onNavigate & OpsWorkspaceApp filter propagation (director_debt, debts, fund_voucher, branch, fundAccountGroup, period, todoFilter)', withDom(async (win, doc) => {
  const { renderOpsDashboardView } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');
  const { openOpsWorkspace, resolveFinanceDeepLink } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  // 1. Dashboard KPI cards & Debt rows fire onNavigate with full active filters
  const navCalls = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const cleanup = await renderOpsDashboardView(host, {
    doc,
    actor: { email: 'book.timestravel@gmail.com', isSuperAdmin: true, isFounderViewer: true, canViewAllBranches: true },
    client: {
      getSmartDashboard: async () => makeSmartFixture({ roleView: 'founder' }),
      getWorkspaceDashboard: async () => ({ ok: true, viewMode: 'manager', ym: '2026-12', finance4Groups: {}, attentionPoints: { items: [] } }),
      getHotelRoomNightsReport: async () => ({ ok: true, rows: [], months: [] })
    },
    onNavigate: (route, navParams) => navCalls.push({ route, navParams }),
    onToast: () => {}
  }, { branch: 'VPĐN', fundAccountGroup: 'COMPANY_BANK' });
  await tick(60);

  host.querySelector('[data-drilldown-key="revenue"]').click();
  host.querySelector('[data-drilldown-key="supplier_fund"]').click();
  host.querySelector('[data-drilldown-key="debt_customer_receivable"]').click();
  host.querySelector('[data-drilldown-key="director_debt"]').click();

  assert.equal(navCalls.length, 4);
  assert.equal(navCalls[0].route, 'orders');
  assert.equal(navCalls[0].navParams.branch, 'VPĐN');
  assert.equal(navCalls[0].navParams.fundAccountGroup, 'COMPANY_BANK');
  assert.equal(navCalls[0].navParams.period, 'this_month');
  assert.equal(navCalls[0].navParams.excludeCancelled, true);

  assert.equal(navCalls[1].route, 'suppliers');
  assert.equal(navCalls[1].navParams.subview, 'fund_voucher');
  assert.equal(navCalls[1].navParams.branch, 'VPĐN');

  assert.equal(navCalls[2].route, 'finance');
  assert.equal(navCalls[2].navParams.subTab, 'debts');
  assert.equal(navCalls[2].navParams.debtType, 'customer_receivable');
  assert.equal(navCalls[2].navParams.branch, 'VPĐN');

  assert.equal(navCalls[3].route, 'finance');
  assert.equal(navCalls[3].navParams.subTab, 'director_debt');
  assert.equal(navCalls[3].navParams.branch, 'VPĐN');
  assert.equal(navCalls[3].navParams.fundAccountGroup, 'COMPANY_BANK');
  cleanup();

  // 2. OpsWorkspaceApp resolveFinanceDeepLink supports subTab='debts' & preserves filters
  const debtLink = resolveFinanceDeepLink('finance', { subTab: 'debts', branch: 'VPĐN', fundAccountGroup: 'COMPANY_BANK', period: 'this_month' });
  assert.equal(debtLink.kind, 'finance_hub');
  assert.equal(debtLink.section, 'debts');
  assert.equal(debtLink.subTab, 'debts');
  assert.equal(debtLink.params.branch, 'VPĐN');
  assert.equal(debtLink.params.fundAccountGroup, 'COMPANY_BANK');
  assert.equal(debtLink.params.period, 'this_month');

  // 3. Full openOpsWorkspace integration passes filters cleanly across orders / finance / suppliers
  const founderActor = { email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', isSuperAdmin: true, isFounderViewer: true, canViewAllBranches: true };
  const handle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: founderActor,
    client: {
      getBootstrap: async () => ({ ok: true, actor: founderActor, config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } }),
      listOpsNotifications: async () => ({ ok: true, notifications: [], unreadCount: 0 }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } }),
      checkOverdueCtvRequests30m: async () => ({ ok: true, overdueCount: 0 }),
      fetchCatalogIndex: async () => [],
      getSmartDashboard: async () => makeSmartFixture({ roleView: 'founder' }),
      getWorkspaceDashboard: async () => ({ ok: true, viewMode: 'manager', ym: '2026-12', finance4Groups: {}, attentionPoints: { items: [] } }),
      getHotelRoomNightsReport: async () => ({ ok: true, rows: [], months: [] }),
      listOrders: async () => ({ ok: true, orders: [] }),
      listSuppliers: async () => ({ ok: true, suppliers: [] }),
      getFinanceHubSummary: async () => ({ ok: true, summary: {} }),
      getQrStaffPointsSummary: async () => ({ ok: true, rows: [], totals: {} }),
      listDirectorDebt: async () => ({ ok: true, parties: [] })
    }
  });
  await tick(60);

  const viewHost = handle.rootEl.querySelector('.ops-view-host');

  await handle.navigate('orders', { branch: 'VPĐN', fundAccountGroup: 'COMPANY_BANK', period: 'this_month', todoFilter: 'has_code_unreturned' });
  await tick(50);
  assert.equal(handle.ctx.__opsOrderListState.branch, 'VPĐN');
  assert.equal(handle.ctx.__opsOrderListState.fundAccountGroup, 'COMPANY_BANK');
  assert.equal(handle.ctx.__opsOrderListState.period, 'this_month');
  assert.equal(handle.ctx.__opsOrderListState.todoFilter, 'has_code_unreturned');
  assert.equal(viewHost.getAttribute('data-ops-filter-branch'), 'VPĐN');

  await handle.navigate('finance', { subTab: 'debts', branch: 'VPPT', fundAccountGroup: 'CASH', period: 'today' });
  await tick(60);
  assert.equal(viewHost.getAttribute('data-ops-finance-section'), 'debts');
  assert.equal(viewHost.getAttribute('data-ops-finance-subtab'), 'debts');
  assert.equal(viewHost.getAttribute('data-ops-filter-branch'), 'VPPT');
  assert.equal(viewHost.getAttribute('data-ops-filter-fund-group'), 'CASH');

  await handle.navigate('finance', { subTab: 'director_debt', branch: 'VPĐN', period: 'this_month' });
  await tick(60);
  assert.equal(viewHost.getAttribute('data-ops-finance-section'), 'congno');
  assert.equal(viewHost.getAttribute('data-ops-finance-subtab'), 'director_debt');

  await handle.navigate('suppliers', { subview: 'fund_voucher', branch: 'VPĐN', period: 'this_month' });
  await tick(60);
  assert.equal(viewHost.getAttribute('data-ops-suppliers-subview'), 'fund_voucher');
  assert.equal(handle.ctx.state.lastSupplierParams.subview, 'fund_voucher');
  assert.equal(handle.ctx.state.lastSupplierParams.branch, 'VPĐN');

  handle.close();
}));

test('v6.8.38 [5/5] CSS Smart Dashboard & .ops-sfv-* palette + Mobile scroll + Zero-Emoji / Zero-CDN hygiene', () => {
  const css = read('assets/prompt4.css');
  assert.ok(css.includes('.ops-smart-dash'), 'Missing .ops-smart-dash');
  assert.ok(css.includes('.ops-smart-kpi-grid'), 'Missing .ops-smart-kpi-grid');
  assert.ok(css.includes('.ops-smart-debt-card'), 'Missing .ops-smart-debt-card');
  assert.ok(css.includes('.ops-smart-director-row'), 'Missing .ops-smart-director-row');
  assert.ok(css.includes('.ops-smart-chart-wrap'), 'Missing .ops-smart-chart-wrap');
  assert.ok(css.includes('.ops-smart-chart-scroll'), 'Missing .ops-smart-chart-scroll');
  assert.ok(css.includes('.ops-sfv-panel'), 'Missing .ops-sfv-* helpers');
  assert.ok(css.includes('#12263A'), 'Missing navy #12263A palette token');
  assert.ok(css.includes('#D96B27'), 'Missing terracotta #D96B27 palette token');
  assert.ok(css.includes('#FBF8F3'), 'Missing cream #FBF8F3 palette token');
  assert.match(css, /\.ops-smart-chart-scroll\{[^}]*overflow-x:\s*auto[^}]*-webkit-overflow-scrolling:\s*touch/s, '.ops-smart-chart-scroll must enable smooth horizontal scroll');

  const legacyDomainRe = new RegExp(`github\\.io`, 'i');
  for (const rel of [
    'src/views/ops/OpsDashboardView.js',
    'src/views/ops/OpsWorkspaceApp.js',
    'tests/v6838_ui_dashboard_smart.test.cjs'
  ]) {
    const src = read(rel);
    assert.equal(EMOJI_RE.test(src), false, `Disallowed Unicode Emoji found in ${rel}`);
    assert.equal(/https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com)/i.test(src), false, `Disallowed external CDN found in ${rel}`);
    if (rel !== 'tests/v6838_ui_dashboard_smart.test.cjs') {
      assert.equal(legacyDomainRe.test(src), false, `Disallowed legacy domain found in ${rel}`);
    }
  }
});
