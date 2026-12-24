'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

test('v6.8.36 Wave 0 [1/8]: RECONCILE_2027_CATEGORIES_30 exact 30 categories, legacy alias normalization & direction validation', async () => {
  const mod = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  const cats = mod.RECONCILE_2027_CATEGORIES_30;

  assert.equal(cats.length, 30, 'Must expose exact 30 Reconcile 2027 categories');
  const expectedLabels = [
    'Thanh toán NCC',
    'Hoàn tiền khách',
    'Lương & bảo hiểm',
    'Hoa hồng Sales/CTV',
    'Thưởng & phúc lợi nhân sự',
    'Marketing',
    'Thuê văn phòng',
    'Văn phòng & dịch vụ',
    'Công tác & khảo sát',
    'Tiếp khách & đối tác',
    'Phí ngân hàng',
    'Thuế / NSNN',
    'Mua sắm & tài sản',
    'Chi phí khác',
    'Cọc/trả trước NCC',
    'Tạm ứng',
    'Hoàn ứng',
    'Chuyển tiền nội bộ',
    'Bù trừ công nợ/quỹ',
    'Khoản chưa xác định',
    'Công nợ Giám đốc',
    'Quỹ dự phòng',
    'Nạp quỹ NCC',
    'Hoàn tiền NCC',
    'Incentive/Cashback NCC',
    'Lãi ngân hàng',
    'Thu khác',
    'Nhận cọc đối tác Commit',
    'Hoàn cọc đối tác Commit',
    'Thanh toán lợi nhuận đối tác'
  ];
  assert.deepEqual(cats.map((c) => c.label), expectedLabels);

  const ids = new Set(cats.map((c) => c.id));
  assert.equal(ids.size, 30, 'All 30 category IDs must be unique');

  for (const c of cats) {
    assert.ok(c.id && c.label && Array.isArray(c.directions) && c.directions.length >= 1);
    assert.ok(typeof c.legacyBusinessCategory === 'string' && c.legacyBusinessCategory.length > 0);
    assert.ok('opexGroup' in c);
    assert.equal(typeof c.isOffset, 'boolean');
    assert.equal(typeof c.isDirectorDebt, 'boolean');
    assert.equal(typeof c.isReserveFund, 'boolean');
  }

  assert.deepEqual(cats.filter((c) => c.isOffset).map((c) => c.id), ['BU_TRU_CONG_NO_QUY']);
  assert.deepEqual(cats.filter((c) => c.isDirectorDebt).map((c) => c.id), ['CONG_NO_GIAM_DOC']);
  assert.deepEqual(cats.filter((c) => c.isReserveFund).map((c) => c.id), ['QUY_DU_PHONG']);

  // Normalization: exact label, accentless label, ID, and legacy alias "Công nợ Linh Huy" (#22)
  assert.equal(mod.normalizeReconcile2027Category('Thanh toán NCC').id, 'THANH_TOAN_NCC');
  assert.equal(mod.normalizeReconcile2027Category('thanh toan ncc').id, 'THANH_TOAN_NCC');
  assert.equal(mod.normalizeReconcile2027Category('QUY_DU_PHONG').label, 'Quỹ dự phòng');
  assert.equal(mod.normalizeReconcile2027Category('Công nợ Linh Huy').id, 'CONG_NO_GIAM_DOC');
  assert.equal(mod.normalizeReconcile2027Category('cong no linh huy').label, 'Công nợ Giám đốc');
  assert.equal(mod.normalizeReconcile2027Category('Không tồn tại'), null);

  // Direction validation
  const okOut = mod.validateReconcile2027CategoryDirection('Thanh toán NCC', 'OUT');
  assert.equal(okOut.ok, true);
  assert.equal(okOut.direction, 'OUT');
  assert.equal(okOut.rowColor, 'white');
  assert.equal(okOut.errorCode, '');

  const badOutAsIn = mod.validateReconcile2027CategoryDirection('Thanh toán NCC', 'IN');
  assert.equal(badOutAsIn.ok, false);
  assert.equal(badOutAsIn.errorCode, 'CATEGORY_DIRECTION_MISMATCH');
  assert.equal(badOutAsIn.rowColor, 'red');

  const okIn = mod.validateReconcile2027CategoryDirection('Hoàn ứng', 'IN');
  assert.equal(okIn.ok, true);
  assert.equal(okIn.rowColor, 'white');

  const badInAsOut = mod.validateReconcile2027CategoryDirection('Hoàn ứng', 'OUT');
  assert.equal(badInAsOut.ok, false);
  assert.equal(badInAsOut.errorCode, 'CATEGORY_DIRECTION_MISMATCH');
  assert.equal(badInAsOut.rowColor, 'red');

  // Dual direction categories accept both IN & OUT
  for (const dualLabel of ['Chuyển tiền nội bộ', 'Bù trừ công nợ/quỹ', 'Khoản chưa xác định', 'Công nợ Giám đốc', 'Quỹ dự phòng']) {
    assert.equal(mod.validateReconcile2027CategoryDirection(dualLabel, 'IN').ok, true);
    assert.equal(mod.validateReconcile2027CategoryDirection(dualLabel, 'OUT').ok, true);
  }

  // Empty & unknown categories
  const emptyRes = mod.validateReconcile2027CategoryDirection('', 'IN');
  assert.equal(emptyRes.ok, false);
  assert.equal(emptyRes.errorCode, 'EMPTY_RECONCILE_2027_CATEGORY');
  assert.equal(emptyRes.rowColor, 'red');

  const unknownRes = mod.validateReconcile2027CategoryDirection('Mục lạ', 'OUT');
  assert.equal(unknownRes.ok, false);
  assert.equal(unknownRes.errorCode, 'UNKNOWN_RECONCILE_2027_CATEGORY');
  assert.equal(unknownRes.rowColor, 'red');
});

