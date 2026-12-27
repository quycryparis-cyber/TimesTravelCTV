'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = p => fs.readFileSync(p, 'utf8');

test('v4.1 AllotmentEngine: Prince contract, Marriott lock 1687733 anti-double-count, split booking, stop-sell, past release & KT Quỹ', async () => {
  const {
    PILOT_HOTEL_MAP,
    evaluateNightRow,
    mergeAllotmentAndLocks,
    evaluateMultiNightStay,
    sanitizeAllotmentExport
  } = await import(__pUrl("src", "AllotmentEngine.js"));

  assert.equal(PILOT_HOTEL_MAP.PRC.hotelId, 'c4ab9a9d2e6379ac459745aa02d9336e');
  assert.equal(PILOT_HOTEL_MAP.MNN.hotelId, 'e078b422134e7d3b2203b0c863137ff7');

  const opts = { todayIso: '2026-12-14', maxAgeHours: 72 };

  // 1. Private guest booking (BK RIÊNG • 1732986) MUST be excluded from sellable pool
  assert.equal(evaluateNightRow({
    date: '2027-01-01', roomType: 'Premier 3-Bedroom Villa', poolCode: 'BK RIÊNG • 1732986',
    available: 1, reconciled: true, stopSell: false, needCheck: false
  }, opts), null);

  // 2. Past release deadline (Prince 2027-01-01, release 2026-12-11 < 2026-12-14) -> SOLD_OUT (PAST_RELEASE)
  const rel = evaluateNightRow({
    date: '2027-01-01', roomType: 'Superior City King', poolCode: 'PRC-CM01-2027',
    available: 2, releaseDate: '2026-12-11', note: 'Đến hạn nhả', reconciled: true, stopSell: false, needCheck: false, reconciledAt: '2026-12-14 12:20:00'
  }, opts);
  assert.equal(rel.status, 'SOLD_OUT');
  assert.equal(rel.available, 0);
  assert.equal(rel.reason, 'PAST_RELEASE');

  // 3. KT Quỹ / CẦN KIỂM TRA / blank / stale -> NEED_SALES_CHECK (NEVER 0 or AVAILABLE!)
  const kt = evaluateNightRow({
    date: '2027-01-01', roomType: '2-Bedroom Pool Villa', poolCode: 'KT Quỹ • 1646396',
    available: 0, note: 'KT Quỹ', reconciled: true, stopSell: false, needCheck: true, reconciledAt: '2026-12-14 12:20:00'
  }, opts);
  assert.equal(kt.status, 'NEED_SALES_CHECK');
  assert.equal(kt.available, null);

  const stale = evaluateNightRow({
    date: '2027-02-10', roomType: 'Superior City King', poolCode: 'PRC-CM01-2027',
    available: 2, releaseDate: '2027-01-20', reconciled: true, stopSell: false, needCheck: false, reconciledAt: '2026-12-01 12:00:00'
  }, opts);
  assert.equal(stale.status, 'NEED_SALES_CHECK');
  assert.equal(stale.reason, 'STALE_DATA');

  // 4. Marriott lock 1687733 already in Allotment (2 sold -> 0 avail) MUST NOT be double-counted from Lock detail tab!
  const merged = mergeAllotmentAndLocks(
    [
      { date: '2027-01-01', roomType: 'Premier 3-Bedroom Villa', poolCode: 'LOCK • 1687733', available: 0, reconciled: true, stopSell: false, needCheck: false, reconciledAt: '2026-12-14 12:20:00' },
      { date: '2027-02-06', roomType: '2-Bedroom Pool Villa', poolCode: 'HĐ 2027', available: 1, releaseDate: '2027-01-20', reconciled: true, stopSell: false, needCheck: false, reconciledAt: '2026-12-14 12:20:00' },
      { date: '2027-02-07', roomType: '2-Bedroom Pool Villa', poolCode: 'HĐ 2027', available: 1, releaseDate: '2027-01-20', reconciled: true, stopSell: false, needCheck: false, reconciledAt: '2026-12-14 12:20:00' }
    ],
    [
      // Duplicate lock 1687733 from QUỸ NON NƯỚC 2027 -> MUST BE IGNORED
      { date: '2027-01-01', roomType: 'Premier 3-Bedroom Villa', lockCode: '1687733', total: 2, sold: 0, splitSold: 0, reconciled: true, reconciledAt: '2026-12-14 12:20:00' },
      // Independent lock 1687939 with 2 total, 1 split sold -> 1 remaining
      { date: '2027-02-06', roomType: '2-Bedroom Pool Villa', lockCode: '1687939', total: 2, sold: 0, splitSold: 1, releaseDate: '2027-01-16', reconciled: true, reconciledAt: '2026-12-14 12:20:00' },
      { date: '2027-02-07', roomType: '2-Bedroom Pool Villa', lockCode: '1687939', total: 2, sold: 0, splitSold: 1, releaseDate: '2027-01-16', reconciled: true, reconciledAt: '2026-12-14 12:20:00' }
    ],
    opts
  );
  const jan1 = merged.filter(x => x.date === '2027-01-01');
  assert.equal(jan1.length, 1, 'Lock 1687733 must not be double-counted');
  assert.equal(jan1[0].available, 0);

  // 5. Multi-night stay check: Feb 6 + Feb 7 has 1 HĐ + 1 Lock = 2 villas each night -> enough for 2 villas x 2 nights!
  const stay2 = evaluateMultiNightStay({ nights: merged }, { roomType: '2-Bedroom Pool Villa', fromDate: '2027-02-06', toDate: '2027-02-08', roomsNeeded: 2 });
  assert.equal(stay2.status, 'AVAILABLE');
  assert.equal(stay2.minAvailable, 2);

  // Asking for 3 villas -> SOLD_OUT (insufficient)
  const stay3 = evaluateMultiNightStay({ nights: merged }, { roomType: '2-Bedroom Pool Villa', fromDate: '2027-02-06', toDate: '2027-02-08', roomsNeeded: 3 });
  assert.equal(stay3.status, 'SOLD_OUT');

  // 6. Sanitizer strips NET, Tourkit, deposit, guestName
  const safe = sanitizeAllotmentExport({
    hotelCode: 'MNN', hotelId: PILOT_HOTEL_MAP.MNN.hotelId, hotelName: 'MARRIOTT',
    nights: [{ date: '2027-02-06', roomType: '2-Bedroom Pool Villa', poolCode: 'HĐ 2027', available: 1, status: 'AVAILABLE', netRate: 9500000, tourkitId: 'TK999', guestName: 'Hidden Guest', deposit: 5000000 }]
  });
  const dump = JSON.stringify(safe);
  assert.ok(!dump.includes('9500000') && !dump.includes('TK999') && !dump.includes('Hidden Guest') && !dump.includes('5000000'));
});

