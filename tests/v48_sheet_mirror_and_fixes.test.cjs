'use strict';
const { resolveRepo: __pRepo, resolveWork: __pWork, repoFileUrl: __pUrl, loadHappyDom: __pHappyDom } = require('./_portable.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const read = p => fs.readFileSync(p, 'utf8');

test('v4.8 Mục #16, #17, #19, #20: Park Hyatt Rooms+Villas do NOT split 3 columns into 6, and full dates/holidays are never truncated', async () => {
  const { buildRateTables, shortenPeriodHeader } = await import(__pUrl("src", "views", "BenchmarkHub.js"));

  const h1 = shortenPeriodHeader('GIÁ TỪ 01/12-31/12/2026 · KHUYẾN MÃI Ở TỪ 2 ĐÊM · 2 đêm liên tiếp · VNĐ/phòng/đêm');
  assert.match(h1, /01\/12-31\/12\/2026/);
  assert.match(h1, /2 đêm liên tiếp/);
  const h2 = shortenPeriodHeader('LỄ TẾT 29+30+31/08, 01/09, 31/12 (TỐI THIỂU 02 ĐÊM)');
  assert.match(h2, /29\+30\+31\/08/);
  assert.match(h2, /31\/12/);

  // Park Hyatt mixed Rooms (VND/room/night) + Villas (VND/villa/night) in ONE table must keep EXACTLY 3 rate columns (not 6!)
  const tables = buildRateTables({
    title: 'HỢP ĐỒNG 2026 - 2027',
    prices: [{
      rows: [
        {
          room: 'King Bed Room',
          occupancy: '2A + 1C',
          rates: [
            { amount: 17150000, unit: 'VND/room/night', colLabel: 'High Season 08-22/12/2026', cellStatus: 'PRICE' },
            { amount: 24500000, unit: 'VND/room/night', colLabel: 'Peak Season 23/12/2026-10/01/2027', cellStatus: 'PRICE' },
            { amount: 14200000, unit: 'VND/room/night', colLabel: 'Shoulder Season 03/05-30/09/2027', cellStatus: 'PRICE' }
          ]
        },
        {
          room: 'One-Bedroom Pool Villa',
          occupancy: '2A + 2C',
          rates: [
            { amount: 42000000, unit: 'VND/villa/night', colLabel: 'High Season 08-22/12/2026', cellStatus: 'PRICE' },
            { amount: 58000000, unit: 'VND/villa/night', colLabel: 'Peak Season 23/12/2026-10/01/2027', cellStatus: 'PRICE' },
            { amount: 36500000, unit: 'VND/villa/night', colLabel: 'Shoulder Season 03/05-30/09/2027', cellStatus: 'PRICE' }
          ]
        }
      ]
    }]
  });
  assert.equal(tables.length, 1);
  assert.equal(tables[0].shortColumns.length, 4, '1 room col + 3 season cols (MUST NOT split Rooms & Villas into 6 cols!)');
  assert.equal(tables[0].rows[0][2], 17150000);
  assert.equal(tables[0].rows[1][2], 42000000);
});

test('v4.8 Mục #21: All 7 reported hotels compute true room minPrice (never surcharge/extra-bed/Noel/gala/1đ)', async () => {
  const { computeSafeMinRoomPrice } = await import(__pUrl("src", "PricingEngine.js"));

  // 1. Bliss Hội An: Đêm Noel 750k & Năm mới 850k ignored -> Deluxe 2.530.000
  assert.equal(computeSafeMinRoomPrice({
    programs: [{
      title: 'WINTER PROMOTION 2026',
      prices: [{ rows: [
        { room: 'Deluxe', rates: [{ amount: 2530000, unit: 'VND/room/night', colLabel: '01/10/2026 - 28/02/2027', cellStatus: 'PRICE' }] },
        { room: 'Đêm Noel (Tùy chọn)', rates: [{ amount: 750000, unit: 'VND/room/night', colLabel: '01/10/2026 - 28/02/2027', cellStatus: 'PRICE' }] },
        { room: 'Năm mới (Bắt buộc)', rates: [{ amount: 850000, unit: 'VND/room/night', colLabel: '01/10/2026 - 28/02/2027', cellStatus: 'PRICE' }] }
      ] }]
    }]
  }), 2530000);

  // 2. Sonasea Vân Đồn: Separate 2nd surcharge table (450k/550k weekend, 800k holiday) ignored -> Room 2.500.000
  assert.equal(computeSafeMinRoomPrice({
    programs: [{
      title: 'GIÁ HỢP ĐỒNG 2026',
      prices: [
        { rows: [{
          room: 'Premium King/Twin Sea View',
          rates: [
            { amount: 2650000, unit: 'VND/room/night', colLabel: 'MÙA CAO ĐIỂM', cellStatus: 'PRICE' },
            { amount: 2500000, unit: 'VND/room/night', colLabel: 'MÙA THẤP ĐIỂM', cellStatus: 'PRICE' }
          ]
        }] },
        { rows: [{
          room: 'Premium King/ Twin Sea View',
          rates: [
            { amount: 550000, unit: 'VND/room/night', colLabel: 'CUỐI TUẦN CAO ĐIỂM', period: { days: 'weekend' }, cellStatus: 'PRICE' },
            { amount: 450000, unit: 'VND/room/night', colLabel: 'CUỐI TUẦN (THỨ BẢY)', period: { days: 'weekend' }, cellStatus: 'PRICE' },
            { amount: 800000, unit: 'VND/room/night', colLabel: 'LỄ TẾT 01.01.2026', cellStatus: 'PRICE' }
          ]
        }] }
      ]
    }]
  }), 2500000);

  // 3. Pavilion Đà Nẵng: Holiday surcharge 300k & extra bed 400k ignored -> Deluxe Twin 1.240.000
  assert.equal(computeSafeMinRoomPrice({
    programs: [{
      title: 'HỢP ĐỒNG 2026',
      prices: [{ rows: [
        { room: 'Deluxe Twin', rates: [
          { amount: 1240000, unit: 'VND/room/night', colLabel: 'FIT', cellStatus: 'PRICE' },
          { amount: 300000, unit: 'VND/room/night', colLabel: '24/12, 31/12', cellStatus: 'PRICE' }
        ] },
        { room: 'Giường phụ', rates: [{ amount: 400000, unit: 'VND/room/night', colLabel: 'FIT', cellStatus: 'PRICE' }] }
      ] }]
    }]
  }), 1240000);

  // 4. M Hotel Đà Nẵng: rogue amount 1 & 500k surcharge ignored -> 2.100.000
  assert.equal(computeSafeMinRoomPrice({
    programs: [{
      title: 'HỢP ĐỒNG 2026 - GIT',
      prices: [{ rows: [{
        room: 'Panorama Executive Suite',
        rates: [
          { amount: 1, unit: 'VND/room/night', colLabel: 'SL', cellStatus: 'PRICE' },
          { amount: 500000, unit: 'VND/room/night', colLabel: 'Lễ 31/12', cellStatus: 'PRICE' },
          { amount: 2100000, unit: 'VND/room/night', colLabel: 'FIT', cellStatus: 'PRICE' }
        ]
      }] }]
    }]
  }), 2100000);

  // 5. Awaken / Le Carré / Casa Marina: Extrabed / Người lớn/Trẻ em có giường phụ ignored
  assert.equal(computeSafeMinRoomPrice({
    programs: [{
      title: 'HỢP ĐỒNG 2027',
      prices: [{ rows: [
        { room: 'Extrabed', rates: [{ amount: 650000, unit: 'VND/room/night', colLabel: '2027', cellStatus: 'PRICE' }] },
        { room: 'Người lớn/Trẻ em (từ 12 tuổi trở lên) có giường phụ Extra-bed', rates: [{ amount: 500000, unit: 'VND/room/night', colLabel: '2027', cellStatus: 'PRICE' }] },
        { room: 'Extrabed cho trẻ 6-11 tuổi', rates: [{ amount: 400000, unit: 'VND/room/night', colLabel: '2027', cellStatus: 'PRICE' }] },
        { room: 'Deluxe Cozy Room', rates: [{ amount: 1040000, unit: 'VND/room/night', colLabel: '2027', cellStatus: 'PRICE' }] }
      ] }]
    }]
  }), 1040000);
});

test('v4.8 Mục #16, #21, #22, #23: sheetMirror 1:1 preserves Grand Opening Offer, Long Stay, Meal Plan, Gala tables & redacts NET; CT -> Cần Thơ; no AI photo banner & no Danh mục KS photo count', () => {
  const parser = require(__pWork("RC6", "SOURCE-PRIVATE", "gas", "Parser.gs"));
  assert.equal(parser.TimesRegions.provinceOf('CT_Legacy Mekong 5*'), 'Cần Thơ');
  assert.equal(parser.TimesRegions.areaOf('CT_Legacy Mekong 5*'), 'Miền Nam');

  const merged = read(__pWork("RC6", "SOURCE-PRIVATE", "gas", "MergedCode.gs"));
  new vm.Script(merged, { filename: 'MergedCode.gs' });
  assert.match(merged, /function buildSheetMirror_\(/);
  assert.match(merged, /function SYNC_PRIORITY_V51_NOW\(\)/);
  assert.match(merged, /const CTVAllotment =/);

  // Test buildSheetMirror_ behavior directly via sandbox
  const syncCode = read(__pWork("RC6", "SOURCE-PRIVATE", "gas", "SyncEngine.gs"));
  const fnSrc = syncCode.slice(syncCode.indexOf('const normFold_='), syncCode.indexOf('function summaryOf('));
  const sandbox = {};
  vm.runInNewContext(fnSrc + '\nthis.buildSheetMirror_ = buildSheetMirror_;', sandbox);
  const sampleGrid = [
    [{ text: 'PARK HYATT PHU QUOC 5*', column: 'B', bold: true, background: '#ffffff', rowspan: 1, colspan: 4 }],
    [{ text: '5 SAO', column: 'B', bold: false, background: '#ffffff', rowspan: 1, colspan: 4 }],
    [{ text: 'Địa chỉ: Bãi Trường, Phú Quốc', column: 'B', bold: false, background: '#ffffff', rowspan: 1, colspan: 4 }],
    [{ text: 'Hotline: 02973991234', column: 'B', bold: false, background: '#ffffff', rowspan: 1, colspan: 4 }],
    [{ text: 'GRAND OPENING OFFER', column: 'A', bold: true, background: '#fce4d6', rowspan: 1, colspan: 4 }],
    [{ text: 'Thời gian đặt phòng: Từ nay đến hết ngày 31/03/2027', column: 'A', bold: true, background: '#ffffff', rowspan: 1, colspan: 4 }],
    [{ text: '- Miễn phí 01 bữa ăn bán trú (Half-board) cho 02 khách/lần lưu trú.', column: 'A', bold: false, background: '#ffffff', rowspan: 1, colspan: 4 }],
    [{ text: 'BỮA ĂN', column: 'A', bold: true, background: '#d9ead3', rowspan: 1, colspan: 3 }],
    [
      { text: 'Meal Plan', column: 'A', bold: true, background: '#133c31', rowspan: 1, colspan: 1 },
      { text: 'Half-board (VND)', column: 'B', bold: true, background: '#133c31', rowspan: 1, colspan: 1 },
      { text: 'Giá NET nội bộ', column: 'C', bold: true, background: '#133c31', rowspan: 1, colspan: 1 }
    ],
    [
      { text: 'Người lớn', column: 'A', bold: false, background: '#ffffff', rowspan: 1, colspan: 1 },
      { text: '2,500,000', number: 2500000, column: 'B', bold: false, background: '#ffffff', rowspan: 1, colspan: 1 },
      { text: '1,900,000', number: 1900000, column: 'C', bold: false, background: '#ffffff', rowspan: 1, colspan: 1 }
    ],
    [{ text: 'ƯU ĐÃI LONG STAY', column: 'A', bold: true, background: '#d9ead3', rowspan: 1, colspan: 3 }],
    [{ text: '- Giảm 10% trên giá phòng theo hợp đồng.', column: 'A', bold: false, background: '#ffffff', rowspan: 1, colspan: 3 }]
  ];
  const mirror = sandbox.buildSheetMirror_(sampleGrid);
  assert.ok(mirror.some(b => b.type === 'program_banner' && /GRAND OPENING OFFER/.test(b.text)));
  assert.ok(mirror.some(b => b.type === 'section_header' && b.text === 'BỮA ĂN'));
  assert.ok(mirror.some(b => b.type === 'section_header' && b.text === 'ƯU ĐÃI LONG STAY'));
  const mealTbl = mirror.find(b => b.type === 'table');
  assert.ok(mealTbl, 'Meal Plan must stay a real table');
  assert.equal(mealTbl.isRoomRateTable, false, 'Meal Plan table must NOT be tagged as room-rate markup table');
  assert.equal(mealTbl.rows[0].length, 2, 'Internal NET column MUST be stripped from public sheetMirror!');
  assert.ok(!JSON.stringify(mirror).includes('1,900,000'), 'NET value must never appear in sheetMirror');

  // UI guards: No AI photo prompt banner, no (40 ảnh) tag in Danh mục KS, no flashing unverified price while loading
  const bh = read(__pRepo("src", "views", "BenchmarkHub.js"));
  const p4 = read(__pRepo("assets", "prompt4.js"));
  assert.doesNotMatch(bh, /Bạn có muốn bổ sung ảnh vào album không/);
  assert.match(bh, /Đang kiểm tra giá…/);
  assert.match(bh, /tt-sheet-mirror-wrap/);
  assert.doesNotMatch(p4, /h\.albumCount>0\)tdName\.append/);
});