test('v6.8.36 Wave 0 [2/8]: RECONCILE_2027_V23_1_MAPPING 4 real sources + separated offset + columns + row limits', async () => {
  const mod = await importEsm('functions', '_lib', 'opsFinanceSchema.js');
  const m = mod.RECONCILE_2027_V23_1_MAPPING;

  assert.deepEqual(m.realSourceIds, ['COMPANY_BANK', 'PL_ACCOUNT', 'NTS_ACCOUNT', 'OTHER_SOURCE']);
  assert.equal(m.realSources.length, 4);
  assert.equal(m.qrAndQuoteAllowedSource, 'COMPANY_BANK');
  assert.deepEqual(m.realSources.filter((s) => s.allowQrAndQuote).map((s) => s.id), ['COMPANY_BANK']);

  assert.equal(m.offsetSource.id, 'SUPPLIER_FUND_OFFSET');
  assert.equal(m.offsetSource.isBankSource, false);
  assert.equal(m.realSourceIds.includes('SUPPLIER_FUND_OFFSET'), false);

  assert.equal(m.columns.standard.confirmCol, 'L');
  assert.equal(m.columns.standard.suggestCol, 'M');
  assert.equal(m.columns.standard.categoryCol, 'N');
  assert.equal(m.columns.standard.noteCol, 'O');

  assert.equal(m.columns.pl.confirmCol, 'W');
  assert.equal(m.columns.pl.suggestCol, 'X');
  assert.equal(m.columns.pl.categoryCol, 'Y');
  assert.equal(m.columns.pl.noteCol, 'Z');

  assert.equal(m.columns.sharedRight.reviewStatusCol, 'AF');
  assert.equal(m.columns.sharedRight.allocationControlCol, 'AG');
  assert.equal(m.columns.sharedRight.directorPartyCol, 'AI');
  assert.equal(m.columns.sharedRight.reserveFundCodeCol, 'AJ');
  assert.equal(m.columns.sharedRight.reserveFundFormulaRange, 'AK:AM');
  assert.deepEqual(m.columns.readonlySuggestCols, ['M', 'Q', 'X']);

  assert.equal(m.maxRowsPerTab, 5000);
  assert.equal(m.summaryMaxRows, 10005);
  assert.equal(m.warnThresholdRatio, 0.8);
});

