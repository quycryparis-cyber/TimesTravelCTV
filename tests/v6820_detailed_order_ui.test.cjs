'use strict';

/**
 * v6.8.20 BATCH2 (The 17) - w1-detail-order
 *  #2  Auto-fill pure CTV nightly sell price on OpsDetailedOrderView
 *  #4  Shared "Tuoi be / Ngay sinh" input on OpsDetailedOrderView + OpsOrderDetailView
 *  #6* bookingDate ("Ngay dat booking") - default today (VN) on create, NEVER back-filled on legacy orders
 *  #10 Payment QR keeps the remaining-receivable ceiling (allowOverRemaining: false)
 */

const test = require('node:test');
const { afterEach } = test;
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { resolveRepo, repoFileUrl, loadHappyDom } = require('./_portable.cjs');

const { Window } = loadHappyDom();

const read = (rel) => fs.readFileSync(resolveRepo(rel), 'utf8');
const importEsm = (...parts) => import(repoFileUrl(...parts));

const DETAILED_PATH = 'src/views/ops/OpsDetailedOrderView.js';
const DETAIL_PATH = 'src/views/ops/OpsOrderDetailView.js';

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F2FF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/u;
const CDN_RE = /https?:\/\/(?:cdn\.|unpkg\.com|cdnjs\.|fonts\.googleapis|ajax\.googleapis|code\.jquery|stackpath|maxcdn|cdn\.jsdelivr)/i;

function vnTodayIso() {
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
}

const liveEnvs = [];
const liveDestroyers = [];

function makeEnv() {
  const win = new Window({ url: 'https://ctv.timestravel.vn/' });
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const env = { win, doc, host };
  liveEnvs.push(env);
  return env;
}

// always release happy-dom timers, even when an assertion fails mid-test
afterEach(async () => {
  while (liveDestroyers.length) {
    try {
      const d = liveDestroyers.pop();
      if (typeof d === 'function') d(); else if (d && typeof d.destroy === 'function') d.destroy();
    } catch (_) {}
  }
  while (liveEnvs.length) {
    const e = liveEnvs.pop();
    try { await e.win.happyDOM.close(); } catch (_) {}
  }
});

const settle = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));
const fire = (win, el, type) => el.dispatchEvent(new win.Event(type, { bubbles: true, cancelable: true }));
function typeInto(win, el, value) {
  el.value = value;
  fire(win, el, 'input');
}

const mkRate = (amount, from, to) => ({
  amount,
  colLabel: `${from} - ${to}`,
  period: { periods: [{ from, to }], blackouts: [], weekdayCodes: [] }
});

function makeHotelDetail() {
  return {
    id: 'h1',
    hotelName: 'Hotel One',
    status: 'PUBLISHED',
    programs: [{
      title: 'TOP ACCOUNT 2027',
      kind: 'top_account',
      prices: [{
        rows: [
          { room: 'Deluxe Bay View', occupancy: '2 NL', rates: [mkRate(3000000, '2027-01-01', '2027-01-10'), mkRate(3500000, '2027-01-11', '2027-01-31')] },
          { room: 'Suite Ocean', occupancy: '2 NL', rates: [mkRate(5000000, '2027-01-01', '2027-01-31')] }
        ]
      }]
    }]
  };
}

function makeDetailedCtx(doc, { fetchDelayMs = 0, captured = {} } = {}) {
  const detail = makeHotelDetail();
  captured.fetchCount = 0;
  captured.created = [];
  return {
    doc,
    actor: { isSuperAdmin: true, email: 'sales@timestravel.vn' },
    state: { suppliersCache: [] },
    client: {
      fetchHotelCatalogFull: async (id) => {
        captured.fetchCount += 1;
        if (fetchDelayMs) await settle(fetchDelayMs);
        return String(id) === 'h1' ? detail : null;
      },
      createDetailedOrder: async (payload) => {
        captured.created.push(payload);
        return { orderCode: 'KLV2701-0001', items: [] };
      },
      listSuppliers: async () => ({ suppliers: [] })
    },
    getHotelRoomTypes: async () => ({
      options: ['Deluxe Bay View', 'Suite Ocean'],
      hasCatalogRooms: true,
      matchedHotelId: 'h1',
      loadError: false
    }),
    onToast: () => {},
    navigate: () => {}
  };
}

function baseItem(over = {}) {
  return {
    serviceType: 'hotel',
    supplierCode: 'KS0001',
    supplierName: 'Hotel One',
    facilityId: 'h1',
    checkIn: '2027-01-09',
    checkOut: '2027-01-13',
    adults: 2,
    children: 0,
    roomLines: [{ roomName: 'Deluxe Bay View', qty: 2 }],
    expanded: true,
    ...over
  };
}

