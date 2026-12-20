'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, resolveWork, repoFileUrl } = require('./_portable.cjs');
let Window;
try {
  ({ Window } = require(resolveWork('tools', 'node_modules', 'happy-dom')));
} catch (_) {
  ({ Window } = require('happy-dom'));
}

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

test('v6.8.8 [TC01] #6 DateRangePicker 14/01->24/01 -> Xóa ngày -> 22/01->05/02 (14 đêm) + Cancel restores old range + no stale checkout overwrite', async () => {
  const drpMod = await importEsm('src', 'utils', 'DateRangePicker.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const state = { fromDate: '2027-01-14', toDate: '2027-01-24', nights: 10 };
  const drp = drpMod.mountDateRangePicker(host, {
    doc,
    fromDate: state.fromDate,
    toDate: state.toDate,
    onChange: (r) => {
      state.fromDate = r.fromDate;
      state.toDate = r.toDate;
      state.nights = r.nights;
    }
  });

  // Simulate legacy caller listening to fromInput.change and attempting re-entrant setRange with stale toDate
  let staleTo = '2027-01-24';
  drp.fromInput.addEventListener('change', () => {
    drp.setRange(drp.fromInput.value, staleTo, { silent: true });
  });

  // 1. Open -> Xóa ngày -> Tap only 1 date -> Cancel => MUST restore 14/01 -> 24/01
  host.querySelector('.tt-drp-trigger').click();
  host.querySelector('[data-tt-drp-clear="1"]').click();
  host.querySelector('[data-date="2027-01-22"]').click();
  host.querySelector('.tt-drp-cancel').click();
  assert.deepEqual(drp.getRange(), { fromDate: '2027-01-14', toDate: '2027-01-24', nights: 10 });

  // 2. Open -> Xóa ngày -> Tap 22/01 -> Tap 05/02 => MUST commit 22/01 -> 05/02 (14 đêm), NEVER revert to 24/01!
  host.querySelector('.tt-drp-trigger').click();
  host.querySelector('[data-tt-drp-clear="1"]').click();
  host.querySelector('[data-date="2027-01-22"]').click();
  host.querySelector('[data-date="2027-02-05"]').click();

  assert.deepEqual(drp.getRange(), { fromDate: '2027-01-22', toDate: '2027-02-05', nights: 14 });
  assert.equal(state.fromDate, '2027-01-22');
  assert.equal(state.toDate, '2027-02-05');
  assert.equal(state.nights, 14);
  assert.equal(drp.fromInput.value, '2027-01-22');
  assert.equal(drp.toInput.value, '2027-02-05');
  assert.ok(host.querySelector('.tt-drp-label').textContent.includes('22/01 → 05/02 · 14 đêm'));

  // Verify CtvTools & OpsQuickOrderView sync hooks exist
  assert.ok(read('src/views/CtvTools.js').includes('syncProxyDateInputs'));
  assert.ok(read('src/views/ops/OpsQuickOrderView.js').includes('drpInstance.getRange'));

  drp.destroy();
  await win.happyDOM.close();
});

test('v6.8.8 [TC02] #8 OpsPaginationBar (10 default | 50 | 100 | Toàn bộ progressive) integrated across all 6 Ops list views', async () => {
  const pagMod = await importEsm('src', 'utils', 'OpsPaginationBar.js');
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;

  const sample = Array.from({ length: 235 }, (_, i) => ({ id: i + 1, active: i % 2 === 0 }));
  const filtered = sample.filter((x) => x.active); // 118 items
  const pager = pagMod.createOpsPageSizeState({ defaultSize: '10', batchSize: 100 });

  assert.equal(pager.getPageSize(), '10');
  const s10 = pager.slice(filtered);
  assert.equal(s10.shownCount, 10);
  assert.equal(s10.totalCount, 118);
  assert.equal(s10.hasMore, true);

  pager.setPageSize('50');
  const s50 = pager.slice(filtered);
  assert.equal(s50.shownCount, 50);
  assert.equal(new Set(s50.items.map((x) => x.id)).size, 50);

  pager.setPageSize('all');
  const sAll1 = pager.slice(filtered);
  assert.equal(sAll1.shownCount, 100);
  assert.equal(sAll1.remainingCount, 18);
  assert.equal(sAll1.isProgressiveAll, true);

  pager.loadMore(100);
  const sAll2 = pager.slice(filtered);
  assert.equal(sAll2.shownCount, 118);
  assert.equal(sAll2.hasMore, false);

  const bar = pagMod.renderOpsPageSizeBar({
    doc,
    totalCount: 118,
    shownCount: 10,
    unitLabel: 'đơn',
    pageSize: '10'
  });
  assert.ok(bar.textContent.includes('Hiển thị 10 / 118 đơn'));
  assert.equal(bar.querySelectorAll('option').length, 4);

  // Verify all 6 Ops list views import OpsPaginationBar.js
  for (const rel of [
    'src/views/ops/OpsOrderListView.js',
    'src/views/ops/OpsSuppliersView.js',
    'src/views/ops/OpsStaffView.js',
    'src/views/ops/OpsReconcileView.js',
    'src/views/ops/OpsInvoiceView.js',
    'src/views/ops/OpsCommissionView.js'
  ]) {
    assert.ok(read(rel).includes('OpsPaginationBar.js'), `${rel} must integrate OpsPaginationBar.js`);
  }

  await win.happyDOM.close();
});

test('v6.8.8 [TC03] #4 Unified self-hosted Be Vietnam Pro font + tabular-nums across all Ops stylesheets (0 Georgia/CDN)', () => {
  const wsCss = read('assets/ops-workspace.css');
  const lsCss = read('assets/ops-list-suppliers.css');
  const finCss = read('assets/ops-finance.css');

  assert.ok(wsCss.includes("font-family: 'Be Vietnam Pro'"));
  assert.ok(wsCss.includes('be-vietnam-pro-400-vietnamese.woff2'));
  assert.ok(wsCss.includes('be-vietnam-pro-700-vietnamese.woff2'));
  assert.ok(wsCss.includes('font-variant-numeric: tabular-nums'));
  assert.ok(lsCss.includes('Be Vietnam Pro'));
  assert.ok(finCss.includes('Be Vietnam Pro'));
  const stripCssComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(/Georgia|Playfair Display/i.test(stripCssComments(wsCss + lsCss + finCss)), false, 'Ops CSS must never fall back to Georgia/Playfair');
  assert.equal(/fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(wsCss + lsCss + finCss), false, 'Zero external CDN fonts');
});

test('v6.8.8 [TC04] #3 Detailed Order 3-tier orderName + × lock + transparent receivable mismatch modal', () => {
  const detailedSrc = read('src/views/ops/OpsDetailedOrderView.js');
  assert.ok(detailedSrc.includes('orderNameLocked'), 'Must track orderNameLocked after clicking ×');
  assert.ok(detailedSrc.includes('receivable-discrepancy'), 'Must include transparent receivable discrepancy modal');
  assert.ok(detailedSrc.includes('Combo '), 'Must support 3-tier Combo destination naming');
  assert.ok(detailedSrc.includes('ngày') && detailedSrc.includes('đêm'), 'Must support X ngày Y đêm suffix');
});

test('v6.8.8 [TC05] #20 & #25 Order List Desktop 1-row 3-roles, Single-open filter (0 Lọc thêm) & Mobile 3-role cards', async () => {
  const listMod = await importEsm('src', 'views', 'ops', 'OpsOrderListView.js');
  const listSrc = read('src/views/ops/OpsOrderListView.js');

  const listCodeNoComments = listSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  assert.equal(listCodeNoComments.includes('Lọc thêm'), false, 'Must completely remove "Lọc thêm" secondary toggle');
  assert.equal(listCodeNoComments.includes('NVPT:'), false, 'Mobile cards must remove NVPT prefix');

  const sampleOrders = [
    {
      orderCode: 'TIMESBK0127',
      orderName: 'Combo Đà Nẵng 3 ngày 2 đêm',
      orderType: 'BOOKING',
      status: 'draft_unsent',
      commissionStatus: 'pending',
      guestRepName: 'Minh Anh',
      ctvName: 'An Travel',
      salesName: 'Kiều Giang',
      salesEmail: 'giang@timestravel.vn',
      branch: 'VP Đà Nẵng',
      checkIn: '2027-01-05',
      checkOut: '2027-01-07',
      primarySupplierCodeRef: 'HCN123456',
      totalReceivable: 8000000,
      actualReceived: 1000000,
      remainingReceivable: 7000000,
      totalPayable: 6200000,
      actualPaid: 2000000,
      orderProfit: 1800000,
      openCommentCount: 1,
      editRequestState: 'open'
    }
  ];

  // Sales view: title "Đơn của tôi", NO Đã chi column, NO Duyệt/K.duyệt buttons
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const doc = win.document;
  const hostSales = doc.createElement('div');
  doc.body.appendChild(hostSales);
  listMod.renderOpsOrderListView(hostSales, {
    doc,
    actor: { email: 'giang@timestravel.vn', name: 'Kiều Giang', isSales: true, canSeeActualPaid: false },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleOrders, totalCount: 1 })
    },
    navigate: () => {},
    onOpenOrderDetail: () => {},
    onOpenDetailedOrder: () => {}
  });
  await new Promise((r) => setTimeout(r, 30));
  const salesText = hostSales.textContent || '';
  assert.ok(salesText.includes('Đơn của tôi'), 'Sales must see "Đơn của tôi"');
  assert.equal(salesText.includes('Đã chi'), false, 'Sales must NEVER see Đã chi');
  assert.equal(salesText.includes('K.duyệt'), false, 'Sales must NEVER see K.duyệt button');
  assert.equal(salesText.includes('Lọc thêm'), false);

  // Accountant view: sees "Danh sách đơn", Đã chi, Duyệt / K.duyệt
  const hostAcc = doc.createElement('div');
  doc.body.appendChild(hostAcc);
  listMod.renderOpsOrderListView(hostAcc, {
    doc,
    actor: { email: 'dieuhanh.timestravel@gmail.com', name: 'Lan Anh', isAccountant: true, canSeeActualPaid: true },
    client: {
      listOrders: async () => ({ ok: true, orders: sampleOrders, totalCount: 1 })
    },
    navigate: () => {},
    onOpenOrderDetail: () => {},
    onOpenDetailedOrder: () => {}
  });
  await new Promise((r) => setTimeout(r, 30));
  const accText = hostAcc.textContent || '';
  assert.ok(accText.includes('Danh sách đơn'));
  assert.ok(accText.includes('Đã chi'));
  assert.ok(accText.includes('Duyệt') && accText.includes('K.duyệt'));

  await win.happyDOM.close();
});

