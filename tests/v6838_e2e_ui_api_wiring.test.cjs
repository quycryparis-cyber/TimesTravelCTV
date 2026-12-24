'use strict';
/**
 * v6.8.38 E2E UI <-> Backend Contract Wiring Verification (All 14 Verifier Findings)
 * Directly tests real UI components against real backend contract shapes and pure evaluators
 * to ensure zero field-name drift on live production.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const ROOT = path.resolve(__dirname, '..');
const importEsm = (...segs) => import(pathToFileURL(path.join(ROOT, ...segs)).href);

function createDomEnv() {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  globalThis.window = win;
  globalThis.document = win.document;
  globalThis.HTMLElement = win.HTMLElement;
  globalThis.Event = win.Event;
  return {
    win,
    doc: win.document,
    cleanup: () => {
      win.close();
      delete globalThis.window;
      delete globalThis.document;
      delete globalThis.HTMLElement;
      delete globalThis.Event;
    }
  };
}

async function waitFor(predicate, timeoutMs = 1500) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = predicate();
    if (val) return val;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('Timed out waiting for condition');
}

test('v6.8.38 E2E [1/4]: OpsSuppliersView <-> ops-suppliers.js real response & request fields (#1-#8, #10)', async () => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const supApi = await importEsm('functions', 'api', 'ops-suppliers.js');
  const { doc, cleanup } = createDomEnv();

  try {
    const calls = [];
    // Simulate exact response shapes returned by handleListSupplierFunds / handleListCommitPoolContracts / handleListSupplierVouchers / buildSupplierFundSheetSyncPreview
    const previewRes = await supApi.buildSupplierFundSheetSyncPreview({
      dataEnv: 'pilot',
      vouchers: [{ voucherKey: 'SVCH__KS001__00123', voucherCode: '00123', supplierCode: 'KS001', supplierName: 'Bliss', status: 'AVAILABLE' }],
      allocations: [{ allocationId: 'AL1', fundAccountId: 'SFD__pilot__KS001', supplierCode: 'KS001', orderCode: 'TIMESBK0127', amountVnd: 1000000 }],
      accounts: [{ fundAccountId: 'SFD__pilot__KS001', supplierCode: 'KS001', balanceVnd: 5000000 }]
    });

    const client = {
      async listSuppliers() { return { ok: true, suppliers: [] }; },
      async listSupplierFunds() {
        return {
          ok: true,
          accounts: [
            {
              fundAccountId: 'SFD__pilot__KS001',
              supplierCode: 'KS001',
              supplierName: 'Bliss Resort',
              fundType: 'PREPAY',
              balanceVnd: 15000000,
              bankAccountVerificationStatus: 'VERIFIED'
            }
          ],
          unverifiedProfiles: supApi.buildSupplierFundUnverifiedProfiles([])
        };
      },
      async listCommitPoolContracts() {
        return {
          ok: true,
          contracts: [
            {
              contractId: 'CPC__KS001__0001',
              supplierCode: 'KS001',
              supplierName: 'Bliss Resort',
              contractName: 'HĐ Commit 2027',
              totalCommitVnd: 500000000,
              companyCashflowTotalVnd: 200000000,
              directToSupplierTotalVnd: 100000000,
              settlementOutcome: 'ACTIVE'
            }
          ]
        };
      },
      async listSupplierVouchers() {
        return {
          ok: true,
          salesMaskedView: false,
          vouchers: [
            {
              voucherKey: 'SVCH__KS001__00123',
              rawCode: '00123',
              voucherCode: '00123',
              displayLabel: '00123 (Bliss Resort)',
              supplierCode: 'KS001',
              supplierName: 'Bliss Resort',
              status: 'AVAILABLE',
              purchasePriceVnd: 2500000,
              netCostVnd: 2500000
            },
            {
              voucherKey: 'SVCH__KS001__00124',
              rawCode: '00124',
              voucherCode: '00124',
              displayLabel: '00124 (Bliss Resort)',
              supplierCode: 'KS001',
              supplierName: 'Bliss Resort',
              status: 'HELD_24H',
              heldByOrderCode: 'TIMESBK0888',
              purchasePriceVnd: 2800000,
              netCostVnd: 2800000
            }
          ]
        };
      },
      async previewSupplierFundSheetSync() { return previewRes; },
      async topupSupplierFund(p) { calls.push({ fn: 'topup', p }); return { ok: true }; },
      async allocateSupplierFund(p) { calls.push({ fn: 'allocate', p }); return { ok: true }; },
      async verifySupplierFundBank(p) { calls.push({ fn: 'verify', p }); return { ok: true }; },
      async saveCommitPoolContract(p) { calls.push({ fn: 'saveCommit', p }); return { ok: true }; },
      async recordCommitPoolContribution(p) { calls.push({ fn: 'recordContrib', p }); return { ok: true }; },
      async importSupplierVouchers(p) { calls.push({ fn: 'importVoucher', p }); return { ok: true }; },
      async holdSupplierVoucher(p) { calls.push({ fn: 'holdVoucher', p }); return { ok: true }; }
    };

    const host = doc.createElement('div');
    doc.body.appendChild(host);
    renderOpsSuppliersView(host, {
      client,
      actor: { email: 'dieuhanh.timestravel@gmail.com', role: 'accountant', isAccountant: true },
      onToast: () => {}
    }, { subview: 'fund_voucher' });

    // #1: Fund table reads res.accounts & renders fundAccountId
    const fundRow = await waitFor(() => host.querySelector('[data-sfv-fund-row="SFD__pilot__KS001"]'));
    assert.ok(fundRow.textContent.includes('Bliss Resort'));
    assert.ok(fundRow.textContent.includes('15.000.000'));

    // #4: Commit table reads totalCommitVnd, companyCashflowTotalVnd, directToSupplierTotalVnd
    const commitRow = host.querySelector('[data-commit-contract-row="CPC__KS001__0001"]');
    assert.ok(commitRow.textContent.includes('500.000.000'));
    assert.ok(commitRow.textContent.includes('200.000.000'));
    assert.ok(commitRow.textContent.includes('100.000.000'));

    // #8: Preview sheet sync reads sharedTabs with real rowCount
    host.querySelector('[data-sfv-action="preview-sheet-sync"]').click();
    const pvEl = await waitFor(() => host.querySelector('[data-sfv-sheet-sync-preview="true"]'));
    assert.ok(pvEl.textContent.includes('KHO VOUCHER NCC: 1 dòng'));
    assert.ok(pvEl.textContent.includes('PHÂN BỔ QUỸ NCC: 1 dòng'));

    // #2: Save Commit contract sends contractName + totalCommitVnd
    host.querySelector('[data-sfv-action="save-commit-contract"]').click();
    const scModal = await waitFor(() => doc.querySelector('[data-sfv-modal="commit-contract"]'));
    scModal.querySelector('[data-sfv-field="contractId"]').value = 'CP2027';
    scModal.querySelector('[data-sfv-field="contractName"]').value = 'HĐ Commit Bliss 2027';
    scModal.querySelector('[data-sfv-field="supplierCode"]').value = 'KS001';
    scModal.querySelector('[data-sfv-field="targetVnd"]').value = '300000000';
    scModal.querySelector('[data-sfv-submit="commit-contract"]').click();
    await waitFor(() => calls.some((c) => c.fn === 'saveCommit'));
    const scPayload = calls.find((c) => c.fn === 'saveCommit').p;
    assert.equal(scPayload.contractName, 'HĐ Commit Bliss 2027');
    assert.equal(scPayload.totalCommitVnd, 300000000);

    // #3: Record Commit contribution sends contributionMode & settlementType
    host.querySelector('[data-sfv-action="record-commit-contribution"]').click();
    const rcModal = await waitFor(() => doc.querySelector('[data-sfv-modal="commit-contribution"]'));
    rcModal.querySelector('[data-commit-field="contractId"]').value = 'CPC__KS001__0001';
    rcModal.querySelector('[data-commit-field="partnerName"]').value = 'Đối tác B';
    rcModal.querySelector('[data-commit-field="mode"]').value = 'DIRECT_TO_SUPPLIER';
    rcModal.querySelector('[data-commit-field="txKind"]').value = 'PARTIAL_REFUND';
    rcModal.querySelector('[data-commit-field="amountVnd"]').value = '25000000';
    rcModal.querySelector('[data-sfv-submit="commit-contribution"]').click();
    await waitFor(() => calls.some((c) => c.fn === 'recordContrib'));
    const rcPayload = calls.find((c) => c.fn === 'recordContrib').p;
    assert.equal(rcPayload.contributionMode, 'DIRECT_TO_SUPPLIER');
    assert.equal(rcPayload.settlementType, 'PARTIAL_REFUND');

    // Switch to Voucher tab: #5 (hold sends orderCode + issue prefill reads heldByOrderCode), #6 (reads purchasePriceVnd)
    host.querySelector('[data-fund-voucher-tab="voucher"]').click();
    const vRow = await waitFor(() => host.querySelector('[data-voucher-row="SVCH__KS001__00123"]'));
    assert.ok(vRow.textContent.includes('2.500.000'), 'Must display purchasePriceVnd');
    const holdOrderInp = host.querySelector('[data-sfv-voucher-hold-order="true"]');
    holdOrderInp.value = 'TIMESBK0999';
    holdOrderInp.dispatchEvent(new window.Event('input'));
    vRow.querySelector('[data-voucher-action="hold"]').click();
    await waitFor(() => calls.some((c) => c.fn === 'holdVoucher'));
    assert.equal(calls.find((c) => c.fn === 'holdVoucher').p.orderCode, 'TIMESBK0999');

    // Issue modal prefills heldByOrderCode
    const vRowHeld = host.querySelector('[data-voucher-row="SVCH__KS001__00124"]');
    vRowHeld.querySelector('[data-voucher-action="issue"]').click();
    const issModal = await waitFor(() => doc.querySelector('[data-sfv-modal="issue-voucher"]'));
    assert.equal(issModal.querySelector('[data-sfv-field="orderCode"]').value, 'TIMESBK0888');
  } finally {
    cleanup();
  }
});

test('v6.8.38 E2E [2/4]: OpsReconcileView <-> ops-reconcile.js Plan B category30 & specialScenario object (#11, #12)', async () => {
  const recApi = await importEsm('functions', 'api', 'ops-reconcile.js');
  const recUi = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');

  // #11: evaluateCommitPoolBankTxPlanB handles category30='HOAN_COC_DOI_TAC_COMMIT' on OUT direction
  const evalOut = recApi.evaluateCommitPoolBankTxPlanB({
    direction: 'OUT',
    category30: 'HOAN_COC_DOI_TAC_COMMIT',
    commitContractId: 'CPC01',
    partnerName: 'Đối tác A'
  });
  assert.equal(evalOut.ok, true);
  assert.equal(evalOut.commitCategoryKey, 'PARTNER_DEPOSIT_REFUND');
  assert.equal(evalOut.commitSyncStatus, 'LINKED_READY_SYNC');
  assert.equal(evalOut.reserveFundColumnsPreserved, 'AJ:AM');

  // #12: classifyReconcileSpecialScenarioUi handles backend object { code, ... } cleanly
  const backendScenario = recApi.classifyBankTxSpecialScenario({
    category30: 'HOAN_TIEN_CHUYEN_NHAM',
    description: 'Hoàn chuyển nhầm'
  });
  assert.equal(typeof backendScenario, 'object');
  const uiParsed = recUi.classifyReconcileSpecialScenarioUi(backendScenario);
  assert.equal(uiParsed.code, 'OVERPAYMENT_MISDIRECTED_REFUND');
  assert.equal(uiParsed.accountingBucket, 'PENDING_SETTLEMENT');
});

test('v6.8.38 E2E [3/4]: OpsDashboardView <-> ops-reports.js real buildSmartDashboardPayload (#14)', async () => {
  const repApi = await importEsm('functions', 'api', 'ops-reports.js');
  const { renderOpsDashboardView, SMART_FUND_ACCOUNT_GROUPS } = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');
  const { doc, cleanup } = createDomEnv();

  try {
    // #14a: Fund account group filter values match backend canonical groups
    const values = SMART_FUND_ACCOUNT_GROUPS.map((g) => g.value);
    assert.ok(values.includes('COMPANY_BANK'));
    assert.ok(values.includes('PL_ACCOUNT'));
    assert.ok(values.includes('NTS_ACCOUNT'));
    assert.ok(values.includes('OTHER_SOURCE'));
    assert.ok(values.includes('SUPPLIER_FUND_OFFSET'));

    // #14b: Real buildSmartDashboardPayload output hydrates OpsDashboardView accurately
    const nowMs = Date.parse('2026-12-24T10:00:00+07:00');
    const realSmart = repApi.buildSmartDashboardPayload({
      actor: { email: 'book.timestravel@gmail.com', role: 'founder', isSuperAdmin: true, isFounder: true },
      orders: [
        {
          orderCode: 'TIMESBK0100',
          status: 'confirmed',
          branchCode: 'VPĐN',
          createdAt: '2026-12-10T09:00:00+07:00',
          totalReceivable: 10000000,
          totalPayable: 8000000,
          actualReceived: 6000000,
          actualPaid: 5000000
        }
      ],
      vouchers: [
        { voucherNo: 'PTC-001', voucherType: 'PTC', status: 'pending', amount: 2000000 }
      ],
      fundLedgers: [
        { recordKind: 'SUPPLIER_FUND_ACCOUNT', supplierCode: 'KS001', balanceVnd: 12000000 }
      ],
      supplierCommits: [
        { recordKind: 'SUPPLIER_VOUCHER_ITEM', voucherKey: 'SVCH__KS001__001', status: 'AVAILABLE' }
      ],
      nowMs
    });

    assert.equal(realSmart.ym, '2026-12');
    assert.equal(realSmart.reconcileSummary.unreconciledCount, 1);
    assert.equal(realSmart.supplierFundSummary.totalBalanceVnd, 12000000);
    assert.equal(realSmart.supplierFundSummary.availableVoucherCount, 1);

    const host = doc.createElement('div');
    doc.body.appendChild(host);
    renderOpsDashboardView(host, {
      actor: { email: 'book.timestravel@gmail.com', role: 'founder', isSuperAdmin: true, isFounder: true },
      client: {
        async getSmartDashboard() { return realSmart; },
        async getWorkspaceDashboard() { return { ok: true, ym: '2026-12' }; }
      },
      onNavigate: () => {},
      onToast: () => {}
    });

    await waitFor(() => host.textContent.includes('12.000.000'));
    assert.ok(host.textContent.includes('12.000.000'), 'Must display real supplierFundSummary.totalBalanceVnd');
    assert.ok(host.textContent.includes('1 mã Voucher sẵn sàng'), 'Must display availableVoucherCount');
    assert.ok(host.textContent.includes('4.000.000'), 'Must display remainingReceivable from businessDebt');
  } finally {
    cleanup();
  }
});

test('v6.8.38 E2E [4/4]: OpsFinanceDrawer reads real res.accounts & ops-suppliers filters AVAILABLE_OR_HELD (#9, #10)', async () => {
  const { openOpsFinanceDrawer } = await importEsm('src', 'views', 'ops', 'OpsFinanceDrawer.js');
  const { doc, cleanup } = createDomEnv();

  try {
    let calledVoucherFilter = null;
    const client = {
      async listVouchers() { return { ok: true, vouchers: [] }; },
      async listSupplierFunds() {
        return {
          ok: true,
          accounts: [
            { fundAccountId: 'SFD__pilot__AG', supplierCode: 'AG', supplierName: 'Thế Giới Vé Rẻ', balanceVnd: 9000000 }
          ]
        };
      },
      async listSupplierVouchers(params) {
        calledVoucherFilter = params?.status || '';
        return {
          ok: true,
          vouchers: [
            { voucherKey: 'SVCH__KS001__009', voucherCode: '009', supplierName: 'Bliss', status: 'AVAILABLE' }
          ]
        };
      }
    };

    openOpsFinanceDrawer(
      { orderCode: 'TIMESBK0100', totalReceivable: 5000000, totalPayable: 4000000, actualReceived: 5000000, actualPaid: 0, supplierCode: 'AG', dataEnv: 'pilot' },
      {
        doc,
        client,
        bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
        actor: { email: 'dieuhanh.timestravel@gmail.com', role: 'accountant', isAccountant: true, isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
        onToast: () => {}
      },
      doc.body
    );

    const pcBtn = await waitFor(() => doc.querySelector('[data-action="create-pc"]'));
    pcBtn.click();

    const form = await waitFor(() => doc.querySelector('form[data-voucher-form="PC"]'));
    const disbSel = form.querySelector('[data-disbursement-method]');
    disbSel.value = 'SUPPLIER_FUND';
    disbSel.dispatchEvent(new window.Event('change', { bubbles: true }));
    const fundOpt = await waitFor(() => form.querySelector('option[value="SFD__pilot__AG"]'));
    assert.ok(fundOpt.textContent.includes('9.000.000'));

    disbSel.value = 'SUPPLIER_VOUCHER';
    disbSel.dispatchEvent(new window.Event('change', { bubbles: true }));
    const vchOpt = await waitFor(() => form.querySelector('option[value="SVCH__KS001__009"]'));
    assert.ok(vchOpt.textContent.includes('009'));
    assert.equal(calledVoucherFilter, 'AVAILABLE_OR_HELD');
  } finally {
    cleanup();
  }
});
