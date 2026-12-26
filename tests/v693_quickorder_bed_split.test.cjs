'use strict';

/**
 * v6.9.3 (Batch 1) — Quick Order T23-M07 (+ [7.1]) & M11.09 Email Labels
 * - Button renamed to "+ Thêm loại giường"
 * - qty >= 2 splits 1 room into a new line directly below with opposite bedType (Double <-> Twin),
 *   preserving total rooms and total receivable 100% invariant (e.g. 2 Double @ 4.190.000đ x 2 nights = 16.760.000đ),
 *   NOT copying extra bed or surcharges, and smooth-scrolling new line into view on mobile (happy-dom safe)
 * - [7.1] qty <= 1 disables "+ Thêm loại giường" + handler guard prevents accidental room increment
 * - Layout (11:01 ICT): removes duplicate "Số lượng phòng & khách" + "Chỉnh" block; single "+ Thêm hạng phòng"
 *   moved to the end of the room section (after last room block, before Email card)
 * - M11.09: "Email đặt phòng (To)" / "CC" for Hotel (BOOKING); "Email đặt dịch vụ (To)" / "CC" for non-hotel services
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();
const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const VIEW_REL = 'src/views/ops/OpsQuickOrderView.js';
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

const HOTEL_ID = 'h-v693-split';

function makeSplitHotelDetail(amount = 4190000) {
  return {
    id: HOTEL_ID,
    hotelName: 'Resort Test 5*',
    programs: [
      {
        id: 'prog_std_2026',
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
                    amount,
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
                    amount: 5500000,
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
    supplierCode: 'KS0693',
    name: 'Resort Test 5*',
    supplierName: 'Resort Test 5*',
    serviceType: 'hotel',
    catalogHotelId: HOTEL_ID,
    facilityId: HOTEL_ID,
    bookingEmail: 'booking@resorttest.vn'
  };
}

async function mountQuickView({ params = {}, hotelAmount = 4190000 } = {}) {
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

  const mod = await import(repoFileUrl('src', 'views', 'ops', 'OpsQuickOrderView.js'));
  const host = win.document.createElement('div');
  win.document.body.appendChild(host);

  const detail = makeSplitHotelDetail(hotelAmount);
  const createdPayloads = [];
  const emailPreviews = [];

  const ctx = {
    doc: win.document,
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
        createdPayloads.push(payload);
        return {
          ok: true,
          order: { orderCode: 'TIMESBK6930', totalReceivable: payload.totalReceivable, remainingReceivable: payload.totalReceivable, actualReceived: 0 },
          items: [{ itemId: 'item_693_1' }]
        };
      }
    },
    onToast: () => {},
    onOpenEmailPreview: (p) => emailPreviews.push(p),
    onOpenOrderDetail: () => {},
    ensureCatalogHotelsLoaded: async () => [detail],
    getHotelRoomTypes: async () => ({
      options: ['Deluxe Ocean View', 'Premier Suite'],
      hasCatalogRooms: true,
      matchedHotelId: HOTEL_ID,
      loadError: false
    })
  };

  const dispose = mod.renderOpsQuickOrderView(host, ctx, {
    supplier: makeSupplier(),
    supplierCode: 'KS0693',
    supplierFacilityId: HOTEL_ID,
    supplierName: 'Resort Test 5*',
    checkIn: '2026-08-10',
    checkOut: '2026-08-12',
    guestRepName: 'Nguyen Minh Khang',
    adults: 4,
    children: 0,
    infants: 0,
    roomLines: [{ roomName: 'Deluxe Ocean View', qty: 2, bedType: 'Double' }],
    ...params
  });

  const q = (sel) => host.querySelector(sel);
  const qa = (sel) => Array.from(host.querySelectorAll(sel));
  const fire = (el, type) => el.dispatchEvent(new win.Event(type, { bubbles: true }));
  const click = (el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));

  async function cleanup() {
    try { dispose(); } catch (_) { /* ignore */ }
    for (const k of keys) {
      if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
      else delete globalThis[k];
    }
    try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
  }

  return { win, host, createdPayloads, emailPreviews, q, qa, fire, click, cleanup };
}

