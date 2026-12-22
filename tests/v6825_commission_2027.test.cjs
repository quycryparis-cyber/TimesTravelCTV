'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const importEsm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

test('v6.8.25 Pillar 1 [1/7]: parseNormalizedCommissionSheetTab ignores free-text notes & marks blank rule as RULE_MISSING ("Chưa có quy tắc") without defaulting to 0% or copying others', async () => {
  const api = await importEsm('functions/api/ops-commissions.js');

  const sheetRows = [
    {
      staffId: 'nv001',
      staffName: 'Nguyễn Minh',
      role: 'sales',
      branch: 'VPĐN',
      effectiveFrom: '2027-01-01',
      tier1Min: 0,
      tier1Max: 19999999,
      tier1RatePct: 15,
      tier2Min: 20000000,
      tier2Max: '',
      tier2RatePct: 20,
      kpiGroup: 'REWARD_OVER_5PCT',
      kpiTargetVnd: 25000000,
      notes: 'Tự do: thưởng 99% nếu thích',
      freeText: '99%'
    },
    {
      staffId: 'NV002',
      staffName: 'Trần Trống Quy Tắc',
      role: 'sales',
      branch: 'VPĐN',
      effectiveFrom: '2027-01-01',
      kpiGroup: 'NO_KPI',
      notes: 'Ghi chú tự do 30% không được đọc vào công thức'
    }
  ];

  const parsed = api.parseNormalizedCommissionSheetTab(sheetRows);
  assert.equal(parsed.length, 2);

  const r1 = parsed.find((r) => r.staffId === 'NV001');
  const r2 = parsed.find((r) => r.staffId === 'NV002');
  assert.equal(r1.ruleStatus, 'READY');
  assert.equal(r1.tiers.length, 2);
  assert.equal(r1.notes, undefined, 'Free-text notes must never be carried into rule formula');
  assert.equal(r1.freeText, undefined, 'Free-text columns must be dropped');

  assert.equal(r2.ruleStatus, 'RULE_MISSING');
  assert.equal(r2.ruleStatusLabel, 'Chưa có quy tắc');
  assert.equal(r2.baseRatePct, null, 'Blank rule must NEVER default to 0%');

  const batch = api.computeCommission2027Batch({
    payoutPeriod: '2027-02',
    mode: 'simulation',
    sheetRows,
    orders: [
      {
        orderCode: 'ORD-BLANK-1',
        staffId: 'NV002',
        branch: 'VPĐN',
        bookingDate: '2027-02-05',
        eligibleDate: '2027-02-10',
        totalReceivable: 20000000,
        totalNet: 12000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      }
    ]
  });

  const row2 = batch.rows.find((r) => r.staffId === 'NV002');
  assert.equal(row2.statusCode, 'RULE_MISSING');
  assert.equal(row2.statusLabel, 'Chưa có quy tắc');
  assert.equal(row2.tierRatePct, null, 'Must not copy NV001 rule or default to 0%');
  assert.equal(row2.grossCommissionVnd, null);
  assert.equal(row2.netPayableThisPeriodVnd, null);
});

