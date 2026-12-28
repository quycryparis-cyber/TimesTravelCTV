'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;

test('T30-M07 [1/9]: Exactly 3 Top-up objects (AG29 | KKDAY | TINGEE), 5 non-topup ticket suppliers excluded, Tingee excluded from Order Create dropdown', async () => {
  const tingee = await importEsm('functions', '_lib', 'tingeeTopupEngine.js');
  const agkk = await importEsm('functions', '_lib', 'agKkFundEngine.js');

  assert.deepEqual(Object.keys(tingee.TOPUP_FUND_SUPPLIER_DEFS), ['AG29', 'KKDAY', 'TINGEE']);
  assert.deepEqual(Object.keys(agkk.TOPUP_FUND_SUPPLIER_DEFS), ['AG29', 'KKDAY', 'TINGEE']);

  assert.equal(tingee.TOPUP_FUND_SUPPLIER_DEFS.AG29.sheetId, '1XWUPvPu7YiTIdauOi6KqKW3E-bXrzj49rBT2JWl_5Vc');
  assert.equal(tingee.TOPUP_FUND_SUPPLIER_DEFS.AG29.tabName, 'ĐỐI SOÁT AG');
  assert.equal(tingee.TOPUP_FUND_SUPPLIER_DEFS.AG29.gid, 2026122303);

  assert.equal(tingee.TOPUP_FUND_SUPPLIER_DEFS.KKDAY.tabName, 'ĐỐI SOÁT KK');
  assert.equal(tingee.TOPUP_FUND_SUPPLIER_DEFS.KKDAY.gid, 2026122304);

  assert.equal(tingee.TOPUP_FUND_SUPPLIER_DEFS.TINGEE.tabName, 'ĐỐI SOÁT QR TINGEE');
  assert.equal(tingee.TOPUP_FUND_SUPPLIER_DEFS.TINGEE.gid, 192775602);
  assert.equal(tingee.TOPUP_FUND_SUPPLIER_DEFS.TINGEE.singleTabOnly, true);
  assert.equal(tingee.TOPUP_FUND_SUPPLIER_DEFS.TINGEE.isPaymentServiceOnly, true);
  assert.equal(tingee.TOPUP_FUND_SUPPLIER_DEFS.TINGEE.allowInOrderCreateDropdown, false);
  assert.equal(tingee.TOPUP_FUND_SUPPLIER_DEFS.TINGEE.hasProductPriceNetTab, false);
  assert.deepEqual(tingee.TOPUP_FUND_SUPPLIER_DEFS.TINGEE.sectionLabels, ['Thu QR', 'Top-up']);

  // 5 non-topup ticket suppliers must NOT be classified as Top-up
  const nonTopupNames = ['VMB Easy', 'VMB nguồn khác', 'Ký ức Hội An', 'Núi Thần Tài', 'Vé Tổng Hợp'];
  for (const name of nonTopupNames) {
    assert.equal(tingee.hasSupplierTopup(name), false, `${name} must NOT have Top-up`);
    assert.equal(tingee.isPaymentServiceOnlySupplier(name), false, `${name} is not payment-service-only`);
  }

  assert.equal(tingee.hasSupplierTopup('AG29'), true);
  assert.equal(tingee.hasSupplierTopup('KKDAY'), true);
  assert.equal(tingee.hasSupplierTopup('Tingee'), true);

  // Payment-service-only check & Order Create dropdown filter
  assert.equal(tingee.isPaymentServiceOnlySupplier('TINGEE'), true);
  assert.equal(tingee.isPaymentServiceOnlySupplier({ supplierCode: 'TINGEE', name: 'Tingee QR' }), true);
  assert.equal(tingee.isPaymentServiceOnlySupplier({ supplierCode: 'AG29', name: 'Thế Giới Vé Rẻ' }), false);

  const dropdownList = tingee.filterOrderCreateSuppliers([
    { supplierCode: 'KS0001', name: 'Vinpearl Nha Trang' },
    { supplierCode: 'AG29', name: 'Thế Giới Vé Rẻ' },
    { supplierCode: 'TINGEE', name: 'Tingee', category: 'payment_service_only' },
    { supplierCode: 'VE0005', name: 'Ký ức Hội An' }
  ]);
  assert.deepEqual(dropdownList.map((s) => s.supplierCode), ['KS0001', 'AG29', 'VE0005']);
});

