'use strict';

/**
 * v6.8.20 BATCH2 (The 17) - OpsQuickOrderView UI/logic contracts
 * #2 pure CTV nightly sell autofill (lookupSeq + manualSellOverride), #4 shared "Tuoi be / Ngay sinh",
 * #6* bookingDate, #7 read-only banner / 2 mobile rows / savedSuccess + 3 buttons, #8 full-width CTV panel,
 * #9 no "Tuy chon bo sung" block (receivable kept), #10 fromQuickOrder email handoff.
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

const PROGRAM_TITLE = 'BANG GIA 2026 NOI DIA';
const HOTEL_ID = 'h-test-1';

function weekdayPeriod(codes) {
  return { periods: [{ from: '2026-06-01', to: '2026-06-30', conflict: false }], blackouts: [], weekdayCodes: codes };
}

function makeHotelDetail() {
  return {
    id: HOTEL_ID,
    hotelName: 'Hotel Test 5*',
    programs: [
      {
        title: PROGRAM_TITLE,
        kind: 'standard',
        prices: [
          {
            rows: [
              {
                room: 'Deluxe Garden View',
                rates: [
                  { colLabel: 'Trong tuan', amount: 2000000, unit: 'VND/room/night', period: weekdayPeriod([0, 1, 2, 3, 4]) },
                  { colLabel: 'Cuoi tuan', amount: 2600000, unit: 'VND/room/night', period: weekdayPeriod([5, 6]) }
                ]
              },
              {
                room: 'Superior Garden View',
                rates: [
                  { colLabel: 'Ca tuan', amount: 1200000, unit: 'VND/room/night', period: weekdayPeriod([0, 1, 2, 3, 4, 5, 6]) }
                ]
              }
            ]
          }
        ]
      }
    ]
  };
}

const ROOM_OPTIONS = ['Deluxe Garden View', 'Superior Garden View'];

function makeSupplier() {
  return {
    supplierCode: 'KS0001',
    name: 'Hotel Test 5*',
    supplierName: 'Hotel Test 5*',
    serviceType: 'hotel',
    catalogHotelId: HOTEL_ID,
    facilityId: HOTEL_ID
  };
}

function vnToday() {
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
}

/**
 * Mount the Quick Order view inside Happy-DOM with a fully mocked ctx.
 */
async function mountView({
  params = {},
  actor = null,
  fetchDelayMs = 0,
  clientOverrides = {},
  noSupplier = false
} = {}) {
  const win = new Window({ url: 'https://ctv.timestravel.vn/', width: 375, height: 812 });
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

  const rec = {
    fetchCalls: [],
    createCalls: [],
    emailPreviews: [],
    orderDetails: [],
    toasts: [],
    handoffs: []
  };
  const indexEntry = { id: HOTEL_ID, hotelName: 'Hotel Test 5*', stars: 5 };
  const detail = makeHotelDetail();
  let orderSeq = 7;

  const client = {
    async fetchHotelCatalogFull(id) {
      rec.fetchCalls.push(id);
      if (fetchDelayMs) await tick(fetchDelayMs);
      return detail;
    },
    async listSuppliers() {
      return { suppliers: noSupplier ? [] : [makeSupplier()] };
    },
    async searchCustomers() {
      return { customers: [] };
    },
    async createQuickOrder(payload) {
      rec.createCalls.push(payload);
      const code = `TIMESBK${String(orderSeq).padStart(4, '0')}`;
      return {
        order: { orderCode: code, totalReceivable: payload.totalReceivable, remainingReceivable: payload.totalReceivable, actualReceived: 0 },
        items: [{ itemId: 'item_01' }]
      };
    },
    async lookupQuoteByCode(code) {
      return {
        quote: {
          quoteCode: code,
          baseCtvTotal: 7500000,
          clientSellingTotal: 9000000,
          ctvName: 'CTV Mau',
          ctvUid: 'u1',
          ctvProfileCode: 'C0001',
          adults: 2,
          children: 0,
          hotels: [{
            hotelName: 'Hotel Test 5*',
            hotelId: HOTEL_ID,
            fromDate: '2026-06-08',
            toDate: '2026-06-10',
            rooms: [{ roomName: 'Deluxe Garden View', qty: 1 }]
          }]
        }
      };
    },
    ...clientOverrides
  };

  const ctx = {
    doc: win.document,
    client,
    actor: actor || {},
    bootstrap: { actor: actor || {}, config: { activeDataEnv: 'pilot' } },
    state: { hotelDetailCache: new Map(), catalogHotels: [indexEntry], suppliersCache: [] },
    catalogHotels: [indexEntry],
    onToast: (msg, type) => rec.toasts.push({ msg, type }),
    onOpenEmailPreview: (p) => rec.emailPreviews.push(p),
    onOpenOrderDetail: (code) => rec.orderDetails.push(code),
    onHandoffToDetailed: (p) => rec.handoffs.push(p),
    navigate: () => null,
    ensureCatalogHotelsLoaded: async () => [indexEntry],
    getHotelRoomTypes: async () => ({ options: ROOM_OPTIONS, hasCatalogRooms: true, matchedHotelId: HOTEL_ID, loadError: false })
  };

  const baseParams = noSupplier ? {} : {
    supplier: makeSupplier(),
    supplierName: 'Hotel Test 5*',
    supplierCode: 'KS0001',
    checkIn: '2026-06-08',
    checkOut: '2026-06-10',
    bookingDate: '2026-06-01',
    roomLines: [{ roomName: 'Deluxe Garden View', qty: 1 }],
    guestRepName: 'Nguyen Van A'
  };
  const dispose = mod.renderOpsQuickOrderView(host, ctx, { ...baseParams, ...params });

  const q = (sel) => host.querySelector(sel);
  const qa = (sel) => Array.from(host.querySelectorAll(sel));
  const fire = (el, type) => el.dispatchEvent(new win.Event(type, { bubbles: true }));
  const typeInto = (el, value) => {
    el.value = value;
    fire(el, 'input');
  };
  const btnByText = (text, root = host) => Array.from(root.querySelectorAll('button')).find((b) => b.textContent.trim() === text);
  const click = (el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));

  async function cleanup() {
    try { dispose(); } catch (_) { /* ignore */ }
    for (const k of keys) {
      if (prev[k]) Object.defineProperty(globalThis, k, prev[k]);
      else delete globalThis[k];
    }
    try { await win.happyDOM.close(); } catch (_) { /* ignore */ }
  }

  return { win, host, ctx, rec, q, qa, fire, typeInto, btnByText, click, cleanup, dispose };
}

