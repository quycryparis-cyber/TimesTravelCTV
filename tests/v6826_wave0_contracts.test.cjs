'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

test('v6.8.26 Wave 0 [1/3]: VoucherCatalogManager matches exact 12 hotels (10 Top Account + 2 Commit) + real Voucher table', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'src', 'utils', 'VoucherCatalogManager.js')).href);
  assert.equal(mod.VOUCHER_COMMIT_SECTION_TITLE, 'Voucher – Commit');
  assert.equal(mod.FIXED_12_VOUCHER_COMMIT_HOTELS.length, 12);

  const nwh = mod.matchFixed12VoucherCommitHotel({ hotelName: 'New World Hoiana Hotel' });
  const nwbr = mod.matchFixed12VoucherCommitHotel({ hotelName: 'New World Hoiana Beach Resort' });
  assert.equal(nwh.key, 'new_world_hoiana_hotel');
  assert.equal(nwbr.key, 'new_world_hoiana_beach_resort');
  assert.equal(nwh.countsTowardCommitQuota, false);

  const namia = mod.matchFixed12VoucherCommitHotel({ hotelName: 'Namia River Retreat Hội An' });
  const spHue = mod.matchFixed12VoucherCommitHotel({ hotelName: 'Silk Path Grand Huế' });
  const spSapa = mod.matchFixed12VoucherCommitHotel({ hotelName: 'Silk Path Grand Sa Pa' });
  assert.equal(namia.group, 'commit');
  assert.equal(namia.unverifiedQuotaLabel, 'Chưa có chỉ tiêu');
  assert.equal(spHue.group, 'commit');
  assert.equal(spSapa.group, 'top_account');

  const res = mod.evaluateVoucherCommitCatalogV6826([
    { id: 'h1', hotelName: 'Park Hyatt Phú Quốc' },
    { id: 'h2', hotelName: 'Namia River Retreat Hội An' },
    { id: 'h3', hotelName: 'Khách sạn Voucher Riêng', programs: [{ title: 'Bảng giá Voucher 2026' }] },
    { id: 'h4', hotelName: 'Khách sạn Thường Không Voucher', programs: [{ title: 'Hợp đồng thường' }] }
  ], null, { isStaff: true });
  assert.deepEqual(res.map((x) => x.id), ['h1', 'h2', 'h3']);
});

test('v6.8.26 Wave 0 [2/3]: opsSchema short 3-digit codes (KS001..KS1000), preview mapping (columnATouched=false) & 6 price sheet statuses', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'functions', '_lib', 'opsSchema.js')).href);
  assert.equal(mod.formatShortSupplierCodeV6826('hotel', 1), 'KS001');
  assert.equal(mod.formatShortSupplierCodeV6826('hotel', 999), 'KS999');
  assert.equal(mod.formatShortSupplierCodeV6826('hotel', 1000), 'KS1000');
  assert.equal(mod.formatShortSupplierCodeV6826('car', 7), 'XE007');
  assert.equal(mod.formatShortSupplierCodeV6826('other', 3), 'KHAC003');

  const prev = mod.buildSupplierCodeMappingPreview([
    { id: 's1', name: 'Shilla', facilityId: 'f1', supplierCode: 'KS001', serviceType: 'hotel' },
    { id: 's2', name: 'Namia', facilityId: 'f2', supplierCode: 'NCC-000012', serviceType: 'hotel' },
    { id: 's3', name: 'Duplicate Shilla', facilityId: 'f1', supplierCode: 'NCC-000099', serviceType: 'hotel' }
  ]);
  assert.equal(prev.columnATouched, false);
  assert.equal(prev.rows[0].proposedShortCode, 'KS001');
  assert.equal(prev.rows[0].status, 'ALREADY_MAPPED');
  assert.equal(prev.rows[1].proposedShortCode, 'KS002');
  assert.equal(prev.duplicateCount, 1);

  // 6 statuses: never mark missing-date as expired, never default NOT_PRICED_YET to NO_PRICE_NEEDED
  assert.equal(mod.evaluateSupplierPriceSheetStatus({ supplierCode: 'KS001', facilityId: 'f1' }, null, '2026-12-22').status, 'NOT_PRICED_YET');
  assert.equal(mod.evaluateSupplierPriceSheetStatus({ supplierCode: 'KS001', facilityId: 'f1', noPriceNeeded: true }, null, '2026-12-22').status, 'NO_PRICE_NEEDED');
  assert.equal(mod.evaluateSupplierPriceSheetStatus({ supplierCode: 'KS001', facilityId: 'f1' }, { periods: [{ validTo: '2027-06-30' }] }, '2026-12-22').status, 'HAS_PRICE_SHEET');
  assert.equal(mod.evaluateSupplierPriceSheetStatus({ supplierCode: 'KS001', facilityId: 'f1' }, { periods: [{ validTo: '2026-06-30' }] }, '2026-12-22').status, 'PRICE_EXPIRED');
  assert.equal(mod.evaluateSupplierPriceSheetStatus({ supplierCode: 'KS001', facilityId: 'f1' }, { periods: [{ validTo: '' }] }, '2026-12-22').status, 'PRICE_SOURCE_UNKNOWN');
});

test('v6.8.26 Wave 0 [3/3]: splitSupplierOrderNightsByPeriod splits 31/03-03/04 into 1 night Q1 + 2 nights Q2 (excludes checkout)', async () => {
  const mod = await import(pathToFileURL(path.join(ROOT, 'functions', '_lib', 'opsSchema.js')).href);
  const items = [{ orderCode: 'TIMESBK0001', checkIn: '2026-03-31', checkOut: '2026-04-03', rooms: 1 }];
  const q1 = mod.splitSupplierOrderNightsByPeriod(items, '2026-01-01', '2026-03-31');
  const q2 = mod.splitSupplierOrderNightsByPeriod(items, '2026-04-01', '2026-06-30');
  assert.equal(q1.totalNightsInPeriod, 1);
  assert.equal(q2.totalNightsInPeriod, 2);
});
