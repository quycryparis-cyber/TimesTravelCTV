'use strict';

/**
 * v6.11.46 (Thẻ 32 — Prompt 1/3, Worker w1-finance-ops-ui: #2 M02, #5 M05, #7 M07)
 * Real Happy DOM verification for:
 *   - TC01: M02 1-tap Cấn trừ NCC from OpsPaymentHubView -> OpsSuppliersView (mode='credit_offset', RBAC preserved, 0 balance drift)
 *   - TC02: M07 Mẫu 1 (Phương Linh BY — IMG_03/04): direct form, multi-supplier Còn phải chi, outside-order toggle, draft/submit, Đề nghị của tôi (Nháp/Bị trả lại + Sửa & gửi lại)
 *   - TC03: M07 Mẫu 2 (Founder BT / Lan Anh AO — IMG_05/06): red banner, 4 sorts, numbered list, inline details, insufficient receipt red alert, mandatory returnReason, Duyệt chi & Lập phiếu chi
 *   - TC04: M07 Mẫu 3 (Phương Linh BL tab Chờ chuyển — IMG_07/08): 0-DOM HARD-LOCK strictly 1 button 'Sao chép mã phiếu chi' ('PC0001 TIMESBK2626' / 'PC0001'), 0 export/create/mark-paid/edit inputs
 *   - TC05: M07 Mẫu 5 (Phân loại chi — IMG_11/12): 0-DOM outside BZ, 3 tabs, Sheet categories, Save & 409 SHEET_CATEGORY_CONFLICT (Giữ bản Sheet / Ghi đè bằng bản Web)
 *   - TC06: OpsFinanceHubView integration: 6-role RBAC 0-DOM matrix, 4-zone v6836 preservation, and 2-branch NV007 routing preserving v6843 [TC06]
 *   - TC07: Hygiene (0 Unicode Emoji, 0 External CDN), DB06 :where(#tt-ops-root) CSS scoping, 1024px breakpoint & 0-KB CTV isolation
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
const CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

const ACTOR_FOUNDER = {
  email: 'founder@timestravel.vn',
  name: 'Chị Linh',
  staffId: 'NV001',
  staffRole: 'super_admin',
  isSuperAdmin: true,
  isFounderViewer: true,
  canCreateDisbursementProposal: true,
  canApproveDisbursement: true,
  canCreatePaymentVoucher: true,
  canClassifyCashflow: true,
  permissions: { col_BY: true, col_BZ: true, col_BT: true, col_AO: true }
};

const ACTOR_LAN_ANH_AO_BZ = {
  email: 'dieuhanh.timestravel@gmail.com',
  name: 'Lan Anh',
  staffId: 'NV005',
  staffRole: 'accountant_general',
  accountingSubrole: 'accountant_general',
  isStrictAccountant: true,
  isGeneralAccountant: true,
  canCreatePaymentVoucher: true,
  canApproveDisbursement: true,
  canClassifyCashflow: true,
  canCreateDisbursementProposal: false,
  permissions: { col_AO: true, col_AP: true, col_BT: true, col_BZ: true, col_BY: false }
};

const ACTOR_LAN_ANH_AO_ONLY = {
  ...ACTOR_LAN_ANH_AO_BZ,
  canApproveDisbursement: false,
  permissions: { col_AO: true, col_AP: true, col_BT: false, col_BZ: true, col_BY: false }
};

const ACTOR_PHUONG_LINH_78 = {
  email: 'kttt@timestravel.vn',
  name: 'Phương Linh',
  staffId: 'NV007',
  staffRole: 'accountant_payment',
  accountingSubrole: 'accountant_payment',
  isPaymentAccountant: true,
  canExecutePayment: true,
  canManagePaymentUnc: true,
  canCreateDisbursementProposal: true,
  canApproveDisbursement: false,
  canCreatePaymentVoucher: false,
  canClassifyCashflow: false,
  permissions: { col_BY: true, col_BL: true, col_AO: false, col_AP: false, col_BT: false, col_BZ: false }
};

const ACTOR_PHUONG_LINH_LEGACY = {
  email: 'nv007@timestravel.vn',
  name: 'Phương Linh',
  staffId: 'NV007',
  staffRole: 'accountant_payment',
  isPaymentAccountant: true,
  canExecutePayment: true
};

const ACTOR_TAX_NV006 = {
  email: 'thue@timestravel.vn',
  name: 'KT Thuế',
  staffId: 'NV006',
  staffRole: 'accountant_tax',
  accountingSubrole: 'accountant_tax',
  isTaxAccountant: true,
  permissions: { col_BK: true, col_BY: false, col_BZ: false, col_BT: false, col_AO: false, col_BL: false }
};

const ACTOR_SALES = {
  email: 'sales16@timestravel.vn',
  name: 'Sales 16',
  staffId: 'NV016',
  staffRole: 'sales',
  isSales: true,
  permissions: { col_BY: false, col_BZ: false, col_BT: false, col_AO: false, col_BL: false }
};

function withDom(fn, width = 1280) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 860 });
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

test('T32-UI [TC01] #2 M02: 1-tap Cấn trừ NCC navigates PaymentHub -> SuppliersView credit_offset with intact balance & RBAC gate', withDom(async (win, doc) => {
  const payMod = await importEsm('src', 'views', 'ops', 'OpsPaymentHubView.js');
  const supMod = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');

  const navEvents = [];
  const payHost = doc.createElement('div');
  doc.body.appendChild(payHost);
  const cPay = await payMod.mountOpsPaymentHubView(payHost, {
    doc,
    actor: ACTOR_PHUONG_LINH_78,
    client: {
      listPaymentHub: async () => ({ ok: true, pendingTransfer: [], transferredWaitingStatement: [], reconciledOnStatement: [], codBuckets: {}, codSummary: {}, advanceSummary: {}, advances: [] })
    },
    onNavigate: (route, params) => navEvents.push({ route, params })
  });
  await tick();

  const btnOff = payHost.querySelector('button[data-top-action="supplier-credit-offset"]');
  assert.ok(btnOff, 'Cấn trừ NCC button must render on OpsPaymentHubView');
  btnOff.click();
  assert.equal(navEvents.length, 1);
  assert.equal(navEvents[0].route, 'suppliers');
  assert.deepEqual(navEvents[0].params, {
    mode: 'credit_offset',
    subview: 'supplier_credits',
    tab: 'credits',
    subTab: 'supplier_credits',
    from: 'payment_hub'
  });
  cPay();

  // Mount OpsSuppliersView using exact params from PaymentHub AND legacy { tab: 'credits' } -> opens credit_offset directly!
  let creditsLoaded = 0;
  const mockSupClient = {
    listSuppliers: async () => ({ ok: true, suppliers: [{ supplierCode: 'KS0001', name: 'Wyndham Royal Hội An', serviceType: 'hotel' }] }),
    listSupplierCredits: async () => {
      creditsLoaded += 1;
      return {
        ok: true,
        credits: [
          {
            creditId: 'SC1',
            creditCode: 'CT000001',
            supplierCode: 'KS0001',
            supplierName: 'Wyndham Royal Hội An',
            creditType: 'overpayment_cancel',
            openingVnd: 12000000,
            allocationsVnd: 1000000,
            remainingVnd: 11000000,
            availableRemainingVnd: 11000000,
            version: 1
          }
        ],
        proposals: [],
        bySupplier: [{ supplierCode: 'KS0001', supplierName: 'Wyndham Royal Hội An', remainingVnd: 11000000, creditsCount: 1 }],
        companyWideSummary: { totalRemainingVnd: 11000000, activeCreditsCount: 1, pendingOffsetVnd: 0 }
      };
    }
  };

  for (const navParams of [navEvents[0].params, { tab: 'credits', subTab: 'supplier_credits' }]) {
    const supHost = doc.createElement('div');
    doc.body.appendChild(supHost);
    const cSup = await supMod.renderOpsSuppliersView(supHost, {
      doc,
      actor: ACTOR_LAN_ANH_AO_BZ,
      bootstrap: { config: { activeDataEnv: 'pilot' } },
      client: mockSupClient
    }, navParams);
    await tick(40);
    assert.ok(supHost.textContent.includes('Cấn trừ NCC'), 'OpsSuppliersView must land straight on Cấn trừ NCC screen');
    assert.ok(supHost.textContent.includes('11.000.000'), 'Supplier credit balance must remain completely unchanged');
    if (typeof cSup === 'function') cSup();
    else if (cSup && typeof cSup.destroy === 'function') cSup.destroy();
    supHost.remove();
  }
  assert.ok(creditsLoaded >= 2, 'listSupplierCredits must be invoked automatically on credit_offset entry');

  // Unauthorized actor (Sales without credit rights) must be blocked by canViewSupplierCredits gate
  let salesCreditsLoaded = 0;
  const salesHost = doc.createElement('div');
  doc.body.appendChild(salesHost);
  const cSalesSup = await supMod.renderOpsSuppliersView(salesHost, {
    doc,
    actor: ACTOR_SALES,
    bootstrap: { config: { activeDataEnv: 'pilot' } },
    client: {
      listSuppliers: async () => ({ ok: true, suppliers: [] }),
      listSupplierCredits: async () => { salesCreditsLoaded += 1; return { ok: true, credits: [] }; }
    }
  }, { tab: 'credits', subTab: 'supplier_credits' });
  await tick(40);
  assert.equal(salesCreditsLoaded, 0, 'Sales without credit rights must NOT enter credit_offset mode');
  if (typeof cSalesSup === 'function') cSalesSup();
  else if (cSalesSup && typeof cSalesSup.destroy === 'function') cSalesSup.destroy();
}));

test('T32-UI [TC02] #7 M07 Mẫu 1 (Phương Linh BY — IMG_03/04): Form Tạo đề nghị chi, multi-NCC Còn phải chi, Lưu nháp/Gửi duyệt & Đề nghị của tôi (Nháp/Bị trả lại)', withDom(async (win, doc) => {
  const mod = await importEsm('src', 'views', 'ops', 'OpsOutsideVoucherModal.js');

  const saveCalls = [];
  const submitCalls = [];
  const sampleOrders = [
    {
      orderCode: 'TIMESBK2626',
      totalReceivable: 15000000,
      customerPaidVnd: 5000000,
      customerShortfallVnd: 10000000,
      insufficientCustomerReceipt: true,
      suppliers: [
        { supplierCode: 'KS0010', supplierName: 'Wyndham Hoi An Royal Beachfront Resort & Spa', totalPayableVnd: 5200000, paidBeforeVnd: 2000000, remainingToPayVnd: 3200000 },
        { supplierCode: 'XE0005', supplierName: 'Xe đưa đón Đà Nẵng', totalPayableVnd: 1800000, paidBeforeVnd: 0, remainingToPayVnd: 1800000 }
      ]
    }
  ];
  const sampleProposals = [
    { dncNo: 'DNC0002', status: 'pending_approval', kind: 'order', orderCode: 'TIMESBK2628', supplierName: 'Marriott', amountVnd: 9450000, fundAccountGroup: 'COMPANY_BANK', content: 'Tiền phòng' },
    { dncNo: 'DNC0003', status: 'pending_approval', kind: 'outside_order', supplierName: 'Dịch vụ khác', amountVnd: 3200000, fundAccountGroup: 'PL_ACCOUNT', content: 'Phí dịch vụ' },
    { dncNo: 'DNC0004', status: 'draft', kind: 'outside_order', supplierName: 'In ấn ABC', amountVnd: 850000, fundAccountGroup: 'COMPANY_BANK', content: 'In banner' },
    { dncNo: 'DNC0005', status: 'returned', kind: 'order', orderCode: 'TIMESBK2626', supplierName: 'Wyndham Hoi An Royal Beachfront Resort & Spa', amountVnd: 3200000, fundAccountGroup: 'COMPANY_BANK', content: 'Tiền phòng', returnReason: 'Thiếu ảnh xác nhận đặt phòng của khách sạn' }
  ];

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const cleanup = await mod.mountOpsDisbursementSection(host, {
    doc,
    actor: ACTOR_PHUONG_LINH_78,
    client: {
      listDisbursementProposals: async () => ({ ok: true, proposals: sampleProposals, orderOptions: sampleOrders }),
      saveDisbursementProposal: async (p) => { saveCalls.push(p); return { ok: true, dncNo: p.dncNo || 'DNC0006' }; },
      submitDisbursementProposal: async (p) => { submitCalls.push(p); return { ok: true, dncNo: p.dncNo || 'DNC0006' }; }
    }
  });
  await tick();

  // 4 main tabs rendered
  const tabs = Array.from(host.querySelectorAll('[data-dnc-tab]')).map((b) => b.textContent.trim());
  assert.deepEqual(tabs, ['Chờ duyệt', 'Chờ chuyển', 'Chờ đối soát', 'Đã chi']);
  assert.ok(host.querySelector('[data-dnc-view="mau1-proposer"]'));
  assert.ok(host.querySelector('[data-dnc-not-voucher-note="true"]').textContent.includes('Đề nghị chưa phải phiếu chi. Founder duyệt mới cấp mã PC.'));

  // Select multi-NCC order TIMESBK2626 -> auto-suggests NCC 1 + shows Còn phải chi 3.200.000đ + red insufficient receipt preview
  const ordSel = host.querySelector('[data-dnc-field="orderCode"]');
  ordSel.value = 'TIMESBK2626';
  ordSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick();
  assert.ok(host.querySelector('[data-dnc-remaining-payable="true"]').textContent.includes('3.200.000đ'));
  assert.ok(host.querySelector('[data-dnc-insufficient-receipt-preview="true"]').textContent.includes('chưa thu đủ tiền khách'));

  // Switch to 2nd supplier on same order -> updates Còn phải chi to 1.800.000đ
  const supSel = host.querySelector('[data-dnc-field="supplierSelect"]');
  assert.ok(supSel);
  supSel.value = 'XE0005';
  supSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick();
  assert.ok(host.querySelector('[data-dnc-remaining-payable="true"]').textContent.includes('1.800.000đ'));

  // Fill form and click Lưu nháp -> calls saveDisbursementProposal ONLY (0 submit notification to Founder)
  const amtInp = host.querySelector('[data-dnc-field="amount"]');
  amtInp.value = '1.800.000';
  amtInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  const contentInp = host.querySelector('[data-dnc-field="content"]');
  contentInp.value = 'Tiền xe đưa đón';
  contentInp.dispatchEvent(new win.Event('input', { bubbles: true }));

  host.querySelector('[data-action="dnc-save-draft"]').click();
  await tick();
  assert.equal(saveCalls.length, 1);
  assert.equal(saveCalls[0].status, 'draft');
  assert.equal(saveCalls[0].amountVnd, 1800000);
  assert.equal(submitCalls.length, 0);

  // Switch Đề nghị của tôi summary & sub-filter to Bị trả lại -> shows returnReason & Sửa & gửi lại
  assert.ok(host.querySelector('[data-dnc-my-summary="true"]').textContent.includes('12.650.000đ'));
  assert.ok(host.querySelector('[data-dnc-pending-count="true"]').textContent.includes('2 đề nghị'));
  host.querySelector('[data-dnc-my-subfilter="returned"]').click();
  await tick();
  assert.ok(host.querySelector('[data-dnc-item-return-reason="true"]').textContent.includes('Thiếu ảnh xác nhận'));

  // Click Sửa & gửi lại -> loads DNC0005 into form -> click Gửi duyệt -> calls save + submit
  host.querySelector('[data-action="dnc-edit-proposal"][data-dnc-no="DNC0005"]').click();
  await tick();
  assert.ok(host.querySelector('[data-dnc-return-reason-banner="true"]').textContent.includes('Thiếu ảnh xác nhận'));
  host.querySelector('[data-action="dnc-submit-proposal"]').click();
  await tick();
  assert.equal(submitCalls.length, 1);
  assert.equal(submitCalls[0].dncNo, 'DNC0005');

  // Switch Loại chi -> Chi ngoài đơn hides orderCode select & allows manual supplier
  const kindSel = host.querySelector('[data-dnc-field="kind"]');
  kindSel.value = 'outside_order';
  kindSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick();
  assert.ok(host.querySelector('[data-dnc-outside-order-hint="true"]'));
  assert.equal(host.querySelector('[data-dnc-remaining-payable="true"]'), null);

  cleanup();
}));

test('T32-UI [TC03] #7 M07 Mẫu 2 (Founder BT & Lan Anh AO — IMG_05/06): red banner, 4 sorts, numbered list, insufficient alert, Trả lại mandatory reason, Duyệt chi & Lập phiếu chi', withDom(async (win, doc) => {
  const mod = await importEsm('src', 'views', 'ops', 'OpsOutsideVoucherModal.js');

  const approveCalls = [];
  const returnCalls = [];
  const issuePcCalls = [];

  const pendingProposals = [
    {
      dncNo: 'DNC0001',
      status: 'pending_approval',
      kind: 'order',
      orderCode: 'TIMESBK2626',
      supplierName: 'Wyndham Hoi An Royal Beachfront Resort & Spa',
      supplierShortName: 'Wyndham Royal Hội An',
      amountVnd: 3200000,
      paidBeforeVnd: 0,
      dueAt: '2027-01-02T12:00',
      fundAccountGroup: 'COMPANY_BANK',
      content: 'Tiền phòng',
      attachments: [{ fileName: 'xac-nhan-phong.pdf' }],
      createdByName: 'Phương Linh',
      createdAt: '2027-01-01T08:00:00Z',
      insufficientCustomerReceipt: true,
      customerPaidVnd: 1000000,
      customerShortfallVnd: 2200000
    },
    {
      dncNo: 'DNC0002',
      status: 'pending_approval',
      kind: 'order',
      orderCode: 'TIMESBK2628',
      supplierName: 'Marriott Non Nước',
      amountVnd: 9450000,
      paidBeforeVnd: 1000000,
      dueAt: '2027-01-02T17:00',
      fundAccountGroup: 'COMPANY_BANK',
      content: 'Đặt cọc đoàn',
      createdByName: 'Phương Linh',
      createdAt: '2027-01-01T09:00:00Z',
      isPriority: true,
      priorityRank: 10
    },
    {
      dncNo: 'DNC0003',
      status: 'pending_approval',
      kind: 'outside_order',
      supplierName: 'Dịch vụ khác',
      amountVnd: 3200000,
      dueAt: '2027-01-03T12:00',
      fundAccountGroup: 'PL_ACCOUNT',
      content: 'Phí dịch vụ',
      createdByName: 'Phương Linh',
      createdAt: '2027-01-01T10:00:00Z'
    }
  ];

  // 1) Founder (BT)
  const hostF = doc.createElement('div');
  doc.body.appendChild(hostF);
  const cF = await mod.mountOpsDisbursementSection(hostF, {
    doc,
    actor: ACTOR_FOUNDER,
    client: {
      listDisbursementProposals: async () => ({ ok: true, proposals: pendingProposals }),
      approveDisbursementProposal: async (p) => { approveCalls.push(p); return { ok: true, pcVoucherNo: 'PC0001' }; },
      returnDisbursementProposal: async (p) => { returnCalls.push(p); return { ok: true }; }
    }
  });
  await tick();

  assert.ok(hostF.querySelector('[data-dnc-view="mau2-approver"]'));
  assert.ok(hostF.querySelector('[data-dnc-pending-banner="true"]').textContent.includes('3 đề nghị cần duyệt'));
  const sortSel = hostF.querySelector('[data-dnc-sort-select="true"]');
  assert.deepEqual(Array.from(sortSel.options).map((o) => o.value), ['due_asc', 'amount_desc', 'newest', 'priority']);
  assert.deepEqual(Array.from(hostF.querySelectorAll('[data-dnc-rank]')).map((n) => n.textContent.trim()), ['1', '2', '3']);

  // Detail card for DNC0001 shows ALL required fields + red alert for insufficient customer receipt
  const detail = hostF.querySelector('[data-dnc-detail-card="DNC0001"]');
  assert.ok(detail);
  assert.ok(detail.querySelector('[data-dnc-insufficient-receipt-alert="true"]').textContent.includes('chưa thu đủ tiền khách'));
  assert.ok(detail.querySelector('[data-dnc-detail-field="orderCode"]').textContent.includes('TIMESBK2626'));
  assert.ok(detail.querySelector('[data-dnc-detail-field="createdByName"]').textContent.includes('Phương Linh'));
  assert.ok(detail.querySelector('[data-dnc-detail-field="content"]').textContent.includes('Tiền phòng'));
  assert.ok(detail.querySelector('[data-dnc-detail-field="attachments"]').textContent.includes('xac-nhan-phong.pdf'));
  assert.ok(detail.querySelector('[data-dnc-detail-field="amountVnd"]').textContent.includes('3.200.000đ'));

  // Trả lại requires mandatory reason
  hostF.querySelector('[data-action="dnc-open-return"]').click();
  await tick();
  hostF.querySelector('[data-action="dnc-confirm-return"]').click();
  await tick();
  assert.equal(returnCalls.length, 0, 'Empty returnReason must be blocked');
  const retTa = hostF.querySelector('[data-dnc-field="returnReason"]');
  retTa.value = 'Bổ sung xác nhận NCC';
  retTa.dispatchEvent(new win.Event('input', { bubbles: true }));
  hostF.querySelector('[data-action="dnc-confirm-return"]').click();
  await tick();
  assert.equal(returnCalls.length, 1);
  assert.equal(returnCalls[0].returnReason, 'Bổ sung xác nhận NCC');

  // Duyệt chi calls approveDisbursementProposal
  hostF.querySelector('[data-action="dnc-approve"]').click();
  await tick();
  assert.equal(approveCalls.length, 1);
  assert.equal(approveCalls[0].dncNo, 'DNC0001');

  // Sort by amount_desc moves DNC0002 (9.450.000đ) to rank #1
  const sortSel2 = hostF.querySelector('[data-dnc-sort-select="true"]');
  sortSel2.value = 'amount_desc';
  sortSel2.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick();
  const firstRow = hostF.querySelector('[data-dnc-select-id]');
  assert.equal(firstRow.getAttribute('data-dnc-select-id'), 'DNC0002');
  cF();

  // 2) Lan Anh (AO only): sees 'Lập phiếu chi' and triggers issuePcFromDisbursementProposal
  const hostLA = doc.createElement('div');
  doc.body.appendChild(hostLA);
  const cLA = await mod.mountOpsDisbursementSection(hostLA, {
    doc,
    actor: ACTOR_LAN_ANH_AO_ONLY,
    client: {
      listDisbursementProposals: async () => ({ ok: true, proposals: pendingProposals }),
      issuePcFromDisbursementProposal: async (p) => { issuePcCalls.push(p); return { ok: true, pcVoucherNo: 'PC0001' }; }
    }
  });
  await tick();
  const issueBtn = hostLA.querySelector('[data-action="dnc-issue-pc"]');
  assert.ok(issueBtn && issueBtn.textContent.includes('Lập phiếu chi'));
  assert.equal(hostLA.querySelector('[data-action="dnc-approve"]'), null, 'AO-only actor without BT must not see Duyệt chi');
  issueBtn.click();
  await tick();
  assert.equal(issuePcCalls.length, 1);
  assert.equal(issuePcCalls[0].dncNo, 'DNC0001');
  cLA();
}));

test('T32-UI [TC04] #7 M07 Mẫu 3 (Phương Linh BL tab Chờ chuyển — IMG_07/08): 0-DOM HARD-LOCK strictly 1 button Sao chép mã phiếu chi', withDom(async (win, doc, copiedTexts) => {
  const mod = await importEsm('src', 'views', 'ops', 'OpsOutsideVoucherModal.js');

  // Even if poisoned with AO/BT flags, NV007 MUST stay hard-locked in 0-DOM Mẫu 3!
  const poisonedNv007 = {
    ...ACTOR_PHUONG_LINH_78,
    canCreatePaymentVoucher: true,
    canApproveDisbursement: true,
    permissions: { ...ACTOR_PHUONG_LINH_78.permissions, col_AO: true, col_BT: true }
  };
  assert.equal(mod.canActorIssuePcFromDisbursementUi(poisonedNv007), false, 'NV007 MUST NEVER be allowed to issue PC');
  assert.equal(mod.canActorApproveDisbursementUi(poisonedNv007), false, 'NV007 MUST NEVER be allowed to approve disbursement');

  const transferItems = [
    {
      dncNo: 'DNC0001',
      linkedPcVoucherNo: 'PC0001',
      status: 'approved_pending_transfer',
      kind: 'order',
      orderCode: 'TIMESBK2626',
      supplierName: 'Wyndham Royal Hội An',
      amountVnd: 3200000,
      dueAt: '2027-01-02T12:00',
      fundAccountGroup: 'COMPANY_BANK',
      approvedByName: 'Founder'
    },
    {
      dncNo: 'DNC0009',
      linkedPcVoucherNo: 'PC0002',
      status: 'approved_pending_transfer',
      kind: 'outside_order',
      orderCode: '',
      supplierName: 'Thiết kế Banner',
      amountVnd: 1200000,
      dueAt: '2027-01-03T12:00',
      fundAccountGroup: 'COMPANY_BANK',
      approvedByName: 'Founder'
    }
  ];

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const cleanup = await mod.mountOpsDisbursementSection(host, {
    doc,
    actor: poisonedNv007,
    params: { tab: 'approved_pending_transfer' },
    client: {
      listDisbursementProposals: async () => ({ ok: true, proposals: transferItems })
    }
  });
  await tick();

  assert.ok(host.querySelector('[data-dnc-view="mau3-transfer"]'));
  const pcCard = host.querySelector('[data-dnc-transfer-card="PC0001"]');
  assert.ok(pcCard);
  assert.ok(pcCard.textContent.includes('Từ DNC0001'));
  assert.ok(pcCard.textContent.includes('Chờ chuyển'));
  assert.ok(pcCard.textContent.includes('3.200.000đ'));
  assert.ok(pcCard.textContent.includes('PC0001 TIMESBK2626'));

  // STRICT 0-DOM HARD-LOCK: ONLY 1 button in PC card, 0 inputs/selects/textareas, 0 forbidden actions!
  const cardButtons = pcCard.querySelectorAll('button');
  assert.equal(cardButtons.length, 1, 'Mẫu 3 PC card MUST have STRICTLY 1 button for NV007');
  assert.equal(cardButtons[0].getAttribute('data-action'), 'dnc-copy-pc-code');
  assert.ok(cardButtons[0].textContent.includes('Sao chép mã phiếu chi'));
  assert.equal(pcCard.querySelectorAll('input, select, textarea').length, 0, 'NV007 Mẫu 3 MUST have 0 editable inputs');

  const fullText = host.textContent;
  for (const forbidden of ['Xuất phiếu', 'Tạo phiếu', 'Lập phiếu chi', 'Đánh dấu Đã chi', 'Duyệt chi']) {
    assert.equal(fullText.includes(forbidden), false, `NV007 Mẫu 3 MUST NOT contain "${forbidden}"`);
  }

  // Tracking card check
  const trackCard = host.querySelector('[data-dnc-payment-tracking="true"]');
  assert.ok(trackCard && trackCard.textContent.includes('Chưa có sao kê khớp'));

  // Copy order-linked PC0001 -> copies "PC0001 TIMESBK2626"
  cardButtons[0].click();
  await tick();
  assert.equal(copiedTexts[copiedTexts.length - 1], 'PC0001 TIMESBK2626');

  // Switch to outside-order PC0002 -> copies "PC0002" (no orderCode)
  host.querySelector('[data-dnc-pick-pc="PC0002"]').click();
  await tick();
  const copyBtn2 = host.querySelector('[data-dnc-transfer-card="PC0002"] [data-action="dnc-copy-pc-code"]');
  assert.ok(copyBtn2);
  copyBtn2.click();
  await tick();
  assert.equal(copiedTexts[copiedTexts.length - 1], 'PC0002');

  cleanup();
}));

test('T32-UI [TC05] #7 M07 Mẫu 5 (Phân loại chi — IMG_11/12): 0-DOM outside BZ, Sheet categories & 409 SHEET_CATEGORY_CONFLICT dialog', withDom(async (win, doc) => {
  const mod = await importEsm('src', 'views', 'ops', 'OpsOutsideVoucherModal.js');

  // 1) Strict 0-DOM lock for NV007, NV006, Sales
  for (const unauth of [ACTOR_PHUONG_LINH_78, ACTOR_TAX_NV006, ACTOR_SALES]) {
    const h = doc.createElement('div');
    doc.body.appendChild(h);
    const c = await mod.mountOpsCashflowClassifySection(h, { doc, actor: unauth, client: {} });
    assert.equal(h.innerHTML, '', `${unauth.name} MUST render 0-DOM for Phân loại chi`);
    c();
    h.remove();
  }

  // 2) Lan Anh (BZ) -> renders Mẫu 5 & handles 409 SHEET_CATEGORY_CONFLICT
  const saveCalls = [];
  let triggerConflictOnce = true;
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const c = await mod.mountOpsCashflowClassifySection(host, {
    doc,
    actor: ACTOR_LAN_ANH_AO_BZ,
    client: {
      listCashflowClassify: async () => ({
        ok: true,
        categories: [
          { id: 'MARKETING', label: 'Marketing' },
          { id: 'VAN_PHONG_DICH_VU', label: 'Văn phòng & dịch vụ' }
        ],
        items: [
          {
            id: 'TX_OUT_02',
            txId: 'TX_OUT_02',
            voucherNo: 'PC0002',
            statusLabel: 'Đã chi',
            scopeLabel: 'Chi ngoài đơn hàng',
            content: 'Phí thiết kế banner',
            fundAccountGroup: 'COMPANY_BANK',
            amountVnd: 1200000,
            statementDate: '2027-01-02',
            expectedSheetCategory: '',
            classified: false
          }
        ]
      }),
      saveCashflowClassify: async (payload) => {
        saveCalls.push(payload);
        if (triggerConflictOnce && !payload.resolution) {
          triggerConflictOnce = false;
          throw Object.assign(new Error('Xung đột mục chi trên Sheet'), {
            status: 409,
            code: 'SHEET_CATEGORY_CONFLICT',
            payload: {
              error: 'SHEET_CATEGORY_CONFLICT',
              sheetCategory: 'Văn phòng & dịch vụ',
              webCategory: 'Marketing'
            }
          });
        }
        return { ok: true };
      }
    }
  });
  await tick();

  assert.deepEqual(
    Array.from(host.querySelectorAll('[data-cf-tab]')).map((b) => b.textContent.trim()),
    ['Chờ phân loại', 'Đã phân loại', 'Tất cả']
  );
  assert.ok(host.querySelector('[data-cf-active-card="PC0002"]').textContent.includes('Phí thiết kế banner'));
  assert.ok(host.querySelector('[data-cf-active-card="PC0002"]').textContent.includes('1.200.000đ'));

  const catSel = host.querySelector('[data-cf-field="category"]');
  catSel.value = 'MARKETING';
  catSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  const noteInp = host.querySelector('[data-cf-field="note"]');
  noteInp.value = 'Thiết kế banner tháng 1';
  noteInp.dispatchEvent(new win.Event('input', { bubbles: true }));

  // First save hits 409 -> opens conflict dialog showing BOTH Sheet & Web values
  host.querySelector('[data-action="cf-save-classify"]').click();
  await tick();
  const dlg = host.querySelector('[data-cf-conflict-dialog="true"]');
  assert.ok(dlg, '409 SHEET_CATEGORY_CONFLICT must open resolution dialog');
  assert.ok(dlg.textContent.includes('Văn phòng & dịch vụ'));
  assert.ok(dlg.textContent.includes('Marketing'));
  assert.ok(dlg.querySelector('[data-action="cf-conflict-keep-sheet"]'));
  assert.ok(dlg.querySelector('[data-action="cf-conflict-keep-web"]'));

  // Choose 'Ghi đè bằng bản Web' -> sends resolution='keep_web' + forceOverwrite=true
  dlg.querySelector('[data-action="cf-conflict-keep-web"]').click();
  await tick();
  assert.equal(saveCalls.length, 2);
  assert.equal(saveCalls[1].resolution, 'keep_web');
  assert.equal(saveCalls[1].forceOverwrite, true);
  assert.equal(host.querySelector('[data-cf-conflict-dialog="true"]'), null, 'Conflict dialog closes after resolution');
  c();

  // 3) Verify second conflict path: 'Giữ bản Sheet' -> sends resolution='keep_sheet'
  const keepSheetCalls = [];
  let conflict2 = true;
  const host2 = doc.createElement('div');
  doc.body.appendChild(host2);
  const c2 = await mod.mountOpsCashflowClassifySection(host2, {
    doc,
    actor: ACTOR_LAN_ANH_AO_BZ,
    client: {
      listCashflowClassify: async () => ({
        ok: true,
        categories: [
          { id: 'MARKETING', label: 'Marketing' },
          { id: 'VAN_PHONG_DICH_VU', label: 'Văn phòng & dịch vụ' }
        ],
        items: [{ id: 'TX_OUT_03', txId: 'TX_OUT_03', voucherNo: 'PC0003', content: 'In tờ rơi', fundAccountGroup: 'PL_ACCOUNT', amountVnd: 500000, statementDate: '2027-01-04', classified: false }]
      }),
      saveCashflowClassify: async (payload) => {
        keepSheetCalls.push(payload);
        if (conflict2 && !payload.resolution) {
          conflict2 = false;
          return { ok: false, status: 409, error: 'SHEET_CATEGORY_CONFLICT', sheetCategory: 'Văn phòng & dịch vụ', webCategory: 'Marketing' };
        }
        return { ok: true };
      }
    }
  });
  await tick();
  host2.querySelector('[data-action="cf-save-classify"]').click();
  await tick();
  const dlg2 = host2.querySelector('[data-cf-conflict-dialog="true"]');
  assert.ok(dlg2);
  dlg2.querySelector('[data-action="cf-conflict-keep-sheet"]').click();
  await tick();
  assert.equal(keepSheetCalls.length, 2);
  assert.equal(keepSheetCalls[1].resolution, 'keep_sheet');
  assert.equal(keepSheetCalls[1].category, 'Văn phòng & dịch vụ');
  c2();
}));

test('T32-UI [TC06] OpsFinanceHubView integration: 6-role RBAC 0-DOM, 4-zone v6836 preserved & NV007 2-branch routing (v6843 preserved)', withDom(async (win, doc) => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const mockClient = {
    getFinanceHubSummary: async () => ({ summary: {} }),
    getQrStaffPointsSummary: async () => ({ rows: [] }),
    listPaymentHub: async () => ({ ok: true, pendingTransfer: [], transferredWaitingStatement: [], reconciledOnStatement: [], codBuckets: {}, codSummary: {}, advanceSummary: {}, advances: [] }),
    listDisbursementProposals: async () => ({ ok: true, proposals: [] }),
    listCashflowClassify: async () => ({ ok: true, items: [] }),
    listInvoices: async () => ({ requests: [] }),
    listVouchers: async () => ({ vouchers: [] }),
    listBankTransactions: async () => ({ transactions: [] }),
    listOrders: async () => ({ orders: [] }),
    listFundLedgers: async () => ({ ledgers: [] }),
    listReconcileReviewQueue: async () => ({ items: [] })
  };

  // 1) Founder sees BOTH Đề nghị chi & Phân loại chi while strictly keeping 4 top-level finance zones (v6836)
  const hFounder = doc.createElement('div');
  doc.body.appendChild(hFounder);
  const cFounder = await hubMod.mountOpsFinanceHubView(hFounder, {
    doc,
    actor: ACTOR_FOUNDER,
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: mockClient
  });
  await tick();
  assert.equal(hFounder.querySelectorAll('[data-finance-zone]').length, 4);
  assert.equal(hFounder.querySelectorAll('.ops-fin-m1-card').length, 4);
  assert.ok(hFounder.querySelector('[data-finance-disbursement-tab="true"]'));
  assert.ok(hFounder.querySelector('[data-finance-classify-tab="true"]'));
  cFounder();

  // 2) NV007 with 78-col BY permission lands on Đề nghị chi (and NEVER sees Phân loại chi)
  const hNv007New = doc.createElement('div');
  doc.body.appendChild(hNv007New);
  const cNv007New = await hubMod.mountOpsFinanceHubView(hNv007New, {
    doc,
    actor: ACTOR_PHUONG_LINH_78,
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: mockClient
  });
  await tick();
  assert.ok(hNv007New.querySelector('[data-ops-disbursement-section="m07"]'));
  assert.ok(hNv007New.querySelector('[data-finance-payment-tab="true"]'));
  assert.equal(hNv007New.querySelector('[data-finance-classify-tab="true"]'), null, 'NV007 MUST NOT see Phân loại chi');
  cNv007New();

  // 3) NV007 legacy actor (without canCreateDisbursementProposal) preserves v6843 [TC06] -> lands straight on PaymentHub!
  const hNv007Legacy = doc.createElement('div');
  doc.body.appendChild(hNv007Legacy);
  const cNv007Legacy = await hubMod.mountOpsFinanceHubView(hNv007Legacy, {
    doc,
    actor: ACTOR_PHUONG_LINH_LEGACY,
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: mockClient
  });
  await tick();
  assert.ok(hNv007Legacy.querySelector('[data-ops-payment-hub="v6843"]'), 'Legacy NV007 actor must keep landing on OpsPaymentHubView');
  cNv007Legacy();

  // 4) NV006 Tax Accountant & Sales: strict 0-DOM for BOTH Đề nghị chi and Phân loại chi even if forced by route param
  for (const unauth of [ACTOR_TAX_NV006, ACTOR_SALES]) {
    for (const sec of ['hub', 'disbursement', 'cashflow_classify']) {
      const h = doc.createElement('div');
      doc.body.appendChild(h);
      const c = await hubMod.mountOpsFinanceHubView(h, {
        doc,
        actor: unauth,
        bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
        client: mockClient
      }, { section: sec });
      await tick();
      assert.equal(h.querySelector('[data-finance-disbursement-tab="true"]'), null, `${unauth.name} must NOT see Đề nghị chi tab (${sec})`);
      assert.equal(h.querySelector('[data-finance-classify-tab="true"]'), null, `${unauth.name} must NOT see Phân loại chi tab (${sec})`);
      assert.equal(h.querySelector('[data-ops-disbursement-section="m07"]'), null, `${unauth.name} must NOT mount Đề nghị chi (${sec})`);
      assert.equal(h.querySelector('[data-ops-cashflow-classify-section="m07"]'), null, `${unauth.name} must NOT mount Phân loại chi (${sec})`);
      c();
      h.remove();
    }
  }
}));

test('T32-UI [TC07] Hygiene, DB06 CSS scoping, unified 1024px breakpoint & 0-KB CTV isolation', () => {
  const ownedFiles = [
    'src/views/ops/OpsPaymentHubView.js',
    'src/views/ops/OpsSuppliersView.js',
    'src/views/ops/OpsFinanceHubView.js',
    'src/views/ops/OpsOutsideVoucherModal.js',
    'assets/ops-workspace.css',
    'tests/v61146_t32_finance_ops_ui.test.cjs'
  ];
  for (const rel of ownedFiles) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }

  const css = read('assets/ops-workspace.css');
  assert.equal(css.includes('@media (min-width: 900px)'), false, 'Must use unified 1024px desktop breakpoint (no 900px)');
  assert.ok(css.includes(':where(#tt-ops-root) .ops-m07-shell'), 'M07 CSS must be strictly scoped under :where(#tt-ops-root)');
  assert.ok(css.includes('#F4F7F6') && css.includes('#0F513D') && css.includes('#E5F2EC') && css.includes('#FDF1D6') && css.includes('#FDECE8'));

  // Zero-KB CTV isolation
  for (const ctvRel of ['src/views/CtvHub.js', 'src/views/BenchmarkHub.js', 'src/views/TicketsViewV25.js', 'sw.js']) {
    if (fs.existsSync(resolveRepo(ctvRel))) {
      const ctvSrc = read(ctvRel);
      assert.equal(ctvSrc.includes('OpsOutsideVoucherModal'), false, `${ctvRel} must NOT import OpsOutsideVoucherModal`);
      assert.equal(ctvSrc.includes('OpsFinanceHubView'), false, `${ctvRel} must NOT import OpsFinanceHubView`);
    }
  }
});
