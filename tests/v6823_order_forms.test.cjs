'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function fullMonthPeriod(from, to) {
  return {
    periods: [{ from, to, conflict: false }],
    blackouts: [],
    weekdayCodes: [0, 1, 2, 3, 4, 5, 6]
  };
}

function makeTwoProgramHotel() {
  return {
    id: 'shilla-dn',
    hotelName: 'Shilla Monogram Quangnam Danang',
    name: 'Shilla Monogram Quangnam Danang',
    region: 'Đà Nẵng',
    programs: [
      {
        id: 'prog_commit',
        title: 'Commitment 2026',
        kind: 'commitment',
        prices: [
          {
            rows: [
              {
                room: 'Superior Garden View',
                rates: [
                  { colLabel: 'Cả tuần', amount: 4500000, unit: 'VND/room/night', period: fullMonthPeriod('2026-08-01', '2026-08-31') }
                ]
              }
            ]
          }
        ]
      },
      {
        id: 'prog_ctkm',
        title: 'CTKM Hè 2026',
        kind: 'promo',
        prices: [
          {
            rows: [
              {
                room: 'Superior Garden View',
                rates: [
                  { colLabel: 'Cả tuần', amount: 4200000, unit: 'VND/room/night', period: fullMonthPeriod('2026-08-01', '2026-08-31') }
                ]
              }
            ]
          }
        ]
      },
      {
        id: 'prog_partial',
        title: 'CT Thiếu Đêm',
        kind: 'promo',
        prices: [
          {
            rows: [
              {
                room: 'Superior Garden View',
                rates: [
                  { colLabel: 'Cả tuần', amount: 3000000, unit: 'VND/room/night', period: fullMonthPeriod('2026-08-10', '2026-08-10') }
                ]
              }
            ]
          }
        ]
      }
    ]
  };
}

function flushMicrotasks() {
  return new Promise((resolve) => setTimeout(resolve, 25));
}

test('v6.8.23 [#11 L4] OpsRoomPriceLookup: auto-selects lowest totalSell eligible program, filters partial, supports preferredProgramKey & selectEligibleProgram, never guesses missing', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'src', 'utils', 'OpsRoomPriceLookup.js')).href);
  const hotel = makeTwoProgramHotel();

  // 1. Default lookup: 2 nights (10/08 -> 12/08), 1 room -> CTKM (8.4M) < Commitment (9.0M); Partial (missing 11/08) excluded
  const res = mod.lookupOpsRoomNightlySellPrice(hotel, {
    roomName: 'Superior Garden View',
    checkIn: '2026-08-10',
    checkOut: '2026-08-12',
    rooms: 1,
    bookingDate: '2026-07-15'
  });

  assert.equal(res.ok, true);
  assert.equal(res.sellSource, 'web');
  assert.equal(res.selectedProgramKey, 'prog_ctkm');
  assert.equal(res.selectedProgramTitle, 'CTKM Hè 2026');
  assert.equal(res.isLowestProgram, true);
  assert.equal(res.unitSellPerNight, 4200000);
  assert.equal(res.totalForRooms, 8400000);
  assert.match(res.programBadgeText, /Đang áp dụng · Chương trình: CTKM Hè 2026 \(Thấp nhất\)/);

  // eligiblePrograms sorted ascending by totalSell and partial excluded
  assert.equal(res.eligiblePrograms.length, 2);
  assert.equal(res.eligiblePrograms[0].key, 'prog_ctkm');
  assert.equal(res.eligiblePrograms[0].totalSell, 8400000);
  assert.equal(res.eligiblePrograms[0].unitSell, 4200000);
  assert.equal(res.eligiblePrograms[0].isLowest, true);
  assert.equal(res.eligiblePrograms[0].selected, true);
  assert.equal(res.eligiblePrograms[1].key, 'prog_commit');
  assert.equal(res.eligiblePrograms[1].totalSell, 9000000);
  assert.equal(res.eligiblePrograms[1].isLowest, false);
  assert.equal(res.eligiblePrograms[1].selected, false);

  // 2. preferredProgramKey switches directly to Commitment
  const resCommit = mod.lookupOpsRoomNightlySellPrice(hotel, {
    roomName: 'Superior Garden View',
    checkIn: '2026-08-10',
    checkOut: '2026-08-12',
    rooms: 1,
    bookingDate: '2026-07-15',
    preferredProgramKey: 'prog_commit'
  });
  assert.equal(resCommit.ok, true);
  assert.equal(resCommit.selectedProgramKey, 'prog_commit');
  assert.equal(resCommit.selectedProgramTitle, 'Commitment 2026');
  assert.equal(resCommit.isLowestProgram, false);
  assert.equal(resCommit.unitSellPerNight, 4500000);
  assert.equal(resCommit.totalForRooms, 9000000);

  // 3. Pure helper selectEligibleProgram switches without re-fetching
  const switched = mod.selectEligibleProgram(res, 'prog_commit');
  assert.equal(switched.selectedProgramKey, 'prog_commit');
  assert.equal(switched.unitSellPerNight, 4500000);
  assert.equal(switched.totalForRooms, 9000000);
  assert.equal(switched.isLowestProgram, false);
  assert.equal(switched.eligiblePrograms.find((p) => p.key === 'prog_commit').selected, true);

  // 4. Missing price dates -> sellSource: 'missing', unitSellPerNight: null (never guesses)
  const miss = mod.lookupOpsRoomNightlySellPrice(hotel, {
    roomName: 'Superior Garden View',
    checkIn: '2026-12-10',
    checkOut: '2026-12-12',
    rooms: 1,
    bookingDate: '2026-07-15'
  });
  assert.equal(miss.ok, false);
  assert.equal(miss.sellSource, 'missing');
  assert.equal(miss.unitSellPerNight, null);
  assert.equal(miss.totalForRooms, null);
});

