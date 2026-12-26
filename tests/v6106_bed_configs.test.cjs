'use strict';

/**
 * v6.10.6 — T25-M03 [3.1 A] End-to-End Nested bedConfigs inside Single Room Category Block
 * - Hygiene: 0 Unicode Emoji & 0 external CDN across all owned files
 * - Wave 0 helper contracts: normalizeBedConfigsForRoomLine, collapseLegacyFlatRoomLinesToCategoryBlocks,
 *   canAddBedConfigRow, addBedConfigRowToLine, removeBedConfigRowFromLine, reconcileBedConfigsToTotalRooms,
 *   validateBedConfigsSum, formatBedConfigsSummaryVi
 * - OpsQuickOrderView: single category block (Tổng phòng + 3-col sub-table Số phòng|Loại giường|Giường phụ + ×),
 *   "+ Thêm loại giường" visibility, decision [3.1 A] extraBed=Có without fake price/surcharge,
 *   mismatch sum warning blocks save, legacy flat bedSplitGroupId auto-collapse, "+ Thêm hạng phòng" adds new block
 * - OpsDetailedOrderView: single category block + multi-category preservation (1 Deluxe + 1 Suite) + mismatch guard
 * - OpsOrderDetailView: display "1 Double + 1 Twin (có giường phụ)", legacy collapse on load, inline edit & save,
 *   supplier email handoff customNote & bedConfigsSummary
 * - Backend functions/api/ops-orders.js: normalizeRoomLinesInput, validateRoomLinesBedConfigs, summarizeRoomLinesForDiff
 * - Backend functions/api/ops-reports.js: 23-col Kieu Giang Excel export reflects bedConfigs + accurate qty
 * - Compatibility with functions/_lib/loyaltyCore.js: computeEligibleHotelRoomNights uses rl.qty = total category rooms
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, { timeout = 2500, step = 20, label = 'condition' } = {}) {
  const started = Date.now();
  for (;;) {
    let val;
    try { val = fn(); } catch (_) { val = false; }
    if (val) return val;
    if (Date.now() - started > timeout) throw new Error(`waitFor timeout: ${label}`);
    await tick(step);
  }
}

const EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
const CDN_RE = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;

const HOTEL_ID = 'h-v6106-bliss';

function makeHotelDetail() {
  return {
    id: HOTEL_ID,
    hotelName: 'BLISS HOI AN BEACH RESORT',
    status: 'PUBLISHED',
    programs: [
      {
        id: 'prog_2026',
        title: 'Hợp đồng 2026',
        kind: 'standard',
        prices: [
          {
            rows: [
              {
                room: 'Deluxe Ocean View',
                rates: [
                  {
                    colLabel: 'Cả tuần',
                    amount: 3500000,
                    unit: 'VND/room/night',
                    period: {
                      periods: [{ from: '2026-12-01', to: '2026-12-31', conflict: false }],
                      blackouts: [],
                      weekdayCodes: [0, 1, 2, 3, 4, 5, 6]
                    }
                  }
                ]
              },
              {
                room: 'Premier Suite',
                rates: [
                  {
                    colLabel: 'Cả tuần',
                    amount: 5500000,
                    unit: 'VND/room/night',
                    period: {
                      periods: [{ from: '2026-12-01', to: '2026-12-31', conflict: false }],
                      blackouts: [],
                      weekdayCodes: [0, 1, 2, 3, 4, 5, 6]
                    }
                  }
                ]
              }
            ]
          }
        ]
      }
    ]
  };
}

function makeSupplier() {
  return {
    supplierCode: 'KS6106',
    name: 'BLISS HOI AN BEACH RESORT',
    supplierName: 'BLISS HOI AN BEACH RESORT',
    serviceType: 'hotel',
    catalogHotelId: HOTEL_ID,
    facilityId: HOTEL_ID,
    bookingEmail: 'booking@blisshoian.vn'
  };
}

async function withDom(fn) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV', width: 390, height: 844 });
  const keys = ['window', 'document', 'Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent'];
  const prev = {};
  for (const k of keys) prev[k] = Object.getOwnPropertyDescriptor(globalThis, k);
  globalThis.window = win;
  globalThis.document = win.document;
  for (const k of ['Event', 'Node', 'HTMLElement', 'MouseEvent', 'KeyboardEvent', 'CustomEvent']) {
    if (win[k]) {
      Object.defineProperty(globalThis, k, { value: win[k], configurable: true, writable: true });
    }
  }
  const cleanups = [];
  try {
    return await fn({ win, doc: win.document, track: (d) => cleanups.push(d) });
  } finally {
    while (cleanups.length) {
      try {
        const c = cleanups.pop();
        if (typeof c === 'function') c();
        else if (c && typeof c.destroy === 'function') c.destroy();
      } catch (_) { /* ignore */ }
    }
    for (const k of keys) {
      if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
      else delete globalThis[k];
    }
    try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
  }
}