test('v6.8.36 Wave 0 [3/8]: Director Debt (#19/#22) balance formula, VAY code & Exception 21.5 dual posting guard', async () => {
  const mod = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  assert.deepEqual(mod.DIRECTOR_DEBT_DEFAULT_PARTIES, ['Mai Khánh Linh', 'Phạm Quang Huy']);
  assert.equal(mod.OPENING_BALANCE_STATUSES.VERIFIED, 'VERIFIED');
  assert.equal(mod.OPENING_BALANCE_STATUSES.PENDING_VERIFICATION, 'PENDING_VERIFICATION');

  // Balance: Dư cuối = Dư đầu + Thu gốc - Chi gốc (interest kept strictly separate)
  const bal = mod.computeDirectorDebtBalance({
    openingBalance: 10000000,
    totalPrincipalIn: 25000000,
    totalPrincipalOut: 12000000,
    totalInterestIn: 500000,
    totalInterestOut: 1200000
  });
  assert.equal(bal.closingBalance, 23000000);
  assert.equal(bal.closingPrincipalBalance, 23000000);
  assert.equal(bal.totalInterestIn, 500000);
  assert.equal(bal.totalInterestOut, 1200000);
  assert.equal(bal.netInterest, -700000);
  assert.equal(bal.interestSeparated, true);

  // Loan code formatter
  assert.equal(mod.formatDirectorLoanCode(1), 'VAY000001');
  assert.equal(mod.formatDirectorLoanCode(42), 'VAY000042');
  assert.equal(mod.formatDirectorLoanCode(1234567), 'VAY1234567');
  assert.equal(mod.formatDirectorLoanCode(0), '');
  assert.equal(mod.formatDirectorLoanCode(-5), '');

  // Exception 21.5 Case A: Customer pays booking into Director's account (OTHER_SOURCE + Công nợ Giám đốc + valid party + booking code + IN)
  const exA = mod.evaluateDirectorBookingReceiptException({
    accountGroup: 'OTHER_SOURCE',
    category30: 'Công nợ Giám đốc',
    directorParty: 'Mai Khánh Linh',
    confirmedCodeCell: 'TIMESBK0127: 5000000',
    direction: 'IN',
    amountVnd: 5000000
  });
  assert.equal(exA.isDualPosting, true);
  assert.equal(exA.recordBookingReceipt, true);
  assert.equal(exA.increaseDirectorDebt, true);
  assert.equal(exA.reduceDirectorDebt, false);
  assert.equal(exA.directorDebtDelta, 5000000);
  assert.deepEqual(exA.orderCodes, ['TIMESBK0127']);

  // Legacy label "Công nợ Linh Huy" also triggers Exception 21.5 identically
  const exALegacy = mod.evaluateDirectorBookingReceiptException({
    accountGroup: 'Nguồn khác',
    category30: 'Công nợ Linh Huy',
    directorParty: 'Phạm Quang Huy',
    confirmedCodeCell: 'TIMESBK0227',
    direction: 'IN',
    amountVnd: 3000000
  });
  assert.equal(exALegacy.isDualPosting, true);
  assert.equal(exALegacy.recordBookingReceipt, true);
  assert.equal(exALegacy.increaseDirectorDebt, true);

  // Exception 21.5 Case B: Director remits back to COMPANY_BANK -> ONLY reduces director debt, NEVER double-credits booking!
  const exB = mod.evaluateDirectorBookingReceiptException({
    accountGroup: 'COMPANY_BANK',
    category30: 'Công nợ Giám đốc',
    directorParty: 'Mai Khánh Linh',
    confirmedCodeCell: 'TIMESBK0127',
    direction: 'IN',
    amountVnd: 5000000
  });
  assert.equal(exB.isDualPosting, false);
  assert.equal(exB.recordBookingReceipt, false);
  assert.equal(exB.increaseDirectorDebt, false);
  assert.equal(exB.reduceDirectorDebt, true);
  assert.equal(exB.directorDebtDelta, -5000000);

  // Missing director party on OTHER_SOURCE -> must NOT dual post
  const noParty = mod.evaluateDirectorBookingReceiptException({
    accountGroup: 'OTHER_SOURCE',
    category30: 'Công nợ Giám đốc',
    directorParty: '',
    confirmedCodeCell: 'TIMESBK0127',
    direction: 'IN',
    amountVnd: 5000000
  });
  assert.equal(noParty.isDualPosting, false);
  assert.equal(noParty.recordBookingReceipt, false);
  assert.equal(noParty.increaseDirectorDebt, false);
});

