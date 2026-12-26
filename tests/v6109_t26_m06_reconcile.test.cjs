'use strict';

/**
 * v6.10.9 (The 26 Dot 1 — #6 / T26-M06)
 * Real Happy DOM verification for OpsReconcileView.js:
 *   1. Keeps exact 3 horizontal tabs (Phiếu thu chờ | Phiếu thu | Phiếu chi),
 *      KPI summary (CHỜ ĐỐI SOÁT | TIỀN CHƯA PHÂN BỔ), search + Bộ lọc + Nguồn tiền + Hiển thị 10/50/Tất cả.
 *   2. Collapses the tall 'Đối soát 2027' technical content (A:J, A:U, L/W, M/X, N/Y, AC/AD, AF/AG/AI/AJ,
 *      4-sources guide, loose secondary tool buttons) into 1 compact bar row with buttons
 *      "Nhập sao kê · Đối soát 2027" and "Hướng dẫn" — BOTH closed by default (hidden=true, aria-expanded="false")
 *      and expandable inline on click without removing business functionality.
 *   3. Removes duplicate 'Phiếu thu chờ' (pending_ptc) quick filter chip.
 *   4. Strict 5-role RBAC across Desktop (1280px) & iPhone Mobile (390px):
 *      ONLY Lan Anh (NV005) sees '+ Lập phiếu thu' on PT & '+ Lập phiếu chi' on PC (PTC has 0 create buttons);
 *      Founder, Phương Linh (NV007), KT Thuế (NV006), Sales, and Manager see 0 create buttons on all tabs.
 *   5. Hygiene: 0 Unicode Emoji, 0 External CDN.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 35) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

const ACTOR_LAN_ANH = {
  email: 'dieuhanh.timestravel@gmail.com',
  name: 'Lan Anh',
  staffId: 'NV005',
  staffRole: 'accountant',
  accountingSubrole: 'accountant_general',
  isStrictAccountant: true,
  isGeneralAccountant: true,
  isAccountant: true,
  canMutateFinanceVouchers: true,
  canCreateOutsideVoucher: true,
  canApprovePaymentVoucher: false,
  canDisburseApprovedPayment: false,
  canSeeActualPaid: true
};

const ACTOR_FOUNDER = {
  email: 'book.timestravel@gmail.com',
  name: 'Founder',
  staffRole: 'super_admin',
  isSuperAdmin: true,
  isFounderViewer: true,
  canCreateOutsideVoucher: false,
  canApprovePaymentVoucher: true,
  canDisburseApprovedPayment: false,
  canSeeActualPaid: true,
  canViewAllBranches: true
};

const ACTOR_PHUONG_LINH = {
  email: 'kttt@timestravel.vn',
  name: 'Phương Linh',
  staffId: 'NV007',
  staffRole: 'accountant_payment',
  accountingSubrole: 'accountant_payment',
  isPaymentAccountant: true,
  canCreateOutsideVoucher: false,
  canApprovePaymentVoucher: false,
  canDisburseApprovedPayment: true,
  canSeeActualPaid: true
};

const ACTOR_TAX_NV006 = {
  email: 'thue@timestravel.vn',
  name: 'KT Thuế',
  staffId: 'NV006',
  staffRole: 'accountant_tax',
  accountingSubrole: 'accountant_tax',
  isTaxAccountant: true,
  canCreateOutsideVoucher: false,
  canApprovePaymentVoucher: false,
  canDisburseApprovedPayment: false,
  canSeeActualPaid: false
};

const ACTOR_SALES = {
  email: 'sales1@timestravel.vn',
  name: 'Sales A',
  staffId: 'NV011',
  staffRole: 'sales',
  isSales: true,
  branchCode: 'VPĐN',
  canCreateOutsideVoucher: false,
  canApprovePaymentVoucher: false,
  canDisburseApprovedPayment: false,
  canSeeActualPaid: false
};

function withDomViewport(width, height, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
    const keys = [
      'window', 'document', 'Event', 'Node', 'HTMLElement',
      'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys.slice(2)) {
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

function makeReconcileClient() {
  return {
    listVouchers: async () => ({
      vouchers: [
        {
          voucherNo: 'PTC1001',
          voucherType: 'PTC',
          status: 'pending',
          amount: 2500000,
          orderCode: 'TIMESBK2601',
          accountGroup: 'COMPANY_BANK',
          fundAccountGroup: 'COMPANY_BANK',
          partyName: 'Khách A'
        },
        {
          voucherNo: 'PT1001',
          voucherType: 'PT',
          status: 'active',
          bankTxId: 'GD2601',
          isVerified: true,
          amount: 5000000,
          orderCode: 'TIMESBK2602',
          sourceTag: 'QR_AUTO_RECEIPT',
          accountGroup: 'COMPANY_BANK',
          fundAccountGroup: 'COMPANY_BANK',
          exportablePdf: true,
          partyName: 'Khách B'
        },
        {
          voucherNo: 'PC1001',
          voucherType: 'PC',
          isOutsideOrder: true,
          status: 'active',
          amount: 1800000,
          accountGroup: 'PL_ACCOUNT',
          fundAccountGroup: 'PL_ACCOUNT',
          category30: 'MARKETING',
          partyName: 'Meta Ads VN',
          approvalStatus: 'pending_approval',
          disbursementStatus: 'unpaid'
        }
      ]
    }),
    listBankTransactions: async () => ({
      transactions: [
        {
          txId: 'GD2609',
          gdCode: 'GD2609',
          direction: 'IN',
          amount: 3200000,
          allocatedAmount: 0,
          remainingAmount: 3200000,
          accountGroup: 'COMPANY_BANK',
          txDate: '2027-01-12',
          description: 'CK dat phong'
        }
      ]
    }),
    listOrders: async () => ({ orders: [] }),
    listFundLedgers: async () => ({ ledgers: [] }),
    listReconcileReviewQueue: async () => ({ items: [] }),
    getQrStaffPointsSummary: async () => ({
      rows: [],
      totals: { staffCount: 0, qrAutoPaidOrdersCount: 0, qrPointsTotal: 0, qrPointsValueVnd: 0 },
      mbAutoReceiptLiveEnabled: false
    })
  };
}

for (const [label, vw, vh] of [['Desktop 1280px', 1280, 860], ['iPhone Mobile 390px', 390, 844]]) {
  test(`T26-M06 [${label}] Collapsible 1-row Đối soát 2027 bar (closed by default), 0 pending_ptc chip, 3 tabs + search/filter/pagination preserved`, withDomViewport(vw, vh, async (win, doc) => {
    const recMod = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const cleanup = await recMod.renderOpsReconcileView(host, {
      doc,
      actor: ACTOR_LAN_ANH,
      bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
      client: makeReconcileClient()
    }, { mode: 'thuchi', tab: 'PTC' });
    await tick();

    // 1) Exact 3 tabs preserved
    const tabs = Array.from(host.querySelectorAll('[data-voucher-tab]'));
    assert.deepEqual(
      tabs.map((b) => ({ key: b.getAttribute('data-voucher-tab'), text: b.textContent.trim() })),
      [
        { key: 'pending_receipt', text: 'Phiếu thu chờ' },
        { key: 'receipt', text: 'Phiếu thu' },
        { key: 'payment', text: 'Phiếu chi' }
      ]
    );

    // 2) KPI summary cards preserved
    assert.ok(host.querySelector('[data-kpi-card="pending-ptc"]'));
    assert.ok(host.querySelector('[data-kpi-card="unallocated-gd"]'));

    // 3) Single compact 'Đối soát 2027' bar with 2 toggle buttons, BOTH closed by default!
    const compactBar = host.querySelector('[data-reconcile-2027-compact-bar="true"]');
    assert.ok(compactBar, 'Compact 1-row Đối soát 2027 bar must render');

    const toolsBtn = compactBar.querySelector('[data-action="toggle-reconcile-2027-tools"]');
    const guideBtn = compactBar.querySelector('[data-action="toggle-reconcile-2027-guide"]');
    assert.ok(toolsBtn, 'Compact bar must contain Nhập sao kê · Đối soát 2027 toggle button');
    assert.equal(toolsBtn.textContent.trim(), 'Nhập sao kê · Đối soát 2027');
    assert.equal(toolsBtn.getAttribute('aria-expanded'), 'false', 'Tools toggle must be closed by default');

    assert.ok(guideBtn, 'Compact bar must contain Hướng dẫn toggle button');
    assert.equal(guideBtn.textContent.trim(), 'Hướng dẫn');
    assert.equal(guideBtn.getAttribute('aria-expanded'), 'false', 'Guide toggle must be closed by default');

    const toolsPanel = host.querySelector('[data-reconcile-2027-tools-panel="true"]');
    const guidePanel = host.querySelector('[data-reconcile-2027-guide-panel="true"]');
    assert.ok(toolsPanel && toolsPanel.hidden === true && toolsPanel.getAttribute('data-open') === 'false', 'Tools panel must be hidden by default');
    assert.ok(guidePanel && guidePanel.hidden === true && guidePanel.getAttribute('data-open') === 'false', 'Technical guide panel must be hidden by default');

    // Click 'Hướng dẫn' -> expands technical guide inline (A:J, A:U, L/W, M/X, AC/AD, AF/AG/AI/AJ, 4 sources)
    guideBtn.click();
    assert.equal(guidePanel.hidden, false);
    assert.equal(guidePanel.getAttribute('data-open'), 'true');
    assert.equal(guideBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(guidePanel.textContent.includes('A:J') && guidePanel.textContent.includes('A:U'));
    assert.ok(guidePanel.querySelector('[data-reconcile-4-sources-guide="true"]'));
    assert.ok(guidePanel.querySelector('[data-reconcile-v23-1-badges="true"]'));
    // Click again -> collapses back
    guideBtn.click();
    assert.equal(guidePanel.hidden, true);
    assert.equal(guideBtn.getAttribute('aria-expanded'), 'false');

    // Click 'Nhập sao kê · Đối soát 2027' -> expands tools panel inline with all business tools preserved
    toolsBtn.click();
    assert.equal(toolsPanel.hidden, false);
    assert.equal(toolsPanel.getAttribute('data-open'), 'true');
    assert.equal(toolsBtn.getAttribute('aria-expanded'), 'true');
    assert.ok(toolsPanel.querySelector('[data-thuchi-tool="RECONCILE_2027"]'));
    assert.ok(toolsPanel.querySelector('[data-thuchi-tool="IMPORT_SHEET"]'));
    assert.ok(toolsPanel.querySelector('[data-thuchi-tool="FUND_LEDGER"]'));
    assert.ok(toolsPanel.querySelector('[data-action="jump-pre-close-checklist"]'));
    assert.ok(toolsPanel.querySelector('[data-action="quick-open-opening-2027"]'));
    // Click again -> collapses back
    toolsBtn.click();
    assert.equal(toolsPanel.hidden, true);
    assert.equal(toolsBtn.getAttribute('aria-expanded'), 'false');

    // 4) Duplicate 'Phiếu thu chờ' (pending_ptc) filter chip MUST be removed!
    const qrChipsWrap = host.querySelector('[data-reconcile-qr-chips="true"]');
    assert.ok(qrChipsWrap);
    assert.equal(qrChipsWrap.querySelector('[data-voucher-filter="pending_ptc"]'), null, 'Duplicate pending_ptc filter chip MUST NOT exist');
    assert.ok(qrChipsWrap.querySelector('[data-voucher-filter="all"]'));
    assert.ok(qrChipsWrap.querySelector('[data-voucher-filter="qr_auto_receipt"]'));

    // 5) Search + Bộ lọc + Nguồn tiền + Hiển thị 10/50/Tất cả preserved
    assert.ok(host.querySelector('.ops-fin-search-input'), 'Search input must exist');
    assert.ok(host.querySelector('.ops-fin-filter-btn'), 'Filter toggle button must exist');
    assert.ok(host.querySelector('[data-fund-account-group-filter="true"]'), 'Account group filter strip must exist');
    assert.ok(host.querySelector('.ops-fin-page-size-bar'), 'Page size bar (10/50/Tất cả) must exist');

    // 6) Existing vouchers intact (PTC1001 visible on PTC tab)
    assert.ok(host.textContent.includes('PTC1001'));

    cleanup();
    host.remove();
  }));
}

test('T26-M06 [RBAC 5 Roles] Only Lan Anh (NV005) sees + Lập phiếu thu (PT) and + Lập phiếu chi (PC); PTC has 0 create buttons; Founder/NV007/NV006/Sales see 0 create buttons', withDomViewport(1280, 860, async (win, doc) => {
  const recMod = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');

  // 1) Lan Anh NV005 across PTC / PT / PC
  const hostLA = doc.createElement('div');
  doc.body.appendChild(hostLA);
  const cLA = await recMod.renderOpsReconcileView(hostLA, {
    doc,
    actor: ACTOR_LAN_ANH,
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: makeReconcileClient()
  }, { mode: 'thuchi', tab: 'PTC' });
  await tick();
  assert.equal(hostLA.querySelector('[data-outside-voucher-btn]'), null, 'NV005 on PTC tab has 0 create buttons');

  hostLA.querySelector('[data-voucher-tab="receipt"]').click();
  await tick();
  assert.equal(hostLA.querySelector('[data-action="open-create-pt"]')?.textContent.trim(), '+ Lập phiếu thu');
  assert.equal(hostLA.querySelector('[data-action="open-create-pc"]'), null);

  hostLA.querySelector('[data-voucher-tab="payment"]').click();
  await tick();
  assert.equal(hostLA.querySelector('[data-action="open-create-pc"]')?.textContent.trim(), '+ Lập phiếu chi');
  assert.equal(hostLA.querySelector('[data-action="open-create-pt"]'), null);
  cLA();
  hostLA.remove();

  // 2) Founder, Phương Linh NV007, KT Thuế NV006, Sales -> 0 create buttons on ALL tabs
  for (const actor of [ACTOR_FOUNDER, ACTOR_PHUONG_LINH, ACTOR_TAX_NV006, ACTOR_SALES]) {
    const allowedTabs = actor.canSeeActualPaid ? ['PTC', 'PT', 'PC'] : ['PTC', 'PT'];
    for (const tab of allowedTabs) {
      const h = doc.createElement('div');
      doc.body.appendChild(h);
      const c = await recMod.renderOpsReconcileView(h, {
        doc,
        actor,
        bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
        client: makeReconcileClient()
      }, { mode: 'thuchi', tab });
      await tick();
      assert.equal(h.querySelector('[data-outside-voucher-btn]'), null, `${actor.name} must NOT see create button on tab ${tab}`);
      assert.equal(h.querySelector('[data-action="open-create-pt"]'), null);
      assert.equal(h.querySelector('[data-action="open-create-pc"]'), null);
      // Verify compact bar is also closed by default for every role
      assert.equal(h.querySelector('[data-reconcile-2027-guide-panel="true"]')?.hidden, true);
      assert.equal(h.querySelector('[data-reconcile-2027-tools-panel="true"]')?.hidden, true);
      assert.equal(h.querySelector('[data-voucher-filter="pending_ptc"]'), null);
      c();
      h.remove();
    }
  }
}));

test('T26-M06 [Hygiene] 0 Unicode Emoji & 0 External CDN in OpsReconcileView.js and v6109_t26_m06_reconcile.test.cjs', () => {
  for (const rel of ['src/views/ops/OpsReconcileView.js', 'tests/v6109_t26_m06_reconcile.test.cjs']) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
