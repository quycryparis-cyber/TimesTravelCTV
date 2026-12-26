'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const importEsm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

test('v6.8.25 Pillar 1 [1/7]: parseNormalizedCommissionSheetTab ignores free-text notes & marks blank rule as PENDING_FORMULA ("Chờ công thức", null) without defaulting to 0% or copying others', async () => {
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
      kpiGroup: 'NO_KPI',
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

  assert.equal(r2.ruleStatus, 'PENDING_FORMULA');
  assert.equal(r2.ruleStatusLabel, 'Chờ công thức');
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
  assert.equal(row2.statusCode, 'PENDING_FORMULA');
  assert.equal(row2.statusLabel, 'Chờ công thức');
  assert.equal(row2.tierRatePct, null, 'Must not copy NV001 rule or default to 0%');
  assert.equal(row2.grossCommissionVnd, null);
  assert.equal(row2.netPayableThisPeriodVnd, null);
});

test('v6.8.25 Pillar 2 [2/7]: Boundary < 2027-01-01 (legacy 2026) vs >= 2027-01-01 (new 2027) & NV019 >=100tr 25% retroactive delta via bookingMonthLedger without double-counting', async () => {
  const api = await importEsm('functions/api/ops-commissions.js');

  const nv19Sheet = [
    {
      staffId: 'NV019',
      staffName: 'Sales NV019',
      role: 'sales',
      branch: 'VPĐN',
      effectiveFrom: '2027-01-01',
      tiers: [
        { minProfitVnd: 0, maxProfitVnd: 100000000, ratePct: 20, label: '<100tr (20%)' },
        { minProfitVnd: 100000000, maxProfitVnd: null, ratePct: 25, label: '>=100tr (25%)' }
      ],
      kpiGroup: 'NO_KPI',
      retentionEnabled: false
    }
  ];

  // Wave 1 (2027-01): 60M profit -> 20% = 12,000,000
  const w1 = api.computeCommission2027Batch({
    payoutPeriod: '2027-01',
    mode: 'simulation',
    sheetRows: nv19Sheet,
    orders: [
      {
        orderCode: 'BK-2027-01A',
        staffId: 'NV019',
        branch: 'VPĐN',
        bookingDate: '2027-01-05',
        eligibleDate: '2027-01-18',
        totalReceivable: 100000000,
        totalNet: 40000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      }
    ]
  });
  assert.equal(w1.rows[0].baseCommissionVnd, 12000000);
  assert.equal(w1.nextBookingMonthLedger.NV019['2027-01'].cumulativeProfitVnd, 60000000);
  assert.equal(w1.nextBookingMonthLedger.NV019['2027-01'].cumulativeCreditedVnd, 12000000);

  // Wave 2 (2027-02): legacy 2026 order (+10M -> 15% = 1.5M) + late 2027-01 order (+45M -> total 105M >= 100M -> 25% = 26.25M; delta = 14.25M)
  const w2 = api.computeCommission2027Batch({
    payoutPeriod: '2027-02',
    mode: 'simulation',
    legacyRatePct: 15,
    sheetRows: nv19Sheet,
    bookingMonthLedger: w1.nextBookingMonthLedger,
    orders: [
      {
        orderCode: 'BK-2026-LATE',
        staffId: 'NV019',
        branch: 'VPĐN',
        bookingDate: '2026-12-28',
        eligibleDate: '2027-02-04',
        totalReceivable: 20000000,
        totalNet: 10000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      },
      {
        orderCode: 'BK-2027-01B',
        staffId: 'NV019',
        branch: 'VPĐN',
        bookingDate: '2027-01-25',
        eligibleDate: '2027-02-06',
        totalReceivable: 65000000,
        totalNet: 20000000,
        directOrderCosts: 0,
        status: 'confirmed',
        isFullyPaid: true
      }
    ]
  });

  const legacyRow = w2.rows.find((r) => r.staffId === 'NV019' && r.regime === 'LEGACY_2026');
  const new2027Row = w2.rows.find((r) => r.staffId === 'NV019' && r.regime === 'NEW_2027');

  assert.ok(legacyRow, 'Must emit separate LEGACY_2026 row for bookingDate < 2027-01-01');
  assert.equal(legacyRow.regimeLabel, '2026 cũ');
  assert.equal(legacyRow.orderProfitVnd, 10000000);
  assert.equal(legacyRow.grossCommissionVnd, 1500000);
  assert.equal(legacyRow.lockedPeriodUntouched, true);

  assert.ok(new2027Row, 'Must emit NEW_2027 row for bookingDate >= 2027-01-01');
  assert.equal(new2027Row.regimeLabel, '2027 mới');
  assert.equal(new2027Row.retroactiveAdjustmentVnd, 14250000, 'Late 2027-01 order lifts 2027-01 from 60M (20%) to 105M (25%) => delta 14,250,000');
  assert.equal(new2027Row.retroactiveDetails[0].bookingMonth, '2027-01');
  assert.equal(new2027Row.retroactiveDetails[0].lockedPeriodUntouched, true);
  assert.equal(w2.nextBookingMonthLedger.NV019['2027-01'].cumulativeCreditedVnd, 26250000);
});

