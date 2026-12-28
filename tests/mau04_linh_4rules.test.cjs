'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const Parser = require(path.join(ROOT, 'src', 'Parser.js'));

let Pricing;
let M04;
let Adapter;
let Catalog;

async function loadModules() {
  if (!Pricing) Pricing = await import(pathToFileURL(path.join(ROOT, 'src', 'PricingEngine.js')).href);
  if (!M04) M04 = await import(pathToFileURL(path.join(ROOT, 'src', 'StayPricingEngine04.js')).href);
  if (!Adapter) Adapter = await import(pathToFileURL(path.join(ROOT, 'src', 'utils', 'StayPricingAdapter.js')).href);
  if (!Catalog) Catalog = await import(pathToFileURL(path.join(ROOT, 'src', 'FirestoreCatalog.js')).href);
}

function makeCell(text, number = null) {
  return { text: String(text ?? ''), number, links: [] };
}

function makeRows(prefixRows, bodyRows) {
  const pre = [];
  for (let i = 0; i < 10; i++) {
    pre.push(prefixRows[i] || [makeCell('')]);
  }
  return [...pre, ...bodyRows];
}

// ============================================================================
// QUY CHUẨN 1: GIỚI HẠN PHỤ THU (BẢNG 5 CỘT MỚI)
// ============================================================================
test('QC1 [1/4]: Parser đọc bảng 5 cột Giới hạn phụ thu, chỉ kế thừa vùng merges thật và giữ ô trống = null', () => {
  const rows = makeRows(
    [[makeCell('Tên KS'), makeCell('KHÁCH SẠN MẪU 04')]],
    [
      [makeCell('BẢNG GIÁ KHÁCH SẠN — HỢP ĐỒNG 2027')],
      [makeCell('HẠNG PHÒNG'), makeCell('SỐ KHÁCH TIÊU CHUẨN'), makeCell('01/01/2027 - 31/12/2027 (VNĐ/phòng/đêm)')],
      [makeCell('Deluxe'), makeCell('2 NL'), makeCell('2.000.000', 2000000)],
      [makeCell('')],
      [makeCell('Phạm vi'), makeCell('Đối tượng / loại'), makeCell('Số lượng tối đa'), makeCell('Đơn vị'), makeCell('Điều kiện')],
      // Rows 16-17 (1-indexed: row 16 & 17) merged in col A (A16:A17 = Deluxe)
      [makeCell('Deluxe'), makeCell('Tổng NL'), makeCell('2', 2), makeCell('người/phòng'), makeCell('PA1 tổng NL=2, tổng TE=2')],
      [makeCell(''), makeCell('Tổng TE'), makeCell('2', 2), makeCell('trẻ/phòng'), makeCell('PA1 tổng NL=2, tổng TE=2')],
      // Row 18: PA2
      [makeCell('Deluxe'), makeCell('Tổng NL'), makeCell('3', 3), makeCell('người/phòng'), makeCell('PA2 tổng NL=3, tổng TE=0')],
      // Row 19: Empty maxQty (unmerged blank -> MUST remain null, never 1/0/Infinity)
      [makeCell('Tất cả hạng'), makeCell('Giường phụ'), makeCell(''), makeCell('giường/phòng'), makeCell('Chưa có nguồn rõ')]
    ]
  );

  const parsed = Parser.parse({
    gid: 4001,
    title: 'KS_MAU_04',
    rows,
    merges: ['A16:A17']
  });

  assert.equal(parsed.surchargeLimits.length, 4);
  // Row 17 inherits 'Deluxe' from real merge A16:A17
  assert.equal(parsed.surchargeLimits[0].scope, 'Deluxe');
  assert.equal(parsed.surchargeLimits[1].scope, 'Deluxe');
  assert.equal(parsed.surchargeLimits[0].planCode, 'PA1');
  assert.equal(parsed.surchargeLimits[2].planCode, 'PA2');
  // Row 19 blank maxQty stays null (NEVER 1, 0, or Infinity)
  assert.equal(parsed.surchargeLimits[3].isAllRooms, true);
  assert.equal(parsed.surchargeLimits[3].targetKind, 'extra_bed');
  assert.equal(parsed.surchargeLimits[3].maxQty, null);
});

test('QC1 [2/4]: StayPricingEngine04 & PricingEngine xét tổ hợp loại trừ PA1 / PA2 độc lập (OR, không cộng dồn 3 NL + 2 TE)', async () => {
  await loadModules();

  const limits = [
    { scope: 'Deluxe', target: 'Tổng NL', maxQty: 2, unit: 'người/phòng', condition: 'PA1 tổng NL=2, tổng TE=2' },
    { scope: 'Deluxe', target: 'Tổng TE', maxQty: 2, unit: 'trẻ/phòng', condition: 'PA1 tổng NL=2, tổng TE=2' },
    { scope: 'Deluxe', target: 'Tổng NL', maxQty: 3, unit: 'người/phòng', condition: 'PA2 tổng NL=3, tổng TE=0' },
    { scope: 'Deluxe', target: 'Tổng TE', maxQty: 0, unit: 'trẻ/phòng', condition: 'PA2 tổng NL=3, tổng TE=0' }
  ];

  // PA1 valid: 2 NL + 2 TE
  const rPA1 = M04.evaluateSurchargeLimitsModel04({
    limits, roomId: 'DLX', roomName: 'Deluxe',
    includedAdults: 2, totalAdults: 2, totalChildren: 2, extraAdults: 0, extraChildren: 2
  });
  assert.equal(rPA1.ok, true);

  // PA2 valid: 3 NL + 0 TE
  const rPA2 = M04.evaluateSurchargeLimitsModel04({
    limits, roomId: 'DLX', roomName: 'Deluxe',
    includedAdults: 2, totalAdults: 3, totalChildren: 0, extraAdults: 1, extraChildren: 0
  });
  assert.equal(rPA2.ok, true);

  // Cross-plan sum INVALID: 3 NL + 1 TE and 3 NL + 2 TE MUST FAIL (never merge PA1+PA2!)
  const rCross1 = M04.evaluateSurchargeLimitsModel04({
    limits, roomId: 'DLX', roomName: 'Deluxe',
    includedAdults: 2, totalAdults: 3, totalChildren: 1, extraAdults: 1, extraChildren: 1
  });
  assert.equal(rCross1.ok, false);

  const rCross2 = Pricing.evaluateOccupancyForStay({
    roomName: 'Deluxe',
    occupancy: '2 NL + 2 TE',
    surchargeLimits: limits,
    rooms: 1,
    adults: 3,
    children: 2
  });
  assert.equal(rCross2.ok, false);
});