// ---------------------------------------------------------------------------
// 1. Static Hygiene & Wiring across all 6 files
// ---------------------------------------------------------------------------
test('v6.10.6 [T25-M03-01] Hygiene: 0 Emoji, 0 external CDN, OpsBedSplitHelper wired across Quick/Detailed/Detail views', () => {
  const files = [
    'src/views/ops/OpsBedSplitHelper.js',
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsDetailedOrderView.js',
    'src/views/ops/OpsOrderDetailView.js',
    'functions/api/ops-orders.js',
    'functions/api/ops-reports.js'
  ];
  for (const rel of files) {
    const src = read(rel);
    assert.equal(EMOJI_RE.test(src), false, `${rel} must have 0 Unicode Emoji`);
    assert.equal(CDN_RE.test(src), false, `${rel} must have 0 external CDN links`);
  }
  for (const rel of ['src/views/ops/OpsQuickOrderView.js', 'src/views/ops/OpsDetailedOrderView.js', 'src/views/ops/OpsOrderDetailView.js']) {
    const src = read(rel);
    assert.match(src, /from\s+['"]\.\/OpsBedSplitHelper\.js['"]/);
    assert.ok(src.includes('collapseLegacyFlatRoomLinesToCategoryBlocks'), `${rel} must support legacy flat collapse`);
    assert.ok(src.includes('reconcileBedConfigsToTotalRooms'), `${rel} must reconcile bedConfigs on total rooms edit`);
    assert.ok(src.includes('validateBedConfigsSum'), `${rel} must validate bedConfigs sum before save`);
  }
});

// ---------------------------------------------------------------------------
// 2. Wave 0 Pure Helper + Loyalty Room-Nights Compatibility
// ---------------------------------------------------------------------------
test('v6.10.6 [T25-M03-02] Wave 0 bedConfigs helpers + loyaltyCore computeEligibleHotelRoomNights compatibility', async () => {
  const helper = await importEsm('src', 'views', 'ops', 'OpsBedSplitHelper.js');
  const loyalty = await importEsm('functions', '_lib', 'loyaltyCore.js');

  // Legacy flat lines sharing bedSplitGroupId collapse to 1 category block
  const collapsed = helper.collapseLegacyFlatRoomLinesToCategoryBlocks([
    { roomName: 'Deluxe Ocean View', qty: 1, bedType: 'Double', extraBed: false, bedSplitGroupId: 'bsg_legacy_1' },
    { roomName: 'Deluxe Ocean View', qty: 1, bedType: 'Twin', extraBed: true, extraBedCount: 1, bedSplitGroupId: 'bsg_legacy_1' },
    { roomName: 'Premier Suite', qty: 1, bedType: 'Double', extraBed: false, bedSplitGroupId: '' }
  ]);
  assert.equal(collapsed.length, 2);
  assert.equal(collapsed[0].roomName, 'Deluxe Ocean View');
  assert.equal(collapsed[0].qty, 2);
  assert.deepEqual(collapsed[0].bedConfigs, [
    { qty: 1, bedType: 'Double', extraBed: false },
    { qty: 1, bedType: 'Twin', extraBed: true }
  ]);
  assert.equal(helper.formatBedConfigsSummaryVi(collapsed[0]), '1 Double + 1 Twin (có giường phụ)');
  assert.equal(collapsed[1].roomName, 'Premier Suite');
  assert.equal(collapsed[1].qty, 1);

  // Loyalty room-nights uses rl.qty (= total rooms of category) -> (2 + 1) rooms x 2 nights = 6 room-nights
  const eligibleRn = loyalty.computeEligibleHotelRoomNights([{
    serviceType: 'hotel',
    itemStatus: 'confirmed',
    checkIn: '2026-12-29',
    checkOut: '2026-12-31',
    nights: 2,
    roomLines: collapsed
  }]);
  assert.equal(eligibleRn, 6);
});

// ---------------------------------------------------------------------------
// 3. OpsQuickOrderView E2E: Single Block, Decision [3.1 A], Mismatch Warning, Legacy Collapse
// ---------------------------------------------------------------------------
test('v6.10.6 [T25-M03-03] OpsQuickOrderView: single category block bedConfigs, [3.1 A] extraBed=Có 0 fake price/surcharge, sub-row remove, mismatch guard, legacy collapse', async () => {
  await withDom(async ({ win, doc, track }) => {
    const mod = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const detail = makeHotelDetail();
    const created = [];

    // Open with legacy flat roomLines sharing bedSplitGroupId -> must auto-collapse to 1 category block
    const dispose = mod.renderOpsQuickOrderView(host, {
      doc,
      window: win,
      actor: { email: 'sales@timestravel.vn', staffId: 'NV010', staffRole: 'sales' },
      bootstrap: { actor: { email: 'sales@timestravel.vn', staffId: 'NV010', staffRole: 'sales' }, config: { activeDataEnv: 'pilot' } },
      state: { hotelDetailCache: new Map([[HOTEL_ID, detail]]), catalogHotels: [detail], suppliersCache: [makeSupplier()] },
      catalogHotels: [detail],
      client: {
        listSuppliers: async () => ({ suppliers: [makeSupplier()] }),
        fetchHotelCatalogFull: async () => detail,
        searchCustomers: async () => ({ customers: [] }),
        createQuickOrder: async (payload) => {
          created.push(payload);
          return {
            ok: true,
            order: { orderCode: 'TIMESBK6106', totalReceivable: payload.totalReceivable, remainingReceivable: payload.totalReceivable, actualReceived: 0 },
            items: [{ itemId: 'item_6106_1' }]
          };
        }
      },
      onToast: () => {},
      onOpenEmailPreview: () => {},
      onOpenOrderDetail: () => {},
      ensureCatalogHotelsLoaded: async () => [detail],
      getHotelRoomTypes: async () => ({
        options: ['Deluxe Ocean View', 'Premier Suite'],
        hasCatalogRooms: true,
        matchedHotelId: HOTEL_ID,
        loadError: false
      })
    }, {
      supplier: makeSupplier(),
      supplierCode: 'KS6106',
      supplierFacilityId: HOTEL_ID,
      supplierName: 'BLISS HOI AN BEACH RESORT',
      checkIn: '2026-12-29',
      checkOut: '2026-12-31',
      guestRepName: 'Le Thi Khach',
      adults: 4,
      children: 0,
      infants: 0,
      roomLines: [
        { roomName: 'Deluxe Ocean View', qty: 1, bedType: 'Double', hasExtraBed: false, bedSplitGroupId: 'legacy_g1' },
        { roomName: 'Deluxe Ocean View', qty: 1, bedType: 'Twin', hasExtraBed: false, bedSplitGroupId: 'legacy_g1' }
      ]
    });
    track(dispose);

    const q = (sel) => host.querySelector(sel);
    const qa = (sel) => Array.from(host.querySelectorAll(sel));
    const fire = (el, type) => el.dispatchEvent(new win.Event(type, { bubbles: true }));
    const click = (el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));

    // 2 rooms x 3.5M x 2 nights = 14.000.000đ, collapsed into 1 single category block!
    await waitFor(() => q('[data-receivable-value="true"]').textContent.trim() === '14.000.000đ', { label: '2 rooms 14M' });
    assert.equal(qa('[data-quick-room-line]').length, 1, 'legacy flat group collapsed to 1 category block');
    assert.equal(q('[data-quick-room-line="0"] [data-field="roomQty"]').value, '2');
    const subRows = qa('[data-quick-room-line="0"] [data-bed-config-row]');
    assert.equal(subRows.length, 2);
    assert.equal(subRows[0].querySelector('[data-bed-field="bedType"]').value, 'Double');
    assert.equal(subRows[1].querySelector('[data-bed-field="bedType"]').value, 'Twin');
    assert.equal(q('[data-quick-room-line="0"] [data-quick-action="add-bed-row"]').hidden, true, 'all 2 rooms allocated -> hide button');

    // [3.1 A] Toggle extraBed = Có on Twin sub-row -> NO fake price, NO fake surcharge
    const twinEb = subRows[1].querySelector('[data-bed-field="extraBed"]');
    twinEb.value = 'yes';
    fire(twinEb, 'change');
    assert.equal(q('[data-receivable-value="true"]').textContent.trim(), '14.000.000đ', 'extraBed=Có must NOT fabricate price');
    assert.equal(q('[data-room-surcharges="0"]'), null, 'extraBed=Có must NOT fabricate surcharge row');
    assert.equal(q('[data-room-bed-summary="true"]').textContent, '2 phòng · 1 giường phụ');

    // Mismatch allocation warning: edit sub-row 0 qty to 2 while Tổng phòng = 2 (sum 3 > 2) -> warning & blocks save
    const subQty0 = subRows[0].querySelector('[data-bed-field="qty"]');
    subQty0.value = '2';
    fire(subQty0, 'input');
    const bedErr = q('[data-quick-room-line="0"] [data-bed-configs-error="true"]');
    assert.equal(bedErr.hidden, false);
    assert.match(bedErr.textContent, /vượt tổng số phòng/);
    click(q('[data-action="save-only"]'));
    await tick(40);
    assert.equal(created.length, 0, 'mismatched bedConfigs sum must block save');

    // Fix sub-row 0 back to 1 -> error clears & save succeeds
    subQty0.value = '1';
    fire(subQty0, 'input');
    assert.equal(bedErr.hidden, true);
    click(q('[data-action="save-only"]'));
    await waitFor(() => created.length === 1, { label: 'save valid bedConfigs quick order' });

    const savedLine = created[0].item.roomLines[0];
    assert.equal(created[0].item.roomLines.length, 1);
    assert.equal(created[0].item.roomsCount, 2);
    assert.equal(created[0].totalReceivable, 14000000);
    assert.equal(created[0].item.surcharges.length, 0, '[3.1 A] 0 fabricated surcharges');
    assert.equal(savedLine.qty, 2);
    assert.deepEqual(savedLine.bedConfigs, [
      { qty: 1, bedType: 'Double', extraBed: false },
      { qty: 1, bedType: 'Twin', extraBed: true }
    ]);
    assert.match(created[0].item.roomSummary, /1 Double \+ 1 Twin \(có giường phụ\)/);

    // Clicking × on Twin sub-row reclaims room back to Double row & stays 1 category block
    click(qa('[data-quick-room-line="0"] [data-bed-action="remove-bed-config"]')[1]);
    assert.equal(qa('[data-quick-room-line="0"] [data-bed-config-row]').length, 1);
    assert.equal(q('[data-quick-room-line="0"] [data-bed-field="qty"]').value, '2');
    assert.equal(q('[data-quick-room-line="0"] [data-quick-action="add-bed-row"]').hidden, false);

    // Only "+ Thêm hạng phòng" creates a 2nd category block
    click(q('[data-quick-action="add-room-line"]'));
    assert.equal(qa('[data-quick-room-line]').length, 2);
  });
});

// ---------------------------------------------------------------------------
// 4. OpsOrderDetailView E2E: Display, Legacy Collapse, Inline Edit & Email NCC Handoff
// ---------------------------------------------------------------------------
test('v6.10.6 [T25-M03-04] OpsOrderDetailView: displays bedConfigs summary, collapses legacy flat lines, edits/saves bedConfigs, and carries summary into Email NCC', async () => {
  await withDom(async ({ win, doc, track }) => {
    const mod = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const upserts = [];
    const emailHandoffs = [];
    const actor = { isSuperAdmin: true, isManager: true, email: 'admin@timestravel.vn', staffId: 'NV001' };

    const destroy = mod.renderOpsOrderDetailView(host, {
      doc,
      actor,
      bootstrap: { actor, config: { activeDataEnv: 'pilot', financeLiveConfig: { bankAccounts: [] } } },
      state: { suppliersCache: [makeSupplier()] },
      client: {
        getOrderDetail: async () => ({
          order: {
            orderCode: 'TIMESBK6106',
            status: 'active',
            guestRepName: 'Pham Van Detail',
            customerType: 'RETAIL',
            totalReceivable: 14000000,
            actualReceived: 0,
            bookingDate: '2026-12-20'
          },
          items: [{
            itemId: 'item_01',
            serviceType: 'hotel',
            supplierCode: 'KS6106',
            supplierName: 'BLISS HOI AN BEACH RESORT',
            checkIn: '2026-12-29',
            checkOut: '2026-12-31',
            nights: 2,
            adults: 4,
            children: 0,
            itemStatus: 'draft_unsent',
            // Legacy flat roomLines with bedSplitGroupId -> collapsed automatically on load!
            roomLines: [
              { roomName: 'Deluxe Ocean View', qty: 1, nights: 2, bedType: 'Double', hasExtraBed: false, unitSell: 3500000, unitNet: 2800000, bedSplitGroupId: 'bsg_old' },
              { roomName: 'Deluxe Ocean View', qty: 1, nights: 2, bedType: 'Twin', hasExtraBed: true, extraBedQty: 1, unitSell: 3500000, unitNet: 2800000, bedSplitGroupId: 'bsg_old' }
            ],
            surcharges: []
          }]
        }),
        listOrderComments: async () => ({ comments: [] }),
        listSuppliers: async () => ({ suppliers: [makeSupplier()] }),
        listVouchers: async () => ({ vouchers: [] }),
        upsertOrderItem: async (code, item) => {
          upserts.push({ code, item });
          return { ok: true, item };
        }
      },
      getHotelRoomTypes: async () => ({
        options: ['Deluxe Ocean View', 'Premier Suite'],
        hasCatalogRooms: true,
        matchedHotelId: HOTEL_ID,
        loadError: false
      }),
      ensureCatalogHotelsLoaded: async () => {},
      onToast: () => {},
      onOpenEmailPreview: (payload) => emailHandoffs.push(payload),
      navigate: () => {}
    }, { orderCode: 'TIMESBK6106' });
    track(destroy);

    await waitFor(() => host.textContent.includes('1 Double + 1 Twin (có giường phụ)'), { label: 'detail view bedConfigs summary' });
    assert.ok(host.textContent.includes('Deluxe Ocean View · 1 Double + 1 Twin (có giường phụ)'));

    // Open "⋯" menu -> Gửi email -> verify customNote & bedConfigsSummary include exact string
    const moreBtn = host.querySelector('[data-action="item-menu"]') || Array.from(host.querySelectorAll('button')).find((b) => b.textContent.trim() === '⋯');
    assert.ok(moreBtn);
    moreBtn.click();
    await tick(20);
    const mailBtn = host.querySelector('[data-action="item-email"]');
    assert.ok(mailBtn);
    mailBtn.click();
    assert.equal(emailHandoffs.length, 1);
    assert.match(emailHandoffs[0].bedConfigsSummary, /Deluxe Ocean View \(1 Double \+ 1 Twin \(có giường phụ\)\)/);
    assert.match(emailHandoffs[0].customNote, /1 Double \+ 1 Twin \(có giường phụ\)/);

    // Inline Edit -> save preserves nested bedConfigs & rl.qty = 2
    host.querySelector('[data-action="edit-service"]').click();
    await tick(40);
    const editSubRows = Array.from(host.querySelectorAll('[data-bed-config-row]'));
    assert.equal(editSubRows.length, 2, 'inline editor renders 2 bedConfigs sub-rows in 1 category block');
    assert.equal(editSubRows[0].querySelector('[data-bed-field="bedType"]').value, 'Double');
    assert.equal(editSubRows[1].querySelector('[data-bed-field="bedType"]').value, 'Twin');
    assert.equal(editSubRows[1].querySelector('[data-bed-field="extraBed"]').value, 'yes');

    // Trigger mismatch -> save blocked
    const q0 = editSubRows[0].querySelector('[data-bed-field="qty"]');
    q0.value = '2';
    q0.dispatchEvent(new win.Event('input', { bubbles: true }));
    host.querySelector('[data-action="save-service-item"]').click();
    await tick(40);
    assert.equal(upserts.length, 0, 'mismatch blocks detail item save');

    // Restore valid allocation -> save succeeds
    q0.value = '1';
    q0.dispatchEvent(new win.Event('input', { bubbles: true }));
    host.querySelector('[data-action="save-service-item"]').click();
    await waitFor(() => upserts.length === 1, { label: 'save detail item with bedConfigs' });
    assert.equal(upserts[0].item.roomLines.length, 1);
    assert.equal(upserts[0].item.roomLines[0].qty, 2);
    assert.deepEqual(upserts[0].item.roomLines[0].bedConfigs, [
      { qty: 1, bedType: 'Double', extraBed: false },
      { qty: 1, bedType: 'Twin', extraBed: true }
    ]);
  });
});

// ---------------------------------------------------------------------------
// 5. Backend ops-orders.js & ops-reports.js (23-col Excel)
// ---------------------------------------------------------------------------
test('v6.10.6 [T25-M03-05] Backend ops-orders.js (normalizeRoomLinesInput, validateRoomLinesBedConfigs, summarizeRoomLinesForDiff) & ops-reports.js (Excel 23 cols)', async () => {
  const ordersMod = await importEsm('functions', 'api', 'ops-orders.js');
  const reportsMod = await importEsm('functions', 'api', 'ops-reports.js');

  // 1. normalizeRoomLinesInput preserves bedConfigs & derives extraBed cleanly
  const normalized = ordersMod.normalizeRoomLinesInput([{
    roomName: 'Deluxe Ocean View',
    qty: 2,
    nights: 2,
    bedConfigs: [
      { qty: 1, bedType: 'double', extraBed: false },
      { qty: 1, bedType: 'twin', extraBed: true }
    ],
    unitSell: 3500000,
    unitNet: 2800000
  }], 'hotel');

  assert.equal(normalized.length, 1);
  assert.equal(normalized[0].qty, 2);
  assert.equal(normalized[0].bedType, 'double');
  assert.equal(normalized[0].extraBed, true);
  assert.equal(normalized[0].hasExtraBed, true);
  assert.equal(normalized[0].extraBedQty, 1);
  assert.deepEqual(normalized[0].bedConfigs, [
    { qty: 1, bedType: 'Double', extraBed: false },
    { qty: 1, bedType: 'Twin', extraBed: true }
  ]);

  // 2. validateRoomLinesBedConfigs rejects sum mismatch
  const badCheck = ordersMod.validateRoomLinesBedConfigs([{
    roomName: 'Deluxe Ocean View',
    qty: 2,
    bedConfigs: [
      { qty: 2, bedType: 'Double', extraBed: false },
      { qty: 1, bedType: 'Twin', extraBed: false }
    ]
  }], 'hotel');
  assert.equal(badCheck.ok, false);
  assert.match(badCheck.errors[0], /chưa khớp/);

  // 3. summarizeRoomLinesForDiff detects bedConfigs change even when qty & NET stay identical
  const sigBefore = ordersMod.summarizeRoomLinesForDiff([{
    roomName: 'Deluxe Ocean View',
    qty: 2,
    nights: 2,
    bedType: 'Double',
    bedConfigs: [{ qty: 2, bedType: 'Double', extraBed: false }],
    unitNet: 2800000
  }]);
  const sigAfter = ordersMod.summarizeRoomLinesForDiff(normalized);
  assert.notEqual(sigBefore, sigAfter, 'diff signature must change when bedConfigs changes');
  assert.match(sigAfter, /1 Double \+ 1 Twin \(có giường phụ\)/);

  // 4. ops-reports.js buildKieuGiang23ExportModel reflects bedConfigs in roomSummary & accurate qty
  const model = reportsMod.buildKieuGiang23ExportModel([{
    orderCode: 'TIMESBK6106',
    bookedDate: '2026-12-20',
    checkIn: '2026-12-29',
    checkOut: '2026-12-31',
    guestRepName: 'Le Thi Khach',
    guestPhone: '0909123456',
    primaryServiceName: 'BLISS HOI AN BEACH RESORT',
    totalReceivable: 14000000,
    actualReceived: 0,
    remainingReceivable: 14000000,
    totalPayable: 11200000,
    orderProfit: 2800000
  }], {
    actor: { email: 'sales@timestravel.vn', role: 'sales', isSales: true },
    year: 2026,
    month: 12,
    itemsByOrder: new Map([['TIMESBK6106', [{
      itemId: 'item_01',
      serviceType: 'hotel',
      supplierName: 'BLISS HOI AN BEACH RESORT',
      roomSummary: 'Deluxe Ocean View',
      roomLines: normalized
    }]]])
  });

  assert.equal(model.columnCount, 23);
  assert.equal(model.rows.length, 1);
  assert.equal(model.rows[0].qty, 2);
  assert.equal(model.rows[0].roomSummary, 'Deluxe Ocean View (1 Double + 1 Twin (có giường phụ))');
});
