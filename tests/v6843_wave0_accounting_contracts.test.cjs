const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function loadMod(relPath) {
  return import(pathToFileURL(path.resolve(__dirname, '..', relPath)).href);
}

test('v6.8.43 Wave 0 [1/8]: TK PL verified empty columns AC/AD added cleanly without breaking legacy schema', async () => {
  const mod = await loadMod('functions/_lib/opsFinanceSchema.js');
  const pl = mod.RECONCILE_2027_V23_1_MAPPING.columns.pl;
  assert.equal(pl.confirmCol, 'W');
  assert.equal(pl.suggestCol, 'X');
  assert.equal(pl.categoryCol, 'Y');
  assert.equal(pl.noteCol, 'Z');
  assert.equal(pl.webVoucherCodeCol, 'AC');
  assert.equal(pl.webSyncStatusCol, 'AD');
  assert.equal(pl.acAdVerifiedEmpty20261225, true);
  assert.deepEqual(mod.RECONCILE_2027_V23_1_MAPPING.columns.readonlySuggestCols, ['M', 'Q', 'X']);
});

test('v6.8.43 Wave 0 [2/8]: 3-role accounting isolation strips sensitive fields for NV006 Tax & NV007 Payment', async () => {
  const fin = await loadMod('functions/_lib/opsFinanceSchema.js');
  const guards = await loadMod('functions/_lib/opsPolicyGuards.js');

  const sampleOrder = {
    orderCode: 'TIMESBK000127',
    guestRepName: 'Nguyễn Văn A',
    totalReceivable: 15000000,
    actualReceived: 15000000,
    totalNet: 12000000,
    orderProfit: 3000000,
    profitVnd: 3000000,
    salesCommissionAmount: 450000,
    totalPayable: 12000000,
    actualPaid: 6000000,
    remainingPayable: 6000000,
    supplierFunds: 5000000,
    directorDebt: 2000000,
    reserveFunds: 1000000,
    netCashFlow: 9000000,
    kpiRank: 2,
    items: [{ itemId: 'it1', title: 'Hotel A', unitNet: 12000000, totalReceivable: 15000000 }]
  };

  // NV006 Tax Accountant: sees totalReceivable/actualReceived, NEVER NET/profit/commission/payable/funds/cashflow
  const taxActor = { staffId: 'NV006', staffRole: 'accountant_tax', permissions: { col_BK: true } };
  assert.equal(fin.resolveAccountingSubrole(taxActor), 'accountant_tax');
  const forTax = guards.sanitizeOrderPayloadForActor(sampleOrder, taxActor);
  assert.equal(forTax.totalReceivable, 15000000);
  assert.equal(forTax.actualReceived, 15000000);
  assert.equal(forTax.totalNet, undefined);
  assert.equal(forTax.orderProfit, undefined);
  assert.equal(forTax.salesCommissionAmount, undefined);
  assert.equal(forTax.totalPayable, undefined);
  assert.equal(forTax.actualPaid, undefined);
  assert.equal(forTax.supplierFunds, undefined);
  assert.equal(forTax.directorDebt, undefined);
  assert.equal(forTax.reserveFunds, undefined);
  assert.equal(forTax.netCashFlow, undefined);
  assert.equal(forTax.items[0].unitNet, undefined);

  // NV007 Payment Accountant: sees totalReceivable/actualReceived/totalPayable/actualPaid/remainingPayable, NEVER profit/commission/NET/KPI
  const payActor = { staffId: 'NV007', staffRole: 'accountant_payment', permissions: { col_BL: true } };
  assert.equal(fin.resolveAccountingSubrole(payActor), 'accountant_payment');
  const forPay = guards.sanitizeOrderPayloadForActor(sampleOrder, payActor);
  assert.equal(forPay.totalReceivable, 15000000);
  assert.equal(forPay.actualReceived, 15000000);
  assert.equal(forPay.totalPayable, 12000000);
  assert.equal(forPay.actualPaid, 6000000);
  assert.equal(forPay.remainingPayable, 6000000);
  assert.equal(forPay.orderProfit, undefined);
  assert.equal(forPay.profitVnd, undefined);
  assert.equal(forPay.salesCommissionAmount, undefined);
  assert.equal(forPay.totalNet, undefined);
  assert.equal(forPay.kpiRank, undefined);
  assert.equal(forPay.items[0].unitNet, undefined);

  // NV005 General Accountant: sees full data
  const genActor = { staffId: 'NV005', staffRole: 'ops_accountant', isAccountant: true };
  assert.equal(fin.resolveAccountingSubrole(genActor), 'accountant_general');
  const forGen = guards.sanitizeOrderPayloadForActor(sampleOrder, genActor);
  assert.equal(forGen.orderProfit, 3000000);
  assert.equal(forGen.totalNet, 12000000);

  // Guard blocks NV006 from payment-only route
  const denyRes = guards.assertAccountingSubroleAllowed(taxActor, ['accountant_general', 'accountant_payment']);
  assert.ok(denyRes instanceof Response);
  assert.equal(denyRes.status, 403);
  const allowRes = guards.assertAccountingSubroleAllowed(payActor, ['accountant_general', 'accountant_payment']);
  assert.equal(allowRes, null);
});

