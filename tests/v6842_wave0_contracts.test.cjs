const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const loadEsm = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);

test('v6.8.42 Wave 0 [1/4]: SALES_EXPORT_14_COLUMNS matches T21-M08 exact 14 headers & bans all 13 dropped cols', async () => {
  const schema = await loadEsm('functions/_lib/opsSchema.js');
  assert.equal(schema.SALES_EXPORT_14_COLUMNS.length, 14);
  const headers = schema.SALES_EXPORT_14_COLUMNS.map((c) => c.header);
  assert.deepEqual(headers, [
    'Mã nội bộ',
    'Khách sạn/NCC',
    'CODE',
    'Tên KH',
    'Check-in',
    'Check-out',
    'Tổng thu',
    'Tổng chi',
    'Lợi nhuận',
    'Hoa hồng dự kiến',
    'Còn nợ',
    'CTV/Đại lý/Khách lẻ',
    'Nguồn khách',
    'Ngày đặt'
  ]);
  for (const banned of ['Thực chi', 'Còn phải chi', 'Ghi chú', 'SĐT', 'Email', 'Hạng phòng']) {
    assert.ok(schema.SALES_EXPORT_FORBIDDEN_COLUMNS.includes(banned));
    assert.ok(!headers.includes(banned), `Forbidden column ${banned} leaked into 14-column export`);
  }
});

test('v6.8.42 Wave 0 [2/4]: normalizeSupplierCodesList & resolveOrderCancelDisplayState (M10 & M11)', async () => {
  const schema = await loadEsm('functions/_lib/opsSchema.js');
  const codes = schema.normalizeSupplierCodesList('CODE: ABC123, timesbk0826; xyz-999\nabc123');
  assert.deepEqual(codes, ['ABC123', 'XYZ-999']);
  assert.equal(schema.formatSupplierCodesDisplay(['669698', 'BK1373751']), '669698, BK1373751');

  const pending = schema.resolveOrderCancelDisplayState({ status: 'confirmed', cancelRequestStatus: 'pending_approval' });
  assert.equal(pending.tone, 'amber');
  assert.equal(pending.badgeLabel, 'Chờ duyệt hủy');
  assert.equal(pending.isApprovedCancelled, false);

  const approved = schema.resolveOrderCancelDisplayState({ status: 'cancelled', cancelRequestStatus: 'approved' });
  assert.equal(approved.tone, 'red');
  assert.equal(approved.badgeLabel, 'Đã hủy');
  assert.equal(approved.isApprovedCancelled, true);

  const partial = schema.resolveOrderCancelDisplayState({
    status: 'confirmed',
    items: [{ itemStatus: 'cancelled' }, { itemStatus: 'confirmed' }]
  });
  assert.equal(partial.isPartialCancelled, true);
  assert.equal(partial.badgeLabel, 'Hủy một phần');
});

test('v6.8.42 Wave 0 [3/4]: buildCtvRequestStandardText formats T21-M16F Dear team Times Travel + auto footer', async () => {
  const schema = await loadEsm('functions/_lib/opsSchema.js');
  const txt = schema.buildCtvRequestStandardText({
    bodyText: 'Check giúp mình 2 phòng Sheraton Đà Nẵng 10-12/01/2027',
    requestId: 'REQ-7A2C9E10',
    ctvName: 'Nguyễn Minh CTV',
    ctvCode: 'C0123',
    ctvPhone: '0901234567',
    salesLabel: 'Kiều Phương Thảo (NV003)',
    guestName: 'Anh Tuấn'
  });
  assert.ok(txt.startsWith('Dear team Times Travel\n\nMình cần request như sau:\n\nCheck giúp mình 2 phòng'));
  assert.ok(txt.includes('Trân trọng.'));
  assert.ok(txt.includes('- Mã yêu cầu: REQ-7A2C9E10'));
  assert.ok(txt.includes('- CTV/Đại lý: Nguyễn Minh CTV (C0123)'));
  assert.ok(txt.includes('- Tên khách: Anh Tuấn'));
});

test('v6.8.42 Wave 0 [4/4]: ServiceCartStore isolates accounts, preserves unselected items & never fakes 0đ', async () => {
  const { ServiceCartStore } = await loadEsm('src/utils/ServiceCartStore.js');
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k)
  };
  const cart = new ServiceCartStore({ scopeKey: 'ctv_a@example.com', storage: mockStorage });
  const l1 = cart.addLine({ serviceType: 'hotel', productName: 'Sheraton', totalVnd: 6700000 });
  const l2 = cart.addLine({ serviceType: 'flight', productName: 'VN123', totalVnd: 0 });
  const l3 = cart.addLine({ serviceType: 'landtour', productName: 'Bà Nà', totalVnd: 1270000 });

  assert.equal(l2.priceConfirmed, false);
  assert.equal(l2.totalVnd, null);
  assert.equal(l2.priceStatusLabel, 'Cần Sales kiểm');

  const snap1 = cart.getSnapshot();
  assert.equal(snap1.totals.lineCount, 3);
  assert.equal(snap1.totals.confirmedSumVnd, 7970000);
  assert.equal(snap1.totals.pendingPriceCount, 1);
  assert.equal(snap1.totals.hasUnconfirmedItems, true);

  // Removing sent items preserves unselected item l3
  cart.removeLines([l1.cartLineId, l2.cartLineId]);
  assert.equal(cart.getSnapshot().lines.length, 1);
  assert.equal(cart.getSnapshot().lines[0].cartLineId, l3.cartLineId);

  // Switching account isolates cart cleanly
  cart.setScope('ctv_b@example.com');
  assert.equal(cart.getSnapshot().lines.length, 0);
  cart.setScope('ctv_a@example.com');
  assert.equal(cart.getSnapshot().lines.length, 1);
});