async function mountDetailed(env, ctx, params = {}) {
  const mod = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const handle = mod.renderOpsDetailedOrderView(env.host, ctx, {
    guestRepName: 'Khach Test',
    items: [baseItem()],
    ...params
  });
  liveDestroyers.push(handle);
  await settle(80);
  return handle;
}

function metricVal(host, label) {
  for (const cell of host.querySelectorAll('.ops-do-metric-cell')) {
    const lbl = cell.querySelector('.ops-do-metric-lbl');
    if (lbl && lbl.textContent.trim() === label) return cell.querySelector('.ops-do-metric-val').textContent.trim();
  }
  return null;
}

// ---------------------------------------------------------------------------
// #2 Auto-fill CTV nightly price
// ---------------------------------------------------------------------------

test('v6.8.20 w1 [#2-a] variable nightly rates: shows per-night groups + program badge and sums each night x rooms; NET stays independent', async () => {
  const env = makeEnv();
  const ctx = makeDetailedCtx(env.doc);
  const handle = await mountDetailed(env, ctx);

  const sellInput = env.host.querySelector('[data-field="unitSell"]');
  // avg of (2 x 3.0M + 2 x 3.5M) / 4 nights = 3.25M per night
  assert.equal(sellInput.value, '3.250.000');
  const note = env.host.querySelector('[data-room-price-note]');
  assert.equal(note.hidden, false);
  assert.match(note.querySelector('[data-program-badge]').textContent, /TOP ACCOUNT 2027/);
  const segs = [...note.querySelectorAll('[data-price-segment]')].map((e) => e.textContent);
  assert.equal(segs.length, 2);
  assert.match(segs[0], /3\.000\.000/);
  assert.match(segs[1], /3\.500\.000/);
  // 2 rooms x (2 x 3.0M + 2 x 3.5M) = 26.000.000
  assert.equal(metricVal(env.host, 'Giá bán'), '26.000.000đ');
  assert.match(note.textContent, /26\.000\.000/);

  const netInput = env.host.querySelector('[data-field="unitNet"]');
  assert.equal(netInput.value, '');
  assert.equal(netInput.placeholder, 'Chờ NET');
  assert.equal(metricVal(env.host, 'NET'), 'Chờ NET');

  handle.destroy();
  await env.win.happyDOM.close();
});

test('v6.8.20 w1 [#2-b] uniform rate fills unit sell and a missing night shows "Chua co gia" (never 0d, never a partial total as complete)', async () => {
  const env = makeEnv();
  const ctx = makeDetailedCtx(env.doc);
  const handle = await mountDetailed(env, ctx, {
    items: [baseItem({
      checkIn: '2027-01-05',
      checkOut: '2027-01-07',
      roomLines: [{ roomName: 'Suite Ocean', qty: 1 }, { roomName: 'Deluxe Bay View', qty: 1 }]
    })]
  });
  const sells = [...env.host.querySelectorAll('[data-field="unitSell"]')].map((i) => i.value);
  // multiple room types are priced independently, line by line
  assert.deepEqual(sells, ['5.000.000', '3.000.000']);
  assert.equal(metricVal(env.host, 'Giá bán'), '16.000.000đ');
  handle.destroy();

  const env2 = makeEnv();
  const ctx2 = makeDetailedCtx(env2.doc);
  const handle2 = await mountDetailed(env2, ctx2, {
    items: [baseItem({ checkIn: '2027-01-30', checkOut: '2027-02-02' })]
  });
  assert.equal(env2.host.querySelector('[data-field="unitSell"]').value, '');
  assert.equal(metricVal(env2.host, 'Giá bán'), 'Chưa có giá');
  const note = env2.host.querySelector('[data-room-price-note]');
  assert.match(note.textContent, /Chưa có giá/);
  assert.ok(note.querySelector('[data-price-missing]'));
  const totalRows = env2.host.textContent;
  assert.match(totalRows, /thiếu giá/);
  assert.equal(/0đ\s*\(thiếu giá\)/.test(totalRows) && !/Chưa có giá/.test(totalRows), false);
  handle2.destroy();
  await env.win.happyDOM.close();
  await env2.win.happyDOM.close();
});

