'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i;
const FORBIDDEN_MAIN_TECH_TOKENS = [
  'PREPAY',
  'COMMIT_POOL',
  'autoTopupAllowed',
  'SELF_DEPOSIT',
  'JOINT_DEPOSIT',
  'DIRECT_TO_SUPPLIER',
  'VIA_TIMES_BANK',
  'VIA_COMPANY_BANK'
];

async function waitFor(fn, { timeout = 2500, step = 15, label = 'condition' } = {}) {
  const start = Date.now();
  for (;;) {
    let val;
    try { val = fn(); } catch (_) { val = false; }
    if (val) return val;
    if (Date.now() - start > timeout) throw new Error(`waitFor timeout: ${label}`);
    await tick(step);
  }
}

function withDom(fn, width = 1280) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 860 });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys) {
      if (win[k]) Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
    try {
      await fn(win, win.document);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

function makeRichClient(calls = [], overrides = {}) {
  return {
    async listSuppliers() {
      return { ok: true, suppliers: [{ supplierCode: 'KS0001', name: 'Resort A', serviceType: 'hotel' }] };
    },
    async listSupplierFunds() {
      calls.push({ fn: 'listSupplierFunds' });
      return {
        ok: true,
        funds: [
          {
            fundId: 'FUND_AG',
            supplierCode: 'AG',
            supplierName: 'Thế Giới Vé Rẻ',
            fundType: 'PREPAY',
            openingBalanceVnd: 20_000_000,
            topupVnd: 100_000_000,
            allocatedVnd: 35_000_000,
            refundAllocationVnd: 5_000_000,
            supplierRefundVnd: 10_000_000,
            balanceVnd: 80_000_000,
            bankAccountVerificationStatus: 'VERIFIED',
            bankAccountNumber: '0011223344',
            bankName: 'Vietcombank'
          },
          {
            fundId: 'FUND_KK',
            supplierCode: 'KK',
            supplierName: 'KKday Việt Nam',
            fundType: 'PREPAY',
            openingBalanceVnd: 10_000_000,
            topupVnd: 20_000_000,
            allocatedVnd: 8_000_000,
            refundAllocationVnd: 2_000_000,
            supplierRefundVnd: 4_000_000,
            balanceVnd: 20_000_000,
            bankAccountVerificationStatus: 'VERIFIED',
            bankAccountNumber: '0099887766',
            bankName: 'Techcombank'
          },
          {
            fundId: 'FUND_COMMIT_POOL_IGNORE',
            supplierCode: 'KS0099',
            supplierName: 'Cọc nội bộ không được cộng vào trả trước',
            fundType: 'COMMIT_POOL',
            balanceVnd: 300_000_000
          }
        ],
        unverifiedProfiles: [
          { code: 'AG', supplierName: 'Thế Giới Vé Rẻ', sheetTab: 'ĐỐI SOÁT AG', bankAccountVerificationStatus: 'VERIFIED', bankAccountNumber: '0011223344', bankName: 'Vietcombank' },
          { code: 'KK', supplierName: 'KKday Việt Nam', sheetTab: 'ĐỐI SOÁT KK', bankAccountVerificationStatus: 'VERIFIED', bankAccountNumber: '0099887766', bankName: 'Techcombank' }
        ]
      };
    },
    async listCommitPoolContracts() {
      calls.push({ fn: 'listCommitPoolContracts' });
      return {
        ok: true,
        contracts: [
          {
            contractId: 'HD2027-RESORT-A',
            contractName: 'HĐ 2027',
            supplierCode: 'KS0001',
            supplierName: 'Resort A',
            totalCommitVnd: 300_000_000,
            companyCashflowTotalVnd: 216_000_000,
            directToSupplierTotalVnd: 84_000_000,
            status: 'ACTIVE',
            parties: [
              { partnerName: 'Times Travel', isSelf: true, requiredVnd: 216_000_000, contributedVnd: 216_000_000, refundedVnd: 0, holdingVnd: 216_000_000 },
              { partnerName: 'Đối tác A', isSelf: false, requiredVnd: 84_000_000, contributedVnd: 84_000_000, refundedVnd: 0, holdingVnd: 84_000_000 }
            ],
            contributions: [
              { partnerName: 'Times Travel', txKind: 'CONTRIBUTE', mode: 'VIA_COMPANY_BANK', txDate: '2027-01-04', amountVnd: 216_000_000, evidenceRef: 'UNC-01' },
              { partnerName: 'Đối tác A', txKind: 'CONTRIBUTE', mode: 'DIRECT_TO_SUPPLIER', txDate: '2027-01-04', amountVnd: 84_000_000, evidenceRef: 'UNC-02' }
            ]
          }
        ]
      };
    },
    async getTingeeTopupLedger(payload) {
      calls.push({ fn: 'getTingeeTopupLedger', payload });
      return {
        ok: true,
        hasData: true,
        summary: {
          reconciledPaidVnd: 12_500_000,
          totalGrantedCount: 500,
          usedCount: 180,
          activeRemainingCount: 320
        },
        qrTransactions: [
          { id: 'QR01', orderCode: 'TIMESBK0127', referenceCode: 'TG-9901', payerName: 'Nguyễn Văn A', txDate: '2027-01-12', amountVnd: 5_000_000, status: 'RECONCILED', statusLabel: 'Đã đối soát' }
        ],
        topupItems: [
          { id: 'TU01', batchCode: 'TOPUP-2027-01', txDate: '2027-01-05', amountVnd: 12_500_000, grantedCount: 500, usedCount: 180, remainingCount: 320, statusLabel: 'Đã đối soát' }
        ]
      };
    },
    async reconcileTingeeTopupSheet(payload) {
      calls.push({ fn: 'reconcileTingeeTopupSheet', payload });
      return {
        ok: true,
        matchedCount: 1,
        message: 'Đã đối soát sổ Top-up Tingee thành công (1 đợt khớp).'
      };
    },
    async getAgKkFundLedger(payload) {
      calls.push({ fn: 'getAgKkFundLedger', payload });
      const code = payload?.supplierCode === 'KK' ? 'KK' : 'AG';
      if (code === 'KK') {
        return {
          ok: true,
          hasData: false,
          emptyStateLabel: 'Chưa có dữ liệu',
          supplier: { code: 'KK', shortLabel: 'KK · KKday', name: 'KKday', tabName: 'ĐỐI SOÁT KK', gid: 2026122304 },
          summary: {
            openingBalanceVnd: null,
            topupVnd: null,
            allocatedVnd: null,
            refundAllocationVnd: null,
            supplierRefundVnd: null,
            netAdjustmentVnd: null,
            closingBalanceVnd: null,
            supplierReportedBalanceVnd: null,
            balanceDiffVnd: null
          },
          bankVerification: { isBankUnverified: false, liveWriteLocked: false },
          canMutate: true,
          canMutateRole: true,
          transactions: [],
          reconcileItems: [],
          reconcileCounts: { total: 0, matched: 0, pending: 0 }
        };
      }
      return {
        ok: true,
        hasData: true,
        supplier: { code: 'AG', shortLabel: 'AG · Thế Giới Vé Rẻ', name: 'Thế Giới Vé Rẻ', tabName: 'ĐỐI SOÁT AG', gid: 2026122303 },
        summary: {
          openingBalanceVnd: 20_000_000,
          topupVnd: 100_000_000,
          allocatedVnd: 35_000_000,
          refundAllocationVnd: 5_000_000,
          supplierRefundVnd: 10_000_000,
          netAdjustmentVnd: 0,
          closingBalanceVnd: 80_000_000,
          supplierReportedBalanceVnd: 79_000_000,
          balanceDiffVnd: 1_000_000
        },
        bankVerification: { isBankUnverified: false, liveWriteLocked: false },
        canMutate: true,
        canMutateRole: true,
        transactions: [
          { id: 't1', txType: 'ALLOCATE', txLabel: 'Phân bổ quỹ', txDate: '2027-01-08', amountVnd: 35_000_000, signedAmountVnd: -35_000_000, note: '2 đơn đã duyệt' }
        ],
        reconcileItems: [],
        reconcileCounts: { total: 0, matched: 0, pending: 0 }
      };
    },
    async listSupplierVouchers() {
      calls.push({ fn: 'listSupplierVouchers' });
      return {
        ok: true,
        vouchers: [
          { voucherKey: 'V_A11', voucherCode: 'A11', supplierCode: 'KS001', supplierName: 'Anya Quy Nhơn', batchCode: 'ANYA-01', roomType: 'Deluxe', nights: 1, expiresAt: '2027-12-31', buyPriceVnd: 5_000_000, status: 'AVAILABLE' },
          { voucherKey: 'V_A12', voucherCode: 'A12', supplierCode: 'KS001', supplierName: 'Anya Quy Nhơn', batchCode: 'ANYA-01', roomType: 'Deluxe', nights: 1, expiresAt: '2027-12-31', buyPriceVnd: 5_000_000, status: 'HELD_24H', heldByEmail: 'sales1@timestravel.vn', holdExpiresAtMs: Date.now() + 3600000 * 12 },
          { voucherKey: 'V_A05', voucherCode: 'A05', supplierCode: 'KS001', supplierName: 'Anya Quy Nhơn', batchCode: 'ANYA-01', roomType: 'Deluxe', nights: 1, expiresAt: '2027-12-31', buyPriceVnd: 5_000_000, status: 'USED', issuedToOrderCode: 'TIMESBK0227' },
          { voucherKey: 'V_A06', voucherCode: 'A06', supplierCode: 'KS001', supplierName: 'Anya Quy Nhơn', batchCode: 'ANYA-01', roomType: 'Deluxe', nights: 1, expiresAt: '2027-12-31', buyPriceVnd: 5_000_000, status: 'PENDING_DELIVERY' }
        ]
      };
    },
    async listSupplierCredits() {
      calls.push({ fn: 'listSupplierCredits' });
      return {
        ok: true,
        credits: [
          {
            creditId: 'SCRED_1',
            creditCode: 'CT000001',
            supplierCode: 'KS0001',
            supplierName: 'Resort A',
            creditType: 'overpayment_cancel',
            openingVnd: 12_000_000,
            additionsVnd: 0,
            allocationsVnd: 1_000_000,
            refundsVnd: 0,
            remainingVnd: 11_000_000,
            availableRemainingVnd: 10_500_000,
            sourceOrderCode: 'TIMESBK0127',
            evidenceRef: 'CT-TEST-01',
            expiresAt: '2027-12-31',
            createdAt: '2027-01-02T00:00:00Z',
            note: 'Tiền thừa NCC xác nhận',
            version: 1
          },
          {
            creditId: 'SCRED_2',
            creditCode: 'CT000002',
            supplierCode: 'KS0002',
            supplierName: 'Resort B',
            creditType: 'deposit_retention',
            openingVnd: 8_000_000,
            additionsVnd: 5_000_000,
            allocationsVnd: 8_000_000,
            refundsVnd: 0,
            remainingVnd: 5_000_000,
            availableRemainingVnd: 5_000_000,
            isExpiringSoon: true,
            expiresAt: '2027-01-20',
            version: 1
          }
        ],
        proposals: [
          {
            proposalId: 'CTOFF000001',
            creditCode: 'CT000001',
            supplierCode: 'KS0001',
            targetOrderCode: 'TIMESBK0227',
            payableAmountVnd: 5_300_000,
            amountVnd: 1_000_000,
            remainingBankPayVnd: 4_300_000,
            voucherNo: 'PT-TEST-02',
            approvedAt: '2027-01-10T00:00:00Z',
            approvedBy: 'NV005',
            status: 'approved'
          },
          {
            proposalId: 'CTOFF000002',
            creditCode: 'CT000001',
            supplierCode: 'KS0001',
            targetOrderCode: 'TIMESBK0327',
            amountVnd: 500_000,
            status: 'pending_approval'
          }
        ],
        bySupplier: [
          { supplierCode: 'KS0001', supplierName: 'Resort A', remainingVnd: 11_000_000, creditsCount: 1 },
          { supplierCode: 'KS0002', supplierName: 'Resort B', remainingVnd: 5_000_000, creditsCount: 1 }
        ],
        companyWideSummary: {
          totalCreditsCount: 2,
          totalOpeningVnd: 20_000_000,
          totalAdditionsVnd: 5_000_000,
          totalAllocatedVnd: 9_000_000,
          totalRemainingVnd: 16_000_000,
          pendingProposalsCount: 1,
          expiringSoonCount: 1
        }
      };
    },
    async previewSupplierCreditsOpeningSheet() {
      calls.push({ fn: 'previewSupplierCreditsOpeningSheet' });
      const err = new Error('Chưa cấp quyền đọc Google Sheet 16EhguxB7H6duNHSt9_50t_wZXAKShW4Y7T5LCSupEtI cho Service Account sa-ops@timestravelctv.iam.gserviceaccount.com (Fail-Closed).');
      err.status = 403;
      err.code = 'SHEET_PERMISSION_REQUIRED';
      err.data = {
        error: 'SHEET_PERMISSION_REQUIRED',
        sheetId: '16EhguxB7H6duNHSt9_50t_wZXAKShW4Y7T5LCSupEtI',
        serviceAccountEmail: 'sa-ops@timestravelctv.iam.gserviceaccount.com',
        message: err.message
      };
      throw err;
    },
    ...overrides
  };
}

test('T30-M07 [1/7] M07-04 Quỹ tiền NCC overview: strict 6-button menu, 2-box split (Prepay vs Commit), 3 objects (AG/KK/Tingee), 0 tech jargon & collapsed sync panel', withDom(async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const calls = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { email: 'dieuhanh.timestravel@gmail.com', staffId: 'NV005', staffRole: 'accountant_general', isAccountant: true, isStrictAccountant: true },
    client: makeRichClient(calls),
    onToast() {}
  }, { mode: 'fund_voucher', fundTab: 'money_fund' });

  const subview = await waitFor(() => host.querySelector('[data-supplier-subview="fund_voucher"] [data-m07-fund-summary="true"]'), { label: 'M07-04 overview' });

  // Strictly 6 navigation buttons (NO 7th button)
  const navBtns = Array.from(host.querySelectorAll('.tt-sup-mode-btn')).map((b) => b.textContent.replace(/\d+$/, '').trim());
  assert.deepEqual(navBtns, [
    'Danh mục NCC',
    'Commit / Top ACC',
    'Quỹ & Voucher',
    'Cấn trừ NCC',
    'Theo dõi số đêm',
    'Chưa làm giá'
  ]);

  // 2-box summary separates Quỹ trả trước (100tr = AG 80tr + KK 20tr, excluding Commit Pool 300tr!) from Cọc HĐ (300tr)
  assert.equal(subview.querySelector('[data-m07-kpi="prepay_remaining"]').textContent, '100.000.000đ');
  assert.equal(subview.querySelector('[data-m07-kpi="commit_deposit_holding"]').textContent, '300.000.000đ');

  // 3 Core objects: AG, KK, Tingee
  const agCard = host.querySelector('[data-m07-fund-card="AG"]');
  const kkCard = host.querySelector('[data-m07-fund-card="KK"]');
  const tgCard = host.querySelector('[data-m07-fund-card="TINGEE"]');
  assert.ok(agCard && agCard.textContent.includes('Thế Giới Vé Rẻ') && agCard.textContent.includes('80.000.000đ'));
  assert.ok(kkCard && kkCard.textContent.includes('KKday Việt Nam') && kkCard.textContent.includes('20.000.000đ'));
  assert.ok(tgCard && tgCard.textContent.includes('Tingee · Thanh toán QR & Top-up') && tgCard.textContent.includes('12.500.000đ'));

  // Zero technical jargon on main screen!
  const panelText = host.querySelector('[data-sfv-panel="money_fund"]').textContent;
  for (const tok of FORBIDDEN_MAIN_TECH_TOKENS) {
    assert.equal(panelText.includes(tok), false, `Main Quỹ tiền screen must NOT display technical token "${tok}"`);
  }

  // Sync panel at bottom is collapsed by default
  const syncPanel = host.querySelector('[data-m07-sync-panel="money_fund"]');
  assert.ok(syncPanel);
  assert.equal(syncPanel.open, false);

  // Empty data renders "—" (NEVER fakes 0đ!)
  handle.destroy();

  const emptyHost = doc.createElement('div');
  doc.body.appendChild(emptyHost);
  const emptyHandle = await renderOpsSuppliersView(emptyHost, {
    doc,
    actor: { email: 'book.timestravel@gmail.com', staffRole: 'super_admin', isSuperAdmin: true },
    client: makeRichClient([], {
      async listSupplierFunds() { return { ok: true, funds: [], unverifiedProfiles: [] }; },
      async listCommitPoolContracts() { return { ok: true, contracts: [] }; },
      async getTingeeTopupLedger() { return { ok: true, hasData: false, summary: {} }; }
    }),
    onToast() {}
  }, { mode: 'fund_voucher', fundTab: 'money_fund' });
  await waitFor(() => emptyHost.querySelector('[data-m07-kpi="prepay_remaining"]'), { label: 'empty M07-04' });
  assert.equal(emptyHost.querySelector('[data-m07-kpi="prepay_remaining"]').textContent, '—');
  assert.equal(emptyHost.querySelector('[data-m07-kpi="commit_deposit_holding"]').textContent, '—');
  emptyHandle.destroy();
}));

