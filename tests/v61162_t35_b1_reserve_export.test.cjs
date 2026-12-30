'use strict';

/**
 * Times Travel CTV v6.11.62 (Thẻ 35 Đợt 1/5 — Worker w1-reserve-export)
 * Unit + Real Happy DOM + PKZIP .xlsx verification for M35.18 & M35.12:
 *   TC01: M35.18 pure math (computeReserveFundPreview12Months, remainder on last active month, locked months) & RBAC (canEditReserveFundsUi)
 *   TC02: M35.18 Desktop IMG_18 & Mobile IMG_19 inline edit, rename keeping code/history, Cancel 0-mutation, Create 6th fund & immediate KPI refresh
 *   TC03: M35.18 RBAC read-only lock for Payment Accountant (NV007) & Sales (0-DOM + Tạo quỹ, no inline editor)
 *   TC04: M35.18 Dynamic reserve fund catalog (6th+ fund) in OpsOutsideVoucherModal.js & OpsFinanceDrawer.js
 *   TC05: M35.12 Accounting integer comma .xlsx export ([$-409]#,##0;-[$-409]#,##0;0, +/-/0 integers) in OpsFinanceHubView.js & OpsCustomerReportExport.js
 *   TC06: Hygiene — Zero Unicode Emoji & Zero External CDN across all owned files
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

function extractZipStoreEntries(uint8Bytes) {
  const view = new DataView(uint8Bytes.buffer, uint8Bytes.byteOffset, uint8Bytes.byteLength);
  const dec = new TextDecoder('utf-8');
  const entries = new Map();
  let offset = 0;
  while (offset + 30 <= uint8Bytes.length) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034B50) break;
    const method = view.getUint16(offset + 8, true);
    assert.equal(method, 0, 'Expected PKZIP STORE method 0');
    const compSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const name = dec.decode(uint8Bytes.subarray(nameStart, nameStart + nameLen));
    const dataStart = nameStart + nameLen + extraLen;
    entries.set(name, dec.decode(uint8Bytes.subarray(dataStart, dataStart + compSize)));
    offset = dataStart + compSize;
  }
  return entries;
}

const ACTOR_FOUNDER = {
  email: 'founder@timestravel.vn',
  staffId: 'NV001',
  staffRole: 'founder',
  isSuperAdmin: true,
  isFounder: true,
  isFounderViewer: true
};

const ACTOR_KTTH = {
  email: 'dieuhanh.timestravel@gmail.com',
  staffId: 'NV005',
  staffRole: 'accountant_general',
  accountingSubrole: 'accountant_general',
  isGeneralAccountant: true,
  isStrictAccountant: true,
  canMutateFinanceVouchers: true,
  canCreateOutsideVoucher: true,
  canSeeActualPaid: true,
  canClassifyCashflow: true,
  permissions: { col_BZ: true, col_AO: true }
};

const ACTOR_KTTT = {
  email: 'kttt@timestravel.vn',
  staffId: 'NV007',
  staffRole: 'accountant_payment',
  accountingSubrole: 'accountant_payment',
  isPaymentAccountant: true
};

const ACTOR_SALES = {
  email: 'sales01@timestravel.vn',
  staffId: 'NV010',
  staffRole: 'sales',
  role: 'sales'
};

test('v6.11.62 [TC01] M35.18 Pure Math (12-month preview + remainder on last month + locked months) & RBAC canEditReserveFundsUi', async () => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');

  // 1) RBAC: ONLY Founder & General Accountant may edit/create reserve funds
  assert.equal(hubMod.canEditReserveFundsUi(ACTOR_FOUNDER), true);
  assert.equal(hubMod.canEditReserveFundsUi(ACTOR_KTTH), true);
  assert.equal(hubMod.canEditReserveFundsUi(ACTOR_KTTT), false);
  assert.equal(hubMod.canEditReserveFundsUi(ACTOR_SALES), false);
  assert.equal(hubMod.canEditReserveFundsUi({ staffRole: 'ceo', staffId: 'NV002', isCeo: true }), false);
  assert.equal(hubMod.canEditReserveFundsUi({ staffRole: 'accountant_tax', staffId: 'NV006', isTaxAccountant: true }), false);
  assert.equal(hubMod.canEditReserveFundsUi({ ...ACTOR_FOUNDER, isPersonaReadOnly: true }), false);
  assert.equal(hubMod.canEditReserveFundsUi(ACTOR_KTTH, false), false, 'serverCanEdit=false must fail closed');

  // 2) Comma formatting & parsing
  assert.equal(hubMod.formatReserveCommaNumber(120000000), '120,000,000');
  assert.equal(hubMod.formatReserveCommaVnd(10000000), '10,000,000đ');
  assert.equal(hubMod.parseReserveBudgetInput('120,000,000').value, 120000000);
  assert.equal(hubMod.parseReserveBudgetInput('120.000.000').value, 120000000);
  assert.equal(hubMod.parseReserveBudgetInput('-5000').ok, false);

  // 3) 120M over 01..12 -> 10M each month
  const pv12 = hubMod.computeReserveFundPreview12Months({ annualBudget: 120000000, fromMonth: 1, toMonth: 12 });
  assert.equal(pv12.ok, true);
  assert.equal(pv12.activeMonthCount, 12);
  assert.equal(pv12.perMonthAmount, 10000000);
  assert.equal(pv12.totalAllocated, 120000000);
  assert.deepEqual(pv12.monthlyPlan, new Array(12).fill(10000000));

  // 4) Non-divisible 100M over 03..05 -> outside months = 0, remainder on T5!
  const pv3 = hubMod.computeReserveFundPreview12Months({ annualBudget: 100000000, fromMonth: 3, toMonth: 5 });
  assert.equal(pv3.ok, true);
  assert.equal(pv3.activeMonthCount, 3);
  assert.deepEqual(pv3.monthlyPlan, [0, 0, 33333333, 33333333, 33333334, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(pv3.totalAllocated, 100000000);

  // 5) Locked months T1=10M, T2=10M preserved when rebalancing to 110M; rejected when budget < 20M
  const pvLocked = hubMod.computeReserveFundPreview12Months({
    annualBudget: 110000000,
    fromMonth: 1,
    toMonth: 12,
    lockedMonths: [1, 2],
    existingMonthlyPlan: new Array(12).fill(10000000)
  });
  assert.equal(pvLocked.ok, true);
  assert.equal(pvLocked.monthlyPlan[0], 10000000);
  assert.equal(pvLocked.monthlyPlan[1], 10000000);
  assert.equal(pvLocked.monthlyPlan[2], 9000000);
  assert.equal(pvLocked.totalAllocated, 110000000);

  const pvBelowLocked = hubMod.computeReserveFundPreview12Months({
    annualBudget: 15000000,
    fromMonth: 1,
    toMonth: 12,
    lockedMonths: [1, 2],
    existingMonthlyPlan: new Array(12).fill(10000000)
  });
  assert.equal(pvBelowLocked.ok, false);
  assert.equal(pvBelowLocked.errorCode, 'BUDGET_BELOW_LOCKED_MONTHS_SUM');

  // 6) Invalid period fromMonth > toMonth
  const pvBad = hubMod.computeReserveFundPreview12Months({ annualBudget: 12000000, fromMonth: 8, toMonth: 4 });
  assert.equal(pvBad.ok, false);
  assert.equal(pvBad.errorCode, 'INVALID_ALLOCATION_PERIOD');
});

test('v6.11.62 [TC02] M35.18 Desktop IMG_18 & Mobile IMG_19: Inline edit, rename, Cancel 0-mutation, Create 6th fund & immediate KPI refresh', async () => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1366, height: 860 });
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);

  const storeFunds = [
    { code: 'DP-DULICH', label: 'Du lịch nhân sự', isDefault: true, fromMonth: 1, toMonth: 12, budgetConfigured: false, annualBudget: null, actualNetSpend: 0, lockVersion: 1, transactions: [] },
    { code: 'DP-YEP', label: 'YEP / Tổng kết năm', isDefault: true, fromMonth: 1, toMonth: 12, budgetConfigured: false, annualBudget: null, actualNetSpend: 5000000, lockVersion: 1, hasHistory: true, transactions: [{ txId: 'GD_YEP_1', txDate: '2027-03-10', signedSpend: 5000000, description: 'Cọc YEP' }] },
    { code: 'DP-THUONG', label: 'Thưởng dự kiến', isDefault: true, fromMonth: 1, toMonth: 12, budgetConfigured: false, annualBudget: null, actualNetSpend: 0, lockVersion: 1, transactions: [] },
    { code: 'DP-PHUCLOI', label: 'Phúc lợi nhân sự', isDefault: true, fromMonth: 1, toMonth: 12, budgetConfigured: false, annualBudget: null, actualNetSpend: 0, lockVersion: 1, transactions: [] },
    { code: 'DP-KHAC', label: 'Dự phòng khác', isDefault: true, fromMonth: 1, toMonth: 12, budgetConfigured: false, annualBudget: null, actualNetSpend: 0, lockVersion: 1, transactions: [] }
  ];
  const saveCalls = [];
  const createCalls = [];

  const mockClient = {
    getReserveFund2027: async ({ month }) => ({
      ok: true,
      canEdit: true,
      year: 2027,
      month,
      items: storeFunds.map((f) => ({ ...f }))
    }),
    saveReserveFund2027: async (payload) => {
      saveCalls.push(payload);
      const target = storeFunds.find((x) => x.code === payload.code);
      const pv = hubMod.computeReserveFundPreview12Months({
        annualBudget: payload.annualBudget,
        fromMonth: payload.fromMonth,
        toMonth: payload.toMonth
      });
      target.label = payload.label;
      target.annualBudget = payload.annualBudget;
      target.budgetConfigured = Boolean(payload.annualBudget > 0);
      target.fromMonth = payload.fromMonth;
      target.toMonth = payload.toMonth;
      target.monthlyPlan = pv.monthlyPlan;
      target.lockVersion += 1;
      return { ok: true, fund: { ...target }, lockVersion: target.lockVersion };
    },
    createReserveFund2027: async (payload) => {
      createCalls.push(payload);
      const pv = hubMod.computeReserveFundPreview12Months({
        annualBudget: payload.annualBudget,
        fromMonth: payload.fromMonth,
        toMonth: payload.toMonth
      });
      const newFund = {
        code: 'DP-DAO-TAO-NOI-BO',
        label: payload.label,
        isDefault: false,
        fromMonth: payload.fromMonth,
        toMonth: payload.toMonth,
        annualBudget: payload.annualBudget,
        budgetConfigured: Boolean(payload.annualBudget > 0),
        monthlyPlan: pv.monthlyPlan,
        actualNetSpend: 0,
        lockVersion: 1,
        transactions: []
      };
      storeFunds.push(newFund);
      return { ok: true, code: newFund.code, fund: { ...newFund }, lockVersion: 1 };
    },
    getReport2027SevenGroups: async () => ({ formulaPendingLanAnh: true, bannerText: 'Chờ Lan Anh xác nhận công thức chính thức', groups: [] })
  };

  const cleanup = await hubMod.mountOpsFinanceHubView(host, {
    doc: win.document,
    actor: ACTOR_KTTH,
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: mockClient
  }, { section: 'reports', subTab: 'report_2027_dp', year: 2027, month: 6 });

  // Initial state: 5 funds, 4 KPIs, "+ Tạo quỹ" button present, 0 open editors
  assert.equal(host.querySelector('[data-reserve-fund-count="5"]').textContent.trim(), '5 quỹ dự phòng');
  assert.equal(host.querySelectorAll('[data-reserve-kpi]').length, 4);
  assert.ok(host.querySelector('[data-action="open-create-reserve-fund"]'));
  assert.equal(host.querySelector('[data-reserve-inline-editor]'), null);

  // 1) Click fund name on Desktop -> inline edit drawer opens directly below row
  host.querySelector('[data-action="open-reserve-fund-detail"][data-fund-code="DP-DULICH"]').click();
  const drawer = host.querySelector('[data-reserve-inline-editor="DP-DULICH"]');
  assert.ok(drawer, 'Clicking fund name must open inline editor right below row');
  assert.ok(host.querySelector('[data-reserve-inline-row="DP-DULICH"]'), 'Inline row must sit in desktop table');

  const nameInp = drawer.querySelector('[data-rf-field="label"]');
  const budgetInp = drawer.querySelector('[data-rf-field="annualBudget"]');
  const fromSel = drawer.querySelector('[data-rf-field="fromMonth"]');
  const toSel = drawer.querySelector('[data-rf-field="toMonth"]');
  const unsavedBadge = drawer.querySelector('[data-rf-unsaved-badge="true"]');
  assert.equal(unsavedBadge.hidden, true, 'Unsaved badge starts hidden before edits');

  // Type 120,000,000 -> badge shows Chưa lưu, preview T1..T12 shows 10,000,000
  budgetInp.value = '120,000,000';
  budgetInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  assert.equal(unsavedBadge.hidden, false, 'Unsaved badge must show Chưa lưu after change');
  assert.ok(drawer.querySelector('[data-rf-split-summary="true"]').textContent.includes('Chia đều 12 tháng'));
  assert.ok(drawer.querySelector('[data-rf-split-summary="true"]').textContent.includes('10,000,000đ / tháng'));
  assert.equal(drawer.querySelectorAll('[data-rf-preview-month]').length, 12);
  assert.equal(drawer.querySelector('[data-rf-preview-month="1"] .ops-rf-preview-v').textContent.trim(), '10,000,000');
  assert.equal(drawer.querySelector('[data-rf-preview-month="12"] .ops-rf-preview-v').textContent.trim(), '10,000,000');
  assert.ok(drawer.querySelector('[data-rf-preview-total="true"]').textContent.includes('120,000,000đ'));

  // 2) Click Hủy -> closes cleanly with 0 API calls & 0 data mutation
  drawer.querySelector('[data-action="cancel-reserve-inline-editor"]').click();
  assert.equal(host.querySelector('[data-reserve-inline-editor]'), null);
  assert.equal(saveCalls.length, 0);
  assert.equal(host.querySelector('[data-reserve-kpi="annual"] .ops-rf-kpi-val').textContent.trim(), '0đ');

  // 3) Re-open, rename + set 100,000,000 over 04..06 (remainder on T6!), click Lưu phân bổ
  host.querySelector('[data-action="open-reserve-fund-detail"][data-fund-code="DP-DULICH"]').click();
  const drawer2 = host.querySelector('[data-reserve-inline-editor="DP-DULICH"]');
  const n2 = drawer2.querySelector('[data-rf-field="label"]');
  const b2 = drawer2.querySelector('[data-rf-field="annualBudget"]');
  const f2 = drawer2.querySelector('[data-rf-field="fromMonth"]');
  const t2 = drawer2.querySelector('[data-rf-field="toMonth"]');
  n2.value = 'Du lịch công ty 2027';
  n2.dispatchEvent(new win.Event('input', { bubbles: true }));
  b2.value = '100,000,000';
  b2.dispatchEvent(new win.Event('input', { bubbles: true }));
  f2.value = '4';
  f2.dispatchEvent(new win.Event('change', { bubbles: true }));
  t2.value = '6';
  t2.dispatchEvent(new win.Event('change', { bubbles: true }));

  assert.equal(drawer2.querySelector('[data-rf-preview-month="1"] .ops-rf-preview-v').textContent.trim(), '0');
  assert.equal(drawer2.querySelector('[data-rf-preview-month="4"] .ops-rf-preview-v').textContent.trim(), '33,333,333');
  assert.equal(drawer2.querySelector('[data-rf-preview-month="5"] .ops-rf-preview-v').textContent.trim(), '33,333,333');
  assert.equal(drawer2.querySelector('[data-rf-preview-month="6"] .ops-rf-preview-v').textContent.trim(), '33,333,334');
  assert.equal(drawer2.querySelector('[data-rf-preview-month="7"] .ops-rf-preview-v').textContent.trim(), '0');

  drawer2.querySelector('[data-action="save-reserve-inline-editor"]').click();
  await tick(40);
  assert.equal(saveCalls.length, 1);
  assert.equal(saveCalls[0].code, 'DP-DULICH', 'Renaming fund MUST preserve original DP code');
  assert.equal(saveCalls[0].label, 'Du lịch công ty 2027');
  assert.equal(saveCalls[0].annualBudget, 100000000);
  assert.equal(saveCalls[0].fromMonth, 4);
  assert.equal(saveCalls[0].toMonth, 6);
  assert.equal(host.querySelector('[data-reserve-kpi="annual"] .ops-rf-kpi-val').textContent.trim(), '100,000,000đ');
  assert.equal(host.querySelector('[data-reserve-kpi="accrued"] .ops-rf-kpi-val').textContent.trim(), '100,000,000đ');
  assert.ok(host.textContent.includes('Du lịch công ty 2027'));

  // 4) Click "+ Tạo quỹ" -> create 6th fund -> list becomes "6 quỹ dự phòng" and KPI updates to 160,000,000đ
  host.querySelector('[data-action="open-create-reserve-fund"]').click();
  const createDrawer = host.querySelector('[data-reserve-inline-editor="__NEW__"]');
  assert.ok(createDrawer, '+ Tạo quỹ must open inline create drawer');
  const cn = createDrawer.querySelector('[data-rf-field="label"]');
  const cb = createDrawer.querySelector('[data-rf-field="annualBudget"]');
  cn.value = 'Đào tạo nội bộ';
  cn.dispatchEvent(new win.Event('input', { bubbles: true }));
  cb.value = '60,000,000';
  cb.dispatchEvent(new win.Event('input', { bubbles: true }));
  createDrawer.querySelector('[data-action="save-reserve-inline-editor"]').click();
  await tick(40);

  assert.equal(createCalls.length, 1);
  assert.equal(createCalls[0].label, 'Đào tạo nội bộ');
  assert.equal(host.querySelector('[data-reserve-fund-count="6"]').textContent.trim(), '6 quỹ dự phòng');
  assert.ok(host.querySelector('[data-dp-code="DP-DAO-TAO-NOI-BO"]'));
  assert.equal(host.querySelector('[data-reserve-kpi="annual"] .ops-rf-kpi-val').textContent.trim(), '160,000,000đ');

  // 5) Mobile accordion inline edit on fund with history (DP-YEP): shows 'Chỉnh quỹ' + history link, ZERO delete button
  host.querySelector('[data-action="open-reserve-fund-detail-mobile"][data-fund-code="DP-YEP"]').click();
  const mDrawer = host.querySelector('[data-reserve-mobile-item="DP-YEP"] [data-reserve-inline-editor="DP-YEP"]');
  assert.ok(mDrawer, 'Mobile tap must open inline editor under mobile accordion header');
  assert.ok(mDrawer.textContent.includes('Chỉnh quỹ'));
  assert.ok(mDrawer.querySelector('[data-action="open-reserve-fund-history"]'));
  assert.equal(mDrawer.querySelector('[data-action="delete-reserve-fund"]'), null, 'Funds with history must NEVER have delete button');

  cleanup();
  await win.happyDOM.close();
});

test('v6.11.62 [TC03] M35.18 RBAC Read-Only Enforcement: Payment Accountant (NV007) & Sales see 0 "+ Tạo quỹ" and cannot open inline editor', async () => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });

  for (const roActor of [ACTOR_SALES, { ...ACTOR_FOUNDER, isPersonaReadOnly: true }]) {
    const host = win.document.createElement('div');
    win.document.body.appendChild(host);
    const cleanup = await hubMod.mountOpsFinanceHubView(host, {
      doc: win.document,
      actor: roActor,
      bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
      client: {
        getReserveFund2027: async () => ({
          ok: true,
          canEdit: false,
          items: [
            { code: 'DP-DULICH', label: 'Du lịch nhân sự', budgetConfigured: false, actualNetSpend: 0, transactions: [] }
          ]
        }),
        getReport2027SevenGroups: async () => ({ groups: [] })
      }
    }, { section: 'reports', subTab: 'report_2027_dp', year: 2027, month: 6 });

    assert.equal(host.querySelector('[data-action="open-create-reserve-fund"]'), null, 'Read-only role must NEVER see + Tạo quỹ');
    host.querySelector('[data-action="open-reserve-fund-detail"][data-fund-code="DP-DULICH"]').click();
    assert.equal(host.querySelector('[data-reserve-inline-editor]'), null, 'Read-only role must NEVER open inline editor');
    assert.ok(win.document.querySelector('[data-reserve-detail-modal="DP-DULICH"]'), 'Read-only role gets read-only detail view');
    cleanup();
  }

  await win.happyDOM.close();
});

test('v6.11.62 [TC04] M35.18 Dynamic Reserve Fund Catalog (6th+ fund) in OpsOutsideVoucherModal.js & OpsFinanceDrawer.js', async () => {
  const ovMod = await importEsm('src', 'views', 'ops', 'OpsOutsideVoucherModal.js');
  const drawerMod = await importEsm('src', 'views', 'ops', 'OpsFinanceDrawer.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });

  const dynamic6Funds = [
    { code: 'DP-DULICH', label: 'Du lịch nhân sự' },
    { code: 'DP-YEP', label: 'YEP / Tổng kết năm' },
    { code: 'DP-THUONG', label: 'Thưởng dự kiến' },
    { code: 'DP-PHUCLOI', label: 'Phúc lợi nhân sự' },
    { code: 'DP-KHAC', label: 'Dự phòng khác' },
    { code: 'DP-DAO-TAO', label: 'Đào tạo nội bộ' }
  ];
  const createdVouchers = [];
  const classifySaves = [];
  const sharedClient = {
    getReserveFund2027: async () => ({ ok: true, items: dynamic6Funds }),
    listVouchers: async () => ({ vouchers: [], closures: [], summary: {} }),
    createVoucher: async (p) => { createdVouchers.push(p); return { ok: true, voucherNo: 'PC1088', voucher: { voucherNo: 'PC1088', ...p } }; },
    listCashflowClassify: async () => ({
      ok: true,
      items: [{ id: 'CF1', txId: 'GD_CF_1', voucherNo: 'PC0099', content: 'Chi đào tạo', amountVnd: 2000000, statementDate: '2027-02-10' }]
    }),
    saveCashflowClassify: async (p) => { classifySaves.push(p); return { ok: true }; }
  };

  // 1) OpsOutsideVoucherModal: selecting QUY_DU_PHONG loads 6th fund DP-DAO-TAO and sends reserveFundCode
  const hostOv = win.document.createElement('div');
  win.document.body.appendChild(hostOv);
  const modal = ovMod.openOutsideVoucherModal({
    voucherType: 'PC',
    client: sharedClient,
    actor: ACTOR_KTTH,
    doc: win.document,
    hostEl: hostOv
  });
  const formOv = hostOv.querySelector('[data-outside-voucher-form="true"]');
  const catOv = formOv.querySelector('[data-field="category30"]');
  const rfWrapOv = formOv.querySelector('[data-reserve-fund-field-wrap="true"]');
  const rfSelOv = formOv.querySelector('[data-field="reserveFundCode"]');
  assert.equal(rfWrapOv.hidden, true);

  catOv.value = 'QUY_DU_PHONG';
  catOv.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(30);
  assert.equal(rfWrapOv.hidden, false);
  assert.ok(Array.from(rfSelOv.options).some((o) => o.value === 'DP-DAO-TAO' && o.textContent.includes('Đào tạo nội bộ')), 'Outside voucher modal must load 6th+ dynamic fund');

  formOv.querySelector('[data-field="amount"]').value = '2.000.000';
  rfSelOv.value = 'DP-DAO-TAO';
  formOv.querySelector('[data-field="partyName"]').value = 'Trung tâm đào tạo';
  formOv.querySelector('[data-field="reason"]').value = 'Chi đào tạo quý 1';
  formOv.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await tick(30);
  assert.equal(createdVouchers.length, 1);
  assert.equal(createdVouchers[0].reserveFundCode, 'DP-DAO-TAO');
  modal.close();

  // 2) OpsOutsideVoucherModal -> Cashflow Classify (Mẫu 5): dynamic 6th fund
  const hostCf = win.document.createElement('div');
  win.document.body.appendChild(hostCf);
  const cCf = await ovMod.mountOpsCashflowClassifySection(hostCf, {
    doc: win.document,
    actor: ACTOR_KTTH,
    client: sharedClient
  });
  await tick(30);
  const cfCatSel = hostCf.querySelector('[data-cf-field="category"]');
  cfCatSel.value = 'QUY_DU_PHONG';
  cfCatSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  const cfRfSel = hostCf.querySelector('[data-cf-field="reserveFundCode"]');
  assert.ok(Array.from(cfRfSel.options).some((o) => o.value === 'DP-DAO-TAO'), 'Cashflow classify must list 6th+ dynamic fund');
  cfRfSel.value = 'DP-DAO-TAO';
  cfRfSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  hostCf.querySelector('[data-action="cf-save-classify"]').click();
  await tick(30);
  assert.equal(classifySaves.length, 1);
  assert.equal(classifySaves[0].reserveFundCode, 'DP-DAO-TAO');
  cCf();

  // 3) OpsFinanceDrawer -> Order PC drawer form: dynamic 6th fund
  const hostDr = win.document.createElement('div');
  win.document.body.appendChild(hostDr);
  const drawer = drawerMod.openOpsFinanceDrawer(
    { orderCode: 'TIMESBK9901', totalReceivable: 10000000, totalPayable: 8000000, actualPaid: 0 },
    { doc: win.document, actor: ACTOR_KTTH, bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } }, client: sharedClient },
    hostDr
  );
  await tick(20);
  hostDr.querySelector('[data-action="create-pc"]').click();
  const drForm = hostDr.querySelector('[data-voucher-form="PC"]');
  const drCat30 = drForm.querySelector('[data-field="category30"]');
  drCat30.value = 'QUY_DU_PHONG';
  drCat30.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(30);
  const drRfSel = drForm.querySelector('[data-field="reserve-fund-code"]');
  assert.ok(Array.from(drRfSel.options).some((o) => o.value === 'DP-DAO-TAO'), 'FinanceDrawer PC form must load 6th+ dynamic fund');
  drawer.close();

  // 4) OpsFinanceDrawer -> OpEx form: dynamic 6th fund
  const hostOpex = win.document.createElement('div');
  win.document.body.appendChild(hostOpex);
  const cOpex = await drawerMod.renderOpsFinanceVouchersView(hostOpex, {
    doc: win.document,
    actor: ACTOR_KTTH,
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: sharedClient
  }, { focusOpex: true });
  await tick(20);
  const opexForm = hostOpex.querySelector('[data-opex-create-form="true"]');
  const opexCat = opexForm.querySelector('[data-field="category30"]');
  opexCat.value = 'QUY_DU_PHONG';
  opexCat.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(30);
  const opexRfSel = opexForm.querySelector('[data-field="reserve-fund-code"]');
  assert.ok(Array.from(opexRfSel.options).some((o) => o.value === 'DP-DAO-TAO'), 'OpEx form must load 6th+ dynamic fund');
  cOpex();

  await win.happyDOM.close();
});

test('v6.11.62 [TC05] M35.12 Accounting Comma Integer .xlsx Exports (OpsFinanceHubView & OpsCustomerReportExport): [$-409]#,##0 & +/-/0 integers', async () => {
  const hubMod = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
  const crmExpMod = await importEsm('src', 'views', 'ops', 'OpsCustomerReportExport.js');

  // 1) Reserve Funds 2027 .xlsx export
  const rfRes = hubMod.exportReserveFunds2027Xlsx({
    year: 2027,
    month: 6,
    download: false,
    items: [
      { code: 'DP-DULICH', label: 'Du lịch nhân sự', budgetConfigured: true, annualBudget: '120.000.000đ', accruedYtd: 60000000, actualNetSpend: 0, remainingBudget: 120000000, fromMonth: 1, toMonth: 12, monthlyPlan: new Array(12).fill(10000000) },
      { code: 'DP-DAO-TAO', label: 'Đào tạo nội bộ', budgetConfigured: true, annualBudget: 5000000, accruedYtd: 2500000, actualNetSpend: 5250000, remainingBudget: -250000, fromMonth: 1, toMonth: 12, monthlyPlan: new Array(12).fill(416666) }
    ]
  });
  assert.equal(rfRes.ok, true);
  const rfEntries = extractZipStoreEntries(rfRes.bytes);
  assert.ok(rfEntries.get('xl/styles.xml').includes('formatCode="[$-409]#,##0;-[$-409]#,##0;0"'), 'Reserve xlsx must use US-comma accounting numFmt');
  const rfSheet = rfEntries.get('xl/worksheets/sheet1.xml');
  assert.ok(rfSheet.includes('<v>120000000</v>'), 'Dot-formatted budget must coerce to clean integer');
  assert.ok(rfSheet.includes('<v>-250000</v>'), 'Negative remainingBudget must stay integer <v>-250000</v>');
  assert.ok(rfSheet.includes('<v>0</v>'), 'Zero spend must stay integer <v>0</v>');

  // 2) Report 2027 .xlsx export
  const repRes = hubMod.exportReport2027Xlsx({
    year: 2027,
    month: 6,
    download: false,
    groups: [
      { id: 'REVENUE_AND_GROSS_PROFIT', order: 1, label: 'Doanh thu & Lợi nhuận gộp', actual: { VPPT: '1.500.000', VPDN: 0, VPHN: -120000, HQ: 2000000, TOTAL: 3380000 } }
    ]
  });
  const repEntries = extractZipStoreEntries(repRes.bytes);
  assert.ok(repEntries.get('xl/styles.xml').includes('formatCode="[$-409]#,##0;-[$-409]#,##0;0"'));
  const repSheet = repEntries.get('xl/worksheets/sheet1.xml');
  assert.ok(repSheet.includes('<v>1500000</v>'));
  assert.ok(repSheet.includes('<v>-120000</v>'));
  assert.ok(repSheet.includes('<v>3380000</v>'));

  // 3) OpsCustomerReportExport .xlsx export with formatted dot/comma/negative adjustment strings
  const crmRes = crmExpMod.exportFounderCrmMonthlyXlsx({
    periodLabel: '2027-06',
    tabs: {
      performance: {
        rows: [
          { profileCode: 'C0001', customerType: 'CTV', totalRevenueVnd: '45.000.000đ', totalProfitVnd: '6,500,000', ordersCount: 3, roomNights: 9 }
        ]
      },
      debts: {
        rows: [
          { profileCode: 'C0001', customerType: 'CTV', openingBalanceVnd: 0, incurredVnd: '10.000.000', receivedReconciledVnd: '10,500,000', adjustmentRefundVnd: '-250.000đ', endingBalanceVnd: '-750,000' }
        ]
      }
    }
  }, { download: false });
  const crmEntries = extractZipStoreEntries(crmRes.bytes);
  assert.ok(crmEntries.get('xl/styles.xml').includes('formatCode="[$-409]#,##0;-[$-409]#,##0;0"'));
  const crmSheet1 = crmEntries.get('xl/worksheets/sheet1.xml');
  const crmSheet2 = crmEntries.get('xl/worksheets/sheet2.xml');
  assert.ok(crmSheet1.includes('<v>45000000</v>'), 'Formatted revenue string must coerce to integer');
  assert.ok(crmSheet1.includes('<v>6500000</v>'), 'Formatted profit string must coerce to integer');
  assert.ok(crmSheet2.includes('<v>-250000</v>'), 'Negative dot-formatted adjustment must coerce to integer -250000');
  assert.ok(crmSheet2.includes('<v>-750000</v>'), 'Negative ending balance must coerce to integer -750000');
  assert.equal(crmSheet2.includes('10.000.000'), false, 'No dot-formatted string money cells allowed in numeric columns');
});

test('v6.11.62 [TC06] Hygiene: Zero Unicode Emoji & Zero External CDN across all w1-reserve-export owned files', () => {
  const files = [
    'src/views/ops/OpsFinanceHubView.js',
    'src/views/ops/OpsOutsideVoucherModal.js',
    'src/views/ops/OpsFinanceDrawer.js',
    'src/views/ops/OpsCustomerReportExport.js',
    'tests/v61162_t35_b1_reserve_export.test.cjs'
  ];
  for (const rel of files) {
    const src = read(rel);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `Zero-CDN violation in ${rel}`);
  }
});