test('v6.8.36 Wave 0 [4/8]: Reserve Fund 5 DP codes (#21) summary (0 virtual cost) & split validator', async () => {
  const mod = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  assert.deepEqual(
    mod.RESERVE_FUND_CODES_5.map((x) => [x.code, x.label]),
    [
      ['DP-DULICH', 'Du lịch nhân sự'],
      ['DP-YEP', 'YEP / tổng kết năm'],
      ['DP-THUONG', 'Thưởng dự kiến'],
      ['DP-PHUCLOI', 'Phúc lợi nhân sự'],
      ['DP-KHAC', 'Dự phòng khác']
    ]
  );

  assert.equal(mod.normalizeReserveFundCode('dp-dulich'), 'DP-DULICH');
  assert.equal(mod.normalizeReserveFundCode('DP_YEP'), 'DP-YEP');
  assert.equal(mod.normalizeReserveFundCode('Thưởng dự kiến'), 'DP-THUONG');
  assert.equal(mod.normalizeReserveFundCode('Phúc lợi nhân sự'), 'DP-PHUCLOI');
  assert.equal(mod.normalizeReserveFundCode('Dự phòng khác'), 'DP-KHAC');
  assert.equal(mod.normalizeReserveFundCode('DP-UNKNOWN'), '');

  // Empty budget => 0 virtual cost, affectsAccountingProfit=false, affectsLanAnhCommission=false
  const emptySummary = mod.computeReserveFundSummary([], [], '2027-01');
  assert.equal(emptySummary.affectsAccountingProfit, false);
  assert.equal(emptySummary.affectsLanAnhCommission, false);
  assert.equal(emptySummary.totals.totalPlannedBudget, 0);
  assert.equal(emptySummary.totals.totalActualOut, 0);
  assert.equal(emptySummary.items.length, 5);
  for (const item of emptySummary.items) {
    assert.equal(item.budgetConfigured, false);
    assert.equal(item.plannedBudget, 0);
  }

  // With budgets + split actual transaction + targetMonth filter
  const summary = mod.computeReserveFundSummary(
    [
      { code: 'DP-DULICH', ym: '2027-01', plannedBudget: 15000000 },
      { code: 'DP-YEP', ym: '2027-01', plannedBudget: null },
      { code: 'DP-THUONG', ym: '2027-02', plannedBudget: 20000000 }
    ],
    [
      {
        txDate: '2027-01-18',
        direction: 'OUT',
        splits: [
          { code: 'DP-DULICH', amount: 6000000 },
          { code: 'DP-PHUCLOI', amount: 2000000 }
        ]
      },
      { txDate: '2027-01-20', direction: 'IN', reserveFundCode: 'DP-DULICH', amount: 1000000 },
      { txDate: '2027-02-05', direction: 'OUT', reserveFundCode: 'DP-THUONG', amount: 9000000 }
    ],
    '2027-01'
  );
  assert.equal(summary.affectsAccountingProfit, false);
  assert.equal(summary.affectsLanAnhCommission, false);
  assert.equal(summary.byCode['DP-DULICH'].plannedBudget, 15000000);
  assert.equal(summary.byCode['DP-DULICH'].actualOut, 6000000);
  assert.equal(summary.byCode['DP-DULICH'].actualIn, 1000000);
  assert.equal(summary.byCode['DP-DULICH'].actualNetSpend, 5000000);
  assert.equal(summary.byCode['DP-DULICH'].remainingBudget, 10000000);
  assert.equal(summary.byCode['DP-YEP'].budgetConfigured, false);
  assert.equal(summary.byCode['DP-YEP'].plannedBudget, 0);
  assert.equal(summary.byCode['DP-THUONG'].plannedBudget, 0, '2027-02 budget excluded when targetMonth=2027-01');
  assert.equal(summary.byCode['DP-PHUCLOI'].actualOut, 2000000);

  // Split validator
  const okSplit = mod.validateReserveFundSplit(8000000, [
    { code: 'DP-DULICH', amount: 5000000 },
    { code: 'DP-YEP', amount: 3000000 }
  ]);
  assert.equal(okSplit.ok, true);
  assert.equal(okSplit.allocatedTotal, 8000000);
  assert.equal(okSplit.difference, 0);

  const overSplit = mod.validateReserveFundSplit(8000000, [
    { code: 'DP-DULICH', amount: 5000000 },
    { code: 'DP-YEP', amount: 4000000 }
  ]);
  assert.equal(overSplit.ok, false);
  assert.equal(overSplit.errorCode, 'SPLIT_EXCEEDS_TOTAL');

  const underSplit = mod.validateReserveFundSplit(8000000, [{ code: 'DP-DULICH', amount: 5000000 }]);
  assert.equal(underSplit.ok, false);
  assert.equal(underSplit.errorCode, 'SPLIT_SUM_MISMATCH');

  const dupSplit = mod.validateReserveFundSplit(8000000, [
    { code: 'DP-DULICH', amount: 4000000 },
    { code: 'DP-DULICH', amount: 4000000 }
  ]);
  assert.equal(dupSplit.ok, false);
  assert.equal(dupSplit.errorCode, 'DUPLICATE_RESERVE_FUND_CODE');

  const badCodeSplit = mod.validateReserveFundSplit(8000000, [{ code: 'DP-BOGUS', amount: 8000000 }]);
  assert.equal(badCodeSplit.ok, false);
  assert.equal(badCodeSplit.errorCode, 'INVALID_RESERVE_FUND_CODE');
});

