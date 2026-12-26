'use strict';

/**
 * v6.11.0 (Thẻ 26 Đợt 2 — #3 T26-M03)
 * Comprehensive Happy DOM verification for KPI & Hoa hồng 2027 UI (M03-01..M03-08):
 *  1. Founder: 3 tabs [KPI | Hoa hồng | Thiết lập], 4 setup sub-pills, save_kpi_targets,
 *     dry_run_kpi_sheet_sync (_WEB_KPI_SYNC_2027), migrate_policies_to_private,
 *     Live đang khóa (Pilot) badge, QR Tingee separate line, Chờ công thức (never 0đ),
 *     server pagination 10 / 50 / Tất cả, M03-03 KPI drill-down.
 *  2. General Accountant (NV005): 2 tabs [KPI | Hoa hồng], NO Thiết lập tab, company view + lock period.
 *  3. Sales: strictly 2 tabs [KPI | Hoa hồng], ZERO "của tôi", inline "?" explanation toggle,
 *     M03-07 KPI & M03-08 Commission with Thưởng điểm QR Tingee & PENDING_FORMULA ("Chờ công thức").
 *  4. Manager (Quản lý VP): KPI tab own-branch read-only (0 edit inputs), Hoa hồng tab personal only (0 colleague leak).
 *  5. Payment Accountant (NV007): ONLY minimalist "Chi hoa hồng đã duyệt" calling payment_approved_payouts,
 *     strictly 7 allowlist columns, 0 KPI tab, 0 Thiết lập tab, 0 profit/rate % leak.
 *  6. NV006 / Product / CTV: hidden from menu & access-denied on direct route in OpsWorkspaceApp + OpsCommissionView.
 *  7. Preserves "Lương & bảo hiểm" in Finance menu, completely removes simulate-commission-2027 from OpsCommissionView.
 *  8. Zero Unicode Emoji, Zero External CDN hygiene across all owned files.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const ROOT = path.resolve(__dirname, '..');
const readRepo = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const importEsm = (...parts) => import(pathToFileURL(path.join(ROOT, ...parts)).href);
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

function makeDomEnv(width = 1280) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 900 });
  win.innerWidth = width;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);
  return { win, doc, root, host };
}

function makeFounderFixtures() {
  const kpiItems = [
    {
      staffId: 'NV016', staffName: 'NV A', branchCode: 'VPHN', branchLabel: 'Hà Nội',
      kpiTargetVnd: 90_000_000, eligibleProfitVnd: 96_000_000, projectedProfitVnd: 96_000_000, kpiPct: 106.7,
      orders: [{ orderCode: 'TIMESBK0127', bookedDate: '2027-01-10', baseProfit: 32_000_000, eligibilityStatus: 'eligible' }]
    },
    {
      staffId: 'NV019', staffName: 'NV B', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng',
      kpiTargetVnd: 75_000_000, eligibleProfitVnd: 71_000_000, projectedProfitVnd: 88_000_000, kpiPct: 94.7,
      orders: [
        { orderCode: 'TIMESBK0128', bookedDate: '2027-01-12', baseProfit: 39_000_000, eligibilityStatus: 'eligible' },
        { orderCode: 'TIMESDVL0129', bookedDate: '2027-01-16', baseProfit: 17_000_000, eligibilityStatus: 'pending_collection' }
      ]
    },
    {
      staffId: 'NV022', staffName: 'NV C', branchCode: 'VPPT', branchLabel: 'Phú Thọ',
      kpiTargetVnd: 70_000_000, eligibleProfitVnd: 58_000_000, projectedProfitVnd: 58_000_000, kpiPct: 82.9,
      orders: []
    }
  ];

  const monthlyBoard = {
    ok: true,
    scope: 'company',
    ym: '2027-01',
    periodStatus: 'OPEN',
    commission2027LiveEnabled: false,
    projectedCommission: 125_000_000,
    eligibleCommission: 102_000_000,
    yearEndRetention: 5_000_000,
    estimatedPayout: 97_000_000,
    summary: {
      projectedCommission: 125_000_000,
      eligibleCommission: 102_000_000,
      yearEndRetention: 5_000_000,
      estimatedPayout: 97_000_000,
      staffCount: 3,
      missingNetOrdersCount: 0
    },
    pagination: { page: 1, pageSize: 10, totalItems: 3, totalPages: 1 },
    rows: [
      {
        staffId: 'NV016', staffName: 'NV A', salesEmail: 'nva@timestravel.vn', branchCode: 'VPHN', branchLabel: 'Hà Nội',
        kpiTargetVnd: 90_000_000, eligibleProfitVnd: 96_000_000, kpiPct: 106.7, appliedRatePct: 20,
        baseCommissionVnd: 18_400_000, fullTierCommission: 18_400_000, retroactiveAdjustmentVnd: 0,
        kpiBonusVnd: 0, kpiPenaltyVnd: 0, mentorBonusVnd: 500_000,
        qrTingeeRewardVnd: 300_000, qrTingeeLineLabel: 'Thưởng điểm QR Tingee',
        retained5PctVnd: 945_000, retentionAmount: 945_000,
        netPayableThisPeriodVnd: 18_255_000, netPayout: 18_255_000,
        statusCode: 'READY_TO_LOCK', statusLabel: 'Chờ chốt',
        orders: [{ orderCode: 'TIMESBK0127', guestRepName: 'Khách A', baseProfit: 32_000_000, eligibilityStatus: 'eligible', estimatedCommissionVnd: 6_400_000 }]
      },
      {
        staffId: 'NV022', staffName: 'NV C', salesEmail: 'nvc@timestravel.vn', branchCode: 'VPPT', branchLabel: 'Phú Thọ',
        kpiTargetVnd: 70_000_000, eligibleProfitVnd: 58_000_000, kpiPct: 82.9, appliedRatePct: null,
        baseCommissionVnd: null, fullTierCommission: null, retained5PctVnd: null, retentionAmount: null,
        qrTingeeRewardVnd: 100_000, qrTingeeLineLabel: 'Thưởng điểm QR Tingee',
        netPayableThisPeriodVnd: null, netPayout: null,
        statusCode: 'PENDING_FORMULA', statusLabel: 'Chờ công thức',
        orders: []
      }
    ],
    staffDirectory: [
      { staffId: 'NV016', staffName: 'NV A', branchCode: 'VPHN', branchLabel: 'Hà Nội' },
      { staffId: 'NV019', staffName: 'NV B', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng' },
      { staffId: 'NV022', staffName: 'NV C', branchCode: 'VPPT', branchLabel: 'Phú Thọ' }
    ]
  };

  return { kpiItems, monthlyBoard };
}

test('v6.11.0 [TC01] Founder: 3 tabs (KPI | Hoa hồng | Thiết lập), 4 setup sub-pills, Cashflow Dry-Run _WEB_KPI_SYNC_2027, save_kpi_targets, migrate_policies_to_private, QR Tingee line, Chờ công thức, Live đang khóa (Pilot) & server pagination 10/50/Tất cả', async () => {
  const { renderOpsCommissionView } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');
  const { kpiItems, monthlyBoard } = makeFounderFixtures();
  const requests = [];

  const env = makeDomEnv(1280);
  const cleanup = await renderOpsCommissionView(env.host, {
    doc: env.doc,
    rootEl: env.root,
    actor: { email: 'book.timestravel@gmail.com', staffRole: 'super_admin', isSuperAdmin: true, isFounder: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: { commission2027LiveEnabled: false } } },
    client: {
      _request: async (url, opts) => {
        requests.push({ url, ...opts.body });
        if (url === '/api/ops-reports' && opts.body.action === 'kpi') {
          return { ok: true, items: kpiItems, pagination: { page: opts.body.page || 1, pageSize: opts.body.pageSize || 10, totalItems: 3, totalPages: 1 } };
        }
        if (url === '/api/ops-reports' && opts.body.action === 'dry_run_kpi_sheet_sync') {
          return { ok: true, dryRun: true, writeEnabled: false, tabName: '_WEB_KPI_SYNC_2027', rowCount: 3 };
        }
        if (url === '/api/ops-commissions' && opts.body.action === 'migrate_policies_to_private') {
          return { ok: true, migratedCount: 5 };
        }
        return { ok: true };
      },
      getMonthlyCommissionBoard: async (f) => {
        requests.push({ url: '/api/ops-commissions', action: 'monthly_board', ...f });
        return monthlyBoard;
      },
      getCommissionPolicies: async () => ({ ok: true, policies: [] }),
      saveKpiTargets: async (payload) => {
        requests.push({ url: '/api/ops-reports', action: 'save_kpi_targets', ...payload });
        return { ok: true };
      },
      saveCommissionPolicy: async (policy) => {
        requests.push({ url: '/api/ops-commissions', action: 'save_policy', policy });
        return { ok: true };
      }
    },
    onToast: () => {}
  }, { ym: '2027-01' });
  await settle(60);

  // 1. Founder 3 tabs & safety badge "Live đang khóa (Pilot)"
  const tabs = Array.from(env.host.querySelectorAll('[data-comm-main-tab]')).map((b) => b.textContent.trim());
  assert.deepEqual(tabs, ['KPI', 'Hoa hồng', 'Thiết lập']);
  assert.ok(env.host.querySelector('[data-comm-live-lock-badge="true"]').textContent.includes('Live đang khóa (Pilot)'));

  // 2. Default tab KPI renders M03-02 desktop table + server pagination 10/50/Tất cả
  assert.ok(env.host.querySelector('[data-comm-screen="kpi_board"]'));
  assert.equal(env.host.querySelectorAll('[data-kpi-staff-table="true"] tbody tr[data-kpi-staff-row]').length, 3);
  const pageSizeSel = env.host.querySelector('[data-server-page-size="true"]');
  assert.deepEqual(Array.from(pageSizeSel.options).map((o) => o.value), ['10', '50', 'all']);
  pageSizeSel.value = '50';
  pageSizeSel.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  await settle(40);
  assert.equal(requests.some((r) => r.action === 'kpi' && r.pageSize === 50), true, 'Changing page size sends server pageSize=50');

  // Click staff row -> M03-03 Chi tiết KPI theo NV
  env.host.querySelector('tr[data-kpi-staff-row="NV019"]').click();
  await settle(20);
  assert.ok(env.host.querySelector('[data-comm-screen="kpi_staff_detail"]'));
  assert.ok(env.host.textContent.includes('94,7%'));
  assert.ok(env.host.textContent.includes('TIMESBK0128'));
  env.host.querySelector('[data-action="back-to-kpi-list"]').click();
  await settle(20);

  // 3. Tab Hoa hồng: verify PENDING_FORMULA shows "Chờ công thức" (NOT 0đ) & M03-06 detail shows Thưởng điểm QR Tingee
  env.host.querySelector('[data-comm-main-tab="commission"]').click();
  await settle(30);
  assert.ok(env.host.querySelector('[data-comm-screen="monthly_board"]'));
  const pendingRow = env.host.querySelector('tr[data-staff-row-id="NV022"]');
  assert.ok(pendingRow);
  assert.equal(pendingRow.getAttribute('data-pending-formula'), 'true');
  assert.ok(pendingRow.textContent.includes('Chờ công thức'));

  // Click NV016 -> M03-06 modal shows separate Thưởng điểm QR Tingee line (no 5% retention)
  env.host.querySelector('tr[data-staff-row-id="NV016"]').click();
  await settle(20);
  const modal = env.root.querySelector('[data-modal="staff-commission-detail"]');
  assert.ok(modal);
  const qrLine = modal.querySelector('[data-comm-line="qr_tingee"]');
  assert.ok(qrLine);
  assert.ok(qrLine.textContent.includes('Thưởng điểm QR Tingee'));
  assert.ok(qrLine.textContent.includes('+300.000đ'));
  assert.ok(qrLine.textContent.includes('Không áp khấu trừ giữ lại 5%'));
  modal.querySelector('.ops-modal-close').click();

  // 4. Tab Thiết lập: exact 4 sub-pills + save_kpi_targets + Dry-Run _WEB_KPI_SYNC_2027 + migrate_policies_to_private
  env.host.querySelector('[data-comm-main-tab="setup"]').click();
  await settle(60);
  const subPills = Array.from(env.host.querySelectorAll('[data-setup-subpill]')).map((b) => b.textContent.trim());
  assert.deepEqual(subPills, ['Chỉ tiêu KPI', 'Quy chế hoa hồng', 'Mentor – Mentee', 'Giữ lại 5% & LN cty']);

  // Sub-pill 1: Chỉ tiêu KPI -> Dry-Run _WEB_KPI_SYNC_2027 & Save KPI targets
  env.host.querySelector('[data-action="dry-run-kpi-sheet-sync"]').click();
  await settle(40);
  assert.equal(requests.some((r) => r.action === 'dry_run_kpi_sheet_sync'), true);
  assert.ok(env.host.querySelector('[data-dry-run-sheet-result="true"]').textContent.includes('_WEB_KPI_SYNC_2027'));

  env.host.querySelector('[data-action="save-kpi-targets"]').click();
  await settle(40);
  assert.equal(requests.some((r) => r.action === 'save_kpi_targets'), true);

  // Sub-pill 2: Quy chế hoa hồng -> migrate_policies_to_private
  env.host.querySelector('[data-setup-subpill="policy"]').click();
  await settle(30);
  env.host.querySelector('[data-action="migrate-policies-private"]').click();
  await settle(40);
  assert.equal(requests.some((r) => r.action === 'migrate_policies_to_private'), true);

  // Sub-pill 3: Mentor – Mentee
  env.host.querySelector('[data-setup-subpill="mentor"]').click();
  await settle(20);
  assert.ok(env.host.querySelector('[data-setup-panel="mentor"]'));
  assert.ok(env.host.textContent.includes('6.000.000đ'));

  // Sub-pill 4: Giữ lại 5% & LN cty (preserves Lương & bảo hiểm bridge)
  env.host.querySelector('[data-setup-subpill="retention_company"]').click();
  await settle(20);
  assert.ok(env.host.querySelector('[data-setup-panel="retention_company"]'));
  assert.ok(env.host.querySelector('[data-payroll-insurance-bridge="true"]').textContent.includes('Lương & bảo hiểm'));

  // Technical button simulate-commission-2027 MUST BE COMPLETELY ABSENT!
  assert.equal(env.host.querySelector('[data-action="simulate-commission-2027"]'), null);

  cleanup();
  await env.win.happyDOM.close();
});

test('v6.11.0 [TC02] Sales (M03-07 & M03-08): strictly 2 tabs KPI | Hoa hồng, ZERO "của tôi", inline "?" help toggle, QR Tingee line & PENDING_FORMULA ("Chờ công thức")', async () => {
  const { renderOpsCommissionView } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');
  const env = makeDomEnv(390);

  const cleanup = await renderOpsCommissionView(env.host, {
    doc: env.doc,
    rootEl: env.root,
    actor: { email: 'sales.b@timestravel.vn', staffId: 'NV022', staffRole: 'sales', isSales: true },
    client: {
      getMonthlyCommissionBoard: async () => ({
        ok: true,
        scope: 'self',
        ym: '2027-01',
        commission2027LiveEnabled: false,
        rows: [{
          staffId: 'NV022', staffName: 'Sales B', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng',
          kpiTargetVnd: 75_000_000, eligibleProfitVnd: 71_000_000, projectedProfitVnd: 88_000_000, kpiPct: 94.7,
          baseCommissionVnd: null, fullTierCommission: null,
          qrTingeeRewardVnd: 200_000, qrTingeeLineLabel: 'Thưởng điểm QR Tingee',
          netPayableThisPeriodVnd: null, netPayout: null,
          statusCode: 'PENDING_FORMULA', statusLabel: 'Chờ công thức',
          orders: [
            { orderCode: 'TIMESBK0127', baseProfit: 32_000_000, eligibilityStatus: 'eligible' },
            { orderCode: 'TIMESDVL0129', baseProfit: 17_000_000, eligibilityStatus: 'pending_collection' }
          ]
        }]
      })
    },
    onToast: () => {}
  }, { ym: '2027-01' });
  await settle(50);

  // Strictly 2 tabs: KPI | Hoa hồng; ZERO "của tôi"
  const tabs = Array.from(env.host.querySelectorAll('[data-comm-main-tab]')).map((b) => b.textContent.trim());
  assert.deepEqual(tabs, ['KPI', 'Hoa hồng']);
  assert.equal(env.host.textContent.toLowerCase().includes('của tôi'), false, 'Sales KPI screen MUST NOT contain "của tôi"');
  assert.ok(env.host.textContent.includes('TIẾN ĐỘ KPI'));
  assert.ok(env.host.textContent.includes('94,7%'));

  // "?" help toggle opens inline 2027 calculation guide
  const helpBtn = env.host.querySelector('[data-action="toggle-comm-help"]');
  assert.ok(helpBtn, 'Sales has "?" help button');
  assert.equal(env.host.querySelector('[data-comm-help-inline="true"]'), null);
  helpBtn.click();
  await settle(20);
  const helpBox = env.host.querySelector('[data-comm-help-inline="true"]');
  assert.ok(helpBox, 'Inline help explanation expands when clicking "?"');
  assert.ok(helpBox.textContent.includes('Thưởng điểm QR Tingee'));

  // Switch to Hoa hồng tab: ZERO "của tôi", PENDING_FORMULA renders "Chờ công thức" (never 0đ), QR Tingee line visible
  env.host.querySelector('[data-comm-main-tab="commission"]').click();
  await settle(30);
  assert.equal(env.host.textContent.toLowerCase().includes('của tôi'), false, 'Sales Commission screen MUST NOT contain "của tôi"');
  const hero = env.host.querySelector('[data-personal-comm-hero="true"]');
  assert.ok(hero.textContent.includes('Chờ công thức'));
  assert.equal(hero.textContent.includes('0đ'), false, 'PENDING_FORMULA must NEVER render 0đ');
  const qrRow = env.host.querySelector('[data-comm-line="qr_tingee"]');
  assert.ok(qrRow && qrRow.textContent.includes('+200.000đ') && qrRow.textContent.includes('Không áp khấu trừ giữ lại 5%'));

  cleanup();
  await env.win.happyDOM.close();
});

test('v6.11.0 [TC03] General Accountant (NV005) & Manager (Quản lý VP): strict 2-tab scope & Manager zero colleague commission leak', async () => {
  const { renderOpsCommissionView } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');
  const { kpiItems, monthlyBoard } = makeFounderFixtures();

  // --- NV005 General Accountant: 2 tabs KPI | Hoa hồng, NO Thiết lập, has Lock Period ---
  const env005 = makeDomEnv(1280);
  const clean005 = await renderOpsCommissionView(env005.host, {
    doc: env005.doc,
    rootEl: env005.root,
    actor: { email: 'nv005@timestravel.vn', staffId: 'NV005', staffRole: 'accountant_general', isGeneralAccountant: true, isAccountant: true },
    client: {
      _request: async (url, opts) => (opts.body.action === 'kpi' ? { ok: true, items: kpiItems } : { ok: true }),
      getMonthlyCommissionBoard: async () => monthlyBoard
    }
  }, { ym: '2027-01', screen: 'commission' });
  await settle(50);
  assert.deepEqual(Array.from(env005.host.querySelectorAll('[data-comm-main-tab]')).map((b) => b.textContent.trim()), ['KPI', 'Hoa hồng']);
  assert.equal(env005.host.querySelector('[data-comm-main-tab="setup"]'), null, 'NV005 MUST NOT have Thiết lập tab');
  assert.ok(env005.host.querySelector('[data-action="lock-commission-period"]'), 'NV005 sees Kiểm tra & chốt kỳ');
  clean005();
  await env005.win.happyDOM.close();

  // --- Manager (Quản lý VP): KPI read-only (locked branch, 0 inputs), Hoa hồng personal only (0 other Sales) ---
  const envMgr = makeDomEnv(1280);
  const cleanMgr = await renderOpsCommissionView(envMgr.host, {
    doc: envMgr.doc,
    rootEl: envMgr.root,
    actor: { email: 'mgr.dn@timestravel.vn', staffId: 'NV013', staffRole: 'manager', isManager: true, branchCode: 'VPĐN' },
    client: {
      _request: async (url, opts) => {
        if (opts.body.action === 'kpi') {
          return { ok: true, items: kpiItems.filter((x) => x.branchCode === 'VPĐN') };
        }
        return { ok: true };
      },
      getMonthlyCommissionBoard: async () => ({
        ok: true,
        scope: 'self',
        ym: '2027-01',
        rows: [{
          staffId: 'NV013', staffName: 'Kiều Giang', branchCode: 'VPĐN', branchLabel: 'Đà Nẵng',
          baseCommissionVnd: 15_000_000, qrTingeeRewardVnd: 100_000, retentionAmount: 0, netPayout: 15_100_000,
          statusCode: 'READY_TO_LOCK', statusLabel: 'Chờ chốt', orders: []
        }]
      })
    }
  }, { ym: '2027-01' });
  await settle(50);

  assert.deepEqual(Array.from(envMgr.host.querySelectorAll('[data-comm-main-tab]')).map((b) => b.textContent.trim()), ['KPI', 'Hoa hồng']);
  assert.equal(envMgr.host.querySelector('[data-comm-main-tab="setup"]'), null);
  assert.equal(envMgr.host.querySelector('[data-kpi-filter="branch"]').disabled, true, 'Manager branch filter locked');
  assert.equal(envMgr.host.querySelectorAll('[data-kpi-target-input]').length, 0, 'Manager KPI tab has 0 edit inputs');

  // Switch to Hoa hồng tab -> personal view only, ZERO monthly staff table of other Sales
  envMgr.host.querySelector('[data-comm-main-tab="commission"]').click();
  await settle(30);
  assert.ok(envMgr.host.querySelector('[data-comm-screen="personal_commission"]'));
  assert.equal(envMgr.host.querySelector('[data-monthly-staff-table="true"]'), null, 'Manager must NOT see company staff commission table');
  assert.equal(envMgr.host.textContent.includes('NV016'), false, 'Manager commission view leaks 0 other Sales');

  cleanMgr();
  await envMgr.win.happyDOM.close();
});

test('v6.11.0 [TC04] Payment Accountant (NV007): ONLY minimalist "Chi hoa hồng đã duyệt" calling payment_approved_payouts with exact 7 allowlist columns & 0 profit/KPI/rate leak', async () => {
  const { renderOpsCommissionView } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');
  const calledActions = [];
  const env = makeDomEnv(1280);

  const cleanup = await renderOpsCommissionView(env.host, {
    doc: env.doc,
    rootEl: env.root,
    actor: { email: 'kttt@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', isPaymentAccountant: true, accountingSubrole: 'accountant_payment' },
    client: {
      _request: async (url, opts) => {
        calledActions.push({ url, action: opts.body.action, pageSize: opts.body.pageSize });
        if (opts.body.action === 'payment_approved_payouts') {
          return {
            ok: true,
            items: [{
              voucherNo: 'PC2701-001',
              orderCode: 'TIMESBK0127',
              periodKey: '2027-01',
              staffId: 'NV016',
              staffName: 'NV A',
              approvedPayoutVnd: 18_255_000,
              payoutStatus: 'approved_waiting_payment',
              // Hostile extra fields MUST be stripped/ignored by UI
              eligibleProfitVnd: 96_000_000,
              appliedRatePct: 25,
              kpiPct: 106.7
            }],
            pagination: { page: 1, pageSize: 10, totalItems: 1, totalPages: 1 }
          };
        }
        throw new Error(`NV007 MUST NOT call ${opts.body.action}`);
      }
    }
  }, { ym: '2027-01' });
  await settle(50);

  assert.deepEqual(calledActions.map((c) => c.action), ['payment_approved_payouts'], 'NV007 calls ONLY payment_approved_payouts');
  assert.ok(env.host.querySelector('[data-comm-screen="payment_approved_payouts"]'));
  assert.ok(env.host.textContent.includes('Chi hoa hồng đã duyệt'));
  assert.equal(env.host.querySelector('[data-comm-main-tabs="true"]'), null, 'NV007 has 0 KPI / Thiết lập tabs');

  const cols = Array.from(env.host.querySelectorAll('[data-nv007-payout-table="true"] thead th')).map((th) => th.getAttribute('data-allowlist-col'));
  assert.deepEqual(cols, ['voucherNo', 'orderCode', 'periodKey', 'staffId', 'staffName', 'approvedPayoutVnd', 'payoutStatus'], 'Exact 7 allowlist columns');
  assert.ok(env.host.textContent.includes('PC2701-001'));
  assert.ok(env.host.textContent.includes('18.255.000đ'));

  // Zero leakage of profit, rate %, KPI
  for (const forbidden of ['96.000.000', '25%', '106,7%', 'Lợi nhuận', 'Thiết lập', 'Quy chế']) {
    assert.equal(env.host.textContent.includes(forbidden), false, `NV007 DOM must NOT leak: ${forbidden}`);
  }

  cleanup();
  await env.win.happyDOM.close();
});

test('v6.11.0 [TC05] RBAC Deny & Menu Hygiene: NV006 / Product / CTV blocked on OpsWorkspaceApp & OpsCommissionView; Lương & bảo hiểm preserved; simulate-commission-2027 removed; 0 Emoji & 0 CDN', async () => {
  const { renderOpsCommissionView } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');
  const wsMod = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');

  const nv006 = { email: 'thue@timestravel.vn', staffId: 'NV006', staffRole: 'accountant_tax', isTaxAccountant: true };
  const product = { email: 'sp@timestravel.vn', staffId: 'NV030', staffRole: 'product', isProduct: true };
  const ctv = { email: 'ctv@gmail.com', staffRole: 'ctv', isCtv: true };
  const founder = { email: 'book.timestravel@gmail.com', staffRole: 'super_admin', isSuperAdmin: true, isFounder: true };
  const nv007 = { email: 'kttt@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', isPaymentAccountant: true };

  // 1. OpsWorkspaceApp hides KPI & Hoa hồng from NV006, Product, CTV
  for (const deniedActor of [nv006, product, ctv]) {
    assert.equal(wsMod.canAccessOpsRoute('commissions', deniedActor), false);
    assert.equal(wsMod.canAccessOpsRoute('kpi', deniedActor), false);
    assert.equal(wsMod.canAccessFinanceSubTab('commissions', deniedActor), false);

    const env = makeDomEnv(1280);
    let apiCalls = 0;
    const cleanup = await renderOpsCommissionView(env.host, {
      doc: env.doc,
      actor: deniedActor,
      client: { _request: async () => { apiCalls += 1; return { ok: true }; } }
    });
    await settle(20);
    assert.ok(env.host.querySelector('[data-comm-access-denied="true"]'), 'Direct mount renders access-denied alert');
    assert.equal(apiCalls, 0, 'Denied role makes 0 API calls');
    cleanup();
    await env.win.happyDOM.close();
  }

  // 2. NV007 can access commission_payouts while commissions stays false
  assert.equal(wsMod.canAccessFinanceSubTab('commission_payouts', nv007), true);
  assert.equal(wsMod.canAccessOpsRoute('commission_payouts', nv007), true);
  assert.equal(wsMod.canAccessOpsRoute('commissions', nv007), false);

  // 3. Lương & bảo hiểm preserved in Finance menu for Founder
  assert.equal(wsMod.canAccessFinanceSubTab('payroll', founder), true);
  const wsSrc = readRepo('src/views/ops/OpsWorkspaceApp.js');
  assert.ok(wsSrc.includes("label: 'Lương & bảo hiểm'"), 'Lương & bảo hiểm MUST remain in Finance menu');

  // 4. Technical button simulate-commission-2027 completely removed from OpsCommissionView.js
  const commSrc = readRepo('src/views/ops/OpsCommissionView.js');
  assert.equal(commSrc.includes('simulate-commission-2027'), false, 'simulate-commission-2027 MUST be removed from OpsCommissionView.js');
  assert.equal(commSrc.includes('simulate_commission_2027'), false, 'simulate_commission_2027 MUST be removed from OpsCommissionView.js');

  // 5. Hygiene: Zero Unicode Emoji & Zero External CDN across all owned files
  for (const rel of [
    'src/views/ops/OpsCommissionView.js',
    'src/views/ops/OpsWorkspaceApp.js',
    'src/views/ops/OpsRoleDashboardV696View.js',
    'tests/v695_commissions_monthly_tiered.test.cjs',
    'tests/v6110_t26_m03_comm_ui.test.cjs'
  ]) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
