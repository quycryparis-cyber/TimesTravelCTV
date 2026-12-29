'use strict';

/**
 * Times Travel CTV v6.11.46 (Thẻ 32 Prompt 1/3 — w1-dashboard-kpi-ui)
 * Happy DOM & Hygiene Verification Suite for #3 (M03), #5 (M05), #7 (M07 Mẫu 4), #8 (M08):
 *   TC01: OpsCommissionView.js — 0 hardcode NV007, 4-gate dynamic 01/2027 VPĐN (6 Sales),
 *         independent Manager block (NV013), "Chưa giao KPI" (never 0, excluded from rate denominator),
 *         excludedConflictStaff mild warning (NV021), and clear-to-null support.
 *   TC02: OpsCommissionView.js — 2-way Row 68 col E conflict dialog (409 KPI_SHEET_CONFLICT with
 *         per-staff overwrite Web vs keep Sheet choices) + pending_writeback banner & retry button.
 *   TC03: OpsDashboardView.js — debtScopeNote on specific fund account filter (Mẫu 6 & Smart Dashboard),
 *         dataTruncatedWarning banner, and strict 0-DOM real-Founder-only "Xem dữ liệu TEST" toggle
 *         + setTestDataFlag via ctx.opsClient.setTestDataFlag.
 *   TC04: OpsReconcileView.js — M07 Mẫu 4 (IMG_09 Mobile 390px & IMG_10 Desktop 1280px) 2-card detail
 *         layout on PC tab (Đã chi / Chờ chuyển / Chi một phần / Lệch đối soát, Mở file Đối soát 2027,
 *         Xem chứng từ modal, Xem giao dịch sao kê modal, status filter).
 *   TC05: Hygiene — 0 Unicode Emoji, 0 External CDN, 0 CTV bundle imports across all owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const settle = (ms = 45) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

function makeDomEnv(width = 1280, height = 900) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
  win.innerWidth = width;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);
  return { win, doc, root, host };
}

function make4GateKpiFixture() {
  const salesKpiRows = [
    { staffId: 'NV011', staffName: 'Điều hành 11', branchCode: 'VPĐN', branchLabel: 'VP Đà Nẵng', role: 'tour_operator', kpiTargetVnd: 50_000_000, eligibleProfitVnd: 55_000_000, projectedProfitVnd: 55_000_000, kpiPct: 110, sheetSyncState: 'synced', lastSyncedSheetTargetVnd: 50_000_000 },
    { staffId: 'NV012', staffName: 'Sales 12', branchCode: 'VPĐN', branchLabel: 'VP Đà Nẵng', role: 'sales', kpiTargetVnd: 60_000_000, eligibleProfitVnd: 60_000_000, projectedProfitVnd: 60_000_000, kpiPct: 100, sheetSyncState: 'synced', lastSyncedSheetTargetVnd: 60_000_000 },
    { staffId: 'NV014', staffName: 'Sales 14', branchCode: 'VPĐN', branchLabel: 'VP Đà Nẵng', role: 'sales', kpiTargetVnd: 70_000_000, eligibleProfitVnd: 68_000_000, projectedProfitVnd: 72_000_000, kpiPct: 97.1, sheetSyncState: 'synced', lastSyncedSheetTargetVnd: 70_000_000 },
    { staffId: 'NV016', staffName: 'Sales 16', branchCode: 'VPĐN', branchLabel: 'VP Đà Nẵng', role: 'sales', kpiTargetVnd: 80_000_000, eligibleProfitVnd: 64_000_000, projectedProfitVnd: 64_000_000, kpiPct: 80, sheetSyncState: 'synced', lastSyncedSheetTargetVnd: 80_000_000 },
    { staffId: 'NV017', staffName: 'Sales 17', branchCode: 'VPĐN', branchLabel: 'VP Đà Nẵng', role: 'sales', kpiTargetVnd: null, eligibleProfitVnd: 35_000_000, projectedProfitVnd: 35_000_000, kpiPct: null, sheetSyncState: 'unassigned', lastSyncedSheetTargetVnd: null },
    { staffId: 'NV018', staffName: 'Sales 18', branchCode: 'VPĐN', branchLabel: 'VP Đà Nẵng', role: 'sales', kpiTargetVnd: 40_000_000, eligibleProfitVnd: 53_000_000, projectedProfitVnd: 53_000_000, kpiPct: 132.5, sheetSyncState: 'synced', lastSyncedSheetTargetVnd: 40_000_000 }
  ];
  const managerKpiRows = [
    {
      staffId: 'NV013',
      staffName: 'Kiều Giang',
      branchCode: 'VPĐN',
      branchLabel: 'VP Đà Nẵng',
      role: 'manager',
      isBranchManager: true,
      kpiTargetVnd: null,
      eligibleProfitVnd: 20_000_000,
      projectedProfitVnd: 20_000_000,
      kpiPct: null,
      sheetSyncState: 'unassigned',
      lastSyncedSheetTargetVnd: null
    }
  ];
  const excludedConflictStaff = [
    { staffId: 'NV021', staffName: 'Nhân sự Lệch Tab 21', gate: 2, reason: 'CROSS_TAB_STATUS_CONFLICT' }
  ];
  return {
    ok: true,
    ym: '2027-01',
    branchCode: 'VPĐN',
    salesKpiRows,
    managerKpiRows,
    excludedConflictStaff,
    pagination: { page: 1, pageSize: 10, totalItems: 6, totalPages: 1 }
  };
}

test('T32 [TC01] OpsCommissionView: 0 hardcode NV007 KPI filter, 6 VPĐN Sales rows, independent Manager NV013, Chưa giao KPI excluded from denominator, excludedConflictStaff warning & clear-to-null', async () => {
  const commSrc = readRepo('src/views/ops/OpsCommissionView.js');
  // Verify hardcoded NV007 KPI filtering is completely gone
  assert.equal(commSrc.includes('Do NOT default-assign KPI targets to NV007'), false);
  assert.equal(
    /if\s*\(\s*String\((?:r|pr)\.staffId[\s\S]{0,60}===\s*'NV007'\s*\)\s*(?:continue|return false)/.test(commSrc),
    false,
    'Hardcoded NV007 KPI target filtering MUST be completely removed'
  );

  const { renderOpsCommissionView } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');
  const fixture = make4GateKpiFixture();
  const savedPayloads = [];
  const env = makeDomEnv(1280);

  const cleanup = await renderOpsCommissionView(env.host, {
    doc: env.doc,
    rootEl: env.root,
    actor: { email: 'book.timestravel@gmail.com', staffId: 'NV001', staffRole: 'super_admin', isSuperAdmin: true, isFounder: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: { commission2027LiveEnabled: false } } },
    client: {
      listKpiTargets: async () => fixture,
      getKpiReport: async () => fixture,
      getMonthlyCommissionBoard: async () => ({ ok: true, ym: '2027-01', rows: [], staffDirectory: [] }),
      getCommissionPolicies: async () => ({ ok: true, policies: [] }),
      saveKpiTargets: async (payload) => {
        savedPayloads.push(payload);
        return { ok: true, ym: payload.ym, sheetSyncState: 'synced' };
      }
    },
    onToast: () => {}
  }, { ym: '2027-01', branchCode: 'VPĐN' });
  await settle(60);

  // 1) KPI Board: exact 6 Sales rows (NV011, NV012, NV014, NV016, NV017, NV018), zero NV013 or NV021
  const salesRows = Array.from(env.host.querySelectorAll('[data-kpi-staff-table="true"] tbody tr[data-kpi-staff-row]'));
  assert.deepEqual(
    salesRows.map((tr) => tr.getAttribute('data-kpi-staff-row')),
    ['NV011', 'NV012', 'NV014', 'NV016', 'NV017', 'NV018']
  );

  // NV017 has kpiTargetVnd=null -> shows "Chưa giao KPI" badge (NEVER 0) and excluded from denominator
  // Assigned targets sum = 50 + 60 + 70 + 80 + 40 = 300M; assigned eligible = 55 + 60 + 68 + 64 + 53 = 300M -> 100% (if NV017's 35M were included it would be 111.7%!)
  const nv017Row = env.host.querySelector('tr[data-kpi-staff-row="NV017"]');
  assert.ok(nv017Row.querySelector('[data-kpi-unassigned-label="true"]'));
  assert.equal(nv017Row.querySelector('[data-kpi-unassigned-label="true"]').textContent.trim(), 'Chưa giao KPI');
  const pctCard = env.host.querySelector('[data-kpi-summary-card="pct"]');
  assert.ok(pctCard.textContent.includes('100%'), 'Unassigned NV017 profit MUST NOT skew Sales KPI overall % denominator/numerator');

  // 2) Independent Manager / Sales Manager block renders NV013 with Chưa giao KPI (NOT 0)
  const mgrSec = env.host.querySelector('[data-kpi-manager-section="true"]');
  assert.ok(mgrSec, 'Independent Manager section must render below Sales KPI');
  const mgrRow = mgrSec.querySelector('[data-kpi-manager-row="NV013"]');
  assert.ok(mgrRow);
  assert.ok(mgrRow.textContent.includes('Kiều Giang'));
  assert.ok(mgrRow.textContent.includes('Chưa giao KPI'));

  // 3) Mild warning for excludedConflictStaff (NV021)
  const conflictBox = env.host.querySelector('[data-kpi-conflict-staff-warning="true"]');
  assert.ok(conflictBox, 'excludedConflictStaff warning must render');
  assert.ok(conflictBox.textContent.includes('NV021'));

  // 4) Switch to Setup -> Chỉ tiêu KPI
  env.host.querySelector('[data-comm-main-tab="setup"]').click();
  await settle(60);

  assert.equal(env.host.querySelector('[data-kpi-sales-count]').getAttribute('data-kpi-sales-count'), '6');
  const setupMgr = env.host.querySelector('[data-kpi-setup-manager-section="true"]');
  assert.ok(setupMgr, 'Setup tab renders independent Manager KPI block');
  const nv013Inp = setupMgr.querySelector('[data-kpi-target-input="NV013"]');
  assert.ok(nv013Inp);
  assert.equal(nv013Inp.value, '', 'Unassigned Manager KPI input must stay empty (never auto-fill 0)');
  assert.equal(nv013Inp.placeholder, 'Chưa giao KPI');

  // Clear NV016 to null via Xóa trắng button and save
  const clearBtn16 = env.host.querySelector('[data-action="clear-kpi-target"][data-staff-id="NV016"]');
  assert.ok(clearBtn16, 'Clear-to-null button rendered for assigned NV016');
  clearBtn16.click();
  await settle(20);
  assert.equal(env.host.querySelector('[data-kpi-target-input="NV016"]').value, '');

  env.host.querySelector('[data-action="save-kpi-targets"]').click();
  await settle(50);

  assert.equal(savedPayloads.length, 1);
  const nv016Entry = savedPayloads[0].targets.find((t) => t.staffId === 'NV016');
  assert.ok(nv016Entry, 'Cleared NV016 must be included in save payload');
  assert.equal(nv016Entry.kpiTargetVnd, null);
  assert.equal(nv016Entry.clearToNull, true);
  assert.equal(nv016Entry.manualOverride, undefined, 'Must NOT lock 1-way manualOverride: true');

  cleanup();
  await env.win.happyDOM.close();
});

test('T32 [TC02] OpsCommissionView: 409 KPI_SHEET_CONFLICT resolution modal (overwrite Web vs keep Sheet) + pending_writeback banner & retry button', async () => {
  const { renderOpsCommissionView } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');
  const fixture = make4GateKpiFixture();
  const saveCalls = [];
  let saveAttempt = 0;
  const env = makeDomEnv(1280);

  const cleanup = await renderOpsCommissionView(env.host, {
    doc: env.doc,
    rootEl: env.root,
    actor: { email: 'book.timestravel@gmail.com', staffId: 'NV001', staffRole: 'super_admin', isSuperAdmin: true, isFounder: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: { commission2027LiveEnabled: false } } },
    client: {
      listKpiTargets: async () => fixture,
      getKpiReport: async () => fixture,
      getMonthlyCommissionBoard: async () => ({ ok: true, ym: '2027-01', rows: [], staffDirectory: [] }),
      getCommissionPolicies: async () => ({ ok: true, policies: [] }),
      saveKpiTargets: async (payload) => {
        saveCalls.push(payload);
        saveAttempt += 1;
        if (saveAttempt === 1) {
          throw Object.assign(new Error('KPI_SHEET_CONFLICT'), {
            status: 409,
            code: 'KPI_SHEET_CONFLICT',
            payload: {
              ok: false,
              errorCode: 'KPI_SHEET_CONFLICT',
              conflicts: [
                {
                  ym: '2027-01',
                  staffId: 'NV016',
                  staffName: 'Sales 16',
                  branchCode: 'VPĐN',
                  compositeKey: 'NV016__VPĐN',
                  sourceRowNumber: 72,
                  webValue: 85_000_000,
                  sheetValue: 90_000_000
                },
                {
                  ym: '2027-01',
                  staffId: 'NV018',
                  staffName: 'Sales 18',
                  branchCode: 'VPĐN',
                  compositeKey: 'NV018__VPĐN',
                  sourceRowNumber: 74,
                  webValue: 45_000_000,
                  sheetValue: null
                }
              ]
            }
          });
        }
        if (saveAttempt === 2) {
          return {
            ok: true,
            ym: '2027-01',
            sheetSyncState: 'pending_writeback',
            pendingWritebackCount: 1,
            pendingWritebackKeys: ['NV016__VPĐN'],
            sheetWriteWarning: 'Đã lưu Firestore, Google Sheets tạm bận (429).'
          };
        }
        return { ok: true, ym: '2027-01', sheetSyncState: 'synced' };
      }
    },
    onToast: () => {}
  }, { ym: '2027-01', screen: 'setup', branchCode: 'VPĐN' });
  await settle(60);

  // Attempt 1 -> throws 409 KPI_SHEET_CONFLICT -> opens resolution modal
  env.host.querySelector('[data-action="save-kpi-targets"]').click();
  await settle(50);

  const modal = env.root.querySelector('[data-modal="kpi-sheet-conflict"]');
  assert.ok(modal, '409 KPI_SHEET_CONFLICT modal must open');
  assert.ok(modal.querySelector('[data-kpi-conflict-item="NV016"]'));
  assert.ok(modal.querySelector('[data-kpi-conflict-item="NV018"]'));
  assert.ok(modal.textContent.includes('Chưa giao KPI (trống)'), 'Null sheetValue displayed as Chưa giao KPI (trống)');
  assert.ok(modal.textContent.includes('Ô E72'));

  // Choose overwrite Web for NV016, keep Sheet (default) for NV018
  modal.querySelector('[data-conflict-choice="overwrite_web"][data-staff-id="NV016"]').click();
  modal.querySelector('[data-action="confirm-kpi-conflict-resolution"]').click();
  await settle(70);

  assert.equal(env.root.querySelector('[data-modal="kpi-sheet-conflict"]'), null, 'Conflict modal closes after confirmation');
  assert.equal(saveCalls.length, 2);
  assert.deepEqual(saveCalls[1].forceOverwriteStaffIds, ['NV016']);
  assert.deepEqual(saveCalls[1].skipConflictStaffIds, ['NV018']);

  // Attempt 2 returned pending_writeback -> banner + Retry button visible
  const pendingBanner = env.host.querySelector('[data-kpi-pending-writeback-banner="true"]');
  assert.ok(pendingBanner, 'pending_writeback banner must render when Sheets is busy');
  assert.ok(pendingBanner.textContent.includes('Google Sheets tạm bận'));
  const retryBtn = pendingBanner.querySelector('[data-action="retry-kpi-sheet-writeback"]');
  assert.ok(retryBtn, 'Retry Sheet writeback button must render');

  // Attempt 3: Retry sync succeeds -> banner disappears
  retryBtn.click();
  await settle(70);
  assert.equal(saveCalls.length, 3);
  assert.equal(saveCalls[2].retryPendingWriteback, true);
  assert.equal(env.host.querySelector('[data-kpi-pending-writeback-banner="true"]'), null, 'pending_writeback banner clears after successful retry');

  cleanup();
  await env.win.happyDOM.close();
});

test('T32 [TC03] OpsDashboardView: debtScopeNote on specific fund account, dataTruncatedWarning banner, and real Founder-only 0-DOM Xem dữ liệu TEST + setTestDataFlag', async () => {
  const { renderOpsFinanceReportView, renderOpsDashboardView, canActorToggleTestDataView } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');

  const realFounder = { email: 'book.timestravel@gmail.com', staffId: 'NV001', staffRole: 'super_admin', isSuperAdmin: true, isFounder: true, canViewAllBranches: true };
  const pilotReadOnly = { ...realFounder, isPersonaReadOnly: true, pilotPersonaActive: 'founder' };
  const pilotInteractive = { ...realFounder, isPersonaReadOnly: false, isPilotInteractiveTest: true, pilotPersonaActive: 'founder' };
  const ceo = { email: 'ceo@timestravel.vn', staffId: 'NV002', staffRole: 'ceo', isCeo: true };
  const nv005 = { email: 'nv005@timestravel.vn', staffId: 'NV005', staffRole: 'accountant_general', isAccountant: true, isStrictAccountant: true };
  const nv007 = { email: 'nv007@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', isPaymentAccountant: true };
  const sales = { email: 'sales@timestravel.vn', staffId: 'NV016', staffRole: 'sales', isSales: true };

  // Strict 0-DOM helper matrix
  assert.equal(canActorToggleTestDataView(realFounder), true);
  for (const denied of [pilotReadOnly, pilotInteractive, ceo, nv005, nv007, sales, null]) {
    assert.equal(canActorToggleTestDataView(denied), false);
  }

  // 1) Mẫu 6 Finance Report as real Founder
  const reportRequests = [];
  const flagCalls = [];
  const env = makeDomEnv(1280);
  const cleanupRep = await renderOpsFinanceReportView(env.host, {
    doc: env.doc,
    actor: realFounder,
    opsClient: {
      setTestDataFlag: async (payload) => {
        flagCalls.push(payload);
        return { ok: true };
      }
    },
    client: {
      getFinanceDashboard: async (req) => {
        reportRequests.push(req);
        return {
          ok: true,
          permissions: { canViewFinancialColumns: true, canSeeActualPaid: true },
          confirmedCashFlow: { actualReceived: 17_000, actualPaid: 5_000, netCashFlow: 12_000 },
          businessPnl: { verifiedOrderProfit: 12_000, operatingExpenseTotal: 0, profitAfterOperatingExpenses: 12_000 },
          debts: { customerReceivableVnd: 25_000_000, supplierPayableVnd: 10_000_000, staffAdvanceVnd: 1_000_000 },
          debtScopeNote: req.fundAccountGroup
            ? 'Công nợ được tính theo đơn hàng và kỳ/VP, không chia giả theo tài khoản ngân hàng.'
            : '',
          dataTruncatedWarning: true,
          truncatedCollections: ['ops_orders', 'ops_vouchers_cash'],
          testDataRecords: req.includeTestData
            ? [{ id: 'PT1001', voucherNo: 'PT1001', orderCode: 'TIMESBK_TEST1', targetType: 'voucher', amount: 2000, isTestData: true }]
            : []
        };
      },
      getHotelRoomNightsReport: async () => ({ ok: true, rows: [], months: [] })
    },
    onToast: () => {}
  }, { mode: 'finance_report', fundAccountGroup: 'COMPANY_BANK' });
  await settle(60);

  // Verify debtScopeNote renders inside Công nợ card
  const debtCard = env.host.querySelector('[data-report-debt-card="true"]');
  assert.ok(debtCard, 'Mẫu 6 Công nợ card renders');
  const scopeNote = debtCard.querySelector('[data-debt-scope-note="true"]');
  assert.ok(scopeNote, 'debtScopeNote renders when filtering by COMPANY_BANK');
  assert.ok(scopeNote.textContent.includes('không chia giả theo tài khoản ngân hàng'));

  // Verify dataTruncatedWarning banner renders
  const truncBanner = env.host.querySelector('[data-data-truncated-warning="true"]');
  assert.ok(truncBanner, 'dataTruncatedWarning banner renders');
  assert.ok(truncBanner.textContent.includes('Đơn hàng'));
  assert.ok(truncBanner.textContent.includes('Phiếu thu/chi'));

  // Verify Founder "Xem dữ liệu TEST" toggle renders and sends includeTestData + testDataMode
  const toggleBtn = env.host.querySelector('[data-test-data-toggle="true"]');
  assert.ok(toggleBtn);
  assert.equal(toggleBtn.textContent.trim(), 'Xem dữ liệu TEST');
  toggleBtn.click();
  await settle(60);

  const lastReq = reportRequests[reportRequests.length - 1];
  assert.equal(lastReq.includeTestData, true);
  assert.equal(lastReq.testDataMode, 'only_test');
  const testPanel = env.host.querySelector('[data-test-data-panel="true"]');
  assert.ok(testPanel, 'TEST lookup panel renders when toggle is active');

  // 1-click "Gỡ cờ TEST" on PT1001 calls ctx.opsClient.setTestDataFlag
  const untagBtn = testPanel.querySelector('[data-action="set-test-data-flag"][data-target-id="PT1001"]');
  assert.ok(untagBtn);
  untagBtn.click();
  await settle(60);
  assert.equal(flagCalls.length, 1);
  assert.deepEqual(flagCalls[0].ids, ['PT1001']);
  assert.equal(flagCalls[0].isTestData, false);

  // Quick form "Gắn cờ TEST" for PT1002
  const idsInp = env.host.querySelector('[data-test-flag-field="ids"]');
  idsInp.value = 'PT1002';
  idsInp.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  env.host.querySelector('[data-action="mark-test-data-flag"]').click();
  await settle(60);
  assert.equal(flagCalls.length, 2);
  assert.deepEqual(flagCalls[1].ids, ['PT1002']);
  assert.equal(flagCalls[1].isTestData, true);
  cleanupRep();
  await env.win.happyDOM.close();

  // 2) Non-Founder & Pilot Persona strictly get 0-DOM for "Xem dữ liệu TEST"
  for (const [label, nonFounderActor] of [['NV005 Accountant', nv005], ['Pilot Read-Only Founder', pilotReadOnly], ['Sales', sales]]) {
    const envDenied = makeDomEnv(1280);
    const cleanDenied = await renderOpsDashboardView(envDenied.host, {
      doc: envDenied.doc,
      actor: nonFounderActor,
      client: {
        getSmartDashboard: async () => ({
          ok: true,
          roleView: nonFounderActor.isSales ? 'sales' : 'accountant',
          ym: '2027-01',
          summary: { revenueVnd: 1000000, profitVnd: 200000 },
          debts: { customerReceivableVnd: 500000 },
          dataTruncatedWarning: false
        })
      },
      onNavigate: () => {},
      onToast: () => {}
    }, { fundAccountGroup: 'PL_ACCOUNT' });
    await settle(50);

    assert.equal(envDenied.host.querySelector('[data-test-data-toggle="true"]'), null, `${label} MUST have 0-DOM TEST toggle`);
    assert.equal(envDenied.host.querySelector('[data-test-data-panel="true"]'), null, `${label} MUST have 0-DOM TEST panel`);
    assert.equal(envDenied.host.textContent.includes('Xem dữ liệu TEST'), false, `${label} MUST NOT leak TEST toggle text`);
    // Smart Dashboard debtScopeNote still renders clearly when filtering by PL_ACCOUNT
    assert.ok(envDenied.host.querySelector('[data-smart-debt-card="1"] [data-debt-scope-note="true"]'), `${label} sees debtScopeNote on specific fund filter`);
    cleanDenied();
    await envDenied.win.happyDOM.close();
  }
});

for (const [vpLabel, vw, vh] of [['Desktop 1280px (IMG_10)', 1280, 900], ['Mobile 390px (IMG_09)', 390, 844]]) {
  test(`T32 [TC04] OpsReconcileView PC Tab Mẫu 4 (${vpLabel}): 2-card Phiếu chi + Đối soát tự động, mint matched box, partial/waiting/mismatch notices & modals`, async () => {
    const { renderOpsReconcileView } = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
    const env = makeDomEnv(vw, vh);

    const sampleVouchers = [
      {
        voucherNo: 'PC0001',
        voucherType: 'PC',
        status: 'paid',
        disbursementStatus: 'paid',
        reconciled: true,
        waitingBankStatement: false,
        orderCode: 'TIMESBK2626',
        dncNo: 'DNC0001',
        requestedByName: 'Phương Linh',
        supplierName: 'Wyndham Royal Hội An',
        amount: 3_200_000,
        actualPaidVnd: 3_200_000,
        remainingToPayVnd: 0,
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        voucherDate: '2027-01-02',
        statementDate: '2027-01-02',
        reconciledBankTxId: 'TX_OUT_001'
      },
      {
        voucherNo: 'PC0002',
        voucherType: 'PC',
        status: 'approved_pending_transfer',
        disbursementStatus: 'unpaid',
        waitingBankStatement: true,
        orderCode: 'TIMESBK2627',
        dncNo: 'DNC0002',
        requestedByName: 'Phương Linh',
        supplierName: 'Marriott Non Nước',
        amount: 9_450_000,
        actualPaidVnd: 0,
        remainingToPayVnd: 9_450_000,
        accountGroup: 'PL_ACCOUNT',
        fundAccountGroup: 'PL_ACCOUNT',
        voucherDate: '2027-01-02'
      },
      {
        voucherNo: 'PC0003',
        voucherType: 'PC',
        status: 'partial_paid',
        disbursementStatus: 'partial_paid',
        orderCode: 'TIMESBK2628',
        dncNo: 'DNC0003',
        requestedByName: 'Phương Linh',
        supplierName: 'Bliss Hội An',
        amount: 5_000_000,
        actualPaidVnd: 2_000_000,
        remainingToPayVnd: 3_000_000,
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        voucherDate: '2027-01-03',
        statementDate: '2027-01-03',
        bankStatementContent: 'PC0003 TIMESBK2628'
      },
      {
        voucherNo: 'PC0004',
        voucherType: 'PC',
        status: 'mismatch',
        reconcileMismatchReason: 'Sai nguồn tiền TK PL thay vì TK Công ty',
        orderCode: 'TIMESBK2629',
        dncNo: 'DNC0004',
        requestedByName: 'Phương Linh',
        supplierName: 'Sheraton Đà Nẵng',
        amount: 4_000_000,
        accountGroup: 'COMPANY_BANK',
        fundAccountGroup: 'COMPANY_BANK',
        voucherDate: '2027-01-03'
      }
    ];

    const cleanup = await renderOpsReconcileView(env.host, {
      doc: env.doc,
      actor: {
        email: 'dieuhanh.timestravel@gmail.com',
        name: 'Lan Anh',
        staffId: 'NV005',
        staffRole: 'accountant_general',
        isStrictAccountant: true,
        isGeneralAccountant: true,
        canMutateFinanceVouchers: true,
        canSeeActualPaid: true
      },
      bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
      client: {
        listVouchers: async () => ({ vouchers: sampleVouchers }),
        listBankTransactions: async () => ({
          transactions: [
            {
              txId: 'TX_OUT_001',
              gdCode: 'GD_OUT_001',
              direction: 'OUT',
              amount: 3_200_000,
              accountGroup: 'COMPANY_BANK',
              txDate: '2027-01-02',
              description: 'PC0001 TIMESBK2626'
            }
          ]
        }),
        listOrders: async () => ({ orders: [] }),
        listFundLedgers: async () => ({ ledgers: [] }),
        listReconcileReviewQueue: async () => ({ items: [] }),
        getQrStaffPointsSummary: async () => ({ rows: [], totals: { qrPointsTotal: 0 } })
      }
    }, { mode: 'thuchi', tab: 'PC' });
    await settle(60);

    // PC0001 — Full Mẫu 4 verified matched pair
    const pair1 = env.host.querySelector('[data-voucher-no="PC0001"][data-pc-mau4-pair="true"]');
    assert.ok(pair1, 'PC0001 renders Mẫu 4 pair');
    const left1 = pair1.querySelector('[data-pc-mau4-voucher-card="true"]');
    const right1 = pair1.querySelector('[data-pc-mau4-reconcile-card="true"]');
    assert.ok(left1 && right1);

    assert.ok(left1.textContent.includes('Phiếu chi PC0001'));
    assert.equal(left1.querySelector('[data-pc-mau4-badge="paid"]').textContent.trim(), 'Đã chi');
    assert.ok(left1.textContent.includes('Wyndham Royal Hội An'));
    assert.ok(left1.textContent.includes('TIMESBK2626'));
    assert.ok(left1.textContent.includes('DNC0001 · Phương Linh'));
    assert.ok(left1.textContent.includes('02/01/2027'));
    assert.ok(left1.textContent.includes('TK Công ty'));
    assert.ok(left1.textContent.includes('3.200.000đ'));
    assert.ok(left1.querySelector('[data-action="view-pc-document"]'));

    assert.ok(right1.textContent.includes('Đối soát tự động'));
    const sheetLink = right1.querySelector('[data-action="open-reconcile-2027-sheet"]');
    assert.ok(sheetLink);
    assert.ok(sheetLink.textContent.includes('Mở file Đối soát 2027'));
    assert.ok(sheetLink.getAttribute('href').includes('1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc'));
    assert.ok(sheetLink.getAttribute('href').includes('#gid=1503'));
    assert.ok(right1.textContent.includes('TK Công ty · Giao dịch Nợ'));
    assert.ok(right1.textContent.includes('PC0001 TIMESBK2626'));
    assert.ok(right1.textContent.includes('3.200.000đ'));
    assert.ok(right1.textContent.includes('02/01/2027'));
    const mintBox = right1.querySelector('[data-pc-mau4-notice="mint"]');
    assert.ok(mintBox);
    assert.ok(mintBox.textContent.includes('Đã tự đối soát khớp mã PC, tài khoản và số tiền. Web đã ghi Đã chi.'));
    assert.ok(right1.querySelector('[data-action="view-pc-bank-tx"]'));

    // PC0002 (Chờ chuyển), PC0003 (Chi một phần), PC0004 (Lệch đối soát)
    assert.equal(env.host.querySelector('[data-voucher-no="PC0002"] [data-pc-mau4-badge]').textContent.trim(), 'Chờ chuyển');
    assert.equal(env.host.querySelector('[data-voucher-no="PC0003"] [data-pc-mau4-badge]').textContent.trim(), 'Chi một phần');
    assert.equal(env.host.querySelector('[data-voucher-no="PC0004"] [data-pc-mau4-badge]').textContent.trim(), 'Lệch đối soát');
    assert.ok(env.host.querySelector('[data-voucher-no="PC0004"] [data-pc-mau4-notice="danger"]').textContent.includes('Sai nguồn tiền'));

    // Modals: Xem chứng từ & Xem giao dịch sao kê
    left1.querySelector('[data-action="view-pc-document"]').click();
    await settle(20);
    const docModal = env.root.querySelector('[data-modal="pc-document-detail"]');
    assert.ok(docModal && docModal.textContent.includes('PC0001'));
    docModal.querySelector('.ops-modal-close').click();

    right1.querySelector('[data-action="view-pc-bank-tx"]').click();
    await settle(20);
    const txModal = env.root.querySelector('[data-modal="pc-bank-tx-detail"]');
    assert.ok(txModal && txModal.textContent.includes('TX_OUT_001'));
    txModal.querySelector('.ops-modal-close').click();

    // Compact status filter dropdown filters accurately
    const stSel = env.host.querySelector('[data-pc-filter="status"]');
    assert.ok(stSel);
    stSel.value = 'PAID';
    stSel.dispatchEvent(new env.win.Event('change', { bubbles: true }));
    await settle(20);
    const paidPairs = env.host.querySelectorAll('[data-pc-mau4-pair="true"]');
    assert.equal(paidPairs.length, 1);
    assert.equal(paidPairs[0].getAttribute('data-voucher-no'), 'PC0001');

    cleanup();
    await env.win.happyDOM.close();
  });
}

test('T32 [TC05] Hygiene: Zero Unicode Emoji, Zero External CDN & Zero CTV bundle imports across all owned files', () => {
  const ownedFiles = [
    'src/views/ops/OpsDashboardView.js',
    'src/views/ops/OpsCommissionView.js',
    'src/views/ops/OpsReconcileView.js',
    'tests/v61146_t32_dashboard_kpi_ui.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
    if (rel.startsWith('src/views/ops/')) {
      assert.equal(/from\s+['"][^'"]*(?:CtvHub|PricingEngine|ctv-portal|prompt4\.js)/i.test(src), false, `CTV bundle import violation in ${rel}`);
    }
  }
});