const sellInputOf = (m, idx = 0) => m.qa('[data-field="unitSell"]')[idx];
const netInputOf = (m, idx = 0) => m.qa('[data-field="unitNet"]')[idx];
const breakdownOf = (m, idx = 0) => m.qa('[data-sell-breakdown]')[idx];
const receivableText = (m) => m.q('[data-receivable-value]').textContent.trim();

// ---------------------------------------------------------------------------
// Static hygiene + contract guards
// ---------------------------------------------------------------------------
test('v6.8.20 [QO-S01] Static contracts: no extra-options block, 0 emoji, 0 CDN, required hooks present', () => {
  const src = read(VIEW_REL);
  const strictEmojiRe = /\p{Extended_Pictographic}|[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
  const cdnRe = /fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com/i;
  assert.equal(strictEmojiRe.test(src), false, 'Zero-Emoji');
  assert.equal(cdnRe.test(src), false, 'Zero-CDN');

  for (const gone of ['Tùy chọn bổ sung', 'Phải thu Times (đ)', 'recVndCtrl', 'extraToggle', 'extraBox', 'showExtraOptions', 'Đánh dấu booking GẤP', 'bindVndMoneyInput']) {
    assert.equal(src.includes(gone), false, `must be removed: ${gone}`);
  }
  for (const needle of [
    "from '../../utils/OpsRoomPriceLookup.js'",
    "from '../../utils/ChildAgeBirthdateParser.js'",
    'lookupOpsRoomNightlySellPrice',
    'createLookupSequencer',
    'fetchHotelCatalogFull',
    'manualSellOverride',
    'programBadgeText',
    'Lấy lại giá web theo kỳ mới',
    'Tuổi bé / Ngày sinh',
    'parseChildAgesAndBirthdates',
    'childAgesRaw',
    'childAgesEntries',
    'childAgesPublic',
    // Updated per Thẻ 20 Mục 15.1: ngày đặt gốc bất biến giờ VN GMT+7 + tách ô tham chiếu nhập bù backfillReferenceDate
    'Ngày đặt gốc tham chiếu (nhập bù)',
    'backfillReferenceDate',
    'bookingDate',
    'savedSuccess',
    'fromQuickOrder: true',
    'remainingReceivable',
    'pendingAttach',
    'Dán TIMESBK hoặc tìm đơn',
    'Tìm bằng tên khách hoặc khách sạn',
    'Đã có đơn, gắn mã sau',
    'Sao chép',
    'Mở chi tiết',
    'Tạo đơn mới',
    'createPartnerPanel',
    'cpDupSlot',
    'drpInstance.getRange'
  ]) {
    assert.ok(src.includes(needle), `missing contract: ${needle}`);
  }
});

// ---------------------------------------------------------------------------
// #2 pure CTV sell autofill
// ---------------------------------------------------------------------------
test('v6.8.20 [QO-2a] #2 Uniform nights: auto-fills pure CTV sell/night (not NET), badge, breakdown, total; manual edit updates instantly', async () => {
  const m = await mountView();
  try {
    await waitFor(() => sellInputOf(m).value === '2.000.000', { label: 'autofill 2.000.000' });
    assert.deepEqual(m.rec.fetchCalls, [HOTEL_ID], 'index has no programs -> full catalog fetched exactly once');

    const badge = m.q('[data-sell-badge]');
    assert.equal(badge.hidden, false);
    assert.match(badge.textContent, /Chương trình: BANG GIA 2026 NOI DIA/);
    assert.match(breakdownOf(m).textContent, /2\.000\.000đ\/đêm × 1 phòng × 2 đêm = 4\.000\.000đ/);
    assert.equal(receivableText(m), '4.000.000đ');

    const net = netInputOf(m);
    assert.equal(net.value, '', 'NET stays independent (never filled from sell price)');
    assert.equal(net.placeholder, 'Chờ NET');

    // Manual edit -> instant recompute of line total & receivable, flagged as manual override
    m.typeInto(sellInputOf(m), '1500000');
    assert.match(breakdownOf(m).textContent, /1\.500\.000đ\/đêm × 1 phòng × 2 đêm = 3\.000\.000đ/);
    assert.equal(receivableText(m), '3.000.000đ');
    assert.match(m.q('[data-sell-badge]').textContent, /sửa tay/);
    assert.equal(netInputOf(m).value, '');

    // Payload carries final values
    m.typeInto(m.q('[data-field="guestRepName"]'), 'Khach Test');
    await m.btnByText('Lưu đơn').dispatchEvent(new m.win.MouseEvent('click', { bubbles: true }));
    await waitFor(() => m.rec.createCalls.length === 1, { label: 'createQuickOrder' });
    const p = m.rec.createCalls[0];
    assert.equal(p.totalReceivable, 3000000);
    assert.equal(p.item.roomLines[0].unitSell, 1500000);
    assert.equal(p.item.roomLines[0].manualSellOverride, true);
    assert.equal(p.item.roomLines[0].sellSource, 'manual');
    assert.equal(p.item.roomLines[0].unitNet, null);
    assert.equal(p.item.roomLines[0].netStatus, 'missing');
  } finally {
    await m.cleanup();
  }
});

test('v6.8.20 [QO-2b] #2 Variable nightly rates show per-night groups with line total; missing nights say "Chưa có giá" and never 0đ', async () => {
  const m = await mountView({ params: { checkIn: '2026-06-11', checkOut: '2026-06-13', roomLines: [{ roomName: 'Deluxe Garden View', qty: 2 }] } });
  try {
    await waitFor(() => /Tổng:/.test(breakdownOf(m).textContent), { label: 'variable breakdown' });
    const txt = breakdownOf(m).textContent;
    assert.match(txt, /11\/06: 2\.000\.000đ\/đêm|Đêm 11\/06: 2\.000\.000đ\/đêm/);
    assert.match(txt, /12\/06: 2\.600\.000đ\/đêm|Đêm 12\/06: 2\.600\.000đ\/đêm/);
    assert.match(txt, /Tổng: 9\.200\.000đ \(2 phòng\)/);
    assert.equal(sellInputOf(m).value, '', 'variable rate: no single price forced into the box');
    assert.match(sellInputOf(m).placeholder, /từng đêm/);
    assert.equal(receivableText(m), '9.200.000đ');
  } finally {
    await m.cleanup();
  }

  const miss = await mountView({ params: { checkIn: '2026-06-30', checkOut: '2026-07-02' } });
  try {
    await waitFor(() => /Chưa có giá/.test(breakdownOf(miss).textContent), { label: 'missing nights' });
    assert.equal(sellInputOf(miss).value, '', 'never auto-fill 0đ');
    assert.equal(/0đ/.test(sellInputOf(miss).value), false);
    assert.match(miss.q('[data-sell-line-total]').textContent, /Chưa có giá/);
    assert.equal(receivableText(miss), 'Chưa đủ giá', 'incomplete total must not look complete');
    assert.equal(/(^|[^\d.])0đ/.test(receivableText(miss)), false);
  } finally {
    await miss.cleanup();
  }
});

test('v6.8.20 [QO-2c] #2 Manual price is kept when room/date context changes: stale notice + optional "Lấy lại giá web theo kỳ mới"', async () => {
  const m = await mountView();
  try {
    await waitFor(() => sellInputOf(m).value === '2.000.000');
    m.typeInto(sellInputOf(m), '1800000');
    assert.equal(m.q('[data-sell-stale]').hidden, true);

    // Change room class -> manual price kept, notice shown immediately
    const roomInput = m.q('[data-field="roomTypeSelect"]');
    assert.ok(roomInput, 'catalog room picker present');
    m.typeInto(roomInput, 'Superior Garden View');
    const stale = m.q('[data-sell-stale]');
    assert.equal(stale.hidden, false);
    assert.match(stale.textContent, /Đang giữ giá bán cũ 1\.800\.000đ\/đêm/);
    await tick(400);
    assert.equal(sellInputOf(m).value, '1800000', 'manual text never overwritten by a web price');
    assert.match(m.q('[data-sell-stale]').textContent, /1\.800\.000đ\/đêm/);

    // Explicit re-fetch
    const refetch = m.btnByText('Lấy lại giá web theo kỳ mới');
    assert.ok(refetch);
    m.click(refetch);
    await waitFor(() => sellInputOf(m).value === '1.200.000', { label: 'refetched web price' });
    assert.equal(m.q('[data-sell-stale]').hidden, true);
    assert.match(breakdownOf(m).textContent, /1\.200\.000đ\/đêm × 1 phòng × 2 đêm = 2\.400\.000đ/);
    assert.equal(netInputOf(m).value, '');
  } finally {
    await m.cleanup();
  }
});

test('v6.8.20 [QO-2d] #2 lookupSeq anti-race: rapid room changes while the catalog is loading keep only the latest result', async () => {
  const m = await mountView({ fetchDelayMs: 120 });
  try {
    const roomInput = m.q('[data-field="roomTypeSelect"]');
    m.typeInto(roomInput, 'Superior Garden View');
    await tick(250);
    m.typeInto(roomInput, 'Deluxe Garden View');
    await tick(250);
    m.typeInto(roomInput, 'Superior Garden View');
    await waitFor(() => /1\.200\.000đ\/đêm/.test(breakdownOf(m).textContent), { timeout: 4000, label: 'latest room wins' });
    await tick(500);
    assert.equal(sellInputOf(m).value, '1.200.000');
    assert.equal(receivableText(m), '2.400.000đ');
    assert.equal(m.rec.fetchCalls.length <= 1 || m.rec.fetchCalls.every((id) => id === HOTEL_ID), true);
  } finally {
    await m.cleanup();
  }
});

test('v6.8.20 [QO-2e] #2 Opening from a BG quote keeps the quoted sell price and total (no web overwrite)', async () => {
  const m = await mountView({
    params: {
      sourceQuoteCode: 'BG000009',
      quotedBaseCtvTotal: 7500000,
      roomLines: [{ roomName: 'Deluxe Garden View', qty: 1, unitSell: 3500000 }]
    }
  });
  try {
    await tick(500);
    assert.equal(sellInputOf(m).value, '3.500.000');
    assert.equal(receivableText(m), '7.500.000đ');
    assert.match(m.q('[data-sell-badge]').textContent, /BG000009/);
    assert.equal(m.rec.fetchCalls.length, 0, 'locked quote price must not trigger web lookup');
    m.typeInto(m.q('[data-field="guestRepName"]'), 'Khach BG');
    m.click(m.btnByText('Lưu đơn'));
    await waitFor(() => m.rec.createCalls.length === 1);
    assert.equal(m.rec.createCalls[0].totalReceivable, 7500000, 'totalReceivable preserved from BG');
    assert.equal(m.rec.createCalls[0].sourceQuoteCode, 'BG000009');
  } finally {
    await m.cleanup();
  }
});

test('v6.8.20 [QO-2f] #2/#9 Pasting a BG code loads the quote total into the payload without any extra-options block', async () => {
  const m = await mountView({ noSupplier: false, params: { roomLines: [{ roomName: '', qty: 1 }], checkIn: '2026-06-08', checkOut: '2026-06-10' } });
  try {
    m.typeInto(m.q('[data-field="quoteCodeInput"]'), 'bg000123');
    m.click(m.q('[data-action="lookup-quote-code"]'));
    await waitFor(() => receivableText(m) === '7.500.000đ', { label: 'BG total' });
    assert.equal(m.q('[data-field="totalReceivable"]'), null, 'no manual receivable input exists');
    m.typeInto(m.q('[data-field="guestRepName"]'), 'Khach Quote');
    m.click(m.btnByText('Lưu đơn'));
    await waitFor(() => m.rec.createCalls.length === 1);
    assert.equal(m.rec.createCalls[0].totalReceivable, 7500000);
    assert.equal(m.rec.createCalls[0].sourceQuoteCode, 'BG000123');
  } finally {
    await m.cleanup();
  }
});

// ---------------------------------------------------------------------------
// #4 Tuoi be / Ngay sinh
// ---------------------------------------------------------------------------
test('v6.8.20 [QO-4a] #4 One shared "Tuổi bé / Ngày sinh" box: shows only when children > 0, clears at 0, never rewrites typed text', async () => {
  const m = await mountView();
  try {
    const box = m.q('[data-child-ages-box]');
    assert.equal(box.hidden, true);
    const childrenQty = m.q('[data-qty-field="children"]');
    m.typeInto(childrenQty, '2');
    assert.equal(box.hidden, false);
    assert.equal(box.querySelector('label').textContent, 'Tuổi bé / Ngày sinh');
    const inp = m.q('[data-field="childAgesRaw"]');
    assert.match(inp.placeholder, /4, 8/);
    m.typeInto(inp, '4, 2-2-22');
    m.fire(inp, 'blur');
    assert.equal(inp.value, '4, 2-2-22', 'raw string untouched');
    assert.equal(m.q('[data-child-ages-error]').hidden, true);
    assert.match(m.q('[data-child-ages-hint]').textContent, /Trẻ em: 2 bé \(4 tuổi và ngày sinh: 2-2-22\)/);

    m.typeInto(childrenQty, '0');
    assert.equal(box.hidden, true);
    assert.equal(inp.value, '', 'cleared when children = 0');
  } finally {
    await m.cleanup();
  }
});

test('v6.8.20 [QO-4b] #4 Errors surface red inline and block save; valid input reaches payload (raw/entries/text/public) and recalculates on check-in', async () => {
  const m = await mountView({ params: { children: 2 } });
  try {
    const inp = m.q('[data-field="childAgesRaw"]');
    const err = m.q('[data-child-ages-error]');

    for (const bad of ['31/02/2022', '01/01/35', '01/01/05', '18, 4', '4']) {
      m.typeInto(inp, bad);
      assert.equal(err.hidden, false, `error visible for ${bad}`);
      assert.equal(inp.getAttribute('aria-invalid'), 'true');
      assert.ok(err.textContent.length > 5);
    }
    m.typeInto(inp, '4');
    m.click(m.btnByText('Lưu đơn'));
    await tick(150);
    assert.equal(m.rec.createCalls.length, 0, 'invalid child ages block saving');
    assert.equal(m.q('.ops-alert-red').hidden, false);

    m.typeInto(inp, '4, 2-2-22');
    assert.equal(err.hidden, true);
    assert.equal(inp.hasAttribute('aria-invalid'), false);
    m.click(m.btnByText('Lưu đơn'));
    await waitFor(() => m.rec.createCalls.length === 1);
    const item = m.rec.createCalls[0].item;
    assert.equal(item.childAgesRaw, '4, 2-2-22');
    assert.equal(item.childAgesEntries.length, 2);
    assert.equal(item.childAgesText, '4,4', 'check-in 2026-06-08: born 2022-02-02 -> already 4, plus typed age 4');
    assert.deepEqual(item.childAgesPublic, [4, 4]);
    assert.equal(JSON.stringify(item.childAgesPublic).includes('2022'), false, 'public ages carry no birthdate');
  } finally {
    await m.cleanup();
  }

  // Same raw text, earlier check-in -> age recalculated, string untouched
  const early = await mountView({ params: { children: 2, checkIn: '2026-02-01', checkOut: '2026-02-03', bookingDate: '2026-01-15', childAgesRaw: '4, 2-2-22' } });
  try {
    assert.equal(early.q('[data-field="childAgesRaw"]').value, '4, 2-2-22');
    early.click(early.btnByText('Lưu đơn'));
    await waitFor(() => early.rec.createCalls.length === 1);
    assert.deepEqual(early.rec.createCalls[0].item.childAgesPublic, [4, 3]);
    assert.equal(early.rec.createCalls[0].item.childAgesRaw, '4, 2-2-22');
  } finally {
    await early.cleanup();
  }
});

// ---------------------------------------------------------------------------
// #6* bookingDate (Updated per Thẻ 20 Mục 15.1: immutable VN GMT+7 bookingDate + optional backfillReferenceDate)
// ---------------------------------------------------------------------------
test('v6.8.20 [QO-6] #6* bookingDate is immutable (VN GMT+7, no Chỉnh button); optional backfillReferenceDate is separate', async () => {
  const m = await mountView({ params: { bookingDate: undefined } });
  try {
    // Updated per Thẻ 20 Mục 15.1: không còn nút Chỉnh sửa ngày đặt gốc, tách riêng ô backfillReferenceDate
    assert.equal(m.q('[data-action="toggle-booking-date-edit"]'), null);
    assert.equal(m.q('[data-field="bookingDate"]'), null);
    const display = m.q('[data-booking-date-display]');
    assert.ok(display && /GMT\+7/.test(display.textContent));
    const bfInp = m.q('[data-field="backfillReferenceDate"]');
    assert.ok(bfInp);
    assert.equal(bfInp.type, 'date');
    assert.equal(m.q('[data-backfill-reference-box] label').textContent, 'Ngày đặt gốc tham chiếu (nhập bù)');
    m.typeInto(bfInp, '2026-06-01');
    m.click(m.btnByText('Lưu đơn'));
    await waitFor(() => m.rec.createCalls.length === 1);
    assert.equal(m.rec.createCalls[0].bookingDate, vnToday());
    assert.equal(m.rec.createCalls[0].backfillReferenceDate, '2026-06-01');
  } finally {
    await m.cleanup();
  }

  const d = await mountView({ params: { bookingDate: undefined } });
  try {
    d.click(d.btnByText('Lưu đơn'));
    await waitFor(() => d.rec.createCalls.length === 1);
    assert.equal(d.rec.createCalls[0].bookingDate, vnToday());
    assert.equal(d.rec.createCalls[0].backfillReferenceDate, undefined);
  } finally {
    await d.cleanup();
  }
});

// ---------------------------------------------------------------------------
// #7 internal code area, read-only banner, savedSuccess
// ---------------------------------------------------------------------------
test('v6.8.20 [QO-7a] #7 Read-only banner sits at the very top of the block with the reason; actions stay locked', async () => {
  const ro = await mountView({ actor: { pilotPersonaActive: 'accountant', isPilotPersonaReadOnly: true } });
  try {
    const card = ro.q('.ops-card');
    const first = card.firstElementChild;
    assert.equal(first.getAttribute('data-readonly-banner'), 'true');
    assert.equal(first.hidden, false);
    assert.match(first.textContent, /chế độ xem thử vai trò/i);
    assert.match(first.textContent, /chỉ đọc/);
    assert.equal(ro.btnByText('Lưu đơn').disabled, true);
    assert.equal(ro.btnByText('Tạo đơn & soạn email').disabled, true);
  } finally {
    await ro.cleanup();
  }

  const rw = await mountView();
  try {
    assert.equal(rw.q('[data-readonly-banner]').hidden, true);
    assert.equal(rw.btnByText('Lưu đơn').disabled, false);
  } finally {
    await rw.cleanup();
  }
});

test('v6.8.20 [QO-7b] #7 Mobile keeps 2 separate rows: Mã nội bộ (placeholder/help/checkbox label) and Dán mã báo giá + Lấy báo giá', async () => {
  const m = await mountView();
  try {
    const top = m.q('[data-existing-order-box]');
    const quoteRow = m.q('[data-internal-row="quote"]');
    assert.ok(top && quoteRow);
    assert.equal(top.contains(quoteRow), false, 'rows are separate');

    assert.equal(top.querySelector('label.ops-label').textContent, 'Mã nội bộ');
    const inp = top.querySelector('[data-field="existingOrderLookup"]');
    assert.equal(inp.placeholder, 'Dán TIMESBK hoặc tìm đơn');
    assert.equal(top.querySelector('[data-existing-help]').textContent, 'Tìm bằng tên khách hoặc khách sạn');

    const lbl = top.querySelector('[data-attach-later-label]');
    assert.ok(lbl.textContent.includes('Đã có đơn, gắn mã sau'));
    const chk = lbl.querySelector('input[type="checkbox"]');
    assert.ok(chk, 'checkbox lives inside its label (tap on box or text)');
    assert.equal(lbl.style.minHeight, '44px');
    assert.equal(lbl.style.width, '100%');
    chk.checked = true;
    m.fire(chk, 'change');
    assert.equal(m.q('form').getAttribute('data-link-mode'), 'C');

    assert.equal(quoteRow.querySelector('label').textContent, 'Dán mã báo giá');
    assert.equal(quoteRow.querySelector('[data-action="lookup-quote-code"]').textContent, 'Lấy báo giá');
    assert.equal(quoteRow.style.flexWrap, 'nowrap');
  } finally {
    await m.cleanup();
  }
});

test('v6.8.20 [QO-7c] #7 savedSuccess shows TIMESBK code at the Mã nội bộ spot with 3 buttons; idempotencyKey frozen until "Tạo đơn mới"', async () => {
  const m = await mountView();
  const clipboardWrites = [];
  const navDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'navigator', {
      value: { clipboard: { writeText: async (t) => { clipboardWrites.push(t); } } },
      configurable: true,
      writable: true
    });
    const box = m.q('[data-saved-success]');
    assert.equal(box.hidden, true);

    m.click(m.btnByText('Lưu đơn'));
    await waitFor(() => m.rec.createCalls.length === 1);
    await waitFor(() => box.hidden === false);
    const code = m.q('[data-saved-order-code]');
    assert.match(code.textContent, /^TIMESBK\d{4}$/);
    assert.equal(m.q('[data-existing-order-box]').contains(box), true, 'shown at the Mã nội bộ position');
    assert.equal(m.rec.orderDetails.length, 0, 'stays on the form instead of navigating away');

    const labels = Array.from(box.querySelectorAll('button')).map((b) => b.textContent.trim());
    assert.deepEqual(labels, ['Sao chép', 'Mở chi tiết', 'Tạo đơn mới']);

    // Copy + open
    m.click(m.btnByText('Sao chép', box));
    await waitFor(() => clipboardWrites.length === 1);
    assert.equal(clipboardWrites[0], code.textContent);
    m.click(m.btnByText('Mở chi tiết', box));
    assert.deepEqual(m.rec.orderDetails, [code.textContent]);

    // Editing + saving again keeps the SAME idempotencyKey (no duplicate order)
    m.typeInto(m.q('[data-field="guestRepName"]'), 'Doi ten sau khi luu');
    m.click(m.btnByText('Lưu đơn'));
    await waitFor(() => m.rec.createCalls.length === 2);
    assert.equal(m.rec.createCalls[1].idempotencyKey, m.rec.createCalls[0].idempotencyKey);

    // New order -> fresh form, fresh key
    m.click(m.btnByText('Tạo đơn mới', box));
    await waitFor(() => m.q('[data-saved-success]').hidden === true);
    assert.equal(m.q('[data-field="guestRepName"]').value, '');
    m.typeInto(m.q('[data-field="guestRepName"]'), 'Khach moi');
    // fill supplier-less form minimal: supplier + dates come from picker/DRP defaults
    assert.equal(m.rec.createCalls.length, 2);
  } finally {
    if (navDesc) Object.defineProperty(globalThis, 'navigator', navDesc);
    else delete globalThis.navigator;
    await m.cleanup();
  }
});

