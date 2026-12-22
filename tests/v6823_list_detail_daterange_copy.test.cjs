'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();

const ROOT = path.resolve(__dirname, '..');

function makeEnv({ width = 1280, clipboardImpl = null, execCommandImpl = null } = {}) {
  const win = new Window({ url: 'https://timestravel.local/KLV' });
  win.innerWidth = width;
  const doc = win.document;
  const root = doc.createElement('div');
  root.id = 'tt-ops-root';
  const host = doc.createElement('div');
  root.appendChild(host);
  doc.body.appendChild(root);

  if (clipboardImpl !== undefined) {
    Object.defineProperty(win.navigator, 'clipboard', {
      configurable: true,
      value: clipboardImpl
    });
  }
  if (typeof execCommandImpl === 'function') {
    doc.execCommand = execCommandImpl;
  } else {
    doc.execCommand = () => false;
  }

  return { win, doc, root, host };
}

function settle(ms = 40) {
  return new Promise((r) => setTimeout(r, ms));
}

function sampleOrder(overrides = {}) {
  return {
    orderCode: 'TIMESBK0726',
    orderName: 'Vinpearl Resort Nha Trang',
    primaryServiceName: 'Vinpearl Resort Nha Trang',
    orderType: 'BOOKING',
    status: 'confirmed',
    customerType: 'GUEST',
    guestRepName: 'Nguyen Van A',
    guestPhone: '0901234567',
    branch: 'VP Đà Nẵng',
    branchCode: 'VPĐN',
    salesEmail: 'sales@timestravel.vn',
    salesName: 'Minh Sales',
    bookingDate: '2026-11-20',
    createdAt: '2026-12-01T02:30:00.000Z',
    totalReceivable: 10000000,
    actualReceived: 5000000,
    remainingReceivable: 5000000,
    totalPayable: 8000000,
    actualPaid: 0,
    orderProfit: 2000000,
    checkIn: '2026-12-10',
    checkOut: '2026-12-12',
    itemCount: 1,
    isLocked: false,
    ...overrides
  };
}

function sampleItem(overrides = {}) {
  return {
    itemId: 'item-1',
    serviceType: 'HOTEL',
    serviceName: 'Vinpearl Resort Nha Trang',
    supplierName: 'Vinpearl',
    checkIn: '2026-12-10',
    checkOut: '2026-12-12',
    nights: 2,
    adults: 2,
    children: 0,
    status: 'confirmed',
    netLines: [{ label: 'Phòng Deluxe', qty: 1, nights: 2, unitPrice: 4000000 }],
    ...overrides
  };
}

function makeDetailCtx(doc, { order, items = [sampleItem()], toasts = [] }) {
  return {
    doc,
    actor: {
      email: 'sales@timestravel.vn',
      role: 'SALES',
      isSales: true,
      isManager: false,
      isAccountant: false,
      isSuperAdmin: false,
      branchCode: 'VPĐN'
    },
    client: {
      getOrderDetail: async () => ({ ok: true, order, items }),
      listSuppliers: async () => ({ ok: true, suppliers: [] }),
      listOrderComments: async () => ({ ok: true, comments: [], unreadCount: 0 }),
      updateOrderHeader: async () => ({ ok: true, order })
    },
    navigate: () => {},
    onOpenFinanceDrawer: () => {},
    onToast: (msg, type) => toasts.push({ msg, type })
  };
}