test('v6.8.43 Wave 0 [3/8]: Strict Vietnam MST validator blocks 0000000000 / fake sequences and verifies GDT checksum', async () => {
  const fin = await loadMod('functions/_lib/opsFinanceSchema.js');

  assert.equal(fin.validateVietnamTaxCodeStrict('0000000000').ok, false);
  assert.equal(fin.validateVietnamTaxCodeStrict('0000000000').errorCode, 'FAKE_TAX_CODE_REJECTED');
  assert.equal(fin.validateVietnamTaxCodeStrict('1111111111').ok, false);
  assert.equal(fin.validateVietnamTaxCodeStrict('0123456789').ok, false);
  assert.equal(fin.validateVietnamTaxCodeStrict('12345').ok, false);
  assert.equal(fin.validateVietnamTaxCodeStrict('0101234567-000').ok, false);

  // Compute a valid Vietnam MST dynamically using official GDT weights [31,29,23,19,17,13,7,5,3]
  const prefix9 = '010987655';
  const weights = [31, 29, 23, 19, 17, 13, 7, 5, 3];
  const sum = prefix9.split('').reduce((acc, ch, i) => acc + Number(ch) * weights[i], 0);
  const checkDigit = 10 - (sum % 11);
  assert.ok(checkDigit >= 0 && checkDigit <= 9);
  const validMst = `${prefix9}${checkDigit}`;
  const validRes = fin.validateVietnamTaxCodeStrict(validMst);
  assert.equal(validRes.ok, true);
  assert.equal(validRes.normalized, validMst);

  const validBranch = fin.validateVietnamTaxCodeStrict(`${validMst}-001`);
  assert.equal(validBranch.ok, true);
  assert.equal(validBranch.branch3, '001');

  const wrongChecksum = `${prefix9}${(checkDigit + 1) % 10}`;
  const badRes = fin.validateVietnamTaxCodeStrict(wrongChecksum);
  assert.equal(badRes.ok, false);
  assert.equal(badRes.errorCode, 'INVALID_TAX_CODE_CHECKSUM');
});

test('v6.8.43 Wave 0 [4/8]: VAT 2-tab Excel schema enforces exact 14 + 13 columns with ZERO Đã thu/NET/Profit', async () => {
  const fin = await loadMod('functions/_lib/opsFinanceSchema.js');
  const s = fin.VAT_EXCEL_2TABS_SCHEMA;
  assert.equal(s.tab1.name, 'DANH SÁCH BOOKING');
  assert.equal(s.tab1.columns.length, 14);
  assert.equal(s.tab2.name, 'CHI TIẾT XUẤT HÓA ĐƠN');
  assert.equal(s.tab2.columns.length, 13);
  const tab1Keys = new Set(s.tab1.columns.map((c) => c.key));
  for (const forbidden of ['actualReceived', 'totalNet', 'orderProfit', 'profitVnd', 'commission', 'actualPaid']) {
    assert.equal(tab1Keys.has(forbidden), false, `Tab 1 must NEVER contain ${forbidden}`);
  }
});