test('v4.1 MergedCode.gs & Sales-Only Web Gate: AllotmentSync wired, Dream Dragon column aliases supported, hidden from CTVs', () => {
  const merged = read(__pWork("RC6", "SOURCE-PRIVATE", "gas", "MergedCode.gs"));
  const bh = read(__pRepo("src", "views", "BenchmarkHub.js"));
  const p4 = read(__pRepo("assets", "prompt4.js"));

  new vm.Script(merged, { filename: 'MergedCode.gs' });
  assert.match(merged, /const version='v4\.[1-9]-pro-331'/);
  assert.match(merged, /const CTVAllotment =/);
  assert.match(merged, /DANG CHO KS\|DANG GIU/);
  assert.match(merged, /DOI CHIEU \(\?:NGAY\|LUC\)/);
  assert.match(merged, /function pushAllotmentPilot\(doc\)/);
  assert.match(merged, /function menuSyncPilotAllotments_\(\)/);
  assert.match(merged, /11_6FUnjX3ovhRORyzfJ3FSYXh35FUxY6D0MLLjVl3CA/);

  // Strictly Sales/Admin gated on Web (never shown to regular CTVs)
  assert.match(bh, /opts\.canViewPilotAllotment\?\.\(\)/);
  assert.match(p4, /canViewPilotAllotment:\(\)=>canViewStaffAllotment\(\)/);
});
