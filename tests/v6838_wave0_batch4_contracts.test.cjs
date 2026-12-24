'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readText = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

test('v6.8.38 Wave 0 [1/7]: OPS_COLLECTIONS remains untouched (zero new collections) & Supplier Fund constants/AG-KK unverified profiles', async () => {
  const schema = await importEsm('functions', '_lib', 'opsSchema.js');

  // Reused live-locked collections MUST exist and NO new supplier-fund collection added
  assert.equal(schema.OPS_COLLECTIONS.FUND_LEDGERS, 'ops_fund_ledgers');
  assert.equal(schema.OPS_COLLECTIONS.SUPPLIER_COMMITS, 'ops_supplier_commits');
  assert.equal(schema.OPS_COLLECTIONS.VOUCHER_HOLDS, 'voucher_holds');
  assert.equal(schema.OPS_COLLECTIONS.KPI_TARGETS, 'ops_kpi_targets');
  assert.equal(schema.OPS_COLLECTIONS.VOUCHERS_CASH, 'ops_vouchers_cash');
  assert.equal(schema.OPS_COLLECTIONS.BANK_TRANSACTIONS, 'ops_bank_transactions');
  assert.equal('SUPPLIER_FUNDS' in schema.OPS_COLLECTIONS, false);
  assert.equal('SUPPLIER_VOUCHERS' in schema.OPS_COLLECTIONS, false);

  assert.deepEqual(schema.SUPPLIER_FUND_RECORD_KINDS, {
    ACCOUNT: 'SUPPLIER_FUND_ACCOUNT',
    MOVEMENT: 'SUPPLIER_FUND_MOVEMENT',
    ALLOCATION: 'SUPPLIER_FUND_ALLOCATION',
    COMMIT_CONTRACT: 'COMMIT_POOL_CONTRACT',
    COMMIT_CONTRIBUTION: 'COMMIT_POOL_CONTRIBUTION',
    VOUCHER_ITEM: 'SUPPLIER_VOUCHER_ITEM'
  });

  // AG & KK unverified profiles: MUST block auto-topup and keep blank bank accounts pending accountant verification
  const ag = schema.SUPPLIER_FUND_UNVERIFIED_PROFILES.AG;
  const kk = schema.SUPPLIER_FUND_UNVERIFIED_PROFILES.KK;
  assert.equal(ag.code, 'AG');
  assert.equal(ag.supplierName, 'Thế Giới Vé Rẻ');
  assert.equal(ag.sheetTab, 'ĐỐI SOÁT AG');
  assert.equal(ag.bankAccountVerificationStatus, 'PENDING_ACCOUNTANT_VERIFY');
  assert.equal(ag.bankAccountNumber, '');
  assert.equal(ag.bankName, '');
  assert.equal(ag.autoTopupAllowed, false);

  assert.equal(kk.code, 'KK');
  assert.equal(kk.supplierName, 'KKday Việt Nam');
  assert.equal(kk.sheetTab, 'ĐỐI SOÁT KK');
  assert.equal(kk.bankAccountVerificationStatus, 'PENDING_ACCOUNTANT_VERIFY');
  assert.equal(kk.bankAccountNumber, '');
  assert.equal(kk.bankName, '');
  assert.equal(kk.autoTopupAllowed, false);

  assert.deepEqual(schema.SUPPLIER_FUND_SHARED_SHEET_TABS, {
    VOUCHER_WAREHOUSE: 'KHO VOUCHER NCC',
    FUND_ALLOCATION: 'PHÂN BỔ QUỸ NCC',
    RECONCILE_AG: 'ĐỐI SOÁT AG',
    RECONCILE_KK: 'ĐỐI SOÁT KK'
  });
});