test('v6.9.3 [QO-S01] Hygiene & static contracts: 0 Emoji, 0 CDN, renamed button, removed duplicate qty trigger', () => {
  const src = read(VIEW_REL);
  const emojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  assert.equal(emojiRe.test(src), false, 'Zero-Emoji in OpsQuickOrderView.js');
  assert.equal(cdnRe.test(src), false, 'Zero-CDN in OpsQuickOrderView.js');
  assert.equal(src.includes('+ Thêm dòng giường'), false, 'Old label "+ Thêm dòng giường" must be fully replaced');
  assert.ok(src.includes('+ Thêm loại giường'), 'New label "+ Thêm loại giường" must exist');
  assert.equal(src.includes('Số lượng phòng & khách'), false, 'Duplicate "Số lượng phòng & khách" block must be removed');
  assert.equal(src.includes('ops-qty-trigger'), false, 'Duplicate qty trigger button must be removed');
  assert.ok(src.includes('Email đặt phòng (To)'), 'Hotel email To label must exist');
  assert.ok(src.includes('Email đặt dịch vụ (To)'), 'Non-hotel email To label must exist');
});

test('v6.9.3 [T23-M07] Split 2 Double (4.190.000đ x 2 x 2 = 16.760.000đ) -> 1 Double + 1 Twin keeps total rooms & price 100% invariant, does NOT copy extra bed/surcharges, and smooth-scrolls into view', async () => {
  const m = await mountQuickView({
    params: {
      roomLines: [{
        roomName: 'Deluxe Ocean View',
        qty: 2,
        bedType: 'Double',
        hasExtraBed: true,
        extraBedQty: 1,
        surcharges: [{ name: 'Phụ thu ăn sáng TE', amount: 300000 }]
      }]
    }
  });
  const scrollCalls = [];
  const origScroll = m.win.HTMLElement.prototype.scrollIntoView;
  m.win.HTMLElement.prototype.scrollIntoView = function patchedScrollIntoView(opts) {
    scrollCalls.push({ attr: this.getAttribute('data-quick-room-line'), opts });
  };
  try {
    await waitFor(() => m.q('[data-receivable-value="true"]').textContent.trim() === '16.760.000đ', { label: 'initial 16.760.000đ' });

    const btn0 = m.q('[data-quick-room-line="0"] [data-quick-action="add-bed-row"]');
    assert.ok(btn0, 'split bed button exists');
    assert.equal(btn0.textContent.trim(), '+ Thêm loại giường');
    assert.equal(btn0.disabled, false, 'enabled when qty >= 2');
    assert.equal(m.q('[data-room-bed-summary="true"]').textContent, '2 phòng · 1 giường phụ');

    // Click "+ Thêm loại giường"
    m.click(btn0);

    // Immediately (synchronously!) total rooms & total price must remain 100% invariant
    const rows = m.qa('[data-quick-room-line]');
    assert.equal(rows.length, 2, 'split inserts 1 new row directly below');
    assert.equal(m.q('[data-receivable-value="true"]').textContent.trim(), '16.760.000đ', 'total receivable stays 16.760.000đ immediately');
    assert.equal(m.q('[data-room-bed-summary="true"]').textContent, '2 phòng · 1 giường phụ', 'total rooms stays 2 and extra bed not duplicated');

    // Row 0: 1 Double, keeps its own extra bed & surcharge, button now disabled (qty=1)
    assert.equal(rows[0].querySelector('[data-field="roomQty"]').value, '1');
    assert.equal(rows[0].querySelector('[data-field="bedType"]').value, 'Double');
    assert.equal(rows[0].querySelector('[data-field="hasExtraBed"]').value, 'yes');
    assert.equal(rows[0].querySelector('[data-field="extraBedQty"]').value, '1');
    assert.ok(rows[0].querySelector('[data-room-surcharges="0"]'), 'row 0 keeps its surcharges');
    assert.equal(rows[0].querySelector('[data-quick-action="add-bed-row"]').disabled, true, 'row 0 disabled after qty drops to 1');

    // Row 1: 1 Twin, same room & price, NO extra bed, NO surcharges, button disabled (qty=1)
    assert.equal(rows[1].querySelector('[data-field="roomQty"]').value, '1');
    assert.equal(rows[1].querySelector('[data-field="bedType"]').value, 'Twin');
    assert.equal(rows[1].querySelector('[data-field="hasExtraBed"]').value, 'no');
    assert.equal(rows[1].querySelector('[data-room-surcharges="1"]'), null, 'row 1 must NOT copy surcharges');
    assert.equal(rows[1].querySelector('[data-field="unitSell"]').value, '4.190.000');
    assert.equal(rows[1].querySelector('[data-quick-action="add-bed-row"]').disabled, true, 'row 1 disabled because qty=1');

    // Smooth scroll called for newly inserted row 1
    assert.ok(
      scrollCalls.some((c) => c.attr === '1' && c.opts?.behavior === 'smooth' && c.opts?.block === 'nearest'),
      'newly inserted split row smooth-scrolls into view'
    );

    // Wait past debounce to confirm lookup does not alter total or price
    await tick(320);
    assert.equal(m.q('[data-receivable-value="true"]').textContent.trim(), '16.760.000đ');

    // Save order and verify payload
    m.click(m.q('[data-action="save-only"]'));
    await waitFor(() => m.createdPayloads.length === 1, { label: 'save split order' });
    const p = m.createdPayloads[0];
    assert.equal(p.totalReceivable, 16760000);
    assert.equal(p.item.roomsCount, 2);
    assert.equal(p.item.roomLines.length, 2);
    assert.equal(p.item.roomLines[0].qty, 1);
    assert.equal(p.item.roomLines[0].bedType, 'Double');
    assert.equal(p.item.roomLines[0].hasExtraBed, true);
    assert.equal(p.item.roomLines[0].extraBedQty, 1);
    assert.equal(p.item.roomLines[1].qty, 1);
    assert.equal(p.item.roomLines[1].bedType, 'Twin');
    assert.equal(p.item.roomLines[1].hasExtraBed, false);
    assert.equal(p.item.roomLines[1].extraBedQty, 0);
  } finally {
    m.win.HTMLElement.prototype.scrollIntoView = origScroll;
    await m.cleanup();
  }
});