test('T30-M07 [2/9]: findNextEmptyRowInBlock isolates A:O (row >= 2) vs Q:AE (row >= 7) cleanly even when skewed or AA has formulas', async () => {
  const tingee = await importEsm('functions', '_lib', 'tingeeTopupEngine.js');

  // Empty blocks -> startRow
  assert.equal(tingee.findNextEmptyRowInBlock([], [0, 1, 2], 2), 2);
  assert.equal(tingee.findNextEmptyRowInBlock([], [0, 2, 6], 7), 7);

  // Case 1: Block A:O has 120 QR rows (rows 2..121), Block Q:AE has 3 Top-up rows (rows 7..9)
  // plus trailing empty rows containing pre-filled formulas in col AA (offset 10)
  const qrRows = Array.from({ length: 120 }, (_, i) => [
    '2027-01-15',
    `BANKREF-${i + 1}`,
    `BILL-${i + 1}`
  ]);
  const topupRows = [
    ['2027-01-05', 'Top-up gói QR', 'TG-PKG-001', 1_000_000, 1_000_000, 'TK Công ty', 'SK-NO-001', 'PC001', 500, 120, 380],
    ['2027-01-10', 'Top-up gói QR', 'TG-PKG-002', 2_000_000, 2_000_000, 'TK Công ty', 'SK-NO-002', 'PC002', 1000, 200, 800],
    ['2027-01-12', 'Top-up gói QR', 'TG-PKG-003', 500_000, 500_000, 'TK Công ty', 'SK-NO-003', 'PC003', 250, 50, 200],
    // Rows 10..121 in Q:AE have blank Q/S/W, only pre-filled formula value '' or 0 in AA (offset 10)
    ...Array.from({ length: 112 }, () => ['', '', '', '', '', '', '', '', '', '', ''])
  ];

  assert.equal(tingee.findNextEmptyRowInBlock(qrRows, [0, 1, 2], 2), 122);
  assert.equal(tingee.findNextEmptyRowInBlock(topupRows, [0, 2, 6], 7), 10, 'Q:AE must write at row 10, NEVER at sheet-wide getLastRow()+1=122');

  // Case 2: Reverse skew — Q:AE has 30 rows (rows 7..36), A:O only has 3 rows (rows 2..4)
  const shortQrRows = [
    ['2027-01-01', 'REF-1', 'BILL-1'],
    ['2027-01-02', 'REF-2', 'BILL-2'],
    ['2027-01-03', 'REF-3', 'BILL-3'],
    ['', '', ''],
    ['', '', '']
  ];
  const longTopupRows = Array.from({ length: 30 }, (_, i) => [
    '2027-01-05', '', `TG-PKG-${i + 1}`, '', '', '', `SK-${i + 1}`
  ]);
  assert.equal(tingee.findNextEmptyQrRow(shortQrRows), 5, 'A:O must write at row 5, NEVER at 37');
  assert.equal(tingee.findNextEmptyTingeeTopupRow(longTopupRows), 37);
});