test('v6.8.38 Wave 0 [2/7]: Supplier Voucher leading-zero preservation, unique multi-supplier docId & display formatting', async () => {
  const {
    SUPPLIER_VOUCHER_STATUSES,
    SUPPLIER_VOUCHER_HOLD_TTL_MS,
    SUPPLIER_VOUCHER_HOLD_WARN_MS,
    normalizeSupplierVoucherCode,
    buildSupplierVoucherKey,
    formatSupplierVoucherDisplay
  } = await importEsm('functions', '_lib', 'opsSchema.js');

  assert.deepEqual(SUPPLIER_VOUCHER_STATUSES, {
    AVAILABLE: 'AVAILABLE',
    HELD_24H: 'HELD_24H',
    ISSUED: 'ISSUED',
    USED: 'USED',
    EXPIRED: 'EXPIRED',
    CANCELLED: 'CANCELLED'
  });
  assert.equal(SUPPLIER_VOUCHER_HOLD_TTL_MS, 24 * 60 * 60 * 1000);
  assert.equal(SUPPLIER_VOUCHER_HOLD_WARN_MS, 4 * 60 * 60 * 1000);

  // Leading zeros MUST be preserved 100% (never cast to Number)
  assert.equal(normalizeSupplierVoucherCode('  001234  '), '001234');
  assert.equal(normalizeSupplierVoucherCode('0000'), '0000');
  assert.equal(normalizeSupplierVoucherCode('00089-ABC'), '00089-ABC');
  assert.equal(normalizeSupplierVoucherCode(''), '');
  assert.equal(normalizeSupplierVoucherCode(null), '');

  // Two distinct suppliers with the same voucher code MUST yield distinct keys while preserving leading zeros
  const k1 = buildSupplierVoucherKey('KS001', '001234');
  const k2 = buildSupplierVoucherKey('KS002', '001234');
  assert.equal(k1, 'SVCH__KS001__001234');
  assert.equal(k2, 'SVCH__KS002__001234');
  assert.notEqual(k1, k2);
  assert.equal(buildSupplierVoucherKey('', '001234'), '');
  assert.equal(buildSupplierVoucherKey('KS001', '   '), '');

  // Display formatting: '001234 (Tên NCC)' or raw code if supplierName is missing
  assert.equal(formatSupplierVoucherDisplay(' 001234 ', 'Vinpearl Phú Quốc'), '001234 (Vinpearl Phú Quốc)');
  assert.equal(formatSupplierVoucherDisplay('001234', ''), '001234');
  assert.equal(formatSupplierVoucherDisplay('001234'), '001234');
});

test('v6.8.38 Wave 0 [3/7]: Supplier Voucher hold expiry & anti-auto-release guard for ISSUED/USED/sent vouchers', async () => {
  const {
    isSupplierVoucherHoldExpired,
    canAutoReleaseSupplierVoucher
  } = await importEsm('functions', '_lib', 'opsSchema.js');

  const now = 1_750_000_000_000;
  const past = now - 60_000;
  const future = now + 3_600_000;

  // HELD_24H expired & never issued/sent => both true
  const expiredHold = { status: 'HELD_24H', holdExpiresAtMs: past };
  assert.equal(isSupplierVoucherHoldExpired(expiredHold, now), true);
  assert.equal(canAutoReleaseSupplierVoucher(expiredHold, now), true);

  // HELD_24H exact boundary (now === holdExpiresAtMs) => true
  assert.equal(isSupplierVoucherHoldExpired({ status: 'HELD_24H', holdExpiresAtMs: now }, now), true);

  // HELD_24H still active => false
  assert.equal(isSupplierVoucherHoldExpired({ status: 'HELD_24H', holdExpiresAtMs: future }, now), false);
  assert.equal(canAutoReleaseSupplierVoucher({ status: 'HELD_24H', holdExpiresAtMs: future }, now), false);

  // HELD_24H with invalid/zero expiry => false
  assert.equal(isSupplierVoucherHoldExpired({ status: 'HELD_24H', holdExpiresAtMs: 0 }, now), false);

  // ISSUED, USED, AVAILABLE, CANCELLED, EXPIRED MUST NEVER be considered hold-expired or auto-releasable
  for (const protectedStatus of ['ISSUED', 'USED', 'AVAILABLE', 'CANCELLED', 'EXPIRED']) {
    const v = { status: protectedStatus, holdExpiresAtMs: past };
    assert.equal(isSupplierVoucherHoldExpired(v, now), false, `${protectedStatus} must never expire hold`);
    assert.equal(canAutoReleaseSupplierVoucher(v, now), false, `${protectedStatus} must never auto-release`);
  }

  // Even if status is HELD_24H + expired, if issuedToOrderCode or sentToSupplierAt is present, MUST block auto-release
  assert.equal(
    canAutoReleaseSupplierVoucher({ status: 'HELD_24H', holdExpiresAtMs: past, issuedToOrderCode: 'TIMESBK0127' }, now),
    false
  );
  assert.equal(
    canAutoReleaseSupplierVoucher({ status: 'HELD_24H', holdExpiresAtMs: past, sentToSupplierAt: '2027-01-10T08:00:00Z' }, now),
    false
  );
});