test('v6.8.23 [#14-a] OpsOrderDetailView: single "Ngày đặt · giờ Việt Nam" row reads bookingDate only + separate read-only "Ngày tạo: DD/MM/YYYY"', async () => {
  const { renderOpsOrderDetailView } = await import(pathToFileURL(path.join(ROOT, 'src/views/ops/OpsOrderDetailView.js')).href);
  const env = makeEnv();
  const toasts = [];
  const ctx = makeDetailCtx(env.doc, {
    order: sampleOrder({ bookingDate: '2026-11-20', createdAt: '2026-12-01T02:30:00.000Z' }),
    toasts
  });

  const destroy = await renderOpsOrderDetailView(env.host, ctx, { orderCode: 'TIMESBK0726' });
  await settle(80);

  const infoGrid = env.host.querySelector('[data-ops-order-info-grid="true"]');
  assert.ok(infoGrid, 'info grid rendered');

  // Strictly 1 bookingDate cell, NO duplicate "Ngày đặt booking" row
  const bookingCells = infoGrid.querySelectorAll('[data-order-info-field="bookingDate"]');
  assert.equal(bookingCells.length, 1);
  assert.equal(infoGrid.querySelectorAll('[data-order-info-field="bookedAt"]').length, 0);
  assert.equal(infoGrid.textContent.includes('Ngày đặt booking'), false);

  const bkCell = bookingCells[0];
  assert.equal(bkCell.getAttribute('data-booking-date-missing'), 'false');
  assert.match(bkCell.textContent, /Ngày đặt · giờ Việt Nam/);
  assert.match(bkCell.textContent, /20\/11\/2026/);
  assert.equal(bkCell.textContent.includes('01/12/2026'), false);

  const createdMeta = infoGrid.querySelector('[data-order-info-field="createdDate"]');
  assert.ok(createdMeta, 'separate createdDate meta rendered');
  assert.equal(createdMeta.textContent.trim(), 'Ngày tạo: 01/12/2026');

  if (typeof destroy === 'function') destroy();
  await env.win.happyDOM.close();
});

test('v6.8.23 [#14-b] OpsOrderDetailView: missing bookingDate shows "Thiếu ngày" on the single row, NEVER falls back to createdAt (GMT+7)', async () => {
  const { renderOpsOrderDetailView } = await import(pathToFileURL(path.join(ROOT, 'src/views/ops/OpsOrderDetailView.js')).href);
  const env = makeEnv();
  // 2026-04-04T18:00:00Z => 2026-04-05 01:00 GMT+7 => 05/04/2026
  const ctx = makeDetailCtx(env.doc, {
    order: sampleOrder({ bookingDate: '', createdAt: '2026-04-04T18:00:00.000Z' })
  });

  const destroy = await renderOpsOrderDetailView(env.host, ctx, { orderCode: 'TIMESBK0726' });
  await settle(80);

  const bkCell = env.host.querySelector('[data-order-info-field="bookingDate"]');
  assert.ok(bkCell);
  assert.equal(bkCell.getAttribute('data-booking-date-missing'), 'true');
  assert.match(bkCell.textContent, /Ngày đặt · giờ Việt Nam/);
  assert.match(bkCell.textContent, /Thiếu ngày/);
  assert.equal(bkCell.textContent.includes('05/04/2026'), false);

  const createdMeta = env.host.querySelector('[data-order-info-field="createdDate"]');
  assert.ok(createdMeta);
  assert.equal(createdMeta.textContent.trim(), 'Ngày tạo: 05/04/2026');

  if (typeof destroy === 'function') destroy();
  await env.win.happyDOM.close();
});

