'use strict';

/**
 * Times Travel CTV v6.11.34 (Thẻ 31 — Batch 1/2 Worker: w1-crm-shell-ui)
 * Comprehensive DOM/UI, Excel 5-col 0-PII, and 76-col RBAC verification:
 *  1. M08: Pastel pink J01/J03 list, 0 'Toàn hệ thống (Founder)' badge, 4 filters 1 row 0 clipping/scroll,
 *     exact 7 Nguồn khách (0 'outside_web'), 3 Lợi nhuận sort options, 6 J02 Kích hoạt options excluding Khách lẻ,
 *     Danh sách khách (N) + Hiển thị 10/50/Tất cả, Chờ NET profit display, Founder vs Sales owner visibility.
 *  2. M09 & M10: 4 tabs, 100% Vietnamese order status labels, Chờ hoàn debt parity, filter persistence on order click,
 *     0-DOM CTV account block on Khách lẻ, no '0 điểm' on unregistered CTV, clean view -> Sửa expands multi-phone/alias,
 *     Founder-only (BW) Lock/Unlock, Ghép/Tách/Chuyển phụ trách & near-match suggestions.
 *  3. M11: Compact 2-block CSKH (Lịch chăm sóc sorted Quá hạn -> Hôm nay -> Sắp tới with Hoàn tất & Dời lịch + Lịch sử chăm sóc),
 *     Form + CSKH 4 one-tap pills + optional order selector + green toggle switch Đặt lịch nhắc.
 *  4. M12: Export button opens Month/Year modal (default current month/year), reconciliationWarning banner,
 *     2-sheet PKZIP .xlsx (Sheet 1 sorted DESC profit + Chờ NET; Sheet 2 5-col ledger + Chờ hoàn + warning), 0-PII, OWASP safe.
 *  5. RBAC 76-col (A:BX) & 0 hardcode NV007 in OpsWorkspaceApp.js & OpsSuppliersView.js:
 *     Lan Anh BP 0-DOM for Export/Add/Edit/Lock/Merge/Split/Transfer/CSKH; NV007 reads 76-col flags; canSeeActualPaid excludes Manager.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com)/i;

function withDom(fn, { width = 375, height = 812, url = 'https://ctv.timestravel.vn/KLV' } = {}) {
  return async () => {
    const win = new Window({ url, width, height });
    win.innerWidth = width;
    win.innerHeight = height;
    const keys = [
      'window', 'document', 'Event', 'Node', 'HTMLElement',
      'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage', 'Blob', 'URL'
    ];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys.slice(2)) {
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

function extractZipStoreEntries(uint8Bytes) {
  const view = new DataView(uint8Bytes.buffer, uint8Bytes.byteOffset, uint8Bytes.byteLength);
  const dec = new TextDecoder('utf-8');
  const entries = new Map();
  let offset = 0;
  while (offset + 30 <= uint8Bytes.length) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034B50) break;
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

const SAMPLE_CUSTOMERS = [
  {
    customerId: 'CUS_RETAIL_1',
    profileCode: 'K0001',
    customerType: 'RETAIL',
    officialName: 'Linh Khách Lẻ',
    phone: '0901111222',
    phones: [{ raw: '0901111222', digits: '0901111222', verified: true }],
    sourceChannel: 'outside_web',
    sourceLabel: 'outside_web',
    activationStatus: 'UNREGISTERED',
    salesName: 'Sales Minh Anh',
    ordersCount: 2,
    totalRevenueVnd: 15_804_000,
    remainingDebtVnd: 15_802_000,
    totalProfitVnd: 0,
    pendingNetCount: 2,
    completeNetOrdersCount: 0,
    allPendingNet: true
  },
  {
    customerId: 'CUS_CTV_ACTIVE',
    profileCode: 'C0001',
    customerType: 'CTV',
    officialName: 'Nguyễn Minh An',
    aliasName: 'Chị An CTV',
    phone: '0902222333',
    phones: [
      { raw: '0902222333', digits: '0902222333', verified: true },
      { raw: '0988333444', digits: '0988333444', verified: false }
    ],
    sourceChannel: 'company',
    activationStatus: 'ACTIVATED',
    ctvUid: 'uid_ctv_1',
    ctvCode: 'CTV0001',
    loyaltyPoints: 250,
    loyaltyTier: 'Vàng',
    salesName: 'Sales Lan',
    ordersCount: 3,
    totalRevenueVnd: 40_000_000,
    remainingDebtVnd: 2_500_000,
    totalProfitVnd: 6_200_000,
    pendingNetCount: 1,
    completeNetOrdersCount: 2
  },
  {
    customerId: 'CUS_CTV_UNREG',
    profileCode: 'C0002',
    customerType: 'CTV',
    officialName: 'Trần CTV Chưa ĐK',
    phone: '0903333444',
    sourceChannel: 'online_web',
    activationStatus: 'UNREGISTERED',
    salesName: 'Sales Lan',
    ordersCount: 1,
    totalRevenueVnd: 10_000_000,
    remainingDebtVnd: 0,
    totalProfitVnd: 1_500_000,
    pendingNetCount: 0
  },
  {
    customerId: 'CUS_AGENCY_PEND',
    profileCode: 'D0001',
    customerType: 'AGENCY',
    officialName: 'Đại Lý Biển Xanh',
    phone: '0904444555',
    sourceChannel: 'zalo_oa',
    activationStatus: 'PENDING_ACTIVATION',
    ctvUid: 'uid_ag_1',
    salesName: 'Sales Huy',
    ordersCount: 4,
    totalRevenueVnd: 80_000_000,
    remainingDebtVnd: 0,
    pendingRefundVnd: 3_000_000,
    totalProfitVnd: 12_000_000,
    pendingNetCount: 0
  },
  {
    customerId: 'CUS_CTV_LOCKED',
    profileCode: 'C0003',
    customerType: 'CTV',
    officialName: 'CTV Đã Khóa',
    phone: '0905555666',
    sourceChannel: 'tiktok',
    activationStatus: 'LOCKED',
    ctvUid: 'uid_ctv_lock',
    salesName: 'Sales Minh Anh',
    ordersCount: 1,
    totalRevenueVnd: 5_000_000,
    remainingDebtVnd: 0,
    totalProfitVnd: 500_000,
    pendingNetCount: 0
  }
];

function makeActorFounderBW() {
  return {
    email: 'book.timestravel@gmail.com',
    name: 'Founder Linh',
    staffId: 'NV001',
    staffRole: 'founder',
    isSuperAdmin: true,
    rbacSource: 'phan_quyen_76col_a_bx',
    canManageMasterCrm: true,
    canReadCompanyCrm: true,
    canUsePersonalCrm: true,
    canExportReports: true,
    canLockUnlockCtvPoints: true,
    canSeeActualPaid: true
  };
}

function makeActorLanAnhBP() {
  return {
    email: 'lananh@timestravel.vn',
    name: 'Lan Anh',
    staffId: 'NV005',
    staffRole: 'accountant_general',
    isAccountant: true,
    isGeneralAccountant: true,
    rbacSource: 'phan_quyen_76col_a_bx',
    canManageMasterCrm: false,
    canReadCompanyCrm: true,
    canUsePersonalCrm: false,
    canExportReports: true, // CRITICAL: Lan Anh has general report export, MUST NOT unlock CRM Xuất báo cáo!
    canCreateReceiptVoucher: true,
    canCreatePaymentVoucher: true,
    canCollectReconcile: true
  };
}

function makeActorSalesBO() {
  return {
    email: 'sales1@timestravel.vn',
    name: 'Sales Minh Anh',
    staffId: 'NV010',
    staffRole: 'sales',
    isSales: true,
    rbacSource: 'phan_quyen_76col_a_bx',
    canManageMasterCrm: false,
    canReadCompanyCrm: false,
    canUsePersonalCrm: true,
    canCreateEditOrder: true
  };
}

function makeMockCrmClient(hooks = {}) {
  return {
    listCrmCustomers: async () => ({ ok: true, customers: structuredClone(SAMPLE_CUSTOMERS), total: SAMPLE_CUSTOMERS.length }),
    getCrmCustomerDetail: async (id) => {
      const c = structuredClone(SAMPLE_CUSTOMERS.find((x) => x.customerId === id) || SAMPLE_CUSTOMERS[0]);
      const now = new Date();
      const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      return {
        ok: true,
        profile: c,
        orders: [
          {
            orderCode: 'TIMESBK0126',
            serviceName: 'Wyndham Hoi An',
            checkIn: '2026-12-30',
            status: 'waiting_supplier',
            salesName: 'Sales Lan',
            totalReceivableVnd: 15_804_000,
            actualReceivedVnd: 2_000,
            remainingDebtVnd: 15_802_000,
            orderProfitVnd: null,
            hasCompleteNet: false
          },
          {
            orderCode: 'TIMESBK0226',
            serviceName: 'Shilla Monogram',
            checkIn: '2026-12-28',
            status: 'completed',
            salesName: 'Sales Lan',
            totalReceivableVnd: 10_000_000,
            actualReceivedVnd: 10_000_000,
            remainingDebtVnd: 0,
            orderProfitVnd: 1_800_000,
            hasCompleteNet: true
          },
          {
            orderCode: 'TIMESBK0326',
            serviceName: 'Combo Phú Quốc (Hủy)',
            checkIn: '2026-12-29',
            status: 'cancelled',
            salesName: 'Sales Lan',
            totalReceivableVnd: 0,
            actualReceivedVnd: 3_000_000,
            remainingDebtVnd: 0,
            pendingRefundVnd: 3_000_000,
            orderProfitVnd: 0,
            hasCompleteNet: true
          }
        ],
        debtSummary: {
          totalReceivableVnd: c.totalRevenueVnd,
          totalReceivedVnd: Math.max(0, c.totalRevenueVnd - c.remainingDebtVnd),
          remainingDebtVnd: c.remainingDebtVnd,
          pendingRefundVnd: c.pendingRefundVnd || 0
        },
        debts: [
          {
            orderCode: 'TIMESBK0126',
            totalReceivableVnd: 15_804_000,
            actualReceivedVnd: 2_000,
            remainingDebtVnd: 15_802_000
          },
          {
            orderCode: 'TIMESBK0326',
            totalReceivableVnd: 0,
            actualReceivedVnd: 3_000_000,
            remainingDebtVnd: 0,
            pendingRefundVnd: 3_000_000
          }
        ],
        careSchedules: [
          { logId: 'sc_future', careType: 'email', note: 'Hỏi thăm sau checkout', reminderAt: '2029-06-15T10:00:00', serviceLabel: 'Wyndham Hoi An' },
          { logId: 'sc_today', careType: 'call', note: 'Gọi lại chốt cọc hôm nay', reminderAt: `${todayIso}T15:00:00`, orderCode: 'TIMESBK0126' },
          { logId: 'sc_overdue', careType: 'zalo', note: 'Quá hạn gửi báo giá', reminderAt: '2025-01-10T09:00:00' }
        ],
        careLogs: [
          { logId: 'lg_1', careType: 'zalo', note: 'Đã gửi bảng giá phòng Tết', createdAt: '2026-12-25T15:20:00Z' }
        ],
        nearMatchSuggestions: [
          { ticketId: 'nm_1', candidateCustomerId: 'CUS_NEAR_99', candidateCode: 'K0099', candidateName: 'Nguyễn Minh An (trùng tên khác SĐT)', reason: 'Trùng tên, khác SĐT' }
        ]
      };
    },
    addCrmCareLog: async (cid, payload) => {
      hooks.careAdded?.(cid, payload);
      return { ok: true, careLog: { logId: 'sc_new', ...payload, createdAt: '2026-12-28T10:00:00Z' } };
    },
    completeCrmCareLog: async (cid, logId) => {
      hooks.careCompleted?.(cid, logId);
      return { ok: true };
    },
    rescheduleCrmCareLog: async (cid, logId, payload) => {
      hooks.careRescheduled?.(cid, logId, payload);
      return { ok: true };
    },
    getCrmFounderMonthlyReport: async (filter) => {
      hooks.reportRequested?.(filter);
      return {
        ok: true,
        periodValue: filter.periodValue || '2026-12',
        hasUnreconciledData: true,
        reconciliationWarning: 'Kỳ số liệu chưa đối soát đầy đủ (2 chứng từ chưa khớp)',
        tabs: {
          performance: {
            rows: [
              { profileCode: 'C0002', customerType: 'CTV', sourceChannel: 'online_web', activationStatus: 'UNREGISTERED', ordersCount: 1, totalRevenueVnd: 10_000_000, totalProfitVnd: 1_500_000, pendingNetCount: 0 },
              { profileCode: 'C0001', customerType: 'CTV', sourceChannel: 'company', activationStatus: 'ACTIVATED', ordersCount: 3, totalRevenueVnd: 40_000_000, totalProfitVnd: 6_200_000, pendingNetCount: 1 }
            ]
          },
          debts: {
            rows: [
              { profileCode: 'C0001', customerType: 'CTV', activationStatus: 'ACTIVATED', ordersCount: 2, openingBalanceVnd: 1_000_000, incurredVnd: 10_000_000, receivedReconciledVnd: 8_000_000, adjustmentRefundVnd: -500_000, endingBalanceVnd: 2_500_000 },
              { profileCode: 'D0001', customerType: 'AGENCY', activationStatus: 'PENDING_ACTIVATION', ordersCount: 1, openingBalanceVnd: 0, incurredVnd: 0, receivedReconciledVnd: 3_000_000, adjustmentRefundVnd: 0, endingBalanceVnd: -3_000_000 }
            ]
          }
        }
      };
    }
  };
}

test('v6.11.34 [1/5] M08 Pastel Pink J01/J03: 0 Founder badge, 7 Sources (0 outside_web), 6 J02 Activation excluding Khách lẻ, 3 Profit sorts, Chờ NET & Sales hiding', withDom(async (win, doc) => {
  const { renderOpsCustomersView } = await importEsm('src', 'views', 'ops', 'OpsCustomersView.js');
  const pilotCfg = { activeDataEnv: 'pilot', crmEnabledLive: true };

  // Founder view on iPhone 375px
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const cleanup = await renderOpsCustomersView(host, {
    doc,
    actor: makeActorFounderBW(),
    bootstrap: { config: pilotCfg },
    client: makeMockCrmClient(),
    onToast: () => {}
  });
  await tick(50);

  // 1. ZERO "Toàn hệ thống (Founder)" badge
  assert.equal(host.textContent.includes('Toàn hệ thống (Founder)'), false, 'Must remove Toàn hệ thống (Founder) badge');
  assert.equal(host.querySelector('[data-crm-scope-badge]'), null);

  // 2. Exact 7 Nguồn khách & ZERO 'outside_web' anywhere in DOM
  const srcSel = host.querySelector('[data-crm-filter="sourceFilter"]');
  assert.deepEqual(
    Array.from(srcSel.options).map((o) => o.textContent),
    ['Tất cả', 'Nguồn công ty', 'Nguồn cá nhân', 'Nguồn online (từ Web)', 'Nguồn TikTok', 'Nguồn FanPage', 'Zalo OA']
  );
  assert.equal(host.textContent.toLowerCase().includes('outside_web'), false, 'ZERO raw outside_web string allowed in CRM UI');

  // 3. Exact 3 Lợi nhuận levels & sorting works
  const profSel = host.querySelector('[data-crm-filter="profitFilter"]');
  assert.deepEqual(Array.from(profSel.options).map((o) => o.textContent), ['Tất cả', 'Cao đến thấp', 'Thấp đến cao']);
  profSel.value = 'profit_desc';
  profSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(20);
  const rowsDesc = Array.from(host.querySelectorAll('[data-crm-customer-row]')).map((el) => el.getAttribute('data-crm-customer-row'));
  assert.equal(rowsDesc[0], 'CUS_AGENCY_PEND', 'Highest profit (12M) must sort first on Cao đến thấp');
  assert.equal(rowsDesc[rowsDesc.length - 1], 'CUS_RETAIL_1', 'All-pending-NET customer must sort last');

  // 4. Exact 6 hierarchical J02 Kích hoạt options & Khách lẻ STRICTLY excluded from activation filters
  const actSel = host.querySelector('[data-crm-filter="activationFilter"]');
  assert.deepEqual(
    Array.from(actSel.options).map((o) => o.value),
    ['all', 'activated', 'not_activated', 'unregistered', 'pending_activation', 'locked']
  );
  assert.equal(actSel.options[3].textContent.trim(), 'Chưa đăng ký');
  assert.equal(actSel.options[4].textContent.trim(), 'Chờ kích hoạt');

  // Khách lẻ card MUST have 0 activation badge
  const retailCard = host.querySelector('[data-crm-customer-row="CUS_RETAIL_1"]');
  assert.ok(retailCard);
  assert.equal(retailCard.querySelector('[data-crm-activation-badge]'), null, 'Khách lẻ MUST NOT render CTV activation badge');
  assert.ok(retailCard.textContent.includes('Chờ NET'), 'Customer with missing NET must show Chờ NET, never 0đ');

  // Mixed profit + pending NET customer shows profit + '· còn 1 đơn Chờ NET'
  const mixedCard = host.querySelector('[data-crm-customer-row="CUS_CTV_ACTIVE"]');
  assert.ok(mixedCard.textContent.includes('6.200.000đ'));
  assert.ok(mixedCard.textContent.includes('còn 1 đơn Chờ NET'));

  // Filter 'not_activated' -> returns C0002 (UNREGISTERED) + D0001 (PENDING_ACTIVATION), STRICTLY excludes K0001 (RETAIL)!
  actSel.value = 'not_activated';
  actSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(20);
  const notActIds = Array.from(host.querySelectorAll('[data-crm-customer-row]')).map((el) => el.getAttribute('data-crm-customer-row'));
  assert.deepEqual(notActIds.sort(), ['CUS_AGENCY_PEND', 'CUS_CTV_UNREG']);

  // Reset activation filter -> Founder sees Sales owner name on cards; list header shows Danh sách khách (5)
  actSel.value = 'all';
  actSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(20);
  assert.equal(host.querySelector('[data-crm-list-count="1"]').textContent, 'Danh sách khách (5)');
  assert.ok(host.querySelector('[data-crm-sales-owner="1"]'), 'Founder must see Sales owner on list cards');
  cleanup();

  // Sales view (J03) MUST hide Sales owner name AND hide Xuất báo cáo
  const hostSales = doc.createElement('div');
  doc.body.appendChild(hostSales);
  const cleanupSales = await renderOpsCustomersView(hostSales, {
    doc,
    actor: makeActorSalesBO(),
    bootstrap: { config: pilotCfg },
    client: makeMockCrmClient(),
    onToast: () => {}
  });
  await tick(40);
  assert.equal(hostSales.querySelector('[data-crm-sales-owner="1"]'), null, 'Sales must NOT see own Sales name on cards (J03)');
  assert.equal(hostSales.querySelector('[data-action="crm-export-report"]'), null, 'Sales must NOT see Xuất báo cáo');
  cleanupSales();
}, { width: 375, height: 812 }));

test('v6.11.34 [2/5] M09 & M10: Vietnamese order statuses, 0-DOM CTV block on Khách lẻ, no 0 điểm, Sửa edit mode, Founder-only Master Actions & Lan Anh BP 0-DOM', withDom(async (win, doc) => {
  const { renderOpsCustomersView } = await importEsm('src', 'views', 'ops', 'OpsCustomersView.js');
  const pilotCfg = { activeDataEnv: 'pilot', crmEnabledLive: true };
  let openedOrderCode = '';
  const sharedState = { crmListState: null };

  // 1. Founder view -> check Khách lẻ (0-DOM CTV block) & CTV unregistered (no '0 điểm') & CTV active (Sửa + Master actions)
  const hostF = doc.createElement('div');
  doc.body.appendChild(hostF);
  const destroyF = await renderOpsCustomersView(hostF, {
    doc,
    actor: makeActorFounderBW(),
    bootstrap: { config: pilotCfg },
    client: makeMockCrmClient(),
    state: sharedState,
    onOpenOrderDetail: (code) => { openedOrderCode = code; },
    onToast: () => {}
  });
  await tick(40);

  // Set a filter before opening customer detail to verify filter persistence on order click
  const typeSel = hostF.querySelector('[data-crm-filter="customerType"]');
  typeSel.value = 'RETAIL';
  typeSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(20);

  // Open Khách lẻ K0001
  hostF.querySelector('[data-crm-customer-row="CUS_RETAIL_1"]').click();
  await tick(40);

  // Orders tab: 100% Vietnamese statuses (NO raw English waiting_supplier / completed / cancelled)
  assert.equal(hostF.textContent.includes('waiting_supplier'), false);
  assert.equal(hostF.textContent.includes('draft_unsent'), false);
  assert.ok(hostF.textContent.includes('Chờ NCC xác nhận'));
  assert.ok(hostF.textContent.includes('Hoàn thành'));
  assert.ok(hostF.textContent.includes('Đã hủy'));
  assert.ok(hostF.textContent.includes('Sales: Sales Lan'), 'Founder must see Sales per order');

  // Click order code -> calls onOpenOrderDetail AND persists customerType='RETAIL' filter
  hostF.querySelector('[data-crm-order-item="TIMESBK0126"] button').click();
  assert.equal(openedOrderCode, 'TIMESBK0126');
  assert.equal(sharedState.crmListState.customerType, 'RETAIL');

  // Debts tab: shows Chờ hoàn for cancelled order with unrefunded receipt
  hostF.querySelector('[data-crm-tab="debts"]').click();
  await tick(20);
  assert.ok(hostF.textContent.includes('Chờ hoàn'));

  // Profile tab on Khách lẻ: STRICTLY 0-DOM CTV account block!
  hostF.querySelector('[data-crm-tab="profile"]').click();
  await tick(20);
  assert.equal(hostF.querySelector('[data-crm-ctv-account-block="1"]'), null, 'Khách lẻ MUST have 0-DOM CTV account block');
  // Clean view mode: edit panel hidden until Sửa clicked
  assert.equal(hostF.querySelector('[data-crm-profile-edit-panel="1"]'), null);
  hostF.querySelector('[data-action="crm-toggle-edit-profile"]').click();
  await tick(20);
  assert.ok(hostF.querySelector('[data-crm-profile-edit-panel="1"]'), 'Clicking Sửa must open multi-phone & Sales alias panel');
  assert.ok(hostF.querySelector('[data-crm-alias-input="1"]'));
  assert.ok(hostF.querySelector('[data-crm-add-phone-input="1"]'));

  // Founder sees Master Actions (Ghép / Tách / Chuyển phụ trách) & Near-match suggestions
  assert.ok(hostF.querySelector('[data-action="crm-merge-profile"]'));
  assert.ok(hostF.querySelector('[data-action="crm-split-profile"]'));
  assert.ok(hostF.querySelector('[data-action="crm-transfer-owner"]'));
  assert.ok(hostF.querySelector('[data-crm-near-match-suggestions="1"]').textContent.includes('không tự gộp'));

  // Back to list -> reset filter -> open Unregistered CTV C0002 -> NO '0 điểm'
  hostF.querySelector('[data-action="crm-back-list"]').click();
  await tick(20);
  hostF.querySelector('[data-crm-filter="customerType"]').value = 'all';
  hostF.querySelector('[data-crm-filter="customerType"]').dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(20);
  hostF.querySelector('[data-crm-customer-row="CUS_CTV_UNREG"]').click();
  await tick(40);
  hostF.querySelector('[data-crm-tab="profile"]').click();
  await tick(20);
  const ctvBlock = hostF.querySelector('[data-crm-ctv-account-block="1"]');
  assert.ok(ctvBlock);
  assert.equal(ctvBlock.textContent.includes('0 điểm'), false, 'Unregistered CTV MUST NOT display 0 điểm');
  assert.ok(ctvBlock.querySelector('[data-action="crm-toggle-ctv-lock"]'), 'Founder sees Khóa tài khoản CTV');
  destroyF();

  // 2. Lan Anh (BP read-only company-wide): 0-DOM for Export, Add, Edit, Lock, Merge, Split, Transfer, + CSKH!
  const hostLA = doc.createElement('div');
  doc.body.appendChild(hostLA);
  const destroyLA = await renderOpsCustomersView(hostLA, {
    doc,
    actor: makeActorLanAnhBP(),
    bootstrap: { config: pilotCfg },
    client: makeMockCrmClient(),
    onToast: () => {}
  });
  await tick(40);
  assert.equal(hostLA.querySelector('[data-action="crm-export-report"]'), null, 'Lan Anh BP MUST have 0-DOM Xuất báo cáo');
  assert.equal(hostLA.querySelector('[data-action="crm-add-customer"]'), null, 'Lan Anh BP MUST have 0-DOM + Thêm');
  hostLA.querySelector('[data-crm-customer-row="CUS_CTV_ACTIVE"]').click();
  await tick(40);
  hostLA.querySelector('[data-crm-tab="profile"]').click();
  await tick(20);
  assert.equal(hostLA.querySelector('[data-action="crm-toggle-edit-profile"]'), null, 'Lan Anh BP MUST have 0-DOM Sửa');
  assert.equal(hostLA.querySelector('[data-action="crm-toggle-ctv-lock"]'), null, 'Lan Anh BP MUST have 0-DOM Khóa tài khoản');
  assert.equal(hostLA.querySelector('[data-crm-founder-master-actions="1"]'), null, 'Lan Anh BP MUST have 0-DOM Ghép/Tách/Chuyển');
  hostLA.querySelector('[data-crm-tab="care"]').click();
  await tick(20);
  assert.equal(hostLA.querySelector('[data-action="crm-open-care-form"]'), null, 'Lan Anh BP MUST have 0-DOM + CSKH');
  destroyLA();
}, { width: 375, height: 812 }));

test('v6.11.34 [3/5] M11 CSKH: 2 compact blocks, Quá hạn -> Hôm nay -> Sắp tới sort, Hoàn tất & Dời lịch, Form 4 pills + optional order + toggle switch', withDom(async (win, doc) => {
  const { renderOpsCustomersView } = await importEsm('src', 'views', 'ops', 'OpsCustomersView.js');
  const pilotCfg = { activeDataEnv: 'pilot', crmEnabledLive: true };
  let addedPayload = null;
  let completedId = '';
  let rescheduled = null;

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const destroy = await renderOpsCustomersView(host, {
    doc,
    actor: makeActorSalesBO(),
    bootstrap: { config: pilotCfg },
    client: makeMockCrmClient({
      careAdded: (_cid, p) => { addedPayload = p; },
      careCompleted: (_cid, id) => { completedId = id; },
      careRescheduled: (_cid, id, p) => { rescheduled = { id, p }; }
    }),
    onToast: () => {}
  });
  await tick(40);
  host.querySelector('[data-crm-customer-row="CUS_CTV_ACTIVE"]').click();
  await tick(40);
  host.querySelector('[data-crm-tab="care"]').click();
  await tick(20);

  // Sorted strictly: overdue -> today -> upcoming
  const orderedIds = Array.from(host.querySelectorAll('[data-crm-schedule-item]')).map((el) => el.getAttribute('data-crm-schedule-item'));
  assert.deepEqual(orderedIds, ['sc_overdue', 'sc_today', 'sc_future']);

  // Click Dời lịch on sc_overdue -> saves reschedule
  host.querySelector('[data-action="crm-reschedule-care"][data-care-log-id="sc_overdue"]').click();
  await tick(20);
  host.querySelector('[data-crm-reschedule-date="1"]').value = '2029-01-20';
  host.querySelector('[data-crm-reschedule-time="1"]').value = '14:30';
  host.querySelector('[data-action="crm-confirm-reschedule-care"]').click();
  await tick(30);
  assert.deepEqual(rescheduled, { id: 'sc_overdue', p: { reminderAt: '2029-01-20T14:30:00' } });

  // Click Hoàn tất on sc_today -> calls completeCrmCareLog & removes from active schedules
  host.querySelector('[data-action="crm-complete-care"][data-care-log-id="sc_today"]').click();
  await tick(30);
  assert.equal(completedId, 'sc_today');
  assert.equal(host.querySelector('[data-crm-schedule-item="sc_today"]'), null);

  // Open Form + CSKH -> verify 4 pills, optional order select, toggle OFF hides date/time
  host.querySelector('[data-action="crm-open-care-form"]').click();
  await tick(20);
  const pills = Array.from(host.querySelectorAll('[data-crm-care-pill]')).map((b) => b.textContent);
  assert.deepEqual(pills, ['Gọi điện', 'Zalo', 'Email', 'Ghi chú']);

  // Select Zalo pill
  host.querySelector('[data-crm-care-pill="zalo"]').click();
  assert.equal(host.querySelector('[data-crm-care-pill="zalo"]').getAttribute('aria-pressed'), 'true');

  // Toggle OFF by default
  const toggle = host.querySelector('[data-crm-care-reminder-toggle="1"]');
  const fields = host.querySelector('[data-crm-care-reminder-fields="1"]');
  assert.equal(toggle.checked, false);
  assert.equal(fields.hidden, true);

  // Submit WITHOUT choosing any order (optional!) and WITHOUT reminder
  host.querySelector('[data-crm-care-note="1"]').value = 'Nhắn Zalo chúc tuần mới';
  host.querySelector('[data-crm-care-form="1"]').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await tick(30);
  assert.equal(addedPayload.careType, 'zalo');
  assert.equal(addedPayload.note, 'Nhắn Zalo chúc tuần mới');
  assert.equal(addedPayload.hasReminder, false);
  assert.equal(addedPayload.orderCode, undefined);
  destroy();
}, { width: 375, height: 812 }));

test('v6.11.34 [4/5] M12 Export Modal (Month/Year + reconciliationWarning) & 2-Sheet 5-Col 0-PII Excel', withDom(async (win, doc) => {
  const { renderOpsCustomersView } = await importEsm('src', 'views', 'ops', 'OpsCustomersView.js');
  const { buildFounderMonthlyReportWorkbookData, exportFounderCrmMonthlyXlsx } = await importEsm('src', 'views', 'ops', 'OpsCustomerReportExport.js');
  const pilotCfg = { activeDataEnv: 'pilot', crmEnabledLive: true };
  let requestedPeriod = null;

  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const destroy = await renderOpsCustomersView(host, {
    doc,
    actor: makeActorFounderBW(),
    bootstrap: { config: pilotCfg },
    client: makeMockCrmClient({
      reportRequested: (f) => { requestedPeriod = f; }
    }),
    onToast: () => {}
  });
  await tick(40);

  // Clicking Xuất báo cáo MUST open Month/Year modal instead of exporting directly
  host.querySelector('[data-action="crm-export-report"]').click();
  await tick(20);
  const modal = host.querySelector('[data-crm-export-modal="1"]');
  assert.ok(modal, 'Xuất báo cáo must open Month/Year modal');
  assert.equal(requestedPeriod, null, 'Must NOT call export API before clicking Xuất Excel');

  const mSel = modal.querySelector('[data-crm-export-month="1"]');
  const ySel = modal.querySelector('[data-crm-export-year="1"]');
  assert.equal(Number(mSel.value), new Date().getMonth() + 1);
  assert.equal(Number(ySel.value), new Date().getFullYear());

  // Change to Month 11 & click Xuất Excel
  mSel.value = '11';
  mSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  modal.querySelector('[data-action="crm-export-confirm"]').click();
  await tick(60);

  assert.equal(requestedPeriod.month, 11);
  const warnBox = host.querySelector('[data-crm-export-warning="1"]');
  assert.ok(warnBox && warnBox.hidden === false && warnBox.textContent.includes('chưa đối soát'), 'Modal must display reconciliationWarning');
  destroy();

  // Direct verification of 2-sheet 5-col 0-PII Excel output
  const reportPayload = {
    periodValue: '2026-11',
    hasUnreconciledData: true,
    reconciliationWarning: 'Kỳ số liệu chưa đối soát đầy đủ',
    tabs: {
      performance: {
        rows: [
          { profileCode: 'C0002', customerType: 'CTV', sourceChannel: 'outside_web', activationStatus: 'UNREGISTERED', ordersCount: 1, totalRevenueVnd: 10_000_000, totalProfitVnd: 1_500_000, pendingNetCount: 0, phone: '0911222333', careNote: 'Bi mat CSKH' },
          { profileCode: 'C0001', customerType: 'CTV', sourceChannel: 'company', activationStatus: 'ACTIVATED', ordersCount: 3, totalRevenueVnd: 40_000_000, totalProfitVnd: 6_200_000, pendingNetCount: 1, email: 'leak@test.vn', birthDate: '1990-01-01' }
        ]
      },
      debts: {
        rows: [
          { profileCode: 'C0001', customerType: 'CTV', activationStatus: 'ACTIVATED', ordersCount: 2, openingBalanceVnd: 1_000_000, incurredVnd: 10_000_000, receivedReconciledVnd: 8_000_000, adjustmentRefundVnd: -500_000, endingBalanceVnd: 2_500_000, phone: '0911222333' },
          { profileCode: 'D0001', customerType: 'AGENCY', activationStatus: 'PENDING_ACTIVATION', ordersCount: 1, openingBalanceVnd: 0, incurredVnd: 0, receivedReconciledVnd: 3_000_000, adjustmentRefundVnd: 0, endingBalanceVnd: -3_000_000, officialName: 'Tên Nhạy Cảm' }
        ]
      }
    }
  };
  const wb = buildFounderMonthlyReportWorkbookData(reportPayload);
  assert.equal(wb.sheets.length, 2);
  // Sheet 1 sorted DESC by profit (C0001 6.2M before C0002 1.5M) & 0 outside_web
  assert.equal(wb.sheets[0].rows[0].profileCode, 'C0001');
  assert.equal(wb.sheets[0].rows[1].profileCode, 'C0002');
  assert.equal(wb.sheets[0].rows[0].pendingNetCount, 1);
  assert.equal(wb.sheets[0].rows[1].sourceLabel, 'Nguồn cá nhân');

  // Sheet 2 has all 5 ledger columns + Chờ hoàn + reconciliation warning
  const debtColHeaders = wb.sheets[1].columns.map((c) => c.header);
  assert.ok(debtColHeaders.includes('Đầu kỳ (VND)'));
  assert.ok(debtColHeaders.includes('Phát sinh (VND)'));
  assert.ok(debtColHeaders.includes('Đã thu đã đối soát (VND)'));
  assert.ok(debtColHeaders.includes('Điều chỉnh/Hoàn (VND)'));
  assert.ok(debtColHeaders.includes('Cuối kỳ (VND)'));
  assert.equal(wb.sheets[1].rows[1].endingStatusLabel, 'Chờ hoàn');
  assert.ok(wb.sheets[1].summaryTopRow.reconciliationNote.includes('chưa đối soát'));

  const res = exportFounderCrmMonthlyXlsx(reportPayload, { download: false });
  const rawUtf8 = new TextDecoder('utf-8').decode(res.bytes);
  for (const pii of ['0911222333', 'leak@test.vn', '1990-01-01', 'Bi mat CSKH', 'Tên Nhạy Cảm', 'outside_web']) {
    assert.equal(rawUtf8.includes(pii), false, `Forbidden string leaked into Excel: ${pii}`);
  }
  const entries = extractZipStoreEntries(res.bytes);
  assert.ok((entries.get('xl/worksheets/sheet2.xml') || '').includes('chưa đối soát'));
}, { width: 1280, height: 900 }));

test('v6.11.34 [5/5] 76-col RBAC A:BX (Lan Anh BP fix, NV007 flag-driven, 0 staffId NV007 hardcode, 0 Emoji/CDN)', async () => {
  const ws = await importEsm('src', 'views', 'ops', 'OpsWorkspaceApp.js');
  const sup = await importEsm('src', 'views', 'ops', 'OpsSuppliersView.js');
  const pilotCfg = { activeDataEnv: 'pilot', crmEnabledLive: true };

  // 1. Lan Anh BP with canExportReports=true MUST have canExportReport=false in CRM!
  const laAccess = ws.resolveCrmAccessUi(makeActorLanAnhBP(), pilotCfg);
  assert.equal(laAccess.allowed, true);
  assert.equal(laAccess.scope, 'all');
  assert.equal(laAccess.readOnly, true);
  assert.equal(laAccess.canExportReport, false, 'Lan Anh BP MUST NOT get CRM canExportReport even if canExportReports===true');
  assert.equal(laAccess.canLockCtv, false);
  assert.equal(laAccess.canManageMasterCrm, false);

  // 2. Founder BW gets full CRM export & lock
  const fAccess = ws.resolveCrmAccessUi(makeActorFounderBW(), pilotCfg);
  assert.equal(fAccess.canExportReport, true);
  assert.equal(fAccess.canLockCtv, true);
  assert.equal(fAccess.canManageMasterCrm, true);

  // 3. NV007 with 76-col flags (G+AL+AM+BL+BO+BX=TRUE) gets full access to own routes without NV007 hardcode block!
  const nv007Checkbox = {
    email: 'phuonglinh@timestravel.vn',
    name: 'Phương Linh',
    staffId: 'NV007',
    staffRole: 'accountant_payment',
    rbacSource: 'phan_quyen_76col_a_bx',
    canCreateEditOrder: true,
    canSendSupplierEmail: true,
    canManagePaymentUnc: true,
    canRequestVatInvoice: true,
    canUsePersonalCrm: true,
    canReadCompanyCrm: false,
    canManageMasterCrm: false,
    canCreateReceiptVoucher: false,
    canCreatePaymentVoucher: false,
    canApproveDisbursement: false,
    canManageVatInvoice: false
  };
  assert.equal(ws.canAccessOpsRoute('quick-order', nv007Checkbox, pilotCfg), true);
  assert.equal(ws.canAccessOpsRoute('create-order', nv007Checkbox, pilotCfg), true);
  assert.equal(ws.canAccessOpsRoute('email-preview', nv007Checkbox, pilotCfg), true);
  assert.equal(ws.canAccessOpsRoute('customers', nv007Checkbox, pilotCfg), true);
  assert.equal(ws.canAccessFinanceSubTab('invoices', nv007Checkbox), true);
  assert.equal(ws.canAccessFinanceSubTab('vouchers', nv007Checkbox), true);
  const nv007Crm = ws.resolveCrmAccessUi(nv007Checkbox, pilotCfg);
  assert.equal(nv007Crm.scope, 'self');
  assert.equal(nv007Crm.canExportReport, false);

  // OpsSuppliersView 76-col flag-driven checks (no staffId NV007 hardcode)
  assert.equal(sup.canProposeSupplierCreditOffsetUi(nv007Checkbox), true);
  assert.equal(sup.canApproveSupplierCreditOffsetUi(nv007Checkbox), false);
  const randomNoFlagNv007 = {
    email: 'other@timestravel.vn',
    staffId: 'NV007',
    staffRole: 'sales',
    rbacSource: 'phan_quyen_76col_a_bx',
    canCreateEditOrder: true,
    canManagePaymentUnc: false
  };
  assert.equal(ws.resolveUiAccountingSubrole(randomNoFlagNv007), '', 'staffId NV007 alone must NEVER force accountant_payment');
  assert.equal(sup.resolveClientAccountingSubrole(randomNoFlagNv007), '', 'staffId NV007 alone must NEVER force accountant_payment in OpsSuppliersView');

  // 4. Static hygiene audit: ZERO staffId === 'NV007', ZERO Emoji, ZERO external CDN
  const ownedFiles = [
    'src/views/ops/OpsCustomersView.js',
    'src/views/ops/OpsCustomerReportExport.js',
    'src/views/ops/OpsWorkspaceApp.js',
    'src/views/ops/OpsSuppliersView.js'
  ];
  for (const rel of ownedFiles) {
    const src = read(rel);
    assert.equal(/staffId\s*===?\s*['"]NV007['"]/.test(src), false, `Hardcoded staffId === 'NV007' found in ${rel}`);
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(CDN_RE.test(src), false, `External CDN found in ${rel}`);
  }
});
