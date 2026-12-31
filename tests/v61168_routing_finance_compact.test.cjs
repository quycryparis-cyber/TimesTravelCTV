'use strict';

/**
 * Times Travel CTV v6.11.68 — Worker 5 (w1-v68-routing-finance)
 * Verification Suite:
 *   TC01 (Item 8): ADOS (ados@timestravel.vn) excluded from accountant_payment & isPaymentOnly,
 *                  ADOS -> SALES dashboard, AGM -> ACCOUNTANT_PAYMENT dashboard,
 *                  Sales/ADOS VAT clicks route directly to OpsInvoiceView.js (0 reconcile_2027 rewrite)
 *   TC02 (Item 6): AGM canOpenOpsWorkspace + direct Dashboard entry + Tai chinh default Cho chuyen,
 *                  AGM Bell -> finance/payment/pending_transfer + hydrated openPaymentVoucherDetailModal,
 *                  OpsOutsideVoucherModal Bell hydration (supplier/content/dueAt/fund/uncSent),
 *                  renderMau3TransferView tracking-only Da gui UNC checkbox,
 *                  OpsPaymentHubView deep-link auto-open PC modal
 *   TC03 (Item 7): Founder Bell label 'De nghi chi' (NEVER 'Binh luan') in both OpsWorkspaceApp & prompt4 Portal Bell
 *   TC04 (Item 6 & 11): Thu / Chi 4-cell KPI strip (Cho chuyen NEVER counts in Da chi xac nhan),
 *                       compact 2-row Bo loc popover overlay, compact Cong no header,
 *                       Desktop >= 1024px compact CSS rules & Zero-Emoji / Zero-CDN hygiene
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

const OWNED_OPS_AND_CSS_FILES = [
  'src/views/ops/OpsWorkspaceApp.js',
  'src/views/ops/OpsOutsideVoucherModal.js',
  'src/views/ops/OpsPaymentHubView.js',
  'src/views/ops/OpsReconcileView.js',
  'src/views/ops/OpsRoleDashboardV696View.js',
  'assets/ops-finance.css',
  'assets/ops-workspace.css',
  'tests/v61168_routing_finance_compact.test.cjs'
];

const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));

function withDom(fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1366, height: 768 });
    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    const prevEvent = globalThis.Event;
    const prevCustomEvent = globalThis.CustomEvent;
    globalThis.window = win;
    globalThis.document = win.document;
    globalThis.Event = win.Event;
    globalThis.CustomEvent = win.CustomEvent;
    try {
      await fn(win, win.document);
    } finally {
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      globalThis.Event = prevEvent;
      globalThis.CustomEvent = prevCustomEvent;
      try { win.close(); } catch (_) {}
    }
  };
}

// ============================================================================
// TC01: Item 8 — ADOS VAT Routing & Role Exclusion + AGM Role Dashboard
// ============================================================================
test('v6.11.68 [TC01] Item 8: ADOS excluded from accountant_payment, ADOS->SALES / AGM->ACCOUNTANT_PAYMENT dashboard, Sales/ADOS VAT routes directly to OpsInvoiceView', async () => {
  const wsMod = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const dashMod = await importEsm('src', 'views', 'ops', 'OpsRoleDashboardV696View.js');

  const adosActorDirty = {
    email: 'ados@timestravel.vn',
    staffRole: 'sales',
    role: 'sales',
    isPaymentAccountant: true,
    canManagePaymentUnc: true,
    accountingSubrole: 'accountant_payment',
    rbacSource: 'checkbox_76',
    permissions: { col_BL: true, ops_payment_only: true, canRequestVatInvoice: true }
  };

  assert.equal(wsMod.isAdosSalesActorUi(adosActorDirty), true);
  assert.equal(
    wsMod.resolveUiAccountingSubrole(adosActorDirty),
    '',
    'ados@timestravel.vn MUST NEVER be classified as accountant_payment'
  );
  assert.equal(
    dashMod.resolveV696DashboardRoleKey(adosActorDirty, 'accountant_payment'),
    dashMod.V696_DASHBOARD_ROLES.SALES,
    'ados@timestravel.vn MUST ALWAYS get SALES dashboard'
  );

  // AGM (agm.timestravel@gmail.com / role=agm / accountant_payment) ALWAYS gets ACCOUNTANT_PAYMENT dashboard
  const agmByEmail = { email: 'agm.timestravel@gmail.com', staffRole: 'agm', role: 'agm' };
  const agmByRole = { email: 'someone@timestravel.vn', staffRole: 'agm' };
  const agmBySubrole = { email: 'pl@timestravel.vn', staffRole: 'accountant_payment', isPaymentAccountant: true };
  assert.equal(wsMod.resolveUiAccountingSubrole(agmByEmail), 'accountant_payment');
  assert.equal(dashMod.resolveV696DashboardRoleKey(agmByEmail), dashMod.V696_DASHBOARD_ROLES.ACCOUNTANT_PAYMENT);
  assert.equal(dashMod.resolveV696DashboardRoleKey(agmByRole), dashMod.V696_DASHBOARD_ROLES.ACCOUNTANT_PAYMENT);
  assert.equal(dashMod.resolveV696DashboardRoleKey(agmBySubrole), dashMod.V696_DASHBOARD_ROLES.ACCOUNTANT_PAYMENT);

  // Sales/ADOS VAT clicks route directly to standalone OpsInvoiceView (NOT OpsFinanceHubView -> reconcile_2027)
  const dlSalesForm = wsMod.resolveFinanceDeepLink('invoices', { mode: 'sales_form', orderCode: 'TIMESBK0127' });
  const dlForceSales = wsMod.resolveFinanceDeepLink('invoices', { forceSalesForm: true, orderCode: 'TIMESBK0127' });
  const dlStandalone = wsMod.resolveFinanceDeepLink('vat', { standalone: true, orderCode: 'TIMESBK0127' });
  assert.equal(dlSalesForm.kind, 'standalone_subview');
  assert.equal(dlSalesForm.subTab, 'invoices');
  assert.equal(dlForceSales.kind, 'standalone_subview');
  assert.equal(dlForceSales.subTab, 'invoices');
  assert.equal(dlStandalone.kind, 'standalone_subview');
  assert.equal(dlStandalone.subTab, 'invoices');

  const wsSrc = readRepo('src/views/ops/OpsWorkspaceApp.js');
  assert.ok(wsSrc.includes("currentRouteParams?.mode === 'sales_form'"));
  assert.ok(wsSrc.includes('currentRouteParams?.forceSalesForm === true'));
  assert.ok(wsSrc.includes('currentRouteParams?.standalone === true'));
  assert.ok(wsSrc.includes('isAdosSalesActorUi(effectiveActor)'));
});

// ============================================================================
// TC02: Item 6 — AGM Dashboard Entry, Tai chinh -> Cho chuyen, Bell Hydration & Mau3 UNC
// ============================================================================
test('v6.11.68 [TC02] Item 6: AGM canOpenOpsWorkspace, Dashboard default, Tai chinh->Cho chuyen, Bell PC hydration, Mau3 Da gui UNC & PaymentHub deep-link', withDom(async (win, doc) => {
  const prompt4Src = readRepo('assets/prompt4.js');
  const wsSrc = readRepo('src/views/ops/OpsWorkspaceApp.js');
  const modalMod = await importEsm('src', 'views', 'ops', 'OpsOutsideVoucherModal.js');
  const payMod = await importEsm('src', 'views', 'ops', 'OpsPaymentHubView.js');

  // 1. prompt4.js canOpenOpsWorkspace includes agm & accountant_payment
  const canOpenIdx = prompt4Src.indexOf('const canOpenOpsWorkspace=');
  const canOpenBlock = prompt4Src.slice(canOpenIdx, canOpenIdx + 520);
  assert.ok(canOpenBlock.includes("'agm'"), 'canOpenOpsWorkspace must include agm');
  assert.ok(canOpenBlock.includes("'accountant_payment'"), 'canOpenOpsWorkspace must include accountant_payment');

  // 2. OpsWorkspaceApp.js: Pilot persona fallback -> dashboard; AGM Tai chinh -> payment/pending_transfer; AGM Bell -> navigate + modal
  assert.ok(wsSrc.includes("const fallbackRoute = accSub === 'accountant_tax' ? 'invoices' : 'dashboard';"));
  assert.ok(wsSrc.includes("currentRouteParams = { ...currentRouteParams, section: 'payment', subTab: 'pending_transfer' };"));
  assert.match(wsSrc, /section:\s*'payment',\s*subTab:\s*'pending_transfer',\s*voucherNo,/);

  // 3. CRITICAL FIX: openPaymentVoucherDetailModal hydrates partial Bell payload (even when amountVnd > 0!)
  let hydrateCalls = 0;
  const partialBellRecord = {
    voucherNo: 'PC0009',
    linkedPcVoucherNo: 'PC0009',
    proposalNo: 'DNC0009',
    dncNo: 'DNC0009',
    amountVnd: 2000,
    status: 'approved_pending_transfer'
    // Missing supplierName, content, dueAt, fundAccountGroup, uncSent!
  };
  const hydratedServerRow = {
    proposalNo: 'DNC0009',
    linkedPcVoucherNo: 'PC0009',
    voucherNo: 'PC0009',
    status: 'approved_pending_transfer',
    supplierName: 'Công ty Dịch vụ Du lịch Biển Xanh',
    content: 'Chi thưởng Tết đợt 1',
    dueAt: '2026-12-31T17:00',
    fundAccountGroup: 'PL_ACCOUNT',
    amountVnd: 2000,
    uncSent: true,
    approvedByName: 'Founder'
  };

  const handle = modalMod.openPaymentVoucherDetailModal({
    doc,
    actor: { email: 'agm.timestravel@gmail.com', staffRole: 'accountant_payment', isPaymentAccountant: true },
    client: {
      listDisbursementProposals: async () => {
        hydrateCalls += 1;
        return { ok: true, proposals: [hydratedServerRow] };
      },
      togglePcUncSent: async ({ uncSent }) => ({ ok: true, uncSent })
    }
  }, partialBellRecord);
  await tick(40);

  assert.equal(hydrateCalls, 1, 'Bell-opened PC modal MUST hydrate full record via listDisbursementProposals');
  const modalEl = doc.querySelector('[data-pc-detail-modal="true"]');
  assert.ok(modalEl);
  assert.ok(modalEl.textContent.includes('Công ty Dịch vụ Du lịch Biển Xanh'), 'Hydrated supplierName must render');
  assert.ok(modalEl.textContent.includes('Chi thưởng Tết đợt 1'), 'Hydrated content must render');
  assert.ok(modalEl.textContent.includes('TK PL'), 'Hydrated fundAccountGroup must render');
  const uncChk = modalEl.querySelector('[data-action="modal-pc-toggle-unc"]');
  assert.equal(uncChk.checked, true, 'Hydrated real uncSent=true checkbox state must render');
  handle.close();

  // 4. renderMau3TransferView includes tracking-only Da gui UNC checkbox
  const modalSrc = readRepo('src/views/ops/OpsOutsideVoucherModal.js');
  assert.ok(modalSrc.includes('data-mau3-unc-checkbox-wrap'));
  assert.ok(modalSrc.includes('data-action\', \'mau3-pc-toggle-unc'));

  // 5. OpsPaymentHubView deep-link auto-opens exact PC in Cho chuyen when navigated with params.voucherNo
  const payHost = doc.createElement('div');
  doc.body.appendChild(payHost);
  const cleanupPay = await payMod.mountOpsPaymentHubView(payHost, {
    doc,
    actor: {
      email: 'agm.timestravel@gmail.com',
      staffRole: 'accountant_payment',
      accountingSubrole: 'accountant_payment',
      isPaymentAccountant: true,
      canManagePaymentUnc: true
    },
    client: {
      listDisbursementProposals: async () => ({ ok: true, proposals: [hydratedServerRow], myProposals: [hydratedServerRow] }),
      listPaymentHub: async () => ({ ok: true, pendingTransfer: [], transferredWaitingStatement: [], reconciledOnStatement: [] })
    }
  }, { section: 'payment', subTab: 'pending_transfer', voucherNo: 'PC0009', proposalNo: 'DNC0009' });
  await tick(40);

  const deepLinkedModal = doc.querySelector('[data-pc-detail-modal="true"]');
  assert.ok(deepLinkedModal, 'OpsPaymentHubView must auto-open exact PC modal from deep-link params');
  assert.equal(deepLinkedModal.getAttribute('data-pc-modal-code'), 'PC0009');
  if (deepLinkedModal.parentNode) deepLinkedModal.parentNode.removeChild(deepLinkedModal);
  cleanupPay();
}));

// ============================================================================
// TC03: Item 7 — Founder Bell Label ('Đề nghị chi', NEVER 'Bình luận')
// ============================================================================
test('v6.11.68 [TC03] Item 7: OpsWorkspaceApp & prompt4 Portal Bell label disbursement_proposal_submitted as Đề nghị chi (zero Bình luận)', async () => {
  const wsMod = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const prompt4Src = readRepo('assets/prompt4.js');

  const submittedMeta = wsMod.getOpsNotificationTagMeta('disbursement_proposal_submitted');
  assert.equal(submittedMeta.label, 'Đề nghị chi');
  assert.notEqual(submittedMeta.label, 'Bình luận');

  const issuedMeta = wsMod.getOpsNotificationTagMeta('disbursement_pc_issued');
  assert.equal(issuedMeta.label, 'Phiếu chi chờ chuyển');
  assert.notEqual(issuedMeta.label, 'Bình luận');

  for (const k of ['disbursement_proposal_approved', 'disbursement_proposal_returned', 'disbursement_custom']) {
    const meta = wsMod.getOpsNotificationTagMeta(k);
    assert.notEqual(meta.label, 'Bình luận', `${k} must NEVER fall back to Bình luận`);
  }

  // Verify Portal Topbar Bell in assets/prompt4.js recognizes disbursement_* and preserves metadata
  assert.ok(prompt4Src.includes("kind==='disbursement_proposal_submitted'"));
  assert.ok(prompt4Src.includes("?'Đề nghị chi'"));
  assert.ok(prompt4Src.includes("kind==='disbursement_pc_issued'"));
  assert.ok(prompt4Src.includes("?'Phiếu chi chờ chuyển'"));
  assert.ok(prompt4Src.includes("proposalNo:String(n.proposalNo||n.proposalId||'')"));
  assert.ok(prompt4Src.includes("voucherNo:String(n.voucherNo||n.voucherId||'')"));
  assert.ok(prompt4Src.includes("amountVnd:Math.max(0,Math.round(Number(n.amountVnd??n.amount??0)||0))"));
  assert.ok(prompt4Src.includes("openDisbursementModal:'approval'"));
});

// ============================================================================
// TC04: Item 6 & 11 — Thu/Chi 4-KPI Separation, Floating Popover & Desktop Compact CSS
// ============================================================================
test('v6.11.68 [TC04] Item 6 & 11: Thu/Chi Cho chuyen NEVER counts in Da chi xac nhan, 4-cell KPI strip, overlay Bo loc popover, compact Cong no & Desktop CSS', withDom(async (win, doc) => {
  const recMod = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');

  const pcSamples = [
    {
      voucherNo: 'PC0001', voucherType: 'PC', status: 'approved_pending_transfer', disbursementStatus: 'unpaid',
      waitingBankStatement: true, amount: 2000, actualPaidVnd: 0, voucherDate: '2026-12-31',
      fundAccountGroup: 'COMPANY_BANK', supplierName: 'Chi nội bộ', reason: 'Chi thưởng Tết'
    },
    {
      voucherNo: 'PC0002', voucherType: 'PC', status: 'paid', disbursementStatus: 'paid',
      reconciled: true, amount: 5000000, actualPaidVnd: 5000000, voucherDate: '2026-12-31',
      statementDate: '2026-12-31', fundAccountGroup: 'COMPANY_BANK', supplierName: 'KS A', reason: 'Tiền phòng'
    },
    {
      voucherNo: 'PC0003', voucherType: 'PC', status: 'partial_paid', disbursementStatus: 'partial_paid',
      amount: 10000000, actualPaidVnd: 4000000, remainingToPayVnd: 6000000, voucherDate: '2026-12-31',
      fundAccountGroup: 'PL_ACCOUNT', supplierName: 'KS B', reason: 'Chi một phần'
    }
  ];

  // Pure helper assertion: Chờ chuyển (2,000 + 6,000,000) vs Đã chi xác nhận (5,000,000 + 4,000,000)
  const kpis = recMod.computeThuChiPcSummaryKpis(pcSamples);
  assert.equal(kpis.pendingTransferAmount, 6002000, 'Chờ chuyển must include PC0001 (2,000) + remaining PC0003 (6,000,000)');
  assert.equal(kpis.confirmedPaidAmount, 9000000, 'Đã chi xác nhận must include ONLY PC0002 (5,000,000) + paid part of PC0003 (4,000,000)');

  // Only Chờ chuyển PC (mirrors 02-Thu-chi-desktop-gon.png: 2,000đ in Chờ chuyển, 0đ in Đã chi xác nhận!)
  const onlyPendingKpis = recMod.computeThuChiPcSummaryKpis([pcSamples[0]]);
  assert.equal(onlyPendingKpis.pendingTransferAmount, 2000);
  assert.equal(onlyPendingKpis.confirmedPaidAmount, 0, 'Chờ chuyển PC MUST NEVER count in Đã chi xác nhận');

  // Rendered Thu / Chi DOM checks
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const cleanup = await recMod.renderOpsReconcileView(host, {
    doc,
    actor: {
      email: 'book.timestravel@gmail.com',
      isSuperAdmin: true,
      canSeeActualPaid: true,
      canMutateFinanceVouchers: true
    },
    bootstrap: { config: { activeDataEnv: 'live' } },
    client: {
      listVouchers: async () => ({ vouchers: [pcSamples[0]] }),
      listBankTransactions: async () => ({ transactions: [] }),
      listOrders: async () => ({ orders: [] }),
      listFundLedgers: async () => ({ ledgers: [] }),
      listReconcileReviewQueue: async () => ({ items: [] }),
      getQrStaffPointsSummary: async () => ({ rows: [], totals: { qrPointsTotal: 0 } })
    }
  }, { mode: 'thuchi', tab: 'PC' });
  await tick(35);

  const strip = host.querySelector('[data-vch-kpi-strip="4"]');
  assert.ok(strip, 'Must render 4-cell KPI strip');
  assert.equal(strip.querySelector('[data-kpi-card="pending-transfer-pc"]').getAttribute('data-kpi-amount'), '2000');
  assert.equal(strip.querySelector('[data-kpi-card="confirmed-paid-pc"]').getAttribute('data-kpi-amount'), '0');
  assert.ok(strip.querySelector('[data-kpi-card="pending-transfer-pc"]').textContent.includes('2,000đ'));
  assert.ok(strip.querySelector('[data-kpi-card="confirmed-paid-pc"]').textContent.includes('0đ'));

  // Clicking Bộ lọc opens floating 2-row popover inside filter anchor (NO Nâng cao button)
  const filtBtn = host.querySelector('[data-action="toggle-vch-filter-popover"]');
  assert.ok(filtBtn);
  filtBtn.click();
  await tick();
  const popover = host.querySelector('[data-vch-filter-popover="true"]');
  assert.ok(popover, 'Bộ lọc popover must open');
  assert.equal(/Nâng cao/i.test(host.textContent), false, 'Must NOT render Nâng cao button');

  cleanup();

  // Rendered Công nợ compact header check
  const cleanupDebt = await recMod.renderOpsReconcileView(host, {
    doc,
    actor: { email: 'book.timestravel@gmail.com', isSuperAdmin: true, canSeeActualPaid: true },
    client: {
      listVouchers: async () => ({ vouchers: [] }),
      listBankTransactions: async () => ({ transactions: [] }),
      listOrders: async () => ({ orders: [] }),
      listFundLedgers: async () => ({ ledgers: [] }),
      listReconcileReviewQueue: async () => ({ items: [] }),
      getQrStaffPointsSummary: async () => ({ rows: [], totals: { qrPointsTotal: 0 } })
    }
  }, { mode: 'congno' });
  await tick(30);
  assert.ok(host.querySelector('[data-congno-compact-header="true"]'), 'Công nợ must render compact desktop header');
  cleanupDebt();

  // Desktop >= 1024px CSS verification
  const finCss = readRepo('assets/ops-finance.css');
  const wsCss = readRepo('assets/ops-workspace.css');
  assert.ok(wsCss.includes('padding: 10px 18px 18px;'), 'ops-workspace.css must tighten desktop ops-main padding');
  assert.ok(wsCss.includes('max-width: 1360px;'), 'ops-workspace.css must enforce 1360px view-host width on desktop');
  assert.ok(finCss.includes('.ops-fin-unified-bar'), 'ops-finance.css must tighten ops-fin-unified-bar on desktop');
  assert.ok(finCss.includes('.ops-vch-bar-month'), 'ops-finance.css must constrain month picker ~150px');
  assert.ok(finCss.includes('position: absolute;'), 'ops-finance.css must float filter popover overlay on desktop');
  assert.ok(finCss.includes('.ops-vch-kpi-strip-4'), 'ops-finance.css must style 4-cell KPI strip');
  assert.ok(finCss.includes(".ops-vch-btn-statement::after"), 'ops-finance.css must display 2027 suffix on desktop');

  // Zero-Emoji & Zero-CDN Hygiene Gate across all Ops & CSS owned files
  for (const rel of OWNED_OPS_AND_CSS_FILES) {
    const src = readRepo(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
}));