test('v6.8.36 Wave 0 [5/8]: FINANCE_2027_FOUR_ZONES & REPORT_2027_7GROUPS_5COLS_SPEC contracts', async () => {
  const mod = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  assert.deepEqual(Object.keys(mod.FINANCE_2027_FOUR_ZONES), ['reconcile', 'debts', 'payroll_commissions', 'reports']);
  assert.equal(mod.FINANCE_2027_FOUR_ZONES.reports.readOnly, true);
  assert.ok(mod.FINANCE_2027_FOUR_ZONES.reconcile.legacyAliases.includes('invoices'));
  assert.ok(mod.FINANCE_2027_FOUR_ZONES.reconcile.legacyAliases.includes('thuchi'));
  assert.ok(mod.FINANCE_2027_FOUR_ZONES.debts.legacyAliases.includes('congno'));
  assert.ok(mod.FINANCE_2027_FOUR_ZONES.payroll_commissions.legacyAliases.includes('commissions'));
  assert.ok(mod.FINANCE_2027_FOUR_ZONES.reports.legacyAliases.includes('reports'));

  const directorSubTab = mod.FINANCE_2027_FOUR_ZONES.debts.subTabs.find((t) => t.id === 'director_debt');
  assert.deepEqual(directorSubTab.restrictedRoles, ['accountant', 'founder']);

  const rep = mod.REPORT_2027_7GROUPS_5COLS_SPEC;
  assert.equal(rep.groups.length, 7);
  assert.equal(rep.columns.length, 5);
  assert.deepEqual(rep.columns.map((c) => c.label), ['VPPT', 'VPĐN', 'VPHN', 'Trụ sở', 'Tổng cộng']);
  assert.deepEqual(rep.modes, ['PLANNED', 'ACTUAL']);
  assert.equal(rep.marketingExcludesCommissions, true);
  const mktGroup = rep.groups.find((g) => g.id === 'MARKETING');
  assert.equal(mktGroup.excludesCommissions, true);
  assert.equal(mktGroup.categoryIds.includes('HOA_HONG_SALES_CTV'), false);
});

