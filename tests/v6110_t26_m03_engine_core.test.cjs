const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

async function loadModules() {
  const opsSchema = await import('file://' + path.join(ROOT, 'functions/_lib/opsSchema.js').replace(/\\/g, '/'));
  const opsFinance = await import('file://' + path.join(ROOT, 'functions/_lib/opsFinanceSchema.js').replace(/\\/g, '/'));
  const kpiSync = await import('file://' + path.join(ROOT, 'functions/_lib/kpiSheetSync.js').replace(/\\/g, '/'));
  return { opsSchema, opsFinance, kpiSync };
}

test('v6.11.0 Wave 0 [1/5]: OPS_COLLECTIONS & firestore.rules lock all 4 new KPI/Commission 2027 collections', async () => {
  const { opsSchema } = await loadModules();
  assert.equal(opsSchema.OPS_COLLECTIONS.COMMISSION_POLICIES_PRIVATE, 'ops_commission_policies_private');
  assert.equal(opsSchema.OPS_COLLECTIONS.KPI_SHEET_SYNC_LOGS, 'ops_kpi_sheet_sync_logs');
  assert.equal(opsSchema.OPS_COLLECTIONS.COMMISSION_CLOSURES, 'ops_commission_closures');
  assert.equal(opsSchema.OPS_COLLECTIONS.COMMISSION_ADJUSTMENTS, 'ops_commission_adjustments');

  const rulesPath = path.join(ROOT, '_work/RC6/SOURCE-PRIVATE/firebase/firestore.rules');
  if (fs.existsSync(rulesPath)) {
    const rulesText = fs.readFileSync(rulesPath, 'utf8');
    for (const col of [
      'ops_commission_policies_private',
      'ops_kpi_sheet_sync_logs',
      'ops_commission_closures',
      'ops_commission_adjustments'
    ]) {
      assert.match(rulesText, new RegExp(`match\\s+/${col}/\\{docId\\}\\s*\\{\\s*allow read, write: if false;\\s*\\}`));
    }
  }
});