test('v6.8.23 [#15-a] OpsOrderListView: 2 independent single-box DateRangePickers (allowSameDay), 1-day filter & isolated "Xóa ngày"', async () => {
  const { renderOpsOrderListView } = await import(pathToFileURL(path.join(ROOT, 'src/views/ops/OpsOrderListView.js')).href);
  const env = makeEnv();
  const listCalls = [];
  const ctx = {
    doc: env.doc,
    actor: {
      email: 'manager@timestravel.vn',
      role: 'MANAGER',
      isManager: true,
      branchCode: 'VPĐN'
    },
    client: {
      listOrders: async (params) => {
        listCalls.push(params);
        return { ok: true, orders: [sampleOrder()], total: 1 };
      },
      listCtvRequests: async () => ({ ok: true, requests: [] })
    },
    navigate: () => {},
    onToast: () => {}
  };

  const handle = await renderOpsOrderListView(env.host, ctx, {});
  await settle(60);

  // Open filter panel
  const filterBtn = env.host.querySelector('[data-action="toggle-filter-panel"]')
    || Array.from(env.host.querySelectorAll('button')).find((b) => /Bộ lọc/.test(b.textContent));
  assert.ok(filterBtn, 'filter toggle button exists');
  filterBtn.click();
  await settle(30);

  const bookedHost = env.host.querySelector('[data-filter-drp="bookingDate"]');
  const stayHost = env.host.querySelector('[data-filter-drp="checkInDate"]');
  assert.ok(bookedHost, 'bookingDate DRP host exists');
  assert.ok(stayHost, 'checkInDate DRP host exists');

  // Verify no visible <input type="date"> remains (only .sr-only proxies inside .tt-drp)
  const visibleDateInputs = Array.from(env.host.querySelectorAll('input[type="date"]'))
    .filter((inp) => !inp.classList.contains('sr-only'));
  assert.equal(visibleDateInputs.length, 0, 'no legacy visible date inputs in filter panel');

  // Select 1-day range on bookingDate (2026-11-20 -> 2026-11-20)
  const bkTrigger = bookedHost.querySelector('.tt-drp-trigger');
  const ciTrigger = stayHost.querySelector('.tt-drp-trigger');
  assert.ok(bkTrigger && ciTrigger);

  // Use proxy inputs to simulate selecting both ranges, then verify UI labels & isolated clear
  const bkFromProxy = bookedHost.querySelector('input[data-filter="bookedFrom"]');
  const bkToProxy = bookedHost.querySelector('input[data-filter="bookedTo"]');
  bkFromProxy.value = '2026-11-20';
  bkToProxy.value = '2026-11-20';
  bkFromProxy.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  assert.equal(bkTrigger.querySelector('.tt-drp-label').textContent.trim(), '20/11/2026');

  const ciFromProxy = stayHost.querySelector('input[data-filter="checkInFrom"]');
  const ciToProxy = stayHost.querySelector('input[data-filter="checkInTo"]');
  ciFromProxy.value = '2026-12-10';
  ciToProxy.value = '2026-12-15';
  ciFromProxy.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  assert.equal(ciTrigger.querySelector('.tt-drp-label').textContent.trim(), '10/12/2026 → 15/12/2026');

  // Open bookingDate popover and click "Xóa ngày" -> ONLY bookingDate clears; checkInDate stays untouched!
  bkTrigger.click();
  await settle(20);
  const bkClearBtn = bookedHost.querySelector('[data-tt-drp-clear="1"]');
  assert.ok(bkClearBtn, 'Xóa ngày button exists in bookingDate DRP');
  bkClearBtn.click();
  await settle(20);

  assert.equal(bkFromProxy.value, '');
  assert.equal(bkToProxy.value, '');
  assert.equal(ciFromProxy.value, '2026-12-10', 'checkInDate from must remain untouched');
  assert.equal(ciToProxy.value, '2026-12-15', 'checkInDate to must remain untouched');

  // Apply filter and verify payload receives cleared bookingDate + preserved checkInDate
  const applyBtn = Array.from(env.host.querySelectorAll('.tt-ol-filter-actions button'))
    .find((b) => b.textContent.trim() === 'Áp dụng');
  assert.ok(applyBtn);
  applyBtn.click();
  await settle(50);

  const lastCall = listCalls[listCalls.length - 1];
  assert.equal(lastCall.bookedFrom, '');
  assert.equal(lastCall.bookedTo, '');
  assert.equal(lastCall.checkInFrom, '2026-12-10');
  assert.equal(lastCall.checkInTo, '2026-12-15');

  handle.destroy();
  await env.win.happyDOM.close();
});