test('T30-M07 [2/7] Tingee 1-screen detail: 2 sub-tabs (Thu QR | Top-up), 4 metrics, reconcileTingeeTopupSheet & ZERO Nhập NET', withDom(async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const calls = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { email: 'dieuhanh.timestravel@gmail.com', staffId: 'NV005', staffRole: 'accountant_general', isAccountant: true },
    client: makeRichClient(calls),
    onToast() {}
  }, { mode: 'fund_voucher', fundTab: 'money_fund' });

  const openTingeeBtn = await waitFor(() => host.querySelector('[data-m07-open-fund="TINGEE"]'), { label: 'Tingee Chi tiết btn' });
  openTingeeBtn.click();

  const tgScreen = await waitFor(() => host.querySelector('[data-tingee-screen="true"]'), { label: 'Tingee detail screen' });
  assert.equal(tgScreen.querySelector('[data-tingee-metric="reconciled_paid"]').textContent, '12.500.000đ');
  assert.equal(tgScreen.querySelector('[data-tingee-metric="total_granted"]').textContent, '500 lượt');
  assert.equal(tgScreen.querySelector('[data-tingee-metric="used_count"]').textContent, '180 lượt');
  assert.equal(tgScreen.querySelector('[data-tingee-metric="active_remaining"]').textContent, '320 lượt');
  assert.ok(tgScreen.querySelector('[data-tingee-panel="qr_collection"]').textContent.includes('TIMESBK0127'));
  assert.equal(tgScreen.textContent.includes('Nhập NET'), false, 'Tingee screen must NEVER have Nhập NET button');

  // Switch to Top-up tab & call reconcileTingeeTopupSheet
  tgScreen.querySelector('[data-tingee-tab="topup"]').click();
  const topupPanel = await waitFor(() => host.querySelector('[data-tingee-panel="topup"]'), { label: 'Tingee Top-up tab' });
  assert.ok(topupPanel.textContent.includes('TOPUP-2027-01'));
  assert.equal(topupPanel.textContent.includes('Nhập NET'), false);

  topupPanel.querySelector('[data-tingee-action="reconcile-sheet"]').click();
  const recBanner = await waitFor(() => host.querySelector('[data-tingee-reconcile-banner="true"]'), { label: 'Tingee reconcile banner' });
  assert.equal(calls.some((c) => c.fn === 'reconcileTingeeTopupSheet'), true);
  assert.ok(recBanner.textContent.includes('1 đợt khớp'));

  handle.destroy();
}));

