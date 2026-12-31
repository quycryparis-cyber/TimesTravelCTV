'use strict';

/**
 * Times Travel CTV v6.11.69 — Worker 3 (w1-v69-finance-mobile)
 * Verification Suite:
 *   TC01: Unified Mobile Finance Shell (< 1024px, 04-Menu-tai-chinh-mobile.png):
 *         ‹ Tổng quan + [<Tên phân hệ> · LIVE v] trigger -> 2-column bottom-sheet with 8 authorized modules,
 *         active mint highlight + 'Đang xem', RBAC enforcement (NV006 Tax), Desktop >= 1024px untouched
 *   TC02: Mobile Báo cáo So sánh (06-Bao-cao-so-sanh-mobile-gon.png):
 *         Unified < 1024px breakpoint, 3-column table (Chỉ tiêu | Dự kiến | Thực tế) showing ALL 7 groups
 *         (I..VII) PLUS indented Đã chi & Còn phải chi sub-rows under II. Tổng chi phí for activeColKey,
 *         office switching, hero card, and bottom action bar (Dòng tiền | Kiểm tra số liệu | Xuất Excel)
 *   TC03: Quỹ dự phòng (07-Quy-du-phong-mobile-khong-bao-cao-lap.png):
 *         ZERO data-report-2027-panel & ZERO 'Chờ Lan Anh xác nhận công thức chính thức',
 *         exportReport2027Xlsx symbol preserved, Xuất Excel reserve button wired to exportReserveFunds2027Xlsx
 *   TC04: Mobile KPI (03-KPI-mobile-gon.png) & Mobile Thu/Chi (05-Thu-Chi-mobile-gon.png) compact hierarchy
 *   TC05: PC0002 'Chi ngoài đơn' / 'Chi ngoài đơn hàng' -> 'Chi nội bộ' normalization across
 *         OpsReconcileView, OpsOutsideVoucherModal, OpsPaymentHubView & functions/api/ops-vouchers.js
 *   TC06: Strict Hygiene — Zero Unicode Emoji & Zero External CDN across all 8 owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const tick = (ms = 35) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

const OWNED_FILES = [
  'src/views/ops/OpsFinanceHubView.js',
  'src/views/ops/OpsCommissionView.js',
  'src/views/ops/OpsReconcileView.js',
  'src/views/ops/OpsPaymentHubView.js',
  'src/views/ops/OpsOutsideVoucherModal.js',
  'functions/api/ops-vouchers.js',
  'assets/ops-finance.css',
  'tests/v61169_finance_mobile_reserve_pc.test.cjs'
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

const ACTOR_KTTH = {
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

const ACTOR_TAX = {
  email: 'tax@timestravel.vn',
  staffId: 'NV006',
  staffRole: 'accountant_tax',
  accountingSubrole: 'accountant_tax',
  isTaxAccountant: true
};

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
// TC01: Unified Mobile Finance Shell & 8-Module Bottom-Sheet (04-Menu-tai-chinh-mobile.png)
// ============================================================================
test('v6.11.69 [TC01] Unified Mobile Finance Shell: ‹ Tổng quan + dropdown trigger + 8-item bottom-sheet + active Đang xem + RBAC', withDom(390, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');

  const rootWrap = doc.createElement('div');
  rootWrap.id = 'tt-ops-root';
  doc.body.appendChild(rootWrap);

  const mockClient = {
    getFinanceHubSummary: async () => ({ summary: {} }),
    getQrStaffPointsSummary: async () => ({ rows: [], totals: {} }),
    listKpiTargets: async () => ({ ok: true, rows: [], pagination: { page: 1, pageSize: 10, totalItems: 0, totalPages: 1 } }),
    listCommissionsMonthly: async () => ({ ok: true, rows: [], summary: {} }),
    getCommissionBoard: async () => ({ orders: [], byStaff: [] }),
    getUnifiedSummaryReport: async () => ({ ok: true, hasData: false, periodType: 'month', periodKey: '2026-12', groups: [] }),
    getReserveFund2027: async () => ({ ok: true, canEdit: true, items: [] })
  };

  // 1. Founder on Lương & hoa hồng -> sees ‹ Tổng quan + [Lương & hoa hồng · LIVE v] + all 8 modules in bottom-sheet
  const cleanupFounder = await hubMod.mountOpsFinanceHubView(rootWrap, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: mockClient
  }, { section: 'payroll_commissions' });
  await tick(45);

  const backPill = rootWrap.querySelector('[data-finance-mobile-back="true"]');
  assert.ok(backPill, 'Mobile shell must render ‹ Tổng quan pill');
  assert.ok(backPill.textContent.includes('Tổng quan'));

  const menuTrigger = rootWrap.querySelector('[data-action="open-finance-mobile-menu"]');
  assert.ok(menuTrigger, 'Mobile shell must render dropdown trigger');
  assert.equal(menuTrigger.getAttribute('data-finance-mobile-current'), 'payroll_commissions');
  assert.ok(menuTrigger.textContent.includes('Lương & hoa hồng'));
  assert.ok(menuTrigger.textContent.includes('LIVE'));

  // Desktop 1-row bar still exists untouched in DOM
  assert.ok(rootWrap.querySelector('[data-finance-topbar="unified-1row"] .ops-fin-unified-pills'));

  // Tap trigger -> opens bottom-sheet with exact 8 modules
  menuTrigger.click();
  await tick(20);
  const sheetBackdrop = doc.querySelector('[data-finance-mobile-menu-modal="true"]');
  assert.ok(sheetBackdrop, 'Tapping trigger must open Tài chính bottom-sheet modal');
  assert.ok(sheetBackdrop.textContent.includes('Tài chính'));

  const items = Array.from(sheetBackdrop.querySelectorAll('[data-finance-mobile-menu-item]'));
  assert.equal(items.length, 8, 'Founder must see all 8 Finance modules in 2-col bottom-sheet');
  assert.deepEqual(
    items.map((n) => n.getAttribute('data-finance-mobile-menu-item')),
    ['hub', 'payment', 'disbursement', 'cashflow_classify', 'reconcile', 'debts', 'payroll_commissions', 'reports']
  );

  const activeItem = sheetBackdrop.querySelector('[data-finance-mobile-menu-item="payroll_commissions"]');
  assert.equal(activeItem.getAttribute('data-active'), 'true');
  assert.ok(activeItem.classList.contains('is-active'));
  assert.ok(activeItem.textContent.includes('Đang xem'), 'Active module card must show Đang xem subtitle');

  // Tap Báo cáo -> closes sheet and navigates to Báo cáo
  sheetBackdrop.querySelector('[data-finance-mobile-menu-item="reports"]').click();
  await tick(45);
  assert.equal(doc.querySelector('[data-finance-mobile-menu-modal="true"]'), null, 'Sheet closes after navigation');
  const nextTrigger = rootWrap.querySelector('[data-action="open-finance-mobile-menu"]');
  assert.equal(nextTrigger.getAttribute('data-finance-mobile-current'), 'reports');
  assert.ok(nextTrigger.textContent.includes('Báo cáo'));

  // Tap ‹ Tổng quan -> navigates back to Finance Overview (hub)
  rootWrap.querySelector('[data-finance-mobile-back="true"]').click();
  await tick(45);
  assert.equal(
    rootWrap.querySelector('[data-action="open-finance-mobile-menu"]').getAttribute('data-finance-mobile-current'),
    'hub'
  );
  cleanupFounder();

  // 2. RBAC: NV006 Tax Accountant ONLY sees Đối soát (ZERO Thanh toán / Báo cáo / Lương & hoa hồng / ‹ Tổng quan)
  const cleanupTax = await hubMod.mountOpsFinanceHubView(rootWrap, {
    doc,
    actor: ACTOR_TAX,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: { ...mockClient, listInvoices: async () => ({ invoices: [] }) }
  }, { section: 'reconcile' });
  await tick(40);
  assert.equal(rootWrap.querySelector('[data-finance-mobile-back="true"]'), null, 'Tax accountant must not see ‹ Tổng quan');
  rootWrap.querySelector('[data-action="open-finance-mobile-menu"]').click();
  await tick(20);
  const taxSheet = doc.querySelector('[data-finance-mobile-menu-modal="true"]');
  const taxItems = Array.from(taxSheet.querySelectorAll('[data-finance-mobile-menu-item]')).map((n) => n.getAttribute('data-finance-mobile-menu-item'));
  assert.deepEqual(taxItems, ['reconcile'], 'Tax accountant bottom-sheet must strictly enforce RBAC');
  cleanupTax();
}));

// ============================================================================
// TC02: Mobile Báo cáo So sánh (06-Bao-cao-so-sanh-mobile-gon.png)
// ============================================================================
test('v6.11.69 [TC02] Mobile Báo cáo So sánh: 3-column table with ALL 7 groups + Đã chi / Còn phải chi sub-rows + office filter + actions', withDom(390, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const mockReport = {
    ok: true,
    hasData: true,
    periodType: 'month',
    periodKey: '2026-12',
    periodLabel: 'Tháng 12/2026',
    office: 'ALL',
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
    cashflowByAccount: { accounts: [], total: { inVnd: 4000, outVnd: 0, netVnd: 4000, count: 1 } },
    dataChecks: { missingNetCount: 0, missingPriceCount: 0, unallocatedBankTxCount: 0, carryoverOrdersCount: 0, warnings: [] }
  };

  const cleanup = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getUnifiedSummaryReport: async (q) => ({ ...mockReport, office: q.office || 'ALL', mode: q.mode || 'compare' }),
      getReserveFund2027: async () => ({ ok: true, canEdit: true, items: [] })
    }
  }, { section: 'reports', subTab: 'unified_summary', mode: 'compare', periodType: 'month', periodKey: '2026-12' });
  await tick(50);

  // Hero card shows Lỗ / Lãi công ty (Dự kiến 3,874,000đ vs Thực tế 0đ)
  const hero = host.querySelector('[data-unified-mobile-hero="true"]');
  assert.ok(hero);
  assert.ok(hero.textContent.includes('Lỗ / Lãi công ty'));
  assert.ok(hero.textContent.includes('3,874,000đ'));
  assert.ok(hero.textContent.includes('0đ'));

  // 3-column Mobile So sánh table
  const mTbl = host.querySelector('[data-unified-mobile-compare-table="true"]');
  assert.ok(mTbl, 'Compare mode on Mobile must render 3-column table');
  const headers = Array.from(mTbl.querySelectorAll('thead th')).map((th) => th.textContent.trim());
  assert.deepEqual(headers, ['Chỉ tiêu', 'Dự kiến', 'Thực tế']);

  // ALL 7 groups present!
  const groupRows = Array.from(mTbl.querySelectorAll('tbody tr[data-unified-mobile-group]')).map((tr) => tr.getAttribute('data-unified-mobile-group'));
  assert.deepEqual(groupRows, [
    'GROUP_I_REVENUE',
    'GROUP_II_COSTS',
    'GROUP_III_BOOKING_PROFIT',
    'GROUP_IV_REMAINING_RECEIVABLE',
    'GROUP_V_TOTAL_ORDERS',
    'GROUP_VI_OTHER_COSTS',
    'GROUP_VII_COMPANY_NET_PL'
  ], 'Mobile So sánh MUST display ALL 7 groups including VII. Lỗ / Lãi');

  // Explicit indented sub-rows Đã chi and Còn phải chi right under II. Tổng chi phí!
  const allRows = Array.from(mTbl.querySelectorAll('tbody tr'));
  const g2Idx = allRows.findIndex((tr) => tr.getAttribute('data-unified-mobile-group') === 'GROUP_II_COSTS');
  assert.equal(allRows[g2Idx + 1].getAttribute('data-unified-mobile-subrow'), 'paid');
  assert.ok(allRows[g2Idx + 1].textContent.includes('Đã chi'));
  assert.equal(allRows[g2Idx + 2].getAttribute('data-unified-mobile-subrow'), 'remaining_payable');
  assert.ok(allRows[g2Idx + 2].textContent.includes('Còn phải chi'));
  assert.ok(allRows[g2Idx + 2].textContent.includes('32,954,000'));

  // Switching office to VPPT updates values cleanly using activeColKey
  host.querySelector('[data-unified-office-picker="true"]').click();
  await tick(20);
  host.querySelector('[data-unified-office-opt="VPPT"]').click();
  await tick(40);
  const vpptTable = host.querySelector('[data-unified-mobile-compare-table="true"]');
  assert.ok(vpptTable.querySelector('[data-unified-mobile-group="GROUP_I_REVENUE"]').textContent.includes('50,000,000'));
  assert.ok(vpptTable.querySelector('[data-unified-mobile-subrow="remaining_payable"]').textContent.includes('12,000,000'));
  assert.ok(vpptTable.querySelector('[data-unified-mobile-group="GROUP_VII_COMPANY_NET_PL"]').textContent.includes('1,500,000'));

  // Bottom action bar: Dòng tiền | Kiểm tra số liệu | Xuất Excel
  const mobActs = host.querySelector('[data-unified-mobile-actions="true"]');
  assert.ok(mobActs);
  assert.ok(mobActs.querySelector('[data-action="open-unified-cashflow"][data-surface="mobile"]'));
  assert.ok(mobActs.querySelector('[data-action="open-unified-datachecks"][data-surface="mobile"]'));
  assert.ok(mobActs.querySelector('[data-action="export-unified-summary-xlsx"][data-surface="mobile"]'));

  // Unified < 1024px CSS breakpoint verification
  const styleEl = doc.getElementById('ops-reserve-fund-m02-style');
  assert.ok(styleEl.textContent.includes('@media (max-width: 1023.98px)'));
  assert.ok(styleEl.textContent.includes('.ops-ur-mobile-cmp-table'));
  cleanup();
}));

// ============================================================================
// TC03: Quỹ dự phòng — Remove Duplicate 2027 Report & Wire Reserve Excel Button
// ============================================================================
test('v6.11.69 [TC03] Quỹ dự phòng: ZERO duplicate Báo cáo 2027 / Lan Anh banner, exportReport2027Xlsx kept, Xuất Excel wired to reserve export', withDom(390, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  assert.equal(typeof hubMod.exportReport2027Xlsx, 'function', 'exportReport2027Xlsx export symbol must remain for backward compatibility');
  assert.equal(typeof hubMod.exportReserveFunds2027Xlsx, 'function');

  const toasts = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const cleanup = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_KTTH,
    onToast: (msg, tone) => toasts.push({ msg, tone }),
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getReserveFund2027: async () => ({
        ok: true,
        canEdit: true,
        year: 2027,
        month: 6,
        items: [
          { code: 'DP-DULICH', label: 'Du lịch nhân sự', isDefault: true, fromMonth: 1, toMonth: 12, budgetConfigured: true, annualBudget: 120000000, actualNetSpend: 0 },
          { code: 'DP-YEP', label: 'YEP / Tổng kết năm', isDefault: true, fromMonth: 1, toMonth: 12, budgetConfigured: true, annualBudget: 20000000, actualNetSpend: 0 },
          { code: 'DP-THUONG', label: 'Thưởng dự kiến', isDefault: true, fromMonth: 1, toMonth: 12, budgetConfigured: false, annualBudget: null, actualNetSpend: 0 },
          { code: 'DP-PHUCLOI', label: 'Phúc lợi nhân sự', isDefault: true, fromMonth: 1, toMonth: 12, budgetConfigured: false, annualBudget: null, actualNetSpend: 0 },
          { code: 'DP-KHAC', label: 'Dự phòng khác', isDefault: true, fromMonth: 1, toMonth: 12, budgetConfigured: false, annualBudget: null, actualNetSpend: 0 }
        ]
      })
    }
  }, { section: 'reports', subTab: 'reserve_funds', year: 2027, month: 6 });
  await tick(50);

  // ZERO duplicate 2027 report panel or Lan Anh formula banner!
  assert.equal(host.querySelector('[data-report-2027-panel="true"]'), null, 'Duplicate Báo cáo 2027 panel MUST be removed');
  assert.equal(host.querySelector('[data-lan-anh-formula-banner="true"]'), null, 'Lan Anh formula banner MUST be removed');
  assert.equal(host.textContent.includes('Chờ Lan Anh xác nhận công thức chính thức'), false, 'Text Chờ Lan Anh... MUST NOT appear');

  // Quỹ dự phòng KPIs & controls intact + wired Xuất Excel button in header controls
  assert.equal(host.querySelectorAll('[data-reserve-kpi]').length, 4);
  const hdrControls = host.querySelector('[data-reserve-header-controls="true"]');
  assert.ok(hdrControls);
  assert.ok(hdrControls.querySelector('[data-reserve-month-picker="true"]'));
  assert.ok(hdrControls.querySelector('[data-action="open-create-reserve-fund"]'));
  const expBtn = hdrControls.querySelector('[data-action="export-reserve-funds-xlsx"]');
  assert.ok(expBtn, 'Xuất Excel button MUST be placed inside dpSection header controls');
  assert.equal(expBtn.textContent.trim(), 'Xuất Excel');

  // Click Xuất Excel -> runs exportReserveFunds2027Xlsx and fires success toast
  expBtn.click();
  await tick(20);
  assert.ok(toasts.some((t) => t.tone === 'success' && t.msg.includes('Quỹ dự phòng')), 'Xuất Excel button must invoke reserve export & toast');

  // Loading string in source no longer mentions "và Báo cáo 2027"
  const hubSrc = readRepo('src/views/ops/OpsFinanceHubView.js');
  assert.equal(hubSrc.includes('Đang tải Quỹ dự phòng và Báo cáo 2027'), false);
  cleanup();
}));

// ============================================================================
// TC04: Mobile KPI (03-KPI) & Mobile Thu/Chi (05-Thu-Chi) Compact Hierarchy
// ============================================================================
test('v6.11.69 [TC04] Mobile KPI & Mobile Thu/Chi compact hierarchy (without breaking Desktop >= 1024px)', withDom(390, async (win, doc) => {
  const commMod = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');
  const recMod = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');

  const commHost = doc.createElement('div');
  doc.body.appendChild(commHost);
  const cleanComm = await commMod.renderOpsCommissionView(commHost, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      listKpiTargets: async () => ({
        ok: true,
        rows: [
          { staffId: 'NV010', staffName: 'Kiều Phương Thảo', branchCode: 'VPPT', branchLabel: 'VP Phú Thọ', kpiTargetVnd: 40000000, eligibleProfitVnd: 0, kpiPct: 0, diffVnd: -40000000 }
        ],
        pagination: { page: 1, pageSize: 10, totalItems: 1, totalPages: 1 }
      }),
      listCommissionsMonthly: async () => ({ ok: true, rows: [], summary: {} }),
      getCommissionBoard: async () => ({ orders: [], byStaff: [] })
    }
  }, { month: '2026-12' });
  await tick(40);

  assert.ok(commHost.querySelector('[data-kpi-summary-mobile="true"]'), 'Mobile KPI summary card rendered');
  assert.ok(commHost.querySelector('[data-kpi-mobile-cards="true"] .ops-comm-kpi-mob-hdr'), 'Mobile KPI 4-column header rendered');
  assert.ok(commHost.querySelector('[data-kpi-mobile-staff="NV010"]'), 'Mobile KPI compact staff row rendered');
  const commCss = doc.getElementById('ops-comm-v6110-styles')?.textContent || '';
  assert.ok(commCss.includes('@media (max-width: 1023.98px)'), 'KPI mobile CSS scoped to < 1024px');
  assert.ok(commCss.includes('@media (min-width: 1024px)'), 'KPI desktop CSS >= 1024px preserved');
  cleanComm();

  const recHost = doc.createElement('div');
  doc.body.appendChild(recHost);
  const cleanRec = await recMod.renderOpsReconcileView(recHost, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: {
      listVouchers: async () => ({
        vouchers: [{
          voucherNo: 'PC0002', voucherType: 'PC', status: 'approved_pending_transfer',
          disbursementStatus: 'unpaid', waitingBankStatement: true, amount: 2000, actualPaidVnd: 0,
          voucherDate: '2026-12-31', fundAccountGroup: 'COMPANY_BANK',
          supplierName: 'Công ty TNHH QK', reason: 'Chi nội bộ'
        }]
      }),
      listBankTransactions: async () => ({ transactions: [] }),
      listOrders: async () => ({ orders: [] }),
      listFundLedgers: async () => ({ ledgers: [] }),
      listReconcileReviewQueue: async () => ({ items: [] }),
      getQrStaffPointsSummary: async () => ({ rows: [], totals: { qrPointsTotal: 0 } })
    }
  }, { mode: 'thuchi', tab: 'PC' });
  await tick(40);

  assert.ok(recHost.querySelector('[data-action="toggle-reconcile-2027-tools-mobile"]'), 'Mobile Đối soát 2027 bar has Nhập sao kê button');
  assert.ok(recHost.querySelector('[data-action="copy-pc-code-mobile"][data-copy-pc="PC0002"]'), 'Mobile PC card has Sao chép mã PC button');
  assert.ok(recHost.querySelector('[data-action="view-pc-detail-mobile"][data-voucher-no="PC0002"]'), 'Mobile PC card has Xem phiếu button');
  const finCss = readRepo('assets/ops-finance.css');
  assert.ok(finCss.includes('ops-pc-mobile-compact-card'), 'ops-finance.css styles compact mobile PC card');
  cleanRec();
}));

// ============================================================================
// TC05: Standardize PC0002 'Chi ngoài đơn' / 'Chi ngoài đơn hàng' -> 'Chi nội bộ'
// ============================================================================
test('v6.11.69 [TC05] Standardize PC0002 Chi ngoài đơn -> Chi nội bộ across Reconcile, OutsideVoucherModal, PaymentHub & ops-vouchers.js', withDom(390, async (win, doc) => {
  const recMod = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
  const modalMod = await importEsm('src', 'views', 'ops', 'OpsOutsideVoucherModal.js');
  const payMod = await importEsm('src', 'views', 'ops', 'OpsPaymentHubView.js');
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const vouchersApi = await importEsm('functions', 'api', 'ops-vouchers.js');

  const legacyPc0002 = {
    voucherNo: 'PC0002',
    linkedPcVoucherNo: 'PC0002',
    proposalNo: 'DNC0002',
    dncNo: 'DNC0002',
    voucherType: 'PC',
    orderCode: '',
    disbursementKind: 'outside_order',
    status: 'approved_pending_transfer',
    disbursementStatus: 'unpaid',
    waitingBankStatement: true,
    amount: 2000,
    amountVnd: 2000,
    actualPaidVnd: 0,
    fundAccountGroup: 'COMPANY_BANK',
    supplierName: 'Chi ngoài đơn hàng',
    partyName: 'Chi ngoài đơn hàng',
    reason: 'Chi ngoài đơn',
    content: 'Chi ngoài đơn hàng',
    scopeLabel: 'Chi ngoài đơn hàng',
    uncSent: false
  };

  // 1. OpsReconcileView: normalize legacy PC0002 strings
  const recHost = doc.createElement('div');
  doc.body.appendChild(recHost);
  const cleanRec = await recMod.renderOpsReconcileView(recHost, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: {
      listVouchers: async () => ({ vouchers: [legacyPc0002] }),
      listBankTransactions: async () => ({ transactions: [] }),
      listOrders: async () => ({ orders: [] }),
      listFundLedgers: async () => ({ ledgers: [] }),
      listReconcileReviewQueue: async () => ({ items: [] }),
      getQrStaffPointsSummary: async () => ({ rows: [], totals: { qrPointsTotal: 0 } })
    }
  }, { mode: 'thuchi', tab: 'PC' });
  await tick(40);
  const pcCard = recHost.querySelector('[data-voucher-no="PC0002"]');
  assert.ok(pcCard);
  assert.ok(pcCard.textContent.includes('Chi nội bộ'), 'Reconcile PC0002 must normalize to Chi nội bộ');
  assert.equal(/Chi ngoài đơn/i.test(pcCard.textContent), false, 'Reconcile PC0002 must NOT show Chi ngoài đơn');
  cleanRec();

  // 2. OpsOutsideVoucherModal: PC detail modal + Cashflow Classify
  const pcModal = modalMod.openPaymentVoucherDetailModal({
    doc,
    actor: ACTOR_FOUNDER,
    client: { listDisbursementProposals: async () => ({ ok: true, proposals: [legacyPc0002] }) }
  }, legacyPc0002);
  await tick(30);
  const pcModalEl = doc.querySelector('[data-pc-detail-modal="true"]');
  assert.ok(pcModalEl.textContent.includes('Chi nội bộ'));
  assert.equal(/Chi ngoài đơn/i.test(pcModalEl.textContent), false, 'PC Detail Modal must normalize Chi ngoài đơn -> Chi nội bộ');
  pcModal.close();

  const cfHost = doc.createElement('div');
  doc.body.appendChild(cfHost);
  const cleanCf = await modalMod.mountOpsCashflowClassifySection(cfHost, {
    doc,
    actor: ACTOR_KTTH,
    client: {
      getReserveFund2027: async () => ({ ok: true, items: [] }),
      listCashflowClassify: async () => ({ ok: true, items: [{ ...legacyPc0002, id: 'CF_PC2', txId: 'GD_PC2' }] })
    }
  });
  await tick(35);
  assert.ok(cfHost.textContent.includes('Chi nội bộ'));
  assert.equal(/Chi ngoài đơn/i.test(cfHost.textContent), false, 'Cashflow Classify must normalize Chi ngoài đơn -> Chi nội bộ');
  cleanCf();

  // 3. OpsPaymentHubView: normalize legacy PC0002 supplierName/content on display
  const payHost = doc.createElement('div');
  doc.body.appendChild(payHost);
  const cleanPay = await payMod.mountOpsPaymentHubView(payHost, {
    doc,
    actor: ACTOR_FOUNDER,
    client: {
      listDisbursementProposals: async () => ({ ok: true, proposals: [legacyPc0002], myProposals: [legacyPc0002] }),
      listPaymentHub: async () => ({ ok: true, pendingTransfer: [], transferredWaitingStatement: [], reconciledOnStatement: [] })
    }
  }, { workflowTab: 'pending_transfer' });
  await tick(35);
  const payRow = payHost.querySelector('[data-payment-voucher-row="PC0002"]');
  assert.ok(payRow);
  assert.ok(payRow.textContent.includes('Chi nội bộ'));
  assert.equal(/Chi ngoài đơn/i.test(payRow.textContent), false, 'PaymentHub row must normalize Chi ngoài đơn -> Chi nội bộ');
  cleanPay();

  // 4. functions/api/ops-vouchers.js: new outside DNC/PC defaults & legacy read normalization -> 'Chi nội bộ'
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const kid = 'kid-v61169-pc0002';
  const pubJwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  edgeAuth.clearEdgeAuthCachesForTest();
  const env = {
    FIREBASE_PROJECT_ID: 'timestravelctv',
    FB_PROJECT_ID: 'timestravelctv',
    FB_SA_CLIENT_EMAIL: 'sa@timestravelctv.iam.gserviceaccount.com',
    FB_SA_PRIVATE_KEY: pem
  };
  const docs = new Map();
  const docBase = 'projects/timestravelctv/databases/(default)/documents/';
  const toPayload = (rel, data) => {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: `${docBase}${rel}`, fields, updateTime: '2026-12-31T08:00:00Z' };
  };
  const relPath = (n) => (n.includes('/documents/') ? n.slice(n.indexOf('/documents/') + '/documents/'.length) : n);
  let txSeq = 1;
  const fetcher = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = String(init.method || 'GET').toUpperCase();
    if (url.includes('oauth2.googleapis.com/token')) return new Response(JSON.stringify({ access_token: 'sa_tok_69', expires_in: 3600 }), { status: 200 });
    if (url.includes('securetoken@system.gserviceaccount.com')) return new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
    if (url.endsWith(':beginTransaction')) return new Response(JSON.stringify({ transaction: `tx_${txSeq++}` }), { status: 200 });
    if (url.endsWith(':rollback')) return new Response('{}', { status: 200 });
    if (url.endsWith(':batchGet')) {
      const p = JSON.parse(init.body || '{}');
      return new Response(JSON.stringify((p.documents || []).map((dn) => {
        const r = relPath(dn);
        return docs.has(r) ? { found: toPayload(r, docs.get(r)) } : { missing: dn };
      })), { status: 200 });
    }
    if (url.endsWith(':commit')) {
      const p = JSON.parse(init.body || '{}');
      for (const w of (p.writes || [])) {
        if (w.update?.name) {
          const r = relPath(w.update.name);
          const parsed = edgeAuth.parseFirestoreDoc({ fields: w.update.fields || {} });
          docs.set(r, w.updateMask?.fieldPaths?.length && docs.has(r) ? { ...docs.get(r), ...parsed } : parsed);
        }
      }
      return new Response(JSON.stringify({ writeResults: (p.writes || []).map(() => ({ updateTime: '2026-12-31T08:00:00Z' })) }), { status: 200 });
    }
    if (url.includes('/documents/')) {
      const clean = url.split('?')[0];
      const after = decodeURIComponent(clean.slice(clean.indexOf('/documents/') + '/documents/'.length));
      if (method === 'GET' && !after.includes('/')) {
        const list = [];
        for (const [k, v] of docs.entries()) {
          if (k.startsWith(`${after}/`) && !k.slice(after.length + 1).includes('/')) list.push(toPayload(k, v));
        }
        return new Response(JSON.stringify({ documents: list }), { status: 200 });
      }
      if (method === 'GET') {
        if (!docs.has(after)) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
        return new Response(JSON.stringify(toPayload(after, docs.get(after))), { status: 200 });
      }
    }
    return new Response(JSON.stringify({ error: `UNHANDLED ${method} ${url}` }), { status: 500 });
  };

  docs.set('ops_system_config/default', { activeDataEnv: 'pilot', financeLiveConfig: { voucherPrefixPc: 'PC' } });
  docs.set('portal_admins/book.timestravel@gmail.com', { email: 'book.timestravel@gmail.com', name: 'Founder', staffRole: 'super_admin', staffId: 'NV001', active: true });
  docs.set('ops_vouchers_cash/PC0002', {
    voucherId: 'PC0002', voucherNo: 'PC0002', voucherType: 'PC', dataEnv: 'pilot', orderCode: '',
    supplierName: 'Chi ngoài đơn hàng', partyName: 'Chi ngoài đơn hàng', reason: 'Chi ngoài đơn hàng',
    amount: 2000, status: 'approved_pending_transfer'
  });
  docs.set('ops_disbursement_proposals/DNC0002', {
    proposalNo: 'DNC0002', id: 'DNC0002', dataEnv: 'pilot', orderCode: '', disbursementKind: 'outside_order',
    supplierName: 'Chi ngoài đơn hàng', content: 'Chi ngoài đơn', amountVnd: 2000, status: 'approved_pending_transfer',
    linkedPcVoucherNo: 'PC0002', createdBy: 'book.timestravel@gmail.com'
  });

  const iat = Math.floor(Date.now() / 1000) - 5;
  const fdJwt = await edgeAuth.signRs256Jwt({
    iss: 'https://securetoken.google.com/timestravelctv', aud: 'timestravelctv',
    sub: 'u_fd', user_id: 'u_fd', email: 'book.timestravel@gmail.com', isSuperAdmin: true, iat, exp: iat + 3600
  }, pem, { kid });

  const callApi = async (body) => {
    const req = new Request('https://ctv.timestravel.vn/api/ops-vouchers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fdJwt}` },
      body: JSON.stringify(body)
    });
    const res = await vouchersApi.onRequestPost({ request: req, env, fetcher });
    return { status: res.status, json: await res.json() };
  };

  // Legacy PC0002 normalized on list vouchers & list_disbursement_proposals
  const listVch = await callApi({ action: 'list', dataEnv: 'pilot' });
  assert.equal(listVch.status, 200);
  const pc2Row = listVch.json.vouchers.find((v) => v.voucherNo === 'PC0002');
  assert.equal(pc2Row.supplierName, 'Chi nội bộ');
  assert.equal(pc2Row.partyName, 'Chi nội bộ');
  assert.equal(pc2Row.reason, 'Chi nội bộ');

  const listDnc = await callApi({ action: 'list_disbursement_proposals', dataEnv: 'pilot' });
  assert.equal(listDnc.status, 200);
  const dnc2Row = listDnc.json.proposals.find((p) => p.proposalNo === 'DNC0002');
  assert.equal(dnc2Row.supplierName, 'Chi nội bộ');
  assert.equal(dnc2Row.content, 'Chi nội bộ');

  // New outside-order DNC without supplierName defaults to 'Chi nội bộ' (NEVER 'Chi ngoài đơn hàng')
  const subNew = await callApi({
    action: 'submit_disbursement_proposal',
    dataEnv: 'pilot',
    disbursementKind: 'outside_order',
    amountVnd: 5000,
    fundAccountGroup: 'COMPANY_BANK',
    content: 'Mua nước uống văn phòng'
  });
  assert.equal(subNew.status, 200, JSON.stringify(subNew.json));
  assert.equal(subNew.json.proposal.supplierName, 'Chi nội bộ');

  // Missing both supplierName & content returns 'Chi nội bộ...' message
  const badSub = await callApi({
    action: 'submit_disbursement_proposal',
    dataEnv: 'pilot',
    disbursementKind: 'outside_order',
    amountVnd: 5000,
    fundAccountGroup: 'COMPANY_BANK'
  });
  assert.equal(badSub.status, 400);
  assert.ok(badSub.json.message.includes('Chi nội bộ'));
  assert.equal(badSub.json.message.includes('Chi ngoài đơn'), false);
}));

// ============================================================================
// TC06: Strict Hygiene — Zero Unicode Emoji & Zero External CDN
// ============================================================================
test('v6.11.69 [TC06] Strict Hygiene: ZERO Unicode Emoji & ZERO External CDN across all 8 owned files', () => {
  for (const rel of OWNED_FILES) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji violation in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN violation in ${rel}`);
  }
});