test('v6.8.20 w1 [#2-c] manual sell edit is kept on room change; "Lay lai gia web theo ky moi" re-fetches web price; clearing the cell returns to auto', async () => {
  const env = makeEnv();
  const ctx = makeDetailedCtx(env.doc);
  const handle = await mountDetailed(env, ctx, {
    items: [baseItem({ checkIn: '2027-01-05', checkOut: '2027-01-07' })]
  });
  const sellInput = () => env.host.querySelector('[data-field="unitSell"]');
  assert.equal(sellInput().value, '3.000.000');

  typeInto(env.win, sellInput(), '2.900.000');
  await settle();
  assert.equal(sellInput().value, '2.900.000');
  assert.match(env.host.querySelector('[data-room-price-note]').textContent, /đã sửa tay/);

  // switch room type via catalog dropdown -> keep manual price + show notice + reload button
  const roomInput = env.host.querySelector('[data-field="roomTypeSelect"]');
  fire(env.win, roomInput, 'focus');
  const opt = [...env.host.querySelectorAll('.ops-combo-item')].find((b) => b.textContent === 'Suite Ocean');
  assert.ok(opt, 'Suite Ocean option exists');
  fire(env.win, opt, 'mousedown');
  await settle();
  assert.equal(sellInput().value, '2.900.000');
  const note = env.host.querySelector('[data-room-price-note]');
  assert.ok(note.querySelector('[data-price-note="kept-old"]'));
  const reloadBtn = note.querySelector('[data-action="reload-web-price"]');
  assert.ok(reloadBtn);
  assert.equal(reloadBtn.textContent, 'Lấy lại giá web theo kỳ mới');

  reloadBtn.click();
  await settle();
  assert.equal(sellInput().value, '5.000.000');
  assert.equal(env.host.querySelector('[data-room-price-note] [data-price-note="kept-old"]'), null);
  assert.match(env.host.querySelector('[data-room-price-note] [data-program-badge]').textContent, /TOP ACCOUNT 2027/);

  // manual again, then clear -> back to automatic web price
  typeInto(env.win, sellInput(), '4.100.000');
  await settle();
  typeInto(env.win, sellInput(), '');
  await settle(80);
  assert.equal(sellInput().value, '5.000.000');

  handle.destroy();
  await env.win.happyDOM.close();
});