test('T30-M07 [3/7] M07-05/06 Quỹ AG/KK: direct open from KK card (no intermediate picker), missing opening "—", & KTTT read-only', withDom(async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const calls = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  // KTTT (NV007 Payment Accountant) is strictly view-only on Quỹ tiền & AG/KK
  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { email: 'nv007@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', isPaymentAccountant: true, isAccountant: true },
    client: makeRichClient(calls),
    onToast() {}
  }, { mode: 'fund_voucher', fundTab: 'money_fund' });

  const openKkBtn = await waitFor(() => host.querySelector('[data-m07-open-fund="KK"]'), { label: 'KK Chi tiết btn' });
  assert.equal(host.querySelector('[data-sfv-action="open-topup"]'), null, 'KTTT must NOT see Nạp quỹ button');
  assert.equal(host.querySelector('[data-sfv-action="open-allocate"]'), null, 'KTTT must NOT see Phân bổ button');

  openKkBtn.click();
  const kkScreen = await waitFor(
    () => host.querySelector('[data-agkk-screen="true"][data-agkk-active-supplier="KK"]'),
    { label: 'KK direct screen' }
  );
  await waitFor(() => kkScreen.querySelector('[data-agkk-metric="opening"]')?.textContent === '—', { label: 'KK empty opening —' });
  assert.equal(kkScreen.querySelector('[data-agkk-action="topup"]'), null, 'KTTT must NOT see AG/KK write actions');
  assert.equal(kkScreen.querySelector('[data-agkk-action="allocate"]'), null);
  kkScreen.querySelector('[data-agkk-tab="reconcile"]').click();
  await waitFor(() => host.querySelector('[data-agkk-tab-panel="reconcile"]'), { label: 'reconcile tab' });
  assert.equal(host.querySelector('[data-agkk-action="import-report"]'), null, 'KTTT must NOT see Nhập báo cáo NCC');

  handle.destroy();
}));