test('v6.8.23 [#11 & #14] OpsDetailedOrderView: Mã nội bộ at top before guest-info, compact Ngày đặt + read-only Ngày tạo, lowest program auto + select switcher, never touches NET or manual override', async () => {
  const { loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();
  const mod = await import(pathToFileURL(path.join(ROOT, 'src', 'views', 'ops', 'OpsDetailedOrderView.js')).href);
  const hotel = makeTwoProgramHotel();

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.window = win;
  globalThis.document = win.document;
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const createdPayloads = [];
  const ctx = {
    doc,
    window: win,
    role: 'sales',
    profile: { email: 'sales@timestravel.vn', name: 'Sales A' },
    state: {
      catalogHotels: [hotel],
      suppliersCache: [{ supplierCode: 'SUP_SHILLA', name: hotel.name, catalogHotelId: hotel.id, facilityId: hotel.id }],
      hotelDetailCache: new Map([[hotel.id, hotel]])
    },
    getCatalogHotels: () => [hotel],
    client: {
      listSuppliers: async () => ({ suppliers: [{ supplierCode: 'SUP_SHILLA', name: hotel.name, catalogHotelId: hotel.id, facilityId: hotel.id }] }),
      fetchHotelCatalogFull: async () => hotel,
      createDetailedOrder: async (payload) => {
        createdPayloads.push(payload);
        return {
          ok: true,
          orderCode: 'TIMESBK0901',
          order: { orderCode: 'TIMESBK0901', createdAt: '2026-07-15T18:30:00.000Z', createdDateVn: '2026-07-16' },
          items: [{ itemId: 'TIMESBK0901_i1' }]
        };
      }
    },
    onToast: () => {}
  };

  const view = mod.renderOpsDetailedOrderView(host, ctx, {
    guestRepName: 'Nguyễn Văn A',
    bookingDate: '2026-07-15',
    createdDateVn: '2026-07-14',
    items: [{
      serviceType: 'hotel',
      supplierCode: 'SUP_SHILLA',
      facilityId: hotel.id,
      supplierName: hotel.name,
      checkIn: '2026-08-10',
      checkOut: '2026-08-12',
      expanded: true,
      roomLines: [{ roomName: 'Superior Garden View', qty: 1 }]
    }]
  });

  await new Promise((r) => setTimeout(r, 80));

  // #14: Mã nội bộ card is at the very top of leftCol BEFORE guest-info, with Dán mã báo giá right beneath it
  const sections = Array.from(host.querySelectorAll('.ops-do-main > section'));
  assert.equal(sections[0].getAttribute('data-section'), 'internal-code');
  assert.equal(sections[1].getAttribute('data-section'), 'guest-info');
  assert.ok(sections[0].querySelector('[data-existing-order-box="true"]'));
  assert.ok(sections[0].querySelector('[data-field="existingOrderLookup"]'));
  assert.ok(sections[0].querySelector('[data-field="attachLater"]'));
  assert.ok(sections[0].querySelector('[data-quote-lookup-box="true"]'));

  // #14 (Updated per Thẻ 20 Mục 15.1): Ngày đặt gốc bất biến giờ VN GMT+7 (gỡ nút Chỉnh), tách ô backfillReferenceDate riêng
  const bdBox = host.querySelector('[data-booking-date-box="true"]');
  assert.match(bdBox.querySelector('[data-booking-date-display="true"]').textContent, /GMT\+7/);
  assert.equal(bdBox.querySelector('[data-action="toggle-booking-date-edit"]'), null);
  assert.equal(bdBox.querySelector('[data-field="bookingDate"]'), null);
  const bfInp = bdBox.querySelector('[data-field="backfillReferenceDate"]');
  assert.ok(bfInp, 'backfillReferenceDate input must exist separately');

  // #14: Read-only Ngày tạo displayed separately from Ngày đặt
  const createdEl = bdBox.querySelector('[data-created-date-vn="true"]');
  assert.equal(createdEl.hidden, false);
  assert.equal(createdEl.textContent, 'Ngày tạo: 14/07/2026');

  // #11: Auto-selected lowest program CTKM (4.2M), NET untouched, program select available
  const sellInput = host.querySelector('[data-field="unitSell"]');
  const netInput = host.querySelector('[data-field="unitNet"]');
  assert.equal(sellInput.value.replace(/\D/g, ''), '4200000');
  assert.equal(netInput.value, '');

  const progSel = host.querySelector('[data-ops-program-select="true"]');
  assert.ok(progSel, 'program select should appear when eligiblePrograms.length > 1');
  assert.equal(progSel.value, 'prog_ctkm');
  assert.equal(progSel.options.length, 2);

  // Switch program to Commitment -> sell updates to 4.5M, NET still empty
  progSel.value = 'prog_commit';
  progSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await flushMicrotasks();
  assert.equal(host.querySelector('[data-field="unitSell"]').value.replace(/\D/g, ''), '4500000');
  assert.equal(host.querySelector('[data-field="unitNet"]').value, '');
  assert.match(host.querySelector('[data-program-badge="true"]').textContent, /Commitment 2026/);

  // Manual override protection: typing custom sell price is never overwritten on backfillReferenceDate change
  const sellInp2 = host.querySelector('[data-field="unitSell"]');
  sellInp2.value = '4800000';
  sellInp2.dispatchEvent(new win.Event('input', { bubbles: true }));
  bfInp.value = '2026-07-16';
  bfInp.dispatchEvent(new win.Event('input', { bubbles: true }));
  await flushMicrotasks();
  assert.equal(host.querySelector('[data-field="unitSell"]').value.replace(/\D/g, ''), '4800000');

  if (typeof view === 'function') view();
  else view?.destroy?.();
  win.close();
  globalThis.document = prevDoc;
  globalThis.window = prevWin;
});

test('v6.8.23 [#11 & #14] OpsQuickOrderView: lowest program auto + select switcher, compact Ngày đặt + read-only Ngày tạo after save', async () => {
  const { loadHappyDom } = require('./_portable.cjs');
const { Window } = loadHappyDom();
  const mod = await import(pathToFileURL(path.join(ROOT, 'src', 'views', 'ops', 'OpsQuickOrderView.js')).href);
  const hotel = makeTwoProgramHotel();

  const win = new Window({ url: 'https://ctv.timestravel.vn/KLV' });
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.window = win;
  globalThis.document = win.document;
  const doc = win.document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);

  const ctx = {
    doc,
    window: win,
    role: 'sales',
    profile: { email: 'sales@timestravel.vn', name: 'Sales A' },
    state: {
      catalogHotels: [hotel],
      suppliersCache: [{ supplierCode: 'SUP_SHILLA', name: hotel.name, catalogHotelId: hotel.id, facilityId: hotel.id, bookingEmail: 'res@shilla.vn' }],
      hotelDetailCache: new Map([[hotel.id, hotel]])
    },
    getCatalogHotels: () => [hotel],
    client: {
      listSuppliers: async () => ({ suppliers: [{ supplierCode: 'SUP_SHILLA', name: hotel.name, catalogHotelId: hotel.id, facilityId: hotel.id, bookingEmail: 'res@shilla.vn' }] }),
      fetchHotelCatalogFull: async () => hotel,
      createQuickOrder: async () => ({
        ok: true,
        orderCode: 'TIMESBK0902',
        order: {
          orderCode: 'TIMESBK0902',
          totalReceivable: 9000000,
          actualReceived: 0,
          createdAt: '2026-07-15T18:30:00.000Z',
          createdDateVn: '2026-07-16'
        },
        items: [{ itemId: 'TIMESBK0902_i1' }]
      })
    },
    onToast: () => {}
  };

  const view = mod.renderOpsQuickOrderView(host, ctx, {
    guestRepName: 'Trần Thị B',
    supplierCode: 'SUP_SHILLA',
    supplierFacilityId: hotel.id,
    supplierName: hotel.name,
    checkIn: '2026-08-10',
    checkOut: '2026-08-12',
    bookingDate: '2026-07-15',
    roomLines: [{ roomName: 'Superior Garden View', qty: 1 }]
  });

  await new Promise((r) => setTimeout(r, 320));

  // #14 (Updated per Thẻ 20 Mục 15.1): Ngày đặt gốc bất biến giờ VN GMT+7 (gỡ nút Chỉnh) + ô backfillReferenceDate riêng
  const bdBox = host.querySelector('[data-booking-date-box="true"]');
  assert.match(bdBox.querySelector('[data-booking-date-display="true"]').textContent, /GMT\+7/);
  assert.equal(bdBox.querySelector('[data-action="toggle-booking-date-edit"]'), null);
  assert.equal(bdBox.querySelector('[data-field="bookingDate"]'), null);
  assert.ok(bdBox.querySelector('[data-field="backfillReferenceDate"]'));

  // #11 lowest program auto + switcher
  const sellInp = host.querySelector('[data-field="unitSell"]');
  const netInp = host.querySelector('[data-field="unitNet"]');
  assert.equal(sellInp.value.replace(/\D/g, ''), '4200000');
  assert.equal(netInp.value, '');

  const progSel = host.querySelector('[data-ops-program-select="true"]');
  assert.ok(progSel, 'QuickOrder should show program select when eligiblePrograms.length > 1');
  assert.equal(progSel.value, 'prog_ctkm');

  progSel.value = 'prog_commit';
  progSel.dispatchEvent(new win.Event('change', { bubbles: true }));
  await flushMicrotasks();
  assert.equal(host.querySelector('[data-field="unitSell"]').value.replace(/\D/g, ''), '4500000');
  assert.equal(host.querySelector('[data-field="unitNet"]').value, '');
  assert.equal(host.querySelector('[data-receivable-amount]').getAttribute('data-receivable-amount'), '9000000');

  // Save order -> read-only Ngày tạo: 16/07/2026 shown in savedBox and under Ngày đặt
  const saveOnlyBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Lưu đơn');
  assert.ok(saveOnlyBtn, 'Lưu đơn button should exist');
  saveOnlyBtn.click();
  await flushMicrotasks();
  assert.equal(host.querySelector('[data-saved-order-code="true"]').textContent, 'TIMESBK0902');
  assert.equal(host.querySelector('[data-saved-created-date-vn="true"]').textContent, 'Ngày tạo: 16/07/2026');
  assert.equal(bdBox.querySelector('[data-created-date-vn="true"]').textContent, 'Ngày tạo: 16/07/2026');

  if (typeof view === 'function') view();
  else view?.destroy?.();
  win.close();
  globalThis.document = prevDoc;
  globalThis.window = prevWin;
});

test('v6.8.23 [#14 L2] ops-orders.js: stores immutable createdDateVn (GMT+7) on create & preserves on update without substituting bookingDate', async () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(path.join(ROOT, 'functions', 'api', 'ops-orders.js'), 'utf8');

  assert.match(src, /createdDateVn:\s*getVnDateParts\(Date\.parse\(nowIso\)\s*\|\|\s*Date\.now\(\)\)\.isoDate/);
  assert.match(src, /NEVER overwrite createdAt or createdDateVn on update/);
  assert.match(src, /if\s*\(cur\.createdAt\)\s*nextBase\.createdAt\s*=\s*cur\.createdAt/);
  assert.match(src, /cur\.createdDateVn/);
});