test('QC1 [3/4]: Ô giới hạn trống KHÔNG tự mặc định 1/0/vô hạn -> trả CONTACT_SALES / OCCUPANCY_UNVERIFIED khi khách vượt bao gồm', async () => {
  await loadModules();

  const blankLimit = [
    { scope: 'Tất cả hạng', target: 'Giường phụ', maxQty: null, unit: 'giường/phòng', condition: '' }
  ];

  // Within included (no extra bed requested) -> OK
  const okWithin = M04.evaluateSurchargeLimitsModel04({
    limits: blankLimit, roomId: 'DLX', roomName: 'Deluxe',
    includedAdults: 2, totalAdults: 2, totalChildren: 0, extraAdults: 0, extraChildren: 0, extraBedsRequested: 0
  });
  assert.equal(okWithin.ok, true);

  // Exceeding included with blank limit -> Fail-Closed CONTACT_SALES / OCCUPANCY_UNVERIFIED
  const blocked = M04.evaluateSurchargeLimitsModel04({
    limits: blankLimit, roomId: 'DLX', roomName: 'Deluxe',
    includedAdults: 2, totalAdults: 3, totalChildren: 0, extraAdults: 1, extraChildren: 0, extraBedsRequested: 1
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, M04.MODEL04_QUOTE_STATUS.CONTACT_SALES);
  assert.equal(blocked.blockCode, M04.MODEL04_BLOCK_CODES.OCCUPANCY_UNVERIFIED);
});

test('QC1 [4/4]: Phân biệt giới hạn tổng khách vs khách thêm, và giới hạn giường phụ vs số người thêm', async () => {
  await loadModules();

  const limits = [
    { scope: 'Deluxe', target: 'Tổng khách', maxQty: 4, unit: 'người/phòng', condition: '' },
    { scope: 'Deluxe', target: 'Số người thêm', maxQty: 2, unit: 'người/phòng', condition: '' },
    { scope: 'Deluxe', target: 'Giường phụ', maxQty: 1, unit: 'giường/phòng', condition: '' }
  ];

  // 2 NL + 2 TE (total 4, extra 2, extraBed 1) -> OK
  const ok1 = M04.evaluateSurchargeLimitsModel04({
    limits, roomId: 'DLX', roomName: 'Deluxe',
    includedAdults: 2, totalAdults: 2, totalChildren: 2, extraAdults: 0, extraChildren: 2, extraBedsRequested: 1
  });
  assert.equal(ok1.ok, true);

  // 2 NL + 2 TE requesting 2 extra beds -> blocked by extra_bed cap (max 1) even though totalGuests=4 & extraGuests=2 are OK
  const badBed = M04.evaluateSurchargeLimitsModel04({
    limits, roomId: 'DLX', roomName: 'Deluxe',
    includedAdults: 2, totalAdults: 2, totalChildren: 2, extraAdults: 0, extraChildren: 2, extraBedsRequested: 2
  });
  assert.equal(badBed.ok, false);
  assert.equal(badBed.blockCode, M04.MODEL04_BLOCK_CODES.EXTRA_BED_NOT_ALLOWED);
});

// ============================================================================
// QUY CHUẨN 2: TIÊU ĐỀ BẢNG & CỘT GIÁ + MARRIOTT NON NƯỚC + TMS
// ============================================================================
test('QC2 [1/4]: Nhận diện neo tiêu đề mới (BẢNG GIÁ KHÁCH SẠN/PHỤ THU/LỄ TẾT/GÓI) + tương thích bản cũ + loại bảng phi tiền', async () => {
  await loadModules();

  const rows = makeRows(
    [[makeCell('Tên KS'), makeCell('TMS HOTEL DA NANG BEACH')]],
    [
      [makeCell('BẢNG GIÁ KHÁCH SẠN — WHOLESALES TACTICAL OFFER 2027')],
      [makeCell('HẠNG PHÒNG'), makeCell('SỐ KHÁCH'), makeCell('GIÁ KỲ A'), makeCell('GIÁ KỲ B')],
      [makeCell('Premier Suite'), makeCell('2 NL'), makeCell('2.450.000', 2450000), makeCell('2.215.000', 2215000)],
      [makeCell('Kỳ A: 01/01/2027 - 31/03/2027')],
      [makeCell('Kỳ B: 01/04/2027 - 31/08/2027')],
      [makeCell('')],
      [makeCell('BẢNG GIÁ GÓI — FAMILY PACKAGE 2027')],
      [makeCell('HẠNG VILLA'), makeCell('01/01/2027 - 31/12/2027 (VNĐ/villa/đêm)')],
      [makeCell('2BR Ocean Villa'), makeCell('8.500.000', 8500000)],
      [makeCell('')],
      [makeCell('BẢNG GIÁ PHỤ THU — LỄ TẾT 2027')],
      [makeCell('Phụ thu Lễ Tết'), makeCell('800.000đ/phòng ngủ/đêm')],
      [makeCell('')],
      [makeCell('GIÁ BAO GỒM')],
      [makeCell('Ăn sáng buffet hàng ngày')],
      [makeCell('ĐIỀU KIỆN ÁP DỤNG')],
      [makeCell('Không hoàn hủy')],
      [makeCell('CHÍNH SÁCH ĐOÀN')],
      [makeCell('Đoàn từ 10 phòng liên hệ Sales')],
      [makeCell('THÔNG TIN LƯU TRÚ')],
      [makeCell('Check-in 15:00, Check-out 12:00')]
    ]
  );

  const parsed = Parser.parse({ gid: 189729657, title: 'TMS', rows, merges: [] });
  assert.equal(parsed.programs.length, 2);
  assert.equal(parsed.programs[0].kind, 'promo');
  assert.equal(parsed.programs[1].kind, 'package');

  // Verify TMS footer legends mapped to Kỳ A and Kỳ B columns
  const colA = parsed.programs[0].prices[0].columns.find(c => (c.labels || []).join(' ').includes('KỲ A') || (c.labels || []).join(' ').includes('Kỳ A'));
  const colB = parsed.programs[0].prices[0].columns.find(c => (c.labels || []).join(' ').includes('KỲ B') || (c.labels || []).join(' ').includes('Kỳ B'));
  assert.ok(colA?.dateSpans?.some(s => s.from === '2027-01-01' && s.to === '2027-03-31'));
  assert.ok(colB?.dateSpans?.some(s => s.from === '2027-04-01' && s.to === '2027-08-31'));

  // Non-money headings must be recognized as policy headings in PricingEngine
  for (const h of ['GIÁ BAO GỒM', 'ĐIỀU KIỆN ÁP DỤNG', 'ƯU ĐÃI', 'CHÍNH SÁCH ĐOÀN', 'THÔNG TIN LƯU TRÚ', 'BẢNG GIÁ PHỤ THU — 2027', 'PHỤ THU LỄ TẾT 2027']) {
    assert.equal(Pricing.isPolicyHeadingProgram({ title: h }), true, `Expected policy heading: ${h}`);
  }
});

test('QC2 [2/4]: TMS Đà Nẵng 10–12/01/2027 (Kỳ A = 2.450k) không lấy nhầm Kỳ B (2.215k)', async () => {
  await loadModules();

  const tmsHotel = {
    id: 'tms-dn',
    gid: '189729657',
    status: 'PUBLISHED',
    hotelName: 'TMS Hotel Da Nang Beach',
    programs: [
      {
        id: 'tms-2027',
        title: 'WHOLESALES TACTICAL OFFER 2027',
        kind: 'contract',
        quoteMode: 'verified',
        notes: [
          'Kỳ A: 01/01/2027 - 31/03/2027',
          'Kỳ B: 01/04/2027 - 31/08/2027'
        ],
        prices: [
          {
            rows: [
              {
                room: 'Premier Suite',
                occupancy: '2 NL',
                rates: [
                  { colLabel: 'GIÁ KỲ A', amount: 2450000, unit: 'VND/room/night' },
                  { colLabel: 'GIÁ KỲ B', amount: 2215000, unit: 'VND/room/night' }
                ]
              }
            ]
          }
        ]
      }
    ]
  };

  const q = Pricing.quoteStay(tmsHotel, {
    from: '2027-01-10',
    to: '2027-01-12',
    rooms: 1,
    adults: 2,
    market: 'domestic',
    segment: 'FIT',
    bookingDateIso: '2026-12-28'
  }, { allowReference: true });

  assert.equal(q.ok, true);
  assert.equal(q.offers.length, 1);
  assert.equal(q.offers[0].ctvTotal, 4900000); // 2.450.000 x 2 đêm (Kỳ A), NOT 4.430.000 (Kỳ B)
});

test('QC2 [3/4]: Marriott Non Nước — 800.000đ/phòng ngủ/đêm nhân đúng 2BR/3BR/4BR (không nhầm 800đ), 30/4-2/5 riêng nội địa, pháo hoa TBA Fail-Closed', async () => {
  await loadModules();

  const marriottProg = {
    id: 'mar-2027-dom',
    title: 'COMMIT 2027 — NỘI ĐỊA',
    kind: 'commit',
    surcharges: [
      'Phụ thu Lễ Tết 800.000đ/phòng ngủ/đêm áp dụng đêm 01/01/2027',
      'Phụ thu Lễ 30/04/2027 - 02/05/2027 riêng nội địa: 800.000đ/phòng ngủ/đêm',
      'Phụ thu ngày pháo hoa DIFF 2027 (01/06/2027 - 30/06/2027): chưa công bố, thông báo sau'
    ]
  };

  // 2BR Villa đêm 01/01/2027 -> 800.000 x 2 = 1.600.000đ
  const s2 = Pricing.evaluateStaySurcharges({
    program: marriottProg,
    roomName: '2 Bedroom Pool Villa',
    fromDate: '2027-01-01',
    toDate: '2027-01-02',
    rooms: 1,
    adults: 4,
    market: 'domestic'
  });
  assert.equal(s2.status, 'CONFIRMED');
  assert.equal(s2.mandatoryTotal, 1600000);

  // 3BR Villa đêm 01/01/2027 -> 800.000 x 3 = 2.400.000đ
  const s3 = Pricing.evaluateStaySurcharges({
    program: marriottProg,
    roomName: '3 Bedroom Oceanfront Villa',
    fromDate: '2027-01-01',
    toDate: '2027-01-02',
    rooms: 1,
    adults: 6,
    market: 'domestic'
  });
  assert.equal(s3.status, 'CONFIRMED');
  assert.equal(s3.mandatoryTotal, 2400000);

  // 4BR Villa đêm 01/01/2027 -> 800.000 x 4 = 3.200.000đ
  const s4 = Pricing.evaluateStaySurcharges({
    program: marriottProg,
    roomName: '4 Bedroom Beachfront Villa',
    fromDate: '2027-01-01',
    toDate: '2027-01-02',
    rooms: 1,
    adults: 8,
    market: 'domestic'
  });
  assert.equal(s4.status, 'CONFIRMED');
  assert.equal(s4.mandatoryTotal, 3200000);

  // 30/4 - 2/5 riêng nội địa: Domestic applies 800k x 2BR x 2 nights = 3.200.000đ; Inbound = 0đ
  const s30Dom = Pricing.evaluateStaySurcharges({
    program: marriottProg,
    roomName: '2BR Villa',
    fromDate: '2027-04-30',
    toDate: '2027-05-02',
    rooms: 1,
    adults: 4,
    market: 'domestic'
  });
  assert.equal(s30Dom.status, 'CONFIRMED');
  assert.equal(s30Dom.mandatoryTotal, 3200000);

  const s30Inb = Pricing.evaluateStaySurcharges({
    program: marriottProg,
    roomName: '2BR Villa',
    fromDate: '2027-04-30',
    toDate: '2027-05-02',
    rooms: 1,
    adults: 4,
    market: 'inbound'
  });
  assert.equal(s30Inb.mandatoryTotal, 0);

  // Fireworks TBA -> Fail-Closed UNCONFIRMED_MANDATORY (DIFF_DATES_TBA), never auto-adds
  const sDiff = Pricing.evaluateStaySurcharges({
    program: marriottProg,
    roomName: '2BR Villa',
    fromDate: '2027-06-05',
    toDate: '2027-06-07',
    rooms: 1,
    adults: 4,
    market: 'domestic'
  });
  assert.equal(sDiff.status, 'UNCONFIRMED_MANDATORY');
  assert.equal(sDiff.blockQuoteActions, true);
  assert.equal(sDiff.unconfirmedMandatoryItems[0].reason, 'DIFF_DATES_TBA');

  // StayPricingEngine04: perBedroom unit ("phòng ngủ/đêm") 800.000đ x 2BR = 1.600.000đ
  const m04Marriott = M04.evaluateStayModel04(
    {
      hotelId: 'marriott-nn',
      programId: 'MAR-2027-DOM',
      roomId: 'VILLA-2BR',
      roomName: '2 Bedroom Pool Villa',
      checkIn: '2027-01-01',
      checkOut: '2027-01-02',
      bookingDate: '2026-12-28',
      market: 'DOM',
      segment: 'FIT',
      rooms: [{ roomId: 'VILLA-2BR', roomName: '2 Bedroom Pool Villa', adults: 4, children: 0 }]
    },
    {
      hotel_id: 'marriott-nn',
      revision_id: 'rev-mar-2027',
      programs: [{ program_id: 'MAR-2027-DOM', market: 'DOM', segment: 'FIT' }],
      records: [
        {
          hotel_id: 'marriott-nn',
          revision_id: 'rev-mar-2027',
          rule_id: 'MAR-2BR-BASE',
          program_id: 'MAR-2027-DOM',
          block_type: 'ROOM_PRICE',
          room_id: 'VILLA-2BR',
          room_name: '2 Bedroom Pool Villa',
          stay_from: '2027-01-01',
          stay_to: '2027-12-31',
          weekdays: 'ALL',
          market: 'DOM',
          segment: 'FIT',
          charge_mode: 'BASE',
          charge_unit: 'VILLA_NIGHT',
          price_basis: 'CTV',
          amount: 8575000,
          included_adults: 4
        },
        {
          hotel_id: 'marriott-nn',
          revision_id: 'rev-mar-2027',
          rule_id: 'MAR-HOL-0101',
          program_id: 'MAR-2027-DOM',
          block_type: 'ADDON',
          room_scope: 'ALL',
          stay_from: '2027-01-01',
          stay_to: '2027-01-01',
          weekdays: 'ALL',
          market: 'DOM',
          segment: 'FIT',
          charge_key: 'holiday_surcharge',
          display_name: 'Phụ thu Lễ 01/01',
          charge_mode: 'AUTO_ADD',
          charge_unit: 'phòng ngủ/đêm',
          price_basis: 'CTV',
          amount: 800000
        }
      ]
    }
  );
  assert.equal(m04Marriott.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(m04Marriott.roomTotalVnd, 8575000);
  assert.equal(m04Marriott.otherSurchargeTotalVnd, 1600000);
  assert.equal(m04Marriott.grandTotalVnd, 10175000);
});

test('QC2 [4/4]: BUG-08 danh sách tháng dấu phẩy ("THÁNG 1–5, 12", "THÁNG 3, 4, 5, 9, 10") parse đủ các khoảng', async () => {
  await loadModules();

  const sp1 = Parser.parseFlexibleDateSpans('THÁNG 1–5, 12', 2027);
  assert.ok(sp1.some(x => x.from === '2027-01-01' && x.to === '2027-05-31'));
  assert.ok(sp1.some(x => x.from === '2027-12-01' && x.to === '2027-12-31'));

  const sp2 = Pricing.parseFlexibleDateSpans('THÁNG 3, 4, 5, 9, 10', { fallbackYear: 2027 });
  assert.ok(sp2.some(x => x.from === '2027-03-01' && x.to === '2027-03-31'));
  assert.ok(sp2.some(x => x.from === '2027-09-01' && x.to === '2027-09-30'));
  assert.ok(sp2.some(x => x.from === '2027-10-01' && x.to === '2027-10-31'));
});

// ============================================================================
// QUY CHUẨN 3: CỘT SỐ KHÁCH / SỐ KHÁCH TIÊU CHUẨN & CA KOI 5.600.000đ
// ============================================================================
test('QC3 [1/2]: Parser đọc SỐ KHÁCH vs SỐ KHÁCH TIÊU CHUẨN, ô trống/Liên hệ Sales = null, KOI "Số khách là sức chứa" không suy 2 TE miễn phí', () => {
  const rows = makeRows(
    [[makeCell('Tên KS'), makeCell('KOI RESORT & RESIDENCE DA NANG')]],
    [
      [makeCell('CHƯƠNG TRÌNH SPRING SALE 2027')],
      [makeCell('HẠNG PHÒNG'), makeCell('SỐ KHÁCH'), makeCell('01/01/2027 - 31/03/2027')],
      [makeCell('Deluxe Studio'), makeCell('2 NL + 2 TE'), makeCell('2.300.000', 2300000)],
      [makeCell('Presidential Villa'), makeCell('Liên hệ Sales'), makeCell('Liên hệ Sales')],
      [makeCell('Lưu ý: Số khách là sức chứa tối đa của hạng phòng, không mặc định miễn phí trẻ em')]
    ]
  );

  const parsed = Parser.parse({ gid: 231826698, title: 'KOI', rows, merges: [] });
  const r0 = parsed.programs[0].prices[0].rows[0];
  const r1 = parsed.programs[0].prices[0].rows[1];

  assert.equal(r0.occupancyRaw, '2 NL + 2 TE');
  assert.equal(r0.occupancySourceType, 'CAPACITY_ONLY');
  assert.equal(r0.sourceOccupancyOnly, true);
  assert.equal(r0.includedChildrenVerified, false);

  assert.equal(r1.occupancyRaw, null);
  assert.equal(r1.occupancySourceType, 'MISSING');
});

test('QC3 [2/2]: Ca test ưu tiên KOI 03–05/01/2027, Deluxe Studio, 2 NL + trẻ 6 tuổi = 4.600.000 + 1.000.000 = 5.600.000đ', async () => {
  await loadModules();

  // 1) Via StayPricingEngine04 (Model 04)
  const resM04 = M04.evaluateStayModel04(
    {
      hotelId: 'koi-dn',
      programId: 'K27-SPRING',
      roomId: 'DELUXE_STUDIO',
      roomName: 'Deluxe Studio',
      checkIn: '2027-01-03',
      checkOut: '2027-01-05',
      bookingDate: '2026-12-28',
      market: 'DOM',
      segment: 'FIT',
      rooms: [{ roomId: 'DELUXE_STUDIO', roomName: 'Deluxe Studio', adults: 2, children: 1, childrenAges: [6] }]
    },
    {
      hotel_id: 'koi-dn',
      revision_id: 'rev-koi-2027',
      programs: [{ program_id: 'K27-SPRING', market: 'DOM', segment: 'FIT' }],
      records: [
        {
          hotel_id: 'koi-dn',
          revision_id: 'rev-koi-2027',
          rule_id: 'K27-DS',
          program_id: 'K27-SPRING',
          block_type: 'ROOM_PRICE',
          room_id: 'DELUXE_STUDIO',
          room_name: 'Deluxe Studio',
          source_occupancy_text: '2 NL + 2 TE',
          source_occupancy_only: true,
          included_adults: 2,
          stay_from: '2027-01-01',
          stay_to: '2027-03-31',
          weekdays: 'ALL',
          market: 'DOM',
          segment: 'FIT',
          charge_mode: 'BASE',
          charge_unit: 'ROOM_NIGHT',
          price_basis: 'CTV',
          amount: 2300000
        },
        {
          hotel_id: 'koi-dn',
          revision_id: 'rev-koi-2027',
          rule_id: 'K27-CHD-U6',
          program_id: 'K27-SPRING',
          block_type: 'ADDON',
          room_scope: 'ALL',
          stay_from: '2027-01-01',
          stay_to: '2027-12-31',
          weekdays: 'ALL',
          market: 'DOM',
          segment: 'FIT',
          age_min: 0,
          age_max: 5,
          charge_mode: 'FREE',
          charge_unit: 'CHILD_NIGHT',
          price_basis: 'CTV',
          amount: 0,
          display_name: 'Trẻ <6 tuổi miễn phí ăn sáng'
        },
        {
          hotel_id: 'koi-dn',
          revision_id: 'rev-koi-2027',
          rule_id: 'K27-CHD-6-11',
          program_id: 'K27-SPRING',
          block_type: 'ADDON',
          room_scope: 'ALL',
          stay_from: '2027-01-01',
          stay_to: '2027-12-31',
          weekdays: 'ALL',
          market: 'DOM',
          segment: 'FIT',
          age_min: 6,
          age_max: 11,
          charge_mode: 'AUTO_ADD',
          charge_unit: 'CHILD_NIGHT',
          price_basis: 'CTV',
          amount: 500000,
          display_name: 'Trẻ 6–<12 tuổi phụ thu ăn sáng'
        }
      ]
    }
  );
  assert.equal(resM04.status, M04.MODEL04_QUOTE_STATUS.PRICED);
  assert.equal(resM04.roomTotalVnd, 4600000);
  assert.equal(resM04.childSurchargeTotalVnd, 1000000);
  assert.equal(resM04.grandTotalVnd, 5600000);

  // 2) Via PricingEngine (BUG-03 shared BẢNG GIÁ PHỤ THU redistributed into SPRING SALE 2027)
  const koiLegacyHotel = {
    id: 'koi-dn',
    gid: '231826698',
    status: 'PUBLISHED',
    hotelName: 'KOI Resort & Residence Da Nang',
    programs: [
      {
        id: 'koi-spring-2027',
        title: 'SPRING SALE 2027',
        kind: 'promo',
        quoteMode: 'verified',
        prices: [
          {
            rows: [
              {
                room: 'Deluxe Studio',
                occupancy: '2 NL + 2 TE',
                rates: [{ colLabel: '01/01/2027 - 31/03/2027', amount: 2300000, unit: 'VND/room/night', period: { periods: [{ from: '2027-01-01', to: '2027-03-31' }] } }]
              }
            ]
          }
        ]
      },
      {
        id: 'koi-shared-surcharge',
        title: 'BẢNG GIÁ PHỤ THU – SPRING SALE VÀ COMMIT 2027',
        kind: 'addon_service',
        childPolicyBands: [
          { minAge: 0, maxAge: 5, amount: 0, free: true, unit: 'VND/child/night' },
          { minAge: 6, maxAge: 11, amount: 500000, free: false, unit: 'VND/child/night' }
        ]
      }
    ]
  };

  const healedKoi = Pricing.healHotelProgramsV68(koiLegacyHotel);
  const springProg = healedKoi.programs.find(p => p.id === 'koi-spring-2027');
  assert.ok(Array.isArray(springProg.childPolicyBands) && springProg.childPolicyBands.length === 2);

  const chEval = Pricing.evaluateChildSurcharges({
    declaredChildren: 1,
    rawChildAges: [6],
    nights: 2,
    structuredBands: springProg.childPolicyBands
  });
  assert.equal(chEval.status, 'CONFIRMED');
  assert.equal(chEval.childSurchargeTotal, 1000000);
});

// ============================================================================
// QUY CHUẨN 4: GIÁ CTV CHỈ TỪ + SAPA SQUARE + AMOUR BA VÌ + COMPACT WINDOWS
// ============================================================================
test('QC4 [1/4]: Sapa Square — loại GIT (8–30 phòng) khỏi giá mặc định FIT & quoteStay 1 phòng FIT không trả GIT', async () => {
  await loadModules();

  const sapaSquare = {
    id: 'sapa-sq',
    gid: '1807054026',
    status: 'PUBLISHED',
    hotelName: 'Hotel Sapa Square',
    programs: [
      {
        id: 'sp-git-2027',
        title: 'BẢNG GIÁ KHÁCH SẠN 2027 — GIT (8–30 PHÒNG)',
        kind: 'contract',
        quoteMode: 'verified',
        prices: [{
          rows: [{
            room: 'Superior',
            occupancy: '2 NL',
            rates: [{ colLabel: '01/01/2027 - 31/12/2027', amount: 1200000, unit: 'VND/room/night', period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }] } }]
          }]
        }]
      },
      {
        id: 'sp-fit-2027',
        title: 'BẢNG GIÁ KHÁCH SẠN 2027 — FIT (1–7 PHÒNG)',
        kind: 'contract',
        quoteMode: 'verified',
        prices: [{
          rows: [{
            room: 'Superior',
            occupancy: '2 NL',
            rates: [{ colLabel: '01/01/2027 - 31/12/2027', amount: 1450000, unit: 'VND/room/night', period: { periods: [{ from: '2027-01-01', to: '2027-12-31' }] } }]
          }]
        }]
      }
    ]
  };

  // Card "Giá CTV chỉ từ" MUST skip GIT 1.200.000đ and pick FIT 1.450.000đ
  const card = Pricing.computeActiveMinRoomPrice(sapaSquare, '2026-12-28');
  assert.equal(card.status, 'ACTIVE');
  assert.equal(card.price, 1450000);

  // Compact effectiveRateWindows parity
  const compactWins = Catalog.buildCompactEffectiveRateWindows(sapaSquare);
  const cardCompact = Pricing.resolveEffectiveFromPriceForCard({ effectiveRateWindows: compactWins }, '2026-12-28');
  assert.equal(cardCompact.status, 'ACTIVE');
  assert.equal(cardCompact.price, 1450000);

  // quoteStay 1 phòng FIT MUST NOT return GIT (8-30 rooms)
  const q = Pricing.quoteStay(sapaSquare, {
    from: '2027-02-11',
    to: '2027-02-13',
    rooms: 1,
    adults: 2,
    market: 'domestic',
    segment: 'FIT',
    bookingDateIso: '2026-12-28'
  }, { allowReference: true });
  assert.equal(q.ok, true);
  assert.equal(q.offers.length, 1);
  assert.equal(q.offers[0].programId, 'sp-fit-2027');
  assert.equal(q.offers[0].ctvTotal, 2900000);
});