// ---------------------------------------------------------------------------
// #8 inline CTV panel
// ---------------------------------------------------------------------------
test('v6.8.20 [QO-8] #8 "Tạo mới CTV tại chỗ" panel is a full-width block under the phone/CTV row; stacked rows; Close keeps order data; duplicate phone suggests existing profile', async () => {
  const existing = { customerId: 'c_exist', profileCode: 'C0099', customerType: 'CTV', ctvName: 'CTV Cu', phone: '0901234567' };
  const m = await mountView({
    clientOverrides: {
      async createCustomer() {
        throw Object.assign(new Error('Trùng SĐT'), { status: 409, payload: { error: 'DUPLICATE_PHONE_REVIEW', existingCustomers: [existing] } });
      }
    }
  });
  try {
    const sel = m.q('[data-field="customerType"]');
    sel.value = 'CTV';
    m.fire(sel, 'change');
    const panel = m.q('[data-partner-create-panel]');
    const phoneRow = panel.previousElementSibling;
    assert.ok(phoneRow.querySelector('[data-field="guestPhone"]') && phoneRow.querySelector('[data-field="ctvName"]'), 'panel is directly under the phone/CTV row');
    assert.equal(m.q('[data-field="ctvName"]').closest('[data-partner-create-panel]'), null, 'not squeezed inside the CTV half-column');
    assert.equal(panel.style.width, '100%');
    assert.equal(panel.style.gridColumn, '1 / -1');

    m.typeInto(m.q('[data-field="guestRepName"]'), 'Khach giu nguyen');
    m.click(m.q('[data-action="quick-create-partner"]'));
    assert.equal(panel.hidden, false);

    const stack = panel.querySelector('[data-partner-create-fields]');
    assert.equal(stack.style.flexDirection, 'column');
    const labels = Array.from(stack.querySelectorAll('label')).map((l) => l.textContent.trim());
    assert.deepEqual(labels, ['Tên CTV', 'Số điện thoại', 'Email (tùy chọn)']);
    const save = panel.querySelector('[data-action="save-new-partner"]');
    assert.equal(save.textContent, 'Lưu & gắn vào đơn');
    assert.equal(save.style.width, '100%');
    assert.match(panel.querySelector('span').textContent, /Tạo mới CTV tại chỗ/);

    m.typeInto(m.q('[data-field="newPartnerName"]'), 'CTV Moi');
    m.typeInto(m.q('[data-field="newPartnerPhone"]'), '0901234567');
    m.click(save);
    const dup = m.q('[data-duplicate-phone-review]');
    await waitFor(() => dup.hidden === false, { label: 'dup suggestion' });
    const use = dup.querySelector('[data-action="use-existing-partner"]');
    assert.ok(use);
    m.click(use);
    assert.equal(panel.hidden, true);
    assert.match(m.q('[data-field="ctvName"]').value, /CTV Cu/);

    // Close keeps already typed order data
    m.click(m.q('[data-action="quick-create-partner"]'));
    assert.equal(panel.hidden, false);
    m.click(m.btnByText('Đóng', panel));
    assert.equal(panel.hidden, true);
    assert.equal(m.q('[data-field="guestRepName"]').value, 'Khach giu nguyen');
  } finally {
    await m.cleanup();
  }
});