test('v6.8.36 Wave 0 [6/8]: parseMultiOrderAllocationCell supports : / = / - and allowPartialSurplus while preserving 100% legacy mode', async () => {
  const mod = await importEsm('functions', '_lib', 'opsFinanceSchema.js');

  // Supports ':', '=', '-' and newline / ';'
  const mixed = mod.parseMultiOrderAllocationCell('TIMESBK0127: 3.000.000\nTIMESBK0227 = 2,000,000; TIMESBK0327 - 1000000', { expectedAmount: 6000000 });
  assert.equal(mixed.ok, true);
  assert.equal(mixed.totalAllocated, 6000000);
  assert.equal(mixed.allocations.length, 3);

  // Legacy mode (allowPartialSurplus omitted): totalAllocated < expectedAmount MUST still fail with ALLOCATION_SUM_MISMATCH
  const legacyUnder = mod.parseMultiOrderAllocationCell('TIMESBK0127: 3000000; TIMESBK0227: 4000000', { expectedAmount: 8000000 });
  assert.equal(legacyUnder.ok, false);
  assert.equal(legacyUnder.errorCode, 'ALLOCATION_SUM_MISMATCH');
  assert.equal('isPartialSurplus' in legacyUnder, false);

  // Legacy mode: totalAllocated > expectedAmount MUST still fail with ALLOCATION_SUM_MISMATCH
  const legacyOver = mod.parseMultiOrderAllocationCell('TIMESBK0127: 9000000', { expectedAmount: 8000000 });
  assert.equal(legacyOver.ok, false);
  assert.equal(legacyOver.errorCode, 'ALLOCATION_SUM_MISMATCH');

  // New mode (allowPartialSurplus: true): totalAllocated < expectedAmount => green_partial_surplus
  const partialSurplus = mod.parseMultiOrderAllocationCell('TIMESBK0127: 3000000\nTIMESBK0227 = 4000000', {
    expectedAmount: 8000000,
    allowPartialSurplus: true
  });
  assert.equal(partialSurplus.ok, true);
  assert.equal(partialSurplus.isPartialSurplus, true);
  assert.equal(partialSurplus.surplusAmount, 1000000);
  assert.equal(partialSurplus.rowColorState, 'green_partial_surplus');

  // New mode (allowPartialSurplus: true): totalAllocated > expectedAmount => red + ALLOCATION_EXCEEDS_AMOUNT
  const exceeds = mod.parseMultiOrderAllocationCell('TIMESBK0127 - 5000000; TIMESBK0227: 4000000', {
    expectedAmount: 8000000,
    allowPartialSurplus: true
  });
  assert.equal(exceeds.ok, false);
  assert.equal(exceeds.errorCode, 'ALLOCATION_EXCEEDS_AMOUNT');
  assert.equal(exceeds.rowColorState, 'red');

  // New mode exact match => white, not partial surplus
  const exactNew = mod.parseMultiOrderAllocationCell('TIMESBK0127: 8000000', {
    expectedAmount: 8000000,
    allowPartialSurplus: true
  });
  assert.equal(exactNew.ok, true);
  assert.equal(exactNew.isPartialSurplus, false);
  assert.equal(exactNew.surplusAmount, 0);
  assert.equal(exactNew.rowColorState, 'white');
});