test('v6.11.0 Wave 0 [2/5]: resolveCommissionRbacRole enforces 7-role Default-Deny & blocks canViewAllBranches escalation', async () => {
  const { opsFinance } = await loadModules();
  const { resolveCommissionRbacRole, projectApprovedPayoutAllowlistRow, buildCleanCommissionPayoutDescription, COMMISSION_PAYOUT_ALLOWLIST_FIELDS } = opsFinance;

  // 1. Founder
  const founder = resolveCommissionRbacRole({ isSuperAdmin: true, email: 'book.timestravel@gmail.com' }, { dataEnv: 'live' });
  assert.equal(founder.role, 'founder');
  assert.equal(founder.kpiScope, 'company');
  assert.equal(founder.commissionScope, 'company');
  assert.equal(founder.canSaveKpiTargets, true);
  assert.equal(founder.canEditPolicies, true);

  // 2. General Accountant (NV005) -> company read + lock, NO save_kpi_targets
  const nv005 = resolveCommissionRbacRole({ staffId: 'NV005', isGeneralAccountant: true, isAccountant: true }, { dataEnv: 'live' });
  assert.equal(nv005.role, 'accountant_general');
  assert.equal(nv005.kpiScope, 'company');
  assert.equal(nv005.commissionScope, 'company');
  assert.equal(nv005.canSaveKpiTargets, false);
  assert.equal(nv005.canLockPeriod, true);

  // 3. Branch Manager WITH poisoned canViewAllBranches=true -> MUST stay branch KPI / self commission / NO save_kpi_targets
  const mgr = resolveCommissionRbacRole({ staffId: 'NV013', isManager: true, canViewAllBranches: true }, { dataEnv: 'live' });
  assert.equal(mgr.role, 'manager');
  assert.equal(mgr.kpiScope, 'branch');
  assert.equal(mgr.commissionScope, 'self');
  assert.equal(mgr.canSaveKpiTargets, false);
  assert.equal(mgr.canEditPolicies, false);

  // 4. Sales -> self only
  const sales = resolveCommissionRbacRole({ staffId: 'NV016', isSales: true, canViewAllBranches: true }, { dataEnv: 'live' });
  assert.equal(sales.role, 'sales');
  assert.equal(sales.kpiScope, 'self');
  assert.equal(sales.commissionScope, 'self');

  // 5. Payment Accountant (NV007) -> approved_payouts_only, strict 7-field allowlist
  const nv007 = resolveCommissionRbacRole({ staffId: 'NV007', isPaymentAccountant: true, isAccountant: true }, { dataEnv: 'live' });
  assert.equal(nv007.role, 'accountant_payment');
  assert.equal(nv007.canReadKpi, false);
  assert.equal(nv007.canReadCommission, false);
  assert.equal(nv007.canViewApprovedPayoutsOnly, true);

  const projected = projectApprovedPayoutAllowlistRow({
    voucherNo: 'PC0123',
    orderCode: 'TT-2027-01',
    periodKey: '2027-01',
    staffId: 'NV019',
    staffName: 'Sales A',
    approvedPayoutVnd: 12000000,
    payoutStatus: 'approved_waiting_payment',
    orderProfitVnd: 60000000,
    tierRatePct: 20,
    kpiPct: 112.5
  });
  assert.deepEqual(Object.keys(projected).sort(), [...COMMISSION_PAYOUT_ALLOWLIST_FIELDS].sort());
  assert.equal('orderProfitVnd' in projected, false);
  assert.equal('tierRatePct' in projected, false);

  const desc = buildCleanCommissionPayoutDescription({ staffId: 'NV019', staffName: 'Sales A', periodKey: '2027-01' });
  assert.ok(!desc.includes('%') && !desc.toLowerCase().includes('lợi nhuận') && !desc.toLowerCase().includes('kpi'));

  // 6. IT -> pilot simulation ONLY, live DENIED
  const itPilot = resolveCommissionRbacRole({ staffRole: 'it', canViewAllBranches: true }, { dataEnv: 'pilot' });
  assert.equal(itPilot.role, 'it_pilot');
  assert.equal(itPilot.canRunPilotSimulation, true);
  assert.equal(itPilot.canReadCommission, false);
  const itLive = resolveCommissionRbacRole({ staffRole: 'it', canViewAllBranches: true }, { dataEnv: 'live' });
  assert.equal(itLive.canRunPilotSimulation, false);
  assert.equal(itLive.canAccessLive, false);

  // 7. Denied: NV006 tax accountant, Product, CTV, empty
  for (const actor of [
    { staffId: 'NV006', isTaxAccountant: true, isAccountant: true },
    { staffRole: 'product_staff', isProduct: true, canViewAllBranches: true },
    { staffRole: 'ctv', isCtv: true },
    {}
  ]) {
    const r = resolveCommissionRbacRole(actor, { dataEnv: 'live' });
    assert.equal(r.role, 'denied');
    assert.equal(r.canReadKpi, false);
    assert.equal(r.canReadCommission, false);
    assert.equal(r.canViewApprovedPayoutsOnly, false);
  }
});

