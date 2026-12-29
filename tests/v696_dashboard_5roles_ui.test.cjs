'use strict';

/**
 * v6.9.6 (Thẻ 23 Đợt 4/4 — T23-M01 + [1.1] + [1.2] + T23-M11.12)
 * Real Happy DOM verification for:
 *  1. Founder / Manager Dashboard (4 shortcuts, 4 filters, 6 financial KPIs + amber NET bar,
 *     4 profit KPIs, T1-T12 inline SVG grouped bar chart w/ negative bar, 5 units, action queue,
 *     service calendar day click, Top Sales, Top loyal customers, refresh anti-double-click, custom DRP)
 *  2. Tax Accountant NV006 ([1.2]: exactly 4 VAT shortcuts, 6 real invoice KPIs incl. 0 honesty,
 *     output coverage progress bar, 2 action items, 0 NET/Profit/Commission/DirectorDebt leak)
 *  3. General Accountant NV005 (8 shortcuts, 4 filters, 6 reconciliation KPIs, Cost & Profit + amber bar,
 *     4 debt rows incl. Công nợ Giám đốc -> Xem sổ riêng, 5 period-end tasks, 3 closing/report rows)
 *  4. Payment Accountant NV007 (8 shortcuts, 2 filters, 4 supplier payable KPIs + amber bar,
 *     payment priorities, 4 cashflow KPIs, 4 fund source chips, 3 action items, 3 supplier fund rows,
 *     0 Profit/Commission/DirectorDebt leak)
 *  5. Sales ([1.1]: 8 shortcuts, 2 filters, 6 personal KPIs, monthly KPI progress bar + Chưa giao KPI,
 *     3 action items, personal departure calendar, 4 personal rank cards with ZERO colleague name/ID/amount leak,
 *     personal loyal customers)
 *  6. OpsDashboardView exports & compatibility (renderOpsFinanceReportsView, Mẫu 6 mode, fallback)
 *  7. Wave 0 OpsWorkspaceApp + ops-workspace.css (iPhone full TIMES TRAVEL + 1 Quay lại + hide Yêu cầu CTV,
 *     5 bottom nav for Founder/Sales vs 4 bottom nav w/o Tạo nhanh for all 3 accounting roles, M11.12 Role Guide modal)
 *  8. Zero Unicode Emoji, Zero External CDN, Zero Legacy Domain hygiene across owned files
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
const CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

function withDom(fn, { width = 390, height = 844 } = {}) {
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

function makeFounderFixture() {
  return {
    ok: true,
    roleKey: 'founder',
    ym: '2026-12',
    financialSummary: {
      totalReceivable: 1_280_000_000,
      actualReceived: 980_000_000,
      remainingReceivable: 300_000_000,
      totalNet: 920_000_000,
      actualPaid: 690_000_000,
      remainingPayable: 230_000_000,
      missingNetOrdersCount: 4
    },
    profitSummary: {
      projectedProfit: 360_000_000,
      realizedProfit: 280_000_000,
      operatingExpense: 80_000_000,
      realizedProfitAfterOpEx: 200_000_000
    },
    monthlyTrend: [
      { month: 1, label: 'T1', revenue: 800_000_000, cost: 600_000_000, profit: 200_000_000 },
      { month: 2, label: 'T2', revenue: 700_000_000, cost: 510_000_000, profit: 190_000_000 },
      { month: 8, label: 'T8', revenue: 950_000_000, cost: 1_010_000_000, profit: -60_000_000 },
      { month: 12, label: 'T12', revenue: 1_150_000_000, cost: 870_000_000, profit: 280_000_000 }
    ],
    branchNetProfits: [
      { branchCode: 'HQ', label: 'Trụ sở', netProfit: 42_000_000 },
      { branchCode: 'VPHN', label: 'Hà Nội', netProfit: 65_000_000 },
      { branchCode: 'VPĐN', label: 'Đà Nẵng', netProfit: 54_000_000 },
      { branchCode: 'VPPT', label: 'Phú Thọ', netProfit: 39_000_000 },
      { branchCode: 'ONLINE', label: 'Online', netProfit: 0 }
    ],
    actionQueue: {
      overdueCtvRequests: 2,
      pendingReconcileReceipts: 3,
      missingNetOrders: 4
    },
    serviceCalendar: {
      ym: '2026-12',
      days: { '2026-12-01': 3, '2026-12-24': 7, '2026-12-31': 5 }
    },
    topSales: [
      { name: 'Sales A', email: 'salesa@timestravel.vn', branchCode: 'VPHN', realizedProfit: 48_200_000, revenue: 320_000_000 },
      { name: 'Sales B', email: 'salesb@timestravel.vn', branchCode: 'VPĐN', realizedProfit: 42_800_000, revenue: 280_000_000 },
      { name: 'Sales C', email: 'salesc@timestravel.vn', branchCode: 'VPPT', realizedProfit: 39_100_000, revenue: 245_000_000 }
    ],
    topLoyalCustomers: [
      { name: 'Đại lý A', orderCount: 18, revenue: 152_000_000 },
      { name: 'CTV B', orderCount: 12, revenue: 98_000_000 },
      { name: 'Khách hàng C', orderCount: 6, revenue: 63_000_000 }
    ]
  };
}

test('v6.9.6 [1/8] Founder & Manager Dashboard: palette, 4 shortcuts, 4 filters, 6+4 KPIs, T1-T12 inline SVG, 5 units, calendar click, Top Sales & anti-double-click', withDom(async (win, doc) => {
  const { renderOpsDashboardView } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');

  const navCalls = [];
  const apiCalls = [];
  let guideOpened = 0;
  let releaseRefresh = null;
  let callCount = 0;

  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const cleanup = await renderOpsDashboardView(host, {
    doc,
    actor: {
      email: 'book.timestravel@gmail.com',
      name: 'Founder',
      staffRole: 'super_admin',
      isSuperAdmin: true,
      isFounderViewer: true,
      canViewAllBranches: true
    },
    client: {
      getRoleDashboardV696: async (req) => {
        callCount += 1;
        apiCalls.push({ ...req });
        if (callCount === 2) {
          await new Promise((r) => { releaseRefresh = r; });
        }
        return makeFounderFixture();
      }
    },
    onNavigate: (route, params) => navCalls.push({ route, params }),
    openRoleGuide: () => { guideOpened += 1; },
    onToast: () => {}
  });
  await tick(60);

  // Scoped CSS tokens & mobile typography injected cleanly
  const styleEl = doc.getElementById('ops-role-dashboard-v696-style');
  assert.ok(styleEl, 'v6.9.6 scoped CSS injected');
  const css = styleEl.textContent;
  for (const token of ['#F4F5F6', '#243147', '#B85E38', '#257C62', '#C23B3B', '#FFFFFF', '14px', '#E5E9EF', '16.5px', 'tabular-nums', 'white-space: nowrap']) {
    assert.ok(css.includes(token), `Missing approved palette/typography token ${token}`);
  }

  // Root markers & 4 shortcuts
  const rootEl = host.querySelector('[data-ops-role-dashboard="v696"]');
  assert.ok(rootEl);
  assert.equal(rootEl.getAttribute('data-role-key'), 'founder');
  assert.equal(rootEl.getAttribute('data-ops-dashboard-compact'), 'true');
  assert.equal(host.querySelectorAll('[data-v696-shortcut]').length, 4);
  for (const lbl of ['Yêu cầu CTV', 'Công nợ', 'KPI & Hoa hồng', 'Quỹ NCC']) {
    assert.ok(host.textContent.includes(lbl), `Founder missing shortcut ${lbl}`);
  }

  // Hướng dẫn button calls ctx.openRoleGuide()
  host.querySelector('[data-action="open-role-guide"]').click();
  assert.equal(guideOpened, 1);

  // 4 filters
  assert.ok(host.querySelector('[data-v696-filter="dateMode"]'));
  assert.ok(host.querySelector('[data-v696-filter="period"]'));
  assert.ok(host.querySelector('[data-v696-filter="branch"]'));
  assert.ok(host.querySelector('[data-v696-filter="fundSource"]'));

  // 6 financial KPIs + amber warning strip + 4 profit KPIs
  for (const label of [
    'Tổng phải thu', '1.280.000.000đ', 'Đã thu', '980.000.000đ', 'Còn phải thu', '300.000.000đ',
    'Tổng NET đơn', '920.000.000đ', 'Đã chi NCC', '690.000.000đ', 'Còn phải trả NCC', '230.000.000đ',
    '4 đơn chưa đủ NET · Không tính vào lãi',
    'Lợi nhuận dự kiến', '360.000.000đ', 'Lợi nhuận thực tế', '280.000.000đ',
    'Chi phí vận hành', '80.000.000đ', 'LN thực tế sau CP', '200.000.000đ'
  ]) {
    assert.ok(host.textContent.includes(label), `Founder missing metric/text: ${label}`);
  }

  // Inline SVG grouped bar chart T1-T12 + negative bar on T8 + 3 legend colors
  const svg = host.querySelector('svg[data-v696-trend-svg="1"]');
  assert.ok(svg, 'Inline SVG trend chart rendered');
  assert.equal(svg.querySelectorAll('[data-trend-month]').length, 12, 'All 12 months T1-T12 rendered');
  assert.ok(svg.querySelector('[data-trend-month="T1"]'));
  assert.ok(svg.querySelector('[data-trend-month="T12"]'));
  assert.ok(svg.querySelector('[data-trend-month="T8"] rect[data-negative-bar="1"]'), 'Negative profit rendered below zero axis on T8');

  // 5 canonical branch net profit rows
  for (const [code, label] of [['HQ', 'Trụ sở'], ['VPHN', 'Hà Nội'], ['VPĐN', 'Đà Nẵng'], ['VPPT', 'Phú Thọ'], ['ONLINE', 'Online']]) {
    const row = host.querySelector(`[data-unit-branch="${code}"]`);
    assert.ok(row && row.textContent.includes(label), `Missing unit row ${code} / ${label}`);
  }

  // Action queue 3 rows
  assert.equal(host.querySelectorAll('[data-action-queue-item]').length, 3);
  assert.ok(host.textContent.includes('Yêu cầu CTV quá hạn'));
  assert.ok(host.textContent.includes('Phiếu thu chờ đối soát'));
  assert.ok(host.textContent.includes('Đơn thiếu NET'));

  // Service calendar T2-CN + day cell "7 đơn" + clicking day opens orders filtered by date
  const calDay24 = host.querySelector('[data-cal-date="2026-12-24"]');
  assert.ok(calDay24, 'Calendar day 2026-12-24 rendered');
  assert.ok(calDay24.textContent.includes('7 đơn'));
  calDay24.click();
  assert.equal(navCalls[navCalls.length - 1].route, 'orders');
  assert.equal(navCalls[navCalls.length - 1].params.dateFrom, '2026-12-24');
  assert.equal(navCalls[navCalls.length - 1].params.dateTo, '2026-12-24');

  // Top Sales & Top loyal customers
  assert.equal(host.querySelectorAll('[data-top-sales-row]').length, 3);
  assert.ok(host.textContent.includes('Sales A'));
  assert.ok(host.textContent.includes('48.200.000đ'));
  assert.equal(host.querySelectorAll('[data-loyal-customer-row]').length, 3);
  assert.ok(host.textContent.includes('Đại lý A · 18 đơn'));

  // Refresh anti-double-click
  const refBtn = host.querySelector('[data-action="refresh-dashboard"]');
  refBtn.click();
  refBtn.click();
  await tick(10);
  assert.equal(callCount, 2, 'Anti-double-click suppresses duplicate refresh calls');
  assert.equal(refBtn.disabled, true);
  releaseRefresh();
  await tick(50);

  // Selecting custom period mounts single-box DateRangePicker
  const periodSel = host.querySelector('[data-v696-filter="period"]');
  periodSel.value = 'custom';
  periodSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(30);
  assert.ok(host.querySelector('[data-dash-drp="custom-period"]'), 'Single-box DateRangePicker mounted for custom period');
  cleanup();

  // Manager locks branch selector to assigned branch
  const mgrHost = doc.createElement('div');
  doc.body.appendChild(mgrHost);
  const cleanMgr = await renderOpsDashboardView(mgrHost, {
    doc,
    actor: { email: 'mgr@timestravel.vn', staffRole: 'manager', isManager: true, branchCode: 'VPĐN', canViewAllBranches: false },
    client: { getRoleDashboardV696: async () => ({ ...makeFounderFixture(), roleKey: 'manager' }) },
    onNavigate: () => {}
  });
  await tick(50);
  const mgrBr = mgrHost.querySelector('[data-v696-filter="branch"]');
  assert.equal(mgrBr.disabled, true, 'Manager branch filter locked');
  assert.equal(mgrBr.value, 'VPĐN');
  assert.ok(mgrHost.textContent.includes('Quản lý · Đà Nẵng'));
  cleanMgr();
}));

test('v6.9.6 [2/8] Tax Accountant (Thẻ 33 IMG_12/13): 4 KPI cards, Ưu tiên hôm nay, Đối chiếu đơn hàng, inline Báo cáo thuế 4 tab & ZERO NET/Profit/Commission/DirectorDebt leak', withDom(async (win, doc) => {
  const { renderOpsDashboardView } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');
  const navCalls = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const cleanup = await renderOpsDashboardView(host, {
    doc,
    actor: { email: 'thue@timestravel.vn', staffRole: 'accountant_tax', isTaxAccountant: true, accountingSubrole: 'accountant_tax', permissions: { col_BK: true, col_AS: false } },
    client: {
      getRoleDashboardV696: async () => ({
        ok: true,
        roleKey: 'accountant_tax',
        ym: '2026-12',
        kpiCards: {
          openAllPeriodsCount: 11,
          overdueCount: 2,
          dueTodayCount: 3,
          salesUpdatedCount: 4
        },
        priorityToday: [
          {
            orderCode: 'TIMESBK8001',
            requestId: 'vat_8001',
            companyName: 'Công ty Du lịch Ánh Dương',
            branchCode: 'VPĐN',
            salesName: 'Nguyễn An',
            requestedInvoiceAmount: 12_000_000,
            internalDeadline: '2026-12-20',
            dueState: 'overdue',
            vatBucket: { bucket: 'unaccepted', labelVi: 'Chờ tiếp nhận' }
          },
          {
            orderCode: 'TIMESBK8002',
            requestId: 'vat_8002',
            companyName: 'Công ty Sao Mai',
            branchCode: 'VPHN',
            salesName: 'Trần Bình',
            requestedInvoiceAmount: 8_500_000,
            internalDeadline: '2026-12-29',
            dueState: 'due_today',
            vatBucket: { bucket: 'sales_updated', labelVi: 'Sales đã bổ sung' }
          }
        ],
        orderReconciliation: {
          totalOrdersInPeriod: 20,
          companyBankUnrequestedCount: 5,
          companyBankUnissuedCount: 7,
          pendingDiffCheckCount: 1,
          items: [
            {
              orderCode: 'TIMESBK8010',
              customerOrCompanyName: 'Khách Đoàn ABC',
              paymentSourcesLabel: 'TK Công ty',
              totalReceivable: 18_000_000,
              branchCode: 'VPĐN',
              salesName: 'Nguyễn An'
            }
          ]
        },
        // Attempted hostile leak fields MUST be completely ignored by UI
        totalNet: 999_000_000,
        projectedProfit: 888_000_000,
        commission: 77_000_000,
        directorDebt: { balanceVnd: 55_000_000 }
      })
    },
    onNavigate: (r, p) => navCalls.push({ route: r, params: p })
  });
  await tick(50);

  const kpiCards = Array.from(host.querySelectorAll('[data-tax-kpi]'));
  assert.equal(kpiCards.length, 4, 'Tax Accountant Dashboard MUST render 4 KPI cards');
  assert.deepEqual(
    kpiCards.map((c) => c.getAttribute('data-tax-kpi')),
    ['open_all', 'overdue', 'due_today', 'sales_updated']
  );

  for (const expected of [
    'Kế toán thuế', 'Báo cáo thuế',
    'VAT còn mở (mọi kỳ)', '11', 'Quá hạn', '2', 'Đến hạn hôm nay', '3', 'Sales đã bổ sung', '4',
    'Ưu tiên hôm nay', 'Xem tất cả', 'TIMESBK8001', 'Công ty Du lịch Ánh Dương',
    'Đối chiếu đơn hàng', 'Rà soát đơn', 'Xem đơn', 'TIMESBK8010', 'Thu TK công ty chưa yêu cầu VAT'
  ]) {
    assert.ok(host.textContent.includes(expected), `Tax Dashboard missing: ${expected}`);
  }

  // Click KPI card & Rà soát đơn navigate with exact filters
  host.querySelector('[data-tax-kpi="overdue"]').click();
  assert.equal(navCalls[navCalls.length - 1].route, 'invoices');
  assert.equal(navCalls[navCalls.length - 1].params.filterOverdue, true);

  host.querySelector('[data-action="tax-reconcile-review-orders"]').click();
  assert.equal(navCalls[navCalls.length - 1].route, 'orders');
  assert.equal(navCalls[navCalls.length - 1].params.hasVatRequest, 'no');

  // Strict zero-leak check on DOM
  const text = host.textContent;
  for (const forbidden of ['NET', 'Lợi nhuận', 'Hoa hồng', 'Công nợ Giám đốc', 'Top Sales', '999.000.000', '888.000.000', '77.000.000', '55.000.000']) {
    assert.equal(text.includes(forbidden), false, `Tax Accountant DOM MUST NOT leak forbidden string: ${forbidden}`);
  }
  cleanup();

  // Zero-invoice honesty check (no fabricated counts)
  const zeroHost = doc.createElement('div');
  doc.body.appendChild(zeroHost);
  const cleanZero = await renderOpsDashboardView(zeroHost, {
    doc,
    actor: { email: 'thue@timestravel.vn', accountingSubrole: 'accountant_tax' },
    client: {
      getRoleDashboardV696: async () => ({
        ok: true,
        roleKey: 'accountant_tax',
        kpiCards: { openAllPeriodsCount: 0, overdueCount: 0, dueTodayCount: 0, salesUpdatedCount: 0 },
        priorityToday: [],
        orderReconciliation: { companyBankUnrequestedCount: 0, companyBankUnissuedCount: 0, pendingDiffCheckCount: 0, items: [] }
      })
    }
  });
  await tick(50);
  assert.equal(zeroHost.querySelector('[data-tax-kpi="open_all"] .ops-tax-kpi-num').textContent.trim(), '0');
  assert.ok(zeroHost.textContent.includes('Hiện không có hồ sơ VAT nào cần ưu tiên xử lý.'));
  cleanZero();
}));

test('v6.9.6 [3/8] General Accountant NV005: 8 shortcuts, 4 filters, Đối chiếu tài chính, Công nợ + Giám đốc riêng, 5 Công việc cuối kỳ & 3 Báo cáo chốt kỳ', withDom(async (win, doc) => {
  const { renderOpsDashboardView } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');
  const navCalls = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const cleanup = await renderOpsDashboardView(host, {
    doc,
    actor: { email: 'ktth@timestravel.vn', staffId: 'NV005', accountingSubrole: 'accountant_general', isAccountant: true },
    client: {
      getRoleDashboardV696: async () => ({
        ok: true,
        roleKey: 'accountant_general',
        ym: '2026-12',
        financialOverview: {
          totalReceivable: 1_280_000_000,
          confirmedReceived: 980_000_000,
          remainingReceivable: 300_000_000,
          remainingPayable: 230_000_000,
          projectedProfit: 360_000_000,
          realizedProfit: 280_000_000
        },
        costAndProfit: {
          operatingExpense: 80_000_000,
          realizedProfitAfterOpEx: 200_000_000,
          missingNetOrdersCount: 4,
          unallocatedCount: 3
        },
        debts: {
          customerReceivable: 300_000_000,
          supplierPayable: 230_000_000,
          staffAdvance: 15_000_000,
          hasDirectorDebtBook: true
        },
        periodEndTasks: {
          pendingReconcileReceipts: 3,
          unallocatedItems: 3,
          missingNetOrders: 4,
          pendingCommissionApproval: 12,
          unclassifiedExpenses: 5
        }
      })
    },
    onNavigate: (r, p) => navCalls.push({ route: r, params: p })
  });
  await tick(50);

  assert.equal(host.querySelectorAll('[data-v696-shortcut]').length, 8, 'NV005 has 8 shortcuts (2x4)');
  for (const expected of [
    'Kế toán tổng hợp', 'Đối soát', 'Công nợ', 'Duyệt hoa hồng', 'Báo cáo tháng',
    'Phiếu thu chờ', 'Phiếu thu', 'Phiếu chi', 'Chi phí',
    'Đối chiếu tài chính', 'Thực thu đã xác nhận', 'Chi phí & lợi nhuận',
    '4 đơn thiếu NET · 3 khoản chờ phân bổ',
    'Phải thu khách', 'Phải trả NCC', 'Tạm ứng nhân viên', 'Công nợ Giám đốc', 'Xem sổ riêng',
    'Công việc cuối kỳ', 'Khoản chưa phân bổ', 'Đơn chờ duyệt hoa hồng', 'Chi phí chờ phân loại',
    'Báo cáo & chốt kỳ', 'Báo cáo tháng (Mẫu 6)', 'Đối chiếu theo chi nhánh / trụ sở', 'Chốt kỳ sau khi đã đối soát'
  ]) {
    assert.ok(host.textContent.includes(expected), `NV005 missing: ${expected}`);
  }

  assert.equal(host.querySelectorAll('[data-period-end-task]').length, 5);
  assert.equal(host.querySelectorAll('[data-report-closing-row]').length, 3);

  // Clicking Công nợ Giám đốc navigates cleanly to director_debt
  host.querySelector('[data-debt-row="director_debt"]').click();
  assert.equal(navCalls[navCalls.length - 1].route, 'finance');
  assert.equal(navCalls[navCalls.length - 1].params.subTab, 'director_debt');
  cleanup();
}));

test('v6.9.6 [4/8] Payment Accountant NV007: 8 shortcuts, 2 filters, Ưu tiên thanh toán, Dòng tiền, Nguồn tiền, Quỹ NCC & ZERO Profit/Commission/DirectorDebt leak', withDom(async (win, doc) => {
  const { renderOpsDashboardView } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');
  const openedOrders = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const cleanup = await renderOpsDashboardView(host, {
    doc,
    actor: { email: 'kttt@timestravel.vn', staffId: 'NV007', accountingSubrole: 'accountant_payment', isPaymentAccountant: true },
    client: {
      getRoleDashboardV696: async () => ({
        ok: true,
        roleKey: 'accountant_payment',
        ym: '2026-12',
        supplierPayments: {
          remainingPayable: 230_000_000,
          remainingCount: 18,
          dueTodayAmount: 48_000_000,
          dueTodayCount: 3,
          overdueAmount: 35_000_000,
          overdueCount: 2,
          dueNext7DaysAmount: 72_000_000,
          dueNext7DaysCount: 5,
          laterOrNoDueCount: 8
        },
        paymentPriorities: [
          { supplierName: 'NCC A', orderCode: 'TIMESBK0126', dueDate: '2026-12-23', dueLabel: 'Quá hạn 23/12/2026', amount: 15_000_000, isOverdue: true },
          { supplierName: 'NCC B', orderCode: 'TIMESBK0226', dueDate: '2026-12-24', dueLabel: 'Đến hạn 24/12/2026', amount: 18_000_000, isOverdue: false }
        ],
        actualCashflow: {
          confirmedReceived: 980_000_000,
          confirmedPaid: 770_000_000,
          pendingReconcileCash: 12_000_000,
          pendingDisbursementCount: 7
        },
        fundSources: { companyBank: 1, plBank: 1, ntsBank: 1, otherBank: 1 },
        actionQueue: { paymentRequests: 7, unreconciledUnc: 3, missingDueDate: 2 },
        supplierFunds: { prepaidBalance: 150_000_000, activeVouchersCount: 12, incompleteAllocationsCount: 3 },
        // Attempted hostile leak fields MUST NOT render
        realizedProfit: 666_000_000,
        commission: 44_000_000,
        directorDebt: { balanceVnd: 33_000_000 }
      })
    },
    onOpenOrderDetail: (code) => openedOrders.push(code),
    onNavigate: () => {}
  });
  await tick(50);

  assert.equal(host.querySelectorAll('[data-v696-shortcut]').length, 8, 'NV007 has 8 shortcuts (2x4)');
  assert.equal(host.querySelectorAll('[data-v696-filter]').length, 2, 'NV007 has 2 main filters');
  assert.equal(host.querySelectorAll('[data-fund-source-chip]').length, 4);
  assert.equal(host.querySelectorAll('[data-supplier-fund-row]').length, 3);

  for (const expected of [
    'Kế toán thanh toán', 'Phải trả NCC', 'Đến hạn', 'Quá hạn', 'Quỹ NCC', 'Đối soát NH',
    'Thanh toán nhà cung cấp', '230.000.000đ', '18 khoản', 'Đến hạn hôm nay', '48.000.000đ',
    'Sắp đến hạn (7 ngày)', '72.000.000đ', 'Còn 8 khoản hạn xa hơn hoặc chưa có hạn.',
    'Ưu tiên thanh toán', 'NCC A · TIMESBK0126', 'Quá hạn 23/12/2026', '15.000.000đ',
    'Dòng tiền thực tế', 'Thực thu đã xác nhận', 'Thực chi đã xác nhận', 'Tiền chờ đối soát', 'Phiếu chi chờ xử lý', '7 phiếu',
    'Nguồn tiền', 'TK Công ty', 'TK PL', 'TK NTS', 'Nguồn khác',
    'Yêu cầu thanh toán NCC', 'UNC / tiền về chưa đối soát', 'Thiếu hạn thanh toán',
    'Quỹ trả trước', '150.000.000đ', 'Voucher còn sử dụng', '12 mã', 'Phân bổ chưa hoàn tất', '3 đơn'
  ]) {
    assert.ok(host.textContent.includes(expected), `NV007 missing: ${expected}`);
  }

  // Click priority item opens order detail
  host.querySelector('[data-priority-order="TIMESBK0126"]').click();
  assert.deepEqual(openedOrders, ['TIMESBK0126']);

  // Strict zero-leak check
  const text = host.textContent;
  for (const forbidden of ['Lợi nhuận', 'Hoa hồng', 'Công nợ Giám đốc', 'Top Sales', '666.000.000', '44.000.000', '33.000.000']) {
    assert.equal(text.includes(forbidden), false, `NV007 DOM MUST NOT leak forbidden string: ${forbidden}`);
  }
  cleanup();
}));

test('v6.9.6 [5/8] Sales Dashboard ([1.1]): 8 shortcuts, 2 filters, 6 KPIs, KPI progress, departure calendar, 4 personal rank cards & ZERO peer leak', withDom(async (win, doc) => {
  const { renderOpsDashboardView } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');
  const navCalls = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const cleanup = await renderOpsDashboardView(host, {
    doc,
    actor: { email: 'sales1@timestravel.vn', name: 'Nguyễn An', staffId: 'NV001', staffRole: 'sales', isSales: true, branchCode: 'VPĐN' },
    client: {
      getRoleDashboardV696: async () => ({
        ok: true,
        roleKey: 'sales',
        ym: '2026-12',
        selfResults: {
          revenue: 320_000_000,
          received: 250_000_000,
          remainingReceivable: 70_000_000,
          ordersCount: 18,
          projectedProfit: 38_000_000,
          realizedProfit: 29_000_000
        },
        kpiProgress: { pct: 72, targetVnd: 40_000_000, actualVnd: 29_000_000, achieved: false },
        actionQueue: { unclaimedCtvRequests: 2, pendingCodeOrders: 4, missingNetOrders: 3 },
        departureCalendar: { ym: '2026-12', days: { '2026-12-24': 3 } },
        myRanks: {
          branchRevenueRank: 2,
          companyRevenueRank: 7,
          branchProfitRank: 1,
          companyProfitRank: 4,
          basis: 'actual_fully_collected'
        },
        myTopCustomers: [
          { name: 'Đại lý A', orderCount: 8, revenue: 82_000_000 },
          { name: 'CTV B', orderCount: 5, revenue: 62_000_000 }
        ],
        // Attempted peer leak MUST NEVER be rendered in Sales DOM
        topSales: [
          { name: 'Trần Đồng Nghiệp B', staffId: 'NV009', email: 'peerb@timestravel.vn', realizedProfit: 99_900_000 }
        ]
      })
    },
    onNavigate: (r, p) => navCalls.push({ route: r, params: p })
  });
  await tick(50);

  assert.equal(host.querySelectorAll('[data-v696-shortcut]').length, 8, 'Sales has 8 shortcuts (2x4)');
  assert.equal(host.querySelectorAll('[data-v696-filter]').length, 2, 'Sales has 2 filters');
  assert.equal(host.querySelectorAll('[data-sales-rank-card]').length, 4, 'Sales has exactly 4 personal rank cards');

  for (const expected of [
    'Yêu cầu CTV', 'Báo giá', 'Tạo đơn', 'Khách hàng', 'Hoa hồng', 'KPI', 'Công nợ', 'Điểm thưởng',
    'Kết quả kinh doanh', '320.000.000đ', '250.000.000đ', '70.000.000đ', '18 đơn', '38.000.000đ', '29.000.000đ',
    'Tiến độ KPI tháng', 'Tiến độ theo KPI được giao', '72%',
    'Yêu cầu CTV chưa tiếp nhận', 'Đơn chờ CODE / gửi khách', 'Đơn chưa đủ giá NET',
    'Lịch khởi hành', '3 đơn',
    'Xếp hạng Sales', 'Doanh thu · Chi nhánh', 'Hạng 2', 'Doanh thu · Toàn công ty', 'Hạng 7',
    'Lợi nhuận · Chi nhánh', 'Hạng 1', 'Lợi nhuận · Toàn công ty', 'Hạng 4',
    'Top khách hàng trung thành', 'Đại lý A · 8 đơn', '82.000.000đ'
  ]) {
    assert.ok(host.textContent.includes(expected), `Sales missing: ${expected}`);
  }

  // Day click on departure calendar sets scope: 'mine'
  host.querySelector('[data-cal-date="2026-12-24"]').click();
  assert.equal(navCalls[navCalls.length - 1].route, 'orders');
  assert.equal(navCalls[navCalls.length - 1].params.scope, 'mine');
  assert.equal(navCalls[navCalls.length - 1].params.dateFrom, '2026-12-24');

  // Strict privacy check: ZERO colleague names/IDs/amounts or Công nợ Giám đốc
  const text = host.textContent;
  for (const forbidden of ['Trần Đồng Nghiệp B', 'NV009', 'peerb@timestravel.vn', '99.900.000', 'Top Sales', 'Công nợ Giám đốc']) {
    assert.equal(text.includes(forbidden), false, `Sales DOM MUST NEVER leak peer/forbidden data: ${forbidden}`);
  }
  cleanup();
}));

test('v6.9.6 [6/8] OpsDashboardView compatibility: renderOpsFinanceReportsView export, Mẫu 6 report mode & fallback when getRoleDashboardV696 fails', withDom(async (win, doc) => {
  const mod = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');
  assert.equal(typeof mod.renderOpsDashboardView, 'function');
  assert.equal(typeof mod.renderOpsFinanceReportView, 'function');
  assert.equal(typeof mod.renderOpsFinanceReportsView, 'function');

  // 1. Mẫu 6 mode stays on Finance Report even if getRoleDashboardV696 is present
  const repHost = doc.createElement('div');
  doc.body.appendChild(repHost);
  let roleDashCalled = 0;
  const cleanRep = await mod.renderOpsFinanceReportsView(repHost, {
    doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, canViewAllBranches: true, canSeeActualPaid: true },
    client: {
      getRoleDashboardV696: async () => { roleDashCalled += 1; return makeFounderFixture(); },
      getFinanceDashboard: async () => ({
        ok: true,
        permissions: { canViewFinancialColumns: true, canSeeActualPaid: true },
        confirmedCashFlow: { actualReceived: 100_000_000, actualPaid: 70_000_000, netCashFlow: 30_000_000 },
        businessPnl: { verifiedOrderProfit: 35_000_000, operatingExpenseTotal: 10_000_000, profitAfterOperatingExpenses: 25_000_000 },
        closureStatus: { isClosed: false }
      }),
      getHotelRoomNightsReport: async () => ({ ok: true, rows: [], months: [] })
    },
    onNavigate: () => {}
  });
  await tick(50);
  assert.equal(roleDashCalled, 0, 'Finance report mode must NOT invoke role_dashboard_v696');
  assert.ok(repHost.querySelector('[data-ops-view="finance-report"]'));
  assert.ok(repHost.textContent.includes('DÒNG TIỀN ĐÃ XÁC NHẬN'));
  cleanRep();

  // 2. Graceful fallback to getSmartDashboard if getRoleDashboardV696 rejects
  const fbHost = doc.createElement('div');
  doc.body.appendChild(fbHost);
  const cleanFb = await mod.renderOpsDashboardView(fbHost, {
    doc,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, canViewAllBranches: true },
    client: {
      getRoleDashboardV696: async () => { throw new Error('UNKNOWN_ACTION'); },
      getSmartDashboard: async () => ({
        ok: true,
        ym: '2026-12',
        summary: { revenueVnd: 55_000_000, actualReceivedVnd: 40_000_000, remainingReceivableVnd: 15_000_000, costVnd: 35_000_000, profitVnd: 20_000_000, opexVnd: 5_000_000 }
      })
    },
    onNavigate: () => {}
  });
  await tick(60);
  assert.ok(fbHost.textContent.includes('55.000.000đ'), 'Fallback maps legacy getSmartDashboard cleanly');
  cleanFb();
}));

test('v6.9.6 [7/8] Wave 0 OpsWorkspaceApp + ops-workspace.css: iPhone header TIMES TRAVEL + 1 Quay lại + hide Yêu cầu CTV, 5 vs 4 bottom nav, and Role KLV Guide modal (M11.12)', withDom(async (win, doc) => {
  const css = read('assets/ops-workspace.css');
  // CSS verification for Wave 0 mobile header & 4/5 bottom nav
  assert.match(css, /#tt-ops-root \.ops-brand-mark\s*\{[^}]*white-space:\s*nowrap[^}]*overflow:\s*visible[^}]*text-overflow:\s*clip/s, 'iPhone header keeps full TIMES TRAVEL visible without ellipsis');
  assert.match(css, /#tt-ops-root \.ops-ctv-req-nav-btn,\s*#tt-ops-root \.ops-topbar-back-btn,\s*#tt-ops-root \.ops-overdue-30m-pill\s*\{\s*display:\s*none\s*!important;/s, 'Mobile header hides Yêu cầu CTV & duplicate left back button');
  assert.match(css, /#tt-ops-root \.ops-exit-btn \.ops-exit-lbl-mobile\s*\{\s*display:\s*inline;/s, 'Single right Quay lại label enabled on mobile');
  assert.match(css, /#tt-ops-root \.ops-bottom-nav\.ops-bottom-nav-4\s*\{[^}]*repeat\(4,\s*minmax\(0,\s*1fr\)\)/s);
  assert.match(css, /#tt-ops-root \.ops-bottom-nav\.ops-bottom-nav-5\s*\{[^}]*repeat\(5,\s*minmax\(0,\s*1fr\)\)/s);

  const wsMod = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const { openOpsWorkspace, resolveBottomNavVisibleRoutes, resolveRoleGuideKey, OPS_ROLE_GUIDES_V696 } = wsMod;

  // Verify 5 vs 4 bottom nav routes across all 5 roles
  const founderActor = { email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', isSuperAdmin: true, canViewAllBranches: true };
  const salesActor = { email: 'sales@timestravel.vn', name: 'An Sales', staffRole: 'sales', isSales: true, branchCode: 'VPĐN' };
  const nv005Actor = { email: 'ktth@timestravel.vn', name: 'KT Tổng hợp', staffId: 'NV005', staffRole: 'accountant', isAccountant: true, accountingSubrole: 'accountant_general' };
  const nv006Actor = { email: 'ktthue@timestravel.vn', name: 'KT Thuế', staffId: 'NV006', staffRole: 'accountant_tax', isTaxAccountant: true, accountingSubrole: 'accountant_tax' };
  const nv007Actor = { email: 'kttt@timestravel.vn', name: 'KT Thanh toán', staffId: 'NV007', staffRole: 'accountant_payment', isPaymentAccountant: true, accountingSubrole: 'accountant_payment' };

  assert.equal(resolveBottomNavVisibleRoutes(founderActor).length, 5);
  assert.ok(resolveBottomNavVisibleRoutes(founderActor).includes('quick-order'));
  assert.equal(resolveBottomNavVisibleRoutes(salesActor).length, 5);
  assert.ok(resolveBottomNavVisibleRoutes(salesActor).includes('quick-order'));

  for (const acc of [nv005Actor, nv007Actor]) {
    const routes = resolveBottomNavVisibleRoutes(acc);
    assert.equal(routes.length, 4, `${acc.staffId} MUST have 4 bottom-nav items`);
    assert.equal(routes.includes('quick-order'), false, `${acc.staffId} MUST omit Tạo nhanh from bottom nav`);
  }
  // Thẻ 33: Tax Accountant has dedicated 3-item primary navigation (Dashboard | Danh sách đơn | Hóa đơn VAT)
  assert.deepEqual(
    resolveBottomNavVisibleRoutes(nv006Actor),
    ['dashboard', 'orders', 'invoices']
  );

  // Verify M11.12 guide keys for all 5 roles
  assert.equal(resolveRoleGuideKey(founderActor), 'founder_manager');
  assert.equal(resolveRoleGuideKey(salesActor), 'sales');
  assert.equal(resolveRoleGuideKey(nv005Actor), 'accountant_general');
  assert.equal(resolveRoleGuideKey(nv006Actor), 'accountant_tax');
  assert.equal(resolveRoleGuideKey(nv007Actor), 'accountant_payment');
  for (const k of ['founder_manager', 'sales', 'accountant_tax', 'accountant_general', 'accountant_payment']) {
    assert.ok(OPS_ROLE_GUIDES_V696[k]?.steps?.length >= 4, `Role guide ${k} has >= 4 plain Vietnamese steps`);
  }

  // Full runtime mount check: NV006 has 4 bottom-nav items, hidden Yêu cầu CTV topbar btn, and opens Role Guide modal via Dashboard Hướng dẫn button
  const makeClient = (act, dashRes) => ({
    getBootstrap: async () => ({ ok: true, actor: act, config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } }),
    listOpsNotifications: async () => ({ ok: true, notifications: [], unreadCount: 0 }),
    listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } }),
    checkOverdueCtvRequests30m: async () => ({ ok: true, overdueCount: 0 }),
    fetchCatalogIndex: async () => [],
    getRoleDashboardV696: async () => dashRes
  });

  const taxHandle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: nv006Actor,
    client: makeClient(nv006Actor, {
      ok: true,
      roleKey: 'accountant_tax',
      kpiCards: { openAllPeriodsCount: 2, overdueCount: 1, dueTodayCount: 1, salesUpdatedCount: 0 },
      priorityToday: [],
      orderReconciliation: { companyBankUnrequestedCount: 1, companyBankUnissuedCount: 1, pendingDiffCheckCount: 0, items: [] }
    })
  });
  await tick(70);

  const bnavTax = taxHandle.rootEl.querySelector('.ops-bottom-nav');
  assert.equal(bnavTax.getAttribute('data-bnav-count'), '3');
  assert.ok(bnavTax.classList.contains('ops-bottom-nav-3'));
  assert.equal(taxHandle.rootEl.querySelector('.ops-ctv-req-nav-btn').hidden, true);
  assert.ok(taxHandle.rootEl.querySelector('.ops-brand-mark').textContent.includes('TIMES TRAVEL'));
  assert.equal(taxHandle.rootEl.querySelector('.ops-exit-lbl-mobile').textContent.trim(), 'Quay lại');

  // Open Role Guide modal from Dashboard Hướng dẫn button (M11.12)
  const guideBtn = taxHandle.rootEl.querySelector('[data-action="open-role-guide"]');
  assert.ok(guideBtn, 'Dashboard Hướng dẫn button present inside workspace');
  guideBtn.click();
  await tick(20);
  const guideModal = taxHandle.rootEl.querySelector('[data-ops-role-guide-modal="1"]');
  assert.ok(guideModal, 'M11.12 Role Guide modal opens cleanly');
  assert.ok(guideModal.textContent.includes('Kế toán Thuế'));
  assert.ok(guideModal.textContent.includes('Báo cáo thuế'));
  taxHandle.close();

  // Founder mount gets 5 bottom-nav items & Founder role guide
  const fHandle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: founderActor,
    client: makeClient(founderActor, makeFounderFixture())
  });
  await tick(70);
  const bnavFounder = fHandle.rootEl.querySelector('.ops-bottom-nav');
  assert.equal(bnavFounder.getAttribute('data-bnav-count'), '5');
  assert.ok(bnavFounder.classList.contains('ops-bottom-nav-5'));
  fHandle.rootEl.querySelector('[data-action="open-ops-role-guide"]').click();
  await tick(20);
  const fGuide = fHandle.rootEl.querySelector('[data-ops-role-guide-modal="1"]');
  assert.ok(fGuide && fGuide.textContent.includes('Founder & Quản lý'));
  fHandle.close();
}));

test('v6.9.6 [8/8] Policy hygiene: Zero Unicode Emoji, Zero External CDN & Zero Legacy Domain across owned files', () => {
  const legacyDomainRe = new RegExp(`github\\.io`, 'i');
  for (const rel of [
    'src/views/ops/OpsRoleDashboardV696View.js',
    'src/views/ops/OpsDashboardView.js',
    'tests/v696_dashboard_5roles_ui.test.cjs'
  ]) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Disallowed Unicode Emoji in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Disallowed External CDN in ${rel}`);
    if (rel !== 'tests/v696_dashboard_5roles_ui.test.cjs') {
      assert.equal(legacyDomainRe.test(src), false, `Disallowed legacy domain in ${rel}`);
    }
  }
});

test('v6.9.6 [9/9] Verifier QA Round 1 regressions: Desktop >=1024px hides mobile bottom-nav & calendarYm nav does not skip months on last_month', withDom(async (win, doc) => {
  // 1) CSS specificity check: .ops-bottom-nav-4/.ops-bottom-nav-5 MUST NOT declare unguarded display:grid; desktop >=1024px MUST hide #tt-ops-root .ops-bottom-nav
  const css = read('assets/ops-workspace.css');
  const nav4Match = css.match(/#tt-ops-root \.ops-bottom-nav\.ops-bottom-nav-4\s*\{([^}]*)\}/s);
  const nav5Match = css.match(/#tt-ops-root \.ops-bottom-nav\.ops-bottom-nav-5\s*\{([^}]*)\}/s);
  assert.ok(nav4Match && !/display\s*:/i.test(nav4Match[1]), '.ops-bottom-nav-4 must NOT set unguarded display property');
  assert.ok(nav5Match && !/display\s*:/i.test(nav5Match[1]), '.ops-bottom-nav-5 must NOT set unguarded display property');
  assert.match(css, /@media\s*\(min-width:\s*1024px\)\s*\{[^}]*#tt-ops-root \.ops-bottom-nav\s*\{\s*display:\s*none;\s*\}/s, 'Desktop >=1024px explicitly hides #tt-ops-root .ops-bottom-nav');

  // 2) Calendar < / Hôm nay / > navigation on period=last_month sends independent calendarYm without mutating state.ym
  const { renderOpsDashboardView } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');
  const reqLog = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const cleanup = await renderOpsDashboardView(host, {
    doc,
    actor: {
      email: 'book.timestravel@gmail.com',
      name: 'Founder',
      staffRole: 'super_admin',
      isSuperAdmin: true,
      canViewAllBranches: true
    },
    client: {
      getRoleDashboardV696: async (req) => {
        reqLog.push({ ...req });
        // Simulate real BE shiftMonthYm for period='last_month'
        const resolvedYm = req.period === 'last_month'
          ? (req.ym === '2026-12' ? '2026-11' : '2026-09')
          : (req.ym || '2026-12');
        const calYm = req.calendarYm || resolvedYm;
        return {
          ...makeFounderFixture(),
          ym: resolvedYm,
          filters: { period: req.period, ym: resolvedYm, calendarYm: calYm },
          serviceCalendar: { ym: calYm, days: { [`${calYm}-15`]: 3 } }
        };
      }
    },
    onNavigate: () => {}
  }, { period: 'last_month', ym: '2026-12' });
  await tick(50);

  // Initial load on last_month shows Tháng 11, 2026
  assert.ok(host.textContent.includes('Tháng 11, 2026'), 'Initial last_month calendar displays 2026-11');
  assert.equal(reqLog[0].period, 'last_month');
  assert.equal(reqLog[0].ym, '2026-12');
  assert.equal(reqLog[0].calendarYm, undefined);

  // Clicking '<' MUST request calendarYm='2026-10' while keeping ym='2026-12' (NO month skip to 2026-09!)
  host.querySelector('[data-cal-nav="prev"]').click();
  await tick(50);
  assert.equal(reqLog[1].period, 'last_month');
  assert.equal(reqLog[1].ym, '2026-12', 'state.ym anchor MUST NOT mutate on calendar < click');
  assert.equal(reqLog[1].calendarYm, '2026-10', 'calendarYm steps cleanly from 2026-11 to 2026-10');
  assert.ok(host.textContent.includes('Tháng 10, 2026'), 'Calendar displays Tháng 10, 2026 without skipping a month');

  // Clicking '>' steps cleanly back to 2026-11
  host.querySelector('[data-cal-nav="next"]').click();
  await tick(50);
  assert.equal(reqLog[2].ym, '2026-12');
  assert.equal(reqLog[2].calendarYm, '2026-11');
  assert.ok(host.textContent.includes('Tháng 11, 2026'));

  // Clicking 'Hôm nay' pins calendarYm to current month while keeping KPIs on last_month (ym='2026-12')
  host.querySelector('[data-cal-nav="today"]').click();
  await tick(50);
  assert.equal(reqLog[3].period, 'last_month');
  assert.equal(reqLog[3].ym, '2026-12');
  assert.match(reqLog[3].calendarYm, /^\d{4}-\d{2}$/);

  // Changing top-level period resets calendarPinned so calendar re-syncs to new period
  const periodSel = host.querySelector('[data-v696-filter="period"]');
  periodSel.value = 'this_month';
  periodSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(50);
  assert.equal(reqLog[4].period, 'this_month');
  assert.equal(reqLog[4].calendarYm, undefined, 'Changing top-level period unpins calendarYm');
  assert.ok(host.textContent.includes('Tháng 12, 2026'));
  cleanup();
}));