test('v6.8.38 Wave 0 [4/7]: Payment disbursement methods normalization & Shared Commit Pool Plan B + cashflow impact', async () => {
  const {
    PAYMENT_DISBURSEMENT_METHODS,
    normalizeDisbursementMethod,
    COMMIT_POOL_CONTRIBUTION_MODES,
    COMMIT_POOL_SETTLEMENT_OUTCOMES,
    COMMIT_POOL_SHEET_PLAN_B,
    computeCommitPoolCashflowImpact
  } = await importEsm('functions', '_lib', 'opsSchema.js');

  assert.deepEqual(PAYMENT_DISBURSEMENT_METHODS, {
    DIRECT_4_SOURCES: 'DIRECT_4_SOURCES',
    SUPPLIER_FUND: 'SUPPLIER_FUND',
    SUPPLIER_VOUCHER: 'SUPPLIER_VOUCHER'
  });

  assert.equal(normalizeDisbursementMethod('SUPPLIER_FUND'), 'SUPPLIER_FUND');
  assert.equal(normalizeDisbursementMethod('Quỹ NCC'), 'SUPPLIER_FUND');
  assert.equal(normalizeDisbursementMethod('SUPPLIER_VOUCHER'), 'SUPPLIER_VOUCHER');
  assert.equal(normalizeDisbursementMethod('Voucher NCC'), 'SUPPLIER_VOUCHER');
  assert.equal(normalizeDisbursementMethod('DIRECT_4_SOURCES'), 'DIRECT_4_SOURCES');
  assert.equal(normalizeDisbursementMethod('unknown_value'), 'DIRECT_4_SOURCES');
  assert.equal(normalizeDisbursementMethod(''), 'DIRECT_4_SOURCES');

  assert.deepEqual(COMMIT_POOL_CONTRIBUTION_MODES, {
    VIA_COMPANY_BANK: 'VIA_COMPANY_BANK',
    DIRECT_TO_SUPPLIER: 'DIRECT_TO_SUPPLIER'
  });
  assert.deepEqual(COMMIT_POOL_SETTLEMENT_OUTCOMES, {
    ACTIVE: 'ACTIVE',
    PARTIAL_REFUND: 'PARTIAL_REFUND',
    OFFSET_BOOKING: 'OFFSET_BOOKING',
    NON_REFUNDABLE_FORFEITED: 'NON_REFUNDABLE_FORFEITED',
    CLOSED: 'CLOSED'
  });

  // Plan B clean sheet MUST preserve AJ:AM reserve fund columns & map N/Y
  assert.equal(COMMIT_POOL_SHEET_PLAN_B.mode, 'PLAN_B_CLEAN_SHEET');
  assert.equal(COMMIT_POOL_SHEET_PLAN_B.reserveFundColumnsPreserved, 'AJ:AM');
  assert.equal(COMMIT_POOL_SHEET_PLAN_B.receiptColumn, 'N');
  assert.equal(COMMIT_POOL_SHEET_PLAN_B.paymentColumn, 'Y');
  assert.deepEqual(COMMIT_POOL_SHEET_PLAN_B.categories, {
    PARTNER_DEPOSIT_IN: 'Nhận cọc đối tác Commit',
    PARTNER_DEPOSIT_REFUND: 'Hoàn cọc đối tác Commit',
    SUPPLIER_COMMIT_DEPOSIT: 'Cọc - trả trước NCC'
  });

  // DIRECT_TO_SUPPLIER MUST produce ZERO virtual company cashflow and zero bank statement
  assert.deepEqual(computeCommitPoolCashflowImpact('DIRECT_TO_SUPPLIER', 50_000_000), {
    companyCashflowVnd: 0,
    supplierLedgerVnd: 50_000_000,
    createsCompanyBankStatement: false
  });
  // VIA_COMPANY_BANK records real company cashflow + bank statement
  assert.deepEqual(computeCommitPoolCashflowImpact('VIA_COMPANY_BANK', 50_000_000), {
    companyCashflowVnd: 50_000_000,
    supplierLedgerVnd: 50_000_000,
    createsCompanyBankStatement: true
  });
});