test('v6.8.25 Pillar 2 [2/7]: Boundary < 2027-01-01 (legacy 2026) vs >= 2027-01-01 (new 2027) & late full payment retroactive delta (truy lĩnh) without mutating locked period', async () => {
  const api = await importEsm('functions/api/ops-commissions.js');

  const res = api.computeCommission2027Batch({
    payoutPeriod: '2027-02',
    mode: 'simulation',
    legacyRatePct: 15,
    sheetRows: [
      {
        staffId: 'NV001',
        staffName: 'Sales A',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        tiers: [
          { minProfitVnd: 0, maxProfitVnd: 19999999, ratePct: 15 },
          { minProfitVnd: 20000000, maxProfitVnd: null, ratePct: 20 }
        ],
        kpiGroup: 'NO_KPI'
      }
    ],
    orders: [
      // Legacy order booked in 2026-12, paid fully in 2027-02 -> LEGACY_2026 in 2027-02
      {
        orderCode: 'BK-2026-LATE',
        staffId: 'NV001',
        branch: 'VPĐN',
        bookingDate: '2026-12-28',
        eligibleDate: '2027-02-04',
        totalReceivable: 20000000,
        totalNet: 10000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      },
      // 2027-01 order settled on time in 2027-01: 15,000,000 profit -> 15% = 2,250,000
      {
        orderCode: 'BK-2027-01A',
        staffId: 'NV001',
        branch: 'VPĐN',
        bookingDate: '2027-01-05',
        eligibleDate: '2027-01-18',
        totalReceivable: 35000000,
        totalNet: 20000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      },
      // 2027-01 order paid late in 2027-02: +10,000,000 profit -> bookingMonth 2027-01 total = 25,000,000 -> flat 20% = 5,000,000
      // Retroactive delta paid in 2027-02 = 5,000,000 - 2,250,000 = 2,750,000
      {
        orderCode: 'BK-2027-01B',
        staffId: 'NV001',
        branch: 'VPĐN',
        bookingDate: '2027-01-25',
        eligibleDate: '2027-02-06',
        totalReceivable: 25000000,
        totalNet: 15000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      }
    ]
  });

  const legacyRow = res.rows.find((r) => r.staffId === 'NV001' && r.regime === 'LEGACY_2026');
  const new2027Row = res.rows.find((r) => r.staffId === 'NV001' && r.regime === 'NEW_2027');

  assert.ok(legacyRow, 'Must emit separate LEGACY_2026 row for bookingDate < 2027-01-01');
  assert.equal(legacyRow.regimeLabel, '2026 cũ');
  assert.equal(legacyRow.orderProfitVnd, 10000000);
  assert.equal(legacyRow.grossCommissionVnd, 1500000);
  assert.equal(legacyRow.lockedPeriodUntouched, true);

  assert.ok(new2027Row, 'Must emit NEW_2027 row for bookingDate >= 2027-01-01');
  assert.equal(new2027Row.regimeLabel, '2027 mới');
  assert.equal(new2027Row.retroactiveAdjustmentVnd, 2750000, 'Late 2027-01 order lifts 2027-01 flat tier from 15% to 20% => delta 2,750,000');
  assert.equal(new2027Row.retroactiveDetails[0].bookingMonth, '2027-01');
  assert.equal(new2027Row.retroactiveDetails[0].lockedPeriodUntouched, true);
});