test('v6.11.0 Wave 0 [3/5]: computeCommission2027Engine math matches ALL 7 Mục I rules to the single VND', async () => {
  const { opsFinance } = await loadModules();
  const { computeCommission2027Engine } = opsFinance;

  // A. NV016 (<95% KPI -> penalty 5% * (95% KPI - profit)) vs NV017 (>=95% KPI -> 0 penalty)
  // KPI = 100,000,000; 95% = 95,000,000; NV016 profit = 94,900,000 (94.9%) -> shortfall = 100,000 -> penalty = 5,000đ
  const resKpi = computeCommission2027Engine({
    payoutPeriod: '2027-01',
    rules: [
      { staffId: 'NV016', staffName: 'Sale 16', role: 'sales', branch: 'HN', kpiGroup: 'PENALTY_95', kpiTargetVnd: 100000000, flatRatePct: 20, retentionEnabled: true, retentionPct: 5 },
      { staffId: 'NV017', staffName: 'Sale 17', role: 'sales', branch: 'HN', kpiGroup: 'PENALTY_95', kpiTargetVnd: 100000000, flatRatePct: 20, retentionEnabled: false }
    ],
    orders: [
      { staffId: 'NV016', bookingDate: '2027-01-10', eligibleDate: '2027-01-20', isFullyPaid: true, orderProfitVnd: 94900000 },
      { staffId: 'NV017', bookingDate: '2027-01-10', eligibleDate: '2027-01-20', isFullyPaid: true, orderProfitVnd: 95000000 }
    ],
    qrTingeeRewardByStaff: {
      NV016: { payoutVnd: 200000, pointsRedeemed: 200, carryOverPoints: 15 }
    }
  });
  const r16 = resKpi.rows.find((r) => r.staffId === 'NV016');
  const r17 = resKpi.rows.find((r) => r.staffId === 'NV017');
  assert.equal(r16.kpiPenaltyVnd, 5000);
  // Gross = 18,980,000 - 5,000 = 18,975,000; 5% retention = 948,750; Net = 18,026,250 + 200,000 (QR Tingee 0% retention!) = 18,226,250
  assert.equal(r16.grossCommissionVnd, 18975000);
  assert.equal(r16.retained5PctVnd, 948750);
  assert.equal(r16.qrTingeeRewardVnd, 200000);
  assert.equal(r16.netPayableThisPeriodVnd, 18226250);
  assert.equal(r17.kpiPenaltyVnd, 0);
  assert.equal(r17.retained5PctVnd, 0);

  // B. NV021 (<100% KPI loses current order comm ONLY, keeps retroactive + mentor + QR Tingee)
  const res21 = computeCommission2027Engine({
    payoutPeriod: '2027-02',
    rules: [
      { staffId: 'NV021', staffName: 'Sale 21', role: 'sales', branch: 'HN', kpiGroup: 'HARD_GATE_100', kpiTargetVnd: 100000000, flatRatePct: 20, retentionEnabled: false },
      { staffId: 'NV030', staffName: 'Mentee 30', role: 'sales', branch: 'HN', flatRatePct: 15, retentionEnabled: false }
    ],
    mentorshipPairs: [{ mentorStaffId: 'NV021', menteeStaffId: 'NV030', startDate: '2027-01-01' }],
    bookingMonthLedger: { NV021: { '2027-01': { cumulativeProfitVnd: 50000000, cumulativeCreditedVnd: 10000000 } } },
    orders: [
      { staffId: 'NV021', bookingDate: '2027-02-05', eligibleDate: '2027-02-15', isFullyPaid: true, orderProfitVnd: 99000000 },
      { staffId: 'NV021', bookingDate: '2027-01-25', eligibleDate: '2027-02-10', isFullyPaid: true, orderProfitVnd: 10000000 },
      { staffId: 'NV030', bookingDate: '2027-02-10', eligibleDate: '2027-02-18', isFullyPaid: true, orderProfitVnd: 10000000 }
    ],
    qrTingeeRewardByStaff: { NV021: { payoutVnd: 100000, pointsRedeemed: 100, carryOverPoints: 0 } }
  });
  const r21 = res21.rows.find((r) => r.staffId === 'NV021');
  assert.equal(r21.kpiGatePassed, false);
  assert.equal(r21.baseCommissionVnd, 0);
  assert.equal(r21.retroactiveAdjustmentVnd, 2000000);
  assert.equal(r21.mentorBonusVnd, 1000000);
  assert.equal(r21.qrTingeeRewardVnd, 100000);
  assert.equal(r21.netPayableThisPeriodVnd, 3100000);

  // C. NV019 4-wave late payment (60tr -> 95tr -> 105tr -> 110tr) anti-double-count exact to 1 VND!
  const nv19Rule = {
    staffId: 'NV019',
    staffName: 'Sale 19',
    role: 'sales',
    branch: 'DN',
    tiers: [
      { minProfitVnd: 0, maxProfitVnd: 100000000, ratePct: 20, label: '<100tr (20%)' },
      { minProfitVnd: 100000000, maxProfitVnd: null, ratePct: 25, label: '>=100tr (25%)' }
    ],
    retentionEnabled: false
  };
  const w1 = computeCommission2027Engine({
    payoutPeriod: '2027-01',
    rules: [nv19Rule],
    orders: [{ staffId: 'NV019', bookingDate: '2027-01-05', eligibleDate: '2027-01-15', isFullyPaid: true, orderProfitVnd: 60000000 }]
  });
  assert.equal(w1.rows[0].baseCommissionVnd, 12000000);

  const w2 = computeCommission2027Engine({
    payoutPeriod: '2027-02',
    rules: [nv19Rule],
    bookingMonthLedger: w1.nextBookingMonthLedger,
    orders: [{ staffId: 'NV019', bookingDate: '2027-01-20', eligibleDate: '2027-02-05', isFullyPaid: true, orderProfitVnd: 35000000 }]
  });
  assert.equal(w2.rows[0].retroactiveAdjustmentVnd, 7000000);

  const w3 = computeCommission2027Engine({
    payoutPeriod: '2027-03',
    rules: [nv19Rule],
    bookingMonthLedger: w2.nextBookingMonthLedger,
    orders: [{ staffId: 'NV019', bookingDate: '2027-01-25', eligibleDate: '2027-03-05', isFullyPaid: true, orderProfitVnd: 10000000 }]
  });
  assert.equal(w3.rows[0].retroactiveAdjustmentVnd, 7250000);

  const w4 = computeCommission2027Engine({
    payoutPeriod: '2027-04',
    rules: [nv19Rule],
    bookingMonthLedger: w3.nextBookingMonthLedger,
    orders: [
      { staffId: 'NV019', bookingDate: '2027-01-28', eligibleDate: '2027-04-05', isFullyPaid: true, orderProfitVnd: 5000000 },
      { staffId: 'NV019', orderCode: 'TT-CANCEL-1', bookingDate: '2027-01-12', cancelledAfterLock: true, wasLockedInClosedPeriod: true, previouslyPaidCommissionVnd: 1000000 }
    ]
  });
  assert.equal(w4.rows[0].retroactiveAdjustmentVnd, 1250000);
  assert.equal(12000000 + 7000000 + 7250000 + 1250000, 27500000);
  assert.equal(w4.adjustments.length, 1);
  assert.equal(w4.adjustments[0].status, 'PENDING_APPROVAL');
  assert.equal(w4.adjustments[0].lockedPeriodUntouched, true);
});