test('T30-M07 [3/9]: buildTingeeTopupRowUpdateRange writes strictly Q{row}:AE{row}, exact 15 cols, row-accurate AA formula, blocks row < 7 & API secrets', async () => {
  const tingee = await importEsm('functions', '_lib', 'tingeeTopupEngine.js');

  assert.equal(tingee.TINGEE_TOPUP_COLUMNS.length, 15);
  assert.equal(tingee.TINGEE_TOPUP_COLUMNS[0].col, 'Q');
  assert.equal(tingee.TINGEE_TOPUP_COLUMNS[10].col, 'AA');
  assert.equal(tingee.TINGEE_TOPUP_COLUMNS[14].col, 'AE');

  const built = tingee.buildTingeeTopupRowUpdateRange(10, {
    voucherDate: '2027-01-20',
    entryType: 'Mua gói lượt QR',
    packageCode: 'HENO-2027-01',
    invoiceAmountVnd: 1_500_000,
    actualPaidVnd: 1_500_000,
    fundingSource: 'TK Công ty MB',
    bankStatementRowId: 'SKN-20270120-09',
    pcVoucherNo: 'PC0045',
    quotaGranted: 1000,
    quotaUsed: 250,
    expiryDate: '2027-12-31',
    reconcileStatus: 'Đã đối soát',
    invoiceRef: 'HD-HENO-001',
    note: 'Gói Q1/2027'
  });

  assert.equal(built.ok, true);
  assert.equal(built.shortRange, 'Q10:AE10');
  assert.equal(built.range, "'ĐỐI SOÁT QR TINGEE'!Q10:AE10");
  assert.equal(built.touchesQrBlockAO, false);
  assert.equal(built.affectsQrPoints, false);
  assert.equal(built.affectsOrderReceiptPt, false);
  assert.equal(built.secretStoredInSheet, false);
  assert.equal(built.values[0].length, 15);
  assert.equal(built.values[0][0], '2027-01-20'); // Q
  assert.equal(built.values[0][2], 'HENO-2027-01'); // S
  assert.equal(built.values[0][6], 'SKN-20270120-09'); // W
  assert.equal(built.values[0][10], built.aaFormula); // AA
  assert.ok(built.aaFormula.includes('Y10') && built.aaFormula.includes('Z10') && built.aaFormula.includes('AB10'));
  assert.equal(/\b[A-P]\d+\b/.test(built.aaFormula), false, 'AA formula must never reference A:P');

  // Missing numeric evidence must stay empty string '' (NEVER coerced to 0)
  const blankNums = tingee.buildTingeeTopupRowUpdateRange(11, {
    voucherDate: '2027-01-21',
    packageCode: 'HENO-PENDING-02'
  });
  assert.equal(blankNums.values[0][3], ''); // T
  assert.equal(blankNums.values[0][4], ''); // U
  assert.equal(blankNums.values[0][8], ''); // Y
  assert.equal(blankNums.values[0][9], ''); // Z

  // Reject row < 7 & ranges touching A:P
  assert.throws(
    () => tingee.buildTingeeTopupRowUpdateRange(6, { packageCode: 'BAD' }),
    (err) => err.code === 'FORBIDDEN_TINGEE_TOPUP_ROW'
  );
  assert.throws(
    () => tingee.assertTingeeTopupRangeSafety("'ĐỐI SOÁT QR TINGEE'!A7:AE7"),
    (err) => err.code === 'FORBIDDEN_TINGEE_TOPUP_RANGE'
  );
  assert.throws(
    () => tingee.assertTingeeTopupRangeSafety("'ĐỐI SOÁT QR TINGEE'!P7:AE7"),
    (err) => err.code === 'FORBIDDEN_TINGEE_TOPUP_RANGE'
  );

  // Reject API secrets entering Sheet
  assert.throws(
    () => tingee.buildTingeeTopupRowUpdateRange(12, { packageCode: 'PKG-1', secretToken: 'sk_live_secret_123' }),
    (err) => err.code === 'FORBIDDEN_API_SECRET_IN_SHEET'
  );
  assert.throws(
    () => tingee.buildTingeeTopupRowUpdateRange(12, { packageCode: 'PKG-1', note: 'Bearer eyJhbGciOiJIUzI1NiJ9.abcdef' }),
    (err) => err.code === 'FORBIDDEN_API_SECRET_IN_SHEET'
  );
});

