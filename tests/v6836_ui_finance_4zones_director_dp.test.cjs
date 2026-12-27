'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

test('v6.8.36 [TC01] Finance Hub 4 top zones (#21): Đối soát embeds Hóa đơn VAT & legacy section=invoices alias works', async () => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');

  assert.equal(hubMod.FINANCE_HUB_4_ZONES.length, 4);
  assert.deepEqual(
    hubMod.FINANCE_HUB_4_ZONES.map((z) => z.label),
    ['Đối soát', 'Công nợ', 'Lương & hoa hồng', 'Báo cáo']
  );

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);

  const mockClient = {
    getFinanceHubSummary: async () => ({
      summary: { pendingReceiptsCount: 2, pendingVatCount: 3, overdueDebtCount: 1, pendingCommissionCount: 4 }
    }),
    getQrStaffPointsSummary: async () => ({ rows: [], totals: { qrPointsTotal: 0 }, mbAutoReceiptLiveEnabled: false }),
    listInvoices: async () => ({ requests: [] }),
    listVouchers: async () => ({ vouchers: [] }),
    listBankTransactions: async () => ({ transactions: [] }),
    listOrders: async () => ({ orders: [] }),
    listFundLedgers: async () => ({ ledgers: [] }),
    listReconcileReviewQueue: async () => ({ items: [] })
  };

  const cleanup = await hubMod.mountOpsFinanceHubView(host, {
    doc: win.document,
    actor: { email: 'ketoan@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: mockClient
  });

  // Exactly 4 top-level finance zones (NO 5th top-level zone!)
  const zones = host.querySelectorAll('[data-finance-zone]');
  assert.equal(zones.length, 4, 'Must render exactly 4 top-level finance zones');
  assert.equal(host.querySelectorAll('.ops-fin-m1-card').length, 4, 'Must render exactly 4 top-level zone cards');
  assert.equal(host.querySelector('[data-finance-zones-count="4"]') !== null, true);

  // Hóa đơn VAT is embedded inside Đối soát (zone 1)
  const reconcileZone = host.querySelector('[data-finance-zone="reconcile"]');
  assert.ok(reconcileZone);
  assert.ok(reconcileZone.querySelector('[data-finance-subtab="vat_invoices"]'), 'Hóa đơn VAT shortcut must live inside Đối soát');
  cleanup();

  // Legacy section='invoices' automatically opens Đối soát -> Hóa đơn VAT (OpsInvoiceView mounted inside Đối soát)
  const hostInv = win.document.createElement('div');
  win.document.body.appendChild(hostInv);
  const cleanupInv = await hubMod.mountOpsFinanceHubView(hostInv, {
    doc: win.document,
    actor: { email: 'ketoan@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: mockClient
  }, { section: 'invoices' });

  const subHost = hostInv.querySelector('[data-active-zone="reconcile"][data-active-subtab="vat_invoices"]');
  assert.ok(subHost, 'Legacy section=invoices must mount inside Đối soát -> vat_invoices');
  assert.equal(hostInv.querySelectorAll('[data-zone-nav-btn]').length, 4, 'Zone switcher stays strictly 4 zones');
  assert.ok(hostInv.textContent.includes('Hóa đơn VAT') || hostInv.textContent.includes('VAT'));

  cleanupInv();
  await win.happyDOM.close();
});