test('v6.11.0 Wave 0 [4/5]: Mentor (>6tr strict), NV005 (+1%), NV013 (+2% >=6 incl Tour Operator), PENDING_FORMULA & Live 409 lock', async () => {
  const { opsFinance } = await loadModules();
  const { computeCommission2027Engine } = opsFinance;

  // Mentor strict boundary: 6,000,000 -> 0; 6,000,001 -> 10% yr1 / 5% yr2 / 0% >=24m
  const mBound = computeCommission2027Engine({
    payoutPeriod: '2027-02',
    rules: [
      { staffId: 'NV010', flatRatePct: 20, retentionEnabled: false },
      { staffId: 'NV011', flatRatePct: 15, retentionEnabled: false },
      { staffId: 'NV012', flatRatePct: 15, retentionEnabled: false }
    ],
    mentorshipPairs: [
      { mentorStaffId: 'NV010', menteeStaffId: 'NV011', startDate: '2027-01-01' },
      { mentorStaffId: 'NV010', menteeStaffId: 'NV012', startDate: '2026-01-01' }
    ],
    orders: [
      { staffId: 'NV011', bookingDate: '2027-02-01', eligibleDate: '2027-02-10', isFullyPaid: true, orderProfitVnd: 6000000 },
      { staffId: 'NV012', bookingDate: '2027-02-01', eligibleDate: '2027-02-10', isFullyPaid: true, orderProfitVnd: 6000001 }
    ]
  });
  const mentorRow = mBound.rows.find((r) => r.staffId === 'NV010');
  assert.equal(mentorRow.mentorDetails.length, 1);
  assert.equal(mentorRow.mentorDetails[0].menteeStaffId, 'NV012');
  assert.equal(mentorRow.mentorDetails[0].ratePct, 5); // 13 months elapsed -> year 2 = 5%
  assert.equal(mentorRow.mentorBonusVnd, Math.round(6000001 * 0.05));

  // NV005 unconfirmed vs confirmed + NV013 5 staff (0) vs 6 staff incl Tour Operator (+2% total DN profit) + missing policy PENDING_FORMULA
  const dn5Rules = [
    { staffId: 'NV005', role: 'accountant_general', exceptionType: 'COMPANY_NET_PROFIT_1PCT', exceptionRatePct: 1 },
    { staffId: 'NV013', role: 'manager', isBranchManager: true, branch: 'DN', branchKpiTargetVnd: 200000000, flatRatePct: 20, retentionEnabled: false },
    { staffId: 'NV099', role: 'sales', branch: 'HN', policyMissing: true },
    ...['NV101', 'NV102', 'NV103', 'NV104'].map((sid) => ({ staffId: sid, role: 'sales', branch: 'DN', kpiTargetVnd: 30000000, flatRatePct: 15 })),
    { staffId: 'NV105', role: 'tour_operator', branch: 'DN', kpiTargetVnd: 20000000, flatRatePct: 15 },
    { staffId: 'NV106', role: 'sales', branch: 'DN', kpiTargetVnd: 20000000, isProbation: true, flatRatePct: 15 }
  ];
  const res5 = computeCommission2027Engine({
    payoutPeriod: '2027-01',
    companyNetProfitPrevMonthConfirmed: false,
    rules: dn5Rules,
    orders: [{ staffId: 'NV101', branch: 'DN', bookingDate: '2027-01-10', eligibleDate: '2027-01-20', isFullyPaid: true, orderProfitVnd: 250000000 }]
  });
  assert.equal(res5.rows.find((r) => r.staffId === 'NV005').statusCode, 'PENDING_CONFIRMATION');
  assert.equal(res5.rows.find((r) => r.staffId === 'NV005').netPayableThisPeriodVnd, null);
  assert.equal(res5.rows.find((r) => r.staffId === 'NV013').branchOfficialKpiHeadcount, 5); // excludes probation NV106 & excludes NV013
  assert.equal(res5.rows.find((r) => r.staffId === 'NV013').branchManagerBonusVnd, 0);
  const r99 = res5.rows.find((r) => r.staffId === 'NV099');
  assert.equal(r99.statusCode, 'PENDING_FORMULA');
  assert.equal(r99.statusLabel, 'Chờ công thức');
  assert.equal(r99.netPayableThisPeriodVnd, null);

  // Add 6th official KPI staff (Tour Operator NV107) + confirm NV005 company profit 500M
  const res6 = computeCommission2027Engine({
    payoutPeriod: '2027-01',
    confirmedCompanyNetProfitPrevMonth: 500000000,
    companyNetProfitPrevMonthConfirmed: true,
    rules: [...dn5Rules, { staffId: 'NV107', role: 'tour_operator', branch: 'DN', kpiTargetVnd: 15000000, flatRatePct: 15 }],
    orders: [{ staffId: 'NV101', branch: 'DN', bookingDate: '2027-01-10', eligibleDate: '2027-01-20', isFullyPaid: true, orderProfitVnd: 250000000 }]
  });
  assert.equal(res6.rows.find((r) => r.staffId === 'NV005').netPayableThisPeriodVnd, 5000000);
  assert.equal(res6.rows.find((r) => r.staffId === 'NV005').retained5PctVnd, 0);
  assert.equal(res6.rows.find((r) => r.staffId === 'NV013').branchOfficialKpiHeadcount, 6);
  assert.equal(res6.rows.find((r) => r.staffId === 'NV013').branchManagerBonusVnd, 5000000); // 2% * 250,000,000 total DN profit!

  // Live lock returns 409 COMMISSION_2027_LIVE_LOCKED when commission2027LiveEnabled=false
  const lockedRes = computeCommission2027Engine({
    dataEnv: 'live',
    mode: 'lock',
    commission2027LiveEnabled: false,
    payoutPeriod: '2027-01'
  });
  assert.equal(lockedRes.ok, false);
  assert.equal(lockedRes.status, 409);
  assert.equal(lockedRes.error, 'COMMISSION_2027_LIVE_LOCKED');
});