test('QC4 [2/4]: Amour Ba Vì — parse "Trước 3–9 / 10–14 / ≥15 ngày", loại Early Bird khỏi giá mặc định, chỉ có Early Bird -> CONDITIONAL', async () => {
  await loadModules();

  // Verify parseRateColumnCondition on Amour headers
  const c1 = Pricing.parseRateColumnCondition('Thứ 7 · Trước 3–9 ngày');
  assert.equal(c1.minLeadDays, 3);
  assert.equal(c1.maxLeadDays, 9);
  const c2 = Pricing.parseRateColumnCondition('Thứ 7 · Trước 10–14 ngày');
  assert.equal(c2.minLeadDays, 10);
  assert.equal(c2.maxLeadDays, 14);
  const c3 = Pricing.parseRateColumnCondition('Thứ 7 · Trước ≥15 ngày');
  assert.equal(c3.minLeadDays, 15);
  assert.equal(c3.maxLeadDays, null);

  // Case A: Hotel has BOTH Early Bird and standard rate -> card picks standard rate (3.780k), NOT Early Bird (2.600k)
  const amourWithStd = {
    id: 'amour-bv',
    gid: '452616406',
    status: 'PUBLISHED',
    hotelName: 'Amour Resort Ba Vì',
    programs: [{
      id: 'amour-2027',
      title: 'BẢNG GIÁ KHÁCH SẠN 2027',
      kind: 'contract',
      quoteMode: 'verified',
      prices: [{
        rows: [{
          room: 'Deluxe Valley',
          occupancy: '2 NL',
          rates: [
            { colLabel: 'Thứ 7 · Giá thường (01/01/2027 - 31/03/2027)', amount: 3780000, unit: 'VND/room/night', period: { periods: [{ from: '2027-01-01', to: '2027-03-31' }], weekdayCodes: [6] } },
            { colLabel: 'Thứ 7 · Trước 10–14 ngày (01/01/2027 - 31/03/2027)', amount: 2850000, unit: 'VND/room/night', period: { periods: [{ from: '2027-01-01', to: '2027-03-31' }], weekdayCodes: [6] } },
            { colLabel: 'Thứ 7 · Trước ≥15 ngày (01/01/2027 - 31/03/2027)', amount: 2600000, unit: 'VND/room/night', period: { periods: [{ from: '2027-01-01', to: '2027-03-31' }], weekdayCodes: [6] } }
          ]
        }]
      }]
    }]
  };

  const cardStd = Pricing.computeActiveMinRoomPrice(amourWithStd, '2026-12-28');
  assert.equal(cardStd.status, 'ACTIVE');
  assert.equal(cardStd.price, 3780000);

  // Quote booked 28/12/2026 for Sat 09/01/2027 (leadDays = 12) -> picks "Trước 10–14 ngày" = 2.850.000đ!
  const qAmour = Pricing.quoteStay(amourWithStd, {
    from: '2027-01-09',
    to: '2027-01-10',
    rooms: 1,
    adults: 2,
    market: 'domestic',
    segment: 'FIT',
    bookingDateIso: '2026-12-28'
  }, { allowReference: true });
  assert.equal(qAmour.ok, true);
  assert.equal(qAmour.offers[0].ctvTotal, 2850000);

  // Case B: Hotel ONLY has Early Bird rates -> returns status 'CONDITIONAL' + clear label (NEVER unconditional ACTIVE)
  const amourOnlyEB = {
    id: 'amour-eb-only',
    programs: [{
      id: 'amour-eb',
      title: 'EARLY BIRD 2027',
      kind: 'promo',
      prices: [{
        rows: [{
          room: 'Deluxe Valley',
          rates: [
            { colLabel: 'Trước ≥15 ngày (01/01/2027 - 31/03/2027)', amount: 2600000, unit: 'VND/room/night', period: { periods: [{ from: '2027-01-01', to: '2027-03-31' }] } }
          ]
        }]
      }]
    }]
  };

  const cardCond = Pricing.computeActiveMinRoomPrice(amourOnlyEB, '2026-12-28');
  assert.equal(cardCond.status, 'CONDITIONAL');
  assert.equal(cardCond.isConditional, true);
  assert.equal(cardCond.price, 2600000);
  assert.match(cardCond.conditionLabel, /Đặt trước ≥15 ngày/);
  assert.match(cardCond.displayPrice, /2\.600\.000đ.*Đặt trước ≥15 ngày/);
});