// ---------------------------------------------------------------------------
// #9 + #10
// ---------------------------------------------------------------------------
test('v6.8.20 [QO-9] #9 Extra-options block is gone from the DOM; non-hotel tabs keep a plain total input', async () => {
  const m = await mountView();
  try {
    const html = m.host.innerHTML;
    for (const gone of ['Tùy chọn bổ sung', 'Phải thu Times (đ)', 'Đánh dấu booking GẤP', 'Mã sẵn có']) {
      assert.equal(html.includes(gone), false, `DOM must not contain: ${gone}`);
    }
    assert.equal(m.q('[data-field="totalReceivable"]'), null);
    assert.equal(m.q('[data-non-hotel-sell-box]').hidden, true);

    const tourTab = m.q('[data-order-type="TOUR_GROUP"]');
    m.click(tourTab);
    const nh = m.q('[data-non-hotel-sell-box]');
    assert.equal(nh.hidden, false);
    m.typeInto(nh.querySelector('input'), '12000000');
    assert.equal(receivableText(m), '12.000.000đ');
  } finally {
    await m.cleanup();
  }
});

test('v6.8.20 [QO-10] #10 "Tạo đơn & soạn email" hands off fromQuickOrder + saved order info to the email preview', async () => {
  const m = await mountView();
  try {
    await waitFor(() => receivableText(m) === '4.000.000đ');
    m.click(m.btnByText('Tạo đơn & soạn email'));
    await waitFor(() => m.rec.emailPreviews.length === 1, { label: 'email preview' });
    const p = m.rec.emailPreviews[0];
    assert.equal(p.fromQuickOrder, true);
    assert.match(p.orderCode, /^TIMESBK\d{4}$/);
    assert.equal(p.pendingAttach, false);
    assert.equal(p.totalReceivable, 4000000);
    assert.equal(p.remainingReceivable, 4000000);
    assert.equal(p.returnTo, 'order-detail');
    assert.equal(m.rec.createCalls[0].totalReceivable, 4000000);
    assert.equal(m.q('[data-qr-jump], [data-action="jump-to-qr"]'), null, 'no QR jump button at the top of the screen');
  } finally {
    await m.cleanup();
  }
});