test('v6.11.0 Wave 0 [5/5]: kpiSheetSync parses Cashflow gid=2026102601, preserves 2026 & Founder edits, Fail-Closed Dry-Run', async () => {
  const { kpiSync } = await loadModules();
  assert.equal(kpiSync.shouldUseCashflowKpiSource('2026-12'), false);
  assert.equal(kpiSync.shouldUseCashflowKpiSource('2027-01'), true);
  assert.equal(kpiSync.isLegacyKpiOverwriteBlocked('2027-01', 'LEGACY_SHEET_ID', 'LEGACY_SHEET_ID'), true);
  assert.equal(kpiSync.isLegacyKpiOverwriteBlocked('2027-01', kpiSync.CASHFLOW_2026_2027_SHEET_ID, 'LEGACY_SHEET_ID'), false);

  const sampleRows = [
    ['CHỈ TIÊU KPI 2027 (ĐVT: trđ)'],
    ['Văn phòng', 'Mã NV', 'Họ tên', 'T1', 'T2'],
    ['Đà Nẵng', 'NV019', 'Nguyễn A', '100', '120,5 trđ'],
    ['', 'NV021', 'Trần B', '80.000.000', '90'],
    ['Hà Nội', 'NV019', 'Nguyễn A dup', '105', '125']
  ];
  const parsed = kpiSync.parseCashflowKpiSheetRows(sampleRows, { targetYear: 2027, headerHintRow: 2 });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.unitIsMillion, true);
  assert.equal(parsed.monthsByYm['2027-01'].NV021.branchCode, 'VPĐN'); // carried forward from merged cell
  assert.equal(parsed.monthsByYm['2027-01'].NV021.kpiTargetVnd, 80000000);
  assert.equal(parsed.monthsByYm['2027-02'].NV021.kpiTargetVnd, 90000000);
  assert.deepEqual(parsed.duplicateStaffIds, ['NV019']);

  const merged = kpiSync.mergeKpiTargetsPreservingFounderEdits(parsed.monthsByYm, {
    '2026-12': { ym: '2026-12', targetsByStaff: { NV016: { kpiTargetVnd: 50000000 } } },
    '2027-01': { ym: '2027-01', targetsByStaff: { NV021: { kpiTargetVnd: 99000000, manualOverride: true, source: 'founder_manual' } } }
  });
  assert.equal(merged.mergedByYm['2026-12'].targetsByStaff.NV016.kpiTargetVnd, 50000000);
  assert.equal(merged.mergedByYm['2027-01'].targetsByStaff.NV021.kpiTargetVnd, 99000000); // Founder edit preserved!

  // Dry-run Fail-Closed
  const dry = kpiSync.buildWebKpiSyncDryRunPlan({ periodYm: '2027-01', rows: [{ staffId: 'NV019', kpiTargetVnd: 100000000, eligibleProfitVnd: 105000000, kpiPct: 105 }] });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.canWrite, false);
  assert.ok(dry.blockedReasons.includes('EXT_03_WRITE_LOCKED_DRY_RUN'));

  const badTab = kpiSync.buildWebKpiSyncDryRunPlan({ periodYm: '2027-01', writeEnabled: true, tabName: 'MainTab' });
  assert.equal(badTab.canWrite, false);
  assert.ok(badTab.blockedReasons.includes('FORBIDDEN_TARGET_TAB'));

  const formulaHit = kpiSync.buildWebKpiSyncDryRunPlan({ periodYm: '2027-01', writeEnabled: true, existingTargetSampleRows: [['NV019', '=SUM(B2:B10)']] });
  assert.equal(formulaHit.canWrite, false);
  assert.ok(formulaHit.blockedReasons.some((r) => r.startsWith('FORMULA_CELL_DETECTED')));
});
