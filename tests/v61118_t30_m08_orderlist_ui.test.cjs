'use strict';

/**
 * Times Travel CTV v6.11.18 (Thẻ 30 — T30-M08: Danh sách đơn Desktop V2 + Bộ lọc V2)
 * Covers:
 *   1. Desktop V2 column specs at 1366x768 (220|166|145|210|210|126|195|44 = 1316px) &
 *      1280x768 (199|151|135|199|199|124|193|38 = 1238px), no narrow wrapper cap, no header ellipsis
 *   2. Labels & cell layout: CI dd/mm/yyyy & CO dd/mm/yyyy (4-digit year), NVPT short code
 *      (VPDN/VPHN/Trụ sở — never turns Founder/CEO Trụ sở into VPDN) + full wrapping Sales name,
 *      9.999.999.999 full amounts, Lợi nhuận 15.5px bold for 1.234.567.890 & 1.999.999.999,
 *      independent Col 8 menu (⋮) separated from Duyệt/Không duyệt, 30x30 yellow lock icon
 *   3. Role table presets (Sales/CEO, KTTT NV007, KT Thuế NV006) with CI-CO/CODE, NVPT & independent ⋮ col
 *   4. Filter V2: 3-col Desktop / 2-col Mobile, no Chi nhánh / Tháng duplicate, no "Lọc thêm",
 *      exact 11 fields in exact order, Nguồn tiền 4 checkboxes, Hình thức thu strictly 5 options,
 *      × / Xóa lọc / Hủy / Áp dụng behavior, persistence across pagination & export, exact payload keys
 *   5. Filter V2 RBAC: Sales, KT thuế (NV006), KTTT (NV007), KTTH (NV005), Founder
 *   6. Hygiene: Zero Unicode Emoji & Zero External CDN across OWNED_FILES
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const ROOT = path.resolve(__dirname, '..');
const loadEsm = (...segs) => import(pathToFileURL(path.join(ROOT, ...segs)).href);
const tick = (ms = 45) => new Promise((r) => setTimeout(r, ms));

const OWNED_FILES = [
  'src/views/ops/OpsOrderListView.js',
  'assets/ops-list-suppliers.css',
  'tests/v61118_t30_m08_orderlist_ui.test.cjs'
];

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|stackpath\.bootstrapcdn\.com)/i;

function makeDomEnv(width = 1366, height = 768) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height });
  win.innerWidth = width;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const main = doc.createElement('main');
  main.className = 'ops-main';
  const host = doc.createElement('div');
  host.className = 'ops-view-host';
  main.appendChild(host);
  root.appendChild(main);
  doc.body.appendChild(root);
  return { win, doc, root, main, host };
}

function sampleV2Orders() {
  return [
    {
      orderCode: 'TIMESBK0127',
      orderName: 'Shilla Monogram Đà Nẵng',
      primaryServiceName: 'Shilla Monogram Đà Nẵng',
      orderType: 'BOOKING',
      status: 'confirmed',
      bookedDate: '2026-12-26',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      ctvName: 'An Travel',
      guestRepName: 'Khách An',
      branch: 'VP Đà Nẵng',
      branchCode: 'VPĐN',
      salesStaffId: 'NV011',
      salesEmail: 'linh.mk@timestravel.vn',
      salesName: 'Mai Khánh Linh',
      totalReceivable: 9999999999,
      actualReceived: 1234567890,
      remainingReceivable: 8765432109,
      totalPayable: 8765432109,
      actualPaid: 0,
      orderProfit: 1234567890,
      commissionStatus: 'pending',
      vatStatus: 'requested',
      needsInvoice: true,
      paymentSources: ['company'],
      collectionMethod: 'bank_transfer',
      hasNormalTransferPayment: true,
      unreadCommentsCount: 1,
      hasUnreadComments: true,
      commentsCount: 1
    },
    {
      orderCode: 'TIMESBK0227',
      orderName: 'Sheraton Grand Đà Nẵng',
      primaryServiceName: 'Sheraton Grand Đà Nẵng',
      orderType: 'BOOKING',
      status: 'confirmed',
      bookedDate: '2026-12-25',
      checkIn: '2027-01-05',
      checkOut: '2027-01-07',
      guestRepName: 'Minh Anh',
      branch: 'Đà Nẵng',
      branchCode: 'VPĐN',
      salesStaffId: 'NV012',
      salesEmail: 'giang.ntk@timestravel.vn',
      salesName: 'Nguyễn Thị Kiều Giang',
      totalReceivable: 9999999999,
      actualReceived: 9999999999,
      remainingReceivable: 0,
      totalPayable: 8000000000,
      actualPaid: 8000000000,
      orderProfit: 1999999999,
      isLocked: true,
      primarySupplierCodeRef: 'HCN67890',
      commissionStatus: 'approved',
      vatStatus: '',
      paymentSources: ['pl'],
      collectionMethod: 'qr_code',
      hasQrPayment: true,
      dynamicQrReceivedTotal: 9999999999,
      commentsCount: 0
    },
    {
      orderCode: 'TIMESBK0327',
      orderName: 'Wyndham Hoi An Royal Beachfront Resort & Villas',
      primaryServiceName: 'Wyndham Hoi An Royal Beachfront Resort & Villas',
      orderType: 'BOOKING',
      status: 'draft_unsent',
      bookedDate: '2026-12-24',
      checkIn: '2026-12-30',
      checkOut: '2027-01-01',
      ctvName: 'Bình Travel',
      guestRepName: 'Khách Bình',
      branch: 'Trụ sở',
      branchCode: 'HQ',
      salesStaffId: 'NV001',
      salesEmail: 'book.timestravel@gmail.com',
      salesName: 'Founder Times Travel',
      totalReceivable: 5000000,
      actualReceived: 0,
      remainingReceivable: 5000000,
      totalPayable: 4000000,
      actualPaid: 2000000,
      orderProfit: 1000000,
      commissionStatus: 'rejected',
      vatStatus: '',
      paymentSources: ['nts'],
      collectionMethod: 'cash',
      commentsCount: 2,
      unreadCommentsCount: 2,
      hasUnreadComments: true
    },
    {
      orderCode: 'TIMESBK0427',
      orderName: 'InterContinental Hanoi Landmark72',
      primaryServiceName: 'InterContinental Hanoi Landmark72',
      orderType: 'BOOKING',
      status: 'waiting_supplier',
      bookedDate: '2026-12-23',
      checkIn: '2027-01-10',
      checkOut: '2027-01-12',
      guestRepName: 'Khách Hà Nội',
      branch: 'Hà Nội',
      branchCode: 'VPHN',
      salesStaffId: 'NV015',
      salesEmail: 'linh.nn@timestravel.vn',
      salesName: 'Nguyễn Ngọc Linh',
      totalReceivable: 6000000,
      actualReceived: 3000000,
      remainingReceivable: 3000000,
      totalPayable: 5000000,
      actualPaid: 0,
      orderProfit: 1000000,
      commissionStatus: 'pending',
      vatStatus: 'issued',
      invoiceNumber: '0000999',
      paymentSources: ['other'],
      collectionMethod: 'other',
      commentsCount: 0
    }
  ];
}

// ============================================================================
// 1. DESKTOP V2 COLUMN BUDGETS AT 1366x768 & 1280x768
// ============================================================================

test('T30-M08 [1/6] Exact Desktop V2 column widths at 1366x768 (1316px) & 1280x768 (1238px), independent col 8 menu & Founder/CEO Trụ sở office preservation', async () => {
  const mod = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  assert.equal(mod.DESKTOP_ORDER_LIST_TABLE_CONTENT_WIDTH_PX, 1316);
  assert.equal(mod.DESKTOP_ORDER_LIST_TABLE_FRAME_WIDTH_PX, 1318);
  assert.equal(mod.DESKTOP_ORDER_LIST_TABLE_1280_CONTENT_WIDTH_PX, 1238);
  assert.equal(mod.DESKTOP_ORDER_LIST_TABLE_1280_FRAME_WIDTH_PX, 1240);

  for (const [name, cols] of Object.entries(mod.DESKTOP_ORDER_LIST_COLUMNS_BY_PRESET)) {
    const sumPx = cols.reduce((acc, c) => acc + c.widthPx, 0);
    const sumPct = cols.reduce((acc, c) => acc + parseFloat(c.width), 0);
    assert.equal(sumPx, 1316, `1366 preset ${name} must sum to 1316px, got ${sumPx}`);
    assert.ok(Math.abs(sumPct - 100) < 0.05, `1366 preset ${name} % must sum to 100%, got ${sumPct}`);
    assert.equal(cols[cols.length - 1].key, 'row_actions', `1366 preset ${name} must have independent last menu col`);
    assert.equal(cols[cols.length - 1].widthPx, 44, `1366 preset ${name} menu col must be 44px`);
  }

  for (const [name, cols] of Object.entries(mod.DESKTOP_ORDER_LIST_COLUMNS_1280_BY_PRESET)) {
    const sumPx = cols.reduce((acc, c) => acc + c.widthPx, 0);
    const sumPct = cols.reduce((acc, c) => acc + parseFloat(c.width), 0);
    assert.equal(sumPx, 1238, `1280 preset ${name} must sum to 1238px, got ${sumPx}`);
    assert.ok(Math.abs(sumPct - 100) < 0.05, `1280 preset ${name} % must sum to 100%, got ${sumPct}`);
    assert.equal(cols[cols.length - 1].key, 'row_actions', `1280 preset ${name} must have independent last menu col`);
    assert.equal(cols[cols.length - 1].widthPx, 38, `1280 preset ${name} menu col must be 38px`);
  }

  assert.deepEqual(
    mod.DESKTOP_ORDER_LIST_COLUMNS_BY_PRESET.accountant_general.map((c) => c.widthPx),
    [220, 166, 145, 210, 210, 126, 195, 44]
  );
  assert.deepEqual(
    mod.DESKTOP_ORDER_LIST_COLUMNS_BY_PRESET.founder.map((c) => c.widthPx),
    [220, 166, 145, 210, 210, 126, 195, 44]
  );
  assert.deepEqual(
    mod.DESKTOP_ORDER_LIST_COLUMNS_1280_BY_PRESET.accountant_general.map((c) => c.widthPx),
    [199, 151, 135, 199, 199, 124, 193, 38]
  );
  assert.deepEqual(
    mod.DESKTOP_ORDER_LIST_COLUMNS_1280_BY_PRESET.founder.map((c) => c.widthPx),
    [199, 151, 135, 199, 199, 124, 193, 38]
  );

  // NVPT office code resolver: VPDN, VPHN, Trụ sở — NEVER converts Founder/CEO at Trụ sở to VPDN
  assert.equal(mod.formatOfficeCodeForNvpt('VP Đà Nẵng', 'VPĐN', {}), 'VPDN');
  assert.equal(mod.formatOfficeCodeForNvpt('Hà Nội', 'VPHN', {}), 'VPHN');
  assert.equal(mod.formatOfficeCodeForNvpt('Trụ sở', 'HQ', { salesStaffId: 'NV001' }), 'Trụ sở');
  assert.equal(mod.formatOfficeCodeForNvpt('', '', { salesStaffId: 'NV001', salesEmail: 'book.timestravel@gmail.com' }), 'Trụ sở');
  assert.equal(mod.formatOfficeCodeForNvpt('', '', { salesStaffId: 'NV002', salesEmail: 'ceo@timestravel.vn' }), 'Trụ sở');
});

// ============================================================================
// 2. DESKTOP V2 RENDERING AT 1366px & 1280px (LABELS, PROFIT 15.5px, COL 8 MENU)
// ============================================================================

test('T30-M08 [2/6] KTTH/Founder Desktop V2 rendering at 1366px & 1280px: exact labels, CI/CO 4-digit year, 15.5px bold 1.999.999.999 profit, separated col 8 ⋮ & wide host wrapper', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  for (const vp of [
    { width: 1366, expectedWidths: [220, 166, 145, 210, 210, 126, 195, 44], bp: '1366', contentPx: '1316' },
    { width: 1280, expectedWidths: [199, 151, 135, 199, 199, 124, 193, 38], bp: '1280', contentPx: '1238' }
  ]) {
    resetOpsOrderListState();
    const env = makeDomEnv(vp.width, 768);
    const handle = await renderOpsOrderListView(env.host, {
      doc: env.doc,
      actor: {
        email: 'ktth@timestravel.vn',
        staffId: 'NV005',
        staffRole: 'accountant_general',
        isGeneralAccountant: true,
        isAccountant: true,
        canSeeActualPaid: true
      },
      client: {
        listOrders: async () => ({ ok: true, orders: sampleV2Orders() }),
        listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
      },
      onToast: () => {}
    });
    await tick(60);

    // Wide wrapper classes remove old narrow 1120px cap on mount
    assert.equal(env.host.classList.contains('tt-ol-host-wide'), true);
    assert.equal(env.main.classList.contains('tt-ol-main-wide'), true);

    const wrap = env.host.querySelector('[data-desktop-compact-wrap="true"]');
    const table = env.host.querySelector('table.tt-ol-table-compact');
    assert.equal(wrap.getAttribute('data-desktop-breakpoint'), vp.bp);
    assert.equal(wrap.getAttribute('data-desktop-width-px'), vp.contentPx);
    assert.equal(table.style.maxWidth, 'none');

    const colWidths = Array.from(table.querySelectorAll('colgroup col')).map((c) => Number(c.getAttribute('data-width-px')));
    assert.deepEqual(colWidths, vp.expectedWidths);

    // Exact 8 headers (last col empty text with aria-label)
    const ths = Array.from(table.querySelectorAll('thead th'));
    assert.deepEqual(
      ths.map((th) => th.textContent.trim()),
      ['Mã đơn / Dịch vụ', 'CI \u2013 CO / CODE', 'NVPT', 'Thu khách', 'Chi NCC', 'Lợi nhuận', 'Duyệt hoa hồng', '']
    );
    assert.equal(ths[7].getAttribute('data-col-key'), 'row_actions');
    assert.equal(ths[7].getAttribute('aria-label'), 'Thao tác');

    // Row 1: CI/CO 2 lines with full 4-digit year, VPDN + Mai Khánh Linh, 9.999.999.999 & 1.234.567.890
    const row1 = table.querySelector('tbody tr[data-order-code="TIMESBK0127"]');
    const ciLine = row1.querySelector('[data-stay-line="checkin"]');
    const coLine = row1.querySelector('[data-stay-line="checkout"]');
    assert.equal(ciLine.querySelector('.tt-ol-stay-line-lbl').textContent.trim(), 'CI');
    assert.equal(ciLine.querySelector('.tt-ol-stay-line-val').textContent.trim(), '29/12/2026');
    assert.equal(coLine.querySelector('.tt-ol-stay-line-lbl').textContent.trim(), 'CO');
    assert.equal(coLine.querySelector('.tt-ol-stay-line-val').textContent.trim(), '31/12/2026');
    assert.equal(row1.querySelector('.tt-ol-td-office').textContent.trim(), 'VPDN');
    assert.equal(row1.querySelector('.tt-ol-td-sales').textContent.trim(), 'Mai Khánh Linh');
    assert.equal(row1.querySelector('[data-fin-val="total_receivable"]').textContent.trim(), '9.999.999.999');

    // Row 2: 1.999.999.999 profit at 15.5px bold + 30x30 yellow lock icon + full Sales name
    const row2 = table.querySelector('tbody tr[data-order-code="TIMESBK0227"]');
    const profit2 = row2.querySelector('td[data-col-key="profit"]');
    assert.equal(profit2.textContent.trim(), '1.999.999.999');
    assert.equal(profit2.getAttribute('data-profit-font'), '15.5px');
    assert.equal(profit2.style.fontSize, '15.5px');
    assert.equal(profit2.style.fontWeight, '700');
    const lockIcon = row2.querySelector('.tt-ol-lock-icon[data-order-locked="true"]');
    assert.ok(lockIcon && lockIcon.style.width === '30px' && lockIcon.style.height === '30px');
    assert.equal(row2.querySelector('.tt-ol-td-sales').textContent.trim(), 'Nguyễn Thị Kiều Giang');

    // Row 3: Founder NV001 shows "Trụ sở" (NEVER VPDN)
    const row3 = table.querySelector('tbody tr[data-order-code="TIMESBK0327"]');
    assert.equal(row3.querySelector('.tt-ol-td-office').textContent.trim(), 'Trụ sở');

    // Row 4: VPHN
    const row4 = table.querySelector('tbody tr[data-order-code="TIMESBK0427"]');
    assert.equal(row4.querySelector('.tt-ol-td-office').textContent.trim(), 'VPHN');

    // Col 7 has Duyệt/Không duyệt + Bình luận, ZERO ⋮ button; Col 8 has ⋮ button exclusively
    const tdAct = row1.querySelector('td[data-col-key="status_actions"]');
    const tdMore = row1.querySelector('td[data-col-key="row_actions"]');
    assert.ok(tdAct.querySelector('[data-comm-action="approved"]'));
    assert.ok(tdAct.querySelector('[data-comm-action="rejected"]'));
    assert.ok(tdAct.querySelector('[data-action="open-order-comments"]'));
    assert.equal(tdAct.querySelector('.tt-ol-more-btn'), null, '⋮ menu button MUST NOT be inside Duyệt hoa hồng col 7');
    assert.ok(tdMore && tdMore.querySelector('.tt-ol-more-btn'), '⋮ menu button MUST live inside independent col 8');

    // Scoped CSS verification: no header ellipsis, min-height 136px row, 15.5px profit
    const css = env.doc.getElementById('tt-ol-v695-compact-style').textContent || '';
    assert.match(css, /thead th\{[^}]*overflow:\s*visible[^}]*text-overflow:\s*clip/i);
    assert.match(css, /tbody tr\{height:\s*136px/i);
    assert.match(css, /\.tt-ol-num-profit\{[^}]*font-size:\s*15\.5px/i);

    handle.destroy();
    assert.equal(env.host.classList.contains('tt-ol-host-wide'), false, 'Wide host class cleaned up on destroy');
    assert.equal(env.main.classList.contains('tt-ol-main-wide'), false, 'Wide main class cleaned up on destroy');
    await env.win.happyDOM.close();
  }
});

// ============================================================================
// 3. OTHER ROLES (SALES / CEO, KTTT NV007, KT THUẾ NV006) KEEP COLUMN VISIBILITY + V2 LABELS + COL ⋮
// ============================================================================

test('T30-M08 [3/6] Sales/CEO, KTTT (NV007) & KT Thuế (NV006) desktop tables keep role columns + CI-CO/CODE + NVPT + separated ⋮ column', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  const cases = [
    {
      name: 'Sales',
      actor: { email: 'linh.mk@timestravel.vn', staffId: 'NV011', isSales: true },
      expectedHeaders: ['Mã đơn / Dịch vụ', 'CI \u2013 CO / CODE', 'Thu khách', 'Tổng phải chi', 'Lợi nhuận', 'Trạng thái / Thao tác', '']
    },
    {
      name: 'CEO NV002',
      actor: { email: 'ceo@timestravel.vn', staffId: 'NV002', staffRole: 'ceo', isCeo: true, canViewAllBranches: true },
      expectedHeaders: ['Mã đơn / Dịch vụ', 'CI \u2013 CO / CODE', 'Thu khách', 'Tổng phải chi', 'Lợi nhuận', 'Trạng thái / Thao tác', '']
    },
    {
      name: 'KTTT NV007',
      actor: { email: 'kttt@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', isPaymentAccountant: true, isAccountant: true, canSeeActualPaid: true },
      expectedHeaders: ['Mã đơn / Dịch vụ', 'CI \u2013 CO / CODE', 'NVPT', 'Thu khách', 'Chi NCC', 'Hạn thanh toán', 'Trạng thái / Thao tác', '']
    },
    {
      name: 'KT Thuế NV006',
      actor: { email: 'tax@timestravel.vn', staffId: 'NV006', staffRole: 'accountant_tax', isTaxAccountant: true, isAccountant: true, canSeeActualPaid: false },
      expectedHeaders: ['Mã đơn / Dịch vụ', 'CI \u2013 CO / CODE', 'NVPT', 'Thu khách', 'Trạng thái / Thao tác', '']
    }
  ];

  for (const c of cases) {
    resetOpsOrderListState();
    const env = makeDomEnv(1366, 768);
    const handle = await renderOpsOrderListView(env.host, {
      doc: env.doc,
      actor: c.actor,
      client: {
        listOrders: async () => ({ ok: true, orders: sampleV2Orders() }),
        listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
      },
      onToast: () => {}
    });
    await tick(55);

    const headers = Array.from(env.host.querySelectorAll('table.tt-ol-table thead th')).map((th) => th.textContent.trim());
    assert.deepEqual(headers, c.expectedHeaders, `${c.name}: headers mismatch`);
    const firstRow = env.host.querySelector('table.tt-ol-table tbody tr');
    assert.ok(firstRow);
    assert.equal(firstRow.querySelector('td[data-col-key="status_actions"] .tt-ol-more-btn'), null, `${c.name}: no ⋮ inside status_actions`);
    assert.ok(firstRow.querySelector('td[data-col-key="row_actions"] .tt-ol-more-btn'), `${c.name}: ⋮ inside independent row_actions`);

    if (c.name === 'KTTT NV007') {
      assert.equal((env.host.textContent || '').includes('Lợi nhuận'), false, 'KTTT must NOT show Lợi nhuận');
      assert.equal(env.host.querySelectorAll('[data-comm-action]').length, 0, 'KTTT must NOT show Duyệt hoa hồng buttons');
    }

    handle.destroy();
    await env.win.happyDOM.close();
  }
});

// ============================================================================
// 4. BỘ LỌC V2 (M08-03, M08-04, M08-05): 11 FIELDS, 4 SOURCES, 5 COLLECTION METHODS, PAYLOAD & EXPORT
// ============================================================================

test('T30-M08 [4/6] Bộ lọc V2: 3-col Desktop / 2-col Mobile, exact 11 fields, Nguồn tiền 4 checkboxes, Hình thức thu 5 options, full payload to listOrders & export', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  resetOpsOrderListState();

  const listCalls = [];
  const exportCalls = [];
  const env = makeDomEnv(1366, 768);
  const handle = await renderOpsOrderListView(env.host, {
    doc: env.doc,
    actor: {
      email: 'founder@timestravel.vn',
      staffId: 'NV001',
      isSuperAdmin: true,
      isFounderViewer: true,
      canSeeActualPaid: true
    },
    client: {
      listOrders: async (filter) => {
        listCalls.push(filter);
        return { ok: true, orders: sampleV2Orders() };
      },
      exportMyOrdersMonthly: async (payload) => {
        exportCalls.push(payload);
        return { ok: true, fileName: 'test', tabName: 'T12', spec: { rows: [] } };
      },
      listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
    },
    onToast: () => {}
  });
  await tick(60);

  // Open Filter V2 panel
  const filterBtn = env.host.querySelector('[data-action="toggle-order-filter"]');
  filterBtn.click();
  await tick(25);

  const panel = env.host.querySelector('.tt-ol-filter-panel.is-v2[data-filter-version="v2"]');
  assert.ok(panel, 'Filter V2 panel rendered');
  assert.equal((panel.textContent || '').includes('Lọc thêm'), false, 'MUST NOT show "Lọc thêm" button');
  assert.equal(panel.querySelector('[data-filter="branch"]'), null, 'MUST NOT duplicate Chi nhánh inside Filter V2');
  assert.equal(panel.querySelector('input[type="month"]'), null, 'MUST NOT duplicate Tháng/kỳ inside Filter V2');

  // Verify exact 11 fields in exact order & full labels
  const fieldNodes = Array.from(panel.querySelectorAll('[data-filter-field]'));
  assert.equal(fieldNodes.length, 11, 'Founder/KTTH sees all 11 fields');
  assert.deepEqual(
    fieldNodes.map((n) => n.getAttribute('data-filter-field')),
    [
      'orderDate',
      'checkIn',
      'checkOut',
      'status',
      'staffId',
      'commissionStatus',
      'customerPayStatus',
      'supplierPayStatus',
      'vatFilter',
      'paymentSources',
      'collectionMethod'
    ]
  );
  assert.deepEqual(
    fieldNodes.map((n) => n.querySelector('.tt-ol-label').textContent.trim()),
    [
      'Ngày đặt',
      'Ngày check-in',
      'Ngày check-out',
      'Trạng thái đơn',
      'Nhân viên phụ trách',
      'Duyệt hoa hồng',
      'Thu khách',
      'Chi NCC',
      'VAT',
      'Nguồn tiền',
      'Hình thức thu'
    ]
  );

  // Verify Duyệt hoa hồng, Thu khách, Chi NCC, VAT options
  const optPairs = (sel) => Array.from(sel.options).map((o) => [o.value, o.textContent.trim()]);
  assert.deepEqual(optPairs(panel.querySelector('select[data-filter="commissionStatus"]')), [
    ['', 'Tất cả'],
    ['pending', 'Chờ duyệt'],
    ['approved', 'Đã duyệt'],
    ['rejected', 'Không duyệt']
  ]);
  assert.deepEqual(optPairs(panel.querySelector('select[data-filter="customerPayStatus"]')), [
    ['', 'Tất cả'],
    ['unpaid', 'Chưa thu'],
    ['partial', 'Thu một phần'],
    ['paid', 'Đã thu đủ']
  ]);
  assert.deepEqual(optPairs(panel.querySelector('select[data-filter="supplierPayStatus"]')), [
    ['', 'Tất cả'],
    ['unpaid', 'Chưa chi'],
    ['partial', 'Chi một phần'],
    ['paid', 'Đã chi đủ']
  ]);
  assert.deepEqual(optPairs(panel.querySelector('select[data-filter="vatFilter"]')), [
    ['', 'Tất cả'],
    ['requested', 'Có yêu cầu'],
    ['not_requested', 'Không yêu cầu']
  ]);

  // Verify Nguồn tiền: 4 multi-select checkboxes
  const srcChecks = Array.from(panel.querySelectorAll('input[data-filter-payment-source]'));
  assert.deepEqual(
    srcChecks.map((cb) => [cb.value, cb.parentElement.textContent.trim()]),
    [
      ['company', 'TK Công ty'],
      ['pl', 'TK PL'],
      ['nts', 'TK NTS'],
      ['other', 'Nguồn khác']
    ]
  );

  // Verify Hình thức thu: strictly 5 options (M08-05)
  const collSel = panel.querySelector('select[data-filter="collectionMethod"]');
  assert.equal(collSel.options.length, 5, 'Hình thức thu MUST have strictly 5 options');
  assert.deepEqual(optPairs(collSel), [
    ['', 'Tất cả'],
    ['bank_transfer', 'Chuyển khoản thường'],
    ['qr_code', 'QR code'],
    ['cash', 'Tiền mặt'],
    ['other', 'Hình thức khác']
  ]);

  // Verify CSS has 3-col Desktop & 2-col Mobile rules
  const css = env.doc.getElementById('tt-ol-v695-compact-style').textContent || '';
  assert.match(css, /\.tt-ol-filter-grid-v2\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/i);
  assert.match(css, /@media \(min-width:769px\)\{.*tt-ol-filter-grid-v2\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/i);

  // Verify action buttons: ×, Xóa lọc, Hủy, Áp dụng
  assert.ok(panel.querySelector('[data-action="close-order-filter"]'));
  assert.ok(panel.querySelector('[data-action="clear-filter-panel"]'));
  assert.ok(panel.querySelector('[data-action="cancel-order-filter"]'));
  assert.ok(panel.querySelector('[data-action="apply-order-filter"]'));

  // Test Hủy discards draft edits without applying
  collSel.value = 'cash';
  panel.querySelector('[data-action="cancel-order-filter"]').click();
  await tick(20);
  assert.equal(env.host.querySelector('.tt-ol-filter-panel'), null, 'Hủy collapses filter panel');
  assert.equal(filterBtn.getAttribute('data-active-filter-count'), '0', 'Hủy does not apply unsaved filter');

  // Re-open, fill all filter fields, apply
  filterBtn.click();
  await tick(25);
  const p2 = env.host.querySelector('.tt-ol-filter-panel.is-v2');
  const setProxy = (attr, val) => {
    const inp = p2.querySelector(`input[data-filter="${attr}"]`);
    inp.value = val;
    inp.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  };
  setProxy('bookedFrom', '2026-12-25');
  setProxy('bookedTo', '2026-12-26');
  setProxy('checkInFrom', '2026-12-28');
  setProxy('checkInTo', '2027-01-10');
  setProxy('checkOutFrom', '2026-12-30');
  setProxy('checkOutTo', '2027-01-12');
  p2.querySelector('select[data-filter="status"]').value = 'confirmed';
  p2.querySelector('select[data-filter="staffId"]').value = 'NV011';
  p2.querySelector('select[data-filter="commissionStatus"]').value = 'pending';
  p2.querySelector('select[data-filter="customerPayStatus"]').value = 'partial';
  p2.querySelector('select[data-filter="supplierPayStatus"]').value = 'unpaid';
  p2.querySelector('select[data-filter="vatFilter"]').value = 'requested';
  const cbComp = p2.querySelector('input[data-filter-payment-source="company"]');
  cbComp.checked = true;
  cbComp.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  const cbPl = p2.querySelector('input[data-filter-payment-source="pl"]');
  cbPl.checked = true;
  cbPl.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  p2.querySelector('select[data-filter="collectionMethod"]').value = 'bank_transfer';

  p2.querySelector('[data-action="apply-order-filter"]').click();
  await tick(60);

  // Auto-collapses, updates count badge, filters table to TIMESBK0127, sends full payload
  assert.equal(env.host.querySelector('.tt-ol-filter-panel'), null, 'Áp dụng auto-collapses panel');
  assert.equal(filterBtn.getAttribute('data-active-filter-count'), '11');
  const rowsAfter = Array.from(env.host.querySelectorAll('table.tt-ol-table tbody tr')).map((r) => r.getAttribute('data-order-code'));
  assert.deepEqual(rowsAfter, ['TIMESBK0127']);

  const lastPayload = listCalls[listCalls.length - 1];
  assert.equal(lastPayload.orderDateFrom, '2026-12-25');
  assert.equal(lastPayload.orderDateTo, '2026-12-26');
  assert.equal(lastPayload.checkInFrom, '2026-12-28');
  assert.equal(lastPayload.checkInTo, '2027-01-10');
  assert.equal(lastPayload.checkOutFrom, '2026-12-30');
  assert.equal(lastPayload.checkOutTo, '2027-01-12');
  assert.equal(lastPayload.status, 'confirmed');
  assert.equal(lastPayload.staffId, 'NV011');
  assert.equal(lastPayload.commissionStatus, 'pending');
  assert.equal(lastPayload.customerPayStatus, 'partial');
  assert.equal(lastPayload.supplierPayStatus, 'unpaid');
  assert.equal(lastPayload.vatFilter, 'requested');
  assert.deepEqual(lastPayload.paymentSources, ['company', 'pl']);
  assert.equal(lastPayload.collectionMethod, 'bank_transfer');

  // Filter persists across page size change & export
  const pageSizeSel = env.host.querySelector('.ops-page-size-select');
  assert.ok(pageSizeSel);
  pageSizeSel.value = '50';
  pageSizeSel.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  await tick(30);
  assert.equal(
    Array.from(env.host.querySelectorAll('table.tt-ol-table tbody tr')).length,
    1,
    'Active V2 filters remain applied after changing page size'
  );

  env.host.querySelector('[data-action="toggle-export-menu"]').click();
  env.host.querySelector('[data-action="export-my-orders-gsheet"]').click();
  await tick(50);
  assert.equal(exportCalls.length, 1);
  assert.deepEqual(exportCalls[0].filter.paymentSources, ['company', 'pl']);
  assert.equal(exportCalls[0].filter.collectionMethod, 'bank_transfer');
  assert.equal(exportCalls[0].filter.vatFilter, 'requested');

  handle.destroy();
  resetOpsOrderListState();
  await env.win.happyDOM.close();
});

// ============================================================================
// 5. FILTER V2 RBAC (SALES, KT THUẾ, KTTT, KTTH, FOUNDER)
// ============================================================================

test('T30-M08 [5/6] Filter V2 RBAC: Sales hides Nhân viên phụ trách & Chi NCC; KT thuế hides Duyệt hoa hồng & Chi NCC; KTTT hides Duyệt hoa hồng; KTTH/Founder see all 11', async () => {
  const { renderOpsOrderListView, resetOpsOrderListState } = await loadEsm('src', 'views', 'ops', 'OpsOrderListView.js');

  const rbacCases = [
    {
      name: 'Sales',
      actor: { email: 'linh.mk@timestravel.vn', staffId: 'NV011', isSales: true },
      mustHave: ['orderDate', 'checkIn', 'checkOut', 'status', 'commissionStatus', 'customerPayStatus', 'vatFilter', 'paymentSources', 'collectionMethod'],
      mustHide: ['staffId', 'supplierPayStatus']
    },
    {
      name: 'KT Thuế (accountant_tax)',
      actor: { email: 'tax@timestravel.vn', staffId: 'NV006', staffRole: 'accountant_tax', isTaxAccountant: true, isAccountant: true, canSeeActualPaid: false },
      mustHave: ['orderDate', 'checkIn', 'checkOut', 'status', 'staffId', 'customerPayStatus', 'vatFilter', 'paymentSources', 'collectionMethod'],
      mustHide: ['commissionStatus', 'supplierPayStatus']
    },
    {
      name: 'KTTT (accountant_payment)',
      actor: { email: 'kttt@timestravel.vn', staffId: 'NV007', staffRole: 'accountant_payment', isPaymentAccountant: true, isAccountant: true, canSeeActualPaid: true },
      mustHave: ['orderDate', 'checkIn', 'checkOut', 'status', 'staffId', 'customerPayStatus', 'supplierPayStatus', 'vatFilter', 'paymentSources', 'collectionMethod'],
      mustHide: ['commissionStatus']
    },
    {
      name: 'KTTH (accountant_general)',
      actor: { email: 'ktth@timestravel.vn', staffId: 'NV005', staffRole: 'accountant_general', isGeneralAccountant: true, isAccountant: true, canSeeActualPaid: true },
      mustHave: ['orderDate', 'checkIn', 'checkOut', 'status', 'staffId', 'commissionStatus', 'customerPayStatus', 'supplierPayStatus', 'vatFilter', 'paymentSources', 'collectionMethod'],
      mustHide: []
    },
    {
      name: 'Founder',
      actor: { email: 'book.timestravel@gmail.com', staffId: 'NV001', isSuperAdmin: true, isFounderViewer: true, canSeeActualPaid: true },
      mustHave: ['orderDate', 'checkIn', 'checkOut', 'status', 'staffId', 'commissionStatus', 'customerPayStatus', 'supplierPayStatus', 'vatFilter', 'paymentSources', 'collectionMethod'],
      mustHide: []
    }
  ];

  for (const tc of rbacCases) {
    resetOpsOrderListState();
    const env = makeDomEnv(390, 844);
    const handle = await renderOpsOrderListView(env.host, {
      doc: env.doc,
      actor: tc.actor,
      client: {
        listOrders: async () => ({ ok: true, orders: sampleV2Orders() }),
        listUnifiedCtvRequests: async () => ({ ok: true, items: [], counts: { actionableCount: 0 } })
      },
      onToast: () => {}
    });
    await tick(50);

    env.host.querySelector('[data-action="toggle-order-filter"]').click();
    await tick(20);
    const panel = env.host.querySelector('.tt-ol-filter-panel.is-v2');
    assert.ok(panel, `${tc.name}: Filter V2 panel must open`);

    const renderedKeys = Array.from(panel.querySelectorAll('[data-filter-field]')).map((n) => n.getAttribute('data-filter-field'));
    assert.deepEqual(renderedKeys, tc.mustHave, `${tc.name}: visible filter fields mismatch`);
    for (const hiddenKey of tc.mustHide) {
      assert.equal(panel.querySelector(`[data-filter-field="${hiddenKey}"]`), null, `${tc.name}: MUST hide ${hiddenKey}`);
    }

    handle.destroy();
    await env.win.happyDOM.close();
  }
});

// ============================================================================
// 6. HYGIENE: ZERO EMOJI & ZERO EXTERNAL CDN
// ============================================================================

test('T30-M08 [6/6] Hygiene: Zero Unicode Emoji & Zero External CDN across all OWNED_FILES', () => {
  for (const rel of OWNED_FILES) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(STRICT_EMOJI_RE.test(src), false, `Unicode Emoji found in ${rel}`);
    assert.equal(EXTERNAL_CDN_RE.test(src), false, `External CDN URL found in ${rel}`);
  }
});