test('v6.8.36 Wave 0 [7/8]: opsFirestore assertNotForbiddenTemplateSheet 1-arg compat, 2-arg RECONCILE_2027_SHEET_ID opt-in & resolveReconcile2027SheetId', async () => {
  const mod = await importEsm('functions', '_lib', 'opsFirestore.js');
  const BRIDGE_ID = '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc';
  const FORBIDDEN_TEMPLATE = '1Va-ROpyY1vH_UizSIiF3dku5yeMfdjwllgJ4Sd93JEI';
  const FORBIDDEN_PRICE = '1pTQ6C0h9Mu8ArtsCKVUXrcj1RSpCAEAiS4uOLeoHUHY';

  // 1-arg backward compatibility: ALL 3 blocked
  assert.throws(() => mod.assertNotForbiddenTemplateSheet(BRIDGE_ID), /FORBIDDEN_TEMPLATE_SHEET_WRITE/);
  assert.throws(() => mod.assertNotForbiddenTemplateSheet(FORBIDDEN_TEMPLATE), /FORBIDDEN_TEMPLATE_SHEET_WRITE/);
  assert.throws(() => mod.assertNotForbiddenTemplateSheet(FORBIDDEN_PRICE), /FORBIDDEN_TEMPLATE_SHEET_WRITE/);
  assert.equal(mod.assertNotForbiddenTemplateSheet('safe_sheet_id'), 'safe_sheet_id');

  // 2-arg with matching env.RECONCILE_2027_SHEET_ID allows ONLY the approved Reconcile 2027 bridge sheet
  assert.equal(
    mod.assertNotForbiddenTemplateSheet(BRIDGE_ID, { RECONCILE_2027_SHEET_ID: BRIDGE_ID }),
    BRIDGE_ID
  );
  // Mismatched env.RECONCILE_2027_SHEET_ID still blocks bridge sheet
  assert.throws(
    () => mod.assertNotForbiddenTemplateSheet(BRIDGE_ID, { RECONCILE_2027_SHEET_ID: 'other_id' }),
    /FORBIDDEN_TEMPLATE_SHEET_WRITE/
  );
  // Always-forbidden sheets stay forbidden EVEN IF put into env.RECONCILE_2027_SHEET_ID!
  assert.throws(
    () => mod.assertNotForbiddenTemplateSheet(FORBIDDEN_TEMPLATE, { RECONCILE_2027_SHEET_ID: FORBIDDEN_TEMPLATE }),
    /FORBIDDEN_TEMPLATE_SHEET_WRITE/
  );
  assert.throws(
    () => mod.assertNotForbiddenTemplateSheet(FORBIDDEN_PRICE, { RECONCILE_2027_SHEET_ID: FORBIDDEN_PRICE }),
    /FORBIDDEN_TEMPLATE_SHEET_WRITE/
  );

  // resolveReconcile2027SheetId
  assert.equal(mod.resolveReconcile2027SheetId({ RECONCILE_2027_SHEET_ID: BRIDGE_ID }, {}), BRIDGE_ID);
  assert.equal(mod.resolveReconcile2027SheetId({}, { reconcile2027SheetId: BRIDGE_ID }), BRIDGE_ID);
  assert.equal(mod.resolveReconcile2027SheetId({}, { financeLiveConfig: { reconcile2027SheetId: BRIDGE_ID } }), BRIDGE_ID);
  assert.equal(mod.resolveReconcile2027SheetId({}, {}), '');
  assert.throws(() => mod.resolveReconcile2027SheetId({ RECONCILE_2027_SHEET_ID: FORBIDDEN_PRICE }, {}), /FORBIDDEN_TEMPLATE_SHEET_WRITE/);
});