test('v6.8.23 [#15-b] OpsDashboardView: custom period uses 1 single-box DateRangePicker supporting 1-day filter (from=to)', async () => {
  const { renderOpsDashboardView } = await import(pathToFileURL(path.join(ROOT, 'src/views/ops/OpsDashboardView.js')).href);
  const env = makeEnv();
  const dashCalls = [];
  const ctx = {
    doc: env.doc,
    actor: {
      email: 'sales@timestravel.vn',
      name: 'Minh Sales',
      role: 'SALES',
      isSales: true,
      branchCode: 'VPĐN'
    },
    client: {
      getWorkspaceDashboard: async (payload) => {
        dashCalls.push(payload);
        return {
          ok: true,
          viewMode: 'sales',
          actorSummary: { name: 'Minh Sales', branchCode: 'VPĐN' },
          todoCounts: { unsentCount: 0, waitingCodeCount: 0, hasCodeUnreturnedCount: 0 },
          myMetrics: { orderProfit: 1000000, orderCount: 1 },
          periods: { currStart: payload.fromIso || '2026-12-01', currEnd: payload.toIso || '2026-12-01', dayCount: 1 }
        };
      }
    },
    navigate: () => {},
    onToast: () => {}
  };

  const destroy = await renderOpsDashboardView(env.host, ctx, { mode: 'this_month' });
  await settle(60);

  // Switch to "Chọn kỳ" (custom)
  const customBtn = env.host.querySelector('[data-period-mode="custom"]');
  assert.ok(customBtn, 'custom period button exists');
  customBtn.click();
  await settle(30);

  const drpHost = env.host.querySelector('[data-dash-drp="custom-period"]');
  assert.ok(drpHost, 'dashboard single-box DRP host rendered');
  const visibleDateInputs = Array.from(env.host.querySelectorAll('input[type="date"]'))
    .filter((inp) => !inp.classList.contains('sr-only'));
  assert.equal(visibleDateInputs.length, 0, 'no legacy 2 date inputs in dashboard custom range');

  // Set 1-day range 2026-12-05 -> 2026-12-05
  const fromProxy = drpHost.querySelector('input[data-dash-filter="fromIso"]');
  const toProxy = drpHost.querySelector('input[data-dash-filter="toIso"]');
  fromProxy.value = '2026-12-05';
  toProxy.value = '2026-12-05';
  fromProxy.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  assert.equal(drpHost.querySelector('.tt-drp-label').textContent.trim(), '05/12/2026');

  const applyBtn = Array.from(env.host.querySelectorAll('.ops-dash-custom-range button'))
    .find((b) => b.textContent.trim() === 'Áp dụng');
  assert.ok(applyBtn);
  applyBtn.click();
  await settle(60);

  const last = dashCalls[dashCalls.length - 1];
  assert.equal(last.mode, 'custom');
  assert.equal(last.fromIso, '2026-12-05');
  assert.equal(last.toIso, '2026-12-05');

  if (typeof destroy === 'function') destroy();
  await env.win.happyDOM.close();
});