test('v6.8.38 Wave 0 [5/7]: Reconcile 5 special scenarios classification & strict separation of OVERPAYMENT_MISDIRECTED_REFUND vs SUPPLIER_REFUND', async () => {
  const {
    RECONCILE_SPECIAL_SCENARIOS,
    classifyReconcileSpecialScenario
  } = await importEsm('functions', '_lib', 'opsSchema.js');

  assert.deepEqual(RECONCILE_SPECIAL_SCENARIOS, {
    BANK_INTEREST: 'BANK_INTEREST',
    SUPPLIER_REFUND: 'SUPPLIER_REFUND',
    OVERPAYMENT_MISDIRECTED_REFUND: 'OVERPAYMENT_MISDIRECTED_REFUND',
    CASH_INTERNAL_TRANSFER: 'CASH_INTERNAL_TRANSFER',
    NON_ORDER_SERVICE_FEE: 'NON_ORDER_SERVICE_FEE'
  });

  const interest = classifyReconcileSpecialScenario('Lãi ngân hàng');
  assert.equal(interest.code, 'BANK_INTEREST');
  assert.equal(interest.accountingBucket, 'FINANCIAL_INCOME');

  const supRefund = classifyReconcileSpecialScenario('Hoàn tiền NCC');
  assert.equal(supRefund.code, 'SUPPLIER_REFUND');
  assert.equal(supRefund.accountingBucket, 'SUPPLIER_REFUND_INFLOW');

  const misdirected = classifyReconcileSpecialScenario('Hoàn chuyển nhầm / thừa');
  assert.equal(misdirected.code, 'OVERPAYMENT_MISDIRECTED_REFUND');
  assert.equal(misdirected.accountingBucket, 'PENDING_SETTLEMENT');
  assert.equal(misdirected.accountingBucketLabel, 'Tiền chờ xử lý');
  assert.notEqual(misdirected.accountingBucket, supRefund.accountingBucket);

  const misdirectedByBucket = classifyReconcileSpecialScenario('Tiền chờ xử lý');
  assert.equal(misdirectedByBucket.code, 'OVERPAYMENT_MISDIRECTED_REFUND');
  assert.equal(misdirectedByBucket.accountingBucket, 'PENDING_SETTLEMENT');

  const internal = classifyReconcileSpecialScenario('Tiền mặt / rút nộp nội bộ');
  assert.equal(internal.code, 'CASH_INTERNAL_TRANSFER');
  assert.equal(internal.accountingBucket, 'INTERNAL_TRANSFER_NEUTRAL');

  const fee = classifyReconcileSpecialScenario('Thu phí dịch vụ ngoài đơn');
  assert.equal(fee.code, 'NON_ORDER_SERVICE_FEE');
  assert.equal(fee.accountingBucket, 'NON_ORDER_SERVICE_INCOME');

  assert.equal(classifyReconcileSpecialScenario('Không thuộc nhóm đặc biệt'), null);
});