test('v6.8.25 Pillar 3 [3/7]: Sales profit = totalReceivable - totalNet - directOrderCosts (no double NET, no OpEx) & Lan Anh 1% confirmed vs PENDING_CONFIRMATION ("Chờ xác nhận")', async () => {
  const api = await importEsm('functions/api/ops-commissions.js');

  const sheetRows = [
    {
      staffId: 'NV010',
      staffName: 'Sales Profit Check',
      role: 'sales',
      branch: 'VPĐN',
      effectiveFrom: '2027-01-01',
      baseRatePct: 20,
      kpiGroup: 'NO_KPI'
    },
    {
      staffId: 'NV_LAN_ANH',
      staffName: 'Kế toán Lan Anh',
      role: 'accountant',
      branch: 'VPĐN',
      effectiveFrom: '2027-01-01',
      exceptionType: 'COMPANY_NET_PROFIT_1PCT',
      exceptionRatePct: 1,
      kpiGroup: 'NO_KPI'
    }
  ];

  const orders = [
    {
      orderCode: 'BK-PROFIT-1',
      staffId: 'NV010',
      branch: 'VPĐN',
      bookingDate: '2027-02-02',
      eligibleDate: '2027-02-03',
      totalReceivable: 50000000,
      totalNet: 38000000,
      directOrderCosts: 2000000,
      operatingExpenses: 15000000, // MUST be ignored for Sales!
      status: 'confirmed',
      isFullyPaid: true
    }
  ];

  // Case A: Lan Anh confirmed company net profit prev month = 250,000,000 => 1% = 2,500,000
  const withConfirmed = api.computeCommission2027Batch({
    payoutPeriod: '2027-02',
    mode: 'simulation',
    confirmedCompanyNetProfitPrevMonth: 250000000,
    sheetRows,
    orders
  });

  const salesRow = withConfirmed.rows.find((r) => r.staffId === 'NV010');
  assert.equal(salesRow.orderProfitVnd, 10000000, '50M - 38M - 2M = 10M (never double-subtracts NET, never subtracts OpEx)');
  assert.equal(salesRow.grossCommissionVnd, 2000000);

  const lanAnhOk = withConfirmed.rows.find((r) => r.staffId === 'NV_LAN_ANH');
  assert.equal(lanAnhOk.statusCode, 'READY');
  assert.equal(lanAnhOk.grossCommissionVnd, 2500000, '1% of 250,000,000 = 2,500,000');
  assert.equal(lanAnhOk.retained5PctVnd, 0, 'Accountant has 0% retention');
  assert.equal(lanAnhOk.netPayableThisPeriodVnd, 2500000);

  // Case B: Missing confirmedCompanyNetProfitPrevMonth => PENDING_CONFIRMATION ('Chờ xác nhận')
  const withoutConfirmed = api.computeCommission2027Batch({
    payoutPeriod: '2027-02',
    mode: 'simulation',
    confirmedCompanyNetProfitPrevMonth: null,
    sheetRows,
    orders
  });

  const lanAnhPending = withoutConfirmed.rows.find((r) => r.staffId === 'NV_LAN_ANH');
  assert.equal(lanAnhPending.statusCode, 'PENDING_CONFIRMATION');
  assert.equal(lanAnhPending.statusLabel, 'Chờ xác nhận');
  assert.equal(lanAnhPending.grossCommissionVnd, null, 'Must never guess when prev-month company net profit is missing');
});