test('v6.8.36 [TC02] Công nợ Giám đốc (#19, #22): Accountant & Founder only (hidden from Sales/CTV), opening balance 01/01/2027 & no delete-history', async () => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');

  assert.equal(hubMod.canViewDirectorDebtUi({ isStrictAccountant: true, staffRole: 'ops_accountant' }), true);
  assert.equal(hubMod.canViewDirectorDebtUi({ isSuperAdmin: true, staffRole: 'founder' }), true);
  assert.equal(hubMod.canViewDirectorDebtUi({ isFounderViewer: true }), true);
  assert.equal(hubMod.canViewDirectorDebtUi({ staffRole: 'sales', role: 'sales' }), false);
  assert.equal(hubMod.canViewDirectorDebtUi({ staffRole: 'ctv', role: 'ctv' }), false);
  assert.equal(hubMod.canViewDirectorDebtUi({ staffRole: 'manager', role: 'manager' }), false);
  assert.equal(hubMod.canViewDirectorDebtUi(null), false);

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });

  // 1) Sales cannot see Công nợ Giám đốc even if requesting subTab='director_debt' directly
  const hostSales = win.document.createElement('div');
  win.document.body.appendChild(hostSales);
  const cSales = await hubMod.mountOpsFinanceHubView(hostSales, {
    doc: win.document,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', role: 'sales', canSeeActualPaid: false },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {
      listVouchers: async () => ({ vouchers: [] }),
      listBankTransactions: async () => ({ transactions: [] }),
      listOrders: async () => ({ orders: [] }),
      listFundLedgers: async () => ({ ledgers: [] }),
      listReconcileReviewQueue: async () => ({ items: [] })
    }
  }, { section: 'debts', subTab: 'director_debt' });

  assert.equal(hostSales.querySelector('[data-director-debt-panel="true"]'), null, 'Sales must NEVER see Director Debt panel');
  assert.equal(hostSales.querySelector('[data-zone-subtab="director_debt"]'), null, 'Sales must NEVER see Director Debt sub-tab');
  cSales();

  // 2) Founder sees Mai Khánh Linh & Phạm Quang Huy, opening balance modal, Thêm/Ẩn đối tượng, ZERO delete-history button
  const openingCalls = [];
  const partyCalls = [];
  const hostFounder = win.document.createElement('div');
  win.document.body.appendChild(hostFounder);
  const cFounder = await hubMod.mountOpsFinanceHubView(hostFounder, {
    doc: win.document,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, isFounderViewer: true, staffRole: 'founder' },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {
      listDirectorDebt: async () => ({
        parties: [
          { partyName: 'Mai Khánh Linh', active: true, openingBalance: 0, openingStatus: 'VERIFIED', totalPrincipalIn: 5000000, totalPrincipalOut: 2000000, closingPrincipalBalance: 3000000, totalInterestIn: 0, totalInterestOut: 0 },
          { partyName: 'Phạm Quang Huy', active: true, openingBalance: 1000000, openingStatus: 'PENDING_VERIFICATION', totalPrincipalIn: 0, totalPrincipalOut: 0, closingPrincipalBalance: 1000000, totalInterestIn: 0, totalInterestOut: 0 }
        ]
      }),
      setDirectorOpeningBalance: async (payload) => { openingCalls.push(payload); return { ok: true }; },
      manageDirectorParty: async (payload) => { partyCalls.push(payload); return { ok: true }; }
    }
  }, { section: 'debts', subTab: 'director_debt' });

  assert.ok(hostFounder.querySelector('[data-director-debt-panel="true"]'));
  assert.ok(hostFounder.querySelector('[data-director-party-card="Mai Khánh Linh"]'));
  assert.ok(hostFounder.querySelector('[data-director-party-card="Phạm Quang Huy"]'));
  assert.ok(hostFounder.querySelector('[data-director-debt-migration-note="true"]').textContent.includes('Công nợ Linh Huy'));
  assert.ok(hostFounder.textContent.includes('Đã xác minh'));
  assert.ok(hostFounder.textContent.includes('Chờ xác minh'));
  assert.ok(hostFounder.querySelector('[data-founder-manage-director-party="true"]'));
  assert.equal(hostFounder.textContent.includes('Xóa lịch sử'), false, 'Must NEVER have a delete-history button');

  // Open Opening Balance 01/01/2027 modal and verify zero fake cash tx notice
  const openBalBtn = hostFounder.querySelector('[data-action="open-director-opening-balance"]');
  assert.ok(openBalBtn);
  openBalBtn.click();
  const modal = win.document.querySelector('[data-director-opening-modal="true"]');
  assert.ok(modal, 'Opening balance modal must open');
  assert.ok(modal.querySelector('[data-zero-fake-cash-notice="true"]').textContent.includes('KHÔNG sinh phiếu thu/chi tiền mặt giả'));

  // Add a new director party via Founder control
  const addInp = hostFounder.querySelector('[data-field="new-director-party-name"]');
  addInp.value = 'Trần Quốc Bảo';
  hostFounder.querySelector('[data-action="add-director-party"]').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(partyCalls.length, 1);
  assert.equal(partyCalls[0].operation, 'add');
  assert.equal(partyCalls[0].partyName, 'Trần Quốc Bảo');

  cFounder();
  await win.happyDOM.close();
});