test('v6.8.38 Wave 0 [6/7]: Smart Dashboard 3-role resolver, multi-period defaults & formatKpiStatusLabel', async () => {
  const {
    DASHBOARD_SMART_ROLES,
    DASHBOARD_MULTI_PERIOD_DEFAULTS,
    resolveSmartDashboardRole,
    formatKpiStatusLabel
  } = await importEsm('functions', '_lib', 'opsSchema.js');

  assert.deepEqual(DASHBOARD_SMART_ROLES, {
    FOUNDER: 'founder',
    SALES: 'sales',
    ACCOUNTANT: 'accountant'
  });
  assert.deepEqual(DASHBOARD_MULTI_PERIOD_DEFAULTS, {
    granularity: 'month',
    count: 3,
    maxCount: { day: 31, month: 12, year: 5 }
  });

  // Real opsFirestore superAdmin actor has isSuperAdmin=true AND isAccountant=true -> MUST resolve to founder
  assert.equal(resolveSmartDashboardRole({ isSuperAdmin: true, isFounderViewer: true, isAccountant: true, staffRole: 'super_admin' }), 'founder');
  assert.equal(resolveSmartDashboardRole({ isFounderViewer: true, staffRole: 'founder' }), 'founder');
  assert.equal(resolveSmartDashboardRole({ isAccountant: true, isStrictAccountant: true, staffRole: 'accountant' }), 'accountant');
  assert.equal(resolveSmartDashboardRole({ isAccountant: true }), 'accountant');
  assert.equal(resolveSmartDashboardRole({ staffRole: 'sales' }), 'sales');
  assert.equal(resolveSmartDashboardRole({}), 'sales');
  assert.equal(resolveSmartDashboardRole(null), 'sales');

  // KPI status formatter: missing/zero/negative => 'Chưa giao KPI'
  assert.deepEqual(formatKpiStatusLabel(null, 50_000_000), { hasKpi: false, percent: null, label: 'Chưa giao KPI' });
  assert.deepEqual(formatKpiStatusLabel(undefined, 0), { hasKpi: false, percent: null, label: 'Chưa giao KPI' });
  assert.deepEqual(formatKpiStatusLabel(0, 12_000_000), { hasKpi: false, percent: null, label: 'Chưa giao KPI' });
  assert.deepEqual(formatKpiStatusLabel(-100, 50), { hasKpi: false, percent: null, label: 'Chưa giao KPI' });
  assert.deepEqual(formatKpiStatusLabel(200_000_000, 150_000_000), { hasKpi: true, percent: 75, label: '75%' });
  assert.deepEqual(formatKpiStatusLabel(100_000_000, 123_450_000), { hasKpi: true, percent: 123.5, label: '123.5%' });
});