test('v6.8.36 Wave 0 [8/8]: OpsClient exports all 13 Batch 2 methods & Zero-Emoji compliance across modified files', async () => {
  const { OpsClient } = await importEsm('src', 'utils', 'OpsClient.js');

  const calls = [];
  const client = new OpsClient({
    getToken: async () => 'tok-v6836',
    transport: async (url, init) => {
      calls.push({ url, method: init.method, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  });

  await client.listReconcileTransactionsPaginated({ page: 1, pageSize: 50 });
  await client.previewMultiCodeAllocation({ rawCell: 'TIMESBK0127: 3000000', expectedAmount: 5000000 });
  await client.createPeriodAdjustment({ ym: '2027-01', amount: 1000000 });
  await client.approvePeriodAdjustment({ adjustmentId: 'adj_1' });
  await client.listDirectorDebt({ party: 'Mai Khánh Linh' });
  await client.recordDirectorDebtMovement({ party: 'Mai Khánh Linh', direction: 'IN', amount: 5000000 });
  await client.setDirectorOpeningBalance({ party: 'Mai Khánh Linh', openingBalance: 0, status: 'VERIFIED' });
  await client.manageDirectorParty({ mode: 'add', partyName: 'Giám đốc 3' });
  await client.listReserveFunds({ targetMonth: '2027-01' });
  await client.saveReserveFundBudget({ code: 'DP-DULICH', ym: '2027-01', plannedBudget: 10000000 });
  await client.splitReserveFundTx({ txId: 'GD0001', splits: [{ code: 'DP-DULICH', amount: 5000000 }] });
  await client.syncReconcile2027SheetRow({ txId: 'GD0001', sheetTab: 'TK công ty' });
  await client.getReport2027SevenGroups({ ym: '2027-01', mode: 'ACTUAL' });

  const expectedCalls = [
    ['/api/ops-reconcile', 'list_transactions_paginated'],
    ['/api/ops-reconcile', 'preview_multi_code_allocation'],
    ['/api/ops-vouchers', 'create_period_adjustment'],
    ['/api/ops-vouchers', 'approve_period_adjustment'],
    ['/api/ops-vouchers', 'list_director_debt'],
    ['/api/ops-vouchers', 'record_director_debt_movement'],
    ['/api/ops-vouchers', 'set_director_opening_balance'],
    ['/api/ops-vouchers', 'manage_director_party'],
    ['/api/ops-vouchers', 'list_reserve_funds'],
    ['/api/ops-vouchers', 'save_reserve_fund_budget'],
    ['/api/ops-vouchers', 'split_reserve_fund_tx'],
    ['/api/ops-reconcile', 'sync_reconcile_2027_sheet_row'],
    ['/api/ops-reports', 'report_2027_seven_groups']
  ];

  assert.equal(calls.length, expectedCalls.length);
  for (let i = 0; i < expectedCalls.length; i++) {
    assert.equal(calls[i].url, expectedCalls[i][0], `Call #${i + 1} URL mismatch`);
    assert.equal(calls[i].body.action, expectedCalls[i][1], `Call #${i + 1} action mismatch`);
  }
  assert.ok(calls[2].body.clientRequestId, 'createPeriodAdjustment must include clientRequestId');
  assert.ok(calls[5].body.clientRequestId, 'recordDirectorDebtMovement must include clientRequestId');
  assert.ok(calls[10].body.clientRequestId, 'splitReserveFundTx must include clientRequestId');

  // Zero-Emoji audit on modified Wave 0 files
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  for (const rel of ['functions/_lib/opsFinanceSchema.js', 'functions/_lib/opsFirestore.js', 'src/utils/OpsClient.js']) {
    assert.equal(emojiRe.test(readText(rel)), false, `Zero-Emoji violated in ${rel}`);
  }
});