test('QC4 [3/4]: Promotion FIT thường còn bán ĐƯỢC lấy; loại giá hết hạn đặt, dừng bán & Inbound-only (cả PricingEngine & Model 04)', async () => {
  await loadModules();

  const hotel = {
    id: 'mixed-promo-hotel',
    programs: [
      {
        id: 'p-expired-book',
        title: 'FLASH SALE 2027',
        kind: 'promo',
        bookTo: '2026-12-20',
        prices: [{ rows: [{ room: 'Deluxe', rates: [{ colLabel: '01/01/2027 - 31/03/2027', amount: 1100000, period: { periods: [{ from: '2027-01-01', to: '2027-03-31' }] } }] }] }]
      },
      {
        id: 'p-stopped',
        title: 'PROMO DỪNG BÁN 2027',
        kind: 'promo',
        stopSale: true,
        prices: [{ rows: [{ room: 'Deluxe', rates: [{ colLabel: '01/01/2027 - 31/03/2027', amount: 1200000, period: { periods: [{ from: '2027-01-01', to: '2027-03-31' }] } }] }] }]
      },
      {
        id: 'p-inbound',
        title: 'CONTRACT 2027 — INBOUND',
        kind: 'contract',
        prices: [{ rows: [{ room: 'Deluxe', rates: [{ colLabel: '01/01/2027 - 31/03/2027', amount: 1300000, period: { periods: [{ from: '2027-01-01', to: '2027-03-31' }] } }] }] }]
      },
      {
        id: 'p-fit-promo-ok',
        title: 'SPRING PROMOTION 2027 — ALL MARKETS',
        kind: 'promo',
        bookTo: '2027-03-31',
        prices: [{ rows: [{ room: 'Deluxe', rates: [{ colLabel: '01/01/2027 - 31/03/2027', amount: 1750000, period: { periods: [{ from: '2027-01-01', to: '2027-03-31' }] } }] }] }]
      }
    ]
  };

  const res = Pricing.computeActiveMinRoomPrice(hotel, '2026-12-28');
  assert.equal(res.status, 'ACTIVE');
  assert.equal(res.price, 1750000);
  assert.equal(res.kind, 'promo');

  // Same check via StayPricingEngine04 pickModel04CardFromPrice (only Early Bird -> CONDITIONAL)
  const m04Cond = M04.pickModel04CardFromPrice({
    programs: [{ program_id: 'EB-ONLY', market: 'DOM', segment: 'FIT', book_end: '2027-03-31' }],
    records: [{
      rule_id: 'EB-1',
      program_id: 'EB-ONLY',
      block_type: 'ROOM_PRICE',
      room_id: 'DLX',
      room_name: 'Deluxe',
      stay_from: '2027-01-01',
      stay_to: '2027-03-31',
      weekdays: 'ALL',
      market: 'DOM',
      segment: 'FIT',
      min_lead_days: 15,
      charge_mode: 'BASE',
      charge_unit: 'ROOM_NIGHT',
      price_basis: 'CTV',
      amount: 2500000
    }]
  }, { asOfDate: '2026-12-28' });
  assert.equal(m04Cond.status, 'CONDITIONAL');
  assert.equal(m04Cond.isConditional, true);
  assert.equal(m04Cond.amountVnd, 2500000);
  assert.match(m04Cond.conditionLabel, /Đặt trước ≥15 ngày/);
});