test('T30-M07 [4/7] M07-07 Cọc hợp đồng Commit: 2 tabs (Times Travel tự cọc | Đối tác cọc chung) & 100% clean Vietnamese labels', withDom(async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { email: 'dieuhanh.timestravel@gmail.com', staffId: 'NV005', staffRole: 'accountant_general', isAccountant: true },
    client: makeRichClient([]),
    onToast() {}
  }, { mode: 'fund_voucher', fundTab: 'money_fund' });

  const openDet = await waitFor(() => host.querySelector('[data-m07-open-commit-contract="HD2027-RESORT-A"]'), { label: 'Commit Chi tiết btn' });
  openDet.click();

  const screen = await waitFor(() => host.querySelector('[data-commit-detail-screen="true"]'), { label: 'M07-07 Commit detail screen' });
  const text = screen.textContent;

  // Required Vietnamese copy from M07-07
  for (const phrase of [
    'Times Travel tự cọc',
    'Đối tác cọc chung',
    'Tổng cọc hợp đồng',
    'Đã đủ cọc',
    'Đã cọc NCC',
    'Còn phải cọc',
    '+ Ghi nhận góp cọc',
    'Ghi nhận hoàn cọc',
    'Các bên góp cọc',
    'Phải góp',
    'Đã góp',
    'Còn thiếu',
    'Đã hoàn: 0đ',
    'Còn giữ: 216.000.000đ',
    'Qua TK công ty',
    'Chuyển thẳng NCC',
    'Lịch sử góp / hoàn cọc'
  ]) {
    assert.ok(text.includes(phrase), `M07-07 screen missing expected Vietnamese label: "${phrase}"`);
  }

  // Zero technical enum tokens!
  for (const tok of [...FORBIDDEN_MAIN_TECH_TOKENS, 'CONTRIBUTE', 'PARTIAL_REFUND', 'ACTIVE']) {
    assert.equal(text.includes(tok), false, `M07-07 screen must NOT contain raw technical token "${tok}"`);
  }

  // Switch to Times Travel tự cọc tab
  screen.querySelector('[data-commit-deposit-tab="self_deposit"]').click();
  await waitFor(() => host.querySelector('[data-commit-detail-screen="true"]')?.getAttribute('data-commit-deposit-tab') === 'self_deposit', { label: 'self_deposit tab active' });
  assert.ok(host.querySelector('[data-commit-party-card="Times Travel"]'));
  assert.equal(host.querySelector('[data-commit-party-card="Đối tác A"]'), null);

  handle.destroy();
}));