test('v6.8.38 Wave 0 [7/7]: OpsClient exposes all 16 Batch 4 methods & Zero-Emoji / no forbidden legacy domain across owned files', async () => {
  const { OpsClient } = await importEsm('src', 'utils', 'OpsClient.js');

  const calls = [];
  const client = new OpsClient({
    getToken: async () => 'tok-v6838',
    transport: async (url, init) => {
      calls.push({ url, method: init.method, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  });

  await client.listSupplierFunds({ supplierCode: 'AG' });
  await client.topupSupplierFund({ supplierCode: 'AG', amountVnd: 10_000_000 });
  await client.allocateSupplierFund({ supplierCode: 'AG', orderCode: 'TIMESBK0127', amountVnd: 2_000_000 });
  await client.verifySupplierFundBank({ supplierCode: 'AG', bankAccountNumber: '123456789', bankName: 'VCB' });
  await client.listSupplierVouchers({ status: 'AVAILABLE' });
  await client.importSupplierVouchers({ supplierCode: 'KS001', codes: ['001234'] });
  await client.holdSupplierVoucher({ voucherKey: 'SVCH__KS001__001234', orderCode: 'TIMESBK0127' });
  await client.extendSupplierVoucherHold({ voucherKey: 'SVCH__KS001__001234' });
  await client.releaseSupplierVoucherHold({ voucherKey: 'SVCH__KS001__001234' });
  await client.issueSupplierVoucher({ voucherKey: 'SVCH__KS001__001234', orderCode: 'TIMESBK0127' });
  await client.listCommitPoolContracts({ status: 'ACTIVE' });
  await client.saveCommitPoolContract({ supplierCode: 'KS001', targetVnd: 500_000_000 });
  await client.recordCommitPoolContribution({ contractId: 'CP01', mode: 'DIRECT_TO_SUPPLIER', amountVnd: 50_000_000 });
  await client.previewSupplierFundSheetSync({ sheetTab: 'ĐỐI SOÁT AG' });
  await client.getSmartDashboard({ granularity: 'month', count: 3 });
  await client.tagCommitPoolBankTx({ txId: 'GD0001', contractId: 'CP01' });

  const expected = [
    ['/api/ops-suppliers', 'list_supplier_funds'],
    ['/api/ops-suppliers', 'topup_supplier_fund'],
    ['/api/ops-suppliers', 'allocate_supplier_fund'],
    ['/api/ops-suppliers', 'verify_supplier_fund_bank'],
    ['/api/ops-suppliers', 'list_supplier_vouchers'],
    ['/api/ops-suppliers', 'import_supplier_vouchers'],
    ['/api/ops-suppliers', 'hold_supplier_voucher'],
    ['/api/ops-suppliers', 'extend_supplier_voucher_hold'],
    ['/api/ops-suppliers', 'release_supplier_voucher_hold'],
    ['/api/ops-suppliers', 'issue_supplier_voucher'],
    ['/api/ops-suppliers', 'list_commit_pool_contracts'],
    ['/api/ops-suppliers', 'save_commit_pool_contract'],
    ['/api/ops-suppliers', 'record_commit_pool_contribution'],
    ['/api/ops-suppliers', 'preview_supplier_fund_sheet_sync'],
    ['/api/ops-reports', 'smart_dashboard'],
    ['/api/ops-reconcile', 'tag_commit_pool_bank_tx']
  ];

  assert.equal(calls.length, expected.length);
  for (let i = 0; i < expected.length; i += 1) {
    assert.equal(calls[i].method, 'POST', `Call #${i + 1} must be POST`);
    assert.equal(calls[i].url, expected[i][0], `Call #${i + 1} URL mismatch`);
    assert.equal(calls[i].body.action, expected[i][1], `Call #${i + 1} action mismatch`);
  }

  assert.deepEqual(calls[5].body.codes, ['001234']);
  assert.equal(calls[12].body.mode, 'DIRECT_TO_SUPPLIER');
  assert.equal(calls[14].body.granularity, 'month');
  assert.equal(calls[14].body.count, 3);
  assert.equal(calls[15].body.txId, 'GD0001');

  // Zero-Emoji & forbidden legacy domain hygiene across all 3 owned files
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  for (const rel of [
    'functions/_lib/opsSchema.js',
    'src/utils/OpsClient.js',
    'tests/v6838_wave0_batch4_contracts.test.cjs'
  ]) {
    const txt = readText(rel);
    assert.equal(emojiRe.test(txt), false, `Zero-Emoji violated in ${rel}`);
    assert.equal(/github\.io|www\.timestravel\.vn/i.test(txt), false, `Forbidden legacy domain found in ${rel}`);
  }
});