test('v6.9.3 [T23-M07] Adding extra bed ONLY on split Twin row does not affect Double row; 3-room Twin splits cleanly to 2 Twin + 1 Double', async () => {
  const m = await mountQuickView({
    params: {
      roomLines: [{ roomName: 'Deluxe Ocean View', qty: 2, bedType: 'Double', hasExtraBed: false, extraBedQty: 0 }]
    }
  });
  try {
    await waitFor(() => m.q('[data-receivable-value="true"]').textContent.trim() === '16.760.000đ');
    m.click(m.q('[data-quick-room-line="0"] [data-quick-action="add-bed-row"]'));
    const rows = m.qa('[data-quick-room-line]');
    assert.equal(rows.length, 2);

    // Enable extra bed ONLY on Twin row (index 1)
    const twinEbSel = rows[1].querySelector('[data-field="hasExtraBed"]');
    twinEbSel.value = 'yes';
    m.fire(twinEbSel, 'change');

    assert.equal(rows[0].querySelector('[data-field="hasExtraBed"]').value, 'no', 'Double row stays without extra bed');
    assert.equal(rows[1].querySelector('[data-field="hasExtraBed"]').value, 'yes', 'Twin row has extra bed');
    assert.equal(m.q('[data-room-bed-summary="true"]').textContent, '2 phòng · 1 giường phụ');

    m.click(m.q('[data-action="save-only"]'));
    await waitFor(() => m.createdPayloads.length === 1);
    assert.equal(m.createdPayloads[0].item.roomLines[0].hasExtraBed, false);
    assert.equal(m.createdPayloads[0].item.roomLines[0].extraBedQty, 0);
    assert.equal(m.createdPayloads[0].item.roomLines[1].hasExtraBed, true);
    assert.equal(m.createdPayloads[0].item.roomLines[1].extraBedQty, 1);
  } finally {
    await m.cleanup();
  }

  // 3-room Twin -> 2 Twin + 1 Double (total 3 rooms, row 0 stays enabled for further split)
  const m3 = await mountQuickView({
    params: {
      roomLines: [{ roomName: 'Deluxe Ocean View', qty: 3, bedType: 'Twin' }]
    }
  });
  try {
    await waitFor(() => m3.q('[data-receivable-value="true"]').textContent.trim() === '25.140.000đ');
    m3.click(m3.q('[data-quick-room-line="0"] [data-quick-action="add-bed-row"]'));
    const rows3 = m3.qa('[data-quick-room-line]');
    assert.equal(rows3.length, 2);
    assert.equal(rows3[0].querySelector('[data-field="roomQty"]').value, '2');
    assert.equal(rows3[0].querySelector('[data-field="bedType"]').value, 'Twin');
    assert.equal(rows3[0].querySelector('[data-quick-action="add-bed-row"]').disabled, false, 'qty=2 remains split-enabled');
    assert.equal(rows3[1].querySelector('[data-field="roomQty"]').value, '1');
    assert.equal(rows3[1].querySelector('[data-field="bedType"]').value, 'Double');
    assert.equal(rows3[1].querySelector('[data-quick-action="add-bed-row"]').disabled, true);
    assert.equal(m3.q('[data-receivable-value="true"]').textContent.trim(), '25.140.000đ');
    assert.equal(m3.q('[data-room-bed-summary="true"]').textContent, '3 phòng');
  } finally {
    await m3.cleanup();
  }
});