test('QC4 [4/4]: 37/37 tab File Chuẩn snapshot (nếu có trên đĩa) parse 0 lỗi, 0 tab rơi 0 ô giá (BUG-01, BUG-02, BUG-10)', () => {
  const snapPath = 'C:\\Users\\DANGPC\\.gemini\\antigravity\\brain\\02a8b3dc-1077-46bd-93ef-5de34749e38c\\scratch\\sheet_37_snapshots.json';
  if (!fs.existsSync(snapPath)) return;

  const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
  const tabs = Object.values(snap.tabs || {});
  assert.equal(tabs.length, 37);

  let ok = 0;
  for (const t of tabs) {
    const rows = (t.values || []).map(r => r.map(v => makeCell(v, typeof v === 'number' ? v : null)));
    const parsed = Parser.parse({ gid: Number(t.gid), title: t.title, rows, merges: [] });
    const pricedCells = parsed.programs.reduce((s, p) => s + p.prices.reduce((a, m) => a + m.rows.reduce((b, rw) => b + rw.cells.length, 0), 0), 0);
    assert.ok(pricedCells > 0, `Tab ${t.gid} (${t.title}) must have > 0 priced cells`);
    ok += 1;
  }
  assert.equal(ok, 37);
});

test('POST-AUDIT [1/2]: Không parse nhầm T6–T7 / T2–T5 / CN–T5 thành Tháng 6–7 (cả Parser & PricingEngine)', async () => {
  await loadModules();
  const s1 = 'CAO ĐIỂM T6–T7\n01/06–31/08/2027';
  const pSpans1 = Parser.parseFlexibleDateSpans(s1, 2027, []);
  const eSpans1 = Pricing.parseFlexibleDateSpans(s1, { fallbackYear: 2027 });
  assert.deepEqual(pSpans1, [{ from: '2027-06-01', to: '2027-08-31', conflict: false }]);
  assert.deepEqual(eSpans1, [{ from: '2027-06-01', to: '2027-08-31', conflict: false }]);

  for (const wk of ['T6–T7', 'T5-T7', 'T2–T5 & CN', 'CN–T5', 'T2–T6']) {
    assert.deepEqual(Parser.parseFlexibleDateSpans(wk, 2027, []), [], `Parser must not treat ${wk} as months`);
    assert.deepEqual(Pricing.parseFlexibleDateSpans(wk, { fallbackYear: 2027 }), [], `PricingEngine must not treat ${wk} as months`);
  }
  // Explicit month syntax still works
  assert.equal(Parser.parseFlexibleDateSpans('THÁNG 6–7', 2027, []).length, 1);
  assert.equal(Parser.parseFlexibleDateSpans('T01–T05', 2027, []).length, 1);
  assert.equal(Parser.parseFlexibleDateSpans('T1–T5/2027', 2027, []).length, 1);
});