test('T30-M07 [4/9]: computeTingeeTopupSummary computes 4 metrics, expired=0, null when no evidence, UNC excluded, mismatchWarning flagged', async () => {
  const tingee = await importEsm('functions', '_lib', 'tingeeTopupEngine.js');

  // Empty / missing evidence -> strictly null (NOT 0!)
  const emptySum = tingee.computeTingeeTopupSummary([], { todayICT: '2027-03-01' });
  assert.equal(emptySum.reconciledSpendVnd, null);
  assert.equal(emptySum.totalQuotaGranted, null);
  assert.equal(emptySum.totalQuotaUsed, null);
  assert.equal(emptySum.remainingValidQuota, null);
  assert.equal(emptySum.convertsUnusedQuotaToCash, false);
  assert.equal(emptySum.unusedQuotaMonetaryValueVnd, null);
  assert.equal(emptySum.affectsQrPoints, false);
  assert.equal(emptySum.affectsOrderReceiptPt, false);

  // Active valid + Expired + UNC-only + Mismatch warning
  const res = tingee.computeTingeeTopupSummary([
    {
      rowIndex: 7,
      packageCode: 'TG-001',
      bankStatementRowId: 'SK-001',
      invoiceAmountVnd: 1_000_000,
      actualPaidVnd: 1_000_000,
      quotaGranted: 500,
      quotaUsed: 120,
      reportedRemainingQuota: 380,
      expiryDate: '2027-12-31'
    },
    {
      // Expired package (2027-02-01 < 2027-03-01) -> remainingValidQuota MUST be 0 (not 200!)
      // Also reportedRemainingQuota=200 causes mismatchWarning!
      rowIndex: 8,
      packageCode: 'TG-002',
      bankStatementRowId: 'SK-002',
      invoiceAmountVnd: 600_000,
      actualPaidVnd: 600_000,
      quotaGranted: 300,
      quotaUsed: 100,
      reportedRemainingQuota: 200,
      expiryDate: '2027-02-01'
    },
    {
      // UNC-only -> MUST NOT count into reconciledSpendVnd!
      rowIndex: 9,
      packageCode: 'TG-003',
      bankStatementRowId: '',
      invoiceAmountVnd: 2_000_000,
      actualPaidVnd: 2_000_000,
      isUncOnly: true,
      quotaGranted: null,
      quotaUsed: null
    }
  ], { todayICT: '2027-03-01' });

  assert.equal(res.reconciledSpendVnd, 1_600_000, 'Only TG-001 + TG-002 reconciled; UNC-only TG-003 excluded');
  assert.equal(res.totalQuotaGranted, 800);
  assert.equal(res.totalQuotaUsed, 220);
  assert.equal(res.remainingValidQuota, 380, 'Expired TG-002 contributes 0; valid TG-001 contributes 380');
  assert.equal(res.rows[1].isExpired, true);
  assert.equal(res.rows[1].remainingValidQuota, 0);
  assert.equal(res.hasMismatchWarning, true);
  assert.ok(res.mismatchWarnings.some((w) => w.code === 'REMAINING_QUOTA_MISMATCH'));
  assert.ok(res.mismatchWarnings.some((w) => w.code === 'UNC_ONLY_NOT_RECONCILED'));
  assert.equal(res.convertsUnusedQuotaToCash, false);
  assert.equal(res.unusedQuotaMonetaryValueVnd, null);
});