test('v6.9.3 [7.1] When qty === 1 (T24-M03 [3.1 A]): "+ Thêm loại giường" is hidden with 0 hint text, handler guard blocks accidental 2nd room, and live qty edits toggle state', async () => {
  const m = await mountQuickView({
    params: {
      roomLines: [{ roomName: 'Deluxe Ocean View', qty: 1, bedType: 'Double' }]
    }
  });
  try {
    await waitFor(() => m.q('[data-receivable-value="true"]').textContent.trim() === '8.380.000đ');
    const btn = m.q('[data-quick-room-line="0"] [data-quick-action="add-bed-row"]');
    const hint = m.q('[data-quick-room-line="0"] [data-split-bed-hint="true"]');
    assert.equal(btn.textContent.trim(), '+ Thêm loại giường');
    assert.equal(btn.hidden, true, 'must be hidden when qty === 1 (T24-M03 [3.1 A])');
    assert.equal(btn.disabled, true, 'must remain disabled when qty === 1');
    assert.equal(btn.getAttribute('aria-disabled'), 'true');
    assert.equal(hint, null, 'redundant split-bed hint must be removed (T24-M03 [3.1 A])');
    assert.equal(m.host.textContent.includes('Cần từ 2 phòng trở lên'), false);

    // Even if hidden/disabled is forcibly bypassed in DOM, handler guard MUST prevent creating room #2
    btn.hidden = false;
    btn.disabled = false;
    m.click(btn);
    assert.equal(m.qa('[data-quick-room-line]').length, 1, 'guard blocks split on qty === 1');
    assert.equal(m.q('[data-room-bed-summary="true"]').textContent, '1 phòng');
    assert.equal(m.q('[data-receivable-value="true"]').textContent.trim(), '8.380.000đ');

    // Live edit roomQty 1 -> 2 reveals & enables button
    const qtyInp = m.q('[data-quick-room-line="0"] [data-field="roomQty"]');
    qtyInp.value = '2';
    m.fire(qtyInp, 'input');
    assert.equal(btn.hidden, false, 'live edit to qty=2 shows split button');
    assert.equal(btn.disabled, false, 'live edit to qty=2 unlocks split button');
    assert.equal(m.q('[data-room-bed-summary="true"]').textContent, '2 phòng');

    // Live edit roomQty 2 -> 1 re-hides & locks button
    qtyInp.value = '1';
    m.fire(qtyInp, 'input');
    assert.equal(btn.hidden, true, 'live edit back to qty=1 hides split button');
    assert.equal(btn.disabled, true, 'live edit back to qty=1 locks split button');
    assert.equal(m.q('[data-room-bed-summary="true"]').textContent, '1 phòng');
  } finally {
    await m.cleanup();
  }
});