test('v6.8.25 Pillar 4 [4/7]: Flat/cliff tier (non-progressive), noPenaltyException beats penalty, Mentor year 1 (10%) / year 2 (5%) / missing startDate, Branch Manager >= 6 KPI Sales excluding manager', async () => {
  const api = await importEsm('functions/api/ops-commissions.js');

  // Sub-test 4A: Flat tier + noPenaltyException + Mentor Year 1 (10%) & Year 2 (5%) + Missing startDate warning
  const resA = api.computeCommission2027Batch({
    payoutPeriod: '2027-03',
    mode: 'simulation',
    sheetRows: [
      {
        staffId: 'NV_MENTOR',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        tiers: [
          { minProfitVnd: 0, maxProfitVnd: 19999999, ratePct: 15 },
          { minProfitVnd: 20000000, maxProfitVnd: null, ratePct: 25 }
        ],
        kpiGroup: 'REWARD_OVER_5PCT',
        kpiTargetVnd: 20000000,
        kpiBonusPct: 5
      },
      {
        staffId: 'NV_MENTEE_Y1',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        baseRatePct: 15,
        kpiGroup: 'PENALTY_95_100',
        kpiTargetVnd: 20000000,
        kpiPenaltyPct: 5,
        noPenaltyException: true, // MUST beat PENALTY_95_100 even though profit 10M < 20M!
        mentorStaffId: 'NV_MENTOR',
        mentorStartDate: '2026-09-01' // 6 months elapsed in 2027-03 -> Year 1 = 10%
      },
      {
        staffId: 'NV_MENTEE_Y2',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        baseRatePct: 15,
        kpiGroup: 'NO_KPI',
        mentorStaffId: 'NV_MENTOR',
        mentorStartDate: '2025-10-01' // 17 months elapsed in 2027-03 -> Year 2 = 5%
      },
      {
        staffId: 'NV_MENTEE_NODATE',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        baseRatePct: 15,
        kpiGroup: 'NO_KPI',
        mentorStaffId: 'NV_MENTOR',
        mentorStartDate: '' // Missing start date -> must warn, not guess
      }
    ],
    orders: [
      // Mentor profit 30M -> Flat 25% on ENTIRE 30M = 7,500,000 (NOT progressive!) + 5% KPI over bonus = 375,000
      { orderCode: 'M1', staffId: 'NV_MENTOR', branch: 'VPĐN', bookingDate: '2027-03-01', eligibleDate: '2027-03-05', totalReceivable: 50000000, totalNet: 20000000, status: 'confirmed', isFullyPaid: true },
      // Mentee Y1 profit 10M >= 6M -> Mentor gets 10% = 1,000,000; Mentee has noPenaltyException -> penalty = 0
      { orderCode: 'M2', staffId: 'NV_MENTEE_Y1', branch: 'VPĐN', bookingDate: '2027-03-02', eligibleDate: '2027-03-06', totalReceivable: 20000000, totalNet: 10000000, status: 'confirmed', isFullyPaid: true },
      // Mentee Y2 profit 8M >= 6M -> Mentor gets 5% = 400,000
      { orderCode: 'M3', staffId: 'NV_MENTEE_Y2', branch: 'VPĐN', bookingDate: '2027-03-03', eligibleDate: '2027-03-07', totalReceivable: 18000000, totalNet: 10000000, status: 'confirmed', isFullyPaid: true },
      // Mentee missing date profit 7M >= 6M -> emits MENTOR_START_DATE_MISSING warning
      { orderCode: 'M4', staffId: 'NV_MENTEE_NODATE', branch: 'VPĐN', bookingDate: '2027-03-04', eligibleDate: '2027-03-08', totalReceivable: 17000000, totalNet: 10000000, status: 'confirmed', isFullyPaid: true }
    ]
  });

  const mentorRow = resA.rows.find((r) => r.staffId === 'NV_MENTOR');
  assert.equal(mentorRow.baseCommissionVnd, 7500000, 'Flat cliff tier: entire 30M * 25% = 7,500,000');
  assert.equal(mentorRow.kpiBonusVnd, 375000, '5% reward over KPI on 7,500,000');
  assert.equal(mentorRow.mentorBonusVnd, 1400000, 'Year 1 (10% of 10M = 1M) + Year 2 (5% of 8M = 400k) = 1.4M');
  assert.ok(mentorRow.warnings.some((w) => w.includes('MENTOR_START_DATE_MISSING:NV_MENTEE_NODATE')));

  const menteeY1 = resA.rows.find((r) => r.staffId === 'NV_MENTEE_Y1');
  assert.equal(menteeY1.kpiPenaltyVnd, 0, 'noPenaltyException === true MUST always beat penalty');
  assert.equal(menteeY1.penaltyWaivedByException, true);

  // Sub-test 4B: Branch Manager bonus — 5 Sales + 1 Manager = NOT eligible (must exclude manager from the 6!)
  const makeBranchScenario = (salesCount) => {
    const sheetRows = [
      {
        staffId: 'NV_MGR',
        role: 'manager',
        branch: 'VPPT',
        effectiveFrom: '2027-01-01',
        baseRatePct: 18,
        kpiGroup: 'REWARD_OVER_5PCT',
        kpiTargetVnd: 10000000,
        isBranchManager: true,
        branchKpiTargetVnd: 50000000,
        branchManagerBonusPct: 5
      }
    ];
    const orders = [];
    for (let i = 1; i <= salesCount; i++) {
      const sid = `NV_S${i}`;
      sheetRows.push({
        staffId: sid,
        role: 'sales',
        branch: 'VPPT',
        effectiveFrom: '2027-01-01',
        baseRatePct: 15,
        kpiGroup: 'REWARD_OVER_5PCT',
        kpiTargetVnd: 10000000
      });
      orders.push({
        orderCode: `VPPT-${i}`,
        staffId: sid,
        branch: 'VPPT',
        bookingDate: '2027-03-05',
        eligibleDate: '2027-03-10',
        totalReceivable: 25000000,
        totalNet: 10000000, // 15M profit each -> 5 sales = 75M > 50M, 6 sales = 90M > 50M
        status: 'confirmed',
        isFullyPaid: true
      });
    }
    return api.computeCommission2027Batch({ payoutPeriod: '2027-03', mode: 'simulation', sheetRows, orders });
  };

  const with5Sales = makeBranchScenario(5);
  const mgr5 = with5Sales.rows.find((r) => r.staffId === 'NV_MGR');
  assert.equal(mgr5.branchKpiSalesCount, 5, 'Manager must NOT be counted in KPI Sales headcount');
  assert.equal(mgr5.branchManagerEligible, false);
  assert.equal(mgr5.branchManagerBonusVnd, 0, '5 Sales + 1 Manager must NOT trigger Branch Manager bonus');

  const with6Sales = makeBranchScenario(6);
  const mgr6 = with6Sales.rows.find((r) => r.staffId === 'NV_MGR');
  assert.equal(mgr6.branchKpiSalesCount, 6);
  assert.equal(mgr6.branchManagerEligible, true);
  assert.equal(mgr6.branchManagerBonusVnd, 2000000, '(90M - 50M) * 5% = 2,000,000');
});