test('v6.8.36 [TC03] Báo cáo zone is strictly read-only (5 DP codes + 7x5 Report 2027 + Lan Anh banner) & Lương/hoa hồng multi-period helper', async () => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });

  // 1) Báo cáo zone: strictly read-only, 0 <form>, 0 data-entry inputs, 5 DP codes, 7x5 skeleton + Lan Anh banner
  const hostRep = win.document.createElement('div');
  win.document.body.appendChild(hostRep);
  const cRep = await hubMod.mountOpsFinanceHubView(hostRep, {
    doc: win.document,
    actor: { email: 'ketoan@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {
      listReserveFunds: async () => ({
        items: [
          { code: 'DP-DULICH', label: 'Du lịch nhân sự', budgetConfigured: false, plannedBudget: 0, actualIn: 0, actualOut: 0, remainingBudget: 0 },
          { code: 'DP-YEP', label: 'YEP / tổng kết năm', budgetConfigured: false, plannedBudget: 0, actualIn: 0, actualOut: 0, remainingBudget: 0 },
          { code: 'DP-THUONG', label: 'Thưởng dự kiến', budgetConfigured: false, plannedBudget: 0, actualIn: 0, actualOut: 0, remainingBudget: 0 },
          { code: 'DP-PHUCLOI', label: 'Phúc lợi nhân sự', budgetConfigured: false, plannedBudget: 0, actualIn: 0, actualOut: 0, remainingBudget: 0 },
          { code: 'DP-KHAC', label: 'Dự phòng khác', budgetConfigured: false, plannedBudget: 0, actualIn: 0, actualOut: 0, remainingBudget: 0 }
        ]
      }),
      getReport2027SevenGroups: async () => ({ formulaPendingLanAnh: true, bannerText: 'Chờ Lan Anh xác nhận công thức chính thức', groups: [] })
    }
  }, { section: 'reports', subTab: 'report_2027_dp' });

  const roWrap = hostRep.querySelector('[data-reports-readonly="true"]');
  assert.ok(roWrap);
  assert.equal(roWrap.querySelectorAll('form').length, 0, 'Reports zone must have ZERO forms');
  assert.equal(roWrap.querySelectorAll('input, textarea, select').length, 0, 'Reports zone must have ZERO data-entry inputs');

  for (const dpCode of ['DP-DULICH', 'DP-YEP', 'DP-THUONG', 'DP-PHUCLOI', 'DP-KHAC']) {
    assert.ok(hostRep.querySelector(`[data-dp-code="${dpCode}"]`), `Missing reserve fund row ${dpCode}`);
  }
  assert.ok(hostRep.querySelector('[data-reserve-design="m02-03-04"]'), 'Reserve fund panel must render M02-03/M02-04 layout');
  assert.equal(hostRep.querySelectorAll('[data-reserve-kpi]').length, 4, 'Must render 4 compact KPI summary cards');
  assert.ok(hostRep.textContent.includes('Chưa đặt ngân sách'), 'Unconfigured funds must show Chưa đặt ngân sách');
  assert.equal(hostRep.textContent.includes('DP-DULICH'), false, 'UI text must NOT expose technical DP-* codes');
  assert.equal(hostRep.textContent.includes('Cột AJ'), false, 'UI text must NOT expose Cột AJ');
  assert.equal(hostRep.textContent.includes('0 chi phí ảo'), false, 'UI text must NOT expose 0 chi phí ảo');
  assert.equal(hostRep.textContent.includes('Thực thu quỹ'), false, 'UI text must NOT expose Thực thu quỹ');
  assert.ok(hostRep.querySelector('[data-lan-anh-formula-banner="true"]').textContent.includes('Chờ Lan Anh xác nhận công thức chính thức'));
  assert.equal(hostRep.querySelectorAll('[data-report-col]').length, 5, 'Must render 5 office/total columns');
  assert.equal(hostRep.querySelectorAll('[data-report-group]').length, 7, 'Must render 7 report groups');
  cRep();

  // 2) Lương & hoa hồng -> Multi-period cost allocation helper (#23)
  const hostPay = win.document.createElement('div');
  win.document.body.appendChild(hostPay);
  const cPay = await hubMod.mountOpsFinanceHubView(hostPay, {
    doc: win.document,
    actor: { email: 'ketoan@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {}
  }, { section: 'payroll_commissions', subTab: 'payroll_multi_period' });

  assert.ok(hostPay.querySelector('[data-multi-period-cost-panel="true"]'));
  assert.ok(hostPay.querySelector('[data-multi-period-preset="sms_12"]'));
  assert.ok(hostPay.querySelector('[data-multi-period-schedule="true"]').textContent.includes('12 kỳ'));
  cPay();

  await win.happyDOM.close();
});