test('v6.9.3 [Layout 11:01] Removes duplicate "Số lượng phòng & khách" + "Chỉnh" block and moves single "+ Thêm hạng phòng" after last room block before Email card', async () => {
  const m = await mountQuickView();
  try {
    // No duplicate qty summary block or "Chỉnh" button
    assert.equal(m.host.textContent.includes('Số lượng phòng & khách'), false);
    assert.equal(m.q('.ops-qty-trigger'), null);
    assert.equal(m.q('.ops-qty-popover'), null);
    const chinhBtns = m.qa('button').filter((b) => b.textContent.trim() === 'Chỉnh');
    assert.equal(chinhBtns.length, 0, 'no "Chỉnh" button remains');

    // Strictly ONE "+ Thêm hạng phòng" button
    const addRoomBtns = m.qa('[data-quick-action="add-room-line"]');
    assert.equal(addRoomBtns.length, 1, 'exactly 1 add-room-line button');
    const allMatchingText = m.qa('button').filter((b) => b.textContent.includes('Thêm hạng phòng'));
    assert.equal(allMatchingText.length, 1, 'no duplicate "+ Thêm hạng phòng" text buttons');

    const addRoomBtn = addRoomBtns[0];
    const roomSection = m.q('[data-quick-room-lines="true"]');
    const roomHeader = roomSection.querySelector('.ops-room-label-row');
    const emailCard = m.q('[data-qv9-card="email-supplier"]');
    const lastRoomBefore = m.qa('[data-quick-room-line]').at(-1);

    assert.equal(roomHeader.contains(addRoomBtn), false, 'not in room header');
    assert.ok(
      lastRoomBefore.compareDocumentPosition(addRoomBtn) & m.win.Node.DOCUMENT_POSITION_FOLLOWING,
      'addRoomBtn sits AFTER last room line'
    );
    assert.ok(
      addRoomBtn.compareDocumentPosition(emailCard) & m.win.Node.DOCUMENT_POSITION_FOLLOWING,
      'addRoomBtn sits BEFORE Email card'
    );

    // Click "+ Thêm hạng phòng" -> adds 2nd room block, button still sits AFTER new last block and BEFORE Email card
    m.click(addRoomBtn);
    const roomsAfter = m.qa('[data-quick-room-line]');
    assert.equal(roomsAfter.length, 2);
    const lastRoomAfter = roomsAfter[roomsAfter.length - 1];
    assert.ok(
      lastRoomAfter.compareDocumentPosition(addRoomBtn) & m.win.Node.DOCUMENT_POSITION_FOLLOWING,
      'addRoomBtn stays AFTER newly added last room block'
    );
    assert.ok(
      addRoomBtn.compareDocumentPosition(emailCard) & m.win.Node.DOCUMENT_POSITION_FOLLOWING,
      'addRoomBtn stays BEFORE Email card'
    );
    assert.equal(m.q('[data-room-bed-summary="true"]').textContent, '3 phòng');
  } finally {
    await m.cleanup();
  }
});