test('v6.8.43 Wave 0 [5/8]: Real-date COD classifier separates overdue / today / next_7_days / future', async () => {
  const fin = await loadMod('functions/_lib/opsFinanceSchema.js');
  // Fixed VN date: 2027-03-10 10:00 VN = 2027-03-10T03:00:00Z
  const nowMs = Date.parse('2027-03-10T03:00:00Z');
  assert.equal(fin.classifyCodPriorityBucketVn('2027-03-08', nowMs).bucket, 'overdue');
  assert.equal(fin.classifyCodPriorityBucketVn('2027-03-10', nowMs).bucket, 'today');
  assert.equal(fin.classifyCodPriorityBucketVn('2027-03-15', nowMs).bucket, 'next_7_days');
  assert.equal(fin.classifyCodPriorityBucketVn('2027-04-05', nowMs).bucket, 'future');
  assert.equal(fin.classifyCodPriorityBucketVn('2027-04-05', nowMs).isDueOrOverdue, false);
});

test('v6.8.43 Wave 0 [6/8]: Đủ thu mới chi blocks unpaid disbursement unless approved Advance or Credit Offset covers it', async () => {
  const fin = await loadMod('functions/_lib/opsFinanceSchema.js');
  const blocked = fin.evaluateSufficientReceiptForDisbursement({
    totalReceivable: 10000000,
    actualReceived: 2000000,
    approvedAdvanceVnd: 0,
    requestedPayVnd: 8000000
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.errorCode, 'INSUFFICIENT_CUSTOMER_RECEIPT');
  assert.equal(blocked.shortfallVnd, 6000000);

  const allowedByAdvance = fin.evaluateSufficientReceiptForDisbursement({
    totalReceivable: 10000000,
    actualReceived: 2000000,
    approvedAdvanceVnd: 6000000,
    requestedPayVnd: 8000000
  });
  assert.equal(allowedByAdvance.ok, true);
  assert.equal(allowedByAdvance.fundedBy, 'approved_advance');

  const allowedByOffset = fin.evaluateSufficientReceiptForDisbursement({
    totalReceivable: 5300000,
    actualReceived: 4300000,
    creditOffsetVnd: 1000000,
    requestedPayVnd: 5300000
  });
  assert.equal(allowedByOffset.ok, true);
  assert.equal(allowedByOffset.netBankPayNeeded, 4300000);
});

test('v6.8.43 Wave 0 [7/8]: Supplier Credit CT000001 code, balance math & 2027 Sheet sync spec', async () => {
  const fin = await loadMod('functions/_lib/opsFinanceSchema.js');
  assert.equal(fin.formatSupplierCreditCode(1), 'CT000001');
  assert.equal(fin.formatSupplierCreditCode(1234567), 'CT1234567');
  assert.equal(fin.SUPPLIER_CREDIT_2027_SHEET_ID, '16EhguxB7H6duNHSt9_50t_wZXAKShW4Y7T5LCSupEtI');
  assert.equal(fin.SUPPLIER_CREDIT_2027_SYNC_SPEC.preserveColE, true);
  assert.deepEqual(fin.SUPPLIER_CREDIT_2027_SYNC_SPEC.writeBackCols, {
    used2027: 'J',
    remaining: 'K',
    webSyncStatus: 'L',
    webCreditCode: 'M'
  });

  const bal = fin.computeSupplierCreditBalance({
    openingVnd: 5000000,
    additionsVnd: 1500000,
    allocationsVnd: 1000000,
    refundsVnd: 500000
  });
  assert.equal(bal.remainingVnd, 5000000);
  assert.equal(bal.isOverdrawn, false);
  assert.equal(bal.affectsBankCashflow, false);

  const over = fin.computeSupplierCreditBalance({ openingVnd: 1000000, allocationsVnd: 1200000 });
  assert.equal(over.isOverdrawn, true);
  assert.equal(over.remainingVnd, 0);
});

test('v6.8.43 Wave 0 [8/8]: M15B controls + Pilot personas accountant_tax / accountant_payment + OpsClient SDK methods', async () => {
  const fin = await loadMod('functions/_lib/opsFinanceSchema.js');
  const edge = await loadMod('functions/_lib/edgeAuth.js');
  const clientMod = await loadMod('src/utils/OpsClient.js');

  assert.equal(edge.isAllowedPilotPersona('accountant_tax'), true);
  assert.equal(edge.isAllowedPilotPersona('accountant_payment'), true);

  const dup = fin.detectDuplicatePaymentRequest(
    [{ id: 'req1', orderCode: 'TIMESBK001027', supplierCode: 'SUP001', amountVnd: 4300000, status: 'pending' }],
    { orderCode: 'TIMESBK001027', supplierCode: 'SUP001', amountVnd: 4300000 }
  );
  assert.equal(dup.isDuplicate, true);
  assert.equal(dup.errorCode, 'DUPLICATE_PAYMENT_REQUEST');

  const bankChg = fin.checkBeneficiaryBankChanged(
    { bankAccountNumber: '190011223344', bankName: 'Techcombank', bankAccountHolder: 'KS ABC' },
    { bankAccountNumber: '999988887777', bankName: 'Techcombank', bankAccountHolder: 'KS ABC' }
  );
  assert.equal(bankChg.changed, true);
  assert.equal(bankChg.errorCode, 'BENEFICIARY_BANK_CHANGED_VERIFY_REQUIRED');

  const dupInv = fin.validateInvoiceIssueControls({
    existingInvoices: [{ id: 'inv1', invoiceSymbol: '1C27TTT', invoiceNumber: '0000123', status: 'issued', totalAmount: 5000000 }],
    orderTotalReceivable: 10000000,
    incomingInvoice: { invoiceSymbol: '1C27TTT', invoiceNumber: '0000123', totalAmount: 5000000 }
  });
  assert.equal(dupInv.ok, false);
  assert.equal(dupInv.errorCode, 'DUPLICATE_INVOICE_NUMBER');

  const exceedInv = fin.validateInvoiceIssueControls({
    existingInvoices: [{ id: 'inv1', invoiceSymbol: '1C27TTT', invoiceNumber: '0000123', status: 'issued', totalAmount: 7000000 }],
    orderTotalReceivable: 10000000,
    incomingInvoice: { invoiceSymbol: '1C27TTT', invoiceNumber: '0000124', totalAmount: 5000000 }
  });
  assert.equal(exceedInv.ok, false);
  assert.equal(exceedInv.errorCode, 'INVOICE_AMOUNT_EXCEEDS_ORDER_TOTAL');

  const proto = clientMod.OpsClient.prototype;
  for (const m of [
    'listVatQueues', 'exportVatExcel2Tabs', 'listPaymentHub', 'createPaymentRequest',
    'markPaymentTransferred', 'createAdvanceRequest', 'approveAdvanceRequest', 'settleAdvanceRequest',
    'listSupplierCredits', 'createSupplierCredit', 'proposeSupplierCreditOffset', 'approveSupplierCreditOffset',
    'syncSupplierCreditsSheet2027', 'getPeriodPreCloseChecklist', 'saveOpeningBalances2027', 'getAccounting3RoleSummary'
  ]) {
    assert.equal(typeof proto[m], 'function', `OpsClient missing ${m}`);
  }
});
