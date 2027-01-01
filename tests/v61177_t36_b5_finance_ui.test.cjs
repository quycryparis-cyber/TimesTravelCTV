'use strict';

/**
 * Times Travel CTV v6.11.77 (Thẻ 36 Đợt 5/5 — Worker b5-finance-ui)
 * Comprehensive Unit + Happy DOM + PKZIP .xlsx Verification Suite:
 *   TC01 (M07): II. Chi phí Drilldown Clarity — Thực tế lists ONLY verified bank-paid debits
 *               (0 unpaid/pending PCs or unpaid supplier obligations), Dự kiến includes pending PCs/obligations,
 *               Compare separates both cleanly; clickable orderCode/voucherNo drilldown navigation.
 *   TC02 (M13): CEO Debt 2-Way UI — Separate Phải trả (Công ty vay GĐ) vs Phải thu (GĐ vay Công ty) ledgers,
 *               separate Principal vs Interest columns, per-agreement CNGD-2027-001 sub-ledger modal,
 *               scoped 01/01/2027 opening-balance lock banner (blocks ONLY CEO Debt Thu/Chi, never other finance tabs).
 *   TC03 (M16): Reserve Fund UI & Excel Export — Default month picker = current VN month (ZERO hardcoded month 6),
 *               unset budgets show "Chưa đặt ngân sách" (both UI and .xlsx, NEVER fake 0),
 *               separate Trích dự phòng (kế hoạch) in Dự kiến & Thực chi quỹ (đối soát) in Thực tế/Cashflow
 *               with 0% double-counting and clear year-end variance note.
 *   TC04 (M17): Monthly Report V3–V10 & 4 Date Axes — Unified 7-group summary with V6=V3-V4, V7=V3-V4-V5,
 *               V8=V9+V10 verification, 4 independent date axes strip, year-2001 CO warning in Data Checks modal,
 *               clear period separation (Month / Quarter / Year) & clickable row drilldown.
 *   TC05 (M14/M15/M16): OpsFinanceDrawer — Dynamic reserve catalog defaults to current VN month (no month=6),
 *               pending PC badge (Chờ chuyển / Chờ đối soát sao kê), M14 STK unverified label, M15 CTV promo filter.
 *   TC06: Hygiene & Isolation — ZERO Unicode Emoji, ZERO external CDN links across all 3 owned files.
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
  'src/views/ops/OpsFinanceDrawer.js',
  'tests/v61177_t36_b5_finance_ui.test.cjs'
];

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

function extractZipStoreEntries(uint8Bytes) {
  const view = new DataView(uint8Bytes.buffer, uint8Bytes.byteOffset, uint8Bytes.byteLength);
  const dec = new TextDecoder('utf-8');
  const entries = new Map();
  let offset = 0;
  while (offset + 30 <= uint8Bytes.length) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034B50) break;
    const method = view.getUint16(offset + 8, true);
    assert.equal(method, 0, 'Expected PKZIP STORE method 0');
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const name = dec.decode(uint8Bytes.subarray(nameStart, nameStart + nameLen));
    const dataStart = nameStart + nameLen + extraLen;
    entries.set(name, dec.decode(uint8Bytes.subarray(dataStart, dataStart + compSize)));
    offset = dataStart + compSize;
  }
  return entries;
}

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

function buildRichUnifiedReport({ mode = 'actual', periodType = 'month', periodKey = '2027-01', withVerifiedDebit = true } = {}) {
  const drillG2 = [
    {
      kind: 'operating_cost',
      voucherNo: 'PC0001',
      office: 'VPPT',
      status: 'approved_pending_transfer',
      statementVerified: false,
      isUnpaidAccrual: true,
      paidVnd: 0,
      remainingPayableVnd: 12000000,
      totalVnd: 12000000,
      bookingDate: '2027-01-05',
      expensePeriod: '2027-01',
      note: 'PC chờ chuyển — chưa đối soát sao kê'
    },
    {
      kind: 'supplier_current',
      orderCode: 'TIMESBK7001',
      voucherNo: 'PC0002',
      office: 'VPDN',
      status: 'transferred_waiting_statement',
      statementVerified: false,
      paidVnd: 0,
      remainingPayableVnd: 19754000,
      totalVnd: 19754000,
      bookingDate: '2027-01-06',
      checkOutDate: '2027-01-10',
      note: 'Đã chuyển UNC chờ sao kê — không tính Thực tế'
    }
  ];
  if (withVerifiedDebit) {
    drillG2.push({
      kind: 'supplier_current',
      orderCode: 'TIMESBK7002',
      voucherNo: 'PC0003',
      office: 'VPDN',
      status: 'paid',
      statementVerified: true,
      paidVnd: 4500000,
      remainingPayableVnd: 1500000,
      totalVnd: 6000000,
      bookingDate: '2027-01-03',
      checkOutDate: '2027-01-08',
      statementDate: '2027-01-09',
      expensePeriod: '2027-01',
      note: 'Đã chi đối soát sao kê TK Công ty'
    });
  }
  const actualPaidTotal = withVerifiedDebit ? 4500000 : 0;
  return {
    ok: true,
    hasData: true,
    periodType,
    periodKey,
    periodLabel: periodType === 'year' ? `Năm ${periodKey}` : (periodType === 'quarter' ? 'Quý 1/2027' : 'Tháng 1/2027'),
    periodRange: { start: '2027-01-01', end: '2027-01-31' },
    office: 'ALL',
    mode,
    groups: [
      { id: 'GROUP_I_REVENUE', roman: 'I', order: 1, label: 'I. Thu', unit: 'VND', projected: { VPDN: 50000000, TOTAL: 50000000 }, actual: { VPDN: 20000000, TOTAL: 20000000 }, subRows: [] },
      {
        id: 'GROUP_II_COSTS',
        roman: 'II',
        order: 2,
        label: 'II. Chi phí',
        unit: 'VND',
        projected: { VPDN: 37754000, TOTAL: 37754000 },
        actual: { VPDN: actualPaidTotal, TOTAL: actualPaidTotal },
        subRows: [
          { key: 'paid', label: 'Đã chi', projected: { VPDN: actualPaidTotal, TOTAL: actualPaidTotal }, actual: { VPDN: actualPaidTotal, TOTAL: actualPaidTotal } },
          { key: 'remaining_payable', label: 'Còn phải chi', projected: { VPDN: 33254000, TOTAL: 33254000 }, actual: { VPDN: 33254000, TOTAL: 33254000 } }
        ]
      },
      { id: 'GROUP_III_BOOKING_PROFIT', roman: 'III', order: 3, label: 'III. Lợi nhuận booking', unit: 'VND', projected: { VPDN: 12246000, TOTAL: 12246000 }, actual: { VPDN: 8000000, TOTAL: 8000000 }, subRows: [] },
      { id: 'GROUP_IV_REMAINING_RECEIVABLE', roman: 'IV', order: 4, label: 'IV. Còn phải thu', unit: 'VND', projected: { VPDN: 30000000, TOTAL: 30000000 }, actual: { VPDN: 30000000, TOTAL: 30000000 }, subRows: [] },
      { id: 'GROUP_V_TOTAL_ORDERS', roman: 'V', order: 5, label: 'V. Tổng số đơn trong kỳ', unit: 'COUNT', projected: { VPDN: 20, TOTAL: 20 }, actual: { VPDN: 20, TOTAL: 20 }, subRows: [] },
      { id: 'GROUP_VI_OTHER_COSTS', roman: 'VI', order: 6, label: 'VI. Chi phí khác', unit: 'VND', projected: { HQ: 1000000, TOTAL: 1000000 }, actual: { HQ: 1000000, TOTAL: 1000000 }, subRows: [] },
      {
        id: 'GROUP_VII_COMPANY_NET_PL',
        roman: 'VII',
        order: 7,
        label: 'VII. Lỗ / Lãi công ty',
        unit: 'VND',
        projected: { TOTAL: 9579334 },
        actual: { TOTAL: 6000000 },
        subRows: [
          {
            key: 'reserve_fund_accrual',
            label: 'Trích dự phòng (kế hoạch Dự kiến — không phải dòng tiền)',
            projected: { TOTAL: 11666666 },
            actual: { TOTAL: null }
          },
          {
            key: 'reserve_fund_actual_spend',
            label: 'Thực chi quỹ dự phòng (sao kê đối soát)',
            projected: { TOTAL: null },
            actual: { TOTAL: 1000000 }
          },
          {
            key: 'reserve_fund_variance',
            label: 'Chênh lệch trích vs thực chi quỹ (quyết toán cuối năm)',
            projected: { TOTAL: null },
            actual: { TOTAL: 10666666 }
          }
        ]
      }
    ],
    v5OrderCounters: { v3: 20, v4: 2, v5: 3, v6: 18, v7: 15, v8: 18, v9: 11, v10: 7 },
    reserveFund3Layer: {
      plannedReserveVnd: 11666666,
      actualReserveOutVnd: 1000000,
      actualReserveInVnd: 0,
      actualReserveNetVnd: 1000000,
      yearEndReserveVarianceVnd: 10666666,
      cashflowAlreadyIncludesReserveActual: true
    },
    drilldownByGroup: {
      GROUP_I_REVENUE: [{ orderCode: 'TIMESBK7002', voucherNo: 'PT0009', office: 'VPDN', actualVnd: 20000000, projectedVnd: 50000000, bookingDate: '2027-01-03', statementDate: '2027-01-05' }],
      GROUP_II_COSTS: drillG2
    },
    cashflowByAccount: {
      accounts: [{ key: 'COMPANY_BANK', label: 'TK Công ty', inVnd: 20000000, outVnd: actualPaidTotal + 1000000, netVnd: 20000000 - actualPaidTotal - 1000000, count: 3 }],
      total: { inVnd: 20000000, outVnd: actualPaidTotal + 1000000, netVnd: 20000000 - actualPaidTotal - 1000000, count: 3 },
      officeIncomeVnd: 0
    },
    dataChecks: {
      missingNetCount: 0,
      missingPriceCount: 0,
      unallocatedBankTxCount: 0,
      carryoverOrdersCount: 1,
      invalidCheckOut2001Count: 2,
      warnings: []
    }
  };
}

// ============================================================================
// TC01 (M07): GROUP_II_COSTS Drilldown Clarity — Thực tế vs Dự kiến
// ============================================================================
test('v6.11.77 [TC01] M07 GROUP_II_COSTS Drilldown: Thực tế excludes all unpaid/pending PCs & displays only verified bank-paid debits; clickable order/voucher navigation', withDom(1366, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');

  // 1. Pure filter verification — when NO verified debits exist (3 pending PCs -> actual = 0)
  const reportOnlyPending = buildRichUnifiedReport({ mode: 'actual', withVerifiedDebit: false });
  const filteredEmpty = hubMod.filterGroupIICostsDrilldownItems(reportOnlyPending, 'actual');
  assert.equal(filteredEmpty.actualItems.length, 0, 'Pending/UNC PCs MUST NEVER appear in Thực tế');
  assert.equal(filteredEmpty.actualTotalVnd, 0);
  assert.equal(filteredEmpty.projectedItems.length, 2, 'Dự kiến MUST include pending PCs/obligations');
  assert.equal(filteredEmpty.projectedTotalVnd, 31754000);

  // 2. Mixed verified + pending -> Thực tế shows ONLY verified paidVnd (4,500,000), NOT totalVnd (6,000,000) or pending PCs!
  const reportMixed = buildRichUnifiedReport({ mode: 'actual', withVerifiedDebit: true });
  const filteredMixed = hubMod.filterGroupIICostsDrilldownItems(reportMixed, 'actual');
  assert.equal(filteredMixed.actualItems.length, 1);
  assert.equal(filteredMixed.actualItems[0].voucherNo, 'PC0003');
  assert.equal(filteredMixed.actualItems[0].verifiedPaidVnd, 4500000);
  assert.equal(filteredMixed.actualTotalVnd, 4500000);
  assert.equal(filteredMixed.projectedItems.length, 3);
  assert.equal(filteredMixed.projectedTotalVnd, 37754000);

  // 3. Real DOM modal verification in Actual, Projected & Compare modes + clickable order link
  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);
  const openedOrders = [];

  const cleanup = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_KTTH,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    onOpenOrderDetail: (code) => openedOrders.push(code),
    client: {
      getUnifiedSummaryReport: async (q) => buildRichUnifiedReport({ mode: q.mode || 'actual', withVerifiedDebit: true })
    }
  }, { section: 'reports', subTab: 'unified_summary', mode: 'actual', periodType: 'month', periodKey: '2027-01' });
  await tick(50);

  host.querySelector('[data-action="open-unified-drilldown"][data-group-id="GROUP_II_COSTS"]').click();
  await tick(20);
  const modal = doc.querySelector('[data-unified-drilldown-modal="GROUP_II_COSTS"]');
  assert.ok(modal, 'GROUP_II_COSTS drilldown modal must open');
  assert.equal(modal.getAttribute('data-drilldown-mode'), 'actual');

  // In Actual mode: ONLY PC0003 (4,500,000đ) is shown — PC0001 & PC0002 are strictly absent!
  const actSec = modal.querySelector('[data-drilldown-section="actual"]');
  assert.ok(actSec);
  assert.equal(modal.querySelector('[data-drilldown-section="projected"]'), null, 'Actual mode must not render projected section');
  assert.equal(actSec.textContent.includes('PC0001'), false, 'Pending PC0001 must NOT appear in Thực tế');
  assert.equal(actSec.textContent.includes('PC0002'), false, 'UNC-waiting PC0002 must NOT appear in Thực tế');
  assert.ok(actSec.textContent.includes('PC0003'));
  assert.ok(actSec.textContent.includes('4,500,000đ'));
  assert.ok(actSec.querySelector('[data-drilldown-date-axes="true"]').textContent.includes('Sao kê: 2027-01-09'));

  // Switch modal tab to Dự kiến -> now PC0001, PC0002, PC0003 all appear with paid vs remaining breakdown!
  modal.querySelector('[data-drilldown-mode-btn="projected"]').click();
  await tick(20);
  const projSec = modal.querySelector('[data-drilldown-section="projected"]');
  assert.ok(projSec);
  assert.ok(projSec.textContent.includes('PC0001'));
  assert.ok(projSec.textContent.includes('PC0002'));
  assert.ok(projSec.textContent.includes('PC0003'));

  // Click clickable order code inside drilldown -> navigates to order detail
  projSec.querySelector('[data-action="drilldown-open-order"][data-order-code="TIMESBK7002"]').click();
  assert.deepEqual(openedOrders, ['TIMESBK7002']);

  cleanup();
}));

// ============================================================================
// TC02 (M13): CEO Debt 2-Way UI, CNGD-2027-001 Sub-ledger & Scoped Lock Banner
// ============================================================================
test('v6.11.77 [TC02] M13 CEO Debt 2-Way UI: Phải trả vs Phải thu, Principal vs Interest, CNGD-2027-001 sub-ledger & scoped lock banner (0 block on other tabs)', withDom(1366, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');

  const directorDebtFixture = {
    ok: true,
    openingBalanceStatus: 'PENDING_VERIFICATION',
    openingVerified: false,
    agreements: [
      {
        agreementCode: 'CNGD-2027-001',
        directorParty: 'Mai Khánh Linh',
        debtDirection: 'COMPANY_BORROWS_CEO',
        openingPrincipalVnd: 50000000,
        principalIncreaseVnd: 20000000,
        principalRepaidVnd: 10000000,
        closingPrincipalVnd: 60000000,
        interestOutVnd: 1200000,
        startDate: '2027-01-01',
        dueDate: '2027-06-30',
        status: 'active',
        movements: [
          { ledgerEntryId: 'DDEB0001', entryDate: '2027-01-05', direction: 'IN', amount: 20000000, isInterest: false, note: 'GĐ cho công ty vay lưu động' },
          { ledgerEntryId: 'DDEB0002', entryDate: '2027-01-20', direction: 'OUT', amount: 1200000, isInterest: true, note: 'Trả lãi tháng 1 tách riêng gốc' }
        ]
      },
      {
        agreementCode: 'CNGD-2027-002',
        directorParty: 'Phạm Quang Huy',
        debtDirection: 'CEO_BORROWS_COMPANY',
        openingPrincipalVnd: 0,
        principalIncreaseVnd: 15000000,
        principalRepaidVnd: 5000000,
        closingPrincipalVnd: 10000000,
        interestInVnd: 300000,
        startDate: '2027-01-10',
        status: 'active',
        movements: []
      }
    ],
    parties: [
      { partyName: 'Mai Khánh Linh', active: true, openingBalance: 50000000, openingStatus: 'PENDING_VERIFICATION', totalPrincipalIn: 20000000, totalPrincipalOut: 10000000, closingPrincipalBalance: 60000000, totalInterestIn: 0, totalInterestOut: 1200000, movements: [] },
      { partyName: 'Phạm Quang Huy', active: true, openingBalance: 0, openingStatus: 'VERIFIED', totalPrincipalIn: 5000000, totalPrincipalOut: 15000000, closingPrincipalBalance: -10000000, totalInterestIn: 300000, totalInterestOut: 0, movements: [] }
    ]
  };

  // Pure ViewModel assertions: 2-way separation + principal vs interest + scoped lock
  const vm = hubMod.buildCeoDebt2WayViewModel(directorDebtFixture);
  assert.equal(vm.companyOwesDirector.closingPrincipalVnd, 60000000);
  assert.equal(vm.companyOwesDirector.interestTotalVnd, 1200000);
  assert.equal(vm.directorOwesCompany.closingPrincipalVnd, 10000000);
  assert.equal(vm.directorOwesCompany.interestTotalVnd, 300000);
  assert.equal(vm.agreements.length, 2);
  assert.equal(vm.openingLock.locked, true);
  assert.equal(vm.openingLock.scope, 'ceo_debt_only');
  assert.equal(vm.openingLock.blocksOtherFinanceOps, false);

  // Real Happy DOM verification
  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const cleanup = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_KTTH,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      listDirectorDebt: async () => directorDebtFixture,
      getUnifiedSummaryReport: async () => buildRichUnifiedReport()
    }
  }, { section: 'debts', subTab: 'director_debt' });
  await tick(50);

  // 1. Scoped lock banner visible + Thu/Chi buttons disabled while Opening Balance button remains enabled!
  const lockBanner = host.querySelector('[data-ceo-debt-opening-lock-banner="true"]');
  assert.ok(lockBanner, 'Unverified 01/01/2027 opening balance MUST show scoped lock banner');
  assert.equal(lockBanner.getAttribute('data-lock-scope'), 'ceo_debt_only');
  assert.ok(lockBanner.textContent.includes('CHỈ áp dụng riêng cho Công nợ Giám đốc'));
  assert.equal(host.querySelector('[data-action="director-debt-thu"]').disabled, true);
  assert.equal(host.querySelector('[data-action="director-debt-chi"]').disabled, true);
  assert.equal(host.querySelector('[data-action="open-director-opening-balance"]').disabled, false, 'Opening balance setup must remain accessible');

  // 2. Separate Phải trả vs Phải thu summary cards + separate Principal vs Interest metrics
  const payCard = host.querySelector('[data-ceo-debt-ledger="company_owes_director"]');
  const recCard = host.querySelector('[data-ceo-debt-ledger="director_owes_company"]');
  assert.ok(payCard && recCard);
  assert.ok(payCard.textContent.includes('Phải trả (Công ty vay GĐ)'));
  assert.ok(payCard.textContent.includes('60,000,000đ'));
  assert.ok(payCard.textContent.includes('1,200,000đ'));
  assert.ok(recCard.textContent.includes('Phải thu (GĐ vay Công ty)'));
  assert.ok(recCard.textContent.includes('10,000,000đ'));
  assert.ok(recCard.textContent.includes('300,000đ'));

  // 3. Per-agreement CNGD-2027-001 & CNGD-2027-002 sub-ledger table + direction filter + modal
  assert.ok(host.querySelector('[data-ceo-agreement-row="CNGD-2027-001"]'));
  assert.ok(host.querySelector('[data-ceo-agreement-row="CNGD-2027-002"]'));

  host.querySelector('[data-ceo-debt-direction-filter="PHAI_THU"]').click();
  await tick(20);
  assert.equal(host.querySelector('[data-ceo-agreement-row="CNGD-2027-001"]'), null);
  assert.ok(host.querySelector('[data-ceo-agreement-row="CNGD-2027-002"]'));

  host.querySelector('[data-ceo-debt-direction-filter="ALL"]').click();
  await tick(20);
  host.querySelector('[data-action="open-ceo-agreement-subledger"][data-agreement-code="CNGD-2027-001"]').click();
  await tick(20);
  const agModal = doc.querySelector('[data-ceo-agreement-subledger-modal="CNGD-2027-001"]');
  assert.ok(agModal, 'Clicking CNGD-2027-001 must open per-agreement sub-ledger modal');
  assert.ok(agModal.textContent.includes('60,000,000đ'));
  assert.ok(agModal.textContent.includes('1,200,000đ'));
  assert.ok(agModal.textContent.includes('Lãi (tách riêng)'));
  agModal.querySelector('.ops-modal-close').click();

  // 4. Scoped lock NEVER blocks navigating to other finance zones (e.g. Báo cáo)
  host.querySelector('[data-zone-nav-btn="reports"]').click();
  await tick(50);
  assert.ok(host.querySelector('[data-unified-summary-report="true"]'), 'CEO Debt lock MUST NEVER block Báo cáo or other finance tabs');

  cleanup();
}));

// ============================================================================
// TC03 (M16): Reserve Fund Default Current Month, Unset Budget & 3-Layer Link
// ============================================================================
test('v6.11.77 [TC03] M16 Reserve Fund UI & Excel: defaults to current VN month (no hardcoded 6), unset budget shows "Chưa đặt ngân sách", separate Trích dự phòng vs Thực chi quỹ', withDom(1366, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const vnNow = hubMod.getCurrentVnYearMonth();

  // 1. Default month picker opens at current VN month when params.month is omitted
  const queriedMonths = [];
  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const cleanup = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_KTTH,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getReserveFund2027: async ({ month }) => {
        queriedMonths.push(month);
        return {
          ok: true,
          canEdit: true,
          year: Math.max(2027, vnNow.year),
          month,
          items: [
            { code: 'DP-DULICH', label: 'Du lịch nhân sự', isDefault: true, fromMonth: 1, toMonth: 12, budgetConfigured: true, annualBudget: 120000000, actualNetSpend: 5000000 },
            { code: 'DP-THUONG', label: 'Thưởng dự kiến', isDefault: true, fromMonth: 1, toMonth: 12, budgetConfigured: false, annualBudget: null, actualNetSpend: 0 }
          ]
        };
      }
    }
  }, { section: 'reports', subTab: 'reserve_funds' });
  await tick(50);

  assert.equal(queriedMonths[0], vnNow.month, 'Reserve fund API must query current VN month by default (not hardcoded 6)');
  const pickerBtn = host.querySelector('[data-reserve-month-picker="true"]');
  assert.ok(pickerBtn.textContent.includes(`Tháng ${vnNow.month}/`), `Month picker must default to current VN month ${vnNow.month}`);
  assert.ok(host.querySelector('[data-dp-code="DP-THUONG"]').textContent.includes('Chưa đặt ngân sách'));
  assert.ok(host.querySelector('[data-reserve-3layer-note="true"]').textContent.includes('Trích dự phòng (kế hoạch)'));
  assert.ok(host.querySelector('[data-reserve-3layer-note="true"]').textContent.includes('Thực chi quỹ (đối soát)'));
  cleanup();

  // 2. Excel export for unset budget MUST write "Chưa đặt ngân sách" (NOT coerce to 0!) & default filename uses current VN month
  const xlsxRes = hubMod.exportReserveFunds2027Xlsx({
    download: false,
    items: [
      { code: 'DP-DULICH', label: 'Du lịch nhân sự', budgetConfigured: true, annualBudget: 120000000, accruedYtd: 10000000, actualNetSpend: 0, remainingBudget: 120000000, fromMonth: 1, toMonth: 12, monthlyPlan: new Array(12).fill(10000000) },
      { code: 'DP-THUONG', label: 'Thưởng dự kiến', budgetConfigured: false, annualBudget: null, accruedYtd: null, actualNetSpend: 0, remainingBudget: null, fromMonth: 1, toMonth: 12, monthlyPlan: new Array(12).fill(null) }
    ]
  });
  assert.equal(xlsxRes.ok, true);
  assert.ok(xlsxRes.filename.includes(`_T${String(vnNow.month).padStart(2, '0')}.xlsx`), 'Default xlsx filename must use current VN month');
  const entries = extractZipStoreEntries(xlsxRes.bytes);
  const sheetXml = entries.get('xl/worksheets/sheet1.xml');
  assert.ok(sheetXml.includes('Chưa đặt ngân sách'), 'Unconfigured reserve fund must export "Chưa đặt ngân sách" in Excel, NOT fake 0');
  assert.ok(sheetXml.includes('<v>120000000</v>'), 'Configured reserve fund keeps real integer value');

  // 3. Unified Summary Report renders separate Trích dự phòng (kế hoạch) in Dự kiến & Thực chi quỹ (đối soát) in Thực tế + Cashflow note
  const hostRep = doc.createElement('div');
  hostRep.id = 'tt-ops-root';
  doc.body.appendChild(hostRep);
  const cleanRep = await hubMod.mountOpsFinanceHubView(hostRep, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getUnifiedSummaryReport: async () => buildRichUnifiedReport({ mode: 'compare' })
    }
  }, { section: 'reports', subTab: 'unified_summary', mode: 'compare', periodType: 'month', periodKey: '2027-01' });
  await tick(50);

  // [LẦN 2 v6.11.89] Duplicate 3-layer Reserve Fund block below Unified Summary Report was removed per client request;
  // reserve lines remain inside the 7-group report table (group VII) & separate [Quỹ dự phòng] tab stays intact.
  const rfBlock = hostRep.querySelector('[data-unified-reserve-3layer="true"]');
  assert.equal(rfBlock, null, 'Duplicate Reserve Fund block below Unified Summary Report must be removed');
  assert.ok(hostRep.querySelector('[data-report-view-tab="reserve_funds"]'), 'Dedicated Quỹ dự phòng tab button must remain');
  const rfAccrualRow = hostRep.querySelector('[data-unified-subrow="reserve_fund_accrual"]');
  const rfSpendRow = hostRep.querySelector('[data-unified-subrow="reserve_fund_actual_spend"]');
  const rfVarRow = hostRep.querySelector('[data-unified-subrow="reserve_fund_variance"]');
  assert.ok(rfAccrualRow && rfAccrualRow.textContent.includes('11,666,666'), 'Projected monthly reserve accrual must remain in Group VII table');
  assert.ok(rfSpendRow && rfSpendRow.textContent.includes('1,000,000'), 'Actual reserve spend must remain in Group VII table');
  assert.ok(rfVarRow && rfVarRow.textContent.includes('10,666,666'), 'Reserve variance must remain in Group VII table');

  // Cashflow modal confirms 0% double-counting
  hostRep.querySelector('[data-action="open-unified-cashflow"][data-surface="desktop"]').click();
  await tick(20);
  const cfModal = doc.querySelector('[data-unified-cashflow-modal="true"]');
  assert.ok(cfModal.querySelector('[data-cashflow-reserve-note="true"]').textContent.includes('0% trừ kép'));
  cfModal.querySelector('.ops-modal-close').click();

  cleanRep();
}));

// ============================================================================
// TC04 (M17): Monthly Report V3–V10 Identities, 4 Date Axes & Period Separation
// ============================================================================
test('v6.11.77 [TC04] M17 Monthly Report: V3–V10 (V6=V3-V4, V7=V3-V4-V5, V8=V9+V10), 4 Date Axes, Year-2001 warning & Month/Quarter/Year separation', withDom(1366, async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');

  const extracted = hubMod.extractReportV3V10CountersUi(buildRichUnifiedReport());
  assert.equal(extracted.present, true);
  assert.equal(extracted.v6, extracted.v3 - extracted.v4);
  assert.equal(extracted.v7, extracted.v3 - extracted.v4 - extracted.v5);
  assert.equal(extracted.v8, extracted.v9 + extracted.v10);
  assert.equal(extracted.identitiesHold, true);

  const host = doc.createElement('div');
  host.id = 'tt-ops-root';
  doc.body.appendChild(host);

  const cleanup = await hubMod.mountOpsFinanceHubView(host, {
    doc,
    actor: ACTOR_KTTH,
    bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
    client: {
      getUnifiedSummaryReport: async (q) => buildRichUnifiedReport({
        mode: q.mode || 'actual',
        periodType: q.periodType || 'month',
        periodKey: q.periodKey || '2027-01'
      })
    }
  }, { section: 'reports', subTab: 'unified_summary', mode: 'actual', periodType: 'month', periodKey: '2027-01' });
  await tick(50);

  // 4 Date Axes strip + period scope badge
  const axesStrip = host.querySelector('[data-unified-4-date-axes="true"]');
  assert.ok(axesStrip);
  assert.equal(axesStrip.getAttribute('data-unified-period-scope'), 'month');
  assert.ok(axesStrip.textContent.includes('1. Ngày đặt / KPI'));
  assert.ok(axesStrip.textContent.includes('2. Hoàn thành DV (CO)'));
  assert.ok(axesStrip.textContent.includes('3. Sao kê NH'));
  assert.ok(axesStrip.textContent.includes('4. Kỳ chi phí'));

  // V3–V10 card with exact verified identities
  const vCard = host.querySelector('[data-unified-v3-v10-summary="true"]');
  assert.ok(vCard);
  assert.equal(vCard.getAttribute('data-v3-v10-identities-hold'), 'true');
  assert.equal(vCard.querySelector('[data-v-metric="V6"] .ops-ur-v3v10-v').textContent.trim(), '18');
  assert.equal(vCard.querySelector('[data-v-metric="V7"] .ops-ur-v3v10-v').textContent.trim(), '15');
  assert.equal(vCard.querySelector('[data-v-metric="V8"] .ops-ur-v3v10-v').textContent.trim(), '18');

  // Switch Quarter & Year -> period scope updates cleanly
  host.querySelector('[data-unified-period-type="quarter"]').click();
  await tick(40);
  assert.equal(host.querySelector('[data-unified-4-date-axes="true"]').getAttribute('data-unified-period-scope'), 'quarter');

  host.querySelector('[data-unified-period-type="year"]').click();
  await tick(40);
  assert.equal(host.querySelector('[data-unified-4-date-axes="true"]').getAttribute('data-unified-period-scope'), 'year');

  // Data Checks modal shows Year-2001 placeholder CO warning
  host.querySelector('[data-action="open-unified-datachecks"][data-surface="desktop"]').click();
  await tick(20);
  const dcModal = doc.querySelector('[data-unified-datachecks-modal="true"]');
  assert.ok(dcModal.querySelector('[data-invalid-checkout-2001-warning="true"]').textContent.includes('<= 2001'));
  dcModal.querySelector('.ops-modal-close').click();

  cleanup();
}));

// ============================================================================
// TC05 (M14/M15/M16): OpsFinanceDrawer — Dynamic Current Month, Pending PC Badge, STK & Voucher Guards
// ============================================================================
test('v6.11.77 [TC05] OpsFinanceDrawer: loadDynamicReserveFundsCatalog defaults to current VN month (no hardcoded 6), pending PC badge, M14 STK unverified & M15 CTV promo isolation', withDom(1280, async (win, doc) => {
  const drawerMod = await importEsm('src', 'views', 'ops', 'OpsFinanceDrawer.js');
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const vnNow = hubMod.getCurrentVnYearMonth();

  // 1. loadDynamicReserveFundsCatalog passes current VN month (NOT 6) when omitted
  let queriedArg = null;
  const catalog = await drawerMod.loadDynamicReserveFundsCatalog({
    getReserveFund2027: async (arg) => {
      queriedArg = arg;
      return { ok: true, items: [{ code: 'DP-YEP', label: 'YEP / Tổng kết năm' }] };
    }
  });
  assert.equal(queriedArg.month, vnNow.month, 'Drawer reserve catalog MUST default to current VN month');
  assert.ok(catalog.some((x) => x.code === 'DP-YEP'));

  // 2. Finance Drawer marks pending PC clearly + M14 STK unverified + M15 filters out CTV promo vouchers
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  const drawer = drawerMod.openOpsFinanceDrawer(
    { orderCode: 'TIMESBK7099', totalReceivable: 10000000, actualReceived: 10000000, totalPayable: 8000000, actualPaid: 0 },
    {
      doc,
      actor: ACTOR_KTTH,
      bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
      client: {
        listVouchers: async () => ({
          vouchers: [
            { voucherNo: 'PC0099', voucherType: 'PC', amount: 8000000, status: 'approved_pending_transfer', statementVerified: false, partyName: 'KS Test' }
          ]
        }),
        listSupplierFunds: async () => ({
          accounts: [
            { fundAccountId: 'FUND_AG', supplierCode: 'AG', supplierName: 'Thế Giới Vé Rẻ', balanceVnd: 50000000, stkVerified: false, stkStatus: 'CHUA_XAC_MINH' }
          ]
        }),
        listSupplierVouchers: async () => ({
          vouchers: [
            { voucherKey: 'SVCH__KS1__001', voucherCode: 'VC001', supplierName: 'KS A', status: 'AVAILABLE' },
            { voucherKey: 'CTV_PROMO_1', voucherCode: 'PROMO10', supplierName: 'CTV Promo', status: 'AVAILABLE', isCtvPromo: true }
          ]
        })
      }
    },
    root
  );
  await tick(40);

  // Pending PC shows explicit unverified payment badge
  const pendBadge = root.querySelector('[data-unverified-payment="true"]');
  assert.ok(pendBadge && pendBadge.textContent.includes('Chưa tính Thực chi'));

  // Open PC form -> check M14 STK warning & M15 CTV promo isolation
  root.querySelector('[data-action="create-pc"]').click();
  await tick(20);
  const disbSel = root.querySelector('[data-field="disbursement-method"]');
  disbSel.value = 'SUPPLIER_FUND';
  disbSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(30);
  const fundOpts = Array.from(root.querySelector('[data-field="supplier-fund-id"]').options).map((o) => o.textContent);
  assert.ok(fundOpts.some((t) => t.includes('Chờ xác minh STK')), 'Unverified AG/KK fund must show Chờ xác minh STK');

  disbSel.value = 'SUPPLIER_VOUCHER';
  disbSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(30);
  const vchVals = Array.from(root.querySelector('[data-field="supplier-voucher-key"]').options).map((o) => o.value);
  assert.ok(vchVals.includes('SVCH__KS1__001'));
  assert.equal(vchVals.includes('CTV_PROMO_1'), false, 'CTV promo voucher MUST NEVER be mixed into Supplier Vouchers');

  drawer.close();
}));

// ============================================================================
// TC06: Strict Hygiene — Zero Unicode Emoji, Zero External CDN, No Hardcoded Month 6
// ============================================================================
test('v6.11.77 [TC06] Hygiene: ZERO Unicode Emoji, ZERO External CDN & ZERO hardcoded month=6 default across owned files', () => {
  for (const rel of OWNED_FILES) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji violation in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN violation in ${rel}`);
  }
  const hubSrc = readRepo('src/views/ops/OpsFinanceHubView.js');
  const drawerSrc = readRepo('src/views/ops/OpsFinanceDrawer.js');
  assert.equal(/month\s*=\s*6\b/.test(hubSrc), false, 'OpsFinanceHubView.js must not hardcode default month = 6');
  assert.equal(/month\s*=\s*6\b/.test(drawerSrc), false, 'OpsFinanceDrawer.js must not hardcode default month = 6');
  assert.equal(/initRfMonth\s*=.*:\s*6\s*;/.test(hubSrc), false, 'initRfMonth must not fall back to hardcoded 6');
});