test('v6.8.36 [TC04] OpsReconcileView Mục 23.1: 30 categories direction filter, multi-code preview, 5k/10k pagination + 80% warn, 2-way sync, closed-period adj & Linh Huy migration', async () => {
  const schemaMod = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  const recMod = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');

  // Exact parity between UI 30 categories and opsFinanceSchema.js RECONCILE_2027_CATEGORIES_30
  assert.equal(recMod.RECONCILE_2027_CATEGORIES_30_UI.length, 30);
  assert.deepEqual(
    recMod.RECONCILE_2027_CATEGORIES_30_UI.map((c) => ({ id: c.id, label: c.label, directions: [...c.directions] })),
    schemaMod.RECONCILE_2027_CATEGORIES_30.map((c) => ({ id: c.id, label: c.label, directions: [...c.directions] }))
  );

  // Direction validation detects mismatch
  const badDir = recMod.validateCategory30DirectionUi('THANH_TOAN_NCC', 'IN');
  assert.equal(badDir.ok, false);
  assert.equal(badDir.rowColor, 'red');
  assert.ok(badDir.warningText.includes('Cảnh báo sai chiều'));

  const okDir = recMod.validateCategory30DirectionUi('HOAN_UNG', 'IN');
  assert.equal(okDir.ok, true);

  // Local multi-code parser handles :, =, newline, ; and surplus
  const parsedMulti = recMod.parseMultiCodeAllocationLocal('TIMESBK01: 3.000.000; TIMESBK02 = 4.000.000', 8000000);
  assert.equal(parsedMulti.ok, true);
  assert.equal(parsedMulti.allocations.length, 2);
  assert.equal(parsedMulti.allocatedTotal, 7000000);
  assert.equal(parsedMulti.surplusToPendingVnd, 1000000);

  // Legacy Linh Huy migration helper
  const mig = recMod.normalizeLegacyDirectorDebtLabel('Công nợ Linh Huy');
  assert.equal(mig.label, 'Công nợ Giám đốc');
  assert.equal(mig.isLegacyMigrated, true);

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const previewCalls = [];
  const syncCalls = [];
  const adjCreateCalls = [];
  const adjApproveCalls = [];

  const mockRows = [
    { txId: 'GD2701', gdCode: 'GD2701', txDate: '2027-01-05', direction: 'IN', amount: 8000000, accountGroup: 'COMPANY_BANK', confirmedCodeCell: 'TIMESBK01: 8000000', suggestedCode: 'TIMESBK01', category30: 'HOAN_UNG', note: 'Khớp đủ', reviewStatus: 'OK', allocationControl: 'MATCHED', rowColor: 'green', sheetRowIndex: 12 },
    { txId: 'GD2702', gdCode: 'GD2702', txDate: '2027-01-06', direction: 'IN', amount: 5000000, accountGroup: 'PL_ACCOUNT', confirmedCodeCell: '', suggestedCode: 'TIMESBK02', category30: 'THANH_TOAN_NCC', note: 'Sai chiều', reviewStatus: 'ERR', allocationControl: 'MISMATCH', rowColor: 'red', sheetRowIndex: 13 }
  ];

  const baseClient = {
    listVouchers: async () => ({ vouchers: [] }),
    listBankTransactions: async () => ({ transactions: [] }),
    listOrders: async () => ({ orders: [] }),
    listFundLedgers: async () => ({
      ledgers: [{ fundLabel: 'Công nợ Linh Huy', direction: 'OUT', amount: 2500000, txDate: '2026-12-20', description: 'Lịch sử 2026' }]
    }),
    listReconcileReviewQueue: async () => ({ items: [] }),
    listReconcileTransactionsPaginated: async ({ page = 1, pageSize = 50 }) => ({
      rows: mockRows,
      totalRows: 4200,
      combinedTotalRows: 10005,
      page,
      pageSize
    }),
    previewMultiCodeAllocation: async (payload) => {
      previewCalls.push(payload);
      return {
        ok: true,
        allocations: [{ orderCode: 'TIMESBK0127', amountVnd: 3000000 }, { orderCode: 'TIMESBK0128', amountVnd: 4000000 }],
        allocatedTotal: 7000000,
        surplusToPendingVnd: 1000000,
        rowColor: 'white'
      };
    },
    syncReconcile2027SheetRow: async (payload) => { syncCalls.push(payload); return { ok: true }; },
    createPeriodAdjustment: async (payload) => { adjCreateCalls.push(payload); return { ok: true, adjustmentId: 'PADJ_01' }; },
    approvePeriodAdjustment: async (payload) => { adjApproveCalls.push(payload); return { ok: true }; }
  };

  // Mount as strict Accountant on RECONCILE_2027 tab
  const hostAcc = win.document.createElement('div');
  win.document.body.appendChild(hostAcc);
  const cAcc = await recMod.renderOpsReconcileView(hostAcc, {
    doc: win.document,
    actor: { email: 'ketoan@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: baseClient
  }, { mode: 'thuchi', tab: 'RECONCILE_2027' });

  // Column badges L/M/N/O, W/X/Y/Z, AF/AG/AI/AJ present
  const badges = hostAcc.querySelector('[data-reconcile-v23-1-badges="true"]');
  assert.ok(badges);
  assert.ok(badges.textContent.includes('L (Xác nhận)'));
  assert.ok(badges.textContent.includes('W (Xác nhận)'));
  assert.ok(badges.textContent.includes('AF (Soát mã)'));
  assert.ok(badges.textContent.includes('AJ (Quỹ DP)'));

  // Pagination & 80% warning banner (4,200 / 5,000 rows & 10,005 combined)
  assert.ok(hostAcc.querySelector('[data-reconcile-capacity-80-banner="true"]'), '80% warning banner must show for 4200 rows');
  assert.equal(hostAcc.querySelector('[data-pagination-label="true"]').textContent.trim(), 'Trang 1 / 84');
  assert.ok(hostAcc.textContent.includes('10.005'));

  // Row color styling
  assert.equal(hostAcc.querySelector('[data-reconcile-row-id="GD2701"]').getAttribute('data-row-color'), 'green');
  assert.equal(hostAcc.querySelector('[data-reconcile-row-id="GD2702"]').getAttribute('data-row-color'), 'red');

  // Multi-code preview button calls opsClient.previewMultiCodeAllocation & shows surplus in Phiếu thu/chi chờ
  hostAcc.querySelector('[data-action="run-multi-code-preview"]').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(previewCalls.length, 1);
  const pvRes = hostAcc.querySelector('[data-multi-code-preview-result="true"]');
  assert.ok(pvRes);
  assert.ok(pvRes.textContent.includes('Phiếu thu/chi chờ'));

  // 2-way Sheet sync button enabled for Accountant and calls syncReconcile2027SheetRow
  const syncBtnAcc = hostAcc.querySelector('[data-action="sync-reconcile-2027-sheet-row"]');
  assert.equal(syncBtnAcc.disabled, false);
  syncBtnAcc.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(syncCalls.length, 1);
  assert.equal(syncCalls[0].txId, 'GD2701');

  // Closed-period adjustment creation by Accountant
  hostAcc.querySelector('[data-field="adj-amount"]').value = '500000';
  hostAcc.querySelector('[data-field="adj-reason"]').value = 'Điều chỉnh phí ngân hàng kỳ 2027-01';
  hostAcc.querySelector('[data-closed-period-adjustment-panel="true"] form').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(adjCreateCalls.length, 1);

  // Switch to FUND_LEDGER: legacy 'Công nợ Linh Huy' is displayed as 'Công nợ Giám đốc' with link badge
  hostAcc.querySelector('[data-thuchi-tool="FUND_LEDGER"]').click();
  assert.ok(hostAcc.querySelector('[data-legacy-director-debt-link="true"]'), 'Legacy Linh Huy ledger must show link to Công nợ Giám đốc');
  assert.equal(hostAcc.querySelector('[data-panel="fund-ledgers"]').textContent.includes('Công nợ Linh Huy'), false, 'Legacy label must be replaced with Công nợ Giám đốc');
  cAcc();

  // Mount as Read-Only Persona: 2-way Sheet Sync button MUST be disabled!
  const hostRo = win.document.createElement('div');
  win.document.body.appendChild(hostRo);
  const cRo = await recMod.renderOpsReconcileView(hostRo, {
    doc: win.document,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, pilotPersonaActive: true, isPersonaReadOnly: true, canSeeActualPaid: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: baseClient
  }, { mode: 'thuchi', tab: 'RECONCILE_2027' });
  const syncBtnRo = hostRo.querySelector('[data-action="sync-reconcile-2027-sheet-row"]');
  assert.equal(syncBtnRo.disabled, true, '2-way Sheet sync must be disabled for read-only persona');
  cRo();

  // Mount as real Founder with pending periodAdjustment: can approve via approvePeriodAdjustment
  const hostFounder = win.document.createElement('div');
  win.document.body.appendChild(hostFounder);
  const cF = await recMod.renderOpsReconcileView(hostFounder, {
    doc: win.document,
    actor: { email: 'founder@timestravel.vn', isSuperAdmin: true, isFounderViewer: true, canSeeActualPaid: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: baseClient
  }, {
    mode: 'thuchi',
    tab: 'RECONCILE_2027',
    periodAdjustments: [{ adjustmentId: 'PADJ_99', closedPeriodKey: '2027-01', openPeriodKey: '2027-02', amount: 500000, reason: 'Chênh lệch phí NH', status: 'pending_founder_approval' }]
  });
  const apprBtn = hostFounder.querySelector('[data-action="approve-period-adjustment"]');
  assert.ok(apprBtn);
  apprBtn.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(adjApproveCalls.length, 1);
  assert.equal(adjApproveCalls[0].adjustmentId, 'PADJ_99');
  cF();

  await win.happyDOM.close();
});

test('v6.8.36 [TC05] OpsFinanceDrawer: 4 sources + separated offset, QR/CTV strict TK Công ty lock, 30 categories & full 2027 multi-period expense fields', async () => {
  const drawerMod = await importEsm('src', 'views', 'ops', 'OpsFinanceDrawer.js');
  assert.equal(drawerMod.DRAWER_REAL_SOURCES_4.length, 4);
  assert.equal(drawerMod.DRAWER_OFFSET_SOURCE.value, 'SUPPLIER_FUND_OFFSET');
  assert.equal(drawerMod.DRAWER_CATEGORIES_30.length, 30);

  const inCats = drawerMod.filterDrawerCategories30ByDirection('IN');
  const outCats = drawerMod.filterDrawerCategories30ByDirection('OUT');
  assert.ok(inCats.every((c) => c.directions.includes('IN')));
  assert.ok(outCats.every((c) => c.directions.includes('OUT')));
  assert.equal(inCats.some((c) => c.id === 'THANH_TOAN_NCC'), false, 'OUT-only category must not appear in IN dropdown');
  assert.equal(outCats.some((c) => c.id === 'HOAN_UNG'), false, 'IN-only category must not appear in OUT dropdown');

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const createdVouchers = [];

  // 1) Drawer PT form for CTV order strictly locks source to COMPANY_BANK
  const root1 = win.document.createElement('div');
  win.document.body.appendChild(root1);
  const drawer = drawerMod.openOpsFinanceDrawer(
    { orderCode: 'TIMESBK7701', isCtvOrder: true, ctvId: 'CTV0001', totalReceivable: 5000000, actualReceived: 0, remainingReceivable: 5000000 },
    {
      doc: win.document,
      actor: { email: 'ketoan@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
      bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
      client: {
        listVouchers: async () => ({ vouchers: [] }),
        createVoucher: async (p) => { createdVouchers.push(p); return { ok: true }; }
      }
    },
    root1
  );
  await new Promise((r) => setTimeout(r, 10));
  const addPtBtn = Array.from(root1.querySelectorAll('button')).find((b) => b.textContent.includes('Lập phiếu thu'));
  assert.ok(addPtBtn);
  addPtBtn.click();

  const srcSel = root1.querySelector('[data-field="drawer-account-group"]');
  assert.ok(srcSel);
  assert.equal(srcSel.options.length, 1, 'CTV/QR order PT must restrict source strictly to TK Công ty');
  assert.equal(srcSel.value, 'COMPANY_BANK');
  drawer.close();

  // 2) Operating expense form has full 2027 expense fields + multi-period allocation inputs
  const hostOpex = win.document.createElement('div');
  win.document.body.appendChild(hostOpex);
  const cOpex = await drawerMod.renderOpsFinanceVouchersView(hostOpex, {
    doc: win.document,
    actor: { email: 'ketoan@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {
      listVouchers: async () => ({ vouchers: [], closures: [], summary: {} }),
      createVoucher: async (p) => { createdVouchers.push(p); return { ok: true }; }
    }
  }, { focusOpex: true });

  const form = hostOpex.querySelector('[data-opex-create-form="true"]');
  assert.ok(form);
  assert.ok(form.querySelector('[data-field="document-date"]'));
  assert.ok(form.querySelector('[data-field="payment-date"]'));
  assert.ok(form.querySelector('[data-field="benefit-month"]'));
  assert.ok(form.querySelector('[data-field="office-code"]'));
  assert.ok(form.querySelector('[data-field="receiver-name"]'));
  assert.ok(form.querySelector('[data-field="allocation-periods"]'));
  assert.ok(form.querySelector('[data-field="allocation-start-month"]'));
  assert.equal(form.querySelectorAll('[data-field="opex-account-group"] optgroup').length, 2, 'Must separate 4 real sources and offset source in optgroups');

  cOpex();
  await win.happyDOM.close();
});

test('v6.8.36 [TC06] Zero Unicode Emoji & Zero External CDN across all owned UI & test files', () => {
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'src/views/ops/OpsFinanceHubView.js',
    'src/views/ops/OpsReconcileView.js',
    'src/views/ops/OpsFinanceDrawer.js',
    'tests/v6836_ui_finance_4zones_director_dp.test.cjs'
  ]) {
    const src = read(rel);
    assert.equal(emojiRe.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
