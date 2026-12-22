'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

test('v4.3 Fail-Closed Sync Health & CTV-Safe Sanitizer in AllotmentEngine', async () => {
  const { evaluateMultiNightStay, sanitizeCtvAllotmentExport } = await import('../src/AllotmentEngine.js');
  const sampleFund = {
    fundId: 'PRC',
    fundName: 'SEL DE MER (PRINCE HOTEL) 5*',
    fundType: 'allotment',
    hotelCode: 'PRC',
    hotelId: 'c4ab9a9d2e6379ac459745aa02d9336e',
    hotelName: 'SEL DE MER (PRINCE HOTEL) 5*',
    netPrice: 1200000,
    guestName: 'Nguyen Van A',
    internalNote: 'Coc 50%',
    roomTypes: ['Deluxe Ocean'],
    nights: [
      { date: '2026-12-20', roomType: 'Deluxe Ocean', poolCode: 'LOCK 1687733', poolKind: 'contract', available: 4, status: 'AVAILABLE', reason: 'VERIFIED_OK' },
      { date: '2026-12-21', roomType: 'Deluxe Ocean', poolCode: 'LOCK 1687733', poolKind: 'contract', available: 3, status: 'AVAILABLE', reason: 'VERIFIED_OK' }
    ]
  };

  // Healthy sync -> confirms AVAILABLE
  const okStay = evaluateMultiNightStay(sampleFund, {
    roomType: 'Deluxe Ocean', fromDate: '2026-12-20', toDate: '2026-12-22', roomsNeeded: 2,
    syncStatus: { ok: true, lastSuccessAt: '2026-12-14T20:00:00Z' }
  });
  assert.equal(okStay.status, 'AVAILABLE');
  assert.equal(okStay.minAvailable, 3);

  // Sync ERROR -> FAIL-CLOSED! MUST NEVER confirm AVAILABLE!
  const errStay = evaluateMultiNightStay(sampleFund, {
    roomType: 'Deluxe Ocean', fromDate: '2026-12-20', toDate: '2026-12-22', roomsNeeded: 1,
    syncStatus: { ok: false, lastError: 'FS_TIMEOUT' }
  });
  assert.equal(errStay.status, 'NEED_SALES_CHECK');
  assert.equal(errStay.syncError, true);
  assert.equal(errStay.minAvailable, null);
  assert.ok(errStay.label.includes('không xác nhận còn phòng'));

  // CTV-safe export strips NET, guestName, internalNote, poolCode, reason!
  const ctvSafe = sanitizeCtvAllotmentExport(sampleFund);
  const str = JSON.stringify(ctvSafe);
  assert.ok(!str.includes('1200000') && !str.includes('Nguyen Van A') && !str.includes('Coc 50%') && !str.includes('1687733'));
  assert.equal(ctvSafe.nights[0].available, 4);
  assert.equal(ctvSafe.nights[0].status, 'AVAILABLE');
});

test('v4.3 Server-Side Per-Fund CTV Visibility Rules & Sheet 4 Read-Only Standalone Trigger', () => {
  const rules = fs.readFileSync(__pWork("RC6", "SOURCE-PRIVATE", "firebase", "firestore.rules"), 'utf8');
  assert.ok(rules.includes('match /portal_allotment_visibility/{fundId}'), 'Must enforce portal_allotment_visibility');
  assert.ok(rules.includes('match /portal_allotment_staff/{fundId}'), 'Staff sees all funds from Sheet 4');
  assert.ok(rules.includes('match /portal_allotment_ctv/{fundId}'), 'CTV collection must exist');
  assert.ok(rules.includes("get('ctvVisible', false) == true"), 'Firestore server rule must verify ctvVisible == true');
  assert.ok(rules.includes('allow list: if false;'), 'CTV must NOT be able to list disabled funds');

  const s4 = fs.readFileSync(__pWork("RC6", "SOURCE-PRIVATE", "gas", "Sheet4-QuyOm-Standalone.gs"), 'utf8');
  new Function(s4);
  assert.ok(s4.includes('SETUP_SHEET4_ALLOTMENT_TRIGGERS'), 'Sheet 4 standalone script must include trigger installer');
  assert.ok(s4.includes('syncAllAllotmentsNow'), 'Must expose callable syncAllAllotmentsNow for API/script updates');
  assert.ok(!/\.deleteRow\(/.test(s4), 'Sheet 4 script must never delete source Sheet 4 rows');
  assert.ok(s4.includes('CHO_DOI_CHIEU_QUY_OM'), 'Sheet 4 script isolates pending Quy Om rows to dedicated CHO_DOI_CHIEU_QUY_OM tab only');

  const bh = fs.readFileSync(__pRepo("src", "views", "BenchmarkHub.js"), 'utf8');
  assert.ok(bh.includes('Cho CTV xem: Đang BẬT') && bh.includes('Cho CTV xem: Đang TẮT'), 'Admin must have per-fund Cho CTV xem toggle');
  assert.ok(bh.includes('Đồng bộ quỹ gần nhất:'), 'Web must show last successful sync timestamp');
  assert.ok(bh.includes('Dữ liệu quỹ chưa cập nhật mới nhất'), 'Web must show fail-closed sync error banner');
});
