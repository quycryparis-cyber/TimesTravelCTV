'use strict';

/**
 * Times Travel CTV v6.11.51 — Thẻ 33 Đợt 1/2 (Worker w1-b1-tax-shell)
 * Comprehensive verification suite for Issues #5 & #8 (Tax Accountant Shell, Dashboard IMG_12/13,
 * Order List VAT badge colors & 1-tab Excel export, Inline Order Detail VAT 1-1 & Ticket Qty):
 *   TC01: OpsWorkspaceApp — PRIMARY_NAV_SPECS unchanged (length === 5), TAX_ACCOUNTANT_PRIMARY_NAV_SPECS (3 items:
 *         Dashboard | Danh sách đơn | Hóa đơn VAT), dynamic col_BK && !col_AS detection (0 hardcoded NV006),
 *         blocks NCC/CRM/Báo cáo chung/Tạo đơn routes on both Desktop & Mobile
 *   TC02: OpsRoleDashboardV696View — Tax Accountant Dashboard IMG_12/IMG_13 (OPS_TAX_CSS_CLASSES, 4 KPI cards,
 *         Ưu tiên hôm nay sorted overdue -> due_today -> sales_updated, Đối chiếu đơn hàng -> hasVatRequest=no,
 *         inline Báo cáo thuế + Xuất Excel 4 tab via OpsClient.exportTaxReport4Tabs + buildTaxReport4TabsXlsx,
 *         Desktop header trigger & Mobile block below Đối chiếu đơn hàng, ZERO NET/Profit/Commission leak)
 *   TC03: OpsOrderListView — resolveOrderVatBadgeState from OpsVatShared.js (chưa yêu cầu = ẩn; requested/pending/
 *         processing/returned = chữ trắng #FFFFFF nền xanh đậm #17483E; issued kể cả 1-chạm không invoiceNumber =
 *         chữ đỏ #DC2626), placed right next to orderCode; Tax Accountant bold Tổng thu khách + verified payment
 *         sources/payers + full tax filters + 1-tab Tình trạng đơn Excel export (col_BK, no col_AS required) +
 *         1-1 VAT menu action
 *   TC04: OpsOrderDetailInlineEditor — Ticket order displays ticket quantity ("2 vé", NO "1 phòng"), VAT button
 *         opens single 1-1 VAT record by orderCode without duplicates, and Tax Accountant view hides ALL sensitive
 *         financial fields (totalNet, totalPayable, actualPaid, remainingPayable, orderProfit, supplier_payment, QR)
 *   TC05: Policy hygiene — 0 Unicode Emoji, 0 External CDN, 0 hardcoded staffId === 'NV006' in logic across owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

function withDom(fn, { width = 1366, height = 840 } = {}) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = [
      'window', 'document', 'Event', 'Node', 'HTMLElement',
      'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage', 'Blob', 'URL'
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

// ============================================================================
// TC01: OpsWorkspaceApp — 3-item Tax Accountant Nav, PRIMARY_NAV_SPECS intact,
//       dynamic col_BK && !col_AS detection (0 hardcode NV006) & route blocks
// ============================================================================

test('v6.11.51 [TC01] OpsWorkspaceApp: keeps PRIMARY_NAV_SPECS (5), exports TAX_ACCOUNTANT_PRIMARY_NAV_SPECS (3), blocks forbidden routes & 0 hardcode NV006', withDom(async (win, doc) => {
  const ws = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const {
    PRIMARY_NAV_SPECS,
    TAX_ACCOUNTANT_PRIMARY_NAV_SPECS,
    canAccessOpsRoute,
    resolveBottomNavVisibleRoutes,
    openOpsWorkspace
  } = ws;

  // 1. PRIMARY_NAV_SPECS stays exact length 5
  assert.equal(PRIMARY_NAV_SPECS.length, 5);
  assert.deepEqual(
    PRIMARY_NAV_SPECS.map((x) => x.route),
    ['dashboard', 'suppliers', 'orders', 'quick-order', 'finance']
  );

  // 2. TAX_ACCOUNTANT_PRIMARY_NAV_SPECS has exact 3 items
  assert.equal(TAX_ACCOUNTANT_PRIMARY_NAV_SPECS.length, 3);
  assert.deepEqual(
    TAX_ACCOUNTANT_PRIMARY_NAV_SPECS.map((x) => x.label),
    ['Dashboard', 'Danh sách đơn', 'Hóa đơn VAT']
  );
  assert.deepEqual(
    TAX_ACCOUNTANT_PRIMARY_NAV_SPECS.map((x) => x.route),
    ['dashboard', 'orders', 'invoices']
  );

  // 3. Dynamic col_BK && !col_AS detection with arbitrary staffId (ZERO hardcode NV006)
  const dynamicTaxActor = {
    email: 'thue_moi@timestravel.vn',
    name: 'Kế toán Thuế mới',
    staffId: 'NV099',
    permissions: { col_BK: true, col_AS: false }
  };
  const fakeNv006WithoutFlag = {
    email: 'sales_test@timestravel.vn',
    name: 'Sales test',
    staffId: 'NV006',
    staffRole: 'sales',
    isSales: true,
    permissions: { col_BK: false, col_AS: false }
  };
  const genWithBothFlags = {
    email: 'ktth@timestravel.vn',
    name: 'KT Tổng hợp',
    staffId: 'NV098',
    isAccountant: true,
    isGeneralAccountant: true,
    permissions: { col_BK: true, col_AS: true }
  };

  assert.deepEqual(resolveBottomNavVisibleRoutes(dynamicTaxActor), ['dashboard', 'orders', 'invoices']);
  assert.equal(resolveBottomNavVisibleRoutes(fakeNv006WithoutFlag).length, 5, 'staffId NV006 alone MUST NOT force tax shell');
  assert.equal(resolveBottomNavVisibleRoutes(genWithBothFlags).length, 4, 'col_BK + col_AS MUST stay General Accountant (4 items)');

  // 4. Route blocking for Tax Accountant: allows Dashboard / Orders / Order Detail / Invoices; blocks NCC, CRM, Báo cáo chung, Tạo đơn
  assert.equal(canAccessOpsRoute('dashboard', dynamicTaxActor), true);
  assert.equal(canAccessOpsRoute('orders', dynamicTaxActor), true);
  assert.equal(canAccessOpsRoute('order-detail', dynamicTaxActor), true);
  assert.equal(canAccessOpsRoute('invoices', dynamicTaxActor), true);
  assert.equal(canAccessOpsRoute('vat', dynamicTaxActor), true);

  for (const blocked of ['suppliers', 'customers', 'reports', 'reconcile', 'commissions', 'quick-order', 'create-order', 'vouchers', 'debts', 'staff', 'kpi']) {
    assert.equal(canAccessOpsRoute(blocked, dynamicTaxActor), false, `Tax Accountant MUST be blocked from route: ${blocked}`);
  }

  // 5. Runtime mount renders exact 3 Desktop nav buttons and 3 Mobile bottom nav buttons & blocks navigating to 'suppliers' / 'reports'
  const handle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: dynamicTaxActor,
    client: {
      getBootstrap: async () => ({ ok: true, actor: dynamicTaxActor, config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } }),
      listOpsNotifications: async () => ({ ok: true, notifications: [], unreadCount: 0 }),
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } }),
      checkOverdueCtvRequests30m: async () => ({ ok: true, overdueCount: 0 }),
      fetchCatalogIndex: async () => [],
      getRoleDashboardV696: async () => ({
        ok: true,
        roleKey: 'accountant_tax',
        kpiCards: { openAllPeriodsCount: 3, overdueCount: 1, dueTodayCount: 1, salesUpdatedCount: 1 },
        priorityToday: [],
        orderReconciliation: { companyBankUnrequestedCount: 2, companyBankUnissuedCount: 2, pendingDiffCheckCount: 0, items: [] }
      })
    }
  });
  await tick(70);

  const deskBtns = Array.from(handle.rootEl.querySelectorAll('.ops-desktop-nav .ops-nav-btn')).filter((b) => !b.hidden);
  const mobBtns = Array.from(handle.rootEl.querySelectorAll('.ops-bottom-nav .ops-bnav-btn')).filter((b) => !b.hidden);
  assert.deepEqual(deskBtns.map((b) => b.textContent.trim()), ['Dashboard', 'Danh sách đơn', 'Hóa đơn VAT']);
  assert.deepEqual(mobBtns.map((b) => b.textContent.trim()), ['Dashboard', 'Danh sách đơn', 'Hóa đơn VAT']);

  // Attempting to navigate to forbidden routes renders access denied block (never mounts NCC or general reports)
  await handle.navigate('suppliers', {});
  await tick(30);
  assert.ok(handle.rootEl.querySelector('[data-ops-access-denied="suppliers"]'), 'Navigating to suppliers must be blocked');

  await handle.navigate('finance', { subTab: 'reports' });
  await tick(30);
  assert.ok(handle.rootEl.querySelector('[data-ops-access-denied="reports"]'), 'Navigating to finance reports must be blocked');

  handle.close();
}));

// ============================================================================
// TC02: OpsRoleDashboardV696View — Tax Dashboard IMG_12/13 + Inline 4-Tab Excel
// ============================================================================

test('v6.11.51 [TC02] OpsRoleDashboardV696View: Tax Dashboard classes, 4 KPIs, priority sorting, reconciliation drilldown & inline 4-tab Excel export', withDom(async (win, doc) => {
  const { renderOpsRoleDashboardV696View } = await importEsm('src', 'views', 'ops', 'OpsRoleDashboardV696View.js');
  const { OPS_TAX_CSS_CLASSES } = await importEsm('src', 'utils', 'OpsVatShared.js');

  const navCalls = [];
  const exportCalls = [];
  const toasts = [];
  let createdBlob = null;
  const origCreateObjectURL = win.URL?.createObjectURL;
  if (win.URL) {
    win.URL.createObjectURL = (blob) => {
      createdBlob = blob;
      return 'blob:mock-tax-4tabs';
    };
  }

  const host = doc.createElement('div');
  doc.body.appendChild(host);

  try {
    const cleanup = await renderOpsRoleDashboardV696View(host, {
      doc,
      actor: {
        email: 'thue_test@timestravel.vn',
        name: 'Kế toán Thuế',
        staffId: 'NV088',
        permissions: { col_BK: true, col_AS: false }
      },
      client: {
        getRoleDashboardV696: async () => ({
          ok: true,
          roleKey: 'accountant_tax',
          ym: '2026-12',
          kpiCards: {
            openAllPeriodsCount: 9,
            overdueCount: 2,
            dueTodayCount: 3,
            salesUpdatedCount: 4
          },
          // Deliberately unsorted to verify UI sorts overdue -> due_today -> sales_updated
          priorityToday: [
            {
              orderCode: 'TIMESBK003',
              requestId: 'vat_003',
              companyName: 'Cty Sales Bổ Sung',
              dueState: 'upcoming',
              vatBucket: { bucket: 'sales_updated', labelVi: 'Sales đã bổ sung' },
              requestedInvoiceAmount: 4_000_000
            },
            {
              orderCode: 'TIMESBK001',
              requestId: 'vat_001',
              companyName: 'Cty Quá Hạn',
              dueState: 'overdue',
              internalDeadline: '2026-12-10',
              vatBucket: { bucket: 'unaccepted', labelVi: 'Chờ tiếp nhận' },
              requestedInvoiceAmount: 10_000_000
            },
            {
              orderCode: 'TIMESBK002',
              requestId: 'vat_002',
              companyName: 'Cty Hôm Nay',
              dueState: 'due_today',
              internalDeadline: '2026-12-29',
              vatBucket: { bucket: 'processing', labelVi: 'Đang xử lý' },
              requestedInvoiceAmount: 6_000_000
            }
          ],
          orderReconciliation: {
            totalOrdersInPeriod: 15,
            companyBankUnrequestedCount: 4,
            companyBankUnissuedCount: 6,
            pendingDiffCheckCount: 2,
            items: [
              {
                orderCode: 'TIMESBK099',
                customerOrCompanyName: 'Đoàn Công ty XYZ',
                paymentSourcesLabel: 'TK Công ty',
                totalReceivable: 25_000_000,
                branchCode: 'VPĐN',
                salesName: 'Sales Minh'
              }
            ]
          }
        }),
        exportTaxReport4Tabs: async (filters) => {
          exportCalls.push(filters);
          return {
            ok: true,
            fileName: 'BaoCaoThue_TimesTravel_2026_12.xlsx',
            periodLabel: 'Tháng 12/2026',
            tabs: {
              orderStatusRows: [
                { orderCode: 'TIMESBK001', totalReceivable: 10_000_000, vatStatusLabel: 'Chờ tiếp nhận' }
              ],
              inputInvoiceRows: [
                { orderCode: 'TIMESBK001', supplierName: 'KS A', amountBeforeVat: 5_000_000, vatRate: 0.08, docStatus: 'received' }
              ],
              outputInvoiceRows: [
                { orderCode: 'TIMESBK002', buyerName: 'Cty Hôm Nay', totalAmount: 6_000_000, statusLabel: 'Đã xuất' }
              ]
            }
          };
        }
      },
      onNavigate: (route, params) => navCalls.push({ route, params }),
      onToast: (msg, kind) => toasts.push({ msg, kind })
    });
    await tick(60);

    // Uses OPS_TAX_CSS_CLASSES contract
    assert.ok(host.querySelector(`.${OPS_TAX_CSS_CLASSES.dashWrap}`));
    assert.ok(host.querySelector(`.${OPS_TAX_CSS_CLASSES.dashHeader}`));
    assert.ok(host.querySelector(`.${OPS_TAX_CSS_CLASSES.dashKpiGrid}`));
    assert.equal(host.querySelectorAll(`.${OPS_TAX_CSS_CLASSES.dashKpiCard}`).length, 4);
    assert.ok(host.querySelector(`.${OPS_TAX_CSS_CLASSES.dashPriorityTable}`));
    assert.ok(host.querySelector(`.${OPS_TAX_CSS_CLASSES.dashReconcileCard}`));

    // Desktop header trigger & Mobile block below Đối chiếu đơn hàng both exist
    const deskReportBtn = host.querySelector('[data-tax-report-trigger="desktop"]');
    const mobReportBlock = host.querySelector('[data-tax-report-mobile-block="1"]');
    const recSection = host.querySelector('[data-v696-section="tax_order_reconciliation"]');
    assert.ok(deskReportBtn);
    assert.ok(mobReportBlock);
    assert.equal(recSection.nextElementSibling, mobReportBlock, 'Mobile Báo cáo thuế block MUST sit immediately below Đối chiếu đơn hàng');

    // Priority Today sorted: overdue -> due_today -> sales_updated
    const prioOrderCodes = Array.from(host.querySelectorAll('[data-tax-priority-order]')).map((el) => el.getAttribute('data-tax-priority-order'));
    assert.deepEqual(prioOrderCodes, ['TIMESBK001', 'TIMESBK002', 'TIMESBK003']);

    // Open inline Báo cáo thuế panel and export 4-tab Excel
    assert.equal(host.querySelector('[data-tax-report-inline-panel="1"]').hidden, true);
    deskReportBtn.click();
    await tick(20);
    assert.equal(host.querySelector('[data-tax-report-inline-panel="1"]').hidden, false);

    const exportBtn = host.querySelector('[data-action="export-tax-report-4tabs"]');
    assert.ok(exportBtn);
    exportBtn.click();
    await tick(60);

    assert.equal(exportCalls.length, 1, 'exportTaxReport4Tabs API must be invoked');
    assert.ok(createdBlob && createdBlob.size > 500, 'Valid 4-tab .xlsx Blob must be generated');
    assert.ok(toasts.some((t) => t.kind === 'success' && t.msg.includes('4 tab')));

    // Click Xem đơn navigates to orders pre-filtered with hasVatRequest=no
    host.querySelector('[data-action="tax-reconcile-view-order"]').click();
    assert.equal(navCalls[navCalls.length - 1].route, 'orders');
    assert.equal(navCalls[navCalls.length - 1].params.hasVatRequest, 'no');
    assert.equal(navCalls[navCalls.length - 1].params.q, 'TIMESBK099');

    cleanup();
  } finally {
    if (win.URL && origCreateObjectURL) win.URL.createObjectURL = origCreateObjectURL;
  }
}));

// ============================================================================
// TC03: OpsOrderListView — VAT Badge Colors (11:39), Bold Tổng thu khách,
//       Verified Sources/Payers, Tax Filters & 1-Tab Tình trạng đơn Export
// ============================================================================

test('v6.11.51 [TC03] OpsOrderListView: VAT badge colors (#17483E white vs #DC2626 red incl. 1-click), bold Tổng thu khách, tax filters & 1-tab Excel export', withDom(async (win, doc) => {
  const { renderOpsOrderListView, resolveOrderVatBadgeState, resetOpsOrderListState } = await importEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  // 1. VAT badge rules chốt 11:39 (single source from OpsVatShared.js)
  assert.equal(resolveOrderVatBadgeState({ vatStatus: '' }).visible, false);
  const reqBadge = resolveOrderVatBadgeState({ vatStatus: 'requested' });
  assert.equal(reqBadge.visible, true);
  assert.equal(reqBadge.variant, 'requested');
  assert.equal(reqBadge.bg, '#17483E');
  assert.equal(reqBadge.color, '#FFFFFF');

  const retBadge = resolveOrderVatBadgeState({ vatStatus: 'returned' });
  assert.equal(retBadge.variant, 'requested');
  assert.equal(retBadge.bg, '#17483E');

  // 1-click confirmed issued WITHOUT invoiceNumber MUST immediately turn RED (#DC2626)!
  const issued1Click = resolveOrderVatBadgeState({ vatStatus: 'issued', invoiceNumber: '', vatConfirmedAt: '2026-12-29T10:00:00Z' });
  assert.equal(issued1Click.visible, true);
  assert.equal(issued1Click.variant, 'issued');
  assert.equal(issued1Click.color, '#DC2626');

  // 2. Render Order List as dynamic Tax Accountant (col_BK=true, col_AS=false, staffId NV095)
  resetOpsOrderListState();
  const navCalls = [];
  const taxExportCalls = [];
  let createdBlob = null;
  const origCreateObjectURL = win.URL?.createObjectURL;
  if (win.URL) {
    win.URL.createObjectURL = (blob) => {
      createdBlob = blob;
      return 'blob:mock-tax-1tab';
    };
  }

  const host = doc.createElement('div');
  doc.body.appendChild(host);

  try {
    const handle = await renderOpsOrderListView(host, {
      doc,
      actor: {
        email: 'tax95@timestravel.vn',
        name: 'KT Thuế Dynamic',
        staffId: 'NV095',
        permissions: { col_BK: true, col_AS: false }
      },
      client: {
        listOrders: async () => ({
          ok: true,
          orders: [
            {
              orderCode: 'TIMESBK3301',
              orderType: 'BOOKING',
              status: 'confirmed',
              guestRepName: 'Khách Công ty A',
              companyName: 'Công ty Du lịch A',
              taxCode: '0100109106',
              primaryServiceName: 'Resort Đà Nẵng',
              bookingDate: '2026-12-01',
              checkIn: '2026-12-10',
              checkOut: '2026-12-12',
              totalReceivable: 12_000_000,
              actualReceived: 12_000_000,
              remainingReceivable: 0,
              paymentSources: ['TK Công ty'],
              paymentSourcesLabel: 'TK Công ty',
              payerNames: ['NGUYEN VAN A'],
              payerNamesLabel: 'NGUYEN VAN A',
              vatStatus: 'requested',
              invoiceRequestId: 'vat_req_3301',
              hasVatRequest: true,
              requestedInvoiceAmount: 12_000_000
            },
            {
              orderCode: 'TIMESBK3302',
              orderType: 'BOOKING',
              status: 'confirmed',
              guestRepName: 'Khách 1-chạm B',
              primaryServiceName: 'Khách sạn B',
              bookingDate: '2026-12-02',
              checkIn: '2026-12-14',
              checkOut: '2026-12-16',
              totalReceivable: 7_500_000,
              actualReceived: 7_500_000,
              remainingReceivable: 0,
              vatStatus: 'issued',
              vatConfirmedAt: '2026-12-20T09:00:00Z',
              invoiceNumber: ''
            },
            {
              orderCode: 'TIMESBK3303',
              orderType: 'RETAIL_SERVICE',
              serviceType: 'ticket',
              status: 'confirmed',
              guestRepName: 'Khách lẻ C',
              primaryServiceName: 'Vé Fansipan',
              bookingDate: '2026-12-03',
              serviceDate: '2026-12-18',
              totalReceivable: 2_000_000,
              actualReceived: 2_000_000,
              remainingReceivable: 0,
              vatStatus: '',
              hasVatRequest: false
            }
          ]
        }),
        exportTaxOrderStatus1Tab: async (filters) => {
          taxExportCalls.push(filters);
          return {
            ok: true,
            sheetName: 'Tình trạng đơn',
            periodLabel: '2026-12',
            fileName: 'TinhTrangDon_Thue_2026_12.xlsx',
            rows: [
              { orderCode: 'TIMESBK3301', totalReceivable: 12_000_000, vatStatusLabel: 'Chờ tiếp nhận' }
            ]
          };
        }
      },
      navigate: (route, p) => navCalls.push({ route, params: p }),
      onToast: () => {}
    });
    await tick(60);

    // Badge placed right next to order code (inside .tt-ol-td-code-row) with exact colors
    const row1 = host.querySelector('tr[data-order-code="TIMESBK3301"]');
    const row2 = host.querySelector('tr[data-order-code="TIMESBK3302"]');
    const row3 = host.querySelector('tr[data-order-code="TIMESBK3303"]');

    const b1 = row1.querySelector('.tt-ol-td-code-row .ops-vat-badge--requested');
    assert.ok(b1, 'Requested VAT badge must sit next to orderCode');
    assert.equal(b1.textContent.trim(), 'VAT');
    assert.ok(b1.style.background.includes('rgb(23, 72, 62)') || b1.style.background.toLowerCase().includes('#17483e'));
    assert.ok(b1.style.color.includes('rgb(255, 255, 255)') || b1.style.color.toLowerCase().includes('#ffffff'));

    const b2 = row2.querySelector('.tt-ol-td-code-row .ops-vat-badge--issued');
    assert.ok(b2, '1-click issued VAT badge (without invoiceNumber) must sit next to orderCode as issued');
    assert.ok(b2.style.color.includes('rgb(220, 38, 38)') || b2.style.color.toLowerCase().includes('#dc2626'));

    assert.equal(row3.querySelector('.ops-vat-badge'), null, 'Unrequested order must show NO VAT badge');

    // Bold Tổng thu khách + verified paymentSources & payerNames rendered
    const totalRecLine = row1.querySelector('[data-tax-total-receivable="1"]');
    assert.ok(totalRecLine && totalRecLine.textContent.includes('Tổng thu khách'));
    assert.equal(totalRecLine.querySelector('.tt-ol-fin-val').style.fontWeight, '800');
    assert.ok(row1.querySelector('[data-tax-payment-sources="1"]').textContent.includes('TK Công ty'));
    assert.ok(row1.querySelector('[data-tax-payer-names="1"]').textContent.includes('NGUYEN VAN A'));

    // Extra tax filters available in Filter panel (without breaking core 9 fields)
    host.querySelector('[data-action="toggle-order-filter"]').click();
    await tick(20);
    assert.ok(host.querySelector('[data-tax-extra-filters="1"]'));
    for (const k of ['vatStatus', 'vatTargetType', 'serviceType', 'branch', 'amountRange']) {
      assert.ok(host.querySelector(`[data-tax-filter-field="${k}"]`), `Missing extra tax filter: ${k}`);
    }

    // Export Excel 1 tab Tình trạng đơn via exportTaxOrderStatus1Tab (no col_AS required)
    host.querySelector('[data-action="toggle-export-menu"]').click();
    await tick(10);
    assert.equal(host.querySelector('[data-action="export-my-orders-gsheet"]').hidden, true, 'Google Sheet export hidden for Tax Accountant');
    host.querySelector('[data-action="export-my-orders-xlsx"]').click();
    await tick(60);
    assert.equal(taxExportCalls.length, 1, 'Must call exportTaxOrderStatus1Tab');
    assert.ok(createdBlob && createdBlob.size > 400, '1-tab Tình trạng đơn .xlsx Blob generated');

    // '...' menu opens single 1-1 VAT record by orderCode & requestId
    row1.querySelector('.tt-ol-more-btn').click();
    await tick(15);
    host.querySelector('[data-menu-action="request-vat"]').click();
    assert.equal(navCalls[navCalls.length - 1].route, 'invoices');
    assert.equal(navCalls[navCalls.length - 1].params.orderCode, 'TIMESBK3301');
    assert.equal(navCalls[navCalls.length - 1].params.requestId, 'vat_req_3301');

    handle.destroy();
  } finally {
    if (win.URL && origCreateObjectURL) win.URL.createObjectURL = origCreateObjectURL;
  }
}));

// ============================================================================
// TC04: OpsOrderDetailInlineEditor — Ticket Qty ("2 vé", NO "1 phòng"),
//       1-1 VAT record & Full Tax Accountant Financial Hiding
// ============================================================================

test('v6.11.51 [TC04] OpsOrderDetailInlineEditor: ticket order shows "2 vé" (not "1 phòng"), VAT opens 1-1 record, Tax Accountant hides all NET/Payable/Profit/NCC', withDom(async (win, doc) => {
  const {
    mountOpsOrderDetailInlineEditor,
    isTicketServiceItem,
    resolveTicketItemQty
  } = await importEsm('src', 'views', 'ops', 'OpsOrderDetailInlineEditor.js');

  const ticketItem = {
    itemId: 'tk_01',
    serviceType: 'ticket',
    supplierName: 'Sun World Fansipan Legend',
    roomTypeName: 'Vé Cáp treo Fansipan Người lớn',
    serviceDate: '2026-12-25',
    quantity: 2,
    roomsCount: 1,
    sellPricePerNight: 800_000,
    netPricePerNight: 650_000
  };
  assert.equal(isTicketServiceItem(ticketItem, { orderType: 'RETAIL_SERVICE' }), true);
  assert.equal(resolveTicketItemQty(ticketItem), 2);

  // 4a. Sales view of ticket order: displays "2 vé" and "800.000 × 2 vé", NEVER "1 phòng", and submits 1-1 VAT by orderCode + requestId
  const vatSubmits = [];
  const actionNavs = [];
  const salesHost = doc.createElement('div');
  doc.body.appendChild(salesHost);

  const salesEd = mountOpsOrderDetailInlineEditor(salesHost, {
    doc,
    mode: 'edit_existing',
    isMobile: false,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, canRequestVatInvoice: true },
    order: {
      orderCode: 'TIMESDVL0202',
      orderType: 'RETAIL_SERVICE',
      status: 'confirmed',
      bookingDate: '2026-12-20',
      guestRepName: 'Khách Sa Pa',
      invoiceRequestId: 'vat_0202',
      totalReceivable: 1_600_000,
      actualReceived: 1_600_000
    },
    items: [ticketItem],
    client: {
      requestVatInvoice: async (payload) => {
        vatSubmits.push(payload);
        return { ok: true, request: { requestId: 'vat_0202', status: 'requested', lockVersion: 1 } };
      }
    },
    onActionNavigate: (action, payload) => actionNavs.push({ action, payload })
  });

  const salesText = salesHost.textContent;
  assert.ok(salesText.includes('2 vé'), 'Ticket order must display "2 vé"');
  assert.ok(salesText.includes('800.000 × 2 vé'), 'Ticket subtotal formula must show "800.000 × 2 vé"');
  assert.equal(salesText.includes('1 phòng'), false, 'Ticket order MUST NOT display "1 phòng"');
  assert.equal(salesHost.querySelector('[data-fin-value="total_receivable"]').textContent, '1.600.000đ');

  // Open inline VAT & click full VAT record button -> passes exact 1-1 orderCode + requestId
  salesHost.querySelector('[data-action="toggle-inline-vat"]').click();
  salesHost.querySelector('[data-action="open-vat-page"]').click();
  assert.equal(actionNavs[actionNavs.length - 1].action, 'vat');
  assert.equal(actionNavs[actionNavs.length - 1].payload.orderCode, 'TIMESDVL0202');
  assert.equal(actionNavs[actionNavs.length - 1].payload.requestId, 'vat_0202');

  salesEd.destroy();

  // 4b. Tax Accountant (col_BK=true, col_AS=false) views Order Detail -> 0 sensitive financial DOM nodes!
  const taxHost = doc.createElement('div');
  doc.body.appendChild(taxHost);
  const taxNavs = [];

  const taxEd = mountOpsOrderDetailInlineEditor(taxHost, {
    doc,
    mode: 'edit_existing',
    isMobile: false,
    actor: {
      email: 'tax99@timestravel.vn',
      staffId: 'NV099',
      permissions: { col_BK: true, col_AS: false }
    },
    order: {
      orderCode: 'TIMESDVL0202',
      orderType: 'RETAIL_SERVICE',
      status: 'confirmed',
      bookingDate: '2026-12-20',
      guestRepName: 'Khách Sa Pa',
      invoiceRequestId: 'vat_0202',
      totalReceivable: 1_600_000,
      actualReceived: 1_600_000,
      actualPaid: 1_300_000
    },
    items: [ticketItem],
    client: {},
    onActionNavigate: (action, payload) => taxNavs.push({ action, payload })
  });

  // Tax Accountant MUST NOT see NET, Payable, ActualPaid, Profit, Supplier Payment, QR, or Save buttons
  for (const hiddenRow of ['total_net', 'total_payable', 'actual_paid', 'remaining_payable', 'order_profit', 'supplier_payment']) {
    assert.equal(taxHost.querySelector(`[data-fin-row="${hiddenRow}"]`), null, `Tax Accountant MUST NOT see fin row: ${hiddenRow}`);
  }
  assert.equal(taxHost.querySelector('[data-inline-field="netPricePerNight"]'), null, 'Tax Accountant MUST NOT see NET input');
  assert.equal(taxHost.querySelector('[data-action="create-qr"]'), null, 'Tax Accountant MUST NOT see Tạo QR');
  assert.equal(taxHost.querySelector('[data-action="save-inline-order"]'), null, 'Tax Accountant MUST NOT see Save button');
  assert.ok(taxHost.querySelector('[data-fin-row="total_receivable"]'), 'Tax Accountant sees Tổng thu khách');

  // Clicking Hồ sơ VAT opens exact 1-1 record in tax_queue
  taxHost.querySelector('[data-action="open-vat-page"]').click();
  assert.equal(taxNavs[0].action, 'vat');
  assert.equal(taxNavs[0].payload.orderCode, 'TIMESDVL0202');
  assert.equal(taxNavs[0].payload.requestId, 'vat_0202');
  assert.equal(taxNavs[0].payload.mode, 'tax_queue');

  taxEd.destroy();
}));

// ============================================================================
// TC05: Policy Hygiene — 0 Emoji Unicode, 0 External CDN, 0 Hardcoded NV006
// ============================================================================

test('v6.11.51 [TC05] Hygiene: 0 Unicode Emoji, 0 External CDN & 0 hardcoded staffId === NV006/NV007 in logic', () => {
  const files = [
    'src/views/ops/OpsWorkspaceApp.js',
    'src/views/ops/OpsRoleDashboardV696View.js',
    'src/views/ops/OpsOrderListView.js',
    'src/views/ops/OpsOrderDetailInlineEditor.js',
    'tests/v696_dashboard_5roles_ui.test.cjs',
    'tests/v61151_t33_b1_tax_shell.test.cjs'
  ];
  for (const rel of files) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN found in ${rel}`);
    if (rel.startsWith('src/')) {
      assert.equal(/staffId\s*===?\s*['"]NV006['"]/.test(src), false, `Hardcoded staffId === 'NV006' found in ${rel}`);
      assert.equal(/staffId\s*===?\s*['"]NV007['"]/.test(src), false, `Hardcoded staffId === 'NV007' found in ${rel}`);
    }
  }
});