test('v6.8.25 Pillar 3 [3/7]: Sales profit = totalReceivable - totalNet - directOrderCosts (no double NET, no OpEx) & NV005 Lan Anh 1% confirmed vs PENDING_CONFIRMATION', async () => {
  const api = await importEsm('functions/api/ops-commissions.js');

  const sheetRows = [
    {
      staffId: 'NV010',
      staffName: 'Sales Profit Check',
      role: 'sales',
      branch: 'VPĐN',
      effectiveFrom: '2027-01-01',
      flatRatePct: 20,
      kpiGroup: 'NO_KPI',
      retentionEnabled: false
    },
    {
      staffId: 'NV005',
      staffName: 'Kế toán Lan Anh',
      role: 'accountant_general',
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

  // Case A: Lan Anh confirmed company net profit prev month = 250,000,000 => 1% = 2,500,000 (0% retention)
  const withConfirmed = api.computeCommission2027Batch({
    payoutPeriod: '2027-02',
    mode: 'simulation',
    confirmedCompanyNetProfitPrevMonth: 250000000,
    companyNetProfitPrevMonthConfirmed: true,
    sheetRows,
    orders
  });

  const salesRow = withConfirmed.rows.find((r) => r.staffId === 'NV010');
  assert.equal(salesRow.orderProfitVnd, 10000000, '50M - 38M - 2M = 10M (never double-subtracts NET, never subtracts OpEx)');
  assert.equal(salesRow.grossCommissionVnd, 2000000);

  const lanAnhOk = withConfirmed.rows.find((r) => r.staffId === 'NV005');
  assert.equal(lanAnhOk.statusCode, 'READY');
  assert.equal(lanAnhOk.grossCommissionVnd, 2500000, '1% of 250,000,000 = 2,500,000');
  assert.equal(lanAnhOk.retained5PctVnd, 0, 'Accountant has 0% retention');
  assert.equal(lanAnhOk.netPayableThisPeriodVnd, 2500000);

  // Case B: Missing confirmedCompanyNetProfitPrevMonth => PENDING_CONFIRMATION ('Chờ KT chốt LN công ty')
  const withoutConfirmed = api.computeCommission2027Batch({
    payoutPeriod: '2027-02',
    mode: 'simulation',
    confirmedCompanyNetProfitPrevMonth: null,
    companyNetProfitPrevMonthConfirmed: false,
    sheetRows,
    orders
  });

  const lanAnhPending = withoutConfirmed.rows.find((r) => r.staffId === 'NV005');
  assert.equal(lanAnhPending.statusCode, 'PENDING_CONFIRMATION');
  assert.equal(lanAnhPending.statusLabel, 'Chờ KT chốt LN công ty');
  assert.equal(lanAnhPending.grossCommissionVnd, null, 'Must never guess when prev-month company net profit is missing');
});

test('v6.8.25 Pillar 4 [4/7]: 2027 Founder rules — NV016/017/018 <95% penalty, NV021 <100% gate (keeps retro/mentor/QR), Mentor strict >6tr, NV013 +2% total DN profit >=6 KPI staff incl Tour Operator', async () => {
  const api = await importEsm('functions/api/ops-commissions.js');

  // Sub-test 4A: NV016 <95% penalty, NV017 >=95% no penalty, NV021 <100% gate, Mentor strict > 6tr & missing startDate warning
  const resA = api.computeCommission2027Batch({
    payoutPeriod: '2027-03',
    mode: 'simulation',
    bookingMonthLedger: {
      NV021: { '2027-02': { cumulativeProfitVnd: 50000000, cumulativeCreditedVnd: 10000000 } }
    },
    qrTingeeRewardByStaff: {
      NV021: { payoutVnd: 100000, pointsRedeemed: 100, carryOverPoints: 0 }
    },
    sheetRows: [
      {
        staffId: 'NV016',
        role: 'sales',
        branch: 'VPHN',
        effectiveFrom: '2027-01-01',
        flatRatePct: 20,
        kpiGroup: 'PENALTY_95',
        kpiTargetVnd: 100000000,
        retentionEnabled: false
      },
      {
        staffId: 'NV017',
        role: 'sales',
        branch: 'VPHN',
        effectiveFrom: '2027-01-01',
        flatRatePct: 20,
        kpiGroup: 'PENALTY_95',
        kpiTargetVnd: 100000000,
        retentionEnabled: false
      },
      {
        staffId: 'NV021',
        role: 'sales',
        branch: 'VPHN',
        effectiveFrom: '2027-01-01',
        flatRatePct: 20,
        kpiGroup: 'HARD_GATE_100',
        kpiTargetVnd: 100000000,
        retentionEnabled: false
      },
      {
        staffId: 'NV_MENTOR',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        tiers: [
          { minProfitVnd: 0, maxProfitVnd: 20000000, ratePct: 15 },
          { minProfitVnd: 20000000, maxProfitVnd: null, ratePct: 25 }
        ],
        kpiGroup: 'NO_KPI',
        retentionEnabled: false
      },
      {
        staffId: 'NV_MENTEE_EQ6M',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        flatRatePct: 15,
        kpiGroup: 'NO_KPI',
        mentorStaffId: 'NV_MENTOR',
        mentorStartDate: '2026-09-01'
      },
      {
        staffId: 'NV_MENTEE_Y1',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        flatRatePct: 15,
        kpiGroup: 'NO_KPI',
        mentorStaffId: 'NV_MENTOR',
        mentorStartDate: '2026-09-01' // 6 months -> 10%
      },
      {
        staffId: 'NV_MENTEE_Y2',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        flatRatePct: 15,
        kpiGroup: 'NO_KPI',
        mentorStaffId: 'NV_MENTOR',
        mentorStartDate: '2025-10-01' // 17 months -> 5%
      },
      {
        staffId: 'NV_MENTEE_NODATE',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        flatRatePct: 15,
        kpiGroup: 'NO_KPI',
        mentorStaffId: 'NV_MENTOR',
        mentorStartDate: ''
      }
    ],
    orders: [
      // NV016: 94.9M (<95% of 100M) -> shortfall 100k -> penalty 5% = 5,000đ
      { orderCode: 'K16', staffId: 'NV016', branch: 'VPHN', bookingDate: '2027-03-01', eligibleDate: '2027-03-05', totalReceivable: 150000000, totalNet: 55100000, status: 'confirmed', isFullyPaid: true },
      // NV017: 95.0M (>=95%) -> 0 penalty
      { orderCode: 'K17', staffId: 'NV017', branch: 'VPHN', bookingDate: '2027-03-01', eligibleDate: '2027-03-05', totalReceivable: 150000000, totalNet: 55000000, status: 'confirmed', isFullyPaid: true },
      // NV021: 99M current (<100% -> 0 base) + 10M late from 2027-02 (keeps +2M retro) + 100k QR Tingee
      { orderCode: 'K21-CURR', staffId: 'NV021', branch: 'VPHN', bookingDate: '2027-03-02', eligibleDate: '2027-03-06', totalReceivable: 150000000, totalNet: 51000000, status: 'confirmed', isFullyPaid: true },
      { orderCode: 'K21-LATE', staffId: 'NV021', branch: 'VPHN', bookingDate: '2027-02-20', eligibleDate: '2027-03-06', totalReceivable: 20000000, totalNet: 10000000, status: 'confirmed', isFullyPaid: true },
      // Mentor: 30M -> Flat 25% = 7,500,000
      { orderCode: 'M1', staffId: 'NV_MENTOR', branch: 'VPĐN', bookingDate: '2027-03-01', eligibleDate: '2027-03-05', totalReceivable: 50000000, totalNet: 20000000, status: 'confirmed', isFullyPaid: true },
      // Mentee EQ 6M -> strict > 6M => 0 bonus!
      { orderCode: 'M-EQ6', staffId: 'NV_MENTEE_EQ6M', branch: 'VPĐN', bookingDate: '2027-03-02', eligibleDate: '2027-03-06', totalReceivable: 16000000, totalNet: 10000000, status: 'confirmed', isFullyPaid: true },
      // Mentee Y1: 10M (> 6M) -> 10% = 1,000,000
      { orderCode: 'M2', staffId: 'NV_MENTEE_Y1', branch: 'VPĐN', bookingDate: '2027-03-02', eligibleDate: '2027-03-06', totalReceivable: 20000000, totalNet: 10000000, status: 'confirmed', isFullyPaid: true },
      // Mentee Y2: 8M (> 6M) -> 5% = 400,000
      { orderCode: 'M3', staffId: 'NV_MENTEE_Y2', branch: 'VPĐN', bookingDate: '2027-03-03', eligibleDate: '2027-03-07', totalReceivable: 18000000, totalNet: 10000000, status: 'confirmed', isFullyPaid: true },
      // Mentee missing startDate: 7M (> 6M) -> warning MENTOR_START_DATE_MISSING
      { orderCode: 'M4', staffId: 'NV_MENTEE_NODATE', branch: 'VPĐN', bookingDate: '2027-03-04', eligibleDate: '2027-03-08', totalReceivable: 17000000, totalNet: 10000000, status: 'confirmed', isFullyPaid: true }
    ]
  });

  assert.equal(resA.rows.find((r) => r.staffId === 'NV016').kpiPenaltyVnd, 5000);
  assert.equal(resA.rows.find((r) => r.staffId === 'NV017').kpiPenaltyVnd, 0);

  const r21 = resA.rows.find((r) => r.staffId === 'NV021');
  assert.equal(r21.kpiGatePassed, false);
  assert.equal(r21.baseCommissionVnd, 0);
  assert.equal(r21.retroactiveAdjustmentVnd, 2000000);
  assert.equal(r21.qrTingeeRewardVnd, 100000);
  assert.equal(r21.netPayableThisPeriodVnd, 2100000);

  const mentorRow = resA.rows.find((r) => r.staffId === 'NV_MENTOR');
  assert.equal(mentorRow.baseCommissionVnd, 7500000, 'Flat cliff tier: entire 30M * 25% = 7,500,000');
  assert.equal(mentorRow.mentorBonusVnd, 1400000, 'Strict > 6M: excludes 6,000,000 exactly; includes Y1 (1M) + Y2 (400k) = 1.4M');
  assert.ok(mentorRow.warnings.some((w) => w.includes('MENTOR_START_DATE_MISSING:NV_MENTEE_NODATE')));

  // Sub-test 4B: NV013 Branch Manager +2% TOTAL DN profit when >= 6 official KPI staff (incl. Tour Operator, excl. probation & excl. manager)
  const makeDnScenario = (officialStaffList) => {
    const sheetRows = [
      {
        staffId: 'NV013',
        role: 'manager',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        flatRatePct: 20,
        kpiGroup: 'NO_KPI',
        isBranchManager: true,
        branchKpiTargetVnd: 200000000,
        branchManagerBonusPct: 2,
        retentionEnabled: false
      },
      ...officialStaffList,
      {
        staffId: 'NV_PROB',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        flatRatePct: 15,
        kpiTargetVnd: 20000000,
        isProbation: true
      }
    ];
    return api.computeCommission2027Batch({
      payoutPeriod: '2027-03',
      mode: 'simulation',
      sheetRows,
      orders: [
        {
          orderCode: 'DN-BIG-1',
          staffId: officialStaffList[0].staffId,
          branch: 'VPĐN',
          bookingDate: '2027-03-05',
          eligibleDate: '2027-03-10',
          totalReceivable: 350000000,
          totalNet: 100000000, // 250M DN profit > 200M target
          status: 'confirmed',
          isFullyPaid: true
        }
      ]
    });
  };

  const fiveStaff = [
    ...['NV101', 'NV102', 'NV103', 'NV104'].map((sid) => ({ staffId: sid, role: 'sales', branch: 'VPĐN', effectiveFrom: '2027-01-01', flatRatePct: 15, kpiTargetVnd: 20000000 })),
    { staffId: 'NV105', role: 'tour_operator', branch: 'VPĐN', effectiveFrom: '2027-01-01', flatRatePct: 15, kpiTargetVnd: 15000000 }
  ];
  const with5 = makeDnScenario(fiveStaff);
  const mgr5 = with5.rows.find((r) => r.staffId === 'NV013');
  assert.equal(mgr5.branchOfficialKpiHeadcount, 5, 'Excludes NV013 manager and NV_PROB probation');
  assert.equal(mgr5.branchManagerEligible, false);
  assert.equal(mgr5.branchManagerBonusVnd, 0);

  const with6 = makeDnScenario([
    ...fiveStaff,
    { staffId: 'NV106', role: 'tour_operator', branch: 'VPĐN', effectiveFrom: '2027-01-01', flatRatePct: 15, kpiTargetVnd: 15000000 }
  ]);
  const mgr6 = with6.rows.find((r) => r.staffId === 'NV013');
  assert.equal(mgr6.branchOfficialKpiHeadcount, 6, 'Includes Tour Operator with KPI target > 0');
  assert.equal(mgr6.branchManagerEligible, true);
  assert.equal(mgr6.branchManagerBonusVnd, 5000000, '+2% of TOTAL 250M DN office profit = 5,000,000đ');
});

test('v6.8.25 Pillar 5 [5/7]: Per-Sales 5% retention (0% for Accountant & 0% on QR Tingee), resigned mid-year ("Chờ Founder quyết định (nghỉ giữa năm)"), post-lock cancel emits PENDING_APPROVAL adjustment without auto-deducting', async () => {
  const api = await importEsm('functions/api/ops-commissions.js');

  const res = api.computeCommission2027Batch({
    payoutPeriod: '2027-04',
    mode: 'simulation',
    confirmedCompanyNetProfitPrevMonth: 100000000,
    companyNetProfitPrevMonthConfirmed: true,
    qrTingeeRewardByStaff: {
      NV_SALES_ACTIVE: { payoutVnd: 300000, pointsRedeemed: 300, carryOverPoints: 10 }
    },
    sheetRows: [
      {
        staffId: 'NV_SALES_ACTIVE',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        flatRatePct: 20,
        kpiGroup: 'NO_KPI',
        retentionEnabled: true,
        retentionPct: 5,
        employmentStatus: 'active'
      },
      {
        staffId: 'NV_SALES_RESIGNED',
        role: 'sales',
        branch: 'VPĐN',
        effectiveFrom: '2027-01-01',
        flatRatePct: 20,
        kpiGroup: 'NO_KPI',
        retentionEnabled: true,
        retentionPct: 5,
        employmentStatus: 'resigned_mid_year'
      },
      {
        staffId: 'NV005',
        role: 'accountant_general',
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
        totalNet: 20000000, // 10M profit -> 20% = 2,000,000 gross, 5% retained = 100,000, +300,000 QR Tingee (0% ret) = 2,200,000 net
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
  assert.equal(activeSales.grossCommissionVnd, 2000000);
  assert.equal(activeSales.retained5PctVnd, 100000, '5% retained on commission ONLY');
  assert.equal(activeSales.qrTingeeRewardVnd, 300000, 'QR Tingee separate line has 0% retention');
  assert.equal(activeSales.qrTingeeLineLabel, 'Thưởng điểm QR Tingee');
  assert.equal(activeSales.netPayableThisPeriodVnd, 2200000, '2,000,000 - 100,000 + 300,000 = 2,200,000 (post-lock cancel awaits approval, never auto-deducted)');

  const resignedSales = res.rows.find((r) => r.staffId === 'NV_SALES_RESIGNED');
  assert.equal(resignedSales.statusCode, 'PENDING_DIRECTOR_DECISION');
  assert.equal(resignedSales.statusLabel, 'Chờ Founder quyết định (nghỉ giữa năm)');
  assert.equal(resignedSales.retained5PctVnd, 100000);

  const accRow = res.rows.find((r) => r.staffId === 'NV005');
  assert.equal(accRow.retained5PctVnd, 0, 'Accountant must NEVER have 5% retention');

  assert.equal(res.adjustments.length, 1);
  assert.equal(res.adjustments[0].status, 'PENDING_APPROVAL');
  assert.equal(res.adjustments[0].deltaVnd, -500000);
  assert.equal(res.adjustments[0].lockedPeriodUntouched, true);
});

test('v6.8.25 Pillar 6 [6/7]: Live 2027 mode blocked 409 COMMISSION_2027_LIVE_LOCKED unless commission2027LiveEnabled === true; dryRunSimulation runs cleanly on dummy dataset', async () => {
  const api = await importEsm('functions/api/ops-commissions.js');
  const dataset = api.buildDefaultCommission2027DryRunDataset();

  // Blocked in live mode without live enable flag
  const blocked = api.computeCommission2027Batch({
    ...dataset,
    dataEnv: 'live',
    mode: 'live',
    commission2027LiveEnabled: false
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.liveBlocked, true);
  assert.equal(blocked.error, 'COMMISSION_2027_LIVE_LOCKED');

  // Dry-run simulation succeeds without live enable flag
  const sim = api.computeCommission2027Batch({
    ...dataset,
    mode: 'simulation',
    commission2027LiveEnabled: false
  });
  assert.equal(sim.ok, true);
  assert.equal(sim.engine, 'computeCommission2027Engine');
  assert.equal(sim.dryRun, true);
  assert.ok(sim.rows.length >= 6);
  assert.ok(sim.summary.pendingFormulaCount >= 1);
  assert.ok(sim.summary.pendingDirectorDecisionCount >= 1);

  // Live mode allowed when commission2027LiveEnabled === true
  const liveOk = api.computeCommission2027Batch({
    ...dataset,
    dataEnv: 'live',
    mode: 'live',
    commission2027LiveEnabled: true
  });
  assert.equal(liveOk.ok, true);
  assert.equal(liveOk.liveBlocked, false);
  assert.equal(liveOk.dryRun, false);
});

test('v6.8.25 API & Static Guard [7/7]: ops-commissions.js routes Single Engine 2027 actions, OpsCommissionView has no separate commission disable toggle, and Zero Emoji across both files', () => {
  const viewSrc = read('src/views/ops/OpsCommissionView.js');
  const apiSrc = read('functions/api/ops-commissions.js');

  for (const actionToken of [
    "action === 'simulate_commission_2027'",
    "action === 'monthly_board'",
    "action === 'preview_policy'",
    "action === 'lock_period'",
    "action === 'payment_approved_payouts'",
    "action === 'migrate_policies_to_private'"
  ]) {
    assert.ok(apiSrc.includes(actionToken), `ops-commissions.js must route ${actionToken}`);
  }
  assert.ok(apiSrc.includes('computeCommission2027Engine('), 'ops-commissions.js must use computeCommission2027Engine');
  assert.ok(!/tắt hoa hồng|disableCommission|commissionDisabled/i.test(viewSrc), 'Must NOT add a separate disable-commission toggle');

  // Zero Emoji / Dingbats check
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
  assert.equal(emojiRe.test(viewSrc), false, 'OpsCommissionView.js must contain Zero Emoji');
  assert.equal(emojiRe.test(apiSrc), false, 'ops-commissions.js must contain Zero Emoji');
});