test('v6.8.23 [#16-a] OpsOrderListView: 1-tap copy button copies exact TIMESBK code without opening detail, hides when pending/empty, no fake toast on failure', async () => {
  const { renderOpsOrderListView } = await import(pathToFileURL(path.join(ROOT, 'src/views/ops/OpsOrderListView.js')).href);
  const copiedValues = [];
  let shouldFailClipboard = false;
  const env = makeEnv({
    width: 390,
    clipboardImpl: {
      writeText: async (val) => {
        if (shouldFailClipboard) throw new Error('Clipboard denied');
        copiedValues.push(val);
      }
    }
  });
  const toasts = [];
  const openedDetails = [];
  const ctx = {
    doc: env.doc,
    actor: { email: 'sales@timestravel.vn', role: 'SALES', isSales: true, branchCode: 'VPĐN' },
    client: {
      listOrders: async () => ({
        ok: true,
        orders: [
          sampleOrder({ orderCode: 'TIMESBK0726' }),
          sampleOrder({ orderCode: '', orderName: 'Don chua co ma' }),
          sampleOrder({ orderCode: 'TIMESBK9999', orderCodePending: true, orderName: 'Don dang cho ma' })
        ],
        total: 3
      }),
      listCtvRequests: async () => ({ ok: true, requests: [] })
    },
    navigate: (view, params) => openedDetails.push({ view, params }),
    onOpenOrderDetail: (code) => openedDetails.push({ view: 'order-detail', code }),
    onToast: (msg, type) => toasts.push({ msg, type })
  };

  const handle = await renderOpsOrderListView(env.host, ctx, {});
  await settle(80);

  const mobileCopyBtns = env.host.querySelectorAll('.tt-ol-card .ops-copy-code-btn');
  const desktopCopyBtns = env.host.querySelectorAll('.tt-ol-table .ops-copy-code-btn');
  assert.equal(mobileCopyBtns.length, 1, 'only 1 mobile card (valid non-pending code) renders copy button');
  assert.equal(desktopCopyBtns.length, 1, 'only 1 desktop row (valid non-pending code) renders copy button');
  assert.equal(env.host.querySelectorAll('[data-copy-order-code="TIMESBK9999"]').length, 0, 'pending code hides copy button');
  const copyBtn = mobileCopyBtns[0];
  assert.equal(copyBtn.getAttribute('data-copy-order-code'), 'TIMESBK0726');
  assert.equal(copyBtn.getAttribute('aria-label'), 'Sao chép mã nội bộ');
  assert.ok(copyBtn.querySelector('svg'), 'uses inline SVG');
  assert.ok(copyBtn.closest('.ops-code-inline-wrap'), 'wrapped inline with order code');

  // Success path
  copyBtn.click();
  await settle(30);
  assert.deepEqual(copiedValues, ['TIMESBK0726']);
  assert.equal(openedDetails.length, 0, 'copy click MUST NOT open order detail');
  assert.equal(copyBtn.classList.contains('is-copied'), true);
  assert.equal(toasts[toasts.length - 1].msg, 'Đã sao chép');

  // Failure path: must NOT show fake "Đã sao chép"
  shouldFailClipboard = true;
  toasts.length = 0;
  copyBtn.click();
  await settle(30);
  assert.equal(toasts.some((t) => t.msg === 'Đã sao chép'), false, 'MUST NOT fake-toast on failure');
  assert.equal(toasts.length > 0 && toasts[0].type === 'warn', true);

  handle.destroy();
  await env.win.happyDOM.close();
});

test('v6.8.23 [#16-b] OpsOrderDetailView: 1-tap copy button next to TIMESBK header copies exact code & toasts on success', async () => {
  const { renderOpsOrderDetailView } = await import(pathToFileURL(path.join(ROOT, 'src/views/ops/OpsOrderDetailView.js')).href);
  const copiedValues = [];
  const env = makeEnv({
    clipboardImpl: {
      writeText: async (val) => { copiedValues.push(val); }
    }
  });
  const toasts = [];
  const ctx = makeDetailCtx(env.doc, {
    order: sampleOrder({ orderCode: 'TIMESBK0726' }),
    toasts
  });

  const destroy = await renderOpsOrderDetailView(env.host, ctx, { orderCode: 'TIMESBK0726' });
  await settle(80);

  const codeWrap = env.host.querySelector('.ops-od-code-row.ops-code-inline-wrap');
  assert.ok(codeWrap, 'detail header code wrap rendered');
  const copyBtn = codeWrap.querySelector('.ops-copy-code-btn[data-copy-order-code="TIMESBK0726"]');
  assert.ok(copyBtn, 'detail header copy button rendered');

  copyBtn.click();
  await settle(30);
  assert.deepEqual(copiedValues, ['TIMESBK0726']);
  assert.equal(toasts[toasts.length - 1].msg, 'Đã sao chép');

  if (typeof destroy === 'function') destroy();
  await env.win.happyDOM.close();
});

test('v6.8.23 [Static] CSS styles & Zero-Emoji compliance across owned files', () => {
  const css = fs.readFileSync(path.join(ROOT, 'assets/ops-workspace.css'), 'utf8');
  assert.match(css, /\.ops-copy-code-btn/);
  assert.match(css, /\.ops-code-inline-wrap/);
  assert.match(css, /\.ops-od-created-meta/);
  assert.match(css, /\.tt-drp-clear/);
  assert.match(css, /\.tt-ol-drp-host/);
  assert.match(css, /\.ops-dash-drp-host/);

  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  for (const rel of [
    'src/views/ops/OpsOrderListView.js',
    'src/views/ops/OpsOrderDetailView.js',
    'src/views/ops/OpsDashboardView.js',
    'assets/ops-workspace.css'
  ]) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(emojiRe.test(content), false, `Zero Emoji violated in ${rel}`);
  }
});
