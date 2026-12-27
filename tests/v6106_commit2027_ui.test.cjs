'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;

function withDom(width, fn) {
  return async () => {
    const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width, height: 844 });
    const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent', 'sessionStorage', 'localStorage'];
    const prev = {};
    for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    globalThis.window = win;
    globalThis.document = win.document;
    for (const k of keys) {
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

function makeM05BoardFixture(overrides = {}) {
  return {
    ok: true,
    syncStatus: 'synced',
    syncedAt: '2026-12-26T03:43:00Z',
    targetYear: 2027,
    canViewPerformanceAndMilestones: true,
    canMapProduct: true,
    unitTotals: {
      nights: { unit: 'Đêm', unitDisplay: 'Đêm', commitTotal: 9200, sheetSoldTotal: 242, webSoldTotal: 120 },
      revenue: { unit: 'VND', unitDisplay: 'trđ', commitMillion: 11220, sheetSoldMillion: 369.9, webSoldMillion: 0 },
      voucher: { unit: 'Voucher', unitDisplay: 'VC', commitTotal: 1001, sheetSoldTotal: 300, webSoldTotal: 0 }
    },
    rows: [
      {
        productCode: 'PRC',
        supplierCode: '',
        sourceHotelName: 'Prince Đà Nẵng',
        region: 'Đà Nẵng',
        category: 'commit',
        categoryLabel: 'Commit',
        unit: 'Đêm',
        unitDisplay: 'Đêm',
        commitAmount: 1000,
        commitDisplay: 1000,
        soldAmount: 43,
        sheetSold: 43,
        webSold: null,
        remainingAmount: 957,
        remainingDisplay: 957,
        percentAchieved: 4.3,
        quarterly: { Q1: 43, Q2: null, Q3: null, Q4: null },
        monthlySheet: { T1: 41, T2: 2 },
        monthlyWeb: {},
        contractStatus: 'Chờ ghép mã',
        isMapped: false,
        needsSupplierCodeMapping: true,
        mappingWarning: 'Chờ ghép mã NCC',
        webOrders: []
      },
      {
        productCode: 'MNN',
        supplierCode: '',
        sourceHotelName: 'Marriott Non Nước Beach Villas',
        region: 'Đà Nẵng',
        category: 'commit',
        categoryLabel: 'Commit',
        unit: 'VND',
        unitDisplay: 'trđ',
        commitAmount: 6720000000,
        commitDisplay: 6720,
        soldAmount: 334800000,
        sheetSold: 334.8,
        webSold: null,
        remainingAmount: 6385200000,
        remainingDisplay: 6385.2,
        percentAchieved: 5,
        quarterly: { Q1: 306.8, Q2: null, Q3: 28, Q4: null },
        // Raw VND from Sheet (must be divided by 1,000,000 ONCE for trđ display; raw VND kept in Detail & Excel!)
        monthlySheet: { T1: 84028875, T2: 222730000, T7: 28000000 },
        monthlyWeb: {},
        contractStatus: 'Chờ ghép mã',
        isMapped: false,
        needsSupplierCodeMapping: true,
        mappingWarning: 'Chờ ghép mã NCC',
        webOrders: []
      },
      {
        productCode: 'KOI',
        supplierCode: 'KS0088',
        shortSupplierCode: 'KS088',
        supplierName: 'KOI Resort & Residence Đà Nẵng',
        sourceHotelName: 'KOI Resort & Residence Đà Nẵng',
        region: 'Đà Nẵng',
        category: 'commit',
        categoryLabel: 'Commit',
        unit: 'VND',
        unitDisplay: 'trđ',
        commitAmount: 4500000000,
        commitDisplay: 4500,
        soldAmount: 35140000,
        sheetSold: 35.1,
        webSold: 40,
        variance: 4.9,
        remainingAmount: 4464900000,
        remainingDisplay: 4464.9,
        percentAchieved: 0.8,
        quarterly: { Q1: 35.1, Q2: null, Q3: null, Q4: null },
        monthlySheet: { T1: 2270000, T2: 32870000 },
        monthlyWeb: { T1: 15, T2: 25 },
        contractStatus: 'Đã chốt',
        isMapped: true,
        needsSupplierCodeMapping: false,
        mappingWarning: '',
        webOrders: [
          {
            orderCode: 'TIMESBK770127',
            guestRepName: 'Nguyễn Minh Quân',
            checkIn: '2027-01-12',
            checkOut: '2027-01-15',
            rooms: 2,
            nights2027: 6,
            revenueVnd2027: 15000000,
            revenueMillion2027: 15,
            supplierCodeRef: 'KOI-CONF-1'
          },
          {
            orderCode: 'TIMESBK770227',
            guestRepName: 'Trần Lan Chi',
            checkIn: '2027-02-04',
            checkOut: '2027-02-07',
            rooms: 3,
            nights2027: 9,
            revenueVnd2027: 25000000,
            revenueMillion2027: 25,
            supplierCodeRef: 'KOI-CONF-2'
          }
        ]
      },
      {
        productCode: 'EMP',
        supplierCode: 'KS0091',
        shortSupplierCode: 'KS091',
        supplierName: 'The Empyrean Nha Trang',
        sourceHotelName: 'The Empyrean Nha Trang',
        region: 'Nha Trang',
        category: 'commit',
        categoryLabel: 'Commit',
        unit: 'Đêm',
        unitDisplay: 'Đêm',
        commitAmount: 3000,
        commitDisplay: 3000,
        soldAmount: 89,
        sheetSold: 89,
        webSold: 91,
        variance: 2,
        remainingAmount: 2911,
        remainingDisplay: 2911,
        percentAchieved: 3,
        quarterly: { Q1: 79, Q2: 10, Q3: null, Q4: null },
        monthlySheet: { T1: 38, T2: 33, T3: 8, T5: 10 },
        monthlyWeb: { T1: 40, T2: 33, T3: 8, T5: 10 },
        contractStatus: 'Đã chốt',
        isMapped: true,
        needsSupplierCodeMapping: false,
        mappingWarning: '',
        webOrders: [
          {
            orderCode: 'TIMESBK880127',
            guestRepName: 'Lê Hoàng Anh',
            checkIn: '2027-01-20',
            checkOut: '2027-01-22',
            rooms: 2,
            nights2027: 4,
            supplierCodeRef: 'EMP-99'
          }
        ]
      },
      {
        productCode: 'ICH',
        supplierCode: 'KS0378',
        shortSupplierCode: 'KS378',
        supplierName: 'InterContinental Halong',
        sourceHotelName: 'InterContinental Halong',
        region: 'Quảng Ninh',
        category: 'top_acc',
        categoryLabel: 'Top ACC',
        unit: 'Đêm',
        unitDisplay: 'Đêm',
        commitAmount: null,
        commitDisplay: null,
        soldAmount: 6,
        sheetSold: 6,
        webSold: 6,
        variance: 0,
        remainingAmount: null,
        remainingDisplay: null,
        percentAchieved: null,
        quarterly: { Q1: 6, Q2: null, Q3: null, Q4: null },
        monthlySheet: { T1: 6 },
        monthlyWeb: { T1: 6 },
        contractStatus: 'Đang theo dõi',
        isMapped: true,
        needsSupplierCodeMapping: false,
        mappingWarning: '',
        webOrders: []
      },
      {
        productCode: 'ANY',
        supplierCode: 'KS0373',
        shortSupplierCode: 'KS373',
        supplierName: 'Voucher Anya Premier Quy Nhơn',
        sourceHotelName: 'Voucher Anya Premier Quy Nhơn',
        region: 'Bình Định',
        category: 'voucher',
        categoryLabel: 'Voucher',
        unit: 'Voucher',
        unitDisplay: 'VC',
        commitAmount: 1001,
        commitDisplay: 1001,
        soldAmount: 300,
        sheetSold: 300,
        webSold: 300,
        variance: 0,
        remainingAmount: 701,
        remainingDisplay: 701,
        percentAchieved: 30,
        quarterly: { Q1: null, Q2: null, Q3: null, Q4: null },
        monthlySheet: {},
        monthlyWeb: {},
        contractStatus: 'Đã mua',
        isMapped: true,
        needsSupplierCodeMapping: false,
        mappingWarning: '',
        webOrders: []
      }
    ],
    milestones: [
      // Prince Đà Nẵng — Nights schema + 1 contract rule row that MUST be extracted to modal!
      { hotelName: 'Prince Đà Nẵng', period: 'Tháng 01', baseTargetMillion: 83, carryShortfallMillion: 67, effectiveTargetMillion: 41, soldMillion: 42, projectedGapMillion: 26 },
      { hotelName: 'Prince Đà Nẵng', period: 'Tháng 02', baseTargetMillion: 83, carryShortfallMillion: 67, effectiveTargetMillion: 2, soldMillion: 81, projectedGapMillion: 65 },
      { hotelName: 'Prince Đà Nẵng', period: '28/02 · T1+T2', baseTargetMillion: 166, carryShortfallMillion: 132, effectiveTargetMillion: 43, soldMillion: 123, projectedGapMillion: 89 },
      { hotelName: 'Prince Đà Nẵng', period: 'Cả năm', baseTargetMillion: 1000, carryShortfallMillion: 1000, effectiveTargetMillion: 43, soldMillion: 957, projectedGapMillion: 957 },
      { hotelName: 'Prince Đà Nẵng', period: 'Quy tắc hợp đồng: Cam kết tối thiểu 80% sản lượng theo mốc 28/02, không tính giai đoạn Lễ Tết', baseTargetMillion: null, carryShortfallMillion: null, effectiveTargetMillion: null, soldMillion: null, projectedGapMillion: null },

      // Marriott Non Nước — Revenue schema (trđ) + 1 warning row that MUST be extracted to modal!
      { hotelName: 'Marriott Non Nước Beach Villas', period: 'Quý I', baseTargetMillion: 1680, carryShortfallMillion: 0, effectiveTargetMillion: 1680, soldMillion: 306.8, projectedGapMillion: 1373.2, hotelReconciledVnd: 300000000, postReconcileGapMillion: 1380 },
      { hotelName: 'Marriott Non Nước Beach Villas', period: 'Quý II', baseTargetMillion: 1895, carryShortfallMillion: null, effectiveTargetMillion: null, soldMillion: null, projectedGapMillion: null, hotelReconciledVnd: null, postReconcileGapMillion: null },
      { hotelName: 'Marriott Non Nước Beach Villas', period: 'Quý III', baseTargetMillion: 1250, carryShortfallMillion: null, effectiveTargetMillion: null, soldMillion: 28, projectedGapMillion: null, hotelReconciledVnd: null, postReconcileGapMillion: null },
      { hotelName: 'Marriott Non Nước Beach Villas', period: 'Quý IV', baseTargetMillion: 1895, carryShortfallMillion: null, effectiveTargetMillion: null, soldMillion: null, projectedGapMillion: null, hotelReconciledVnd: null, postReconcileGapMillion: null },
      { hotelName: 'Marriott Non Nước Beach Villas', period: 'Cảnh báo: Số thiếu Quý trước tự động dồn sang Mục tiêu hiệu lực Quý kế tiếp', baseTargetMillion: null, carryShortfallMillion: null, effectiveTargetMillion: null, soldMillion: null, projectedGapMillion: null }
    ],
    ...overrides
  };
}

const SUPPLIERS_CATALOG = [
  { supplierCode: 'KS0120', shortSupplierCode: 'KS120', name: 'Prince Đà Nẵng Hotel', region: 'Đà Nẵng', serviceType: 'hotel' },
  { supplierCode: 'KS0121', shortSupplierCode: 'KS121', name: 'Marriott Non Nước Resort', region: 'Đà Nẵng', serviceType: 'hotel' },
  { supplierCode: 'KS0088', shortSupplierCode: 'KS088', name: 'KOI Resort & Residence Đà Nẵng', region: 'Đà Nẵng', serviceType: 'hotel' }
];

/* ==================== TC01: Pure Unit Helpers (trđ single conversion, 3-unit KPIs, Milestone schema) ==================== */

test('v6.10.6 [TC01] Pure helpers: raw VND -> trđ once (84.028.875 -> 84.03, 222.730.000 -> 222.73), raw VND preserved, 0 cross-unit KPI sum, rule extraction', async () => {
  const mod = await importEsm('src', 'views', 'ops', 'OpsCommit2027View.js');

  // Single-pass conversion: raw VND -> trđ
  assert.equal(Math.round(mod.convertCommit2027RevenueToMillionOnce(84028875, 'trđ') * 100) / 100, 84.03);
  assert.equal(mod.convertCommit2027RevenueToMillionOnce(222730000, 'trđ'), 222.73);
  assert.equal(mod.convertCommit2027RevenueToMillionOnce(2270000, 'trđ'), 2.27);
  assert.equal(mod.convertCommit2027RevenueToMillionOnce(32870000, 'trđ'), 32.87);
  assert.equal(mod.convertCommit2027RevenueToMillionOnce(28000000, 'trđ'), 28);
  // Already in trđ MUST NOT be divided a second time!
  assert.equal(mod.convertCommit2027RevenueToMillionOnce(334.8, 'trđ'), 334.8);
  assert.equal(mod.convertCommit2027RevenueToMillionOnce(6720, 'trđ'), 6720);
  // Đêm & VC MUST NEVER be divided
  assert.equal(mod.convertCommit2027RevenueToMillionOnce(1000, 'Đêm'), 1000);
  assert.equal(mod.convertCommit2027RevenueToMillionOnce(300, 'VC'), 300);
  // Null/missing stays null (never 0)
  assert.equal(mod.convertCommit2027RevenueToMillionOnce(null, 'trđ'), null);
  assert.equal(mod.convertCommit2027RevenueToMillionOnce('', 'Đêm'), null);

  // normalizeRowMonthlySeries preserves raw VND & does not sum rounded display values
  const rawSeries = mod.normalizeRowMonthlySeries({
    productCode: 'MNN',
    unit: 'VND',
    unitDisplay: 'trđ',
    sheetSold: null,
    soldAmount: null,
    monthlySheet: { T1: 84028875, T2: 222730000, T7: 28000000 },
    isMapped: false
  });
  assert.equal(rawSeries.sheetRawByMonth.T1, 84028875);
  assert.equal(rawSeries.sheetRawByMonth.T2, 222730000);
  assert.equal(rawSeries.sheetTotalRaw, 334758875, 'Must sum raw VND integers before dividing');
  assert.equal(Math.round(rawSeries.sheetTotalDisplay * 100) / 100, 334.76, '334758875 / 1e6 = 334.758875 -> 334.76 (NOT rounded sum 84.03 + 222.73 + 28 = 334.76)');

  // 3-unit KPIs computed from rows without cross-unit summing & excluding Top ACC
  const kpis = mod.computeCommit2027UnitKpis({ unitTotals: null }, makeM05BoardFixture().rows);
  assert.equal(kpis.nights.commit, 4000, 'Only Prince (1000) + Empyrean (3000) nights; Top ACC excluded');
  assert.equal(kpis.nights.sold, 138, '43 + 89 + 6 nights');
  assert.equal(kpis.revenue.commit, 11220, '6720 + 4500 trđ only');
  assert.equal(kpis.revenue.sold, 369.9, '334.8 + 35.1 trđ only');
  assert.equal(kpis.voucher.commit, 1001, '1001 VC only');
  assert.equal(kpis.voucher.sold, 300, '300 VC only');

  // Milestone classifier separates Nights vs Revenue and extracts contract rules out of numericRows
  const board = makeM05BoardFixture();
  const classified = mod.classifyCommit2027MilestonesBySupplier(board.milestones, board.rows);
  assert.equal(classified.groups.length, 2);

  const princeMs = classified.groups.find((g) => g.productCode === 'PRC');
  assert.equal(princeMs.schema, 'nights');
  assert.equal(princeMs.numericRows.length, 4, 'Contract rule row MUST be stripped from numericRows');
  assert.equal(princeMs.numericRows[0].target, 83);
  assert.equal(princeMs.numericRows[0].minTarget, 67);
  assert.equal(princeMs.numericRows[0].sold, 41);
  assert.equal(princeMs.numericRows[0].remainingPlan, 42);
  assert.equal(princeMs.numericRows[0].remainingMin, 26);
  assert.equal(princeMs.numericRows[2].isHighlight, true, '28/02 · T1+T2 checkpoint must be highlighted');
  assert.equal(princeMs.rules.length, 1);
  assert.ok(princeMs.rules[0].includes('80%'));

  const marriottMs = classified.groups.find((g) => g.productCode === 'MNN');
  assert.equal(marriottMs.schema, 'revenue');
  assert.equal(marriottMs.numericRows.length, 4, 'Warning row MUST be stripped from numericRows');
  assert.equal(marriottMs.numericRows[0].hotelReconciledDisplay, 300, '300,000,000 raw VND -> 300 trđ once');
  assert.equal(marriottMs.numericRows[0].hotelReconciledRawVnd, 300000000, 'Raw VND preserved');
  assert.equal(marriottMs.rules.length, 1);
  assert.ok(marriottMs.rules[0].includes('dồn'));
});

/* ==================== TC02: Desktop Summary (M05-01): 3 KPI groups, 0 unit filter, 1-row filter, 0 inline select ==================== */

test('v6.10.6 [TC02] Desktop Summary (M05-01): 3 KPI groups, ZERO unit filter, 1-row filter, default 50 rows, 0 inline mapping selects', withDom(1440, async (win, doc) => {
  const { renderOpsCommit2027View } = await importEsm('src', 'views', 'ops', 'OpsCommit2027View.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const state = {};
  const board = makeM05BoardFixture();

  const render = () => renderOpsCommit2027View(host, {
    doc,
    board,
    loadedOnce: true,
    suppliers: SUPPLIERS_CATALOG,
    actor: { isSuperAdmin: true, staffRole: 'super_admin' },
    state,
    onBackToDirectory() {},
    onRefresh() {},
    onMapProduct: async () => {},
    onStateChange: render,
    onToast() {}
  });
  render();

  // 3 KPI groups separated by unit
  assert.equal(host.querySelectorAll('[data-commit2027-kpi-group]').length, 3);
  assert.ok(host.querySelector('[data-commit2027-kpi="commit_nights"]').textContent.includes('9.200'));
  assert.ok(host.querySelector('[data-commit2027-kpi="sold_nights"]').textContent.includes('242'));
  assert.ok(host.querySelector('[data-commit2027-kpi="commit_revenue"]').textContent.includes('11.220'));
  assert.ok(host.querySelector('[data-commit2027-kpi="sold_revenue"]').textContent.includes('369,9'));
  assert.ok(host.querySelector('[data-commit2027-kpi="commit_voucher"]').textContent.includes('1.001'));
  assert.ok(host.querySelector('[data-commit2027-kpi="sold_voucher"]').textContent.includes('300'));

  // ZERO unit filter controls anywhere!
  assert.equal(host.querySelector('[data-commit2027-unit-filter]'), null);
  assert.equal(host.textContent.includes('Tất cả Đ.vị'), false, 'Old unit filter label must be completely removed');

  // Desktop 1-row filter controls: Search + Group + Region + Status + Export Excel, Year select in header
  const fDesk = host.querySelector('[data-commit2027-filters="desktop"]');
  assert.ok(fDesk.querySelector('[data-commit2027-filter="search"]'));
  assert.ok(host.querySelector('[data-commit2027-filter="year"]'));
  assert.ok(fDesk.querySelector('[data-commit2027-filter="group"]'));
  assert.ok(fDesk.querySelector('[data-commit2027-filter="region"]'));
  assert.ok(fDesk.querySelector('[data-commit2027-filter="status"]'));
  assert.ok(fDesk.querySelector('[data-commit2027-action="export-excel"]'));

  // Default page size on Desktop = 50
  assert.equal(state.commitPageSize, '50');
  assert.equal(host.querySelector('[data-commit2027-page-size="desktop"]').value, '50');

  // Desktop V3 dual-source table with ZERO inline <select> or "Ghép mã" buttons inside rows
  const tbl = host.querySelector('[data-commit2027-desktop-table="true"]');
  const headers = Array.from(tbl.querySelectorAll('thead th')).map((t) => t.textContent.trim());
  assert.deepEqual(headers, [
    'Khách sạn / NCC', 'Đơn vị', 'Commit / Mua', 'Đã bán', 'Còn lại', 'Chênh lệch', '',
    'Web', 'Sheet', 'Web', 'Sheet'
  ]);
  assert.equal(tbl.querySelectorAll('tbody select').length, 0, 'MUST have 0 <select> dropdowns inside summary rows');
  assert.equal(tbl.querySelectorAll('tbody [data-commit2027-map-btn]').length, 0, 'MUST have 0 inline Ghép mã buttons');

  // Unmapped Prince shows clean "Chờ ghép mã" label; Top ACC shows "—"; Voucher shows "VC"
  const prcRow = tbl.querySelector('[data-commit2027-row="PRC"]');
  assert.equal(prcRow.querySelector('[data-commit2027-mapping-warning="true"]').textContent.trim(), 'Chờ ghép mã');
  const topAccRow = tbl.querySelector('[data-commit2027-row="ICH"]');
  assert.ok(topAccRow.textContent.includes('—'));
  const vcRow = tbl.querySelector('[data-commit2027-row="ANY"]');
  assert.equal(vcRow.querySelector('[data-commit2027-unit]').textContent.trim(), 'VC');
}));

/* ==================== TC03: Mobile Summary (M05-05): Popover Filter, Default 10 rows, >= 5 compact cards ==================== */

test('v6.10.6 [TC03] Mobile Summary (M05-05): 3-col KPI strip, Bộ lọc popover (Áp dụng/Xóa lọc), default 10 rows, >= 5 compact cards', withDom(375, async (win, doc) => {
  const { renderOpsCommit2027View } = await importEsm('src', 'views', 'ops', 'OpsCommit2027View.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const state = {};
  const base = makeM05BoardFixture();
  // Create 14 rows to verify default 10-row mobile pagination & switching to 50/all
  const extraRows = [];
  for (let i = 1; i <= 8; i += 1) {
    extraRows.push({
      productCode: `EX${i}`,
      supplierCode: `KS050${i}`,
      shortSupplierCode: `KS50${i}`,
      supplierName: `Resort Mẫu ${i}`,
      region: 'Phú Quốc',
      category: 'commit',
      categoryLabel: 'Commit',
      unit: 'Đêm',
      unitDisplay: 'Đêm',
      commitDisplay: 500,
      sheetSold: 20,
      remainingDisplay: 480,
      percentAchieved: 4,
      quarterly: { Q1: 20 },
      isMapped: true,
      needsSupplierCodeMapping: false
    });
  }
  const board = { ...base, rows: [...base.rows, ...extraRows] };

  const render = () => renderOpsCommit2027View(host, {
    doc,
    board,
    loadedOnce: true,
    suppliers: SUPPLIERS_CATALOG,
    actor: { isSuperAdmin: true, staffRole: 'super_admin' },
    state,
    onRefresh() {},
    onStateChange: render,
    onToast() {}
  });
  render();

  // Default mobile page size = 10; 10 compact cards rendered (>= 5 for iPhone)
  assert.equal(state.commitPageSize, '10');
  assert.equal(host.querySelectorAll('[data-commit2027-mobile-card]').length, 10);
  assert.equal(host.querySelectorAll('[data-commit2027-kpi-mobile]').length, 3);
  assert.equal(host.querySelector('[data-commit2027-unit-filter]'), null);

  // Open Mobile "Bộ lọc" popover -> select Group = voucher + Region = Bình Định -> Apply -> popover closes & filters to 1 row
  assert.equal(host.querySelector('[data-commit2027-mobile-filter-popover="true"]'), null);
  host.querySelector('[data-commit2027-action="mobile-filter-toggle"]').click();
  const pop = host.querySelector('[data-commit2027-mobile-filter-popover="true"]');
  assert.ok(pop, 'Popover must open on clicking Bộ lọc');
  assert.ok(pop.querySelector('[data-commit2027-filter="mobile-year"]'));
  assert.ok(pop.querySelector('[data-commit2027-filter="mobile-group"]'));
  assert.ok(pop.querySelector('[data-commit2027-filter="mobile-region"]'));
  pop.querySelector('[data-commit2027-filter="mobile-group"]').value = 'voucher';
  pop.querySelector('[data-commit2027-action="mobile-filter-apply"]').click();

  assert.equal(host.querySelector('[data-commit2027-mobile-filter-popover="true"]'), null, 'Popover must close after Áp dụng');
  assert.equal(host.querySelectorAll('[data-commit2027-mobile-card]').length, 1);

  // Reopen popover & click Xóa lọc -> restores 10 paged cards of 14 total
  host.querySelector('[data-commit2027-action="mobile-filter-toggle"]').click();
  host.querySelector('[data-commit2027-action="mobile-filter-reset"]').click();
  assert.equal(state.commitGroupFilter, 'all');
  assert.equal(host.querySelectorAll('[data-commit2027-mobile-card]').length, 10);

  // Switch page size to 50 -> displays all 14 rows
  const mobSizeSel = host.querySelector('[data-commit2027-page-size="mobile"]');
  mobSizeSel.value = '50';
  mobSizeSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  assert.equal(host.querySelectorAll('[data-commit2027-mobile-card]').length, 14);
}));

/* ==================== TC04: Tab Theo tháng (M05-02 Desktop & M05-06 Mobile) ==================== */

test('v6.10.6 [TC04] Tab Theo tháng: raw VND converted once to trđ (84,03 / 222,73 / 28 / 2,27 / 32,87), separate Sheet/Web, Mobile T1-T12 selector', withDom(1440, async (win, doc) => {
  const { renderOpsCommit2027View } = await importEsm('src', 'views', 'ops', 'OpsCommit2027View.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const state = { commitSubTab: 'monthly' };
  const board = makeM05BoardFixture();

  const render = () => renderOpsCommit2027View(host, {
    doc,
    board,
    loadedOnce: true,
    suppliers: SUPPLIERS_CATALOG,
    actor: { isSuperAdmin: true, staffRole: 'super_admin' },
    state,
    onRefresh() {},
    onStateChange: render,
    onToast() {}
  });
  render();

  const mTbl = host.querySelector('[data-commit2027-monthly-table="true"]');
  assert.ok(mTbl);

  // Marriott Non Nước (unmapped): T1 = 84,03, T2 = 222,73, T7 = 28 (NO raw 84.028.875!), subtitle "Sheet · chưa ghép Web"
  const mnnRow = mTbl.querySelector('[data-commit2027-monthly-row="MNN"][data-commit2027-monthly-source="sheet"]');
  assert.ok(mnnRow.textContent.includes('Sheet · chưa ghép Web'));
  assert.equal(mnnRow.querySelector('[data-commit2027-month-cell="MNN:T1"]').textContent.trim(), '84,03');
  assert.equal(mnnRow.querySelector('[data-commit2027-month-cell="MNN:T2"]').textContent.trim(), '222,73');
  assert.equal(mnnRow.querySelector('[data-commit2027-month-cell="MNN:T7"]').textContent.trim(), '28');
  assert.equal(mnnRow.textContent.includes('84.028.875'), false, 'Monthly table must show trđ, never raw VND');
  assert.equal(mTbl.querySelector('[data-commit2027-monthly-row="MNN"][data-commit2027-monthly-source="web"]'), null);

  // KOI Resort (mapped): Sheet row shows 2,27 & 32,87; separate Web subrow shows 15 & 25 (never merged!)
  const koiSheet = mTbl.querySelector('[data-commit2027-monthly-row="KOI"][data-commit2027-monthly-source="sheet"]');
  const koiWeb = mTbl.querySelector('[data-commit2027-monthly-row="KOI"][data-commit2027-monthly-source="web"]');
  assert.equal(koiSheet.querySelector('[data-commit2027-month-cell="KOI:T1"]').textContent.trim(), '2,27');
  assert.equal(koiSheet.querySelector('[data-commit2027-month-cell="KOI:T2"]').textContent.trim(), '32,87');
  assert.ok(koiWeb, 'Mapped NCC must show separate Web comparison row');
  assert.ok(koiWeb.textContent.includes('40'));

  // Mobile single-month selector T1..T12 updates cards cleanly
  const mobWrap = host.querySelector('[data-commit2027-monthly-mobile="true"]');
  assert.ok(mobWrap.textContent.includes('Tháng 01/2027'));
  assert.ok(mobWrap.querySelector('[data-commit2027-monthly-mobile-card="MNN"]').textContent.includes('84,03 trđ'));
  const mSel = mobWrap.querySelector('[data-commit2027-month-select="true"]');
  mSel.value = 'T2';
  mSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  const mobWrap2 = host.querySelector('[data-commit2027-monthly-mobile="true"]');
  assert.ok(mobWrap2.textContent.includes('Tháng 02/2027'));
  assert.ok(mobWrap2.querySelector('[data-commit2027-monthly-mobile-card="MNN"]').textContent.includes('222,73 trđ'));
  assert.ok(mobWrap2.querySelector('[data-commit2027-monthly-mobile-card="PRC"]').textContent.includes('2 Đêm'));
}));

/* ==================== TC05: Tab Mốc chỉ tiêu (M05-03 Prince Nights vs M05-04 Marriott Revenue + Rules Modal) ==================== */

test('v6.10.6 [TC05] Tab Mốc chỉ tiêu: 1 NCC select auto-switches Nights (7 cols) vs Revenue (8 cols trđ) & Rules modal', withDom(1440, async (win, doc) => {
  const { renderOpsCommit2027View } = await importEsm('src', 'views', 'ops', 'OpsCommit2027View.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const state = { commitSubTab: 'milestones' };
  const board = makeM05BoardFixture();

  const render = () => renderOpsCommit2027View(host, {
    doc,
    board,
    loadedOnce: true,
    suppliers: SUPPLIERS_CATALOG,
    actor: { isSuperAdmin: true, staffRole: 'super_admin' },
    state,
    onRefresh() {},
    onStateChange: render,
    onToast() {}
  });
  render();

  // Default selected NCC = Prince Đà Nẵng (nights schema)
  const tbl1 = host.querySelector('[data-commit2027-milestones-table="true"]');
  assert.equal(tbl1.getAttribute('data-commit2027-milestone-schema'), 'nights');
  const h1 = Array.from(tbl1.querySelectorAll('thead th')).map((t) => t.textContent.trim());
  assert.deepEqual(h1, ['Kỳ / Mốc', 'Mục tiêu', 'Tối thiểu', 'Đã bán', 'Còn/KH', 'Còn tối thiểu', 'Đơn vị']);
  const rows1 = Array.from(tbl1.querySelectorAll('tbody tr'));
  assert.equal(rows1.length, 4, 'Contract rule text MUST NOT appear as a numeric table row');
  assert.equal(tbl1.textContent.includes('Quy tắc hợp đồng'), false);

  // Open Contract Rules modal for Prince
  host.querySelector('[data-commit2027-action="open-contract-rules"]').click();
  const rModal = host.querySelector('[data-commit2027-contract-rules-modal="true"]');
  assert.ok(rModal, 'Contract rules modal must open');
  assert.ok(rModal.textContent.includes('80%'));
  rModal.querySelector('[data-commit2027-action="close-contract-rules"]').click();
  assert.equal(host.querySelector('[data-commit2027-contract-rules-modal="true"]'), null);

  // Switch NCC dropdown to Marriott Non Nước -> auto-switches to Revenue schema (8 cols in trđ)!
  const msSel = host.querySelector('[data-commit2027-milestone-supplier="true"]');
  const marriottOpt = Array.from(msSel.options).find((o) => o.textContent.includes('Marriott'));
  assert.ok(marriottOpt);
  msSel.value = marriottOpt.value;
  msSel.dispatchEvent(new win.Event('change', { bubbles: true }));

  const tbl2 = host.querySelector('[data-commit2027-milestones-table="true"]');
  assert.equal(tbl2.getAttribute('data-commit2027-milestone-schema'), 'revenue');
  const h2 = Array.from(tbl2.querySelectorAll('thead th')).map((t) => t.textContent.trim());
  assert.deepEqual(h2, ['Kỳ / Mốc', 'Mục tiêu gốc', 'Dồn thiếu', 'Mục tiêu hiệu lực', 'Đã bán', 'Chênh dự kiến', 'KS đối soát', 'Chênh sau ĐS']);
  assert.equal(tbl2.querySelectorAll('tbody tr').length, 4, 'Warning row MUST NOT appear as a numeric row');
  assert.ok(host.textContent.includes('Đơn vị: triệu đồng (trđ)'));
  assert.ok(tbl2.textContent.includes('306,8'));
  assert.ok(tbl2.textContent.includes('300'), 'hotelReconciledVnd 300M -> 300 trđ');
}));

/* ==================== TC06: NCC Detail Modal (M05-08): 3 tabs, raw VND, 1-1 Ghép mã + RBAC [5.1] ==================== */

test('v6.10.6 [TC06] NCC Detail (M05-08): 3 tabs, Sheet/Web separation, raw VND, 1-1 Ghép mã review/confirm & Sales/RO RBAC', withDom(1440, async (win, doc) => {
  const { renderOpsCommit2027View } = await importEsm('src', 'views', 'ops', 'OpsCommit2027View.js');
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const state = {};
  const board = makeM05BoardFixture();
  const mapCalls = [];

  const render = (actorOverride = null, boardOverride = null) => renderOpsCommit2027View(host, {
    doc,
    board: boardOverride || board,
    loadedOnce: true,
    suppliers: SUPPLIERS_CATALOG,
    actor: actorOverride || { isSuperAdmin: true, staffRole: 'super_admin' },
    state,
    onRefresh() {},
    onMapProduct: async (payload) => { mapCalls.push(payload); },
    onStateChange: () => render(actorOverride, boardOverride),
    onToast() {}
  });
  render();

  // Open Detail for Marriott Non Nước (unmapped, raw VND)
  host.querySelector('[data-commit2027-row="MNN"] [data-commit2027-action="view-detail"]').click();
  let modal = host.querySelector('[data-commit2027-detail-modal="true"]');
  assert.ok(modal);
  const tabLabels = Array.from(modal.querySelectorAll('[data-commit2027-detail-tab]')).map((b) => b.textContent.trim());
  assert.deepEqual(tabLabels, ['Sản lượng', 'Đơn hàng', 'Mốc chỉ tiêu']);
  // Raw VND preserved inside Detail!
  assert.ok(modal.textContent.includes('84.028.875 đ'), 'Raw VND must be shown in Detail monthly breakdown');
  assert.ok(modal.querySelector('[data-commit2027-detail-sources="true"]').textContent.includes('Chưa ghép mã'));

  // 1-1 Ghép mã flow: open picker -> search -> select -> review confirmation box -> Hủy -> re-open -> Xác nhận
  modal.querySelector('[data-commit2027-action="open-map-picker"]').click();
  const mapSearch = host.querySelector('[data-commit2027-map-search="true"]');
  mapSearch.value = 'Marriott';
  mapSearch.dispatchEvent(new win.Event('input', { bubbles: true }));
  const optBtn = host.querySelector('[data-commit2027-map-option="KS0121"]');
  assert.ok(optBtn, 'Search must find KS0121 Marriott Non Nước Resort');
  optBtn.click();

  const cBox = host.querySelector('[data-commit2027-map-confirm-box="true"]');
  assert.ok(cBox, 'Must show 1-1 review & confirmation box before saving');
  assert.ok(cBox.textContent.includes('KS121'));
  // Cancel preserves unchanged state
  cBox.querySelector('[data-commit2027-action="map-cancel"]').click();
  assert.equal(mapCalls.length, 0);

  // Re-open, select & confirm -> calls onMapProduct exactly once
  host.querySelector('[data-commit2027-action="open-map-picker"]').click();
  host.querySelector('[data-commit2027-map-option="KS0121"]').click();
  host.querySelector('[data-commit2027-action="map-confirm"]').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(mapCalls, [{ productCode: 'MNN', supplierCode: 'KS0121' }]);

  // Switch to Detail Milestones tab -> shows Marriott revenue milestones inside modal
  host.querySelector('[data-commit2027-detail-tab="milestones"]').click();
  assert.ok(host.querySelector('[data-commit2027-detail-milestones="true"]').textContent.includes('306,8'));

  // Close & open mapped KOI Resort -> "Xem chi tiết đơn hàng" jumps to Orders tab with raw VND
  host.querySelector('[data-commit2027-action="close-detail"]').click();
  host.querySelector('[data-commit2027-row="KOI"] [data-commit2027-action="view-detail"]').click();
  assert.equal(host.querySelector('[data-commit2027-map-card="true"]'), null, 'Already-mapped NCC must NOT show mapping overwrite card');
  host.querySelector('[data-commit2027-action="detail-go-orders"]').click();
  const ordersBox = host.querySelector('[data-commit2027-detail-orders="true"]');
  assert.ok(ordersBox.textContent.includes('TIMESBK770127'));
  assert.ok(ordersBox.textContent.includes('15.000.000 đ'));

  // RBAC check [5.1]: Sales has NO Milestones tab, NO % đạt, NO Ghép mã card
  const salesState = { commitDetailProductCode: 'PRC', commitDetailTab: 'volume' };
  renderOpsCommit2027View(host, {
    doc,
    board: makeM05BoardFixture({ canViewPerformanceAndMilestones: false, canMapProduct: false }),
    loadedOnce: true,
    suppliers: SUPPLIERS_CATALOG,
    actor: { isSales: true, staffRole: 'sales' },
    state: salesState,
    onRefresh() {},
    onMapProduct: async () => {},
    onStateChange() {},
    onToast() {}
  });
  assert.equal(host.querySelector('[data-commit2027-tab="milestones"]'), null, 'Sales MUST NOT see Mốc chỉ tiêu tab');
  assert.equal(host.querySelector('[data-commit2027-detail-tab="milestones"]'), null, 'Sales MUST NOT see Detail Mốc chỉ tiêu tab');
  assert.equal(host.querySelector('[data-commit2027-map-card="true"]'), null, 'Sales MUST NOT see Ghép mã card');
}));

/* ==================== TC07: CSV Export raw VND preservation + Formula Injection + RBAC ==================== */

test('v6.10.6 [TC07] CSV Export: preserves raw VND in summary/monthly/milestones, blocks Sales milestones & guards formula injection', async () => {
  const { buildCommit2027CsvExport, classifyCommit2027MilestonesBySupplier } = await importEsm('src', 'views', 'ops', 'OpsCommit2027View.js');
  const board = makeM05BoardFixture();

  // Monthly export preserves raw VND 84028875 & 222730000
  const mCsv = buildCommit2027CsvExport(board.rows, 2027, { tab: 'monthly' });
  assert.ok(mCsv.includes('84028875'), 'Monthly CSV must keep raw VND 84028875');
  assert.ok(mCsv.includes('222730000'), 'Monthly CSV must keep raw VND 222730000');

  // Milestones export keeps raw VND 300000000 for Marriott & blocks Sales
  const msGroups = classifyCommit2027MilestonesBySupplier(board.milestones, board.rows).groups;
  const marriottGroup = msGroups.find((g) => g.productCode === 'MNN');
  const msCsv = buildCommit2027CsvExport(board.rows, 2027, {
    tab: 'milestones',
    canViewPerformanceAndMilestones: true,
    milestoneGroup: marriottGroup
  });
  assert.ok(msCsv.includes('300000000'), 'Milestones CSV must preserve raw VND for KS đối soát');
  assert.equal(
    buildCommit2027CsvExport(board.rows, 2027, { tab: 'milestones', canViewPerformanceAndMilestones: false, milestoneGroup: marriottGroup }),
    '\uFEFF',
    'Sales MUST NOT export milestones'
  );

  // Formula injection guard
  const injCsv = buildCommit2027CsvExport([{ productCode: '=CMD()', sourceHotelName: '+SUM(A1)', unit: 'Đêm' }], 2027);
  assert.ok(injCsv.includes("'=CMD()"));
  assert.ok(injCsv.includes("'+SUM(A1)"));
});

/* ==================== TC08: Hygiene (0 Emoji, 0 CDN, 0 Unit Filter remnants) ==================== */

test('v6.10.6 [TC08] Hygiene: 0 Unicode Emoji, 0 External CDN, 0 unit filter attributes in OpsCommit2027View.js', () => {
  const src = readRepo('src/views/ops/OpsCommit2027View.js');
  assert.equal(STRICT_EMOJI_RE.test(src), false, 'OpsCommit2027View.js must contain ZERO Unicode Emoji');
  assert.equal(/https?:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com)/i.test(src), false, 'Zero External CDN');
  assert.equal(src.includes('data-commit2027-unit-filter'), false, 'Unit filter attribute must be completely removed');
  assert.equal(src.includes('Tất cả Đ.vị'), false, 'Unit filter label must be completely removed');
});