test('T30-M07 [5/9]: Payment matching blocks amount-only & UNC, requires BOTH S+W; dedup blocks duplicate (S, W)', async () => {
  const tingee = await importEsm('functions', '_lib', 'tingeeTopupEngine.js');

  const bankDebits = [
    { bankStatementRowId: 'SK-DEBIT-101', direction: 'OUT', debitAmountVnd: 1_500_000, description: 'TT GOI HENO-2027-01' },
    { bankStatementRowId: 'SK-CREDIT-102', direction: 'IN', debitAmountVnd: 1_500_000, description: 'KHACH CK HENO-2027-01' }
  ];

  // 1. UNC-only blocked
  const uncRes = tingee.matchTingeeTopupPayment({
    entry: { packageCode: 'HENO-2027-01', bankStatementRowId: 'SK-DEBIT-101', actualPaidVnd: 1_500_000, documentType: 'UNC' },
    bankDebitRows: bankDebits
  });
  assert.equal(uncRes.matched, false);
  assert.equal(uncRes.code, 'UNC_NOT_PAYMENT_PROOF');

  // 2. Same amount (1,500,000) but wrong/missing packageCode S or statementRowId W -> AMOUNT_ONLY_MATCH_FORBIDDEN!
  const amountOnly1 = tingee.matchTingeeTopupPayment({
    entry: { packageCode: 'HENO-WRONG', bankStatementRowId: 'SK-DEBIT-101', actualPaidVnd: 1_500_000 },
    bankDebitRows: bankDebits
  });
  assert.equal(amountOnly1.matched, false);
  assert.equal(amountOnly1.code, 'AMOUNT_ONLY_MATCH_FORBIDDEN');

  const amountOnly2 = tingee.matchTingeeTopupPayment({
    entry: { packageCode: '', bankStatementRowId: '', actualPaidVnd: 1_500_000 },
    bankDebitRows: bankDebits
  });
  assert.equal(amountOnly2.matched, false);
  assert.equal(amountOnly2.code, 'AMOUNT_ONLY_MATCH_FORBIDDEN');

  // 3. Bank credit (IN) is ignored even with matching S + W
  const wrongDir = tingee.matchTingeeTopupPayment({
    entry: { packageCode: 'HENO-2027-01', bankStatementRowId: 'SK-CREDIT-102', actualPaidVnd: 1_500_000 },
    bankDebitRows: bankDebits
  });
  assert.equal(wrongDir.matched, false);

  // 4. Exact match on BOTH packageCode (S) AND bankStatementRowId (W) on OUT debit row -> matched!
  const okMatch = tingee.matchTingeeTopupPayment({
    entry: { packageCode: 'HENO-2027-01', bankStatementRowId: 'SK-DEBIT-101', actualPaidVnd: 1_500_000 },
    bankDebitRows: bankDebits
  });
  assert.equal(okMatch.ok, true);
  assert.equal(okMatch.matched, true);
  assert.equal(okMatch.code, 'MATCHED_BY_PACKAGE_AND_STATEMENT');

  // 5. Duplicate protection on (S, W)
  const dupCheck = tingee.checkTingeeTopupDuplicate(
    [{ rowIndex: 7, packageCode: 'HENO-2027-01', bankStatementRowId: 'SK-DEBIT-101' }],
    { packageCode: 'heno-2027-01', bankStatementRowId: 'sk-debit-101' }
  );
  assert.equal(dupCheck.ok, false);
  assert.equal(dupCheck.isDuplicate, true);
  assert.equal(dupCheck.status, 409);
  assert.equal(dupCheck.code, 'DUPLICATE_TINGEE_TOPUP_SW');

  const notDup = tingee.checkTingeeTopupDuplicate(
    [{ rowIndex: 7, packageCode: 'HENO-2027-01', bankStatementRowId: 'SK-DEBIT-101' }],
    { packageCode: 'HENO-2027-02', bankStatementRowId: 'SK-DEBIT-102' }
  );
  assert.equal(notDup.ok, true);
  assert.equal(notDup.isDuplicate, false);
});

test('T30-M07 [6/9]: RBAC canManageTingeeTopup allows ONLY Founder & KTTH (KTTT read-only scoped, Sales & KTT denied)', async () => {
  const tingee = await importEsm('functions', '_lib', 'tingeeTopupEngine.js');

  const founder = { email: 'book.timestravel@gmail.com', staffId: 'NV001', staffRole: 'super_admin', isSuperAdmin: true, active: true };
  const ktth = { email: 'dieuhanh.timestravel@gmail.com', staffId: 'NV005', staffRole: 'accountant_general', active: true };
  const kttt = { email: 'thanhtoan@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', active: true };
  const ktt = { email: 'thue@timestravel.vn', staffId: 'NV006', staffRole: 'accountant_tax', active: true };
  const sales = { email: 'sales1@timestravel.vn', staffId: 'NV010', staffRole: 'sales', active: true };
  const roPreview = { ...founder, pilotPersonaActive: 'accountant', pilotPersonaReadOnly: true };

  assert.equal(tingee.canManageTingeeTopup(founder), true);
  assert.equal(tingee.canManageTingeeTopup(ktth), true);
  assert.equal(tingee.canManageTingeeTopup(kttt), false);
  assert.equal(tingee.canManageTingeeTopup(ktt), false);
  assert.equal(tingee.canManageTingeeTopup(sales), false);
  assert.equal(tingee.canManageTingeeTopup(roPreview), false);
  assert.equal(tingee.canManageTingeeTopup(null), false);

  const ktttAccess = tingee.getTingeeTopupAccess(kttt);
  assert.equal(ktttAccess.canRead, true);
  assert.equal(ktttAccess.canManage, false);
  assert.equal(ktttAccess.canCreatePc, false);
  assert.equal(ktttAccess.canWriteLedger, false);
  assert.equal(ktttAccess.scope, 'read_only_scoped');

  const salesAccess = tingee.getTingeeTopupAccess(sales);
  assert.equal(salesAccess.canRead, false);
  assert.equal(salesAccess.canManage, false);
  assert.equal(salesAccess.scope, 'denied');
});