test('v6.8.8 [TC06] #27 Order Detail compact per-service cards, single-service edit, #HUY in ⋯ menu & #3 receivable diff modal', () => {
  const detailSrc = read('src/views/ops/OpsOrderDetailView.js');
  assert.ok(detailSrc.includes('Sửa thông tin đơn'), 'Must display "Sửa thông tin đơn" button in header');
  assert.ok(detailSrc.includes('editingItemId'), 'Must track single editingItemId for isolated per-service edit');
  assert.ok(detailSrc.includes('Yêu cầu hủy (#HUY)'), 'Must include Yêu cầu hủy (#HUY) action inside per-service ⋯ menu');
  assert.ok(detailSrc.includes('data-ops-receivable-diff-modal'), 'Must include transparent receivable discrepancy modal');
  assert.ok(detailSrc.includes('Nhận phòng đầu tiên') && detailSrc.includes('Trả phòng cuối cùng'));
});

test('v6.8.8 [TC07] Hygiene: Zero-Emoji Ops, Zero-CDN, Zero-KB CTV Isolation (OpsPaginationBar) & 4-file v6.8.8 version parity', () => {
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  for (const rel of [
    'src/utils/DateRangePicker.js',
    'src/utils/OpsPaginationBar.js',
    'src/views/ops/OpsOrderListView.js',
    'src/views/ops/OpsOrderDetailView.js',
    'src/views/ops/OpsDetailedOrderView.js',
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsSuppliersView.js',
    'src/views/ops/OpsStaffView.js',
    'src/views/ops/OpsReconcileView.js',
    'src/views/ops/OpsInvoiceView.js',
    'src/views/ops/OpsCommissionView.js',
    'assets/ops-workspace.css',
    'assets/ops-list-suppliers.css',
    'assets/ops-finance.css'
  ]) {
    const txt = read(rel);
    assert.equal(strictEmojiRe.test(txt), false, `Zero-Emoji violation in ${rel}`);
    assert.equal(cdnRe.test(txt), false, `Zero-CDN violation in ${rel}`);
  }
  const staticOpsRe = /^\s*import\s+[^;]*from\s+['"][^'"]*(?:OpsPaginationBar\.js|OpsSupplierPicker\.js|OpsDetailedOrderView\.js|OpsVietQr\.js|views\/ops\/|OpsClient\.js)['"]/m;
  for (const entry of ['assets/prompt4.js', 'assets/pilot5.js', 'assets/pwa.js']) {
    assert.doesNotMatch(read(entry), staticOpsRe);
  }
  const ver = JSON.parse(read('version.json')).version;
  assert.match(ver, /^6\.8\.\d+$/);
  assert.ok(read('assets/pwa.js').includes(`const APP_VERSION='${ver}'`));
  assert.ok(read('src/utils/lazyVendor.js').includes(`VENDOR_VER = '${ver}'`));
  assert.ok(read('sw.js').includes(`VENDOR_CACHE='timestravel-ctv-vendor-v${ver}'`));
});