test('POST-AUDIT [2/2]: 10/10 ca ưu tiên chị Linh PASS trên snapshot thật 37 tab (0 lỗi T6-T7)', async () => {
  await loadModules();
  const snapPath = 'C:\\Users\\DANGPC\\.gemini\\antigravity\\brain\\02a8b3dc-1077-46bd-93ef-5de34749e38c\\scratch\\sheet_37_snapshots.json';
  if (!fs.existsSync(snapPath)) return;

  const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
  const TODAY = '2026-12-28';
  const slotLines = (slotObj) => (slotObj?.rows || []).map(r => (r.cells || []).map(c => String(c?.text || '').trim()).filter(Boolean).join(' · ')).filter(Boolean);
  const project = (tab) => {
    const maxCols = Math.min(64, (tab.values || []).reduce((m, r) => Math.max(m, Array.isArray(r) ? r.length : 0), 0));
    const grid = (tab.values || []).slice(0, 1200).map(r => Array.from({ length: maxCols }, (_, c) => makeCell((r || [])[c] ?? '', null)));
    const model = Parser.parse({ gid: Number(tab.gid), title: tab.title, hidden: false, rows: grid, merges: [] });
    const programs = (model.programs || []).map((p, idx) => ({
      id: p.id || `p-${idx}`,
      title: String(p.title || p.label || `CT ${idx + 1}`).trim(),
      label: String(p.title || p.label || `CT ${idx + 1}`).trim(),
      kind: p.kind || 'contract',
      prices: (p.prices || []).map(t => {
        const colByLetter = new Map((t.columns || []).map(c => [c.column, c]));
        return {
          rows: (t.rows || []).map(r => {
            const room = String(r.room || '').trim();
            const isVilla = /\b(?:VILLA|BIỆT THỰ|BIET THU)\b/i.test(room);
            const rates = (r.cells || []).filter(c => c && c.amount > 0).map(c => {
              const colDef = colByLetter.get(c.column) || {};
              const colLabel = (colDef.labels || []).filter(Boolean).join('\n');
              const periods = (colDef.dateSpans || []).filter(sp => sp && sp.from && sp.to && !sp.conflict);
              return {
                amount: c.amount,
                unit: colDef.unit || (isVilla ? 'VND/villa/night' : 'VND/room/night'),
                period: periods.length ? { periods, blackouts: [], days: null, weekdayCodes: [] } : null,
                mode: 'reference_only',
                colLabel: colLabel || null,
                ...(colDef.condition?.hasCondition ? { condition: colDef.condition } : {}),
                cellStatus: 'PRICE'
              };
            });
            return { room, occupancy: String(r.occupancyRaw || '').trim() || '2 NL', rates };
          }).filter(r => r.room && r.rates.length)
        };
      }).filter(t => t.rows.length),
      includes: slotLines(p.slots?.includes),
      children: slotLines(p.slots?.children),
      surcharges: slotLines(p.slots?.supplement),
      conditions: [...slotLines(p.slots?.validity), ...slotLines(p.slots?.terms), ...slotLines(p.slots?.period)],
      notes: slotLines(p.slots?.notes),
      stopSales: p.stopSales || [],
      surchargeLimits: p.surchargeLimits || [],
      quoteMode: 'reference_only'
    }));
    return Pricing.healHotelProgramsV68({ id: `gid-${tab.gid}`, gid: String(tab.gid), tabName: tab.title, hotelName: model.hotelName || tab.title, status: 'PUBLISHED', programs });
  };

  const byGid = (gid) => project(Object.values(snap.tabs).find(x => String(x.gid) === String(gid)));
  const runQ = (h, job) => Pricing.quoteStay(h, { rooms: 1, adults: 2, childAges: [], market: 'domestic', segment: 'FIT', bookingDateIso: TODAY, ...job }, { allowReference: true, now: TODAY });

  // 1A & 1B: Sapa Square
  const sapa = byGid('1807054026');
  const q1a = runQ(sapa, { from: '2027-02-11', to: '2027-02-13' });
  assert.equal(q1a.ok, true);
  assert.equal(q1a.offers.some(o => /\bGIT\b/i.test(o.programTitle)), false);
  assert.equal(q1a.offers.find(o => /Superior/i.test(o.room))?.ctvTotal, 3050000);
  const q1b = runQ(sapa, { from: '2027-02-06', to: '2027-02-11' });
  assert.equal(q1b.offers.find(o => /Superior/i.test(o.room))?.ctvTotal, 10750000);

  // 2A, 2B, 2C: Marriott Non Nước
  const marriott = byGid('1594284935');
  assert.equal(runQ(marriott, { from: '2026-12-29', to: '2027-01-01', adults: 4 }).offers.find(o => /2 Bedroom/i.test(o.room))?.ctvTotal, 26750000);
  assert.equal(runQ(marriott, { from: '2027-01-01', to: '2027-01-02', adults: 4, market: 'domestic' }).offers.find(o => /2 Bedroom/i.test(o.room))?.ctvTotal, 10175000);
  assert.equal(runQ(marriott, { from: '2027-01-01', to: '2027-01-02', adults: 4, market: 'inbound' }).offers.find(o => /2 Bedroom/i.test(o.room))?.ctvTotal, 10945000);

  // 3: KOI Resort Deluxe Studio 2 NL + trẻ 6 tuổi = 5.600.000đ
  const koi = byGid('231826698');
  const q3 = runQ(koi, { from: '2027-01-03', to: '2027-01-05', adults: 2, childAges: [6] });
  assert.equal(q3.offers.find(o => /SPRING SALE/i.test(o.programTitle) && /Deluxe Studio/i.test(o.room))?.ctvTotal, 5600000);

  // 4A: Amour Ba Vì T7 lead 12 ngày = 2.850.000đ & card = 3.150.000đ ACTIVE
  const amour = byGid('452616406');
  assert.equal(runQ(amour, { from: '2027-01-09', to: '2027-01-10' }).offers.find(o => /Superior/i.test(o.room))?.ctvTotal, 2850000);
  const amourCard = Pricing.computeActiveMinRoomPrice(amour, TODAY);
  assert.equal(amourCard.status, 'ACTIVE');
  assert.equal(amourCard.price, 3150000);

  // 4B: TMS Đà Nẵng 10-12/01/2027 = 4.900.000đ
  const tms = byGid('189729657');
  assert.equal(runQ(tms, { from: '2027-01-10', to: '2027-01-12' }).offers.find(o => /Premier Suite City View/i.test(o.room))?.ctvTotal, 4900000);

  // 4C: Hải An Riverfront ĐN = 2.480.000đ & card != 1.100.000đ
  const haianDn = byGid('537069082');
  assert.equal(runQ(haianDn, { from: '2027-01-10', to: '2027-01-12' }).offers.find(o => /^Superior\b/i.test(o.room))?.ctvTotal, 2480000);
  assert.equal(Pricing.computeActiveMinRoomPrice(haianDn, TODAY).price, 1240000);

  // 4D: Hải An Hà Nội = 2.300.000đ & card = 1.150.000đ ACTIVE
  const haianHn = byGid('972400912');
  assert.equal(runQ(haianHn, { from: '2027-01-10', to: '2027-01-12' }).offers.find(o => /Deluxe 01 Queen Bedroom\b/i.test(o.room))?.ctvTotal, 2300000);
  const haianHnCard = Pricing.computeActiveMinRoomPrice(haianHn, TODAY);
  assert.equal(haianHnCard.status, 'ACTIVE');
  assert.equal(haianHnCard.price, 1150000);
});
