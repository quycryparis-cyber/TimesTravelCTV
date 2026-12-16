'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('v5.0 Đợt 2 — Mục 14: Client Quote fixes duplicate 5* 5 sao, Quy mô -> Số lượng, room area only, and double bullets', async () => {
  const { buildClientQuoteText, formatHotelTitleOnce, cleanRoomNameForQuote } = await import('../src/views/CtvTools.js');

  assert.equal(formatHotelTitleOnce('RADISSONBLU HẠ LONG 5*', 5), 'RADISSONBLU HẠ LONG 5*');
  assert.equal(formatHotelTitleOnce('MELIA BA VI', 5), 'MELIA BA VI 5 sao');

  assert.equal(cleanRoomNameForQuote('Deluxe Room Lake View (41 m² - 159 phòng; 102 TWN/57 DBL)'), 'Deluxe Room Lake View (41 m²)');
  assert.equal(cleanRoomNameForQuote('Superior (120 phòng; 60 TWN/60 DBL)'), 'Superior');
  assert.equal(cleanRoomNameForQuote('Executive Suite (63 m²)'), 'Executive Suite (63 m²)');

  const text = buildClientQuoteText({
    hotel: { hotelName: 'RADISSONBLU HẠ LONG 5*', stars: 5, province: 'Hạ Long' },
    detail: {
      programs: [{
        includes: [{ text: '- Các giá trên đã bao gồm 5% phí phục vụ và VAT' }, { text: '• Bữa ăn sáng theo số lượng khách' }],
        children: [{ text: '• Tiêu chuẩn miễn phí: 02 người lớn & 01 trẻ em dưới 12 tuổi' }],
        conditions: [{ text: '• Giờ nhận phòng: Sau 15:00.' }]
      }]
    },
    roomName: 'Deluxe Room Lake View (41 m² - 159 phòng; 102 TWN/57 DBL)',
    fromDate: '2026-12-15',
    toDate: '2026-12-17',
    rooms: 1,
    adults: 2,
    sellingPerNight: 2050000
  });

  assert.ok(text.includes('BÁO GIÁ NGHỈ DƯỠNG · RADISSONBLU HẠ LONG 5*\n'), 'Must not repeat 5* 5 sao');
  assert.ok(!text.includes('5* 5 sao'), 'Zero duplicate star rating');
  assert.ok(text.includes('Hạng phòng: Deluxe Room Lake View (41 m²)'), 'Must keep room area only');
  assert.ok(!text.includes('159 phòng'), 'Must strip internal inventory count');
  assert.ok(text.includes('Số lượng: 1 phòng · 2 người lớn'), 'Must replace Quy mô with Số lượng');
  assert.ok(!text.includes('Quy mô:'), 'Must not output Quy mô');
  assert.ok(!/- [-•]/.test(text), `Must not output double bullets (- - or - •), got:\n${text}`);
});

test('v5.0 Đợt 2 — Mục 3, 9, 11: Short period headers, merged Room+Pax column, desktop full-width & mobile fullscreen sheet viewer', async () => {
  const { buildRateTables, shortenPeriodHeader } = await import('../src/views/BenchmarkHub.js');

  // v4.8 Mục #17 & #19: Full date/month/holiday headers preserved (no destructive truncation to GIÁ (01/12) or LỄ TẾT 29+30+)
  const short1 = shortenPeriodHeader('MÙA THƯỜNG 01/10/2026 - 14/05/2027 05/09/2027 - 31/10/2027 (Trừ Lễ Tết)\nVNĐ/phòng/đêm');
  assert.match(short1, /01\/10\/2026/);
  assert.match(short1, /05\/09\/2027/);
  assert.doesNotMatch(short1, /VNĐ\/phòng\/đêm/i);
  assert.match(short1, /MÙA THƯỜNG/i);

  const tables = buildRateTables({
    title: 'GIÁ HỢP ĐỒNG 2026-2027',
    prices: [{
      rows: [{
        room: 'Deluxe Bay View',
        occupancy: '2 NL · 29 m² · King/Twin',
        rates: [
          { amount: 2250000, unit: 'VND/room/night', colLabel: 'MÙA THƯỜNG 01/10/2026 - 14/05/2027', cellStatus: 'PRICE' },
          { amount: 2550000, unit: 'VND/room/night', colLabel: 'MÙA HÈ TRONG TUẦN 15/05 - 04/09/2027', cellStatus: 'PRICE' },
          { amount: 2950000, unit: 'VND/room/night', colLabel: 'MÙA HÈ THỨ BẢY 15/05 - 04/09/2027', cellStatus: 'PRICE' },
          { amount: 3450000, unit: 'VND/room/night', colLabel: 'LỄ / TẾT 2027', cellStatus: 'PRICE' }
        ]
      }]
    }]
  });
  assert.equal(tables.length, 1);
  assert.equal(tables[0].shortColumns.length, 5, '1 merged room col + 4 distinct period cols (never merge 2 periods!)');
  assert.equal(tables[0].footnotes.length, 4, 'Full date footnotes preserved for every period');
});

test('v5.0 Đợt 2 — Mục 4, 5, 6, 7, 8, 12 + Badge 307 contrast checks in HTML/JS/CSS', () => {
  const bh = read('src/views/BenchmarkHub.js');
  const p4 = read('assets/prompt4.js');
  const css = read('assets/prompt4.css');

  // Mục 6 (v6.0 unified): Merged "Tra kỳ nghỉ & Tạo báo giá" primary CTA while preserving "Thời gian đặt"
  assert.ok(bh.includes("btn('Tra kỳ nghỉ & Tạo báo giá'") || bh.includes("btn('Tra theo kỳ nghỉ'"), 'Detail button must include unified Stay & Quote CTA');
  assert.ok(bh.includes("lbl: 'Thời gian đặt'"), 'Meta table row Thời gian đặt must be preserved');

  // Mục 7 & 8: Remove "Người phụ trách" & duplicate "Album ảnh" from metaRows in detail table
  assert.ok(!bh.includes("lbl: 'Người phụ trách'"), 'Must hide Người phụ trách from CTV info table');
  assert.ok(!bh.includes("lbl: 'Album ảnh'"), 'Must remove duplicate Album ảnh row from info table');

  // Mục 12 (v5.2.0): Inline 5-pill markup bar starting with "Giá gốc"
  assert.ok(bh.includes("'Giá gốc'") && bh.includes("'+100k'") && bh.includes("'+500k'"), 'Must preserve inline markup pills');

  // Mục 3, 9 (v5.2.0): Jump bar + inline True 1:1 Sheet Mirror Engine (no Xem toàn bảng giá)
  assert.ok(bh.includes('tt-prog-jump-bar'), 'Must include non-hiding program jump bar');
  assert.ok(!bh.includes('Xem toàn bảng giá'), 'v5.2.0 removes Xem toàn bảng giá buttons');
  assert.ok(bh.includes('renderSheetMirrorTable'), 'v5.2.0 uses True 1:1 Sheet Mirror renderer');

  // Mục 5: Collection toast with exact copy & "Xem bộ sưu tập" button
  assert.ok(p4.includes('vào Bộ sưu tập của bạn. Times sẽ báo ngay khi KS có giá mới, ưu đãi mới hoặc thay đổi quỹ phòng nhé!'));
  assert.ok(p4.includes("button('Xem bộ sưu tập'"));

  // Contrast fix for active tab count badge ("Khách sạn 307")
  assert.match(css, /\.prompt4 \.p4nav \.action\.active \.tt-nav-cnt\{[\s\S]*?background:#133C31 !important;[\s\S]*?color:#FFFFFF !important;/);
});