test('v6.8.25 Pillar 5 [5/7]: 5% retention for Sales vs 0% for Accountant, resigned mid-year ("Chờ Giám đốc chốt"), cancelled after lock emits ADJUSTMENT_NEXT_PERIOD without mutating locked period', async () => {
  const api = await importEsm('functions/api/ops-commissions.js');

  const res = api.computeCommission2027Batch({
    payoutPeriod: '2027-04',
    mode: 'simulation',
    confirmedCompanyNetProfitPrevMonth: 100000000,
    sheetRows: [
      {
        staffId: 'NV_SALES_ACTIVE',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        baseRatePct: 20,
        kpiGroup: 'NO_KPI',
        employmentStatus: 'active'
      },
      {
        staffId: 'NV_SALES_RESIGNED',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        baseRatePct: 20,
        kpiGroup: 'NO_KPI',
        employmentStatus: 'resigned_mid_year'
      },
      {
        staffId: 'NV_ACC',
        role: 'accountant',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        exceptionType: 'COMPANY_NET_PROFIT_1PCT',
        exceptionRatePct: 1,
        kpiGroup: 'NO_KPI'
      }
    ],
    orders: [
      {
        orderCode: 'S-ACT-1',
        staffId: 'NV_SALES_ACTIVE',
        branch: 'VPĐN',
        bookingDate: '2027-04-02',
        eligibleDate: '2027-04-04',
        totalReceivable: 30000000,
        totalNet: 20000000, // 10M profit -> 20% = 2,000,000 gross, 5% retained = 100,000, net = 1,900,000
        status: 'confirmed',
        isFullyPaid: true
      },
      {
        orderCode: 'S-RES-1',
        staffId: 'NV_SALES_RESIGNED',
        branch: 'VPĐN',
        bookingDate: '2027-04-03',
        eligibleDate: '2027-04-05',
        totalReceivable: 20000000,
        totalNet: 10000000, // 10M profit -> 2M gross, 100k retained
        status: 'confirmed',
        isFullyPaid: true
      },
      {
        orderCode: 'S-CANCEL-LOCKED',
        staffId: 'NV_SALES_ACTIVE',
        branch: 'VPĐN',
        bookingDate: '2027-03-10',
        eligibleDate: '2027-03-15',
        totalReceivable: 15000000,
        totalNet: 10000000,
        status: 'cancelled',
        wasLockedInClosedPeriod: true,
        previouslyPaidCommissionVnd: 500000
      }
    ]
  });

  const activeSales = res.rows.find((r) => r.staffId === 'NV_SALES_ACTIVE');
  assert.equal(activeSales.grossCommissionVnd, 2000000, 'Total statistics show 100% gross');
  assert.equal(activeSales.retained5PctVnd, 100000, '5% retained for Sales');
  assert.equal(activeSales.nextPeriodAdjustmentVnd, -500000, 'Negative adjustment from post-lock cancellation');
  assert.equal(activeSales.netPayableThisPeriodVnd, 1400000, '2,000,000 - 100,000 - 500,000 = 1,400,000');

  const resignedSales = res.rows.find((r) => r.staffId === 'NV_SALES_RESIGNED');
  assert.equal(resignedSales.statusCode, 'PENDING_DIRECTOR_DECISION');
  assert.equal(resignedSales.statusLabel, 'Chờ Giám đốc chốt');
  assert.equal(resignedSales.retained5PctVnd, 100000);

  const accRow = res.rows.find((r) => r.staffId === 'NV_ACC');
  assert.equal(accRow.retained5PctVnd, 0, 'Accountant must NEVER have 5% retention');

  assert.equal(res.adjustments.length, 1);
  assert.equal(res.adjustments[0].type, 'ADJUSTMENT_NEXT_PERIOD');
  assert.equal(res.adjustments[0].deltaCommissionVnd, -500000);
  assert.equal(res.adjustments[0].lockedPeriodUntouched, true);
});