test('T30-M07 [7/9]: parseSupplierCreditOpeningRows (gid=128990870, header row 5, A..M) filters unverified rows, tracks <=30d expiry, 0 bank cashflow, & Fail-Closed 403/401/404', async () => {
  const tingee = await importEsm('functions', '_lib', 'tingeeTopupEngine.js');

  assert.equal(tingee.CREDIT_OFFSET_OPENING_SHEET_ID, '16EhguxB7H6duNHSt9_50t_wZXAKShW4Y7T5LCSupEtI');
  assert.equal(tingee.CREDIT_OFFSET_OPENING_GID, '128990870');
  assert.equal(tingee.CREDIT_OFFSET_OPENING_TAB_NAME, 'Số dư đầu kỳ');
  assert.equal(tingee.CREDIT_OFFSET_OPENING_HEADER_ROW, 5);

  const sheetA5toM = [
    ['Mã NCC', 'Tên NCC', 'Loại', 'Mã booking/chương trình gốc', 'Số dư 01/01/2027', 'Hạn', 'Chứng từ', 'Ghi chú', 'Xác nhận Lan Anh', 'Đã cấn 2027', 'Còn dư', 'Đồng bộ', 'Mã khoản Web'],
    // Row 6: Verified, expiring in 19 days (<= 30 days)
    ['KS0001', 'Vinpearl Nha Trang', 'Giữ cọc', 'TIMESBK000826', '5.000.000', '2027-02-20', 'UNC-2026-88', 'Chốt đầu kỳ', 'Đã xác nhận - Lan Anh', '1.000.000', '4.000.000', 'Chưa đồng bộ', 'CT000001'],
    // Row 7: Verified, NOT expiring soon (150 days away)
    ['KS0002', 'InterContinental DN', 'Trả thừa', 'TIMESBK000926', 3_000_000, '30/06/2027', 'MAIL-XAC-NHAN-01', '', 'Founder duyệt', 0, 3_000_000, '', ''],
    // Row 8: Missing evidence (G empty) -> skippedPendingVerification
    ['KS0003', 'Furama Resort', 'Kickback', 'CTKM-2026', 2_000_000, '2027-02-15', '', 'Chờ lấy file', 'Đã xác nhận', 0, 2_000_000, '', ''],
    // Row 9: Missing Lan Anh confirmation (I pending) -> skippedPendingVerification
    ['KS0004', 'Novotel DN', 'Giữ cọc', 'TIMESBK001026', 1_500_000, '2027-02-10', 'HD-2026-11', '', 'Chờ duyệt', 0, 1_500_000, '', ''],
    // Row 10: Missing BOTH G and I -> skippedPendingVerification
    ['KS0005', 'Pullman DN', 'Hoàn hủy', 'TIMESBK001126', 4_000_000, '2027-04-01', 'Chưa có', '', '', 0, 4_000_000, '', '']
  ];

  const parsed = tingee.parseSupplierCreditOpeningRows(sheetA5toM, { todayICT: '2027-02-01' });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.eligibleRows.length, 2);
  assert.equal(parsed.skippedPendingVerification.length, 3);
  assert.equal(parsed.summary.totalEligibleOpeningVnd, 8_000_000);
  assert.equal(parsed.summary.expiringSoonCount, 1);
  assert.equal(parsed.summary.generatesBankTransaction, false);

  const row6 = parsed.eligibleRows[0];
  assert.equal(row6.rowNumber, 6);
  assert.equal(row6.supplierCode, 'KS0001');
  assert.equal(row6.openingBalance2027Vnd, 5_000_000);
  assert.equal(row6.daysUntilExpiry, 19);
  assert.equal(row6.isExpiringSoon, true);
  assert.equal(row6.isExpired, false);
  assert.equal(row6.generatesBankTransaction, false);
  assert.equal(row6.affectsBankCashflow, false);

  const row7 = parsed.eligibleRows[1];
  assert.equal(row7.rowNumber, 7);
  assert.equal(row7.expiryDate, '2027-06-30');
  assert.equal(row7.isExpiringSoon, false);
  assert.equal(row7.generatesBankTransaction, false);

  assert.deepEqual(parsed.skippedPendingVerification[0].missingReasons, ['MISSING_EVIDENCE']);
  assert.deepEqual(parsed.skippedPendingVerification[1].missingReasons, ['MISSING_LAN_ANH_CONFIRMATION']);
  assert.deepEqual(parsed.skippedPendingVerification[2].missingReasons, ['MISSING_EVIDENCE', 'MISSING_LAN_ANH_CONFIRMATION']);

  // Fail-Closed error builder on 403, 401, 404
  for (const status of [403, 401, 404]) {
    const fc = tingee.buildCreditOpeningSheetFailClosedError(status, 'Permission denied');
    assert.equal(fc.ok, false);
    assert.equal(fc.failClosed, true);
    assert.equal(fc.code, 'SHEET_PERMISSION_REQUIRED');
    assert.equal(fc.httpStatus, status);
    assert.equal(fc.sheetId, '16EhguxB7H6duNHSt9_50t_wZXAKShW4Y7T5LCSupEtI');
    assert.equal(fc.gid, '128990870');
    assert.equal(fc.preserveExistingData, true);
    assert.equal(fc.overwriteExistingWithEmpty, false);
    assert.ok(fc.messageVi.includes('16EhguxB7H6duNHSt9_50t_wZXAKShW4Y7T5LCSupEtI'));
    assert.ok(fc.messageVi.includes('128990870'));
    assert.ok(fc.messageVi.includes(String(status)));
  }
});

