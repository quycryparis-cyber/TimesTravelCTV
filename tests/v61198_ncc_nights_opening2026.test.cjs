'use strict';

/**
 * Times Travel CTV v6.11.98 (w-ncc-schema)
 * Verification Suite for Item #9 (Sản lượng NCC Web=0 P0) and Item #14 (Số dư 2026 NCC engine):
 *  - opsSchema.encodeOrderIndexEntry protects `sc` & `cd` under 335B UTF-8 cap
 *  - opsSchema.resolveOrderPrimarySupplierCode accepts `NCC-000153` & `KS153`
 *  - TIMESBK0227 (2 rooms x 2 nights = 4, 10/01/2027 - 12/01/2027, Empyrean NCC-000153) counts Web = 4
 *    across summary, monthly, `Tất cả đơn`, and Excel CSV export (both legacy stripped index & fresh index!)
 *  - Multi-item order hydration, draft/send_error/cancelled excluded, cancel-pending still counted
 *  - Alias merge (`NCC-000153` / `KS153` / `NCC-153` / `legacyCodes[]`)
 *  - Opening 2026: Prince 47 (T1 42, T2 5), Empyrean 98 + 4 = 102 (Remaining 2898),
 *    fallback without contractFundId, manual override metadata & priority, pre-cutoff anti-double-count,
 *    and ZERO 2027 order/cashflow/commission/KPI created.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl } = require('./_portable.cjs');

const importEsm = (...parts) => import(repoFileUrl(...parts));
const readRepo = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');

const STRICT_EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE0F}\u{200D}]/u;
const EXTERNAL_CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.|cdnjs\.|fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net)/i;

function makeMockFirestore(edgeAuth) {
  const docs = new Map();
  const counters = { batchGetCalls: 0, orderBatchGetCalls: 0, itemBatchGetCalls: 0, commitCalls: 0 };
  const docBase = 'projects/timestravelctv/databases/(default)/documents/';

  function toPayload(pathStr, data) {
    const fields = {};
    for (const [k, v] of Object.entries(data || {})) {
      if (v !== undefined) fields[k] = edgeAuth.toFirestoreValue(v);
    }
    return { name: `${docBase}${pathStr}`, fields, updateTime: '2027-01-02T11:00:00Z' };
  }

  function relPath(fullName) {
    const idx = fullName.indexOf('/documents/');
    return idx >= 0 ? fullName.slice(idx + '/documents/'.length) : fullName;
  }

  const fetcher = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const method = String(init.method || 'GET').toUpperCase();

    if (url.endsWith(':commit')) {
      counters.commitCalls += 1;
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    if (url.endsWith(':batchGet')) {
      counters.batchGetCalls += 1;
      const body = JSON.parse(init.body || '{}');
      const reqDocs = Array.isArray(body.documents) ? body.documents : [];
      if (reqDocs.some((d) => d.includes('/ops_orders/'))) counters.orderBatchGetCalls += 1;
      if (reqDocs.some((d) => d.includes('/ops_order_items/'))) counters.itemBatchGetCalls += 1;
      const out = reqDocs.map((fullName) => {
        const p = relPath(fullName);
        if (docs.has(p)) return { found: toPayload(p, docs.get(p)) };
        return { missing: fullName };
      });
      return new Response(JSON.stringify(out), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    const docPrefix = '/databases/(default)/documents/';
    const dIdx = url.indexOf(docPrefix);
    if (dIdx >= 0 && method === 'GET') {
      const p = decodeURIComponent(url.slice(dIdx + docPrefix.length).split('?')[0]);
      if (!docs.has(p)) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
      return new Response(JSON.stringify(toPayload(p, docs.get(p))), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    return new Response(JSON.stringify({ error: 'UNHANDLED_MOCK_URL', url }), { status: 404 });
  };

  return {
    docs,
    counters,
    setDoc: (p, data) => docs.set(p, structuredClone(data)),
    fetcher
  };
}

const MOCK_ENV = {
  FIREBASE_PROJECT_ID: 'timestravelctv'
};

// ============================================================================
// TC01: opsSchema — encodeOrderIndexEntry protects sc & cd; resolveOrderPrimarySupplierCode accepts NCC-000153 & KS153
// ============================================================================
test('v6.11.98 [TC01] encodeOrderIndexEntry preserves sc (NCC-000153) & cd under <=335B with long VN names; resolveOrderPrimarySupplierCode accepts NCC-000153 & KS153', async () => {
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');

  const encoded = opsSchema.encodeOrderIndexEntry({
    orderCode: 'TIMESBK0227',
    status: 'confirmed',
    guestRepName: 'Nguyễn Thị Minh Phương Trần Hoàng',
    guestPhone: '0905123456',
    salesEmail: 'sales19@timestravel.vn',
    salesName: 'Nguyễn Thị Ngọc Bích',
    branchCode: 'VPĐN',
    primaryServiceName: 'THE EMPYREAN NHA TRANG RESORT & SPA',
    ctvName: 'Nguyễn Hoàng Anh Travel',
    customerType: 'ctv',
    customerSource: 'zalo_oa',
    itemCount: 1,
    bookedDate: '2027-01-02',
    checkIn: '2027-01-10',
    checkOut: '2027-01-12',
    totalRooms: 2,
    totalReceivable: 12000000,
    actualReceived: 6000000,
    totalPayable: 10000000,
    primarySupplierCode: 'NCC-000153',
    primarySupplierCodeRef: 'EMP-270110-88',
    nextPaymentDueDate: '2027-01-05',
    allotmentTag: 'COMMIT_2027'
  });

  const utf8Bytes = Buffer.byteLength(encoded, 'utf8');
  assert.ok(utf8Bytes <= 335, `Expected <= 335B UTF-8, got ${utf8Bytes}B`);

  const decoded = opsSchema.decodeOrderIndexEntry(encoded);
  assert.equal(decoded.primarySupplierCode, 'NCC-000153', 'sc MUST survive 335B trim for long Vietnamese bookings');
  assert.equal(decoded.primarySupplierCodeRef, 'EMP-270110-88', 'cd MUST survive 335B trim for long Vietnamese bookings');
  assert.equal(decoded.customerType, 'CTV', 'ct stays protected');
  assert.equal(decoded.customerSource, 'zalo_oa', 'sr stays protected');
  assert.equal(decoded.nextPaymentDueDate, '2027-01-05', 'pd stays protected');

  // resolveOrderPrimarySupplierCode accepts NCC-000153, NCC_000153, NCC000153, KS153, KS0153
  assert.equal(opsSchema.resolveOrderPrimarySupplierCode({ primarySupplierCode: 'NCC-000153' }, []), 'NCC-000153');
  assert.equal(opsSchema.resolveOrderPrimarySupplierCode({}, [{ supplierCode: 'NCC-000153' }]), 'NCC-000153');
  assert.equal(opsSchema.resolveOrderPrimarySupplierCode({}, [{ supplierCode: 'ncc_000153' }]), 'NCC_000153');
  assert.equal(opsSchema.resolveOrderPrimarySupplierCode({}, [{ supplierCode: 'KS153' }]), 'KS153');
  assert.equal(opsSchema.resolveOrderPrimarySupplierCode({ primarySupplierCode: 'KS0153' }, []), 'KS0153');

  // Rejects non-code text / invalid short digits in items (falls back cleanly to '')
  assert.equal(opsSchema.resolveOrderPrimarySupplierCode({}, [{ supplierCode: 'THE EMPYREAN' }]), '');
  assert.equal(opsSchema.resolveOrderPrimarySupplierCode({}, [{ supplierCode: 'HOTEL-123' }]), '');
  assert.equal(opsSchema.resolveOrderPrimarySupplierCode({}, [{ supplierCode: 'NCC-12' }]), '');
  assert.equal(opsSchema.resolveOrderPrimarySupplierCode({}, [{ supplierCode: 'CHỜ MÃ WEB' }]), '');
});

// ============================================================================
// TC02: TIMESBK0227 (2 rooms x 2 nights = 4, 10/01/2027 - 12/01/2027, Empyrean NCC-000153)
//       Counts Web = 4 in Summary, Monthly, Tất cả đơn, and Excel CSV Export!
// ============================================================================
test('v6.11.98 [TC02] TIMESBK0227 (Empyrean NCC-000153, 2r x 2n = 4, 10-12/01/2027): counts Web=4 across Summary, Monthly, Tất cả đơn & Excel export (both stripped legacy index & fresh index)', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const engine = await importEsm('functions', '_lib', 'commit2027Engine.js');
  const commitView = await importEsm('src', 'views', 'ops', 'OpsCommit2027View.js');

  const suppliersByCode = {
    'NCC-000153': {
      supplierCode: 'NCC-000153',
      shortSupplierCode: 'KS153',
      legacyCodes: ['EMP', 'KS0153'],
      name: 'THE EMPYREAN NHA TRANG',
      region: 'Nha Trang',
      serviceType: 'hotel',
      active: true
    }
  };
  const snapshot = {
    syncedAt: '2027-01-02T10:00:00+07:00',
    summaryRows: [
      {
        productCode: 'EMP',
        hotelName: 'THE EMPYREAN NHA TRANG',
        webSupplierCode: 'NCC-000153',
        sheetSupplierCode: 'NCC-000153',
        category: 'commit',
        unit: 'Đêm',
        commitAmount: 3000,
        soldAmount: 102,
        remainingAmount: 2898
      }
    ],
    monthlyRows: [
      {
        productCode: 'EMP',
        hotelName: 'THE EMPYREAN NHA TRANG',
        unit: 'Đêm',
        monthsByStayDate: { T1: 102 }
      }
    ],
    milestones: []
  };

  // --- Path A: Legacy/trimmed index entry (simulating live TIMESBK0227 where sc & cd were stripped!) ---
  const platLegacy = makeMockFirestore(edgeAuth);
  platLegacy.setDoc('ops_order_index/live_manifest', {
    dataEnv: 'live',
    monthParts: { '2027-01': { activePart: 1, totalParts: 1 } }
  });
  // Stripped index entry: NO sc, NO cd!
  const strippedEntry = JSON.stringify({
    c: 'TIMESBK0227',
    t: 'B',
    st: 'C',
    g: 'Nguyễn Thị M',
    s: 'sales19@timestravel.vn',
    br: 'VPĐN',
    svc: 'THE EMPYREAN NHA TRANG',
    ic: 1,
    ci: '20270110',
    co: '20270112',
    rm: 2,
    tr: 12000000,
    tp: 10000000,
    bd: '20270102',
    u: 1798870800
  });
  platLegacy.setDoc('ops_order_index/live_m_2027-01_p1', {
    entries: { TIMESBK0227: strippedEntry }
  });
  platLegacy.setDoc('ops_orders/TIMESBK0227', {
    orderCode: 'TIMESBK0227',
    status: 'confirmed',
    bookedDate: '2027-01-02',
    createdAt: '2027-01-02T09:30:00+07:00',
    guestRepName: 'Nguyễn Thị Minh Phương',
    itemCount: 1,
    itemIds: ['TIMESBK0227_i1']
  });
  platLegacy.setDoc('ops_order_items/TIMESBK0227_i1', {
    itemId: 'TIMESBK0227_i1',
    orderCode: 'TIMESBK0227',
    serviceType: 'hotel',
    itemStatus: 'confirmed',
    supplierCode: 'NCC-000153',
    supplierName: 'THE EMPYREAN NHA TRANG',
    supplierCodeRef: 'EMP-270110-88',
    checkIn: '2027-01-10',
    checkOut: '2027-01-12',
    totalRooms: 2,
    itemNetTotal: 10000000
  });

  const aggLegacy = await engine.loadCommit2027OrdersFromIndex({
    env: MOCK_ENV,
    saToken: 'mock-tok',
    dataEnv: 'live',
    targetYear: 2027,
    fetcher: platLegacy.fetcher
  });
  assert.equal(aggLegacy.withinSubrequestCap, true);
  assert.equal(platLegacy.counters.orderBatchGetCalls, 1, 'Must batch-hydrate stripped index entry from ops_orders');
  assert.equal(platLegacy.counters.itemBatchGetCalls, 1, 'Must batch-hydrate items from ops_order_items');
  assert.equal(aggLegacy.bySupplierCode.get('NCC-000153')?.nights2027, 4, 'TIMESBK0227 MUST resolve to 4 nights');

  const boardLegacy = engine.buildCommit2027EngineBoard({
    snapshot,
    suppliersByCode,
    webIndexAggregation: aggLegacy,
    actor: { isSuperAdmin: true },
    dataEnv: 'live'
  });

  const empRow = boardLegacy.rows.find((r) => r.canonicalSupplierCode === 'NCC-000153');
  assert.ok(empRow, 'Empyrean row must exist');
  assert.equal(empRow.webSold, 4, 'Summary Web Đã bán MUST equal 4');
  assert.equal(empRow.remainingWeb, 2996, 'Summary Web Còn lại = 3000 - 4 = 2996');
  assert.equal(empRow.monthlyWeb.T1, 4, 'Monthly T1 Web MUST equal 4');
  assert.equal(empRow.quarterlyWeb.Q1, 4, 'Quarterly Q1 Web MUST equal 4');
  assert.equal(empRow.webOrdersCount, 1, 'Tất cả đơn count MUST equal 1');
  assert.equal(empRow.webOrders[0].orderCode, 'TIMESBK0227');
  assert.equal(empRow.webOrders[0].rooms, 2);
  assert.equal(empRow.webOrders[0].nights2027, 4);
  assert.equal(empRow.webOrders[0].checkIn, '2027-01-10');
  assert.equal(empRow.webOrders[0].checkOut, '2027-01-12');
  assert.equal(boardLegacy.unitTotals.nights.webSoldTotal, 4);

  // Verify Excel CSV export (Summary + Monthly) reflects Web = 4!
  const csvSummary = commitView.buildCommit2027CsvExport(boardLegacy.rows, 2027, { tab: 'summary' });
  assert.ok(csvSummary.includes('THE EMPYREAN NHA TRANG'));
  assert.ok(csvSummary.includes(',3000,4,102,2996,2898,'), `Summary CSV must include Web=4 & RemWeb=2996, got:\n${csvSummary}`);

  const csvMonthly = commitView.buildCommit2027CsvExport(boardLegacy.rows, 2027, { tab: 'monthly' });
  assert.ok(csvMonthly.includes(',Web,Đêm,4,4,'), `Monthly CSV must include Web row with total=4 & T1=4, got:\n${csvMonthly}`);

  // --- Path B: Fresh index entry encoded with v6.11.98 opsSchema.encodeOrderIndexEntry (0 extra hydration calls!) ---
  const platFresh = makeMockFirestore(edgeAuth);
  platFresh.setDoc('ops_order_index/live_manifest', {
    dataEnv: 'live',
    monthParts: { '2027-01': { activePart: 1, totalParts: 1 } }
  });
  platFresh.setDoc('ops_order_index/live_m_2027-01_p1', {
    entries: {
      TIMESBK0227: opsSchema.encodeOrderIndexEntry({
        orderCode: 'TIMESBK0227',
        status: 'confirmed',
        guestRepName: 'Nguyễn Thị Minh Phương Trần Hoàng',
        salesEmail: 'sales19@timestravel.vn',
        salesName: 'Nguyễn Thị Ngọc Bích',
        branchCode: 'VPĐN',
        primaryServiceName: 'THE EMPYREAN NHA TRANG',
        itemCount: 1,
        bookedDate: '2027-01-02',
        checkIn: '2027-01-10',
        checkOut: '2027-01-12',
        totalRooms: 2,
        totalReceivable: 12000000,
        totalPayable: 10000000,
        primarySupplierCode: 'NCC-000153',
        primarySupplierCodeRef: 'EMP-270110-88'
      })
    }
  });
  const aggFresh = await engine.loadCommit2027OrdersFromIndex({
    env: MOCK_ENV,
    saToken: 'mock-tok',
    dataEnv: 'live',
    targetYear: 2027,
    fetcher: platFresh.fetcher
  });
  assert.equal(platFresh.counters.orderBatchGetCalls, 0, 'Fresh 1-item index entry with sc+cd needs ZERO extra ops_orders reads');
  assert.equal(aggFresh.bySupplierCode.get('NCC-000153')?.nights2027, 4);
});

// ============================================================================
// TC03: Multi-item order, draft/send_error/cancelled excluded, cancel-pending counted, alias merge
// ============================================================================
test('v6.11.98 [TC03] Multi-item order aggregates ALL eligible items; draft/send_error/cancelled excluded; cancel-pending still counted; aliases KS153/NCC-153/EMP_OLD merge into NCC-000153', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const engine = await importEsm('functions', '_lib', 'commit2027Engine.js');

  const plat = makeMockFirestore(edgeAuth);
  plat.setDoc('ops_order_index/pilot_manifest', {
    dataEnv: 'pilot',
    monthParts: { '2027-01': { activePart: 1, totalParts: 1 } }
  });

  plat.setDoc('ops_order_index/pilot_m_2027-01_p1', {
    entries: {
      // 1. Multi-item order (itemCount=2): item #1 Empyrean (3n), item #2 Prince (4n), item #3 cancelled (5n excluded)
      TIMESBK1027: opsSchema.encodeOrderIndexEntry({
        orderCode: 'TIMESBK1027',
        status: 'confirmed',
        bookedDate: '2027-01-03',
        checkIn: '2027-01-10',
        checkOut: '2027-01-13',
        itemCount: 3,
        totalRooms: 1,
        primarySupplierCode: 'NCC-000153',
        primarySupplierCodeRef: 'EMP-M1'
      }),
      // 2. Saved order not yet emailed (draft_unsent) -> COUNTED immediately per v6.11.99 rule (2r x 5n = 10n in T1)
      TIMESBK1127: opsSchema.encodeOrderIndexEntry({
        orderCode: 'TIMESBK1127',
        status: 'draft_unsent',
        bookedDate: '2027-01-04',
        checkIn: '2027-01-15',
        checkOut: '2027-01-20',
        itemCount: 1,
        totalRooms: 2,
        primarySupplierCode: 'NCC-000153',
        primarySupplierCodeRef: ''
      }),
      // 3. Saved order with email send_error -> COUNTED immediately per v6.11.99 rule (1r x 3n = 3n in T1)
      TIMESBK1227: opsSchema.encodeOrderIndexEntry({
        orderCode: 'TIMESBK1227',
        status: 'send_error',
        bookedDate: '2027-01-04',
        checkIn: '2027-01-15',
        checkOut: '2027-01-18',
        itemCount: 1,
        totalRooms: 1,
        primarySupplierCode: 'NCC-000153',
        primarySupplierCodeRef: 'ERR-01'
      }),
      // 4. Cancelled -> EXCLUDED
      TIMESBK1327: opsSchema.encodeOrderIndexEntry({
        orderCode: 'TIMESBK1327',
        status: 'cancelled',
        bookedDate: '2027-01-04',
        checkIn: '2027-01-15',
        checkOut: '2027-01-20',
        itemCount: 1,
        totalRooms: 3,
        primarySupplierCode: 'NCC-000153',
        primarySupplierCodeRef: 'CNX-01'
      }),
      // 5. Cancel-pending (deleteRequested=true, still confirmed) keyed by short alias KS153 -> STILL COUNTED (2 nights) with cancelPending=true!
      TIMESBK1427: opsSchema.encodeOrderIndexEntry({
        orderCode: 'TIMESBK1427',
        status: 'confirmed',
        deleteRequested: true,
        bookedDate: '2027-01-05',
        checkIn: '2027-01-20',
        checkOut: '2027-01-22',
        itemCount: 1,
        totalRooms: 1,
        primarySupplierCode: 'KS153',
        primarySupplierCodeRef: 'EMP-CP-01'
      }),
      // 6. Legacy code alias EMP_OLD -> merges into NCC-000153 (2 nights)
      TIMESBK1527: opsSchema.encodeOrderIndexEntry({
        orderCode: 'TIMESBK1527',
        status: 'confirmed',
        bookedDate: '2027-01-06',
        checkIn: '2027-02-01',
        checkOut: '2027-02-03',
        itemCount: 1,
        totalRooms: 1,
        primarySupplierCode: 'EMP_OLD',
        primarySupplierCodeRef: 'EMP-LEG-01'
      }),
      // 7. Pending-CODE order (waiting_supplier, empty cd) -> MUST count immediately when includePendingCodeOrders=true!
      TIMESBK1627: opsSchema.encodeOrderIndexEntry({
        orderCode: 'TIMESBK1627',
        status: 'waiting_supplier',
        bookedDate: '2027-01-07',
        checkIn: '2027-03-01',
        checkOut: '2027-03-03',
        itemCount: 1,
        totalRooms: 2,
        primarySupplierCode: 'NCC-000153',
        primarySupplierCodeRef: ''
      })
    }
  });

  plat.setDoc('ops_orders/TIMESBK1027', {
    orderCode: 'TIMESBK1027',
    status: 'confirmed',
    bookedDate: '2027-01-03',
    createdAt: '2027-01-03T10:00:00+07:00',
    itemCount: 3,
    itemIds: ['TIMESBK1027_i1', 'TIMESBK1027_i2', 'TIMESBK1027_i3']
  });
  plat.setDoc('ops_order_items/TIMESBK1027_i1', {
    itemId: 'TIMESBK1027_i1',
    orderCode: 'TIMESBK1027',
    serviceType: 'hotel',
    itemStatus: 'confirmed',
    supplierCode: 'NCC-153', // non-zero-padded alias!
    supplierCodeRef: 'EMP-M1',
    checkIn: '2027-01-10',
    checkOut: '2027-01-13',
    totalRooms: 1 // 3 nights in T1
  });
  plat.setDoc('ops_order_items/TIMESBK1027_i2', {
    itemId: 'TIMESBK1027_i2',
    orderCode: 'TIMESBK1027',
    serviceType: 'hotel',
    itemStatus: 'confirmed',
    supplierCode: 'KS012', // short code alias for Prince NCC-000195!
    supplierCodeRef: 'PRC-M2',
    checkIn: '2027-02-05',
    checkOut: '2027-02-07',
    totalRooms: 2 // 4 nights in T2
  });
  plat.setDoc('ops_order_items/TIMESBK1027_i3', {
    itemId: 'TIMESBK1027_i3',
    orderCode: 'TIMESBK1027',
    serviceType: 'hotel',
    itemStatus: 'cancelled',
    supplierCode: 'NCC-000153',
    supplierCodeRef: 'EMP-M3-CNX',
    checkIn: '2027-03-01',
    checkOut: '2027-03-06',
    totalRooms: 1 // cancelled -> MUST be excluded!
  });

  // Intentionally pass empty aliasToCanonical to loadCommit2027OrdersFromIndex to PROVE buildCommit2027EngineBoard re-keys & merges aliases!
  const agg = await engine.loadCommit2027OrdersFromIndex({
    env: MOCK_ENV,
    saToken: 'mock-tok',
    dataEnv: 'pilot',
    targetYear: 2027,
    includePendingCodeOrders: true,
    fetcher: plat.fetcher
  });

  const suppliersByCode = {
    'NCC-000153': {
      supplierCode: 'NCC-000153',
      shortSupplierCode: 'KS153',
      legacyCodes: ['EMP_OLD'],
      name: 'THE EMPYREAN NHA TRANG',
      region: 'Nha Trang',
      serviceType: 'hotel',
      active: true
    },
    'NCC-000195': {
      supplierCode: 'NCC-000195',
      shortSupplierCode: 'KS012',
      legacyCodes: ['PRC'],
      name: 'Prince Đà Nẵng',
      region: 'Đà Nẵng',
      serviceType: 'hotel',
      active: true
    }
  };

  const board = engine.buildCommit2027EngineBoard({
    snapshot: {
      syncedAt: '2027-01-06T12:00:00+07:00',
      summaryRows: [
        { productCode: 'EMP', hotelName: 'THE EMPYREAN NHA TRANG', webSupplierCode: 'NCC-000153', category: 'commit', unit: 'Đêm', commitAmount: 3000, soldAmount: 0 },
        { productCode: 'PRC', hotelName: 'Prince Đà Nẵng', webSupplierCode: 'NCC-000195', category: 'commit', unit: 'Đêm', commitAmount: 1000, soldAmount: 0 }
      ],
      monthlyRows: [],
      milestones: []
    },
    suppliersByCode,
    webIndexAggregation: agg,
    actor: { isSuperAdmin: true }
  });

  const emp = board.rows.find((r) => r.canonicalSupplierCode === 'NCC-000153');
  const prc = board.rows.find((r) => r.canonicalSupplierCode === 'NCC-000195');

  // Empyrean = 3 (TIMESBK1027_i1) + 10 (TIMESBK1127 saved draft_unsent) + 3 (TIMESBK1227 saved send_error)
  //          + 2 (TIMESBK1427 cancelPending via KS153) + 2 (TIMESBK1527 via EMP_OLD) + 4 (TIMESBK1627 waiting_supplier pending CODE) = 24!
  // Cancelled order (15n) and cancelled item #3 (5n) are EXCLUDED!
  assert.equal(emp.webSold, 24, 'Empyrean MUST sum saved orders immediately including draft_unsent (10) & send_error (3) = 24');
  assert.equal(emp.monthlyWeb.T1, 18, 'T1 = 3 + 10 + 3 + 2 = 18');
  assert.equal(emp.monthlyWeb.T2, 2, 'T2 = 2');
  assert.equal(emp.monthlyWeb.T3, 4, 'T3 = 4 (waiting_supplier pending CODE counted immediately)');
  assert.equal(emp.cancelPendingNights2027, 2, 'cancelPendingNights2027 must track cancel-pending nights');
  const cpOrder = emp.webOrders.find((o) => o.orderCode === 'TIMESBK1427');
  assert.ok(cpOrder, 'Cancel-pending order must remain in webOrders');
  assert.equal(cpOrder.cancelPending, true, 'Cancel-pending order must carry cancelPending=true badge flag');
  const pendingCodeOrder = emp.webOrders.find((o) => o.orderCode === 'TIMESBK1627');
  assert.ok(pendingCodeOrder, 'waiting_supplier order with empty cd MUST be included when includePendingCodeOrders=true');
  assert.equal(pendingCodeOrder.nights2027, 4, 'Pending-CODE order must contribute 2 rooms x 2 nights = 4');

  // Prince = 4 nights from multi-item TIMESBK1027_i2 (via KS012 -> NCC-000195)!
  assert.equal(prc.webSold, 4, 'Multi-item #2 Prince via KS012 alias MUST equal 4 nights');
  assert.equal(prc.monthlyWeb.T2, 4);
  assert.equal(prc.webOrders[0].orderCode, 'TIMESBK1027');
  assert.equal(prc.webOrders[0].itemId, 'TIMESBK1027_i2');
});

// ============================================================================
// TC04: Item #14 Opening 2026 — Prince 47 (T1 42, T2 5), Empyrean 98 + 4 = 102 (Remaining 2898),
//       manual override preserved, fallback without contractFundId, anti-double-count, 0 writes
// ============================================================================
test('v6.11.98 [TC04] Opening 2026: Prince 47 (T1 42, T2 5), Empyrean 98 + 4 = 102 (Rem 2898), manual override preserved, pre-cutoff anti-double-count, zero 2027 writes', async () => {
  const edgeAuth = await importEsm('functions', '_lib', 'edgeAuth.js');
  const opsSchema = await importEsm('functions', '_lib', 'opsSchema.js');
  const engine = await importEsm('functions', '_lib', 'commit2027Engine.js');

  const plat = makeMockFirestore(edgeAuth);
  plat.setDoc('ops_order_index/live_manifest', {
    dataEnv: 'live',
    monthParts: {
      '2026-12': { activePart: 1, totalParts: 1 },
      '2027-01': { activePart: 1, totalParts: 1 }
    }
  });
  // Pre-cutoff 2026-origin order for Empyrean (booked 2026-12-20, staying 2027-01-15..18 = 3 nights) -> MUST NOT double-count against opening 98!
  plat.setDoc('ops_order_index/live_m_2026-12_p1', {
    entries: {
      TIMESBK9926: opsSchema.encodeOrderIndexEntry({
        orderCode: 'TIMESBK9926',
        status: 'confirmed',
        bookedDate: '2026-12-20',
        checkIn: '2027-01-15',
        checkOut: '2027-01-18',
        itemCount: 1,
        totalRooms: 1,
        primarySupplierCode: 'NCC-000153',
        primarySupplierCodeRef: 'EMP-PRE-2026'
      })
    }
  });
  // Post-cutoff 2027 order TIMESBK0227 for Empyrean (booked 2027-01-02, staying 2027-01-10..12, 2 rooms = 4 nights) -> counts ON TOP of opening 98!
  plat.setDoc('ops_order_index/live_m_2027-01_p1', {
    entries: {
      TIMESBK0227: opsSchema.encodeOrderIndexEntry({
        orderCode: 'TIMESBK0227',
        status: 'confirmed',
        bookedDate: '2027-01-02',
        checkIn: '2027-01-10',
        checkOut: '2027-01-12',
        itemCount: 1,
        totalRooms: 2,
        primarySupplierCode: 'NCC-000153',
        primarySupplierCodeRef: 'EMP-270110-88'
      })
    }
  });

  const agg = await engine.loadCommit2027OrdersFromIndex({
    env: MOCK_ENV,
    saToken: 'mock-tok',
    dataEnv: 'live',
    targetYear: 2027,
    fetcher: plat.fetcher
  });

  const suppliersByCode = {
    'NCC-000195': { supplierCode: 'NCC-000195', shortSupplierCode: 'KS012', name: 'Prince Đà Nẵng', region: 'Đà Nẵng', serviceType: 'hotel', active: true },
    'NCC-000153': { supplierCode: 'NCC-000153', shortSupplierCode: 'KS153', name: 'THE EMPYREAN NHA TRANG', region: 'Nha Trang', serviceType: 'hotel', active: true }
  };

  // Summary rows intentionally have EMPTY contractFundId to prove fallback by productCode / supplierCode / canonicalSupplierCodeKey!
  const snapshot = {
    syncedAt: '2027-01-02T11:30:00+07:00',
    summaryRows: [
      {
        contractFundId: '',
        productCode: 'PRC',
        hotelName: 'Prince Đà Nẵng',
        webSupplierCode: 'NCC-000195',
        category: 'commit',
        unit: 'Đêm',
        commitAmount: 1000,
        soldAmount: 47,
        remainingAmount: 953
      },
      {
        contractFundId: '',
        productCode: 'EMP',
        hotelName: 'THE EMPYREAN NHA TRANG',
        webSupplierCode: 'NCC-000153',
        category: 'commit',
        unit: 'Đêm',
        commitAmount: 3000,
        soldAmount: 102,
        remainingAmount: 2898
      }
    ],
    monthlyRows: [],
    milestones: []
  };

  // Opening store combining snapshot record (Prince 47: T1 42, T2 5) + manual override (Empyrean 98 overriding older snapshot 90!)
  const openingStore = {
    status: 'VERIFIED',
    bySupplierCode: {
      'NCC-000195': {
        supplierCode: 'NCC-000195',
        productCode: 'PRC',
        unit: 'Đêm',
        openingValue: 47,
        openingStatus: 'DA_CHOT',
        isPendingClose: false,
        monthlyOpening: { T1: 42, T2: 5 },
        updatedBy: 'system@timestravel.vn',
        updatedAt: '2027-01-01T00:05:00+07:00'
      }
    },
    docs: [
      // Older non-manual snapshot for Empyrean (90) — MUST lose to manualOverride=true (98)!
      {
        supplierCode: 'NCC-000153',
        productCode: 'EMP',
        unit: 'Đêm',
        openingValue: 90,
        openingStatus: 'DA_CHOT',
        manualOverride: false,
        updatedBy: 'auto-sync',
        updatedAt: '2027-01-01T00:05:00+07:00'
      },
      // Manual override by Founder Mrs. Linh (98) — MUST win & be preserved!
      {
        supplierCode: 'NCC-000153',
        productCode: 'EMP',
        unit: 'Đêm',
        openingValue: 98,
        manualOverride: true,
        manualUpdatedBy: 'book.timestravel@gmail.com',
        manualUpdatedByName: 'Mai Khánh Linh',
        manualUpdatedAt: '2027-01-02T11:00:00+07:00',
        monthlyOpening: { T1: 98 }
      }
    ]
  };

  const board = engine.buildCommit2027EngineBoard({
    snapshot,
    openingStore,
    suppliersByCode,
    webIndexAggregation: agg,
    actor: { isSuperAdmin: true },
    dataEnv: 'live'
  });

  // 1) Prince: opening 47 (T1 42, T2 5), 0 new orders -> Web = 47, Remaining = 953
  const prince = board.rows.find((r) => r.canonicalSupplierCode === 'NCC-000195');
  assert.equal(prince.openingApplied, true, 'Prince without contractFundId MUST attach opening via supplierCode fallback');
  assert.equal(prince.opening2026Value, 47);
  assert.equal(prince.opening2026ManualOverride, false);
  assert.equal(prince.opening2026Unit, 'Đêm');
  assert.equal(prince.webSold, 47);
  assert.equal(prince.remainingWeb, 953);
  assert.equal(prince.monthlyWeb.T1, 42, 'Prince T1 opening 42 preserved');
  assert.equal(prince.monthlyWeb.T2, 5, 'Prince T2 opening 5 preserved');
  assert.equal(prince.quarterlyWeb.Q1, 47);

  // 2) Empyrean: manual override 98 + TIMESBK0227 (4) = 102, Remaining = 2898, pre-cutoff TIMESBK9926 (3n) excluded!
  const emp = board.rows.find((r) => r.canonicalSupplierCode === 'NCC-000153');
  assert.equal(emp.openingApplied, true);
  assert.equal(emp.opening2026Value, 98, 'Manual override 98 MUST override older non-manual 90');
  assert.equal(emp.opening2026ManualOverride, true);
  assert.equal(emp.opening2026UpdatedBy, 'Mai Khánh Linh');
  assert.equal(emp.opening2026UpdatedAt, '2027-01-02T11:00:00+07:00');
  assert.equal(emp.opening2026Unit, 'Đêm');
  assert.equal(emp.eligibleNewWebSold, 4, 'Only post-cutoff TIMESBK0227 (4n) added on top of opening 98');
  assert.equal(emp.preCutoffExcludedOrdersCount, 1, 'Pre-cutoff 2026 order TIMESBK9926 MUST NOT double-count against opening');
  assert.equal(emp.webSold, 102, '98 + 4 = 102');
  assert.equal(emp.remainingWeb, 2898, '3000 - 102 = 2898');
  assert.equal(emp.variance, 0, 'Web 102 matches Sheet 102 cleanly');
  assert.equal(emp.monthlyWeb.T1, 102, 'T1 = opening 98 + new Web 4 = 102');
  assert.equal(emp.webOrdersCount, 1, 'Tất cả đơn excludes pre-cutoff order already inside opening 2026');
  assert.equal(emp.webOrders[0].orderCode, 'TIMESBK0227');

  // 3) Pure read-only invariant: ZERO Firestore commits / 0 orders / 0 cashflow / 0 commission / 0 KPI created!
  assert.equal(plat.counters.commitCalls, 0, 'Opening 2026 engine MUST perform ZERO writes to orders/cashflow/commission/KPI');
  assert.equal(board.unitTotals.nights.webSoldTotal, 149, '47 (Prince) + 102 (Empyrean) = 149');
  assert.equal(board.unitTotals.nights.remainingWebTotal, 3851, '953 + 2898 = 3851');
});

// ============================================================================
// TC05: Hygiene — Zero Emoji & Zero External CDN in owned production files
// ============================================================================
test('v6.11.98 [TC05] Hygiene: Zero Unicode Emoji & Zero External CDN in commit2027Engine.js', () => {
  const src = readRepo('functions/_lib/commit2027Engine.js');
  assert.equal(STRICT_EMOJI_RE.test(src), false, 'commit2027Engine.js MUST contain zero Unicode Emoji');
  assert.equal(EXTERNAL_CDN_RE.test(src), false, 'commit2027Engine.js MUST contain zero external CDN URLs');
});