test('v6.8.25 Pillar 6 [6/7]: Live 2027 mode blocked unless commission2027ApprovedByAccountant === true; dryRunSimulation runs cleanly on dummy dataset', async () => {
  const api = await importEsm('functions/api/ops-commissions.js');
  const dataset = api.buildDefaultCommission2027DryRunDataset();

  // Blocked in live mode without accountant sign-off
  const blocked = api.computeCommission2027Batch({
    ...dataset,
    mode: 'live',
    commission2027ApprovedByAccountant: false
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.liveBlocked, true);
  assert.equal(blocked.blockCode, 'ACCOUNTANT_SIMULATION_APPROVAL_REQUIRED');

  // Dry-run simulation succeeds without sign-off
  const sim = api.computeCommission2027Batch({
    ...dataset,
    mode: 'simulation',
    commission2027ApprovedByAccountant: false
  });
  assert.equal(sim.ok, true);
  assert.equal(sim.dryRun, true);
  assert.ok(sim.rows.length >= 6);
  assert.ok(sim.summary.ruleMissingCount >= 1);
  assert.ok(sim.summary.pendingDirectorDecisionCount >= 1);

  // Live mode allowed when commission2027ApprovedByAccountant === true
  const liveOk = api.computeCommission2027Batch({
    ...dataset,
    mode: 'live',
    commission2027ApprovedByAccountant: true
  });
  assert.equal(liveOk.ok, true);
  assert.equal(liveOk.liveBlocked, false);
  assert.equal(liveOk.dryRun, false);
});

test('v6.8.25 UI & Static Guard [7/7]: OpsCommissionView exposes all 10 required columns, dry-run 2027 button, Zero Emoji, and no separate commission disable toggle', () => {
  const viewSrc = read('src/views/ops/OpsCommissionView.js');
  const apiSrc = read('functions/api/ops-commissions.js');

  const requiredLabels = [
    'Mã NV',
    'Quy chế',
    'Tháng đặt',
    'Lợi nhuận đơn',
    'Nhóm KPI / Bậc toàn phần',
    'Thưởng vượt / Hướng dẫn / QL VP',
    'Giữ lại 5%',
    'Thực chi kỳ này',
    'Truy lĩnh / Điều chỉnh kỳ sau',
    'Trạng thái',
    'Chạy thử nghiệm thu bộ dữ liệu giả 2027',
    'simulate_commission_2027'
  ];
  for (const label of requiredLabels) {
    assert.ok(viewSrc.includes(label), `OpsCommissionView.js must contain "${label}"`);
  }

  assert.ok(apiSrc.includes("action === 'simulate_commission_2027'"), 'ops-commissions.js must route simulate_commission_2027 action');
  assert.ok(!/tắt hoa hồng|disableCommission|commissionDisabled/i.test(viewSrc), 'Must NOT add a separate disable-commission toggle');

  // Zero Emoji / Dingbats check
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  assert.equal(emojiRe.test(viewSrc), false, 'OpsCommissionView.js must contain Zero Emoji');
  assert.equal(emojiRe.test(apiSrc), false, 'ops-commissions.js must contain Zero Emoji');
});