test('T30-M07 [8/9]: agKkFundEngine 7 metrics (20+100-35+5-10=80m, NCC 79m -> diff +1m), null diff/opening, AG29/KKDAY aliases, A4 blocks autoTopup', async () => {
  const agkk = await importEsm('functions', '_lib', 'agKkFundEngine.js');

  assert.equal(agkk.normalizeAgKkSupplierCode('AG29'), 'AG');
  assert.equal(agkk.normalizeAgKkSupplierCode('KKDAY'), 'KK');
  assert.equal(agkk.normalizeAgKkSupplierCode('TINGEE'), '', 'TINGEE must stay isolated from AG/KK 7-metric ledger');

  // 7 canonical metrics: 20 + 100 - 35 + 5 - 10 + 0 = 80m, NCC reports 79m -> diff = +1m
  const txs = [
    { supplierCode: 'AG29', txType: 'OPENING_BALANCE', period: '2027-01', txDate: '2027-01-01', amountVnd: 20_000_000, signedAmountVnd: 20_000_000, status: 'posted' },
    { supplierCode: 'AG29', txType: 'TOPUP', period: '2027-01', txDate: '2027-01-05', amountVnd: 100_000_000, signedAmountVnd: 100_000_000, status: 'posted' },
    { supplierCode: 'AG29', txType: 'ALLOCATE', period: '2027-01', txDate: '2027-01-08', amountVnd: 35_000_000, signedAmountVnd: -35_000_000, status: 'posted' },
    { supplierCode: 'AG29', txType: 'REFUND_ALLOCATION', period: '2027-01', txDate: '2027-01-12', amountVnd: 5_000_000, signedAmountVnd: 5_000_000, status: 'posted' },
    { supplierCode: 'AG29', txType: 'SUPPLIER_REFUND', period: '2027-01', txDate: '2027-01-18', amountVnd: 10_000_000, signedAmountVnd: -10_000_000, bankStatementCreditMatched: true, status: 'posted' }
  ];

  const withReport = agkk.computeAgKkLedgerSummary({
    supplierCode: 'AG29',
    period: '2027-01',
    transactions: txs,
    supplierReport: { reportedBalanceVnd: 79_000_000 }
  });
  assert.equal(withReport.ok, true);
  assert.equal(withReport.summary.openingBalanceVnd, 20_000_000);
  assert.equal(withReport.summary.topupVnd, 100_000_000);
  assert.equal(withReport.summary.allocatedVnd, 35_000_000);
  assert.equal(withReport.summary.refundAllocationVnd, 5_000_000);
  assert.equal(withReport.summary.supplierRefundVnd, 10_000_000);
  assert.equal(withReport.summary.netAdjustmentVnd, 0);
  assert.equal(withReport.summary.closingBalanceVnd, 80_000_000);
  assert.equal(withReport.summary.balanceDiffVnd, 1_000_000);

  // Without supplier report -> balanceDiffVnd strictly null
  const noReport = agkk.computeAgKkLedgerSummary({
    supplierCode: 'AG29',
    period: '2027-01',
    transactions: txs,
    supplierReport: null
  });
  assert.equal(noReport.summary.balanceDiffVnd, null);

  // No data -> openingBalanceVnd strictly null, display '—' (never defaulted to 0)
  const emptyKk = agkk.computeAgKkLedgerSummary({
    supplierCode: 'KKDAY',
    period: '2027-01',
    transactions: []
  });
  assert.equal(emptyKk.hasData, false);
  assert.equal(emptyKk.summary.openingBalanceVnd, null);
  assert.equal(emptyKk.summary.openingDisplayLabel, '—');
  assert.equal(agkk.formatAgKkMetricOrDash(emptyKk.summary.openingBalanceVnd), '—');

  // strictOpeningNull when transactions exist without an opening balance row -> opening null ('—')
  const noOpeningStrict = agkk.computeAgKkLedgerSummary({
    supplierCode: 'KKDAY',
    period: '2027-01',
    transactions: [{ supplierCode: 'KKDAY', txType: 'TOPUP', period: '2027-01', txDate: '2027-01-03', amountVnd: 50_000_000, signedAmountVnd: 50_000_000, status: 'posted' }],
    strictOpeningNull: true
  });
  assert.equal(noOpeningStrict.hasConfirmedOpeningBalance, false);
  assert.equal(noOpeningStrict.summary.openingBalanceVnd, null);
  assert.equal(noOpeningStrict.summary.openingDisplayLabel, '—');

  // A4 unverified blocks auto-topup in both Pilot & Live, and hard-blocks Live writes with 423
  const liveA4 = agkk.evaluateAgKkBankVerificationGate({
    supplierCode: 'AG29',
    dataEnv: 'live',
    sheetA4Text: 'STK pháp nhân: CHƯA XÁC MINH'
  });
  assert.equal(liveA4.ok, false);
  assert.equal(liveA4.status, 423);
  assert.equal(liveA4.code, 'SUPPLIER_BANK_UNVERIFIED');
  assert.equal(liveA4.autoTopupAllowed, false);

  const pilotA4 = agkk.evaluateAgKkBankVerificationGate({
    supplierCode: 'AG29',
    dataEnv: 'pilot',
    sheetA4Text: 'STK pháp nhân: CHƯA XÁC MINH'
  });
  assert.equal(pilotA4.ok, true);
  assert.equal(pilotA4.isBankUnverified, true);
  assert.equal(pilotA4.autoTopupAllowed, false, 'A4 unverified must always block automatic top-up');
});

test('T30-M07 [9/9]: Hygiene — 0 Emoji & 0 external CDN across owned production files', () => {
  for (const rel of ['functions/_lib/tingeeTopupEngine.js', 'functions/_lib/agKkFundEngine.js']) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Found disallowed emoji/pictograph in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Found disallowed external CDN URL in ${rel}`);
  }
});
