'use strict';

/**
 * Times Travel CTV v6.11.90 (T36 Lần 3 — Khu làm việc 22-item Guides)
 * Verifies:
 *  1. Complete 22-item matrix & faithful content in OpsWorkspaceGuideData.js
 *  2. 7 distinct roles with permission-safe personalized content
 *  3. Mục 20: 3 distinct tab guides (kpi / payroll / commission) + zero-data-loss "?" toggle (Desktop & Mobile)
 *  4. OpsWorkspaceApp.js role/screen guide modal: screen mapping, collapsible 01 & 22, close via ×/Đã hiểu/backdrop/Escape, focus restore, zero data loss
 *  5. OpsReconcileView.js role-tailored note inside existing guide panel, zero new buttons
 *  6. Strict hygiene: zero Unicode Emoji, zero external CDN, zero legacy domain, zero dev jargon in user-facing guide texts
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const ROOT = path.resolve(__dirname, '..');
const importEsm = (...parts) => import(pathToFileURL(path.join(ROOT, ...parts)).href);
const readRepo = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;
const LEGACY_DOMAIN_RE = new RegExp('github\\.io', 'i');
const DEV_JARGON_RE = /\b(?:localStorage|sessionStorage|API|JSON|endpoint|payload|schema|webhook|backend|frontend|DOM|regex|Playwright|Firestore|debug|mock|smoke|deploy|script|IT viewer)\b|kiểm thử/i;

const ROLE_ACTORS = Object.freeze({
  sales: { email: 'sales.a@timestravel.vn', staffId: 'NV021', staffRole: 'sales', isSales: true },
  operator: { email: 'op.a@timestravel.vn', staffId: 'NV030', staffRole: 'operator', isOperator: true },
  manager: { email: 'mgr.dn@timestravel.vn', staffId: 'NV013', staffRole: 'manager', isManager: true, branchCode: 'VPĐN' },
  founder: { email: 'founder@timestravel.vn', staffId: 'NV001', staffRole: 'founder', isFounder: true, isSuperAdmin: true },
  accountant_general: { email: 'nv005@timestravel.vn', staffId: 'NV005', staffRole: 'accountant_general', isGeneralAccountant: true, isAccountant: true, accountingSubrole: 'accountant_general' },
  accountant_tax: { email: 'ktthue@timestravel.vn', staffId: 'NV006', staffRole: 'accountant_tax', isTaxAccountant: true, accountingSubrole: 'accountant_tax' },
  accountant_payment: { email: 'kttt@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', isPaymentAccountant: true, accountingSubrole: 'accountant_payment' }
});

function makeDomEnv(width = 1280) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 900 });
  win.innerWidth = width;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);
  return { win, doc, root, host };
}

function collectGuideText(guide) {
  return [
    guide.title,
    guide.roleLabel,
    guide.purpose,
    guide.intro,
    guide.note,
    ...(guide.controls || []),
    ...(guide.actions || []),
    ...(guide.notes || []),
    ...(guide.bullets || [])
  ].filter(Boolean).join('\n');
}

test('v6.11.90 [1/6] All 22 items exist in KLV_GUIDE_ITEMS_22 & KLV_GUIDE_COVERAGE_MATRIX with honest statuses', async () => {
  const mod = await importEsm('src', 'utils', 'OpsWorkspaceGuideData.js');
  const expectedNums = Array.from({ length: 22 }, (_, i) => String(i + 1).padStart(2, '0'));
  const allowedStatuses = new Set(['HAS_GUIDE_BTN', 'HAS_Q_BTN_TABBED', 'PARTIAL_Q_VOUCHER_ONLY', 'NO_Q_BTN_YET']);

  assert.deepEqual(Object.keys(mod.KLV_GUIDE_ITEMS_22).sort(), expectedNums);
  assert.equal(mod.KLV_GUIDE_COVERAGE_MATRIX.length, 22);
  assert.deepEqual(mod.KLV_GUIDE_COVERAGE_MATRIX.map((x) => x.num), expectedNums);

  for (const row of mod.KLV_GUIDE_COVERAGE_MATRIX) {
    assert.ok(allowedStatuses.has(row.status), `Invalid status for ${row.num}: ${row.status}`);
    assert.ok(row.title && row.route && row.existingTrigger, `Incomplete matrix row ${row.num}`);
    const item = mod.KLV_GUIDE_ITEMS_22[row.num];
    assert.ok(item && item.purpose && item.controls.length >= 1 && item.actions.length >= 1 && item.notes.length >= 1, `Incomplete item ${row.num}`);
  }
  const m20 = mod.KLV_GUIDE_COVERAGE_MATRIX.find((x) => x.num === '20');
  assert.equal(m20.status, 'HAS_Q_BTN_TABBED');
  for (const num of ['07', '08', '10', '16', '17']) {
    const row = mod.KLV_GUIDE_COVERAGE_MATRIX.find((x) => x.num === num);
    assert.equal(row.status, 'HAS_GUIDE_BTN', `Matrix item ${num} must be HAS_GUIDE_BTN`);
  }
});

test('v6.11.90 [2/6] All 7 roles resolve distinctly with strict permission hygiene', async () => {
  const mod = await importEsm('src', 'utils', 'OpsWorkspaceGuideData.js');

  for (const [expectedKey, actor] of Object.entries(ROLE_ACTORS)) {
    assert.equal(mod.resolveDetailedGuideRoleKey(actor), expectedKey);
  }
  assert.equal(mod.resolveDetailedGuideRoleKey({ staffRole: 'dieu_hanh' }), 'operator');
  assert.equal(mod.resolveDetailedGuideRoleKey({ staffRole: 'ops_operator' }), 'operator');
  assert.equal(mod.resolveDetailedGuideRoleKey({ staffRole: 'op' }), 'operator');
  assert.equal(mod.resolveDetailedGuideRoleKey({ staffRole: 'agm' }), 'manager');
  assert.equal(mod.resolveDetailedGuideRoleKey({ staffRole: 'team_lead' }), 'manager');
  assert.equal(mod.resolveDetailedGuideRoleKey({ staffRole: 'branch_manager' }), 'manager');
  assert.equal(mod.resolveDetailedGuideRoleKey({ staffRole: 'director' }), 'manager');
  assert.equal(mod.resolveDetailedGuideRoleKey({ staffRole: 'admin_it' }), 'founder');

  // Every role gets genuinely different guide text on Dashboard and Finance
  const dashTexts = new Set(Object.values(ROLE_ACTORS).map((a) => collectGuideText(mod.resolveScreenGuide('dashboard', {}, a))));
  assert.equal(dashTexts.size, 7, 'All 7 roles must receive distinct Dashboard guides');

  const finTexts = new Set(Object.values(ROLE_ACTORS).map((a) => collectGuideText(mod.resolveScreenGuide('finance', { subTab: 'reconcile' }, a))));
  assert.equal(finTexts.size, 7, 'All 7 roles must receive distinct Finance/Reconcile guides');

  // Sales strict permission hygiene
  const salesDash = collectGuideText(mod.resolveScreenGuide('dashboard', {}, ROLE_ACTORS.sales));
  const salesVat = collectGuideText(mod.resolveScreenGuide('invoices', {}, ROLE_ACTORS.sales));
  const salesComm = collectGuideText(mod.resolveCommissionTabGuide('commission', ROLE_ACTORS.sales));
  const salesOrders = collectGuideText(mod.resolveScreenGuide('orders', {}, ROLE_ACTORS.sales));
  const salesAll = [salesDash, salesVat, salesComm, salesOrders].join('\n');

  assert.ok(salesDash.includes('không xác nhận thực thu'));
  assert.ok(salesDash.includes('không tự sửa chỉ tiêu'));
  assert.ok(salesVat.includes('không phát hành hay khóa hóa đơn VAT'));
  assert.ok(salesComm.includes('không đọc số hoa hồng nhân viên khác'));
  assert.equal(/bấm Kiểm tra & chốt kỳ|Thiết lập quy chế hoa hồng|phê duyệt các đề xuất Cấn trừ|xác nhận đã xuất VAT 1 chạm/i.test(salesAll), false, 'Sales guide must NEVER instruct admin/accountant actions');

  // Tax Accountant focuses strictly on VAT
  const taxDash = collectGuideText(mod.resolveScreenGuide('dashboard', {}, ROLE_ACTORS.accountant_tax));
  const taxVat = collectGuideText(mod.resolveScreenGuide('invoices', {}, ROLE_ACTORS.accountant_tax));
  assert.ok(taxDash.includes('Báo cáo thuế 4 tab'));
  assert.ok(taxVat.includes('Báo cáo thuế 4 tab'));
  assert.ok(taxDash.includes('không xử lý lệnh chi NCC'));

  // Operator strict permission hygiene
  const opDash = collectGuideText(mod.resolveScreenGuide('dashboard', {}, ROLE_ACTORS.operator));
  assert.ok(opDash.includes('OP không duyệt chi'));
  assert.ok(opDash.includes('không chốt kỳ hoa hồng'));

  // Payment Accountant strict scope
  const payGuide = collectGuideText(mod.resolveScreenGuide('finance', { section: 'payment' }, ROLE_ACTORS.accountant_payment));
  assert.ok(payGuide.includes('đủ thu mới chi'));
  assert.ok(payGuide.includes('Kế toán Tổng hợp duyệt'));
});

test('v6.11.90 [3/6] Mục 20: 3 DISTINCT tab guides (kpi/payroll/commission) & zero-data-loss "?" toggle on Desktop and Mobile', async () => {
  const mod = await importEsm('src', 'utils', 'OpsWorkspaceGuideData.js');
  const kpiG = mod.resolveCommissionTabGuide('kpi', ROLE_ACTORS.founder);
  const payG = mod.resolveCommissionTabGuide('payroll', ROLE_ACTORS.founder);
  const comG = mod.resolveCommissionTabGuide('commission', ROLE_ACTORS.founder);

  assert.equal(kpiG.title, 'Hướng dẫn KPI (2027)');
  assert.equal(payG.title, 'Hướng dẫn Lương & Bảo hiểm');
  assert.equal(comG.title, 'Hướng dẫn Hoa hồng (2027)');
  assert.ok(collectGuideText(kpiG).includes('Chưa giao KPI'));
  assert.ok(collectGuideText(kpiG).includes('không lấy ngày check-out thay cho kỳ đặt'));
  assert.ok(collectGuideText(payG).includes('Tab Phân bổ chi phí nằm ở Phân loại chi, không ở Lương'));
  assert.ok(collectGuideText(comG).includes('Chờ công thức'));
  assert.ok(collectGuideText(comG).includes('6.000.000đ/tháng'));
  assert.ok(collectGuideText(comG).includes('Năm 1: 10%'));
  assert.ok(collectGuideText(comG).includes('Năm 2: 5%'));
  assert.ok(collectGuideText(comG).includes('Thưởng điểm QR Tingee'));
  assert.ok(collectGuideText(comG).includes('KHÔNG áp khấu trừ giữ lại 5%'));

  // Live DOM check in OpsCommissionView.js
  const { renderOpsCommissionView } = await importEsm('src', 'views', 'ops', 'OpsCommissionView.js');
  const env = makeDomEnv(1280);
  const cleanup = await renderOpsCommissionView(env.host, {
    doc: env.doc,
    rootEl: env.root,
    actor: ROLE_ACTORS.founder,
    client: {
      _request: async () => ({ ok: true, items: [] }),
      getMonthlyCommissionBoard: async () => ({ ok: true, ym: '2027-01', rows: [] })
    },
    onToast: () => {}
  }, { ym: '2027-01', mainTab: 'kpi' });
  await settle(60);

  // Switch to KPI tab explicitly if Founder defaulted to commission
  const kpiTabBtn = env.host.querySelector('[data-comm-main-tab="kpi"]');
  kpiTabBtn.click();
  await settle(30);

  const searchInput = env.host.querySelector('input[type="search"]');
  assert.ok(searchInput, 'KPI search input must exist for DOM identity check');
  searchInput.value = 'NV022 test draft';

  const deskBtn = env.host.querySelector('[data-action="toggle-comm-help"]');
  const mobBtn = env.host.querySelector('[data-action="toggle-comm-help-mobile"]');
  assert.ok(deskBtn && mobBtn, 'Both Desktop and Mobile ? buttons exist');

  // Toggle Desktop ? ON then OFF
  deskBtn.click();
  let box = env.host.querySelector('[data-comm-help-inline="true"]');
  assert.ok(box && box.textContent.includes('Hướng dẫn KPI (2027)'));
  assert.equal(env.host.querySelector('input[type="search"]'), searchInput, 'Input DOM node MUST be identical after opening desktop ?');
  assert.equal(searchInput.value, 'NV022 test draft');

  deskBtn.click();
  assert.equal(env.host.querySelector('[data-comm-help-inline="true"]'), null);
  assert.equal(env.host.querySelector('input[type="search"]'), searchInput, 'Input DOM node MUST be identical after closing desktop ?');
  assert.equal(searchInput.value, 'NV022 test draft');

  // Toggle Mobile ? ON then OFF
  mobBtn.click();
  box = env.host.querySelector('[data-comm-help-inline="true"]');
  assert.ok(box && box.textContent.includes('Hướng dẫn KPI (2027)'));
  assert.equal(env.host.querySelector('input[type="search"]'), searchInput, 'Input DOM node MUST be identical after opening mobile ?');
  assert.equal(searchInput.value, 'NV022 test draft');
  mobBtn.click();
  assert.equal(env.host.querySelector('[data-comm-help-inline="true"]'), null);
  assert.equal(env.host.querySelector('input[type="search"]'), searchInput);
  assert.equal(searchInput.value, 'NV022 test draft');

  // Re-open and verify switching tabs shows 3 distinct guides
  deskBtn.click();
  assert.equal(env.host.querySelector('[data-comm-help-inline="true"]').getAttribute('data-comm-help-tab'), 'kpi');

  env.host.querySelector('[data-comm-main-tab="payroll"]').click();
  await settle(25);
  box = env.host.querySelector('[data-comm-help-inline="true"]');
  assert.equal(box.getAttribute('data-comm-help-tab'), 'payroll');
  assert.ok(box.textContent.includes('Hướng dẫn Lương & Bảo hiểm'));
  assert.ok(box.textContent.includes('Tab Phân bổ chi phí nằm ở Phân loại chi, không ở Lương'));

  env.host.querySelector('[data-comm-main-tab="commission"]').click();
  await settle(25);
  box = env.host.querySelector('[data-comm-help-inline="true"]');
  assert.equal(box.getAttribute('data-comm-help-tab'), 'commission');
  assert.ok(box.textContent.includes('Hướng dẫn Hoa hồng (2027)'));
  assert.ok(box.textContent.includes('Chờ công thức'));

  cleanup();
  await env.win.happyDOM.close();
});

test('v6.11.90 [4/6] OpsWorkspaceApp.js modal maps screens accurately, closes via ×/Đã hiểu/backdrop/Escape, preserves DOM & focus', async () => {
  const mod = await importEsm('src', 'utils', 'OpsWorkspaceGuideData.js');
  assert.equal(mod.resolveScreenGuide('quick-order', {}, ROLE_ACTORS.sales).itemNumber, '07');
  assert.equal(mod.resolveScreenGuide('create-order', {}, ROLE_ACTORS.sales).itemNumber, '08');
  assert.equal(mod.resolveScreenGuide('detailed-order', {}, ROLE_ACTORS.sales).itemNumber, '08');
  assert.equal(mod.resolveScreenGuide('customers', {}, ROLE_ACTORS.sales).itemNumber, '09');
  assert.equal(mod.resolveScreenGuide('orders', {}, ROLE_ACTORS.sales).itemNumber, '10');
  assert.equal(mod.resolveScreenGuide('orders', { subTab: 'ctv_requests' }, ROLE_ACTORS.sales).itemNumber, '06');
  assert.equal(mod.resolveScreenGuide('order-detail', {}, ROLE_ACTORS.sales).itemNumber, '11');
  assert.equal(mod.resolveScreenGuide('email-preview', {}, ROLE_ACTORS.sales).itemNumber, '12');
  assert.equal(mod.resolveScreenGuide('email-preview', { recipient: 'customer' }, ROLE_ACTORS.sales).itemNumber, '13');
  assert.equal(mod.resolveScreenGuide('invoices', {}, ROLE_ACTORS.accountant_tax).itemNumber, '15');
  assert.equal(mod.resolveScreenGuide('suppliers', {}, ROLE_ACTORS.sales).itemNumber, '16');
  assert.equal(mod.resolveScreenGuide('finance', { subTab: 'reconcile' }, ROLE_ACTORS.accountant_general).itemNumber, '14 & 17');
  assert.equal(mod.resolveScreenGuide('finance', { section: 'debt' }, ROLE_ACTORS.sales).itemNumber, '18');
  assert.equal(mod.resolveScreenGuide('finance', { section: 'payment' }, ROLE_ACTORS.accountant_payment).itemNumber, '19');
  assert.equal(mod.resolveScreenGuide('loyalty', {}, ROLE_ACTORS.sales).itemNumber, '21');

  // Mount live OpsWorkspaceApp on dashboard
  const { openOpsWorkspace } = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 1280, height: 900 });
  const doc = win.document;

  const client = {
    getBootstrap: async () => ({ ok: true, actor: ROLE_ACTORS.sales, config: { activeDataEnv: 'pilot', gmailSendMode: 'preview_only' } }),
    listOpsNotifications: async () => ({ ok: true, notifications: [], unreadCount: 0 }),
    listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } }),
    checkOverdueCtvRequests30m: async () => ({ ok: true, overdueCount: 0 }),
    fetchCatalogIndex: async () => [],
    getRoleDashboardV696: async () => ({ ok: true, roleKey: 'sales', kpiCards: {}, priorityToday: [] })
  };

  const handle = await openOpsWorkspace({
    initialRoute: 'dashboard',
    doc,
    actor: ROLE_ACTORS.sales,
    client
  });
  await settle(70);

  // Inject an unsaved textarea inside the mounted viewHost to prove zero data loss
  const viewHost = handle.rootEl.querySelector('.ops-view-host') || handle.rootEl.querySelector('main');
  const draftField = doc.createElement('textarea');
  draftField.id = 'unsaved-draft-probe';
  draftField.value = 'Ghi chú chưa lưu khách A';
  viewHost.appendChild(draftField);
  draftField.focus();

  const openGuideBtn = handle.rootEl.querySelector('[data-action="open-ops-role-guide"]');
  assert.ok(openGuideBtn, 'Existing menu guide button present');

  // 1) Open & close via Escape
  openGuideBtn.click();
  let modal = handle.rootEl.querySelector('[data-ops-role-guide-modal="1"]');
  assert.ok(modal, 'Guide modal opens');
  assert.equal(modal.querySelector('.ops-guide-modal').getAttribute('data-ops-guide-item'), '02');
  assert.ok(modal.querySelector('[data-ops-guide-extra="01"]'), 'Dashboard includes collapsible Mục 01');
  assert.ok(modal.querySelector('[data-ops-guide-extra="22"]'), 'Dashboard includes collapsible Mục 22');

  doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(handle.rootEl.querySelector('[data-ops-role-guide-modal="1"]'), null, 'Escape closes modal');
  assert.equal(handle.rootEl.querySelector('#unsaved-draft-probe'), draftField, 'DOM node preserved after Escape');
  assert.equal(draftField.value, 'Ghi chú chưa lưu khách A');
  assert.equal(doc.activeElement, draftField, 'Focus restored after Escape');

  // 2) Open & close via × button
  openGuideBtn.click();
  modal = handle.rootEl.querySelector('[data-ops-role-guide-modal="1"]');
  modal.querySelector('.ops-modal-close').click();
  assert.equal(handle.rootEl.querySelector('[data-ops-role-guide-modal="1"]'), null, '× closes modal');
  assert.equal(draftField.value, 'Ghi chú chưa lưu khách A');

  // 3) Open & close via Đã hiểu button
  openGuideBtn.click();
  modal = handle.rootEl.querySelector('[data-ops-role-guide-modal="1"]');
  const doneBtn = Array.from(modal.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Đã hiểu');
  assert.ok(doneBtn);
  doneBtn.click();
  assert.equal(handle.rootEl.querySelector('[data-ops-role-guide-modal="1"]'), null, 'Đã hiểu closes modal');
  assert.equal(draftField.value, 'Ghi chú chưa lưu khách A');

  // 4) Navigate to quick-order -> Mục 07
  await handle.navigate('quick-order', {});
  await settle(30);
  openGuideBtn.click();
  modal = handle.rootEl.querySelector('[data-ops-role-guide-modal="1"]');
  assert.equal(modal.querySelector('.ops-guide-modal').getAttribute('data-ops-guide-item'), '07');
  modal.click(); // backdrop click closes
  assert.equal(handle.rootEl.querySelector('[data-ops-role-guide-modal="1"]'), null, 'Backdrop click closes modal');

  handle.close();
  await win.happyDOM.close();
});

test('v6.11.90 [5/6] OpsReconcileView.js renders role-tailored note inside existing guide panel without adding any button', async () => {
  const recMod = await importEsm('src', 'views', 'ops', 'OpsReconcileView.js');
  const env = makeDomEnv(1280);
  const cleanup = await recMod.renderOpsReconcileView(env.host, {
    doc: env.doc,
    actor: ROLE_ACTORS.accountant_general,
    bootstrap: { config: { activeDataEnv: 'pilot', financeLiveConfig: {} } },
    client: {
      listFinanceVouchers: async () => ({ ok: true, items: [], summary: {}, unallocated: [] }),
      listOpsDebts: async () => ({ ok: true, items: [] }),
      getReconcile2027Status: async () => ({ ok: true, counts: {} })
    }
  }, { mode: 'thuchi', tab: 'PTC' });
  await settle(50);

  const guidePanel = env.host.querySelector('[data-reconcile-2027-guide-panel="true"]');
  assert.ok(guidePanel, 'Existing reconcile guide panel present');
  const btnsBefore = guidePanel.querySelectorAll('button').length;
  assert.equal(btnsBefore, 0, 'Guide panel must not add any extra buttons');
  assert.ok(guidePanel.textContent.includes('A:J') && guidePanel.textContent.includes('A:U'));
  assert.ok(guidePanel.querySelector('[data-reconcile-4-sources-guide="true"]'));
  assert.ok(guidePanel.querySelector('[data-reconcile-v23-1-badges="true"]'));
  const roleBlock = guidePanel.querySelector('[data-reconcile-role-guide="true"]');
  assert.ok(roleBlock, 'Role-tailored note block rendered inside existing guide panel');
  assert.equal(roleBlock.getAttribute('data-reconcile-guide-role'), 'accountant_general');
  assert.ok(roleBlock.textContent.includes('Kế toán Tổng hợp'));

  cleanup();
  await env.win.happyDOM.close();
});

test('v6.11.90 [6/6] Hygiene: zero Unicode Emoji, zero external CDN, zero legacy domain, zero dev jargon in guide texts', async () => {
  const mod = await importEsm('src', 'utils', 'OpsWorkspaceGuideData.js');
  const srcText = readRepo('src/utils/OpsWorkspaceGuideData.js');
  assert.equal(STRICT_EMOJI_RE.test(srcText), false, 'No Unicode Emoji in OpsWorkspaceGuideData.js');
  assert.equal(CDN_RE.test(srcText), false, 'No external CDN in OpsWorkspaceGuideData.js');
  assert.equal(LEGACY_DOMAIN_RE.test(srcText), false, 'No legacy github.io domain in OpsWorkspaceGuideData.js');

  const allUserTexts = [];
  for (const item of Object.values(mod.KLV_GUIDE_ITEMS_22)) {
    allUserTexts.push(collectGuideText(item));
  }
  for (const actor of Object.values(ROLE_ACTORS)) {
    for (const tab of ['kpi', 'payroll', 'commission']) {
      allUserTexts.push(collectGuideText(mod.resolveCommissionTabGuide(tab, actor)));
    }
    for (const route of ['dashboard', 'gmail-connect', 'quick-order', 'create-order', 'detailed-order', 'customers', 'orders', 'order-detail', 'email-preview', 'invoices', 'suppliers', 'finance', 'loyalty']) {
      allUserTexts.push(collectGuideText(mod.resolveScreenGuide(route, {}, actor)));
    }
    allUserTexts.push(...mod.resolveReconcileGuideRoleNotes(actor).notes);
  }
  const combined = allUserTexts.join('\n');
  assert.equal(STRICT_EMOJI_RE.test(combined), false, 'No Unicode Emoji in rendered guide text');
  assert.equal(CDN_RE.test(combined), false, 'No external CDN in rendered guide text');
  assert.equal(LEGACY_DOMAIN_RE.test(combined), false, 'No legacy domain in rendered guide text');
  assert.equal(DEV_JARGON_RE.test(combined), false, `Found disallowed dev jargon in guide text: ${combined.match(DEV_JARGON_RE)?.[0]}`);
});

test('v6.11.91 [7/7] All 4+1 "?" guide triggers placed on exact existing rows, invoke openRoleGuide(), and preserve form state', async () => {
  // 1. Nhà cung cấp: [ ? ] [ + Tạo NCC ] inside .tt-sup-head-actions-v2
  {
    const { renderOpsSuppliersView } = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
    const env = makeDomEnv(390);
    let guideCalls = 0;
    const cleanup = await renderOpsSuppliersView(env.host, {
      doc: env.doc,
      rootEl: env.root,
      actor: ROLE_ACTORS.founder,
      openRoleGuide: () => { guideCalls += 1; },
      client: {
        listSuppliers: async () => ({ ok: true, suppliers: [], summary: {} }),
        listSupplierDirectory: async () => ({ ok: true, items: [], summary: {} }),
        listSupplierFunds: async () => ({ ok: true, items: [] })
      }
    }, {});
    await settle(40);
    const btns = Array.from(env.host.querySelectorAll('.tt-sup-head-actions-v2 button'));
    assert.equal(btns.length, 2, 'Suppliers header right must contain [?] then [+ Tạo NCC]');
    assert.equal(btns[0].textContent.trim(), '?');
    assert.equal(btns[0].getAttribute('data-guide-trigger'), 'suppliers');
    assert.equal(btns[0].getAttribute('aria-label'), 'Hướng dẫn màn Nhà cung cấp');
    assert.equal(btns[1].getAttribute('data-sup-action'), 'create');
    btns[0].click();
    assert.equal(guideCalls, 1);
    if (typeof cleanup === 'function') cleanup();
    else if (typeof env.host.__ttSuppliersCleanup === 'function') env.host.__ttSuppliersCleanup();
    await env.win.happyDOM.close();
  }

  // 2. Danh sách đơn: ? | Làm mới | + Tạo đơn inside .tt-ol-head-actions
  {
    const { renderOpsOrderListView } = await importEsm('src', 'views', 'ops', 'OpsOrderListView.js');
    const env = makeDomEnv(390);
    let guideCalls = 0;
    const cleanup = await renderOpsOrderListView(env.host, {
      doc: env.doc,
      rootEl: env.root,
      actor: ROLE_ACTORS.founder,
      openRoleGuide: () => { guideCalls += 1; },
      onOpenDetailedOrder: () => {},
      client: {
        listOrders: async () => ({ ok: true, orders: [], total: 0 }),
        listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
      }
    }, {});
    await settle(40);
    const btns = Array.from(env.host.querySelectorAll('.tt-ol-head-actions button'));
    assert.equal(btns.length, 3, 'Order List header right must contain ? | Làm mới | + Tạo đơn');
    assert.equal(btns[0].textContent.trim(), '?');
    assert.equal(btns[0].getAttribute('data-guide-trigger'), 'orders');
    assert.equal(btns[0].getAttribute('aria-label'), 'Hướng dẫn màn Danh sách đơn');
    assert.equal(btns[1].getAttribute('aria-label'), 'Tải lại danh sách đơn');
    assert.equal(btns[2].getAttribute('data-action'), 'open-create-order');
    btns[0].click();
    assert.equal(guideCalls, 1);
    if (typeof cleanup === 'function') cleanup();
    else if (cleanup && typeof cleanup.cleanup === 'function') cleanup.cleanup();
    else if (typeof env.host.__ttOrderListCleanup === 'function') env.host.__ttOrderListCleanup();
    await env.win.happyDOM.close();
  }

  // 3. Tạo nhanh: [Ngày đặt] [* Thông tin bắt buộc] [?] inside .ops-v58-topbar-right, preserves input state
  {
    const { renderOpsQuickOrderView } = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
    const env = makeDomEnv(1280);
    let guideCalls = 0;
    const cleanup = renderOpsQuickOrderView(env.host, {
      doc: env.doc,
      rootEl: env.root,
      actor: ROLE_ACTORS.sales,
      openRoleGuide: () => { guideCalls += 1; },
      client: { searchCustomers: async () => ({ ok: true, customers: [] }) },
      catalogHotels: []
    }, {});
    await settle(30);
    const topRight = env.host.querySelector('.ops-v58-topbar-right');
    assert.ok(topRight);
    const children = Array.from(topRight.children);
    assert.equal(children[1].getAttribute('data-required-legend'), 'true');
    assert.equal(children[1].textContent.trim(), '* Thông tin bắt buộc');
    assert.equal(children[2].tagName, 'BUTTON');
    assert.equal(children[2].textContent.trim(), '?');
    assert.equal(children[2].getAttribute('data-guide-trigger'), 'quick-order');
    assert.equal(children[2].getAttribute('aria-label'), 'Hướng dẫn màn Tạo đơn nhanh');
    const guestInput = env.host.querySelector('input[data-field="guestRepName"]');
    assert.ok(guestInput);
    guestInput.value = 'Nguyen Van Test';
    children[2].click();
    assert.equal(guideCalls, 1);
    assert.equal(env.host.querySelector('input[data-field="guestRepName"]'), guestInput);
    assert.equal(guestInput.value, 'Nguyen Van Test');
    if (typeof cleanup === 'function') cleanup();
    await env.win.happyDOM.close();
  }

  // 4. Tạo chi tiết: Desktop * Thông tin bắt buộc + [?] and Mobile header-right + [?], preserves input state
  {
    const { renderOpsDetailedOrderView } = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
    const env = makeDomEnv(1280);
    let guideCalls = 0;
    const cleanup = renderOpsDetailedOrderView(env.host, {
      doc: env.doc,
      rootEl: env.root,
      actor: ROLE_ACTORS.sales,
      openRoleGuide: () => { guideCalls += 1; },
      client: { searchCustomers: async () => ({ ok: true, customers: [] }) },
      catalogHotels: []
    }, {});
    await settle(30);
    const reqWrap = env.host.querySelector('.ops-do-order-name-req-wrap');
    assert.ok(reqWrap, 'Desktop * Thông tin bắt buộc wrapper must exist');
    assert.equal(reqWrap.querySelector('.ops-do-order-name-req').textContent.trim(), '* Thông tin bắt buộc');
    const deskBtn = reqWrap.querySelector('.ops-do-help-btn-desktop');
    assert.ok(deskBtn && deskBtn.textContent.trim() === '?');
    assert.equal(deskBtn.getAttribute('data-guide-trigger'), 'create-order');
    assert.equal(deskBtn.getAttribute('aria-label'), 'Hướng dẫn màn Tạo đơn chi tiết');
    const mobBtn = env.host.querySelector('.ops-do-header-right .ops-do-help-btn-mobile');
    assert.ok(mobBtn && mobBtn.textContent.trim() === '?');
    assert.equal(mobBtn.getAttribute('aria-label'), 'Hướng dẫn màn Tạo đơn chi tiết');
    const orderNameInput = env.host.querySelector('input[data-field="orderName"]');
    assert.ok(orderNameInput);
    orderNameInput.value = 'Don Chi Tiet Nhap Thu';
    deskBtn.click();
    mobBtn.click();
    assert.equal(guideCalls, 2);
    assert.equal(env.host.querySelector('input[data-field="orderName"]'), orderNameInput);
    assert.equal(orderNameInput.value, 'Don Chi Tiet Nhap Thu');
    if (typeof cleanup === 'function') cleanup();
    await env.win.happyDOM.close();
  }

  // 5. Tài chính: [?] right beside Việc cần xử lý on Desktop & Mobile
  {
    const { mountOpsFinanceHubView } = await importEsm('src', 'views', 'ops', 'OpsFinanceHubView.js');
    const env = makeDomEnv(1280);
    let guideCalls = 0;
    const cleanup = await mountOpsFinanceHubView(env.host, {
      doc: env.doc,
      rootEl: env.root,
      actor: ROLE_ACTORS.founder,
      openRoleGuide: () => { guideCalls += 1; },
      bootstrap: { config: { activeDataEnv: 'live', financeLiveConfig: {} } },
      client: {
        getFinanceHubSummary: async () => ({ ok: true, summary: { counts: { recheckOrdersCount: 1 } } }),
        getUnifiedSummaryReport: async () => ({ ok: true, hasData: false, groups: [] })
      }
    }, { section: 'hub' });
    await settle(50);
    const deskGrp = env.host.querySelector('.ops-ov-tasks-pill-grp-desktop');
    const mobGrp = env.host.querySelector('.ops-ov-tasks-pill-grp-mobile');
    assert.ok(deskGrp && mobGrp);
    const deskHelp = deskGrp.querySelector('.ops-ov-help-btn-desktop');
    const mobHelp = mobGrp.querySelector('.ops-ov-help-btn-mobile');
    assert.ok(deskHelp && deskHelp.textContent.trim() === '?' && deskHelp.getAttribute('aria-label') === 'Hướng dẫn màn Tài chính');
    assert.ok(mobHelp && mobHelp.textContent.trim() === '?' && mobHelp.getAttribute('aria-label') === 'Hướng dẫn màn Tài chính');
    deskHelp.click();
    mobHelp.click();
    assert.equal(guideCalls, 2);
    cleanup();
    await env.win.happyDOM.close();
  }
});
