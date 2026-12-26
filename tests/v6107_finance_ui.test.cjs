'use strict';

/**
 * v6.10.7 (Thẻ 25 Đợt 2 — #4 / T25-M04)
 * Real Happy DOM verification for:
 *   1. Unified 3-tab horizontal voucher bar on Đối soát (Phiếu thu chờ | Phiếu thu | Phiếu chi)
 *      with NO 'Theo đơn hàng' tab, NO 3-dot create menu, NO create button on Phiếu thu chờ,
 *      and right-corner '+ Lập phiếu thu' / '+ Lập phiếu chi' ONLY for NV005 Lan Anh.
 *   2. Outside-order PC 2-layer status (Duyệt + Chi) + Ngày thu/chi vs read-only Ngày chứng từ (Chờ sao kê)
 *      + Strict RBAC buttons: Founder (Duyệt chi / Từ chối), NV007 (Xác nhận đã chuyển + UNC),
 *      NV005 (Lập phiếu), NV006 / Sales / Manager (none).
 *   3. Unified sidecar OpsOutsideVoucherModal.js shared 100% between Dashboard & Đối soát:
 *      5 sources incl. Bù trừ Quỹ/Công nợ NCC note, 30 categories 2027, post-save stays on current
 *      screen showing voucher code + status + Sao chép mã ('Đã sao chép') + Đóng.
 *   4. Dashboard (OpsRoleDashboardV696View & OpsDashboardView Smart) + OpsFinanceHubView integration.
 *   5. Hygiene & Isolation: 0 Unicode Emoji, 0 external CDN, 0 CTV bundle static imports.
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
  name: 'An Sales',
  staffId: 'NV001',
  staffRole: 'sales',
  isSales: true,
  branchCode: 'VPĐN',
  canCreateOutsideVoucher: false,
  canApprovePaymentVoucher: false,
  canDisburseApprovedPayment: false,
  canSeeActualPaid: false
};

const ACTOR_MANAGER = {
  email: 'mgr@timestravel.vn',
  name: 'Quản lý',
  staffRole: 'manager',
  isManager: true,
  branchCode: 'VPHN',
  canCreateOutsideVoucher: false,
  canApprovePaymentVoucher: false,
  canDisburseApprovedPayment: false,
  canSeeActualPaid: true
};

function withDom(fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 860 });
    const copiedTexts = [];
    Object.defineProperty(win.navigator, 'clipboard', {
      value: {
        writeText: async (txt) => { copiedTexts.push(String(txt)); }
      },
      configurable: true
    });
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
      await fn(win, win.document, copiedTexts);
    } finally {
      for (const k of keys) {
        if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
        else delete globalThis[k];
      }
      try { await win.happyDOM.close(); } catch (_) {}
    }
  };
}

function makeBaseReconcileClient(vouchers = [], hooks = {}) {
  return {
    listVouchers: async () => ({ vouchers }),
    listBankTransactions: async () => ({ transactions: [] }),
    listOrders: async () => ({ orders: [] }),
    listFundLedgers: async () => ({ ledgers: [] }),
    listReconcileReviewQueue: async () => ({ items: [] }),
    createVoucher: hooks.createVoucher || (async (p) => ({
      ok: true,
      voucherNo: p.voucherType === 'PC' ? 'PC1001' : 'PT1001',
      voucher: {
        ...p,
        voucherNo: p.voucherType === 'PC' ? 'PC1001' : 'PT1001',
        approvalStatus: p.voucherType === 'PC' ? 'pending_approval' : 'approved',
        disbursementStatus: p.voucherType === 'PC' ? 'unpaid' : '',
        statementDate: ''
      }
    })),
    approvePaymentVoucher: hooks.approvePaymentVoucher || (async () => ({ ok: true })),
    markPcTransferred: hooks.markPcTransferred || (async () => ({ ok: true }))
  };
}

test('v6.10.7 [TC01] Đối soát 3-tab horizontal layout: Phiếu thu chờ (0 nút lập) | Phiếu thu (+ Lập PT NV005) | Phiếu chi (+ Lập PC NV005), 0 Theo đơn hàng, 0 menu 3 chấm', withDom(async (win, doc) => {
  const recMod = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');

  // 1) Mount as Lan Anh NV005 on PTC tab
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const cleanup = await recMod.renderOpsReconcileView(host, {
    doc,
    actor: ACTOR_LAN_ANH,
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: makeBaseReconcileClient([])
  }, { mode: 'thuchi', tab: 'PTC' });
  await tick();

  const tabRow = host.querySelector('[data-voucher-tabs-row="true"]');
  assert.ok(tabRow, 'Horizontal 3-tab row wrapper must exist');
  const tabs = Array.from(tabRow.querySelectorAll('[data-voucher-tab]'));
  assert.equal(tabs.length, 3, 'Must render exactly 3 horizontal voucher tabs');
  assert.deepEqual(
    tabs.map((b) => ({ key: b.getAttribute('data-voucher-tab'), text: b.textContent.trim() })),
    [
      { key: 'pending_receipt', text: 'Phiếu thu chờ' },
      { key: 'receipt', text: 'Phiếu thu' },
      { key: 'payment', text: 'Phiếu chi' }
    ]
  );

  // NO 'Theo đơn hàng' tab & NO old 3-dot dropdown / generic create button
  assert.equal(host.textContent.includes('Theo đơn hàng'), false, 'Must NOT render Theo đơn hàng tab');
  assert.equal(host.querySelector('[data-action="open-create-ptc"]'), null, 'Phiếu thu chờ must NEVER have a create button');
  assert.equal(host.querySelector('[data-action="open-create-voucher"]'), null, 'Must NOT have generic create button or 3-dot create menu');
  assert.equal(host.querySelector('[data-outside-voucher-btn]'), null, 'PTC tab must show 0 create buttons');

  // Switch to Phiếu thu (PT): '+ Lập phiếu thu' appears at right corner for NV005
  tabRow.querySelector('[data-voucher-tab="receipt"]').click();
  await tick();
  const ptBtn = host.querySelector('[data-voucher-tab-action="true"] [data-action="open-create-pt"]');
  assert.ok(ptBtn, 'PT tab must show + Lập phiếu thu button at right corner for NV005');
  assert.equal(ptBtn.textContent.trim(), '+ Lập phiếu thu');
  assert.equal(host.querySelector('[data-action="open-create-pc"]'), null);

  // Switch to Phiếu chi (PC): '+ Lập phiếu chi' appears at right corner for NV005
  host.querySelector('[data-voucher-tab="payment"]').click();
  await tick();
  const pcBtn = host.querySelector('[data-voucher-tab-action="true"] [data-action="open-create-pc"]');
  assert.ok(pcBtn, 'PC tab must show + Lập phiếu chi button at right corner for NV005');
  assert.equal(pcBtn.textContent.trim(), '+ Lập phiếu chi');
  assert.equal(host.querySelector('[data-action="open-create-pt"]'), null);
  cleanup();

  // 2) Founder, NV007, NV006, Sales, Manager NEVER see '+ Lập phiếu thu' or '+ Lập phiếu chi'
  for (const actor of [ACTOR_FOUNDER, ACTOR_PHUONG_LINH, ACTOR_TAX_NV006, ACTOR_SALES, ACTOR_MANAGER]) {
    for (const tab of ['PT', 'PC']) {
      const h2 = doc.createElement('div');
      doc.body.appendChild(h2);
      const c2 = await recMod.renderOpsReconcileView(h2, {
        doc,
        actor,
        bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
        client: makeBaseReconcileClient([])
      }, { mode: 'thuchi', tab });
      await tick();
      assert.equal(h2.querySelector('[data-outside-voucher-btn]'), null, `${actor.name} must NEVER see create button on tab ${tab}`);
      assert.equal(h2.querySelector('[data-action="open-create-pt"]'), null);
      assert.equal(h2.querySelector('[data-action="open-create-pc"]'), null);
      c2();
      h2.remove();
    }
  }
}));

test('v6.10.7 [TC02] Outside-order PC 2-layer status + strict RBAC buttons (Founder approves, NV007 disburses, NV005 creates, NV006/Sales none)', withDom(async (win, doc) => {
  const recMod = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
  const modalMod = await importEsm('src', 'views', 'ops', 'OpsOutsideVoucherModal.js');

  // RBAC helper backward-compat checks (never loosen NV006/NV007/Founder/Sales/Manager/PilotPersona)
  assert.equal(modalMod.canActorCreateOutsideVoucherUi({ staffId: 'NV005', staffRole: 'accountant' }), true);
  assert.equal(modalMod.canActorCreateOutsideVoucherUi({ email: 'dieuhanh.timestravel@gmail.com', dataEnv: 'pilot' }), true);
  assert.equal(modalMod.canActorCreateOutsideVoucherUi({ email: 'dieuhanh.timestravel@gmail.com', dataEnv: 'live' }), false);
  assert.equal(modalMod.canActorCreateOutsideVoucherUi({ staffId: 'NV007', isPaymentAccountant: true, canCreateOutsideVoucher: true }), false);
  assert.equal(modalMod.canActorCreateOutsideVoucherUi({ staffId: 'NV006', isTaxAccountant: true, canCreateOutsideVoucher: true }), false);
  assert.equal(modalMod.canActorCreateOutsideVoucherUi({ isSuperAdmin: true, canCreateOutsideVoucher: true }), false);
  assert.equal(modalMod.canActorCreateOutsideVoucherUi({ staffRole: 'sales', canCreateOutsideVoucher: true }), false);
  assert.equal(modalMod.canActorCreateOutsideVoucherUi({ staffId: 'NV005', pilotPersonaActive: 'accountant' }), false);

  assert.equal(modalMod.canActorApprovePaymentVoucherUi(ACTOR_FOUNDER), true);
  assert.equal(modalMod.canActorApprovePaymentVoucherUi(ACTOR_LAN_ANH), false);
  assert.equal(modalMod.canActorApprovePaymentVoucherUi(ACTOR_PHUONG_LINH), false);
  assert.equal(modalMod.canActorApprovePaymentVoucherUi(ACTOR_SALES), false);

  assert.equal(modalMod.canActorDisburseApprovedPaymentUi(ACTOR_PHUONG_LINH), true);
  assert.equal(modalMod.canActorDisburseApprovedPaymentUi(ACTOR_FOUNDER), false);
  assert.equal(modalMod.canActorDisburseApprovedPaymentUi(ACTOR_LAN_ANH), false);
  assert.equal(modalMod.canActorDisburseApprovedPaymentUi(ACTOR_TAX_NV006), false);

  const samplePcs = [
    {
      voucherNo: 'PC1001',
      voucherType: 'PC',
      isOutsideOrder: true,
      orderCode: '',
      amount: 3500000,
      accountGroup: 'COMPANY_BANK',
      category30: 'MARKETING',
      partyName: 'Meta Ads VN',
      voucherDate: '2027-01-10',
      statementDate: '',
      approvalStatus: 'pending_approval',
      disbursementStatus: 'unpaid',
      reason: 'Chạy quảng cáo tháng 1'
    },
    {
      voucherNo: 'PC1002',
      voucherType: 'PC',
      isOutsideOrder: true,
      orderCode: '',
      amount: 4200000,
      accountGroup: 'PL_ACCOUNT',
      category30: 'THUE_VAN_PHONG',
      partyName: 'Tòa nhà VPHN',
      voucherDate: '2027-01-11',
      statementDate: '',
      approvalStatus: 'approved_waiting_payment',
      disbursementStatus: 'unpaid',
      reason: 'Tiền điện nước văn phòng'
    },
    {
      voucherNo: 'PC1003',
      voucherType: 'PC',
      isOutsideOrder: true,
      orderCode: '',
      amount: 2100000,
      accountGroup: 'COMPANY_BANK',
      category30: 'VAN_PHONG_DICH_VU',
      partyName: 'VNPT',
      voucherDate: '2027-01-08',
      statementDate: '2027-01-09',
      approvalStatus: 'approved_waiting_payment',
      disbursementStatus: 'transferred_waiting_statement',
      reason: 'Cước internet'
    }
  ];

  // 1) Founder view on PC tab: sees 2-layer statuses + Duyệt chi / Từ chối ONLY on PC1001, 0 create, 0 disburse
  const approveCalls = [];
  const hostF = doc.createElement('div');
  doc.body.appendChild(hostF);
  const cF = await recMod.renderOpsReconcileView(hostF, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: makeBaseReconcileClient(samplePcs, {
      approvePaymentVoucher: async (p) => { approveCalls.push(p); return { ok: true }; }
    })
  }, { mode: 'thuchi', tab: 'PC' });
  await tick();

  const card1 = hostF.querySelector('[data-voucher-no="PC1001"]');
  assert.ok(card1);
  assert.equal(card1.querySelector('[data-pc-approval-status="pending_approval"]').textContent.trim(), 'Chờ Founder duyệt');
  assert.equal(card1.querySelector('[data-pc-disbursement-status="unpaid"]').textContent.trim(), 'Chưa chuyển tiền');
  assert.ok(card1.querySelector('[data-voucher-date="true"]').textContent.includes('10/01/2027'));
  assert.ok(card1.querySelector('[data-voucher-statement-date="true"]').textContent.includes('Chờ sao kê'));
  assert.ok(card1.querySelector('[data-action="approve-outside-pc"]'), 'Founder sees Duyệt chi on pending_approval PC1001');
  assert.ok(card1.querySelector('[data-action="reject-outside-pc"]'), 'Founder sees Từ chối on pending_approval PC1001');
  assert.equal(card1.querySelector('[data-action="mark-pc-transferred"]'), null, 'Founder must NOT see disburse button');

  const card2 = hostF.querySelector('[data-voucher-no="PC1002"]');
  assert.equal(card2.querySelector('[data-pc-approval-status="approved_waiting_payment"]').textContent.trim(), 'Chờ thanh toán');
  assert.equal(card2.querySelector('[data-action="approve-outside-pc"]'), null, 'Already approved PC1002 has no Duyệt chi button');
  assert.equal(card2.querySelector('[data-action="mark-pc-transferred"]'), null, 'Founder cannot disburse PC1002');

  const card3 = hostF.querySelector('[data-voucher-no="PC1003"]');
  assert.equal(card3.querySelector('[data-pc-disbursement-status="transferred_waiting_statement"]').textContent.trim(), 'Đã chuyển – chờ sao kê');
  assert.ok(card3.querySelector('[data-voucher-statement-date="true"]').textContent.includes('09/01/2027'));

  // Trigger Founder approval modal & submit
  card1.querySelector('[data-action="approve-outside-pc"]').click();
  await tick();
  const apprModal = doc.querySelector('[data-outside-pc-approval-modal="true"]');
  assert.ok(apprModal);
  apprModal.querySelector('[data-field="approvalNote"]').value = 'Đồng ý duyệt chi';
  apprModal.querySelector('form').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  assert.equal(approveCalls.length, 1);
  assert.equal(approveCalls[0].voucherNo, 'PC1001');
  assert.equal(approveCalls[0].decision, 'approve');
  cF();
  hostF.remove();

  // 2) NV007 Phương Linh view on PC tab: sees 'Xác nhận đã chuyển + UNC' ONLY on PC1002, 0 Duyệt chi, 0 + Lập phiếu
  const disburseCalls = [];
  const hostP = doc.createElement('div');
  doc.body.appendChild(hostP);
  const cP = await recMod.renderOpsReconcileView(hostP, {
    doc,
    actor: ACTOR_PHUONG_LINH,
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: makeBaseReconcileClient(samplePcs, {
      markPcTransferred: async (p) => { disburseCalls.push(p); return { ok: true }; }
    })
  }, { mode: 'thuchi', tab: 'PC' });
  await tick();

  assert.equal(hostP.querySelector('[data-outside-voucher-btn]'), null, 'NV007 sees 0 create voucher buttons');
  assert.equal(hostP.querySelector('[data-action="approve-outside-pc"]'), null, 'NV007 sees 0 Duyệt chi buttons');
  assert.equal(hostP.querySelector('[data-voucher-no="PC1001"] [data-action="mark-pc-transferred"]'), null, 'NV007 cannot disburse unapproved PC1001');
  const disbBtn = hostP.querySelector('[data-voucher-no="PC1002"] [data-action="mark-pc-transferred"]');
  assert.ok(disbBtn, 'NV007 sees Xác nhận đã chuyển + UNC on approved unpaid PC1002');
  assert.equal(hostP.querySelector('[data-voucher-no="PC1003"] [data-action="mark-pc-transferred"]'), null, 'Already transferred PC1003 has no disburse button');

  disbBtn.click();
  await tick();
  const disbModal = doc.querySelector('[data-disburse-pc-modal="true"]');
  assert.ok(disbModal);
  disbModal.querySelector('[data-field="uncRef"]').value = 'UNC-20270111-01';
  disbModal.querySelector('form').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  assert.equal(disburseCalls.length, 1);
  assert.equal(disburseCalls[0].voucherNo, 'PC1002');
  assert.equal(disburseCalls[0].uncRef, 'UNC-20270111-01');
  cP();
  hostP.remove();

  // 3) NV005 Lan Anh sees 0 Duyệt chi & 0 Xác nhận đã chuyển + UNC
  const hostL = doc.createElement('div');
  doc.body.appendChild(hostL);
  const cL = await recMod.renderOpsReconcileView(hostL, {
    doc,
    actor: ACTOR_LAN_ANH,
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: makeBaseReconcileClient(samplePcs)
  }, { mode: 'thuchi', tab: 'PC' });
  await tick();
  assert.equal(hostL.querySelector('[data-action="approve-outside-pc"]'), null);
  assert.equal(hostL.querySelector('[data-action="mark-pc-transferred"]'), null);
  cL();
  hostL.remove();
}));

test('v6.10.7 [TC03] Shared OpsOutsideVoucherModal: form fields, SUPPLIER_FUND_OFFSET note, read-only Chờ sao kê, post-save stays on screen + copy feedback + block non-NV005', withDom(async (win, doc, copiedTexts) => {
  const modalMod = await importEsm('src', 'views', 'ops', 'OpsOutsideVoucherModal.js');

  // 1) Pure HTML helpers check
  const formHtml = modalMod.buildOutsideVoucherFormHtml({ voucherType: 'PC', selectedAccountGroup: 'SUPPLIER_FUND_OFFSET' });
  assert.ok(formHtml.includes('Chờ sao kê'));
  assert.ok(formHtml.includes('data-readonly-statement-date="true"'));
  assert.ok(formHtml.includes('Chỉ phân bổ giá vốn, không tạo dòng tiền ngân hàng'));
  assert.ok(formHtml.includes('TK Công ty') && formHtml.includes('TK PL') && formHtml.includes('TK NTS') && formHtml.includes('Nguồn khác'));

  const savedHtml = modalMod.buildOutsideVoucherSavedHtml({
    voucherNo: 'PC1009',
    voucherType: 'PC',
    amount: 5000000,
    approvalStatus: 'pending_approval',
    disbursementStatus: 'unpaid',
    voucherDate: '2027-01-12',
    statementDate: ''
  });
  assert.ok(savedHtml.includes('PC1009'));
  assert.ok(savedHtml.includes('Chờ Founder duyệt'));
  assert.ok(savedHtml.includes('Chờ sao kê'));
  assert.ok(savedHtml.includes('Sao chép mã'));

  // 2) Unauthorized roles blocked from opening modal
  for (const unauth of [ACTOR_FOUNDER, ACTOR_PHUONG_LINH, ACTOR_TAX_NV006, ACTOR_SALES, ACTOR_MANAGER]) {
    const res = modalMod.openOutsideVoucherModal({ voucherType: 'PT', actor: unauth, doc });
    assert.equal(res.ok, false);
    assert.equal(res.blocked, true);
    assert.equal(res.error, 'OUTSIDE_VOUCHER_CREATOR_FORBIDDEN');
    assert.equal(doc.querySelector('[data-outside-voucher-modal="true"]'), null);
  }

  // 3) Authorized NV005 opens PC modal, selects SUPPLIER_FUND_OFFSET, saves -> stays on screen with PC1005 + copy + close
  const createPayloads = [];
  let savedCallbackCount = 0;
  const handle = modalMod.openOutsideVoucherModal({
    voucherType: 'PC',
    actor: ACTOR_LAN_ANH,
    doc,
    client: {
      createVoucher: async (p) => {
        createPayloads.push(p);
        return {
          ok: true,
          voucherNo: 'PC1005',
          voucher: {
            ...p,
            voucherNo: 'PC1005',
            approvalStatus: 'pending_approval',
            disbursementStatus: 'unpaid',
            statementDate: ''
          }
        };
      }
    },
    onSaved: () => { savedCallbackCount += 1; }
  });
  assert.equal(handle.ok, true);

  const modal = doc.querySelector('[data-outside-voucher-modal="true"]');
  assert.ok(modal);

  // Ngày chứng từ is strictly read-only & disabled = 'Chờ sao kê'
  const stmtInp = modal.querySelector('[data-field="statementDate"]');
  assert.equal(stmtInp.value, 'Chờ sao kê');
  assert.equal(stmtInp.readOnly, true);
  assert.equal(stmtInp.disabled, true);

  // Select Bù trừ Quỹ/Công nợ NCC -> reveals note
  const accSel = modal.querySelector('[data-field="accountGroup"]');
  const offsetNote = modal.querySelector('[data-offset-source-note="true"]');
  assert.equal(offsetNote.hidden, true);
  accSel.value = 'SUPPLIER_FUND_OFFSET';
  accSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  assert.equal(offsetNote.hidden, false);
  assert.ok(offsetNote.textContent.includes('Chỉ phân bổ giá vốn, không tạo dòng tiền ngân hàng'));

  // Fill form and submit
  modal.querySelector('[data-field="amount"]').value = '6.500.000';
  modal.querySelector('[data-field="category30"]').value = 'THANH_TOAN_NCC';
  modal.querySelector('[data-field="partyName"]').value = 'NCC Flamingo';
  modal.querySelector('[data-field="voucherDate"]').value = '2027-01-15';
  modal.querySelector('[data-field="reason"]').value = 'Bù trừ quỹ đặt phòng đoàn';
  modal.querySelector('form').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await tick();

  assert.equal(createPayloads.length, 1);
  assert.equal(createPayloads[0].voucherType, 'PC');
  assert.equal(createPayloads[0].amount, 6500000);
  assert.equal(createPayloads[0].accountGroup, 'SUPPLIER_FUND_OFFSET');
  assert.equal(createPayloads[0].isCostAllocationOnly, true);
  assert.equal(createPayloads[0].createsBankCashflow, false);
  assert.equal(createPayloads[0].isOutsideOrder, true);
  assert.equal(createPayloads[0].statementDate, '');
  assert.ok(createPayloads[0].clientRequestId);
  assert.equal(savedCallbackCount, 1);

  // Modal remains open in saved state showing PC1005, Chờ Founder duyệt, Sao chép mã & Đóng
  const savedBox = doc.querySelector('[data-outside-voucher-saved="true"]');
  assert.ok(savedBox, 'Modal must stay open in saved state without navigating away');
  assert.equal(savedBox.querySelector('[data-created-voucher-no="PC1005"]').textContent.trim(), 'PC1005');
  assert.ok(savedBox.textContent.includes('Chờ Founder duyệt'));
  assert.ok(savedBox.querySelector('[data-saved-statement-date="true"]').textContent.includes('Chờ sao kê'));

  // Click Sao chép mã -> copies PC1005 and displays 'Đã sao chép'
  savedBox.querySelector('[data-action="copy-voucher-no"]').click();
  await tick();
  assert.deepEqual(copiedTexts, ['PC1005']);
  const fb = savedBox.querySelector('[data-copy-feedback="true"]');
  assert.equal(fb.hidden, false);
  assert.equal(fb.textContent.trim(), 'Đã sao chép');

  // Click Đóng -> closes modal
  savedBox.querySelector('[data-action="close-outside-voucher-modal"]').click();
  assert.equal(doc.querySelector('[data-outside-voucher-modal="true"]'), null);
}));

test('v6.10.7 [TC04] Dashboard (5-Role + Smart fallback) & FinanceHub: + Lập phiếu thu/chi ONLY for NV005, unified modal, stays on Dashboard after save', withDom(async (win, doc, copiedTexts) => {
  const dashMod = await importEsm('src', 'views', 'ops', 'OpsDashboardView.js');
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');

  const dashCalls = [];
  const navCalls = [];
  const createdFromDash = [];

  // 1) NV005 Lan Anh on 5-Role Dashboard sees + Lập phiếu thu & + Lập phiếu chi AND keeps 8 shortcuts
  const hostNv005 = doc.createElement('div');
  doc.body.appendChild(hostNv005);
  const cNv005 = await dashMod.renderOpsDashboardView(hostNv005, {
    doc,
    actor: ACTOR_LAN_ANH,
    bootstrap: { config: { activeDataEnv: 'pilot' } },
    client: {
      getRoleDashboardV696: async (req) => {
        dashCalls.push(req);
        return {
          ok: true,
          roleKey: 'accountant_general',
          ym: '2027-01',
          financialOverview: { totalReceivable: 0, confirmedReceived: 0, remainingReceivable: 0, remainingPayable: 0, projectedProfit: 0, realizedProfit: 0 },
          costAndProfit: { operatingExpense: 0, realizedProfitAfterOpEx: 0, missingNetOrdersCount: 0, unallocatedCount: 0 },
          debts: { customerReceivable: 0, supplierPayable: 0, staffAdvance: 0, hasDirectorDebtBook: true },
          periodEndTasks: { pendingReconcileReceipts: 0, unallocatedItems: 0, missingNetOrders: 0, pendingCommissionApproval: 0, unclassifiedExpenses: 0 }
        };
      },
      createVoucher: async (p) => {
        createdFromDash.push(p);
        return { ok: true, voucherNo: 'PT1008', voucher: { ...p, voucherNo: 'PT1008', statementDate: '' } };
      }
    },
    onNavigate: (r, p) => navCalls.push({ r, p })
  });
  await tick(50);

  assert.equal(hostNv005.querySelectorAll('[data-v696-shortcut]').length, 8, 'NV005 keeps exact 8 role shortcuts');
  const quickPt = hostNv005.querySelector('[data-outside-voucher-quick-actions="true"] [data-action="open-outside-voucher-pt"]');
  const quickPc = hostNv005.querySelector('[data-outside-voucher-quick-actions="true"] [data-action="open-outside-voucher-pc"]');
  assert.ok(quickPt && quickPt.textContent.trim() === '+ Lập phiếu thu');
  assert.ok(quickPc && quickPc.textContent.trim() === '+ Lập phiếu chi');

  // Click + Lập phiếu thu from Dashboard -> opens shared modal, saves PT1008, stays on Dashboard (0 navigation!)
  quickPt.click();
  await tick();
  const modal = doc.querySelector('[data-outside-voucher-modal="true"]');
  assert.ok(modal, 'Dashboard quick button opens shared OpsOutsideVoucherModal');
  modal.querySelector('[data-field="amount"]').value = '1.250.000';
  modal.querySelector('[data-field="category30"]').value = 'LAI_NGAN_HANG';
  modal.querySelector('[data-field="partyName"]').value = 'MB Bank';
  modal.querySelector('[data-field="reason"]').value = 'Lãi tiền gửi tháng 1';
  modal.querySelector('form').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await tick();

  assert.equal(createdFromDash.length, 1);
  assert.equal(navCalls.length, 0, 'Saving from Dashboard must NOT navigate away');
  assert.ok(doc.querySelector('[data-outside-voucher-saved="true"] [data-created-voucher-no="PT1008"]'));
  doc.querySelector('[data-action="copy-voucher-no"]').click();
  await tick();
  assert.equal(copiedTexts[copiedTexts.length - 1], 'PT1008');
  doc.querySelector('[data-action="close-outside-voucher-modal"]').click();
  cNv005();
  hostNv005.remove();

  // 2) Founder, NV007, NV006, Sales, Manager on 5-Role Dashboard see ZERO outside-voucher buttons
  for (const [actor, roleKey] of [
    [ACTOR_FOUNDER, 'founder'],
    [ACTOR_PHUONG_LINH, 'accountant_payment'],
    [ACTOR_TAX_NV006, 'accountant_tax'],
    [ACTOR_SALES, 'sales'],
    [ACTOR_MANAGER, 'manager']
  ]) {
    const h = doc.createElement('div');
    doc.body.appendChild(h);
    const c = await dashMod.renderOpsDashboardView(h, {
      doc,
      actor,
      bootstrap: { config: { activeDataEnv: 'pilot' } },
      client: { getRoleDashboardV696: async () => ({ ok: true, roleKey, ym: '2027-01' }) },
      onNavigate: () => {}
    });
    await tick(40);
    assert.equal(h.querySelector('[data-outside-voucher-quick-actions="true"]'), null, `${actor.name} must NOT see Dashboard outside-voucher quick bar`);
    assert.equal(h.querySelector('[data-outside-voucher-btn]'), null);
    c();
    h.remove();
  }

  // 3) OpsDashboardView legacySmart fallback: NV005 sees quick buttons, Founder does not
  const smartHostAcc = doc.createElement('div');
  doc.body.appendChild(smartHostAcc);
  const cSmartAcc = await dashMod.renderOpsDashboardView(smartHostAcc, {
    doc,
    actor: ACTOR_LAN_ANH,
    bootstrap: { config: { activeDataEnv: 'pilot' } },
    client: { getSmartDashboard: async () => ({ ok: true, ym: '2027-01', summary: {} }) },
    onNavigate: () => {}
  }, { legacySmart: true });
  await tick(40);
  assert.ok(smartHostAcc.querySelector('[data-outside-voucher-quick-actions="true"] [data-action="open-outside-voucher-pt"]'));
  assert.ok(smartHostAcc.querySelector('[data-outside-voucher-quick-actions="true"] [data-action="open-outside-voucher-pc"]'));
  cSmartAcc();
  smartHostAcc.remove();

  const smartHostF = doc.createElement('div');
  doc.body.appendChild(smartHostF);
  const cSmartF = await dashMod.renderOpsDashboardView(smartHostF, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'pilot' } },
    client: { getSmartDashboard: async () => ({ ok: true, ym: '2027-01', summary: {} }) },
    onNavigate: () => {}
  }, { legacySmart: true });
  await tick(40);
  assert.equal(smartHostF.querySelector('[data-outside-voucher-quick-actions="true"]'), null);
  cSmartF();
  smartHostF.remove();

  // 4) OpsFinanceHubView: subTab='vouchers' + voucherType='PC' routes directly into Đối soát -> PC tab
  const hubHost = doc.createElement('div');
  doc.body.appendChild(hubHost);
  const cHub = await hubMod.mountOpsFinanceHubView(hubHost, {
    doc,
    actor: ACTOR_LAN_ANH,
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: makeBaseReconcileClient([])
  }, { subTab: 'vouchers', voucherType: 'PC' });
  await tick(60);
  assert.ok(hubHost.querySelector('[data-voucher-tab="payment"].is-active'), 'FinanceHub routes voucherType=PC directly to active PC tab');
  assert.ok(hubHost.querySelector('[data-action="open-create-pc"]'), 'NV005 sees + Lập phiếu chi inside FinanceHub -> Đối soát -> PC');
  cHub();
  hubHost.remove();
}));

test('v6.10.7 [TC05] Hygiene & Zero-KB CTV Isolation: 0 Emoji, 0 CDN, 0 CTV imports of OpsOutsideVoucherModal', () => {
  const ownedFiles = [
    'src/views/ops/OpsOutsideVoucherModal.js',
    'src/views/ops/OpsReconcileView.js',
    'src/views/ops/OpsFinanceHubView.js',
    'src/views/ops/OpsDashboardView.js',
    'src/views/ops/OpsRoleDashboardV696View.js',
    'tests/v6107_finance_ui.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }

  for (const ctvRel of ['src/views/CtvHub.js', 'src/views/BenchmarkHub.js', 'src/views/TicketsViewV25.js', 'sw.js']) {
    if (fs.existsSync(resolveRepo(ctvRel))) {
      const ctvSrc = read(ctvRel);
      assert.equal(ctvSrc.includes('OpsOutsideVoucherModal'), false, `${ctvRel} must NOT import OpsOutsideVoucherModal`);
    }
  }
});
