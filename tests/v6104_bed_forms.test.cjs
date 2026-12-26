'use strict';

/**
 * v6.10.4 — T24-M03 [3.1 A]
 * - Pure sidecar src/views/ops/OpsBedSplitHelper.js (canShowAddBedButton, reconcileBedSplitLines, adjustBedSplitGroupTotal)
 * - Clean ops-help audit on OpsQuickOrderView.js & OpsDetailedOrderView.js (0 redundant labels/tech hints)
 * - Hide "+ Thêm loại giường" when rooms <= 1 (0 hint text); show when rooms >= 2
 * - Full sequence 1 -> 2 (split Double/Twin) -> 3 -> 2 -> 1 rooms on BOTH Quick Order & Detailed Order
 *   with 100% invariant total rooms & total price, non-blocking status notice, 0 phantom extra beds/rows
 * - Multi-category preservation on Detailed Order (1 Deluxe + 1 Suite stays 100% intact when Deluxe splits & reduces)
 * - Required field validation preserved on both Quick Order & Detailed Order
 * - Zero Emoji Unicode & Zero external CDN across all owned source files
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

const HOTEL_ID = 'h-v6104-bed';

function makeHotelDetail() {
  return {
    id: HOTEL_ID,
    hotelName: 'Resort V6104 5*',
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
                    amount: 3000000,
                    unit: 'VND/room/night',
                    period: {
                      periods: [{ from: '2026-08-01', to: '2026-08-31', conflict: false }],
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
                    amount: 5000000,
                    unit: 'VND/room/night',
                    period: {
                      periods: [{ from: '2026-08-01', to: '2026-08-31', conflict: false }],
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
    supplierCode: 'KS6104',
    name: 'Resort V6104 5*',
    supplierName: 'Resort V6104 5*',
    serviceType: 'hotel',
    catalogHotelId: HOTEL_ID,
    facilityId: HOTEL_ID,
    bookingEmail: 'booking@resort6104.vn'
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
// 1. Static Hygiene & Redundant Help Text Removal
// ---------------------------------------------------------------------------
test('v6.10.4 [T24-M03-01] Hygiene & static contracts: 0 Emoji, 0 CDN, removed redundant ops-help strings across Quick & Detailed views', () => {
  const ownedSources = [
    'src/views/ops/OpsBedSplitHelper.js',
    'src/views/ops/OpsQuickOrderView.js',
    'src/views/ops/OpsDetailedOrderView.js'
  ];
  for (const rel of ownedSources) {
    const src = read(rel);
    assert.equal(EMOJI_RE.test(src), false, `${rel} must contain 0 Emoji Unicode`);
    assert.equal(CDN_RE.test(src), false, `${rel} must contain 0 external CDN links`);
  }

  const quickSrc = read('src/views/ops/OpsQuickOrderView.js');
  const detailedSrc = read('src/views/ops/OpsDetailedOrderView.js');

  // Explicitly removed redundant / internal strings
  for (const forbidden of [
    'Tách biệt với CTV / người trả',
    'Cần từ 2 phòng trở lên',
    'Mã nội bộ cấp khi lưu · Sales / VP tự nhận diện',
    'Ghi chú sẽ tự hiện ở mục #Note của email.',
    'Email nhập tay chỉ áp dụng cho đơn này, không tự ghi đè',
    'Có tiền: QR hiện ở màn xem trước gửi khách.',
    'Bấm lại nút lưu sẽ không tạo đơn trùng',
    'data-split-bed-hint'
  ]) {
    assert.equal(quickSrc.includes(forbidden), false, `OpsQuickOrderView must remove: ${forbidden}`);
    assert.equal(detailedSrc.includes(forbidden), false, `OpsDetailedOrderView must remove: ${forbidden}`);
  }

  // Detailed view specific cleanups
  assert.equal(detailedSrc.includes('Ngày đặt (giờ Việt Nam · bất biến):'), false);
  assert.equal(detailedSrc.includes('ops-do-child-age-opt'), false);
  assert.equal(detailedSrc.includes('Tìm hồ sơ khách có sẵn (tùy chọn)'), false);

  // Both views integrate OpsBedSplitHelper.js
  assert.match(quickSrc, /from\s+['"]\.\/OpsBedSplitHelper\.js['"]/);
  assert.match(detailedSrc, /from\s+['"]\.\/OpsBedSplitHelper\.js['"]/);
});

// ---------------------------------------------------------------------------
// 2. Pure Unit Tests for OpsBedSplitHelper.js
// ---------------------------------------------------------------------------
test('v6.10.4 [T24-M03-02] OpsBedSplitHelper pure API: canShowAddBedButton, reconcileBedSplitLines (with & without groupId), immutability & 0 phantom rooms/extra beds', async () => {
  const helper = await importEsm('src', 'views', 'ops', 'OpsBedSplitHelper.js');

  // canShowAddBedButton
  assert.equal(helper.canShowAddBedButton(0), false);
  assert.equal(helper.canShowAddBedButton(1), false);
  assert.equal(helper.canShowAddBedButton('1'), false);
  assert.equal(helper.canShowAddBedButton(-2), false);
  assert.equal(helper.canShowAddBedButton(1.5), false);
  assert.equal(helper.canShowAddBedButton('2.5'), false);
  assert.equal(helper.canShowAddBedButton(''), false);
  assert.equal(helper.canShowAddBedButton(null), false);
  assert.equal(helper.canShowAddBedButton(undefined), false);
  assert.equal(helper.canShowAddBedButton(true), false);
  assert.equal(helper.canShowAddBedButton(2), true);
  assert.equal(helper.canShowAddBedButton('2'), true);
  assert.equal(helper.canShowAddBedButton(5), true);

  // Reduce 3 -> 2 trims from LAST line in group (3 lines -> 2 lines)
  const input3Lines = Object.freeze([
    Object.freeze({ roomName: 'Deluxe', qty: 1, bedType: 'Double', hasExtraBed: true, extraBedQty: 1, bedSplitGroupId: 'g1' }),
    Object.freeze({ roomName: 'Deluxe', qty: 1, bedType: 'Twin', hasExtraBed: false, extraBedQty: 0, bedSplitGroupId: 'g1' }),
    Object.freeze({ roomName: 'Deluxe', qty: 1, bedType: 'Double', hasExtraBed: true, extraBedQty: 2, bedSplitGroupId: 'g1' })
  ]);
  const r3to2 = helper.reconcileBedSplitLines(input3Lines, 2, { groupId: 'g1' });
  assert.equal(r3to2.adjusted, true);
  assert.equal(r3to2.collapsedToSingle, false);
  assert.equal(r3to2.message, 'Đã cập nhật phân bổ giường khớp 2 phòng');
  assert.equal(r3to2.lines.length, 2);
  assert.equal(r3to2.lines[0].qty, 1);
  assert.equal(r3to2.lines[0].bedType, 'Double');
  assert.equal(r3to2.lines[0].extraBedQty, 1, 'never adds extra beds from removed line');
  assert.equal(r3to2.lines[1].qty, 1);
  assert.equal(r3to2.lines[1].bedType, 'Twin');
  assert.equal(r3to2.lines[1].hasExtraBed, false);

  // Reduce 2 -> 1 collapses to single first line keeping first bedType & clearing group
  const r2to1 = helper.reconcileBedSplitLines(r3to2.lines, 1, { groupId: 'g1' });
  assert.equal(r2to1.adjusted, true);
  assert.equal(r2to1.collapsedToSingle, true);
  assert.equal(r2to1.message, 'Đã gộp về 1 phòng');
  assert.equal(r2to1.lines.length, 1);
  assert.equal(r2to1.lines[0].qty, 1);
  assert.equal(r2to1.lines[0].bedType, 'Double');
  assert.equal(r2to1.lines[0].bedSplitGroupId, '');

  // Partial decrement on last line: [2 Double, 2 Twin] -> target 3 => [2 Double, 1 Twin]
  const r4to3 = helper.reconcileBedSplitLines([
    { roomName: 'Deluxe', qty: 2, bedType: 'Double', bedSplitGroupId: 'g2' },
    { roomName: 'Deluxe', qty: 2, bedType: 'Twin', bedSplitGroupId: 'g2' }
  ], 3, { groupId: 'g2' });
  assert.equal(r4to3.adjusted, true);
  assert.equal(r4to3.collapsedToSingle, false);
  assert.equal(r4to3.message, 'Đã cập nhật phân bổ giường khớp 3 phòng');
  assert.equal(r4to3.lines.length, 2);
  assert.equal(r4to3.lines[0].qty, 2);
  assert.equal(r4to3.lines[1].qty, 1);

  // Scoped by bedSplitGroupId: 2 Deluxe split (g1) + 1 Suite (other category) -> reducing Deluxe to 1 NEVER touches Suite
  const multiCat = [
    { roomName: 'Deluxe', qty: 2, bedType: 'Double', bedSplitGroupId: 'g_deluxe' },
    { roomName: 'Deluxe', qty: 1, bedType: 'Twin', bedSplitGroupId: 'g_deluxe' },
    { roomName: 'Premier Suite', qty: 1, bedType: 'Twin', bedSplitGroupId: '' }
  ];
  const mc2 = helper.reconcileBedSplitLines(multiCat, 2, { groupId: 'g_deluxe' });
  assert.equal(mc2.adjusted, true);
  assert.equal(mc2.lines.length, 2);
  assert.equal(mc2.lines[0].roomName, 'Deluxe');
  assert.equal(mc2.lines[0].qty, 2);
  assert.equal(mc2.lines[1].roomName, 'Premier Suite');
  assert.equal(mc2.lines[1].qty, 1);
  assert.equal(mc2.lines[1].bedType, 'Twin');

  const mc1 = helper.reconcileBedSplitLines(mc2.lines, 1, { groupId: 'g_deluxe' });
  assert.equal(mc1.adjusted, true);
  assert.equal(mc1.collapsedToSingle, true);
  assert.equal(mc1.lines.length, 2);
  assert.equal(mc1.lines[0].roomName, 'Deluxe');
  assert.equal(mc1.lines[0].qty, 1);
  assert.equal(mc1.lines[0].bedType, 'Double');
  assert.equal(mc1.lines[1].roomName, 'Premier Suite');
  assert.equal(mc1.lines[1].qty, 1);
  assert.equal(mc1.lines[1].bedType, 'Twin');

  // Target >= current sum never creates phantom rooms
  const noOp = helper.reconcileBedSplitLines(
    [{ roomName: 'Deluxe', qty: 1, bedType: 'Double' }, { roomName: 'Deluxe', qty: 1, bedType: 'Twin' }],
    3
  );
  assert.equal(noOp.adjusted, false);
  assert.equal(noOp.lines.length, 2);
  assert.equal(helper.sumBedSplitGroupRooms(noOp.lines), 2);
});

// ---------------------------------------------------------------------------
// 3. OpsQuickOrderView E2E: 1 -> 2 (Double/Twin) -> 3 -> 2 -> 1 + Save + Validate
// ---------------------------------------------------------------------------
test('v6.10.4 [T24-M03-03] OpsQuickOrderView: 1 -> 2 (split Double/Twin) -> 3 -> 2 -> 1 rooms preserves exact rooms & price, shows non-blocking notice, hides button at 1 room', async () => {
  await withDom(async ({ win, doc, track }) => {
    const mod = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const detail = makeHotelDetail();
    const created = [];
    const toasts = [];

    const dispose = mod.renderOpsQuickOrderView(host, {
      doc,
      window: win,
      actor: { email: 'sales1@timestravel.vn', staffId: 'NV010', staffRole: 'sales' },
      bootstrap: { actor: { email: 'sales1@timestravel.vn', staffId: 'NV010', staffRole: 'sales' }, config: { activeDataEnv: 'pilot' } },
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
            order: { orderCode: 'TIMESBK6104', totalReceivable: payload.totalReceivable, remainingReceivable: payload.totalReceivable, actualReceived: 0 },
            items: [{ itemId: 'item_6104_1' }]
          };
        }
      },
      onToast: (msg, kind) => toasts.push({ msg, kind }),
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
      supplierCode: 'KS6104',
      supplierFacilityId: HOTEL_ID,
      supplierName: 'Resort V6104 5*',
      checkIn: '2026-08-10',
      checkOut: '2026-08-12',
      guestRepName: 'Nguyen Van Test',
      adults: 2,
      children: 0,
      infants: 0,
      roomLines: [{ roomName: 'Deluxe Ocean View', qty: 1, bedType: 'Double' }]
    });
    track(dispose);

    const q = (sel) => host.querySelector(sel);
    const qa = (sel) => Array.from(host.querySelectorAll(sel));
    const fire = (el, type) => el.dispatchEvent(new win.Event(type, { bubbles: true }));
    const click = (el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));

    // 1 room (3.000.000 x 1 x 2 nights = 6.000.000đ)
    await waitFor(() => q('[data-receivable-value="true"]').textContent.trim() === '6.000.000đ', { label: 'initial 1 room 6M' });
    assert.equal(host.textContent.includes('Tách biệt với CTV / người trả'), false);
    assert.equal(host.textContent.includes('Cần từ 2 phòng trở lên'), false);
    assert.equal(q('[data-split-bed-hint="true"]'), null);
    assert.equal(q('[data-quick-room-line="0"] [data-quick-action="add-bed-row"]').hidden, true, 'hidden at 1 room');

    // Step 1 -> 2 rooms (12.000.000đ) -> button appears
    const qty0 = q('[data-quick-room-line="0"] [data-field="roomQty"]');
    qty0.value = '2';
    fire(qty0, 'input');
    const addBtn0 = q('[data-quick-room-line="0"] [data-quick-action="add-bed-row"]');
    assert.equal(addBtn0.hidden, false, 'visible at 2 rooms');
    assert.equal(q('[data-room-bed-summary="true"]').textContent, '2 phòng');
    assert.equal(q('[data-receivable-value="true"]').textContent.trim(), '12.000.000đ');

    // Split 2 Double -> 1 Double + 1 Twin INSIDE THE SAME SINGLE CATEGORY BLOCK (still 1 category block, 2 rooms, 12.000.000đ)
    click(addBtn0);
    assert.equal(qa('[data-quick-room-line]').length, 1, 'stays in 1 single category block');
    assert.equal(qa('[data-quick-room-line="0"] [data-bed-config-row]').length, 2, '2 bed config sub-rows inside block 0');
    assert.equal(q('[data-room-bed-summary="true"]').textContent, '2 phòng');
    assert.equal(q('[data-receivable-value="true"]').textContent.trim(), '12.000.000đ');
    assert.equal(addBtn0.hidden, true, 'hidden when all 2 rooms are already allocated across 2 sub-rows');

    // Step 2 -> 3 rooms via Tổng phòng input -> 2 Double + 1 Twin (18.000.000đ)
    qty0.value = '3';
    fire(qty0, 'input');
    assert.equal(qa('[data-quick-room-line]').length, 1);
    let subRows = qa('[data-quick-room-line="0"] [data-bed-config-row]');
    assert.equal(subRows.length, 2);
    assert.equal(subRows[0].querySelector('[data-bed-field="qty"]').value, '2');
    assert.equal(subRows[1].querySelector('[data-bed-field="qty"]').value, '1');
    assert.equal(q('[data-room-bed-summary="true"]').textContent, '3 phòng');
    assert.equal(q('[data-receivable-value="true"]').textContent.trim(), '18.000.000đ');
    assert.equal(addBtn0.hidden, false, 'reappears when 3 rooms can be split further');

    // Split again to 3 sub-rows (1 Double + 1 Twin + 1 Double) so 3 -> 2 tests trimming 3rd sub-row, then 2 -> 1 tests collapse
    click(addBtn0);
    assert.equal(qa('[data-quick-room-line]').length, 1);
    assert.equal(qa('[data-quick-room-line="0"] [data-bed-config-row]').length, 3);
    assert.equal(q('[data-room-bed-summary="true"]').textContent, '3 phòng');
    assert.equal(q('[data-receivable-value="true"]').textContent.trim(), '18.000.000đ');

    // Step 3 -> 2 rooms -> trims 3rd sub-row, leaves 1 Double + 1 Twin (12.000.000đ) + non-blocking notice
    qty0.value = '2';
    fire(qty0, 'input');
    assert.equal(qa('[data-quick-room-line]').length, 1);
    subRows = qa('[data-quick-room-line="0"] [data-bed-config-row]');
    assert.equal(subRows.length, 2);
    assert.equal(subRows[0].querySelector('[data-bed-field="bedType"]').value, 'Double');
    assert.equal(subRows[1].querySelector('[data-bed-field="bedType"]').value, 'Twin');
    assert.equal(q('[data-room-bed-summary="true"]').textContent, '2 phòng');
    assert.equal(q('[data-receivable-value="true"]').textContent.trim(), '12.000.000đ');
    assert.equal(q('[data-bed-split-notice="true"]').hidden, false);
    assert.match(q('[data-bed-split-notice="true"]').textContent, /khớp 2 phòng/);

    // Step 2 -> 1 room -> collapses to 1 sub-row (1 Double), hides "+ Thêm loại giường", 6.000.000đ, notice does NOT block save
    qty0.value = '1';
    fire(qty0, 'input');
    assert.equal(qa('[data-quick-room-line]').length, 1);
    subRows = qa('[data-quick-room-line="0"] [data-bed-config-row]');
    assert.equal(subRows.length, 1);
    assert.equal(qty0.value, '1');
    assert.equal(subRows[0].querySelector('[data-bed-field="qty"]').value, '1');
    assert.equal(subRows[0].querySelector('[data-bed-field="bedType"]').value, 'Double');
    assert.equal(addBtn0.hidden, true);
    assert.equal(q('[data-room-bed-summary="true"]').textContent, '1 phòng');
    assert.equal(q('[data-receivable-value="true"]').textContent.trim(), '6.000.000đ');
    assert.match(q('[data-bed-split-notice="true"]').textContent, /1 phòng/);

    // Save succeeds cleanly despite notice (non-blocking)
    click(q('[data-action="save-only"]'));
    await waitFor(() => created.length === 1, { label: 'save quick order after collapse' });
    assert.equal(created[0].totalReceivable, 6000000);
    assert.equal(created[0].item.roomsCount, 1);
    assert.equal(created[0].item.roomLines.length, 1);
    assert.equal(created[0].item.roomLines[0].qty, 1);
    assert.equal(created[0].item.roomLines[0].bedType, 'Double');
    assert.equal(created[0].item.roomLines[0].hasExtraBed, false);
    assert.deepEqual(created[0].item.roomLines[0].bedConfigs, [{ qty: 1, bedType: 'Double', extraBed: false }]);
    assert.ok(toasts.some((t) => t.msg.includes('1 phòng')));
  });
});

// ---------------------------------------------------------------------------
// 4. OpsDetailedOrderView E2E: 1 -> 2 -> 3 -> 2 -> 1 AND Multi-Category (1 Deluxe + 1 Suite) Preservation
// ---------------------------------------------------------------------------
test('v6.10.4 [T24-M03-04] OpsDetailedOrderView: 1 -> 2 -> 3 -> 2 -> 1 bed split preserves multi-category (1 Deluxe + 1 Suite) 100% intact', async () => {
  await withDom(async ({ win, doc, track }) => {
    const mod = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
    const host = doc.createElement('div');
    doc.body.appendChild(host);
    const detail = makeHotelDetail();
    const created = [];

    const handle = mod.renderOpsDetailedOrderView(host, {
      doc,
      actor: { isSuperAdmin: true, email: 'sales@timestravel.vn' },
      state: { suppliersCache: [makeSupplier()], catalogHotels: [detail] },
      client: {
        fetchHotelCatalogFull: async () => detail,
        listSuppliers: async () => ({ suppliers: [makeSupplier()] }),
        createDetailedOrder: async (payload) => {
          created.push(payload);
          return { orderCode: 'TIMESBK6105', items: [{ itemId: 'item_d1' }] };
        }
      },
      getHotelRoomTypes: async () => ({
        options: ['Deluxe Ocean View', 'Premier Suite'],
        hasCatalogRooms: true,
        matchedHotelId: HOTEL_ID,
        loadError: false
      }),
      onToast: () => {},
      navigate: () => {}
    }, {
      guestRepName: 'Tran Minh Detailed',
      items: [{
        serviceType: 'hotel',
        supplierCode: 'KS6104',
        supplierName: 'Resort V6104 5*',
        facilityId: HOTEL_ID,
        checkIn: '2026-08-10',
        checkOut: '2026-08-12',
        adults: 4,
        children: 0,
        expanded: true,
        roomLines: [
          { roomName: 'Deluxe Ocean View', qty: 1, bedType: 'Double' },
          { roomName: 'Premier Suite', qty: 1, bedType: 'Twin' }
        ]
      }]
    });
    track(handle);

    const q = (sel) => host.querySelector(sel);
    const qa = (sel) => Array.from(host.querySelectorAll(sel));
    const fire = (el, type) => el.dispatchEvent(new win.Event(type, { bubbles: true }));
    const click = (el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    const mobileTotal = () => q('.ops-do-mobile-bar-val').textContent.trim();

    // Wait for auto web price: 1 Deluxe (3M x 2 = 6M) + 1 Suite (5M x 2 = 10M) = 16.000.000đ
    await waitFor(() => mobileTotal() === '16.000.000đ', { label: 'initial 1 Deluxe + 1 Suite = 16M' });

    // Both rows have qty=1 -> BOTH "+ Thêm loại giường" buttons hidden, 0 redundant hint
    const initRows = qa('[data-room-line-index]');
    assert.equal(initRows.length, 2);
    assert.equal(initRows[0].querySelector('[data-action="add-bed-row"]').hidden, true);
    assert.equal(initRows[1].querySelector('[data-action="add-bed-row"]').hidden, true);

    // Deluxe 1 -> 2 rooms => 2 Deluxe (12M) + 1 Suite (10M) = 22.000.000đ; Deluxe split button appears, Suite stays hidden
    const deluxQty = initRows[0].querySelector('[data-field="roomQty"]');
    deluxQty.value = '2';
    fire(deluxQty, 'input');
    assert.equal(initRows[0].querySelector('[data-action="add-bed-row"]').hidden, false);
    assert.equal(initRows[1].querySelector('[data-action="add-bed-row"]').hidden, true);
    assert.equal(mobileTotal(), '22.000.000đ');

    // Click "+ Thêm loại giường" on Deluxe -> stays 2 category blocks (Deluxe has 2 sub-rows: 1 Double + 1 Twin; Premier Suite untouched)
    const deluxAddBedBtn = initRows[0].querySelector('[data-action="add-bed-row"]');
    click(deluxAddBedBtn);
    let rows = qa('[data-room-line-index]');
    assert.equal(rows.length, 2, 'Deluxe stays 1 category block + Premier Suite stays 2nd category block');
    let dSubs = Array.from(rows[0].querySelectorAll('[data-bed-config-row]'));
    assert.equal(dSubs.length, 2);
    assert.equal(dSubs[0].querySelector('[data-bed-field="qty"]').value, '1');
    assert.equal(dSubs[0].querySelector('[data-bed-field="bedType"]').value, 'Double');
    assert.equal(dSubs[1].querySelector('[data-bed-field="qty"]').value, '1');
    assert.equal(dSubs[1].querySelector('[data-bed-field="bedType"]').value, 'Twin');
    assert.equal(rows[1].querySelector('[data-field="roomTypeSelect"]').value, 'Premier Suite');
    assert.equal(rows[1].querySelector('[data-field="roomQty"]').value, '1');
    assert.equal(rows[1].querySelector('[data-bed-field="bedType"]').value, 'Twin');
    assert.equal(mobileTotal(), '22.000.000đ');

    // Deluxe 2 -> 3 rooms via Tổng phòng => 2 Deluxe Double + 1 Deluxe Twin + 1 Suite (28.000.000đ)
    deluxQty.value = '3';
    fire(deluxQty, 'input');
    rows = qa('[data-room-line-index]');
    assert.equal(rows.length, 2);
    dSubs = Array.from(rows[0].querySelectorAll('[data-bed-config-row]'));
    assert.equal(dSubs.length, 2);
    assert.equal(dSubs[0].querySelector('[data-bed-field="qty"]').value, '2');
    assert.equal(dSubs[1].querySelector('[data-bed-field="qty"]').value, '1');
    assert.equal(rows[1].querySelector('[data-field="roomTypeSelect"]').value, 'Premier Suite');
    assert.equal(mobileTotal(), '28.000.000đ');

    // Split Deluxe again -> 1 Double + 1 Twin + 1 Double inside block 0 + 1 Suite in block 1 (28M)
    click(deluxAddBedBtn);
    assert.equal(qa('[data-room-line-index]').length, 2);
    assert.equal(rows[0].querySelectorAll('[data-bed-config-row]').length, 3);
    assert.equal(mobileTotal(), '28.000.000đ');

    // Deluxe 3 -> 2 rooms -> trims 3rd Deluxe sub-row ONLY; Premier Suite untouched (22M)
    deluxQty.value = '2';
    fire(deluxQty, 'input');
    rows = qa('[data-room-line-index]');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].querySelectorAll('[data-bed-config-row]').length, 2);
    assert.equal(rows[1].querySelector('[data-field="roomTypeSelect"]').value, 'Premier Suite');
    assert.equal(rows[1].querySelector('[data-field="roomQty"]').value, '1');
    assert.equal(rows[1].querySelector('[data-bed-field="bedType"]').value, 'Twin');
    assert.equal(mobileTotal(), '22.000.000đ');
    assert.match(q('[data-bed-split-notice="true"]').textContent, /khớp 2 phòng/);

    // Deluxe 2 -> 1 room -> collapses Deluxe to 1 Double, hides Deluxe split button, Premier Suite STILL 100% intact (16M)
    deluxQty.value = '1';
    fire(deluxQty, 'input');
    rows = qa('[data-room-line-index]');
    assert.equal(rows.length, 2, 'Deluxe stays 1 category block + Premier Suite preserved');
    assert.equal(rows[0].querySelector('[data-field="roomTypeSelect"]').value, 'Deluxe Ocean View');
    assert.equal(rows[0].querySelector('[data-field="roomQty"]').value, '1');
    assert.equal(rows[0].querySelectorAll('[data-bed-config-row]').length, 1);
    assert.equal(rows[0].querySelector('[data-bed-field="bedType"]').value, 'Double');
    assert.equal(deluxAddBedBtn.hidden, true);
    assert.equal(rows[1].querySelector('[data-field="roomTypeSelect"]').value, 'Premier Suite');
    assert.equal(rows[1].querySelector('[data-field="roomQty"]').value, '1');
    assert.equal(rows[1].querySelector('[data-bed-field="bedType"]').value, 'Twin');
    assert.equal(mobileTotal(), '16.000.000đ');
    assert.match(q('[data-bed-split-notice="true"]').textContent, /1 phòng/);

    // Save detailed order succeeds cleanly with 2 rooms (1 Deluxe Double + 1 Premier Suite Twin) = 16.000.000đ
    click(q('[data-action="save-order-mobile"]'));
    await waitFor(() => created.length === 1, { label: 'save detailed order' });
    assert.equal(created[0].totalReceivable, 16000000);
    assert.equal(created[0].items[0].roomsCount, 2);
    assert.equal(created[0].items[0].roomLines.length, 2);
    assert.equal(created[0].items[0].roomLines[0].roomName, 'Deluxe Ocean View');
    assert.equal(created[0].items[0].roomLines[0].qty, 1);
    assert.equal(created[0].items[0].roomLines[0].bedType, 'Double');
    assert.equal(created[0].items[0].roomLines[1].roomName, 'Premier Suite');
    assert.equal(created[0].items[0].roomLines[1].qty, 1);
    assert.equal(created[0].items[0].roomLines[1].bedType, 'Twin');
  });
});

// ---------------------------------------------------------------------------
// 5. Validation Preserved on Both Quick Order & Detailed Order
// ---------------------------------------------------------------------------
test('v6.10.4 [T24-M03-05] Required field validation & invalid room/child-age errors stay 100% active on both views', async () => {
  await withDom(async ({ win, doc, track }) => {
    const quickMod = await importEsm('src', 'views', 'ops', 'OpsQuickOrderView.js');
    const detailMod = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');

    // A. Quick Order: missing supplier blocks save & shows red alert; invalid roomQty blocks save
    const qHost = doc.createElement('div');
    doc.body.appendChild(qHost);
    let qCreated = 0;
    const qDispose = quickMod.renderOpsQuickOrderView(qHost, {
      doc,
      window: win,
      actor: { email: 'sales1@timestravel.vn', staffRole: 'sales' },
      client: {
        listSuppliers: async () => ({ suppliers: [] }),
        createQuickOrder: async () => { qCreated += 1; return { ok: true }; }
      },
      onToast: () => {}
    }, {
      supplierName: '',
      checkIn: '2026-08-10',
      checkOut: '2026-08-12'
    });
    track(qDispose);
    await tick(30);

    qHost.querySelector('[data-action="save-only"]').click();
    await tick(30);
    assert.equal(qCreated, 0, 'missing supplier blocks Quick Order save');
    const qErr = qHost.querySelector('.ops-alert-red');
    assert.equal(qErr.hidden, false);
    assert.match(qErr.textContent, /Khách sạn \/ nhà cung cấp/);

    // Invalid room qty (0) shows inline field error & disables save
    const qQty = qHost.querySelector('[data-field="roomQty"]');
    qQty.value = '0';
    qQty.dispatchEvent(new win.Event('input', { bubbles: true }));
    assert.equal(qHost.querySelector('[data-room-qty-error="true"]').hidden, false);
    assert.equal(qHost.querySelector('[data-action="save-only"]').disabled, true);

    // B. Detailed Order: missing guestRepName blocks save & surfaces validation error
    const dHost = doc.createElement('div');
    doc.body.appendChild(dHost);
    let dCreated = 0;
    const dHandle = detailMod.renderOpsDetailedOrderView(dHost, {
      doc,
      actor: { isSuperAdmin: true, email: 'sales@timestravel.vn' },
      state: { suppliersCache: [] },
      client: {
        listSuppliers: async () => ({ suppliers: [] }),
        createDetailedOrder: async () => { dCreated += 1; return { orderCode: 'TIMESBK0000' }; }
      },
      onToast: () => {}
    }, {
      guestRepName: '',
      items: [{
        serviceType: 'hotel',
        supplierName: 'Hotel Valid',
        checkIn: '2026-08-10',
        checkOut: '2026-08-12',
        expanded: true,
        roomLines: [{ roomName: 'Deluxe', qty: 1 }]
      }]
    });
    track(dHandle);
    await tick(30);

    dHost.querySelector('[data-action="save-order-mobile"]').click();
    await tick(30);
    assert.equal(dCreated, 0, 'missing guestRepName blocks Detailed Order save');
    const dErr = dHost.querySelector('.ops-alert-red');
    assert.equal(dErr.hidden, false);
    assert.match(dErr.textContent, /tên khách đại diện/i);
  });
});
