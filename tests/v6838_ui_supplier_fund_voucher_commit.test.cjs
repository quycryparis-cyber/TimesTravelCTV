'use strict';

/**
 * v6.8.38 BATCH4 (Thẻ 20) — b4-ui-supplier-fund
 * Covers:
 *  - DesignStudio.js: removes duplicate '+' (' + Tạo mã riêng' -> ' Tạo mã riêng')
 *  - OpsSuppliersView.js (#2 & #20):
 *      * Single 'Quỹ & Voucher' subview ([data-supplier-subview="fund_voucher"]) with 2 sub-tabs (Quỹ tiền | Voucher)
 *      * Accountant/Admin/Founder: Nạp quỹ (including UNVERIFIED_SUPPLIER_BANK_PROFILE alert), Phân bổ (no new bank statement note),
 *        AG (Thế Giới Vé Rẻ) & KK (KKday Việt Nam) unverified bank verification flow,
 *        Cọc hợp đồng Commit (saveCommitPoolContract + recordCommitPoolContribution VIA_COMPANY_BANK vs DIRECT_TO_SUPPLIER 0 virtual cashflow + 4 txKinds),
 *        Preview 2 shared sheet tabs (KHO VOUCHER NCC / PHÂN BỔ QUỸ NCC),
 *        Voucher warehouse (import leading-zero codes, Giá mua/NET, 5 statuses, Lịch sử mã đã xuất, Giữ chỗ 24h / Gia hạn / Nhả giữ / Cấp mã vào đơn)
 *      * Sales safe mode: strictly hides Quỹ tiền tab, Nạp quỹ, Phân bổ, balances, AG/KK, Commit Pool, Nhập mã / lô, Giá mua/NET, and Lịch sử mã đã xuất;
 *        shows ONLY AVAILABLE and own HELD_24H vouchers as 'Mã (Tên NCC)' with Giữ chỗ 24h & Gia hạn
 *  - OpsFinanceDrawer.js (#2):
 *      * PC form exposes 3 disbursement methods (DIRECT_4_SOURCES, SUPPLIER_FUND, SUPPLIER_VOUCHER)
 *        and submits exact { disbursementMethod, supplierFundId, supplierVoucherKey } to createVoucher()
 *  - OpsReconcileView.js (#20):
 *      * Plan B Shared Commit Pool tagging (Chờ bổ sung HĐ Commit -> tagCommitPoolBankTx) while preserving AJ:AM for Quỹ Dự phòng
 *      * 5 special reconcile scenarios filter & strict separation of 'Tiền chờ xử lý' vs 'Hoàn tiền NCC'
 *      * Multi-type order codes (TIMESBK, TIMESTD, TIMESDVL, VE, LT, AIR)
 *  - Policy hygiene: Zero Unicode Emoji & zero forbidden legacy domain across owned files
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;

async function waitFor(fn, { timeout = 2500, step = 15, label = 'condition' } = {}) {
  const started = Date.now();
  for (;;) {
    let val;
    try { val = fn(); } catch (_) { val = false; }
    if (val) return val;
    if (Date.now() - started > timeout) throw new Error(`waitFor timeout: ${label}`);
    await tick(step);
  }
}

function withDom(fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 860 });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage']) {
      if (win[k]) {
        Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
      }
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

test('v6.8.38 [1/6] DesignStudio.js removes duplicate "+" from "Tạo mã riêng" button (fixes "+ + Tạo mã riêng")', () => {
  const src = read('src/views/DesignStudio.js');
  assert.equal(src.includes("el('span', ' + Tạo mã riêng')"), false, 'Must not contain duplicate " + Tạo mã riêng"');
  assert.equal(src.includes("openModalBtn.append(createCtv3IconSvg('plus'), el('span', ' Tạo mã riêng'));"), true, 'Must render SVG plus icon followed by " Tạo mã riêng"');
});

test('v6.8.38 [2/6] OpsSuppliersView (Accountant): Quỹ & Voucher 2 tabs, Nạp quỹ (UNVERIFIED_SUPPLIER_BANK_PROFILE), Phân bổ, AG/KK verify, Cọc Commit, Sheet preview & Voucher import/actions', withDom(async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  const calls = [];
  const nowMs = Date.now();
  const mockVouchers = [
    {
      voucherKey: 'SVCH__KS001__001234',
      voucherCode: '001234',
      supplierCode: 'KS001',
      supplierName: 'Vinpearl Phú Quốc',
      buyPriceVnd: 2500000,
      status: 'AVAILABLE'
    },
    {
      voucherKey: 'SVCH__KS001__001235',
      voucherCode: '001235',
      supplierCode: 'KS001',
      supplierName: 'Vinpearl Phú Quốc',
      buyPriceVnd: 2500000,
      status: 'HELD_24H',
      heldByEmail: 'sales1@timestravel.vn',
      holdExpiresAtMs: nowMs + (2 * 60 * 60 * 1000) // expiring within 4h -> Sắp hết hạn giữ
    },
    {
      voucherKey: 'SVCH__KS002__00088',
      voucherCode: '00088',
      supplierCode: 'KS002',
      supplierName: 'InterContinental Đà Nẵng',
      buyPriceVnd: 4200000,
      status: 'ISSUED',
      issuedToOrderCode: 'TIMESBK0127'
    }
  ];

  const client = {
    async listSuppliers() {
      return { ok: true, suppliers: [{ supplierCode: 'KS001', name: 'Vinpearl Phú Quốc', serviceType: 'hotel' }] };
    },
    async listSupplierFunds() {
      calls.push({ fn: 'listSupplierFunds' });
      return {
        ok: true,
        funds: [
          { fundId: 'FUND_KS001', supplierCode: 'KS001', supplierName: 'Vinpearl Phú Quốc', fundType: 'PREPAY', balanceVnd: 15000000, bankAccountVerificationStatus: 'VERIFIED' }
        ],
        unverifiedProfiles: [
          { code: 'AG', supplierName: 'Thế Giới Vé Rẻ', sheetTab: 'ĐỐI SOÁT AG', bankAccountVerificationStatus: 'PENDING_ACCOUNTANT_VERIFY', bankAccountNumber: '', bankName: '', autoTopupAllowed: false },
          { code: 'KK', supplierName: 'KKday Việt Nam', sheetTab: 'ĐỐI SOÁT KK', bankAccountVerificationStatus: 'PENDING_ACCOUNTANT_VERIFY', bankAccountNumber: '', bankName: '', autoTopupAllowed: false }
        ]
      };
    },
    async listCommitPoolContracts() {
      calls.push({ fn: 'listCommitPoolContracts' });
      return {
        ok: true,
        contracts: [
          { contractId: 'CP01', supplierCode: 'KS001', supplierName: 'Vinpearl Phú Quốc', targetVnd: 500000000, viaCompanyBankVnd: 200000000, directToSupplierVnd: 100000000, status: 'ACTIVE' }
        ]
      };
    },
    async listSupplierVouchers() {
      calls.push({ fn: 'listSupplierVouchers' });
      return { ok: true, vouchers: mockVouchers };
    },
    async topupSupplierFund(payload) {
      calls.push({ fn: 'topupSupplierFund', payload });
      if (payload.supplierCode === 'AG') {
        throw Object.assign(new Error('UNVERIFIED_SUPPLIER_BANK_PROFILE'), { code: 'UNVERIFIED_SUPPLIER_BANK_PROFILE' });
      }
      return { ok: true };
    },
    async allocateSupplierFund(payload) {
      calls.push({ fn: 'allocateSupplierFund', payload });
      return { ok: true };
    },
    async verifySupplierFundBank(payload) {
      calls.push({ fn: 'verifySupplierFundBank', payload });
      return { ok: true };
    },
    async saveCommitPoolContract(payload) {
      calls.push({ fn: 'saveCommitPoolContract', payload });
      return { ok: true };
    },
    async recordCommitPoolContribution(payload) {
      calls.push({ fn: 'recordCommitPoolContribution', payload });
      return { ok: true };
    },
    async previewSupplierFundSheetSync(payload) {
      calls.push({ fn: 'previewSupplierFundSheetSync', payload });
      return {
        ok: true,
        tabs: [
          { tabName: 'KHO VOUCHER NCC', rowCount: 3 },
          { tabName: 'PHÂN BỔ QUỸ NCC', rowCount: 1 }
        ]
      };
    },
    async importSupplierVouchers(payload) {
      calls.push({ fn: 'importSupplierVouchers', payload });
      return { ok: true };
    },
    async holdSupplierVoucher(payload) {
      calls.push({ fn: 'holdSupplierVoucher', payload });
      return { ok: true };
    },
    async extendSupplierVoucherHold(payload) {
      calls.push({ fn: 'extendSupplierVoucherHold', payload });
      return { ok: true };
    },
    async releaseSupplierVoucherHold(payload) {
      calls.push({ fn: 'releaseSupplierVoucherHold', payload });
      return { ok: true };
    },
    async issueSupplierVoucher(payload) {
      calls.push({ fn: 'issueSupplierVoucher', payload });
      return { ok: true };
    }
  };

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { email: 'ketoan@timestravel.vn', staffRole: 'ops_accountant', isStrictAccountant: true, isAccountant: true, canSeeActualPaid: true },
    client,
    onToast() {}
  }, { mode: 'fund_voucher' });

  const subview = await waitFor(() => host.querySelector('[data-supplier-subview="fund_voucher"]'), { label: 'fund_voucher subview' });
  assert.equal(subview.hidden, false);

  // Accountant sees BOTH sub-tabs: Quỹ tiền & Voucher
  assert.ok(subview.querySelector('[data-fund-voucher-tab="money_fund"]'), 'Accountant must see Quỹ tiền sub-tab');
  assert.ok(subview.querySelector('[data-fund-voucher-tab="voucher"]'), 'Accountant must see Voucher sub-tab');
  assert.ok(subview.querySelector('[data-sfv-action="open-topup"]'), 'Must render Nạp quỹ button');
  assert.ok(subview.querySelector('[data-sfv-action="open-allocate"]'), 'Must render Phân bổ button');

  // AG & KK unverified profiles + warning text
  const unvBox = subview.querySelector('[data-sfv-unverified-profiles="true"]');
  assert.ok(unvBox);
  assert.ok(unvBox.textContent.includes('ĐỐI SOÁT AG'));
  assert.ok(unvBox.textContent.includes('Thế Giới Vé Rẻ'));
  assert.ok(unvBox.textContent.includes('ĐỐI SOÁT KK'));
  assert.ok(unvBox.textContent.includes('KKday Việt Nam'));
  assert.ok(unvBox.textContent.includes('Tên thụ hưởng trùng chỉ gợi ý — không tự nạp quỹ'));

  // Test Nạp quỹ triggering UNVERIFIED_SUPPLIER_BANK_PROFILE alert
  subview.querySelector('[data-sfv-action="open-topup"]').click();
  const topupModal = await waitFor(() => doc.querySelector('[data-sfv-modal="topup"]'), { label: 'topup modal' });
  topupModal.querySelector('[data-sfv-field="supplierCode"]').value = 'AG';
  topupModal.querySelector('[data-sfv-field="amountVnd"]').value = '10000000';
  topupModal.querySelector('[data-sfv-submit="topup"]').click();
  const unvAlert = await waitFor(() => topupModal.querySelector('[data-unverified-bank-alert="true"]'), { label: 'UNVERIFIED_SUPPLIER_BANK_PROFILE alert' });
  assert.ok(unvAlert.textContent.includes('UNVERIFIED_SUPPLIER_BANK_PROFILE'));
  doc.querySelector('[data-sup-modal-close="true"]').click();

  // Test Xác minh STK chính thức for AG
  subview.querySelector('[data-sfv-action="verify-bank"][data-profile-code="AG"]').click();
  const verModal = await waitFor(() => doc.querySelector('[data-sfv-modal="verify-bank"]'), { label: 'verify bank modal' });
  verModal.querySelector('[data-sfv-field="bankName"]').value = 'Vietcombank';
  verModal.querySelector('[data-sfv-field="bankAccountNumber"]').value = '001100223344';
  verModal.querySelector('[data-sfv-submit="verify-bank"]').click();
  await waitFor(() => calls.some((c) => c.fn === 'verifySupplierFundBank'), { label: 'verifySupplierFundBank called' });
  assert.equal(calls.find((c) => c.fn === 'verifySupplierFundBank').payload.supplierCode, 'AG');

  // Test Phân bổ modal + offset no-bank-statement note
  subview.querySelector('[data-sfv-action="open-allocate"]').click();
  const allocModal = await waitFor(() => doc.querySelector('[data-sfv-modal="allocate"]'), { label: 'allocate modal' });
  assert.ok(allocModal.querySelector('[data-allocate-no-bank-note="true"]').textContent.includes('KHÔNG sinh sao kê ngân hàng mới'));
  allocModal.querySelector('[data-sfv-field="supplierCode"]').value = 'KS001';
  allocModal.querySelector('[data-sfv-field="orderCode"]').value = 'TIMESBK0127';
  allocModal.querySelector('[data-sfv-field="amountVnd"]').value = '2000000';
  allocModal.querySelector('[data-sfv-submit="allocate"]').click();
  await waitFor(() => calls.some((c) => c.fn === 'allocateSupplierFund'), { label: 'allocateSupplierFund called' });
  assert.equal(calls.find((c) => c.fn === 'allocateSupplierFund').payload.orderCode, 'TIMESBK0127');

  // Test Cọc hợp đồng Commit: Ghi nhận góp thẳng NCC (DIRECT_TO_SUPPLIER) + 4 txKinds
  assert.ok(subview.querySelector('[data-sfv-commit-pool="true"]'));
  subview.querySelector('[data-sfv-action="record-commit-contribution"]').click();
  const ccModal = await waitFor(() => doc.querySelector('[data-sfv-modal="commit-contribution"]'), { label: 'commit contribution modal' });
  const modeSel = ccModal.querySelector('[data-commit-field="mode"]');
  const kindSel = ccModal.querySelector('[data-commit-field="txKind"]');
  assert.deepEqual(Array.from(modeSel.options).map((o) => o.value), ['VIA_COMPANY_BANK', 'DIRECT_TO_SUPPLIER']);
  assert.deepEqual(Array.from(kindSel.options).map((o) => o.value), ['CONTRIBUTE', 'PARTIAL_REFUND', 'OFFSET_BOOKING', 'NON_REFUNDABLE_FORFEITED']);
  modeSel.value = 'DIRECT_TO_SUPPLIER';
  modeSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  assert.ok(ccModal.querySelector('[data-commit-mode-hint="true"]').textContent.includes('0 dòng tiền công ty ảo'));
  ccModal.querySelector('[data-commit-field="contractId"]').value = 'CP01';
  ccModal.querySelector('[data-commit-field="partnerName"]').value = 'Đối tác Bình Minh';
  ccModal.querySelector('[data-commit-field="amountVnd"]').value = '50000000';
  ccModal.querySelector('[data-sfv-submit="commit-contribution"]').click();
  await waitFor(() => calls.some((c) => c.fn === 'recordCommitPoolContribution'), { label: 'recordCommitPoolContribution called' });
  assert.equal(calls.find((c) => c.fn === 'recordCommitPoolContribution').payload.mode, 'DIRECT_TO_SUPPLIER');

  // Test Preview 2 shared sheet tabs
  subview.querySelector('[data-sfv-action="preview-sheet-sync"]').click();
  const pvEl = await waitFor(() => subview.querySelector('[data-sfv-sheet-sync-preview="true"]'), { label: 'sheet sync preview' });
  assert.ok(pvEl.textContent.includes('KHO VOUCHER NCC'));
  assert.ok(pvEl.textContent.includes('PHÂN BỔ QUỸ NCC'));

  // Switch to Voucher sub-tab
  subview.querySelector('[data-fund-voucher-tab="voucher"]').click();
  const vTable = await waitFor(() => subview.querySelector('[data-sfv-vouchers-table="full"]'), { label: 'full voucher table' });
  assert.ok(subview.querySelector('[data-sfv-action="import-vouchers"]'), 'Accountant must see Nhập mã / lô');
  assert.ok(vTable.textContent.includes('001234 (Vinpearl Phú Quốc)'));
  assert.ok(vTable.textContent.includes('2.500.000đ'), 'Accountant sees buyPrice/NET');
  assert.ok(vTable.textContent.includes('Sắp hết hạn giữ'), 'Expiring-soon hold must show Sắp hết hạn giữ');
  assert.ok(subview.querySelector('[data-sfv-voucher-history="true"]'), 'Accountant sees Lịch sử mã đã xuất');
  assert.ok(subview.querySelector('[data-sfv-voucher-history="true"]').textContent.includes('00088 (InterContinental Đà Nẵng)'));

  // Import vouchers preserving leading zeros
  subview.querySelector('[data-sfv-action="import-vouchers"]').click();
  const impModal = await waitFor(() => doc.querySelector('[data-sfv-modal="import-vouchers"]'), { label: 'import vouchers modal' });
  impModal.querySelector('[data-sfv-field="supplierCode"]').value = 'KS001';
  impModal.querySelector('[data-sfv-field="supplierName"]').value = 'Vinpearl Phú Quốc';
  impModal.querySelector('[data-sfv-field="buyPriceVnd"]').value = '2600000';
  impModal.querySelector('[data-sfv-field="codes"]').value = '000456\n000457';
  impModal.querySelector('[data-sfv-submit="import-vouchers"]').click();
  await waitFor(() => calls.some((c) => c.fn === 'importSupplierVouchers'), { label: 'importSupplierVouchers called' });
  assert.deepEqual(calls.find((c) => c.fn === 'importSupplierVouchers').payload.codes, ['000456', '000457']);

  handle.destroy();
}));

test('v6.8.38 [3/6] OpsSuppliersView (Sales safe mode): strictly hides Quỹ tiền, NET/buy price, balances, AG/KK, Commit Pool & issued history; shows ONLY Mã (Tên NCC) + hold/extend', withDom(async (win, doc) => {
  const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  const calls = [];
  const client = {
    async listSuppliers() { return { ok: true, suppliers: [] }; },
    async listSupplierFunds() { calls.push({ fn: 'listSupplierFunds' }); return { ok: true, funds: [{ supplierCode: 'KS001', balanceVnd: 99999999 }] }; },
    async listCommitPoolContracts() { calls.push({ fn: 'listCommitPoolContracts' }); return { ok: true, contracts: [] }; },
    async listSupplierVouchers() {
      calls.push({ fn: 'listSupplierVouchers' });
      return {
        ok: true,
        vouchers: [
          { voucherKey: 'SVCH__KS001__001234', voucherCode: '001234', supplierCode: 'KS001', supplierName: 'Vinpearl Phú Quốc', buyPriceVnd: 2500000, status: 'AVAILABLE' },
          { voucherKey: 'SVCH__KS001__001235', voucherCode: '001235', supplierCode: 'KS001', supplierName: 'Vinpearl Phú Quốc', buyPriceVnd: 2500000, status: 'HELD_24H', heldByEmail: 'sales1@timestravel.vn', holdExpiresAtMs: Date.now() + 3600000 * 10 },
          { voucherKey: 'SVCH__KS001__001236', voucherCode: '001236', supplierCode: 'KS001', supplierName: 'Vinpearl Phú Quốc', buyPriceVnd: 2500000, status: 'HELD_24H', heldByEmail: 'other@timestravel.vn', holdExpiresAtMs: Date.now() + 3600000 * 10 },
          { voucherKey: 'SVCH__KS002__00088', voucherCode: '00088', supplierCode: 'KS002', supplierName: 'InterContinental Đà Nẵng', buyPriceVnd: 4200000, status: 'ISSUED', issuedToOrderCode: 'TIMESBK0127' }
        ]
      };
    },
    async holdSupplierVoucher(payload) { calls.push({ fn: 'holdSupplierVoucher', payload }); return { ok: true }; },
    async extendSupplierVoucherHold(payload) { calls.push({ fn: 'extendSupplierVoucherHold', payload }); return { ok: true }; }
  };

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const handle = await renderOpsSuppliersView(host, {
    doc,
    actor: { email: 'sales1@timestravel.vn', staffRole: 'sales', isSales: true, canSeeActualPaid: false },
    client,
    onToast() {}
  }, { mode: 'fund_voucher' });

  const subview = await waitFor(() => host.querySelector('[data-supplier-subview="fund_voucher"][data-sales-safe-voucher-mode="true"]'), { label: 'sales safe voucher mode' });

  // MUST NOT call finance endpoints or render Quỹ tiền tab / balances / NET / history / import
  assert.equal(calls.some((c) => c.fn === 'listSupplierFunds'), false, 'Sales must NOT call listSupplierFunds');
  assert.equal(calls.some((c) => c.fn === 'listCommitPoolContracts'), false, 'Sales must NOT call listCommitPoolContracts');
  assert.equal(subview.querySelector('[data-fund-voucher-tab="money_fund"]'), null, 'Sales must NOT see Quỹ tiền tab');
  assert.equal(subview.querySelector('[data-sfv-action="import-vouchers"]'), null, 'Sales must NOT see Nhập mã / lô');
  assert.equal(subview.querySelector('[data-sfv-voucher-history="true"]'), null, 'Sales must NOT see Lịch sử mã đã xuất');
  assert.equal(subview.textContent.includes('2.500.000'), false, 'Sales must NOT see buyPrice/NET');
  assert.equal(subview.textContent.includes('4.200.000'), false, 'Sales must NOT see issued buyPrice/NET');
  assert.equal(subview.textContent.includes('00088'), false, 'Sales must NOT see ISSUED vouchers');
  assert.equal(subview.textContent.includes('001236'), false, 'Sales must NOT see vouchers held by another user');

  // Sales sees AVAILABLE (001234) and own HELD_24H (001235) in exact 'Mã (Tên NCC)' format
  const salesTable = subview.querySelector('[data-sfv-vouchers-table="sales-safe"]');
  assert.ok(salesTable);
  assert.ok(salesTable.textContent.includes('001234 (Vinpearl Phú Quốc)'));
  assert.ok(salesTable.textContent.includes('001235 (Vinpearl Phú Quốc)'));

  // Hold 24h & Extend buttons work
  salesTable.querySelector('[data-voucher-action="hold"][data-voucher-key="SVCH__KS001__001234"]').click();
  await waitFor(() => calls.some((c) => c.fn === 'holdSupplierVoucher'), { label: 'holdSupplierVoucher called' });
  assert.equal(calls.find((c) => c.fn === 'holdSupplierVoucher').payload.voucherKey, 'SVCH__KS001__001234');
  assert.ok(String(calls.find((c) => c.fn === 'holdSupplierVoucher').payload.orderCode || '').length > 0);

  salesTable.querySelector('[data-voucher-action="extend"][data-voucher-key="SVCH__KS001__001235"]').click();
  await waitFor(() => calls.some((c) => c.fn === 'extendSupplierVoucherHold'), { label: 'extendSupplierVoucherHold called' });
  assert.deepEqual(calls.find((c) => c.fn === 'extendSupplierVoucherHold').payload, { voucherKey: 'SVCH__KS001__001235' });

  handle.destroy();
}));

test('v6.8.38 [4/6] OpsFinanceDrawer PC form: 3 disbursement methods (DIRECT_4_SOURCES, SUPPLIER_FUND, SUPPLIER_VOUCHER) send exact payload to createVoucher()', withDom(async (win, doc) => {
  const { openOpsFinanceDrawer, PAYMENT_DISBURSEMENT_METHODS_UI } = await importEsm('src', 'views', 'ops', 'OpsFinanceDrawer.js');

  assert.deepEqual(
    PAYMENT_DISBURSEMENT_METHODS_UI.map((m) => m.value),
    ['DIRECT_4_SOURCES', 'SUPPLIER_FUND', 'SUPPLIER_VOUCHER']
  );

  const created = [];
  const root = doc.createElement('div');
  doc.body.appendChild(root);

  const drawer = openOpsFinanceDrawer(
    {
      orderCode: 'TIMESBK0127',
      guestRepName: 'Nguyễn Văn A',
      primaryServiceName: 'Vinpearl Phú Quốc',
      totalReceivable: 10000000,
      actualReceived: 10000000,
      totalPayable: 8000000,
      actualPaid: 0
    },
    {
      doc,
      actor: { email: 'ketoan@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
      bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
      client: {
        listVouchers: async () => ({ vouchers: [] }),
        listSupplierFunds: async () => ({
          ok: true,
          funds: [{ fundId: 'FUND_KS001', supplierCode: 'KS001', supplierName: 'Vinpearl Phú Quốc', balanceVnd: 20000000 }]
        }),
        listSupplierVouchers: async () => ({
          ok: true,
          vouchers: [{ voucherKey: 'SVCH__KS001__001234', voucherCode: '001234', supplierName: 'Vinpearl Phú Quốc', status: 'AVAILABLE' }]
        }),
        createVoucher: async (payload) => { created.push(payload); return { ok: true }; }
      },
      onToast() {}
    },
    root
  );

  await waitFor(() => root.querySelector('[data-action="create-pc"]'), { label: 'create-pc button' });

  // Method 1: DIRECT_4_SOURCES (default)
  root.querySelector('[data-action="create-pc"]').click();
  let form = await waitFor(() => root.querySelector('form[data-voucher-form="PC"]'), { label: 'PC form 1' });
  let disbSel = form.querySelector('[data-disbursement-method]');
  assert.equal(disbSel.value, 'DIRECT_4_SOURCES');
  form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await waitFor(() => created.length === 1, { label: 'PC #1 submitted' });
  assert.equal(created[0].disbursementMethod, 'DIRECT_4_SOURCES');
  assert.equal(created[0].supplierFundId, '');
  assert.equal(created[0].supplierVoucherKey, '');

  // Method 2: SUPPLIER_FUND
  const pcBtn2 = await waitFor(() => root.querySelector('[data-action="create-pc"]'), { label: 'create-pc button 2' });
  pcBtn2.click();
  form = await waitFor(() => root.querySelector('form[data-voucher-form="PC"]'), { label: 'PC form 2' });
  disbSel = form.querySelector('[data-disbursement-method]');
  disbSel.value = 'SUPPLIER_FUND';
  disbSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  const fundSel = await waitFor(() => {
    const s = form.querySelector('[data-field="supplier-fund-id"]');
    return s && s.options.length > 1 ? s : null;
  }, { label: 'supplier funds loaded' });
  assert.equal(form.querySelector('[data-disbursement-panel="SUPPLIER_FUND"]').hidden, false);
  assert.ok(form.querySelector('[data-disbursement-panel="SUPPLIER_FUND"]').textContent.includes('KHÔNG sinh sao kê ngân hàng mới'));
  fundSel.value = 'FUND_KS001';
  form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await waitFor(() => created.length === 2, { label: 'PC #2 submitted' });
  assert.equal(created[1].disbursementMethod, 'SUPPLIER_FUND');
  assert.equal(created[1].supplierFundId, 'FUND_KS001');
  assert.equal(created[1].supplierVoucherKey, '');

  // Method 3: SUPPLIER_VOUCHER
  const pcBtn3 = await waitFor(() => root.querySelector('[data-action="create-pc"]'), { label: 'create-pc button 3' });
  pcBtn3.click();
  form = await waitFor(() => root.querySelector('form[data-voucher-form="PC"]'), { label: 'PC form 3' });
  disbSel = form.querySelector('[data-disbursement-method]');
  disbSel.value = 'SUPPLIER_VOUCHER';
  disbSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  const vSel = await waitFor(() => {
    const s = form.querySelector('[data-field="supplier-voucher-key"]');
    return s && s.options.length > 1 ? s : null;
  }, { label: 'supplier vouchers loaded' });
  assert.ok(vSel.options[1].textContent.includes('001234 (Vinpearl Phú Quốc)'));
  vSel.value = 'SVCH__KS001__001234';
  form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await waitFor(() => created.length === 3, { label: 'PC #3 submitted' });
  assert.equal(created[2].disbursementMethod, 'SUPPLIER_VOUCHER');
  assert.equal(created[2].supplierFundId, '');
  assert.equal(created[2].supplierVoucherKey, 'SVCH__KS001__001234');

  drawer.close();
}));

test('v6.8.38 [5/6] OpsReconcileView (#20): Plan B Commit Pool tagging (tagCommitPoolBankTx + AJ:AM preserved), 5 special scenarios separating Tiền chờ xử lý vs Hoàn tiền NCC & multi-type codes', withDom(async (win, doc) => {
  const {
    renderOpsReconcileView,
    parseMultiCodeAllocationLocal,
    classifyReconcileSpecialScenarioUi,
    RECONCILE_SPECIAL_SCENARIOS_5_UI,
    COMMIT_POOL_PLAN_B_UI_SPEC
  } = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');

  // Contract checks
  assert.equal(COMMIT_POOL_PLAN_B_UI_SPEC.reserveFundColumnsPreserved, 'AJ:AM');
  assert.equal(RECONCILE_SPECIAL_SCENARIOS_5_UI.length, 5);
  assert.equal(classifyReconcileSpecialScenarioUi('Hoàn chuyển nhầm / thừa').accountingBucket, 'PENDING_SETTLEMENT');
  assert.equal(classifyReconcileSpecialScenarioUi('Hoàn chuyển nhầm / thừa').accountingBucketLabel, 'Tiền chờ xử lý');
  assert.equal(classifyReconcileSpecialScenarioUi('Hoàn tiền NCC').accountingBucket, 'SUPPLIER_REFUND_INFLOW');

  // Multi-type codes: TIMESBK, TIMESTD, TIMESDVL, VE, LT, AIR
  const parsedMulti = parseMultiCodeAllocationLocal(
    'TIMESBK01: 2.000.000; TIMESTD02 = 1.500.000; TIMESDVL03: 1.000.000; VE001: 500.000; LT002: 500.000; AIR003: 500.000',
    6000000
  );
  assert.equal(parsedMulti.ok, true);
  assert.equal(parsedMulti.allocations.length, 6);
  const parsedSingleAir = parseMultiCodeAllocationLocal('AIR2027001', 3500000);
  assert.equal(parsedSingleAir.ok, true);
  assert.equal(parsedSingleAir.allocations[0].orderCode, 'AIR2027001');

  const tagCalls = [];
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const cleanup = await renderOpsReconcileView(host, {
    doc,
    actor: { email: 'ketoan@timestravel.vn', isStrictAccountant: true, canMutateFinanceVouchers: true, canSeeActualPaid: true },
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {
      listVouchers: async () => ({ vouchers: [] }),
      listBankTransactions: async () => ({ transactions: [] }),
      listOrders: async () => ({ orders: [] }),
      listFundLedgers: async () => ({ ledgers: [] }),
      listReconcileReviewQueue: async () => ({ items: [] }),
      listReconcileTransactionsPaginated: async () => ({
        rows: [
          {
            txId: 'GD_COMMIT_01',
            gdCode: 'GD_COMMIT_01',
            txDate: '2027-01-10',
            direction: 'IN',
            amount: 50000000,
            accountGroup: 'COMPANY_BANK',
            category30: 'NHAN_COC_DOI_TAC_COMMIT',
            note: 'Đối tác góp cọc Commit'
          },
          {
            txId: 'GD_PENDING_02',
            gdCode: 'GD_PENDING_02',
            txDate: '2027-01-11',
            direction: 'IN',
            amount: 1200000,
            accountGroup: 'COMPANY_BANK',
            category30: 'KHOAN_CHUA_XAC_DINH',
            note: 'Khách chuyển nhầm thừa — Tiền chờ xử lý'
          },
          {
            txId: 'GD_SUPREF_03',
            gdCode: 'GD_SUPREF_03',
            txDate: '2027-01-12',
            direction: 'IN',
            amount: 3400000,
            accountGroup: 'COMPANY_BANK',
            category30: 'HOAN_TIEN_NCC',
            note: 'Hoàn tiền NCC hủy phòng'
          }
        ],
        totalRows: 3,
        combinedTotalRows: 3,
        page: 1,
        pageSize: 50
      }),
      tagCommitPoolBankTx: async (payload) => {
        tagCalls.push(payload);
        return { ok: true };
      }
    },
    onToast() {}
  }, { mode: 'thuchi', tab: 'RECONCILE_2027' });

  // Plan B notice preserves AJ:AM
  const planBNotice = await waitFor(() => host.querySelector('[data-commit-plan-b-notice="true"]'), { label: 'Plan B notice' });
  assert.ok(planBNotice.textContent.includes('AJ:AM'));

  // 5 special scenario filter chips present
  for (const code of ['BANK_INTEREST', 'SUPPLIER_REFUND', 'OVERPAYMENT_MISDIRECTED_REFUND', 'CASH_INTERNAL_TRANSFER', 'NON_ORDER_SERVICE_FEE']) {
    assert.ok(host.querySelector(`[data-special-scenario-chip="${code}"]`), `Missing scenario chip ${code}`);
  }

  // Distinct accounting buckets rendered for Tiền chờ xử lý vs Hoàn tiền NCC
  const pendingRow = host.querySelector('[data-reconcile-row-id="GD_PENDING_02"]');
  const supRefRow = host.querySelector('[data-reconcile-row-id="GD_SUPREF_03"]');
  assert.equal(pendingRow.querySelector('[data-row-special-scenario="OVERPAYMENT_MISDIRECTED_REFUND"]').getAttribute('data-accounting-bucket'), 'PENDING_SETTLEMENT');
  assert.ok(pendingRow.textContent.includes('Tiền chờ xử lý'));
  assert.equal(supRefRow.querySelector('[data-row-special-scenario="SUPPLIER_REFUND"]').getAttribute('data-accounting-bucket'), 'SUPPLIER_REFUND_INFLOW');

  // Plan B Commit Pool row initially shows 'Chờ bổ sung HĐ Commit', then tags via tagCommitPoolBankTx
  const commitBox = host.querySelector('[data-commit-pool-tag-box="GD_COMMIT_01"]');
  assert.ok(commitBox);
  assert.equal(commitBox.querySelector('[data-commit-pool-status="pending"]').textContent.trim(), 'Chờ bổ sung HĐ Commit');
  commitBox.querySelector('[data-field="commit-contract-id"]').value = 'CP01';
  commitBox.querySelector('[data-field="commit-partner-name"]').value = 'Đối tác Miền Trung';
  commitBox.querySelector('[data-action="tag-commit-pool-bank-tx"]').click();

  await waitFor(() => tagCalls.length === 1, { label: 'tagCommitPoolBankTx called' });
  assert.equal(tagCalls[0].txId, 'GD_COMMIT_01');
  assert.equal(tagCalls[0].contractId, 'CP01');
  assert.equal(tagCalls[0].partnerName, 'Đối tác Miền Trung');

  const taggedStatus = await waitFor(
    () => host.querySelector('[data-commit-pool-tag-box="GD_COMMIT_01"] [data-commit-pool-status="tagged"]'),
    { label: 'commit row updated to tagged' }
  );
  assert.ok(taggedStatus.textContent.includes('CP01'));
  assert.ok(taggedStatus.textContent.includes('Đối tác Miền Trung'));

  cleanup();
}));

test('v6.8.38 [6/6] Policy hygiene: Zero Unicode Emoji & zero forbidden legacy domain across all Batch 4 owned UI & test files', () => {
  const ownedFiles = [
    'src/views/ops/OpsSuppliersView.js',
    'src/views/ops/OpsFinanceDrawer.js',
    'src/views/ops/OpsReconcileView.js',
    'src/views/DesignStudio.js',
    'tests/v6838_ui_supplier_fund_voucher_commit.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Disallowed Unicode Emoji found in ${rel}`);
    assert.equal(/quycryparis-cyber\.github\.io|www\.timestravel\.vn/i.test(src), false, `Forbidden legacy domain found in ${rel}`);
  }
});