test('v6.9.3 [M11.09] Email labels switch cleanly between "Email đặt phòng (To)" / "CC" (Hotel) and "Email đặt dịch vụ (To)" / "CC" (non-hotel)', async () => {
  const m = await mountQuickView();
  try {
    const cardTitle = () => m.q('[data-email-card-title="true"]').textContent.trim();
    const toLabel = () => m.q('[data-email-to-label="true"]').textContent.trim();
    const ccLabel = () => m.q('[data-email-cc-label="true"]').textContent.trim();

    // 1. Default BOOKING (Hotel)
    assert.equal(cardTitle(), 'Email đặt phòng');
    assert.equal(toLabel(), 'Email đặt phòng (To)');
    assert.equal(ccLabel(), 'CC');

    // 2. RETAIL_SERVICE (Vé máy bay / Xe / Vé vui chơi / Landtour)
    m.click(m.q('[data-order-type="RETAIL_SERVICE"]'));
    assert.equal(cardTitle(), 'Email đặt dịch vụ');
    assert.equal(toLabel(), 'Email đặt dịch vụ (To)');
    assert.equal(ccLabel(), 'CC');

    const retailSel = m.q('[data-field="retailServiceType"]');
    assert.ok(retailSel, 'retail service selector present');
    for (const svc of ['ticket', 'car', 'flight', 'landtour']) {
      retailSel.value = svc;
      m.fire(retailSel, 'change');
      assert.equal(cardTitle(), 'Email đặt dịch vụ', `retail ${svc} card title`);
      assert.equal(toLabel(), 'Email đặt dịch vụ (To)', `retail ${svc} To label`);
      assert.equal(ccLabel(), 'CC', `retail ${svc} CC label`);
    }

    // 3. TOUR_GROUP (Tour / Landtour)
    m.click(m.q('[data-order-type="TOUR_GROUP"]'));
    assert.equal(cardTitle(), 'Email đặt dịch vụ');
    assert.equal(toLabel(), 'Email đặt dịch vụ (To)');
    assert.equal(ccLabel(), 'CC');

    // 4. Back to BOOKING (Hotel)
    m.click(m.q('[data-order-type="BOOKING"]'));
    assert.equal(cardTitle(), 'Email đặt phòng');
    assert.equal(toLabel(), 'Email đặt phòng (To)');
    assert.equal(ccLabel(), 'CC');
  } finally {
    await m.cleanup();
  }
});

test('v6.9.3 [T23-M07] Manual price & throwing/missing scrollIntoView remain invariant and crash-free on split', async () => {
  const m = await mountQuickView({
    params: {
      roomLines: [{ roomName: 'Deluxe Ocean View', qty: 2, bedType: 'Double' }]
    }
  });
  const origScroll = m.win.HTMLElement.prototype.scrollIntoView;
  m.win.HTMLElement.prototype.scrollIntoView = () => { throw new Error('smooth scroll unsupported'); };
  try {
    await waitFor(() => m.q('[data-receivable-value="true"]').textContent.trim() === '16.760.000đ');
    const sellInp0 = m.q('[data-quick-room-line="0"] [data-field="unitSell"]');
    sellInp0.value = '4190000';
    m.fire(sellInp0, 'input');
    assert.equal(m.q('[data-receivable-value="true"]').textContent.trim(), '16.760.000đ');

    // Split with manual price + throwing scrollIntoView -> zero crash, manual price preserved on both rows
    m.click(m.q('[data-quick-room-line="0"] [data-quick-action="add-bed-row"]'));
    const rows = m.qa('[data-quick-room-line]');
    assert.equal(rows.length, 2);
    assert.equal(m.q('[data-receivable-value="true"]').textContent.trim(), '16.760.000đ');
    assert.equal(rows[0].querySelector('[data-field="unitSell"]').value, '4.190.000');
    assert.equal(rows[1].querySelector('[data-field="unitSell"]').value, '4.190.000');
    await tick(300);
    assert.equal(m.q('[data-receivable-value="true"]').textContent.trim(), '16.760.000đ');
  } finally {
    m.win.HTMLElement.prototype.scrollIntoView = origScroll;
    await m.cleanup();
  }
});