test('v6.8.20 w1 [#2-d] BG quote sell price is kept (no overwrite); each room line has its own race-safe sequencer (stale lookups discarded)', async () => {
  const env = makeEnv();
  const ctx = makeDetailedCtx(env.doc);
  const handle = await mountDetailed(env, ctx, {
    items: [baseItem({ checkIn: '2027-01-05', checkOut: '2027-01-07', roomLines: [{ roomName: 'Deluxe Bay View', qty: 1, unitSell: 4200000 }] })]
  });
  const sellInput = () => env.host.querySelector('[data-field="unitSell"]');
  assert.equal(sellInput().value, '4.200.000');
  assert.match(env.host.querySelector('[data-room-price-note]').textContent, /báo giá/);
  assert.equal(env.host.querySelector('[data-room-price-note] [data-program-badge]'), null);
  handle.destroy();

  // race: pick "Suite Ocean" then immediately "Deluxe Bay View" - only the latest lookup may land
  const env2 = makeEnv();
  const ctx2 = makeDetailedCtx(env2.doc, { fetchDelayMs: 0 });
  const h2 = await mountDetailed(env2, ctx2, {
    items: [baseItem({ checkIn: '2027-01-05', checkOut: '2027-01-07', roomLines: [{ roomName: '', qty: 1 }] })]
  });
  const sell2 = () => env2.host.querySelector('[data-field="unitSell"]');
  const roomInput = env2.host.querySelector('[data-field="roomTypeSelect"]');
  fire(env2.win, roomInput, 'focus');
  const pick = (name) => fire(env2.win, [...env2.host.querySelectorAll('.ops-combo-item')].find((b) => b.textContent === name), 'mousedown');
  pick('Suite Ocean');
  pick('Deluxe Bay View');
  await settle(80);
  assert.equal(sell2().value, '3.000.000');
  h2.destroy();

  const src = read(DETAILED_PATH);
  assert.match(src, /lookupSeq:\s*createLookupSequencer\(\)/);
  assert.match(src, /rm\.lookupSeq\.isCurrent\(token\)/);
  assert.match(src, /lookupOpsRoomNightlySellPrice\(pack\.detail/);
  assert.match(src, /fetchHotelCatalogFull/);
  assert.match(src, /manualSellOverride/);
  assert.match(src, /programBadgeText/);
  await env.win.happyDOM.close();
  await env2.win.happyDOM.close();
});

test('v6.8.20 w1 [#2-e] while the web price is loading or absent the line shows "Dang tra gia" / "Chua co gia", never "Ban: 0d" nor a complete-looking total', async () => {
  const env = makeEnv();
  const ctx = makeDetailedCtx(env.doc, { fetchDelayMs: 200 });
  const mod = await importEsm('src', 'views', 'ops', 'OpsDetailedOrderView.js');
  const handle = mod.renderOpsDetailedOrderView(env.host, ctx, {
    guestRepName: 'Khach Test',
    items: [baseItem({ checkIn: '2027-01-05', checkOut: '2027-01-07' })]
  });
  liveDestroyers.push(handle);
  await settle(60);
  assert.equal(metricVal(env.host, 'Giá bán'), 'Đang tra giá');
  const sub = env.host.querySelector('.ops-do-line-sub').textContent;
  assert.match(sub, /Bán: Đang tra giá/);
  assert.equal(/Bán: 0đ/.test(sub), false);
  assert.match(env.host.textContent, /thiếu giá/);
  await settle(400);
  assert.equal(metricVal(env.host, 'Giá bán'), '12.000.000đ');
  assert.equal(/thiếu giá/.test(env.host.textContent), false);

  // room with no web price (unknown room name typed by hand) -> Chua co gia, not 0d
  const env2 = makeEnv();
  const ctx2 = makeDetailedCtx(env2.doc);
  await mountDetailed(env2, ctx2, {
    items: [baseItem({ roomLines: [{ roomName: 'Phong Khong Ton Tai', qty: 1, isManualRoom: true }] })]
  });
  assert.equal(metricVal(env2.host, 'Giá bán'), 'Chưa có giá');
  assert.match(env2.host.querySelector('.ops-do-line-sub').textContent, /Bán: Chưa có giá/);
});

// ---------------------------------------------------------------------------
// #4 Tuoi be / Ngay sinh (detailed order)
// ---------------------------------------------------------------------------

test('v6.8.20 w1 [#4-a] detailed order: single "Tuoi be / Ngay sinh" input, red error blocks save, valid input sends raw/entries/text/public, count 0 clears', async () => {
  const env = makeEnv();
  const captured = {};
  const ctx = makeDetailedCtx(env.doc, { captured });
  const handle = await mountDetailed(env, ctx, {
    items: [baseItem({ children: 2, childAgesText: '4, 20-1-22' })]
  });

  // the service card is re-rendered when save is blocked, so always re-query live nodes
  const wrapEl = () => env.host.querySelector('[data-child-age-box="true"]');
  const inputEl = () => wrapEl().querySelector('input');
  assert.equal(wrapEl().hidden, false);
  assert.equal(env.host.querySelectorAll('[data-child-age-box="true"]').length, 1);
  assert.equal(wrapEl().querySelector('label').textContent, 'Tuổi bé / Ngày sinh');
  assert.equal(inputEl().value, '4, 20-1-22');
  const hint = () => wrapEl().querySelector('[data-child-age-hint]');
  assert.match(hint().textContent, /09\/01\/2027: 4, 4/);

  // future year, mismatched count, age >= 18 -> red + blocked save
  for (const bad of ['4, 2-2-45', '4', '4, 25']) {
    typeInto(env.win, inputEl(), bad);
    assert.equal(inputEl().getAttribute('aria-invalid'), 'true', `invalid: ${bad}`);
    assert.match(hint().style.color, /#B91C1C|rgb\(185, 28, 28\)/i);
    env.host.querySelector('[data-action="save-order-mobile"]').click();
    await settle();
    assert.equal(captured.created.length, 0, `blocked: ${bad}`);
  }

  // valid mixed input is preserved verbatim
  typeInto(env.win, inputEl(), '4, 20-1-22');
  assert.equal(inputEl().getAttribute('aria-invalid'), null);
  env.host.querySelector('[data-action="save-order-mobile"]').click();
  await settle(80);
  assert.equal(captured.created.length, 1);
  const item = captured.created[0].items[0];
  assert.equal(item.childAgesRaw, '4, 20-1-22');
  assert.equal(item.childAgesEntries.length, 2);
  assert.equal(item.childAgesEntries[1].birthIso, '2022-01-20');
  assert.deepEqual(item.childAgesPublic, [4, 4]);
  assert.equal(item.childAgesText, '4,4');
  assert.equal(/\d{4}-\d{2}-\d{2}/.test(JSON.stringify(item.childAgesPublic) + item.childAgesText), false, 'public layers never carry birthdates');

  // children -> 0 hides box and wipes data
  const kidsInput = env.host.querySelector('[data-field="children"]');
  typeInto(env.win, kidsInput, '0');
  assert.equal(wrapEl().hidden, true);
  assert.equal(inputEl().value, '');
  captured.created.length = 0;
  env.host.querySelector('[data-action="save-order-mobile"]').click();
  await settle(80);
  const item0 = captured.created[0].items[0];
  assert.equal(item0.childAgesRaw, '');
  assert.deepEqual(item0.childAgesEntries, []);
  assert.deepEqual(item0.childAgesPublic, []);
  assert.equal(item0.childAgesText, '');

  handle.destroy();
  await env.win.happyDOM.close();
});

test('v6.8.20 w1 [#4-b] changing check-in recomputes ages without rewriting the typed string', async () => {
  const env = makeEnv();
  const ctx = makeDetailedCtx(env.doc);
  const handle = await mountDetailed(env, ctx, {
    items: [baseItem({ children: 2, childAgesText: '4, 20-1-22' })]
  });
  const wrap = env.host.querySelector('[data-child-age-box="true"]');
  const input = wrap.querySelector('input');
  const hint = () => wrap.querySelector('[data-child-age-hint]').textContent;
  assert.match(hint(), /09\/01\/2027: 4, 4/);

  const trigger = env.host.querySelector('.ops-do-svc-editor .tt-drp-trigger');
  assert.ok(trigger, 'date range picker mounted');
  trigger.click();
  env.host.querySelector('[data-tt-drp-clear="1"]').click();
  env.host.querySelector('[data-date="2027-01-20"]').click();
  env.host.querySelector('[data-date="2027-01-22"]').click();
  await settle();
  assert.equal(input.value, '4, 20-1-22', 'typed string is never rewritten');
  assert.match(hint(), /20\/01\/2027: 4, 5/);

  handle.destroy();
  await env.win.happyDOM.close();
});

// ---------------------------------------------------------------------------
// #6* bookingDate (Updated per Thẻ 20 Mục 15.1: immutable VN GMT+7 bookingDate + optional backfillReferenceDate)
// ---------------------------------------------------------------------------

test('v6.8.20 w1 [#6-a] create order: bookingDate is immutable (VN GMT+7, no Chỉnh button); optional backfillReferenceDate sent separately', async () => {
  const env = makeEnv();
  const captured = {};
  const ctx = makeDetailedCtx(env.doc, { captured });
  const handle = await mountDetailed(env, ctx);
  // Updated per Thẻ 20 Mục 15.1: không còn nút Chỉnh hay input sửa bookingDate gốc
  assert.equal(env.host.querySelector('[data-action="toggle-booking-date-edit"]'), null);
  assert.equal(env.host.querySelector('[data-field="bookingDate"]'), null);
  const display = env.host.querySelector('[data-booking-date-display="true"]');
  assert.ok(display && /GMT\+7/.test(display.textContent));
  const bfInput = env.host.querySelector('[data-field="backfillReferenceDate"]');
  assert.ok(bfInput);
  assert.equal(bfInput.type, 'date');
  assert.equal(env.host.querySelector('[data-backfill-reference-box="true"] label').textContent, 'Ngày đặt gốc tham chiếu (nhập bù)');

  env.host.querySelector('[data-action="save-order-mobile"]').click();
  await settle(80);
  assert.equal(captured.created.length, 1);
  assert.equal(captured.created[0].bookingDate, vnTodayIso());
  assert.equal(captured.created[0].order.bookingDate, vnTodayIso());
  assert.equal(captured.created[0].backfillReferenceDate, undefined);

  typeInto(env.win, bfInput, '2026-11-20');
  env.host.querySelector('[data-action="save-order-mobile"]').click();
  await settle(80);
  assert.equal(captured.created.length, 2);
  assert.equal(captured.created[1].bookingDate, vnTodayIso());
  assert.equal(captured.created[1].backfillReferenceDate, '2026-11-20');

  handle.destroy();
  await env.win.happyDOM.close();
});

// ---------------------------------------------------------------------------
// OpsOrderDetailView: #4, #6*, #10
// ---------------------------------------------------------------------------

function makeDetailCtx(doc, { order, items, calls = {} }) {
  calls.headerPatches = [];
  calls.upserts = [];
  const actor = { isSuperAdmin: true, isManager: true, email: 'admin@timestravel.vn', staffId: 'NV001' };
  return {
    doc,
    actor,
    bootstrap: {
      actor,
      config: {
        activeDataEnv: 'pilot',
        financeLiveConfig: { bankAccounts: [{ bankBin: '970436', accountNo: '0011001234567', accountName: 'CONG TY TIMES TRAVEL', bankName: 'Vietcombank' }] }
      }
    },
    state: { suppliersCache: [] },
    client: {
      getOrderDetail: async () => ({ order, items }),
      listOrderComments: async () => ({ comments: [] }),
      listSuppliers: async () => ({ suppliers: [] }),
      listVouchers: async () => ({ vouchers: [] }),
      updateOrderHeader: async (code, patch) => { calls.headerPatches.push({ code, patch }); return { ok: true }; },
      upsertOrderItem: async (code, item) => { calls.upserts.push({ code, item }); return { ok: true, item }; }
    },
    // NOTE: must return non-empty options, otherwise the (pre-existing) empty-options re-fetch loop in the view never settles
    getHotelRoomTypes: async () => ({ options: ['Deluxe Bay View', 'Suite Ocean'], hasCatalogRooms: true, matchedHotelId: 'h1', loadError: false }),
    ensureCatalogHotelsLoaded: async () => {},
    onToast: (msg, kind) => { calls.lastToast = { msg, kind }; },
    navigate: () => {}
  };
}

function detailOrder(over = {}) {
  return {
    orderCode: 'KLV2701-0001',
    status: 'active',
    guestRepName: 'Khach Detail',
    customerType: 'RETAIL',
    totalReceivable: 6000000,
    actualReceived: 1000000,
    createdAt: '2026-12-01T03:00:00.000Z',
    ...over
  };
}

function detailItem(over = {}) {
  return {
    itemId: 'item_01',
    serviceType: 'hotel',
    supplierName: 'Hotel One',
    checkIn: '2027-01-09',
    checkOut: '2027-01-13',
    nights: 4,
    adults: 2,
    children: 2,
    childAgesRaw: '4, 20-1-22',
    childAgesText: '4,4',
    roomLines: [{ roomName: 'Deluxe Bay View', qty: 1, nights: 4, unitSell: 1500000, unitNet: 1000000, bedType: 'Double' }],
    surcharges: [],
    itemStatus: 'draft_unsent',
    ...over
  };
}

async function mountDetail(env, ctx, params = { orderCode: 'KLV2701-0001' }) {
  const mod = await importEsm('src', 'views', 'ops', 'OpsOrderDetailView.js');
  const destroy = mod.renderOpsOrderDetailView(env.host, ctx, params);
  liveDestroyers.push(destroy);
  await settle(120);
  return destroy;
}

test('v6.8.20 w1 [#6-b] detail view: legacy order shows "Thieu ngay", NEVER back-fills today/createdAt, bookingDate is immutable and only backfillReferenceDate is editable', async () => {
  const env = makeEnv();
  const calls = {};
  const ctx = makeDetailCtx(env.doc, { order: detailOrder(), items: [detailItem()], calls });
  const destroy = await mountDetail(env, ctx);

  const cell = env.host.querySelector('[data-order-info-field="bookingDate"]');
  assert.ok(cell, 'booking date cell rendered');
  assert.equal(cell.getAttribute('data-booking-date-missing'), 'true');
  assert.match(cell.textContent, /Ngày đặt/);
  assert.match(cell.textContent, /Thiếu ngày/);
  assert.equal(cell.textContent.includes(vnTodayIso().split('-').reverse().join('/')), false);
  assert.equal(cell.textContent.includes('01/12/2026'), false);

  env.host.querySelector('[data-action="edit-order-info"]').click();
  await settle();
  // Updated per Thẻ 20 Mục 15.1: không cho sửa bookingDate gốc, tách riêng ô backfillReferenceDate
  assert.equal(env.doc.querySelector('[data-ops-edit-order-form] [data-field="bookingDate"]'), null);
  const bfInp = env.doc.querySelector('[data-ops-edit-order-form] [data-field="backfillReferenceDate"]');
  assert.ok(bfInp);
  assert.equal(bfInp.value, '');

  // save without touching backfill date -> patch has neither bookingDate nor backfillReferenceDate
  env.doc.querySelector('[data-action="save-order-info"]').click();
  await settle(80);
  assert.equal(calls.headerPatches.length, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(calls.headerPatches[0].patch, 'bookingDate'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(calls.headerPatches[0].patch, 'backfillReferenceDate'), false);

  // typed backfillReferenceDate is sent separately (bookingDate remains untouched)
  env.host.querySelector('[data-action="edit-order-info"]').click();
  await settle();
  const bfInp2 = env.doc.querySelector('[data-ops-edit-order-form] [data-field="backfillReferenceDate"]');
  typeInto(env.win, bfInp2, '2026-11-20');
  bfInp2.value = '2026-11-20';
  env.doc.querySelector('[data-action="save-order-info"]').click();
  await settle(80);
  assert.equal(calls.headerPatches.length, 2);
  assert.equal(Object.prototype.hasOwnProperty.call(calls.headerPatches[1].patch, 'bookingDate'), false);
  assert.equal(calls.headerPatches[1].patch.backfillReferenceDate, '2026-11-20');

  destroy();
  await env.win.happyDOM.close();
});

test('v6.8.20 w1 [#6-c] detail view: existing bookingDate is displayed immutable dd/mm/yyyy + VN time and cannot be edited', async () => {
  const env = makeEnv();
  const calls = {};
  const ctx = makeDetailCtx(env.doc, { order: detailOrder({ bookingDate: '2026-11-20' }), items: [detailItem({ children: 0, childAgesText: '' })], calls });
  const destroy = await mountDetail(env, ctx);
  const cell = env.host.querySelector('[data-order-info-field="bookingDate"]');
  assert.equal(cell.getAttribute('data-booking-date-missing'), 'false');
  assert.match(cell.textContent, /20\/11\/2026/);

  env.host.querySelector('[data-action="edit-order-info"]').click();
  await settle();
  // Updated per Thẻ 20 Mục 15.1: bookingDate gốc là readonly trong modal Sửa thông tin đơn
  assert.equal(env.doc.querySelector('[data-ops-edit-order-form] [data-field="bookingDate"]'), null);
  assert.ok(env.doc.querySelector('[data-ops-edit-order-form] [data-booking-date-readonly="true"]'));
  env.doc.querySelector('[data-action="save-order-info"]').click();
  await settle(80);
  assert.equal(Object.prototype.hasOwnProperty.call(calls.headerPatches[0].patch, 'bookingDate'), false);

  destroy();
  await env.win.happyDOM.close();
});

test('v6.8.20 w1 [#4-c] detail view item editor: shared "Tuoi be / Ngay sinh" input validates inline, blocks save and sends raw/entries/text/public', async () => {
  const env = makeEnv();
  const calls = {};
  const ctx = makeDetailCtx(env.doc, { order: detailOrder(), items: [detailItem()], calls });
  const destroy = await mountDetail(env, ctx);

  env.host.querySelector('[data-action="edit-service"]').click();
  await settle();
  const wrap = env.host.querySelector('[data-item-child-ages="item_01"]');
  assert.ok(wrap);
  assert.equal(wrap.hidden, false);
  assert.equal(wrap.querySelector('label').textContent, 'Tuổi bé / Ngày sinh');
  const inp = wrap.querySelector('[data-field="childAgesRaw"]');
  assert.equal(inp.value, '4, 20-1-22');
  assert.match(wrap.querySelector('[data-child-ages-hint]').textContent, /09\/01\/2027: 4, 4/);

  typeInto(env.win, inp, '4, 2-2-45');
  assert.equal(inp.getAttribute('aria-invalid'), 'true');
  assert.match(wrap.querySelector('[data-child-ages-hint]').style.color, /#B91C1C|rgb\(185, 28, 28\)/i);
  env.host.querySelector('[data-action="save-service-item"]').click();
  await settle(80);
  assert.equal(calls.upserts.length, 0, 'invalid child ages block save');

  typeInto(env.win, inp, '4, 20-1-22');
  assert.equal(inp.getAttribute('aria-invalid'), null);
  env.host.querySelector('[data-action="save-service-item"]').click();
  await settle(120);
  assert.equal(calls.upserts.length, 1);
  const saved = calls.upserts[0].item;
  assert.equal(saved.childAgesRaw, '4, 20-1-22');
  assert.equal(saved.childAgesEntries.length, 2);
  assert.deepEqual(saved.childAgesPublic, [4, 4]);
  assert.equal(saved.childAgesText, '4,4');

  destroy();
  await env.win.happyDOM.close();
});

test('v6.8.20 w1 [#4-d] detail view: changing item check-in recomputes ages, typed string untouched', async () => {
  const env = makeEnv();
  const ctx = makeDetailCtx(env.doc, { order: detailOrder(), items: [detailItem()], calls: {} });
  const destroy = await mountDetail(env, ctx);
  env.host.querySelector('[data-action="edit-service"]').click();
  await settle();
  assert.match(env.host.querySelector('[data-child-ages-hint]').textContent, /09\/01\/2027: 4, 4/);

  const trigger = env.host.querySelector('[data-item-date-picker="item_01"] .tt-drp-trigger');
  assert.ok(trigger, 'item date picker mounted');
  trigger.click();
  env.host.querySelector('[data-tt-drp-clear="1"]').click();
  env.host.querySelector('[data-date="2027-01-20"]').click();
  env.host.querySelector('[data-date="2027-01-22"]').click();
  await settle(80);
  const inp = env.host.querySelector('[data-item-child-ages="item_01"] [data-field="childAgesRaw"]');
  assert.equal(inp.value, '4, 20-1-22');
  assert.match(env.host.querySelector('[data-child-ages-hint]').textContent, /20\/01\/2027: 4, 5/);
  destroy();
});

test('v6.8.20 w1 [#10] payment QR keeps the remaining ceiling: allowOverRemaining false, disabled when fully paid', async () => {
  // fully paid -> locked, no QR modal can be created
  const envPaid = makeEnv();
  const callsPaid = {};
  const ctxPaid = makeDetailCtx(envPaid.doc, {
    order: detailOrder({ totalReceivable: 6000000, actualReceived: 6000000 }),
    items: [detailItem({ children: 0, childAgesText: '' })],
    calls: callsPaid
  });
  const destroyPaid = await mountDetail(envPaid, ctxPaid);
  const qrPaid = envPaid.host.querySelector('[data-action="open-payment-qr"]');
  assert.ok(qrPaid);
  assert.equal(qrPaid.disabled, true);
  qrPaid.click();
  await settle(60);
  assert.equal(envPaid.doc.querySelector('.tt-ol-modal'), null);
  destroyPaid();

  // partially paid -> QR modal opens, amount is capped by remaining
  const env = makeEnv();
  const calls = {};
  const ctx = makeDetailCtx(env.doc, {
    order: detailOrder({ totalReceivable: 6000000, actualReceived: 1000000 }),
    items: [detailItem({ children: 0, childAgesText: '', roomLines: [{ roomName: 'Deluxe Bay View', qty: 1, nights: 4, unitSell: 1500000, unitNet: 1000000 }] })],
    calls
  });
  const destroy = await mountDetail(env, ctx);
  const qrBtn = env.host.querySelector('[data-action="open-payment-qr"]');
  assert.equal(qrBtn.disabled, false);
  qrBtn.click();
  await settle(200);
  const modal = env.doc.querySelector('.tt-ol-modal');
  assert.ok(modal, 'QR modal opened');
  const amountInput = modal.querySelector('input');
  assert.ok(amountInput);
  assert.match(modal.textContent, /Còn phải thu|còn phải thu|Số tiền/i);
  destroy();

  const src = read(DETAIL_PATH);
  assert.match(src, /openOrderPaymentQrModal\(\{[\s\S]{0,700}allowOverRemaining:\s*false/);
  assert.match(src, /curRem <= 0[\s\S]{0,160}đã thu đủ tiền/i);
  await envPaid.win.happyDOM.close();
  await env.win.happyDOM.close();
});

// ---------------------------------------------------------------------------
// Hygiene
// ---------------------------------------------------------------------------

test('v6.8.20 w1 [hygiene] zero emoji, zero external CDN, shared utils wired in both views', () => {
  for (const rel of [DETAILED_PATH, DETAIL_PATH]) {
    const src = read(rel);
    assert.equal(EMOJI_RE.test(src), false, `${rel} contains emoji/dingbat`);
    assert.equal(CDN_RE.test(src), false, `${rel} references an external CDN`);
    assert.match(src, /utils\/ChildAgeBirthdateParser\.js/);
    assert.match(src, /CHILD_AGE_INPUT_PLACEHOLDER/);
    assert.match(src, /parseChildAgesAndBirthdates/);
    assert.match(src, /Tuổi bé \/ Ngày sinh/);
  }
  const detailed = read(DETAILED_PATH);
  assert.match(detailed, /utils\/OpsRoomPriceLookup\.js/);
  assert.match(detailed, /bookingDate/);
  // Updated per Thẻ 20 Mục 15.1: hiển thị ngày đặt gốc bất biến + trường nhập bù riêng backfillReferenceDate
  assert.match(detailed, /Ngày đặt gốc tham chiếu \(nhập bù\)/);
  assert.match(detailed, /backfillReferenceDate/);
  const detail = read(DETAIL_PATH);
  assert.match(detail, /Thiếu ngày/);
  assert.doesNotMatch(detail, /bookingDate\s*[:=]\s*(?:vnToday|todayIso|new Date|order\.createdAt)/);
});