test('T30-M07 [5/7] M07-08 Kho Voucher NCC: 3-col summary + subline, + Nhập kho voucher (BM RBAC), NCC/Status filters & Sales hides Giá vốn', withDom(async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  // 1) Accountant (KTTH) sees full M07-08 summary, + Nhập kho voucher, Giá vốn, & collapsed footer
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { email: 'dieuhanh.timestravel@gmail.com', staffId: 'NV005', staffRole: 'accountant_general', isAccountant: true },
    client: makeRichClient([]),
    onToast() {}
  }, { mode: 'fund_voucher', fundTab: 'voucher' });

  const sumCard = await waitFor(() => host.querySelector('[data-m07-voucher-summary="true"]'), { label: 'M07-08 summary card' });
  assert.equal(sumCard.querySelector('[data-m07-voucher-kpi="bought"]').textContent, '4 mã');
  assert.equal(sumCard.querySelector('[data-m07-voucher-kpi="received"]').textContent, '3 mã');
  assert.equal(sumCard.querySelector('[data-m07-voucher-kpi="available"]').textContent, '1 mã');
  assert.equal(sumCard.querySelector('[data-m07-voucher-subline="true"]').textContent, 'Chờ cấp 1 · Đang giữ 1 · Đã dùng 1');
  assert.ok(host.querySelector('[data-sfv-action="import-vouchers"]').textContent.includes('+ Nhập kho voucher'));
  assert.ok(host.querySelector('[data-sfv-voucher-filter="supplier"]'));
  assert.ok(host.querySelector('[data-sfv-voucher-filter="status"]'));
  const vListText = host.querySelector('[data-sfv-vouchers-table="full"]').textContent;
  assert.ok(vListText.includes('Còn dùng') && vListText.includes('Đang giữ') && vListText.includes('Đã dùng'));
  assert.ok(vListText.includes('5.000.000đ'));
  const vSyncPanel = host.querySelector('[data-m07-sync-panel="voucher"]');
  assert.ok(vSyncPanel && vSyncPanel.open === false);
  handle.destroy();

  // 2) Sales strictly hides Giá vốn, + Nhập kho voucher, and sync footer
  const sHost = doc.createElement('div');
  doc.body.appendChild(sHost);
  const sHandle = await renderOpsSuppliersView(sHost, {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true },
    client: makeRichClient([]),
    onToast() {}
  }, { mode: 'fund_voucher', fundTab: 'voucher' });

  await waitFor(() => sHost.querySelector('[data-sfv-vouchers-table="sales-safe"]'), { label: 'sales safe voucher list' });
  assert.equal(sHost.querySelector('[data-sfv-action="import-vouchers"]'), null);
  assert.equal(sHost.querySelector('[data-m07-sync-panel="voucher"]'), null);
  assert.equal(sHost.textContent.includes('5.000.000đ'), false, 'Sales must NOT see Giá vốn');
  sHandle.destroy();
}));

test('T30-M07 [6/7] M07-09 & M07-10 Cấn trừ NCC: hero card + 2 tiles + NCC cards + M07-10 detail & Fail-Closed 403 previewSupplierCreditsOpeningSheet', withDom(async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const calls = [];
  const openedOrders = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { email: 'dieuhanh.timestravel@gmail.com', staffId: 'NV005', staffRole: 'accountant_general', isAccountant: true },
    client: makeRichClient(calls),
    onOpenOrderDetail: (oc) => openedOrders.push(oc),
    onToast() {}
  }, { mode: 'credit_offset' });

  const sumCard = await waitFor(() => host.querySelector('[data-ct-company-summary="true"]'), { label: 'M07-09 hero summary' });
  assert.ok(sumCard.textContent.includes('Tổng còn dư NCC'));
  assert.ok(sumCard.textContent.includes('2027'));
  assert.equal(sumCard.querySelector('[data-ct-kpi="totalRemainingVnd"]').textContent, '16.000.000đ');
  assert.equal(sumCard.querySelector('[data-ct-kpi="totalOpeningVnd"]').textContent, '20.000.000đ');
  assert.equal(sumCard.querySelector('[data-ct-kpi="totalAdditionsVnd"]').textContent, '5.000.000đ');
  assert.equal(sumCard.querySelector('[data-ct-kpi="totalAllocatedVnd"]').textContent, '9.000.000đ');

  assert.equal(host.querySelector('[data-ct-status-tile="pending"] [data-ct-kpi="pendingProposalsCount"]').textContent, '1');
  assert.equal(host.querySelector('[data-ct-status-tile="expiring"] [data-ct-kpi="expiringSoonCount"]').textContent, '1');
  assert.ok(host.querySelector('[data-ct-action="open-create"]').textContent.includes('+ Tạo khoản dư'));
  assert.ok(host.querySelector('[data-ct-action="open-propose"]').textContent.includes('Đề xuất cấn trừ'));

  // Resort B shows Sắp hết hạn badge
  const cardB = host.querySelector('[data-ct-supplier-card="KS0002"]');
  assert.ok(cardB && cardB.textContent.includes('Resort B') && cardB.textContent.includes('Sắp hết hạn'));

  // Preview Sheet 2027 calls previewSupplierCreditsOpeningSheet -> triggers Fail-Closed 403 banner
  host.querySelector('[data-ct-action="sync-sheet-preview"]').click();
  const banner = await waitFor(() => host.querySelector('[data-ct-sheet-banner="true"]'), { label: 'Fail-Closed 403 banner' });
  assert.equal(calls.some((c) => c.fn === 'previewSupplierCreditsOpeningSheet'), true);
  assert.equal(banner.getAttribute('data-ct-sheet-error-code'), 'SHEET_PERMISSION_REQUIRED');
  assert.ok(banner.textContent.includes('16EhguxB7H6duNHSt9_50t_wZXAKShW4Y7T5LCSupEtI'));
  assert.ok(banner.textContent.includes('Fail-Closed'));

  // Open M07-10 Detail Screen for CT000001
  host.querySelector('[data-ct-open-detail="CT000001"]').click();
  const det = await waitFor(() => host.querySelector('[data-ct-detail-screen="CT000001"]'), { label: 'M07-10 detail screen' });
  const detText = det.textContent;
  for (const phrase of [
    'Khoản dư CT000001',
    'Còn dư',
    'Số còn dư',
    '11.000.000đ',
    'Dư ban đầu: 12.000.000đ',
    'Đã trừ: 1.000.000đ',
    'Điều chỉnh',
    'Đề xuất cấn trừ',
    'Đơn gốc',
    'TIMESBK0127',
    'Lịch sử cấn trừ',
    'TIMESBK0227',
    'Đã duyệt',
    'Phải thanh toán NCC',
    '5.300.000đ',
    'Cấn trừ từ khoản dư',
    '−1.000.000đ',
    'Còn phải chuyển',
    '4.300.000đ',
    'Đề xuất chờ duyệt',
    'TIMESBK0327',
    'Chưa trừ số dư',
    'Lịch sử điều chỉnh & phê duyệt',
    'Đồng bộ Sheet 2027'
  ]) {
    assert.ok(detText.includes(phrase), `M07-10 detail screen missing "${phrase}"`);
  }
  det.querySelector('[data-ct-open-source-order="TIMESBK0127"]').click();
  assert.deepEqual(openedOrders, ['TIMESBK0127']);

  handle.destroy();
}, 390));

test('T30-M07 [7/7] Hygiene & Responsive CSS: Zero Emoji, Zero CDN, and mobile/desktop responsive grid rules', () => {
  const files = [
    'src/views/ops/OpsSuppliersView.js',
    'assets/ops-suppliers-commit.css',
    'tests/v61118_t30_m07_funds_ui.test.cjs'
  ];
  for (const rel of files) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Disallowed emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Disallowed CDN found in ${rel}`);
  }
  const css = readRepo('assets/ops-suppliers-commit.css');
  assert.ok(css.includes('.tt-m07-shell'));
  assert.ok(css.includes('@media (max-width: 430px)'));
  assert.ok(css.includes('@media (min-width: 960px)'));
  assert.ok(css.includes('minmax(0, 1fr)'));
  assert.ok(css.includes('font-variant-numeric: tabular-nums'));
});
